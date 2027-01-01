/**
 * How a note's name sits on a falling note. Letters stay on one line and shrink to the note's width, as always. Japanese
 * note names (ファ♯ is three wide characters) may also be written downwards, which fits a narrow black-key note.
 */
export interface LabelFit {
  lines: string[];
  size: number;
}

/** Distance between lines written downwards, in font sizes. */
export const LINE = 1.02;

const KANA = /[\u30a0-\u30ff]/;

/** The ways a name may be broken into lines: as it is; the accidental under it; every character under the last. */
export function labelWays(text: string): string[][] {
  if (text.length < 2 || !KANA.test(text)) return [[text]];
  const ways = [[text]];
  const sign = /[♯♭]$/.exec(text)?.[0];
  if (sign) ways.push([text.slice(0, -1), sign]);
  if (text.length > (sign ? 2 : 1)) ways.push([...text]);
  return ways;
}

/** The way and size that read best in `width` × `height`. `measure`: a text's width at font size `size`. */
export function fitLabel(text: string, measure: (text: string) => number, size: number, width: number, height: number, smallest: number): LabelFit {
  let best: LabelFit | null = null;
  for (const lines of labelWays(text)) {
    const widest = Math.max(...lines.map(measure));
    let fit = widest > width ? (size * width) / widest : size;
    if (lines.length > 1) {
      fit = Math.min(fit, height / (lines.length * LINE));
      if (fit < smallest) continue; // too short a note to write downwards
    }
    // more lines only when the name gets clearly bigger
    if (!best || fit > best.size * 1.1) best = { lines, size: fit };
  }
  return { lines: best!.lines, size: Math.max(smallest, best!.size) };
}
