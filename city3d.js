/* Batched WebGL renderer for the 3D city. Ground, buildings and props live in separate
   GPU buffers; an impact only rebuilds the buildings it touched. */
(() => {
  'use strict';
  const { CELL, SUN, occupied, cityBounds, windsockSites, windPose } = window.Gorillas3D;
  const { CameraRig, ImpactReplay, AmbientLife, daylight, explosionLight, streetLayout, coastline, hash, smoothstep } = window.GorillaView3D;
  // Five muted facade tones per district, indexed by building.color.
  const palettes = {
    downtown: ['#6f8f88', '#c08a72', '#cbbfa1', '#5b7486', '#a3b29b'],
    harbor: ['#b0644f', '#8aa3a6', '#d6c39c', '#54737f', '#c58d61'],
    oldtown: ['#d6ae80', '#c27f62', '#e0cda4', '#b8a084', '#a3b08f'],
    garden: ['#e0d8b8', '#a3b796', '#cc9f86', '#8cacaa', '#d2c39a'],
    industrial: ['#935d4b', '#7f8a86', '#ab9170', '#647680', '#b3795a']
  };
  const styles = ['office', 'brick', 'deco', 'block', 'tower', 'warehouse'];
  const playerColors = ['#fa8650', '#bce0bd'];
  const signalColors = [[1, .50, .24], [.62, .96, .70]];
  // Surface kinds; the fragment shader derives texture, gloss and light response from them.
  const MAT = { matte: 0, lamp: 1, pool: 2, glow: 3, neon: 4, actor: 5, banana: 6, leaf: 7, glass: 8, asphalt: 9, interior: 10, ground: 11, roof: 12, tile: 13, beacon: 14, paving: 15, metal: 16, facade: 20 };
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
  class Mesh {
    constructor(capacity = 512) { this.count = 0; this.reserve(capacity); this.surface(MAT.matte); this.ao = 1; }
    reserve(capacity) {
      const buffer = new ArrayBuffer(capacity * STRIDE), old = this.u8;
      this.capacity = capacity; this.f32 = new Float32Array(buffer); this.i8 = new Int8Array(buffer); this.u8 = new Uint8Array(buffer); this.i16 = new Int16Array(buffer); this.u32 = new Uint32Array(buffer);
      if (old) this.u8.set(old);
    }
    ensure(n) { if (this.count + n > this.capacity) this.reserve(Math.max(this.capacity * 2, this.count + n)); }
    clear() { this.count = 0; this.surface(MAT.matte); this.ao = 1; return this; }
    get bytes() { return this.u8.subarray(0, this.count * STRIDE); }
    surface(mat, seed = 0, soot = 0, power = 255) { this.mat = mat; this.seed = seed & 255; this.soot = soot; this.power = power; return this; }
    vertex(x, y, z, nx, ny, nz, r, g, b, ao = 1, u = 0, v = 0, soot = this.soot) {
      if (this.count === this.capacity) this.reserve(this.capacity * 2);
      const i = this.count++, f = i * 7, o = i * STRIDE;
      this.f32[f] = x; this.f32[f + 1] = y; this.f32[f + 2] = z;
      this.i8[o + 12] = nx * 127; this.i8[o + 13] = ny * 127; this.i8[o + 14] = nz * 127; this.i8[o + 15] = 0;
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
    line(a, b, width, color, end = width) {
      const direction = norm([b[0] - a[0], b[1] - a[1], b[2] - a[2]]);
      const side = norm(cross(direction, Math.abs(direction[1]) > .95 ? [1, 0, 0] : [0, 1, 0])), up = cross(direction, side);
      const corner = (p, s, t, w) => [p[0] + (side[0] * s + up[0] * t) * w / 2, p[1] + (side[1] * s + up[1] * t) * w / 2, p[2] + (side[2] * s + up[2] * t) * w / 2];
      const ring = [[1, 1], [-1, 1], [-1, -1], [1, -1]];
      for (let i = 0; i < 4; i++) { const p = ring[i], q = ring[(i + 1) % 4]; this.quad(corner(a, ...p, width), corner(b, ...p, end), corner(b, ...q, end), corner(a, ...q, width), color); }
    }
    sphere(x, y, z, radius, color, glow = false) { const m = this.mat; if (glow) this.mat = MAT.glow; this.blob(x, y, z, radius, radius, radius, color, 14, 8); this.mat = m; }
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
        N[o + 12] = A * c + C * s; N[o + 13] = M[q + 13]; N[o + 14] = -A * s + C * c; N[o + 15] = 0;
        U[f + 4] = V[g + 4]; U[f + 5] = V[g + 5]; U[f + 6] = V[g + 6];
      }
      this.count += n;
    }
  }
  const cityVertex = `
    attribute vec3 aPosition,aNormal;attribute vec4 aColor;attribute vec2 aUV;attribute vec4 aExtra;
    uniform mat4 uMatrix,uLightMatrix;uniform float uTime,uOutline;uniform vec3 uEye;uniform vec2 uBreeze;
    varying vec3 vWorld,vNormal,vShadow;varying vec4 vColor,vExtra;varying vec2 vUV;
    void main(){
      vec3 p=aPosition,n=normalize(aNormal);
      if(aExtra.x>6.5&&aExtra.x<7.5)p.xz+=uBreeze*(sin(uTime*1.7+p.x*.06+p.z*.05)+.5*sin(uTime*3.9+p.x*.21))*clamp((p.y-9.0)*.02,0.0,.45);
      if(uOutline>0.0)p+=n*uOutline*distance(p,uEye);
      vWorld=p;vNormal=n;vColor=aColor;vUV=aUV/32.0;vExtra=vec4(aExtra.xy,aExtra.zw/255.0);
      vShadow=(uLightMatrix*vec4(p+n*1.3,1.0)).xyz*.5+.5;
      gl_Position=uMatrix*vec4(p,1.0);
    }`;
  const cityFragment = sky => `
    #ifdef GL_OES_standard_derivatives
    #extension GL_OES_standard_derivatives : enable
    #endif
    precision highp float;
    uniform vec3 uSun,uHalo,uAmbient,uDirect,uFog,uSky,uGlow,uCenter,uEye;
    uniform vec4 uFlash,uBananaLight,uActorLight0,uActorLight1,uHaze,uTintOnly,uHeightMap;
    uniform float uTime,uFlashRadius,uActorGlow,uWindowRate,uSeed,uShadowEnabled,uArtificial,uWet,uCloudShade,uShadowSize;
    uniform sampler2D uShadowMap,uNoise,uHeights;
    varying vec3 vWorld,vNormal,vShadow;varying vec4 vColor,vExtra;varying vec2 vUV;
    float hash(vec3 p){p=fract(p*.1031);p+=dot(p,p.yzx+33.33);return fract((p.x+p.y)*p.z);}
    ${sky}
    float inside(float x,float a,float b,float w){return clamp((x-a)/w+.5,0.0,1.0)*clamp((b-x)/w+.5,0.0,1.0);}
    float lit(vec2 uv,float z){vec2 d=texture2D(uShadowMap,uv).rg;return step(z,d.x+d.y/255.0);}
    float sunlit(float facing){
      if(uShadowEnabled<.5||vShadow.x<0.0||vShadow.x>1.0||vShadow.y<0.0||vShadow.y>1.0||vShadow.z>1.0)return 1.0;
      // Four taps weighted by position give a soft, stable edge for the price of a small kernel.
      float z=vShadow.z-.0004-.0016*(1.0-facing)*(1.0-facing);vec2 p=vShadow.xy*uShadowSize-.5,f=fract(p);p=(floor(p)+.5)/uShadowSize;float e=1.0/uShadowSize;
      return smoothstep(.12,.88,mix(mix(lit(p,z),lit(p+vec2(e,0.0),z),f.x),mix(lit(p+vec2(0.0,e),z),lit(p+vec2(e,e),z),f.x),f.y));
    }
    vec3 nearLight(vec4 source,vec3 tint,vec3 n,float reach){
      vec3 delta=source.xyz-vWorld;float d=length(delta),f=max(0.0,1.0-d/reach);
      return tint*source.w*f*f*(.25+.75*max(0.0,dot(n,delta/max(d,.01))));
    }
    void main(){
      if(uTintOnly.a>0.0){gl_FragColor=vec4(uTintOnly.r<0.0?vColor.rgb*1.1:uTintOnly.rgb,uTintOnly.a);return;}
      float mat=vExtra.x;
      // Interpolated constants carry rounding noise; everything that feeds a hash is made exact first.
      float tag=floor(vExtra.y+.5);
      vec3 toEye=uEye-vWorld;float dist=length(toEye);vec3 V=toEye/dist;
      float haze=smoothstep(uHaze.x,uHaze.y,length(vWorld.xz-uCenter.xz))*uHaze.z;
      haze=max(haze,1.0-exp(-dist*uHaze.w*(.35+.65*exp(-max(0.0,vWorld.y)/150.0))));
      if(mat>1.5&&mat<2.5){gl_FragColor=vec4(vColor.rgb,vColor.a*vColor.a*.44*uArtificial*(1.0-haze));return;}
      vec3 n=normalize(vNormal),albedo=vColor.rgb,emit=vec3(0.0);
      float ao=vColor.a,gloss=0.0,soot=vExtra.z,wrap=0.0;
      if(mat>2.5&&mat<3.5){gl_FragColor=vec4(mix(albedo*(.90+.12*n.y),uFog,haze*.35),1.0);return;}
      vec4 grain=texture2D(uNoise,vWorld.xz*.031+vWorld.y*.023);
      // Blurred roof heights darken street canyons and the feet of tall neighbours.
      float around=texture2D(uHeights,(vWorld.xz+n.xz*9.0-uHeightMap.xy)*uHeightMap.zw).r*256.0;
      float canyon=clamp((around-vWorld.y-2.0)/78.0,0.0,1.0);
      ao*=1.0-.46*canyon;
      if(mat>19.5){
        // Whole facades are drawn here: windows are recessed by a parallax offset, so reveals and sills
        // appear without extra geometry. One storey and one bay measure eight units.
        float s=mat-20.0;
        vec3 T=vec3(n.z,0.0,-n.x);
        vec2 uv=vUV,cell=floor(uv/8.0),f=fract(uv/8.0);
        #ifdef GL_OES_standard_derivatives
        vec2 w=clamp(fwidth(uv)/8.0,.004,1.0);
        #else
        vec2 w=vec2(clamp(dist*.00013,.004,1.0));
        #endif
        float street=step(cell.y,.5),id=hash(vec3(cell,uSeed+tag*3.7)+floor(n+.5)*31.0),house=hash(vec3(tag,7.0,3.0));
        vec4 r;float depth=.9,mullions=0.0;vec3 frame=vec3(.86,.83,.74);
        float detail=clamp(1.3-max(w.x,w.y)*5.0,0.0,1.0);
        vec3 wall=albedo*(.93+.14*texture2D(uNoise,uv*vec2(.05,.007)+house).r);
        if(s<.5){r=vec4(.05,.95,.30,.82);mullions=2.0;wall*=1.0-.10*inside(f.y,.16,.20,w.y)*detail;frame=vec3(.38,.45,.47);}
        else if(s<1.5){
          r=vec4(.27,.73,.21,.77);mullions=1.0;
          vec2 b=vec2(uv.x/1.7,uv.y/.72);b.x+=.5*mod(floor(b.y),2.0);
          float fine=clamp(1.5-w.y*32.0,0.0,1.0);
          wall*=1.0+fine*((hash(vec3(floor(b),2.0))-.5)*.20-.15*max(step(fract(b.y),.13),step(fract(b.x),.07)));
          float lintel=inside(f.x,.20,.80,w.x)*(inside(f.y,.77,.87,w.y)+inside(f.y,.14,.21,w.y));
          wall=mix(wall,vec3(.80,.75,.64),lintel*.72);
        }
        else if(s<2.5){r=vec4(.22,.78,.17,.99);mullions=1.0;wall*=1.0-.20*inside(f.y,0.0,.17,w.y)*inside(f.x,.22,.78,w.x);frame=vec3(.72,.60,.38);}
        else if(s<3.5){
          r=vec4(.13,.87,.27,.77);mullions=1.0;
          float joint=max(1.0-inside(f.x,.025,.975,w.x),1.0-inside(f.y,.03,.97,w.y));
          wall*=1.0-.20*joint;wall=mix(wall,vec3(.86,.83,.73),.34*step(.62,hash(vec3(cell.x,house,1.0))));
        }
        else if(s<4.5){r=vec4(.025,.975,.05,.97);depth=.25;mullions=1.0;frame=albedo*.80+.06;wall=albedo*.86;}
        else if(s>5.5){r=vec4(.36,.64,.24,.80);mullions=0.0;frame=vec3(.4,.38,.33);if(mod(cell.x+floor(cell.y*.5),2.0)<.5||cell.y<1.0)r=vec4(2.0,3.0,2.0,3.0);wall*=.97+.05*step(.5,fract(uv.y/4.0));}
        else{
          float ridge=sin(uv.x*4.2);n=normalize(n+T*ridge*.22*clamp(1.4-w.x*13.0,0.0,1.0));
          r=vec4(.10,.90,.40,.80);mullions=3.0;if(hash(vec3(floor(cell.x*.5),cell.y,house))<.52)r=vec4(2.0,3.0,2.0,3.0);
          wall*=1.0-.14*step(.965,fract(uv.y/8.0));frame=vec3(.34,.40,.40);
        }
        if(street>.5&&s<4.5&&abs(s-3.0)>.1){
          // Shop fronts with a coloured fascia above the glass.
          r=vec4(.06,.94,.10,.68);depth=1.3;mullions=1.0;
          vec3 fascia=mix(vec3(.62,.30,.24),vec3(.22,.42,.42),step(.5,hash(vec3(floor(uv.x/16.0),house,9.0))));
          wall=mix(albedo*.80,fascia,inside(f.y,.71,.90,w.y)*.85);
        }
        wall*=.93+.12*grain.a;
        vec2 view=vec2(dot(V,T),V.y)/max(dot(V,n),.24);
        vec2 g=f-view*depth/8.0;
        float hole=inside(f.x,r.x,r.y,w.x)*inside(f.y,r.z,r.w,w.y);
        float pane=hole*inside(g.x,r.x,r.y,w.x)*inside(g.y,r.z,r.w,w.y);
        float cols=mullions>2.5?4.0:2.0;
        vec2 q=vec2((g.x-r.x)/(r.y-r.x),(g.y-r.z)/(r.w-r.z));
        float bars=0.0;
        if(mullions>.5){
          float bx=abs(fract(q.x*cols+.5)-.5)/cols*(r.y-r.x);bars=1.0-clamp((bx-.012)/w.x+.5,0.0,1.0);
          if(mullions<1.5||mullions>2.5)bars=max(bars,1.0-clamp((abs(q.y-(s>3.5&&s<4.5?.24:.56))*(r.w-r.z)-.012)/w.y+.5,0.0,1.0));
          bars=max(bars,1.0-inside(q.x,.0,1.0,w.x*2.0)*inside(q.y,.0,1.0,w.y*2.0));
        }
        // Occupancy drifts slowly; a building without power stays dark.
        float period=28.0+hash(vec3(cell,tag+17.0))*62.0,t=(uTime+id*period)/period,slot=floor(t);
        float rate=mix(uWindowRate,max(uWindowRate,uArtificial*.82),street)*vExtra.w;
        vec3 key=vec3(cell+floor(n.xz+.5)*5.0,tag+uSeed);
        float on=mix(step(hash(key+(slot-1.0)*19.0),rate),step(hash(key+slot*19.0),rate),smoothstep(0.0,1.5,fract(t)*period))*step(.001,rate);
        float broken=smoothstep(.34,.55,soot+(id-.5)*.3);
        on*=1.0-broken;
        vec3 tilt=n+T*(id-.5)*.05+vec3(0.0,(hash(key+3.0)-.5)*.04,0.0),R=reflect(-V,normalize(tilt));
        vec3 mirror=skyColor(R);
        float skyline=.07+.22*hash(vec3(floor((R.x+R.z*1.7)*13.0),2.0,house));
        mirror=mix(mirror,uAmbient*vec3(.34,.38,.42)+uArtificial*vec3(.10,.07,.04),clamp((skyline-R.y)*7.0,0.0,1.0)*.50);
        float facing=max(0.0,dot(n,V)),F=(s>3.5&&s<4.5?.50:.20)+.55*pow(1.0-facing,3.0);
        float blind=step(.55,id)*smoothstep(.0,.03,q.y-(.35+.6*fract(id*7.0)));
        vec3 room=mix(vec3(.13,.17,.19),vec3(.55,.50,.42),blind*.75)*(uAmbient+uDirect*.25);
        if(s>3.5&&s<4.5)room=mix(room,albedo*.72*uAmbient,.75);
        vec3 glass=mix(room,mirror,clamp(F*(1.0-broken),0.0,.92));
        glass+=on*mix(vec3(1.0,.62,.27),vec3(1.0,.84,.56),fract(id*13.0))*(.70+.30*q.y)*(.52+.56*fract(id*31.0))*(1.0-.34*blind)*mix(.30,.95,uArtificial);
        glass=mix(glass,glass*.12,broken);
        vec3 lamplight=on*uArtificial*vec3(.42,.27,.12);
        wall=mix(wall,wall*mix(.50,.86,step(g.y,r.z)),hole*(1.0-pane));
        float sun=max(0.0,dot(n,uSun));
        float vis=sun>0.0?sunlit(sun):0.0;
        float cloud=smoothstep(.50,.72,texture2D(uNoise,vWorld.xz*.00062+uTime*vec2(.0021,.0009)).r)*uCloudShade;
        // The recess casts a short shadow over the top of the pane.
        float eave=1.0-.45*inside(q.y,.86,1.2,w.y*2.0)*pane;
        vec3 light=uAmbient*(.90+.10*n.y)*ao+uDirect*sun*vis*(1.0-.5*cloud);
        if(uArtificial>0.0)light+=uArtificial*vec3(1.0,.66,.36)*.46*exp(-max(0.0,vWorld.y-4.0)/17.0)*smoothstep(3.0,26.0,around);
        if(uFlash.w>0.0){float flash=max(0.0,1.0-distance(vWorld,uFlash.xyz)/uFlashRadius);light+=vec3(1.0,.57,.20)*flash*flash*uFlash.w;}
        if(uBananaLight.w>0.0)light+=nearLight(uBananaLight,vec3(1.0,.73,.25),n,42.0);
        if(uArtificial>0.0)light+=uArtificial*(nearLight(uActorLight0,vec3(1.0,.70,.44),n,92.0)+nearLight(uActorLight1,vec3(.66,1.0,.76),n,92.0));
        vec3 color=mix(wall,frame,bars*pane*.9)*light;
        float spark=pow(max(0.0,dot(R,uSun)),90.0)*vis*1.1*(1.0-broken);
        color=mix(color,(glass*eave+uDirect*spark+light*.05),pane*(1.0-bars*.92));
        color+=lamplight*(hole-pane)*.8;
        float dirt=smoothstep(.12,.80,soot+(grain.r-.5)*.55+(grain.a-.5)*.3);
        color*=1.0-vec3(.74,.75,.76)*dirt;
        gl_FragColor=vec4(haze>.004?mix(color,hazeColor(V),haze):color,1.0);return;
      }
      if(mat<.5){albedo*=.95+.10*grain.a;}
      else if(mat<1.5){emit=albedo*uArtificial*1.05;albedo*=1.0-.5*uArtificial;}
      else if(mat>3.5&&mat<4.5){emit=albedo*(.42+.62*uArtificial)*(.94+.10*sin(uTime*2.2+vWorld.x*.13));albedo*=.4;}
      else if(mat<5.5){wrap=.35;emit=albedo*uActorGlow+pow(1.0-max(0.0,dot(n,V)),2.6)*(albedo*.45+.12)*(.55+uArtificial*.45);haze*=.45;}
      else if(mat<6.5){emit=albedo*.30;wrap=.4;gloss=.10;haze*=.4;}
      else if(mat<7.5){
        float leaf=texture2D(uNoise,vWorld.xz*.045+vWorld.y*.061).r*.6+grain.a*.4;
        albedo*=.70+.62*leaf;wrap=.42;n=normalize(n+(grain.gbr-.5)*.9);
        emit=albedo*uDirect*pow(max(0.0,dot(-V,uSun)),3.0)*.35*ao;
      }
      else if(mat<8.5){gloss=.52;albedo*=.55;}
      else if(mat<9.5){
        float worn=texture2D(uNoise,vWorld.xz*.0061).r;albedo*=.86+.17*grain.a+.16*worn;
        gloss=uWet*(.18+.34*smoothstep(.42,.62,worn));albedo*=1.0-.25*uWet;
      }
      else if(mat<10.5){
        // Rooms laid open by an explosion: slab edges, wallpaper and rubble floors.
        float level=fract(vWorld.y/8.0),slab=max(step(level,.11),step(.95,level))*(1.0-abs(n.y));
        vec3 room=mix(vec3(.62,.50,.40),vec3(.46,.55,.52),step(.5,hash(vec3(floor(vWorld.xz/16.0),floor(vWorld.y/8.0)))));
        room=mix(room,vec3(.63,.60,.53),step(.72,hash(vec3(floor(vWorld.y/8.0),floor(vWorld.zx/16.0)))));
        albedo=mix(room*.74,vec3(.68,.65,.58),slab);
        if(abs(n.y)>.5)albedo=vec3(.50,.46,.40)*(.72+.6*grain.a);
        ao*=mix(.62,1.0,slab)*(.72+.28*level);
      }
      else if(mat<11.5){
        float wide=texture2D(uNoise,vWorld.xz*.0023).r,mid=texture2D(uNoise,vWorld.xz*.013).r;
        albedo*=.80+.22*wide+.16*mid+.10*grain.a;
      }
      else if(mat<12.5){
        float patchy=texture2D(uNoise,vWorld.xz*.017+tag*.13).r;
        albedo*=.86+.20*patchy+.12*grain.a;gloss=uWet*.30*smoothstep(.45,.6,patchy);
      }
      else if(mat<13.5){float row=fract(vUV.y/1.6);albedo*=(.84+.20*row+(hash(vec3(floor(vUV.x/1.4+floor(vUV.y/1.6)*.5),floor(vUV.y/1.6),1.0))-.5)*.22*clamp(1.6-dist*.0016,0.0,1.0));}
      else if(mat<14.5){float blink=step(.55,sin(uTime*7.0+tag));emit=albedo*(.25+1.1*blink);haze*=.6;}
      else if(mat<15.5){
        vec2 p=vWorld.xz/4.0;vec2 e=abs(fract(p)-.5);float near=clamp(1.4-dist*.0022,0.0,1.0);
        albedo*=.93+.10*grain.a+near*((hash(vec3(floor(p),4.0))-.5)*.09-.10*step(.465,max(e.x,e.y)));gloss=uWet*.16;
      }
      else {gloss=.16;albedo*=.92+.12*grain.a;}
      float sun=dot(n,uSun);sun=max(0.0,(sun+wrap)/(1.0+wrap));
      float vis=sun>0.0?sunlit(sun):0.0;
      float cloud=smoothstep(.50,.72,texture2D(uNoise,vWorld.xz*.00062+uTime*vec2(.0021,.0009)).r)*uCloudShade;
      vec3 light=uAmbient*(.84+.16*n.y)*ao+uDirect*sun*vis*(1.0-.5*cloud);
      if(uArtificial>0.0)light+=uArtificial*vec3(1.0,.66,.36)*.34*exp(-max(0.0,vWorld.y-4.0)/15.0)*smoothstep(3.0,26.0,around);
      if(uFlash.w>0.0){float flash=max(0.0,1.0-distance(vWorld,uFlash.xyz)/uFlashRadius);light+=vec3(1.0,.57,.20)*flash*flash*uFlash.w;}
      if(uBananaLight.w>0.0)light+=nearLight(uBananaLight,vec3(1.0,.73,.25),n,42.0);
      if(uArtificial>0.0&&(mat<4.5||mat>6.5))light+=uArtificial*(nearLight(uActorLight0,vec3(1.0,.70,.44),n,92.0)+nearLight(uActorLight1,vec3(.66,1.0,.76),n,92.0));
      vec3 color=albedo*light+emit;
      // The apes keep their colour and shading in bright, low sun instead of clipping to white.
      if(mat>4.5&&mat<5.5){vec3 limit=albedo*1.12+.05;color=limit*(1.0-exp(-1.5*color/limit));}
      if(gloss>0.0){
        vec3 R=reflect(-V,n);float F=gloss+(1.0-gloss)*pow(1.0-max(0.0,dot(n,V)),4.0)*step(.05,gloss)*.7;
        color=mix(color,skyColor(R)*(1.0-.5*canyon),F);color+=uDirect*pow(max(0.0,dot(R,uSun)),50.0)*vis*gloss*1.6;
        color+=uArtificial*uWet*vec3(1.0,.62,.30)*.10*canyon*step(.9,n.y);
      }
      float dirt=smoothstep(.12,.80,soot+(grain.r-.5)*.55+(grain.a-.5)*.3);
      color*=1.0-vec3(.68,.70,.71)*dirt;
      gl_FragColor=vec4(haze>.004?mix(color,hazeColor(V),haze):color,1.0);
    }`;
  /* ---- Buildings: merged wall surfaces plus relief that only clings to intact cells ---- */
  const DIRECTIONS = [[0, 0, 1], [0, 0, -1], [1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0]];
  const styleOf = b => styles.includes(b.style) ? b.style : ['office', 'brick', 'deco', 'block', 'tower'][(b.seed || 0) % 5];
  const damageOf = b => b.removed.size - (b.removed0?.length || 0);
  class BuildingModel {
    constructor(m, b, game, sites = []) {
      Object.assign(this, { m, b, game, sites, C: CELL, style: styleOf(b), district: game?.district?.id || 'downtown' });
      this.original = new Set(b.removed0 || []);
      this.props = (game?.props || []).filter(p => p.building !== undefined && p.building !== null && game.buildings[p.building] === b && p.alive);
      this.wall = rgb((palettes[this.district] || palettes.downtown)[b.color] || palettes.downtown[0]);
      this.landmark = b.landmark || null;
      if (this.landmark) this.wall = rgb({ downtown: '#c9b48d', harbor: '#efe8d8', oldtown: '#cdb592', garden: '#cfd5c0', industrial: '#a86a52' }[this.landmark] || '#c9b48d');
      this.trim = blend(this.wall, '#efe6cd', .55); this.dark = shade(this.wall, .62);
      this.damage = damageOf(b); this.lit = this.damage > 0 ? 0 : 255;
      const reach = 20;
      this.scars = (game?.craters || []).filter(c => c.x > b.x - c.radius - reach && c.x < b.x + b.width + c.radius + reach && c.z > b.z - c.radius - reach && c.z < b.z + b.depth + c.radius + reach && c.y < b.height + c.radius + reach);
    }
    solid(x, y, z) { return occupied(this.b, x, y, z); }
    built(x, y, z) { const b = this.b; return x >= 0 && x < b.nx && y >= 0 && y < b.ny && z >= 0 && z < b.nz && !this.original.has(x + b.nx * (z + b.nz * y)); }
    sootAt(x, y, z) {
      let s = 0;
      for (const c of this.scars) s = Math.max(s, 1 - (Math.hypot(x - c.x, (y - c.y) * (y > c.y ? .62 : 1.15), z - c.z) - c.radius * .8) / 19);
      return s > 0 ? Math.min(255, s * 255) : 0;
    }
    // Facade space: u runs to the right as seen from outside, y is altitude, out points away from the wall.
    point(side, slice, u, y, out) {
      const b = this.b, C = CELL;
      return side === 0 ? [b.x + u, y, b.z + (slice + 1) * C + out] : side === 1 ? [b.x + b.width - u, y, b.z + slice * C - out]
        : side === 2 ? [b.x + (slice + 1) * C + out, y, b.z + b.depth - u] : [b.x + slice * C - out, y, b.z + u];
    }
    cell(side, slice, u, y) { const b = this.b; return side === 0 ? [u, y, slice] : side === 1 ? [b.nx - 1 - u, y, slice] : side === 2 ? [slice, y, b.nz - 1 - u] : [slice, y, u]; }
    slab(side, slice, u0, u1, y0, y1, out0, out1, color, foot = .82) {
      const p = this.point(side, slice, u0, y0, out0), q = this.point(side, slice, u1, y1, out1);
      const back = [2, 1, 8, 4][side];
      this.m.box(Math.min(p[0], q[0]), y0, Math.min(p[2], q[2]), Math.abs(q[0] - p[0]), y1 - y0, Math.abs(q[2] - p[2]), color, 63 & ~back, foot);
    }
    build() {
      const { m, b } = this;
      m.surface(MAT.matte); m.ao = 1;
      this.intact = [];
      for (let side = 0; side < 4; side++) {
        const slices = side < 2 ? b.nz : b.nx, width = side < 2 ? b.nx : b.nz, d = DIRECTIONS[side];
        for (let slice = 0; slice < slices; slice++) {
          const mask = new Uint8Array(width * b.ny); let any = false;
          for (let y = 0; y < b.ny; y++) for (let u = 0; u < width; u++) {
            const [cx, cy, cz] = this.cell(side, slice, u, y);
            if (!this.solid(cx, cy, cz) || this.solid(cx + d[0], cy, cz + d[2])) continue;
            mask[y * width + u] = this.built(cx + d[0], cy, cz + d[2]) ? 2 : 1; any = true;
          }
          if (any) { this.walls(side, slice, width, mask); this.relief(side, slice, width, mask); this.intact.push({ side, slice, width, mask }); }
        }
      }
      for (let y = 0; y < b.ny; y++) this.floors(y);
      this.entrance(); this.signs(); this.roof();
      if (this.damage > 0) this.rubble();
      this.m.surface(MAT.matte);
      return m;
    }
    rectangles(mask, width, height, touched, emit, split = 0) {
      // Greedy merge; cells near a scar stay separate so that soot can fade across them.
      const done = new Uint8Array(mask.length);
      for (let y = 0; y < height; y++) for (let u = 0; u < width; u++) {
        const i = y * width + u, kind = mask[i];
        if (!kind || done[i]) continue;
        let w = 1, h = 1;
        if (!touched(u, y)) {
          while (u + w < width && mask[i + w] === kind && !done[i + w] && !touched(u + w, y)) w++;
          grow: while (y + h < height && (!split || (y + h) % split)) {
            for (let k = 0; k < w; k++) { const j = i + h * width + k; if (mask[j] !== kind || done[j] || touched(u + k, y + h)) break grow; }
            h++;
          }
        }
        for (let a = 0; a < h; a++) for (let k = 0; k < w; k++) done[i + a * width + k] = 1;
        emit(u, y, w, h, kind);
      }
    }
    walls(side, slice, width, mask) {
      const { m, b } = this, C = CELL, n = DIRECTIONS[side], facade = MAT.facade + (this.landmark === 'harbor' || this.landmark === 'oldtown' ? 6 : styles.indexOf(this.style)), stripes = this.stripe();
      const near = this.scars.length ? (u, y) => { const p = this.point(side, slice, (u + .5) * C, (y + .5) * C, 0); return this.sootAt(...p) > 0 || this.scars.some(c => Math.hypot(p[0] - c.x, p[1] - c.y, p[2] - c.z) < c.radius + 26); } : () => false;
      this.rectangles(mask, width, b.ny, near, (u, y, w, h, kind) => {
        const a = [[u, y], [u + w, y], [u + w, y + h], [u, y + h]].map(([U, Y]) => this.point(side, slice, U * C, Y * C, 0));
        const soot = near(u, y) ? a.map(p => this.sootAt(...p)) : null;
        m.surface(kind === 1 ? facade : MAT.interior, b.seed, 0, this.lit);
        m.quad(...a, this.paint(y), n, { uv: [[u * C, y * C], [(u + w) * C, y * C], [(u + w) * C, (y + h) * C], [u * C, (y + h) * C]], soot });
      }, stripes);
      m.surface(MAT.matte);
    }
    // Lighthouse and chimney carry painted bands, a whole number of storeys each.
    stripe() { return this.landmark === 'harbor' ? 3 : this.landmark === 'industrial' ? 2 : 0; }
    paint(y) {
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
      const { m, b, style, trim, wall, dark } = this, C = CELL, H = b.ny, seed = b.seed || 0;
      const soot = (u, y) => this.scars.length ? this.sootAt(...this.point(side, slice, u, y, 0)) : 0;
      const put = (u0, u1, y0, y1, out, color, mat = MAT.matte) => { m.surface(mat, seed, soot((u0 + u1) / 2, (y0 + y1) / 2)); this.slab(side, slice, u0, u1, y0, y1, 0, out, color); };
      const exterior = (u, y) => u >= 0 && u < width && y >= 0 && y < H && mask[y * width + u] === 1;
      // Storey bands and cornices.
      const every = { office: 5, brick: 4, deco: 7, block: 0, tower: 9, warehouse: 0 }[style];
      this.runs(mask, width, H, false, (y, from, to) => {
        const u0 = from * C, u1 = to * C;
        let top = true; for (let u = from; u < to; u++) { const c = this.cell(side, slice, u, y + 1); if (this.solid(...c) || this.built(...c)) { top = false; break; } }
        if (top) {
          const Y = (y + 1) * C;
          if (style === 'tower') put(u0 - .3, u1 + .3, Y - 1.2, Y + 1.4, .6, trim, MAT.metal);
          else if (style === 'brick' || style === 'deco') { put(u0 - 1.3, u1 + 1.3, Y - .4, Y + 1.7, 1.7, trim); put(u0 - .7, u1 + .7, Y - 1.6, Y - .4, .9, shade(trim, .84)); }
          else put(u0 - .7, u1 + .7, Y - .8, Y + 1.5, .8, style === 'warehouse' ? dark : trim);
        } else if (y === 0 && style !== 'warehouse') put(u0 - .3, u1 + .3, C - .5, C + .3, .85, shade(trim, .92));
        else if (every && y % every === every - 1) put(u0, u1, (y + 1) * C - .55, (y + 1) * C + .15, style === 'tower' ? .35 : .55, trim);
        if (y === 0) put(u0, u1, 3, 4, .45, dark);
      });
      // Piers, fins and corner columns.
      const pier = (u, y0, y1, w, out, color, mat) => put(u * C - w / 2, u * C + w / 2, y0 * C, y1 * C, out, color, mat);
      const edges = [];
      for (let u = 0; u <= width; u++) {
        const corner = u === 0 || u === width;
        const wanted = style === 'office' ? corner || (u + seed) % 2 === 0 : style === 'deco' ? true : style === 'tower' ? corner || u % 3 === 0 : style === 'brick' ? corner || (seed % 3 === 0 && u % 2 === 0) : style === 'warehouse' ? u % 2 === 0 || corner : corner;
        if (wanted) edges.push(u);
      }
      for (const u of edges) for (let y = 0; y < H;) {
        // A pier needs masonry on both sides, or on one side at a corner.
        const holds = k => { const l = exterior(u - 1, k), r = exterior(u, k); return (l && r) || (l && u === width) || (r && u === 0); };
        if (!holds(y)) { y++; continue; }
        const start = y; while (y < H && holds(y)) y++;
        const corner = u === 0 || u === width, crown = !this.solid(...this.cell(side, slice, Math.min(u, width - 1), y));
        const U = corner ? (u === 0 ? .55 / C : width - .55 / C) : u;
        if (style === 'deco') pier(U, start, y + (crown && !corner ? .42 : 0), corner ? 1.6 : 1.15, 1.05, trim);
        else if (style === 'tower') pier(U, start, y, .7, .42, shade(trim, .92), MAT.metal);
        else if (style === 'office') pier(U, start, y, corner ? 1.5 : 1, .7, blend(wall, trim, .45));
        else if (style === 'warehouse') pier(U, start, y, 1, .8, dark, MAT.metal);
        else if (style === 'brick') pier(U, start, y, 1.5, .55, corner ? trim : shade(wall, .92));
        else pier(U, start, y, 1, .45, trim);
      }
      if (!this.landmark && (style === 'block' || (style === 'brick' && this.district !== 'industrial' && seed % 4 === 1))) this.balconies(side, slice, width, mask, put, exterior);
      if (!this.landmark && style === 'brick' && side === (seed % 2 ? 2 : 0) && seed % 4 === 2) this.fireEscape(side, slice, width, exterior);
      if (!this.landmark && style === 'warehouse' && side === (seed % 2 ? 0 : 2)) for (let u = 1; u + 1 < width; u += 3) if (exterior(u, 0) && exterior(u + 1, 0)) {
        put(u * C + 1, u * C + 13, 3, 10, .55, '#8d9890', MAT.metal);
        for (let k = 0; k < 5; k++) put(u * C + 1, u * C + 13, 4 + k * 1.25, 4.25 + k * 1.25, .75, '#707c78', MAT.metal);
        put(u * C, u * C + 14, 10, 10.8, 3, dark);
      }
      if (!this.landmark && ['office', 'brick', 'deco'].includes(style)) {
        // Striped shop awnings; one in three bays.
        for (let u = 0; u < width; u++) if (exterior(u, 0) && (u * 5 + seed + side) % 3 === 0) {
          const color = ['#b75f49', '#4f7f79', '#d0a04f'][(seed + side) % 3];
          for (let k = 0; k < 4; k++) {
            const a = this.point(side, slice, u * C + .8 + k * 1.6, 8.2, .1), c = this.point(side, slice, u * C + 2.4 + k * 1.6, 8.2, .1), d = this.point(side, slice, u * C + 2.4 + k * 1.6, 6.5, 3.3), e = this.point(side, slice, u * C + .8 + k * 1.6, 6.5, 3.3);
            m.surface(MAT.matte, 0, soot(u * C, 6)); m.quad(e, d, c, a, k % 2 ? '#efe3c6' : color, norm([DIRECTIONS[side][0], 1.6, DIRECTIONS[side][2]]));
          }
        }
      }
      if (this.damage > 0) this.brokenEdge(side, slice, width, mask, exterior);
      m.surface(MAT.matte);
    }
    balconies(side, slice, width, mask, put, exterior) {
      const b = this.b, C = CELL, seed = b.seed || 0, front = blend(['#c77f5c', '#5f8b87', '#d6bd84', '#8d9f86'][seed % 4], this.wall, .25);
      const pattern = u => this.style === 'block' ? (u + seed) % 3 !== 0 : (u + seed) % 3 === 1;
      if (this.style === 'block' && side !== (seed >> 2) % 2 * 2 && side !== (seed >> 2) % 2 * 2 + 1) return;
      this.runs(mask, width, b.ny, false, (y, from, to) => {
        if (y < 1) return;
        for (let u = from; u < to;) {
          if (!pattern(u)) { u++; continue; }
          const start = u; while (u < to && pattern(u)) u++;
          const u0 = start * C + .7, u1 = u * C - .7, Y = y * C + .3;
          put(u0, u1, Y, Y + .5, 3.1, '#d9ceb2');
          this.slab(side, slice, u0, u1, Y + .5, Y + 2.9, 2.7, 3.1, front);
          this.slab(side, slice, u0, u0 + .4, Y + .5, Y + 2.9, 0, 3.1, front); this.slab(side, slice, u1 - .4, u1, Y + .5, Y + 2.9, 0, 3.1, front);
          if ((y * 7 + start + seed) % 5 === 0) { this.m.surface(MAT.leaf); this.slab(side, slice, u0 + 1, u0 + 4, Y + 2.6, Y + 3.9, 2, 3.4, '#7d9a68'); this.m.surface(MAT.matte); }
        }
      });
    }
    fireEscape(side, slice, width, exterior) {
      const { m, b } = this, C = CELL, u = Math.floor(width / 2) - 1, iron = '#4a5a5a';
      if (u < 0) return;
      for (let y = 1; y < b.ny; y++) if (exterior(u, y) && exterior(u + 1, y)) {
        const Y = y * C + .6, a = u * C + 1, d = (u + 2) * C - 1, up = y % 2 === 0; m.surface(MAT.metal);
        this.slab(side, slice, a, d, Y, Y + .35, .4, 3.4, iron); this.slab(side, slice, a, d, Y + 2.8, Y + 3.1, 3.1, 3.4, iron);
        for (const k of [0, .5, 1]) this.slab(side, slice, a + (d - a - .3) * k, a + (d - a - .3) * k + .3, Y, Y + 3, 3.1, 3.4, iron);
        if (exterior(u, y + 1)) m.line(this.point(side, slice, up ? a + 1 : d - 1, Y, 2), this.point(side, slice, up ? d - 1 : a + 1, Y + C, 2), .7, iron);
      }
      m.surface(MAT.matte);
    }
    // Splintered masonry, hanging slabs and bent bars around a blast hole.
    brokenEdge(side, slice, width, mask, exterior) {
      const { m, b } = this, C = CELL, gone = (u, y) => { const c = this.cell(side, slice, u, y); return this.built(...c) && !this.solid(...c); };
      let budget = 90;
      for (let y = 0; y < b.ny; y++) for (let u = 0; u < width; u++) {
        if (!exterior(u, y)) continue;
        for (const [du, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          if (!gone(u + du, y + dy) || budget-- < 0) continue;
          const h = hash(u * 17 + y * 31 + side * 7 + slice + du * 3 + dy * 5 + (b.seed || 0) % 97);
          for (let k = 0; k < 3; k++) {
            const j = hash(h * 91 + k * 13), t = (k + j * .8) / 3 * C;
            const U = du ? (du > 0 ? (u + 1) * C : u * C) + du * (.2 + j * 1.6) : u * C + t, Y = dy ? (dy > 0 ? (y + 1) * C : y * C) + dy * (.2 + j * 1.6) : y * C + t;
            const p = this.point(side, slice, U, Y, -1.1 - j), size = 1.4 + j * 2.6;
            m.surface(MAT.matte, 0, 60 + j * 110);
            m.chunk(p[0], p[1], p[2], du ? size * 1.4 : size, dy ? size : size * 1.2, size * .9, j * 6, (j - .5) * 1.5, k % 2 ? this.wall : '#b9b09c');
          }
          if (h > .45) {
            m.surface(MAT.metal, 0, 90);
            const U = du ? (du > 0 ? (u + 1) * C : u * C) : (u + h) * C, Y = dy ? (dy > 0 ? (y + 1) * C : y * C) : (y + h) * C;
            const p = this.point(side, slice, U, Y, -1.5), q = this.point(side, slice, U + du * 3 + (h - .5) * 2, Y + dy * 3 - (dy > 0 ? 0 : 1.4), -.4 + h * 2);
            m.line(p, q, .32, '#6b5546');
          }
        }
      }
      m.surface(MAT.matte);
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
        const Y = (y + (up ? 1 : 0)) * C, roofColor = this.district === 'garden' ? '#b3bd99' : this.style === 'tower' ? '#8e9c9c' : this.style === 'warehouse' ? '#8b8f88' : ['#bdb8a0', '#a9a898', '#b8aa92'][(b.seed || 0) % 3];
        const near = (u, v) => this.scars.some(c => Math.hypot(b.x + (u + .5) * C - c.x, Y - c.y, b.z + (v + .5) * C - c.z) < c.radius + 26);
        this.rectangles(mask, b.nx, b.nz, near, (x, z, w, d, kind) => {
          const X = b.x + x * C, Z = b.z + z * C, W = X + w * C, D = Z + d * C;
          const p = up ? [[X, Y, D], [W, Y, D], [W, Y, Z], [X, Y, Z]] : [[X, Y, Z], [W, Y, Z], [W, Y, D], [X, Y, D]];
          m.surface(kind === 1 ? MAT.roof : MAT.interior, b.seed, 0, this.lit);
          m.quad(...p, roofColor, [0, up ? 1 : -1, 0], { soot: near(x, z) ? p.map(q => this.sootAt(...q)) : null, ao: up ? null : [.6, .6, .6, .6] });
          if (up && kind === 2 && y > 0) for (let k = 0; k < Math.min(5, w * d); k++) {
            const h = hash(x * 13 + z * 29 + y * 7 + k * 3); m.surface(MAT.matte, 0, 70 + h * 120);
            m.chunk(X + (.15 + .7 * h) * w * C, Y + .5, Z + (.15 + .7 * hash(h * 77 + k)) * d * C, 1 + h * 2, .8 + h * 1.2, 1 + h * 1.6, h * 6, h, h > .5 ? this.wall : '#a99f8c');
          }
        });
        if (up) this.parapet(y, mask);
      }
      m.surface(MAT.matte);
    }
    parapet(y, mask) {
      const { m, b, style } = this, C = CELL, Y = (y + 1) * C;
      const low = b.player !== undefined, h = low ? 1.1 : style === 'warehouse' ? 1 : style === 'tower' ? 1.4 : 2.3, color = blend(this.trim, this.wall, .25);
      const roofed = (x, z) => x >= 0 && z >= 0 && x < b.nx && z < b.nz && mask[z * b.nx + x] === 1;
      const open = (x, z) => !this.built(x, y, z) && !this.solid(x, y + 1, z);
      m.surface(MAT.matte);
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
    signs() {
      const { m, b } = this;
      if (this.style === 'warehouse' || !this.lit || this.landmark) return;
      const words = this.district === 'harbor' ? ['BAR', 'FISCH', 'KINO', 'HAFEN', 'HOTEL', 'CLUB'] : this.district === 'oldtown' ? ['BAR', 'CAFE', 'KINO', 'JAZZ', 'HOTEL', 'BUCH'] : ['BAR', 'CAFE', 'KINO', 'JAZZ', 'HOTEL', 'CLUB'];
      const glyphs = { A: '010101111101101', B: '110101110101110', C: '011100100100011', E: '111100110100111', F: '111100110100100', H: '101101111101101', I: '111010010010111', J: '001001001101010', K: '101101110101101', L: '100100100100111', N: '101111111111101', O: '010101101101010', R: '110101110101101', S: '011100010001110', T: '111010010010010', U: '101101101101111', Z: '111001010100111' };
      const colors = ['#f28ba9', '#71dce0', '#f4cf78', '#b69cf1', '#a9e7a4', '#ffad78'];
      const sign = (side, word, color, level) => {
        const slice = side === 0 ? b.nz - 1 : b.nx - 1, count = side === 0 ? b.nx : b.nz, start = Math.floor(count / 2);
        for (let u = start - 2; u <= start + 2; u++) for (let y = level; y < level + 2; y++) if (u < 0 || u >= count || !this.solid(...this.cell(side, slice, u, y))) return;
        const width = word.length * 5 + 5, u0 = count * CELL / 2 - width / 2, y = level * CELL + 2;
        m.surface(MAT.metal); this.slab(side, slice, u0 - 1, u0 + width + 1, y - 1, y + 12, .5, 1.7, '#263d47');
        m.surface(MAT.neon);
        for (let letter = 0; letter < word.length; letter++) for (let row = 0; row < 5; row++) for (let col = 0; col < 3; col++) if (glyphs[word[letter]][row * 3 + col] === '1') {
          const u = u0 + 3 + letter * 5 + col * 1.35, Y = y + 9 - row * 1.7;
          m.quad(...[[u, Y], [u + 1.15, Y], [u + 1.15, Y + 1.35], [u, Y + 1.35]].map(([U, V]) => this.point(side, slice, U, V, 1.8)), color, DIRECTIONS[side]);
        }
        const p = this.point(side, slice, u0 + width / 2, 3.1, 7); if (level < 3) m.lightPool(p[0], 3.08, p[2], 14, 9, color);
        m.surface(MAT.matte);
      };
      const primary = b.seed % words.length;
      if (b.seed % 2 === 0 && b.ny > 3) sign(0, words[primary], colors[primary], Math.min(1 + b.seed % 3, b.ny - 3));
      if (b.seed % 5 === 1 && b.ny > 4) sign(2, words[(primary + 2) % words.length], colors[(primary + 3) % colors.length], Math.min(2 + b.seed % 3, b.ny - 3));
    }
    // Roof furniture stays clear of gorillas, wind markers and gameplay props.
    roof() {
      const { m, b, style } = this, C = CELL, y = b.height, top = b.ny - 1, seed = b.seed || 0;
      if (b.player !== undefined) return;
      if (this.landmark) { this.monument(); return; }
      const blocked = (x, z, w, d) => this.sites.some(s => s.y > 1 && s.x >= x - 3 && s.x <= x + w + 3 && s.z >= z - 3 && s.z <= z + d + 3) || this.props.some(p => p.x + (p.r || 6) > x - 1 && p.x - (p.r || 6) < x + w + 1 && p.z + (p.r || 6) > z - 1 && p.z - (p.r || 6) < z + d + 1);
      const clear = (x, z, w = 1, d = 1) => { for (let k = 0; k < d; k++) for (let i = 0; i < w; i++) if (!this.solid(x + i, top, z + k)) return false; return true; };
      const free = (x, z, w, d) => clear(x, z, w, d) && !blocked(b.x + x * C, b.z + z * C, w * C, d * C);
      m.surface(MAT.matte);
      if ((this.district === 'oldtown' || (style === 'brick' && seed % 3 === 0)) && style !== 'tower' && free(0, 0, b.nx, b.nz)) {
        // Mansard roof in clay tile or slate, with dormers. Low, so that it barely exceeds the solid cells.
        const color = ['#b0614a', '#a8705a', '#6d7f86', '#9c5a48'][seed % 4], H = 7, i = 8;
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
        // Saw-tooth north lights.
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
      let variant = seed % 7 === 5 ? 5 : seed % 5, placed = 0;
      for (const [sx, sz] of spots) {
        if (sx < 0 || sz < 0 || placed >= 2 || !free(sx, sz, 2, 2)) continue;
        this.furniture(variant, b.x + sx * C, y, b.z + sz * C); variant = (variant + 2) % 5; placed++;
      }
      // Small vents and pipes everywhere else.
      for (let i = 0; i < 4; i++) {
        const x = 1 + Math.floor(hash(seed + i) * (b.nx - 2)), z = 1 + Math.floor(hash(seed + i * 7 + 3) * (b.nz - 2));
        if (spots.some(([a, c]) => x >= a && x < a + 2 && z >= c && z < c + 2) || !free(x, z, 1, 1)) continue;
        m.surface(MAT.metal); if (i % 2) m.box(b.x + x * C + 2, y, b.z + z * C + 2, 4, 3, 4, '#8b9994'); else { m.cylinder(b.x + x * C + 4, y, b.z + z * C + 4, .8, .8, 3.4, '#9aa39a', 6); m.cylinder(b.x + x * C + 4, y + 3.4, b.z + z * C + 4, 1.5, .4, 1, '#7d8983', 6); }
      }
      m.surface(MAT.matte);
    }
    // Every district is recognisable by the crown of its landmark. Only stands on an intact top storey.
    monument() {
      const { m, b, trim } = this, y = b.height, x = b.x, z = b.z, W = b.width, D = b.depth, cx = x + W / 2, cz = z + D / 2;
      for (let i = 1; i < b.nx - 1; i++) for (let k = 1; k < b.nz - 1; k++) if (!this.solid(i, b.ny - 1, k)) return;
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
          const h = hash(f * 7 + u * 3 + side), p = this.point(side, slice, u * 8 + 4, f * 8 + 2.6, 2.4); m.blob(p[0], p[1], p[2], 3.4, 2 + h * 2.2, 2.6, h > .5 ? '#7f9c68' : '#68895f', 6, 4);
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
    furniture(variant, x, y, z) {
      const m = this.m;
      if (variant === 0) {
        m.box(x, y, z, 16, 1.4, 16, '#7b8e8d'); m.surface(MAT.glass);
        m.quad([x, y + 1.4, z + 16], [x + 8, y + 7, z + 16], [x + 8, y + 7, z], [x, y + 1.4, z], '#8fbcbd', norm([-.7, 1, 0])); m.quad([x + 8, y + 7, z + 16], [x + 16, y + 1.4, z + 16], [x + 16, y + 1.4, z], [x + 8, y + 7, z], '#a8cfca', norm([.7, 1, 0]));
        m.triangle([x, y + 1.4, z + 16], [x + 16, y + 1.4, z + 16], [x + 8, y + 7, z + 16], '#8fbcbd', [0, 0, 1]); m.triangle([x + 16, y + 1.4, z], [x, y + 1.4, z], [x + 8, y + 7, z], '#8fbcbd', [0, 0, -1]);
        m.surface(MAT.matte); m.line([x + 8, y + 7, z], [x + 8, y + 7, z + 16], .9, '#e2d5b3');
      } else if (variant === 1) {
        for (const dx of [0, 9.5]) { m.box(x + dx, y, z, 6.5, 2.4, 15, '#9b7865'); m.surface(MAT.leaf); for (let i = 0; i < 3; i++) m.blob(x + dx + 3.2, y + 3.4, z + 2.6 + i * 4.9, 3.1, 2.3 + i % 2, 2.8, i % 2 ? '#86a06d' : '#6f9166', 6, 4); m.surface(MAT.matte); }
        for (const dx of [.5, 14.5]) for (const dz of [.5, 14.5]) m.box(x + dx, y, z + dz, .9, 11, .9, '#8c8068');
        for (let k = 0; k < 6; k++) m.box(x - .5, y + 11, z + k * 2.9, 17, .7, .7, '#bba887');
      } else if (variant === 2) {
        for (const dz of [0, 8.5]) { m.box(x, y, z + dz + 5.5, 16, 4.4, .8, '#647b7b'); m.surface(MAT.glass); m.quad([x, y + .8, z + dz], [x, y + 4.8, z + dz + 6.4], [x + 16, y + 4.8, z + dz + 6.4], [x + 16, y + .8, z + dz], '#4d7089', norm([0, 1, -.62])); m.surface(MAT.matte); for (const dx of [0, 5.2, 10.5, 15.7]) m.line([x + dx, y + .95, z + dz], [x + dx, y + 4.95, z + dz + 6.4], .35, '#b7c8c8'); }
      } else if (variant === 3) {
        // Stair head with a door and a service light.
        m.box(x + 2, y, z + 2, 11, 8, 9, blend(this.wall, '#cfc7ae', .4)); m.box(x + 1.4, y + 8, z + 1.4, 12.2, .9, 10.2, '#cfc7ae'); m.box(x + 5, y, z + 11, 3.6, 6, .3, '#6a5a4c'); m.lamp(x + 6, y + 6.6, z + 11, 1.6, .7, .5, '#ffd59b');
      } else if (variant === 4) {
        m.surface(MAT.metal); m.box(x, y, z, 11, 7, 9, '#879a95'); for (let k = 0; k < 5; k++) m.box(x + 11, y + 1 + k * 1.1, z + 1, .4, .6, 7, '#5d7274'); m.cylinder(x + 5.5, y + 7, z + 4.5, 3.4, 3.4, .9, '#6d7f7e', 10); m.box(x + 11, y, z + 11, 5, 4, 5, '#697f7c'); m.box(x + 5, y + 1.4, z + 9, 2, 2, 7, '#a7b0a8'); m.surface(MAT.matte);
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
        const [hx, hz] = at(centre, 1.5); m.surface(MAT.matte, 0, 40); m.blob(hx, 3, hz, along ? spread * .8 : 3 + size, heap, along ? 3 + size : spread * .8, '#9d9282', 9, 6);
        for (let i = 0; i < n; i++) {
          const h = hash(i * 3 + c.x + index), q = hash(i * 7 + c.z), out = q * q * (6 + size * 2.4), k = centre + (h - .5) * 2 * spread * (1 - q * .3), s = 1 + hash(i * 11 + c.y) * 3 * (1 - q * .45);
          const [x, z] = at(k, out), lift = heap * (1 - q) * Math.max(0, 1 - Math.abs(h - .5) * 1.8);
          m.surface(MAT.matte, 0, 25 + q * 60); m.chunk(x, 3 + lift + s * .22, z, s * 1.5, s * .8, s, h * 6.3, (q - .5) * 1.3, i % 3 === 0 ? '#b8ae9a' : i % 3 === 1 ? this.wall : shade(this.wall, .75));
          if (i % 9 === 0) { m.surface(MAT.metal, 0, 60); m.line([x, 3 + lift, z], [x + (h - .5) * 7, 6 + lift + q * 3, z + (q - .5) * 7], .3, '#6b5546'); }
        }
      });
      m.surface(MAT.matte);
    }
  }
  /* ---- Landscape, streets, open plots ---- */
  const noise2 = (x, z) => .5 + .27 * Math.sin(x * .0043 + 1.3) * Math.cos(z * .0051 + .4) + .15 * Math.sin(x * .0112 + z * .0071 + 2) + .08 * Math.sin(x * .023 - z * .019);
  class Landscape {
    constructor(m, game) {
      Object.assign(this, { m, game, layout: streetLayout(game), coast: coastline(game), district: game.district?.id || 'downtown' });
      this.seed = (game.plots[0]?.seed || 0) % 1000;
      const b = this.bounds = this.layout.bounds;
      this.pond = { x: b.left - 190, y: .15, z: b.front - 215, rx: 88, rz: 56 };
      this.north = this.layout.vertical[Math.floor(this.layout.vertical.length / 2)]?.centre ?? -1;
    }
    height(x, z) {
      const { left, right, back, front } = this.bounds, d = Math.hypot(Math.max(0, left - 60 - x, x - right - 60), Math.max(0, back - 60 - z));
      const inland = this.coast(clamp(x, -1700, 1700)) - z;
      if (inland < 0) return Math.max(-14, -2 + inland * .13);
      const beach = -2 + 2 * smoothstep(inland / 38);
      const calm = smoothstep((inland - 70) / 260) * smoothstep((Math.abs(z - front + 9) - 26) / 150) * smoothstep((Math.abs(x - this.north) - 26) / 150);
      const pond = smoothstep((Math.hypot((x - this.pond.x) / this.pond.rx, (z - this.pond.z) / this.pond.rz) - 1.15) / 1.2);
      const hills = smoothstep(d / 420) * (10 + 58 * noise2(x, z)) + smoothstep((d - 620) / 1100) * (30 + 190 * noise2(x * .62 + 400, z * .62));
      return beach + hills * calm * pond;
    }
    normal(x, z) { const e = 14; return norm([this.height(x - e, z) - this.height(x + e, z), 2 * e, this.height(x, z - e) - this.height(x, z + e)]); }
    terrain() {
      const { m, bounds: { left, right, back, front } } = this, xs = [], offsets = [-120, -40, -12, 0, 10, 24, 40, 62, 95, 140, 200, 270, 350, 440, 540, 650, 770, 900, 1050, 1220, 1420, 1660, 1950, 2300, 2800, 3500, 5200];
      for (let x = -5200; x < 5200;) { xs.push(x); x += Math.abs(x) < 1450 ? 50 : Math.abs(x) < 2700 ? 130 : 500; } xs.push(5200);
      const grass = rgb('#849c69'), dry = rgb('#a9a571'), sand = rgb('#dcc596'), wet = rgb('#b59f78'), rock = rgb('#8b9488'), wood = rgb('#6b875f');
      const grid = xs.map(x => offsets.map(o => {
        const z = this.coast(clamp(x, -1700, 1700)) - o, y = this.height(x, z), n = this.normal(x, z), t = noise2(x * 2.3 + 80, z * 2.1);
        let c = blend(grass, dry, smoothstep((t - .5) * 3)); c = blend(c, wood, smoothstep((.45 - t) * 4) * .7); c = blend(c, rock, smoothstep((y - 120) / 160));
        // Fields and meadows form a loose patchwork away from the coast.
        const field = hash(Math.floor((x + 40) / 150) * 13 + Math.floor((z + 20) / 130) * 7);
        if (o > 150 && y < 110) c = blend(c, field > .7 ? '#b9ae74' : field > .5 ? '#a4b181' : field > .35 ? '#879f70' : c, .4);
        c = blend(sand, c, smoothstep((o - 52) / 24)); c = blend(wet, c, smoothstep((o + 6) / 20));
        return { p: [x, y - (x > left && x < right && z > back && z < front + 10 ? 2 : 0), z], n, c };
      }));
      m.surface(MAT.ground);
      for (let i = 0; i < xs.length - 1; i++) for (let j = 0; j < offsets.length - 1; j++) { const q = [grid[i][j], grid[i + 1][j], grid[i + 1][j + 1], grid[i][j + 1]]; m.quad(...q.map(v => v.p), q.map(v => v.c), q.map(v => v.n)); }
      m.surface(MAT.matte);
    }
    ground(x, z) { return this.height(x, z); }
    leafy(x, z, size, tone = 0, y = 3) {
      const m = this.m, h = hash(x * 3.1 + z * 1.7), palette = [['#64845c', '#86a06e'], ['#7a9460', '#9db07a'], ['#b0794a', '#c99a5c'], ['#5b7d64', '#7a9b78']][tone % 4];
      m.surface(MAT.matte); m.cylinder(x, y, z, 1.3 * size, .8 * size, 9 * size, '#715f4c', 5, false); m.surface(MAT.leaf);
      m.blob(x + (h - .5) * 3 * size, y + 14 * size, z + (hash(z) - .5) * 3 * size, 7.4 * size, 6.6 * size, 7.2 * size, palette[0], size > .72 ? 8 : 7, size > .72 ? 5 : 4);
      m.blob(x + 3.4 * size * Math.cos(h * 6), y + 18.4 * size, z + 3.4 * size * Math.sin(h * 6), 5.4 * size, 4.8 * size, 5.2 * size, palette[1], size > .72 ? 7 : 6, 4);
      m.surface(MAT.matte);
    }
    // One crown for woodland, where hundreds stand together.
    wild(x, z, size, tone) {
      const m = this.m, y = this.ground(x, z) - .5, h = hash(x + z * 3);
      m.surface(MAT.leaf);
      if (tone) { m.surface(MAT.matte); m.cylinder(x, y, z, 1.2 * size, .8 * size, 7 * size, '#6b5b4a', 4, false); m.surface(MAT.leaf); m.blob(x, y + 12.5 * size, z, 7.6 * size, 8 * size, 7.6 * size, ['#6d8b60', '#7f9966', '#90a26c'][Math.floor(h * 3)], 7, 5); }
      else for (let k = 0; k < 3; k++) m.cylinder(x, y + (2 + k * 7.5) * size, z, (8.4 - k * 2) * size, k === 2 ? 0 : 2.4 * size, 10 * size, ['#4f7059', '#597b60', '#68896a'][k], 7, false);
      m.surface(MAT.matte);
    }
    woods() {
      const { left, right, back, front } = this.bounds;
      const groves = [[left - 170, back + 70, 130, 150], [left - 290, (back + front) / 2, 190, 210], [left - 300, front - 160, 120, 100], [right + 180, back + 90, 130, 165], [right + 260, (back + front) / 2, 190, 210], [right + 175, front - 160, 110, 90],
        [left + 110, back - 190, 200, 120], [right - 140, back - 190, 220, 130], [left - 200, back - 260, 240, 160], [right + 190, back - 270, 240, 170], [this.north - 260, back - 420, 260, 170], [this.north + 330, back - 480, 280, 190]];
      groves.forEach(([cx, cz, rx, rz], g) => {
        for (let i = 0; i < 35; i++) {
          const s = g * 101 + i + this.seed, a = hash(s + 15) * Math.PI * 2, r = Math.sqrt(hash(s + 507)), x = cx + Math.cos(a) * r * rx, z = cz + Math.sin(a) * r * rz;
          if ((x > left - 25 && x < right + 25 && z > back - 25) || Math.abs(x - this.north) < 24 || z > front - 40 || Math.hypot((x - this.pond.x) / (this.pond.rx + 16), (z - this.pond.z) / (this.pond.rz + 16)) < 1) continue;
          this.wild(x, z, .85 + hash(s + 901) * .8, g % 3 === 0 ? i % 5 === 0 : i % 3 !== 0);
        }
      });
      // Farms and lone houses give the hills a scale.
      const m = this.m;
      for (let i = 0; i < 16; i++) {
        const side = i % 2 ? 1 : -1, x = (side > 0 ? right : left) + side * (150 + hash(i + this.seed) * 480), z = back + 40 + hash(i * 5 + this.seed) * (front - back - 200), y = this.ground(x, z) - 1;
        if (Math.hypot((x - this.pond.x) / 120, (z - this.pond.z) / 90) < 1) continue;
        m.surface(MAT.matte); m.box(x, y, z, 17, 9, 12, ['#e0d2b0', '#cfa98a', '#d9c9a4'][i % 3]); m.surface(MAT.tile); m.frustum(x - 1.5, y + 9, z - 1.5, 20, 7.5, 15, .4, i % 3 ? '#a8604c' : '#7a6a60', 7.3); m.surface(MAT.matte); m.lamp(x + 4, y + 3, z + 12, 2.4, 3, .2, '#ffd08a'); m.box(x + 11, y, z + 12, 2.6, 6, .2, '#6b5545');
      }
    }
    streets() {
      const { m, bounds: { left, right, back, front, shore }, layout: { vertical, horizontal, columns, rows } } = this;
      const paint = '#e6dec5', yellow = '#dcc27e', y = 1.06;
      m.surface(MAT.ground); m.box(left - 5, -2.5, back - 5, right - left + 10, 3.2, front - back + 5, '#9da287', 31, 1);
      m.surface(MAT.asphalt); m.quad([left, 1, front], [right, 1, front], [right, 1, back], [left, 1, back], '#6d7672', [0, 1, 0]);
      for (const [x0, x1] of [[-1800, left], [right, 1800]]) { m.quad([x0, .9, front], [x1, .9, front], [x1, .9, front - 18], [x0, .9, front - 18], '#747c76', [0, 1, 0]); m.surface(MAT.matte); for (const z of [front - 19.2, front]) m.box(x0, .2, z, x1 - x0, .9, 1.2, '#c9c0a6', 31, 1); m.surface(MAT.asphalt); }
      for (let i = 0; i < 26; i++) { const z = back - i * 70, a = this.ground(this.north, z) + 1, b = this.ground(this.north, z - 70) + 1; m.quad([this.north - 10, a, z], [this.north + 10, a, z], [this.north + 10, b, z - 70], [this.north - 10, b, z - 70], '#747c76', [0, 1, 0]); }
      m.surface(MAT.matte);
      const flat = (x, z, w, d, color) => m.quad([x, y, z + d], [x + w, y, z + d], [x + w, y, z], [x, y, z], color, [0, 1, 0]);
      for (let x = -1780; x < 1780; x += 24) if (x < left || x > right) flat(x, front - 9.4, 11, .8, paint);
      const crossing = [...horizontal, { from: back, to: rows[0] - 3, centre: back + 16, width: 33 }, { from: rows.at(-1) + 75, to: front, centre: front - 16, width: 33 }];
      const across = [...vertical, { from: left, to: columns[0] - 3, centre: left + 16, width: 33 }, { from: columns.at(-1) + 75, to: right, centre: right - 16, width: 33 }];
      // Markings stop at every junction; zebra crossings sit just outside it.
      const spans = (list, lo, hi) => { const cuts = [...list].sort((a, b) => a.from - b.from), out = []; let at = lo; for (const c of cuts) { if (c.from - at > 24) out.push([at, c.from]); at = c.to; } if (hi - at > 24) out.push([at, hi]); return out; };
      for (const v of across) for (const [a, b] of spans(crossing, back, front)) {
        for (let z = a + 11; z < b - 14; z += 12) flat(v.centre - .4, z, .8, 6, v.avenue ? yellow : paint);
        if (v.avenue) for (const s of [-1, 1]) for (let z = a + 11; z < b - 14; z += 14) flat(v.centre + s * v.width * .36 - .3, z, .6, 5, paint);
        for (const z of [a + 3, b - 8]) for (let x = v.from + 1.2; x < v.to - 1; x += 2.6) flat(x, z, 1.3, 5, paint);
      }
      for (const h of crossing) for (const [a, b] of spans(across, left, right)) {
        for (let x = a + 11; x < b - 14; x += 12) flat(x, h.centre - .4, 6, .8, h.avenue ? yellow : paint);
        for (const x of [a + 3, b - 8]) for (let z = h.from + 1.2; z < h.to - 1; z += 2.6) flat(x, z, 5, 1.3, paint);
      }
      // Avenues are lined with trees and parked cars.
      for (const v of vertical.filter(v => v.avenue)) for (const [a, b] of spans(horizontal, rows[0], rows.at(-1) + 72)) {
        for (let z = a + 16, i = 0; z < b - 14; z += 17, i++) for (const s of [-1, 1]) if ((i + s) % 3) this.parked(v.centre + s * (v.width / 2 - 3.4), z, 0, Math.round(z + s * 7 + this.seed));
      }
      for (const h of horizontal.filter(v => v.avenue)) for (const [a, b] of spans(vertical, columns[0], columns.at(-1) + 72)) for (let x = a + 16, i = 0; x < b - 14; x += 17, i++) for (const s of [-1, 1]) if ((i + s) % 3) this.parked(x, h.centre + s * (h.width / 2 - 3.4), Math.PI / 2, Math.round(x + s * 7 + this.seed));
      for (let z = back + 60, i = 0; z < front - 60; z += 21, i++) for (const x of [left + 3.6, right - 3.6]) if (hash(z + x) > .45) this.parked(x, z, 0, i + 3);
      const lamp = (x, z, ground, dx = 0) => { m.surface(MAT.metal); m.cylinder(x, ground, z, .7, .4, 20, '#4b5f5d', 5, false); m.line([x, ground + 20, z], [x + dx * 5, ground + 22, z], .6, '#4b5f5d'); m.lamp(x + dx * 5 - 1.6, ground + 21.4, z - .8, 3.2, .8, 1.6, '#ffe1a2'); m.surface(MAT.matte); this.pools.push([x + dx * 5, ground < 3 ? 1.12 : ground + .05, z, 21, 25]); };
      columns.forEach((x, i) => rows.forEach((z, j) => { if ((i + j) % 2 === 0) lamp(x + 74, z + 36, 3, 1); if ((i + j) % 2) lamp(x + 36, z - 2.4, 3, 0); }));
      for (let x = left + 26; x < right; x += 62) lamp(x, front + 21, 4);
      for (let i = 0; i < 5; i++) for (const s of [-1, 1]) lamp(s < 0 ? left - 90 - i * 130 : right + 90 + i * 130, front + 4, .6);
    }
    parked(x, z, heading, tone) { this.cars ??= [0, 1, 2, 3, 4].map(i => vehicleModel(['car', 'car', 'van', 'car', 'taxi'][i], i, true)); this.m.appendMoved(this.cars[Math.abs(tone) % 5], x, 1, z, heading + (tone % 2 ? Math.PI : 0)); }
    promenade() {
      const { m, bounds: { left, right, front, shore } } = this;
      m.surface(MAT.paving); m.box(left, -1, front, right - left, 5, shore - front, '#cdbd99'); m.surface(MAT.matte);
      m.box(left, 4, shore - 2.4, right - left, 1.6, 2.4, '#e0d2b0'); m.box(left, 4, front, right - left, .3, 1.4, '#e5d9b8');
      m.surface(MAT.metal); for (let x = left; x <= right; x += 9) m.box(x, 5.6, shore - 1.5, .5, 2.6, .5, '#5c7274'); m.box(left, 8.1, shore - 1.5, right - left, .35, .5, '#5c7274'); m.surface(MAT.matte);
      for (let x = left + 18, i = 0; x < right - 20; x += 53, i++) {
        if (i % 2) this.palm(x, front + 18.5, .9 + hash(x) * .3, 4); else this.leafy(x, front + 18, .62, i, 4);
        m.box(x - 3.5, 4, front + 14.8, 7, 1.2, 7, '#b9a883'); m.box(x + 13, 4, front + 8, 10, 2, 3, '#8a7257'); m.box(x + 13, 6, front + 7.4, 10, 3, .8, '#8a7257');
      }
      // Beach life: parasols, towels, a lifeguard tower and driftwood.
      for (let i = 0; i < 26; i++) {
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
      for (let k = 0; k < 4; k++) m.cylinder(x + k * k * .35, y + k * 5.2 * size, z, 1.15 - k * .13, 1.02 - k * .13, 5.4 * size, k % 2 ? '#8c7559' : '#7f6a50', 5, false);
      const X = x + 5.4, Y = y + 20.6 * size; m.surface(MAT.leaf);
      for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4 + x, c = Math.cos(a), s = Math.sin(a), l = 10 * size; const p = (d, w, h) => [X + c * d - s * w, Y + h, z + s * d + c * w];
        m.quad(p(0, -.5, 0), p(l * .5, -1.9, 2.3), p(l * .5, 1.9, 2.3), p(0, .5, 0), i % 2 ? '#7d9b62' : '#6b8c5c', [0, 1, 0]); m.quad(p(l * .5, -1.9, 2.3), p(l, -.4, -3.4), p(l, .4, -3.4), p(l * .5, 1.9, 2.3), i % 2 ? '#86a368' : '#739463', norm([c * .5, .8, s * .5])); }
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
      const m = this.m, kerb = '#d6ccb2';
      for (const p of this.game.plots) {
        const { x, z } = p;
        m.surface(MAT.paving); m.box(x - 3, 1, z - 3, 78, 2, 78, this.district === 'oldtown' ? '#b9a98c' : '#bdb59f'); m.surface(MAT.matte);
        for (const [a, b, w, d] of [[-3.2, -3.2, 78.4, .8], [-3.2, 74.4, 78.4, .8], [-3.2, -3.2, .8, 78.4], [74.4, -3.2, .8, 78.4]]) m.box(x + a, 1, z + b, w, 2.12, d, kerb, 31, .8);
        if (p.kind === 'park') this.park(p); else if (p.kind === 'plaza') this.plaza(p); else if (p.kind === 'yard') this.yard(p);
        else this.forecourt(p);
      }
    }
    // Whatever the footprint leaves free, also inside an L-shaped court, is planted rather than paved.
    forecourt(p) {
      const m = this.m, b = this.game.buildings.find(q => q.x >= p.x - 1 && q.x < p.x + 72 && q.z >= p.z - 1 && q.z < p.z + 72), green = this.district === 'garden' ? .9 : this.district === 'industrial' ? .22 : this.district === 'downtown' ? .34 : .5;
      if (!b) return; const tree = p.seed % 4; let trees = 0;
      const free = (x, z, r) => { for (const [dx, dz] of [[-r, -r], [r, -r], [-r, r], [r, r]]) if (occupied(b, Math.floor((x + dx - b.x) / CELL), 0, Math.floor((z + dz - b.z) / CELL))) return false; return true; };
      for (let i = 0; i < 25; i++) {
        const x = p.x + 7 + i % 5 * 14.5, z = p.z + 7 + Math.floor(i / 5) * 14.5, h = hash(p.seed + i * 7); if (h > green || !free(x, z, 5.5)) continue;
        // The entrance side keeps its path clear.
        if (z > b.z + b.depth && Math.abs(x - b.x - b.width / 2) < 9) continue;
        m.surface(MAT.ground); m.box(x - 5.2, 3, z - 5.2, 10.4, .7, 10.4, h > green * .5 ? '#8ca06e' : '#9aa878', 31, .8);
        if (trees < 3 && hash(i + p.seed * 3) > .45) { trees++; this.leafy(x, z, .5 + h * .3, tree, 3.4); } else { m.surface(MAT.leaf); m.blob(x - 1.6, 4.4, z + 1, 2.9, 2.2, 2.7, '#7b965f', 6, 3); if (i % 2) m.blob(x + 2.2, 4.1, z - 1.4, 2.2, 1.7, 2.3, h > green * .5 ? '#c98d84' : '#8da36a', 6, 3); }
      }
      m.surface(MAT.matte);
    }
    park(p) {
      const m = this.m, { x, z, seed } = p, tone = this.district === 'garden' ? seed % 2 : seed % 5 === 0 ? 2 : seed % 4;
      m.surface(MAT.ground); m.box(x, 3, z, 72, .8, 72, seed % 2 ? '#8ea470' : '#9aab78', 31, .9); const y = 3.86;
      const path = (points, w) => { m.surface(MAT.ground); for (let i = 0; i < points.length - 1; i++) { const [a, b] = [points[i], points[i + 1]], d = norm([b[0] - a[0], 0, b[1] - a[1]]), s = [-d[2] * w / 2, d[0] * w / 2]; m.quad([a[0] + s[0], y, a[1] + s[1]], [b[0] + s[0], y, b[1] + s[1]], [b[0] - s[0], y, b[1] - s[1]], [a[0] - s[0], y, a[1] - s[1]], '#d9c9a2', [0, 1, 0]); } };
      const curve = f => Array.from({ length: 13 }, (_, i) => f(i / 12));
      path(curve(t => [x + t * 72, z + 36 + Math.sin(t * 6.28 + seed) * 13]), 6); path(curve(t => [x + 36 + Math.sin(t * 5 + seed) * 12, z + t * 72]), 5);
      const spots = [[11, 11], [60, 13], [12, 60], [60, 59], [34, 9], [10, 34], [62, 35], [36, 63]].slice(0, 5 + seed % 4);
      spots.forEach(([dx, dz], i) => this.leafy(x + dx + (hash(seed + i) - .5) * 7, z + dz + (hash(seed + i * 3) - .5) * 7, .72 + hash(seed + i * 7) * .5, i % 3 ? tone : tone + 1, 3.6));
      m.surface(MAT.leaf); for (let i = 0; i < 6; i++) { const a = hash(seed + i * 19) * 6.28, r = 17 + hash(seed + i * 23) * 9; m.blob(x + 36 + Math.cos(a) * r, 4.6, z + 36 + Math.sin(a) * r, 3.2, 2.4, 3, i % 2 ? '#c98d84' : '#7b965f', 6, 4); } m.surface(MAT.matte);
      if (seed % 3 === 0) { // Bandstand
        const cx = x + 36, cz = z + 36; m.cylinder(cx, 3.8, cz, 10, 10, 1.6, '#d8ccae', 8); for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4; m.box(cx + Math.cos(a) * 8.6 - .4, 5.4, cz + Math.sin(a) * 8.6 - .4, .8, 8, .8, '#efe5cb'); } m.surface(MAT.tile); m.cylinder(cx, 13.4, cz, 11, .4, 5.4, '#9c5f4b', 8); m.surface(MAT.matte);
      } else if (seed % 3 === 1) { // Playground
        m.surface(MAT.ground); m.cylinder(x + 36, 3.7, z + 36, 12, 12, .35, '#e0cb99', 12); m.surface(MAT.metal); m.line([x + 30, 4, z + 32], [x + 30, 13, z + 36], .7, '#c26a48'); m.line([x + 30, 4, z + 40], [x + 30, 13, z + 36], .7, '#c26a48'); m.line([x + 43, 4, z + 32], [x + 43, 13, z + 36], .7, '#c26a48'); m.line([x + 43, 4, z + 40], [x + 43, 13, z + 36], .7, '#c26a48'); m.line([x + 30, 13, z + 36], [x + 43, 13, z + 36], .7, '#d2a552'); for (const dx of [34, 39]) { m.line([x + dx, 13, z + 36], [x + dx, 6, z + 36], .25, '#6b7674'); m.box(x + dx - 1.2, 5.6, z + 35.4, 2.4, .4, 1.4, '#5a8a90'); } m.surface(MAT.matte);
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
      this.pools = []; this.ponds = [this.pond]; this.fountains = []; this.pierX = this.bounds.right - 118;
      this.terrain(); this.woods(); this.streets(); this.plots(); this.promenade(); this.lakeside();
      for (const pool of this.pools) this.m.lightPool(...pool);
      this.m.surface(MAT.matte); return this;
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
    const wheels = (xs, zs, r = 1.5) => { m.surface(MAT.matte); for (const x of xs) for (const z of zs) m.box(x - .5, 0, z - r, 1, r * 2, r * 2, dark); };
    const lights = (w, y, front, back) => { if (parked) return; for (const x of [-w, w - 1.1]) { m.lamp(x, y, front, 1.1, .9, .25, '#fff0bd'); m.lamp(x, y, back - .25, 1.1, .9, .25, '#ed6048'); } m.lightPool(0, .2, front + 12, 6.5, 15); };
    if (kind === 'car' || kind === 'taxi') {
      const color = kind === 'taxi' ? '#e0b44f' : ['#bd6f58', '#6d95a0', '#d9d0b6', '#7f9a72', '#8a6f8a'][tone % 5];
      m.surface(MAT.metal); m.box(-3, 1.1, -6.2, 6, 2.5, 12.4, color); m.box(-3.15, 1, -6.4, 6.3, .8, 12.8, dark); m.surface(MAT.glass); m.frustum(-2.8, 3.6, -4.2, 5.6, 2.2, 7.6, .7, glass, 1.7); m.surface(MAT.metal); m.box(-2.05, 5.7, -2.4, 4.1, .35, 4, color);
      wheels([-2.7, 2.7], [-3.8, 3.8]); lights(2.7, 2.2, 6.2, -6.2); if (kind === 'taxi') m.lamp(-1, 6, -.8, 2, 1, 1.5, '#fbe7b4');
    } else if (kind === 'van') {
      m.surface(MAT.metal); m.box(-3.1, 1.2, -7, 6.2, 6.2, 10, ['#d8cdb2', '#7f9ea1', '#c88b5b'][tone % 3]); m.box(-3.1, 1.2, 3, 6.2, 3.2, 4, ['#d8cdb2', '#7f9ea1', '#c88b5b'][tone % 3]); m.surface(MAT.glass); m.frustum(-2.9, 4.4, 2.6, 5.8, 2.7, 3.8, .3, glass, 1.4); wheels([-2.8, 2.8], [-4.2, 4.4]); lights(2.8, 2.4, 7, -7);
    } else if (kind === 'bus') {
      m.surface(MAT.metal); m.box(-3.3, 1.2, -11.5, 6.6, 3.6, 23, '#b9674e'); m.surface(MAT.glass); m.box(-3.2, 4.8, -11.3, 6.4, 2.9, 22.6, glass); m.surface(MAT.metal); for (let k = -11.4; k <= 11; k += 3.7) m.box(-3.35, 4.8, k, 6.7, 2.9, .5, '#e9dfc4', 12, 1); m.box(-3.3, 7.7, -11.5, 6.6, .9, 23, '#e9dfc4'); m.box(-2, 8.6, -6, 4, .7, 9, '#cfc6ae'); wheels([-3, 3], [-7, 7.2], 1.7); lights(3, 2.3, 11.5, -11.5); m.lamp(-2.2, 7.9, 11.5, 4.4, .6, .2, '#ffd37d');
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
    } else if (kind === 'airship') {
      // Nose points along +z; the envelope is as large as its hit sphere allows.
      const colors = ['#e6d9b7', '#c9674c'];
      const at = (i, j) => { const u = i * Math.PI / 8, v = j * Math.PI / 12, s = Math.sin(v) ** .85; return [Math.cos(u) * s * 12.4, Math.sin(u) * s * 12.4, Math.cos(v) * 33 - 2]; }, n = (i, j) => { const u = i * Math.PI / 8, v = j * Math.PI / 12; return norm([Math.cos(u) * Math.sin(v), Math.sin(u) * Math.sin(v), Math.cos(v) * .42]); };
      for (let j = 0; j < 12; j++) for (let i = 0; i < 16; i++) m.quad(at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j + 1), j === 3 || j === 8 ? colors[1] : i % 2 ? colors[0] : '#dccda8', [n(i, j), n(i + 1, j), n(i + 1, j + 1), n(i, j + 1)]);
      for (const [x, y] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) for (const z of [-24]) m.quad([x * 4, y * 4, z + 6], [x * 14, y * 14, z - 3], [x * 14, y * 14, z - 11], [x * 4, y * 4, z - 10], colors[1], x ? [0, 1, 0] : [1, 0, 0]);
      m.box(-2.6, -17, -7, 5.2, 4.6, 15, '#8a6f55'); m.lamp(-2.75, -15.4, -5, 5.5, 1.7, 11, '#ffdc9b'); for (const x of [-7, 5.6]) { m.surface(MAT.metal); m.box(x, -14, -10, 1.4, 1.4, 6, '#55666a'); } m.surface(MAT.neon); for (const s of [-1, 1]) for (let k = 0; k < 6; k++) { const a = .3 + k * .5, z = 5 - Math.cos(a) * 7, y = -1.2 - Math.sin(a) * 4 + 3; m.box(s > 0 ? 12.2 : -12.8, y, z, .6, 1.9, 2, '#ffd95f', 63, 1); }
    }
    return m;
  }
  function gorillaShape(destination, g, player, time, celebrate, reduced, throwAge) { destination.surface(MAT.actor); window.GorillaModel3D.append(destination, g, player, time, celebrate, reduced, throwAge); destination.surface(MAT.matte); }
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
  const css = c => `rgb(${c.map(v => Math.round(clamp(v, 0, 1) * 255)).join(',')})`;
  const angleDelta = (a, b) => Math.atan2(Math.sin(b - a), Math.cos(b - a));
  class City3D {
    constructor(canvas, hud) {
      this.canvas = canvas; this.hud = hud; this.ctx = hud.getContext('2d');
      const gl = this.gl = canvas.getContext('webgl', { antialias: true, alpha: false, powerPreference: 'high-performance' });
      if (!gl) throw new Error('WebGL ist in diesem Browser nicht verfügbar. Bitte aktiviere Hardwarebeschleunigung oder wähle 2D.');
      this.highPrecision = gl.getShaderPrecisionFormat(gl.FRAGMENT_SHADER, gl.HIGH_FLOAT).precision > 0;
      gl.getExtension('OES_standard_derivatives');
      this.city = this.compile(cityVertex, cityFragment(window.GorillaSky3D.skyFunction), ['aPosition', 'aNormal', 'aColor', 'aUV', 'aExtra']);
      this.lightingUniforms = this.city.uniforms;
      this.initShadows();
      this.sky = new window.GorillaSky3D.Sky(gl, (...a) => this.compile(...a));
      this.effects = new window.GorillaEffects3D.Effects(gl, (...a) => this.compile(...a));
      this.initHeights();
      this.buffers = Object.fromEntries(['ground', 'buildings', 'props', 'cranes', 'dynamic', 'actors', 'ambient', 'before'].map(n => [n, { id: gl.createBuffer(), count: 0 }]));
      this.dynamicMesh = new Mesh(4096); this.actorMesh = new Mesh(32768); this.scratch = new Mesh(8192);
      gl.enable(gl.DEPTH_TEST); gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      this.camera = new CameraRig(); this.clock = 0; this.cachedGame = null; this.revision = -1; this.lost = false; this.resolution = 1;
      this.replayPanel = document.createElement('section');
      this.replayPanel.className = 'replay-panel'; this.replayPanel.hidden = true;
      this.replayPanel.setAttribute('aria-label', 'Einschlag-Replay in Zeitlupe');
      this.replayPanel.innerHTML = '<div class="replay-heading"><span>↶ EINSCHLAG · REPLAY</span><button type="button" aria-label="Replay schließen" title="Replay überspringen">×</button></div><div class="replay-progress"><span></span></div>';
      canvas.parentElement.append(this.replayPanel);
      this.replayPanel.querySelector('button').addEventListener('click', () => this.closeReplay());
      canvas.addEventListener('webglcontextlost', event => { event.preventDefault(); this.lost = true; const status = document.getElementById('view-status'); if (status) status.textContent = '3D-Grafik unterbrochen. Bitte neu laden oder über Neues Match zu 2D wechseln.'; });
      this.bindCameraControls();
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
      const canvas = this.canvas;
      canvas.addEventListener('contextmenu', e => e.preventDefault());
      canvas.addEventListener('pointerdown', e => {
        if (![0, 2].includes(e.button)) return;
        e.preventDefault(); canvas.focus({ preventScroll: true });
        this.drag = { x: e.clientX, y: e.clientY, id: e.pointerId, pan: e.button === 2 || e.shiftKey };
        canvas.setPointerCapture(e.pointerId);
      });
      canvas.addEventListener('pointermove', e => {
        if (!this.drag || this.drag.id !== e.pointerId) return;
        const dx = e.clientX - this.drag.x, dy = e.clientY - this.drag.y;
        if (this.drag.pan) {
          const scale = 2 * this.camera.pose.distance * Math.tan(Math.PI / 8) * Math.max(1, 1.45 / (canvas.clientWidth / canvas.clientHeight)) / Math.max(1, canvas.clientHeight);
          this.camera.pan(-dx * scale, dy * scale / Math.max(.3, Math.sin(this.camera.pose.pitch)));
        } else this.camera.orbit(-dx * .006, dy * .004);
        this.drag.x = e.clientX; this.drag.y = e.clientY;
      });
      const end = () => { this.drag = null; }; canvas.addEventListener('pointerup', end); canvas.addEventListener('pointercancel', end); canvas.addEventListener('lostpointercapture', end);
      canvas.addEventListener('wheel', e => { if (e.ctrlKey || e.metaKey) return; e.preventDefault(); this.zoom(e.deltaY > 0 ? 1.08 : 1 / 1.08); }, { passive: false });
      canvas.addEventListener('keydown', e => {
        if (e.key === 'a' || e.key === 'd') { this.camera.orbit(e.key === 'a' ? .1 : -.1, 0); e.preventDefault(); }
        if (e.key === '+' || e.key === '-') { this.zoom(e.key === '+' ? .9 : 1.1); e.preventDefault(); }
        const panKeys = { j: [-30, 0], l: [30, 0], i: [0, 30], k: [0, -30] };
        if (panKeys[e.key.toLowerCase()]) { this.camera.pan(...panKeys[e.key.toLowerCase()]); e.preventDefault(); }
        if (e.key === 'Home') { this.resetCamera(); e.preventDefault(); }
      });
    }
    resetCamera() { this.camera.overview(); }
    zoom(factor) { this.camera.zoom(factor); }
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
      [[3, gl.FLOAT, false, 0], [3, gl.BYTE, true, 12], [4, gl.UNSIGNED_BYTE, true, 16], [2, gl.SHORT, false, 20], [4, gl.UNSIGNED_BYTE, false, 24]].forEach(([n, type, norm, at], i) => { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, n, type, norm, STRIDE, at); });
    }
    drawRange(first, count) { if (count > 0) { this.drawCalls++; this.gl.drawArrays(this.gl.TRIANGLES, first, count); } }
    drawMesh(buffer) { if (buffer.count) { this.bindMesh(buffer); this.drawRange(0, buffer.count); } }
    // All houses are one draw call; a replay may leave out those it shows in their earlier state.
    drawBuildings(skip = null) {
      this.bindMesh(this.buffers.buildings);
      if (!skip?.size) { this.drawRange(0, this.buildingEnd); return; }
      let at = 0;
      for (const slot of [...skip].map(i => this.slots[i]).sort((a, b) => a.start - b.start)) { this.drawRange(at, slot.start - at); at = slot.start + slot.capacity; }
      this.drawRange(at, this.buildingEnd - at);
    }
    buildingKey(game, b, index) {
      const near = game.craters.reduce((n, c) => n + (c.x > b.x - c.radius - 18 && c.x < b.x + b.width + c.radius + 18 && c.z > b.z - c.radius - 18 && c.z < b.z + b.depth + c.radius + 18 ? 1 : 0), 0);
      const props = (game.props || []).reduce((n, p) => n + (p.building === index && p.alive ? p.id + ',' : ''), '');
      return `${b.removed.size}|${near}|${props}|${this.windSites.filter(s => s.building === b).map(s => `${s.x},${s.y},${s.z}`).join()}`;
    }
    modelBuilding(game, b) { return new BuildingModel(this.scratch.clear(), b, game, this.windSites).build(); }
    layoutSlots() {
      const gl = this.gl; let at = 0;
      for (const s of this.slots) { s.start = at; s.capacity = Math.ceil(s.count * .355 + 60) * 3; at += s.capacity; }
      this.buildingEnd = at; this.buildingLimit = at + 90000; gl.bindBuffer(gl.ARRAY_BUFFER, this.buffers.buildings.id); gl.bufferData(gl.ARRAY_BUFFER, this.buildingLimit * STRIDE, gl.DYNAMIC_DRAW);
      for (const s of this.slots) gl.bufferSubData(gl.ARRAY_BUFFER, s.start * STRIDE, s.bytes);
    }
    syncBuildings(game, fresh) {
      const gl = this.gl, buffer = this.buffers.buildings; this.windSites = windsockSites(game);
      if (fresh || this.slots?.length !== game.buildings.length) {
        this.slots = game.buildings.map((b, i) => { const bytes = this.modelBuilding(game, b).bytes.slice(); return { bytes, count: bytes.length / STRIDE, key: this.buildingKey(game, b, i) }; });
        this.layoutSlots(); return new Map();
      }
      const before = new Map(); gl.bindBuffer(gl.ARRAY_BUFFER, buffer.id);
      const wipe = (first, count) => { if (count > 0) gl.bufferSubData(gl.ARRAY_BUFFER, first * STRIDE, new Uint8Array(count * STRIDE)); };
      for (let i = 0; i < game.buildings.length; i++) {
        const slot = this.slots[i], key = this.buildingKey(game, game.buildings[i], i); if (slot.key === key) continue;
        const bytes = this.modelBuilding(game, game.buildings[i]).bytes.slice(), count = bytes.length / STRIDE; before.set(i, slot.bytes);
        if (count > slot.capacity) {
          const capacity = Math.ceil(count * .43 + 500) * 3;
          // Out of room: close the gaps left behind, without modelling any house again.
          if (this.buildingEnd + capacity > this.buildingLimit) { Object.assign(slot, { bytes, count, key }); this.layoutSlots(); continue; }
          wipe(slot.start, slot.count); Object.assign(slot, { start: this.buildingEnd, capacity, count: 0 }); this.buildingEnd += capacity;
        }
        gl.bufferSubData(gl.ARRAY_BUFFER, slot.start * STRIDE, bytes); wipe(slot.start + count, slot.count - count);
        Object.assign(slot, { bytes, count, key });
      }
      return before;
    }
    buildGround(game) {
      const m = new Mesh(120000); this.land = new Landscape(m, game).build(); this.upload(this.buffers.ground, m, this.gl.STATIC_DRAW);
      this.sky.buildSea(this.land.coast, this.land.ponds); this.staticVertices = m.count;
    }
    syncProps(game, fresh = false) {
      const props = game.props || [], m = this.scratch.clear(), key = props.map(p => p.alive ? `${p.id}@${p.type === 'airship' ? 0 : p.x},${p.y},${p.angle}` : '').join();
      if (!fresh && key === this.propsKey) return; this.propsKey = key;
      for (const p of props) if (p.alive) propModel(m, p); else if (p.type === 'crane') this.wreck(m, p);
      this.upload(this.buffers.props, m, this.gl.STATIC_DRAW);
      m.clear(); for (const p of props) if (p.alive && p.type === 'crane') craneModel(m, p, p.angle);
      this.upload(this.buffers.cranes, m, this.gl.STATIC_DRAW);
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
      for (const name of ['ground', 'buildings', 'props', 'cranes']) { const q = this.buffers[name], count = name === 'buildings' ? this.buildingEnd : q.count; if (!count) continue; gl.bindBuffer(gl.ARRAY_BUFFER, q.id); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, STRIDE, 0); this.drawRange(0, count); }
      this.shadowUpdates = (this.shadowUpdates || 0) + 1; gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.enable(gl.BLEND); gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    }

    /* ---- Light ---- */
    applyLighting(game) {
      const gl = this.gl, u = this.lightingUniforms, b = cityBounds(game), l = this.light; gl.useProgram(this.city.program);
      this.center = [(b.left + b.right) / 2, 0, (b.back + b.front) / 2]; this.haze = [850 * l.weather.haze, 2700 * l.weather.haze, 1, l.weather.mist];
      this.setActorLights(game.gorillas, l); gl.uniformMatrix4fv(u.uLightMatrix, false, this.lightMatrix);
      for (const [name, value] of [['uSun', l.direction], ['uAmbient', l.ambient], ['uDirect', l.direct], ['uFog', l.fog], ['uSky', l.sky], ['uGlow', this.palette.glow], ['uCenter', this.center]]) gl.uniform3fv(u[name], value);
      gl.uniform4fv(u.uHaze, this.haze); gl.uniform4fv(u.uHeightMap, this.heightFrame); gl.uniform4f(u.uTintOnly, 0, 0, 0, 0); gl.uniform1f(u.uOutline, 0);
      gl.uniform1f(u.uArtificial, l.artificial); gl.uniform1f(u.uWet, l.weather.wet); gl.uniform1f(u.uCloudShade, l.weather.grey > .3 ? .25 : .8);
      // Keep the actor readable at night without washing out the bright dusk transition.
      const dusk = clamp((l.windowRate - .25) / .75, 0, 1); gl.uniform1f(u.uActorGlow, .06 + l.artificial * (.18 + .20 * (1 - dusk)));
      gl.uniform1f(u.uTime, this.windowTime || 0); gl.uniform1f(u.uWindowRate, l.windowRate); gl.uniform1f(u.uSeed, l.seed);
      gl.uniform2f(u.uBreeze, game.wind * .13 + .3, game.windZ * .13);
      gl.uniform1f(u.uShadowEnabled, this.shadowsAvailable ? 1 : 0); gl.uniform1f(u.uShadowSize, this.shadowSize || 1); this.bindTextures();
    }
    bindTextures() {
      const gl = this.gl, u = this.lightingUniforms;
      gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, this.heightTexture); gl.uniform1i(u.uHeights, 2); gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.sky.noise); gl.uniform1i(u.uNoise, 1);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.shadowTexture); gl.uniform1i(u.uShadowMap, 0);
    }
    setActorLights(gorillas, light = this.light) {
      const dusk = clamp(((light?.windowRate ?? 0) - .25) / .75, 0, 1), strength = .95 + .4 * (1 - dusk);
      gorillas.forEach((g, i) => this.gl.uniform4f(this.lightingUniforms[`uActorLight${i}`], g.x, g.y + 18, g.z, g.alive ? strength : 0));
    }
    setExplosionLight(hit, reduced) {
      const flash = explosionLight(hit, reduced), strength = flash.strength * (.55 + .45 * (this.light?.artificial || 0));
      this.flash = [hit?.x || 0, hit?.y || 0, hit?.z || 0, strength]; this.flashRadius = flash.radius;
      this.gl.uniform4f(this.lightingUniforms.uFlash, ...this.flash); this.gl.uniform1f(this.lightingUniforms.uFlashRadius, flash.radius);
    }
    setBananaLight(shot) { if (this.lightingUniforms) this.gl.uniform4f(this.lightingUniforms.uBananaLight, shot?.x || 0, shot?.y || 0, shot?.z || 0, shot ? (shot.charged ? .85 : .55) : 0); }

    /* ---- Life ---- */
    drawAmbient(game, reduced) {
      if (this.ambientGame !== game || this.ambientRound !== game.round) {
        this.ambientGame = game; this.ambientRound = game.round; this.life = new AmbientLife(game); this.ambientModels ??= new Map(); this.ambientTime = null; this.ambientMesh ??= new Mesh(16384);
      }
      const actors = this.life.update(this.clock, reduced);
      if (this.ambientTime !== this.life.time) {
        this.ambientTime = this.life.time; const m = this.ambientMesh.clear();
        for (const a of actors) {
          if (a.kind === 'bird') { this.bird(m, a); continue; }
          const key = a.kind === 'walker' ? `walker${a.tone}` : a.kind === 'car' || a.kind === 'van' ? a.kind + Math.floor(a.phase * 7) % 5 : a.kind;
          if (!this.ambientModels.has(key)) this.ambientModels.set(key, vehicleModel(a.kind, Number(key.slice(a.kind.length)) || 0));
          const bob = ['boat', 'sailboat', 'ferry'].includes(a.kind) ? Math.sin(this.life.time * .9 + a.phase) * .5 : a.kind === 'walker' ? Math.abs(Math.sin(this.life.time * (4 + a.panic * 9) + a.phase * 9)) * (.18 + a.panic * .5) : 0;
          m.appendMoved(this.ambientModels.get(key), a.pose[0], a.pose[1] + bob, a.pose[2], a.heading, a.kind === 'walker' ? 1.12 : 1);
          if (a.braking && a.pace < .6) { m.surface(MAT.glow); const c = Math.cos(a.heading), s = Math.sin(a.heading), l = a.kind === 'bus' ? 11.8 : a.kind === 'van' ? 7.3 : 6.5; for (const w of [-2.2, 2.2]) m.box(a.pose[0] - s * l + c * w - .5, a.pose[1] + 2, a.pose[2] - c * l - s * w - .5, 1, 1, 1, '#ff5a3c', 63, 1); m.surface(MAT.matte); }
          if (a.panic > .3 && a.kind === 'walker') { const c = Math.cos(a.heading), s = Math.sin(a.heading), f = Math.sin(this.life.time * 14 + a.phase * 20) * .5; m.surface(MAT.matte); for (const w of [-1.2, 1.2]) m.line([a.pose[0] + c * w, a.pose[1] + 4.4, a.pose[2] - s * w], [a.pose[0] + c * w * 1.5 + s * f, a.pose[1] + 7.2, a.pose[2] - s * w * 1.5 + c * f], .5, '#dfb58d'); }
        }
        this.upload(this.buffers.ambient, m);
      }
      this.drawMesh(this.buffers.ambient);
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
      if (this.eventGame !== game || this.eventRound !== game.round) { this.eventGame = game; this.eventRound = game.round; this.lastEvent = last; this.blasts = []; this.fallen = new Map(); this.spin = new Map(); }
      for (const e of events) {
        if (e.id <= this.lastEvent) continue;
        const start = this.clock + (e.delay || 0) * 1000, near = Math.hypot(e.x - this.camera.pose.target[0], e.z - this.camera.pose.target[2]), force = clamp(1.25 - near / 900, .35, 1.1);
        if (e.type === 'explosion') {
          this.life?.react(e, 150 + (e.radius || 14) * 4); if (e.y > 2 && e.type) this.life?.dispatch(e); this.camera.kick(force * clamp((e.radius || 14) / 19, .55, 1.4));
          if (e.gas) this.blasts.push({ x: e.x, y: e.y, z: e.z, radius: e.radius * 1.15, start, type: 'gas' });
        } else if (e.type === 'collapse') { this.life?.react(e, 260); this.camera.kick(force * clamp((e.count || 20) / 80, .5, 1.5)); }
        else if (e.type === 'watertank') this.blasts.push({ x: e.x, y: e.y, z: e.z, radius: 12, start, type: 'spray' });
        else if (e.type === 'crate' || e.type === 'airship') this.blasts.push({ x: e.x, y: e.y, z: e.z, radius: 14, start, type: 'prize' });
        else if (e.type === 'split' || e.type === 'sun') this.blasts.push({ x: e.x, y: e.y, z: e.z, radius: 9, start, type: 'flash' });
        else if (e.type === 'land') { this.camera.kick(.5); this.blasts.push({ x: e.x, y: e.y, z: e.z, radius: 9, start, type: 'thud' }); }
        if ((e.type === 'crane' || e.type === 'airship') && !reduced) this.fallen.set(e.prop, start);
      }
      this.lastEvent = Math.max(this.lastEvent, last); this.blasts = this.blasts.filter(b => this.clock - b.start < 4200);
    }
    // Smouldering places are found again from the craters, so they survive a reload.
    smoulder(game) {
      if (this.smokeRevision === game.revision && this.smokeGame === game) return this.smokes;
      this.smokeRevision = game.revision; this.smokeGame = game;
      const recent = game.craters.slice(-6);
      return this.smokes = recent.map((c, i) => {
        let y = c.y, solid = false; for (let k = 0; k < 40 && y > 2; k++, y -= 4) if (game.terrainAt(c.x, y - 2, c.z)) { solid = true; break; }
        return { x: c.x, y: Math.max(3, y), z: c.z, strength: (solid ? .55 : .3) * (.4 + .6 * (i + 1) / recent.length) * clamp(c.radius / 14, .8, 1.7), burning: solid && i >= recent.length - 2 };
      });
    }
    /* ---- Drawing ---- */
    sun(m, game, eye, time, reduced) {
      if (this.light.sun.y <= -30) return;
      const centre = [this.light.sun.x, this.light.sun.y, this.light.sun.z], f = norm(eye.map((v, i) => v - centre[i])), dim = 1 - this.light.weather.grey * .22, tone = c => shade(c, dim);
      const right = norm(cross([0, 1, 0], f)), up = cross(f, right), point = (x, y, z) => centre.map((v, i) => v + right[i] * x + up[i] * y + f[i] * z);
      m.surface(MAT.glow); m.blob(...centre, SUN.radius, SUN.radius, SUN.radius, tone(game.sunHit ? '#fff5b0' : '#ffda83'), 22, 14);
      // Tapered rays turn towards the camera while the disc remains a solid target in world space.
      for (let i = 0; i < 12; i++) {
        const a = i * Math.PI / 6 + (reduced ? 0 : Math.sin(time / 9000) * .035), len = i % 2 ? 10 : 15, radial = (r, o = 0) => point(Math.cos(a) * r - Math.sin(a) * o, Math.sin(a) * r + Math.cos(a) * o, -2);
        const A = radial(SUN.radius + 4), B = radial(SUN.radius + 8, 2.5), C = radial(SUN.radius + 4 + len), D = radial(SUN.radius + 8, -2.5);
        m.triangle(A, C, B, tone('#ffd77c'), [0, 1, 0]); m.triangle(A, D, C, tone('#efb65e'), [0, 1, 0]);
      }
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
      const color = s.charged ? '#fff3a0' : type === 'heavy' ? '#eeb53c' : type === 'split' ? '#f5e27a' : '#ffe17a', at = (a, r = 5.4) => { const u = (Math.cos(a) * r - 3.4) * k, v = Math.sin(a) * r * k, U = u * c - v * q, V = u * q + v * c; return [s.x + U * ch, s.y + V, s.z + U * sh]; };
      m.surface(MAT.banana);
      for (let i = 0; i < 7; i++) { const a = -1.2 + i * .343, b = a + .343, w = t => (.55 + 1.55 * Math.sin((t + 1.2) / 2.4 * Math.PI)) * k; m.line(at(a), at(b), w(a) * 1.5, i === 0 || (type === 'heavy' && i === 6) ? '#80603a' : type === 'split' && i === 3 ? '#e98f4c' : color, w(b) * 1.5); }
      m.surface(MAT.matte);
    }
    explosion(batch, hit, reduced) { window.GorillaEffects3D.explosion(batch, hit, this.lit, reduced); }
    gorilla(m, g, player, time, celebrate, reduced, throwAge = -1) { if (g.alive) gorillaShape(m, g, player, time, Number(celebrate), reduced, throwAge); }
    // Loose storeys tumble down, lowest first, and break up on the pavement.
    collapse(m, c, reduced) {
      if (reduced || c.age > 4.5) return; const cells = c.cells, step = Math.max(1, Math.ceil(cells.length / 240)); let low = Infinity; for (const p of cells) low = Math.min(low, p.y);
      const palette = palettes[this.cachedGame?.district?.id] || palettes.downtown;
      for (let i = 0; i < cells.length; i += step) {
        const p = cells[i], h = hash(i * 3 + p.x), delay = (p.y - low) * .0035 + h * .12, t = c.age - delay, fall = t > 0 ? 34 * t * t : 0, floor = 5 + h * 5, y = Math.max(floor, p.y - fall), landed = y === floor ? t - Math.sqrt((p.y - floor) / 34) : 0, size = 8 * (1 - smoothstep(landed / .8)) * (step > 1 ? 1.2 : 1);
        if (size < .4) continue; const drift = Math.max(0, t) * (3 + h * 9), a = Math.atan2(p.z - c.z, p.x - c.x);
        const X = p.x + Math.cos(a) * drift, Z = p.z + Math.sin(a) * drift, yaw = Math.max(0, t) * (h - .5) * 3, tilt = Math.max(0, t) * (h - .3) * 2.2, tone = palette[p.color] || palette[0];
        // Every storey breaks into a wall panel with its window, a floor slab and loose masonry.
        m.surface(MAT.matte, 0, 40); const piece = i % 5;
        if (piece < 2) { m.chunk(X, y, Z, size, size * .94, size * .34, yaw + piece * 1.57, tilt, tone); m.chunk(X, y, Z, size * .56, size * .5, size * .4, yaw + piece * 1.57, tilt, '#2c3f47'); }
        else if (piece === 2) m.chunk(X, y, Z, size * 1.15, size * .22, size, yaw, tilt * 1.4, '#b8ae9a');
        else { m.chunk(X - size * .2, y, Z, size * .5, size * .62, size * .56, yaw, tilt, tone); m.chunk(X + size * .3, y + size * .2, Z + size * .2, size * .36, size * .4, size * .44, -yaw, tilt * 1.7, piece === 3 ? shade(tone, .75) : '#c3b8a2'); }
      }
      m.surface(MAT.matte);
    }
    aimArrow(m, game, aim, eye) {
      const g = game.gorillas[game.turn], v = game.launchVelocity ? game.launchVelocity(game.turn, aim.angle, 1, aim.direction) : { vx: 1, vy: 0, vz: 0 }, color = signalColors[game.turn];
      const origin = [g.x, g.y + 34, g.z], k = clamp(Math.hypot(...eye.map((e, i) => e - origin[i])) / 430, .7, 2.4), start = 9, length = (30 + aim.power * .34) * Math.max(1, k * .82), d = [v.vx, v.vy, v.vz], at = t => origin.map((o, i) => o + d[i] * t);
      m.surface(MAT.glow); m.line(at(start), at(start + length), 1.5 * k, color, 2.5 * k);
      const side = norm(cross(d, Math.abs(d[1]) > .95 ? [1, 0, 0] : [0, 1, 0])), up = cross(d, side), base = at(start + length), tip = at(start + length + 13 * k);
      for (let i = 0; i < 10; i++) { const p = a => base.map((b, j) => b + (side[j] * Math.cos(a) + up[j] * Math.sin(a)) * 5.2 * k), a = i * Math.PI / 5, b = a + Math.PI / 5, n = norm(side.map((s, j) => s * Math.cos(a) + up[j] * Math.sin(a))); m.triangle(p(a), p(b), tip, color, n); m.triangle(p(b), p(a), base, shade(color, .7), d.map(q => -q)); }
      m.surface(MAT.matte);
    }
    makeView(eye, target, aspect) {
      const { x, y, z } = cameraAxes(eye, target), l = this.light;
      return { matrix: matrix(eye, target, aspect), eye, aspect, right: x, up: y, forward: z.map(v => -v), time: this.windowTime || 0, light: l, palette: this.palette, center: this.center, haze: this.haze, flash: this.flash, flashRadius: this.flashRadius, lightMatrix: this.lightMatrix, shadowTexture: this.shadowsAvailable ? this.shadowTexture : null, halo: l.sun.y > 0 ? norm([l.sun.x - eye[0], l.sun.y - eye[1], l.sun.z - eye[2]]) : l.direction };
    }
    useCity(view) { const gl = this.gl, u = this.lightingUniforms; gl.useProgram(this.city.program); gl.uniformMatrix4fv(u.uMatrix, false, view.matrix); gl.uniform3fv(u.uEye, view.eye); gl.uniform3fv(u.uHalo, view.halo); this.bindTextures(); }
    // Silhouettes: a faint ghost through walls, then a dark and a bright contour of constant screen width.
    drawActors(buffer, height) {
      if (!buffer.count) return; const gl = this.gl, u = this.lightingUniforms, pixel = 2 * Math.tan(Math.PI / 8) / Math.max(1, height); this.bindMesh(buffer); gl.depthMask(false);
      gl.depthFunc(gl.GREATER); gl.uniform4f(u.uTintOnly, -1, 0, 0, .30); this.drawRange(0, buffer.count); gl.depthFunc(gl.LESS);
      for (const [width, color] of [[2.5, [.09, .15, .18]], [1.35, [1, .97, .86]]]) { gl.uniform1f(u.uOutline, width * pixel); gl.uniform4f(u.uTintOnly, ...color, 1); this.drawRange(0, buffer.count); }
      gl.uniform1f(u.uOutline, 0); gl.uniform4f(u.uTintOnly, 0, 0, 0, 0); gl.depthMask(true); this.drawRange(0, buffer.count);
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
      const fx = window.GorillaEffects3D, t = this.windowTime || 0, lit = this.lit, wind = game.wind || 0, windZ = game.windZ || 0;
      if (!reduced) {
        for (const s of this.smoulder(game)) { fx.smokeColumn(batch, s, t, lit, { strength: s.strength, wind, windZ, tone: .22 }); if (s.burning) fx.flames(batch, s, t, 1); }
        for (const b of game.buildings) if (b.landmark === 'industrial' && occupied(b, 1, b.ny - 1, 1)) for (const [dx, dz, h] of [[.3, .32, 27], [.7, .66, 20]]) fx.smokeColumn(batch, { x: b.x + b.width * dx, y: b.height + h, z: b.z + b.depth * dz }, t, lit, { strength: .75, wind, windZ, tone: .62, height: 120 });
        for (const [x, y, z] of this.land?.fountains || []) if (Math.hypot(x - view.eye[0], z - view.eye[2]) < 900) for (let i = 0; i < 12; i++) { const k = (t * .8 + i * .37) % 1, a = i * 2.399, r = k * 6.4; batch.puff(x + Math.cos(a) * r, y + 9 * k - 15 * k * k, z + Math.sin(a) * r, .7 + k * .9, lit.map(v => Math.min(1, v * 1.02)), .55 * (1 - k * .7)); }
        const truck = this.life?.truck; if (truck?.arrived && truck.goal[1] > 0 && t % 60 < 40) { const [gx, gy, gz] = truck.goal, d = Math.hypot(gx - truck.pose[0], gz - truck.pose[2]); if (d < 130) fx.waterJet(batch, [truck.pose[0], truck.pose[1] + 9, truck.pose[2]], [gx, Math.min(gy, 95), gz], t, lit); }
      }
      for (const b of game.buildings) if (b.landmark === 'harbor' && this.light.artificial > .3 && occupied(b, 1, b.ny - 1, 1)) {
        const a = reduced ? 1 : t * .55, from = [b.x + b.width / 2, b.height + 8.5, b.z + b.depth / 2]; for (const s of [0, Math.PI]) batch.beam(from, [from[0] + Math.cos(a + s) * 420, from[1] - 14, from[2] + Math.sin(a + s) * 420], 3, 44, view.eye, [1, .91, .66], .34 * this.light.artificial);
        batch.puff(...from, 17, [1, .88, .6], .55 * this.light.artificial, { add: 1, kind: fx.KIND.glow });
      }
      for (const b of this.blasts || []) {
        const age = (this.clock - b.start) / 1000; if (age < 0) continue;
        if (b.type === 'gas') fx.explosion(batch, { ...b, age }, lit, reduced);
        else if (b.type === 'spray') { fx.splash(batch, { ...b, age }, lit, true); if (!reduced) for (let i = 0; i < 46; i++) { const h = hash(i * 3), a = i * 2.399, r = (8 + h * 26) * age, y = b.y + (18 * h) * age - 42 * age * age; if (y > 2 && age < 2.4) batch.puff(b.x + Math.cos(a) * r, y, b.z + Math.sin(a) * r, 2.6 + age * 3, lit.map((v, k) => Math.min(1, v * [.80, .95, 1.02][k])), .7 * (1 - age / 2.4), { seed: h }); } }
        else if (b.type === 'prize' && age < 1.8) for (let i = 0; i < 22; i++) { const h = hash(i * 5), a = i * 2.399 + age, r = b.radius * (.4 + age * (1 + h)); batch.streak(b.x + Math.cos(a) * r, b.y + age * (22 + h * 24) - age * age * 9, b.z + Math.sin(a) * r, [0, 1, 0], 2.2, .9, [1, .86, .38], 1 - age / 1.8); }
        else if (b.type === 'flash' && age < .5) { batch.puff(b.x, b.y, b.z, 14 + age * 60, [1, .9, .55], 1 - age * 2, { add: 1, kind: fx.KIND.glow }); batch.puff(b.x, b.y, b.z, 6 + age * 50, [1, .94, .7], .8 - age * 1.6, { add: .5, kind: fx.KIND.ring }); }
        else if (b.type === 'thud') fx.dust(batch, { x: b.x, y: b.y, z: b.z, ground: b.y, age: age + .3, amount: 12 }, lit, reduced);
      }
      for (const c of game.collapses || []) fx.dust(batch, { x: c.x, y: c.y, z: c.z, age: c.age, amount: c.cells.length }, lit, reduced);
      for (const p of game.props || []) if (!p.alive && this.fallen?.has(p.id)) { const age = (this.clock - this.fallen.get(p.id)) / 1000; if (p.type === 'airship' && age > 0 && age < 3.2) { const y = p.y - age * age * 26; if (y > 4) { fx.flames(batch, { x: p.x, y, z: p.z }, t + age, 2.4); fx.smokeColumn(batch, { x: p.x, y, z: p.z }, t + age, lit, { strength: 1.2, wind, windZ }); } } if (p.type === 'crane' && age > .9) fx.dust(batch, { x: p.x, y: 10, z: p.z, age: age - .9, amount: 50 }, lit, reduced); }
      for (const p of game.props || []) if (p.alive && p.type === 'crate') { batch.puff(p.x, p.y + 5, p.z, 15, [1, .84, .4], .26 + .08 * Math.sin(t * 3 + p.id), { add: 1, kind: fx.KIND.glow }); }
      if (this.life?.truck && !reduced) { const k = this.life.truck, on = Math.sin(t * 7) > 0; batch.puff(k.pose[0], k.pose[1] + 10, k.pose[2], 17, on ? [.25, .5, 1] : [.5, .7, 1], .34 + .3 * this.light.artificial, { add: 1, kind: fx.KIND.glow }); }
    }
    // Marks in the world that help aiming: last flight, its end, rings and light columns at the players.
    guides(batch, game, view, reduced) {
      const fx = window.GorillaEffects3D, t = this.windowTime || 0, now = this.clock / 1000;
      game.gorillas.forEach((g, i) => {
        if (!g.alive) return; const active = game.turn === i && game.phase === 'aiming', far = Math.hypot(g.x - view.eye[0], g.y - view.eye[1], g.z - view.eye[2]), c = signalColors[i], pulse = active && !reduced ? .5 + .5 * Math.sin(now * 3.2) : .4;
        const width = Math.max(2.4, far * .0045); batch.beam([g.x, g.y + 30, g.z], [g.x, g.y + 30 + Math.max(46, far * .11), g.z], width, width * .6, view.eye, c, active ? .55 + .2 * pulse : .34, .35);
        batch.flat(g.x, g.y + 1.1, g.z, 25 + (active ? pulse * 2.5 : 0), c, active ? .95 : .6);
      });
      if (game.options?.trace === false || !game.history) return;
      game.history.forEach((h, i) => {
        if (!h?.path?.length) return; const mine = game.phase === 'aiming' ? game.turn === i : game.turn === i; if (!mine) return;
        const flying = game.phase === 'flying'; fx.trace(batch, h.path, signalColors[i], view.eye, t, { alpha: flying ? .35 : .92, spacing: 15 }); if (h.impact) fx.impactMarker(batch, h.impact, signalColors[i], view.eye, now);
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
      if (game.options.replay === false || !game.shot || !game.impact || this.cachedGame !== game || game.impact.age > .2) return;
      this.closeReplay();
      this.replay = { clip: new ImpactReplay(game.shot, game.impact, game.wind, game.options.gravity, game.windZ), start: this.clock, round: game.round, before: new Map(), props: (game.props || []).map(p => ({ ...p })), gorillas: game.gorillas.map((g, i) => ({ ...g, fall: null, y: g.fall ? g.fall.from : g.y, alive: g.alive || (game.impact.type === 'gorilla' && game.impact.player === i) })) };
      this.replayPanel.hidden = false;
    }
    // Buildings touched by the current throw are kept in their earlier state for the slow-motion inset.
    keepBefore(changed) {
      const r = this.replay; if (!r || !changed.size) return; for (const [i, bytes] of changed) if (!r.before.has(i)) r.before.set(i, bytes);
      let size = 0; for (const b of r.before.values()) size += b.length; const all = new Uint8Array(size); let at = 0; for (const b of r.before.values()) { all.set(b, at); at += b.length; }
      const gl = this.gl, q = this.buffers.before; gl.bindBuffer(gl.ARRAY_BUFFER, q.id); gl.bufferData(gl.ARRAY_BUFFER, all, gl.DYNAMIC_DRAW); q.count = size / STRIDE;
    }
    drawReplay(game, reduced, ratio) {
      const replay = this.replay; if (!replay) return;
      const elapsed = (this.clock - replay.start) / 1000, frame = replay.clip.frame(elapsed); if (frame.done) { this.closeReplay(); return; }
      const w = Math.min(330, Math.max(170, this.width * .32)), h = Math.round(w * .62), x = this.width - w - 14, y = 74, gl = this.gl, left = Math.round(x * ratio), bottom = Math.round((this.height - y - h) * ratio), width = Math.round(w * ratio), height = Math.round(h * ratio);
      Object.assign(this.replayPanel.style, { left: `${x}px`, top: `${y - 27}px`, width: `${w}px`, height: `${h + 30}px` }); this.replayPanel.querySelector('.replay-progress span').style.width = `${frame.progress * 100}%`;
      const clip = replay.clip, impactAge = reduced ? .28 : frame.impactAge, early = impactAge < 0, m = this.dynamicMesh.clear(), actors = this.actorMesh.clear(), present = i => early || clip.hit.type !== 'gorilla' || clip.hit.player !== i;
      gl.useProgram(this.city.program); replay.gorillas.forEach((g, i) => { if (present(i)) this.gorilla(actors, g, i, 0, false, true); }); if (early) this.banana(m, { ...clip.shot, ...frame.point, time: elapsed * 1.65 });
      this.setActorLights(replay.gorillas.map((g, i) => ({ ...g, alive: g.alive && present(i) }))); this.setExplosionLight({ ...clip.hit, age: impactAge }, reduced); this.setBananaLight(early ? { ...frame.point, charged: clip.shot.charged } : null);
      this.ctx.clearRect(x - 2, y - 28, w + 4, h + 34); gl.enable(gl.SCISSOR_TEST); gl.scissor(left, bottom, width, height); gl.viewport(left, bottom, width, height); gl.clearColor(...this.light.fog, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      const view = this.makeView(clip.eye, clip.target, w / h); this.useCity(view); this.drawBuildings(early ? new Set(replay.before.keys()) : null); if (early && replay.before.size) this.drawMesh(this.buffers.before); this.drawMesh(this.buffers.props); this.drawMesh(this.buffers.ground);
      this.upload(this.buffers.actors, actors); this.drawActors(this.buffers.actors, height); this.upload(this.buffers.dynamic, m); this.drawMesh(this.buffers.dynamic);
      this.sky.drawSea(view); this.sky.drawDome(view); this.drawCalls += 2;
      if (!early) { const batch = this.effects.begin(view.right, view.up); this.explosion(batch, { ...clip.hit, age: impactAge }, reduced); this.effects.flush(view.matrix, this.sky.noise); this.drawCalls++; }
      gl.disable(gl.SCISSOR_TEST); gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    }
    project(x, y, z) { const m = this.mvp, w = m[3] * x + m[7] * y + m[11] * z + m[15]; return { x: ((m[0] * x + m[4] * y + m[8] * z + m[12]) / w * .5 + .5) * this.width, y: (.5 - (m[1] * x + m[5] * y + m[9] * z + m[13]) / w * .5) * this.height, visible: w > 0 }; }
    // Slow machines render fewer pixels before they drop frames.
    adapt(delta, paused) {
      if (paused || !(delta > 0) || delta > 250) return; this.pace = (this.pace ?? delta) + (delta - (this.pace ?? delta)) * .04; if (++this.paceFrames < 90) return; this.paceFrames = 0;
      if (this.pace > 24 && this.resolution > .55) this.resolution = Math.max(.55, this.resolution * .82); else if (this.pace < 17.6 && this.resolution < 1 && !this.settled) { this.resolution = Math.min(1, this.resolution * 1.1); if (this.pace > 16.9) this.settled = true; }
    }
    syncCity(game) {
      const fresh = this.cachedGame !== game || this.cityRound !== game.round || this.cityPlots !== game.plots, started = typeof performance === 'undefined' ? 0 : performance.now();
      if (fresh) { this.cityRound = game.round; this.cityPlots = game.plots; this.buildGround(game); }
      const changed = this.syncBuildings(game, fresh); this.syncProps(game, fresh); if (fresh || changed.size) this.cacheHeights(game);
      this.rebuildTime = typeof performance === 'undefined' ? 0 : performance.now() - started; return changed;
    }
    draw(game, time, aim, reduced, paused = false) {
      this.drawCalls = 0; if (this.lost) return;
      const width = this.canvas.clientWidth, height = this.canvas.clientHeight; if (!width || !height) return;
      this.paceFrames ??= 0; this.adapt(time - (this.lastTime ?? time), paused);
      const ratio = Math.min(window.devicePixelRatio || 1, 1.75) * (this.resolution || 1), hudRatio = Math.min(window.devicePixelRatio || 1, 2);
      if (this.canvas.width !== Math.round(width * ratio) || this.canvas.height !== Math.round(height * ratio)) { this.canvas.width = Math.round(width * ratio); this.canvas.height = Math.round(height * ratio); }
      if (this.hud.width !== Math.round(width * hudRatio) || this.hud.height !== Math.round(height * hudRatio)) { this.hud.width = Math.round(width * hudRatio); this.hud.height = Math.round(height * hudRatio); }
      this.width = width; this.height = height; this.ctx.setTransform(hudRatio, 0, 0, hudRatio, 0, 0);
      const elapsed = paused ? 0 : Math.max(0, Math.min(50, time - (this.lastTime ?? time))); this.clock += elapsed; this.windowTime = (this.windowTime || 0) + (reduced ? 0 : elapsed / 1000); this.lastTime = time;
      this.observeEvents(game, reduced);
      const pose = this.camera.update(game, this.clock, reduced), dist = pose.distance * Math.max(1, 1.45 / (width / height)), jolt = this.camera.jolt();
      let eye = [pose.target[0] + Math.sin(pose.yaw) * Math.cos(pose.pitch) * dist, pose.target[1] + Math.sin(pose.pitch) * dist, pose.target[2] + Math.cos(pose.yaw) * Math.cos(pose.pitch) * dist];
      // A chasing camera climbs over roofs instead of ending up inside a house.
      let lift = 0; while (lift < 260 && game.terrainAt(eye[0], Math.max(1, eye[1] + lift - 10), eye[2])) lift += 8;
      this.lift = lift > (this.lift || 0) || reduced ? lift : (this.lift || 0) + (lift - (this.lift || 0)) * (1 - Math.exp(-elapsed * .003)); eye = eye.map((v, i) => v + jolt[i] + (i === 1 ? this.lift : 0)); const target = pose.target.map((v, i) => v + jolt[(i + 1) % 3] * .5);
      const gl = this.gl; this.observeReplay(game);
      const lightingChanged = this.cachedGame !== game || this.lightRound !== game.round || this.lightHour !== game.dayHour || this.lightWeather !== game.weather;
      if (lightingChanged) { this.light = daylight(game); this.palette = this.sky?.palette(this.light); this.lit = this.light.ambient.map((v, i) => v + this.light.direct[i] * .55 + this.light.artificial * [.10, .07, .05][i]); this.lightRound = game.round; this.lightHour = game.dayHour; this.lightWeather = game.weather; }
      const cityChanged = this.cachedGame !== game || this.revision !== game.revision || this.cityRound !== game.round, craneKey = (game.props || []).reduce((s, p) => s + (p.type === 'crane' ? p.angle : 0), 0);
      if (cityChanged) { const changed = this.syncCity(game); if (changed) this.keepBefore(changed); } else if (craneKey !== this.craneKey) this.syncProps(game);
      if (cityChanged || lightingChanged || craneKey !== this.craneKey) this.cacheShadows(game);
      this.craneKey = craneKey; this.cachedGame = game; this.revision = game.revision;
      gl.viewport(0, 0, this.canvas.width, this.canvas.height); gl.clearColor(...this.light.fog, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      this.applyLighting(game);
      const burst = (this.blasts || []).filter(b => b.type === 'gas').map(b => ({ ...b, age: (this.clock - b.start) / 1000 })).find(b => b.age >= 0 && b.age < 1.3);
      this.setExplosionLight(burst || game.impact, reduced); const shots = game.phase === 'flying' ? (game.shots?.length ? game.shots : game.shot ? [game.shot] : []) : []; this.setBananaLight(shots[0] || null);
      const view = this.makeView(eye, target, width / height); this.mvp = view.matrix; this.useCity(view);
      this.drawBuildings(); this.drawMesh(this.buffers.props); this.drawMesh(this.buffers.ground);
      if (this.actorGame !== game || this.actorRound !== game.round) { this.actorGame = game; this.actorRound = game.round; this.cheerWeights = [0, 0]; this.actorShot = null; this.throwStarts = [-Infinity, -Infinity]; }
      if (game.phase === 'aiming') { game.setAim(aim.angle, aim.direction); this.actorShot = null; }
      // One gesture per throw, at human speed although the flight itself is simulated faster.
      if (game.phase === 'flying' && game.shot && !this.actorShot) { this.actorShot = game.shot; this.throwStarts[game.turn] = this.clock - ((game.shot.before || 0) + game.shot.time) / 3 * 1000; }
      const actors = this.actorMesh.clear(), m = this.dynamicMesh.clear();
      game.gorillas.forEach((g, p) => {
        const goal = Number(game.winner === p && game.phase !== 'impact'); this.cheerWeights[p] = reduced ? goal : this.cheerWeights[p] + (goal - this.cheerWeights[p]) * (1 - Math.exp(-elapsed / 180));
        this.gorilla(actors, g, p, this.windowTime * 1000, this.cheerWeights[p], reduced, Number.isFinite(this.throwStarts[p]) ? (this.clock - this.throwStarts[p]) / 1000 : -1);
      });
      if (game.phase === 'aiming' && game.options.aimAssist && [aim.angle, aim.power, aim.direction].every(Number.isFinite)) this.aimArrow(actors, game, aim, eye);
      const pixel = 2 * Math.tan(Math.PI / 8) / height; for (const s of shots) this.banana(actors, s, Math.hypot(s.x - eye[0], s.y - eye[1], s.z - eye[2]) * pixel * .95);
      this.upload(this.buffers.actors, actors); this.drawActors(this.buffers.actors, height);
      this.sun(m, game, eye, time, reduced); for (const site of this.windSites) this[site.type === 'flag' ? 'flag' : 'windsock'](m, site, game.wind, game.windZ, this.windowTime * 1000, reduced);
      this.dynamicProps(m, game, reduced, elapsed); for (const c of game.collapses || []) this.collapse(m, c, reduced);
      this.upload(this.buffers.dynamic, m); this.drawMesh(this.buffers.dynamic); this.drawAmbient(game, reduced);
      this.sky.drawSea(view); this.sky.drawDome(view); this.drawCalls += 2;
      const batch = this.effects.begin(view.right, view.up); this.atmosphere(batch, game, reduced, view);
      const hits = game.impacts?.length ? game.impacts : game.impact ? [game.impact] : []; for (const hit of hits) this.explosion(batch, hit, reduced);
      this.trails(batch, shots); this.guides(batch, game, view, reduced); this.particles = this.effects.flush(view.matrix, this.sky.noise); this.drawCalls++;
      if (!reduced && this.light.weather.rain) { this.sky.drawRain(view, game.wind, game.windZ); this.drawCalls++; }
      this.drawHUD(game, aim); this.drawReplay(game, reduced, ratio);
    }

    /* ---- Overlay ---- */
    drawHUD(game, aim) {
      const c = this.ctx, w = this.width, h = this.height; c.clearRect(0, 0, w, h); const small = w < 500, distance = Math.round(Math.hypot(game.gorillas[0].x - game.gorillas[1].x, game.gorillas[0].z - game.gorillas[1].z));
      for (let i = 0; i < 2; i++) {
        const g = game.gorillas[i]; if (!g.alive) continue;
        const p = this.project(g.x, g.y + 64, g.z), tip = this.project(g.x, g.y + 33, g.z); if (!p.visible) continue;
        const name = game.options.names[i], active = game.turn === i && game.phase === 'aiming', target = game.turn !== i && game.phase === 'aiming', text = (small ? name.slice(0, 10) + (name.length > 10 ? '…' : '') : name) + (active ? (small ? ' ◀' : ' · AM WURF') : target ? ` · ${distance} m` : '');
        c.font = `bold ${small ? 9 : 11}px "Courier New"`; const tw = c.measureText(text).width + 18, x = clamp(p.x, tw / 2 + 5, w - tw / 2 - 5), y = clamp(p.y - 10, 75, h - 80);
        c.fillStyle = '#22383fee'; c.fillRect(x - tw / 2, y - 14, tw, 23); c.fillStyle = playerColors[i]; c.fillRect(x - tw / 2, y - 14, 4, 23); c.textAlign = 'center'; c.fillText(text, x + 1, y + 1);
        // A solid pointer keeps the small figure findable from the overview.
        const reach = tip.y - y - 9; if (reach > 4 && Math.abs(tip.x - x) < 160) { c.strokeStyle = '#22383f'; c.lineWidth = 3.5; c.beginPath(); c.moveTo(x, y + 9); c.lineTo(tip.x, tip.y - 7); c.stroke(); c.strokeStyle = playerColors[i]; c.lineWidth = 1.5; c.stroke(); c.beginPath(); c.moveTo(tip.x - 5, tip.y - 9); c.lineTo(tip.x + 5, tip.y - 9); c.lineTo(tip.x, tip.y - 1); c.closePath(); c.fill(); }
      }
      const past = game.phase === 'aiming' && game.options.trace !== false ? game.history?.[game.turn] : null;
      if (past?.impact && past.miss > 0) {
        const p = this.project(past.impact.x, past.impact.y, past.impact.z), text = `${Math.abs(past.along) < 1 ? '±0' : (past.along > 0 ? '+' : '−') + Math.round(Math.abs(past.along))} m${Math.abs(past.across) >= 1 ? ` ${past.across > 0 ? '→' : '←'} ${Math.round(Math.abs(past.across))} m` : ''}`;
        if (p.visible && p.x > 0 && p.x < w && p.y > 60 && p.y < h) { c.font = `bold ${small ? 9 : 10}px "Courier New"`; const tw = c.measureText(text).width + 10, x = clamp(p.x + 14, 4, w - tw - 4); c.fillStyle = '#22383fdd'; c.fillRect(x, p.y - 9, tw, 18); c.fillStyle = playerColors[game.turn]; c.textAlign = 'left'; c.fillText(text, x + 5, p.y + 3.5); }
      }
      const s = game.shot;
      if (s && game.phase === 'flying') { const p = this.project(s.x, s.y, s.z), on = p.visible && p.x > 15 && p.x < w - 15 && p.y > 60 && p.y < h - 20; if (!on) { c.fillStyle = '#263e46'; c.fillRect(w / 2 - 112, 58, 224, 25); c.fillStyle = '#ffdf91'; c.font = 'bold 11px "Courier New"'; c.textAlign = 'center'; c.fillText(`BANANE ↗ ${Math.round(s.y)} m HÖHE`, w / 2, 75); } }
      this.drawMap(game, aim);
    }
    // North-up plan: roof heights, obstacles, props, wind, true throwing direction and earlier flights.
    drawMap(game, aim) {
      const c = this.ctx, w = this.width, h = this.height, b = cityBounds(game), mw = w < 500 ? 116 : 184, mh = Math.round(mw * .76), mx = w - mw - 14, my = h - mh - 14, scale = Math.min((mw - 10) / (b.right - b.left), (mh - 8) / (b.shore + 40 - b.back)), cx = (b.left + b.right) / 2, cz = (b.back + b.shore + 40) / 2;
      const map = (x, z) => [mx + mw / 2 + (x - cx) * scale, my + mh / 2 + (z - cz) * scale], line = (points, close) => { c.beginPath(); points.forEach(([x, z], i) => { const p = map(x, z); i ? c.lineTo(...p) : c.moveTo(...p); }); if (close) c.closePath(); };
      c.save(); c.beginPath(); c.rect(mx, my, mw, mh); c.clip(); c.fillStyle = '#2b444a'; c.fillRect(mx, my, mw, mh);
      const [, sea] = map(0, b.shore + 36); c.fillStyle = '#4d8089'; c.fillRect(mx, sea, mw, mh); c.fillStyle = '#c9b689'; c.fillRect(mx, map(0, b.front)[1], mw, sea - map(0, b.front)[1]);
      for (const p of game.plots) if (p.kind !== 'building' && p.kind !== 'landmark') { const [x, z] = map(p.x, p.z); c.fillStyle = p.kind === 'park' ? '#6f9470' : p.kind === 'plaza' ? '#a99b7c' : '#8b7d64'; c.fillRect(x, z, 72 * scale, 72 * scale); }
      const from = game.gorillas[game.turn], to = game.gorillas[1 - game.turn], level = Math.max(from.y, to.y);
      if (this.mapRevision !== game.revision || this.mapGame !== game) { this.mapRevision = game.revision; this.mapGame = game; this.mapTops = game.buildings.map(q => { let top = q.ny; while (top > 0) { let any = false; for (let i = 0; i < q.nx * q.nz && !any; i++) any = !q.removed.has(i + q.nx * q.nz * (top - 1)); if (any) break; top--; } return top * CELL; }); }
      game.buildings.forEach((q, i) => { const top = this.mapTops[i]; if (!top) return; const [x, z] = map(q.x, q.z), t = clamp(top / 210, 0, 1), high = top > level + 30; c.fillStyle = high ? `rgb(${196 + t * 40 | 0},${150 + t * 26 | 0},${104 + t * 20 | 0})` : `rgb(${92 + t * 120 | 0},${116 + t * 100 | 0},${116 + t * 84 | 0})`; c.fillRect(x, z, q.width * scale, q.depth * scale); if (high) { c.strokeStyle = '#ffd9a0'; c.lineWidth = .7; c.strokeRect(x, z, q.width * scale, q.depth * scale); } });
      for (const p of game.props || []) {
        if (!p.alive) continue; const [x, z] = map(p.x, p.z);
        if (p.type === 'crane') { c.strokeStyle = '#ffcf5c'; c.lineWidth = 1.4; line([[p.x - Math.cos(p.angle) * p.jib * .3, p.z - Math.sin(p.angle) * p.jib * .3], [p.x + Math.cos(p.angle) * p.jib, p.z + Math.sin(p.angle) * p.jib]]); c.stroke(); c.fillStyle = '#ffcf5c'; c.fillRect(x - 1.5, z - 1.5, 3, 3); }
        else if (p.type === 'crate') { c.fillStyle = '#22383f'; c.fillRect(x - 3.2, z - 3.2, 6.4, 6.4); c.fillStyle = '#ffe066'; c.fillRect(x - 2.2, z - 2.2, 4.4, 4.4); }
        else if (p.type === 'airship') { c.fillStyle = '#f2e6c8'; c.beginPath(); c.ellipse(x, z, 5.5, 2.8, Math.atan2(p.dz || 0, p.dx || 1), 0, Math.PI * 2); c.fill(); }
        else { c.fillStyle = p.type === 'gastank' ? '#e4553c' : '#79c4d6'; c.beginPath(); c.arc(x, z, 1.9, 0, Math.PI * 2); c.fill(); }
      }
      if (game.options?.trace !== false) (game.history || []).forEach((q, i) => { if (!q?.path?.length) return; c.globalAlpha = game.turn === i ? .95 : .4; c.strokeStyle = playerColors[i]; c.lineWidth = 1.2; c.setLineDash([1.5, 2]); line(q.path.map(p => [p.x, p.z])); c.stroke(); c.setLineDash([]); if (q.impact) { const [x, z] = map(q.impact.x, q.impact.z); c.lineWidth = 1.6; c.beginPath(); c.moveTo(x - 3, z - 3); c.lineTo(x + 3, z + 3); c.moveTo(x + 3, z - 3); c.lineTo(x - 3, z + 3); c.stroke(); } c.globalAlpha = 1; });
      if (game.phase === 'aiming') {
        const angle = Number.isFinite(aim.angle) ? aim.angle : 45, heading = game.throwHeading ? game.throwHeading(game.turn, angle, aim.direction || 0) : from.heading, reach = clamp(Math.abs(Math.cos(angle * Math.PI / 180)) * 1.5, .12, 1) * (120 + (Number.isFinite(aim.power) ? aim.power : 60) * 2.2), end = [from.x + Math.cos(heading) * reach, from.z + Math.sin(heading) * reach], tip = map(...end), a = heading; c.strokeStyle = '#fff3d0'; c.lineWidth = 2; line([[from.x, from.z], end]); c.stroke(); c.fillStyle = '#fff3d0'; c.beginPath(); c.moveTo(tip[0] + Math.cos(a) * 6, tip[1] + Math.sin(a) * 6); c.lineTo(tip[0] - Math.sin(a) * 3.4, tip[1] + Math.cos(a) * 3.4); c.lineTo(tip[0] + Math.sin(a) * 3.4, tip[1] - Math.cos(a) * 3.4); c.fill();
      }
      game.gorillas.forEach((g, i) => { const [x, z] = map(g.x, g.z); c.fillStyle = '#22383f'; c.beginPath(); c.arc(x, z, 5.2, 0, Math.PI * 2); c.fill(); c.fillStyle = playerColors[i]; c.beginPath(); c.arc(x, z, 3.8, 0, Math.PI * 2); c.fill(); });
      if (game.phase === 'flying') for (const s of game.shots?.length ? game.shots : game.shot ? [game.shot] : []) { const [x, z] = map(s.x, s.z); c.fillStyle = '#ffe393'; c.fillRect(x - 2, z - 2, 4, 4); }
      const speed = Math.hypot(game.wind, game.windZ), ax = mx + mw - 17, az = my + 17; c.fillStyle = '#22383fcc'; c.beginPath(); c.arc(ax, az, 13, 0, Math.PI * 2); c.fill(); c.strokeStyle = '#bfe3ea'; c.fillStyle = '#bfe3ea'; c.lineWidth = 1.8;
      if (speed > .5) { const u = game.wind / speed, v = game.windZ / speed, l = 5 + Math.min(1, speed / 14) * 5; c.beginPath(); c.moveTo(ax - u * l, az - v * l); c.lineTo(ax + u * l * .5, az + v * l * .5); c.stroke(); c.beginPath(); c.moveTo(ax + u * l, az + v * l); c.lineTo(ax + u * l * .2 - v * 3.6, az + v * l * .2 + u * 3.6); c.lineTo(ax + u * l * .2 + v * 3.6, az + v * l * .2 - u * 3.6); c.fill(); } else { c.beginPath(); c.arc(ax, az, 2, 0, Math.PI * 2); c.fill(); }
      c.restore(); c.strokeStyle = '#d3c9a27d'; c.lineWidth = 1; c.strokeRect(mx + .5, my + .5, mw - 1, mh - 1); c.fillStyle = '#22383f'; c.fillRect(mx, my - 17, mw, 17); c.fillStyle = '#dcdcc2'; c.font = '9px "Courier New"'; c.textAlign = 'left'; c.fillText(w < 500 ? 'PLAN · N ↑' : 'STADTPLAN · N ↑', mx + 7, my - 5); c.textAlign = 'right'; c.fillStyle = '#bfe3ea'; c.fillText(`WIND ${Math.round(speed)}`, mx + mw - 6, my - 5);
    }
  }
  City3D.parts = { Mesh, BuildingModel, Landscape, vehicleModel, propModel, craneModel, MAT, STRIDE };
  window.GorillaCity3D = City3D;
})();
