/**
 * Settings that find the beats and bars of a played-in MIDI file from the barline model's strengths alone, with the same
 * free-tempo decoder as recordings (../beatthis/bars.ts). There the strengths come from the sound; the model's,
 * read from the notes, are moved first so that they mean as much.
 *
 * Chosen on half of 222 real performances and 60 pop songs the model never trained on, checked on the other half
 * (public/models/barnet/README.md).
 */
import type { TempoInfo } from '../../music/types';
import { PARAMS, type DecodeParams } from '../beatthis/decode';
import { soundsLikePickup } from './decode';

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

/**
 * The same bars, starting right: notes before the first bar line are a pickup only where the model hears them as one
 * (decode.ts). Otherwise a note just before the bar line is that bar's first note, and an earlier one sits in a full bar
 * that opens with a rest.
 */
export function startOfMusic(t: TempoInfo, down: Float32Array, firstNote: number): TempoInfo {
  const m = t.beatsPerBar;
  const each = t.beats.slice(1).map((b, i) => b - t.beats[i]).sort((a, b) => a - b)[(t.beats.length - 1) >> 1];
  const perBeat = t.beatUnit === 8 && m % 3 === 0 ? 3 : 1;
  const beat = each * perBeat;
  if (!(beat > 0)) return t;
  let db = t.downbeatIndex % m;
  while (db < t.beats.length && t.beats[db] < firstNote - beat / 4) db += m;
  if (db >= t.beats.length) return t;
  const lead = t.beats[db] - firstNote;
  if (lead <= 0 || soundsLikePickup(down, firstNote, t.beats[db], beat, m / perBeat)) return { ...t, downbeatIndex: db };
  let beats = [...t.beats];
  if (lead < beat / 2) {
    if (db === 0 || beats[db - 1] < firstNote - beat / 20) beats[db] = firstNote;
    return { ...t, beats, downbeatIndex: db };
  }
  if (db < m) {
    const from = beats[0];
    beats = [...Array.from({ length: m - db }, (_, i) => from - (m - db - i) * each), ...beats];
    db = m;
  }
  return { ...t, beats, downbeatIndex: db - m };
}
