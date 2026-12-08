/** Write mode from a MIDI keyboard: chord grouping, Auto hand, the cursors, velocity (lib/sheet/midiEntry.ts). */
import { describe, expect, it } from 'vitest';
import type { Song } from '../../src/lib/music/types';
import { sortNotes } from '../../src/lib/music/cleanup';
import { buildSheet } from '../../src/lib/sheet';
import { newWrittenSong } from '../../src/lib/sheet/blank';
import { spanOf, type SheetCtx, type SheetEditResult } from '../../src/lib/sheet/edit';
import { CHORD_WINDOW_MS, DEFAULT_SPLIT, MidiChordGrouper, midiHand, midiStatusText, midiStepOp, type MidiEntryOptions } from '../../src/lib/sheet/midiEntry';
import type { WriteHand } from '../../src/lib/sheet/write';

const blank = (): Song => newWrittenSong({ title: 'Test piece', beatsPerBar: 4, beatUnit: 4, fifths: 0, mode: 'major', tempo: 120, bars: 8 });
const ctxOf = (song: Song): SheetCtx => ({ song, level: 'hard', score: buildSheet(song, 'hard') });
function apply(song: Song, res: SheetEditResult | null): Song {
  if (!res) return song;
  const sheet = song.sheet!;
  return {
    ...song,
    arrangements: { ...song.arrangements, hard: { ...song.arrangements.hard, notes: sortNotes(res.notes), edited: true } },
    sheet: res.bars !== undefined && res.bars > (sheet.bars ?? 0) ? { ...sheet, bars: res.bars } : sheet,
    ...(res.duration !== undefined ? { duration: res.duration } : {}),
  };
}

const R: MidiEntryOptions = { autoHand: false, split: DEFAULT_SPLIT, hand: 'R' };
const AUTO: MidiEntryOptions = { autoHand: true, split: DEFAULT_SPLIT, hand: 'R' };

/** A keyboard player: key presses at times (ms) through the grouper into the song, like the Studio does. */
class Player {
  song = blank();
  cursors: Record<WriteHand, number> = { R: 0, L: 0 };
  grouper = new MidiChordGrouper();
  undoSteps = new Set<number>();
  constructor(public opts: MidiEntryOptions = R, public len = 12) {}
  on(midi: number, t: number, velocity = 0.8) {
    const step = this.grouper.noteOn(midi, velocity, t, this.opts);
    if (!step) return null;
    const { result, cursors } = midiStepOp(ctxOf(this.song), this.cursors, step, this.len);
    this.song = apply(this.song, result.edit);
    this.cursors = cursors;
    if (result.edit) this.undoSteps.add(step.undo);
    return step;
  }
  off(midi: number) {
    this.grouper.noteOff(midi);
    return this;
  }
  /** "R60@0+12" per note (hand, pitch, written start, written length), by start and pitch. */
  get notes() {
    const ctx = ctxOf(this.song);
    return ctx.song.arrangements.hard.notes
      .map((n) => ({ n, s: spanOf(ctx, n) }))
      .sort((a, b) => a.s.on - b.s.on || a.n.midi - b.n.midi)
      .map(({ n, s }) => `${n.hand}${n.midi}@${s.on}+${s.off - s.on}`);
  }
}

describe('midiHand', () => {
  it('writes with the writing hand unless Auto hand is on', () => {
    expect(midiHand(30, R)).toBe('R');
    expect(midiHand(90, { ...R, hand: 'L' })).toBe('L');
  });
  it('Auto hand: below the split is the left hand, at or above it the right hand', () => {
    expect(midiHand(59, AUTO)).toBe('L');
    expect(midiHand(60, AUTO)).toBe('R');
    expect(midiHand(64, { ...AUTO, split: 65 })).toBe('L');
    expect(midiHand(65, { ...AUTO, split: 65 })).toBe('R');
  });
});

describe('MidiChordGrouper', () => {
  it('keys within the chord window make one chord (one undo step)', () => {
    const g = new MidiChordGrouper();
    const a = g.noteOn(60, 0.5, 1000, R)!;
    g.noteOff(60);
    const b = g.noteOn(64, 0.5, 1000 + CHORD_WINDOW_MS - 5, R)!;
    expect(a.chord).toBe(false);
    expect(b.chord).toBe(true);
    expect(b.undo).toBe(a.undo);
  });
  it('a key after the window, with the others released, starts a new note', () => {
    const g = new MidiChordGrouper();
    const a = g.noteOn(60, 0.5, 1000, R)!;
    g.noteOff(60);
    const b = g.noteOn(62, 0.5, 1000 + CHORD_WINDOW_MS + 10, R)!;
    expect(b.chord).toBe(false);
    expect(b.undo).not.toBe(a.undo);
  });
  it('a key pressed while another is held joins the chord, however late', () => {
    const g = new MidiChordGrouper();
    const a = g.noteOn(60, 0.5, 1000, R)!;
    const b = g.noteOn(67, 0.5, 1600, R)!;
    expect(b.chord).toBe(true);
    expect(b.undo).toBe(a.undo);
    g.noteOff(60);
    g.noteOff(67);
    expect(g.noteOn(72, 0.5, 2400, R)!.chord).toBe(false);
  });
  it('the same key again in its chord adds nothing', () => {
    const g = new MidiChordGrouper();
    g.noteOn(60, 0.5, 0, R);
    g.noteOff(60);
    expect(g.noteOn(60, 0.5, 10, R)).toBeNull();
  });
  it('keeps the velocity (0..1)', () => {
    const g = new MidiChordGrouper();
    expect(g.noteOn(60, 100 / 127, 0, R)!.vel).toBeCloseTo(100 / 127, 6);
    expect(g.noteOn(62, 3, 500, R)?.vel).toBe(1);
  });
  it('Auto hand: each hand has its own chord; keys of both hands together are one undo step', () => {
    const g = new MidiChordGrouper();
    const l = g.noteOn(48, 0.5, 0, AUTO)!;
    const r = g.noteOn(72, 0.5, 10, AUTO)!;
    const r2 = g.noteOn(76, 0.5, 15, AUTO)!;
    expect([l.hand, l.chord]).toEqual(['L', false]);
    expect([r.hand, r.chord]).toEqual(['R', false]);
    expect([r2.hand, r2.chord]).toEqual(['R', true]);
    expect(new Set([l.undo, r.undo, r2.undo]).size).toBe(1);
  });
  it('Auto hand: a held left-hand key does not turn the right hand’s melody into a chord', () => {
    const g = new MidiChordGrouper();
    g.noteOn(48, 0.5, 0, AUTO);
    const a = g.noteOn(72, 0.5, 300, AUTO)!;
    g.noteOff(72);
    const b = g.noteOn(74, 0.5, 600, AUTO)!;
    expect(a.chord).toBe(false);
    expect(b.chord).toBe(false);
    expect(b.undo).not.toBe(a.undo);
  });
  it('reset forgets held keys and open chords', () => {
    const g = new MidiChordGrouper();
    g.noteOn(60, 0.5, 0, R);
    expect(g.heldCount).toBe(1);
    g.reset();
    expect(g.heldCount).toBe(0);
    expect(g.noteOn(64, 0.5, 5, R)!.chord).toBe(false);
  });
});

describe('midiStepOp: writing from the keyboard', () => {
  it('each key writes its exact pitch at the cursor with the length, and the cursor moves on', () => {
    const p = new Player();
    p.on(61, 0);
    p.off(61);
    p.on(63, 500);
    p.off(63);
    expect(p.notes).toEqual(['R61@0+12', 'R63@12+12']);
    expect(p.cursors).toEqual({ R: 24, L: 0 });
    expect(p.undoSteps.size).toBe(2);
  });
  it('keys pressed together make a chord at one position; the cursor moves once', () => {
    const p = new Player(R, 24);
    p.on(60, 0);
    p.on(64, 12);
    p.on(67, 20);
    p.off(60).off(64).off(67);
    p.on(65, 800);
    expect(p.notes).toEqual(['R60@0+24', 'R64@0+24', 'R67@0+24', 'R65@24+24']);
    expect(p.cursors.R).toBe(48);
    expect(p.undoSteps.size).toBe(2);
  });
  it('writes with the writing hand: low keys go on the right hand when Auto hand is off', () => {
    const p = new Player({ ...R, hand: 'L' });
    p.on(72, 0);
    expect(p.notes).toEqual(['L72@0+12']);
    expect(p.cursors).toEqual({ R: 0, L: 12 });
  });
  it('Auto hand: each hand writes at its own cursor, which moves on by itself', () => {
    const p = new Player(AUTO);
    p.on(48, 0); // C3: left
    p.on(72, 10); // C5: right, together
    p.off(48).off(72);
    p.on(74, 400); // right hand only
    p.off(74);
    p.on(76, 800);
    p.off(76);
    p.on(43, 1200); // the left hand's next note follows its own last one
    expect(p.notes).toEqual(['L48@0+12', 'R72@0+12', 'L43@12+12', 'R74@12+12', 'R76@24+12']);
    expect(p.cursors).toEqual({ R: 36, L: 24 });
    // the first two (played together) are one undo step
    expect(p.undoSteps.size).toBe(4);
  });
  it('stores how hard each key was played', () => {
    const p = new Player();
    p.on(60, 0, 100 / 127);
    p.on(64, 5, 0.25);
    const vels = p.song.arrangements.hard.notes.map((n) => n.vel).sort();
    expect(vels[0]).toBeCloseTo(0.25, 6);
    expect(vels[1]).toBeCloseTo(100 / 127, 6);
  });
  it('writing over notes replaces them, as typing does', () => {
    const p = new Player();
    p.on(60, 0);
    p.off(60);
    p.on(62, 500);
    p.off(62);
    p.cursors.R = 0;
    p.on(67, 1000);
    expect(p.notes).toEqual(['R67@0+12', 'R62@12+12']);
  });
});

describe('midiStatusText', () => {
  it('says what the MIDI keyboard is doing', () => {
    expect(midiStatusText({ state: 'off', devices: [], error: null })).toBeNull();
    expect(midiStatusText({ state: 'asking', devices: [], error: null })).toBe('MIDI: connecting…');
    expect(midiStatusText({ state: 'on', devices: [], error: null })).toBe('MIDI: no keyboard found');
    expect(midiStatusText({ state: 'on', devices: ['Stage Piano'], error: null })).toBe('MIDI: Stage Piano');
    expect(midiStatusText({ state: 'on', devices: ['Stage Piano', 'Pads'], error: null })).toBe('MIDI: Stage Piano +1');
    expect(midiStatusText({ state: 'error', devices: [], error: 'no' })).toBe('MIDI: not allowed');
  });
});
