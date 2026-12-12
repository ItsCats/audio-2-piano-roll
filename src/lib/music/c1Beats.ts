/**
 * The band cover model's beat outputs (beat / downbeat activations, 0..1 at 100 frames/s, heard on the whole
 * recording, drums included) -> the song's TempoInfo ("Full song" with the band model: transcription/pipeline.ts).
 * A port of the training kit's c1beats.py decode() + tempo_info() (tests/unit/c1Beats.test.ts checks it against
 * the Python on saved activations): a steady period from the
 * autocorrelation (weighted toward 120 bpm), the Ellis (2007) dynamic-programming beat tracker on the activations,
 * the grid extended to both ends, then the bar phase (4 or 3 beats per bar) whose beats carry the most downbeat
 * activation.
 */
import type { TempoInfo } from './types';

const FPS = 100;

/** Python's round() (half to even), so the port picks the same frames */
function pyRound(x: number): number {
  const f = Math.floor(x);
  const d = x - f;
  if (d > 0.5) return f + 1;
  if (d < 0.5) return f;
  return f % 2 === 0 ? f : f + 1;
}

function smooth(x: Float64Array, sigma: number): Float64Array {
  if (sigma <= 0) return x;
  const r = Math.floor(3 * sigma) + 1;
  const k: number[] = [];
  let sum = 0;
  for (let i = -r; i <= r; i++) {
    const v = Math.exp(-0.5 * (i / sigma) ** 2);
    k.push(v);
    sum += v;
  }
  for (let i = 0; i < k.length; i++) k[i] /= sum;
  const n = x.length;
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let acc = 0;
    for (let j = 0; j < k.length; j++) {
      const t = i + j - r;
      if (t >= 0 && t < n) acc += x[t] * k[j];
    }
    out[i] = acc;
  }
  return out;
}

function mean(a: ArrayLike<number>): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i];
  return a.length ? s / a.length : 0;
}

function std(a: ArrayLike<number>): number {
  const m = mean(a);
  let s = 0;
  for (let i = 0; i < a.length; i++) s += (a[i] - m) ** 2;
  return a.length ? Math.sqrt(s / a.length) : 0;
}

function argmax(a: ArrayLike<number>, from = 0, to = a.length): number {
  let best = from;
  for (let i = from + 1; i < to; i++) if (a[i] > a[best]) best = i;
  return best;
}

/** Beat period in frames (c1beats.period_of). */
function periodOf(env: Float64Array, lo = 25, hiIn = 160, center = 50, width = 0.9): number {
  const n = env.length;
  const m = mean(env);
  const x = Float64Array.from(env, (v) => v - m);
  let hi = hiIn;
  if (n < 2 * hi) hi = Math.max(lo + 2, Math.floor(n / 2));
  const L0 = hi + 2;
  const ac = new Float64Array(L0);
  for (let lag = 0; lag < L0; lag++) {
    let s = 0;
    for (let i = 0; i + lag < n; i++) s += x[i] * x[i + lag];
    ac[lag] = s;
  }
  const a0 = ac[0] + 1e-9;
  for (let i = 0; i < L0; i++) ac[i] /= a0;
  const sc = Float64Array.from(ac);
  for (let L = lo; L <= hi; L++) if (2 * L < L0) sc[L] += 0.5 * ac[2 * L];
  for (let L = 0; L < L0; L++) {
    const w = Math.exp(-0.5 * (Math.log2(Math.max(L, 1) / center) / width) ** 2);
    sc[L] *= w;
  }
  const L = argmax(sc, lo, hi + 1);
  if (L >= 1 && L < sc.length - 1) {
    const a = sc[L - 1];
    const b = sc[L];
    const c = sc[L + 1];
    const d = a - 2 * b + c;
    if (d < 0) return L + (0.5 * (a - c)) / d;
  }
  return L;
}

/** Beat frames (c1beats.track). */
function track(env: Float64Array, period: number, tight: number): number[] {
  const n = env.length;
  if (n === 0 || period <= 1) return [];
  const sd = std(env) + 1e-9;
  const e = Float64Array.from(env, (v) => v / sd);
  const score = Float64Array.from(e);
  const back = new Int32Array(n).fill(-1);
  const lo = pyRound(period / 2);
  const hi = pyRound(2 * period);
  const offs: number[] = [];
  const pen: number[] = [];
  for (let o = lo; o <= hi; o++) {
    offs.push(o);
    pen.push(-tight * Math.log(o / period) ** 2);
  }
  for (let t = lo; t < n; t++) {
    let bestV = -Infinity;
    let bestP = -1;
    for (let j = 0; j < offs.length; j++) {
      const p = t - offs[j];
      if (p < 0) continue;
      const v = score[p] + pen[j];
      if (v > bestV) {
        bestV = v;
        bestP = p;
      }
    }
    if (bestP >= 0 && bestV > 0) {
      score[t] = e[t] + bestV;
      back[t] = bestP;
    }
  }
  const tail = Math.max(0, n - pyRound(period));
  const out = [argmax(score, tail, n)];
  while (back[out[out.length - 1]] >= 0) out.push(back[out[out.length - 1]]);
  return out.reverse();
}

/** Extend the beat list at the start and the end at the edge spacing (c1beats._fill). */
function fill(beats: number[], n: number): number[] {
  if (beats.length < 2) return beats;
  const b = beats.slice();
  const p0 = b[1] - b[0];
  while (b[0] - p0 >= 0) b.unshift(b[0] - p0);
  const p1 = b[b.length - 1] - b[b.length - 2];
  while (b[b.length - 1] + p1 < n) b.push(b[b.length - 1] + p1);
  return b;
}

/** (beats per bar, index of the first downbeat) (c1beats.bar_phase). */
function barPhase(nBeats: number, featAt: (i: number) => number, meters = [4, 3]): [number, number] {
  const f = Array.from({ length: nBeats }, (_, i) => featAt(i));
  if (f.length < 8) return [4, 0];
  const sf = std(f) + 1e-9;
  let best: [number, number, number] | null = null;
  for (const m of meters) {
    const ph: number[] = [];
    for (let p = 0; p < m; p++) {
      const sel = f.filter((_, i) => i >= p && (i - p) % m === 0);
      ph.push(sel.length ? mean(sel) : 0);
    }
    let contrast = (Math.max(...ph) - mean(ph)) / sf;
    if (m === 3) contrast /= 1.35;
    if (best === null || contrast > best[0]) best = [contrast, m, argmax(ph)];
  }
  return [best![1], best![2]];
}

/**
 * The band cover model's beat head -> beat times, downbeat times, beats per bar (c1beats.decode). Fewer than 300 frames: nothing.
 */
export function decodeC1Beats(beatAct: ArrayLike<number>, downAct: ArrayLike<number>): { beats: number[]; downs: number[]; beatsPerBar: number } {
  const n = beatAct.length;
  if (n < 300) return { beats: [], downs: [], beatsPerBar: 4 };
  const mx = new Float64Array(n);
  for (let i = 0; i < n; i++) mx[i] = Math.max(beatAct[i], downAct[i]);
  const env = smooth(mx, 1.0);
  const period = periodOf(smooth(env, 2.0));
  const bf = fill(track(env, period, 200), n);
  const ds = smooth(Float64Array.from(downAct as ArrayLike<number>), 1.5);
  const feat = (i: number) => {
    const t = pyRound(bf[i]);
    if (t < 0 || t >= n) return 0;
    let m = -Infinity;
    for (let k = Math.max(0, t - 3); k < Math.min(n, t + 4); k++) m = Math.max(m, ds[k]);
    return m;
  };
  const [m, first] = barPhase(bf.length, feat);
  const beats = bf.map((f) => f / FPS);
  const downs = beats.filter((_, i) => i >= first && (i - first) % m === 0);
  return { beats, downs, beatsPerBar: m };
}

/** The website's TempoInfo from the decoded beats (c1beats.tempo_info), or null with fewer than 8 beats. */
export function c1Tempo(beatAct: ArrayLike<number>, downAct: ArrayLike<number>, duration: number): TempoInfo | null {
  const frames = Math.min(beatAct.length, Math.floor(duration * FPS) + 1);
  const { beats: b, downs, beatsPerBar } = decodeC1Beats(
    Array.prototype.slice.call(beatAct, 0, frames) as number[],
    Array.prototype.slice.call(downAct, 0, frames) as number[],
  );
  if (b.length < 8) return null;
  const beats = b.map((x) => Math.round(x * 1e4) / 1e4);
  const d = beats.slice(1).map((x, i) => x - beats[i]).sort((x, y) => x - y);
  const med = d.length % 2 ? d[(d.length - 1) / 2] : (d[d.length / 2 - 1] + d[d.length / 2]) / 2;
  const bpm = beats.length > 2 ? 60 / med : 120;
  let di = 0;
  if (downs.length) di = argmax(beats.map((x) => -Math.abs(x - downs[0])));
  return { bpm: Math.round(bpm * 100) / 100, beats, beatsPerBar, beatUnit: 4, downbeatIndex: di, confidence: 0.5, source: 'estimated' };
}
