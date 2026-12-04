/**
 * Swing: eighth notes played long-short (the off-beat eighth late, near 2/3 of the beat) but written
 * as plain eighths with "Swing" at the top, the way printed music writes them. Without this a swung
 * piece comes out as a mix of triplets and dotted-eighth + 16th pairs, beat by beat.
 *
 * `detectSwing` looks at where the onsets fall inside the quarter-note beat. `warpQ` / `unwarpQ`
 * move positions between played and written time inside each quarter: the played off-beat point `s`
 * (e.g. 0.667) is written at 0.5, everything else in proportion. The sheet's TimeMap applies them
 * (grid.ts), so positions, the playback cursor and sheet edits all agree.
 */

/** Played off-beat point range that counts as swung (ratios about 1.4:1 to 2.6:1). */
const SWING_LO = 0.58;
const SWING_HI = 0.73;
/** Onsets closer than this (seconds) are one onset: chords count once. */
const SAME_ONSET = 0.035;
/** At least this many swung off-beats, and this share of all onsets. */
const MIN_SWUNG = 12;
const MIN_SHARE = 0.12;
/** Swung off-beats must outnumber straight off-beats by this factor. */
const OVER_STRAIGHT = 2.5;
/** Triplet-feel (1/3 points) or straight 16ths (1/4 points) above this share of the swung count: no swing. */
const MAX_OTHER = 0.35;

/**
 * The played off-beat point (0.58..0.73 of a quarter) when the onsets are clearly swung, else
 * undefined. `qOf` maps a song time to quarters on the sheet's beat grid (integer = on a beat).
 */
export function detectSwing(starts: readonly number[], qOf: (t: number) => number): number | undefined {
  const ts = [...starts].filter(Number.isFinite).sort((a, b) => a - b);
  const xs: number[] = [];
  let last = -Infinity;
  for (const t of ts) {
    if (t - last < SAME_ONSET) continue;
    last = t;
    const q = qOf(t);
    if (Number.isFinite(q)) xs.push(q - Math.floor(q));
  }
  if (!xs.length) return undefined;
  const swung = xs.filter((x) => x >= SWING_LO && x <= SWING_HI);
  const straight = xs.filter((x) => x >= 0.43 && x <= 0.55).length;
  const thirds = xs.filter((x) => x >= 0.29 && x <= 0.39).length;
  const sixteenths = xs.filter((x) => (x >= 0.19 && x < 0.29) || (x > 0.73 && x <= 0.81)).length;
  const n = swung.length;
  if (n < MIN_SWUNG || n < MIN_SHARE * xs.length || n < OVER_STRAIGHT * straight) return undefined;
  if (thirds > MAX_OTHER * n || sixteenths > MAX_OTHER * n) return undefined;
  const s = [...swung].sort((a, b) => a - b)[n >> 1];
  return Math.round(s * 1000) / 1000;
}

/** Played quarters → written quarters (the off-beat point `s` goes to the middle of the beat). */
export function warpQ(q: number, s: number): number {
  const k = Math.floor(q);
  const x = q - k;
  return k + (x < s ? (0.5 * x) / s : 0.5 + (0.5 * (x - s)) / (1 - s));
}

/** Written quarters → played quarters (the inverse of warpQ). */
export function unwarpQ(w: number, s: number): number {
  const k = Math.floor(w);
  const y = w - k;
  return k + (y < 0.5 ? 2 * y * s : s + 2 * (y - 0.5) * (1 - s));
}
