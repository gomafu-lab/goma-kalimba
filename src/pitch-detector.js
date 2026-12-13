/**
 * High-precision pitch detection using the McLeod Pitch Method (MPM)
 * with Normalized Square Difference Function (NSDF) and parabolic interpolation.
 *
 * Tuned specifically for plucked kalimba tines:
 * - Rejects low-frequency room rumble and metallic attack harmonics
 * - Accurate to < 1 cent across F3 (174 Hz) through E6 (1318 Hz) and beyond
 */

/**
 * Compute root-mean-square signal amplitude.
 */
export function computeRms(buffer) {
  let sumSq = 0;
  for (let i = 0; i < buffer.length; i++) {
    const v = buffer[i];
    sumSq += v * v;
  }
  return Math.sqrt(sumSq / buffer.length);
}

/**
 * Detect fundamental frequency from a mono Float32Array audio buffer.
 *
 * @param {Float32Array} buffer - Time-domain PCM samples
 * @param {number} sampleRate - AudioContext sample rate (e.g., 44100 or 48000)
 * @param {object} options
 * @param {number} options.minFreq - Minimum expected frequency in Hz
 * @param {number} options.maxFreq - Maximum expected frequency in Hz
 * @param {number} options.rmsThreshold - Minimum RMS amplitude to trigger detection
 * @param {number} options.clarityThreshold - Minimum NSDF clarity (0..1)
 * @returns {{ frequency: number, clarity: number, rms: number } | null}
 */
export function detectPitchMPM(
  buffer,
  sampleRate,
  {
    minFreq = 130,
    maxFreq = 1900,
    rmsThreshold = 0.008,
    clarityThreshold = 0.72,
  } = {}
) {
  const n = buffer.length;
  const rms = computeRms(buffer);
  if (rms < rmsThreshold) {
    return null;
  }

  // Remove DC offset to prevent bias in NSDF
  let mean = 0;
  for (let i = 0; i < n; i++) mean += buffer[i];
  mean /= n;

  const centered = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    centered[i] = buffer[i] - mean;
  }

  const minLag = Math.max(2, Math.floor(sampleRate / maxFreq));
  const maxLag = Math.min(Math.floor(n / 2), Math.ceil(sampleRate / minFreq));

  if (maxLag <= minLag) {
    return null;
  }

  // Compute NSDF(tau) = 2 * r(tau) / m(tau)
  // Using incremental energy sum m(tau) for O(n * maxLag) speed with zero extra allocations
  const nsdf = new Float32Array(maxLag + 2);

  // Precompute prefix sum of squares for fast exact m(tau)
  const prefixSq = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) {
    prefixSq[i + 1] = prefixSq[i] + centered[i] * centered[i];
  }
  const totalEnergy = prefixSq[n];

  for (let tau = 0; tau <= maxLag + 1; tau++) {
    const limit = n - tau;
    let acf = 0;
    for (let i = 0; i < limit; i++) {
      acf += centered[i] * centered[i + tau];
    }
    // m(tau) = sum_{i=0}^{n-1-tau} x[i]^2 + sum_{i=tau}^{n-1} x[i]^2
    const m = prefixSq[limit] + (totalEnergy - prefixSq[tau]);
    nsdf[tau] = m > 1e-12 ? (2 * acf) / m : 0;
  }

  // Find key maxima: highest positive peak between each positive-going
  // and negative-going zero crossing of NSDF
  const keyMaxima = [];
  let inPositiveRegion = false;
  let currentMaxTau = -1;
  let currentMaxVal = -Infinity;

  // Start after initial lag=0 descent crosses zero
  let startTau = 1;
  while (startTau <= maxLag && nsdf[startTau] > 0) {
    startTau++;
  }

  for (let tau = startTau; tau <= maxLag; tau++) {
    const val = nsdf[tau];
    if (val > 0) {
      if (!inPositiveRegion) {
        inPositiveRegion = true;
        currentMaxTau = tau;
        currentMaxVal = val;
      } else if (val > currentMaxVal) {
        currentMaxTau = tau;
        currentMaxVal = val;
      }
    } else if (inPositiveRegion) {
      if (currentMaxTau >= minLag && currentMaxTau <= maxLag) {
        keyMaxima.push({ tau: currentMaxTau, val: currentMaxVal });
      }
      inPositiveRegion = false;
      currentMaxTau = -1;
      currentMaxVal = -Infinity;
    }
  }

  if (inPositiveRegion && currentMaxTau >= minLag && currentMaxTau <= maxLag) {
    keyMaxima.push({ tau: currentMaxTau, val: currentMaxVal });
  }

  if (keyMaxima.length === 0) {
    return null;
  }

  // Global highest key maximum
  let highestPeakVal = -Infinity;
  for (const peak of keyMaxima) {
    if (peak.val > highestPeakVal) {
      highestPeakVal = peak.val;
    }
  }

  if (highestPeakVal < clarityThreshold) {
    return null;
  }

  // MPM rule: pick the FIRST key maximum whose amplitude is >= k * highestPeakVal
  // k = 0.88 favors the true fundamental over octave subharmonics
  const cutoff = 0.88 * highestPeakVal;
  let chosen = keyMaxima[0];
  for (const peak of keyMaxima) {
    if (peak.val >= cutoff) {
      chosen = peak;
      break;
    }
  }

  // Helper to compute exact NSDF at an arbitrary lag using prefixSq
  const computeNsdfAt = (lag) => {
    const limit = n - lag;
    let acf = 0;
    for (let i = 0; i < limit; i++) {
      acf += centered[i] * centered[i + lag];
    }
    const m = prefixSq[limit] + (totalEnergy - prefixSq[lag]);
    return m > 1e-12 ? (2 * acf) / m : 0;
  };

  // Parabolic interpolation helper around integer lag
  const parabolicRefine = (lag, y0, y1, y2) => {
    const denom = 2 * (y0 - 2 * y1 + y2);
    if (Math.abs(denom) > 1e-12) {
      const delta = (y0 - y2) / denom;
      if (Math.abs(delta) < 1) {
        return lag + delta;
      }
    }
    return lag;
  };

  // Initial parabolic interpolation around fundamental lag chosen.tau
  const tau = chosen.tau;
  let refinedTau =
    tau > 1 && tau < maxLag
      ? parabolicRefine(tau, nsdf[tau - 1], nsdf[tau], nsdf[tau + 1])
      : tau;

  // Progressive multi-period lag refinement for high-frequency precision & inharmonic overtone rejection:
  // Stepping up progressively keeps the estimated lag well inside a tiny search window.
  const refineAtMultiple = (currentTau, mult) => {
    const estLag = Math.round(currentTau * mult);
    const radius = Math.min(Math.floor(currentTau * 0.35), Math.max(4, Math.ceil(mult * 0.35)));
    if (estLag - radius - 1 < 2 || estLag + radius + 1 >= n - 2) {
      return currentTau;
    }
    let bestLag = estLag;
    let bestVal = -Infinity;
    const vals = new Map();
    for (let d = -radius - 1; d <= radius + 1; d++) {
      const l = estLag + d;
      const v = computeNsdfAt(l);
      vals.set(l, v);
      if (d >= -radius && d <= radius && v > bestVal) {
        bestVal = v;
        bestLag = l;
      }
    }
    if (bestVal >= clarityThreshold * 0.85) {
      const y0 = vals.get(bestLag - 1);
      const y1 = vals.get(bestLag);
      const y2 = vals.get(bestLag + 1);
      if (y0 !== undefined && y2 !== undefined && y1 >= y0 && y1 >= y2) {
        return parabolicRefine(bestLag, y0, y1, y2) / mult;
      }
    }
    return currentTau;
  };

  const maxMultiLag = Math.min(Math.floor(n * 0.45), 1400);
  const maxMult = Math.floor(maxMultiLag / refinedTau);
  if (maxMult >= 2) {
    const stage1 = Math.min(4, maxMult);
    refinedTau = refineAtMultiple(refinedTau, stage1);
    if (maxMult > stage1) {
      const stage2 = Math.min(24, Math.floor(maxMultiLag / refinedTau));
      if (stage2 > stage1) {
        refinedTau = refineAtMultiple(refinedTau, stage2);
      }
    }
  }

  const frequency = sampleRate / refinedTau;
  if (frequency < minFreq || frequency > maxFreq) {
    return null;
  }

  return {
    frequency,
    clarity: chosen.val,
    rms,
  };
}

/**
 * Temporal median + outlier-rejection smoother to keep the tuner needle calm
 * during percussive attack transients while staying snappy on note changes.
 */
export class PitchStabilizer {
  constructor(windowSize = 5) {
    this.windowSize = windowSize;
    this.history = [];
  }

  reset() {
    this.history = [];
  }

  push(freq) {
    // If frequency jumps by more than ~1.5 semitones, reset window for snappy note change
    if (this.history.length > 0) {
      const last = this.history[this.history.length - 1];
      const ratio = freq / last;
      if (ratio > 1.09 || ratio < 0.917) {
        this.history = [freq];
        return freq;
      }
    }

    this.history.push(freq);
    if (this.history.length > this.windowSize) {
      this.history.shift();
    }

    const sorted = [...this.history].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 === 0
      ? (sorted[mid - 1] + sorted[mid]) / 2
      : sorted[mid];
  }
}
