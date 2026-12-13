/**
 * Polyphonic physical-inspired Web Audio API kalimba synthesizer.
 * Features:
 * - Soft dynamics limiter so chords & glissandos never clip
 * - 3 acoustic tone characters: mahogany (warm hollow), solid (bright clear), musicbox (crystalline)
 * - Procedural stereo impulse-response reverb (off / room / hall) with zero external audio files
 */

const TONE_PROFILES = {
  mahogany: {
    fundamentalGain: 0.78,
    secondHarmonicType: 'triangle',
    secondHarmonicGain: 0.16,
    secondHarmonicDecay: 0.28,
    overtoneRatio: 6.267,
    overtoneGain: 0.14,
    overtoneDecay: 0.065,
    clickGain: 0.13,
    baseDuration: 2.15,
  },
  solid: {
    fundamentalGain: 0.72,
    secondHarmonicType: 'sine',
    secondHarmonicGain: 0.22,
    secondHarmonicDecay: 0.42,
    overtoneRatio: 6.267,
    overtoneGain: 0.19,
    overtoneDecay: 0.095,
    clickGain: 0.1,
    baseDuration: 2.65,
  },
  musicbox: {
    fundamentalGain: 0.65,
    secondHarmonicType: 'sine',
    secondHarmonicGain: 0.28,
    secondHarmonicDecay: 0.55,
    overtoneRatio: 3.004,
    overtoneGain: 0.22,
    overtoneDecay: 0.22,
    clickGain: 0.07,
    baseDuration: 2.45,
  },
};

const REVERB_PRESETS = {
  off: { wet: 0, seconds: 0.1, decay: 2 },
  room: { wet: 0.24, seconds: 1.35, decay: 2.8 },
  hall: { wet: 0.44, seconds: 2.6, decay: 2.2 },
};

export class KalimbaSynth {
  constructor() {
    this.ctx = null;
    this.masterGain = null;
    this.dryGain = null;
    this.wetGain = null;
    this.convolver = null;
    this.limiter = null;

    this.tone = 'mahogany';
    this.reverb = 'room';
    this.volume = 0.72;
    this.irCache = new Map();
  }

  ensureContext() {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AudioCtx();

      this.limiter = this.ctx.createDynamicsCompressor();
      this.limiter.threshold.value = -10;
      this.limiter.knee.value = 18;
      this.limiter.ratio.value = 8;
      this.limiter.attack.value = 0.003;
      this.limiter.release.value = 0.14;

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.volume * 0.75;

      this.dryGain = this.ctx.createGain();
      this.dryGain.gain.value = 1.0;

      this.wetGain = this.ctx.createGain();
      this.wetGain.gain.value = 0;

      this.convolver = this.ctx.createConvolver();

      // Signal chain:
      // voice -> dryGain -> limiter -> masterGain -> destination
      // voice -> convolver -> wetGain -> limiter -> masterGain -> destination
      this.dryGain.connect(this.limiter);
      this.convolver.connect(this.wetGain);
      this.wetGain.connect(this.limiter);
      this.limiter.connect(this.masterGain);
      this.masterGain.connect(this.ctx.destination);

      this.applyReverbPreset(this.reverb);
    }

    if (this.ctx.state === 'suspended') {
      this.ctx.resume();
    }
    return this.ctx;
  }

  setTone(toneName) {
    if (TONE_PROFILES[toneName]) {
      this.tone = toneName;
    }
  }

  setVolume(val) {
    this.volume = Math.max(0, Math.min(1, val));
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.volume * 0.75, this.ctx.currentTime, 0.02);
    }
  }

  setReverb(mode) {
    if (!REVERB_PRESETS[mode]) return;
    this.reverb = mode;
    if (this.ctx) {
      this.applyReverbPreset(mode);
    }
  }

  applyReverbPreset(mode) {
    const preset = REVERB_PRESETS[mode] || REVERB_PRESETS.off;
    if (!this.ctx || !this.convolver || !this.wetGain) return;

    if (mode === 'off') {
      this.wetGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.03);
      return;
    }

    let ir = this.irCache.get(mode);
    if (!ir) {
      ir = this.createImpulseResponse(preset.seconds, preset.decay);
      this.irCache.set(mode, ir);
    }
    this.convolver.buffer = ir;
    this.wetGain.gain.setTargetAtTime(preset.wet, this.ctx.currentTime, 0.03);
  }

  createImpulseResponse(seconds, decay) {
    const rate = this.ctx.sampleRate;
    const length = Math.floor(rate * seconds);
    const impulse = this.ctx.createBuffer(2, length, rate);

    for (let ch = 0; ch < 2; ch++) {
      const data = impulse.getChannelData(ch);
      let prev = 0;
      for (let i = 0; i < length; i++) {
        const env = Math.pow(1 - i / length, decay);
        // Gentle low-pass smoothing for warm wooden acoustics
        const white = Math.random() * 2 - 1;
        prev = prev * 0.52 + white * 0.48;
        data[i] = prev * env;
      }
    }
    return impulse;
  }

  /**
   * Pluck a synthetic kalimba tine at the specified frequency.
   * @param {number} freq - Fundamental frequency in Hz
   * @param {object} options
   * @param {number} options.velocity - Pluck intensity 0.2..1.0
   * @param {boolean} options.dryOnly - Skip reverb (used for tuner reference tones)
   */
  pluck(freq, { velocity = 0.85, dryOnly = false } = {}) {
    const ctx = this.ensureContext();
    const now = ctx.currentTime;
    const profile = TONE_PROFILES[this.tone] || TONE_PROFILES.mahogany;

    // Higher tines naturally decay a bit faster than lower tines
    const pitchDecayScale = Math.max(0.52, Math.min(1.25, 440 / freq));
    const totalDur = profile.baseDuration * pitchDecayScale;

    const noteGain = ctx.createGain();
    noteGain.gain.setValueAtTime(0.0001, now);
    noteGain.gain.linearRampToValueAtTime(velocity, now + 0.005);
    noteGain.gain.exponentialRampToValueAtTime(velocity * 0.34, now + 0.14 * pitchDecayScale);
    noteGain.gain.exponentialRampToValueAtTime(0.0001, now + totalDur);

    noteGain.connect(this.dryGain);
    if (!dryOnly && this.reverb !== 'off') {
      noteGain.connect(this.convolver);
    }

    // 1. Primary warm fundamental
    const osc1 = ctx.createOscillator();
    osc1.type = 'sine';
    osc1.frequency.setValueAtTime(freq, now);
    const gain1 = ctx.createGain();
    gain1.gain.value = profile.fundamentalGain;
    osc1.connect(gain1);
    gain1.connect(noteGain);

    // 2. 2nd harmonic warmth
    const osc2 = ctx.createOscillator();
    osc2.type = profile.secondHarmonicType;
    osc2.frequency.setValueAtTime(freq * 2, now);
    const gain2 = ctx.createGain();
    gain2.gain.setValueAtTime(profile.secondHarmonicGain, now);
    gain2.gain.exponentialRampToValueAtTime(0.0008, now + profile.secondHarmonicDecay * pitchDecayScale);
    osc2.connect(gain2);
    gain2.connect(noteGain);

    // 3. Characteristic kalimba metallic cantilever overtone
    const overtoneFreq = Math.min(freq * profile.overtoneRatio, ctx.sampleRate * 0.42);
    const osc3 = ctx.createOscillator();
    osc3.type = 'sine';
    osc3.frequency.setValueAtTime(overtoneFreq, now);
    const gain3 = ctx.createGain();
    gain3.gain.setValueAtTime(profile.overtoneGain, now);
    gain3.gain.exponentialRampToValueAtTime(0.0001, now + profile.overtoneDecay);
    osc3.connect(gain3);
    gain3.connect(noteGain);

    // 4. Subtle thumbnail pluck transient
    const clickLen = Math.floor(ctx.sampleRate * 0.013);
    const clickBuf = ctx.createBuffer(1, clickLen, ctx.sampleRate);
    const clickData = clickBuf.getChannelData(0);
    for (let i = 0; i < clickLen; i++) {
      clickData[i] = (Math.random() * 2 - 1) * Math.exp(-i / (clickLen * 0.22));
    }
    const clickSrc = ctx.createBufferSource();
    clickSrc.buffer = clickBuf;
    const clickFilter = ctx.createBiquadFilter();
    clickFilter.type = 'bandpass';
    clickFilter.frequency.value = Math.min(freq * 3.5, 4200);
    clickFilter.Q.value = 1.6;
    const clickGain = ctx.createGain();
    clickGain.gain.value = profile.clickGain * velocity;
    clickSrc.connect(clickFilter);
    clickFilter.connect(clickGain);
    clickGain.connect(this.dryGain);

    osc1.start(now);
    osc2.start(now);
    osc3.start(now);
    clickSrc.start(now);

    const stopAt = now + totalDur + 0.05;
    osc1.stop(stopAt);
    osc2.stop(stopAt);
    osc3.stop(now + profile.overtoneDecay + 0.08);
  }
}
