const test = require('node:test'), assert = require('node:assert/strict');
const { Game3D, ALOFT, pointAt } = require('../engine3d.js'), missions = require('../missions3d.js'), effects = require('../effects3d.js');
const make = (seed = 'TEST1', options = {}) => new Game3D({ seed, target: 3, ...options }, () => .5);
const end = g => { for (let i = 0; i < 20000 && ['flying', 'impact', 'celebrating'].includes(g.phase); i++) g.update(1 / 20); return g; };
const share = (g, player, angle, power) => { const [all, low] = [true, false].map(high => g.windDrift(player, angle, power, 'normal', high)); return Math.hypot(all.along - low.along, all.across - low.across); };

test('The high wind leaves flat throws alone and shifts a steep one by a correctable distance', () => {
  let steep = 0;
  for (let n = 0; n < 12; n++) {
    const g = make('HOCH' + n);
    for (const player of [0, 1]) {
      const flat = g.solve(player, 50), lob = g.solve(player, 72);
      if (flat && g.apex(player, 50, flat.power) < ALOFT) { assert.equal(g.reachesAloft(player, 50, flat.power), false); assert.equal(share(g, player, 50, flat.power), 0); }
      if (lob && g.reachesAloft(player, 72, lob.power)) { const d = share(g, player, 72, lob.power); steep++; assert.ok(d > 1 && d < 90, `${d}`); }
    }
  }
  assert.ok(steep > 8);
});
test('It turns after every throw, stays the same in a shootout and does not blow in a task', () => {
  const g = make(), way = () => Math.atan2(g.aloft.z, g.aloft.x), seen = [0, 1, 2, 3, 4].map(n => { g.turns = [n, 0]; return way(); });
  for (let i = 1; i < seen.length; i++) assert.ok(Math.abs(Math.sin((seen[i] - seen[i - 1]) / 2)) > .2);
  g.turns = [1, 1]; g.turn = 1; g.callShootout(1, 1); const first = g.aloft; assert.ok(g.fire(45, 30, 0)); end(g); assert.deepEqual(g.aloft, first);
  assert.equal(missions.create('first')?.aloft ?? null, null); assert.equal(missions.create('tower').aloft, null);
});
test('Prediction, flight, bounce and split agree about the high wind', () => {
  for (const type of ['normal', 'heavy', 'split', 'bouncer']) {
    const g = make('HOCH3'); g.ammo = [0, 1].map(() => ({ heavy: 2, split: 2, bouncer: 2 }));
    const s = g.solve(g.turn, 74, { type }), o = g.gorillas[1 - g.turn], shot = g.launch(g.turn, 74, s.power, s.direction, type), p = pointAt(shot, s.time, g.wind, g.options.gravity, g.windZ);
    assert.ok(Math.hypot(p.x - o.x, p.z - o.z) < .5, type);
    const [a, d] = [Math.round(s.power), Math.round(s.direction)], expected = g.simulate(74, a, d, type), player = g.turn; assert.ok(g.fire(74, a, d, type)); assert.deepEqual(g.aim.wind.aloft, shot.aloft);
    if (type === 'split') end(g); else { while (!g.impact && g.phase === 'flying') g.update(1 / 20); assert.ok(Math.hypot(g.impact.x - expected.x, g.impact.z - expected.z) < 1, `${type} ${player}`); }
  }
});
test('A flight through the high wind survives a reload; without the field an older one still loads', () => {
  const g = make('HOCH3'), s = g.solve(g.turn, 74); g.fire(74, Math.round(s.power), Math.round(s.direction)); for (let i = 0; i < 90; i++) g.update(1 / 20);
  const saved = JSON.parse(JSON.stringify(g.snapshot())), a = new Game3D({}, () => .5), b = new Game3D({}, () => .5); assert.ok(a.restore(saved)); end(a); end(g); assert.deepEqual(a.history, g.history); assert.ok(a.windShift(0) === null || Number.isFinite(a.windShift(0).across));
  const old = JSON.parse(JSON.stringify(saved)); for (const shot of [old.shot, ...old.shots]) delete shot.aloft; delete old.aim.wind.aloft; assert.ok(b.restore(old)); end(b); assert.ok(b.history.some(Boolean));
  const bad = JSON.parse(JSON.stringify(saved)); bad.shot.aloft = { x: 'a', z: 1 }; assert.equal(new Game3D({}, () => .5).restore(bad), false);
});
test('A blast close to the camera glows less than the same one far away', () => {
  const glow = away => { let sum = 0; const add = (alpha, size, more) => { sum += alpha * (more?.add || 0) * size * size; }; effects.explosion({ puff: (x, y, z, size, color, alpha, more) => add(alpha, size, more), flat() {}, streak() {} }, { x: 0, y: 100, z: 0, radius: 45, age: .06, type: 'gorilla', away }, [1, 1, 1]); return sum; };
  assert.ok(glow(90) < glow(2000) * .4); assert.equal(glow(undefined), glow(1e9));
});
test('The forecast of a split banana flies through the present high wind', () => {
  const g = make('HOCH3'); g.ammo[g.turn].split = 1; const { player, angle, power, direction } = { player: g.turn, angle: 76, ...(({ power, direction }) => ({ power, direction }))(g.solve(g.turn, 76)) };
  const now = g.launch(player, angle, power, direction, 'split').aloft, seen = [], { sketch } = g; assert.ok(g.reachesAloft(player, angle, power, 'split'));
  g.sketch = function () { const copy = sketch.call(this), { fire } = copy; copy.fire = function (...a) { const done = fire.apply(this, a); seen.push(this.shot.aloft); return done; }; return copy; };
  g.fallForecast(player, angle, power, direction, 'split'); assert.deepEqual(seen, [now]);
});
test('The prediction of a split banana knows its three pieces', () => {
  let hits = 0, sides = 0;
  for (let n = 0; n < 14; n++) for (const across of [0, 18, -18]) {
    const g = make('TEIL' + n); g.ammo[g.turn].split = 1; const player = g.turn, s = g.solve(player, 55, { type: 'split', across }); if (!s) continue;
    const [power, direction] = [Math.round(s.power), Math.round(s.direction)], before = JSON.stringify(g.snapshot()), guess = g.simulate(55, power, direction, 'split', player); assert.equal(JSON.stringify(g.snapshot()), before);
    g.fire(55, power, direction, 'split'); while (g.phase === 'flying') g.update(1 / 20);
    // What an earlier piece has broken can only open the way; a predicted hit has to come true.
    const struck = g.impacts.find(i => i.type === 'gorilla'); if (guess.type === 'gorilla') { hits++; if (across) sides++; assert.equal(struck?.player, guess.player, `TEIL${n} ${across}`); }
  }
  assert.ok(hits > 5 && sides > 0, `${hits} ${sides}`);
});
