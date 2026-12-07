/**
 * Key signatures and spelling worked out from the notes, for sheets without key signatures placed
 * by hand:
 *
 * - `autoKeySections`: a long passage in another key (a modulation) gets its own key signature,
 *   so its notes are not all written with accidentals. A dynamic program over the measures, where
 *   a key change costs as much as SWITCH_COST accidentals, and a section must last MIN_SECTION
 *   measures; the first measure keeps the song's key.
 * - `spellingKeys`: a measure that borrows notes from a nearby key (♭VI, ♭VII, iv … in a major
 *   key) is spelled as in that key (A♭ rather than G♯ next to an E♭) without printing a key change.
 *   Only when it saves at least MIN_SPELL_SAVING accidentals, at most 3 fifths away.
 */

/** Pitch classes of the major scale with this many fifths (its relative minor has the same notes). */
function scaleOf(fifths: number): Set<number> {
  const tonic = (((fifths * 7) % 12) + 12) % 12;
  return new Set([0, 2, 4, 5, 7, 9, 11].map((s) => (tonic + s) % 12));
}
const SCALES = new Map<number, Set<number>>();
for (let f = -7; f <= 7; f++) SCALES.set(f, scaleOf(f));

/** Notes of a measure outside the key with this many fifths. */
export function accidentalCount(counts: number[], fifths: number): number {
  const sc = SCALES.get(fifths) ?? scaleOf(fifths);
  let n = 0;
  for (let pc = 0; pc < 12; pc++) if (!sc.has(pc)) n += counts[pc];
  return n;
}

/**
 * A minor key's raised 6th and 7th (A♮ and B♮ in C minor) are part of the key, not a sign of a
 * key change, so in a minor home key they count this much of an accidental.
 */
export const MINOR_RAISED_WEIGHT = 0.5;

// tuned on the Gangqinpu validation split (per-measure key signatures of 492 songs)
export const SWITCH_COST = 20;
export const MIN_SECTION = 8;
const FIFTHS = [-6, -5, -4, -3, -2, -1, 0, 1, 2, 3, 4, 5, 6];

/**
 * Key per measure: the song's key (`home`) unless a passage of at least MIN_SECTION measures reads
 * with clearly fewer accidentals in another key. `counts[m][pc]` = notes of pitch class pc starting
 * in measure m; `minorTonic`: the home key is minor with this tonic. Returns [measure, fifths] at each
 * change (the first is [0, home]).
 */
export function autoKeySections(counts: number[][], home: number, minorTonic?: number): [number, number][] {
  const n = counts.length;
  if (n < MIN_SECTION + 1) return [[0, home]];
  const hi = FIFTHS.indexOf(home);
  if (hi < 0) return [[0, home]];
  const raised = minorTonic === undefined ? [] : [(minorTonic + 9) % 12, (minorTonic + 11) % 12];
  const homeCost = (c: number[]) => accidentalCount(c, home) - raised.reduce((x, pc) => x + c[pc] * (1 - MINOR_RAISED_WEIGHT), 0);
  const cost = counts.map((c) => FIFTHS.map((f, k) => (k === hi ? homeCost(c) : accidentalCount(c, f))));
  // dp[m][k]: best total to measure m ending in key k; from[m][k]: key at m-1
  let dp = FIFTHS.map((_, k) => (k === hi ? cost[0][k] : Infinity));
  const from: number[][] = [];
  for (let m = 1; m < n; m++) {
    let bestK = 0;
    for (let k = 1; k < FIFTHS.length; k++) if (dp[k] < dp[bestK]) bestK = k;
    const next: number[] = [];
    const fm: number[] = [];
    for (let k = 0; k < FIFTHS.length; k++) {
      const stay = dp[k];
      const move = dp[bestK] + SWITCH_COST;
      next.push((stay <= move ? stay : move) + cost[m][k]);
      fm.push(stay <= move ? k : bestK);
    }
    from.push(fm);
    dp = next;
  }
  let k = 0;
  for (let j = 1; j < FIFTHS.length; j++) if (dp[j] < dp[k]) k = j;
  const path = new Array<number>(n);
  for (let m = n - 1; m >= 0; m--) {
    path[m] = FIFTHS[k];
    if (m > 0) k = from[m - 1][k];
  }
  // sections away from home shorter than MIN_SECTION go back to the key around them
  const out: [number, number][] = [[0, home]];
  let s = 0;
  for (let m = 1; m <= n; m++) {
    if (m < n && path[m] === path[s]) continue;
    const f = path[s];
    if (s > 0 && f !== home && m - s < MIN_SECTION) for (let x = s; x < m; x++) path[x] = out[out.length - 1][1];
    else if (f !== out[out.length - 1][1]) out.push([s, f]);
    s = m;
  }
  return out;
}

export const MIN_SPELL_SAVING = 2;

/**
 * Measures spelled in a nearby key: measure → fifths. `printedAt(m)` is the key signature in force.
 */
export function spellingKeys(counts: number[][], printedAt: (m: number) => number): Map<number, number> {
  const out = new Map<number, number>();
  counts.forEach((c, m) => {
    const f0 = printedAt(m);
    const base = accidentalCount(c, f0);
    if (base < MIN_SPELL_SAVING) return;
    let best = f0;
    let bestCost = base;
    for (let d = 1; d <= 3; d++)
      for (const f of [f0 - d, f0 + d]) {
        if (f < -7 || f > 7) continue;
        const x = accidentalCount(c, f);
        if (x < bestCost) {
          best = f;
          bestCost = x;
        }
      }
    if (best !== f0 && base - bestCost >= MIN_SPELL_SAVING) out.set(m, best);
  });
  return out;
}
