// Télécharge les polices du site, servies ensuite par le site lui-même (plus rapide, et Google ne voit pas les visiteurs).
// À relancer après avoir ajouté ou retiré une icône dans src/lib/icons.ts : npm run polices
import { readFile, writeFile } from 'node:fs/promises';

const DOSSIER = new URL('../src/assets/polices/', import.meta.url);
// Google choisit le format selon le navigateur : celui-ci reçoit du woff2 variable
const NAVIGATEUR = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';

async function lire(url) {
  const res = await fetch(url, { headers: { 'user-agent': NAVIGATEUR } });
  if (!res.ok) throw new Error(`${res.status} ${url.slice(0, 100)}`);
  return res;
}
async function police(cssUrl, sousEnsemble, fichier) {
  const css = await (await lire(cssUrl)).text();
  const bloc = sousEnsemble ? css.split(`/* ${sousEnsemble} */`)[1] : css;
  const url = bloc?.match(/url\((https:\/\/fonts\.gstatic\.com\/[^)]+)\) format\('woff2'\)/)?.[1];
  if (!url) throw new Error(`Police introuvable : ${fichier}`);
  const octets = Buffer.from(await (await lire(url)).arrayBuffer());
  if (octets.subarray(0, 4).toString() !== 'wOF2') throw new Error(`Fichier inattendu : ${fichier}`);
  await writeFile(new URL(fichier, DOSSIER), octets);
  console.log(fichier, `${Math.round(octets.length / 1024)} Ko`);
}

const source = await readFile(new URL('../src/lib/icons.ts', import.meta.url), 'utf8');
const icones = [...source.split('ICONS = [')[1].split(']')[0].matchAll(/'([a-z0-9_]+)'/g)].map((m) => m[1]).sort();

const nunito = 'https://fonts.googleapis.com/css2?family=Nunito:wght@400..800&display=swap';
await police(nunito, 'latin', 'nunito-latin.woff2');
await police(nunito, 'latin-ext', 'nunito-latin-ext.woff2');
await police(`https://fonts.googleapis.com/css2?family=Material+Symbols+Rounded:opsz,wght,FILL,GRAD@24,400,0..1,0&icon_names=${icones.join(',')}`, null, 'icones.woff2');
await writeFile(new URL('liste.ts', DOSSIER),
  `// Écrit par scripts/polices.mjs : icônes contenues dans icones.woff2 (vérifié à la compilation)\nexport const ICONES_POLICE = '${icones.join(',')}';\n`);
