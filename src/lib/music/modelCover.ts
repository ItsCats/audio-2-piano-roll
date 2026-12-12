/**
 * The piano cover of a song from the band cover model ("Full song" with the band model; TranscriptionInfo.bandModel
 * `cover`). The model was trained to write a playable piano cover, so its notes ARE the cover (Hard): no Cover v2
 * re-arranging. What is done to them:
 *
 *  1. The hand limits of every band song's Hard (difficulty.ts handLimits: reach of a ninth and at most five notes
 *     per hand struck or held, inner and doubled notes dropped first).
 *  2. With a sung line (role 'melody', from the separated vocal stem): the sung tune on top of the right hand,
 *     moved by whole phrases into the right hand's register (melody.ts rightHandShifts). The model's right-hand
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
import type { CoverStyle, Note, TempoInfo } from './types';
import { sortNotes, songDuration } from './cleanup';
import { COVER, chordWindowBeats, chordsFromProfiles, dropUnderLeft, rightHandCeiling, songKey, windowKeys, windowProfiles, windowsPerBar } from './cover';
import { refineChords, smoothChords } from './coverChords';
import { coverSections, voteProfiles } from './coverSections';
import { coverLeftHand, patternOf, rightHandStabs } from './coverStyles';
import { rightHandShifts } from './melody';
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
  underGap: 0.1,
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
  const shifts = MODEL_COVER.shiftSung ? rightHandShifts(sung, left, { low: MODEL_COVER.sungLow, clearance: MODEL_COVER.sungClearance }) : new Map<Note, number>();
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
  let notes = sungOnTop(handLimits(base.map(copy)));
  if (style !== 'auto') notes = styledCover(notes, tempo, duration, style);
  notes = limitHeldSpan(limitHeldSpan(notes, 'R', MODEL_COVER.rhSpan), 'L', MODEL_COVER.lhSpan);
  return sortNotes(notes);
}
