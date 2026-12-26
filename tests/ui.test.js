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
  assert.match(report.correctionText({ along: -160, across: 0, impact: { type: 'building' } }, 500), /höher/);
  assert.equal(report.correctionText({ along: 900, across: 0, impact: null }, 500), '');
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
test('Match statistics keep throws, best near miss and destroyed storeys per player across rounds', () => {
  const stats = report.emptyStats();
  report.recordThrow(stats, 0, { round: 1, damage: 2.5, miss: 40 });
  report.recordThrow(stats, 1, { round: 1, damage: 4, miss: 12 });
  report.recordThrow(stats, 0, { round: 1, damage: 4, miss: 55 });
  report.recordThrow(stats, 0, { round: 2, damage: 3, miss: NaN });
  assert.deepEqual(stats.players, [{ throws: 3, best: 40, floors: 5.5 }, { throws: 1, best: 12, floors: 1.5 }]);
  assert.equal(report.validStats(JSON.parse(JSON.stringify(stats))), true);
  for (const broken of [null, {}, { round: 1, damage: 0, players: [{}] }]) assert.equal(report.validStats(broken), false);
  const buildings = [{ nx: 5, nz: 4, removed: new Set([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]), removed0: [1, 2] }, { nx: 5, nz: 5, removed: new Set() }];
  assert.equal(report.destroyedFloors(buildings), .5, 'architectural setbacks are no damage');
});
test('Field notes stay sparse: ordinary events are silent, a chain is announced as one', () => {
  for (const type of ['throw', 'explosion', 'ground', 'water', 'split', 'land']) assert.equal(report.eventNote({ type }), null);
  assert.match(report.eventNote({ type: 'gastank' }, 3).text, /KETTENREAKTION ×3/);
  assert.equal(report.eventNote({ type: 'collapse', count: 4 }), null, 'a few loose bricks');
  assert.equal(report.eventNote({ type: 'collapse', count: 90 }).text, 'EINSTURZ!');
  assert.equal(report.eventNote({ type: 'fall', from: 96, to: 80 }).text, '2 ETAGEN TIEFER!');
  assert.equal(report.eventNote({ type: 'fall', from: 96, to: 48 }).text, 'ABSTURZ!');
  assert.equal(report.eventNote({ type: 'nearmiss', distance: 7.2 }).text, 'BEINAHE! 7 m VORBEI');
  assert.ok(report.eventNote({ type: 'fall' }).priority > report.eventNote({ type: 'nearmiss' }).priority);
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
  assert.equal(new Set([...html.matchAll(/\?v=([\d.]+)/g)].map(match => match[1])).size, 1, 'one cache version for all assets');
});
test('The report understands the real engine: a full match against the computer', () => {
  const { Game3D } = require('../engine3d.js');
  let seed = 11;
  const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  const game = new Game3D({ cpu: 'hard', target: 1 }, random), stats = report.emptyStats();
  for (let i = 0; i < 25 && game.winner === null; i++) {
    const plan = game.cpuShot();
    assert.ok(['angle', 'direction', 'power'].every(key => Number.isInteger(plan[key])) && Object.hasOwn(report.BANANAS, plan.type));
    assert.equal(game.fire(plan.angle, plan.power, plan.direction, plan.type), true);
    for (let n = 0; n < 4000 && ['flying', 'impact'].includes(game.phase); n++) game.update(.05);
    const player = 1 - game.turn;
    report.recordThrow(stats, player, { round: game.round, damage: report.destroyedFloors(game.buildings), miss: game.winner === null ? game.history[player].miss : NaN });
    if (game.winner === null) assert.notEqual(report.missText(game.history[player]), '');
  }
  assert.notEqual(game.winner, null);
  assert.ok(stats.players[0].throws > 0 && report.validStats(stats));
  assert.ok(report.DISTRICTS[game.district.id] && report.WEATHER[game.weather]);
});
