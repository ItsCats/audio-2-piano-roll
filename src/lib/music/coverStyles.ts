/**
 * Cover v2 styles: the left-hand pattern a piano cover plays under the tune (and, for Energetic, the
 * right hand's stabs). Each style is a classic cover texture, built on the chords the cover found
 * (music/cover.ts findChords, coverChords.ts refineChords), with the slash chord's bass note as the
 * lowest note:
 *
 *  AUTO       the band's own groove: a broken chord (bass, fifth, octave, tenth …) struck on the 8th
 *             grid where the band strikes, as loud as the band (the first cover's pattern). In 3/4
 *             it is the Waltz.
 *  BALLAD     broken chords on every 8th, soft and even, the bass ringing (the pedal holds the rest).
 *  POP        the bass in octaves on the beat, short chords on the off-beats.
 *  ENERGETIC  driving octaves on every 8th, accented beats, and short right-hand chords (stabs)
 *             on beats 2 and 4.
 *  WALTZ      oom-pah-pah: the bass on beat 1, short chords on the other beats.
 *
 * Wherever the band's bass plays a riff (cover.ts riffWindows), every style plays the riff. Windows
 * in a vote group (coverSections.ts: the same place in a repeated section) strike the same steps in
 * every repeat. The left hand stays under the right hand: its upper notes move down an octave (or go)
 * where they would reach the right hand's lowest note.
 */
import type { CoverStyle, Note, TempoInfo } from './types';
import { beatPeriodAt, timeToBeat } from './beats';
import { newNoteId, sortNotes } from './cleanup';
import { COVER, type Chord, bandStrikes, bassPc, chordPcs, riffWindows } from './cover';

export type { CoverStyle };

/** The cover styles of the picker (Song.coverStyle; absent = 'auto'), with their labels and what they play. */
export const COVER_STYLES: readonly { id: CoverStyle; label: string; hint: string }[] = [
  { id: 'auto', label: 'Auto', hint: 'Follows the band: its bass line and rhythm under a broken-chord pattern (a waltz in 3/4).' },
  { id: 'ballad', label: 'Ballad', hint: 'Soft broken chords on every eighth note, held with the pedal.' },
  { id: 'pop', label: 'Pop', hint: 'Bass in octaves on the beat and short chords between the beats.' },
  { id: 'energetic', label: 'Energetic', hint: 'Driving octaves on every eighth note and short chords on beats 2 and 4.' },
  { id: 'waltz', label: 'Waltz', hint: 'For songs in 3/4: bass on beat 1 and chords on the other beats (oom-pah-pah).' },
];

/**
 * What a style plays, for a song whose cover the band model made (TranscriptionInfo.bandModel.cover):
 * Auto keeps the model's own piano part; the other styles keep its right hand and play their left-hand
 * pattern under it (modelCover.ts styledCover).
 */
export const MODEL_COVER_AUTO_HINT = 'The band model’s own piano part: its left hand follows the band’s bass and rhythm.';

export function coverStyleHint(style: CoverStyle | undefined, modelCover = false): string | undefined {
  const id = style ?? 'auto';
  if (modelCover && id === 'auto') return MODEL_COVER_AUTO_HINT;
  const hint = COVER_STYLES.find((c) => c.id === id)?.hint;
  return hint && modelCover ? `${hint} The band model’s right hand stays on top.` : hint;
}

/** The left-hand texture a style plays in a meter. */
export type LhPattern = 'groove' | 'ballad' | 'pop' | 'energetic' | 'waltz';

export function patternOf(style: CoverStyle | undefined, tempo: Pick<TempoInfo, 'beatsPerBar'>): LhPattern {
  if (!style || style === 'auto') return tempo.beatsPerBar === 3 ? 'waltz' : 'groove';
  return style;
}

export interface LeftHandPlan {
  pattern: LhPattern;
  /** Per chord window: its vote group (coverSections.group), -1 or absent for none. */
  group?: number[];
  /** Per chord window: extra loudness (choruses). */
  boost?: number[];
  /** Per chord window: fuller (the last chorus): the bass doubled an octave up on every window. */
  fuller?: boolean[];
  /** The left hand stays under this pitch at time t (the right hand's lowest note there). */
  ceiling?: (t: number) => number;
}

/** Smallest pitch >= from with pitch class pc. */
const up = (pc: number, from: number) => from + ((((pc - from) % 12) + 12) % 12);

/**
 * The broken chord's four notes over `bass`: the bass, a chord tone a 4th to a 6th above it (the 5th
 * in root position), the octave (or the 7th), and a chord tone a 9th to a 10th up (the tenth).
 */
export function lhVoicing(c: Chord, bass: number, reach = 16): number[] {
  const pcs = chordPcs(c);
  const tone = (lo: number, hi: number, avoid: number[] = []) => {
    for (let m = lo; m <= hi; m++) if (pcs.includes(m % 12) && !avoid.includes(m % 12)) return m;
    return -1;
  };
  let v1 = tone(bass + 5, bass + 9, [bass % 12]);
  if (v1 < 0) v1 = bass + 7;
  let v2 = bass + 12;
  if (c.seventh) {
    const s = up((c.root + c.seventh) % 12, v1 + 1);
    if (s <= bass + 12) v2 = s;
  }
  const third = (c.root + (c.sus ?? c.third)) % 12;
  let v3 = third !== bass % 12 ? up(third, bass + 13) : -1;
  if (v3 < 0 || v3 > bass + reach) v3 = tone(bass + 13, bass + reach, [v2 % 12]);
  if (v3 < 0) v3 = v1;
  return [bass, v1, v2, v3];
}

/** A short close chord for the off-beats: the chord's tones (no 5th in a 7th chord) just above the bass, at most 3. */
export function stabVoicing(c: Chord, bass: number, top = 62): number[] {
  let pcs = chordPcs(c);
  if (pcs.length > 3) pcs = pcs.filter((_, i) => i !== 2);
  const lo = Math.max(bass + 5, 47);
  let ms = pcs.map((pc) => up(pc, lo)).sort((a, b) => a - b);
  while (ms.length && ms[ms.length - 1] > top) {
    const m = ms.pop()! - 12;
    if (m > bass + 2 && !ms.includes(m)) ms.unshift(m);
  }
  ms = [...new Set(ms)].sort((a, b) => a - b);
  return ms.slice(-3);
}

/** The band's bass line: its lowest note under `riffLow` at each onset, held at least `bassMinDur`. */
export function bassLine(band: Note[]): Note[] {
  const low: Note[] = [];
  for (const n of sortNotes(band.filter((x) => x.midi < COVER.riffLow))) {
    const last = low[low.length - 1];
    if (last && n.start - last.start < 0.04) {
      if (n.midi < last.midi) low[low.length - 1] = n;
    } else low.push(n);
  }
  return low.filter((n) => n.dur >= COVER.bassMinDur);
}

interface Strike {
  t: number;
  ms: number[];
  dur: number;
  vel: number;
}

/**
 * The cover's left hand: each chord window's pattern (LeftHandPlan.pattern), the band's riff where it
 * has one. `band`: the band's notes (its strikes give the groove and the loudness).
 */
export function coverLeftHand(chords: (Chord | null)[], tempo: TempoInfo, band: Note[], plan: LeftHandPlan): Note[] {
  const out: Note[] = [];
  const strikes = bandStrikes(band);
  const times = strikes.map((x) => x.t);
  const lo = (t: number) => {
    let a = 0;
    let b = times.length;
    while (a < b) {
      const m = (a + b) >> 1;
      if (times[m] < t) a = m + 1;
      else b = m;
    }
    return a;
  };
  const P = plan.pattern;
  // Auto plays the band's own bass line wherever it moves (a riff heard once counts); the other styles only its repeated riffs
  const riffs = COVER.riffBass ? riffWindows(chords, band, tempo, P === 'groove' ? COVER.autoBassLine : COVER.riffMinRepeats) : new Map<number, Note[]>();
  // the 8th (or quarter) grid of each window, and where (how loud) the band strikes on it
  const grid = chords.map((c) => {
    if (!c) return null;
    const period = beatPeriodAt(tempo.beats, c.start, tempo.bpm);
    const eighths = (tempo.beatUnit ?? 4) !== 8 && 2 / period <= COVER.maxEighthsPerSecond;
    const step = eighths ? period / 2 : period;
    const steps = Math.max(1, Math.round((c.end - c.start) / step));
    const dt = (c.end - c.start) / steps;
    const k0 = lo(c.start - dt / 2);
    const k1 = lo(c.end - dt / 2);
    const hitVel = new Array<number>(steps).fill(-1);
    let sum = 0;
    for (let k = k0; k < k1; k++) {
      const i = Math.min(steps - 1, Math.max(0, Math.round((strikes[k].t - c.start) / dt)));
      hitVel[i] = Math.max(hitVel[i], strikes[k].vel);
      sum += strikes[k].vel;
    }
    return { period, eighths, steps, dt, hitVel, mean: k1 > k0 ? sum / (k1 - k0) : 0.6 };
  });
  // repeats strike the same steps: a step is struck when the band strikes it in at least half the repeats
  if (plan.group) {
    const votes = new Map<number, { n: number; hits: number[]; vel: number[] }>();
    plan.group.forEach((g, i) => {
      const gr = grid[i];
      if (g < 0 || !gr || riffs.has(i)) return;
      let v = votes.get(g);
      if (!v) votes.set(g, (v = { n: 0, hits: [], vel: [] }));
      v.n++;
      gr.hitVel.forEach((x, s) => {
        v!.hits[s] = (v!.hits[s] ?? 0) + (x >= 0 ? 1 : 0);
        v!.vel[s] = (v!.vel[s] ?? 0) + (x >= 0 ? x : 0);
      });
    });
    plan.group.forEach((g, i) => {
      const gr = grid[i];
      const v = g >= 0 ? votes.get(g) : undefined;
      if (!gr || !v || v.n < 2) return;
      gr.hitVel = gr.hitVel.map((_, s) => ((v.hits[s] ?? 0) * 2 >= v.n ? (v.vel[s] ?? 0) / Math.max(1, v.hits[s] ?? 0) : -1));
    });
  }
  let bass = -1;
  let prev: Chord | null = null;
  let phase = 0;
  const ceilingAt = plan.ceiling ?? (() => 128);
  /** `keepLowest`: the strike's first note is the bass (never moved); other notes over the ceiling go down by octaves while they stay above the bass, else they go */
  /** the bass note last struck (a new bass note lets it go) */
  let ringing: Note | null = null;
  const emit = (st: Strike, keepLowest = true) => {
    const ceil = ceilingAt(st.t + 0.02);
    const placed: number[] = [];
    st.ms.forEach((m0, j) => {
      let m = m0;
      const isBass = j === 0 && keepLowest;
      if (!isBass) {
        while (m >= ceil && m - 12 > bass + 2) m -= 12;
        if (m >= ceil || placed.includes(m)) return;
      } else if (ringing && ringing.start + ringing.dur > st.t) ringing.dur = Math.max(0.05, st.t - ringing.start - 0.01);
      placed.push(m);
      const n: Note = { id: newNoteId(), midi: m, start: st.t, dur: Math.max(0.06, st.dur), vel: Math.min(1, Math.max(0.2, st.vel)), hand: 'L' };
      out.push(n);
      if (isBass) ringing = n;
    });
  };
  /** the band's bass note sounding at t (COVER.followBass), in the bass range nearest the current one */
  const low = COVER.followBass ? bassLine(band) : [];
  const lowStarts = low.map((n) => n.start);
  const bandBassAt = (t: number): { midi: number; start: number } | null => {
    let a = 0;
    let b = lowStarts.length;
    while (a < b) {
      const m = (a + b) >> 1;
      if (lowStarts[m] <= t + 0.06) a = m + 1;
      else b = m;
    }
    // the lowest band bass note sounding (the newest one when two are equally low)
    let n: Note | null = null;
    for (let k = a - 1; k >= 0 && low[k].start > t - 6; k--) if (low[k].start + low[k].dur > t + 0.08 && (!n || low[k].midi < n.midi)) n = low[k];
    if (!n) return null;
    const pc = n.midi % 12;
    const target = bass >= 0 ? bass : (COVER.bassLow + COVER.bassHigh) / 2;
    let best = -1;
    for (let m = COVER.bassLow; m <= COVER.bassHigh; m++) if (m % 12 === pc && (best < 0 || Math.abs(m - target) < Math.abs(best - target))) best = m;
    return { midi: best, start: n.start };
  };
  for (let ci = 0; ci < chords.length; ci++) {
    const c = chords[ci];
    const gr = grid[ci];
    if (!c || !gr) {
      prev = null;
      continue;
    }
    const boost = plan.boost?.[ci] ?? 0;
    const riff = riffs.get(ci);
    if (riff) {
      // the band's figure, moved by whole octaves so its first note sits nearest the last bass note
      const target = bass >= 0 ? bass : (COVER.bassLow + COVER.bassHigh) / 2;
      let shift = 0;
      for (let o = -48; o <= 48; o += 12) if (Math.abs(riff[0].midi + o - target) < Math.abs(riff[0].midi + shift - target)) shift = o;
      riff.forEach((n, j) => {
        const end = j + 1 < riff.length ? riff[j + 1].start : c.end;
        out.push({ id: newNoteId(), midi: n.midi + shift, start: n.start, dur: Math.max(0.06, Math.min(n.dur, end - n.start) * 0.95), vel: Math.min(1, Math.max(0.25, 0.3 + 0.5 * n.vel + (j === 0 ? 0.08 : 0) + boost)), hand: 'L' });
      });
      const f = riff[0];
      if (COVER.bassOctave && (f.midi - c.root + 120) % 12 === 0) {
        const ring = Math.max(Math.min(f.dur, (riff[1]?.start ?? c.end) - f.start), (c.end - c.start) * COVER.lhRootRing);
        const m = f.midi + shift + 12;
        if (m < ceilingAt(f.start + 0.02)) out.push({ id: newNoteId(), midi: m, start: f.start, dur: ring * 0.95, vel: Math.min(1, Math.max(0.25, 0.3 + 0.5 * f.vel + boost)), hand: 'L' });
      }
      bass = riff[0].midi + shift;
      prev = null;
      phase = 0;
      continue;
    }
    const same = !!prev && prev.root === c.root && prev.third === c.third && prev.sus === c.sus && prev.seventh === c.seventh && bassPc(prev) === bassPc(c) && Math.abs(prev.end - c.start) < 0.05;
    if (!same) {
      // the bass note nearest the previous one inside the bass range
      let best = -1;
      const target = bass >= 0 ? bass : (COVER.bassLow + COVER.bassHigh) / 2;
      for (let m = COVER.bassLow; m <= COVER.bassHigh; m++) if (m % 12 === bassPc(c) && (best < 0 || Math.abs(m - target) < Math.abs(best - target))) best = m;
      bass = best;
      phase = 0;
    }
    prev = c;
    const fuller = !!plan.fuller?.[ci];
    const octaveHere = COVER.bassOctave && (!same || fuller);
    const { period, steps, dt, hitVel, mean } = gr;
    // the tenth only where the pedal holds the bass (Ballad); the other patterns stay within a hand's reach of the ringing bass
    const reach = P === 'ballad' ? 16 : COVER.lhReach;
    /** the chord's notes over the bass actually played (the band's bass note can differ from the chord's) */
    const voicing = (b: number) => lhVoicing(b % 12 === bassPc(c) ? c : { ...c, bass: b % 12 }, b, reach);
    const bassAt = (t: number) => bandBassAt(t)?.midi ?? bass;
    const vel = (band: number, accent: number, soft = 0) => 0.3 + 0.5 * band + accent + boost - soft;
    if (P === 'groove' || P === 'ballad') {
      // a held chord (or a band without notes here) flows on every step; else the band's groove
      const every = P === 'ballad' || COVER.lhRhythm === 'grid' || hitVel.filter((x) => x >= 0).length < Math.min(3, steps);
      let cur = bass;
      let shape = [0, 1, 2, 3, 2, 1].map((i) => voicing(cur)[i]);
      const on: number[] = [];
      for (let i = 0; i < steps; i++) if (i === 0 || every || hitVel[i] >= 0) on.push(i);
      for (let j = 0; j < on.length; j++, phase++) {
        const i = on[j];
        const next = j + 1 < on.length ? on[j + 1] : steps;
        const b = P === 'ballad' ? mean : hitVel[i] >= 0 ? hitVel[i] : mean;
        const accent = i === 0 ? 0.08 : 0;
        const ve = P === 'ballad' ? 0.32 + 0.36 * b + (i === 0 ? 0.06 : 0) + boost : vel(b, accent);
        const t = c.start + i * dt;
        // the bass rings through the window (until the next bass note), like a held pedal under the figure
        const ring = i === 0 ? Math.max(next, Math.round(steps * COVER.lhRootRing)) : next;
        let isBass = phase % shape.length === 0;
        // the band's own bass: on the pattern's bass note, and wherever the band's bass moves
        const bb = bandBassAt(t);
        if (bb && (isBass || (bb.start > t - dt / 2 - 0.02 && bb.midi !== cur))) {
          isBass = true;
          if (bb.midi !== cur) {
            cur = bb.midi;
            shape = [0, 1, 2, 3, 2, 1].map((x) => voicing(cur)[x]);
            phase = 0;
          }
        }
        const m = isBass ? cur : shape[phase % shape.length];
        const ringBass = isBass ? Math.max(ring, Math.round(steps * COVER.lhRootRing)) : ring;
        emit({ t, ms: [m], dur: (ringBass - i) * dt * 0.95, vel: ve }, isBass);
        if (i === 0 && octaveHere && isBass) emit({ t, ms: [m + 12], dur: (next - i) * dt * 0.95, vel: ve - 0.08 }, false);
      }
      continue;
    }
    const beats = Math.max(1, Math.round((c.end - c.start) / period));
    const bt = (c.end - c.start) / beats;
    if (P === 'pop') {
      for (let k = 0; k < beats; k++) {
        const t = c.start + k * bt;
        const i = Math.min(steps - 1, Math.round((t - c.start) / dt));
        const b = hitVel[i] >= 0 ? hitVel[i] : mean;
        const bm = bassAt(t);
        if (gr.eighths) {
          // bass on the beat (in octaves on the first), a short chord on the "and"
          emit({ t, ms: k === 0 || fuller ? [bm, bm + 12] : [bm], dur: bt * 0.45, vel: vel(b, k === 0 ? 0.08 : 0.02) });
          emit({ t: t + bt / 2, ms: stabVoicing(c, bm), dur: bt * 0.3, vel: vel(b, 0, 0.12) }, false);
        } else if (k % 2 === 0) emit({ t, ms: [bm, bm + 12], dur: bt * 0.9, vel: vel(b, 0.08) });
        else emit({ t, ms: stabVoicing(c, bm), dur: bt * 0.5, vel: vel(b, 0, 0.1) }, false);
      }
      continue;
    }
    if (P === 'energetic') {
      for (let i = 0; i < steps; i++) {
        const t = c.start + i * dt;
        const onBeat = !gr.eighths || i % 2 === 0;
        const b = hitVel[i] >= 0 ? hitVel[i] : mean;
        const bm = bassAt(t);
        emit({ t, ms: [bm, bm + 12], dur: dt * 0.8, vel: vel(b, i === 0 ? 0.12 : onBeat ? 0.06 : -0.04) });
      }
      continue;
    }
    // waltz: the bass on the first beat, short chords on the others
    let bm = bass;
    for (let k = 0; k < beats; k++) {
      const t = c.start + k * bt;
      const i = Math.min(steps - 1, Math.round((t - c.start) / dt));
      const b = hitVel[i] >= 0 ? hitVel[i] : mean;
      if (k === 0) {
        bm = bassAt(t);
        emit({ t, ms: octaveHere && fuller ? [bm, bm + 12] : [bm], dur: bt * 0.95, vel: vel(b, 0.08) });
      } else emit({ t, ms: stabVoicing(c, bm), dur: bt * 0.6, vel: vel(b, 0, 0.12) }, false);
    }
  }
  return out;
}

/**
 * Short right-hand chords (stabs) on the chosen beats (`onBeat(beatInBar)`, 0 = beat 1) of the chords
 * flagged in `which`: up to two chord tones under the right hand's top note there, a third to an
 * octave below it, above the left hand. Where the right hand already strikes a chord, or nothing
 * sounds in it, there's no stab.
 */
export function rightHandStabs(rh: Note[], left: Note[], chords: (Chord | null)[], tempo: TempoInfo, onBeat: (beatInBar: number) => boolean, which: (ci: number) => boolean = () => true): Note[] {
  const r = sortNotes(rh);
  const l = sortNotes(left);
  const out: Note[] = [];
  const bpb = Math.max(1, tempo.beatsPerBar);
  chords.forEach((c, ci) => {
    if (!c || !which(ci)) return;
    const pcs = chordPcs(c);
    const b0 = Math.ceil(timeToBeat(tempo.beats, c.start, tempo.bpm) - 0.05);
    const b1 = timeToBeat(tempo.beats, c.end, tempo.bpm) - 0.05;
    for (let b = b0; b < b1; b++) {
      const inBar = (((b - tempo.downbeatIndex) % bpb) + bpb) % bpb;
      if (!onBeat(inBar)) continue;
      const t = c.start + (b - timeToBeat(tempo.beats, c.start, tempo.bpm)) * beatPeriodAt(tempo.beats, c.start, tempo.bpm);
      const period = beatPeriodAt(tempo.beats, t, tempo.bpm);
      const struck = r.filter((n) => Math.abs(n.start - t) < 0.06);
      if (struck.length >= 2) continue;
      const sounding = r.filter((n) => n.start <= t + 0.06 && n.start + n.dur > t + 0.03);
      if (!sounding.length) continue;
      const top = sounding.reduce((a, x) => (x.midi > a.midi ? x : a));
      let lhTop = -1;
      for (const n of l) {
        if (n.start > t + 0.03) break;
        if (n.start + n.dur > t + 0.03) lhTop = Math.max(lhTop, n.midi);
      }
      const floor = Math.max(COVER.toneFloor - 5, lhTop + 2);
      const picked: number[] = [];
      for (let m = top.midi - 3; m >= Math.max(floor, top.midi - 12) && picked.length < 2; m--) {
        if (!pcs.includes(m % 12)) continue;
        if ([...picked, ...sounding.map((x) => x.midi)].some((p) => Math.abs(p - m) < 3)) continue;
        picked.push(m);
      }
      const vel = Math.max(0.25, top.vel - 0.14);
      for (const m of picked) out.push({ id: newNoteId(), midi: m, start: Math.max(0, t), dur: Math.max(0.08, Math.min(period * 0.35, top.start + top.dur - t)), vel, hand: 'R' });
    }
  });
  return out;
}
