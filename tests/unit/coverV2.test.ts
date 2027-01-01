// Cover v2 (music/cover.ts, coverChords.ts, coverSections.ts, coverStyles.ts, tempoFix.ts): the tune on
// top, the cover styles' left-hand patterns, richer chords (7ths, sus, slash chords on the band's bass),
// repeated sections voted together, the tempo fix buttons' re-grid, and Easy/Medium made from the cover.
import { describe, expect, it } from 'vitest';
import { generateAllArrangements, generateArrangement, generateCover } from '../../src/lib/music/difficulty';
import { chordsFromProfiles, chordWindowBeats, limitReach, tuneOnTopV2, windowProfiles, type Chord } from '../../src/lib/music/cover';
import { chordName, refineChords, smoothChords } from '../../src/lib/music/coverChords';
import { coverSections, voteProfiles } from '../../src/lib/music/coverSections';
import { COVER_STYLES, coverLeftHand, patternOf } from '../../src/lib/music/coverStyles';
import { doubleTempo, halveTempo, setDownbeatAt } from '../../src/lib/music/tempoFix';
import { regularBeats } from '../../src/lib/music/beats';
import { arrangementOptions, buildSong, easyMediumFromHard, songFromReanalysis, withCoverStyle, withPianoCover, withTempo } from '../../src/lib/songs';
import type { KeyInfo, Note, Song, TempoInfo, TranscriptionInfo } from '../../src/lib/music/types';

let id = 0;
const n = (midi: number, start: number, dur: number, hand: 'L' | 'R', vel = 0.6): Note => ({ id: ++id, midi, start, dur, vel, hand });
const C_MAJOR: KeyInfo = { tonic: 0, mode: 'major', name: 'C major' };

// 100 BPM 4/4, one chord per half bar (1.2 s): C, G, Am, F, twice
const tempo: TempoInfo = { bpm: 100, beats: regularBeats(100, 0, 20), beatsPerBar: 4, downbeatIndex: 0, confidence: 0.9, source: 'estimated' };
const CHORDS: [number, number[]][] = [
  [36, [60, 64, 67]],
  [43, [59, 62, 67]],
  [45, [60, 64, 69]],
  [41, [60, 65, 69]],
];
function bandSong(bars: number, t0 = 0): { band: Note[]; tune: Note[] } {
  const band: Note[] = [];
  const tune: Note[] = [];
  for (let k = 0; k < bars * 2; k++) {
    const t = t0 + k * 1.2;
    const [bass, pad] = CHORDS[k % 4];
    band.push(n(bass - 12, t, 1.2, 'L'), n(bass, t, 1.2, 'L'));
    for (const p of pad) band.push(n(p, t, 1.2, 'R', 0.4));
    for (const b of [0, 0.6]) for (const p of pad) band.push(n(p, t + b, 0.3, 'R', 0.45));
    for (let q = 0; q < 2; q++) tune.push(n([79, 76, 77, 74][(k + q) % 4], t + q * 0.6, 0.55, 'R', 0.9));
  }
  return { band, tune };
}
const { band, tune } = bandSong(4);
const song = [...band, ...tune];
const DUR = 9.6;

const hand = (notes: Note[], h: 'L' | 'R') => notes.filter((x) => x.hand === h);
/** notes grouped by onset (20 ms) */
const strikes = (notes: Note[]) => {
  const m = new Map<number, Note[]>();
  for (const x of notes) {
    const k = Math.round(x.start * 50);
    m.set(k, [...(m.get(k) ?? []), x]);
  }
  return [...m.entries()].sort((a, b) => a[0] - b[0]).map(([k, ns]) => ({ t: k / 50, ns: ns.sort((a, b) => a.midi - b.midi) }));
};
/** the widest span of notes held together in a hand, at each strike */
const widestHeld = (notes: Note[]) => {
  let worst = 0;
  for (const a of notes) {
    const held = notes.filter((b) => b.start <= a.start + 0.01 && b.start + b.dur > a.start + 0.02).map((b) => b.midi);
    worst = Math.max(worst, Math.max(...held) - Math.min(...held));
  }
  return worst;
};

describe('cover v2: the tune on top', () => {
  it('the tune is the highest right-hand note at each of its onsets, louder than the notes under it', () => {
    const cover = generateCover(song, tempo, DUR);
    const rh = hand(cover, 'R');
    for (const t of tune.filter((x) => x.start < 8.4)) {
      const at = rh.filter((x) => x.start <= t.start + 0.03 && x.start + x.dur > t.start + 0.03);
      const me = at.find((x) => x.midi === t.midi && Math.abs(x.start - t.start) < 0.05);
      expect(me).toBeDefined();
      expect(Math.max(...at.map((x) => x.midi))).toBe(t.midi);
      for (const o of at) if (o !== me) expect(o.vel).toBeLessThan(me!.vel);
    }
  });

  it('cuts a held note that would sound above the next tune note', () => {
    // a long high note, then a lower tune note while it still rings
    const rh = [n(84, 0, 2, 'R', 0.5), n(76, 0.6, 0.5, 'R', 0.8), n(72, 0.6, 0.5, 'R', 0.4), n(67, 0.6, 0.5, 'R', 0.4)];
    const { notes, tune: top } = tuneOnTopV2(rh);
    const high = notes.find((x) => x.midi === 84)!;
    expect(high.start + high.dur).toBeLessThanOrEqual(0.6 + 1e-6);
    const t = notes.find((x) => x.midi === 76)!;
    expect(top.has(t.id)).toBe(true);
    expect(t.vel).toBeGreaterThan(0.8);
    for (const x of notes.filter((x) => x.midi === 72 || x.midi === 67)) expect(x.vel).toBeLessThan(t.vel);
  });
});

describe('cover v2: styles', () => {
  const lhOf = (style: Parameters<typeof generateCover>[3], t = tempo, notes = song, dur = DUR) => strikes(hand(generateCover(notes, t, dur, style), 'L').filter((x) => x.start < dur - 1.3));

  it('offers Auto, Ballad, Pop, Energetic and Waltz; Auto is a waltz in 3/4', () => {
    expect(COVER_STYLES.map((s) => s.id)).toEqual(['auto', 'ballad', 'pop', 'energetic', 'waltz']);
    expect(patternOf('auto', { beatsPerBar: 4 })).toBe('groove');
    expect(patternOf(undefined, { beatsPerBar: 3 })).toBe('waltz');
    expect(patternOf('pop', { beatsPerBar: 3 })).toBe('pop');
  });

  it('Ballad: a broken chord on every 8th note, one note at a time over the bass, with the pedal', () => {
    const lh = lhOf('ballad');
    // 4 eighths per half bar
    for (let k = 0; k < 7; k++) expect(lh.filter((s) => s.t >= k * 1.2 - 0.01 && s.t < (k + 1) * 1.2 - 0.01).length).toBe(4);
    const hard = generateArrangement('hard', song, [], tempo, DUR, { cover: true, coverStyle: 'ballad' });
    expect(hard.pedal.length).toBeGreaterThan(0);
    expect(generateArrangement('hard', song, [], tempo, DUR, { cover: true }).pedal.length).toBe(0);
  });

  it('Pop: the bass on the beats and short chords between them', () => {
    const lh = lhOf('pop');
    for (const s of lh) {
      const beat = s.t / 0.6;
      if (Math.abs(beat - Math.round(beat)) < 0.05) {
        // on the beat: the bass (an octave on the chord's first beat)
        expect(s.ns[0].midi).toBeLessThanOrEqual(50);
        expect(s.ns.length).toBeLessThanOrEqual(2);
      } else {
        // the "and": a short close chord above the bass
        expect(s.ns.length).toBeGreaterThanOrEqual(2);
        expect(s.ns[0].midi).toBeGreaterThanOrEqual(47);
        for (const x of s.ns) expect(x.dur).toBeLessThan(0.3);
      }
    }
    expect(lh.filter((s) => s.ns.length >= 2 && s.ns[0].midi >= 47).length).toBeGreaterThanOrEqual(12);
  });

  it('Energetic: octaves on every 8th and right-hand stabs on beats 2 and 4', () => {
    const cover = generateCover(song, tempo, DUR, 'energetic');
    const lh = strikes(hand(cover, 'L').filter((x) => x.start < 8.4));
    expect(lh.length).toBe(28);
    for (const s of lh) {
      expect(s.ns.length).toBe(2);
      expect(s.ns[1].midi - s.ns[0].midi).toBe(12);
    }
    // stabs: under a tune over held chords, short right-hand chords appear on beats 2 and 4 only
    const sparse = [...band.filter((x) => x.hand === 'L' || x.dur > 1), ...tune];
    const plain = new Set(strikes(hand(generateCover(sparse, tempo, DUR), 'R')).filter((s) => s.ns.length >= 2).map((s) => s.t));
    const extra = strikes(hand(generateCover(sparse, tempo, DUR, 'energetic'), 'R')).filter((s) => s.ns.length >= 2 && !plain.has(s.t) && s.t < 8.4);
    expect(extra.length).toBeGreaterThan(0);
    for (const s of extra) expect(Math.round(s.t / 0.6) % 2).toBe(1);
  });

  it('Waltz (Auto in 3/4): the bass on beat 1, chords on beats 2 and 3', () => {
    const t3: TempoInfo = { ...tempo, beatsPerBar: 3 };
    // one chord per 3/4 bar (1.8 s)
    const notes: Note[] = [];
    for (let k = 0; k < 6; k++) {
      const [bass, pad] = CHORDS[k % 4];
      notes.push(n(bass, k * 1.8, 1.8, 'L'));
      for (const b of [0, 0.6, 1.2]) for (const p of pad) notes.push(n(p, k * 1.8 + b, 0.4, 'R', 0.45));
      notes.push(n(79, k * 1.8, 1.7, 'R', 0.9));
    }
    for (const style of ['auto', 'waltz'] as const) {
      const lh = strikes(hand(generateCover(notes, t3, 10.8, style), 'L').filter((x) => x.start < 9));
      for (const s of lh) {
        const beat = Math.round(s.t / 0.6) % 3;
        if (beat === 0) expect(s.ns[0].midi % 12).toBe(CHORDS[Math.round(s.t / 1.8) % 4][0] % 12);
        else {
          expect(s.ns.length).toBeGreaterThanOrEqual(2);
          expect(s.ns[0].midi).toBeGreaterThanOrEqual(47);
        }
      }
      expect(lh.length).toBe(15);
    }
  });

  it('every style plays the band bass riff where the band repeats one', () => {
    // a walking bass figure under each C window
    const walk = [36, 40, 43, 40];
    const notes = song.filter((x) => !(x.hand === 'L' && Math.round(x.start / 1.2) % 4 === 0));
    for (let k = 0; k < 8; k += 4) walk.forEach((m, j) => notes.push(n(m, k * 1.2 + j * 0.3, 0.28, 'L', 0.7)));
    for (const style of ['auto', 'ballad', 'pop', 'energetic'] as const) {
      const lh = hand(generateCover(notes, tempo, DUR, style), 'L').filter((x) => x.start >= 4.8 - 0.01 && x.start < 6);
      const low = strikes(lh).map((s) => s.ns[0].midi % 12);
      expect(low.slice(0, 4)).toEqual(walk.map((m) => m % 12));
    }
  });
});

describe('cover v2: chords', () => {
  const windows: [number, number][] = [[0, 1.2]];
  const chordOf = (notes: Note[]): Chord => {
    const p = windowProfiles(notes, windows);
    return refineChords(smoothChords(chordsFromProfiles(p, windows, C_MAJOR), p, C_MAJOR), p, C_MAJOR)[0]!;
  };
  const held = (ms: number[], hnd: 'L' | 'R' = 'R') => ms.map((m) => n(m, 0, 1.2, hnd));

  it('names triads, 7ths, sus chords and slash chords', () => {
    expect(chordName(chordOf([...held([48], 'L'), ...held([60, 64, 67])]))).toBe('C');
    expect(chordName(chordOf([...held([45], 'L'), ...held([60, 64, 69])]))).toBe('Am');
    expect(chordName(chordOf([...held([43], 'L'), ...held([59, 62, 65, 67])]))).toBe('G7');
    expect(chordName(chordOf([...held([41], 'L'), ...held([57, 60, 64, 65])]))).toBe('Fmaj7');
    expect(chordName(chordOf([...held([38], 'L'), ...held([62, 67, 69])]))).toBe('Dsus4');
    // the band's bass on E under a C chord: C/E
    // (an Em without its B over that bass is C/E: C and G sound, B doesn't)
    const slash = chordOf([...held([40], 'L'), ...held([55, 60, 67, 72])]);
    expect(chordName(slash)).toBe('C/E');
    expect(slash.bass).toBe(4);
    expect(chordName({ start: 0, end: 1, root: 10, third: 4 })).toBe('B♭');
  });

  it('the left hand plays a slash chord on its bass note', () => {
    // C/E for two bars, then a final C
    const notes = [0, 1.2, 2.4, 3.6].flatMap((t) => [n(40, t, 1.2, 'L'), ...[55, 60, 67, 72].map((m) => n(m, t, 1.2, 'R', 0.5)), n(79, t, 1.1, 'R', 0.9)]);
    notes.push(n(36, 4.8, 1.2, 'L'), ...[60, 64, 67].map((m) => n(m, 4.8, 1.2, 'R', 0.5)));
    for (const style of ['auto', 'pop', 'energetic', 'ballad'] as const) {
      const lh = hand(generateCover(notes, tempo, 6, style), 'L');
      for (const t of [0, 1.2, 2.4, 3.6]) expect(Math.min(...lh.filter((x) => Math.abs(x.start - t) < 0.05).map((x) => x.midi)) % 12).toBe(4);
    }
  });

  it('a passing chord between two of the same is not a chord change', () => {
    const w: [number, number][] = [[0, 1.2], [1.2, 2.4], [2.4, 3.6]];
    const notes = [
      ...[0, 1.2, 2.4].map((t) => n(48, t, 1.2, 'L')),
      ...[0, 2.4].flatMap((t) => [60, 64, 67].map((m) => n(m, t, 1.2, 'R'))),
      // the middle window: C and E held, a passing D under them (C still fits about as well)
      n(60, 1.2, 1.2, 'R'),
      n(64, 1.2, 1.2, 'R'),
      n(62, 1.2, 0.5, 'R'),
      n(65, 1.7, 0.5, 'R'),
    ];
    const p = windowProfiles(notes, w);
    const chords = smoothChords(chordsFromProfiles(p, w, C_MAJOR), p, C_MAJOR);
    expect(chords.map((c) => c && chordName(c))).toEqual(['C', 'C', 'C']);
  });
});

describe('cover v2: repeated sections', () => {
  // an 8-bar section played three times. One window has no bass and F and A strummed, with C and D
  // held: the first and third time C is louder (F), the second time D is (Dm)
  const strum = (t: number, ms: number[]) => [0, 0.6].flatMap((b) => ms.map((m) => n(m, t + b, 0.3, 'R', 0.45)));
  const section = (t0: number, stray: boolean) => {
    const out: Note[] = [];
    for (let k = 0; k < 16; k++) {
      const t = t0 + k * 1.2;
      const [bass, pad] = CHORDS[k % 4];
      if (k === 7) {
        out.push(...strum(t, [65, 69]), n(72, t, stray ? 0.6 : 1.2, 'R', stray ? 0.3 : 0.5), n(62, t, stray ? 1.2 : 0.6, 'R', stray ? 0.5 : 0.3));
        continue;
      }
      out.push(n(bass, t, 1.2, 'L', 0.6), ...strum(t, pad));
      // band strikes that differ between the repeats (an extra 8th in the first time)
      if (t0 === 0) out.push(n(bass, t + 0.3, 0.2, 'L', 0.5));
    }
    return out;
  };
  const t4: TempoInfo = { ...tempo, beats: regularBeats(100, 0, 60) };
  const notes = [...section(0, false), ...section(19.2, true), ...section(38.4, false)];
  const wb = chordWindowBeats(t4, 57.6);
  const windows = wb.map(([s, e]) => [s, e] as [number, number]);

  it('finds the repeats and puts the same place in each repeat in one vote group', () => {
    const p = windowProfiles(notes, windows);
    const sec = coverSections(p, windows, wb.map((x) => x[2]), t4, notes);
    expect(sec.repeatedBars).toBeGreaterThanOrEqual(8);
    for (let i = 0; i < 16; i++) {
      expect(sec.group[i]).toBeGreaterThanOrEqual(0);
      expect(sec.group[i + 16]).toBe(sec.group[i]);
      expect(sec.group[i + 32]).toBe(sec.group[i]);
    }
  });

  it('votes the chords across the repeats (the stray note loses)', () => {
    const p = windowProfiles(notes, windows);
    const own = chordsFromProfiles(p, windows, C_MAJOR);
    const sec = coverSections(p, windows, wb.map((x) => x[2]), t4, notes);
    const voted = chordsFromProfiles(voteProfiles(p, sec.group), windows, C_MAJOR);
    // without the vote, the second time's F window is Dm
    expect(chordName(own[16 + 7]!)).toBe('Dm');
    expect(chordName(voted[16 + 7]!)).toBe('F');
    for (let i = 0; i < 16; i++) expect(chordName(voted[i + 16]!)).toBe(chordName(voted[i]!));
  });

  it('plays each repeat with the same left-hand pattern', () => {
    const p = windowProfiles(notes, windows);
    const sec = coverSections(p, windows, wb.map((x) => x[2]), t4, notes);
    const chords = chordsFromProfiles(voteProfiles(p, sec.group), windows, C_MAJOR);
    const lh = coverLeftHand(chords, t4, notes, { pattern: 'groove', group: sec.group });
    const shape = (t0: number) => strikes(lh.filter((x) => x.start >= t0 - 0.01 && x.start < t0 + 19.2 - 0.01)).map((s) => `${Math.round((s.t - t0) * 100)}:${s.ns.map((x) => x.midi).join(',')}`);
    expect(shape(19.2)).toEqual(shape(0));
    expect(shape(38.4)).toEqual(shape(0));
  });
});

describe('cover v2: hand limits', () => {
  it('limitReach lets go of a held note beyond the hand span at the next strike', () => {
    const notes = [n(55, 0, 2, 'R'), n(64, 0.5, 1, 'R'), n(72, 0.5, 1, 'R'), n(57, 0, 2, 'L'), n(40, 0.5, 1, 'L'), n(47, 0.5, 1, 'L')];
    const out = limitReach(limitReach(notes, 'R', 12), 'L', 14);
    const end = (m: number) => out.find((x) => x.midi === m)!;
    expect(end(55).start + end(55).dur).toBeLessThanOrEqual(0.5);
    expect(end(57).start + end(57).dur).toBeLessThanOrEqual(0.5);
    // within reach: kept
    const ok = limitReach([n(60, 0, 2, 'R'), n(67, 0.5, 1, 'R'), n(72, 0.5, 1, 'R')], 'R', 12);
    expect(ok.find((x) => x.midi === 60)!.dur).toBe(2);
  });

  it('a cover in every style stays within a 12-semitone right hand and a 14-semitone left hand', () => {
    for (const s of COVER_STYLES) {
      const cover = generateCover(song, tempo, DUR, s.id);
      expect(widestHeld(hand(cover, 'R'))).toBeLessThanOrEqual(12);
      expect(widestHeld(hand(cover, 'L'))).toBeLessThanOrEqual(14);
    }
  });
});

describe('cover v2: Easy and Medium from the cover', () => {
  const all = generateAllArrangements(song, [], tempo, DUR, { cover: true, handLimits: true });
  const hard = all.hard.notes;
  const near = (x: Note, ns: Note[], dt = 0.16) => ns.some((y) => y.midi === x.midi && Math.abs(y.start - x.start) < dt);

  it('Hard is the cover; Medium and Easy play its notes, fewer of them', () => {
    expect(hard.length).toBe(generateCover(song, tempo, DUR).length);
    expect(all.medium.notes.length).toBeLessThan(hard.length);
    expect(all.easy.notes.length).toBeLessThan(all.medium.notes.length);
    // Medium's right hand: the cover's notes (its tune on top)
    for (const x of hand(all.medium.notes, 'R')) expect(near(x, hand(hard, 'R'))).toBe(true);
    // Easy's tune: the cover's tune, possibly an octave apart
    const rh = hand(all.easy.notes, 'R');
    expect(rh.length).toBeGreaterThan(0);
    for (const x of rh) expect(hand(hard, 'R').some((y) => y.midi % 12 === x.midi % 12 && Math.abs(y.start - x.start) < 0.2)).toBe(true);
    // the bass follows the cover's chords (with one more note of the cover over it)
    const left = hand(all.easy.notes, 'L').filter((x) => x.start < 8.4);
    for (const x of left.filter((x) => !left.some((y) => y.midi < x.midi && Math.abs(y.start - x.start) < 0.035))) expect(CHORDS[Math.floor(x.start / 1.2 + 0.01) % 4][0] % 12).toBe(x.midi % 12);
  });

  it('Medium and Easy keep within the hand limits', () => {
    for (const d of ['medium', 'easy'] as const) {
      const ns = all[d].notes;
      expect(widestHeld(hand(ns, 'R'))).toBeLessThanOrEqual(12);
      expect(widestHeld(hand(ns, 'L'))).toBeLessThanOrEqual(12);
    }
    // Easy: one note at a time in the right hand, at most two within a fifth in the left
    for (const s of strikes(all.easy.notes)) {
      expect(hand(s.ns, 'R').length).toBeLessThanOrEqual(1);
      const l = hand(s.ns, 'L').map((x) => x.midi);
      expect(l.length).toBeLessThanOrEqual(2);
      if (l.length) expect(Math.max(...l) - Math.min(...l)).toBeLessThanOrEqual(7);
    }
  });
});

describe('cover v2: the song (style stored, re-arranged, re-gridded)', () => {
  const info: TranscriptionInfo = { method: 'basic-pitch', estimated: true, warnings: [], bandModel: { v: 1, status: 'ok' } };
  const make = (): Song =>
    buildSong({ title: 'Band test', source: { kind: 'audio', fileName: 'x.mp3' } as Song['source'], notes: song, pedal: [], tempo, duration: DUR, transcription: info, hasAudio: true, hasPosteriors: false, pianoCover: true, coverStyle: 'pop' });

  it('stores the style and passes it to the arranger (Auto is stored as no style)', () => {
    const s = make();
    expect(s.coverStyle).toBe('pop');
    expect(arrangementOptions(s)).toMatchObject({ cover: true, coverStyle: 'pop' });
    expect(arrangementOptions({ ...s, pianoCover: false }).coverStyle).toBeUndefined();
    const ballad = withCoverStyle(s, 'ballad');
    expect(ballad.coverStyle).toBe('ballad');
    expect(ballad.arrangements.hard.notes).toEqual(expect.any(Array));
    expect(hand(ballad.arrangements.hard.notes, 'L').map((x) => x.midi)).not.toEqual(hand(s.arrangements.hard.notes, 'L').map((x) => x.midi));
    const auto = withCoverStyle(s, 'auto');
    expect('coverStyle' in auto).toBe(false);
    // every level is rebuilt from the cover
    expect(auto.arrangements.easy.notes.length).toBeGreaterThan(0);
  });

  it('switching the piano cover on and off rebuilds every level', () => {
    const s = make();
    const off = withPianoCover(s, false);
    expect(off.arrangements.medium.notes).not.toEqual(s.arrangements.medium.notes);
    const on = withPianoCover(off, true);
    expect(on.arrangements.hard.notes.map((x) => [x.midi, x.start])).toEqual(s.arrangements.hard.notes.map((x) => [x.midi, x.start]));
  });

  it('Easy & Medium from Hard make them from Hard as the cover (not a cover of the cover)', () => {
    const s = make();
    const again = easyMediumFromHard(s);
    expect(again.arrangements.medium.notes.map((x) => [x.midi, x.start])).toEqual(s.arrangements.medium.notes.map((x) => [x.midi, x.start]));
  });

  it('"Analyze again" keeps the style', () => {
    const s = make();
    const next = songFromReanalysis(s, { notes: song, pedal: undefined, tempo, duration: DUR, key: undefined, info, posteriors: undefined }, 1);
    expect(next.coverStyle).toBe('pop');
    expect(next.pianoCover).toBe(true);
  });
});

describe('cover v2: tempo fixes', () => {
  const t: TempoInfo = { bpm: 60, beats: regularBeats(60, 0.5, 12), beatsPerBar: 4, downbeatIndex: 1, confidence: 0.3, source: 'estimated' };

  it('Tempo ×2 puts a beat between each pair; ÷2 takes every other one, keeping beat 1', () => {
    const d = doubleTempo(t);
    expect(d.bpm).toBe(120);
    expect(d.beats.length).toBe(t.beats.length * 2);
    expect(d.beats[1]).toBeCloseTo((t.beats[0] + t.beats[1]) / 2, 4);
    expect(d.beats[d.downbeatIndex]).toBe(t.beats[t.downbeatIndex]);
    expect(d.source).toBe('manual');
    const h = halveTempo(d);
    expect(h.bpm).toBe(60);
    expect(h.beats.slice(0, t.beats.length)).toEqual(t.beats);
    expect(h.beats[h.downbeatIndex]).toBe(t.beats[t.downbeatIndex]);
    // halving an odd downbeat keeps it on a beat
    const odd = halveTempo({ ...t, downbeatIndex: 3 });
    expect(odd.beats[odd.downbeatIndex]).toBe(t.beats[3]);
  });

  it('Beat 1 is here: the nearest beat starts a bar; between two beats, the grid moves', () => {
    const a = setDownbeatAt(t, t.beats[6] + 0.05);
    expect(a.beats).toEqual(t.beats);
    expect(a.downbeatIndex).toBe(6 % 4);
    const b = setDownbeatAt(t, t.beats[6] + 0.5);
    expect(b.beats.some((x) => Math.abs(x - (t.beats[6] + 0.5)) < 1e-6)).toBe(true);
    const i = b.beats.findIndex((x) => Math.abs(x - (t.beats[6] + 0.5)) < 1e-6);
    expect(i % 4).toBe(b.downbeatIndex);
    expect(Math.min(...b.beats)).toBeGreaterThanOrEqual(0);
  });

  it('re-grids the song: every level rebuilt on the new grid, the sheet dropped', () => {
    const info: TranscriptionInfo = { method: 'basic-pitch', estimated: true, warnings: [], bandModel: { v: 1, status: 'ok' } };
    // the band's grid found at half speed (50 instead of 100 BPM)
    const slow: TempoInfo = { ...tempo, bpm: 50, beats: regularBeats(50, 0, 12) };
    const s0 = buildSong({ title: 'Band test', source: { kind: 'audio', fileName: 'x.mp3' } as Song['source'], notes: song, pedal: [], tempo: slow, duration: DUR, transcription: info, hasAudio: true, hasPosteriors: false, pianoCover: true });
    const withSheet = { ...s0, sheet: {} as Song['sheet'] };
    const fixed = withTempo(withSheet, doubleTempo(s0.tempo));
    expect(fixed.sheet).toBeUndefined();
    expect(fixed.tempo.bpm).toBe(100);
    // the same cover as a song found at the right tempo
    const right = generateCover(song, { ...tempo, source: 'manual', confidence: 1 }, DUR);
    expect(fixed.arrangements.hard.notes.map((x) => [x.midi, Math.round(x.start * 100)])).toEqual(right.map((x) => [x.midi, Math.round(x.start * 100)]));
    expect(fixed.arrangements.easy.notes.length).toBeGreaterThan(0);
  });
});
