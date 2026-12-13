/**
 * Polyphonic, speaker-safe Web Audio API kalimba synthesizer.
 *
 * Acoustic protections against smartphone & laptop speaker buzz/rattle:
 * - Conservative per-voice gain staging + frequency-dependent loudness leveling
 * - Same-note physical damping (prevents phase-stacking overload when tapping a key repeatedly)
 * - Polyphony voice cap (max 10 simultaneous voices with smooth oldest-voice fade)
 * - Master speaker-protection chain: 135 Hz HPF -> 3.2 kHz resonance dip -> 6.2 kHz LPF
 *   -> DynamicsCompressor -> tanh soft-clipper ceiling -> masterGain
 * - Band-limited stereo impulse-response reverb (280 Hz - 4.2 kHz) to prevent muddy buildup
 */

const TONE_PROFILES = {
  mahogany: {
    fundamentalGain: 0.72,
    secondHarmonicType: 'sine',
    secondHarmonicGain: 0.14,
    secondHarmonicDecay: 0.26,
    overtoneRatio: 6.267,
    overtoneGain: 0.08,
    overtoneDecay: 0.055,
    clickGain: 0.045,
    attackSec: 0.011,
    baseDuration: 2.05,
  },
  solid: {
    fundamentalGain: 0.68,
    secondHarmonicType: 'sine',
    secondHarmonicGain: 0.18,
    secondHarmonicDecay: 0.38,
    overtoneRatio: 6.267,
    overtoneGain: 0.1,
    overtoneDecay: 0.08,
    clickGain: 0.035,
    attackSec: 0.01,
    baseDuration: 2.45,
  },
  musicbox: {
    fundamentalGain: 0.64,
    secondHarmonicType: 'sine',
    secondHarmonicGain: 0.22,
    secondHarmonicDecay: 0.48,
    overtoneRatio: 3.004,
    overtoneGain: 0.11,
    overtoneDecay: 0.18,
    clickGain: 0.025,
    attackSec: 0.009,
    baseDuration: 2.3,
  },
};

const REVERB_PRESETS = {
  off: { wet: 0, seconds: 0.1, decay: 2 },
  room: { wet: 0.18, seconds: 1.25, decay: 3.0 },
  hall: { wet: 0.32, seconds: 2.3, decay: 2.4 },
};

const MAX_POLYPHONY = 10;

/**
 * Create a smooth tanh soft-clipping curve capped at a speaker-safe ceiling (~0.62 = -4.1 dBFS)
 * so rapid chords/glissandos never hard-clip or rattle micro-speakers.
 */
function createSoftClipCurve(ceiling = 0.62, drive = 1.35, samples = 2048) {
  const curve = new Float32Array(samples);
  const norm = Math.tanh(drive);
  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / (samples - 1) - 1; // -1 .. +1
    curve[i] = (Math.tanh(x * drive) / norm) * ceiling;
  }
  return curve;
}

/**
 * Gentle frequency-dependent trim:
 * - Low notes (F3-E4) excite smartphone speaker resonance most easily -> gentle trim
 * - High notes (C6-E6) can sound piercing -> gentle trim
 */
function frequencySpeakerTrim(freq) {
  let trim = 1.0;
  if (freq < 360) {
    // Smoothly scale from 0.72 at 170 Hz up to 1.0 at 360 Hz
    const t = Math.max(0, Math.min(1, (freq - 170) / 190));
    trim *= 0.72 + 0.28 * t;
  }
  if (freq > 880) {
    // Smoothly scale from 1.0 at 880 Hz down to 0.80 at 1500 Hz
    const t = Math.max(0, Math.min(1, (freq - 880) / 620));
    trim *= 1.0 - 0.2 * t;
  }
  return trim;
}

export class KalimbaSynth {
  constructor() {
    this.ctx = null;
    this.masterGain = null;
    this.dryGain = null;
    this.wetGain = null;
    this.convolver = null;
    this.reverbHpf = null;
    this.reverbLpf = null;
    this.speakerHpf = null;
    this.presenceTamer = null;
    this.speakerLpf = null;
    this.limiter = null;
    this.softClipper = null;

    this.tone = 'mahogany';
    this.reverb = 'room';
    this.volume = 0.65;
    this.irCache = new Map();
    this.activeVoices = [];
  }

  ensureContext() {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AudioCtx();

      // Input buses
      this.dryGain = this.ctx.createGain();
      this.dryGain.gain.value = 1.0;

      this.convolver = this.ctx.createConvolver();

      // Keep reverb band-limited (280 Hz - 4.2 kHz) so low-end rumble never accumulates
      this.reverbHpf = this.ctx.createBiquadFilter();
      this.reverbHpf.type = 'highpass';
      this.reverbHpf.frequency.value = 280;
      this.reverbHpf.Q.value = 0.707;

      this.reverbLpf = this.ctx.createBiquadFilter();
      this.reverbLpf.type = 'lowpass';
      this.reverbLpf.frequency.value = 4200;
      this.reverbLpf.Q.value = 0.707;

      this.wetGain = this.ctx.createGain();
      this.wetGain.gain.value = 0;

      // Speaker-protection EQ chain
      // 1) Sub-bass cut (135 Hz) removes mechanical excursion below lowest kalimba note (F3 = 174.6 Hz)
      this.speakerHpf = this.ctx.createBiquadFilter();
      this.speakerHpf.type = 'highpass';
      this.speakerHpf.frequency.value = 135;
      this.speakerHpf.Q.value = 0.707;

      // 2) Gentle 3.2 kHz dip softens small-speaker resonant buzz
      this.presenceTamer = this.ctx.createBiquadFilter();
      this.presenceTamer.type = 'peaking';
      this.presenceTamer.frequency.value = 3200;
      this.presenceTamer.Q.value = 1.0;
      this.presenceTamer.gain.value = -2.5;

      // 3) Smooth top-end roll-off (6.2 kHz) removes brittle metallic sizzle
      this.speakerLpf = this.ctx.createBiquadFilter();
      this.speakerLpf.type = 'lowpass';
      this.speakerLpf.frequency.value = 6200;
      this.speakerLpf.Q.value = 0.707;

      // 4) Dynamics compressor tames dense chords & arpeggios smoothly
      this.limiter = this.ctx.createDynamicsCompressor();
      this.limiter.threshold.value = -14;
      this.limiter.knee.value = 16;
      this.limiter.ratio.value = 10;
      this.limiter.attack.value = 0.002;
      this.limiter.release.value = 0.18;

      // 5) Soft-clipper guarantees a clean, buzz-free ceiling
      this.softClipper = this.ctx.createWaveShaper();
      this.softClipper.curve = createSoftClipCurve(0.62, 1.35);
      this.softClipper.oversample = '2x';

      // 6) Master volume control
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.volume * 0.85;

      // Connect signal graph
      this.dryGain.connect(this.speakerHpf);
      this.convolver.connect(this.reverbHpf);
      this.reverbHpf.connect(this.reverbLpf);
      this.reverbLpf.connect(this.wetGain);
      this.wetGain.connect(this.speakerHpf);

      this.speakerHpf.connect(this.presenceTamer);
      this.presenceTamer.connect(this.speakerLpf);
      this.speakerLpf.connect(this.limiter);
      this.limiter.connect(this.softClipper);
      this.softClipper.connect(this.masterGain);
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
      this.masterGain.gain.setTargetAtTime(this.volume * 0.85, this.ctx.currentTime, 0.02);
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
        // Soft 6ms pre-fade on IR start to avoid impulsive reverb slap
        const fadeIn = Math.min(1, i / (rate * 0.006));
        const env = Math.pow(1 - i / length, decay) * fadeIn;
        const white = Math.random() * 2 - 1;
        prev = prev * 0.58 + white * 0.42;
        data[i] = prev * env;
      }
    }
    return impulse;
  }

  /**
   * Smoothly damp an active voice to prevent phase-stacking overload or abrupt clicks.
   */
  dampVoice(voice, now, fadeSec = 0.025) {
    if (voice.damped) return;
    voice.damped = true;
    try {
      const g = voice.noteGain.gain;
      if (typeof g.cancelAndHoldAtTime === 'function') {
        g.cancelAndHoldAtTime(now);
      } else {
        g.cancelScheduledValues(now);
        g.setValueAtTime(Math.max(0.0001, g.value), now);
      }
      g.setTargetAtTime(0.00001, now, fadeSec * 0.3);
      setTimeout(() => {
        try {
          voice.noteGain.disconnect();
        } catch {
          // Ignore already disconnected
        }
      }, Math.ceil(fadeSec * 5000));
    } catch {
      // Ignore already-finished audio nodes
    }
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
    const freqKey = Math.round(freq * 10);

    // Prune finished voices
    this.activeVoices = this.activeVoices.filter((v) => !v.ended && v.stopAt > now);

    // Physical same-tine damping: re-plucking the same tine damps its previous vibration
    // so identical sine waves never stack in phase and buzz the speaker.
    for (const v of this.activeVoices) {
      if (v.freqKey === freqKey && !v.damped) {
        this.dampVoice(v, now, 0.022);
      }
    }

    // Cap polyphony smoothly for dense glissandos
    const liveUndamped = this.activeVoices.filter((v) => !v.damped);
    if (liveUndamped.length >= MAX_POLYPHONY) {
      this.dampVoice(liveUndamped[0], now, 0.03);
    }

    // Higher tines naturally decay a bit faster than lower tines
    const pitchDecayScale = Math.max(0.54, Math.min(1.2, 440 / freq));
    const totalDur = profile.baseDuration * pitchDecayScale;

    // Conservative headroom gain (~0.34 peak per voice) + speaker frequency balance
    const peakGain = Math.min(0.4, 0.36 * velocity * frequencySpeakerTrim(freq));

    const noteGain = ctx.createGain();
    noteGain.gain.setValueAtTime(0.0001, now);
    noteGain.gain.linearRampToValueAtTime(peakGain, now + profile.attackSec);
    noteGain.gain.exponentialRampToValueAtTime(
      Math.max(0.0001, peakGain * 0.36),
      now + 0.16 * pitchDecayScale
    );
    noteGain.gain.exponentialRampToValueAtTime(0.0001, now + totalDur);
    noteGain.gain.linearRampToValueAtTime(0, now + totalDur + 0.025);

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

    // 2. Clean 2nd harmonic warmth (pure sine avoids triangle buzz harmonics)
    const osc2 = ctx.createOscillator();
    osc2.type = profile.secondHarmonicType;
    osc2.frequency.setValueAtTime(freq * 2, now);
    const gain2 = ctx.createGain();
    gain2.gain.setValueAtTime(profile.secondHarmonicGain, now);
    gain2.gain.exponentialRampToValueAtTime(
      0.0005,
      now + profile.secondHarmonicDecay * pitchDecayScale
    );
    osc2.connect(gain2);
    gain2.connect(noteGain);

    // 3. Soft kalimba cantilever overtone (clamped <= 5800 Hz so speakers never shriek)
    const overtoneFreq = Math.min(freq * profile.overtoneRatio, 5800, ctx.sampleRate * 0.4);
    const osc3 = ctx.createOscillator();
    osc3.type = 'sine';
    osc3.frequency.setValueAtTime(overtoneFreq, now);
    const gain3 = ctx.createGain();
    gain3.gain.setValueAtTime(profile.overtoneGain, now);
    gain3.gain.exponentialRampToValueAtTime(0.0001, now + profile.overtoneDecay);
    osc3.connect(gain3);
    gain3.connect(noteGain);

    // 4. Gentle, soft-windowed wooden pluck transient (no harsh impulse slap)
    const clickLen = Math.floor(ctx.sampleRate * 0.011);
    const clickBuf = ctx.createBuffer(1, clickLen, ctx.sampleRate);
    const clickData = clickBuf.getChannelData(0);
    for (let i = 0; i < clickLen; i++) {
      const progress = i / (clickLen - 1);
      // Smooth Hann-like rise + exponential decay (starts and ends at exact 0)
      const win = Math.sin(Math.PI * Math.min(1, progress * 3)) * Math.exp(-progress * 4.5);
      clickData[i] = (Math.random() * 2 - 1) * win;
    }
    const clickSrc = ctx.createBufferSource();
    clickSrc.buffer = clickBuf;
    const clickFilter = ctx.createBiquadFilter();
    clickFilter.type = 'bandpass';
    clickFilter.frequency.value = Math.min(freq * 2.6, 2600);
    clickFilter.Q.value = 1.2;
    const clickGain = ctx.createGain();
    clickGain.gain.value = profile.clickGain * velocity;
    clickSrc.connect(clickFilter);
    clickFilter.connect(clickGain);
    clickGain.connect(this.dryGain);
    clickSrc.onended = () => {
      try {
        clickGain.disconnect();
      } catch {
        // Ignore already disconnected
      }
    };

    osc1.start(now);
    osc2.start(now);
    osc3.start(now);
    clickSrc.start(now);

    const stopAt = now + totalDur + 0.04;
    osc1.stop(stopAt);
    osc2.stop(stopAt);
    osc3.stop(now + profile.overtoneDecay + 0.04);

    const voice = {
      freqKey,
      noteGain,
      stopAt,
      damped: false,
      ended: false,
    };
    this.activeVoices.push(voice);

    osc1.onended = () => {
      voice.ended = true;
      try {
        noteGain.disconnect();
      } catch {
        // Ignore already disconnected
      }
    };
  }
}
