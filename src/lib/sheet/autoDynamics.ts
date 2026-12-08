/**
 * Dynamics read from how loud the notes are (display option, display.ts): a sparse set of level
 * marks (mostly p, mp, mf, f) and hairpins for steady rises and falls, like a person writing the
 * dynamics of a performance down. Display only: the marks go on the Score (Score.autoMarks), never
 * into Arrangement.marks, so nothing is baked into the velocities (marks.ts bakeDynamic).
 *
 * How: the loudness of each bar (both hands; each hand measured against its own typical velocity,
 * so a softer accompaniment or a bar without it doesn't read as a change), then the bars split into
 * a few stretches that are level or a steady ramp (least squares with a cost per stretch, at least
 * two bars each), each level stretch named by the nearest dynamic, with some give before a new mark
 * is written. A ramp of about a dynamic step or more is a hairpin into the next stretch. Songs whose
 * velocities hardly vary (a file from notation software without dynamics) get no marks; marks
 * written on the sheet (sheet editing, an imported score) win, and nearby inferred ones are dropped.
 *
 * Tuned on public-domain / CC0 piano scores from PDMX whose MIDI renderings carry their dynamics
 * (the round-trip harness's dev half, 81 scores with dynamics and no repeats): the level in force at
 * each note is the score's own 77 % of the time (within one step 94 %; one mark at the start: 25 %),
 * 52 % of the score's level changes are found within two bars and 86 % of the ones written are
 * there; 6 marks per 100 bars (the scores: 11) and 1.3 hairpins (5). Uneven playing at one level
 * (random velocities, 120 pieces) gets 0.2 extra marks per 100 bars.
 */
import type { DynamicValue, Note, SheetMark } from '../music/types';
import type { Score } from './types';

export const AUTO_DYN = {
  /** Cost of one more stretch (squared velocity × bars). */
  penalty: 0.016,
  /** Extra cost of a ramp over a level stretch (fraction of `penalty`). */
  rampExtra: 0.5,
  /** Shortest stretch in bars. */
  minBars: 2,
  /** Longest stretch in bars (keeps the search linear in the song's length). */
  maxBars: 64,
  /** Smallest rise or fall of a ramp written as a hairpin (velocity 0..1). */
  minRamp: 0.08,
  /** How far past the edge of the current dynamic's band a level must be for a new mark. */
  margin: 0.035,
  /** …and at least this far from the level the mark in force was read from. */
  minStep: 0.07,
  /** Velocities of each hand spread less than this (standard deviation): no dynamics at all. */
  minSpread: 0.02,
  /** A bar's weight is its number of notes / fullNotes (a bar's mean is surer with more notes), at most maxWeight. */
  fullNotes: 6,
  maxWeight: 4,
  /** Weight of the right hand when both hands play (the tune usually sets the dynamic). */
  rightWeight: 0.65,
  /** User marks this many bars away or closer drop an inferred one. */
  userReach: 2,
};

/** Dynamics written automatically, and the upper edge of the velocity band of each (0..1). */
const BANDS: { value: DynamicValue; upTo: number; mid: number }[] = [
  { value: 'pp', upTo: 0.31, mid: 0.27 },
  { value: 'p', upTo: 0.45, mid: 0.4 },
  { value: 'mp', upTo: 0.555, mid: 0.5 },
  { value: 'mf', upTo: 0.665, mid: 0.61 },
  { value: 'f', upTo: 0.8, mid: 0.73 },
  { value: 'ff', upTo: Infinity, mid: 0.86 },
];

/** The dynamic of a velocity level (0..1). */
export function dynamicOfLevel(x: number): DynamicValue {
  return BANDS.find((b) => x < b.upTo)!.value;
}

/** Whether level x lies inside dynamic d's band widened by `margin` (no new mark needed). */
function within(d: DynamicValue, x: number, margin: number): boolean {
  const i = BANDS.findIndex((b) => b.value === d);
  const lo = i > 0 ? BANDS[i - 1].upTo : -Infinity;
  return x >= lo - margin && x < BANDS[i].upTo + margin;
}

interface Seg {
  a: number;
  /** Exclusive. */
  b: number;
  ramp: boolean;
  /** Fitted level at the start and the end of the stretch. */
  y0: number;
  y1: number;
  mean: number;
}

/**
 * Splits weighted bar levels into level stretches and ramps (optimal under a cost per stretch).
 * Bars with no weight (no notes) go with their neighbours.
 */
export function segmentLevels(x: number[], w: number[], p = AUTO_DYN): Seg[] {
  const n = x.length;
  // prefix sums of w, w·t, w·t², w·x, w·t·x, w·x²
  const S = Array.from({ length: 6 }, () => new Float64Array(n + 1));
  for (let i = 0; i < n; i++) {
    const t = i;
    const v = [w[i], w[i] * t, w[i] * t * t, w[i] * x[i], w[i] * t * x[i], w[i] * x[i] * x[i]];
    for (let k = 0; k < 6; k++) S[k][i + 1] = S[k][i] + v[k];
  }
  const sum = (k: number, a: number, b: number) => S[k][b] - S[k][a];
  const fit = (a: number, b: number, ramp: boolean) => {
    const W = sum(0, a, b);
    if (W <= 1e-9) return { cost: 0, y0: NaN, y1: NaN, mean: NaN };
    const mean = sum(3, a, b) / W;
    const constCost = Math.max(0, sum(5, a, b) - W * mean * mean);
    if (!ramp) return { cost: constCost, y0: mean, y1: mean, mean };
    const T = sum(1, a, b) / W;
    const stt = sum(2, a, b) - W * T * T;
    if (stt <= 1e-9) return { cost: Infinity, y0: mean, y1: mean, mean };
    const slope = (sum(4, a, b) - W * T * mean) / stt;
    const cost = Math.max(0, constCost - slope * slope * stt);
    return { cost, y0: mean + slope * (a - T), y1: mean + slope * (b - 1 - T), mean };
  };
  const best = new Float64Array(n + 1).fill(Infinity);
  const from = new Int32Array(n + 1).fill(-1);
  const kind = new Uint8Array(n + 1);
  best[0] = 0;
  for (let b = 1; b <= n; b++) {
    for (let a = Math.max(0, b - p.maxBars); a < b; a++) {
      if (!Number.isFinite(best[a])) continue;
      // the last stretch may be shorter (the song's end), others at least minBars
      if (b - a < p.minBars && !(a === 0 && b === n)) continue;
      const c0 = best[a] + fit(a, b, false).cost + p.penalty;
      if (c0 < best[b]) [best[b], from[b], kind[b]] = [c0, a, 0];
      if (b - a >= Math.max(2, p.minBars)) {
        const c1 = best[a] + fit(a, b, true).cost + p.penalty * (1 + p.rampExtra);
        if (c1 < best[b]) [best[b], from[b], kind[b]] = [c1, a, 1];
      }
    }
  }
  const segs: Seg[] = [];
  for (let b = n; b > 0 && from[b] >= 0; b = from[b]) {
    const a = from[b];
    const f = fit(a, b, kind[b] === 1);
    segs.push({ a, b, ramp: kind[b] === 1, y0: f.y0, y1: f.y1, mean: f.mean });
  }
  return segs.reverse();
}

/**
 * Inferred dynamics of a Score from its notes' velocities (Note.vel; the sound before articulations
 * when they changed it). `userMarks`: the marks written on the sheet, which win.
 */
export function autoDynamics(score: Score, notes: Pick<Note, 'id' | 'vel' | 'artBase'>[], userMarks?: SheetMark[], p = AUTO_DYN): SheetMark[] {
  const t = score.time;
  const nm = score.measureCount;
  const velOf = new Map(notes.map((n) => [n.id, n.artBase?.vel ?? n.vel]));
  // struck notes: [measure, staff, vel, pos]
  const struck: { m: number; staff: 1 | 2; vel: number; pos: number }[] = [];
  for (const q of score.notes) {
    let v = -1;
    for (const id of q.src ?? []) v = Math.max(v, velOf.get(id) ?? -1);
    if (!(v >= 0) || !Number.isFinite(v)) continue;
    struck.push({ m: Math.min(nm - 1, t.measureOf(q.on)), staff: q.staff, vel: v, pos: q.on });
  }
  if (struck.length < 8) return [];
  // velocities that hardly vary within each hand carry no dynamics (a notation program's export)
  const sdOf = (xs: number[]) => {
    if (xs.length < 2) return 0;
    const mu = xs.reduce((a, b) => a + b, 0) / xs.length;
    return Math.sqrt(xs.reduce((a, b) => a + (b - mu) * (b - mu), 0) / xs.length);
  };
  if (Math.max(...[1, 2].map((st) => sdOf(struck.filter((x) => x.staff === st).map((x) => x.vel)))) < p.minSpread) return [];
  // each hand against its own median, so texture changes don't read as dynamics
  const median = (xs: number[]) => {
    if (!xs.length) return NaN;
    const s = [...xs].sort((a, b) => a - b);
    return s.length % 2 ? s[s.length >> 1] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
  };
  const med = [1, 2].map((s) => median(struck.filter((x) => x.staff === s).map((x) => x.vel)));
  const hw = [p.rightWeight, 1 - p.rightWeight];
  const ref = Number.isNaN(med[1]) ? med[0] : Number.isNaN(med[0]) ? med[1] : hw[0] * med[0] + hw[1] * med[1];
  const sums = Array.from({ length: nm }, () => [
    [0, 0],
    [0, 0],
  ]);
  const firstOn = new Array<number>(nm).fill(Infinity);
  for (const s of struck) {
    const h = sums[s.m][s.staff - 1];
    h[0] += s.vel;
    h[1]++;
    firstOn[s.m] = Math.min(firstOn[s.m], s.pos);
  }
  const x: number[] = [];
  const w: number[] = [];
  for (let m = 0; m < nm; m++) {
    let dev = 0;
    let wt = 0;
    let count = 0;
    for (const h of [0, 1]) {
      const [sv, c] = sums[m][h];
      if (!c) continue;
      dev += hw[h] * (sv / c - med[h]);
      wt += hw[h];
      count += c;
    }
    x.push(wt ? ref + dev / wt : ref);
    w.push(wt ? Math.min(p.maxWeight, count / p.fullNotes) : 0);
  }
  const segs = segmentLevels(x, w, p);
  const out: SheetMark[] = [];
  const firstBar = firstOn.findIndex((f) => Number.isFinite(f));
  // marks go at the bar line (the very first at the first note: a pickup)
  const posOf = (m: number) => (m === firstBar ? firstOn[m] : t.measureStart(m));
  let lastOff = 0;
  for (const q of score.notes) lastOff = Math.max(lastOff, q.off);
  let cur: DynamicValue | null = null;
  /** The level the mark in force was read from. */
  let curLevel = NaN;
  let n = 0;
  const dyn = (m: number, level: number) => {
    const value = dynamicOfLevel(level);
    out.push({ id: `auto-dyn-${n++}`, kind: 'dyn', pos: posOf(m), staff: 0, value });
    cur = value;
    curLevel = level;
  };
  /** A new mark for this level: outside the band in force (with some give) and far enough from its level. */
  const changes = (level: number) => cur === null || (!within(cur, level, p.margin) && Math.abs(level - curLevel) >= p.minStep);
  for (let i = 0; i < segs.length; i++) {
    const sg = segs[i];
    if (!Number.isFinite(sg.mean)) continue;
    const m0 = Math.max(sg.a, firstBar);
    if (!sg.ramp || Math.abs(sg.y1 - sg.y0) < p.minRamp) {
      if (changes(sg.mean)) dyn(m0, sg.mean);
      continue;
    }
    // a ramp: its starting level (when it differs from the one in force), a hairpin over it, and
    // the level it reaches (the next level stretch, or its own end)
    if (changes(sg.y0)) dyn(m0, sg.y0);
    const next = segs[i + 1];
    const endLevel = next && !next.ramp && Number.isFinite(next.mean) ? next.mean : sg.y1;
    const dir = sg.y1 > sg.y0 ? 'cresc' : 'dim';
    if ((dir === 'cresc') !== (endLevel > sg.y0) || !changes(endLevel)) continue;
    const pos = posOf(m0);
    const end = next ? t.measureStart(sg.b) : lastOff;
    if (end > pos) out.push({ id: `auto-wedge-${n++}`, kind: 'wedge', pos, end, staff: 0, dir });
    if (next && !next.ramp && Number.isFinite(next.mean)) {
      dyn(next.a, next.mean);
      i++;
    }
  }
  return dropNearUser(out, userMarks, score, p.userReach);
}

/** Inferred marks near a dynamic or hairpin written on the sheet are dropped (the written ones win). */
function dropNearUser(auto: SheetMark[], user: SheetMark[] | undefined, score: Score, reach: number): SheetMark[] {
  const u = (user ?? []).filter((m) => m.kind === 'dyn' || m.kind === 'wedge');
  if (!u.length) return auto;
  const t = score.time;
  const bar = (pos: number) => t.measureOf(pos);
  const spans = u.map((m) => [bar(m.pos), bar(m.kind === 'wedge' ? Math.max(m.pos, m.end - 1) : m.pos)] as const);
  const near = (a: number, b: number) => spans.some(([ua, ub]) => a <= ub + reach && b >= ua - reach);
  return auto.filter((m) => {
    if (m.kind === 'dyn') return !near(bar(m.pos), bar(m.pos));
    if (m.kind === 'wedge') return !near(bar(m.pos), bar(Math.max(m.pos, m.end - 1)));
    return true;
  });
}
