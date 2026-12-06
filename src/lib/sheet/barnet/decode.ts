/**
 * Barline model output → beats and bars (a port of the training kit's decode.py).
 * 1. Beats: Viterbi over (beat period, position in the beat) states on the beat activation, like
 *    madmom's dynamic Bayesian network beat tracker.
 * 2. Bars: Viterbi over (beats per bar 3 or 4, position in the bar) on the downbeat activation at
 *    the beats.
 * 3. Compound time (6/8, 9/8, 12/8) when the compound activation at the beats averages over ½.
 */

export const BARNET_FPS = 50;

export interface BeatOptions {
  minBpm?: number;
  maxBpm?: number;
  /** How strongly a tempo change between beats is penalised. */
  lambda?: number;
  /** The beat states are the first 1/obsLambda of each beat period. */
  obsLambda?: number;
  tempi?: number;
  /** Soft preference for tempos near `priorBpm`, paid once per beat (0 = none). */
  priorWeight?: number;
  priorBpm?: number;
}

/** Beat times in seconds from a beat activation (one value per frame, 0..1). */
export function beatViterbi(act: Float32Array | number[], o: BeatOptions = {}): number[] {
  const { minBpm = 40, maxBpm = 210, lambda = 100, obsLambda = 16, tempi = 60, priorWeight = 0, priorBpm = 90 } = o;
  const T = act.length;
  if (T < 2) return [];
  const lo = Math.floor((60 * BARNET_FPS) / maxBpm);
  const hi = Math.ceil((60 * BARNET_FPS) / minBpm);
  const set = new Set<number>();
  for (let i = 0; i < tempi; i++) set.add(Math.round(Math.exp(Math.log(lo) + ((Math.log(hi) - Math.log(lo)) * i) / (tempi - 1))));
  const taus = [...set].sort((a, b) => a - b);
  const K = taus.length;
  // period-change log probabilities, rows normalised, plus the tempo preference of the new period
  const logA = new Float64Array(K * K);
  for (let i = 0; i < K; i++) {
    let sum = 0;
    for (let j = 0; j < K; j++) sum += Math.exp(-lambda * Math.abs(taus[j] / taus[i] - 1));
    const ls = Math.log(sum);
    for (let j = 0; j < K; j++) {
      const pr = Math.log((60 * BARNET_FPS) / taus[j] / priorBpm);
      logA[i * K + j] = -lambda * Math.abs(taus[j] / taus[i] - 1) - ls - priorWeight * pr * pr;
    }
  }
  const offs = new Int32Array(K + 1);
  for (let k = 0; k < K; k++) offs[k + 1] = offs[k] + taus[k];
  const S = offs[K];
  const beatState = new Uint8Array(S);
  for (let k = 0; k < K; k++) {
    const n = Math.max(1, taus[k] / obsLambda);
    for (let p = 0; p < taus[k]; p++) if (p < n) beatState[offs[k] + p] = 1;
  }
  const clip = (x: number) => Math.min(1 - 1e-4, Math.max(1e-4, x));
  const lNon = Math.log(1 / (obsLambda - 1));
  let delta = new Float64Array(S);
  let next = new Float64Array(S);
  const back = new Int16Array(T * K);
  {
    const a = clip(act[0]);
    const lb = Math.log(a);
    const ln = Math.log(1 - a) + lNon;
    for (let s = 0; s < S; s++) delta[s] = -Math.log(S) + (beatState[s] ? lb : ln);
  }
  const lastVals = new Float64Array(K);
  for (let t = 1; t < T; t++) {
    const a = clip(act[t]);
    const lb = Math.log(a);
    const ln = Math.log(1 - a) + lNon;
    for (let k = 0; k < K; k++) lastVals[k] = delta[offs[k + 1] - 1];
    for (let k = 0; k < K; k++) {
      // move one step along within the period
      for (let s = offs[k] + 1; s < offs[k + 1]; s++) next[s] = delta[s - 1];
      // a new beat: from the end of any period
      let best = -Infinity;
      let arg = 0;
      for (let i = 0; i < K; i++) {
        const v = lastVals[i] + logA[i * K + k];
        if (v > best) {
          best = v;
          arg = i;
        }
      }
      next[offs[k]] = best;
      back[t * K + k] = arg;
    }
    for (let s = 0; s < S; s++) next[s] += beatState[s] ? lb : ln;
    const tmp = delta;
    delta = next;
    next = tmp;
  }
  let s = 0;
  for (let i = 1; i < S; i++) if (delta[i] > delta[s]) s = i;
  let k = 0;
  while (offs[k + 1] <= s) k++;
  let p = s - offs[k];
  const beats: number[] = [];
  for (let t = T - 1; t >= 0; t--) {
    if (p === 0) {
      beats.push(t / BARNET_FPS);
      if (t === 0) break;
      k = back[t * K + k];
      p = taus[k] - 1;
    } else p--;
  }
  return beats.reverse();
}

/** Downbeats among the beats: indices of the bar starts and the beats per bar at each beat. */
export function barViterbi(dact: number[], meters: number[] = [3, 4], pChange = 1e-3): { downs: number[]; meter: number[] } {
  const B = dact.length;
  if (!B) return { downs: [], meter: [] };
  const states: [number, number][] = [];
  for (const m of meters) for (let i = 0; i < m; i++) states.push([m, i]);
  const n = states.length;
  const idx = (m: number, i: number) => states.findIndex(([a, b]) => a === m && b === i);
  const logT = new Float64Array(n * n).fill(-Infinity);
  states.forEach(([m, i], j) => {
    if (i + 1 < m) logT[j * n + idx(m, i + 1)] = 0;
    else
      for (const m2 of meters) logT[j * n + idx(m2, 0)] = m2 === m ? Math.log(1 - pChange) : Math.log(pChange / Math.max(1, meters.length - 1));
  });
  const clip = (x: number) => Math.min(1 - 1e-3, Math.max(1e-3, x));
  let delta = states.map(([, i]) => (i === 0 ? Math.log(clip(dact[0])) : Math.log(1 - clip(dact[0]))) - Math.log(n));
  const back = new Int32Array(B * n);
  for (let b = 1; b < B; b++) {
    const ed = Math.log(clip(dact[b]));
    const en = Math.log(1 - clip(dact[b]));
    const nd = new Array<number>(n);
    for (let j = 0; j < n; j++) {
      let best = -Infinity;
      let arg = 0;
      for (let i = 0; i < n; i++) {
        const v = delta[i] + logT[i * n + j];
        if (v > best) {
          best = v;
          arg = i;
        }
      }
      back[b * n + j] = arg;
      nd[j] = best + (states[j][1] === 0 ? ed : en);
    }
    delta = nd;
  }
  let j = 0;
  for (let i = 1; i < n; i++) if (delta[i] > delta[j]) j = i;
  const path = new Array<number>(B);
  path[B - 1] = j;
  for (let b = B - 1; b > 0; b--) path[b - 1] = j = back[b * n + j];
  const downs: number[] = [];
  const meter: number[] = [];
  path.forEach((s, b) => {
    if (states[s][1] === 0) downs.push(b);
    meter.push(states[s][0]);
  });
  return { downs, meter };
}

/** Largest activation within ±w frames of each beat. */
export function atBeats(a: Float32Array | number[], beats: number[], w = 2): number[] {
  return beats.map((t) => {
    const f = Math.round(t * BARNET_FPS);
    let m = 0;
    for (let i = Math.max(0, f - w); i <= f + w && i < a.length; i++) m = Math.max(m, a[i]);
    return m;
  });
}

export interface BarResult {
  /** Tactus beats (quarter notes, or dotted quarters in compound time), seconds. */
  beats: number[];
  /** Indices into `beats` of the bar starts. */
  downs: number[];
  /** Beats per bar (3 or 4) that most bars have. */
  beatsPerBar: number;
  compound: boolean;
}

/** act: [beat, downbeat, compound] activations (0..1), one value per frame each. */
export function decodeBars(act: [Float32Array, Float32Array, Float32Array], o: BeatOptions & { meters?: number[] } = {}): BarResult | undefined {
  const beats = beatViterbi(act[0], o);
  if (beats.length < 4) return undefined;
  const { downs, meter } = barViterbi(atBeats(act[1], beats), o.meters);
  const comp = atBeats(act[2], beats);
  const compound = comp.reduce((s, x) => s + x, 0) / comp.length > 0.5;
  const count = new Map<number, number>();
  for (const d of downs) count.set(meter[d], (count.get(meter[d]) ?? 0) + 1);
  let beatsPerBar = 4;
  let most = -1;
  for (const [m, c] of [...count].sort((a, b) => a[0] - b[0])) if (c > most) [beatsPerBar, most] = [m, c];
  return { beats, downs, beatsPerBar, compound };
}
