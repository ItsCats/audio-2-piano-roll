/**
 * Key signatures and spelling worked out from the notes, for sheets without key signatures placed
 * by hand:
 *
 * - `keySections`: the key of every measure, major or minor, from how much each note is heard. The likeliest path of keys
 *   through the song, where a change is dear and every measure away from the opening key costs a little (pieces come home,
 *   and a composer doesn't print a short visit to the next key). The opening has its own key: a piece in D♭ with a longer
 *   middle part in C♯ minor starts with flats.
 * - `autoKeySections`: the same for a song whose key is known (a band song's piano cover, notes without a song).
 *   A dynamic program over the measures, where a key change costs as much as SWITCH_COST accidentals, and a section must
 *   last MIN_SECTION measures; the first measure keeps the song's key.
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

/** A key signature from a measure on, and the key it is for. */
export interface KeySection {
  measure: number;
  fifths: number;
  mode: 'major' | 'minor';
  tonic: number;
}

/**
 * How unlikely a note is in a key, by its step above the tonic (-log of its share, the likeliest at 0): the mean of 425 pop
 * songs (POP909) and the published profiles for classical music (Temperley, after Kostka & Payne), rounded.
 */
const UNLIKELY = {
  major: [0, 3.7, 0.5, 3.4, 0.3, 0.7, 3.2, 0.1, 2.9, 0.7, 3.1, 0.9],
  minor: [0, 3.4, 0.7, 0.4, 3.2, 0.6, 3.1, 0, 1, 3, 1.2, 1.8],
};
/** Cost of another key signature, of the relative key (same signature), and of each measure away from the opening key. */
const CHANGE = 11;
const RELATIVE = 1;
const AWAY = 0.4;

/** The 24 keys: major and minor of each tonic, a key's relative right there in `rel`. */
const KEYS = Array.from({ length: 24 }, (_, i) => {
  const tonic = i >> 1;
  const mode = i % 2 ? ('minor' as const) : ('major' as const);
  const major = mode === 'minor' ? (tonic + 3) % 12 : tonic;
  return { tonic, mode, major, rel: mode === 'minor' ? major * 2 : ((tonic + 9) % 12) * 2 + 1, cost: Array.from({ length: 12 }, (_, pc) => UNLIKELY[mode][(pc - tonic + 12) % 12]) };
});

/** How much a note says about the key: long and loud ones more. */
export const keyWeight = (n: { dur: number; vel?: number }): number => Math.min(n.dur, 2) * (0.5 + (n.vel ?? 0.7));

/** The key of each measure as sections; `weights[m][pc]`: the sum of keyWeight of pitch class pc in measure m. */
export function keySections(weights: number[][]): KeySection[] {
  const n = weights.length;
  const sums = weights.map((w) => w.reduce((a, b) => a + b, 0));
  if (!sums.some((x) => x > 0)) return [];
  const cost = weights.map((w, m) => KEYS.map((k) => (sums[m] > 0 ? w.reduce((a, x, pc) => a + x * k.cost[pc], 0) / Math.sqrt(sums[m]) : 0)));
  let best = Infinity;
  let path: number[] = [];
  for (let home = 0; home < 24; home++) {
    let dp = KEYS.map((_, k) => (k === home ? cost[0][k] : Infinity));
    const from = new Uint8Array(n * 24);
    for (let m = 1; m < n; m++) {
      let b = 0;
      for (let k = 1; k < 24; k++) if (dp[k] < dp[b]) b = k;
      const next = new Array<number>(24);
      for (let k = 0; k < 24; k++) {
        const rel = KEYS[k].rel;
        let c = dp[k];
        let f = k;
        if (dp[rel] + RELATIVE < c) [c, f] = [dp[rel] + RELATIVE, rel];
        if (dp[b] + CHANGE < c) [c, f] = [dp[b] + CHANGE, b];
        next[k] = c + cost[m][k] + (sums[m] > 0 && KEYS[k].major !== KEYS[home].major ? AWAY : 0);
        from[m * 24 + k] = f;
      }
      dp = next;
    }
    let k = 0;
    for (let j = 1; j < 24; j++) if (dp[j] < dp[k]) k = j;
    if (dp[k] >= best) continue;
    best = dp[k];
    path = new Array<number>(n);
    for (let m = n - 1; m >= 0; m--) {
      path[m] = k;
      if (m) k = from[m * 24 + k];
    }
  }
  // one run per signature; the shortest under MIN_SECTION measures joins its longer neighbor, until none is left
  let runs: { from: number; to: number; major: number }[] = [];
  const join = () => {
    runs = runs.reduce<typeof runs>((out, r) => {
      const last = out[out.length - 1];
      if (last?.major === r.major) last.to = r.to;
      else out.push({ ...r });
      return out;
    }, []);
  };
  path.forEach((k, m) => runs.push({ from: m, to: m + 1, major: KEYS[k].major }));
  join();
  while (runs.length > 1) {
    const len = runs.map((r) => r.to - r.from);
    const i = len.indexOf(Math.min(...len));
    if (len[i] >= MIN_SECTION) break;
    runs[i].major = runs[i && (i === runs.length - 1 || len[i - 1] >= len[i + 1]) ? i - 1 : i + 1].major;
    join();
  }
  const out = runs.map((r): KeySection => {
    // the key most of its measures are in
    const count = new Map<number, number>();
    for (let m = r.from; m < r.to; m++) if (KEYS[path[m]].major === r.major) count.set(path[m], (count.get(path[m]) ?? 0) + 1);
    const k = KEYS[[...count].sort((a, b) => b[1] - a[1])[0]?.[0] ?? r.major * 2];
    const f = (r.major * 7) % 12;
    return { measure: r.from, fifths: f >= 6 ? f - 12 : f, mode: k.mode, tonic: k.tonic };
  });
  // six flats or six sharps: as the keys around it
  out.forEach((s, i) => {
    if (s.fifths === -6 && ((out[i - 1]?.fifths ?? 0) > 0 || (!i && (out[1]?.fifths ?? 0) > 0))) s.fifths = 6;
  });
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
