// Validation d'une carte : vérifie le schéma, nettoie les champs propres à d'autres formats.
export const FORMATS = ['lecon', 'vrai-faux', 'comparaison', 'serie', 'chiffre', 'faits-positions-debats', 'enigme'];
export const LEVELS = ['debutant', 'intermediaire', 'avance'];
const ONLY = { verdict: ['vrai-faux'], cmp: ['comparaison'], big: ['chiffre'], guess: ['chiffre'], riddle: ['enigme'], hint: ['enigme'], facts: ['faits-positions-debats'], who: ['faits-positions-debats'], debate: ['faits-positions-debats'], series: ['serie'] };
const KNOWN = ['id', 'cat', 'fmt', 'title', 'min', 'level', 'keywords', 'hook', 'core', 'ex', 'deep', 'verdict', 'cmp', 'big', 'guess', 'riddle', 'hint', 'facts', 'who', 'debate', 'series', 'quiz', 'src', 'book', 'created'];

const isStr = (v, min = 1, max = 2000) => typeof v === 'string' && v.trim().length >= min && v.length <= max;
const isStrArr = (v, min, max, smin, smax) => Array.isArray(v) && v.length >= min && v.length <= max && v.every(x => isStr(x, smin, smax));
const isPairs = (v, min, max) => Array.isArray(v) && v.length >= min && v.length <= max && v.every(p => Array.isArray(p) && p.length === 2 && isStr(p[0], 1, 120) && isStr(p[1], 5, 600));

/** Renvoie { ok, errors, card } ; card est une copie nettoyée. */
export function validateCard(input, { categories = [] } = {}) {
  const e = [];
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { ok: false, errors: ['La carte doit être un objet JSON.'], card: null };
  const c = {};
  for (const k of KNOWN) if (input[k] !== undefined && input[k] !== null && input[k] !== '') c[k] = input[k];
  for (const [k, fmts] of Object.entries(ONLY)) if (c[k] !== undefined && !fmts.includes(c.fmt)) delete c[k];

  if (!isStr(c.id, 3, 80) || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(c.id)) e.push('id : slug en minuscules, chiffres et tirets.');
  if (categories.length && !categories.includes(c.cat)) e.push(`cat : doit être l'une de ${categories.join(', ')}.`);
  if (!FORMATS.includes(c.fmt)) e.push(`fmt : doit être l'un de ${FORMATS.join(', ')}.`);
  if (!isStr(c.title, 8, 140)) e.push('title : 8 à 140 caractères.');
  if (!Number.isInteger(c.min) || c.min < 1 || c.min > 5) e.push('min : entier de 1 à 5.');
  if (!LEVELS.includes(c.level)) e.push(`level : ${LEVELS.join(' | ')}.`);
  if (!isStrArr(c.keywords, 2, 8, 2, 60)) e.push('keywords : 2 à 8 mots-clés.');
  if (!isStr(c.hook, 20, 400)) e.push('hook : 20 à 400 caractères.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(c.created || '')) e.push('created : date AAAA-MM-JJ.');

  const needCore = c.fmt !== 'faits-positions-debats';
  if (needCore || c.core !== undefined) if (!isStrArr(c.core, 2, 5, 15, 600)) e.push('core : 2 à 5 phrases.');
  if (needCore) {
    if (c.fmt !== 'enigme' && !isStr(c.ex, 15, 600)) e.push('ex : un exemple concret (15 à 600 caractères).');
    if (!isStr(c.deep, 15, 700)) e.push('deep : une nuance (15 à 700 caractères).');
  }
  if (c.fmt === 'vrai-faux' && !['VRAI', 'FAUX'].includes(c.verdict)) e.push('verdict : VRAI ou FAUX.');
  if (c.fmt === 'comparaison' && !isPairs(c.cmp, 2, 3)) e.push('cmp : 2 ou 3 paires [notion, définition].');
  if (c.fmt === 'chiffre' && !isStr(c.big, 1, 40)) e.push('big : le chiffre mis en avant (40 caractères max).');
  if (c.fmt === 'chiffre') {
    const g = c.guess;
    if (!g || !isStr(g.q, 8, 300) || !isStrArr(g.o, 3, 4, 1, 60) || new Set(g.o.map(o => o.trim().toLowerCase())).size !== g.o.length || !Number.isInteger(g.a) || g.a < 0 || g.a >= g.o.length)
      e.push('guess : { q, o (3 ou 4 ordres de grandeur différents), a (index de la bonne réponse) }.');
    else c.guess = { q: g.q, o: g.o, a: g.a };
  }
  if (c.fmt === 'enigme') {
    if (!isStr(c.riddle, 30, 900)) e.push("riddle : l'énoncé de l'énigme (30 à 900 caractères).");
    if (!isStr(c.hint, 10, 300)) e.push('hint : un indice (10 à 300 caractères).');
    if (Array.isArray(c.quiz) && c.quiz.length !== 1) e.push('quiz : une seule question pour une énigme.');
  }
  if (c.fmt === 'faits-positions-debats') {
    if (!isStrArr(c.facts, 2, 6, 15, 600)) e.push('facts : 2 à 6 faits établis.');
    if (!isPairs(c.who, 2, 6)) e.push('who : 2 à 6 paires [acteur, position].');
    if (!isStrArr(c.debate, 1, 5, 15, 600)) e.push('debate : 1 à 5 points de désaccord.');
  }
  if (c.fmt === 'serie') {
    const s = c.series;
    if (!s || !isStr(s.id, 2, 60) || !/^[a-z0-9-]+$/.test(s.id) || !isStr(s.name, 3, 80) || !Number.isInteger(s.ep) || !Number.isInteger(s.total) || s.ep < 1 || s.total < 2 || s.total > 10 || s.ep > s.total)
      e.push('series : { id (slug), name, ep, total } avec 1 ≤ ep ≤ total ≤ 10.');
  }

  if (!Array.isArray(c.quiz) || c.quiz.length < 1 || c.quiz.length > 3) e.push('quiz : 1 à 3 questions.');
  else c.quiz.forEach((q, i) => {
    const n = `quiz[${i}]`;
    if (!q || !isStr(q.q, 8, 300)) { e.push(`${n}.q : question manquante.`); return; }
    if (!isStrArr(q.o, 2, 4, 1, 200)) e.push(`${n}.o : 2 à 4 options.`);
    else if (new Set(q.o.map(o => o.trim().toLowerCase())).size !== q.o.length) e.push(`${n}.o : options en double.`);
    if (!Number.isInteger(q.a) || !Array.isArray(q.o) || q.a < 0 || q.a >= q.o.length) e.push(`${n}.a : index de la bonne réponse invalide.`);
    if (!isStr(q.w, 8, 400)) e.push(`${n}.w : explication manquante.`);
    c.quiz[i] = { q: q.q, o: q.o, a: q.a, w: q.w };
  });

  if (!Array.isArray(c.src) || c.src.length < 1 || c.src.length > 4) e.push('src : 1 à 4 sources.');
  else c.src.forEach((s, i) => {
    if (!Array.isArray(s) || s.length !== 2 || !isStr(s[0], 3, 200) || !/^https:\/\/[^\s]+$/.test(s[1] || '')) e.push(`src[${i}] : [titre, URL https].`);
  });

  // Livre conseillé (dernier épisode d'une mini-série commandée) : ajouté par le programme après vérification.
  if (c.book !== undefined && !(isStr(c.book.title, 2, 150) && isStr(c.book.author, 3, 100) && /^https:\/\/openlibrary\.org\/works\/OL\w+$/.test(c.book.url || ''))) delete c.book;

  return { ok: e.length === 0, errors: e, card: c };
}
