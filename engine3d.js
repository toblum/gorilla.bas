/* Spatial rules. Coordinates: X/Z are streets, Y is altitude. No rendering dependency. */
(function (root) {
  'use strict';
  const base = typeof module !== 'undefined' && module.exports ? require('./engine.js') : root.Gorillas;
  const CELL = 8, SCALE = 1.25, SUN = { x: 0, y: 270, z: -240, radius: 23 };
  // Flight is advanced in fixed ticks only, so the frame rate never decides about a hit.
  const STEP = 1 / 120, SPEED = 3, FAST = 30, LIMIT = 900, LOT = 72, MAX_FLOORS = 32, DEADLY_FALL = 48, FALL_G = 200;
  const phases = ['aiming', 'flying', 'impact', 'celebrating', 'roundOver', 'matchOver'];
  const BANANAS = ['normal', 'heavy', 'split'], RAD = Math.PI / 180;
  const PROP_TYPES = ['watertank', 'gastank', 'crane', 'crate', 'airship'];
  const IMPACT_TYPES = ['gorilla', 'building', 'ground', 'water', 'prop'];
  const PLOT_KINDS = ['building', 'park', 'plaza', 'landmark', 'yard'], STYLES = ['office', 'brick', 'deco', 'block', 'tower', 'warehouse'];
  const WEATHER = ['clear', 'cloudy', 'rain', 'fog'];
  // floors/outer: storeys near the centre and at the edge; size: cells per side; open: share of each plot kind.
  const DISTRICTS = {
    downtown: { name: 'Innenstadt', floors: [8, 18], outer: [6, 15], size: [6, 8], spawn: [12, 20], open: { park: .07, plaza: .05, yard: .03 }, styles: ['tower', 'office', 'office', 'deco'], colors: [0, 2, 2, 3], weather: ['clear', 'cloudy', 'rain', 'fog'], avenues: [2, 1], props: { watertank: 5, gastank: 1, crate: 2 }, landmark: { style: 'deco', size: 6, floors: [22, 27] } },
    harbor: { name: 'Hafenviertel', floors: [3, 9], outer: [2, 6], size: [6, 8], spawn: [9, 15], open: { park: .05, plaza: .04, yard: .18 }, styles: ['warehouse', 'warehouse', 'warehouse', 'brick', 'block'], colors: [1, 1, 3, 4], weather: ['clear', 'cloudy', 'fog', 'fog', 'rain'], avenues: [3, 1], props: { watertank: 2, gastank: 4, crate: 2 }, landmark: { style: 'tower', size: 4, floors: [13, 17] } },
    oldtown: { name: 'Altstadt', floors: [4, 9], outer: [3, 7], size: [4, 7], spawn: [9, 13], open: { park: .06, plaza: .09, yard: 0 }, styles: ['brick', 'brick', 'brick', 'deco'], colors: [1, 1, 4, 0], weather: ['clear', 'clear', 'cloudy', 'rain'], avenues: [1, 0], props: { watertank: 3, gastank: 1, crate: 2 }, landmark: { style: 'brick', size: 5, floors: [15, 19] } },
    garden: { name: 'Gartenstadt', floors: [5, 14], outer: [3, 9], size: [5, 7], spawn: [10, 16], open: { park: .3, plaza: .05, yard: .02 }, styles: ['block', 'block', 'office', 'brick'], colors: [0, 4, 4, 1], weather: ['clear', 'clear', 'cloudy', 'rain'], avenues: [2, 2], props: { watertank: 2, gastank: 1, crate: 2 }, landmark: { style: 'tower', size: 5, floors: [15, 20] } },
    industrial: { name: 'Industriegebiet', floors: [3, 12], outer: [2, 8], size: [5, 8], spawn: [9, 16], open: { park: .04, plaza: .02, yard: .17 }, styles: ['warehouse', 'warehouse', 'brick', 'block'], colors: [3, 3, 2, 1], weather: ['cloudy', 'cloudy', 'fog', 'rain', 'clear'], avenues: [1, 1], props: { watertank: 3, gastank: 5, crate: 2 }, landmark: { style: 'warehouse', size: 5, floors: [18, 23] } }
  };
  // spread: standard deviation of the first throw in metres; learn: factor per throw; floor: what remains.
  const CPU = {
    easy: { spread: 90, learn: .86, floor: 30, careless: .25, special: .25 },
    medium: { spread: 62, learn: .66, floor: 15, careless: .1, special: .4 },
    hard: { spread: 34, learn: .5, floor: 7, careless: 0, special: .5 }
  };
  const NONE = [];
  const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
  const wrapDegrees = d => ((d + 540) % 360 + 360) % 360 - 180;
  const round1 = n => Math.round(n * 10) / 10;
  function launchVector(player, angle, power, direction = 0) {
    const elevation = angle * RAD, heading = (direction + player * 180) * RAD;
    return { vx: Math.cos(elevation) * Math.cos(heading) * power, vy: Math.sin(elevation) * power, vz: Math.cos(elevation) * Math.sin(heading) * power };
  }
  // Heavy bananas carry their own windScale; callers always pass the wind of the round.
  function pointAt(s, t, wind, gravity, windZ = 0) {
    const w = (s.windScale ?? 1) / 10 * t * t;
    return { x: s.startX + SCALE * (s.vx * t + wind * w), y: s.startY + SCALE * (s.vy * t - gravity / 2 * t * t), z: s.startZ + SCALE * (s.vz * t + windZ * w) };
  }
  const cellIndex = (b, x, y, z) => x + b.nx * (z + b.nz * y);
  function occupied(b, x, y, z) {
    return x >= 0 && x < b.nx && y >= 0 && y < b.ny && z >= 0 && z < b.nz && !b.removed.has(cellIndex(b, x, y, z));
  }
  const backwards = angle => Math.cos(angle * RAD) < -1e-8;
  function facingHeading(player, angle, direction) {
    // Overhead/backward elevations also turn the body toward the actual horizontal throw.
    return (direction + player * 180 + (backwards(angle) ? 180 : 0)) * RAD;
  }
  const boundsCache = new WeakMap();
  function cityBounds(game) {
    let bounds = boundsCache.get(game.plots);
    if (!bounds || bounds.count !== game.plots.length) {
      const xs = game.plots.map(p => p.x), zs = game.plots.map(p => p.z);
      bounds = { count: xs.length, left: Math.min(...xs) - 36, right: Math.max(...xs) + 108, back: Math.min(...zs) - 36, front: Math.max(...zs) + 108, shore: Math.max(...zs) + 135 };
      boundsCache.set(game.plots, bounds);
    }
    const { left, right, back, front, shore } = bounds;
    return { left, right, back, front, shore };
  }
  /* Ground plan of the buildings in CELL-sized bins: which building may be at x/z? 0 none, -1 several. */
  const planCache = new WeakMap();
  function groundPlan(buildings) {
    let plan = planCache.get(buildings);
    if (plan && plan.count === buildings.length) return plan;
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity, top = 0;
    for (const b of buildings) { x0 = Math.min(x0, b.x); z0 = Math.min(z0, b.z); x1 = Math.max(x1, b.x + b.width); z1 = Math.max(z1, b.z + b.depth); top = Math.max(top, b.height); }
    const w = buildings.length ? Math.ceil((x1 - x0) / CELL) : 0, d = buildings.length ? Math.ceil((z1 - z0) / CELL) : 0;
    plan = { count: buildings.length, x0, z0, w, d, top, bins: new Int16Array(w * d), roofs: new Float32Array(w * d),
      // Quick test: is there a building below or around this point at all?
      over: (x, y, z) => { const bx = Math.floor((x - x0) / CELL), bz = Math.floor((z - z0) / CELL); return bx >= 0 && bz >= 0 && bx < w && bz < d && y < plan.roofs[bz * w + bx]; } };
    buildings.forEach((b, i) => {
      for (let z = Math.floor((b.z - z0) / CELL); z < Math.ceil((b.z + b.depth - z0) / CELL); z++)
        for (let x = Math.floor((b.x - x0) / CELL); x < Math.ceil((b.x + b.width - x0) / CELL); x++) { const k = z * w + x; plan.bins[k] = plan.bins[k] ? -1 : i + 1; plan.roofs[k] = Math.max(plan.roofs[k], b.height); }
    });
    planCache.set(buildings, plan);
    return plan;
  }
  // Shared by rendering and collision.
  function sunPosition(game) {
    const hours=[15,6,12,18.5,9], index=((game.round-1)%hours.length+hours.length)%hours.length;
    const hour=Number.isFinite(game.dayHour)?game.dayHour:hours[index]+((game.plots[0]?.seed||0)%101/100-.5)*.6;
    const a=hour>=5.5&&hour<=19?(hour-5.5)/13.5*Math.PI:Math.PI+((hour<5.5?hour+24:hour)-19)/10.5*Math.PI;
    const bounds=cityBounds(game);
    return {x:-Math.cos(a)*680,y:65+Math.sin(a)*620,z:(bounds.back+bounds.front)/2-Math.cos(a)*850,radius:SUN.radius,hour};
  }
  function windsockSites(game) {
    const sites = [], props = (game.props || []).filter(p => p.building !== undefined);
    const [leftGorilla, rightGorilla] = [...game.gorillas].sort((a, b) => a.x - b.x);
    for (const b of game.buildings) {
      // The spawn roofs remain reserved even after their gorilla has been hit.
      if (b.player !== undefined || game.gorillas.some(g => g.x >= b.x && g.x <= b.x + b.width && g.z >= b.z && g.z <= b.z + b.depth)) continue;
      let site;
      for (let y = b.ny - 1; y >= 0 && !site; y--) {
        // Prefer a corner, away from a gorilla in the roof's centre and clear of tanks and crates.
        for (let z = 0; z < b.nz && !site; z++) for (let x = 0; x < b.nx; x++) {
          const cx = (x + 1) % b.nx, cz = (z + 1) % b.nz;
          if (!occupied(b, cx, y, cz)) continue;
          const at = { x: b.x + (cx + .5) * CELL, y: (y + 1) * CELL, z: b.z + (cz + .5) * CELL };
          if (props.some(p => Math.hypot(p.x - at.x, p.z - at.z) < p.r + 3 && Math.abs(p.y - at.y) < 20)) continue;
          site = at; break;
        }
      }
      if (site) sites.push({ ...site, building: b });
    }
    const between = sites.filter(s => s.x > leftGorilla.x && s.x < rightGorilla.x);
    const lineZ = x => leftGorilla.z + (rightGorilla.z - leftGorilla.z) * (x - leftGorilla.x) / (rightGorilla.x - leftGorilla.x);
    between.sort((a, b) => (b.y - Math.abs(b.z - lineZ(b.x)) * .25) - (a.y - Math.abs(a.z - lineZ(a.x)) * .25) || a.x - b.x);
    sites.sort((a, b) => b.y - a.y || a.x - b.x || a.z - b.z);
    const first = between[0] || sites[0];
    const second = sites.find(s => s.building !== first?.building);
    const bounds = cityBounds(game);
    return [[first, 'flag'], [second, 'windsock']].filter(([site]) => site).map(([site, type]) => ({ x: site.x, y: site.y, z: site.z, scale: .9, type })).concat(
      ...[.16, .76].map((t, i) => ({ x: bounds.left + (bounds.right - bounds.left) * t, y: 1, z: bounds.shore + 21, scale: 1, type: i ? 'flag' : 'windsock' })));
  }
  function windPose(wind, windZ) {
    const speed = Math.hypot(wind, windZ);
    return { x: speed ? wind / speed : 0, z: speed ? windZ / speed : 0, extension: Math.min(1, speed / 14), speed };
  }
  /* Distance from a point to a prop's solid volume, 0 inside. swept: a crane blocks its whole turning circle. */
  function propDistance(p, x, y, z, swept = false) {
    const dx = x - p.x, dz = z - p.z, flat = Math.hypot(dx, dz);
    if (p.type === 'airship') return Math.max(0, Math.hypot(flat, y - p.y) - p.r);
    const box = (over, lo, hi) => Math.hypot(Math.max(0, over), Math.max(0, lo - y, y - hi));
    const body = box(flat - p.r, p.y, p.y + p.h);
    if (p.type !== 'crane') return body;
    if (swept) return Math.min(body, box(flat - p.jib, p.y + p.h - 3, p.y + p.h + 4));
    const along = Math.cos(p.angle) * dx + Math.sin(p.angle) * dz, side = Math.abs(Math.sin(p.angle) * dx - Math.cos(p.angle) * dz);
    return Math.min(body, box(Math.hypot(Math.max(0, along - p.jib, -p.jib * .3 - along), Math.max(0, side - 3)), p.y + p.h - 3, p.y + p.h + 4));
  }
  const propReach = p => p.type === 'crane' ? p.jib + 5 : p.r + 5;
  function nearProp(p, a, b) {
    const reach = propReach(p), lo = p.type === 'airship' ? p.y - p.r : p.y, hi = p.type === 'airship' ? p.y + p.r : p.y + p.h + 4;
    return Math.max(a.x, b.x) >= p.x - reach && Math.min(a.x, b.x) <= p.x + reach && Math.max(a.z, b.z) >= p.z - reach && Math.min(a.z, b.z) <= p.z + reach && Math.max(a.y, b.y) >= lo - 2 && Math.min(a.y, b.y) <= hi + 2;
  }
  /* Structural check of one building: returns the cell indices that can no longer stand. */
  function unsupported(b) {
    const floor = b.nx * b.nz, total = floor * b.ny, solid = new Uint8Array(total), levels = [];
    for (let i = 0; i < total; i++) solid[i] = b.removed.has(i) ? 0 : 1;
    for (let y = 0; y < b.ny; y++) {
      const l = { n: 0, x: 0, z: 0, x0: b.nx, x1: 0, z0: b.nz, z1: 0 };
      for (let z = 0; z < b.nz; z++) for (let x = 0; x < b.nx; x++) if (solid[y * floor + z * b.nx + x]) {
        l.n++; l.x += x + .5; l.z += z + .5; l.x0 = Math.min(l.x0, x); l.x1 = Math.max(l.x1, x + 1); l.z0 = Math.min(l.z0, z); l.z1 = Math.max(l.z1, z + 1);
      }
      levels.push(l);
    }
    // A storey fails when too little of it carries the load, or when the mass above leans past what is left.
    let n = 0, sx = 0, sz = 0, widest = 0, cut = b.ny;
    for (let y = b.ny - 1; y >= 0; y--) {
      const l = levels[y];
      if (n && l.n && (l.n < widest * .4 || sx / n < l.x0 || sx / n > l.x1 || sz / n < l.z0 || sz / n > l.z1)) cut = y;
      n += l.n; sx += l.x; sz += l.z; widest = Math.max(widest, l.n);
    }
    const seen = new Uint8Array(total), stack = [];
    for (let i = 0; i < floor; i++) if (solid[i]) { seen[i] = 1; stack.push(i); }
    const visit = i => { if (solid[i] && !seen[i] && Math.floor(i / floor) <= cut) { seen[i] = 1; stack.push(i); } };
    while (stack.length) {
      const i = stack.pop(), y = Math.floor(i / floor), z = Math.floor((i - y * floor) / b.nx), x = i % b.nx;
      if (x) visit(i - 1); if (x < b.nx - 1) visit(i + 1);
      if (z) visit(i - b.nx); if (z < b.nz - 1) visit(i + b.nx);
      if (y) visit(i - floor); if (y < b.ny - 1) visit(i + floor);
    }
    const loose = [];
    for (let i = 0; i < total; i++) if (solid[i] && !seen[i]) loose.push(i);
    return loose;
  }
  class Game3D extends base.Game {
    reset(options = this.options || {}) {
      const { replay, trace, follow, cpu } = options;
      super.reset(options);
      Object.assign(this.options, { replay: replay !== false, trace: trace !== false, cpu: Object.hasOwn(CPU, cpu ?? '') ? cpu : null });
      if (typeof follow === 'boolean') this.options.follow = follow;
    }
    setDayHour(hour) {
      if(!Number.isFinite(hour))return false;
      this.dayHour=Math.max(0,Math.min(287/12,hour));return true;
    }
    randomizeDaylight(random=Math.random) {
      // Separate from gameplay RNG; new rounds choose daylight, manual selection allows night.
      const previous=Math.round(this.dayHour*12),sample=Math.max(0,Math.min(.999999,random()));
      let slot=66+Math.floor(sample*163);
      if(slot===previous)slot=66+(slot-66+1)%163;
      this.dayHour=slot/12;
    }
    pick(list) { return list[Math.min(list.length - 1, Math.floor(this.random() * list.length))]; }
    emit(type, x, y, z, extra = {}) {
      this.events.push({ id: ++this.eventId, type, x, y, z, ...extra });
      if (this.events.length > 40) this.events.shift();
    }

    /* ---------- City ---------- */
    newRound() {
      this.randomizeDaylight();
      this.round++; this.phase = 'aiming'; this.winner = null; this.winReason = null;
      this.shot = null; this.shots = []; this.landed = []; this.impact = null; this.impacts = []; this.collapses = [];
      this.sunHit = false; this.lastEvent = 'start'; this.celebrationAge = 0; this.accumulator = 0; this.aim = null;
      this.ammo = [0, 1].map(() => ({ heavy: 1, split: 1 })); this.throws = [0, 0]; this.history = [null, null]; this.events = []; this.eventId ??= 0;
      this.mode = '3d'; this.revision = (this.revision || 0) + 1;
      const id = this.pick(Object.keys(DISTRICTS).filter(d => d !== this.district?.id));
      this.district = { id, name: DISTRICTS[id].name }; this.weather = this.pick(DISTRICTS[id].weather);
      // Regenerate until both sides have a comfortable integer solution; later attempts grow more lenient.
      for (let attempt = 0; attempt < 30; attempt++) {
        this.buildCity(DISTRICTS[id], attempt);
        // In thin gravity one power step moves the landing point further than a gorilla is wide.
        const wanted = attempt < 8 && this.options.gravity >= 5 ? 2 : 1;
        if ([0, 1].every(player => this.hitWindow(player, wanted) >= wanted)) break;
      }
    }
    buildCity(district, attempt = 0) {
      this.craters = []; this.buildings = []; this.plots = []; this.props = [];
      const axis = (count, avenues, centre) => {
        const gaps = Array(count - 1).fill(94);
        for (let i = this.integer(Math.max(1, avenues - 1), avenues + 1); i > 0; i--) gaps[this.integer(1, count - 3)] = this.pick([118, 130]);
        const at = [0]; for (const gap of gaps) at.push(at.at(-1) + gap);
        const shift = Math.round(centre - (at.at(-1) + LOT) / 2); return at.map(v => v + shift);
      };
      const xs = axis(10, district.avenues[0], 0), zs = axis(8, district.avenues[1], 6);
      const starts = [];
      for (let a = 1; a < 6; a++) for (let b = a + 3; b < 9; b++) for (let r = 1; r < 7; r++) for (let q = 1; q < 7; q++) {
        const distance = Math.hypot(xs[b] - xs[a], zs[q] - zs[r]);
        if (distance >= 385 && distance <= 690) starts.push([[a, r], [b, q]]);
      }
      const start = this.pick(starts), key = (c, r) => r * 10 + c, spawnKeys = start.map(([c, r]) => key(c, r));
      // Drift grows with flight time, so thin gravity gets proportionally gentler wind.
      const breeze = Math.min(1, this.options.gravity / 4.9), windiest = Math.max(1, Math.round(12 * breeze)), sideways = Math.max(1, Math.round(8 * breeze));
      this.wind = this.integer(-windiest, windiest); this.windZ = this.integer(-sideways, sideways);
      if (attempt > 10) { this.wind = Math.round(this.wind / 3); this.windZ = Math.round(this.windZ / 3); }
      // Obstacle strength: which direct throws it is meant to stop (0 = open line).
      const roll = attempt > 16 ? 0 : this.random(), strength = roll < .28 ? 0 : roll < .45 ? 30 : roll < .86 ? 45 : 60;
      let spawnRange = district.spawn;
      if (strength >= 45) spawnRange = [9, Math.min(spawnRange[1], strength === 60 ? 11 : 15)];
      const lots = [];
      for (let r = 0; r < 8; r++) for (let c = 0; c < 10; c++) lots.push({ c, r, x: xs[c], z: zs[r], kind: 'building', key: key(c, r), seed: this.integer(0, 100000) });
      const spawns = spawnKeys.map(k => lots[k]), [A, B] = spawns, dx = B.x - A.x, dz = B.z - A.z, length = Math.hypot(dx, dz);
      const line = lots.filter(p => !spawnKeys.includes(p.key)).map(p => ({ p, t: ((p.x - A.x) * dx + (p.z - A.z) * dz) / length / length, off: Math.abs((p.x - A.x) * dz - (p.z - A.z) * dx) / length })).filter(o => o.t > .1 && o.t < .9);
      const blockers = line.filter(o => o.off < 22); if (!blockers.length) blockers.push([...line].sort((a, b) => a.off - b.off)[0]);
      const spawnHeight = this.integer(...spawnRange);
      this.gorillas = spawns.map((p, player) => {
        const ny = clamp(player ? spawnHeight + this.integer(-4, 4) : spawnHeight, ...spawnRange);
        const b = this.addBuilding(p, district, { nx: this.integer(6, 8), nz: this.integer(6, 8), ny, plain: true }); b.player = player;
        return { x: b.x + b.width / 2, y: b.height, z: b.z + b.depth / 2, alive: true, fall: null };
      });
      this.gorillas.forEach((g, player) => { g.heading = this.opponentHeading(player); });
      let obstacle = null;
      if (strength) {
        const options = blockers.map(({ p }) => ({ p, ny: this.floorsToBlock(p, strength) }));
        const feasible = options.filter(o => o.ny <= MAX_FLOORS), best = feasible.length ? this.pick(feasible) : options.sort((a, b) => a.ny - b.ny)[0];
        obstacle = best.p;
        this.addBuilding(obstacle, district, { nx: 8, nz: 8, ny: clamp(best.ny, 8, MAX_FLOORS), style: 'tower', plain: true });
      }
      // The remaining plots: a landmark, yards, parks and plazas in the district's own proportion.
      const free = lots.filter(p => !spawnKeys.includes(p.key) && p !== obstacle), inner = free.filter(p => p.c > 0 && p.c < 9 && p.r > 0 && p.r < 7);
      const offLine = inner.filter(p => !line.some(o => o.p === p && o.off < 60));
      this.pick(offLine.length ? offLine : inner).kind = 'landmark';
      for (const p of free) if (p.kind === 'building') {
        const v = this.random(), { park, plaza, yard } = district.open;
        p.kind = v < park ? 'park' : v < park + plaza ? 'plaza' : v < park + plaza + yard ? 'yard' : 'building';
      }
      for (const [kind, least] of [['park', 2], ['plaza', 1], ['yard', district.open.yard > .1 ? 3 : 1]]) {
        for (let guard = 0; guard < 40 && free.filter(p => p.kind === kind).length < least; guard++) { const p = this.pick(free); if (p.kind === 'building') p.kind = kind; }
      }
      for (const p of free) {
        if (p.kind === 'landmark') {
          const { size, floors, style } = district.landmark;
          this.addBuilding(p, district, { nx: size, nz: size, ny: this.integer(...floors), style, plain: true }).landmark = this.district.id;
        } else if (p.kind === 'building') this.addBuilding(p, district, { ny: this.integer(...(p.c < 2 || p.c > 7 || p.r < 2 || p.r > 5 ? district.outer : district.floors)) });
      }
      this.plots = lots.map(({ x, z, seed, kind }) => ({ x, z, kind, seed }));
      this.addProps(district, lots.filter(p => p.kind === 'yard'), line);
    }
    addBuilding(plot, district, { nx = this.integer(...district.size), nz = this.integer(...district.size), ny, style = this.pick(district.styles), plain = false }) {
      if (style === 'warehouse' && !plain) { nx = Math.max(nx, 7); ny = Math.min(ny, 6); }
      const b = { x: plot.x + (LOT - nx * CELL) / 2, z: plot.z + (LOT - nz * CELL) / 2, nx, ny, nz, width: nx * CELL, depth: nz * CELL, height: ny * CELL, color: this.pick(district.colors), seed: plot.seed, style, removed0: [], removed: null };
      const carve = (from, open) => { for (let y = from; y < ny; y++) for (let z = 0; z < nz; z++) for (let x = 0; x < nx; x++) if (open(x, z)) b.removed0.push(cellIndex(b, x, y, z)); };
      // Architecture only ever narrows upwards, so an undamaged building always stands.
      const ring = inset => (x, z) => x < inset || z < inset || x >= nx - inset || z >= nz - inset;
      if (!plain && ['tower', 'deco', 'office'].includes(style) && ny >= 9 && Math.min(nx, nz) >= 5) {
        const first = Math.round(ny * (style === 'deco' ? .55 : style === 'tower' ? .35 : .75));
        if (style === 'deco' && Math.min(nx, nz) >= 7) { const second = Math.round(ny * .8); carve(first, (x, z) => ring(1)(x, z)); carve(second, (x, z) => !ring(1)(x, z) && ring(2)(x, z)); }
        else if (style !== 'office' || plot.seed % 2) carve(first, ring(1));
      } else if (!plain && ['block', 'brick'].includes(style) && Math.min(nx, nz) >= 6 && plot.seed % 3) {
        const w = nx >> 1, d = nz >> 1, right = plot.seed % 2, front = plot.seed % 5 > 2;
        carve(plot.seed % 3 === 1 ? 0 : ny >> 1, (x, z) => (right ? x >= w + 1 : x < w - 1) && (front ? z >= d + 1 : z < d - 1));
      }
      b.removed = new Set(b.removed0); this.buildings.push(b); return b;
    }
    // Storeys a building on this plot needs to stop both players' direct throws at the given elevation.
    floorsToBlock(plot, angle) {
      let floors = 0;
      for (let player = 0; player < 2; player++) {
        const s = this.solve(player, angle); if (!s) continue;
        const g = this.gorillas[player], shot = { startX: g.x, startY: g.y + 34, startZ: g.z, ...this.launchVelocity(player, s.angle, s.power, s.direction) };
        let lowest = Infinity;
        for (let i = 1; i < 60; i++) {
          const p = pointAt(shot, s.time * i / 60, this.wind, this.options.gravity, this.windZ);
          if (Math.abs(p.x - plot.x - LOT / 2) < 30 && Math.abs(p.z - plot.z - LOT / 2) < 30) lowest = Math.min(lowest, p.y);
        }
        floors = Math.max(floors, lowest === Infinity ? 99 : Math.floor(lowest / CELL) + 2);
      }
      return floors;
    }
    addProps(district, yards, line) {
      const add = prop => { this.props.push({ id: this.props.length + 1, alive: true, ...prop }); return this.props.at(-1); };
      const between = (a, b) => a + this.random() * (b - a);
      yards.forEach((p, i) => {
        const x = p.x + LOT / 2, z = p.z + LOT / 2;
        if (i === 0 || i === 1 && this.random() < .5) {
          // The jib turns freely: above every roof (and gorilla) it can reach, or short enough to miss them.
          const cx = x + 10, cz = z + 10; let jib = this.integer(9, 13) * 8, h = 0;
          for (; jib >= 40; jib -= 8) {
            h = 8 * this.integer(15, 24);
            for (const b of this.buildings) {
              const gap = Math.hypot(Math.max(b.x - cx, 0, cx - b.x - b.width), Math.max(b.z - cz, 0, cz - b.z - b.depth));
              if (gap < jib + 6) h = Math.max(h, b.height + (b.player === undefined ? 24 : 52));
            }
            if (h <= 216) break;
          }
          add({ type: 'crane', x: cx, y: 0, z: cz, r: 3, h: Math.min(h, 216), angle: this.integer(0, 35) * 10 * RAD, jib: Math.max(jib, 40), step: this.pick([-50, -40, 40, 50]) * RAD });
        }
        if (i || district.open.yard > .1) for (let n = 0; n < (district.open.yard > .1 ? 2 : 1); n++) add({ type: 'gastank', x: x - 18, y: 0, z: z - 16 + n * 26, r: 8, h: 14 });
      });
      const roofs = this.buildings.map((b, building) => ({ b, building })).filter(({ b }) => b.player === undefined && b.ny >= 3 && !b.landmark);
      const place = (type, size, choice) => {
        for (let guard = 0; guard < 12 && choice.length; guard++) {
          const { b, building } = this.pick(choice); if (this.props.some(p => p.building === building)) continue;
          // Far corner of the topmost storey; the windsock keeps the near one.
          for (let z = b.nz - 2; z > 0; z--) for (let x = b.nx - 2; x > 0; x--) if (occupied(b, x, b.ny - 1, z) && occupied(b, x + 1, b.ny - 1, z) === occupied(b, b.nx - 1, b.ny - 1, 1)) {
            return add({ type, x: b.x + (x + .5) * CELL, y: b.height, z: b.z + (z + .5) * CELL, ...size, building });
          }
        }
      };
      const { watertank, gastank, crate } = district.props;
      // Crates lie near the line of fire, so they tempt without demanding a detour.
      const tempting = roofs.filter(({ b }) => line.some(o => o.off < 150 && Math.abs(o.p.x - b.x) < LOT && Math.abs(o.p.z - b.z) < LOT && b.x >= o.p.x && b.z >= o.p.z));
      for (let i = 0; i < crate; i++) place('crate', { r: 5, h: 8, prize: this.pick(['heavy', 'split']) }, tempting.length ? tempting : roofs);
      for (let i = this.integer(watertank - 1, watertank + 1); i > 0; i--) place('watertank', { r: 5, h: 14 }, roofs.filter(({ b }) => b.ny >= 5));
      for (let i = this.integer(gastank - 1, gastank); i > 0; i--) place('gastank', { r: 5, h: 10 }, roofs);
      // Now and then both gorillas share their roof with a gas bottle in the rear corner.
      if (this.random() < .25) this.gorillas.forEach((g, player) => {
        const building = this.buildings.findIndex(b => b.player === player), b = this.buildings[building];
        add({ type: 'gastank', x: player ? b.x + b.width - 5 : b.x + 5, y: b.height, z: b.z + 5, r: 4, h: 10, building });
      });
      if (this.random() < .35) { const dir = this.pick([-1, 1]); add({ type: 'airship', x: Math.round(between(-260, 260)), y: this.integer(290, 330), z: Math.round(between(-180, 200)), r: 20, h: 40, dx: dir * 60, dz: this.pick([-20, 0, 20]) }); }
    }

    /* ---------- Aiming ---------- */
    opponentHeading(player) {
      const a = this.gorillas[player], b = this.gorillas[1 - player];
      return Math.atan2(b.z - a.z, b.x - a.x);
    }
    // Zero degrees always points straight at the opponent; positive turns to the thrower's right.
    defaultDirection() { return 0; }
    throwHeading(player, angle, direction = 0) {
      return this.opponentHeading(player) + (direction + (backwards(angle) ? 180 : 0)) * RAD;
    }
    launchVelocity(player, angle, power, direction = 0) {
      const elevation = angle * RAD, heading = this.opponentHeading(player) + direction * RAD;
      return { vx: Math.cos(elevation) * Math.cos(heading) * power, vy: Math.sin(elevation) * power, vz: Math.cos(elevation) * Math.sin(heading) * power };
    }
    setAim(angle, direction) {
      if (this.phase !== 'aiming' || ![angle, direction].every(Number.isFinite) || angle < 0 || angle > 360 || Math.abs(direction) > 180) return;
      this.gorillas[this.turn].heading = this.throwHeading(this.turn, angle, direction);
      this.gorillas[1 - this.turn].heading = this.opponentHeading(1 - this.turn);
    }
    launch(player, angle, power, direction, type) {
      const g = this.gorillas[player], x = g.x, y = g.y + 34, z = g.z;
      return { startX: x, startY: y, startZ: z, x, y, z, ...this.launchVelocity(player, angle, power, direction), time: 0, ticks: 0, before: 0, type, windScale: type === 'heavy' ? .5 : 1, player, charged: false, sun: null, trail: [], path: [], stride: 4, closest: 1e9, near: false, cross: null };
    }
    fire(angle, power, direction = 0, type = 'normal') {
      if (this.phase !== 'aiming' || ![angle, power, direction].every(Number.isFinite) || angle < 0 || angle > 360 || power < 0 || power > 360 || direction < -180 || direction > 180) return false;
      const player = this.turn;
      if (!BANANAS.includes(type) || (type !== 'normal' && !(this.ammo[player][type] > 0))) return false;
      this.setAim(angle, direction);
      if (type !== 'normal') this.ammo[player][type]--;
      this.throws[player]++; this.lastShots[player] = { angle, power, direction, type }; this.sunHit = false;
      const g = this.gorillas[player], o = this.gorillas[1 - player], s = this.launch(player, angle, power, direction, type), sun = sunPosition(this);
      s.sun = { x: sun.x, y: sun.y, z: sun.z, radius: sun.radius };
      this.aim = { player, angle, power, direction, type, x: o.x, y: o.y + 14, z: o.z, heading: this.opponentHeading(player) };
      this.shot = s; this.shots = [s]; this.impacts = []; this.landed = []; this.accumulator = 0;
      this.phase = 'flying'; this.lastEvent = 'throw'; this.emit('throw', s.x, s.y, s.z, { player, banana: type });
      this.track(s);
      if (power < 2) { this.strike(s, { type: 'gorilla', player, x: g.x, y: g.y + 16, z: g.z }); this.endFlight(); }
      return true;
    }

    /* ---------- Collision ---------- */
    terrainAt(x, y, z) {
      const plan = groundPlan(this.buildings);
      if (!(y >= 0 && y < plan.top)) return 0;
      const bx = Math.floor((x - plan.x0) / CELL), bz = Math.floor((z - plan.z0) / CELL);
      if (!(bx >= 0 && bz >= 0 && bx < plan.w && bz < plan.d)) return 0;
      const k = plan.bins[bz * plan.w + bx]; if (!k) return 0;
      for (let i = k < 0 ? 0 : k - 1; i < (k < 0 ? this.buildings.length : k); i++) {
        const b = this.buildings[i];
        if (occupied(b, Math.floor((x - b.x) / CELL), Math.floor(y / CELL), Math.floor((z - b.z) / CELL))) return i + 1;
      }
      return 0;
    }
    gorillaAt(x, y, z, thrower, heading) {
      for (let player = 0; player < 2; player++) {
        const g = this.gorillas[player];
        if (!g.alive || y < g.y || y > g.y + 29 || Math.abs(x - g.x) > 18 || Math.abs(z - g.z) > 18) continue;
        // Rotate the collision query into the actor's own coordinates, matching its visible pose.
        const h = player === thrower ? heading : thrower === undefined ? g.heading ?? this.opponentHeading(player) : this.opponentHeading(player), dx = x - g.x, dz = z - g.z;
        const side = Math.abs(Math.sin(h) * dx - Math.cos(h) * dz), forward = Math.abs(Math.cos(h) * dx + Math.sin(h) * dz);
        if ((side <= 9 && forward <= 7) || (side <= 16 && forward <= 6 && y >= g.y + 3 && y <= g.y + 20)) return { type: 'gorilla', player, x, y, z };
      }
      return null;
    }
    propAt(x, y, z, props = this.props, swept = false) {
      for (const p of props) if (p.alive && propDistance(p, x, y, z, swept) <= 1) return { type: 'prop', prop: p.id, propType: p.type, x, y, z };
      return null;
    }
    surfaceAt(x, y, z) {
      const b = this.terrainAt(x, y, z);
      if (b) return { type: 'building', building: b - 1, x, y, z };
      if (y > 0) return null;
      if (z <= cityBounds(this).shore + 44) return { type: 'ground', x, y, z };
      return y <= -2 ? { type: 'water', x, y, z } : null;
    }
    collisionAt(x, y, z) { return this.gorillaAt(x, y, z) || this.propAt(x, y, z) || this.surfaceAt(x, y, z); }
    /* Moves one banana by exactly one tick. Returns null, {type:'out'} or the hit. Real throws and
       every prediction use this same function. simulated: {heading, swept} replaces the live pose. */
    advance(s, simulated) {
      const end = pointAt(s, (s.ticks + 1) * STEP, this.wind, this.options.gravity, this.windZ), low = Math.min(s.y, end.y);
      const plan = groundPlan(this.buildings);
      let props = NONE, actors = false;
      for (const g of this.gorillas) if (Math.abs(end.x - g.x) < 32 && Math.abs(end.z - g.z) < 32) actors = true;
      for (const p of this.props) {
        const reach = (p.type === 'crane' ? p.jib : p.r) + 20;
        if (Math.abs(end.x - p.x) < reach && Math.abs(end.z - p.z) < reach && p.alive && nearProp(p, s, end) && !(simulated?.swept && p.type === 'airship')) props = props.concat(p);
      }
      if (low <= plan.top || actors || props.length) {
        const steps = Math.max(1, Math.ceil(Math.hypot(end.x - s.x, end.y - s.y, end.z - s.z)));
        for (let i = 1; i <= steps; i++) {
          const x = s.x + (end.x - s.x) * i / steps, y = s.y + (end.y - s.y) * i / steps, z = s.z + (end.z - s.z) * i / steps;
          const hit = (actors ? this.gorillaAt(x, y, z, simulated ? s.player : undefined, simulated?.heading) : null) || (props.length ? this.propAt(x, y, z, props, simulated?.swept) : null) || (y <= 0 || plan.over(x, y, z) ? this.surfaceAt(x, y, z) : null);
          if (hit) { s.x = x; s.y = y; s.z = z; s.time = (s.ticks + i / steps) * STEP; return hit; }
        }
      }
      s.x = end.x; s.y = end.y; s.z = end.z; s.ticks++; s.time = s.ticks * STEP;
      const sun = s.sun;
      if (sun && !s.charged && sun.y > 0 && Math.hypot(s.x - sun.x, s.y - sun.y, s.z - sun.z) < sun.radius) s.charged = true;
      return Math.abs(s.x) > LIMIT || Math.abs(s.z) > LIMIT || s.before + s.time > 160 ? { type: 'out' } : null;
    }
    // Where would this throw end right now? Nothing in the game changes.
    simulate(angle, power, direction = 0, type = 'normal', player = this.turn, swept = false) {
      if (power < 2) return { type: 'gorilla', player };
      const s = this.launch(player, angle, power, direction, type), pose = { heading: this.throwHeading(player, angle, direction), swept };
      for (;;) { const hit = this.advance(s, pose); if (hit) return hit; }
    }
    // Cheap preliminary test for the generator: does a building obviously stand in the way?
    obstructed(player, { angle, power, direction, time }) {
      const s = this.launch(player, angle, power, direction, 'normal'), top = groundPlan(this.buildings).top, steps = Math.ceil(time * power * SCALE / 6);
      for (let i = 1; i < steps; i++) { const p = pointAt(s, time * i / steps, this.wind, this.options.gravity, this.windZ); if (p.y < top && this.terrainAt(p.x, p.y, p.z)) return true; }
      return false;
    }

    /* ---------- Prediction ---------- */
    /* Exact power and direction for an elevation, ignoring the city. along/across shift the target in metres. */
    solve(player, angle, { along = 0, across = 0, type = 'normal' } = {}) {
      const g = this.gorillas[player], o = this.gorillas[1 - player], heading = this.opponentHeading(player), gravity = this.options.gravity, k = type === 'heavy' ? .05 : .1;
      const dx = (o.x - g.x + Math.cos(heading) * along - Math.sin(heading) * across) / SCALE, dz = (o.z - g.z + Math.sin(heading) * along + Math.cos(heading) * across) / SCALE, dy = (o.y + 14 - g.y - 34) / SCALE;
      const at = t => { const x = dx / t - this.wind * k * t, z = dz / t - this.windZ * k * t, y = dy / t + gravity / 2 * t, flat = Math.hypot(x, z); return { x, z, y, flat, angle: Math.atan2(y, flat) / RAD }; };
      const unit = Math.sqrt(2 * Math.hypot(dx, dz) / gravity) / 16;
      let lo = 0, hi = 0;
      for (let i = 1; i <= 160; i++) { if (at(i * unit).angle >= angle) { hi = i * unit; break; } lo = i * unit; }
      if (!hi || !lo) return null;
      for (let i = 0; i < 30; i++) { const mid = (lo + hi) / 2; if (at(mid).angle >= angle) hi = mid; else lo = mid; }
      const v = at(hi), power = Math.hypot(v.flat, v.y);
      return power > 360 ? null : { angle, power, direction: wrapDegrees((Math.atan2(v.z, v.x) - heading) / RAD), time: hi };
    }
    /* Best integer hit window over all elevations: 2 = at least two powers by two directions, 1 = a hit, 0 = none. */
    hitWindow(player, wanted = 2) {
      let best = 0;
      for (const angle of [60, 50, 67, 45, 55, 72, 40, 64, 76, 35, 70, 80, 30, 74, 83, 25, 78, 20, 85, 15, 47, 62]) {
        const s = this.solve(player, angle); if (!s || this.obstructed(player, s)) continue;
        const power = Math.round(s.power), direction = Math.round(s.direction), seen = new Map();
        const hits = (p, d) => { const k = p * 1000 + d; if (!seen.has(k)) { const r = this.simulate(angle, power + p, wrapDegrees(direction + d), 'normal', player, true); seen.set(k, r.type === 'gorilla' && r.player !== player); } return seen.get(k); };
        if (hits(0, 0)) {
          best = Math.max(best, 1); if (best >= wanted) return best;
          for (const p of [1, -1]) if (hits(p, 0)) for (const d of [1, -1]) if (hits(0, d) && hits(p, d)) return 2;
        } else if (wanted < 2) for (const p of [1, -1]) for (const d of [0, 1, -1]) if (hits(p, d)) return 1;
      }
      return best;
    }
    gauss() { return Math.sqrt(-2 * Math.log(1 - this.random() * .999999)) * Math.cos(2 * Math.PI * this.random()); }
    /* The computer sees the same city as the player. It knows a clear throw, but misjudges the target by a
       random error that shrinks with every throw of the round and tends to correct the last miss. */
    cpuShot(player = this.turn) {
      const skill = CPU[this.options.cpu] || CPU.medium, last = this.history[player], tries = this.throws[player];
      const spread = Math.max(skill.floor, skill.spread * skill.learn ** tries);
      let type = 'normal';
      const loaded = ['heavy', 'split'].filter(t => this.ammo[player][t] > 0);
      if (loaded.length && this.random() < skill.special) type = this.pick(loaded);
      const angles = [48, 55, 62, 68, 74], candidates = [];
      for (let i = angles.length - 1; i > 0; i--) { const j = this.integer(0, i); [angles[i], angles[j]] = [angles[j], angles[i]]; }
      const clear = angle => {
        const s = this.solve(player, angle, { type }); if (!s) return false;
        candidates.push(angle);
        const r = this.simulate(angle, Math.round(s.power), Math.round(s.direction), type, player);
        return r.type === 'gorilla' && r.player !== player;
      };
      const careless = this.random() < skill.careless;
      let angle = careless ? 45 : [...angles, 40, 78, 34, 82, 58, 71, 28, 85].find(clear) ?? candidates[0] ?? 60;
      let along = this.gauss() * spread, across = this.gauss() * spread * .55;
      if (last && last.miss > 0 && this.random() < .75) {
        // Bracket: whoever was long throws shorter next time, never the same mistake twice.
        if (along * last.along > 0) along = -along * .6;
        if (across * last.across > 0) across = -across * .6;
      }
      const s = this.solve(player, angle, { along, across, type }) || this.solve(player, angle, { type }) || { power: 70, direction: 0 };
      return { angle, power: clamp(Math.round(s.power), 5, 360), direction: clamp(Math.round(s.direction), -180, 180), type };
    }

    /* ---------- Damage ---------- */
    // Removes cells only; returns the affected building indices. blast() adds statics and chain reactions.
    destroy(x, y, z, radius = 14) {
      const touched = [];
      this.craters.push({ x, y, z, radius }); this.revision++;
      this.buildings.forEach((b, index) => {
        const lo = [Math.max(0, Math.floor((x - radius - b.x) / CELL)), Math.max(0, Math.floor((y - radius) / CELL)), Math.max(0, Math.floor((z - radius - b.z) / CELL))];
        const hi = [Math.min(b.nx - 1, Math.floor((x + radius - b.x) / CELL)), Math.min(b.ny - 1, Math.floor((y + radius) / CELL)), Math.min(b.nz - 1, Math.floor((z + radius - b.z) / CELL))];
        const before = b.removed.size;
        for (let cy = lo[1]; cy <= hi[1]; cy++) for (let cz = lo[2]; cz <= hi[2]; cz++) for (let cx = lo[0]; cx <= hi[0]; cx++) {
          if (Math.hypot(b.x + (cx + .5) * CELL - x, (cy + .5) * CELL - y, b.z + (cz + .5) * CELL - z) <= radius + CELL * .35) b.removed.add(cellIndex(b, cx, cy, cz));
        }
        if (b.removed.size > before) touched.push(index);
      });
      return touched;
    }
    // Highest level at or below the gorilla that carries at least half of its feet.
    supportHeight(g) {
      for (let level = Math.floor((g.y + .01) / CELL); level > 0; level--) {
        const y = level * CELL - .5; let feet = 0;
        for (const [dx, dz] of [[-3.5, -3.5], [3.5, -3.5], [-3.5, 3.5], [3.5, 3.5]]) if (this.terrainAt(g.x + dx, y, g.z + dz)) feet++;
        if (feet >= 2) return level * CELL;
      }
      return 0;
    }
    blast(x, y, z, radius, direct = null) {
      const stood = this.gorillas.map(g => g.alive && (g.fall || this.supportHeight(g) >= g.y - .5));
      const queue = [{ x, y, z, radius, delay: 0 }], touched = new Set();
      const trigger = (p, delay) => {
        if (!p.alive) return;
        p.alive = false; this.revision++;
        const at = [p.x, p.type === 'airship' ? p.y : p.y + p.h / 2, p.z], extra = { prop: p.id, delay, player: this.turn };
        if (p.type === 'crate') { this.ammo[this.turn][p.prize]++; extra.banana = p.prize; }
        if (p.type === 'airship') { this.ammo[this.turn].heavy++; this.ammo[this.turn].split++; }
        this.emit(p.type, ...at, extra);
        if (p.type === 'gastank') queue.push({ x: p.x, y: p.y + p.h / 2, z: p.z, radius: 24, delay, gas: true });
        if (p.type === 'watertank' && this.buildings[p.building]) {
          // The released water breaks through the two or three storeys below the tank.
          const b = this.buildings[p.building], top = Math.round(p.y / CELL) - 1;
          for (let cy = Math.max(0, top - 1 - p.id % 2); cy <= Math.min(top, b.ny - 1); cy++) for (let cz = 0; cz < b.nz; cz++) for (let cx = 0; cx < b.nx; cx++)
            if (Math.hypot(b.x + (cx + .5) * CELL - p.x, b.z + (cz + .5) * CELL - p.z) <= p.r + 7) b.removed.add(cellIndex(b, cx, cy, cz));
          touched.add(p.building);
        }
      };
      if (direct) trigger(direct, 0);
      while (queue.length || touched.size) {
        while (queue.length) {
          const e = queue.shift();
          for (const b of this.destroy(e.x, e.y, e.z, e.radius)) touched.add(b);
          this.emit('explosion', e.x, e.y, e.z, { radius: e.radius, delay: e.delay, gas: e.gas === true });
          for (const p of this.props) if (p.alive && propDistance(p, e.x, e.y, e.z) <= e.radius) trigger(p, e.delay + .15);
          // Burning gas is deadly at close range; the pressure wave of a banana alone is not.
          if (e.gas) this.gorillas.forEach((g, player) => { if (Math.hypot(g.x - e.x, g.y + 14 - e.y, g.z - e.z) <= e.radius + 8) this.kill(player, 'gas'); });
        }
        for (const index of touched) this.settle(index);
        touched.clear();
        for (const p of this.props) if (p.alive && p.building !== undefined && !this.terrainAt(p.x, p.y - .5, p.z)) trigger(p, .3);
      }
      this.gorillas.forEach((g, player) => {
        if (!g.alive || !stood[player]) return;
        const to = this.supportHeight(g); if (to >= g.y - .5) return;
        if (g.fall) g.fall.to = Math.min(g.fall.to, to);
        else { g.fall = { from: g.y, to, age: 0, cause: this.impacts.length - 1 }; this.emit('fall', g.x, g.y, g.z, { player, from: g.y, to }); }
      });
    }
    settle(index) {
      const b = this.buildings[index], loose = unsupported(b); if (!loose.length) return;
      const cells = loose.map(i => {
        b.removed.add(i);
        const y = Math.floor(i / (b.nx * b.nz)), z = Math.floor(i / b.nx) % b.nz;
        return { x: b.x + (i % b.nx + .5) * CELL, y: (y + .5) * CELL, z: b.z + (z + .5) * CELL, color: b.color };
      });
      const mean = k => cells.reduce((sum, c) => sum + c[k], 0) / cells.length, at = [mean('x'), mean('y'), mean('z')];
      this.collapses.push({ building: index, cells, age: 0, x: at[0], y: at[1], z: at[2] });
      this.emit('collapse', ...at, { building: index, count: cells.length }); this.revision++;
    }
    kill(player, reason) {
      if (this.winner !== null || !this.gorillas[player].alive) return;
      this.gorillas[player].alive = false; this.gorillas[player].fall = null;
      this.winner = 1 - player; this.winReason = reason; this.scores[this.winner]++;
    }
    collide(hit, s = this.shot) {
      const k = this.options.gravity, w = (s?.windScale ?? 1) / 5;
      const energy = s ? ((s.vx + this.wind * w * s.time) ** 2 + (s.vy - k * s.time) ** 2 + (s.vz + this.windZ * w * s.time) ** 2) / 2 : 0;
      const radius = Math.min(52, (10 + 9 * energy / (energy + 3200)) * (s?.charged ? 1.6 : 1) * (s?.type === 'heavy' ? 1.7 : s?.type === 'split' ? .85 : 1) * (hit.type === 'gorilla' ? 1.5 : 1));
      this.impact = { ...hit, age: 0, radius, charged: s?.charged === true, banana: s?.type || 'normal' };
      this.impacts.push(this.impact); this.landed.push(s); this.lastEvent = hit.type;
      if (hit.type === 'gorilla') this.kill(hit.player, hit.player === this.turn ? 'self' : 'hit');
      if (hit.type === 'ground' || hit.type === 'water') this.emit(hit.type, hit.x, hit.y, hit.z, { radius });
      if (hit.type !== 'water') this.blast(hit.x, hit.y, hit.z, radius, hit.type === 'prop' ? this.props.find(p => p.id === hit.prop) : null);
    }

    /* ---------- Flight ---------- */
    strike(s, hit) {
      s.path.push({ x: round1(hit.x), y: round1(hit.y), z: round1(hit.z) }); s.done = true;
      this.shots = this.shots.filter(o => o !== s); s.x = hit.x; s.y = hit.y; s.z = hit.z;
      this.collide(hit, s); s.result = this.impacts.length - 1;
      this.keepResult(s);
    }
    // The throw is judged by the fragment that hit the opponent, otherwise by the middle one.
    keepResult(s) {
      const hit = s.result >= 0 ? this.impacts[s.result] : null, direct = hit?.type === 'gorilla' && hit.player !== this.aim?.player;
      if (!this.aim || !(direct || !s.fragment && !this.aim.direct)) return;
      const { heading, x, z } = this.aim, at = direct || !s.cross ? s : s.cross, dx = at.x - x, dz = at.z - z;
      const along = round1(Math.cos(heading) * dx + Math.sin(heading) * dz), across = round1(Math.cos(heading) * dz - Math.sin(heading) * dx);
      const { player, angle, power, direction, type } = this.aim; this.aim.direct = direct;
      this.history[player] = { angle, power, direction, type, path: s.path, impact: hit ? { x: hit.x, y: hit.y, z: hit.z, type: hit.type } : null, along, across, miss: direct ? 0 : round1(Math.hypot(along, across)) };
    }
    track(s) {
      if (s.ticks % 6 === 0) { s.trail.push({ x: s.x, y: s.y, z: s.z }); if (s.trail.length > 32) s.trail.shift(); }
      if (s.ticks % s.stride === 0) {
        s.path.push({ x: round1(s.x), y: round1(s.y), z: round1(s.z) });
        if (s.path.length > 78) { s.path = s.path.filter((_, i) => i % 2 === 0); s.stride *= 2; }
      }
      const distance = Math.hypot(s.x - this.aim.x, s.y - this.aim.y, s.z - this.aim.z);
      if (distance < s.closest) s.closest = distance;
      else if (!s.near && s.closest < 30 && distance > s.closest + 3) { s.near = true; this.emit('nearmiss', s.x, s.y, s.z, { player: 1 - this.aim.player, distance: round1(s.closest) }); }
    }
    split(s) {
      const w = s.windScale / 5 * s.time, vx = s.vx + this.wind * w, vz = s.vz + this.windZ * w, vy = s.vy - this.options.gravity * s.time;
      const parts = [0, -1, 1].map(fragment => {
        const c = Math.cos(fragment * 5 * RAD), n = Math.sin(fragment * 5 * RAD);
        return { ...s, startX: s.x, startY: s.y, startZ: s.z, vx: vx * c - vz * n, vy, vz: vx * n + vz * c, before: s.before + s.time, time: 0, ticks: 0, fragment, split: true, sun: { ...s.sun }, trail: fragment ? [] : s.trail, path: fragment ? [{ x: round1(s.x), y: round1(s.y), z: round1(s.z) }] : s.path };
      });
      this.shots.splice(this.shots.indexOf(s), 1, ...parts); this.shot = this.shots[0];
      this.emit('split', s.x, s.y, s.z, { player: s.player });
    }
    tick() {
      for (const s of [...this.shots]) {
        const charged = s.charged, height = s.y, hit = this.advance(s);
        if (s.charged && !charged) { this.sunHit = true; this.lastEvent = 'sun'; this.emit('sun', s.x, s.y, s.z, { player: s.player }); }
        if (!s.cross && height > this.aim.y && s.y <= this.aim.y) s.cross = { x: s.x, z: s.z };
        if (hit?.type === 'out') { this.shots = this.shots.filter(o => o !== s); s.path.push({ x: round1(s.x), y: round1(s.y), z: round1(s.z) }); this.keepResult(s); }
        else if (hit) this.strike(s, hit);
        else { this.track(s); if (s.type === 'split' && !s.split && s.vy <= this.options.gravity * s.time) this.split(s); }
        if (this.winner !== null) break;
      }
      this.fallBy(STEP / SPEED);
      if (this.winner !== null || !this.shots.length) this.endFlight(); else this.shot = this.shots[0];
    }
    fallBy(seconds) {
      this.gorillas.forEach((g, player) => {
        if (!g.fall) return;
        const f = g.fall; f.age += seconds; g.y = Math.max(f.to, f.from - FALL_G / 2 * f.age * f.age);
        if (g.y > f.to) return;
        g.fall = null; this.emit('land', g.x, g.y, g.z, { player, height: f.from - f.to });
        if (f.from - f.to >= DEADLY_FALL && this.winner === null) {
          this.kill(player, 'fall');
          if (this.impacts[f.cause]) { this.impact = this.impacts[f.cause]; if (this.phase === 'impact') this.shot = this.landed[f.cause]; }
        }
      });
    }
    endFlight() {
      this.shots = []; this.accumulator = 0;
      if (!this.impacts.length) { this.lastEvent = 'miss'; this.finishShot(); return; }
      this.phase = 'impact'; this.shot = this.landed[this.impacts.indexOf(this.impact)] || this.landed.at(-1);
    }
    finishShot() {
      super.finishShot(); this.shots = []; this.landed = []; this.aim = null;
      // Cranes and the airship move by a fixed step after every throw, so both players can plan for it.
      const { left, right, back, front } = cityBounds(this);
      for (const p of this.props) if (p.alive) {
        if (p.type === 'crane') p.angle = (p.angle + p.step) % (2 * Math.PI);
        if (p.type === 'airship') {
          if (p.x + p.dx < left + 60 || p.x + p.dx > right - 60) p.dx = -p.dx;
          if (p.z + p.dz < back + 60 || p.z + p.dz > front - 60) p.dz = -p.dz;
          p.x += p.dx; p.z += p.dz;
        }
      }
    }
    update(seconds) {
      if (!Number.isFinite(seconds) || seconds <= 0) return;
      for (const i of new Set([this.impact, ...this.impacts])) if (i) i.age += seconds;
      if (this.collapses.length) { for (const c of this.collapses) c.age += seconds; this.collapses = this.collapses.filter(c => c.age < 8); }
      if (this.phase === 'flying') {
        this.accumulator += Math.min(seconds, .1);
        while (this.phase === 'flying') {
          const fast = this.shots.every(s => s.y > 650) && !this.gorillas.some(g => g.fall), cost = STEP / (fast ? FAST : SPEED);
          if (this.accumulator < cost) break;
          this.accumulator -= cost; this.tick();
        }
      } else if (this.phase === 'impact') {
        this.fallBy(seconds);
        if (!this.gorillas.some(g => g.fall) && Math.min(...this.impacts.map(i => i.age)) >= (this.winner !== null ? .8 : .65)) this.finishShot();
      } else if (this.phase === 'celebrating') {
        this.celebrationAge += seconds;
        if (this.celebrationAge >= base.CELEBRATION_DURATION) this.phase = this.scores[this.winner] >= this.options.target ? 'matchOver' : 'roundOver';
      }
    }

    /* ---------- Session ---------- */
    snapshot() {
      const state = super.snapshot(); state.version = 4;
      state.buildings = this.buildings.map(b => ({ ...b, removed: [...b.removed] }));
      state.impactIndex = this.impacts.indexOf(this.impact);
      return JSON.parse(JSON.stringify(state));
    }
    restore(state) {
      try { if (!validState(state)) return false; } catch { return false; }
      const { version, impactIndex, ...copy } = JSON.parse(JSON.stringify(state));
      for (const key of STATE_KEYS) this[key] = copy[key];
      if (this.dayHour === undefined) this.dayHour = sunPosition(this).hour;
      for (const key of ['replay', 'trace']) this.options[key] = this.options[key] !== false;
      this.buildings.forEach(b => { b.removed = new Set(b.removed); });
      // Re-link objects that the rules share by identity.
      if (this.shots.length) this.shot = this.shots[0];
      if (impactIndex >= 0) this.impact = this.impacts[impactIndex];
      return true;
    }
  }
  const STATE_KEYS = ['options', 'scores', 'turn', 'round', 'lastShots', 'phase', 'shot', 'shots', 'landed', 'impact', 'impacts', 'winner', 'winReason', 'sunHit', 'lastEvent', 'celebrationAge', 'accumulator', 'aim', 'buildings', 'gorillas', 'props', 'ammo', 'throws', 'history', 'events', 'eventId', 'collapses', 'district', 'weather', 'wind', 'windZ', 'plots', 'craters', 'revision', 'dayHour', 'mode'];
  const finite = (o, keys) => Boolean(o) && keys.every(k => Number.isFinite(o[k]));
  function validState(state) {
    if (!state || state.version !== 4 || state.mode !== '3d' || !phases.includes(state.phase)) return false;
    const point = p => finite(p, ['x', 'y', 'z']), list = (a, max, test) => Array.isArray(a) && a.length <= max && a.every(test), pair = (a, test) => Array.isArray(a) && a.length === 2 && a.every(test);
    const count = n => Number.isInteger(n) && n >= 0, o = state.options;
    if (!o || !pair(o.names, n => typeof n === 'string') || !finite(o, ['gravity', 'target']) || o.gravity < .5 || o.gravity > 30 || !Number.isInteger(o.target) || o.target < 1 || o.target > 99 || !(o.cpu === null || Object.hasOwn(CPU, o.cpu))) return false;
    if (!pair(state.scores, count) || ![0, 1].includes(state.turn) || ![null, 0, 1].includes(state.winner) || ![null, 'hit', 'fall', 'self', 'gas'].includes(state.winReason) || !finite(state, ['wind', 'windZ', 'round', 'celebrationAge', 'revision', 'accumulator', 'eventId']) || state.dayHour !== undefined && !(state.dayHour >= 0 && state.dayHour <= 287 / 12)) return false;
    if (!pair(state.gorillas, g => finite(g, ['x', 'y', 'z', 'heading']) && typeof g.alive === 'boolean' && (!g.fall || finite(g.fall, ['from', 'to', 'age', 'cause'])))) return false;
    if (!list(state.buildings, 80, b => {
      const cell = v => Number.isInteger(v) && v >= 0 && v < b.nx * b.ny * b.nz;
      return finite(b, ['x', 'z', 'nx', 'ny', 'nz', 'width', 'height', 'depth', 'seed', 'color']) && ['nx', 'ny', 'nz'].every(k => Number.isInteger(b[k]) && b[k] > 0 && b[k] <= MAX_FLOORS) && b.width === b.nx * CELL && b.height === b.ny * CELL && b.depth === b.nz * CELL && Number.isInteger(b.color) && b.color >= 0 && b.color <= 4 && STYLES.includes(b.style) && list(b.removed, 32768, cell) && list(b.removed0, 32768, cell);
    })) return false;
    if (!list(state.plots, 80, p => finite(p, ['x', 'z', 'seed']) && PLOT_KINDS.includes(p.kind)) || state.plots.length !== 80 || !list(state.craters, 5000, c => point(c) && Number.isFinite(c.radius) && c.radius > 0)) return false;
    if (!list(state.props, 100, p => point(p) && finite(p, ['id', 'r', 'h']) && PROP_TYPES.includes(p.type) && typeof p.alive === 'boolean' && (p.building === undefined || p.building in state.buildings) && (p.type !== 'crane' || finite(p, ['angle', 'jib', 'step'])) && (p.type !== 'airship' || finite(p, ['dx', 'dz'])) && (p.type !== 'crate' || ['heavy', 'split'].includes(p.prize)))) return false;
    if (!pair(state.ammo, a => a && count(a.heavy) && count(a.split)) || !pair(state.throws, count) || !Object.hasOwn(DISTRICTS, state.district?.id) || typeof state.district.name !== 'string' || !WEATHER.includes(state.weather)) return false;
    if (!pair(state.lastShots, s => !s || finite(s, ['angle', 'power', 'direction']) && BANANAS.includes(s.type))) return false;
    const shot = s => point(s) && finite(s, ['startX', 'startY', 'startZ', 'vx', 'vy', 'vz', 'time', 'ticks', 'before', 'windScale', 'stride', 'closest']) && s.stride >= 1 && BANANAS.includes(s.type) && (!s.sun || point(s.sun) && Number.isFinite(s.sun.radius)) && (!s.cross || finite(s.cross, ['x', 'z'])) && list(s.trail, 40, point) && list(s.path, 80, point);
    const impact = i => point(i) && finite(i, ['radius', 'age']) && IMPACT_TYPES.includes(i.type) && (i.type !== 'gorilla' || [0, 1].includes(i.player));
    if (state.shot && !shot(state.shot) || !list(state.shots, 3, shot) || !list(state.landed, 3, shot) || state.impact && !impact(state.impact) || !list(state.impacts, 3, impact)) return false;
    if (!pair(state.history, h => !h || finite(h, ['angle', 'power', 'direction', 'along', 'across', 'miss']) && list(h.path, 80, point) && (!h.impact || point(h.impact)))) return false;
    if (!list(state.events, 40, e => point(e) && Number.isInteger(e.id) && typeof e.type === 'string') || !list(state.collapses, 500, c => point(c) && Number.isFinite(c.age) && c.building in state.buildings && list(c.cells, 32768, point))) return false;
    if (state.phase === 'flying' && (!state.shots.length || !finite(state.aim, ['x', 'y', 'z', 'heading', 'player']))) return false;
    if (state.phase === 'impact' && (!state.impacts.length || state.landed.length !== state.impacts.length)) return false;
    if (['impact', 'celebrating', 'roundOver', 'matchOver'].includes(state.phase) && !state.impact) return false;
    return !(['celebrating', 'roundOver', 'matchOver'].includes(state.phase) && state.winner === null);
  }
  const api = { Game3D, CELL, SUN, DISTRICTS, sunPosition, launchVector, pointAt, occupied, cellIndex, facingHeading, cityBounds, windsockSites, windPose, propDistance };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Gorillas3D = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
