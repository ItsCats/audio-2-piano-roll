/**
 * Repeated-section agreement (notation only): songs repeat (verse 2 ≈ verse 1, the chorus three
 * times), and a transcription errs differently in each repeat. Sections of at least MIN_RUN bars that
 * come back nearly note for note are found from the written notes (bar-level similarity at one lag,
 * no transposition). Where one repeat of a bar differs from the others in a single place:
 * - a note a 16th or less from where the others have it moves there and takes their length (with
 *   two repeats only toward the plainer grid point: an 8th rather than a 16th);
 * - with three or more repeats that agree note for note, a note none of them has is left out.
 * Repeats that differ in more places (a new ending, other words, fills), another pitch played at one
 * onset, and bars with notes placed by a sheet edit are left as they are. Missing notes are not
 * added: a written note must stand for a note of the song. Only the sheet (and its MusicXML / PDF)
 * changes: the song's notes, the piano roll and playback do not.
 */
import { DIV, type QNote, type TimeMap } from './types';

/** Bars of a repeated section, at least. */
export const MIN_RUN = 4;
/**
 * Tuning (on the dev half of a score benchmark): BAR_SIM, the similarity of two bars (Dice, near
 * matches count NEAR_WEIGHT) for them to repeat; RUN_SIM, the mean similarity of a section's bars;
 * MAX_CHANGES, changes in one repeat of a bar at most (more: the repeats genuinely differ there).
 */
export const REPEAT_RULES = { BAR_SIM: 0.6, RUN_SIM: 0.7, MAX_CHANGES: 1 };
/** Notes a bar needs to count (empty or nearly empty bars match anything). */
const MIN_BAR_NOTES = 3;
/** Same pitch within this many divisions (a 16th): the same note, played early or late. */
const NEAR = 3;
const NEAR_WEIGHT = 0.5;
/** Changes in one repeat of a bar, at most this share of its notes (else they genuinely differ). */
const MAX_FIX_SHARE = 0.25;
/** Repeats of one bar, at most (more: an ostinato, where the voting would erase the tune over it). */
const MAX_GROUP = 6;
/** Bars between two repeats, at most (repeats further apart join through those in between). */
const MAX_LAG = 128;

interface Bar {
  m: number;
  start: number;
  len: number;
  notes: QNote[];
  /** The notes as keys midi · KEY + position in the bar, sorted (for barSimilarity). */
  keys: Int32Array;
}

/** Positions in a bar stay below this (in keys). */
const KEY = 1 << 12;
const USED = -0x7fffffff;
let restA = new Int32Array(64);
let restB = new Int32Array(64);

/**
 * Similarity of two bars' notes (positions relative to the bar start): Dice, where the same pitch
 * at the same place counts 1 and within NEAR divisions NEAR_WEIGHT. 0 when it can't reach `floor`.
 */
function barSimilarity(a: Bar, b: Bar, floor: number): number {
  const A = a.keys;
  const B = b.keys;
  const na = A.length;
  const nb = B.length;
  if (a.len !== b.len || na < MIN_BAR_NOTES || nb < MIN_BAR_NOTES || 2 * Math.min(na, nb) < floor * (na + nb)) return 0;
  if (restA.length < na) restA = new Int32Array(2 * na);
  if (restB.length < nb) restB = new Int32Array(2 * nb);
  // exact matches (both sorted); the rest for near ones
  let i = 0;
  let j = 0;
  let ra = 0;
  let rb = 0;
  let exact = 0;
  while (i < na && j < nb) {
    if (A[i] === B[j]) {
      exact++;
      i++;
      j++;
    } else if (A[i] < B[j]) restA[ra++] = A[i++];
    else restB[rb++] = B[j++];
  }
  while (i < na) restA[ra++] = A[i++];
  while (j < nb) restB[rb++] = B[j++];
  // near matches: the same pitch within NEAR, each note of b used once
  let near = 0;
  let lo = 0;
  for (let x = 0; x < ra; x++) {
    const v = restA[x];
    while (lo < rb && restB[lo] < v - NEAR) lo++;
    for (let y = lo; y < rb && restB[y] <= v + NEAR; y++) {
      if (restB[y] === USED) continue;
      restB[y] = USED;
      near++;
      break;
    }
  }
  return (2 * (exact + NEAR_WEIGHT * near)) / (na + nb);
}

/** The notes by bar. */
export function barsOf(notes: QNote[], time: TimeMap): Bar[] {
  let end = 0;
  for (const n of notes) end = Math.max(end, n.on + 1);
  const count = time.measureOf(Math.max(0, end - 1)) + 1;
  const bars: Bar[] = [];
  for (let m = 0; m < count; m++) bars.push({ m, start: time.measureStart(m), len: time.measureLenAt(m), notes: [], keys: new Int32Array(0) });
  for (const n of notes) bars[Math.min(count - 1, time.measureOf(n.on))].notes.push(n);
  for (const b of bars) b.keys = Int32Array.from(b.notes, (n) => n.midi * KEY + Math.max(0, Math.min(KEY - 2 * NEAR, n.on - b.start))).sort();
  return bars;
}

/**
 * Groups of bars that repeat each other: runs of ≥ MIN_RUN consecutive bar pairs at one lag of
 * MIN_RUN to MAX_LAG bars, joined across lags (verse 1 ~ verse 2 ~ verse 3; a run longer than its lag is a
 * section played several times in a row). Groups of more than MAX_GROUP bars are dropped.
 */
export function repeatGroups(bars: Bar[]): number[][] {
  const N = bars.length;
  const parent = bars.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const { BAR_SIM, RUN_SIM } = REPEAT_RULES;
  for (let d = MIN_RUN; d < N && d <= MAX_LAG; d++) {
    // runs of bar pairs (i, i + d) that repeat
    let from = -1;
    let sum = 0;
    for (let i = 0; i + d <= N; i++) {
      const s = i + d < N ? barSimilarity(bars[i], bars[i + d], BAR_SIM) : 0;
      if (s >= BAR_SIM) {
        if (from < 0) [from, sum] = [i, 0];
        sum += s;
      } else if (from >= 0) {
        if (i - from >= MIN_RUN && sum / (i - from) >= RUN_SIM) for (let k = from; k < i; k++) parent[find(k)] = find(k + d);
        from = -1;
      }
    }
  }
  const groups = new Map<number, number[]>();
  for (let i = 0; i < N; i++) {
    const r = find(i);
    let g = groups.get(r);
    if (!g) groups.set(r, (g = []));
    g.push(i);
  }
  return [...groups.values()].filter((g) => g.length >= 2 && g.length <= MAX_GROUP);
}

/** Finest grid a position needs inside its quarter (1 quarter, 2 8th, 3 triplet, 4 16th; 99 none). */
function gridRank(rel: number): number {
  const r = ((rel % DIV) + DIV) % DIV;
  return r === 0 ? 1 : r % 6 === 0 ? 2 : r % 4 === 0 ? 3 : r % 3 === 0 ? 4 : 99;
}

/**
 * The sheet's quantized notes with the repeats of each repeated bar written alike (see the header).
 * `triplets`: the quantizer's triplet quarters; a change is only made where the quarter's grid
 * (triplet or not) is the same in every repeat. Returns the notes unchanged when nothing applies.
 */
export function agreeRepeats(notes: QNote[], time: TimeMap, triplets: Set<number>): { notes: QNote[]; changed: number } {
  if (notes.length < 2 * MIN_RUN * MIN_BAR_NOTES) return { notes, changed: 0 };
  const bars = barsOf(notes, time);
  const groups = repeatGroups(bars);
  if (!groups.length) return { notes, changed: 0 };
  const remove = new Set<QNote>();
  const edits = new Map<QNote, { on: number; off: number }>();
  let changed = 0;
  const has = (b: Bar, midi: number, rel: number) => b.notes.find((n) => n.midi === midi && n.on - b.start === rel);
  const sigOf = (b: Bar) =>
    b.notes
      .map((n) => `${n.staff}:${n.midi}@${n.on - b.start}`)
      .sort()
      .join();
  for (const g of groups) {
    const inst = g.map((i) => bars[i]);
    if (inst.some((b) => b.len !== inst[0].len)) continue;
    // the quarters' grids must agree in every repeat
    const tripletSame = (rel: number) => {
      const q = (b: Bar) => triplets.has(Math.floor((b.start + rel) / DIV));
      return inst.every((b) => q(b) === q(inst[0]));
    };
    const k = inst.length;
    const sigs = inst.map(sigOf);
    for (let x = 0; x < k; x++) {
      const me = inst[x];
      // a bar with notes placed by a sheet edit is written as edited
      if (me.notes.some((n) => n.pinned)) continue;
      const others = inst.filter((_, i) => i !== x);
      // three or more repeats: the others agree note for note
      if (k >= 3 && sigs.some((sg, i) => i !== x && sg !== sigs[x === 0 ? 1 : 0])) continue;
      const plan: (() => void)[] = [];
      for (const n of me.notes) {
        const rel = n.on - me.start;
        if (!tripletSame(rel) || others.some((b) => has(b, n.midi, rel))) continue;
        // the others have this pitch at one nearby position: move there (two repeats: only to the plainer grid point)
        const near = others.map((b) => b.notes.find((y) => y.midi === n.midi && Math.abs(y.on - b.start - rel) <= NEAR && !has(me, n.midi, y.on - b.start)));
        if (near.every(Boolean)) {
          const rels = new Set(near.map((y, j) => y!.on - others[j].start));
          const to = [...rels][0];
          if (rels.size > 1 || !tripletSame(to) || (k === 2 && gridRank(to) >= gridRank(rel))) continue;
          const lens = new Set(near.map((y) => y!.off - y!.on));
          const len = lens.size === 1 ? [...lens][0] : n.off - n.on;
          if ((to + len) % DIV && !tripletSame(to + len)) continue;
          plan.push(() => edits.set(n, { on: me.start + to, off: me.start + to + len }));
          continue;
        }
        // spurious (three or more repeats): no other repeat has this pitch near here, nor anything at
        // this onset that this one lacks (another pitch played instead: a variation)
        const alone = (b: Bar) =>
          !b.notes.some((y) => y.midi === n.midi && Math.abs(y.on - b.start - rel) <= NEAR) &&
          b.notes.every((y) => y.staff !== n.staff || y.on - b.start !== rel || has(me, y.midi, rel));
        if (k >= 3 && others.every(alone)) plan.push(() => remove.add(n));
      }
      if (!plan.length || plan.length > Math.max(1, MAX_FIX_SHARE * me.notes.length) || plan.length > REPEAT_RULES.MAX_CHANGES) continue;
      for (const p of plan) p();
      changed += plan.length;
    }
  }
  if (!changed) return { notes, changed: 0 };
  const out: QNote[] = [];
  for (const n of notes) {
    if (remove.has(n)) continue;
    const e = edits.get(n);
    out.push(e ? { ...n, on: e.on, off: e.off } : n);
  }
  // one note per staff, pitch and onset, and same-pitch notes don't overlap (as quantize leaves
  // them); a note placed by a sheet edit keeps its place and length
  out.sort((a, b) => a.staff - b.staff || a.midi - b.midi || a.on - b.on || +!!b.pinned - +!!a.pinned);
  const res: QNote[] = [];
  for (let n of out) {
    const prev = res[res.length - 1];
    if (prev && prev.staff === n.staff && prev.midi === n.midi && prev.off > n.on) {
      if (prev.on === n.on || (prev.pinned && n.off <= prev.off)) {
        res[res.length - 1] = { ...prev, off: prev.pinned ? prev.off : Math.max(prev.off, n.off), src: [...(prev.src ?? []), ...(n.src ?? [])] };
        continue;
      }
      if (prev.pinned) n = { ...n, on: prev.off };
      else res[res.length - 1] = { ...prev, off: n.on };
    }
    res.push(n);
  }
  res.sort((a, b) => a.on - b.on || a.staff - b.staff || a.midi - b.midi);
  return { notes: res, changed };
}
