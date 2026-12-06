/**
 * Notes → barline model input (a port of the training kit's feat.py): 50 frames per second,
 * 176 rows: 88 onset rows (the note's velocity at its first frame) and 88 sounding rows (1 while
 * the key is held, or the sustain pedal holds it on). Row-major [176][T].
 */
import type { PedalRange } from '../../music/types';
import { BARNET_FPS } from './decode';

export interface BarnetNote {
  midi: number;
  start: number;
  dur: number;
  /** 0..1 */
  vel: number;
}

export function barnetFrames(notes: BarnetNote[], pedal: PedalRange[]): { data: Float32Array; frames: number } {
  let last = 0;
  for (const n of notes) last = Math.max(last, n.start, n.start + n.dur);
  const T = Math.max(1, Math.ceil((last + 0.5) * BARNET_FPS));
  const x = new Float32Array(176 * T);
  const ped = [...pedal].sort((a, b) => a.start - b.start);
  for (const n of notes) {
    const p = Math.round(n.midi) - 21;
    if (p < 0 || p > 87) continue;
    const fs = Math.min(T - 1, Math.max(0, Math.round(n.start * BARNET_FPS)));
    const v = Math.max(0, Math.min(1, n.vel));
    if (v > x[p * T + fs]) x[p * T + fs] = v;
    let end = n.start + n.dur;
    // the pedal is down when the key comes up: the note sounds until the pedal comes up (at most 8 s)
    const r = ped.find((q) => q.start <= end && end < q.end);
    if (r) end = Math.min(r.end, end + 8);
    const fe = Math.min(T, Math.max(0, Math.round(end * BARNET_FPS)));
    const row = (88 + p) * T;
    for (let f = fs; f < Math.max(fs + 1, fe); f++) x[row + f] = 1;
  }
  return { data: x, frames: T };
}
