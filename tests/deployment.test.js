const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('Self-hosting manifest includes every local script and linked asset', () => {
  const root = path.join(__dirname, '..');
  const readme = fs.readFileSync(path.join(root, 'README.md'), 'utf8');
  const section = readme.split('## Selbst hosten')[1].split('###')[0];
  const files = section.match(/```text\n([\s\S]*?)```/)[1].trim().split('\n');
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const assets = [...html.matchAll(/<(?:script|link)\b[^>]*?(?:src|href)="([^"]+)"/g)]
    .map(match => match[1].split('?')[0]).filter(asset => !/^(?:https?:)?\/\//.test(asset));
  const simple = fs.readFileSync(path.join(root, '3d/index.html'), 'utf8'), linked = [...simple.matchAll(/<(?:script|link)\b[^>]*?(?:src|href)="([^"]+)"/g)].map(match => path.posix.normalize(`3d/${match[1].split('?')[0]}`));
  // Fonts are named in the style sheets; their licence travels with them.
  const fonts = assets.filter(asset => asset.endsWith('.css')).flatMap(sheet => [...fs.readFileSync(path.join(root, sheet), 'utf8').matchAll(/url\(([^)]+)\)/g)].map(match => match[1])); assert.equal(fonts.length, 2);
  assert.deepEqual([...files].sort(), [...new Set(['index.html', ...assets, ...fonts, 'fonts/OFL.txt', '3d/index.html', ...linked])].sort());
  assert.equal(new Set(files).size, files.length);
  for (const file of files) assert.ok(fs.existsSync(path.join(root, file)), `${file} exists`);
});
test('The build publishes exactly the documented files', () => {
  const root = path.join(__dirname, '..');
  const readme = fs.readFileSync(path.join(root, 'README.md'), 'utf8');
  const documented = readme.split('## Selbst hosten')[1].match(/```text\n([\s\S]*?)```/)[1].trim().split('\n');
  const build = fs.readFileSync(path.join(root, 'scripts/build.mjs'), 'utf8');
  const published = [...build.match(/const files = \[([^\]]+)\]/)[1].matchAll(/'([^']+)'/g)].map(match => match[1]);
  assert.deepEqual([...published].sort(), [...documented].sort());
  assert.equal(published.length, 41);
});
