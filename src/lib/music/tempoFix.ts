/**
 * One-tap fixes for a beat grid found in a recording (the Studio's rhythm buttons for every song made
 * from audio): the grid at twice or half the speed, another time signature (4/4, 3/4, 6/8, 2/2), and
 * the bar lines moved (to a time, or one beat earlier or later). The beats found stay where they are
 * (a tracked grid keeps its drift); only how they are counted changes. The levels are then rebuilt on
 * the new grid (songs.ts withTempo), without analyzing the audio again.
 *
 * Every fix starts from the beats the sheet music shows (sheet/grid.ts sheetBeats: an estimated grid
 * at ≥ 180 BPM is written at half speed, one under 45 BPM at double), so a fix acts on what is on the
 * page, and the result is the user's own grid ('manual'), which the sheet takes as it is.
 */
import { sheetBeats } from '../sheet/grid';
import type { TempoInfo } from './types';

/** The tempo as set by hand: no starting quarter-note tempo from before (the beat count changed). */
function manual(tempo: TempoInfo, patch: Partial<TempoInfo>, sure = true): TempoInfo {
  const { qpm: _qpm, swing: _swing, ...rest } = tempo;
  void _qpm;
  void _swing;
  return { ...rest, ...patch, source: 'manual', confidence: sure ? 1 : tempo.confidence };
}

const round = (t: number) => Math.round(t * 10000) / 10000;

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[s.length >> 1] : NaN;
}

/** Beats per minute of a beat list (median gap), else `fallback`. */
function bpmOf(beats: number[], fallback: number): number {
  const gaps: number[] = [];
  for (let i = 1; i < beats.length; i++) gaps.push(beats[i] - beats[i - 1]);
  const m = median(gaps);
  return m > 0 ? Math.round((600 / m)) / 10 : fallback;
}

/** The tempo at the beat level the sheet shows (see the file comment). */
function onSheet(tempo: TempoInfo): TempoInfo {
  if (tempo.source !== 'estimated' || tempo.beats.length < 4) return tempo;
  const { beats, db } = sheetBeats(tempo);
  if (beats === tempo.beats) return tempo;
  return { ...tempo, beats, downbeatIndex: db, bpm: bpmOf(beats, tempo.bpm) };
}

/** A beat between each pair (and one after the last). */
function withMidpoints(b: number[]): number[] {
  if (b.length < 2) return b;
  const out: number[] = [];
  for (let i = 0; i < b.length; i++) {
    out.push(b[i]);
    const next = i + 1 < b.length ? b[i + 1] : b[i] + (b[i] - b[i - 1]);
    out.push(round((b[i] + next) / 2));
  }
  return out;
}

/** Twice as many beats: one between each pair found (and one after the last). Bars keep their beat count, so they get half as long. */
export function doubleTempo(tempo0: TempoInfo): TempoInfo {
  const tempo = onSheet(tempo0);
  const b = tempo.beats;
  if (b.length < 2) return manual(tempo, { bpm: tempo.bpm * 2 });
  return manual(tempo, { bpm: Math.round(tempo.bpm * 2), beats: withMidpoints(b), downbeatIndex: tempo.downbeatIndex * 2 });
}

/** Every other beat, keeping the first downbeat on a beat (bars keep their beat count, so they get twice as long). */
export function halveTempo(tempo0: TempoInfo): TempoInfo {
  const tempo = onSheet(tempo0);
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
export function setDownbeatAt(tempo0: TempoInfo, t: number): TempoInfo {
  const tempo = onSheet(tempo0);
  let beats = tempo.beats;
  if (beats.length < 2) return tempo0;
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

/**
 * Every bar line moved one beat later (`by` 1) or earlier (−1): the beats stay, the bar starts on the
 * next or the previous one. In 6/8 a beat is an eighth note, in 2/2 a half note.
 */
export function shiftBarlines(tempo0: TempoInfo, by: 1 | -1): TempoInfo {
  const tempo = onSheet(tempo0);
  if (tempo.beats.length < 2) return tempo0;
  const bpb = Math.max(1, tempo.beatsPerBar);
  return manual(tempo, { downbeatIndex: (((tempo.downbeatIndex + by) % bpb) + bpb) % bpb }, false);
}

/**
 * A song-from-audio grid's tempo as shown: "120 BPM" when the beat is a quarter note, else counted in
 * the beat people feel: "♩. = 80" in 6/8 (two dotted quarters a bar), "𝅗𝅥 = 60" in 2/2.
 */
export function gridTempoText(tempo: TempoInfo): string {
  const unit = tempo.beatUnit ?? 4;
  const n = (x: number) => String(Math.round(x * 10) / 10);
  if (unit === 8 && tempo.beatsPerBar % 3 === 0) return `♩. = ${n(tempo.bpm / 3)}`;
  if (unit === 8) return `♪ = ${n(tempo.bpm)}`;
  if (unit === 2) return `𝅗𝅥 = ${n(tempo.bpm)}`;
  return `${n(tempo.bpm)} BPM`;
}

/** The time signatures offered for songs from audio. */
export const AUDIO_METERS = ['4/4', '3/4', '6/8', '2/2'] as const;
export type AudioMeter = (typeof AUDIO_METERS)[number];

/** The song's time signature when it is one of AUDIO_METERS (a missing beat unit means quarter notes). */
export function audioMeterOf(tempo: TempoInfo): AudioMeter | null {
  const m = `${tempo.beatsPerBar}/${tempo.beatUnit ?? 4}`;
  return (AUDIO_METERS as readonly string[]).includes(m) ? (m as AudioMeter) : null;
}

/**
 * The grid counted in quarter notes: 6/8's eighth-note beats in pairs (every other one, from beat 1;
 * a 6/8 bar is 3 quarters), 2/2's half-note beats split in two (a 2/2 bar is 4 quarters). Quarter-note
 * meters are returned as they are. Meters whose bars aren't whole quarters (3/8, 9/8) keep their beats.
 */
export function quarterGrid(tempo: TempoInfo): TempoInfo {
  const unit = tempo.beatUnit ?? 4;
  const bpb = Math.max(1, tempo.beatsPerBar);
  const db = Math.max(0, Math.round(tempo.downbeatIndex) || 0);
  const { qpm: _q, ...rest } = tempo;
  void _q;
  if (unit === 8 && bpb % 2 === 0 && tempo.beats.length >= 4) {
    const p = db % 2;
    const beats = tempo.beats.filter((_, i) => i % 2 === p);
    return { ...rest, beats, downbeatIndex: (db - p) / 2, beatsPerBar: bpb / 2, beatUnit: 4, bpm: bpmOf(beats, tempo.bpm / 2) };
  }
  if (unit === 2 && tempo.beats.length >= 2) {
    const beats = withMidpoints(tempo.beats);
    return { ...rest, beats, downbeatIndex: db * 2, beatsPerBar: bpb * 2, beatUnit: 4, bpm: bpmOf(beats, tempo.bpm * 2) };
  }
  return tempo;
}

/**
 * The grid in another time signature. The quarter notes stay where they are and keep beat 1: 3/4 ↔ 6/8
 * and 4/4 ↔ 2/2 keep every bar line (only how the beats are grouped changes); 4/4 ↔ 3/4 makes the
 * bars one beat shorter or longer from beat 1 on.
 */
export function withMeter(tempo0: TempoInfo, meter: AudioMeter): TempoInfo {
  const q = quarterGrid(onSheet(tempo0));
  if (q.beats.length < 2) {
    const [n, u] = meter.split('/').map(Number);
    return manual(tempo0, { beatsPerBar: n, beatUnit: u as 2 | 4 | 8 }, false);
  }
  const qdb = q.downbeatIndex;
  if (meter === '4/4' || meter === '3/4') {
    const bpb = meter === '4/4' ? 4 : 3;
    return manual(q, { beatsPerBar: bpb, beatUnit: 4, downbeatIndex: qdb % bpb }, false);
  }
  if (meter === '6/8') {
    const beats = withMidpoints(q.beats);
    return manual(q, { beats, beatsPerBar: 6, beatUnit: 8, downbeatIndex: (qdb * 2) % 6, bpm: bpmOf(beats, q.bpm * 2) }, false);
  }
  // 2/2: every other quarter, from beat 1
  const p = qdb % 2;
  const beats = q.beats.filter((_, i) => i % 2 === p);
  if (beats.length < 2) return manual(q, { beatsPerBar: 4, beatUnit: 4, downbeatIndex: qdb % 4 }, false);
  return manual(q, { beats, beatsPerBar: 2, beatUnit: 2, downbeatIndex: ((qdb - p) / 2) % 2, bpm: bpmOf(beats, q.bpm / 2) }, false);
}
