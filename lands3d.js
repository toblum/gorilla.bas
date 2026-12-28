/* Cities with a climate of their own: desert, jungle, mountains, polar ice and the volcano island. Colours, names on
   the houses, crowns of the landmarks, the country around and what grows there. Presentation only; the renderer hands
   over its tools once and asks here first whenever one of these cities is drawn. */
(function(root) {
  'use strict';
  const palettes = {
    desert: ['#dcb98a', '#c99566', '#e9d9b6', '#b97a55', '#d8a878'],
    jungle: ['#8fa58a', '#c9b98d', '#6f8f84', '#b98462', '#d8cfae'],
    alpine: ['#e6dcc6', '#b98a63', '#d3c3a2', '#8f9ca0', '#c7a07a'],
    arctic: ['#b5503f', '#5e87a0', '#d9b257', '#c9d2d4', '#5f7f78'],
    volcano: ['#e8d8bc', '#7fb0a8', '#d98f6a', '#8a7f7a', '#e2be72']
  };
  const shops = {
    desert: ['TEPPICHE', 'TEEHAUS', 'DATTELN', 'GEWÜRZE', 'KAMELVERLEIH', 'SONNENHÜTE', 'WASSERLADEN', 'LAMPEN & CO', 'KARAWANSEREI', 'FEIGENBAR', 'SANDALEN', 'EISBUDE'],
    jungle: ['GUMMISTIEFEL', 'ORCHIDEEN', 'KAKAOSTUBE', 'EXPEDITIONEN', 'HÄNGEMATTEN', 'MOSKITONETZE', 'PAPAGEI & CO', 'SAFTBAR', 'KANUVERLEIH', 'LIANENBAR', 'REGENSCHIRME', 'TROPENARZT'],
    alpine: ['SKIVERLEIH', 'KÄSEREI', 'BERGFÜHRER', 'HÜTTENSTUBE', 'KUCKUCKSUHREN', 'WANDERSCHUHE', 'ENZIANSTUBE', 'SCHLITTEN', 'BERGWACHT', 'ALMLADEN', 'HOLZSCHNITZER', 'WOLLSTUBE'],
    arctic: ['PELZE & PARKAS', 'HEISSE SUPPE', 'SCHLITTENHUNDE', 'THERMOSKANNEN', 'FISCHBUDE', 'EISANGLER', 'SAUNA', 'HANDSCHUHE', 'FUNKSTATION', 'WAFFELSTUBE', 'SCHNEEKETTEN', 'GRAUPENEINTOPF'],
    volcano: ['LAVALAMPEN', 'SURFSHOP', 'KOKOSBAR', 'BIMSSTEIN', 'FEUERSTELLE', 'TAUCHSCHULE', 'HEISSE STEINE', 'BLUMENKETTEN', 'STRANDBAR', 'ASCHENBECHER', 'THERMALBAD', 'FLUCHTWEGE']
  };
  const houses = {
    desert: ['HOTEL OASE', 'BASAR', 'WASSERWERK', 'FATA MORGANA'], jungle: ['HOTEL LIANE', 'TROPENBANK', 'PEGELSTAND', 'KAUTSCHUK'],
    alpine: ['BERGHOTEL', 'GIPFELBAHN', 'WETTERAMT', 'KURHAUS'], arctic: ['POLARHOTEL', 'HEIZWERK', 'FORSCHUNG', 'EISHOTEL'], volcano: ['HOTEL KRATER', 'ERDBEBENAMT', 'THERMEN', 'INSELRADIO']
  };
  const towers = {
    desert: ['sandstone', 'gilded', 'brickwork', 'grid'], jungle: ['garden', 'terraces', 'ribbon', 'sandstone'], alpine: ['brickwork', 'sandstone', 'grid', 'terraces'],
    arctic: ['braced', 'core', 'truss', 'curtain', 'grid'], volcano: ['terraces', 'white', 'grid', 'sandstone']
  };
  // Colour of the landmark's walls, first and second.
  const walls = { desert: ['#e3c79a', '#cf9f6e'], jungle: ['#a9a78c', '#b39b74'], alpine: ['#eadfca', '#a87a55'], arctic: ['#d8dfe0', '#b9584a'], volcano: ['#8d817a', '#e6ddc9'] };
  // Streets and plots of these cities: paving, lawn, planting beds, subsoil.
  const grounds = {
    desert: { paving: '#d3bd93', lawn: ['#d9bf8d', '#cfb27e'], bed: ['#cdb27c', '#a9ad72'], soil: '#cdb283', path: '#e6d3a8' },
    jungle: { paving: '#a9a78f', lawn: ['#5f7f4c', '#6b8a50'], bed: ['#5d7f4a', '#77945a'], soil: '#7d8a63', path: '#a08a63' },
    alpine: { paving: '#b5b0a2', lawn: ['#83a065', '#91ab6e'], bed: ['#7f9c62', '#97ae78'], soil: '#98a184', path: '#c2b596' },
    arctic: { paving: '#b9bfc0', lawn: ['#cfd9dc', '#c3d0d5'], bed: ['#c6d2d6', '#b7c6cc'], soil: '#aab5b8', path: '#dfe6e8' },
    volcano: { paving: '#a79f95', lawn: ['#7f9d62', '#8ca86c'], bed: ['#7f9b62', '#94a872'], soil: '#8f8f7a', path: '#b59f84' }
  };
  /* What surrounds the city; read by the landscape like its own five. `ways`: hedges and field lanes grow here.
     `roof`: how the houses of the suburbs are built. `water`: deep and shallow. */
  const lands = {
    desert: { far: 340, woods: [], ways: false, homes: 84, lane: '#c2a673', build: 'mud', crops: ['#8fa85a', '#a7b465', '#7f9a50', '#c2b268', '#97a95c'], base: '#b5b06c', water: [[.16, .40, .44], [.46, .64, .52]] },
    jungle: { far: 240, woods: [0, 1, 2, 3, 4, 5, 6, 7, 8], ways: false, homes: 52, lane: '#8f7a54', build: 'stilt', crops: ['#5f8a4c', '#6f9553'], base: '#5c8149', water: [[.25, .33, .19], [.50, .46, .25]] },
    glacier: { woods: [], ways: false, homes: 70, lane: '#b9c6cb', build: 'hut', crops: ['#dfe8ec', '#cfdce2'], base: '#dfe8ec', water: [[.10, .27, .38], [.44, .66, .72]] }
  };
  /* Light and air: factors on daylight, colour of the haze, extra mist. `snow` lies whatever the weather. */
  const climates = {
    desert: { ambient: [1.05, .99, .90], direct: [1.10, 1.02, .88], fog: [.90, .80, .64], haze: .45, mist: .00006 },
    jungle: { ambient: [.94, 1.02, .93], direct: [.98, 1, .88], fog: [.74, .84, .74], haze: .5, mist: .0004 },
    glacier: { ambient: [.94, 1, 1.09], direct: [.95, 1, 1.08], fog: [.80, .89, .97], haze: .4, mist: .00008, snow: 1 }
  };

  function create(kit) {
    const { MAT, rgb, shade, blend, clamp, norm, hash, smoothstep, noise2, patch, ridges, directions } = kit;
    const TAU = Math.PI * 2, polar = (x, z, a, r) => [x + Math.cos(a) * r, z + Math.sin(a) * r];
    // Wind-blown sand: long crests, gentle on one side and steep on the other.
    const crest = (t, soft) => { t -= Math.floor(t); return t < soft ? smoothstep(t / soft) : 1 - smoothstep((t - soft) / (1 - soft)); };
    const dunes = (x, z) => { const w = noise2(x * 1.1, z * 1.1), a = x * .0052 + z * .0019 + w * 1.5, b = x * .0131 - z * .0042 + w * 2.6; return .78 * crest(a, .72) * (.45 + .75 * noise2(z * 1.4, x * 1.2)) + .16 * crest(b, .7); };

    /* ---- Height and colour of the ground ---- */
    const height = {
      desert: (l, x, z, d) => smoothstep((d - 120) / 420) * (3 + 58 * dunes(x, z)) + smoothstep((d - 700) / 1100) * 120 * dunes(x * .55 + 300, z * .55 + 900),
      jungle: (l, x, z, d) => smoothstep(d / 420) * (8 + 58 * noise2(x, z)) + smoothstep((d - 420) / 1000) * (30 + 210 * noise2(x * .8 + 700, z * .8) ** 1.6),
      glacier: (l, x, z, d) => smoothstep(d / 460) * (5 + 26 * noise2(x * .8, z * .8)) + smoothstep((d - 520) / 1200) * 470 * ridges(x * .0011 + l.seed, z * .0011)
    };
    const opposite = {
      desert: (l, x, z, over) => smoothstep((over - 90) / 420) * (6 + 62 * dunes(x + 900, z)),
      jungle: (l, x, z, over) => smoothstep((over - 20) / 420) * (14 + 74 * noise2(x * 1.2 + 90, z)) + smoothstep((over - 500) / 1200) * 170 * noise2(x * .7, z * .7) ** 1.5
    };
    const tint = {
      desert(l, x, z, y, n, edge) {
        const w = noise2(x * 2.3 + 80, z * 2.1), sand = blend('#e2c48d', '#d2a66c', clamp((1 - n[1]) * 5 + w * .5 - .1, 0, 1)), green = blend('#93a85c', '#7c974e', w);
        return blend(blend('#b9a878', green, smoothstep((edge - 8) / 14)), sand, smoothstep((edge - 88 - w * 70) / 46));
      },
      jungle: (l, x, z, y, n, edge) => blend('#a3946a', blend('#557c45', '#3f6539', noise2(x * 2.3 + 80, z * 2.1)), smoothstep((edge - 14) / 26)),
      glacier(l, x, z, y, n, edge) {
        const steep = 1 - smoothstep((n[1] - .60) / .24), ice = blend('#e9f0f4', '#cfdfe8', noise2(x * 2.3 + 80, z * 2.1));
        return blend('#a9c6d4', blend(ice, '#6b7780', steep * smoothstep((y - 60) / 80)), smoothstep((edge - 4) / 22));
      }
    };
    // How much of the painted fields shows: only along the river of the desert.
    const tilled = { desert: (l, x, z) => 1 - smoothstep((l.inland(x, z) - 96) / 60), jungle: () => 0, glacier: () => 0 };

    /* ---- What grows ---- */
    const fern = (m, x, y, z, k, tone) => { m.surface(MAT.leaf, 2); for (let i = 0; i < 6; i++) { const a = i * 1.047 + x, c = Math.cos(a), s = Math.sin(a), p = (d, w, h) => [x + (c * d - s * w) * k, y + h * k, z + (s * d + c * w) * k]; m.quad(p(0, -.5, 0), p(3.4, -1.5, 2.6), p(3.4, 1.5, 2.6), p(0, .5, 0), tone, norm([c * -.4, .9, s * -.4]), { uv: [[0, 3.5], [5, 2.5], [5, 5.5], [0, 4.5]] }); m.quad(p(3.4, -1.5, 2.6), p(6.4, -.4, .9), p(6.4, .4, .9), p(3.4, 1.5, 2.6), tone, norm([c * .5, .85, s * .5]), { uv: [[5, 2.5], [11, 3.6], [11, 4.4], [5, 5.5]] }); } m.surface(MAT.matte); };
    // Jungle giants: straight trunk on buttress roots, a wide flat crown, lianas hanging from it.
    const giant = (l, x, z, k, y) => {
      const m = l.m, h = hash(x * 3.1 + z * 1.7), q = hash(z * 2.1 - x), t = h * TAU, low = shade(['#3f6b39', '#4b7a3c', '#356441'][Math.floor(q * 3)], .92), high = shade(['#77a353', '#8ab45a', '#64975a'][Math.floor(q * 3)], 1);
      m.surface(MAT.matte); m.cylinder(x, y, z, 1.7 * k, .85 * k, 13 * k, '#7a674f', 5, false); if (k > .6) for (let i = 0; i < 3; i++) { const [X, Z] = polar(x, z, t + i * 2.09, 3.2 * k); m.line([X, y, Z], [x, y + 5 * k, z], 1.1 * k, '#6d5b46', .5 * k); }
      m.surface(MAT.leaf, 1); m.lump(x, y + 16.6 * k, z, 6.4 * k, 3.4 * k, 6.2 * k, low, high, 7, 3); for (let i = 0; i < 3; i++) { const [X, Z] = polar(x, z, t + i * 2.09 + .5, 5.2 * k); m.lump(X, y + (13.4 + i * .8) * k, Z, 5 * k, 2.6 * k, 5 * k, low, high, 6, 3); }
      if (k > .7) for (let i = 0; i < 3; i++) { const [X, Z] = polar(x, z, t + i * 1.9, 6.4 * k); m.line([X, y + 12.6 * k, Z], [X + 1, y + (3 + 4 * hash(i + x)) * k, Z], .28, '#6f8a4a', .16); } m.surface(MAT.matte);
    };
    // A palm of the open country: the same outline as those in the streets with a third of their faces.
    const frond = (l, x, z, k, y) => {
      const m = l.m, h = hash(x * 1.7 + z * .9), X = x + (h - .5) * 6 * k, Y = y + 19 * k; m.surface(MAT.matte); m.line([x, y - 1, z], [X, Y, z], 1.9 * k, '#86704f', 1.2 * k); m.surface(MAT.leaf, 2);
      for (let i = 0; i < 7; i++) { const a = i * TAU / 7 + h * 6, c = Math.cos(a), s = Math.sin(a), up = i % 2 ? 1.4 : -.3, p = (d, w, e) => [X + (c * d - s * w) * k, Y + e * k, z + (s * d + c * w) * k], tone = i % 2 ? '#7da05c' : '#648a55'; for (const [d0, w0, h0, d1, w1, h1] of [[0, .7, 0, 5.4, 2.5, 2 + up], [5.4, 2.5, 2 + up, 10.4, .6, -3.4 + up]]) m.quad(p(d0, -w0, h0), p(d1, -w1, h1), p(d1, w1, h1), p(d0, w0, h0), tone, norm([c * .3, .9, s * .3]), { uv: [[d0, 4 - w0], [d1, 4 - w1], [d1, 4 + w1], [d0, 4 + w0]] }); } m.surface(MAT.matte);
    };
    const acacia = (l, x, z, k, y) => {
      const m = l.m, h = hash(x * 3.1 + z * 1.7), a = h * TAU; m.surface(MAT.matte); m.line([x, y, z], [x + .8 * k, y + 6 * k, z], 1.5 * k, '#80684c', 1.1 * k); const at = [0, 1, 2].map(i => polar(x + .8 * k, z, a + i * 2.09, 4.6 * k));
      for (const [X, Z] of at) m.line([x + .8 * k, y + 6 * k, z], [X, y + 11 * k, Z], .8 * k, '#80684c', .4 * k); m.surface(MAT.leaf, 1); for (const [X, Z] of [...at, [x + .8 * k, z]]) m.lump(X, y + 11.8 * k, Z, 5 * k, 1.4 * k, 5 * k, '#74864a', '#a3b065', 6, 3); m.surface(MAT.matte);
    };
    // A tree in the streets and parks of the city. Returns false where the usual ones grow.
    const tree = {
      desert(l, x, z, k, tone, y) { if (tone % 3 === 2) acacia(l, x, z, k, y); else l.palm(x, z, .62 + k * .5, y); return true; },
      jungle(l, x, z, k, tone, y) { if (tone % 4 === 3) l.palm(x, z, .5 + k * .5, y); else giant(l, x, z, k * (.86 + .3 * hash(x + z)), y); return true; }
    };
    // In the mountains spruces, birches and pines, on the ice only small spruces.
    const kinds = { alpine: [5, 1, 5, 6, 5, 4, 5], arctic: [5, 5, 5, 5, 5, 5, 5] };
    // Trees of the open country, where hundreds stand together.
    const wild = {
      desert(l, x, z, r) { const y = l.ground(x, z), h = hash(x * 1.3 + z * .7); if (h > .5) frond(l, x, z, .8 + h * .5, y - .5); else { l.m.surface(MAT.leaf, 1); l.m.lump(x, y + 1.4, z, 2 + r * .24, 2, 2 + r * .2, '#7d8a4c', '#a9ab66', 5, 3); l.m.surface(MAT.matte); } return true; },
      glacier: () => true
    };
    const conifer = { glacier: true };

    /* ---- Houses of the suburbs, modelled once each ---- */
    const dwell = {
      mud(m, k) {
        const wall = ['#dcbc8c', '#cfa26f', '#e6d2a6', '#c48f62', '#d9b183'][k % 5], w = 12 + k % 3 * 3, d = 10 + k % 2 * 3, h = 7 + k % 4; m.surface(MAT.matte); m.box(-w / 2, -3, -d / 2, w, h + 3, d, wall); m.box(-w / 2 - .6, h - .9, -d / 2 - .6, w + 1.2, 1.7, d + 1.2, shade(wall, 1.06), 31); m.box(-w / 2 + .5, h + .82, -d / 2 + .5, w - 1, .02, d - 1, shade(wall, .8), 16);
        if (k % 3 === 0) { m.box(-w / 2 + 1, h, -d / 2 + 1, w * .48, 6, d - 2, shade(wall, .97)); } if (k % 3 === 1) { m.surface(MAT.tile); m.blob(0, h, 0, 4.4, 4.6, 4.4, '#efe2c4', 7, 4); m.surface(MAT.matte); } 
        if (k % 2) { m.box(w / 2, 5.6, -d / 2 + 1, 6, .4, d - 2, ['#c8694a', '#e8ddc0', '#4f8480'][k % 3], 63); for (const z of [-d / 2 + 1.2, d / 2 - 1.6]) m.box(w / 2 + 5.4, -3, z, .5, 8.8, .5, '#7d5f43', 15); }
        m.surface(MAT.lamp); m.box(-1.2, 0, d / 2, 2.4, 4.4, .15, '#d79f5e', 1); for (const x of [-w / 2 + 2, w / 2 - 3.4]) m.box(x, 3, d / 2, 1.4, 2.2, .15, '#e8b878', 1);
      },
      stilt(m, k) {
        const wood = ['#a5825a', '#8f6f4d', '#b7935f', '#7f6a52'][k % 4], w = 12 + k % 3 * 2.4, d = 10 + k % 2 * 2; m.surface(MAT.matte); for (const x of [-w / 2 + .6, w / 2 - 1.2]) for (const z of [-d / 2 + .6, d / 2 - 1.2]) m.box(x, -3, z, .7, 7.4, .7, '#5f4c39', 13);
        m.box(-w / 2 - 1.6, 4, -d / 2 - 1.4, w + 3.2, .6, d + 4.6, '#92744f', 63); m.box(-w / 2, 4.6, -d / 2, w, 5.4, d, wood); m.surface(MAT.leaf, 0); m.frustum(-w / 2 - 2.2, 9.6, -d / 2 - 2.2, w + 4.4, 6.4, d + 4.4, 5.6, k % 2 ? '#b59a5e' : '#9d8450', d / 2 + 1.6); m.surface(MAT.matte);
        m.line([w / 2 + 1, 4.4, d / 2 + 2.6], [w / 2 + 3.4, -2, d / 2 + 6], .5, wood); m.surface(MAT.lamp); m.box(-1.2, 4.7, d / 2, 2.4, 4, .15, '#e0a45c', 1); for (const x of [-w / 2 + 1.6, w / 2 - 3.4]) m.box(x, 6.4, d / 2, 1.8, 1.8, .15, '#ffd08a', 1);
      },
      hut(m, k) {
        const wall = ['#b5463a', '#3f6f8a', '#d9a63f', '#4f7a6a', '#c8d2d4'][k % 5]; m.surface(MAT.matte); if (k % 5 === 4) { m.surface(MAT.metal); for (const x of [-7, 1]) m.box(x, -2, -4, 7.6, 8, 8, x < 0 ? '#c8d2d4' : '#d0703f'); m.cylinder(4.6, 6, 0, 2, 2, 3, '#8d9890', 8); }
        else { const w = 13 + k % 3 * 2, d = 9; m.box(-w / 2, -3, -d / 2, w, 10, d, wall); m.surface(MAT.tile); m.frustum(-w / 2 - .8, 7, -d / 2 - .8, w + 1.6, 6.4, d + 1.6, 0, '#5b666c', d / 2 + .7); m.surface(MAT.matte); m.box(w / 2 - 3.4, 9, -1, 1.6, 6, 1.6, '#4a5559', 15); for (const x of [-w / 2, w / 2 - .5]) m.box(x, -3, d / 2 - .4, .6, 10, .6, '#eef2f0', 15); }
        m.surface(MAT.lamp); for (const x of [-4.4, 1.8]) m.box(x, 2.4, k % 5 === 4 ? 4 : 4.5, 2.4, 2.2, .15, '#ffd08a', 1);
      }
    };

    /* ---- What tells the country from every other ---- */
    const pyramid = (m, x, y, z, w, h, color, step) => { m.surface(MAT.land); const n = step || 1; for (let i = 0; i < n; i++) { const a = w * (1 - i / n), b = step ? a - w / n * .12 : 0, q = (p, k) => { const t = Math.PI / 4 + k * Math.PI / 2, r = p * Math.SQRT1_2; return [x + Math.cos(t) * r, z + Math.sin(t) * r]; }; for (let k = 0; k < 4; k++) { const [ax, az] = q(a, k), [bx, bz] = q(a, k + 1), [cx, cz] = q(b, k + 1), [dx, dz] = q(b, k), t = (k + 1) * Math.PI / 2, Y = y + h * i / n, T = y + h * (i + 1) / n, c = shade(color, .94 + .1 * hash(i + k)); m.quad([bx, Y, bz], [ax, Y, az], [dx, T, dz], [cx, T, cz], c, norm([Math.cos(t), step ? .1 : .7, Math.sin(t)]), { ao: [0, 0, 0, 0] }); if (step) m.quad([dx, T, dz], [q(w * (1 - (i + 1) / n), k)[0], T, q(w * (1 - (i + 1) / n), k)[1]], [q(w * (1 - (i + 1) / n), k + 1)[0], T, q(w * (1 - (i + 1) / n), k + 1)[1]], [cx, T, cz], shade(c, 1.1), [0, 1, 0], { ao: [0, 0, 0, 0] }); } } m.surface(MAT.matte); };
    // Splintered block of ice: a few facets around a tilted axis.
    const berg = (m, x, z, r, h, i) => { m.surface(MAT.matte); const n = 7, ring = (k, y) => Array.from({ length: n }, (_, j) => { const a = j * TAU / n + i, q = r * k * (.72 + .5 * hash(i * 7 + j * 3 + k * 11)); return [x + Math.cos(a) * q, y + h * .14 * hash(i + j * 5 + k) * k, z + Math.sin(a) * q]; }), a = ring(1, -4), b = ring(.86, h * .34), c = ring(.42, h * .78), top = [x + r * .1, h, z]; for (let j = 0; j < n; j++) { const k = (j + 1) % n; m.quad(a[k], a[j], b[j], b[k], blend('#8fc0d4', '#dcecf2', hash(i + j))); m.quad(b[k], b[j], c[j], c[k], blend('#b9d8e4', '#f4fafc', hash(i * 3 + j))); m.triangle(c[k], c[j], top, '#f6fbfd'); } };
    const landmarks = {
      desert(l, bank, near) {
        const { m, bounds: { left, right, back, front } } = l;
        // Three pyramids and a reclining ape of stone across the river, an oasis village on the near side.
        for (const [dx, out, w, h] of [[-360, 330, 270, 168], [-60, 430, 330, 208], [250, 360, 190, 118], [360, 300, 84, 50]]) { const x = l.middle + dx, z = l.farShore(x) + out; pyramid(m, x, l.height(x, z) - 6, z, w, h, '#dcb983'); }
        { const x = l.middle + 90, z = l.farShore(x) + 200, y = l.height(x, z) - 2, s = '#d2aa72', d = '#b98f5c'; m.surface(MAT.matte); m.box(x - 40, y, z - 13, 70, 17, 26, s); m.lump(x - 34, y + 13, z, 17, 13, 15, d, s, 9, 5); for (const e of [-9, 5]) m.box(x + 26, y, z + e, 34, 7, 6, s); m.lump(x + 24, y + 22, z, 14, 16, 13, d, s, 10, 6); m.lump(x + 26, y + 42, z, 10, 11, 10, d, s, 10, 6); m.lump(x + 34, y + 39, z, 5, 5, 6.4, d, shade(s, 1.08), 8, 4); for (const e of [-4, 4]) { m.blob(x + 35, y + 45.4, z + e, 1.2, 1.4, 1.4, '#6d5135', 6, 4); m.blob(x + 25, y + 43, z + e * 2.7, 2, 3, 1.4, d, 6, 4); } }
        bank(46, -1500, 1500, 60, (x, z, i, h) => i % 6 ? frond(l, x, z, 1 + h * .7, l.ground(x, z)) : l.cottage(x, z, h * TAU, i)); bank(30, -900, 900, 420, (x, z, i, h) => { const y = l.ground(x, z); m.surface(MAT.matte); m.lump(x, y, z, 5 + h * 11, 3 + h * 8, 5 + h * 8, '#a9784c', '#d3a36a', 6, 3); });
        for (let i = 0; i < 44; i++) { const a = i * 2.4, r = .9 + .35 * hash(i), x = l.pond.x + Math.cos(a) * l.pond.rx * r * 1.2, z = l.pond.z + Math.sin(a) * l.pond.rz * r * 1.3; if (!l.city(x, z, 24) && Math.hypot((x - l.pond.x) / l.pond.rx, (z - l.pond.z) / l.pond.rz) > 1.04 && z < front - 40) frond(l, x, z, .9 + hash(i * 3) * .6, l.ground(x, z)); }
        for (let i = 0; i < 90; i++) { const x = left - 900 + hash(i * 3.1) * (right - left + 1800), z = back - 60 - hash(i * 5.7) * 1100; if (near(x, z) || l.city(x, z, 40)) continue; const y = l.ground(x, z), h = hash(i * 1.9); m.surface(h > .45 ? MAT.leaf : MAT.matte, 1); m.lump(x, y + .6, z, 2 + h * 4, 1.4 + h * 2, 2 + h * 3, h > .45 ? '#7d8a4c' : '#a9784c', h > .45 ? '#aeb06a' : '#d3a36a', 5, 3); } m.surface(MAT.matte);
        // Buttes with level tops on the horizon.
        for (const [x, z, r, h] of [[left - 700, back - 900, 120, 170], [left - 380, back - 1240, 90, 210], [right + 640, back - 1050, 140, 190], [l.north + 220, back - 1500, 170, 230]]) { const y = l.ground(x, z) - 20; m.surface(MAT.land); for (let j = 0; j < 4; j++) { const r0 = r * [1.5, 1.05, .96, .92][j], r1 = r * [1.05, .96, .92, .9][j], y0 = y + h * [0, .34, .62, .84][j], y1 = y + h * [.34, .62, .84, 1][j]; for (let i = 0; i < 12; i++) { const at = (k, q, Y) => { const a = k * TAU / 12, w = q * (.86 + .28 * hash((k % 12) * 3 + x)); return [x + Math.cos(a) * w, Y, z + Math.sin(a) * w]; }, a = (i + .5) * TAU / 12; m.quad(at(i + 1, r0, y0), at(i, r0, y0), at(i, r1, y1), at(i + 1, r1, y1), ['#cf9a63', '#b9744b', '#cc8c5c', '#a9643f'][j], norm([Math.cos(a), j ? .15 : .7, Math.sin(a)]), { ao: [0, 0, 0, 0] }); if (j === 3) m.triangle([x, y1, z], at(i + 1, r1, y1), at(i, r1, y1), '#d8ac74', [0, 1, 0]); } } } m.surface(MAT.matte);
      },
      jungle(l, bank, near) {
        const { m, bounds: { left, right, back, front } } = l, free = clamp((604000 - l.built - m.count) / 60000, .25, 1), seen = (x, z) => { const y = l.ground(x, z); return y; };
        // Closed forest on both banks: rounded crowns in several greens, single giants above them.
        const greens = [['#3c6636', '#6c9a4b'], ['#44713a', '#83aa52'], ['#2f5c3c', '#5b8f55'], ['#54793a', '#9ab457']], crown = (x, z, r, h, i) => { const [a, b] = greens[Math.floor(hash(i * 1.7) * 4)]; m.surface(MAT.leaf, 0); m.lump(x, seen(x, z) + h * .5, z, r, h * .62, r, a, b, 5, 3); };
        const total = Math.round(1500 * free); for (let i = 0; i < total; i++) { const a = -Math.PI * hash(i * 3.3 + l.seed), q = hash(i * 5.9), r = 90 + 1100 * q ** 1.5, x = l.middle + Math.cos(a) * (r + (right - left) * .5), z = (back + front) / 2 + Math.sin(a) * (r + (front - back) * .5); if (near(x, z) || l.city(x, z, 34) || r < 420 && l.yards.some(p => (p[0] - x) ** 2 + (p[1] - z) ** 2 < 480)) continue; crown(x, z, 13 + 9 * hash(i) + q * 14, 24 + 16 * hash(i * 7) + q * 12, i); }
        bank(Math.round(420 * free), -1600, 1600, 560, (x, z, i, h) => crown(x, z, 14 + h * 12, 26 + h * 18, i)); bank(12, -800, 800, 8, (x, z, i, h) => frond(l, x, z, 1.1 + h * .5, l.ground(x, z)));
        for (let i = 0; i < 26 * free; i++) { const x = left - 340 + hash(i * 3.7) * (right - left + 680), z = back - 50 - hash(i * 7.1) * 260; if (!near(x, z) && !l.city(x, z, 40)) giant(l, x, z, 1.9 + hash(i) * .7, l.ground(x, z) - 1); } m.surface(MAT.matte);
        // A stepped temple rises out of the leaves behind the city, a smaller one across the river.
        const temple = (x, z, w, turn) => { const y = l.ground(x, z) - 8; pyramid(m, x, y, z, w, w * .56, '#a7a488', 6); m.surface(MAT.matte); m.box(x - w * .12, y + w * .56, z - w * .09, w * .24, w * .13, w * .18, '#98967c'); m.box(x - w * .14, y + w * .69, z - w * .11, w * .28, w * .03, w * .22, '#b5b297'); m.lamp(x - w * .03, y + w * .57, z + turn * w * .09 - .2, w * .06, w * .09, .5, '#ffb760'); for (let i = 0; i < 6; i++) { const k = (i + .5) / 6; m.box(x - w * .07, y + w * .56 * i / 6, z + turn * (w / 2 * (1 - k)) - w * .06, w * .14, w * .093, w * .12, '#c0bca0', 31); } m.surface(MAT.leaf, 1); for (let i = 0; i < 12; i++) { const a = i * 2.4, q = w * (.28 + .3 * hash(i)); m.lump(x + Math.cos(a) * q, y + w * .05 + (w * .5 - q * .8) * .6, z + Math.sin(a) * q, 7, 5, 7, '#3c6636', '#7ba24e', 5, 3); } m.surface(MAT.matte); };
        temple(l.north + 240, back - 330, 190, 1); { const x = l.middle - 320; temple(x, l.farShore(x) + 210, 130, -1); }
      },
      glacier(l, bank, near) {
        const { m, bounds: { left, right, back, front, shore } } = l;
        // Pack ice in the bay, icebergs behind it, a research station and drilling rig on the plateau.
        for (let i = 0; i < 90; i++) { const x = l.middle - 1300 + 2600 * hash(i * 3.3 + l.seed), out = 70 + 900 * hash(i * 5.1) ** 1.4, z = shore + 44 + out, r = 7 + 26 * hash(i * 7.7), n = 6; if (Math.abs(x - l.pierX) < 60 && out < 160) continue; const p = j => { const a = j * TAU / n + i, q = r * (.7 + .5 * hash(i * 3 + (j % n) * 5)); return [x + Math.cos(a) * q, z + Math.sin(a) * q]; }; m.surface(MAT.matte); for (let j = 0; j < n; j++) { const [ax, az] = p(j), [bx, bz] = p(j + 1), a = (j + .5) * TAU / n + i; m.triangle([x, -.5, z], [bx, -.7, bz], [ax, -.7, az], '#eef5f8', [0, 1, 0]); m.quad([bx, -3, bz], [ax, -3, az], [ax, -.7, az], [bx, -.7, bz], '#9cc6d6', [Math.cos(a), .2, Math.sin(a)]); } }
        for (let i = 0; i < 13; i++) { const x = l.middle - 1150 + 2300 * (i + hash(i + l.seed)) / 13, z = shore + 330 + 620 * hash(i * 3.7), s = 34 + 60 * hash(i * 2.1); berg(m, x, z, s, s * (.8 + .7 * hash(i * 9.1)), i + 1); }
        for (const [dx, dz] of [[-300, -150], [330, -230]]) { const x = dx < 0 ? left + dx : right + dx, z = back + dz, y = l.ground(x, z); m.surface(MAT.matte); m.blob(x, y, z, 24, 21, 24, '#eef2f2', 12, 8); m.surface(MAT.metal); for (let i = 0; i < 3; i++) { m.box(x + 34 + i * 30, y + 5, z - 8, 24, 11, 14, ['#b5463a', '#d9a63f', '#3f6f8a'][i]); for (const a of [2, 20]) for (const b of [-6, 3]) m.box(x + 34 + i * 30 + a, y - 6, z + b, 1.2, 11, 1.2, '#59686a', 15); m.lamp(x + 38 + i * 30, y + 9, z + 6, 14, 3, .3, '#ffd08a'); } m.line([x + 30, y, z + 24], [x + 30, y + 46, z + 24], .9, '#c4523f', .5); m.surface(MAT.beacon, 3); m.blob(x + 30, y + 47, z + 24, 1, 1, 1, '#ff5a43', 6, 4); m.surface(MAT.matte); }
        // Snow drifts and blocks of old ice between the houses and the mountains.
        for (let i = 0; i < 70; i++) { const x = left - 760 + hash(i * 3.1) * (right - left + 1520), z = back - 70 - hash(i * 5.7) * 700; if (near(x, z) || l.city(x, z, 40)) continue; const h = hash(i * 1.9), y = l.ground(x, z); if (h > .72) { m.surface(MAT.matte); m.shard(x, y + 2, z, 9 + h * 8, 9 + h * 12, 5, h * 40, .3 * h, .4, { color: '#c3e0ea', back: '#a9d0de', core: '#9cc6d6', rough: .5, soot: 0 }); } else { m.surface(MAT.matte); m.lump(x, y, z, 8 + h * 14, 2 + h * 4, 6 + h * 9, '#d2e0e8', '#f6fafc', 7, 3); } } m.surface(MAT.matte);
      }
    };

    /* ---- Volcano ----
       A mesh of its own, because the grid of the country is far too coarse for it: rings around the crater whose spokes
       swing a little to the side. Every stream of lava is one column of that mesh, sunk between two crusted banks, so it
       cannot float above the slope. */
    const FLOWS = [[1.25, .97, 1], [2.05, .66, .8], [.42, .8, .7], [4.0, .52, .7]];
    const slope = v => { const s = v.seed || 0; return (q, a) => a + (.16 * Math.sin(q * 9 + s) + .05 * Math.sin(q * 23 + s * 2)) * smoothstep((q - .12) / .2); };
    // Where a stream runs, for the glow above it: list of points from the rim down.
    const flow = (l, index) => { const v = l.volcano, [a0, end] = FLOWS[index], bend = slope({ seed: l.seed }), out = []; for (let k = 0; k <= 16; k++) { const q = .17 + (end - .17) * k / 16, a = bend(q, a0), r = q * v.r, x = v.x + Math.cos(a) * r, z = v.z + Math.sin(a) * r; out.push([x, l.height(x, z), z]); } return out; };
    // How far the coarse grid has to give way under it.
    const under = (l, x, z) => { const v = l.volcano; return 30 * smoothstep((1.13 - Math.hypot(x - v.x, z - v.z) / v.r) / .2); };
    function volcano(l) {
      const { m, volcano: v } = l, bend = slope({ seed: l.seed }), rings = [0, .05, .085, .115, .15, .18, .205, .23, .26, .3, .34, .385, .43, .48, .53, .58, .63, .68, .73, .78, .83, .88, .93, .98, 1.03, 1.08, 1.12];
      // Columns: bank, lava, bank for every stream, plain rock between.
      const columns = []; const sorted = FLOWS.map((f, i) => [...f, i]).sort((a, b) => a[0] - b[0]);
      sorted.forEach(([a, end, wide, i], k) => { columns.push({ a, side: -2, i }, { a, side: -1, i }, { a, side: 1, i }, { a, side: 2, i }); const next = sorted[(k + 1) % sorted.length][0] + (k === sorted.length - 1 ? TAU : 0), gap = next - a, n = Math.max(2, Math.round(gap / .19)); for (let j = 1; j < n; j++) columns.push({ a: a + gap * j / n, side: 0, i: -1 }); });
      const width = (q, i) => { const [, end, wide] = FLOWS[i]; return Math.max(.2, wide * (4.2 + 4.6 * smoothstep((q - .2) / .7) + 1.2 * Math.sin(q * 31 + i)) * (1 - smoothstep((q - end + .07) / .07) * .9)); };
      const spot = (c, q) => { const r = Math.max(.01, q * v.r); let a = bend(q, c.a); if (c.side) a += Math.sign(c.side) * (width(q, c.i) + (Math.abs(c.side) > 1 ? 4.6 : 0)) / Math.max(r, 24); return [v.x + Math.cos(a) * r, v.z + Math.sin(a) * r, a]; };
      const grid = rings.map((q, j) => columns.map(c => {
        const [x, z, a] = spot(c, q), run = c.i >= 0 && q > .16 && q < FLOWS[c.i][1], gully = c.side ? 0 : 7 * Math.sin(a * 13 + l.seed) * smoothstep((q - .2) / .15) * (1 - smoothstep((q - .7) / .3)); let y = l.height(x, z) + .3 + gully;
        if (run) y += Math.abs(c.side) > 1 ? 2.4 : -1.6; if (j === rings.length - 1) y -= 9; return [x, y, z];
      }));
      const at = (j, i) => grid[clamp(j, 0, rings.length - 1)][(i + columns.length) % columns.length], normals = grid.map((row, j) => row.map((p, i) => { const a = at(j - 1, i), b = at(j + 1, i), c = at(j, i - 1), d = at(j, i + 1), u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], w = [d[0] - c[0], d[1] - c[1], d[2] - c[2]], n = norm([w[1] * u[2] - w[2] * u[1], w[2] * u[0] - w[0] * u[2], w[0] * u[1] - w[1] * u[0]]); return j === 0 || !Number.isFinite(n[0]) ? [0, 1, 0] : n[1] < 0 ? n.map(e => -e) : n; }));
      const tone = grid.map((row, j) => row.map((p, i) => { const q = rings[j], w = noise2(p[0] * 2.3 + 80, p[2] * 2.1), grain = patch(p[0] * .06, p[2] * .06); let c = blend('#6e9558', '#5c7d4c', w); c = blend(c, '#6b6052', smoothstep((p[1] - 52 + w * 46) / 40)); c = blend(c, blend('#4d4542', '#6a5b54', grain), smoothstep((p[1] - 118 + w * 40) / 60)); if (q < .19) c = blend('#5a3a34', '#7d4a3a', grain); if (columns[i].i >= 0 && q > .15 && q < FLOWS[columns[i].i][1]) c = blend(c, '#332b2a', .85); return c; }));
      for (let j = 0; j < rings.length - 1; j++) for (let i = 0; i < columns.length; i++) {
        const k = (i + 1) % columns.length, c = columns[i], q = (rings[j] + rings[j + 1]) / 2, molten = c.side === -1 && q > .165 && q < FLOWS[c.i][1];
        const p = [grid[j][i], grid[j][k], grid[j + 1][k], grid[j + 1][i]], n = [normals[j][i], normals[j][k], normals[j + 1][k], normals[j + 1][i]];
        if (molten) { const heat = r => { const e = clamp((r - .17) / (FLOWS[c.i][1] - .17), 0, 1); return blend(blend('#ffc45a', '#ff7a2c', smoothstep(e / .45)), '#a5301c', smoothstep((e - .5) / .5)); }; m.surface(MAT.neon, 0, 0); m.quad(...p, [heat(rings[j]), heat(rings[j]), heat(rings[j + 1]), heat(rings[j + 1])], n); }
        else { m.surface(MAT.land); m.quad(...p, [tone[j][i], tone[j][k], tone[j + 1][k], tone[j + 1][i]], n, { ao: [0, 0, 0, 0] }); }
      }
      // The lake in the crater.
      const y = l.height(v.x, v.z) + 7; m.surface(MAT.neon); for (let i = 0; i < 18; i++) { const p = k => { const a = k * TAU / 18; return [v.x + Math.cos(a) * v.r * .1, y, v.z + Math.sin(a) * v.r * .1]; }; m.quad([v.x, y, v.z], p(i + 1), p(i), [v.x, y, v.z], ['#ffd36a', '#ff8a34', '#ff8a34', '#ffd36a'].map(rgb), [0, 1, 0]); }
      m.surface(MAT.matte);
    }

    /* ---- Crowns of the landmarks ---- */
    const onion = (m, x, y, z, r, h, color, sides = 14) => { const rows = [[.72, 0], [.98, .16], [1, .3], [.86, .48], [.55, .66], [.24, .82], [.07, 1]]; for (let i = 0; i < rows.length - 1; i++) m.cylinder(x, y + rows[i][1] * h, z, rows[i][0] * r, rows[i + 1][0] * r, (rows[i + 1][1] - rows[i][1]) * h, i % 2 ? shade(color, .94) : color, sides, false); };
    const dial = (model, side, u, h, r) => { const { m, b } = model, n = directions[side], at = (a, q, o) => model.point(side, side === 0 ? b.nz - 1 : side === 2 ? b.nx - 1 : 0, u + Math.cos(a) * q, h + Math.sin(a) * q, o); for (const [q, c, o] of [[r + 1, '#6b4a34', .9], [r, '#f6efd9', 1.1]]) for (let i = 0; i < 18; i++) m.triangle(at(0, 0, o), at(i * TAU / 18, q, o), at((i + 1) * TAU / 18, q, o), c, n); for (const [a, q, w] of [[1.1, r * .76, .7], [2.7, r * .52, 1]]) m.line(at(0, 0, 1.4), at(a, q, 1.4), w, '#33393b'); for (let i = 0; i < 12; i++) m.line(at(i * TAU / 12, r * .8, 1.3), at(i * TAU / 12, r * .94, 1.3), .5, '#33393b'); };
    const crowns = {
      desert: [
        // Palace: ribbed golden onion dome on a drum of lit arches, four slim towers.
        model => {
          const { m, b, wall, trim } = model, y = b.height, x = b.x, z = b.z, W = b.width, D = b.depth, cx = x + W / 2, cz = z + D / 2; m.surface(MAT.matte); m.box(x - 1.6, y - 1, z - 1.6, W + 3.2, 2.6, D + 3.2, trim); for (let i = 0; i < 8; i++) for (const [a, c] of [[x - 1 + i * (W + .6) / 7.4, z - 1.6], [x - 1 + i * (W + .6) / 7.4, z + D + .4], [x - 1.6, z - 1 + i * (D + .6) / 7.4], [x + W + .4, z - 1 + i * (D + .6) / 7.4]]) m.frustum(a, y + 1.6, c, 2, 2.6, 1.3, .7, trim, .2);
          m.cylinder(cx, y + 1.6, cz, 12.6, 12.6, 9, wall, 16, false); for (let i = 0; i < 8; i++) { const [X, Z] = polar(cx, cz, i * TAU / 8 + .2, 12.2); m.lamp(X - 1, y + 3.4, Z - 1, 2, 4.6, 2, '#ffc97a'); const [P, Q] = polar(cx, cz, i * TAU / 8 + .59, 12.9); m.line([P, y + 1.6, Q], [P, y + 10.4, Q], 1.3, trim); } m.cylinder(cx, y + 10.6, cz, 13.8, 13.2, 1.4, trim, 16);
          m.surface(MAT.metal); onion(m, cx, y + 12, cz, 13.4, 23, '#dcae4c', 16); m.line([cx, y + 34, cz], [cx, y + 42, cz], .7, '#e8c874'); for (const [h, r] of [[36, 1.4], [38.6, .9]]) m.blob(cx, y + h, cz, r, r, r, '#e8c874', 7, 5);
          for (const a of [3, W - 3]) for (const c of [3, D - 3]) { m.surface(MAT.matte); m.cylinder(x + a, y + 1.6, z + c, 2.1, 1.7, 19, wall, 8, false); m.cylinder(x + a, y + 15, z + c, 2.9, 2.9, .9, trim, 8); m.surface(MAT.metal); onion(m, x + a, y + 20.4, z + c, 2.5, 6, '#4f9a94', 8); }
        },
        // Wind tower: tall shafts with louvred mouths catch the breeze, awnings and jars below.
        model => {
          const { m, b, wall, trim } = model, y = b.height, x = b.x, z = b.z, W = b.width, D = b.depth, cx = x + W / 2, cz = z + D / 2; m.surface(MAT.matte); m.box(x - 1.4, y - 1, z - 1.4, W + 2.8, 2.4, D + 2.8, trim);
          for (const [dx, dz, w, h] of [[.3, .32, 12, 32], [.74, .3, 8, 20], [.72, .74, 9, 25]]) { const X = x + W * dx - w / 2, Z = z + D * dz - w / 2; m.surface(MAT.matte); m.box(X, y + 1, Z, w, h, w, wall); for (let k = 0; k < 3; k++) for (const e of [-.25, w - .15]) { m.box(X + 1.4 + k * (w - 2.8) / 3 + .3, y + h * .56, Z + e, (w - 2.8) / 3 - .6, h * .34, .4, '#5d4330', 31, 1); m.box(X + e, y + h * .56, Z + 1.4 + k * (w - 2.8) / 3 + .3, .4, h * .34, (w - 2.8) / 3 - .6, '#5d4330', 31, 1); } for (let k = 1; k < 4; k++) m.box(X - 2, y + h * .56 - k * 4 + 1, Z + w / 2 - .4, w + 4, .7, .7, '#8a6a4a', 63); m.box(X - .8, y + h + 1, Z - .8, w + 1.6, 1.6, w + 1.6, trim); m.surface(MAT.tile); m.blob(X + w / 2, y + h + 2.4, Z + w / 2, w * .34, w * .34, w * .34, '#efe2c4', 9, 6); }
          m.surface(MAT.matte); const X = x + 3, Z = z + D - 15; for (let k = 0; k < 7; k++) m.quad([X + k * 2, y + 6.4, Z + 12], [X + k * 2 + 2, y + 6.4, Z + 12], [X + k * 2 + 2, y + 9, Z], [X + k * 2, y + 9, Z], k % 2 ? '#efe3c6' : '#c8573f', [0, 1, .2]); for (const a of [0, 13.4]) for (const c of [0, 11.4]) m.box(X + a, y + 1, Z + c, .6, c ? 5.6 : 8, .6, '#7d5f43', 15); for (let i = 0; i < 5; i++) { m.lump(X + 2 + i * 2.6, y + 2.6, Z + 9, 1.1, 1.7, 1.1, '#a9613c', '#d08a58', 7, 4); }
        }
      ],
      jungle: [
        // Stepped temple with a stairway, a lit shrine and a tall comb; plants hang from every step.
        model => {
          const { m, b, wall, trim } = model, y = b.height, x = b.x, z = b.z, W = b.width, D = b.depth, cx = x + W / 2, cz = z + D / 2; let Y = y; m.surface(MAT.matte); m.box(x - 1.4, y - 1, z - 1.4, W + 2.8, 2.2, D + 2.8, trim);
          for (let i = 0; i < 5; i++) { const k = 2 + i * 4.1, w = W - 2 * k, d = D - 2 * k; m.surface(MAT.matte); m.box(x + k, Y, z + k, w, 5.4, d, i % 2 ? shade(wall, .92) : wall); m.box(x + k - .5, Y + 4.6, z + k - .5, w + 1, .9, d + 1, trim); m.surface(MAT.leaf, 1); for (let j = 0; j < 5; j++) { const h = hash(i * 7 + j * 3 + (b.seed || 0) % 97), e = j % 4, u = .12 + .76 * h; m.lump(e < 2 ? x + k + w * u : e === 2 ? x + k : x + k + w, Y + 4.4, e < 2 ? (e ? z + k : z + k + d) : z + k + d * u, 2, 1.8 + h * 1.6, 1.8, '#3f6b39', '#7da352', 5, 3); } Y += 5.4; }
          m.surface(MAT.matte); for (let i = 0; i < 13; i++) m.box(cx - 3.6, y + i * 2.08, z + D - 2.4 - i * 1.42, 7.2, 2.08, 2.2, i % 2 ? '#c3bea2' : '#b5b094'); const s = 7.4; m.box(cx - s, Y, cz - s * .7, s * 2, 8, s * 1.4, wall); m.box(cx - s - .8, Y + 8, cz - s * .7 - .8, s * 2 + 1.6, 1.4, s * 1.4 + 1.6, trim); for (const e of [-5, 0, 5]) m.lamp(cx + e - 1.1, Y + .6, cz + s * .7 - .2, 2.2, 5, .5, '#ffb760');
          for (let i = 0; i < 5; i++) m.box(cx - s + 1 + i * 2.8, Y + 9.4, cz - .8, 1.6, 9 - Math.abs(i - 2) * 1.6, 1.6, i % 2 ? trim : '#b9674a'); m.box(cx - s + .4, Y + 12.4, cz - .5, s * 2 - .8, 1, 1, trim, 63);
        },
        // A giant tree has grown through the roof; decks, a hut, lanterns and rope bridges hang in it.
        model => {
          const { m, b, trim } = model, y = b.height, x = b.x, z = b.z, W = b.width, D = b.depth, cx = x + W / 2, cz = z + D / 2, bark = '#76604a'; m.surface(MAT.matte); m.box(x - 1.4, y - 1, z - 1.4, W + 2.8, 2.2, D + 2.8, trim); m.surface(MAT.ground); m.box(x + 1, y + 1.2, z + 1, W - 2, .8, D - 2, '#6b8a50'); m.surface(MAT.matte);
          m.cylinder(cx, y + 1, cz, 6.4, 3.9, 14, bark, 9, false); m.cylinder(cx, y + 15, cz, 3.9, 3, 14, shade(bark, 1.06), 9, false); for (let i = 0; i < 7; i++) { const [X, Z] = polar(cx, cz, i * TAU / 7, 14); m.line([X, y + 1, Z], [cx, y + 10, cz], 2.4, bark, 1.2); }
          for (let i = 0; i < 5; i++) { const [X, Z] = polar(cx, cz, i * TAU / 5 + .4, 13); m.line([cx, y + 21, cz], [X, y + 31, Z], 2.2, bark, 1); } for (const [h, r] of [[13, 10], [22, 7.6]]) { m.cylinder(cx, y + h, cz, r, r, .9, '#a5825a', 10); for (let i = 0; i < 10; i++) { const [X, Z] = polar(cx, cz, i * TAU / 10, r - .4), [P, Q] = polar(cx, cz, (i + 1) * TAU / 10, r - .4); m.line([X, y + h, Z], [X, y + h + 3.4, Z], .35, '#7d6043'); m.line([X, y + h + 3.2, Z], [P, y + h + 3.2, Q], .3, '#7d6043'); if (i % 3 === 0) m.lamp(X - .5, y + h + 3.4, Z - .5, 1, 1.4, 1, '#ffc36a'); } }
          m.box(cx + 3, y + 14, cz - 3.4, 5.6, 5, 6.4, '#b98d5c'); m.lamp(cx + 4.6, y + 15.2, cz + 2.9, 2.2, 2.4, .3, '#ffd08a'); m.surface(MAT.leaf, 0); m.frustum(cx + 2, y + 19, cz - 4.6, 7.6, 3.6, 8.8, 3.2, '#b59a5e'); m.surface(MAT.leaf, 1); m.lump(cx, y + 38, cz, 14, 9, 14, '#3f6b39', '#8ab45a', 10, 5);
          for (let i = 0; i < 5; i++) { const [X, Z] = polar(cx, cz, i * TAU / 5 + .4, 13); m.lump(X, y + 32 + i % 2 * 3, Z, 9.4, 6, 9.4, i % 2 ? '#356441' : '#44713a', i % 2 ? '#6d9c55' : '#83aa52', 8, 4); m.line([X, y + 28, Z], [X + 1, y + 12 + i * 2, Z + 1], .4, '#6f8a4a', .2); } m.surface(MAT.matte);
        }
      ],
      alpine: [
        // Town tower with four dials, a balcony for the brass band and a green onion dome.
        model => {
          const { m, b, wall, trim } = model, y = b.height, x = b.x, z = b.z, W = b.width, D = b.depth, cx = x + W / 2, cz = z + D / 2; for (const side of [0, 1, 2, 3]) dial(model, side, (side < 2 ? W : D) / 2, y - 11, 7);
          m.surface(MAT.matte); m.box(x - 1.8, y - 1, z - 1.8, W + 3.6, 2.4, D + 3.6, '#8f6a48'); for (let i = 0; i < 11; i++) for (const e of [z - 1.6, z + D + 1]) m.box(x - 1.6 + i * (W + 2.4) / 10, y + 1.4, e, .7, 3, .6, '#8f6a48', 15); for (const e of [z - 1.6, z + D + 1]) m.box(x - 1.8, y + 4.2, e, W + 3.6, .7, .7, '#8f6a48', 63);
          m.box(x + 7, y + 1, z + 7, W - 14, 12, D - 14, wall); for (const e of [z + 6.6, z + D - 7]) for (const a of [.32, .6]) m.lamp(x + W * a, y + 4, e, 3.2, 6, .5, '#ffd08a'); m.box(x + 6, y + 13, z + 6, W - 12, 1.6, D - 12, trim); m.surface(MAT.tile); m.frustum(x + 5.4, y + 14.6, z + 5.4, W - 10.8, 4, D - 10.8, 5, '#4f8a76'); onion(m, cx, y + 18, cz, 9.4, 21, '#5a9a84', 12); m.surface(MAT.metal); m.line([cx, y + 38, cz], [cx, y + 48, cz], .7, '#d8bd7c'); m.blob(cx, y + 41, cz, 1.5, 1.5, 1.5, '#d8bd7c', 8, 6); m.line([cx, y + 46, cz], [cx + 5, y + 46, cz], .8, '#d8bd7c', .2); m.line([cx - 3, y + 46, cz], [cx, y + 46, cz], .5, '#d8bd7c');
        },
        // Mountain station of the cable car: gabled hall, bull wheel and two cabins under the eaves.
        model => {
          const { m, b, trim } = model, y = b.height, x = b.x, z = b.z, W = b.width, D = b.depth, cx = x + W / 2, cz = z + D / 2, wood = '#a0714a'; m.surface(MAT.matte); m.box(x - 1.8, y - 1, z - 1.8, W + 3.6, 2.4, D + 3.6, '#7d5a3c'); m.box(x + 3, y + 1.4, z + 3, W - 6, 11, D - 6, wood); for (let k = 0; k < 6; k++) m.box(x + 2.8, y + 2.6 + k * 1.7, z + 2.8, W - 5.6, .3, D - 5.6, shade(wood, .8), 15); for (let k = 0; k < 4; k++) for (const e of [z + 2.6, z + D - 3]) m.lamp(x + 6 + k * 7.4, y + 4.6, e, 4.4, 4.6, .4, '#ffd08a');
          m.surface(MAT.tile); m.frustum(x - 3, y + 12, z - 3, W + 6, 15, D + 6, 1, '#7c4b38', D / 2 + 2.6); m.surface(MAT.matte); for (let i = 0; i < 6; i++) m.lump(x + 2 + i * 7, y + 5, z + D + .6, 2, 1.3, 1, '#b0483a', '#e07f62', 6, 3); m.surface(MAT.metal); for (const e of [-7, 7]) { m.line([cx - 9, y + 14, cz + e], [cx, y + 34, cz + e * .4], 1.4, '#59686a'); m.line([cx + 9, y + 14, cz + e], [cx, y + 34, cz + e * .4], 1.4, '#59686a'); } m.box(cx - 3.4, y + 33, cz - 4, 6.8, 2, 8, '#59686a', 63);
          for (let i = 0; i < 14; i++) { const p = k => { const a = k * TAU / 14; return [cx + Math.cos(a) * 7, y + 39 + Math.sin(a) * 7, cz]; }; m.line(p(i), p(i + 1), 1.2, '#c4523f'); if (i % 2) m.line([cx, y + 39, cz], p(i), .5, '#d8cbb0'); } for (const e of [-1, 1]) { const X = cx + e * 15; m.line([cx + e * 7, y + 39, cz], [X + e * 5, y + 33, cz], .5, '#3f4b4c'); m.line([X, y + 34, cz], [X, y + 30, cz], .6, '#3f4b4c'); m.box(X - 3, y + 26, cz - 3.4, 6, 4.6, 6.8, e < 0 ? '#c4412f' : '#e3b23f', 63); m.surface(MAT.glass); m.box(X - 3.2, y + 28, cz - 3.6, 6.4, 1.8, 7.2, '#8fbcc4', 15); m.surface(MAT.metal); }
        }
      ],
      arctic: [
        // Radar station: a great white ball of panels, dishes and a lattice mast.
        model => {
          const { m, b, trim } = model, y = b.height, x = b.x, z = b.z, W = b.width, D = b.depth, cx = x + W / 2, cz = z + D / 2; m.surface(MAT.matte); m.box(x - 1.4, y - 1, z - 1.4, W + 2.8, 2.4, D + 2.8, trim); m.cylinder(cx - 3, y + 1.4, cz, 11.4, 11.4, 5, '#b5463a', 16); const X = cx - 3, Y = y + 19, r = 15, p = (i, j) => { const u = i * TAU / 16 + (j % 2) * TAU / 32, v = j * Math.PI / 8; return [X + Math.sin(v) * Math.cos(u) * r, Y + Math.cos(v) * r, cz + Math.sin(v) * Math.sin(u) * r]; };
          m.blob(X, Y, cz, r - .15, r - .15, r - .15, '#eef3f3', 16, 10); m.surface(MAT.metal); for (let j = 1; j < 6; j++) for (let i = 0; i < 16; i++) { m.line(p(i, j), p(i + 1, j), .34, '#9fb2b8'); m.line(p(i, j), p(j % 2 ? i + 1 : i, j + 1), .34, '#9fb2b8'); }
          const M = x + W - 4.4, Z = z + 5; for (const [a, c] of [[-2, -2], [2, -2], [2, 2], [-2, 2]]) m.line([M + a, y, Z + c], [M + a * .3, y + 40, Z + c * .3], .6, '#c4523f', .4); for (let k = 0; k < 8; k++) { const w = 2 - k * .2, h = y + 2 + k * 4.8; m.line([M - w, h, Z - w], [M + w, h + 4, Z - w], .35, '#eef0ea'); m.line([M + w, h, Z + w], [M - w, h + 4, Z + w], .35, '#eef0ea'); } m.surface(MAT.beacon, 3); m.blob(M, y + 41, Z, 1, 1.2, 1, '#ff5a43', 6, 4); m.surface(MAT.metal); m.cylinder(x + W - 6, y + 1, z + D - 7, 1, .8, 6, '#8d9890', 6, false); m.cylinder(x + W - 6, y + 7, z + D - 7, .6, 5, 3, '#dfe5e2', 12, false); for (const [dx, dz] of [[4, 4], [4, D - 5]]) m.lamp(x + dx, y + 1.4, z + dz, 1.4, 1.6, 1.4, '#ffd08a');
        },
        // Lighthouse of the ice: a red drill tower with a glazed look-out and a great search light.
        model => {
          const { m, b, trim } = model, y = b.height, x = b.x, z = b.z, W = b.width, D = b.depth, cx = x + W / 2, cz = z + D / 2, red = '#c4452f'; m.surface(MAT.matte); m.box(x - 1.4, y - 1, z - 1.4, W + 2.8, 2.4, D + 2.8, trim); m.surface(MAT.metal); m.box(x + 4, y + 1.4, z + 4, W - 8, 7, D - 8, '#dfe5e2'); for (let k = 0; k < 4; k++) for (const e of [z + 3.7, z + D - 4.1]) m.lamp(x + 7 + k * 7, y + 3.4, e, 4, 3, .4, '#ffd89a');
          for (const [a, c] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) m.line([cx + a * 10, y + 8, cz + c * 10], [cx + a * 4, y + 38, cz + c * 4], 1.6, red, 1); for (let k = 0; k < 4; k++) { const h = y + 8 + k * 7.5, w = 10 - k * 1.5, v = w - 1.5; for (const e of [-1, 1]) { m.line([cx - w, h, cz + e * w], [cx + v, h + 7.5, cz + e * v], .6, k % 2 ? '#eef0ea' : red); m.line([cx + w, h, cz + e * w], [cx - v, h + 7.5, cz + e * v], .6, k % 2 ? '#eef0ea' : red); m.line([cx + e * w, h, cz - w], [cx + e * v, h + 7.5, cz + v], .6, red); m.line([cx - v, h + 7.5, cz + e * v], [cx + v, h + 7.5, cz + e * v], .7, '#eef0ea'); m.line([cx + e * v, h + 7.5, cz - v], [cx + e * v, h + 7.5, cz + v], .7, '#eef0ea'); } }
          m.cylinder(cx, y + 38, cz, 7.6, 8.4, 1.6, '#59686a', 12); m.surface(MAT.glass); m.cylinder(cx, y + 39.6, cz, 6, 6.8, 5.4, '#bfe0e6', 12, false); m.lamp(cx - 2, y + 40, cz - 2, 4, 4, 4, '#fff3c4'); m.surface(MAT.metal); m.cylinder(cx, y + 45, cz, 7.8, 1, 3.6, red, 12); m.line([cx, y + 48, cz], [cx, y + 56, cz], .5, '#59686a'); m.surface(MAT.beacon, 3); m.blob(cx, y + 56.4, cz, .9, .9, .9, '#ff5a43', 6, 4);
        }
      ],
      volcano: [
        // An idol cut from lava rock looks over the roofs; its eyes glow.
        model => {
          const { m, b, trim } = model, y = b.height, x = b.x, z = b.z, W = b.width, D = b.depth, cx = x + W / 2, cz = z + D / 2, rock = '#6d625d', pale = '#978a80'; m.surface(MAT.matte); m.box(x - 1.4, y - 1, z - 1.4, W + 2.8, 2.4, D + 2.8, trim); m.frustum(x + 5, y + 1.4, z + 5, W - 10, 5, D - 10, 2.4, '#4f4744'); m.frustum(cx - 11, y + 6, cz - 9, 22, 31, 18, 2, rock, 1.6, pale);
          for (const s of [1, -1]) { const Z = cz + s * 9, f = (a, c, w, h, d, color) => m.box(cx + a, y + c, s > 0 ? Z - 1.8 : Z - d + 1.8, w, h, d, color, 63); f(-10.6, 28, 21.2, 3.6, 3.4, pale); f(-2.6, 17, 5.2, 12, 4.2, pale); f(-8.4, 9, 16.8, 6.6, 2.6, '#3f3836'); for (let k = 0; k < 5; k++) f(-7.4 + k * 3.1, 11.4, 2.4, 3.8, 3.1, '#e6dcc4'); for (const e of [-8.4, 3.6]) { f(e, 21.4, 4.8, 5.4, 2.4, '#3f3836'); const z0 = s > 0 ? Z + .7 : Z - 1.3; m.lamp(cx + e + 1.1, y + 22.6, z0, 2.6, 2.8, .6, '#ff8a3c'); } }
          for (const e of [-1, 1]) m.box(cx + e * 12.4 - 1.6, y + 14, cz - 3, 3.2, 13, 6, pale); m.surface(MAT.leaf, 1); for (let i = 0; i < 9; i++) { const a = i * TAU / 9; m.lump(cx + Math.cos(a) * 6, y + 39, cz + Math.sin(a) * 5, 3.4, 4.4, 3.4, '#a63f2c', i % 2 ? '#e88a3e' : '#d9592f', 6, 3); } m.surface(MAT.matte); for (const a of [3.4, W - 3.4]) for (const c of [3.4, D - 3.4]) { m.cylinder(x + a, y + 1.4, z + c, 1, .8, 8, '#8a6a4a', 6, false); m.cylinder(x + a, y + 9.4, z + c, 1.2, 2, 1.8, '#4f4744', 7); m.lamp(x + a - .9, y + 11, z + c - .9, 1.8, 1.8, 1.8, '#ff9a42'); }
        },
        // Volcano watch: copper dome with an open slit and telescope, seismograph drum, sirens.
        model => {
          const { m, b, wall, trim } = model, y = b.height, x = b.x, z = b.z, W = b.width, D = b.depth, cx = x + W / 2, cz = z + D / 2; m.surface(MAT.matte); m.box(x - 1.4, y - 1, z - 1.4, W + 2.8, 2.4, D + 2.8, trim); m.cylinder(cx, y + 1.4, cz, 14.6, 14.6, 9, wall, 18, false); for (let i = 0; i < 9; i++) { const [X, Z] = polar(cx, cz, i * TAU / 9, 14.2); m.lamp(X - .9, y + 3.6, Z - .9, 1.8, 3.6, 1.8, '#ffcf85'); } m.cylinder(cx, y + 10.4, cz, 15.6, 15.4, 1.4, trim, 18); m.surface(MAT.metal);
          const p = (i, j) => { const u = i * TAU / 18 + Math.PI / 2 - TAU / 36, v = j * Math.PI / 12; return [cx + Math.cos(u) * Math.cos(v) * 15, y + 11.8 + Math.sin(v) * 15, cz + Math.sin(u) * Math.cos(v) * 15]; }; for (let i = 1; i < 18; i++) for (let j = 0; j < 6; j++) { const a = (i + .5) * TAU / 18 + Math.PI / 2 - TAU / 36, v = (j + .5) * Math.PI / 12; m.quad(p(i + 1, j), p(i, j), p(i, j + 1), p(i + 1, j + 1), i % 2 ? '#c98a5e' : '#bd7c50', norm([Math.cos(a) * Math.cos(v), Math.sin(v), Math.sin(a) * Math.cos(v)])); }
          m.surface(MAT.matte); m.cylinder(cx, y + 11.6, cz, 13.6, 13.6, .3, '#4a4442', 18); m.lamp(cx - 6, y + 12, cz - 3, 3, 2, 3, '#ffb15a'); m.line([cx, y + 14, cz - 2], [cx, y + 27, cz + 13], 4, '#e8e2cf', 3.4); m.line([cx, y + 27, cz + 13], [cx, y + 28.4, cz + 14.6], 4.2, '#59686a'); m.surface(MAT.metal); for (const [a, c] of [[3, 3], [W - 3, D - 3]]) { m.line([x + a, y, z + c], [x + a, y + 13, z + c], .7, '#59686a'); for (const e of [-1, 1]) m.cylinder(x + a + e * 1.4, y + 11.6, z + c, .5, 1.6, 2, '#e3b23f', 8); } m.surface(MAT.beacon, 3); m.blob(cx, y + 27.6, cz - 3, 1, 1, 1, '#ff5a43', 6, 4);
        }
      ]
    };
    // A park of the jungle city is a piece of forest: its crowns are the canopy bananas bounce off.
    const park = {
      jungle(l, p) {
        const m = l.m, { x, z, seed } = p; m.surface(MAT.ground); m.box(x, 3, z, 72, .8, 72, seed % 2 ? '#557846' : '#4d7040', 31, .9);
        for (let i = 0; i < 25; i++) { const h = hash(seed + i * 3), q = hash(seed + i * 5), X = x + 8 + i % 5 * 14 + (h - .5) * 7, Z = z + 8 + Math.floor(i / 5) * 14 + (q - .5) * 7; if (l.inWay(X, Z, 6)) continue; if (i % 12 === 2) giant(l, X, Z, .74 + h * .2, 3.4); else if (i % 7 === 3) frond(l, X, Z, .62 + h * .2, 3.4); else { const [a, b] = [['#3c6636', '#6c9a4b'], ['#44713a', '#8ab052'], ['#2f5c3c', '#5b8f55']][i % 3]; m.surface(MAT.matte); m.cylinder(X, 3, Z, 1, .7, 6, '#6d5b46', 4, false); m.surface(MAT.leaf, 1); m.lump(X, 10.4 + q * 2.4, Z, 8.4 + h * 1.6, 5 + q * 1.4, 8.4 + q * 1.6, a, b, 6, 3); if (i % 8 === 0) fern(m, X + 5, 3.6, Z + 5, .7 + h * .4, '#6f9a4e'); } }
        m.surface(MAT.leaf, 1); for (let i = 0; i < 5; i++) { const h = hash(seed + i * 11); m.lump(x + 6 + 60 * h, 4.6, z + (i % 2 ? 2 : 70), 2, 1.5, 2, '#8d3f5a', i % 2 ? '#e58fae' : '#f0b45c', 5, 3); } m.surface(MAT.matte); return true;
      },
      desert(l, p) {
        const m = l.m, { x, z, seed } = p, cx = x + 36, cz = z + 36; m.surface(MAT.ground); m.box(x, 3, z, 72, .8, 72, seed % 2 ? '#d9bf8d' : '#cfb27e', 31, .9); m.cylinder(cx, 3.6, cz, 21, 20, .5, '#9aa862', 18); m.cylinder(cx, 3.9, cz, 14.6, 14, .8, '#c9b388', 18); l.ponds.push({ x: cx, y: 4.9, z: cz, rx: 12.6, rz: 12.6 });
        for (let i = 0; i < 9; i++) { const a = i * TAU / 9 + seed, [X, Z] = polar(cx, cz, a, 18 + 3 * hash(seed + i)); if (!l.inWay(X, Z, 6)) l.palm(X - 3, Z, .62 + .34 * hash(seed + i * 3), 3.8); } for (const [dx, dz] of [[8, 8], [62, 10], [10, 62], [62, 62]]) { m.surface(MAT.leaf, 1); m.lump(x + dx, 5, z + dz, 3.2, 2, 3, '#7d8a4c', '#aeb06a', 6, 3); m.surface(MAT.matte); m.lump(x + dx + 5, 4.4, z + dz + 1, 2.4, 1.6, 2, '#a9784c', '#d3a36a', 6, 3); }
        // Low tents around the pool.
        for (let i = 0; i < 2 + seed % 2; i++) { const a = i * 2.2 + seed, [X, Z] = polar(cx, cz, a, 29), c = ['#c8573f', '#efe3c6', '#4f8480'][(seed + i) % 3]; m.surface(MAT.tile); m.frustum(X - 5, 3.8, Z - 5, 10, 6.4, 10, 4.8, c); m.lamp(X - .8, 4, Z + 4.4, 1.6, 2, .8, '#ffc36a'); } m.surface(MAT.matte); return true;
      },
      // Skating rink or ice sculptures instead of lawns.
      arctic(l, p) {
        const m = l.m, { x, z, seed } = p, cx = x + 36, cz = z + 36; m.surface(MAT.ground); m.box(x, 3, z, 72, .8, 72, '#d5e0e4', 31, .9); if (l.plot.cuts.length && l.inWay(cx, cz, 40)) return true; m.surface(MAT.glass); m.cylinder(cx, 3.6, cz, 24, 24, .5, '#a9d3e2', 26); m.surface(MAT.matte); for (let i = 0; i < 26; i++) { const [X, Z] = polar(cx, cz, i * TAU / 26, 25); m.box(X - 1, 3.6, Z - 1, 2, 2.4, 2, i % 2 ? '#c4523f' : '#f3f6f6'); }
        for (const [dx, dz] of [[7, 7], [65, 7], [7, 65], [65, 65]]) l.leafy(x + dx, z + dz, .62 + .3 * hash(seed + dx + dz), 0, 3.6); m.surface(MAT.glass); const h = seed % 3; if (h === 0) { m.lump(cx, 9, cz, 3, 5, 2.6, '#8fc6da', '#e4f4fa', 9, 6); m.lump(cx, 16, cz + .4, 2.1, 2.2, 2.1, '#8fc6da', '#e4f4fa', 9, 6); for (const e of [-1, 1]) m.line([cx + e * 2.6, 12, cz], [cx + e * 5, 19, cz], 1.3, '#c3e4ef'); } else for (let i = 0; i < 5; i++) { const [X, Z] = polar(cx, cz, i * TAU / 5, 4); m.frustum(X - 1.4, 4, Z - 1.4, 2.8, 8 + 5 * hash(seed + i), 2.8, 1.2, '#b9dfec'); } m.surface(MAT.matte); return true;
      }
    };
    return { height, opposite, tint, tilled, tree, kinds, wild, conifer, dwell, landmarks, crowns, park, volcano: { mesh: volcano, under, flow, count: FLOWS.length } };
  }
  const api = { palettes, shops, houses, towers, walls, grounds, lands, climates, create };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.GorillaLands3D = api;
})(typeof window !== 'undefined' ? window : globalThis);
