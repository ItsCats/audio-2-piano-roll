/**
 * Write mode on the open song: the cursor of each hand, and the key actions that write notes at it
 * (lib/sheet/write.ts), each one undo step through runSheetEdit. The cursor lives in the sheet's UI
 * state (state/sheetUi.ts), kept per song and level.
 */
import type { SheetCtx } from '../../../lib/sheet/edit';
import { lengthName, spanOf } from '../../../lib/sheet/edit';
import {
  backspaceOp,
  barBeat,
  barStep,
  chordOp,
  cursorStart,
  cursorStep,
  letterToMidi,
  prevMidiAt,
  restOp,
  toggleDot,
  writeLength,
  writeOp,
  writePitchOp,
  type Letter,
  type WriteHand,
  type WriteResult,
} from '../../../lib/sheet/write';
import { keyAt } from '../../../lib/sheet/keys';
import { midiStatusText } from '../../../lib/sheet/midiEntry';
import { audition, runSheetEdit, sheetCtx } from '../../../state/sheetEdit';
import { useSheetUi, type SheetUiState } from '../../../state/sheetUi';
import { useStudio } from '../../../state/studioStore';

type WriteState = NonNullable<SheetUiState['write']>;

const keyOf = (ctx: SheetCtx) => `${ctx.song.id}:${ctx.level}`;

/** The cursors for the open song and level (placed after each hand's last note the first time). */
export function writeState(ctx: SheetCtx): WriteState {
  const w = useSheetUi.getState().write;
  if (w && w.key === keyOf(ctx)) return w;
  return { key: keyOf(ctx), R: cursorStart(ctx, 'R'), L: cursorStart(ctx, 'L'), last: { R: null, L: null } };
}

function setCursor(ctx: SheetCtx, hand: WriteHand, cursor: number, last?: number | null) {
  const w = writeState(ctx);
  useSheetUi.getState().set({ write: { ...w, [hand]: Math.max(0, cursor), last: last === undefined ? w.last : { ...w.last, [hand]: last } } });
}

/** Moves a hand's cursor (a click on the staff or on a note); the hand becomes the writing hand. */
export function placeCursor(hand: WriteHand, pos: number, last?: number | null): void {
  const ctx = sheetCtx();
  if (!ctx) return;
  setCursor(ctx, hand, pos, last);
  useSheetUi.getState().set({ writeHand: hand });
}

/** The length the next note gets (the palette length, as a triplet when Triplet is on). */
export function nextLength(ctx: SheetCtx | null): number {
  const ui = useSheetUi.getState();
  const w = ctx ? writeState(ctx) : null;
  return writeLength(ctx, ui.addLen, ui.triplet, w ? w[ui.writeHand] : 0);
}

/** Runs a write result: the edit (one undo step) and the cursor. */
function run(ctx: SheetCtx, hand: WriteHand, r: WriteResult, last?: number | null): boolean {
  let changed = false;
  if (r.edit) {
    const edit = r.edit;
    changed = runSheetEdit(() => edit, { quiet: true });
  }
  // the edit may have added bars: the cursor is read against the new song's Score next time
  setCursor(ctx, hand, r.cursor, last);
  return changed;
}

/** A letter: a note at the cursor (Shift: a tone added to the chord just written). */
export function writeLetter(letter: Letter, chord: boolean): void {
  const ctx = sheetCtx();
  if (!ctx) return;
  const ui = useSheetUi.getState();
  const hand = ui.writeHand;
  const w = writeState(ctx);
  const cursor = w[hand];
  if (chord) {
    const r = chordOp(ctx, { cursor, hand, letter, below: w.last[hand] });
    if (r) {
      run(ctx, hand, r, r.midi);
      audition([r.midi]);
      return;
    }
  }
  const k = keyAt(ctx.score, Math.min(ctx.score.measureCount - 1, ctx.score.time.measureOf(cursor)));
  const prev = w.last[hand] ?? prevMidiAt(ctx, hand, cursor);
  const midi = letterToMidi(letter, prev, k.fifths, hand, k.minorTonic);
  run(ctx, hand, writeOp(ctx, { cursor, hand, midi, len: nextLength(ctx) }), midi);
  audition([midi]);
}

/**
 * A key of the on-screen piano: that exact pitch at the cursor (`chord`: Shift+click, or the phone's
 * Chord toggle: added to the chord just written). It sounds (the piano plays it when pressed).
 */
export function writePitch(midi: number, chord: boolean): void {
  const ctx = sheetCtx();
  if (!ctx) return;
  const hand = useSheetUi.getState().writeHand;
  const cursor = writeState(ctx)[hand];
  const r = writePitchOp(ctx, { cursor, hand, midi, len: nextLength(ctx), chord });
  run(ctx, hand, r, midi);
}

/** 0: a rest at the cursor. */
export function writeRest(): void {
  const ctx = sheetCtx();
  if (!ctx) return;
  const hand = useSheetUi.getState().writeHand;
  run(ctx, hand, restOp(ctx, { cursor: writeState(ctx)[hand], hand, len: nextLength(ctx) }));
}

/** Backspace: the last note written goes (or the cursor steps back). */
export function writeBack(): void {
  const ctx = sheetCtx();
  if (!ctx) return;
  const hand = useSheetUi.getState().writeHand;
  const r = backspaceOp(ctx, { cursor: writeState(ctx)[hand], hand, len: nextLength(ctx) });
  run(ctx, hand, r, r.edit ? null : undefined);
}

/** ← / →: the cursor by the length (`bar`: to the previous / next bar line). */
export function moveCursor(dir: 1 | -1, bar: boolean): void {
  const ctx = sheetCtx();
  if (!ctx) return;
  const hand = useSheetUi.getState().writeHand;
  const cur = writeState(ctx)[hand];
  setCursor(ctx, hand, bar ? barStep(ctx, cur, dir) : cursorStep(cur, nextLength(ctx), dir), null);
}

/** Tab: the other hand. */
export function switchHand(): void {
  const ui = useSheetUi.getState();
  const ctx = sheetCtx();
  // the cursor state is created for this song now, so both hands keep their places
  if (ctx) ui.set({ write: writeState(ctx) });
  ui.set({ writeHand: ui.writeHand === 'R' ? 'L' : 'R' });
}

/** A palette length for the next notes (a digit key or a button): the dot goes. */
export function setWriteLength(len: number): void {
  useSheetUi.getState().set({ addLen: len });
}

/** "." on the next notes' length. */
export function toggleWriteDot(): void {
  const ui = useSheetUi.getState();
  ui.set({ addLen: toggleDot(ui.addLen), ...(ui.triplet ? { triplet: false } : {}) });
}

/** Triplet on or off for the next notes (a dotted length loses its dot). */
export function toggleWriteTriplet(): void {
  const ui = useSheetUi.getState();
  const plain = [9, 18, 36, 72].includes(ui.addLen) ? toggleDot(ui.addLen) : ui.addLen;
  ui.set({ triplet: !ui.triplet, addLen: plain });
}

/** After a click selected a note in Write mode: that hand's cursor goes to the note's end. */
export function cursorAfterNotes(ids: number[]): void {
  const ctx = sheetCtx();
  if (!ctx) return;
  const notes = ctx.song.arrangements[ctx.level].notes.filter((n) => ids.includes(n.id));
  if (!notes.length) return;
  const n = notes.reduce((a, b) => (spanOf(ctx, b).off > spanOf(ctx, a).off ? b : a));
  placeCursor(n.hand === 'L' ? 'L' : 'R', spanOf(ctx, n).off, n.midi);
}

/** "Next: quarter note · right hand · bar 3, beat 2 · type A–G" */
export function writeStatus(ctx: SheetCtx, touch: boolean, piano = false): string {
  const hand = useSheetUi.getState().writeHand;
  const pos = writeState(ctx)[hand];
  const { bar, beat } = barBeat(ctx, pos);
  const len = nextLength(ctx);
  const ui = useSheetUi.getState();
  const how = touch ? (ui.chordNext ? 'taps add to the chord' : 'tap a key or the staff') : piano ? 'type A–G or click a key' : 'type A–G';
  const midi = midiStatusText(ui.midi);
  return `Next: ${lengthName(len)} note · ${hand === 'L' ? 'left' : 'right'} hand · bar ${bar}, beat ${beat} · ${how}${midi ? ` · ${midi}` : ''}`;
}

/** The hand and position the cursor of the open song is drawn at (null outside Write mode). */
export function useWriteCursor(): { hand: WriteHand; pos: number } | null {
  const on = useSheetUi((s) => s.addMode);
  const hand = useSheetUi((s) => s.writeHand);
  const w = useSheetUi((s) => s.write);
  const song = useStudio((s) => s.song);
  const level = useStudio((s) => s.difficulty);
  if (!on || !song) return null;
  if (w && w.key === `${song.id}:${level}`) return { hand, pos: w[hand] };
  const ctx = sheetCtx();
  return ctx ? { hand, pos: writeState(ctx)[hand] } : null;
}
