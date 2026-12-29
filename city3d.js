/* Batched WebGL renderer for the 3D city. Ground, buildings and props live in separate
   GPU buffers; an impact only rebuilds the buildings it touched. */
(() => {
  'use strict';
  const { CELL, SUN, occupied, cityBounds, windsockSites, windPose, pointAt } = window.Gorillas3D;
  const { CameraRig, ImpactReplay, AmbientLife, daylight, explosionLight, streetLayout, coastline, circuits, hash, smoothstep, obstacle, clearPose, eyeOf, fallHidden, strain, breakLine, panelLayout, overlap, rect, foreground, towerView, decisiveFall } = window.GorillaView3D;
  // Five muted facade tones per district, indexed by building.color.
  const palettes = {
    downtown: ['#6f8f88', '#c08a72', '#cbbfa1', '#5b7486', '#a3b29b'],
    harbor: ['#b0644f', '#8aa3a6', '#d6c39c', '#54737f', '#c58d61'],
    oldtown: ['#d6ae80', '#c27f62', '#e0cda4', '#b8a084', '#a3b08f'],
    garden: ['#e0d8b8', '#a3b796', '#cc9f86', '#8cacaa', '#d2c39a'],
    industrial: ['#935d4b', '#7f8a86', '#ab9170', '#647680', '#b3795a']
  };
  // Cities with a climate of their own bring colours, names, country and plants along.
  const LANDS3D = window.GorillaLands3D; Object.assign(palettes, LANDS3D.palettes); let BIOME = null;
  // Coats of paint and kinds of stone that tint a house beyond the palette of its district.
  const COATS = ['#efe6d2', '#d9b98c', '#b9705a', '#7f9aa6', '#9fae8c', '#e2c7b0', '#8b7f78', '#d8d9d2'], ROOFS = ['#6f716e', '#c3b79d', '#bcb8aa', '#a08a76', '#8c9690', '#b3a78e', '#5f6668'];
  const styles = ['office', 'brick', 'deco', 'block', 'tower', 'warehouse'];
  const playerColors = ['#fa8650', '#bce0bd'];
  const signalColors = [[1, .48, .18], [.36, .98, .62]];
  // Surface kinds; the fragment shader derives texture, gloss and light response from them.
  const MAT = { matte: 0, lamp: 1, pool: 2, glow: 3, neon: 4, actor: 5, banana: 6, leaf: 7, glass: 8, asphalt: 9, interior: 10, ground: 11, roof: 12, tile: 13, beacon: 14, paving: 15, metal: 16, land: 17, facade: 20 };
  // Every mesh is sorted by the program that draws it. 'fine' detail is skipped from far away.
  const LAYER = { facade: 0, surface: 1, solid: 2, fine: 3, pool: 4, land: 5 }, LAYERS = 6;
  const layerOf = (mat, flag) => mat >= 20 ? 0 : mat === 9 || mat === 11 || mat === 12 || mat === 13 || mat === 15 ? 1 : mat === 2 ? 4 : mat === 17 ? 5 : flag ? 3 : 2;
  const STRIDE = 28;
  const colorCache = new Map();
  const rgb = hex => {
    if (Array.isArray(hex)) return hex;
    let c = colorCache.get(hex);
    if (!c) colorCache.set(hex, c = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255));
    return c;
  };
  const shade = (color, k) => rgb(color).map(v => Math.min(1, v * k));
  const blend = (a, b, t) => { a = rgb(a); b = rgb(b); return a.map((v, i) => v + (b[i] - v) * t); };
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  const norm = v => { const d = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / d, v[1] / d, v[2] / d]; };
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  function multiply(a, b) {
    const out = new Float32Array(16);
    for (let col = 0; col < 4; col++) for (let row = 0; row < 4; row++) for (let k = 0; k < 4; k++) out[col * 4 + row] += a[k * 4 + row] * b[col * 4 + k];
    return out;
  }
  const cameraAxes = (eye, target) => { const z = norm(eye.map((n, i) => n - target[i])), x = norm(cross([0, 1, 0], z)); return { x, y: cross(z, x), z }; };
  function matrix(eye, target, aspect) {
    const { x, y, z } = cameraAxes(eye, target);
    const view = new Float32Array([x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -dot(x, eye), -dot(y, eye), -dot(z, eye), 1]);
    const f = 1 / Math.tan(Math.PI / 8), near = 6, far = 6500;
    const projection = new Float32Array([f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) / (near - far), -1, 0, 0, 2 * far * near / (near - far), 0]);
    return multiply(projection, view);
  }
  /* Interleaved vertices, 28 bytes: position 3f, normal 3b, colour + occlusion 4ub, facade uv 2s, material/seed/soot/power 4ub. */
  const LUMP = new Float64Array(10 * 32 * 16);
  class Mesh {
    constructor(capacity = 512) { this.count = 0; this.flag = 0; this.reserve(capacity); this.surface(MAT.matte); this.ao = 1; }
    reserve(capacity) {
      const buffer = new ArrayBuffer(capacity * STRIDE), old = this.u8;
      this.capacity = capacity; this.f32 = new Float32Array(buffer); this.i8 = new Int8Array(buffer); this.u8 = new Uint8Array(buffer); this.i16 = new Int16Array(buffer); this.u32 = new Uint32Array(buffer);
      if (old) this.u8.set(old);
    }
    ensure(n) { if (this.count + n > this.capacity) this.reserve(Math.max(this.capacity * 2, this.count + n)); }
    clear() { this.count = 0; this.flag = 0; this.surface(MAT.matte); this.ao = 1; return this; }
    get bytes() { return this.u8.subarray(0, this.count * STRIDE); }
    surface(mat, seed = 0, soot = 0, power = 255) { this.mat = mat; this.seed = seed & 255; this.soot = soot; this.power = power; return this; }
    vertex(x, y, z, nx, ny, nz, r, g, b, ao = 1, u = 0, v = 0, soot = this.soot) {
      if (this.count === this.capacity) this.reserve(this.capacity * 2);
      const i = this.count++, f = i * 7, o = i * STRIDE;
      this.f32[f] = x; this.f32[f + 1] = y; this.f32[f + 2] = z;
      this.i8[o + 12] = nx * 127; this.i8[o + 13] = ny * 127; this.i8[o + 14] = nz * 127; this.i8[o + 15] = this.flag;
      this.u8[o + 16] = r * 255; this.u8[o + 17] = g * 255; this.u8[o + 18] = b * 255; this.u8[o + 19] = ao * 255;
      this.i16[o / 2 + 10] = u * 32; this.i16[o / 2 + 11] = v * 32;
      this.u8[o + 24] = this.mat; this.u8[o + 25] = this.seed; this.u8[o + 26] = soot; this.u8[o + 27] = this.power;
    }
    // Colour and normal may be constant or one value per corner; ao, uv and soot are optional per corner.
    quad(a, b, c, d, color, normal, { ao, uv, soot } = {}) {
      const col = rgb(color), many = Array.isArray(col[0]), n = normal || norm(cross([b[0] - a[0], b[1] - a[1], b[2] - a[2]], [c[0] - a[0], c[1] - a[1], c[2] - a[2]])), smooth = Array.isArray(n[0]);
      const points = [a, b, c, d];
      this.ensure(6);
      for (const i of [0, 1, 2, 0, 2, 3]) {
        const p = points[i], m = smooth ? n[i] : n, k = many ? col[i] : col, t = uv ? uv[i] : null;
        this.vertex(p[0], p[1], p[2], m[0], m[1], m[2], k[0], k[1], k[2], ao ? ao[i] : this.ao, t ? t[0] : 0, t ? t[1] : 0, soot ? soot[i] : this.soot);
      }
    }
    triangle(a, b, c, color, normal) {
      const k = rgb(color), n = normal || norm(cross([b[0] - a[0], b[1] - a[1], b[2] - a[2]], [c[0] - a[0], c[1] - a[1], c[2] - a[2]]));
      for (const p of [a, b, c]) this.vertex(p[0], p[1], p[2], n[0], n[1], n[2], k[0], k[1], k[2], this.ao);
    }
    face(ax, ay, az, bx, by, bz, cx, cy, cz, dx, dy, dz, nx, ny, nz, k, lowA, lowB, lowC, lowD) {
      const [r, g, b] = k;
      this.vertex(ax, ay, az, nx, ny, nz, r, g, b, lowA); this.vertex(bx, by, bz, nx, ny, nz, r, g, b, lowB); this.vertex(cx, cy, cz, nx, ny, nz, r, g, b, lowC);
      this.vertex(ax, ay, az, nx, ny, nz, r, g, b, lowA); this.vertex(cx, cy, cz, nx, ny, nz, r, g, b, lowC); this.vertex(dx, dy, dz, nx, ny, nz, r, g, b, lowD);
    }
    // Faces: +z, -z, +x, -x, top, bottom. The foot of every box is darkened as contact shade.
    box(x, y, z, w, h, d, color, faces = 31, foot = .72) {
      const X = x + w, Y = y + h, Z = z + d, k = rgb(color), t = this.ao, f = t * foot;
      this.ensure(36);
      if (faces & 1) this.face(x, y, Z, X, y, Z, X, Y, Z, x, Y, Z, 0, 0, 1, k, f, f, t, t);
      if (faces & 2) this.face(X, y, z, x, y, z, x, Y, z, X, Y, z, 0, 0, -1, k, f, f, t, t);
      if (faces & 4) this.face(X, y, Z, X, y, z, X, Y, z, X, Y, Z, 1, 0, 0, k, f, f, t, t);
      if (faces & 8) this.face(x, y, z, x, y, Z, x, Y, Z, x, Y, z, -1, 0, 0, k, f, f, t, t);
      if (faces & 16) this.face(x, Y, Z, X, Y, Z, X, Y, z, x, Y, z, 0, 1, 0, k, t, t, t, t);
      if (faces & 32) this.face(x, y, z, X, y, z, X, y, Z, x, y, Z, 0, -1, 0, k, f, f, f, f);
    }
    // A box around a centre, turned about the vertical axis and optionally tilted.
    chunk(x, y, z, w, h, d, yaw, tilt, color) {
      const start = this.count; this.box(-w / 2, -h / 2, -d / 2, w, h, d, color, 63, .85);
      const c = Math.cos(yaw), s = Math.sin(yaw), p = Math.cos(tilt), q = Math.sin(tilt);
      for (let i = start; i < this.count; i++) {
        const f = i * 7, o = i * STRIDE, F = this.f32, N = this.i8;
        const X = F[f], Y = F[f + 1] * p - F[f + 2] * q, Z = F[f + 1] * q + F[f + 2] * p;
        F[f] = x + X * c + Z * s; F[f + 1] = y + Y; F[f + 2] = z - X * s + Z * c;
        const A = N[o + 12], B = N[o + 13] * p - N[o + 14] * q, C = N[o + 13] * q + N[o + 14] * p;
        N[o + 12] = A * c + C * s; N[o + 13] = B; N[o + 14] = -A * s + C * c;
      }
    }
    // Tapered block: roofs, car cabins, plinths.
    frustum(x, y, z, w, h, d, inset, color, insetZ = inset, top = color) {
      const X = x + w, Y = y + h, Z = z + d, a = x + inset, A = X - inset, b = z + insetZ, B = Z - insetZ, o = { ao: [this.ao * .75, this.ao * .75, this.ao, this.ao] };
      this.quad([x, y, Z], [X, y, Z], [A, Y, B], [a, Y, B], color, null, o); this.quad([X, y, z], [x, y, z], [a, Y, b], [A, Y, b], color, null, o);
      this.quad([X, y, Z], [X, y, z], [A, Y, b], [A, Y, B], color, null, o); this.quad([x, y, z], [x, y, Z], [a, Y, B], [a, Y, b], color, null, o);
      this.quad([a, Y, B], [A, Y, B], [A, Y, b], [a, Y, b], top, [0, 1, 0]);
    }
    cylinder(x, y, z, r0, r1, h, color, sides = 10, cap = true) {
      const slope = (r0 - r1) / Math.max(h, .01), l = Math.hypot(1, slope), k = rgb(color), f = this.ao * .74, t = this.ao;
      for (let i = 0; i < sides; i++) {
        const a = i * 2 * Math.PI / sides, b = (i + 1) * 2 * Math.PI / sides, ca = Math.cos(a), sa = Math.sin(a), cb = Math.cos(b), sb = Math.sin(b);
        this.quad([x + cb * r0, y, z + sb * r0], [x + ca * r0, y, z + sa * r0], [x + ca * r1, y + h, z + sa * r1], [x + cb * r1, y + h, z + sb * r1], k,
          [[cb / l, slope / l, sb / l], [ca / l, slope / l, sa / l], [ca / l, slope / l, sa / l], [cb / l, slope / l, sb / l]], { ao: [f, f, t, t] });
        if (cap && r1 > .05) this.triangle([x, y + h, z], [x + cb * r1, y + h, z + sb * r1], [x + ca * r1, y + h, z + sa * r1], k, [0, 1, 0]);
      }
    }
    // Low-poly ellipsoid with true normals; the underside is shaded for volume.
    blob(x, y, z, rx, ry, rz, color, slices = 7, stacks = 4) {
      const k = rgb(color), point = (i, j) => {
        const v = j * Math.PI / stacks, u = i * 2 * Math.PI / slices + j * .4, s = Math.sin(v), n = [s * Math.cos(u), Math.cos(v), s * Math.sin(u)];
        return { p: [x + n[0] * rx, y + n[1] * ry, z + n[2] * rz], n: norm([n[0] / rx, n[1] / ry, n[2] / rz]), ao: this.ao * (.66 + .34 * (n[1] * .5 + .5)) };
      };
      for (let j = 0; j < stacks; j++) for (let i = 0; i < slices; i++) {
        const a = point(i, j), b = point(i, j + 1), c = point(i + 1, j + 1), d = point(i + 1, j);
        const put = q => this.vertex(...q.p, ...q.n, k[0], k[1], k[2], q.ao);
        if (j < stacks - 1) { put(a); put(b); put(c); } else { put(a); put(b); put(d); }
        if (j > 0 && j < stacks - 1) { put(a); put(c); put(d); }
      }
    }
    // Uneven ball for crowns and rubble: every lattice point is pushed in or out, the top catches more light.
    lump(x, y, z, rx, ry, rz, low, high, slices, stacks) {
      // Thousands of these make up trees and hedges: one plain table of ten numbers per point, no arrays in between.
      const a = rgb(low), b = rgb(high), seed = x * 1.7 + z * 2.3, T = LUMP; let o = 0;
      for (let j = 0; j < stacks; j++) {
        const v = j * Math.PI / stacks, q = Math.sin(v), ny = Math.cos(v);
        for (let i = 0; i < slices; i++, o += 10) {
          const u = i * 2 * Math.PI / slices + j * .5, k = j ? slices > 5 ? .90 + .20 * hash(seed + i * 3 + j * 11) : .80 + .40 * hash(seed + i * 3 + j * 11) : 1, nx = q * Math.cos(u), nz = q * Math.sin(u), t = clamp(.5 + .5 * ny + (k - 1) * .6, 0, 1), X = nx / rx, Y = ny / ry, Z = nz / rz, l = Math.sqrt(X * X + Y * Y + Z * Z) || 1;
          T[o] = x + nx * rx * k; T[o + 1] = y + ny * ry * k; T[o + 2] = z + nz * rz * k; T[o + 3] = X / l; T[o + 4] = Y / l; T[o + 5] = Z / l; T[o + 6] = a[0] + (b[0] - a[0]) * t; T[o + 7] = a[1] + (b[1] - a[1]) * t; T[o + 8] = a[2] + (b[2] - a[2]) * t; T[o + 9] = .58 + .42 * t;
        }
      }
      const at = (j, i) => { const p = (j * slices + (i === slices ? 0 : i)) * 10; this.vertex(T[p], T[p + 1], T[p + 2], T[p + 3], T[p + 4], T[p + 5], T[p + 6], T[p + 7], T[p + 8], T[p + 9]); }; this.ensure(slices * stacks * 6);
      // Nobody ever sees a crown or a heap from below: the underside stays open.
      for (let j = 0; j < stacks - 1; j++) for (let i = 0; i < slices; i++) { if (j < stacks - 1) { at(j, i); at(j + 1, i); at(j + 1, i + 1); } if (j > 0) { at(j, i); at(j + 1, i + 1); at(j, i + 1); } }
    }
    /* Broken plate: a polygon with a splintered rim, the wall with its windows in front, plaster behind and the
       coarse core around it. Turned by roll, tilt and yaw. uv gives the piece of facade it was torn from. */
    shard(x, y, z, w, h, t, yaw, tilt, roll, { mat = MAT.matte, color, back = '#c9bda3', core = '#a08c74', seed = 0, side = 0, uv = [0, 0], n = 6, rough = .4, soot = 40, power = 0 }) {
      const cy = Math.cos(yaw), sy = Math.sin(yaw), ct = Math.cos(tilt), st = Math.sin(tilt), cr = Math.cos(roll), sr = Math.sin(roll), h0 = x * .71 + z * .37 + y * .13 + seed, rim = [];
      const turn = (X, Y, Z) => { const a = X * cr - Y * sr, b = X * sr + Y * cr, e = b * ct - Z * st, f = b * st + Z * ct; return [a * cy + f * sy, e, -a * sy + f * cy]; }, at = (X, Y, Z) => { const p = turn(X, Y, Z); return [x + p[0], y + p[1], z + p[2]]; };
      for (let i = 0; i < n; i++) { const a = (i + .5 + (hash(h0 + i * 3.7) - .5) * .7) * 2 * Math.PI / n, c = Math.cos(a), q = Math.sin(a), m = Math.max(Math.abs(c), Math.abs(q)), k = 1 - rough * hash(h0 + i * 7.9); rim.push([c / m * k * w / 2, q / m * k * h / 2]); }
      const front = turn(0, 0, 1), behind = front.map(v => -v), face = rgb(color), inner = rgb(back), edge = rgb(core), flag = this.flag, put = (p, m, c, ao, u = 0, v = 0) => this.vertex(...p, ...m, ...c, ao, u, v); this.ensure(n * 12);
      this.surface(mat, seed, soot, power); if (mat >= MAT.facade) this.flag = side;
      for (let i = 0; i < n; i++) { const a = rim[i], b = rim[(i + 1) % n]; put(at(0, 0, t / 2), front, face, 1, uv[0] + w / 2, uv[1] + h / 2); put(at(a[0], a[1], t / 2), front, face, .85, uv[0] + w / 2 + a[0], uv[1] + h / 2 + a[1]); put(at(b[0], b[1], t / 2), front, face, .85, uv[0] + w / 2 + b[0], uv[1] + h / 2 + b[1]); }
      this.surface(MAT.matte, 0, soot * .6); this.flag = flag;
      for (let i = 0; i < n; i++) {
        const a = rim[i], b = rim[(i + 1) % n], d = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, m = turn((b[1] - a[1]) / d, (a[0] - b[0]) / d, 0), A = at(...a, t / 2), B = at(...b, t / 2), C = at(b[0] * .94, b[1] * .94, -t / 2), D = at(a[0] * .94, a[1] * .94, -t / 2), tone = i % 2 ? edge : edge.map(v => v * .84);
        put(at(0, 0, -t / 2), behind, inner, .8); put(C, behind, inner, .7); put(D, behind, inner, .7);
        for (const p of [A, D, C, A, C, B]) put(p, m, tone, .8);
      }
    }
    lamp(x, y, z, w, h, d, color) { const m = this.mat; this.mat = MAT.lamp; this.box(x, y, z, w, h, d, color, 63, 1); this.mat = m; }
    // Translucent warm fan on the ground; opacity lives in the occlusion channel.
    lightPool(x, y, z, rx, rz, color = '#ffd596') {
      const k = rgb(color), m = this.mat; this.mat = MAT.pool;
      for (let i = 0; i < 12; i++) {
        const a = i * Math.PI / 6, b = (i + 1) * Math.PI / 6;
        this.vertex(x, y, z, 0, 1, 0, ...k, 1); this.vertex(x + Math.cos(b) * rx, y, z + Math.sin(b) * rz, 0, 1, 0, ...k, 0); this.vertex(x + Math.cos(a) * rx, y, z + Math.sin(a) * rz, 0, 1, 0, ...k, 0);
      }
      this.mat = m;
    }
    // The beam under a street lamp: bright at the head, gone before it reaches the ground.
    lightCone(x, y, z, head, r, color = '#ffd596') {
      const k = rgb(color), m = this.mat; this.mat = MAT.pool; this.ensure(15);
      for (let i = 0; i < 5; i++) { const a = i * 1.2566, b = a + 1.2566, foot = y + (head - y) * .12; this.vertex(x, head, z, 0, 1, 0, ...k, .62); this.vertex(x + Math.cos(b) * r, foot, z + Math.sin(b) * r, 0, 1, 0, ...k, 0); this.vertex(x + Math.cos(a) * r, foot, z + Math.sin(a) * r, 0, 1, 0, ...k, 0); }
      this.mat = m;
    }
    line(a, b, width, color, end = width) {
      const direction = norm([b[0] - a[0], b[1] - a[1], b[2] - a[2]]);
      const side = norm(cross(direction, Math.abs(direction[1]) > .95 ? [1, 0, 0] : [0, 1, 0])), up = cross(direction, side);
      const corner = (p, s, t, w) => [p[0] + (side[0] * s + up[0] * t) * w / 2, p[1] + (side[1] * s + up[1] * t) * w / 2, p[2] + (side[2] * s + up[2] * t) * w / 2];
      const ring = [[1, 1], [-1, 1], [-1, -1], [1, -1]];
      for (let i = 0; i < 4; i++) { const p = ring[i], q = ring[(i + 1) % 4]; this.quad(corner(a, ...p, width), corner(b, ...p, end), corner(b, ...q, end), corner(a, ...q, width), color); }
    }
    sphere(x, y, z, radius, color, glow = false) { const m = this.mat; if (glow) this.mat = MAT.glow; this.blob(x, y, z, radius, radius, radius, color, 14, 8); this.mat = m; }
    // Copy with all triangles grouped by bucket; every filled bucket reports its range and extent.
    bucketed(buckets, bucketOf, traced = false) {
      const triangles = this.count / 3, key = new Uint16Array(triangles), at = new Uint32Array(buckets + 1), F = this.f32, parts = [];
      for (let t = 0; t < triangles; t++) { const o = t * 3 * STRIDE, k = key[t] = bucketOf(layerOf(this.u8[o + 24], this.i8[o + 15]), F[t * 21], F[t * 21 + 2]); at[k + 1]++; }
      for (let k = 0; k < buckets; k++) { if (at[k + 1]) parts.push({ bucket: k, first: at[k] * 3, count: at[k + 1] * 3, lo: [Infinity, Infinity, Infinity], hi: [-Infinity, -Infinity, -Infinity] }); at[k + 1] += at[k]; }
      const out = new Uint32Array(triangles * 21), from = this.u32, slot = [], source = traced ? new Uint32Array(triangles) : null; for (const p of parts) slot[p.bucket] = p;
      for (let t = 0; t < triangles; t++) {
        if (source) source[at[key[t]]] = t; const to = at[key[t]]++ * 21, start = t * 21, { lo, hi } = slot[key[t]];
        for (let i = 0; i < 21; i++) out[to + i] = from[start + i];
        for (let i = 0; i < 21; i += 7) for (let a = 0; a < 3; a++) { const v = F[start + i + a]; if (v < lo[a]) lo[a] = v; if (v > hi[a]) hi[a] = v; }
      }
      return { bytes: new Uint8Array(out.buffer), parts, source };
    }
    // Copies another mesh, turned about the vertical axis (heading 0 faces +z).
    appendMoved(mesh, x, y, z, heading = 0, scale = 1) {
      const n = mesh.count, c = Math.cos(heading), s = Math.sin(heading);
      this.ensure(n);
      const F = this.f32, G = mesh.f32, N = this.i8, M = mesh.i8, U = this.u32, V = mesh.u32;
      let f = this.count * 7, o = this.count * STRIDE;
      for (let i = 0; i < n; i++, f += 7, o += STRIDE) {
        const g = i * 7, q = i * STRIDE, X = G[g] * scale, Z = G[g + 2] * scale;
        F[f] = x + X * c + Z * s; F[f + 1] = y + G[g + 1] * scale; F[f + 2] = z - X * s + Z * c;
        const A = M[q + 12], C = M[q + 14];
        N[o + 12] = A * c + C * s; N[o + 13] = M[q + 13]; N[o + 14] = -A * s + C * c; N[o + 15] = M[q + 15];
        U[f + 4] = V[g + 4]; U[f + 5] = V[g + 5]; U[f + 6] = V[g + 6];
      }
      this.count += n;
    }
  }
  /* ---- Shaders. Every surface family has its own small program; night and rain are compile-time variants,
     so a sunny noon never pays for street lamps or puddles. ---- */
  const cityVertex = sky => `
    attribute vec3 aPosition;attribute vec4 aNormal,aColor;attribute vec2 aUV;attribute vec4 aExtra;
    uniform mat4 uMatrix,uLightMatrix,uDark;uniform float uTime,uCloudShade;uniform vec3 uEye,uCenter,uFog,uSky,uGlow,uHalo;uniform vec4 uHaze;uniform vec3 uMist;uniform vec2 uBreeze;
    varying vec4 vPlace,vShade,vFacing,vColor,vExtra,vHaze;
    #if defined(FACADE)||defined(SURFACE)
    varying vec4 vPick,vMap;
    #endif
    #ifdef LAND
    uniform vec4 uLandFrame;
    #endif
    ${sky}
    void main(){
      vec3 p=aPosition,n=normalize(aNormal.xyz);float mat=aExtra.x;vec2 uv=aUV/32.0;
      #ifdef SOLID
      if(mat>6.5&&mat<7.5)p.xz+=uBreeze*(sin(uTime*1.7+p.x*.06+p.z*.05)+.5*sin(uTime*3.9+p.x*.21))*clamp((p.y-9.0)*.02,0.0,.45);
      #endif
      vec3 away=uEye-p;float dist=length(away);away/=dist;
      float haze=smoothstep(uHaze.x,uHaze.y,length(p.xz-uCenter.xz))*uHaze.z;
      // Mist lies in layers: it starts behind whatever the camera looks at, fills the streets first and leaves
      // roofs and towers standing out of it, one row paler than the next.
      float low=exp(-max(0.0,p.y)/uMist.z);
      haze=max(haze,min(.90,1.0-exp(-max(0.0,dist-uMist.y)*uMist.x*(.26+1.25*low))));
      vHaze=vec4(hazeColor(away),haze);
      vPlace=vec4(p,uv.x);
      vShade=vec4((uLightMatrix*vec4(p+n*1.3,1.0)).xyz*.5+.5,uv.y);
      // Cloud shadows drift over town and country; they are large enough to live on the vertices.
      vec2 drift=p.xz*.0062+uTime*vec2(-.021,-.009);
      vFacing=vec4(n,1.0-.5*uCloudShade*smoothstep(.35,.95,sin(drift.x+1.3*sin(drift.y*.7))*sin(drift.y*1.3+.9*sin(drift.x*.6))));
      vColor=aColor;vExtra=vec4(aExtra.xy,aExtra.zw/255.0);
      #if defined(FACADE)||defined(SOLID)
      // Blocks without power: windows, lamps and signs in these rectangles stay dark.
      float off=0.0;for(int i=0;i<4;i++){vec4 r=uDark[i];off=max(off,step(r.x,p.x)*step(p.x,r.z)*step(r.y,p.z)*step(p.z,r.w));}
      if(mat==1.0||mat==4.0)vColor.rgb*=1.0-.84*off;
      #ifdef FACADE
      vExtra.w*=1.0-off;
      #endif
      #endif
      #ifdef FACADE
      // Window opening per style in fractions of a storey: left, right, sill, lintel.
      float s=mat-20.0;vExtra.x=s;
      vPick=vec4(.05,.95,.30,.82);vMap=vec4(.38,.45,.47,.9);
      if(s>.5)vPick=vec4(.27,.73,.21,.77),vMap=vec4(.86,.83,.74,.9);
      if(s>1.5)vPick=vec4(.22,.78,.17,.96),vMap=vec4(.72,.60,.38,.9);
      if(s>2.5)vPick=vec4(.13,.87,.27,.77),vMap=vec4(.86,.83,.74,.9);
      if(s>3.5)vPick=vec4(.025,.975,.05,.97),vMap=vec4(aColor.rgb*.80+.06,.25);
      if(s>4.5)vPick=vec4(.10,.90,.40,.80),vMap=vec4(.34,.40,.40,.7);
      if(s>5.5)vPick=vec4(.36,.64,.24,.80),vMap=vec4(.40,.38,.33,.8);
      // The form of a bay (see FORM) replaces the opening of the style.
      float code=floor(aNormal.w*127.0+.5),form=floor(code*.25+.01);
      if(form>.5){
        vMap.w=1.0;
        if(form<1.5)vPick=vec4(-.1,1.1,.33,.86),vMap=vec4(.30,.34,.35,.9);
        else if(form<2.5)vPick=vec4(.17,.83,-.1,1.1),vMap=vec4(.30,.32,.32,1.1);
        else if(form<3.5)vPick=vec4(.015,.985,.035,.985),vMap=vec4(aColor.rgb*.55+.10,.3);
        else if(form<4.5)vPick=vec4(.05,.95,.14,.90);
        else if(form<5.5)vPick=vec4(.31,.69,.34,.74);
        else if(form<6.5)vPick=vec4(.13,.87,.17,.83);
        else if(form<7.5)vPick=vec4(2.0,3.0,2.0,3.0);
        else if(form<8.5)vPick=vec4(.04,.96,.05,.93);
        else if(form<9.5)vPick=vec4(.12,.88,.01,.86),vMap=vec4(.24,.26,.26,3.4);
        else if(form<10.5)vPick=vec4(.22,.78,.05,.87);
        else if(form<11.5)vPick=vec4(.08,.56,.18,.84);
        else if(form<12.5)vPick=vec4(.12,.88,.13,.90),vMap=vec4(.25,.30,.30,1.1);
        else if(form<13.5)vPick=vec4(.17,.83,.16,.84),vMap=vec4(.32,.33,.31,1.3);
        else if(form<14.5)vPick=vec4(.24,.76,.12,.90);
        else if(form<15.5)vPick=vec4(.14,.86,-.1,1.1),vMap=vec4(.55,.57,.55,.7);
        else if(form<16.5)vPick=vec4(.13,.87,.13,.88),vMap=vec4(.30,.31,.30,2.2);
        else vPick=vec4(2.0,3.0,2.0,3.0);
      }
      vExtra.x=s+8.0*form;vExtra.w=vExtra.w*.98+.01;vExtra.y+=(code-4.0*form)*.0625;
      #endif
      #ifdef SURFACE
      // asphalt, paving, roof, clay tile; lawns select none of them.
      vPick=vec4(step(abs(mat-9.0),.4),step(abs(mat-15.0),.4),step(abs(mat-12.0),.4),step(abs(mat-13.0),.4));
      vMap=vec4(mix(p.xz+vPick.z*aExtra.y*3.7,uv*vec2(1.0,1.6),vPick.w)/64.0,vPick.x*.85+vPick.y*.5+vPick.z*.75,vPick.z);
      #endif
      #ifdef LAND
      vShade.w=(p.z-uLandFrame.y)*uLandFrame.w;vPlace.w=(p.x-uLandFrame.x)*uLandFrame.z;
      #endif
      gl_Position=uMatrix*vec4(p,1.0);
    }`;
  const cityFragment = sky => `
    precision highp float;
    uniform vec3 uSun,uHalo,uAmbient,uDirect,uFog,uSky,uGlow,uEye,uUp;
    uniform vec4 uFlash,uBananaLight,uActorLight0,uActorLight1,uFire0,uFire1,uHeightMap;
    uniform float uTime,uFlashRadius,uActorGlow,uWindowRate,uSeed,uShadowEnabled,uArtificial,uWet,uSnow,uShadowSize,uFade;uniform vec4 uWake;
    uniform sampler2D uShadowMap,uNoise,uHeights,uWall,uFloor,uDice,uLand;
    #ifdef LAND
    uniform vec4 uLandFrame;
    #endif
    varying vec4 vPlace,vShade,vFacing,vColor,vExtra,vHaze;
    #if defined(FACADE)||defined(SURFACE)
    varying vec4 vPick,vMap;
    #endif
    ${sky}
    // Cheap mirror image of the sky dome for glass and water films.
    vec3 mirrorColor(vec3 d){float h=clamp(d.y*1.25,0.0,1.0),s=max(0.0,dot(d,uHalo));s*=s;s*=s;return mix(uFog,uSky,h*(2.0-h))+uGlow*(s*s*.30);}
    float lit(vec2 uv,float z){vec2 d=texture2D(uShadowMap,uv).rg;return step(z,d.x+d.y/255.0);}
    float sunlit(float facing){
      float z=vShade.z-.0004-.0016*(1.0-facing)*(1.0-facing);
      #if defined(LAND)
      float v=lit(vShade.xy,z);
      #else
      // Four taps weighted by position give a soft, stable edge for the price of a small kernel.
      vec2 p=vShade.xy*uShadowSize-.5,f=fract(p);p=(floor(p)+.5)/uShadowSize;float e=1.0/uShadowSize;
      float v=smoothstep(.0,1.0,mix(mix(lit(p,z),lit(p+vec2(e,0.0),z),f.x),mix(lit(p+vec2(0.0,e),z),lit(p+vec2(e,e),z),f.x),f.y));
      #endif
      vec2 q=abs(vShade.xy-.5);return max(v,max(step(.5,max(q.x,q.y)),1.0-uShadowEnabled));
    }
    vec3 nearLight(vec4 source,vec3 tint,vec3 n,float reach){
      vec3 delta=source.xyz-vPlace.xyz;float d=length(delta),f=max(0.0,1.0-d/reach);
      return tint*(source.w*f*f*(.25+.75*max(0.0,dot(n,delta)/max(d,.01))));
    }
    // Blurred roof heights darken street canyons and the feet of tall neighbours.
    float surround(vec3 n){return texture2D(uHeights,(vPlace.xz+n.xz*9.0-uHeightMap.xy)*uHeightMap.zw).r*256.0;}
    vec3 lamps(vec3 n,float around){
      // Firelight reaches only faces that look at the blast and never bleaches a wall.
      vec3 blast=uFlash.xyz-vPlace.xyz;float far=length(blast),flash=max(0.0,1.0-far/uFlashRadius);
      vec3 l=vec3(1.0,.56,.24)*(flash*flash*uFlash.w*(.12+.88*max(0.0,dot(n,blast)/max(far,.01))))+nearLight(uBananaLight,vec3(1.0,.73,.25),n,42.0);
      #ifdef NIGHT
      l+=uArtificial*(vec3(1.0,.66,.36)*(.62*exp(-max(0.0,vPlace.y-4.0)/23.0)*smoothstep(3.0,26.0,around))+nearLight(uFire0,vec3(1.0,.42,.13),n,125.0)+nearLight(uFire1,vec3(1.0,.42,.13),n,125.0)+nearLight(uActorLight0,vec3(1.0,.70,.44),n,92.0)+nearLight(uActorLight1,vec3(.66,1.0,.76),n,92.0));
      #endif
      return l;
    }
    #ifdef SNOW
    // Snow settles on whatever faces the sky; hold tells how well a surface keeps it.
    float cover(float up,float hold,float ragged){return uSnow*hold*smoothstep(.30,.72,up+(ragged-.5)*.55);}
    #endif
    // Red fades first in the distance: aerial perspective without a second fog colour.
    void finish(vec3 color,float haze){
    #ifdef NIGHT
    // One exposure for walls, windows, lamps and streets: shadows are lifted, everything bright rolls off alike.
    color*=1.0+.95*uArtificial;float top=max(color.r,max(color.g,color.b));color*=mix(1.0,(1.0+top*.16)/(1.0+top*.62),uArtificial);
    // Rain: cool shadows against warm lights instead of one brown.
    float soaked=uArtificial*uWet;color*=mix(vec3(1.0),mix(vec3(.86,1.0,1.24),vec3(1.10,1.02,.90),smoothstep(.10,.46,top)),soaked);
    #else
    float soaked=0.0;
    #endif
    float day=1.0-.85*uArtificial,grey=dot(color,vec3(.30,.59,.11));color=max(vec3(0.0),mix(vec3(grey),color,1.0+.20*day));vec3 curve=min(color,vec3(1.0));color=mix(color,curve*curve*(3.0-2.0*curve),.42*day);vec3 h=vec3(haze*(1.10-.10*haze),haze*(1.16-.16*haze),haze*(1.30-.30*haze));gl_FragColor=vec4(mix(color,vHaze.rgb,h),uFade);}
    #if defined(FACADE)
    float inside(float x,float a,float b,float w){return clamp((x-a)/w+.5,0.0,1.0)*clamp((b-x)/w+.5,0.0,1.0);}
    void main(){
      // Whole facades are drawn here: windows are recessed by a parallax offset, so reveals and sills
      // appear without extra geometry. One storey and one bay measure eight units.
      vec3 n=vFacing.xyz,V=uEye-vPlace.xyz,T=cross(uUp,n);float dist=length(V);V/=dist;
      vec2 uv=vec2(vPlace.w,vShade.w),bay=uv/8.0,cell=floor(bay),f=bay-cell;
      #ifdef GL_OES_standard_derivatives
      vec2 w=clamp(fwidth(bay),.004,1.0);
      #else
      vec2 w=vec2(clamp(dist*.00013,.004,1.0));
      #endif
      float code=floor(vExtra.x+.5),form=floor(code*.125+.01),s=code-8.0*form,tag=floor(vExtra.y+.01),side=floor(fract(vExtra.y+.01)*16.0),soot=vExtra.z,street=step(cell.y,.5)*step(s,4.5)*step(form,.5),mall=step(abs(form-9.0),.4);
      vec4 dice=texture2D(uDice,(cell+vec2(tag*7.0+side*17.0+uSeed,tag*3.0+side*5.0))/64.0+.0078),house=texture2D(uDice,vec2(tag/64.0,.5)+.0078);
      vec4 streak=texture2D(uNoise,uv*vec2(.047,.0085)+house.xy);
      vec4 weave=texture2D(uWall,uv/32.0);
      // Brick, stone, precast panels and corrugated sheet each carry their own joints and wear.
      vec4 kind=vec4(step(abs(s-1.0),.4)+step(5.5,s)*.7,step(abs(s-2.0),.4)+step(s,.4)*.45,step(abs(s-3.0),.4),step(abs(s-5.0),.4));
      vec3 wall=vColor.rgb*(1.0+dot(weave-.5,kind)*1.05)*(.80+.34*streak.r);
      wall*=1.0-.20*exp(-vPlace.y*.16)-.10*(1.0-street)*inside(f.x,vPick.x+.04,vPick.y-.04,w.x)*(1.0-smoothstep(0.0,vPick.z,f.y))*streak.a*2.0;
      // Age: rain draws dark runs down old walls, single panels have been replaced or bleached.
      float age=house.w*house.w,run=texture2D(uNoise,vec2(uv.x*.21+house.x*7.0,uv.y*.011+house.y)).r;
      wall*=(1.0-(.03+.24*age)*smoothstep(.50,.80,run)*(1.0-.5*street))*(1.0+(dice.y-.5)*(.05+.13*kind.z+.05*kind.x));wall=mix(wall*1.07,wall*vec3(1.05,.97,.86),age*.5*streak.g);
      vec4 r=vPick;float depth=vMap.w;
      /* Every house has its own bay rhythm (the same numbers place piers and oriels, see relief()): groups of two to
         four bays, the middle one wider, narrower, paired or a loggia. */
      float beat=2.0+mod(tag,3.0),step1=mod(cell.x,beat),accent=step(abs(step1-floor(beat*.5)),.1)*(1.0-street),habit=mod(floor(tag/3.0),4.0),arch=0.0,loggia=0.0;
      if(form>.5){
        arch=mall*2.0+step(abs(form-14.0),.4);loggia=step(abs(form-8.0),.4);
        if(abs(form-11.0)<.4)r.xy+=.36*mod(cell.x+cell.y,2.0);
        if(abs(form-13.0)<.4){if(mod(cell.y,2.0)<.5)r.w=1.1;else r.z=-.1;}
      }
      else if(s<.5){if(habit<1.5){r.x=step1<.5?.10:-.1;r.y=step1>beat-1.5?.90:1.1;}}
      else if(s<3.5){
        if(s>2.5&&habit>1.5)loggia=accent;
        else if(habit<.5)r.xy=mix(r.xy,vec2(.11,.89),accent);
        else if(habit<1.5)r=mix(r,vec4(.35,.65,.36,.68),accent);
        else if(habit<2.5)r.xy+=(mod(cell.x,2.0)<.5?.12:-.12)*step(s,2.5);
        else r.z=mix(r.z,.07,accent);
        arch=(1.0-street)*(kind.x*step(mod(tag,5.0),1.5)+step(1.5,s)*step(s,2.5)*step(cell.y,1.5));
      }
      // No two houses share one window: width, sill and head differ, here and there sits a small one (bath, stairs).
      float plain=(1.0-street)*(1.0-loggia)*step(form,.5)*step(s,3.5);
      if(plain>.5){r+=vec4(-(house.x-.5)*.13,(house.x-.5)*.13,(house.y-.5)*.12,(house.z-.5)*.10);
        float small=step(.5,s)*step(.87,fract(house.w*5.0+dice.w*.6+step1*.37));r=mix(r,vec4(.36,.64,.42,.76),small);
        r.w=min(r.w,.90);r.z=max(r.z,.06);depth*=1.35;}
      r=mix(r,vec4(.04,.96,.05,.93),loggia);depth+=2.6*loggia;
      float bend=(f.x*2.0-r.x-r.y)/(r.y-r.x);r.w-=arch*.15*min(1.0,bend*bend);
      float lintel=inside(f.x,r.x-.07,r.y+.07,w.x)*(inside(f.y,r.w,r.w+.10,w.y)+inside(f.y,r.z-.07,r.z,w.y))*kind.x*step(s,2.0);
      wall=mix(wall,vec3(.80,.75,.64)*(.8+.3*streak.a),lintel*.72);
      // Plaster has been patched, on old houses the bricks show through; each house has its own cast.
      wall*=mix(vec3(1.09,.99,.88),vec3(.92,1.0,1.07),house.y);
      if(plain>.5){vec4 blot=texture2D(uNoise,uv*vec2(.017,.021)+house.zw);
        float mend=smoothstep(.555,.575,blot.g+(weave.x-.5)*.05),bare=smoothstep(.63,.645,blot.b+(weave.x-.5)*.08)*step(.35,house.w)*step(.5,s)*step(s,2.5);
        wall*=1.0+mend*(house.x>.5?.13:-.15);
        float course=fract(uv.y*1.1),brick=max(step(course,.16),step(fract(uv.x*.55+.5*mod(floor(uv.y*1.1),2.0)),.08));wall=mix(wall,mix(vec3(.50,.27,.19),vec3(.62,.55,.46),brick*step(w.x,.05))*(.75+.5*weave.x),bare*.75);
        // Raised surround, a pale sill and the shadow it throws on the wall.
        float trim=step(.45,house.z)*inside(f.x,r.x-.055,r.y+.055,w.x)*inside(f.y,r.z-.02,r.w+.06,w.y);wall=mix(wall,wall*1.22+.03,trim);
        float wide=inside(f.x,r.x-.08,r.y+.08,w.x);wall=mix(wall,wall*1.25+.05,wide*inside(f.y,r.z-.06,r.z,w.y));wall*=1.0-.42*wide*inside(f.y,r.z-.17,r.z-.06,w.y+.05);
      }
      // Shop fronts with a coloured fascia above the glass.
      float shop=street*(1.0-kind.z),door=shop*step(beat-1.5,step1);
      vec4 trade=vec4(0.0);
      if(shop>.5){
      trade=texture2D(uDice,vec2(floor(cell.x/beat)*3.0+tag,side*9.0+3.0)/64.0+.0078);
      r=mix(r,mix(vec4(.05,.95,.12,.68),vec4(.26,.74,.01,.70),door),shop);depth+=.4*shop;
      vec3 fascia=mix(mix(vec3(.60,.27,.21),vec3(.16,.36,.38),step(.25,trade.x)),mix(vec3(.70,.52,.22),vec3(.22,.27,.36),step(.75,trade.x)),step(.5,trade.x));
      wall=mix(wall,mix(vColor.rgb*.72,fascia,inside(f.y,.72,.93,w.y)*.92),shop);
      // Lettering is only hinted at.
      wall=mix(wall,vec3(.93,.88,.74),shop*(1.0-door)*inside(f.y,.78,.87,w.y)*step(.45,fract(f.x*7.0+trade.y*9.0))*inside(f.x,.16,.84,w.x)*step(w.x,.12)*.8);
      }
      vec2 view=vec2(dot(V,T),dot(V,uUp))/max(dot(V,n),.24),g=f-view*depth/8.0;
      // Sheds and watch towers have only a few openings.
      float open=1.0-step(4.5,s)*step(s,5.5)*step(form,.5)*step(dice.w,.52)-step(5.5,s)*max(step(mod(cell.x+floor(cell.y*.5),2.0),.5),step(cell.y,.5));
      float hole=inside(f.x,r.x,r.y,w.x)*inside(f.y,r.z,r.w,w.y)*max(0.0,open),pane=hole*inside(g.x,r.x,r.y,w.x)*inside(g.y,r.z,r.w,w.y);
      // Loggias: a railing in front, the glazed door of the flat deep in the shade.
      if(loggia>.5){
      float rail=loggia*inside(f.x,.03,.97,w.x)*inside(f.y,.03,.40,w.y);
      pane*=1.0-loggia*(1.0-inside(g.x,.16,.80,w.x)*inside(g.y,.05,.80,w.y));hole*=1.0-rail;pane*=1.0-rail;
      wall=mix(wall,mix(vColor.rgb*vec3(1.10,1.06,.98),mix(vec3(.66,.42,.32),vec3(.36,.50,.48),step(.5,house.z)),.72)*(.86+.14*step(.5,fract(f.x*9.0))),rail);
      }
      if(form>16.5)wall=vColor.rgb*mix(.50,1.0,mix(.55,step(.45,fract(uv.x*.42)),step(w.x,.14)));
      if(form>1.5){
        if(form<2.5||abs(form-13.0)<.4){ // Panels between the storeys of a continuous strip, the sash of a tall window.
          float base=form<2.5?.26:.30*step(.5,mod(cell.y,2.0)),panel=hole*step(.01,base)*inside(f.y,-.2,base,w.y);wall=mix(wall,mix(vMap.rgb*1.5,vColor.rgb*.8,.45)*(.84+.3*streak.a),panel);pane*=1.0-panel;hole*=1.0-panel*.7;
        }
        else if(form<4.5&&form>3.5){wall=mix(wall,vColor.rgb*(.34+.42*smoothstep(.1,.9,fract(f.y*8.0)))*(.8+.4*dice.y),hole);hole*=.55;pane=0.0;}
        else if(form>5.5&&form<6.5){float post=inside(f.x,.445,.555,w.x);hole*=1.0-post;pane*=1.0-inside(g.x,.445,.555,w.x);}
        else if(form>9.5&&form<10.5){float rail=hole*inside(f.y,.05,.37,w.y)*mix(.5,max(step(.34,f.y),step(.5,fract(f.x*13.0))),step(w.x,.05));wall=mix(wall,vec3(.17,.20,.20),rail);pane*=1.0-rail;hole*=1.0-rail;}
      }
      // A closed shop hides behind its shutter.
      if(shop*(1.0-door)*step(.84,trade.w)>.5){wall=mix(wall,vec3(.50,.53,.52)*(.80+.24*fract(f.y*13.0)),hole);pane=0.0;hole=0.0;}
      vec2 size=vec2(r.y-r.x,r.w-r.z),q=(g-r.xz)/size;
      float cols=form>11.5&&form<12.5?4.0:form>2.5&&form<3.5?1.0:s>4.5&&form<.5?4.0:2.0,rows=form>11.5&&form<12.5?3.0:1.0,bx=abs(fract(q.x*cols+.5)-.5)/cols*size.x,by=rows>1.5?abs(fract(q.y*rows+.5)-.5)/rows*size.y:abs(q.y-(s>3.5&&s<4.5||form>2.5&&form<3.5?.24:form>14.5&&form<15.5?.5:.56))*size.y;
      float bars=1.0-clamp((min(bx,by+step(s,.5)*step(form,2.5))-.012)/max(w.x,w.y)+.5,0.0,1.0);
      bars=max(bars,1.0-inside(q.x,0.0,1.0,w.x*2.0)*inside(q.y,0.0,1.0,w.y*2.0));
      // Occupancy drifts slowly; a building without power stays dark.
      float lobby=max(max(street,mall),step(abs(form-15.0),.4)),rate=mix(uWindowRate,max(uWindowRate,uArtificial*.82),lobby)*(vExtra.w-.01),turn=fract(dice.x*7.0+uTime/(28.0+dice.y*62.0));
      float broken=smoothstep(.34,.55,soot+(dice.x-.5)*.3),on=smoothstep(0.0,.02,rate-turn)*(1.0-broken);
      #ifdef NIGHT
      // A bang wakes the neighbourhood: lights go on in a wave and out again one after the other.
      on=max(on,step(distance(vPlace.xz,uWake.xy)+dice.w*60.0,uWake.z)*step(dice.y*1.35,uWake.w)*(1.0-broken)*step(.05,vExtra.w)*(1.0-street));
      #endif
      vec3 R=reflect(-V,normalize(n+T*(dice.x-.5)*.05+uUp*(dice.z-.5)*.04));
      float skyline=(.03+.34*texture2D(uNoise,vec2((R.x+R.z*1.7)*.37,house.y)).a)*(1.0-.75*smoothstep(50.0,190.0,vPlace.y));
      vec3 mirror=mix(mirrorColor(R),uAmbient*vec3(.34,.38,.42)+uArtificial*vec3(.10,.07,.04),clamp((skyline-R.y)*9.0,0.0,1.0)*.55);
      float curtain=max(step(3.5,s)*step(s,4.5)*step(form,.5),step(abs(form-3.0),.4)),fresnel=1.0-max(0.0,dot(n,V)),F=.20+.42*curtain+.12*step(s,.5)+.55*fresnel*fresnel*fresnel;
      // Clouds drift over the panes, broken a little differently in every one of them.
      if(R.y>0.0){float cloud=smoothstep(.46,.80,texture2D(uNoise,R.xz/(R.y+.30)*.085+vec2(uTime*.0011,.3)+dice.xy*.012).r);mirror=mix(mirror,(uAmbient+uDirect*.55)*vec3(1.0,1.0,1.02),cloud*.46*smoothstep(0.0,.12,R.y));}
      mirror*=mix(vec3(1.0),.35+vColor.rgb*1.35,curtain*.8);
      float blind=step(.55,dice.x)*(1.0-mall)*smoothstep(0.0,.03,q.y-(.35+.6*dice.y));
      vec3 room=mix(vec3(.13,.17,.19),vec3(.55,.50,.42),blind*.75)*(uAmbient+uDirect*.25);
      // Draped curtains, goods in the shop windows.
      float drape=0.0,goods=0.0;
      if(shop+mall>.5){
        goods=(1.0-door)*step(q.y,.22+.30*fract(floor(q.x*5.0)*.37+trade.y))*step(.16,fract(q.x*5.0));
        room=mix(room,(.25+.75*fract(trade.zxy+floor(q.x*5.0)*vec3(.31,.17,.43)))*(uAmbient+uDirect*.35+uArtificial*vec3(.75,.58,.36)),goods*.85);
      } else if(s<3.5&&curtain<.5&&dice.z>.40&&form<14.5){
        float hem=.13+.17*dice.y;drape=1.0-smoothstep(hem,hem+.03,min(q.x,1.0-q.x));
        room=mix(room,mix(vec3(.80,.74,.62),mix(vec3(.62,.36,.30),vec3(.34,.47,.46),step(.6,dice.w)),step(.35,dice.w))*(.80+.20*sin(q.x*70.0))*(uAmbient+uDirect*.3),drape*.9);
      }
      room=mix(room,vColor.rgb*.72*uAmbient,.75*curtain);
      vec3 glass=mix(room,mirror,clamp(F*(1.0-broken)*(1.0-.45*max(drape,goods)),0.0,.92));
      glass+=on*mix(mix(vec3(1.0,.56,.22),vec3(1.0,.84,.56),dice.w),vec3(.52,.74,1.0),step(.90,dice.z)*.75)*((.70+.30*q.y)*mix(.52+.56*dice.y,.30+1.25*dice.y*dice.y,uArtificial)*(1.0-.34*blind)*(1.0-.45*max(drape,goods*.8))*mix(.30,.95,uArtificial));
      glass*=1.0-.88*broken;
      wall*=mix(1.0,mix(.38,.92,step(g.y,r.z)),hole*(1.0-pane));
      float around=surround(n),ao=vColor.a*(1.0-.58*clamp((around-vPlace.y-2.0)/64.0,0.0,1.0))*(1.0-.30*exp(-max(0.0,vPlace.y-3.0)*.17)),sun=max(0.0,dot(n,uSun)),vis=sunlit(sun)*step(.001,sun);
      vec3 light=uAmbient*((.90+.10*n.y)*ao)+uDirect*(sun*vis*vFacing.w)+lamps(n,around);
      #ifdef SNOW
      wall=mix(wall,vec3(.90,.93,.98),uSnow*step(.001,open)*inside(f.x,r.x-.03,r.y+.03,w.x)*inside(f.y,r.z-.035,r.z+.02+.03*dice.w,w.y)*.92);
      #endif
      vec3 color=mix(wall,vMap.rgb,bars*pane*.9)*light;
      float spark=max(0.0,dot(R,uSun));spark*=spark;spark*=spark;spark*=spark;spark*=spark;spark*=spark;spark*=spark;
      // The recess casts a short shadow over the top of the pane.
      vec2 slant=vec2(dot(uSun,T),dot(uSun,uUp))/max(dot(uSun,n),.28)*depth/8.0;float lit=inside(g.x+slant.x,r.x,r.y,w.x+.02)*inside(g.y+slant.y,r.z,r.w,w.y+.02);
      glass*=(1.0-.30*inside(q.y,.84,1.2,w.y*2.0))*mix(1.0,.42+.58*lit,(1.0-uArtificial)*vis);glass*=.72+.28*smoothstep(0.0,.16,min(q.x,1.0-q.x));glass+=uDirect*(spark*vis*1.2*(1.0-broken))+light*.05;
      color=mix(color,glass,pane*(1.0-bars*.92));
      #ifdef NIGHT
      color+=on*uArtificial*vec3(.42,.27,.12)*((hole-pane)*.8);
      #endif
      float dirt=smoothstep(.16,.92,soot+(streak.r-.5)*.72*step(.02,soot)+(weave.x-.5)*.3);
      finish(color*(1.0-vec3(.70,.72,.74)*dirt),vHaze.a);
    }
    #elif defined(SURFACE)
    void main(){
      vec3 n=vFacing.xyz;
      vec4 tex=texture2D(uFloor,vMap.xy),wide=texture2D(uNoise,vPlace.xz*.0137+vMap.w*.31);
      float lawn=1.0-vPick.x-vPick.y-vPick.z-vPick.w,green=step(vColor.r+.02,vColor.g)*(1.0-vPick.w);
      // Stains and dried puddles gather in the same hollows that shine after rain.
      #ifdef WET
      float hollow=(.18*smoothstep(.46,.60,wide.r)+.82*smoothstep(.565,.60,wide.r+(wide.a-.5)*.05))*vMap.z;
      #else
      float hollow=smoothstep(.50,.72,wide.r)*vMap.z;
      #endif
      vec3 albedo=vColor.rgb*(.45+1.1*(dot(tex,vPick)+lawn*(.30+.4*tex.x)))*(.84+.32*wide.r)*(1.0-.17*hollow);
      albedo=mix(albedo,albedo*mix(vec3(.88,1.0,.80),vec3(1.12,1.04,.86),wide.a),lawn);albedo*=mix(vec3(1.0),vec3(.80,.78,.86),green);albedo=mix(albedo,vec3(dot(albedo,vec3(.33,.50,.17))),.16*green);
      // Roads are mended in rectangles, pavements laid in fields, roofs carry gravel, moss and the rims of dried pools.
      vec4 broad=texture2D(uNoise,vPlace.xz*.0041+vMap.w*vExtra.y*.137);
      vec2 lot=vPlace.xz/vec2(27.0,19.0),cell=floor(lot),in1=lot-cell;vec4 die=texture2D(uDice,cell/64.0+.0078);
      vec2 a1=die.xy*.45,b1=a1+.22+die.yz*.45,edge=min(in1-a1,b1-in1)*vec2(27.0,19.0);float mend=step(.62,die.w)*smoothstep(-.25,.25,min(edge.x,edge.y)),seam=step(.62,die.w)*(1.0-smoothstep(.15,.75,abs(min(edge.x,edge.y))));
      albedo*=1.0-vPick.x*(mend*mix(-.10,.24,die.z)+seam*.22+(broad.r-.5)*.34);
      vec4 slab=texture2D(uDice,floor(vPlace.xz/12.0)/64.0+.0078);albedo*=1.0+vPick.y*((slab.x-.5)*.17+(broad.r-.5)*.34);
      float rim=1.0-smoothstep(.0,.022,abs(wide.r-.57)),moss=smoothstep(.60,.72,broad.a*.5+broad.g*.5);
      albedo*=1.0+vPick.z*((broad.r-.5)*.62-.16*rim+(tex.a-.5)*.22);albedo=mix(albedo,albedo*vec3(.80,.95,.66),vPick.z*moss*.45);
      // Close by, roofs show grit, the seams of the felt and patches of newer tar.
      float near=vPick.z*(1.0-smoothstep(70.0,300.0,distance(uEye,vPlace.xyz)));
      if(near>.01){vec4 grit=texture2D(uNoise,vPlace.xz*.27),pebble=texture2D(uNoise,vPlace.zx*.71+.3);vec2 roll=vPlace.xz/vec2(6.5,31.0),id=floor(roll),fr=roll-id;vec4 sheet=texture2D(uDice,id/64.0+.0078);
        float lap=1.0-smoothstep(.0,.035,min(fr.x,1.0-fr.x)*1.0),end=1.0-smoothstep(.0,.008,abs(fr.y-.15-.7*sheet.x));
        albedo*=1.0+near*((grit.a-.5)*.46+(pebble.r-.5)*.40+(sheet.y-.5)*.15-.24*max(lap,end)-.20*step(.90,sheet.z));}
      float around=surround(n),ao=vColor.a*(1.0-.62*clamp((around-vPlace.y-2.0)/58.0,0.0,1.0)),sun=max(0.0,dot(n,uSun)),vis=sunlit(sun);
      vec3 light=uAmbient*((.84+.16*n.y)*ao)+uDirect*(sun*vis*vFacing.w)+lamps(n,around);
      #ifdef SNOW
      // Traffic keeps the lanes open, feet tread the pavements, roofs and lawns lie under a closed cover.
      float drifted=broad.r*.55+wide.r*.45,slush=smoothstep(.40,.62,drifted),kept=lawn*.96+vPick.x*(.20+.46*slush)+vPick.y*(.58+.34*slush)+vPick.z*(.82+.16*slush)+vPick.w*.80;
      float white=cover(n.y,clamp(kept,0.0,1.0),tex.a*.5+wide.a*.5);albedo=mix(albedo*(1.0-.22*uSnow*vPick.x),vec3(.86,.89,.95)*(.93+.10*wide.a),white);
      #endif
      #ifdef WET
      albedo*=1.0-.30*uWet*vMap.z;
      #endif
      vec3 color=albedo*light;
      #ifdef WET
      vec3 V=normalize(uEye-vPlace.xyz),R=reflect(-V,normalize(n+vec3(wide.g-.5,0.0,wide.b-.5)*.10));float F=uWet*vMap.z*(.08+.80*hollow)*(.42+.58*(1.0-max(0.0,V.y))*(1.0-max(0.0,V.y)));
      color=mix(color,mirrorColor(R)*(1.0-.45*clamp((around-vPlace.y)/120.0,0.0,1.0)),F);
      #ifdef NIGHT
      color+=uArtificial*uWet*vMap.z*vec3(1.0,.60,.27)*(.09+.80*hollow+.22*smoothstep(.44,.62,wide.g))*smoothstep(4.0,40.0,around)*(1.0-.88*smoothstep(5.0,18.0,vPlace.y));
      #endif
      #endif
      float dirt=smoothstep(.12,.80,vExtra.z+(wide.r-.5)*.55+(tex.x-.5)*.3);
      finish(color*(1.0-vec3(.68,.70,.71)*dirt),vHaze.a);
    }
    #elif defined(LAND)
    void main(){
      vec3 n=normalize(vFacing.xyz);
      vec4 fine=texture2D(uNoise,vPlace.xz*.021),wide=texture2D(uNoise,vPlace.xz*.0031),blade=texture2D(uNoise,vPlace.xz*.087+wide.gb);
      // Nothing out here was drawn with a ruler: every edge on the map wanders a few metres.
      vec2 uv=vec2(vPlace.w,vShade.w)+((fine.rg-.5)*15.0+(blade.gb-.5)*5.0)*uLandFrame.zw;vec3 map=texture2D(uLand,uv).rgb;
      float close=1.0-smoothstep(180.0,1500.0,distance(uEye,vPlace.xyz)),ripe=smoothstep(-.03,.10,map.r-map.g),tall=(1.0-smoothstep(.38,.47,dot(map,vec3(.3,.55,.15))))*vColor.a;
      // Rows of corn follow the lie of the land, meadows are tufted; both settle with the distance.
      float turn=floor(wide.a*7.0)*.8+uSeed,row=texture2D(uNoise,vec2(dot(vPlace.xz,vec2(cos(turn),sin(turn)))*.21,dot(vPlace.xz,vec2(-sin(turn),cos(turn)))*.034)).r;
      float sward=mix(blade.a*.62+fine.r*.38,row,ripe*.6)-.5;
      vec3 albedo=mix(vColor.rgb,map,vColor.a);albedo=mix(vec3(dot(albedo,vec3(.33,.50,.17))),albedo,.80)*vec3(.80,.85,.84);
      albedo*=(.84+.20*fine.a+.22*wide.r)*(1.0+sward*(.12+.66*close));albedo*=mix(vec3(1.0),vec3(.90,.83,.78),step(albedo.r+.01,albedo.g))*mix(vec3(1.0),vec3(.66,.70,.92),uArtificial);
      albedo=mix(albedo,albedo*vec3(.82,.93,.84),smoothstep(.46,.70,wide.g)*.8);
      // Hedges, rows of trees and woods, dark on the map, throw their shade away from the sun.
      vec2 off=uSun.xz/max(uSun.y,.26)*uLandFrame.zw;vec3 k=vec3(.3,.55,.15);
      float shade=max(1.0-smoothstep(.38,.47,dot(texture2D(uLand,uv+off*5.0).rgb,k)),.8*(1.0-smoothstep(.38,.47,dot(texture2D(uLand,uv+off*11.0).rgb,k))))*vColor.a*(1.0-.7*tall);
      float sun=max(0.0,dot(n,uSun)),vis=sunlit(sun)*(1.0-.62*shade);albedo*=1.0-.16*shade;
      #ifdef SNOW
      albedo=mix(albedo,vec3(.85,.88,.94)*(.90+.14*fine.a+.12*sward*close),uSnow*(1.0-.62*tall)*(.84+.12*wide.g)*smoothstep(.45,.85,n.y+(fine.r-.5)*.3));
      #endif
      vec3 light=uAmbient*(.80+.20*n.y)+uDirect*(sun*vis*vFacing.w)+lamps(n,0.0);
      finish(albedo*light,vHaze.a);
    }
    #else
    void main(){
      float coat=1.0;float mat=floor(vExtra.x+.5),tag=vExtra.y,haze=vHaze.a,ao=vColor.a,gloss=0.0,wrap=0.0;
      vec3 n=normalize(vFacing.xyz),V=normalize(uEye-vPlace.xyz),albedo=vColor.rgb,emit=vec3(0.0);
      vec4 grain=texture2D(uNoise,vPlace.xz*.031+vPlace.y*.023);
      float around=surround(n);ao*=1.0-.58*clamp((around-vPlace.y-2.0)/64.0,0.0,1.0);
      if(mat==0.0)albedo*=.90+.20*grain.a;
      else if(mat==1.0){emit=albedo*uArtificial*1.18;albedo*=1.0-.5*uArtificial;}
      else if(mat==2.0){gl_FragColor=vec4(albedo,ao*ao*.44*uArtificial*(1.0-haze));return;}
      else if(mat==3.0){gl_FragColor=vec4(mix(albedo*(.90+.12*n.y),vHaze.rgb,haze*.35),uFade);return;}
      else if(mat==4.0){emit=albedo*(.42+.72*uArtificial)*(.94+.10*sin(uTime*2.2+vPlace.x*.13));albedo*=.4;}
      else if(mat==5.0){
        // Coat: locks and single hairs run down the body (uv = around, along); bare skin is smooth leather with a faint shine.
        float fur=tag/255.0;vec2 q=vec2(vPlace.w,vShade.w);
        float lock=texture2D(uNoise,vec2(q.x*.024,q.y*.0055)).a-.5,hair=texture2D(uNoise,vec2(q.x*.083+lock*.04,q.y*.015)).a-.5,strand=lock*.95+hair*1.15;
        n=normalize(n+cross(uUp,n)*(strand*1.3*fur));albedo*=1.0+strand*.62*fur;
        vec3 lie=normalize(n*n.y-uUp+vec3(.001,.0,.0)),H=normalize(V+uSun);float along=dot(lie,H),sheen=max(0.0,1.0-along*along);sheen*=sheen;sheen*=sheen;sheen*=sheen;
        float rim=1.0-max(0.0,dot(n,V));wrap=.35;gloss=.055*(1.0-fur);coat=(1.0+strand*.95*fur)*(.72+.22*n.y+.14*dot(n,uSun));
        // Cloth in the player's colour keeps its full strength in shade, at dusk and in fog.
        float cloth=smoothstep(.40,.62,max(albedo.r,max(albedo.g,albedo.b))-min(albedo.r,min(albedo.g,albedo.b)))*(1.0-fur);coat=mix(coat,1.06+.10*n.y,cloth);
        emit=albedo*cloth*(.68-.16*uArtificial)+albedo*uActorGlow+rim*rim*rim*(albedo*.55+.14)*(.55+uArtificial*.45)*(1.0+strand*fur)+(albedo*.6+.10)*uDirect*(sheen*fur*(.16+.5*max(0.0,hair)));haze*=.45;
      }
      else if(mat==6.0){emit=albedo*.30;wrap=.4;gloss=.10;haze*=.4;}
      else if(mat==7.0){
        // The rim of a crown frays into single tufts and lets the sky through; palm fronds are cut into leaflets.
        // Leaves gather in clusters: a soft, large pattern for light and shade, a fine one for the frayed edge.
        float side=smoothstep(.35,.65,abs(n.x)/(abs(n.x)+abs(n.z)+.001));vec2 q1=vPlace.xy+vPlace.z*vec2(.31,.23),q2=vPlace.zy+vPlace.x*vec2(.27,.19);
        vec4 tuft=mix(texture2D(uNoise,q1*.052),texture2D(uNoise,q2*.052),side),clump=mix(texture2D(uNoise,q1*.017),texture2D(uNoise,q2*.017),side);float open=0.0,leaf=clamp((tuft.a-.5)*1.7+.5,0.0,1.0),bulk=clamp((clump.a-.5)*1.5+.5,0.0,1.0);
        if(tag>.5&&tag<1.5)open=step(leaf*.75+bulk*.25,(.70-abs(dot(n,V)))*1.35);
        else if(tag>1.5&&tag<2.5){float w=abs(vShade.w-4.0);open=step(.42,w)*step(.60,fract(vPlace.w*1.9-w*.55))*step(distance(uEye,vPlace.xyz),520.0);}
        if(open>.5)discard;
        // Sunny tips are warmer and paler, the depth between the clusters is cool and dark.
        float tip=clamp(.72*leaf+.42*bulk+.30*n.y-.10,0.0,1.0);albedo*=mix(vec3(.46,.58,.62),vec3(1.24,1.20,1.0),tip)*(.90+.18*grain.r);wrap=.5;n=normalize(n+(clump.gbr-.5)*.9+(tuft.gbr-.5)*.45);
        float through=max(0.0,dot(-V,uSun));emit=albedo*uDirect*(through*through*through*.35*ao);
      }
      else if(mat==8.0){gloss=.52;albedo*=.55;}
      else if(mat==10.0){
        // Rooms laid open by an explosion: slab edges with floor finish, wallpaper, doors and shelves.
        float level=fract(vPlace.y/8.0),flatness=abs(n.y),slab=max(step(level,.13),step(.95,level))*(1.0-flatness),along=dot(vPlace.xz,vec2(abs(n.z)+.02,abs(n.x)+.03));
        vec4 d=texture2D(uDice,vec2(floor(along/16.0)+floor(vPlace.x/40.0),floor(vPlace.y/8.0)+floor(vPlace.z/40.0)*3.0)/64.0+.0078);
        vec3 paper=mix(mix(vec3(.66,.52,.40),vec3(.44,.56,.54),step(.4,d.x)),mix(vec3(.72,.66,.50),vec3(.62,.42,.38),step(.5,d.y)),step(.6,d.z));
        float bit=fract(along/16.0+d.w),door=step(.12,bit)*step(bit,.30)*step(level,.72)*step(.13,level),shelf=step(.52,bit)*step(bit,.80)*step(.13,level)*step(level,.55)*step(.45,d.w);
        paper*=.88+.12*step(.5,fract(along*.6));paper=mix(paper,vec3(.36,.26,.19),door);paper=mix(paper,mix(vec3(.45,.33,.22),d.zxy*.7+.1,step(.3,fract(along*.9))),shelf);
        albedo=mix(paper*.86,vec3(.70,.67,.60),slab);
        albedo=mix(albedo,mix(vec3(.50,.40,.29),vec3(.48,.47,.44),step(.5,d.x))*(.70+.6*grain.a),step(.5,flatness));
        ao*=mix(.80,1.0,slab)*(.78+.22*level);
        // Some rooms still have power: warm by night, only a hint by day.
        emit=albedo*(vec3(1.0,.72,.42)*(vExtra.w*(.10+.62*uArtificial)*(.45+.55*level))+(uDirect*.34+uAmbient*.20)*(.75+.25*slab));
      }
      else if(mat==14.0){float blink=step(.55,sin(uTime*7.0+tag));emit=albedo*(.25+1.1*blink);haze*=.6;}
      else {gloss=.16;albedo*=.86+.24*grain.a;}
      #ifdef SNOW
      // Not on lamps, fur, bananas, fire or in rooms laid open; crowns of trees carry it on their upper clusters.
      if(mat<.5||mat>6.5&&mat<9.5||mat>10.5&&mat<13.5||mat>14.5){float white=cover(mat==7.0?vFacing.y*.75+(n.y-.2)*.45:vFacing.y,mat==7.0?.86:mat==8.0?.60:.95,grain.a);albedo=mix(albedo,vec3(.87,.90,.96),white);gloss*=1.0-white;}
      #endif
      float sun=max(0.0,(dot(n,uSun)+wrap)/(1.0+wrap)),vis=sunlit(sun);
      vec3 light=uAmbient*((.84+.16*n.y)*ao)+uDirect*(sun*vis*vFacing.w)+lamps(n,around)*(mat==5.0?.35:1.0);
      vec3 color=albedo*light+emit;
      // The apes keep their colour and shading in bright, low sun instead of clipping to white.
      if(mat==5.0){
        vec3 limit=albedo*.98+.03;color=limit*(1.0-exp(-(.72+.6*uArtificial)*color/limit));
        // Sun or moon from behind draws a bright seam along the coat.
        float edge=1.0-max(0.0,dot(n,V)),back=.30+.70*max(0.0,dot(-V,uSun));edge*=edge;color+=(uDirect*.34+vec3(.05,.07,.10)*uArtificial)*edge*edge*back*vis*(.7+tag/255.0*.5);
        // Never as bright as a lamp, or the soft glow of the lens would set the apes on fire.
        float top=max(color.r,max(color.g,color.b))/(.82-.14*uArtificial);top*=top;top*=top;color*=min(1.12,coat)/sqrt(sqrt(1.0+top));
      }
      vec3 R=reflect(-V,n);float f=1.0-max(0.0,dot(n,V)),spark=max(0.0,dot(R,uSun));f*=f;spark*=spark;spark*=spark;spark*=spark;spark*=spark;
      float F=gloss+(1.0-gloss)*f*f*step(.05,gloss)*.7;
      color=mix(color,mirrorColor(R),F)+uDirect*(spark*spark*vis*gloss*1.6);
      float dirt=smoothstep(.12,.80,vExtra.z+(grain.r-.5)*.55+(grain.a-.5)*.3);
      finish(color*(1.0-vec3(.68,.70,.71)*dirt),haze);
    }
    #endif`;
  // Contours, ghosts through walls and light pools need no lighting at all.
  const plainVertex = `
    attribute vec3 aPosition;attribute vec4 aNormal,aColor;uniform mat4 uMatrix,uDark;uniform vec3 uEye;uniform float uOutline;varying vec4 vColor;varying float vFar;
    void main(){vec3 p=aPosition;float d=distance(p,uEye);p+=normalize(aNormal.xyz)*(uOutline*d*mix(.5,1.25,smoothstep(150.0,620.0,d)));vColor=aColor;float off=0.0;for(int i=0;i<4;i++){vec4 r=uDark[i];off=max(off,step(r.x,p.x)*step(p.x,r.z)*step(r.y,p.z)*step(p.z,r.w));}vColor.a*=1.0-off;vFar=d;gl_Position=uMatrix*vec4(p,1.0);}`;
  const plainFragment = `
    precision mediump float;uniform vec4 uTintOnly;uniform float uArtificial;varying vec4 vColor;varying float vFar;
    void main(){
      #ifdef POOL
      gl_FragColor=vec4(vColor.rgb,vColor.a*vColor.a*.56*uArtificial*clamp(1.6-vFar*.0008,0.0,1.0));
      #else
      gl_FragColor=vec4(uTintOnly.r<0.0?vColor.rgb*1.1:uTintOnly.rgb,uTintOnly.a);
      #endif
    }`;
  const families = { facade: 'FACADE', surface: 'SURFACE', land: 'LAND', solid: 'SOLID' };
  const SAMPLERS = { uShadowMap: 0, uNoise: 1, uHeights: 2, uWall: 3, uFloor: 4, uDice: 5, uLand: 6 };
  /* ---- Buildings: merged wall surfaces plus relief that only clings to intact cells ---- */
  const FAMILY = ['facade', 'surface', 'solid', 'solid', 'pool', 'land'], DETAIL = 560, BUDGET = 14, CLOSE = 9, TILES = 28;
  const DIRECTIONS = [[0, 0, 1], [0, 0, -1], [1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0]];
  const styleOf = b => styles.includes(b.style) ? b.style : ['office', 'brick', 'deco', 'block', 'tower'][(b.seed || 0) % 5];
  /* Architecture. FORM names the kinds of bay the facade shader can draw. A design says which kind fills the body of a
     house, where it changes (accent), what stands on the ground (base, rows) and which flat relief lies on it. Every
     style has at least five designs, chosen by the seed of the plot. */
  const FORM = { plain: 0, band: 1, strip: 2, glass: 3, vent: 4, punch: 5, pair: 6, blank: 7, loggia: 8, arcade: 9, french: 10, check: 11, loft: 12, tall: 13, arched: 14, stair: 15, crate: 16, frieze: 17 };
  // Places along a run of bays lo..hi of a storey; k is the length of the run.
  const AT = {
    ends: (u, k) => u === 0 || u === k - 1, mid: (u, k) => k % 2 ? u === k >> 1 : u === k / 2 || u === k / 2 - 1, core: (u, k) => Math.abs(u + .5 - k / 2) < 1.1, wings: (u, k) => Math.abs(u + .5 - k / 2) > k / 2 - 2.1,
    alt: (u, k, y) => (u + y) % 2 === 0, stagger: (u, k, y) => (u + (y % 2) * 2) % 4 < 2, third: (u, k) => u % 3 === 1, rows: (u, k, y) => y % 4 === 2, all: () => true
  };
  const DESIGNS = {
    office: [
      { name: 'crate', body: 'crate', base: 'arcade', piers: [1, .9, 1.6], bands: [1, .8, 1.6], crown: 'slab', tone: ['#ece6d8', .5] },
      { name: 'ribbon', body: 'band', accent: ['ends', 'glass'], base: 'glass', rows: 2, bands: [1, 1.1, .8], crown: 'slab', open: true },
      { name: 'fins', body: 'strip', base: 'arcade', rows: 2, piers: [1, .8, 1.7, 3], crown: 'screen', tone: ['#f0ebe0', .45] },
      { name: 'checker', body: 'check', accent: ['mid', 'stair'], base: 'plain', crown: 'cornice', corner: 2.2 },
      { name: 'giant', body: 'tall', base: 'arcade', piers: [2, 1.5, 1.2], bands: [2, 1.2, 1], crown: 'cornice', stone: true },
      { name: 'classic', body: 'plain', base: 'plain', piers: ['beat', 1, .7], bands: [5, .7, .55], crown: 'cornice', stone: true }
    ],
    brick: [
      { name: 'oriel', body: 'plain', base: 'plain', bands: [4, .7, .55], crown: 'cornice', stone: true, oriels: true },
      { name: 'french', body: 'french', accent: ['ends', 'plain'], base: 'plain', piers: ['ends2', 1.4, .6], crown: 'cornice', stone: true },
      { name: 'mill', body: 'loft', base: 'loft', piers: [1, 1.7, .9], bands: [3, .8, .7], crown: 'cornice', corner: 2.6 },
      { name: 'palazzo', body: 'arched', accent: ['mid', 'loggia'], base: 'arcade', bands: [2, .8, .7], crown: 'cornice', quoins: true, stone: true },
      { name: 'pairs', body: 'pair', accent: ['core', 'french'], base: 'plain', bands: [1, .35, .4], crown: 'cornice', balcony: 'mid', stone: true },
      { name: 'escape', body: 'plain', base: 'plain', bands: [4, .7, .55], crown: 'cornice', escape: true }
    ],
    deco: [
      { name: 'piers', body: 'plain', base: 'arcade', piers: ['beat', 1.3, 1.2, 3.4], bands: [7, .7, .55], crown: 'fins' },
      { name: 'shaft', body: 'pair', accent: ['core', 'strip'], base: 'arcade', rows: 2, piers: ['core', 1.6, 1.5, 4.5], crown: 'fins', corner: 2.4, stone: true },
      { name: 'hotel', body: 'pair', accent: ['rows', 'arched'], base: 'arcade', bands: [4, 1.4, 1.5], crown: 'cornice', quoins: true, balcony: 'mid4' },
      { name: 'order', body: 'tall', base: 'arcade', rows: 2, piers: [1, 1.7, 1.3], bands: [4, 1.3, 1.6], crown: 'cornice' },
      { name: 'zigzag', body: 'strip', accent: ['ends', 'punch'], base: 'arcade', piers: [1, .9, 1, 2.6], bands: [6, 1.6, .7], crown: 'fins', gilt: true }
    ],
    block: [
      { name: 'rows', body: 'french', base: 'plain', balcony: 'full', bands: [1, .5, .4], crown: 'slab' },
      { name: 'loggias', body: 'plain', accent: ['wings', 'loggia'], base: 'plain', corner: 1.4, bands: [3, .7, .5], crown: 'plain' },
      { name: 'stagger', body: 'french', base: 'plain', balcony: 'stagger', crown: 'slab', tone: ['#f2ede2', .5] },
      { name: 'stairs', body: 'punch', accent: ['mid', 'stair'], base: 'plain', balcony: 'ends', crown: 'plain', tinted: true },
      { name: 'slabs', body: 'band', accent: ['ends', 'blank'], base: 'arcade', bands: [1, .9, 1.4], crown: 'slab', tinted: true },
      { name: 'maisonettes', body: 'tall', base: 'plain', balcony: 'second', bands: [2, .8, .7], piers: [2, .9, .8], crown: 'plain' }
    ],
    tower: [
      { name: 'curtain', body: 'glass', base: 'arcade', rows: 2, piers: [2, .5, .45], bands: [4, .5, .4], crown: 'screen', glaze: ['#6d9aa8', .8], open: true },
      { name: 'white', body: 'strip', base: 'arcade', rows: 2, piers: [1, 1, 1.8, 4], crown: 'fins', skin: 'office', tone: ['#efeae0', .75] },
      { name: 'core', body: 'glass', accent: ['core', 'blank'], base: 'glass', rows: 2, bands: [1, .45, .5], piers: ['core', 1, 1.5], crown: 'screen', glaze: ['#58808f', .75], open: true },
      { name: 'braced', body: 'glass', base: 'arcade', rows: 2, brace: true, corner: 1.8, bands: [4, .8, .8], crown: 'plain', glaze: ['#4d5f66', .8] },
      { name: 'terraces', body: 'french', accent: ['core', 'band'], base: 'glass', rows: 2, balcony: 'ends', bands: [1, .8, .7], crown: 'slab', skin: 'block', tone: ['#ece4d4', .55] },
      { name: 'ribbon', body: 'band', base: 'glass', rows: 2, bands: [1, 1.5, 1.1], crown: 'slab', skin: 'office', tone: ['#b9896a', .35] },
      { name: 'grid', body: 'crate', base: 'arcade', rows: 2, piers: [1, 1.1, 1.5], bands: [2, 1.3, 1.5], crown: 'screen', skin: 'office', glaze: ['#c9c0ae', .5] },
      { name: 'brickwork', body: 'loft', accent: ['ends', 'punch'], base: 'arcade', rows: 2, piers: [2, 1.6, 1.4], bands: [3, 1, 1.1], crown: 'cornice', corner: 2.4, skin: 'brick', glaze: ['#a4583f', .72] },
      { name: 'gilded', body: 'strip', accent: ['core', 'pair'], base: 'arcade', rows: 3, piers: [1, 1.1, 1.3, 3.4], bands: [6, 1.6, .8], crown: 'fins', corner: 2.4, gilt: true, skin: 'deco', glaze: ['#cdb68a', .6] },
      { name: 'truss', body: 'glass', accent: ['ends', 'vent'], base: 'arcade', rows: 2, brace: true, corner: 2.2, piers: [2, 1.4, 1.5], bands: [2, 1.2, 1.4], crown: 'plain', glaze: ['#8c4a35', .62] },
      { name: 'sandstone', body: 'tall', accent: ['mid', 'arched'], base: 'arcade', rows: 3, piers: [1, 1.5, 1.2], bands: [4, 1.5, 1.7], crown: 'cornice', quoins: true, skin: 'deco', glaze: ['#d2bd94', .62] },
      { name: 'garden', body: 'french', accent: ['wings', 'loggia'], base: 'glass', rows: 2, balcony: 'stagger', bands: [1, 1, .9], crown: 'slab', skin: 'block', glaze: ['#e9efe4', .7] },
      { name: 'stack', body: 'blank', base: 'loft', rows: b => Math.round(b.ny * .34), crown: 'plain', skin: 'brick', glaze: ['#a65a42', .8], stack: true }
    ],
    warehouse: [{ name: 'shed', body: 'plain', base: 'plain', piers: [2, 1, .8], crown: 'plain' }, { name: 'works', body: 'loft', base: 'plain', piers: [2, 1.4, .8], crown: 'plain', skin: 'brick' }, { name: 'depot', body: 'band', accent: ['alt', 'blank'], base: 'plain', piers: [2, 1, .8], crown: 'plain' }]
  };
  /* Letters as single strokes on a field four wide and six high, the way sign makers bend their tubes. */
  const STROKES = Object.fromEntries(Object.entries({
    A: '00 26 40|12 32', B: '00 06 36 45 44 33 03|33 42 41 30 00', C: '45 36 16 05 01 10 30 41', D: '00 06 26 44 42 20 00', E: '46 06 00 40|03 33', F: '46 06 00|03 33', G: '45 36 16 05 01 10 30 41 43 23', H: '00 06|40 46|03 43', I: '00 06', J: '46 41 30 10 01',
    K: '06 00|46 03 40', L: '06 00 40', M: '00 06 23 46 40', N: '00 06 40 46', O: '10 01 05 16 36 45 41 30 10', P: '00 06 36 45 44 33 03', Q: '10 01 05 16 36 45 41 30 10|22 40', R: '00 06 36 45 44 33 03|23 40', S: '45 36 16 05 04 13 33 42 41 30 10 01', T: '06 46|26 20',
    U: '06 01 10 30 41 46', V: '06 20 46', W: '06 10 24 30 46', X: '00 46|06 40', Y: '06 23 46|23 20', Z: '06 46 00 40', '&': '40 05 16 25 02 01 10 20 42', '-': '13 33'
  }).map(([sign, lines]) => [sign, lines.split('|').flatMap(line => { const p = line.split(' ').map(q => [Number(q[0]), Number(q[1])]); return p.slice(1).map((q, i) => [...p[i], ...q]); })]));
  const WRITTEN = new Map();
  function lettering(word, H) {
    const key = `${word}|${H}`; if (WRITTEN.has(key)) return WRITTEN.get(key);
    const s = H / 6, strokes = []; let x = 0;
    for (const sign of word) {
      if (sign === ' ') { x += 3; continue; } const plain = sign.normalize('NFD'), narrow = plain[0] === 'I';
      for (const [a, b, c, d] of STROKES[plain[0]]) strokes.push([(x + a) * s, b * s, (x + c) * s, d * s]);
      if (plain[1] === '\u0308') for (const dot of [1, 3]) strokes.push([(x + dot - .1) * s, 7.3 * s, (x + dot + .1) * s, 7.3 * s]); else if (plain[1]) strokes.push([(x + 1.6) * s, 6.9 * s, (x + 2.8) * s, 7.7 * s]);
      x += narrow ? 1.7 : 5.7;
    }
    const made = { strokes, width: Math.max(0, x - 1.7) * s }; WRITTEN.set(key, made); return made;
  }
  const colorsOf = tone => ['#ffd27a', '#ff9d7a', '#a8e4e6', '#ffe9b8', '#b9e8ac'][tone];
  // Trades that suit the quarter first, then those found in every one.
  const SHOPS = {
    downtown: ['OPTIKER', 'JUWELIER', 'REISEBÜRO', 'HERRENMODE', 'SCHUHHAUS', 'SUSHI BAR', 'ESPRESSO', 'PARFÜMERIE', 'BUCHLADEN', 'FOTOSTUDIO', 'GALERIE', 'BISTRO'],
    harbor: ['FISCHMARKT', 'HAFENKNEIPE', 'SEGELMACHER', 'FISCHBRATEREI', 'BOOTSBEDARF', 'SEEMANNSHEIM', 'RÄUCHEREI', 'TAUWERK', 'ANGELSHOP', 'KOMBÜSE', 'LOTSENHAUS', 'WERFTKANTINE'],
    oldtown: ['WEINSTUBE', 'ANTIQUARIAT', 'KONDITOREI', 'UHRMACHER', 'GOLDSCHMIED', 'BUCHBINDER', 'TEESTUBE', 'WIRTSHAUS', 'RATSKELLER', 'TÖPFEREI', 'HUTMACHER', 'KUNSTHANDEL'],
    garden: ['GÄRTNEREI', 'BIOLADEN', 'YOGASTUDIO', 'EISDIELE', 'FAHRRÄDER', 'HOFLADEN', 'KINDERLADEN', 'NATURKOST', 'TEELADEN', 'MUSIKSCHULE', 'TIERARZT', 'WOLLE & GARN'],
    industrial: ['KANTINE', 'AUTOTEILE', 'WERKZEUGE', 'SCHLOSSEREI', 'DRUCKEREI', 'BAUSTOFFE', 'SCHREINEREI', 'REIFENDIENST', 'ELEKTROBEDARF', 'IMBISS', 'LACKIEREREI', 'BERUFSMODE']
  }, EVERYWHERE = ['BÄCKEREI', 'APOTHEKE', 'BLUMEN', 'FRISEUR', 'KIOSK', 'METZGEREI', 'PIZZERIA', 'DROGERIE', 'GETRÄNKE', 'SPIELWAREN', 'SCHREIBWAREN', 'REINIGUNG', 'SCHNEIDEREI', 'POSTAMT', 'BANANENBAR', 'OBST & GEMÜSE', 'ZAHNARZT', 'FAHRSCHULE', 'WASCHSALON', 'BUCHHANDLUNG', 'HAUSHALTSWAREN', 'SÜSSWAREN', 'MUSIKHAUS', 'LAMPENLADEN'];
  const BLADES = ['HOTEL', 'KINO', 'BAR', 'CAFÉ', 'THEATER', 'JAZZ', 'PENSION', 'BILLARD', 'TANZ', 'KEGELN'];
  const HOUSES = {
    downtown: ['HOTEL CENTRAL', 'STADTBANK', 'KAUFHAUS', 'GRAND HOTEL', 'STADTRADIO'], harbor: ['HOTEL HAFEN', 'REEDEREI', 'SEEWETTER', 'FÄHREN', 'WERFT'], oldtown: ['HOTEL KRONE', 'BRAUEREI', 'SCHAUSPIEL', 'STADTBLATT'],
    garden: ['PARKHOTEL', 'PLANETARIUM', 'STADTBAD', 'KLINIK'], industrial: ['STAHLWERK', 'GUMMIWERK', 'KRAFTWERK', 'GLASHÜTTE', 'MOTOREN']
  };
  Object.assign(SHOPS, LANDS3D.shops); Object.assign(HOUSES, LANDS3D.houses);
  /* Next-door houses of one style differ in design and coat: every house looks at those built before it. The choice
     follows from the city alone, and is kept by place, since a falling tower is modelled from a copy of its house. */
  const VARIANTS = new Map(), placeOf = b => `${b.x}|${b.z}|${b.seed}`; let varied = null;
  const COAT = b => Math.floor(hash((b.seed || 0) % 5077 + 9.1) * COATS.length);
  // What towers look like in each quarter; a chimney is always one, and a stepped crown asks for stone or gilt.
  const TOWERS = {
    downtown: ['curtain', 'gilded', 'core', 'grid', 'white', 'brickwork'], harbor: ['truss', 'white', 'braced', 'ribbon', 'grid'], oldtown: ['sandstone', 'brickwork', 'gilded'],
    garden: ['garden', 'terraces', 'white', 'curtain'], industrial: ['brickwork', 'truss', 'grid', 'braced']
  }, CROWNED = ['gilded', 'sandstone', 'brickwork', 'grid'];
  Object.assign(TOWERS, LANDS3D.towers);
  const towersOf = (district, form) => { if (form === 'chimney') return ['stack']; const own = TOWERS[district] || TOWERS.downtown, fit = form === 'crown' ? own.filter(n => CROWNED.includes(n)) : own; return fit.length ? fit : own; };
  function diversify(buildings, district) {
    if (!buildings || varied === buildings) return; varied = buildings; VARIANTS.clear(); const done = [];
    const first = buildings[0]?.seed || 0, deal = (list, salt) => list.map((word, i) => [hash((first % 7919 + i * 31 + salt) * 1.37), word]).sort((p, q) => p[0] - q[0]).map(p => p[1]);
    const shops = [...deal([...(SHOPS[district] || SHOPS.downtown), ...EVERYWHERE], 1)], blades = deal(BLADES, 2), roofs = deal(HOUSES[district] || HOUSES.downtown, 3), given = { shop: 0, blade: 0, roof: 0 };
    buildings.forEach((b, i) => {
      const style = styleOf(b), all = DESIGNS[style], list = style === 'tower' ? towersOf(district, b.form).map(n => all.find(d => d.name === n)) : all, near = done.filter(o => Math.hypot(o.x - b.x - b.width / 2, o.z - b.z - b.depth / 2) < 150), pick = (count, first, key) => { for (let k = 0; k < count; k++) { const at = (first + k) % count; if (!near.some(o => key === 'design' ? o.style === style && o.design === all.indexOf(list[at]) : o[key] === at)) return at; } return first; };
      const own = { x: b.x + b.width / 2, z: b.z + b.depth / 2, style, design: all.indexOf(list[pick(list.length, Math.floor(hash((b.seed || 0) % 8191 + .37) * list.length), 'design')]), coat: pick(COATS.length, COAT(b), 'coat') };
      done.push(own); VARIANTS.set(placeOf(b), own); if (b.landmark) return;
      // Names are dealt like cards: one for each house that carries a sign, none twice.
      const s = b.seed || 0; if (s % 5 < 3) own.shop = shops[given.shop++]; if (s % 6 === 1 && b.ny > 5) own.blade = blades[given.blade++]; if (s % 6 === 4 && b.nx > 5 && b.ny > 4 && b.player === undefined) own.roof = roofs[given.roof++];
    });
  }
  const designOf = b => { const known = VARIANTS.get(placeOf(b)); if (known) return DESIGNS[styleOf(b)][known.design]; const list = DESIGNS[styleOf(b)]; return list[Math.floor(hash((b.seed || 0) % 8191 + .37) * list.length)]; };
  const damageOf = b => b.removed.size - (b.removed0?.length || 0);
  // Every district has two landmarks and shows one of them, depending on the seed of the plot.
  const secondLandmark = b => !!b.landmark && hash((b.seed || 0) % 8191 + .71) > .5;
  const whole = b => { for (let i = 1; i < b.nx - 1; i++) for (let k = 1; k < b.nz - 1; k++) if (b.removed.has(i + b.nx * (k + b.nz * (b.ny - 1)))) return false; return true; };
  // A gorilla is on its way to this roof, so it is cleared for the landing.
  const expects = (game, b) => (game.gorillas || []).some(g => g.leap && game.buildings[g.leap.building] === b);
  class BuildingModel {
    constructor(m, b, game, sites = []) {
      if (!b.falling) diversify(game?.buildings, game?.district?.id);
      Object.assign(this, { m, b, game, sites, C: CELL, style: styleOf(b), district: game?.district?.id || 'downtown' });
      this.original = new Set(b.removed0 || []); this.vents = []; this.crown = 0; this.terrace = null;
      // 1 standing, 2 shot away, 0 never built. Asked a hundred thousand times per house, so it is a plain table.
      const cells = this.cells = new Uint8Array(b.nx * b.ny * b.nz).fill(1); for (const i of b.removed) cells[i] = 2; for (const i of this.original) cells[i] = 0;
      this.props = (game?.props || []).filter(p => p.building !== undefined && p.building !== null && game.buildings[p.building] === b && p.alive);
      this.wall = rgb((palettes[this.district] || palettes.downtown)[b.color] || palettes.downtown[0]);
      const tint = hash((b.seed || 0) % 4093 + 2.3), own = COATS[VARIANTS.get(placeOf(b))?.coat ?? COAT(b)]; this.wall = shade(blend(this.wall, own, .10 + .38 * tint), .88 + .24 * hash((b.seed || 0) % 3571 + 5.7));
      this.landmark = b.landmark || null; this.second = secondLandmark(b);
      if (this.landmark) this.wall = rgb({ downtown: '#c9b48d', harbor: '#efe8d8', oldtown: '#cdb592', garden: '#cfd5c0', industrial: '#a86a52' }[this.landmark] || '#c9b48d');
      if (this.second) this.wall = rgb({ downtown: '#c3cccb', harbor: '#ece2ca', oldtown: '#dccdb0', garden: '#eadfc8', industrial: '#94604d' }[this.landmark] || '#c3cccb');
      const stone = LANDS3D.walls[this.landmark]; if (stone) this.wall = rgb(stone[this.second ? 1 : 0]);
      this.plan();
      this.trim = blend(this.wall, '#efe6cd', .55); this.dark = shade(this.wall, .62);
      this.expected = expects(game, b); this.damage = damageOf(b); this.falling = b.falling === true; this.level = this.falling ? b.level || 0 : 0; this.lit = this.falling ? 150 : this.damage > 0 ? 0 : 255;
      const reach = 20;
      this.scars = (game?.craters || []).filter(c => c.x > b.x - c.radius - reach && c.x < b.x + b.width + c.radius + reach && c.z > b.z - c.radius - reach && c.z < b.z + b.depth + c.radius + reach && c.y < b.height + c.radius + reach);
    }
    // The design with everything that follows from the size of this house: base, plant storeys, colours.
    plan() {
      const { b } = this, d = this.design = this.landmark ? { name: 'landmark', skin: this.second ? { downtown: 'tower', garden: 'block', industrial: 'brick' }[this.landmark] : undefined, body: 'plain', base: 'plain', crown: 'plain' } : designOf(b), tone = d.tone || d.glaze;
      if (tone) this.wall = blend(this.wall, tone[0], tone[1]);
      this.skin = MAT.facade + (this.landmark === 'harbor' || this.landmark === 'oldtown' ? 6 : styles.indexOf(d.skin || this.style));
      this.stone = d.stone ? blend(this.wall, '#d9cdb2', .62) : d.skin || this.style === 'tower' ? blend(this.wall, '#c4b9a3', .6) : shade(this.wall, .9);
      this.rows = this.landmark ? 0 : b.ny > 8 ? typeof d.rows === 'function' ? d.rows(b) : d.rows || 1 : 1; this.tint = rgb(['#c27a5c', '#5f8b87', '#d2ae62', '#7f9470'][(b.seed || 0) % 4]);
      // Plant rooms lie below every setback and about halfway up a very tall shaft; louvres instead of windows show them.
      const size = Array(b.ny + 1).fill(0); for (let y = 0; y < b.ny; y++) for (let i = 0; i < b.nx * b.nz; i++) if (this.cells[i + b.nx * b.nz * y]) size[y]++;
      this.mech = new Set(); if (!this.landmark && b.ny >= 11 && !b.portal) { for (let y = 3; y < b.ny; y++) if (size[y] < size[y - 1]) this.mech.add(y - 1); if (b.ny >= 18) this.mech.add(Math.round(b.ny * (this.mech.size ? .72 : .5))); if (['tower', 'office'].includes(this.style)) this.mech.add(b.ny - 1); }
      this.runsAt = new Map();
    }
    // First bay and length of the outer wall a bay belongs to, as it was built.
    bays(side, slice, y, u) {
      const { b } = this, key = side + 4 * (slice + 64 * y); let run = this.runsAt.get(key);
      if (!run) { const width = side < 2 ? b.nx : b.nz, d = DIRECTIONS[side]; run = new Int16Array(width * 2); for (let i = 0; i < width;) { const open = k => { const c = this.cell(side, slice, k, y); return this.built(...c) && !this.built(c[0] + d[0], y, c[2] + d[2]); }; if (!open(i)) { i++; continue; } const from = i; while (i < width && open(i)) i++; for (let k = from; k < i; k++) { run[k * 2] = from; run[k * 2 + 1] = i - from; } } this.runsAt.set(key, run); }
      return [run[u * 2], run[u * 2 + 1] || 1];
    }
    form(side, slice, u, y) {
      const d = this.design; if (this.landmark) return 0; if (y < this.rows) return y && d.base === 'arcade' ? FORM.crate : FORM[d.base]; if (this.mech.has(y)) return FORM.vent;
      const [lo, k] = this.bays(side, slice, y, u); if (d.accent && AT[d.accent[0]](u - lo, k, y)) return FORM[d.accent[1]]; return FORM[d.body];
    }
    // Which pattern and colour the wall of a bay has.
    skinOf(form, y) { return y < this.rows && !this.landmark && (this.design.stone || this.style === 'tower') ? MAT.facade + 2 : this.design.name === 'core' && form === FORM.blank ? MAT.facade + 3 : this.skin; }
    colorOf(form, y, side) {
      if (this.landmark) return this.paint(y); const d = this.design; if (d.stack && y >= this.rows) { const up = this.b.ny - y; return up <= 6 && Math.ceil(up / 2) % 2 ? rgb('#efe6d4') : up <= 6 ? rgb('#c4503a') : this.wall; } if (y < this.rows) return this.stone;
      if (form === FORM.blank && d.name === 'core') return blend(this.stone, '#efe7d6', .4); if (d.tinted && (form === FORM.blank || form === FORM.stair)) return blend(this.wall, this.tint, .7); if (form === FORM.vent) return shade(this.wall, .82); return this.wall;
    }
    gone(x, y, z) { return this.at(x, y, z) === 2; }
    // Cells next to a wound. Their corners are torn out of the grid, so that no hole ever shows square edges.
    fray() {
      const { b } = this, out = this.frayed = new Set(); this.warps = new Map(); this.holes = []; if (!(this.damage > 0)) return;
      for (const i of b.removed) if (!this.original.has(i)) { const x = i % b.nx, z = Math.floor(i / b.nx) % b.nz, y = Math.floor(i / (b.nx * b.nz)); this.holes.push([x, y, z]); for (let j = -1; j < 2; j++) for (let k = -1; k < 2; k++) for (let e = -1; e < 2; e++) if (this.solid(x + e, y + j, z + k)) out.add(x + e + b.nx * (z + k + b.nz * (y + j))); }
    }
    torn(x, y, z) { return this.frayed.size > 0 && this.frayed.has(x + this.b.nx * (z + this.b.nz * y)); }
    /* Shift of a point on the half-cell lattice. All faces that meet there share it, so walls, rooms and floors stay
       closed. Points on an outer surface move within that surface. */
    warp(i, j, k) {
      const { b } = this, w = b.nx * 2 + 1, key = i + w * (k + (b.nz * 2 + 1) * j); let q = this.warps.get(key); if (q !== undefined) return q; q = null;
      const around = n => n % 2 ? [(n - 1) / 2] : [n / 2 - 1, n / 2]; let solid = false, gone = false; const out = [true, true, true, true, true, true];
      for (const y of around(j)) for (const z of around(k)) for (const x of around(i)) { if (this.solid(x, y, z)) solid = true; else if (this.built(x, y, z)) gone = true; else continue; out[x * 2 < i - .5 ? 0 : 1] = false; out[y * 2 < j - .5 ? 2 : 3] = false; out[z * 2 < k - .5 ? 4 : 5] = false; }
      if (solid && gone) { const h = n => hash(i * 1.7 + j * 3.1 + k * 5.3 + n * 11.9 + (b.seed || 0) % 53) - .5, own = (n, a, c) => n % 2 || !(out[a] || out[c]) ? 1 : .12; q = [h(1) * 5 * own(i, 0, 1), j === 0 ? 0 : h(2) * 5.4 * own(j, 2, 3), h(3) * 5 * own(k, 4, 5)]; }
      this.warps.set(key, q); return q;
    }
    lattice(i, j, k) { const { b } = this, q = this.warp(i, j, k), h = CELL / 2; return q ? [b.x + i * h + q[0], j * h + q[1], b.z + k * h + q[2]] : [b.x + i * h, j * h, b.z + k * h]; }
    solid(x, y, z) { return this.at(x, y, z) === 1; }
    at(x, y, z) { const b = this.b; return x >= 0 && x < b.nx && y >= 0 && y < b.ny && z >= 0 && z < b.nz ? this.cells[x + b.nx * (z + b.nz * y)] : 0; }
    built(x, y, z) { return this.at(x, y, z) > 0; }
    sootAt(x, y, z) {
      let s = 0;
      for (const c of this.scars) s = Math.max(s, .86 - (Math.hypot(x - c.x, (y - c.y) * (y > c.y ? .58 : 1.3), z - c.z) - c.radius * .8) / 17);
      return s > 0 ? Math.min(205, s * 255) : 0;
    }
    // Facade space: u runs to the right as seen from outside, y is altitude, out points away from the wall.
    point(side, slice, u, y, out) {
      const b = this.b, C = CELL;
      return side === 0 ? [b.x + u, y, b.z + (slice + 1) * C + out] : side === 1 ? [b.x + b.width - u, y, b.z + slice * C - out]
        : side === 2 ? [b.x + (slice + 1) * C + out, y, b.z + b.depth - u] : [b.x + slice * C - out, y, b.z + u];
    }
    cell(side, slice, u, y) { const b = this.b; return side === 0 ? [u, y, slice] : side === 1 ? [b.nx - 1 - u, y, slice] : side === 2 ? [slice, y, b.nz - 1 - u] : [slice, y, u]; }
    slab(side, slice, u0, u1, y0, y1, out0, out1, color, foot = .82, skip = 0) {
      const p = this.point(side, slice, u0, y0, out0), q = this.point(side, slice, u1, y1, out1);
      const back = [2, 1, 8, 4][side];
      this.m.box(Math.min(p[0], q[0]), y0, Math.min(p[2], q[2]), Math.abs(q[0] - p[0]), y1 - y0, Math.abs(q[2] - p[2]), color, 63 & ~back & ~skip, foot);
    }
    build() {
      const { m, b } = this;
      m.surface(MAT.matte); m.ao = 1; this.fray();
      this.intact = []; this.loose = [];
      for (let side = 0; side < 4; side++) {
        const slices = side < 2 ? b.nz : b.nx, width = side < 2 ? b.nx : b.nz, d = DIRECTIONS[side];
        for (let slice = 0; slice < slices; slice++) {
          const mask = new Uint8Array(width * b.ny); let any = false;
          for (let y = 0; y < b.ny; y++) for (let u = 0; u < width; u++) {
            const [cx, cy, cz] = this.cell(side, slice, u, y);
            if (!this.solid(cx, cy, cz) || this.solid(cx + d[0], cy, cz + d[2])) continue;
            mask[y * width + u] = this.built(cx + d[0], cy, cz + d[2]) ? 2 : 1; any = true;
          }
          if (any) { if (this.falling) this.loosen(side, slice, width, mask); this.walls(side, slice, width, mask); this.relief(side, slice, width, mask); this.intact.push({ side, slice, width, mask }); }
        }
      }
      for (let y = 0; y < b.ny; y++) this.floors(y);
      this.entrance(); this.roof(); this.signs(); if (this.falling) this.panels(); else if (this.damage > 0) { this.plates(); this.partitions(); this.rooms(); }
      if (this.damage > 0 && !this.falling) { this.rubble(); this.weaken(); }
      this.m.surface(MAT.matte);
      return m;
    }
    rectangles(mask, width, height, touched, emit, split = 0, forms = null) {
      // Greedy merge; cells near a scar stay separate so that soot can fade across them.
      const done = new Uint8Array(mask.length);
      for (let y = 0; y < height; y++) for (let u = 0; u < width; u++) {
        const i = y * width + u, kind = mask[i], form = forms ? forms[i] : 0;
        if (!kind || done[i]) continue;
        let w = 1, h = 1;
        if (!touched(u, y)) {
          while (u + w < width && mask[i + w] === kind && !done[i + w] && (!forms || forms[i + w] === form) && !touched(u + w, y)) w++;
          grow: while (y + h < height && (!split || (y + h - this.level) % split)) {
            for (let k = 0; k < w; k++) { const j = i + h * width + k; if (mask[j] !== kind || done[j] || forms && forms[j] !== form || touched(u + k, y + h)) break grow; }
            h++;
          }
        }
        for (let a = 0; a < h; a++) for (let k = 0; k < w; k++) done[i + a * width + k] = 1;
        emit(u, y, w, h, kind);
      }
    }
    walls(side, slice, width, mask) {
      const { m, b } = this, C = CELL, n = DIRECTIONS[side], stripes = this.falling ? 3 : this.stripe(), forms = new Uint8Array(mask.length);
      // The number of the form also carries the base, whose colour differs.
      for (let y = 0; y < b.ny; y++) for (let u = 0; u < width; u++) if (mask[y * width + u]) forms[y * width + u] = this.form(side, slice, u, y) + (y < this.rows ? 32 : 0);
      const scarred = this.scars.length ? (u, y) => { const p = this.point(side, slice, (u + .5) * C, (y + .5) * C, 0); return this.sootAt(...p) > 0 || this.scars.some(c => Math.hypot(p[0] - c.x, p[1] - c.y, p[2] - c.z) < c.radius + 26); } : () => false, near = (u, y) => this.torn(...this.cell(side, slice, u, y)) || scarred(u, y);
      this.rectangles(mask, width, b.ny, near, (u, y, w, h, kind) => {
        if (kind > 2) { // Where a piece of the facade is about to come off, the room behind it is already there.
          m.surface(MAT.interior, b.seed, 60, 0); m.quad(...[[u, y], [u + w, y], [u + w, y + h], [u, y + h]].map(([U, Y]) => this.point(side, slice, U * C, Y * C, -1.3)), this.paint(y), n); return;
        }
        const form = forms[y * width + u] & 31, facade = this.skinOf(form, y), tone = this.colorOf(form, y, side);
        if (w * h === 1 && this.torn(...this.cell(side, slice, u, y))) { this.tornWall(side, slice, u, y, kind, facade, form, tone); return; }
        const a = [[u, y], [u + w, y], [u + w, y + h], [u, y + h]].map(([U, Y]) => this.point(side, slice, U * C, Y * C, 0));
        const soot = near(u, y) ? a.map(p => this.sootAt(...p)) : null;
        m.surface(kind === 1 ? facade : MAT.interior, b.seed, 0, this.lit); m.flag = kind === 1 ? side + 4 * form : 0;
        m.quad(...a, tone, n, { uv: [[u * C, y * C], [(u + w) * C, y * C], [(u + w) * C, (y + h) * C], [u * C, (y + h) * C]], soot: soot && kind !== 1 ? soot.map(s => s * .2) : soot });
      }, stripes, forms);
      m.surface(MAT.matte); m.flag = 0;
    }
    // One storey of wall next to a wound in four pieces, each corner pulled out of line; the window pattern stays in place.
    tornWall(side, slice, u, y, kind, facade, form = 0, tone = this.paint(y)) {
      const { m, b } = this, n = DIRECTIONS[side], spot = (U, V) => side === 0 ? [U, V, (slice + 1) * 2] : side === 1 ? [b.nx * 2 - U, V, slice * 2] : side === 2 ? [(slice + 1) * 2, V, b.nz * 2 - U] : [slice * 2, V, U];
      const along = p => side === 0 ? p[0] - b.x : side === 1 ? b.x + b.width - p[0] : side === 2 ? b.z + b.depth - p[2] : p[2] - b.z;
      m.surface(kind === 1 ? facade : MAT.interior, b.seed, 0, kind === 1 ? this.lit : hash(u * 3 + y * 7 + side + (b.seed || 0) % 19) > .62 ? 230 : 0); m.flag = kind === 1 ? side + 4 * form : 0;
      for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) { const q = [[0, 0], [1, 0], [1, 1], [0, 1]].map(([a, c]) => this.lattice(...spot(u * 2 + i + a, y * 2 + j + c))); m.quad(...q, tone, n, { uv: q.map(p => [along(p), p[1]]), soot: q.map(p => this.sootAt(...p) * (kind === 1 ? 1 : .2)) }); }
      m.flag = 0;
    }
    // Patches of the facade that will break away while the house falls.
    loosen(side, slice, width, mask) {
      const { b } = this, H = b.ny; let id = 3 + this.loose.length;
      for (let y = 0; y < H; y++) for (let u = 0; u < width; u++) {
        const h = hash(u * 5.3 + y * 9.1 + side * 17 + slice + (b.seed || 0) % 71); if (h > .15 || mask[y * width + u] !== 1 || this.loose.length >= 46) continue;
        const w = Math.min(width - u, h < .04 ? 3 : h < .10 ? 2 : 1), t = Math.min(H - y, h * 97 % 1 < .4 ? 2 : 1); let whole = true;
        for (let a = 0; a < t; a++) for (let k = 0; k < w; k++) whole &&= mask[(y + a) * width + u + k] === 1; if (!whole) continue;
        for (let a = 0; a < t; a++) for (let k = 0; k < w; k++) mask[(y + a) * width + u + k] = id > 250 ? 250 : id; id++; this.loose.push({ side, slice, u, y, w, h: t });
      }
    }
    panels() {
      const { m, b } = this, C = CELL;
      for (const q of this.loose) { const form = this.form(q.side, q.slice, q.u, q.y); q.first = m.count; q.at = this.point(q.side, q.slice, (q.u + q.w / 2) * C, (q.y + q.h / 2) * C, -.55); m.shard(...q.at, q.w * C, q.h * C, 1.3, [0, Math.PI, Math.PI / 2, -Math.PI / 2][q.side], 0, 0, { mat: this.skinOf(form, q.y), color: this.colorOf(form, q.y, q.side), seed: b.seed, side: q.side + 4 * form, uv: [q.u * C, q.y * C], n: 6 + q.w + q.h, rough: .16, soot: 25, core: this.wall }); q.count = m.count - q.first; }
      m.surface(MAT.matte); m.flag = 0;
    }
    // Lighthouse and chimney carry painted bands, a whole number of storeys each.
    stripe() { return this.design.stack ? 2 : this.second ? { harbor: 2, garden: 4 }[this.landmark] || 0 : this.landmark === 'harbor' ? 3 : this.landmark === 'industrial' ? 2 : 0; }
    paint(y) {
      if (this.second) return this.landmark === 'harbor' && y < 2 ? rgb('#4f7f86') : this.landmark === 'harbor' && y >= this.b.ny - this.b.ny % 2 - 4 && y < this.b.ny - this.b.ny % 2 - 2 ? rgb('#d08a4a') : this.landmark === 'garden' ? rgb(['#eadfc8', '#d9a58c', '#eadfc8', '#9dbba6'][Math.floor(y / 4) % 4]) : this.wall;
      if (this.landmark === 'harbor') return Math.floor(y / 3) % 2 ? rgb('#c4523e') : this.wall;
      if (this.landmark === 'industrial' && y >= this.b.ny - 6) return Math.floor(y / 2) % 2 ? rgb('#b8503c') : rgb('#e6dcc4');
      return this.wall;
    }
    // Merged runs of intact exterior cells, along the storey or up the facade.
    runs(mask, width, height, vertical, emit) {
      const outer = vertical ? width : height, inner = vertical ? height : width;
      for (let a = 0; a < outer; a++) for (let i = 0; i < inner;) {
        const at = k => mask[vertical ? k * width + a : a * width + k] === 1;
        if (!at(i)) { i++; continue; }
        const start = i; while (i < inner && at(i)) i++;
        emit(a, start, i);
      }
    }
    relief(side, slice, width, mask) {
      const { m, b, style, trim, wall, dark, design: d, rows } = this, C = CELL, H = b.ny, seed = b.seed || 0, beat = 2 + (seed & 255) % 3; // beat as in the facade shader
      const soot = (u, y) => this.scars.length ? this.sootAt(...this.point(side, slice, u, y, 0)) : 0;
      const put = (u0, u1, y0, y1, out, color, mat = MAT.matte, skip = 0) => { m.surface(mat, seed, soot((u0 + u1) / 2, (y0 + y1) / 2)); this.slab(side, slice, u0, u1, y0, y1, 0, out, color, .82, (out > 1.2 ? 0 : 32) | skip); };
      const exterior = (u, y) => u >= 0 && u < width && y >= 0 && y < H && mask[y * width + u] === 1, low = b.player !== undefined || this.expected;
      const skin = style === 'tower' && !d.skin || style === 'warehouse' ? MAT.metal : MAT.matte, light = d.gilt ? blend(trim, '#d9b56c', .5) : style === 'tower' && !d.skin ? blend(wall, '#dfe3dd', .6) : style === 'warehouse' ? dark : trim, footing = blend(this.stone, '#efe7d4', .4);
      // Ledges: plinth, cornice of the base, storey bands and the crown.
      this.runs(mask, width, H, false, (y, from, to) => {
        const u0 = from * C, u1 = to * C, Y = (y + 1) * C;
        let top = true; for (let u = from; u < to; u++) { const c = this.cell(side, slice, u, y + 1); if (this.solid(...c) || this.built(...c)) { top = false; break; } }
        if (top) {
          if (d.crown === 'slab') put(u0 - 2.5, u1 + 2.5, Y - .3, Y + 1.1, 2.5, light);
          else if (d.crown === 'cornice') { put(u0 - 1.9, u1 + 1.9, Y - .3, Y + 1.7, 1.9, trim); put(u0 - 1.1, u1 + 1.1, Y - 1.9, Y - .3, 1.1, shade(trim, .84)); m.surface(this.skin, seed, soot((u0 + u1) / 2, Y - 1), this.lit); m.flag = side + 4 * FORM.frieze; m.quad(...[[u0 - 1.6, Y - 1.9], [u1 + 1.6, Y - 1.9], [u1 + 1.6, Y - .3], [u0 - 1.6, Y - .3]].map(([U, V]) => this.point(side, slice, U, V, 1.6)), trim, DIRECTIONS[side], { uv: [[u0 - 1.6, 0], [u1 + 1.6, 0], [u1 + 1.6, 1.6], [u0 - 1.6, 1.6]] }); m.flag = 0; }
          else put(u0 - .7, u1 + .7, Y - 1, Y + 1.4, .8, light, skin);
        } else if (y === rows - 1 && !this.landmark && style !== 'warehouse') put(u0 - 1.4, u1 + 1.4, Y - .8, Y + .5, 1.4, footing);
        else if (d.bands && y >= rows && !this.mech.has(y) && (y - rows) % d.bands[0] === d.bands[0] - 1) { const e = d.open ? 0 : d.bands[2]; put(u0 - e, u1 + e, Y - d.bands[1] / 2, Y + d.bands[1] / 2, d.bands[2], light, skin); }
        else if (this.landmark && style === 'tower' && y % 9 === 8) put(u0, u1, Y - .55, Y + .15, .35, trim);
        if (y === 0) { m.flag = 1; put(u0, u1, 3, 4, .45, dark); m.flag = 0; }
      });
      // Piers, fins and corners run on from storey to storey, columns stand in front of an arcade.
      const place = (u, y) => { const c = u < width && this.built(...this.cell(side, slice, u, y)) ? u : u - 1, [lo, k] = this.bays(side, slice, y, Math.max(0, c)); return [u - lo, k]; };
      const rule = d.piers?.[0] ?? (this.landmark ? 3 : 0), wanted = (u, y) => {
        const [e, k] = place(u, y); if (e === 0 || e === k) return d.open ? 0 : d.corner || (d.piers ? d.piers[1] * 1.4 : 1.1); if (!rule) return 0;
        const on = rule === 'beat' ? u % beat === 0 : rule === 'core' ? Math.abs(e - k / 2) >= 1 && Math.abs(e - k / 2) < 2 : rule === 'ends2' ? e === 1 || e === k - 1 : e % rule === 0; return on ? d.piers?.[1] || .7 : 0;
      };
      const holds = (u, k) => { const l = exterior(u - 1, k), r = exterior(u, k); return l && r || l && place(u, k)[0] === place(u, k)[1] || r && place(u, k)[0] === 0; };
      for (let u = 0; u <= width; u++) {
        if (d.base === 'arcade' && rows && holds(u, 0)) { let t = 0; while (t < rows && holds(u, t)) t++; const [e, k] = place(u, 0), at = u * C + (e === 0 ? 1 : e === k ? -1 : 0); put(at - 1, at + 1, 0, t * C - .8, 1.3, footing); }
        for (let y = rows; y < H;) {
          const w = holds(u, y) ? wanted(u, y) : 0; if (!w) { y++; continue; }
          const start = y; while (y < H && holds(u, y) && wanted(u, y) === w && !(this.falling && y > start && (y - this.level) % 3 === 0)) y++;
          const [e, k] = place(u, start), out = d.piers?.[2] || .6, corner = e === 0 || e === k, at = u * C + (corner ? (e ? -1 : 1) * (w / 2 - out) : 0), roof = y === H && !low && d.piers?.[3] || 0;
          put(at - w / 2, at + w / 2, start * C + (start === rows && rows ? .5 : 0), y * C + (roof || -.3), out, corner && d.corner ? footing : light, skin, roof ? 32 : 48);
        }
      }
      if (d.brace) this.brace(side, slice, width, exterior, blend(wall, '#d9dcd4', .7));
      if (d.quoins) { m.flag = 1; for (let y = rows; y < H; y += 2) for (const u of [0, width - 1]) if (exterior(u, y)) { const [e, k] = place(u, y); if (e && e !== k - 1) continue; const w = 3; put(e ? (u + 1) * C - w : u * C, e ? (u + 1) * C : u * C + w, y * C + .6, y * C + 4.2, .5, trim, MAT.matte, 48); } m.flag = 0; }
      m.flag = 0;
      this.extras(side, slice, width, exterior, put, d.oriels ? beat : 0);
      if (d.balcony) this.balconies(side, slice, width, mask);
      if (d.escape && side === (seed % 2 ? 2 : 0)) this.fireEscape(side, slice, width, exterior);
      if (!this.landmark && style === 'warehouse' && side === (seed % 2 ? 0 : 2)) for (let u = 1; u + 1 < width; u += 3) if (exterior(u, 0) && exterior(u + 1, 0)) {
        put(u * C + 1, u * C + 13, 3, 10, .55, '#8d9890', MAT.metal);
        for (let k = 0; k < 5; k++) put(u * C + 1, u * C + 13, 4 + k * 1.25, 4.25 + k * 1.25, .75, '#707c78', MAT.metal);
        put(u * C, u * C + 14, 10, 10.8, 3, dark);
      }
      if (!this.landmark && d.base === 'plain' && ['office', 'brick', 'block'].includes(style)) {
        // Striped shop awnings; one in three bays.
        m.flag = 1;
        for (let u = 0; u < width; u++) if (exterior(u, 0) && (u * 5 + seed + side) % 3 === 0) {
          const color = ['#b75f49', '#4f7f79', '#d0a04f'][(seed + side) % 3];
          for (let k = 0; k < 4; k++) {
            const a = this.point(side, slice, u * C + .8 + k * 1.6, 8.2, .1), c = this.point(side, slice, u * C + 2.4 + k * 1.6, 8.2, .1), d = this.point(side, slice, u * C + 2.4 + k * 1.6, 6.5, 3.3), e = this.point(side, slice, u * C + .8 + k * 1.6, 6.5, 3.3);
            m.surface(MAT.matte, 0, soot(u * C, 6)); m.quad(e, d, c, a, k % 2 ? '#efe3c6' : color, norm([DIRECTIONS[side][0], 1.6, DIRECTIONS[side][2]]));
          }
        }
      }
      m.flag = 0;
      if (this.damage > 0) this.brokenEdge(side, slice, width, mask, exterior);
      m.surface(MAT.matte);
    }
    // Bay windows of the older houses and air conditioners under the sills.
    extras(side, slice, width, exterior, put, beat) {
      const { m, b, style, trim, wall } = this, C = CELL, seed = b.seed || 0, n = DIRECTIONS[side], middle = Math.floor(width / 2), top = b.ny - 2, calm = (u, y) => exterior(u, y) && !this.torn(...this.cell(side, slice, u, y)) && !(this.scars.length && this.sootAt(...this.point(side, slice, (u + .5) * C, (y + .5) * C, 0)) > 0);
      if (beat) for (let u = Math.floor(beat / 2); u < width; u += beat) {
        if (u === 0 || u === width - 1 || side % 2 === 0 && Math.abs(u - middle) < 3 && width > 6) continue;
        for (let y = 2; y < top;) {
          if (!calm(u, y)) { y++; continue; } const from = y; while (y < top && calm(u, y)) y++; if (y - from < 2) continue;
          const u0 = u * C - .5, u1 = (u + 1) * C + .5, y0 = from * C, y1 = y * C, out = 3.2, P = (U, Y, o) => this.point(side, slice, U, Y, o);
          m.surface(MAT.facade + styles.indexOf(style), seed, 0, this.lit); m.flag = side; m.quad(P(u0, y0, out), P(u1, y0, out), P(u1, y1, out), P(u0, y1, out), this.paint(from), n, { uv: [[u * C, y0], [u1 - .5, y0], [u1 - .5, y1], [u * C, y1]] });
          m.flag = 0; m.surface(MAT.matte); const across = side < 2 ? [1, 0, 0] : [0, 0, 1];
          for (const [U, k] of [[u0, -1], [u1, 1]]) { const p = P(U, y0, 0), q = P(U, y0, out), d = Math.sign((P(u1, 0, 0)[side < 2 ? 0 : 2] - P(u0, 0, 0)[side < 2 ? 0 : 2])) * k; m.quad(p, q, [q[0], y1, q[2]], [p[0], y1, p[2]], shade(wall, .9), across.map(v => v * d)); }
          put(u0 - .5, u1 + .5, y1, y1 + 1.1, out + .5, trim); put(u0 - .3, u1 + .3, y0 - .9, y0, out + .2, trim); put(u0 + 1.4, u1 - 1.4, y0 - 2.4, y0 - .9, 1.8, shade(trim, .85));
        }
      }
      if (style === 'tower' || style === 'warehouse' || style === 'office' && seed % 3) return; m.flag = 1;
      for (let y = 1, left = 9; y < top && left > 0; y++) for (let u = 0; u < width; u++) if (hash(u * 3.7 + y * 8.3 + side * 5 + slice + seed % 61) < .035 && calm(u, y)) { left--; put(u * C + 2.7, u * C + 5.3, y * C + .2, y * C + 1.8, 1.5, '#c9ccc4', MAT.metal); put(u * C + 3.1, u * C + 4.5, y * C + .5, y * C + 1.5, 1.56, '#59666a', MAT.metal); }
      m.flag = 0;
    }
    // Balconies in rows, columns or offset from storey to storey; parapets of masonry, coloured panel or glass.
    balconies(side, slice, width, mask) {
      const { m, b, design: d, rows } = this, C = CELL, seed = b.seed || 0, glass = seed % 3 === 1, front = glass ? rgb('#b7d2d0') : blend(this.tint, this.wall, seed % 3 ? .25 : .7), n = DIRECTIONS[side], where = d.balcony;
      if (where === 'full' && side >> 1 !== (seed >> 2) % 2) return;
      const on = (u, y) => { if (y < Math.max(1, rows) || this.mech.has(y)) return false; const [lo, k] = this.bays(side, slice, y, u), e = u - lo; return where === 'full' ? k < 5 || (e + seed) % 4 !== 3 : where === 'stagger' ? AT.stagger(e, k, y) : where === 'ends' ? k > 3 && (e < 2 || e >= k - 2) : where === 'mid4' ? y % 4 === 2 && AT.core(e, k) : where === 'second' ? (y - rows) % 2 === 1 && (e >> 1) % 2 === 0 : AT.mid(e, k); };
      this.runs(mask, width, b.ny, false, (y, from, to) => {
        for (let u = from; u < to;) {
          if (!on(u, y)) { u++; continue; }
          const start = u; while (u < to && on(u, y)) u++;
          const u0 = start * C + .7, u1 = u * C - .7, Y = y * C + .3, soot = this.scars.length ? this.sootAt(...this.point(side, slice, (u0 + u1) / 2, Y, 0)) : 0, P = (U, V, o) => this.point(side, slice, U, V, o);
          m.surface(MAT.matte, seed, soot); this.slab(side, slice, u0, u1, Y - .1, Y + .5, 0, 3.1, '#d9ceb2');
          // Three thin sheets seen from both sides.
          m.surface(glass ? MAT.glass : MAT.matte, seed, soot); const top = Y + 2.9, foot = Y + .5, inner = n.map(v => -v), ends = side < 2 ? [1, 0, 0] : [0, 0, 1], turn = side === 0 || side === 3 ? 1 : -1;
          m.quad(P(u0, foot, 3.1), P(u1, foot, 3.1), P(u1, top, 3.1), P(u0, top, 3.1), front, n); m.quad(P(u1, foot, 2.9), P(u0, foot, 2.9), P(u0, top, 2.9), P(u1, top, 2.9), shade(front, .8), inner);
          for (const [U, k] of [[u0, -1], [u1, 1]]) { const q = [P(U, foot, 0), P(U, foot, 3.1), P(U, top, 3.1), P(U, top, 0)]; m.quad(...(k < 0 ? q : q.reverse()), front, ends.map(v => v * k * turn)); }
          m.surface(MAT.matte, seed, soot); m.flag = 1; this.slab(side, slice, u0, u1, top, top + .25, 2.85, 3.2, '#e9e1cc', 1, 32 | (side < 2 ? 12 : 3));
          if ((y * 7 + start + seed) % 5 === 0) { m.surface(MAT.leaf); this.slab(side, slice, u0 + 1, u0 + 4, Y + 2.6, Y + 3.9, 2, 3.4, '#7d9a68'); }
          else if ((y * 3 + start * 5 + seed) % 11 === 0) for (let k = 0; k < 4; k++) this.slab(side, slice, u0 + 1 + k * 1.5, u0 + 2.1 + k * 1.5, Y + 1.6, Y + 3.4, 3.12, 3.3, ['#e9e0cc', '#7fa3ad', '#d3a24e', '#c47a66'][(k + seed + y) % 4]);
          m.flag = 0;
        }
      });
      m.surface(MAT.matte);
    }
    // Steel diagonals over whole squares of the facade, storey by storey, so that a hit can break them.
    brace(side, slice, width, exterior, color) {
      const { m, b, rows, mech } = this, C = CELL, n = DIRECTIONS[side], w = 1.5;
      for (let y = rows; y < b.ny; y++) for (let u = 0; u < width; u++) {
        if (!exterior(u, y)) continue; const [lo, k] = this.bays(side, slice, y, u), step = Math.max(4, k), at = (y - rows) % step, e = u - lo; if (k < 4 || y - at + step > b.ny) continue;
        for (const up of [1, -1]) if (e === (up > 0 ? at : k - 1 - at)) {
          const [a, c] = up > 0 ? [u * C, (u + 1) * C] : [(u + 1) * C, u * C], P = (U, V, o) => this.point(side, slice, U, V, o), Y = y * C, T = Y + C, q = (o, s) => [P(a, Y + s, o), P(c, T + s, o)], [A, B] = q(1.2, -w), [D, E] = q(1.2, w), [F, G] = q(0, w), [H, I] = q(0, -w); m.surface(MAT.metal);
          if (up > 0) { m.quad(A, B, E, D, color, n); m.quad(D, E, G, F, color, [0, 1, 0]); m.quad(H, I, B, A, shade(color, .7), [0, -1, 0]); } else { m.quad(B, A, D, E, color, n); m.quad(E, D, F, G, color, [0, 1, 0]); m.quad(I, H, A, B, shade(color, .7), [0, -1, 0]); }
        }
        if (at === step - 1 && e === 0) this.slab(side, slice, u * C, (u + k) * C, (y + 1) * C - .9, (y + 1) * C + .9, 0, 1.3, color);
      }
      m.surface(MAT.matte);
    }
    fireEscape(side, slice, width, exterior) {
      const { m, b } = this, C = CELL, u = Math.floor(width / 2) - 1, iron = '#4a5a5a';
      if (u < 0) return; m.flag = 1;
      for (let y = 1; y < b.ny; y++) if (exterior(u, y) && exterior(u + 1, y)) {
        const Y = y * C + .6, a = u * C + 1, d = (u + 2) * C - 1, up = y % 2 === 0; m.surface(MAT.metal);
        this.slab(side, slice, a, d, Y, Y + .35, .4, 3.4, iron); this.slab(side, slice, a, d, Y + 2.8, Y + 3.1, 3.1, 3.4, iron);
        for (const k of [0, .5, 1]) this.slab(side, slice, a + (d - a - .3) * k, a + (d - a - .3) * k + .3, Y, Y + 3, 3.1, 3.4, iron);
        if (exterior(u, y + 1)) m.line(this.point(side, slice, up ? a + 1 : d - 1, Y, 2), this.point(side, slice, up ? d - 1 : a + 1, Y + C, 2), .7, iron);
      }
      m.surface(MAT.matte); m.flag = 0;
    }
    // Houses close to breaking show it: cracks climb out of the wound and everything above leans over it.
    weaken() {
      const { m, b } = this, C = CELL, s = this.weak = this.falling ? null : strain(b); if (!s || s.amount < .12) return;
      const ink = '#2b2624', width = .5 + s.amount * .9;
      for (const { side, slice, width: cells, mask } of this.intact) {
        const solid = (u, y) => { const U = Math.floor(u / C), Y = Math.floor(y / C); return U >= 0 && U < cells && Y >= 0 && Y < b.ny && mask[Y * cells + U] === 1; };
        for (let k = 0; k < 2 + Math.round(s.amount * 2); k++) for (const up of [1, -1]) {
          let u = (.12 + .76 * hash(side * 7 + k * 3 + slice + (b.seed || 0) % 31)) * cells * C, y = (s.level + (up > 0 ? 1 : 0)) * C, last = null; m.surface(MAT.matte, 0, 90);
          for (let i = 0; i < 5 + s.amount * 9; i++) {
            const h = hash(k * 17 + i * 5 + side * 3 + up), nu = u + (h - .5) * 9, ny = y + up * (2 + h * 4), w = width * (1 - i / 16), d = [ny - y, u - nu], l = Math.hypot(...d) || 1, ox = d[0] / l * w / 2, oy = d[1] / l * w / 2;
            if (solid(u, y) && solid(nu, ny)) { const q = [[u - ox, y - oy], [nu - ox, ny - oy], [nu + ox, ny + oy], [u + ox, y + oy]].map(([U, Y]) => this.point(side, slice, U, Y, .09)); m.quad(...q, ink, DIRECTIONS[side]); m.quad(q[3], q[2], q[1], q[0], ink, DIRECTIONS[side]); }
            else if (last === false) break; else last = false;
            u = nu; y = ny;
          }
        }
      }
      if (b.player !== undefined) return;
      const foot = (s.level + .5) * C, lean = .004 + s.amount * .02, F = m.f32;
      for (let i = 0; i < m.count; i++) { const f = i * 7, over = F[f + 1] - foot; if (over > 0) { F[f] += s.dir.x * over * lean; F[f + 2] += s.dir.z * over * lean; } }
    }
    // The rim of a wound: thickness of the wall, teeth of masonry still clinging to it, sagging floors and bent bars.
    brokenEdge(side, slice, width, mask, exterior) {
      const { m, b } = this, C = CELL, yaw = [0, Math.PI, Math.PI / 2, -Math.PI / 2][side], gone = (u, y) => this.gone(...this.cell(side, slice, u, y)), brick = ['brick', 'warehouse'].includes(this.style) ? '#96604a' : '#a3917a';
      const spot = (U, V) => side === 0 ? [U, V, (slice + 1) * 2] : side === 1 ? [b.nx * 2 - U, V, slice * 2] : side === 2 ? [(slice + 1) * 2, V, b.nz * 2 - U] : [slice * 2, V, U], N = DIRECTIONS[side], T = [N[2], 0, -N[0]];
      let budget = 64;
      for (let y = 0; y < b.ny; y++) for (let u = 0; u < width; u++) {
        if (!exterior(u, y) || !this.torn(...this.cell(side, slice, u, y))) continue; const form = this.form(side, slice, u, y);
        for (const [du, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          if (!gone(u + du, y + dy) || budget-- < 0) continue;
          const h = hash(u * 17 + y * 31 + side * 7 + slice + du * 3 + dy * 5 + (b.seed || 0) % 97), rnd = n => hash(h * 91 + n * 13.7), out = [T[0] * du, dy, T[2] * du];
          const [A, M, B] = [0, 1, 2].map(t => this.lattice(...spot(u * 2 + (du ? (du > 0 ? 2 : 0) : t), y * 2 + (dy ? (dy > 0 ? 2 : 0) : t))));
          // The cut through the wall, ragged towards the room.
          const inner = (p, k) => p.map((v, i) => v - N[i] * (1.5 + rnd(k)) + out[i] * (.3 + rnd(k + 4) * 1.5)), a = inner(A, 1), n = inner(M, 2), c = inner(B, 3); m.surface(MAT.matte, 0, 30 + h * 90); m.quad(A, M, n, a, brick, out); m.quad(M, B, c, n, shade(brick, .84), out);
          const between = t => t < .5 ? A.map((v, i) => v + (M[i] - v) * t * 2) : M.map((v, i) => v + (B[i] - v) * (t * 2 - 1));
          for (let k = 0; k < 1 + Math.floor(rnd(5) * 3); k++) {
            const t = rnd(k + 6), at = between(t), size = 1.2 + 4.6 * rnd(k + 9) ** 2, reach = size * .22, X = at[0] + out[0] * reach - N[0] * .6, Y = at[1] + out[1] * reach, Z = at[2] + out[2] * reach - N[2] * .6;
            if (size > 2.4) m.shard(X, Y, Z, size * (du ? 1.5 : 1), size * (dy ? 1.5 : 1.1), 1.2, yaw, (rnd(k + 2) - .5) * .5, (rnd(k + 3) - .5) * 1.6, { mat: this.skinOf(form, y), color: this.colorOf(form, y, side), seed: b.seed, side: side + 4 * form, uv: [u * C + t * 3, y * C + t * 3], n: 5, rough: .55, soot: 70 + 90 * rnd(k), core: brick });
            else { m.surface(MAT.matte, 0, 60 + 110 * rnd(k)); m.lump(X, Y, Z, size * .6, size * .5, size * .6, shade(brick, .7), brick, 5, 3); }
          }
          if (dy < 0 && h > .4 || du && h > .76) {
            // A floor plate sags out of the wound, held by its reinforcement.
            const w = 4 + rnd(1) * 6, p = M.map((v, i) => v + N[i] * (.4 + h * 1.4) + out[i] * w * .3), sag = (side === 1 || side === 2 ? 1 : 1) * (.25 + rnd(2) * .6); m.shard(p[0], p[1] - .6, p[2], w, 4 + rnd(3) * 4, .9, yaw, Math.PI / 2 + sag, (rnd(4) - .5) * .7, { color: '#b7ae9c', back: '#8f8676', core: '#988d7b', n: 6, rough: .5, soot: 40 });
          }
          if (h > .22) for (let k = 0; k < 1 + Math.floor(rnd(7) * 3); k++) { // Bars bend out of the concrete in two steps.
            const p = between(rnd(k + 12)).map((v, i) => v - N[i] * 1), q = p.map((v, i) => v + out[i] * (1.4 + rnd(k) * 2) + N[i] * (rnd(k + 1) - .3)), r = q.map((v, i) => v + out[i] * rnd(k + 2) * 1.6 + N[i] * rnd(k + 3) * 2.6 + T[i] * (rnd(k + 4) - .5) * 2.4); r[1] -= rnd(k + 5) * 2.2; m.surface(MAT.metal, 0, 110); m.line(p, q, .3, '#6b5546'); m.line(q, r, .26, '#7a5a45', .18);
          }
        }
      }
      m.surface(MAT.matte);
    }
    /* What is left of the storeys inside a wound: at every floor a torn plate of concrete sticks out of the walls that
       still stand, its bars hanging from the edge. Short enough not to stand in the way of a banana. */
    plates() {
      const { m, b } = this, C = CELL; let left = 44;
      for (const [x, y, z] of this.holes) {
        if (y < 1 || this.solid(x, y - 1, z)) continue;
        for (const [a, c, side] of [[0, 1, 0], [0, -1, 1], [1, 0, 2], [-1, 0, 3]]) {
          if (left <= 0 || !this.solid(x + a, y, z + c)) continue; const h = hash(x * 19 + z * 37 + y * 11 + side * 5 + (b.seed || 0) % 43); if (h < .12) continue; left--;
          // From the wall into the hole; `out` points away from the wall.
          const X = b.x + (x + .5 + a * .5) * C, Z = b.z + (z + .5 + c * .5) * C, reach = 2.2 + h * 3.2, out = [-a, 0, -c], Y = y * C + .3, sag = (h - .3) * .5, yaw = Math.atan2(-a, -c);
          m.shard(X - a * (reach / 2 - .9), Y - Math.sin(sag) * reach * .4, Z - c * (reach / 2 - .9), C * (.86 + h * .2), reach + 1.8, 1.15, yaw, Math.PI / 2 + sag, 0, { color: '#d8cfba', back: '#b3a995', core: '#d2c8b2', n: 7, rough: .34, soot: 6 });
          m.surface(MAT.matte, 0, 0); for (let k = 0; k < 2 + Math.floor(h * 3); k++) { const e = hash(h * 57 + k * 7.1), w = (e - .5) * 6.4, p = [X + out[0] * (reach - 1) + (c ? w : 0), Y - Math.sin(sag) * reach, Z + out[2] * (reach - 1) + (a ? w : 0)], q = [p[0] + out[0] * (1.2 + e * 1.1), p[1] - .4 - e * 1.2, p[2] + out[2] * (1.2 + e * 1.1)]; m.line(p, q, .3, '#8a5a40'); m.line(q, [q[0] + out[0] * .6 + (e - .5), q[1] - 1.2 - e * 1.6, q[2] + out[2] * .6 + (.5 - e)], .26, '#7a4f38', .18); }
        }
      }
      m.surface(MAT.matte);
    }
    // Stumps of the partition walls on a floor that lost its storey: the plan of the flats can be read from above.
    partitions() {
      const { m, b } = this, C = CELL, papers = ['#b98f72', '#7f9a93', '#c4ad78', '#a8786c', '#cfc4a8']; let left = 70;
      for (const [x, y, z] of this.holes) {
        if (left <= 0 || y < 1 || !this.solid(x, y - 1, z)) continue; const Y = y * C + .1;
        for (const [a, c] of [[1, 0], [0, 1]]) {
          const h = hash(x * 31 + z * 17 + y * 5 + a * 3 + (b.seed || 0) % 37), inside = this.solid(x + a, y - 1, z + c) && !this.solid(x + a, y, z + c); if (!inside || h < .34 || left-- <= 0) continue;
          const X = b.x + (x + (a ? 1 : 0)) * C, Z = b.z + (z + (c ? 1 : 0)) * C, tall = 1.2 + 4.2 * hash(h * 91) ** 1.5, low = tall * (.2 + .5 * hash(h * 37)), cut = .3 + .4 * hash(h * 53), tone = papers[Math.floor(h * 60) % 5]; m.surface(MAT.matte, 0, 25);
          if (a) { m.box(X - .4, Y, Z, .8, tall, C * cut, tone); if (h > .5) m.box(X - .4, Y, Z + C * cut, .8, low, C * (1 - cut), shade(tone, .9)); }
          else { m.box(X, Y, Z - .4, C * cut, tall, .8, tone); if (h > .5) m.box(X + C * cut, Y, Z - .4, C * (1 - cut), low, .8, shade(tone, .9)); }
        }
      }
      m.surface(MAT.matte);
    }
    // Homes and offices laid open: furniture against the walls that are left, a lamp that still burns here and there.
    rooms() {
      const { m, b } = this, C = CELL; let left = 30; m.flag = 1;
      for (const [x, y, z] of this.holes) {
        if (left <= 0 || y < 1 || !this.solid(x, y - 1, z)) continue; const h = hash(x * 13 + z * 29 + y * 7 + (b.seed || 0) % 41); if (h < .24) continue;
        const wall = [[0, -1], [0, 1], [-1, 0], [1, 0]].find(([a, c]) => this.solid(x + a, y, z + c)); if (!wall && h < .5) continue; left--;
        // Furniture faces away from its wall: local z runs from the wall into the room.
        const cx = b.x + (x + .5) * C, cz = b.z + (z + .5) * C, yaw = wall ? Math.atan2(-wall[0], -wall[1]) : Math.floor(h * 40) * Math.PI / 2, c = Math.cos(yaw), s = Math.sin(yaw), Y = y * C + .3, start = m.count, put = (X, Q, Z, W, H, D, color, mat = MAT.matte) => { m.surface(mat, 0, 25 + h * 50); m.box(X, Q, Z, W, H, D, color, 31, .8); }, tone = ['#b5614a', '#5a8a90', '#c9a24f', '#7f8f6a', '#8b6d86'][Math.floor(h * 50) % 5], wood = ['#7b5a3e', '#93704c', '#5d4534'][Math.floor(h * 30) % 3];
        const kind = this.style === 'warehouse' ? 6 + Math.floor(h * 20) % 2 : ['office', 'tower'].includes(this.style) ? 4 + Math.floor(h * 30) % 3 : Math.floor(h * 60) % 5;
        if (kind === 0) { put(-2.4, 0, -3.6, 4.8, 1.3, 6.4, wood); put(-2.2, 1.3, -3.4, 4.4, .7, 6, '#eee4cc'); put(-2.2, 1.9, -1, 4.4, .4, 3.7, tone); put(-2.5, 0, -3.9, 5, 3.4, .5, wood); put(-1.8, 2, -3.2, 3.6, .5, 1.3, '#fbf5e4'); }
        else if (kind === 1) { put(-3.2, 0, -3.5, 6.4, 1.5, 2.6, tone); put(-3.2, 1.5, -3.6, 6.4, 1.9, .9, shade(tone, .85)); for (const e of [-3.4, 2.7]) put(e, 0, -3.5, .7, 2.3, 2.7, shade(tone, .8)); put(-1.4, 0, .4, 2.8, 1.1, 1.8, wood); }
        else if (kind === 2) { put(-1.9, 1.8, -1.8, 3.8, .35, 3.6, wood); for (const e of [-1.7, 1.4]) for (const f of [-1.6, 1.3]) put(e, 0, f, .3, 1.8, .3, wood); for (const e of [-3.2, 2.1]) { put(e, 0, -.6, 1.2, 1.1, 1.2, tone); put(e < 0 ? e : e + 1, 1.1, -.6, .25, 1.6, 1.2, tone); } }
        else if (kind === 3) { put(-3.4, 0, -3.7, 3, 5.8, 1.7, wood); put(-1.98, .4, -2, .16, 5, .1, '#e8dcc0'); put(.3, 0, -3.7, 3, 2.6, 1.5, '#e9e2cf'); put(.5, 2.6, -3.5, 1, 1.5, .8, tone); }
        else if (kind === 4) { put(-3, 1.9, -3.4, 6, .3, 2.6, '#cbb48c'); put(-2.9, 0, -3.3, 1.4, 1.9, 2.3, '#8d9790'); put(2.6, 0, -3.3, .3, 1.9, 2.3, '#8d9790'); put(-.9, 2.4, -3, 2.1, 1.5, .25, '#26343a'); put(-.7, 0, -.4, 1.5, 1.2, 1.5, '#39484d'); put(-.7, 1.2, .9, 1.5, 1.7, .3, '#39484d'); }
        else if (kind === 5) { for (let k = 0; k < 3; k++) { put(-3.4, k * 1.9, -3.8, 6.8, .25, 1.6, wood); for (let e = 0; e < 5; e++) if (hash(h * 71 + k * 5 + e) > .25) put(-3.2 + e * 1.3, k * 1.9 + .25, -3.6, .9, 1.3, 1.1, ['#b5614a', '#5a8a90', '#c9a24f', '#d9cdae', '#6f7f5f'][(e + k + left) % 5]); } for (const e of [-3.5, 3.3]) put(e, 0, -3.8, .3, 5.6, 1.6, wood); }
        else if (kind === 6) { put(-3, 0, -3.4, 3.4, 3.2, 3.4, '#b08a5a'); put(-2.4, 3.2, -3, 2.4, 2.2, 2.4, '#c19c69'); put(1, 0, -2.6, 2.4, 2, 2.4, '#a57f50'); }
        else { for (const e of [-2.6, .4]) { m.surface(MAT.metal, 0, 40); m.cylinder(e + 1.2, 0, -2.2, 1.2, 1.2, 3.4, e < 0 ? '#5a8a90' : '#b5614a', 8); } put(-3.2, 0, .2, 5, .5, 2.4, '#a57f50'); }
        if (this.solid(x, y + 1, z) && h > .5) { m.surface(MAT.metal); m.line([0, C - .3, 0], [.5, C - 2.6, .3], .16, '#3c4648'); m.lamp(-.3, C - 3.5, -.4, 1.6, .9, 1.5, '#ffd891'); }
        for (let i = start; i < m.count; i++) { const f = i * 7, o = i * STRIDE, F = m.f32, M = m.i8, X = F[f], Z = F[f + 2], A = M[o + 12], D = M[o + 14]; F[f] = cx + X * c + Z * s; F[f + 1] += Y; F[f + 2] = cz - X * s + Z * c; M[o + 12] = A * c + D * s; M[o + 14] = -A * s + D * c; }
      }
      m.surface(MAT.matte); m.flag = 0;
    }
    floors(y) {
      const { m, b } = this, C = CELL;
      for (const up of [true, false]) {
        const mask = new Uint8Array(b.nx * b.nz); let any = false;
        for (let z = 0; z < b.nz; z++) for (let x = 0; x < b.nx; x++) {
          const step = up ? 1 : -1;
          if (!this.solid(x, y, z) || this.solid(x, y + step, z) || (!up && y === 0)) continue;
          mask[z * b.nx + x] = this.built(x, y + step, z) ? 2 : 1; any = true;
        }
        if (!any) continue;
        const Y = (y + (up ? 1 : 0)) * C, roofs = ROOFS[Math.floor(hash((b.seed || 0) % 2917 + 3.9) * ROOFS.length)], roofColor = this.district === 'garden' && b.seed % 3 ? '#a3b286' : roofs;
        const near = (u, v) => this.torn(u, y, v) || this.scars.some(c => Math.hypot(b.x + (u + .5) * C - c.x, Y - c.y, b.z + (v + .5) * C - c.z) < c.radius + 26);
        this.rectangles(mask, b.nx, b.nz, near, (x, z, w, d, kind) => {
          const X = b.x + x * C, Z = b.z + z * C, W = X + w * C, D = Z + d * C;
          const p = up ? [[X, Y, D], [W, Y, D], [W, Y, Z], [X, Y, Z]] : [[X, Y, Z], [W, Y, Z], [W, Y, D], [X, Y, D]];
          m.surface(kind === 1 ? MAT.roof : MAT.interior, b.seed, 0, this.lit); const tone = kind === 1 ? roofColor : '#c9bda3';
          if (w * d === 1 && this.torn(x, y, z)) for (let i = 0; i < 2; i++) for (let k = 0; k < 2; k++) { const q = (up ? [[0, 1], [1, 1], [1, 0], [0, 0]] : [[0, 0], [1, 0], [1, 1], [0, 1]]).map(([a, c]) => this.lattice(x * 2 + i + a, (y + (up ? 1 : 0)) * 2, z * 2 + k + c)); m.quad(...q, tone, [0, up ? 1 : -1, 0], { soot: q.map(e => this.sootAt(...e) * (kind === 1 ? 1 : .22)), ao: up ? null : [.6, .6, .6, .6] }); }
          else m.quad(...p, tone, [0, up ? 1 : -1, 0], { soot: near(x, z) ? p.map(q => this.sootAt(...q) * (kind === 1 ? 1 : .22)) : null, ao: up ? null : [.6, .6, .6, .6] });
          if (up && kind === 2 && y > 0) for (let k = 0; k < Math.min(5, w * d); k++) {
            const h = hash(x * 13 + z * 29 + y * 7 + k * 3); m.surface(MAT.matte, 0, 70 + h * 120);
            m.lump(X + (.15 + .7 * h) * w * C, Y + .3, Z + (.15 + .7 * hash(h * 77 + k)) * d * C, .5 + h * 1.5, .4 + h * .9, .5 + h * 1.2, shade(this.wall, .6), h > .5 ? this.wall : '#a99f8c', 5, 3);
          }
        });
        if (up) this.parapet(y, mask);
      }
      m.surface(MAT.matte);
    }
    parapet(y, mask) {
      const { m, b, style } = this, C = CELL, Y = (y + 1) * C;
      const low = b.player !== undefined || this.expected, crown = y === b.ny - 1 ? this.design.crown : '', screen = crown === 'screen' && !low, h = low ? 1.1 : style === 'warehouse' ? 1 : screen ? 5.2 : { slab: 1.3, fins: 2.8, plain: 1.4 }[crown] || 2, color = screen ? blend(this.wall, '#c3ccc8', .4) : blend(this.trim, this.wall, .25);
      const roofed = (x, z) => x >= 0 && z >= 0 && x < b.nx && z < b.nz && mask[z * b.nx + x] === 1;
      const open = (x, z) => !this.built(x, y, z) && !this.solid(x, y + 1, z);
      m.surface(screen ? MAT.metal : MAT.matte);
      for (const dz of [-1, 1]) for (let z = 0; z < b.nz; z++) for (let x = 0; x < b.nx;) {
        if (!roofed(x, z) || !open(x, z + dz)) { x++; continue; }
        const s = x; while (x < b.nx && roofed(x, z) && open(x, z + dz)) x++;
        m.box(b.x + s * C, Y, b.z + (dz > 0 ? (z + 1) * C - 1 : z * C), (x - s) * C, h, 1, color);
      }
      for (const dx of [-1, 1]) for (let x = 0; x < b.nx; x++) for (let z = 0; z < b.nz;) {
        if (!roofed(x, z) || !open(x + dx, z)) { z++; continue; }
        const s = z; while (z < b.nz && roofed(x, z) && open(x + dx, z)) z++;
        m.box(b.x + (dx > 0 ? (x + 1) * C - 1 : x * C), Y, b.z + s * C, 1, h, (z - s) * C, color);
      }
    }
    entrance() {
      const { m, b } = this, C = CELL, at = Math.floor(b.nx / 2);
      if (!this.solid(at, 0, b.nz - 1)) return;
      const x = b.x + (at + .5) * C, z = b.z + b.depth, soot = this.scars.length ? this.sootAt(x, 5, z) : 0;
      m.surface(MAT.matte, 0, soot);
      m.box(x - 3.4, 3, z, 6.8, .5, 2.6, '#cfc4a8'); m.box(x - 2.4, 3.2, z, 4.8, 6, .5, this.dark); m.surface(MAT.glass, 0, soot); m.box(x - 1.9, 3.5, z + .1, 3.8, 5, .5, '#6e8f92');
      m.surface(MAT.matte, 0, soot); m.box(x - 4, 9.4, z, 8, .7, 3.6, this.trim);
      if (this.lit) { m.lamp(x - 1, 9, z + 1.2, 2, .4, 1.2, '#ffd59b'); m.lightPool(x, 3.06, z + 3, 10, 5); for (const side of [-1, 1]) m.lamp(x + side * 5 - .5, 6.4, z + .1, 1, 2.4, .6, '#ffd59b'); }
    }
    /* Lettering as a city has it: the name of the shop over its window, a narrow board that juts out over the pavement, and
       on few flat roofs the name of the house. Every name exists once per city (see `diversify`). */
    signs() {
      const { m, b } = this, own = VARIANTS.get(placeOf(b)); if (!this.lit || this.landmark || !own) return;
      const wide = (side, slice, level, from, to) => { for (let u = from; u <= to; u++) if (u < 0 || u >= (side < 2 ? b.nx : b.nz) || !this.solid(...this.cell(side, slice, u, level))) return false; return true; };
      const boards = ['#23413c', '#5b2f33', '#2c3a52', '#4a3a2c', '#37342f'], inks = ['#fff0c4', '#ffd98a', '#f3f1e4', '#ffc7a0', '#c9f0dc'], tone = b.seed % boards.length;
      if (own.shop && this.style !== 'warehouse' && b.ny > 2) {
        const side = 0, slice = b.nz - 1, H = 2.5, long = lettering(own.shop, H).width, middle = b.width / 2, u0 = middle - long / 2, reach = [Math.floor((u0 - 1.6) / CELL), Math.floor((u0 + long + 1.6) / CELL)];
        if (long < b.width - 6 && wide(side, slice, 1, ...reach)) {
          m.surface(MAT.metal); this.slab(side, slice, u0 - 1.6, u0 + long + 1.6, 10.6, 14.6, .4, 1.5, boards[tone]); this.slab(side, slice, u0 - 1.6, u0 + long + 1.6, 14.6, 15, .4, 1.9, shade(boards[tone], 1.5));
          this.letter(own.shop, H, .42, inks[tone], (u, v) => this.point(side, slice, u0 + u, 11.35 + v, 1.62), DIRECTIONS[side]);
          const p = this.point(side, slice, middle, 3.1, 7); m.lightPool(p[0], 3.08, p[2], 14, 9, inks[tone]); m.surface(MAT.matte);
        }
      }
      if (own.blade) {
        // Letters below one another on both sides of a board at right angles to the wall.
        const side = 2, slice = b.nx - 1, step = 3.7, tall = own.blade.length * step + 1.6, foot = 13, u = b.depth - 5, level = Math.floor((foot + tall) / CELL);
        if (level < b.ny && wide(side, slice, 1, b.nz - 1, b.nz - 1) && wide(side, slice, level, b.nz - 1, b.nz - 1)) {
          const at = (d, v, out) => this.point(side, slice, u + d, v, out), color = colorsOf(tone); m.surface(MAT.metal); this.slab(side, slice, u - .5, u + .5, foot, foot + tall, .8, 4.9, boards[tone]); for (const h of [foot + 1, foot + tall - 1.4]) this.slab(side, slice, u - .2, u + .2, h, h + .4, 0, .9, '#48575a');
          for (const way of [-1, 1]) { const p = at(0, 0, 0), q = at(way, 0, 0), normal = [q[0] - p[0], 0, q[2] - p[2]]; [...own.blade].forEach((sign, k) => { const w = lettering(sign, 2.7).width; this.letter(sign, 2.7, .46, color, (x, v) => at(way * .62, foot + tall - 1 - (k + 1) * step + .5 + v, 2.85 - way * (x - w / 2)), normal); }); }
          m.surface(MAT.matte);
        }
      }
      if (own.roof && !this.crown && b.player === undefined && !this.expected && !this.props.length && !this.sites.some(q => q.building === b)) {
        const side = 0, slice = b.nz - 1, H = 6.4, long = lettering(own.roof, H).width, u0 = b.width / 2 - long / 2, y = b.height;
        if (long < b.width - 6 && wide(side, slice, b.ny - 1, 1, b.nx - 2)) {
          const posts = Math.max(2, Math.round(long / 9)); m.surface(MAT.metal); for (const h of [2.4, 9.4]) this.slab(side, slice, u0 - 1, u0 + long + 1, y + h, y + h + .5, -2.7, -2.2, '#48575a');
          for (let k = 0; k <= posts; k++) { const u = u0 + long * k / posts; this.slab(side, slice, u - .25, u + .25, y, y + 10, -2.7, -2.2, '#48575a'); m.line(this.point(side, slice, u, y, -7), this.point(side, slice, u, y + 8, -2.6), .45, '#48575a'); }
          for (const [out, normal] of [[-1.9, DIRECTIONS[0]], [-2.9, DIRECTIONS[1]]]) this.letter(own.roof, H, 1, out < -2 ? shade(inks[tone], .55) : colorsOf(tone), (u, v) => this.point(side, slice, u0 + u, y + 3 + v, out), normal);
          m.surface(MAT.matte);
        }
      }
    }
    // Strokes of light, `H` high; `at` leads from the plane of the writing into the city.
    letter(word, H, width, color, at, normal) {
      const { m } = this; m.surface(MAT.neon);
      for (const [x0, y0, x1, y1] of lettering(word, H).strokes) {
        const l = Math.hypot(x1 - x0, y1 - y0) || 1, ex = (x1 - x0) / l * width / 2, ey = (y1 - y0) / l * width / 2;
        m.quad(at(x0 - ex + ey, y0 - ey - ex), at(x1 + ex + ey, y1 + ey - ex), at(x1 + ex - ey, y1 + ey + ex), at(x0 - ex - ey, y0 - ey + ex), color, normal);
      }
      m.surface(MAT.matte);
    }
    // Roof furniture stays clear of gorillas, wind markers and gameplay props.
    roof() {
      const { m, b, style } = this, C = CELL, y = b.height, top = b.ny - 1, seed = b.seed || 0;
      if (b.player !== undefined || this.expected) return;
      if (this.landmark) { this.monument(); return; }
      const blocked = (x, z, w, d) => this.sites.some(s => s.y > 1 && s.x >= x - 3 && s.x <= x + w + 3 && s.z >= z - 3 && s.z <= z + d + 3) || this.props.some(p => p.x + (p.r || 6) > x - 1 && p.x - (p.r || 6) < x + w + 1 && p.z + (p.r || 6) > z - 1 && p.z - (p.r || 6) < z + d + 1);
      const clear = (x, z, w = 1, d = 1) => { for (let k = 0; k < d; k++) for (let i = 0; i < w; i++) if (!this.solid(x + i, top, z + k)) return false; return true; };
      const free = (x, z, w, d) => clear(x, z, w, d) && !blocked(b.x + x * C, b.z + z * C, w * C, d * C);
      m.surface(MAT.matte);
      if (this.design.stack) { this.flue(top, y); return; }
      if ((this.district === 'oldtown' || (style === 'brick' && seed % 3 === 0)) && style !== 'tower' && free(0, 0, b.nx, b.nz)) {
        // Mansard roof in clay tile or slate, with dormers. Low, so that it barely exceeds the solid cells.
        const color = ['#b0614a', '#a8705a', '#6d7f86', '#9c5a48'][seed % 4], H = 7, i = 8; this.crown = H;
        m.surface(MAT.tile);
        const X = b.x - 1.2, Z = b.z - 1.2, W = b.width + 2.4, D = b.depth + 2.4, l = Math.hypot(H, i), ny = i / l, nh = H / l, U = [[0, 0], [W, 0], [W - i, l], [i, l]], V = [[0, 0], [D, 0], [D - i, l], [i, l]];
        m.quad([X, y, Z + D], [X + W, y, Z + D], [X + W - i, y + H, Z + D - i], [X + i, y + H, Z + D - i], color, [0, ny, nh], { uv: U });
        m.quad([X + W, y, Z], [X, y, Z], [X + i, y + H, Z + i], [X + W - i, y + H, Z + i], color, [0, ny, -nh], { uv: U });
        m.quad([X + W, y, Z + D], [X + W, y, Z], [X + W - i, y + H, Z + i], [X + W - i, y + H, Z + D - i], color, [nh, ny, 0], { uv: V });
        m.quad([X, y, Z], [X, y, Z + D], [X + i, y + H, Z + D - i], [X + i, y + H, Z + i], color, [-nh, ny, 0], { uv: V });
        m.surface(MAT.roof, seed); m.quad([X + i, y + H, Z + D - i], [X + W - i, y + H, Z + D - i], [X + W - i, y + H, Z + i], [X + i, y + H, Z + i], shade(color, .8), [0, 1, 0]);
        m.surface(MAT.matte);
        for (let u = 1; u < b.nx - 1; u += 2) for (const s of [0, 1]) {
          const x = b.x + u * C + 1.5, z = s ? b.z + b.depth - 5.2 : b.z - .6;
          m.box(x, y + .6, z, 5, 4.4, 5.8, '#e4d8ba'); m.surface(MAT.glass); m.box(x + 1.2, y + 1.6, s ? z + 5.7 : z - .2, 2.6, 2.6, .3, '#5c7378'); m.surface(MAT.tile); m.frustum(x - .5, y + 5, z - .3, 6, 2, 6.4, 2.6, color, .2); m.surface(MAT.matte);
        }
        for (const [cx, cz] of [[.28, .5], [.74, .42]]) { const x = b.x + b.width * cx, z = b.z + b.depth * cz; m.box(x, y + H, z, 3, 5, 4.5, '#a5644f'); m.box(x - .4, y + H + 5, z - .4, 3.8, .8, 5.3, '#d8c9a5'); }
        return;
      }
      if (style === 'warehouse' && free(0, 0, b.nx, b.nz)) {
        // Saw-tooth north lights: nobody stands up there.
        this.crown = null;
        for (let u = 0; u + 1 < b.nx; u += 2) {
          const x = b.x + u * C, z = b.z + 1, d = b.depth - 2; m.surface(MAT.metal);
          m.quad([x, y + .2, z + d], [x + 14, y + 6, z + d], [x + 14, y + 6, z], [x, y + .2, z], '#8d9a94', norm([-.38, 1, 0]));
          m.surface(MAT.glass); m.quad([x + 14, y, z + d], [x + 14, y, z], [x + 14, y + 6, z], [x + 14, y + 6, z + d], '#9bc0c0', [1, 0, 0]);
          m.surface(MAT.metal); m.triangle([x, y, z + d], [x + 14, y, z + d], [x + 14, y + 6, z + d], '#7a8781', [0, 0, 1]); m.triangle([x + 14, y, z], [x, y, z], [x + 14, y + 6, z], '#7a8781', [0, 0, -1]);
        }
        m.surface(MAT.matte); return;
      }
      if (style === 'deco' && seed % 2 === 0) {
        const cx = Math.floor(b.nx / 2) - 1, cz = Math.floor(b.nz / 2) - 1;
        if (free(cx, cz, 2, 2)) {
          const x = b.x + cx * C, z = b.z + cz * C;
          m.box(x + 1, y, z + 1, 14, 5, 14, this.trim); m.box(x + 3, y + 5, z + 3, 10, 4, 10, blend(this.wall, this.trim, .5)); m.surface(MAT.metal); m.frustum(x + 4, y + 9, z + 4, 8, 9, 8, 3.4, '#c9a45c');
          m.box(x + 7.6, y + 18, z + 7.6, .8, 12, .8, '#d8bd7c'); m.surface(MAT.matte); return;
        }
      }
      if (style === 'tower') {
        const cx = Math.floor(b.nx / 2) - 1, cz = Math.floor(b.nz / 2) - 1;
        if (free(cx, cz, 2, 2)) {
          const x = b.x + cx * C, z = b.z + cz * C; m.surface(MAT.metal);
          m.box(x + 1, y, z + 1, 14, 6, 14, '#8a9b9c'); for (let k = 0; k < 6; k++) m.box(x + .8, y + 1 + k * .8, z + .8, 14.4, .25, 14.4, '#6d7f82');
          m.cylinder(x + 8, y + 6, z + 8, .8, .3, 26, '#aeb8b4', 5); m.box(x + 5.5, y + 16, z + 7.7, 5, .5, .6, '#aeb8b4');
          m.surface(MAT.beacon, seed); m.blob(x + 8, y + 32.6, z + 8, 1.1, 1.1, 1.1, '#ff5a43', 6, 4); m.surface(MAT.matte); return;
        }
      }
      const spots = [[1, 1], [b.nx - 3, b.nz - 3], [1, b.nz - 3], [b.nx - 3, 1]];
      let variant = seed % 11, placed = 0;
      for (const [sx, sz] of spots) {
        if (sx < 0 || sz < 0 || placed >= 3 || !free(sx, sz, 2, 2)) continue;
        this.furniture(variant, b.x + sx * C, y, b.z + sz * C); variant = (variant + 3) % 11; placed++;
      }
      this.stack(free, seed, y);
      // Small vents and pipes everywhere else.
      m.flag = 1;
      for (let i = 0; i < 4; i++) {
        const x = 1 + Math.floor(hash(seed + i) * (b.nx - 2)), z = 1 + Math.floor(hash(seed + i * 7 + 3) * (b.nz - 2));
        if (spots.some(([a, c]) => x >= a && x < a + 2 && z >= c && z < c + 2) || !free(x, z, 1, 1)) continue;
        m.surface(MAT.metal); if (i % 2) m.box(b.x + x * C + 2, y, b.z + z * C + 2, 4, 3, 4, '#8b9994'); else { m.cylinder(b.x + x * C + 4, y, b.z + z * C + 4, .8, .8, 3.4, '#9aa39a', 6); m.cylinder(b.x + x * C + 4, y + 3.4, b.z + z * C + 4, 1.5, .4, 1, '#7d8983', 6); }
      }
      m.surface(MAT.matte); m.flag = 0;
    }
    // Brick chimneys and steel flues; the renderer lets some of them smoke.
    stack(free, seed, y) {
      const { m, b, style } = this, C = CELL, x = b.nx - 2, z = seed % 2 ? 1 : b.nz - 2; if (seed % 3 === 1 || !free(x, z, 1, 1)) return;
      const X = b.x + x * C + 4, Z = b.z + z * C + 4;
      if (style === 'brick' || style === 'warehouse' || style === 'deco') { m.box(X - 2, y, Z - 1.4, 4, 8, 2.8, '#97604c'); m.box(X - 2.4, y + 8, Z - 1.8, 4.8, .9, 3.6, '#cbbd9d'); for (const d of [-1, 1]) m.cylinder(X + d, y + 8.9, Z, .6, .5, 1.6, '#b5694f', 6); this.vents.push([X, y + 10.6, Z, 1]); }
      else { m.surface(MAT.metal); m.cylinder(X, y, Z, 1, 1, 7, '#9aa5a2', 8); m.cylinder(X, y + 7, Z, 1.7, .5, 1.2, '#7c8885', 8); this.vents.push([X, y + 8, Z, .6]); m.surface(MAT.matte); }
    }
    // Every district is recognisable by the crown of its landmark. Only stands on an intact top storey.
    // The mouth of a chimney: a dark opening within an iron ring, steps up the side, a warning light and smoke.
    flue(top, y) {
      const { m, b } = this, C = CELL; let x0 = b.nx, x1 = -1, z0 = b.nz, z1 = -1; for (let z = 0; z < b.nz; z++) for (let x = 0; x < b.nx; x++) if (this.solid(x, top, z)) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
      if (x1 < 0) return; const X = b.x + x0 * C, Z = b.z + z0 * C, w = (x1 - x0 + 1) * C, d = (z1 - z0 + 1) * C, cx = X + w / 2, cz = Z + d / 2, r = Math.min(w, d) * .30;
      m.surface(MAT.metal); m.cylinder(cx, y, cz, r + 2.2, r + 1.6, 4.6, '#5b5754', 14, false); m.cylinder(cx, y + 3.4, cz, r + 2.6, r + 2.6, 1.2, '#8a4a38', 14); m.surface(MAT.matte, 0, 200); m.cylinder(cx, y + 4.65, cz, r + .8, r + .8, .1, '#1d1a18', 14);
      m.surface(MAT.metal); for (let Y = (this.rows + 1) * C; Y < y - 2; Y += 2.4) m.box(cx - 1.1, Y, Z + d, 2.2, .35, .7, '#4b4643', 31); m.surface(MAT.beacon, b.seed); for (const s of [-1, 1]) m.blob(cx + s * (w / 2 - 1.6), y + 2.4, cz, 1, 1, 1, '#ff5a43', 6, 4); m.surface(MAT.matte); this.vents.push([cx, y + 5, cz, 2.6]);
    }
    monument() {
      const { m, b, trim } = this, y = b.height, x = b.x, z = b.z, W = b.width, D = b.depth, cx = x + W / 2, cz = z + D / 2;
      for (let i = 1; i < b.nx - 1; i++) for (let k = 1; k < b.nz - 1; k++) if (!this.solid(i, b.ny - 1, k)) return;
      if (BIOME.crowns[this.landmark]) { BIOME.crowns[this.landmark][this.second ? 1 : 0](this); m.surface(MAT.matte); return; }
      if (this.second) { this.monument2(); m.surface(MAT.matte); return; }
      if (this.landmark === 'harbor') {
        m.box(x - 2, y, z - 2, W + 4, 1.4, D + 4, '#d9cfb8'); m.surface(MAT.metal);
        for (let i = 0; i <= 8; i++) for (const [a, c] of [[x - 1.6 + (W + 2.6) * i / 8, z - 1.6], [x - 1.6 + (W + 2.6) * i / 8, z + D + 1], [x - 1.6, z - 1.6 + (D + 2.6) * i / 8], [x + W + 1, z - 1.6 + (D + 2.6) * i / 8]]) m.box(a, y + 1.4, c, .5, 3, .5, '#4a5c5e');
        for (const h of [2.8, 4.2]) { m.box(x - 1.6, y + h, z - 1.6, W + 3.2, .4, .4, '#4a5c5e'); m.box(x - 1.6, y + h, z + D + 1.2, W + 3.2, .4, .4, '#4a5c5e'); m.box(x - 1.6, y + h, z - 1.6, .4, .4, D + 3.2, '#4a5c5e'); m.box(x + W + 1.2, y + h, z - 1.6, .4, .4, D + 3.2, '#4a5c5e'); }
        m.cylinder(cx, y + 1.4, cz, 9, 9, 3.4, '#c4523e', 14); m.surface(MAT.glass); m.cylinder(cx, y + 4.8, cz, 7.6, 7.6, 8, '#cfe3dc', 14, false); m.lamp(cx - 2.4, y + 5, cz - 2.4, 4.8, 6.5, 4.8, '#fff0b8');
        m.surface(MAT.metal); for (let i = 0; i < 7; i++) { const a = i * 2 * Math.PI / 7; m.line([cx + Math.cos(a) * 7.7, y + 4.8, cz + Math.sin(a) * 7.7], [cx + Math.cos(a) * 7.7, y + 12.8, cz + Math.sin(a) * 7.7], .6, '#4a5c5e'); }
        m.cylinder(cx, y + 12.8, cz, 9, 1.2, 6, '#b04a38', 14); m.blob(cx, y + 19.4, cz, 1.3, 1.3, 1.3, '#d8bd7c', 7, 5);
      } else if (this.landmark === 'oldtown') {
        // Town hall tower: four clock faces, corner turrets and a steep slate spire.
        for (const side of [0, 1, 2, 3]) {
          const face = (u, v, o) => this.point(side, side === 0 ? b.nz - 1 : side === 2 ? b.nx - 1 : 0, u, v, o), n = DIRECTIONS[side], mid = W / 2, h = y - 11;
          for (const [r, color, o] of [[8, '#7b5f45', .9], [7, '#f3ead2', 1.1]]) for (let i = 0; i < 20; i++) { const a = i * Math.PI / 10, c = (i + 1) * Math.PI / 10; m.triangle(face(mid, h, o), face(mid + Math.cos(a) * r, h + Math.sin(a) * r, o), face(mid + Math.cos(c) * r, h + Math.sin(c) * r, o), color, n); }
          for (const [a, l, w] of [[1.1, 5.4, .7], [2.6, 3.8, 1]]) m.line(face(mid, h, 1.4), face(mid + Math.cos(a) * l, h + Math.sin(a) * l, 1.4), w, '#3c4648');
          for (let i = 0; i < 12; i++) { const a = i * Math.PI / 6; m.line(face(mid + Math.cos(a) * 5.6, h + Math.sin(a) * 5.6, 1.3), face(mid + Math.cos(a) * 6.6, h + Math.sin(a) * 6.6, 1.3), .5, '#3c4648'); }
        }
        m.box(x - 2, y - 1, z - 2, W + 4, 3, D + 4, trim); m.surface(MAT.tile); m.frustum(x + 2, y + 2, z + 2, W - 4, 11, D - 4, 9, '#5f7f7a'); m.frustum(x + 11, y + 13, z + 11, W - 22, 17, D - 22, W / 2 - 11.4, '#5f7f7a');
        for (const a of [0, W - 5]) for (const c of [0, D - 5]) { m.surface(MAT.matte); m.box(x + a, y + 2, z + c, 5, 5, 5, this.wall); m.surface(MAT.tile); m.frustum(x + a - .5, y + 7, z + c - .5, 6, 7, 6, 2.9, '#5f7f7a'); }
        m.surface(MAT.metal); m.line([cx, y + 30, cz], [cx, y + 38, cz], .7, '#d8bd7c'); m.blob(cx, y + 34, cz, 1.3, 1.3, 1.3, '#d8bd7c', 7, 5);
      } else if (this.landmark === 'garden') {
        // Planted residential tower under a glass palm house.
        for (const side of [0, 1, 2, 3]) for (let f = 1; f < b.ny; f++) for (let u = f % 2; u < b.nx; u += 2) {
          const slice = side === 0 ? b.nz - 1 : side === 2 ? b.nx - 1 : 0; if (!this.solid(...this.cell(side, slice, u, f))) continue;
          m.surface(MAT.matte); this.slab(side, slice, u * 8 + .4, u * 8 + 7.6, f * 8 - .2, f * 8 + 1.2, 0, 3.4, '#e6dfca'); m.surface(MAT.leaf);
          const h = hash(f * 7 + u * 3 + side), p = this.point(side, slice, u * 8 + 4, f * 8 + 2.6, 2.4); m.lump(p[0], p[1], p[2], 3.4, 2 + h * 2.2, 2.6, h > .5 ? '#6b8857' : '#557550', h > .5 ? '#8eab76' : '#78996e', 5, 3);
        }
        m.surface(MAT.glass); m.blob(cx, y, cz, W * .44, 15, D * .44, '#a9cfc4', 14, 8); m.surface(MAT.metal); for (let i = 0; i < 8; i++) for (let k = 0; k < 5; k++) { const a = i * Math.PI / 4, q = j => [cx + Math.cos(a) * W * .445 * Math.cos(j * .314), y + 15.2 * Math.sin(j * .314), cz + Math.sin(a) * D * .445 * Math.cos(j * .314)]; m.line(q(k), q(k + 1), .5, '#e8e2cf'); }
      } else if (this.landmark === 'industrial') {
        m.surface(MAT.metal); for (const f of [6, 12]) if (f < b.ny) { m.box(x - 1.6, f * 8, z - 1.6, W + 3.2, .8, D + 3.2, '#59686a'); }
        for (const [dx, dz, h] of [[.3, .32, 26], [.7, .66, 19]]) { const px = x + W * dx, pz = z + D * dz; m.surface(MAT.matte); m.cylinder(px, y, pz, 5.4, 4.2, h, '#b0644d', 12); m.cylinder(px, y + h * .72, pz, 4.75, 4.6, 3, '#e6dcc4', 12, false); m.surface(MAT.metal); m.cylinder(px, y + h, pz, 4.8, 4.8, 1.2, '#4a5557', 12); }
        m.surface(MAT.beacon, 3); m.blob(x + 3, y + 3, z + D - 3, 1.1, 1.6, 1.1, '#ff5a43', 6, 4);
      } else {
        // Downtown's tower wears the city's pride: a gilded banana.
        m.box(x + 5, y, z + 5, W - 10, 6, D - 10, trim); m.box(x + 9, y + 6, z + 9, W - 18, 5, D - 18, this.wall); m.box(x + 13, y + 11, z + 13, W - 26, 4, D - 26, trim);
        for (const a of [6.5, W - 8]) for (const c of [6.5, D - 8]) { m.surface(MAT.metal); m.frustum(x + a - 1, y + 6, z + c - 1, 3.5, 9, 3.5, 1.6, '#c9a45c'); }
        m.surface(MAT.metal); m.cylinder(cx, y + 15, cz, 2.6, 1.6, 5, '#c9a45c', 8); m.surface(MAT.banana);
        const spine = t => { const a = -1.25 + t * 2.5; return [cx + 5 - Math.cos(a) * 11, y + 31 + Math.sin(a) * 11.5, cz]; };
        for (let i = 0; i < 12; i++) { const a = spine(i / 12), c = spine((i + 1) / 12), r = 2.9 * Math.sin((i + .5) / 12 * Math.PI) ** .6 + .5; m.line(a, c, r * 1.7, '#edc45e', r * 1.7); m.blob(a[0], a[1], a[2], r, 1.7, r, '#edc45e', 7, 4); }
        m.surface(MAT.matte); const tip = spine(1); m.box(tip[0] - .8, tip[1] - .6, tip[2] - .8, 1.6, 2.2, 1.6, '#7c5b3c');
      }
      m.surface(MAT.matte);
    }
    // The other landmark of a district: arched steel crown, grain silo, cathedral dome, big wheel, winding tower.
    monument2() {
      const { m, b, trim, wall } = this, y = b.height, x = b.x, z = b.z, W = b.width, D = b.depth, cx = x + W / 2, cz = z + D / 2;
      const at = (side, u, v, o) => this.point(side, side === 0 ? b.nz - 1 : side === 2 ? b.nx - 1 : 0, u, v, o);
      if (this.landmark === 'downtown') {
        // Four crossed vaults, each smaller and higher than the last, with rays of lit triangles and a needle.
        const steel = '#d3dbda', shadow = '#9fb0b2'; m.surface(MAT.metal); m.box(x - .6, y, z - .6, W + 1.2, 2.4, D + 1.2, steel, 31);
        for (let i = 0; i < 4; i++) {
          const r = [22, 17, 12, 7.4][i], y0 = y + [2, 11, 20.5, 29][i], rise = 1.12, L = r, n = 9;
          for (const [ux, uz] of [[1, 0], [0, 1]]) for (let k = 0; k < n; k++) {
            const p = j => { const a = j * Math.PI / n; return [Math.cos(a) * r, Math.sin(a) * r * rise]; }, [a, h] = p(k), [c, g] = p(k + 1), P = (w, v, l) => [cx + uz * w + ux * l, y0 + v, cz - ux * w + uz * l], N = norm([uz * (a + c), (h + g) / rise, -ux * (a + c)]);
            m.surface(MAT.metal); m.quad(P(a, h, -L), P(a, h, L), P(c, g, L), P(c, g, -L), k % 2 ? steel : shadow, N);
            for (const e of [-1, 1]) { const f = [ux * e, 0, uz * e]; m.triangle(P(0, 0, e * L), P(e > 0 ? a : c, e > 0 ? h : g, e * L), P(e > 0 ? c : a, e > 0 ? g : h, e * L), k % 2 ? '#bcc8c8' : '#dfe5e2', f); if (k > 0 && k < n - 1) { const q = (j, s) => { const t = (k + j) * Math.PI / n; return P(Math.cos(t) * r * s, Math.sin(t) * r * rise * s, e * (L + .15)); }; m.surface(MAT.lamp); m.triangle(q(.5, .93), q(e > 0 ? .16 : .84, .62), q(e > 0 ? .84 : .16, .62), '#ffe0a0', f); m.surface(MAT.metal); } }
          }
        }
        m.cylinder(cx, y + 35, cz, 3.6, .3, 30, steel, 8, false); m.surface(MAT.beacon, 3); m.blob(cx, y + 65.4, cz, .9, .9, .9, '#ff5a43', 6, 4);
      } else if (this.landmark === 'harbor') {
        // Grain silo: round cells up the walls, a head house with a conveyor and a loading spout.
        for (const side of [0, 1, 2, 3]) for (let u = 0; u < W / 8; u++) for (let v = 0; v < b.ny;) {
          const slice = side === 0 ? b.nz - 1 : side === 2 ? b.nx - 1 : 0; if (!this.solid(...this.cell(side, slice, u, v))) { v++; continue; } const from = v; do v++; while (v < b.ny && v % 2 && this.solid(...this.cell(side, slice, u, v)));
          const n = DIRECTIONS[side], s = [n[2], 0, -n[0]], tone = this.paint(from); m.surface(MAT.matte);
          for (let k = 0; k < 4; k++) { const p = j => { const a = j * Math.PI / 4; return [u * 8 + 4 - Math.cos(a) * 3.7, Math.sin(a) * 2.8]; }, [a, o] = p(k), [c, q] = p(k + 1), N = j => { const t = j * Math.PI / 4, w = -Math.cos(t), e = Math.sin(t); return norm([s[0] * w + n[0] * e, 0, s[2] * w + n[2] * e]); }; m.quad(at(side, a, from * 8, o), at(side, c, from * 8, q), at(side, c, v * 8, q), at(side, a, v * 8, o), tone, [N(k), N(k + 1), N(k + 1), N(k)]); }
        }
        m.surface(MAT.matte); m.box(x - 3, y - .4, z - 3, W + 6, 1.8, D + 6, '#b9b09c', 63); m.box(x + 3, y + 1.4, z + 5, W - 6, 11, D - 10, '#c7bda4', 31); m.surface(MAT.tile); m.frustum(x + 2, y + 12.4, z + 4, W - 4, 5, D - 8, 0, '#8a5a4a', D / 2 - 4.2); m.surface(MAT.matte);
        for (const e of [z + 4.7, z + D - 5]) for (let k = 0; k < 4; k++) m.lamp(x + 5.4 + k * 5.6, y + 5, e, 3.4, 4, .3, '#ffd89a');
        m.surface(MAT.metal); m.box(x + W / 2 - 4, y + 17, cz - 4, 8, 8, 8, '#8d9890', 31); m.line([cx, y + 21, cz], [x + W + 5, y + 6, cz], 2.6, '#a04b3a'); m.line([x + W + 5, y + 6, cz], [x + W + 5, y - 10, cz], 1.5, '#a04b3a'); m.line([cx, y + 25, cz], [cx, y + 36, cz], .6, '#4a5c5e'); m.surface(MAT.beacon, 3); m.blob(cx, y + 36.4, cz, .9, .9, .9, '#ff5a43', 6, 4);
      } else if (this.landmark === 'oldtown') {
        // Cathedral: rose windows, a drum with columns and a ribbed copper dome between four small ones.
        const copper = '#6da18f', glow = ['#e0a24a', '#5f93a8', '#c4624a', '#7fa36a'];
        for (const side of [0, 1, 2, 3]) { const n = DIRECTIONS[side], mid = W / 2, h = y - 12, p = (a, r, o) => at(side, mid + Math.cos(a) * r, h + Math.sin(a) * r, o); for (let i = 0; i < 16; i++) { const a = i * Math.PI / 8, c = a + Math.PI / 8; m.surface(MAT.matte); m.triangle(at(side, mid, h, .7), p(a, 9, .7), p(c, 9, .7), '#c9b893', n); m.surface(MAT.lamp); m.triangle(p((a + c) / 2, 2, .95), p(a + .05, 7.6, .95), p(c - .05, 7.6, .95), glow[i % 4], n); } m.lamp(...at(side, mid, h, .8).map(v => v - .9), 1.8, 1.8, 1.8, '#f0c878'); }
        m.surface(MAT.matte); m.box(x - 1.8, y - 1, z - 1.8, W + 3.6, 3, D + 3.6, trim); m.cylinder(cx, y + 2, cz, 16.6, 16.6, 10, wall, 16, false); for (let i = 0; i < 16; i++) { const a = i * Math.PI / 8, c = a + Math.PI / 16; m.line([cx + Math.cos(a) * 17.2, y + 2, cz + Math.sin(a) * 17.2], [cx + Math.cos(a) * 17.2, y + 11.6, cz + Math.sin(a) * 17.2], 1.5, '#efe4c9'); if (i % 2) m.lamp(cx + Math.cos(c) * 16 - .9, y + 4.4, cz + Math.sin(c) * 16 - .9, 1.8, 5, 1.8, '#ffcf85'); }
        m.cylinder(cx, y + 11.6, cz, 18.4, 17.6, 1.6, trim, 16); m.surface(MAT.tile); const dome = (X, Y, Z, r, h, slices) => { for (let j = 0; j < 5; j++) { const p = k => [Math.cos(k * Math.PI / 10) * r, Y + Math.sin(k * Math.PI / 10) * h], [r0, y0] = p(j), [r1, y1] = p(j + 1); m.cylinder(X, y0, Z, r0, Math.max(.05, r1), y1 - y0, copper, slices, false); } }; dome(cx, y + 13.2, cz, 17, 18, 16);
        m.surface(MAT.metal); for (let i = 0; i < 8; i++) for (let j = 0; j < 4; j++) { const a = i * Math.PI / 4, p = k => [cx + Math.cos(a) * 17.2 * Math.cos(k * Math.PI / 10), y + 13.3 + 18.2 * Math.sin(k * Math.PI / 10), cz + Math.sin(a) * 17.2 * Math.cos(k * Math.PI / 10)]; m.line(p(j), p(j + 1), .7, '#8fbfac'); }
        m.surface(MAT.matte); m.cylinder(cx, y + 30.4, cz, 3.4, 3.2, 6, '#efe4c9', 8); m.surface(MAT.tile); m.cylinder(cx, y + 36.4, cz, 4, .3, 5, copper, 8, false); m.surface(MAT.metal); m.blob(cx, y + 42, cz, 1.4, 1.4, 1.4, '#d8bd7c', 7, 5); m.line([cx, y + 42, cz], [cx, y + 48, cz], .7, '#d8bd7c'); m.line([cx - 1.6, y + 46, cz], [cx + 1.6, y + 46, cz], .7, '#d8bd7c');
        for (const a of [3.4, W - 3.4]) for (const c of [3.4, D - 3.4]) { m.surface(MAT.matte); m.cylinder(x + a, y + 2, z + c, 3.4, 3.2, 7, wall, 8, false); m.surface(MAT.tile); dome(x + a, y + 9, z + c, 3.7, 4.6, 8); }
      } else if (this.landmark === 'garden') {
        // The big wheel on the roof. It turns in the dynamic layer; a falling house takes it along.
        m.box(x + 3, y, z + 4, W - 6, 3, D - 8, '#a77f5a', 31); for (let k = 0; k < 6; k++) m.lamp(x + 5 + k * 5.6, y + 3, z + D - 5.4, .8, 1.2, .8, '#ffd08a');
        for (const e of [-6, 6]) for (const s of [-1, 1]) { m.surface(MAT.metal); m.line([cx + s * 13, y + 2, cz + e * 1.5], [cx, y + 29, cz + e * .6], 1.7, '#efe9da', 1.2); m.line([cx + s * 7, y + 14.6, cz + e * 1.1], [cx + s * 7 - s * 14, y + 14.6, cz + e * 1.1], .6, '#efe9da'); }
        m.box(cx - 4, y + 3, cz + 9, 8, 6, 5, '#b75f49', 31); m.surface(MAT.tile); m.frustum(cx - 5, y + 9, cz + 8, 10, 3, 7, 4.6, '#e0c275', 3.2); if (this.falling) bigWheel(m, cx, y + 29, cz, .3);
      } else {
        // Winding tower of a mine: raked struts, two rope wheels, engine house with lit windows.
        const steel = '#3f7a70', top = y + 38; m.box(x + 2, y, z + 3, 15, 10, D - 6, '#8a5646', 31); m.surface(MAT.tile); m.frustum(x + 1.4, y + 10, z + 2.4, 16.2, 5, D - 4.8, 8, '#6f625a', .6); m.surface(MAT.matte); for (let k = 0; k < 4; k++) m.lamp(x + 16.9, y + 3, z + 7 + k * 7.4, .3, 4.4, 3.4, '#ffd89a');
        m.surface(MAT.matte); const X = x + W - 11; for (const e of [-1, 1]) { const Z = cz + e * 6; for (const s of [-1, 1]) m.line([X + s * 5.5, y, cz + e * 8.5], [X + s * 3.4, top, Z], 1.7, steel); m.line([x + 3, y + 11, cz + e * 12], [X - 3.4, top - 1, Z], 2.2, steel); for (let k = 0; k < 4; k++) { const a = y + 2 + k * 9, w = 5.4 - k * .55, d = 8.4 - k * .65; m.line([X - w, a, cz + e * d], [X + w - .5, a + 9, cz + e * (d - .6)], .7, steel); m.line([X - w, a + 9, cz + e * (d - .6)], [X + w, a + 9, cz + e * (d - .6)], .8, steel); m.line([X + e * w, a, cz - d], [X + e * (w - .5), a + 9, cz + d - .6], .7, steel); } }
        m.box(X - 6.5, top, cz - 8, 13, 1.2, 16, '#3f5c5a', 63); for (const e of [-3.4, 3.4]) { const p = (a, r) => [X + Math.cos(a) * r, top + 7.4 + Math.sin(a) * r, cz + e]; for (let i = 0; i < 12; i++) { m.line(p(i * Math.PI / 6, 7), p((i + 1) * Math.PI / 6, 7), 1.1, '#b8503c'); if (i % 2) m.line(p(i * Math.PI / 6, 0), p(i * Math.PI / 6, 7), .5, '#d8cbb0'); } m.line([X - 7, top + 7.4, cz + e], [x + 10, y + 13, cz + e], .35, '#59686a'); m.line([X + 7, top + 7, cz + e], [X + 6, y, cz + e], .35, '#59686a'); }
        for (const e of [-6.5, 6.5]) m.line([X - 6, top + 1, cz + e], [X, top + 8, cz + e], 1, steel), m.line([X + 6, top + 1, cz + e], [X, top + 8, cz + e], 1, steel); m.line([X, top + 8, cz - 7], [X, top + 8, cz + 7], 1.4, steel); m.line([X, top + 8, cz], [X, top + 17, cz], .7, steel); m.surface(MAT.beacon, 3); m.blob(X, top + 17.6, cz, 1, 1.2, 1, '#ff5a43', 6, 4);
      }
    }
    furniture(variant, x, y, z) {
      const m = this.m;
      if (variant === 0) {
        m.box(x, y, z, 16, 1.4, 16, '#7b8e8d'); m.surface(MAT.glass);
        m.quad([x, y + 1.4, z + 16], [x + 8, y + 7, z + 16], [x + 8, y + 7, z], [x, y + 1.4, z], '#8fbcbd', norm([-.7, 1, 0])); m.quad([x + 8, y + 7, z + 16], [x + 16, y + 1.4, z + 16], [x + 16, y + 1.4, z], [x + 8, y + 7, z], '#a8cfca', norm([.7, 1, 0]));
        m.triangle([x, y + 1.4, z + 16], [x + 16, y + 1.4, z + 16], [x + 8, y + 7, z + 16], '#8fbcbd', [0, 0, 1]); m.triangle([x + 16, y + 1.4, z], [x, y + 1.4, z], [x + 8, y + 7, z], '#8fbcbd', [0, 0, -1]);
        m.surface(MAT.matte); m.line([x + 8, y + 7, z], [x + 8, y + 7, z + 16], .9, '#e2d5b3');
      } else if (variant === 1) {
        for (const dx of [0, 9.5]) { m.box(x + dx, y, z, 6.5, 2.4, 15, '#9b7865'); m.surface(MAT.leaf); for (let i = 0; i < 3; i++) m.blob(x + dx + 3.2, y + 3.4, z + 2.6 + i * 4.9, 3.1, 2.3 + i % 2, 2.8, i % 2 ? '#86a06d' : '#6f9166', 5, 3); m.surface(MAT.matte); }
        for (const dx of [.5, 14.5]) for (const dz of [.5, 14.5]) m.box(x + dx, y, z + dz, .9, 11, .9, '#8c8068');
        for (let k = 0; k < 6; k++) m.box(x - .5, y + 11, z + k * 2.9, 17, .7, .7, '#bba887');
      } else if (variant === 2) {
        for (const dz of [0, 8.5]) { m.box(x, y, z + dz + 5.5, 16, 4.4, .8, '#647b7b'); m.surface(MAT.glass); m.quad([x, y + .8, z + dz], [x, y + 4.8, z + dz + 6.4], [x + 16, y + 4.8, z + dz + 6.4], [x + 16, y + .8, z + dz], '#4d7089', norm([0, 1, -.62])); m.surface(MAT.matte); for (const dx of [0, 5.2, 10.5, 15.7]) m.line([x + dx, y + .95, z + dz], [x + dx, y + 4.95, z + dz + 6.4], .35, '#b7c8c8'); }
      } else if (variant === 3) {
        // Stair head with a door and a service light.
        m.box(x + 2, y, z + 2, 11, 8, 9, blend(this.wall, '#cfc7ae', .4)); m.box(x + 1.4, y + 8, z + 1.4, 12.2, .9, 10.2, '#cfc7ae'); m.box(x + 5, y, z + 11, 3.6, 6, .3, '#6a5a4c'); m.lamp(x + 6, y + 6.6, z + 11, 1.6, .7, .5, '#ffd59b');
      } else if (variant === 4) {
        m.surface(MAT.metal); m.box(x, y, z, 11, 7, 9, '#879a95'); for (let k = 0; k < 5; k++) m.box(x + 11, y + 1 + k * 1.1, z + 1, .4, .6, 7, '#5d7274'); m.cylinder(x + 5.5, y + 7, z + 4.5, 3.4, 3.4, .9, '#6d7f7e', 10); m.box(x + 11, y, z + 11, 5, 4, 5, '#697f7c'); m.box(x + 5, y + 1.4, z + 9, 2, 2, 7, '#a7b0a8'); m.surface(MAT.matte);
      } else if (variant === 6) {
        // Terrace: decking, parasols, loungers and a string of lamps.
        this.terrace ??= [x, z]; m.box(x, y, z, 16, .5, 16, '#a98862'); for (const [dx, dz, c] of [[4, 4, '#c9674c'], [11.5, 11, '#5b8f8c']]) { m.box(x + dx - .25, y, z + dz - .25, .5, 6.4, .5, '#d8cba9'); m.cylinder(x + dx, y + 6, z + dz, 4, .2, 1.8, c, 8); m.cylinder(x + dx, y + .5, z + dz, 1.8, 1.8, 2, '#e6dabb', 8); }
        for (const dz of [9, 12.4]) { m.box(x + 1.4, y + .5, z + dz, 5.6, .9, 2, '#e8dfc6'); m.box(x + 1.4, y + 1.4, z + dz, .7, 1.8, 2, '#e8dfc6'); }
        for (let k = 0; k < 6; k++) m.lamp(x + k * 3 + .2, y + 6.6 - Math.sin(k / 5 * Math.PI) * 1.4, z + 15.4, .8, .8, .8, '#ffdc9b'); for (const dx of [0, 15.4]) m.box(x + dx, y, z + 15.4, .6, 7.4, .6, '#6d5f4d');
      } else if (variant === 7) {
        // Duct run with an extractor and cable tray.
        m.surface(MAT.metal); m.box(x, y + 1, z + 2, 16, 2.6, 2.6, '#a9b3af'); m.box(x + 13.4, y + 1, z + 2, 2.6, 2.6, 13, '#a0aaa6'); for (let k = 0; k < 5; k++) m.box(x + k * 3 + .4, y + .9, z + 1.8, .35, 2.9, 3, '#7e8a87'); m.box(x + 1, y, z + 8, 7, 5, 7, '#8b9793'); m.cylinder(x + 4.5, y + 5, z + 11.5, 2.8, 2.8, 1, '#5f6f70', 10); m.box(x + 9.4, y, z + 6, 1, .5, 10, '#6c7876');
      } else if (variant === 8) {
        // Antennas and dishes.
        m.surface(MAT.metal); m.box(x + 6, y, z + 6, 4, 1, 4, '#7d8986'); m.cylinder(x + 8, y + 1, z + 8, .45, .25, 11, '#b7c0bb', 5); for (const h of [6, 8, 10]) m.box(x + 5.6 + h * .1, y + h, z + 7.85, 5 - h * .2, .25, .3, '#b7c0bb');
        for (const [dx, dz, a] of [[2.5, 3, .6], [13, 4, 2.2], [3, 13, 5]]) { m.box(x + dx - .3, y, z + dz - .3, .6, 2.6, .6, '#8b9793'); m.cylinder(x + dx + Math.cos(a) * .6, y + 2.6, z + dz + Math.sin(a) * .6, .4, 2, 1.1, '#e4e0d2', 9, false); }
      } else if (variant === 9) {
        // Washing lines.
        for (const dx of [1, 14.4]) { m.box(x + dx, y, z + 3, .6, 6.4, .6, '#7b6a55'); m.box(x + dx, y, z + 12, .6, 6.4, .6, '#7b6a55'); }
        for (const [r, dz] of [[0, 3.2], [1, 12.2]]) { m.box(x + 1, y + 6, z + dz, 13.8, .15, .15, '#e8e2d2'); for (let k = 0; k < 6; k++) if ((k + r + (this.b.seed || 0)) % 4) m.box(x + 2 + k * 2, y + 6 - 2.4 - k % 3 * .6, z + dz, 1.7, 2.4 + k % 3 * .6, .15, ['#f0ead9', '#7fa3ad', '#cf7d68', '#d8b463', '#f0ead9', '#8fa57f'][(k + r) % 6], 63, 1); }
      } else if (variant === 10) {
        // Glazed studio.
        m.box(x + 1, y, z + 1, 14, 1.2, 12, '#d8cdb0'); m.surface(MAT.glass); m.box(x + 1.4, y + 1.2, z + 1.4, 13.2, 5.6, 11.2, '#9cc2c1', 15); m.surface(MAT.metal); for (let k = 0; k <= 4; k++) for (const dz of [1.1, 12.4]) m.box(x + 1.2 + k * 3.25, y + 1.2, z + dz, .4, 5.6, .5, '#4f5f60', 31); m.box(x + .6, y + 6.8, z + .6, 14.8, .8, 12.8, '#566567'); m.surface(MAT.matte); m.lamp(x + 6, y + 6.2, z + 6, 4, .5, 2, '#ffe2ae');
      } else {
        // Billboard frame facing the street.
        m.surface(MAT.metal); for (const dx of [1, 14]) { m.box(x + dx, y, z + 12, .9, 13, .9, '#566669'); m.line([x + dx + .4, y, z + 5], [x + dx + .4, y + 9, z + 12], .6, '#566669'); }
        m.surface(MAT.matte); m.box(x - 1, y + 4, z + 13, 18, 9, .7, '#e7dbbd'); m.box(x, y + 4.8, z + 13.7, 16, 7.4, .1, ['#cf7552', '#4f8480', '#d9ac54'][(this.b.seed || 0) % 3]); m.surface(MAT.banana); for (let i = 0; i < 6; i++) { const a = i * .45 + .3; m.box(x + 8 - Math.cos(a) * 4.4, y + 10.2 - Math.sin(a) * 3.6, z + 13.8, 1.7, 1.7, .3, '#ffdf72', 63, 1); }
        m.surface(MAT.matte); for (const dx of [3, 12]) m.lamp(x + dx, y + 13.2, z + 14.2, 1, .5, 1.6, '#ffe6b4');
      }
      m.surface(MAT.matte);
    }
    // A heap of masonry leans against the wall below every wound and spills over the pavement.
    rubble() {
      const { m, b } = this, scars = this.scars.length ? this.scars : [{ x: b.x + b.width / 2, y: 20, z: b.z + b.depth + 6, radius: 14 }];
      const share = clamp(this.damage / 26, .5, 4.5);
      scars.slice(-4).forEach((c, index) => {
        const distances = [c.z - b.z - b.depth, b.z - c.z, c.x - b.x - b.width, b.x - c.x], side = distances.indexOf(Math.max(...distances)), along = side < 2;
        const centre = clamp(along ? c.x : c.z, (along ? b.x : b.z) + 6, (along ? b.x + b.width : b.z + b.depth) - 6), size = Math.min(4, share) / Math.sqrt(scars.length > 1 ? 1.6 : 1), spread = 9 + size * 5, n = Math.round(18 + size * 17);
        const heap = 1.6 + size * 1.7;
        const at = (k, out) => side === 0 ? [k, b.z + b.depth + out] : side === 1 ? [k, b.z - out] : side === 2 ? [b.x + b.width + out, k] : [b.x - out, k];
        // The heap is a few flat mounds, then masonry from dust to whole slabs of wall leaning on it.
        const facade = this.skin, pale = '#9d9282'; m.surface(MAT.matte, 0, 40);
        for (let i = 0; i < 4; i++) { const h = hash(i * 7 + c.x), k = centre + (i - 1.5) * spread * .42, [x, z] = at(k, 1 + h * 2), long = spread * (.34 + h * .2), deep = 2.4 + size * (1 - Math.abs(i - 1.5) * .3); m.lump(x, 2.8, z, along ? long : deep, heap * (1 - Math.abs(i - 1.5) * .3) * (.7 + h * .5), along ? deep : long, shade(pale, .7), pale, 8, 5); }
        for (let i = 0; i < n; i++) {
          const h = hash(i * 3 + c.x + index), q = hash(i * 7 + c.z), out = q * q * (7 + size * 3), k = centre + (h - .5) * 2 * spread * (1 - q * .3), [x, z] = at(k, out + .6), lift = heap * (1 - q) * Math.max(0, 1 - Math.abs(h - .5) * 1.8), big = hash(i * 11 + c.y) ** 3, s = .7 + big * 7.5 * (1 - q * .5), yaw = h * 6.3;
          if (s > 2.6) m.shard(x, 3 + lift + s * .28, z, s * 1.7, s * 1.2, .9 + big, yaw, .5 + q * 1.5, (h - .5) * 2, i % 3 ? { mat: facade, color: this.wall, seed: b.seed, side: i % 4, uv: [(i % 5) * 8, 8 + (i % 7) * 8], rough: .5, soot: 40 + q * 60, core: i % 2 ? '#96604a' : '#a3917a' } : { color: '#b7ae9c', rough: .5, soot: 40 });
          else { m.surface(MAT.matte, 0, 25 + q * 60); m.lump(x, 2.9 + lift, z, s * .8, s * .55, s * .7, shade(i % 2 ? this.wall : '#a99f8c', .62), i % 3 === 0 ? '#b8ae9a' : i % 3 === 1 ? this.wall : '#96604a', 5, 3); }
          if (i % 7 === 0) { m.surface(MAT.metal, 0, 60); const p = [x + (h - .5) * 3, 5 + lift + q * 2, z + (q - .5) * 3]; m.line([x, 3 + lift, z], p, .3, '#6b5546'); m.line(p, [p[0] + (q - .5) * 5, p[1] + 1 - h * 2, p[2] + (h - .5) * 5], .26, '#7a5a45', .18); }
          if (i % 11 === 5) { m.surface(MAT.glass); m.chunk(x + 1, 3.2 + lift, z + 1, 1.4 + q * 2, .12, 1 + h * 1.4, yaw, (q - .5) * .6, '#a9cdd0'); }
        }
      });
      m.surface(MAT.matte);
    }
  }
  /* ---- Landscape, streets, open plots ---- */
  const noise2 = (x, z) => .5 + .27 * Math.sin(x * .0043 + 1.3) * Math.cos(z * .0051 + .4) + .15 * Math.sin(x * .0112 + z * .0071 + 2) + .08 * Math.sin(x * .023 - z * .019);
  const PLANTS = [['#64845c', '#8aa56c'], ['#7f9a5e', '#a5b879'], ['#5b7d64', '#7fa07c'], ['#c08a94', '#dfb0b2'], ['#b0794a', '#d0a05c'], ['#4f7059', '#6b8f6c'], ['#8c9a58', '#b3b872']];
  // Value noise and a ridged sum of it for real mountains.
  const patch = (x, z) => { const i = Math.floor(x), j = Math.floor(z), u = smoothstep(x - i), v = smoothstep(z - j), h = (a, b) => hash(a * 57.31 + b * 131.7); return (h(i, j) * (1 - u) + h(i + 1, j) * u) * (1 - v) + (h(i, j + 1) * (1 - u) + h(i + 1, j + 1) * u) * v; };
  const ridges = (x, z) => { let sum = 0, amp = .58, f = 1; for (let k = 0; k < 4; k++) { const n = 1 - Math.abs(2 * patch(x * f + k * 17, z * f - k * 9) - 1); sum += amp * n * n; amp *= .46; f *= 2.1; } return sum; };
  /* What surrounds the city. The water in front of it is always there; `far` is the distance to the opposite shore. */
  const LANDS = {
    coast: { woods: [0, 1, 2, 3, 4, 5, 6, 7, 8], crops: ['#a3b170', '#cbbd7a', '#8ba561', '#bcab7d', '#d9c763', '#7e9a5b', '#9db07b', '#b09672', '#93a868', '#c4b98a'], base: '#8fa368' },
    mountains: { far: 708, woods: [0, 2, 3, 4, 5, 6, 7, 8], pines: true, crops: ['#8fae67', '#9ab872', '#83a35e', '#a4bd7a', '#7f9d5c', '#94b06b'], base: '#88a863' },
    river: { far: 280, woods: [0, 1, 2, 3, 5, 6, 7, 8], crops: ['#8fa95f', '#7f9f58', '#a7b56f', '#92a55c', '#b9b271', '#7a985a', '#9fae68'], base: '#87a060' },
    island: { woods: [0, 2, 3, 4, 5], crops: ['#7fae6b', '#94b572', '#b7b877', '#86a862', '#a9ba7c'], base: '#86ac69', reach: 520 },
    plains: { far: 968, woods: [0, 8], crops: ['#cdbd74', '#c6b378', '#bba56c', '#a3b06c', '#d0c27c', '#bba776', '#c6bd8c', '#b9ad80', '#a9ab74', '#8fa668', '#98a872', '#b4b27a'], base: '#aeb074' }
  };
  Object.assign(LANDS, LANDS3D.lands);
  const PLAIN = { paving: '#bdb59f', lawn: ['#9aab78', '#8ea470'], bed: ['#8ca06e', '#9aa878'], soil: '#9da287', path: '#bfb08f' };
  BIOME = LANDS3D.create({ MAT, rgb, shade, blend, clamp, norm, hash, smoothstep, noise2, patch, ridges, directions: DIRECTIONS });
  class Landscape {
    constructor(m, game) {
      this.kind = LANDS[game.landscape] ? game.landscape : 'coast'; this.land = LANDS[this.kind];
      Object.assign(this, { m, game, layout: streetLayout(game), coast: coastline(game), district: game.district?.id || 'downtown' }); this.ground3 = LANDS3D.grounds[this.district] || PLAIN;
      this.seed = (game.plots[0]?.seed || 0) % 1000;
      const { left, right, back, front, shore } = this.bounds = this.layout.bounds, middle = (left + right) / 2;
      // Both water lines lie where the engine has them as far as a banana may come down near the city; only beyond do they wander.
      const wander = this.coast; this.away = x => smoothstep((Math.abs(x - middle) - (right - left) / 2 - 150) / 360); this.coast = x => { const k = this.away(x); return k ? shore + 44 + (wander(x) - shore - 44) * k : shore + 44; };
      this.pond = { x: left - 190, y: .15, z: front - 215, rx: 88, rz: 56 };
      const north = this.layout.streets.filter(s => Math.abs(s.uz) > .9 && !s.ring && Math.min(s.z1, s.z2) < back + 40).sort((a, b) => Math.abs(a.x1 - middle) - Math.abs(b.x1 - middle))[0];
      this.north = north ? north.x1 : middle; this.middle = middle;
      this.volcano = { x: left + (right - left) * .26, z: back - 300, r: 310, h: 430 };
      // The painted map of fields, lanes and villages covers this frame.
      this.frame = { x: middle - 2100, z: back - 1950, w: 4200, d: shore + 100 - back + 1950 };
      this.villages = [[left - 640, (back + front) / 2 - 60], [right + 590, back - 120], [this.north - 330, back - 640], [this.north + 520, back - 900]].map(([x, z], i) => ({ x, z, r: 78 + hash(i + this.seed) * 34 })).filter(v => this.dry(v.x, v.z, 60));
      this.woodland = [[left - 330, back - 40, 150, 120], [left - 400, front - 330, 170, 130], [right + 300, front - 230, 150, 120], [right + 330, back - 420, 200, 150], [left + 60, back - 330, 190, 110], [this.north + 300, back - 330, 170, 100], [left - 760, back - 420, 260, 190], [this.north - 40, back - 960, 330, 170], [right + 880, back + 180, 210, 260]].filter((w, i) => this.land.woods.includes(i));
    }
    // Opposite shore of a lake or river; without one the sea is open.
    farShore(x) { return this.land.far ? this.bounds.shore + 44 + this.land.far + this.away(x) * (this.kind === 'river' ? .25 : 1) * (46 * Math.sin(x * .0031 + this.seed) + 22 * Math.sin(x * .0083 + 1.7)) : Infinity; }
    // Distance to the water's edge, negative at sea.
    inland(x, z) {
      const near = this.coast(clamp(x, -1700, 1700)) - z; if (this.kind !== 'island') return near;
      const { left, right, back } = this.bounds, d = Math.hypot(Math.max(0, left - x, x - right), Math.max(0, back - z)), a = Math.atan2(z - (back + 200), x - this.middle);
      return Math.min(near, this.land.reach + 62 * Math.sin(a * 3 + this.seed) + 34 * Math.sin(a * 7 + this.seed * 2) - d);
    }
    dry(x, z, margin = 4) { return this.inland(x, z) > margin || z - this.farShore(x) > margin; }
    height(x, z) {
      const { left, right, back, front } = this.bounds, d = Math.hypot(Math.max(0, left - 60 - x, x - right - 60), Math.max(0, back - 60 - z));
      const kind = this.kind, inland = this.inland(x, z), over = z - this.farShore(x);
      if (over > 0) {
        // The other side of the water.
        const beach = Math.min(1.4, -2 + over * .2);
        if (kind === 'river') return beach + smoothstep((over - 60) / 520) * (46 + 150 * noise2(x * 1.3 + 90, z) + 34 * Math.sin(x * .0062 + this.seed)) * (1 - .55 * smoothstep((over - 900) / 1200));
        if (kind === 'mountains') return beach + smoothstep((over - 30) / 420) * (30 + 90 * noise2(x, z)) + smoothstep((over - 160) / 1000) * 690 * ridges(x * .0013 + this.seed, z * .0013);
        if (BIOME.opposite[kind]) return beach + BIOME.opposite[kind](this, x, z, over);
        return beach + 1.4;
      }
      if (inland < 0) return Math.max(-14, -2 + Math.max(inland, over) * .13);
      const beach = -2 + 2 * smoothstep(inland / 38);
      const calm = smoothstep((inland - 70) / 260) * smoothstep((Math.abs(z - front + 9) - 26) / 150) * smoothstep((Math.abs(x - this.north) - 26) / 150);
      const pond = smoothstep((Math.hypot((x - this.pond.x) / this.pond.rx, (z - this.pond.z) / this.pond.rz) - 1.15) / 1.2);
      let hills, peak = 0;
      if (BIOME.height[kind]) hills = BIOME.height[kind](this, x, z, d);
      else if (kind === 'plains') hills = smoothstep(d / 500) * (4 + 22 * noise2(x * .8, z * .8)) + smoothstep((d - 700) / 1300) * 34 * noise2(x * .5 + 400, z * .5);
      else if (kind === 'mountains') hills = smoothstep(d / 420) * (10 + 60 * noise2(x, z)) + smoothstep((d - 300) / 1150) * 760 * ridges(x * .0013 + this.seed, z * .0013);
      else if (kind === 'island') { const v = this.volcano, q = Math.hypot(x - v.x, z - v.z) / v.r, cone = q < 1 ? (1 - q) ** 1.45 : 0; hills = smoothstep(d / 260) * (6 + 30 * noise2(x * 2, z * 2)); peak = v.h * Math.min(cone, .72 - .17 * smoothstep((.175 - q) / .1)) * smoothstep((d - 8) / 70) * smoothstep((inland - 8) / 90); }
      else if (kind === 'river') hills = smoothstep(d / 420) * (12 + 62 * noise2(x, z)) + smoothstep((d - 420) / 900) * (40 + 190 * noise2(x * .7 + 400, z * .7));
      else hills = smoothstep(d / 420) * (8 + 46 * noise2(x, z)) + smoothstep((d - 700) / 1300) * (14 + 90 * noise2(x * .62 + 400, z * .62));
      // Chalk cliffs left and right of the bay.
      const cliff = kind === 'coast' ? smoothstep((d - 130) / 220) * smoothstep((Math.abs(z - front + 9) - 22) / 60) * (z > front - 9 ? smoothstep((inland - 6) / 16) * (26 + 44 * noise2(x * 2.2, 0)) : 0) : 0;
      return beach + hills * calm * pond + cliff + peak;
    }
    normal(x, z) { const e = this.kind === 'mountains' ? 40 : 14; return norm([this.height(x - e, z) - this.height(x + e, z), 2 * e, this.height(x, z - e) - this.height(x, z + e)]); }
    ground(x, z) { return this.height(x, z); }
    // Distance from the crater, 1 at the foot of the volcano.
    crater(x, z) { return this.kind === 'island' ? Math.hypot(x - this.volcano.x, z - this.volcano.z) / this.volcano.r : 1 / 0; }
    city(x, z, margin = 0) { const { left, right, back } = this.bounds; return x > left - margin && x < right + margin && z > back - margin; }
    /* Fields grown out of the ground: a turned rectangle is cut in two again and again, at uneven places, and all of it
       is bent by slow waves. Lanes, hedges and rows of trees follow the same cuts. */
    bend(u, v) { const s = this.seed, a = .31 + (s % 7) * .07, c = Math.cos(a), q = Math.sin(a), x = this.middle + u * c - v * q, z = this.bounds.back - 700 + u * q + v * c; return [x + 52 * Math.sin(z * .0049 + s) + 17 * Math.sin(z * .0143 + x * .007), z + 46 * Math.sin(x * .0057 + s * 2) + 15 * Math.sin(x * .0131 - z * .005)]; }
    parcels() {
      this.fields = []; this.hedges = []; const { frame: f } = this;
      const cut = (u0, v0, u1, v1, id, depth) => {
        const w = u1 - u0, h = v1 - v0, [x, z] = this.bend((u0 + u1) / 2, (v0 + v1) / 2), r = Math.hypot(w, h) / 2 + 90; if (x + r < f.x || x - r > f.x + f.w || z + r < f.z || z - r > f.z + f.d) return;
        const k = hash(id * 1.37 + this.seed), wish = 15000 + 95000 * k * k * k; if (depth > 13 || w * h < wish) { this.fields.push({ u0, v0, u1, v1, id, x, z }); return; }
        const t = .3 + .4 * hash(id * 2.71 + this.seed), across = w > h * (.75 + .6 * hash(id * 5.3)), a = across ? [u0 + w * t, v0, u0 + w * t, v1] : [u0, v0 + h * t, u1, v0 + h * t], kind = depth < 5 ? 0 : hash(id * 3.19 + this.seed), n = Math.max(1, Math.round((across ? h : w) / 70)), line = Array.from({ length: n + 1 }, (_, i) => this.bend(a[0] + (a[2] - a[0]) * i / n, a[1] + (a[3] - a[1]) * i / n));
        this.hedges.push({ line, kind, depth, id }); if (across) { cut(u0, v0, a[0], v1, id * 2 % 99991, depth + 1); cut(a[0], v0, u1, v1, (id * 2 + 1) % 99991, depth + 1); } else { cut(u0, v0, u1, a[1], id * 2 % 99991, depth + 1); cut(u0, a[1], u1, v1, (id * 2 + 1) % 99991, depth + 1); }
      };
      cut(-2900, -2500, 2900, 2700, 1, 0);
    }
    // A picture of the countryside: parcels with furrows, hedges, lanes, forest floor and village greens.
    paint() {
      const canvas = document.createElement('canvas'), c = canvas.getContext?.('2d'), { frame: f, bounds: { left, right, back, front } } = this; if (!c) return null;
      const W = canvas.width = 1024, H = canvas.height = 1024, X = x => (x - f.x) / f.w * W, Z = z => (z - f.z) / f.d * H, at = p => [X(p[0]), Z(p[1])];
      const path = (points, close) => { c.beginPath(); points.forEach((p, i) => i ? c.lineTo(...at(p)) : c.moveTo(...at(p))); if (close) c.closePath(); };
      c.fillStyle = this.land.base; c.fillRect(0, 0, W, H); c.lineJoin = c.lineCap = 'round';
      const crops = this.land.crops.map(rgb), css = (v, a = 1) => `rgba(${v.map(e => Math.round(clamp(e, 0, 1) * 255)).join(',')},${a})`;
      for (const { u0, v0, u1, v1, id, x, z } of this.fields) {
        const w = u1 - u0, h = v1 - v0, side = (a, b, d, e) => { const n = Math.max(1, Math.round(Math.hypot(d - a, e - b) / 60)), l = []; for (let i = 0; i < n; i++) l.push(this.bend(a + (d - a) * i / n, b + (e - b) * i / n)); return l; };
        // Neighbours often grow the same; meadows lie between the crops.
        const region = Math.floor(x / 640) * 7 + Math.floor(z / 520) * 13, pick = hash(id * 1.9 + this.seed), meadow = hash(id * 4.7 + this.seed) < (this.kind === 'plains' ? .16 : .42), tone = shade(meadow ? blend(this.land.base, crops[Math.floor(pick * crops.length)], .3) : blend(this.land.base, crops[Math.floor((pick < .45 ? hash(region) : pick) * crops.length) % crops.length], .72), .93 + .12 * hash(id * 7.7));
        c.fillStyle = css(tone); path([...side(u0, v0, u1, v0), ...side(u1, v0, u1, v1), ...side(u1, v1, u0, v1), ...side(u0, v1, u0, v0)], true); c.fill();
        if (meadow) { for (let i = 0; i < 5; i++) { const p = this.bend(u0 + w * (.15 + .7 * hash(id + i * 3)), v0 + h * (.15 + .7 * hash(id + i * 5))); c.fillStyle = css(shade(tone, i % 2 ? .93 : 1.07), .5); c.beginPath(); c.ellipse(...at(p), (14 + 40 * hash(id + i)) / f.w * W, (10 + 26 * hash(id * 3 + i)) / f.d * H, i, 0, Math.PI * 2); c.fill(); } continue; }
        const along = w > h, wide = along ? h : w, step = 15 + 9 * hash(id * 9.1), light = hash(id * 6.1) > .5; c.lineWidth = 1; c.strokeStyle = css(shade(tone, light ? 1.13 : .86), .55);
        for (let q = step; q < wide - 6; q += step) { path(along ? side(u0 + 5, v0 + q, u1 - 5, v0 + q) : side(u0 + q, v0 + 5, u0 + q, v1 - 5)); c.stroke(); }
      }
      // Tracks between the large holdings, hedges and grassy banks between the small ones.
      for (const { line, kind, depth } of this.hedges) { if (depth < 5) { c.strokeStyle = '#8d8f62'; c.lineWidth = 3.2; path(line); c.stroke(); c.strokeStyle = '#cfc19a'; c.lineWidth = depth < 3 ? 2 : 1.3; } else { c.strokeStyle = kind > .55 ? '#5f7750' : kind > .25 ? '#87955f' : 'rgba(120,128,84,.45)'; c.lineWidth = kind > .55 ? 2 : 1.2; } path(line); c.stroke(); }
      // Greens around the city, forest floors, villages and the lanes between them.
      // Lawns and vegetable plots of the suburbs run into the fields without an edge.
      c.fillStyle = '#8f9f6c'; c.beginPath(); for (let i = 0; i <= 90; i++) { const t = i / 90 * 3, k = Math.floor(Math.min(t, 2.999)), e = t - k, r = 30 + 26 * hash(i * 3 + this.seed), p = k === 0 ? [left - r, front - (front - back + r) * e] : k === 1 ? [left - r + (right - left + 2 * r) * e, back - r] : [right + r, back - r + (front - back + r) * e]; c.lineTo(...at(p)); } c.fill();
      for (const { x, z, turn, i } of this.homes) { const q = hash(i * 3.7), w = 13 + 7 * q, d = 15 + 8 * hash(i * 1.7), C = Math.cos(turn), S = Math.sin(turn), spot = (a, b) => [x + C * a + S * b, z - S * a + C * b]; c.fillStyle = ['#8ba066', '#9caa70', '#7f965f', '#a5a873'][i % 4]; path([spot(-w, -d), spot(w, -d * .9), spot(w * .9, d), spot(-w, d * .9)], true); c.fill(); if (i % 3 === 0) { c.fillStyle = '#a08a62'; path([spot(w * .2, -d * .8), spot(w * .85, -d * .8), spot(w * .85, -d * .2), spot(w * .2, -d * .2)], true); c.fill(); } }
      for (const { line } of this.lanes) { c.strokeStyle = '#a9a58a'; c.lineWidth = 3.6; path(line); c.stroke(); }
      c.fillStyle = '#5f7a52'; for (const [x, z, rx, rz] of this.woodland) { c.beginPath(); for (let i = 0; i <= 24; i++) { const a = i * Math.PI / 12, r = this.rim(x, a) * 1.06; c.lineTo(X(x + Math.cos(a) * rx * r), Z(z + Math.sin(a) * rz * r)); } c.fill(); }
      for (const v of this.villages) { c.fillStyle = '#a9b480'; c.beginPath(); c.ellipse(X(v.x), Z(v.z), v.r * 1.25 / f.w * W, v.r * 1.1 / f.d * H, 0, 0, Math.PI * 2); c.fill(); }
      const lane = (a, b, bend, width, color) => { c.strokeStyle = color; c.lineWidth = width; c.beginPath(); c.moveTo(...at(a)); c.quadraticCurveTo(X((a[0] + b[0]) / 2 + bend), Z((a[1] + b[1]) / 2 - bend * .6), ...at(b)); c.stroke(); };
      const [p, q, r, t] = this.villages, gates = this.villages.length < 4 ? this.villages.map(v => [[v.x, v.z], [this.north, Math.min(v.z, back - 60)], 40]) : [[[p.x, p.z], [left - 4, p.z + 20], 60], [[q.x, q.z], [right + 4, back + 120], -70], [[r.x, r.z], [this.north, back - 420], 40], [[t.x, t.z], [this.north, back - 700], -50], [[p.x, p.z], [r.x, r.z], -160], [[q.x, q.z], [t.x, t.z], 130]];
      for (const [width, color] of [[4.2, '#7d8564'], [2.7, '#c9c1a4']]) for (const [a, b, k] of gates) lane(a, b, k, width, color);
      for (const v of this.villages) for (let i = 0; i < 3; i++) { const a = i * 1.05 + v.r; lane([v.x - Math.cos(a) * v.r, v.z - Math.sin(a) * v.r], [v.x + Math.cos(a) * v.r, v.z + Math.sin(a) * v.r], 10, 1.8, '#cdc5a8'); }
      // Every tree and bush stands in its own shade.
      c.fillStyle = 'rgba(58,74,46,.62)'; c.beginPath(); for (let i = 0; i < this.shades.length; i += 3) { const x = X(this.shades[i]), z = Z(this.shades[i + 1]), r = Math.max(.9, this.shades[i + 2] * 1.1 / f.w * W); c.moveTo(x + r, z); c.arc(x, z, r, 0, 6.2832); } c.fill();
      return canvas;
    }
    rim(x, a) { return .84 + .10 * Math.sin(a * 3 + x) + .08 * Math.sin(a * 5 + x * .7); }
    terrain() {
      const { m, bounds: { left, right, back, front, shore } } = this, xs = [left - 6, left + 7, right - 7, right + 6], edge = shore + 44 - back, offsets = [-120, -40, -12, 0, 10, 24, 40, 62, 95, 140, 200, 300, 360, 420, 490, 560, 630, 700, 860, 1000, edge - 30, edge + 26, 1130, 1210, 1300, 1400, 1510, 1630, 1770, 1930, 2120, 2350, 2650, 3000, 3600, 5200].sort((a, b) => a - b);
      for (let x = -5200; x < 5200;) { xs.push(x); x += Math.abs(x) < 1500 ? 62 : Math.abs(x) < 2700 ? 130 : 500; } xs.push(5200); xs.sort((a, b) => a - b);
      const f = this.frame;
      // Slopes come from the neighbours in this very grid, which spares four more heights per point.
      const spots = xs.map(x => { const c = this.coast(clamp(x, -1700, 1700)); return offsets.map(o => [x, this.height(x, c - o), c - o]); }), last = xs.length - 1, end = offsets.length - 1;
      const slope = (i, j) => { const a = spots[Math.max(0, i - 1)][j], b = spots[Math.min(last, i + 1)][j], c = spots[i][Math.min(end, j + 1)], d = spots[i][Math.max(0, j - 1)]; return norm(cross([d[0] - c[0], d[1] - c[1], d[2] - c[2]], [b[0] - a[0], b[1] - a[1], b[2] - a[2]])); };
      const grid = xs.map((x, i) => offsets.map((o, j) => {
        const [, y, z] = spots[i][j], n = slope(i, j), bare = smoothstep((y - 130) / 150);
        const reach = Math.min(1, smoothstep((o - 56) / 30), smoothstep((x - f.x - 20) / 260), smoothstep((f.x + f.w - x - 20) / 260), smoothstep((z - f.z - 20) / 260));
        const c = this.tint(x, z, y, n, bare);
        // Under the city the ground drops away, so that canals can be dug.
        const inner = x > left + 10 && x < right - 10 && z > back + 34 && z < front - 40, city = x > left && x < right && z > back && z < front + 10;
        return { p: [x, y - (inner ? 9 : city ? 2 : 0) - (this.kind === 'island' ? BIOME.volcano.under(this, x, z) : 0), z], n, c, map: reach * (1 - bare * .8) * this.tilled(x, z, y, n) };
      }));
      m.surface(MAT.land);
      for (let i = 0; i < xs.length - 1; i++) for (let j = 0; j < offsets.length - 1; j++) { const q = [grid[i][j], grid[i + 1][j], grid[i + 1][j + 1], grid[i][j + 1]]; m.quad(...q.map(v => v.p), q.map(v => v.c), q.map(v => v.n), { ao: q.map(v => v.map) }); }
      if (this.land.far) this.opposite();
      m.surface(MAT.matte);
    }
    // How much of the painted fields shows: none on beaches, rock, steep slopes and alps.
    tilled(x, z, y, n) {
      if (BIOME.tilled[this.kind]) return BIOME.tilled[this.kind](this, x, z);
      if (this.kind === 'coast') return smoothstep((n[1] - .8) / .12);
      if (this.kind === 'mountains') return 1 - smoothstep((y - 46) / 70);
      if (this.kind === 'island') return smoothstep((y - 3) / 6) * (1 - smoothstep((y - 52) / 50)) * smoothstep((this.crater(x, z) - 1) / .12);
      return this.kind === 'river' ? 1 - .5 * smoothstep((y - 90) / 80) : 1;
    }
    // Ground colour without fields: sand, meadow, forest, rock and snow.
    tint(x, z, y, n, bare = 0) {
      const { kind } = this, o = Math.min(this.inland(x, z), Infinity), over = z - this.farShore(x), edge = over > 0 ? over : o, wild = noise2(x * 2.3 + 80, z * 2.1), steep = 1 - smoothstep((n[1] - .62) / .26); let c;
      if (BIOME.tint[kind]) return blend(this.kind === 'glacier' ? '#8fb6c6' : '#a8915f', BIOME.tint[kind](this, x, z, y, n, edge), smoothstep((edge + 6) / 14));
      if (kind === 'mountains') {
        const grain = patch(x * .011, z * .011); c = blend('#7f9f5e', '#567553', smoothstep((y - 60 + wild * 60) / 110)); c = blend(c, wild > .5 ? '#757b78' : '#686f6e', Math.max(smoothstep((y - 215 + grain * 90) / 80), steep * smoothstep((y - 90) / 90)));
        c = blend(c, '#f4f7f8', smoothstep((y - 415 + grain * 190) / 55) * (1 - steep * .75));
      } else if (kind === 'river') c = blend(blend('#87a060', '#6c8a55', wild), '#567350', smoothstep((y - 70 + wild * 60) / 90));
      else if (kind === 'island') { const v = this.volcano, q = Math.hypot(x - v.x, z - v.z) / v.r; c = blend('#86ac69', '#6a9159', wild); c = blend(c, '#5f7d52', smoothstep((y - 40) / 50)); c = blend(c, '#6f6359', smoothstep((y - 120 + wild * 60) / 60)); if (q < .1) c = rgb('#7d4438'); }
      else if (kind === 'plains') c = blend('#c6bd6c', '#a9b465', wild);
      else { c = blend(blend('#8da169', '#9aa27c', wild), '#8f9788', bare); c = blend(c, '#ece6d3', steep * smoothstep((130 - edge) / 60)); }
      const shore = kind === 'mountains' ? '#a9a48f' : kind === 'river' || over > 0 ? '#b5ab84' : kind === 'island' ? '#ecd9a8' : '#dcc596', wide = kind === 'river' || over > 0 ? 26 : 52;
      c = blend(shore, c, Math.max(kind === 'coast' ? smoothstep((y - 9) / 6) : 0, smoothstep((edge - wide) / 24))); return blend('#b59f78', c, smoothstep((edge + 6) / 20));
    }
    // Far bank: its own strip of land, drawn like the near one.
    opposite() {
      const { m } = this, xs = [], rows = [-30, 0, 12, 30, 60, 110, 180, 270, 380, 510, 660, 840, 1060, 1330, 1700, 2300, 3400, 5000]; for (let x = -5200; x <= 5200; x += Math.abs(x) < 1700 ? 85 : Math.abs(x) < 2800 ? 170 : 600) xs.push(x);
      const spots = xs.map(x => { const far = this.farShore(x); return rows.map(o => [x, o < 0 ? -9 : this.height(x, far + o + .01), far + o]); }), last = xs.length - 1, end = rows.length - 1;
      // As on the near side: slopes from the grid; the first rows take theirs from behind the bank.
      const slope = (i, j) => { j = Math.max(3, j); const a = spots[Math.max(0, i - 1)][j], b = spots[Math.min(last, i + 1)][j], c = spots[i][j - 1], d = spots[i][Math.min(end, j + 1)]; return norm(cross([d[0] - c[0], d[1] - c[1], d[2] - c[2]], [b[0] - a[0], b[1] - a[1], b[2] - a[2]])); };
      const grid = spots.map((row, i) => row.map((p, j) => { const n = slope(i, j); return { p, n, c: this.tint(p[0], p[2] + .01, p[1], n) }; }));
      m.surface(MAT.land); const fields = this.land.crops.map(rgb);
      for (let i = 0; i < xs.length - 1; i++) for (let j = 0; j < rows.length - 1; j++) { const q = [grid[i][j + 1], grid[i + 1][j + 1], grid[i + 1][j], grid[i][j]], h = hash(i * 3.1 + j * 7.7 + this.seed), field = j > 2 && this.kind !== 'mountains' && !BIOME.height[this.kind] && h < (this.kind === 'plains' ? .92 : j < 9 ? .55 : .1) ? fields[Math.floor(h * 97) % fields.length] : null; m.quad(...q.map(v => v.p), q.map(v => field ? blend(v.c, field, .75) : v.c), q.map(v => v.n), { ao: [0, 0, 0, 0] }); }
      m.surface(MAT.matte);
    }
    foliage(...a) { this.m.lump(...a); }
    // One mass of leaves; its rim frays in the shader. dx, dz, dy, radius and half height in tree units.
    mass(x, y, z, k, [dx, dy, dz, r, h], low, high) { this.foliage(x + dx * k, y + dy * k, z + dz * k, r * k, h * k, r * k * .94, low, high, r * k > 3.4 ? 7 : 6, 3); }
    // A whorl of drooping boughs: a cone with a jagged hem.
    tier(x, y, z, r, h, turn, low, high, n = 6) {
      const m = this.m, a = rgb(low), b = rgb(high), rim = i => { const t = turn + i * Math.PI / n, k = r * (i % 2 ? .62 : .92 + .2 * hash(x + i * 3.1 + y)); return [x + Math.cos(t) * k, y + (i % 2 ? h * .16 : 0), z + Math.sin(t) * k, norm([Math.cos(t), .75, Math.sin(t)])]; }; m.ensure(n * 6);
      for (let i = 0; i < n * 2; i++) for (const [p, c, o] of [[[x, y + h, z, [0, 1, 0]], b, 1], [rim((i + 1) % (2 * n)), i % 2 ? b : a, .74], [rim(i), i % 2 ? a : b, .74]]) m.vertex(p[0], p[1], p[2], ...p[3], ...c, o);
    }
    /* Seven kinds of trees, told apart by their build: plane tree, birch, poplar, blossoming cherry, autumn maple,
       spruce and pine. Crowns are made of several masses of leaves, never of one ball. */
    leafy(x, z, size, tone = 0, y = 3) {
      if (BIOME.tree[this.district]) { BIOME.tree[this.district](this, x, z, size, Math.abs(Math.round(tone)), y); return; }
      const native = BIOME.kinds[this.district]; if (native) tone = native[((Math.round(tone) % 7) + 7) % 7];
      const m = this.m, h = hash(x * 3.1 + z * 1.7), q = hash(z * 2.1 - x), kind = ((tone % 7) + 7) % 7, k = size * (.82 + h * .42), [low, high] = PLANTS[kind].map((c, i) => shade(c, (i ? 1 : .86) * (.92 + q * .2))), turn = h * 6.28;
      const around = (i, n, r) => [Math.cos(turn + i * 6.283 / n) * r, Math.sin(turn + i * 6.283 / n) * r], bough = (x0, y0, z0, x1, y1, z1, w, c) => m.line([x + x0 * k, y + y0 * k, z + z0 * k], [x + x1 * k, y + y1 * k, z + z1 * k], w * k, c, w * k * .6), leaves = list => { m.surface(MAT.leaf, 1); if (k < .72 && list.length > 3) list = list.slice(0, 3); for (const e of list) this.mass(x, y, z, k, e, low, high); };
      m.surface(MAT.matte);
      if (kind === 5) { m.cylinder(x, y, z, 1.1 * k, .8 * k, 4 * k, '#6b5b4a', 4, false); m.surface(MAT.leaf, 1); for (let i = 0; i < 4; i++) this.tier(x, y + (3 + i * 4.7) * k, z, (7.4 - i * 1.6) * k, (8 - i * .5) * k, turn + i * .8, shade(low, .84 + i * .07), high, i > 2 ? 4 : 6); }
      else if (kind === 2) { m.cylinder(x, y, z, .9 * k, .7 * k, 5 * k, '#6b5b4a', 4, false); leaves([[(h - .5) * .8, 8.4, .3, 3.2, 5.8], [(q - .5) * 1.4, 15, -.4, 3.6, 6.6], [(h - .5) * .9, 22.4, 0, 2.3, 6]]); }
      else if (kind === 6) {
        const a = (h - .5) * 6, b = (q - .5) * 5; bough(0, 0, 0, a * .5, 10, b * .4, 1.7, '#8a6248'); bough(a * .5, 10, b * .4, a, 19, b, 1.2, '#a26d4a');
        leaves([[a, 20.4, b, 5.6, 2.3], [a * .5 + around(0, 2, 5)[0], 15.6, b * .5 + around(0, 2, 5)[1], 5.2, 1.9], [a * .4 + around(1, 2, 4.6)[0], 12.2, b * .4 + around(1, 2, 4.6)[1], 4.2, 1.6]]);
      } else if (kind === 1) { const a = (h - .5) * 3; m.cylinder(x, y, z, .75 * k, .5 * k, 13 * k, '#dedacb', 5, false); leaves([[a, 19.6, 0, 3.7, 4.8], [around(0, 2, 2.4)[0], 14.2, around(0, 2, 2.4)[1], 4, 5], [around(1, 2, 2.6)[0], 11.4, around(1, 2, 2.6)[1], 3.5, 4.2]]); }
      else if (kind === 3) {
        const at = [0, 1, 2].map(i => around(i, 3, 4.9)); for (const p of k > .72 ? at : at.slice(1)) bough(0, 4, 0, p[0], 10, p[1], 1.2, '#6d5148'); m.cylinder(x, y, z, 1.2 * k, .9 * k, 4.6 * k, '#6d5148', 5, false);
        leaves([[(q - .5) * 3, 14.2, (h - .5) * 3, 4.8, 3], ...at.slice(1).concat([at[0]]).map((p, i) => [p[0], 10.6 + (i === 1 ? 1.6 : 0), p[1], 5.2, 3.3])]);
      } else {
        const plane = kind === 0, r = plane ? 5.2 : 4, at = [0, 1, 2].map(i => around(i, 3, r)), bark = plane ? '#b7ab8e' : '#6f5a49'; m.cylinder(x, y, z, 1.35 * k, 1 * k, (plane ? 7.6 : 6) * k, bark, k > .72 ? 5 : 4, false); if (k > .72) for (const p of at) bough(0, plane ? 7 : 5.4, 0, p[0] * .9, plane ? 13 : 10.6, p[1] * .9, 1.1, plane ? '#cbc1a6' : bark);
        leaves(plane ? [[(q - .5) * 3, 19, (h - .5) * 3, 6.2, 4.6], ...at.map((p, i) => [p[0], 13.6 + (i - 1) * 1.5, p[1], 5.5, 4.2])] : [[0, 17.4, 0, 4.9, 5.4], ...at.map((p, i) => [p[0], 11.6 + (i - 1) * 1.3, p[1], 4.9, 4.8])]);
      }
      m.surface(MAT.matte);
    }
    // A piece of hedge between two parcels, uneven in height and width.
    hedge(a, b, near) {
      const x = (a[0] + b[0]) / 2, z = (a[1] + b[1]) / 2, { left, right, back } = this.bounds, far = Math.hypot(Math.max(0, left - x, x - right), Math.max(0, back - z)); if (far > 640 || this.city(x, z, 40) || near(x, z) || far < 330 && this.yards.some(h => (h[0] - x) ** 2 + (h[1] - z) ** 2 < 1100)) return;
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, N = [-(b[1] - a[1]) / l, (b[0] - a[0]) / l], end = p => { const h = hash(p[0] * .7 + p[1] * 1.3), y = this.ground(p[0], p[1]) - .6, w = 2.4 + h * 1.6; return { foot: s => [p[0] + N[0] * w * s, y, p[1] + N[1] * w * s], top: [p[0], y + 4.2 + h * 3, p[1]] }; }, A = end(a), B = end(b), tone = rgb(['#5d774c', '#68824f', '#557049'][Math.floor(hash(x) * 3)]), dark = shade(tone, .62);
      const m = this.m; m.surface(MAT.leaf, 0); for (const s of [1, -1]) { const q = [A.foot(s), B.foot(s), B.top, A.top], c = [dark, dark, tone, tone]; m.quad(...(s > 0 ? q : [q[1], q[0], q[3], q[2]]), s > 0 ? c : c, norm([N[0] * s, .8, N[1] * s]), { ao: [.62, .62, 1, 1] }); } m.surface(MAT.matte);
    }
    // Crown without a trunk for woodland and hedgerows, where hundreds stand together.
    wild(x, z, r, h, kind, inner = false) {
      if (BIOME.wild[this.kind]) { if (this.crater(x, z) > 1) BIOME.wild[this.kind](this, x, z, r, h); return; }
      const m = this.m, y = this.ground(x, z) - 1, t = hash(x * 1.3 + z * .7); if (!inner) { this.shades?.push(x, z, r); const { left, right, back } = this.bounds; inner = Math.hypot(Math.max(0, left - x, x - right), Math.max(0, back - z)) > this.sharp; } const tones = kind ? ['#54745a', '#5f8163', '#4c6a55'] : ['#71905c', '#88a268', '#63855a', '#a0a763', '#7f9b66', '#b1984f']; m.surface(MAT.leaf, inner ? 0 : 1);
      const color = rgb(tones[Math.floor(t * tones.length)]);
      if (kind) { if (inner) m.cylinder(x, y + h * .2, z, r, 0, h * .8, color, 5, false); else for (const [f, a, b] of [[1, .04, .62], [.70, .40, 1]]) this.tier(x, y + h * a, z, r * f, h * (b - a), t * 6 + a, shade(color, .8), shade(color, 1.1), 4); }
      else {
        const dark = shade(color, .72), light = shade(color, 1.12), at = (i, j) => { const a = i * Math.PI / 3 + t * 6 + j * .5, k = .84 + .3 * hash(x + i * 7 + j * 3), q = j ? .74 : 1; return [x + Math.cos(a) * r * q * k, y + h * (j ? .68 + .1 * k : .12), z + Math.sin(a) * r * q * k]; }, n = (i, j) => { const a = i * Math.PI / 3 + t * 6 + j * .5; return norm([Math.cos(a), j ? 1.1 : .1, Math.sin(a)]); }, top = [x, y + h, z];
        const put = (p, q, c, ao) => m.vertex(p[0], p[1], p[2], q[0], q[1], q[2], c[0], c[1], c[2], ao);
        // Deep inside a wood only the tops can be seen.
        if (inner) { const mid = shade(color, .84); for (let i = 0; i < 6; i++) { put(at(i, 0), n(i, 1), mid, .8); put(top, [0, 1, 0], light, 1); put(at(i + 1, 0), n(i + 1, 1), mid, .8); } }
        else for (let i = 0; i < 6; i++) { put(at(i, 0), n(i, 0), dark, .6); put(at(i, 1), n(i, 1), color, .9); put(at(i + 1, 1), n(i + 1, 1), color, .9); put(at(i, 0), n(i, 0), dark, .6); put(at(i + 1, 1), n(i + 1, 1), color, .9); put(at(i + 1, 0), n(i + 1, 0), dark, .6); put(at(i, 1), n(i, 1), color, .9); put(top, [0, 1, 0], light, 1); put(at(i + 1, 1), n(i + 1, 1), color, .9); }
      }
      m.surface(MAT.matte);
    }
    // Ten houses are modelled once and then set down, turned and scaled: gabled, hipped, with wing, garage or barn.
    cottage(x, z, turn, i) {
      this.houses ??= Array.from({ length: 10 }, (_, k) => this.house(k)); this.m.appendMoved(this.houses[(i * 7 + this.seed) % 10], x, this.ground(x, z) - .4, z, turn, .84 + .34 * hash(i * 5.1 + this.seed));
    }
    house(k) {
      const own = BIOME.dwell[this.land.build]; if (own) { const m = new Mesh(400); own(m, k); m.surface(MAT.matte); return m; }
      const m = new Mesh(400), wall = ['#e3d6b6', '#d2ad8b', '#ece5d2', '#c9bfa4', '#d9b79a', '#b97f62', '#dfd9cc', '#c8cdbf', '#e6cf9f', '#a9b0ab'][k], roof = ['#a8604c', '#8f5b49', '#6d6460', '#b06a4e', '#99513f', '#5f686c', '#a56650', '#7b5a4a', '#b5714f', '#875443'][k], shape = k % 5;
      // A gabled body along x: walls, two slopes and the gable ends.
      const body = (X, Z, w, d, h, hip = 0) => { m.surface(MAT.matte); m.box(X - w / 2, -3, Z - d / 2, w, h + 3, d, wall, 15); const a = X - w / 2 - 1, b = X + w / 2 + 1, c = Z - d / 2 - 1, e = Z + d / 2 + 1, T = h + d * .5, p = a + hip, q = b - hip, uv = [[0, 0], [w, 0], [w, d * .6], [0, d * .6]]; m.surface(MAT.tile); m.quad([a, h, e], [b, h, e], [q, T, Z], [p, T, Z], roof, null, { uv }); m.quad([b, h, c], [a, h, c], [p, T, Z], [q, T, Z], roof, null, { uv }); if (!hip) m.surface(MAT.matte); m.triangle([b, h, e], [b, h, c], [q, T, Z], hip ? roof : wall); m.triangle([a, h, c], [a, h, e], [p, T, Z], hip ? roof : wall); };
      const turned = (X, Z, w, d, h) => { const from = m.count; body(0, 0, w, d, h); for (let i = from; i < m.count; i++) { const f = i * 7, x = m.f32[f], o = i * STRIDE, n = m.i8[o + 12]; m.f32[f] = X + m.f32[f + 2]; m.f32[f + 2] = Z - x; m.i8[o + 12] = m.i8[o + 14]; m.i8[o + 14] = -n; } };
      const [w, d, h] = [[14, 10, 7], [17, 11, 9], [19, 13, 6.4], [13, 11, 11], [25, 10, 8.4]][shape]; body(0, 0, w, d, h, shape === 2 ? 5.4 : 0);
      if (shape === 1) turned(-3.4, 5.6, 9, 8, 6.6); if (shape === 3) { m.box(w / 2, -3, -3, 7, 7.4, 8, shade(wall, .9), 31); } if (shape === 0) m.box(w / 2 - 3, h - 1, -2.4, 2, 6.6, 2, '#8f5b49', 15); if (shape === 4) for (const X of [-7, 5]) m.box(X, h, -1, 1.8, 6.4, 1.8, '#8f5b49', 15);
      m.surface(MAT.lamp); const pane = (X, y, s, W = 2.2) => m.quad(...(s > 0 ? [[X, y, d / 2 + .08], [X + W, y, d / 2 + .08], [X + W, y + 2.6, d / 2 + .08], [X, y + 2.6, d / 2 + .08]] : [[X + W, y, -d / 2 - .08], [X, y, -d / 2 - .08], [X, y + 2.6, -d / 2 - .08], [X + W, y + 2.6, -d / 2 - .08]]), '#e8b878', [0, 0, s]);
      for (const s of [1, -1]) for (let X = shape === 1 && s > 0 ? 3 : -w / 2 + 2; X < w / 2 - 3; X += 5.4) { pane(X, 2.4, s); if (shape === 3) pane(X, 6.8, s); } m.surface(MAT.matte); return m;
    }
    // Where the suburbs lie: a crooked lane round the city, side lanes that wander off, and homes along them.
    suburbs() {
      const { bounds: { left, right, back, front }, seed } = this; this.lanes = []; this.homes = []; const points = [];
      const dry = (x, z, e) => z < front - 50 && this.dry(x, z, e) && !(this.kind === 'mountains' && this.height(x, z) > 190) && Math.hypot((x - this.pond.x) / (this.pond.rx + 22), (z - this.pond.z) / (this.pond.rz + 22)) > 1 && !this.woodland.some(([X, Z, rx, rz]) => Math.hypot((x - X) / rx, (z - Z) / rz) < .8) && !(this.kind === 'island' && this.crater(x, z) < 1.06);
      const add = line => { if (line.length > 2) { this.lanes.push({ line }); points.push(...line); } };
      const lay = (x, z, a, length, sway) => { const line = [[x, z]]; for (let s = 0; s < length; s += 15) { a += sway * (hash(x * .7 + z * .3 + s) - .5) + .05 * Math.sin(s * .03 + seed); x += Math.sin(a) * 15; z += Math.cos(a) * 15; if (this.city(x, z, 16) || Math.abs(x - this.north) < 14 || line.length > 4 && close(points, x, z, 22) || !dry(x, z, 44)) break; line.push([x, z]); } return line; };
      const close = (list, x, z, r) => { r *= r; for (const p of list) { const a = p[0] - x, b = p[1] - z; if (a * a + b * b < r) return true; } return false; }, spots = this.yards = [];
      const wave = t => 40 + 13 * Math.sin(t * .021 + seed) + 8 * Math.sin(t * .047 + seed * 3);
      for (const s of [-1, 1]) { let line = []; const put = p => { if (dry(...p, 40)) line.push(p); else { add(line); line = []; } }; for (let z = front - 62; z > back - 30; z -= 17) put([(s < 0 ? left : right) + s * wave(z), z]); add(line); line = []; for (let x = s < 0 ? left - 26 : right + 26; s < 0 ? x < this.north - 16 : x > this.north + 16; x -= s * 17) put([x, back - wave(x + 300)]); add(line); }
      // Streets do not stop at the ring road: they run on as lanes between the first houses.
      for (const s of this.layout.streets) if (!s.ring) for (const e of [1, 2]) { const X = s['x' + e], Z = s['z' + e], side = Math.abs(s.ux) > .9 ? X < left + 45 ? -1 : X > right - 45 ? 1 : 0 : 0, north = Math.abs(s.uz) > .9 && Z < back + 45 && Math.abs(X - this.north) > 30; if (!side && !north || hash(X * .7 + Z + seed) > .72) continue; const a = side ? side * Math.PI / 2 : Math.PI, x = side ? side < 0 ? left - 18 : right + 18 : X, z = side ? Z : back - 18, line = lay(x, z, a, 70 + 130 * hash(X + Z * .3 + seed), .3); add([[side ? x - side * 17 : x, side ? z : z + 17], ...line]); }
      const start = points.slice(); for (let i = 4, k = 0; i < start.length - 3; i += 5 + Math.floor(hash(i * 1.3 + seed) * 5), k++) { const [x, z] = start[i], out = x < left ? -Math.PI / 2 : x > right ? Math.PI / 2 : Math.PI, line = lay(x, z, out + (hash(i * 2.9 + seed) - .5) * 1.1, 80 + 190 * hash(i * 4.1 + seed), .55); add(line); if (line.length > 8 && k % 2) { const p = line[Math.floor(line.length * .55)]; add(lay(p[0], p[1], out + (k % 4 > 1 ? 1.2 : -1.2), 70 + 80 * hash(i * 6.3), .5)); } }
      let i = 0; for (const { line } of this.lanes) for (const s of [-1, 1]) { let next = 8 + 10 * hash(line[0][0] + s), at = 0; for (let k = 0; k < line.length - 1; k++) { const [a, b] = [line[k], line[k + 1]], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, u = [(b[0] - a[0]) / l, (b[1] - a[1]) / l]; for (; next < at + l; ) {
        const t = next - at, h = hash(next * 1.7 + a[0] + s * 3), off = s * (15 + 7 * h), x = a[0] + u[0] * t - u[1] * off, z = a[1] + u[1] * t + u[0] * off; next += 21 + 13 * hash(h * 71) + (h > .84 ? 20 : 0);
        if (this.homes.length >= (this.land.homes || 160) || this.city(x, z, 15) || Math.abs(x - this.north) < 28 || close(points, x, z, 13) || close(spots, x, z, 22) || !dry(x, z, 38)) continue; spots.push([x, z]); this.homes.push({ x, z, line, turn: Math.atan2(u[1] * s, -u[0] * s) + (hash(h * 33) - .5) * .5, i: i++ }); } at += l; } }
      for (const h of this.homes) { let p = null, least = 1 / 0; for (const q of h.line) { const a = q[0] - h.x, b = q[1] - h.z, d = a * a + b * b; if (d < least) { least = d; p = q; } } h.turn = Math.atan2(p[0] - h.x, p[1] - h.z) + (hash(h.i * 3.3) - .5) * .6; }
    }
    // Narrow metalled lane that follows the ground.
    lane(line) {
      const { m } = this; m.surface(this.land.lane ? MAT.ground : MAT.asphalt); const edge = line.map((p, i) => { const a = line[Math.max(0, i - 1)], b = line[Math.min(line.length - 1, i + 1)], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, n = [-(b[1] - a[1]) / l * 3.7, (b[0] - a[0]) / l * 3.7]; return [1, -1].map(s => [p[0] + n[0] * s, this.ground(p[0] + n[0] * s, p[1] + n[1] * s) + .75, p[1] + n[1] * s]); });
      for (let i = 0; i < edge.length - 1; i++) { const [[a, b], [c, d]] = [edge[i], edge[i + 1]]; m.quad(a, c, d, b, this.land.lane || '#8f8c7c', [0, 1, 0]); }
    }
    countryside() {
      const { m, bounds: { left, right, back, front } } = this, near = (x, z) => Math.abs(x - this.north) < 24 || !this.dry(x, z, 40) || this.kind === 'mountains' && this.height(x, z) > 250 || this.crater(x, z) < 1.04 || z > front - 46 || Math.hypot((x - this.pond.x) / (this.pond.rx + 18), (z - this.pond.z) / (this.pond.rz + 18)) < 1;
      this.woodland.forEach(([cx, cz, rx, rz], g) => {
        const needle = this.land.pines || g % 3 === 1, step = this.sharp > 200 ? 25 : 32;
        for (let u = -rx; u < rx; u += step) for (let v = -rz; v < rz; v += step) {
          const h = hash(u * 1.3 + v * 2.7 + g * 50 + this.seed), x = cx + u + (h - .5) * step, z = cz + v + (hash(h * 91) - .5) * step, a = Math.atan2(v / rz, u / rx);
          if (Math.hypot(u / rx, v / rz) > this.rim(cx, a) || this.city(x, z, 26) || near(x, z)) continue;
          const pine = needle ? h < .86 : h > .84; this.wild(x, z, (pine ? 8.6 : 13) * (.85 + h * .4), (pine ? 26 : 18) * (.8 + hash(h * 37) * .5), pine, Math.hypot(u / rx, v / rz) < .62);
        }
      });
      // Hedgerow trees follow the parcels painted on the map.
      if (this.land.ways !== false) for (const { line, kind, depth, id } of this.hedges) if (kind > .55 || depth < 5 && id % 3 === 0) for (let i = 0; i < line.length - 1; i++) {
        const [a, b] = [line[i], line[i + 1]]; if (depth > 4 && hash(id + i * 7) > .14) this.hedge(a, b, near);
        const row = depth < 5 || kind > .86, n = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / (row ? 26 : 38))); for (let k = 0; k < n; k++) {
          const x = a[0] + (b[0] - a[0]) * (k + .5) / n, z = a[1] + (b[1] - a[1]) * (k + .5) / n, q = hash(x * 3 + z), far = Math.hypot(Math.max(0, left - x, x - right), Math.max(0, back - z));
          if (q > (row ? .9 : .6) || far > 300 + 620 * kind || this.city(x, z, 34) || near(x, z) || far < 320 && this.yards.some(h => (h[0] - x) ** 2 + (h[1] - z) ** 2 < 576)) continue; const tall = row || q < .16; this.wild(x + (q - .4) * 9, z, tall ? 6.6 + q * 3 : 4.4, tall ? 14 + q * 7 : 5.5, false);
        }
      }
      for (const [i, v] of this.villages.entries()) {
        for (let k = 0; k < 15; k++) { const a = k * 2.4 + i, r = v.r * Math.sqrt((k + .8) / 15), x = v.x + Math.cos(a) * r, z = v.z + Math.sin(a) * r * .85; if (k && !near(x, z)) this.cottage(x, z, a + hash(k * 7 + i) * .8, k + i); if (k % 2) this.wild(x + 15, z + 8, 6.4, 13, false); }
        if (this.land.build) continue; const y = this.ground(v.x, v.z) - 1; m.box(v.x - 6, y, v.z - 13, 12, 12, 24, '#e6dcc4', 15); m.surface(MAT.tile); m.frustum(v.x - 7, y + 12, v.z - 14, 14, 9, 26, 6.8, '#8f5b49', 1); m.surface(MAT.matte); m.box(v.x - 4, y, v.z + 10, 8, 23, 8, '#e6dcc4', 15); m.surface(MAT.tile); m.frustum(v.x - 4.6, y + 23, v.z + 9.4, 9.2, 15, 9.2, 4.5, '#5f7f7a'); m.surface(MAT.matte);
      }
      // Suburbs: crooked lanes with houses of different size, each in its own garden.
      for (const { line } of this.lanes) this.lane(line);
      for (const { x, z, turn, i } of this.homes) {
        const h = hash(i * 2.3 + this.seed), C = Math.cos(turn), S = Math.sin(turn), spot = (a, b) => [x + C * a + S * b, z - S * a + C * b]; this.cottage(x, z, turn, i);
        const tree = spot(h > .5 ? 12 : -12, -11 - h * 5); if (i % 3 && !near(...tree)) this.wild(...tree, 3.8 + h * 2.6, 9 + h * 7, i % 11 === 0);
        if (i % 4 === 1) { const [X, Z] = spot(-9, -13); m.surface(MAT.matte); m.chunk(X, this.ground(X, Z) + 2, Z, 5.4, 5, 4.4, turn, 0, ['#8a6a4d', '#a59a86', '#6f7d72'][i % 3]); }
        if (i % 2 && this.land.ways !== false) { const [X, Z] = spot(0, 14.5); m.surface(MAT.leaf); m.chunk(X, this.ground(X, Z) + 1, Z, 20 + h * 5, 3.6, 2, turn, 0, i % 3 ? '#647f54' : '#76905c'); }
      }
      // Wind farm on the ridge or far out in the fields; the rotors turn in the dynamic layer.
      const farm = { coast: 5, plains: 9 }[this.kind] || 0;
      this.turbines = Array.from({ length: farm }, (_, i) => { const x = this.kind === 'plains' ? this.north - 900 + i * 240 : this.north + 640 + i * 105, z = back - (this.kind === 'plains' ? 620 + i % 3 * 130 : 560 + i % 2 * 90); return [x, this.ground(x, z) - 1, z]; });
      this.landmarks(near);
      for (const [x, y, z] of this.turbines) { m.cylinder(x, y, z, 2.6, 1.4, 74, '#eceae0', 7, false); m.box(x - 2, y + 73, z - 5, 4, 4, 9, '#e4e2d8'); }
    }
    // What tells one region from the other at first sight.
    landmarks(near) {
      const { m, bounds: { left, right, back, front, shore }, kind } = this;
      const cone = (x, y, z, r, h, wall, roof) => { m.surface(MAT.matte); m.cylinder(x, y, z, r, r * .94, h, wall, 9, false); m.surface(MAT.tile); m.cylinder(x, y + h, z, r * 1.22, 0, r * 2, roof, 9, false); m.surface(MAT.matte); };
      const bank = (count, x0, x1, reach, put) => { for (let i = 0; i < count; i++) { const h = hash(i * 7.3 + this.seed), x = x0 + (x1 - x0) * (i + h) / count, z = this.farShore(x) + 18 + reach * hash(i * 3.9 + 5) ** 1.5; put(x, z, i, h); } };
      if (BIOME.landmarks[kind]) BIOME.landmarks[kind](this, bank, near);
      else if (kind === 'plains') {
        // Poplars line the roads, mills and barns stand alone under a wide sky.
        const poplar = (x, z, k) => { const y = this.ground(x, z) - 1; m.surface(MAT.leaf, 1); m.lump(x, y + 9 * k, z, 3.6 * k, 9 * k, 3.6 * k, '#54704a', '#83a05d', 5, 3); m.lump(x + .5 * k, y + 21 * k, z, 3.1 * k, 11 * k, 3.1 * k, '#5d7a4c', '#8ba562', 5, 4); m.surface(MAT.matte); };
        for (let i = 0; i < 34; i++) for (const k of [-1, 1]) { const z = back - 70 - i * 32; poplar(this.north + k * 17, z, .8 + .35 * hash(i + k)); }
        for (let i = 0; i < 22; i++) { const x = i % 2 ? right + 60 + i * 30 : left - 60 - i * 30; if (this.dry(x, front - 34)) poplar(x, front - 34, .8 + .3 * hash(i)); }
        const mill = (x, z, s) => { const y = this.ground(x, z) - 1; m.cylinder(x, y, z, 8 * s, 5 * s, 24 * s, '#e9dfc8', 8, false); m.box(x - 5.4 * s, y + 9 * s, z - 5.4 * s, 10.8 * s, .8 * s, 10.8 * s, '#7a624a'); m.surface(MAT.tile); m.cylinder(x, y + 24 * s, z, 5.8 * s, 1.2 * s, 6 * s, '#7d5a44', 8); m.surface(MAT.matte); const a = hash(x) * 1.5, f = z < back ? 1 : -1; for (let k = 0; k < 4; k++) { const t = a + k * Math.PI / 2, c = Math.cos(t), q = Math.sin(t), Z = z + f * 7 * s, Y = y + 25 * s; m.line([x, Y, Z], [x + c * 20 * s, Y + q * 20 * s, Z], .9 * s, '#6d5844'); m.quad([x + c * 4 * s, Y + q * 4 * s, Z], [x + c * 20 * s, Y + q * 20 * s, Z], [x + c * 20 * s - q * 4 * s, Y + q * 20 * s + c * 4 * s, Z], [x + c * 4 * s - q * 4 * s, Y + q * 4 * s + c * 4 * s, Z], '#e6d9b8', [0, 0, f]); } };
        for (const [x, z, k] of [[left - 210, back - 90, 1.25], [right + 240, back - 210, 1.35], [this.north - 260, back - 330, 1.2], [this.north + 330, back - 430, 1.3]]) mill(x, z, k);
        bank(3, -900, 1000, 60, (x, z) => mill(x, z, 1.5)); bank(46, -1700, 1700, 330, (x, z, i, h) => i % 5 ? poplar(x, z, 1 + h * .6) : this.cottage(x, z, hash(i * 3.1) * 6.28, i));
        for (let i = 0; i < 40; i++) { const x = left - 460 + hash(i * 3) * (right - left + 920), z = back - 90 - hash(i * 5 + 2) * 520; if (near(x, z)) continue; const y = this.ground(x, z) + 1.6; m.lump(x, y, z, 3, 2.4, 3, '#a98a3f', '#ecd078', 8, 4); }
        for (const [x, z] of [[left - 330, back + 60], [right + 300, back + 40], [this.north + 180, back - 220]]) { const y = this.ground(x, z) - 1; m.box(x, y, z, 30, 13, 18, '#a5473a', 15); m.surface(MAT.tile); m.frustum(x - 1, y + 13, z - 1, 32, 9, 20, 9, '#6f625a', 1); m.surface(MAT.metal); for (const dx of [38, 48]) { m.cylinder(x + dx, y, z + 9, 4.4, 4.4, 24, '#c9ccc4', 9, false); m.cylinder(x + dx, y + 24, z + 9, 4.4, .4, 3, '#aeb4ae', 9, false); } m.surface(MAT.matte); }
      } else if (kind === 'mountains') {
        // Pines climb the slopes on both sides of the lake, chalets sit on the alps.
        bank(150, -1500, 1500, 420, (x, z, i, h) => { if (this.height(x, z) < 240) this.wild(x, z, 9 + h * 5, 28 + h * 16, true, i % 3 > 0); }); bank(16, -900, 900, 26, (x, z, i) => this.cottage(x, z, hash(i * 3.1) * 6.28, i));
        for (let i = 0; i < 170; i++) { const a = -Math.PI * hash(i * 3.3 + this.seed), r = 520 + 520 * hash(i * 5.9), x = this.middle + Math.cos(a) * (r + (right - left) * .3), z = back + 200 + Math.sin(a) * r; if (!near(x, z) && !this.city(x, z, 60)) this.wild(x, z, 9 + 5 * hash(i), 27 + 17 * hash(i * 7), true, i % 4 > 0); }
      } else if (kind === 'river') {
        // Wooded slopes, vineyards and a castle across the river; a suspension bridge downstream.
        bank(190, -1500, 1500, 620, (x, z, i, h) => { if (this.height(x, z) > 24) this.wild(x, z, 11 + h * 6, 16 + h * 9, i % 6 === 0, i % 4 > 0); }); bank(34, -1000, 1000, 46, (x, z, i) => this.cottage(x, z, hash(i * 3.1) * 6.28, i));
        const cx = this.middle - 230, cz = this.farShore(cx) + 330, cy = this.height(cx, cz) - 4, stone = '#cdbb98', slate = '#59656d'; m.box(cx - 34, cy - 14, cz - 20, 68, 32, 42, stone, 31); m.box(cx - 26, cy + 18, cz - 12, 30, 16, 24, '#dccba8', 15); m.surface(MAT.tile); m.frustum(cx - 27, cy + 34, cz - 13, 32, 14, 26, 12, slate, 2); m.surface(MAT.matte); for (const [dx, dz, r, h] of [[-34, -20, 8, 50], [34, -20, 8, 44], [-34, 22, 7, 38], [34, 22, 7, 38], [16, 4, 9, 70]]) cone(cx + dx, cy - 14, cz + dz, r, h, stone, slate); for (let k = 0; k < 5; k++) m.lamp(cx - 20 + k * 9, cy + 22, cz - 12.4, 2, 3.4, .4, '#ffd08a');
        const x = right + 210, z0 = front - 4, z1 = this.farShore(x) + 34, y = 17, red = '#b4533f'; m.surface(MAT.asphalt); m.box(x - 9, y, z0 + 60, 18, 2, z1 - z0 - 90, '#7a817a', 63, 1); m.quad([x - 9, .8, z0], [x + 9, .8, z0], [x + 9, y + 2, z0 + 62], [x - 9, y + 2, z0 + 62], '#7a817a', [0, 1, 0]); m.quad([x - 9, y + 2, z1 - 32], [x + 9, y + 2, z1 - 32], [x + 9, 1.4, z1 + 26], [x - 9, 1.4, z1 + 26], '#7a817a', [0, 1, 0]);
        m.surface(MAT.metal); const span = z1 - z0 - 90, a = z0 + 60 + span * .24, b = z0 + 60 + span * .76; for (const Z of [a, b]) { for (const dx of [-10, 8]) m.box(x + dx, -10, Z - 2, 2.4, 92, 4, red); for (const Y of [34, 58, 78]) m.box(x - 8, Y, Z - 1.4, 16, 3, 2.8, red); m.surface(MAT.beacon, 3); m.blob(x, 84, Z, 1.2, 1.2, 1.2, '#ff5a43', 6, 4); m.surface(MAT.metal); }
        const cable = t => t < a ? y + 4 + (78 - y) * ((t - z0 - 60) / (a - z0 - 60)) ** 1.4 : t > b ? y + 4 + (78 - y) * ((z1 - 30 - t) / (z1 - 30 - b)) ** 1.4 : 82 - 58 * (1 - ((t - (a + b) / 2) / ((b - a) / 2)) ** 2); for (const dx of [-9, 9]) for (let k = 0; k < 24; k++) { const u = z0 + 60 + span * k / 24, v = z0 + 60 + span * (k + 1) / 24; m.line([x + dx, cable(u), u], [x + dx, cable(v), v], .8, red); m.line([x + dx, y + 2, v], [x + dx, cable(v), v], .3, '#c9a69a'); }
        m.surface(MAT.matte);
      } else if (kind === 'island') {
        // Palms along all beaches, a lava stream, and smaller islands on the horizon.
        for (let i = 0; i < 70; i++) { const a = -Math.PI * i / 69 * 1.16 + .25, c = Math.cos(a), q = Math.sin(a); let r = 300; while (r < 1500 && this.inland(this.middle + c * r, back + 200 + q * r) > 34 + 26 * hash(i)) r += 14; const x = this.middle + c * r, z = back + 200 + q * r; if (this.city(x, z, 20) || Math.abs(z - front) < 40 || !this.dry(x, z, -1) || Math.abs(x - this.north) < 16 || this.crater(x, z) < 1.02) continue; this.palm(x, z, 1.1 + .5 * hash(i * 3), this.ground(x, z)); }
        BIOME.volcano.mesh(this);
        m.surface(MAT.land); for (const [x, z, r, h] of [[left - 1150, back - 500, 190, 95], [right + 1200, back - 200, 230, 120], [this.middle - 350, back - 1500, 260, 135], [this.middle + 700, back - 1350, 150, 70], [left - 900, shore + 900, 210, 105], [right + 700, shore + 1150, 280, 150]]) for (let j = 0; j < 4; j++) for (let i = 0; i < 14; i++) { const at = (a, k) => { const t = a * Math.PI / 7, w = r * (1 - k / 4) * (.85 + .22 * Math.sin(t * 3 + x)), y = -4 + h * (1 - (1 - k / 4) ** 1.7) * (.85 + .2 * Math.sin(t * 2 + z)); return { p: [x + Math.cos(t) * w, k === 4 ? h - 6 : y, z + Math.sin(t) * w], n: norm([Math.cos(t), .9, Math.sin(t)]), c: rgb(k === 0 ? '#e4d2a2' : k > 2 ? '#6b8b5c' : '#7fa467') }; }, q = [at(i + 1, j), at(i, j), at(i, j + 1), at(i + 1, j + 1)]; m.quad(...q.map(e => e.p), q.map(e => e.c), q.map(e => e.n), { ao: [0, 0, 0, 0] }); }
        // The coast road leaves the island on a causeway.
        m.surface(MAT.matte); for (let x = -1780; x < 1780; x += 40) if ((x < left - 60 || x > right + 60) && !this.dry(x, front - 9, 0)) { m.box(x, -12, front - 20, 5, 12.4, 21, '#b9ad94', 47); if (x % 80 === 0) m.lamp(x + 2, 9, front - 20, 1.4, 1, 1.4, '#ffe1a2'); }
        m.surface(MAT.matte);
      } else {
        // Lighthouse on the cliff.
        const x = left - 420, z = this.coast(x) - 46, y = this.ground(x, z) - 1; for (let k = 0; k < 5; k++) m.cylinder(x, y + k * 9, z, 6 - k * .6, 5.4 - k * .6, 9, k % 2 ? '#c4523f' : '#f0e9d8', 10, k === 4); m.lamp(x - 2, y + 45, z - 2, 4, 5, 4, '#fff1b8'); m.surface(MAT.metal); m.cylinder(x, y + 50, z, 3.6, 0, 3.4, '#5c7274', 8, false); m.surface(MAT.matte);
      }
    }
    // Quads along a street: a..b is the distance from its start, w the offset to the side.
    /* What the engine cut into the regular grid (game.plan): a diagonal avenue and a round place take corners off the
       plots. `inWay` tells whether a spot lies on them, `carve` returns what they leave of a rectangle as convex pieces. */
    plan() {
      const { avenue: a, circus: c, deadEnds = [] } = typeof this.game.plan === 'object' && this.game.plan || {}, plan = { avenue: null, circus: c || null, deadEnds, cuts: [] };
      if (a) {
        const length = Math.hypot(a.to.x - a.from.x, a.to.z - a.from.z), s = { x1: a.from.x, z1: a.from.z, x2: a.to.x, z2: a.to.z, ux: (a.to.x - a.from.x) / length, uz: (a.to.z - a.from.z) / length, length, width: a.width, road: a.width - 11, avenue: true, grand: true, junctions: [] };
        for (const o of this.layout.streets) {
          const det = Math.abs(s.ux * o.uz - s.uz * o.ux); if (det < .2) continue; const sign = s.ux * o.uz - s.uz * o.ux, dx = o.x1 - s.x1, dz = o.z1 - s.z1, u = (dx * o.uz - dz * o.ux) / sign, v = (dx * s.uz - dz * s.ux) / sign, slant = Math.sqrt(1 - det * det) / det;
          if (u < -o.width || u > length + o.width || v < -s.width || v > o.length + s.width) continue;
          s.junctions.push({ at: u, half: o.road / 2 / det + s.road / 2 * slant }); o.junctions.push({ at: v, half: s.road / 2 / det + o.road / 2 * slant + 2 }); o.junctions.sort((p, q) => p.at - q.at);
        }
        if (c) s.junctions.push({ at: (c.x - s.x1) * s.ux + (c.z - s.z1) * s.uz, half: c.r }); s.junctions.sort((p, q) => p.at - q.at); plan.avenue = s;
        // Half planes: left and right kerb of the avenue.
        plan.cuts.push([[-s.uz, s.ux, s.road / 2 + .4], [s.uz, -s.ux, s.road / 2 + .4]].map(([nx, nz, w]) => [nx, nz, s.x1 * nx + s.z1 * nz + w]));
      }
      if (c) plan.cuts.push(Array.from({ length: 24 }, (_, i) => { const t = i * Math.PI / 12, nx = Math.cos(t), nz = Math.sin(t); return [nx, nz, c.x * nx + c.z * nz + c.r - 5]; }));
      return plan;
    }
    inWay(x, z, margin = 0) {
      const { avenue: s, circus: c } = this.plot; return !!(s && Math.abs((x - s.x1) * s.uz - (z - s.z1) * s.ux) < s.road / 2 + margin && (x - s.x1) * s.ux + (z - s.z1) * s.uz > -s.width && (x - s.x1) * s.ux + (z - s.z1) * s.uz < s.length + s.width || c && Math.hypot(x - c.x, z - c.z) < c.r - 5 + margin);
    }
    carve(x0, z0, x1, z1, margin = 0) {
      const clip = (poly, [nx, nz, d], keep) => { const out = []; poly.forEach((p, i) => { const q = poly[(i + 1) % poly.length], a = (p[0] * nx + p[1] * nz - d) * keep, b = (q[0] * nx + q[1] * nz - d) * keep; if (a >= 0) out.push(p); if (a * b < 0) { const t = a / (a - b); out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]); } }); return out; }, solid = p => p.length > 2 && Math.abs(p.reduce((s, a, i) => { const b = p[(i + 1) % p.length]; return s + a[0] * b[1] - a[1] * b[0]; }, 0)) > 3;
      let pieces = [[[x0, z0], [x1, z0], [x1, z1], [x0, z1]]];
      for (const cut of this.plot.cuts) pieces = pieces.flatMap(piece => { const out = []; for (const [a, b, d] of cut) { const plane = [a, b, d + margin], rest = clip(piece, plane, 1); if (solid(rest)) out.push(rest); piece = clip(piece, plane, -1); if (!solid(piece)) return out; } return out; });
      return pieces;
    }
    // Convex slab with a level top; the sides stand all round.
    slab(poly, y0, y1, color, side = color) {
      const m = this.m; for (let i = 1; i < poly.length - 1; i++) m.triangle([poly[0][0], y1, poly[0][1]], [poly[i + 1][0], y1, poly[i + 1][1]], [poly[i][0], y1, poly[i][1]], color, [0, 1, 0]);
      if (y1 > y0) poly.forEach(([x, z], i) => { const [X, Z] = poly[(i + 1) % poly.length], n = norm([Z - z, 0, x - X]); m.quad([X, y0, Z], [x, y0, z], [x, y1, z], [X, y1, Z], side, n); });
    }
    // Plots that lose a corner get plain paving, flower beds and trees on what is left.
    carved(p) {
      const m = this.m, park = p.kind === 'park', house = p.kind === 'building'; if (!this.plot.cuts.length) return false;
      const pieces = this.carve(p.x - 3, p.z - 3, p.x + 75, p.z + 75), area = pieces.reduce((s, q) => s + Math.abs(q.reduce((t, a, i) => { const b = q[(i + 1) % q.length]; return t + a[0] * b[1] - a[1] * b[0]; }, 0)) / 2, 0); if (area > 78 * 78 - 8) return false;
      m.surface(MAT.paving); for (const q of pieces) this.slab(q, 1, 3, park ? '#c6bea6' : this.district === 'oldtown' ? '#b9a98c' : this.ground3.paving, '#d6ccb2');
      if (!house) { m.surface(MAT.ground); for (const q of this.carve(p.x + 5, p.z + 5, p.x + 67, p.z + 67, 7)) this.slab(q, 3, 3.7, this.ground3.lawn[p.seed % 2], '#c9bfa4'); }
      const b = house && this.game.buildings.find(q => q.x >= p.x - 1 && q.x < p.x + 72 && q.z >= p.z - 1 && q.z < p.z + 72), tree = p.seed % 7; let trees = 0;
      for (let i = 0; i < 25; i++) { const h = hash(p.seed + i * 7), x = p.x + 7 + i % 5 * 14.5 + (h - .5) * 4, z = p.z + 7 + Math.floor(i / 5) * 14.5; if (h > (house ? .4 : .62) || this.inWay(x, z, 9) || b && x > b.x - 7 && x < b.x + b.width + 7 && z > b.z - 7 && z < b.z + b.depth + 7) continue; if (house) { m.surface(MAT.ground); m.cylinder(x, 3, z, 3.4, 3.4, .5, '#8ca06e', 8); } if (trees++ < 7) this.leafy(x, z, .6 + h * .5, i % 4 ? tree : tree + 1, 3.3); }
      m.surface(MAT.matte); return true;
    }
    // Avenue with rows of trees, round place with a column, and closed streets that end in a green pocket.
    grandeur() {
      const { m, plot: { avenue: s, circus: c, deadEnds }, bounds: { back, front, left, right } } = this;
      if (s) for (let d = 12, i = 0; d < s.length - 10; d += 15, i++) for (const k of [-1, 1]) { const w = k * (s.road / 2 + 2.7), x = s.x1 + s.ux * d - s.uz * w, z = s.z1 + s.uz * d + s.ux * w; if (x < left + 14 || x > right - 14 || c && Math.hypot(x - c.x, z - c.z) < c.r + 3 || s.junctions.some(j => Math.abs(j.at - d) < j.half + 5)) continue; if (i % 4 === 3) { this.pools.push([x, 3.1, z, 24, 24]); m.surface(MAT.metal); m.cylinder(x, 3, z, .8, .4, 15, '#3f5654', 6, false); m.surface(MAT.lamp); m.blob(x, 19.4, z, 1.9, 2, 1.9, '#ffe3a8', 8, 5); m.surface(MAT.matte); } else { m.surface(MAT.ground); m.cylinder(x, 3, z, 2.2, 2.2, .3, '#7d6a50', 8); this.leafy(x, z, .56, 0, 3.2); } }
      if (c) {
        const { x, z, r } = c, core = r * .5, ring = (q, y, color, mat) => { m.surface(mat); m.cylinder(x, y - .02, z, q, q, .02, color, 28); }; ring(r - 5, 1.05, '#6d7672', MAT.asphalt);
        m.surface(MAT.matte); for (let i = 0; i < 30; i++) { const a = i * Math.PI / 15, b = a + .1, q = r * .72, at = (t, R) => [x + Math.cos(t) * R, 1.12, z + Math.sin(t) * R]; m.quad(at(b, q - .35), at(b, q + .35), at(a, q + .35), at(a, q - .35), '#e6dec5', [0, 1, 0]); }
        m.surface(MAT.paving); m.cylinder(x, 1, z, core, core, 2, '#cdbf9f', 28); m.surface(MAT.ground); m.cylinder(x, 3, z, core - 3.4, core - 3.4, .5, '#8ea470', 24); m.surface(MAT.paving); m.cylinder(x, 3.4, z, core * .52, core * .52, .4, '#d9cdb0', 20);
        for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4 + .39, R = core * .74; if (i % 2) this.leafy(x + Math.cos(a) * R, z + Math.sin(a) * R, .5, 3, 3.4); else { m.surface(MAT.leaf, 1); m.lump(x + Math.cos(a) * R, 4.4, z + Math.sin(a) * R, 3.6, 1.9, 3.6, '#a9565c', '#e0a08f', 7, 3); } }
        // Column with a golden ape holding up a banana.
        m.surface(MAT.matte); m.cylinder(x, 3.6, z, 7.4, 6.8, 1.6, '#cfc4a8', 12); m.cylinder(x, 5.2, z, 4.6, 4.2, 4.6, '#dcd2b8', 8); m.cylinder(x, 9.8, z, 2.3, 1.9, 21, '#e4dbc4', 12, false); m.cylinder(x, 30.6, z, 3, 3.4, 1.6, '#dcd2b8', 10); const gold = '#d9ae52'; m.surface(MAT.metal);
        m.blob(x, 35.4, z, 2.3, 3.2, 1.9, gold, 8, 6); m.blob(x, 39.6, z + .4, 1.5, 1.6, 1.5, gold, 8, 6); m.line([x - 1.8, 37.4, z], [x - 3.1, 33.4, z + .6], 1.1, gold); m.line([x + 1.8, 37.4, z], [x + 3.3, 42.4, z], 1.1, gold); for (const e of [-1.1, 1.1]) m.line([x + e, 33.4, z], [x + e, 32, z], 1.3, gold); m.surface(MAT.banana); m.line([x + 2.4, 43, z], [x + 3.4, 44.6, z], 1, '#f2cf62'); m.line([x + 3.4, 44.6, z], [x + 5, 45.2, z], .9, '#f2cf62'); m.surface(MAT.matte);
        for (let i = 0; i < 10; i++) { const a = i * Math.PI / 5, X = x + Math.cos(a) * (r - 1.6), Z = z + Math.sin(a) * (r - 1.6); if (!this.layout.streets.some(o => Math.abs((X - o.x1) * o.uz - (Z - o.z1) * o.ux) < o.width / 2 + 1) && !(s && Math.abs((X - s.x1) * s.uz - (Z - s.z1) * s.ux) < s.width / 2 + 2)) this.lamp(X, Z, 3, 0); }
      }
      for (const e of deadEnds || []) {
        const dir = Math.sign(e.z2 - e.z1) || 1, w = e.width / 2 - 1, stop = dir < 0 ? back : front; let z1 = stop; for (const o of this.layout.streets) if (Math.abs(o.uz) < .2 && (o.z1 - e.z2) * dir > 4 && Math.min(o.x1, o.x2) <= e.x2 && Math.max(o.x1, o.x2) >= e.x2) { const q = o.z1 - dir * o.width / 2; if ((z1 - q) * dir > 0) z1 = q; }
        const lo = Math.min(e.z2, z1), hi = Math.max(e.z2, z1); if (hi - lo < 6) continue; m.surface(MAT.paving); m.box(e.x2 - w - 1, .9, lo, w * 2 + 2, 2.1, hi - lo, '#c6bea6', 31); m.surface(MAT.ground); m.box(e.x2 - w + 2, 3, lo + 3, w * 2 - 4, .6, hi - lo - 6, '#8ea470', 31, .8); m.surface(MAT.matte);
        for (let x = -w + 1; x <= w - 1; x += 3.2) m.cylinder(e.x2 + x, 1, e.z2 - dir * 1.6, .45, .45, 3.4, '#c4523e', 6); for (let k = 0, q = lo + 11; q < hi - 6; q += 14, k++) this.leafy(e.x2 + (k % 2 ? 3 : -3), q, .66, 3 + k % 2, 3.4);
      }
      m.surface(MAT.matte);
    }
    strip(s, a, b, w0, w1, y, color) {
      const at = (d, w) => [s.x1 + s.ux * d - s.uz * w, y, s.z1 + s.uz * d + s.ux * w]; this.m.quad(at(a, w1), at(b, w1), at(b, w0), at(a, w0), color, [0, 1, 0]);
    }
    // The straight streets as rectangles [x0, z0, x1, z1] that share edges but never cover each other.
    pavement(streets) {
      const placed = [], flat = streets.filter(s => !s.grand && Math.abs(s.ux * s.uz) <= 1e-6).sort((a, b) => Math.abs(b.ux) - Math.abs(a.ux));
      for (const s of flat) {
        const h = s.road / 2, ends = [s.from, s.to].map(d => [s.x1 + s.ux * d, s.z1 + s.uz * d]), across = Math.abs(s.uz) > .5; let rest = [[Math.min(ends[0][0], ends[1][0]) - (across ? h : 0), Math.min(ends[0][1], ends[1][1]) - (across ? 0 : h), Math.max(ends[0][0], ends[1][0]) + (across ? h : 0), Math.max(ends[0][1], ends[1][1]) + (across ? 0 : h)]];
        for (const [a, b, c, d] of placed) rest = rest.flatMap(([x0, z0, x1, z1]) => {
          if (c <= x0 || a >= x1 || d <= z0 || b >= z1) return [[x0, z0, x1, z1]]; const u0 = Math.max(x0, a), u1 = Math.min(x1, c);
          return [[x0, z0, u0, z1], [u1, z0, x1, z1], [u0, z0, u1, Math.max(z0, b)], [u0, Math.min(z1, d), u1, z1]].filter(r => r[2] - r[0] > .01 && r[3] - r[1] > .01);
        });
        placed.push(...rest);
      }
      return placed;
    }
    streets() {
      const { m, bounds: { left, right, back, front }, layout: { water } } = this, streets = this.plot.avenue ? [...this.layout.streets, this.plot.avenue] : this.layout.streets, paint = '#e6dec5', yellow = '#dcc27e', y = 1.08;
      // Subsoil with openings for the canals.
      const cuts = (lo, hi, list) => [...new Set([lo, hi, ...list])].sort((a, b) => a - b), xs = cuts(left - 5, right + 5, water.flatMap(w => [w.x0, w.x1])), zs = cuts(back - 5, front, water.flatMap(w => [w.z0, w.z1]));
      m.surface(MAT.paving);
      for (let i = 0; i < xs.length - 1; i++) for (let j = 0; j < zs.length - 1; j++) { const cx = (xs[i] + xs[i + 1]) / 2, cz = (zs[j] + zs[j + 1]) / 2; if (!water.some(w => cx > w.x0 && cx < w.x1 && cz > w.z0 && cz < w.z1)) m.quad([xs[i], .7, zs[j + 1]], [xs[i + 1], .7, zs[j + 1]], [xs[i + 1], .7, zs[j]], [xs[i], .7, zs[j]], '#b9b19b', [0, 1, 0]); }
      m.surface(MAT.ground); m.box(left - 5, -2.5, back - 5, right - left + 10, 3.2, front - back + 5, this.ground3.soil, 14, 1);
      m.surface(MAT.asphalt);
      for (const s of streets) { const first = s.junctions[0], last = s.junctions.at(-1); s.from = first && first.at < s.width ? Math.min(0, first.at - first.half) : 0; s.to = last && last.at > s.length - s.width ? Math.max(s.length, last.at + last.half) : s.length; if (s.grand || Math.abs(s.ux * s.uz) > 1e-6) this.strip(s, s.from, s.to, -s.road / 2, s.road / 2, 1.03, '#6d7672'); }
      // Where two streets cross only one of them has a surface: two at the same height flicker as soon as the camera moves.
      for (const [x0, z0, x1, z1] of this.pavement(streets)) m.quad([x0, 1, z1], [x1, 1, z1], [x1, 1, z0], [x0, 1, z0], '#6d7672', [0, 1, 0]);
      // A second layer well below closes the hairline cracks between the pieces.
      for (const s of streets) if (!s.grand && Math.abs(s.ux * s.uz) <= 1e-6 && Math.abs(s.ux) < .5) this.strip(s, s.from, s.to, -s.road / 2, s.road / 2, .84, '#6d7672');
      for (const [x0, x1] of [[-1800, left], [right, 1800]]) { m.surface(MAT.asphalt); m.quad([x0, .9, front], [x1, .9, front], [x1, .9, front - 18], [x0, .9, front - 18], '#747c76', [0, 1, 0]); m.surface(MAT.matte); for (const z of [front - 19.2, front]) m.box(x0, .2, z, x1 - x0, .9, 1.2, '#c9c0a6', 31, 1); }
      m.surface(MAT.asphalt); for (let i = 0; i < 26; i++) { const z = back - i * 70, a = this.ground(this.north, z) + 1, b = this.ground(this.north, z - 70) + 1; if (a < 1 || b < 1) break; m.quad([this.north - 8, a, z], [this.north + 8, a, z], [this.north + 8, b, z - 70], [this.north - 8, b, z - 70], '#7a817a', [0, 1, 0]); }
      m.surface(MAT.matte); for (let x = -1780; x < 1780; x += 24) if (x < left || x > right) m.quad([x, y, front - 8.6], [x + 11, y, front - 8.6], [x + 11, y, front - 9.4], [x, y, front - 9.4], paint, [0, 1, 0]);
      const wet = (x, z) => water.some(w => x > w.x0 - 2 && x < w.x1 + 2 && z > w.z0 - 2 && z < w.z1 + 2);
      for (const s of streets) {
        const wide = s.avenue || s.ring, half = s.road / 2, tram = s === this.tram; let at = s.from; const gaps = [];
        for (const j of s.junctions) { if (j.at - j.half - at > 20) gaps.push([at, j.at - j.half]); at = Math.max(at, j.at + j.half); } if (s.to - at > 20) gaps.push([at, s.to]);
        if (tram) for (const w of [3.4, -3.4]) for (const r of [-1.5, 1.5]) this.strip(s, 40, s.length - 40, w + r - .22, w + r + .22, y + .02, '#4a5354');
        for (const [a, b] of gaps) {
          if (!tram) for (let d = a + 11; d < b - 14; d += 12) this.strip(s, d, d + 6, -.4, .4, y, wide ? yellow : paint);
          if (wide && half > 14) for (const k of [-1, 1]) for (let d = a + 11; d < b - 14; d += 14) this.strip(s, d, d + 5, k * half * .72 - .3, k * half * .72 + .3, y, paint);
          for (const d of [a + 3, b - 8]) if (d > 2 && d < s.length - 7) for (let w = -half + 1.4; w < half - 1.6; w += 2.7) this.strip(s, d, d + 5, w, w + 1.35, y, paint);
          const point = (d, w) => [s.x1 + s.ux * d - s.uz * w, s.z1 + s.uz * d + s.ux * w], heading = Math.atan2(s.ux, s.uz);
          if (s.avenue && half > 34) { // Planted strips flank the tracks of a boulevard.
            for (const k of [-1, 1]) { m.surface(MAT.ground); this.strip(s, a + 11, b - 11, k * (half - 22) - 5, k * (half - 22) + 5, 1.9, this.ground3.lawn[1]); m.surface(MAT.matte); this.strip(s, a + 10.4, b - 10.4, k * (half - 22) - 5.6, k * (half - 22) + 5.6, 1.5, '#cfc5aa'); for (let d = a + 19, i = 0; d < b - 16; d += 19, i++) { const [x, z] = point(d, k * (half - 22)); this.leafy(x, z, .62, i % 3 ? 0 : 1, 1.8); } }
          }
          if (wide) for (let d = a + 17, i = 0; d < b - 15; d += 17, i++) for (const k of [-1, 1]) { const [x, z] = point(d, k * (half - 3.4)); if (hash(x + z * 3) > (this.district === 'garden' ? .64 : .52) && z < front - 30 && !wet(x, z)) this.parked(x, z, heading, Math.round(d + k * 7 + this.seed)); }
          else if (!s.ring) for (let d = a + 15; d < b - 13; d += 16) { const [x, z] = point(d, half - 2.6), h = hash(x * 3 + z); if (h > .80 && !wet(x, z) && this.quiet(x, z)) this.parked(x, z, heading, Math.round(h * 90)); }
        }
      }
      this.furnish();
    }
    // Only side streets inside a traffic circuit have room for kerbside parking.
    quiet(x, z) { return this.rings.some(({ box: b }) => x > b.x0 && x < b.x1 && z > b.z0 && z < b.z1); }
    lamp(x, z, ground, dx = 0) { if (ground === 3 && this.inWay(x, z, 1)) return; const m = this.m; m.surface(MAT.metal); m.cylinder(x, ground, z, .7, .4, 20, '#4b5f5d', 4, false); m.line([x, ground + 20, z], [x + dx * 5, ground + 22, z], .6, '#4b5f5d'); m.lamp(x + dx * 5 - 1.6, ground + 21.4, z - .8, 3.2, .8, 1.6, '#ffe1a2'); m.surface(MAT.matte); this.pools.push([x + dx * 5, ground < 3 ? 1.14 : ground + .05, z, 21, 25, ground + 21.3]); }
    furnish() {
      const { m, bounds: { left, right, front }, layout: { nodes } } = this, plots = this.game.plots;
      plots.forEach((p, i) => { if (p.kind === 'water') return; if (i % 2) this.lamp(p.x + 74, p.z + 36, 3, 1); else this.lamp(p.x + 36, p.z - 2.4, 3, 0); });
      for (let x = left + 26; x < right; x += 62) this.lamp(x, front + 21, 4);
      for (let i = 0; i < 5; i++) for (const s of [-1, 1]) this.lamp(s < 0 ? left - 90 - i * 130 : right + 90 + i * 130, front + 4, .6);
      m.flag = 1;
      for (const n of nodes) { // Traffic lights at the corners of real crossings.
        if (n.links.length < 4 || n.streets.some(s => s.ring) || this.inWay(n.x, n.z, 14)) continue; const [a, b] = n.streets, u = Math.abs(a.ux) > .5 ? b : a, v = u === a ? b : a, X = u.road / 2 + 1.6, Z = v.road / 2 + 1.6;
        for (const [sx, sz] of [[1, 1], [-1, -1]]) { const x = n.x + sx * X, z = n.z + sz * Z; m.surface(MAT.metal); m.box(x - .25, 1, z - .25, .5, 9, .5, '#3f4b4c', 15); m.box(x - .7, 8.6, z - .7, 1.4, 3.6, 1.4, '#2f3a3b', 31); m.surface(MAT.neon); const go = hash(n.x + n.z) > .5; for (const w of [-1, 1]) { m.box(x + (w > 0 ? .7 : -.85), go ? 8.9 : 11, z - .4, .15, .8, .8, go ? '#59d98a' : '#ff5b48', 12); m.box(x - .4, go ? 11 : 8.9, z + (w > 0 ? .7 : -.85), .8, .8, .15, go ? '#ff5b48' : '#59d98a', 3); } }
      }
      m.surface(MAT.matte);
      for (const p of plots) {
        if (p.kind === 'water' || this.inWay(p.x + 36, p.z + 36, 62)) continue; const h = hash(p.seed + 5), { x, z } = p;
        m.box(x - 2, 3, z + 9 + h * 20, 1.1, 2.6, 1.1, '#46615a', 31); m.box(x + 20 + h * 30, 3, z - 2.2, 1, 2, 1, '#c4523e', 31);
        if (p.seed % 6 === 0) { m.surface(MAT.metal); m.box(x + 73, 3, z + 14, .5, 7, 9, '#5c6f71', 31); m.box(x + 71.6, 9.6, z + 13.6, 3, .4, 10, '#5c6f71', 63); m.surface(MAT.neon); m.box(x + 73.5, 4, z + 20, .1, 4.4, 2.4, ['#6ec6cf', '#f0b45c', '#e58ba0'][p.seed % 3], 4); m.surface(MAT.matte); m.box(x + 71.8, 4.4, z + 15, 1, .3, 7, '#8f6f4e', 63); }
        if (p.seed % 9 === 1) { m.cylinder(x + 5, 3, z - 1, 1.6, 1.6, 6.4, '#4f7f79', 8); m.cylinder(x + 5, 9.4, z - 1, 2, .3, 1.4, '#3f6963', 8); }
        if (p.seed % 5 === 2) for (let k = 0; k < 3; k++) { m.box(x + 40 + k * 5, 3, z + 73, 3, 1.4, 1.6, '#9a7a5a', 31); m.surface(MAT.leaf); m.blob(x + 41.5 + k * 5, 5, z + 73.8, 1.5, 1.1, 1, '#7f9d63', 5, 3); m.surface(MAT.matte); }
      }
      m.flag = 0;
    }
    parked(x, z, heading, tone) { if (this.plot.circus && Math.hypot(x - this.plot.circus.x, z - this.plot.circus.z) < this.plot.circus.r + 5) return; this.cars ??= [0, 1, 2, 3, 4].map(i => vehicleModel(['car', 'car', 'van', 'car', 'taxi'][i], i, true)); this.m.appendMoved(this.cars[Math.abs(tone) % 5], x, 1, z, heading + (tone % 2 ? Math.PI : 0)); }
    // Basins with quay walls, steps and moorings; streets cross them on arched bridges.
    canals() {
      const m = this.m, stone = '#b7ab90', dark = '#8d846e', { water, streets } = this.layout;
      for (const w of water) {
        this.basins.push(w); m.surface(MAT.matte);
        const wall = (a, b, n) => m.quad([a[0], -7, a[1]], [b[0], -7, b[1]], [b[0], 1, b[1]], [a[0], 1, a[1]], stone, n, { ao: [.5, .5, 1, 1] });
        wall([w.x0, w.z1], [w.x0, w.z0], [1, 0, 0]); wall([w.x1, w.z0], [w.x1, w.z1], [-1, 0, 0]); wall([w.x0, w.z0], [w.x1, w.z0], [0, 0, 1]); wall([w.x1, w.z1], [w.x0, w.z1], [0, 0, -1]);
        for (const p of this.game.plots) if (p.kind === 'water' && p.x >= w.x0 - 1 && p.x < w.x1 && p.z >= w.z0 - 1 && p.z < w.z1) {
          const { x, z } = p, open = (a, b) => a > w.x0 && a < w.x1 && b > w.z0 && b < w.z1;
          for (const [a, b, W, D, tx, tz] of [[-3, -3, 3, 78, -9, 36], [72, -3, 3, 78, 81, 36], [0, -3, 72, 3, 36, -9], [0, 72, 72, 3, 36, 81]]) {
            if (open(x + tx, z + tz)) continue; m.surface(MAT.paving); m.box(x + a, .7, z + b, W, 2.4, D, '#c6bb9f', 31, 1); m.surface(MAT.metal);
            const long = W > D; for (let k = 4; k < 72; k += 8) { const X = long ? x + k : x + a + (a < 0 ? 2.5 : .1), Z = long ? z + b + (b < 0 ? 2.5 : .1) : z + k; m.box(X, 3.1, Z, .4, 2.6, .4, '#4f6264', 15); } if (long) m.box(x, 5.5, z + b + (b < 0 ? 2.5 : .1), 72, .35, .4, '#4f6264', 31); else m.box(x + a + (a < 0 ? 2.5 : .1), 5.5, z, .4, .35, 72, '#4f6264', 31); m.surface(MAT.matte);
          }
          m.box(x + 10, -3, z + .1, 9, 3, 4, dark, 31); const boat = this.moored ??= vehicleModel('launch', 1, true); if (p.seed % 3) m.appendMoved(boat, x + (p.seed % 2 ? 7 : 65), -2.1, z + 40, p.seed % 5 ? 0 : Math.PI);
        }
        for (const s of streets) {
          const upright = Math.abs(s.uz) > .5, c = upright ? s.x1 : s.z1, [lo, hi, a, b, sa, sb] = upright ? [w.z0, w.z1, w.x0, w.x1, Math.min(s.z1, s.z2), Math.max(s.z1, s.z2)] : [w.x0, w.x1, w.z0, w.z1, Math.min(s.x1, s.x2), Math.max(s.x1, s.x2)];
          if (c <= a || c >= b || sa > lo || sb < hi) continue; const half = s.road / 2 + 3, at = (d, y, e) => upright ? [c + e, y, d] : [d, y, c + e], span = hi - lo, box = (d, y, e, l, h, t, color) => upright ? m.box(c + e, y, d, t, h, l, color, 63, .9) : m.box(d, y, c + e, l, h, t, color, 63, .9);
          for (const k of [-1, 1]) {
            box(lo - 1, .7, k > 0 ? s.road / 2 : -half, span + 2, 1.2, 3, '#c6bb9f'); box(lo - 2, 1.9, k > 0 ? half - .9 : -half, span + 4, 2.4, .9, stone); for (const d of [lo - 1.6, (lo + hi) / 2 - 1, hi - .4]) { box(d, 1.9, k > 0 ? half - 1.4 : -half - .4, 2, 4, 1.8, '#cdc2a6'); m.lamp(...at(d + (upright ? 0 : .5), 5.9, (k > 0 ? half - 1.2 : -half - .2) + (upright ? .2 : 0)), 1.2, 1.4, 1.2, '#ffe1a2'); }
            const arches = Math.max(1, Math.round(span / 38)), reach = span / arches; for (let i = 0; i < arches; i++) for (let j = 0; j < 8; j++) { const t0 = j / 8, t1 = (j + 1) / 8, y = t => -7 + 6.4 * Math.sqrt(Math.max(0, 1 - (2 * t - 1) ** 2 * 1.02)), d = t => lo + (i + t) * reach; m.quad(at(d(t0), y(t0), k * half), at(d(t1), y(t1), k * half), at(d(t1), 1.2, k * half), at(d(t0), 1.2, k * half), stone, upright ? [k, 0, 0] : [0, 0, k]); }
          }
        }
      }
      m.surface(MAT.matte);
    }
    promenade() {
      const { m, bounds: { left, right, front, shore } } = this;
      m.surface(MAT.paving); m.box(left, -1, front, right - left, 5, shore - front, '#cdbd99'); m.surface(MAT.matte);
      m.box(left, 4, shore - 2.4, right - left, 1.6, 2.4, '#e0d2b0'); m.box(left, 4, front, right - left, .3, 1.4, '#e5d9b8');
      m.surface(MAT.metal); for (let x = left; x <= right; x += 9) m.box(x, 5.6, shore - 1.5, .5, 2.6, .5, '#5c7274'); m.box(left, 8.1, shore - 1.5, right - left, .35, .5, '#5c7274'); m.surface(MAT.matte);
      for (let x = left + 18, i = 0; x < right - 20; x += 53, i++) {
        if (i % 2 && this.kind !== 'glacier') this.palm(x, front + 18.5, .9 + hash(x) * .3, 4); else this.leafy(x, front + 18, .62, i, 4);
        m.box(x - 3.5, 4, front + 14.8, 7, 1.2, 7, '#b9a883'); m.box(x + 13, 4, front + 8, 10, 2, 3, '#8a7257'); m.box(x + 13, 6, front + 7.4, 10, 3, .8, '#8a7257');
      }
      // Beach life: parasols, towels, a lifeguard tower and driftwood.
      for (let i = 0; i < (this.kind === 'glacier' ? 0 : 26); i++) {
        const x = left + 26 + i * (right - left - 60) / 26 + (hash(i + this.seed) - .5) * 16, z = this.coast(x) - 15 - hash(i * 3 + this.seed) * 16, y = this.ground(x, z);
        if (Math.abs(x - this.pierX - 12) < 26) continue;
        m.box(x - 5, y + .05, z - 4, 4, .3, 9, ['#d58d6c', '#8baeb0', '#e8dcb8', '#c8a24f'][i % 4], 31, 1); m.surface(MAT.matte); m.cylinder(x, y, z, .35, .35, 9.4, '#a58b67', 4, false);
        const colors = [['#e9dab4', '#c17052'], ['#f0e6cc', '#5b8f8c'], ['#f0e6cc', '#d3a249']][i % 3];
        for (let j = 0; j < 8; j++) { const a = j * Math.PI / 4, b = a + Math.PI / 4; m.triangle([x, y + 11.6, z], [x + Math.cos(b) * 7, y + 8.6, z + Math.sin(b) * 7], [x + Math.cos(a) * 7, y + 8.6, z + Math.sin(a) * 7], colors[j % 2], norm([Math.cos(a + .39) * .5, 1, Math.sin(a + .39) * .5])); }
      }
      const gx = left + 160, gz = this.coast(gx) - 30, gy = this.ground(gx, gz);
      for (const dx of [0, 9]) for (const dz of [0, 9]) m.line([gx + dx, gy, gz + dz], [gx + 1.5 + dx * .7, gy + 11, gz + 1.5 + dz * .7], 1, '#e6dcc0'); m.box(gx - 1, gy + 10, gz - 1, 11, 1, 11, '#c9694d'); m.box(gx + .5, gy + 11, gz + .5, 8, 6, 8, '#f0e6cc'); m.surface(MAT.tile); m.frustum(gx - 1, gy + 17, gz - 1, 11, 3.5, 11, 5, '#c9694d'); m.surface(MAT.matte);
      this.pier();
    }
    palm(x, z, size, y) {
      const m = this.m; m.surface(MAT.matte);
      for (let k = 0; k < 4; k++) m.cylinder(x + k * k * .35, y + k * 5.2 * size, z, 1.15 - k * .13, 1.02 - k * .13, 5.4 * size, k % 2 ? '#8c7559' : '#7f6a50', 4, false);
      const X = x + 5.4, Y = y + 20.6 * size; m.surface(MAT.leaf, 2);
      // Feathered fronds: three limbs each, arching over; the leaflets are cut out in the shader.
      for (let i = 0; i < 9; i++) {
        const a = i * 2.4 + x, c = Math.cos(a), s = Math.sin(a), up = i > 5 ? 1.6 : i % 2 ? .5 : -.4, l = (i > 5 ? 8 : 10.6) * size, p = (d, w, h) => [X + c * d - s * w, Y + h * size, z + s * d + c * w], spots = [[0, .7, 0], [.38, 2.5, 2.2 + up], [.74, 2.3, .4 + up], [1, .5, -4.2 + up]];
        for (let j = 0; j < 3; j++) { const [d0, w0, h0] = spots[j], [d1, w1, h1] = spots[j + 1], n = norm([c * (j - .6) * .5, .85, s * (j - .6) * .5]); m.quad(p(l * d0, -w0, h0), p(l * d1, -w1, h1), p(l * d1, w1, h1), p(l * d0, w0, h0), i % 3 ? j > 1 ? '#8dab66' : '#739a5b' : '#648a55', n, { uv: [[d0 * 12, 4 - w0], [d1 * 12, 4 - w1], [d1 * 12, 4 + w1], [d0 * 12, 4 + w0]] }); }
      }
      m.surface(MAT.matte); for (let i = 0; i < 3; i++) m.box(X - .9 + Math.cos(i * 2.1) * 1.2, Y - 1.7, z - .6 + Math.sin(i * 2.1) * 1.2, 1.4, 1.5, 1.4, '#7a5a3c', 15);
      m.surface(MAT.matte);
    }
    pier() {
      const { m, bounds: { shore } } = this, x = this.pierX, length = 132;
      m.box(x, 1.6, shore - 2, 24, 1.6, length, '#a68d6b'); for (let z = shore; z < shore + length - 3; z += 4) m.box(x, 3.2, z, 24, .2, .6, '#8f7758', 31, 1);
      for (let z = shore + 8; z < shore + length; z += 16) for (const dx of [1, 21]) m.cylinder(x + dx + 1, -12, z, 1.2, 1.2, 14, '#6f5c47', 6, false);
      m.surface(MAT.metal); for (const dx of [0, 23.4]) { for (let z = shore + 4; z < shore + length; z += 8) m.box(x + dx, 3.2, z, .6, 3.4, .6, '#e5dabd'); m.box(x + dx, 6.4, shore + 2, .6, .5, length - 6, '#e5dabd'); } m.surface(MAT.matte);
      const Z = shore + length - 6; m.box(x - 14, 1.6, Z, 52, 1.6, 44, '#a68d6b'); for (const dx of [-12, 12, 36]) for (const dz of [3, 22, 41]) m.cylinder(x + dx, -12, Z + dz, 1.3, 1.3, 14, '#6f5c47', 6, false);
      m.cylinder(x + 12, 3.2, Z + 23, 15, 15, 11, '#e7dcc0', 8); m.surface(MAT.glass); m.cylinder(x + 12, 5.5, Z + 23, 15.3, 15.3, 5.5, '#6f9698', 8, false); m.surface(MAT.tile); m.cylinder(x + 12, 14, Z + 23, 18.5, 3, 8, '#b5614a', 8); m.surface(MAT.matte); m.cylinder(x + 12, 22, Z + 23, 2.6, 2.6, 3, '#e7dcc0', 8); m.surface(MAT.tile); m.cylinder(x + 12, 25, Z + 23, 3.8, 0, 4.4, '#b5614a', 8); m.surface(MAT.matte);
      for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4 + .39; m.lamp(x + 12 + Math.cos(a) * 17 - .5, 13, Z + 23 + Math.sin(a) * 17 - .5, 1, 1.2, 1, '#ffd48c'); }
      for (let z = shore + 20; z < shore + length - 8; z += 26) for (const dx of [1, 22]) { m.box(x + dx, 3.2, z, .7, 10, .7, '#4b5f5d'); m.lamp(x + dx - .5, 13, z - .5, 1.7, 1.5, 1.7, '#ffe1a2'); }
      // A ferris wheel turns beside the pavilion in the garden city and old town; the harbour gets gantry cranes.
      if (this.district === 'harbor') for (let i = 0; i < 3; i++) this.gantry(this.bounds.left + 90 + i * 120);
    }
    gantry(x) {
      const { m, bounds: { shore } } = this, z = shore + 34, steel = '#c26a48';
      m.box(x - 46, -8, z - 8, 92, 11, 30, '#a5a294'); m.box(x - 46, 2.4, z - 8, 92, .9, 30, '#b9b4a2'); m.surface(MAT.metal);
      for (const dx of [-13, 13]) for (const dz of [0, 17]) m.box(x + dx - 1, 3, z + dz - 1, 2, 46, 2, steel);
      for (const dx of [-13, 13]) { m.box(x + dx - 1, 30, z - 1, 2, 2, 19, steel); m.line([x + dx, 4, z], [x + dx, 30, z + 17], .9, steel); }
      m.box(x - 14, 47, z - 14, 28, 2.6, 34, steel); m.box(x - 3, 49, z - 18, 6, 3.6, 74, steel); m.line([x, 66, z + 8], [x, 52.4, z + 54], .8, steel); m.line([x, 66, z + 8], [x, 52, z - 16], .8, steel); m.box(x - 1, 50, z + 7, 2, 17, 2, steel);
      m.box(x - 4, 42, z + 30, 8, 5, 6, '#e4dac0'); m.line([x, 47, z + 38], [x, 27, z + 38], .4, '#43555a'); m.box(x - 6, 21, z + 35, 12, 6, 6, '#5a8a90'); m.surface(MAT.matte);
      this.containers(x - 40, z - 6, 3, 2, 3.3, x);
    }
    containers(x, z, columns, rows, y, seed) {
      const m = this.m, tones = ['#b5614a', '#5a8a90', '#d2a552', '#7c8f7c', '#8b6d86', '#c9bda0'];
      for (let i = 0; i < columns; i++) for (let j = 0; j < rows; j++) { const n = 1 + Math.floor(hash(seed + i * 5 + j * 11) * 3); for (let k = 0; k < n; k++) { const c = tones[Math.floor(hash(seed + i * 7 + j * 3 + k * 13) * 6)]; m.surface(MAT.metal); m.box(x + i * 20, y + k * 6.2, z + j * 8, 18, 6, 7, c); for (let r = 1; r < 9; r++) for (const s of [-.15, 7]) m.box(x + i * 20 + r * 2, y + k * 6.2 + .5, z + j * 8 + s, .5, 5, .15, shade(c, .78), 3, 1); } }
      m.surface(MAT.matte);
    }
    plots() {
      const m = this.m, kerb = '#d6ccb2', g = this.game.park;
      // A central park has no streets inside: lawn and paths fill the gaps between its plots.
      if (g) { m.surface(MAT.ground); m.box(g.x, 1, g.z, g.width, 2.6, g.depth, this.ground3 === PLAIN ? '#93a873' : this.ground3.lawn[0], 31, .9); m.surface(MAT.paving); const inside = this.game.plots.filter(p => p.x >= g.x - 1 && p.x < g.x + g.width && p.z >= g.z - 1 && p.z < g.z + g.depth); for (const x of new Set(inside.map(p => p.x + 72))) if (x < g.x + g.width - 4) m.quad([x + 7, 3.72, g.z + g.depth], [x + 15, 3.72, g.z + g.depth], [x + 15, 3.72, g.z], [x + 7, 3.72, g.z], '#d9c9a2', [0, 1, 0]); for (const z of new Set(inside.map(p => p.z + 72))) if (z < g.z + g.depth - 4) m.quad([g.x, 3.74, z + 15], [g.x + g.width, 3.74, z + 15], [g.x + g.width, 3.74, z + 7], [g.x, 3.74, z + 7], '#d9c9a2', [0, 1, 0]); m.surface(MAT.matte); }
      for (const p of this.game.plots) {
        const { x, z } = p; if (p.kind === 'water' || this.carved(p)) continue;
        m.surface(MAT.paving); m.box(x - 3, 1, z - 3, 78, 2, 78, this.district === 'oldtown' ? '#b9a98c' : this.ground3.paving); m.surface(MAT.matte);
        for (const [a, b, w, d] of [[-3.2, -3.2, 78.4, .8], [-3.2, 74.4, 78.4, .8], [-3.2, -3.2, .8, 78.4], [74.4, -3.2, .8, 78.4]]) m.box(x + a, 1, z + b, w, 2.12, d, kerb, 31, .8);
        if (p.kind === 'park') this.park(p); else if (p.kind === 'plaza') this.plaza(p); else if (p.kind === 'yard') this.yard(p);
        else this.forecourt(p);
      }
    }
    // Whatever the footprint leaves free, also inside an L-shaped court, is planted rather than paved.
    forecourt(p) {
      const m = this.m, b = this.game.buildings.find(q => q.x >= p.x - 1 && q.x < p.x + 72 && q.z >= p.z - 1 && q.z < p.z + 72), tree = [0, 1, 0, 6, 2, 3, 4, 5][p.seed % 8], green = this.district === 'garden' ? .78 : this.district === 'industrial' ? .22 : this.district === 'downtown' ? .34 : { desert: .3, arctic: .16, jungle: .8, alpine: .56 }[this.district] ?? .5;
      if (!b) return; let trees = 0;
      const free = (x, z, r) => { for (const [dx, dz] of [[-r, -r], [r, -r], [-r, r], [r, r]]) if (occupied(b, Math.floor((x + dx - b.x) / CELL), 0, Math.floor((z + dz - b.z) / CELL))) return false; return true; };
      for (let i = 0; i < 25; i++) {
        const x = p.x + 7 + i % 5 * 14.5, z = p.z + 7 + Math.floor(i / 5) * 14.5, h = hash(p.seed + i * 7); if (h > green || !free(x, z, 5.5)) continue;
        // The entrance side keeps its path clear.
        if (z > b.z + b.depth && Math.abs(x - b.x - b.width / 2) < 9) continue;
        m.surface(MAT.ground); m.box(x - 5.2, 3, z - 5.2, 10.4, .7, 10.4, this.ground3.bed[h > green * .5 ? 0 : 1], 31, .8);
        if (trees < 3 && hash(i + p.seed * 3) > .45) { trees++; this.leafy(x, z, .5 + h * .3, tree, 3.4); } else { m.surface(MAT.leaf); m.surface(MAT.leaf, 1); m.lump(x - 1.6, 4.6, z + 1, 3, 2.4, 2.8, '#6d8954', '#8ba56c', 5, 3); if (i % 2) m.lump(x + 2.2, 4.2, z - 1.4, 2.3, 1.8, 2.4, h > green * .5 ? '#b9796f' : '#7b935a', h > green * .5 ? '#d9a097' : '#9db27a', 5, 3); }
      }
      m.surface(MAT.matte);
    }
    park(p) {
      if (BIOME.park[this.district]?.(this, p)) return;
      const m = this.m, { x, z, seed } = p, tone = seed % 7;
      m.surface(MAT.ground); m.box(x, 3, z, 72, .8, 72, this.ground3.lawn[seed % 2], 31, .9); const y = 3.86;
      const path = (points, w) => { m.surface(MAT.ground); for (let i = 0; i < points.length - 1; i++) { const [a, b] = [points[i], points[i + 1]], d = norm([b[0] - a[0], 0, b[1] - a[1]]), s = [-d[2] * w / 2, d[0] * w / 2]; m.quad([a[0] + s[0], y, a[1] + s[1]], [b[0] + s[0], y, b[1] + s[1]], [b[0] - s[0], y, b[1] - s[1]], [a[0] - s[0], y, a[1] - s[1]], this.ground3.path, [0, 1, 0]); } };
      const curve = f => Array.from({ length: 13 }, (_, i) => f(i / 12));
      path(curve(t => [x + t * 72, z + 36 + Math.sin(t * 6.28 + seed) * 13]), 6); path(curve(t => [x + 36 + Math.sin(t * 5 + seed) * 12, z + t * 72]), 5);
      const spots = [[11, 11], [60, 13], [12, 60], [60, 59], [34, 9], [10, 34], [62, 35], [36, 63]].slice(0, 5 + seed % 3);
      spots.forEach(([dx, dz], i) => this.leafy(x + dx + (hash(seed + i) - .5) * 7, z + dz + (hash(seed + i * 3) - .5) * 7, .72 + hash(seed + i * 7) * .5, i % 3 ? tone : tone + 1 + i % 2, 3.6));
      m.surface(MAT.leaf, 1); for (let i = 0; i < 6; i++) { const a = hash(seed + i * 19) * 6.28, r = 17 + hash(seed + i * 23) * 9; m.blob(x + 36 + Math.cos(a) * r, 4.6, z + 36 + Math.sin(a) * r, 3.4, 2.6, 3.2, i % 2 ? '#c98d84' : '#7b965f', 5, 3); } m.surface(MAT.matte);
      if (seed % 3 === 0) { // Bandstand
        const cx = x + 36, cz = z + 36; m.cylinder(cx, 3.8, cz, 10, 10, 1.6, '#d8ccae', 8); for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4; m.box(cx + Math.cos(a) * 8.6 - .4, 5.4, cz + Math.sin(a) * 8.6 - .4, .8, 8, .8, '#efe5cb'); } m.surface(MAT.tile); m.cylinder(cx, 13.4, cz, 11, .4, 5.4, '#9c5f4b', 8); m.surface(MAT.matte);
      } else if (seed % 3 === 1) { // Playground
        m.surface(MAT.ground); m.cylinder(x + 36, 3.7, z + 36, 12, 12, .35, '#c4ae80', 12); m.surface(MAT.metal); m.line([x + 30, 4, z + 32], [x + 30, 13, z + 36], .7, '#c26a48'); m.line([x + 30, 4, z + 40], [x + 30, 13, z + 36], .7, '#c26a48'); m.line([x + 43, 4, z + 32], [x + 43, 13, z + 36], .7, '#c26a48'); m.line([x + 43, 4, z + 40], [x + 43, 13, z + 36], .7, '#c26a48'); m.line([x + 30, 13, z + 36], [x + 43, 13, z + 36], .7, '#d2a552'); for (const dx of [34, 39]) { m.line([x + dx, 13, z + 36], [x + dx, 6, z + 36], .25, '#6b7674'); m.box(x + dx - 1.2, 5.6, z + 35.4, 2.4, .4, 1.4, '#5a8a90'); } m.surface(MAT.matte);
      } else { m.cylinder(x + 36, 3.8, z + 36, 9, 8.6, 1.6, '#cfc4a8', 12); this.ponds.push({ x: x + 36, y: 5.5, z: z + 36, rx: 7.6, rz: 7.6 }); m.cylinder(x + 36, 4, z + 36, 1.6, .9, 6, '#cfc4a8', 8); m.cylinder(x + 36, 9.4, z + 36, .8, 3, 1.2, '#cfc4a8', 8); this.fountains.push([x + 36, 10.6, z + 36]); }
      for (const [dx, dz] of [[22, 25], [44, 50]]) { m.box(x + dx, 5.4, z + dz, 9, .6, 2.6, '#8f6f4e'); m.box(x + dx, 6, z + dz - .4, 9, 2.8, .5, '#8f6f4e'); m.box(x + dx + 1, 3.8, z + dz, .7, 1.6, 2.4, '#4b5f5d'); m.box(x + dx + 7.3, 3.8, z + dz, .7, 1.6, 2.4, '#4b5f5d'); }
    }
    plaza(p) {
      const m = this.m, { x, z, seed } = p, cx = x + 36, cz = z + 36; m.surface(MAT.paving); m.box(x, 3, z, 72, .5, 72, '#cdbf9f', 31, 1); m.surface(MAT.matte);
      for (const [r, h, c] of [[23, .5, '#b9a47e'], [20, 1, '#d9cdb0']]) m.cylinder(cx, 3.4, cz, r, r, h, c, 18);
      m.cylinder(cx, 4.4, cz, 14.6, 14, 2.2, '#c8bda2', 16); this.ponds.push({ x: cx, y: 6.2, z: cz, rx: 13, rz: 13 }); m.cylinder(cx, 5, cz, 3.4, 2.4, 9, '#c8bda2', 10); m.cylinder(cx, 13, cz, 2, 6, 2, '#d9cdb0', 12); m.cylinder(cx, 15, cz, 1.4, 1, 4, '#c8bda2', 8);
      this.fountains.push([cx, 19, cz]); if (seed % 2) { m.surface(MAT.metal); m.blob(cx, 21, cz, 2.4, 2.4, 2.4, '#d8bd7c', 8, 6); m.surface(MAT.matte); }
      for (const [dx, dz] of [[9, 9], [63, 9], [9, 63], [63, 63]]) { m.box(x + dx - 4.4, 3.4, z + dz - 4.4, 8.8, 1.8, 8.8, '#b3a07b'); this.leafy(x + dx, z + dz, .74, seed + dx, 5); }
      // Market stalls under striped canvas.
      for (let i = 0; i < 4; i++) { const sx = x + 21 + i % 2 * 21, sz = i < 2 ? z + 4 : z + 61, c = ['#b75f49', '#4f7f79', '#d0a04f', '#7e8f66'][(seed + i) % 4]; m.box(sx, 3.4, sz, 9, 3, 5, '#a98a63'); for (const a of [0, 8.4]) for (const b of [0, 4.6]) m.box(sx + a, 3.4, sz + b, .6, 8, .6, '#8a7257'); for (let k = 0; k < 6; k++) m.box(sx - .8 + k * 1.8, 11.2, sz - 1, 1.8, .7, 7.4, k % 2 ? '#efe3c6' : c, 63); for (let k = 0; k < 4; k++) m.box(sx + 1 + k * 2, 6.4, sz + 1, 1.4, .9, 3, ['#c96f4d', '#dcb04f', '#7f9f5c', '#b95b62'][k]); }
    }
    yard(p) {
      const m = this.m, { x, z, seed } = p; m.surface(MAT.ground); m.box(x, 3, z, 72, .4, 72, '#b09f80', 31, 1); m.surface(MAT.metal);
      for (let k = 0; k <= 72; k += 8) for (const [a, b] of [[k, 0], [k, 72], [0, k], [72, k]]) if (!(b === 72 && k > 24 && k < 48)) m.box(x + a - .3, 3.4, z + b - .3, .6, 5.6, .6, '#7d8a86');
      for (const h of [5, 8.4]) { m.box(x, h, z, 72, .3, .3, '#7d8a86'); m.box(x, h, z, .3, .3, 72, '#7d8a86'); m.box(x + 72, h, z, .3, .3, 72, '#7d8a86'); m.box(x, h, z + 72, 24, .3, .3, '#7d8a86'); m.box(x + 48, h, z + 72, 24, .3, .3, '#7d8a86'); } m.surface(MAT.matte);
      if (this.district === 'harbor') { this.containers(x + 30, z + 5, 2, 2, 3.4, seed); this.containers(x + 4, z + 60, 1, 1, 3.4, seed + 3); }
      else if (this.district === 'industrial') { m.surface(MAT.ground); m.cylinder(x + 54, 3.4, z + 14, 13, 2, 10, '#5c5a55', 12); m.cylinder(x + 34, 3.4, z + 11, 9, 1.4, 6, '#8d7d62', 11); m.surface(MAT.metal); for (let i = 0; i < 5; i++) for (let j = 0; j < 5 - i; j++) m.line([x + 6, 5 + i * 2.7, z + 61 + j * 3 + i * 1.5 - 4], [x + 26, 5 + i * 2.7, z + 61 + j * 3 + i * 1.5 - 4], 2.4, '#8d9890'); m.surface(MAT.matte); }
      else {
        // Building site: foundation pit, stacked bricks, sand and an excavator.
        m.box(x + 28, 3.4, z + 6, 38, .8, 26, '#a9a595'); for (let i = 0; i < 4; i++) for (let j = 0; j < 3; j++) { m.box(x + 30 + i * 10, 4.2, z + 8 + j * 9.5, 2, 6 + hash(seed + i + j * 5) * 5, 2, '#b9b4a2'); m.surface(MAT.metal); m.box(x + 30.7 + i * 10, 9, z + 8.7 + j * 9.5, .3, 5, .3, '#7a5b48'); m.surface(MAT.matte); }
        m.surface(MAT.ground); m.cylinder(x + 12, 3.4, z + 14, 9, 1.4, 6.4, '#d3b984', 11); m.surface(MAT.matte); for (let i = 0; i < 3; i++) m.box(x + 5 + i * 7, 3.4, z + 62, 5.6, 4 + i % 2 * 2, 6, '#a9624c');
        const ex = x + 30, ez = z + 46; m.box(ex, 3.4, ez, 10, 2.4, 3, '#40484a'); m.box(ex, 3.4, ez + 6, 10, 2.4, 3, '#40484a'); m.box(ex, 6, ez + .6, 10, 4.4, 8, '#dba63f'); m.surface(MAT.glass); m.box(ex + 5.4, 10.4, ez + 1, 4, 3.6, 4, '#54727a'); m.surface(MAT.matte); m.line([ex + 1, 9, ez + 5], [ex - 9, 17, ez + 5], 1.8, '#dba63f'); m.line([ex - 9, 17, ez + 5], [ex - 14, 7, ez + 5], 1.4, '#dba63f'); m.box(ex - 16, 4, ez + 3, 3.4, 3.4, 4, '#40484a');
      }
      m.surface(MAT.matte);
    }
    build() {
      this.pools = []; this.ponds = [this.pond]; this.basins = []; this.fountains = []; this.pierX = this.bounds.right - 118; this.rings = circuits(this.game, this.layout);
      this.tram = this.layout.streets.filter(s => s.avenue).sort((a, b) => b.width - a.width || b.length - a.length)[0];
      this.plot = this.plan(); this.parcels(); this.suburbs(); this.shades = []; this.streets(); this.canals(); this.plots(); this.grandeur(); this.promenade(); this.lakeside();
      for (const [x, y, z, rx, rz, head] of this.pools) { this.m.lightPool(x, y, z, rx, rz); if (head) this.m.lightCone(x, y, z, head, 10); }
      // The country gets what the city leaves of the budget: in crowded towns trees farther out are drawn with fewer faces.
      const skin = this.game.buildings.reduce((n, b) => n + (b.nx + b.nz) * b.ny, 0), room = (this.district === 'garden' ? 660000 : 612000) - skin * 43 - this.m.count; this.built = skin * 43; this.sharp = room > 128000 ? 1e9 : Math.max(60, (room - 80000) / 48000 * 900);
      this.terrain(); this.countryside(); this.map = this.paint(); this.m.surface(MAT.matte); return this;
    }
    lakeside() {
      const m = this.m, p = this.pond; m.surface(MAT.ground);
      for (let i = 0; i < 24; i++) { const a = i * Math.PI / 12, b = (i + 1) * Math.PI / 12, at = (t, k, y) => [p.x + Math.cos(t) * p.rx * k, y, p.z + Math.sin(t) * p.rz * k]; m.quad(at(a, 1.1, .1), at(b, 1.1, .1), at(b, .94, .22), at(a, .94, .22), '#c8bd94', [0, 1, 0]); }
      m.surface(MAT.leaf); for (let i = 0; i < 26; i++) { const a = hash(i * 3) * 6.28, x = p.x + Math.cos(a) * p.rx * 1.02, z = p.z + Math.sin(a) * p.rz * 1.02; for (let j = 0; j < 3; j++) m.line([x + j * 1.4, 0, z + j], [x + j * 1.7 + .8, 6 + hash(i + j) * 5, z + j], .8, '#8b9c66', .2); }
      m.surface(MAT.matte); m.box(p.x - 5, .6, p.z + p.rz - 26, 10, 1, 34, '#a38c6c'); for (const dz of [2, 14, 26]) for (const dx of [-5, 4]) m.box(p.x + dx, -2, p.z + p.rz - 26 + dz, 1, 4, 1, '#7f7159');
      const boat = vehicleModel('rowboat'); m.appendMoved(boat, p.x + 22, .5, p.z + 8, .8); m.appendMoved(boat, p.x - 34, .5, p.z - 12, 2.4);
    }
  }
  /* ---- Moving things ---- */
  function vehicleModel(kind, tone = 0, parked = false) {
    const m = new Mesh(256), glass = '#4b6670', dark = '#2f3f42';
    // Round tyres with a bright hub; a parked car shows only the outer face.
    const wheels = (xs, zs, r = 1.5) => { for (const x of xs) for (const z of zs) { const e = Math.sign(x), X = x + e * .5, disc = (R, o, color, n) => { for (let i = 1; i < n - 1; i++) { const p = k => { const a = k * 2 * Math.PI / n; return [X + e * o, r + Math.cos(a) * R, z + Math.sin(a) * R]; }; m.triangle(...(e > 0 ? [p(0), p(i), p(i + 1)] : [p(0), p(i + 1), p(i)]), color, [e, 0, 0]); } }; m.surface(MAT.matte); disc(r, 0, '#23292b', parked ? 7 : 8); m.surface(MAT.metal); disc(r * .56, .05, '#b9bdb8', 4); if (!parked) { m.surface(MAT.matte); for (let k = 0; k < 8; k++) { const a = k * Math.PI / 4, b = a + Math.PI / 4, p = (t, o) => [X - e * o, r + Math.cos(t) * r, z + Math.sin(t) * r]; m.quad(...(e > 0 ? [p(a, 1), p(b, 1), p(b, 0), p(a, 0)] : [p(a, 0), p(b, 0), p(b, 1), p(a, 1)]), '#1d2325', [0, Math.cos(a + .39), Math.sin(a + .39)]); } } } };
    /* Body of a car, spun along its length from cross sections [z, belt height, half width, roof height, roof half width]:
       bulging flanks below the belt, sloping glass above it, soft normals all over. */
    const body = (rows, color, { sill = 1, low = '#2b3436' } = {}) => {
      const tone = rgb(color), glow = shade(color, 1.12);
      for (let i = 0; i < rows.length - 1; i++) {
        const [z0, b0, w0, r0, v0] = rows[i], [z1, b1, w1, r1, v1] = rows[i + 1], tall = r0 > b0 + .3 || r1 > b1 + .3, slope = norm([0, 1, ((r0 - r1) / Math.max(.4, z0 - z1)) * -1]);
        m.surface(MAT.metal);
        for (const e of [-1, 1]) { const q = [[e * w1 * .97, sill, z1], [e * w0 * .97, sill, z0], [e * w0, b0 * .72, z0], [e * w1, b1 * .72, z1]], u = [[e * w1, b1 * .72, z1], [e * w0, b0 * .72, z0], [e * w0 * .93, b0, z0], [e * w1 * .93, b1, z1]], nose = i === 0 ? .5 : i === rows.length - 2 ? -.5 : 0, n = norm([e, .05, nose]), k = norm([e, .8, nose]); if (e < 0) { q.reverse(); u.reverse(); } m.quad(...q, tone, n); m.quad(...u, tone, e > 0 ? [n, n, k, k] : [k, k, n, n]); }
        // Side windows, then roof, bonnet or screen across the width.
        if (tall) { m.surface(MAT.glass); for (const e of [-1, 1]) { const q = [[e * w1 * .93, b1, z1], [e * w0 * .93, b0, z0], [e * v0, r0, z0], [e * v1, r1, z1]]; if (e < 0) q.reverse(); m.quad(...q, glass, norm([e, .35, 0])); } }
        const screen = Math.abs(r0 - r1) > 1; m.surface(screen ? MAT.glass : MAT.metal); m.quad([-v0, r0, z0], [v0, r0, z0], [v1, r1, z1], [-v1, r1, z1], screen ? glass : tall ? glow : tone, slope);
      }
      const [zf, bf, wf] = rows[0], [zb, bb, wb] = rows.at(-1); m.surface(MAT.metal); m.quad([-wf, sill, zf], [wf, sill, zf], [wf * .93, bf, zf], [-wf * .93, bf, zf], shade(color, .92), [0, .1, 1]); m.quad([wb, sill, zb], [-wb, sill, zb], [-wb * .93, bb, zb], [wb * .93, bb, zb], shade(color, .92), [0, .1, -1]);
      m.surface(MAT.matte); m.box(-wf * .98, sill - .25, zf - .1, wf * 1.96, .9, .5, low, 29); m.box(-wb * .98, sill - .25, zb - .4, wb * 1.96, .9, .5, low, 30); if (parked) { m.surface(MAT.metal); for (const x of [-wf * .86, wf * .86 - 1.1]) { m.box(x, 2.1, zf, 1.1, .7, .12, '#f3efdc', 1); m.box(x, 2.1, zb - .12, 1.1, .7, .12, '#b03a2c', 2); } }
    };
    const SALOON = [[6.3, 2.5, 2.6, 2.5, 2.42], [5.2, 3.15, 3, 3.15, 2.79], [2.7, 3.6, 3.05, 3.6, 2.84], [.7, 3.75, 3.05, 5.75, 2.15], [-2.5, 3.75, 3.05, 5.8, 2.15], [-4.6, 3.6, 3.05, 3.65, 2.84], [-6.2, 3.2, 2.7, 3.2, 2.51]], ESTATE = [[6.3, 2.5, 2.6, 2.5, 2.42], [5.2, 3.2, 3, 3.2, 2.79], [3, 3.65, 3.05, 3.65, 2.84], [1.2, 3.8, 3.05, 5.95, 2.2], [-4.8, 3.8, 3.05, 6, 2.2], [-6.3, 3.4, 2.8, 3.45, 2.6]], VAN = [[7, 2.9, 2.7, 2.9, 2.5], [5.7, 3.9, 3.05, 3.9, 2.84], [3.8, 4.2, 3.1, 7.3, 2.6], [2.2, 4.2, 3.1, 7.7, 2.7]];
    const lights = (w, y, front, back) => { if (parked) return; for (const x of [-w, w - 1.1]) { m.lamp(x, y, front, 1.1, .9, .25, '#fff0bd'); m.lamp(x, y, back - .25, 1.1, .9, .25, '#ed6048'); } m.lightPool(0, .2, front + 12, 6.5, 15); };
    if (kind === 'car' || kind === 'taxi') {
      const color = kind === 'taxi' ? '#e0b44f' : ['#bd6f58', '#6d95a0', '#d9d0b6', '#7f9a72', '#8a6f8a'][tone % 5];
      body(tone % 3 === 1 && kind === 'car' ? ESTATE : SALOON, color);
      wheels([-2.7, 2.7], [-3.8, 3.8]); lights(2.4, 2.2, 6.3, -6.3); if (kind === 'taxi') m.lamp(-1, 6, -.8, 2, 1, 1.5, '#fbe7b4');
    } else if (kind === 'police') {
      body(SALOON, '#eef0ea'); m.surface(MAT.metal); m.box(-3.12, 1.9, -5, 6.24, .8, 10, '#2f62a8', 12); wheels([-2.7, 2.7], [-3.8, 3.8]);
      m.surface(MAT.beacon, 0); m.box(-2, 6.05, -1.2, 1.7, 1, 1.4, '#4f9dff', 63, 1); m.surface(MAT.beacon, 64); m.box(.3, 6.05, -1.2, 1.7, 1, 1.4, '#4f9dff', 63, 1); for (const x of [-2.7, 1.6]) m.lamp(x, 2.2, 6.2, 1.1, .9, .25, '#fff0bd');
    } else if (kind === 'van') {
      const paint = ['#d8cdb2', '#7f9ea1', '#c88b5b'][tone % 3]; body(VAN, paint); m.surface(MAT.metal); m.box(-3.15, 1, -7, 6.3, 6.9, 9.3, paint, 31); m.box(-2.9, 7.9, -6.7, 5.8, .3, 8.7, shade(paint, 1.12), 31); m.box(-3.2, 3.6, -6.6, 6.4, 1, 8.4, shade(paint, .72), 12); wheels([-2.8, 2.8], [-4.2, 4.4]); lights(2.8, 2.4, 7, -7);
    } else if (kind === 'bus') {
      m.surface(MAT.metal); m.box(-3.3, 1.2, -11.5, 6.6, 3.6, 23, '#b9674e'); m.surface(MAT.glass); m.box(-3.2, 4.8, -11.3, 6.4, 2.9, 22.6, glass); m.surface(MAT.metal); for (let k = -11.4; k <= 11; k += 3.7) m.box(-3.35, 4.8, k, 6.7, 2.9, .5, '#e9dfc4', 12, 1); m.box(-3.3, 7.7, -11.5, 6.6, .9, 23, '#e9dfc4'); m.box(-2, 8.6, -6, 4, .7, 9, '#cfc6ae'); wheels([-3, 3], [-7, 7.2], 1.7); lights(3, 2.3, 11.5, -11.5); m.lamp(-2.2, 7.9, 11.5, 4.4, .6, .2, '#ffd37d');
    } else if (kind === 'tram') {
      m.surface(MAT.metal); for (const z of [-15.5, .4]) { m.box(-3, 1.4, z, 6, 3.2, 15, '#d9a43f'); m.surface(MAT.glass); m.box(-2.95, 4.6, z + .2, 5.9, 3, 14.6, glass); m.surface(MAT.metal); for (let k = 0; k <= 14; k += 3.5) m.box(-3.05, 4.6, z + k, 6.1, 3, .5, '#efe5cb', 12, 1); m.box(-3, 7.6, z, 6, .9, 15, '#efe5cb'); m.box(-1.6, 8.5, z + 4, 3.2, .8, 6, '#8d9794'); }
      m.box(-2.5, 1.8, -.6, 5, 6, 1.1, '#59605e'); m.line([0, 9.2, 6], [0, 12.4, 9], .3, '#4a5354'); m.box(-1.8, 12.3, 8.8, 3.6, .25, .4, '#4a5354'); wheels([-2.2, 2.2], [-12, -4, 4, 12], 1.2); lights(2.7, 2.6, 15.4, -15.5); m.lamp(-1.8, 7.8, 15.4, 3.6, .6, .2, '#ffd37d');
    } else if (kind === 'launch') {
      const hull = ['#3f6a75', '#a5503f', '#5d7a4e'][tone % 3]; m.box(-3, .2, -8, 6, 2, 14, hull); m.quad([-3, .2, 6], [3, .2, 6], [0, 2.2, 11], [0, 2.2, 11], hull); m.quad([3, .2, 6], [3, 2.2, 6], [0, 2.2, 11], [0, 2.2, 11], hull, [.85, 0, .5]); m.quad([-3, .2, 6], [-3, 2.2, 6], [0, 2.2, 11], [0, 2.2, 11], hull, [-.85, 0, .5]); m.quad([-3, 2.21, 6], [3, 2.21, 6], [0, 2.21, 11], [0, 2.21, 11], '#c9ab80', [0, 1, 0]);
      m.box(-2.3, 2.2, -5.5, 4.6, 2.4, 8, '#efe5cb'); m.surface(MAT.glass); m.box(-2.4, 3, -5, 4.8, 1, 7, glass, 15); m.surface(MAT.matte); m.box(-2.6, 4.6, -6, 5.2, .4, 9, '#c96f50'); if (!parked) m.lamp(-.4, 5, 2, .8, .8, .8, '#fff0bd');
    } else if (kind === 'heli') {
      m.surface(MAT.metal); m.blob(0, 0, 1, 3, 3, 5.4, '#c4412f', 10, 7); m.surface(MAT.glass); m.blob(0, .3, 3.4, 2.5, 2.2, 3.4, '#5d8791', 9, 6); m.surface(MAT.metal); m.line([0, .8, -3], [0, 1.8, -14], 1.7, '#c4412f', .7); m.box(-.2, 1.6, -15.4, .4, 4, 2, '#f1e7cf'); m.box(-2, 1.4, -13.4, 4, .3, 1.2, '#f1e7cf'); for (const x of [-2.2, 2.2]) { m.box(x - .2, -4, -3.4, .4, .4, 8, '#3d494a'); m.line([x * .6, -2, 2], [x, -3.7, 2.4], .3, '#3d494a'); m.line([x * .6, -2, -1.4], [x, -3.7, -1.8], .3, '#3d494a'); } m.box(-.4, 2.6, .4, .8, 1.6, .8, '#3d494a'); m.box(-3.02, -.4, -1, 6.04, .9, 3, '#f1e7cf', 12);
      m.surface(MAT.beacon, 0); m.box(-.3, -3.2, -1, .6, .6, .6, '#ff5a43', 63, 1); m.surface(MAT.beacon, 64); m.box(-.2, 5.6, -14.8, .5, .5, .5, '#4f9dff', 63, 1);
    } else if (kind === 'digger') {
      // Tracks and turntable; the cab with its arm turns on top and is drawn by the renderer.
      m.surface(MAT.matte); for (const x of [-4.3, 2.1]) { m.box(x, .1, -5.4, 2.2, 2.2, 10.8, '#2f3638', 31); m.box(x - .1, .7, -4.4, 2.4, 1, 8.8, '#4b5557', 12); } m.surface(MAT.metal); m.box(-2.2, 1.2, -3, 4.4, 1.4, 6, '#59605e', 31);
    } else if (kind === 'diggertop') {
      m.surface(MAT.metal); m.box(-3.4, 2.6, -5, 6.8, 3.4, 8, '#e3a62f', 63); m.box(-3.6, 2.8, -6.4, 7.2, 3.6, 2, '#5b6264', 63); m.box(-3.3, 6, -.4, 3.2, 3.6, 3.6, '#e3a62f', 63); m.surface(MAT.glass); m.box(-3.4, 6.6, 0, 3.4, 2.4, 3.3, glass, 15); m.surface(MAT.beacon, 30); m.box(-2.2, 9.7, .8, 1, .9, 1, '#ffb02e', 63, 1);
    } else if (kind === 'tipper') {
      m.surface(MAT.metal); m.box(-3.4, 1.5, 4.4, 6.8, 6.2, 5.4, '#4e8a7c', 63); m.surface(MAT.glass); m.box(-3, 4.9, 9.7, 6, 2.2, .25, glass, 1); m.surface(MAT.metal); m.box(-2.6, 1.5, -10, 5.2, 1.4, 15, '#3d4648', 63);
      m.box(-3.7, 2.9, -10.4, .5, 4.4, 14, '#d08a3a', 63); m.box(3.2, 2.9, -10.4, .5, 4.4, 14, '#d08a3a', 63); m.box(-3.7, 2.9, -10.4, 7.4, 4, .5, '#d08a3a', 63); m.box(-3.7, 2.9, 3.2, 7.4, 5, .5, '#d08a3a', 63); m.surface(MAT.matte); m.lump(0, 5.2, -3.6, 3.1, 1.9, 5.8, '#a49a87', '#b8ae9a', 9, 4);
      wheels([-3, 3], [-7.6, -3.6, 6.4], 1.7); m.surface(MAT.beacon, 90); m.box(-.6, 7.8, 6.2, 1.2, 1, 1.2, '#ffb02e', 63, 1); lights(3, 2.4, 9.8, -10.4);
    } else if (kind === 'firetruck') {
      m.surface(MAT.metal); m.box(-3.6, 1.4, -11, 7.2, 5.6, 15, '#c4412f'); m.box(-3.6, 1.4, 4.4, 7.2, 4, 7, '#c4412f'); m.box(-3.7, 3.2, -11.1, 7.4, .9, 22.5, '#f1e7cf'); m.surface(MAT.glass); m.frustum(-3.4, 5.4, 4.6, 6.8, 2.6, 6.4, .4, glass, .9); m.surface(MAT.metal); m.box(-3, 7.9, 5.4, 6, .5, 4.6, '#c4412f'); for (const x of [-1.6, 1.1]) m.box(x, 8, -10, .5, .7, 17, '#d8d0ba'); for (let z = -9; z < 7; z += 2) m.box(-1.6, 8.2, z, 3, .4, .5, '#d8d0ba'); wheels([-3.2, 3.2], [-7, -3.6, 7], 1.8);
      m.surface(MAT.beacon, 0); m.box(-3, 8.4, 7, 2, 1.3, 1.6, '#4f9dff', 63, 1); m.surface(MAT.beacon, 64); m.box(1, 8.4, 7, 2, 1.3, 1.6, '#4f9dff', 63, 1); lights(3.2, 2.4, 11.4, -11);
    } else if (kind === 'boat' || kind === 'sailboat' || kind === 'rowboat') {
      const small = kind === 'rowboat', k = small ? .55 : 1; m.quad([-5 * k, 3 * k, 9 * k], [5 * k, 3 * k, 9 * k], [0, 4 * k, 18 * k], [0, 4 * k, 18 * k], '#cdb894', [0, 1, 0]);
      for (const s of [-1, 1]) { m.quad([s * 3.4 * k, 0, -10 * k], [s * 3.4 * k, 0, 8 * k], [s * 5 * k, 3 * k, 9 * k], [s * 5 * k, 3 * k, -11 * k], '#f0e6cd', [s, .3, 0].map(v => v / 1.05)); m.quad([s * 3.4 * k, 0, 8 * k], [0, 0, 15 * k], [0, 4 * k, 18 * k], [s * 5 * k, 3 * k, 9 * k], '#f0e6cd', norm([s, .2, .7])); }
      m.quad([-3.4 * k, 0, -10 * k], [3.4 * k, 0, -10 * k], [5 * k, 3 * k, -11 * k], [-5 * k, 3 * k, -11 * k], '#e2d6b8', [0, 0, -1]); m.quad([-5 * k, 2.4 * k, -11 * k], [5 * k, 2.4 * k, -11 * k], [5 * k, 2.4 * k, 9 * k], [-5 * k, 2.4 * k, 9 * k], '#b48f66', [0, 1, 0]);
      if (small) m.box(-2.6, 1.4, -2, 5.2, .5, 1.4, '#8f6f4e');
      else if (kind === 'sailboat') {
        m.box(-2.4, 2.4, -5, 4.8, 2.4, 8, '#e9ddc0'); m.cylinder(0, 2.4, 1, .5, .3, 36, '#a68b69', 5, false); m.line([0, 6.4, 1], [0, 6.4, -13], .6, '#a68b69');
        const cloth = (a, b, c, color) => { for (let i = 0; i < 5; i++) { const t = i / 5, u = (i + 1) / 5, p = (q, v) => [Math.sin(q * Math.PI) * 2.2 * v, a[1] + (b[1] - a[1]) * q, a[2] + (b[2] - a[2]) * q + (c[2] - a[2]) * v * (1 - q)]; m.quad(p(t, 0), p(t, 1), p(u, 1), p(u, 0), color, [.94, .1, .3]); } };
        cloth([0, 7, .6], [0, 37, .6], [0, 7, -12.5], '#fbf0d6'); cloth([0, 5, 2], [0, 31, 1.6], [0, 5, 15], '#d98f6e');
      } else { m.box(-3, 2.4, -6, 6, 4.6, 9, '#eadfc6'); m.surface(MAT.glass); m.box(-3.1, 4.4, -5, 6.2, 1.8, 8.1, glass); m.surface(MAT.matte); m.box(-3.6, 7, -7, 7.2, .7, 11, '#c96f50'); }
      if (!small) { m.lamp(-5, 4, 0, .8, .8, 1.6, '#ed6048'); m.lamp(4.2, 4, 0, .8, .8, 1.6, '#9fe8a9'); }
    } else if (kind === 'ferry') {
      m.surface(MAT.metal); m.box(-8, -1, -34, 16, 7, 62, '#3f6a75'); m.quad([-8, -1, 28], [8, -1, 28], [0, 6, 44], [0, 6, 44], '#3f6a75'); m.quad([-8, 6, 28], [8, 6, 28], [0, 6, 44], [0, 6, 44], '#c9bda0', [0, 1, 0]); m.quad([8, -1, 28], [8, 6, 28], [0, 6, 44], [0, 6, 44], '#3f6a75', [.8, 0, .6]); m.quad([-8, -1, 28], [-8, 6, 28], [0, 6, 44], [0, 6, 44], '#3f6a75', [-.8, 0, .6]);
      m.box(-7, 6, -28, 14, 5, 46, '#f0e6cd'); m.box(-6, 11, -24, 12, 4.6, 34, '#f0e6cd'); m.box(-5, 15.6, -2, 10, 4, 9, '#f0e6cd'); m.cylinder(0, 15.6, -14, 3, 2.6, 8, '#c4573f', 9); m.cylinder(0, 20.6, -14, 2.9, 2.75, 1.4, '#f0e6cd', 9, false);
      for (let z = -26; z < 16; z += 3.4) for (const s of [-7.15, 7]) m.lamp(s, 7.6, z, .15, 1.6, 1.8, '#ffdc9b'); for (let z = -22; z < 8; z += 3.4) for (const s of [-6.15, 6]) m.lamp(s, 12.4, z, .15, 1.5, 1.8, '#ffdc9b');
    } else if (kind === 'walker') {
      const shirt = ['#ba6f57', '#5d8b93', '#d6ae58', '#7d9468', '#a77c92', '#e0d6bd'][tone % 6], skin = ['#dfb58d', '#a97a57', '#e8c8a4', '#7d5a42'][tone % 4];
      m.box(-.95, 2, -.6, 1.9, 2.4, 1.2, shirt); m.blob(0, 5.3, 0, .8, .95, .85, skin, 6, 4); m.blob(0, 5.75, -.15, .85, .7, .9, ['#4b3a30', '#2f2a28', '#a5713f'][tone % 3], 6, 4); m.box(-.8, 0, -.45, .65, 2, .9, '#46555c'); m.box(.15, 0, -.45, .65, 2, .9, '#46555c'); m.box(-1.4, 2.3, -.35, .45, 1.9, .7, shirt); m.box(.95, 2.3, -.35, .45, 1.9, .7, shirt);
    } else if (kind === 'balloon') {
      // Twelve gores in two colours, open at the mouth, a basket on ropes and the burner's glow inside. Origin: the basket.
      const [one, two] = [['#d9523c', '#f3e3bd'], ['#e6a93a', '#3f7f86'], ['#4c78a8', '#f0e6cd'], ['#6f9c5a', '#f2cf63'], ['#8d5a8c', '#f0c9a0']][tone % 5], ring = [[0, 9, 2.2], [1, 13, 5.6], [2, 19, 9.6], [3, 26, 11.6], [4, 32, 11], [5, 37, 8], [6, 40, 4], [7, 41, .1]];
      const at = (j, i) => { const a = i * Math.PI / 6, [, y, r] = ring[j]; return [Math.cos(a) * r, y, Math.sin(a) * r]; }, n = (j, i) => { const a = i * Math.PI / 6, p = ring[Math.max(0, j - 1)], q = ring[Math.min(7, j + 1)]; return norm([Math.cos(a) * (q[1] - p[1]), p[2] - q[2], Math.sin(a) * (q[1] - p[1])]); };
      for (let i = 0; i < 12; i++) for (let j = 0; j < 7; j++) m.quad(at(j, i), at(j + 1, i), at(j + 1, i + 1), at(j, i + 1), j === 3 ? two : (i >> 1) % 2 ? one : two, [n(j, i), n(j + 1, i), n(j + 1, i + 1), n(j, i + 1)]);
      m.box(-1.9, 0, -1.9, 3.8, 3, 3.8, '#8d6540', 63); m.box(-2.1, 2.8, -2.1, 4.2, .5, 4.2, '#5e432c', 63); for (const x of [-1.8, 1.8]) for (const z of [-1.8, 1.8]) m.line([x, 3, z], [x * 1.1, 9.4, z * 1.1], .16, '#5e432c'); m.blob(-.6, 4, .2, .7, 1.3, .7, '#46555c', 6, 4); m.surface(MAT.glow); m.blob(0, 7.4, 0, .8, 1.7, .8, '#ffc45e', 6, 4); m.surface(MAT.matte);
    } else if (kind === 'plane') {
      // A small high-wing plane; behind it, on a long line, a banner that can be read from either side.
      m.surface(MAT.metal); m.blob(0, 0, 0, 1.5, 1.7, 6.4, '#d9523c', 10, 7); m.surface(MAT.glass); m.blob(0, 1, 1.6, 1.25, 1.2, 2, glass, 8, 5); m.surface(MAT.metal); m.box(-11, 1.9, .2, 22, .45, 3.4, '#f1e7cf', 63); for (const s of [-1, 1]) m.line([s * 1.1, -.6, 1.6], [s * 6, 1.9, 1.6], .3, '#59605e');
      m.box(-3.6, .5, -6.4, 7.2, .3, 1.9, '#f1e7cf', 63); m.box(-.18, .4, -6.6, .36, 3.4, 2, '#d9523c', 63); m.cylinder(0, -.1, 6.2, .5, .1, .8, '#39474a', 6); for (const s of [-1.5, 1.5]) m.box(s - .25, -2.9, 1.4, .5, 1.4, 1.4, dark, 63); m.surface(MAT.beacon, 0); m.box(-11.3, 1.9, 1, .5, .5, .5, '#ff5a43', 63, 1);
      const text = ['BANANEN SIND GESUND', 'HEUTE GORILLAS LIVE', 'VORSICHT BANANE'][tone % 3], H = 5.4, long = lettering(text, H).width, start = -17, wave = z => Math.sin(z * .11) * 1.3; m.surface(MAT.matte); m.line([0, 0, -6.4], [wave(start), 0, start], .14, '#4a5354');
      for (let k = 0, n = 16, step = (long + 5) / n; k < n; k++) { const z0 = start - k * step, z1 = z0 - step; for (const s of [-1, 1]) m.quad([wave(z0) + s * .06, -4, z0], [wave(z1) + s * .06, -4, z1], [wave(z1) + s * .06, 4.2, z1], [wave(z0) + s * .06, 4.2, z0], '#fbf3dc', [s, 0, 0]); }
      m.surface(MAT.matte); for (const s of [-1, 1]) for (const [x0, y0, x1, y1] of lettering(text, H).strokes) { const place = (x, y) => { const z = s > 0 ? start - 2.5 - long + (long - x) : start - 2.5 - long + x; return [wave(z) + s * .3, y - 2.6, z]; }, l = Math.hypot(x1 - x0, y1 - y0) || 1, ex = (x1 - x0) / l * .42, ey = (y1 - y0) / l * .42; m.quad(place(x0 - ex + ey, y0 - ey - ex), place(x1 + ex + ey, y1 + ey - ex), place(x1 + ex - ey, y1 + ey + ex), place(x0 - ex - ey, y0 - ey + ex), '#b3402c', [s, 0, 0]); }
    } else if (kind === 'airship' || kind === 'skyship') {
      // Nose points along +z; the envelope is as large as its hit sphere allows.
      const colors = kind === 'skyship' ? ['#c3d0d2', '#3f6a75'] : ['#e6d9b7', '#c9674c'];
      const at = (i, j) => { const u = i * Math.PI / 8, v = j * Math.PI / 12, s = Math.sin(v) ** .85; return [Math.cos(u) * s * 12.4, Math.sin(u) * s * 12.4, Math.cos(v) * 33 - 2]; }, n = (i, j) => { const u = i * Math.PI / 8, v = j * Math.PI / 12; return norm([Math.cos(u) * Math.sin(v), Math.sin(u) * Math.sin(v), Math.cos(v) * .42]); };
      for (let j = 0; j < 12; j++) for (let i = 0; i < 16; i++) m.quad(at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j + 1), j === 3 || j === 8 ? colors[1] : i % 2 ? colors[0] : kind === 'skyship' ? '#b4c3c6' : '#dccda8', [n(i, j), n(i + 1, j), n(i + 1, j + 1), n(i, j + 1)]);
      for (const [x, y] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) for (const z of [-24]) m.quad([x * 4, y * 4, z + 6], [x * 14, y * 14, z - 3], [x * 14, y * 14, z - 11], [x * 4, y * 4, z - 10], colors[1], x ? [0, 1, 0] : [1, 0, 0]);
      m.box(-2.6, -17, -7, 5.2, 4.6, 15, '#8a6f55'); m.lamp(-2.75, -15.4, -5, 5.5, 1.7, 11, '#ffdc9b'); for (const x of [-7, 5.6]) { m.surface(MAT.metal); m.box(x, -14, -10, 1.4, 1.4, 6, '#55666a'); } m.surface(MAT.neon); for (const s of [-1, 1]) for (let k = 0; k < 6; k++) { const a = .3 + k * .5, z = 5 - Math.cos(a) * 7, y = -1.2 - Math.sin(a) * 4 + 3; m.box(s > 0 ? 12.2 : -12.8, y, z, .6, 1.9, 2, '#ffd95f', 63, 1); }
    }
    return m;
  }
  function gorillaShape(destination, g, player, time, celebrate, reduced, throwAge) { destination.surface(MAT.actor); window.GorillaModel3D.append(destination, g, player, time, celebrate, reduced, throwAge); destination.surface(MAT.matte); }
  // Rim, spokes and twelve gondolas that always hang upright.
  function bigWheel(m, x, y, z, turn) {
    const p = (i, r, e) => { const a = turn + i * Math.PI / 6; return [x + Math.cos(a) * r, y + Math.sin(a) * r, z + e]; };
    m.surface(MAT.metal); m.line([x, y, z - 5], [x, y, z + 5], 2.4, '#c9a45c');
    for (let i = 0; i < 12; i++) { const c = ['#c4523e', '#e0b04f', '#4f8a8c', '#efe4c9'][i % 4]; m.surface(MAT.metal); for (const e of [-2.6, 2.6]) { m.line(p(i, 21, e), p(i + 1, 21, e), .9, '#efe9da'); m.line(p(i, 0, e), p(i, 21, e), .4, '#dcd5c2'); } m.surface(MAT.matte); const g = p(i, 21, 0); m.box(g[0] - 1.9, g[1] - 5, g[2] - 1.9, 3.8, 2.2, 3.8, c, 63); m.box(g[0] - 2.1, g[1] - 1.4, g[2] - 2.1, 4.2, .7, 4.2, c, 63); m.surface(MAT.lamp); m.box(g[0] - .4, g[1] - .7, g[2] - 3, .8, .8, 6, '#ffdf9c', 63); }
    m.surface(MAT.matte);
  }
  // Fixed gameplay objects. Bases stand at p.y; colours announce what a hit will do.
  function propModel(m, p, time = 0) {
    const { x, y, z, r, h } = p; m.surface(MAT.matte); m.ao = 1;
    if (p.type === 'watertank') {
      for (let i = 0; i < 4; i++) { const a = i * Math.PI / 2 + .78; m.line([x + Math.cos(a) * r * .9, y, z + Math.sin(a) * r * .9], [x + Math.cos(a) * r * .75, y + h * .34, z + Math.sin(a) * r * .75], .8, '#6d5a47'); }
      m.cylinder(x, y + h * .32, z, r * 1.05, r * 1.05, .7, '#6d5a47', 12); for (let k = 0; k < 3; k++) { m.cylinder(x, y + h * (.36 + k * .155), z, r, r, h * .155, k % 2 ? '#b98f62' : '#c79c6c', 14, false); m.surface(MAT.metal); m.cylinder(x, y + h * (.36 + k * .155), z, r * 1.03, r * 1.03, .5, '#56696c', 14, false); m.surface(MAT.matte); }
      m.surface(MAT.metal); m.cylinder(x, y + h * .82, z, r * 1.15, .3, h * .2, '#4d8791', 14); m.cylinder(x, y + h * .52, z, r * 1.02, r * 1.02, 2, '#6fb4c4', 14, false); m.surface(MAT.matte);
    } else if (p.type === 'gastank') {
      const low = y + 1.4; m.surface(MAT.metal); m.cylinder(x, y, z, r * .8, r * .8, 1.6, '#4d5a5c', 12); m.cylinder(x, low, z, r, r, h - 1.4 - r * .5, '#ece2c8', 16, false); m.blob(x, y + h - r * .5, z, r, r * .55, r, '#ece2c8', 16, 8); m.cylinder(x, low + (h - r) * .30, z, r * 1.02, r * 1.02, h * .26, '#d2452f', 16, false);
      for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4, s = [Math.cos(a), Math.sin(a)], t = [-s[1], s[0]], q = (u, v) => [x + s[0] * r * 1.045 + t[0] * u, v, z + s[1] * r * 1.045 + t[1] * u], Y = low + (h - r) * .30 + .5; if (i % 2 === 0) m.quad(q(-1.1, Y), q(1.1, Y), q(.3, Y + h * .2), q(-.3, Y + h * .2), '#ffd452', [s[0], 0, s[1]]); }
      m.cylinder(x, y + h - .4, z, .8, .8, 1.4, '#d2452f', 8); m.surface(MAT.matte);
    }
  }
  function crateModel() {
    const m = new Mesh(256); m.box(-4.4, -4, -4.4, 8.8, 8, 8.8, '#c08f55', 63); for (const s of [-1, 1]) for (const a of [0, 1]) { const o = s * 4.5; for (const [u, v, w, h] of [[-4.6, -4.2, 9.2, 1.3], [-4.6, 2.9, 9.2, 1.3], [-4.6, -4.2, 1.3, 8.4], [3.3, -4.2, 1.3, 8.4]]) a ? m.box(o - .25, v, u, .5, h, w, '#8a6038', 63) : m.box(u, v, o - .25, w, h, .5, '#8a6038', 63); }
    m.surface(MAT.banana); for (const s of [-1, 1]) for (let i = 0; i < 6; i++) { const a = .35 + i * .48, u = -Math.cos(a) * 2.5, v = .9 - Math.sin(a) * 2.2; m.box(u - .7, v - .5, s > 0 ? 4.5 : -4.9, 1.4, 1.2, .4, '#ffdf6b', 63, 1); m.box(s > 0 ? 4.5 : -4.9, v - .5, u - .7, .4, 1.2, 1.4, '#ffdf6b', 63, 1); }
    return m;
  }
  // Slewing tower crane; falls stiffly over when destroyed.
  function craneModel(m, p, angle, fall = 0, load = 0) {
    const start = m.count, h = p.h, jib = p.jib, yellow = '#dda63c', c = Math.cos(angle), s = Math.sin(angle), at = (d, y, w = 0) => [c * d - s * w, y, s * d + c * w]; m.surface(MAT.metal);
    m.box(-5, 0, -5, 10, 2.4, 10, '#a9a595'); const w = 2.3;
    for (const a of [-w, w]) for (const b of [-w, w]) m.box(a - .35, 2, b - .35, .7, h - 5, .7, yellow, 15, 1);
    for (let y = 2, i = 0; y < h - 8; y += 6, i++) { const a = i % 2 ? w : -w; m.line([a, y, w], [-a, y + 6, w], .4, yellow); m.line([a, y, -w], [-a, y + 6, -w], .4, yellow); m.line([w, y, a], [w, y + 6, -a], .4, yellow); m.line([-w, y, a], [-w, y + 6, -a], .4, yellow); }
    const Y = h - 2.4; m.box(-3, h - 5, -3, 6, 2.6, 6, '#4d5a5c');
    for (const side of [-1.5, 1.5]) m.line(at(-jib * .3, Y, side), at(jib, Y, side), .7, yellow); m.line(at(-2, Y + 4, 0), at(jib, Y + 2.2, 0), .7, yellow);
    for (let d = 0, i = 0; d < jib - 5; d += 6, i++) { m.line(at(d, Y, i % 2 ? 1.5 : -1.5), at(d + 6, Y + 3.6, 0), .35, yellow); m.line(at(d + 6, Y + 3.6, 0), at(d + 6, Y, i % 2 ? -1.5 : 1.5), .35, yellow); }
    m.line([0, h, 0], [0, h + 15, 0], 1.1, yellow); m.line([0, h + 15, 0], at(jib * .72, Y + 3, 0), .35, '#4d5a5c'); m.line([0, h + 15, 0], at(-jib * .28, Y + 1, 0), .35, '#4d5a5c');
    const weight = at(-jib * .26, Y - 2.4); m.chunk(weight[0], weight[1], weight[2], 7, 5, 4.4, -angle, 0, '#a9a595'); const cab = at(4, Y - 2, 3.2); m.surface(MAT.glass); m.chunk(cab[0], cab[1], cab[2], 4, 4, 3.4, -angle, 0, '#6e9aa2');
    if (!fall) { const d = jib * (.52 + .18 * Math.sin(load * .3)), drop = h * .35, a = at(d, Y), b = at(d, Y - drop); m.surface(MAT.metal); m.line(a, b, .35, '#4d5a5c'); m.chunk(b[0], b[1] - 2, b[2], 9, 2.4, 3, -angle, 0, '#a4664c'); }
    m.surface(MAT.beacon, 20); m.blob(0, h + 15.6, 0, .9, .9, .9, '#ff5a43', 6, 4); const tip = at(jib, Y + 1.4); m.blob(tip[0], tip[1], tip[2], .9, .9, .9, '#ff5a43', 6, 4); m.surface(MAT.matte);
    // Rotate about the foot, away from the counterweight, then move into place.
    const co = Math.cos(fall), si = Math.sin(fall);
    for (let i = start; i < m.count; i++) { const f = i * 7, F = m.f32, X = F[f], y = F[f + 1], Z = F[f + 2], d = X * c + Z * s, k = d * co + y * si - d; F[f] = X + c * k + p.x; F[f + 1] = Math.max(1.2, y * co - d * si) + p.y; F[f + 2] = Z + s * k + p.z; }
  }
  /* Traffic that meets a buried street: whoever reaches a barrier turns round, and the rest of the lane with them.
     Cars that stood where the house came down stay under it. */
  // A storey is eight units high, so a grown person reaches a little over half way up.
  /* Lettering and plates of the instruments: the same face as the page around the picture. */
  const FACE = 'Figtree,"Segoe UI",system-ui,sans-serif';
  const plate = (c, { left, top, width, height }, color, r = 7) => { c.fillStyle = color; if (typeof c.roundRect !== 'function') { c.fillRect(left, top, width, height); return; } c.beginPath(); c.roundRect(left, top, width, height, Math.min(r, height / 2)); c.fill(); };
  const PERSON = .8, WONDERS = window.GorillaWonders3D.create({ Mesh, MAT, shade });
  const NO_DARK = new Array(16).fill(9e5);
  class StreetLife extends AmbientLife {
    constructor(game) {
      super(game); this.game = game; const plan = typeof game.plan === 'object' && game.plan || {}, shut = [...(plan.superblocks || []).map(b => [b.x - 4, b.z - 4, b.x + b.width + 4, b.z + b.depth + 4]), ...(plan.deadEnds || []).map(e => { const far = e.z2 + Math.sign(e.z2 - e.z1) * 42; return [e.x2 - e.width / 2, Math.min(e.z2, far), e.x2 + e.width / 2, Math.max(e.z2, far)]; })];
      const cut = a => a.route?.some((p, i) => { const q = a.route[(i + 1) % a.route.length], n = Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / 6) || 1; if (a.route.length === 2 && i) return false; for (let k = 0; k <= n; k++) { const x = p[0] + (q[0] - p[0]) * k / n, z = p[1] + (q[1] - p[1]) * k / n; if (shut.some(r => x > r[0] && x < r[2] && z > r[1] && z < r[3])) return true; } return false; });
      if (shut.length) { const gone = new Set(this.actors.filter(a => ['car', 'taxi', 'van', 'bus', 'walker'].includes(a.kind) && cut(a))); this.actors = this.actors.filter(a => !gone.has(a)); this.lanes = this.lanes.map(l => l.filter(a => !gone.has(a))).filter(l => l.length); }
      this.circus = plan.circus || null; this.round();
    }
    // Whoever would cross the island of the round place follows its lane instead.
    round() {
      const c = this.circus; if (!c) return; const lane = c.r * .74;
      for (const a of this.actors) { if (!['car', 'taxi', 'van', 'bus', 'firetruck', 'digger', 'tipper', 'walker'].includes(a.kind)) continue; const dx = a.pose[0] - c.x, dz = a.pose[2] - c.z, d = Math.hypot(dx, dz), r = a.kind === 'walker' ? c.r - 3 : lane; if (d >= r || d < .01) continue; const side = Math.sign(Math.sin(a.heading) * dz - Math.cos(a.heading) * dx) || 1; a.pose[0] = c.x + dx / d * r; a.pose[2] = c.z + dz / d * r; a.heading = Math.atan2(dz / d * side, -dx / d * side); }
    }
    /* People leave the houses around a bang, each through a door of their own. They run along the pavement and round the
       corners, slow down to a walk after a while and disappear into another house. Nobody stops on the way. */
    gather(place, count = 26) {
      if (![place?.x, place?.z].every(Number.isFinite) || this.last && this.time - this.last.at < 3 && Math.hypot(this.last.x - place.x, this.last.z - place.z) < 70) return 0;
      const near = this.layout.streets.map(s => { const t = clamp((place.x - s.x1) * s.ux + (place.z - s.z1) * s.uz, 0, s.length); return { s, t, d: Math.hypot(s.x1 + s.ux * t - place.x, s.z1 + s.uz * t - place.z) }; }).filter(q => q.d < 130 && q.s.length > 120).sort((a, b) => a.d - b.d).slice(0, 5); if (!near.length) return 0;
      this.last = { x: place.x, z: place.z, at: this.time }; let left = Math.min(count, 64 - this.actors.filter(a => a.kind === 'crowd').length), added = 0; const doors = [];
      for (let i = 0; i < count * 4 && left > 0; i++) {
        const h = hash(i * 3.7 + place.x), k = hash(i * 5.9 + place.z), { s, t } = near[Math.floor(hash(i * 2.9 + place.x) * near.length)], way = this.wayOut(s, t + (h > .5 ? 1 : -1) * (10 + 120 * k), hash(i * 9.1 + place.z) > .5 ? 1 : -1, place, i + place.x);
        if (!way || doors.some(d => Math.hypot(d[0] - way[0][0], d[1] - way[0][1]) < 9)) continue; doors.push(way[0]); left--; added++;
        const lengths = way.slice(1).map((p, j) => Math.hypot(p[0] - way[j][0], p[1] - way[j][1]));
        this.actors.push({ kind: 'crowd', way, lengths, length: lengths.reduce((a, b) => a + b, 0), start: this.time + .1 + 2.6 * hash(i * 7.3), rush: 15 + 6 * k, stroll: 3.6 + 1.6 * h, tone: Math.floor(h * 600) % 6, phase: k * 6.28, pose: [way[0][0], 3, way[0][1]], heading: 0, panic: 0, inside: true });
      }
      return added;
    }
    // The front of a house beside a street: a point just before the wall, null where there is none.
    door(s, t, side) {
      for (let w = s.road / 2 + 3; w < s.road / 2 + 34; w += 1.5) { const x = s.x1 + s.ux * t - s.uz * w * side, z = s.z1 + s.uz * t + s.ux * w * side; if (this.game.terrainAt(x, 6, z)) return w > s.road / 2 + 3 ? [x + s.uz * 2 * side, z - s.ux * 2 * side] : null; }
      return null;
    }
    // A way from a door at distance t of a street, away from a place, along pavements to another door.
    wayOut(s, t, side, place, seed) {
      const off = q => q.road / 2 + 1.8, at = (q, d, e) => [q.x1 + q.ux * d - q.uz * off(q) * e, q.z1 + q.uz * d + q.ux * off(q) * e], far = p => Math.hypot(p[0] - place.x, p[1] - place.z);
      if (t < 8 || t > s.length - 8) return null; const from = this.door(s, t, side); if (!from) return null;
      let dir = (t - (place.x - s.x1) * s.ux - (place.z - s.z1) * s.uz) < 0 ? -1 : 1, left = 120 + 110 * hash(seed * 1.7); const way = [from, at(s, t, side)];
      for (let leg = 0; leg < 6; leg++) {
        const next = s.junctions.filter(j => (j.at - t) * dir > j.half + 3).sort((a, b) => (a.at - b.at) * dir)[0], o = next?.node.streets.find(q => q !== s), corner = o && next.at - dir * (off(o)), run = o ? Math.abs(corner - t) : Infinity;
        if (run >= left || !o) {
          let end = clamp(t + dir * left, 8, s.length - 8), to = null; for (let k = 0; k < 7 && !to; k++) { const e = clamp(end + dir * k * 7, 8, s.length - 8); to = this.door(s, e, side); if (to) end = e; }
          if (!to || (end - t) * dir < 1) return null; way.push(at(s, end, side), to); break;
        }
        left -= run; const p = at(s, corner, side);
        if (hash(seed * 3.1 + leg * 5.7) > .4) { way.push(p); const u = (p[0] - o.x1) * o.ux + (p[1] - o.z1) * o.uz, w = (p[1] - o.z1) * o.ux - (p[0] - o.x1) * o.uz; side = w < 0 ? -1 : 1; dir = far(at(o, u + 40, side)) > far(at(o, u - 40, side)) ? 1 : -1; s = o; t = u; }
        else t = next.at + dir * off(o);
        if (leg === 5) return null;
      }
      for (let i = 2; i < way.length - 1; i++) { const a = way[i - 1], b = way[i], n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 5); for (let k = 0; k <= n; k++) { const x = a[0] + (b[0] - a[0]) * k / n, z = a[1] + (b[1] - a[1]) * k / n; if (this.game.terrainAt(x, 6, z) || this.within?.(x, z, 2) || this.circus && Math.hypot(x - this.circus.x, z - this.circus.z) < this.circus.r) return null; } }
      return way;
    }
    flee() {
      let gone = false; for (const a of this.actors) if (a.kind === 'crowd') {
        const t = this.time - a.start; if (t < 0) continue; let d = a.stroll * t + a.rush * 4.5 * (1 - Math.exp(-t / 4.5)); a.running = t < 5.5; a.panic = Math.exp(-t / 6);
        if (d >= a.length) { a.inside = a.home = true; gone = true; continue; } let i = 0; while (i < a.lengths.length - 1 && d > a.lengths[i]) d -= a.lengths[i++];
        const p = a.way[i], q = a.way[i + 1], k = a.lengths[i] ? d / a.lengths[i] : 1; a.pose[0] = p[0] + (q[0] - p[0]) * k; a.pose[2] = p[1] + (q[1] - p[1]) * k; const goal = Math.atan2(q[0] - p[0], q[1] - p[1]);
        a.heading = a.inside ? goal : a.heading + Math.atan2(Math.sin(goal - a.heading), Math.cos(goal - a.heading)) * .25; a.inside = Boolean(this.within?.(a.pose[0], a.pose[2], 2));
      }
      if (gone) this.actors = this.actors.filter(a => !a.home);
    }
    /* A digger and a tipper lorry follow as soon as a street is buried. They go up to the rubble itself; the renderer
       takes a piece away for every load. */
    crew(area) {
      const engine = this.truck, x = (area.x0 + area.x1) / 2, z = (area.z0 + area.z1) / 2, { left, right, back, front } = this.layout.bounds; this.gang ??= [];
      ['digger', 'tipper'].forEach((kind, i) => {
        let k = this.gang[i]; if (!k) { k = this.gang[i] = { kind, pose: [x < (left + right) / 2 ? left + 16.5 : right - 16.5, 1.5, z < (back + front) / 2 ? front - 24 : back + 24], heading: 0, panic: 0, phase: i }; this.actors.push(k); }
        this.truck = k; super.dispatch({ x, y: 0, z }); this.trim(i ? 27 : 8); k.goal = [x, 0, z]; k.since = null; k.travel = -26 * i; k.lane = 6.5;
      });
      this.truck = engine;
    }
    // Seconds the digger has been at work, 0 while it is still on its way.
    get digging() { const d = this.gang?.[0]; return d?.arrived && d.since != null ? this.time - d.since : 0; }
    // Two patrol cars come from the other ends of the city and stop short of the fire engine.
    patrol(place) {
      const { left, right, back, front } = this.layout.bounds, engine = this.truck; this.squad ??= [];
      for (let i = 0; i < 2; i++) {
        let car = this.squad[i]; if (!car) { const x = (place.x < (left + right) / 2) === (i === 0) ? right - 16.5 : left + 16.5; car = this.squad[i] = { kind: 'police', pose: [x, 1.5, i ? front - 24 : back + 24], heading: 0, panic: 0, phase: i * 2 }; this.actors.push(car); }
        this.truck = car; super.dispatch(place); car.lane = i ? 5 : -4.5; this.trim(); const path = car.path; let cut = 24 + i * 17;
        while (path && path.length > 1 && cut > 0) { const a = path.at(-2), b = path.at(-1), l = Math.hypot(b[0] - a[0], b[1] - a[1]); if (l > cut) { path[path.length - 1] = [b[0] + (a[0] - b[0]) * cut / l, b[1] + (a[1] - b[1]) * cut / l]; cut = 0; } else { path.pop(); cut -= l; } }
        if (path?.length === 1) path.push([...path[0]]);
      }
      this.truck = engine;
    }
    close(closures) {
      this.closures = closures; const areas = closures?.areas || []; this.shut = []; this.within = undefined;
      for (const a of this.actors) a.buried = false; if (!areas.length) return;
      const within = (x, z, e) => areas.some(a => x > a.x0 - e && x < a.x1 + e && z > a.z0 - e && z < a.z1 + e); this.within = within;
      const lanes = [...this.lanes, ...this.actors.filter(a => a.kind === 'walker').map(a => [a])];
      for (const lane of lanes) {
        const route = lane[0]?.route; if (!route || ['launch', 'boat', 'sailboat', 'ferry'].includes(lane[0].kind)) continue; let hit = false;
        for (let i = 0; i < (route.length === 2 ? 1 : route.length) && !hit; i++) { const p = route[i], q = route[(i + 1) % route.length], n = Math.max(1, Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / 8)); for (let k = 0; k <= n && !hit; k++) hit = within(p[0] + (q[0] - p[0]) * k / n, p[1] + (q[1] - p[1]) * k / n, 6); }
        if (!hit) continue; this.shut.push({ lane, turned: -9, held: false }); for (const a of lane) a.buried = within(a.pose[0], a.pose[2], a.kind === 'walker' ? 0 : 9);
      }
      this.trim(); this.crew(areas.at(-1));
    }
    // The fire engine stops at the barrier too.
    trim(gap = 30) {
      const k = this.truck; if (!k?.path || !this.within || k.arrived) return; const out = [k.path[0]];
      for (let i = 1; i < k.path.length; i++) { const p = k.path[i - 1], q = k.path[i], l = Math.hypot(q[0] - p[0], q[1] - p[1]), n = Math.max(1, Math.ceil(l / 4)); for (let j = 1; j <= n; j++) { const x = p[0] + (q[0] - p[0]) * j / n, z = p[1] + (q[1] - p[1]) * j / n; if (this.within(x, z, gap) && !this.within(p[0], p[1], gap)) { out.push([p[0] + (q[0] - p[0]) * (j - 1) / n, p[1] + (q[1] - p[1]) * (j - 1) / n]); k.path = out; return; } } out.push(q); }
    }
    dispatch(place) {
      // What has been put out stays out, unless it bangs there again.
      const old = this.truck, done = old?.wet != null && old.goal ? { x: old.goal[0], z: old.goal[2], long: this.time - old.wet } : null, k = super.dispatch(place);
      if (k) this.quenched = [...this.quenched || [], ...done ? [done] : []].filter(q => Math.hypot(q.x - place.x, q.z - place.z) >= 45).slice(-12);
      if (k) { k.lane = -4.5; k.wet = undefined; } this.trim(); if (k) this.patrol(place); return k;
    }
    // Is the way ahead of this one blocked?
    blocked(a, reach) { const probe = { ...a, pose: [0, 0, 0], travel: a.travel + (a.backwards ? -reach : reach) }; this.place(probe); return this.within(probe.pose[0], probe.pose[2], a.kind === 'walker' ? 2 : 17); }
    update(clock, frozen) {
      const before = this.time, actors = super.update(clock, frozen), step = this.time - before; if (this.circus) this.round(); if (!step) return this.actors;
      for (const car of this.squad || []) if (car.path && !car.arrived) this.drive(car, step * .92); this.flee();
      for (const k of this.gang || []) if (k.path && !k.arrived) { this.drive(k, step * .75); if (k.arrived) k.since = this.time; }
      for (const s of this.shut || []) {
        const free = s.lane.filter(a => !a.buried); if (!s.held && this.time - s.turned > .8 && free.some(a => !this.within(a.pose[0], a.pose[2], 17) && this.blocked(a, 9))) {
          // Blocked at both ends within moments: there is no way out, so everybody waits.
          if (this.time - s.turned < 3 && s.lane[0].kind !== 'walker') s.held = true;
          else { s.turned = this.time; for (const a of s.lane) { a.backwards = !a.backwards; a.pace = 0; a.swing = Math.PI * (a.phase % 2 > 1 ? 1 : -1); a.heading += Math.PI; } }
        }
        for (const a of s.lane) { if (s.held) { a.pace = 0; a.braking = true; } if (a.swing) { a.swing *= Math.exp(-step * 2.6); if (Math.abs(a.swing) < .02) a.swing = 0; else if (a.pace > .25) a.pace = .25; a.heading += a.swing; } }
      }
      return this.actors;
    }
  }
  const css = c => `rgb(${c.map(v => Math.round(clamp(v, 0, 1) * 255)).join(',')})`;
  const angleDelta = (a, b) => Math.atan2(Math.sin(b - a), Math.cos(b - a));
  class City3D {
    constructor(canvas, hud) {
      this.canvas = canvas; this.hud = hud; this.ctx = hud.getContext('2d');
      const gl = this.gl = canvas.getContext('webgl', { antialias: true, alpha: false, powerPreference: 'high-performance' });
      if (!gl) throw new Error('WebGL ist in diesem Browser nicht verfügbar. Bitte aktiviere Hardwarebeschleunigung oder wähle 2D.');
      this.highPrecision = gl.getShaderPrecisionFormat(gl.FRAGMENT_SHADER, gl.HIGH_FLOAT).precision > 0;
      gl.getExtension('OES_standard_derivatives');
      this.towers = []; this.panels = []; this.debrisRuns = []; this.slots = [];
      this.programs = {}; this.globals = { uUp: [0, 1, 0], uFade: 1, uOutline: 0, uTintOnly: [0, 0, 0, 0] }; this.stamp = 0;
      this.initShadows();
      this.sky = new window.GorillaSky3D.Sky(gl, (...a) => this.compile(...a));
      this.effects = new window.GorillaEffects3D.Effects(gl, (...a) => this.compile(...a));
      this.lens2 = new window.GorillaEffects3D.Lens(gl, (...a) => this.compile(...a));
      this.initHeights();
      this.buffers = Object.fromEntries(['ground', 'buildings', 'props', 'cranes', 'dynamic', 'actors', 'ambient', 'before', 'propsBefore', 'falling', 'debris'].map(n => [n, { id: gl.createBuffer(), count: 0 }]));
      this.dynamicMesh = new Mesh(4096); this.actorMesh = new Mesh(32768); this.scratch = new Mesh(8192);
      gl.enable(gl.DEPTH_TEST); gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      this.camera = new CameraRig(); this.clock = 0; this.cachedGame = null; this.revision = -1; this.lost = false; this.resolution = 1;
      this.replayPanel = document.createElement('section');
      this.replayPanel.className = 'replay-panel'; this.replayPanel.hidden = true;
      this.replayPanel.setAttribute('aria-label', 'Einschlag-Replay in Zeitlupe');
      this.replayPanel.innerHTML = '<div class="replay-heading"><span>↶ EINSCHLAG · REPLAY</span><button type="button" aria-label="Replay schließen" title="Replay überspringen">×</button></div><div class="replay-progress"><span></span></div>';
      canvas.parentElement.append(this.replayPanel);
      // Where map and height profile share one place, two tabs choose between them.
      this.tab = 'profile'; this.tabs = document.createElement('div'); this.tabs.className = 'hud-tabs'; this.tabs.hidden = true; Object.assign(this.tabs.style, { position: 'absolute', zIndex: 2, display: 'none', gap: '1px', background: '#10222c', borderRadius: '10px', overflow: 'hidden' });
      this.tabButtons = [['map', 'Plan'], ['profile', 'Profil']].map(([id, label]) => {
        const button = document.createElement('button'); button.type = 'button'; button.textContent = label; button.title = id === 'map' ? 'Stadtplan von oben' : 'Schnitt durch die Stadt entlang der Wurflinie';
        Object.assign(button.style, { flex: '1', height: '100%', border: '0', padding: '0', font: `600 13px ${FACE}` }); button.addEventListener('click', () => this.chooseTab(id)); this.tabs.append(button); return { id, button };
      });
      // On phones the ribbon itself is the button that opens the large profile.
      const grip = this.grip = document.createElement('button'); grip.type = 'button'; grip.className = 'hud-grip'; grip.hidden = true; grip.setAttribute?.('aria-label', 'Höhenprofil vergrößern oder verkleinern'); Object.assign(grip.style, { position: 'absolute', zIndex: 2, display: 'none', border: '0', padding: '0', margin: '0', background: 'transparent', cursor: 'pointer' }); grip.addEventListener('click', () => this.toggleProfile()); canvas.parentElement.append(grip); this.profileOpen = false;
      canvas.parentElement.append(this.tabs); this.panels = [];
      // Panels: 'auto' folds them away while something happens; peek = the player's own choice, fold 1 = open.
      this.panelMode = 'auto'; this.peek = null; this.hold = null; this.fold = null;
      this.replayPanel.querySelector('button').addEventListener('click', () => this.closeReplay());
      canvas.addEventListener('webglcontextlost', event => { event.preventDefault(); this.lost = true; const status = document.getElementById('view-status'); if (status) status.textContent = '3D-Grafik unterbrochen. Bitte neu laden oder über Neues Match zu 2D wechseln.'; });
      this.bindCameraControls();
    }
    // Programs are built per surface family and only for the light and weather that need them.
    program(family) {
      const night = (this.light?.artificial || 0) > .001, wet = family === 'surface' && this.light?.weather.wet > 0, snow = this.light?.weather.snow > 0, pool = family === 'pool', key = family === 'plain' || pool ? family : family + (night ? '+night' : '') + (wet ? '+wet' : '') + (snow ? '+snow' : '');
      if (this.programs[key]) return this.programs[key];
      const attributes = ['aPosition', 'aNormal', 'aColor', 'aUV', 'aExtra'], head = `${families[family] ? `#define ${families[family]}\n` : ''}${night ? '#define NIGHT\n' : ''}${wet ? '#define WET\n' : ''}${snow ? '#define SNOW\n' : ''}${pool ? '#define POOL\n' : ''}`, sky = window.GorillaSky3D.skyFunction;
      const extension = '#ifdef GL_OES_standard_derivatives\n#extension GL_OES_standard_derivatives : enable\n#endif\n';
      const p = this.programs[key] = families[family] ? this.compile(head + cityVertex(sky), extension + head + cityFragment(sky), attributes) : this.compile(plainVertex, head + plainFragment, attributes);
      this.gl.useProgram(p.program); for (const [name, unit] of Object.entries(SAMPLERS)) if (p.uniforms[name] !== undefined) this.gl.uniform1i(p.uniforms[name], unit);
      return p;
    }
    set(values) { Object.assign(this.globals, values); this.stamp++; }
    use(family) {
      const gl = this.gl, p = this.program(family); gl.useProgram(p.program); if (p.stamp === this.stamp) return p; p.stamp = this.stamp;
      for (const name in p.uniforms) { const v = this.globals[name], at = p.uniforms[name]; if (v === undefined) continue; if (typeof v === 'number') gl.uniform1f(at, v); else if (v.length === 16) gl.uniformMatrix4fv(at, false, v); else gl[`uniform${v.length}fv`](at, v); }
      return p;
    }
    // Night, rain and noon programs are prepared one by one while nothing moves, so dusk never stutters.
    warm() {
      const real = this.light, list = this.pendingPrograms ??= [0, 1].flatMap(artificial => [0, 1].flatMap(wet => Object.keys(families).map(family => ({ family, light: { artificial, weather: { wet, snow: this.light.weather.snow } } })))), next = list.pop(); if (!next) return;
      this.light = next.light; this.program(next.family); this.light = real;
    }
    compile(vertex, fragment, attributes) {
      const gl = this.gl, program = gl.createProgram();
      for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
        const s = gl.createShader(type); gl.shaderSource(s, (this.highPrecision ? source : source.replace('precision highp float', 'precision mediump float')).trim()); gl.compileShader(s);
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
        gl.attachShader(program, s); gl.deleteShader(s);
      }
      attributes.forEach((name, i) => gl.bindAttribLocation(program, i, name)); gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
      const uniforms = {};
      for (let i = 0; i < gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS); i++) { const { name } = gl.getActiveUniform(program, i); uniforms[name] = gl.getUniformLocation(program, name); }
      return { program, uniforms };
    }
    bindCameraControls() {
      const canvas = this.canvas; this.fingers = new Map();
      canvas.addEventListener('contextmenu', e => e.preventDefault());
      canvas.addEventListener('pointerdown', e => {
        const home = this.homePointer, seat = home && canvas.getBoundingClientRect(); if (home && this.cachedGame && overlap(home, rect(e.clientX - seat.left - 6, e.clientY - seat.top - 6, 12, 12)) > 0) { this.playerCamera(this.cachedGame); return; }
        if (![0, 2].includes(e.button)) return;
        e.preventDefault(); canvas.focus({ preventScroll: true });
        // A second finger: from now on the two pinch and push instead of turning.
        if (e.pointerType === 'touch') { this.fingers.set(e.pointerId, { x: e.clientX, y: e.clientY }); if (this.fingers.size > 1) { this.drag = null; return; } }
        this.drag = { x: e.clientX, y: e.clientY, id: e.pointerId, pan: e.button === 2 || e.shiftKey };
        canvas.setPointerCapture(e.pointerId);
      });
      canvas.addEventListener('pointermove', e => {
        const finger = this.fingers.get(e.pointerId);
        if (finger && this.fingers.size === 2) {
          const other = [...this.fingers].find(([id]) => id !== e.pointerId)[1], was = Math.hypot(finger.x - other.x, finger.y - other.y), now = Math.hypot(e.clientX - other.x, e.clientY - other.y), box = canvas.getBoundingClientRect(), scale = 2 * this.camera.pose.distance * Math.tan(Math.PI / 8) / Math.max(1, box.height);
          this.camera.pan(-(e.clientX - finger.x) / 2 * scale, (e.clientY - finger.y) / 2 * scale / Math.max(.3, Math.sin(this.camera.pose.pitch)));
          if (was > 20 && now > 20) this.zoom(was / now, (e.clientX + other.x) / 2 - box.left, (e.clientY + other.y) / 2 - box.top); finger.x = e.clientX; finger.y = e.clientY; return;
        }
        if (finger) { finger.x = e.clientX; finger.y = e.clientY; }
        if (!this.drag || this.drag.id !== e.pointerId) return;
        const dx = e.clientX - this.drag.x, dy = e.clientY - this.drag.y;
        if (this.drag.pan) {
          const scale = 2 * this.camera.pose.distance * Math.tan(Math.PI / 8) * Math.max(1, 1.45 / (canvas.clientWidth / canvas.clientHeight)) / Math.max(1, canvas.clientHeight);
          this.camera.pan(-dx * scale, dy * scale / Math.max(.3, Math.sin(this.camera.pose.pitch)));
        } else this.camera.orbit(-dx * .006, dy * .004);
        this.drag.x = e.clientX; this.drag.y = e.clientY;
      });
      const end = e => { this.fingers.delete(e?.pointerId); this.drag = null; }; canvas.addEventListener('pointerup', end); canvas.addEventListener('pointercancel', end); canvas.addEventListener('lostpointercapture', end);
      canvas.addEventListener('wheel', e => { if (e.ctrlKey || e.metaKey) return; e.preventDefault(); const box = canvas.getBoundingClientRect(); this.zoom(e.deltaY > 0 ? 1.08 : 1 / 1.08, e.clientX - box.left, e.clientY - box.top); }, { passive: false });
      canvas.addEventListener('keydown', e => {
        if (e.key === 'a' || e.key === 'd') { this.camera.orbit(e.key === 'a' ? .1 : -.1, 0); e.preventDefault(); }
        if (e.key === '+' || e.key === '-') { this.zoom(e.key === '+' ? .9 : 1.1); e.preventDefault(); }
        const s = Math.min(30, this.camera.pose.distance * .12), panKeys = { j: [-s, 0], l: [s, 0], i: [0, s], k: [0, -s] };
        if (panKeys[e.key.toLowerCase()]) { this.camera.pan(...panKeys[e.key.toLowerCase()]); e.preventDefault(); }
        if (e.key === 'Home') { this.resetCamera(); e.preventDefault(); }
      });
    }
    showTabs() { for (const { id, button } of this.tabButtons) { const on = this.tab === id && this.layout?.shared !== false && this.unfolded; button.setAttribute('aria-pressed', String(on)); Object.assign(button.style, { background: on ? '#2a4856' : '#10222c', color: on ? '#ffd02e' : '#c6d6da' }); } }
    // Panel places for this window size. The camera is told what it must keep clear of.
    arrange(game, w, h) {
      const profile = game.options?.profile !== false && typeof game.profile === 'function', replay = game.options?.replay !== false, shape = `${w}|${h}|${profile}`, open = this.panelMode === 'open' || this.panelMode === 'auto' && (this.peek ?? true), key = `${shape}|${replay}|${open}|${this.panelMode === 'closed'}|${this.profileOpen}`, turn = `${game.round}|${game.turn}`;
      if (this.layoutKey === key && this.layoutTurn === turn && this.layoutGame === game) return; this.layoutGame = game; this.layoutTurn = turn;
      if (this.layoutKey !== key) {
        this.layoutKey = key; if (this.layoutShape !== shape) { this.layoutShape = shape; this.layout = panelLayout(w, h, profile); this.foldedAt = null; }
      }
      // Wind field on the left, camera buttons below; the page may have grown them.
      const phone = w < 500, l = this.layout, blocked = [phone ? rect(8, 8, 120, 40) : rect(12, 12, 246, Math.min(84, h * .4))]; if (!phone) blocked.push(rect(12, h - 48, 232, 36));
      for (const r of this.places('.place-card,#round-brief,#view-tools,#event-toast')) if (r.height > 0 && r.height < h * .6) blocked.push(r);
      // The verdict on a throw appears at the top while the camera is still at the place of impact.
      const verdict = phone ? rect(8, 48, w - 16, 46) : rect(w / 2 - 195, 12, 390, 36);
      // The ribbon makes room for buttons at the lower edge.
      if (l.ribbon && this.profileOpen) { const H = Math.round(Math.min(h * .4, Math.max(120, w * .55))); l.map = l.profile = rect(0, h - H, w, H); } else if (l.ribbon) { l.map = l.profile = rect(0, h - 46, w, 46); const low = this.places('#view-tools').find(q => q.bottom > h - l.map.height + 2 && q.width < w * .6 && q.left < w / 2), left = low ? Math.round(low.right + 6) : 0; if (l.map.left !== left) l.map = l.profile = rect(left, l.map.top, w - left, l.map.height); }
      // While a roof is chosen the panels are folded and the camera buttons hidden: only the strip counts then.
      const always = this.panelMode === 'open', closed = this.panelMode === 'closed', aside = closed || !l.strip ? [] : [l.strip], cards = l.profile && l.profile !== l.map ? [l.map, l.profile] : l.ribbon || !l.narrow ? [l.map] : [], seat = replay && (l.stacked || h >= 400) ? [l.replay] : [];
      this.camera.frame = { key, width: w, height: h, survey: [...blocked.filter(r => r.top < h * .5), ...(always ? cards : aside)], blocked: [...blocked, ...(open && !closed ? cards : aside), ...(l.stacked ? seat : [])], stage: [...blocked, ...(w >= 640 ? [rect(w / 2 - 175, 0, 350, h), rect(0, 0, 12, h), rect(w - 12, 0, 12, h)] : [])], hit: [...blocked, verdict, ...(always ? cards : aside), ...seat] };
    }
    // Only what lies over the picture right now; everything else is null. 'tabs' is the strip that unfolds the panels.
    hudRects() {
      if (this.reel) return { replay: null, map: null, profile: null, tabs: null };
      const l = this.layout, game = this.cachedGame; if (!l || !game) return { replay: null, map: null, profile: null, tabs: null };
      const open = this.fold > 0 && !(this.replay && !l.stacked), entry = (r, visible) => r && visible ? { ...r, visible: true } : null, p = this.profileBox;
      return { replay: entry(l.replay, this.replay), map: entry(l.map, open && !l.narrow && (!l.shared || this.shown === 'map')), profile: entry(p && (l.shared ? l.profile : rect(p[0], p[1], p[2] - p[0], p[3] - p[1])), open), tabs: entry(l.strip, l.strip && !open && this.tabs.style.visibility === 'visible') };
    }
    // 'auto' (default), 'open' or 'closed'.
    setPanels(mode) { if (!['auto', 'open', 'closed'].includes(mode)) return false; this.panelMode = mode; this.peek = this.hold = null; return true; }
    toggleProfile(open = !this.profileOpen) {
      const next = Boolean(open) && Boolean(this.layout?.ribbon); if (next === this.profileOpen) return next; this.profileOpen = next; this.canvas.parentElement?.classList?.toggle('profile-open', next); this.grip.setAttribute?.('aria-expanded', String(next));
      if (typeof CustomEvent === 'function') this.canvas.dispatchEvent?.(new CustomEvent('profile', { detail: { open: next } })); return next;
    }
    chooseTab(id) {
      const same = this.tab === id || !this.layout?.shared, close = this.unfolded && same; this.tab = id;
      if (this.calm) this.peek = !close; else this.hold = close ? null : this.holdKey; this.foldedAt = null;
    }
    // Map and profile step aside for a flight, a hit, the replay and the choice of a roof, and come back for the next aim.
    foldPanels(game, elapsed, reduced) {
      const l = this.layout, key = this.holdKey = `${game.round}|${game.turn}|${game.phase}|${Boolean(this.replay)}|${Boolean(this.jump)}`; if (this.hold && this.hold !== key) this.hold = null;
      this.calm = game.phase === 'aiming' && !this.jump && !(this.replay && !l.stacked) && !this.camera.chase; if (l.ribbon) this.tab = 'profile'; if (this.profileOpen && (!this.calm || !l.ribbon)) this.toggleProfile(false);
      const tap = l.ribbon && this.calm && this.panelMode !== 'closed' && l.profile; this.grip.hidden = !tap; Object.assign(this.grip.style, tap ? { display: 'block', left: `${tap.left}px`, top: `${tap.top}px`, width: `${tap.width}px`, height: `${tap.height}px` } : { display: 'none' });
      const yields = this.replay && !l.stacked, open = this.unfolded = !yields && (this.panelMode === 'open' || this.panelMode === 'auto' && (this.calm ? this.peek ?? true : this.hold === key)), goal = Number(open);
      this.fold = this.fold === null || reduced ? goal : clamp(this.fold + Math.sign(goal - this.fold) * elapsed / 260, 0, 1);
      const t = smoothstep(this.fold), tabbed = Boolean(l.strip) && (l.shared || this.fold === 0), seen = !yields && this.panelMode !== 'closed' && tabbed, state = `${t}|${seen}|${open}|${this.tab}`; if (state === this.foldedAt) return; this.foldedAt = state;
      const r = this.fold > 0 || !l.strip ? l.map : l.strip, bar = this.fold > 0 || !l.strip ? l.bar : l.strip.height; this.tabs.hidden = !seen;
      Object.assign(this.tabs.style, { display: seen ? 'flex' : 'none', visibility: seen ? 'visible' : 'hidden', left: `${r.left}px`, top: `${this.fold > 0 ? r.top + (r.height - bar) * (1 - t) : r.top}px`, width: `${r.width}px`, height: `${bar}px` }); this.showTabs();
    }
    // Apes and name tags as drawn in the last picture.
    figureRects() { return this.figures || [null, null]; }
    resetCamera() { this.camera.overview(); }
    /* Zooming in goes to what lies under the pointer, or in the middle of the picture: down to a street corner. */
    zoom(factor, x = this.width / 2, y = this.height / 2) { const at = factor < 1 && this.cachedGame && this.lens && !this.camera.chase ? this.pointed(x, y) : null; this.camera.zoom(factor, at); }
    // First solid spot under a point of the picture: a wall, a roof, the street or the sea.
    pointed(x, y) {
      const pose = this.camera.pose, eye = this.lens, f = norm(pose.target.map((v, i) => v - eye[i])), right = norm(cross(f, [0, 1, 0])), up = cross(right, f), t = Math.tan(Math.PI / 8), a = (x / this.width * 2 - 1) * t * this.width / this.height, b = (1 - y / this.height * 2) * t, d = norm(f.map((v, i) => v + right[i] * a + up[i] * b)), game = this.cachedGame;
      for (let s = 12, step = 4; s < 2600; s += step) { const p = eye.map((v, i) => v + d[i] * s); if (p[1] <= 2 || game.terrainAt(...p)) return p; if (s > 700) step = 12; } return null;
    }
    /* What there is to discover at a point of the picture: big enough to be recognised and not behind a house. */
    wonderAt(x, y, slack = 13) {
      if (!this.wonders || this.reel || this.replay || !this.mvp || !this.lens) return null; const eye = this.lens, scale = this.height / 2 / Math.tan(Math.PI / 8); let best = null;
      for (const s of this.wonders.spots()) {
        const q = this.project(s.x, s.y, s.z), away = Math.hypot(s.x - eye[0], s.y - eye[1], s.z - eye[2]), r = s.r / away * scale, off = Math.hypot(q.x - x, q.y - y); if (!q.visible || r < 5 || off > Math.max(slack, r * 1.1) || best && best.off < off) continue;
        let open = true; for (let d = 10; d < away - s.r - 3 && open; d += 5) open = !this.cachedGame.terrainAt(...eye.map((v, i) => v + ([s.x, s.y, s.z][i] - v) * d / away)); if (open) best = { id: s.id, off };
      }
      return best?.id ?? null;
    }
    touchWonder(id) { const done = this.wonders?.touch(id) ?? false; if (done) this.ambientTime = null; return done; }
    playerCamera(game) { this.camera.behind(game); }
    setFollow(on) { this.camera.setMode(on ? 'follow' : 'free'); }

    /* ---- GPU data ---- */
    initShadows() {
      const gl = this.gl, size = this.shadowSize = Math.min(2048, gl.getParameter(gl.MAX_TEXTURE_SIZE), gl.getParameter(gl.MAX_RENDERBUFFER_SIZE));
      this.shadowProgram = this.compile('attribute vec3 aPosition;uniform mat4 uMatrix;void main(){gl_Position=uMatrix*vec4(aPosition,1.0);}', 'precision highp float;void main(){float d=gl_FragCoord.z*255.0;gl_FragColor=vec4(floor(d)/255.0,fract(d),0.0,1.0);}', ['aPosition']);
      this.shadowTexture = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, this.shadowTexture);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, size, size, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      for (const p of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, p, gl.NEAREST);
      for (const p of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, p, gl.CLAMP_TO_EDGE);
      this.shadowDepth = gl.createRenderbuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER, this.shadowDepth); gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, size, size);
      this.shadowFramebuffer = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, this.shadowFramebuffer);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.shadowTexture, 0);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, this.shadowDepth);
      this.shadowsAvailable = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE && this.highPrecision;
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }
    initHeights() {
      const gl = this.gl; this.heightTexture = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, this.heightTexture);
      for (const p of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, p, gl.LINEAR);
      for (const p of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, p, gl.CLAMP_TO_EDGE);
    }
    // Blurred map of roof heights: the shader reads street-canyon occlusion from it.
    cacheHeights(game) {
      const N = 128, b = cityBounds(game), x0 = b.left - 40, z0 = b.back - 40, w = b.right - b.left + 80, d = b.front - b.back + 80, field = new Float32Array(N * N);
      for (const q of game.buildings) for (let z = 0; z < q.nz; z++) for (let x = 0; x < q.nx; x++) {
        let top = q.ny; while (top > 0 && !occupied(q, x, top - 1, z)) top--;
        const u0 = Math.round((q.x + x * CELL - x0) / w * N), u1 = Math.round((q.x + (x + 1) * CELL - x0) / w * N), v0 = Math.round((q.z + z * CELL - z0) / d * N), v1 = Math.round((q.z + (z + 1) * CELL - z0) / d * N);
        for (let v = v0; v < v1; v++) for (let u = u0; u < u1; u++) field[v * N + u] = top * CELL;
      }
      const blur = (from, step, line) => { const out = new Float32Array(N * N), R = 2; for (let i = 0; i < N; i++) { let sum = 0; const at = k => from[i * line + clamp(k, 0, N - 1) * step]; for (let k = -R; k <= R; k++) sum += at(k); for (let k = 0; k < N; k++) { out[i * line + k * step] = sum / (2 * R + 1); sum += at(k + R + 1) - at(k - R); } } return out; };
      const soft = blur(blur(field, 1, N), N, 1), bytes = new Uint8Array(N * N); for (let i = 0; i < bytes.length; i++) bytes[i] = Math.min(255, soft[i]);
      this.heightFrame = [x0, z0, 1 / w, 1 / d];
      const gl = this.gl; gl.bindTexture(gl.TEXTURE_2D, this.heightTexture); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1); gl.texImage2D(gl.TEXTURE_2D, 0, gl.LUMINANCE, N, N, 0, gl.LUMINANCE, gl.UNSIGNED_BYTE, bytes); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    }
    upload(buffer, mesh, usage) { const gl = this.gl; gl.bindBuffer(gl.ARRAY_BUFFER, buffer.id); gl.bufferData(gl.ARRAY_BUFFER, mesh.bytes, usage ?? gl.DYNAMIC_DRAW); buffer.count = mesh.count; return mesh.count; }
    bindMesh(buffer) {
      const gl = this.gl; gl.bindBuffer(gl.ARRAY_BUFFER, buffer.id);
      [[3, gl.FLOAT, false, 0], [4, gl.BYTE, true, 12], [4, gl.UNSIGNED_BYTE, true, 16], [2, gl.SHORT, false, 20], [4, gl.UNSIGNED_BYTE, false, 24]].forEach(([n, type, norm, at], i) => { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, n, type, norm, STRIDE, at); });
    }
    drawRange(first, count) { if (count > 0) { this.drawCalls++; this.gl.drawArrays(this.gl.TRIANGLES, first, count); } }
    drawMesh(buffer, family = 'solid') { if (buffer.count) { this.use(family); this.bindMesh(buffer); this.drawRange(0, buffer.count); } }
    // Meshes sorted by program: one draw call per family.
    drawSorted(buffer, layers = [0, 1, 2, 3]) {
      if (!buffer.parts?.length) return; this.bindMesh(buffer);
      for (const p of buffer.parts) if (layers.includes(p.bucket % LAYERS)) { this.use(FAMILY[p.bucket % LAYERS]); this.drawRange(p.first, p.count); }
    }
    uploadSorted(buffer, mesh, usage) { const { bytes, parts } = mesh.bucketed(LAYERS, layer => layer), gl = this.gl; gl.bindBuffer(gl.ARRAY_BUFFER, buffer.id); gl.bufferData(gl.ARRAY_BUFFER, bytes, usage ?? gl.DYNAMIC_DRAW); buffer.count = mesh.count; buffer.parts = parts; }
    // Only what the camera can see is drawn, near things first; the depth test then saves the hidden pixels.
    visible(list, view) {
      const M = view.matrix, planes = view.planes ??= [[1, 0], [-1, 0], [1, 1], [-1, 1], [1, 2]].map(([k, r]) => [M[3] + k * M[r], M[7] + k * M[4 + r], M[11] + k * M[8 + r], M[15] + k * M[12 + r]]), e = view.eye, out = [];
      for (const q of list) {
        const { lo, hi } = q; let seen = true;
        for (const p of planes) if (p[0] * (p[0] > 0 ? hi[0] : lo[0]) + p[1] * (p[1] > 0 ? hi[1] : lo[1]) + p[2] * (p[2] > 0 ? hi[2] : lo[2]) + p[3] < 0) { seen = false; break; }
        if (!seen) continue; q.far = Math.hypot(Math.max(0, lo[0] - e[0], e[0] - hi[0]), Math.max(0, lo[1] - e[1], e[1] - hi[1]), Math.max(0, lo[2] - e[2], e[2] - hi[2])); out.push(q);
      }
      return out.sort((a, b) => a.far - b.far);
    }
    // Neighbouring ranges of one buffer become one draw call. Each entry: [first, count, end of its place].
    merged(ranges) {
      const out = []; for (const [first, count, end] of ranges.sort((a, b) => a[0] - b[0])) { const last = out[out.length - 1]; if (last && last[2] === first) { last[1] = first + count - last[0]; last[2] = end; } else out.push([first, count, end]); } return out;
    }
    /* Houses in the given list of slots; detail such as railings and awnings only from nearby. All facades lie side by
       side in the buffer, then all roofs and so on, and the spare room between them holds only empty triangles. So the
       closest houses are drawn one by one, front to back, and everything behind them in a few long runs. */
    drawHouses(slots, layers = [0, 2, 1], buffer = this.buffers.buildings) {
      if (!slots.length) return; this.bindMesh(buffer);
      for (const layer of layers) {
        let used = false; const paint = (first, count) => { if (!used) { used = true; this.use(FAMILY[layer]); } this.drawRange(first, count); };
        for (const k of layer === 2 ? [2, 3] : [layer]) {
          const rest = [];
          slots.forEach((s, i) => { const d = s.layers[k]; if (!d?.count || k === 3 && !(s.far < DETAIL)) return; if (!s.at) paint(s.start + d.first, d.count); else if (i < CLOSE && k !== 3) paint(s.at[k], d.count); else rest.push([s.at[k], d.count, s.at[k] + s.room[k]]); });
          for (const [first, count] of this.merged(rest)) paint(first, count);
        }
      }
    }
    // The picture stage runs only while there is power to spare: the first thing a slow device leaves out, for good after the second time.
    get fancy() { return this.resolution >= .9 && !(this.drops > 1) && this.lens2.prepare(); }
    // Everything that stands still, for the depth picture: positions only, in as few runs as possible.
    drawSolid(view) {
      const near = this.visible(this.slots.filter((s, i) => !this.fades?.has(i)), view), runs = near.flatMap(s => [0, 1, 2, 3].filter(k => s.layers[k]?.count && (k !== 3 || s.far < DETAIL)).map(k => s.at ? [s.at[k], s.layers[k].count, s.at[k] + s.room[k]] : [s.start + s.layers[k].first, s.layers[k].count, 0]));
      const land = this.visible(this.buffers.ground.parts || [], view).filter(p => p.far < 1900 && Math.floor(p.bucket / TILES) !== 4).map(p => [p.first, p.count, p.first + p.count]);
      for (const [buffer, list] of [[this.buffers.buildings, this.merged(runs)], [this.buffers.ground, this.merged(land)], ...[this.buffers.props, this.buffers.ambient, this.buffers.debris, this.towers.some(t => t.shown) && this.buffers.falling].filter(b => b && b.count).map(b => [b, [[0, b.count]]])]) { this.bindMesh(buffer); for (const [first, count] of list) this.drawRange(first, count); }
    }
    drawBuildings(view, skip = null) { this.drawHouses(this.visible(this.slots.filter((s, i) => !skip?.has(i)), view)); }
    drawGround(view, pools = true) {
      const buffer = this.buffers.ground; if (!buffer.parts) return; const seen = this.visible(buffer.parts, view), runs = (list, layer) => this.merged(list.filter(p => Math.floor(p.bucket / TILES) === layer).map(p => [p.first, p.count, p.first + p.count])); this.bindMesh(buffer);
      for (const layer of [2, 3, 1, 5]) { const list = runs(layer === 3 ? seen.filter(p => p.far < DETAIL) : seen, layer); if (list.length) this.use(FAMILY[layer]); for (const [first, count] of list) this.drawRange(first, count); }
      if (!pools || this.light.artificial <= .001) return;
      this.gl.depthMask(false); this.use('pool'); for (const [first, count] of runs(seen, 4)) this.drawRange(first, count);
      this.bindMesh(this.buffers.buildings); for (const [first, count] of this.merged(this.visible(this.slots, view).filter(s => s.layers[4]?.count && s.far < DETAIL * 1.5).map(s => [s.at[4], s.layers[4].count, s.at[4] + s.room[4]]))) this.drawRange(first, count); this.gl.depthMask(true);
    }
    buildingKey(game, b, index) {
      const near = game.craters.reduce((n, c) => n + (c.x > b.x - c.radius - 18 && c.x < b.x + b.width + c.radius + 18 && c.z > b.z - c.radius - 18 && c.z < b.z + b.depth + c.radius + 18 ? 1 : 0), 0);
      const props = (game.props || []).reduce((n, p) => n + (p.building === index && p.alive ? p.id + ',' : ''), '');
      return `${b.removed.size}|${b.player ?? (expects(game, b) ? 'x' : '')}|${near}|${b.strength < .85 ? Math.round(b.strength * 12) : 1}|${props}|${this.windSites.filter(s => s.y > 1 && s.x >= b.x - 3 && s.x <= b.x + b.width + 3 && s.z >= b.z - 3 && s.z <= b.z + b.depth + 3).map(s => `${s.x},${s.y},${s.z}`).join()}`;
    }
    // One house, sorted by program and ready for its place in the shared buffer.
    modelBuilding(game, b) {
      const model = new BuildingModel(this.scratch.clear(), b, game, this.windSites); if (this.wonders?.list.some(q => ['inflatable', 'cat'].includes(q.w.id) && game.buildings[q.p.building] === b)) model.expected = true; const m = model.build(), { bytes, parts } = m.bucketed(LAYERS, layer => layer), layers = [], lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
      for (const p of parts) { layers[p.bucket] = p; for (let a = 0; a < 3; a++) { lo[a] = Math.min(lo[a], p.lo[a]); hi[a] = Math.max(hi[a], p.hi[a]); } }
      return { bytes, count: m.count, layers, lo, hi, vents: model.vents, crown: model.crown, terrace: model.terrace };
    }
    // One region per layer; every house has its place, with some room to grow, in each of them.
    layoutSlots() {
      const gl = this.gl; let at = 0; for (const s of this.slots) { s.at = []; s.room = []; }
      for (let k = 0; k < 5; k++) { for (const s of this.slots) { const n = s.layers[k]?.count || 0; s.at[k] = at; s.room[k] = Math.ceil(n * .36 + (k < 3 ? 30 : 4)) * 3; at += s.room[k]; } if (k === 2) this.shadowEnd = at; }
      this.buildingEnd = at; this.buildingLimit = at + 90000; gl.bindBuffer(gl.ARRAY_BUFFER, this.buffers.buildings.id); gl.bufferData(gl.ARRAY_BUFFER, this.buildingLimit * STRIDE, gl.DYNAMIC_DRAW);
      for (const s of this.slots) for (let k = 0; k < 5; k++) this.writeLayer(s, k, 0);
    }
    // Copies one layer of a house to its place and empties what the former, larger one has left behind.
    writeLayer(s, k, before) {
      const d = s.layers[k], n = d?.count || 0; if (!n && !before) return; const gl = this.gl;
      if (n) gl.bufferSubData(gl.ARRAY_BUFFER, s.at[k] * STRIDE, s.bytes.subarray(d.first * STRIDE, (d.first + n) * STRIDE));
      if (before > n) gl.bufferSubData(gl.ARRAY_BUFFER, (s.at[k] + n) * STRIDE, new Uint8Array((before - n) * STRIDE));
    }
    syncBuildings(game, fresh) {
      const gl = this.gl, buffer = this.buffers.buildings; this.windSites = windsockSites(game); this.waiting = false;
      if (fresh || this.slots?.length !== game.buildings.length) {
        this.slots = game.buildings.map((b, i) => Object.assign(this.modelBuilding(game, b), { key: this.buildingKey(game, b, i) }));
        this.layoutSlots(); return new Map();
      }
      const before = new Map(), started = this.now(), due = []; gl.bindBuffer(gl.ARRAY_BUFFER, buffer.id);
      game.buildings.forEach((b, i) => { const key = this.buildingKey(game, b, i); if (this.slots[i].key !== key) due.push({ b, i, key, gone: Math.abs(b.removed.size - parseInt(this.slots[i].key)) }); });
      // The worst wounds first. What does not fit into this frame follows in the next ones.
      due.sort((a, b) => b.gone - a.gone);
      for (const { b, i, key } of due) {
        if (before.size && this.now() - started > BUDGET) { this.waiting = true; break; }
        const slot = this.slots[i], old = { bytes: slot.bytes, layers: slot.layers, count: slot.count }, model = this.modelBuilding(game, b); before.set(i, old);
        Object.assign(slot, model, { key }); let full = false;
        for (let k = 0; k < 5 && !full; k++) {
          const n = slot.layers[k]?.count || 0, was = old.layers[k]?.count || 0; if (n <= slot.room[k]) { this.writeLayer(slot, k, was); continue; }
          // The wound needs more room than was set aside: this layer moves behind all the others.
          const room = Math.ceil(n * .43 + 200) * 3; if (this.buildingEnd + room > this.buildingLimit) { full = true; break; }
          gl.bufferSubData(gl.ARRAY_BUFFER, slot.at[k] * STRIDE, new Uint8Array(was * STRIDE)); slot.at[k] = this.buildingEnd; slot.room[k] = room; this.buildingEnd += room; this.writeLayer(slot, k, 0);
        }
        // Out of room: all houses move together again, without modelling any of them anew.
        if (full) this.layoutSlots();
      }
      return before;
    }
    now() { return typeof performance === 'undefined' ? 0 : performance.now(); }
    buildGround(game) {
      const gl = this.gl, m = new Mesh(220000), land = this.land = new Landscape(m, game).build(), { left, right, back, front } = land.bounds, cx = (left + right) / 2, cz = (back + front) / 2;
      // City blocks form a grid of tiles, the country eight sectors around it.
      const tile = (x, z) => x > left - 30 && x < right + 30 && z > back - 30 && z < front + 60 ? Math.min(4, Math.max(0, Math.floor((x - left) / (right - left) * 5))) + 5 * Math.min(3, Math.max(0, Math.floor((z - back) / (front - back) * 4))) : 20 + Math.floor((Math.atan2(z - cz, x - cx) / Math.PI + 1) * 3.999);
      const { bytes, parts } = m.bucketed(TILES * LAYERS, (layer, x, z) => layer * TILES + (layer === 5 ? 20 + Math.floor((Math.atan2(z - cz, x - cx) / Math.PI + 1) * 3.999) : tile(x, z))), buffer = this.buffers.ground;
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer.id); gl.bufferData(gl.ARRAY_BUFFER, bytes, gl.STATIC_DRAW); buffer.count = m.count; buffer.parts = parts;
      this.landTexture ??= gl.createTexture(); gl.activeTexture(gl.TEXTURE6); gl.bindTexture(gl.TEXTURE_2D, this.landTexture);
      if (land.map) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, land.map); else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([146, 164, 108, 255]));
      gl.generateMipmap(gl.TEXTURE_2D); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); for (const p of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, p, gl.CLAMP_TO_EDGE);
      const sharp = gl.getExtension('EXT_texture_filter_anisotropic'); if (sharp) gl.texParameteri(gl.TEXTURE_2D, sharp.TEXTURE_MAX_ANISOTROPY_EXT, 4); gl.activeTexture(gl.TEXTURE0); land.map = null;
      this.globals.uLandFrame = [land.frame.x, land.frame.z, 1 / land.frame.w, 1 / land.frame.d];
      this.sky.buildSea(land.coast, land.ponds, land.basins, land.kind === 'island' ? (x, z) => -land.inland(x, z) : null, land.bounds.back); this.staticVertices = m.count;
    }
    syncProps(game, fresh = false) {
      const props = game.props || [], m = this.scratch.clear(), key = props.map(p => p.alive ? `${p.id}@${p.type === 'airship' ? 0 : p.x},${p.y},${p.angle}` : '').join();
      if (!fresh && key === this.propsKey) return; this.propsKey = key;
      for (const p of props) if (p.alive) propModel(m, p); else if (p.type === 'crane') this.wreck(m, p);
      this.upload(this.buffers.props, m, this.gl.STATIC_DRAW);
      m.clear(); for (const p of props) if (p.alive && p.type === 'crane') craneModel(m, p, p.angle);
      this.upload(this.buffers.cranes, m, this.gl.STATIC_DRAW);
    }
    // The replay shows cranes, tanks and crates as they were before the hit.
    // The city as it was before the hit, for the replay: props, and the missing cells of every house.
    rememberProps(game) {
      if (game.phase !== 'aiming' && game.phase !== 'flying') return; this.propsNow = (game.props || []).map(p => ({ ...p }));
      if (this.stoodGame !== game || this.stoodRound !== game.round) { this.stoodGame = game; this.stoodRound = game.round; this.stood = new Map(); }
      game.buildings.forEach((b, i) => { if ((this.stood.get(i)?.size ?? -1) !== b.removed.size) this.stood.set(i, new Set(b.removed)); });
    }
    wreck(m, p) {
      m.surface(MAT.metal, 0, 70); const yellow = '#c0913a';
      for (const [dx, dz, l, a, t] of [[-6, 4, 26, .5, .12], [9, -8, 20, 2.2, .3], [-12, -10, 15, 4, .5], [2, 12, 22, 5.4, .06]]) { const x = p.x + dx, z = p.z + dz, c = Math.cos(a) * l, s = Math.sin(a) * l, h = Math.sin(t) * l; for (const o of [0, 2.4]) { m.line([x, 4.5 + o, z], [x + c, 4.5 + o + h, z + s], .7, yellow); m.line([x + s / l * 2.4, 4.5 + o, z - c / l * 2.4], [x + c + s / l * 2.4, 4.5 + o + h, z + s - c / l * 2.4], .7, yellow); } for (let k = 0; k < 5; k++) m.line([x + c * k / 5, 4.5 + h * k / 5, z + s * k / 5], [x + c * (k + 1) / 5 + s / l * 2.4, 6.9 + h * (k + 1) / 5, z + s * (k + 1) / 5 - c / l * 2.4], .4, yellow); }
      m.box(p.x - 5, 3.4, p.z - 5, 10, 2.4, 10, '#8f8b7d'); m.surface(MAT.matte, 0, 50); for (let i = 0; i < 14; i++) m.chunk(p.x + (hash(i) - .5) * 30, 4.2, p.z + (hash(i * 7) - .5) * 30, 2 + hash(i * 3) * 2, 1.6, 2, hash(i * 5) * 6, .3, '#9d9789'); m.surface(MAT.matte);
    }
    cacheShadows(game) {
      const gl = this.gl, b = cityBounds(game), center = [(b.left + b.right) / 2, 90, (b.back + b.front) / 2];
      const z = this.light.direction, x = norm(cross([0, 1, 0], z)), y = cross(z, x), eye = center.map((v, i) => v + z[i] * 1600);
      const view = new Float32Array([x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -dot(x, eye), -dot(y, eye), -dot(z, eye), 1]);
      const span = Math.max(b.right - b.left, b.front - b.back) * .62 + 90, near = 1, far = 3200;
      this.lightMatrix = multiply(new Float32Array([1 / span, 0, 0, 0, 0, 1 / span, 0, 0, 0, 0, -2 / (far - near), 0, 0, 0, -(far + near) / (far - near), 1]), view);
      if (!this.shadowsAvailable) return;
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, null); gl.bindFramebuffer(gl.FRAMEBUFFER, this.shadowFramebuffer); gl.viewport(0, 0, this.shadowSize, this.shadowSize);
      gl.disable(gl.BLEND); gl.clearColor(1, 1, 1, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT); gl.useProgram(this.shadowProgram.program);
      gl.uniformMatrix4fv(this.shadowProgram.uniforms.uMatrix, false, this.lightMatrix);
      for (let i = 1; i < 5; i++) gl.disableVertexAttribArray(i); gl.enableVertexAttribArray(0);
      const cast = name => { const q = this.buffers[name]; gl.bindBuffer(gl.ARRAY_BUFFER, q.id); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, STRIDE, 0); return q; };
      for (const name of ['props', 'cranes', 'debris', 'falling']) { const q = cast(name); this.drawRange(0, name === 'falling' && !this.towers?.some(t => t.shown) ? 0 : q.count); }
      cast('buildings'); this.drawRange(0, this.shadowEnd); for (const s of this.slots) for (const k of [0, 1, 2]) if (s.at[k] >= this.shadowEnd && s.layers[k]) this.drawRange(s.at[k], s.layers[k].count);
      const ground = cast('ground').parts.filter(p => Math.floor(p.bucket / TILES) === 2); for (const [first, count] of this.merged(ground.map(p => [p.first, p.count, p.first + p.count]))) this.drawRange(first, count);
      this.shadowUpdates = (this.shadowUpdates || 0) + 1; gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.enable(gl.BLEND); gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    }

    /* ---- Falling towers ---- */
    // The broken-off storeys as a mesh of their own: the house without everything else.
    towerMesh(game, q) {
      const b = game.buildings[q.building]; if (!b || !q.cells?.length) return null;
      const keep = new Set(q.cells.map(c => Math.floor((c.x - b.x) / CELL) + b.nx * (Math.floor((c.z - b.z) / CELL) + b.nz * Math.floor(c.y / CELL)))), removed = new Set(); for (let i = 0; i < b.nx * b.ny * b.nz; i++) if (!keep.has(i)) removed.add(i);
      const level = Math.round(q.pivot.y / CELL), rows = Math.max(1, Math.ceil(q.height / (CELL * 3))), n0 = Math.min(rows, clamp(Math.round(q.height / 44), 2, 4));
      // It comes apart at one to three joints, always between whole sections of three storeys. Above and below every
      // break rooms are torn out of the front, so that the parts end in teeth instead of a saw cut.
      const cuts = Array.from({ length: n0 - 1 }, (_, j) => Math.round((j + 1) * rows / n0) * 3 + level), model = new BuildingModel(new Mesh(34000), { ...b, removed: this.bites(b, removed, [level, ...cuts], q.id), falling: true, level, weak: null, strength: 1, player: undefined }, game, []), m = model.build(), joints = cuts.map((y, j) => this.joint(m, model, q, y, j + 1)); this.ragged(m, model, q, level);
      const segmentOf = y => { let k = 0; while (k < joints.length && y >= joints[k].y) k++; return k; }, sorted = m.bucketed(LAYERS, layer => layer === 4 ? 2 : layer, true);
      const f32 = new Float32Array(sorted.bytes.buffer), i8 = new Int8Array(sorted.bytes.buffer), out = sorted.bytes.slice(), { x: dx, z: dz } = q.dir, sections = new Map(), n = m.count, part = new Uint16Array(n);
      // Whole pieces of three storeys stay together when the tower breaks up.
      const flying = new Map(), first = model.loose[0]?.first ?? Infinity;
      for (let t = 0; t < n; t += 3) {
        const from = sorted.source[t / 3] * 3, piece = from >= first && model.loose.find(l => from >= l.first && from < l.first + l.count);
        if (piece) { part[t] = part[t + 1] = part[t + 2] = 60000; let list = flying.get(piece); if (!list) flying.set(piece, list = []); list.push(t); continue; }
        const h0 = model.ties?.find(o => from >= o.first && from < o.end)?.y ?? (f32[t * 7 + 1] + f32[t * 7 + 8] + f32[t * 7 + 15]) / 3, y = h0 - q.pivot.y, across = ((f32[t * 7] + f32[t * 7 + 7] + f32[t * 7 + 14]) / 3 - q.pivot.x) * dz + ((f32[t * 7 + 2] + f32[t * 7 + 9] + f32[t * 7 + 16]) / 3 - q.pivot.z) * dx, key = Math.max(0, Math.floor(y / (CELL * 3))) * 8 + (Math.floor(across / (CELL * 3)) & 7);
        let c = sections.get(key); if (!c) sections.set(key, c = { id: sections.size, segment: segmentOf(h0), lo: [Infinity, Infinity, Infinity], hi: [-Infinity, -Infinity, -Infinity] });
        for (let k = 0; k < 3; k++) { part[t + k] = c.id; for (let a = 0; a < 3; a++) { const v = f32[(t + k) * 7 + a]; c.lo[a] = Math.min(c.lo[a], v); c.hi[a] = Math.max(c.hi[a], v); } }
      }
      const pieces = [...sections.values()];
      // Panels let go one by one: the lower ones at the break first, most of them while the house is already fast.
      for (const [l, list] of flying) { const id = pieces.length, h = hash(id * 5.7 + q.id), up = clamp((l.at[1] - q.pivot.y) / Math.max(40, q.height), 0, 1); pieces.push({ id, segment: segmentOf(l.at[1]), panel: { at: l.at, normal: DIRECTIONS[l.side], when: .30 + .28 * up + .42 * h, h, k: hash(id * 2.3 + 7) } }); for (const t of list) part[t] = part[t + 1] = part[t + 2] = id; }
      return { f32, i8, out, outF: new Float32Array(out.buffer), outN: new Int8Array(out.buffer), parts: sorted.parts, count: n, part, sections: pieces, joints };
    }
    // The cells of a falling house without those that break out along the cracks: one or two storeys, bay by bay.
    bites(b, removed, levels, id) {
      const out = new Set(removed), index = (x, y, z) => x + b.nx * (z + b.nz * y), has = (x, y, z) => x >= 0 && z >= 0 && x < b.nx && z < b.nz && y >= 0 && y < b.ny && !removed.has(index(x, y, z)); let left = 60;
      levels.forEach((y, j) => { for (let z = 0; z < b.nz; z++) for (let x = 0; x < b.nx; x++) for (const up of [0, 1]) {
        const Y = up ? y : y - 1; if (left <= 0 || !j && !up || !has(x, Y, z) || has(x - 1, Y, z) && has(x + 1, Y, z) && has(x, Y, z - 1) && has(x, Y, z + 1)) continue;
        const h = hash(x * 5.7 + z * 9.3 + j * 23 + up * 41 + id * 3.1); if (h > .46) continue; left--; out.add(index(x, Y, z)); const next = up ? Y + 1 : Y - 1; if (h < .17 && has(x, next, z) && !levels.includes(up ? next : next + 1)) out.add(index(x, next, z));
      } });
      return out;
    }
    // Torn masonry, plates and bars along a cut through a house, on the side that `up` names.
    teeth(m, model, Y, y, up, id, dense = .74) {
      const { b } = model, C = CELL, core = ['brick', 'warehouse'].includes(model.style) ? '#96604a' : '#a3917a';
      for (let z = 0; z < b.nz; z++) for (let x = 0; x < b.nx; x++) for (const [side, dx, dz] of [[0, 0, 1], [1, 0, -1], [2, 1, 0], [3, -1, 0]]) {
        if (!model.solid(x, y, z) || model.solid(x + dx, y, z + dz)) continue; const h = hash(x * 7 + z * 13 + side * 3 + id * 5.3 + up), k = hash(h * 91), px = b.x + (x + .5 + dx * .46) * C, pz = b.z + (z + .5 + dz * .46) * C, yaw = [0, Math.PI, Math.PI / 2, -Math.PI / 2][side]; if (h > dense) continue;
        const form = model.form(side, side < 2 ? z : x, side === 0 ? x : side === 1 ? b.nx - 1 - x : side === 2 ? b.nz - 1 - z : z, y), tall = 2.6 + 6.4 * k * k;
        m.shard(px + dz * (h - .5) * 3, Y + up * (tall * .34), pz + dx * (h - .5) * 3, 4.6 + h * 5, tall, 1.2, yaw, (h - .4) * .4, (k - .5) * .8, { mat: k > .35 ? model.skinOf(form, y) : MAT.matte, color: k > .35 ? model.colorOf(form, y, side) : core, seed: b.seed || 0, side: side + 4 * form, uv: [x * C, y * C], back: '#a59b88', core, n: 6, rough: .62, soot: 26 });
        m.surface(MAT.matte, 0, 20); for (let i = 0; i < 1 + Math.floor(k * 3); i++) { const e = hash(h * 31 + i * 7), a = [px + dz * (e - .5) * 6, Y, pz + dx * (e - .5) * 6], c = [a[0] + dx * e * 2, Y + up * (2 + e * 3), a[2] + dz * e * 2]; m.line(a, c, .32, '#8a5a40'); m.line(c, [c[0] + dx * (1 + e * 2), c[1] + up * (1.6 - e * 3), c[2] + dz * (1 + e * 2)], .28, '#7a4f38', .16); }
      }
      m.surface(MAT.matte);
    }
    // The lower rim of the falling part, seen from the street while it turns.
    ragged(m, model, q, level) {
      const { b } = model, C = CELL, Y = level * C; this.teeth(m, model, Y, level, -1, q.id, .9); m.surface(MAT.matte, 0, 10);
      for (let z = 0; z < b.nz; z++) for (let x = 0; x < b.nx; x++) { if (!model.solid(x, level, z)) continue; const h = hash(x * 3.7 + z * 11.3 + q.id); if (h > .55) m.shard(b.x + (x + h) * C, Y - 1, b.z + (z + .5) * C, 6 + h * 3, 5 + h * 3, 1, h * 6, Math.PI / 2 + (h - .7) * 1.4, 0, { color: '#b7ae9c', back: '#a59b88', n: 6, rough: .55, soot: 20 }); }
      m.surface(MAT.matte);
    }
    // Where two parts let go of each other: floors on both sides, a jagged rim of wall and bent bars.
    joint(m, model, q, y, index) {
      const { b } = model, C = CELL, Y = y * C, id = q.id * 7 + index, tone = '#b7ab94';
      for (let z = 0; z < b.nz; z++) for (let x = 0; x < b.nx; x++) {
        if (!model.solid(x, y - 1, z) || !model.solid(x, y, z)) continue; const X = b.x + x * C, Z = b.z + z * C; m.surface(MAT.interior, b.seed, 8, 0);
        m.quad([X, Y - .06, Z + C], [X + C, Y - .06, Z + C], [X + C, Y - .06, Z], [X, Y - .06, Z], tone, [0, 1, 0]); m.quad([X, Y + .06, Z], [X + C, Y + .06, Z], [X + C, Y + .06, Z + C], [X, Y + .06, Z + C], '#8c8270', [0, -1, 0]);
      }
      // Teeth reach across the crack, but each row stays with its own part.
      for (const [row, up] of [[y - 1, 1], [y, -1]]) { const first = m.count; this.teeth(m, model, Y, row, up, id); (model.ties ??= []).push({ first, end: m.count, y: Y - up }); }
      m.surface(MAT.matte); const { x: dx, z: dz } = q.dir;
      // The parts hinge on the edge at the back, so the crack gapes towards the street.
      return { y: Y, back: Math.min(...[b.x, b.x + b.width].flatMap(x => [b.z, b.z + b.depth].map(z => (x - q.pivot.x) * dx + (z - q.pivot.z) * dz))), lag: .75 + .5 * hash(id * 3.3), slip: (hash(id * 5.9) - .5) * 9, early: hash(id * 2.1) };
    }
    /* How the parts of a falling house are turned and shifted at a time 0..1 of the fall. The engine's rigid turn is
       the measure: upper parts lag behind it for a while and are back in line when the house strikes the ground. */
    segments(t, time) {
      const { q, mesh } = t, k = Math.min(1, Math.max(0, time)), all = Math.min(.36, .2 * mesh.joints.length) / Math.max(1, mesh.joints.length); let a = q.angle * k * k, c = Math.cos(a), s = Math.sin(a), at = { c, s, u: 0, y: 0, side: 0 }; const out = [at];
      for (const j of mesh.joints) {
        const loose = smoothstep((k - .16 - j.early * .12) / .34) * (1 - smoothstep((k - .78) / .22)), J = [j.back, j.y - q.pivot.y], from = [at.u + J[0] * at.c + J[1] * at.s, at.y + J[1] * at.c - J[0] * at.s]; a -= all * j.lag * loose * Math.min(1, q.angle); c = Math.cos(a); s = Math.sin(a);
        const gap = loose * 1.6; at = { c, s, u: from[0] - J[0] * c - J[1] * s + s * gap, y: from[1] - J[1] * c + J[0] * s + c * gap, side: at.side + j.slip * loose }; out.push(at);
      }
      return out;
    }
    // A point of the standing house after the turn of its part.
    bend(t, v, time, segment = 0) {
      const { pivot: p, dir: d } = t.q, g = this.segments(t, time)[segment], f = (v[0] - p.x) * d.x + (v[2] - p.z) * d.z, y = v[1] - p.y, F = g.u + f * g.c + y * g.s - f; return [v[0] + d.x * F + d.z * g.side, p.y + g.y + y * g.c - f * g.s, v[2] + d.z * F + d.x * g.side];
    }
    // A torn-off panel: thrown by the turning house, tumbling, and at last lying on its back in the street.
    panelMove(game, t, { panel: l, segment = 0 }) {
      const { q } = t, start = l.when * q.duration, s = q.age - start; if (s <= 0) return null;
      const { dir: d, angle } = q, tilt = angle * l.when ** 2, G = 42;
      if (!l.flight) {
        const at = this.bend(t, l.at, l.when, segment), later = this.bend(t, l.at, Math.min(1, l.when + .02), segment), c = Math.cos(tilt), e = Math.sin(tilt), N = l.normal, f = N[0] * d.x + N[2] * d.z, n = [N[0] + d.x * (f * c - f), -f * e, N[2] + d.z * (f * c - f)], v = later.map((p, i) => (p - at[i]) / (.02 * q.duration));
        v[0] = v[0] * .8 + n[0] * (9 + l.h * 14) + d.z * (l.k - .5) * 14; v[1] = v[1] * .55 + 4 + l.k * 12; v[2] = v[2] * .8 + n[2] * (9 + l.h * 14) + d.x * (l.k - .5) * 14;
        const floor = 3.1 + l.h * 1.6, time = (v[1] + Math.sqrt(v[1] * v[1] + 4 * G * Math.max(0, at[1] - floor))) / (2 * G) || .1, lie = norm([(l.h - .5) * .5, 1, (l.k - .5) * .5]), face = l.k > .4 ? n : n.map(p => -p);
        let axis = cross(face, lie); const turn = Math.atan2(Math.hypot(...axis), dot(face, lie)); axis = Math.hypot(...axis) < .05 ? [d.z, 0, -d.x] : norm(axis);
        l.flight = { at, v, floor, time, axis, turn: turn + 2 * Math.PI * Math.floor(1 + l.h * 2) * (l.k > .5 ? 1 : -1), hidden: Boolean(game.terrainAt(at[0] + v[0] * time, 6, at[2] + v[2] * time)) || game.gorillas.some(g => g.y < 30 && Math.hypot(g.x - at[0] - v[0] * time, g.z - at[2] - v[2] * time) < 24) };
      }
      const { at, v, floor, time, axis, turn, hidden } = l.flight, k = Math.min(1, s / time), T = Math.min(s, time), a = turn * k, c = Math.cos(a), e = Math.sin(a), C = 1 - c, [x, y, z] = axis;
      const spin = [c + x * x * C, x * y * C - z * e, x * z * C + y * e, y * x * C + z * e, c + y * y * C, y * z * C - x * e, z * x * C - y * e, z * y * C + x * e, c + z * z * C];
      return { spin, tilt, mid: l.at, size: hidden ? Math.max(0, 1 - Math.max(0, k - .75) * 4) : 1, to: [at[0] + v[0] * T, k < 1 ? Math.max(floor, at[1] + v[1] * T - G * T * T) : floor, at[2] + v[2] * T] };
    }
    observeTopples(game, reduced) {
      if (this.towerGame !== game || this.towerRound !== game.round || this.towers.length > (game.topples || []).length) {
        // Falls of earlier rounds stay in the list; the chronicle tells how many belong to this one.
        const now = game.chronicle?.at?.(-1), own = now?.round === game.round ? (now.throws || []).reduce((n, t) => n + (t.topples?.length || 0), 0) : 0; 
        // The throw still under way is not in the chronicle yet, so what it has just brought down does not count as cleared.
        const before = game.aim && Number.isInteger(game.aim.falls) ? game.aim.falls : (game.topples || []).length; this.cleared = game.chronicle ? Math.max(0, before - own) : 0; if (this.towerRound !== game.round) this.oldCraters = now?.round === game.round && Number.isInteger(now.craters) ? now.craters : this.towerRound && this.cityPlots === game.plots ? game.craters.length : 0; this.towerGame = game; this.towerRound = game.round; this.towers = []; this.debrisKey = null; }
      (game.topples || []).forEach((live, i) => {
        // The engine's record with a corrected edge; its age and cells stay live.
        const q = this.towers[i]?.live === live ? this.towers[i].q : Object.assign(Object.create(live), { pivot: breakLine(game, live) }), t = this.towers[i] ??= i < this.cleared ? { mesh: null, settled: true, cleared: true } : { mesh: this.towerMesh(game, q), settled: false }; t.q = q; t.live = live; const after = q.age - q.duration; t.shown = Boolean(t.mesh) && !t.settled;
        if (t.shown && (after > 2.6 || reduced && after >= 0)) { this.breakUp(game, t); t.settled = true; t.shown = false; }
        if (!t.mesh && after >= 0) t.settled = true;
      });
      const key = this.towers.map(t => +t.settled + 2 * +(t.q.age >= t.q.duration)).join('') + (game.topples || []).length + '/' + this.cleared; if (key !== this.debrisKey) { this.debrisKey = key; this.closures = this.blockades(game); this.debris(game); return true; }
      return false;
    }
    /* Streets buried by a fallen house: the ground it covers, and on each street the stretch between two barriers. */
    blockades(game) {
      const areas = [], gates = []; for (const { q, cleared } of this.towers) {
        if (cleared || q.age < q.duration) continue; const { pivot: p, dir: d, height, width, angle } = q, reach = height * Math.sin(angle) + 6, w = width / 2 + 3, f = [p.x + d.x * reach, p.z + d.z * reach];
        areas.push({ x0: Math.min(p.x, f[0]) - (d.x ? 0 : w), x1: Math.max(p.x, f[0]) + (d.x ? 0 : w), z0: Math.min(p.z, f[1]) - (d.z ? 0 : w), z1: Math.max(p.z, f[1]) + (d.z ? 0 : w) });
      }
      const inside = (x, z, e = 0) => areas.some(a => x > a.x0 - e && x < a.x1 + e && z > a.z0 - e && z < a.z1 + e);
      for (const a of areas) for (const s of this.land.layout.streets) {
        const upright = Math.abs(s.uz) > .9; if (!upright && Math.abs(s.ux) < .9) continue; const c = upright ? s.x1 : s.z1, half = s.road / 2, [lo, hi, l0, l1] = upright ? [a.x0, a.x1, a.z0, a.z1] : [a.z0, a.z1, a.x0, a.x1];
        if (Math.min(hi, c + half) - Math.max(lo, c - half) < s.road * .28) continue; const from = upright ? s.z1 : s.x1, sign = upright ? Math.sign(s.uz) : Math.sign(s.ux), t = [(l0 - from) * sign, (l1 - from) * sign].sort((x, y) => x - y); if (t[1] < 0 || t[0] > s.length) continue;
        for (const [at, face] of [[t[0] - 15, -1], [t[1] + 15, 1]]) { const x = s.x1 + s.ux * at, z = s.z1 + s.uz * at; if (at > 4 && at < s.length - 4 && !inside(x, z, 2) && gates.length < 12 && !gates.some(g => Math.hypot(g.x - x, g.z - z) < 12)) gates.push({ x, z, ux: s.ux * face, uz: s.uz * face, half, wide: s.road > 20 }); }
      }
      return { key: areas.map(a => Object.values(a).map(Math.round)).join('|'), areas, gates };
    }
    // Striped barriers across the road with warning lamps, and a police car standing behind them.
    barrier(m, g, index) {
      const { x, z, ux, uz, half } = g, at = (along, across, y) => [x + ux * along - uz * across, y, z + uz * along + ux * across], n = Math.max(2, Math.floor(half * 2 / 7.5)), step = half * 2 / n;
      for (let i = 0; i < n; i++) {
        const a = -half + i * step + .7, b = a + step - 1.4, skew = (hash(index * 7 + i) - .5) * 1.6; m.surface(MAT.metal); for (const w of [a + .5, b - .5]) { m.line(at(-1.2 + skew, w, 1.1), at(skew, w, 5.2), .4, '#59686a'); m.line(at(1.2 + skew, w, 1.1), at(skew, w, 5.2), .4, '#59686a'); }
        m.surface(MAT.matte); for (let k = 0; k < 5; k++) for (const y of [3.1, 4.8]) m.line(at(skew, a + (b - a) * k / 5, y), at(skew, a + (b - a) * (k + 1) / 5, y), 1.05, k % 2 ? '#f3ead8' : '#cf4a33');
        m.surface(MAT.beacon, index * 40 + i * 90); const q = at(skew, a + .5, 6.1); m.blob(...q, .7, .7, .7, '#ffb02e', 6, 4);
      }
      this.police ??= vehicleModel('police'); const p = at(-10, g.wide ? half * .45 : half * .1, 1); m.surface(MAT.matte); m.appendMoved(this.police, p[0], p[1], p[2], Math.atan2(uz, -ux) + (index % 2 ? .35 : -.3)); g.light = [p[0], 7.6, p[2]];
      // A few onlookers stand behind the barrier for as long as the street is closed.
      this.onlookers ??= [0, 1, 2, 3, 4, 5].map(i => vehicleModel('walker', i)); for (let i = 0; i < 5; i++) {
        const h = hash(index * 13 + i * 3.7), k = hash(index * 7 + i * 5.3), w = (h - .5) * (half * 2 + 9), back = 4.5 + 12 * k * k;
        const [X, , Z] = at(back, w, 0), y = Math.abs(w) > half ? 3 : 1.1; m.appendMoved(this.onlookers[(i + index) % 6], X, y, Z, Math.atan2(-ux, -uz) + (k - .5) * .9, PERSON);
      }
      m.surface(MAT.matte);
    }
    // Where a section comes to rest and how it lies there.
    rest(game, t, c) {
      if (c.rest) return c.rest; const { pivot: p, dir: d, angle } = t.q, mid = [0, 1, 2].map(i => (c.lo[i] + c.hi[i]) / 2), at = this.swing(t.q, mid, angle), h = hash(c.id * 7.3 + t.q.id * 3.1), k = hash(c.id * 3.7 + 1.9);
      const x = at[0] + d.x * (h - .3) * 9 + d.z * (k - .5) * 12, z = at[2] + d.z * (h - .3) * 9 + d.x * (k - .5) * 12, blocked = game.terrainAt(x, 5, z) || game.gorillas.some(g => g.y < 30 && Math.hypot(g.x - x, g.z - z) < 26);
      // Thick pieces are crushed; the face that points up stays recognisable.
      const thick = Math.abs((c.hi[0] - c.lo[0]) * d.x + (c.hi[2] - c.lo[2]) * d.z) || 8;
      return c.rest = { at, to: [x, 3.6 + (h * 3), z], squash: Math.min(1, (5 + k * 6) / thick), yaw: (h - .5) * .9, tilt: (k - .5) * .55, size: blocked ? 0 : .82 + .2 * h, fall: Math.sqrt(Math.max(1, at[1] - 4) / 40) + h * .3 };
    }
    // Turns a point about the breaking edge.
    swing(q, v, a) { const { pivot: p, dir: d } = q, y = v[1] - p.y, f = (v[0] - p.x) * d.x + (v[2] - p.z) * d.z, c = Math.cos(a), s = Math.sin(a), F = f * c + y * s - f; return [v[0] + d.x * F, p.y + y * c - f * s, v[2] + d.z * F]; }
    // Writes the current pose of a tower into its output buffer.
    poseTower(game, t, reduced) {
      const { q, mesh: m } = t, a = q.angle * (Math.min(Math.max(0, q.age), q.duration) / q.duration) ** 2, after = q.age - q.duration, { pivot: p, dir: d } = q, c = Math.cos(a), s = Math.sin(a), F = m.f32, O = m.outF, N = m.i8, M = m.outN, turns = this.segments(t, q.age / q.duration);
      const moves = m.sections.map(g => {
        if (g.panel) return this.panelMove(game, t, g); if (after <= 0) return null;
        const r = this.rest(game, t, g), k = smoothstep(after / (r.fall + .25)), drop = Math.min(1, (after / r.fall) ** 2), e = k * r.yaw, i = k * r.tilt;
        return { r, k, flat: 1 - (1 - r.squash) * k, size: 1 - (1 - r.size) * smoothstep(after / .9), x: r.to[0] - r.at[0], z: r.to[2] - r.at[2], y: (r.to[1] - r.at[1]) * drop, ce: Math.cos(e), se: Math.sin(e), ci: Math.cos(i), si: Math.sin(i), lay: k * (Math.PI / 2 - q.angle) };
      });
      for (let i = 0; i < m.count; i++) {
        const f = i * 7, o = i * STRIDE, move = moves[m.part[i]];
        if (move?.spin) {
          const { spin: R, mid, size, to } = move, C = Math.cos(move.tilt), S = Math.sin(move.tilt), turned = (x, y, z) => { const u = x * d.x + z * d.z, G = u * C + y * S - u; x += d.x * G; z += d.z * G; y = y * C - u * S; return [R[0] * x + R[1] * y + R[2] * z, R[3] * x + R[4] * y + R[5] * z, R[6] * x + R[7] * y + R[8] * z]; };
          const v = turned(F[f] - mid[0], F[f + 1] - mid[1], F[f + 2] - mid[2]), n = turned(N[o + 12], N[o + 13], N[o + 14]); O[f] = to[0] + v[0] * size; O[f + 1] = Math.max(2.4, to[1] + v[1] * size); O[f + 2] = to[2] + v[2] * size; M[o + 12] = clamp(n[0], -127, 127); M[o + 13] = clamp(n[1], -127, 127); M[o + 14] = clamp(n[2], -127, 127); continue;
        }
        const T = turns[m.sections[m.part[i]].segment], { c, s } = T, y = F[f + 1] - p.y, u = (F[f] - p.x) * d.x + (F[f + 2] - p.z) * d.z, G = T.u + u * c + y * s - u;
        let X = F[f] + d.x * G + d.z * T.side, Y = p.y + T.y + y * c - u * s, Z = F[f + 2] + d.z * G + d.x * T.side; const nu = N[o + 12] * d.x + N[o + 14] * d.z, ny = N[o + 13], H = nu * c + ny * s - nu; let nx = N[o + 12] + d.x * H, nY = ny * c - nu * s, nz = N[o + 14] + d.z * H;
        if (move) {
          const g = move, r = g.r, x = (X - r.at[0]) * g.size, z = (Z - r.at[2]) * g.size, v = (Y - r.at[1]) * g.flat * g.size, T = v * g.ci - x * g.si, U = x * g.ci + v * g.si;
          X = r.at[0] + g.x * g.k + U * g.ce + z * g.se; Z = r.at[2] + g.z * g.k - U * g.se + z * g.ce; Y = Math.max(2.4, r.at[1] + g.y + T);
          const a0 = nx * g.ce + nz * g.se; nz = -nx * g.se + nz * g.ce; nx = a0;
        }
        O[f] = X; O[f + 1] = Y; O[f + 2] = Z; M[o + 12] = nx; M[o + 13] = nY; M[o + 14] = nz;
      }
      t.up = [d.x * s, c, d.z * s];
    }
    breakUp(game, t) { const q = t.q; t.q = Object.assign(Object.create(q), { age: q.duration + 9 }); this.poseTower(game, t); t.q = q; for (let o = 27; o < t.mesh.out.length; o += STRIDE) if (t.mesh.out[o - 3] >= MAT.facade) t.mesh.out[o] = 0; t.remains = t.mesh.out; }
    drawTowers(view) {
      for (const t of this.towers) if (t.shown) {
        const buffer = this.buffers.falling, gl = this.gl; gl.bindBuffer(gl.ARRAY_BUFFER, buffer.id); gl.bufferData(gl.ARRAY_BUFFER, t.mesh.out, gl.DYNAMIC_DRAW); buffer.count = t.mesh.count; buffer.parts = t.mesh.parts;
        this.set({ uUp: t.up }); this.drawSorted(buffer); this.set({ uUp: [0, 1, 0] });
      }
      if (this.buffers.debris.count) for (const run of this.debrisRuns) { this.set({ uUp: run.up }); this.bindMesh(this.buffers.debris); for (const p of run.parts) { this.use(FAMILY[p.bucket]); this.drawRange(run.start + p.first, p.count); } this.set({ uUp: [0, 1, 0] }); }
    }
    // Rubble that stays for the whole round: crushed storeys plus slabs, panels, steel and glass of every size.
    debris(game) {
      const m = this.scratch.clear(), palette = palettes[game.district?.id] || palettes.downtown; // Where a house fell in an earlier round the street has been cleared since; what is left lies along the kerbs.
      for (const t of this.towers) if (t.settled) this.heap(game, m, t.q, palette[game.buildings[t.q.building]?.color] || palette[0], t.cleared);
      this.closures?.gates.forEach((g, i) => this.barrier(m, g, i));
      const pile = m.bucketed(LAYERS, layer => layer), runs = [{ start: 0, parts: pile.parts, up: [0, 1, 0] }], list = [pile.bytes]; let at = m.count;
      for (const t of this.towers) if (t.remains) { runs.push({ start: at, parts: t.mesh.parts, up: t.up, tower: t }); list.push(t.remains); at += t.mesh.count; }
      const all = new Uint8Array(at * STRIDE); let o = 0; for (const bytes of list) { all.set(bytes, o); o += bytes.length; }
      const gl = this.gl, q = this.buffers.debris; gl.bindBuffer(gl.ARRAY_BUFFER, q.id); gl.bufferData(gl.ARRAY_BUFFER, all, gl.STATIC_DRAW); q.count = at; this.debrisRuns = runs;
    }
    // A place on the carriageway moves to the nearer kerb; null where the diggers left nothing.
    aside(x, z, h) {
      for (const s of this.land.layout.streets) {
        const t = (x - s.x1) * s.ux + (z - s.z1) * s.uz, w = (z - s.z1) * s.ux - (x - s.x1) * s.uz, half = s.road / 2; if (t < -2 || t > s.length + 2 || Math.abs(w) > half + 1) continue;
        if (h > .55 || this.land.layout.streets.some(o => { if (o === s) return false; const a = (x - o.x1) * o.ux + (z - o.z1) * o.uz, b = (z - o.z1) * o.ux - (x - o.x1) * o.uz; return a > -4 && a < o.length + 4 && Math.abs(b) < o.road / 2 + 3; })) return null;
        const to = (w < 0 ? -1 : 1) * (half - .6 + h * 2.6) - w; return [x - s.uz * to, z + s.ux * to];
      }
      return [x, z];
    }
    heap(game, m, q, tone, cleared = false) {
      const { pivot: p, dir: d, height, width, count } = q, n = clamp(count * .45, 60, 280) * (cleared ? .8 : 1), pale = blend(tone, '#efe6cd', .4), tones = [tone, shade(tone, .8), pale, '#b8ae9a', '#9d9789', '#a9643f'], reach = height + Math.max(0, p.y * .15);
      for (let i = 0; i < n; i++) {
        const h = hash(i * 3.1 + q.id * 17), k = hash(i * 7.7 + q.id * 5), f = -6 + (reach + 16) * Math.pow(h, .85), w = (k - .5) * (width + 14) * (.8 + .35 * hash(i)), place = cleared ? this.aside(p.x + d.x * f + d.z * w, p.z + d.z * f + d.x * w, hash(i * 2.3)) : [p.x + d.x * f + d.z * w, p.z + d.z * f + d.x * w]; if (!place) continue; const [x, z] = place;
        if (game.terrainAt(x, 4, z)) continue; if (this.land.basins.some(b => x > b.x0 && x < b.x1 && z > b.z0 && z < b.z1)) continue;
        const heap = 1 - Math.min(1, Math.abs(k - .5) * 1.7), y = 3.2 + heap * (2 + 5 * hash(i * 9)) * (cleared ? .45 : 1), size = i % 9 === 0 && !cleared ? 7 + h * 6 : 1.4 + 4.6 * hash(i * 13) ** 2, yaw = h * 40, tilt = (hash(i * 5) - .5) * 1.5, kind = i % 8; m.surface(MAT.matte, 0, 40 + k * 60);
        if (kind === 1) { m.shard(x, y, z, size * 1.7, size * 1.2, .9, yaw, Math.PI / 2 + tilt * .4, k * 3, { color: '#b8ae9a', back: '#8f8676', core: '#988d7b', rough: .5, soot: 40 }); m.surface(MAT.metal); for (let r = 0; r < 3; r++) { const a = yaw + r * .5; m.line([x + Math.cos(a) * size * .6, y, z - Math.sin(a) * size * .6], [x + Math.cos(a) * (size + 3), y + 1.5 + r, z - Math.sin(a) * (size + 3)], .3, '#8d5a3e'); } }
        else if (kind === 2) { m.surface(MAT.glass); m.chunk(x, y + .6, z, 1.6 + k * 2, .16, 1 + h * 1.6, yaw, tilt * .5, '#a9cdd0'); }
        else if (kind === 3 || kind === 6 && size > 3) m.shard(x, y + size * .15, z, size * 1.5, size * 1.1, 1.1, yaw, -Math.PI / 2 + tilt * .7, k * 3, { mat: MAT.facade + styles.indexOf(styleOf(game.buildings[q.building])), color: tone, seed: game.buildings[q.building].seed || 0, side: i % 4, uv: [(i % 6) * 8, 8 + (i % 9) * 8], rough: .5, soot: 40 + k * 50 });
        else if (kind === 4) { m.surface(MAT.metal); m.line([x, 3.4, z], [x + Math.cos(yaw) * size * 2, y + 1 + size * k, z + Math.sin(yaw) * size * 2], .7, '#7a6c61'); }
        else m.lump(x, y - size * .2, z, size * .6, size * .42, size * .5, shade(tones[i % 6], .7), tones[i % 6], 5, 3);
      }
      // Beneath it all a continuous bed of broken masonry, highest along the middle.
      const wet = (x, z) => this.land.basins.some(b => x > b.x0 && x < b.x1 && z > b.z0 && z < b.z1), rows = Math.max(2, Math.round(reach / 17)), lanes = Math.max(2, Math.round(width / 17)), building = game.buildings[q.building], skin = MAT.facade + styles.indexOf(styleOf(building)); m.surface(MAT.matte, 0, 50);
      for (let i = 0; i <= rows; i++) for (let k = 0; k < lanes; k++) {
        const h = hash(i * 7.1 + k * 3.3 + q.id), f = (i + h * .5) * reach / rows, w = ((k + .5) / lanes - .5) * (width + 6), x = p.x + d.x * f + d.z * w, z = p.z + d.z * f + d.x * w; if (game.terrainAt(x, 4, z) || wet(x, z) || cleared && (this.aside(x, z, 0)?.[0] !== x || this.aside(x, z, 0)?.[1] !== z)) continue;
        // Swept together it is a low bank of grit with plates and beams sticking out.
        if (cleared) { m.lump(x, 2.2, z, 7 + h * 4, 1.2 + 1.8 * h, 6 + (1 - h) * 4, shade('#8d8374', .62), '#958b7b', 9, 3); for (let e = 0; e < 4; e++) { const a = hash(h * 71 + e * 3.7), g = hash(a * 53); m.shard(x + (a - .5) * 13, 3.4 + g * 1.6, z + (g - .5) * 11, 3 + a * 4, 2 + g * 3, .9, a * 6.3, .5 + g * 1.3, a * 2, e % 2 ? { color: '#b7ae9c', n: 5, rough: .5, soot: 14 } : { mat: skin, color: tone, seed: building.seed || 0, side: e, uv: [e * 8, 16 + i % 5 * 8], n: 5, rough: .5, soot: 20 }); } m.surface(MAT.matte, 0, 30); continue; }
        m.lump(x, 2.2, z, 10 + h * 5, 2.2 + 3.4 * h * (1 - Math.abs(w) / (width + 6)), 10 + (1 - h) * 5, shade('#9d9282', .62), i % 2 ? '#a89d8b' : blend(tone, '#a89d8b', .6), 9, 4);
      }
      // Whole pieces of front, a storey or two high, still lean in the heap.
      const design = designOf(building), form = FORM[design.body]; for (let i = 0; i < 4 + rows; i++) {
        const h = hash(i * 11.3 + q.id * 3), k = hash(i * 4.9 + q.id), f = 6 + (reach - 14) * (i + h) / (4 + rows), w = (k - .5) * width * .9, x = p.x + d.x * f + d.z * w, z = p.z + d.z * f + d.x * w, high = 9 + h * 8, broad = 10 + k * 10; if (cleared && (i % 2 || this.aside(x, z, 0)?.[0] !== x || this.aside(x, z, 0)?.[1] !== z) || game.terrainAt(x, 4, z) || wet(x, z) || game.gorillas.some(g => g.y < 30 && Math.hypot(g.x - x, g.z - z) < 24)) continue;
        m.shard(x, 3 + high * .26, z, broad, high, 1.3, Math.atan2(d.x, d.z) + (h - .5) * 1.7, (i % 2 ? -1 : 1) * (.5 + k * .6), (k - .5) * .5, { mat: skin, color: tone, seed: building.seed || 0, side: i % 4 + 4 * form, uv: [(i % 5) * 8, 16 + (i % 6) * 8], n: 8, rough: .34, soot: 26, core: '#a08c74' });
      }
      // Cars that could not get away.
      if (cleared) { m.surface(MAT.matte); return; } const wreck = [0, 1, 2].map(i => vehicleModel(i === 1 ? 'van' : 'car', i, true)); let cars = 0; for (const s of this.land.layout.streets) for (let a = 12; a < s.length && cars < 5; a += 23) {
        const h = hash(a * 1.7 + q.id), x = s.x1 + s.ux * a - s.uz * (h - .5) * s.road * .6, z = s.z1 + s.uz * a + s.ux * (h - .5) * s.road * .6, f = (x - p.x) * d.x + (z - p.z) * d.z, w = (x - p.x) * d.z + (z - p.z) * d.x; if (f < 8 || f > reach || Math.abs(w) > width / 2 || h < .3) continue;
        const start = m.count; m.appendMoved(wreck[cars % 3], x, 0, z, h * 6.3); for (let i = start; i < m.count; i++) { const o = i * 7 + 1; m.f32[o] = 2.6 + m.f32[o] * (.42 + .4 * hash(Math.round(m.f32[o - 1]) + h)); m.u8[i * STRIDE + 26] = 70; } cars++;
      }
      m.surface(MAT.matte);
    }

    /* ---- Free sight ---- */
    // Houses whose cells lie between the eye and a place.
    between(game, eye, to) {
      const d = to.map((v, i) => v - eye[i]), l = Math.hypot(...d), list = [];
      game.buildings.forEach((b, index) => {
        let t0 = 0, t1 = 1 - 7 / Math.max(8, l); for (const [o, v, a, c] of [[eye[0], d[0], b.x, b.x + b.width], [eye[1], d[1], 0, b.ny * CELL], [eye[2], d[2], b.z, b.z + b.depth]]) { if (Math.abs(v) < 1e-6) { if (o < a || o > c) return; continue; } const m = (a - o) / v, n = (c - o) / v; t0 = Math.max(t0, Math.min(m, n)); t1 = Math.min(t1, Math.max(m, n)); }
        for (let t = t0; t < t1; t += 4 / l) if (occupied(b, Math.floor((eye[0] + d[0] * t - b.x) / CELL), Math.floor((eye[1] + d[1] * t) / CELL), Math.floor((eye[2] + d[2] * t - b.z) / CELL))) { list.push(index); return; }
      });
      return list;
    }
    // Whatever still hides the action turns to glass for as long as it is in the way.
    fadeHouses(game, eye, elapsed, reduced) {
      this.fades ??= new Map(); if (this.fadeGame !== game || this.fadeRound !== game.round) { this.fadeGame = game; this.fadeRound = game.round; this.fades.clear(); }
      const points = [], shot = game.phase === 'flying' && game.shot; this.hotspot = null;
      if (shot) points.push([shot.x, shot.y, shot.z]); const riding = shot && this.camera.riding; if (riding) { const f = game.gorillas[1 - game.turn]; points.push([f.x, f.y + 20, f.z]); } else if (shot && this.camera.chase?.plan) points.push(this.camera.chase.plan.at);
      const hit = game.phase === 'impact' && game.impact || this.camera.chase?.hit; if (hit && Number.isFinite(hit.x) && hit.type !== 'out') { points.push([hit.x, hit.y, hit.z]); this.hotspot = hit; }
      for (const { q } of this.towers) if (q.age < q.duration + 4.5) { const { pivot: p, dir: d, height: h } = q, a = q.angle * Math.min(1, q.age / q.duration) ** 2, low = q.age > q.duration; for (const f of [.15, .5, .85]) points.push([p.x + d.x * Math.sin(a) * h * f, low ? 8 : Math.max(8, p.y + Math.cos(a) * h * f), p.z + d.z * Math.sin(a) * h * f]); }
      if (game.phase === 'aiming' && !this.camera.chase && !this.camera.transition) { const g = game.gorillas[game.turn]; points.push([g.x, g.y + 16, g.z]); }
      const hide = new Set(points.flatMap(p => this.between(game, eye, p)));
      // The film ends on the winner's roof: nothing may take that house away from under the feet.
      if (this.reel) for (const g of game.gorillas) { const home = game.buildings.findIndex(b => g.x >= b.x && g.x <= b.x + b.width && g.z >= b.z && g.z <= b.z + b.depth); hide.delete(home); }
      // A neighbour that fills the foreground while someone aims dissolves almost entirely; checked a few times a second.
      if (game.phase !== 'aiming' || this.camera.chase || this.jump) this.walls = null; else if (!this.walls || reduced || Math.abs(this.clock - this.walls.at) > 180) this.walls = { at: this.clock, list: this.camera.transition ? this.walls?.list || [] : [...foreground(game, this.camera.pose, this.width, this.height, .08)].filter(([i, share]) => share > (this.fades.has(i) ? .09 : .12)).map(([i]) => i) };
      for (const i of this.walls?.list || []) hide.add(i); const glass = game.phase === 'aiming' && !this.camera.chase ? .5 : .24, rate = reduced ? 1 : 1 - Math.exp(-elapsed * .022);
      for (const i of hide) if (!this.fades.has(i)) this.fades.set(i, 1);
      for (const [i, v] of this.fades) { const goal = this.walls?.list.includes(i) ? .1 : hide.has(i) ? glass : 1, n = v + (goal - v) * rate; if (goal === 1 && n > .985) this.fades.delete(i); else this.fades.set(i, n); }
    }
    drawFaded(view) {
      if (!this.fades?.size) return; const gl = this.gl, list = this.visible([...this.fades.keys()].map(i => this.slots[i]).filter(Boolean), view).reverse(); if (!list.length) return;
      // First only the depth, so that no inner wall shines through the glass.
      gl.colorMask(false, false, false, false); this.drawHouses(list); gl.colorMask(true, true, true, true); gl.depthFunc(gl.LEQUAL);
      for (const s of list) { this.set({ uFade: this.fades.get(this.slots.indexOf(s)) }); this.drawHouses([s]); }
      this.set({ uFade: 1 }); gl.depthFunc(gl.LESS);
    }

    /* ---- Light ---- */
    /* Light of the hour the game stands at, or of the one a time lapse or a film shows: `showHour` may run past 24,
       `showWeather` = { from, to, k } fades one weather into another. Only uniforms change, never a mesh. */
    observeLight(game) {
      const hour = Number.isFinite(this.showHour) ? (this.showHour % 24 + 24) % 24 : game.dayHour, w = this.showWeather, key = `${hour}|${w ? `${w.from}>${w.to}@${w.k}` : game.weather}|${game.round}`; if (this.lightPlots === game.plots && this.lightKey === key) return false;
      const at = weather => daylight(Object.create(game, { dayHour: { value: hour }, weather: { value: weather } })), light = this.nightGrade(w ? this.blendLight(at(w.from), at(w.to), clamp(w.k, 0, 1)) : at(game.weather));
      this.lightPlots = game.plots; this.lightKey = key; this.light = light; this.palette = this.sky?.palette(light); this.lit = light.ambient.map((v, i) => v + light.direct[i] * .55 + light.artificial * [.10, .07, .05][i]); return this.shadowDue = true;
    }
    // By night the city itself lights the haze and the clouds above it; people stay up later here than elsewhere.
    nightGrade(l) {
      const k = l.artificial * (.35 + .65 * l.night), add = (c, to, f) => c.map((v, i) => v + to[i] * f); if (!(k > 0)) return l;
      // Under rain clouds the glow of the city stays cool, otherwise everything turns the same brown.
      const wet = clamp(l.weather.wet, 0, 1) * k, cool = c => c.map((v, i) => v * (1 + ([.74, .94, 1.28][i] - 1) * wet));
      return { ...l, ambient: cool(add(l.ambient, [.19, .205, .25], k)), sky: cool(l.sky), fog: cool(add(l.fog, [.115, .095, .100], k * (1 - .25 * l.weather.grey) * (1 - .25 * wet))), windowRate: Math.max(l.windowRate, .42 * k) };
    }
    blendLight(a, b, k) {
      if (typeof a === 'number' && typeof b === 'number') return a + (b - a) * k; if (Array.isArray(a)) return a.map((v, i) => this.blendLight(v, b[i], k));
      if (a && typeof a === 'object') return Object.fromEntries(Object.keys(b).map(i => [i, this.blendLight(a[i], b[i], k)])); return k < .5 ? a : b;
    }
    // The two fires that burn brightest light up the fronts around them by night; they flicker, unless motion is reduced.
    fireLight(game) {
      const t = this.windowTime || 0, fires = this.light.artificial > .02 ? this.smoulder(game).filter(s => s.burning).slice(-2) : []; return [0, 1].map(i => { const s = fires[i]; return s ? [s.x, s.y + 9, s.z, (1.0 + .16 * Math.sin(t * 11 + i * 2) + .10 * Math.sin(t * 23 + i)) * clamp(s.strength + .35, .6, 1.4)] : [0, 0, 0, 0]; });
    }
    /* Searchlights: two or four beams from roofs around the city. They rest on what `searchlights` names, a point or a
       list of points; on the winner at the end of a match; otherwise they wander over the sky, faintly, once fires burn. */
    searchBeams(batch, game, view, reduced) {
      const dark = this.light.artificial * (.25 + .75 * this.light.night) * (1 - smoothstep(((this.reel?.aloft ?? 0) - 4.4) / 1.4)); if (dark < .02 || !this.reel?.ship && dark < .2) return; const fx = window.GorillaEffects3D, t = reduced ? 0 : this.windowTime || 0;
      let aim = this.searchlights; if (!aim && game.phase === 'matchOver' && Number.isInteger(game.winner)) { const g = game.gorillas[game.winner]; aim = [g.x, g.y + 12, g.z]; } const goals = aim ? Array.isArray(aim[0]) ? aim : [aim] : null; if (!goals && !(this.smokes || []).some(s => s.burning)) return;
      // They stand on roofs: for a goal on lower ones all around it, so that the beams rise, otherwise at two ends of the city.
      const { left, right, back, front } = this.land.bounds, first = goals?.[0], key = `${game.plots[0]?.seed}|${game.revision}|${first?.map(Math.round)}`; if (this.postsKey !== key && !(this.reel?.ship?.flying && this.posts)) {
        this.postsKey = key; const roofs = game.buildings.filter(b => b.player === undefined && !b.landmark && occupied(b, 0, b.ny - 1, 0)).map(b => [b.x + 4, b.height + 4, b.z + 4]), [cx, cz] = first ? [first[0], first[2]] : [(left + right) / 2, (back + front) / 2];
        this.posts = [.6, 3.7, 2.2, 5.3].slice(0, goals ? 4 : 2).map((a, i) => { const r = first ? 170 + i * 22 : (right - left) * .36, x = cx + Math.cos(a) * r, z = cz + Math.sin(a) * r, cost = p => Math.hypot(p[0] - x, p[2] - z) + (first ? Math.max(0, p[1] - first[1] + 45) * 3 : -p[1] * .3); return roofs.reduce((o, p) => !o || cost(p) < cost(o) ? p : o, null) || [x, 6, z]; });
        // Two more sweep the sky above the winner.
        if (goals) this.posts.push(this.posts[1], this.posts[2]);
      }
      this.posts.forEach((from, i) => {
        const goal = i < 4 ? goals?.[i % goals.length] : null;
        let to; if (goal) { const sway = 5 * Math.sin(t * .9 + i * 1.7), d = goal.map((v, k) => v + (k === 0 ? sway : k === 2 ? -sway * .6 : 12) - from[k]), l = Math.hypot(...d) || 1; to = from.map((v, k) => v + d[k] * (1 - 12 / l)); if (!i && !this.reel?.ship) { batch.flat(goal[0], goal[1] - 10.4, goal[2], 24, [1, .97, .86], .55 * dark, { add: 1, kind: fx.KIND.dot }); batch.puff(goal[0], goal[1] + 16, goal[2], 40, [.92, .95, 1], .13 * dark, { add: 1, kind: fx.KIND.glow }); } }
        else { const a = i * 2.4 + Math.sin(t * .11 + i * 2) * 1.5, tilt = .62 + .22 * Math.sin(t * .17 + i); to = [from[0] + Math.cos(a) * Math.cos(tilt) * 620, from[1] + Math.sin(tilt) * 620, from[2] + Math.sin(a) * Math.cos(tilt) * 620]; }
        batch.beam(from, to, 2, goal ? 15 : 40, view.eye, [.90, .95, 1], (goal ? .50 : goals ? .44 : .34) * dark); if (goal) batch.beam(from, to, .8, 6, view.eye, [1, 1, 1], .30 * dark); if (i < 4) batch.puff(...from, 9, [.95, .98, 1], .7 * dark, { add: 1, kind: fx.KIND.glow });
      });
    }
    // Balloons fly by day and in good weather, the plane while its banner can be read; the zeppelin only stays down in fog.
    airborne(game, a) {
      // Nothing decorative may hang right in front of the lens.
      if (this.lens && Math.hypot(...a.pose.map((v, i) => v - this.lens[i])) < (a.kind === 'skyship' ? 300 : 190)) return false;
      const hour = game.dayHour ?? 12, sky = game.weather; if (a.kind === 'skyship') return !['fog', 'storm', 'sand'].includes(sky); if (['rain', 'fog', 'snow', 'storm', 'sand'].includes(sky)) return false; return a.kind === 'plane' ? hour > 7 && hour < 20 : hour > 5.5 && hour < 21;
    }
    /* Nobody just stands about on a roof: people are up there where there is a terrace, two at each of its tables and facing
       each other. In rain, snow and late at night the tables are empty. */
    seated(game, a) {
      const slot = this.slots?.[a.building], spot = slot?.terrace, hour = game.dayHour ?? 12; if (!spot || a.seat > 3 || ['rain', 'snow', 'frost', 'storm', 'sand'].includes(game.weather) || game.district?.id === 'arctic' || hour < 8 || hour > 23) return false;
      const key = spot.join('|'); if (a.table !== key) {
        const [tx, tz] = a.seat < 2 ? [4, 4] : [11.5, 11], side = a.seat % 2 ? 1 : -1; a.table = key;
        a.home = [spot[0] + tx + side * 2.7, a.house.height + .5, spot[1] + tz - side * .7]; a.pose = [...a.home]; a.rest = a.heading = Math.atan2(-side * 2.7, side * .7);
      }
      return game.terrainAt(a.pose[0], a.house.height - 2, a.pose[2]);
    }
    applyLighting(game) {
      this.observeLight(game); const [uFire0, uFire1] = this.fireLight(game); this.set({ uFire0, uFire1 });
      const b = cityBounds(game), l = this.light, w = l.weather;
      this.center = [(b.left + b.right) / 2, 0, (b.back + b.front) / 2]; this.haze = [760 * w.haze, 3300 * w.haze, 1, w.mist]; this.setActorLights(game.gorillas, l);
      // Keep the actor readable at night without washing out the bright dusk transition.
      const dusk = clamp((l.windowRate - .25) / .75, 0, 1);
      this.set({ uLightMatrix: this.lightMatrix, uSun: l.direction, uAmbient: l.ambient, uDirect: l.direct, uFog: l.fog, uSky: l.sky, uGlow: this.palette.glow, uCenter: this.center, uHaze: this.haze, uMist: this.mist = [w.mist, clamp(this.camera.pose.distance * .74, 130, 900), 62], uHeightMap: this.heightFrame, uArtificial: l.artificial, uWet: w.wet, uSnow: w.snow || 0, uCloudShade: w.grey > .3 ? .25 : .8,
        uDark: this.blackouts(game), uActorGlow: .06 + l.artificial * (.18 + .20 * (1 - dusk)), uTime: this.windowTime || 0, uWake: this.life?.wake(l.artificial) || [0, 0, 0, 0], uWindowRate: l.windowRate, uSeed: l.seed, uBreeze: [game.wind * .13 + .3, game.windZ * .13], uShadowEnabled: this.shadowsAvailable ? 1 : 0, uShadowSize: this.shadowSize || 1 });
    }
    bindTextures() {
      const gl = this.gl; [this.shadowTexture, this.sky.noise, this.heightTexture, this.sky.wall, this.sky.floor, this.sky.dice, this.landTexture].forEach((t, i) => { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, t || null); }); gl.activeTexture(gl.TEXTURE0);
    }
    setActorLights(gorillas, light = this.light) {
      const dusk = clamp(((light?.windowRate ?? 0) - .25) / .75, 0, 1), strength = .95 + .4 * (1 - dusk);
      this.set(Object.fromEntries(gorillas.map((g, i) => [`uActorLight${i}`, [g.x, g.y + 18, g.z, g.alive ? strength : 0]])));
    }
    setExplosionLight(hit, reduced) {
      const flash = explosionLight(hit, reduced), strength = flash.strength * (.55 + .45 * (this.light?.artificial || 0));
      this.flash = [hit?.x || 0, hit?.y || 0, hit?.z || 0, strength]; this.flashRadius = flash.radius; this.set({ uFlash: this.flash, uFlashRadius: flash.radius });
    }
    setBananaLight(shot) { this.set({ uBananaLight: [shot?.x || 0, shot?.y || 0, shot?.z || 0, shot ? (shot.charged ? .85 : .55) : 0] }); }

    /* ---- Life ---- */
    /* Power fails around the last hits: the plot that was struck and the one next to it, as long as the round lasts.
       It follows from the craters alone, so a reload shows the same dark blocks. New ones flicker before they go out. */
    blackouts(game) {
      const last = game.craters.at(-1), entry = game.chronicle?.at(-1), old = entry?.round === game.round && Number.isInteger(entry.craters) ? entry.craters : this.oldCraters || 0, key = `${game.round}|${game.craters.length - old}|${last ? [last.x, last.y, last.z] : ''}|${this.closures?.key || ''}|${game.plots[0]?.seed}`; if (this.darkKey !== key || this.darkGame !== game) {
        const known = this.darkGame === game && this.darkRound === game.round ? this.dark : null; this.darkKey = key; this.darkGame = game; this.darkRound = game.round; const list = [], inside = (r, x, z) => x > r[0] && x < r[2] && z > r[1] && z < r[3];
        const add = r => { if (list.length < 4 && !list.some(o => o[0] <= r[0] && o[1] <= r[1] && o[2] >= r[2] && o[3] >= r[3])) list.push(r); }, plot = (x, z, e) => game.plots.find(p => p.kind !== 'water' && x > p.x - e && x < p.x + 72 + e && z > p.z - e && z < p.z + 72 + e), rect = (p, q = p) => [Math.min(p.x, q.x) - 6, Math.min(p.z, q.z) - 6, Math.max(p.x, q.x) + 78, Math.max(p.z, q.z) + 78];
        for (const a of this.closures?.areas || []) { const p = plot((a.x0 + a.x1) / 2, (a.z0 + a.z1) / 2, 20); if (p) add(rect(p)); }
        for (const c of game.craters.slice(old).slice(-9).reverse()) { const p = plot(c.x, c.z, 7); if (!p || c.y < 3 || list.some(r => inside(r, c.x, c.z))) continue; const next = game.plots.filter(q => q !== p && q.kind !== 'water' && (Math.abs(q.x - p.x) < 4 || Math.abs(q.z - p.z) < 4)).sort((a, b) => Math.hypot(a.x + 36 - c.x, a.z + 36 - c.z) - Math.hypot(b.x + 36 - c.x, b.z + 36 - c.z))[0]; add(next && Math.hypot(next.x - p.x, next.z - p.z) < 130 ? rect(p, next) : rect(p)); }
        this.dark = list.map(r => ({ r, at: known ? known.find(o => o.r.join() === r.join())?.at ?? this.clock : -9e9 }));
      }
      const out = []; for (let i = 0; i < 4; i++) { const d = this.dark[i], age = d ? (this.clock - d.at) / 1000 : 0; out.push(...(d && (age > 1.5 || age > .35 && Math.sin(age * 31) + Math.sin(age * 13) > -.2) ? d.r : [9e5, 9e5, 9e5, 9e5])); } return out;
    }
    drawAmbient(game, reduced) {
      if (this.ambientGame !== game || this.ambientRound !== game.round) {
        this.ambientGame = game; this.ambientRound = game.round; this.life = new StreetLife(game); this.ambientModels ??= new Map(); this.ambientTime = null; this.ambientMesh ??= new Mesh(16384);
      }
      if (this.life.closures?.key !== this.closures?.key) { this.life.close(this.closures); this.ambientTime = null; }
      const actors = this.life.update(this.clock, reduced); this.clearRubble();
      // While everything stands still, daylight, weather, damage and the place of the camera still decide who is there.
      const scene = !reduced ? '' : [game.dayHour, game.weather, game.revision, ...(this.lens || []).map(v => Math.round(v / 10))].join('|');
      if (this.ambientTime !== this.life.time || this.ambientScene !== scene) {
        this.ambientTime = this.life.time; this.ambientScene = scene; const m = this.ambientMesh.clear();
        for (const a of actors) {
          if (a.kind === 'bird') { if (!this.lens || Math.hypot(...a.pose.map((v, i) => v - this.lens[i])) > 170) this.bird(m, a); continue; }
          if (a.buried || a.inside || a.sky && !this.airborne(game, a)) continue; const at = a.pose; if (a.kind === 'guest' && !this.seated(game, a)) continue;
          // Under a bridge a launch cannot be seen.
          if (a.kind === 'launch' && !game.plots.some(p => p.kind === 'water' && a.pose[0] > p.x + 4 && a.pose[0] < p.x + 68 && a.pose[2] > p.z + 4 && a.pose[2] < p.z + 68)) continue;
          const walker = a.kind === 'walker' || a.kind === 'guest' || a.kind === 'crowd', key = walker ? `walker${a.tone}` : a.kind === 'car' || a.kind === 'van' ? a.kind + Math.floor(a.phase * 7) % 5 : a.sky ? a.kind + a.tone : a.kind;
          if (!this.ambientModels.has(key)) this.ambientModels.set(key, vehicleModel(walker ? 'walker' : a.kind, Number(key.slice(walker ? 6 : a.kind.length)) || 0));
          const bob = ['boat', 'sailboat', 'ferry', 'launch'].includes(a.kind) ? Math.sin(this.life.time * .9 + a.phase) * (a.kind === 'launch' ? .2 : .5) : a.kind === 'walker' ? Math.abs(Math.sin(this.life.time * (4 + a.panic * 9) + a.phase * 9)) * (.18 + a.panic * .5) : a.kind === 'crowd' ? Math.abs(Math.sin(this.life.time * (a.running ? 13 : 3) + a.phase * 9)) * (a.running ? .9 : .25) : a.kind === 'guest' ? Math.max(0, Math.sin(this.life.time * 9 + a.phase)) * a.panic : 0;
          m.appendMoved(this.ambientModels.get(key), at[0], at[1] + bob, at[2], a.heading, walker ? PERSON : { skyship: 1.9, plane: 1.5, balloon: 1.25 }[a.kind] || 1);
          if (a.kind === 'digger') this.digger(m, a);
          if (a.kind === 'heli') { const w = this.life.time * 26, [x, y, z] = a.pose, c = Math.cos(a.heading), s = Math.sin(a.heading); m.surface(MAT.metal); for (const k of [0, Math.PI / 2]) m.line([x - Math.cos(w + k) * 13, y + 9.6, z - Math.sin(w + k) * 13], [x + Math.cos(w + k) * 13, y + 9.6, z + Math.sin(w + k) * 13], 1.2, '#dfe5e0'); m.line([x - s * 16 + c, y + 5 - Math.sin(w) * 3, z - c * 16 - s], [x - s * 16 + c, y + 5 + Math.sin(w) * 3, z - c * 16 - s], .6, '#39474a'); m.surface(MAT.matte); }
          if (a.braking && a.pace < .6 && a.kind !== 'tram') { m.surface(MAT.glow); const c = Math.cos(a.heading), s = Math.sin(a.heading), l = a.kind === 'bus' ? 11.8 : a.kind === 'van' ? 7.3 : 6.5; for (const w of [-2.2, 2.2]) m.box(a.pose[0] - s * l + c * w - .5, a.pose[1] + 2, a.pose[2] - c * l - s * w - .5, 1, 1, 1, '#ff5a3c', 63, 1); if (a.alarmed && Math.sin(this.life.time * 9 + a.phase * 5) > 0) for (const L of [-l + .4, l - .4]) for (const w of [-3.1, 3.1]) m.box(a.pose[0] + s * L + c * w - .65, a.pose[1] + 2.6, a.pose[2] + c * L - s * w - .65, 1.3, 1.1, 1.3, '#ffb02e', 63, 1); m.surface(MAT.matte); }
          if ((a.panic > .3 && (a.kind === 'walker' || a.kind === 'crowd')) || (a.kind === 'guest' && a.panic > .2)) { const c = Math.cos(a.heading), s = Math.sin(a.heading), f = Math.sin(this.life.time * 14 + a.phase * 20) * .5, z = PERSON; m.surface(MAT.matte); for (const w of [-1.2, 1.2]) m.line([at[0] + c * w * z, at[1] + 4.4 * z, at[2] - s * w * z], [at[0] + (c * w * 1.5 + s * f) * z, at[1] + 7.2 * z, at[2] + (c * f - s * w * 1.5) * z], .5 * z, '#dfb58d'); }
        }
        for (const b of game.buildings) if (b.landmark === 'garden' && secondLandmark(b) && whole(b)) bigWheel(m, b.x + b.width / 2, b.height + 29, b.z + b.depth / 2, this.life.time * .16);
        for (const [x, y, z] of this.land?.turbines || []) for (let k = 0; k < 3; k++) { const a = this.life.time * .9 + k * 2.094 + x; m.surface(MAT.matte); m.line([x, y + 75, z + 5], [x + Math.sin(a) * 37, y + 75 + Math.cos(a) * 37, z + 5], 2.4, '#eeece2', .5); }
        if (this.wonders && !this.reel) { this.wonders.game = game; this.wonders.draw(m, this.life.time, this.lens); }
        this.upload(this.buffers.ambient, m);
      }
      // Cars carry their own light, also through a dark block.
      const dark = this.globals.uDark; this.set({ uDark: NO_DARK }); this.drawMesh(this.buffers.ambient); this.set({ uDark: dark });
    }
    // Cab and arm of the digger: into the rubble, up, round to the lorry and back, one load every six seconds.
    digger(m, a) {
      const work = this.life.digging, k = work ? work / 6 % 1 : 0, face = Math.atan2(a.goal[0] - a.pose[0], a.goal[2] - a.pose[2]), away = smoothstep((k - .34) / .2) * (1 - smoothstep((k - .74) / .2)), turn = work ? face + away * 2.5 : a.heading, low = work ? smoothstep(k / .12) * (1 - smoothstep((k - .2) / .14)) : 0;
      this.ambientModels.has('diggertop') || this.ambientModels.set('diggertop', vehicleModel('diggertop')); m.appendMoved(this.ambientModels.get('diggertop'), ...a.pose, turn, 1);
      const s = Math.sin(turn), c = Math.cos(turn), at = (f, y) => [a.pose[0] + s * f + c * 1.3, a.pose[1] + y, a.pose[2] + c * f - s * 1.3], elbow = at(9 - low, 13 - low * 3), wrist = at(16.5 + low * 2.5, 7.5 - low * 5);
      m.surface(MAT.metal); m.line(at(2.6, 4.6), elbow, 1.5, '#e3a62f'); m.line(elbow, wrist, 1.2, '#e3a62f'); m.chunk(wrist[0], wrist[1] - 1.4, wrist[2], 3.6, 2.6, 3, turn, .3, '#4b5557'); if (work && k > .14 && k < .62) { m.surface(MAT.matte); m.lump(wrist[0], wrist[1] + .3, wrist[2], 1.7, 1.2, 1.7, '#a49a87', '#8f8676', 7, 3); } m.surface(MAT.matte);
    }
    /* What the crew has carried off: piece by piece out of the fallen house, the nearest first. Only the picture changes. */
    clearRubble() {
      const loads = Math.floor((this.life?.digging || 0) / 6); if (!loads) return; const goal = this.life.gang[0], t = this.towers.filter(t => t.remains && !t.cleared).at(-1); if (!t || (t.loads || 0) >= loads) return;
      const all = t.mesh.sections; t.order ??= all.map((g, i) => ({ i, d: g.rest ? Math.hypot(g.rest.to[0] - goal.pose[0], g.rest.to[2] - goal.pose[2]) : g.flight ? 40 + i : 1e9 })).filter(o => o.d < 1e9).sort((a, b) => a.d - b.d).map(o => o.i);
      const per = Math.max(1, Math.ceil(t.order.length / 14)), gone = new Set(t.order.slice((t.loads || 0) * per, loads * per)); t.loads = loads; if (!gone.size) return;
      const O = new Float32Array(t.remains.buffer, t.remains.byteOffset, t.mesh.count * 7), part = t.mesh.part; for (let i = 0; i < t.mesh.count; i++) if (gone.has(part[i])) O[i * 7] = O[i * 7 + 1] = O[i * 7 + 2] = 0;
      const run = this.debrisRuns.find(r => r.tower === t); if (run) { const gl = this.gl; gl.bindBuffer(gl.ARRAY_BUFFER, this.buffers.debris.id); gl.bufferSubData(gl.ARRAY_BUFFER, run.start * STRIDE, t.remains); }
    }
    bird(m, a) {
      const [x, y, z] = a.pose, c = Math.cos(a.heading), s = Math.sin(a.heading), flap = Math.sin(a.flap) * (.35 + .65 * Math.max(a.panic, Math.sin(a.flap * .13) > 0 ? 1 : 0)), k = 1.25, color = a.tone ? '#f3efe2' : '#4c5558';
      const at = (u, v, w) => [x + (u * c + w * s) * k, y + v * k, z + (-u * s + w * c) * k]; m.surface(MAT.matte);
      m.triangle(at(-.45, 0, -.6), at(.45, 0, -.6), at(0, .1, 2.2), color, [0, 1, 0]); m.triangle(at(-.5, 0, -1.9), at(.5, 0, -1.9), at(0, 0, 0), color, [0, 1, 0]);
      for (const e of [-1, 1]) { m.triangle(at(e * .2, .1, .9), at(e * 2.1, flap * 1.2, .3), at(e * .2, .1, -.7), color, [0, 1, 0]); m.triangle(at(e * 2.1, flap * 1.2, .3), at(e * 4, flap * 2.2, -1), at(e * .2, .1, -.7), color, [0, 1, 0]); }
    }
    // Flavour that outlives the engine's own bookkeeping: chain explosions, spray, sparkles, falling cranes.
    observeEvents(game, reduced) {
      const events = game.events || [], last = events.length ? events[events.length - 1].id : 0;
      if (this.eventGame !== game || this.eventRound !== game.round) { this.eventGame = game; this.eventRound = game.round; this.lastEvent = last; this.blasts = []; this.fallen = new Map(); this.spin = new Map(); this.touched = [null, null]; }
      for (const e of events) {
        if (e.id <= this.lastEvent) continue;
        const start = this.clock + (e.delay || 0) * 1000, near = Math.hypot(e.x - this.camera.pose.target[0], e.z - this.camera.pose.target[2]), force = clamp(1.25 - near / 900, .35, 1.1);
        if (e.type === 'explosion') {
          this.life?.react(e, 150 + (e.radius || 14) * 4); if (e.y > 2 && e.type) { this.life?.dispatch(e); this.life?.gather(e); } this.camera.kick(force * clamp((e.radius || 14) / 19, .55, 1.4));
          if (e.gas) this.blasts.push({ x: e.x, y: e.y, z: e.z, radius: e.radius * 1.15, start, type: 'gas' });
        } else if (e.type === 'collapse') { this.life?.react(e, 260); this.camera.kick(force * clamp((e.count || 20) / 80, .5, 1.5)); if ((e.count || 0) > 90) this.life?.summon(e); }
        else if (e.type === 'watertank') this.blasts.push({ x: e.x, y: e.y, z: e.z, radius: 12, start, type: 'spray' });
        else if (e.type === 'crate' || e.type === 'airship') this.blasts.push({ x: e.x, y: e.y, z: e.z, radius: 14, start, type: 'prize' });
        else if (e.type === 'split' || e.type === 'sun') this.blasts.push({ x: e.x, y: e.y, z: e.z, radius: 9, start, type: 'flash' });
        else if (e.type === 'land') { this.camera.kick(.5); this.blasts.push({ x: e.x, y: e.y, z: e.z, radius: 9, start, type: 'thud' }); }
        else if (e.type === 'jump') this.blasts.push({ x: e.x, y: e.y, z: e.z, radius: 6, start: start + 180, type: 'landing', size: .5 });
        else if (e.type === 'landed') { this.touched[e.player] = start; this.camera.kick(.42); this.life?.react(e, 90); this.blasts.push({ x: e.x, y: e.y, z: e.z, radius: 9, start, type: 'landing' }); }
        else if (e.type === 'topple') { this.life?.react(e, 300); this.camera.kick(force * .5); }
        else if (e.type === 'crash') { this.life?.react(e, 380); this.camera.kick(force * clamp((e.count || 60) / 90, .9, 1.6)); if (this.life) { this.life.dispatch(e); this.life.gather(e, 40); if ((e.count || 0) > 60) this.life.summon(e); } }
        else if (e.type === 'bounce') this.blasts.push({ x: e.x, y: e.y, z: e.z, radius: 10, start, type: 'bounce' });
        if ((e.type === 'crane' || e.type === 'airship') && !reduced) this.fallen.set(e.prop, start);
      }
      this.lastEvent = Math.max(this.lastEvent, last); this.blasts = this.blasts.filter(b => this.clock - b.start < 4200);
    }
    // Smouldering places are found again from the craters, so they survive a reload.
    smoulder(game) {
      const dark = `${this.light?.artificial > .5}${this.towers.filter(o => o.settled && !o.cleared).length}`; if (this.smokeRevision === game.revision && this.smokeGame === game && this.smokeDark === dark) return this.smokes;
      this.smokeRevision = game.revision; this.smokeDark = dark; this.smokeGame = game;
      const recent = game.craters.slice(-6);
      // A fallen house goes on burning in two places until the street is cleared.
      const heaps = this.towers.filter(o => o.settled && !o.cleared).slice(-3).flatMap(({ q: { pivot: p, dir: d, height: h, id } }) => [.3, .72].map((k, i) => ({ x: p.x + d.x * h * k + d.z * (hash(id + i) - .5) * 14, y: 9, z: p.z + d.z * h * k + d.x * (hash(id + i) - .5) * 14, strength: .6 - i * .15, burning: true }))).filter(s => !game.terrainAt(s.x, 6, s.z));
      return this.smokes = recent.map((c, i) => {
        let y = c.y, solid = false; for (let k = 0; k < 40 && y > 2; k++, y -= 4) if (game.terrainAt(c.x, y - 2, c.z)) { solid = true; break; }
        return { x: c.x, y: Math.max(3, y), z: c.z, strength: (solid ? .8 : .4) * (.4 + .6 * (i + 1) / recent.length) * clamp(c.radius / 14, .8, 1.7), burning: solid && i >= recent.length - (this.light?.artificial > .5 ? 5 : 2) };
      }).concat(heaps);
    }
    /* ---- Drawing ---- */
    sun(m, game, eye, time, reduced) {
      if (this.light.sun.y <= -30 || this.light.weather.grey > .3) return;
      const centre = [this.light.sun.x, this.light.sun.y, this.light.sun.z], f = norm(eye.map((v, i) => v - centre[i])), dim = 1 - this.light.weather.grey * .22, tone = c => shade(c, dim);
      const right = norm(cross([0, 1, 0], f)), up = cross(f, right), point = (x, y, z) => centre.map((v, i) => v + right[i] * x + up[i] * y + f[i] * z);
      m.surface(MAT.glow); m.blob(...centre, SUN.radius, SUN.radius, SUN.radius, tone(game.sunHit ? '#fffbd0' : '#ffeeb0'), 22, 14);
      const face = (x, y) => point(x, y, Math.sqrt(Math.max(0, SUN.radius ** 2 - x * x - y * y)) + 1.2), ink = tone('#885734');
      for (const e of [-8, 8]) for (let j = 0; j < 5; j++) { const a = j / 5, b = (j + 1) / 5; m.line(face(e - 2.7 + a * 5.4, 3 + Math.sin(a * Math.PI) * 2), face(e - 2.7 + b * 5.4, 3 + Math.sin(b * Math.PI) * 2), 1.8, ink); }
      if (game.sunHit) for (let j = 0; j < 12; j++) { const a = j * Math.PI / 6, b = (j + 1) * Math.PI / 6; m.line(face(Math.cos(a) * 3.2, -6 + Math.sin(a) * 4), face(Math.cos(b) * 3.2, -6 + Math.sin(b) * 4), 1.8, ink); }
      else for (let j = 0; j < 10; j++) { const a = j / 10, b = (j + 1) / 10; m.line(face(-9 + a * 18, -4 - Math.sin(a * Math.PI) * 5), face(-9 + b * 18, -4 - Math.sin(b * Math.PI) * 5), 1.8, ink); }
      for (const x of [-13, 13]) m.blob(...face(x, -2), 2.5, 2.5, 2.5, tone('#efac68'), 8, 6); m.surface(MAT.matte);
    }
    windsock(m, site, wind, windZ, time, reduced) {
      const { x, y, z } = site, k = site.scale || 1, pose = windPose(wind, windZ), stretch = pose.extension; m.surface(MAT.metal);
      m.box(x - 2 * k, y, z - 2 * k, 4 * k, 2, 4 * k, '#d4c7a7'); m.cylinder(x, y + 1, z, .8 * k, .5 * k, 33 * k, '#67746d', 6); m.blob(x, y + 34 * k, z, 1.6 * k, 1.6 * k, 1.6 * k, '#e8d8b5', 7, 5); m.surface(MAT.matte);
      const length = (17 + stretch * 20) * k, axis = norm([pose.x * stretch, -(1 - stretch) * .85, pose.z * stretch]), side = norm(cross(axis, Math.abs(axis[1]) > .95 ? [1, 0, 0] : [0, 1, 0])), up = norm(cross(side, axis));
      const ring = (t, a) => { const flutter = reduced ? 0 : Math.sin(time / 170 + t * 9 + x * .03) * 1.7 * stretch * t * t, radius = 4.3 * k * (1 - t * .67), sag = (1 - stretch) * t * t * 5; return [0, 1, 2].map(i => [x, y + 32 * k - sag, z][i] + axis[i] * length * t + side[i] * (flutter + Math.cos(a) * radius) + up[i] * Math.sin(a) * radius); };
      for (let band = 0; band < 5; band++) for (let i = 0; i < 10; i++) { const a = i * Math.PI / 5, b = (i + 1) * Math.PI / 5; m.quad(ring(band / 5, a), ring(band / 5, b), ring((band + 1) / 5, b), ring((band + 1) / 5, a), band % 2 ? '#fff2d7' : '#df6249'); }
    }
    flag(m, site, wind, windZ, time, reduced) {
      const { x, y, z } = site, k = site.scale || 1, pose = windPose(wind, windZ), stretch = pose.extension, dx = pose.speed ? pose.x : 1, dz = pose.speed ? pose.z : 0; m.surface(MAT.metal);
      m.box(x - 2 * k, y, z - 2 * k, 4 * k, 2, 4 * k, '#d4c7a7'); m.cylinder(x, y + 1, z, .8 * k, .5 * k, 33 * k, '#67746d', 6); m.blob(x, y + 34 * k, z, 1.6 * k, 1.6 * k, 1.6 * k, '#e8d8b5', 7, 5); m.surface(MAT.matte);
      const point = (u, v) => { const wave = reduced ? 0 : Math.sin(time / 190 - u * 8 + x * .03) * u * 2.4 * stretch, length = u * (3 + stretch * 24); return [x + (dx * length - dz * wave) * k, y + (31 - v * 12 - (1 - stretch) * u * 14) * k, z + (dz * length + dx * wave) * k]; };
      for (let c = 0; c < 9; c++) for (let r = 0; r < 4; r++) m.quad(point(c / 9, r / 4), point((c + 1) / 9, r / 4), point((c + 1) / 9, (r + 1) / 4), point(c / 9, (r + 1) / 4), r < 2 ? '#fff2d7' : '#df6249');
    }
    // Curved, tapering fruit; heavy ones are bulky and dark-tipped, split ones carry a seam.
    banana(m, s, minimum = 0) {
      const type = s.type || 'normal', k = Math.max(minimum, type === 'heavy' ? 1.55 : s.split ? .85 : 1), rot = -s.time * 9, c = Math.cos(rot), q = Math.sin(rot), h = Math.atan2(s.vz || 0, s.vx || 1), ch = Math.cos(h), sh = Math.sin(h);
      const color = s.charged ? '#fff3a0' : type === 'heavy' ? '#eeb53c' : type === 'split' ? '#f5e27a' : type === 'bouncer' ? '#8fe08a' : '#ffe17a', at = (a, r = 5.4) => { const u = (Math.cos(a) * r - 3.4) * k, v = Math.sin(a) * r * k, U = u * c - v * q, V = u * q + v * c; return [s.x + U * ch, s.y + V, s.z + U * sh]; };
      m.surface(MAT.banana);
      for (let i = 0; i < 7; i++) { const a = -1.2 + i * .343, b = a + .343, w = t => (.55 + 1.55 * Math.sin((t + 1.2) / 2.4 * Math.PI)) * k; m.line(at(a), at(b), w(a) * 1.5, i === 0 || (type === 'heavy' && i === 6) ? '#80603a' : type === 'split' && i === 3 ? '#e98f4c' : type === 'bouncer' && i % 2 ? '#f58bb0' : color, w(b) * 1.5); }
      m.surface(MAT.matte);
    }
    explosion(batch, hit, reduced) { if (hit.type === 'water' && this.land?.dry?.(hit.x, hit.z)) hit = { ...hit, type: 'ground', y: this.land.ground(hit.x, hit.z) + 2 }; const away = this.lens ? Math.hypot(hit.x - this.lens[0], hit.y - this.lens[1], hit.z - this.lens[2]) : Infinity; window.GorillaEffects3D.explosion(batch, { ...hit, away, night: this.light?.artificial || 0, drift: clamp((this.cachedGame?.wind || 0) * .5, -12, 12) }, this.lit, reduced); }
    // The ape as it is shown: run-up and arc of a jump, and the moment after touching down.
    /* A winner standing in a hole climbs to the nearest whole piece of the roof around it, so that the dance is seen. Only
       what is shown changes. */
    perch(game, g, p) {
      const best = this.perchPlace(game, g, p), start = this.perched.start; if (!best) return null; const k = clamp((this.clock - start) / 650, 0, 1), s = k * k * (3 - 2 * k); return { ...g, x: g.x + (best.x - g.x) * s, z: g.z + (best.z - g.z) * s, y: g.y + (best.y - g.y) * Math.min(1, s * 1.35) + 9 * Math.sin(Math.PI * k) };
    }
    perchPlace(game, g, p) {
      const key = `${game.round}|${p}|${g.x}|${g.y}|${g.z}`; if (this.perched?.key !== key) {
        const b = game.buildings.find(b => g.x >= b.x && g.x <= b.x + b.width && g.z >= b.z && g.z <= b.z + b.depth); let best = null;
        const top = (x, z) => { for (let y = Math.min(b.height, g.y + 42); y > g.y - 1; y -= CELL) if (game.terrainAt(x, y - CELL / 2, z)) return y; return -1; };
        if (b && [[14, 0], [-14, 0], [0, 14], [0, -14], [10, 10], [-10, 10], [10, -10], [-10, -10]].filter(([u, v]) => top(g.x + u, g.z + v) > g.y + 7).length >= 3) for (let x = b.x + 12; x <= b.x + b.width - 12; x += 4) for (let z = b.z + 12; z <= b.z + b.depth - 12; z += 4) {
          const y = top(x, z); if (y < g.y + 7 || [[8, 0], [-8, 0], [0, 8], [0, -8]].some(([u, v]) => top(x + u, z + v) !== y) || game.terrainAt(x, y + 12, z)) continue; const d = Math.hypot(x - g.x, z - g.z); if (!best || d < best.d) best = { d, x, y, z };
        }
        if (best) delete best.d; this.perched = { key, best, start: this.clock };
      }
      return this.perched.best;
    }
    staged(g, p) {
      const game0 = this.actorGame || this.cachedGame || {};
      if (g.leap) return { ...g, ...window.GorillaModel3D.leapPlace(g.leap) };
      if (game0.winner === p && game0.phase !== 'impact' && !g.fall) { const at = this.perch(game0, g, p); if (at) return at; }
      // Whoever sees the banana come in slow motion takes fright.
      if (this.camera.riding && p !== this.cachedGame?.turn) return { ...g, fright: this.scared = Math.min(1, (this.scared || 0) + .12) }; if (p !== this.cachedGame?.turn) this.scared = 0;
      const landed = this.touched?.[p] ? (this.clock - this.touched[p]) / 1000 : -1; return landed >= 0 && landed < .7 ? { ...g, landed } : g;
    }
    /* Roofs offered for a jump: list from game.jumpTargets(), index of the chosen one; null ends the preview. */
    setJumpPreview(list, index = -1) {
      // Browsing through the same roofs keeps the picture still.
      const same = this.jump && Array.isArray(list) && list.length === this.jump.list.length && list.every((t, i) => ['x', 'y', 'z'].every(k => t[k] === this.jump.list[i][k]));
      this.jump = Array.isArray(list) && list.length ? { list: same ? this.jump.list : list.map(t => ({ ...t })), index } : null; if (!this.jump) this.marks = null;
      if (this.cachedGame) this.camera.survey(this.cachedGame, this.jump?.list || null);
    }
    // Index of the marker under a point of the picture (CSS pixels), or -1.
    pickJump(x, y) { const q = (this.marks || []).map(m => ({ i: m.index, d: Math.hypot(m.x - x, m.y - y) - m.r })).sort((a, b) => a.d - b.d)[0]; return q && q.d <= 12 ? q.i : -1; }
    gorilla(m, g, player, time, celebrate, reduced, throwAge = -1) {
      if (!g.alive) return; const from = m.count || 0; if (!from || this.spans?.mesh !== m) this.spans = Object.assign([], { mesh: m }); gorillaShape(m, g, player, time, Number(celebrate), reduced, throwAge); this.spans.push({ from, count: m.count - from, player, x: g.x, y: g.y, z: g.z });
    }
    // Loose storeys tumble down, lowest first, and break up on the pavement.
    collapse(m, c, reduced) {
      if (reduced || c.age > 4.5) return; const cells = c.cells, step = Math.max(1, Math.ceil(cells.length / 240)); let low = Infinity; for (const p of cells) low = Math.min(low, p.y);
      const palette = palettes[this.cachedGame?.district?.id] || palettes.downtown, home = (this.cachedGame?.buildings || []).find(b => c.x >= b.x - 4 && c.x <= b.x + b.width + 4 && c.z >= b.z - 4 && c.z <= b.z + b.depth + 4);
      for (let i = 0; i < cells.length; i += step) {
        const p = cells[i], h = hash(i * 3 + p.x), delay = (p.y - low) * .0035 + h * .12, t = c.age - delay, fall = t > 0 ? 34 * t * t : 0, floor = 5 + h * 5, y = Math.max(floor, p.y - fall), landed = y === floor ? t - Math.sqrt((p.y - floor) / 34) : 0, size = 8 * (1 - smoothstep(landed / .8)) * (step > 1 ? 1.2 : 1);
        if (size < .4) continue; const drift = Math.max(0, t) * (3 + h * 9), a = Math.atan2(p.z - c.z, p.x - c.x);
        const X = p.x + Math.cos(a) * drift, Z = p.z + Math.sin(a) * drift, yaw = Math.max(0, t) * (h - .5) * 3, tilt = Math.max(0, t) * (h - .3) * 2.2, tone = palette[p.color] || palette[0];
        // Every storey breaks into a wall panel with its window, a floor slab and loose masonry.
        m.surface(MAT.matte, 0, 40); const piece = i % 5;
        if (piece < 2) m.shard(X, y, Z, size * 1.2, size * 1.1, 1.2, yaw + piece * 1.57, tilt, (h - .5) * Math.max(0, t) * 3, { mat: MAT.facade + (home ? styles.indexOf(styleOf(home)) : 0), color: tone, seed: home?.seed || 0, side: piece, uv: [p.x - (home?.x || 0) - 4, p.y - 4], n: 5, rough: .45, soot: 30 });
        else if (piece === 2) m.shard(X, y, Z, size * 1.3, size, .9, yaw, Math.PI / 2 + tilt * 1.4, h * 3, { color: '#b8ae9a', back: '#8f8676', core: '#988d7b', n: 5, rough: .5, soot: 40 });
        else { m.surface(MAT.matte, 0, 40); m.lump(X - size * .2, y, Z, size * .34, size * .3, size * .3, shade(tone, .65), tone, 5, 3); m.lump(X + size * .34, y + size * .25, Z + size * .2, size * .17, size * .15, size * .2, '#8a7f6e', '#c3b8a2', 4, 3); }
      }
      m.surface(MAT.matte);
    }
    // Bricks, plaster and bits of floor that rain from the breaking edge and spring off a hit wall.
    crumble(m, tower) {
      const { pivot: p, dir: d, width, age, duration, id } = tower.q, tones = ['#a08c74', '#8f8676', '#96604a', '#c3b8a2'];
      // From the cracks between the parts whole rooms come loose: plates, bits of front, furniture-sized lumps.
      const cracks = tower.mesh?.joints || [], home = this.cachedGame?.buildings[tower.q.building], skin = home ? MAT.facade + styles.indexOf(styleOf(home)) : MAT.matte, wall = home ? rgb((palettes[this.cachedGame.district?.id] || palettes.downtown)[home.color] || '#b8ae9a') : '#b8ae9a';
      cracks.forEach((j, s) => { for (let i = 0; i < 16; i++) {
        const h = hash(i * 7.7 + s * 31 + id), k = hash(i * 3.1 + s * 17 + id), start = (.2 + .55 * h) * duration, t = age - start; if (t < 0 || t > 3.4) continue; const e = clamp(age / duration, 0, 1), v = [p.x + d.x * (j.back + (home ? Math.max(home.width, home.depth) : 24) * k) + d.z * (h - .5) * width, j.y, p.z + d.z * (j.back + (home ? Math.max(home.width, home.depth) : 24) * k) + d.x * (h - .5) * width], from = this.bend(tower, v, Math.min(e, start / duration), s + 1);
        const x = from[0] + (d.x * (6 + 16 * k) + d.z * (h - .5) * 18) * t, y = from[1] + (5 + 9 * h) * t - 21 * t * t, z = from[2] + (d.z * (6 + 16 * k) + d.x * (h - .5) * 18) * t; if (y < 3) continue; const S = 2 + 5 * hash(i * 11.9 + s) ** 1.6, turn = t * (2 + 4 * k);
        if (i % 3 === 2) { m.surface(MAT.matte, 0, 20); m.lump(x, y, z, S * .6, S * .4, S * .5, shade(tones[i % 4], .7), tones[i % 4], 5, 3); } else m.shard(x, y, z, S * 2, S * 1.5, 1.1, h * 6 + turn, turn, k * 6, i % 3 ? { color: '#c9bfab', back: '#a59b88', n: 6, rough: .5, soot: 10 } : { mat: skin, color: wall, seed: home?.seed || 0, side: i % 4, uv: [(i % 5) * 8, 24 + (i % 4) * 8], n: 6, rough: .5, soot: 20 });
      } });
      for (let i = 0; i < 54; i++) { const h = hash(i * 3.3 + id), k = hash(i * 5.1 + id), t = age - h * duration * .95, T = Math.max(0, t), y = p.y + (k - .3) * 10 + (6 + h * 12) * T - 42 * T * T; if (t < 0 || y < 2.6) continue; const w = (hash(i * 9.7) - .5) * width, r = 1 + 16 * k * T, s = .5 + 2.3 * hash(i * 13.1) ** 2; m.surface(MAT.matte, 0, 30); if (s > 1.8) m.shard(p.x + d.x * r + d.z * w, y, p.z + d.z * r + d.x * w, s * 2.2, s * 1.7, .8, h * 6 + T * 4, T * (3 + k * 5), k * 6, { color: tones[i % 4], n: 5, rough: .5 }); else m.lump(p.x + d.x * r + d.z * w, y, p.z + d.z * r + d.x * w, s, s * .7, s * .8, shade(tones[i % 4], .7), tones[i % 4], 4, 3); }
      m.surface(MAT.matte);
    }
    // Masonry thrown out by a hit: dark lumps on their own arcs, the bigger ones trail smoke (see effects).
    shrapnel(m, hit) {
      const t = hit.age, R = Math.max(5, hit.radius || 12); if (!(t >= 0) || t > 2.6 || hit.type === 'water') return; const tones = ['#7d6a56', '#9a8a74', '#8a5240', '#6b655d'];
      for (let i = 0; i < 30; i++) { const [x, y, z, s] = window.GorillaEffects3D.fragment(hit, i, t); if (y < 2.6) continue; const k = hash(i * 5.3); m.surface(MAT.matte, 0, 90); if (s > R * .1) m.shard(x, y, z, s * 2.1, s * 1.6, s * .5, k * 6 + t * 5, t * (4 + k * 6), k * 6, { color: tones[i % 4], n: 5, rough: .5, soot: 80 }); else m.lump(x, y, z, s, s * .75, s * .85, shade(tones[i % 4], .6), tones[i % 4], 4, 3); }
      m.surface(MAT.matte);
    }
    /* Where damaged houses will fall. setFallHint(): the house in the line of fire, from game.fallForecast(), or null. */
    setFallHint(forecast) { this.fallHint = forecast && Number.isInteger(forecast.building) && forecast.dir ? forecast : null; }
    // All hints of this picture; only for the aiming aid. The house aimed at comes first and stands out.
    fallSigns(game) {
      if (game.phase !== 'aiming' || !game.options.aimAssist || this.jump) return []; let list = []; if (typeof game.leaning === 'function') try { list = game.leaning(); } catch { /* No hint is better than no picture. */ }
      const f = this.fallHint && game.buildings[this.fallHint.building] ? this.fallHint : null, sign = (o, strong) => {
        const b = game.buildings[o.building], { x, z } = o.dir, foot = [b.x + b.width / 2 + x * b.width / 2, b.z + b.depth / 2 + z * b.depth / 2], own = o.dangerTo?.includes(game.turn); return { b, x, z, foot, own, strong, level: o.level * CELL, height: o.height, half: (x ? b.depth : b.width) / 2, weight: strong ? 1 : clamp((o.strain ?? .5), .35, 1), color: own ? [1, .30, .22] : strong ? [1, .62, .20] : [1, .74, .36] };
      };
      return [...(f ? [sign(f, true)] : []), ...list.filter(o => o.building !== f?.building && game.buildings[o.building]).sort((a, b) => (b.strain || 0) - (a.strain || 0)).slice(0, 5).map(o => sign(o, false))];
    }
    // The way over the edge: a short arrow at the eaves, or the whole arc with the breaking line for the house aimed at.
    fallArrow(m, s, eye) {
      const { foot: [X, Z], x, z, level, height, half, b, color } = s, top = level + height, k = clamp(Math.hypot(eye[0] - X, eye[1] - top, eye[2] - Z) / 430, .7, 2.2), w = 1.1 * k, at = (out, y) => [X + x * out, y, Z + z * out]; m.surface(MAT.glow);
      let tip, back; if (s.strong) {
        const R = height * .82, n = 11, p = i => { const a = (.10 + .80 * i / n) * Math.PI / 2; return at(Math.sin(a) * R + 5, level + Math.cos(a) * R); }; for (let i = 0; i < n; i++) if (i % 2 === 0) m.line(p(i), p(i + 1), w * 1.2, color); back = p(n); tip = at(R + 5, Math.max(4, level + Math.cos(Math.PI * .485) * R - 9 * k));
        for (const e of [-1, 1]) { const u = x ? [0, e * half] : [e * half, 0], c = i => [b.x + b.width / 2 + u[0] + x * (b.width / 2 + .8) * i, level + .5, b.z + b.depth / 2 + u[1] + z * (b.depth / 2 + .8) * i]; m.line(c(-1), c(1), .9 * k, color); } const e = [-1, 1].map(q => [X + x * .8 + (x ? 0 : q * half), level + .5, Z + z * .8 + (x ? q * half : 0)]); m.line(e[0], e[1], .9 * k, color);
      } else { const y = top + 9 * k; m.line(at(-10 * k, y), at(6 * k, y), w, color); back = at(6 * k, y); tip = at(14 * k, y - 2 * k); }
      const d = norm(tip.map((v, i) => v - back[i])), side = [z, 0, x], up = cross(d, side); for (let i = 0; i < 8; i++) { const q = a => back.map((v, j) => v + (side[j] * Math.cos(a) + up[j] * Math.sin(a)) * 3.6 * k), a = i * Math.PI / 4, c = a + Math.PI / 4, n = norm(side.map((v, j) => v * Math.cos(a) + up[j] * Math.sin(a))); m.triangle(q(a), q(c), tip, color, n); m.triangle(q(c), q(a), back, shade(color, .7), d.map(v => -v)); }
      m.surface(MAT.matte);
    }
    // Ground the house would cover, soft at its sides and fading outwards.
    fallShadow(batch, s, now, reduced) {
      const { foot: [X, Z], x, z, height, half, color } = s, alpha = s.strong ? (reduced ? .5 : .46 + .10 * Math.sin(now * 4)) : .22 * s.weight, y = 4.2, w = half * 1.12, reach = height + 4, c = [[0, -w], [reach, -w], [reach, w], [0, w]].map(([o, a]) => [X + x * o + z * a, y, Z + z * o + x * a]);
      if (batch.count === batch.capacity) batch.grow(batch.capacity * 2); const start = batch.count++ * 6, uv = [[127, 0], [255, 0], [255, 255], [127, 255]]; [0, 1, 2, 0, 2, 3].forEach((k, i) => batch.corner(start + i, c[k], 0, 0, color, alpha * (k === 1 || k === 2 ? .55 : 1), .12, uv[k][0], uv[k][1], 6, 0));
    }
    aimArrow(m, game, aim, eye) {
      const g = game.gorillas[game.turn], v = game.launchVelocity ? game.launchVelocity(game.turn, aim.angle, 1, aim.direction) : { vx: 1, vy: 0, vz: 0 }, color = signalColors[game.turn];
      const origin = [g.x, g.y + 34, g.z], k = clamp(Math.hypot(...eye.map((e, i) => e - origin[i])) / 430, .7, 2.4), start = 9, length = (30 + aim.power * .34) * Math.max(1, k * .82) * this.arrowScale(game, origin, v, k, aim), d = norm([v.vx, v.vy, v.vz]), at = t => origin.map((o, i) => o + d[i] * t);
      m.surface(MAT.glow); m.line(at(start), at(start + length), 1.5 * k, color, 2.5 * k);
      const side = norm(cross(d, Math.abs(d[1]) > .95 ? [1, 0, 0] : [0, 1, 0])), up = cross(d, side), base = at(start + length), tip = at(start + length + 13 * k);
      for (let i = 0; i < 10; i++) { const p = a => base.map((b, j) => b + (side[j] * Math.cos(a) + up[j] * Math.sin(a)) * 5.2 * k), a = i * Math.PI / 5, b = a + Math.PI / 5, n = norm(side.map((s, j) => s * Math.cos(a) + up[j] * Math.sin(a))); m.triangle(p(a), p(b), tip, color, n); m.triangle(p(b), p(a), base, shade(color, .7), d.map(q => -q)); }
      m.surface(MAT.matte);
    }
    // Seen from behind the thrower the arrow can lie across the opponent; then it becomes shorter.
    arrowScale(game, origin, v, k, aim) {
      const foe = game.gorillas[1 - game.turn], d = norm([v.vx, v.vy, v.vz]), length = (30 + aim.power * .34) * Math.max(1, k * .82) + 22 * k, goal = this.project(foe.x, foe.y + 16, foe.z), edge = this.project(foe.x, foe.y + 34, foe.z); if (!foe.alive || !goal.visible) return 1;
      const room = Math.max(17, Math.abs(edge.y - goal.y) + 11); for (let t = .25; t <= 1; t += .05) { const p = this.project(...origin.map((o, i) => o + d[i] * (9 + (length - 9) * t))); if (p.visible && Math.hypot(p.x - goal.x, p.y - goal.y) < room) return Math.max(.12, t - .42); }
      return 1;
    }
    makeView(eye, target, aspect) {
      const { x, y, z } = cameraAxes(eye, target), l = this.light;
      return { matrix: matrix(eye, target, aspect), eye, aspect, right: x, up: y, forward: z.map(v => -v), time: this.windowTime || 0, light: l, palette: this.palette, center: this.center, haze: this.haze, mist: this.mist, flash: this.flash, flashRadius: this.flashRadius, lightMatrix: this.lightMatrix, shadowTexture: this.shadowsAvailable ? this.shadowTexture : null, halo: l.sun.y > 0 ? norm([l.sun.x - eye[0], l.sun.y - eye[1], l.sun.z - eye[2]]) : l.direction };
    }
    useCity(view) { this.set({ uMatrix: view.matrix, uEye: view.eye, uHalo: view.halo }); this.bindTextures(); }
    /* Silhouettes in the player's colour with a dark rim. Close by a fine line round what can be seen; far away, and for the
       one aimed at, the whole outline is traced through walls, fog and night, with a dark body wherever a house hides it. */
    drawActors(buffer, height, eye = null) {
      if (!buffer.count) return; const gl = this.gl, unit = Math.tan(Math.PI / 8), pixel = 2 * unit / Math.max(1, height), apes = this.spans || [], game = this.cachedGame, night = this.light?.artificial || 0; this.bindMesh(buffer);
      const plain = ([from, count], values) => { if (count > 0) { this.set(values); this.use('plain'); this.drawRange(from, count); } }, tail = apes.length ? apes.at(-1).from + apes.at(-1).count : 0, rest = [tail, buffer.count - tail], ink = [.05, .08, .10, 1]; gl.depthMask(false);
      gl.depthFunc(gl.GREATER); plain(rest, { uOutline: 0, uTintOnly: [-1, 0, 0, .30] }); gl.depthFunc(gl.LESS); plain(rest, { uOutline: 2.5 * pixel, uTintOnly: ink }); plain(rest, { uOutline: 1.35 * pixel, uTintOnly: [.87, .85, .76, 1] });
      for (const a of apes) {
        // Below the threshold of the lens glow by day; at night a breath of it helps to find the ape.
        const range = [a.from, a.count], size = eye ? 28 / Math.max(1, Math.hypot(a.x - eye[0], a.y - eye[1], a.z - eye[2]) * pixel) : Infinity, traced = eye && (size < 40 || game?.phase === 'aiming' && game.turn !== a.player), color = signalColors[a.player], edge = clamp(size * .05, 1.15, 2.1), line = color.map(v => v * (.86 - .08 * night)), body = color.map((v, i) => v * .20 + ink[i] * .8);
        if (traced) { gl.depthFunc(gl.ALWAYS); plain(range, { uOutline: (edge + clamp(size * .035, .8, 1.5)) * pixel, uTintOnly: ink }); plain(range, { uOutline: edge * pixel, uTintOnly: [...line, 1] }); plain(range, { uOutline: 0, uTintOnly: [...body, 1] }); gl.depthFunc(gl.LESS); }
        else { gl.depthFunc(gl.GREATER); plain(range, { uOutline: 0, uTintOnly: [...line, .28] }); gl.depthFunc(gl.LESS); plain(range, { uOutline: 2.6 * pixel, uTintOnly: ink }); plain(range, { uOutline: 1.3 * pixel, uTintOnly: [...line, 1] }); }
      }
      gl.depthMask(true); this.use('solid'); this.drawRange(0, buffer.count);
    }
    dynamicProps(m, game, reduced, elapsed) {
      this.crate ??= crateModel(); this.airship ??= vehicleModel('airship'); const t = (this.windowTime || 0);
      for (const p of game.props || []) {
        if (p.type === 'crate' && p.alive) { m.appendMoved(this.crate, p.x, p.y + 5 + (reduced ? 0 : Math.sin(t * 2 + p.id) * .7), p.z, reduced ? .5 : t * .6 + p.id); continue; }
        if (p.type !== 'crane' && p.type !== 'airship') continue;
        const fallen = this.fallen?.get(p.id), age = fallen === undefined ? Infinity : (this.clock - fallen) / 1000; if (!p.alive && age > 3) continue;
        let s = this.spin?.get(p.id); if (!s) this.spin?.set(p.id, s = { angle: p.angle || 0, x: p.x, z: p.z, heading: Math.atan2(p.dx || 1, p.dz || 0) });
        const ease = reduced ? 1 : 1 - Math.exp(-elapsed * .0011); s ??= { angle: p.angle || 0, x: p.x, z: p.z, heading: 0 };
        if (p.type === 'crane') { s.angle += angleDelta(s.angle, p.angle) * ease; const drop = p.alive ? 0 : 1.45 * Math.min(1, Math.max(0, age) ** 2 / 2.6); if (p.alive || age < 1.75) craneModel(m, p, s.angle, drop, reduced ? 0 : t + p.id * 9); }
        else { s.x += (p.x - s.x) * ease * .7; s.z += (p.z - s.z) * ease * .7; s.heading += angleDelta(s.heading, Math.atan2(p.dx || 1, p.dz || 0)) * ease; const sink = p.alive ? (reduced ? 0 : Math.sin(t * .7) * 1.5) : -26 * Math.max(0, age) ** 2; if (p.y + sink > 4) m.appendMoved(this.airship, s.x, p.y + 2 + sink, s.z, s.heading + (p.alive ? 0 : age * .7)); }
      }
    }
    atmosphere(batch, game, reduced, view) {
      const fx = window.GorillaEffects3D, t = this.windowTime || 0, lit = this.lit, wind = game.wind || 0, windZ = game.windZ || 0, sky = this.light.sun, clear = 1 - this.light.weather.grey;
      // The rim of the sun melts into a corona and a wide veil of haze.
      if (sky.y > -30 && this.light.weather.grey <= .3) { const low = 1 - clamp(sky.y / 260, 0, 1), warm = [1, .84 - .16 * low, .56 - .20 * low]; const e = view.eye, d = Math.hypot(e[0] - sky.x, e[1] - sky.y, e[2] - sky.z) || 1, k = Math.min(.5, (SUN.radius + 4) / d), front = [sky.x + (e[0] - sky.x) * k, sky.y + (e[1] - sky.y) * k, sky.z + (e[2] - sky.z) * k]; batch.puff(sky.x, sky.y, sky.z, SUN.radius * 1.34, [1, .93, .68], .9, { kind: fx.KIND.dot }); batch.puff(...front, SUN.radius * 2.9, warm, .46 * clear, { add: 1, kind: fx.KIND.glow }); batch.puff(...front, SUN.radius * 8, warm, (.20 + .16 * low) * clear, { add: 1, kind: fx.KIND.glow }); }
      if (!reduced) {
        for (const spot of this.smoulder(game)) { const wet = this.doused(spot), s = wet ? { ...spot, strength: spot.strength * (1 - .7 * wet), burning: spot.burning && wet < .6 } : spot; fx.smokeColumn(batch, s, t, lit, { strength: s.strength, wind, windZ, tone: s.burning ? .13 : .24, height: s.burning ? 150 : 100, count: s.burning ? 17 : 10, glow: s.burning ? this.light.artificial * .8 : 0 }); if (s.burning) { fx.flames(batch, s, t, 1 + 1.3 * this.light.artificial); if (this.light.artificial > .3) batch.puff(s.x, s.y + 12, s.z, 74, [1, .40, .12], (.34 + .05 * Math.sin(t * 9 + s.x)) * this.light.artificial, { add: 1, kind: fx.KIND.glow }); } }
        for (const b of game.buildings) if (b.landmark === 'industrial' && !secondLandmark(b) && occupied(b, 1, b.ny - 1, 1)) for (const [dx, dz, h] of [[.3, .32, 27], [.7, .66, 20]]) fx.smokeColumn(batch, { x: b.x + b.width * dx, y: b.height + h, z: b.z + b.depth * dz }, t, lit, { strength: .75, wind, windZ, tone: .62, height: 120 });
        const vents = this.slots.flatMap(q => q.vents || []).filter(v => game.terrainAt(v[0], v[1] - 14, v[2])).map(v => ({ v, d: Math.hypot(v[0] - view.eye[0], v[2] - view.eye[2]) })).filter(q => q.d < 900).sort((a, b) => a.d - b.d).slice(0, 7);
        for (const { v: [x, y, z, k] } of vents) fx.smokeColumn(batch, { x, y, z }, t, lit, { strength: k * .42, wind, windZ, tone: .7, height: 46, count: 6 });
        for (const q of this.towers) if (q.shown) this.towerDust(batch, q, t, reduced);
        const heli = this.life?.heli; if (heli) { const [x, y, z] = heli.pose, g = heli.goal; batch.puff(x, y - 1, z, 9, Math.sin(t * 6) > 0 ? [1, .3, .2] : [.9, .95, 1], .5, { add: 1, kind: fx.KIND.glow }); if (this.light.artificial > .25 && Math.hypot(g[0] - x, g[2] - z) < 160) batch.beam([x, y, z], [g[0], 5, g[2]], 1.5, 22, view.eye, [.95, .97, 1], .34 * this.light.artificial); }
        for (const [x, y, z] of this.land?.fountains || []) if (Math.hypot(x - view.eye[0], z - view.eye[2]) < 900) for (let i = 0; i < 12; i++) { const k = (t * .8 + i * .37) % 1, a = i * 2.399, r = k * 6.4; batch.puff(x + Math.cos(a) * r, y + 9 * k - 15 * k * k, z + Math.sin(a) * r, .7 + k * .9, lit.map(v => Math.min(1, v * 1.02)), .55 * (1 - k * .7)); }
        const truck = this.life?.truck; if (truck?.arrived && truck.goal[1] > 0 && t % 60 < 40) { const [gx, gy, gz] = truck.goal, d = Math.hypot(gx - truck.pose[0], gz - truck.pose[2]); if (d < 130) fx.waterJet(batch, [truck.pose[0], truck.pose[1] + 9, truck.pose[2]], [gx, Math.min(gy, 95), gz], t, lit); }
      }
      for (const b of game.buildings) if (b.landmark === 'harbor' && !secondLandmark(b) && this.light.artificial > .3 && occupied(b, 1, b.ny - 1, 1)) {
        const a = reduced ? 1 : t * .55, from = [b.x + b.width / 2, b.height + 8.5, b.z + b.depth / 2]; for (const s of [0, Math.PI]) batch.beam(from, [from[0] + Math.cos(a + s) * 420, from[1] - 14, from[2] + Math.sin(a + s) * 420], 3, 44, view.eye, [1, .91, .66], .34 * this.light.artificial);
        batch.puff(...from, 17, [1, .88, .6], .55 * this.light.artificial, { add: 1, kind: fx.KIND.glow });
      }
      for (const b of this.blasts || []) {
        const age = (this.clock - b.start) / 1000; if (age < 0) continue;
        if (b.type === 'gas') fx.explosion(batch, { ...b, age }, lit, reduced);
        else if (b.type === 'spray') { fx.splash(batch, { ...b, age }, lit, true); if (!reduced) for (let i = 0; i < 46; i++) { const h = hash(i * 3), a = i * 2.399, r = (8 + h * 26) * age, y = b.y + (18 * h) * age - 42 * age * age; if (y > 2 && age < 2.4) batch.puff(b.x + Math.cos(a) * r, y, b.z + Math.sin(a) * r, 2.6 + age * 3, lit.map((v, k) => Math.min(1, v * [.80, .95, 1.02][k])), .7 * (1 - age / 2.4), { seed: h }); } }
        else if (b.type === 'prize' && age < 1.8) for (let i = 0; i < 22; i++) { const h = hash(i * 5), a = i * 2.399 + age, r = b.radius * (.4 + age * (1 + h)); batch.streak(b.x + Math.cos(a) * r, b.y + age * (22 + h * 24) - age * age * 9, b.z + Math.sin(a) * r, [0, 1, 0], 2.2, .9, [1, .86, .38], 1 - age / 1.8); }
        else if (b.type === 'flash' && age < .5) { batch.puff(b.x, b.y, b.z, 14 + age * 60, [1, .9, .55], 1 - age * 2, { add: 1, kind: fx.KIND.glow }); batch.puff(b.x, b.y, b.z, 6 + age * 50, [1, .94, .7], .8 - age * 1.6, { add: .5, kind: fx.KIND.ring }); }
        else if (b.type === 'bounce' && age < .7) { const k = age / .7; batch.flat(b.x, b.y + .8, b.z, 5 + k * 26, [.62, 1, .66], .85 * (1 - k), { add: .5 }); for (let i = 0; i < 12 && !reduced; i++) { const a = i * .524, h = hash(i); batch.streak(b.x + Math.cos(a) * k * 20, b.y + 26 * k * h - 22 * k * k, b.z + Math.sin(a) * k * 20, [Math.cos(a), .5, Math.sin(a)], 2.4, .7, [1, .62, .76], 1 - k); } }
        else if (b.type === 'thud') fx.dust(batch, { x: b.x, y: b.y, z: b.z, ground: b.y, age: age + .3, amount: b.amount || 12 }, lit, reduced);
        else if (b.type === 'landing' && age < 1.3) {
          const k = age / 1.3, size = b.size || 1, stone = lit.map((v, i) => v * [.80, .74, .64][i]); batch.flat(b.x, b.y + 1.2, b.z, size * 8 + size * 30 * (1 - (1 - k) ** 2), stone, .6 * (1 - k) ** 1.5);
          if (!reduced) for (let i = 0; i < 26; i++) { const h = hash(i * 3 + b.x), a = i * 2.399, r = size * (6 + (12 + 16 * h) * (1 - Math.exp(-age * 4))); batch.puff(b.x + Math.cos(a) * r, b.y + 2 + h * 3 + age * 5 * h, b.z + Math.sin(a) * r, (3 + k * 7 + h * 2) * size, stone, .55 * (1 - k) * smoothstep(age * 14), { seed: h, spin: a }); if (i < 12) { const y = 26 * h * age - 46 * age * age; if (y > 0) batch.puff(b.x + Math.cos(a) * r * 1.2, b.y + 1 + y, b.z + Math.sin(a) * r * 1.2, .7 + h * .6, stone.map(v => v * .6), .9, { kind: fx.KIND.dot }); } }
        }
      }
      if (!reduced) for (const q of this.towers) if (q.settled && q.q.age - q.q.duration < 5.4) this.toppleClouds(batch, q.q, q.q.age - q.q.duration);
      for (const c of game.collapses || []) fx.dust(batch, { x: c.x, y: c.y, z: c.z, age: c.age, amount: c.cells.length }, lit, reduced);
      for (const p of game.props || []) if (!p.alive && this.fallen?.has(p.id)) { const age = (this.clock - this.fallen.get(p.id)) / 1000; if (p.type === 'airship' && age > 0 && age < 3.2) { const y = p.y - age * age * 26; if (y > 4) { fx.flames(batch, { x: p.x, y, z: p.z }, t + age, 2.4); fx.smokeColumn(batch, { x: p.x, y, z: p.z }, t + age, lit, { strength: 1.2, wind, windZ }); } } if (p.type === 'crane' && age > .9) fx.dust(batch, { x: p.x, y: 10, z: p.z, age: age - .9, amount: 50 }, lit, reduced); }
      for (const p of game.props || []) if (p.alive && p.type === 'crate') { batch.puff(p.x, p.y + 5, p.z, 15, [1, .84, .4], .26 + .08 * Math.sin(t * 3 + p.id), { add: 1, kind: fx.KIND.glow }); }
      // Drivers caught by the blast lean on their horns.
      if (!reduced && this.life?.alarms.length) { let left = 14; for (const a of this.life.actors) if (a.alarmed && a.pace < .3 && left > 0 && hash(a.phase * 3.1) < .6) { const far = Math.hypot(a.pose[0] - view.eye[0], a.pose[1] - view.eye[1], a.pose[2] - view.eye[2]); if (far > 800) continue; left--; for (const d of [0, .33]) { const k = (this.life.time * 1.4 + a.phase + d) % 1; batch.puff(a.pose[0], a.pose[1] + 8, a.pose[2], 1.6 + k * 4.5, [1, .88, .5], .7 * (1 - k) * smoothstep(k * 6), { kind: fx.KIND.ring }); } } }
      if (!this.reel && !reduced) this.wonders?.effects(batch, view, lit);
      if (this.land?.kind === 'island') this.volcanic(batch, game, view, t, lit, reduced);
      if (this.light.weather.bolts) this.lightning(batch, t, reduced);
      // Both players stand firmly on their roofs: a soft dark spot where feet meet the ground.
      for (const g of game.gorillas) if (g.alive !== false && !g.aloft) batch.flat(g.x, g.y + .5, g.z, 13, [.03, .035, .05], .42, { kind: fx.KIND.dot });
      this.blueLights(batch, t, view, reduced); if (!reduced) this.rescue(batch, t, this.lit); this.searchBeams(batch, game, view, reduced);
    }
    /* The mountain breathes: smoke, a glow over the crater and along the lava. In the volcano city it also marks the house
       it is going to hit and hurls a burning rock there, which the engine lets strike after LOB seconds. */
    volcanic(batch, game, view, t, lit, reduced) {
      const fx = window.GorillaEffects3D, v = this.land.volcano, y = this.land.height(v.x, v.z), lava = game.lava, age = Number.isFinite(lava?.age) ? lava.age : null, due = game.eruptsIn, dark = this.light.artificial, rage = age !== null ? 1 : due === 1 ? .5 : 0;
      fx.smokeColumn(batch, { x: v.x, y: y + 12, z: v.z }, t * (.5 + rage * .5), lit, { strength: reduced ? .4 : 1.5 + rage, wind: game.wind || 0, windZ: game.windZ || 0, tone: .55 - rage * .2, height: 150 + 90 * rage, count: 13 }); batch.puff(v.x, y + 18, v.z, 62 + 40 * rage, [1, .42, .16], .2 + .5 * dark + .25 * rage, { add: 1, kind: fx.KIND.glow });
      this.lavaRuns ??= new WeakMap(); let runs = this.lavaRuns.get(this.land); if (!runs) this.lavaRuns.set(this.land, runs = Array.from({ length: BIOME.volcano.count }, (_, i) => BIOME.volcano.flow(this.land, i)));
      for (const run of runs) for (let i = 1; i < run.length; i += 2) { const p = run[i], hot = 1 - i / run.length, k = reduced ? 1 : .85 + .15 * Math.sin(t * 1.3 + i); batch.puff(p[0], p[1] + 3, p[2], 13 + 9 * hot, [1, .38, .12], (.10 + .24 * dark) * (.35 + hot) * k, { add: 1, kind: fx.KIND.glow }); }
      if (!reduced) for (let i = 0; i < 7 + 26 * rage; i++) { const k = (t * (.32 + hash(i) * .2) + hash(i * 3)) % 1, a = hash(i * 7 + Math.floor(t * .3 + hash(i * 3))) * 6.28, r = (18 + 46 * rage) * k * (.4 + hash(i * 5)), up = (70 + 90 * rage) * k * (1.5 - 1.4 * k); batch.puff(v.x + Math.cos(a) * r, y + 14 + up, v.z + Math.sin(a) * r, 1.6 + rage, [1, .66 - .4 * k, .2], (1 - k) * .9, { add: .8, kind: fx.KIND.dot }); }
      if (!lava) return; const T = window.Gorillas3D.LOB, k = age === null ? 0 : clamp(age / T, 0, 1);
      // Mark of the next strike: a ring of embers on the roof, closer and quicker the nearer it comes.
      const near = due === null ? 0 : (5 - Math.min(4, due)) / 4, beat = reduced ? 1 : .8 + .2 * Math.sin(t * (2 + 4 * near)); batch.flat(lava.x, lava.y + 1.4, lava.z, 20 + 6 * beat, [1, .36, .12], (.35 + .45 * near) * beat, { add: .4 }); batch.flat(lava.x, lava.y + 1.5, lava.z, 9, [1, .55, .2], .3 + .4 * near, { add: .5, kind: fx.KIND.dot });
      batch.beam([lava.x, lava.y + 2, lava.z], [lava.x, lava.y + 70, lava.z], 5, 1.5, view.eye, [1, .42, .14], .10 + .16 * near);
      if (age === null || k >= 1) return; const at = q => { const e = clamp(q, 0, 1), peak = 210; return [v.x + (lava.x - v.x) * e, y + 20 + (lava.y - y - 20) * e + 4 * peak * e * (1 - e), v.z + (lava.z - v.z) * e]; }, p = at(k);
      for (let i = 0; i < (reduced ? 6 : 22); i++) { const q = at(k - i * .012), h = i / 22; batch.puff(q[0], q[1], q[2], 9 + 16 * h, h < .4 ? [1, .55 - h * .7, .14] : lit.map(c => c * .4), (1 - h) * .8, { add: h < .4 ? .7 : 0, seed: hash(i), spin: i }); } batch.puff(p[0], p[1], p[2], 8, [.24, .15, .12], 1, { kind: fx.KIND.dot }); batch.puff(p[0], p[1], p[2], 34, [1, .5, .16], .8, { add: 1, kind: fx.KIND.glow });
    }
    // Lightning far behind the city: one soft bolt every few seconds and never a flicker. None with reduced motion.
    lightning(batch, t, reduced) {
      if (reduced) return; const fx = window.GorillaEffects3D, beat = Math.floor(t / 7.5), at = t - beat * 7.5 - 2 * hash(beat * 1.7); if (at < 0 || at > .9) return; const b = this.land?.bounds; if (!b) return;
      const glow = at < .08 ? at / .08 : 1 - (at - .08) / .82, x = b.left - 500 + (b.right - b.left + 1000) * hash(beat * 3.1), z = b.back - 700 - 500 * hash(beat * 5.3), color = [.78, .86, 1]; batch.puff(x, 520, z, 460, color, .5 * glow, { add: 1, kind: fx.KIND.glow });
      let p = [x, 560, z]; for (let i = 0; i < 9; i++) { const q = [p[0] + (hash(beat + i * 3.3) - .5) * 90, p[1] - 58, z], l = Math.hypot(q[0] - p[0], q[1] - p[1]); batch.streak((p[0] + q[0]) / 2, (p[1] + q[1]) / 2, z, [(q[0] - p[0]) / l, (q[1] - p[1]) / l, 0], l * .56, 3.6 - i * .2, color, glow); p = q; }
    }
    // The fire engine sprays in an arc at what burns; dust hangs where the digger bites.
    rescue(batch, t, lit) {
      const fx = window.GorillaEffects3D, k = this.life?.truck; if (k?.arrived && k.goal) {
        k.wet ??= this.life.time; const since = this.life.time - k.wet, from = [k.pose[0], k.pose[1] + 9, k.pose[2]], to = [k.goal[0], Math.min(k.goal[1] || 6, 150), k.goal[2]], l = Math.hypot(to[0] - from[0], to[2] - from[2]);
        if (since < 26 && l < 170) for (let i = 0; i < 34; i++) { const q = (i / 34 + t * .9) % 1, wob = (hash(i * 3) - .5) * 5 * q, y = from[1] + (to[1] - from[1]) * q + (18 + l * .16) * 4 * q * (1 - q); batch.puff(from[0] + (to[0] - from[0]) * q + wob, y, from[2] + (to[2] - from[2]) * q - wob, 1.3 + 4.2 * q, [.78, .88, .96].map((v, c) => Math.min(1, v * lit[c] * 1.5 + .08)), .5 * smoothstep(since) * (1 - smoothstep((since - 23) / 3)), { seed: hash(i) }); }
      }
      const d = this.life?.gang?.[0], work = this.life?.digging; if (!work) return; const phase = work / 6 % 1, face = Math.atan2(d.goal[0] - d.pose[0], d.goal[2] - d.pose[2]); if (phase < .4) for (let i = 0; i < 9; i++) { const a = i * 2.4, q = (phase * 2.5 + i * .11) % 1; batch.puff(d.pose[0] + Math.sin(face) * 19 + Math.cos(a) * 8 * q, 4 + 12 * q, d.pose[2] + Math.cos(face) * 19 + Math.sin(a) * 8 * q, 4 + 9 * q, lit.map((v, c) => v * [.76, .70, .60][c]), .38 * (1 - q), { seed: hash(i) }); }
    }
    // What the hoses have reached smokes less and no longer burns.
    doused(s) {
      const k = this.life?.truck, now = k?.wet != null ? [{ x: k.goal[0], z: k.goal[2], long: this.life.time - k.wet }] : [];
      return Math.max(0, ...[...now, ...this.life?.quenched || []].map(q => Math.hypot(s.x - q.x, s.z - q.z) < 45 ? smoothstep((q.long - 6) / 16) : 0));
    }
    // Blue light sweeps over the closed street.
    blueLights(batch, t, view, reduced) {
      const fx = window.GorillaEffects3D, dark = this.light.artificial; (this.closures?.gates || []).forEach((g, i) => { const on = Math.sin(t * 7 + i * 1.7), [x, y, z] = g.light; batch.puff(x, y, z, 15 + 7 * Math.abs(on), on > 0 ? [.22, .48, 1] : [.42, .66, 1], .30 + .34 * dark, { add: 1, kind: fx.KIND.glow }); if (dark > .2) batch.flat(x, 1.6, z, 26, [.16, .34, .9], (.10 + .22 * Math.max(0, on)) * dark, { add: 1, kind: fx.KIND.dot }); });
      // Patrol cars and the fire engine stay visible as blue sparks from the far end of the city.
      for (const [i, k] of [this.life?.truck, ...(this.life?.squad || [])].entries()) if (k) { const [x, y, z] = k.pose, far = Math.hypot(x - view.eye[0], y - view.eye[1], z - view.eye[2]), on = reduced ? .6 : Math.sin(t * 8 + i * 2.1), size = Math.max(17, far * .046); batch.puff(x, y + 9, z, size * (.8 + .35 * Math.abs(on)), on > 0 ? [.20, .46, 1] : [.50, .72, 1], .42 + .3 * dark, { add: 1, kind: fx.KIND.glow }); batch.puff(x, y + 9, z, size * .2, [.75, .88, 1], .9 * Math.abs(on), { add: 1, kind: fx.KIND.dot }); }
    }
    // Grit from the breaking edge while it falls, a long rolling cloud once it lies.
    towerDust(batch, tower, t) {
      const fx = window.GorillaEffects3D, { pivot: p, dir: d, height, width, age, duration, angle, id } = tower.q, after = age - duration, a = angle * Math.min(1, age / duration) ** 2;
      if (after < .4) for (let i = 0; i < 26; i++) { const h = hash(i * 3 + id), k = (t * (.7 + h * .5) + i * .37) % 1, f = h < .5 ? 0 : height * hash(i * 7) * .9, w = (hash(i * 11) - .5) * width, y = p.y + Math.cos(a) * f - k * k * 34; if (y > 3) batch.puff(p.x + d.x * Math.sin(a) * f + d.z * w, y, p.z + d.z * Math.sin(a) * f + d.x * w, 3 + k * 9, this.lit.map((v, j) => v * [.72, .66, .56][j]), .5 * (1 - k) * smoothstep(k * 6) * smoothstep(age * 2), { seed: h }); }
      // Puffs stay where the house has been a moment ago, so its upper half and every joint draw a train of dust.
      if (after < 1.1) for (let i = 0; i < 64; i++) {
        const h = hash(i * 5.3 + id), k = hash(i * 9.1 + id), old = (i % 16 + h) * .075, born = age - old; if (born < duration * .18 || born > duration) continue; const j = tower.mesh.joints[i % 4 - 1], f = j ? j.y - p.y : height * (.35 + .65 * k), s = (hash(i * 3.7) - .5) * width, back = j ? 0 : -10 * h;
        const [x, y, z] = this.bend(tower, [p.x + d.x * back + d.z * s, p.y + f, p.z + d.z * back + d.x * s], born / duration, tower.mesh.joints.filter(q => q.y < p.y + f - .1).length), life = old / 1.25, speed = Math.min(1, (born / duration) * 1.6); if (y > 3) batch.puff(x + (h - .5) * 6, y - old * 7, z + (k - .5) * 6, 4 + life * 15, this.lit.map((v, c) => v * [.76, .70, .60][c]), .62 * speed * (1 - life) * smoothstep(old * 9), { seed: h, spin: k * 6 });
      }
      if (after >= 0) this.toppleClouds(batch, tower.q, after);
    }
    toppleClouds(batch, q, after) {
      const n = clamp(Math.round(q.height / 26), 2, 6); for (let i = 0; i < n; i++) { const f = q.height * (i + .6) / n * Math.sin(q.angle); window.GorillaEffects3D.dust(batch, { x: q.pivot.x + q.dir.x * f, y: 14, z: q.pivot.z + q.dir.z * f, age: after * 1.1 + .22 - i * .05, amount: clamp(q.width * 2.2, 50, 130) }, this.lit); }
    }
    // Marks in the world that help aiming: last flight, its end, rings and light columns at the players.
    guides(batch, game, view, reduced) {
      const fx = window.GorillaEffects3D, t = this.windowTime || 0, now = this.clock / 1000;
      this.stage.forEach((g, i) => {
        if (!g.alive) return; const active = game.turn === i && game.phase === 'aiming', far = Math.hypot(g.x - view.eye[0], g.y - view.eye[1], g.z - view.eye[2]), c = signalColors[i], pulse = active && !reduced ? .5 + .5 * Math.sin(now * 3.2) : .4;
        const width = Math.max(2.4, far * .0045); batch.beam([g.x, g.y + 30, g.z], [g.x, g.y + 30 + Math.max(46, far * .11), g.z], width, width * .6, view.eye, c, active ? .55 + .2 * pulse : .34, .35);
        // Dark where the feet meet the roof, so that nobody floats when no sun casts a shadow. A jump lifts it off and it fades.
        const ground = g.leap || g.fall ? 0 : 1; if (ground) { batch.flat(g.x, g.y + 1.6, g.z, 17, [.03, .05, .07], .62, { kind: fx.KIND.glow }); batch.flat(g.x, g.y + 1.65, g.z, 10.5, [.03, .05, .07], .36, { kind: fx.KIND.dot }); }
        // A quiet mark on the roof: near by it only hints at whose turn it is, from afar it helps to find the ape.
        const away = smoothstep((far - 220) / 480); const R = 15 + 7 * away + (active ? pulse * .8 : 0), thin = .32 + far * .0011, n = 28; for (let k = 0; k < n; k++) { const q = (k + .5) / n * Math.PI * 2; batch.streak(g.x + Math.cos(q) * R, g.y + 1.8, g.z + Math.sin(q) * R, [-Math.sin(q), 0, Math.cos(q)], Math.PI * R / n * 1.25, thin, c, (active ? .62 : .4) + .3 * away, .15); }
      });
      this.stage.forEach(g => { if (g.alive && g.dazed) fx.stars(batch, g, t, reduced); });
      for (const s of this.signs || []) this.fallShadow(batch, s, now, reduced);
      if (this.jump && game.phase === 'aiming') fx.jumpMarks(batch, this.jump.list, this.jump.index, game.gorillas[game.turn], view.eye, now, reduced);
      if (game.options?.trace === false || !game.history || this.jump) return;
      game.history.forEach((h, i) => {
        if (!h?.path?.length) return; const mine = game.phase === 'aiming' ? game.turn === i : game.turn === i; if (!mine) return;
        const flying = game.phase === 'flying'; fx.trace(batch, h.path, signalColors[i], view.eye, t, { alpha: h.stale ? .22 : flying ? .35 : .92, spacing: 15 }); if (h.impact) fx.impactMarker(batch, h.impact, signalColors[i], view.eye, now);
      });
    }
    trails(batch, shots) {
      for (const s of shots || []) { const list = [...(s.trail || []), s], heavy = s.type === 'heavy'; for (let i = 1; i < list.length; i++) { const a = list[i - 1], b = list[i], k = i / list.length, d = [b.x - a.x, b.y - a.y, b.z - a.z], l = Math.hypot(...d); if (l > .2) batch.streak((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2, d, l * .62, (heavy ? 2.4 : 1.5) * k + .3, s.charged ? [1, .95, .55] : [1, .85, .45], .62 * k * k, .55); } if (s.charged) batch.puff(s.x, s.y, s.z, 22, [1, .9, .45], .7, { add: 1, kind: 3 }); }
    }
    closeReplay() { this.replay = null; if (this.replayPanel) this.replayPanel.hidden = true; }
    observeReplay(game) {
      if (this.cachedGame !== game || (this.replay && this.replay.round !== game.round) || game.options.replay === false || game.phase === 'flying') this.closeReplay();
      if (game.phase !== 'impact' || this.seenImpact === game.impact) return;
      this.seenImpact = game.impact;
      // Where the replay has no place of its own it would hide the thrower whose turn it is by then: none at all.
      if (this.layout && !this.layout.stacked) return;
      if (game.options.replay === false || !game.shot || !game.impact || this.cachedGame !== game || game.impact.age > .2) return;
      this.closeReplay();
      this.replay = { clip: new ImpactReplay(game.shot, game.impact, game.wind, game.options.gravity, game.windZ), start: this.clock, round: game.round, before: new Map(), props: this.propsNow || game.props || [], gorillas: game.gorillas.map((g, i) => ({ ...g, fall: null, y: g.fall ? g.fall.from : g.y, alive: g.alive || (game.impact.type === 'gorilla' && game.impact.player === i) })) };
      this.replay.clip.look(game, this.stood);
      const m = this.scratch.clear(); for (const p of this.replay.props) if (p.alive) { propModel(m, p); if (p.type === 'crane') craneModel(m, p, p.angle); if (p.type === 'crate') m.appendMoved(this.crate ??= crateModel(), p.x, p.y + 5, p.z, .5); } this.upload(this.buffers.propsBefore, m);
      this.replayPanel.hidden = false; const title = this.replayPanel.querySelector('.replay-heading span'); if (title) title.textContent = '↶ EINSCHLAG · REPLAY';
    }
    // Buildings touched by the current throw are kept in their earlier state for the slow-motion inset.
    keepBefore(changed) {
      const r = this.replay; if (!r || !changed.size) return; for (const [i, old] of changed) if (!r.before.has(i)) r.before.set(i, { ...old });
      let count = 0; for (const b of r.before.values()) { b.start = count; b.far = 0; count += b.count; } const all = new Uint8Array(count * STRIDE); for (const b of r.before.values()) all.set(b.bytes, b.start * STRIDE);
      const gl = this.gl, q = this.buffers.before; gl.bindBuffer(gl.ARRAY_BUFFER, q.id); gl.bufferData(gl.ARRAY_BUFFER, all, gl.DYNAMIC_DRAW); q.count = count;
    }
    // Chain reactions: the clip waits for the end of the falling and then goes on to the house that decided the throw.
    followFall(game, replay, elapsed) {
      if (replay.clip.fall || elapsed < replay.clip.approach + .9) return; const running = game.phase === 'impact' && (game.topples || []).some(q => q.age < q.duration + .15), fall = running ? null : decisiveFall(game), tower = fall && this.towers.find(t => t.live === fall && t.mesh);
      replay.waiting = running; if (!tower) return; replay.clip.follow(fall, elapsed);
      const { mesh } = tower, out = mesh.out.slice(), aspect = this.layout.replay.width / (this.layout.replay.height - 30), s = towerView(game, tower.q, null), wish = { yaw: s.side + (Math.cos(s.side - this.camera.pose.yaw) < 0 ? Math.PI : 0), pitch: .42, distance: s.distance * .82 * Math.max(1, 1.45 / aspect), target: [s.x, s.y, s.z] }, free = clearPose(game, wish, s.extra, (target, eye) => fallHidden(game, tower.q, eye) * 9);
      // A copy of its mesh, so that the pieces in the street stay as they are.
      replay.tower = { ...tower, mesh: { ...mesh, out, outF: new Float32Array(out.buffer), outN: new Int8Array(out.buffer) }, shown: true, settled: false, remains: null }; replay.fallView = { eye: eyeOf(free), target: free.target }; const title = this.replayPanel.querySelector('.replay-heading span'); if (title) title.textContent = '↶ EINSTURZ · REPLAY';
    }
    replaySlot(ratio, progress) {
      const slot = this.layout.replay, w = slot.width, h = slot.height - 30, x = slot.left, y = slot.top + 27, gl = this.gl, left = Math.round(x * ratio), bottom = Math.round((this.height - y - h) * ratio), width = Math.round(w * ratio), height = Math.round(h * ratio);
      Object.assign(this.replayPanel.style, { left: `${x}px`, top: `${y - 27}px`, width: `${w}px`, height: `${h + 30}px` }); this.replayPanel.querySelector('.replay-progress span').style.width = `${progress * 100}%`;
      this.ctx.clearRect(x - 2, y - 28, w + 4, h + 34); gl.enable(gl.SCISSOR_TEST); gl.scissor(left, bottom, width, height); gl.viewport(left, bottom, width, height); gl.clearColor(...this.light.fog, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT); return { aspect: w / h, height };
    }
    drawFall(game, replay, frame, reduced, ratio) {
      const { tower: t, fallView: { eye, target } } = replay, live = this.towers.find(q => q.live === t.live), { duration, dir: d } = t.live, age = reduced ? duration * .55 : Math.min(frame.fallAge, duration + 2.4), { aspect, height } = this.replaySlot(ratio, frame.progress), gl = this.gl, m = this.dynamicMesh.clear(), actors = this.actorMesh.clear();
      t.q = Object.assign(Object.create(live?.q || t.q), { age: Math.max(0, age) }); this.poseTower(game, t); const k = Math.max(0, Math.min(1, age / duration));
      // Whoever stands on the falling part goes down with it; whoever was struck is there until it arrives.
      const stage = replay.gorillas.map((g, i) => {
        const now = game.gorillas[i], out = !now.alive || game.lastChance?.player === i, struck = age >= duration * .97; if (t.live.rider !== i) return { ...g, alive: g.alive && !(out && struck) }; if (struck || typeof this.bend !== 'function') return { ...g, alive: false };
        const [x, y, z] = this.bend(t, [g.x, g.y, g.z], k, t.mesh.joints?.filter(j => j.y < g.y).length || 0); return { ...g, x, y, z, fall: k > .12 ? { age: age - duration * .12 } : null };
      });
      stage.forEach((g, i) => { if (g.alive) this.gorilla(actors, g, i, reduced ? 0 : this.windowTime * 1000, false, reduced); }); if (!reduced && age > 0) this.crumble(m, t);
      this.setActorLights(stage); this.setExplosionLight(null, true); this.setBananaLight(null);
      const view = this.makeView(eye, target, aspect), towers = this.towers, runs = this.debrisRuns; this.useCity(view); this.drawBuildings(view); this.drawMesh(this.buffers.props); this.drawMesh(this.buffers.cranes);
      // Its own rubble lies there only once the house has come down.
      this.towers = [t]; if (age < duration) this.debrisRuns = runs.filter(r => r.tower !== live); this.drawTowers(view); this.towers = towers; this.debrisRuns = runs; this.drawGround(view);
      this.upload(this.buffers.actors, actors); this.drawActors(this.buffers.actors, height * 1.8); this.upload(this.buffers.dynamic, m); this.drawMesh(this.buffers.dynamic); this.sky.drawSea(view); this.sky.drawDome(view); this.drawCalls += 2;
      if (!reduced && age > 0) { const batch = this.effects.begin(view.right, view.up); this.towerDust(batch, t, this.windowTime || 0, reduced); this.effects.flush(view.matrix, this.sky.noise); this.drawCalls++; }
      gl.disable(gl.SCISSOR_TEST); gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    }
    drawReplay(game, reduced, ratio) {
      // A tower already falling in slow motion from the street needs no second, smaller picture of the same.
      if (this.replay && this.camera.cinema.kind === 'fall') this.closeReplay(); const replay = this.replay; if (!replay) return;
      const elapsed = (this.clock - replay.start) / 1000; this.followFall(game, replay, elapsed); const frame = replay.clip.frame(elapsed); if (frame.fallAge === undefined) replay.clip.look(game, this.stood, elapsed); if (frame.done && !(replay.waiting && game.phase === 'impact')) { this.closeReplay(); return; }
      if (frame.fallAge !== undefined) { this.drawFall(game, replay, frame, reduced, ratio); return; }
      const gl = this.gl, { aspect, height } = this.replaySlot(ratio, frame.progress), clip = replay.clip, impactAge = reduced ? .28 : frame.impactAge, early = impactAge < 0, m = this.dynamicMesh.clear(), actors = this.actorMesh.clear(), present = i => early || clip.hit.type !== 'gorilla' || clip.hit.player !== i;
      replay.gorillas.forEach((g, i) => { if (present(i)) this.gorilla(actors, g, i, 0, false, true); }); if (early) this.banana(m, { ...clip.shot, ...frame.point, time: elapsed * 1.65 });
      this.setActorLights(replay.gorillas.map((g, i) => ({ ...g, alive: g.alive && present(i) }))); this.setExplosionLight({ ...clip.hit, age: impactAge }, reduced); this.setBananaLight(early ? { ...frame.point, charged: clip.shot.charged } : null);
      const view = this.makeView(clip.eye, clip.target, aspect); this.useCity(view); this.drawBuildings(view, early ? replay.before : null); if (early && replay.before.size) this.drawHouses([...replay.before.values()], [0, 2, 1], this.buffers.before); this.drawMesh(this.buffers[early ? 'propsBefore' : 'props']); if (!early) { this.drawMesh(this.buffers.cranes); this.drawTowers(view); } this.drawGround(view);
      this.upload(this.buffers.actors, actors); this.drawActors(this.buffers.actors, height); this.upload(this.buffers.dynamic, m); this.drawMesh(this.buffers.dynamic);
      this.sky.drawSea(view); this.sky.drawDome(view); this.drawCalls += 2;
      if (!early) { const batch = this.effects.begin(view.right, view.up); this.explosion(batch, { ...clip.hit, age: impactAge }, reduced); this.effects.flush(view.matrix, this.sky.noise); this.drawCalls++; }
      gl.disable(gl.SCISSOR_TEST); gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    }
    project(x, y, z) { const m = this.mvp, w = m[3] * x + m[7] * y + m[11] * z + m[15]; return { x: ((m[0] * x + m[4] * y + m[8] * z + m[12]) / w * .5 + .5) * this.width, y: (.5 - (m[1] * x + m[5] * y + m[9] * z + m[13]) / w * .5) * this.height, visible: w > 0 }; }
    // Slow machines render fewer pixels before they drop frames.
    adapt(delta, paused) {
      if (paused || !(delta > 0) || delta > 250) return; this.pace = (this.pace ?? delta) + (delta - (this.pace ?? delta)) * .04; if (++this.paceFrames < 90) return; this.paceFrames = 0;
      if (this.pace > 24 && this.resolution > .55) { this.resolution = Math.max(.55, this.resolution * .82); if (this.resolution < 1) this.drops = (this.drops || 0) + 1; } else if (this.pace < 17.6 && this.resolution < 1 && !this.settled) { this.resolution = Math.min(1, this.resolution * 1.1); if (this.pace > 16.9) this.settled = true; }
    }
    hideWonders(game) {
      // An inflatable or a cat needs a whole, empty roof: no missing top floor, nothing standing on it, no wind turbine.
      this.wonders = new WONDERS.Wonders(game, this.land, i => { const b = game.buildings[i]; return ![...(b.removed0 || [])].some(c => c >= b.nx * b.nz * (b.ny - 1)) && !(game.props || []).some(p => p.building === i) && !this.windSites?.some(s => s.y > 1 && s.x >= b.x && s.x <= b.x + b.width && s.z >= b.z && s.z <= b.z + b.depth); });
    }
    syncCity(game) {
      // The city is the same as long as its plots are: a new round, a film or a loaded copy only models the houses that differ.
      const fresh = this.cityPlots !== game.plots, started = this.now(); this.cityRound = game.round;
      if (fresh) { this.cityPlots = game.plots; this.buildGround(game); this.camera.volcano = this.land.volcano ?? null; this.hideWonders(game); }
      const changed = this.syncBuildings(game, fresh); this.syncProps(game, fresh); if (fresh || changed.size) this.cacheHeights(game);
      this.rebuildTime = this.now() - started; return changed;
    }
    draw(game, time, aim, reduced, paused = false) {
      this.drawCalls = 0; if (this.lost) return; this.lastAim = aim;
      const width = this.canvas.clientWidth, height = this.canvas.clientHeight; if (!width || !height) return;
      this.paceFrames ??= 0; this.adapt(time - (this.lastTime ?? time), paused);
      const ratio = Math.min(window.devicePixelRatio || 1, 1.75) * (this.resolution || 1), hudRatio = Math.min(window.devicePixelRatio || 1, 2);
      if (this.canvas.width !== Math.round(width * ratio) || this.canvas.height !== Math.round(height * ratio)) { this.canvas.width = Math.round(width * ratio); this.canvas.height = Math.round(height * ratio); }
      if (this.hud.width !== Math.round(width * hudRatio) || this.hud.height !== Math.round(height * hudRatio)) { this.hud.width = Math.round(width * hudRatio); this.hud.height = Math.round(height * hudRatio); }
      this.width = width; this.height = height; this.ctx.setTransform(hudRatio, 0, 0, hudRatio, 0, 0);
      const elapsed = paused ? 0 : Math.max(0, Math.min(50, time - (this.lastTime ?? time))); this.clock += elapsed; this.camera.lag = paused ? 0 : Math.max(0, time - (this.lastTime ?? time)) - elapsed; this.windowTime = (this.windowTime || 0) + (reduced ? 0 : elapsed / 1000 * (this.reel ? 1 : this.camera.cinema.rate)); this.lastTime = time;
      // The film shows a shadow of the match; the real game waits untouched behind it.
      if (this.reel && (this.reel.game !== game || reduced)) this.stopFilm(); const reel = this.reel, real = game;
      if (reel) { if (!this.waiting) reel.step(elapsed / 1000); game = reel.shadow; this.showHour = reel.hour ?? null; this.searchlights = reel.ship?.flying ? [reel.peak.x, reel.peak.y + 300, reel.peak.z] : reel.shadow.crowned ? [reel.peak.x, reel.peak.y + 11.2, reel.peak.z] : null; }
      if (this.dawnRun && !this.stepDawn(game, reduced)) this.stopDawn();
      this.observeEvents(game, reduced); if (!reel) this.rememberProps(game); this.arrange(game, width, height);
      this.camera.hero = !reel && Number.isInteger(game.winner) && game.phase !== 'impact' && !game.gorillas[game.winner].fall ? this.perchPlace(game, game.gorillas[game.winner], game.winner) : null;
      const pose = reel ? reel.pose : this.camera.update(game, this.clock, reduced, width / height), dist = pose.distance * Math.max(1, 1.45 / (width / height)), jolt = this.camera.jolt();
      let eye = [pose.target[0] + Math.sin(pose.yaw) * Math.cos(pose.pitch) * dist, pose.target[1] + Math.sin(pose.pitch) * dist, pose.target[2] + Math.cos(pose.yaw) * Math.cos(pose.pitch) * dist];
      // A chasing camera climbs over roofs instead of ending up inside a house.
      let lift = 0; while (lift < 260 && game.terrainAt(eye[0], Math.max(1, eye[1] + lift - 10), eye[2])) lift += 8;
      this.lift = lift > (this.lift || 0) || reduced ? lift : (this.lift || 0) + (lift - (this.lift || 0)) * (1 - Math.exp(-elapsed * .003)); eye = eye.map((v, i) => v + jolt[i] + (i === 1 ? this.lift : 0)); const target = pose.target.map((v, i) => v + jolt[(i + 1) % 3] * .5);
      const gl = this.gl; this.observeReplay(game);
      this.observeLight(game); const running = this.showHour !== null && this.showHour !== undefined || Boolean(this.showWeather), lightingChanged = this.shadowDue && (!running || this.clock - (this.shadowClock ?? -1e9) > 45);
      const cityChanged = this.cachedGame !== game || this.revision !== game.revision || this.cityRound !== game.round || this.waiting || this.leapHome !== (this.leapHome = game.gorillas.find(g => g.leap)?.leap.building), craneKey = (game.props || []).reduce((s, p) => s + (p.type === 'crane' ? p.angle : 0), 0);
      if (cityChanged) { const changed = this.syncCity(game); if (changed) this.keepBefore(changed); } else if (craneKey !== this.craneKey) this.syncProps(game);
      if (!this.land) return; const settled = this.observeTopples(game, reduced); for (const t of this.towers) if (t.shown) this.poseTower(game, t);
      const falling = this.towers.some(t => t.shown), late = falling && this.clock - (this.shadowClock ?? -1e9) > 120;
      if (cityChanged && !this.waiting || lightingChanged || settled || late || craneKey !== this.craneKey && this.clock - (this.shadowClock ?? -1e9) > 60) { this.shadowClock = this.clock; this.shadowDue = false; this.cacheShadows(game); } else if (craneKey === this.craneKey && !cityChanged && !falling) this.warm();
      this.craneKey = craneKey; this.cachedGame = game; this.revision = game.revision;
      gl.viewport(0, 0, this.canvas.width, this.canvas.height); gl.clearColor(...this.light.fog, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      this.applyLighting(game);
      const burst = (this.blasts || []).filter(b => b.type === 'gas').map(b => ({ ...b, age: (this.clock - b.start) / 1000 })).find(b => b.age >= 0 && b.age < 1.3);
      this.setExplosionLight(burst || game.impact, reduced); const shots = game.phase === 'flying' ? (game.shots?.length ? game.shots : game.shot ? [game.shot] : []) : []; this.setBananaLight(reel?.ship ? { x: reel.ship.centre[0], y: reel.ship.centre[1] - 14, z: reel.ship.centre[2], charged: reel.ship.power > .5 } : shots[0] || null);
      const view = this.makeView(eye, target, width / height); this.mvp = view.matrix; this.useCity(view);
      this.lens = eye; this.fadeHouses(game, eye, elapsed, reduced); this.drawBuildings(view, this.fades); this.drawMesh(this.buffers.props); this.drawTowers(view); this.drawGround(view); this.drawAmbient(game, reduced);
      // Contact shade and wet mirrors belong to the scene, before apes, sea, sky and effects.
      if (this.fancy) this.drawCalls += this.lens2.shade(view, this.sky.quad, this.canvas.width, this.canvas.height, this.light.weather.wet || 0, () => this.drawSolid(view));
      if (this.actorGame !== game || this.actorRound !== game.round) { this.actorGame = game; this.actorRound = game.round; this.cheerWeights = [0, 0]; this.actorShot = null; this.throwStarts = [-Infinity, -Infinity]; }
      if (game.phase === 'aiming') { game.setAim(aim.angle, aim.direction); this.actorShot = null; }
      // One gesture per throw, at human speed although the flight itself is simulated faster.
      if (game.phase === 'flying' && game.shot && !this.actorShot) { this.actorShot = game.shot; this.throwStarts[game.turn] = this.clock - ((game.shot.before || 0) + game.shot.time) / 3 * 1000; }
      this.stage = game.gorillas.map((g, p) => this.staged(g, p));
      const actors = this.actorMesh.clear(), m = this.dynamicMesh.clear();
      game.gorillas.forEach((g, p) => {
        const goal = Number(game.winner === p && game.phase !== 'impact'); this.cheerWeights[p] = reduced ? goal : this.cheerWeights[p] + (goal - this.cheerWeights[p]) * (1 - Math.exp(-elapsed / 180));
        this.gorilla(actors, this.stage[p], p, this.windowTime * 1000, this.cheerWeights[p], reduced, Number.isFinite(this.throwStarts[p]) ? (this.clock - this.throwStarts[p]) / 1000 : -1);
      });
      if (game.phase === 'aiming' && !this.jump && game.options.aimAssist && [aim.angle, aim.power, aim.direction].every(Number.isFinite)) this.aimArrow(actors, game, aim, eye); this.signs = this.fallSigns(game); for (const s of this.signs) this.fallArrow(s.strong ? actors : m, s, eye);
      const pixel = 2 * Math.tan(Math.PI / 8) / height; for (const s of shots) this.banana(actors, s, Math.hypot(s.x - eye[0], s.y - eye[1], s.z - eye[2]) * pixel * .95);
      const rocket = window.GorillaRocket3D, ship = reel?.ship; if (ship) { reel.stage.eye = eye; reel.stage.wide = Math.min(1, width / height / 1.45); rocket.ship(actors, ship, MAT); rocket.moon(m, reel.stage, eye, MAT); }
      // Sea and sky lie behind the apes, whose traced outline has no depth of its own.
      this.sky.drawSea(view); this.sky.drawDome(view); this.drawCalls += 2; this.useCity(view);
      this.upload(this.buffers.actors, actors); this.drawActors(this.buffers.actors, height, eye);
      this.sun(m, game, eye, time, reduced); for (const site of this.windSites) this[site.type === 'flag' ? 'flag' : 'windsock'](m, site, game.wind, game.windZ, this.windowTime * 1000, reduced);
      this.dynamicProps(m, game, reduced, elapsed); for (const c of game.collapses || []) this.collapse(m, c, reduced); if (!reduced) { for (const t of this.towers) if (t.shown) this.crumble(m, t); for (const hit of game.impacts?.length ? game.impacts : game.impact ? [game.impact] : []) this.shrapnel(m, hit); }
      this.upload(this.buffers.dynamic, m); this.drawMesh(this.buffers.dynamic);
      const batch = this.effects.begin(view.right, view.up); this.atmosphere(batch, game, reduced, view);
      const hits = game.impacts?.length ? game.impacts : game.impact ? [game.impact] : []; for (const hit of hits) this.explosion(batch, hit, reduced);
      if (ship) rocket.effects(batch, reel.stage, ship, reel.aloft, this.lit, window.GorillaEffects3D.KIND); else if (reel) this.filmLines(batch, reel, view); else this.trails(batch, shots); if (!reel) this.guides(batch, game, view, reduced); this.particles = this.effects.flush(view.matrix, this.sky.noise); this.drawCalls++;
      // Dissolved houses come last: their depth would wipe out rings, trails and explosions behind the glass.
      if (this.fades?.size) { this.useCity(view); this.drawFaded(view); }
      if (!reduced && (this.light.weather.flakes || this.light.weather.dust)) { this.sky.drawSnow(view, game.wind, game.windZ); this.drawCalls++; }
      if (!reduced && this.light.weather.rain) { this.sky.drawRain(view, game.wind, game.windZ); this.drawCalls++; }
      if (this.fancy) this.drawCalls += this.lens2.glow(this.sky.quad, this.canvas.width, this.canvas.height, .12 + .34 * this.light.artificial, .90 - .22 * this.light.artificial);
      if (reel) { this.tabs.hidden = this.grip.hidden = true; this.grip.style.display = 'none'; this.tabs.style.display = 'none'; this.foldedAt = null; this.drawTitles(reel, real); if (reel.done) this.endFilm('done'); return; }
      this.foldPanels(game, elapsed, reduced); this.drawHUD(game, aim); this.drawReplay(game, reduced, ratio); this.drawBars(elapsed);
    }

    /* ---- Cinema: slow motion, the film of the day and the change of rounds ---- */
    get cinema() { return this.camera.cinema; }
    setCinema(on) { this.camera.cinematic = Boolean(on); if (!on) this.camera.skip(); }
    skipCinema() { return this.camera.skip(); }
    get film() { const r = this.reel; return r ? { progress: r.progress, chapter: r.rounds[r.round]?.round ?? r.round + 1, hour: (r.hour ?? r.first) % 24 } : null; }
    // Sloping and stepped roofs, on which nobody can stand without sinking in.
    bulkyRoof() { return i => this.slots?.[i] ? this.slots[i].crown !== 0 : false; }
    playFilm(game, { onEnd = null, duration = 15, launch = 0, only = false, winner = null } = {}) {
      const { Film } = window.GorillaView3D; if (this.lost || !Film.can(game) || window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches) return false;
      if (this.reel) this.endFilm('stopped'); this.stopDawn(); this.closeReplay(); this.camera.skip(); const reel = this.reel = new Film(game, { duration, launch, only, winner, bulky: this.bulkyRoof() }); reel.onEnd = onEnd; reel.before = { showHour: this.showHour ?? null, searchlights: this.searchlights ?? null };
      // Same streets, same houses: only the wounds have to be modelled anew.
      if (this.cachedGame === game && this.cityPlots === game.plots) this.cachedGame = reel.shadow; return true;
    }
    /* Behind the report the winner stays under the moon: the last scene of the film without an end. */
    hoverFilm(game) {
      const last = this.lastReel; if (this.lost || this.reel || last?.game !== game || !last.launch || !last.shadow.crowned || window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches) return false;
      last.loop = true; last.time = Math.max(last.time, last.total); last.onEnd = null; this.reel = last; return true;
    }
    stopFilm() { if (!this.reel) return false; this.endFilm('stopped'); return true; }
    endFilm(how) {
      const reel = this.reel; if (!reel) return; this.reel = null; Object.assign(this, reel.before); if (this.cachedGame === reel.shadow) this.cachedGame = reel.game; this.revision = -1; this.eventGame = null; this.towers = []; this.towerGame = null; this.lastReel = reel; const end = reel.onEnd; reel.onEnd = null; end?.(how);
    }
    // The hours between two rounds in a few seconds. Only the light changes; the clock of the game is not touched.
    playDawn(from, to, onEnd = null, { duration = 2.6 } = {}) {
      this.stopDawn(); if (window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches || ![from, to].every(Number.isFinite) || !this.cachedGame) { onEnd?.('stopped'); return false; }
      this.dawnRun = { from, to: to < from - .01 ? to + 24 : to, start: this.clock, duration: duration * 1000, onEnd }; this.showHour = from; return true;
    }
    stepDawn(game, reduced) {
      const q = this.dawnRun, k = (this.clock - q.start) / q.duration; if (reduced || k >= 1 || game.phase === 'flying') { q.over = k >= 1; return false; }
      if (!q.camera) { q.camera = true; this.camera.travel(game, q.duration); } this.showHour = q.from + (q.to - q.from) * smoothstep((k - .12) / .72); return true;
    }
    stopDawn() { const q = this.dawnRun; if (!q) return false; this.dawnRun = null; this.showHour = null; if (this.camera.dawn) this.camera.dawn.duration = 0; q.onEnd?.(q.over ? 'done' : 'stopped'); return true; }
    // Black bars slide in for a slow motion.
    drawBars(elapsed) {
      const goal = Number(this.camera.cinema.active), c = this.ctx; this.bars = clamp((this.bars || 0) + Math.sign(goal - (this.bars || 0)) * elapsed / 220, 0, 1); if (!this.bars) return; const h = Math.round(this.height * .085 * smoothstep(this.bars)); c.fillStyle = '#0c1418'; c.fillRect(0, 0, this.width, h); c.fillRect(0, this.height - h, this.width, h);
    }
    drawTitles(reel, game) {
      if (reel.loop) { this.ctx.clearRect(0, 0, this.width, this.height); this.figures = [null, null]; this.panels = []; return; }
      const c = this.ctx, w = this.width, h = this.height, t = reel.time, left = reel.duration - t, small = w < 500, bar = Math.round(h * .085), face = '"Bricolage Grotesque",' + FACE, shadowed = (text, x, y, size, color, align = 'center') => { c.font = `bold ${size}px ${face}`; c.textAlign = align; c.fillStyle = '#0c1418b0'; c.fillText(text, x + 2, y + 2); c.fillStyle = color; c.fillText(text, x, y); };
      c.clearRect(0, 0, w, h); this.figures = [null, null]; this.panels = []; c.fillStyle = '#0c1418'; c.fillRect(0, 0, w, bar); c.fillRect(0, h - bar, w, bar);
      const names = game.options?.names || ['Spieler 1', 'Spieler 2'], hour = (reel.hour ?? reel.first) % 24, minutes = Math.floor(hour * 60 / 5) * 5, clock = `${String(Math.floor(minutes / 60) % 24).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`, n = reel.rounds[reel.round]?.round ?? 1, finale = left < 1.9, u = reel.aloft;
      const base = h - bar / 2 + 4, size = small ? 11 : 14; shadowed(u > 2 ? 'Abflug' : finale ? 'Entscheidung' : `Runde ${n}`, 14, base, size, '#fff3d0', 'left'); shadowed(`${clock} Uhr`, w - 14, base, size, '#ffd58a', 'right');
      c.fillStyle = '#ffd58a'; c.fillRect(0, h - 2, w * reel.progress, 2);
      if (t < 1.7) { c.globalAlpha = Math.min(1, t / .3, (1.7 - t) / .4); shadowed('Eine Stadt, ein Tag', w / 2, h * .46, small ? 20 : 34, '#fff3d0'); shadowed(`${names[0]} gegen ${names[1]}`, w / 2, h * .46 + (small ? 24 : 34), small ? 12 : 17, '#ffd58a'); c.globalAlpha = 1; }
      if (u > 3.3 && u < 8.6) { c.globalAlpha = clamp(Math.min((u - 3.3) / .5, (8.6 - u) / .7), 0, 1); shadowed(`${names[reel.winner]} hebt ab!`, w / 2, h - bar - (small ? 32 : 44), small ? 20 : 34, '#ffda70'); shadowed('Nächster Halt: Bananenmond', w / 2, h - bar - (small ? 13 : 17), small ? 12 : 17, '#fff3d0'); c.globalAlpha = 1; }
      if (finale && !(u > 1.4)) { c.globalAlpha = Math.min(1, (1.9 - left) / .4, u === null ? 1 : (1.4 - u) / .6); const s = game.scores || [0, 0], who = reel.winner; shadowed(`${names[who]} gewinnt`, w / 2, bar + (small ? 34 : 52), small ? 20 : 34, playerColors[who]); shadowed(`${s[who]} : ${s[1 - who]}`, w / 2, bar + (small ? 58 : 86), small ? 15 : 22, '#fff3d0'); c.globalAlpha = 1; }
    }
    /* The present picture with a caption, for saving. Drawn anew, for a finished WebGL picture cannot be read back. */
    newCanvas() { return document.createElement('canvas'); }
    picture({ title = '', lines = [] } = {}) {
      const out = this.newCanvas(), W = out.width = this.canvas.width, H = this.canvas.height, k = W / Math.max(1, this.width), foot = title || lines.length ? Math.round((26 + lines.length * 18 + (title ? 26 : 0)) * k) : 0; out.height = H + foot; const c = out.getContext('2d'); if (!c) return null;
      const game = this.reel?.game || this.cachedGame, running = Boolean(this.reel), { Film } = window.GorillaView3D; let last = this.lastReel;
      // After the film the picture is its last one: the winner on the highest roof, at night. The renderer goes back to the match by itself.
      // Without a film (reduced motion, quick mode) its last scene is set up for the picture alone: never the winner from afar or behind a wall.
      if (!running && game?.phase === 'matchOver' && Number.isInteger(game.winner) && this.lastAim) {
        if (last?.game !== game && Film.can(game)) { last = new Film(game, { launch: window.GorillaRocket3D.LENGTH, bulky: this.bulkyRoof() }); last.before = { showHour: this.showHour ?? null, searchlights: this.searchlights ?? null }; }
        if (last?.game === game) { for (let n = 0; !last.done && n < 800; n++) last.step(.05); last.onEnd = null; last.loop = false; last.time = last.total - .001; this.reel = last; this.draw(game, this.lastTime, this.lastAim, false, true); }
      }
      if (game && this.lastAim) this.draw(game, this.lastTime, this.lastAim, false, true); c.drawImage(this.canvas, 0, 0); if (!running && this.reel) this.endFilm('done'); if (running && this.reel) c.drawImage(this.hud, 0, 0, W, H);
      if (foot) { c.fillStyle = '#263e46'; c.fillRect(0, H, W, foot); c.fillStyle = '#ffdf91'; c.font = `700 ${Math.round(20 * k)}px ${FACE}`; let y = H + 30 * k; if (title) { c.fillText(String(title).slice(0, 80), 18 * k, y); y += 22 * k; } c.fillStyle = '#fff3d0'; c.font = `500 ${Math.round(13 * k)}px ${FACE}`; for (const l of lines) { c.fillText(String(l).slice(0, 120), 18 * k, y); y += 18 * k; } }
      return out;
    }
    // Every flight of the match as a glowing line, the newest one with its banana at the tip.
    filmLines(batch, reel, view) {
      for (const { player, points, head, alpha } of reel.lines()) {
        if (alpha <= .01) continue; const c = signalColors[player], day = 1 - .45 * this.light.artificial; for (let i = 1; i < points.length; i++) { const a = points[i - 1], q = points[i], b = i < points.length - 1 ? q.map((v, j) => 2 * v - a[j]) : q, far = Math.hypot(a[0] - view.eye[0], a[1] - view.eye[1], a[2] - view.eye[2]), n = head ? .45 + .55 * i / points.length : 1; batch.beam(a, b, far * .0052, far * .0052, view.eye, c, alpha * n * (.45 + .45 * day), 1 - .8 * (day - .55) / .45); batch.beam(a, b, far * .0013, far * .0013, view.eye, c.map(v => .45 + v * .55), alpha * n); }
        if (head) { const far = Math.hypot(...head.map((v, i) => v - view.eye[i])); batch.puff(head[0], head[1], head[2], far * .016, [1, .9, .5], .95, { add: 1, kind: 3 }); }
      }
    }

    /* ---- Overlay ---- */
    // Page elements over the picture.
    places(selector) {
      const host = this.canvas.getBoundingClientRect?.(), list = this.canvas.parentElement?.querySelectorAll?.(selector); if (!host || !list) return [];
      return [...list].map(e => e.getBoundingClientRect()).filter(r => r.width && r.height).map(r => rect(r.left - host.left, r.top - host.top, r.width, r.height));
    }
    // Everything a name tag must not cover; the page is only measured now and then.
    takenPlaces() {
      if (this.placesAt === undefined || Math.abs(this.clock - this.placesAt) >= 400 || this.placesWidth !== this.width) { this.placesAt = this.clock; this.placesWidth = this.width; this.pagePlaces = this.places('#wind-3d,#district-label,#round-brief,#field-notes,#view-tools,#event-toast.visible,#miss-note'); }
      return [...this.pagePlaces, ...Object.values(this.hudRects()).filter(r => r?.visible)];
    }
    // Numbered badges over the roofs in reach.
    drawMarks(game, small) {
      this.marks = null; if (!this.jump || game.phase !== 'aiming') return; const c = this.ctx, { list, index } = this.jump, r = small ? 13 : 15; this.marks = [];
      const order = list.map((q, i) => i).sort((a, b) => (a === index) - (b === index)), marks = []; c.save(); c.textAlign = 'center'; c.textBaseline = 'middle';
      for (const i of order) { const q = list[i], on = i === index, p = this.project(q.x, q.y + (on ? 62 : 34), q.z); if (p.visible) marks.push({ index: i, x: p.x, y: p.y, r: on ? r + 4 : r, home: p }); }
      // Badges that would cover each other move apart; the chosen one stays put, a line leads back to the roof.
      for (let round = 0; round < 24; round++) { let moved = false; for (const a of marks) for (const b of marks) { if (a.index >= b.index) continue; let dx = b.x - a.x, dy = b.y - a.y; const d = Math.hypot(dx, dy), gap = a.r + b.r + 3 - d; if (gap <= .1) continue; if (d < .5) { dx = 1; dy = .3; } const n = Math.hypot(dx, dy), ka = a.index === index ? 0 : b.index === index ? 1 : .5; a.x -= dx / n * gap * ka; a.y -= dy / n * gap * ka; b.x += dx / n * gap * (1 - ka); b.y += dy / n * gap * (1 - ka); moved = true; } for (const m of marks) if (m.index !== index && Math.hypot(m.x - m.home.x, m.y - m.home.y) > .1) { m.x = clamp(m.x, m.r + 3, this.width - m.r - 3); m.y = clamp(m.y, m.r + 3, this.height - m.r - 3); for (const q of this.camera.frame?.survey || []) if (m.x > q.left - m.r && m.x < q.right + m.r && m.y > q.top - m.r && m.y < q.bottom + m.r) { const out = [[q.left - m.r - 1, m.y], [q.right + m.r + 1, m.y], [m.x, q.top - m.r - 1], [m.x, q.bottom + m.r + 1]].filter(([x, y]) => x > m.r && x < this.width - m.r && y > m.r && y < this.height - m.r).sort((u, v) => Math.hypot(u[0] - m.x, u[1] - m.y) - Math.hypot(v[0] - m.x, v[1] - m.y))[0]; if (out) [m.x, m.y] = out; } } if (!moved) break; }
      for (const m of marks) if (Math.hypot(m.x - m.home.x, m.y - m.home.y) > m.r) { c.strokeStyle = '#a9e4ea'; c.lineWidth = 2; c.beginPath(); c.moveTo(m.home.x, m.home.y); c.lineTo(m.x, m.y); c.stroke(); }
      for (const { index: i, x, y, r: R } of marks) {
        const on = i === index; this.marks.push({ index: i, x, y, r: R });
        c.beginPath(); c.arc(x, y, R, 0, Math.PI * 2); c.fillStyle = on ? '#ffdf72' : '#10222cee'; c.fill(); c.lineWidth = 2.5; c.strokeStyle = on ? '#10222c' : '#a9e4ea'; c.stroke(); c.fillStyle = on ? '#10222c' : '#e9f6f2'; c.font = `700 ${on ? 15 : 12}px ${FACE}`; c.fillText(String(i + 1), x, y + 1);
      }
      c.restore();
    }
    drawHUD(game, aim) {
      const c = this.ctx, w = this.width, h = this.height; c.clearRect(0, 0, w, h); const small = w < 500, distance = Math.round(Math.hypot(game.gorillas[0].x - game.gorillas[1].x, game.gorillas[0].z - game.gorillas[1].z)), { shared, map: slot } = this.layout;
      this.panels = []; this.pointer = this.homePointer = null; this.profileBox = null; this.shown = this.layout.ribbon ? 'profile' : shared ? this.tab : 'map';
      if (this.fold > 0) {
        // Folding: the cards sink behind their lower edge.
        const section = this.profileSection(game, aim), sink = (1 - smoothstep(this.fold)) * slot.height; c.save(); if (sink) { c.beginPath(); c.rect(0, 0, w, slot.bottom); c.clip(); c.translate(0, sink); }
        { const { map: a, profile: b } = this.layout, left = !shared && section ? Math.min(a.left, b.left) : a.left, right = Math.max(a.right, shared && section && b ? b.right : a.right); if (typeof c.roundRect === 'function' && !this.layout.ribbon) { c.beginPath(); c.roundRect(left, a.top - (shared ? 0 : 0), right - left, a.height, 14); c.clip(); } }
        if (!this.layout.narrow && (!shared || this.shown === 'map' || !section)) { this.shown = 'map'; this.drawMap(game, aim); } if (section && (!shared || this.shown === 'profile')) this.drawProfile(game, aim, section);
        // One frame around both halves of the card.
        if (!shared && section) { const { map: a } = this.layout; c.fillStyle = '#10222c'; c.fillRect(a.left - 1, a.top, 2, a.height); } c.restore();
      }
      this.drawMarks(game, small); const taken = [...this.takenPlaces(), ...(this.marks || []).map(m => ({ ...rect(m.x - m.r - 2, m.y - m.r - 2, 2 * m.r + 4, 2 * m.r + 4), weight: 5 }))]; this.figures = [null, null];
      const stage = this.stage || game.gorillas; stage.forEach((g, i) => { const p = this.project(g.x, g.y, g.z), t = this.project(g.x, g.y + 34, g.z), tall = p.y - t.y; if (g.alive && p.visible && p.x > -40 && p.x < w + 40 && p.y > 0 && t.y < h) this.figures[i] = { ...rect(p.x - tall * .42, t.y, tall * .84, tall), label: null }; });
      // Name tags stay on their ape: over the head, beside it or at its feet. A hidden ape keeps outline and stroke; the target always shows name and distance.
      const eye = this.lens || [0, 0, 0], clearView = g => { if (this.spied?.at === undefined || Math.abs(this.clock - this.spied.at) > 160 || this.spied.game !== game) this.spied = { at: this.clock, game, share: new Map() }; const key = stage.indexOf(g); if (!this.spied.share.has(key)) this.spied.share.set(key, [6, 15, 25].filter(y => !obstacle(game, [g.x, g.y + y, g.z], eye, 4)).length); return this.spied.share.get(key); }, order = [game.turn, 1 - game.turn];
      for (const i of order) {
        const g = stage[i], f = this.figures[i]; if (!g?.alive || this.camera.riding || this.dawnRun) continue; const aiming = game.phase === 'aiming', name = game.options.names[i], active = game.turn === i && aiming && (game.homeChooser === null || game.homeChooser === undefined), target = game.turn !== i && (aiming || game.phase === 'impact' && !this.camera.cinema.active), short = small ? name.slice(0, 10) + (name.length > 10 ? '…' : '') : name, middle = f && { x: (f.left + f.right) / 2, y: (f.top + f.bottom) / 2 };
        // Half under a card or cut off by the edge the target counts as out of sight: the pointer names it instead.
        const lost = target && f && (f.top < -.3 * f.height || this.takenPlaces().some(r => overlap(f, r) > 0));
        if (!middle || lost || middle.x < 4 || middle.x > w - 4 || middle.y < 4 || middle.y > h - 4) { const q = this.project(g.x, g.y + 16, g.z); if (target && !this.jump) taken.push(this.edgePointer(q, `${short} · ${distance} m`, playerColors[i], taken));
          // Whoever has turned away from the own ape finds it again: the arrow leads there, a tap on it as well.
          else if (active && !this.jump && !this.camera.transition) { const { pointer } = this; taken.push(this.homePointer = this.edgePointer(q, `${short} · am Wurf`, playerColors[i], taken)); this.pointer = pointer; } continue; }
        if (!target && clearView(g) < 1) { c.strokeStyle = '#10222c'; c.lineWidth = 4.5; c.beginPath(); c.moveTo(middle.x, f.top - 4); c.lineTo(middle.x, f.top - 17); c.stroke(); c.strokeStyle = playerColors[i]; c.lineWidth = 2.4; c.stroke(); continue; }
        const text = short + (active ? (small ? ' ◀' : ' · am Wurf') : target ? ` · ${distance} m` : ''); c.font = `700 ${small ? 9 : 11}px ${FACE}`; const tw = c.measureText(text).width + 16, th = small ? 18 : 21;
        const spots = [[middle.x, f.top - th / 2 - 7], [f.right + tw / 2 + 5, f.top + th / 2], [f.left - tw / 2 - 5, f.top + th / 2], [middle.x, f.bottom + th / 2 + 6], [f.right + tw / 2 + 5, f.bottom - th], [f.left - tw / 2 - 5, f.bottom - th]].map(([x, y], k) => { const dx = clamp(x, tw / 2 + 4, w - tw / 2 - 4) - x; if (k === 0 || k === 3) x += clamp(dx, -tw / 2 + 6, tw / 2 - 6); const box = rect(x - tw / 2, y - th / 2, tw, th); return { x, y, box, bad: box.left < 2 || box.right > w - 2 || box.top < 2 || box.bottom > h - 2 || [...taken, ...this.figures.filter((q, j) => q && j !== i)].some(q => overlap(box, q) > 0) }; }), spot = spots.find(q => !q.bad); if (!spot) continue;
        const { x, y, box } = spot; taken.push(box); f.label = box; plate(c, box, '#10222cee'); c.fillStyle = playerColors[i]; c.textAlign = 'center'; c.fillText(text, x + 1, y + 4);
        if (spot === spots[0]) { c.beginPath(); c.moveTo(middle.x - 5, box.bottom); c.lineTo(middle.x + 5, box.bottom); c.lineTo(middle.x, box.bottom + 5); c.closePath(); c.fill(); }
      }
      // With a resting camera the hit may lie outside the picture: an arrow at the edge points to it.
      const spot = game.phase === 'impact' && this.hotspot; if (spot) {
        const q = this.project(spot.x, spot.y, spot.z); if (!q.visible || q.x < 8 || q.x > w - 8 || q.y < 8 || q.y > h - 8) {
          const dx = (q.x - w / 2) * (q.visible ? 1 : -1), dy = q.visible ? q.y - h / 2 : h, k = Math.min((w / 2 - 24) / Math.max(1, Math.abs(dx)), (h / 2 - 24) / Math.max(1, Math.abs(dy))), x = w / 2 + dx * k, y = h / 2 + dy * k, a = Math.atan2(dy, dx);
          c.fillStyle = '#10222cee'; c.beginPath(); c.arc(x, y, 17, 0, Math.PI * 2); c.fill(); c.fillStyle = '#ffdf91'; c.beginPath(); c.moveTo(x + Math.cos(a) * 13, y + Math.sin(a) * 13); c.lineTo(x + Math.cos(a + 2.4) * 10, y + Math.sin(a + 2.4) * 10); c.lineTo(x + Math.cos(a - 2.4) * 10, y + Math.sin(a - 2.4) * 10); c.closePath(); c.fill();
          c.font = `700 11px ${FACE}`; c.textAlign = x > w / 2 ? 'right' : 'left'; c.fillText('Einschlag', x + (x > w / 2 ? -22 : 22), y + 4);
        }
      }
      this.lastMiss(game, w, h, small, taken); this.shootoutMarks(game, w, h, small, taken);
      const s = game.shot;
      if (s && game.phase === 'flying') { const p = this.project(s.x, s.y, s.z), on = p.visible && p.x > 15 && p.x < w - 15 && p.y > 60 && p.y < h - 20; if (!on) { plate(c, { left: w / 2 - 95, top: 56, width: 190, height: 28 }, '#10222cee', 14); c.fillStyle = '#ffdf91'; c.font = `700 11px ${FACE}`; c.textAlign = 'center'; c.fillText(`Banane auf ${Math.round(s.y)} m Höhe`, w / 2, 75); } }
    }
    // An arrow at the rim for whoever is outside the picture; returns the place it takes.
    edgePointer(q, text, color, taken) {
      const c = this.ctx, w = this.width, h = this.height, dx = (q.x - w / 2) * (q.visible ? 1 : -1) || 1, dy = q.visible ? q.y - h / 2 : Math.max(h * .2, Math.abs(q.y - h / 2)), k = Math.min((w / 2 - 20) / Math.max(1, Math.abs(dx)), (h / 2 - 20) / Math.max(1, Math.abs(dy))); c.font = `700 11px ${FACE}`; const tw = c.measureText(text).width + 34, at = (x, y) => rect(clamp(x - tw / 2, 4, w - tw - 4), clamp(y - 12, 4, h - 28), tw, 24); let box = at(w / 2 + dx * k, h / 2 + dy * k);
      // Slides along the rim until it lies clear of everything.
      const rim = []; for (let i = 0; i < 48; i++) { const a = i / 48, u = a * 4 % 1, side = Math.floor(a * 4), [x, y] = side === 0 ? [w * u, 0] : side === 1 ? [w, h * u] : side === 2 ? [w * (1 - u), h] : [0, h * (1 - u)]; rim.push(at(x, y)); }
      if (taken.some(r => overlap(box, r) > 0)) { const from = box; box = rim.filter(b => !taken.some(r => overlap(b, r) > 0)).sort((a, b) => Math.hypot(a.x - from.x, a.y - from.y) - Math.hypot(b.x - from.x, b.y - from.y))[0] || from; }
      const a = Math.atan2(dy, dx), left = dx < 0, x = left ? box.left + 13 : box.right - 13, y = box.top + 12; plate(c, { left: box.left, top: box.top, width: tw, height: 24 }, '#10222cee', 8); c.fillStyle = color; c.beginPath(); c.moveTo(x + Math.cos(a) * 9, y + Math.sin(a) * 9); c.lineTo(x + Math.cos(a + 2.4) * 8, y + Math.sin(a + 2.4) * 8); c.lineTo(x + Math.cos(a - 2.4) * 8, y + Math.sin(a - 2.4) * 8); c.closePath(); c.fill(); c.textAlign = left ? 'left' : 'right'; c.fillText(text, left ? box.left + 26 : box.right - 26, y + 4); return this.pointer = box;
    }
    // Where the last throw came down: a ring, the way from there to the target, and how far that is.
    // The throws of a shoot-out side by side: where each came down and how far that was from its target.
    shootoutMarks(game, w, h, small, taken) {
      const q = game.shootout; if (!q?.throws?.length) return; const c = this.ctx, round = q.throws.at(-1).round;
      for (const t of q.throws) if (t.round === round && t.impact) {
        const foe = game.gorillas[1 - t.player], p = this.project(t.impact.x, t.impact.y, t.impact.z), o = this.project(foe.x, foe.y + 14, foe.z), color = playerColors[t.player]; if (!p.visible || p.x < 6 || p.x > w - 6 || p.y < 6 || p.y > h - 6) continue;
        if (!t.hit && o.visible) for (const [ink, width] of [['#10222c', 4.5], [color, 2]]) { c.strokeStyle = ink; c.lineWidth = width; c.beginPath(); c.moveTo(p.x, p.y); c.lineTo(o.x, o.y); c.stroke(); }
        for (const [radius, ink] of [[9, '#10222c'], [7, color], [3, '#10222c']]) { c.fillStyle = ink; c.beginPath(); c.arc(p.x, p.y, radius, 0, Math.PI * 2); c.fill(); }
        const text = t.hit ? 'Treffer' : `${(Math.round(t.miss * 10) / 10).toString().replace('.', ',')} m`; c.font = `700 ${small ? 11 : 14}px ${FACE}`; const tw = c.measureText(text).width + 12, th = small ? 18 : 22, box = [[p.x + 13, p.y - th / 2], [p.x - tw - 13, p.y - th / 2], [p.x - tw / 2, p.y + 13], [p.x - tw / 2, p.y - th - 13]].map(([x, y]) => rect(clamp(x, 3, w - tw - 3), clamp(y, 3, h - th - 3), tw, th)).find(b => !taken.some(r => overlap(b, r) > 0)); if (!box) continue;
        taken.push(box); plate(c, box, '#10222cee'); c.fillStyle = color; c.textAlign = 'left'; c.fillText(text, box.left + 7, box.top + th / 2 + (small ? 4 : 5));
      }
    }
    lastMiss(game, w, h, small, taken) {
      this.missLabel = null; const past = game.phase === 'aiming' && !this.jump && game.options.trace !== false ? game.history?.[game.turn] : null; if (!past?.impact || !(past.miss > 0) && !past.portal || past.stale) return;
      const c = this.ctx, foe = game.gorillas[1 - game.turn], p = this.project(past.impact.x, past.impact.y, past.impact.z), q = this.project(foe.x, foe.y + 6, foe.z), color = playerColors[game.turn]; const lost = !p.visible || p.x < 4 || p.x > w - 4 || p.y < 4 || p.y > h - 4; if (!lost && taken.some(r => p.x > r.left && p.x < r.right && p.y > r.top && p.y < r.bottom)) return;
      // Stopped by a house the distance to the target says nothing about the aim: name the obstacle instead.
      const kind = past.obstacle?.kind, own = kind === 'own', told = past.impact.type === 'gorilla' ? '' : past.portal === 'target' ? `traf Vordach · ${Math.max(1, Math.round(past.impact.y - foe.y - 14))} m zu hoch` : own || past.portal === 'own' ? past.portal ? 'eigenes Vordach getroffen' : 'eigenes Haus getroffen' : kind !== 'target' && past.along < -45 && ['building', 'prop'].includes(past.impact.type) && (kind === 'other' || past.blocked) ? 'Haus im Weg' : '';
      const n = Math.hypot(q.x - p.x, q.y - p.y); if (!lost && !told && foe.alive && q.visible && n > 34) { const u = (q.x - p.x) / n, v = (q.y - p.y) / n, end = n - Math.max(12, (this.figures[1 - game.turn]?.width || 0) * .6), X = p.x + u * end, Y = p.y + v * end; for (const [ink, width] of [['#10222cb0', 4], ['#fff3d0', 1.8]]) { c.strokeStyle = ink; c.lineWidth = width; c.setLineDash([5, 5]); c.beginPath(); c.moveTo(p.x + u * 11, p.y + v * 11); c.lineTo(X, Y); c.stroke(); c.setLineDash([]); } c.fillStyle = '#fff3d0'; c.beginPath(); c.moveTo(X + u * 5, Y + v * 5); c.lineTo(X - u * 4 - v * 5, Y - v * 4 + u * 5); c.lineTo(X - u * 4 + v * 5, Y - v * 4 - u * 5); c.closePath(); c.fill(); }
      if (!lost) for (const [ink, width] of [['#10222c', 5], [color, 2.6]]) { c.strokeStyle = ink; c.lineWidth = width; c.beginPath(); c.ellipse(p.x, p.y, 10, 6.5, 0, 0, Math.PI * 2); c.stroke(); }
      const along = Math.round(Math.abs(past.along)), across = Math.round(Math.abs(past.across)), parts = []; if (along) parts.push(`${along} m ${past.along > 0 ? 'zu weit' : 'zu kurz'}`); if (across) parts.push(`${across} m ${past.across > 0 ? 'rechts' : 'links'}`); if (!parts.length && !told) return; if (across > along) parts.reverse();
      // The greater error first; small ones beside it would only be noise.
      const text = told ? told : Math.min(along, across) >= 8 ? parts.join(' · ') : parts[0]; // Outside the picture an arrow at the rim tells where it came down.
      if (lost) { const { pointer } = this; this.missLabel = this.edgePointer(p, text, color, taken); this.pointer = pointer; taken.push(this.missLabel); return; }
      c.font = `700 ${small ? 10 : 12}px ${FACE}`; const tw = c.measureText(text).width + 12, th = 20, near = [...taken, ...this.figures.filter(Boolean)], spot = [[p.x + 15, p.y - 10], [p.x - tw - 15, p.y - 10], [p.x - tw / 2, p.y + 11], [p.x - tw / 2, p.y - 31]].map(([x, y]) => rect(x, y, tw, th)).find(b => b.left >= 3 && b.right <= w - 3 && b.top >= 3 && b.bottom <= h - 3 && !near.some(r => overlap(b, r) > 0)); if (!spot) return;
      plate(c, spot, '#10222cee'); c.fillStyle = color; c.textAlign = 'left'; c.fillText(text, spot.left + 6, spot.top + 14); this.missLabel = spot; taken.push(spot);
    }
    // Shared signs of map and height profile.
    symbol(type, x, y, k = 1) {
      const c = this.ctx, disc = (r, color) => { c.fillStyle = color; c.beginPath(); c.arc(x, y, r * k, 0, Math.PI * 2); c.fill(); };
      if (type === 'crate') { c.fillStyle = '#10222c'; c.fillRect(x - 3.4 * k, y - 3.4 * k, 6.8 * k, 6.8 * k); c.fillStyle = '#ffe066'; c.fillRect(x - 2.5 * k, y - 2.5 * k, 5 * k, 5 * k); c.fillStyle = '#10222c'; c.fillRect(x - .5 * k, y - 2.5 * k, k, 5 * k); }
      else if (type === 'gastank') { disc(3.8, '#10222c'); c.fillStyle = '#ff6a45'; c.beginPath(); c.moveTo(x, y - 3.4 * k); c.lineTo(x + 2.9 * k, y + 2 * k); c.lineTo(x - 2.9 * k, y + 2 * k); c.closePath(); c.fill(); }
      else if (type === 'watertank') { disc(3.6, '#10222c'); disc(2.4, '#79d0ea'); }
      else if (type === 'airship') { c.fillStyle = '#f2e6c8'; c.beginPath(); c.ellipse(x, y, 5.5 * k, 2.8 * k, 0, 0, Math.PI * 2); c.fill(); }
      else if (type === 'crane') { c.strokeStyle = '#ffcf5c'; c.lineWidth = 1.4 * k; c.beginPath(); c.moveTo(x - 5 * k, y); c.lineTo(x + 5 * k, y); c.moveTo(x, y); c.lineTo(x, y + 5 * k); c.stroke(); }
    }
    /* Section through the city along the line of throw, true to scale in both directions, so the ray shows the
       angle as it leaves the hand. Where the banana will land is left to the player. */
    profileSection(game, aim) {
      if (!this.layout.profile || !['aiming', 'flying'].includes(game.phase) && !(this.fold < 1)) return null;
      const direction = Number.isFinite(aim.direction) ? aim.direction : 0, past = game.options?.trace !== false && game.history?.[game.turn], key = `${game.round}|${game.turn}|${direction}|${game.revision}|${past?.path?.length || 0}|${game.gorillas.map(g => `${g.x},${g.y},${g.z}`)}`;
      if (game.phase === 'aiming' && (this.profileKey !== key || this.profileGame !== game)) {
        this.profileKey = key; this.profileGame = game; const g = game.gorillas[game.turn], heading = game.throwHeading ? game.throwHeading(game.turn, 0, direction) : g.heading, dx = Math.cos(heading), dz = Math.sin(heading), s = this.section = { ...game.profile(game.turn, direction), turn: game.turn, x: g.x, z: g.z, heading, from: 0 };
        // The last flight may have gone further, or behind the thrower: the section grows with it.
        s.flight = past?.path?.length > 1 ? past.path.map(p => [(p.x - g.x) * dx + (p.z - g.z) * dz, p.y]) : null; const ends = [...s.flight || [], ...past?.impact ? [[(past.impact.x - g.x) * dx + (past.impact.z - g.z) * dz, 0]] : []].map(p => p[0]), more = [], add = d => {
          const spans = []; let building = null; for (let y = 0; y < 34; y++) { const at = game.terrainAt(g.x + dx * d, (y + .5) * CELL, g.z + dz * d); if (!at) continue; building = at - 1; if (spans.at(-1)?.[1] === y * CELL) spans.at(-1)[1] += CELL; else spans.push([y * CELL, (y + 1) * CELL]); } more.push({ d, top: spans.at(-1)?.[1] || 0, building, spans });
        };
        const far = Math.min(s.length * 3, Math.max(s.length, ...ends.map(d => d + 12))), near = Math.max(-s.length, Math.min(0, ...ends.map(d => d - 12))); for (let d = s.length + CELL; d <= far; d += CELL) add(d); for (let d = -CELL; d >= near; d -= CELL) add(d); s.samples = [...s.samples, ...more]; s.length = far; s.from = near;
      }
      const q = this.section; return q?.samples?.length && q.turn === game.turn ? q : null;
    }
    // The first stretch of a throw as the hand gives it, without the landing: power, inertia and wind of each kind show.
    firstStretch(game, aim, type, calm = false) {
      const angle = Number.isFinite(aim.angle) ? aim.angle : 45, power = Number.isFinite(aim.power) ? aim.power : 60, direction = Number.isFinite(aim.direction) ? aim.direction : 0; if (typeof game.launch !== 'function') return null;
      const shot = Object.assign(game.launch(game.turn, angle, power, direction, type), calm && { aloft: null }), out = [], end = game.options.aimAssist ? Math.max(1.1 + power / 160, shot.vy / game.options.gravity * .92) : 1.1 + power / 160; for (let i = 0; i <= 12; i++) out.push(pointAt(shot, end * i / 12, calm ? 0 : game.wind, game.options.gravity, calm ? 0 : game.windZ)); return out;
    }
    /* What is special about a sort, only with the aiming aid: how steeply a bouncer springs off, how wide a split banana
       spreads. Shown at the end of the ray, never at the place of landing: finding that stays with the player. */
    sortPreview(game, aim, type) {
      if (!game.options?.aimAssist || type !== 'bouncer' && type !== 'split' || typeof game.preview !== 'function') return null;
      const key = `${game.round}|${game.turn}|${game.revision}|${aim.angle}|${aim.power}|${aim.direction}|${type}|${game.wind}|${game.windZ}`; if (this.sortKey === key && this.sortGame === game) return this.sort; this.sortKey = key; this.sortGame = game; this.sort = null;
      try { const p = game.preview(game.turn, aim.angle, aim.power, aim.direction || 0, type); if (type === 'bouncer' && Number.isFinite(p?.bounce?.angle)) this.sort = { angle: p.bounce.angle, heading: p.bounce.heading }; if (type === 'split' && p?.fan?.length > 1) this.sort = { spread: p.spread ?? 0, fan: p.fan, apex: p.apex }; } catch { this.sort = null; } return this.sort;
    }
    sortHint(game, aim, type, ink, x, y, [x0, y0, x1, y1]) {
      const p = this.sortPreview(game, aim, type), c = this.ctx; if (!p) return; const line = (ax, ay, bx, by) => { c.beginPath(); c.moveTo(ax, ay); c.lineTo(bx, by); c.stroke(); }; c.save(); c.strokeStyle = ink; c.globalAlpha = .8; c.lineWidth = 1.1; let text;
      if (p.angle !== undefined) { const a = p.angle * Math.PI / 180, gx = clamp(x + 16, x0 + 14, x1 - 20), gy = clamp(y + 16, y0 + 18, y1 - 12); line(gx - 9, gy, gx + 13, gy); c.setLineDash([2, 2]); line(gx - 7, gy - 10, gx, gy); c.setLineDash([]); line(gx, gy, gx + Math.cos(a) * 14, gy - Math.sin(a) * 14); text = `Absprung ${Math.round(p.angle)}°`; }
      else { for (const k of [-.5, 0, .5]) { c.setLineDash([2, 2]); line(x, y, x + 13, y + 4 + k * 12); } c.setLineDash([]); text = `Streuung ${Math.round(p.spread)} m`; }
      c.globalAlpha = 1; c.font = `700 10px ${FACE}`; c.textAlign = 'right'; const tw = c.measureText(text).width; c.fillStyle = '#10222cd9'; c.fillRect(x1 - tw - 8, y0 + 3, tw + 5, 12); c.fillStyle = ink; c.fillText(text, x1 - 5, y0 + 12); c.restore();
    }
    drawProfile(game, aim, q) {
      const c = this.ctx, { profile: box, shared, bar } = this.layout, ribbon = this.layout.ribbon && !this.profileOpen, gutter = ribbon ? 0 : 25, ph = Math.round(box.height - bar), along = p => (p.x - q.x) * Math.cos(q.heading) + (p.z - q.z) * Math.sin(q.heading), aiming = game.phase === 'aiming', type = aim.type || 'normal', path = (kind, calm) => this.firstStretch(game, aim, kind, calm)?.map(p => [along(p), p.y]);
      // Whole houses, the whole last flight and the start of the next one fit in. True to scale while that leaves a readable width, otherwise the heights are pressed together.
      // A steep ray would press the houses flat: it ends a little above whatever else there is to show.
      const base = Math.max(q.start.y + 46, q.target.y + 46, ...q.samples.map(e => e.top + 14), ...q.props.map(p => p.y + 14), ...(q.flight || []).map(p => p[1] + 12)), cap = Math.max(base, q.start.y + 130), cut = list => { const end = list ? list.findIndex(p => p[1] > cap - 22) : -1; if (end < 1) return list; const [a, b] = [list[end - 1], list[end]], t = (cap - 22 - a[1]) / (b[1] - a[1]); return [...list.slice(0, end), a.map((v, i) => v + (b[i] - v) * t)]; };
      const ray = aiming ? cut(path(type)) : null, plain = aiming && type !== 'normal' ? cut(path('normal')) : null, still = aiming ? cut(path(type, true)) : null, rays = [ray, plain, still].flatMap(l => l || []), shots = game.phase === 'flying' ? (game.shots?.length ? game.shots : game.shot ? [game.shot] : []) : []; this.shotTop = shots.length ? Math.max(this.shotTop || 0, ...shots.map(s => s.y)) : 0;
      const highest = Math.ceil(Math.max(base, ...rays.map(p => p[1] + 22), this.shotTop + 12) / 20) * 20, from = Math.min(q.from, ...rays.map(p => p[0] - 6)), span = Math.max(q.length, ...rays.map(p => p[0] + 6)) - from;
      const full = (box.width - gutter - 21) / span, scale = Math.min(full, (ph - 8) / highest), wide = ribbon ? full : Math.min(full, Math.max(scale, full * .7)), pw = box.width, px = box.right - pw, py = box.bottom - ph, inset = gutter + 9 + (pw - gutter - 21 - span * wide) / 2, at = (d, y) => [px + inset + (d - from) * wide, py + ph - 5 - y * scale];
      this.panels.push(this.profileBox = [px, py - bar, px + pw, py + ph]); c.save(); c.beginPath(); c.rect(px, py, pw, ph); c.clip(); c.fillStyle = ribbon ? '#10222ca8' : '#1a323eee'; c.fillRect(px, py, pw, ph);
      // Height scale in a margin of its own; in the city centre two lines mark where the wind freshens.
      const canyon = !ribbon && game.district?.rule?.id === 'canyon', hurdles = this.hurdles(game, q), step = [50, 100, 200, 400].find(n => scale * n >= 15) || 800, unit = CELL * wide; if (!ribbon) for (let y = step; at(0, y)[1] > py + 5; y += step) { c.fillStyle = '#d3c9a22e'; c.fillRect(px + gutter, at(0, y)[1], pw - gutter, 1); }
      for (const e of q.samples) { const b = e.building === null || e.building === undefined ? null : game.buildings[e.building], tone = !b ? '#8c8a72' : hurdles.has(e.building) ? '#f0a04b' : b.strength < .3 ? '#e07a52' : b.strength < .6 ? '#cfa35f' : '#93a9a4', [x] = at(e.d - CELL / 2, 0); for (const [low, high] of e.spans || (e.top ? [[0, e.top]] : [])) { const Y = at(0, high)[1]; c.fillStyle = b?.portal && low > b.portal.y ? '#ff9d5c' : tone; c.fillRect(x, Y, unit + .6, (high - low) * scale); c.fillStyle = '#e6e2c8'; c.fillRect(x, Y, unit + .6, 1); } }
      // A small warning over every house that stands in the line between the two.
      // A cracked house carries a red zigzag over its roof.
      const cracked = new Map(); for (const e of q.samples) if (e.top && game.buildings[e.building]?.strength < .6) { const o = cracked.get(e.building); cracked.set(e.building, { from: Math.min(o?.from ?? e.d, e.d), to: Math.max(o?.to ?? e.d, e.d), top: Math.max(o?.top ?? 0, e.top) }); } this.crackMarks = [];
      for (const [i, { from, to, top }] of cracked) { const [X, Y] = at((from + to) / 2, top), x = clamp(X, px + gutter + 6, px + pw - 6), y = clamp(Y - (hurdles.has(i) ? 21 : 8), py + 9, py + ph - 8); for (const [ink, width] of [['#10222c', 4.6], ['#ff5b3a', 2.2]]) { c.strokeStyle = ink; c.lineWidth = width; c.beginPath(); c.moveTo(x + 2, y - 6); c.lineTo(x - 3, y - 1); c.lineTo(x + 3, y + 1); c.lineTo(x - 2, y + 6); c.stroke(); } this.crackMarks.push({ building: i, x, y }); }
      for (const { d, top } of hurdles.values()) { const [x, y] = at(d, top), Y = Math.max(py + 11, y - 3); c.fillStyle = '#10222c'; c.beginPath(); c.moveTo(x, Y); c.lineTo(x - 7, Y - 11); c.lineTo(x + 7, Y - 11); c.fill(); c.fillStyle = '#ffb347'; c.beginPath(); c.moveTo(x, Y - 2); c.lineTo(x - 5, Y - 10); c.lineTo(x + 5, Y - 10); c.fill(); }
      if (canyon) for (const y of [120, 220]) { c.strokeStyle = '#9fd6e2'; c.lineWidth = 1; c.setLineDash([3, 3]); c.beginPath(); c.moveTo(px + gutter, at(0, y)[1]); c.lineTo(px + pw, at(0, y)[1]); c.stroke(); c.setLineDash([]); }
      const high = game.aloft?.from ?? window.Gorillas3D?.ALOFT, Y = high && game.aloft && !ribbon ? at(0, high)[1] : 0; if (Y > py + 12) { c.strokeStyle = '#ffd58a'; c.lineWidth = 1; c.setLineDash([5, 3]); c.beginPath(); c.moveTo(px + gutter, Y); c.lineTo(px + pw, Y); c.stroke(); c.setLineDash([]); c.fillStyle = '#ffd58a'; c.font = `700 10px ${FACE}`; c.textAlign = 'left'; c.fillText('Höhenwind', px + gutter + 4, Y - 3); }
      c.fillStyle = '#c9b689'; c.fillRect(px, py + ph - 5, pw, 5);
      for (const p of q.props) { const full = (game.props || []).find(o => o.id === p.id); if (!full?.alive) continue; const [x, y] = at(p.d, p.y); if (full.blast) { c.strokeStyle = p.type === 'gastank' ? '#ff8a62b0' : '#79d0eab0'; c.lineWidth = 1; c.setLineDash([2, 2]); c.beginPath(); c.ellipse(x, y, full.blast * wide, full.blast * scale, 0, 0, Math.PI * 2); c.stroke(); c.setLineDash([]); } this.symbol(p.type, x, y - 3, .9); }
      const past = game.options?.trace !== false && game.history?.[game.turn], stroke = (points, color, width, dash = []) => { c.strokeStyle = color; c.lineWidth = width; c.setLineDash(dash); c.beginPath(); points.forEach((e, i) => i ? c.lineTo(...e) : c.moveTo(...e)); c.stroke(); c.setLineDash([]); };
      if (past?.path?.length > 1) { c.globalAlpha = past.stale ? .4 : 1; stroke((q.flight || past.path.map(p => [along(p), p.y])).map(p => at(...p)), playerColors[game.turn], 1.2, [1.5, 2.5]); if (past.impact) { const [x, y] = at(along(past.impact), past.impact.y); stroke([[x - 3, y - 3], [x + 3, y + 3]], playerColors[game.turn], 1.2); stroke([[x + 3, y - 3], [x - 3, y + 3]], playerColors[game.turn], 1.2);
        // Under a canopy the distance says nothing, the height does: a dimension line from the ape to the mark.
        if (past.portal && !ribbon && !past.stale) { const own = past.portal === 'own', foot = own ? q.start.y + 14 : q.target.y + 14, off = Math.round(past.impact.y - foot), [X, Y] = at(own ? 0 : q.target.d, foot), left = X > px + pw * .6, lx = left ? X - 7 : X + 7; stroke([[lx, Y], [lx, y]], '#ffd58a', 1.4); stroke([[lx - 3, y], [lx + 3, y]], '#ffd58a', 1.4); this.canopyNote = `${own ? 'eigenes' : 'traf'} Vordach · ${Math.abs(off)} m zu ${off > 0 ? 'hoch' : 'tief'}`; c.font = `700 10px ${FACE}`; c.textAlign = left ? 'right' : 'left'; const W = c.measureText(this.canopyNote).width, tx = left ? Math.max(px + gutter + W + 4, lx - 5) : Math.min(px + pw - W - 4, lx + 5), ty = clamp((y + Y) / 2, py + 12, py + ph - 8); c.fillStyle = '#10222ce0'; c.fillRect(left ? tx - W - 3 : tx - 3, ty - 9, W + 6, 12); c.fillStyle = '#ffd58a'; c.fillText(this.canopyNote, tx, ty); } } c.globalAlpha = 1; }
      const ape = (d, y, i) => { const [x, Y] = at(d, y); c.fillStyle = '#10222c'; c.beginPath(); c.arc(x, Y - 4, 4.8, 0, Math.PI * 2); c.fill(); c.fillStyle = playerColors[i]; c.beginPath(); c.arc(x, Y - 4, 3.6, 0, Math.PI * 2); c.fill(); };
      const goal = at(q.target.d, q.target.y); stroke([[goal[0], py], [goal[0], goal[1] - 9]], playerColors[1 - q.turn], 1, [2, 3]); ape(q.target.d, q.target.y, 1 - q.turn);
      if (game.phase === 'aiming') {
        const angle = Number.isFinite(aim.angle) ? aim.angle : 45, a = angle * Math.PI / 180, [x, y] = at(0, q.start.y + 18), l = pw > 260 ? 58 : 36, ink = { normal: '#fff3d0', heavy: '#ffbf4d', split: '#f5e27a', bouncer: '#8fe08a' }[type] || '#fff3d0', drawn = list => list?.map(p => at(...p));
        // The plain banana stays as a thin comparison, so a heavy one visibly starts slower.
        if (plain) stroke(drawn(plain), '#fff3d099', 1, [2, 2]);
        // The same throw in calm air, where the wind bends it visibly.
        const calm = drawn(still), bent = drawn(ray), drift = calm && bent ? bent.at(-1)[0] - calm.at(-1)[0] : 0; if (Math.abs(drift) >= 1.5) { stroke(calm, '#9fd6e2b0', 1.1, [2, 3]); const [ex, ey] = calm.at(-1), [fx] = bent.at(-1); stroke([[ex, ey], [fx, ey]], '#9fd6e2', 1.2); }
        const curve = bent || [[x, y], [x + Math.cos(a) * l, y - Math.sin(a) * l]], [X, Y] = curve.at(-1), [U, V] = curve.at(-2), n = Math.hypot(X - U, Y - V) || 1, u = (X - U) / n, v = (Y - V) / n; stroke(curve, ink, 1.8); c.fillStyle = ink; c.beginPath(); c.moveTo(X + u * 6, Y + v * 6); c.lineTo(X - v * 3, Y + u * 3); c.lineTo(X + v * 3, Y - u * 3); c.fill();
        this.sortHint(game, aim, type, ink, X + u * 6, Y + v * 6, [px + gutter, py, px + pw, py + ph]);
        const text = ribbon ? '' : `${String(Math.round(angle * 10) / 10).replace('.', ',')}°`; if (text) { c.font = `700 11px ${FACE}`; c.textAlign = 'left'; const lx = x + 8, ly = Math.min(py + ph - 9, y + 13); c.fillStyle = '#10222cd9'; c.fillRect(lx - 2, ly - 9, c.measureText(text).width + 4, 12); c.fillStyle = '#fff3d0'; c.fillText(text, lx, ly); }
      }
      ape(0, q.start.y, q.turn);
      for (const s of shots) { const [x, y] = at(along(s), s.y); c.fillStyle = '#ffe393'; c.fillRect(x - 2, Math.max(py + 2, y - 2), 4, 4); }
      if (ribbon) { c.restore(); return; } c.fillStyle = '#10222c'; c.fillRect(px, py, gutter, ph); c.font = `700 10px ${FACE}`; c.textAlign = 'right'; c.fillStyle = '#e4e4cd'; for (let y = 0; y === 0 || at(0, y)[1] > py + 5; y += step) { const Y = at(0, y)[1]; c.fillRect(px + gutter - 3, Y, 3, 1); c.fillText(String(y), px + gutter - 5, clamp(Y + 3, py + 8, py + ph - 2)); }
      c.restore(); if (this.profileOpen) { c.font = `700 11px ${FACE}`; c.textAlign = 'right'; c.fillStyle = '#ffd58a'; c.fillText('▾ schließen', px + pw - 8, py + 14); }
      if (!shared) this.cardHead(px, py - bar, pw, bar, 'Höhenprofil in m', hurdles.size ? 'Haus im Weg' : '', '#ffb347');
    }
    cardHead(x, y, w, h, title, note, color) { const c = this.ctx; c.fillStyle = '#10222c'; c.fillRect(x, y, w, h); c.font = `700 11px ${FACE}`; c.fillStyle = '#dcdcc2'; c.textAlign = 'left'; c.fillText(title, x + 8, y + 12); if (note) { c.fillStyle = color; c.textAlign = 'right'; c.fillText(note, x + w - 8, y + 12); } }
    /* Houses that rise above the straight line from hand to target along the throw: index -> highest place. The two apes'
       own houses do not count; at most the three that stand out most. */
    hurdles(game, q) {
      if (this.hurdleOf === q) return this.hurdleList; this.hurdleOf = q; const home = game.gorillas.map(g => game.buildings.findIndex(b => g.x >= b.x && g.x <= b.x + b.width && g.z >= b.z && g.z <= b.z + b.depth)), found = new Map(), target = Math.max(1, q.target.d);
      for (const e of q.samples) { if (e.building === null || e.building === undefined || home.includes(e.building) || e.d < 8 || e.d > target) continue; const over = e.top - (q.start.y + 18 + (q.target.y + 14 - q.start.y - 18) * e.d / target), old = found.get(e.building); if (over > 0 && (!old || e.top > old.top)) found.set(e.building, { d: e.d, top: e.top, over }); }
      return this.hurdleList = new Map([...found].sort((a, b) => b[1].over - a[1].over).slice(0, 3));
    }
    // North-up plan: roof heights, obstacles, props, wind, true throwing direction and earlier flights.
    drawMap(game, aim) {
      const c = this.ctx, w = this.width, h = this.height, b = cityBounds(game), { map: slot, shared, bar } = this.layout, mw = slot.width, mh = slot.height - bar, mx = slot.left, my = slot.top + bar, scale = Math.min((mw - 10) / (b.right - b.left), (mh - 8) / (b.shore + 40 - b.back)), cx = (b.left + b.right) / 2, cz = (b.back + b.shore + 40) / 2;
      const map = (x, z) => [mx + mw / 2 + (x - cx) * scale, my + mh / 2 + (z - cz) * scale], line = (points, close) => { c.beginPath(); points.forEach(([x, z], i) => { const p = map(x, z); i ? c.lineTo(...p) : c.moveTo(...p); }); if (close) c.closePath(); };
      this.panels.push([mx, my - bar, mx + mw, my + mh]); c.save(); c.beginPath(); c.rect(mx, my, mw, mh); c.clip(); c.fillStyle = '#2b444a'; c.fillRect(mx, my, mw, mh);
      const ground = [game.plan, game.groundPlan, game.city].find(q => q && typeof q === 'object' && ('avenue' in q || 'circus' in q)) || {}, hurdles = this.section && this.section.turn === game.turn ? this.hurdles(game, this.section) : new Map();
      const [, sea] = map(0, b.shore + 36); c.fillStyle = '#4d8089'; c.fillRect(mx, sea, mw, mh); c.fillStyle = '#c9b689'; c.fillRect(mx, map(0, b.front)[1], mw, sea - map(0, b.front)[1]);
      for (const p of game.plots) if (p.kind !== 'building' && p.kind !== 'landmark') { const [x, z] = map(p.x, p.z); c.fillStyle = p.kind === 'water' ? '#4d8f9c' : p.kind === 'park' ? '#6f9470' : p.kind === 'plaza' ? '#a99b7c' : '#8b7d64'; c.fillRect(x, z, 72 * scale, 72 * scale); }
      // Diagonal avenue and round square give the city its face.
      if (ground.avenue?.from && ground.avenue.to) { const { from: f, to: t, width: n = 30 } = ground.avenue; c.strokeStyle = '#d9cfae'; c.lineWidth = Math.max(3, n * scale); line([[f.x, f.z], [t.x, t.z]]); c.stroke(); c.strokeStyle = '#6f9470'; c.lineWidth = Math.max(1, n * scale * .25); line([[f.x, f.z], [t.x, t.z]]); c.stroke(); }
      if (ground.circus) { const [x, z] = map(ground.circus.x, ground.circus.z), k = Math.max(4, ground.circus.r * scale); c.fillStyle = '#d9cfae'; c.beginPath(); c.arc(x, z, k, 0, Math.PI * 2); c.fill(); c.fillStyle = '#6f9470'; c.beginPath(); c.arc(x, z, k * .6, 0, Math.PI * 2); c.fill(); }
      c.strokeStyle = '#d9cfae'; c.lineWidth = 1.6; for (const q of game.bridges || []) { line([[q.x1, q.z1], [q.x2, q.z2]]); c.stroke(); }
      const from = game.gorillas[game.turn], to = game.gorillas[1 - game.turn], level = Math.max(from.y, to.y);
      if (this.mapRevision !== game.revision || this.mapGame !== game) { this.mapRevision = game.revision; this.mapGame = game; this.mapTops = game.buildings.map(q => { let top = q.ny; while (top > 0) { let any = false; for (let i = 0; i < q.nx * q.nz && !any; i++) any = !q.removed.has(i + q.nx * q.nz * (top - 1)); if (any) break; top--; } return top * CELL; }); }
      game.buildings.forEach((q, i) => { const top = this.mapTops[i]; if (!top) return; const [x, z] = map(q.x, q.z), t = clamp(top / 210, 0, 1), high = top > level + 30; c.fillStyle = high ? `rgb(${168 + t * 40 | 0},${158 + t * 26 | 0},${128 + t * 20 | 0})` : `rgb(${92 + t * 120 | 0},${116 + t * 100 | 0},${116 + t * 84 | 0})`; c.fillRect(x, z, q.width * scale, q.depth * scale); if (hurdles.has(i)) { c.fillStyle = '#f0a04b'; c.fillRect(x, z, q.width * scale, q.depth * scale); c.strokeStyle = '#fff3d0'; c.lineWidth = 1.5; c.strokeRect(x - .5, z - .5, q.width * scale + 1, q.depth * scale + 1); } });
      // Fallen towers and houses that will not stand much more: amber cracked, red about to fall, with the side they lean to.
      for (const { q: { pivot: p, dir: d, height, width, landed } } of this.towers) if (landed) { const [x, z] = map(p.x + (d.x < 0 ? -height : d.x ? 0 : -width / 2), p.z + (d.z < 0 ? -height : d.z ? 0 : -width / 2)); c.fillStyle = '#b08d6a99'; c.fillRect(x, z, (d.x ? height : width) * scale, (d.z ? height : width) * scale); }
      game.buildings.forEach((q, i) => {
        if (!(q.strength < .6) || !this.mapTops[i]) return; const red = q.strength < .3, [x, z] = map(q.x, q.z), a = q.width * scale, b = q.depth * scale; c.strokeStyle = red ? '#ff5b3a' : '#ffb347'; c.lineWidth = red ? 1.8 : 1.3; c.strokeRect(x - .5, z - .5, a + 1, b + 1);
        if (red && q.weak) { const X = x + a / 2 + q.weak.x * (a / 2 + 4), Z = z + b / 2 + q.weak.z * (b / 2 + 4); c.fillStyle = '#ff5b3a'; c.beginPath(); c.moveTo(X + q.weak.x * 3, Z + q.weak.z * 3); c.lineTo(X - q.weak.z * 3, Z - q.weak.x * 3); c.lineTo(X + q.weak.z * 3, Z + q.weak.x * 3); c.fill(); }
      });
      // The strip each cracked house would cover, the one aimed at strongest.
      for (const s of this.signs || []) { const [x, z] = map(s.foot[0] + (s.x < 0 ? -s.height : s.x ? 0 : -s.half), s.foot[1] + (s.z < 0 ? -s.height : s.z ? 0 : -s.half)); c.fillStyle = s.own ? (s.strong ? '#ff4d38b0' : '#ff4d3850') : s.strong ? '#ff9e33a0' : '#ffb34738'; c.fillRect(x, z, (s.x ? s.height : s.half * 2) * scale, (s.z ? s.height : s.half * 2) * scale); }
      for (const p of game.props || []) {
        if (!p.alive) continue; const [x, z] = map(p.x, p.z);
        if (p.blast) { c.fillStyle = p.type === 'gastank' ? '#ff6a4538' : '#79d0ea38'; c.strokeStyle = p.type === 'gastank' ? '#ff6a4599' : '#79d0ea99'; c.lineWidth = .8; c.beginPath(); c.arc(x, z, p.blast * scale, 0, Math.PI * 2); c.fill(); c.stroke(); }
        if (p.type === 'crane') { c.strokeStyle = '#ffcf5c'; c.lineWidth = 1.4; line([[p.x - Math.cos(p.angle) * p.jib * .3, p.z - Math.sin(p.angle) * p.jib * .3], [p.x + Math.cos(p.angle) * p.jib, p.z + Math.sin(p.angle) * p.jib]]); c.stroke(); c.fillStyle = '#ffcf5c'; c.fillRect(x - 1.5, z - 1.5, 3, 3); }
        else this.symbol(p.type, x, z, w < 500 ? .75 : 1);
      }
      if (game.options?.trace !== false) (game.history || []).forEach((q, i) => { if (!q?.path?.length) return; c.globalAlpha = game.turn === i ? .95 : .4; c.strokeStyle = playerColors[i]; c.lineWidth = 1.2; c.setLineDash([1.5, 2]); line(q.path.map(p => [p.x, p.z])); c.stroke(); c.setLineDash([]); if (q.impact) { const [x, z] = map(q.impact.x, q.impact.z); c.lineWidth = 1.6; c.beginPath(); c.moveTo(x - 3, z - 3); c.lineTo(x + 3, z + 3); c.moveTo(x + 3, z - 3); c.lineTo(x - 3, z + 3); c.stroke(); } c.globalAlpha = 1; });
      if (game.phase === 'aiming') {
        const angle = Number.isFinite(aim.angle) ? aim.angle : 45, heading = game.throwHeading ? game.throwHeading(game.turn, angle, aim.direction || 0) : from.heading, reach = clamp(Math.abs(Math.cos(angle * Math.PI / 180)) * 1.5, .12, 1) * (120 + (Number.isFinite(aim.power) ? aim.power : 60) * 2.2), end = [from.x + Math.cos(heading) * reach, from.z + Math.sin(heading) * reach], tip = map(...end), a = heading; c.strokeStyle = '#fff3d0'; c.lineWidth = 2; line([[from.x, from.z], end]); c.stroke(); c.fillStyle = '#fff3d0'; c.beginPath(); c.moveTo(tip[0] + Math.cos(a) * 6, tip[1] + Math.sin(a) * 6); c.lineTo(tip[0] - Math.sin(a) * 3.4, tip[1] + Math.cos(a) * 3.4); c.lineTo(tip[0] + Math.sin(a) * 3.4, tip[1] - Math.cos(a) * 3.4); c.fill();
        // On the plan a split banana opens like a fan, a bouncer shows which way it goes on.
        const sort = this.sortPreview(game, aim, aim.type || 'normal'), beam = (h, l, color) => { c.strokeStyle = color; c.lineWidth = 1.1; c.setLineDash([2, 2]); c.beginPath(); c.moveTo(...tip); c.lineTo(tip[0] + Math.cos(h) * l, tip[1] + Math.sin(h) * l); c.stroke(); c.setLineDash([]); };
        if (sort?.fan) for (const q of sort.fan) beam(Math.atan2(q.z - sort.apex.z, q.x - sort.apex.x), 15, '#f5e27a'); else if (sort) beam(sort.heading, 13, '#8fe08a');
      }
      game.gorillas.forEach((g, i) => { const [x, z] = map(g.x, g.z); c.fillStyle = '#10222c'; c.beginPath(); c.arc(x, z, 5.2, 0, Math.PI * 2); c.fill(); c.fillStyle = playerColors[i]; c.beginPath(); c.arc(x, z, 3.8, 0, Math.PI * 2); c.fill(); });
      if (game.phase === 'flying') for (const s of game.shots?.length ? game.shots : game.shot ? [game.shot] : []) { const [x, z] = map(s.x, s.z); c.fillStyle = '#ffe393'; c.fillRect(x - 2, z - 2, 4, 4); }
      const next = game.nextWind, speed = Math.hypot(game.wind, game.windZ), ax = mx + mw - 17, az = my + 17; c.fillStyle = '#10222ccc'; c.beginPath(); c.arc(ax, az, 13, 0, Math.PI * 2); c.fill(); c.strokeStyle = '#bfe3ea'; c.fillStyle = '#bfe3ea'; c.lineWidth = 1.8;
      if (next && Math.hypot(next.x, next.z) > .5) { const n = Math.hypot(next.x, next.z), u = next.x / n, v = next.z / n; c.strokeStyle = '#bfe3ea88'; c.lineWidth = 1.2; c.setLineDash([2, 2]); c.beginPath(); c.moveTo(ax - u * 8, az - v * 8); c.lineTo(ax + u * 11, az + v * 11); c.stroke(); c.setLineDash([]); c.strokeStyle = '#bfe3ea'; c.lineWidth = 1.8; }
      if (speed > .5) { const u = game.wind / speed, v = game.windZ / speed, l = 5 + Math.min(1, speed / 14) * 5; c.beginPath(); c.moveTo(ax - u * l, az - v * l); c.lineTo(ax + u * l * .5, az + v * l * .5); c.stroke(); c.beginPath(); c.moveTo(ax + u * l, az + v * l); c.lineTo(ax + u * l * .2 - v * 3.6, az + v * l * .2 + u * 3.6); c.lineTo(ax + u * l * .2 + v * 3.6, az + v * l * .2 - u * 3.6); c.fill(); } else { c.beginPath(); c.arc(ax, az, 2, 0, Math.PI * 2); c.fill(); }
      c.restore(); if (shared) return;
      this.cardHead(mx, my - bar, mw, bar, 'Stadtplan · N ↑', '');
    }
  }
  City3D.parts = { Mesh, BuildingModel, Landscape, StreetLife, vehicleModel, propModel, craneModel, MAT, STRIDE, PERSON };
  window.GorillaCity3D = City3D;
})();
