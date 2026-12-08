/**
 * Keyboard shortcuts of the sheet music in Edit mode, as a pure key → action map (Settings lists
 * them). The Studio's handler asks this first while the sheet is being edited; keys it doesn't map
 * (Space, F, E, Home) keep their usual meaning. Inputs and dialogs are ignored by the caller
 * (studioKeys.ts shouldHandleGlobalKey).
 */
export type SheetAction =
  | { type: 'pitch'; kind: 'step' | 'octave' | 'semi'; dir: 1 | -1 }
  | { type: 'move'; dir: 1 | -1; beat: boolean }
  | { type: 'selectNext'; dir: 1 | -1 }
  | { type: 'seek'; dir: 1 | -1; small: boolean }
  | { type: 'length'; step: 1 | -1 }
  | { type: 'dot' }
  | { type: 'triplet' }
  | { type: 'addMode' }
  | { type: 'escape' }
  | { type: 'delete' }
  | { type: 'hand'; hand: 'L' | 'R' | 'toggle' }
  | { type: 'tie' }
  | { type: 'undo' }
  | { type: 'redo' }
  | { type: 'selectAll' }
  | { type: 'quantize' }
  | { type: 'finger'; finger: 0 | 1 | 2 | 3 | 4 | 5 }
  | { type: 'art'; art: 'staccato' | 'accent' | 'tenuto' | 'marcato' }
  | { type: 'slur' }
  | { type: 'wedge'; dir: 'cresc' | 'dim' }
  | { type: 'pedal' }
  | { type: 'picker'; picker: 'dyn' | 'text' | 'key' | 'time' | 'tempo' }
  | { type: 'help' }
  // Write mode (notes typed at a cursor)
  | { type: 'write'; letter: 'A' | 'B' | 'C' | 'D' | 'E' | 'F' | 'G'; chord: boolean }
  | { type: 'writeLen'; len: number }
  | { type: 'writeDot' }
  | { type: 'writeTriplet' }
  | { type: 'writeRest' }
  | { type: 'cursor'; dir: 1 | -1; bar: boolean }
  | { type: 'writeHand' }
  | { type: 'writeBack' }
  // bar tools (components/studio/sheet/sheetBars.ts)
  | { type: 'bars'; op: 'copy' | 'cut' | 'paste' | 'repeat' | 'clear' };

export interface SheetKeyLike {
  code: string;
  key: string;
  shiftKey: boolean;
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
}

/** Lengths of the digit keys in Write mode (divisions): 16th, 8th, quarter, half, whole. */
export const WRITE_DIGIT_LEN: Record<string, number> = { Digit3: 3, Digit4: 6, Digit5: 12, Digit6: 24, Digit7: 48 };

/**
 * Write mode's own keys (letters write notes, digits pick lengths, the arrows move the cursor), or
 * null for a key that keeps its Edit-mode meaning there (↑ / ↓, [ ], T, H / L / R, Del …).
 */
function writeKeyAction(e: SheetKeyLike): SheetAction | null {
  const letter = /^Key([A-G])$/.exec(e.code);
  if (letter && !e.altKey) return { type: 'write', letter: letter[1] as 'A', chord: e.shiftKey };
  if (e.code === 'Digit3' && e.altKey && !e.shiftKey) return { type: 'writeTriplet' };
  if (e.altKey) return null;
  if (!e.shiftKey && WRITE_DIGIT_LEN[e.code]) return { type: 'writeLen', len: WRITE_DIGIT_LEN[e.code] };
  if (!e.shiftKey && (e.code === 'Digit0' || e.code === 'Numpad0')) return { type: 'writeRest' };
  if (!e.shiftKey && (e.code === 'Period' || e.code === 'NumpadDecimal')) return { type: 'writeDot' };
  if (e.code === 'ArrowLeft' || e.code === 'ArrowRight') return { type: 'cursor', dir: e.code === 'ArrowRight' ? 1 : -1, bar: e.shiftKey };
  if (e.code === 'Tab') return { type: 'writeHand' };
  if (e.code === 'Backspace') return { type: 'writeBack' };
  // fingering by digits is off while digits pick lengths (the toolbar still sets it)
  if (/^Digit[0-9]$/.test(e.code) && !e.shiftKey) return { type: 'writeLen', len: 0 };
  return null;
}

/**
 * The action of a key press on the sheet in Edit mode, or null (not a sheet key). `sheetFocused`:
 * the music itself has the keyboard focus (Alt+← / → then pick notes even with none selected;
 * otherwise they stay the browser's Back / Forward). `writeMode`: Write mode is on (its keys first).
 * `barsSelected`: bars are selected for the bar tools (and no notes): R repeats them, Del clears them.
 */
export function sheetKeyAction(e: SheetKeyLike, hasSelection: boolean, sheetFocused = false, writeMode = false, barsSelected = false): SheetAction | null {
  const mod = e.ctrlKey || e.metaKey;
  if (writeMode && !mod) {
    const w = writeKeyAction(e);
    if (w) return w;
  }
  if (mod) {
    if (e.code === 'KeyZ') return e.shiftKey ? { type: 'redo' } : { type: 'undo' };
    if (e.code === 'KeyY') return { type: 'redo' };
    if (e.code === 'KeyA') return { type: 'selectAll' };
    // bars: copy and cut need bars selected (or Write mode's cursor bar); paste goes to the cursor's bar
    if (!e.altKey && !e.shiftKey && (e.code === 'KeyC' || e.code === 'KeyX') && (barsSelected || writeMode)) return { type: 'bars', op: e.code === 'KeyC' ? 'copy' : 'cut' };
    if (!e.altKey && !e.shiftKey && e.code === 'KeyV') return { type: 'bars', op: 'paste' };
    return null;
  }
  if (barsSelected && !hasSelection && !e.altKey && !e.shiftKey) {
    if (e.code === 'KeyR') return { type: 'bars', op: 'repeat' };
    if (e.code === 'Delete' || (!writeMode && e.code === 'Backspace')) return { type: 'bars', op: 'clear' };
  }
  if (e.key === '?' || (e.code === 'Slash' && e.shiftKey)) return { type: 'help' };
  if (e.key === '<' || (e.code === 'Comma' && e.shiftKey)) return { type: 'wedge', dir: 'cresc' };
  if (e.key === '>' || (e.code === 'Period' && e.shiftKey)) return { type: 'wedge', dir: 'dim' };
  const digit = /^Digit([0-5])$/.exec(e.code);
  if (digit && !e.altKey && !e.shiftKey) return { type: 'finger', finger: Number(digit[1]) as 0 | 1 | 2 | 3 | 4 | 5 };
  if (e.altKey && e.code !== 'Digit3' && !e.code.startsWith('Arrow')) return null;
  switch (e.code) {
    case 'KeyS':
      return e.shiftKey ? { type: 'slur' } : { type: 'art', art: 'staccato' };
    case 'KeyA':
      return { type: 'art', art: e.shiftKey ? 'marcato' : 'accent' };
    case 'KeyU':
      return e.shiftKey ? null : { type: 'art', art: 'tenuto' };
    case 'KeyP':
      return e.shiftKey ? null : { type: 'pedal' };
    case 'KeyD':
      return e.shiftKey ? null : { type: 'picker', picker: 'dyn' };
    case 'KeyW':
      return e.shiftKey ? null : { type: 'picker', picker: 'text' };
    case 'KeyK':
      return e.shiftKey ? null : { type: 'picker', picker: 'key' };
    case 'KeyM':
      return e.shiftKey ? null : { type: 'picker', picker: 'time' };
    case 'ArrowUp':
    case 'ArrowDown': {
      const dir = e.code === 'ArrowUp' ? 1 : -1;
      if (!hasSelection) return null;
      return { type: 'pitch', kind: e.shiftKey ? 'octave' : e.altKey ? 'semi' : 'step', dir };
    }
    case 'ArrowLeft':
    case 'ArrowRight': {
      const dir = e.code === 'ArrowRight' ? 1 : -1;
      if (e.altKey) return hasSelection || sheetFocused ? { type: 'selectNext', dir } : null;
      if (!hasSelection) return { type: 'seek', dir, small: e.shiftKey };
      return { type: 'move', dir, beat: e.shiftKey };
    }
    case 'BracketLeft':
      return { type: 'length', step: -1 };
    case 'BracketRight':
      return { type: 'length', step: 1 };
    case 'Period':
    case 'NumpadDecimal':
      return e.altKey ? null : { type: 'dot' };
    case 'Digit3':
      return e.altKey ? { type: 'triplet' } : null;
    case 'KeyN':
      return e.altKey ? null : { type: 'addMode' };
    case 'Escape':
      return { type: 'escape' };
    case 'Delete':
    case 'Backspace':
      return { type: 'delete' };
    case 'KeyH':
      return e.altKey ? null : { type: 'hand', hand: 'toggle' };
    case 'KeyL':
      return e.altKey ? null : { type: 'hand', hand: 'L' };
    case 'KeyR':
      return e.altKey ? null : { type: 'hand', hand: 'R' };
    case 'KeyT':
      return e.altKey ? null : e.shiftKey ? { type: 'picker', picker: 'tempo' } : { type: 'tie' };
    case 'KeyQ':
      return { type: 'quantize' };
  }
  return null;
}

/** The shortcut list shown in Settings (Sheet music, Edit mode). */
export const SHEET_SHORTCUTS: [string, string][] = [
  ['Click / Shift+click', 'Select a note / add to the selection'],
  ['Drag on empty paper', 'Select the notes in a box'],
  ['Drag a selected note', 'Move it (up/down: pitch, sideways: time)'],
  ['Double-click a staff', 'Add a note there'],
  ['N', 'Write mode on/off (type or click to place notes)'],
  ['↑ / ↓', 'Up / down one step in the key'],
  ['Shift+↑ / ↓', 'Up / down an octave'],
  ['Alt+↑ / ↓', 'Sharp / flat (one semitone)'],
  ['← / →', 'Earlier / later by a grid step (Shift: a beat); no selection: seek'],
  ['Alt+← / →', 'Select the previous / next note'],
  ['[ / ]', 'Shorter / longer'],
  ['.', 'Dot on/off'],
  ['Alt+3', 'Triplet on/off'],
  ['H / L / R', 'Swap hands / left hand / right hand'],
  ['T', 'Tie / untie'],
  ['Del / Backspace', 'Delete'],
  ['Esc', 'Leave Write mode, then clear the selection'],
  ['1–5 / 0', 'Fingering / clear it'],
  ['S / A / U / Shift+A', 'Staccato / accent / tenuto / marcato'],
  ['Shift+S', 'Slur over the selection'],
  ['< / >', 'Crescendo / diminuendo over the selection'],
  ['D', 'Dynamics (← / → choose, Enter applies)'],
  ['P', 'Pedal over the selection'],
  ['W', 'Words (text)'],
  ['K / M / Shift+T', 'Key / time signature / tempo from this bar'],
  ['Click a marking', 'Select it: Del removes it, ← / → move it (Shift: its end)'],
  ['Click a bar number', 'Select the bar (Shift+click: more bars)'],
  ['Ctrl/⌘+C / X / V', 'Copy / cut / paste bars (paste goes to the cursor’s bar)'],
  ['R (bars selected)', 'Repeat the bars right after themselves'],
  ['Del (bars selected)', 'Clear the bars (the time stays)'],
  ['Ctrl/⌘+Z / Ctrl/⌘+Shift+Z', 'Undo / redo'],
  ['Ctrl/⌘+A', 'Select all'],
  ['?', 'Help and shortcuts'],
];

/** The keys of Write mode (Help, Settings). */
export const WRITE_SHORTCUTS: [string, string][] = [
  ['A–G', 'Write that note at the cursor (the octave closest to the last one, sharps and flats from the key)'],
  ['Shift+A–G', 'Add that note to the chord just written'],
  ['3 / 4 / 5 / 6 / 7', '16th / 8th / quarter / half / whole'],
  ['.', 'Dotted on/off'],
  ['Alt+3', 'Triplet on/off'],
  ['0', 'Rest (clears this hand’s notes under it)'],
  ['← / →', 'Move the cursor by the length (Shift: to the bar line)'],
  ['Tab / Shift+Tab', 'Switch between the right and left hand'],
  ['Backspace', 'Remove the last note written and step back'],
  ['↑ / ↓, Shift / Alt', 'Change the note just written (step, octave, semitone)'],
  ['Click a piano key', 'Write that exact note at the cursor (Shift+click: add it to the chord)'],
  ['Click the staff', 'Write a note there; click a note to go to it'],
  ['Esc', 'Leave Write mode'],
];

/** Runs sheet actions; set by the sheet view while it is mounted (it loads with the notation code). */
let handler: ((a: SheetAction) => boolean) | null = null;
export function setSheetActionHandler(h: ((a: SheetAction) => boolean) | null): void {
  handler = h;
}
export const sheetActionHandler = () => handler;
