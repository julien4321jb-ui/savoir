// Commandes « Creuser ce sujet » : le bouton de l'app ouvre un ticket GitHub déjà rempli, lu ici chaque nuit.
// Le dépôt est public : seuls les tickets du propriétaire comptent, et on n'en lit que l'identifiant de la carte.
// Usage : node scripts/lib/orders.mjs --close   (ferme les tickets déjà enregistrés dans data/orders.json)
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ROOT, readJSON, norm } from './util.mjs';

const PREFIX = 'creuser-';
const headers = env => ({ Authorization: 'Bearer ' + env.GITHUB_TOKEN, Accept: 'application/vnd.github+json', 'Content-Type': 'application/json', 'User-Agent': 'savoir' });
const api = env => `https://api.github.com/repos/${env.GITHUB_REPOSITORY}/issues`;

/** Tickets ouverts valables : [{ issue, card }]. */
export function parseIssues(issues, owner) {
  const out = [];
  for (const i of Array.isArray(issues) ? issues : []) {
    if (!i || i.pull_request || String(i.user?.login).toLowerCase() !== String(owner).toLowerCase()) continue;
    if (!/^Creuser\b/i.test(i.title || '')) continue;
    const m = String(i.body || '').match(/carte\s*:\s*([a-z0-9]+(?:-[a-z0-9]+)*)/);
    if (m) out.push({ issue: i.number, card: m[1] });
  }
  return out.sort((a, b) => a.issue - b.issue);
}
export async function listOrders(env = process.env) {
  if (!env.GITHUB_TOKEN || !env.GITHUB_REPOSITORY) return [];
  const r = await fetch(api(env) + '?state=open&per_page=100', { headers: headers(env), signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error('tickets GitHub : HTTP ' + r.status);
  return parseIssues(await r.json(), env.GITHUB_REPOSITORY.split('/')[0]);
}
export const orderId = cardId => (PREFIX + cardId).slice(0, 60).replace(/-+$/, '');

/** Plan proposé par l'IA → commande utilisable, ou null. */
export function cleanPlan(data, card, issue) {
  const eps = (Array.isArray(data?.episodes) ? data.episodes : [])
    .filter(e => e && typeof e.title === 'string' && e.title.trim().length >= 8 && e.title.length <= 140 && typeof e.angle === 'string')
    .slice(0, 5).map(e => ({ title: e.title.trim(), angle: e.angle.slice(0, 400) }));
  if (eps.length < 5) return null;
  const name = typeof data.name === 'string' && data.name.trim().length >= 3 && data.name.length <= 60 ? data.name.trim() : card.title.slice(0, 60);
  return { id: orderId(card.id), name, cat: card.cat, card: card.id, issue, episodes: eps };
}

/** Garde le premier livre proposé qui existe vraiment (titre et auteur retrouvés dans Open Library). */
export async function verifyBook(books, { fetchImpl = fetch } = {}) {
  const words = s => norm(s).replace(/[^a-z0-9]+/g, ' ').trim();
  for (const b of (Array.isArray(books) ? books : []).slice(0, 5)) {
    if (typeof b?.title !== 'string' || typeof b?.author !== 'string' || b.title.length < 2 || b.author.length < 3) continue;
    try {
      const last = words(b.author).split(' ').pop(), t = words(b.title);
      const u = 'https://openlibrary.org/search.json?limit=10&fields=key,title,author_name&' + new URLSearchParams({ q: b.title + ' ' + b.author });
      const r = await fetchImpl(u, { headers: { 'User-Agent': 'Savoir/1.0 (application educative personnelle)' }, signal: AbortSignal.timeout(20000) });
      if (!r.ok) continue;
      const hit = ((await r.json()).docs || []).find(d => {
        const dt = words(d.title);
        return dt && (dt === t || dt.startsWith(t + ' ') || t.startsWith(dt + ' ')) && (d.author_name || []).some(a => words(a).split(' ').includes(last));
      });
      if (hit && /^\/works\/OL\w+$/.test(hit.key)) return { title: b.title.trim().slice(0, 150), author: b.author.trim().slice(0, 100), url: 'https://openlibrary.org' + hit.key };
    } catch { /* service indisponible : on essaie le suivant */ }
  }
  return null;
}

async function closeDone(env = process.env) {
  const known = new Map((await readJSON(join(ROOT, 'data', 'orders.json'), [])).map(o => [o.id, o]));
  for (const { issue, card } of await listOrders(env)) {
    const o = known.get(orderId(card)); if (!o) continue;
    const body = JSON.stringify({ body: `C'est noté : la mini-série « ${o.name} » est en préparation, un épisode par nuit.\n\n${o.episodes.map((e, i) => `${i + 1}. ${e.title}`).join('\n')}` });
    await fetch(`${api(env)}/${issue}/comments`, { method: 'POST', headers: headers(env), body });
    const r = await fetch(`${api(env)}/${issue}`, { method: 'PATCH', headers: headers(env), body: JSON.stringify({ state: 'closed' }) });
    console.log(`Ticket ${issue} : ${r.ok ? 'fermé' : 'HTTP ' + r.status}`);
  }
}
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1] && process.argv.includes('--close')) await closeDone();
