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
const { Game3D, propDistance, windsockSites, pointAt, occupied, LANDSCAPES, DISTRICTS, cityBounds } = require('../engine3d.js');
// A new city every round, unless a test is about the match in one city.
const city = (seed = 42, options = {}) => new Game3D({ newCities: true, ...options }, seedRandom(seed));
const settle = (g, step = .05) => { for (let i = 0; i < 6000 && ['flying', 'impact'].includes(g.phase); i++) g.update(step); return g; };
const slab = (x, z, nx, ny, nz, extra = {}) => ({ x, z, nx, ny, nz, width: nx * 8, height: ny * 8, depth: nz * 8, color: 0, seed: 1, style: 'office', removed0: [], removed: new Set(), wear: Array(ny).fill(0), lean: { x: 0, z: 0 }, strength: 1, weak: null, form: null, ...extra });
// Two roofs on open ground: full control over what stands in between.
function arena(options) {
  const g = city(3, options); g.district.id = 'industrial'; g.layout = 'grid'; g.gusts = g.nextWind = null; g.wind = g.windZ = 0; g.props = []; g.plan = { avenue: null, circus: null, superblocks: [], deadEnds: [] }; g.ammo = [0, 1].map(() => ({ heavy: 1, split: 1, bouncer: 1 }));
  g.buildings = [slab(-232, -32, 8, 12, 8, { player: 0 }), slab(168, -32, 8, 12, 8, { player: 1 })];
  g.gorillas = [-200, 200].map(x => ({ x, y: 96, z: 0, alive: true, fall: null })); g.setAim(45, 0);
  // Both had a turn already: whoever wins now wins at once, without a last banana for the other.
  g.turns = [5, 5]; g.fair = () => { g.turns = [0, 0]; return g; }; return g;
}
const near = (g, player, angle, power = 0, direction = 0, type = 'normal') => { const s = g.solve(player, angle, { type }); g.turn = player; if (g.turns[0] === 5) g.turns[1 - player] = 6; assert.ok(g.fire(angle, s.power + power, s.direction + direction, type)); return g; };
const events = (g, type) => g.events.filter(e => e.type === type);

test('3D: every round offers both sides a range of at least 10 degrees with 2 by 2 hit windows', () => {
  const g = city(11), plans = new Set(); let previous = null;
  for (let round = 0; round < 45; round++) {
    // The range is judged in calm heights; in the high wind of the first throw a hit has to remain possible, too.
    for (const player of [0, 1]) assert.ok(g.hitWindow(player, 1) >= 1, `round ${round}, player ${player}, high wind`); g.founding = true;
    for (const player of [0, 1]) { const band = g.openBand(player); assert.ok(band && band.to - band.from >= 10, `round ${round}, player ${player}`); assert.equal(g.windowAt(player, (band.from + band.to) / 2), 2); }
    for (const player of [0, 1]) { const s = g.scenario[player]; assert.equal(s.id, g.theme); assert.ok(s.name && s.hint.length > 20); }
    assert.notEqual(g.theme, previous); previous = g.theme; plans.add(previous);
    g.newRound();
  }
  assert.equal(plans.size, 5);
  // Thin and strong gravity: a full window at half steps of power, too.
  for (const gravity of [.5, 1.6, 30]) for (let seed = 0; seed < 5; seed++) { const other = city(seed, { gravity }); for (const player of [0, 1]) assert.equal(other.hitWindow(player, 2), 2, `g ${gravity}`); }
});
test('3D: no elevation is a master key: exact throws pass in 35 to 65 percent of the cities', () => {
  const g = city(12), angles = [30, 45, 60, 70, 75], free = [{}, {}], rounds = 120;
  for (let round = 0; round < rounds; round++) {
    for (const player of [0, 1]) for (const angle of angles) { const s = g.solve(player, angle), r = s && g.simulate(angle, s.power, s.direction, 'normal', player); if (r?.type === 'gorilla' && r.player !== player) free[player][angle] = (free[player][angle] || 0) + 1; }
    g.newRound();
  }
  for (const angle of angles) {
    const [a, b] = free.map(f => f[angle] / rounds); assert.ok((a + b) / 2 > .35 && (a + b) / 2 < .65, `${angle}: ${a} ${b}`); assert.ok(Math.abs(a - b) < .15, `fair at ${angle}: ${a} ${b}`);
  }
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
  assert.ok(Math.abs(radius('heavy') / radius('normal') - 2.2) < .02);
  const drift = type => { const g = arena(); g.windZ = 8; g.gorillas[1].alive = false; g.fire(60, 60, 0, type); settle(g); return g.history[0].across; };
  assert.ok(drift('normal') > 0 && drift('heavy') < drift('normal') * .6 && drift('heavy') > drift('normal') * .4);
  const g = arena(); assert.equal(g.fire(45, 60, 0, 'laser'), false); assert.ok(g.fire(45, 30, 0, 'heavy')); assert.equal(g.ammo[0].heavy, 0); assert.equal(g.ammo[1].heavy, 1); settle(g);
  g.turn = 0; assert.equal(g.fire(45, 30, 0, 'heavy'), false); assert.equal(g.phase, 'aiming'); g.newRound(); assert.equal(g.ammo[0].heavy, 0, 'The stock lasts for the whole match');
});
test('3D: a split banana fans out at the apex and the turn ends after the last fragment', () => {
  const g = arena(); g.fire(60, 50, 40, 'split'); let top = 0;
  while (g.shots.length === 1) { top = Math.max(top, g.shot.y); g.update(1 / 60); }
  assert.equal(g.shots.length, 3); assert.ok(Math.abs(g.shot.y - top) < 1); assert.equal(events(g, 'split').length, 1);
  const headings = g.shots.map(s => Math.atan2(s.vz, s.vx) * 180 / Math.PI).sort((a, b) => a - b); assert.ok(Math.abs(headings[2] - headings[0] - 2.8) < 1e-6);
  while (g.phase === 'flying') g.update(1 / 60);
  assert.equal(g.impacts.length, 3); assert.ok(g.impacts.includes(g.impact)); assert.equal(g.turn, 0); settle(g); assert.equal(g.turn, 1);
});
test('3D: two or three normal hits, or a heavy and a normal one, topple a tower toward the damage', () => {
  const tower = hits => { const g = arena(); g.gorillas[1].x = 330; g.buildings.push(slab(-32, -32, 8, 24, 8)); let n = 0; for (const [y, r] of hits) { const before = g.topples.length; g.blast(g.buildings[2].removed.size > 60 ? 4 : -32, y, 0, r); n++; if (g.topples.length > before) return { g, n }; } return { g, n: 0 }; };
  assert.equal(tower([[70, 15]]).n, 0); assert.ok([2, 3].includes(tower([[70, 15], [78, 15], [66, 15]]).n)); assert.equal(tower([[70, 33]]).n, 0); assert.equal(tower([[70, 33], [76, 15]]).n, 2);
  const cracked = tower([[70, 15]]).g.buildings[2]; assert.ok(cracked.strength < .6 && cracked.strength > 0); assert.equal(cracked.weak.x, -1);
  const { g } = tower([[70, 33], [76, 15]]), t = g.topples[0];
  assert.deepEqual(t.dir, { x: -1, z: 0 }); assert.equal(t.building, 2); assert.equal(t.cells.length, t.count); assert.ok(t.count > 150 && t.height > 90 && t.duration > .5 && t.angle > 0 && t.angle <= Math.PI / 2);
  assert.equal(events(g, 'topple').length, 1); assert.ok(g.stats[0].collapses === 1 && g.stats[0].biggest > 5 && g.stats[0].floors > 5);
});
test('3D: a falling tower crushes a gorilla, pushes dominoes over and the turn waits for it', () => {
  const start = g => { g.impacts = [g.impact = { type: 'building', x: 0, y: 0, z: 0, radius: 14, age: 0 }]; g.landed = [null]; g.phase = 'impact'; g.calm = 0; };
  const g = arena(); g.buildings.push(slab(254, -32, 6, 24, 8)); start(g); g.blast(254, 90, 0, 33); if (!g.topples.length) g.blast(284, 90, 0, 15);
  assert.equal(g.topples.length, 1); assert.equal(g.topples[0].dir.x, -1); assert.equal(g.winner, null); settle(g); assert.equal(g.winReason, 'crushed'); assert.equal(g.winner, 0); assert.deepEqual(g.finisher, { player: 0, type: 'normal', reason: 'crushed', kind: 'demolition', distance: 400 }); assert.ok(g.topples[0].landed);
  const row = arena(); row.gorillas.forEach(a => { a.z = 900; a.fall = null; }); row.buildings = [0, 1, 2, 3, 4, 5, 6].map(i => slab(-300 + i * 86, -32, 5, 22, 5, { wear: Array(22).fill(.6) })); start(row); row.blast(-260, 60, -12, 15); row.gorillas.forEach(a => { a.fall = null; });
  settle(row); assert.ok(row.topples.length >= 3 && row.topples.length <= 5, `dominoes ${row.topples.length}`); assert.ok(row.topples.every(t => t.dir.x === 1 && t.landed)); assert.ok(events(row, 'crash').length >= 3); assert.equal(row.phase, 'aiming');
});
test('3D: a house that falls under its gorilla costs the round', () => {
  const g = arena(); g.blast(168, 28, 0, 33); g.blast(204, 28, 0, 15); assert.ok(g.topples.length); assert.equal(g.gorillas[1].fall.from, 96); assert.ok(g.gorillas[1].alive, 'The pressure wave alone does not kill');
  g.impacts = [g.impact = { type: 'building', x: 200, y: 28, z: 0, radius: 14, age: 0 }]; g.landed = [null]; g.phase = 'impact';
  g.update(.1); const y = g.gorillas[1].y; assert.ok(y < 96 && y > 0); settle(g);
  assert.equal(g.winReason, 'fall'); assert.equal(g.winner, 0); assert.deepEqual(g.scores, [1, 0]); assert.equal(events(g, 'fall').length, 1); assert.equal(events(g, 'land').length, 1);
});
test('3D: a short fall keeps the gorilla in the game and never leaves it floating', () => {
  const g = arena(); g.blast(200, 92, 0, 16); assert.ok(g.gorillas[1].fall); g.impacts = [g.impact = { type: 'building', x: 200, y: 92, z: 0, radius: 16, age: 0 }]; g.landed = [null]; g.phase = 'impact'; settle(g);
  assert.equal(g.winner, null); assert.equal(g.phase, 'aiming'); assert.ok(g.gorillas[1].alive && g.gorillas[1].y < 96 && g.gorillas[1].y > 48); assert.equal(g.supportHeight(g.gorillas[1]), g.gorillas[1].y);
  const next = city(21); next.survey = () => {}; let throws = 0;
  while (throws < 60) { if (next.phase !== 'aiming') { next.newRound(); next.phase = 'aiming'; } const s = next.cpuShot(); next.fire(s.angle, s.power, s.direction, s.type); settle(next); throws++; for (const a of next.gorillas) if (a.alive) assert.ok(next.supportHeight(a) >= a.y - .5); if (next.winner !== null) { next.newRound(); } }
});
test('3D: tanks, crane, crate and airship react to hits', () => {
  const prop = (type, extra) => ({ id: 1, type, x: 0, y: 0, z: 0, r: 5, h: 14, alive: true, ...extra });
  const roof = p => { const g = arena(); g.buildings.push(slab(-32, -32, 8, 12, 8)); g.props = [{ ...p, y: p.y || 96, building: 2 }]; return g; };
  const count = g => g.buildings[2].removed.size, bare = roof(prop('crate', { alive: false })); bare.blast(0, 104, 0, 12);
  const water = roof(prop('watertank')); water.blast(0, 104, 0, 12, water.props[0]); assert.ok(count(water) > count(bare)); assert.equal(water.props[0].alive, false); assert.equal(events(water, 'watertank').length, 1);
  const flood = roof(prop('watertank')); flood.shake([], new Map(), [flood.props[0]]); const lost0 = count(flood); assert.ok(lost0 > 0); assert.equal(flood.stats[flood.turn].floors, Math.round(lost0 / 64 * 10) / 10, 'What the water breaks counts as well');
  const gas = roof(prop('gastank')); gas.props.push(prop('gastank', { id: 2, x: 24, y: 96, building: 2 })); gas.blast(-14, 104, 0, 10); assert.equal(events(gas, 'gastank').length, 2, 'Chain reaction'); assert.equal(events(gas, 'explosion').filter(e => e.gas).length, 2); assert.ok(count(gas) > count(bare));
  const crate = roof(prop('crate', { prize: 'heavy', contents: 'heavy', count: 1 })); crate.turn = 1; crate.blast(0, 104, 0, 12); assert.deepEqual(crate.ammo[1], { heavy: 2, split: 1, bouncer: 1 }); assert.equal(events(crate, 'crate')[0].banana, 'heavy');
  const lost = roof(prop('gastank')); lost.blast(0, 78, 0, 14); assert.equal(lost.props[0].alive, false, 'A tank does not hover without its roof');
  const burning = arena(); burning.props = [prop('gastank', { x: 193, y: 96, building: 1 })]; burning.blast(180, 100, 0, 10); assert.equal(burning.winReason, 'gas'); assert.equal(burning.winner, 0);
  // Further away the pressure pushes; near the edge that is deadly.
  const shoved = arena(); shoved.gorillas[1].x = 220; shoved.pressure(shoved.gorillas[1], 1, { x: 204, y: 104, z: 0 }); assert.ok(shoved.gorillas[1].push.x1 > 232); assert.ok(shoved.gorillas[1].alive); shoved.impacts = [shoved.impact = { type: 'prop', x: 204, y: 104, z: 0, radius: 10, age: 0 }]; shoved.landed = [null]; shoved.phase = 'impact'; settle(shoved); assert.equal(shoved.winReason, 'fall'); assert.equal(events(shoved, 'push').length, 1);
  const sky = arena(); sky.props = [prop('airship', { y: 230, r: 20, dx: 60, dz: 0 })]; sky.fire(90, 40, 0); sky.shot.startX = sky.shot.x = 0; settle(sky); assert.equal(sky.impacts[0]?.propType, 'airship'); assert.deepEqual(sky.ammo[0], { heavy: 2, split: 2, bouncer: 2 });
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
    const g = city(9, { cpu, target: 99 }); g.survey = () => {}; let throws = 0; const rounds = cpu === 'hard' ? 50 : 60;
    assert.equal(g.options.cpu, cpu);
    for (let i = 0; i < rounds; i++) {
      g.newRound();
      for (let n = 0; n < 30 && g.winner === null && !g.lastChance; n++) {
        g.turn = 1; g.phase = 'aiming'; const before = i < 2 && JSON.stringify(g.snapshot()), s = g.cpuShot(); if (before) assert.equal(JSON.stringify(g.snapshot()), before);
        assert.ok([s.angle, s.power, s.direction].every(Number.isInteger)); assert.ok(g.fire(s.angle, s.power, s.direction, s.type)); settle(g, .1); throws++;
      }
    }
    return throws / rounds;
  };
  const [easy, medium, hard] = ['easy', 'medium', 'hard'].map(mean);
  assert.ok(easy > 4.5 && easy < 9, `easy ${easy}`); assert.ok(medium > 2.6 && medium < 5, `medium ${medium}`); assert.ok(hard > 1.6 && hard < 3.2, `hard ${hard}`);
  const g = city(1, { cpu: 'hard', trace: false }); g.reset(); assert.equal(g.options.cpu, 'hard'); assert.equal(g.options.trace, false); assert.equal(city(1, { cpu: 'genius' }).options.cpu, null);
});
test('3D: a bouncer springs off exactly once, also around a corner', () => {
  const g = arena(); g.gorillas[1].x = 330; g.buildings.push(slab(60, -32, 4, 30, 8)); g.fire(20, 60, 0, 'bouncer'); let left = 0; while (g.phase === 'flying') { g.update(1 / 60); if (g.shot?.bounced && !left) left = g.shot.vx; }
  assert.ok(left < 0, 'A wall reverses the direction'); assert.equal(events(g, 'bounce').length, 1); assert.equal(events(g, 'bounce')[0].surface, 'building'); assert.equal(g.impacts.length, 1); assert.equal(g.ammo[0].bouncer, 0);
  const street = arena(); street.fire(45, 30, 90, 'bouncer'); let up = 0; while (street.phase === 'flying') { street.update(1 / 60); if (street.shot?.bounced && !up) up = street.shot.vy; } assert.ok(up > 0); assert.equal(events(street, 'bounce')[0].surface, 'ground'); assert.equal(street.impact.type, 'ground');
});
test('3D: history, near miss and replay of a split throw describe its best fragment', () => {
  const g = arena(); const s = g.solve(0, 50); g.fire(50, s.power, s.direction + 3, 'split'); while (g.phase === 'flying') g.update(1 / 60);
  const h = g.history[0], near = events(g, 'nearmiss'); assert.ok(h.miss > 0 && h.miss < 20, `best ${h.miss}`); assert.equal(near.length, 1); assert.ok(Math.abs(near[0].distance - h.miss) < 12); assert.deepEqual([h.impact.x, h.impact.z], [g.impact.x, g.impact.z]);
});
test('3D: district rules, seeds, alternating starters and the height profile', () => {
  const g = city(5), seen = new Set();
  for (let i = 0; i < 40; i++) {
    const { id, rule } = g.district; assert.ok(rule.name && rule.text); assert.equal(g.turn, i % 2);
    if (id === 'downtown') { g.wind = 10; g.windZ = 0; assert.deepEqual([60, 150, 250].map(y => g.windAt(y).x), [5, 10, 16]); }
    assert.equal(Boolean(g.nextWind), id === 'harbor');
    if (id === 'harbor' && !seen.has(id)) { const next = g.nextWind; g.fire(80, 40, 90); settle(g); if (g.winner === null) assert.deepEqual([g.wind, g.windZ], [next.x, next.z]); }
    if (id === 'garden') { assert.ok(g.ammo.every(a => Object.values(a).reduce((n, v) => n + v) >= 4)); assert.ok(g.props.filter(p => p.type === 'crate').length >= 3); }
    const p = g.profile(0, 0); assert.ok(Math.abs(p.target.d - Math.hypot(g.gorillas[0].x - g.gorillas[1].x, g.gorillas[0].z - g.gorillas[1].z)) < .1); assert.equal(p.samples[0].building, g.buildings.findIndex(b => b.player === 0)); assert.ok(p.samples.every((q, n) => q.d === n * 8 && q.top % 8 === 0)); assert.ok(p.samples.length * 8 >= p.length);
    if (g.theme === 'canopy') assert.ok([0, 1].some(player => g.profile(player, 0).samples.some(q => q.spans)));
    seen.add(id); g.newRound();
  }
  assert.equal(seen.size, 5);
  const shape = o => JSON.stringify([o.district, o.layout, o.plots, o.buildings.map(b => [b.x, b.z, b.ny]), o.wind, o.props, o.dayHour]), a = city(1, { seed: 'Tag 7' }), b = city(2, { seed: 'Tag 7' });
  assert.equal(shape(a), shape(b)); a.newRound(); b.newRound(); assert.equal(shape(a), shape(b)); assert.equal(a.options.seed, 'Tag 7');
  const free = city(3), copy = city(4, { seed: free.seed }); assert.equal(free.options.seed, null); assert.equal(shape(free), shape(copy)); assert.notEqual(shape(free), shape(a));
});

test('3D: special bananas and the jump last for the whole match, only the loser gets one more', () => {
  const g = city(8, { target: 9 }), all = p => Object.values(g.stock(p)).reduce((a, b) => a + b); while (g.district.id === 'garden') { g.reset(); g.newRound(); }
  assert.deepEqual(g.refilled, [null, null]); assert.equal(g.canChoose(0), false);
  // The scarcest kind comes back by itself, instead of it the loser may take another one until the first throw.
  let checked = 0;
  for (let i = 0; i < 12; i++) {
    const loser = i % 2; g.ammo = [0, 1].map(() => ({ heavy: 1, split: 0, bouncer: 1 })); g.jumps = [1, 1]; g.winner = 1 - loser; g.phase = 'roundOver'; g.newRound(); const extra = g.district.id === 'garden' ? 1 : 0;
    assert.equal(all(loser), 4 + extra); assert.equal(all(1 - loser), 3 + extra); assert.equal(g.refilled[loser], 'split'); assert.equal(g.refilled[1 - loser], null); assert.equal(g.canChoose(1 - loser), false);
    const copy = city(1); assert.ok(copy.restore(JSON.parse(JSON.stringify(g.snapshot())))); assert.equal(copy.canChoose(loser), true);
    assert.equal(g.choose('laser', loser), false); const before = g.stock(loser); assert.ok(g.choose('jump', loser)); assert.equal(g.jumps[loser], 2); assert.equal(g.stock(loser).split, before.split - 1); assert.ok(g.choose('heavy', loser)); assert.equal(g.jumps[loser], 1); assert.equal(all(loser), 4 + extra);
    g.turn = loser; g.fire(80, 40, 90); assert.equal(g.canChoose(loser), false); settle(g); assert.equal(g.choose('split', loser), false); checked++;
  }
  assert.equal(checked, 12);
  // After a draw both are refilled, a new match starts with one of each.
  g.winner = null; g.draw = true; g.phase = 'roundOver'; g.newRound(); assert.ok(g.refilled.every(Boolean)); g.reset(); assert.deepEqual(g.refilled, [null, null]);
});

/* ---------- Round 3: jump, last banana, second way to win ---------- */
const same = (g, frames, fps = 60) => {
  const copy = city(1); assert.ok(copy.restore(JSON.parse(JSON.stringify(g.snapshot())))); assert.deepEqual(copy.snapshot(), g.snapshot());
  for (let i = 0; i < frames; i++) { g.update(1 / fps); copy.update(1 / fps); } assert.deepEqual(copy.snapshot(), g.snapshot()); return g;
};
test('3D: a jump reaches free neighbouring roofs from which both sides stay solvable', () => {
  const g = city(31); let total = 0;
  for (let round = 0; round < 20; round++) {
    if (round) g.newRound(); g.jumps = [1, 1]; const player = g.turn, before = JSON.stringify(g.snapshot()), list = g.jumpTargets(); total += list.length; assert.equal(JSON.stringify(g.snapshot()), before);
    assert.deepEqual(list.map(t => t.turn), list.map(t => t.turn).sort((a, b) => a - b)); assert.ok(LANDSCAPES.includes(g.landscape));
    const from = { ...g.gorillas[player] };
    for (const t of list) {
      const b = g.buildings[t.building]; assert.ok(b.player === undefined && !b.portal && !b.landmark && b.strength >= .6);
      assert.ok(t.distance >= 60 && t.distance <= 170 && Math.abs(t.y - from.y) <= 64); assert.equal(g.supportHeight(t), t.y); for (let y = t.y + 4; y < 300; y += 8) assert.equal(g.terrainAt(t.x, y, t.z), 0, 'open sky');
    }
    if (!list.length) continue;
    const t = list[round % list.length], wind = g.nextWind; assert.equal(g.jump(-1), false); assert.ok(g.jump(t.building)); assert.equal(g.phase, 'jumping'); assert.equal(g.fire(45, 60), false);
    const l = g.gorillas[player].leap; assert.ok(l.duration > .7 && l.duration < 1.35, String(l.duration)); for (let i = 0; i < 200 && g.phase === 'jumping'; i++) g.update(1 / 60);
    const o = g.gorillas[player]; assert.deepEqual([o.x, o.y, o.z, o.leap], [t.x, t.y, t.z, null]); assert.equal(g.phase, 'aiming'); assert.equal(g.turn, 1 - player); assert.equal(g.jumps[player], 0); assert.equal(g.buildings[t.building].player, player); assert.equal(g.homeOf(player), t.building); assert.equal(g.buildings.filter(b => b.player === player).length, 1);
    assert.equal(events(g, 'jump').length, 1); assert.equal(events(g, 'landed')[0].player, player); assert.ok(g.scenario[0].hint && g.scenario[1].hint); if (wind) assert.deepEqual([g.wind, g.windZ], [wind.x, wind.z]);
    for (const p of [0, 1]) assert.ok(g.hitWindow(p, 1) >= 1, `round ${round} player ${p}`); g.turn = player; assert.deepEqual(g.jumpTargets(), []);
  }
  assert.ok(total / 20 > 2.2, `targets ${total / 20}`);
});
test('3D: a jump ends alike at every frame rate, survives a reload and outdates the old values', () => {
  const results = [4, 20, 60, 165].map(fps => { const g = city(39); g.fire(80, 40, 90); settle(g); assert.ok(g.correction(0)); assert.ok(g.jump(g.jumpTargets()[0].building)); for (let i = 0; i < 400 && g.phase === 'jumping'; i++) g.update(1 / fps); assert.equal(g.history[0].stale, true); assert.equal(g.correction(0), null); const { collapses, impact, impacts, ...rest } = g.snapshot(); return JSON.stringify([rest.gorillas, rest.turn, rest.phase, rest.accumulator, rest.scenario, rest.history]); });
  assert.equal(new Set(results).size, 1);
  const g = city(31); g.jump(g.jumpTargets()[0].building); g.update(.4); assert.equal(g.phase, 'jumping'); const y = g.gorillas[0].y; assert.ok(y > Math.min(g.gorillas[0].leap.from.y, g.gorillas[0].leap.to.y)); same(g, 90); assert.equal(g.phase, 'aiming');
  const bad = g.snapshot(); bad.phase = 'jumping'; assert.equal(g.restore(bad), false);
});
test('3D: whoever is hit first gets exactly one last banana, which can only save a shootout', () => {
  const start = () => settle(near(arena().fair(), 0, 45)), miss = start();
  assert.equal(miss.phase, 'aiming'); assert.equal(miss.turn, 1); assert.equal(miss.winner, null); assert.deepEqual(miss.scores, [0, 0]); assert.equal(miss.lastChance.player, 1); assert.ok(miss.gorillas[1].dazed && miss.gorillas[1].alive); assert.equal(miss.supportHeight(miss.gorillas[1]), miss.gorillas[1].y); assert.equal(events(miss, 'lastchance').length, 1); assert.deepEqual(miss.jumpTargets(), []);
  const first = miss.lastChance.impact; miss.fire(45, 200, 40); miss.update(.1); same(miss, 1500); assert.ok(['celebrating', 'roundOver'].includes(miss.phase)); assert.equal(miss.winner, 0); assert.equal(miss.winReason, 'hit'); assert.deepEqual(miss.scores, [1, 0]); assert.equal(miss.finisher.kind, 'hit'); assert.equal(miss.lastChance, null); assert.equal(miss.impact.x, first.x); assert.equal(miss.gorillas[1].alive, false);
  const draw = start(), s = draw.solve(1, 50); same(draw, 5); draw.fire(50, s.power, s.direction); settle(draw); assert.equal(draw.phase, 'aiming'); assert.equal(draw.winner, null); assert.equal(draw.draw, false); assert.deepEqual(draw.scores, [0, 0]); assert.equal(draw.shootout.round, 1); assert.equal(draw.turn, 1); same(draw, 3);
  // Three rounds in which nobody comes nearer than the other: the only way left to a draw.
  for (let n = 1; n <= 3; n++) { assert.equal(draw.shootout.round, n); for (let k = 0; k < 2; k++) { draw.wind = draw.windZ = 0; assert.ok(draw.fire(90, 4, 0)); settle(draw); } }
  assert.equal(draw.phase, 'roundOver'); assert.equal(draw.draw, true); assert.equal(events(draw, 'draw').length, 1); assert.equal(draw.finisher, null); assert.deepEqual(draw.scores, [0, 0]); same(draw, 3); assert.ok(draw.continue()); assert.equal(draw.phase, 'aiming'); assert.equal(draw.draw, false); assert.equal(draw.shootout, null); assert.equal(draw.round, 2);
  // The second thrower's hit and every own goal decide at once.
  const own = arena().fair(); own.fire(45, 1); settle(own); assert.equal(own.winner, 1); assert.equal(own.finisher.kind, 'own');
  const late = arena().fair(); late.turns = [1, 0]; settle(near(late, 1, 45)); assert.equal(late.winner, 1); assert.deepEqual(late.scores, [0, 1]);
  const dazed = start(); dazed.fire(45, 1); settle(dazed); assert.equal(dazed.winner, 0); assert.equal(dazed.winReason, 'hit');
});
/* Time limits hold for a computer that builds an ordinary city in 170 ms. The build server is slower: there they grow
   by as much, so only the code itself can break them. */
let paceKept = 0;
function pace() {
  if (!paceKept) { const before = process.cpuUsage(); for (let i = 0; i < 8; i++) city(1, { gravity: 9.8, seed: 'pace' + i }); const used = process.cpuUsage(before); paceKept = Math.max(1, (used.user + used.system) / 8000 / 170); }
  return paceKept;
}
test('3D: gravity from 0.5 to 30 always starts, also in the cities that used to fail', () => {
  for (const [gravity, seeds] of [[.5, ['RA2', 'RA13', 'RA37', 'a', 'b', 'c', 'd']], [.7, ['RA2', 'e', 'f']], [1.6, ['g']], [30, ['RA2', 'h']]]) for (const seed of seeds) {
    const before = process.cpuUsage(), g = city(1, { gravity, seed }), used = process.cpuUsage(before); assert.ok((used.user + used.system) / 1000 < 1500 * pace(), `${seed} took ${(used.user + used.system) / 1000} ms`);
    assert.equal(g.plots.length, 80); assert.ok(g.buildings.length > 20 && g.streets.length > 10 && g.scenario[1].name); for (const p of [0, 1]) assert.ok(g.hitWindow(p, 1), `g ${gravity} ${seed}`); assert.ok(city(2).restore(g.snapshot()));
  }
  // The spare layout itself is complete and solvable.
  const g = city(1, { gravity: .5 }); g.theme = 'open'; g.buildCity(DISTRICTS[g.district.id], 1); assert.equal(g.unfair, false); assert.ok(g.hitWindow(0, 1) && g.hitWindow(1, 1));
});
test('3D: aimed demolition is a second way to win in many cities, for both sides or for neither', () => {
  const g = city(5); let sides = 0;
  for (let i = 0; i < 40; i++) { if (i) g.newRound(); assert.equal(Boolean(g.demolition(0)), Boolean(g.demolition(1))); for (const p of [0, 1]) { const d = g.demolition(p); if (!d) continue; sides++; if (sides % 6) continue; const s = g.solve(p, d.angle, { to: d.to }), end = g.rehearse(p, d.angle, Math.round(s.power), Math.round(s.direction)); assert.ok(end.winner === p || end.lastChance?.player === 1 - p); assert.equal((end.finisher || end.lastChance.finisher).kind, 'demolition'); } }
  assert.ok(sides / 80 > .33 && sides / 80 < .7, `${sides / 80}`);
});
test('3D: no single normal hit fells an obstacle, two or three do', () => {
  const g = city(6), hits = [];
  for (let i = 0; i < 40; i++) { if (i) g.newRound(); if (!['tower', 'gate', 'shadow'].includes(g.theme)) continue; g.gorillas.forEach(o => { o.alive = false; }); const b = g.buildings[2]; let n = 0; while (n < 8 && !g.topples.some(t => t.building === 2)) { n++; g.blast(b.x, b.height * .55 + (n * 7 + i) % 5 * 8 - 16, b.z + b.depth / (b.form === 'twin' ? 4 : 2) + (i % 3 - 1) * 10, 15); } hits.push(n); }
  hits.sort((a, b) => a - b); assert.ok(hits[0] >= 2, `${hits}`); assert.ok([2, 3].includes(hits[hits.length >> 1])); assert.ok(hits.at(-1) <= 6, `${hits}`);
});
test('3D: the same power throws a heavy banana about 12 percent shorter; correction knows wind and sort', () => {
  const reach = type => { const g = arena(); g.gorillas.forEach(o => { o.y = -34; }); const s = g.launch(0, 45, 60, 0, type), t = 2 * s.vy / 9.8; return pointAt(s, t, 0, 9.8).x + 200; };
  assert.ok(Math.abs(reach('heavy') / reach('normal') - .88) < .01);
  const g = arena(); g.wind = 4; near(g, 0, 50, 6, 3); settle(g); const h = g.history[0], c = g.correction(0); assert.deepEqual([h.wind.x, h.wind.z], [4, 0]); assert.ok(Math.abs(c.along - h.along) < 2 && Math.abs(c.across - h.across) < 2, `${JSON.stringify(c)} ${h.along} ${h.across}`);
  g.windZ = 8; assert.ok(g.correction(0).across > c.across + 20); g.windZ = 0; assert.ok(g.correction(0, 'heavy').along < c.along - 30); assert.equal(g.correction(1), null);
});
test('3D: history names the obstacle and judges a bouncer by its first impact', () => {
  const wall = arena(); wall.buildings.push(slab(-20, -32, 4, 30, 8)); settle(near(wall, 0, 45)); assert.deepEqual(wall.history[0].obstacle, { building: 2, kind: 'other', kindOf: 'house', cleared: false });
  const own = arena(); own.buildings[0] = slab(-232, -32, 8, 26, 8, { player: 0, removed: new Set() }); for (let y = 12; y < 24; y++) for (let z = 0; z < 8; z++) for (let x = 0; x < 8; x++) if (z > 0 && z < 7) own.buildings[0].removed.add(x + 8 * (z + 8 * y)); own.fire(80, 80); own.gorillas[0].alive = false; settle(own); assert.equal(own.history[0].obstacle.kind, 'own');
  assert.equal(settle(near(arena(), 0, 45, 8)).history[0].obstacle, null);
  const throwShort = type => { const g = arena(); g.gorillas[0].y = 200; g.buildings[0].player = undefined; g.buildings[1].ny = 1; g.fire(0, 40, 0, type); g.gorillas[0].alive = false; settle(g); return g.history[0]; }, h = throwShort('bouncer'), n = throwShort('normal');
  assert.ok(h.bounce && h.bounced && !n.bounce); assert.deepEqual([h.along, h.across], [h.bounce.along, h.bounce.across], 'What happens after the bounce does not blur the measure'); assert.ok(h.along > n.along, 'A normal banana is measured where it passes the height of the target');
});
test('3D: a bouncer is no better than a normal banana for direct throws', () => {
  const g = city(8), hits = { normal: 0, bouncer: 0 };
  for (let i = 0; i < 30; i++) { if (i) g.newRound(); g.founding = true; const band = g.openBand(0), a = (band.from + band.to) / 2; for (let d = 0; d < 8; d++) { const w = d * Math.PI / 4 + .2; for (const type of ['normal', 'bouncer']) { const s = g.solve(0, a, { along: Math.cos(w) * 15, across: Math.sin(w) * 15, type }), r = g.simulate(a, s.power, s.direction, type, 0); if (r.type === 'gorilla' && r.player === 1) hits[type]++; } } }
  assert.ok(hits.bouncer < hits.normal * 1.1, JSON.stringify(hits));
});
test('3D: one threshold decides what a big collapse is', () => {
  const g = arena(), b = slab(-32, -32, 8, 24, 8); g.buildings.push(b); const floor = i => Array.from({ length: 64 }, (_, k) => k + 64 * i);
  g.collapse(2, floor(23)); assert.equal(events(g, 'collapse')[0].big, false); assert.equal(g.stats[0].collapses, 0); g.collapse(2, [...floor(22), ...floor(21)]); assert.equal(events(g, 'collapse')[1].big, true); assert.equal(g.stats[0].collapses, 1);
});

/* ---------- Round 4: double rounds, forecasts, checked leaps, tasks that reward a means ---------- */
const code = (seed, options) => new Game3D({ seed, ...options }, seedRandom(1));
const leapt = g => { for (let i = 0; i < 900 && g.phase === 'jumping'; i++) g.update(1 / 60); return g; };
const drawn = g => { g.fair(); g.turn = 0; g.winner = null; g.draw = true; g.phase = 'roundOver'; return g; };
test('3D: after a draw the next point counts double, once, and never beyond the target', () => {
  const g = drawn(arena({ target: 3 })); assert.equal(g.draw, true); assert.deepEqual([g.roundValue, g.scored], [1, 0]);
  g.continue(); assert.equal(g.roundValue, 2); g.draw = true; g.phase = 'roundOver'; g.continue(); assert.equal(g.roundValue, 2, 'A second draw keeps the double round'); same(g, 2);
  const win = () => { g.turns = [5, 5]; g.turn = 0; g.fire(45, 1); settle(g); }; win(); assert.deepEqual(g.scores, [0, 2]); assert.deepEqual([g.scored, g.roundValue], [2, 2]);
  g.phase = 'roundOver'; g.continue(); assert.equal(g.roundValue, 1); g.roundValue = 2; win(); assert.deepEqual(g.scores, [0, 3], 'capped at the target'); assert.equal(g.scored, 1);
  g.reset(); assert.deepEqual([g.roundValue, g.scored], [1, 0]); const bad = g.snapshot(); bad.roundValue = 3; assert.equal(g.restore(bad), false);
});
test('3D: B101, a bouncer is reported where it first touches down', () => {
  const g = code('B101'); g.fire(35, 55, 0, 'bouncer'); settle(g); const h = g.history[0];
  assert.deepEqual([h.along, h.across], [-144.6, -3.4]); assert.deepEqual([h.bounce.along, h.bounce.across], [h.along, h.across]); assert.equal(h.miss, Math.round(Math.hypot(144.6, 3.4) * 10) / 10);
});
test('3D: B100, the task is judged anew once the towers have fallen', () => {
  const g = code('B100'); assert.equal(g.scenario[0].id, 'tower'); g.fire(20, 68, 0, 'heavy'); settle(g); g.fire(65, 72, 2); settle(g);
  assert.ok(g.topples.length >= 2); assert.equal(g.scenario[0].name, 'Freie Bahn'); assert.equal(g.scenario[0].tip, null);
  // The advice "once more" belongs to an obstacle that is still standing.
  const wall = arena(); wall.buildings.push(slab(-20, -32, 4, 30, 8)); wall.revision++; settle(near(wall, 0, 45)); assert.equal(wall.history[0].obstacle.cleared, false); wall.turn = 1; wall.buildings[2].wear.fill(.9); near(wall, 1, 45); settle(wall); assert.ok(wall.topples.length); assert.equal(wall.history[0].obstacle.cleared, true);
});
test('3D: no leap touches a wall, slab or tank: 200 offered roofs, exact body against exact cells', () => {
  let checked = 0;
  for (let n = 101; checked < 200; n++) {
    const base = code('B' + n);
    for (const player of [0, 1]) { base.turn = player; for (const t of base.jumpTargets(player)) {
      // The list is known already, and the new tasks after landing do not matter here.
      const g = base.sketch(); g.turn = player; g.jumpTargets = () => [t]; g.survey = () => {}; assert.ok(g.jump(t.building)); checked++; const o = g.gorillas[player], { height } = o.leap; assert.ok(height > 0 && height <= 96);
      const houses = g.buildings.filter(b => Math.abs(b.x + b.width / 2 - o.x) < 240 && Math.abs(b.z + b.depth / 2 - o.z) < 240);
      while (g.phase === 'jumping') {
        for (const b of houses) {
          if (o.x + 6 <= b.x || o.x - 6 >= b.x + b.width || o.z + 6 <= b.z || o.z - 6 >= b.z + b.depth || o.y >= b.height) continue;
          for (let y = Math.floor((o.y + .01) / 8); y <= Math.floor((o.y + 23.99) / 8); y++) for (let x = Math.floor((o.x - 5.99 - b.x) / 8); x <= Math.floor((o.x + 5.99 - b.x) / 8); x++) for (let z = Math.floor((o.z - 5.99 - b.z) / 8); z <= Math.floor((o.z + 5.99 - b.z) / 8); z++) assert.equal(occupied(b, x, y, z), false, `B${n}, player ${player}, roof ${t.building}`);
        }
        assert.ok(g.props.every(p => !p.alive || propDistance(p, o.x, o.y + 12, o.z) > 0)); g.update(1 / 360);
      }
    } }
  }
});
test('3D: a fall is foreseen on a copy, quickly, and comes true', () => {
  const times = []; let seen = 0, falls = 0;
  for (let n = 0; n < 24; n++) {
    const g = code('P' + n), before = JSON.stringify(g.snapshot()); let random = 0; g.random = () => { random++; return .5; };
    for (const player of [0, 1]) for (const angle of [35, 50, 65]) {
      const s = g.solve(player, angle), type = angle === 50 ? 'heavy' : 'normal'; if (!s) continue;
      const power = Math.round(s.power + 4), direction = Math.round(s.direction), start = process.cpuUsage(), f = g.fallForecast(player, angle, power, direction, type), used = process.cpuUsage(start); times.push((used.user + used.system) / 1000);
      if (!f) continue; seen++; assert.ok(g.buildings[f.building] && Math.abs(f.dir.x) + Math.abs(f.dir.z) === 1 && f.level > 0 && f.height >= 24 && Array.isArray(f.dangerTo));
      if (!f.falls || falls++ % 3) continue;
      const copy = city(1); copy.restore(JSON.parse(before)); copy.turn = player; copy.fire(angle, power, direction, type); while (copy.phase === 'flying') copy.update(1 / 60);
      const t = copy.topples[0]; assert.ok(t, `P${n} ${player} ${angle}`); assert.deepEqual([t.building, t.dir, t.height], [f.building, f.dir, f.height]);
    }
    assert.equal(JSON.stringify(g.snapshot()), before); assert.equal(random, 0);
  }
  times.sort((a, b) => a - b); assert.ok(times[times.length >> 1] < 8 * pace(), `median ${times[times.length >> 1]} ms`); assert.ok(seen > 20 && falls > 8, `${seen} ${falls}`);
  assert.equal(code('P1').fallForecast(0, NaN, 60), null);
});
test('3D: leaning houses are listed with side, strain and whom they threaten', () => {
  const g = arena(); assert.deepEqual(g.leaning(), []); g.buildings.push(slab(254, -32, 6, 24, 8)); g.revision++; g.dilapidate(g.buildings[2], 13, .47, -.12); g.revision++;
  const [o, ...rest] = g.leaning(); assert.equal(rest.length, 0); assert.deepEqual([o.building, o.dir, o.dangerTo], [2, { x: -1, z: 0 }, [1]]); assert.ok(o.strain > .4 && o.strain <= 1 && o.height >= 24 && o.level > 8);
  g.blast(254, 110, 0, 33); assert.equal(g.topples[0].dir.x, -1); assert.ok(g.leaning().every(x => x.building !== 2 || x.height < o.height));
});
test('3D: the wind drift is the difference to the same throw in calm air', () => {
  for (const [player, type] of [[0, 'normal'], [1, 'heavy'], [0, 'bouncer']]) {
    const g = arena(); g.gorillas[0].alive = g.gorillas[1].alive = false; const land = wind => { g.wind = wind[0]; g.windZ = wind[1]; const s = g.launch(player, 55, 70, 0, type), { time } = g.descent(s, 110); return pointAt(s, time, g.wind, 9.8, g.windZ); };
    const calm = land([0, 0]), windy = land([3, 8]), d = g.windDrift(player, 55, 70, type), side = player ? -1 : 1; assert.ok(Math.abs(d.along - side * (windy.x - calm.x)) < .1 && Math.abs(d.across - side * (windy.z - calm.z)) < .1); assert.equal(Math.sign(d.across), side);
  }
});
test('3D: the winning throw is marked in its history, also when a house does the work', () => {
  const g = code('T2'); g.fire(75, 91, 0); settle(g); assert.equal(g.history[0].finished, 'demolition'); assert.ok(g.history[0].miss > 50); assert.equal(g.lastChance.player, 1);
  assert.equal(settle(near(arena(), 0, 45)).history[0].finished, 'hit'); assert.equal(settle(near(arena(), 0, 45, 8)).history[0].finished, null);
  const own = arena(); own.fire(45, 1); settle(own); assert.equal(own.history[0].finished, 'own'); const c = settle(near(arena(), 0, 45, 8)); assert.equal(c.correction(0).type, 'normal'); assert.equal(c.correction(0, 'heavy').type, 'heavy');
});
test('3D: with the same aim errors a split banana is a little better than a normal one, not twice as good', () => {
  const hits = { normal: 0, split: 0 }, open = arena(); open.turns = [5, 6]; let n = 0;
  for (let i = 0; i < 12; i++) for (let k = 0; k < 7; k++) { n++; for (const type of ['normal', 'split']) { const g = open.sketch(), s = g.solve(0, 55, { along: (i - 5.5) * 5, across: (k - 3) * 7 }); g.fire(55, s.power, s.direction, type); while (g.phase === 'flying') g.update(1 / 30); if (g.winner === 0 && g.winReason === 'hit') hits[type]++; } }
  assert.ok(hits.normal > n * .12, JSON.stringify(hits)); assert.ok(hits.split >= hits.normal * 1.02 && hits.split < hits.normal * 1.5, JSON.stringify(hits));
  const roof = type => { const g = arena(); g.gorillas[1].x = 500; g.buildings.push(slab(-40, -40, 10, 6, 10)); const s = g.solve(0, 65, { to: { x: 0, y: 48, z: 0 } }); g.fire(65, s.power, s.direction, type); settle(g); return g.buildings[2].removed.size; };
  assert.ok(roof('split') > roof('normal') * .75, `${roof('split')} ${roof('normal')}`);
});
test('3D: tasks recommend a means only where trying it out shows an advantage', () => {
  const tips = {};
  for (let n = 0; n < 40; n++) {
    const g = code('M' + n);
    for (const player of [0, 1]) {
      const { id, tip } = g.scenario[player]; assert.ok(tip === null || tip.jump === true || g.ammo[player][tip.banana] > 0); tips[id] ??= new Set(); if (tip) tips[id].add(tip.banana || 'jump');
      if (tip?.banana === 'bouncer') { assert.ok(g.chances(player, 'bouncer') > g.chances(player, 'normal') + .1); g.ammo[player].bouncer = 0; assert.equal(g.advise(player), null); }
    }
  }
  assert.deepEqual([[...tips.tower], [...tips.open], [...tips.canopy]], [['heavy'], [], ['bouncer']]); assert.ok(tips.shadow.size && [...tips.shadow].every(t => t === 'jump'));
});
test('3D: the last banana explains the shootout and counts like any other: the arms are hit too', () => {
  const throwAt = across => { const g = settle(near(arena().fair(), 0, 45)); assert.ok(g.lastChance.note.length > 20); const s = g.solve(1, 50, { across }); g.fire(50, s.power, s.direction); return settle(g); };
  assert.ok(throwAt(0).shootout); assert.ok(throwAt(13).shootout); assert.equal(throwAt(40).winner, 0); assert.equal(settle(near(arena(), 0, 45)).winner, 0);
  const g = arena(), s = g.solve(0, 50, { across: 13 }); g.turns = [5, 6]; g.fire(50, s.power, s.direction); settle(g); assert.equal(g.winner, 0, 'Everybody else still hits the arms');
});
test('3D: the weather has one small, spoken effect', () => {
  const g = arena(); g.weather = 'clear'; assert.equal(g.weatherRule, ''); const hop = weather => { const h = arena(); h.weather = weather; h.fire(45, 30, 90, 'bouncer'); while (!h.shot.bounced) h.update(1 / 120); return h.shot.vy; };
  assert.ok(Math.abs(hop('rain') / hop('clear') - .6) < .02); assert.equal(hop('fog'), hop('clear')); g.weather = 'rain'; assert.match(g.weatherRule, /Flummi/); g.weather = 'fog'; assert.match(g.weatherRule, /Sicht/);
  const turn = { true: new Set(), false: new Set() }; for (let n = 0; n < 45; n++) { const h = code('W' + n); if (h.gusts) { turn[h.gusts.storm].add(1); assert.equal(h.gusts.storm, /Sturm/.test(h.weatherRule)); } } assert.ok(turn.true.size && turn.false.size);
});

/* ---------- Round 5: firm ground, tame wind, words for places, first values ---------- */
const grounded = (g, name) => g.gorillas.forEach((o, player) => { if (!o.alive) return; assert.equal(o.fall, null, name); assert.equal(g.supportHeight(o), o.y, `${name}, player ${player} floats at ${o.y}`); if (o.y > 0) assert.notEqual(g.homeOf(player), null, name); });
test('3D: BT2, a gorilla whose house is cut away by a falling tower drops before the last banana', () => {
  const g = code('BT2'); g.fire(45, 72, 7); settle(g); assert.equal(g.phase, 'aiming'); assert.equal(g.lastChance.player, 1); assert.ok(events(g, 'topple').length >= 2 && events(g, 'fall').length); assert.ok(g.gorillas[1].y < 80); grounded(g, 'BT2');
});
test('3D: whoever aims stands on firm ground, after every kind of destruction', () => {
  const next = seedRandom(55); let checks = 0, falls = 0;
  for (let n = 0; n < 45; n++) {
    const g = code('E' + n); g.survey = () => {}; grounded(g, 'start');
    for (let k = 0; k < 6 && g.phase === 'aiming'; k++) {
      const foe = g.gorillas[1 - g.turn], own = g.gorillas[g.turn], victim = k % 3 ? foe : own, b = g.buildings[g.homeOf(victim === foe ? 1 - g.turn : g.turn)] || g.buildings[0], type = ['heavy', 'split', 'normal'][k % 3]; g.ammo[g.turn][type] = 5;
      // Undermine the house, the roof edge, or the neighbour behind it.
      const to = { x: b.x + b.width * next(), y: Math.max(8, victim.y - next() * 60), z: b.z + b.depth * next() }, s = g.solve(g.turn, 40 + next() * 35, { type, to }); if (!s) continue;
      g.fire(s.angle, s.power, s.direction, type); if (k % 2) for (let i = 0; i < 9000 && g.phase === 'flying'; i++) g.update(.05); if (g.phase === 'impact' && k % 2) g.blast(to.x, to.y, to.z, 26 + next() * 14);
      settle(g); falls += events(g, 'fall').length; if (g.phase === 'aiming') { checks++; grounded(g, `E${n}, throw ${k}`); }
    }
  }
  assert.ok(checks > 60 && falls > 15, `${checks} ${falls}`);
});
test('3D: harbour wind holds for two throws each, shifts moderately, and can be mastered by correcting the miss', () => {
  const changes = [], needed = [];
  for (let n = 0; needed.length < 12; n++) {
    const g = code('G' + n); if (!g.gusts) continue; assert.equal(g.windHolds, 4); assert.deepEqual([0, 1, 2, 3].map(k => g.gust(k)), Array(4).fill(g.gust(0))); assert.notDeepEqual(g.gust(4), g.gust(3)); assert.deepEqual(g.nextWind, g.gust(1));
    for (const player of [0, 1]) { const s = g.solve(player, 60), aside = k => { ({ x: g.wind, z: g.windZ } = g.gust(k)); return g.windDrift(player, 60, s.power).across; }; for (let k = player; k < 15; k += 2) changes.push(Math.abs(aside(k + 2) - aside(k))); ({ x: g.wind, z: g.windZ } = g.gust(0)); }
    // This tester knows calm air only and corrects by what the game reports.
    const calm = Object.assign(g.sketch(), { wind: 0, windZ: 0 }), off = { along: 0, across: 0 }; let { angle } = g.opening(0), throws = 0, hit = false;
    while (!hit && throws < 20) {
      const s = calm.solve(0, angle, off) || { power: 70, direction: 0 }, end = g.rehearse(0, angle, Math.round(s.power), Math.round(s.direction)), h = end.history[0]; throws++; hit = end.winner === 0 || end.lastChance?.player === 1;
      if (h.blocked) angle = angle < 72 ? angle + 6 : angle - 23; else { off.along -= h.along; off.across -= h.across; } ({ x: g.wind, z: g.windZ } = g.gust(throws * 2));
    }
    needed.push(throws);
  }
  const middle = list => list.sort((a, b) => a - b)[list.length >> 1]; assert.ok(middle(changes) <= 40 && changes.at(-1) <= 80, `${middle(changes)} ${changes.at(-1)}`); assert.ok(middle(needed) <= 7 && needed.at(-1) < 20, `${needed}`);
  for (let n = 0, seen = 0; seen < 12; n++) { const g = code('D' + n); if (g.district.id !== 'downtown') continue; seen++; for (const player of [0, 1]) { const s = g.solve(player, 60); assert.ok(Math.abs(g.windDrift(player, 60, s.power).across) <= 222, `D${n}`); } }
});
test('3D: the wind shift is what the new wind does to the last throw', () => {
  const g = arena(); assert.equal(g.windShift(0), null); g.wind = 2; near(g, 0, 50, 6, 3); settle(g); assert.deepEqual(g.windShift(0), { along: 0, across: 0 });
  const before = g.correction(0); g.windZ = 4; g.wind = -1; const after = g.correction(0), d = g.windShift(0); assert.ok(Math.abs(after.along - before.along - d.along) < .3 && Math.abs(after.across - before.across - d.across) < .3 && d.across > 20 && d.along < -20); assert.ok(g.windShift(0, 'heavy').across < d.across); g.history[0].stale = true; assert.equal(g.windShift(0), null);
});
test('3D: every impact names the place or the thing it hit', () => {
  const g = code('BTEST1'), of = kind => { const p = g.plots.find(q => q.kind === kind); return p && g.place({ type: 'ground', x: p.x + 36, y: 0, z: p.z + 36 }).ground; }; assert.deepEqual([of('park'), of('plaza')], ['grass', 'plaza']);
  const road = g.streets[0]; assert.equal(g.place({ type: 'ground', x: road.x1, y: 0, z: road.z1 }).ground, 'street'); assert.equal(g.place({ type: 'water', x: 0, y: -2, z: 0 }).ground, 'water'); assert.equal(g.place({ type: 'ground', x: 0, y: 0, z: 800 }).ground, 'beach');
  assert.deepEqual(['crane', 'airship', 'gastank', 'watertank', 'crate'].map(propType => g.place({ type: 'prop', propType }).hit), ['crane', 'airship', 'tank', 'tank', 'roofprop']);
  const b = g.buildings.findIndex(o => o.portal), h = g.buildings[b]; assert.equal(g.place({ type: 'building', building: b, y: h.height - 4 }).hit, 'canopy'); assert.equal(g.place({ type: 'building', building: b, y: 20 }).hit, 'house');
  const at = { type: 'ground', x: h.x + 20, y: 0, z: h.z + 20 }; h.removed.add(2 + h.nx * 2); assert.equal(g.place(at).ground, 'rubble');
  const wall = arena(); wall.buildings.push(slab(-20, -32, 4, 30, 8)); settle(near(wall, 0, 45)); assert.equal(wall.impact.hit, 'house'); assert.equal(wall.history[0].impact.hit, 'house'); assert.equal(wall.history[0].obstacle.kindOf, 'house');
  const field = arena(); field.fire(45, 30, 90, 'bouncer'); settle(field); assert.ok(field.impact.ground && field.history[0].bounce.ground && !field.impact.hit); same(field, 2);
});
test('3D: PARK77, every house reported as toppling is counted', () => {
  const g = code('PARK77'); g.fire(62, 80, 0); settle(g); g.fire(62, 80, 0); settle(g); assert.equal(events(g, 'topple').length, 2); assert.ok(events(g, 'topple').every(e => e.big)); assert.deepEqual(g.stats.map(s => s.collapses), [1, 1]);
  for (let n = 0; n < 12; n++) { const o = code('C' + n, { cpu: 'hard' }), seen = [0, 0]; let last = 0; o.survey = () => {}; while (o.phase === 'aiming') { const s = o.cpuShot(), player = o.turn; o.fire(s.angle, s.power, s.direction, s.type); settle(o); for (const e of o.events) if (e.id > last) { last = e.id; if (['topple', 'collapse'].includes(e.type) && e.big) seen[player]++; } if (o.throws[0] > 8) break; } assert.deepEqual(o.stats.map(s => s.collapses), seen); }
});
test('3D: the task tells the own roof from the one above the target', () => {
  const kinds = new Set();
  for (let n = 0; n < 40; n++) { const g = code('V' + n); for (const player of [0, 1]) { const s = g.scenario[player], [own, target] = [player, 1 - player].map(p => Boolean(g.buildings[g.homeOf(p)].portal)); assert.deepEqual([s.own, s.target], [own, target], 'V' + n); if (s.id === 'canopy') { kinds.add(`${own}${target}`); assert.match(s.hint, own && target ? /beide/ : own ? /^Du stehst/ : /^Das Ziel/); const d = g.describe(player); assert.deepEqual([d.own, d.target], [own, target]); } } }
  assert.equal(kinds.size, 3);
});
test('3D: suggested first values are whole numbers, reach the neighbourhood of the target and never hit', () => {
  let inside = 0, total = 0;
  for (let n = 0; n < 30; n++) { const g = code('O' + n), before = JSON.stringify(g.snapshot()); for (const player of [0, 1]) { const v = g.opening(player), l = g.landing(player, v.angle, v.power, v.direction); total++; assert.ok(Object.values(v).every(Number.isInteger)); assert.ok(l.miss > 0 && l.hit.type !== 'gorilla'); if (l.miss >= 25 && l.miss <= 90) inside++; if (l.hit.type === 'building' && !l.passed) assert.notEqual(l.hit.building, g.homeOf(player)); if (n % 5 === 0) { const end = g.rehearse(player, v.angle, v.power, v.direction); assert.equal(end.winner, null); assert.equal(end.lastChance, null); } assert.deepEqual(g.opening(player), v); } assert.equal(JSON.stringify(g.snapshot()), before); }
  assert.ok(inside / total > .95, `${inside}/${total}`);
});
test('3D: the preview matches the real flight and shows bounce and spread', () => {
  const g = arena(), s = g.solve(0, 55, { along: -130 }), power = Math.round(s.power), before = JSON.stringify(g.snapshot()), [plain, hop, fan] = ['normal', 'bouncer', 'split'].map(type => g.preview(0, 55, power, 2, type)); assert.equal(JSON.stringify(g.snapshot()), before);
  assert.ok(plain.path.length <= 16 && plain.path.every(p => p.x < plain.apex.x)); assert.ok(plain.apex.y > 150); assert.equal(plain.bounce, undefined);
  const real = arena(); real.turns = [5, 6]; real.fire(55, power, 2); settle(real); assert.deepEqual([plain.first.x, plain.first.z, plain.first.kind], [real.history[0].impact.x, real.history[0].impact.z, real.impact.hit || real.impact.ground].map(v => typeof v === 'number' ? Math.round(v * 10) / 10 : v));
  assert.ok(hop.bounce.angle > 60 && hop.bounce.to.kind); assert.equal(fan.fan.length, 3); assert.ok(fan.spread > 4 && fan.spread < 40); assert.equal(g.preview(0, 55, 0, 0), null);
});

test('Clouds hide the sun from bananas as well; the far bank of a river is dry land', () => {
  const g = new Game3D({ seed: 'B114' }, () => .5), shore = cityBounds(g).shore + 44;
  assert.equal(g.landscape, 'river');
  assert.equal(g.surfaceAt(0, -3, shore + 100).type, 'water');
  assert.equal(g.surfaceAt(0, -3, 911).type, 'ground'); assert.equal(g.place({ type: 'ground', x: 0, y: 0, z: 911 }).ground, 'grass');
  for (const [weather, open] of [['clear', true], ['cloudy', false], ['rain', false], ['fog', false]]) {
    const c = new Game3D({ seed: 'B105' }, () => .5); c.weather = weather; c.fire(45, 60, 0); assert.equal(c.shot.sun.radius > 0, open, weather);
  }
});

/* ---------- Round 6: line of sight, street plans ---------- */
// Independent of the engine's own query: world coordinates to the cell of one house.
const solid = (b, x, y, z) => occupied(b, Math.floor((x - b.x) / 8), Math.floor(y / 8), Math.floor((z - b.z) / 8));
test('3D: the line of sight agrees with the cells, falling parts included, and is quick', () => {
  const g = code('SICHT'); let clear = 0, n = 0;
  for (let i = 0; i < 240; i++) {
    const from = { x: g.gorillas[0].x + Math.cos(i) * 60, y: 90 + i % 7 * 25, z: g.gorillas[0].z + Math.sin(i) * 60 }, to = { x: g.gorillas[1].x, y: g.gorillas[1].y + 10, z: g.gorillas[1].z }, s = g.sight(from, to), seen = new Map(), length = Math.hypot(to.x - from.x, to.y - from.y, to.z - from.z);
    for (let d = 0; d <= length; d += .5) { const k = d / length, x = from.x + (to.x - from.x) * k, y = from.y + (to.y - from.y) * k, z = from.z + (to.z - from.z) * k; g.buildings.forEach((b, j) => { if (solid(b, x, y, z)) seen.set(j, (seen.get(j) || 0) + 1); }); }
    const found = new Set(s.blockers.map(b => b.building ?? b)); assert.equal(s.clear, !s.blockers.length); for (const [j, steps] of seen) assert.ok(found.has(j) || steps < 5, `ray ${i} misses house ${j}`); for (const j of found) assert.ok(seen.has(j), `ray ${i} invents house ${j}`); n++; if (s.clear) clear++;
  }
  assert.ok(clear > 5 && clear < n - 5, `${clear}/${n}`);
  const before = process.cpuUsage(); for (let i = 0; i < 1000; i++) g.sight({ x: g.gorillas[0].x + i % 50, y: 60 + i % 90, z: g.gorillas[0].z }, g.gorillas[1]); const used = process.cpuUsage(before); assert.ok((used.user + used.system) / 1000 < 250 * pace(), `${used.user / 1000} ms`);
  const a = arena(), from = { x: -150, y: 100, z: 0 }, to = { x: 150, y: 100, z: 0 }; assert.ok(a.sight(from, to).clear); a.buildings.push(slab(-20, -32, 4, 20, 8)); assert.equal(a.sight(from, to).clear, false);
  for (let i = 0; i < a.buildings[2].nx * a.buildings[2].nz * 20; i++) a.buildings[2].removed.add(i); assert.ok(a.sight(from, to).clear, 'Holes let the view through');
  // A house on its way down blocks the view where it is at this moment, not where it stood.
  const t = code('T2'); t.fire(75, 91, 0); let frames = 0, shifted = 0;
  for (let i = 0; i < 6000 && ['flying', 'impact'].includes(t.phase); i++) { t.update(1 / 30); const part = t.topples.find(o => !o.landed && o.cells.length && o.age > .5); if (!part) continue; frames++;
    const p = t.turned(part, part.cells[part.cells.length >> 1], require('../engine3d.js').toppleAngle(part)), s = t.sight({ ...p, y: p.y + .5 }, { ...p, y: p.y + 300 }); assert.ok(s.blockers.some(b => b.topple === part.id), 'inside the falling part'); if (!t.terrainAt(p.x, p.y, p.z)) shifted++; }
  assert.ok(frames > 5 && shifted > 0, `${frames} ${shifted}`);
});
test('3D: most cities break the grid, and what is drawn is what a banana hits', () => {
  const kinds = { avenue: 0, circus: 0, superblocks: 0, deadEnds: 0 }; let special = 0; const cities = 60;
  for (let n = 0; n < cities; n++) {
    const g = code('P' + n), { avenue, circus, superblocks, deadEnds } = g.plan; if (avenue) kinds.avenue++; if (circus) kinds.circus++; if (superblocks.length) kinds.superblocks++; if (deadEnds.length) kinds.deadEnds++; if (avenue || circus || superblocks.length || deadEnds.length) special++;
    const free = (x, z) => assert.ok(g.buildings.every(b => !solid(b, x, 4, z) && !solid(b, x, 60, z)), `P${n}: house on the road at ${x}, ${z}`);
    if (avenue) { const { from, to, width } = avenue, length = Math.hypot(to.x - from.x, to.z - from.z), nx = -(to.z - from.z) / length, nz = (to.x - from.x) / length; for (let d = 0; d <= length; d += 3) for (const o of [-width / 2 + .5, 0, width / 2 - .5]) free(from.x + (to.x - from.x) * d / length + nx * o, from.z + (to.z - from.z) * d / length + nz * o); }
    if (circus) for (let a = 0; a < 72; a++) for (const r of [0, circus.r / 2, circus.r - .5]) free(circus.x + Math.cos(a) * r, circus.z + Math.sin(a) * r);
    for (const o of superblocks) { const b = g.buildings[o.building]; assert.deepEqual([b.x, b.z, b.width, b.depth], [o.x, o.z, o.width, o.depth]); assert.equal(g.terrainAt(b.x + b.width / 2, 4, b.z + b.depth / 2), 0, 'A courtyard inside'); assert.ok(Math.max(b.width, b.depth) > 130); }
    assert.ok(g.buildings.every(b => b.removed0.every(c => b.removed.has(c)))); if (n % 10 === 0) assert.ok(city(1).restore(JSON.parse(JSON.stringify(g.snapshot()))));
  }
  assert.ok(special / cities >= .6, `${special}/${cities}`); for (const [kind, n] of Object.entries(kinds)) assert.ok(n >= cities * .12, `${kind} ${n}`);
});
test('3D: a round saved by the previous version goes on', () => {
  const g = code('ALT'), { theme, plan, mission, refilled, shootout, moves, chronicle, chapter, homing, moved, city: number, ...rest } = JSON.parse(JSON.stringify(g.snapshot())), copy = city(1); rest.buildings.forEach(b => { delete b.form; }); rest.props.forEach(o => { delete o.contents; delete o.count; });
  const nine = city(1); assert.ok(nine.restore({ ...rest, theme, plan, mission, refilled, version: 9 })); assert.deepEqual([nine.shootout, nine.moves, nine.chronicle, nine.moved, nine.chapter.round], [null, null, [], false, nine.round]); assert.equal(Game3D.pack(nine), null, 'Its moves are not known'); assert.ok(nine.fire(45, 60)); settle(nine); assert.equal(nine.buildings[0].form, null);
  assert.ok(copy.restore({ ...rest, version: 8, plan: theme })); assert.equal(copy.theme, theme); assert.equal(copy.plan.avenue, null); assert.deepEqual(copy.refilled, [null, null]); assert.ok(copy.fire(45, 60)); settle(copy);
});
test('3D: a banana lands in water exactly where water is drawn: behind an island, in the pond, along every shore', () => {
  const lab = require('./render-lab.js'), { Mesh, Landscape } = lab.load().GorillaCity3D.parts; let island = 0, pond = 0;
  for (const landscape of LANDSCAPES) for (const seed of ['W1', 'W2', 'W3']) {
    const g = code(seed); g.landscape = landscape; if (g.layout === 'canal') g.plots.forEach(p => { if (p.kind === 'water') p.kind = 'park'; });
    const land = new Landscape(new Mesh(1000), g), { back, left, front } = land.bounds, q = land.pond;
    for (let x = -990; x <= 990; x += 37) for (let z = -990; z <= 990; z += 37) {
      const near = land.inland(x, z), over = z - land.farShore(x), k = Math.hypot((x - q.x) / q.rx, (z - q.z) / q.rz); if (Math.abs(near) < .5 || Math.abs(over) < .5 || Math.abs(k - .94) < .02) continue;
      const wet = near < 0 && over < 0 || k < .94; assert.equal(g.surfaceAt(x, -2.5, z).type, wet ? 'water' : 'ground', `${landscape} ${seed} ${x}/${z}`); if (wet && z < back - 300) island++; if (k < .94) pond++;
    }
    const s = g.surfaceAt(left - 190, -2.5, front - 215); assert.equal(s.type, 'water'); assert.equal(g.place(s).ground, 'water'); assert.equal(g.surfaceAt(left - 190, -1, front - 215), null, 'It sinks in');
  }
  assert.ok(island > 50 && pond > 50, `${island} ${pond}`);
});
test('3D: every banana has its own strength: split forgives, the bouncer belongs under roofs, heavy tears down', () => {
  // The middles of five equally likely ranges of a normal distribution, 19 m along and 10 m across.
  const z = [-1.28, -.52, 0, .52, 1.28], errors = z.flatMap(a => z.map(b => [a * 19, b * 10])), open = { n: 0 }, roofed = { n: 0 };
  for (let n = 0; n < 70; n++) {
    const g = code('M' + n), p = n % 2, under = g.scenario[p].target, o = under ? roofed : open, hits = (angle, x, type) => { const s = g.solve(p, angle, { ...x, type }), r = s && g.simulate(angle, Math.round(s.power), Math.round(s.direction), type, p); return r?.type === 'gorilla' && r.player !== p; };
    const angle = [50, 62, 35, 74].find(a => hits(a, {}, 'normal')); if (!angle || !under && n > 40) continue; o.n += errors.length;
    for (const [along, across] of errors) {
      for (const type of ['normal', 'bouncer']) if (hits(angle, { along: along - (type === 'bouncer' && under ? 14 : 0), across }, type)) o[type] = (o[type] || 0) + 1;
      if (under) continue; const c = g.sketch(), s = g.solve(p, angle, { type: 'split', along, across }); c.turn = p; c.fire(angle, s.power, s.direction, 'split'); while (c.phase === 'flying' && c.shots.length && !c.finisher && !c.lastChance) c.tick(); if ((c.finisher || c.lastChance?.finisher)?.player === p) o.split = (o.split || 0) + 1;
    }
  }
  const rate = (o, type) => o[type] / o.n, text = JSON.stringify({ open, roofed });
  assert.ok(rate(open, 'split') > rate(open, 'normal') + .05 && rate(open, 'split') < rate(open, 'normal') + .25, text); assert.ok(rate(open, 'bouncer') < rate(open, 'normal') + .04, text); assert.ok(rate(roofed, 'bouncer') > rate(roofed, 'normal') + .06, text);
  const loss = type => { const g = arena(); g.gorillas[1].x = 500; g.buildings.push(slab(-40, -40, 10, 12, 10)); const s = g.solve(0, 65, { type, to: { x: 0, y: 96, z: 0 } }); g.fire(65, s.power, s.direction, type); settle(g); return g.buildings[2].removed.size; }; assert.ok(loss('heavy') > loss('normal') * 3);
});
test('3D: even two clumsy computers finish a round within 20 throws, a shootout not counted', () => {
  const counts = []; let g;
  for (let i = 0; i < 60; i++) {
    if (i % 5) g.newRound(); else { g = city(i + 1, { cpu: 'easy', target: 99, seed: 'L' + i }); } g.survey = () => {}; let n = 0;
    while (g.winner === null && !g.draw && n < 40) { const s = g.cpuShot(); if (s.jump == null || !g.jump(s.jump)) { if (!g.shootout) n++; g.fire(s.angle, s.power, s.direction, s.type); } while (['flying', 'impact', 'jumping'].includes(g.phase) && g.winner === null && !g.draw) g.update(.2); }
    counts.push(n);
  }
  counts.sort((a, b) => a - b); assert.ok(counts[30] <= 9 && counts[30] >= 5, `median ${counts[30]}`); assert.ok(counts.at(-1) <= 20, `max ${counts.at(-1)}`);
});

test('A reset match starts at the hour of its code, and recommendations fit the wind of the coming throw', () => {
  const again = code('TEST1'), hour = again.dayHour; again.reset({ seed: 'TEST1' }); assert.equal(again.dayHour, hour);
  assert.equal(Game3D.open(Game3D.pack(again)).game.dayHour, hour);
  const g = code('ADVICE18'); for (let i = 0; i < 4; i++) { g.fire(40, 30, 90); g.finish(); }
  assert.deepEqual([g.wind, g.windZ], [2, 4]); for (const player of [0, 1]) assert.deepEqual(g.scenario[player].tip, g.advise(player)); assert.equal(g.scenario[0].tip, null);
});
