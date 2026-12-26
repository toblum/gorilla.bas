const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const report = require('../game.js');
const { Sound, CITY } = require('../sound.js');
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

test('Miss report names distance and side from the thrower\'s point of view', () => {
  const at = (along, across, type = 'ground') => ({ along, across, impact: { type } });
  assert.equal(report.missText(at(-38.2, -11.7)), '38 m zu kurz · 12 m nach links');
  assert.equal(report.missText(at(20, 5)), '20 m zu weit · 5 m nach rechts');
  assert.equal(report.missText(at(1, -1)), 'haarscharf daneben');
  assert.equal(report.missText({ along: 900, across: 0, impact: null }), '900 m zu weit, aus der Stadt geflogen');
  assert.equal(report.missText(null), '');
  assert.equal(report.missText({ impact: { type: 'ground' } }), '', 'incomplete data stays silent');
  assert.equal(report.shortMiss(at(-38.2, -11.7)), '38 m zu kurz, 12 m links');
  assert.equal(report.shortMiss(null), 'daneben');
  assert.match(report.impactText(at(-200, 0, 'building')), /im Weg/);
  assert.match(report.impactText(at(5, 0, 'ground')), /Straße/);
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
  const long = { angle: 60, type: 'heavy', along: 40, across: 0, impact: { type: 'ground' } };
  assert.equal(report.correctionText(long, 500, { next: 'heavy' }), 'Tipp: weniger Stärke.');
  assert.equal(report.correctionText(long, 500, { next: 'normal' }), 'Tipp: weniger Stärke, Normal driftet mehr.');
  assert.doesNotMatch(report.correctionText({ ...long, type: 'split' }, 500, { next: 'normal' }), /driftet/);
});
test('A close call never adds a second, contradicting distance', () => {
  const entry = { along: 15, across: 39, miss: 42, impact: { type: 'ground' } };
  assert.equal(report.missNote(entry), '15 m zu weit · 39 m nach rechts');
  assert.equal(report.missNote({ ...entry, across: 4, miss: 15.5 }), 'Knapp! 15 m zu weit · 4 m nach rechts');
  assert.equal(report.missNote(null), '');
  assert.equal(report.eventNote({ type: 'nearmiss', distance: 17 }), null);
});
test('Half steps are kept and written with a decimal comma', () => {
  assert.equal(report.half(45.3), 45.5); assert.equal(report.half(45), 45); assert.equal(report.half(-7.5), -7.5);
  assert.equal(report.shotLabel({ angle: 60.5, direction: 13, power: 68 }), '60,5° / +13° / 68');
  assert.equal(report.shotLabel({ angle: 60, direction: -2.5, power: 68 }), '60° / -2,5° / 68');
});
test('City codes are forgiving and different from day to day', () => {
  assert.equal(report.dailyCode(new Date(2026, 11, 26, 23, 59)), '2026-12-26');
  assert.equal(report.dailyCode(new Date(2027, 0, 5)), '2027-01-05');
  assert.equal(report.cleanCode(' k7qf2m '), 'K7QF2M');
  assert.equal(report.cleanCode('<b>ab c!</b>0123456789'), 'BABCB0123456');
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
  assert.equal(report.eventNote({ type: 'collapse', count: 4 }), null, 'a few loose bricks');
  assert.equal(report.eventNote({ type: 'collapse', count: 90 }).text, 'EINSTURZ!');
  assert.equal(report.eventNote({ type: 'fall', from: 96, to: 80 }).text, '2 ETAGEN TIEFER!');
  assert.equal(report.eventNote({ type: 'fall', from: 96, to: 48 }).text, 'ABSTURZ!');
  assert.equal(report.eventNote({ type: 'topple' }).text, 'DER TURM KIPPT!');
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
  for (let i = 0; i < 25 && game.winner === null; i++) {
    const plan = game.cpuShot();
    assert.ok(['angle', 'direction', 'power'].every(key => report.half(plan[key]) === plan[key]) && Object.hasOwn(report.BANANAS, plan.type));
    assert.equal(game.fire(plan.angle, plan.power, plan.direction, plan.type), true);
    for (let n = 0; n < 4000 && ['flying', 'impact'].includes(game.phase); n++) game.update(.05);
    const player = 1 - game.turn;
    report.recordThrow(stats, player, { round: game.round, miss: game.winner === null ? game.history[player].miss : NaN });
    if (game.winner === null) assert.notEqual(report.missText(game.history[player]), '');
  }
  assert.notEqual(game.winner, null);
  assert.ok(game.stats[0].throws > 0 && report.validStats(stats));
  for (const row of report.statRows(game.stats, stats, true)) assert.ok(row.length === 3 && row.every(text => !/NaN|undefined/.test(text)), row.join());
  assert.doesNotMatch(report.finisherText(game.finisher, 'Ben'), /undefined|NaN/);
  assert.ok(report.DISTRICTS[game.district.id] && report.WEATHER[game.weather]);
});
