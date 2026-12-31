/**
 * Reads the fret numbers on a clean tab strip. A small network of our own (trained only on tabs we drew
 * ourselves; tools/tab-reader) looks at one string at a time: a band two strings high with the string in
 * the middle, and says for every 4 px what number has its middle there. The network call is passed in, so
 * this file has no onnxruntime in it.
 */
import { boxBlur, type Gray } from './gray';
import { SP, rowOf } from './strip';
import type { NumberMarks } from './marks';

/** px of the strip per answer */
export const STEP = 4;
/** the network's answers: nothing, frets 0..24, x (muted) */
export const CLASSES = 27;
/** the "fret" of a muted note */
export const MUTED = 25;
/** columns per call; neighbouring calls overlap by OVER */
export const CHUNK = 1024;
const OVER = 64;
const BAND = 2 * SP;

/** x is [bands, 1, 40, width]; returns [bands, 28, width / 4]: the 27 answers and "in parentheses", before softmax */
export type RunDigits = (x: Float32Array, bands: number, width: number) => Promise<Float32Array>;

export interface ReadNumber extends NumberMarks {
  /** 0: the top line */
  string: number;
  /** its middle on the strip (px) */
  x: number;
  /** 0..24, or MUTED */
  fret: number;
  /** 0..1 */
  sure: number;
  /** in parentheses: held over from the note before, or a ghost note */
  tied: boolean;
  /** it could also be this number, this sure (a blurry 8 looks like a 6): the sound may decide (match.ts) */
  or?: [number, number];
}

/** One string's band as the network wants it: what stands out from its surroundings, at an even strength. */
export function band(pic: Gray, string: number): Float32Array {
  const { w } = pic;
  const cut = new Float32Array(BAND * w);
  const y0 = rowOf(string) - SP;
  for (let y = 0; y < BAND; y++) for (let x = 0; x < w; x++) cut[y * w + x] = pic.data[(y0 + y) * w + x];
  const g: Gray = { w, h: BAND, data: cut };
  const b = boxBlur(g, 12).data;
  const sq = new Float32Array(cut.length);
  for (let i = 0; i < cut.length; i++) {
    cut[i] -= b[i];
    sq[i] = cut[i] * cut[i];
  }
  const e = boxBlur({ w, h: BAND, data: sq }, 40, 20).data;
  for (let i = 0; i < cut.length; i++) cut[i] = Math.max(-4, Math.min(4, cut[i] / (Math.sqrt(Math.max(0, e[i])) + 4)));
  return cut;
}

/** a second number at least this likely is kept */
const DOUBT = 0.04;

/** The numbers in one string's answers: P [CLASSES][columns] as probabilities. */
export function peaks(P: Float32Array, cols: number, thr = 0.5): { col: number; cls: number; sure: number; or?: [number, number] }[] {
  const q = new Float32Array(cols);
  for (let j = 0; j < cols; j++) q[j] = 1 - P[j];
  const m = new Float32Array(cols);
  for (let j = 0; j < cols; j++) m[j] = (q[j - 1] ?? 0) + q[j] + (q[j + 1] ?? 0);
  const order = Array.from(m.keys())
    .filter((j) => m[j] >= thr)
    .sort((a, b) => m[b] - m[a]);
  const used = new Uint8Array(cols);
  const out: { col: number; cls: number; sure: number; or?: [number, number] }[] = [];
  for (const j of order) {
    let taken = false;
    for (let k = Math.max(0, j - 2); k <= Math.min(cols - 1, j + 2); k++) if (used[k]) taken = true;
    if (taken) continue;
    const a = Math.max(0, j - 1);
    const b = Math.min(cols - 1, j + 1);
    let cls = 1;
    let top = 0;
    let next = 0;
    let nextCls = 0;
    for (let c = 1; c < CLASSES; c++) {
      let s = 0;
      for (let k = a; k <= b; k++) s += P[c * cols + k];
      if (s > top) {
        next = top;
        nextCls = cls;
        top = s;
        cls = c;
      } else if (s > next) {
        next = s;
        nextCls = c;
      }
    }
    if (top + next < thr) continue;
    let sx = 0;
    let sq = 0;
    for (let k = a; k <= b; k++) {
      sx += k * q[k];
      sq += q[k];
      used[k] = 1;
    }
    out.push({ col: sx / (sq + 1e-9), cls: cls - 1, sure: Math.min(1, top), ...(next > DOUBT && nextCls ? { or: [nextCls - 1, next] as [number, number] } : {}) });
  }
  return out.sort((a, b) => a.col - b.col);
}

/** Every number on the strip, left to right. */
export async function readNumbers(pic: Gray, strings: number, run: RunDigits, onPart?: (f: number) => void): Promise<ReadNumber[]> {
  const bands = Array.from({ length: strings }, (_, i) => band(pic, i));
  const cols = Math.ceil(pic.w / STEP);
  const out: ReadNumber[] = [];
  const P = bands.map(() => new Float32Array(CLASSES * cols));
  const T = bands.map(() => new Float32Array(cols));
  const hop = CHUNK - 2 * OVER;
  const width = Math.min(CHUNK, Math.ceil(pic.w / STEP) * STEP);
  for (let x0 = 0; ; x0 += hop) {
    const from = Math.max(0, Math.min(x0, cols * STEP - width));
    const x = new Float32Array(strings * BAND * width);
    bands.forEach((b, i) => {
      for (let y = 0; y < BAND; y++) x.set(b.subarray(y * pic.w + from, y * pic.w + Math.min(pic.w, from + width)), (i * BAND + y) * width);
    });
    const r = await run(x, strings, width);
    const wc = width / STEP;
    const c0 = from / STEP;
    // the ends of a call only count at the ends of the strip
    const a = from === 0 ? 0 : OVER / STEP;
    const b = from + width >= cols * STEP ? wc : wc - OVER / STEP;
    for (let i = 0; i < strings; i++)
      for (let j = a; j < b; j++) {
        const o = i * (CLASSES + 1) * wc + j;
        let mx = -Infinity;
        for (let c = 0; c < CLASSES; c++) mx = Math.max(mx, r[o + c * wc]);
        let s = 0;
        for (let c = 0; c < CLASSES; c++) s += Math.exp(r[o + c * wc] - mx);
        for (let c = 0; c < CLASSES; c++) P[i][c * cols + c0 + j] = Math.exp(r[o + c * wc] - mx) / s;
        T[i][c0 + j] = 1 / (1 + Math.exp(-r[o + CLASSES * wc]));
      }
    onPart?.(Math.min(1, (from + width) / (cols * STEP)));
    if (from + width >= cols * STEP) break;
  }
  bands.forEach((_, i) => {
    for (const p of peaks(P[i], cols)) out.push({ string: i, x: p.col * STEP + STEP / 2, fret: p.cls, sure: p.sure, ...(p.or ? { or: p.or } : {}), tied: T[i][Math.max(0, Math.min(cols - 1, Math.round(p.col)))] > 0.5 });
  });
  return out.sort((a, b) => a.x - b.x || a.string - b.string);
}
