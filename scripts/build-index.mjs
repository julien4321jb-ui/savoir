// Reconstruit data/index.json (liste légère) et data/topics.json (anti-doublons)
// à partir de tous les fichiers data/cards/AAAA-MM-JJ.json.
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export async function buildIndex(dataDir = join(ROOT, 'data')) {
  const CARDS_DIR = join(dataDir, 'cards');
  const names = (await readdir(CARDS_DIR)).filter(f => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort();
  const files = [], cards = [], topics = [];
  for (const f of names) {
    const list = JSON.parse(await readFile(join(CARDS_DIR, f), 'utf8'));
    // Empreinte du contenu : une carte corrigée est retéléchargée par les téléphones.
    files.push({ f, n: list.length, h: createHash('sha256').update(JSON.stringify(list)).digest('hex').slice(0, 8) });
    for (const c of list) {
      cards.push({ id: c.id, cat: c.cat, fmt: c.fmt, title: c.title, created: c.created, file: f });
      topics.push({ id: c.id, cat: c.cat, title: c.title, keywords: c.keywords || [] });
    }
  }
  const ids = new Set();
  for (const c of cards) { if (ids.has(c.id)) throw new Error('Identifiant en double : ' + c.id); ids.add(c.id); }
  // "rev" change dès que le contenu change : l'app s'en sert pour savoir s'il y a du nouveau.
  const rev = names.length ? names[names.length - 1].slice(0, 10) + '-' + cards.length + '-' + createHash('sha256').update(files.map(x => x.h).join()).digest('hex').slice(0, 8) : '0';
  await writeFile(join(dataDir, 'index.json'), JSON.stringify({ rev, files, cards }, null, 1) + '\n');
  await writeFile(join(dataDir, 'topics.json'), JSON.stringify(topics, null, 1) + '\n');
  return { files: files.length, cards: cards.length };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const r = await buildIndex();
  console.log(`Index : ${r.cards} cartes dans ${r.files} fichier(s).`);
}
