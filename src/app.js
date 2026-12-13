import { TUNING_PRESETS, matchFrequency, midiToFreq } from './tunings.js?v=20261213-5';
import { detectPitchMPM, computeRms, PitchStabilizer } from './pitch-detector.js?v=20261213-5';
import { KalimbaSynth } from './kalimba-synth.js?v=20261213-5';
import {
  getKeyMapForTineCount,
  PRACTICE_SONGS,
  findTineIndexByDegreeKey,
} from './play-mode.js?v=20261213-5';

const IN_TUNE_CENTS = 5.0; // ±5 cents is considered in tune for kalimba
const TUNED_HOLD_MS = 650; // Hold within ±5 cents for 650ms to auto-mark tuned
const SIGNAL_HOLD_MS = 2200; // Keep last reading gently visible after sound decays

const SENSITIVITY_MAP = {
  high: { rmsThreshold: 0.004, clarityThreshold: 0.68 },
  normal: { rmsThreshold: 0.009, clarityThreshold: 0.74 },
  low: { rmsThreshold: 0.02, clarityThreshold: 0.78 },
};

// DOM References
const els = {
  mainContent: document.getElementById('main-content'),
  tabTunerBtn: document.getElementById('tab-tuner-btn'),
  tabPlayBtn: document.getElementById('tab-play-btn'),

  presetSelect: document.getElementById('preset-select'),
  a4DownBtn: document.getElementById('a4-down-btn'),
  a4UpBtn: document.getElementById('a4-up-btn'),
  a4ValueBtn: document.getElementById('a4-value-btn'),
  a4Value: document.getElementById('a4-value'),

  // Tuner panel
  tunerPanel: document.getElementById('tuner-panel'),
  tunerToolbarRight: document.getElementById('tuner-toolbar-right'),
  tunerGuideSection: document.getElementById('tuner-guide-section'),

  gaugeWrap: document.getElementById('gauge-wrap'),
  gaugeTicks: document.getElementById('gauge-ticks'),
  gaugeNeedle: document.getElementById('gauge-needle'),

  detectedNote: document.getElementById('detected-note'),
  detectedDegree: document.getElementById('detected-degree'),
  detectedSolfege: document.getElementById('detected-solfege'),
  detectedFreq: document.getElementById('detected-freq'),
  centReadout: document.getElementById('cent-readout'),
  targetFreqReadout: document.getElementById('target-freq-readout'),
  modeStatusReadout: document.getElementById('mode-status-readout'),

  hammerGuide: document.getElementById('hammer-guide'),
  hammerIcon: document.getElementById('hammer-icon'),
  hammerHeadline: document.getElementById('hammer-headline'),
  hammerDetail: document.getElementById('hammer-detail'),

  micToggleBtn: document.getElementById('mic-toggle-btn'),
  micBtnLabel: document.getElementById('mic-btn-label'),
  playTargetBtn: document.getElementById('play-target-btn'),
  levelBarFill: document.getElementById('level-bar-fill'),
  sensitivitySelect: document.getElementById('sensitivity-select'),
  statusNotice: document.getElementById('status-notice'),

  // Play panel
  playPanel: document.getElementById('play-panel'),
  playToolbarRight: document.getElementById('play-toolbar-right'),
  playGuideSection: document.getElementById('play-guide-section'),
  playNowNote: document.getElementById('play-now-note'),
  playNowTitle: document.getElementById('play-now-title'),
  playNowSub: document.getElementById('play-now-sub'),
  guideStepPill: document.getElementById('guide-step-pill'),
  noteRibbon: document.getElementById('note-ribbon'),
  clearRibbonBtn: document.getElementById('clear-ribbon-btn'),
  toneSelect: document.getElementById('tone-select'),
  reverbSelect: document.getElementById('reverb-select'),
  volumeSlider: document.getElementById('volume-slider'),
  songSelect: document.getElementById('song-select'),
  demoPlayBtn: document.getElementById('demo-play-btn'),
  demoPlayLabel: document.getElementById('demo-play-label'),
  guidePracticeBtn: document.getElementById('guide-practice-btn'),
  guidePracticeLabel: document.getElementById('guide-practice-label'),
  showSolfegeCheckbox: document.getElementById('show-solfege-checkbox'),
  showKeycapsCheckbox: document.getElementById('show-keycaps-checkbox'),
  strumChordBtn: document.getElementById('strum-chord-btn'),

  // Shared kalimba instrument
  kalimbaLayoutTitle: document.getElementById('kalimba-layout-title'),
  kalimbaHint: document.getElementById('kalimba-hint'),
  kalimbaSoundhole: document.getElementById('kalimba-soundhole'),
  modeAutoBtn: document.getElementById('mode-auto-btn'),
  modeLockBtn: document.getElementById('mode-lock-btn'),
  tunedCount: document.getElementById('tuned-count'),
  totalCount: document.getElementById('total-count'),
  resetProgressBtn: document.getElementById('reset-progress-btn'),
  tinesRow: document.getElementById('tines-row'),
  footerHint: document.getElementById('footer-hint'),
};

function loadSavedBool(key, fallback = false) {
  try {
    const val = localStorage.getItem(key);
    return val === null ? fallback : val === '1';
  } catch {
    return fallback;
  }
}

// Application State
const state = {
  appMode: 'tuner', // 'tuner' | 'play'
  presetId: '17-C',
  a4: 440,
  mode: 'auto', // tuner sub-mode: 'auto' | 'lock'
  selectedTineIndex: 8,
  activeTineIndex: null,
  tunedTineIds: new Set(),
  sensitivity: 'normal',

  // Audio pipeline
  isListening: false,
  audioCtx: null,
  analyser: null,
  mediaStream: null,
  pcmBuffer: null,
  rafId: null,
  stabilizer: new PitchStabilizer(5),
  synth: new KalimbaSynth(),

  // Tuner smoothing & hold tracking
  smoothedNeedleDeg: 0,
  lastDetectionTime: 0,
  lastMatch: null,
  inTuneStartTime: 0,
  inTuneTineId: null,

  // Display & Play mode state
  showSolfege: loadSavedBool('goma-kalimba-show-solfege', false),
  showKeycaps: true,
  keyCodeToTineIndex: new Map(),
  pressedKeys: new Set(),
  activePointers: new Map(), // pointerId -> lastTineIndex for drag/glissando
  noteHistory: [],
  playingTimers: new Map(), // tineIdx -> timeoutId for release glow
  demoRunning: false,
  demoTimers: [],
  guideActive: false,
  guideSongId: 'twinkle',
  guideStepIndex: 0,
  guideTargetIndices: new Set(),
};

function getPreset() {
  return TUNING_PRESETS[state.presetId];
}

function getSelectedTine() {
  const preset = getPreset();
  return preset.tines[state.selectedTineIndex] || preset.tines[0];
}

/* ==========================================================================
   App Mode Switching (Tuner <-> Play)
   ========================================================================== */

function setAppMode(nextAppMode) {
  if (state.appMode === nextAppMode) return;
  state.appMode = nextAppMode;
  const isPlay = nextAppMode === 'play';

  // Stop conflicting background tasks when switching modes
  if (isPlay && state.isListening) {
    stopListening();
  }
  if (!isPlay) {
    stopDemo();
    stopGuidePractice();
  }

  els.mainContent.dataset.appMode = nextAppMode;
  els.tabTunerBtn.classList.toggle('is-active', !isPlay);
  els.tabTunerBtn.setAttribute('aria-pressed', String(!isPlay));
  els.tabPlayBtn.classList.toggle('is-active', isPlay);
  els.tabPlayBtn.setAttribute('aria-pressed', String(isPlay));

  els.tunerPanel.hidden = isPlay;
  els.tunerToolbarRight.hidden = isPlay;
  els.tunerGuideSection.hidden = isPlay;

  els.playPanel.hidden = !isPlay;
  els.playToolbarRight.hidden = !isPlay;
  els.playGuideSection.hidden = !isPlay;

  els.kalimbaHint.textContent = isPlay
    ? 'キーをタップ・なぞり弾き・PCキーボードで自由に演奏できます'
    : 'キーをクリックすると基準音が鳴ります';

  els.footerHint.innerHTML = isPlay
    ? 'Goma Kalimba v1.4 · Web Audio API によるリアルタイム演奏 · PCキーボード（日本語入力ONでも演奏可）＆ マルチタッチ対応'
    : 'Goma Kalimba v1.4 · 音声処理はすべてブラウザ内で完結します（録音・外部送信なし） · ショートカット: <kbd>Space</kbd> マイク切替 / <kbd>←</kbd><kbd>→</kbd> キー移動 / <kbd>Enter</kbd> 基準音再生';

  syncTineHighlights();
}

/* ==========================================================================
   SVG Gauge Geometry (Tuner)
   ========================================================================== */

function buildGaugeTicks() {
  const ns = 'http://www.w3.org/2000/svg';
  const cx = 180;
  const cy = 172;
  const rOuter = 138;
  els.gaugeTicks.innerHTML = '';

  for (let cents = -50; cents <= 50; cents += 5) {
    const angleDeg = (cents / 50) * 65;
    const rad = ((angleDeg - 90) * Math.PI) / 180;
    const isMajor = cents % 10 === 0;
    const isCenter = cents === 0;

    const r1 = rOuter - (isCenter ? 19 : isMajor ? 14 : 9);
    const r2 = rOuter + (isCenter ? 5 : 2);

    const line = document.createElementNS(ns, 'line');
    line.setAttribute('x1', (cx + r1 * Math.cos(rad)).toFixed(2));
    line.setAttribute('y1', (cy + r1 * Math.sin(rad)).toFixed(2));
    line.setAttribute('x2', (cx + r2 * Math.cos(rad)).toFixed(2));
    line.setAttribute('y2', (cy + r2 * Math.sin(rad)).toFixed(2));
    line.setAttribute('stroke-width', isCenter ? '2.6' : isMajor ? '1.8' : '1.1');
    line.setAttribute('stroke-linecap', 'round');
    if (isCenter) line.classList.add('tick-center');
    else if (isMajor) line.classList.add('tick-major');

    els.gaugeTicks.appendChild(line);
  }
}

function setNeedleCents(cents, immediate = false) {
  const clamped = Math.max(-50, Math.min(50, cents));
  const targetDeg = (clamped / 50) * 65;
  if (immediate) {
    state.smoothedNeedleDeg = targetDeg;
  } else {
    state.smoothedNeedleDeg += (targetDeg - state.smoothedNeedleDeg) * 0.32;
  }
  els.gaugeNeedle.setAttribute(
    'transform',
    `rotate(${state.smoothedNeedleDeg.toFixed(2)} 180 172)`
  );
}

function renderDegreeMarkup(degree, dotsAbove = 0, dotsBelow = 0) {
  if (!degree) return '';
  const topDots = dotsAbove > 0 ? '•'.repeat(dotsAbove) : '';
  const bottomDots = dotsBelow > 0 ? '•'.repeat(dotsBelow) : '';
  return `
    <span class="tine-dots">${topDots}</span>
    <span>${degree}</span>
    ${bottomDots ? `<span class="tine-dots">${bottomDots}</span>` : ''}
  `;
}

/* ==========================================================================
   Interactive Wooden Kalimba Renderer
   ========================================================================== */

function renderKalimbaTines() {
  const preset = getPreset();
  const keyMap = getKeyMapForTineCount(preset.tines.length);
  state.keyCodeToTineIndex.clear();

  els.kalimbaLayoutTitle.textContent = preset.label;
  els.totalCount.textContent = preset.tines.length;
  els.tinesRow.classList.toggle('is-21-key', preset.tines.length >= 21);
  els.tinesRow.classList.toggle('show-keycaps', state.showKeycaps);
  els.tinesRow.classList.toggle('show-solfege', state.showSolfege);
  els.tinesRow.innerHTML = '';

  preset.tines.forEach((tine, idx) => {
    const keyInfo = keyMap[idx];
    if (keyInfo) {
      state.keyCodeToTineIndex.set(keyInfo.code, idx);
    }

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'tine-btn';
    btn.id = `kalimba-tine-${idx}`;
    btn.setAttribute('role', 'listitem');
    btn.dataset.index = String(idx);
    btn.style.setProperty('--tine-ratio', tine.lengthRatio.toFixed(3));

    const freq = midiToFreq(tine.midi, state.a4).toFixed(1);
    const keyHint = keyInfo ? ` [キー: ${keyInfo.label}]` : '';
    const isLongSolfege = tine.solfege.length >= 2;
    btn.setAttribute('aria-label', `${tine.note} (${tine.solfege}) ${freq}ヘルツ`);
    btn.title = `${tine.note} (${tine.solfege}) — ${freq} Hz${keyHint}`;

    btn.innerHTML = `
      <span class="tine-tuned-dot" aria-hidden="true"></span>
      ${keyInfo ? `<span class="tine-keycap" aria-hidden="true">${keyInfo.label}</span>` : ''}
      <span class="tine-degree-wrap">
        <span class="tine-dots">${tine.dotsAbove > 0 ? '•'.repeat(tine.dotsAbove) : ''}</span>
        <span class="tine-degree">${tine.degree}</span>
        <span class="tine-dots">${tine.dotsBelow > 0 ? '•'.repeat(tine.dotsBelow) : ''}</span>
      </span>
      <span class="tine-solfege${isLongSolfege ? ' is-long' : ''}"${state.showSolfege ? '' : ' hidden'}>${tine.solfege}</span>
      <span class="tine-note">${tine.note}</span>
    `;

    // Instant response on pointerdown in Play Mode; standard click in Tuner Mode
    btn.addEventListener('pointerdown', (e) => {
      if (state.appMode === 'play') {
        e.preventDefault();
        state.activePointers.set(e.pointerId, idx);
        pluckTineInPlayMode(idx, { velocity: 0.88, fromUser: true });
      }
    });

    btn.addEventListener('click', (e) => {
      // Handle keyboard activation (Enter/Space on focused button) or Tuner Mode clicks
      if (state.appMode === 'tuner') {
        handleTunerTineClick(idx);
      } else if (e.detail === 0) {
        pluckTineInPlayMode(idx, { velocity: 0.88, fromUser: true });
      }
    });

    els.tinesRow.appendChild(btn);
  });

  syncTineHighlights();
  updateProgressUI();

  // Center the wooden kalimba horizontally on narrow/mobile screens so center tine is visible
  const scrollFrame = els.tinesRow.closest('.kalimba-scroll-frame');
  if (scrollFrame && scrollFrame.scrollWidth > scrollFrame.clientWidth) {
    scrollFrame.scrollLeft = Math.round((scrollFrame.scrollWidth - scrollFrame.clientWidth) / 2);
  }
}

// Glissando / slide-to-strum support across tines while pointer is held down
els.tinesRow.addEventListener('pointermove', (e) => {
  if (state.appMode !== 'play') return;
  if (!state.activePointers.has(e.pointerId)) return;

  // On touch screens where the kalimba needs horizontal scrolling, skip touch-glissando
  // so native horizontal scrolling stays smooth; mouse/pen always supports slide-strum
  if (e.pointerType === 'touch') {
    const scrollFrame = els.tinesRow.closest('.kalimba-scroll-frame');
    if (scrollFrame && scrollFrame.scrollWidth > scrollFrame.clientWidth + 4) {
      return;
    }
  }

  const target = document.elementFromPoint(e.clientX, e.clientY);
  const tineBtn = target && target.closest ? target.closest('.tine-btn') : null;
  if (!tineBtn) return;

  const idx = Number(tineBtn.dataset.index);
  const lastIdx = state.activePointers.get(e.pointerId);
  if (!Number.isNaN(idx) && idx !== lastIdx) {
    state.activePointers.set(e.pointerId, idx);
    pluckTineInPlayMode(idx, { velocity: 0.72, fromUser: true });
  }
});

const clearPointer = (e) => {
  state.activePointers.delete(e.pointerId);
};
window.addEventListener('pointerup', clearPointer);
window.addEventListener('pointercancel', clearPointer);

function syncTineHighlights() {
  const preset = getPreset();
  const tineEls = els.tinesRow.querySelectorAll('.tine-btn');
  const isTuner = state.appMode === 'tuner';
  const activeIdx = state.activeTineIndex;
  const isTunedNow = els.gaugeWrap.dataset.state === 'tuned';

  tineEls.forEach((el, idx) => {
    const tine = preset.tines[idx];
    const isTuned = isTuner && tine && state.tunedTineIds.has(tine.id);
    const isLocked = isTuner && state.mode === 'lock' && idx === state.selectedTineIndex;
    const isHighlighted =
      isTuner &&
      (activeIdx !== null ? idx === activeIdx : idx === state.selectedTineIndex && state.mode === 'lock');
    const isGuideTarget = !isTuner && state.guideActive && state.guideTargetIndices.has(idx);

    el.classList.toggle('is-tuned', Boolean(isTuned));
    el.classList.toggle('is-locked', isLocked);
    el.classList.toggle('is-active', isHighlighted && !isTunedNow);
    el.classList.toggle('is-active-tuned', isHighlighted && isTunedNow);
    el.classList.toggle('is-guide-target', isGuideTarget);
  });
}

function triggerPluckAnimation(idx) {
  const el = document.getElementById(`kalimba-tine-${idx}`);
  if (!el) return;
  el.classList.remove('is-plucked');
  void el.offsetWidth;
  el.classList.add('is-plucked');
}

function pulseSoundhole() {
  if (!els.kalimbaSoundhole) return;
  els.kalimbaSoundhole.classList.remove('is-resonating');
  void els.kalimbaSoundhole.offsetWidth;
  els.kalimbaSoundhole.classList.add('is-resonating');
}

function updateProgressUI() {
  const preset = getPreset();
  const count = preset.tines.filter((t) => state.tunedTineIds.has(t.id)).length;
  els.tunedCount.textContent = String(count);
  els.totalCount.textContent = String(preset.tines.length);
}

/* ==========================================================================
   Play Mode Performance Logic (Notes, Ribbon, Demo, Interactive Guide)
   ========================================================================== */

function pluckTineInPlayMode(idx, { velocity = 0.85, fromUser = true, recordRibbon = true } = {}) {
  const preset = getPreset();
  const tine = preset.tines[idx];
  if (!tine) return;

  const freq = midiToFreq(tine.midi, state.a4);
  state.synth.pluck(freq, { velocity, dryOnly: false });
  triggerPluckAnimation(idx);
  pulseSoundhole();

  // Visual active glow on the plucked tine
  const el = document.getElementById(`kalimba-tine-${idx}`);
  if (el) {
    el.classList.add('is-playing');
    if (state.playingTimers.has(idx)) {
      clearTimeout(state.playingTimers.get(idx));
    }
    const timer = setTimeout(() => {
      el.classList.remove('is-playing');
      state.playingTimers.delete(idx);
    }, 240);
    state.playingTimers.set(idx, timer);
  }

  // Update Play Console readout
  els.playNowNote.textContent = tine.note;
  if (!state.guideActive) {
    els.playNowTitle.textContent = `${tine.solfege}（${tine.note}）`;
    const dots = tine.dotsAbove > 0 ? '•'.repeat(tine.dotsAbove) : tine.dotsBelow > 0 ? '̣' : '';
    els.playNowSub.textContent = `番号 ${tine.degree}${dots} · ${freq.toFixed(1)} Hz`;
  }

  if (recordRibbon) {
    appendRibbonNote(tine);
  }

  // Advance interactive guide practice when user plays the highlighted target key
  if (fromUser && state.guideActive && state.guideTargetIndices.has(idx)) {
    advanceGuideStep();
  }
}

function appendRibbonNote(tine) {
  const dots = tine.dotsAbove > 0 ? '•'.repeat(tine.dotsAbove) : '';
  state.noteHistory.push({
    label: `${tine.degree}${dots}`,
    note: tine.note,
    solfege: tine.solfege,
  });
  if (state.noteHistory.length > 14) {
    state.noteHistory.shift();
  }
  renderNoteRibbon();
}

function renderNoteRibbon() {
  if (state.noteHistory.length === 0) {
    els.noteRibbon.innerHTML = '<span class="ribbon-placeholder">弾いた音がここに並びます</span>';
    return;
  }
  els.noteRibbon.innerHTML = state.noteHistory
    .map((item) => {
      const sub = state.showSolfege ? item.solfege : item.note;
      return `<span class="ribbon-chip">${item.label} <small>${sub}</small></span>`;
    })
    .join('');
  els.noteRibbon.scrollLeft = els.noteRibbon.scrollWidth;
}

function stopDemo() {
  state.demoRunning = false;
  state.demoTimers.forEach((id) => clearTimeout(id));
  state.demoTimers = [];
  els.demoPlayBtn.classList.remove('is-running');
  els.demoPlayLabel.textContent = '▶ お手本再生';
}

function startDemo() {
  stopGuidePractice({ resetDisplay: false });
  stopDemo();

  const song = PRACTICE_SONGS[els.songSelect.value];
  if (!song) return;

  const preset = getPreset();
  const msPerBeat = (60 / song.bpm) * 1000;
  state.demoRunning = true;
  els.demoPlayBtn.classList.add('is-running');
  els.demoPlayLabel.textContent = '■ 停止';
  els.playNowTitle.textContent = `♪ お手本再生中：${song.title}`;
  els.playNowSub.textContent = '光るキーを見ながら響きを聴いてみましょう';

  let cursorMs = 120;
  song.steps.forEach((step) => {
    const timer = setTimeout(() => {
      if (!state.demoRunning) return;
      step.keys.forEach((degKey, kIdx) => {
        const tineIdx = findTineIndexByDegreeKey(preset, degKey);
        if (tineIdx >= 0) {
          pluckTineInPlayMode(tineIdx, {
            velocity: kIdx === 0 ? 0.86 : 0.62,
            fromUser: false,
            recordRibbon: kIdx === 0,
          });
        }
      });
    }, cursorMs);
    state.demoTimers.push(timer);
    cursorMs += step.beats * msPerBeat;
  });

  const endTimer = setTimeout(() => {
    stopDemo();
    els.playNowTitle.textContent = `${song.title} の再生が終わりました`;
    els.playNowSub.textContent = '次は「ガイド練習」で自分で弾いてみましょう！';
  }, cursorMs + 450);
  state.demoTimers.push(endTimer);
}

function stopGuidePractice({ resetDisplay = true } = {}) {
  const wasActive = state.guideActive;
  state.guideActive = false;
  state.guideTargetIndices.clear();
  els.guidePracticeBtn.classList.remove('is-running');
  els.guidePracticeLabel.textContent = '✦ ガイド練習';
  els.guideStepPill.hidden = true;
  if (wasActive && resetDisplay) {
    els.playNowNote.textContent = '♪';
    els.playNowTitle.textContent = '自由に弾いてみましょう';
    els.playNowSub.textContent = 'キーをタップ・ドラッグ弾き・PCキーボード対応';
  }
  syncTineHighlights();
}

function updateGuideTarget() {
  const song = PRACTICE_SONGS[state.guideSongId];
  const preset = getPreset();
  if (!song) {
    stopGuidePractice();
    return;
  }

  // Skip steps whose primary note does not exist on the current preset (e.g. 10-key)
  while (state.guideStepIndex < song.steps.length) {
    const primaryKey = song.steps[state.guideStepIndex].keys[0];
    const idx = findTineIndexByDegreeKey(preset, primaryKey);
    if (idx >= 0) {
      state.guideTargetIndices = new Set([idx]);
      const tine = preset.tines[idx];
      const keyMap = getKeyMapForTineCount(preset.tines.length);
      const pcKey = keyMap[idx] ? ` / PCキー [${keyMap[idx].label}]` : '';
      els.guideStepPill.hidden = false;
      els.guideStepPill.textContent = `${state.guideStepIndex + 1} / ${song.steps.length}`;
      els.playNowTitle.textContent = `次を弾こう：${tine.note}（${tine.solfege}）`;
      els.playNowSub.textContent = `${song.title} · 緑色に光るキーをタップ${pcKey}`;
      syncTineHighlights();
      return;
    }
    state.guideStepIndex++;
  }

  // Completed the song!
  stopGuidePractice();
  els.playNowNote.textContent = '★';
  els.playNowTitle.textContent = `お見事！「${song.title}」完走！`;
  els.playNowSub.textContent = 'もう一度練習するか、別の曲を選んでみましょう';
}

function startGuidePractice() {
  stopDemo();
  state.guideSongId = els.songSelect.value;
  state.guideStepIndex = 0;
  state.guideActive = true;
  els.guidePracticeBtn.classList.add('is-running');
  els.guidePracticeLabel.textContent = '■ 練習を終了';
  updateGuideTarget();
}

function advanceGuideStep() {
  state.guideStepIndex += 1;
  updateGuideTarget();
}

function playArpeggioStrum() {
  const preset = getPreset();
  // Strum a warm ascending arpeggio across center chord tones (1 - 3 - 5 - 1• - 3• - 5•)
  const chordKeys = ['1', '3', '5', '1•', '3•', '5•'];
  const indices = chordKeys
    .map((k) => findTineIndexByDegreeKey(preset, k))
    .filter((i) => i >= 0);

  indices.forEach((idx, step) => {
    setTimeout(() => {
      pluckTineInPlayMode(idx, { velocity: 0.78, fromUser: false, recordRibbon: true });
    }, step * 95);
  });
}

/* ==========================================================================
   Tuner Hammer Guidance & Readout Rendering
   ========================================================================== */

const ICONS = {
  idle: `<svg viewBox="0 0 32 32" width="28" height="28" fill="none">
    <circle cx="16" cy="16" r="10" stroke="currentColor" stroke-width="2.1" stroke-dasharray="3 3"/>
    <circle cx="16" cy="16" r="3" fill="currentColor"/>
  </svg>`,
  up: `<svg viewBox="0 0 32 32" width="28" height="28" fill="none">
    <path d="M16 25V7M16 7l-7 7M16 7l7 7" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>
  </svg>`,
  down: `<svg viewBox="0 0 32 32" width="28" height="28" fill="none">
    <path d="M16 7v18M16 25l-7-7M16 25l7-7" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>
  </svg>`,
  tuned: `<svg viewBox="0 0 32 32" width="28" height="28" fill="none">
    <path d="M7.5 16.5l5.5 5.5 11.5-12" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/>
  </svg>`,
};

function updateHammerGuide(direction, headline, detail) {
  els.hammerGuide.dataset.direction = direction;
  els.hammerIcon.innerHTML = ICONS[direction] || ICONS.idle;
  els.hammerHeadline.textContent = headline;
  els.hammerDetail.textContent = detail;
}

function renderIdleTarget(tine) {
  const targetFreq = midiToFreq(tine.midi, state.a4);
  els.gaugeWrap.dataset.state = 'idle';
  setNeedleCents(0, true);
  els.detectedNote.textContent = tine.note;
  els.detectedDegree.innerHTML = renderDegreeMarkup(tine.degree, tine.dotsAbove, tine.dotsBelow);
  els.detectedSolfege.textContent = `${tine.solfege}（基準音プレビュー）`;
  els.detectedFreq.textContent = `${targetFreq.toFixed(1)} Hz`;
  els.centReadout.textContent = '0.0 ct';
  els.targetFreqReadout.textContent = `${targetFreq.toFixed(1)} Hz`;

  if (state.isListening) {
    updateHammerGuide(
      'idle',
      state.mode === 'lock' ? `${tine.note} を弾いてください` : 'キーを弾いてください',
      '音程を自動計測して叩く方向を表示します'
    );
  } else {
    updateHammerGuide(
      'idle',
      `${tine.note}（${tine.solfege}）の基準音`,
      'マイクをオンにすると実際のカリンバの音程を測定できます'
    );
  }
}

function renderLiveDetection(freq, match) {
  const { cents, targetFreq, tine, note, solfege, degree, dotsAbove, dotsBelow } = match;
  const absCents = Math.abs(cents);
  const sign = cents > 0 ? '+' : '';

  let visualState = 'tuned';
  if (absCents <= IN_TUNE_CENTS) {
    visualState = 'tuned';
    updateHammerGuide(
      'tuned',
      'ちょうど良い！（調律完了）',
      `${note}（${solfege}）は正確な音程に合っています`
    );
  } else if (cents < 0) {
    visualState = 'flat';
    const intensity = absCents > 25 ? 'しっかり' : absCents > 12 ? '軽く' : 'ほんの少し';
    updateHammerGuide(
      'up',
      `▲ 下から上へ${intensity}叩く`,
      `音が ${absCents.toFixed(0)} セント低いです（キーを短くして音を高くします）`
    );
  } else {
    visualState = 'sharp';
    const intensity = absCents > 25 ? 'しっかり' : absCents > 12 ? '軽く' : 'ほんの少し';
    updateHammerGuide(
      'down',
      `▼ 上から下へ${intensity}叩く`,
      `音が ${absCents.toFixed(0)} セント高いです（キーを長くして音を低くします）`
    );
  }

  els.gaugeWrap.dataset.state = visualState;
  setNeedleCents(cents);

  els.detectedNote.textContent = note;
  els.detectedDegree.innerHTML = renderDegreeMarkup(degree, dotsAbove, dotsBelow);
  els.detectedSolfege.textContent = solfege;
  els.detectedFreq.textContent = `${freq.toFixed(1)} Hz`;
  els.centReadout.textContent = `${sign}${cents.toFixed(1)} ct`;
  els.targetFreqReadout.textContent = `${targetFreq.toFixed(1)} Hz`;

  state.activeTineIndex = tine ? tine.index : null;
  if (tine && state.mode === 'auto') {
    state.selectedTineIndex = tine.index;
  }

  const now = performance.now();
  if (visualState === 'tuned' && tine) {
    if (state.inTuneTineId !== tine.id) {
      state.inTuneTineId = tine.id;
      state.inTuneStartTime = now;
    } else if (now - state.inTuneStartTime >= TUNED_HOLD_MS && !state.tunedTineIds.has(tine.id)) {
      state.tunedTineIds.add(tine.id);
      updateProgressUI();
    }
  } else {
    state.inTuneTineId = null;
    state.inTuneStartTime = 0;
  }

  syncTineHighlights();
}

/* ==========================================================================
   Microphone Audio Pipeline (Tuner)
   ========================================================================== */

function showNotice(msg) {
  if (!msg) {
    els.statusNotice.hidden = true;
    els.statusNotice.textContent = '';
    return;
  }
  els.statusNotice.hidden = false;
  els.statusNotice.textContent = msg;
}

async function startListening() {
  showNotice('');

  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    showNotice('このブラウザまたは環境ではマイク機能を利用できません。HTTPS接続の最新ブラウザでお試しください。');
    return;
  }

  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      },
    });

    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    const ctx = new AudioCtx();
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }

    const source = ctx.createMediaStreamSource(stream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 4096;
    analyser.smoothingTimeConstant = 0;
    source.connect(analyser);

    state.audioCtx = ctx;
    state.analyser = analyser;
    state.mediaStream = stream;
    state.pcmBuffer = new Float32Array(analyser.fftSize);
    state.stabilizer.reset();
    state.isListening = true;
    state.lastDetectionTime = 0;

    els.micToggleBtn.classList.add('is-listening');
    els.micBtnLabel.textContent = '測定中（タップで停止）';

    updateHammerGuide(
      'idle',
      state.mode === 'lock' ? `${getSelectedTine().note} を弾いてください` : 'カリンバのキーを弾いてください',
      'マイクが音を聞き取っています'
    );

    processAudioFrame();
  } catch (err) {
    console.error('Microphone error:', err);
    if (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError') {
      showNotice('マイクの使用が許可されませんでした。ブラウザのアドレスバー付近のアイコンからマイクを許可して再度お試しください。');
    } else if (err.name === 'NotFoundError') {
      showNotice('マイクが見つかりませんでした。マイクが接続されているかご確認ください。');
    } else {
      showNotice(`マイクの起動に失敗しました（${err.message || err.name}）。`);
    }
  }
}

function stopListening() {
  state.isListening = false;
  if (state.rafId) {
    cancelAnimationFrame(state.rafId);
    state.rafId = null;
  }
  if (state.mediaStream) {
    state.mediaStream.getTracks().forEach((track) => track.stop());
    state.mediaStream = null;
  }
  if (state.audioCtx) {
    state.audioCtx.close().catch(() => {});
    state.audioCtx = null;
  }
  state.analyser = null;
  state.activeTineIndex = null;
  state.inTuneTineId = null;

  els.micToggleBtn.classList.remove('is-listening');
  els.micBtnLabel.textContent = 'マイクでチューニング開始';
  els.levelBarFill.style.width = '0%';
  els.gaugeWrap.dataset.state = 'idle';
  setNeedleCents(0, true);
  updateHammerGuide(
    'idle',
    'チューニング停止中',
    'マイクを開始するか、下のキーをタップして基準音を聴けます'
  );
  syncTineHighlights();
}

function processAudioFrame() {
  if (!state.isListening || !state.analyser) return;

  state.analyser.getFloatTimeDomainData(state.pcmBuffer);
  const rms = computeRms(state.pcmBuffer);

  const levelPct = Math.min(100, Math.round(Math.pow(rms * 6.5, 0.72) * 100));
  els.levelBarFill.style.width = `${levelPct}%`;

  const preset = getPreset();
  const sens = SENSITIVITY_MAP[state.sensitivity] || SENSITIVITY_MAP.normal;
  const detection = detectPitchMPM(state.pcmBuffer, state.audioCtx.sampleRate, {
    minFreq: preset.minFreq,
    maxFreq: preset.maxFreq,
    rmsThreshold: sens.rmsThreshold,
    clarityThreshold: sens.clarityThreshold,
  });

  const now = performance.now();

  if (detection) {
    const smoothFreq = state.stabilizer.push(detection.frequency);
    const lockedTine = state.mode === 'lock' ? getSelectedTine() : null;
    const match = matchFrequency(smoothFreq, preset, state.a4, lockedTine);
    state.lastDetectionTime = now;
    state.lastMatch = match;
    renderLiveDetection(smoothFreq, match);
  } else if (state.lastDetectionTime > 0) {
    const elapsed = now - state.lastDetectionTime;
    if (elapsed > 350 && elapsed < SIGNAL_HOLD_MS) {
      els.gaugeWrap.dataset.state = 'hold';
      state.inTuneTineId = null;
    } else if (elapsed >= SIGNAL_HOLD_MS) {
      state.lastDetectionTime = 0;
      state.activeTineIndex = null;
      state.stabilizer.reset();
      els.gaugeWrap.dataset.state = 'idle';
      setNeedleCents(0);
      updateHammerGuide(
        'idle',
        state.mode === 'lock' ? `${getSelectedTine().note} を弾いてください` : '次のキーを弾いてください',
        '音を検出すると叩く方向を表示します'
      );
      syncTineHighlights();
    }
  }

  state.rafId = requestAnimationFrame(processAudioFrame);
}

/* ==========================================================================
   User Interactions & Event Listeners
   ========================================================================== */

function handleTunerTineClick(idx) {
  const preset = getPreset();
  const tine = preset.tines[idx];
  if (!tine) return;

  state.selectedTineIndex = idx;
  triggerPluckAnimation(idx);

  const freq = midiToFreq(tine.midi, state.a4);
  state.synth.pluck(freq, { velocity: 0.85, dryOnly: true });

  if (!state.isListening) {
    renderIdleTarget(tine);
  } else if (state.mode === 'lock') {
    els.targetFreqReadout.textContent = `${freq.toFixed(1)} Hz`;
    els.modeStatusReadout.textContent = `固定: ${tine.note}`;
    updateHammerGuide('idle', `${tine.note} を弾いてください`, `目標音程 ${freq.toFixed(1)} Hz に固定中`);
  }

  syncTineHighlights();
}

function setMode(nextMode) {
  state.mode = nextMode;
  const isLock = nextMode === 'lock';
  els.modeAutoBtn.classList.toggle('is-active', !isLock);
  els.modeAutoBtn.setAttribute('aria-pressed', String(!isLock));
  els.modeLockBtn.classList.toggle('is-active', isLock);
  els.modeLockBtn.setAttribute('aria-pressed', String(isLock));

  const tine = getSelectedTine();
  els.modeStatusReadout.textContent = isLock ? `固定: ${tine.note}` : '自動検出';
  if (isLock) {
    const freq = midiToFreq(tine.midi, state.a4);
    els.targetFreqReadout.textContent = `${freq.toFixed(1)} Hz`;
  }
  syncTineHighlights();
}

function setA4(nextA4) {
  state.a4 = Math.max(430, Math.min(450, nextA4));
  els.a4Value.textContent = String(state.a4);
  renderKalimbaTines();
  if (!state.isListening) {
    renderIdleTarget(getSelectedTine());
  }
}

function setPreset(nextPresetId) {
  if (!TUNING_PRESETS[nextPresetId]) return;
  state.presetId = nextPresetId;
  state.tunedTineIds.clear();
  state.activeTineIndex = null;
  state.lastDetectionTime = 0;
  stopDemo();

  const preset = getPreset();
  state.selectedTineIndex = Math.floor(preset.tines.length / 2);

  if (preset.isChromatic && state.mode === 'lock') {
    setMode('auto');
  }

  renderKalimbaTines();
  renderIdleTarget(getSelectedTine());

  if (state.guideActive) {
    state.guideStepIndex = 0;
    updateGuideTarget();
  }
}

// App mode tab events
els.tabTunerBtn.addEventListener('click', () => setAppMode('tuner'));
els.tabPlayBtn.addEventListener('click', () => setAppMode('play'));

// Shared header controls
els.presetSelect.addEventListener('change', (e) => setPreset(e.target.value));
els.a4DownBtn.addEventListener('click', () => setA4(state.a4 - 1));
els.a4UpBtn.addEventListener('click', () => setA4(state.a4 + 1));
els.a4ValueBtn.addEventListener('click', () => setA4(state.a4 === 440 ? 442 : 440));

// Tuner controls
els.micToggleBtn.addEventListener('click', () => {
  if (state.isListening) stopListening();
  else startListening();
});

els.playTargetBtn.addEventListener('click', () => {
  const tine = getSelectedTine();
  if (!tine) return;
  triggerPluckAnimation(tine.index);
  state.synth.pluck(midiToFreq(tine.midi, state.a4), { velocity: 0.85, dryOnly: true });
  if (!state.isListening) {
    renderIdleTarget(tine);
  }
});

els.sensitivitySelect.addEventListener('change', (e) => {
  state.sensitivity = e.target.value;
});

els.modeAutoBtn.addEventListener('click', () => setMode('auto'));
els.modeLockBtn.addEventListener('click', () => setMode('lock'));

els.resetProgressBtn.addEventListener('click', () => {
  state.tunedTineIds.clear();
  updateProgressUI();
  syncTineHighlights();
});

// Play Mode controls
els.toneSelect.addEventListener('change', (e) => {
  state.synth.setTone(e.target.value);
});

els.reverbSelect.addEventListener('change', (e) => {
  state.synth.setReverb(e.target.value);
});

els.volumeSlider.addEventListener('input', (e) => {
  state.synth.setVolume(Number(e.target.value) / 100);
});

function applySolfegeVisibility() {
  if (els.showSolfegeCheckbox) {
    els.showSolfegeCheckbox.checked = state.showSolfege;
  }
  els.tinesRow.classList.toggle('show-solfege', state.showSolfege);
  els.tinesRow.querySelectorAll('.tine-solfege').forEach((el) => {
    el.hidden = !state.showSolfege;
  });
  renderNoteRibbon();
}

function handleSolfegeToggle(e) {
  state.showSolfege = Boolean(e.target.checked);
  applySolfegeVisibility();
  try {
    localStorage.setItem('goma-kalimba-show-solfege', state.showSolfege ? '1' : '0');
  } catch {
    // Ignore storage quota / private mode restrictions
  }
}

if (els.showSolfegeCheckbox) {
  els.showSolfegeCheckbox.addEventListener('change', handleSolfegeToggle);
  els.showSolfegeCheckbox.addEventListener('input', handleSolfegeToggle);
}

// Re-sync UI state if mobile browser restores page from BFCache
window.addEventListener('pageshow', () => {
  if (els.showSolfegeCheckbox && els.showSolfegeCheckbox.checked !== state.showSolfege) {
    state.showSolfege = els.showSolfegeCheckbox.checked;
  }
  applySolfegeVisibility();
});

els.showKeycapsCheckbox.addEventListener('change', (e) => {
  state.showKeycaps = e.target.checked;
  els.tinesRow.classList.toggle('show-keycaps', state.showKeycaps);
});

els.clearRibbonBtn.addEventListener('click', () => {
  state.noteHistory = [];
  renderNoteRibbon();
});

els.strumChordBtn.addEventListener('click', () => {
  playArpeggioStrum();
});

els.songSelect.addEventListener('change', () => {
  if (state.demoRunning) stopDemo();
  if (state.guideActive) startGuidePractice();
});

els.demoPlayBtn.addEventListener('click', () => {
  if (state.demoRunning) stopDemo();
  else startDemo();
});

els.guidePracticeBtn.addEventListener('click', () => {
  if (state.guideActive) stopGuidePractice();
  else startGuidePractice();
});

// Keyboard shortcuts (Tuner mode navigation + IME-safe Play mode keyboard instrument)
window.addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.target.matches('select, input, textarea')) return;

  if (state.appMode === 'play') {
    if (e.repeat) return;
    const mappedIdx = state.keyCodeToTineIndex.get(e.code);
    if (mappedIdx !== undefined) {
      e.preventDefault();
      state.pressedKeys.add(e.code);
      pluckTineInPlayMode(mappedIdx, { velocity: 0.88, fromUser: true });
    }
    return;
  }

  // Tuner mode keyboard shortcuts
  const preset = getPreset();
  if (e.code === 'Space') {
    e.preventDefault();
    if (state.isListening) stopListening();
    else startListening();
  } else if (e.code === 'ArrowLeft') {
    e.preventDefault();
    const nextIdx = Math.max(0, state.selectedTineIndex - 1);
    handleTunerTineClick(nextIdx);
  } else if (e.code === 'ArrowRight') {
    e.preventDefault();
    const nextIdx = Math.min(preset.tines.length - 1, state.selectedTineIndex + 1);
    handleTunerTineClick(nextIdx);
  } else if (e.code === 'Enter') {
    e.preventDefault();
    handleTunerTineClick(state.selectedTineIndex);
  }
});

window.addEventListener('keyup', (e) => {
  state.pressedKeys.delete(e.code);
});

let resizeTimer = null;
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    const scrollFrame = els.tinesRow.closest('.kalimba-scroll-frame');
    if (scrollFrame && scrollFrame.scrollWidth > scrollFrame.clientWidth) {
      scrollFrame.scrollLeft = Math.round((scrollFrame.scrollWidth - scrollFrame.clientWidth) / 2);
    }
  }, 120);
});

// Initial render
buildGaugeTicks();
renderKalimbaTines();
applySolfegeVisibility();
renderIdleTarget(getSelectedTine());
