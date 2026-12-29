/* Spatial rules. Coordinates: X/Z are streets, Y is altitude. No rendering dependency. */
(function (root) {
  'use strict';
  const base = typeof module !== 'undefined' && module.exports ? require('./engine.js') : root.Gorillas;
  const CELL = 8, SCALE = 1.25, SUN = { x: 0, y: 270, z: -240, radius: 23 };
  // Flight is advanced in fixed ticks only, so the frame rate never decides about a hit.
  const STEP = 1 / 120, SPEED = 3, FAST = 30, LIMIT = 1000, LOT = 72, MAX_FLOORS = 32, DEADLY_FALL = 48, FALL_G = 200, LAUNCH = 34;
  const phases = ['aiming', 'jumping', 'flying', 'impact', 'erupting', 'celebrating', 'roundOver', 'matchOver'];
  const BANANAS = ['normal', 'heavy', 'split', 'bouncer'], SPECIALS = ['heavy', 'split', 'bouncer'], STOCK = [...SPECIALS, 'jump'], RAD = Math.PI / 180;
  // crater: size compared with a normal banana; wind: how much of the wind it feels; speed: launch speed for the same power;
  // arms: how far beside the body it still counts as a hit (a rubber ball slips past the hands).
  const BANANA = { normal: { crater: 1, wind: 1, speed: 1, arms: 16 }, heavy: { crater: 2.2, wind: .6, speed: .938, arms: 16 }, split: { crater: .6, wind: 1, speed: 1, arms: 21 }, bouncer: { crater: 1, wind: 1.25, speed: 1, arms: 12 } };
  // A jump reaches roofs at this distance (metres) and height difference. BIG: storeys that make a collapse a big one.
  // SHAKY: below this strength a house counts as clearly damaged.
  const JUMP = { from: 60, to: 170, height: 64 }, BIG = 2, RUINS = .9, CRACKS = .95, MAX_ARC = 90, SHAKY = .6;
  const LANDSCAPES = ['coast', 'mountains', 'river', 'island', 'plains'];
  // Surroundings that belong to one kind of city only and are never drawn by lot.
  const FAR_LANDS = ['desert', 'jungle', 'glacier'];
  // Width of the water in front of the city where the scenery has a far bank, up to its outermost bend.
  const FAR_BANK = { river: 280, mountains: 708, plains: 968, desert: 340, jungle: 240 };
  // FAN, REACH: the side pieces of a split banana leave by this angle and are this much slower or faster.
  // SPLINTER: how much the side pieces of a split banana rattle a house, compared with an equal crater.
  // ARMS: half width of a gorilla for a banana; the small pieces of a split one have to hit better.
  const ARMS = 16, PIECE = 9, BODY = 9, FAN = 1.4, REACH = .03, SPLINTER = .5, RESTITUTION = .65, WALL = .8, GRAZE = .1, WET = .6, SKIP = .6, HOP = 20, MAX_CHAIN = 4;
  const PROP_TYPES = ['watertank', 'gastank', 'crane', 'crate', 'airship'];
  const IMPACT_TYPES = ['gorilla', 'building', 'ground', 'water', 'prop'];
  const PLOT_KINDS = ['building', 'park', 'plaza', 'landmark', 'yard', 'water'], STYLES = ['office', 'brick', 'deco', 'block', 'tower', 'warehouse'];
  const FORMS = ['slab', 'stepped', 'twin', 'crown', 'chimney'], WEATHER = ['clear', 'cloudy', 'rain', 'fog', 'snow', 'storm', 'sand'], SLACK = ['rain', 'snow', 'storm'], WINTERS = 1 / 6, LAYOUTS = ['grid', 'canal', 'staggered', 'ring', 'boulevard'];
  const WIN_REASONS = ['hit', 'fall', 'self', 'gas', 'crushed', 'shootout'];
  // Canyon wind: [altitude, additional share of the wind above it]; half the wind blows below the first layer.
  const CANYON = [[120, .5], [220, .6]];
  /* High wind: above ALOFT metres a second wind blows that turns after every throw. Up to about 60 degrees a throw stays
     below it; a steep lob, which no house can stop, has to reckon with it anew each time. */
  const ALOFT = 380, ALOFT_SPEED = .85, SUMMIT = 230;
  /* Desert wind swells: share of its full strength for every pair of turns. CANOPY: height of the treetops that throw a
     banana on, LEAF: what is left of its fall and of its drive. SLIP: how far from a blast ice carries a gorilla away. */
  const SWELL = [.45, .75, 1, .15], CANOPY = 15, LEAF = [.52, .5], SLIP = 36;
  /* The volcano hurls a rock into the city after every ERUPTION turns. LOB: seconds it flies, ROCK: its crater. */
  const ERUPTION = 4, LOB = 2.4, ROCK = 25;
  const RULES = {
    downtown: { id: 'canyon', name: 'Schluchtwind', text: 'Unter 120 m weht nur halber Wind, über 220 m der 1,6-fache. Flache Würfe bleiben ruhig.' },
    harbor: { id: 'gusts', name: 'Böen', text: 'Der Wind hält vier Züge lang, zwei für jeden. Dann springt er um, vorher angezeigt.' },
    oldtown: { id: 'brittle', name: 'Marode Mauern', text: 'Alte Häuser geben schneller nach und kippen früher.' },
    industrial: { id: 'pressure', name: 'Unter Druck', text: 'Mehr Gastanks mit größerer Sprengkraft.' },
    garden: { id: 'supplies', name: 'Doppelte Vorräte', text: 'Mehr Kisten auf den Dächern und eine Spezialbanane extra für beide.' },
    desert: { id: 'swell', name: 'Anschwellender Wind', text: 'Der Wüstenwind behält seine Richtung und wird alle zwei Züge stärker. Nach dem dritten Mal legt er sich. Der nächste Schritt steht am Kompass.' },
    jungle: { id: 'canopy', name: 'Federndes Blätterdach', text: 'Wo Bäume stehen, federt jede Banane einmal zurück und fliegt ein Stück weiter.' },
    alpine: { id: 'summit', name: 'Gipfelwind', text: `Der Höhenwind beginnt hier schon bei ${SUMMIT} m statt bei ${ALOFT} m und dreht nach jedem Wurf. Flache Würfe bleiben darunter.` },
    arctic: { id: 'ice', name: 'Glatteis', text: 'Auf den Dächern liegt Eis: Schlägt eine Banane dicht neben einem Gorilla ein, rutscht er weg, im schlimmsten Fall über die Kante.' },
    volcano: { id: 'eruption', name: 'Ausbruch', text: `Alle ${ERUPTION} Züge schleudert der Vulkan einen Brocken in die Stadt. Welches Haus er trifft, ist vorher markiert.` }
  };
  // Shapes of tall houses by district; a repeated name is more frequent. Lower blocks keep the outline of their style.
  const SHAPES = {
    downtown: ['slab', 'slab', 'stepped', 'stepped', 'twin', 'twin', 'crown'], harbor: ['slab', 'chimney', 'chimney', 'twin', 'stepped'], oldtown: ['crown', 'crown', 'crown', 'stepped', 'stepped', 'chimney', 'slab'],
    garden: ['stepped', 'stepped', 'twin', 'twin', 'crown', 'slab'], industrial: ['chimney', 'chimney', 'chimney', 'slab', 'twin'],
    desert: ['stepped', 'stepped', 'slab', 'crown', 'twin'], jungle: ['stepped', 'stepped', 'crown', 'twin', 'slab'], alpine: ['slab', 'slab', 'crown', 'stepped', 'chimney'],
    arctic: ['slab', 'twin', 'stepped', 'chimney'], volcano: ['slab', 'stepped', 'twin', 'crown', 'chimney']
  };
  // What each side has to solve. near: the obstacle or canopy is on the thrower's own side.
  const SCENARIOS = {
    tower: { share: .24, name: 'Turm im Weg', hint: 'Ein Hochhaus versperrt flache und mittlere Würfe. Steil darüber oder den Turm zum Kippen bringen.' },
    shadow: { share: .22, name: 'Im Schatten', hint: 'Direkt vor dem Ziel steht ein höheres Haus. Sehr steil werfen, abprallen lassen oder abreißen.', near: ['Haus vor der Nase', 'Direkt vor dir steht ein höheres Haus. Sehr steil hinaus oder abreißen, aber Vorsicht: Es kippt zur getroffenen Seite.'] },
    canopy: { share: .24, name: 'Unter Dach', hint: 'Das Ziel steht unter einem Portal: Steile Würfe treffen das Dach. Flach hineinwerfen oder das Dach aufsprengen.', near: ['Eigenes Dach', 'Du stehst unter einem Portal: Steile Würfe treffen dein eigenes Dach. Flach hinauswerfen.'], both: ['Zwei Dächer', 'Ihr steht beide unter einem Dach: flach hinaus und flach hinein. Steile Würfe treffen die Platten.'] },
    gate: { share: .18, name: 'Nadelöhr', hint: 'Unten versperrt ein Turm den Weg, oben das Dach über dem Ziel. Nur ein mittlerer Winkel passt hindurch.', near: ['Nadelöhr', 'Unten versperrt ein Turm den Weg, oben dein eigenes Dach. Nur ein mittlerer Winkel passt hindurch.'] },
    open: { share: .12, name: 'Freie Bahn', hint: 'Kein großes Hindernis. Hier entscheiden Wind und Genauigkeit.' }
  };
  // floors/outer: storeys near the centre and at the edge; size: cells per side; open: share of each plot kind.
  const DISTRICTS = {
    downtown: { name: 'Innenstadt', layouts: ['grid', 'boulevard', 'staggered', 'ring'], floors: [8, 18], outer: [6, 15], size: [6, 8], spawn: [11, 19], open: { park: .07, plaza: .05, yard: .03 }, styles: ['tower', 'office', 'office', 'deco'], colors: [0, 2, 2, 3], weather: ['clear', 'cloudy', 'rain', 'fog'], avenues: [2, 1], props: { watertank: 4, gastank: 1, crate: 2 }, landmark: { style: 'deco', size: 6, floors: [22, 27] } },
    harbor: { name: 'Hafenviertel', layouts: ['canal', 'canal', 'grid', 'boulevard'], floors: [3, 9], outer: [2, 6], size: [6, 8], spawn: [9, 15], open: { park: .05, plaza: .04, yard: .18 }, styles: ['warehouse', 'warehouse', 'warehouse', 'brick', 'block'], colors: [1, 1, 3, 4], weather: ['clear', 'cloudy', 'fog', 'fog', 'rain'], avenues: [3, 1], props: { watertank: 1, gastank: 2, crate: 2 }, landmark: { style: 'tower', size: 4, floors: [13, 17] } },
    oldtown: { name: 'Altstadt', layouts: ['staggered', 'staggered', 'ring', 'canal'], floors: [4, 9], outer: [3, 7], size: [4, 7], spawn: [9, 13], open: { park: .06, plaza: .09, yard: 0 }, styles: ['brick', 'brick', 'brick', 'deco'], colors: [1, 1, 4, 0], weather: ['clear', 'clear', 'cloudy', 'rain'], avenues: [1, 0], props: { watertank: 2, gastank: 1, crate: 2 }, landmark: { style: 'brick', size: 5, floors: [15, 19] } },
    garden: { name: 'Gartenstadt', layouts: ['ring', 'ring', 'boulevard', 'canal', 'staggered'], floors: [5, 14], outer: [3, 9], size: [5, 7], spawn: [10, 16], open: { park: .3, plaza: .05, yard: .02 }, styles: ['block', 'block', 'office', 'brick'], colors: [0, 4, 4, 1], weather: ['clear', 'clear', 'cloudy', 'rain'], avenues: [2, 2], props: { watertank: 1, gastank: 1, crate: 4 }, landmark: { style: 'tower', size: 5, floors: [15, 20] } },
    industrial: { name: 'Industriegebiet', layouts: ['grid', 'canal', 'staggered', 'boulevard'], floors: [3, 12], outer: [2, 8], size: [5, 8], spawn: [9, 16], open: { park: .04, plaza: .02, yard: .17 }, styles: ['warehouse', 'warehouse', 'brick', 'block'], colors: [3, 3, 2, 1], weather: ['cloudy', 'cloudy', 'fog', 'rain', 'clear'], avenues: [1, 1], props: { watertank: 2, gastank: 3, crate: 2 }, landmark: { style: 'warehouse', size: 5, floors: [18, 23] } },
    // Cities with a climate of their own. land: what surrounds them; warm: never any winter there.
    desert: { name: 'Wüstenstadt', land: 'desert', warm: true, layouts: ['staggered', 'grid', 'ring', 'staggered'], floors: [3, 10], outer: [2, 7], size: [5, 8], spawn: [9, 15], open: { park: .06, plaza: .1, yard: .05 }, styles: ['block', 'block', 'brick', 'deco'], colors: [0, 1, 1, 4, 3], weather: ['clear', 'clear', 'clear', 'sand', 'sand', 'cloudy'], avenues: [1, 1], props: { watertank: 5, gastank: 2, crate: 2 }, landmark: { style: 'deco', size: 5, floors: [15, 20] } },
    jungle: { name: 'Urwaldstadt', land: 'jungle', warm: true, layouts: ['canal', 'canal', 'ring', 'staggered'], floors: [4, 12], outer: [2, 7], size: [5, 7], spawn: [10, 16], open: { park: .36, plaza: .03, yard: .02 }, styles: ['block', 'office', 'block', 'brick'], colors: [0, 1, 4, 2], weather: ['rain', 'rain', 'storm', 'fog', 'clear', 'cloudy'], avenues: [1, 1], props: { watertank: 3, gastank: 1, crate: 3 }, landmark: { style: 'block', size: 6, floors: [14, 18] } },
    alpine: { name: 'Bergstadt', land: 'mountains', layouts: ['staggered', 'grid', 'boulevard', 'ring'], floors: [4, 11], outer: [2, 7], size: [5, 7], spawn: [9, 15], open: { park: .12, plaza: .06, yard: .03 }, styles: ['brick', 'block', 'brick', 'deco'], colors: [0, 1, 4, 2], weather: ['clear', 'clear', 'snow', 'snow', 'fog', 'storm', 'cloudy'], avenues: [1, 0], props: { watertank: 2, gastank: 1, crate: 2 }, landmark: { style: 'brick', size: 5, floors: [15, 19] } },
    arctic: { name: 'Polarstadt', land: 'glacier', layouts: ['grid', 'boulevard', 'staggered'], floors: [3, 10], outer: [2, 6], size: [5, 8], spawn: [9, 14], open: { park: .03, plaza: .07, yard: .12 }, styles: ['warehouse', 'block', 'office', 'warehouse'], colors: [0, 1, 2, 3, 4], weather: ['snow', 'snow', 'clear', 'clear', 'cloudy', 'fog'], avenues: [2, 1], props: { watertank: 1, gastank: 3, crate: 2 }, landmark: { style: 'tower', size: 5, floors: [14, 19] } },
    volcano: { name: 'Vulkaninsel', land: 'island', warm: true, layouts: ['grid', 'ring', 'boulevard', 'staggered'], floors: [5, 13], outer: [2, 8], size: [5, 8], spawn: [10, 16], open: { park: .12, plaza: .05, yard: .06 }, styles: ['block', 'office', 'brick', 'deco'], colors: [0, 1, 2, 3, 4], weather: ['clear', 'clear', 'cloudy', 'rain', 'storm'], avenues: [1, 1], props: { watertank: 3, gastank: 2, crate: 2 }, landmark: { style: 'deco', size: 5, floors: [15, 20] } }
  };
  /* A code may begin with the kind of city it leads to, so that links and codes carry it along: WUESTE-K7QF2M. Without
     such a word it still leads to one of the first five, exactly as it always has. WELT: another kind for every new city. */
  const FIRST = ['downtown', 'harbor', 'oldtown', 'garden', 'industrial'], TOUR = 'tour';
  const PLACES = { downtown: 'CITY', harbor: 'HAFEN', oldtown: 'ALTSTADT', garden: 'GARTEN', industrial: 'FABRIK', desert: 'WUESTE', jungle: 'URWALD', alpine: 'BERGE', arctic: 'EIS', volcano: 'VULKAN', [TOUR]: 'WELT' };
  const placeOf = seed => { const word = /^([A-Z]+)-./.exec(String(seed ?? '').toUpperCase())?.[1]; return Object.keys(PLACES).find(id => PLACES[id] === word) ?? null; };
  // spread: standard deviation of the first throw in metres; learn: factor per throw; floor: what remains.
  const CPU = {
    easy: { spread: 98, learn: .83, floor: 32, careless: .25, special: .25, dodge: .15 },
    medium: { spread: 62, learn: .66, floor: 15, careless: .1, special: .4, dodge: .5 },
    hard: { spread: 38, learn: .55, floor: 8, careless: 0, special: .5, dodge: .8 }
  };
  // From the fifth throw of a round on even the clumsy ones get better by this factor, so that no duel drags on.
  const PATIENCE = .62;
  // NIGHT: hour of the deciding round, TRIES: pairs of roofs looked at between two rounds, THIN: points kept of a flight in the chronicle.
  const NIGHT = 22.5, TRIES = 44, THIN = 16;
  // FILMED: throws of one round the chronicle keeps, LOGGED: moves of a match for its duel link, CRATERS: hits of a city. A save never holds more.
  const FILMED = 400, LOGGED = 5000, CRATERS = 5000;
  // SHOOTOUTS: how often a tie is repeated before the round ends in a draw. EVEN: closer together than this (metres) is a tie.
  const LAST = 'Letzte Banane: Triffst du auch, dreht der Wind und ein Stechen entscheidet.', SHOOTOUTS = 3, EVEN = 1;
  // Trying out a means for a task: elevations, typical errors in metres (along, across), and the advantage that counts.
  const ELEVATIONS = [40, 52, 64, 75], ERRORS = [[0, 0], [18, 0], [-18, 0], [32, 6], [-32, -6], [0, 16], [0, -16], [12, 11], [-12, -11], [24, -12], [-24, 12]], EDGE = .17;
  // Metres that the wind may carry a throw at 60 degrees aside, and by how much that may change from one throw to the next.
  const ASIDE = 220, CHANGE = 78;
  // Deliberate errors of the suggested first throw in metres (along, across).
  const MISSES = [[-42, 18], [44, -20], [-58, -14], [54, 16], [-36, -30], [66, 0], [-72, 10], [30, 34], [-30, 60], [30, -60], [-10, -42], [10, 42], [84, 10], [-84, -8], [0, 84], [0, -84]];
  const CEILING = 360, FEET = [[-3.5, -3.5], [3.5, -3.5], [-3.5, 3.5], [3.5, 3.5]];
  // ANEW: how much practice in the old wind is worth to the computer once a shootout has turned it.
  const WATCHED = .05, ANEW = 2.6, NONE = [];
  const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
  const wrapDegrees = d => ((d + 540) % 360 + 360) % 360 - 180;
  const round1 = n => Math.round(n * 10) / 10;
  // Cities depend on nothing but the seed text and the round, so a seed can be shared.
  function seededRandom(text) {
    let h = 2166136261; for (const c of text) h = Math.imul(h ^ c.codePointAt(0), 16777619);
    return () => { h = h + 0x6D2B79F5 | 0; let t = Math.imul(h ^ h >>> 15, 1 | h); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  }
  function launchVector(player, angle, power, direction = 0) {
    const elevation = angle * RAD, heading = (direction + player * 180) * RAD;
    return { vx: Math.cos(elevation) * Math.cos(heading) * power, vy: Math.sin(elevation) * power, vz: Math.cos(elevation) * Math.sin(heading) * power };
  }
  /* Effect of one unit of wind after t seconds: gained velocity and displacement. shot.canyon: the wind depends
     on altitude; the vertical motion does not depend on wind, so the time spent in each layer is exact. */
  function windGain(s, t, gravity) {
    if (!s.canyon) return t / 5;
    let gain = t / 2;
    for (const [height, extra] of CANYON) {
      const high = above(s, t, gravity, height); if (high) gain += extra * (high[1] - high[0]);
    }
    return gain / 5;
  }
  function windShift(s, t, gravity) {
    if (!s.canyon) return t * t / 10;
    let shift = t * t / 4;
    for (const [height, extra] of CANYON) {
      const high = above(s, t, gravity, height); if (high) shift += extra * ((t - high[0]) ** 2 - (t - high[1]) ** 2) / 2;
    }
    return shift / 5;
  }
  // The stretch of the flight up to t that lies above an altitude, as times [from, to]; null if there is none.
  function above(s, t, gravity, height) {
    const root = s.vy * s.vy + 2 * gravity * (s.startY - height) / SCALE; if (root <= 0) return null;
    const a = Math.max(0, (s.vy - Math.sqrt(root)) / gravity), b = Math.min(t, (s.vy + Math.sqrt(root)) / gravity); return b > a ? [a, b] : null;
  }
  // Velocity (gained) and displacement (blown) by both winds together after t seconds, in units of the launch velocity.
  function gained(s, t, wind, gravity, windZ) {
    const k = s.windScale ?? 1, w = k * windGain(s, t, gravity), high = s.aloft && above(s, t, gravity, s.aloft.from ?? ALOFT), h = high ? k * (high[1] - high[0]) / 5 : 0;
    return { x: wind * w + (h && s.aloft.x * h), z: windZ * w + (h && s.aloft.z * h) };
  }
  function blown(s, t, wind, gravity, windZ) {
    const k = s.windScale ?? 1, w = k * windShift(s, t, gravity), high = s.aloft && above(s, t, gravity, s.aloft.from ?? ALOFT), h = high ? k * ((t - high[0]) ** 2 - (t - high[1]) ** 2) / 10 : 0;
    return { x: wind * w + (h && s.aloft.x * h), z: windZ * w + (h && s.aloft.z * h) };
  }
  // Bananas carry their own windScale, canyon flag and high wind; callers always pass the wind of the round.
  function pointAt(s, t, wind, gravity, windZ = 0) {
    const w = blown(s, t, wind, gravity, windZ);
    return { x: s.startX + SCALE * (s.vx * t + w.x), y: s.startY + SCALE * (s.vy * t - gravity / 2 * t * t), z: s.startZ + SCALE * (s.vz * t + w.z) };
  }
  // Rotation of a toppling tower part, from standing to its final angle: it accelerates like a falling tree.
  const toppleAngle = t => t.angle * (Math.min(t.age, t.duration) / t.duration) ** 2;
  // Place on a leap, k from 0 to 1: a parabola above the straight line from roof to roof.
  const leapPoint = ({ from, to, height }, k) => { const at = c => from[c] + (to[c] - from[c]) * k; return { x: at('x'), y: at('y') + 4 * k * (1 - k) * height, z: at('z') }; };
  // Distance of a point from the axis of a diagonal avenue; does the axis run through a house; a street without a stretch.
  const aside = ({ from, to }, x, z) => Math.abs((x - from.x) * (to.z - from.z) - (z - from.z) * (to.x - from.x)) / Math.hypot(to.x - from.x, to.z - from.z);
  const crosses = ({ from, to }, b) => { const side = [[0, 0], [b.width, 0], [0, b.depth], [b.width, b.depth]].map(([x, z]) => Math.sign((b.x + x - from.x) * (to.z - from.z) - (b.z + z - from.z) * (to.x - from.x))); return new Set(side).size > 1; };
  function clipStreet(s, lo, hi) {
    const [a, b] = s.x1 === s.x2 ? ['z1', 'z2'] : ['x1', 'x2'], from = Math.min(s[a], s[b]), to = Math.max(s[a], s[b]); if (hi <= from || lo >= to) return [s];
    return [[from, lo], [hi, to]].filter(([p, q]) => q - p > 8).map(([p, q]) => ({ ...s, [a]: p, [b]: q }));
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
  // Thin gravity means slow flight: the generator's quick look may then take longer steps for the same distance.
  const sweepTicks = gravity => Math.round(4 * Math.sqrt(Math.max(1, 9.8 / gravity)));
  const boundsCache = new WeakMap(), jumpCache = new WeakMap(), leanCache = new WeakMap(), openingCache = new WeakMap(), partCache = new WeakMap(), homeCache = new WeakMap();
  /* Open water around the city, exactly as the scenery draws it (Landscape in city3d.js): straight shores in front of the
     city that wander further out, the sea around an island and the pond on the left. */
  const ease = t => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); }, ISLAND = 520;
  function openWater(game, x, z) {
    const { left, right, back, front, shore } = cityBounds(game), base = shore + 44, middle = (left + right) / 2, half = (right - left) / 2, seed = game.plots[0]?.seed || 0;
    if (Math.hypot((x - left + 190) / 88, (z - front + 215) / 56) < .94) return true;
    if (game.landscape !== 'island' && z < base - 60) return false;
    const away = ease((Math.abs(x - middle) - half - 150) / 360), s = seed % 628 / 100, open = ease((Math.abs(x - middle) - half * .92) / 420);
    const wander = 5 * Math.sin(x * .017 + s) + 3 * Math.sin(x * .043 + s * 2) + Math.max(-34, 58 + 78 * Math.sin(x * .0058 + s + (x < middle ? 0 : 1.9)) + 26 * Math.sin(x * .0137 + s * 3)) * open;
    let inland = base + wander * away - z;
    if (game.landscape === 'island') {
      const a = Math.atan2(z - back - 200, x - middle), q = seed % 1000;
      inland = Math.min(inland, ISLAND + 62 * Math.sin(a * 3 + q) + 34 * Math.sin(a * 7 + q * 2) - Math.hypot(Math.max(0, left - x, x - right), Math.max(0, back - z)));
    }
    if (inland >= 0) return false;
    const bank = FAR_BANK[game.landscape]; if (!bank) return true;
    return z < base + bank + away * (game.landscape === 'river' ? .25 : 1) * (46 * Math.sin(x * .0031 + seed % 1000) + 22 * Math.sin(x * .0083 + 1.7));
  }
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
  /* Cells that are no longer connected to the ground. */
  function unsupported(b) {
    const floor = b.nx * b.nz, total = floor * b.ny, seen = new Uint8Array(total), stack = [], loose = [];
    for (const i of b.removed) seen[i] = 2;
    const visit = i => { if (!seen[i]) { seen[i] = 1; stack.push(i); } };
    for (let i = 0; i < floor; i++) visit(i);
    while (stack.length) {
      const i = stack.pop(), x = i % b.nx, z = Math.floor(i / b.nx) % b.nz;
      if (x) visit(i - 1); if (x < b.nx - 1) visit(i + 1);
      if (z) visit(i - b.nx); if (z < b.nz - 1) visit(i + b.nx);
      if (i >= floor) visit(i - floor); if (i + floor < total) visit(i + floor);
    }
    for (let i = 0; i < total; i++) if (!seen[i]) loose.push(i);
    return loose;
  }
  /* The storey closest to failing. Every hit rattles the storeys around it (wear); missing cells add to that.
     damage 1 or more: everything above comes down. */
  const intact = b => { b.wear ??= Array(b.ny).fill(0); b.lean ??= { x: 0, z: 0 }; };
  function weakest(b) {
    intact(b);
    const floor = b.nx * b.nz, left = new Int32Array(b.ny).fill(floor), built = new Int32Array(b.ny).fill(floor);
    for (const i of b.removed) left[Math.floor(i / floor)]--;
    for (const i of b.removed0) built[Math.floor(i / floor)]--;
    let level = 0, damage = 0, above = 0;
    for (let y = b.ny - 1; y > 0; y--) {
      above += left[y]; if (!left[y] || !built[y] || above < 12) continue;
      const lost = 1 - left[y] / built[y], d = b.wear[y] * Math.min(1.3, (64 / built[y]) ** .35) + .35 * lost + (lost > .68 ? 1 : 0);
      if (d >= damage) { damage = d; level = y; }
    }
    return { level, damage };
  }
  // The weather asked for, while the first round is laid out: the base class starts that round before the options are complete.
  let wished = null;
  class Game3D extends base.Game {
    reset(options = this.options || {}) {
      const { replay, trace, follow, cpu, profile, newCities, weather, place } = options, seed = String(options.seed ?? '').trim().slice(0, 24);
      // game.seed always names the running city, options.seed only a seed the players asked for.
      const wanted = place === 'random' ? newCities === true ? TOUR : this.pick(Object.keys(DISTRICTS)) : Object.hasOwn(PLACES, place ?? '') ? place : null;
      this.seed = seed || (wanted ? `${PLACES[wanted]}-` : '') + Array.from({ length: 6 }, () => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[Math.floor(this.random() * 32)]).join('');
      this.stats = [0, 1].map(() => ({ throws: 0, floors: 0, collapses: 0, biggest: 0, farthest: 0 }));
      this.district = null; this.layout = null; this.theme = null; this.plan = null; this.mission = null; this.refilled = [null, null]; this.landscape = null;
      this.roundValue = 1; this.scored = 0; this.draw = false; this.winner = null;
      this.moves = []; this.chronicle = []; this.chapter = null; this.homing = []; this.moved = false; this.city = 0; this.lava = null;
      // The clock of an earlier match must not reach into this one: the same code always starts at the same hour.
      this.dayHour = undefined; wished = WEATHER.includes(weather) ? weather : null; try { super.reset(options); } finally { wished = null; }
      Object.assign(this.options, { replay: replay !== false, trace: trace !== false, profile: profile !== false, seed: seed || null, place: place === 'random' || wanted ? place : null, newCities: newCities === true, weather: WEATHER.includes(weather) ? weather : null, cpu: Object.hasOwn(CPU, cpu ?? '') ? cpu : null });
      if (typeof follow === 'boolean') this.options.follow = follow;
    }
    setDayHour(hour) {
      if(!Number.isFinite(hour))return false;
      hour=Math.round(60*Math.max(0,Math.min(287/12,hour)))/60;if(hour!==this.dayHour&&this.moves){if(this.moves.at(-1)?.k==='hour')this.moves.pop();this.log({k:'hour',h:hour});}
      this.dayHour=hour;if(this.chapter)this.chapter.hour=hour;
      // The film shows the running round at the chosen hour; a decided one keeps its own.
      const now=this.chronicle?.at(-1);if(now?.round===this.round&&now.winner===null&&!now.draw)now.hour=hour;return true;
    }
    randomizeDaylight(random=Math.random) {
      // New rounds choose daylight, manual selection allows night.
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
      const before = this.winner, tied = this.draw, earlier = this.dayHour; if (this.round) this.log({ k: 'next' });
      // After a draw the next point counts double, until somebody scores.
      if (this.draw) this.roundValue = 2; else if (this.winner !== null) this.roundValue = 1;
      this.round++; this.phase = 'aiming'; this.winner = null; this.winReason = null; this.finisher = null; this.draw = false; this.lastChance = null; this.shootout = null;
      const fresh = this.round === 1, beaten = before === null ? null : 1 - before; if (fresh) this.jumps = [1, 1];
      this.turns = [0, 0]; this.practice = [0, 0];
      // The first throw alternates between rounds, whoever won.
      this.turn = (this.round - 1) % 2;
      this.shot = null; this.shots = []; this.landed = []; this.impact = null; this.impacts = []; this.collapses = []; this.homing = []; this.moved = false;
      this.sunHit = false; this.lastEvent = 'start'; this.celebrationAge = 0; this.accumulator = 0; this.calm = 9; this.aim = null;
      this.throws = [0, 0]; this.history = [null, null]; this.events = []; this.eventId ??= 0;
      this.mode = '3d'; this.revision = (this.revision || 0) + 1;
      // Cities are laid out and checked in calm heights: every code leads to the same city as before.
      const random = this.random; this.random = seededRandom(`${this.seed}/${this.round}`); this.founding = true;
      try {
        // One city and one day for the whole match: its wounds remain, both climb onto new roofs, and the deciding round falls into the night.
        const lasting = !fresh && !this.options.newCities; if (lasting) this.advanceDay(); else this.randomizeDaylight(this.random);
        this.chapter = { round: this.round, hour: this.dayHour, from: fresh ? null : earlier };
        if (lasting) {
          this.forecast(DISTRICTS[this.district.id].weather); this.topples = this.topples.map(t => ({ ...t, cells: [], landed: true }));
          if (this.relocate()) {
            this.undermine(); this.brew();
            this.refill(fresh, tied, beaten); this.homing = (before === 0 ? [1, 0] : before === 1 ? [0, 1] : [this.turn, 1 - this.turn]).filter(p => !(this.options.cpu && p));
            this.scenario = { 0: this.describe(0), 1: this.describe(1) }; this.surveyed = this.revision; this.openChapter();
            for (const player of [0, 1]) this.scenario[player].tip = this.advise(player); return;
          }
          this.moved = true;
        }
        this.city++; this.topples = []; const place = placeOf(this.seed), drawn = this.pick((place === TOUR ? Object.keys(DISTRICTS) : FIRST).filter(d => d !== this.district?.id)), id = place && place !== TOUR ? place : drawn, district = DISTRICTS[id];
        this.district = { id, name: district.name, rule: { ...RULES[id] } }; this.forecast(district.weather);
        const land = this.pick(LANDSCAPES.filter(l => l !== this.landscape)); this.landscape = district.land ?? land;
        const layouts = district.layouts.filter(l => l !== this.layout); this.layout = this.pick(layouts.length ? layouts : LAYOUTS);
        const extra = id === 'garden' ? this.pick(SPECIALS) : null;
        this.refill(fresh, tied, beaten);
        if (extra) for (const a of this.ammo) a[extra]++;
        const choose = previous => { let v = this.random() * Object.entries(SCENARIOS).reduce((n, [k, s]) => n + (k === previous ? 0 : s.share), 0); return Object.keys(SCENARIOS).find(k => k !== previous && (v -= SCENARIOS[k].share) < 0) || 'open'; };
        const previous = this.theme; this.theme = choose(previous);
        // Regenerate until both sides have a comfortable range of elevations.
        // Checks cost time, plans that do not work out hardly any: both are limited by count, never by the clock.
        const sound = wanted => !this.unfair && [0, 1].every(player => wanted ? this.openBand(player, wanted) : this.hitWindow(player, 1));
        const { gravity } = this.options; let found = false, checks = 0;
        for (this.attempts = 1; !found && this.attempts <= 60 && checks < (gravity < 2 ? 8 : 16); this.attempts++) {
          if (this.attempts % 10 === 0) this.theme = choose(previous);
          this.buildCity(district); if (!this.unfair) checks++; found = sound(checks < 14 ? 2 : 1);
        }
        // Spare layout: short distance, no obstacles, low roofs in between, hardly any wind.
        for (let spare = 1; !found; spare++) { this.theme = 'open'; this.attempts++; this.buildCity(district, spare); found = sound(0) || spare > 8; }
        this.addCrates(district.props.crate, id === 'garden' ? 1 : 2); this.undermine(); this.brew();
        this.openChapter(); for (const player of [0, 1]) this.scenario[player].tip = this.advise(player);
      } finally { this.founding = false; this.random = random; }
    }
    /* Special bananas and jumps last for the whole match. Between rounds only the loser gets one piece, after a draw both:
       whatever is scarcest, until the player chooses something else. */
    refill(fresh, tied, beaten) {
      if (fresh) this.ammo = [0, 1].map(() => Object.fromEntries(SPECIALS.map(t => [t, 1])));
      this.refilled = [0, 1].map(player => { if (fresh || !tied && player !== beaten) return null; const stock = this.stock(player), type = STOCK.reduce((a, b) => stock[b] < stock[a] ? b : a); this.supply(player, type, 1); return type; });
    }

    /* ---------- One city, one day ---------- */
    // Every round takes its share of the time left until the night, in which anybody can win the match.
    advanceDay() {
      const left = Math.max(1, this.options.target - Math.max(...this.scores)), now = this.dayHour;
      this.dayHour = Math.round(12 * (now < NIGHT ? now + (NIGHT - now) / left : Math.min(287 / 12, now + .25))) / 12;
    }
    // Roofs that carry a gorilla: sound, level, neither too low nor too high, without tanks or crates.
    roofs() {
      return this.buildings.flatMap((b, building) => {
        if (b.landmark || b.portal || b.strength < .6 || b.ny < 6 || this.props.some(p => p.alive && p.building === building)) return [];
        const spot = this.footing(b); return spot && spot.y >= 48 && spot.y <= 176 ? [{ building, ...spot }] : [];
      });
    }
    stand(player, { building, x, y, z }) {
      for (const b of this.buildings) if (b.player === player) delete b.player;
      this.buildings[building].player = player; this.revision++;
      this.gorillas[player] = { x, y, z, alive: true, grounded: true, fall: null, push: null, heading: 0, leap: null, dazed: false };
      this.gorillas.forEach((g, p) => { g.heading = this.opponentHeading(p); });
    }
    // The same quality as in a new city: a good distance and a comfortable range of free elevations for both.
    apart(a, b) { const d = Math.hypot(b.x - a.x, b.z - a.z), thin = this.options.gravity < 5; return b.x - a.x > 200 && d >= (thin ? 330 : 380) && d <= (thin ? 470 : 680); }
    // Judged in calm heights: the high wind turns with every throw and only moves the window, it does not close it.
    fair() {
      const { founding } = this; this.founding = true;
      try { return [0, 1].every(p => { const band = this.openBand(p, this.options.gravity < 2 ? 1 : 2); return band && band.to - band.from >= 10; }); } finally { this.founding = founding; }
    }
    // New roofs for both after a round. False if this city no longer offers a good pair.
    relocate() {
      const old = [0, 1].map(p => this.homeOf(p)), was = this.gorillas.map(g => ({ ...g })), owners = this.buildings.map(b => b.player), list = this.roofs().filter(o => !old.includes(o.building) && this.buildings[o.building].player === undefined), pairs = [];
      for (const a of list) for (const b of list) if (this.apart(a, b)) pairs.push([a, b]);
      // Mostly roofs with a taller house behind them, see undermine().
      const tall = list.map(o => [0, 1].map(p => this.leaners(p, o, p ? Math.PI : 0).some(e => e.ahead < 0))), steep = this.random() < CRACKS ? pairs.filter(pair => pair.every((o, p) => tall[list.indexOf(o)][p])) : [];
      this.blow(null); const { wind, windZ, gusts, nextWind } = this;
      // First choice are pairs with something in the way; an open field only if this city offers nothing else.
      let spare = null; const take = pair => { pair.forEach((o, p) => this.stand(p, o)); Object.assign(this, { wind, windZ, gusts: gusts && { ...gusts }, nextWind }); this.tame(); };
      for (let i = 0; i < TRIES && pairs.length; i++) {
        const from = steep.length && i < 16 ? steep : pairs, [pair] = from.splice(this.integer(0, from.length - 1), 1); take(pair);
        const busy = [0, 1].every(p => this.describe(p).id !== 'open'); if (!busy && spare) continue;
        if (this.fair()) { if (busy) return true; spare = pair; }
      }
      if (spare) { take(spare); return true; }
      this.gorillas = was; this.buildings.forEach((b, i) => { if (owners[i] === undefined) delete b.player; else b.player = owners[i]; }); return false;
    }
    // Whose turn it is to choose a roof before the first throw of a round: the loser first. Null if nobody may.
    get homeChooser() { return this.phase === 'aiming' && !this.turns[0] && !this.turns[1] && this.homing.length ? this.homing[0] : null; }
    /* Up to three roofs for this player, the present one first. All of them make a good duel with the opponent where
       it stands now. */
    homeChoices(player = this.homeChooser) {
      if (player === null || player !== this.homeChooser) return [];
      const key = [this.revision, player].join(), kept = homeCache.get(this); if (kept?.key === key) return structuredClone(kept.list);
      const home = this.homeOf(player), other = this.gorillas[1 - player], fits = o => player ? this.apart(other, o) : this.apart(o, other), random = seededRandom(`${this.seed}/${this.round}/roof/${player}`);
      // open: free elevations of both sides. risk: a cracked house beside this roof can be brought down on it.
      const entry = (g, o, current) => {
        const mine = g.openRange(player) || [0, 0], foe = g.openRange(1 - player) || [0, 0], risk = Boolean(g.demolition(1 - player)), covered = foe[0] > 45 || foe[1] < 45;
        const crate = this.props.some(p => { const d = p.type === 'crate' && p.alive && Math.hypot(p.x - o.x, p.z - o.z); return d >= JUMP.from && d <= JUMP.to && Math.abs(p.y - o.y) <= JUMP.height; });
        return { building: o.building, x: o.x, y: o.y, z: o.z, height: o.y, distance: Math.round(Math.hypot(o.x - other.x, o.z - other.z)), band: mine, open: { mine, foe }, risk, kind: risk ? 'risk' : covered ? 'cover' : crate ? 'crate' : 'open', current };
      };
      const g = this.gorillas[player], list = [entry(this, { building: home, x: g.x, y: g.y, z: g.z }, true)], spare = [];
      const probe = this.sketch(player), sheltered = o => { probe.stand(player, o); const s = probe.solve(1 - player, 45), h = s && probe.simulate(45, s.power, s.direction, 'normal', 1 - player, true); return h?.type !== 'gorilla' || h.player !== player; };
      const rest = this.roofs().filter(o => o.building !== home && this.buildings[o.building].player === undefined && fits(o)).map(o => ({ o, k: random() - (this.leaners(player, o, player ? Math.PI : 0).some(e => e.ahead < 0) ? .5 : 0) - (sheltered(o) ? .5 : 0) })).sort((a, b) => a.k - b.k).map(e => e.o);
      // Three different kinds of roof if the city has them, otherwise whatever is fair.
      for (let i = 0, seen = 0; i < rest.length && i < 14 && seen < 7 && list.length < 3; i++) {
        const o = rest[i]; if ([...list, ...spare].some(q => Math.hypot(q.x - o.x, q.z - o.z) < 90)) continue;
        const copy = this.sketch(player); copy.stand(player, o); if (!copy.fair()) continue;
        copy.undermine(); const e = entry(copy, o, false); seen++; (list.some(q => q.kind === e.kind) ? spare : list).push(e);
      }
      list.push(...spare.slice(0, 3 - list.length));
      homeCache.set(this, { key, list }); return structuredClone(list);
    }
    chooseHome(building, player = this.homeChooser) {
      const o = this.homeChoices(player).find(c => c.building === building); if (!o) return false;
      if (!o.current) {
        this.stand(player, o); this.undermine(); this.scenario = { 0: this.describe(0), 1: this.describe(1) }; this.surveyed = this.revision; for (const p of [0, 1]) this.scenario[p].tip = this.advise(p);
        if (this.chronicle.length) this.chronicle.at(-1).homes = this.places();
      }
      this.homing.shift(); this.log({ k: 'home', p: player, b: building }); this.emit('home', o.x, o.y, o.z, { player, building }); return true;
    }

    /* ---------- What has happened ---------- */
    // An endless match gives up its list of moves (no duel link any more) rather than its save.
    log(move) { if (this.moves && this.moves.push(move) > LOGGED) this.moves = null; }
    places() { return this.gorillas.map(({ x, y, z }) => ({ x: round1(x), y: round1(y), z: round1(z) })); }
    openChapter() {
      this.chronicle?.push({ round: this.round, city: this.city, hour: this.dayHour, weather: this.weather, homes: this.places(), craters: this.craters.length, throws: [], jumps: [], winner: null, draw: false, reason: null });
      if (this.chronicle?.length > 60) this.chronicle.shift();
    }
    // One throw for the film: a thin path, what fell, and how many cells each house had lost afterwards.
    record(player) {
      const e = this.chronicle?.at(-1), h = this.history[player], { aim } = this; if (!e || !h || !aim?.sizes) return;
      const n = h.path.length, m = Math.min(THIN, n), path = Array.from({ length: m }, (_, i) => h.path[m > 1 ? Math.round(i * (n - 1) / (m - 1)) : 0]).map(p => [p.x, p.y, p.z].map(Math.round)), at = this.impacts.length ? this.impact : null;
      const falls = this.topples.filter(t => t.id > aim.falls).map(t => ({ building: t.building, dir: { ...t.dir }, pivot: { ...t.pivot }, height: t.height, level: Math.round(t.pivot.y / CELL) }));
      // A full round keeps its latest throw: the deciding one must not be missing.
      if (e.throws.length >= FILMED) e.throws.pop();
      e.throws.push({ player, type: aim.type, ...(aim.stood && { homes: aim.stood }), path, impact: at && { x: round1(at.x), y: round1(at.y), z: round1(at.z), radius: round1(at.radius), type: at.type }, hit: ['hit', 'demolition'].includes(aim.finished), topples: falls, cut: this.buildings.flatMap((b, i) => b.removed.size > aim.sizes[i] ? [[i, b.removed.size]] : []) });
    }
    // Everything a side has left for this match.
    stock(player = this.turn) { return { ...this.ammo[player], jump: this.jumps[player] }; }
    supply(player, type, n) { if (type === 'jump') this.jumps[player] += n; else this.ammo[player][type] += n; }
    // The piece received for the last round can be exchanged until its owner acts for the first time.
    canChoose(player = this.turn) { return this.phase === 'aiming' && this.refilled[player] !== null && !this.turns[player] && this.stock(player)[this.refilled[player]] > 0; }
    choose(type, player = this.turn) {
      if (!STOCK.includes(type) || !this.canChoose(player)) return false;
      this.supply(player, this.refilled[player], -1); this.supply(player, type, 1); this.refilled[player] = type; this.log({ k: 'stock', p: player, t: type });
      // The advice must not name what has just been given away.
      if (this.scenario?.[player]) this.scenario[player].tip = this.lastChance || this.shootout ? null : this.advise(player); return true;
    }
    /* Wind after n turns of the round. At the harbour it holds for four turns, two for each side, so a miss can be
       corrected in the same wind; then it shifts, to and fro around one direction. */
    gust(n) {
      const g = this.gusts, half = v => Math.round(v * 2) / 2 || 0; if (!g) return null;
      if (g.swell) { const k = SWELL[Math.floor(n / 2) % SWELL.length], a = g.angle * RAD; return { x: half(Math.cos(a) * g.speed * k), z: half(Math.sin(a) * g.speed * k) }; }
      const spell = Math.floor(n / 4) % 4, speed = g.speed * (g.storm ? [1, .75, .9, .8] : [1, .85, .95, .9])[spell], a = (g.angle + g.step * [0, 1, 0, -1][spell]) * RAD;
      return { x: half(Math.cos(a) * speed), z: half(Math.sin(a) * speed) };
    }
    // Turns left in the present wind, this one included; null where it never changes.
    get windHolds() { const span = this.gusts?.swell ? 2 : 4; return this.gusts && !this.shootout ? span - (this.turns[0] + this.turns[1]) % span : null; }
    /* The high wind of the present throw, null where none blows. A task keeps the same air for every attempt, and in a
       shootout both throw through the same. Slow flight under little gravity is carried no further than any other. */
    get aloft() {
      if (this.founding || this.mission && !this.mission.aloft) return null;
      const seed = (this.plots[0]?.seed || 0) % 997, duel = this.shootout, n = this.mission ? 0 : duel ? 40 + duel.round : this.turns[0] + this.turns[1], way = seed % 2 ? 1 : -1;
      const a = (seed * 37 + this.round * 131 + way * (n * 42 + 12 * Math.sin(n * 2.4 + seed))) * RAD, speed = ALOFT_SPEED * this.options.gravity / 9.8;
      return { x: Math.round(Math.cos(a) * speed * 1000) / 1000, z: Math.round(Math.sin(a) * speed * 1000) / 1000, ...(this.district.id === 'alpine' && { from: SUMMIT }) };
    }
    // The highest point of a throw, and whether it gets up into the high wind.
    apex(player, angle, power, type = 'normal') { const s = this.launch(player, angle, power, 0, BANANAS.includes(type) ? type : 'normal'); return this.descent(s, 0).top; }
    reachesAloft(player, angle, power, type) { return Boolean(this.aloft) && this.apex(player, angle, power, type) > (this.aloft.from ?? ALOFT); }
    // No wind may carry a throw at 60 degrees further aside than one can sensibly aim, nor change it too much between two own throws.
    tame() {
      const powers = [0, 1].map(player => this.solve(player, 60)?.power ?? 0), aside = ({ x, z }) => { [this.wind, this.windZ] = [x, z]; return powers.map((power, player) => this.windDrift(player, 60, power, 'normal', false).across); };
      const all = () => (this.gusts ? (this.gusts.swell ? [0, 2, 4, 6] : [0, 4, 8, 12]).map(n => this.gust(n)) : [{ x: this.wind, z: this.windZ }]);
      if (!this.gusts && this.district.id !== 'downtown') return;
      for (let guard = 0; guard < 12; guard++) {
        const winds = all(), drifts = winds.map(aside); [this.wind, this.windZ] = [winds[0].x, winds[0].z];
        const most = Math.max(...drifts.flat().map(Math.abs)), change = Math.max(...[0, 1].map(p => Math.max(...drifts.map(d => d[p])) - Math.min(...drifts.map(d => d[p]))));
        if (most <= ASIDE && (change <= CHANGE || this.gusts?.swell && change <= 2 * CHANGE)) break;
        if (this.gusts) { if (change > CHANGE) this.gusts.step *= .85; this.gusts.speed *= .92; } else { this.wind = Math.trunc(this.wind * .9); this.windZ = Math.trunc(this.windZ * .9); }
      }
      if (this.gusts) this.nextWind = this.gust(1);
    }
    /* The sky of a round: the one asked for, or drawn from the quarter. One city in six lies in deep winter, for the whole
       match. That is decided apart from the other dice, so every city code still leads to the same houses and winds. */
    forecast(list) {
      const drawn = this.pick(list), asked = this.options.weather ?? wished, dice = seededRandom(`winter/${this.city}/${this.seed}/`), winter = (dice(), dice()) < WINTERS && !DISTRICTS[this.district.id].warm;
      this.weather = asked || (winter ? 'snow' : drawn); 
      // Only needed while this round is being laid out, so it is no part of the saved match.
      Object.defineProperty(this, 'unsettled', { value: ['rain', 'cloudy', 'storm'].includes(asked || drawn) || asked === 'snow', writable: true, configurable: true, enumerable: false });
    }
    // New wind for a round.
    blow(plan) {
      // Drift grows with flight time, so thin gravity gets proportionally gentler wind.
      const { gravity } = this.options, breeze = Math.min(1, gravity / 4.9) * ({ shadow: .4, gate: .6, tower: .75 }[plan] || 1), windiest = Math.max(1, Math.round(12 * breeze)), sideways = Math.max(1, Math.round(8 * breeze));
      this.gusts = null; this.nextWind = null;
      this.wind = this.integer(-windiest, windiest); this.windZ = this.integer(-sideways, sideways);
      if (this.district.id === 'harbor') {
        const storm = this.unsettled ?? ['rain', 'cloudy', 'snow'].includes(this.weather);
        this.gusts = { storm, angle: this.integer(0, 359), step: this.pick(storm ? [-40, -32, 32, 40] : [-26, -20, 20, 26]), speed: Math.max(2, this.integer(5, 9) * breeze) };
        ({ x: this.wind, z: this.windZ } = this.gust(0)); this.nextWind = this.gust(1);
      } else if (this.district.id === 'desert') {
        this.gusts = { storm: false, swell: true, angle: this.integer(0, 359), step: 0, speed: Math.max(3, this.integer(9, 13) * breeze * (this.weather === 'sand' ? 1.15 : 1)) };
        ({ x: this.wind, z: this.windZ } = this.gust(0)); this.nextWind = this.gust(1);
      }
    }
    // What the weather does to this round, or '' if it only changes the picture.
    get weatherRule() {
      return [this.weather === 'rain' && 'Regen: Der Flummi springt schwächer.', this.weather === 'snow' && 'Schnee: Der Flummi springt schwächer.', this.weather === 'storm' && 'Gewitter: Der Flummi springt schwächer.', this.weather === 'sand' && 'Sandsturm: schlechte Sicht, die Würfe fliegen wie immer.', this.gusts?.storm && 'Sturm: Der Wind springt weiter um.', this.weather === 'fog' && 'Nebel: schlechte Sicht, die Würfe fliegen wie immer.'].filter(Boolean).join(' ');
    }
    windAt(y = 0) {
      const factor = this.district.id === 'downtown' ? CANYON.reduce((f, [height, extra]) => f + (y > height ? extra : 0), .5) : 1;
      return { x: round1(this.wind * factor), z: round1(this.windZ * factor), factor: round1(factor) };
    }
    buildCity(district, spare = 0) {
      this.craters = []; this.buildings = []; this.plots = []; this.props = []; this.unfair = false;
      const { layout, theme: plan } = this, wide = layout === 'boulevard' ? this.pick(['x', 'z', 'x']) : null;
      const axis = (count, avenues, centre, boulevard) => {
        const gaps = Array(count - 1).fill(94);
        for (let i = this.integer(Math.max(1, avenues - 1), avenues + 1); i > 0; i--) gaps[this.integer(1, count - 3)] = this.pick([118, 130]);
        if (boulevard) gaps[(count >> 1) - this.integer(0, 1)] = 158;
        const at = [0]; for (const gap of gaps) at.push(at.at(-1) + gap);
        const shift = Math.round(centre - (at.at(-1) + LOT) / 2); return at.map(v => v + shift);
      };
      const xs = axis(10, district.avenues[0], 0, wide === 'x'), zs = axis(8, district.avenues[1], 6, wide === 'z');
      const parity = this.integer(0, 1), shift = zs.map((_, r) => layout === 'staggered' ? (r + parity) % 2 ? 24 : -23 : 0);
      const canal = layout === 'canal' ? this.random() < .5 ? { c: this.integer(4, 5) } : { r: this.integer(2, 5) } : null;
      const centre = layout === 'ring' ? this.pick([[4, 5], [4, 5], [3, 4, 5]]) : [];
      const lots = [];
      for (let r = 0; r < 8; r++) for (let c = 0; c < 10; c++) {
        const kind = canal && (canal.c === c || canal.r === r) ? 'water' : (r === 3 || r === 4) && centre.includes(c) ? 'park' : 'building';
        lots.push({ c, r, x: xs[c] + shift[r], z: zs[r], kind, seed: this.integer(0, 100000) });
      }
      const at = (c, r) => lots[r * 10 + c], buildable = p => p?.kind === 'building';
      const { gravity } = this.options; this.blow(plan);
      /* Two roofs, and the plots between them. straight: the line runs along a row, so that the neighbouring
         plot really is in front of the target. */
      if (spare) { this.gusts = this.nextWind = null; this.wind = spare % 3 - 1; this.windZ = 0; }
      const straight = plan === 'tower' || plan === 'open' ? 9 : .26, farthest = gravity < 5 ? 470 : { canopy: 640, shadow: 620, gate: 640, tower: 660 }[plan] || 680;
      let spawns, line, blockers;
      for (let guard = 0; guard < 400; guard++) {
        const a = this.integer(1, 5), b = spare ? a + 3 : this.integer(a + 3, 8), A = at(a, this.integer(1, 6)), B = at(b, this.integer(1, 6)), dx = B.x - A.x, dz = B.z - A.z, length = Math.hypot(dx, dz);
        if (!buildable(A) || !buildable(B) || length < (spare ? 280 : gravity < 5 ? 385 : 500) || length > farthest || Math.abs(dz / dx) > (spare ? .4 : straight)) continue;
        spawns = [A, B];
        line = lots.filter(p => !spawns.includes(p)).map(p => ({ p, t: ((p.x - A.x) * dx + (p.z - A.z) * dz) / length / length, off: Math.abs((p.x - A.x) * dz - (p.z - A.z) * dx) / length })).filter(o => o.t > .1 && o.t < .9);
        blockers = line.filter(o => o.off < 20 && buildable(o.p)).map(o => o.p);
        if (plan === 'shadow') blockers = blockers.filter(p => p === at(a + 1, A.r) || p === at(b - 1, B.r));
        if (blockers.length || plan === 'open' || plan === 'canopy') break;
      }
      if (!spawns || !blockers.length && !['open', 'canopy'].includes(plan)) { this.unfair = true; return; }
      const strength = { tower: this.pick([46, 52, 56]), shadow: this.integer(66, 69), gate: 43, canopy: 0, open: 0 }[plan];
      const highest = Math.min(district.spawn[1], plan === 'shadow' ? 10 : plan === 'gate' ? 10 : plan === 'canopy' ? 14 : plan === 'tower' ? strength > 50 ? 11 : 14 : 20), lowest = Math.min(district.spawn[0], highest);
      const spawnHeight = this.integer(lowest, highest), portals = plan === 'gate' ? this.pick([[0], [1]]) : plan === 'canopy' ? this.pick([[0], [1], [0, 1], [0, 1]]) : [];
      const forward = portals.length ? 0 : plan === 'shadow' ? 12 : this.pick([0, 0, 8, 12]);
      this.gorillas = spawns.map((p, player) => {
        const floors = clamp(player ? spawnHeight + this.pick(strength ? [-1, 0, 1] : [-3, -1, 0, 1, 3]) : spawnHeight, lowest, highest), portal = portals.includes(player) ? { floors, clear: plan === 'gate' ? 12 : 10 } : null;
        const b = this.addBuilding(p, district, { nx: portal || plan === 'shadow' ? 8 : this.integer(6, 8), nz: portal ? 8 : this.integer(6, 8), ny: portal ? floors + portal.clear + 2 : floors, plain: true, portal }); b.player = player;
        return { x: b.x + b.width / 2 + (player ? -forward : forward), y: floors * CELL, z: b.z + b.depth / 2, alive: true, grounded: true, fall: null, push: null };
      });
      this.gorillas.forEach((g, player) => { g.heading = this.opponentHeading(player); g.leap = null; g.dazed = false; });
      this.tame();
      const setup = { obstacle: null, rears: [] }, taken = new Set(spawns);
      if (strength && blockers.length) {
        // Tall enough for the elevations it is meant to stop, low enough for those that stay free.
        const freeAbove = { tower: strength + 10, shadow: 75, gate: 49 }[plan];
        const feasible = blockers.map(p => ({ p, ny: Math.max(8, this.pathFloor(p, strength, Math.max) + 2), most: this.pathFloor(p, freeAbove, Math.min) })).filter(o => o.ny <= Math.min(MAX_FLOORS, o.most));
        if (!feasible.length) { this.unfair = true; return; }
        const best = this.pick(feasible); setup.headroom = best.most - best.ny;
        setup.obstacle = this.addBuilding(best.p, district, { nx: plan === 'shadow' ? 8 : 6, nz: 8, ny: best.ny, style: 'tower', plain: true, shapes: plan === 'tower' ? FORMS : ['slab', 'stepped', 'crown'] }); taken.add(best.p);
        setup.near = best.p.x - spawns[0].x < spawns[1].x - best.p.x ? 0 : 1;
      }
      // A taller house behind the gorilla catches long throws and can come down on its roof.
      const backs = spawns.map((p, player) => {
        const q = at(p.c + (player ? 1 : -1), p.r), floor = this.gorillas[player].y / CELL; if (!buildable(q)) return null;
        // The upper part has to reach from its front wall across the gorilla.
        const gap = Math.abs(this.gorillas[player].x - q.x - LOT / 2) - 12 - 24, upper = Math.ceil((gap + 14) / CELL);
        return { q, floor, upper, reaches: portals.includes(player) || floor + 1 + upper <= MAX_FLOORS };
      });
      const ruins = !spare && backs.every(o => o?.reaches) && this.random() < RUINS;
      if (!spare && (ruins || this.random() < .9)) backs.forEach((o, player) => {
        if (!o) return;
        const lean = player ? -1 : 1, cracked = ruins && !portals.includes(player), ny = cracked ? o.floor + 1 + o.upper + this.integer(0, 1) : o.floor + this.integer(6, 11);
        const b = this.addBuilding(o.q, district, { nx: 6, nz: 8, ny: Math.min(MAX_FLOORS, ny), plain: true, shapes: ['crown'], push: lean * 12 }); taken.add(o.q); setup.rears.push(b);
        /* The second way to win: a cracked house whose upper part comes down on the gorilla in front of it, provided it
           is hit from the front, above that roof. Under a portal the slab itself hangs on cracked pillars. */
        if (cracked) this.dilapidate(b, o.floor + 1, .47, lean * .12);
        else if (ruins) { const home = this.buildings[player]; this.dilapidate(home, o.floor + home.portal.clear / CELL - 1, .36, 0); }
      });
      // The obstacle itself is merely worn: it takes two or three good hits.
      if (setup.obstacle && this.random() < .6 && this.district.id !== 'oldtown') this.dilapidate(setup.obstacle, Math.round(setup.obstacle.ny * .55), .12, 0);
      // Everything else on the line stays below the elevations that are meant to be free.
      const lowestFree = { open: 27, canopy: 27, gate: 47, tower: 0, shadow: 0 }[plan];
      const caps = new Map(lowestFree ? line.filter(o => o.off < 58).map(o => [o.p, Math.max(2, this.pathFloor(o.p, lowestFree, Math.min) - 1)]) : []);
      // The remaining plots: a landmark, yards, parks and plazas in the district's own proportion.
      const free = lots.filter(p => !taken.has(p) && p.kind === 'building'), inner = free.filter(p => p.c > 0 && p.c < 9 && p.r > 0 && p.r < 7);
      const offLine = inner.filter(p => !line.some(o => o.p === p && o.off < 60));
      this.pick(offLine.length ? offLine : inner).kind = 'landmark';
      for (const p of free) if (p.kind === 'building') {
        const v = this.random(), { park, plaza, yard } = district.open;
        p.kind = v < park ? 'park' : v < park + plaza ? 'plaza' : v < park + plaza + yard ? 'yard' : 'building';
      }
      for (const [kind, least] of [['park', 2], ['plaza', 1], ['yard', district.open.yard > .1 ? 3 : 1]]) {
        for (let guard = 0; guard < 40 && free.filter(p => p.kind === kind).length < least; guard++) { const p = this.pick(free); if (p.kind === 'building') p.kind = kind; }
      }
      // Later rounds need roofs with a taller house behind them too: four on either side, away from the first duel.
      const steps = new Map(), perches = this.perches = new Set(), stair = (p, back, floors) => { steps.set(p, { nx: 8, nz: 8, ny: floors, plain: true }); steps.set(back, { nx: 6, nz: 8, ny: floors + 1 + Math.ceil((Math.abs(p.x - back.x) - 36 + 26) / CELL), plain: true, shapes: ['crown'], push: Math.sign(p.x - back.x) * 12 }); };
      for (const side of [-1, 1]) {
        const spots = free.filter(p => p.kind === 'building' && (side < 0 ? p.c === 1 || p.c === 2 : p.c === 7 || p.c === 8)); let made = 0;
        while (spots.length && made < 4) { const [p] = spots.splice(this.integer(0, spots.length - 1), 1), back = at(p.c + side, p.r); if ([p, back].every(q => buildable(q) && free.includes(q) && !steps.has(q) && !caps.has(q))) { stair(p, back, this.integer(7, 13)); made++; } }
      }
      for (const p of free) {
        if (steps.has(p)) perches.add(this.addBuilding(p, district, steps.get(p)));
        else if (p.kind === 'landmark') {
          const { size, floors, style } = district.landmark;
          Object.assign(this.addBuilding(p, district, { nx: size, nz: size, ny: this.integer(...floors), style, plain: true }), { landmark: this.district.id, form: null });
        } else if (p.kind === 'building') this.addBuilding(p, district, { ny: Math.min(caps.get(p) ?? 99, this.integer(...(p.c < 2 || p.c > 7 || p.r < 2 || p.r > 5 ? district.outer : district.floors))) });
      }
      this.plots = lots.map(({ x, z, seed, kind }) => ({ x, z, kind, seed }));
      this.addStreets(xs, zs, shift, canal, centre);
      this.shapeStreets(lots, new Set([...taken, ...steps.keys(), ...lots.filter(p => p.kind === 'landmark')]), line, xs, zs, shift, canal);
      const distance = new Map(line.map(o => [o.p, o.off]));
      this.addProps(district, lots.filter(p => p.kind === 'yard' && !this.paved(p)).sort((a, b) => (distance.get(b) ?? 400) - (distance.get(a) ?? 400)), line, setup);
      this.scenario = Object.fromEntries([0, 1].map(player => {
        return [player, this.task(plan, plan === 'shadow' && setup.near === player, portals.includes(player), portals.includes(1 - player))];
      }));
      this.surveyed = this.revision;
    }
    // Cracks from the start. The damage is the same in every district, brittle walls only make new hits worse.
    dilapidate(b, level, amount, lean) {
      intact(b); const y = (level + .5) * CELL;
      for (let i = 0; i < b.ny; i++) b.wear[i] = Math.max(b.wear[i], Math.round(1e4 * amount * clamp(1.2 - Math.abs((i + .5) * CELL - y) / 60, 0, 1)) / 1e4);
      b.lean.x += lean; this.assess(b);
    }
    /* What breaks the regular grid: a diagonal avenue and a round place that cut the corners off the houses, blocks of two
       plots around a courtyard, and streets that end blindly. The duel itself, that is both roofs, the obstacle, the
       houses behind and the landmark, is never touched. Draws from its own random numbers. */
    shapeStreets(lots, keep, line, xs, zs, shift, canal) {
      const plan = this.plan = { avenue: null, circus: null, superblocks: [], deadEnds: [] }, random = this.random; this.random = seededRandom(`${this.seed}/${this.round}/${this.attempts}/streets`);
      const { left, right, back, front } = cityBounds(this), x0 = left + 16.5, x1 = right - 16.5, z0 = back + 16.5, z1 = front - 16.5, regular = !shift.some(Boolean);
      const home = new Map(lots.map(p => [p, this.buildings.find(b => b.x + b.width / 2 > p.x && b.x + b.width / 2 < p.x + LOT && b.z + b.depth / 2 > p.z && b.z + b.depth / 2 < p.z + LOT)])), kept = [...keep].map(p => home.get(p)).filter(Boolean), gone = new Set(), cut = new Set();
      const lane = r => r < 0 ? z0 : r > 6 ? z1 : (zs[r] + LOT + zs[r + 1]) / 2, column = c => c < 0 ? x0 : c > 8 ? x1 : (xs[c] + LOT + xs[c + 1]) / 2;
      // Removes whole columns of cells; inside(x, z): does this cell reach into the open space?
      const clip = inside => {
        for (const [p, b] of home) {
          if (!b || keep.has(p) || gone.has(b)) continue;
          let left = 0; const open = []; for (let z = 0; z < b.nz; z++) for (let x = 0; x < b.nx; x++) if (inside(b.x + (x + .5) * CELL, b.z + (z + .5) * CELL)) open.push(x + b.nx * z); else if (!b.removed0.includes(x + b.nx * z)) left++;
          if (!open.length) continue; cut.add(p);
          if (left < 14) { gone.add(b); p.kind = 'plaza'; continue; }
          for (let y = 0; y < b.ny; y++) for (const i of open) b.removed.add(i + b.nx * b.nz * y); b.removed0 = [...b.removed];
        }
      };
      if (!canal && !this.park && this.random() < .55) for (let guard = 0; guard < 60 && !plan.avenue; guard++) {
        const width = this.pick([32, 36, 40]), from = { x: Math.round(x0 + 60 + this.random() * (x1 - x0 - 120)), z: z0 }, run = (this.random() < .5 ? -1 : 1) * (330 + this.random() * 420), to = { x: Math.round(from.x + run), z: z1 };
        if (to.x < x0 + 40 || to.x > x1 - 40) continue;
        const avenue = { from, to, width }; if (kept.some(b => [[0, 0], [b.width, 0], [0, b.depth], [b.width, b.depth]].some(([x, z]) => aside(avenue, b.x + x, b.z + z) < width / 2 + 3) || crosses(avenue, b))) continue;
        plan.avenue = avenue; const length = Math.hypot(to.x - from.x, to.z - from.z), reach = CELL / 2 * (Math.abs(to.x - from.x) + Math.abs(to.z - from.z)) / length; clip((x, z) => aside(avenue, x, z) < width / 2 + reach);
      }
      if (!canal && regular && this.random() < .45) for (let guard = 0; guard < 40 && !plan.circus; guard++) {
        const x = column(this.integer(1, 7)), z = lane(this.integer(1, 5)), r = this.pick([44, 48, 54]), near = (b, w = b.width, d = b.depth) => Math.hypot(Math.max(b.x - x, 0, x - b.x - w), Math.max(b.z - z, 0, z - b.z - d));
        const off = plan.avenue ? aside(plan.avenue, x, z) : 0; if (kept.some(b => near(b) < r + 3) || this.park && near(this.park, this.park.width, this.park.depth) < r + 8 || off > 14 && off < r + 45) continue;
        plan.circus = { x, z, r }; clip((cx, cz) => Math.hypot(Math.max(0, Math.abs(cx - x) - CELL / 2), Math.max(0, Math.abs(cz - z) - CELL / 2)) < r);
        this.streets = this.streets.flatMap(s => { const upright = s.x1 === s.x2, at = upright ? s.x1 - x : s.z1 - z, gap = Math.sqrt(Math.max(0, (r * .72) ** 2 - at * at)); return gap ? clipStreet(s, (upright ? z : x) - gap, (upright ? z : x) + gap) : [s]; });
      }
      const crowded = new Set(line.filter(o => o.off < 78).map(o => o.p)), free = p => p?.kind === 'building' && !keep.has(p) && !crowded.has(p) && !cut.has(p) && home.get(p) && !plan.superblocks.some(b => b.plots.includes(lots.indexOf(p)));
      if (this.random() < .6) for (let guard = 0, want = this.integer(1, 2); guard < 40 && plan.superblocks.length < want; guard++) {
        const p = this.pick(lots), beside = !regular || this.random() < .6, q = beside ? p.c < 9 && lots[p.r * 10 + p.c + 1] : lots[(p.r + 1) * 10 + p.c]; if (!free(p) || !free(q)) continue;
        // The block also closes the street in between, so its whole outline has to stay clear of the other places.
        const w = beside ? q.x - p.x + LOT : LOT, d = beside ? LOT : q.z - p.z + LOT; if (plan.avenue && [p, q].some(o => aside(plan.avenue, o.x + 36, o.z + 36) < 80) || plan.circus && Math.hypot(Math.max(p.x - plan.circus.x, 0, plan.circus.x - p.x - w), Math.max(p.z - plan.circus.z, 0, plan.circus.z - p.z - d)) < plan.circus.r) continue;
        const a = home.get(p), span = Math.floor(((beside ? q.x - p.x : q.z - p.z) + LOT - 6) / CELL), ny = clamp(Math.min(a.ny, home.get(q).ny), 4, 8); gone.add(a); gone.add(home.get(q)); if (span > MAX_FLOORS) continue;
        const b = this.addBuilding({ x: (p.x + q.x) / 2, z: (p.z + q.z) / 2, seed: p.seed }, DISTRICTS[this.district.id], { nx: beside ? span : 8, nz: beside ? 8 : span, ny, style: a.style === 'warehouse' ? 'warehouse' : 'block', plain: true });
        for (let y = 0; y < ny; y++) for (let z = 2; z < b.nz - 2; z++) for (let x = 2; x < b.nx - 2; x++) b.removed.add(cellIndex(b, x, y, z)); b.removed0 = [...b.removed];
        plan.superblocks.push({ x: b.x, z: b.z, width: b.width, depth: b.depth, house: b, plots: [lots.indexOf(p), lots.indexOf(q)] });
        const at = beside ? (p.x + LOT + q.x) / 2 : lane(p.r), lo = beside ? lane(p.r - 1) : column(p.c - 1), hi = beside ? lane(p.r) : column(p.c);
        this.streets = this.streets.flatMap(s => (beside ? s.x1 === s.x2 && Math.abs(s.x1 - at) < 1 : s.z1 === s.z2 && Math.abs(s.z1 - at) < 1) ? clipStreet(s, lo, hi) : [s]);
      }
      if (this.random() < .45) for (let guard = 0, want = this.integer(1, 2); guard < 20 && plan.deadEnds.length < want; guard++) {
        const c = this.integer(0, 8), top = this.random() < .5, row = top ? 0 : 7, x = column(c) + shift[row], open = top ? lane(0) : lane(6), end = top ? open - 62 : open + 62, edge = top ? z0 : z1;
        const s = this.streets.find(o => o.x1 === o.x2 && Math.abs(o.x1 - x) < 1 && Math.min(o.z1, o.z2) <= Math.min(open, edge) + 1 && Math.max(o.z1, o.z2) >= Math.max(open, edge) - 1); if (!s || x === x0 || x === x1 || plan.avenue && [open, edge].some(z => aside(plan.avenue, x, z) < 60)) continue;
        this.streets.splice(this.streets.indexOf(s), 1, ...clipStreet(s, Math.min(end, edge), Math.max(end, edge))); plan.deadEnds.push({ x1: x, z1: open, x2: x, z2: end, width: s.width });
      }
      this.buildings = this.buildings.filter(b => !gone.has(b)); for (const o of plan.superblocks) { o.building = this.buildings.indexOf(o.house); delete o.house; }
      lots.forEach((p, i) => { this.plots[i].kind = p.kind; }); this.random = random;
    }
    // Does the avenue or the round place run across this plot?
    paved(p) {
      const { avenue, circus } = this.plan, x = p.x + LOT / 2, z = p.z + LOT / 2; return Boolean(avenue && aside(avenue, x, z) < avenue.width / 2 + 50 || circus && Math.hypot(x - circus.x, z - circus.z) < circus.r + 50);
    }
    /* Axes of every road, the ring road around the city included. A canal is crossed by bridges, a central park
       interrupts the streets, and in a staggered city the side streets are only one row long. */
    addStreets(xs, zs, shift, canal, centre) {
      const { left, right, back, front } = cityBounds(this), x0 = left + 16.5, x1 = right - 16.5, z0 = back + 16.5, z1 = front - 16.5;
      this.streets = []; this.bridges = []; this.park = null;
      const add = (ax, az, bx, bz, width) => this.streets.push({ x1: ax, z1: az, x2: bx, z2: bz, width });
      if (centre.length) { const x = xs[centre[0]], z = zs[3]; this.park = { x, z, width: xs[centre.at(-1)] + LOT - x, depth: zs[4] + LOT - z }; }
      const p = this.park, lanes = zs.slice(1).map((z, r) => ({ at: (zs[r] + LOT + z) / 2, width: z - zs[r] - LOT }));
      add(x0, z0, x1, z0, 33); add(x0, z1, x1, z1, 33); add(x0, z0, x0, z1, 33); add(x1, z0, x1, z1, 33);
      for (const { at, width } of lanes) if (p && at > p.z && at < p.z + p.depth) { add(x0, at, p.x - 11, at, width); add(p.x + p.width + 11, at, x1, at, width); } else add(x0, at, x1, at, width);
      const columns = xs.slice(1).map((x, c) => ({ at: (xs[c] + LOT + x) / 2, width: x - xs[c] - LOT }));
      for (const { at, width } of columns) {
        if (shift.some(Boolean)) zs.forEach((_, r) => add(at + shift[r], r ? lanes[r - 1].at : z0, at + shift[r], r < 7 ? lanes[r].at : z1, width));
        else if (p && at > p.x && at < p.x + p.width) { add(at, z0, at, p.z - 11, width); add(at, p.z + p.depth + 11, at, z1, width); }
        else add(at, z0, at, z1, width);
      }
      if (canal?.c !== undefined) for (const { at, width } of lanes) this.bridges.push({ x1: xs[canal.c], z1: at, x2: xs[canal.c] + LOT, z2: at, width });
      if (canal?.r !== undefined) for (const { at, width } of columns) this.bridges.push({ x1: at, z1: zs[canal.r], x2: at, z2: zs[canal.r] + LOT, width });
    }
    addBuilding(plot, district, { nx = this.integer(...district.size), nz = this.integer(...district.size), ny, style = this.pick(district.styles), plain = false, portal = null, push = 0, shapes = null }) {
      if (style === 'warehouse' && !plain) { nx = Math.max(nx, 7); ny = Math.min(ny, 6); }
      const b = { x: plot.x + (LOT - nx * CELL) / 2 + push, z: plot.z + (LOT - nz * CELL) / 2, nx, ny, nz, width: nx * CELL, depth: nz * CELL, height: ny * CELL, color: this.pick(district.colors), seed: plot.seed, style, removed0: [], removed: null, wear: Array(ny).fill(0), lean: { x: 0, z: 0 }, strength: 1, weak: null };
      const carve = (from, open, to = ny) => { for (let y = from; y < to; y++) for (let z = 0; z < nz; z++) for (let x = 0; x < nx; x++) if (open(x, z)) b.removed0.push(cellIndex(b, x, y, z)); };
      const ring = inset => (x, z) => x < inset || z < inset || x >= nx - inset || z >= nz - inset;
      // A portal: four pillars at the sides carry a slab high above the roof the gorilla stands on.
      if (portal) { b.portal = { y: portal.floors * CELL, clear: portal.clear * CELL }; carve(portal.floors, (x, z) => z > 0 && z < nz - 1 || x > 1 && x < nx - 2, portal.floors + portal.clear); }
      const small = Math.min(nx, nz);
      if (portal || ny < 9 || small < 5) b.form = null; else if (plain && !shapes) b.form = 'slab';
      else {
        // Never the same shape side by side. The choice hangs on the plot, not on the random numbers of the city.
        const near = this.buildings.filter(o => o.form && Math.hypot(o.x + o.width / 2 - b.x - b.width / 2, o.z + o.depth / 2 - b.z - b.depth / 2) < 170).map(o => o.form), list = SHAPES[this.district.id].filter(f => (!shapes || shapes.includes(f)) && (small > 5 || !['twin', 'crown'].includes(f))), fresh = list.filter(f => !near.includes(f));
        const choice = fresh.length ? fresh : FORMS.filter(f => (shapes || FORMS).includes(f) && !near.includes(f) && (small > 5 || !['twin', 'crown'].includes(f))); b.form = choice.length ? choice[plot.seed % choice.length] : list[plot.seed % list.length] || 'slab';
        if (b.form === 'stepped') { carve(Math.round(ny * .45), ring(1)); if (small > 5) carve(Math.round(ny * .76), (x, z) => !ring(1)(x, z) && ring(2)(x, z)); }
        // Two shafts on one base, joined at the top: a window to throw through.
        if (b.form === 'twin') { const half = nz >> 1; carve(Math.max(3, ny - 3 - Math.min(8, ny >> 1)), (x, z) => z === half || z === nz - 1 - half || z === half - 1, ny - 3); }
        if (b.form === 'crown') { carve(ny - 4, ring(1)); carve(ny - 2, (x, z) => !ring(1)(x, z) && ring(2)(x, z)); }
        if (b.form === 'chimney') { const w = small > 5 ? 4 : 3, x0 = nx - w >> 1, z0 = nz - w >> 1; carve(Math.round(ny * .34), (x, z) => x < x0 || z < z0 || x >= x0 + w || z >= z0 + w); }
      }
      if (!plain && ['block', 'brick'].includes(style) && Math.min(nx, nz) >= 6 && plot.seed % 3) {
        const w = nx >> 1, d = nz >> 1, right = plot.seed % 2, front = plot.seed % 5 > 2;
        carve(plot.seed % 3 === 1 ? 0 : ny >> 1, (x, z) => (right ? x >= w + 1 : x < w - 1) && (front ? z >= d + 1 : z < d - 1));
      }
      b.removed = new Set(b.removed0); b.removed0 = [...b.removed]; this.buildings.push(b); return b;
    }
    // Storey at which the exact throws of both players at this elevation cross the plot (Math.min or Math.max of both).
    pathFloor(plot, angle, choose) {
      const floors = [0, 1].map(player => {
        const s = this.solve(player, angle); if (!s) return 99;
        const shot = this.launch(player, s.angle, s.power, s.direction, 'normal'); let lowest = Infinity;
        for (let i = 1; i < 60; i++) {
          const p = pointAt(shot, s.time * i / 60, this.wind, this.options.gravity, this.windZ);
          if (Math.abs(p.x - plot.x - LOT / 2) < 30 && Math.abs(p.z - plot.z - LOT / 2) < 30) lowest = Math.min(lowest, p.y);
        }
        return lowest === Infinity ? 99 : Math.floor(lowest / CELL);
      });
      return choose(...floors);
    }
    addProps(district, yards, line, { obstacle, rears, headroom }) {
      const industrial = this.district.id === 'industrial', gas = industrial ? 36 : 28;
      const add = prop => { this.props.push({ id: this.props.length + 1, alive: true, ...prop }); return this.props.at(-1); };
      const between = (a, b) => a + this.random() * (b - a);
      yards.forEach((p, i) => {
        const x = p.x + LOT / 2, z = p.z + LOT / 2;
        if (i === 0 || i === 1 && this.random() < .5) {
          // The jib turns freely: above every roof (and gorilla) it can reach, or short enough to miss them.
          const cx = x + 10, cz = z + 10, [A, B] = this.gorillas, length = Math.hypot(B.x - A.x, B.z - A.z), off = Math.abs((cx - A.x) * (B.z - A.z) - (cz - A.z) * (B.x - A.x)) / length;
          let jib = Math.min(this.integer(9, 13), Math.floor((off - 16) / 8)) * 8, h = 0; if (jib < 40) return;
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
        if (i >= yards.length - (industrial ? 3 : 1)) for (let n = 0; n < (industrial ? 2 : 1); n++) add({ type: 'gastank', x: x - 18, y: 0, z: z - 16 + n * 26, r: 8, h: 14, blast: gas });
      });
      const roofs = this.buildings.map((b, building) => ({ b, building })).filter(({ b }) => b.player === undefined && b.ny >= 3 && !b.landmark && !this.perches.has(b));
      const place = (type, size, choice) => {
        for (let guard = 0; guard < 12 && choice.length; guard++) {
          const { b, building } = this.pick(choice); if (this.props.some(p => p.building === building)) continue;
          // Far corner of the topmost storey; the windsock keeps the near one.
          for (let z = b.nz - 2; z > 0; z--) for (let x = b.nx - 2; x > 0; x--) if (occupied(b, x, b.ny - 1, z) && occupied(b, x + 1, b.ny - 1, z) === occupied(b, b.nx - 1, b.ny - 1, 1)) {
            return add({ type, x: b.x + (x + .5) * CELL, y: b.height, z: b.z + (z + .5) * CELL, ...size, building });
          }
        }
      };
      const tank = { r: 5, h: 10, blast: gas }, water = { r: 5, h: 14, blast: 12 };
      // Around the duel: tanks at the foot of tall houses, facing the roof they threaten, and on the obstacle.
      rears.forEach(b => { if (this.random() < (industrial ? .95 : .75)) add({ type: 'gastank', x: b.x + b.width / 2 + (b.x > this.gorillas[1].x ? -1 : 1) * (b.width / 2 + 8), y: 0, z: b.z + b.depth / 2 + this.integer(-1, 1) * 12, r: 6, h: 13, blast: gas }); });
      if (obstacle) {
        if (this.random() < .7 && headroom > 1) place(...(this.random() < .5 ? ['watertank', water] : ['gastank', tank]), roofs.filter(({ b }) => b === obstacle));
        if (obstacle.nx < 8 && this.random() < .6) for (const side of [-1, 1]) add({ type: 'gastank', x: obstacle.x + obstacle.width / 2 + side * (obstacle.width / 2 + 7), y: 0, z: obstacle.z + obstacle.depth / 2, r: 5, h: 12, blast: gas });
      }
      // Now and then both gorillas share their roof with a gas bottle in the rear corner.
      if (this.random() < (industrial ? .6 : .3)) this.gorillas.forEach((g, player) => {
        const building = this.buildings.findIndex(b => b.player === player), b = this.buildings[building];
        add({ type: 'gastank', x: b.portal ? g.x + (player ? 14 : -14) : player ? b.x + b.width - 5 : b.x + 5, y: g.y, z: b.portal ? b.z + 20 : b.z + 5, r: 4, h: 10, building, blast: 24 });
      });
      const { watertank, gastank } = district.props;
      const nearby = roofs.filter(({ b }) => line.some(o => o.off < 150 && Math.abs(o.p.x + LOT / 2 - b.x - b.width / 2) < 20 && Math.abs(o.p.z + LOT / 2 - b.z - b.depth / 2) < 20)), tempting = nearby.length ? nearby : roofs;
      for (let i = this.integer(gastank - 1, gastank); i > 0; i--) place('gastank', tank, tempting);
      for (let i = this.integer(watertank - 1, watertank + 1); i > 0; i--) place('watertank', water, roofs.filter(({ b }) => b.ny >= 5));
      if (this.random() < .35) { const dir = this.pick([-1, 1]); add({ type: 'airship', x: Math.round(between(-260, 260)), y: this.integer(290, 330), z: Math.round(between(-180, 200)), r: 20, h: 40, dx: dir * 60, dz: this.pick([-20, 0, 20]) }); }
    }

    /* Crates are a detour: beside the line of fire, but within reach of a throw by either side, and if possible on a roof one
       of the two can jump to. What is inside is known from the start. */
    addCrates(number, count) {
      const [A, B] = this.gorillas, length = Math.hypot(B.x - A.x, B.z - A.z), off = p => Math.abs((p.x - A.x) * (B.z - A.z) - (p.z - A.z) * (B.x - A.x)) / length, spots = [];
      this.buildings.forEach((b, building) => {
        if (b.player !== undefined || b.landmark || b.portal || b.ny < 3 || b.strength < .6 || this.perches.has(b) || this.props.some(p => p.building === building)) return;
        const top = b.ny - 1; for (let z = b.nz - 1; z >= 0; z--) for (let x = b.nx - 1; x >= 0; x--) if (occupied(b, x, top, z)) { const p = { x: b.x + (x + .5) * CELL, y: b.height, z: b.z + (z + .5) * CELL, building }; if (off(p) >= 34 && off(p) <= 190) spots.push(p); return; }
      });
      const hops = (p, g) => { const b = this.buildings[p.building], d = Math.hypot(b.x + b.width / 2 - g.x, b.z + b.depth / 2 - g.z); return d >= JUMP.from && d <= JUMP.to && Math.abs(p.y - g.y) <= JUMP.height; };
      const reached = (p, player) => [50, 64, 74, 38].some(angle => { const s = this.solve(player, angle, { to: { x: p.x, y: p.y + 4, z: p.z } }), h = s && this.simulate(angle, Math.round(s.power), Math.round(s.direction), 'normal', player); return h && Math.hypot(h.x - p.x, h.y - p.y - 4, h.z - p.z) <= 12; });
      for (let i = 0, guard = 0; i < number && spots.length && guard < 24; guard++) {
        const close = spots.filter(p => hops(p, this.gorillas[i % 2])), p = this.pick(i < 2 && close.length ? close : spots); spots.splice(spots.indexOf(p), 1);
        if (!reached(p, 0) || !reached(p, 1)) continue;
        const prize = this.pick(SPECIALS); this.props.push({ id: this.props.length + 1, alive: true, type: 'crate', ...p, r: 5, h: 8, prize, contents: prize, count }); i++;
      }
    }
    /* A prepared demolition, the second way to win, is there for both sides or for none. In most rounds a house beside each
       gorilla has cracks and would come down on it; where that works for one side only, the cracks are healed. */
    undermine() {
      const ways = [0, 1].map(player => this.demolition(player)); if (ways.every(Boolean)) return;
      const random = seededRandom(`${this.seed}/${this.round}/cracks/${this.gorillas.map(g => Math.round(g.x)).join()}`);
      if (random() < CRACKS) for (const player of [0, 1]) if (!ways[player]) for (const { b, side } of this.leaners(1 - player)) {
        const { wear, lean } = b, level = Math.min(b.ny - 4, Math.round(this.gorillas[1 - player].y / CELL) + 1); b.wear = [...wear]; b.lean = { x: side.x * .12, z: side.z * .12 };
        this.dilapidate(b, level, .47, 0); this.revision++; if (ways[player] = this.demolition(player)) break;
        b.wear = wear; b.lean = lean; this.assess(b); this.revision++;
      }
      for (let i = 0; i < 4 && Boolean(ways[0]) !== Boolean(ways[1]); i++) {
        const player = ways[0] ? 0 : 1, b = this.buildings[ways[player].building]; b.wear.fill(0); b.lean = { x: 0, z: 0 }; this.assess(b); this.revision++; ways[player] = this.demolition(player);
      }
      this.surveyed = this.revision;
    }
    // Sound houses next to a gorilla that are tall enough to reach it when they fall, those behind it first.
    leaners(player, g = this.gorillas[player], h = this.opponentHeading(player)) {
      const floor = Math.round(g.y / CELL);
      return this.buildings.flatMap(b => {
        if (b.player !== undefined || b.landmark || b.portal || b.strength < .75 || b.ny > floor + 14) return [];
        const x = g.x - b.x - b.width / 2, z = g.z - b.z - b.depth / 2, flat = Math.abs(x) >= Math.abs(z), off = Math.abs(flat ? z : x), gap = Math.abs(flat ? x : z) - (flat ? b.width : b.depth) / 2;
        if (off > (flat ? b.depth : b.width) / 2 - 6 || gap > 80 || (b.ny - floor - 1) * CELL < gap + 6) return [];
        return [{ b, side: flat ? { x: Math.sign(x), z: 0 } : { x: 0, z: Math.sign(z) }, ahead: -x * Math.cos(h) - z * Math.sin(h) }];
      }).sort((a, b) => a.ahead - b.ahead).slice(0, 3);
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
    launchVelocity(player, angle, power, direction = 0, type = 'normal') {
      power *= BANANA[type].speed; const elevation = angle * RAD, heading = this.opponentHeading(player) + direction * RAD;
      return { vx: Math.cos(elevation) * Math.cos(heading) * power, vy: Math.sin(elevation) * power, vz: Math.cos(elevation) * Math.sin(heading) * power };
    }
    /* Height section along the line of throw, with every solid interval where something overhangs. */
    profile(player = this.turn, direction = 0) {
      const g = this.gorillas[player], o = this.gorillas[1 - player], h = this.throwHeading(player, 0, direction), c = Math.cos(h), n = Math.sin(h);
      const target = { d: round1((o.x - g.x) * c + (o.z - g.z) * n), y: o.y }, length = CELL * Math.ceil(Math.hypot(o.x - g.x, o.z - g.z) * 1.22 / CELL), samples = [], props = [];
      for (let d = 0; d <= length; d += CELL) {
        const x = g.x + c * d, z = g.z + n * d, spans = []; let building = null;
        for (let y = 0; y < MAX_FLOORS; y++) {
          const at = this.terrainAt(x, (y + .5) * CELL, z); if (!at) continue;
          building = at - 1; if (spans.length && spans.at(-1)[1] === y * CELL) spans.at(-1)[1] += CELL; else spans.push([y * CELL, (y + 1) * CELL]);
        }
        const sample = { d, top: spans.length ? spans.at(-1)[1] : 0, building };
        if (spans.length > 1 || spans.length && spans[0][0] > 0) sample.spans = spans;
        samples.push(sample);
      }
      for (const p of this.props) if (p.alive) {
        const d = (p.x - g.x) * c + (p.z - g.z) * n, side = Math.abs((p.z - g.z) * c - (p.x - g.x) * n);
        if (d >= 0 && d <= length && side <= Math.max(16, p.r + 8)) props.push({ id: p.id, d: round1(d), y: p.type === 'crane' ? p.y + p.h : p.y, type: p.type, r: p.r });
      }
      return { length, start: { d: 0, y: g.y }, samples, target, props };
    }
    setAim(angle, direction) {
      if (this.phase !== 'aiming' || ![angle, direction].every(Number.isFinite) || angle < 0 || angle > 360 || Math.abs(direction) > 180) return;
      this.gorillas[this.turn].heading = this.throwHeading(this.turn, angle, direction);
      this.gorillas[1 - this.turn].heading = this.opponentHeading(1 - this.turn);
    }
    launch(player, angle, power, direction, type) {
      const g = this.gorillas[player], x = g.x, y = g.y + LAUNCH, z = g.z;
      return { startX: x, startY: y, startZ: z, x, y, z, ...this.launchVelocity(player, angle, power, direction, type), time: 0, ticks: 0, before: 0, type, arms: BANANA[type].arms, windScale: BANANA[type].wind, canyon: this.district.id === 'downtown', aloft: this.aloft, player, charged: false, sun: null, trail: [], path: [], stride: 4, closest: 1e9, near: null, cross: null, bounced: null };
    }
    fire(angle, power, direction = 0, type = 'normal') {
      if (this.phase !== 'aiming' || ![angle, power, direction].every(Number.isFinite) || angle < 0 || angle > 360 || power < 0 || power > 360 || direction < -180 || direction > 180) return false;
      const player = this.turn;
      if (!BANANAS.includes(type) || (type !== 'normal' && (this.shootout || !(this.ammo[player][type] > 0)))) return false;
      // Hundredths are plenty, and what is written down has to be exactly what was thrown.
      [angle, power, direction] = [angle, power, direction].map(v => Math.round(v * 100) / 100); this.log({ k: 'throw', a: angle, p: power, d: direction, t: type }); this.homing = [];
      this.setAim(angle, direction);
      // Launched before the turn is counted: that already turns the high wind for the next throw.
      const s = this.launch(player, angle, power, direction, type);
      if (type !== 'normal') this.ammo[player][type]--;
      this.throws[player]++; this.turns[player]++; this.practice[player]++; this.stats[player].throws++; this.lastShots[player] = { angle, power, direction, type }; this.sunHit = false;
      const g = this.gorillas[player], o = this.gorillas[1 - player], sun = sunPosition(this);
      // Behind clouds the disc is not drawn, so it cannot be hit either.
      s.sun = { x: sun.x, y: sun.y, z: sun.z, radius: this.weather === 'clear' ? sun.radius : 0 };
      this.aim = { player, angle, power, direction, type, x: o.x, y: o.y + 14, z: o.z, heading: this.opponentHeading(player), best: null, wind: { x: this.wind, z: this.windZ, aloft: s.aloft }, homes: [this.homeOf(player), this.homeOf(1 - player)], stood: this.places(), falls: this.topples.length, sizes: this.buildings.map(b => b.removed.size) };
      this.shot = s; this.shots = [s]; this.impacts = []; this.landed = []; this.accumulator = 0;
      this.phase = 'flying'; this.lastEvent = 'throw'; this.emit('throw', s.x, s.y, s.z, { player, banana: type });
      this.track(s);
      if (power < 2) { this.strike(s, { type: 'gorilla', player, x: g.x, y: g.y + 16, z: g.z }); this.endFlight(); }
      return true;
    }

    /* ---------- Jump ---------- */
    // Index of the house a gorilla stands on, or null.
    homeOf(player) {
      // A crater may have opened right below the middle: then the feet decide.
      const g = this.gorillas[player]; for (const [dx, dz] of [[0, 0], ...FEET]) { const at = this.terrainAt(g.x + dx, g.y - .5, g.z + dz); if (at) return at - 1; }
      return null;
    }
    // Where to stand on a roof: level, carried all around, open above and clear of tanks. Null if there is no such place.
    footing(b) {
      for (const [dx, dz] of [[0, 0], [8, 0], [-8, 0], [0, 8], [0, -8]]) {
        const x = b.x + b.width / 2 + dx, z = b.z + b.depth / 2 + dz, around = [-12, 0, 12].flatMap(i => [-12, 0, 12].map(j => [x + i, z + j]));
        let y = b.height; while (y > 0 && !around.some(([i, j]) => this.terrainAt(i, y - .5, j))) y -= CELL;
        if (y < 24 || !around.every(([i, j]) => this.terrainAt(i, y - .5, j))) continue;
        if (this.props.some(p => p.alive && !['airship', 'crate'].includes(p.type) && propDistance(p, x, y + 14, z, true) < 20)) continue;
        return { x, y, z };
      }
      return null;
    }
    /* Neighbouring roofs a gorilla may jump to instead of throwing, from left to right as seen toward the opponent.
       Only roofs from which both sides can still hit each other. */
    jumpTargets(player = this.turn) {
      if (this.phase !== 'aiming' || this.lastChance || this.shootout || !(this.jumps[player] > 0)) return [];
      const key = [player, this.revision, this.wind, this.windZ, ...this.props.map(p => p.angle ?? p.x), ...this.gorillas.flatMap(g => [g.x, g.y, g.z])].join(), cached = jumpCache.get(this);
      if (cached?.key === key) return cached.list.map(t => ({ ...t }));
      const g = this.gorillas[player], home = { x: g.x, y: g.y, z: g.z }, forward = this.opponentHeading(player), list = [], calm = { x: this.wind, z: this.windZ };
      this.buildings.forEach((b, building) => {
        if (b.landmark || b.portal || b.strength < .6 || this.gorillas.some(o => o.x > b.x && o.x < b.x + b.width && o.z > b.z && o.z < b.z + b.depth)) return;
        const reach = Math.hypot(b.x + b.width / 2 - home.x, b.z + b.depth / 2 - home.z); if (reach < JUMP.from - 8 || reach > JUMP.to + 8) return;
        const spot = this.footing(b), distance = spot && Math.hypot(spot.x - home.x, spot.z - home.z);
        if (!spot || distance < JUMP.from || distance > JUMP.to || Math.abs(spot.y - home.y) > JUMP.height) return;
        const arc = this.arch(home, spot); if (!arc) return;
        Object.assign(g, spot);
        // The opponent throws next, in the wind that is announced for then.
        if (this.nextWind) { this.wind = this.nextWind.x; this.windZ = this.nextWind.z; }
        const fair = this.hitWindow(1 - player, this.options.gravity < 5 ? 1 : 2) && this.hitWindow(player, 1);
        Object.assign(g, home); this.wind = calm.x; this.windZ = calm.z;
        const heading = Math.atan2(spot.z - home.z, spot.x - home.x);
        if (fair) list.push({ building, ...spot, arc, distance: Math.round(distance), heading, turn: wrapDegrees((heading - forward) / RAD) });
      });
      list.sort((a, b) => a.turn - b.turn || a.distance - b.distance);
      jumpCache.set(this, { key, list }); return list.map(t => ({ ...t }));
    }
    /* Lowest arc from roof to roof on which the whole body (14 m wide, 24 m tall) stays clear of every cell, tank and
       crane; metres above the straight line at its middle. Null if there is none: such a roof is not offered. */
    arch(from, to) {
      const usual = Math.ceil(12 + Math.hypot(to.x - from.x, to.z - from.z) * .14), steps = 480, props = this.props.filter(p => p.alive);
      const free = height => {
        for (let i = 0; i <= steps; i++) {
          const { x, y, z } = leapPoint({ from, to, height }, i / steps);
          for (const dy of [.2, 8.1, 16, 23.9, 25.5]) for (const dx of [-7, 0, 7]) for (const dz of [-7, 0, 7]) if (this.terrainAt(x + dx, y + dy, z + dz)) return false;
          if (props.some(p => propDistance(p, x, clamp(p.y + p.h / 2, y, y + 24), z) < 8 || p.type === 'crane' && propDistance(p, x, clamp(p.y + p.h, y, y + 24), z) < 8)) return false;
        }
        return true;
      };
      for (let height = usual; height <= MAX_ARC; height += 6) if (free(height)) return height;
      return null;
    }
    jump(building) {
      const player = this.turn, to = this.jumpTargets(player).find(t => t.building === building); if (!to) return false;
      const g = this.gorillas[player]; this.log({ k: 'jump', b: building }); this.homing = [];
      this.chronicle?.at(-1)?.jumps.push({ player, from: this.places()[player], to: { x: to.x, y: to.y, z: to.z }, after: this.chronicle.at(-1).throws.length });
      this.jumps[player]--; this.turns[player]++; this.accumulator = 0; this.shot = null; this.aim = null;
      g.heading = to.heading; g.leap = { from: { x: g.x, y: g.y, z: g.z }, to: { x: to.x, y: to.y, z: to.z }, building, height: to.arc, age: 0, duration: Math.round(70 + to.distance / 5 + Math.max(0, to.arc - 36) / 3) / 100 };
      this.phase = 'jumping'; this.lastEvent = 'jump'; this.emit('jump', g.x, g.y, g.z, { player, building, to: { ...g.leap.to } });
      return true;
    }
    // One fixed step of the leap; landing ends the turn.
    soar(seconds) {
      const player = this.turn, g = this.gorillas[player], l = g.leap; l.age += seconds;
      const k = Math.min(1, l.age / l.duration); Object.assign(g, leapPoint(l, k));
      if (k < 1) return;
      Object.assign(g, l.to); g.leap = null; this.accumulator = 0;
      for (const b of this.buildings) if (b.player === player) delete b.player;
      this.buildings[l.building].player = player; this.revision++;
      // Nobody's old values fit any more; the jumper keeps part of the feeling for the distance.
      for (const h of this.history) if (h) h.stale = true;
      this.practice[1 - player] = 0; this.practice[player] >>= 1;
      this.gorillas.forEach((o, p) => { o.heading = this.opponentHeading(p); });
      this.emit('landed', g.x, g.y, g.z, { player, building: l.building });
      for (const p of this.props) if (p.alive && p.type === 'crate' && p.building === l.building) { p.alive = false; this.ammo[player][p.prize] += p.count; this.emit('crate', p.x, p.y + p.h / 2, p.z, { prop: p.id, delay: 0, player, banana: p.prize, count: p.count, jumped: true }); }
      this.closeTurn();
    }
    /* The city has changed: both tasks are judged anew, and obstacles that no longer stand in the way of an old throw
       are marked as cleared. */
    survey() {
      this.surveyed = this.revision; this.scenario = { 0: this.describe(0), 1: this.describe(1) };
      this.history.forEach((h, player) => {
        if (!h?.obstacle || h.stale || h.obstacle.cleared) return;
        const hit = this.simulate(h.angle, h.power, h.direction, h.type, player); h.obstacle.cleared = hit.building !== h.obstacle.building;
      });
    }
    // Means are recommended for the wind and the cranes of the coming throw.
    suggest() { for (const player of [0, 1]) this.scenario[player].tip = this.lastChance || this.shootout ? null : this.advise(player); }
    // After a throw that something stopped: is the nearest free elevation lower or higher?
    advice(player) {
      const h = this.history[player]; if (!h || h.stale || !h.portal && !h.obstacle || h.obstacle?.cleared) return;
      const free = angle => { const s = this.solve(player, angle), r = s && this.simulate(angle, Math.round(s.power / this.powerStep) * this.powerStep, Math.round(s.direction), 'normal', player); return r?.type === 'gorilla' && r.player !== player; };
      if (free(h.angle)) return;
      for (let d = 3; d <= 60; d += 3) for (const angle of [h.angle - d, h.angle + d]) if (angle >= 12 && angle <= 86 && free(angle)) { h.need = angle < h.angle ? 'lower' : 'higher'; h.needAngle = angle; return; }
    }
    // The task a side faces, judged by the elevations that are free right now.
    describe(player) {
      const free = angle => { const s = this.solve(player, angle), r = s && this.simulate(angle, s.power, s.direction, 'normal', player, true); return r?.type === 'gorilla' && r.player !== player; };
      const [own, target] = [player, 1 - player].map(p => { const { x, y, z } = this.gorillas[p]; return this.covered({ x, y: y + 24, z }); }), low = [30, 38, 45].filter(free).length, high = [60, 66, 72].filter(free).length;
      let id = 'open', near = false;
      if (own || target) id = low ? 'canopy' : 'gate';
      else if (high >= 2 && low < 2) id = 'tower';
      else if (high < 2 && low < 2) {
        id = 'shadow'; const s = this.solve(player, 60), hit = s && this.simulate(60, s.power, s.direction, 'normal', player, true), [g, o] = [this.gorillas[player], this.gorillas[1 - player]];
        near = Boolean(hit && Number.isFinite(hit.x)) && Math.hypot(hit.x - g.x, hit.z - g.z) < Math.hypot(hit.x - o.x, hit.z - o.z);
      }
      return this.task(id, near, own, target);
    }
    // near: a shadow falls on the thrower's own side; own/target: who stands under a slab.
    task(id, near, own = false, target = false) {
      const t = SCENARIOS[id], [name, hint] = own && target && t.both || (near || own && !target) && t.near || [t.name, t.hint];
      return { id, name, hint, own, target, tip: null };
    }
    /* Which means suits this task? Every task has its own candidate, and it is only recommended if trying it out on the
       present city really shows an advantage over the normal banana. */
    advise(player) {
      const { id } = this.scenario[player], loaded = type => this.ammo[player][type] > 0;
      if (id === 'tower') return loaded('heavy') && this.fells(player) ? { banana: 'heavy' } : null;
      if (id === 'open') return null;
      const usual = this.chances(player, 'normal');
      if (id !== 'shadow') return loaded('bouncer') && this.chances(player, 'bouncer') >= usual + EDGE ? { banana: 'bouncer' } : null;
      return this.jumpTargets(player).some(t => this.sketch(player, t).chances(player, 'normal') >= usual + EDGE) ? { jump: true } : null;
    }
    // Share of slightly misjudged throws that still hit, at the best of a few elevations.
    chances(player, type) {
      let best = 0;
      // Under a roof a bouncer is best thrown a little short: it skips on into the target.
      const short = type === 'bouncer' && this.scenario[player].target ? 14 : 0;
      for (const angle of ELEVATIONS) {
        const s = this.solve(player, angle, { type }); if (!s) continue;
        let hits = 0;
        for (const [along, across] of ERRORS) {
          const e = this.solve(player, angle, { type, along: along - short, across }); if (!e) continue;
          const r = this.simulate(angle, e.power, e.direction, type, player, true); if (r.type === 'gorilla' && r.player !== player) hits++;
        }
        best = Math.max(best, hits / ERRORS.length);
      }
      return best;
    }
    // Is the line through the obstacle open sooner if the first of several equal throws is a heavy banana?
    fells(player) {
      for (const angle of [45, 38, 52, 30]) {
        const s = this.solve(player, angle), first = s && this.simulate(angle, s.power, s.direction, 'normal', player);
        if (first?.type !== 'building' || [0, 1].some(p => this.homeOf(p) === first.building)) continue;
        // Number of throws until the obstacle has toppled or lets the next one pass.
        const needed = types => {
          const copy = this.sketch(); copy.turn = player;
          for (const [n, type] of types.entries()) {
            const e = copy.solve(player, angle, { type }), hit = e && copy.simulate(angle, e.power, e.direction, type, player); if (hit?.building !== first.building) return n;
            copy.collide(hit, { ...copy.launch(player, angle, e.power, e.direction, type), time: e.time * .7 }); if (copy.topples.some(t => t.building === first.building)) return n + 1;
          }
          return 9;
        };
        return needed(['heavy', 'normal', 'normal']) < needed(['normal', 'normal', 'normal']);
      }
      return false;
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
    /* Free line of sight between two points? blockers: every house and falling part on the way, from near to far, with the
       first point at which it is touched. Tanks and cranes are too thin to count. */
    sight(from, to) {
      const length = Math.hypot(to.x - from.x, to.y - from.y, to.z - from.z), steps = Math.max(1, Math.ceil(length / 2)), plan = groundPlan(this.buildings), blockers = [], falling = this.topples.filter(t => !t.landed && t.cells.length);
      const add = (key, id, x, y, z) => { if (!blockers.some(b => b[key] === id)) blockers.push({ [key]: id, x, y, z }); };
      for (let i = 0; i <= steps; i++) {
        const k = i / steps, x = from.x + (to.x - from.x) * k, y = from.y + (to.y - from.y) * k, z = from.z + (to.z - from.z) * k;
        if (y < plan.top && plan.over(x, y, z)) { const b = this.terrainAt(x, y, z); if (b) add('building', b - 1, x, y, z); }
        for (const t of falling) if (this.within(t, x, y, z)) add('topple', t.id, x, y, z);
      }
      return { clear: !blockers.length, blockers };
    }
    // Is this point inside a toppling part? It is turned back to where the cells stood.
    within(t, x, y, z) {
      const a = toppleAngle(t), u = (x - t.pivot.x) * t.dir.x + (z - t.pivot.z) * t.dir.z, v = y - t.pivot.y; if (Math.abs(u) > t.height + 80 || Math.abs(v) > t.height + 80) return false;
      let cells = partCache.get(t.cells); const { building: { x: bx, z: bz } } = { building: this.buildings[t.building] }, key = (px, py, pz) => Math.floor((px - bx) / CELL) + 64 * (Math.floor((pz - bz) / CELL) + 64 * Math.floor(py / CELL));
      if (!cells) partCache.set(t.cells, cells = new Set(t.cells.map(c => key(c.x, c.y, c.z))));
      const u0 = u * Math.cos(a) - v * Math.sin(a), v0 = u * Math.sin(a) + v * Math.cos(a), px = x + t.dir.x * (u0 - u), pz = z + t.dir.z * (u0 - u), b = this.buildings[t.building];
      return px >= bx && pz >= bz && px < bx + b.width && pz < bz + b.depth && cells.has(key(px, t.pivot.y + v0, pz));
    }
    gorillaAt(x, y, z, thrower, heading, arms = ARMS) {
      for (let player = 0; player < 2; player++) {
        const g = this.gorillas[player];
        if (!g.alive || y < g.y || y > g.y + 29 || Math.abs(x - g.x) > 18 || Math.abs(z - g.z) > 18) continue;
        // Rotate the collision query into the actor's own coordinates, matching its visible pose.
        const h = player === thrower ? heading : thrower === undefined ? g.heading ?? this.opponentHeading(player) : this.opponentHeading(player), dx = x - g.x, dz = z - g.z;
        const side = Math.abs(Math.sin(h) * dx - Math.cos(h) * dz), forward = Math.abs(Math.cos(h) * dx + Math.sin(h) * dz);
        if ((side <= Math.min(BODY, arms) && forward <= 7) || (side <= arms && forward <= 6 && y >= g.y + 3 && y <= g.y + 20)) return { type: 'gorilla', player, x, y, z };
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
      const wet = openWater(this, x, z) || this.layout === 'canal' && this.plots.some(p => p.kind === 'water' && x >= p.x && x <= p.x + LOT && z >= p.z && z <= p.z + LOT);
      if (!wet) return { type: 'ground', x, y, z };
      return y <= -2 ? { type: 'water', x, y, z } : null;
    }
    /* What was hit, in one word: { hit } for houses and objects, { ground } for streets, lawns, squares, the beach, water,
       and rubble, that is a destroyed ground floor or the place where a tower came down. */
    place({ type, x, y, z, building, propType }) {
      if (type === 'gorilla') return { hit: 'gorilla' };
      if (type === 'prop') return { hit: { crane: 'crane', airship: 'airship', gastank: 'tank', watertank: 'tank' }[propType] || 'roofprop' };
      if (type === 'building') { const portal = this.buildings[building]?.portal; return { hit: portal && y > portal.y ? 'canopy' : 'house' }; }
      if (type === 'water') return { ground: 'water' };
      const within = (o, w, d) => x >= o.x && x <= o.x + w && z >= o.z && z <= o.z + d, { left, right, back, front, shore } = cityBounds(this);
      if (this.buildings.some(b => { const i = Math.floor((x - b.x) / CELL) + b.nx * Math.floor((z - b.z) / CELL); return within(b, b.width - .01, b.depth - .01) && b.removed.has(i) && !b.removed0.includes(i); })) return { ground: 'rubble' };
      if (this.topples.some(t => { const u = (x - t.pivot.x) * t.dir.x + (z - t.pivot.z) * t.dir.z, v = Math.abs((x - t.pivot.x) * t.dir.z + (z - t.pivot.z) * t.dir.x); return t.landed && t.angle > 1.5 && u >= 0 && u <= t.height && v <= t.width / 2; })) return { ground: 'rubble' };
      const { avenue, circus, superblocks } = this.plan || {}, core = circus && Math.hypot(x - circus.x, z - circus.z);
      if (circus && core < circus.r) return { ground: core < circus.r * .5 ? 'plaza' : 'street' };
      if (avenue && z >= avenue.from.z && z <= avenue.to.z && aside(avenue, x, z) < avenue.width / 2) return { ground: 'street' };
      if (superblocks?.some(b => within(b, b.width, b.depth))) return { ground: 'plaza' };
      const kind = this.plots.find(p => within(p, LOT, LOT))?.kind, green = kind === 'park' || !kind && (this.park && within(this.park, this.park.width, this.park.depth) || x < left || x > right || z < back || z > front && z < shore);
      return { ground: green ? 'grass' : kind === 'plaza' || kind === 'yard' ? 'plaza' : z >= shore + 44 + (FAR_BANK[this.landscape] ?? Infinity) / 2 ? 'grass' : z >= shore ? 'beach' : 'street' };
    }
    collisionAt(x, y, z) { return this.gorillaAt(x, y, z) || this.propAt(x, y, z) || this.surfaceAt(x, y, z); }
    /* Moves one banana by exactly one tick. Returns null, {type:'out'} or the hit. Real throws and
       every prediction use this same function. simulated: {heading, swept} replaces the live pose; swept is
       the generator's quick look (coarser ticks, cranes in every position, no airship). */
    advance(s, simulated) {
      const n = simulated?.swept ? sweepTicks(this.options.gravity) : 1, end = pointAt(s, (s.ticks + n) * STEP, this.wind, this.options.gravity, this.windZ), low = Math.min(s.y, end.y);
      const plan = groundPlan(this.buildings), leafy = this.district?.id === 'jungle' && !s.bounced && low <= CANOPY && end.y < s.y;
      let props = NONE, actors = false;
      // Nothing solid reaches higher than the airship.
      if (low < CEILING) for (const g of this.gorillas) if (Math.abs(end.x - g.x) < 32 && Math.abs(end.z - g.z) < 32) actors = true;
      if (low < CEILING) for (const p of this.props) {
        const reach = (p.type === 'crane' ? p.jib : p.r) + 20;
        if (Math.abs(end.x - p.x) < reach && Math.abs(end.z - p.z) < reach && p.alive && nearProp(p, s, end) && !(simulated?.swept && p.type === 'airship')) props = props.concat(p);
      }
      if (low <= plan.top || actors || props.length || leafy) {
        const from = { x: s.x, y: s.y, z: s.z }, steps = Math.max(1, Math.ceil(Math.hypot(end.x - s.x, end.y - s.y, end.z - s.z)));
        const at = i => ({ x: from.x + (end.x - from.x) * i / steps, y: from.y + (end.y - from.y) * i / steps, z: from.z + (end.z - from.z) * i / steps });
        for (let i = 1; i <= steps; i++) {
          const x = from.x + (end.x - from.x) * i / steps, y = from.y + (end.y - from.y) * i / steps, z = from.z + (end.z - from.z) * i / steps;
          const hit = (actors ? this.gorillaAt(x, y, z, simulated ? s.player : undefined, simulated?.heading, s.arms) : null) || (props.length ? this.propAt(x, y, z, props, simulated?.swept) : null) || (y <= 0 || plan.over(x, y, z) ? this.surfaceAt(x, y, z) : null);
          if (!hit && leafy && y <= CANOPY && this.wooded(x, z)) { this.rebound(s, at(i), (s.ticks + n * i / steps) * STEP); return null; }
          if (!hit) continue;
          if (s.type === 'bouncer' && !s.bounced && (hit.type === 'building' || hit.type === 'ground')) { this.bounce(s, at(i - 1), hit, (s.ticks + n * (i - 1) / steps) * STEP); return null; }
          s.x = x; s.y = y; s.z = z; s.time = (s.ticks + n * i / steps) * STEP; return hit;
        }
      }
      s.x = end.x; s.y = end.y; s.z = end.z; s.ticks += n; s.time = s.ticks * STEP;
      const sun = s.sun;
      if (sun && !s.charged && sun.y > 0 && Math.hypot(s.x - sun.x, s.y - sun.y, s.z - sun.z) < sun.radius) s.charged = true;
      return Math.abs(s.x) > LIMIT || Math.abs(s.z) > LIMIT || s.before + s.time > 160 ? { type: 'out' } : null;
    }
    /* A bouncer springs off the first roof, wall or street exactly once: a new trajectory starts at the last free point.
       Below a roof slab it then also catches whoever it passes closely: that is where it belongs. */
    bounce(s, at, hit, time) {
      let axis = 'y';
      if (hit.type === 'building') axis = ['y', 'x', 'z'].find(k => this.terrainAt(...['x', 'y', 'z'].map(j => j === k ? hit[j] : at[j]))) || 'y';
      const w = gained(s, time, this.wind, this.options.gravity, this.windZ), v = { x: s.vx + w.x, y: s.vy - this.options.gravity * time, z: s.vz + w.z };
      const spring = SLACK.includes(this.weather) ? WET : 1; let low = false;
      if (axis === 'y' && v.y < 0) {
        // Roofs and streets throw it almost straight up, so a short throw does not simply hop on into the target.
        // Only below a ceiling does it skip along between floor and slab, low enough to meet whoever stands there.
        low = hit.type === 'building' && this.covered(at); const skip = low ? SKIP : .05; v.y = Math.min(-v.y * RESTITUTION * spring, low ? Math.sqrt(2 * this.options.gravity * HOP / SCALE) : Infinity); v.x *= skip; v.z *= skip;
      } else for (const k of ['x', 'y', 'z']) v[k] *= k === axis ? -WALL * spring : k === 'y' ? GRAZE : .8;
      Object.assign(s, { ...at, startX: at.x, startY: at.y, startZ: at.z, vx: v.x, vy: v.y, vz: v.z, before: s.before + time, time: 0, ticks: 0, arms: low ? 18 : s.arms, bounced: { x: round1(at.x), y: round1(at.y), z: round1(at.z), surface: hit.type, building: hit.building ?? null, ...this.place(hit) } });
    }
    // Treetops of the jungle city: every park there is a piece of forest.
    wooded(x, z) { return this.plots.some(p => p.kind === 'park' && x >= p.x && x <= p.x + LOT && z >= p.z && z <= p.z + LOT) && !this.treeless(x, z); }
    // Avenue and round place are cut through the parks; no tree of the forest stands closer than six units to them.
    treeless(x, z) {
      const { avenue: a, circus: c } = this.plan || {}; if (c && Math.hypot(x - c.x, z - c.z) < c.r + 1) return true; if (!a || aside(a, x, z) >= (a.width - 11) / 2 + 6) return false;
      const length = Math.hypot(a.to.x - a.from.x, a.to.z - a.from.z), along = ((x - a.from.x) * (a.to.x - a.from.x) + (z - a.from.z) * (a.to.z - a.from.z)) / length; return along > -a.width && along < length + a.width;
    }
    // The leaves give way and throw the banana on in its old direction, slower and lower than it came.
    rebound(s, at, time) {
      const k = this.options.gravity, w = gained(s, time, this.wind, k, this.windZ), vy = Math.min((k * time - s.vy) * LEAF[0], Math.sqrt(2 * k * 60 / SCALE));
      Object.assign(s, { ...at, startX: at.x, startY: at.y, startZ: at.z, vx: (s.vx + w.x) * LEAF[1], vy, vz: (s.vz + w.z) * LEAF[1], before: s.before + time, time: 0, ticks: 0, bounced: { x: round1(at.x), y: round1(at.y), z: round1(at.z), surface: 'leaves', building: null, ground: 'grass' } });
    }
    covered({ x, y, z }) { for (let h = y + CELL; h < y + 120; h += CELL) if (this.terrainAt(x, h, z)) return true; return false; }
    // Where would this throw end right now? Nothing in the game changes.
    simulate(angle, power, direction = 0, type = 'normal', player = this.turn, swept = false) {
      if (power < 2) return { type: 'gorilla', player };
      const s = this.launch(player, angle, power, direction, type), pose = { heading: this.throwHeading(player, angle, direction), swept };
      if (swept) {
        // Nothing can be hit above the highest roof or crane: continue where the banana comes back down.
        const g = this.options.gravity, root = s.vy * s.vy + 2 * g * (s.startY - Math.max(groundPlan(this.buildings).top, 224)) / SCALE;
        if (root > 0 && s.vy > 0 && !this.obstructed(player, { angle, power, direction, time: (s.vy - Math.sqrt(root)) / g })) s.ticks = Math.max(0, Math.floor((s.vy + Math.sqrt(root)) / g / STEP) - 1);
        if (s.ticks) Object.assign(s, pointAt(s, s.ticks * STEP, this.wind, g, this.windZ));
      }
      for (;;) {
        const hit = this.advance(s, pose); if (hit) return hit;
        if (type === 'split' && s.vy <= this.options.gravity * s.time) break;
      }
      // From the top on three small pieces fly: whoever is hit first counts, otherwise where the middle one ends.
      let middle = null, flying = this.pieces(s);
      while (flying.length) {
        const left = []; for (const piece of flying) { const hit = this.advance(piece, pose); if (hit?.type === 'gorilla') return hit; if (!hit) left.push(piece); else if (!piece.fragment) middle = hit; }
        flying = left;
      }
      return middle;
    }
    // Cheap preliminary test for the generator: does a building obviously stand in the way?
    obstructed(player, { angle, power, direction, time }) {
      const s = this.launch(player, angle, power, direction, 'normal'), top = groundPlan(this.buildings).top, steps = Math.ceil(time * power * SCALE / 6);
      for (let i = 1; i < steps; i++) { const p = pointAt(s, time * i / steps, this.wind, this.options.gravity, this.windZ); if (p.y < top && this.terrainAt(p.x, p.y, p.z)) return true; }
      return false;
    }

    /* ---------- Prediction ---------- */
    /* Exact power and direction for an elevation, ignoring the city. along/across shift the target in metres;
       to replaces the opponent by any other point. */
    solve(player, angle, { along = 0, across = 0, type = 'normal', to = null } = {}) {
      const g = this.gorillas[player], o = this.gorillas[1 - player], heading = this.opponentHeading(player), gravity = this.options.gravity, k = BANANA[type].wind, aim = to || { x: o.x, y: o.y + 14, z: o.z };
      const dx = (aim.x - g.x + Math.cos(heading) * along - Math.sin(heading) * across) / SCALE, dz = (aim.z - g.z + Math.sin(heading) * along + Math.cos(heading) * across) / SCALE, dy = (aim.y - g.y - LAUNCH) / SCALE;
      const flight = { canyon: this.district.id === 'downtown', aloft: this.aloft, windScale: k, startY: g.y + LAUNCH, vy: 0 };
      const at = t => { const y = flight.vy = dy / t + gravity / 2 * t, w = blown(flight, t, this.wind, gravity, this.windZ), x = (dx - w.x) / t, z = (dz - w.z) / t, flat = Math.hypot(x, z); return { x, z, y, flat, angle: Math.atan2(y, flat) / RAD }; };
      const unit = Math.sqrt(2 * Math.hypot(dx, dz) / gravity) / 16;
      let lo = 0, hi = 0;
      for (let i = 1; i <= 160; i++) { if (at(i * unit).angle >= angle) { hi = i * unit; break; } lo = i * unit; }
      if (!hi || !lo) return null;
      for (let i = 0; i < 30; i++) { const mid = (lo + hi) / 2; if (at(mid).angle >= angle) hi = mid; else lo = mid; }
      const v = at(hi), power = Math.hypot(v.flat, v.y) / BANANA[type].speed;
      return power > 360 ? null : { angle, power, direction: wrapDegrees((Math.atan2(v.z, v.x) - heading) / RAD), time: hi };
    }
    /* Where would the last throw of this player come down in the present wind, with the given sort? Free flight,
       houses ignored; measured like history. Null without a throw or after a jump. */
    correction(player = this.turn, type) {
      const h = this.history[player]; if (!h || h.stale || !this.gorillas[1 - player]) return null;
      const sort = BANANAS.includes(type) ? type : h.type, o = this.gorillas[1 - player], s = this.launch(player, h.angle, h.power, h.direction, sort), { gravity } = this.options, heading = this.opponentHeading(player);
      const { time, top, level } = this.descent(s, o.y + 14), p = pointAt(s, time, this.wind, gravity, this.windZ);
      const dx = p.x - o.x, dz = p.z - o.z, along = Math.cos(heading) * dx + Math.sin(heading) * dz;
      // A throw that never gets up to the target is short, wherever it reaches the street.
      return { along: round1(level ? along : Math.min(along, top - o.y - 14)), across: round1(Math.cos(heading) * dz - Math.sin(heading) * dx), type: sort };
    }
    // When a free flight comes down through an altitude, or to the street if it never gets up there.
    descent(s, altitude) {
      const { gravity } = this.options, top = s.startY + (s.vy > 0 ? s.vy * s.vy / (2 * gravity) * SCALE : 0), level = top > altitude ? altitude : 0;
      return { time: (s.vy + Math.sqrt(Math.max(0, s.vy * s.vy + 2 * gravity * (s.startY - level) / SCALE))) / gravity, top, level };
    }
    // How far the wind carries this throw at the target's height, compared with calm air: metres along and across the line of throw.
    windDrift(player, angle, power, type = 'normal', high = true) {
      const s = Object.assign(this.launch(player, angle, power, 0, BANANAS.includes(type) ? type : 'normal'), !high && { aloft: null }), { gravity } = this.options, heading = this.opponentHeading(player);
      const w = blown(s, this.descent(s, this.gorillas[1 - player].y + 14).time, this.wind, gravity, this.windZ), dx = SCALE * w.x, dz = SCALE * w.z;
      return { along: round1(Math.cos(heading) * dx + Math.sin(heading) * dz), across: round1(Math.cos(heading) * dz - Math.sin(heading) * dx) };
    }
    /* By how many metres the last throw of this player would now land elsewhere, only because the wind has changed since
       then. Null without a throw or after a jump. */
    windShift(player = this.turn, type) {
      const h = this.history[player]; if (!h || h.stale) return null;
      const s = this.launch(player, h.angle, h.power, h.direction, BANANAS.includes(type) ? type : h.type), { gravity } = this.options, heading = this.opponentHeading(player);
      const { time } = this.descent(s, this.gorillas[1 - player].y + 14), now = blown(s, time, this.wind, gravity, this.windZ), then = blown({ ...s, aloft: h.wind.aloft }, time, h.wind.x, gravity, h.wind.z), dx = SCALE * (now.x - then.x), dz = SCALE * (now.z - then.z);
      return { along: round1(Math.cos(heading) * dx + Math.sin(heading) * dz), across: round1(Math.cos(heading) * dz - Math.sin(heading) * dx) };
    }
    /* For drawing only: apex and first contact of a throw, the way a bouncer springs off, and where the pieces of a
       split banana come down (spread: metres between the outer two). path: the first third of the flight. */
    preview(player, angle, power, direction = 0, type = 'normal') {
      if (![angle, power, direction].every(Number.isFinite) || power < 2 || !BANANAS.includes(type)) return null;
      const s = this.launch(player, angle, power, direction, type), pose = { heading: this.throwHeading(player, angle, direction) }, spot = o => ({ x: round1(o.x), y: round1(o.y), z: round1(o.z) }), path = [spot(s)];
      const mark = hit => ({ ...spot(hit.type === 'out' ? s : hit), kind: hit.type === 'gorilla' || hit.type === 'out' ? hit.type : Object.values(this.place(hit))[0] }), land = o => { for (;;) { const hit = this.advance(o, pose); if (hit) return hit; } };
      const thin = list => { const step = Math.max(1, Math.ceil(list.length / 15)); return list.filter((_, i) => i % step === 0 || i === list.length - 1); };
      let apex = spot(s), hit = null;
      while (!hit && !s.bounced) {
        hit = this.advance(s, pose); if (s.y > apex.y) apex = spot(s); if (!hit && !s.bounced && s.ticks % 6 === 0) path.push(spot(s));
        if (type === 'split' && !hit && s.vy <= this.options.gravity * s.time) {
          const ends = this.pieces(s).map(o => mark(land(o))), [first, a, b] = ends; return { apex, first, path: thin(path.slice(0, Math.ceil(path.length * .6))), fan: ends, spread: round1(Math.hypot(a.x - b.x, a.z - b.z)) };
        }
      }
      const seen = thin(path.slice(0, Math.max(2, Math.ceil(path.length * .35))));
      if (!s.bounced) return { apex, first: mark(hit), path: seen };
      const { vx, vy, vz } = s, { surface, building, ground, hit: struck, ...at } = s.bounced;
      return { apex, first: { ...at, kind: ground || struck }, path: seen, bounce: { ...at, angle: round1(Math.atan2(vy, Math.hypot(vx, vz)) / RAD), heading: Math.atan2(vz, vx), to: mark(land(s)) } };
    }
    /* Whole numbers to begin with: an elevation that suits the task and leaves the own roof, reckoned without wind, and
       deliberately 25 to 90 metres off. Never a hit, nor a house that falls on somebody. */
    opening(player = this.turn) {
      const key = [player, this.round, this.revision, this.wind, this.windZ, ...this.gorillas.flatMap(g => [g.x, g.y, g.z])].join(), kept = openingCache.get(this); if (kept?.key === key) return { ...kept.values };
      const calm = Object.assign(Object.create(Game3D.prototype), this, { wind: 0, windZ: 0 }), home = this.homeOf(player), seed = this.plots[0]?.seed || 0;
      const angles = [...new Set([...{ tower: [66, 70, 74, 62], shadow: [76, 73, 79, 70], canopy: [40, 44, 36, 32], gate: [53, 50, 56], open: [48, 52, 44] }[this.scenario?.[player]?.id] || [], 50, 60, 40, 70, 30, 76, 24])], off = miss => miss >= 25 && miss <= 90;
      // Free flight says at once which of the errors the wind would carry out of range or into the target.
      const drop = (game, angle, power, direction) => { const o = game.gorillas[1 - player], s = game.launch(player, angle, power, direction, 'normal'), p = pointAt(s, game.descent(s, o.y + 14).time, game.wind, game.options.gravity, game.windZ); return Math.hypot(p.x - o.x, p.z - o.z); };
      let spare = null, values = null;
      for (const angle of angles) for (let i = 0; i < MISSES.length && !values; i++) {
        const [along, across] = MISSES[(i + seed + player) % MISSES.length], s = calm.solve(player, angle, { along, across }); if (!s) continue;
        const power = Math.round(s.power), direction = Math.round(s.direction), far = drop(this, angle, power, direction); if (!off(far) && spare?.far <= far) continue;
        const a = calm.landing(player, angle, power, direction), b = this.landing(player, angle, power, direction);
        if (a.hit.type === 'gorilla' || b.hit.type === 'gorilla' || b.hit.building === home && home !== null && !b.passed) continue;
        const good = off(b.miss) && off(a.miss); if (!good && spare?.far <= b.miss) continue;
        const end = this.rehearse(player, angle, power, direction); if (end.winner !== null || end.lastChance) continue;
        if (good) values = { angle, power, direction }; else spare = { far: b.miss, values: { angle, power, direction } };
      }
      values ||= spare?.values || { angle: 45, power: 40, direction: 30 }; openingCache.set(this, { key, values }); return { ...values };
    }
    // Where a throw ends and by how much it misses, measured like history. passed: it came down past the target's height.
    landing(player, angle, power, direction, type = 'normal') {
      const o = this.gorillas[1 - player], s = this.launch(player, angle, power, direction, type), pose = { heading: this.throwHeading(player, angle, direction) }; let hit = null, cross = null;
      while (!hit) { const height = s.y; hit = this.advance(s, pose); if (!cross && height > o.y + 14 && s.y <= o.y + 14) cross = { x: s.x, z: s.z }; }
      const at = s.bounced || cross || s; return { hit, passed: Boolean(cross), miss: hit.type === 'gorilla' && hit.player !== player ? 0 : Math.hypot(at.x - o.x, at.z - o.z) };
    }
    // Thin gravity makes one power step wider than a gorilla: the finer half steps decide there.
    get powerStep() { return this.options.gravity < 5 ? .5 : 1; }
    /* Hit window at one elevation: 2 = at least two powers by two directions, 1 = a hit, 0 = none. */
    windowAt(player, angle, wanted = 2) {
      const s = this.solve(player, angle); if (!s || this.obstructed(player, s)) return 0;
      const step = this.powerStep, power = Math.round(s.power / step) * step, turn = Math.round(s.direction), seen = new Map();
      const hits = (p, d) => { const k = p * 10 + d; if (!seen.has(k)) { const r = this.simulate(angle, power + p * step, wrapDegrees(turn + d), 'normal', player, true); seen.set(k, r.type === 'gorilla' && r.player !== player); } return seen.get(k); };
      if (hits(0, 0)) {
        if (wanted < 2) return 1;
        for (const p of [1, -1]) if (hits(p, 0)) for (const d of [1, -1]) if (hits(0, d) && hits(p, d)) return 2;
        return 1;
      }
      // The rounded optimum may just miss while a neighbour still has a full window.
      for (const p of [1, -1]) for (const d of [0, 1, -1]) if (hits(p, d)) {
        if (wanted < 2) return 1;
        for (const q of [p * 2, 0]) if (hits(q, d)) for (const e of [d + 1, d - 1]) if (hits(p, e) && hits(q, e)) return 2;
        return 1;
      }
      return 0;
    }
    hitWindow(player, wanted = 2) {
      let best = 0;
      for (const angle of [60, 50, 67, 45, 55, 72, 40, 64, 76, 35, 70, 80, 30, 74, 83, 25, 78, 20, 85, 15]) { best = Math.max(best, this.windowAt(player, angle, wanted)); if (best >= wanted) break; }
      return best;
    }
    // A range of at least ten degrees in which every elevation (steps of 2.5 to 5) has a hit window, or null.
    openBand(player, wanted = 2) {
      const cache = new Map(), good = angle => { if (!cache.has(angle)) cache.set(angle, this.windowAt(player, angle, wanted) >= wanted); return cache.get(angle); };
      const order = { tower: [65, 70, 62.5, 60, 72.5, 75, 55, 77.5], shadow: [77.5, 75, 80, 72.5, 70, 65], canopy: [40, 35, 45, 30, 50, 25, 55], gate: [55, 52.5, 57.5, 50, 60, 47.5], open: [50, 60, 40] }[this.theme] || [50];
      for (const middle of [...order, 50, 40, 60, 70, 30, 77.5]) if (good(middle) && good(middle - 5) && good(middle + 5)) return { from: middle - 5, to: middle + 5 };
      return null;
    }
    // The widest range of elevations between 15 and 85 degrees from which the target is really reached: [from, to], or null.
    openRange(player) {
      let best = null, from = null, last = null;
      for (let angle = 15; angle <= 85; angle += 2.5) {
        const s = this.solve(player, angle), r = s && this.simulate(angle, s.power, s.direction, 'normal', player, true);
        if (r?.type === 'gorilla' && r.player !== player) { from ??= angle; last = angle; if (!best || last - from > best[1] - best[0]) best = [from, last]; } else from = null;
      }
      return best;
    }
    /* ---------- Falling houses, foreseen ---------- */
    // Who would be caught by this fall: whoever stands on the part, and everyone it sweeps over.
    endangered(t) {
      return [0, 1].filter(player => {
        const g = this.gorillas[player]; if (!g.alive) return false; if (t.rider === player) return true;
        for (let a = 3 * RAD; a < t.angle; a += 3 * RAD) if (this.buries(t, g, a, false)) return true;
        return this.buries(t, g, t.angle, true);
      });
    }
    // The fall of a house at its weakest storey, as it stands now. Null if the rest would merely crumble.
    outlook(building) {
      const b = this.buildings[building], { level, x, z } = b.weak || {}; if (!b.weak) return null;
      const floor = b.nx * b.nz, cells = []; let top = 0;
      for (let i = level * floor; i < floor * b.ny; i++) if (!b.removed.has(i)) { top = Math.floor(i / floor) + 1; cells.push({ x: b.x + (i % b.nx + .5) * CELL, y: (top - .5) * CELL, z: b.z + (Math.floor(i / b.nx) % b.nz + .5) * CELL }); }
      const height = (top - level) * CELL; if (height < 24 || cells.length < 24 || !cells.some(c => c.y < (level + 1) * CELL)) return null;
      const t = this.tilt(building, level, cells, height, { x, z });
      return { building, dir: { x, z }, level, height, dangerTo: this.endangered(t) };
    }
    // All clearly damaged houses with the side they are likely to fall to; computed once per state of the city.
    leaning() {
      const key = [this.round, this.revision, ...this.gorillas.flatMap(g => [g.x, g.y, g.z, g.alive])].join(); let kept = leanCache.get(this);
      if (kept?.key !== key) {
        const list = []; this.buildings.forEach((b, building) => { const o = b.weak && b.strength < SHAKY && this.outlook(building); if (o) list.push({ ...o, strain: round1((1 - b.strength) * 10) / 10 }); });
        leanCache.set(this, kept = { key, list });
      }
      return kept.list.map(o => ({ ...o }));
    }
    // A copy of the round that can be damaged without any trace in the original; the flight is not part of it.
    sketch(player, spot) {
      const copy = Object.assign(Object.create(Game3D.prototype), this, {
        random: () => .5, aim: null, shot: null, shots: [], landed: [], impacts: [], impact: null, topples: [], collapses: [], craters: [], events: [], history: [null, null], lastChance: null, shootout: null, moves: null, chronicle: null, homing: [], winner: null, draw: false, scores: [0, 0],
        buildings: this.buildings.map(b => ({ ...b, removed: new Set(b.removed), wear: b.wear && [...b.wear], lean: { ...b.lean } })),
        props: this.props.map(p => ({ ...p })), gorillas: this.gorillas.map(g => ({ ...g })), ammo: this.ammo.map(a => ({ ...a })), stats: this.stats.map(s => ({ ...s })), ...Object.fromEntries(['turns', 'throws', 'practice', 'lastShots'].map(k => [k, [...this[k]]]))
      });
      planCache.set(copy.buildings, groundPlan(this.buildings)); if (spot) Object.assign(copy.gorillas[player], { x: spot.x, y: spot.y, z: spot.z });
      return copy;
    }
    /* Which damaged house would this throw hit, and where would it fall? falls: it comes down at once, otherwise it is
       left on the brink. Works on a copy: neither the round nor its random numbers change. */
    fallForecast(player, angle, power, direction = 0, type = 'normal') {
      if (![angle, power, direction].every(Number.isFinite) || power < 2 || !BANANAS.includes(type)) return null;
      const seen = (t, copy) => ({ building: t.building, dir: { ...t.dir }, level: Math.round(t.pivot.y / CELL), height: t.height, falls: true, dangerTo: copy.endangered(t) });
      if (type === 'split') {
        // Three pieces, one after the other, each in the city its forerunner has left behind.
        const copy = this.sketch(); copy.turn = player; copy.phase = 'aiming'; copy.ammo[player].split = 1; Object.defineProperty(copy, 'aloft', { value: this.aloft }); copy.turns = [9, 9]; if (!copy.fire(angle, power, direction, type)) return null;
        let found = null, count = 0; const look = () => { for (; count < copy.topples.length; count++) { const o = seen(copy.topples[count], copy); if (!found || !found.dangerTo.length && o.dangerTo.length) found = o; } };
        for (let i = 0; i < 24000 && copy.phase === 'flying'; i++) { copy.tick(); look(); }
        if (found) return found;
        for (const hit of copy.impacts) { const o = hit.type === 'building' && copy.buildings[hit.building].strength < SHAKY && copy.outlook(hit.building); if (o) return { building: o.building, dir: o.dir, level: o.level, height: o.height, falls: false, dangerTo: o.dangerTo }; }
        return null;
      }
      const s = this.launch(player, angle, power, direction, type), pose = { heading: this.throwHeading(player, angle, direction) }; let hit = null; while (!hit) hit = this.advance(s, pose);
      if (hit.type !== 'building' && hit.type !== 'prop' && hit.type !== 'ground') return null;
      const copy = this.sketch(); copy.turn = player; copy.collide(hit, s);
      const t = copy.topples[0];
      if (t) return seen(t, copy);
      const o = hit.type === 'building' && copy.buildings[hit.building].strength < SHAKY && copy.outlook(hit.building);
      return o ? { building: o.building, dir: o.dir, level: o.level, height: o.height, falls: false, dangerTo: o.dangerTo } : null;
    }
    gauss() { return Math.sqrt(-2 * Math.log(1 - this.random() * .999999)) * Math.cos(2 * Math.PI * this.random()); }
    /* Plays a throw on a copy of the round and returns that copy after everything has settled. */
    rehearse(player, angle, power, direction, type = 'normal') {
      const copy = this.sketch(); copy.turn = player; copy.phase = 'aiming';
      if (copy.fire(angle, power, direction, type)) for (let i = 0; i < 600 && ['flying', 'impact', 'erupting'].includes(copy.phase) && !copy.decided; i++) copy.update(.25);
      return copy;
    }
    /* A cracked house, or the cracked pillars of a portal, that would come down on the opponent: where to hit it. */
    demolition(player) {
      const o = this.gorillas[1 - player], home = this.homeOf(1 - player), step = this.powerStep; let rehearsals = 0;
      for (const [index, b] of this.buildings.entries()) {
        if (!b.weak || b.strength > .62 || index === home && !b.portal) continue;
        const { x, z, level } = b.weak, cx = b.x + b.width / 2, cz = b.z + b.depth / 2, spots = [];
        if (index === home) { const a = this.opponentHeading(1 - player), side = Math.sign(Math.cos(a)); for (const dz of [-1, 1]) spots.push({ x: cx + side * b.width / 2, y: b.height - 18, z: cz + dz * (b.depth / 2 - 4) }); }
        else {
          const ahead = (o.x - cx) * x + (o.z - cz) * z - (x ? b.width : b.depth) / 2, side = Math.abs((o.x - cx) * z - (o.z - cz) * x);
          if (ahead < 0 || side > (x ? b.depth : b.width) / 2 || Math.hypot(ahead, o.y - level * CELL) > (b.ny - level) * CELL) continue;
          for (const dy of [4, 14, 26]) spots.push({ x: cx + x * b.width / 2, y: level * CELL + dy, z: cz + z * b.depth / 2 });
        }
        for (const to of spots) for (const angle of [50, 60, 40, 68, 30, 75]) {
          const s = this.solve(player, angle, { to }); if (!s) continue;
          const power = Math.round(s.power / step) * step, direction = Math.round(s.direction), hit = this.simulate(angle, power, direction, 'normal', player);
          if (hit?.type !== 'building' || hit.building !== index || Math.abs(hit.y - to.y) > 20) continue;
          if (++rehearsals > 3) return null;
          const end = this.rehearse(player, angle, power, direction); if (end.winner === player || end.lastChance?.player === 1 - player) return { angle, to, building: index };
        }
      }
      return null;
    }
    /* Should the computer rather leave its roof? Yes if the opponent has nearly found the range while its own
       last throw was no better, or if the house is about to come down. Returns a building or null. */
    escape(player) {
      const skill = CPU[this.options.cpu] || CPU.medium, own = this.history[player], other = this.history[1 - player], home = this.buildings[this.homeOf(player)];
      const ranged = other && !other.stale && !other.blocked && other.miss > 0 && other.miss < 24 && !(own && !own.stale && own.miss < other.miss);
      // The strong computer also looks at the cracked house behind itself, once both have thrown: neither side may leave earlier.
      if (!(this.jumps[player] > 0) || this.random() > skill.dodge) return null;
      if (!ranged && !(home && home.strength < .45) && !(skill === CPU.hard && this.throws[player] === 1 && this.throws[1 - player] > 0 && this.demolition(1 - player))) return null;
      const targets = this.jumpTargets(player); if (!targets.length) return null;
      // Rather a roof without a cracked house in reach, and far from the old one.
      const safe = t => this.buildings.every(b => b.strength > .6 || Math.hypot(b.x + b.width / 2 - t.x, b.z + b.depth / 2 - t.z) > 120) ? 60 : 0;
      return targets.sort((a, b) => safe(b) + b.distance - safe(a) - a.distance)[0].building;
    }
    /* The computer sees the same city as the player. It knows a clear throw, but misjudges the target by a
       random error that shrinks with every throw of the round and tends to correct the last miss. */
    cpuShot(player = this.turn) {
      const skill = CPU[this.options.cpu] || CPU.medium, last = this.history[player]?.stale ? null : this.history[player];
      // Whoever throws second has already watched one more banana in this wind. A dazed ape has learnt only half from its
      // last throw, and in a shootout the wind has turned: what was tried out before is worth no more than two or three throws.
      const duel = Boolean(this.shootout), dazed = !duel && this.lastChance?.player === player, seen = this.practice[player] + (this.throws[1 - player] > this.throws[player] ? WATCHED : 0);
      const tries = duel ? ANEW : dazed ? Math.max(0, this.practice[player] - .5) : seen, worn = duel ? 0 : Math.max(0, this.turns[player] - (dazed ? 5 : 4)), spread = Math.max(skill.floor, skill.spread * skill.learn ** tries) * PATIENCE ** worn;
      let type = 'normal';
      const loaded = ['heavy', 'split'].filter(t => this.ammo[player][t] > 0);
      if (!this.shootout && loaded.length && this.random() < skill.special) type = this.pick(loaded);
      const target = (skill === CPU.hard || skill === CPU.medium && this.random() < .7) ? this.demolition(player) : null, to = target?.to || null; if (target) type = 'normal';
      const clear = angle => {
        const s = this.solve(player, angle, { type }); if (!s) return false;
        const r = this.simulate(angle, Math.round(s.power), Math.round(s.direction), type, player);
        return r.type === 'gorilla' && r.player !== player;
      };
      const careless = this.random() < skill.careless && worn < 1, angles = [48, 55, 62, 68, 40, 34, 74, 28, 78, 82, 58, 44, 65, 71, 37, 85, 22], free = [];
      let angle = careless ? 45 : target?.angle;
      if (angle === undefined) {
        // The strong computer weighs several clear elevations and stays in the middle of the free range.
        for (const a of angles) if (clear(a)) { free.push(a); if (free.length >= (skill === CPU.hard ? 4 : 2)) break; }
        free.sort((a, b) => a - b);
        angle = free.length ? skill === CPU.hard ? free[free.length >> 1] : this.pick(free) : 62;
      }
      let along = this.gauss() * spread, across = this.gauss() * spread * .55;
      if (last && last.miss > 0 && !duel && this.random() < .75) {
        // Bracket: whoever was long throws shorter next time, never the same mistake twice.
        if (along * last.along > 0) along = -along * .6;
        if (across * last.across > 0) across = -across * .6;
      }
      const s = this.solve(player, angle, { along, across, type, to }) || this.solve(player, angle, { type }) || { power: 70, direction: 0 }, step = this.powerStep;
      return { angle, power: clamp(Math.round(s.power / step) * step, 5, 360), direction: clamp(Math.round(s.direction), -180, 180), type, jump: this.escape(player) };
    }

    /* ---------- Damage ---------- */
    // Removes cells only; returns the affected building indices. blast() adds statics and chain reactions.
    destroy(x, y, z, radius = 14) { return [...this.carve(x, y, z, radius).keys()]; }
    carve(x, y, z, radius) {
      const touched = new Map();
      // Only smoke and light still ask for craters; the holes themselves are in the houses.
      if (this.craters.length >= CRATERS) { this.craters.shift(); for (const c of this.chronicle || []) c.craters = Math.max(0, c.craters - 1); } this.craters.push({ x, y, z, radius }); this.revision++;
      this.buildings.forEach((b, index) => {
        const lo = [Math.max(0, Math.floor((x - radius - b.x) / CELL)), Math.max(0, Math.floor((y - radius) / CELL)), Math.max(0, Math.floor((z - radius - b.z) / CELL))];
        const hi = [Math.min(b.nx - 1, Math.floor((x + radius - b.x) / CELL)), Math.min(b.ny - 1, Math.floor((y + radius) / CELL)), Math.min(b.nz - 1, Math.floor((z + radius - b.z) / CELL))];
        const before = b.removed.size;
        for (let cy = lo[1]; cy <= hi[1]; cy++) for (let cz = lo[2]; cz <= hi[2]; cz++) for (let cx = lo[0]; cx <= hi[0]; cx++) {
          if (Math.hypot(b.x + (cx + .5) * CELL - x, (cy + .5) * CELL - y, b.z + (cz + .5) * CELL - z) <= radius + CELL * .35) b.removed.add(cellIndex(b, cx, cy, cz));
        }
        if (b.removed.size > before) { touched.set(index, b.removed.size - before); this.score(b, b.removed.size - before); }
      });
      return touched;
    }
    // Destroyed storeys count for whoever is throwing, also those that fall later in the same turn.
    score(b, cells) { const s = this.stats[this.turn]; s.floors = round1(s.floors + cells / (b.nx * b.nz)); }
    /* Rattles the storeys around a hit. x/z: the damaged side, toward which the house will lean. */
    weaken(b, y, radius, amount, x, z) {
      intact(b); if (this.district.id === 'oldtown') amount *= 1.3;
      for (let level = 0; level < b.ny; level++) b.wear[level] = Math.round(1e4 * (b.wear[level] + amount * clamp(1.25 - Math.abs((level + .5) * CELL - y) / (radius + 14), 0, 1))) / 1e4;
      b.lean.x += amount * x; b.lean.z += amount * z;
    }
    // Highest level at or below the gorilla that carries at least half of its feet.
    supportHeight(g) {
      for (let level = Math.floor((g.y + .01) / CELL); level > 0; level--) {
        const y = level * CELL - .5; let feet = 0;
        for (const [dx, dz] of FEET) if (this.terrainAt(g.x + dx, y, g.z + dz)) feet++;
        if (feet >= 2) return level * CELL;
      }
      return 0;
    }
    blast(x, y, z, radius, direct = null, shock = 1) { this.shake([{ x, y, z, radius, shock, delay: 0 }], new Map(), direct ? [direct] : []); }
    // Who has ground under the feet, or had it before a roof fell in. grounded: always true for the apes of a real round.
    standing() { return this.gorillas.map(g => g.alive && (g.fall || g.grounded || this.supportHeight(g) >= g.y - .5)); }
    // Last look before the turn goes on: nobody may be left in mid-air. True if somebody starts to fall.
    loosen() { this.gorillas.forEach((g, player) => { if (g.alive && g.grounded && !g.push && !g.fall) this.dropIfLoose(g, player); }); return this.moving; }
    /* Everything one event sets off: explosions, tanks, water, falling houses, gorillas losing their footing.
       touched: building index -> how many topplings led here. */
    shake(queue, touched, triggered = [], stood = this.standing()) {
      const touch = (index, chain = 0) => touched.set(index, Math.max(chain, touched.get(index) ?? 0));
      const trigger = (p, delay) => {
        if (!p.alive) return;
        p.alive = false; this.revision++;
        const at = [p.x, p.type === 'airship' ? p.y : p.y + p.h / 2, p.z], extra = { prop: p.id, delay, player: this.turn }, ammo = this.ammo[this.turn];
        if (p.type === 'crate') { ammo[p.prize] += p.count; Object.assign(extra, { banana: p.prize, count: p.count }); }
        if (p.type === 'airship') for (const t of SPECIALS) ammo[t]++;
        this.emit(p.type, ...at, extra);
        if (p.type === 'gastank') queue.push({ x: p.x, y: p.y + p.h / 2, z: p.z, radius: p.blast || 28, delay, gas: true });
        if (p.type === 'watertank' && this.buildings[p.building]) {
          // The released water breaks through the two or three storeys below the tank.
          const b = this.buildings[p.building], top = Math.round(p.y / CELL) - 1, before = b.removed.size;
          for (let cy = Math.max(0, top - 1 - p.id % 2); cy <= Math.min(top, b.ny - 1); cy++) for (let cz = 0; cz < b.nz; cz++) for (let cx = 0; cx < b.nx; cx++)
            if (Math.hypot(b.x + (cx + .5) * CELL - p.x, b.z + (cz + .5) * CELL - p.z) <= p.r + 7) b.removed.add(cellIndex(b, cx, cy, cz));
          this.score(b, b.removed.size - before); touch(p.building);
        }
      };
      for (const p of triggered) trigger(p, 0);
      while (queue.length || touched.size) {
        while (queue.length) {
          const e = queue.shift();
          for (const [index, cells] of this.carve(e.x, e.y, e.z, e.radius)) {
            const b = this.buildings[index], nx = clamp((e.x - b.x - b.width / 2) / (b.width / 2), -1, 1), nz = clamp((e.z - b.z - b.depth / 2) / (b.depth / 2), -1, 1);
            // A full hit removes about a hemisphere; grazing ones shake the house less.
            this.weaken(b, e.y, e.radius, (e.shock ?? 1) * Math.min(.75, .48 * (e.radius / 15) ** 1.1) * Math.min(1, cells / (.0016 * (e.radius + 3) ** 3)), nx, nz);
            touch(index);
          }
          this.emit('explosion', e.x, e.y, e.z, { radius: e.radius, delay: e.delay, gas: e.gas === true });
          for (const p of this.props) if (p.alive && propDistance(p, e.x, e.y, e.z) <= e.radius) trigger(p, e.delay + .15);
          if (e.gas) this.gorillas.forEach((g, player) => this.pressure(g, player, e)); else if (this.district.id === 'arctic') this.gorillas.forEach((g, player) => this.slip(g, player, e));
        }
        for (const [index, chain] of [...touched]) this.settle(index, chain);
        touched.clear();
        for (const p of this.props) if (p.alive && p.building !== undefined && !this.terrainAt(p.x, p.y - .5, p.z)) trigger(p, .3);
      }
      this.gorillas.forEach((g, player) => { if (g.alive && stood[player] && !g.push) this.dropIfLoose(g, player); });
    }
    dropIfLoose(g, player) {
      const to = this.supportHeight(g); if (to >= g.y - .5) return;
      if (g.fall) g.fall.to = Math.min(g.fall.to, to);
      else { g.fall = { from: g.y, to, age: 0, cause: this.impacts.length - 1 }; this.emit('fall', g.x, g.y, g.z, { player, from: g.y, to }); }
    }
    /* Burning gas is deadly in its core; up to 20 m beyond, the pressure shoves a gorilla away, over the edge if
       it stands close to one. A banana's own pressure wave does neither. */
    pressure(g, player, e) {
      const d = Math.hypot(g.x - e.x, g.y + 14 - e.y, g.z - e.z); if (!g.alive || g.fall || g.push || d > 32) return;
      if (d <= 12) { this.kill(player, 'gas'); return; }
      this.shove(g, player, e, 26 - (d - 12) * .8);
    }
    // On ice any blast close by sets a gorilla sliding, but it never kills by itself.
    slip(g, player, e) {
      const d = Math.hypot(g.x - e.x, g.y + 8 - e.y, g.z - e.z); if (!g.alive || g.fall || g.push || !g.grounded || d > SLIP || this.decided) return;
      this.shove(g, player, e, 25 - d * .42, true);
    }
    shove(g, player, e, reach, slide = false) {
      const flat = Math.hypot(g.x - e.x, g.z - e.z), a = flat > .5 ? Math.atan2(g.z - e.z, g.x - e.x) : this.opponentHeading(player);
      let x = g.x, z = g.z;
      for (let i = 1; i <= Math.ceil(reach / 2); i++) { const px = g.x + Math.cos(a) * i * 2, pz = g.z + Math.sin(a) * i * 2; if (this.terrainAt(px, g.y + 6, pz)) break; x = px; z = pz; }
      g.push = { x0: g.x, z0: g.z, x1: x, z1: z, age: 0, duration: .35 }; this.emit('push', g.x, g.y, g.z, { player, ...(slide && { slide }) });
    }
    // Cells that lost their connection drop straight down.
    collapse(index, loose) {
      if (!loose.length) return;
      const b = this.buildings[index], cells = this.takeCells(b, loose);
      const mean = k => cells.reduce((sum, c) => sum + c[k], 0) / cells.length, at = [mean('x'), mean('y'), mean('z')];
      this.collapses.push({ building: index, cells, age: 0, x: at[0], y: at[1], z: at[2] });
      this.emit('collapse', ...at, { building: index, count: cells.length, big: this.countCollapse(b, cells.length) }); this.revision++;
      if (cells.length >= 16) this.gorillas.forEach((g, player) => { if (cells.filter(c => c.y > g.y + 24 && Math.abs(c.x - g.x) < 10 && Math.abs(c.z - g.z) < 10).length >= 2) this.kill(player, 'crushed'); });
    }
    takeCells(b, list) {
      this.score(b, list.length);
      return list.map(i => { b.removed.add(i); return { x: b.x + (i % b.nx + .5) * CELL, y: (Math.floor(i / (b.nx * b.nz)) + .5) * CELL, z: b.z + (Math.floor(i / b.nx) % b.nz + .5) * CELL, color: b.color }; });
    }
    // Is it a big one? Messages and statistics share this one rule: every house that topples, and crumbling from BIG storeys on.
    countCollapse(b, cells, toppled = false) { const s = this.stats[this.turn], floors = round1(cells / (b.nx * b.nz)), big = toppled || floors >= BIG; if (big) s.collapses++; s.biggest = Math.max(s.biggest, floors); return big; }
    // Publishes the condition of a house: remaining strength, weakest storey and the side it leans to.
    assess(b) {
      const { level, damage } = weakest(b), { x, z } = b.lean, side = Math.abs(x) >= Math.abs(z) ? { x: Math.sign(x) || 1, z: 0 } : { x: 0, z: Math.sign(z) };
      b.strength = Math.round(1e3 * clamp(1 - damage, 0, 1)) / 1e3; b.weak = damage > .15 ? { level, ...side } : null;
      return { level, damage, side };
    }
    /* Statics of one house after damage: loose parts drop, and above a storey that gives way everything topples
       toward the damaged side. chain: how many houses fell before this one. */
    settle(index, chain = 0) {
      const b = this.buildings[index]; this.collapse(index, unsupported(b));
      const { level, damage, side } = this.assess(b);
      if (damage < 1) return;
      if (chain >= MAX_CHAIN) { b.strength = .02; b.wear = b.wear.map(w => Math.min(w, .5)); return; }
      const floor = b.nx * b.nz, upper = []; for (let i = level * floor; i < floor * b.ny; i++) if (!b.removed.has(i)) upper.push(i);
      const top = Math.floor(upper.at(-1) / floor) + 1, height = (top - level) * CELL;
      if (height < 24 || upper.length < 24) this.collapse(index, upper); else this.topple(index, level, upper, height, side, chain);
      // What is left stands on its lower storeys again.
      b.wear = b.wear.map((w, y) => y >= level - 1 ? 0 : w * .5); const rest = weakest(b);
      b.strength = Math.round(1e3 * clamp(1 - rest.damage, .05, 1)) / 1e3; b.weak = rest.damage > .15 ? { level: rest.level, ...side } : null;
    }
    topple(index, level, upper, height, dir, chain) {
      const b = this.buildings[index], t = { id: (this.topples.at(-1)?.id ?? 0) + 1, ...this.tilt(index, level, this.takeCells(b, upper), height, dir), chain, player: this.turn, cause: this.impacts.length - 1 };
      this.topples.push(t); this.revision++; const big = this.countCollapse(b, t.count, true);
      this.emit('topple', t.pivot.x, t.pivot.y + height / 2, t.pivot.z, { building: index, count: t.count, big, topple: t.id, player: this.turn });
    }
    // Geometry of a fall: around which edge, how far until it leans on a neighbour, how fast, and who stands on top.
    tilt(index, level, cells, height, dir) {
      const b = this.buildings[index], base = cells.filter(c => c.y < (level + 1) * CELL), u = c => c.x * dir.x + c.z * dir.z;
      const edge = Math.max(...base.map(u)) + CELL / 2, across = [Math.min(...cells.map(c => c.x * dir.z + c.z * dir.x)) - 4, Math.max(...cells.map(c => c.x * dir.z + c.z * dir.x)) + 4], middle = (across[0] + across[1]) / 2;
      const pivot = dir.x ? { x: dir.x * edge, y: level * CELL, z: middle * dir.x } : { x: middle * dir.z, y: level * CELL, z: dir.z * edge };
      const t = { building: index, pivot, dir, height, width: across[1] - across[0], cells, count: cells.length, angle: Math.PI / 2, duration: 1, age: 0, landed: false, rider: null };
      const rider = this.gorillas.findIndex(g => g.y >= level * CELL && g.x > b.x && g.x < b.x + b.width && g.z > b.z && g.z < b.z + b.depth); if (rider >= 0) t.rider = rider;
      for (let a = 3; a < 90; a += 3) {
        let contacts = 0; for (const c of cells) { const p = this.turned(t, c, a * RAD), at = this.terrainAt(p.x, p.y, p.z); if (at && at - 1 !== index && ++contacts === 3) break; }
        if (contacts === 3) { t.angle = a * RAD; break; }
      }
      t.duration = Math.round(100 * (.8 + .11 * Math.sqrt(height)) * (t.angle / (Math.PI / 2)) ** .4) / 100;
      return t;
    }
    // World position of a cell of a toppling part after rotating by an angle around its lower edge.
    turned(t, c, angle) {
      const u = (c.x - t.pivot.x) * t.dir.x + (c.z - t.pivot.z) * t.dir.z, v = c.y - t.pivot.y, w = u * Math.cos(angle) + v * Math.sin(angle) - u;
      return { x: c.x + t.dir.x * w, y: t.pivot.y + v * Math.cos(angle) - u * Math.sin(angle), z: c.z + t.dir.z * w };
    }
    // Does the falling part touch a gorilla? final: rubble also rains on whoever is below.
    crush(t, final) {
      const angle = toppleAngle(t);
      this.gorillas.forEach((g, player) => {
        if (!g.alive || angle < .02 || t.rider === player || !this.buries(t, g, angle, final)) return;
        if (t.cause >= 0 && this.impacts[t.cause] && !this.decided) this.blame(t.cause);
        this.kill(player, 'crushed');
      });
    }
    buries(t, g, angle, final) {
      if (Math.hypot(g.x - t.pivot.x, g.z - t.pivot.z) > t.height + 60) return false;
      let touching = 0;
      for (const c of t.cells) { const p = this.turned(t, c, angle); if (Math.abs(p.x - g.x) < 11 && Math.abs(p.z - g.z) < 11 && p.y > g.y - 2 && (final || p.y < g.y + 32) && ++touching === 2) return true; }
      return false;
    }
    blame(cause) { this.impact = this.impacts[cause]; if (this.phase === 'impact') this.shot = this.landed[cause]; }
    /* A toppled part hits its neighbours, or falls flat into the street and onto low roofs. */
    crash(t) {
      t.landed = true; this.calm = 0; const stood = this.standing(); this.crush(t, true);
      const hit = new Map(), own = this.buildings[t.building], flat = t.angle > 1.57, places = [];
      const smash = (x, y, z) => {
        const at = this.terrainAt(x, y, z); if (!at || at - 1 === t.building) return false;
        const b = this.buildings[at - 1]; b.removed.add(cellIndex(b, Math.floor((x - b.x) / CELL), Math.floor(y / CELL), Math.floor((z - b.z) / CELL)));
        const h = hit.get(at - 1) || { n: 0, y: 0 }; h.n++; h.y += y; hit.set(at - 1, h); return true;
      };
      for (const c of t.cells) {
        for (const extra of flat ? [0] : [0, 4, 8]) { const p = this.turned(t, c, Math.min(Math.PI / 2, t.angle + extra * RAD)); smash(p.x, p.y, p.z); if (!extra) places.push(p); }
      }
      if (flat) for (const p of places) if (p.y < t.pivot.y + CELL) for (let y = Math.min(p.y, MAX_FLOORS * CELL), broken = 0; y > 0 && broken < 2; y -= CELL) if (smash(p.x, y, p.z)) broken++;
      const touched = new Map(); let total = 0, height = 0;
      for (const [index, { n, y }] of hit) {
        const b = this.buildings[index]; total += n; height += y; this.score(b, n);
        // Dominoes: the push carries on in the direction of the fall and bends the house below the contact.
        this.weaken(b, y / n * .7, 20 + t.height * .4, Math.min(1, .3 + n / 55) * Math.min(1, t.count / 260), t.dir.x * 1.5, t.dir.z * 1.5); touched.set(index, t.chain + 1);
      }
      const mean = k => places.reduce((n, p) => n + p[k], 0) / places.length, at = total ? height / total : 0;
      this.revision++;
      this.emit('crash', mean('x'), at, mean('z'), { building: hit.size ? [...hit].sort((a, b) => b[1].n - a[1].n)[0][0] : null, count: t.count, topple: t.id, radius: Math.min(60, 12 + t.height * .3), player: t.player });
      const props = this.props.filter(p => p.alive && p.building !== t.building && p.type !== 'airship' && places.some(q => Math.abs(q.x - p.x) < p.r + 5 && Math.abs(q.z - p.z) < p.r + 5 && (flat ? q.y > p.y : Math.abs(q.y - p.y) < p.h + 6)));
      this.shake([], touched, props, stood);
      if (own.player !== undefined) this.revision++;
    }
    kill(player, reason) {
      if (this.decided || !this.gorillas[player].alive || !this.shootout && this.lastChance?.player === player) return;
      const g = this.gorillas[player], t = this.gorillas[1 - player], distance = Math.round(Math.hypot(g.x - t.x, g.z - t.z));
      const finisher = { player: 1 - player, type: this.aim?.type || 'normal', reason, kind: player === this.turn ? 'own' : reason === 'hit' ? 'hit' : 'demolition', distance };
      if (reason === 'hit') this.stats[this.turn].farthest = Math.max(this.stats[this.turn].farthest, distance);
      // The history of this throw says that it decided the round, also when a house does so only seconds later.
      if (this.aim) { this.aim.finished = finisher.kind; if (this.aim.best) this.history[this.aim.player].finished = finisher.kind; }
      // Nobody dies in a shootout, it only counts who was hit.
      if (this.shootout) { this.shootout.struck = player; return; }
      // Whoever has had fewer turns this round answers with one last banana, dazed but on its feet.
      if (!this.mission && !this.lastChance && this.turns[1 - player] > this.turns[player]) { this.lastChance = { player, ready: false, finisher, impact: null, note: LAST }; g.dazed = true; return; }
      // The answer hits as well: both stay on their feet for a shootout.
      if (this.lastChance) { this.lastChance.even = true; g.dazed = true; return; }
      g.alive = false; g.fall = null; g.push = null; this.crown(finisher);
    }
    crown(finisher) {
      this.winner = finisher.player; this.winReason = finisher.reason; this.finisher = finisher;
      this.scored = clamp(this.options.target - this.scores[this.winner], 0, this.roundValue); this.scores[this.winner] += this.scored;
    }
    // Nothing that happens later in this turn can change its result.
    get decided() { return this.winner !== null || this.draw || this.lastChance?.ready === false || this.lastChance?.even === true || Number.isInteger(this.shootout?.struck); }
    collide(hit, s = this.shot) {
      const k = this.options.gravity, w = s ? gained(s, s.time, this.wind, k, this.windZ) : null;
      const energy = s ? ((s.vx + w.x) ** 2 + (s.vy - k * s.time) ** 2 + (s.vz + w.z) ** 2) / 2 : 0;
      const radius = Math.min(60, (10 + 9 * energy / (energy + 3200)) * (s?.charged ? 1.6 : 1) * BANANA[s?.type || 'normal'].crater * (hit.type === 'gorilla' ? 1.5 : 1));
      this.impact = { ...hit, ...this.place(hit), age: 0, radius, charged: s?.charged === true, banana: s?.type || 'normal' };
      this.impacts.push(this.impact); this.landed.push(s); this.lastEvent = hit.type;
      if (hit.type === 'gorilla') this.kill(hit.player, hit.player === this.turn ? 'self' : 'hit');
      if (hit.type === 'ground' || hit.type === 'water') this.emit(hit.type, hit.x, hit.y, hit.z, { radius });
      if (hit.type !== 'water') this.blast(hit.x, hit.y, hit.z, radius, hit.type === 'prop' ? this.props.find(p => p.id === hit.prop) : null, s?.fragment ? SPLINTER : 1);
    }

    /* ---------- Flight ---------- */
    strike(s, hit) {
      s.path.push({ x: round1(hit.x), y: round1(hit.y), z: round1(hit.z) }); s.done = true;
      this.shots = this.shots.filter(o => o !== s); s.x = hit.x; s.y = hit.y; s.z = hit.z;
      this.collide(hit, s); s.result = this.impacts.length - 1;
      this.keepResult(s);
    }
    // A split throw is judged by its best fragment: history, near miss and replay all describe the same one.
    keepResult(s) {
      if (!this.aim) return;
      const { heading, x, y, z, player, angle, power, direction, type, best } = this.aim, hit = s.result >= 0 ? this.impacts[s.result] : null, direct = hit?.type === 'gorilla' && hit.player !== player;
      const offset = at => { const dx = at.x - x, dz = at.z - z; return { along: round1(Math.cos(heading) * dx + Math.sin(heading) * dz), across: round1(Math.cos(heading) * dz - Math.sin(heading) * dx) }; };
      // A bouncer is judged by its aim, that is up to the first thing it touches.
      const named = o => o.ground ? { ground: o.ground } : { hit: o.hit }, bounce = s.bounced && { x: s.bounced.x, y: s.bounced.y, z: s.bounced.z, ...named(s.bounced), ...offset(s.bounced) }, { along, across } = offset(direct ? s : s.bounced || s.cross || s), miss = direct ? 0 : round1(Math.hypot(along, across));
      // On a portal's roof the banana was right above the target and yet far away: no distance on the map describes that.
      const portal = !direct && hit?.hit === 'canopy' && !s.bounced ? hit.building === this.aim.homes[0] ? 'own' : hit.building === this.aim.homes[1] ? 'target' : undefined : undefined, rank = portal ? round1(Math.hypot(hit.x - x, hit.y - y, hit.z - z)) : miss;
      if (portal) hit.portal = portal;
      if (best && best.miss <= rank) return;
      this.aim.best = { miss: rank, result: s.result ?? -1, near: s.near };
      // blocked: something stood in the way well before the target.
      const first = s.bounced || hit, blocked = !direct && !s.cross && along < -40 && (s.bounced?.surface === 'building' || !s.bounced && (hit?.type === 'building' || hit?.type === 'prop'));
      // The house that stopped the banana before it came down to the target, and whose it is.
      const building = direct || s.cross || along > 12 ? null : first?.building ?? null, { homes, wind } = this.aim, obstacle = building === null ? null : { building, kind: building === homes[0] ? 'own' : building === homes[1] ? 'target' : 'other', kindOf: first.hit };
      this.history[player] = { angle, power, direction, type, path: s.path, impact: hit ? { x: hit.x, y: hit.y, z: hit.z, type: hit.type, building: hit.building ?? null, ...named(hit), ...(portal && { portal }) } : null, along, across, miss: portal ? NaN : miss, ...(portal && { portal }), need: null, blocked, bounced: s.bounced, bounce: bounce || null, obstacle, wind: { ...wind }, stale: false, finished: this.aim.finished ?? null };
    }
    track(s) {
      if (s.ticks % 6 === 0) { s.trail.push({ x: s.x, y: s.y, z: s.z }); if (s.trail.length > 32) s.trail.shift(); }
      if (s.ticks % s.stride === 0) {
        s.path.push({ x: round1(s.x), y: round1(s.y), z: round1(s.z) });
        if (s.path.length > 78) { s.path = s.path.filter((_, i) => i % 2 === 0); s.stride *= 2; }
      }
      const distance = Math.hypot(s.x - this.aim.x, s.y - this.aim.y, s.z - this.aim.z);
      if (distance < s.closest) s.closest = distance;
      else if (!s.near && s.closest < 30 && distance > s.closest + 3) {
        s.near = { x: round1(s.x), y: round1(s.y), z: round1(s.z), distance: round1(s.closest) };
        if (s.type !== 'split') this.nearMiss(s.near);
      }
    }
    nearMiss({ x, y, z, distance }) { this.emit('nearmiss', x, y, z, { player: 1 - this.aim.player, distance }); }
    pieces(s) {
      const w = gained(s, s.time, this.wind, this.options.gravity, this.windZ), vx = s.vx + w.x, vz = s.vz + w.z, vy = s.vy - this.options.gravity * s.time;
      return [0, -1, 1].map(fragment => {
        const k = 1 + fragment * REACH, c = k * Math.cos(fragment * FAN * RAD), n = k * Math.sin(fragment * FAN * RAD);
        return { ...s, startX: s.x, startY: s.y, startZ: s.z, vx: vx * c - vz * n, vy, vz: vx * n + vz * c, before: s.before + s.time, time: 0, ticks: 0, fragment, split: true, arms: Math.min(s.arms, PIECE), sun: { ...s.sun }, trail: fragment ? [] : s.trail, path: fragment ? [{ x: round1(s.x), y: round1(s.y), z: round1(s.z) }] : s.path };
      });
    }
    split(s) {
      this.shots.splice(this.shots.indexOf(s), 1, ...this.pieces(s)); this.shot = this.shots[0];
      this.emit('split', s.x, s.y, s.z, { player: s.player });
    }
    tick() {
      for (const s of [...this.shots]) {
        const { charged, bounced, y: height } = s, hit = this.advance(s);
        if (s.charged && !charged) { this.sunHit = true; this.lastEvent = 'sun'; this.emit('sun', s.x, s.y, s.z, { player: s.player }); }
        if (s.bounced && !bounced) { s.path.push({ x: s.bounced.x, y: s.bounced.y, z: s.bounced.z }); this.emit('bounce', s.x, s.y, s.z, { player: s.player, surface: s.bounced.surface }); }
        if (!s.cross && !s.bounced && height > this.aim.y && s.y <= this.aim.y) s.cross = { x: s.x, z: s.z };
        if (hit?.type === 'out') { this.shots = this.shots.filter(o => o !== s); s.path.push({ x: round1(s.x), y: round1(s.y), z: round1(s.z) }); this.keepResult(s); }
        else if (hit) this.strike(s, hit);
        else { this.track(s); if (s.type === 'split' && !s.split && s.vy <= this.options.gravity * s.time) this.split(s); }
        if (this.decided) break;
      }
      this.motion(STEP / SPEED);
      if (this.decided || !this.shots.length) this.endFlight(); else this.shot = this.shots[0];
    }
    get moving() { return Number.isFinite(this.lava?.age) || this.gorillas.some(g => g.alive && (g.fall || g.push)) || this.topples.some(t => !t.landed); }
    // Falling gorillas and houses, always in the same small steps.
    motion(seconds) {
      this.calm += seconds;
      // A new object each time: whatever tries a throw out works on a copy that shares it.
      if (Number.isFinite(this.lava?.age)) this.lava = { ...this.lava, age: this.lava.age + seconds };
      if (this.lava?.age >= LOB) { const { x, y, z } = this.lava; this.brew(this.turns[0] + this.turns[1]); this.calm = 0; this.blast(x, y, z, ROCK, null, 1.15); }
      this.gorillas.forEach((g, player) => {
        if (g.push) {
          const p = g.push; p.age += seconds; const k = Math.min(1, p.age / p.duration), e = k * (2 - k); g.x = p.x0 + (p.x1 - p.x0) * e; g.z = p.z0 + (p.z1 - p.z0) * e;
          if (k === 1) { g.push = null; if (g.alive) this.dropIfLoose(g, player); }
        }
        if (!g.fall) return;
        const f = g.fall; f.age += seconds; g.y = Math.max(f.to, f.from - FALL_G / 2 * f.age * f.age);
        if (g.y > f.to) return;
        g.fall = null; this.calm = Math.min(this.calm, .3); this.emit('land', g.x, g.y, g.z, { player, height: f.from - f.to });
        if (f.from - f.to >= DEADLY_FALL && !this.decided) { this.kill(player, 'fall'); if (this.impacts[f.cause]) this.blame(f.cause); }
      });
      for (const t of [...this.topples]) if (!t.landed) {
        const before = t.age; t.age += seconds;
        if (t.age >= t.duration) this.crash(t); else if (Math.floor(t.age * 40) !== Math.floor(before * 40)) this.crush(t, false);
      }
    }
    endFlight() {
      const best = this.aim?.best;
      if (this.aim?.type === 'split' && best?.near && best.miss > 0) this.nearMiss(best.near);
      this.shots = []; this.accumulator = 0;
      if (!this.impacts.length) { this.lastEvent = 'miss'; this.closeTurn(); return; }
      if (!this.decided && best?.result >= 0) this.impact = this.impacts[best.result];
      this.phase = 'impact'; this.shot = this.landed[this.impacts.indexOf(this.impact)] || this.landed.at(-1);
    }
    /* Both have hit: one normal banana each, begun by whoever answered. The wind has turned, alike for both,
       so that nobody can simply repeat the throw that has just hit. A hit beats a miss, otherwise the
       nearer one wins; a tie is repeated. If even the last time both hit, the one closer to the middle counts. Returns true once the round is decided. */
    judge() {
      const o = this.shootout, player = this.turn, h = this.history[player], t = this.gorillas[1 - player], hit = o.struck === 1 - player, at = this.impacts.length ? this.impact : null;
      const miss = hit ? 0 : h.portal ? round1(Math.hypot(at.x - t.x, at.y - t.y - 14, at.z - t.z)) : h.miss; const off = hit && at ? round1(Math.hypot(at.x - t.x, at.y - t.y - 14, at.z - t.z)) : miss, out = !hit && !at; delete o.struck;
      o.throws.push({ round: o.round, player, hit, miss, off, out, impact: at && { ...at } });
      if (o.throws.length % 2) return false;
      const [a, b] = o.throws.slice(-2);
      const final = o.round === SHOOTOUTS && a.hit && b.hit && a.off !== b.off;
      // Out of the field is no distance at all: any impact beats it, and two such throws are equal.
      if (!final && a.hit === b.hit && (a.hit || a.out && b.out || !a.out && !b.out && Math.abs(a.miss - b.miss) < EVEN)) {
        if (o.round < SHOOTOUTS) { this.callShootout(o.round + 1, o.first, o.throws); return false; }
        this.draw = true; this.scored = 0; this.emit('draw', t.x, t.y, t.z, { player: 1 - player }); return true;
      }
      const best = (final ? a.off < b.off : a.hit || !b.hit && (b.out || !a.out && a.miss < b.miss)) ? a : b, g = this.gorillas[best.player], loser = this.gorillas[1 - best.player]; if (best.impact) this.impact = best.impact;
      loser.alive = false; loser.fall = loser.push = null;
      this.crown({ player: best.player, type: 'normal', reason: 'shootout', kind: 'shootout', distance: Math.round(Math.hypot(g.x - loser.x, g.z - loser.z)) }); return true;
    }
    /* A new wind for a shootout, far enough from the present one to carry the last throw off its target, but no stronger
       than the ones this gravity knows. The seed decides, so a replay blows the same way. */
    turnedWind(round) {
      const random = seededRandom(`${this.seed}/${this.round}/duel/${round}`), slow = Math.min(1, this.options.gravity / 4.9), half = v => Math.round(v * 2) / 2 || 0; let best = null;
      for (let i = 0; i < 24; i++) {
        const a = random() * 2 * Math.PI, speed = (4 + 6 * random()) * slow, x = half(Math.cos(a) * speed), z = half(Math.sin(a) * speed), change = Math.hypot(x - this.wind, z - this.windZ);
        if (!best || change > best.change) best = { x, z, change }; if (change >= 9 * slow) break;
      }
      return { x: best.x, z: best.z };
    }
    callShootout(round, first, throws = []) {
      this.shootout = { round, first, throws }; const g = this.gorillas[first]; for (const o of this.gorillas) o.dazed = false;
      // The wind turns for every shootout, alike for both: whoever only repeats the throw that has just hit goes astray.
      ({ x: this.wind, z: this.windZ } = this.turnedWind(round));
      if (this.gusts) this.nextWind = { x: this.wind, z: this.windZ };
      this.emit('shootout', g.x, g.y, g.z, { round, player: first });
    }
    finishShot() {
      const chance = this.lastChance, last = this.impact; this.record(this.turn); if (this.shootout) this.judge();
      if (chance?.ready) {
        const g = this.gorillas[chance.player]; this.lastChance = null;
        // The answer failed: the first hit counts, and the pictures return to it.
        if (chance.even) this.callShootout(1, chance.player);
        else { g.alive = false; g.dazed = false; g.fall = g.push = null; this.impact = chance.impact; this.crown(chance.finisher); }
      }
      const thrower = this.turn;
      // In a mission nobody throws back.
      super.finishShot(); if (this.mission) this.turn = 0; if (this.shootout) this.turn = this.shootout.throws.length % 2 ? 1 - this.shootout.first : this.shootout.first; this.shots = []; this.landed = []; this.aim = null;
      if (this.draw || this.winner !== null) Object.assign(this.chronicle?.at(-1) || {}, { winner: this.winner, draw: this.draw, reason: this.winReason });
      if (this.draw) this.phase = 'roundOver';
      else if (chance && !chance.ready) {
        const g = this.gorillas[chance.player]; this.turn = chance.player; chance.ready = true; chance.impact = last && { ...last };
        this.emit('lastchance', g.x, g.y, g.z, { player: chance.player, reason: chance.finisher.reason });
      }
      const open = this.winner === null && !this.draw, changed = open && this.surveyed !== this.revision; if (changed) this.survey();
      const shifted = !this.shootout && this.shift(); if (!open) return;
      if (changed || shifted) this.suggest(); this.advice(thrower);
    }
    /* ---------- Volcano ---------- */
    /* The house the next rock will hit, known from the start of the round and again after every eruption: near the line of
       fire, where it changes something, but never a home, nor one that could come down on a gorilla. */
    brew(turns = 0) {
      this.lava = null; if (this.district.id !== 'volcano') return;
      const random = seededRandom(`${this.seed}/${this.round}/lava/${turns}`), [A, B] = this.gorillas, length = Math.hypot(B.x - A.x, B.z - A.z) || 1;
      const safe = this.buildings.map((b, building) => ({ b, building, x: b.x + b.width / 2, z: b.z + b.depth / 2 })).filter(({ b, x, z }) => b.player === undefined && !b.landmark && b.ny >= 5 && b.strength > .1 && this.gorillas.every(g => Math.hypot(g.x - x, g.z - z) > b.height + 70));
      const near = safe.map(o => ({ ...o, off: Math.abs((o.x - A.x) * (B.z - A.z) - (o.z - A.z) * (B.x - A.x)) / length - (o.b.height > 100 ? 40 : 0) })).sort((a, b) => a.off - b.off).slice(0, 9); if (!near.length) return;
      const { b, building, x, z } = near[Math.floor(random() * near.length)]; let y = b.height; while (y > CELL && !this.terrainAt(x, y - CELL / 2, z)) y -= CELL;
      this.lava = { building, x, y, z, due: turns + ERUPTION, age: null };
    }
    // Turns until the rock comes; null where no volcano threatens.
    get eruptsIn() { return this.lava && !this.shootout && !this.lastChance ? Math.max(1, this.lava.due - this.turns[0] - this.turns[1]) : null; }
    // Once the dust of a throw has settled the mountain answers. True while it does.
    erupt() {
      const o = this.lava; if (!o || o.age !== null || this.decided || this.shootout || this.lastChance || this.turns[0] + this.turns[1] < o.due) return false;
      let y = this.buildings[o.building].height; while (y > CELL && !this.terrainAt(o.x, y - CELL / 2, o.z)) y -= CELL;
      this.lava = { ...o, y, age: 0 }; this.emit('eruption', o.x, y, o.z, { building: o.building }); return true;
    }
    // The end of a turn that left no crater, a throw into the open or a jump: the mountain counts it like any other.
    closeTurn() {
      if (!this.erupt()) { this.finishShot(); return; }
      this.phase = 'erupting'; this.accumulator = 0; this.shots = []; this.impacts = []; this.landed = []; this.impact = null;
    }
    // The rock has come down and everything lies still. Should it have decided the round, the pictures show where it struck.
    calmDown() {
      const rock = this.decided && !this.impact ? this.events.findLast(e => e.type === 'eruption') : null;
      if (rock) this.impact = { type: 'building', building: rock.building, x: rock.x, y: rock.y, z: rock.z, age: 0, radius: ROCK, charged: false, banana: 'normal' };
      this.finishShot();
    }
    // Wind, cranes and airship move on after a throw; for a shootout everything stands still. Tells whether anything changed.
    shift() {
      const { wind, windZ } = this;
      if (this.gusts && this.winner === null && !this.draw) { const n = this.turns[0] + this.turns[1]; ({ x: this.wind, z: this.windZ } = this.gust(n)); this.nextWind = this.gust(n + 1); }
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
      return this.wind !== wind || this.windZ !== windZ || this.props.some(p => p.alive && ['crane', 'airship'].includes(p.type));
    }
    update(seconds) {
      if (!Number.isFinite(seconds) || seconds <= 0) return;
      for (const i of new Set([this.impact, ...this.impacts])) if (i) i.age += seconds;
      if (this.collapses.length) { for (const c of this.collapses) c.age += seconds; this.collapses = this.collapses.filter(c => c.age < 8); }
      // Rubble stays for the round, but its single cells are only needed while it settles.
      for (const t of this.topples) if (t.landed) { t.age += seconds; if (t.cells.length && t.age > t.duration + 10) t.cells = []; }
      const phase = this.phase;
      if (phase === 'jumping') {
        this.accumulator += Math.min(seconds, .25);
        while (this.phase === 'jumping' && this.accumulator >= STEP / SPEED) { this.accumulator -= STEP / SPEED; this.soar(STEP / SPEED); }
      } else if (phase === 'flying' || phase === 'impact') {
        this.accumulator += Math.min(seconds, .25);
        while (this.phase === 'flying') {
          const fast = this.shots.every(s => s.y > 650) && !this.moving, cost = STEP / (fast ? FAST : SPEED);
          if (this.accumulator < cost) break;
          this.accumulator -= cost; this.tick();
        }
        while (phase === 'impact' && this.phase === 'impact' && this.accumulator >= STEP / SPEED) {
          this.accumulator -= STEP / SPEED; this.motion(STEP / SPEED);
          if (!this.moving && this.calm >= .6 && Math.min(...this.impacts.map(i => i.age)) >= (this.decided ? .8 : .65) && !this.loosen() && !this.erupt()) this.finishShot();
        }
      } else if (phase === 'erupting') {
        this.accumulator += Math.min(seconds, .25);
        while (this.phase === 'erupting' && this.accumulator >= STEP / SPEED) { this.accumulator -= STEP / SPEED; this.motion(STEP / SPEED); if (!this.moving && this.calm >= .6 && !this.loosen()) this.calmDown(); }
      } else if (phase === 'celebrating') {
        this.celebrationAge += seconds;
        if (this.celebrationAge >= base.CELEBRATION_DURATION) this.phase = this.scores[this.winner] >= this.options.target ? 'matchOver' : 'roundOver';
      }
    }

    /* ---------- Session ---------- */
    // Applies one written move; false if it is not allowed now.
    play(m) {
      if (!soundMove(m)) return false;
      switch (m.k) {
        case 'throw': return this.fire(m.a, m.p, m.d, m.t); case 'jump': return this.jump(m.b); case 'stock': return this.choose(m.t, m.p); case 'home': return this.chooseHome(m.b, m.p);
        case 'next': return this.phase === 'roundOver' && this.continue(); case 'hour': return this.setDayHour(m.h);
      }
    }
    // Lets everything that is under way come to its end.
    finish() { for (let i = 0; i < 20000 && ['flying', 'impact', 'erupting', 'jumping', 'celebrating'].includes(this.phase); i++) this.update(.25); return this; }
    snapshot() {
      const state = super.snapshot(); state.version = 10;
      state.buildings = this.buildings.map(b => ({ ...b, removed: [...b.removed] }));
      state.impactIndex = this.impacts.indexOf(this.impact);
      return JSON.parse(JSON.stringify(state));
    }
    restore(state) {
      try { state = migrate(state); if (!validState(state)) return false; } catch { return false; }
      const { version, impactIndex, ...copy } = JSON.parse(JSON.stringify(state));
      for (const key of STATE_KEYS) this[key] = copy[key];
      if (this.dayHour === undefined) this.dayHour = sunPosition(this).hour;
      for (const key of ['replay', 'trace', 'profile']) this.options[key] = this.options[key] !== false;
      this.buildings.forEach(b => { b.removed = new Set(b.removed); });
      for (const h of this.history) if (h?.portal) h.miss = NaN;
      // Re-link objects that the rules share by identity.
      if (this.shots.length) this.shot = this.shots[0];
      if (impactIndex >= 0) this.impact = this.impacts[impactIndex];
      return true;
    }
  }
  /* ---------- A whole match as text ---------- */
  const PACK = 2, KINDS = ['throw', 'jump', 'stock', 'home', 'next', 'hour'], LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_', MOVES = 800;
  function soundMove(m) {
    if (!m || typeof m !== 'object') return false; const whole = (n, max) => Number.isInteger(n) && n >= 0 && n <= max;
    switch (m.k) {
      case 'throw': return [m.a, m.p, m.d].every(Number.isFinite) && m.a >= 0 && m.a <= 360 && m.p >= 0 && m.p <= 360 && Math.abs(m.d) <= 180 && BANANAS.includes(m.t);
      case 'jump': return whole(m.b, 79); case 'home': return whole(m.p, 1) && whole(m.b, 79); case 'stock': return whole(m.p, 1) && STOCK.includes(m.t);
      case 'next': return true; case 'hour': return Number.isFinite(m.h) && m.h >= 0 && m.h <= 287 / 12;
    }
    return false;
  }
  function hash(values) { let h = 2166136261; for (const v of values) { h = Math.imul(h ^ (v & 255), 16777619); h = Math.imul(h ^ (v >>> 8 & 65535), 16777619); } return (h ^ h >>> 24) & 0xffffff; }
  // Everything that decides how the match goes on. Two games with the same digest are at the same point.
  function digest(g) {
    const n = v => Math.round(v * 10) | 0;
    return hash([g.round, g.turn, ...g.scores, g.winner ?? 9, g.draw ? 1 : 0, ...g.gorillas.flatMap(o => [n(o.x), n(o.y), n(o.z)]), n(g.wind), n(g.windZ), ...g.jumps, ...g.ammo.flatMap(a => SPECIALS.map(t => a[t])), ...g.buildings.flatMap(b => [b.removed.size, Math.round(b.strength * 100)]), ...g.props.map(p => p.alive ? 1 : 0)]);
  }
  const plainName = v => String(v).replace(/[\p{C}\p{Zl}\p{Zp}]/gu, '').trim().slice(0, 18);
  Object.assign(Game3D, {
    // `watch` sees the match after every move.
    replay(options, moves, watch = null) {
      if (!Array.isArray(moves) || moves.length > MOVES || !moves.every(soundMove)) return null;
      const game = new Game3D({ ...options }, () => .5); for (const move of moves) { if (!game.play(move)) return null; game.finish(); watch?.(game, move); } return game;
    },
    /* Bytes: version, options, moves, digest of the state reached, checksum. Written with 64 harmless characters. */
    pack(game) {
      if (!game?.moves || game.mission || game.moves.length > MOVES || !['aiming', 'celebrating', 'roundOver', 'matchOver'].includes(game.phase)) return null;
      const { names, gravity, target, cpu, newCities, aimAssist, weather } = game.options, out = [PACK], num = v => { while (v > 127) { out.push(v & 127 | 128); v = Math.floor(v / 128); } out.push(v); }, text = v => { const bytes = new TextEncoder().encode(v); num(bytes.length); out.push(...bytes); };
      out.push((newCities ? 1 : 0) | (aimAssist ? 2 : 0) | 1 + Object.keys(CPU).indexOf(cpu) << 2 | 1 + WEATHER.indexOf(weather) << 4); num(target); num(Math.round(gravity * 100)); names.map(plainName).forEach(text); text(game.seed); num(game.moves.length);
      for (const m of game.moves) {
        const kind = KINDS.indexOf(m.k); if (m.k !== 'throw') out.push(kind | (m.k === 'stock' ? m.p << 3 | STOCK.indexOf(m.t) << 4 : m.k === 'home' ? m.p << 3 : 0)); if (m.k === 'jump' || m.k === 'home') num(m.b); if (m.k === 'hour') num(Math.round(m.h * 60));
        // Mostly whole numbers; only others are written in hundredths.
        if (m.k === 'throw') { const fine = [m.a, m.p, m.d].every(Number.isInteger) ? 1 : 100; out.push(kind | BANANAS.indexOf(m.t) << 3 | (fine > 1 ? 32 : 0) | (m.d < 0 ? 64 : 0)); for (const v of [m.a, m.p, Math.abs(m.d)]) num(Math.round(v * fine)); }
      }
      for (const h of [digest(game), hash([...out, digest(game)])]) out.push(h & 255, h >> 8 & 255, h >> 16 & 255);
      let result = ''; for (let i = 0; i < out.length; i += 3) { const v = out[i] << 16 | (out[i + 1] ?? 0) << 8 | (out[i + 2] ?? 0); for (let k = 0; k < Math.min(4, out.length - i + 1); k++) result += LETTERS[v >> 18 - 6 * k & 63]; }
      return result;
    },
    // Trusts nothing: any text that pack() could not have written gives null.
    unpack(string) {
      if (typeof string !== 'string' || string.length < 16 || string.length > 8000 || !/^[A-Za-z0-9_-]+$/.test(string) || string.length % 4 === 1) return null;
      try {
        const bytes = []; for (let i = 0; i < string.length; i += 4) { let v = 0; const part = string.slice(i, i + 4); for (let k = 0; k < 4; k++) v = v << 6 | (k < part.length ? LETTERS.indexOf(part[k]) : 0); if (part.length < 4 && v & (1 << 32 - 8 * part.length) - 1) return null; for (let k = 0; k < part.length - 1; k++) bytes.push(v >> 16 - 8 * k & 255); }
        const tail = bytes.splice(-6), three = i => tail[i] | tail[i + 1] << 8 | tail[i + 2] << 16, check = three(0); if (hash([...bytes, check]) !== three(3)) return null;
        let at = 0; const fail = () => { throw new RangeError('pack'); }, byte = () => at < bytes.length ? bytes[at++] : fail(), num = max => { let v = 0, scale = 1; for (let k = 0; k < 4; k++, scale *= 128) { const b = byte(); v += (b & 127) * scale; if (b < 128) return v <= max ? v : fail(); } return fail(); };
        const text = max => { const n = num(max * 4); if (at + n > bytes.length) fail(); const v = new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(bytes.slice(at, at + n))); at += n; return v.length <= max ? v : fail(); };
        if (byte() !== PACK) return null; const flags = byte(); if (flags >> 4 > WEATHER.length) return null;
        const target = num(99), gravity = num(3000) / 100, names = [text(18), text(18)], seed = text(24); if (target < 1 || gravity < .5 || names.some(n => n !== plainName(n)) || !seed || seed !== seed.trim()) return null;
        const moves = Array.from({ length: num(MOVES) }, () => {
          const head = byte(), k = KINDS[head & 7]; if (k === undefined) fail();
          if (k === 'throw') { if (head > 127) fail(); const fine = head & 32 ? 100 : 1, [a, p, d] = [0, 0, 0].map(() => num(36000) / fine); return { k, a, p, d: head & 64 ? -d : d, t: BANANAS[head >> 3 & 3] }; }
          if (k === 'stock') return head > 63 ? fail() : { k, p: head >> 3 & 1, t: STOCK[head >> 4] }; if (k === 'home') return head > 15 ? fail() : { k, p: head >> 3, b: num(79) };
          if (head > 7) fail(); return k === 'jump' ? { k, b: num(79) } : k === 'hour' ? { k, h: num(1435) / 60 } : { k };
        });
        if (at !== bytes.length || !moves.every(soundMove)) return null;
        return { options: { names, target, gravity, seed, cpu: [null, ...Object.keys(CPU)][flags >> 2 & 3] ?? null, weather: WEATHER[(flags >> 4) - 1] ?? null, newCities: Boolean(flags & 1), aimAssist: Boolean(flags & 2) }, moves, check };
      } catch { return null; }
    },
    // Reads a packed match and plays it. Null also if the result is not the one the sender had.
    open(string) {
      const o = Game3D.unpack(string), game = o && Game3D.replay(o.options, o.moves); return game && digest(game) === o.check ? { game, options: o.options, moves: o.moves } : null;
    }
  });
  const STATE_KEYS = ['options', 'scores', 'turn', 'round', 'lastShots', 'phase', 'shot', 'shots', 'landed', 'impact', 'impacts', 'winner', 'winReason', 'finisher', 'draw', 'lastChance', 'shootout', 'jumps', 'turns', 'practice', 'landscape', 'sunHit', 'lastEvent', 'celebrationAge', 'accumulator', 'calm', 'aim', 'buildings', 'gorillas', 'props', 'ammo', 'throws', 'history', 'surveyed', 'roundValue', 'scored', 'events', 'eventId', 'collapses', 'topples', 'district', 'weather', 'wind', 'windZ', 'gusts', 'nextWind', 'plots', 'streets', 'bridges', 'park', 'layout', 'theme', 'plan', 'mission', 'refilled', 'lava', 'moves', 'chronicle', 'chapter', 'homing', 'moved', 'city', 'scenario', 'attempts', 'unfair', 'seed', 'stats', 'craters', 'revision', 'dayHour', 'mode'];
  // Rounds saved by the previous version go on: they only lack what has been added since.
  function migrate(state) {
    if (state?.mode !== '3d') return state;
    if (state.lava === undefined) state = { ...state, lava: null };
    if (state.version === 8) state = { ...state, version: 9, theme: state.plan, plan: { avenue: null, circus: null, superblocks: [], deadEnds: [] }, mission: null, refilled: [null, null] };
    if (state.version === 9) state = { ...state, version: 10, shootout: null, moves: null, chronicle: [], chapter: { round: state.round, hour: state.dayHour ?? 12, from: null }, homing: [], moved: false, city: 1, buildings: state.buildings.map(b => ({ ...b, form: null })), props: state.props.map(p => p.type === 'crate' ? { ...p, contents: p.prize, count: 1 } : p) };
    return state;
  }
  const finite = (o, keys) => Boolean(o) && keys.every(k => Number.isFinite(o[k]));
  function validState(state) {
    if (!state || state.version !== 10 || state.mode !== '3d' || !phases.includes(state.phase)) return false;
    const point = p => finite(p, ['x', 'y', 'z']), list = (a, max, test) => Array.isArray(a) && a.length <= max && a.every(test), pair = (a, test) => Array.isArray(a) && a.length === 2 && a.every(test);
    const count = n => Number.isInteger(n) && n >= 0, o = state.options;
    if (!o || !pair(o.names, n => typeof n === 'string') || !finite(o, ['gravity', 'target']) || o.gravity < .5 || o.gravity > 30 || !Number.isInteger(o.target) || o.target < 1 || o.target > 99 || !(o.cpu === null || Object.hasOwn(CPU, o.cpu))) return false;
    if (!pair(state.scores, count) || ![0, 1].includes(state.turn) || ![null, 0, 1].includes(state.winner) || ![null, ...WIN_REASONS].includes(state.winReason) || !finite(state, ['wind', 'windZ', 'round', 'celebrationAge', 'revision', 'accumulator', 'calm', 'eventId', 'attempts', 'surveyed']) || ![1, 2].includes(state.roundValue) || ![0, 1, 2].includes(state.scored) || state.dayHour !== undefined && !(state.dayHour >= 0 && state.dayHour <= 287 / 12)) return false;
    if (!pair(state.gorillas, g => finite(g, ['x', 'y', 'z', 'heading']) && typeof g.alive === 'boolean' && (!g.fall || finite(g.fall, ['from', 'to', 'age', 'cause'])) && (!g.push || finite(g.push, ['x0', 'z0', 'x1', 'z1', 'age', 'duration']) && g.push.duration > 0))) return false;
    if (!list(state.buildings, 80, b => {
      const cell = v => Number.isInteger(v) && v >= 0 && v < b.nx * b.ny * b.nz;
      return finite(b, ['x', 'z', 'nx', 'ny', 'nz', 'width', 'height', 'depth', 'seed', 'color']) && ['nx', 'ny', 'nz'].every(k => Number.isInteger(b[k]) && b[k] > 0 && b[k] <= MAX_FLOORS) && b.width === b.nx * CELL && b.height === b.ny * CELL && (b.form === null || FORMS.includes(b.form)) && b.depth === b.nz * CELL && Number.isInteger(b.color) && b.color >= 0 && b.color <= 4 && STYLES.includes(b.style) && list(b.removed, 32768, cell) && list(b.removed0, 32768, cell) && list(b.wear, b.ny, Number.isFinite) && b.wear.length === b.ny && finite(b.lean, ['x', 'z']) && b.strength >= 0 && b.strength <= 1 && (!b.weak || finite(b.weak, ['level', 'x', 'z']));
    })) return false;
    if (!list(state.plots, 80, p => finite(p, ['x', 'z', 'seed']) && PLOT_KINDS.includes(p.kind)) || state.plots.length !== 80 || !list(state.craters, CRATERS, c => point(c) && Number.isFinite(c.radius) && c.radius > 0)) return false;
    if (!list(state.props, 100, p => point(p) && finite(p, ['id', 'r', 'h']) && PROP_TYPES.includes(p.type) && typeof p.alive === 'boolean' && (p.building === undefined || p.building in state.buildings) && (p.type !== 'crane' || finite(p, ['angle', 'jib', 'step'])) && (p.type !== 'airship' || finite(p, ['dx', 'dz'])) && (p.type !== 'crate' || SPECIALS.includes(p.prize) && p.contents === p.prize && Number.isInteger(p.count) && p.count > 0))) return false;
    if (!pair(state.ammo, a => a && SPECIALS.every(t => count(a[t]))) || !pair(state.throws, count) || !Object.hasOwn(DISTRICTS, state.district?.id) || typeof state.district.name !== 'string' || !WEATHER.includes(state.weather)) return false;
    if (!pair(state.lastShots, s => !s || finite(s, ['angle', 'power', 'direction']) && BANANAS.includes(s.type))) return false;
    const shot = s => point(s) && finite(s, ['startX', 'startY', 'startZ', 'vx', 'vy', 'vz', 'time', 'ticks', 'before', 'windScale', 'arms', 'stride', 'closest']) && s.stride >= 1 && (!s.aloft || finite(s.aloft, ['x', 'z'])) && BANANAS.includes(s.type) && (!s.sun || point(s.sun) && Number.isFinite(s.sun.radius)) && (!s.cross || finite(s.cross, ['x', 'z'])) && list(s.trail, 40, point) && list(s.path, 80, point);
    const impact = i => point(i) && finite(i, ['radius', 'age']) && IMPACT_TYPES.includes(i.type) && (i.type !== 'gorilla' || [0, 1].includes(i.player));
    if (state.shot && !shot(state.shot) || !list(state.shots, 3, shot) || !list(state.landed, 3, shot) || state.impact && !impact(state.impact) || !list(state.impacts, 3, impact)) return false;
    if (!pair(state.history, h => !h || finite(h, ['angle', 'power', 'direction', 'along', 'across']) && (Number.isFinite(h.miss) || h.portal) && list(h.path, 80, point) && (!h.impact || point(h.impact)) && BANANAS.includes(h.type) && finite(h.wind, ['x', 'z']) && (!h.wind.aloft || finite(h.wind.aloft, ['x', 'z'])))) return false;
    if (!list(state.events, 40, e => point(e) && Number.isInteger(e.id) && typeof e.type === 'string') || !list(state.collapses, 500, c => point(c) && Number.isFinite(c.age) && c.building in state.buildings && list(c.cells, 32768, point))) return false;
    if (typeof state.seed !== 'string' || !LAYOUTS.includes(state.layout) || !Object.hasOwn(SCENARIOS, state.theme) || ![0, 1].every(p => state.scenario?.[p] && ['id', 'name', 'hint'].every(k => typeof state.scenario[p][k] === 'string') && ['own', 'target'].every(k => typeof state.scenario[p][k] === 'boolean')) || !['id', 'name', 'text'].every(k => typeof state.district.rule?.[k] === 'string')) return false;
    const road = s => finite(s, ['x1', 'z1', 'x2', 'z2', 'width']), breeze = w => finite(w, ['x', 'z']);
    if (!list(state.streets, 120, road) || !list(state.bridges, 20, road) || state.park && !finite(state.park, ['x', 'z', 'width', 'depth']) || state.nextWind && !breeze(state.nextWind) || state.gusts && !(finite(state.gusts, ['angle', 'step', 'speed']) && typeof state.gusts.storm === 'boolean') || Boolean(state.gusts) !== Boolean(state.nextWind)) return false;
    if (!pair(state.stats, s => finite(s, ['throws', 'floors', 'collapses', 'biggest', 'farthest'])) || state.finisher && !([0, 1].includes(state.finisher.player) && BANANAS.includes(state.finisher.type) && WIN_REASONS.includes(state.finisher.reason) && ['hit', 'own', 'demolition', 'shootout'].includes(state.finisher.kind) && Number.isFinite(state.finisher.distance))) return false;
    const lane = o => finite(o, ['x1', 'z1', 'x2', 'z2', 'width']), layout = state.plan;
    if (!layout || layout.avenue && !(finite(layout.avenue, ['width']) && finite(layout.avenue.from, ['x', 'z']) && finite(layout.avenue.to, ['x', 'z'])) || layout.circus && !finite(layout.circus, ['x', 'z', 'r']) || !list(layout.superblocks, 4, b => finite(b, ['x', 'z', 'width', 'depth']) && b.building in state.buildings) || !list(layout.deadEnds, 4, lane)) return false;
    if (state.mission && !(typeof state.mission.id === 'string' && Array.isArray(state.mission.log)) || !pair(state.refilled, t => t === null || STOCK.includes(t))) return false;
    const chance = state.lastChance, leaping = state.gorillas.filter(g => g.leap);
    if (typeof state.draw !== 'boolean' || ![...LANDSCAPES, ...FAR_LANDS].includes(state.landscape) || state.lava && !(point(state.lava) && count(state.lava.due) && state.lava.building in state.buildings && (state.lava.age === null || state.lava.age >= 0)) || ![state.jumps, state.turns, state.practice].every(a => pair(a, count))) return false;
    if (chance && !([0, 1].includes(chance.player) && typeof chance.ready === 'boolean' && chance.finisher?.player === 1 - chance.player && WIN_REASONS.includes(chance.finisher.reason) && typeof chance.note === 'string' && (!chance.ready || impact(chance.impact)))) return false;
    const text = v => typeof v === 'string', spots = a => pair(a, point), e3 = p => Array.isArray(p) && p.length === 3 && p.every(Number.isFinite);
    if (state.moves !== null && !list(state.moves, LOGGED, soundMove) || !finite(state.chapter, ['round', 'hour']) || !(state.chapter.from === null || Number.isFinite(state.chapter.from)) || !list(state.homing, 2, p => [0, 1].includes(p)) || typeof state.moved !== 'boolean' || !count(state.city)) return false;
    if (!list(state.chronicle, 60, c => finite(c, ['round', 'city', 'hour']) && text(c.weather) && spots(c.homes) && [null, 0, 1].includes(c.winner) && list(c.jumps, 200, j => [0, 1].includes(j.player) && point(j.from) && point(j.to)) && list(c.throws, FILMED, t => [0, 1].includes(t.player) && (t.homes === undefined || spots(t.homes)) && BANANAS.includes(t.type) && list(t.path, THIN, e3) && (!t.impact || point(t.impact)) && list(t.topples, 200, o => count(o.building) && point(o.pivot) && breeze(o.dir)) && list(t.cut, 80, o => Array.isArray(o) && o.length === 2 && o.every(count))))) return false;
    const duel = state.shootout; if (duel && !(Number.isInteger(duel.round) && duel.round >= 1 && duel.round <= SHOOTOUTS && [0, 1].includes(duel.first) && list(duel.throws, 2 * SHOOTOUTS, t => [0, 1].includes(t.player) && typeof t.hit === 'boolean' && Number.isFinite(t.miss) && Number.isFinite(t.off) && (!t.impact || impact(t.impact))) && [undefined, 0, 1].includes(duel.struck))) return false;
    if (leaping.length !== (state.phase === 'jumping' ? 1 : 0) || leaping.some(({ leap: l }) => !point(l.from) || !point(l.to) || !finite(l, ['age', 'duration', 'height']) || !(l.duration > 0) || !(l.building in state.buildings)) || leaping.length && !state.gorillas[state.turn].leap) return false;
    if (!list(state.topples, 200, t => finite(t, ['id', 'height', 'width', 'count', 'angle', 'duration', 'age', 'chain', 'player', 'cause']) && t.duration > 0 && point(t.pivot) && breeze(t.dir) && t.building in state.buildings && typeof t.landed === 'boolean' && list(t.cells, 32768, point))) return false;
    if (state.phase === 'flying' && (!state.shots.length || !finite(state.aim, ['x', 'y', 'z', 'heading', 'player']))) return false;
    if (state.phase === 'impact' && (!state.impacts.length || state.landed.length !== state.impacts.length)) return false;
    if (['impact', 'celebrating', 'roundOver', 'matchOver'].includes(state.phase) && !state.impact && !state.draw) return false;
    return !(!state.draw && ['celebrating', 'roundOver', 'matchOver'].includes(state.phase) && state.winner === null);
  }
  const api = { Game3D, CELL, SUN, ALOFT, LOB, DISTRICTS, PLACES, placeOf, sunPosition, launchVector, pointAt, occupied, cellIndex, facingHeading, cityBounds, openWater, windsockSites, windPose, propDistance, toppleAngle, leapPoint, SCENARIOS, RULES, LANDSCAPES };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Gorillas3D = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
