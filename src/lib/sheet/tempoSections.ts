/**
 * Where a player changes the tempo for a while. Everyone slows down and hurries from bar to bar; a printed score has a tempo
 * mark only where a part of the piece goes at another speed. The bars are cut into stretches of steady tempo (least squares on
 * the log of the speed, each stretch costing CUT), and a stretch is marked when its usual bar is STEP away from the last mark.
 *
 * On 222 classical performances against their printed scores (half to set it, half to check it): 1.5 marks in 100 bars where
 * there were 6.5, and more of the printed tempo changes among them (76 % instead of 64 %).
 * With the bars the site finds itself, which now and then count double or half: 3.8 instead of 7.8.
 */
const CUT = 0.6;
const MIN_BARS = 4;
/** Octaves of tempo: 15 % faster or slower. */
const STEP = 0.2;
/** One bar much slower or faster than the nine around it (a fermata, a rest counted wrong) counts for this much at most. */
const ODD = 0.5;
/** Longest stretch looked at (bars), to stay quick on very long pieces. */
const LONGEST = 400;

const median = (x: number[]): number => {
  const s = [...x].sort((a, b) => a - b);
  return s.length % 2 ? s[s.length >> 1] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};

/** Bars where a new tempo starts, with the usual speed from there on; `speed`: of each bar, in any unit (a bar without one: NaN). */
export function tempoSections(speed: number[], first?: number): { bar: number; speed: number }[] {
  const n = speed.length;
  let last = speed.find((x) => x > 0);
  if (!last || n < 2 * MIN_BARS) return [];
  const v = speed.map((x) => Math.log2((last = x > 0 ? x : last!)));
  const x = v.map((y, i) => {
    const m = median(v.slice(Math.max(0, i - 4), i + 5));
    return Math.max(m - ODD, Math.min(m + ODD, y));
  });
  const sum = [0];
  const sq = [0];
  for (const y of x) {
    sum.push(sum[sum.length - 1] + y);
    sq.push(sq[sq.length - 1] + y * y);
  }
  const best = new Array<number>(n + 1).fill(Infinity);
  const from = new Array<number>(n + 1).fill(0);
  best[0] = 0;
  for (let e = MIN_BARS; e <= n; e++)
    for (let s = Math.max(0, e - LONGEST); s <= e - MIN_BARS; s++) {
      const d = sum[e] - sum[s];
      const c = best[s] + CUT + sq[e] - sq[s] - (d * d) / (e - s);
      if (c < best[e]) [best[e], from[e]] = [c, s];
    }
  const cuts: number[] = [];
  for (let e = n; e > 0; e = from[e]) cuts.unshift(from[e]);
  const out: { bar: number; speed: number }[] = [];
  let cur = first ? Math.log2(first) : undefined;
  cuts.forEach((s, i) => {
    const mid = median(v.slice(s, cuts[i + 1] ?? n));
    cur ??= mid;
    if (!s || Math.abs(mid - cur) < STEP) return;
    out.push({ bar: s, speed: 2 ** mid });
    cur = mid;
  });
  return out;
}
