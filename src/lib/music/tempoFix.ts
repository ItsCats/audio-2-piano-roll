/**
 * Quick fixes for a beat grid found in a recording (the Studio's tempo buttons for songs arranged
 * from a whole band): the grid at twice or half the speed, and the bar's first beat moved to a time.
 * The beats found stay where they are (a tracked grid keeps its drift); only the count changes.
 * The levels are then rebuilt on the new grid (songs.ts withTempo), without analyzing the audio again.
 */
import type { TempoInfo } from './types';

/** The tempo as set by hand: no starting quarter-note tempo from before (the beat count changed). */
function manual(tempo: TempoInfo, patch: Partial<TempoInfo>): TempoInfo {
  const { qpm: _qpm, ...rest } = tempo;
  void _qpm;
  return { ...rest, ...patch, source: 'manual', confidence: 1 };
}

const round = (t: number) => Math.round(t * 10000) / 10000;

/** Twice as many beats: one between each pair found (and one after the last). Bars keep their beat count, so they get half as long. */
export function doubleTempo(tempo: TempoInfo): TempoInfo {
  const b = tempo.beats;
  if (b.length < 2) return manual(tempo, { bpm: tempo.bpm * 2 });
  const beats: number[] = [];
  for (let i = 0; i < b.length; i++) {
    beats.push(b[i]);
    const next = i + 1 < b.length ? b[i + 1] : b[i] + (b[i] - b[i - 1]);
    beats.push(round((b[i] + next) / 2));
  }
  return manual(tempo, { bpm: Math.round(tempo.bpm * 2), beats, downbeatIndex: tempo.downbeatIndex * 2 });
}

/** Every other beat, keeping the first downbeat on a beat (bars keep their beat count, so they get twice as long). */
export function halveTempo(tempo: TempoInfo): TempoInfo {
  const parity = tempo.downbeatIndex % 2;
  const beats = tempo.beats.filter((_, i) => i % 2 === parity);
  if (beats.length < 2) return manual(tempo, { bpm: tempo.bpm / 2 });
  return manual(tempo, { bpm: Math.round(tempo.bpm / 2), beats, downbeatIndex: (tempo.downbeatIndex - parity) / 2 });
}

/**
 * Bar lines moved so that a bar starts at `t` (seconds): the nearest beat becomes a first beat. When
 * `t` falls well between two beats (more than a fifth of a beat from both), the whole grid is moved
 * to put a beat at `t`.
 */
export function setDownbeatAt(tempo: TempoInfo, t: number): TempoInfo {
  let beats = tempo.beats;
  if (beats.length < 2) return tempo;
  let i = 0;
  for (let k = 1; k < beats.length; k++) if (Math.abs(beats[k] - t) < Math.abs(beats[i] - t)) i = k;
  const period = i + 1 < beats.length ? beats[i + 1] - beats[i] : beats[i] - beats[i - 1];
  const off = t - beats[i];
  if (Math.abs(off) > 0.2 * period) {
    // the grid moved by `off`; a beat before 0 is dropped (and one added at the end when the grid moved back)
    const shifted = beats.map((x) => round(x + off));
    const first = shifted.findIndex((x) => x >= 0);
    beats = shifted.slice(first);
    i -= first;
    if (off < 0 && beats.length >= 2) beats.push(round(beats[beats.length - 1] + (beats[beats.length - 1] - beats[beats.length - 2])));
  }
  const bpb = Math.max(1, tempo.beatsPerBar);
  return manual(tempo, { beats, downbeatIndex: ((i % bpb) + bpb) % bpb });
}
