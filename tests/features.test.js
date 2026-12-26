const test = require('node:test');
const assert = require('node:assert/strict');
const { Game, blastRadius, launchVector, WIDTH, HEIGHT } = require('../engine.js');
const { Scenery, TYPES } = require('../scenery.js');

function seedRandom(seed = 42) {
  return () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
}
function wallShot(power, angle = 0, fps = 60) {
  const g = new Game({}, seedRandom()); g.terrain.fill(0); g.wind = 0;
  g.gorillas = [{ x: 100, y: 200, alive: true }, { x: 700, y: 200, alive: true }];
  for (let y = 0; y < HEIGHT; y++) g.terrain.fill(1, y * WIDTH + 140, y * WIDTH + 200);
  g.fire(angle, power);
  g.gorillas.forEach(actor => { actor.alive = false; }); // Isolate building damage from self-hits.
  for (let i = 0; i < 10000 && g.phase === 'flying'; i++) g.update(1 / fps);
  return g;
}
test('Impact energy changes actual craters while retaining bounded damage', () => {
  const slow = wallShot(20), fast = wallShot(160);
  assert.equal(slow.impact.type, 'building'); assert.equal(fast.impact.type, 'building');
  assert.ok(fast.craters[0].radius > slow.craters[0].radius + 3);
  for (const g of [slow, fast]) {
    assert.equal(g.craters[0].radius, g.impact.radius);
    assert.equal(g.terrainAt(150, g.impact.y), g.impact.radius > 12 ? 0 : 1);
    assert.ok(g.impact.radius >= 7.5 && g.impact.radius <= 15.5);
  }
  const high = blastRadius({ vx: 0, vy: 80, time: 16 }, 0, 10);
  const apex = blastRadius({ vx: 0, vy: 80, time: 8 }, 0, 10);
  assert.ok(high > apex + 3, 'Descent restores kinetic energy after the apex');
  assert.equal(high, blastRadius({ vx: 80, vy: 0, time: 0 }, 0, 10));
  const radii = [20, 60, 144].map(fps => wallShot(100, 0, fps).impact.radius);
  assert.ok(Math.max(...radii) - Math.min(...radii) < .01);
});
test('Sun charges once, preserves the trajectory, and survives a mid-flight reload', () => {
  const g = new Game({ aimAssist: true }, seedRandom()); g.terrain.fill(0); g.wind = 0;
  g.gorillas[0] = { x: 400, y: 180, alive: true }; g.fire(90, 60);
  const velocity = { vx: g.shot.vx, vy: g.shot.vy };
  for (let i = 0; i < 1000 && !g.shot?.charged; i++) g.update(1 / 60);
  assert.equal(g.shot.charged, true); assert.equal(g.sunHit, true);
  assert.equal(g.shot.vx, velocity.vx); assert.equal(g.shot.vy, velocity.vy);
  const restored = new Game(); assert.ok(restored.restore(g.snapshot()));
  assert.equal(restored.options.aimAssist, true); assert.equal(restored.shot.charged, true);
  const normal = blastRadius({ ...g.shot, charged: false }, 0, 9.8);
  g.collide({ type: 'building', x: 400, y: 300 });
  assert.ok(Math.abs(g.impact.radius - normal * 1.2) < 1e-9);
  assert.equal(g.impact.charged, true);
  const legacy = new Game().snapshot(); delete legacy.options.aimAssist;
  assert.ok(restored.restore(legacy)); assert.equal(restored.options.aimAssist, false);
});
test('Aim vectors match actual launch direction for both players and all quadrants', () => {
  for (const player of [0, 1]) for (const angle of [0, 45, 90, 180, 270, 360]) {
    const g = new Game(); g.turn = player; g.fire(angle, 80);
    const v = launchVector(player, angle, 1);
    assert.ok(Math.abs(g.shot.vx - v.vx * 80) < 1e-9);
    assert.ok(Math.abs(g.shot.vy - v.vy * 80) < 1e-9);
  }
});
test('Sky traffic has weighted rarity, faster UFOs, and quiet gaps', () => {
  const s = new Scenery(seedRandom()), counts = Object.fromEntries(TYPES.map(t => [t.kind, 0]));
  for (let i = 0; i < 10000; i++) {
    s.update(s.wait + .1); assert.ok(s.object); counts[s.object.kind]++;
    s.update(200); assert.equal(s.object, null); assert.ok(s.wait >= 12 && s.wait <= 32);
  }
  for (const t of TYPES) assert.ok(Math.abs(counts[t.kind] / 100 - t.weight) < 2);
  assert.ok(TYPES.find(t => t.kind === 'ufo').speed > TYPES.find(t => t.kind === 'plane').speed);
  const time = s.time; s.update(0); assert.equal(s.time, time);
});

/* ---------- 3D city ---------- */
const { Game3D, propDistance, windsockSites } = require('../engine3d.js');
const city = (seed = 42, options = {}) => new Game3D(options, seedRandom(seed));
const settle = (g, step = .05) => { for (let i = 0; i < 6000 && ['flying', 'impact'].includes(g.phase); i++) g.update(step); return g; };
const slab = (x, z, nx, ny, nz, extra = {}) => ({ x, z, nx, ny, nz, width: nx * 8, height: ny * 8, depth: nz * 8, color: 0, seed: 1, style: 'office', removed0: [], removed: new Set(), ...extra });
// Two roofs on open ground: full control over what stands in between.
function arena(options) {
  const g = city(3, options); g.wind = g.windZ = 0; g.props = [];
  g.buildings = [slab(-232, -32, 8, 12, 8, { player: 0 }), slab(168, -32, 8, 12, 8, { player: 1 })];
  g.gorillas = [-200, 200].map(x => ({ x, y: 96, z: 0, alive: true, fall: null })); g.setAim(45, 0); return g;
}
const near = (g, player, angle, power = 0, direction = 0, type = 'normal') => { const s = g.solve(player, angle, { type }); g.turn = player; assert.ok(g.fire(angle, s.power + power, s.direction + direction, type)); return g; };
const events = (g, type) => g.events.filter(e => e.type === type);

test('3D: every round is solvable from both sides with a window of 2 powers by 2 directions', () => {
  const g = city(11);
  for (let round = 0; round < 40; round++) {
    for (const player of [0, 1]) assert.equal(g.hitWindow(player, 2), 2, `round ${round}, player ${player}`);
    g.newRound();
  }
  // Thin and strong gravity must still offer at least one integer solution.
  for (const gravity of [.5, 1.6, 30]) for (let seed = 0; seed < 4; seed++) { const other = city(seed, { gravity }); for (const player of [0, 1]) assert.ok(other.hitWindow(player, 1) >= 1); }
});
test('3D: obstacles stop most flat direct throws but few steep ones', () => {
  const g = city(12), blocked = { 30: 0, 45: 0, 60: 0 }; let n = 0;
  for (let round = 0; round < 100; round++) {
    for (const player of [0, 1]) { n++; for (const angle of [30, 45, 60]) { const s = g.solve(player, angle), r = g.simulate(angle, s.power, s.direction, 'normal', player); if (r.type !== 'gorilla') blocked[angle]++; } }
    g.newRound();
  }
  const share = angle => blocked[angle] / n;
  assert.ok(share(30) > .55 && share(30) < .85, `30: ${share(30)}`); assert.ok(share(45) > .35 && share(45) < .65, `45: ${share(45)}`); assert.ok(share(60) > .04 && share(60) < .25, `60: ${share(60)}`);
});
test('3D: history tells long from short and right from left for both players', () => {
  for (const player of [0, 1]) for (const [power, direction, along, across] of [[7, 0, 1, 0], [-7, 0, -1, 0], [0, 6, 0, 1], [0, -6, 0, -1]]) {
    const g = settle(near(arena(), player, 45, power, direction)), h = g.history[player];
    assert.equal(h.type, 'normal'); assert.ok(h.path.length > 10 && h.path.length <= 80); assert.ok(h.miss > 0); assert.ok(h.impact);
    if (along) { assert.equal(Math.sign(h.along), along); assert.ok(Math.abs(h.across) < 1); } else assert.equal(Math.sign(h.across), across);
    assert.equal(g.history[1 - player], null);
  }
  const hit = settle(near(arena(), 0, 45)); assert.equal(hit.history[0].miss, 0); assert.equal(hit.winReason, 'hit'); assert.deepEqual(hit.scores, [1, 0]);
  const out = arena(); out.fire(45, 200, 0); settle(out); assert.equal(out.history[0].impact, null); assert.ok(out.history[0].along > 0); assert.equal(out.turn, 1);
});
test('3D: a close pass is announced once and only within 30 metres', () => {
  const pass = settle(near(arena(), 0, 45, 2.2)); assert.equal(events(pass, 'nearmiss').length, 1); assert.equal(events(pass, 'nearmiss')[0].player, 1);
  assert.equal(events(settle(near(arena(), 0, 45, 0, 25)), 'nearmiss').length, 0);
});
test('3D: heavy bananas dig deeper, resist the wind and are used up', () => {
  const radius = type => { const g = arena(); g.gorillas[1].alive = false; near(g, 0, 45, 0, 0, type); settle(g); return g.impact.radius; };
  assert.ok(Math.abs(radius('heavy') / radius('normal') - 1.7) < .02);
  const drift = type => { const g = arena(); g.windZ = 8; g.gorillas[1].alive = false; g.fire(60, 60, 0, type); settle(g); return g.history[0].across; };
  assert.ok(drift('normal') > 0 && Math.abs(drift('heavy') / drift('normal') - .5) < .05);
  const g = arena(); assert.equal(g.fire(45, 60, 0, 'laser'), false); assert.ok(g.fire(45, 30, 0, 'heavy')); assert.equal(g.ammo[0].heavy, 0); assert.equal(g.ammo[1].heavy, 1); settle(g);
  g.turn = 0; assert.equal(g.fire(45, 30, 0, 'heavy'), false); assert.equal(g.phase, 'aiming'); g.newRound(); assert.deepEqual(g.ammo, [{ heavy: 1, split: 1 }, { heavy: 1, split: 1 }]);
});
test('3D: a split banana fans out at the apex and the turn ends after the last fragment', () => {
  const g = arena(); g.fire(60, 50, 40, 'split'); let top = 0;
  while (g.shots.length === 1) { top = Math.max(top, g.shot.y); g.update(1 / 60); }
  assert.equal(g.shots.length, 3); assert.ok(Math.abs(g.shot.y - top) < 1); assert.equal(events(g, 'split').length, 1);
  const headings = g.shots.map(s => Math.atan2(s.vz, s.vx) * 180 / Math.PI).sort((a, b) => a - b); assert.ok(Math.abs(headings[2] - headings[0] - 10) < 1e-6);
  while (g.phase === 'flying') g.update(1 / 60);
  assert.equal(g.impacts.length, 3); assert.ok(g.impacts.includes(g.impact)); assert.equal(g.turn, 0); settle(g); assert.equal(g.turn, 1);
});
test('3D: undermined towers collapse, and a deep fall costs the round', () => {
  const g = arena(), b = g.buildings[1], before = b.removed.size;
  for (let x = 176; x < 232 && !g.gorillas[1].fall; x += 12) for (const z of [-20, 0, 20]) g.blast(x, 28, z, 14);
  assert.ok(g.collapses.length && g.collapses.every(c => c.building === 1 && c.cells.every(p => [p.x, p.y, p.z].every(Number.isFinite)))); assert.ok(b.removed.size > before);
  assert.deepEqual(g.gorillas[1].fall.from, 96); assert.ok(g.gorillas[1].alive, 'The pressure wave alone does not kill');
  g.impacts = [g.impact = { type: 'building', x: 200, y: 28, z: 0, radius: 14, age: 0 }]; g.landed = [null]; g.phase = 'impact';
  g.update(.1); const y = g.gorillas[1].y; assert.ok(y < 96 && y > 0); g.update(.1); assert.ok(g.gorillas[1].y < y); settle(g);
  assert.equal(g.winReason, 'fall'); assert.equal(g.winner, 0); assert.deepEqual(g.scores, [1, 0]); assert.equal(events(g, 'fall').length, 1); assert.equal(events(g, 'land').length, 1);
});
test('3D: a short fall keeps the gorilla in the game and never leaves it floating', () => {
  const g = arena(); g.blast(200, 92, 0, 16); assert.ok(g.gorillas[1].fall); g.impacts = [g.impact = { type: 'building', x: 200, y: 92, z: 0, radius: 16, age: 0 }]; g.landed = [null]; g.phase = 'impact'; settle(g);
  assert.equal(g.winner, null); assert.equal(g.phase, 'aiming'); assert.ok(g.gorillas[1].alive && g.gorillas[1].y < 96 && g.gorillas[1].y > 48); assert.equal(g.supportHeight(g.gorillas[1]), g.gorillas[1].y);
  const next = city(21); let throws = 0;
  while (throws < 60) { if (next.phase !== 'aiming') { next.newRound(); next.phase = 'aiming'; } const s = next.cpuShot(); next.fire(s.angle, s.power, s.direction, s.type); settle(next); throws++; for (const a of next.gorillas) if (a.alive) assert.ok(next.supportHeight(a) >= a.y - .5); if (next.winner !== null) { next.newRound(); } }
});
test('3D: tanks, crane, crate and airship react to hits', () => {
  const prop = (type, extra) => ({ id: 1, type, x: 0, y: 0, z: 0, r: 5, h: 14, alive: true, ...extra });
  const roof = p => { const g = arena(); g.buildings.push(slab(-32, -32, 8, 12, 8)); g.props = [{ ...p, y: p.y || 96, building: 2 }]; return g; };
  const count = g => g.buildings[2].removed.size, bare = roof(prop('crate', { alive: false })); bare.blast(0, 104, 0, 12);
  const water = roof(prop('watertank')); water.blast(0, 104, 0, 12, water.props[0]); assert.ok(count(water) > count(bare)); assert.equal(water.props[0].alive, false); assert.equal(events(water, 'watertank').length, 1);
  const gas = roof(prop('gastank')); gas.props.push(prop('gastank', { id: 2, x: 24, y: 96, building: 2 })); gas.blast(-14, 104, 0, 10); assert.equal(events(gas, 'gastank').length, 2, 'Chain reaction'); assert.equal(events(gas, 'explosion').filter(e => e.gas).length, 2); assert.ok(count(gas) > count(bare));
  const crate = roof(prop('crate', { prize: 'heavy' })); crate.turn = 1; crate.blast(0, 104, 0, 12); assert.deepEqual(crate.ammo[1], { heavy: 2, split: 1 }); assert.equal(events(crate, 'crate')[0].banana, 'heavy');
  const lost = roof(prop('gastank')); lost.blast(0, 78, 0, 14); assert.equal(lost.props[0].alive, false, 'A tank does not hover without its roof');
  const burning = arena(); burning.props = [prop('gastank', { x: 180, y: 96, building: 1 })]; burning.blast(170, 100, 0, 10); assert.equal(burning.winReason, 'gas'); assert.equal(burning.winner, 0);
  const sky = arena(); sky.props = [prop('airship', { y: 230, r: 20, dx: 60, dz: 0 })]; sky.fire(90, 40, 0); sky.shot.startX = sky.shot.x = 0; settle(sky); assert.equal(sky.impacts[0]?.propType, 'airship'); assert.deepEqual(sky.ammo[0], { heavy: 2, split: 2 });
  const site = arena(), crane = prop('crane', { r: 3, h: 150, angle: 0, jib: 80, step: Math.PI / 2 }); site.props = [crane];
  assert.equal(site.collisionAt(60, 150, 0)?.propType, 'crane'); assert.equal(site.collisionAt(0, 150, 60), null); assert.ok(propDistance(crane, 0, 150, 60, true) === 0);
  site.fire(45, 200, 90); settle(site); assert.equal(site.collisionAt(60, 150, 0), null, 'The jib turns by a fixed step after a throw'); assert.equal(site.collisionAt(0, 150, 60)?.prop, 1);
  site.blast(0, 20, 0, 12); assert.equal(crane.alive, false); assert.equal(events(site, 'crane').length, 1);
});
test('3D: events carry increasing ids, stay bounded and wind markers avoid roof props', () => {
  const g = city(4); let last = 0;
  for (let i = 0; i < 40; i++) { if (g.phase !== 'aiming') g.newRound(); const s = g.cpuShot(); g.fire(s.angle, s.power, s.direction, s.type); settle(g); if (g.winner !== null) g.phase = 'roundOver'; assert.ok(g.events.length && g.events.length <= 40); for (const e of g.events) { if (e.id > last) last = e.id; } assert.equal(last, g.eventId); }
  for (let i = 0; i < 20; i++) { g.newRound(); for (const s of windsockSites(g).slice(0, 2)) assert.ok(g.props.every(p => p.building === undefined || Math.hypot(p.x - s.x, p.z - s.z) >= p.r)); }
});
test('3D: computer strengths need about 6-8, 3-5 and 2-3 throws and leave rules untouched', () => {
  const mean = cpu => {
    const g = city(9, { cpu, target: 99 }); let throws = 0; const rounds = 70;
    assert.equal(g.options.cpu, cpu);
    for (let i = 0; i < rounds; i++) {
      g.newRound();
      for (let n = 0; n < 30 && g.winner === null; n++) {
        g.turn = 1; g.phase = 'aiming'; const before = i < 2 && JSON.stringify(g.snapshot()), s = g.cpuShot(); if (before) assert.equal(JSON.stringify(g.snapshot()), before);
        assert.ok([s.angle, s.power, s.direction].every(Number.isInteger)); assert.ok(g.fire(s.angle, s.power, s.direction, s.type)); settle(g, .1); throws++;
      }
    }
    return throws / rounds;
  };
  const [easy, medium, hard] = ['easy', 'medium', 'hard'].map(mean);
  assert.ok(easy > 5 && easy < 9, `easy ${easy}`); assert.ok(medium > 2.6 && medium < 5, `medium ${medium}`); assert.ok(hard > 1.6 && hard < 3.2, `hard ${hard}`);
  const g = city(1, { cpu: 'hard', trace: false }); g.reset(); assert.equal(g.options.cpu, 'hard'); assert.equal(g.options.trace, false); assert.equal(city(1, { cpu: 'genius' }).options.cpu, null);
});
