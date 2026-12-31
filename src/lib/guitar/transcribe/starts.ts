/** How strongly each pitch starts at each moment, out of the guitar model's probabilities (for lining up a tab read from a video). */
import type { PitchStarts } from '../video/match';
import { FPS, OPEN_PITCH, STRINGS, type TabProbs } from './decode';

const LOW = 40;
const BINS = 49;

/**
 * @param rate how much faster the model heard the recording (pipeline.ts: tuned and moved in one resampling)
 * @param shift half steps the model heard it higher
 */
export function pitchStarts(p: TabProbs, rate = 1, shift = 0): PitchStarts {
  const at = { frames: p.frames, low: LOW - shift, hop: 1 / FPS / rate };
  if (p.pitchOnset && p.pitchBins) return { ...at, data: p.pitchOnset, bins: p.pitchBins };
  // a model without a pitch output: a string that starts, at the fret it is most likely on
  const data = new Float32Array(p.frames * BINS);
  const C = p.classes;
  for (let t = 0; t < p.frames; t++)
    for (let col = 0; col < 6; col++) {
      const on = p.onset[t * 6 + col];
      if (on < 0.05) continue;
      const open = OPEN_PITCH[STRINGS[col]];
      // (class 0 is "not played"; the fret settles a frame or two after the start)
      const u = Math.min(p.frames - 1, t + 2);
      for (let f = 0; f < C - 1; f++) {
        const b = open + f - LOW;
        if (b < 0 || b >= BINS) continue;
        const v = on * Math.max(p.tab[(t * 6 + col) * C + f + 1], p.tab[(u * 6 + col) * C + f + 1]);
        if (v > data[t * BINS + b]) data[t * BINS + b] = v;
      }
    }
  return { ...at, data, bins: BINS };
}
