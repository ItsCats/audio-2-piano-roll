/**
 * Write mode from a MIDI keyboard (step entry): each key pressed writes that exact pitch at the
 * cursor of its hand, with the length chosen in the Write tools, and the cursor moves on. Keys
 * pressed together make a chord at one position: a key joins the chord when it comes within
 * CHORD_WINDOW_MS of the chord's first key, or while a key of the chord is still held.
 *
 * The hand is the writing hand, or with "Auto hand" the side of the split point the key is on
 * (below it: left hand; at or above it: right hand). Each hand then has its own chord and its own
 * cursor, which moves on by itself. The sustain pedal plays no part in step entry.
 *
 * Pure logic: the grouping of key presses (MidiChordGrouper) and the write operation a press makes
 * (midiStepOp, on lib/sheet/write.ts). The Studio feeds it Web MIDI events (components/studio/sheet/sheetMidiInput.ts).
 */
import type { SheetCtx } from './edit';
import { writePitchOp, type WriteHand, type WriteResult } from './write';

/** Keys starting within this many ms of a chord's first key join it. */
export const CHORD_WINDOW_MS = 40;
/** The default split point of "Auto hand": middle C (C4). */
export const DEFAULT_SPLIT = 60;

export interface MidiEntryOptions {
  /** Each key's hand from the split point (else every key writes with `hand`). */
  autoHand: boolean;
  /** Keys below this MIDI number are the left hand's (Auto hand). */
  split: number;
  /** The writing hand (Auto hand off). */
  hand: WriteHand;
}

/** The hand a key writes with. */
export function midiHand(midi: number, o: MidiEntryOptions): WriteHand {
  return o.autoHand ? (midi < o.split ? 'L' : 'R') : o.hand;
}

/** What one key press writes. */
export interface MidiStep {
  hand: WriteHand;
  midi: number;
  /** How hard it was played, 0..1. */
  vel: number;
  /** Added to the chord the hand just started (else a new note at the cursor). */
  chord: boolean;
  /**
   * The undo step it belongs to: the presses of one chord share it (both hands' when their first
   * keys come together), so a chord is taken back at once.
   */
  undo: number;
}

interface Group {
  /** When its first key went down (ms). */
  at: number;
  undo: number;
  midis: Set<number>;
}

/** Groups key presses into chords, per hand. Times are in ms (any clock that only moves forward). */
export class MidiChordGrouper {
  private held = new Map<number, WriteHand>();
  private groups: Partial<Record<WriteHand, Group>> = {};
  private undoCount = 0;
  private lastUndo: { at: number; undo: number } | null = null;

  /** A key went down: what it writes, or null (the same key again in the chord it is in: nothing to add). */
  noteOn(midi: number, velocity: number, t: number, o: MidiEntryOptions): MidiStep | null {
    const hand = midiHand(midi, o);
    const g = this.groups[hand];
    const heldInHand = [...this.held.values()].some((h) => h === hand);
    const joins = !!g && (t - g.at <= CHORD_WINDOW_MS || heldInHand);
    this.held.set(midi, hand);
    const vel = Math.max(0, Math.min(1, velocity));
    if (joins) {
      if (g.midis.has(midi)) return null;
      g.midis.add(midi);
      return { hand, midi, vel, chord: true, undo: g.undo };
    }
    // a new chord: its undo step is shared with the other hand's chord when they start together
    const undo = this.lastUndo && t - this.lastUndo.at <= CHORD_WINDOW_MS ? this.lastUndo.undo : ++this.undoCount;
    this.lastUndo = { at: t, undo };
    this.groups[hand] = { at: t, undo, midis: new Set([midi]) };
    return { hand, midi, vel, chord: false, undo };
  }

  /** A key went up. */
  noteOff(midi: number): void {
    this.held.delete(midi);
  }

  /** Keys held now (for tests and the status). */
  get heldCount(): number {
    return this.held.size;
  }

  /** Forget held keys and open chords (MIDI turned off, another song, the cursor moved by hand). */
  reset(): void {
    this.held.clear();
    this.groups = {};
    this.lastUndo = null;
  }
}

/**
 * The write a key press makes at its hand's cursor: a new note (the cursor moves past it) or a tone
 * added to the chord the hand just wrote (the cursor stays). `cursors` are both hands' cursors; the
 * result has them after the write (only the key's hand moves).
 */
export function midiStepOp(ctx: SheetCtx, cursors: Record<WriteHand, number>, step: Pick<MidiStep, 'hand' | 'midi' | 'vel' | 'chord'>, len: number): { result: WriteResult & { chord: boolean }; cursors: Record<WriteHand, number> } {
  const result = writePitchOp(ctx, { cursor: cursors[step.hand], hand: step.hand, midi: step.midi, len, chord: step.chord, vel: step.vel });
  return { result, cursors: { ...cursors, [step.hand]: result.cursor } };
}

/** Where writing from a MIDI keyboard stands: off, asking the browser, listening (the keyboards' names), refused. */
export interface MidiWriteState {
  state: 'off' | 'asking' | 'on' | 'error';
  devices: string[];
  error: string | null;
}

/** "MIDI: Digital Piano" for the status line (null while writing from MIDI is off). */
export function midiStatusText(m: MidiWriteState): string | null {
  if (m.state === 'off') return null;
  if (m.state === 'asking') return 'MIDI: connecting…';
  if (m.state === 'error') return 'MIDI: not allowed';
  if (!m.devices.length) return 'MIDI: no keyboard found';
  return `MIDI: ${m.devices[0]}${m.devices.length > 1 ? ` +${m.devices.length - 1}` : ''}`;
}
