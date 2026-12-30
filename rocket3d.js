/* The way to the banana moon: after the film of the day the winner climbs onto a banana the size of a lorry and leaves.
   `flight` is pure motion on a clock of nine units, whatever the real length; the rest only draws. */
(function (root) {
  'use strict';
  const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x)), smooth = t => { t = clamp(t); return t * t * (3 - 2 * t); };
  const hash = n => { const s = Math.sin(n * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); };
  const LENGTH = 9, ACT = { arrive: 1.25, seat: 2.0, ignite: 2.2, lift: 3.0 }, CURVE = 46, BELLY = 10.5;
  const add = (p, ...parts) => parts.reduce((s, [v, k]) => s.map((n, i) => n + v[i] * k), p);
  // Quarter of a second of shaking before anything moves, then faster and faster, out over the bay.
  // `hand` says on which side of the winner the ship waits, 1 is the right.
  function place(home, yaw, u, hand = 1) {
    const side = [Math.cos(yaw) * hand, 0, -Math.sin(yaw) * hand], wait = add(home, [side, 52], [[0, 1, 0], 16]);
    const come = 1 - smooth(u / ACT.arrive), climb = Math.max(0, u - ACT.lift), up = 250 * smooth(climb / 5.4) + 30 * smooth(climb / 1.6), out = 1050 * smooth((climb - .8) / 5.2) ** 1.25;
    const rest = Math.max(0, u - LENGTH), hover = Math.sin(u * 1.7) * (u < ACT.ignite ? 1.2 : 2.2 * smooth(rest));
    return [wait[0] + side[0] * come * 260, wait[1] + up + come * 190 + hover, wait[2] + side[2] * come * 260 + out];
  }
  function flight(home, yaw, u, hand = 1) {
    const centre = place(home, yaw, u, hand), away = smooth((u - 4.4) / 3.4), late = Math.max(0, u - LENGTH);
    // The camera ends in front of the rider with the whole city behind; the shorter way round.
    const turn = Math.atan2(Math.sin(-yaw), Math.cos(-yaw)), view = yaw + turn * away + .16 * Math.sin(late * .22), axis = yaw + turn * away;
    const roll = .16 * Math.sin(u * 1.1) * smooth((u - ACT.lift) / 2) - .22 * (1 - smooth(u / ACT.arrive)), side = [Math.cos(axis), 0, -Math.sin(axis)];
    const right = add([0, 0, 0], [side, Math.cos(roll)], [[0, 1, 0], Math.sin(roll)]), up = add([0, 0, 0], [side, -Math.sin(roll)], [[0, 1, 0], Math.cos(roll)]);
    const seat = add(centre, [up, BELLY - 1]), hop = clamp((u - ACT.arrive) / (ACT.seat - ACT.arrive)), s = smooth(hop), arc = 20 * Math.sin(Math.PI * hop);
    const rider = hop >= 1 ? seat : home.map((v, i) => v + (seat[i] - v) * s + (i === 1 ? arc : 0));
    const power = u < ACT.arrive ? .35 : u < ACT.ignite ? .22 : .22 + .78 * smooth((u - ACT.ignite) / .5), shake = u > ACT.ignite && u < 5 ? 1.1 * smooth((u - ACT.ignite) / .6) * (1 - smooth((u - 3.4) / 1.4)) : 0;
    const both = smooth(u / .8), rise = smooth((u - ACT.lift + .3) / 1.1), watch = home.map((v, i) => v + ((v + centre[i]) / 2 - v) * both * .9), goal = [centre[0], centre[1] + 17, centre[2]];
    const target = [0, 1, 2].map(i => (i === 1 ? watch[i] + 19 : watch[i]) * (1 - rise) + goal[i] * rise + shake * Math.sin(u * (61 + i * 17)));
    // From below while it lifts off, level with the rider at the end.
    const pitch = .13 - .40 * smooth((u - 2.6) / 1.2) * (1 - smooth((u - 4.7) / 2.2)) - .09 * smooth((u - 7) / 2), distance = 118 + 34 * both * (1 - rise) + 60 * smooth((u - 3) / 1.2) * (1 - smooth((u - 6) / 2.4));
    return { centre, right, up, side, rider, seated: hop >= 1, flying: u > ACT.lift, power, axis, pose: { yaw: view, pitch, distance, target } };
  }
  /* How much of the scene would stick in walls: the ship from its approach to the climb, and the eye that watches.
     `solid` tells whether a point lies in a house. 0 means a clear pad. */
  function clutter(home, yaw, hand, solid) {
    let bad = 0;
    for (const u of [.5, .8, 1, 1.2, 1.4, 1.6, 2, 2.4, 3.2, 3.8, 4.5]) {
      const { centre: c, side, pose: { yaw: v, pitch, distance, target } } = flight(home, yaw, u, hand);
      // The banana curves up towards both ends; the nozzle hangs under its middle, eight units to each side.
      for (const along of [-9, 0, 9]) for (const w of [-9, 0, 9]) if (solid(c[0] + side[0] * along - side[2] * w, c[1] - 21, c[2] + side[2] * along + side[0] * w)) bad++;
      for (const along of [-42, -28, -14, 0, 14, 28, 42]) for (const [y, w] of [[-12, 0], [0, -14], [0, 14], [12, 0], [30, 0]]) if (solid(c[0] + side[0] * along - side[2] * w, c[1] + along * along / 92 + y, c[2] + side[2] * along + side[0] * w)) bad++;
      const eye = [target[0] + Math.sin(v) * Math.cos(pitch) * distance, target[1] + Math.sin(pitch) * distance, target[2] + Math.cos(v) * Math.cos(pitch) * distance];
      for (let k = 0; k <= 1; k += .1) { const p = eye.map((n, i) => n + (target[i] - n) * k); if (solid(...p)) bad += k < .3 ? 3 : 1; }
    }
    return bad;
  }
  const color = c => typeof c === 'string' ? [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16) / 255) : c;
  // A round body along a curve: rings = [centre, radius, colour]; `flat` is the direction out of the plane of the curve.
  function body(m, rings, flat, sides = 14) {
    const unit = v => { const l = Math.hypot(...v) || 1; return v.map(n => n / l); }, cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    const shell = rings.map(([p, r, c], i) => { const a = rings[Math.max(0, i - 1)][0], b = rings[Math.min(rings.length - 1, i + 1)][0], across = unit(cross(flat, b.map((v, k) => v - a[k]))); return { c: color(c), ring: Array.from({ length: sides + 1 }, (_, j) => { const t = j / sides * Math.PI * 2, n = across.map((v, k) => v * Math.cos(t) + flat[k] * Math.sin(t)); return { n, p: p.map((v, k) => v + n[k] * r) }; }) }; });
    for (let i = 0; i + 1 < shell.length; i++) for (let j = 0; j < sides; j++) { const A = shell[i], B = shell[i + 1], q = [A.ring[j], B.ring[j], B.ring[j + 1], A.ring[j + 1]]; m.quad(...q.map(o => o.p), [A.c, B.c, B.c, A.c], q.map(o => o.n)); }
  }
  function banana(m, { centre, right, up }, { curve = CURVE, belly = BELLY, open = 1.12, steps = 20, tone = '#ffd84f', tip = '#6e4b2c', stalk = '#8a7a3e' } = {}) {
    const n = [right[1] * up[2] - right[2] * up[1], right[2] * up[0] - right[0] * up[2], right[0] * up[1] - right[1] * up[0]], at = a => add(centre, [right, Math.sin(a) * curve], [up, (1 - Math.cos(a)) * curve]), rings = [];
    for (let i = 0; i <= steps; i++) { const k = i / steps, a = -open + 2 * open * k, w = belly * (.16 + .84 * Math.sin(Math.PI * clamp(k * .94 + .03)) ** .72); rings.push([at(a), k === 0 ? .01 : w, k < .06 ? tip : k > .95 ? stalk : tone]); }
    rings.push([at(open + .12), belly * .2, stalk], [at(open + .24), belly * .26, stalk], [at(open + .241), .01, tip]); body(m, rings, n); return { n, at };
  }
  // The world's least sensible spacecraft, now in the round: nozzle under the belly, two fins, a painted stripe.
  function ship(m, pose, MAT) {
    const { centre, right, up } = pose; m.surface(MAT.banana); const { n, at } = banana(m, pose);
    m.surface(MAT.metal); body(m, [[add(centre, [up, -BELLY + 3]), 4.4, '#cfd4cf'], [add(centre, [up, -BELLY - 3]), 4.8, '#aeb7b4'], [add(centre, [up, -BELLY - 9]), 8, '#6d7a7c'], [add(centre, [up, -BELLY - 8.6]), 6.6, '#ff9d45'], [add(centre, [up, -BELLY - 4]), 1, '#fff1b8']], n);
    m.surface(MAT.matte); for (const s of [-1, 1]) for (const f of [-1, 1]) {
      const a = at(.62 * s), root1 = add(a, [n, f * 5]), root2 = add(at(.30 * s), [n, f * 6.5]), tip1 = add(a, [n, f * 15], [up, -15], [right, s * 5]), tip2 = add(a, [n, f * 14], [up, -16], [right, s * -3]); m.quad(root1, root2, tip2, tip1, '#d9512f'); m.quad(tip1, tip2, root2, root1, '#c24424');
    }
  }
  // Always to the right above the rider, on a narrow screen as well.
  function moonPlace({ sight, wide = 1 }) { return { x: sight[0] + 560 * wide, y: sight[1] + 60 + 380 * wide, z: sight[2] - 2100, size: .35 + .65 * wide }; }
  // It hangs over the city like in the drawing of 1990 that never was: a crescent, but peeled.
  function moon(m, film, eye, MAT) {
    const { x, y, z, size } = moonPlace(film), d = Math.hypot(x - eye[0], z - eye[2]) || 1, right = [-(z - eye[2]) / d, 0, (x - eye[0]) / d], tilt = 1.02;
    m.surface(MAT.glow); banana(m, { centre: [x, y, z], right: add([0, 0, 0], [right, Math.cos(tilt)], [[0, 1, 0], Math.sin(tilt)]), up: add([0, 0, 0], [right, -Math.sin(tilt)], [[0, 1, 0], Math.cos(tilt)]) }, { curve: 105 * size, belly: 27 * size, open: 1.25, steps: 26, tone: '#ffe795', tip: '#b98f4c', stalk: '#c9ac62' }); m.surface(MAT.matte);
  }
  const PARTY = [[1, .52, .24], [.45, 1, .66], [1, .87, .38], [.55, .78, 1], [1, .55, .78]];
  function firework(out, x, y, z, age, seed, KIND) {
    const life = 1.9; if (age < 0 || age > life + .6) return; const c = PARTY[Math.floor(hash(seed) * PARTY.length)], size = 80 + 55 * hash(seed + 3);
    if (age < .6) { const k = age / .6; out.streak(x, y - 170 * (1 - k) ** 1.6, z, [0, 1, 0], 13, 1.4, [1, .85, .55], .8 * (1 - k * .5)); return; }
    const t = age - .6, k = t / life, r = size * (1 - Math.exp(-t * 2.6)); if (t < .16) out.puff(x, y, z, size * .9, c, .55 * (1 - t / .16), { add: 1, kind: KIND.glow });
    for (let i = 0; i < 44; i++) { const h = 1 - 2 * (i + .5) / 44, a = i * 2.39996, w = Math.sqrt(1 - h * h), d = [Math.cos(a) * w, h, Math.sin(a) * w], twinkle = k > .55 ? .45 + .55 * hash(i + Math.floor(t * 14)) : 1; out.streak(x + d[0] * r, y + d[1] * r - 17 * t * t, z + d[2] * r, [d[0], d[1] - t * .5, d[2]], 4 + 9 * (1 - k), 1.5, i % 4 ? c : [1, .97, .85], (1 - k) ** .8 * twinkle); }
  }
  function effects(out, film, pose, u, light, KIND) {
    const [x, y, z] = pose.centre, down = add(pose.centre, [pose.up, -BELLY - 9]), flick = .88 + .12 * Math.sin(u * 47) + .06 * Math.sin(u * 83), p = pose.power;
    for (let i = 0; i < 9; i++) { const k = i / 9, q = add(down, [pose.up, -k * 46 * p * flick]); out.puff(...q, (8.5 - 6.4 * k) * (.55 + .45 * p), k < .3 ? [1, .97, .8] : k < .6 ? [1, .76, .32] : [1, .42, .14], .9 * (1 - k * .75), { add: .85, seed: hash(i), spin: u * 9 + i }); }
    out.puff(...add(down, [pose.up, -12]), 46 * p * flick, [1, .60, .24], .42 * p, { add: 1, kind: KIND.glow });
    // Smoke stays where it was blown out, so the way up can be read from it.
    for (let i = 0; i < 40; i++) { const age = i * .055 + (u * 18 % 1) * .055, then = u - age; if (then < 0 || then > film.length) continue; const q = place(film.home, film.yaw, then, film.hand), k = age / 2.2, h = hash(Math.floor(u * 18) - i); if (then < ACT.ignite) continue; out.puff(q[0] + (h - .5) * 9 * (1 + k * 3), q[1] - 34 - k * 40, q[2] + (hash(i * 3) - .5) * 14 * (1 + k), 7 + k * 26, [.80, .77, .74].map((v, c) => Math.min(1, v * light[c] + [.55, .26, .10][c] * (1 - k) ** 4)), .55 * (1 - k) ** 1.2, { seed: h, spin: h * 6 + u * .3 }); }
    // The roof drowns in it.
    const since = u - ACT.ignite, [hx, hy, hz] = place(film.home, film.yaw, ACT.ignite, film.hand);
    if (since > 0 && since < 5) for (let i = 0; i < 46; i++) { const h = hash(i * 3), age = since - h * 1.5; if (age < 0) continue; const k = age / 3.4; if (k >= 1) continue; const a = i * 2.399, r = (10 + 66 * hash(i * 7)) * (1 - Math.exp(-age * 2.2)); out.puff(hx + Math.cos(a) * r, hy - 30 + 6 * age * h + 8 * Math.exp(-age), hz + Math.sin(a) * r, 9 + 25 * k, [.84, .80, .76].map((v, c) => Math.min(1, v * light[c] + [.62, .30, .12][c] * Math.exp(-age * 1.6))), .72 * (1 - k) * smooth(age * 6), { seed: h, spin: a + age * (h - .5) }); }
    // A thin layer of cloud on the way.
    const deck = film.home[1] + 215; if (u > 4) for (let i = 0; i < 26; i++) { const h = hash(i * 11 + 2), at = 120 + 820 * i / 26, q = [film.home[0] + (hash(i * 5) - .5) * 620, deck + (h - .5) * 70, film.home[2] + at], far = Math.hypot(...q.map((v, k) => v - film.eye[k])); out.puff(...q, 70 + 60 * h, [.62, .68, .80].map((v, c) => Math.min(1, v * light[c] * 1.5 + .05)), .20 * smooth((far - 90) / 200) * smooth((u - 4) / 1.2), { seed: h, spin: h * 6 }); }
    if (pose.flying) for (let i = 0; i < 7; i++) { const every = 3.1 + hash(i) * 1.6, clock = u - ACT.lift - i * .47, n = Math.floor(clock / every); if (clock < 0) continue; const s = i * 13 + n * 71; firework(out, film.home[0] + (hash(s) - .5) * 760, film.home[1] + 110 + hash(s + 1) * 120, film.home[2] + (hash(s + 2) - .5) * 420, clock - n * every, s, KIND); }
    const hang = moonPlace(film); out.puff(hang.x, hang.y + 30 * hang.size, hang.z, 300 * hang.size, [1, .88, .55], .28, { add: 1, kind: KIND.glow });
  }
  const api = { LENGTH, ACT, flight, place, clutter, ship, moon, effects, firework };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.GorillaRocket3D = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
