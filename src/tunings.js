/**
 * Kalimba tuning definitions and musical pitch math.
 * Tine arrays are ordered strictly left-to-right as seen by the player.
 */

export const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

export const NOTE_LABELS_JP = {
  C: 'ド',
  'C#': 'ド#',
  D: 'レ',
  'D#': 'レ#',
  E: 'ミ',
  F: 'ファ',
  'F#': 'ファ#',
  G: 'ソ',
  'G#': 'ソ#',
  A: 'ラ',
  'A#': 'ラ#',
  B: 'シ',
};

/**
 * Convert note name + octave (e.g., "C4", "F#5") to MIDI note number.
 * C4 = 60, A4 = 69.
 */
export function noteToMidi(noteStr) {
  const match = /^([A-G]#?)(-?\d)$/.exec(noteStr);
  if (!match) throw new Error(`Invalid note: ${noteStr}`);
  const [, name, octStr] = match;
  const semitone = NOTE_NAMES.indexOf(name);
  const octave = parseInt(octStr, 10);
  return (octave + 1) * 12 + semitone;
}

/**
 * Convert MIDI note number to frequency in Hz for a given A4 reference.
 */
export function midiToFreq(midi, a4 = 440) {
  return a4 * Math.pow(2, (midi - 69) / 12);
}

/**
 * Convert frequency in Hz to fractional MIDI note number.
 */
export function freqToMidiFloat(freq, a4 = 440) {
  return 69 + 12 * Math.log2(freq / a4);
}

/**
 * Compute cent difference between measured frequency and target frequency.
 * Positive = sharp (too high), Negative = flat (too low).
 */
export function freqToCents(freq, targetFreq) {
  return 1200 * Math.log2(freq / targetFreq);
}

/**
 * Convert integer MIDI note to { note, name, octave, solfege }.
 */
export function midiToNoteInfo(midi) {
  const normalized = ((midi % 12) + 12) % 12;
  const octave = Math.floor(midi / 12) - 1;
  const name = NOTE_NAMES[normalized];
  return {
    midi,
    name,
    octave,
    note: `${name}${octave}`,
    solfege: NOTE_LABELS_JP[name],
  };
}

/**
 * Build a standard alternating kalimba layout from an ascending scale array.
 * Center tine is scale[0]; then alternates left (-1), right (+1), left (-2), right (+2)...
 * This matches standard 17-key, 21-key, and 10-key kalimba layouts.
 */
function buildAlternatingLayout(scaleNotes) {
  const total = scaleNotes.length;
  const result = new Array(total);
  const centerIndex = Math.floor(total / 2);

  // Place center tine (index 0 in scale)
  result[centerIndex] = { ...scaleNotes[0], rank: 0, side: 'center' };

  let leftCursor = centerIndex - 1;
  let rightCursor = centerIndex + 1;

  for (let i = 1; i < total; i++) {
    const entry = { ...scaleNotes[i], rank: i };
    if (i % 2 === 1) {
      // Odd scale degrees go to the left side first (D4 is left of C4)
      result[leftCursor--] = { ...entry, side: 'left' };
    } else {
      // Even scale degrees go to the right side (E4 is right of C4)
      result[rightCursor++] = { ...entry, side: 'right' };
    }
  }

  return result.map((tine, idx) => {
    const midi = noteToMidi(tine.note);
    const info = midiToNoteInfo(midi);
    // Relative length ratio: longest in center (1.0), shortest on outer edges (~0.52)
    const normalizedRank = total > 1 ? tine.rank / (total - 1) : 0;
    const lengthRatio = 1 - normalizedRank * 0.46;
    return {
      id: `tine-${idx}`,
      index: idx,
      midi,
      note: info.note,
      name: info.name,
      octave: info.octave,
      solfege: info.solfege,
      degree: tine.degree,
      dotsAbove: tine.dotsAbove || 0,
      dotsBelow: tine.dotsBelow || 0,
      side: tine.side,
      lengthRatio,
    };
  });
}

// 17-Key C Major: C4 (1) up to E6 (3••)
const SCALE_17_C = [
  { note: 'C4', degree: '1' },
  { note: 'D4', degree: '2' },
  { note: 'E4', degree: '3' },
  { note: 'F4', degree: '4' },
  { note: 'G4', degree: '5' },
  { note: 'A4', degree: '6' },
  { note: 'B4', degree: '7' },
  { note: 'C5', degree: '1', dotsAbove: 1 },
  { note: 'D5', degree: '2', dotsAbove: 1 },
  { note: 'E5', degree: '3', dotsAbove: 1 },
  { note: 'F5', degree: '4', dotsAbove: 1 },
  { note: 'G5', degree: '5', dotsAbove: 1 },
  { note: 'A5', degree: '6', dotsAbove: 1 },
  { note: 'B5', degree: '7', dotsAbove: 1 },
  { note: 'C6', degree: '1', dotsAbove: 2 },
  { note: 'D6', degree: '2', dotsAbove: 2 },
  { note: 'E6', degree: '3', dotsAbove: 2 },
];

// Helper to transpose a scale by semitones while preserving kalimba degree numbers
function transposeScale(baseScale, semitones) {
  return baseScale.map((item) => {
    const shiftedMidi = noteToMidi(item.note) + semitones;
    const info = midiToNoteInfo(shiftedMidi);
    return {
      ...item,
      note: info.note,
    };
  });
}

// 21-Key C Major: F3 (4̣) up to E6 (3••)
const SCALE_21_C = [
  { note: 'F3', degree: '4', dotsBelow: 1 },
  { note: 'G3', degree: '5', dotsBelow: 1 },
  { note: 'A3', degree: '6', dotsBelow: 1 },
  { note: 'B3', degree: '7', dotsBelow: 1 },
  ...SCALE_17_C,
];

// 10-Key C Major: C4 (1) up to E5 (3•)
// Note: 10-key has even number of tines, center-right is C4, alternating left/right
function build10KeyLayout() {
  const scale10 = SCALE_17_C.slice(0, 10);
  // Standard 10-key left-to-right: D5, B4, G4, E4, C4, D4, F4, A4, C5, E5
  // Or alternating from center: E5(R) D5(L) C5(R) B4(L) A4(R) G4(L) F4(R) E4(L) D4(R) C4(L)
  // Using standard Gecko 10-key C layout (center pair C4/D4):
  const order = ['D5', 'B4', 'G4', 'E4', 'C4', 'D4', 'F4', 'A4', 'C5', 'E5'];
  const mapByNote = Object.fromEntries(scale10.map((s, i) => [s.note, { ...s, rank: i }]));
  return order.map((noteStr, idx) => {
    const item = mapByNote[noteStr];
    const midi = noteToMidi(noteStr);
    const info = midiToNoteInfo(midi);
    const normalizedRank = item.rank / 9;
    return {
      id: `tine-${idx}`,
      index: idx,
      midi,
      note: info.note,
      name: info.name,
      octave: info.octave,
      solfege: info.solfege,
      degree: item.degree,
      dotsAbove: item.dotsAbove || 0,
      dotsBelow: item.dotsBelow || 0,
      side: idx < 5 ? 'left' : 'right',
      lengthRatio: 1 - normalizedRank * 0.42,
    };
  });
}

export const TUNING_PRESETS = {
  '17-C': {
    id: '17-C',
    label: '17キー Cメジャー（標準）',
    shortLabel: '17キー C',
    description: '最も一般的な17鍵カリンバ（C4〜E6）',
    isChromatic: false,
    minFreq: 210,
    maxFreq: 1650,
    tines: buildAlternatingLayout(SCALE_17_C),
  },
  '17-B': {
    id: '17-B',
    label: '17キー Bメジャー',
    shortLabel: '17キー B',
    description: '半音低い柔らかい響き（B3〜D#6）',
    isChromatic: false,
    minFreq: 195,
    maxFreq: 1560,
    tines: buildAlternatingLayout(transposeScale(SCALE_17_C, -1)),
  },
  '17-G': {
    id: '17-G',
    label: '17キー Gメジャー',
    shortLabel: '17キー G',
    description: '温かみのある低音域（G3〜B5）',
    isChromatic: false,
    minFreq: 160,
    maxFreq: 1250,
    tines: buildAlternatingLayout(transposeScale(SCALE_17_C, -5)),
  },
  '21-C': {
    id: '21-C',
    label: '21キー Cメジャー',
    shortLabel: '21キー C',
    description: '低音4鍵が加わった21鍵モデル（F3〜E6）',
    isChromatic: false,
    minFreq: 145,
    maxFreq: 1650,
    tines: buildAlternatingLayout(SCALE_21_C),
  },
  '10-C': {
    id: '10-C',
    label: '10キー Cメジャー',
    shortLabel: '10キー C',
    description: 'コンパクトな10鍵モデル（C4〜E5）',
    isChromatic: false,
    minFreq: 210,
    maxFreq: 850,
    tines: build10KeyLayout(),
  },
  chromatic: {
    id: 'chromatic',
    label: 'クロマチック（全12音）',
    shortLabel: 'クロマチック',
    description: '34鍵や特殊チューニング対応・すべての音階を自動判定',
    isChromatic: true,
    minFreq: 80,
    maxFreq: 2200,
    tines: buildAlternatingLayout(SCALE_17_C), // Visual reference remains 17-key C for playback
  },
};

/**
 * Find the closest target tine (or chromatic note) for a detected frequency.
 */
export function matchFrequency(freq, preset, a4 = 440, lockedTine = null) {
  if (lockedTine) {
    const targetFreq = midiToFreq(lockedTine.midi, a4);
    const cents = freqToCents(freq, targetFreq);
    return {
      tine: lockedTine,
      note: lockedTine.note,
      name: lockedTine.name,
      octave: lockedTine.octave,
      solfege: lockedTine.solfege,
      degree: lockedTine.degree,
      dotsAbove: lockedTine.dotsAbove,
      dotsBelow: lockedTine.dotsBelow,
      targetFreq,
      cents,
    };
  }

  if (preset.isChromatic) {
    const midiFloat = freqToMidiFloat(freq, a4);
    const nearestMidi = Math.round(midiFloat);
    const info = midiToNoteInfo(nearestMidi);
    const targetFreq = midiToFreq(nearestMidi, a4);
    const cents = freqToCents(freq, targetFreq);
    const matchingTine = preset.tines.find((t) => t.midi === nearestMidi) || null;
    return {
      tine: matchingTine,
      note: info.note,
      name: info.name,
      octave: info.octave,
      solfege: info.solfege,
      degree: matchingTine ? matchingTine.degree : '',
      dotsAbove: matchingTine ? matchingTine.dotsAbove : 0,
      dotsBelow: matchingTine ? matchingTine.dotsBelow : 0,
      targetFreq,
      cents,
    };
  }

  // Match against the nearest tine in the selected kalimba preset
  let bestTine = preset.tines[0];
  let bestAbsCents = Infinity;
  let bestCents = 0;
  let bestTargetFreq = midiToFreq(bestTine.midi, a4);

  for (const tine of preset.tines) {
    const targetFreq = midiToFreq(tine.midi, a4);
    const cents = freqToCents(freq, targetFreq);
    const absCents = Math.abs(cents);
    if (absCents < bestAbsCents) {
      bestAbsCents = absCents;
      bestCents = cents;
      bestTine = tine;
      bestTargetFreq = targetFreq;
    }
  }

  return {
    tine: bestTine,
    note: bestTine.note,
    name: bestTine.name,
    octave: bestTine.octave,
    solfege: bestTine.solfege,
    degree: bestTine.degree,
    dotsAbove: bestTine.dotsAbove,
    dotsBelow: bestTine.dotsBelow,
    targetFreq: bestTargetFreq,
    cents: bestCents,
  };
}
