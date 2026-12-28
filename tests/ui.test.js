const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const report = require('../game.js');
const { Sound, CITY } = require('../sound.js');
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

test('Miss report names distance and side from the thrower\'s point of view', () => {
  const at = (along, across, type = 'ground') => ({ along, across, impact: { type } });
  assert.equal(report.missText(at(-38.2, -11.7)), '38 m zu kurz · 12 m links');
  assert.equal(report.missText(at(20, 5)), '20 m zu weit · 5 m rechts');
  assert.equal(report.missText(at(1, -1)), 'haarscharf daneben');
  assert.equal(report.missText({ along: 900, across: 0, impact: null }), '900 m zu weit, aus der Stadt geflogen');
  assert.equal(report.missText(null), '');
  assert.equal(report.missText({ impact: { type: 'ground' } }), '', 'incomplete data stays silent');
  assert.equal(report.shortMiss(at(-38.2, -11.7)), '38 m zu kurz, 12 m links');
  assert.equal(report.shortMiss(null), 'daneben');
  assert.match(report.impactText({ ...at(-200, 0, 'building'), blocked: true }), /im Weg/);
  assert.match(report.impactText(at(5, 0, 'ground')), /Boden/, 'no street is claimed without knowing');
  assert.doesNotMatch(report.impactText(at(5, 0, 'ground')), /Fassade/);
});
test('Aiming hints point back towards the opponent', () => {
  const right = report.correctionText({ along: 0, across: 50, impact: { type: 'ground' } }, 500);
  assert.match(right, /6° nach links/);
  const short = report.correctionText({ along: -60, across: 0, impact: { type: 'ground' } }, 500);
  assert.match(short, /mehr Stärke/); assert.doesNotMatch(short, /°/);
  assert.equal(report.correctionText({ along: 900, across: 0, impact: null }, 500), '');
});
test('Aiming hints know the obstacle and the banana', () => {
  const blocked = angle => ({ angle, type: 'normal', along: -160, across: 20, impact: { type: 'building' } });
  assert.equal(report.correctionText(blocked(45), 500), 'Turm im Weg: steiler oder abreißen.');
  assert.equal(report.correctionText(blocked(135), 500), 'Turm im Weg: steiler oder abreißen.', 'a mirrored angle is just as flat');
  assert.match(report.correctionText(blocked(75), 500), /seitlich/, 'already steep');
  assert.match(report.correctionText({ ...blocked(70), along: -60 }, 500, { scenario: 'canopy' }), /flacher/);
  assert.match(report.correctionText(blocked(45), 500, { strength: .4 }), /wackelt/);
});
test('Aiming hints use the present wind and the chosen banana', () => {
  // Harbour, throw 45/0/65: 49 m right of the target then, but the gust has turned and now pushes left.
  const entry = { angle: 45, type: 'normal', along: 4, across: 49, impact: { type: 'ground' } };
  assert.match(report.correctionText(entry, 500), /nach links/);
  assert.equal(report.correctionText(entry, 500, { estimate: { along: 2, across: -52 } }), 'Tipp: 6° nach rechts.');
  assert.equal(report.correctionText(entry, 500, { estimate: { along: 3, across: 1 } }), 'Tipp: Jetzt passt derselbe Wurf fast.');
  assert.equal(report.correctionText({ ...entry, across: 0, along: 5 }, 500, { estimate: { along: -70, across: 0 } }), 'Tipp: mehr Stärke.', 'the heavy banana falls short');
  assert.match(report.correctionText({ ...entry, stale: true }, 500), /neu anpeilen/);
});
test('Obstacles are named by whose house it is', () => {
  const at = (kind, along = -480) => ({ angle: 60, type: 'normal', along, across: 0, blocked: true, impact: { type: 'building', building: 1 }, obstacle: { building: 1, kind } });
  assert.equal(report.correctionText({ ...at('own'), portal: true }, 500, { strength: .4 }), 'Dein Vordach ist im Weg: flacher werfen.');
  assert.equal(report.impactText({ ...at('own'), portal: true }), 'Eigenes Vordach getroffen.');
  assert.match(report.correctionText(at('own'), 500), /eigenes Haus.*steiler/);
  assert.match(report.correctionText(at('other', -160), 500, { strength: .4 }), /wackelt/);
  assert.equal(report.missText(at('other', -160)), 'ein Haus stand im Weg', 'the distance to an obstacle is no miss distance');
  assert.equal(report.missText(at('target', -14)), '14 m zu kurz');
  assert.match(report.correctionText(at('target', -14), 500, { overhead: true }), /Dach über dem Ziel/);
  assert.match(report.correctionText(at('target', -14), 500), /mehr Stärke/);
});
test('A bouncing banana is judged by its first contact', () => {
  const entry = { type: 'bouncer', along: -84, across: 2, miss: 84, bounce: { x: 0, y: 0, z: 0, along: -84, across: 2 }, impact: { type: 'ground' } };
  assert.equal(report.missText(entry), 'erster Aufprall 84 m zu kurz');
  assert.equal(report.missNote(entry), 'Erster Aufprall 84 m zu kurz');
  assert.equal(report.shortMiss(entry), 'erster Aufprall 84 m zu kurz');
});
test('A hint says which banana it is calculated for', () => {
  // T36: heavy banana, 8 m left; the estimate for the normal one points further left.
  const entry = { angle: 66, type: 'heavy', along: 20, across: -8, miss: 22, impact: { type: 'building', building: 3 } }, estimate = { along: 64, across: 139 };
  assert.equal(report.correctionText(entry, 494, { estimate, banana: 'normal' }), 'Mit Normal: 14° nach links, weniger Stärke.');
  assert.match(report.correctionText(entry, 494, { estimate: { along: 20, across: -8 }, banana: 'heavy' }), /^Tipp: 1° nach rechts/);
});
test('Hints about a tower end with the tower', () => {
  // B114: after two towers have fallen the engine reports a free line.
  const entry = { angle: 20, type: 'heavy', along: -177, across: 0, miss: 177, impact: { type: 'building', building: 3 } };
  assert.match(report.correctionText(entry, 558, { strength: .4, scenario: 'tower' }), /wackelt/);
  assert.equal(report.correctionText(entry, 558, { strength: .4, scenario: 'open' }), 'Haus im Weg: steiler werfen.');
  assert.doesNotMatch(report.correctionText(entry, 558, { strength: 0, scenario: 'tower' }), /wackelt/, 'a fallen house does not shake');
  assert.equal(report.correctionText(entry, 558, { cleared: true, banana: 'heavy', estimate: { along: -90, across: 30 } }), 'Weg frei: 4° nach links, mehr Stärke.');
  assert.equal(report.correctionText(entry, 558, { cleared: true, banana: 'normal', estimate: { along: 2, across: 1 } }), 'Weg frei. Mit Normal: Jetzt passt derselbe Wurf fast.');
  assert.equal(report.correctionText(entry, 558, { cleared: true }), 'Der Weg ist jetzt frei.');
});
test('"The way is free" is a promise about the advised throw', () => {
  assert.deepEqual(report.advisedThrow({ angle: 60, power: 80, direction: 0 }, 500, { along: 0, across: 0 }), { angle: 60, power: 80, direction: 0 });
  const longer = report.advisedThrow({ angle: 60, power: 80, direction: 0 }, 500, { along: -100, across: 40 }); assert.ok(longer.power > 80 && longer.direction < 0 && Number.isInteger(longer.power));
  assert.equal(report.advisedThrow({ angle: 60, power: 80, direction: 0 }, 500, null), null);
  // BTEST19: the old throw passes the tower by now, the corrected one still meets it. Other cities: never a false promise.
  const { Game3D } = require('../engine3d.js'); let free = 0, stopped = 0, old = 0;
  for (const seed of ['BTEST19', 'W1', 'W2', 'W3', 'W4', 'W5', 'W6', 'W7', 'W8']) {
    const game = new Game3D({ seed }), settle = () => { for (let n = 0; n < 4000 && ['flying', 'impact'].includes(game.phase); n++) game.update(.05); };
    game.fire(45, 62, 0, 'bouncer'); settle(); if (game.phase !== 'aiming') continue;
    game.fire(55, 68, -1, 'split'); settle(); const entry = game.history[0]; if (game.phase !== 'aiming' || game.lastChance || game.turn !== 0) continue;
    for (const angle of [30, 45, 60]) {
      const tried = { ...entry, angle }, way = report.wayAhead(game, 0, tried, 'normal', game.correction(0, 'normal')), exact = game.solve(0, angle), end = exact && game.simulate(angle, exact.power, exact.direction, 'normal', 0);
      if (way.free) { free++; assert.ok(!end || end.type === 'gorilla' && end.player === 1, `${seed} ${angle}`); } else { stopped++; if (game.simulate(angle, entry.power, entry.direction, 'normal', 0).type === 'ground') old++; }
    }
  }
  assert.ok(free && stopped && old, `both answers occur, also where only the old throw gets through: ${[free, stopped, old]}`);
});
test('Tasks and the city of the day: stars, progress and records survive bad storage', () => {
  assert.equal(report.starText(2), '★★☆'); const ids = ['a', 'b', 'c'];
  assert.deepEqual(report.cleanProgress({ a: 3, b: 9, c: 0, gone: 2 }, ids), { a: 3, b: 3 }); assert.deepEqual(report.cleanProgress(null, ids), {}); assert.deepEqual(report.cleanProgress('x', ids), {});
  assert.equal(report.progressText({ a: 3, b: 1 }, 12), '2 von 12 · 4 ★');
  assert.equal(report.dailyBest({ code: '2026-12-26', best: 3 }, '2026-12-26'), 3); assert.equal(report.dailyBest({ code: '2026-12-25', best: 1 }, '2026-12-26'), null); assert.equal(report.dailyBest({}, 'x'), null);
  const today = { code: '2026-12-26', best: 3 }; assert.deepEqual(report.dailyRecord(today, '2026-12-26', 2), { code: '2026-12-26', best: 2 }); assert.equal(report.dailyRecord(today, '2026-12-26', 3), null);
  assert.equal(report.dailyRecord(today, '2026-12-25', 1), null, 'An old tab leaves the record of today alone'); assert.deepEqual(report.dailyRecord(today, '2026-12-27', 5), { code: '2026-12-27', best: 5 }); assert.deepEqual(report.dailyRecord({}, 'x', 5), { code: 'x', best: 5 });
  assert.equal(report.throwCount(1), '1 Wurf'); assert.equal(report.throwCount(4), '4 Würfe');
  const missions = require('../missions3d.js'); assert.equal(missions.list.length, 24); assert.equal(new Set(missions.list.map(m => m.id)).size, 24);
  for (const m of missions.list) assert.ok(m.title && m.goal.length <= 80 && m.hint.length <= 90 && m.limit > 0, m.id);
});
test('The last miss is drawn as a sight: up is too far, right is right, blocked throws have none', () => {
  const at = (along, across, more) => report.sightDot({ along, across, impact: { type: 'ground' }, ...more });
  const far = at(40, 0), short = at(-40, 0), right = at(0, 40), wide = at(0, 900);
  assert.ok(far.y < 0 && !far.x && short.y > 0 && right.x > 0 && !right.y); assert.equal(wide.x, 1, 'stays inside'); assert.ok(right.x > at(0, 10).x && at(0, 10).x > .2, 'small misses can be told apart');
  assert.deepEqual(at(0, 0), { x: 0, y: 0 }); assert.equal(at(-300, 0, { impact: { type: 'building' }, obstacle: { kind: 'other' } }), null); assert.equal(at(5, 5, { stale: true }), null); assert.equal(report.sightDot(undefined), null);
});
test('A roof over the target is no short throw and no close call, and every obstacle comes with a way out', () => {
  // TEST8: 40/+1/72 ends on the roof above the target, 32 m short on the map and 80 m too high.
  const entry = { along: -32, across: 4, miss: 32, angle: 40, type: 'normal', portal: 'target', need: 'lower', obstacle: { kind: 'target', building: 3 }, impact: { type: 'building', y: 207 } };
  assert.equal(report.shortMiss(entry), 'Vordach über dem Ziel getroffen'); assert.ok(!/kurz/.test(report.missNote(entry))); assert.ok(Number.isNaN(report.missDistance(entry))); assert.equal(report.sightDot(entry), null); assert.equal(report.worthReplay([], { ...entry, miss: 4 }), false); assert.equal(report.closeCall({ ...entry, miss: 4 }), '');
  assert.match(report.correctionText(entry, 560, { plain: true }), /flacher werfen oder Flummi/); assert.match(report.correctionText({ ...entry, need: 'higher' }, 560, { plain: true }), /steiler/);
  const own = { ...entry, portal: 'own', need: 'lower', along: -500, obstacle: { kind: 'own' } }, tower = { ...entry, portal: null, along: -200, obstacle: { kind: 'other' } };
  assert.match(report.correctionText(own, 560, { plain: true }), /flacher/); assert.match(report.correctionText(tower, 560, { plain: true }), /steiler oder abreißen/);
  assert.equal(report.correctionText({ ...entry, portal: null, obstacle: null, impact: { type: 'ground' } }, 560, { plain: true }), '', 'degrees belong to the aid');
});
test('Sudden death, crates and bananas explain themselves in a few words', () => {
  const shootout = { round: 1, first: 1, throws: [{ player: 1, hit: false, miss: 8.24 }, { player: 0, hit: false, miss: 23.4 }] };
  assert.equal(report.shootoutText(shootout, ['A', 'B']), 'B: 8,2 m daneben · A: 23 m daneben'); assert.equal(report.shootoutText({ throws: [{ player: 0, hit: true, miss: 0 }] }, ['A', 'B']), 'A: Treffer'); assert.equal(report.shootoutText(null, []), '');
  assert.equal(report.eventNote({ type: 'shootout' }).grand, true); assert.match(report.finisherText({ reason: 'shootout' }, 'B'), /Stechen/);
  assert.match(report.crateText([{ type: 'crate', alive: true, contents: 'split' }, { type: 'crate', alive: true, contents: 'split' }, { type: 'crate', alive: false, contents: 'heavy' }, { type: 'crane' }]), /^2× Split\./); assert.equal(report.crateText([{ type: 'crate', alive: true }]), ''); assert.equal(report.crateText(), '');
  for (const type of ['heavy', 'split', 'bouncer']) assert.ok(report.BANANA_INFO[type].length <= 75);
});
test('A duel by link accepts only well-formed data and harmless names', () => {
  const data = 'A1_-'.repeat(20), url = report.duelUrl('https://example.org/spiel/?a=1#alt', data);
  assert.equal(url, `https://example.org/spiel/?a=1#duell=${data}`); assert.equal(report.readDuel(url), data); assert.equal(report.readDuel(`#duell=${data}`), data); assert.equal(report.readDuel(` ${data} `), data);
  for (const bad of ['', null, undefined, 42, '#duell=', '#duell=<img src=x>', `#duell=${data}%22`, `#duell=${data}&x=1`, `#andere=${data}`, `#duell=${'A'.repeat(6001)}`, 'x'.repeat(9000), 'https://example.org/', 'javascript:alert(1)']) assert.equal(report.readDuel(bad), null, String(bad).slice(0, 30));
  assert.equal(report.cleanName('  Anna \n\u202Egro\u0000ß\u200B ', 'X'), 'Anna groß'); assert.equal(report.cleanName('🦍'.repeat(40), 'X'), '🦍'.repeat(18)); for (const empty of ['', ' \u200B ', null, {}, 5]) assert.equal(report.cleanName(empty, 'X'), 'X'); assert.equal(report.cleanName('<b>Bob</b>', 'X'), '<b>Bob</b>', 'shown as text, never as markup');
  const fair = { names: ['A', 'B'], target: 2, gravity: 9.8, seed: 'K7QF2M', cpu: null }; assert.equal(report.fairDuel(fair), true);
  for (const change of [{ names: ['A'] }, { names: 'AB' }, { names: ['A', {}] }, { target: 0 }, { target: 1e9 }, { target: 1.5 }, { gravity: NaN }, { gravity: 0 }, { seed: '<x>' }, { seed: {} }, { cpu: 'hard' }]) assert.equal(report.fairDuel({ ...fair, ...change }), false, JSON.stringify(change));
  assert.equal(report.fairDuel(null), false);
});
test('In a duel by link the match waits for the right person', () => {
  assert.equal(report.duelActor({ phase: 'aiming', turn: 1, homeChooser: null }, 0), 1); assert.equal(report.duelActor({ phase: 'aiming', turn: 1, homeChooser: 0 }, 0), 0, 'the roof first'); assert.equal(report.duelActor({ phase: 'aiming', turn: 0, homeChooser: 1 }, 0), 0);
  assert.equal(report.duelActor({ phase: 'roundOver', winner: 0 }, 0), 1, 'the loser goes on'); assert.equal(report.duelActor({ phase: 'roundOver', winner: 1 }, 0), 0); assert.equal(report.duelActor({ phase: 'roundOver', winner: null }, 1), 1); assert.equal(report.duelActor({ phase: 'matchOver', winner: 0 }, 0), null); assert.equal(report.duelActor({ phase: 'flying', turn: 0 }, 0), 0);
});
test('The day of a match is told in hours and roofs', () => {
  assert.equal(report.clock(9.5), '09:30'); assert.equal(report.clock(22.999), '23:00'); assert.equal(report.clock(26), '02:00'); assert.equal(report.clock(23.9999), '00:00');
  assert.equal(report.homeText({ distance: 611.6, height: 96.2, band: [45, 70] }), '612 m entfernt · frei für dich 45–70°'); assert.equal(report.homeText({ distance: 500, y: 80 }), '500 m entfernt');
  const roof = { distance: 500, kind: 'risk', band: [0, 0], open: { mine: [40, 65], foe: [50, 70] }, risk: true };
  assert.equal(report.homeText(roof), '500 m entfernt · frei für dich 40–65° · für Gegner 50–70° · Nachbarhaus kann darauf fallen');
  assert.equal(report.roofTitle(roof, 1, 3), 'Riskant · Dach 2 von 3'); assert.equal(report.roofTitle({ kind: 'x' }, 0, 2), 'Dach 1 von 2');
  assert.equal(report.homeText({ distance: 500, open: { mine: null, foe: 'x' } }), '500 m entfernt');
});
test('Slow motion is kept for hits, falling houses and very close calls', () => {
  const plain = [{ type: 'throw' }, { type: 'explosion' }], miss = { along: 46, across: 0, miss: 46, impact: { type: 'ground' } };
  assert.equal(report.worthReplay(plain, miss), false); assert.equal(report.worthReplay(plain, { ...miss, miss: 15 }), true); assert.equal(report.worthReplay(plain, { ...miss, impact: { type: 'gorilla' } }), true);
  assert.equal(report.worthReplay([...plain, { type: 'topple' }], miss), true); assert.equal(report.worthReplay([{ type: 'topple' }, ...plain], miss), false, 'the fall of an earlier throw'); assert.equal(report.worthReplay(plain, undefined), false);
  assert.equal(report.closeCall({ ...miss, miss: 12, along: 12 }), 'KNAPP!'); assert.equal(report.closeCall(miss), '');
});
test('A failed last banana still counts as a near miss', () => {
  // PARK77, ten throws: the last one of player 2 passes 101 m away and ends the round.
  const { Game3D } = require('../engine3d.js'), game = new Game3D({ seed: 'PARK77' }), stats = report.emptyStats(), best = [null, null]; let answered = 0;
  game.founding = true; // calm heights keep these ten throws as they were
  for (const [angle, power, direction] of [[62, 80, 0], [62, 80, 0], [68, 84, 0], [68, 84, 0], [68, 68, -10], [68, 104, 24], [68, 70, -13], [68, 113, 7], [68, 68, -14], [68, 105, 20]]) {
    if (game.phase !== 'aiming') break;
    const player = game.turn, last = Boolean(game.lastChance); game.fire(angle, power, direction);
    for (let n = 0; n < 4000 && ['flying', 'impact'].includes(game.phase); n++) game.update(.05);
    report.recordThrow(stats, player, { round: 1, miss: report.missDistance(game.history[player]) });
    const miss = report.missDistance(game.history[player]); if (Number.isFinite(miss)) best[player] = Math.min(best[player] ?? Infinity, miss);
    assert.equal(stats.players[player].best, best[player], 'every free throw counts, also the one that ends a round');
    if (last) { answered++; assert.equal(miss, game.history[player].miss); assert.ok(miss > 90 && miss < 110, `${miss}`); assert.notEqual(game.phase, 'aiming'); }
  }
  assert.equal(answered, 1, 'the last banana was thrown and missed');
  assert.doesNotMatch(read('game.js'), /miss: decided/);
});
test('A landing is named by its ground and an object by its kind', () => {
  const place = (type, extra) => report.placeText({ type, ...extra });
  assert.equal(place('ground', { ground: 'grass' }), 'Im Grünen gelandet.'); assert.equal(place('ground', { ground: 'street' }), 'Auf der Straße eingeschlagen.');
  assert.match(place('ground', { ground: 'plaza' }), /Platz/); assert.match(place('ground', { ground: 'rubble' }), /Trümmern/); assert.match(place('ground', { ground: 'later' }), /Boden/);
  assert.equal(place('prop', { hit: 'roofprop' }), 'Dachaufbau getroffen.'); assert.equal(place('prop', { propType: 'crane', hit: 'crane' }), 'Kran getroffen.');
  assert.equal(place('building', { hit: 'canopy' }), 'Vordach getroffen.'); assert.equal(report.placeText({ type: 'building', hit: 'house' }, true), 'Das Haus des Gegners getroffen.');
  assert.equal(report.placeText(null), '');
});
test('Without the aid the changed wind is told in metres, never as a correction', () => {
  assert.equal(report.shiftText({ along: 3, across: -21 }), 'Wind jetzt: ~20 m weiter nach links.');
  assert.equal(report.shiftText({ along: -14, across: 9 }), 'Wind jetzt: ~10 m weiter nach rechts, ~15 m kürzer.');
  assert.equal(report.shiftText({ along: 3, across: -21 }, true), 'Höhenwind jetzt: ~20 m weiter nach links.');
  assert.deepEqual([{ along: 12, across: -31 }, { along: -22, across: 3 }, { along: 1, across: 1 }, null].map(report.highText), ['Höhenwind ~30 m links', 'Höhenwind ~20 m kürzer', '', '']);
  for (const none of [null, undefined, { along: 7, across: -7 }, { along: NaN, across: NaN }]) assert.equal(report.shiftText(none), '');
});
test('The computer keeps nobody waiting', () => {
  const total = (...args) => report.cpuPace(...args).reduce((a, b) => a + b);
  for (const level of ['medium', 'hard']) assert.ok(total(level, false, false) <= 1.2); assert.ok(total('easy', false, false) <= 2); assert.ok(total('hard', true, false) < total('hard', false, false));
  assert.equal(report.cpuPace('hard', false, true)[1], 0, 'no turning dials with reduced motion');
});
test('A deciding throw is never called a miss, and a falling house postpones the verdict', () => {
  const entry = { along: 70, across: 0, miss: 70, impact: { type: 'building' }, finished: 'demolition' };
  assert.equal(report.missText(entry), ''); assert.equal(report.missNote(entry), ''); assert.ok(Number.isNaN(report.missDistance(entry)));
  assert.equal(report.unsettled([{ type: 'topple' }, { type: 'throw' }, { type: 'explosion' }]), false, 'the fall of an earlier throw');
  assert.equal(report.unsettled([{ type: 'throw' }, { type: 'explosion' }, { type: 'topple' }]), true);
  // T-cities: the banana passes by, the tower it hits comes down on the opponent. The engine names such a throw.
  const { Game3D } = require('../engine3d.js'); let felled = 0;
  for (let n = 1; n < 40 && felled < 2; n++) {
    const game = new Game3D({ seed: `T${n}` }), plan = game.demolition(0); if (!plan) continue;
    const shot = game.solve(0, plan.angle, { to: plan.to }); game.fire(plan.angle, Math.round(shot.power / game.powerStep) * game.powerStep, Math.round(shot.direction)); let hidden = true;
    for (let k = 0; k < 4000 && ['flying', 'impact'].includes(game.phase); k++) { game.update(.05); if (game.phase === 'impact') hidden &&= report.unsettled(game.events) || game.decided; }
    if (game.history[0].finished !== 'demolition') continue;
    felled++; assert.equal(hidden, true); assert.equal(report.missText(game.history[0]), ''); assert.ok(report.worthReplay(game.events, game.history[0]));
  }
  assert.ok(felled, 'a falling house still wins');
});
test('Only throws that came down freely count as near misses', () => {
  const entry = { along: -30, across: 10, miss: 31.6, impact: { type: 'ground' } };
  assert.equal(report.missDistance(entry), 31.6);
  for (const other of [{ impact: null }, { impact: { type: 'gorilla' } }, { blocked: true }, { obstacle: { kind: 'own' }, along: -537 }]) assert.ok(Number.isNaN(report.missDistance({ ...entry, ...other })));
  // T23: stuck on the own roof, 537 m from the target.
  const { Game3D } = require('../engine3d.js'), game = new Game3D({ seed: 'T23' });
  game.fire(62, 71, -25); for (let n = 0; n < 4000 && ['flying', 'impact'].includes(game.phase); n++) game.update(.05);
  assert.ok(Number.isNaN(report.missDistance(game.history[0]))); assert.equal(report.throwFacts(game.events).topples, game.stats[0].collapses, 'announced and counted collapses agree');
});
test('Advice names the direction as the field shows it', () => {
  const entry = { along: 0, across: -52, impact: { type: 'ground' }, direction: -2 };
  assert.equal(report.correctionText(entry, 500), 'Tipp: Richtung auf +4°.');
  assert.equal(report.correctionText({ ...entry, across: 52, direction: 1.5 }, 500), 'Tipp: Richtung auf −4,5°.');
  assert.equal(report.shootoutThrow({ hit: false, miss: 900, impact: null }), 'an der Stadt vorbei');
});

test('A first throw in a crosswind gets advice instead of "straight ahead"', () => {
  assert.equal(report.windAdvice(-36, 520, true), 'Wind ~35 m nach links: Richtung auf +4°.');
  assert.equal(report.windAdvice(36, 520, false), 'Wind trägt nach rechts.', 'degrees belong to the aiming aid');
  for (const calm of [0, 8, -14, NaN, undefined]) assert.equal(report.windAdvice(calm, 520, true), '');
});
test('Short texts: tasks for phones, recommended means, falling houses', () => {
  const { Game3D } = require('../engine3d.js'), task = report.shortTask({ name: 'Haus vor der Nase', hint: 'Direkt vor dir steht ein höheres Haus. Sehr steil hinaus oder abreißen, aber Vorsicht: Es kippt zur getroffenen Seite.' });
  assert.equal(task, 'Haus vor der Nase: Sehr steil hinaus oder abreißen.'); assert.equal(report.shortTask(null), '');
  assert.equal(report.shortTask({ id: 'canopy', own: true, target: true, name: 'Zwei Dächer', hint: 'Ihr steht beide unter einem Dach: flach hinaus und flach hinein. Steile Würfe treffen die Platten.' }), 'Zwei Dächer: Flach hinaus und flach hinein.');
  for (let i = 0; i < 12; i++) { const game = new Game3D({ seed: `K${i}` }); for (const p of [0, 1]) assert.ok(report.shortTask(game.scenario[p]).length < 90, report.shortTask(game.scenario[p])); }
  assert.equal(report.tipText({ banana: 'bouncer' }), 'Lohnt sich hier: Flummi.'); assert.match(report.tipText({ jump: true }), /springen/); assert.equal(report.tipText(null), '');
  const names = ['Ada', 'Ben'];
  assert.equal(report.fallText({ dangerTo: [1], falls: true }, 0, names), 'Das rissige Haus kippt auf Ben!');
  assert.equal(report.fallText({ dangerTo: [0, 1], falls: false }, 0, names), 'Achtung: Das rissige Haus würde auf dich kippen.');
  assert.equal(report.fallText({ dangerTo: [], falls: false }, 0, names), ''); assert.equal(report.fallText(null, 0, names), '');
  assert.ok(report.eventNote({ type: 'double' }).grand); assert.ok(CITY.double);
});
test('Roofs in reach are listed from left to right and described for the jumper', () => {
  const from = { x: 0, y: 80, z: 0 }, foe = { x: 500, y: 80, z: 0 };
  const targets = [{ x: 0, y: 96, z: 90 }, { x: 100, y: 80, z: 0 }, { x: 10, y: 72, z: -94 }], ordered = report.orderJumps(targets, from, foe);
  assert.deepEqual(ordered.map(t => t.z), [-94, 0, 90]); assert.equal(targets[0].z, 90, 'the engine list stays untouched');
  assert.equal(report.jumpText(ordered[0], from, foe), '95 m nach links · 1 Etage tiefer');
  assert.equal(report.jumpText(ordered[1], from, foe), '100 m auf den Gegner zu · gleiche Höhe');
  assert.equal(report.jumpText(ordered[2], from, foe), '90 m nach rechts · 2 Etagen höher');
  assert.match(report.jumpText({ x: -90, y: 80, z: 0 }, from, foe), /vom Gegner weg/);
});
test('Messages keep their home place and step aside for whatever is there', () => {
  const phone = { width: 374, height: 420 }, note = { width: 190, height: 40 }, home = { x: 187, y: 14 };
  const free = report.placeNote(note, phone, [], home); assert.deepEqual([free.x, free.y], [92, 14]);
  const taken = [[8, 8, 150, 90], [190, 46, 360, 160], [244, 298, 360, 406], [160, 200, 200, 260], [8, 370, 200, 412]];
  const place = report.placeNote(note, phone, taken, home), box = [place.x, place.y, place.x + note.width, place.y + note.height];
  assert.equal(place.covered, 0); for (const other of taken) assert.equal(report.overlapArea(box, other), 0);
  assert.ok(box[0] >= 0 && box[1] >= 0 && box[2] <= phone.width && box[3] <= phone.height);
  assert.ok(report.placeNote({ width: 500, height: 500 }, phone, taken, home), 'an oversized note still gets a place');
});
test('Last banana, draw and collapses follow the engine\'s own judgement', () => {
  assert.equal(report.eventNote({ type: 'lastchance', player: 1 }).text, 'LETZTE BANANE!'); assert.ok(report.eventNote({ type: 'draw' }).grand);
  assert.equal(report.eventNote({ type: 'collapse', count: 90, big: false }), null); assert.equal(report.eventNote({ type: 'collapse', count: 8, big: true }).text, 'EINSTURZ!');
});
test('Only the winner\'s throw is called the winning one', () => {
  const history = [{ angle: 25 }, null];
  assert.deepEqual(report.decidingThrow({ reason: 'crushed', kind: 'own' }, 1, history), { label: 'Letzter Wurf', shot: history[0] });
  assert.deepEqual(report.decidingThrow({ reason: 'self' }, 1, history).label, 'Letzter Wurf');
  const both = [{ angle: 40 }, { angle: 50 }];
  assert.deepEqual(report.decidingThrow({ reason: 'hit', kind: 'hit' }, 0, both), { label: 'Siegwurf', shot: both[0] }, 'also after a failed last banana');
  assert.match(report.finisherText({ reason: 'crushed', kind: 'own' }, 'Ben'), /Ben hat sich mit dem eigenen Wurf begraben/);
  assert.match(report.finisherText({ reason: 'crushed', kind: 'demolition' }, 'Ben'), /Turm hat Ben/);
});
test('A close call never adds a second, contradicting distance', () => {
  const entry = { along: 15, across: 39, miss: 42, impact: { type: 'ground' } };
  assert.equal(report.missNote(entry), '15 m zu weit · 39 m rechts');
  assert.equal(report.missNote({ ...entry, across: 4, miss: 15.5 }), 'Knapp! 15 m zu weit · 4 m rechts');
  assert.equal(report.missNote(null), '');
  assert.equal(report.eventNote({ type: 'nearmiss', distance: 17 }), null);
});
test('Half steps are kept and written with a decimal comma', () => {
  assert.equal(report.half(45.3), 45.5); assert.equal(report.half(45), 45); assert.equal(report.half(-7.5), -7.5);
  assert.equal(report.shotLabel({ angle: 60.5, direction: 13, power: 68 }), '60,5° / +13° / 68');
  assert.equal(report.shotLabel({ angle: 60, direction: -2.5, power: 68 }), '60° / -2,5° / 68');
  assert.equal(report.shotLabel({ angle: 60, direction: -0, power: 68 }), '60° / 0° / 68');
});
test('City codes are forgiving and different from day to day', () => {
  assert.equal(report.dailyCode(new Date(2026, 11, 26, 23, 59)), '2026-12-26');
  assert.equal(report.dailyCode(new Date(2027, 0, 5)), '2027-01-05');
  assert.equal(report.cleanCode(' k7qf2m '), 'K7QF2M');
  assert.equal(report.cleanCode('<b>ab c!</b>0123456789'), 'BABCB0123456789');
  const { Game3D } = require('../engine3d.js');
  const city = seed => JSON.stringify(new Game3D({ seed }).snapshot().buildings);
  assert.equal(city('2026-12-26'), city('2026-12-26')); assert.notEqual(city('2026-12-26'), city('2026-12-27'));
  const shared = new Game3D().seed; assert.equal(report.cleanCode(shared), shared, 'every shown code can be typed in');
});
test('Wind is described along the throw and drawn relative to the camera', () => {
  const west = { x: 0, z: 0 }, east = { x: 500, z: 0 };
  assert.equal(report.windText(report.windParts(7, 4, west, east)), 'Rückenwind 7 · nach rechts 4');
  assert.equal(report.windText(report.windParts(7, 4, east, west)), 'Gegenwind 7 · nach links 4');
  assert.equal(report.windText(report.windParts(0, 0, west, east)), 'windstill');
  // A camera behind a thrower facing east sees a tailwind pointing up and south to the right.
  const yaw = Math.atan2(west.x - east.x, west.z - east.z);
  assert.equal(Math.abs(report.windRotation(9, 0, yaw)), 0);
  assert.equal(report.windRotation(0, 9, yaw), 90);
  assert.equal(Math.abs(report.windRotation(-9, 0, yaw)), 180);
});
test('Match statistics combine the engine totals with the closest miss', () => {
  const stats = report.emptyStats();
  report.recordThrow(stats, 0, { round: 1, miss: 40 }); report.recordThrow(stats, 1, { round: 1, miss: 12 });
  report.recordThrow(stats, 0, { round: 1, miss: 55 }); report.recordThrow(stats, 0, { round: 2, miss: NaN });
  assert.deepEqual(stats.players.map(p => p.best), [40, 12]);
  const totals = [{ throws: 3, floors: 5.5, collapses: 3, biggest: 7, farthest: 519 }, { throws: 1, floors: 21.4, collapses: 0, biggest: 0, farthest: 0 }];
  assert.deepEqual(report.statRows(totals, stats, true), [['Würfe', '3', '1'], ['Knappster Fehlwurf', '40 m', '12 m'], ['Zerlegte Etagen', '5,5', '21'], ['Einstürze', '3', '0'], ['Größter Einsturz', '7 Et.', '–'], ['Weitester Treffer', '519 m', '–']]);
  assert.equal(report.statRows(totals, stats).length, 4, 'the round card stays short');
  assert.equal(report.validStats(JSON.parse(JSON.stringify(stats))), true);
  for (const broken of [null, {}, { round: 1, awards: [], players: [{}] }]) assert.equal(report.validStats(broken), false);
});
test('Awards honour the way a round was won and add up over the match', () => {
  const hit = { self: false, reason: 'hit', throws: 3, distance: 500 };
  assert.deepEqual(report.roundAwards(hit), []);
  assert.deepEqual(report.roundAwards({ ...hit, throws: 1 }), ['sniper']);
  assert.deepEqual(report.roundAwards({ ...hit, bounced: true }), ['corner']);
  assert.deepEqual(report.roundAwards({ ...hit, reason: 'crushed', topples: 1 }), ['wrecker']);
  assert.deepEqual(report.roundAwards({ ...hit, reason: 'gas', gas: 3 }), ['chain']);
  assert.deepEqual(report.roundAwards({ ...hit, self: true, throws: 1 }), []);
  assert.equal(report.roundAwards({ ...hit, throws: 1, distance: 700, charged: true, bounced: true, gas: 2 }).length, 2);
  const stats = report.emptyStats();
  report.grantAwards(stats, 1, ['sniper']); report.grantAwards(stats, 1, ['sniper', 'sun']);
  assert.deepEqual(stats.players[1].awards, { sniper: 2, sun: 1 });
  assert.equal(report.validStats(JSON.parse(JSON.stringify(stats))), true);
  assert.equal(report.validStats({ ...stats, awards: ['nonsense'] }), false);
  report.recordThrow(stats, 0, { round: 2, miss: 9 });
  assert.deepEqual(stats.awards, [], 'a new round starts without last round\'s awards');
});
test('Only the latest throw counts for its report', () => {
  const facts = report.throwFacts([{ type: 'topple' }, { type: 'throw' }, { type: 'bounce' }, { type: 'gastank' }, { type: 'gastank' }]);
  assert.deepEqual(facts, { gas: 2, topples: 0, bounced: true, charged: false });
});
test('The deciding throw is described by its reason', () => {
  assert.equal(report.finisherText({ reason: 'hit', type: 'split', distance: 519.4 }, 'Ben'), 'Volltreffer mit der Splitbanane aus 519 m.');
  assert.match(report.finisherText({ reason: 'crushed' }, 'Ben'), /Turm hat Ben/);
  assert.match(report.finisherText({ reason: 'self' }, 'Ben'), /Selbsttreffer/);
});
test('Field notes stay sparse: ordinary events are silent, a chain is announced as one', () => {
  for (const type of ['throw', 'explosion', 'ground', 'water', 'split', 'land']) assert.equal(report.eventNote({ type }), null);
  assert.match(report.eventNote({ type: 'gastank' }, 3).text, /KETTENREAKTION ×3/);
  for (const count of [1, 2]) assert.equal(report.eventNote({ type: 'crate', banana: 'heavy', count }).text, `KISTE! SCHWERE BANANE +${count}`);
  assert.equal(report.eventNote({ type: 'collapse', count: 4 }), null, 'a few loose bricks');
  assert.equal(report.eventNote({ type: 'collapse', count: 90 }).text, 'EINSTURZ!');
  assert.equal(report.eventNote({ type: 'fall', from: 96, to: 80 }).text, '2 ETAGEN TIEFER!');
  assert.equal(report.eventNote({ type: 'fall', from: 96, to: 48 }).text, 'ABSTURZ!');
  assert.equal(report.eventNote({ type: 'topple' }).text, 'DER TURM KIPPT!'); assert.equal(report.eventNote({ type: 'topple', big: false }), null, 'a toppled chimney');
  assert.match(report.eventNote({ type: 'topple' }, 3).text, /DOMINO ×3/);
  assert.equal(report.eventNote({ type: 'bounce' }).text, 'ABPRALLER!');
  assert.ok(report.eventNote({ type: 'crushed' }).priority > report.eventNote({ type: 'topple' }).priority);
});
test('City sounds use noise and stereo where available, and ambience never opens audio by itself', () => {
  const parameter = () => ({ setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} });
  const sources = [], pans = []; let creations = 0;
  const node = extra => ({ connect() {}, disconnect() {}, start() {}, stop() { this.stopped = true; }, ...extra });
  const context = { state: 'running', currentTime: 0, sampleRate: 100, destination: {},
    createGain: () => node({ gain: parameter() }), createOscillator: () => node({ frequency: parameter() }),
    createBiquadFilter: () => node({ frequency: parameter() }), createBuffer: (_, length) => ({ getChannelData: () => new Float32Array(length) }),
    createStereoPanner: () => node({ pan: { setValueAtTime: value => pans.push(value) } }),
    createBufferSource: () => { const source = node({}); sources.push(source); return source; } };
  const sound = new Sound(() => { creations++; return context; });
  sound.setAmbience({ wind: 1 }); assert.equal(creations, 0);
  for (const effect of Object.keys(CITY)) assert.doesNotThrow(() => sound.play(effect, 0, { pan: -3 }));
  assert.equal(creations, 1); assert.ok(sources.length > 5); assert.ok(pans.every(value => value === -1));
  const layers = { wind: .5, traffic: 1, rain: 0, sea: .3 };
  sound.setAmbience(layers); const running = sources.length;
  sound.setAmbience({ ...layers }); assert.equal(sources.length, running, 'an unchanged mix keeps playing');
  sound.setEnabled(false); assert.equal(sound.ambience, null); assert.equal(sound.voices.size, 0);
  assert.ok(sources.at(-1).stopped);
});
test('Every element the interface looks up exists exactly once', () => {
  const html = read('index.html'), ids = [...html.matchAll(/\bid="([^"]+)"/g)].map(match => match[1]);
  assert.equal(new Set(ids).size, ids.length);
  for (const [, id] of read('game.js').matchAll(/\$\('([\w-]+)'\)/g)) assert.ok(ids.includes(id), `#${id} exists`);
  assert.ok(html.indexOf('sky3d.js') < html.indexOf('city3d.js') && html.indexOf('effects3d.js') < html.indexOf('city3d.js'));
  assert.deepEqual([...new Set([...html.matchAll(/\?v=([\d.]+)/g)].map(match => match[1]))], [JSON.parse(read('package.json')).version], 'one cache version for all assets');
  assert.deepEqual([...html.matchAll(/data-type="(\w+)"/g)].map(match => match[1]), Object.keys(report.BANANAS), 'keys 1–4 follow the visible order');
});
test('The report understands the real engine: a full match against the computer', () => {
  const { Game3D } = require('../engine3d.js');
  let seed = 11;
  const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  const game = new Game3D({ cpu: 'hard', target: 1 }, random), stats = report.emptyStats();
  for (let i = 0; i < 60 && game.winner === null; i++) {
    if (game.phase === 'roundOver') { assert.equal(game.draw, true); game.continue(); }
    const plan = game.cpuShot();
    assert.ok(['angle', 'direction', 'power'].every(key => report.half(plan[key]) === plan[key]) && Object.hasOwn(report.BANANAS, plan.type));
    if (Number.isInteger(plan.jump)) { assert.equal(game.jump(plan.jump), true); for (let n = 0; n < 100 && game.phase === 'jumping'; n++) game.update(.05); continue; }
    assert.equal(game.fire(plan.angle, plan.power, plan.direction, plan.type), true);
    for (let n = 0; n < 4000 && ['flying', 'impact'].includes(game.phase); n++) game.update(.05);
    const player = game.events.findLast(e => e.type === 'throw').player;
    report.recordThrow(stats, player, { round: game.round, miss: game.winner === null ? game.history[player].miss : NaN });
    // A throw that decided something is no miss, even while the last banana is still to come.
    if (game.winner === null && !game.history[player].finished) assert.notEqual(report.missText(game.history[player]), '');
  }
  assert.notEqual(game.winner, null);
  assert.equal(report.decidingThrow(game.finisher, game.winner, game.history, game.lastShots).label, game.finisher.kind === 'own' ? 'Letzter Wurf' : 'Siegwurf');
  assert.ok(game.stats[0].throws + game.stats[1].throws > 0 && report.validStats(stats));
  for (const row of report.statRows(game.stats, stats, true)) assert.ok(row.length === 3 && row.every(text => !/NaN|undefined/.test(text)), row.join());
  assert.doesNotMatch(report.finisherText(game.finisher, 'Ben'), /undefined|NaN/);
  assert.ok(report.DISTRICTS[game.district.id] && report.WEATHER[game.weather]);
});

test('From every place of the game a button leads back to the start menu, with a question before a running match is lost', () => {
  const fs = require('node:fs'), path = require('node:path'), read = name => fs.readFileSync(path.join(__dirname, '..', name), 'utf8'), html = read('index.html'), code = read('game.js');
  for (const id of ['settings-open', 'result-home', 'missions-home', 'handoff-home', 'finale-skip']) assert.match(html, new RegExp(`id="${id}"[^>]*>(?:<svg.*?</svg>)?\\s*Startmenü`), id);
  assert.ok(html.includes('id="leave-stay"') && html.includes('id="leave-go"')); assert.match(code, /for \(const id of \['settings-open', 'result-home', 'missions-home', 'handoff-home'\]\) \$\(id\)\.addEventListener\('click', goHome\)/);
});
