import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { chunkInput, placeChunk, planChunks } from '../../src/lib/sheet/beatthis/chunks';
import { evenBars, onNotes, tempoOfBars } from '../../src/lib/sheet/beatthis/tempo';
import { decodeBeats, withNotes } from '../../src/lib/sheet/beatthis/decode';
import { pairBars } from '../../src/lib/sheet/beatthis/pairs';
import { tempoFrom, thirds } from '../../src/lib/sheet/beatthis';
import { beatMel, MEL_BANDS } from '../../src/lib/sheet/beatthis/mel';

describe('beat model input', () => {
  it('matches the original (torchaudio) on tones and noise', () => {
    const ref = JSON.parse(readFileSync(new URL('./fixtures/beat-mel.json', import.meta.url), 'utf8')) as { frames: number; rows: Record<string, number[]> };
    const x = Float32Array.from({ length: 11025 }, (_, i) => {
      const t = i / 22050;
      return 0.3 * Math.sin(2 * Math.PI * 440 * t) + 0.2 * Math.sin(2 * Math.PI * 3000 * t * (1 + t)) + 0.1 * (((i * 7919) % 1000) / 500 - 1);
    });
    const { data, frames } = beatMel(x);
    expect(frames).toBe(ref.frames);
    for (const [t, row] of Object.entries(ref.rows)) row.forEach((v, m) => expect(Math.abs(data[+t * MEL_BANDS + m] - v), `frame ${t} band ${m}`).toBeLessThan(0.003));
  });
});

describe('long songs in windows', () => {
  it.each([1, 300, 1488, 1489, 1500, 4000, 15_001])('%i frames: every frame is answered once, from the earlier window', (frames) => {
    const mel = Float32Array.from({ length: frames }, (_, t) => t + 1);
    const out = new Float32Array(frames);
    const plan = planChunks(frames);
    for (const c of plan) expect(c.length).toBeLessThanOrEqual(1500);
    // a model that answers each frame with its own input
    for (const c of [...plan].reverse()) placeChunk(out, frames, c, chunkInput(mel, frames, 1, c));
    expect(out).toEqual(mel);
  });
});

describe('the same number of beats in every bar', () => {
  const count = (n: number, from = 0, step = 0.5) => Array.from({ length: n }, (_, i) => from + i * step);
  it('even bars stay as they are, with their pickup', () => {
    const beats = count(13);
    expect(evenBars({ beats, downs: [1, 5, 9], beatsPerBar: 4 })).toEqual({ beats, first: 1 });
  });
  it('a bar a beat short keeps its bar lines and gets four beats', () => {
    const { beats, first } = evenBars({ beats: count(12), downs: [0, 4, 7, 11], beatsPerBar: 4 });
    expect(first).toBe(0);
    expect([0, 4, 8, 12].map((i) => beats[i])).toEqual([0, 2, 3.5, 5.5]);
    expect(beats.slice(4, 8)).toEqual([2, 2.375, 2.75, 3.125]);
  });
  it('beats sit on the notes struck next to them, and the tempo is exact', () => {
    expect(onNotes([0.5, 1.24, 2, 2.74], [0.5, 1.25, 1.6, 2.1, 2.75])).toEqual([0.5, 1.25, 2, 2.75]);
    expect(onNotes([1, 1.02], [1.01])).toEqual([1, 1.02]);
    const rough = count(40, 0, 0.75).map((t) => Math.round(t * 50) / 50);
    expect(tempoOfBars({ beats: rough, downs: [0, 4, 8, 12, 16, 20, 24, 28, 32, 36], beatsPerBar: 4 }, false)!.bpm).toBeCloseTo(80, 0);
    expect(tempoOfBars({ beats: onNotes(rough, count(40, 0, 0.75)), downs: [0, 4, 8, 12, 16, 20, 24, 28, 32, 36], beatsPerBar: 4 }, false)!.bpm).toBe(80);
  });
  it('a missed bar line: two bars', () => {
    const { beats } = evenBars({ beats: count(12), downs: [0, 8], beatsPerBar: 4 });
    expect(beats).toEqual(count(12));
  });
  it('eight eighths are 4/4, dotted quarters are written as eighths', () => {
    expect(tempoOfBars({ beats: count(33, 0, 0.25), downs: [0, 8, 16, 24, 32], beatsPerBar: 8 }, false)).toMatchObject({ beatsPerBar: 4, beatUnit: 4, bpm: 120, downbeatIndex: 0 });
    const six = tempoOfBars({ beats: count(9, 0, 0.6), downs: [0, 2, 4, 6, 8], beatsPerBar: 2 }, true)!;
    expect(six).toMatchObject({ beatsPerBar: 6, beatUnit: 8, downbeatIndex: 0 });
    expect(six.beats).toHaveLength(25);
  });
});

/** A piece played with a free tempo: `bars` bars of `m` beats that slow down and hurry by a third, and what the model hears. */
function played(m: number, bars: number, o: { beat?: number; strong?: number[]; third?: boolean; pickup?: number } = {}) {
  const { beat = 0.6, strong = [0.9], pickup = 0 } = o;
  const beats: number[] = [];
  let t = 0.5;
  for (let i = -pickup; i < m * bars + 1; i++) {
    beats.push(t);
    t += beat * (1 + 0.33 * Math.sin(i / 9));
  }
  const n = Math.ceil((t + 1) * 50);
  const beatAct = new Float32Array(n).fill(0.001);
  const down = new Float32Array(n).fill(0.001);
  const put = (a: Float32Array, at: number, v: number) => [-1, 0, 1].forEach((k) => (a[Math.round(at * 50) + k] = k ? v / 2 : v));
  const notes: { start: number; midi: number }[] = [];
  beats.forEach((b, i) => {
    const k = (((i - pickup) % m) + m) % m;
    put(beatAct, b, 0.9);
    put(down, b, strong[k] ?? 0.05);
    notes.push({ start: b, midi: k === 0 ? 40 : 60 });
    const d = (beats[i + 1] ?? b + beat) - b;
    for (const x of o.third ? [1 / 3, 2 / 3] : [0.5]) notes.push({ start: b + x * d, midi: 72 });
  });
  return { beats, beatAct, down, notes, lines: beats.filter((_, i) => i >= pickup && (i - pickup) % m === 0) };
}
const near = (a: number[], b: number[], tol = 0.03) => a.length === b.length && a.every((x, i) => Math.abs(x - b[i]) < tol);
const linesOf = (t: { beats: number[]; beatsPerBar: number; downbeatIndex: number }) => t.beats.filter((_, i) => i >= t.downbeatIndex && (i - t.downbeatIndex) % t.beatsPerBar === 0);

describe('beats and bars of a free tempo', () => {
  it.each([3, 4])('%i beats in a bar, slowing down and hurrying by a third', (m) => {
    const p = played(m, 16);
    const r = decodeBeats(p.beatAct, p.down, p.notes.map((n) => n.start))!;
    expect(r.beatsPerBar).toBe(m);
    expect(near(r.beats, p.beats)).toBe(true);
    expect(near(r.downs.map((i) => r.beats[i]), p.lines)).toBe(true);
  });
  it('a beat nobody plays and the model does not hear is still counted', () => {
    const p = played(4, 12);
    const gone = p.beats[22];
    for (let k = -2; k <= 2; k++) p.beatAct[Math.round(gone * 50) + k] = p.down[Math.round(gone * 50) + k] = 0.001;
    const r = decodeBeats(p.beatAct, p.down, p.notes.map((n) => n.start).filter((t) => Math.abs(t - gone) > 0.01))!;
    expect(r.beats).toHaveLength(p.beats.length);
    expect(Math.abs(r.beats[22] - gone)).toBeLessThan(0.08);
    expect(near(r.downs.map((i) => r.beats[i]), p.lines)).toBe(true);
  });
  it('too little to go by: nothing', () => {
    expect(decodeBeats(new Float32Array(200), new Float32Array(200), [1, 2])).toBeNull();
  });
  it('4/4 with a strong third beat: pairs of bars, starting where the piece starts', () => {
    const p = played(4, 16, { strong: [0.9, 0.05, 0.9] });
    const t = tempoFrom(p.beatAct, p.down, p.notes)!;
    expect([t.beatsPerBar, t.beatUnit, t.heard, t.source]).toEqual([4, 4, true, 'estimated']);
    expect(near(linesOf(t), p.lines)).toBe(true);
  });
  it('6/8 stays in two and is written in eighths; a waltz in 3/4 stays 3/4', () => {
    const six = played(2, 24, { third: true, beat: 0.9 });
    const t = tempoFrom(six.beatAct, six.down, six.notes)!;
    expect([t.beatsPerBar, t.beatUnit]).toEqual([6, 8]);
    expect(near(linesOf(t), six.lines)).toBe(true);
    const waltz = played(3, 20, { beat: 0.45 });
    expect(tempoFrom(waltz.beatAct, waltz.down, waltz.notes)).toMatchObject({ beatsPerBar: 3, beatUnit: 4 });
  });
  it('a pickup', () => {
    const p = played(4, 12, { pickup: 1 });
    const t = tempoFrom(p.beatAct, p.down, p.notes)!;
    expect(t.downbeatIndex).toBe(1);
    expect(near(linesOf(t), p.lines)).toBe(true);
  });
  it('thirds and halves are told apart; the notes get a small say', () => {
    const a = played(4, 8, { third: true });
    const b = played(4, 8);
    expect(thirds(a.beats, a.notes.map((n) => n.start))).toBeGreaterThan(0.3);
    expect(thirds(b.beats, b.notes.map((n) => n.start))).toBeLessThan(-0.3);
    const [lo, , hi] = [0.01, 0.5, 0.99].map((v) => withNotes(new Float32Array([0.5]), new Float32Array([v]))[0]);
    expect(lo).toBeGreaterThan(0.2);
    expect(lo).toBeLessThan(0.5);
    expect(hi).toBeGreaterThan(0.5);
    expect(hi).toBeLessThan(0.8);
  });
  it('few bars are left as they are', () => {
    const r = { beats: [0, 1, 2, 3, 4], downs: [0, 2, 4], beatsPerBar: 2 };
    expect(pairBars(r, new Float32Array(300), [{ start: 0, midi: 60 }], false)).toBe(r);
  });
});
