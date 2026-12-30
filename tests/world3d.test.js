/* Version 2.5: five more kinds of city with rules of their own, what there is to discover in them, and the closer look. */
const test = require('node:test'), assert = require('node:assert/strict');
const lab = require('./render-lab.js'), engine = require('../engine3d.js'), { Game3D, PLACES, DISTRICTS, CELL } = engine;
const { CameraRig } = require('../view3d.js'), { album } = require('../wonders3d.js'), lands = require('../lands3d.js'), report = require('../game.js');
const NEW = ['desert', 'jungle', 'alpine', 'arctic', 'volcano'], KINDS = Object.keys(DISTRICTS);
const city = (place, n = 1, options = {}) => { let s = n * 7919 + 13; return new Game3D({ place, target: 3, ...options }, () => { s = s * 16807 % 2147483647; return s / 2147483647; }); };
const run = g => { for (let i = 0; i < 9000 && ['flying', 'impact', 'erupting', 'jumping'].includes(g.phase); i++) g.update(1 / 20); return g; };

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
    for (const hour of [12, 23]) { g.dayHour = hour; let t = hour * 1000; for (let i = 0; i < 3; i++) view.draw(g, t += 40, lab.AIM, false); const { f32, count } = view.ambientMesh; for (let i = 0; i < count; i++) assert.ok(Number.isFinite(f32[i * 7] + f32[i * 7 + 1] + f32[i * 7 + 2]), id);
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
test('What was touched calms down for good: the clock of a new round sets nothing hopping', () => {
  const g = lab.game('harbor', 31), { city: view } = lab.renderer(lab.load()); view.draw(g, 40, lab.AIM, true); const w = view.wonders;
  w.clock = 300; for (const { id } of w.spots()) w.touch(id);
  for (const clock of [0, .1, .4, 1, 2]) { w.clock = Math.max(w.clock, clock); w.wind(clock); assert.equal(w.touched.size, 0); for (const { w: find } of w.list) assert.equal(w.age(find), Infinity, find.id); }
});
test('The burning tracks end with the car that drew them and never lie about as lone dots', () => {
  const g = lab.game('downtown', 31), { city: view } = lab.renderer(lab.load()); view.draw(g, 40, lab.AIM, true); const w = view.wonders, q = w.list.find(o => o.w.id === 'timecar') || (() => { throw Error('no time car'); })();
  for (let t = 28; t < 37; t += .15) { const dots = []; w.clock = t; q.w.fx(w.c, q.p, t, Infinity, { puff: (x, y, z, size) => { if (size < 5) dots.push(x); }, streak() {} }); dots.sort((a, b) => a - b); const x = q.w.x(w.c, t); if (t > 32.2) assert.equal(dots.length, 0, `${t}`); for (const [i, d] of dots.entries()) { assert.ok(x - d < 620, `${t}: ${x - d}`); if (i) assert.ok(d - dots[i - 1] < 4, `${t}: gap ${d - dots[i - 1]}`); } }
});
test('The mountain counts every turn: also throws into the open and jumps, and a break in between can be saved', () => {
  const miss = new Game3D({ seed: 'VULKAN-TEST1', cpu: null }, () => .5); for (let i = 0; i < 4; i++) { assert.equal(miss.eruptsIn, 4 - i); assert.ok(miss.fire(45, 360, 90)); miss.finish(); }
  { const o = new Game3D({ seed: 'VULKAN-TEST1', cpu: null }, () => .5); for (let i = 0; i < 4; i++) { if (i) o.finish(); o.fire(45, 360, 90); } for (let i = 0; i < 4000 && o.phase !== 'erupting'; i++) o.update(.05); const back = new Game3D({ seed: 'X' }, () => .5); assert.ok(back.restore(JSON.parse(JSON.stringify(o.snapshot())))); assert.equal(back.phase, 'erupting'); back.finish(); assert.ok(report.threw('erupting', back.lastEvent), 'a throw stays a throw after a reload'); }
  assert.equal(miss.events.filter(e => e.type === 'eruption').length, 1); assert.equal(miss.phase, 'aiming'); assert.equal(miss.eruptsIn, 4); assert.equal(miss.turn, 0);
  const g = new Game3D({ seed: 'VULKAN-TEST1', cpu: null }, () => .5); for (let i = 0; i < 3; i++) { g.fire(45, 360, 90); g.finish(); } const { building } = g.lava, before = g.buildings[building].removed.size, to = g.jumpTargets(g.turn).find(t => t.building !== building); assert.ok(g.jump(to.building));
  for (let i = 0; i < 400 && g.phase !== 'erupting'; i++) g.update(.05); assert.equal(g.phase, 'erupting'); g.update(.3); assert.equal(report.threw(g.phase, g.lastEvent), false);
  const copy = new Game3D({ seed: 'X' }, () => .5); assert.ok(copy.restore(JSON.parse(JSON.stringify(g.snapshot())))); for (const q of [g, copy]) { q.finish(); assert.equal(q.phase, 'aiming'); assert.ok(q.buildings[building].removed.size > before); assert.ok(q.gorillas.every(o => o.alive)); } assert.equal(copy.eruptsIn, g.eruptsIn);
});
test('Whoever jumps onto the marked house feels the rock; if it decides the round, the end can be shown and saved', () => {
  let met = 0; for (let n = 0; n < 60 && met < 2; n++) { const g = new Game3D({ seed: `VULKAN-JUMP${n}`, cpu: null, target: 1 }, () => .5); for (let i = 0; i < 3; i++) { g.fire(45, 360, 90); g.finish(); } const { building } = g.lava, p = g.turn; if (!g.jumpTargets(p).some(t => t.building === building)) continue;
    assert.ok(g.jump(building)); while (g.phase !== 'erupting') g.update(.05); if (met++) g.kill(p, 'fall'); g.finish(); assert.equal(g.phase, met > 1 ? 'matchOver' : 'aiming'); if (met > 1) { assert.equal(g.winner, 1 - p); assert.equal(g.impact.building, building); }
    assert.ok(new Game3D({ seed: 'X' }, () => .5).restore(JSON.parse(JSON.stringify(g.snapshot())))); } assert.equal(met, 2);
});
test('No banana bounces where the round place or the avenue has cleared the forest', () => {
  const g = new Game3D({ seed: 'URWALD-PARK2' }, () => .5), c = g.plan.circus; assert.ok(c); assert.equal(g.wooded(225.31, 15.51), false); assert.ok(g.fire(55, 45.73, -37.62)); g.finish(); assert.ok(!g.events.some(e => e.type === 'bounce' && Math.hypot(e.x - c.x, e.z - c.z) < c.r + 1)); assert.ok(g.plots.some(p => p.kind === 'park' && [8, 36, 64].some(x => g.wooded(p.x + x, p.z + x))));
});
test('When the oldest crater is forgotten the start of the round moves with it', () => {
  const g = new Game3D({ seed: 'CITY-A' }, () => .5); g.craters = Array.from({ length: 5000 }, (_, i) => ({ x: i, y: 5, z: 0, radius: 5 })); g.chronicle.at(-1).craters = 5000; g.fire(60, 60, 0); g.finish(); assert.ok(g.craters.length <= 5000); assert.ok(g.craters.length > g.chronicle.at(-1).craters);
});
test('The time car is found where it drives, and no find stands on a roof with a gorilla', () => {
  const g = lab.game('downtown', 31), { city: view } = lab.renderer(lab.load()); let t = 0; view.draw(g, t += 40, lab.AIM, true); const w = view.wonders, q = w.list.find(o => o.w.id === 'timecar'); for (const time of [29, 29.8, 31]) assert.ok(Math.abs(q.w.spot(w.c, q.p, time)[0] - q.w.x(w.c, time)) < 1);
  const v = lab.game('volcano', 31), { city: other } = lab.renderer(lab.load()); other.draw(v, 40, lab.AIM, true); const roof = other.wonders.list.find(o => ['inflatable', 'cat'].includes(o.w.id)); assert.ok(roof); const ids = () => { other.wonders.look(v); return other.wonders.here.map(o => o.w.id); }; assert.ok(ids().includes(roof.w.id)); v.buildings[roof.p.building].player = 0; assert.ok(!ids().includes(roof.w.id));
});
test('The computer has no steadier hand in the deciding throws: a turned wind and a daze cost it practice as well', () => {
  const share = change => { let hits = 0, all = 0; for (let n = 1; n < 9; n++) { const g = city('downtown', n, { cpu: 'medium' }); g.turn = 1; g.practice = [6, 6]; g.turns = [6, 5]; g.throws = [6, 5]; change(g); for (let i = 0; i < 9; i++) { const s = g.cpuShot(1), r = g.simulate(s.angle, s.power, s.direction, 'normal', 1); all++; if (r.type === 'gorilla' && r.player === 0) hits++; } } return hits / all; };
  const settled = share(() => {}), duel = share(g => { g.shootout = { round: 1, first: 1, throws: [] }; }), early = share(g => { g.practice = [1, 1]; g.turns = [1, 1]; g.throws = [1, 1]; });
  const answer = share(g => { g.practice = [2, 2]; g.turns = [3, 2]; g.throws = [3, 2]; g.lastChance = { player: 1, ready: true }; }), usual = share(g => { g.practice = [2, 2]; g.turns = [3, 2]; g.throws = [3, 2]; });
  assert.ok(duel < settled - .15, `${duel} ${settled}`); assert.ok(duel < early + .2, `${duel} ${early}`); assert.ok(answer <= usual + .06, `${answer} ${usual}`);
});
test('The dark blocks follow from the latest nine craters, also when the list is full and spots repeat', () => {
  const g = lab.game('downtown', 31), { city: view } = lab.renderer(lab.load()); view.draw(g, 40, lab.AIM, true); const [a, b] = [g.buildings[0], g.buildings.at(-1)].map(h => ({ x: h.x + 10, y: 20, z: h.z + 10, radius: 9 })), covers = c => view.dark.some(({ r }) => c.x > r[0] && c.x < r[2] && c.z > r[1] && c.z < r[3]);
  g.chronicle.at(-1).craters = 0; g.craters = [...Array(4991).fill(b), a, ...Array(8).fill(b)]; view.blackouts(g); assert.ok(covers(a) && covers(b)); g.craters = [...g.craters.slice(1), b]; view.blackouts(g); assert.ok(!covers(a) && covers(b));
});
test('A click on the time car close up finds it, a click well beside it does not', () => {
  const g = lab.game('downtown', 31), { city: view } = lab.renderer(lab.load()); view.draw(g, 40, lab.AIM, true); const w = view.wonders, q = w.list.find(o => o.w.id === 'timecar'), x = q.w.x(w.c, 29.8), z = q.p[2], rig = view.camera;
  rig.transition = null; rig.mode = 'free'; Object.assign(rig.pose, { distance: 70, pitch: .7, yaw: 0, target: [x, 4, z] }); view.draw(g, 80, lab.AIM, true); w.clock = 29.8; w.look(g);
  const at = view.project(x, 2, z); assert.ok(at.visible && at.x > 0 && at.x < view.width && at.y > 0 && at.y < view.height); assert.equal(view.wonderAt(at.x, at.y), 'timecar'); const far = view.project(x - 40, 2, z); assert.notEqual(view.wonderAt(far.x, far.y), 'timecar'); for (const [t, here] of [[32.9, true], [33.2, false], [36, false]]) { w.clock = t; w.look(g); assert.equal(w.here.includes(q), here, `${t}`); }
});
