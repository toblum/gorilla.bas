import { mkdir, copyFile, readFile, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';

const files = ['index.html', 'style.css', 'start-dialog.css', 'bananapolis.css', 'fonts/bricolage-grotesque.woff2', 'fonts/figtree.woff2', 'fonts/OFL.txt', 'welcome.js', 'engine.js', 'engine3d.js', 'missions3d.js', 'rocket3d.js', 'lands3d.js', 'view3d.js', 'sky3d.js', 'effects3d.js', 'wonders3d.js', 'city3d.js', 'gorilla3d.js', 'sound.js', 'sound3d.js', 'visuals.js', 'scenery.js', 'finale.js', 'game.js', 'classic-font.js', 'classic.js', 'classic-ui.js', 'classic-sound.js', 'favicon.svg',
  // The 3D mode of version 1.4 on a page of its own.
  '3d/index.html', '3d/style.css', '3d/start-dialog.css', '3d/welcome.js', '3d/engine3d.js', '3d/view3d.js', '3d/city3d.js', '3d/gorilla3d.js', '3d/sound.js', '3d/finale.js', '3d/game.js'];
let commit = process.env.SOURCE_COMMIT || process.env.GITHUB_SHA;
if (!commit) {
  try { commit = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(); } catch { commit = 'local'; }
}
if (!/^(?:[a-f0-9]{7,40}|local)$/.test(commit)) throw new Error('Invalid source commit');
const { version } = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
const label = `${version} · ${commit.slice(0, 7)}`;
await mkdir('dist/3d', { recursive: true });
await mkdir('dist/fonts', { recursive: true });
for (const file of files) await copyFile(file, `dist/${file}`);
const html = await readFile('dist/index.html', 'utf8');
if (!html.includes('id="build-version"')) throw new Error('Missing footer version element');
await writeFile('dist/index.html', html.replace(/(<span id="build-version">)[^<]*(<\/span>)/, `$1VERSION ${label}$2`));
await writeFile('dist/version.json', JSON.stringify({ version, commit }) + '\n');
console.log(`Built Gorillas ${label}`);
