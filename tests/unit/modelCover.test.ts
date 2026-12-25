import { describe, expect, it } from 'vitest';
import type { KeyInfo, Note, TempoInfo } from '../../src/lib/music/types';
import { MODEL_COVER, cleanSungLine, limitHeldSpan, modelCover, sungOnTop, sungShifts } from '../../src/lib/music/modelCover';
import { COVER_STYLES, MODEL_COVER_AUTO_HINT, coverStyleHint } from '../../src/lib/music/coverStyles';
import { coverEasy, makeCover, tuneStrikes } from '../../src/lib/music/difficulty';

let id = 1;
const n = (midi: number, start: number, dur: number, hand: 'L' | 'R', extra: Partial<Note> = {}): Note => ({ id: id++, midi, start, dur, vel: 0.7, hand, ...extra });
const sung = (midi: number, start: number, dur: number) => n(midi, start, dur, 'R', { role: 'melody', vel: 0.8 });

/** The widest span of a hand's notes sounding at each of its onsets (the scorer's wideR / wideL test, at t+0.03). */
function widest(notes: Note[], hand: 'L' | 'R'): number {
  const mine = notes.filter((x) => x.hand === hand);
  let w = 0;
  for (const o of mine) {
    const t = o.start + 0.03;
    const on = mine.filter((x) => x.start <= t && x.start + x.dur > t).map((x) => x.midi);
    if (on.length) w = Math.max(w, Math.max(...on) - Math.min(...on));
  }
  return w;
}

const tempo: TempoInfo = { bpm: 120, beatsPerBar: 4, beatUnit: 4, beats: Array.from({ length: 33 }, (_, i) => i * 0.5), downbeatIndex: 0, confidence: 0.5 } as TempoInfo;

describe('band model cover: the stretch limit counts held notes', () => {
  it('lets a held inner note go when the tune moves more than an octave above it', () => {
    const low = n(60, 0, 2, 'R');
    const top = n(76, 1, 0.5, 'R');
    const out = limitHeldSpan([low, top], 'R', 12);
    const held = out.find((x) => x.midi === 60)!;
    expect(held.dur).toBeCloseTo(0.99, 5);
    expect(out.find((x) => x.midi === 76)).toMatchObject({ start: 1, dur: 0.5 });
    expect(widest(out, 'R')).toBeLessThanOrEqual(12);
  });

  it('never touches the top tune note: a struck low note moves up an octave under it, or goes', () => {
    const top = n(79, 0, 1, 'R');
    const inner = n(62, 0, 1, 'R');
    const out = limitHeldSpan([top, inner], 'R', 12);
    expect(out.map((x) => x.midi).sort()).toEqual([74, 79]);
    // the moved note would land on a note already there: it goes
    const out2 = limitHeldSpan([n(79, 0, 1, 'R'), n(67, 0, 1, 'R'), n(55, 0, 1, 'R')], 'R', 12);
    expect(out2.map((x) => x.midi).sort()).toEqual([67, 79]);
  });

  it('lets a held note above a new strike go, so the new strike is on top (releaseHeld)', () => {
    expect(MODEL_COVER.releaseHeld).toBe(true);
    const tune = n(84, 0, 2, 'R');
    const low = n(70, 0.5, 0.5, 'R');
    const out = limitHeldSpan([tune, low], 'R', 12);
    expect(out.find((x) => x.id === tune.id)).toMatchObject({ midi: 84 });
    expect(out.find((x) => x.id === tune.id)!.dur).toBeCloseTo(0.49, 5);
    expect(out.find((x) => x.start === 0.5)).toMatchObject({ midi: 70, dur: 0.5 });
    expect(widest(out, 'R')).toBeLessThanOrEqual(12);
  });

  it('with releaseHeld off, keeps a held tune note on top and moves the note under it up', () => {
    MODEL_COVER.releaseHeld = false;
    try {
      const tune = n(84, 0, 2, 'R');
      const low = n(70, 0.5, 0.5, 'R');
      const out = limitHeldSpan([tune, low], 'R', 12);
      // 70 is more than an octave under the held tune note: moved up an octave (82) under it
      expect(out.find((x) => x.id === tune.id)).toMatchObject({ midi: 84, dur: 2 });
      expect(out.some((x) => x.midi === 82)).toBe(true);
      expect(widest(out, 'R')).toBeLessThanOrEqual(12);
    } finally {
      MODEL_COVER.releaseHeld = true;
    }
  });

  it('releaseHeld keeps a held note that is under the new strike and within reach', () => {
    const held = n(72, 0, 2, 'R');
    const top = n(79, 1, 0.5, 'R');
    const out = limitHeldSpan([held, top], 'R', 12);
    expect(out.find((x) => x.id === held.id)).toMatchObject({ midi: 72, dur: 2 });
  });

  it('keeps the bass root in the left hand and drops struck notes too far above it', () => {
    const bass = n(36, 0, 2, 'L');
    const fifth = n(43, 0, 2, 'L');
    const high = n(55, 0, 1, 'L');
    const later = n(57, 1, 0.5, 'L');
    const out = limitHeldSpan([bass, fifth, high, later], 'L', 14);
    expect(out.find((x) => x.id === bass.id)).toMatchObject({ midi: 36, dur: 2 });
    expect(out.some((x) => x.midi === 55)).toBe(false);
    expect(out.some((x) => x.midi === 57)).toBe(false);
    expect(widest(out, 'L')).toBeLessThanOrEqual(14);
  });

  it('leaves the other hand and sung notes alone', () => {
    const s = sung(81, 0, 2);
    const lowR = n(60, 0.5, 1, 'R');
    const lh = n(40, 0, 3, 'L');
    const out = limitHeldSpan([s, lowR, lh], 'R', 12);
    expect(out.find((x) => x.id === s.id)).toMatchObject({ midi: 81, dur: 2 });
    expect(out.find((x) => x.id === lh.id)).toEqual(lh);
    expect(out.find((x) => x.start === 0.5)!.midi).toBe(72);
  });
});

describe('band model cover: the sung tune on top', () => {
  it('returns the model notes unchanged without a sung line', () => {
    const notes = [n(72, 0, 1, 'R'), n(48, 0, 1, 'L')];
    expect(sungOnTop(notes)).toEqual(notes);
  });

  it('puts the sung line on top, drops clashing right-hand notes, moves the ones above it under it, and plays them softer', () => {
    const s = sung(72, 0, 1);
    const clash = n(71, 0, 0.5, 'R');
    const above = n(79, 0, 0.5, 'R', { vel: 0.95 });
    const lh = n(48, 0, 1, 'L');
    const out = sungOnTop([s, clash, above, lh]);
    expect(out.some((x) => x.id === clash.id)).toBe(false);
    const moved = out.find((x) => x.id === above.id)!;
    expect(moved.midi).toBe(67);
    expect(moved.vel).toBeCloseTo(s.vel - MODEL_COVER.underGap, 5);
    expect(out.find((x) => x.role === 'melody')).toMatchObject({ midi: 72, hand: 'R' });
    // the sung note is the top of the right hand
    expect(Math.max(...out.filter((x) => x.hand === 'R').map((x) => x.midi))).toBe(72);
  });

  it('keeps the model fills under a sung note still held, and lets model notes held into a sung note go there', () => {
    const s1 = sung(72, 0, 1);
    const fill = n(64, 0.5, 0.3, 'R');
    const s2 = sung(74, 2, 1);
    const held = n(77, 1.5, 1.5, 'R');
    const out = sungOnTop([s1, fill, s2, held, n(48, 0, 3, 'L')]);
    expect(out.find((x) => x.id === fill.id)).toMatchObject({ midi: 64, start: 0.5 });
    expect(out.find((x) => x.id === held.id)!.dur).toBeCloseTo(0.49, 5);
  });

  it('keeps the model right hand where nobody sings', () => {
    const s = sung(72, 0, 1);
    const free = n(76, 4, 1, 'R');
    const out = sungOnTop([s, free, n(48, 0, 1, 'L')]);
    expect(out.find((x) => x.id === free.id)).toMatchObject({ midi: 76, start: 4, dur: 1, vel: 0.7 });
  });

  it('moves a low sung line up an octave into the right hand', () => {
    const line = [sung(50, 0, 0.5), sung(52, 0.5, 0.5), sung(53, 1, 0.5)];
    const out = sungOnTop([...line, n(40, 0, 2, 'L')]);
    expect(out.filter((x) => x.role === 'melody').map((x) => x.midi)).toEqual([62, 64, 65]);
    expect(MODEL_COVER.sungLow).toBe(60);
  });
});

describe('band model cover: the whole cover', () => {
  it('Hard stays within an octave in the right hand and a ninth in the left, with the tune on top', () => {
    const base: Note[] = [];
    for (let b = 0; b < 16; b++) {
      const t = b * 0.5;
      base.push(n(60 + (b % 5), t, 1.6, 'R'), n(67 + (b % 3), t, 0.4, 'R'), n(79 + (b % 4), t, 0.45, 'R'));
      base.push(n(36, t, 2, 'L'), n(43, t, 0.4, 'L'), n(55, t, 0.4, 'L'));
    }
    for (let b = 0; b < 8; b++) base.push(sung(74 + (b % 3), b, 0.9));
    const hard = modelCover(base, tempo, 9);
    expect(widest(hard, 'R')).toBeLessThanOrEqual(12);
    expect(widest(hard, 'L')).toBeLessThanOrEqual(14);
    expect(hard.filter((x) => x.role === 'melody')).toHaveLength(8);
    // every right-hand note sounding with a sung note is under it
    for (const s of hard.filter((x) => x.role === 'melody')) {
      const t = s.start + 0.03;
      for (const x of hard) if (x.hand === 'R' && x !== s && x.start <= t && x.start + x.dur > t) expect(x.midi).toBeLessThan(s.midi);
    }
    // styles keep the model's right hand and stay in reach
    for (const style of ['ballad', 'pop', 'energetic', 'waltz'] as const) {
      const c = modelCover(base, tempo, 9, style);
      expect(c.filter((x) => x.role === 'melody')).toHaveLength(8);
      expect(widest(c, 'R')).toBeLessThanOrEqual(12);
      expect(widest(c, 'L')).toBeLessThanOrEqual(14);
    }
  });

  it('makeCover uses the band model cover only for songs it made', () => {
    const base = [n(72, 0, 1, 'R'), n(60, 0, 2, 'R'), n(48, 0, 2, 'L'), n(76, 1, 1, 'R')];
    const mc = makeCover(base, tempo, 4, { cover: true, modelCover: true });
    expect(mc).toEqual(modelCover(base, tempo, 4));
    expect(makeCover([], tempo, 4, { cover: true, modelCover: true })).toEqual([]);
  });

  it('Easy and Medium hold the singer’s note over the model’s fills under it', () => {
    const s1 = sung(76, 0, 2);
    const fill = n(67, 0.5, 0.3, 'R');
    const withIt = n(72, 2, 0.5, 'R');
    const s2 = sung(77, 2, 0.5);
    const rh = [s1, fill, withIt, s2];
    expect(tuneStrikes(rh).length).toBe(3);
    const kept = tuneStrikes(rh, true);
    expect(kept.map((g) => g.map((x) => x.midi).sort())).toEqual([[76], [72, 77]]);
    const easy = coverEasy([...rh, n(48, 0, 2.5, 'L')], tempo, 3, true);
    expect(easy.filter((x) => x.hand === 'R').map((x) => x.midi)).toEqual([76, 77]);
  });

  it('style hints say what the band model keeps', () => {
    expect(coverStyleHint('auto', true)).toBe(MODEL_COVER_AUTO_HINT);
    expect(coverStyleHint(undefined)).toBe(COVER_STYLES[0].hint);
    expect(coverStyleHint('pop', true)).toContain('right hand stays on top');
    for (const c of COVER_STYLES) expect(coverStyleHint(c.id, true)).not.toMatch(/C1|onnx|model id/i);
  });
});

describe('band model cover: the sung line after the intro', () => {
  const dMajor: KeyInfo = { tonic: 2, mode: 'major', name: 'D major', confidence: 1 };

  it('puts a phrase in the octave where the model plays it, else near the middle of the right hand', () => {
    const line = [sung(62, 0, 0.5), sung(66, 0.5, 0.5), sung(64, 1, 0.5), sung(62, 1.5, 0.5)];
    const model = [n(74, 0, 0.4, 'R'), n(78, 0.5, 0.4, 'R'), n(76, 1, 0.4, 'R')];
    expect(new Set(sungShifts(line, model, [n(38, 0, 2, 'L')]).values())).toEqual(new Set([12]));
    // a phrase already around G4 with nothing to follow stays where it is sung
    const mid = [sung(67, 5, 0.5), sung(71, 5.5, 0.5), sung(69, 6, 0.5)];
    expect(new Set(sungShifts(mid, [], [n(43, 5, 2, 'L')]).values())).toEqual(new Set([0]));
    // ...but follows the model an octave up where it plays the tune there
    const up = [n(79, 5, 0.4, 'R'), n(83, 5.5, 0.4, 'R')];
    expect(new Set(sungShifts(mid, up, [n(43, 5, 2, 'L')]).values())).toEqual(new Set([12]));
  });

  it('moves an out-of-key note to the key note the model plays, joins slides, and snaps onsets to the 16th grid', () => {
    const slip = sung(65, 1.02, 0.4); // F in D major; the model plays F# there
    const scoop = sung(68, 2.0, 0.08); // a slide into A
    const target = sung(69, 2.1, 0.4);
    const late = sung(71, 3.04, 0.3); // 0.04 s after the beat (a 16th is 0.125 s): snaps onto it
    const others = [n(78, 1.0, 0.5, 'R'), n(50, 1.0, 1, 'L')];
    const out = cleanSungLine([slip, scoop, target, late], others, tempo, dMajor);
    expect(out.find((x) => x.id === slip.id)!.midi).toBe(66);
    expect(out.some((x) => x.id === scoop.id)).toBe(false);
    expect(out.find((x) => x.id === target.id)).toMatchObject({ midi: 69, start: 2 });
    expect(out.find((x) => x.id === late.id)!.start).toBeCloseTo(3, 5);
    // a chromatic note nobody plays a neighbour of stays
    const chrom = sung(63, 5, 0.4);
    expect(cleanSungLine([chrom], [], tempo, dMajor)[0].midi).toBe(63);
  });

  it('drops the model\'s clicks (notes under MODEL_COVER.minNote) but never a sung note', () => {
    const click = n(81, 0.5, 0.01, 'R');
    const keep = n(76, 0.5, 0.3, 'R');
    const hard = modelCover([click, keep, n(45, 0.5, 1, 'L')], tempo, 2);
    expect(hard.some((x) => x.id === click.id)).toBe(false);
    expect(hard.some((x) => x.id === keep.id)).toBe(true);
    expect(MODEL_COVER.minNote).toBeGreaterThan(0.03);
  });
});
