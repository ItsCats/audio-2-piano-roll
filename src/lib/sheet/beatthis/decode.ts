/**
 * Beat and bar strengths (50 a second) → the beats and bars of a piece played by a person, who slows down, hurries and
 * waits. The old decoder (barnet/decode.ts) wants an even tempo and loses the bars the model hears clearly.
 *
 * Every peak of the strengths and every moment notes are struck may be a beat. The best path through them takes the strong
 * peaks and leaves the weak ones, changes its speed as little as it can, counts the same number of beats in every bar (a
 * bar cut short or left open costs extra), and may count a beat or two where nothing is played.
 */
export const FPS = 50;

export interface DecodeParams {
  /** Cost of a change of speed, per natural log of the ratio. */
  speed: number;
  /** Added for each beat taken (how eager it is to count). */
  eager: number;
  /** Cost of a beat where nothing is heard. */
  silent: number;
  /** Cost of a bar with another number of beats. */
  odd: number;
  /** How much the bar strength counts next to the beat strength. */
  bar: number;
  /** Cost of a bar line: of two counts that fit alike, the longer bar. */
  line: number;
  /** Strengths are kept inside [floor, 1 − floor]. */
  floor: number;
  /** The first struck note is on beat 1. */
  start: number;
}
export const PARAMS: DecodeParams = { speed: 6, eager: 1, silent: 3, odd: 6, bar: 1, line: 1, floor: 0.02, start: 5 };

export interface DecodedBars {
  /** Seconds. */
  beats: number[];
  /** Indices into `beats` of the bar lines. */
  downs: number[];
  beatsPerBar: number;
  score: number;
}

/** Beats in a bar; 6 and 8 are also bars of 3 and 4 counted in halves. */
const COUNTS = [2, 3, 4, 6, 8];
const MIN_BEAT = 0.2;
const MAX_BEAT = 3;
const BINS = 48;
const LOG_MIN = Math.log(MIN_BEAT);
const BIN = (Math.log(MAX_BEAT) - LOG_MIN) / (BINS - 1);
/** A link covers at most this many beats (the ones between are counted in silence). */
const MAX_SPAN = 3;

interface Candidate {
  t: number;
  /** log-odds-like gains of taking it as a beat / as a bar line instead of leaving it */
  beat: number;
  down: number;
  /** the first struck note */
  first: boolean;
}

function peakNear(a: Float32Array, f: number, w: number): number {
  let m = 0;
  for (let i = Math.max(0, f - w); i <= f + w && i < a.length; i++) if (a[i] > m) m = a[i];
  return m;
}

/** Peaks of the strengths, and struck notes (`onsets`, s) that are not at a peak. */
function candidates(beat: Float32Array, down: Float32Array, onsets: number[], p: DecodeParams): Candidate[] {
  const clip = (x: number) => Math.min(1 - p.floor, Math.max(p.floor, x));
  const odds = (x: number) => Math.log(clip(x) / (1 - clip(x)));
  const at: number[] = [];
  const n = beat.length;
  const s = (i: number) => (i < 0 || i >= n ? 0 : Math.max(beat[i], down[i]));
  for (let i = 0; i < n; i++) {
    if (s(i) < p.floor) continue;
    let top = true;
    for (let k = 1; k <= 3 && top; k++) if (s(i - k) >= s(i) || s(i + k) > s(i)) top = false;
    if (top) at.push(i);
  }
  const taken = new Set(at.flatMap((f) => [-3, -2, -1, 0, 1, 2, 3].map((k) => f + k)));
  const extra: number[] = [];
  for (const t of onsets) {
    const f = Math.round(t * FPS);
    if (f >= 0 && f < n && !taken.has(f)) {
      extra.push(f);
      for (let k = -3; k <= 3; k++) taken.add(f + k);
    }
  }
  const all = [...at, ...extra].sort((x, y) => x - y).map((f) => ({ t: f / FPS, beat: odds(peakNear(beat, f, 1)), down: odds(peakNear(down, f, 1)), first: false }));
  const t0 = onsets.length ? Math.min(...onsets) : 0;
  const near = all.reduce((a, b) => (Math.abs(b.t - t0) < Math.abs(a.t - t0) ? b : a), all[0]);
  if (near && Math.abs(near.t - t0) < 0.1) near.first = true;
  return all;
}

/** The best path that counts `m` beats in a bar. */
function path(c: Candidate[], m: number, p: DecodeParams): DecodedBars | null {
  const N = c.length;
  const S = m * BINS;
  const V = new Float64Array(N * S).fill(-Infinity);
  // where each state came from: candidate, its position in the bar, its speed bin, beats covered
  const from = new Int32Array(N * S).fill(-1);
  const fromState = new Int16Array(N * S);
  const span = new Uint8Array(N * S);
  // per candidate and position: the best way to go on at each speed, and from which speed
  const go = new Float64Array(N * S);
  const goBin = new Int16Array(N * S);
  const step = p.speed * BIN;
  const gain = (j: number, pos: number) => p.eager + c[j].beat + (pos === 0 ? p.bar * c[j].down - p.line : 0);
  for (let j = 0; j < N; j++) {
    for (let pos = 0; pos < m; pos++) {
      // a start: anywhere, at any speed; starting late leaves out what came before
      const s0 = gain(j, pos) - 0.5 * j + (c[j].first && pos === 0 ? p.start : 0);
      for (let b = 0; b < BINS; b++) V[j * S + pos * BINS + b] = s0;
    }
    for (let i = j - 1; i >= 0; i--) {
      const d = c[j].t - c[i].t;
      if (d > MAX_SPAN * MAX_BEAT) break;
      for (let k = 1; k <= MAX_SPAN; k++) {
        const per = d / k;
        if (per < MIN_BEAT || per > MAX_BEAT) continue;
        const b = Math.round((Math.log(per) - LOG_MIN) / BIN);
        const cost = (k - 1) * p.silent;
        for (let q = 0; q < m; q++) {
          const base = go[i * S + q * BINS + b] - cost;
          if (base === -Infinity) continue;
          const pos = (q + k) % m;
          const put = (to: number, v: number) => {
            const x = j * S + to * BINS + b;
            if (v > V[x]) {
              V[x] = v;
              from[x] = i;
              fromState[x] = q * BINS + goBin[i * S + q * BINS + b];
              span[x] = k;
            }
          };
          put(pos, base + gain(j, pos));
          // a bar of another length: the count starts again here
          if (pos !== 0 && k === 1) put(0, base + gain(j, 0) - p.odd);
        }
      }
    }
    for (let q = 0; q < m; q++) {
      // the cheapest change of speed into each bin (two passes)
      const o = j * S + q * BINS;
      for (let b = 0; b < BINS; b++) {
        go[o + b] = V[o + b];
        goBin[o + b] = b;
      }
      for (let b = 1; b < BINS; b++)
        if (go[o + b - 1] - step > go[o + b]) {
          go[o + b] = go[o + b - 1] - step;
          goBin[o + b] = goBin[o + b - 1];
        }
      for (let b = BINS - 2; b >= 0; b--)
        if (go[o + b + 1] - step > go[o + b]) {
          go[o + b] = go[o + b + 1] - step;
          goBin[o + b] = goBin[o + b + 1];
        }
    }
  }
  let end = -1;
  let score = -Infinity;
  for (let j = 0; j < N; j++)
    for (let s = 0; s < S; s++) {
      const v = V[j * S + s] - 0.5 * (N - 1 - j);
      if (v > score) {
        score = v;
        end = j * S + s;
      }
    }
  if (end < 0) return null;
  const beats: number[] = [];
  const isDown: boolean[] = [];
  for (let x = end; x >= 0; ) {
    const j = Math.floor(x / S);
    beats.push(c[j].t);
    isDown.push(Math.floor((x % S) / BINS) === 0);
    const i = from[x];
    if (i < 0) break;
    const px = i * S + fromState[x];
    const q = Math.floor(fromState[x] / BINS);
    for (let k = span[x] - 1; k >= 1; k--) {
      beats.push(c[i].t + ((c[j].t - c[i].t) * k) / span[x]);
      isDown.push((q + k) % m === 0);
    }
    x = px;
  }
  beats.reverse();
  isDown.reverse();
  return { beats, downs: isDown.flatMap((d, i) => (d ? [i] : [])), beatsPerBar: m, score };
}

/**
 * The bar strengths with a say for the barline model, which reads the notes (`notes`: its strengths; `say`: how much they
 * count next to the sound's). It hears nothing, but knows where basses, chords and rests fall.
 */
export function withNotes(down: Float32Array, notes: Float32Array, say = 0.2): Float32Array {
  const odds = (x: number, floor: number) => Math.log(Math.min(1 - floor, Math.max(floor, x)) / (1 - Math.min(1 - floor, Math.max(floor, x))));
  return down.map((x, i) => (i < notes.length ? 1 / (1 + Math.exp(-(odds(x, 0.001) + say * odds(peakNear(notes, i, 2), 0.01)))) : x));
}

/** The best path of the count that fits best; `down`: bar strengths, `onsets`: when notes are struck (s). */
export function decodeBeats(beat: Float32Array, down: Float32Array, onsets: number[], p: DecodeParams = PARAMS, meters: readonly number[] = COUNTS): DecodedBars | null {
  const c = candidates(beat, down, onsets, p);
  if (c.length < 8) return null;
  let best: DecodedBars | null = null;
  for (const m of meters) {
    const r = path(c, m, p);
    if (r && (!best || r.score > best.score)) best = r;
  }
  return best;
}
