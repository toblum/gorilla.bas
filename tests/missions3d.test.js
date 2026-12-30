const test = require('node:test'), assert = require('node:assert/strict');
const Missions3D = require('../missions3d.js'), { Game3D } = require('../engine3d.js');
const run = g => { for (let i = 0; i < 9000 && ['flying', 'impact', 'erupting', 'jumping'].includes(g.phase); i++) g.update(1 / 20); return g; };
// One stored solution per mission. A last throw is repeated until the task is decided.
const SOLUTIONS = { first: [[55, 76, -6, 'normal']], roof: [[25, 77, 4, 'normal']], moon: [[55, 26, -21, 'normal']], bounce: [[60, 69, 8, 'bouncer']], tower: [[64, 69, 9, 'normal']], topple: [[50, 71, -3, 'heavy']], fall: [[20, 79, -1, 'heavy']], storm: [[45, 62, -5, 'normal']], jump: [{ jump: 18 }, [55, 69, 2, 'normal']], double: [[45, 24, 2, 'heavy']], pair: [[55, 71, 13, 'normal']], master: [[48, 63, 1, 'normal']],
  dune: [[60, 71, 3, 'normal']], leaves: [[45, 45, -91, 'normal'], [50, 62, -3, 'normal']], gas: [[45, 67, 4, 'normal']], ice: [[58, 65, -10, 'normal'], [45, 63, -8, 'normal']], three: [[40, 66, 4, 'split']], heavy: [[50, 87, 2, 'normal']], shoulder: [[140, 65, -177, 'normal']],
  crate: [[40, 32, 23, 'normal'], [55, 72, 0, 'heavy']], wreck: [[45, 50, -1, 'heavy'], [45, 61, 11, 'heavy']], lava: [[70, 95, 0, 'normal']], summit: [[66, 85, 32, 'normal']], grand: [[50, 61, 8, 'bouncer']] };
const play = (g, m, turns) => { let r = Missions3D.track(g, m); for (let i = 0; r.status === 'open' && i < 12; i++) { const t = turns[Math.min(i, turns.length - 1)]; if (!(t.jump === undefined ? g.fire(...t) : g.jump(t.jump))) break; run(g); r = Missions3D.track(g, m); } return r; };

test('Twenty-four missions are complete and in a fixed order', () => {
  const { list } = Missions3D; assert.equal(list.length, 24); assert.deepEqual(list.map(m => m.id), Object.keys(SOLUTIONS)); assert.equal(new Set(list.map(m => m.title)).size, 24);
  for (const m of list) { assert.ok(m.title && m.goal.endsWith('.') && m.hint.length > 20 && m.options.seed && m.limit >= 2); assert.equal(typeof m.check, 'function'); assert.deepEqual([1, m.limit].map(throws => m.stars({ throws })).map(n => n >= 1 && n <= 3), [true, true]); assert.equal(m.stars({ throws: 1 }), 3); }
  assert.equal(Missions3D.create('nonsense'), null);
});
test('Every mission can be solved within its limit, and the same way every time', () => {
  for (const m of Missions3D.list) {
    const r = play(Missions3D.create(m.id), m, SOLUTIONS[m.id]); assert.equal(r.status, 'done', m.id); assert.equal(r.stars, 3, m.id); assert.ok(r.throws <= m.limit); assert.equal(r.text, 'Auftrag erfüllt!');
    assert.deepEqual(play(Missions3D.create(m.id), m.id, SOLUTIONS[m.id]), r);
  }
});
test('No mission is solved by the values the game starts with', () => {
  for (const m of Missions3D.list) {
    const g = Missions3D.create(m.id), o = g.opening(0), r = play(g, m, [[o.angle, o.power, o.direction, 'normal']]); assert.equal(r.status, 'failed', m.id); assert.equal(r.stars, 0); assert.ok(r.text);
    assert.notEqual(play(Missions3D.create(m.id), m, [[45, 60, 0, 'normal']]).status, 'done', m.id);
  }
});
test('The opponent never throws, and the last throw ends the mission', () => {
  const m = Missions3D.list.find(o => o.id === 'pair'), g = Missions3D.create(m.id); let r = Missions3D.track(g, m); assert.deepEqual([r.status, r.throws, r.left, r.text], ['open', 0, 2, 'Wurf 1 von 2']);
  g.fire(80, 30, 90); assert.equal(Missions3D.track(g, m).throws, 0, 'nothing is counted during the flight'); run(g); r = Missions3D.track(g, m); assert.deepEqual([r.throws, r.left, r.text, g.turn], [1, 1, 'Wurf 2 von 2', 0]); assert.deepEqual(Missions3D.track(g, m), r, 'asking twice changes nothing');
  g.fire(80, 30, 90); run(g); r = Missions3D.track(g, m); assert.deepEqual([r.status, r.left, r.stars, r.text], ['failed', 0, 0, 'Keine Würfe mehr.']);
});
test('A hit in the wrong way, an own goal and a jump are told apart', () => {
  const g = Missions3D.create('topple'), s = g.solve(0, 55); assert.equal(play(g, 'topple', [[55, Math.round(s.power), Math.round(s.direction), 'normal']]).status, 'failed'); assert.match(Missions3D.track(g).text, /nicht wie verlangt/);
  const own = Missions3D.create('first'); own.fire(45, 1); run(own); const r = Missions3D.track(own); assert.deepEqual([r.status, r.text], ['failed', 'Selbst getroffen.']);
  const hop = Missions3D.create('jump'); hop.jump(18); run(hop); const j = Missions3D.track(hop); assert.deepEqual([j.status, j.throws, hop.turn], ['open', 0, 0], 'a jump costs no throw');
});
test('A mission survives a reload in the middle', () => {
  const m = Missions3D.list.find(o => o.id === 'jump'), g = Missions3D.create(m.id); g.jump(18); run(g); Missions3D.track(g, m); const copy = new Game3D({}, () => .3); assert.ok(copy.restore(JSON.parse(JSON.stringify(g.snapshot()))));
  assert.deepEqual(copy.mission, g.mission); assert.equal(play(copy, m, SOLUTIONS.jump.slice(1)).status, 'done'); assert.equal(Missions3D.track(new Game3D({}, () => .3), m), null);
});
test('A throw backwards over the shoulder is judged by its real steepness', () => {
  const judge = (id, angle) => Missions3D.list.find(m => m.id === id).check([{ angle, hit: true, kind: 'hit' }]);
  assert.deepEqual([25, 50, 51, 130, 155].map(a => judge('roof', a)), ['done', 'done', 'failed', 'done', 'done']);
  assert.deepEqual([59, 60, 90, 120, 155, 300].map(a => judge('tower', a)), ['failed', 'done', 'done', 'done', 'failed', 'failed']);
});
test('The second dozen leaves room for error: throws close to the solution count as well', () => {
  for (const m of Missions3D.list.slice(12)) {
    const turns = SOLUTIONS[m.id], end = turns.at(-1); let good = 0;
    for (const [da, dp, dd] of [[2, 0, 0], [-2, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) if (play(Missions3D.create(m.id), m, [...turns.slice(0, -1), [end[0] + da, end[1] + dp, end[2] + dd, end[3]]]).status === 'done') good++;
    assert.ok(good >= 1, `${m.id}: ${good} of 6`); assert.ok(m.limit > turns.length, `${m.id}: at least one throw to spare`);
  }
});
test('The world tour uses the rules of its cities', () => {
  const at = id => Missions3D.create(id); assert.deepEqual(['dune', 'leaves', 'ice', 'summit', 'lava'].map(id => at(id).district.id), ['desert', 'jungle', 'arctic', 'alpine', 'volcano']);
  const peak = at('summit'); assert.ok(peak.aloft && peak.reachesAloft(0, 66, 85)); assert.equal(at('heavy').aloft, null, 'no other task has a second wind'); assert.ok(at('lava').eruptsIn > Missions3D.list.find(m => m.id === 'lava').limit);
  const m = Missions3D.list.find(o => o.id === 'wreck'), g = at('wreck'); assert.equal(Missions3D.track(g, m).progress, '0 von 35 Etagen'); g.fire(...SOLUTIONS.wreck[0]); run(g); assert.match(Missions3D.track(g, m).progress, /^3\d von 35 Etagen$/);
});
test('A jump keeps what was achieved: the crate it fetched and the floors already torn down', () => {
  const shop = Missions3D.create('crate'); assert.ok(shop.jump(41)); run(shop); assert.equal(Missions3D.track(shop).status, 'open'); assert.ok(shop.mission.log[0].seen.includes('crate')); assert.ok(shop.fire(60, 68.5, 1, 'heavy')); run(shop); const bought = Missions3D.track(shop); assert.equal(bought.status, 'done'); assert.equal(bought.throws, 1);
  const wreck = Missions3D.create('wreck'); wreck.fire(45, 50, -1, 'heavy'); run(wreck); const before = Missions3D.track(wreck); assert.match(before.progress, /^[1-9]/); assert.ok(wreck.jump(18)); run(wreck); const after = Missions3D.track(wreck); assert.equal(after.progress, before.progress); assert.equal(after.throws, 1);
});
