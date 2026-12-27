// Service worker : garde l'app et les cartes déjà téléchargées pour l'usage hors ligne.
// VERSION est remplacée automatiquement au déploiement (empreinte des fichiers de l'app).
const VERSION = 'dev';
const SHELL = 'savoir-app-' + VERSION;
const DATA = 'savoir-cartes';
const FONTS = 'savoir-polices';
const FILES = ['./', 'index.html', 'app.css', 'app.js', 'manifest.webmanifest', 'config.json', 'data/index.json',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-maskable-512.png', 'icons/apple-touch-icon.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(SHELL).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(async keys => {
      const old = keys.filter(k => k.startsWith('savoir-app-') && k !== SHELL);
      await Promise.all(old.map(k => caches.delete(k)));
      await self.clients.claim();
      // Mise à jour de l'app : la page ouverte se recharge pour passer tout de suite à la nouvelle version.
      if (old.length) for (const c of await self.clients.matchAll({ type: 'window' })) c.navigate(c.url).catch(() => {});
    }));
});

// Réseau d'abord (contenu frais), cache si hors ligne.
async function networkFirst(req, cacheName) {
  const cache = await caches.open(cacheName);
  try {
    const res = await fetch(req, { cache: 'no-cache' });
    if (res.ok) cache.put(req, res.clone());
    return res;
  } catch {
    return (await cache.match(req, { ignoreSearch: true })) || Response.error();
  }
}
// Cache d'abord (fichiers qui ne changent pas), réseau sinon.
async function cacheFirst(req, cacheName) {
  const cache = await caches.open(cacheName);
  const hit = await cache.match(req);
  if (hit) return hit;
  let res;
  try { res = await fetch(req); }
  catch (err) { const old = await cache.match(req, { ignoreSearch: true }); if (old) return old; throw err; } // hors ligne : version précédente du fichier
  if (res.ok || res.type === 'opaque') cache.put(req, res.clone());
  return res;
}

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com') { e.respondWith(cacheFirst(req, FONTS)); return; }
  if (url.origin !== location.origin) return;
  const path = url.pathname.slice(new URL(self.registration.scope).pathname.length);
  // Fichiers de cartes : l'adresse contient le nombre de cartes (?n=…), un fichier modifié a donc une nouvelle adresse.
  if (path.startsWith('data/cards/')) { e.respondWith(cacheFirst(req, DATA)); return; }
  if (path === 'data/index.json' || path === 'config.json') { e.respondWith(networkFirst(req, SHELL)); return; }
  // Page et fichiers de l'app : version en cache (renouvelée à chaque déploiement), réseau en secours.
  e.respondWith(caches.open(SHELL).then(c => c.match(req, { ignoreSearch: true })).then(hit => hit || fetch(req)));
});
