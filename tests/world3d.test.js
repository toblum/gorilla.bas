/* Version 2.5: five more kinds of city with rules of their own, what there is to discover in them, and the closer look. */
const test = require('node:test'), assert = require('node:assert/strict');
const lab = require('./render-lab.js'), engine = require('../engine3d.js'), { Game3D, PLACES, DISTRICTS, CELL } = engine;
const { CameraRig } = require('../view3d.js'), { album } = require('../wonders3d.js'), lands = require('../lands3d.js'), report = require('../game.js');
const NEW = ['desert', 'jungle', 'alpine', 'arctic', 'volcano'], KINDS = Object.keys(DISTRICTS);
const city = (place, n = 1, options = {}) => { let s = n * 7919 + 13; return new Game3D({ place, target: 3, ...options }, () => { s = s * 16807 % 2147483647; return s / 2147483647; }); };
const run = g => { for (let i = 0; i < 9000 && ['flying', 'impact', 'jumping'].includes(g.phase); i++) g.update(1 / 20); return g; };

test('Ten kinds of city: each can be chosen, its code leads back to it, and codes without a prefix keep to the first five', () => {
  assert.equal(KINDS.length, 10); for (const id of NEW) assert.ok(engine.RULES[id].text.length > 20 && lands.palettes[id], id);
  for (const id of KINDS) { const g = city(id), again = new Game3D({ seed: g.seed }); assert.equal(g.district.id, id); assert.ok(g.seed.startsWith(`${PLACES[id]}-`), g.seed); assert.equal(again.district.id, id); assert.deepEqual(again.buildings.map(b => [b.x, b.z, b.height]), g.buildings.map(b => [b.x, b.z, b.height])); }
  for (const seed of ['START8', 'MOND', 'KIPP1', 'ZWEI2']) assert.ok(!NEW.includes(new Game3D({ seed }).district.id), seed);
  const met = new Set(); for (let n = 1; n < 45; n++) met.add(city('random', n).district.id); assert.ok(NEW.filter(id => met.has(id)).length >= 4 && met.size >= 8, [...met].join());
});
test('The desert wind keeps its direction and grows, then lies down', () => {
  for (let n = 1; n < 5; n++) { const g = city('desert', n), winds = [0, 1, 2, 3].map(i => g.gust(i * 2)), speed = winds.map(w => Math.hypot(w.x, w.z)); assert.ok(speed[0] < speed[1] && speed[1] < speed[2] && speed[3] < speed[0], speed.join()); for (const w of winds.slice(1, 3)) assert.ok((w.x * winds[0].x + w.z * winds[0].z) / Math.hypot(w.x, w.z) / speed[0] > .95); }
});
test('A forest park throws a banana back exactly once', () => {
  const g = city('jungle', 2), p = g.plots.find(q => q.kind === 'park'); let sprung = false;
  for (const angle of [45, 60, 70]) { const s = g.solve(0, angle, { to: { x: p.x + 32, y: 12, z: p.z + 32 } }); if (!s) continue; const h = g.rehearse(0, angle, Math.round(s.power), Math.round(s.direction)), leaves = h.events.filter(e => e.type === 'bounce' && e.surface === 'leaves'); assert.ok(leaves.length <= 1); if (leaves.length) { sprung = true; assert.ok(Math.abs(leaves[0].y - 15) < 6, `${leaves[0].y}`); } }
  assert.ok(sprung);
});
test('A near miss sets a gorilla sliding on ice only', () => {
  const slides = (place, k) => { const g = city(place, k); let n = 0; for (const along of [-18, -9, 9, 18]) for (const across of [-9, 0, 9]) { const s = g.solve(0, 58, { along, across }); if (s) n += g.rehearse(0, 58, Math.round(s.power), Math.round(s.direction)).events.some(e => e.type === 'push' && e.slide); } return n; };
  assert.ok([1, 2, 3, 4].some(k => slides('arctic', k) > 0)); assert.equal(slides('alpine', 1), 0);
});
test('The volcano names its target, strikes after four turns, spares both gorillas and names the next one', () => {
  const g = city('volcano', 3), { building } = g.lava, before = g.buildings[building].removed.size; assert.equal(g.eruptsIn, 4);
  for (let i = 0; i < 4; i++) { assert.equal(g.eruptsIn, 4 - i); assert.equal(g.lava.building, building); assert.ok(g.fire(80, 30, 90)); run(g); assert.equal(g.phase, 'aiming'); }
  const hit = g.events.find(e => e.type === 'eruption'); assert.equal(hit?.building, building); assert.ok(g.buildings[building].removed.size > before); assert.ok(g.gorillas.every(o => o.alive)); assert.equal(g.eruptsIn, 4);
});
test('A match in every new country can be packed into a link and replayed to the same end', () => {
  for (const id of NEW) { const g = city(id, 2, { cpu: 'medium', target: 1 }), sign = q => JSON.stringify([q.scores, q.turn, q.lava, q.buildings.map(b => b.removed.size), q.gorillas.map(o => [o.x, o.y, o.z])]);
    for (let i = 0; i < 6 && g.phase === 'aiming'; i++) { const s = g.cpuShot(g.turn); if (!g.fire(s.angle, s.power, s.direction, s.type || 'normal')) g.jump(s.jump); g.finish(); }
    const u = Game3D.unpack(Game3D.pack(g)), copy = new Game3D(u.options, () => .5); for (const m of g.moves) { assert.ok(copy.play(m)); copy.finish(); } assert.equal(sign(copy), sign(g), id); }
});
test('The album: thirty finds, each with a name, a story and a riddle', () => {
  assert.equal(album.length, 30); assert.equal(new Set(album.map(w => w.id)).size, 30); assert.equal(new Set(album.map(w => w.name)).size, 30); for (const w of album) assert.ok(w.name && w.text.length > 10 && w.hint.length > 20 && w.hint !== w.text, w.id);
});
const met = new Set();
for (const part of [KINDS.slice(0, 5), KINDS.slice(5)]) test(`Finds in ${part.join(', ')}: drawn soundly by day and night, in reach of a click, and they answer`, () => {
  const window = lab.load(); for (const id of part) { const g = lab.game(id, 31), { city: view } = lab.renderer(window);
    for (const hour of [12, 23]) { g.dayHour = hour; let t = hour * 1000; for (let i = 0; i < 3; i++) view.draw(g, t += 40, lab.AIM, false); const { f32, count } = view.ambientMesh; for (let i = 0; i < count; i += 7) assert.ok(Number.isFinite(f32[i * 7] + f32[i * 7 + 1] + f32[i * 7 + 2]), id);
      const spots = view.wonders.spots(); assert.ok(spots.length >= 6, `${id} ${hour}: ${spots.length}`); for (const s of spots) { met.add(s.id); assert.ok([s.x, s.y, s.z, s.r].every(Number.isFinite) && s.r >= 2, s.id); assert.ok(view.touchWonder(s.id)); } assert.equal(view.touchWonder('nobody'), false); } }
  if (part.includes('volcano')) for (const id of ['yeti', 'penguins', 'dragon', 'caravan', 'monkeys', 'ghost', 'cat']) assert.ok(met.has(id), id);
});
test('Zooming in goes to the pointer, down to the street; the next turn starts from the usual place', () => {
  const g = city('downtown', 3), rig = new CameraRig(); rig.reset?.(g); rig.update?.(g, .1); const wide = rig.pose.distance, at = [g.gorillas[0].x + 60, 4, g.gorillas[0].z + 40];
  for (let i = 0; i < 60; i++) rig.zoom(1 / 1.08, at); assert.ok(rig.pose.distance <= 30 && rig.pose.distance >= 20, `${rig.pose.distance}`); assert.ok(Math.hypot(...rig.pose.target.map((v, i) => v - at[i])) < 40, rig.pose.target.join()); assert.ok(rig.destination(g).distance > 150 && wide > 150);
  for (let i = 0; i < 80; i++) rig.zoom(1.08); assert.ok(rig.pose.distance > 1400);
});
test('Bananapolis writes sentences: nouns keep their capital, names stay untouched', () => {
  const { soften } = report; assert.equal(soften('DER VULKAN SPUCKT!'), 'Der Vulkan spuckt!'); assert.equal(soften('ZUERST 3 PUNKTE'), 'Zuerst 3 Punkte'); assert.equal(soften('LETZTER WURF'), 'Letzter Wurf'); assert.equal(soften('TOM GEWINNT', ['TOM']), 'TOM gewinnt'); assert.equal(soften('Runde 2'), 'Runde 2');
});
