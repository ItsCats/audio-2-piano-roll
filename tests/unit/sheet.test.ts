/** Sheet music: grid, quantization, voices, rhythm spelling, beams, pitch spelling, clefs, MusicXML. */
import { describe, expect, it } from 'vitest';
import type { Note, TempoInfo } from '../../src/lib/music/types';
import { buildGrid, gridFit, sheetTempo } from '../../src/lib/sheet/grid';
import { quantize, type RawNote } from '../../src/lib/sheet/quantize';
import { assignVoices, trimLegato, type VoiceContext } from '../../src/lib/sheet/voices';
import { beams, decompose, type RhythmContext } from '../../src/lib/sheet/rhythm';
import { AccidentalTracker, keyAlter, keyFifths, spell, spellChord } from '../../src/lib/sheet/spelling';
import { chooseClefs } from '../../src/lib/sheet/clefs';
import { buildScore } from '../../src/lib/sheet/score';
import { toMusicXml, xmlEscape } from '../../src/lib/sheet/musicxml';
import { systemBreaks } from '../../src/lib/sheet/layout';
import { autoKeySections, spellingKeys } from '../../src/lib/sheet/keyPlan';
import { DIV, LEVEL_RULES, type QNote } from '../../src/lib/sheet/types';
import { regularBeats } from '../../src/lib/music/beats';

const tempo = (bpm: number, over: Partial<TempoInfo> = {}): TempoInfo => ({
  bpm,
  beats: regularBeats(bpm, 0, 60),
  beatsPerBar: 4,
  downbeatIndex: 0,
  confidence: 1,
  source: 'midi',
  ...over,
});
let nid = 1;
const note = (midi: number, start: number, dur: number, hand: Note['hand'] = 'R'): Note => ({ id: nid++, midi, start, dur, vel: 0.7, hand });

/** Seeded random numbers (mulberry32). */
function rng(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Per measure: summed durations of every voice (chord tones counted once), and backup durations. */
function voiceSums(xml: string): { number: string; sums: Map<string, number>; backups: number[] }[] {
  return [...xml.matchAll(/<measure number="([^"]+)"[^>]*>([\s\S]*?)<\/measure>/g)].map(([, number, body]) => {
    const sums = new Map<string, number>();
    const backups: number[] = [];
    for (const [tok] of body.matchAll(/<note>[\s\S]*?<\/note>|<forward>[\s\S]*?<\/forward>|<backup>[\s\S]*?<\/backup>/g)) {
      const dur = Number(/<duration>(\d+)<\/duration>/.exec(tok)![1]);
      if (tok.startsWith('<backup>')) {
        backups.push(dur);
        continue;
      }
      if (tok.includes('<chord/>')) continue;
      const v = /<voice>(\d+)<\/voice>/.exec(tok)![1];
      sums.set(v, (sums.get(v) ?? 0) + dur);
    }
    return { number, sums, backups };
  });
}

describe('sheet grid', () => {
  it('makes a pickup measure when the music starts before the first downbeat', () => {
    const t = buildGrid(tempo(120, { downbeatIndex: 1 }), 10, [{ start: 0 }]);
    expect(t.pickup).toBe(12);
    expect(t.measureStart(1)).toBe(12);
    expect(t.posToTime(t.measureStart(1))).toBeCloseTo(0.5, 6);
    expect(t.measureOf(11)).toBe(0);
    expect(t.measureOf(12)).toBe(1);
  });
  it('follows a MIDI tempo change', () => {
    const beats = [...Array.from({ length: 9 }, (_, i) => i * 0.5), ...Array.from({ length: 16 }, (_, i) => 4 + (i + 1) * 0.25)];
    const t = buildGrid(tempo(120, { beats }), 10, [{ start: 0 }]);
    expect(t.posToTime(t.measureStart(1))).toBeCloseTo(2, 6);
    expect(t.posToTime(t.measureStart(2))).toBeCloseTo(4, 6);
    expect(t.posToTime(t.measureStart(3))).toBeCloseTo(5, 6);
    expect(t.toPos(4.5)).toBeCloseTo(8 * DIV + 2 * DIV, 6);
  });
  it('falls back to a regular grid without beats', () => {
    for (const beats of [[], [0.3]]) {
      const t = buildGrid(tempo(120, { beats, source: 'estimated' }), 10, [{ start: 0 }]);
      expect(t.posToTime(t.measureStart(1)) - t.posToTime(t.measureStart(0))).toBeCloseTo(2, 6);
    }
  });
  it('drops leading empty bars', () => {
    const t = buildGrid(tempo(120), 20, [{ start: 4.0 }]);
    expect(t.posToTime(0)).toBeCloseTo(4, 6);
  });
  it('handles 3/4 and 6/8', () => {
    expect(buildGrid(tempo(120, { beatsPerBar: 3 }), 10, [{ start: 0 }]).measureLen).toBe(36);
    const t68 = buildGrid(tempo(180, { beatsPerBar: 6, beatUnit: 8 }), 10, [{ start: 0 }]);
    expect(t68.measureLen).toBe(36);
    expect(t68.compound).toBe(true);
    expect(t68.beatLen).toBe(18);
    // an old MIDI song without beatUnit: 6 beats per bar means 6/8
    expect(buildGrid(tempo(180, { beatsPerBar: 6 }), 10, [{ start: 0 }]).beatUnit).toBe(8);
  });
  it('halves an estimated tempo of 200 BPM', () => {
    const t = buildGrid(tempo(200, { source: 'estimated', confidence: 0.5 }), 30, [{ start: 0 }]);
    expect(t.bpm).toBeCloseTo(100, 0);
    expect(t.posToTime(t.measureStart(1))).toBeCloseTo(2.4, 2);
  });
});

const raw = (midi: number, onQ: number, offQ: number, staff: 1 | 2 = 1): RawNote => ({ midi, on: onQ * DIV, off: offQ * DIV, staff });

describe('sheet tempo for MIDI files', () => {
  // a 4/4 piece at 84 BPM played freely, saved with a default 120 BPM header (like MAESTRO)
  const r = rng(21);
  const played: Note[] = [];
  let t = 0.3;
  for (let i = 0; i < 160; i++) {
    const beat = (60 / 84) * (1 + 0.08 * Math.sin(i / 9));
    played.push(note(60 + (i % 7), t, beat * 0.45));
    if (i % 2 === 0) played.push(note(i % 8 === 0 ? 40 : 47, t, beat * 0.9, 'L'));
    t += beat / 2 + (r() - 0.5) * 0.02;
  }
  it('tracks the beats of a performance whose MIDI tempo is a constant default', () => {
    const header = tempo(120);
    expect(gridFit(header, played.map((n) => n.start))).toBeLessThan(0.6);
    const st = sheetTempo(header, played, t + 1);
    expect(st.source).toBe('estimated');
    expect(Math.abs(st.bpm - 84) / 84).toBeLessThan(0.12);
  });
  it('keeps the tempo map of a written-out MIDI file', () => {
    const written = Array.from({ length: 64 }, (_, i) => note(60 + (i % 5), i * 0.25, 0.2));
    const header = tempo(120);
    expect(gridFit(header, written.map((n) => n.start))).toBe(1);
    expect(sheetTempo(header, written, 20)).toBe(header);
    // tempo changes in the file: kept even when the notes don't follow it
    const changing = tempo(120, { beats: [...regularBeats(120, 0, 5), ...regularBeats(90, 5.5, 30)] });
    expect(sheetTempo(changing, played, t + 1)).toBe(changing);
    // audio transcriptions are never touched here
    const est = tempo(84, { source: 'estimated' });
    expect(sheetTempo(est, played, t + 1)).toBe(est);
  });
});

describe('sheet quantization', () => {
  it('puts Easy on 8ths', () => {
    const q = quantize([raw(60, 0.25, 0.5), raw(62, 0.75, 1.1), raw(64, 1.4, 2)], LEVEL_RULES.easy);
    for (const n of q.notes) {
      expect(n.on % 6).toBe(0);
      expect(n.off % 6).toBe(0);
      expect(n.off - n.on).toBeGreaterThanOrEqual(6);
    }
  });
  it('keeps ±30 ms jitter at 120 BPM on the grid', () => {
    const r = rng(7);
    const notes: RawNote[] = [];
    for (let i = 0; i < 64; i++) {
      const j = (r() * 2 - 1) * 0.06; // 30 ms = 0.06 quarters at 120 BPM
      notes.push(raw(60 + (i % 5), i * 0.5 + j, i * 0.5 + 0.45 + j));
    }
    const q = quantize(notes, LEVEL_RULES.medium);
    expect(q.notes.map((n) => n.on)).toEqual(notes.map((_, i) => i * 6));
    expect(q.tripletQuarters.size).toBe(0);
  });
  it('finds clean triplets on Medium and Hard; Easy plays them as straight 8ths', () => {
    const notes = Array.from({ length: 12 }, (_, i) => raw(60 + (i % 3), i / 3, i / 3 + 0.3));
    for (const level of ['medium', 'hard'] as const) {
      const q = quantize(notes, LEVEL_RULES[level]);
      expect([...q.tripletQuarters].sort()).toEqual([0, 1, 2, 3]);
      expect(q.notes.map((n) => n.on)).toEqual(notes.map((_, i) => i * 4));
    }
    const easy = quantize(notes, LEVEL_RULES.easy);
    expect(easy.tripletQuarters.size).toBe(0);
    // never a 16th-8th-16th rewrite of a triplet
    for (const n of easy.notes) expect(n.on % 6).toBe(0);
  });
  it('does not call jittered 16ths triplets', () => {
    const r = rng(3);
    const notes = Array.from({ length: 64 }, (_, i) => {
      const j = (r() * 2 - 1) * 0.06;
      return raw(60 + (i % 4), i / 4 + j, i / 4 + 0.2 + j);
    });
    expect(quantize(notes, LEVEL_RULES.hard).tripletQuarters.size).toBe(0);
    expect(quantize(notes, LEVEL_RULES.medium).tripletQuarters.size).toBe(0);
  });
  it('removes duplicates and cuts same-pitch overlaps', () => {
    const q = quantize([raw(60, 0, 1), raw(60, 0.02, 0.5), raw(60, 0.5, 1.5), raw(48, 0, 1, 2)], LEVEL_RULES.medium);
    expect(q.notes.filter((n) => n.midi === 60).map((n) => [n.on, n.off])).toEqual([
      [0, 6],
      [6, 18],
    ]);
  });
  it('keeps a quickly re-struck note (Hard) instead of dropping it', () => {
    // pairs 0.16 quarter apart that would both snap to the same 16th
    const notes = [1, 2, 3, 4].flatMap((b) => [raw(64, b - 0.1, b + 0.02), raw(64, b + 0.06, b + 0.2)]);
    const q = quantize(notes, LEVEL_RULES.hard);
    expect(q.notes.map((n) => [n.on, n.off])).toEqual([1, 2, 3, 4].flatMap((b) => [[b * 12, b * 12 + 3], [b * 12 + 3, b * 12 + 6]]));
  });
  it('writes every Hard arrangement note (none lost between the arrangement and the page)', () => {
    const r = rng(9);
    const notes: Note[] = [];
    for (let i = 0; i < 200; i++) {
      const t = i * 0.13 + r() * 0.03;
      notes.push(note(60 + Math.floor(r() * 12), t, 0.1 + r() * 0.5, r() < 0.5 ? 'R' : 'L'));
      if (r() < 0.15) notes.push(note(notes[notes.length - 1].midi, t + 0.075, 0.1)); // re-strike 75 ms later
    }
    const score = buildScore({ notes, tempo: tempo(100), duration: 30, level: 'hard' });
    let written = 0;
    for (const sv of score.staves) for (const v of sv.voices) for (const c of v) written += c.midis.length;
    expect(written).toBeGreaterThanOrEqual(Math.floor(notes.length * 0.99));
  });
});

const vctx = (tripletQuarters = new Set<number>()): VoiceContext => ({ beatLen: 12, isBeat: (p) => p % 12 === 0, tripletQuarters });
const qn = (midi: number, on: number, off: number, staff: 1 | 2 = 1): QNote => ({ midi, on, off, staff });

describe('sheet voices', () => {
  it('writes a held bass under moving notes as two voices', () => {
    const notes = [qn(36, 0, 48, 2), ...[0, 6, 12, 18, 24, 30, 36, 42].map((p, i) => qn(48 + (i % 3) * 4, p, p + 6, 2))];
    for (const level of ['medium', 'hard'] as const) {
      const [v1, v2] = assignVoices(notes, 2, LEVEL_RULES[level], vctx());
      expect(v2).toEqual([expect.objectContaining({ on: 0, off: 48, midis: [36] })]);
      expect(v1).toHaveLength(8);
    }
    const [, easyV2] = assignVoices(notes, 2, LEVEL_RULES.easy, vctx());
    expect(easyV2).toHaveLength(0);
  });
  it('keeps a held chord under a higher note on Medium (right hand)', () => {
    // F4 + A♭4 held a bar, D5 a 16th later, then moving 8ths above
    const notes = [qn(65, 0, 48), qn(68, 0, 48), qn(74, 3, 12), ...[12, 18, 24, 30, 36, 42].map((p) => qn(72 + (p % 5), p, p + 6))];
    const [v1, v2] = assignVoices(notes, 1, LEVEL_RULES.medium, vctx());
    expect(v2).toEqual([expect.objectContaining({ on: 0, off: 48, midis: [65, 68] })]);
    expect(v1[0]).toEqual(expect.objectContaining({ on: 3, midis: [74] }));
  });
  it('a rolled chord keeps its bass held rather than writing it short', () => {
    // bass D3 held, F3 / (A♭3 + B3) rolled in after it, all held for a bar
    const notes = [qn(50, 0, 48, 2), qn(53, 3, 48, 2), qn(56, 6, 48, 2), qn(59, 6, 42, 2)];
    const [v1, v2] = assignVoices(notes, 2, LEVEL_RULES.hard, vctx());
    const bass = [...v1, ...v2].find((c) => c.midis.includes(50))!;
    expect(bass.off).toBe(48);
  });
  it('filling gaps never lets the voices cross', () => {
    const r = rng(5);
    for (let trial = 0; trial < 40; trial++) {
      const notes: QNote[] = [];
      for (let i = 0; i < 40; i++) {
        const on = Math.floor(r() * 64) * 3;
        notes.push(qn(40 + Math.floor(r() * 30), on, on + 3 * (1 + Math.floor(r() * 10)), 2));
      }
      const uniq = [...new Map(notes.map((n) => [`${n.midi}:${n.on}`, n])).values()];
      for (const level of ['medium', 'hard'] as const) {
        const [v1, v2] = assignVoices(uniq, 2, LEVEL_RULES[level], vctx());
        // a voice-1 chord that starts while a voice-2 chord sounds is never below it (and vice versa)
        for (const a of v1)
          for (const b of v2) {
            if (b.on < a.on && a.on < b.off) expect(a.midis[0], `trial ${trial}`).toBeGreaterThan(b.midis[b.midis.length - 1]);
            if (a.on < b.on && b.on < a.off) expect(b.midis[b.midis.length - 1], `trial ${trial}`).toBeLessThan(a.midis[0]);
          }
      }
    }
  });
  it('trims legato overlaps into one voice', () => {
    const notes = [qn(60, 0, 14), qn(62, 12, 26), qn(64, 24, 38), qn(65, 36, 48)];
    expect(trimLegato(notes, 12).map((n) => n.off)).toEqual([12, 24, 36, 48]);
    const [v1, v2] = assignVoices(notes, 1, LEVEL_RULES.hard, vctx());
    expect(v2).toHaveLength(0);
    expect(v1.map((c) => [c.on, c.off])).toEqual([
      [0, 12],
      [12, 24],
      [24, 36],
      [36, 48],
    ]);
  });
  it('right hand: a tune held over a moving lower part keeps its length in voice 1', () => {
    // tune: dotted quarter, 8th, half; under it 8th-note dyads that start between the tune's notes
    const tune = [qn(76, 0, 18), qn(74, 18, 24), qn(72, 24, 48)];
    const lower: QNote[] = [];
    for (let on = 6; on < 48; on += 12) lower.push(qn(64, on, on + 6), qn(60, on, on + 6));
    const [v1, v2] = assignVoices([...tune, ...lower], 1, LEVEL_RULES.hard, vctx());
    // (where both parts strike together for the same length they are one chord)
    expect(v1.map((c) => [c.on, c.off, c.midis])).toEqual([
      [0, 18, [76]],
      [18, 24, [60, 64, 74]],
      [24, 48, [72]],
    ]);
    expect(v2.map((c) => [c.on, c.off])).toEqual([
      [6, 12],
      [30, 36],
      [42, 48],
    ]);
    // the left hand (and the levels without a free second voice) cut held notes as before
    const [l1] = assignVoices([...tune, ...lower].map((n) => ({ ...n, staff: 2 as const })), 2, LEVEL_RULES.hard, vctx());
    expect(l1[0].off).toBe(6);
  });
  it('right hand: a held chord under single tune notes keeps its length in voice 2', () => {
    const chord = [qn(64, 0, 18), qn(67, 0, 18), qn(69, 0, 18), qn(64, 18, 36), qn(67, 18, 36), qn(71, 18, 36)];
    const tune = [qn(74, 6, 12), qn(74, 12, 18), qn(74, 18, 30), qn(72, 30, 36)];
    const [v1, v2] = assignVoices([...chord, ...tune], 1, LEVEL_RULES.hard, vctx());
    expect(v2.map((c) => [c.on, c.off, c.midis])).toEqual([
      [0, 18, [64, 67, 69]],
      [18, 36, [64, 67, 71]],
    ]);
    expect(v1.map((c) => [c.on, c.off, c.midis])).toEqual([
      [6, 12, [74]],
      [12, 18, [74]],
      [18, 30, [74]],
      [30, 36, [72]],
    ]);
  });
  it('right hand: block chords and a legato line stay in one voice', () => {
    const blocks = [0, 12, 24, 36].flatMap((on) => [qn(60, on, Math.min(48, on + 14)), qn(64, on, Math.min(48, on + 14)), qn(67, on, Math.min(48, on + 14))]);
    const [b1, b2] = assignVoices(blocks, 1, LEVEL_RULES.hard, vctx());
    expect(b2).toHaveLength(0);
    expect(b1.map((c) => [c.on, c.off])).toEqual([
      [0, 12],
      [12, 24],
      [24, 36],
      [36, 48],
    ]);
    // a line overlapping into its next note (played legato), also where a single lower note comes in
    const line = [qn(72, 0, 14), qn(74, 12, 26), qn(76, 24, 32), qn(67, 30, 36)];
    const [l1, l2] = assignVoices(line, 1, LEVEL_RULES.hard, vctx());
    expect(l1.map((c) => [c.on, c.off])).toEqual([
      [0, 12],
      [12, 24],
      [24, 30],
      [30, 36],
    ]);
    expect(l2).toHaveLength(0);
  });
  it('never uses more than two voices and keeps every onset exactly once', () => {
    const r = rng(11);
    for (let trial = 0; trial < 20; trial++) {
      const notes: QNote[] = [];
      for (let i = 0; i < 60; i++) {
        const on = Math.floor(r() * 64) * 3;
        notes.push(qn(40 + Math.floor(r() * 40), on, on + 3 * (1 + Math.floor(r() * 12))));
      }
      const uniq = [...new Map(notes.map((n) => [`${n.midi}:${n.on}`, n])).values()];
      for (const level of ['easy', 'medium', 'hard'] as const) {
        const voices = assignVoices(uniq, 1, LEVEL_RULES[level], vctx());
        expect(voices).toHaveLength(2);
        const got: string[] = [];
        for (const v of voices) {
          for (let i = 0; i < v.length; i++) {
            expect(v[i].off).toBeGreaterThan(v[i].on);
            if (i) expect(v[i].on).toBeGreaterThanOrEqual(v[i - 1].off);
            for (const m of v[i].midis) got.push(`${m}:${v[i].on}`);
          }
        }
        expect(got.sort()).toEqual(uniq.map((n) => `${n.midi}:${n.on}`).sort());
      }
    }
  });
});

const rctx = (over: Partial<RhythmContext> = {}): RhythmContext => ({ measureStart: 0, measureLen: 48, beatLen: 12, compound: false, isTriplet: () => false, ...over });
const shape = (ps: ReturnType<typeof decompose>) => ps.map((p) => `${p.type}${p.dots ? '.' : ''}${p.triplet ? '3' : ''}`);

describe('sheet rhythm', () => {
  it.each([
    ['5 sixteenths from a beat', 0, 15, false, ['quarter', '16th']],
    ['an off-beat quarter (8th-quarter-8th)', 6, 18, false, ['quarter']],
    ['an off-beat quarter on beat 4 and', 30, 42, false, ['quarter']],
    // off-beat notes written plainly, as arrangers do (rhythm.ts header): also across the middle of 4/4
    ['an off-beat quarter across the middle of 4/4', 18, 30, false, ['quarter']],
    ['an off-beat quarter rest shows the beat', 6, 18, true, ['eighth', 'eighth']],
    ['an off-beat dotted quarter', 6, 24, false, ['quarter.']],
    ['an off-beat half', 6, 30, false, ['half']],
    ['a longer off-beat note than a half shows the beat', 6, 36, false, ['eighth', 'half']],
    ['an off-beat dotted 8th inside its half bar', 30, 39, false, ['eighth.']],
    ['an off-beat dotted 8th across the middle shows it', 18, 27, false, ['eighth', '16th']],
    ['an off-16th 8th inside its half bar', 9, 15, false, ['eighth']],
    ['an off-16th 8th across the middle shows it', 21, 27, false, ['16th', '16th']],
    ['an off-beat note that is no single value shows the beat', 6, 42, false, ['eighth', 'half', 'eighth']],
    ['16th off-beats still split at the beat', 9, 21, false, ['16th', 'eighth.']],
    ['a dotted quarter on the beat', 0, 18, false, ['quarter.']],
    ['a whole bar', 0, 48, false, ['whole']],
    ['three beats from beat 2', 12, 48, false, ['half.']],
    ['a half rest on beat 2', 12, 36, true, ['quarter', 'quarter']],
    ['a dotted 8th from the beat', 0, 9, false, ['eighth.']],
    ['no dotted rests in 4/4', 0, 18, true, ['quarter', 'eighth']],
  ])('%s', (_, a, b, rest, want) => {
    expect(shape(decompose(a, b, rctx(), rest))).toEqual(want);
  });
  it('writes triplets inside triplet quarters', () => {
    const ctx = rctx({ isTriplet: (q) => q === 1 });
    expect(shape(decompose(12, 20, ctx))).toEqual(['quarter3']);
    expect(shape(decompose(16, 24, ctx))).toEqual(['quarter3']);
    expect(shape(decompose(6, 16, ctx))).toEqual(['eighth', 'eighth3']);
    expect(shape(decompose(12, 24, ctx))).toEqual(['quarter']);
  });
  it('groups compound meters in dotted quarters', () => {
    const ctx = rctx({ measureLen: 36, beatLen: 18, compound: true });
    expect(shape(decompose(0, 36, ctx))).toEqual(['half.']);
    expect(shape(decompose(6, 30, ctx))).toEqual(['quarter', 'quarter']);
    expect(shape(decompose(3, 18, ctx))).toEqual(['eighth.', 'eighth']);
    expect(shape(decompose(6, 18, ctx))).toEqual(['quarter']);
  });
  it('writes off-beat quarters anywhere in 3/4', () => {
    const ctx = rctx({ measureLen: 36 });
    expect(shape(decompose(6, 18, ctx))).toEqual(['quarter']);
    expect(shape(decompose(18, 30, ctx))).toEqual(['quarter']);
  });
  it('never writes two dots, every voice fills its measure (seeded random songs)', () => {
    const r = rng(5);
    let halves = 0;
    for (let trial = 0; trial < 36; trial++) {
      // the later songs are fast: 32nds, triplet 16ths and trills
      const level = trial < 12 ? (['easy', 'medium', 'hard'] as const)[trial % 3] : 'hard';
      const quick = trial < 12 ? 0.4 : [0.12, 0.2, 0.07][trial % 3];
      const bpb = [4, 3, 2, 6][trial % 4];
      const notes: Note[] = [];
      let t = 0.1;
      for (let i = 0; i < 150; i++) {
        t += trial < 12 ? r() * quick : quick * (0.8 + 0.4 * r());
        notes.push(note(trial < 12 ? 30 + Math.floor(r() * 60) : 60 + Math.floor(r() * 3) * 2, t, trial < 12 ? 0.05 + r() * 1.5 : quick, r() < (trial < 12 ? 0.5 : 0.1) ? 'L' : 'R'));
        if (r() < 0.2) notes.push(note(30 + Math.floor(r() * 60), t + (r() - 0.5) * 0.02, 0.05 + r(), r() < 0.5 ? 'L' : 'R'));
      }
      const score = buildScore({ notes, tempo: tempo(trial < 12 ? 100 + trial * 7 : 30 + trial, { beatsPerBar: bpb, beatUnit: bpb === 6 ? 8 : 4, downbeatIndex: trial % 2 }), duration: t + 2, level, trills: trial % 2 === 0 });
      const xml = toMusicXml(score, { title: 'x' });
      // (a score with 32nds counts in halves of a division)
      const per = Number(/<divisions>(\d+)<\/divisions>/.exec(xml)![1]) / DIV;
      if (per === 2) halves++;
      expect(xml).not.toMatch(/<dot\/><dot\/>/);
      voiceSums(xml).forEach(({ sums, backups }, m) => {
        const len = per * (m === 0 && score.time.pickup ? score.time.pickup : score.time.measureLen);
        for (const s of sums.values()) expect(s).toBe(len);
        for (const b of backups) expect(b).toBe(len);
      });
    }
    expect(halves).toBeGreaterThan(5);
  });
});

describe('sheet beams', () => {
  const items = (spec: [number, number, string][]) => spec.map(([pos, dur, type]) => ({ pos, dur, type: type as never, triplet: false, rest: false }));
  it('beams each beat group', () => {
    const b = beams(items([[0, 3, '16th'], [3, 3, '16th'], [6, 3, '16th'], [9, 3, '16th'], [12, 6, 'eighth'], [18, 6, 'eighth']]), rctx());
    expect(b.map((x) => x.find((y) => y[0] === 1)?.[1])).toEqual(['begin', 'continue', 'continue', 'end', 'begin', 'end']);
    expect(b.slice(0, 4).map((x) => x.find((y) => y[0] === 2)?.[1])).toEqual(['begin', 'continue', 'continue', 'end']);
  });
  it('hooks a single 16th', () => {
    const b = beams(items([[0, 9, 'eighth'], [9, 3, '16th']]), rctx());
    expect(b).toEqual([[[1, 'begin']], [[1, 'end'], [2, 'backward hook']]]);
  });
  it('does not beam across a rest or a quarter', () => {
    const its = items([[0, 6, 'eighth'], [6, 6, 'eighth'], [12, 12, 'quarter'], [24, 6, 'eighth']]);
    its[1].rest = true;
    expect(beams(its, rctx()).every((x) => x.length === 0)).toBe(true);
  });
});

describe('sheet spelling', () => {
  const name = (midi: number, fifths: number, minor?: number) => {
    const s = spell(midi, fifths, minor);
    return s.step + (s.alter > 0 ? '♯'.repeat(s.alter) : '♭'.repeat(-s.alter)) + s.octave;
  };
  it('reads key signatures', () => {
    expect(keyFifths({ tonic: 0, mode: 'major' })).toBe(0);
    expect(keyFifths({ tonic: 7, mode: 'major' })).toBe(1);
    expect(keyFifths({ tonic: 5, mode: 'major' })).toBe(-1);
    expect(keyFifths({ tonic: 1, mode: 'major' })).toBe(-5);
    expect(keyFifths({ tonic: 6, mode: 'major' })).toBe(-6);
    expect(keyFifths({ tonic: 2, mode: 'minor' })).toBe(-1);
    expect(keyFifths({ tonic: 7, mode: 'minor' })).toBe(-2);
    expect(keyFifths(undefined)).toBe(0);
  });
  it('spells chromatic notes for the key', () => {
    expect([61, 63, 66, 68, 70].map((m) => name(m, 0))).toEqual(['C♯4', 'E♭4', 'F♯4', 'G♯4', 'B♭4']);
    expect([61, 66, 70].map((m) => name(m, -5))).toEqual(['D♭4', 'G♭4', 'B♭4']);
    expect([66, 61].map((m) => name(m, -6))).toEqual(['G♭4', 'D♭4']);
    expect(name(71, -6)).toBe('C♭5');
    expect(name(66, 1)).toBe('F♯4');
    expect(name(70, -1)).toBe('B♭4');
    expect(name(61, -1, 2)).toBe('C♯4'); // D minor leading tone
    expect(name(71, -1, 2)).toBe('B4'); // D minor raised 6th
    expect(name(66, -2, 7)).toBe('F♯4'); // G minor leading tone
  });
  it('never writes double accidentals, and E♯ / B♯ / F♭ / C♭ only when the key has them', () => {
    for (let tonic = 0; tonic < 12; tonic++)
      for (const mode of ['major', 'minor'] as const) {
        const f = keyFifths({ tonic, mode });
        for (let pc = 0; pc < 12; pc++) {
          const s = spell(60 + pc, f, mode === 'minor' ? tonic : undefined);
          expect(Math.abs(s.alter)).toBeLessThanOrEqual(1);
          const odd = (s.step === 'E' || s.step === 'B') && s.alter === 1 ? 1 : (s.step === 'F' || s.step === 'C') && s.alter === -1 ? -1 : 0;
          // allowed only when the key signature alters that letter, or as a minor key's leading tone / raised 6th
          if (odd && keyAlter(s.step, f) !== odd) expect(mode === 'minor' && (pc === (tonic + 11) % 12 || pc === (tonic + 9) % 12)).toBe(true);
        }
      }
    expect([69, 64, 71].map((m) => name(m, -5))).toEqual(['A4', 'E4', 'B4']); // D♭ major: not B𝄫, F♭, C♭
    expect([62, 69].map((m) => name(m, -6))).toEqual(['D4', 'A4']); // G♭ major: not E𝄫, B𝄫
    expect([67, 60].map((m) => name(m, 5))).toEqual(['G4', 'C4']); // B major: not F𝄪, B♯
    expect(name(65, 3)).toBe('F4'); // A major: not E♯
    expect(name(71, -3)).toBe('B4'); // E♭ major: not C♭
    expect([64, 71].map((m) => name(m, -4))).toEqual(['E4', 'B4']); // A♭ major: not F♭, C♭
  });
  it('never puts two notes of a chord on the same letter', () => {
    const nm = (s: { step: string; alter: number; octave: number }) => s.step + (s.alter > 0 ? '♯' : s.alter < 0 ? '♭' : '') + s.octave;
    expect(spellChord([62, 65, 69], 3).map(nm)).toEqual(['D4', 'F4', 'A4']); // A major iv chord
    expect(spellChord([65, 66], 0).map(nm)).toEqual(['F4', 'G♭4']);
    expect(spellChord([67, 68], 0).map(nm)).toEqual(['G4', 'A♭4']);
    expect(spellChord([62, 64, 65], -5).map(nm)).toEqual(['D4', 'E4', 'F4']);
    for (let f = -6; f <= 5; f++)
      for (let a = 60; a < 72; a++)
        for (let b = a + 1; b < 72; b++) {
          const [x, y] = spellChord([a, b], f);
          expect(x.step + x.octave === y.step + y.octave, `${a},${b} in ${f}`).toBe(false);
          expect(Math.abs(x.alter) <= 1 && Math.abs(y.alter) <= 1).toBe(true);
        }
  });
  it('tracks accidentals per bar; tie continuations print none', () => {
    const acc = new AccidentalTracker(0);
    const fs = spell(66, 0);
    const f = spell(65, 0);
    expect(acc.need(fs, false)).toBe('sharp');
    expect(acc.need(fs, false)).toBeNull();
    expect(acc.need(f, false)).toBe('natural');
    expect(acc.need(fs, true)).toBeNull();
    const score = buildScore({ notes: [note(66, 0, 0.4), note(66, 2, 0.4), note(66, 3.5, 1)], tempo: tempo(120), duration: 6, level: 'medium' });
    const xml = toMusicXml(score, { title: 't' });
    const measures = [...xml.matchAll(/<measure [\s\S]*?<\/measure>/g)].map((m) => m[0]);
    expect(measures[0]).toContain('<accidental>sharp</accidental>');
    expect(measures[1]).toContain('<accidental>sharp</accidental>');
    // the note tied from bar 2 into bar 3 shows no accidental there
    expect(measures[2]).toContain('<tie type="stop"/>');
    expect(measures[2]).not.toContain('<accidental>');
  });
});

describe('sheet compound meters', () => {
  it('6/8: a dotted quarter + dotted-quarter rest, and a lone 8th stays an 8th', () => {
    const e = 0.25; // an 8th at 240 eighths per minute
    const notes = [0, 1].flatMap((b) => [note(72, b * 6 * e, 3 * e * 0.9), note(48, b * 6 * e, e * 0.9, 'L')]);
    const tokens = (level: 'easy' | 'medium' | 'hard') => {
      const s = buildScore({ notes, tempo: tempo(240, { beatsPerBar: 6, beatUnit: 8 }), duration: 4, level });
      const m1 = toMusicXml(s, { title: 't' }).match(/<measure number="1"[\s\S]*?<\/measure>/)![0];
      return [...m1.matchAll(/<note>([\s\S]*?)<\/note>/g)].map(
        ([, b]) => (b.includes('<rest') ? 'r' : 'n') + /<type>(\w+)/.exec(b)![1] + (b.includes('<dot/>') ? '.' : '') + (b.includes('<tie type="start"') ? '~' : '') + b.match(/<staff>(\d)/)![1],
      );
    };
    expect(tokens('easy')).toEqual(['nquarter.1', 'rquarter.1', 'nquarter.2', 'rquarter.2']);
    for (const level of ['medium', 'hard'] as const) expect(tokens(level)).toEqual(['nquarter.1', 'rquarter.1', 'neighth2', 'rquarter2', 'rquarter.2']);
  });
});

describe('sheet clefs and octave marks', () => {
  it('marks a long high run 8va and a long low bass run 8vb', () => {
    const notes = [84, 88, 91, 86, 88, 93, 91, 88].map((m, i) => note(m, i * 0.5, 0.5)).concat([28, 31, 33, 28, 31, 26].map((m, i) => note(m, 4 + i * 0.5, 0.5, 'L')));
    const score = buildScore({ notes, tempo: tempo(120), duration: 8, level: 'hard' });
    expect(score.ottavas.map((o) => [o.staff, o.shift])).toEqual([
      [1, 8],
      [2, -8],
    ]);
    const xml = toMusicXml(score, { title: 't' });
    expect(xml).toContain('<octave-shift type="down" size="8"/>');
    expect(xml).toContain('<octave-shift type="up" size="8"/>');
    expect(xml.match(/<octave-shift type="stop"/g)).toHaveLength(2);
  });
  it('leaves a short run on ledger lines, unless it goes very high', () => {
    const short = [76, 84, 88, 91, 86].map((m, i) => note(m, i * 0.25, 0.25)).concat([28, 31, 33].map((m, i) => note(m, 2 + i * 0.5, 0.5, 'L')));
    expect(buildScore({ notes: short, tempo: tempo(120), duration: 4, level: 'hard' }).ottavas).toHaveLength(0);
    const veryHigh = [91, 96, 100, 98].map((m, i) => note(m, i * 0.25, 0.25));
    expect(buildScore({ notes: veryHigh, tempo: tempo(120), duration: 4, level: 'hard' }).ottavas.map((o) => o.shift)).toEqual([8]);
  });
  it('keeps the 8vb when a long low note joins the end of the run', () => {
    // A0…E1 run, then a held C2 (also low) that sounds across later left-hand notes
    const notes = [21, 23, 24, 26, 28].map((m, i) => note(m, i * 0.5, 0.5, 'L'));
    notes.push(note(36, 3, 8, 'L'), ...[43, 45, 47, 48].map((m, i) => note(m, 5 + i, 0.5, 'L')));
    const score = buildScore({ notes, tempo: tempo(120), duration: 12, level: 'hard' });
    const o = score.ottavas.filter((x) => x.staff === 2);
    expect(o).toHaveLength(1);
    expect(o[0]).toEqual(expect.objectContaining({ shift: -8, start: 0, stop: 60 }));
  });
  it('leaves single high notes alone', () => {
    const score = buildScore({ notes: [note(72, 0, 0.5), note(90, 0.5, 0.5), note(72, 1, 0.5)], tempo: tempo(120), duration: 2, level: 'hard' });
    expect(score.ottavas).toHaveLength(0);
  });
  it('does not flip-flop clefs on a wobbling melody, but changes for a long low passage', () => {
    const wobble = Array.from({ length: 12 }, (_, m) => (m % 2 ? [57, 59, 55, 57] : [64, 67, 65, 62]));
    expect(new Set(chooseClefs(wobble, 'G', true)).size).toBe(1);
    const low = [[64, 67], [65, 69], ...Array.from({ length: 4 }, () => [43, 45, 47, 41, 40, 43]), [64, 67], [65, 69]];
    expect(chooseClefs(low, 'G', true)).toEqual(['G', 'G', 'F', 'F', 'F', 'F', 'G', 'G']);
    expect(new Set(chooseClefs(low, 'G', false)).size).toBe(1);
  });
});

describe('sheet key plan', () => {
  // counts[m][pc]: notes of each pitch class in measure m
  const measure = (pcs: number[]) => {
    const c = new Array<number>(12).fill(0);
    for (const pc of pcs) c[pc]++;
    return c;
  };
  const cMajor = measure([0, 4, 7, 2, 5, 9, 11, 0]);
  const eMajor = measure([4, 8, 11, 6, 1, 3, 9, 4]);
  const borrowed = measure([8, 0, 3, 7, 3, 10]); // A♭ C E♭ G E♭ B♭
  it('gives a long passage in another key its own key signature', () => {
    const counts = [...Array(8).fill(cMajor), ...Array(14).fill(eMajor), ...Array(6).fill(cMajor)];
    expect(autoKeySections(counts, 0)).toEqual([
      [0, 0],
      [8, 4],
      [22, 0],
    ]);
  });
  it('keeps a minor key whose music leans on its raised 6th and 7th', () => {
    // C minor (3 flats) in harmonic/melodic minor: B♮ and A♮ in every measure
    const cMinor = measure([0, 3, 7, 11, 0, 2, 3, 5, 7, 9, 11, 0, 11, 7]);
    const counts = Array(24).fill(cMinor);
    expect(autoKeySections(counts, -3, 0)).toEqual([[0, -3]]);
    // without knowing the key is minor, the naturals read as a long passage in 2 flats or fewer
    expect(autoKeySections(counts, -3).length).toBeGreaterThan(1);
  });
  it('keeps the key through a short borrowed passage, and spells it in the nearby key', () => {
    const counts = [...Array(6).fill(cMajor), borrowed, borrowed, ...Array(6).fill(cMajor)];
    expect(autoKeySections(counts, 0)).toEqual([[0, 0]]);
    const sk = spellingKeys(counts, () => 0);
    expect([...sk.keys()]).toEqual([6, 7]);
    expect(sk.get(6)! < 0).toBe(true);
  });
  it('spells a borrowed chord with flats but leaves a diminished chord alone', () => {
    const notes = [
      ...[60, 64, 67, 72].map((m, i) => note(m, i * 0.5, 0.5)),
      // ♭VI: A♭ C E♭, then E♭ G
      ...[56, 60, 63].map((m) => note(m, 2, 1)),
      ...[63, 67].map((m) => note(m, 3, 1)),
      // C♯ diminished seventh: C♯ E G B♭
      ...[61, 64, 67, 70].map((m) => note(m, 4, 2)),
      ...[60, 64, 67, 72].map((m, i) => note(m, 6 + i * 0.5, 0.5)),
    ];
    const score = buildScore({ notes, tempo: tempo(120), key: { tonic: 0, mode: 'major' }, duration: 8, level: 'hard' });
    const names = (m: number) =>
      [...toMusicXml(score, { title: 't' }).match(new RegExp(`<measure number="${m}"[\\s\\S]*?</measure>`))![0].matchAll(/<step>(\w)<\/step>(?:<alter>(-?1)<\/alter>)?/g)].map(
        ([, st, a]) => st + (a === '1' ? '#' : a === '-1' ? 'b' : ''),
      );
    expect(names(2)).toEqual(['Ab', 'C', 'Eb', 'Eb', 'G']);
    expect(names(3)).toEqual(['C#', 'E', 'G', 'Bb']);
  });
  it('spells a lone chromatic note toward the next note (C♯–D, B♭–A), not on its letter', () => {
    const names = (score: ReturnType<typeof buildScore>, m: number) =>
      [...toMusicXml(score, { title: 't' }).match(new RegExp(`<measure number="${m}"[\\s\\S]*?</measure>`))![0].matchAll(/<step>(\w)<\/step>(?:<alter>(-?1)<\/alter>)?/g)].map(
        ([, st, a]) => st + (a === '1' ? '#' : a === '-1' ? 'b' : ''),
      );
    // F major: D C♯ D (a lower neighbor; the key alone would write D♭ then D♮), then G A A♯ B♮ C (passing up)
    const f = buildScore({ notes: [74, 73, 74, 72].map((m, i) => note(m, i * 0.5, 0.5)), tempo: tempo(120), key: { tonic: 5, mode: 'major' }, duration: 2, level: 'hard' });
    expect(names(f, 1)).toEqual(['D', 'C#', 'D', 'C']);
    // C major: E D♯ E and D C♯ C → C major's usual D♯ stays; C♯ going down to C is written D♭
    const c = buildScore({ notes: [64, 63, 64, 62, 61, 60].map((m, i) => note(m, i * 0.5, 0.5)), tempo: tempo(120), key: { tonic: 0, mode: 'major' }, duration: 3, level: 'hard' });
    expect(names(c, 1)).toEqual(['E', 'D#', 'E', 'D']);
    expect(names(c, 2)).toEqual(['Db', 'C']);
    // a minor key's leading tone keeps its sharp before the 7th (A minor: G♯ G)
    const a = buildScore({ notes: [69, 68, 67, 65].map((m, i) => note(m, i * 0.5, 0.5)), tempo: tempo(120), key: { tonic: 9, mode: 'minor' }, duration: 2, level: 'hard' });
    expect(names(a, 1)).toEqual(['A', 'G#', 'G', 'F']);
    // a chord tone is not respelled (only lone notes)
    const ch = buildScore({ notes: [...[61, 64].map((m) => note(m, 0, 1)), note(62, 1, 1)], tempo: tempo(120), key: { tonic: 5, mode: 'major' }, duration: 2, level: 'hard' });
    expect(names(ch, 1)).toEqual(['Db', 'E', 'D']);
  });
  it('does not leave a single measure alone on the last line', () => {
    // nine measures at four per line would leave the ninth by itself
    const notes = Array.from({ length: 36 }, (_, i) => note(60 + (i % 5), i * 0.5, 0.5));
    const score = buildScore({ notes, tempo: tempo(120), duration: 18, level: 'hard' });
    expect(score.measureCount).toBe(9);
    const br = systemBreaks(score, 62);
    expect(br.length).toBeGreaterThan(1);
    expect(score.measureCount - br[br.length - 1]).toBeGreaterThan(1);
  });
});

describe('sheet MusicXML', () => {
  const small = () =>
    buildScore({
      notes: [note(72, 0, 0.5), note(76, 0.5, 0.5), note(79, 1, 1), note(48, 0, 2, 'L'), note(55, 2, 1, 'L'), note(74, 2.25, 0.25), note(71, 3, 1)],
      tempo: tempo(120),
      key: { tonic: 0, mode: 'major' },
      duration: 4,
      level: 'medium',
    });
  it('writes the required elements in order', () => {
    const xml = toMusicXml(small(), { title: 'Song', artist: 'Band', credits: true, date: '2026-01-01' });
    const order = ['<!DOCTYPE score-partwise', '<score-partwise version="4.0">', '<work-title>Song</work-title>', '<identification>', '<creator type="composer">Band</creator>', '<software>Transcribed with Piano2Vision</software>', '<credit page="1">', '<part-list>', '<part id="P1">', '<divisions>12</divisions>', '<key><fifths>0</fifths><mode>major</mode></key>', '<time><beats>4</beats><beat-type>4</beat-type></time>', '<staves>2</staves>', '<clef number="1"><sign>G</sign>', '<clef number="2"><sign>F</sign>', '<metronome', '<note>', '<bar-style>light-heavy</bar-style>'];
    // the software credit is not a rights statement
    expect(xml).not.toContain('<rights>');
    expect(xml).not.toContain('<credit-type>rights</credit-type>');
    let at = -1;
    for (const o of order) {
      const i = xml.indexOf(o, at + 1);
      expect(i, o).toBeGreaterThan(at);
      at = i;
    }
  });
  it('backs up by exactly one measure between voices', () => {
    for (const { backups } of voiceSums(toMusicXml(small(), { title: 't' }))) for (const b of backups) expect(b).toBe(48);
  });
  it('starts a range with complete attributes and the clefs in force', () => {
    const notes = Array.from({ length: 32 }, (_, i) => note(i >= 8 && i < 24 ? 45 : 67, i * 0.5, 0.5));
    const score = buildScore({ notes, tempo: tempo(120), key: { tonic: 7, mode: 'major' }, duration: 16, level: 'hard' });
    expect(score.clefs[0].slice(0, 8)).toEqual(['G', 'G', 'F', 'F', 'F', 'F', 'G', 'G']);
    const part = toMusicXml(score, { title: 't', from: 2, to: 4, breaks: [0, 2] });
    const first = /<measure number="3">([\s\S]*?)<\/measure>/.exec(part)![1];
    expect(first).toMatch(/^\s*<attributes>\n<divisions>12<\/divisions>\n<key><fifths>1<\/fifths>/);
    expect(first).toContain('<clef number="1"><sign>F</sign><line>4</line></clef>');
    expect(first).toContain('<clef number="2"><sign>F</sign>');
    expect(first).not.toContain('<print new-system');
    expect(part).not.toContain('<measure number="2"');
    expect(part).not.toContain('<metronome');
  });
  it('escapes titles', () => {
    expect(xmlEscape('A & B <C> "D"')).toBe('A &amp; B &lt;C&gt; &quot;D&quot;');
    expect(toMusicXml(small(), { title: 'Tom & "Jerry" <3>' })).toContain('<work-title>Tom &amp; &quot;Jerry&quot; &lt;3&gt;</work-title>');
  });
  it('breaks lines', () => {
    const score = small();
    expect(systemBreaks(score, 18)[0]).toBe(0);
  });
  it('matches the snapshot', () => {
    expect(toMusicXml(small(), { title: 'Snapshot', artist: 'Tester', credits: true, date: '2026-01-01' })).toMatchSnapshot();
  });
});
