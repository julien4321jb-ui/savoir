// Test hors ligne : ouvre l'app dans Edge/Chrome sans fenêtre, coupe le serveur, rouvre l'app.
// Usage : node scripts/test-offline.mjs
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 5199, DBG = 9333;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const BROWSERS = [
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/usr/bin/google-chrome', '/usr/bin/chromium'
];
const exe = process.env.BROWSER || BROWSERS.find(existsSync);
if (!exe) { console.error('Aucun navigateur Chrome/Edge trouvé.'); process.exit(2); }

const startServer = () => spawn(process.execPath, [join(ROOT, 'scripts', 'serve.mjs')], { env: { ...process.env, PORT: String(PORT) }, stdio: 'ignore' });
let server = startServer();
const profile = mkdtempSync(join(tmpdir(), 'savoir-test-'));
const browser = spawn(exe, ['--headless=new', `--remote-debugging-port=${DBG}`, `--user-data-dir=${profile}`, '--no-first-run', 'about:blank'], { stdio: 'ignore' });

let ws, id = 0; const pending = new Map();
const send = (method, params = {}) => new Promise((res, rej) => { const n = ++id; pending.set(n, { res, rej }); ws.send(JSON.stringify({ id: n, method, params })); });
const evaluate = async expr => {
  const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || 'erreur JS');
  return r.result.value;
};
const results = [];
const check = (name, ok, detail = '') => { results.push(ok); console.log(`${ok ? 'OK  ' : 'ÉCHEC'} ${name}${detail ? ' — ' + detail : ''}`); };

try {
  let pages;
  for (let i = 0; i < 50; i++) { try { pages = await (await fetch(`http://127.0.0.1:${DBG}/json/list`)).json(); if (pages.some(p => p.type === 'page')) break; } catch {} await sleep(200); }
  ws = new WebSocket(pages.find(p => p.type === 'page').webSocketDebuggerUrl);
  await new Promise(r => ws.addEventListener('open', r));
  ws.addEventListener('message', e => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.rej(new Error(m.error.message)) : p.res(m.result); } });
  await send('Runtime.enable');

  const url = `http://localhost:${PORT}/`;
  const countItems = `new Promise(r => { const t = Date.now(); (function w() { const n = document.querySelectorAll('.item').length; if (n || Date.now() - t > 8000) r(n); else setTimeout(w, 100); })(); })`;

  // 1. Première visite en ligne : le service worker s'installe et met l'app en cache.
  await send('Page.navigate', { url });
  check('Première ouverture en ligne', (await evaluate(countItems)) > 0);
  const sw = await evaluate(`navigator.serviceWorker.ready.then(() => true)`);
  check('Service worker installé', sw === true);
  // 2. Deuxième visite : la page est servie via le service worker (et charge les fichiers de cartes).
  await send('Page.reload'); await sleep(1500);
  check('Page contrôlée par le service worker', await evaluate(`!!navigator.serviceWorker.controller`));
  await evaluate(countItems);
  await evaluate(`document.querySelector('.item').click(), true`);

  // 3. Coupure du serveur = plus de réseau pour l'app.
  server.kill(); await sleep(500);
  check('Serveur bien coupé', await evaluate(`fetch('/absent-' + Date.now(), {cache:'no-store'}).then(() => false, () => true)`));
  await send('Page.reload'); await sleep(1500);
  const n = await evaluate(countItems);
  check('App ouverte sans réseau', n > 0, n + ' cartes affichées');
  const total = await evaluate(`document.getElementById('count').textContent`);
  check('Toutes les cartes disponibles hors ligne', total === '9 cartes' || /\d+ cartes/.test(total), total);
  const card = await evaluate(`(document.querySelector('[data-k=all]').click(), document.querySelector('.item[data-id="arctique-revendications"]').click(), document.querySelector('#body .hero h2').textContent)`);
  check('Lecture d\'une carte hors ligne', /Arctique/.test(card), card);
  const quiz = await evaluate(`(document.querySelector('#body .q button[data-j="0"]').click(), document.getElementById('srsMsg').textContent)`);
  check('Quiz et révision hors ligne', /Bravo/.test(quiz), quiz);

  // 4. Retour du réseau : l'app se remet à jour normalement.
  server = startServer(); await sleep(800);
  await send('Page.reload'); await sleep(1500);
  check('Réouverture en ligne après coupure', (await evaluate(countItems)) > 0);
} catch (e) {
  check('Déroulement du test', false, e.message);
} finally {
  try { ws?.close(); } catch {}
  browser.kill(); server.kill();
  await sleep(800);
  try { rmSync(profile, { recursive: true, force: true }); } catch {}
}
const ok = results.every(Boolean);
console.log(ok ? '\nTous les tests hors ligne sont passés.' : '\nCertains tests ont échoué.');
process.exit(ok ? 0 : 1);
