/**
 * Clefs and octave marks. A staff changes clef only at a bar line, only when that saves enough
 * ledger lines over at least two bars (dynamic programming with a switch cost and a minimum run
 * length, so a wobbling melody never flip-flops). Octave marks (8va / 8vb) cover very
 * high / very low passages, by the ledger lines they save.
 */
import { diatonic, spell } from './spelling';
import type { Chord, ClefSign, Ottava, StaffVoices } from './types';

/** Lines above and below each clef's staff, as diatonic numbers (C0 = 0). */
const STAFF_RANGE: Record<ClefSign, [number, number]> = { G: [30, 38], F: [18, 26] }; // E4–F5, G2–A3

export function ledgerLines(midi: number, clef: ClefSign, fifths = 0): number {
  const dn = diatonic(spell(midi, fifths));
  const [lo, hi] = STAFF_RANGE[clef];
  if (dn > hi) return Math.floor((dn - hi) / 2);
  if (dn < lo) return Math.floor((lo - dn) / 2);
  return 0;
}

const SWITCH_COST = 8;
/** Per bar in the staff's other clef, so a change has to pay off clearly. */
const AWAY_COST = 1;
const MIN_RUN = 2;

/** Clef per measure for one staff. `notesPerMeasure[m]` = MIDI numbers shown in measure m. */
export function chooseClefs(notesPerMeasure: number[][], defaultClef: ClefSign, allowChanges: boolean, fifths = 0): ClefSign[] {
  const n = notesPerMeasure.length;
  if (!allowChanges || !n) return new Array(n).fill(defaultClef);
  const clefs: ClefSign[] = ['G', 'F'];
  const cost = notesPerMeasure.map((ms) => clefs.map((c) => ms.reduce((s, x) => s + ledgerLines(x, c, fifths), 0) + (c === defaultClef ? 0 : AWAY_COST)));
  // state = clef index * 2 + (run length capped at MIN_RUN) - 1
  const S = clefs.length * MIN_RUN;
  const INF = 1e18;
  let dp = new Array(S).fill(INF);
  const back: Int8Array[] = [];
  for (let c = 0; c < 2; c++) dp[c * MIN_RUN] = cost[0][c] + (clefs[c] === defaultClef ? 0 : SWITCH_COST);
  for (let m = 1; m < n; m++) {
    const nd = new Array(S).fill(INF);
    const bk = new Int8Array(S).fill(-1);
    for (let s = 0; s < S; s++) {
      if (dp[s] >= INF) continue;
      const c = Math.floor(s / MIN_RUN);
      const r = (s % MIN_RUN) + 1;
      // stay
      const st = c * MIN_RUN + Math.min(r + 1, MIN_RUN) - 1;
      const v = dp[s] + cost[m][c];
      if (v < nd[st]) {
        nd[st] = v;
        bk[st] = s;
      }
      // switch (only after a run of MIN_RUN bars)
      if (r >= MIN_RUN) {
        const c2 = 1 - c;
        const s2 = c2 * MIN_RUN;
        const v2 = dp[s] + cost[m][c2] + SWITCH_COST;
        if (v2 < nd[s2]) {
          nd[s2] = v2;
          bk[s2] = s;
        }
      }
    }
    dp = nd;
    back.push(bk);
  }
  // prefer ending after a full run
  const endPenalty = (st: number) => ((st % MIN_RUN) + 1 >= MIN_RUN || n < MIN_RUN ? 0 : SWITCH_COST * 2);
  let best = 0;
  for (let st = 1; st < S; st++) if (dp[st] + endPenalty(st) < dp[best] + endPenalty(best)) best = st;
  const out: ClefSign[] = new Array(n);
  let s = best;
  for (let m = n - 1; m >= 0; m--) {
    out[m] = clefs[Math.floor(s / MIN_RUN)];
    if (m > 0) s = back[m - 1][s];
  }
  return out;
}

/**
 * Octave marks for one staff, by ledger lines saved. Each onset costs the reading of its chords'
 * ledger lines (next to nothing up to three lines, which pianists read all the time; a lot from
 * five), written as is or an octave in (8va in a treble clef, 8vb in a bass clef); a mark costs
 * OTTAVA_MARK_COST to start and a little per onset, so the marks chosen (dynamic programming over
 * the onsets of each clef's stretch) are the long ones over high / low passages and the short ones
 * over notes far off the staff. Like printed piano music, a few notes on ledger lines, and bass
 * octaves down to A1, stay on ledger lines. Notes of the
 * other voice under the mark are written an octave in too (at most three ledger lines the other
 * way). A mark starts and stops where nothing sounds across, has 2+ notes and stays within one
 * clef. Marks the start/stop chords and returns the runs.
 */
export const OTTAVA_MARK_COST = 10;
const OTTAVA_PER_ONSET = 0.5;
const OTTAVA_AWAY_MAX = 3;

/** Reading cost of a note `lines` ledger lines off the staff. */
const lineCost = (lines: number) => (lines <= 4 ? [0, 0, 0.5, 1.5, 3][lines] : 3 + 5 * (lines - 4) + ((lines - 5) * (lines - 4)) / 2);

/** Ledger lines above (dir 1) or below (dir -1) a clef's staff, 0 when on that side of it or on it. */
function linesOff(midi: number, clef: ClefSign, dir: 1 | -1): number {
  const dn = diatonic(spell(midi, 0));
  const [lo, hi] = STAFF_RANGE[clef];
  return dir > 0 ? Math.max(0, Math.floor((dn - hi) / 2)) : Math.max(0, Math.floor((lo - dn) / 2));
}

export function findOttavas(sv: StaffVoices, clefAt: (pos: number) => ClefSign, clefChangeAfter: (pos: number) => number): Ottava[] {
  const all: { c: Chord; v: number }[] = [];
  sv.voices.forEach((voice, v) => voice.forEach((c) => all.push({ c, v })));
  all.sort((a, b) => a.c.on - b.c.on || a.v - b.v);
  const onsets: { on: number; items: { c: Chord; v: number }[] }[] = [];
  for (const it of all) {
    const last = onsets[onsets.length - 1];
    if (last && last.on === it.c.on) last.items.push(it);
    else onsets.push({ on: it.c.on, items: [it] });
  }
  const n = onsets.length;
  // latest end of everything up to each onset: a mark may start or stop between k and k+1 only
  // when nothing sounds across
  const reach: number[] = [];
  let r = -Infinity;
  for (const g of onsets) {
    for (const it of g.items) r = Math.max(r, it.c.off);
    reach.push(r);
  }
  const cleanAfter = (k: number, limit: number) => k < 0 || reach[k] <= Math.min(k + 1 < n ? onsets[k + 1].on : Infinity, limit);
  // reading cost of an onset as written (0) or under the mark (1)
  const cost = (g: (typeof onsets)[number], clef: ClefSign): [number, number] => {
    const dir: 1 | -1 = clef === 'G' ? 1 : -1;
    const shift = clef === 'G' ? -12 : 12;
    let plain = 0;
    let marked = 0;
    for (const it of g.items) {
      let p = 0;
      let m = 0;
      for (const x of it.c.midis) {
        p = Math.max(p, lineCost(Math.max(linesOff(x, clef, 1), linesOff(x, clef, -1))));
        const away = linesOff(x + shift, clef, (-dir) as 1 | -1);
        if (away > OTTAVA_AWAY_MAX) m = Infinity;
        m = Math.max(m, lineCost(Math.max(linesOff(x + shift, clef, dir), away)));
      }
      plain += p;
      marked += m;
    }
    return [plain, marked + OTTAVA_PER_ONSET];
  };
  const runs: Ottava[] = [];
  let a = 0;
  while (a < n) {
    // one clef's stretch: onsets a..b
    const clef = clefAt(onsets[a].on);
    const limit = clefChangeAfter(onsets[a].on);
    let b = a;
    while (b + 1 < n && onsets[b + 1].on < limit) b++;
    const len = b - a + 1;
    const out = new Float64Array(len);
    const inn = new Float64Array(len);
    const backOut = new Int8Array(len); // 1: came from in
    const backIn = new Int8Array(len); // 1: came from in (else a new mark)
    for (let k = 0; k < len; k++) {
      const [c0, c1] = cost(onsets[a + k], clef);
      const clean = cleanAfter(a + k - 1, Infinity);
      const pOut = k ? out[k - 1] : 0;
      const pIn = k ? inn[k - 1] : Infinity;
      if (clean && pIn < pOut) {
        out[k] = pIn + c0;
        backOut[k] = 1;
      } else out[k] = pOut + c0;
      const start = clean ? pOut + OTTAVA_MARK_COST : Infinity;
      if (pIn <= start) {
        inn[k] = pIn + c1;
        backIn[k] = 1;
      } else inn[k] = start + c1;
    }
    let state = cleanAfter(b, limit) && inn[len - 1] < out[len - 1] ? 1 : 0;
    const marked = new Uint8Array(len);
    for (let k = len - 1; k >= 0; k--) {
      marked[k] = state;
      state = state ? backIn[k] : backOut[k];
    }
    for (let k = 0; k < len; k++) {
      if (!marked[k]) continue;
      let e = k;
      while (e + 1 < len && marked[e + 1]) e++;
      const items = onsets.slice(a + k, a + e + 1).flatMap((g) => g.items);
      if (items.reduce((s, x) => s + x.c.midis.length, 0) >= 2) {
        const stopItem = items.reduce((p, q) => (q.c.off > p.c.off || (q.c.off === p.c.off && q.v < p.v) ? q : p));
        const shift: 8 | -8 = clef === 'G' ? 8 : -8;
        onsets[a + k].items[0].c.ottavaStart = shift; // voice 1 first when both voices start here
        stopItem.c.ottavaStop = true;
        runs.push({ staff: sv.staff, shift, start: onsets[a + k].on, stop: stopItem.c.off });
      }
      k = e;
    }
    a = b + 1;
  }
  return runs;
}
