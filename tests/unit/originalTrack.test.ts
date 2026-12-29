/** The recording's player (originalTrack.ts) and the speed change at the same pitch (stretch.ts). */
import { describe, expect, it } from 'vitest';
import { OriginalTrack } from '../../src/lib/audio/originalTrack';
import { Stretcher, toPcm, type Pcm } from '../../src/lib/audio/stretch';

const SR = 8000;
/** a recording: `f(t)` for `seconds` */
const recording = (seconds: number, f: (t: number) => number): Pcm => {
  const d = Float32Array.from({ length: Math.round(seconds * SR) }, (_, i) => f(i / SR));
  return toPcm({ numberOfChannels: 1, sampleRate: SR, length: d.length, getChannelData: () => d });
};
const tune = (t: number) => 0.4 * Math.sin(2 * Math.PI * 220 * t) + 0.2 * Math.sin(2 * Math.PI * 331 * t + 1);

/** A context that keeps what is scheduled; heard(a, b) mixes it as the speakers would get it. */
class FakeCtx {
  currentTime = 0;
  sampleRate = SR;
  made: { at: number; stop: number; data: Float32Array; ramp: { from: number; to: number } | null }[] = [];
  createBuffer = (_c: number, n: number) => {
    const d = new Float32Array(n);
    return { copyToChannel: (x: Float32Array) => d.set(x), getChannelData: () => d };
  };
  createGain = () => {
    const g = { ramp: null as { from: number; to: number } | null, connect: () => undefined, disconnect: () => undefined, gain: {} as unknown };
    let from = 0;
    g.gain = { setValueAtTime: (_v: number, t: number) => (from = t), linearRampToValueAtTime: (_v: number, t: number) => (g.ramp = { from, to: t }) };
    return g;
  };
  createBufferSource = () => {
    const made = this.made;
    let gain: { ramp: { from: number; to: number } | null };
    const self = {
      buffer: null as unknown as { getChannelData(): Float32Array },
      connect: (g: typeof gain) => (gain = g),
      start: (at: number) => made.push({ at, stop: Infinity, data: self.buffer.getChannelData(), get ramp() { return gain.ramp; } }),
      stop: (at: number) => {
        const m = made.find((x) => x.data === self.buffer.getChannelData())!;
        m.stop = Math.min(m.stop, at);
      },
    };
    return self;
  };
  heard(a: number, b: number): Float32Array {
    const out = new Float32Array(Math.round((b - a) * SR));
    for (const m of this.made) {
      const s0 = Math.round(m.at * SR);
      for (let i = 0; i < m.data.length; i++) {
        const t = (s0 + i) / SR;
        const k = s0 + i - Math.round(a * SR);
        if (k < 0 || k >= out.length || t >= m.stop) continue;
        const g = !m.ramp || t < m.ramp.from ? 1 : t >= m.ramp.to ? 0 : 1 - (t - m.ramp.from) / (m.ramp.to - m.ramp.from);
        out[k] += m.data[i] * g;
      }
    }
    return out;
  }
}
const track = (pcm: Pcm) => {
  const ctx = new FakeCtx();
  return { ctx, t: new OriginalTrack(ctx as unknown as BaseAudioContext, {} as AudioNode, pcm) };
};
const worst = (x: Float32Array, want: (i: number) => number) => x.reduce((m, v, i) => Math.max(m, Math.abs(v - want(i))), 0);

describe('the recording’s player', () => {
  it('plays the recording exactly, with no seam between the pieces', () => {
    const { ctx, t } = track(recording(12, tune));
    t.start(0.06, 2, 1);
    for (let now = 0; now < 6; now += 0.025) {
      ctx.currentTime = now;
      t.pump(now + 1.5);
    }
    expect(ctx.made.length).toBeGreaterThan(10);
    // (from a moment after the start, which fades in)
    expect(worst(ctx.heard(0.07, 6), (i) => tune(2 + 0.01 + i / SR))).toBeLessThan(2e-3);
  });

  it('a page that freezes for a second leaves no gap', () => {
    const { ctx, t } = track(recording(12, tune));
    t.start(0.06, 0, 1);
    for (const now of [0, 0.3, 1.4, 1.5, 2.8, 3.9, 4]) {
      ctx.currentTime = now;
      t.pump(now + 1.5);
    }
    expect(worst(ctx.heard(0.07, 5), (i) => tune(0.01 + i / SR))).toBeLessThan(2e-3);
  });

  it('loops from one sample to the next, and a seek or a stop cuts what was scheduled', () => {
    const { ctx, t } = track(recording(12, tune));
    t.start(0, 1, 1);
    t.pump(1.5);
    t.jump(1, 1, 1); // the loop: back to 1 s at the context time 1
    t.pump(2.5);
    const x = ctx.heard(0.01, 2);
    const want = (i: number) => tune(1 + ((0.01 + i / SR) % 1));
    // everywhere but the few milliseconds of crossfade at the loop
    expect(x.every((v, i) => Math.abs(0.01 + i / SR - 1) < 0.004 || Math.abs(v - want(i)) < 2e-3)).toBe(true);
    ctx.currentTime = 1.4;
    t.stop();
    expect(ctx.heard(1.41, 3).every((v) => v === 0)).toBe(true);
    const n = ctx.made.length;
    t.pump(5);
    t.stop();
    expect(ctx.made.length).toBe(n);
  });

  it('is silent after the recording’s end', () => {
    const { ctx, t } = track(recording(1, tune));
    t.start(0, 0.5, 1);
    t.pump(3);
    expect(ctx.heard(0.6, 3).every((v) => v === 0)).toBe(true);
  });
});

describe('slower and faster at the same pitch', () => {
  const pitch = (x: Float32Array) => {
    let best = 0;
    let lag = 0;
    for (let l = 20; l < 60; l++) {
      let s = 0;
      for (let i = 0; i + l < x.length; i++) s += x[i] * x[i + l];
      if (s > best) [best, lag] = [s, l];
    }
    return SR / lag;
  };
  const sine = recording(20, (t) => 0.5 * Math.sin(2 * Math.PI * 200 * t));

  it('keeps the pitch and the level, without clicks', () => {
    for (const rate of [0.25, 0.5, 0.75, 1.25, 2]) {
      const x = new Stretcher(sine, 0, rate).read(SR * 4)[0].slice(SR / 2);
      expect(pitch(x)).toBe(200);
      const rms = Math.sqrt(x.reduce((s, v) => s + v * v, 0) / x.length);
      expect(rms).toBeGreaterThan(0.33);
      expect(rms).toBeLessThan(0.37);
      let step = 0;
      for (let i = 1; i < x.length; i++) step = Math.max(step, Math.abs(x[i] - x[i - 1]));
      // a 200 Hz sine at 0.5 moves at most 0.079 a sample
      expect(step).toBeLessThan(0.1);
    }
  });

  it('is where it should be in the song: a click lands on time', () => {
    const click = recording(10, (t) => (Math.abs(t - 6) < 0.002 ? 0.9 : 0));
    for (const rate of [0.5, 0.75, 1.5]) {
      const x = new Stretcher(click, 2 * SR, rate).read(SR * 9)[0];
      let k = 0;
      for (let i = 0; i < x.length; i++) if (Math.abs(x[i]) > Math.abs(x[k])) k = i;
      expect(Math.abs(k / SR - (6 - 2) / rate)).toBeLessThan(0.06);
    }
  });

  it('reads the same however the output is asked for', () => {
    const a = new Stretcher(sine, 100, 0.6).read(5000)[0];
    const s = new Stretcher(sine, 100, 0.6);
    const b = [1234, 2000, 1766].flatMap((n) => [...s.read(n)[0]]);
    expect(b).toEqual([...a]);
  });
});
