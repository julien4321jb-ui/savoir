// Test complet de la fabrication avec des IA simulées (aucune clé nécessaire).
// Les liens sont vérifiés pour de vrai (réseau requis). Travaille sur une copie des données.
// Usage : node scripts/test-pipeline.mjs
import { cpSync, mkdtempSync, rmSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ROOT } from './lib/util.mjs';
import { run } from './generate.mjs';

const tmp = mkdtempSync(join(tmpdir(), 'savoir-pipeline-'));
cpSync(join(ROOT, 'data'), join(tmp, 'data'), { recursive: true });
const dataDir = join(tmp, 'data');
const BASE = JSON.parse(readFileSync(join(dataDir, 'index.json'), 'utf8')).cards.length; // cartes déjà publiées
const W = 'https://fr.wikipedia.org/wiki/';

// Scénarios par catégorie : sujets proposés et comportement des IA simulées.
const TOPICS = {
  science: [
    { title: 'Pourquoi le ciel est-il bleu ?', fmt: 'lecon', keywords: ['ciel', 'lumière'] },          // doublon → écarté
    { title: 'Comment fonctionne la photosynthèse ?', fmt: 'lecon', keywords: ['plantes', 'chlorophylle'] }  // relecture : corriger puis ok
  ],
  nature: [{ title: 'Les pieuvres ont trois cœurs', fmt: 'vrai-faux', keywords: ['pieuvre', 'cœur'] }],   // 1re version au mauvais format
  histoire: [{ title: 'Qui a construit les pyramides de Gizeh ?', fmt: 'lecon', keywords: ['Égypte', 'pyramides'] }], // sources mortes
  maths: [{ title: 'Le nombre pi expliqué simplement', fmt: 'chiffre', keywords: ['pi', 'cercle'] }],      // relecture : rejeter
  geo: [{ title: "L'Assemblée générale de l'ONU", fmt: 'serie', series: { id: 'onu' }, keywords: ['ONU', 'Assemblée générale'] }] // suite de série
};
const SRC = {
  science: [['Wikipédia — Photosynthèse', W + 'Photosynth%C3%A8se']],
  nature: [['Wikipédia — Pieuvre', W + 'Pieuvre']],
  histoire: [['Source inventée', W + 'Page_inventee_qui_nexiste_pas_savoir_42'], ['Site inventé', 'https://www.pyramides-inventees-savoir.fr/']],
  maths: [['Wikipédia — Pi', W + 'Pi']],
  geo: [["Wikipédia — Assemblée générale des Nations unies", W + 'Assembl%C3%A9e_g%C3%A9n%C3%A9rale_des_Nations_unies']]
};
const seen = {};
function fakeCard(cat, title, fmt, attempt) {
  const c = {
    id: '', title, min: 2, level: 'debutant', keywords: ['test', cat],
    hook: 'Une accroche de test suffisamment longue pour le schéma.',
    core: ['Première phrase de test assez longue.', 'Deuxième phrase de test assez longue.', 'Troisième phrase de test.'],
    ex: 'Un exemple concret de test.', deep: 'Une nuance de test pour aller plus loin.',
    quiz: [{ q: 'Question de test ?', o: ['Réponse A', 'Réponse B', 'Réponse C'], a: 1, w: 'Explication de test.' }],
    src: SRC[cat]
  };
  if (fmt === 'vrai-faux') c.verdict = attempt === 0 ? 'PEUT-ÊTRE' : 'VRAI'; // 1re version invalide
  if (fmt === 'chiffre') c.big = '≈ 3,14159';
  if (fmt === 'faits-positions-debats') { c.facts = ['Fait établi numéro un, de test.', 'Fait établi numéro deux, de test.']; c.who = [['Acteur A', 'Position de test de A.'], ['Acteur B', 'Position de test de B.']]; c.debate = ['Point de désaccord de test.']; }
  return c;
}

let firstCall = true;
const families = [];
function fake(entry, messages) {
  const id = entry.provider + ':' + entry.model;
  // Simule un quota épuisé sur le premier modèle de rédaction → doit basculer sur le suivant.
  if (firstCall && id === 'gemini:gemini-3.8-flash') { firstCall = false; throw Object.assign(new Error('HTTP 429 : quota'), { status: 429 }); }
  const last = messages[messages.length - 1].content;
  const all = messages.map(m => m.content).join('\n');
  if (/Propose \d+ sujet/.test(last)) {
    const cat = last.match(/identifiant "([a-z]+)"/)[1];
    return JSON.stringify({ topics: TOPICS[cat] || [] });
  }
  if (/Carte à relire/.test(last)) {
    families.push(entry.family);
    const card = JSON.parse(last.slice(last.indexOf('{'), last.indexOf('\n\nVérification automatique')));
    const catName = last.match(/Catégorie : ([^.]+)./)[1];
    if (catName === 'Maths') return JSON.stringify({ verdict: 'rejeter', problems: ['Sujet trop vague pour une carte « chiffre ».'] });
    if (catName === 'Science' && !/corrigée/.test(card.hook)) return JSON.stringify({ verdict: 'corriger', problems: ["L'accroche doit mentionner la chlorophylle."], fixes: 'Reformuler l\'accroche.' });
    return JSON.stringify({ verdict: 'ok', problems: [] });
  }
  // Rédaction (ou correction) d'une carte.
  const cat = all.match(/Catégorie : "([a-z]+)"/)[1];
  const title = all.match(/Sujet : (.+)/)[1];
  const fmt = all.match(/Format : "([a-z-]+)"/)[1];
  seen[cat] = (seen[cat] || 0) + 1;
  const c = fakeCard(cat, title, fmt, seen[cat] - 1);
  if (/corrections/.test(last) && cat === 'science') c.hook = 'Une accroche corrigée qui parle de chlorophylle.';
  return '```json\n' + JSON.stringify(c) + '\n```';
}

const results = [];
const check = (name, ok, detail = '') => { results.push(ok); console.log(`${ok ? 'OK  ' : 'ÉCHEC'} ${name}${detail ? ' — ' + detail : ''}`); };

try {
  const { summary } = await run({ dataDir, fake, today: '2026-12-16', count: 6, cats: ['science', 'nature', 'histoire', 'maths', 'geo'], log: () => {} });
  if (process.env.DEBUG) console.log(JSON.stringify(summary.cards, null, 1));
  const by = t => summary.cards.find(c => c.title.includes(t)) || {};
  console.log('\nRésultat attendu : photosynthèse, pieuvres et ONU validées ; ciel, pyramides et pi rejetées.\n');
  check('Bascule automatique après un quota épuisé (429)', summary.notes.some(n => /quota épuisé/.test(n)), summary.notes[0]);
  check('Relecture toujours par un autre fournisseur', families.length > 0 && families.every(f => f !== 'google'), [...new Set(families)].join(', '));
  check('Doublon écarté dès le choix des sujets', by('ciel').status === 'rejetée' && by('ciel').step === 'sujet', by('ciel').reason);
  check('Carte « à corriger » corrigée puis validée', by('photosynth').status === 'validée' && by('photosynth').corrected, by('photosynth').status);
  check('Format invalide corrigé au 2e essai', by('pieuvres').status === 'validée', by('pieuvres').status + ' ' + (by('pieuvres').reason || ''));
  check('Carte sans source valide rejetée', by('pyramides').status === 'rejetée' && /source/.test(by('pyramides').reason), by('pyramides').reason);
  check('Carte rejetée par la relecture', by('pi').status === 'rejetée' && /relecture/.test(by('pi').reason), by('pi').reason);
  const cards = JSON.parse(readFileSync(join(dataDir, 'cards', '2026-12-16.json'), 'utf8'));
  const onu = cards.find(c => c.cat === 'geo');
  check('Épisode suivant de la série ONU', onu && onu.series.id === 'onu' && onu.series.ep === 2 && onu.series.total === 5, onu && JSON.stringify(onu.series));
  check('Fichier du jour écrit', cards.length === 3, cards.length + ' cartes');
  const index = JSON.parse(readFileSync(join(dataDir, 'index.json'), 'utf8'));
  check('Index mis à jour', index.cards.length === BASE + 3 && index.files.length === 2, `${index.cards.length} cartes, rev ${index.rev}`);
  const topics = JSON.parse(readFileSync(join(dataDir, 'topics.json'), 'utf8'));
  check('Sujets anti-doublons mis à jour', topics.length === BASE + 3);
  check('Journal de la nuit écrit', existsSync(join(dataDir, 'logs', '2026-12-16.json')));

  // Nuit sans aucune clé : doit s'arrêter proprement sans rien casser.
  const empty = await run({ dataDir, env: {}, today: '2026-12-17', count: 3, log: () => {} });
  check('Sans clé : arrêt propre, rien de cassé', empty.summary.validated === 0 && /Clés/.test(empty.summary.stopped) && JSON.parse(readFileSync(join(dataDir, 'index.json'), 'utf8')).cards.length === BASE + 3, empty.summary.stopped);
} catch (e) {
  check('Déroulement du test', false, e.stack);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
const ok = results.every(Boolean);
console.log(ok ? '\nTous les tests de fabrication sont passés.' : '\nCertains tests ont échoué.');
process.exit(ok ? 0 : 1);
