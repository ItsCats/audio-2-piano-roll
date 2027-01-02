/**
 * The tempo printed on a PDF page, from its text layer (pdf.js getTextContent): typeset PDFs from
 * notation programs keep their words as text ("Andante", "♩ = 72", "q = 72"; the note itself is often
 * a music-font glyph that can't be read, then the beat is the meter's). Only the top of the page is
 * looked at (the title, the tempo, the composer): text further down is lyrics, fingering, footers.
 * Scanned pages and photos have no text layer: their top is read as a picture instead (omr/tempoOcr.ts).
 */
import { tempoFromWords, tempoNumberInText, type WrittenTempoUnit } from './ir';

/** A text run on the page: position of its baseline in PDF units (y up from the bottom), its height, and its width if known. */
export interface PageTextItem {
  str: string;
  x: number;
  y: number;
  h: number;
  w?: number;
}

export interface PageTempo {
  bpm: number;
  /** null: the note before "=" wasn't readable (the meter's beat) */
  unit: WrittenTempoUnit | null;
  /** the line it was read from */
  text: string;
  /** from tempo words alone ("Andante"): a guess, not a number on the page */
  guess: boolean;
}

/** Part of the page height, from the top, that is searched. */
const TOP_SHARE = 0.4;

/** The page's text lines in the top part of the page, top to bottom (runs on one baseline joined left to right). */
export function topLines(items: PageTextItem[], pageHeight: number, share = TOP_SHARE): string[] {
  const top = items.filter((it) => it.str.trim() && Number.isFinite(it.x) && Number.isFinite(it.y) && it.y >= pageHeight * (1 - share));
  top.sort((a, b) => b.y - a.y || a.x - b.x);
  const lines: { y: number; h: number; runs: PageTextItem[] }[] = [];
  for (const it of top) {
    const line = lines.find((l) => Math.abs(l.y - it.y) <= Math.max(2, 0.5 * Math.max(l.h, it.h)));
    if (line) {
      line.runs.push(it);
      line.h = Math.max(line.h, it.h);
    } else lines.push({ y: it.y, h: it.h, runs: [it] });
  }
  return lines.map((l) =>
    l.runs
      .sort((a, b) => a.x - b.x)
      .map((r) => r.str.trim())
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim(),
  );
}

/** A tempo printed somewhere on the page: where its text starts, and how tall it is (`y`: its baseline, up from the bottom). */
export interface TempoText extends PageTempo {
  /** "Tempo I": back to the first tempo (`bpm` is 0) */
  back?: boolean;
  x: number;
  y: number;
  h: number;
}

/**
 * The page's text in pieces, each on one baseline and without a wide gap inside ("♩ = 100" at the left and "♩ = 85" at
 * the right of a line of music are two pieces).
 */
export function textPieces(items: PageTextItem[]): { text: string; x: number; y: number; h: number }[] {
  // (some PDFs have a space as an unreadable control character)
  const clean = items.map((it) => ({ ...it, str: it.str.replace(/[\p{Cc}\uFFFD]/gu, ' ') })).filter((it) => it.str.trim() && Number.isFinite(it.x) && Number.isFinite(it.y));
  // words and numbers; note heads and other music signs are text too in many PDFs ("ß"), at any height
  const runs = clean.filter((it) => /[A-Za-z]{2}|\p{L}{3}|[\d=]/u.test(it.str));
  runs.sort((a, b) => b.y - a.y || a.x - b.x);
  const rows: { y: number; h: number; runs: PageTextItem[] }[] = [];
  for (const it of runs) {
    const row = rows.find((l) => Math.abs(l.y - it.y) <= Math.max(2, 0.5 * Math.max(l.h, it.h)));
    if (row) {
      row.runs.push(it);
      row.h = Math.max(row.h, it.h);
    } else rows.push({ y: it.y, h: it.h, runs: [it] });
  }
  const out: { text: string; x: number; y: number; h: number }[] = [];
  for (const row of rows) {
    let end = -Infinity;
    for (const r of row.runs.sort((a, b) => a.x - b.x)) {
      const h = r.h || row.h;
      const last = out[out.length - 1];
      // (a run's width is often not given: about half its height per letter)
      // (a bar number right before a word is not part of it: "28" "Presto")
      const barNumber = last && /^\d{1,4}$/.test(last.text.trim()) && /^\s*\p{L}{2}/u.test(r.str);
      // nor is a tempo word after more than a space part of the one before: "Largo.   Allegro."
      const gap = tempoFromWords(r.str.trim().split(/\s/)[0]) ? 1 : 2.5;
      if (last && end > -Infinity && !barNumber && r.x - end < gap * Math.max(h, 1)) {
        last.text += ` ${r.str.trim()}`;
        last.h = Math.max(last.h, h);
      } else out.push({ text: r.str.trim(), x: r.x, y: row.y, h });
      end = Math.max(end, r.x + (r.w ?? 0.5 * h * r.str.trim().length));
    }
    end = -Infinity;
  }
  // the note before "= 85" (a sign of a music font, or a letter)
  for (const p of out) {
    if (!/^\(?\s*=/.test(p.text)) continue;
    const near = (m: PageTextItem) => m.x < p.x && p.x - (m.x + (m.w ?? 0.5 * p.h * m.str.trim().length)) < 1.5 * Math.max(1, p.h) && Math.abs(m.y - p.y) <= Math.max(2, 0.6 * p.h);
    const note = clean.filter((m) => !runs.includes(m) && near(m)).reduce<PageTextItem | null>((a, m) => (!a || m.x < a.x ? m : a), null);
    if (note) {
      p.text = `${note.str.trim()} ${p.text}`;
      p.x = note.x;
    }
  }
  return out.map((p) => ({ ...p, text: p.text.replace(/\s+/g, ' ').trim() }));
}

/** "più lento", "meno allegro", "quasi adagio": not a tempo of their own, but measured against the one before. */
const RELATIVE = /\b(pi[uù]|meno|quasi|sempre|poco a poco|as|than|more|less)\b/iu;

/** "Tempo I", "Tempo primo", "Tempo 1º" (also read as "Tempo l"). "a tempo" ends a rit., which isn't followed. */
const BACK = /^tempo\s+(i|l|1|primo|1mo)(?![\p{L}\d])/iu;

/** Every tempo printed on the page, numbers ("♩ = 85") and the words that start a piece of text ("Allegro"), top to bottom. */
export function tempoTexts(items: PageTextItem[], opts: { ocr?: boolean } = {}): TempoText[] {
  const out: TempoText[] = [];
  for (const { text, x, y, h } of textPieces(items)) {
    const num = opts.ocr && noisy(text) ? null : tempoNumberInText(text);
    if (num) out.push({ ...num, text: text.slice(0, 60), guess: false, x, y, h });
    else if (BACK.test(text)) out.push({ bpm: 0, unit: null, text: text.slice(0, 60), guess: true, back: true, x, y, h });
    else if (wordCount(text) <= 6 && !RELATIVE.test(text)) {
      const qpm = tempoFromWords(text);
      // at its start ("Allegro con brio"), not somewhere in it ("In the slow part")
      if (qpm && tempoFromWords(text.split(' ')[0]) === qpm) out.push({ bpm: qpm, unit: 'q', text: text.slice(0, 60), guess: true, x, y, h });
    }
  }
  return out;
}

/**
 * The tempo printed at the top of the page: a metronome mark first, else tempo words (a guess). Of the marks over the
 * first line of music it is the leftmost: a later change can be printed a little higher than the first one.
 * `share`: how much of the height counts as the top.
 */
export function tempoFromPageText(items: PageTextItem[], pageHeight: number, opts: { ocr?: boolean; share?: number } = {}): PageTempo | null {
  const share = opts.share ?? TOP_SHARE;
  const top = items.filter((it) => it.y >= pageHeight * (1 - share));
  const words = tempoFromLines(topLines(items, pageHeight, share), { ocr: opts.ocr, wordsOnly: true });
  const marks = tempoTexts(top, opts).filter((m) => !m.guess);
  if (!marks.length) return words;
  const highest = marks[0];
  const first = marks.filter((m) => highest.y - m.y <= 3.5 * Math.max(highest.h, m.h)).reduce((a, m) => (m.x < a.x ? m : a));
  // tempo words well above it ("Andante" over the first line, "♩ = 85" over the second) are the start
  const wordsAt = words && textPieces(top).find((p) => words.text.startsWith(p.text.slice(0, 60)));
  if (wordsAt && wordsAt.y - highest.y > 8 * Math.max(highest.h, wordsAt.h)) return words;
  return { bpm: first.bpm, unit: first.unit, text: first.text, guess: false };
}

/** read from a picture, staff lines and note heads can come out as "= 32=Z 0202 …" or "= == 252": a metronome mark is one "=" in a short text */
const noisy = (text: string) => (text.match(/=/g) ?? []).length !== 1 || text.split(' ').length > 8;

/** The tempo in the top lines of a page, top to bottom (from its text layer, or read from the picture). */
export function tempoFromLines(all: string[], opts: { ocr?: boolean; wordsOnly?: boolean } = {}): PageTempo | null {
  const lines = all.slice(0, 40);
  for (const line of opts.wordsOnly ? [] : lines) {
    if (opts.ocr && noisy(line)) continue;
    const num = tempoNumberInText(line);
    if (num) return { ...num, text: line.slice(0, 60), guess: false };
  }
  for (const line of lines) {
    // a short line only: a title like "Sonata in the style of an Allegro" is not a tempo. Words are
    // counted, not fingering numbers or a lone "e" ("Allegro molto e con brio" is 4 words)
    if (wordCount(line) > 4) continue;
    const qpm = tempoFromWords(line);
    if (qpm) return { bpm: qpm, unit: 'q', text: line.slice(0, 60), guess: true };
  }
  return null;
}

/** words of two letters or more ("Allegro 5 3 3" is one word, "Allegro molto e con brio" four) */
function wordCount(line: string): number {
  return line.split(' ').filter((w) => (w.match(/\p{L}/gu) ?? []).length >= 2).length;
}
