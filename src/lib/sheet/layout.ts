/** Line breaks: measures are packed into lines by an estimate of their width, lines as evenly full as can be. */
import { keyAt } from './keys';
import { spelled } from './spellNotes';
import { AccidentalTracker } from './spelling';
import type { Score } from './types';
import { buckets, toneTie, voiceItems } from './voiceItems';

/**
 * Width units (measureWidths) the measures of a line may use for a container width (px) at a zoom.
 * The sheet engine squeezes measures to about 0.74 of their natural widths after the clef and key
 * at the start of the line (measured: what fits sums to at most ~116 units on a 940 px line and
 * ~43 on a 400 px one); the budget keeps a little below that.
 */
export function lineBudget(widthPx: number, zoom: number): number {
  return Math.max(20, 1.22 * (widthPx / (zoom * 10) - 8.2));
}

const widthMemo = new WeakMap<Score, number[]>();
/**
 * Natural width of every measure in the sheet engine's units (10 px at zoom 1), from what is
 * written in it: 4.7 + 2 per distinct position of notes and rests (both staves) + 1.1 per
 * accidental (accidentals as the MusicXML writer prints them), plus the first measure's clef, key
 * and time signature and a key change's new signature. Fitted on public-domain sheets: within
 * ~6 % per measure.
 */
export function measureWidths(score: Score): number[] {
  let out = widthMemo.get(score);
  if (out) return out;
  out = [];
  const bk = buckets(score);
  for (let m = 0; m < score.measureCount; m++) {
    const pos = new Set<number>();
    let acc = 0;
    const fifths = score.keys.length > 1 ? keyAt(score, m).fifths : score.fifths;
    const before = m > 0 && score.keys.length > 1 ? keyAt(score, m - 1).fifths : fifths;
    // the signature drawn here: at the start, or a change (with naturals for what it cancels)
    const sig = m === 0 ? 6 + Math.abs(fifths) : before !== fifths ? 2 + Math.abs(fifths) + (Math.sign(before) !== Math.sign(fifths) || Math.abs(fifths) < Math.abs(before) ? Math.abs(before) : 0) : 0;
    for (const s of [0, 1] as const) {
      const notes = [];
      for (const v of [0, 1] as const) {
        if (v === 1 && !bk[s][1][m].length) continue;
        for (const it of voiceItems(score, bk[s][v][m], m, v)) {
          if (it.kind === 'forward') continue;
          pos.add(it.piece.pos);
          if (it.kind === 'note') notes.push(it);
        }
      }
      notes.sort((p, q) => p.piece.pos - q.piece.pos);
      const tracker = new AccidentalTracker(fifths);
      for (const it of notes) spelled(score, it.chord!).forEach((sp, j) => tracker.need(sp, toneTie(it, j).stop) && acc++);
    }
    out.push(4.7 + 2 * pos.size + 1.1 * acc + sig);
  }
  widthMemo.set(score, out);
  return out;
}

/**
 * First measure of every line (always starts with 0). A line holds measures (measureWidths) of
 * at most `budget` units and 1–6 measures (a measure wider than that gets a line of its own). The breaks make the lines evenly full (least squared room left over,
 * the last line free), so a sparse measure is not left stretched over a line of its own before a
 * wide one. A last line of a single measure joins the line before when that line still fits
 * within budget + 30 %.
 */
/** Cost of a last line holding one measure (it may still join the line before, see below). */
const LONE_LAST = 400;

export function systemBreaks(score: Score, budget: number, prevBreaks?: number[]): number[] {
  const widths = measureWidths(score);
  const width = (m: number) => widths[m];
  const out = [0];
  let from = 0;
  // sticky: an edit keeps the lines as they were while each still fits (budget + 30 %); from the
  // first line that doesn't, the rest is packed again
  if (prevBreaks?.length && prevBreaks[0] === 0) {
    const prev = prevBreaks.filter((b) => b < score.measureCount);
    for (let i = 0; i < prev.length; i++) {
      const a = prev[i];
      const b = i + 1 < prev.length ? prev[i + 1] : score.measureCount;
      let w = 0;
      for (let m = a; m < b; m++) w += width(m);
      if (w > budget * 1.3 || b - a > 6) break;
      if (i > 0) out.push(a);
      from = b;
    }
    if (from >= score.measureCount) return out;
    if (from > 0 && out[out.length - 1] !== from) out.push(from);
  }
  // best[m] = least cost of lines over measures from..m-1; a line a..b-1 costs its squared room
  // left (none for the last line, a little for a last line of one measure)
  const n = score.measureCount;
  const best = new Float64Array(n + 1).fill(Infinity);
  const prev = new Int32Array(n + 1).fill(-1);
  best[from] = 0;
  for (let a = from; a < n; a++) {
    if (best[a] === Infinity) continue;
    let w = 0;
    for (let b = a + 1; b <= n && b - a <= 6; b++) {
      w += width(b - 1);
      if (w > budget && b - a > 1) break;
      const cost = b === n ? (b - a === 1 && a > from ? LONE_LAST : 0) : Math.max(0, budget - w) ** 2;
      if (best[a] + cost < best[b]) {
        best[b] = best[a] + cost;
        prev[b] = a;
      }
    }
  }
  const starts: number[] = [];
  for (let b = n; b > from; b = prev[b]) starts.push(prev[b]);
  for (const a of starts.reverse()) if (a > from) out.push(a);
  // a last line of one measure joins the line before when that still fits (budget + 30 %)
  if (out.length > 1 && out[out.length - 1] === score.measureCount - 1 && out[out.length - 1] > from) {
    const a = out[out.length - 2];
    let w = 0;
    for (let m = a; m < score.measureCount; m++) w += width(m);
    if (score.measureCount - a <= 6 && w <= budget * 1.3) out.pop();
  }
  return out;
}

/** Where to split measures from..to-1 (at least 2) into two lines as even in width as can be. */
export function evenSplit(widths: number[], from: number, to: number): number {
  const total = widths.slice(from, to).reduce((a, b) => a + b, 0);
  let best = from + 1;
  let left = 0;
  let bestDiff = Infinity;
  for (let k = from + 1; k < to; k++) {
    left += widths[k - 1];
    const d = Math.abs(total - 2 * left);
    if (d < bestDiff) {
      bestDiff = d;
      best = k;
    }
  }
  return best;
}
