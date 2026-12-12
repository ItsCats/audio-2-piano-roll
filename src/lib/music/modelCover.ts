/**
 * The piano cover of a song from the band cover model ("Full song" with the band model; TranscriptionInfo.bandModel
 * `cover`). The model was trained to write a playable piano cover, so its notes ARE the cover (Hard): no Cover v2
 * re-arranging. What is done to them:
 *
 *  0. The model's clicks go (notes shorter than MODEL_COVER.minNote), and the sung line is cleaned (cleanSungLine:
 *     half-step slips out of the key moved to the key note the model plays, slides and wobbles joined, onsets on the
 *     16th grid).
 *  1. The hand limits of every band song's Hard (difficulty.ts handLimits: reach of a ninth and at most five notes
 *     per hand struck or held, inner and doubled notes dropped first).
 *  2. With a sung line (role 'melody', from the separated vocal stem): the sung tune on top of the right hand,
 *     moved by whole phrases to the octave where the model plays it, else near C5-D5 (sungShifts). The model's right-hand
 *     notes that clash with the sung note sounding at their start (within MODEL_COVER.clash semitones) go; those
 *     above it move down by octaves under it (or go); those still held above a new sung note are let go there; and
 *     the notes under a sung note play softer than it. Where nobody sings, the model's right hand is kept as it is.
 *  3. A cover style other than Auto: the model's right hand over the style's left-hand pattern (coverStyles.ts) on
 *     the chords found in the model's notes, as Cover v2 finds them. Auto is the model's own left hand.
 *  4. The stretch limit (limitHeldSpan): the playability pass above limits the notes struck together; this one also
 *     counts the notes still held. The right hand stays within an octave of its top note (the tune) across every
 *     note sounding, the left hand within MODEL_COVER.lhSpan of its bass. Held inner notes are let go early, struck
 *     ones move an octave toward the top (right hand) or go; right-hand notes still held above a new strike's top
 *     are let go there (MODEL_COVER.releaseHeld), so the tune is on top. Sung notes and the bass are never touched.
 *
 * Easy and Medium are made from this cover (difficulty.ts coverEasy / coverMedium), as for Cover v2, except that the
 * model's strikes under a sung note still held are fills, not the tune (difficulty.ts tuneStrikes): Easy and Medium
 * hold the singer's note there. (Dropping those fills from Hard too gave Easy the same singer score on the odd half
 * of the sung test mixes, but cost Hard notes on band songs where an instrument was taken for singing.)
 */
import type { CoverStyle, KeyInfo, Note, TempoInfo } from './types';
import { sortNotes, songDuration } from './cleanup';
import { COVER, chordWindowBeats, chordsFromProfiles, dropUnderLeft, rightHandCeiling, songKey, windowKeys, windowProfiles, windowsPerBar } from './cover';
import { refineChords, smoothChords } from './coverChords';
import { coverSections, voteProfiles } from './coverSections';
import { coverLeftHand, patternOf, rightHandStabs } from './coverStyles';
import { phrases, rightHandShifts } from './melody';
import { quantizeNotes } from './quantize';
import { LEVEL_OPTIONS, playabilityPass } from './playability';

export const MODEL_COVER = {
  /** widest the right hand reaches across every note sounding (semitones): an octave */
  rhSpan: 12,
  /** widest the left hand reaches across every note sounding (a ninth, Hard's reach for band songs) */
  lhSpan: 14,
  /** onsets this close (s) are one strike */
  strike: 0.04,
  /**
   * The sung line moves by whole octaves into the right hand's register (melody.ts rightHandShifts): its median
   * into [sungLow, E5] (a low voice up an octave, a high one where it is sung), a phrase further up only where it
   * would reach down into the left hand (clearance `sungClearance` semitones).
   */
  shiftSung: true,
  sungLow: 60,
  sungClearance: 0,
  /** the model's right-hand notes this close (semitones) to the sung note sounding at their start go */
  clash: 2,
  /** the model's notes under a sung note play at least this much softer than it (velocity 0..1) */
  underGap: 0.15,
  /**
   * The model's notes shorter than this (s) are dropped before the cover is made (sung notes never): a note whose
   * onset fired but whose frames did not hold is a click when played (about 1 in 7 of the model's notes on a real
   * sung song). 0 keeps them (the C1 behavior).
   */
  minNote: 0.05,
  /**
   * The sung line's octave, phrase by phrase (sungShifts): the octave where the model plays the same notes, and
   * else the one nearest `sungCenter`, a whole octave away costing `sungOctaveCost` semitones-of-distance/4. On a
   * real sung song the singer came out around D4 while the model played the tune around D5 and the intro sat
   * around G5: kept at D4, the right hand fell into the left hand's range. Off: rightHandShifts (the C1 behavior).
   */
  sungByModel: true,
  sungCenter: 74,
  sungHigh: 86,
  sungOctaveCost: 2,
  sungAgree: 4,
  /**
   * The sung line cleaned before it goes on top (cleanSungLine): a note outside the key moves a half step to the
   * key note the model plays there, a short note (under `fragment` s) next to a note at most `slide` semitones away
   * joins it (slides and wobbles read as notes), and the onsets snap to the 16th grid. Off: the line as detected.
   */
  cleanSung: true,
  fragment: 0.12,
  slide: 2,
  /**
   * Where nobody sings, a right-hand note still held above a new strike's top note is let go there, so the strike's
   * top (the tune) is on top (limitHeldSpan). Band test songs, website path, Hard: tune on top +0.03 on the odd half
   * and +0.04 on the even half, nothing else changed; on a real song with a hand-made cover, tune on top +0.08 and
   * chord tones -0.007 (held notes shorter). Off: a held top note stays the hand's anchor (the C1 behavior).
   */
  releaseHeld: true,
};

const copy = (n: Note): Note => ({ ...n });
const isSung = (n: Note) => n.role === 'melody';

/** Time-sorted strikes (onsets within MODEL_COVER.strike of the strike's first note). */
function strikesOf(notes: Note[]): Note[][] {
  const out: Note[][] = [];
  for (const n of sortNotes(notes)) {
    const last = out[out.length - 1];
    if (last && n.start - last[0].start < MODEL_COVER.strike) last.push(n);
    else out.push([n]);
  }
  return out;
}

/** The notes of a start-sorted list that overlap [a, b) by more than `slack` s. */
function overlapping(sorted: Note[], maxDur: number, a: number, b: number, slack = 0.03): Note[] {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (sorted[m].start < b) lo = m + 1;
    else hi = m;
  }
  const out: Note[] = [];
  for (let i = lo - 1; i >= 0 && sorted[i].start >= a - maxDur - 1; i--) if (sorted[i].start + sorted[i].dur > a + slack) out.push(sorted[i]);
  return out;
}

const pc = (m: number) => ((m % 12) + 12) % 12;

/** The pitch classes of a key's scale: major, or natural minor plus its raised 7th. */
function scaleOf(key: KeyInfo): Set<number> {
  const steps = key.mode === 'major' ? [0, 2, 4, 5, 7, 9, 11] : [0, 2, 3, 5, 7, 8, 10, 11];
  return new Set(steps.map((x) => (key.tonic + x) % 12));
}

/** Weighted (by duration) quantile of the notes' pitches. */
function pitchQuantile(ns: Note[], q: number): number {
  const s = [...ns].sort((a, b) => a.midi - b.midi);
  const total = s.reduce((a, n) => a + Math.max(0.01, n.dur), 0);
  let acc = 0;
  for (const n of s) {
    acc += Math.max(0.01, n.dur);
    if (acc >= total * q - 1e-9) return n.midi;
  }
  return s[s.length - 1]?.midi ?? 0;
}

/**
 * The sung line's octave shift, phrase by phrase (see MODEL_COVER.sungByModel). Per phrase (notes closer than 1 s),
 * each whole-octave shift k with the phrase's median inside [sungLow, sungHigh] and its low notes above the left
 * hand costs |median + k - sungCenter| / 4 + sungOctaveCost per octave moved, minus sungAgree x the share of its notes
 * the model plays at exactly that pitch (a note of the model's right hand starting within 0.12 s or sounding there).
 * The cheapest wins (ties: the smaller move). Without any allowed shift, rightHandShifts decides.
 */
export function sungShifts(line: Note[], modelRight: Note[], left: Note[]): Map<Note, number> {
  const o = MODEL_COVER;
  const out = new Map<Note, number>();
  const fallback = rightHandShifts(line, left, { low: o.sungLow, clearance: o.sungClearance });
  const right = sortNotes(modelRight);
  const rightMax = right.reduce((m, n) => Math.max(m, n.dur), 0);
  const lh = sortNotes(left);
  const lhMax = lh.reduce((m, n) => Math.max(m, n.dur), 0);
  for (const ph of phrases(line, 1)) {
    const t0 = ph[0].start;
    const t1 = Math.max(...ph.map((n) => n.start + n.dur));
    const med = pitchQuantile(ph, 0.5);
    const low = pitchQuantile(ph, 0.1);
    const lhNotes = overlapping(lh, lhMax, t0, t1, 0);
    const lhTop = lhNotes.length ? pitchQuantile(lhNotes, 0.9) : -Infinity;
    const heard = ph.map((n) => overlapping(right, rightMax, n.start - 0.12, n.start + 0.12, 0).map((r) => r.midi));
    let best = Infinity;
    let shift: number | undefined;
    for (const k of [0, 12, -12, 24, -24, 36]) {
      const m = med + k;
      if (m < o.sungLow || m > o.sungHigh || low + k <= lhTop) continue;
      const agree = heard.filter((h, i) => h.includes(ph[i].midi + k)).length / ph.length;
      const cost = Math.abs(m - o.sungCenter) / 4 + (o.sungOctaveCost * Math.abs(k)) / 12 - o.sungAgree * agree;
      if (cost < best - 1e-9) [best, shift] = [cost, k];
    }
    for (const n of ph) out.set(n, shift ?? fallback.get(n) ?? 0);
  }
  return out;
}

/**
 * The sung line cleaned before it goes on top (see MODEL_COVER.cleanSung). `others`: the model's notes (any hand),
 * the evidence for a half-step fix. Returns new notes (the same ids), time-sorted.
 */
export function cleanSungLine(sung: Note[], others: Note[], tempo: TempoInfo | undefined, key: KeyInfo | undefined): Note[] {
  const o = MODEL_COVER;
  let line = sortNotes(sung).map(copy);
  // 1. a note outside the key: a half step to the key note the model plays at its start
  if (key) {
    const scale = scaleOf(key);
    const by = sortNotes(others);
    const byMax = by.reduce((m, n) => Math.max(m, n.dur), 0);
    for (const n of line) {
      if (scale.has(pc(n.midi))) continue;
      const pcs = overlapping(by, byMax, n.start - 0.05, n.start + Math.min(n.dur, 0.25), 0.02).map((x) => pc(x.midi));
      const fits = [n.midi - 1, n.midi + 1].filter((m) => scale.has(pc(m)) && pcs.includes(pc(m)));
      if (fits.length === 1) n.midi = fits[0];
    }
  }
  // 2. short notes next to a near one join it (twice: a slide can be two short notes)
  for (let pass = 0; pass < 2; pass++) {
    const out: Note[] = [];
    for (let i = 0; i < line.length; i++) {
      const n = line[i];
      const next = line[i + 1];
      const prev = out[out.length - 1];
      if (n.dur < o.fragment) {
        if (next && next.start - (n.start + n.dur) < 0.06 && Math.abs(next.midi - n.midi) <= o.slide && next.dur > n.dur) {
          next.dur = next.start + next.dur - n.start;
          next.start = n.start;
          continue;
        }
        if (prev && n.start - (prev.start + prev.dur) < 0.06 && Math.abs(prev.midi - n.midi) <= o.slide && prev.dur > n.dur) {
          prev.dur = Math.max(prev.dur, n.start + n.dur - prev.start);
          continue;
        }
      }
      out.push(n);
    }
    line = out;
  }
  // 3. onsets on the 16th grid (triplets kept), each note ending before the next
  if (tempo?.beats && tempo.beats.length >= 2) {
    line = sortNotes(quantizeNotes(line, tempo, { subdivision: 4, strength: 1, quantizeDurations: false, window: 0.45, triplets: true }));
    for (let i = 0; i + 1 < line.length; i++) {
      const gap = line[i + 1].start - line[i].start;
      if (line[i].dur > gap - 0.02) line[i] = { ...line[i], dur: Math.max(0.06, gap - 0.02) };
    }
  }
  return line;
}

/** Hard's hand limits for a band song (difficulty.ts playableBand). */
function handLimits(notes: Note[]): Note[] {
  return sortNotes(playabilityPass(notes, { ...LEVEL_OPTIONS.hard, trimShort: true, trimLong: true, drop: true }).notes);
}

/**
 * The sung line on top of the right hand (see the file comment, step 2). Notes without a sung line come back as
 * copies, unchanged.
 */
export function sungOnTop(notes: Note[]): Note[] {
  const sung = sortNotes(notes.filter(isSung));
  if (!sung.length) return notes.map(copy);
  const left = sortNotes(notes.filter((n) => n.hand === 'L' && !isSung(n)).map(copy));
  const modelRight = notes.filter((n) => n.hand === 'R' && !isSung(n));
  const shifts = !MODEL_COVER.shiftSung
    ? new Map<Note, number>()
    : MODEL_COVER.sungByModel
      ? sungShifts(sung, modelRight, left)
      : rightHandShifts(sung, left, { low: MODEL_COVER.sungLow, clearance: MODEL_COVER.sungClearance });
  const line = sung.map((n) => ({ ...n, midi: Math.min(108, n.midi + (shifts.get(n) ?? 0)), hand: 'R' as const }));
  const lineMax = Math.max(...line.map((n) => n.dur));
  const leftMax = left.length ? Math.max(...left.map((n) => n.dur)) : 0;
  const lhTopAt = (t: number) => overlapping(left, leftMax, t, t + 0.001, 0).reduce((m, n) => Math.max(m, n.midi), -1);
  const kept: Note[] = [];
  for (const n of sortNotes(notes.filter((x) => x.hand === 'R' && !isSung(x)))) {
    const tops = overlapping(line, lineMax, n.start + 0.01, n.start + Math.min(n.dur, 0.25));
    if (!tops.length) {
      kept.push(copy(n));
      continue;
    }
    if (tops.some((s) => Math.abs(s.midi - n.midi) <= MODEL_COVER.clash)) continue;
    const ceil = Math.min(...tops.map((s) => s.midi));
    let m = n.midi;
    while (m > ceil - 3) m -= 12;
    if (m <= lhTopAt(n.start + 0.02)) continue;
    if (tops.some((s) => Math.abs(s.midi - m) <= MODEL_COVER.clash)) continue;
    if (kept.some((k) => k.midi === m && Math.abs(k.start - n.start) < MODEL_COVER.strike)) continue;
    const loud = Math.max(...tops.map((s) => s.vel));
    kept.push({ ...n, midi: m, vel: Math.max(0.2, Math.min(n.vel, loud - MODEL_COVER.underGap)) });
  }
  // the model's notes still held into a sung note at or above it (or a clash away) are let go there
  const byStart = sortNotes(kept);
  const keptMax = kept.reduce((m, n) => Math.max(m, n.dur), 0);
  for (const s of line) {
    for (const k of overlapping(byStart, keptMax, s.start + 0.03, s.start + 0.031, 0)) {
      if (k.start < s.start - MODEL_COVER.strike && k.midi > s.midi - 3) k.dur = Math.max(0.03, Math.min(k.dur, s.start - k.start - 0.01));
    }
  }
  return sortNotes([...left, ...line, ...kept]);
}

/**
 * Each hand within reach across every note it holds (see the file comment, step 4). At each strike the hand's
 * anchor is its outer note: the right hand's top (a sung note sounding, else the strike's top note; with
 * MODEL_COVER.releaseHeld off, also a tune note still held above it), the left hand's bottom (the strike's lowest
 * note, or a bass note still held under it). Notes further than `span` from the anchor, and held notes outside it
 * (above the tune, under the bass), are let go there when held; struck ones move by octaves toward the anchor
 * (right hand) or go.
 * Sung notes are never changed. Returns new note objects for the hand, the other hand's notes as they were.
 */
export function limitHeldSpan(notes: Note[], hand: 'L' | 'R', span: number): Note[] {
  const up = hand === 'R';
  const mine = sortNotes(notes.filter((n) => n.hand === hand).map(copy));
  const outer = new Set<Note>();
  const kept: Note[] = [];
  let sounding: Note[] = [];
  for (const strike of strikesOf(mine)) {
    const t = strike[0].start;
    sounding = sounding.filter((h) => h.start + h.dur > t + 0.03);
    const edge = strike.reduce((a, b) => ((up ? b.midi > a.midi : b.midi < a.midi) ? b : a));
    const sungNow = [...strike, ...sounding].filter(isSung);
    let anchor = edge.midi;
    if (sungNow.length) anchor = up ? Math.max(...sungNow.map((n) => n.midi)) : Math.min(...sungNow.map((n) => n.midi));
    else if (!up || !MODEL_COVER.releaseHeld) for (const h of sounding) if (outer.has(h) && (up ? h.midi > anchor : h.midi < anchor)) anchor = h.midi;
    const lo = up ? anchor - span : anchor;
    const hi = up ? anchor : anchor + span;
    const inside = (m: number) => m >= lo && m <= hi;
    for (const h of [...sounding]) {
      if (isSung(h) || inside(h.midi)) continue;
      h.dur = Math.max(0.03, Math.min(h.dur, t - h.start - 0.01));
      sounding.splice(sounding.indexOf(h), 1);
    }
    const placed: Note[] = [];
    const taken = (m: number) => placed.some((p) => p.midi === m) || sounding.some((p) => p.midi === m);
    // the anchor side first, so a moved note never takes the place of one that is already there
    for (const n of [...strike].sort((a, b) => (up ? b.midi - a.midi : a.midi - b.midi))) {
      if (isSung(n) || inside(n.midi)) {
        placed.push(n);
        continue;
      }
      if (!up) continue;
      let m = n.midi;
      while (m < lo) m += 12;
      while (m > hi) m -= 12;
      if (!inside(m) || m === anchor || taken(m)) continue;
      placed.push({ ...n, midi: m });
    }
    if (!placed.length) continue;
    const e = placed.reduce((a, b) => ((up ? b.midi > a.midi : b.midi < a.midi) ? b : a));
    outer.add(e);
    kept.push(...placed);
    sounding.push(...placed);
  }
  return [...notes.filter((n) => n.hand !== hand), ...kept];
}

/**
 * The model's right hand over a cover style's left-hand pattern (see the file comment, step 3): the chords found in
 * the cover's notes the way Cover v2 finds them (generateCover), the pattern under the right hand, right-hand notes
 * under the left hand's top dropped (not the tune), and Energetic's stabs.
 */
function styledCover(notes: Note[], tempo: TempoInfo, duration: number, style: CoverStyle): Note[] {
  const pattern = patternOf(style, tempo);
  const accomp = notes.filter((n) => !isSung(n));
  const end = duration > 0 ? duration : songDuration(notes);
  const wb = chordWindowBeats(tempo, end);
  const windows = wb.map(([s, e]) => [s, e] as [number, number]);
  const keys = COVER.keyChanges ? windowKeys(notes, windows, songKey(notes), windowsPerBar(tempo)) : songKey(notes);
  const own = windowProfiles(accomp, windows);
  const sec = coverSections(own, windows, wb.map((x) => x[2]), tempo, accomp);
  const profiles = COVER.voteRepeats ? voteProfiles(own, sec.group) : own;
  const chords = refineChords(smoothChords(chordsFromProfiles(profiles, windows, keys), profiles, keys), profiles, keys);
  const rh = notes.filter((n) => n.hand === 'R');
  const tune = new Set<number>();
  for (const s of strikesOf(rh)) tune.add(s.reduce((a, b) => (b.midi > a.midi ? b : a)).id);
  for (const n of rh) if (isSung(n)) tune.add(n.id);
  const left = coverLeftHand(chords, tempo, accomp, { pattern, group: sec.group, ceiling: rightHandCeiling(rh, tune) });
  const right = dropUnderLeft(rh, left, tune);
  const stabs = pattern === 'energetic' ? rightHandStabs(right, left, chords, tempo, (b) => tempo.beatsPerBar % 2 === 0 && b % 2 === 1) : [];
  return [...right, ...stabs, ...left];
}

/** The band cover model's song notes -> its piano cover (Hard), in `style` (absent / 'auto': the model's own). */
export function modelCover(base: Note[], tempo: TempoInfo, duration: number, style: CoverStyle = 'auto'): Note[] {
  if (!base.length) return [];
  let start = base.filter((n) => isSung(n) || n.dur >= MODEL_COVER.minNote).map(copy);
  if (MODEL_COVER.cleanSung && start.some(isSung)) {
    const others = start.filter((n) => !isSung(n));
    start = [...others, ...cleanSungLine(start.filter(isSung), others, tempo, songKey(others))];
  }
  let notes = sungOnTop(handLimits(start));
  if (style !== 'auto') notes = styledCover(notes, tempo, duration, style);
  notes = limitHeldSpan(limitHeldSpan(notes, 'R', MODEL_COVER.rhSpan), 'L', MODEL_COVER.lhSpan);
  return sortNotes(notes);
}
