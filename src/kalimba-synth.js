/**
 * Physical-inspired Web Audio API kalimba tine synthesizer.
 * Models the warm fundamental, fast-decaying metallic cantilever overtones
 * (~6.27x bar mode and ~2.9x harmonic shimmer), and gentle thumbnail pluck transient.
 */

export class KalimbaSynth {
  constructor() {
    this.ctx = null;
    this.masterGain = null;
  }

  ensureContext() {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = 0.55;
      this.masterGain.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume();
    }
    return this.ctx;
  }

  /**
   * Pluck a synthetic kalimba tine at the specified frequency.
   * @param {number} freq - Fundamental frequency in Hz
   * @param {number} duration - Decay time in seconds
   */
  pluck(freq, duration = 2.1) {
    const ctx = this.ensureContext();
    const now = ctx.currentTime;

    // Higher tines naturally decay a bit faster than lower tines
    const pitchDecayScale = Math.max(0.55, Math.min(1.25, 440 / freq));
    const totalDur = duration * pitchDecayScale;

    const noteGain = ctx.createGain();
    noteGain.gain.setValueAtTime(0.0001, now);
    noteGain.gain.linearRampToValueAtTime(0.85, now + 0.006);
    noteGain.gain.exponentialRampToValueAtTime(0.28, now + 0.14 * pitchDecayScale);
    noteGain.gain.exponentialRampToValueAtTime(0.0001, now + totalDur);
    noteGain.connect(this.masterGain);

    // 1. Primary warm fundamental (pure sine)
    const osc1 = ctx.createOscillator();
    osc1.type = 'sine';
    osc1.frequency.setValueAtTime(freq, now);
    const gain1 = ctx.createGain();
    gain1.gain.value = 0.78;
    osc1.connect(gain1);
    gain1.connect(noteGain);

    // 2. Soft 2nd harmonic warmth (subtle wooden body resonance)
    const osc2 = ctx.createOscillator();
    osc2.type = 'triangle';
    osc2.frequency.setValueAtTime(freq * 2, now);
    const gain2 = ctx.createGain();
    gain2.gain.setValueAtTime(0.14, now);
    gain2.gain.exponentialRampToValueAtTime(0.001, now + 0.25 * pitchDecayScale);
    osc2.connect(gain2);
    gain2.connect(noteGain);

    // 3. Characteristic kalimba metallic tine overtone (~6.27x cantilever mode, clamped below Nyquist)
    const overtoneFreq = Math.min(freq * 6.267, ctx.sampleRate * 0.42);
    const osc3 = ctx.createOscillator();
    osc3.type = 'sine';
    osc3.frequency.setValueAtTime(overtoneFreq, now);
    const gain3 = ctx.createGain();
    gain3.gain.setValueAtTime(0.16, now);
    gain3.gain.exponentialRampToValueAtTime(0.0001, now + 0.065);
    osc3.connect(gain3);
    gain3.connect(noteGain);

    // 4. Subtle thumbnail pluck click (short filtered noise burst)
    const clickLen = Math.floor(ctx.sampleRate * 0.014);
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
    clickGain.gain.value = 0.12;
    clickSrc.connect(clickFilter);
    clickFilter.connect(clickGain);
    clickGain.connect(this.masterGain);

    osc1.start(now);
    osc2.start(now);
    osc3.start(now);
    clickSrc.start(now);

    const stopAt = now + totalDur + 0.05;
    osc1.stop(stopAt);
    osc2.stop(stopAt);
    osc3.stop(now + 0.12);
  }

  /**
   * Gentle confirmation chime when a tine locks in-tune.
   */
  playInTuneChime() {
    const ctx = this.ensureContext();
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(1046.5, now); // C6 soft bell
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.08, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.28);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.3);
  }
}
