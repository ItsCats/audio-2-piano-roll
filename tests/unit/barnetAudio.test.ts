import { describe, expect, it } from 'vitest';
import type { Note, TempoInfo } from '../../src/lib/music/types';
import { beatF, exportedStart, refineTempo, type Activations } from '../../src/lib/sheet/barnet/audio';
import { BARNET_FPS } from '../../src/lib/sheet/barnet/decode';
import { withModelBars } from '../../src/lib/sheet/barnet/transcribed';

const SEC = 40;
const T = SEC * BARNET_FPS;

function peaks(times: number[], h = 0.9, floor = 0.01): Float32Array {
  const a = new Float32Array(T).fill(floor);
  for (const t of times) {
    const f = Math.round(t * BARNET_FPS);
    for (let k = f - 1; k <= f + 1; k++) if (k >= 0 && k < T) a[k] = k === f ? h : h / 2;
  }
  return a;
}

const grid = (start: number, step: number) => Array.from({ length: Math.floor((SEC - start) / step) }, (_, i) => +(start + i * step).toFixed(4));

/** Model activations: beats every `ibi` from `start`, bar starts every `per` beats from beat `phase`. */
function acts(start: number, ibi: number, per: number, phase: number): Activations {
  const beats = grid(start, ibi);
  const downs = beats.filter((_, i) => (i - phase) % per === 0);
  return [peaks(beats), peaks(downs), new Float32Array(T).fill(0.02)];
}

function tracker(beats: number[], downbeatIndex: number, beatsPerBar = 4): TempoInfo {
  return { bpm: 120, beats, beatsPerBar, downbeatIndex, confidence: 0.6, source: 'estimated' };
}

describe('barline model on transcribed songs (refineTempo)', () => {
  it('moves beat 1 where the model hears it, keeping the tracked beats', () => {
    const beats = grid(0.5, 0.5);
    const r = refineTempo(tracker(beats, 1), acts(0.5, 0.5, 4, 0), 0.5);
    expect(r.why).toBe('phase');
    expect(r.tempo.downbeatIndex).toBe(0);
    expect(r.tempo.beatsPerBar).toBe(4);
    expect(r.tempo.beats).toEqual(beats);
    expect(r.tempo.bpm).toBe(120);
  });

  it('keeps the tracker when the model agrees', () => {
    const t = tracker(grid(0.5, 0.5), 2);
    const r = refineTempo(t, acts(0.5, 0.5, 4, 2), 0.5);
    expect(r.why).toBe('kept');
    expect(r.tempo).toBe(t);
  });

  it('hears no bars: the music starts on beat 1', () => {
    const flat = new Float32Array(T).fill(0.3);
    const a = acts(0.7, 0.5, 4, 0);
    const t = tracker(grid(0.7, 0.5), 1);
    const r = refineTempo(t, [a[0], flat, a[2]], 0.7);
    expect(r.tempo.downbeatIndex).toBe(0);
    expect(r.tempo.beats).toEqual(t.beats);
    // a pickup the model does hear stays one
    expect(refineTempo(t, acts(0.7, 0.5, 4, 1), 0.7).tempo.downbeatIndex).toBe(1);
  });

  it('a file exported from a music program: its first bar starts at 0 s, also when it starts with a rest', () => {
    const flat = new Float32Array(T).fill(0.3);
    expect(exportedStart(grid(0.01, 0.75), 0.01)).toBe(0);
    expect(exportedStart(grid(0.5, 0.5), 0.5)).toBe(-1);
    // silence that is not a whole number of beats, a tempo that wanders, or music that starts late: a recording
    expect(exportedStart(grid(0.7, 0.5), 0.7)).toBeNull();
    expect(exportedStart(grid(0, 0.5).map((t, i) => t + 0.04 * Math.sin(i / 3)), 0)).toBeNull();
    expect(exportedStart(grid(0, 0.5), 6)).toBeNull();
    const a = acts(0.5, 0.5, 4, 0);
    expect(refineTempo(tracker(grid(0.5, 0.5), 1), [a[0], flat, a[2]], 0.5).tempo.downbeatIndex).toBe(3);
  });

  it('writes bars of 3 when the model clearly hears 3/4', () => {
    const t = tracker(grid(0.5, 0.5), 0, 4);
    const r = refineTempo(t, acts(0.5, 0.5, 3, 0), 0.5);
    expect(r.why).toContain('meter');
    expect(r.tempo.beatsPerBar).toBe(3);
    expect(r.tempo.downbeatIndex).toBe(0);
  });

  it("takes the model's beats when the tracker follows the off-beats", () => {
    // tracker half a beat late; the model's beats are on the beat and much stronger there
    const r = refineTempo(tracker(grid(0.75, 0.5), 0), acts(0.5, 0.5, 4, 0), 0.5);
    expect(r.why).toContain('beats');
    expect(beatF(r.tempo.beats, grid(0.5, 0.5))).toBeGreaterThan(0.95);
    expect(Math.abs(r.tempo.beats[r.tempo.downbeatIndex] - 0.5) % 2).toBeLessThan(0.05);
  });

  it("keeps the tracker's beats when the model is at another tempo level", () => {
    // the model hears 8th notes (double tempo): the tracker's quarter beats stay
    const t = tracker(grid(0.5, 0.5), 0);
    const r = refineTempo(t, acts(0.5, 0.25, 8, 0), 0.5);
    expect(r.tempo.beats).toEqual(t.beats);
  });

  it('beatF counts one-to-one matches within the tolerance', () => {
    expect(beatF([1, 2, 3], [1.05, 2.1, 3])).toBeCloseTo(2 / 3);
    expect(beatF([], [1])).toBe(0);
  });
});

describe('withModelBars', () => {
  const notes: Note[] = Array.from({ length: 40 }, (_, i) => ({ id: i, midi: 60 + (i % 5), start: 0.5 + i * 0.5, dur: 0.4, vel: 0.7 }) as Note);

  it('keeps the tracked tempo when the model cannot run (no worker here)', async () => {
    const t = tracker(grid(0.5, 0.5), 1);
    expect(await withModelBars(t, notes, 30)).toBe(t);
  });

  it('leaves tempos that were not tracked alone', async () => {
    const t = { ...tracker(grid(0.5, 0.5), 1), source: 'manual' as const };
    expect(await withModelBars(t, notes, 30)).toBe(t);
  });
});
