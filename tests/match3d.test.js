const test = require('node:test'), assert = require('node:assert/strict');
const { Game3D, openWater } = require('../engine3d.js');
const mix = seed => () => { seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const end = (g, dt = 1 / 20) => { for (let i = 0; i < 20000 && ['flying', 'impact', 'jumping', 'celebrating'].includes(g.phase); i++) g.update(dt); return g; };
const reload = g => { const copy = new Game3D({}, () => .5); assert.ok(copy.restore(JSON.parse(JSON.stringify(g.snapshot())))); assert.deepEqual(copy.snapshot(), g.snapshot()); return copy; };
// A whole match, thrown by the strong computer for both sides, with choices of roofs and supplies in between.
function playMatch(seed, target = 3, visit = () => {}) {
  const rnd = mix(7), g = new Game3D({ seed, target, names: ['Ada', 'Bö <b>'] }, rnd);
  for (let k = 0; k < 300 && g.phase !== 'matchOver'; k++) {
    if (g.phase === 'roundOver') { visit(g); g.continue(); while (g.homeChooser !== null) { const list = g.homeChoices(); assert.ok(g.chooseHome(list[Math.floor(rnd() * list.length)].building)); } const p = g.refilled.findIndex(Boolean); if (p >= 0) g.choose('heavy', p); }
    g.options.cpu = 'hard'; const s = g.cpuShot(); g.options.cpu = null; if (s.jump == null || !g.jump(s.jump)) assert.ok(g.fire(s.angle, s.power, s.direction, s.type)); end(g, [1 / 60, 1 / 30, .1][k % 3]);
  }
  return g;
}
const match = playMatch('Match 1');

test('A match stays in one city, which keeps its wounds, and both move to new roofs of the same quality', () => {
  const cities = new Set(); let choices = 0, rounds = 0;
  for (let n = 0; n < 3; n++) {
    let before = null; const g = new Game3D({ seed: 'Stadt ' + n, target: 9 }, () => .5);
    for (let round = 1; round < 6; round++) {
      const loser = round % 2; for (const [x, z] of [[0, 0], [100, 60]]) g.blast(x + round * 20, 60, z, 26); g.homes = undefined; const homes = [0, 1].map(p => g.homeOf(p)), props = g.props.filter(p => !p.alive).length;
      before = g.buildings.map(b => b.removed.size); const { plots, streets, district, landscape } = g; g.winner = 1 - loser; g.scores[1 - loser] = Math.min(8, round); g.phase = 'roundOver'; g.continue(); rounds++;
      assert.equal(g.moved, false); assert.deepEqual([g.plots, g.streets, g.district, g.landscape], [plots, streets, district, landscape]); assert.deepEqual(g.buildings.map(b => b.removed.size), before); assert.ok(g.props.filter(p => !p.alive).length >= props); cities.add(g.city);
      const check = () => { const [a, b] = g.gorillas, d = Math.hypot(a.x - b.x, a.z - b.z); assert.ok(a.x < b.x && d >= 380 && d <= 680, `${d}`); for (const p of [0, 1]) { assert.ok(g.hitWindow(p, 2) >= 2 && g.fair()); assert.equal(g.supportHeight(g.gorillas[p]), g.gorillas[p].y); assert.equal(g.buildings[g.homeOf(p)].player, p); assert.ok(g.scenario[p].hint); } assert.equal(g.buildings.filter(o => o.player !== undefined).length, 2); };
      check(); for (const p of [0, 1]) assert.ok(!homes.includes(g.homeOf(p)), 'a new roof');
      // The loser chooses first.
      assert.equal(g.homeChooser, loser); assert.deepEqual(g.homeChoices(1 - loser), []); assert.equal(g.chooseHome(g.homeOf(1 - loser), 1 - loser), false);
      const list = g.homeChoices(); choices += list.length; assert.ok(list.length >= 1 && list.length <= 3 && list[0].current); assert.equal(g.chooseHome(-1), false); assert.ok(g.chooseHome(list.at(-1).building)); assert.equal(g.homeOf(loser), list.at(-1).building); check();
      assert.equal(g.homeChooser, 1 - loser); if (round === 2) reload(g); g.fire(80, 40, 90); assert.equal(g.homeChooser, null); assert.deepEqual(g.homeChoices(0), []); end(g); if (g.winner !== null || g.shootout) break;
    }
  }
  assert.deepEqual([...cities], [1]); assert.ok(choices / rounds > 2.3, `${choices}/${rounds}`);
  const flat = new Game3D({ seed: 'leer', target: 9 }, () => .5); for (const b of flat.buildings) if (b.player === undefined) b.strength = .1; flat.winner = 0; flat.phase = 'roundOver'; flat.continue(); assert.equal(flat.moved, true); assert.equal(flat.city, 2); assert.equal(flat.homeChooser, null); reload(flat);
  const other = new Game3D({ seed: 'neu', newCities: true, target: 9 }, () => .5), { district } = other; other.winner = 0; other.phase = 'roundOver'; other.continue(); assert.notEqual(other.district.id, district.id); assert.equal(other.moved, false);
});
test('One day: every round is later, and whenever somebody can win the match it is night', () => {
  for (const seed of ['a', 'b', 'c']) for (const order of [[0, 0, 0], [0, 1, 0, 1, 0], [1, 0, 0, 1, 1]]) {
    const g = new Game3D({ seed, target: 3 }, () => .5); assert.deepEqual([g.chapter.round, g.chapter.from], [1, null]); assert.equal(g.chapter.hour, g.dayHour);
    for (const winner of order) { const before = g.dayHour; g.scores[winner]++; if (g.scores[winner] === 3) { assert.ok(before >= 22.4, `${before}`); break; } g.winner = winner; g.phase = 'roundOver'; g.continue(); assert.ok(g.dayHour > before); assert.deepEqual(g.chapter, { round: g.round, hour: g.dayHour, from: before }); assert.equal(g.dayHour >= 22.4, Math.max(...g.scores) === 2); }
  }
});
test('When both have hit, a shootout decides in the same city, and draws become rare', () => {
  // Two equally exact throwers meet until somebody is hit second.
  let seen = 0, draws = 0, first = 0; const kinds = new Set();
  for (let n = 0; n < 40 && seen < 9; n++) {
    const g = new Game3D({ seed: 'S' + n, target: 1 }, () => .5), rnd = mix(n); const hit = p => { const a = [50, 62, 35, 74].find(angle => { const s = g.solve(p, angle), r = s && g.simulate(angle, Math.round(s.power), Math.round(s.direction), 'normal', p); return r?.type === 'gorilla' && r.player !== p; }); if (!a) return false; const s = g.solve(p, a); g.fire(a, Math.round(s.power), Math.round(s.direction)); end(g); return true; };
    if (!hit(0) || !g.lastChance) continue; assert.match(g.lastChance.note, /Stechen/); if (!hit(1) || !g.shootout) continue; seen++;
    assert.deepEqual([g.phase, g.turn, g.winner, g.draw, g.shootout.round, g.shootout.first, g.shootout.throws.length], ['aiming', 1, null, false, 1, 1, 0]); assert.ok(g.gorillas.every(o => o.alive && !o.dazed)); assert.equal(g.lastChance, null); assert.equal(g.events.filter(e => e.type === 'shootout').length, 1);
    assert.deepEqual(g.jumpTargets(), []); assert.equal(g.fire(45, 60, 0, 'heavy'), false); assert.equal(g.windHolds, null); const wind = [g.wind, g.windZ]; reload(g);
    for (let k = 0; k < 6 && g.phase === 'aiming'; k++) {
      const p = g.turn, { round, throws } = g.shootout; assert.equal(p, throws.length % 2 ? 0 : 1); if (round === 1) assert.deepEqual([g.wind, g.windZ], wind, 'the same wind for both');
      const s = g.solve(p, 58, { along: (rnd() - .5) * 60, across: (rnd() - .5) * 30 }) || { power: 70, direction: 0 }; g.fire(58, Math.round(s.power), Math.round(s.direction)); if (k === 1) { g.update(.2); reload(g); } end(g); const t = g.shootout.throws[k]; assert.deepEqual([t.player, t.round], [p, round]); assert.ok(t.hit ? t.miss === 0 : t.miss > 0);
    }
    if (g.draw) { draws++; continue; }
    const [a, b] = g.shootout.throws.slice(-2), w = a.player === g.winner ? a : b, l = w === a ? b : a; assert.equal(g.winReason, 'shootout'); assert.equal(g.finisher.kind, 'shootout'); assert.ok(w.hit && !l.hit || w.hit === l.hit && w.off < l.off, JSON.stringify([w, l])); assert.equal(g.scores[g.winner], 1); assert.equal(g.gorillas[1 - g.winner].alive, false); assert.equal(g.chronicle[0].winner, g.winner); kinds.add(w.hit); if (g.winner === 0) first++; reload(g);
  }
  assert.ok(seen >= 6 && draws <= 1, `${seen} ${draws}`); assert.ok(kinds.has(false), 'the nearer miss wins too');
});
test('Whoever only repeats the throw that has just hit misses in the shootout', () => {
  let duels = 0, repeated = 0;
  for (let n = 0; n < 24; n++) {
    const g = new Game3D({ seed: 'S' + n, target: 1 }, () => .5), shot = [0, 1].map(p => { const a = [50, 60, 40].find(angle => { const s = g.solve(p, angle), r = s && g.simulate(angle, Math.round(s.power), Math.round(s.direction), 'normal', p); return r?.type === 'gorilla' && r.player !== p; }), s = a && g.solve(p, a); return s && [a, Math.round(s.power), Math.round(s.direction)]; });
    if (!shot[0] || !shot[1]) continue; g.turns = [1, 1]; g.turn = 1; g.callShootout(1, 1);
    for (const p of [0, 1]) { duels++; const r = g.simulate(...shot[p], 'normal', p); if (r.type === 'gorilla' && r.player !== p) repeated++; }
  }
  assert.ok(duels > 14 && repeated / duels < .2, `${repeated} of ${duels} hit again`);
});
test('Weather can be chosen, winter comes by itself, and neither changes the houses or the winds of a code', () => {
  const plan = g => [g.district.id, g.wind, g.windZ, g.gorillas.map(o => [o.x, o.y, o.z]), g.buildings.map(b => [b.x, b.z, b.ny])]; let winters = 0;
  for (let n = 0; n < 30; n++) { const g = new Game3D({ seed: 'W' + n }, () => .5); if (g.weather === 'snow') { winters++; g.winner = 0; g.phase = 'roundOver'; g.continue(); if (!g.moved) assert.equal(g.weather, 'snow', 'winter lasts the whole match'); } }
  assert.ok(winters >= 1 && winters <= 12, `${winters}`);
  for (const weather of ['clear', 'rain', 'fog', 'snow']) { const g = new Game3D({ seed: 'W1', weather, target: 2 }, () => .5); assert.equal(g.weather, weather); if (g.district.id !== 'harbor') assert.deepEqual(plan(g), plan(new Game3D({ seed: 'W1' }, () => .5))); assert.equal(Game3D.unpack(Game3D.pack(g)).options.weather, weather); assert.equal(Game3D.open(Game3D.pack(g)).game.weather, weather); }
  assert.equal(new Game3D({ seed: 'W1', weather: 'hail' }, () => .5).options.weather, null); assert.equal(Game3D.unpack(Game3D.pack(new Game3D({ seed: 'W1', cpu: 'hard' }, () => .5))).options.cpu, 'hard');
  assert.match(new Game3D({ seed: 'W1', weather: 'snow' }, () => .5).weatherRule, /Flummi/);
});
test('A match fits into a short text that leads to exactly the same state', () => {
  assert.equal(match.phase, 'matchOver'); const text = Game3D.pack(match); assert.match(text, /^[\w-]+$/); assert.ok(text.length < 600, `${text.length}`);
  const o = Game3D.unpack(text); assert.deepEqual(o.moves, match.moves); assert.deepEqual([o.options.names, o.options.seed, o.options.target], [match.options.names, match.seed, 3]);
  const { game } = Game3D.open(text), logic = g => { const { buildings, gorillas, scores, wind, windZ, ammo, jumps, props, dayHour, weather, chapter, shootout, chronicle, stats } = g.snapshot(); return { buildings, gorillas, scores, wind, windZ, ammo, jumps, props, dayHour, weather, chapter, shootout, chronicle, stats }; };
  // How long an impact has been on screen is the only thing that depends on the frame rate.
  const still = g => JSON.parse(JSON.stringify(logic(g), (key, value) => key === 'age' ? undefined : value)); assert.deepEqual(still(game), still(match), 'other frame rates, same match');
  // The film of the last throw: everything but the last move, then that one live.
  const early = Game3D.replay(o.options, o.moves.slice(0, -1)); assert.equal(early.phase, 'aiming'); assert.ok(early.play(o.moves.at(-1))); assert.equal(early.phase, 'flying'); end(early); assert.deepEqual(early.scores, match.scores);
  // Every kind of move, and values in hundredths.
  const g = new Game3D({ seed: 'Züge', target: 5, gravity: 9.8 }, () => .5); g.setDayHour(13.25); const t = g.jumpTargets()[0]; if (t) { g.jump(t.building); end(g); } g.fire(45.126, 30.5, -90); end(g); assert.equal(Game3D.open(Game3D.pack(g)).game.dayHour, 13.25); g.fire(45, 1); assert.equal(Game3D.pack(g), null, 'not in the middle of a throw'); end(g); g.continue(); g.choose('heavy', g.refilled.findIndex(Boolean));
  const back = Game3D.open(Game3D.pack(g)); assert.ok(back); assert.deepEqual(back.game.moves, g.moves); assert.ok(new Set(g.moves.map(m => m.k)).size >= 4); assert.deepEqual(back.game.gorillas, g.gorillas);
});
test('Nonsense and forgeries never open, whatever they look like', () => {
  const text = Game3D.pack(match), rnd = mix(3), letters = 'ABCxyz019-_', start = process.cpuUsage().user; let changed = 0;
  for (const bad of [null, undefined, 7, {}, [], '', 'x', 'A'.repeat(16), 'A'.repeat(9000), text + 'A', text.slice(0, -1), text.slice(4), ' ' + text, text.replace(/^./, '<'), `${text}\n`]) assert.equal(Game3D.unpack(bad), null);
  for (const other of [text, Game3D.pack(new Game3D({ seed: 'ab' }, () => .5)), Game3D.pack(new Game3D({ seed: 'abc' }, () => .5)), Game3D.pack(new Game3D({ seed: 'abcd' }, () => .5))]) { assert.ok(Game3D.unpack(other)); for (const c of 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_') if (c !== other.at(-1)) assert.equal(Game3D.unpack(other.slice(0, -1) + c), null, 'one text per match'); }
  for (let i = 0; i < 3000; i++) { const at = Math.floor(rnd() * text.length), c = letters[Math.floor(rnd() * letters.length)]; if (text[at] === c) continue; changed++; assert.equal(Game3D.unpack(text.slice(0, at) + c + text.slice(at + 1)), null, `letter ${at}`); }
  for (let i = 0; i < 3000; i++) assert.equal(Game3D.unpack(Array.from({ length: 16 + Math.floor(rnd() * 200) }, () => letters[Math.floor(rnd() * letters.length)]).join('')), null);
  assert.ok(changed > 2000 && (process.cpuUsage().user - start) / 1e3 < 4000);
  // Moves that are not allowed in the position end the replay instead of doing something else.
  const { options, moves } = Game3D.unpack(text); for (const m of [{ k: 'throw', a: 45, p: 999, d: 0, t: 'normal' }, { k: 'throw', a: NaN, p: 9, d: 0, t: 'normal' }, { k: 'jump', b: 79 }, { k: 'next' }, { k: 'home', p: 0, b: 1 }, { k: 'stock', p: 0, t: 'laser' }, { k: '__proto__' }, null]) assert.equal(Game3D.replay(options, [m]), null, JSON.stringify(m));
  assert.equal(Game3D.replay(options, 'x'), null); assert.equal(Game3D.replay(options, Array(5000).fill(moves[0])), null);
});
test('The chronicle tells the whole match and can rebuild every state of the city', () => {
  const c = match.chronicle; assert.deepEqual(c.map(e => e.round), Array.from({ length: match.round }, (_, i) => i + 1)); assert.equal(c.at(-1).winner, match.winner); assert.ok(c.every((e, i) => !i || e.hour > c[i - 1].hour));
  const throws = c.flatMap(e => e.throws); assert.equal(throws.length, match.moves.filter(m => m.k === 'throw').length); assert.ok(throws.every(t => t.path.length >= 2 && t.path.length <= 16)); assert.equal(c.flatMap(e => e.jumps).length, match.moves.filter(m => m.k === 'jump').length);
  const sizes = match.buildings.map(b => b.removed0.length); for (const t of throws) for (const [b, n] of t.cut) { assert.ok(n > sizes[b] && n <= match.buildings[b].removed.size); sizes[b] = n; } assert.deepEqual(sizes, match.buildings.map(b => b.removed.size));
  assert.ok(JSON.stringify(match.snapshot()).length < 300000); assert.ok(throws.some(t => t.hit));
});
test('The forecast of a split banana flies all three pieces and comes true', () => {
  let falls = 0, danger = 0, calm = 0;
  for (let n = 0; n < 14 && falls < 8; n++) {
    const g = new Game3D({ seed: 'Fall' + n }, () => .5); g.survey = () => {}; for (const b of g.buildings) if (!b.landmark && b.player === undefined && b.ny > 9) { b.wear.fill(.75); g.assess(b); } g.revision++;
    for (const angle of [48, 64]) for (const player of [0, 1]) {
      const s = g.solve(player, angle, { type: 'split', along: 30 }); if (!s) continue; const args = [angle, Math.round(s.power), Math.round(s.direction), 'split'], before = JSON.stringify(g.snapshot()), told = g.fallForecast(player, ...args); assert.equal(JSON.stringify(g.snapshot()), before);
      const copy = g.sketch(); copy.turn = player; copy.phase = 'aiming'; copy.ammo[player].split = 1; copy.turns = [9, 9]; copy.fire(...args); for (let i = 0; i < 9000 && copy.phase === 'flying'; i++) copy.update(1 / 30);
      if (!told?.falls) { assert.equal(copy.topples.length, 0, `Fall${n}`); calm++; continue; }
      falls++; const t = copy.topples.find(o => o.building === told.building); assert.ok(t, `Fall${n}`); assert.deepEqual([t.dir, Math.round(t.pivot.y / 8)], [told.dir, told.level]); if (told.dangerTo.length) danger++;
    }
  }
  assert.ok(falls >= 6 && calm >= 1, `${falls} ${calm} ${danger}`);
});
test('A banana on the slab above a roof says so, has no miss distance, and the next free elevation is named', () => {
  const seen = { target: 0, own: 0 }; let needs = 0;
  for (let n = 0; n < 60 && (seen.target < 3 || seen.own < 2 || needs < 3); n++) {
    const g = new Game3D({ seed: 'Dach' + n }, () => .5); if (!g.buildings.some(b => b.portal)) continue; g.survey = () => {};
    for (const angle of [62, 74, 82]) for (const player of [0, 1]) {
      const s = g.solve(player, angle); if (!s) continue; const copy = g.sketch(); copy.advice = g.advice; copy.turns = [5, 5]; copy.turn = player; copy.phase = 'aiming'; copy.fire(angle, Math.round(s.power), Math.round(s.direction)); end(copy); const h = copy.history[player]; if (!h?.portal) continue;
      seen[h.portal]++; assert.ok(Number.isNaN(h.miss)); assert.ok(h.impact.y > 0 && copy.impact.portal === h.portal); const b = g.buildings[g.homeOf(h.portal === 'own' ? player : 1 - player)]; assert.ok(b.portal && h.impact.y > b.portal.y + 8);
      if (h.need) { needs++; assert.equal(h.need, h.needAngle < angle ? 'lower' : 'higher'); const t = g.solve(player, h.needAngle); assert.ok(t); }
    }
  }
  assert.ok(seen.target >= 2 && seen.own >= 1 && needs >= 2, JSON.stringify([seen, needs]));
  const g = new Game3D({ seed: 'x' }, () => .5); g.history[0] = { angle: 60, power: 60, direction: 0, along: 0, across: 0, miss: NaN, type: 'normal', wind: { x: 0, z: 0 }, portal: 'target', path: [{ x: 0, y: 0, z: 0 }], impact: { x: 0, y: 200, z: 0 } }; const copy = new Game3D({}, () => .5); assert.ok(copy.restore(JSON.parse(JSON.stringify(g.snapshot())))); assert.ok(Number.isNaN(copy.history[0].miss));
});
test('Crates lie beside the line of fire within reach of both, and a jump onto the roof collects them', () => {
  let crates = 0, hopped = 0, reached = 0;
  for (let n = 0; n < 24; n++) {
    const g = new Game3D({ seed: 'Kiste' + n }, () => .5), [A, B] = g.gorillas, length = Math.hypot(B.x - A.x, B.z - A.z); g.survey = () => {};
    for (const p of g.props.filter(o => o.type === 'crate')) {
      crates++; const off = Math.abs((p.x - A.x) * (B.z - A.z) - (p.z - A.z) * (B.x - A.x)) / length; assert.ok(off >= 34 && off <= 190); assert.ok(['heavy', 'split', 'bouncer'].includes(p.contents) && p.count >= 1); assert.equal(g.supportHeight(p), p.y);
      for (const player of [0, 1]) {
        g.turn = player; const hop = g.jumpTargets(player).find(t => t.building === p.building);
        if (hop) { hopped++; const copy = g.sketch(); copy.turn = player; copy.jumps = [1, 1]; const { [p.contents]: before } = copy.ammo[player]; assert.ok(copy.jump(hop.building)); end(copy); const e = copy.events.find(o => o.type === 'crate'); assert.ok(e?.jumped && e.banana === p.contents && e.count === p.count && e.player === player); assert.equal(copy.ammo[player][p.contents], before + p.count); assert.equal(copy.props.find(o => o.id === p.id).alive, false); }
        if (hop || [50, 64, 74, 38].some(angle => { const s = g.solve(player, angle, { to: { x: p.x, y: p.y + 4, z: p.z } }), h = s && g.simulate(angle, Math.round(s.power), Math.round(s.direction), 'normal', player); return h && Math.hypot(h.x - p.x, h.y - p.y - 4, h.z - p.z) <= 14; })) reached++;
      }
    }
  }
  assert.ok(crates >= 36, `${crates}`); assert.ok(reached / crates / 2 > .95, `${reached}/${2 * crates}`); assert.ok(hopped >= 1, `${hopped}`);
});
test('Houses have five forms made of real cells, and a banana flies through the window of a twin tower', () => {
  const forms = {}, cells = b => b.nx * b.ny * b.nz; let windows = 0;
  for (let n = 0; n < 16; n++) { const g = new Game3D({ seed: 'Form' + n }, () => .5); for (const b of g.buildings) {
    if (!b.form) { assert.ok(b.ny < 9 || b.portal || b.landmark || Math.min(b.nx, b.nz) < 5 || b.player !== undefined); continue; } forms[b.form] = (forms[b.form] || 0) + 1; assert.equal(new Set(b.removed0).size, b.removed0.length); if (b.form !== 'slab') assert.ok(b.removed0.length > 0 && b.removed0.length < cells(b) * .8);
    if (b.form !== 'twin' || windows > 3) continue; const y = (b.ny - 5) * 8 + 4, z = b.z + ((b.nz >> 1) + .5) * 8; let free = true; for (let x = b.x + 2; x < b.x + b.width; x += 4) if (g.terrainAt(x, y, z)) free = false; assert.ok(free); assert.ok(g.terrainAt(b.x + 4, y, b.z + 4)); windows++;
  } }
  assert.deepEqual(Object.keys(forms).sort(), ['chimney', 'crown', 'slab', 'stepped', 'twin']); assert.ok(windows > 0); assert.ok(Object.values(forms).every(k => k >= 5), JSON.stringify(forms));
});
test('Round after round a prepared collapse threatens both or nobody, more often than now and then', () => {
  let both = 0, all = 0;
  for (let n = 0; n < 9; n++) { const g = new Game3D({ seed: 'Riss' + n, target: 9 }, () => .5); for (let r = 0; r < 4; r++) { if (r) { g.winner = r % 2; g.phase = 'roundOver'; g.continue(); if (r === 2) { const list = g.homeChoices(); g.chooseHome(list.at(-1).building); } } const ways = [0, 1].map(p => Boolean(g.demolition(p))); assert.equal(ways[0], ways[1], `Riss${n} ${r}`); all++; if (ways[0]) both++; } }
  assert.ok(both / all > .2, `${both}/${all}`);
});
test('Later rounds have a real task again, and the offered roofs tell honestly what they are', () => {
  let busy = 0, all = 0, mixed = 0, lists = 0; const kinds = new Set();
  for (let n = 0; n < 8; n++) { const g = new Game3D({ seed: 'Dachwahl' + n, target: 9 }, () => .5); for (let r = 0; r < 3; r++) {
    g.winner = r % 2; g.phase = 'roundOver'; g.continue(); all++; if ([0, 1].some(p => g.scenario[p].id !== 'open') || g.demolition(0)) busy++;
    const player = g.homeChooser, list = g.homeChoices(); lists++; if (new Set(list.map(o => o.kind)).size > 1) mixed++;
    for (const o of list) {
      kinds.add(o.kind); assert.ok(['cover', 'open', 'risk', 'crate'].includes(o.kind)); assert.equal(o.risk, o.kind === 'risk'); if (o.kind === 'cover') assert.ok(o.open.foe[0] > 45 || o.open.foe[1] < 45);
      for (const [from, to] of [o.open.mine, o.open.foe]) assert.ok(to - from >= 10 && from >= 15 && to <= 85, `${from} ${to}`);
    }
    const o = list.at(-1); assert.ok(g.chooseHome(o.building)); assert.equal(Boolean(g.demolition(1 - player)), o.risk, 'the warning holds'); assert.deepEqual([g.openRange(player), g.openRange(1 - player)], [o.open.mine, o.open.foe]);
    for (const p of [0, 1]) { const [from, to] = g.openRange(p); for (const a of [from, to]) { const s = g.solve(p, a), h = g.simulate(a, s.power, s.direction, 'normal', p, true); assert.ok(h.type === 'gorilla' && h.player === 1 - p); } }
  } }
  assert.ok(busy / all > .65, `${busy}/${all}`); assert.ok(mixed / lists > .7, `${mixed}/${lists}`); assert.ok(kinds.size >= 3);
});
test('In a shootout a banana that leaves the field has no distance: any impact beats it, two are equal', () => {
  const duel = throws => { const g = new Game3D({ seed: 'TEST1', target: 3 }, () => .5); g.turns = [1, 1]; g.turn = 1; g.callShootout(1, 1); const wind = [g.wind, g.windZ]; for (const t of throws) { assert.ok(g.fire(...t)); end(g); } return { g, wind }; };
  const { g, wind } = duel([[45, 360, 0], [45, 360, 0]]); assert.deepEqual([g.shootout.round, g.winner, g.phase], [2, null, 'aiming']); assert.ok(g.shootout.throws.every(t => t.out && !t.hit)); assert.ok(Math.hypot(g.wind - wind[0], g.windZ - wind[1]) >= 7, 'the wind turns before it goes on');
  assert.equal(duel([[45, 360, 0], [45, 30, 0]]).g.winner, 0); assert.equal(duel([[45, 30, 0], [45, 360, 0]]).g.winner, 1);
  const last = duel(Array(6).fill([45, 360, 0])).g; assert.equal(last.draw, true); const start = new Game3D({ seed: 'TEST1' }, () => .5), before = [start.wind, start.windZ]; start.callShootout(1, 1); assert.ok(Math.hypot(start.wind - before[0], start.windZ - before[1]) >= 7, 'and before it begins'); const again = new Game3D({ seed: 'TEST1' }, () => .5); again.callShootout(1, 1); assert.deepEqual([again.wind, again.windZ], [start.wind, start.windZ], 'the same for everybody who replays the match');
});
test('A round of more than 400 throws still loads and keeps its latest throw', () => {
  const g = new Game3D({ seed: 'O7' }, () => .4), e = g.chronicle.at(-1); assert.ok(g.fire(90, 200, 90)); end(g); assert.equal(e.throws.length, 1);
  while (e.throws.length < 400) e.throws.push(structuredClone(e.throws[0])); if (g.phase !== 'aiming') return assert.fail(g.phase);
  g.fire(88, 190, 80); end(g); assert.equal(e.throws.length, 400); assert.notDeepEqual(e.throws.at(-1).path, e.throws[0].path); reload(g);
  g.moves = Array.from({ length: 5000 }, () => ({ ...g.moves[0] })); g.fire(88, 190, 80); end(g); assert.equal(g.moves, null); reload(g);
});
test('The film shows a running round at the hour the player has chosen, a decided one keeps its own', () => {
  const g = new Game3D({ seed: 'ASC51' }, () => .4); g.setDayHour(23); assert.equal(g.chronicle.at(-1).hour, 23); g.chronicle.at(-1).winner = 0; g.setDayHour(9); assert.equal(g.chronicle.at(-1).hour, 23);
});
test('The advice follows an exchange of supplies, and a city hit five thousand times still loads', () => {
  const g = new Game3D({ seed: 'REV0', target: 9 }, () => .4); for (const t of [[45, 360, 90, 'heavy'], [45, 360, 90], [45, 1]]) { assert.ok(g.fire(...t)); g.finish(); }
  assert.ok(g.continue()); assert.ok(g.choose('jump', 0)); assert.deepEqual(g.scenario[0].tip, g.advise(0));
  while (g.craters.length < 5000) g.craters.push({ ...g.craters[0] }); g.destroy(0, 5, 0, 9); assert.equal(g.craters.length, 5000); assert.equal(g.craters.at(-1).radius, 9); reload(g);
});
test('A replay can be watched move by move', () => {
  const seen = []; Game3D.replay(match.options.seed ? match.options : { ...match.options, seed: match.seed }, match.moves.slice(0, 5), (g, m) => seen.push([m.k, g.phase])); assert.equal(seen.length, 5); assert.ok(seen.every(([, phase]) => ['aiming', 'roundOver', 'matchOver'].includes(phase)));
});
