// Anti-doublons : compare titres et mots-clés normalisés (accents, casse, mots vides, pluriels).
import { norm } from './util.mjs';

const STOP = new Set(('le la les l un une des du de d et ou a au aux en dans sur sous par pour avec sans ce cet cette ces qui que quoi quel quelle quels quelles ' +
  'est sont etre fait font comment pourquoi quand combien vraiment tout tous plus moins tres pas ne se sa son ses leur leurs il elle ils elles on nous vous je tu y ' +
  'the of and or to in is are what why how vrai faux').split(' '));
// Racine grossière : les 6 premières lettres (« différente » et « différence » → « differ »).
const stem = w => w.replace(/(s|x)$/, '').slice(0, 6);
export const tokens = s => new Set(norm(s).replace(/[^a-z0-9]+/g, ' ').split(' ').filter(w => w.length > 1 && !STOP.has(w)).map(stem));
const jaccard = (a, b) => { if (!a.size || !b.size) return 0; let i = 0; for (const x of a) if (b.has(x)) i++; return i / (a.size + b.size - i); };

/** Prépare une entrée comparable : { title, keywords }. */
export const signature = t => ({ title: t.title, tt: tokens(t.title), kw: tokens((t.keywords || []).join(' ')) });

/** Renvoie le titre existant trop proche, ou null. */
export function findDuplicate(candidate, existing) {
  const c = signature(candidate);
  for (const e of existing) {
    const s = e.tt ? e : signature(e);
    const jt = jaccard(c.tt, s.tt), jk = jaccard(c.kw, s.kw);
    if (jt >= 0.5 || (jk >= 0.6 && jt >= 0.2) || norm(c.title) === norm(s.title)) return { title: s.title, jt: +jt.toFixed(2), jk: +jk.toFixed(2) };
  }
  return null;
}
