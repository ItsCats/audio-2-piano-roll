/**
 * The fast split's shipped nets (public/models/spleeter/): the pieces join to the files the app checks, and a
 * smoke run of both nets through the app's DSP (spleeterDsp.ts) with onnxruntime-web (WASM) in Node.
 */
import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import * as ort from 'onnxruntime-web';
import { SPLEETER_NETS, spleeterNetList } from '../../src/lib/separation';
import { SP_BINS, SP_FRAMES, spleeterVocalsHalf } from '../../src/lib/separation/spleeterDsp';

const pub = (p: string) => join(__dirname, '../../public', p);
const joined = (parts: readonly string[]) => Buffer.concat(parts.map((p) => readFileSync(pub(p))));

describe('fast split model files', () => {
  it.each(Object.entries(SPLEETER_NETS))('%s: pieces under 10 MB that join to the checked file', (_name, net) => {
    for (const p of net.parts) {
      expect(existsSync(pub(p))).toBe(true);
      expect(statSync(pub(p)).size).toBeLessThanOrEqual(9_500_000);
    }
    const bytes = joined(net.parts);
    expect(bytes.length).toBe(net.bytes);
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(net.sha256);
  });

  it('ships its license and README', () => {
    expect(readFileSync(pub('models/spleeter/LICENSE'), 'utf8')).toMatch(/Copyright \(c\) 2019-present, Deezer SA/);
    expect(readFileSync(pub('models/spleeter/LICENSE'), 'utf8')).toMatch(/Apache License\s+Version 2\.0/);
    const readme = readFileSync(pub('models/spleeter/README.md'), 'utf8');
    for (const net of Object.values(SPLEETER_NETS)) expect(readme).toContain(net.sha256);
  });
});

describe('fast split smoke run (onnxruntime-web in Node)', () => {
  it('separates a sung-like tone over a bass line, chunk by chunk', async () => {
    ort.env.wasm.numThreads = 1;
    const sessions = await Promise.all(
      spleeterNetList('ratio').map((n) => ort.InferenceSession.create(new Uint8Array(joined(n.parts)), { executionProviders: ['wasm'], graphOptimizationLevel: 'all' })),
    );
    expect(sessions[0].inputNames).toEqual(['x']);
    const rate = 44100;
    const n = Math.round(14 * rate); // two chunks
    const left = new Float32Array(n);
    const right = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const t = i / rate;
      // a steady bass note and a gliding, vibrato "voice" with harmonics
      const bass = 0.3 * Math.sin(2 * Math.PI * 55 * t) + 0.15 * Math.sin(2 * Math.PI * 110 * t);
      const f0 = 330 * 2 ** ((0.3 * Math.sin(2 * Math.PI * 5.5 * t) + Math.floor(t) % 4) / 12);
      let ph = 0;
      for (let h = 1; h <= 8; h++) ph += Math.sin(2 * Math.PI * f0 * h * t) / h;
      left[i] = bass + 0.08 * ph;
      right[i] = bass + 0.08 * ph;
    }
    let runs = 0;
    const vocals = await spleeterVocalsHalf(
      left,
      right,
      async (mag) => {
        runs++;
        const outs = [];
        for (const s of sessions) {
          const r = await s.run({ x: new ort.Tensor('float32', mag, [2, 1, SP_FRAMES, SP_BINS]) });
          outs.push(r.y.data as Float32Array);
        }
        return { vocals: outs[0], accomp: outs[1] };
      },
      { mode: 'ratio' },
    );
    expect(runs).toBe(2);
    expect(vocals.length).toBe(Math.floor(n / 2));
    expect(vocals.every(Number.isFinite)).toBe(true);
    // the bass stays out of the vocals: the low band of the vocal estimate is far below the mix's
    const lowEnergy = (x: ArrayLike<number>, step: number) => {
      // 55 Hz correlation over the whole signal
      let c = 0;
      let s = 0;
      for (let i = 0; i < x.length; i++) {
        const t = (i * step) / rate;
        c += x[i] * Math.cos(2 * Math.PI * 55 * t);
        s += x[i] * Math.sin(2 * Math.PI * 55 * t);
      }
      return Math.hypot(c, s) / x.length;
    };
    const mixLow = lowEnergy(left, 1);
    const vocLow = lowEnergy(vocals, 2);
    expect(20 * Math.log10(vocLow / mixLow)).toBeLessThan(-12);
    // ...while something of the synthetic "voice" is (it is no real voice: about -17 dB measured)
    const rms = (x: ArrayLike<number>) => Math.sqrt(Array.from(x).reduce((a, v) => a + v * v, 0) / x.length);
    let voiceRms = 0;
    for (let i = 0; i < n; i += 2) voiceRms += (left[i] - 0.3 * Math.sin((2 * Math.PI * 55 * i) / rate) - 0.15 * Math.sin((2 * Math.PI * 110 * i) / rate)) ** 2;
    voiceRms = Math.sqrt(voiceRms / (n / 2));
    expect(20 * Math.log10(rms(vocals) / voiceRms)).toBeGreaterThan(-30);
    await Promise.all(sessions.map((s) => s.release()));
  }, 120_000);
});
