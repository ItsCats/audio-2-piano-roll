/**
 * Reads how notes are played: bows (hammer-ons, pull-offs, ties), slides, bends, vibrato, and the letters and
 * amounts written over the tab. A second small network of our own (tools/tab-reader, trained only on tabs we
 * drew) looks at a band around every string and every row over the tab, and says for every 4 px which marks run
 * through it. Here the marks are given to their notes. The network call is passed in.
 */
import { boxBlur, type Gray } from './gray';
import { HEAD, PAD, SP } from './strip';
import { MUTED, STEP, type ReadNumber } from './digits';

export const MARK_BAND = 64;
export const KINDS = ['slur', 'slide_up', 'slide_down', 'bend', 'release', 'wave', 'h', 'p', 's', 'b', 'r', 't', 'full', 'half', 'more', 'quarter'] as const;
export type Kind = (typeof KINDS)[number];
/** columns per call; neighbouring calls overlap */
const CHUNK = 1024;
const OVER = 160;

/** x is [bands, 1, 64, width]; returns [bands, 16, width / 4] before the sigmoid */
export type RunMarks = (x: Float32Array, bands: number, width: number) => Promise<Float32Array>;

/** How a number is marked on the picture. */
export interface NumberMarks {
  /** joined to the number before on its string by a bow or a slide, or tapped */
  from?: 'slur' | 'slide' | 'tap';
  /** bent; semitones when it is written, and whether it comes back down */
  bend?: { amount?: number; release?: true };
  vibrato?: true;
}

/** a mark on a band, from x = a to b (px) */
export interface Run {
  a: number;
  b: number;
  p: number;
}

/** A band around a row of the tall strip (its middle on row `mid`), at an even strength. */
export function markBand(tall: Gray, mid: number): Float32Array {
  const { w } = tall;
  const cut = new Float32Array(MARK_BAND * w);
  for (let y = 0; y < MARK_BAND; y++) {
    const o = Math.max(0, Math.min(tall.h - 1, mid - MARK_BAND / 2 + y)) * w;
    for (let x = 0; x < w; x++) cut[y * w + x] = tall.data[o + x];
  }
  const g: Gray = { w, h: MARK_BAND, data: cut };
  const b = boxBlur(g, 12).data;
  const sq = new Float32Array(cut.length);
  for (let i = 0; i < cut.length; i++) {
    cut[i] -= b[i];
    sq[i] = cut[i] * cut[i];
  }
  const e = boxBlur({ w, h: MARK_BAND, data: sq }, 40, 20).data;
  for (let i = 0; i < cut.length; i++) cut[i] = Math.max(-4, Math.min(4, cut[i] / (Math.sqrt(Math.max(0, e[i])) + 4)));
  return cut;
}

/** Every mark, per band (the HEAD rows over the tab first, then the strings) and kind. */
export async function findMarks(tall: Gray, strings: number, run: RunMarks): Promise<Record<Kind, Run[]>[]> {
  const bands = Array.from({ length: HEAD + strings }, (_, i) => markBand(tall, (PAD + i) * SP));
  const n = bands.length;
  const cols = Math.ceil(tall.w / STEP);
  const width = Math.min(CHUNK, cols * STEP);
  const P = bands.map(() => new Float32Array(KINDS.length * cols));
  for (let x0 = 0; ; x0 += CHUNK - 2 * OVER) {
    const from = Math.max(0, Math.min(x0, cols * STEP - width));
    const x = new Float32Array(n * MARK_BAND * width);
    bands.forEach((b, i) => {
      for (let y = 0; y < MARK_BAND; y++) x.set(b.subarray(y * tall.w + from, y * tall.w + Math.min(tall.w, from + width)), (i * MARK_BAND + y) * width);
    });
    const r = await run(x, n, width);
    const wc = width / STEP;
    const c0 = from / STEP;
    const a = from === 0 ? 0 : OVER / STEP;
    const b = from + width >= cols * STEP ? wc : wc - OVER / STEP;
    for (let i = 0; i < n; i++) for (let k = 0; k < KINDS.length; k++) for (let j = a; j < b; j++) P[i][k * cols + c0 + j] = 1 / (1 + Math.exp(-r[(i * KINDS.length + k) * wc + j]));
    if (from + width >= cols * STEP) break;
  }
  return P.map((p, i) => {
    const found = Object.fromEntries(KINDS.map((k, q) => [k, runsOf(p.subarray(q * cols, (q + 1) * cols))])) as Record<Kind, Run[]>;
    // a letter or a wave in the middle of a word (a title, somebody's name) is none
    if (i < HEAD) for (const k of ALONE) if (found[k].length) found[k] = found[k].filter((r) => standsAlone(bands[i], tall.w, r));
    // (the bit of string between two numbers can look like a slide line, but it is flat)
    else for (const k of ['slide_up', 'slide_down'] as const) if (found[k].length) found[k] = found[k].filter((r) => isSlide(bands[i], tall.w, r, k === 'slide_up' ? 1 : -1));
    return found;
  });
}

/** the least `rise` of a slide line (px) */
const SLANT = 0.7;
/** this sure, it is one even where the slant can't be seen (squeezed between two numbers) */
const SURE_SLIDE = 0.88;

/** A slide line, going up or down as it was read, and not a flat bit of string or nothing at all. */
export const isSlide = (band: Float32Array, w: number, r: Run, up: 1 | -1): boolean => r.p >= SURE_SLIDE || rise(band, w, r) * up >= SLANT;

/** How far a line in a run climbs from left to right (px, less than 0: falls). The columns with a number in them don't count. */
function rise(band: Float32Array, w: number, r: Run): number {
  const a = Math.max(0, r.a - 2);
  const b = Math.min(w, r.b + 2);
  const mid0 = MARK_BAND / 2;
  // light on dark or dark on light
  let sign = 0;
  for (let y = mid0 - 9; y < mid0 + 9; y++) for (let x = a; x < b; x++) sign += band[y * w + x] ** 3;
  sign = Math.sign(sign) || 1;
  let n = 0;
  let sx = 0;
  let sy = 0;
  let sxx = 0;
  let sxy = 0;
  for (let x = a; x < b; x++) {
    let most = 0;
    for (let y = mid0 - 10; y <= mid0 + 10; y++) most = Math.max(most, sign * band[y * w + x]);
    if (most < 0.6) continue;
    let ink = 0;
    let at = 0;
    let rows = 0;
    for (let y = mid0 - 10; y <= mid0 + 10; y++) {
      const v = sign * band[y * w + x];
      if (v < 0.4 * most) continue;
      rows++;
      ink += v;
      at += v * (mid0 - y);
    }
    if (rows > 8) continue;
    n++;
    sx += x;
    sy += at / ink;
    sxx += x * x;
    sxy += (x * at) / ink;
  }
  const d = n * sxx - sx * sx;
  return n >= 7 && d > 0 ? ((n * sxy - sx * sy) / d) * (n - 1) : 0;
}

const ALONE: readonly Kind[] = ['wave', 'h', 'p', 's', 't'];
/** gaps up to this wide are still the same word (px; a letter over the tab is about 10 wide) */
const WORD_GAP = 9;

/** Whether what is drawn at a run ends about where the run does. */
export function standsAlone(band: Float32Array, w: number, r: Run): boolean {
  const ink = (x: number) => {
    let m = 0;
    for (let y = MARK_BAND / 2 - 9; y < MARK_BAND / 2 + 9; y++) m = Math.max(m, Math.abs(band[y * w + x]));
    return m;
  };
  const a = Math.max(0, r.a);
  const b = Math.min(w, r.b);
  const own: number[] = [];
  for (let x = a; x < b; x++) own.push(ink(x));
  const least = 0.5 * (own.sort((p, q) => p - q)[Math.floor(own.length * 0.75)] ?? 0);
  // how far the ink goes on to one side
  const beyond = (from: number, step: number): number => {
    let last = from;
    for (let x = from; x >= 0 && x < w && Math.abs(x - last) <= WORD_GAP; x += step) if (ink(x) >= least) last = x;
    return Math.abs(last - from);
  };
  return beyond(a, -1) + beyond(b - 1, 1) <= 1.2 * SP;
}

/** Columns in a row that are likelier than not, as px; one missing column doesn't cut a run. */
export function runsOf(p: Float32Array, least = 2): Run[] {
  const out: Run[] = [];
  let a = -1;
  let sum = 0;
  let n = 0;
  const end = (j: number) => {
    if (a >= 0 && n >= least) out.push({ a: a * STEP, b: j * STEP, p: sum / n });
    a = -1;
  };
  for (let j = 0; j < p.length; j++) {
    if (p[j] > 0.5) {
      if (a < 0) {
        a = j;
        sum = 0;
        n = 0;
      }
      sum += p[j];
      n++;
    } else if (a >= 0 && !(p[j + 1] > 0.5)) end(j);
  }
  end(p.length);
  return out;
}

/** a slide line is only a few pixels long: less sure than this, it is something else */
const SURE_LINE = 0.7;
/** the same for a bend's curve, and for one that seems to start on its number (an arrow straight up from it) */
const SURE_BEND = 0.6;
const SURE_OVER = 0.8;
/** half a number's width on the strip (px; the lines are 20 apart) */
const halfOf = (n: ReadNumber) => (n.fret > 9 && n.fret !== MUTED ? 10 : 5) + (n.tied ? 4 : 0);
const mid = (r: Run) => (r.a + r.b) / 2;

/** The same mark seen in neighbouring rows is one: the likeliest of those that overlap. */
function once(rows: readonly Run[][]): Run[] {
  const out: Run[] = [];
  for (const r of rows.flat().sort((p, q) => q.p * Math.sqrt(q.b - q.a) - p.p * Math.sqrt(p.b - p.a))) if (!out.some((o) => r.a < o.b + 6 && r.b > o.a - 6)) out.push(r);
  return out.sort((p, q) => p.a - q.a);
}

/** A letter typed between two numbers: it fills the small gap between them (an arrowhead somewhere after a number is none). */
function letterBetween(m: Record<Kind, Run[]>, a: ReadNumber, b: ReadNumber): Kind | undefined {
  const [x0, x1] = [a.x + halfOf(a), b.x - halfOf(b)];
  if (x1 - x0 > 1.8 * SP) return undefined;
  const seen = (['h', 'p', 's', 'b', 'r'] as const).flatMap((k) => m[k].filter((r) => mid(r) > x0 - 4 && mid(r) < x1 + 4).map((r) => ({ k, p: r.p })));
  return seen.sort((p, q) => q.p - p.p)[0]?.k;
}

/** The letters over the tab, each read one way: an "H" may look a little like a "P" too. */
function oneOf(head: readonly Record<Kind, Run[]>[], kinds: readonly Kind[]): { kind: Kind; r: Run }[] {
  const out: { kind: Kind; r: Run }[] = [];
  for (const x of kinds.flatMap((kind) => once(head.map((h) => h[kind])).map((r) => ({ kind, r }))).sort((p, q) => q.r.p - p.r.p)) if (!out.some((o) => x.r.a < o.r.b && x.r.b > o.r.a)) out.push(x);
  return out.sort((p, q) => p.r.a - q.r.a);
}

/**
 * The numbers with their marks. Numbers that are not notes of their own (the "9" of 7b9, a pitch that is only
 * let down to) are left out; a bow between two equal frets is a tie.
 */
export function giveMarks(numbers: readonly ReadNumber[], found: readonly Record<Kind, Run[]>[]): ReadNumber[] {
  const head = found.slice(0, HEAD);
  const out: ReadNumber[] = numbers.map((n) => ({ ...n }));
  const gone = new Set<ReadNumber>();
  type Pair = { a: ReadNumber; b: ReadNumber; slur: boolean; slide: boolean; said?: 'slur' | 'slide' };
  const pairs: Pair[] = [];
  const share = (runs: readonly Run[], x0: number, x1: number) => {
    const w = Math.max(1, x1 - x0);
    return runs.reduce((s, r) => s + Math.max(0, Math.min(r.b, x1) - Math.max(r.a, x0)), 0) / w;
  };
  found.slice(HEAD).forEach((m, string) => {
    const line = out.filter((n) => n.string === string).sort((p, q) => p.x - q.x);
    for (let i = 1; i < line.length; i++) {
      const [a, b] = [line[i - 1], line[i]];
      let [x0, x1] = [a.x + halfOf(a), b.x - halfOf(b)];
      // (numbers side by side: what runs over them)
      if (x1 - x0 < 8) [x0, x1] = [a.x, b.x];
      // the letter between them ("5h7"), read one way: an h looks a little like a b
      const letter = letterBetween(m, a, b);
      const slides = [...m.slide_up, ...m.slide_down].filter((r) => r.p >= SURE_LINE);
      const slide = share(slides, x0, x1) >= 0.35 || letter === 's';
      const slur = share(m.slur, x0, x1) >= 0.6 || letter === 'h' || letter === 'p';
      if (letter === 'b' && b.fret > a.fret && b.fret - a.fret <= 4) {
        // 7b9: one note, bent up; and 7b9r7: let down again
        a.bend = { amount: b.fret - a.fret };
        gone.add(b);
        const c = line[i + 1];
        if (c && letterBetween(m, b, c) === 'r') {
          a.bend.release = true;
          if (c.fret === a.fret) gone.add(c);
          i++;
        }
        continue;
      }
      pairs.push({ a, b, slur, slide });
    }
    // bends: the curve starts at its number
    for (const r of m.bend) {
      if (r.p < SURE_BEND) continue;
      const n = line.filter((q) => !gone.has(q) && q.fret !== MUTED && Math.abs(r.a - (q.x + halfOf(q))) < 1.3 * SP + (r.a < q.x + halfOf(q) ? 6 : 0)).sort((p, q) => Math.abs(r.a - p.x - halfOf(p)) - Math.abs(r.a - q.x - halfOf(q)))[0];
      if (!n || n.bend || (r.a < n.x && r.p < SURE_OVER)) continue;
      const amounts = (['full', 'half', 'more', 'quarter'] as const).flatMap((k) => once(head.map((h) => h[k])).map((x) => ({ k, d: Math.abs(mid(x) - r.b), p: x.p })));
      const label = amounts.filter((x) => x.d < 1.4 * SP).sort((p, q) => q.p - p.p)[0];
      n.bend = label ? { amount: { full: 2, half: 1, more: 3, quarter: 0.5 }[label.k] } : {};
      // back down: right after the top, before the next number
      const next = line.find((q) => q.x > n.x + 4);
      const back = m.release.find((q) => q.a > r.a && Math.abs(q.a - r.b) < 1.5 * SP && !(next && next.x < q.a + 4));
      if (!back) continue;
      n.bend.release = true;
      // the number it comes back to is the same note still ringing
      if (next && next.fret === n.fret && Math.abs(next.x - halfOf(next) - back.b) < 1.3 * SP) gone.add(next);
    }
    // a wave right after a number
    for (const r of m.wave) {
      if (r.b - r.a < 0.8 * SP) continue;
      const n = line.filter((q) => q.x < r.a + 6 && r.a - (q.x + halfOf(q)) < 1.5 * SP).pop();
      if (n) n.vibrato = true;
    }
  });
  // letters over the tab: between the two notes they belong to, one that already has a bow or a line first
  const letters = oneOf(head, ['h', 'p', 's', 't']);
  for (const { kind, r } of letters) {
    if (kind === 't') continue;
    const over = kind === 's' ? 'slide' : 'slur';
    const c = mid(r);
    const best = pairs
      .filter(({ a, b }) => c > a.x - 6 && c < b.x + 6 && b.x - a.x < 9 * SP && Math.abs(c - (a.x + b.x) / 2) <= 0.32 * (b.x - a.x) + 6 && a.fret !== b.fret && a.fret !== MUTED && b.fret !== MUTED)
      .map((q) => ({ q, cost: Math.abs(c - (q.a.x + q.b.x) / 2) - (q.slur || q.slide ? 20 : 0) + (kind === 'h' && q.b.fret < q.a.fret ? 15 : 0) + (kind === 'p' && q.b.fret > q.a.fret ? 15 : 0) }))
      .sort((p, q) => p.cost - q.cost)[0];
    if (best) {
      best.q[over] = true;
      best.q.said = over;
    }
  }
  for (const { a, b, slur, slide, said } of pairs) {
    if (gone.has(a) || gone.has(b) || a.fret === MUTED || b.fret === MUTED) continue;
    if (a.fret === b.fret) {
      // (a slide between equal frets is a misread)
      if (slur) b.tied = true;
    } else if (said ? said === 'slide' : slide) b.from = 'slide';
    else if (slur) b.from = 'slur';
  }
  for (const { kind, r } of letters) {
    if (kind !== 't') continue;
    const n = out.filter((q) => !gone.has(q) && Math.abs(q.x - mid(r)) < 14).sort((p, q) => Math.abs(p.x - mid(r)) - Math.abs(q.x - mid(r)))[0];
    if (n && !n.from) n.from = 'tap';
  }
  // waves over the tab: the notes where they begin
  for (const r of once(head.map((h) => h.wave))) {
    const near = out.filter((q) => !gone.has(q) && q.x > r.a - 1.3 * SP && q.x < r.a + 1.1 * SP);
    const at = near.sort((p, q) => Math.abs(p.x - r.a - 4) - Math.abs(q.x - r.a - 4))[0] ?? out.filter((q) => !gone.has(q) && q.x <= r.a && r.a - q.x < 4 * SP).sort((p, q) => q.x - p.x)[0];
    if (at) for (const q of out) if (Math.abs(q.x - at.x) <= 7 && !gone.has(q)) q.vibrato = true;
  }
  return out.filter((n) => !gone.has(n));
}
