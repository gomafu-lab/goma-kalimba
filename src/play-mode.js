/**
 * Play-mode keyboard mappings (IME-safe via KeyboardEvent.code)
 * and built-in kalimba demo/practice songs.
 */

/**
 * Ergonomic left-to-right PC keyboard mappings.
 * Center keys sit under index fingers (F / G / H) so ascending scales
 * alternate left/right just like real kalimba thumbs!
 * Uses KeyboardEvent.code so playing works even when Japanese IME is active.
 */
const KEYMAP_17 = [
  { code: 'KeyQ', label: 'Q' },
  { code: 'KeyW', label: 'W' },
  { code: 'KeyE', label: 'E' },
  { code: 'KeyR', label: 'R' },
  { code: 'KeyA', label: 'A' },
  { code: 'KeyS', label: 'S' },
  { code: 'KeyD', label: 'D' },
  { code: 'KeyF', label: 'F' },
  { code: 'KeyG', label: 'G' }, // Center tine (C4 on 17-C)
  { code: 'KeyH', label: 'H' },
  { code: 'KeyJ', label: 'J' },
  { code: 'KeyK', label: 'K' },
  { code: 'KeyL', label: 'L' },
  { code: 'KeyU', label: 'U' },
  { code: 'KeyI', label: 'I' },
  { code: 'KeyO', label: 'O' },
  { code: 'KeyP', label: 'P' },
];

const KEYMAP_21 = [
  { code: 'Digit1', label: '1' },
  { code: 'KeyQ', label: 'Q' },
  { code: 'KeyW', label: 'W' },
  { code: 'KeyE', label: 'E' },
  { code: 'KeyR', label: 'R' },
  { code: 'KeyA', label: 'A' },
  { code: 'KeyS', label: 'S' },
  { code: 'KeyD', label: 'D' },
  { code: 'KeyF', label: 'F' },
  { code: 'KeyG', label: 'G' },
  { code: 'KeyB', label: 'B' }, // Center tine (F3 on 21-C)
  { code: 'KeyH', label: 'H' },
  { code: 'KeyJ', label: 'J' },
  { code: 'KeyK', label: 'K' },
  { code: 'KeyL', label: 'L' },
  { code: 'KeyT', label: 'T' },
  { code: 'KeyY', label: 'Y' },
  { code: 'KeyU', label: 'U' },
  { code: 'KeyI', label: 'I' },
  { code: 'KeyO', label: 'O' },
  { code: 'KeyP', label: 'P' },
];

const KEYMAP_10 = [
  { code: 'KeyA', label: 'A' },
  { code: 'KeyS', label: 'S' },
  { code: 'KeyD', label: 'D' },
  { code: 'KeyF', label: 'F' },
  { code: 'KeyG', label: 'G' },
  { code: 'KeyH', label: 'H' },
  { code: 'KeyJ', label: 'J' },
  { code: 'KeyK', label: 'K' },
  { code: 'KeyL', label: 'L' },
  { code: 'Semicolon', label: ';' },
];

/**
 * Return the keyboard mapping list aligned left-to-right with preset.tines.
 */
export function getKeyMapForTineCount(count) {
  if (count === 21) return KEYMAP_21;
  if (count === 10) return KEYMAP_10;
  return KEYMAP_17;
}

/**
 * Built-in public-domain melodies defined by kalimba scale degree + octave offset
 * so they work seamlessly across 17-key C, B, G, and 21-key C layouts!
 *
 * Each step: { keys: [degreeKey, ...], beats: number }
 * degreeKey format: "1", "2", ... "7", "1•" (octave +1), "1••" (octave +2)
 */
export const PRACTICE_SONGS = {
  twinkle: {
    id: 'twinkle',
    title: 'きらきら星',
    bpm: 112,
    steps: [
      { keys: ['1'], beats: 1 },
      { keys: ['1'], beats: 1 },
      { keys: ['5'], beats: 1 },
      { keys: ['5'], beats: 1 },
      { keys: ['6'], beats: 1 },
      { keys: ['6'], beats: 1 },
      { keys: ['5'], beats: 2 },

      { keys: ['4'], beats: 1 },
      { keys: ['4'], beats: 1 },
      { keys: ['3'], beats: 1 },
      { keys: ['3'], beats: 1 },
      { keys: ['2'], beats: 1 },
      { keys: ['2'], beats: 1 },
      { keys: ['1'], beats: 2 },

      { keys: ['5'], beats: 1 },
      { keys: ['5'], beats: 1 },
      { keys: ['4'], beats: 1 },
      { keys: ['4'], beats: 1 },
      { keys: ['3'], beats: 1 },
      { keys: ['3'], beats: 1 },
      { keys: ['2'], beats: 2 },

      { keys: ['5'], beats: 1 },
      { keys: ['5'], beats: 1 },
      { keys: ['4'], beats: 1 },
      { keys: ['4'], beats: 1 },
      { keys: ['3'], beats: 1 },
      { keys: ['3'], beats: 1 },
      { keys: ['2'], beats: 2 },

      { keys: ['1'], beats: 1 },
      { keys: ['1'], beats: 1 },
      { keys: ['5'], beats: 1 },
      { keys: ['5'], beats: 1 },
      { keys: ['6'], beats: 1 },
      { keys: ['6'], beats: 1 },
      { keys: ['5'], beats: 2 },

      { keys: ['4'], beats: 1 },
      { keys: ['4'], beats: 1 },
      { keys: ['3'], beats: 1 },
      { keys: ['3'], beats: 1 },
      { keys: ['2'], beats: 1 },
      { keys: ['2'], beats: 1 },
      { keys: ['1'], beats: 2.5 },
    ],
  },

  canon: {
    id: 'canon',
    title: 'パッヘルベルのカノン',
    bpm: 84,
    steps: [
      { keys: ['3•', '1'], beats: 1.5 },
      { keys: ['2•', '5'], beats: 1.5 },
      { keys: ['1•', '6'], beats: 1.5 },
      { keys: ['7', '3'], beats: 1.5 },
      { keys: ['6', '4'], beats: 1.5 },
      { keys: ['5', '1'], beats: 1.5 },
      { keys: ['6', '4'], beats: 1.5 },
      { keys: ['7', '5'], beats: 1.5 },

      { keys: ['1•', '1'], beats: 0.75 },
      { keys: ['3•'], beats: 0.75 },
      { keys: ['5•', '5'], beats: 0.75 },
      { keys: ['4•'], beats: 0.75 },
      { keys: ['3•', '6'], beats: 0.75 },
      { keys: ['2•'], beats: 0.75 },
      { keys: ['1•', '3'], beats: 0.75 },
      { keys: ['7'], beats: 0.75 },

      { keys: ['6', '4'], beats: 0.75 },
      { keys: ['1•'], beats: 0.75 },
      { keys: ['3•', '1'], beats: 0.75 },
      { keys: ['2•'], beats: 0.75 },
      { keys: ['1•', '4'], beats: 0.75 },
      { keys: ['7'], beats: 0.75 },
      { keys: ['6', '5'], beats: 0.75 },
      { keys: ['7'], beats: 0.75 },
      { keys: ['1•', '1'], beats: 2.5 },
    ],
  },

  amazing: {
    id: 'amazing',
    title: 'アメイジング・グレイス',
    bpm: 92,
    steps: [
      { keys: ['5'], beats: 1 },
      { keys: ['1•', '1'], beats: 2 },
      { keys: ['3•'], beats: 0.5 },
      { keys: ['1•'], beats: 0.5 },
      { keys: ['3•'], beats: 2 },
      { keys: ['2•'], beats: 1 },
      { keys: ['1•', '4'], beats: 2 },
      { keys: ['6'], beats: 1 },
      { keys: ['5', '1'], beats: 2 },

      { keys: ['5'], beats: 1 },
      { keys: ['1•', '1'], beats: 2 },
      { keys: ['3•'], beats: 0.5 },
      { keys: ['1•'], beats: 0.5 },
      { keys: ['3•'], beats: 2 },
      { keys: ['2•'], beats: 1 },
      { keys: ['5•', '5'], beats: 3 },

      { keys: ['3•'], beats: 1 },
      { keys: ['5•', '1'], beats: 2 },
      { keys: ['3•'], beats: 0.5 },
      { keys: ['1•'], beats: 0.5 },
      { keys: ['3•'], beats: 2 },
      { keys: ['2•'], beats: 1 },
      { keys: ['1•', '4'], beats: 2 },
      { keys: ['6'], beats: 1 },
      { keys: ['5', '1'], beats: 2 },

      { keys: ['5'], beats: 1 },
      { keys: ['1•', '1'], beats: 2 },
      { keys: ['3•'], beats: 0.5 },
      { keys: ['1•'], beats: 0.5 },
      { keys: ['3•', '5'], beats: 2 },
      { keys: ['2•'], beats: 1 },
      { keys: ['1•', '1'], beats: 3 },
    ],
  },
};

/**
 * Convert a tine object to its degreeKey string (e.g., "1", "3•", "2••", "4̣").
 */
export function tineToDegreeKey(tine) {
  if (tine.dotsBelow > 0) return `${tine.degree}${'̣'.repeat(tine.dotsBelow)}`;
  if (tine.dotsAbove > 0) return `${tine.degree}${'•'.repeat(tine.dotsAbove)}`;
  return tine.degree;
}

/**
 * Find the tine index in a preset matching a degreeKey (e.g., "3•").
 * Returns -1 if the preset (e.g. 10-key) does not contain that high note.
 */
export function findTineIndexByDegreeKey(preset, degreeKey) {
  return preset.tines.findIndex((t) => tineToDegreeKey(t) === degreeKey);
}
