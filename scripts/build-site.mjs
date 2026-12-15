// Prépare le dossier _site publié sur GitHub Pages : l'app, les cartes et la configuration.
// La version du service worker devient l'empreinte des fichiers de l'app, pour que les téléphones
// récupèrent automatiquement une nouvelle version de l'app quand elle change.
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { ROOT } from './lib/util.mjs';

const OUT = join(ROOT, '_site');
const APP = join(ROOT, 'app');

function files(dir) {
  return readdirSync(dir).sort().flatMap(n => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? files(p) : [p];
  });
}

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
cpSync(APP, OUT, { recursive: true });
cpSync(join(ROOT, 'config.json'), join(OUT, 'config.json'));
mkdirSync(join(OUT, 'data'));
cpSync(join(ROOT, 'data', 'cards'), join(OUT, 'data', 'cards'), { recursive: true });
cpSync(join(ROOT, 'data', 'index.json'), join(OUT, 'data', 'index.json'));

const hash = createHash('sha256');
for (const f of [...files(APP), join(ROOT, 'config.json')]) hash.update(f.slice(ROOT.length)).update(readFileSync(f));
const version = hash.digest('hex').slice(0, 12);
const sw = join(OUT, 'sw.js');
const src = readFileSync(sw, 'utf8');
if (!src.includes("const VERSION = 'dev';")) throw new Error('sw.js : ligne VERSION introuvable');
writeFileSync(sw, src.replace("const VERSION = 'dev';", `const VERSION = '${version}';`));
writeFileSync(join(OUT, '.nojekyll'), '');
console.log(`_site prêt (version de l'app ${version}).`);
