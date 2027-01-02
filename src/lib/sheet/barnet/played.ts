/**
 * Settings that find the beats and bars of a played-in MIDI file from the barline model's strengths alone, with the same
 * free-tempo decoder as recordings (../beatthis/bars.ts). There the strengths come from the sound; the model's,
 * read from the notes, are moved first so that they mean as much.
 *
 * Chosen on half of 222 real performances and 60 pop songs the model never trained on, checked on the other half
 * (public/models/barnet/README.md).
 */
import { PARAMS, type DecodeParams } from '../beatthis/decode';

export const PLAYED: DecodeParams = { ...PARAMS, speed: 10, eager: 0, silent: 5, odd: 16, floor: 0.005 };
const BEAT = { times: 1, plus: -1 };
const BAR = { times: 1, plus: -1 };

/** The log-odds of a strength, scaled and moved. */
function clearer(x: Float32Array, { times, plus }: { times: number; plus: number }): Float32Array {
  return x.map((v) => {
    const p = Math.min(1 - 1e-4, Math.max(1e-4, v));
    return 1 / (1 + Math.exp(-(times * Math.log(p / (1 - p)) + plus)));
  });
}

export function playedStrengths(beat: Float32Array, down: Float32Array): [Float32Array, Float32Array] {
  return [clearer(beat, BEAT), clearer(down, BAR)];
}
