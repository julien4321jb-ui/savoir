// Fabrication nocturne des cartes : sujets → rédaction → liens → doublons → relecture → enregistrement + journal.
// Usage : node scripts/generate.mjs [--count 13] [--cat science,tech] [--dry]
//   --count : nombre de cartes visé (par défaut : cardsPerNight dans config.json)
//   --cat   : limiter à certaines catégories
//   --dry   : ne rien enregistrer (test)
// Les clés d'IA sont lues dans les variables d'environnement (secrets GitHub), ou dans un fichier .env en local.
import { existsSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ROOT, readJSON, writeJSON, parisDate, slugify } from './lib/util.mjs';
import { validateCard } from './lib/schema.mjs';
import { AI, NoProviderError } from './lib/ai.mjs';
import { topicsPrompt, cardPrompt, reviewPrompt, digPrompt } from './lib/prompts.mjs';
import { checkSources } from './lib/links.mjs';
import { findDuplicate, signature } from './lib/dedupe.mjs';
import { listOrders, cleanPlan, orderId, verifyBook } from './lib/orders.mjs';
import { buildIndex } from './build-index.mjs';

// Catégories où le format « faits · positions · débats » est obligatoire (hors épisodes de série).
const CONTROVERSIAL = ['geo'];

async function loadAllCards(dataDir) {
  const dir = join(dataDir, 'cards');
  const files = existsSync(dir) ? (await readdir(dir)).filter(f => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort() : [];
  return (await Promise.all(files.map(f => readJSON(join(dir, f), [])))).flat();
}

/** Répartit le volume entre catégories : celles qui ont le moins de cartes d'abord. */
export function plan(categories, cards, total) {
  const n = Object.fromEntries(categories.map(c => [c.id, cards.filter(x => x.cat === c.id).length]));
  const order = [...categories].sort((a, b) => n[a.id] - n[b.id]);
  const out = Object.fromEntries(categories.map(c => [c.id, 0]));
  for (let i = 0; i < total; i++) out[order[i % order.length].id]++;
  return out;
}

function openSeries(cards, cat) {
  const by = new Map();
  for (const c of cards) if (c.cat === cat && c.series) {
    const s = by.get(c.series.id) || { id: c.series.id, name: c.series.name || c.series.id, total: c.series.total, eps: [] };
    s.eps.push(c); by.set(c.series.id, s);
  }
  return [...by.values()].map(s => ({ id: s.id, name: s.name, total: s.total, next: Math.max(...s.eps.map(e => e.series.ep)) + 1, titles: s.eps.sort((a, b) => a.series.ep - b.series.ep).map(e => e.title) }))
    .filter(s => s.next <= s.total);
}

/** Prochain épisode manquant des mini-séries prévues dans config.json (dans l'ordre), ou null. */
export function nextPlanned(miniSeries, cards) {
  for (const s of miniSeries || []) {
    const have = new Set(cards.filter(c => c.series && c.series.id === s.id).map(c => c.series.ep));
    const i = s.episodes.findIndex((_, k) => !have.has(k + 1));
    if (i < 0) continue;
    const e = s.episodes[i];
    return { cat: s.cat, topic: { title: e.title, angle: e.angle, keywords: e.keywords || [], fmt: 'serie', planned: true, book: i === s.episodes.length - 1 ? s.book : null,
      context: s.card ? `Cette mini-série creuse un sujet déjà présenté dans une carte : va plus loin (niveau "intermediaire" accepté), en restant clair. Plan complet : ${s.episodes.map((x, k) => (k + 1) + '. ' + x.title).join(' ; ')}. Traite seulement l'épisode ${i + 1}, sans répéter les autres.` : '', series: { id: s.id, name: s.name, ep: i + 1, total: s.episodes.length } } };
  }
  return null;
}
/** Faut-il une nouvelle énigme cette nuit ? (une tous les `every` jours) */
export function riddleDue(cards, today, every) {
  if (!every) return false;
  const last = cards.filter(c => c.fmt === 'enigme').map(c => c.created).sort().pop();
  return !last || (Date.parse(today) - Date.parse(last)) / 864e5 >= every;
}

function pickExamples(cards, fmt, cat) {
  const same = cards.filter(c => c.fmt === fmt);
  const ex = [...same.filter(c => c.cat === cat), ...same.filter(c => c.cat !== cat)].slice(0, 2);
  if (!ex.length) ex.push(...cards.slice(0, 1));
  return ex;
}

export async function run({ dataDir = join(ROOT, 'data'), configPath = join(ROOT, 'config.json'), env = process.env, fake = null,
  today = parisDate(), orders: getOrders = () => listOrders(env), bookFetch = fetch, count, cats, dry = false, log = console.log } = {}) {
  const cfg = await readJSON(configPath);
  const categories = cfg.categories.filter(c => !cats || cats.includes(c.id));
  const catIds = cfg.categories.map(c => c.id);
  const started = new Date().toISOString();
  const entries = [];      // une ligne de journal par carte tentée
  const notes = [];        // messages du client IA (quotas, bascules…)
  const ai = new AI(cfg.ai, { env, fake, log: m => { notes.push(m); log('  · ' + m); } });
  const existing = await loadAllCards(dataDir);
  const known = (await readJSON(join(dataDir, 'topics.json'), [])).map(signature);
  const accepted = [];
  let stopped = '';

  const gen = ai.candidates('generate'), rev = ai.candidates('review');
  if (!gen.length || !rev.length || !rev.some(r => gen.some(g => g.family !== r.family))) {
    stopped = "Clés d'IA manquantes : il faut au moins une IA de rédaction et une IA de relecture d'un autre fournisseur.";
  }

  const target = count ?? cfg.cardsPerNight ?? 13;
  // L'épisode du jour et l'énigme prennent la place de cartes ordinaires : le volume total ne change pas.
  // Les mini-séries commandées avec « Creuser ce sujet » passent avant celles prévues dans config.json.
  const ordersFile = join(dataDir, 'orders.json');
  const orders = await readJSON(ordersFile, []);
  if (!stopped) try {
    for (const o of await getOrders()) {
      if (orders.some(x => x.id === orderId(o.card))) continue;
      const card = existing.find(c => c.id === o.card), cat = card && categories.find(c => c.id === card.cat);
      if (!card || !cat) { notes.push(`Commande ${o.issue} ignorée : carte inconnue.`); continue; }
      const { data } = await ai.ask('generate', digPrompt({ card, cat }));
      const order = cleanPlan(data, card, o.issue);
      if (!order) { notes.push(`Commande ${o.issue} : plan inutilisable, nouvel essai la nuit prochaine.`); continue; }
      const book = await verifyBook(data.books, { fetchImpl: bookFetch });
      if (book) order.book = book;
      orders.push(order);
      if (!dry) await writeJSON(ordersFile, orders);
      log(`Commande : mini-série « ${order.name} »${book ? `, livre vérifié : ${book.title}` : ''}`);
    }
  } catch (e) {
    // Un souci avec les commandes ne doit jamais empêcher la fabrication normale.
    notes.push('Commandes : ' + e.message); log('  · Commandes : ' + e.message);
  }
  const planned = [...orders, ...(cfg.miniSeries || [])];
  const episode = nextPlanned(planned.filter(s => categories.some(c => c.id === s.cat)), existing);
  const riddleCat = riddleDue(existing, today, cfg.riddleEvery) && categories.some(c => c.id === 'maths') ? 'maths' : null;
  const plannedIds = new Set(planned.map(s => s.id));
  const quota = plan(categories, existing, Math.max(0, target - (episode ? 1 : 0) - (riddleCat ? 1 : 0)));
  log(`Savoir — fabrication du ${today} : ${target} carte(s) visée(s).`);

  try {
    for (const cat of categories) {
      if (stopped) break;
      const want = quota[cat.id], ep = episode && episode.cat === cat.id ? episode.topic : null, riddle = riddleCat === cat.id;
      if (!want && !ep && !riddle) continue;
      log(`\n[${cat.name}] ${want + (ep ? 1 : 0) + (riddle ? 1 : 0)} carte(s)`);
      const titles = existing.filter(c => c.cat === cat.id).map(c => c.title).slice(-200);
      const series = openSeries(existing, cat.id).filter(s => !plannedIds.has(s.id));
      const forceFmt = CONTROVERSIAL.includes(cat.id) ? 'faits-positions-debats' : null;

      // 1. Choix des sujets (quelques propositions de plus que nécessaire, pour absorber les doublons).
      const pickTopics = async (want, forceFmt, series) => {
        const { data: tp } = await ai.ask('generate', topicsPrompt({ cat, count: want + 2, existingTitles: titles, openSeries: series, forceFmt }));
        const proposals = (Array.isArray(tp?.topics) ? tp.topics : []).filter(t => t && typeof t.title === 'string');
        const chosen = [];
        for (const t of proposals) {
          if (chosen.length >= want) break;
          const continuing = t.fmt === 'serie' && t.series && series.find(s => s.id === t.series.id);
          if (continuing) t.series = { id: continuing.id, name: continuing.name, ep: continuing.next, total: continuing.total };
          if (forceFmt && !continuing) t.fmt = forceFmt;
          if (t.fmt !== forceFmt && !['lecon', 'vrai-faux', 'comparaison', 'serie', 'chiffre', 'faits-positions-debats'].includes(t.fmt)) t.fmt = 'lecon';
          if (t.fmt === 'serie' && !t.series) t.fmt = 'lecon';
          if (t.fmt === 'serie' && !continuing) t.series = { id: slugify(t.series.id || t.series.name || t.title).slice(0, 40), name: t.series.name || t.title, ep: 1, total: Math.min(Math.max(+t.series.total || 4, 2), 8) };
          const dup = findDuplicate(t, [...known, ...accepted.map(signature)]);
          if (dup) { entries.push({ cat: cat.id, title: t.title, status: 'rejetée', step: 'sujet', reason: `trop proche de « ${dup.title} »` }); log(`  ✗ sujet écarté (doublon) : ${t.title}`); continue; }
          chosen.push(t);
        }
        return chosen;
      };
      const chosen = ep ? [ep] : [];
      if (want) chosen.push(...await pickTopics(want, forceFmt, series));
      if (riddle) chosen.push(...await pickTopics(1, 'enigme', []));

      // 2. Rédaction, vérifications et relecture de chaque carte.
      for (const topic of chosen) {
        const entry = { cat: cat.id, title: topic.title, fmt: topic.fmt, status: 'rejetée', reason: 'interrompue (plus aucune IA disponible)' };
        entries.push(entry);
        let feedback = null, previous = null;
        // Deux secondes chances distinctes : une pour un problème technique (format, liens), une pour la relecture.
        let techFix = false, reviewFix = false;
        for (let attempt = 0; attempt < 3; attempt++) {
          const { data, entry: g } = await ai.ask('generate', cardPrompt({ topic, cat, today, examples: pickExamples(existing, topic.fmt, cat.id), feedback, previous }));
          entry.generator = g.provider + ':' + g.model;
          let raw = data && data.card && typeof data.card === 'object' ? data.card : data;
          raw = { ...raw, cat: cat.id, fmt: topic.fmt, created: today };
          if (topic.series) raw.series = topic.series;
          // Identifiant unique, dérivé du titre.
          let id = slugify(raw.id || raw.title || topic.title) || 'carte';
          const taken = new Set([...existing, ...accepted].map(c => c.id));
          for (let i = 2; taken.has(id); i++) id = slugify(raw.id || raw.title) + '-' + i;
          raw.id = id;
          delete raw.book; if (topic.book) raw.book = topic.book;
          previous = raw;
          const v = validateCard(raw, { categories: catIds });
          if (!v.ok) {
            entry.reason = 'format invalide : ' + v.errors.slice(0, 4).join(' ; ');
            feedback = 'La carte ne respecte pas le schéma :\n- ' + v.errors.join('\n- ');
            if (techFix) { log(`  ✗ format toujours invalide : ${topic.title}`); break; }
            techFix = true; log(`  … format à corriger : ${topic.title}`);
            continue;
          }
          const card = v.card;
          entry.title = card.title;
          const links = await checkSources(card.src);
          entry.links = links.report.map(r => ({ url: r.u, ok: r.ok, why: r.reason || undefined }));
          if (!links.valid.length) {
            entry.reason = 'aucune source valide (' + links.report.map(r => r.reason).join(', ') + ')';
            feedback = `Aucune source ne fonctionne (${links.report.map(r => r.u + ' → ' + r.reason).join(' ; ')}). Remplace-les par des sources réelles dont tu es certain de l'adresse exacte.`;
            if (techFix) { log(`  ✗ toujours aucune source valide : ${card.title}`); break; }
            techFix = true; log(`  … sources mortes : ${card.title}`);
            continue;
          }
          card.src = links.valid;
          const dup = topic.planned ? null : findDuplicate(card, [...known, ...accepted.map(signature)]);
          if (dup) { entry.reason = `doublon de « ${dup.title} »`; log(`  ✗ doublon : ${card.title}`); break; }

          const sourcesInfo = links.report.map(r => `- ${r.u} : ${r.ok ? `répond, titre réel « ${r.title || 'sans titre'} »` : `ne répond pas (${r.reason}), retirée`}`).join('\n');
          const { data: rv, entry: r } = await ai.ask('review', reviewPrompt({ card, cat, sourcesInfo }), { excludeFamily: g.family, maxTokens: 3000 });
          entry.reviewer = r.provider + ':' + r.model;
          const verdict = String(rv?.verdict || '').toLowerCase().trim();
          const problems = Array.isArray(rv?.problems) ? rv.problems.map(String) : [];
          entry.review = { verdict, problems: problems.slice(0, 6) };
          if (verdict === 'ok') {
            accepted.push(card); entry.status = 'validée'; entry.id = card.id; delete entry.reason;
            log(`  ✓ ${card.title}`);
            break;
          }
          if (verdict === 'corriger' && !reviewFix) {
            reviewFix = true;
            feedback = [...problems.map(p => '- ' + p), rv?.fixes ? 'Instructions : ' + rv.fixes : ''].filter(Boolean).join('\n');
            entry.corrected = true;
            log(`  … à corriger : ${card.title}`);
            continue;
          }
          if (verdict === 'corriger' && reviewFix && card.fmt !== 'enigme') {
            // Déjà corrigée une fois : les remarques restantes sont des détails, la carte est gardée.
            accepted.push(card); entry.status = 'validée'; entry.id = card.id; entry.minorLeft = true; delete entry.reason;
            log(`  ✓ ${card.title} (remarques mineures restantes)`);
            break;
          }
          entry.reason = verdict === 'rejeter' ? 'rejetée par la relecture : ' + (problems[0] || '') : verdict === 'corriger' ? 'toujours à corriger après une correction : ' + (problems[0] || '') : 'verdict de relecture illisible';
          log(`  ✗ ${entry.reason.slice(0, 120)}`);
          break;
        }
      }
    }
  } catch (e) {
    if (!(e instanceof NoProviderError)) throw e;
    stopped = e.message;
  }
  if (stopped) log(`\nArrêt propre : ${stopped}`);

  // 3. Enregistrement : nouvelles cartes ajoutées au fichier du jour, puis index.
  if (accepted.length && !dry) {
    const file = join(dataDir, 'cards', today + '.json');
    const current = await readJSON(file, []);
    await writeJSON(file, [...current, ...accepted]);
    await buildIndex(dataDir);
  }

  // 4. Journal de la nuit.
  const summary = {
    date: today, started, finished: new Date().toISOString(), dry,
    target, generated: entries.filter(e => e.generator).length, validated: accepted.length,
    rejected: entries.filter(e => e.status === 'rejetée').length,
    stopped: stopped || undefined, notes, cards: entries,
    calls: ai.calls.length, failedCalls: ai.calls.filter(c => !c.ok).length
  };
  if (!dry) {
    const logFile = join(dataDir, 'logs', today + '.json');
    const prev = await readJSON(logFile, { date: today, runs: [] });
    prev.runs.push(summary);
    await writeJSON(logFile, prev);
  }
  log(`\nBilan : ${summary.validated} carte(s) validée(s), ${summary.rejected} rejetée(s), ${summary.calls} appel(s) d'IA.`);
  return { summary, accepted };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  if (existsSync(join(ROOT, '.env'))) process.loadEnvFile(join(ROOT, '.env'));
  const arg = n => { const i = process.argv.indexOf('--' + n); return i > 0 ? process.argv[i + 1] : undefined; };
  await run({ count: arg('count') ? +arg('count') : undefined, cats: arg('cat')?.split(','), dry: process.argv.includes('--dry') });
}
