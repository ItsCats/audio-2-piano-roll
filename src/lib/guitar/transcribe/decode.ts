/**
 * Model windows → probabilities → notes, for the guitar tab model: overlapping 5 s windows stitched with
 * a Hann taper, then notes extracted per string (onset peaks, the fret posterior, legato fret changes),
 * duplicates across strings dropped and split re-attacks merged.
 *
 * Ported to TypeScript from Guitab's browser version (docs/js/notes.js, commit b2537dc), itself a port of
 * guitab/inference.py (predict, extract_notes, drop_duplicates, merge_reattacks, DEFAULT_PARAMS) that
 * gives the same notes as the Python pipeline. Guitab: Copyright (c) 2026 Daniele Morotti, MIT License
 * (LICENSE-guitab.txt next to this file). Changes for Piano2Vision: TypeScript; the number of tab
 * classes is read from the model (21 = silent + frets 0..19, or 25 = frets 0..23) instead of fixed;
 * the open-string pitches come from the caller (standard tuning by default); a cancel check.
 *
 * Probabilities are frame-major: tab[(t * 6 + col) * C + cls], onset[t * 6 + col]. Column 0 is the low E
 * string (Guitab's STRINGS = [6, 5, 4, 3, 2, 1]); string numbers in the result are 1 = high e.
 */
import type { NoteBend } from './bends';
import type { NoteExpression } from './expression';
/** frames per second of the feature and the model's outputs (22.05 kHz, hop 256; equal to cqt.ts CQT_FPS, kept apart so this file needs no CQT constants) */
export const FPS = 22050 / 256;

/** Guitab's note-extraction settings (tuned on GuitarSet validation); a model's .json overrides some. */
export const DEFAULT_PARAMS = { onset: 0.6, frame: 0.6, min_frames: 3, legato: 8, orphan: false, fret_frames: 3, dedup: 4, reattack: 0.75 };
export type DecodeParams = typeof DEFAULT_PARAMS;

/** Output column order of the model heads: low E … high e (string numbers, 1 = high e). */
export const STRINGS = [6, 5, 4, 3, 2, 1];
/** Standard tuning by string number (1 = high e). */
export const OPEN_PITCH: Record<number, number> = { 6: 40, 5: 45, 4: 50, 3: 55, 2: 59, 1: 64 };

export const WINDOW = 432;
export const WINDOW_HOP = 288;

export interface RawGuitarNote {
  onset: number;
  offset: number;
  string: number;
  fret: number;
  pitch: number;
  score: number;
  /** added by the pitch rescue (rescue.ts), not by the normal extraction */
  rescued?: true;
  /**
   * Mean posterior of the chosen fret over the note (Guitab's fret_conf, which drop_duplicates uses and the
   * Python code then deletes): how sure the model is of the fret, the app's "check this note" cue.
   */
  fretConf?: number;
  /** a bend heard on the note (bends.ts) */
  bend?: NoteBend;
  /** how it was played (expression.ts) */
  how?: NoteExpression;
}

export interface TabProbs {
  tab: Float32Array;
  onset: Float32Array;
  frames: number;
  /** classes per string: silent + frets */
  classes: number;
  /** a model with a pitch-axis branch: frames × pitchBins (index k = MIDI 40 + k), for the pitch rescue */
  pitchOnset?: Float32Array;
  pitchFrame?: Float32Array;
  pitchBins?: number;
}

/** One model call's probabilities (the pitch outputs only from a model that has them). */
export interface WindowOut {
  tab: Float32Array;
  onset: Float32Array;
  classes: number;
  pitchOnset?: Float32Array;
  pitchFrame?: Float32Array;
  pitchBins?: number;
}

/** Python's round(): halves go to the even neighbour. */
export function roundHalfEven(x: number): number {
  const f = Math.floor(x);
  const d = x - f;
  if (d > 0.5) return f + 1;
  if (d < 0.5) return f;
  return f % 2 === 0 ? f : f + 1;
}

/** Window start frames for `frames` feature frames (inference.predict). */
export function windowStarts(frames: number, win = WINDOW, hop = WINDOW_HOP): number[] {
  const starts: number[] = [];
  for (let s = 0; s <= Math.max(frames - win, 0); s += hop) starts.push(s);
  if (starts[starts.length - 1] + win < frames) starts.push(frames - win);
  return starts;
}

/**
 * Overlapping windows (each weighted by a Hann taper) → probabilities. `runWindow` gets one window
 * (win × nBins, zero-padded past the end: the exported model has a fixed length) and resolves to its
 * probabilities, tab win × 6 × C and onset win × 6.
 */
export async function predict(
  feat: Float32Array,
  frames: number,
  nBins: number,
  runWindow: (x: Float32Array) => Promise<WindowOut>,
  progress: (done: number, total: number) => void = () => {},
  win = WINDOW,
  hop = WINDOW_HOP,
): Promise<TabProbs> {
  const starts = windowStarts(frames, win, hop);
  const taper = new Float32Array(win);
  for (let i = 0; i < win; i++) taper[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * (i + 1)) / (win + 1)) + 1e-3;
  let tab: Float32Array | null = null;
  let C = 0;
  const onset = new Float32Array(frames * 6);
  const weight = new Float32Array(frames);
  // the pitch outputs, stitched like the tab and onset ones
  let pon: Float32Array | null = null;
  let pfr: Float32Array | null = null;
  let K = 0;
  const x = new Float32Array(win * nBins);
  for (const [i, s] of starts.entries()) {
    const n = Math.min(win, frames - s);
    x.fill(0);
    x.set(feat.subarray(s * nBins, (s + n) * nBins));
    const out = await runWindow(x);
    if (!tab) {
      C = out.classes;
      tab = new Float32Array(frames * 6 * C);
      if (out.pitchOnset && out.pitchBins) {
        K = out.pitchBins;
        pon = new Float32Array(frames * K);
        if (out.pitchFrame) pfr = new Float32Array(frames * K);
      }
    }
    const W = 6 * C;
    for (let t = 0; t < n; t++) {
      const w = taper[t];
      const o = (s + t) * W;
      for (let j = 0; j < W; j++) tab[o + j] += out.tab[t * W + j] * w;
      for (let j = 0; j < 6; j++) onset[(s + t) * 6 + j] += out.onset[t * 6 + j] * w;
      if (pon && out.pitchOnset) for (let j = 0; j < K; j++) pon[(s + t) * K + j] += out.pitchOnset[t * K + j] * w;
      if (pfr && out.pitchFrame) for (let j = 0; j < K; j++) pfr[(s + t) * K + j] += out.pitchFrame[t * K + j] * w;
      weight[s + t] += w;
    }
    progress(i + 1, starts.length);
  }
  if (!tab) throw new Error('No audio to analyze.');
  const W = 6 * C;
  for (let t = 0; t < frames; t++) {
    for (let j = 0; j < W; j++) tab[t * W + j] /= weight[t];
    for (let j = 0; j < 6; j++) onset[t * 6 + j] /= weight[t];
    if (pon) for (let j = 0; j < K; j++) pon[t * K + j] /= weight[t];
    if (pfr) for (let j = 0; j < K; j++) pfr[t * K + j] /= weight[t];
  }
  return { tab, onset, frames, classes: C, ...(pon ? { pitchOnset: pon, pitchBins: K, ...(pfr ? { pitchFrame: pfr } : {}) } : {}) };
}

type WorkNote = RawGuitarNote;

const sortNotes = <T extends { onset: number; string: number }>(notes: T[]): T[] => notes.slice().sort((a, b) => a.onset - b.onset || a.string - b.string);

/** inference.extract_notes */
export function extractNotes(probs: TabProbs, params: Partial<DecodeParams> = {}, openPitch: Record<number, number> = OPEN_PITCH): RawGuitarNote[] {
  const { tab, onset, frames: T, classes: C } = probs;
  const p = { ...DEFAULT_PARAMS, ...params };
  // thresholds compared in 32-bit floats, as NumPy compares the float32 probabilities (a value exactly on
  // the threshold counts the same in both)
  p.onset = Math.fround(p.onset);
  p.frame = Math.fround(p.frame);
  const at = (t: number, col: number, cls: number) => tab[(t * 6 + col) * C + cls];
  let notes: WorkNote[] = [];
  for (let col = 0; col < 6; col++) {
    const string = STRINGS[col];
    const active = new Float64Array(T);
    const frets = new Int32Array(T);
    const o = new Float64Array(T);
    for (let t = 0; t < T; t++) {
      active[t] = 1 - at(t, col, 0);
      let best = 1;
      for (let c = 2; c < C; c++) if (at(t, col, c) > at(t, col, best)) best = c;
      frets[t] = best - 1;
      o[t] = onset[t * 6 + col];
    }
    const peakSet = new Set<number>();
    for (let t = 0; t < T; t++) {
      if (o[t] >= p.onset && o[t] >= o[Math.max(t - 1, 0)] && o[t] > o[Math.min(t + 1, T - 1)]) peakSet.add(t);
    }
    let t = 0;
    while (t < T) {
      let start: number | null = null;
      if (peakSet.has(t)) start = t;
      else if (p.orphan && active[t] > p.frame && (t === 0 || active[t - 1] <= p.frame)) {
        if (t + p.min_frames <= T) {
          let ok = true;
          for (let k = t; k < t + p.min_frames; k++) if (!(active[k] > p.frame)) ok = false;
          if (ok) start = t;
        }
      }
      if (start === null) {
        t += 1;
        continue;
      }
      const headEnd = Math.min(start + p.fret_frames, T);
      let fret = 0;
      let bestMean = -Infinity;
      for (let f = 0; f < C - 1; f++) {
        let s = 0;
        for (let k = start; k < headEnd; k++) s += at(k, col, f + 1);
        const mean = s / (headEnd - start);
        if (mean > bestMean) {
          bestMean = mean;
          fret = f;
        }
      }
      let end = start + 1;
      let changed = 0;
      while (end < T) {
        if (peakSet.has(end) || active[end] <= p.frame) break;
        changed = frets[end] !== fret ? changed + 1 : 0;
        if (changed >= p.legato) {
          end -= changed - 1;
          break;
        }
        end += 1;
      }
      if (end - start >= 2 || peakSet.has(start)) {
        const confEnd = Math.max(end, start + 1);
        let s = 0;
        for (let k = start; k < confEnd; k++) s += at(k, col, fret + 1);
        notes.push({
          onset: start / FPS,
          offset: end / FPS,
          string,
          fret,
          pitch: openPitch[string] + fret,
          score: Math.max(o[start], active[start]),
          fretConf: s / (confEnd - start),
        });
      }
      // legato change: the next note starts where the fret changed (no onset needed)
      if (end < T && !peakSet.has(end) && active[end] > p.frame) peakSet.add(end);
      t = Math.max(end, start + 1);
    }
  }
  notes = sortNotes(notes);
  if (p.dedup) notes = dropDuplicates(notes, p.dedup / FPS);
  // (Python deletes fret_conf here; the app keeps it as fretConf for the "check this note" cue)
  if (p.reattack) notes = mergeReattacks(notes, onset, Math.fround(p.reattack));
  return notes;
}

/** inference.drop_duplicates: the same pitch starting on two strings within `window` s keeps the note with the higher fret posterior. */
function dropDuplicates(notes: WorkNote[], window: number): WorkNote[] {
  const keep = notes.map(() => true);
  for (let i = 0; i < notes.length; i++) {
    const a = notes[i];
    for (let j = i + 1; j < notes.length; j++) {
      const b = notes[j];
      if (b.onset - a.onset > window) break;
      if (keep[i] && keep[j] && a.pitch === b.pitch && a.string !== b.string) {
        if ((a.fretConf ?? 0) >= (b.fretConf ?? 0)) keep[j] = false;
        else keep[i] = false;
      }
    }
  }
  return notes.filter((_, i) => keep[i]);
}

/**
 * inference.merge_reattacks: a note that starts where the previous note on the same string and fret
 * ends is merged into it unless its onset probability reaches thr (the onset head split one ringing note).
 */
function mergeReattacks(notes: RawGuitarNote[], onset: Float32Array, thr: number): RawGuitarNote[] {
  const out: RawGuitarNote[] = [];
  const last: Record<number, RawGuitarNote> = {};
  for (const n of notes.slice().sort((a, b) => a.onset - b.onset)) {
    const prev = last[n.string];
    const t = roundHalfEven(n.onset * FPS);
    const col = STRINGS.indexOf(n.string);
    if (prev && prev.fret === n.fret && Math.abs(prev.offset - n.onset) <= 1.5 / FPS && onset[t * 6 + col] < thr) {
      prev.offset = n.offset;
      continue;
    }
    out.push(n);
    last[n.string] = n;
  }
  return sortNotes(out);
}

/** The decoding settings for a model: DEFAULT_PARAMS with the model's own values (its .json) on top; unknown keys and bad values are ignored. */
export function decodeParams(model: Record<string, unknown> | undefined): DecodeParams {
  const p: DecodeParams = { ...DEFAULT_PARAMS };
  for (const k of Object.keys(DEFAULT_PARAMS) as (keyof DecodeParams)[]) {
    const v = model?.[k];
    if (typeof DEFAULT_PARAMS[k] === 'boolean' ? typeof v === 'boolean' : typeof v === 'number' && Number.isFinite(v)) (p as Record<string, unknown>)[k] = v;
  }
  return p;
}
