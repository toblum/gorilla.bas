/* The sound of Bananapolis: explosions, voices, streets and music, all synthesised in the browser and placed in one
   room of tall houses. Same interface as the PC speaker in sound.js, which keeps playing for the other modes. */
(function (root) {
  'use strict';
  const Base = typeof module !== 'undefined' && module.exports ? require('./sound.js').Sound : root.GorillaSound;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v)), some = (a, b) => a + (b - a) * Math.random(), hz = note => 440 * 2 ** ((note - 69) / 12);

  /* Every sound is a score for the few instruments below. `s` is the studio, `t` the start, `o` where it is heard. */
  const SCORES = {
    throw(s, t, o) {
      s.wind(t, o, { from: 380, over: 1500, to: 620, long: .5, gain: .6, q: 1.6 });
      // The banana tumbles: each turn cuts the air once.
      for (let i = 0; i < 7; i++) s.wind(t + .13 + i * .085, o, { from: 700 + i * 30, over: 1250, to: 600, long: .08, gain: .3 * (1 - i / 8), q: 2.4 });
      s.voice(t, o, { from: 128, to: 92, long: .2, gain: .2, open: .5 });
    },
    building: (s, t, o) => s.blast(t, o, 1),
    blast: (s, t, o) => s.blast(t, o, 1),
    heavyblast: (s, t, o) => { s.blast(t, o, 1.65); s.fall(t + .35, o, 26, 1.7, .5); },
    thud(s, t, o) { s.sub(t, o, 92, 40, .32, .6); s.noise(t, o, { type: 'lowpass', from: 900, to: 140, long: .3, gain: .5 }); s.fall(t + .08, o, 6, .5, .3); },
    gas(s, t, o) { s.wind(t, o, { from: 500, over: 3800, to: 900, long: .28, gain: .5, q: .8 }); s.blast(t + .15, o, 1.45); s.noise(t + .2, o, { type: 'bandpass', from: 700, to: 260, long: 1.9, gain: .4, q: .6, rise: .2 }); },
    watertank(s, t, o) { s.blast(t, o, .5); s.metal(t + .02, o, 210, .7, .3); s.water(t + .1, o, 1.8, .6); },
    splash(s, t, o) { s.sub(t, o, 130, 48, .22, .4); s.water(t, o, 1.1, .55); },
    collapse(s, t, o) { s.sub(t, o, 62, 26, 1.5, .8); s.noise(t, o, { type: 'lowpass', from: 480, to: 90, long: 2.6, gain: .75, rise: .15 }); s.fall(t, o, 54, 2.5, .7); s.glass(t + .1, o, 10, .16); },
    topple(s, t, o) {
      s.groan(t, o, 74, 52, 1.6, .34); s.groan(t + .5, o, 112, 66, 1.3, .2); s.fall(t + .2, o, 30, 2, .35);
      s.noise(t + .3, o, { type: 'lowpass', from: 150, to: 420, long: 2.4, gain: .7, rise: 1.7 });
      s.blast(t + 2.3, o, 1.75); s.noise(t + 2.3, o, { type: 'lowpass', from: 700, to: 70, long: 3.4, gain: .75 }); s.fall(t + 2.35, o, 70, 3, .7); s.glass(t + 2.4, o, 18, .2);
    },
    crash(s, t, o) { s.blast(t, o, 1.6); s.fall(t + .1, o, 46, 2.2, .7); s.glass(t + .05, o, 16, .22); },
    creak(s, t, o) { s.groan(t, o, 96, 128, .55, .16); s.groan(t + .45, o, 142, 88, .7, .18); s.fall(t + .3, o, 8, .9, .22); },
    bounce(s, t, o) { s.tone(t, o, { from: 150, to: 430, long: .2, gain: .42, type: 'sine', shake: 26 }); s.tone(t + .015, o, { from: 300, to: 760, long: .12, gain: .12, type: 'triangle' }); s.noise(t, o, { type: 'bandpass', from: 900, to: 400, long: .07, gain: .4 }); },
    push(s, t, o) { s.wind(t, o, { from: 260, over: 1900, to: 300, long: .7, gain: .5, q: .9 }); s.voice(t + .08, o, { from: 150, to: 108, long: .3, gain: .22, open: .8 }); },
    crane(s, t, o) { s.metal(t, o, 146, 1.5, .42); s.metal(t + .22, o, 98, 1.8, .3); s.groan(t + .15, o, 120, 74, .9, .16); },
    crate(s, t, o) { for (const d of [0, .05, .11]) s.noise(t + d, o, { type: 'bandpass', from: some(500, 900), to: 380, long: .09, gain: .6, q: 3 }); [72, 76, 79, 84].forEach((n, i) => s.bell(t + .16 + i * .075, o, n, .7, .17)); },
    found(s, t, o) { [79, 83, 86, 90, 95].forEach((n, i) => s.bell(t + i * .07, o, n, 1.1, .14)); },
    airship(s, t, o) { s.noise(t, o, { type: 'bandpass', from: 2600, to: 420, long: 1.9, gain: .5, q: 1.4 }); s.tone(t + .05, o, { from: 420, to: 120, long: 1.5, gain: .1, type: 'triangle', shake: 14 }); },
    split(s, t, o) { [76, 80, 83].forEach((n, i) => { s.bell(t + i * .05, o, n, .3, .2); s.wind(t + i * .05, o, { from: 900, over: 2400, to: 1100, long: .16, gain: .18, q: 2 }); }); },
    sun(s, t, o) { [67, 71, 74, 79, 83, 86].forEach((n, i) => s.bell(t + i * .06, o, n, 1.5, .11)); s.pad(t, o, [55, 62, 67, 71], 1.6, .12); },
    nearmiss(s, t, o) { s.wind(t, o, { from: 1300, over: 2300, to: 380, long: .42, gain: .5, q: 2 }); },
    fall(s, t, o) { s.voice(t, o, { from: 330, to: 105, long: .85, gain: .32, open: 1, shake: 9 }); s.wind(t, o, { from: 300, over: 1000, to: 1700, long: .85, gain: .22, q: 1.4 }); SCORES.thud(s, t + .9, o); },
    // A German fire engine a few streets away: two notes, a fourth apart, heard mostly by their echo.
    siren(s, t, o) { t += 1; for (let i = 0; i < 10; i++) { const near = Math.sin((i + 1) / 11 * Math.PI), bend = 1.02 - .04 * i / 10; for (const m of [1, 2.003]) s.tone(t + i * .5, o, { from: [440, 587][i % 2] * bend * m, to: [440, 587][i % 2] * bend * m, long: .47, gain: .052 * near / m, type: 'sawtooth', flat: true, dull: 1500 }); } },
    jump(s, t, o) { s.voice(t, o, { from: 120, to: 190, long: .22, gain: .3, open: .7 }); s.wind(t + .08, o, { from: 300, over: 1500, to: 500, long: .6, gain: .34, q: 1.2 }); },
    landed(s, t, o) { SCORES.thud(s, t, o); s.voice(t + .1, o, { from: 140, to: 96, long: .22, gain: .2, open: .4 }); },
    lastchance(s, t, o) { t += .3; for (let i = 0; i < 3; i++) s.drum(t + i * .34, o, 62, .9); s.pad(t + .1, o, [38, 45, 50, 53], 2.4, .26); s.drum(t + 1.1, o, 50, 1.2); },
    draw(s, t, o) { t += .4; s.brass(t, o, [55, 58, 62], .5, .15); s.brass(t + .55, o, [53, 56, 60], .5, .15); s.brass(t + 1.1, o, [48, 55, 60, 63], 1.3, .15); s.drum(t + 1.1, o, 55, .8); },
    double(s, t, o) { t += .1; for (const [d, n] of [[0, 79], [.2, 84]]) { s.bell(t + d, o, n, 2.2, .26); s.bell(t + d, o, n + 12.1, 1.3, .09); } },
    rocket(s, t, o) {
      s.sub(t + .4, o, 46, 34, 5.4, .75); s.noise(t, o, { type: 'lowpass', from: 160, to: 1500, long: 1.5, gain: .7, rise: 1.2 });
      s.noise(t + 1, o, { type: 'lowpass', from: 1700, to: 240, long: 6, gain: .85, rise: .25 }); s.noise(t + 1, o, { type: 'bandpass', from: 2400, to: 900, long: 4.2, gain: .2, rise: .2, q: .6 });
      for (let i = 0; i < 60; i++) s.noise(t + 1 + i * .075 + some(0, .05), o, { type: 'bandpass', from: some(500, 1700), to: 300, long: .06, gain: .32 * (1 - i / 66), q: 1.2 });
    },
    select(s, t, o) { s.noise(t, o, { type: 'bandpass', from: 1500, to: 900, long: .04, gain: .6, q: 2 }); s.bell(t, o, 79, .16, .1); },
    tick(s, t, o) { s.noise(t, o, { type: 'bandpass', from: 2100, to: 1500, long: .03, gain: .7, q: 2 }); },
    miss(s, t, o) { s.bell(t, o, 58, .5, .2, 'wood'); s.bell(t + .16, o, 53, .7, .2, 'wood'); },
    gorilla(s, t, o) { s.blast(t, o, 1.1); s.roar(t + .22, o, .85, .5); },
    round(s, t, o) { [60, 64, 67, 72, 76].forEach((n, i) => s.bell(t + i * .1, o, n, .9, .19, 'wood')); s.pad(t, o, [48, 55, 60, 64], 1.7, .11); },
    match(s, t, o) { SCORES.round(s, t, o); s.brass(t + .55, o, [60, 64, 67], .8, .13); },
    cheer(s, t, o) { s.roar(t, o, .8, .5); s.chest(t + .55, o, 9); s.crowd(t + .1, o, 2.9, .5); },
    champion(s, t, o) {
      s.roar(t, o, 1, .5); s.chest(t + .7, o, 10); s.crowd(t, o, 4.2, .75);
      for (const [d, notes, long] of [[0, [55, 60, 64], .22], [.25, [55, 60, 64], .1], [.38, [57, 62, 65], .22], [.63, [59, 62, 67], .3], [1, [60, 64, 67, 72], 1.6]]) { s.brass(t + d, o, notes, long, .17); s.drum(t + d, o, 52, .5); }
    },
    finale: (s, t, o, offset) => finale(s, t, o, offset)
  };
  /* Eighteen seconds of music for the flight: marimba, strings and brass over a drum that grows. */
  function finale(s, t, o, offset) {
    const beat = .469, bars = [[60, 64, 67, 71], [57, 60, 64, 67], [53, 57, 60, 64], [55, 59, 62, 65], [60, 64, 67, 72], [57, 60, 64, 69], [53, 57, 62, 65], [55, 59, 62, 67], [60, 64, 67, 72]], line = [76, 79, 83, 79, 76, 74, 72, 74, 77, 76, 74, 72, 74, 79, 77, 74, 76, 79, 84, 83, 81, 79, 76, 72, 77, 81, 84, 81, 83, 79, 86, 83];
    const at = (when, run) => { if (when >= offset - .02) run(t + when - offset); };
    bars.forEach((chord, bar) => {
      const start = bar * 4 * beat, last = bar === bars.length - 1; at(start, w => { s.pad(w, o, [chord[0] - 12, ...chord], last ? 3.4 : 4.3 * beat, .11 + bar * .008); s.tone(w, o, { from: hz(chord[0] - 24), to: hz(chord[0] - 24), long: 2 * beat, gain: .22, type: 'triangle' }); });
      if (last) { at(start, w => { s.brass(w, o, chord, 2.6, .16); s.drum(w, o, 46, 1.2); s.crowd(w, o, 3, .3); }); return; }
      for (let i = 0; i < 8; i++) at(start + i * beat / 2, w => s.bell(w, o, chord[[0, 2, 1, 3, 2, 1, 3, 2][i]] + 12, .4, .085, 'wood'));
      for (let i = 0; i < 4; i++) { const note = line[(bar * 4 + i) % line.length]; at(start + i * beat, w => { s.bell(w, o, note, .9, .15); if (bar > 1) s.drum(w, o, i % 2 ? 74 : 54, i % 2 ? .28 : .5); if (bar > 3) s.noise(w + beat / 2, o, { type: 'highpass', from: 6000, to: 7000, long: .05, gain: .12 }); }); }
      if (bar > 3) at(start, w => s.brass(w, o, chord.slice(0, 3), 1.7 * beat, .085));
    });
  }

  class Studio extends Base {
    constructor(...rest) { super(...rest); this.studio = false; this.desk = null; }
    /* The desk: everything passes one limiter, so that ten explosions are dense rather than broken, and a second path leads
       through the echo of the street canyons. */
    room() {
      const c = this.context; if (this.desk?.context === c) return this.desk; if (!c.createConvolver || !c.createDynamicsCompressor || !c.createBiquadFilter || !c.createBuffer) return null;
      const dry = c.createGain(), send = c.createGain(), echo = c.createConvolver(), wet = c.createGain(), glue = c.createDynamicsCompressor(), out = c.createGain(), set = (p, v) => p.setValueAtTime(v, 0);
      const long = Math.floor(c.sampleRate * 2.3), hall = c.createBuffer(2, long, c.sampleRate);
      for (let side = 0; side < 2; side++) {
        const data = hall.getChannelData(side); let soft = 0;
        for (let i = 0; i < long; i++) { const age = i / c.sampleRate, dull = .55 * Math.exp(-age * 1.8) + .05; soft += ((Math.random() * 2 - 1) - soft) * dull; data[i] = soft * Math.exp(-age * 3.1) * Math.min(1, age / .012); }
        // The first answers come from the houses across the street.
        for (const [age, level] of [[.031, .5], [.047, .42], [.083, .34], [.127, .26], [.19, .2]]) { const i = Math.floor((age + side * .006) * c.sampleRate); for (let k = 0; k < 40; k++) data[i + k] += level * (1 - k / 40) * (Math.random() * 2 - 1); }
      }
      echo.buffer = hall; set(send.gain, 1); set(wet.gain, .5); set(out.gain, .82); set(glue.threshold, -20); set(glue.knee, 14); set(glue.ratio, 7); set(glue.attack, .003); set(glue.release, .24);
      dry.connect(glue); send.connect(echo); echo.connect(wet); wet.connect(glue); glue.connect(out); out.connect(c.destination);
      return this.desk = { context: c, dry, send, out };
    }
    // A place in the city: a stereo position, a loudness and its share of echo; far things are mostly echo.
    place(pan, loudness, share) {
      const c = this.context, desk = this.room(), node = c.createGain(), far = c.createGain(); let last = node;
      node.gain.setValueAtTime(loudness, 0); far.gain.setValueAtTime(share, 0);
      if (pan && c.createStereoPanner) { last = c.createStereoPanner(); last.pan.setValueAtTime(clamp(pan, -1, 1), 0); node.connect(last); }
      last.connect(desk.dry); last.connect(far); far.connect(desk.send); return node;
    }
    play(effect, offset = 0, how = {}) {
      const score = Object.hasOwn(SCORES, effect) ? SCORES[effect] : null; if (!this.studio || !score) return super.play(effect, offset, how);
      if (!this.enabled) return; this.unlock(); if (!this.available || !this.context) return; if (!this.room()) return super.play(effect, offset, how);
      const { pan = 0, volume = 1, delay = 0 } = how, close = ['select', 'tick', 'round', 'match', 'finale', 'miss', 'throw'].includes(effect);
      score(this, this.context.currentTime + .015 + delay, this.place(pan, volume, close ? .16 : effect === 'siren' ? 1.1 : .42), Math.max(0, Number(offset) || 0));
    }
    /* ---- Instruments ---- */
    keep(source, nodes, from, until) {
      this.voices.add(source); source.onended = () => { for (const n of [source, ...nodes]) n.disconnect(); this.voices.delete(source); }; source.start(from); source.stop(until);
    }
    // Loudness over time: up within `rise`, then down to nothing; `flat` holds it until shortly before the end.
    shape(gain, t, level, rise, long, flat = false) {
      const g = gain.gain; level = Math.max(.0002, level); g.setValueAtTime(0, t); g.linearRampToValueAtTime(level, t + Math.min(rise, long * .9)); if (flat) g.setValueAtTime(level, t + Math.max(rise, long - .05)); g.exponentialRampToValueAtTime(.0002, t + long);
    }
    noise(t, out, { type = 'lowpass', from, to, long, gain, q = .7, rise = .004 } = {}) {
      if (Array.isArray(t)) return super.noise(...arguments);
      const c = this.context, source = this.noiseSource(true); if (!source) return; const filter = c.createBiquadFilter(), level = c.createGain();
      filter.type = type; filter.Q.setValueAtTime(q, t); filter.frequency.setValueAtTime(from, t); filter.frequency.exponentialRampToValueAtTime(to, t + long);
      this.shape(level, t, gain, rise, long); source.connect(filter); filter.connect(level); level.connect(out); this.keep(source, [filter, level], t, t + long + .02);
    }
    wind(t, out, { from, over, to, long, gain, q = 1 }) {
      const c = this.context, source = this.noiseSource(true), filter = c.createBiquadFilter(), level = c.createGain();
      filter.type = 'bandpass'; filter.Q.setValueAtTime(q, t); filter.frequency.setValueAtTime(from, t); filter.frequency.exponentialRampToValueAtTime(over, t + long * .45); filter.frequency.exponentialRampToValueAtTime(to, t + long);
      this.shape(level, t, gain, long * .4, long); source.connect(filter); filter.connect(level); level.connect(out); this.keep(source, [filter, level], t, t + long + .02);
    }
    tone(t, out, { from, to, long, gain, type = 'sine', rise = .006, shake = 0, flat = false, dull = 0 }) {
      const c = this.context, voice = c.createOscillator(), level = c.createGain(), nodes = [level]; voice.type = type; voice.frequency.setValueAtTime(from, t); voice.frequency.exponentialRampToValueAtTime(Math.max(1, to), t + long);
      this.shape(level, t, gain, rise, long, flat); let last = voice;
      if (dull) { const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.setValueAtTime(dull, t); last.connect(f); last = f; nodes.push(f); }
      last.connect(level); level.connect(out);
      if (shake) { const lfo = c.createOscillator(), depth = c.createGain(); lfo.frequency.setValueAtTime(shake, t); depth.gain.setValueAtTime(from * .06, t); lfo.connect(depth); depth.connect(voice.frequency); this.keep(lfo, [depth], t, t + long); }
      this.keep(voice, nodes, t, t + long + .02);
    }
    sub(t, out, from, to, long, gain) { this.tone(t, out, { from, to, long, gain, rise: .005 }); this.tone(t, out, { from: from * 2, to: to * 2, long: long * .6, gain: gain * .35, type: 'triangle', rise: .004 }); }
    // An explosion has four parts: a crack, a punch in the chest, a rolling cloud and what comes down afterwards.
    blast(t, out, size) {
      this.noise(t, out, { type: 'highpass', from: 2200, to: 1200, long: .05, gain: .55, rise: .001 }); this.sub(t, out, 118 / Math.sqrt(size), 30, .55 + .3 * size, .85);
      this.noise(t, out, { type: 'lowpass', from: 3400, to: 130, long: .5 + .35 * size, gain: .95, rise: .002 }); this.noise(t + .05, out, { type: 'lowpass', from: 520, to: 60, long: 1.1 + .9 * size, gain: .7, rise: .08 });
      this.fall(t + .22, out, Math.round(16 * size), 1.1 + .5 * size, .42);
    }
    // Bricks and plaster: many small knocks, dense at first, then single ones.
    fall(t, out, count, long, gain) { for (let i = 0; i < count; i++) { const k = Math.random() ** 1.7, pitch = some(260, 2600); this.noise(t + k * long, out, { type: 'bandpass', from: pitch, to: pitch * .6, long: some(.03, .11), gain: gain * some(.25, 1) * (1 - k * .7), q: some(1.5, 5), rise: .001 }); } }
    glass(t, out, count, gain) { for (let i = 0; i < count; i++) { const pitch = some(2600, 7200); this.tone(t + Math.random() ** 1.5 * 1.1, out, { from: pitch, to: pitch * .985, long: some(.05, .28), gain: gain * some(.15, .6), rise: .001 }); } }
    metal(t, out, pitch, long, gain) { [1, 2.76, 5.4, 8.93, 3.9].forEach((m, i) => this.tone(t, out, { from: pitch * m, to: pitch * m * .992, long: long / (1 + i * .55), gain: gain / (1 + i * 1.1), rise: .001 })); this.noise(t, out, { type: 'bandpass', from: 2300, to: 900, long: .06, gain, q: 1.5, rise: .001 }); }
    water(t, out, long, gain) { this.noise(t, out, { type: 'bandpass', from: 1700, to: 520, long, gain, q: .6, rise: .03 }); this.noise(t + .05, out, { type: 'highpass', from: 3200, to: 4200, long: long * .8, gain: gain * .3, rise: .06 }); for (let i = 0; i < 12; i++) { const p = some(320, 1100); this.tone(t + .1 + Math.random() * long * .8, out, { from: p, to: p * 1.6, long: .07, gain: gain * .14 }); } }
    // Steel under load: a low saw through a narrow, wandering filter.
    groan(t, out, from, to, long, gain) {
      const c = this.context, filter = c.createBiquadFilter(), level = c.createGain(); filter.type = 'bandpass'; filter.Q.setValueAtTime(7, t); filter.frequency.setValueAtTime(from * 5, t); filter.frequency.linearRampToValueAtTime(to * 9, t + long * .5); filter.frequency.linearRampToValueAtTime(to * 4, t + long);
      this.shape(level, t, gain * 2.2, long * .3, long); filter.connect(level); level.connect(out);
      for (const m of [1, 1.013, 1.51]) { const voice = c.createOscillator(); voice.type = 'sawtooth'; voice.frequency.setValueAtTime(from * m, t); voice.frequency.linearRampToValueAtTime(to * m, t + long); voice.connect(filter); this.keep(voice, m === 1 ? [filter, level] : [], t, t + long + .02 + (m === 1 ? .02 : 0)); }
    }
    // A throat: a rough tone through the resonances of a large mouth, which opens with `open`.
    voice(t, out, { from, to, long, gain, open = .6, shake = 24 }) {
      const c = this.context, source = c.createOscillator(), breath = this.noiseSource(true), level = c.createGain(), nodes = [level]; source.type = 'sawtooth';
      source.frequency.setValueAtTime(from * .85, t); source.frequency.exponentialRampToValueAtTime(from, t + long * .25); source.frequency.exponentialRampToValueAtTime(to, t + long); this.shape(level, t, gain * 2.4, long * .22, long); level.connect(out);
      const air = c.createGain(); air.gain.setValueAtTime(.35, t); breath.connect(air); nodes.push(air);
      for (const [pitch, share, q] of [[300 + 360 * open, 1, 5], [820 + 380 * open, .6, 6], [2300, .2, 5]]) { const f = c.createBiquadFilter(), g = c.createGain(); f.type = 'bandpass'; f.Q.setValueAtTime(q, t); f.frequency.setValueAtTime(pitch * .8, t); f.frequency.linearRampToValueAtTime(pitch, t + long * .3); f.frequency.linearRampToValueAtTime(pitch * .7, t + long); g.gain.setValueAtTime(share, t); source.connect(f); air.connect(f); f.connect(g); g.connect(level); nodes.push(f, g); }
      const lfo = c.createOscillator(), depth = c.createGain(); lfo.frequency.setValueAtTime(shake, t); depth.gain.setValueAtTime(from * .09, t); lfo.connect(depth); depth.connect(source.frequency);
      this.keep(lfo, [depth], t, t + long); this.keep(breath, [], t, t + long); this.keep(source, nodes, t, t + long + .03);
    }
    roar(t, out, long, gain) { this.voice(t, out, { from: 118, to: 74, long, gain, open: 1, shake: 31 }); this.voice(t + .02, out, { from: 176, to: 101, long: long * .85, gain: gain * .5, open: .8, shake: 27 }); this.sub(t, out, 72, 48, long * .8, gain * .5); }
    chest(t, out, beats) { for (let i = 0; i < beats; i++) this.drum(t + i * .115 + some(0, .012), out, i % 2 ? 96 : 84, .5 + .2 * (i % 2)); }
    drum(t, out, pitch, gain) { this.tone(t, out, { from: pitch * 1.7, to: pitch * .8, long: .42, gain: gain * .8, rise: .002 }); this.noise(t, out, { type: 'lowpass', from: 1100, to: 200, long: .07, gain: gain * .45, rise: .001 }); }
    // People at their windows: a broad murmur in vowels, whistles, calls and clapping hands.
    crowd(t, out, long, gain) {
      for (const [pitch, share] of [[620, 1], [1150, .75], [2500, .3]]) this.noise(t, out, { type: 'bandpass', from: pitch * .85, to: pitch * 1.1, long, gain: gain * share * .8, q: 1.4, rise: long * .22 });
      for (let i = 0; i < 12; i++) { const p = some(260, 620), l = some(.35, .8); this.voice(t + some(.05, long - l), out, { from: p, to: p * some(.8, 1.35), long: l, gain: gain * .1, open: some(.5, 1), shake: 6 }); }
      for (let i = 0, n = Math.round(long * 20); i < n; i++) { const k = i / n; this.noise(t + .15 + k * (long - .3) + some(0, .04), out, { type: 'bandpass', from: some(900, 1900), to: 800, long: .03, gain: gain * some(.2, .7) * Math.sin((k * .8 + .15) * Math.PI), q: 1.6, rise: .001 }); }
    }
    // Struck bars: `wood` is a marimba, otherwise a small bell.
    bell(t, out, note, long, gain, kind = 'bell') { const f = hz(note); for (const [m, share, stay] of kind === 'wood' ? [[1, 1, 1], [3.93, .3, .25], [9.2, .1, .1]] : [[1, 1, 1], [2.01, .35, .6], [3.01, .16, .35], [5.4, .08, .18]]) this.tone(t, out, { from: f * m, to: f * m, long: long * stay, gain: gain * share, rise: .002 }); }
    pad(t, out, notes, long, gain) { for (const n of notes) for (const d of [-.07, .07]) this.tone(t, out, { from: hz(n + d), to: hz(n + d), long, gain: gain / notes.length * 1.3, type: 'sawtooth', rise: long * .25, dull: 700 + hz(n) }); }
    brass(t, out, notes, long, gain) { for (const n of notes) for (const d of [-.05, .06]) this.tone(t, out, { from: hz(n + d), to: hz(n + d), long: long + .12, gain: gain * .6, type: 'sawtooth', rise: .035, flat: true, dull: 900 + hz(n) * 2.2 }); }
    /* ---- The city between the throws: traffic on both sides, wind that wanders, surf, rain; now and then a bird, a horn
       or a crow. The game asks twice a second, which also winds up the little things. ---- */
    setAmbience(layers) {
      if (!this.studio) return super.setAmbience(layers); const key = layers ? JSON.stringify(layers) : ''; if (!key) { this.stopAmbience(); return; }
      if (!this.enabled || !this.available || this.context?.state !== 'running') return; if (!this.room()) return super.setAmbience(layers); if (this.ambience?.key === key) { this.details(layers); return; }
      this.stopAmbience(); const c = this.context, now = c.currentTime, nodes = [], sources = [], desk = this.room();
      const bed = (type, pitch, q, volume, pan, sway, rate, wander = 0) => {
        if (!(volume > 0)) return; const source = this.noiseSource(true), f = c.createBiquadFilter(), g = c.createGain(), side = c.createStereoPanner?.(); f.type = type; f.Q.setValueAtTime(q, now); f.frequency.setValueAtTime(pitch, now); g.gain.setValueAtTime(0, now); g.gain.linearRampToValueAtTime(volume, now + 2.4);
        source.connect(f); f.connect(g); if (side) { side.pan.setValueAtTime(pan, now); g.connect(side); side.connect(desk.dry); nodes.push(side); } else g.connect(desk.dry); source.playbackRate?.setValueAtTime(1 + pan * .07, now); source.start(now, pan < 0 ? .7 : 0); sources.push(source); nodes.push(source, f, g);
        for (const [param, depth, speed] of [[g.gain, volume * sway, rate], [f.frequency, pitch * wander, rate * .61]]) if (depth) { const lfo = c.createOscillator(), d = c.createGain(); lfo.frequency.setValueAtTime(speed, now); d.gain.setValueAtTime(depth, now); lfo.connect(d); d.connect(param); lfo.start(now); sources.push(lfo); nodes.push(lfo, d); }
      };
      for (const pan of [-.7, .7]) {
        const r = 1 + pan * .13; bed('lowpass', 130, .6, .16 * (layers.traffic || 0), pan, .3, .05 * r); bed('bandpass', 520, .7, .016 * (layers.traffic || 0), pan, .5, .09 * r, .2);
        bed('bandpass', 380, 1.1, .06 * (layers.wind || 0), pan, .6, .11 * r, .45); bed('bandpass', 1300, 3, .010 * (layers.wind || 0) ** 2, pan, .8, .17 * r, .3);
        bed('lowpass', 560, .5, .055 * (layers.sea || 0), pan, .75, .10 * r, .35); bed('highpass', 2400, .5, .024 * (layers.rain || 0), pan, .15, .2 * r); bed('bandpass', 900, .8, .014 * (layers.rain || 0), pan, .2, .15 * r);
      }
      this.ambience = { key, sources, nodes }; this.nextDetail = now + 3;
    }
    details(layers) {
      const now = this.context.currentTime; if (now < (this.nextDetail || 0) || this.voices.size > 40) return; this.nextDetail = now + some(3, 8); const pan = some(-.9, .9), dice = Math.random();
      if (layers.birds && dice < .6) { const o = this.place(pan, .05, .7), p = some(2600, 4200); for (let i = 0, n = Math.round(some(3, 7)); i < n; i++) this.tone(now + i * some(.09, .15), o, { from: p * some(.9, 1.15), to: p * some(.8, 1.3), long: .08, gain: .7 }); }
      else if (layers.sea > .5 && dice < .8) { const o = this.place(pan, .05, .9); for (let i = 0; i < 3; i++) this.tone(now + i * .34, o, { from: 1250, to: 820, long: .28, gain: .6, type: 'triangle', shake: 11 }); }
      else if (layers.traffic > .3) { if (dice < .5) this.wind(now, this.place(pan, .16, .8), { from: 180, over: 620, to: 210, long: 2.6, gain: .7, q: .8 }); else { const o = this.place(pan, .035, 1.2); for (const m of [392, 494]) for (const d of [0, .24]) this.tone(now + d, o, { from: m, to: m, long: .17, gain: .8, type: 'sawtooth', flat: true, dull: 1300 }); } }
    }
  }
  if (typeof module !== 'undefined' && module.exports) module.exports = { Studio, SCORES };
  else root.GorillaStudio = Studio;
})(typeof globalThis !== 'undefined' ? globalThis : this);
