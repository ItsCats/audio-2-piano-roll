/**
 * The band cover model's file gives the answers of the network it was trained as (PyTorch, tools/band-cover/golden.py)
 * on a small made-up clip. From 2026-12-12 to 2026-12-30 the shipped file had a wrong first layer (a batch norm folded
 * in with eps 0.00001; this network's are 0.01), and no check compared it with the trained network.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import * as ort from 'onnxruntime-web';
import { COVER_MODEL } from '../../src/lib/pianoSpecialist/models';

const SR = 16000;
const N = 160000;

/** the same formula as golden.py clip() */
function clip(): Float32Array {
  const x = new Float64Array(N);
  const add = (s: number, dur: number, amp: number, f: number, decay: number) => {
    for (let i = Math.max(0, Math.floor(s * SR) - 1); i < N; i++) {
      const u = i / SR - s;
      if (u < 0) continue;
      if (u >= dur) break;
      x[i] += amp * Math.sin(2 * Math.PI * f * u) * Math.exp(-decay * u);
    }
  };
  const tune = [72, 74, 76, 79, 77, 76, 74, 71];
  const roots = [48, 45, 53, 43];
  for (let b = 0; b < 19; b++) {
    const s = 0.25 + b * 0.5;
    const root = roots[Math.floor(b / 4) % 4];
    const notes = [[tune[b % 8], 0.45, 0.3], ...(b % 2 === 0 ? [[root, 0.9, 0.35], [root + 12, 0.9, 0.12], [root + 16, 0.9, 0.12], [root + 19, 0.9, 0.12]] : [])];
    for (const [midi, dur, amp] of notes) for (let k = 1; k < 5; k++) add(s, dur, amp / (k * k), 440 * 2 ** ((midi - 69) / 12) * k, 3);
    add(s, 0.03, 0.2, 1800, 150);
  }
  return Float32Array.from(x, (v) => v * 0.5);
}

describe('band cover model file', () => {
  const file = readFileSync(join(__dirname, '../../public', COVER_MODEL.path));

  it('is the file the app expects', () => {
    expect(file.length).toBe(COVER_MODEL.bytes);
    expect(createHash('sha256').update(file).digest('hex')).toBe(COVER_MODEL.sha256);
  });

  it('answers like the trained network', async () => {
    const golden = JSON.parse(readFileSync(join(__dirname, '__golden__/band-cover-parity.json'), 'utf8')) as Record<string, [number, number][]>;
    ort.env.wasm.numThreads = 1;
    const session = await ort.InferenceSession.create(file, { executionProviders: ['wasm'] });
    const out = await session.run({ audio: new ort.Tensor('float32', clip(), [1, N]) });
    for (const name of ['frame', 'onset', 'offset', 'velocity', 'beat', 'downbeat']) {
      const y = out[name].data as Float32Array;
      const worst = Math.max(...golden[name].map(([i, v]) => Math.abs(y[i] - v)));
      expect(worst, name).toBeLessThan(0.01);
    }
    await session.release();
  }, 60_000);
});
