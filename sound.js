/* Small PC-speaker-style synthesizer. Audio starts only after a player gesture. */
(function (root) {
  'use strict';
  const EFFECTS = {
    throw: [[440, 880, .09], [660, 220, .13]],
    // Explosions get a short sub-bass thump, a cracking transient and a dusty tail.
    building: [[112, 30, .18], [340, 78, .075], [82, 23, .22], [50, 16, .3]],
    gorilla: [[165, 38, .19], [460, 102, .085], [110, 25, .25], [62, 16, .36]],
    miss: [[220, 110, .12], [110, 55, .15]],
    round: [[262, 262, .09], [330, 330, .09], [392, 392, .09], [523, 523, .22]],
    match: [[262, 262, .10], [330, 330, .10], [392, 392, .10], [523, 523, .15], [392, 392, .10], [659, 659, .28]],
    // PC-speaker melodies that last for the whole 2.4 second dance.
    cheer: [[262, 262, .16], [330, 330, .16], [392, 392, .16], [330, 330, .16], [294, 294, .16], [349, 349, .16], [440, 440, .16], [349, 349, .16], [262, 262, .16], [330, 330, .16], [392, 392, .16], [523, 523, .16], [392, 392, .16], [523, 523, .16]],
    champion: [[330, 330, .16], [392, 392, .16], [523, 523, .16], [659, 659, .16], [523, 523, .16], [659, 659, .16], [784, 784, .16], [659, 659, .16], [523, 523, .16], [784, 784, .16], [1047, 1047, .16], [784, 784, .16], [1047, 1047, .16], [1047, 1047, .16]]
  };
  // Four melodic phrases, then a held tonic: a complete twenty-second ending.
  EFFECTS.finale = [
    [523,659,784,1047,988,784,659,784,880,784,659,587,659,784,1047,784],
    [698,880,1047,1175,1047,880,698,880,784,659,523,659,587,659,784,988],
    [523,659,784,1047,1319,1175,1047,784,880,1047,1175,1047,880,784,659,784],
    [698,880,1047,880,784,988,1175,988,1047,784,659,784,1047,1319,1568,1319]
  ].flat().map(hz => [hz, hz, .285]).concat([[1047, 1047, .785]]);
  // 3D city sounds combine the speaker voice with filtered noise:
  // noise = [filter, startHz, endHz, seconds, volume, delay?]
  const CITY = {
    blast: { tones: [[96, 26, .2], [54, 16, .34]], noise: [['lowpass', 2600, 120, .7, .34]] },
    heavyblast: { tones: [[74, 20, .3], [40, 14, .5]], noise: [['lowpass', 1900, 70, 1.15, .46]] },
    thud: { tones: [[90, 32, .14]], noise: [['lowpass', 900, 160, .28, .2]] },
    gas: { tones: [[130, 24, .24], [60, 15, .42]], noise: [['highpass', 1800, 5200, .12, .13], ['lowpass', 3400, 90, 1.1, .42, .06]] },
    watertank: { tones: [[210, 70, .12]], noise: [['bandpass', 700, 2600, .3, .22], ['bandpass', 1900, 420, 1.1, .2, .16]] },
    splash: { tones: [[320, 120, .1]], noise: [['bandpass', 1400, 500, .55, .24]] },
    collapse: { tones: [[58, 20, .5], [36, 15, .6]], noise: [['lowpass', 420, 90, 1.9, .5], ['bandpass', 1500, 320, 1.1, .13, .1]] },
    // A whole tower: groaning steel, a long roll and the ground answering late.
    topple: { tones: [[128, 88, .5], [92, 60, .5], [46, 20, 1.3]], noise: [['bandpass', 520, 210, 1.1, .12], ['lowpass', 190, 60, 3.8, .55, .25], ['lowpass', 900, 70, 1.7, .4, 2.2]] },
    crash: { tones: [[84, 18, .5], [44, 14, .6]], noise: [['lowpass', 1500, 60, 1.4, .5], ['bandpass', 2600, 500, .7, .12, .1]] },
    creak: { tones: [[148, 171, .34], [163, 118, .26], [196, 131, .42]], noise: [['bandpass', 900, 380, .9, .05]], volume: .017 },
    bounce: { tones: [[190, 520, .09], [520, 300, .12]], noise: [['bandpass', 1200, 500, .1, .1]] },
    push: { tones: [[240, 90, .3]], noise: [['bandpass', 500, 2400, .45, .28]] },
    crane: { tones: [[330, 190, .28], [250, 120, .34], [70, 24, .3]], noise: [['bandpass', 1100, 260, .7, .2, .55]] },
    crate: { tones: [[523, 523, .07], [659, 659, .07], [784, 1047, .18]], noise: [['bandpass', 2400, 900, .12, .13]] },
    airship: { tones: [[784, 392, .16], [523, 131, .5]], noise: [['bandpass', 2600, 300, 1, .2]] },
    split: { tones: [[660, 990, .055], [740, 1110, .055], [830, 1245, .08]], noise: [] },
    sun: { tones: [[784, 1047, .08], [1047, 1568, .16]], noise: [] },
    nearmiss: { tones: [[880, 540, .16]], noise: [['bandpass', 3000, 700, .34, .24]] },
    fall: { tones: [[620, 90, .75], [60, 24, .2]], noise: [['lowpass', 700, 120, .3, .3, .72]] },
    siren: { tones: [[660, 660, .3], [880, 880, .3], [660, 660, .3], [880, 880, .3], [660, 660, .3], [880, 880, .3]], noise: [], volume: .013, delay: 1.1 },
    // Leaving a roof, landing on the next one, and the two moments that turn a round around.
    jump: { tones: [[180, 620, .2], [620, 480, .12]], noise: [['bandpass', 700, 2200, .4, .14]] },
    landed: { tones: [[120, 46, .16], [70, 32, .2]], noise: [['lowpass', 1100, 140, .4, .3], ['bandpass', 1800, 600, .5, .07, .08]] },
    lastchance: { tones: [[98, 98, .16], [98, 98, .16], [98, 98, .16], [131, 131, .16], [156, 156, .16], [196, 208, .6]], noise: [['lowpass', 260, 80, .3, .3], ['lowpass', 260, 80, .3, .3, .52], ['bandpass', 900, 3200, 1.1, .08, .3]], delay: .35 },
    draw: { tones: [[523, 523, .16], [392, 392, .16], [523, 523, .16], [392, 392, .16], [330, 311, .3], [262, 247, .55]], noise: [], delay: .5 },
    // A round for two points: the bell rings twice, the second time higher.
    double: { tones: [[523, 523, .09], [784, 784, .2], [659, 659, .09], [1047, 1047, .34]], noise: [['bandpass', 1600, 4200, .5, .07, .3]], delay: .15 },
    // The last flight of the match.
    rocket: { tones: [[44, 30, .8], [38, 60, 1.4]], noise: [['lowpass', 180, 900, 1.2, .3], ['lowpass', 1400, 160, 4.6, .42, .9], ['bandpass', 2600, 700, 2.4, .08, .9]], volume: .03 },
    select: { tones: [[420, 560, .035]], noise: [], volume: .025 },
    tick: { tones: [[300, 300, .012]], noise: [], volume: .016 }
  };
  class Sound {
    constructor(createContext = () => new (root.AudioContext || root.webkitAudioContext)()) {
      this.createContext = createContext; this.context = null;
      this.enabled = true; this.available = true; this.voices = new Set();
      this.ambience = null; this.noiseBuffer = null;
    }
    unlock() {
      if (!this.enabled || !this.available) return;
      try {
        if (!this.context) this.context = this.createContext();
        if (this.context.state === 'suspended') {
          // A rejected audio permission must never interrupt the game.
          this.context.resume().catch(() => { this.available = false; this.stop(); });
        }
      } catch { this.available = false; }
    }
    setEnabled(enabled) {
      this.enabled = enabled;
      if (!enabled) this.stop();
      else this.unlock();
    }
    stop() {
      for (const voice of this.voices) { try { voice.stop(); } catch { /* Already ended. */ } }
      this.voices.clear();
      this.stopAmbience();
    }
    // Returns the node to connect to: a stereo position where the browser offers one.
    output(pan) {
      const context = this.context;
      if (!pan || !context.createStereoPanner) return { node: context.destination, release() {} };
      const panner = context.createStereoPanner();
      panner.pan.setValueAtTime(Math.max(-1, Math.min(1, pan)), context.currentTime);
      panner.connect(context.destination);
      return { node: panner, release: () => panner.disconnect() };
    }
    noiseSource(loop = false) {
      const context = this.context;
      if (!context.createBufferSource || !context.createBuffer || !context.createBiquadFilter) return null;
      if (!this.noiseBuffer) {
        const length = Math.floor(context.sampleRate * 2);
        this.noiseBuffer = context.createBuffer(1, length, context.sampleRate);
        const samples = this.noiseBuffer.getChannelData(0);
        for (let i = 0; i < length; i++) samples[i] = Math.random() * 2 - 1;
      }
      const source = context.createBufferSource();
      source.buffer = this.noiseBuffer; source.loop = loop;
      return source;
    }
    noise([type, startHz, endHz, duration, volume, delay = 0], time, output, scale) {
      const source = this.noiseSource(true); if (!source) return;
      const context = this.context, filter = context.createBiquadFilter(), gain = context.createGain();
      time += delay;
      filter.type = type; filter.frequency.setValueAtTime(startHz, time);
      filter.frequency.exponentialRampToValueAtTime(endHz, time + duration);
      gain.gain.setValueAtTime(0, time);
      gain.gain.linearRampToValueAtTime(volume * scale, time + .008);
      gain.gain.exponentialRampToValueAtTime(.0008, time + duration);
      source.connect(filter); filter.connect(gain); gain.connect(output);
      this.voices.add(source);
      source.onended = () => { source.disconnect(); filter.disconnect(); gain.disconnect(); this.voices.delete(source); };
      source.start(time); source.stop(time + duration + .02);
    }
    play(effect, offset = 0, { pan = 0, volume: loudness = 1, delay = 0 } = {}) {
      const city = Object.hasOwn(CITY, effect) ? CITY[effect] : null;
      const notes = city ? city.tones : EFFECTS[effect];
      if (!this.enabled || !notes) return;
      this.unlock();
      if (!this.available || !this.context) return;
      const context = this.context, output = this.output(pan);
      let time = context.currentTime + .01 + (city?.delay || 0) + delay, elapsed = 0;
      if (city) for (const layer of city.noise) this.noise(layer, time, output.node, loudness);
      offset = Math.max(0, Number(offset) || 0);
      for (const [startHz, endHz, noteDuration] of notes) {
        const skipped = Math.max(0, offset - elapsed); elapsed += noteDuration + .015;
        if (skipped >= noteDuration) continue;
        const duration = noteDuration - skipped;
        const voice = context.createOscillator(), gain = context.createGain();
        voice.type = 'square'; voice.frequency.setValueAtTime(startHz, time);
        voice.frequency.exponentialRampToValueAtTime(endHz, time + duration);
        gain.gain.setValueAtTime(0, time);
        const volume = (city ? city.volume ?? .06 : effect === 'finale' ? .035 : ['building', 'gorilla'].includes(effect) ? .098 : .055) * loudness;
        gain.gain.linearRampToValueAtTime(volume, time + Math.min(.006, duration / 2));
        gain.gain.exponentialRampToValueAtTime(.001, time + duration);
        gain.gain.setValueAtTime(0, time + duration + .005);
        voice.connect(gain); gain.connect(output.node);
        this.voices.add(voice);
        voice.onended = () => { voice.disconnect(); gain.disconnect(); this.voices.delete(voice); };
        voice.start(time); voice.stop(time + duration + .01);
        time += duration + .015;
      }
    }
    /* A quiet bed of filtered noise. `layers` maps wind/rain/sea/traffic to 0..1.
       It never creates an audio context itself, so it waits for the first real sound. */
    setAmbience(layers) {
      const key = layers ? JSON.stringify(layers) : '';
      if (!key) { this.stopAmbience(); return; }
      if (!this.enabled || !this.available || this.context?.state !== 'running' || this.ambience?.key === key) return;
      this.stopAmbience();
      const context = this.context, nodes = [], sources = [];
      const add = (type, hz, volume, swell, rate) => {
        const source = volume > 0 && this.noiseSource(true); if (!source) return;
        const filter = context.createBiquadFilter(), gain = context.createGain();
        filter.type = type; filter.frequency.setValueAtTime(hz, context.currentTime);
        gain.gain.setValueAtTime(0, context.currentTime);
        gain.gain.linearRampToValueAtTime(volume, context.currentTime + 1.6);
        source.connect(filter); filter.connect(gain); gain.connect(context.destination);
        source.start(context.currentTime); sources.push(source); nodes.push(source, filter, gain);
        if (!swell) return;
        // A slow oscillator makes gusts and waves breathe.
        const lfo = context.createOscillator(), depth = context.createGain();
        lfo.type = 'sine'; lfo.frequency.setValueAtTime(rate, context.currentTime);
        depth.gain.setValueAtTime(volume * swell, context.currentTime);
        lfo.connect(depth); depth.connect(gain.gain); lfo.start(context.currentTime);
        sources.push(lfo); nodes.push(lfo, depth);
      };
      add('lowpass', 170, .03 * (layers.traffic || 0), .2, .07);
      add('bandpass', 420, .034 * (layers.wind || 0), .6, .13);
      add('lowpass', 620, .03 * (layers.sea || 0), .8, .11);
      add('highpass', 2600, .013 * (layers.rain || 0), .1, .21);
      this.ambience = { key, sources, nodes };
    }
    stopAmbience() {
      if (!this.ambience) return;
      for (const source of this.ambience.sources) { try { source.stop(); } catch { /* Already ended. */ } }
      for (const node of this.ambience.nodes) node.disconnect();
      this.ambience = null;
    }
  }
  if (typeof module !== 'undefined' && module.exports) module.exports = { Sound, CITY };
  else root.GorillaSound = Sound;
})(typeof globalThis !== 'undefined' ? globalThis : this);
