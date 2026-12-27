'use strict';
// Savoir — app d'apprentissage. Tout tourne dans le téléphone : la progression ne le quitte jamais.
{
const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const norm = s => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

// ---------- Dates (format AAAA-MM-JJ, heure locale) ----------
// ?date=AAAA-MM-JJ dans l'adresse permet de simuler un autre jour (tests).
const FAKE = new URLSearchParams(location.search).get('date');
const ymd = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
const parse = s => new Date(s + 'T12:00:00');
const today = () => (FAKE && /^\d{4}-\d{2}-\d{2}$/.test(FAKE)) ? FAKE : ymd(new Date());
const shift = (s, n) => { const d = parse(s); d.setDate(d.getDate() + n); return ymd(d); };
const daysBetween = (a, b) => Math.round((parse(b) - parse(a)) / 864e5);

// ---------- Révision espacée : délais ----------
// Carte réussie : elle revient après 4 jours, puis 10, 21, 45, 90 et 180 jours.
// Carte ratée : elle revient dans 2 jours, et le cycle repart du début.
const STEPS = [4, 10, 21, 45, 90, 180];
const MISS = 2;

// ---------- Progression (localStorage, avec numéro de version) ----------
const KEY = 'savoir';
const DATA_VERSION = 2;
const blank = () => ({ v: DATA_VERSION, read: {}, days: [], srs: {}, fav: {}, daily: { d: '', ids: [] }, known: 0 });
function migrate(d) {
  if (!d || typeof d !== 'object' || !d.read || typeof d.read !== 'object') throw new Error('format');
  // v0 = prototype : read/fav en 1, "wrong" à convertir en révisions dues.
  if (!d.v) {
    d.srs = d.srs || {};
    for (const id in d.wrong || {}) if (!d.srs[id]) d.srs[id] = { b: 0, due: today() };
    delete d.wrong;
    d.v = 1;
  }
  // v1 → v2 : délais de révision allongés. On recale chaque révision prévue sur les nouveaux délais,
  // à partir du jour où la carte a été faite.
  if (d.v === 1) {
    const OLD = [1, 3, 7, 14, 30, 90];
    for (const id in d.srs || {}) {
      const r = d.srs[id]; if (!r || typeof r.due !== 'string') continue;
      const b = Math.max(0, Math.min(r.b | 0, OLD.length - 1));
      r.due = shift(shift(r.due, -OLD[b]), STEPS[b]);
    }
    d.v = 2;
  }
  // Les futures versions s'ajouteront ici : if (d.v === 2) { …; d.v = 3; }
  if (d.v > DATA_VERSION) throw new Error('version');
  const s = Object.assign(blank(), d);
  if (typeof s.read !== 'object' || !Array.isArray(s.days) || typeof s.srs !== 'object' || typeof s.fav !== 'object') throw new Error('format');
  return s;
}
let S;
try { S = migrate(JSON.parse(localStorage.getItem(KEY) || 'null') || blank()); } catch { S = blank(); }
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch {} };

// ---------- Révision espacée ----------
const isDue = id => !!S.srs[id] && S.srs[id].due <= today();
function review(id, ok) {
  const r = S.srs[id] || { b: -1 };
  if (!ok) { S.srs[id] = { b: -1, due: shift(today(), MISS) }; return MISS; }
  const b = Math.min(r.b + 1, STEPS.length - 1);
  S.srs[id] = { b, due: shift(today(), STEPS[b]) };
  return STEPS[b];
}
function streak() {
  const set = new Set(S.days); let n = 0; let d = today();
  if (!set.has(d)) d = shift(d, -1);
  while (set.has(d)) { n++; d = shift(d, -1); }
  return n;
}

// ---------- Contenu ----------
let CATS = {}, CFG = { dailyNew: 5 }, CARDS = [], BY_ID = new Map(), REV = '';
const FMT = { 'lecon': 'Leçon', 'vrai-faux': 'Vrai ou faux', 'comparaison': 'Comparaison', 'serie': 'Série', 'chiffre': 'Chiffre du jour', 'faits-positions-debats': 'Faits · positions · débats', 'enigme': 'Énigme' };
const fmtLabel = c => c.fmt === 'serie' && c.series ? `${c.series.name || 'Série'} · ${c.series.ep}/${c.series.total}` : (FMT[c.fmt] || c.fmt);
const catOf = c => CATS[c.cat] || { name: c.cat, color: '#5b6170', icon: '' };
// Une seule couleur par catégorie dans la config : accent et teinte en sont dérivés.
const vars = k => {
  const col = (CATS[k] || {}).color || '#5b6170';
  return `--c:${col};--a:light-dark(${col},color-mix(in srgb,${col} 45%,#fff));--t:light-dark(color-mix(in srgb,${col} 7%,#fff),color-mix(in srgb,${col} 14%,#0f1217))`;
};
const icon = k => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${esc((CATS[k] || {}).icon || '')}"/></svg>`;

async function getJSON(url) {
  const r = await fetch(url, { cache: 'no-cache' });
  if (!r.ok) throw new Error(url + ' : ' + r.status);
  return r.json();
}
async function loadContent() {
  const [cfg, idx] = await Promise.all([getJSON('config.json'), getJSON('data/index.json')]);
  CFG = cfg; CATS = Object.fromEntries(cfg.categories.map(c => [c.id, c]));
  if (idx.rev === REV) return 0;
  // Le nombre de cartes et l'empreinte du fichier font partie de l'adresse : si un fichier change, il est retéléchargé.
  const lists = await Promise.all(idx.files.map(f => getJSON(`data/cards/${f.f}?n=${f.n}${f.h ? '&h=' + f.h : ''}`).catch(() => [])));
  const before = CARDS.length;
  CARDS = lists.flat().filter(c => c && c.id && c.quiz).sort((a, b) => (b.created || '').localeCompare(a.created || ''));
  BY_ID = new Map(CARDS.map(c => [c.id, c]));
  REV = idx.rev;
  return CARDS.length - before;
}

// ---------- Sélection du jour ----------
// Choisie une fois par jour : l'épisode suivant d'une mini-série, de temps en temps une énigme,
// puis des cartes jamais lues, les plus récentes d'abord, une catégorie après l'autre.

// Un seul épisode par jour, toujours dans l'ordre. Priorité aux mini-séries de config.json, puis à celles déjà commencées.
function nextEpisode() {
  const by = new Map(), planned = new Set((CFG.miniSeries || []).map(s => s.id));
  for (const c of CARDS) if (c.series) { if (!by.has(c.series.id)) by.set(c.series.id, []); by.get(c.series.id).push(c); }
  const options = [];
  for (const [sid, eps] of by) {
    eps.sort((a, b) => a.series.ep - b.series.ep);
    const i = eps.findIndex(c => !S.read[c.id]);
    if (i < 0 || eps[i].series.ep !== i + 1) continue; // tout est lu, ou un épisode manque encore
    options.push({ card: eps[i], rank: (sid.startsWith('creuser-') ? 4 : planned.has(sid) ? 2 : 0) + (i > 0 ? 1 : 0) });
  }
  options.sort((a, b) => b.rank - a.rank);
  return options.length ? options[0].card : null;
}
// Une énigme tous les CFG.riddleEvery jours.
function nextRiddle() {
  if (S.rid && Math.abs(daysBetween(S.rid, today())) < (CFG.riddleEvery || 3)) return null;
  return CARDS.find(c => c.fmt === 'enigme' && !S.read[c.id]) || null;
}
const PICK = 2; // à augmenter quand la façon de choisir change : la sélection du jour est alors refaite
function daily() {
  if (S.daily.d !== today() || S.daily.p !== PICK) {
    const max = CFG.dailyNew || 5, ep = nextEpisode(), riddle = nextRiddle();
    const fresh = CARDS.filter(c => !S.read[c.id] && !S.srs[c.id] && !c.series && c.fmt !== 'enigme');
    const byCat = new Map();
    for (const c of fresh) { if (!byCat.has(c.cat)) byCat.set(c.cat, []); byCat.get(c.cat).push(c); }
    const pick = ep ? [ep.id] : [], queues = [...byCat.values()], room = max - (riddle ? 1 : 0);
    while (pick.length < room && queues.some(q => q.length)) for (const q of queues) if (q.length && pick.length < room) pick.push(q.shift().id);
    if (riddle) { pick.push(riddle.id); S.rid = today(); }
    S.daily = { d: today(), p: PICK, ids: pick }; save();
  }
  // Une carte faite disparaît de la sélection : une nouvelle carte une fois lue, une révision une fois reprogrammée.
  const due = CARDS.filter(c => isDue(c.id) && !S.daily.ids.includes(c.id));
  return [...due, ...S.daily.ids.filter(id => !S.read[id] || isDue(id)).map(id => BY_ID.get(id)).filter(Boolean)];
}

// ---------- Accueil ----------
let filter = 'today', query = '', shown = 40, view = [];
const dueCount = () => CARDS.filter(c => isDue(c.id)).length;
function stats() {
  $('sRead').textContent = Object.keys(S.read).length;
  $('sStreak').textContent = streak();
  $('sRev').textContent = dueCount();
  $('count').textContent = CARDS.length + ' carte' + (CARDS.length > 1 ? 's' : '');
}
function renderCats() {
  const opts = [['today', "Aujourd'hui"], ['all', 'Tout'], ['rev', 'À réviser (' + dueCount() + ')'], ['fav', 'Favoris'], ...Object.values(CATS).map(c => [c.id, c.name])];
  $('cats').innerHTML = opts.map(([k, n]) => `<button data-k="${esc(k)}" aria-pressed="${filter === k}"${CATS[k] ? ` style="${vars(k)}"` : ''}>${esc(n)}</button>`).join('');
}
$('cats').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; filter = b.dataset.k; shown = 40; renderCats(); renderList(); });
$('q').addEventListener('input', e => { query = norm(e.target.value.trim()); shown = 40; renderList(); });
$('more').addEventListener('click', () => { shown += 40; renderList(); });

const hayCache = new WeakMap();
const hay = c => {
  if (!hayCache.has(c)) hayCache.set(c, norm([c.title, c.hook, fmtLabel(c), catOf(c).name, ...(c.keywords || []), ...(c.core || []), ...(c.facts || []), ...(c.debate || []), c.ex || '', c.deep || '', c.big || '', ...(c.cmp || []).flat(), ...(c.who || []).flat(), c.riddle || ''].join(' ')));
  return hayCache.get(c);
};
function nextLabel(id) {
  const r = S.srs[id]; if (!r) return '';
  if (r.due <= today()) return ' · à réviser';
  const n = daysBetween(today(), r.due);
  return ' · révision dans ' + n + ' j';
}
function renderList() {
  let list;
  if (query) list = CARDS;
  else if (filter === 'today') list = daily();
  else if (filter === 'all') list = CARDS;
  else if (filter === 'rev') list = CARDS.filter(c => isDue(c.id));
  else if (filter === 'fav') list = CARDS.filter(c => S.fav[c.id]);
  else list = CARDS.filter(c => c.cat === filter);
  if (query) {
    const words = query.split(/\s+/);
    list = list.filter(c => { const h = hay(c); return words.every(w => h.includes(w)); });
  }
  view = list.map(c => c.id);
  const T = { today: 'Ta sélection du jour', all: 'Toutes les cartes', rev: "Cartes à réviser aujourd'hui", fav: 'Tes favoris' };
  $('secTitle').textContent = query ? list.length + ' résultat' + (list.length > 1 ? 's' : '') : (T[filter] || (CATS[filter] || {}).name || '');
  const E = {
    today: "Tout est lu pour aujourd'hui ! De nouvelles cartes arrivent chaque nuit.",
    rev: "Rien à réviser aujourd'hui. Une carte réussie revient après 4 jours, puis 10, 21, 45, 90 et 180 jours. Une carte ratée revient dans 2 jours.",
    fav: "Aucun favori. Touche l'étoile en haut d'une carte pour l'ajouter ici."
  };
  const page = list.slice(0, shown);
  const row = c => `<div class="${S.read[c.id] ? 'done' : ''}"><button class="item" data-id="${esc(c.id)}" style="${vars(c.cat)}"><span class="glyph">${icon(c.cat)}</span><span><span class="fmt">${esc(fmtLabel(c))}${S.fav[c.id] ? ' · ★' : ''}</span><h3>${esc(c.title)}</h3><span class="meta">${esc(catOf(c).name)} · ${isDue(c.id) ? 'révision éclair' : c.min + ' min' + nextLabel(c.id)}</span></span></button></div>`;
  if (filter === 'today' && !query && page.length) {
    // Deux parties : les nouvelles cartes du jour, puis les révisions prévues aujourd'hui.
    const fresh = page.filter(c => !S.srs[c.id]), rev = page.filter(c => S.srs[c.id]);
    view = [...fresh, ...rev].map(c => c.id);
    $('secTitle').textContent = 'Nouvelles cartes du jour';
    $('list').innerHTML = (fresh.length ? fresh.map(row).join('') : '<p class="empty">Nouvelles cartes du jour terminées.</p>')
      + (rev.length ? `<p class="sec">À revoir aujourd'hui</p><p class="hint">Des cartes déjà faites, qui reviennent pour que tu les retiennes. Le quiz d'abord, l'explication ensuite si tu en as besoin.</p>` + rev.map(row).join('') : '');
    $('more').hidden = true;
    return;
  }
  $('list').innerHTML = page.length ? page.map(row).join('')
    : `<p class="empty">${query ? 'Aucune carte ne correspond à ta recherche.' : (E[filter] || "Aucune carte dans cette catégorie pour l'instant. De nouvelles cartes arrivent chaque nuit.")}</p>`;
  $('more').hidden = list.length <= shown;
}
$('list').addEventListener('click', e => { const b = e.target.closest('.item'); if (b) openCard(b.dataset.id); });
function refresh() { renderCats(); renderList(); stats(); }

// ---------- Lecture d'une carte ----------
const reader = $('reader'), body = $('body'), favBtn = $('fav');
let cur = null, mode = 'full', answered = 0, missed = false, lastFocus = null;
const blk = (h, inner) => `<div class="blk"><h4>${h}</h4>${inner}</div>`;
const ps = a => a.map(p => `<p>${esc(p)}</p>`).join('');
const ul = a => `<ul>${a.map(f => `<li>${esc(f)}</li>`).join('')}</ul>`;
function setFav() { const on = !!S.fav[cur.id]; favBtn.textContent = on ? '★' : '☆'; favBtn.setAttribute('aria-pressed', on); favBtn.setAttribute('aria-label', on ? 'Retirer des favoris' : 'Ajouter aux favoris'); }
favBtn.addEventListener('click', () => { if (S.fav[cur.id]) delete S.fav[cur.id]; else S.fav[cur.id] = 1; save(); setFav(); });

function seriesBlock(c) {
  if (!c.series) return '';
  const eps = CARDS.filter(x => x.series && x.series.id === c.series.id);
  const nxt = eps.find(x => x.series.ep === c.series.ep + 1);
  const name = c.series.name ? `« ${esc(c.series.name)} » — ` : '';
  if (nxt) return `<p class="series">${name}À suivre : <a href="#" data-open="${esc(nxt.id)}">épisode ${nxt.series.ep} — ${esc(nxt.title)}</a></p>`;
  if (c.series.ep < c.series.total) return `<p class="series note">${name}L'épisode ${c.series.ep + 1} arrive bientôt.</p>`;
  return `<p class="series note">${name}Dernier épisode de la série.</p>`;
}

// Tout le contenu à lire d'une carte (sans le quiz).
function contentBlocks(c) {
  let h = '';
  if (c.big) h += `<div class="blk"><div class="big">${esc(c.big)}</div></div>`;
  if (c.verdict) h += `<div class="blk"><span class="vf">${esc(c.verdict)}</span></div>`;
  if (c.fmt !== 'enigme') h += blk("L'accroche", `<p>${esc(c.hook)}</p>`);
  if (c.cmp) h += blk('Côte à côte', `<div class="cmp">${c.cmp.map(([t, d]) => `<div><b>${esc(t)}</b>${esc(d)}</div>`).join('')}</div>`);
  if (c.facts) h += blk('<span class="tag" style="color:var(--ok)">Faits établis</span>', ul(c.facts));
  if (c.who) h += blk('<span class="tag" style="color:var(--blue)">Position de chaque acteur</span>', c.who.map(([w, d]) => `<div class="who"><b>${esc(w)}</b> — ${esc(d)}</div>`).join(''));
  if (c.debate) h += blk('<span class="tag" style="color:var(--red)">Points de désaccord</span>', ul(c.debate));
  if (c.core) h += blk(c.fmt === 'enigme' ? 'La solution' : "L'essentiel", ps(c.core));
  if (c.ex) h += blk('Exemple concret', `<p>${esc(c.ex)}</p>`);
  if (c.deep) h += blk(c.fmt === 'enigme' ? "L'idée à retenir" : 'Pour aller plus loin', `<p>${esc(c.deep)}</p>`);
  if (c.book) h += blk('Pour aller vraiment plus loin', `<p>Un livre : <a class="lnk" href="${esc(c.book.url)}" target="_blank" rel="noopener">${esc(c.book.title)}</a>, de ${esc(c.book.author)}.</p>`);
  return h;
}
const srcBlock = c => blk('Sources', `<ul class="src">${(c.src || []).map(([t, u]) => `<li><a href="${esc(u)}" target="_blank" rel="noopener">${esc(t)}</a></li>`).join('')}</ul>`);
// En révision, les réponses changent de place : il faut se souvenir de l'idée, pas de la position.
function order(n, mix) {
  const a = [...Array(n).keys()];
  if (mix) for (let i = n - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
const quizBlock = (c, mix) => blk(mix ? "Tu t'en souviens ?" : 'Mini-quiz', c.quiz.map((q, i) => `<div class="q" data-q="${i}"><p>${esc(q.q)}</p><div class="opts">${order(q.o.length, mix).map(j => `<button data-j="${j}">${esc(q.o[j])}</button>`).join('')}</div><p class="why" hidden>${esc(q.w)}</p></div>`).join('') + '<p class="srs" id="srsMsg" role="status" hidden></p>');
// Creuser un sujet : tout de suite avec Claude, ou en mini-série fabriquée la nuit (commande passée par un ticket GitHub).
const digId = id => ('creuser-' + id).slice(0, 60).replace(/-+$/, '');
function digQuestion(c) {
  return `J'ai lu une petite leçon intitulée « ${c.title} » (${catOf(c).name}) et je veux creuser ce sujet.\n\nCe que j'ai déjà lu :\n${[c.riddle, ...(c.facts || []), ...(c.core || []), c.deep].filter(Boolean).map(x => '- ' + x).join('\n')}\n\nEmmène-moi plus loin, comme un bon prof : une idée à la fois, avec des exemples concrets. Après chaque idée, pose-moi une question pour vérifier que j'ai compris, puis attends ma réponse. Distingue ce qui est établi de ce qui est débattu. À la fin, conseille-moi un livre dont tu as vérifié l'existence, en français ou en espagnol.`;
}
function digBlock(c) {
  const done = CARDS.filter(x => x.series && x.series.id === digId(c.id)).sort((a, b) => a.series.ep - b.series.ep)[0];
  const url = `https://github.com/${CFG.repo}/issues/new?` + new URLSearchParams({ title: 'Creuser : ' + c.title, body: `carte : ${c.id}\n\nTouche le bouton vert pour commander la mini-série. Ne modifie pas la première ligne.` });
  const order = done ? `<button data-open="${esc(done.id)}"><b>Ta mini-série est là</b><span>Commencer à l'épisode 1</span></button>`
    : CFG.repo && !(c.series && c.series.id.startsWith('creuser-')) ? `<a href="${esc(url)}" target="_blank" rel="noopener"><b>En mini-série</b><span>5 épisodes, un par jour, dès demain si tout va bien. Valide la page GitHub qui s'ouvre.</span></a>` : '';
  return `<button class="ghost dig" id="digBtn" aria-expanded="false" aria-controls="dig">Creuser ce sujet</button><div class="digs" id="dig" hidden><a id="digNow" href="https://claude.ai/new?q=${esc(encodeURIComponent(digQuestion(c)))}" target="_blank" rel="noopener"><b>Tout de suite</b><span>Avec Claude. La question est aussi copiée : colle-la si la page s'ouvre vide.</span></a>${order}</div>`;
}
const nextBlock = '<button class="next" id="nextBtn">Carte suivante</button>';

// Avant de lire : deviner (vrai ou faux, ou le chiffre du jour).
function guessBlock(c) {
  const inner = c.verdict
    ? '<p class="ask">Vrai ou faux ?</p><div class="opts duo"><button data-g="VRAI">Vrai</button><button data-g="FAUX">Faux</button></div>'
    : `<p class="ask">${esc(c.guess.q)}</p><div class="opts">${c.guess.o.map((o, j) => `<button data-g="${j}">${esc(o)}</button>`).join('')}</div>`;
  return blk('À toi de deviner', inner + '<p class="srs" id="guessMsg" role="status" hidden></p>');
}
function riddleBlock(c) {
  const q = c.quiz[0];
  return blk("L'énigme", `<p>${esc(c.hook)}</p><p>${esc(c.riddle)}</p>`)
    + `<div class="blk" id="riddle"><p class="ask">${esc(q.q)}</p><div class="opts">${q.o.map((o, j) => `<button data-r="${j}">${esc(o)}</button>`).join('')}</div>`
    + `<p class="hintbox" id="hint" hidden>${esc(c.hint)}</p><p class="srs" id="riddleMsg" role="status" hidden></p>`
    + '<div class="ract" id="ract"><button id="hintBtn">Un indice</button><button id="skipBtn">Voir la solution</button></div></div>';
}
function reveal() { const r = $('rest'); r.hidden = false; r.classList.add('in'); }
function guessed(b) {
  const box = b.closest('.opts'); if (box.dataset.done) return; box.dataset.done = 1;
  const right = cur.verdict || String(cur.guess.a), ok = b.dataset.g === right;
  box.querySelectorAll('button').forEach(x => { if (x.dataset.g === right) x.classList.add('good'); else if (x === b) x.classList.add('bad'); });
  const m = $('guessMsg'); m.hidden = false;
  m.textContent = ok ? 'Bien vu !' : cur.verdict ? `Raté : la bonne réponse était « ${cur.verdict === 'VRAI' ? 'Vrai' : 'Faux'} ». Voici pourquoi.` : 'Raté, et c\'est souvent là qu\'on retient le mieux.';
  reveal();
}
// Énigme : ni révision ni pénalité. Trouvée, ratée ou passée, elle compte simplement comme lue.
function solved(b) {
  const box = $('riddle').querySelector('.opts'); if (box.dataset.done) return; box.dataset.done = 1;
  const q = cur.quiz[0], ok = !!b && +b.dataset.r === q.a;
  box.querySelectorAll('button').forEach(x => { if (+x.dataset.r === q.a) x.classList.add('good'); else if (x === b) x.classList.add('bad'); });
  $('ract').hidden = true;
  const m = $('riddleMsg'); m.hidden = false;
  m.textContent = (ok ? 'Bravo, tu as trouvé ! ' : b ? 'Pas cette fois. ' : '') + q.w;
  markRead(); reveal();
}

function openCard(id) {
  const c = BY_ID.get(id); if (!c) return;
  if (!reader.classList.contains('open')) lastFocus = id;
  cur = c; answered = 0; missed = false;
  mode = isDue(id) ? 'review' : S.read[id] ? 'full' : c.fmt === 'enigme' ? 'riddle' : (c.verdict || c.guess) ? 'guess' : 'full';
  if (!view.includes(id)) view = CARDS.map(x => x.id);
  reader.setAttribute('style', vars(c.cat));
  const top = `<div class="hero"><div class="wrap"><span class="fmt">${esc(fmtLabel(c))}</span><h2>${esc(c.title)}</h2><div class="cat">${esc(catOf(c).name)} · ${mode === 'review' ? 'révision éclair' : c.min + ' min'}</div></div></div>`;
  const rest = inner => `<div id="rest" hidden>${inner}</div>`;
  let h;
  if (mode === 'review') h = quizBlock(c, true) + nextBlock + '<button class="ghost" id="reread">Relire la carte</button>' + rest(contentBlocks(c) + srcBlock(c) + seriesBlock(c) + digBlock(c));
  else if (mode === 'riddle') h = riddleBlock(c) + rest(contentBlocks(c) + srcBlock(c) + digBlock(c) + nextBlock);
  else if (c.fmt === 'enigme') h = blk("L'énigme", `<p>${esc(c.hook)}</p><p>${esc(c.riddle)}</p><p class="ask">${esc(c.quiz[0].q)}</p>`) + blk('La réponse', `<p>${esc(c.quiz[0].o[c.quiz[0].a])}</p>`) + contentBlocks(c) + srcBlock(c) + digBlock(c) + nextBlock;
  else {
    const full = contentBlocks(c) + quizBlock(c, false) + srcBlock(c) + seriesBlock(c) + digBlock(c) + nextBlock;
    h = mode === 'guess' ? guessBlock(c) + rest(full) : full;
  }
  body.innerHTML = top + '<div class="wrap">' + h + '</div>';
  setFav();
  reader.classList.add('open'); reader.scrollTop = 0; document.body.style.overflow = 'hidden';
  const i = view.indexOf(id);
  $('pos').textContent = (i + 1) + '/' + view.length;
  $('bar').style.width = '0';
  $('close').focus();
}
function closeCard() {
  reader.classList.remove('open'); document.body.style.overflow = '';
  refresh();
  const b = lastFocus && document.querySelector(`.item[data-id="${CSS.escape(lastFocus)}"]`);
  if (b) b.focus();
}
$('close').addEventListener('click', closeCard);
document.addEventListener('keydown', e => { if (e.key === 'Escape' && reader.classList.contains('open')) closeCard(); });
reader.addEventListener('scroll', () => { const m = reader.scrollHeight - reader.clientHeight; $('bar').style.width = (m > 0 ? Math.min(100, reader.scrollTop / m * 100) : 100) + '%'; });
body.addEventListener('click', e => {
  const link = e.target.closest('[data-open]');
  if (link) { e.preventDefault(); openCard(link.dataset.open); return; }
  if (e.target.id === 'nextBtn') {
    if (inToday()) {
      // Sélection du jour : on passe à la prochaine carte encore à faire, ou on revient à l'accueil.
      const left = daily().map(c => c.id).filter(id => id !== cur.id);
      if (!left.length) { closeCard(); return; }
      const after = view.slice(view.indexOf(cur.id) + 1).find(id => left.includes(id));
      openCard(after || left[0]); return;
    }
    const i = view.indexOf(cur.id); openCard(view[(i + 1) % view.length]); return;
  }
  if (e.target.id === 'digBtn') { const d = $('dig'); d.hidden = !d.hidden; e.target.setAttribute('aria-expanded', !d.hidden); if (!d.hidden) d.scrollIntoView({ block: 'nearest' }); return; }
  if (e.target.closest('#digNow')) { try { navigator.clipboard.writeText(digQuestion(cur)).catch(() => {}); } catch {} return; }
  if (e.target.id === 'hintBtn') { $('hint').hidden = false; e.target.hidden = true; return; }
  if (e.target.id === 'skipBtn') { solved(null); return; }
  if (e.target.id === 'reread') { e.target.hidden = true; reveal(); return; }
  const b = e.target.closest('.opts button'); if (!b) return;
  if (b.dataset.g !== undefined) { guessed(b); return; }
  if (b.dataset.r !== undefined) { solved(b); return; }
  const qd = b.closest('.q'); if (qd.dataset.done) return; qd.dataset.done = 1;
  const q = cur.quiz[+qd.dataset.q], j = +b.dataset.j;
  qd.querySelectorAll('.opts button').forEach((x, k) => { if (k === q.a) x.classList.add('good'); else if (k === j) x.classList.add('bad'); });
  qd.querySelector('.why').hidden = false;
  if (j !== q.a) missed = true;
  answered++;
  if (answered === cur.quiz.length) finish();
});
const inToday = () => filter === 'today' && !query;
function finish() {
  const m = $('srsMsg'); m.hidden = false;
  const r = S.srs[cur.id];
  // Le calendrier n'avance que pour une carte nouvelle ou une révision due : relire en avance ne compte pas.
  if (!r || r.due <= today()) {
    const n = review(cur.id, !missed);
    m.textContent = missed ? `Pas tout juste : cette carte reviendra dans ${n} jours pour la revoir.` : `Bravo ! Prochaine révision dans ${n} jours.`;
  } else {
    const n = daysBetween(today(), r.due);
    m.textContent = `Relecture libre : la révision reste prévue dans ${n} jour${n > 1 ? 's' : ''}.`;
  }
  markRead();
}
function markRead() {
  if (!S.read[cur.id]) S.read[cur.id] = today();
  if (!S.days.includes(today())) S.days.push(today());
  save(); stats();
  if (inToday() && !daily().some(c => c.id !== cur.id)) $('nextBtn').textContent = "Sélection terminée — retour à l'accueil";
}

// ---------- Sauvegarde ----------
const msg = t => { $('bkMsg').textContent = t; };
const exportData = () => JSON.stringify({ app: 'savoir', exported: today(), ...S }, null, 1);
function restore(d) {
  const s = migrate(d);
  const n = Object.keys(s.read).length;
  if (!confirm(`Remplacer ta progression actuelle par cette sauvegarde (${n} carte${n > 1 ? 's' : ''} lue${n > 1 ? 's' : ''}) ?`)) return msg('Restauration annulée.');
  delete s.app; delete s.exported;
  S = s; save(); refresh();
  msg('Progression restaurée.');
}
$('bkExport').addEventListener('click', async () => {
  const name = `savoir-sauvegarde-${today()}.json`;
  const file = new File([exportData()], name, { type: 'application/json' });
  // Sur téléphone, la feuille de partage permet d'enregistrer dans Fichiers, Drive ou de s'envoyer le fichier.
  if (matchMedia('(pointer:coarse)').matches && navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: 'Sauvegarde Savoir' }); msg('Sauvegarde partagée.'); return; }
    catch (e) { if (e.name === 'AbortError') return msg('Export annulé.'); }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file); a.download = name;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  msg('Fichier ' + name + ' enregistré.');
});
$('bkFile').addEventListener('change', async e => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f) return;
  try { restore(JSON.parse(await f.text())); }
  catch { msg("Ce fichier n'est pas une sauvegarde Savoir valide."); }
});
$('bkCopy').addEventListener('click', async () => {
  const code = btoa(unescape(encodeURIComponent(JSON.stringify(S))));
  $('bkCode').value = code;
  try { await navigator.clipboard.writeText(code); msg('Code copié. Colle-le dans une note ou un mail pour le garder.'); }
  catch { $('bkCode').select(); msg('Copie automatique impossible : sélectionne le code ci-dessus et copie-le.'); }
});
$('bkLoad').addEventListener('click', () => {
  try { restore(JSON.parse(decodeURIComponent(escape(atob($('bkCode').value.trim()))))); }
  catch { msg("Ce code n'est pas valide. Vérifie qu'il est complet."); }
});

// ---------- Démarrage et mises à jour ----------
function toast(t) { const el = $('toast'); el.textContent = t; el.hidden = !t; }
async function update() {
  try {
    await loadContent();
    if (S.known && CARDS.length > S.known) {
      const n = CARDS.length - S.known;
      toast(`${n} nouvelle${n > 1 ? 's' : ''} carte${n > 1 ? 's' : ''} depuis ta dernière visite.`);
    }
    S.known = CARDS.length; save();
  } catch (e) {
    if (!CARDS.length) { $('list').innerHTML = '<p class="empty">Impossible de charger les cartes. Vérifie ta connexion, puis rouvre l\'app.</p>'; return; }
  }
  if (!reader.classList.contains('open')) refresh(); else stats();
}
update();
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') update(); });

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
$('ver').textContent = 'Savoir · données v' + DATA_VERSION + (FAKE ? ' · jour simulé : ' + FAKE : '');

// Accès pour les tests automatisés.
window.__savoir = { get S() { return S; }, review, today, migrate };
}
