/** How a note was played: heard in the recording (transcribe/expression.ts), stored, and followed by the guitar sound. */
import { describe, expect, it } from 'vitest';
import { CENTS_STEP, ENV_STEP, measureExpression, type HeardNote } from '../../src/lib/guitar/transcribe/expression';
import { heardLength, notesFromModel, velocityOf } from '../../src/lib/guitar/importGuitar';
import { needsHearing, withHeard } from '../../src/lib/guitar/hear';
import { sanitizeGuitarData } from '../../src/lib/guitar/sanitize';
import type { GuitarSound } from '../../src/lib/guitar/types';
import { GuitarSynth } from '../../src/lib/guitar/synth';
import type { GuitarPart } from '../../src/lib/guitar/types';

const SR = 22050;
interface Played {
  pitch: number;
  at: number;
  /** when it is damped */
  end: number;
  gain: number;
  string: number;
  /** decay (s) to 1/e */
  ring?: number;
  /** cents over time since the start */
  bend?: (t: number) => number;
  /** no pick noise */
  soft?: boolean;
}
/** Strings with 6 harmonics and a short pick noise. */
function record(seconds: number, notes: Played[]): Float32Array {
  const x = new Float32Array(Math.round(seconds * SR));
  let seed = 1;
  // (a real recording is never quite silent)
  for (let i = 0; i < x.length; i++) {
    seed = (seed * 16807) % 2147483647;
    x[i] = (seed / 2147483647 - 0.5) * 0.004;
  }
  for (const n of notes) {
    let phase = 0;
    const f = 440 * 2 ** ((n.pitch - 69) / 12);
    for (let i = Math.round(n.at * SR); i < Math.min(x.length, Math.round((n.end + 0.03) * SR)); i++) {
      const t = i / SR - n.at;
      phase += (2 * Math.PI * f * 2 ** ((n.bend?.(t) ?? 0) / 1200)) / SR;
      const cut = i / SR > n.end ? Math.exp(-(i / SR - n.end) / 0.006) : 1;
      let s = 0;
      for (let h = 1; h <= 6; h++) s += Math.sin(h * phase) / h ** 1.3;
      seed = (seed * 16807) % 2147483647;
      const pick = !n.soft && t < 0.012 ? (seed / 2147483647 - 0.5) * 0.8 * (1 - t / 0.012) : 0;
      x[i] += n.gain * (0.2 * s * Math.exp(-t / (n.ring ?? 1.5)) * Math.min(1, t / 0.002) * cut + 0.3 * pick);
    }
  }
  return x;
}
/** the notes as the tab model would give them: each lets go after 0.15 s */
const asHeard = (p: Played[]): HeardNote[] => p.map((n) => ({ pitch: n.pitch, onset: n.at, offset: n.at + 0.15, string: n.string }));

describe('hearing how a note was played', () => {
  it('loudness: a note played at a third of the level is about 10 dB quieter, in a chord too', () => {
    const p: Played[] = [
      { pitch: 52, at: 0.2, end: 0.9, gain: 1, string: 4 },
      { pitch: 55, at: 1.2, end: 1.9, gain: 0.32, string: 4 },
      { pitch: 52, at: 2.2, end: 2.9, gain: 1, string: 4 },
      { pitch: 57, at: 3.2, end: 3.9, gain: 1, string: 4 },
      { pitch: 64, at: 3.2, end: 3.9, gain: 1, string: 2 },
      { pitch: 69, at: 3.2, end: 3.9, gain: 1, string: 1 },
    ];
    const e = measureExpression(record(4.5, p), asHeard(p));
    expect(e[1].db - e[0].db).toBeGreaterThan(-13);
    expect(e[1].db - e[0].db).toBeLessThan(-7);
    for (const i of [0, 2, 3, 4, 5]) expect(e[i].db).toBeGreaterThan(-5.5);
  });

  it('length: rings on after the model lets go, until it is damped, dies away or the string is played again', () => {
    const p: Played[] = [
      { pitch: 52, at: 0.2, end: 1.4, gain: 1, string: 4 },
      { pitch: 60, at: 2, end: 9, gain: 1, string: 3, ring: 0.12 },
      { pitch: 50, at: 3.5, end: 4.3, gain: 1, string: 4 },
      { pitch: 53, at: 4.3, end: 5, gain: 1, string: 4 },
    ];
    const e = measureExpression(record(6, p), asHeard(p));
    expect(Math.abs(e[0].offset - 1.4)).toBeLessThan(0.08);
    // 30 dB down after 3.45 decay times
    expect(Math.abs(e[1].offset - 2.41)).toBeLessThan(0.12);
    expect(Math.abs(e[2].offset - 4.3)).toBeLessThan(0.02);
    // and its fade: 0.12 s to 1/e is 4.5 dB every 1/16 s
    expect(e[1].env[4] - e[1].env[2]).toBeLessThan(-6);
    expect(e[1].env[4] - e[1].env[2]).toBeGreaterThan(-12);
  });

  it('pitch: vibrato and a bend are followed, a steady note has none', () => {
    const p: Played[] = [
      { pitch: 64, at: 0.2, end: 1.4, gain: 1, string: 2 },
      { pitch: 67, at: 1.6, end: 3, gain: 1, string: 2, bend: (t) => 40 * Math.sin(2 * Math.PI * 5.5 * t) },
      { pitch: 69, at: 3.2, end: 4.4, gain: 1, string: 2, bend: (t) => 200 * Math.min(1, Math.max(0, (t - 0.3) / 0.15)) },
    ];
    const e = measureExpression(record(5, p), asHeard(p));
    expect(e[0].cents).toBeUndefined();
    const vib = e[1].cents!.slice(4);
    expect(Math.max(...vib)).toBeGreaterThan(20);
    expect(Math.min(...vib)).toBeLessThan(-20);
    const bend = e[2].cents!;
    expect(Math.abs(bend[Math.round(0.2 / CENTS_STEP)])).toBeLessThan(15);
    expect(Math.abs(bend[Math.round(0.8 / CENTS_STEP)] - 200)).toBeLessThan(15);
  });

  it('hammer-ons: a note without a pick that goes on from its string; a picked one is not', () => {
    const p: Played[] = [
      { pitch: 57, at: 0.2, end: 0.6, gain: 1, string: 3 },
      { pitch: 59, at: 0.6, end: 1.2, gain: 0.75, string: 3, soft: true },
      { pitch: 57, at: 1.6, end: 2, gain: 1, string: 3 },
      { pitch: 59, at: 2, end: 2.6, gain: 1, string: 3 },
    ];
    const e = measureExpression(record(3, p), asHeard(p));
    expect(e.map((x) => !!x.legato)).toEqual([false, true, false, false]);
  });
});

describe('what is stored', () => {
  const how = { db: -6, offset: 2, env: [0, -1, -3], cents: [0, 20, 40] };
  it('the import keeps the measured loudness, length and movement; a bend stays inside its note', () => {
    const [n] = notesFromModel([{ pitch: 64, onset: 1, offset: 1.2, string: 1, fret: 0, score: 0.9, how }]);
    expect(n).toMatchObject({ dur: 1, vel: velocityOf(-6), how: { env: [0, -1, -3], cents: [0, 20, 40] } });
    expect(heardLength(0.2, { at: 0.4 })).toBeCloseTo(0.45);
    // the guitar sound's gain at that velocity is the level that was heard
    for (const db of [0, -3, -6, -10]) expect(20 * Math.log10(0.25 + 0.75 * velocityOf(db) ** 2)).toBeCloseTo(db, 0);
  });

  const part = (notes: object[]) => ({ v: 1, id: 'g', name: 'Guitar', tuning: [64, 59, 55, 50, 45, 40], capo: 0, source: { kind: 'transcribed', input: 'guitar', model: 'high', modelId: 'm' }, estimated: true, notes, createdAt: 0 }) as unknown as GuitarPart;
  const note = { id: 1, midi: 64, start: 1, dur: 0.2, vel: 0.9, string: 1, fret: 0 };

  it('damaged details are dropped or limited, the note stays', () => {
    const read = (h: unknown) => sanitizeGuitarData({ v: 1, parts: [part([{ ...note, how: h }])] })!.parts[0].notes[0].how;
    expect(read({ env: [0, -5], cents: [9000], legato: true })).toEqual({ env: [0, -5], cents: [500], legato: true });
    for (const bad of [7, {}, { env: 'x' }, { env: [NaN], cents: [] }, { env: new Array(5000).fill(0) }]) expect(read(bad)).toBeUndefined();
  });

  it('an older tab is measured once; notes fixed in the meantime are left alone', () => {
    const old = part([note, { ...note, id: 2, start: 2 }]);
    const g = { v: 1 as const, parts: [old] };
    expect(needsHearing(g)).toBe(old);
    expect(needsHearing({ v: 1, parts: [{ ...old, source: { ...old.source, input: 'mix-other' } as never }] })).toBeNull();
    const fixed = { v: 1 as const, parts: [{ ...old, notes: [old.notes[0], { ...old.notes[1], midi: 65, fret: 1 }] }] };
    const out = withHeard(fixed, old, [how, how]);
    expect(out.parts[0].notes[0]).toMatchObject({ midi: 64, fret: 0, start: 1, dur: 1, how: { env: how.env } });
    expect(out.parts[0].notes[1]).toBe(fixed.parts[0].notes[1]);
    expect(needsHearing(out)).toBeNull();
  });
});

describe('the guitar sound follows it', () => {
  type Ev = [string, number, number];
  /** a context that writes down what is scheduled */
  function fake() {
    const sources: { rate: Ev[]; gain: Ev[]; stopped: number[] }[] = [];
    const param = (log: Ev[]) => ({
      value: 1,
      setValueAtTime: (v: number, t: number) => log.push(['set', v, t]),
      linearRampToValueAtTime: (v: number, t: number) => log.push(['ramp', v, t]),
      setTargetAtTime: (v: number, t: number) => log.push(['to', v, t]),
      cancelScheduledValues: () => undefined,
      cancelAndHoldAtTime: () => undefined,
    });
    const node = (extra: object = {}): Record<string, unknown> => {
      const n: Record<string, unknown> = { connect: (x: unknown) => x, disconnect: () => undefined, ...extra };
      return new Proxy(n, { get: (o, k) => (k in o ? o[k as string] : (o[k as string] = param([]))) });
    };
    let last: { rate: Ev[]; gain: Ev[]; stopped: number[] };
    const ctx = {
      currentTime: 0,
      sampleRate: 8000,
      createBuffer: (_c: number, n: number, sampleRate: number) => {
        const d = new Float32Array(n);
        return { length: n, sampleRate, duration: n / sampleRate, getChannelData: () => d, copyToChannel: (x: Float32Array) => d.set(x) };
      },
      createBufferSource: () => {
        const log = (last = { rate: [], gain: [], stopped: [] });
        sources.push(log);
        return node({ playbackRate: param(log.rate), start: () => undefined, stop: (t: number) => log.stopped.push(t) });
      },
      createGain: () => node({ gain: param(last?.gain ?? []) }),
    };
    return { sources, ctx: new Proxy(ctx, { get: (o, k) => (k in o ? (o as Record<string, unknown>)[k as string] : () => node()) }) };
  }
  const make = (speed = 1, sound: GuitarSound = 'clean') => {
    const { ctx, sources } = fake();
    const s = new GuitarSynth(ctx as unknown as AudioContext, {} as AudioNode, 0, sound);
    s.speed = () => speed;
    sources.length = 0;
    return { s, sources };
  };

  it('vibrato and fade in song time: at half speed they take twice as long', () => {
    for (const speed of [1, 0.5]) {
      const { s, sources } = make(speed, 'acoustic');
      s.setStrings([{ id: 1, string: 1, midi: 64, start: 0, dur: 1, how: { env: [0, -3, -6], cents: [0, 0, 100] } }], false);
      s.noteOn(64, 0.8, 1, 1);
      const [, v, t] = sources[0].rate.filter((e) => e[0] === 'ramp').at(-1)!;
      expect(1200 * Math.log2(v)).toBeCloseTo(100, 0);
      expect(t).toBeCloseTo(1 + (2 * CENTS_STEP) / speed);
      expect(sources[0].gain.filter((e) => e[0] === 'ramp').at(-1)![2]).toBeCloseTo(1 + (2 * ENV_STEP) / speed);
    }
  });

  it('an electric string follows the pitch but keeps its own fade', () => {
    const { s, sources } = make();
    s.setStrings([{ id: 1, string: 1, midi: 64, start: 0, dur: 1, how: { env: [0, -3, -6], cents: [0, 0, 100] } }], false);
    s.noteOn(64, 0.8, 1, 1);
    expect(1200 * Math.log2(sources[0].rate.filter((e) => e[0] === 'ramp').at(-1)![1])).toBeCloseTo(100, 0);
    expect(sources[0].gain.filter((e) => e[0] === 'ramp')).toEqual([]);
  });

  it('a hammer-on goes on from the ringing string; without the note before it is played on its own', () => {
    const notes = [
      { id: 1, string: 1, midi: 64, start: 0, dur: 0.5 },
      { id: 2, string: 1, midi: 66, start: 0.5, dur: 0.5, how: { legato: true as const } },
    ];
    const { s, sources } = make();
    s.setStrings(notes, false);
    s.noteOn(64, 0.8, 1, 1);
    s.noteOff(64, 1.5, 1);
    s.noteOn(66, 0.8, 1.5, 2);
    expect(sources).toHaveLength(1);
    expect(sources[0].stopped).toEqual([]);
    expect(1200 * Math.log2(sources[0].rate.at(-1)![1])).toBeCloseTo(200, 0);
    s.noteOff(66, 2, 2);
    expect(sources[0].stopped).toHaveLength(1);
    const alone = make();
    alone.s.setStrings(notes, false);
    alone.s.noteOn(66, 0.8, 1.5, 2);
    expect(alone.sources).toHaveLength(1);
  });

  it('marks from a tab: a slide travels on the ringing string, farther than a hammer-on may; a mark that no longer fits is picked', () => {
    const slide = [
      { id: 1, string: 3, midi: 57, fret: 2, start: 0, dur: 0.5 },
      { id: 2, string: 3, midi: 64, fret: 9, start: 0.5, dur: 0.5, from: 'slide' as const },
    ];
    const { s, sources } = make();
    s.setStrings(slide, false);
    s.noteOn(57, 0.8, 1, 1);
    s.noteOff(57, 1.5, 1);
    s.noteOn(64, 0.8, 1.5, 2);
    expect(sources).toHaveLength(1);
    const [, v, t] = sources[0].rate.at(-1)!;
    expect(1200 * Math.log2(v)).toBeCloseTo(700, 0);
    expect(t).toBeGreaterThan(1.55);
    // a "hammer-on" down to a lower fret (the note was moved): picked again
    const wrong = make();
    wrong.s.setStrings([slide[0], { ...slide[1], midi: 56, fret: 1, from: 'hammer' as const }], false);
    wrong.s.noteOn(57, 0.8, 1, 1);
    wrong.s.noteOff(57, 1.5, 1);
    wrong.s.noteOn(56, 0.8, 1.5, 2);
    expect(wrong.sources).toHaveLength(2);
  });

  it('vibrato marked in a tab is played, the recorded one when it was heard', () => {
    const { s, sources } = make();
    s.setStrings([{ id: 1, string: 3, midi: 60, fret: 5, start: 0, dur: 1, vibrato: true }], false);
    s.noteOn(60, 0.8, 1, 1);
    const cents = sources[0].rate.filter((e) => e[0] === 'ramp').map((e) => 1200 * Math.log2(e[1]));
    expect(Math.max(...cents)).toBeGreaterThan(20);
    expect(Math.min(...cents)).toBeGreaterThan(-1);
  });
});
