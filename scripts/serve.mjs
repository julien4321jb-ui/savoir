// Petit serveur local pour tester l'app : reproduit la structure du site publié
//   /            -> app/
//   /data/...    -> data/
//   /config.json -> config.json
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { join, dirname, extname, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = +process.env.PORT || 5173;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml' };

function resolve(urlPath) {
  const p = normalize(decodeURIComponent(urlPath)).replace(/^[\\/]+/, '');
  if (p.startsWith('..')) return null;
  if (p === 'config.json') return join(ROOT, 'config.json');
  if (p.startsWith('data')) return join(ROOT, p);
  return join(ROOT, 'app', p || 'index.html');
}

createServer(async (req, res) => {
  let file = resolve(new URL(req.url, 'http://x').pathname);
  try {
    if (!file) throw 0;
    if ((await stat(file)).isDirectory()) file = join(file, 'index.html');
    const body = await readFile(file);
    res.writeHead(200, { 'Content-Type': TYPES[extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(body);
  } catch { res.writeHead(404); res.end('Introuvable'); }
}).listen(PORT, () => console.log(`Savoir : http://localhost:${PORT}`));
