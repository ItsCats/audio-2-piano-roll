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
import { timeToBeat } from '../music/beats';

/**
 * Played off-beat points that count as swung (ratios about 1.4:1 to 3:1); the swing written is the
 * median, at most MAX_SWING (about 2.6:1): later off-beats are dotted 8th + 16th, the way a 3:1
 * long-short is written anyway (and the way written dotted rhythms sound).
 */
const SWING_LO = 0.58;
const SWING_HI = 0.76;
const MAX_SWING = 0.725;
/** Tracked beats on the swung off-beats sit at least this far (in beats) before the real beats. */
const SHIFT_MIN = 0.27;
/** Off-beats after this are 16ths (straight 16th runs, dotted rhythms). */
const SIXTEENTH_LO = 0.79;
/** Onsets closer than this (seconds) are one onset: chords count once. */
const SAME_ONSET = 0.035;
/** At least this many swung off-beats, and this share of all onsets. */
const MIN_SWUNG = 12;
const MIN_SHARE = 0.12;
/** Half-speed beats: onsets halfway between tracked beats per onset on them, at least. */
const MIN_MID = 0.5;
/** Interquartile range of the swung off-beat points, at most (beats). */
const MAX_SPREAD = 0.07;
/** On-beat onsets per swung off-beat, at least. */
const MIN_ON_BEAT = 0.8;
/** Swung off-beats must outnumber straight off-beats by this factor. */
const OVER_STRAIGHT = 2.5;
/** Triplet-feel (1/3 points) or straight 16ths (1/4 points) above this share of the swung count: no swing. */
const MAX_OTHER = 0.35;
/** Tracker on the off-beats: the real beats' bump holds this share of all onsets, and of those near it. */
const MIN_TIGHT_SHARE = 0.15;
const MIN_TIGHT_OF_WIDE = 0.6;

/**
 * The played off-beat point (0.58..0.73 of a quarter) when the onsets are clearly swung, else
 * undefined. `qOf` maps a song time to quarters on the sheet's beat grid (integer = on a beat).
 */
export function detectSwing(starts: readonly number[], qOf: (t: number) => number): number | undefined {
  return swingOfFractions(fractions(starts, qOf));
}

/**
 * Swing when the beat tracker followed the swung off-beats instead of the beats (it happens: the
 * off-beat is often the louder one). Then the real beats sit about 1/3 of a beat after the tracked
 * ones, which alone looks like triplets. Returns the played off-beat point and `shift`, how far
 * (in beats, 0.27..0.42) the real beats are after the tracked ones; shift 0 when they are on the beat.
 */
export function detectSwingAnyPhase(starts: readonly number[], qOf: (t: number) => number): { swing: number; shift: number } | undefined {
  const xs = fractions(starts, qOf);
  const s = swingOfFractions(xs);
  if (s) return { swing: s, shift: 0 };
  const near = xs.filter((x) => x >= SHIFT_MIN - 0.02 && x <= 1 - SWING_LO + 0.03).sort((a, b) => a - b);
  if (near.length < MIN_SWUNG) return undefined;
  const c = near[near.length >> 1];
  if (c < SHIFT_MIN || c > 1 - SWING_LO) return undefined;
  // a sharp bump there, not loosely played notes spread around the beat
  const tight = xs.filter((x) => Math.abs(x - c) <= 0.06).length;
  const wide = xs.filter((x) => x >= 0.2 && x <= 0.55).length;
  if (tight < MIN_TIGHT_SHARE * xs.length || tight < MIN_TIGHT_OF_WIDE * wide) return undefined;
  const s2 = swingOfFractions(xs.map((x) => (x - c + 1) % 1));
  return s2 ? { swing: s2, shift: Math.round(c * 1000) / 1000 } : undefined;
}

/**
 * Whether the tracked beats are half the speed of the music's beats: about as many onsets halfway
 * between tracked beats as on them (the doubled beats then carry notes on every beat).
 */
export function halfSpeedBeats(starts: readonly number[], qOf: (t: number) => number): boolean {
  const xs = fractions(starts, qOf);
  const on = xs.filter((x) => x < 0.1 || x > 0.9).length;
  const mid = xs.filter((x) => x >= 0.42 && x <= 0.58).length;
  return on >= MIN_SWUNG && mid >= MIN_MID * on;
}

/** Where the onsets fall inside the beat (0..1), chords counted once. */
function fractions(starts: readonly number[], qOf: (t: number) => number): number[] {
  const ts = [...starts].filter(Number.isFinite).sort((a, b) => a - b);
  const xs: number[] = [];
  let last = -Infinity;
  for (const t of ts) {
    if (t - last < SAME_ONSET) continue;
    last = t;
    const q = qOf(t);
    if (Number.isFinite(q)) xs.push(q - Math.floor(q));
  }
  return xs;
}

function swingOfFractions(xs: number[]): number | undefined {
  if (!xs.length) return undefined;
  const swung = xs.filter((x) => x >= SWING_LO && x <= SWING_HI);
  const straight = xs.filter((x) => x >= 0.43 && x <= 0.55).length;
  const thirds = xs.filter((x) => x >= 0.29 && x <= 0.39).length;
  const sixteenths = xs.filter((x) => (x >= 0.19 && x < 0.29) || (x > SIXTEENTH_LO && x <= 0.84)).length;
  const n = swung.length;
  if (n < MIN_SWUNG || n < MIN_SHARE * xs.length || n < OVER_STRAIGHT * straight) return undefined;
  if (thirds > MAX_OTHER * n || sixteenths > MAX_OTHER * n) return undefined;
  // swung 8ths come after an on-beat note most of the time (a long-short pair); off-beats without
  // their beats are a tracker off the beat (e.g. quarter notes counted in dotted quarters)
  const onBeat = xs.filter((x) => x < 0.1 || x > 0.9).length;
  if (onBeat < MIN_ON_BEAT * n) return undefined;
  // the late off-beats centre on the 16th before the beat: dotted 8th + 16th, not swing
  const late = xs.filter((x) => x >= SWING_LO && x <= SIXTEENTH_LO).sort((a, b) => a - b);
  if (late[late.length >> 1] > MAX_SWING) return undefined;
  // one long-short ratio, played steadily (a beat grid drifting against straight playing spreads them)
  const sorted = [...swung].sort((a, b) => a - b);
  if (sorted[Math.floor(0.75 * (n - 1))] - sorted[Math.floor(0.25 * (n - 1))] > MAX_SPREAD) return undefined;
  const s = sorted[n >> 1];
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

/** Beats around a beat (each side) whose onsets vote on whether the tracker sat on the off-beats there. */
const LOCAL_SPAN = 4;

/**
 * Swing when the beat tracker followed the swung off-beats in some stretches only (it jumps there
 * and back): the tracked beats in those stretches move onto the real beats (by the same part of a
 * beat each), then the whole song must pass `detectSwing`. `tb` maps a time to tracked beats
 * (integer = on a tracked beat). Returns the moved beats and the swing, or undefined.
 */
export function swingWithLocalShifts(starts: readonly number[], beats: readonly number[], tb: (t: number) => number): { beats: number[]; swing: number } | undefined {
  const B = beats.length;
  if (B < 2 * LOCAL_SPAN + 1) return undefined;
  const on = new Array<number>(B).fill(0);
  const sh = new Array<number>(B).fill(0);
  const shX: number[][] = Array.from({ length: B }, () => []);
  const ts = [...starts].filter(Number.isFinite).sort((a, b) => a - b);
  let last = -Infinity;
  for (const t of ts) {
    if (t - last < SAME_ONSET) continue;
    last = t;
    const q = tb(t);
    const k = Math.floor(q);
    if (!(k >= 0 && k < B)) continue;
    const x = q - k;
    if (x >= SWING_LO && x <= SWING_HI) on[k]++;
    else if (x >= SHIFT_MIN && x <= 1 - SWING_LO) {
      sh[k]++;
      shX[k].push(x);
    }
  }
  const shifted = new Array<boolean>(B).fill(false);
  const xs: number[] = [];
  for (let k = 0; k < B; k++) {
    let a = 0;
    let b = 0;
    for (let j = Math.max(0, k - LOCAL_SPAN); j <= Math.min(B - 1, k + LOCAL_SPAN); j++) {
      a += on[j];
      b += sh[j];
    }
    if (b >= 3 && b >= 2 * a) {
      shifted[k] = true;
      xs.push(...shX[k]);
    }
  }
  if (xs.length < 4) return undefined;
  const c = [...xs].sort((a, b) => a - b)[xs.length >> 1];
  const moved: number[] = beats.map((x, i) => (shifted[i] ? x + c * (i + 1 < B ? beats[i + 1] - x : x - beats[i - 1]) : x));
  for (let i = 1; i < B; i++) if (!(moved[i] > moved[i - 1])) return undefined;
  const bpm = 60 / ((moved[B - 1] - moved[0]) / (B - 1));
  const swing = detectSwing(starts, (t) => timeToBeat(moved, t, bpm));
  return swing ? { beats: moved, swing } : undefined;
}
