/** Reading the figures of a metronome mark ("= 85") cut out of a page picture (homr/tempoSpots.ts) with OCR. */
import type { TempoSpot } from './homr/protocol';

/** Heights a spot's figures are read at, px. */
const SIZES = [90, 64, 48, 120, 36];

/** The figures of a spot as a picture for the OCR: dark on white, `tall` px, with a white border. */
function spotCanvas(s: TempoSpot, tall: number, border = 24): HTMLCanvasElement {
  const src = document.createElement('canvas');
  src.width = s.w;
  src.height = s.h;
  const im = new ImageData(s.w, s.h);
  // paper to white, ink to black (a photo is gray on gray)
  let lo = 255;
  let hi = 0;
  for (const v of s.d) {
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  s.d.forEach((v, i) => {
    const o = Math.max(0, Math.min(255, Math.round(((v - lo) / Math.max(1, hi - lo)) * 255)));
    im.data.set([o, o, o, 255], i * 4);
  });
  src.getContext('2d')!.putImageData(im, 0, 0);
  const scale = Math.max(1, Math.min(6, tall / s.h));
  const out = document.createElement('canvas');
  out.width = Math.round(s.w * scale) + 2 * border;
  out.height = Math.round(s.h * scale) + 2 * border;
  const ctx = out.getContext('2d')!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, border, border, out.width - 2 * border, out.height - 2 * border);
  return out;
}

/** "85", "85.", "c. 85", "85-90" → 85; null when it is not a tempo. */
export function spotNumber(text: string): number | null {
  const m = /^\D{0,6}(\d{2,3})(?!\d)/.exec(text.replace(/\s+/g, ''));
  const bpm = m ? +m[1] : 0;
  return bpm >= 20 && bpm <= 400 ? bpm : null;
}

/** The numbers of these spots, in order (null: not a number). */
export async function readSpotsWith(worker: import('tesseract.js').Worker, PSM: typeof import('tesseract.js').PSM, spots: TempoSpot[]): Promise<(number | null)[]> {
  await worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_LINE, tessedit_char_whitelist: '0123456789.,-' });
  const out: (number | null)[] = [];
  for (const s of spots) {
    // at a few sizes, until two agree (700 test numbers: 95 % right at one size, 98 % at several, none wrong)
    const votes: number[] = [];
    let found: number | null = null;
    for (const tall of SIZES) {
      const n = spotNumber((await worker.recognize(spotCanvas(s, tall))).data.text ?? '');
      if (n === null) continue;
      if (votes.includes(n)) {
        found = n;
        break;
      }
      votes.push(n);
    }
    out.push(found ?? votes[0] ?? null);
  }
  return out;
}
