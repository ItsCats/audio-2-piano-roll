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

/**
 * Downbeats among the beats: indices of the bar starts, the beats per bar at each beat, and the
 * path's log score. `bias`: a log weight added for every bar of that many beats.
 */
export function barViterbi(
  dact: number[],
  meters: number[] = [3, 4],
  pChange = 1e-3,
  bias?: Record<number, number>,
): { downs: number[]; meter: number[]; score: number } {
  const B = dact.length;
  if (!B) return { downs: [], meter: [], score: -Infinity };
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
  if (bias)
    states.forEach(([m, i], j) => {
      if (i === 0) for (let r = 0; r < n; r++) logT[r * n + j] += bias[m] ?? 0;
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
  const score = delta[j];
  const path = new Array<number>(B);
  path[B - 1] = j;
  for (let b = B - 1; b > 0; b--) path[b - 1] = j = back[b * n + j];
  const downs: number[] = [];
  const meter: number[] = [];
  path.forEach((s, b) => {
    if (states[s][1] === 0) downs.push(b);
    meter.push(states[s][0]);
  });
  return { downs, meter, score };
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
  /** Beats in seconds: quarter notes, or dotted quarters in compound time (6/8 9/8 12/8). */
  beats: number[];
  /** Indices into `beats` of the bar starts. */
  downs: number[];
  /** Beats per bar (of `beats`) that most bars have. */
  beatsPerBar: number;
  compound: boolean;
  /** Index into `downs` of the first bar line of the music (bars of silence before it skipped). */
  first: number;
  /** The music starts with a pickup (an incomplete bar before downs[first]). */
  pickup: boolean;
}

/** Meter families: bars of 3 (or 6 fast) beats, bars of 2, 4 (or 8 fast) beats. */
const FAMILY: Record<3 | 4, number[]> = { 3: [3, 6], 4: [2, 4, 8] };

export interface DecodeOptions extends BeatOptions {
  /** Beats per bar the old estimate found (3-like or 4-like): a small nudge toward that family. */
  hintBeatsPerBar?: number;
  /** Log bonus for the hinted family. */
  hintBonus?: number;
  /** Log cost of each bar outside the chosen family. */
  offFamilyCost?: number;
}

function windowMax(a: Float32Array, t: number, w = 3): number {
  const f = Math.round(t * BARNET_FPS);
  let m = 0;
  for (let i = Math.max(0, f - w); i <= f + w && i < a.length; i++) m = Math.max(m, a[i]);
  return m;
}


export const PICKUP_MIN_LEAD = 0.75;
export const PICKUP_MAX_RATIO = 0.6;
/**
 * Whether the music starts with a pickup before the bar line at `line` (s): it starts over 3/4 of a beat (and at least
 * half a beat less than a bar) before it, and its first note sounds much less like a bar start than the bar line does
 * (tuned on the Gangqinpu validation split: songs that open with rests otherwise read as pickups). beat: s.
 */
export function soundsLikePickup(down: Float32Array, firstNote: number, line: number, beat: number, beatsPerBar: number): boolean {
  const lead = line - firstNote;
  return lead > PICKUP_MIN_LEAD * beat && lead < (beatsPerBar - 0.5) * beat && windowMax(down, firstNote) < PICKUP_MAX_RATIO * windowMax(down, line);
}

/**
 * act: [beat, downbeat, compound] activations (0..1), one value per frame each; firstNote: start
 * of the music (s). Bars of 6 or 8 beats mean the beats were 8th notes: they are thinned to every
 * second beat (counted from each bar start).
 */
export function decodeBars(act: [Float32Array, Float32Array, Float32Array], firstNote: number, o: DecodeOptions = {}): BarResult | undefined {
  const raw = beatViterbi(act[0], o);
  if (raw.length < 4) return undefined;
  const db = atBeats(act[1], raw);
  // meter family: decoder score, plus a nudge toward the old estimate's family
  const hint = o.hintBeatsPerBar ? (o.hintBeatsPerBar % 3 === 0 ? 3 : 4) : undefined;
  let fam: 3 | 4 = 4;
  let best = -Infinity;
  for (const f of [3, 4] as const) {
    const sc = barViterbi(db, FAMILY[f]).score + (f === hint ? (o.hintBonus ?? 3) : 0);
    if (sc > best) [best, fam] = [sc, f];
  }
  const cost = o.offFamilyCost ?? 1;
  const bias: Record<number, number> = {};
  for (const m of [3, 4, 6, 8]) bias[m] = (m % 3 === 0) === (fam === 3) ? 0 : -cost;
  const { downs: rawDowns, meter } = barViterbi(db, [3, 4, 6, 8], 1e-3, bias);
  // thin 8th-note bars (6 or 8 beats) to every second beat
  const beats: number[] = [];
  const downs: number[] = [];
  for (let k = 0; k < rawDowns.length; k++) {
    const a = rawDowns[k];
    const b = k + 1 < rawDowns.length ? rawDowns[k + 1] : raw.length;
    const fast = meter[a] === 6 || meter[a] === 8;
    downs.push(beats.length);
    for (let i = a; i < b; i += fast ? 2 : 1) beats.push(raw[i]);
  }
  // beats before the first bar line (a decoder path can start mid-bar)
  if (rawDowns.length && rawDowns[0] > 0) {
    const lead = raw.slice(0, rawDowns[0]);
    beats.unshift(...lead);
    for (let k = 0; k < downs.length; k++) downs[k] += lead.length;
  }
  if (beats.length < 4 || !downs.length) return undefined;
  // the most common bar length (ties: the shorter); 6 or 8 beats: the beats were 8th notes
  const count = new Map<number, number>();
  for (const d of rawDowns) count.set(meter[d], (count.get(meter[d]) ?? 0) + 1);
  let mRaw = fam === 3 ? 3 : 4;
  let most = 0;
  for (const [m, c] of [...count].sort((x, y) => x[0] - y[0])) if (c > most) [mRaw, most] = [m, c];
  const beatsPerBar = mRaw === 6 || mRaw === 8 ? mRaw / 2 : mRaw;
  const comp = atBeats(act[2], raw);
  const compound = comp.reduce((s, x) => s + x, 0) / comp.length > 0.5;
  // the first bar line of the music, and whether the music starts with a pickup before it
  const ibis = raw.slice(1).map((t, i) => t - raw[i]).sort((x, y) => x - y);
  const ibi = ibis[ibis.length >> 1];
  let first = downs.findIndex((d) => beats[d] >= firstNote - 0.25 * ibi);
  if (first < 0) first = downs.length - 1;
  const pickup = soundsLikePickup(act[1], firstNote, beats[downs[first]], ibi, mRaw);
  return { beats, downs, beatsPerBar, compound, first, pickup };
}
