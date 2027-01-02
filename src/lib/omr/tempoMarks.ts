/**
 * The tempo changes printed on the pages of a score, put on their bars. homr reads the notes only; it also says where
 * each line of music and its bar lines are (homr/tempoSpots.ts). The marks come from a PDF's text ("♩ = 85", "Allegro"),
 * and from the spots on the picture that look like "= 85", whose figures are read with OCR: after the notes are read,
 * so reading them takes no longer and no more memory. Gradual changes ("rit.", "accel.") are not read.
 */
import type { HomrPageResult, PagePlaces, TempoSpot } from './homr/protocol';
import { tempoTexts, type PageTextItem } from '../score/pageTempo';
import type { ScoreTempoMark } from '../score';
import { withOcr } from './tempoOcr';
import { readSpotsWith } from './spotOcr';

/** A PDF page's text, in its own units; null for a scanned page. */
export interface PageText {
  w: number;
  h: number;
  /** positions as PageTextItem: `y` is the baseline, up from the bottom */
  items: PageTextItem[];
}

/** Most spots read on all pages together (a page of tremolo strokes could look like many). */
const MAX_SPOTS = 120;

/**
 * The bar a mark stands over: the line of music right under it, then the bar its first letter or note is in. A mark
 * over the end of a bar belongs to the next one (it is printed at the note before, or hangs over the bar line);
 * `at`: how far into the bar, 0 for its start.
 */
export function placeMark(x: number, y: number, places: PagePlaces): { bar: number; at: number } | null {
  const i = places.systems.findIndex((s) => y < s.top + s.unit);
  const sys = places.systems[i];
  // (text inside the line of music above belongs to neither)
  if (!sys || !sys.count || sys.top - y > 20 * sys.unit || (i > 0 && y < places.systems[i - 1].bottom)) return null;
  const k = sys.bars.filter((b) => b <= x).length;
  const start = k ? sys.bars[k - 1] : sys.left;
  const end = sys.bars[k] ?? sys.right;
  const f = Math.max(0, Math.min(1, (x - start) / Math.max(1, end - start)));
  const found = sys.bars.length + 1;
  // not every bar line was found (or one too many): about where it is, at the start of a bar
  if (found !== sys.count) return { bar: sys.first + Math.min(sys.count - 1, Math.round(((k + f) / found) * sys.count - 0.3)), at: 0 };
  // over the start of the bar; its first note can come late: after the clef, the key and the time at the start of a
  // line, after a new key or time (or a repeat sign) in other bars
  const late = (x - start) / sys.unit;
  if (f <= (k ? 0.3 : 0.5) || (k ? f <= 0.45 && late <= 9 : f <= 0.8 && late <= 18)) return { bar: sys.first + k, at: 0 };
  if (f >= 0.82) return { bar: sys.first + k + 1, at: 0 };
  return { bar: sys.first + k, at: f };
}

/** The numbers of these spots, in order (null: not a number). Never throws. */
export async function readSpots(spots: TempoSpot[]): Promise<(number | null)[]> {
  if (!spots.length || typeof document === 'undefined') return spots.map(() => null);
  return (await withOcr((worker, { PSM }) => readSpotsWith(worker, PSM, spots))) ?? spots.map(() => null);
}

/**
 * Every tempo printed on these pages, by bar of the whole score. `textOf`: the text of a page (PDFs). `start`: the
 * tempo of the piece when no mark is found at its start ("Tempo I" goes back to it).
 */
export async function tempoMarks(pages: HomrPageResult[], textOf?: (index: number) => Promise<PageText | null>, start?: Pick<ScoreTempoMark, 'bpm' | 'unit'>): Promise<ScoreTempoMark[]> {
  const marks: (ScoreTempoMark & { back?: boolean })[] = [];
  /** spots no text was found for, with the page's first bar */
  const unread: { spot: TempoSpot; places: PagePlaces; offset: number }[] = [];
  let offset = 0;
  for (const [i, p] of pages.entries()) {
    const { places } = p;
    if (places) {
      const text = p.rotated ? null : await textOf?.(i).catch(() => null);
      const at: { x: number; y: number }[] = [];
      if (text && text.w > 0 && text.h > 0) {
        const [fx, fy] = [places.w / text.w, places.h / text.h];
        for (const t of tempoTexts(text.items)) {
          const [x, y] = [t.x * fx, places.h - t.y * fy];
          const on = placeMark(x, y, places);
          if (!on) continue;
          if (!t.guess) at.push({ x, y });
          marks.push({ bar: offset + on.bar, at: on.at, bpm: t.bpm, unit: t.unit, ...(t.guess ? { words: t.text } : {}), ...(t.back ? { back: true } : {}) });
        }
      }
      for (const spot of p.tempoSpots ?? []) {
        // (the same mark as text: its baseline is a little lower than the middle of its "=")
        const unit = places.systems[0]?.unit ?? 10;
        if (!at.some((a) => Math.abs(a.y - spot.y) < 3 * unit && Math.abs(a.x - spot.x) < 6 * unit)) unread.push({ spot, places, offset });
      }
    }
    offset += p.bars ?? 0;
  }
  const numbers = await readSpots(unread.slice(0, MAX_SPOTS).map((u) => u.spot));
  numbers.forEach((bpm, i) => {
    const { spot, places, offset: first } = unread[i];
    const on = bpm === null ? null : placeMark(spot.x, spot.y, places);
    if (on) marks.push({ bar: first + on.bar, at: on.at, bpm: bpm!, unit: null });
  });
  marks.sort((a, b) => a.bar - b.bar || a.at - b.at);
  const first = marks.find((m) => !m.back && m.bar === 0 && m.at === 0) ?? start;
  return marks.flatMap(({ back, ...m }) => (!back ? [m] : first ? [{ ...m, bpm: first.bpm, unit: first.unit }] : []));
}
