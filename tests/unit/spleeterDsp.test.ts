import { describe, expect, it } from 'vitest';
import { CHUNK_OVERLAP, SP_BINS, SP_FRAMES, SP_HOP, SP_N_FFT, chunkWeight, frameCentre, frameCount, planChunks, spleeterVocalsHalf, vocalMask, type ChunkNets } from '../../src/lib/separation/spleeterDsp';

const RATE = 44100;

/** a band-limited stereo test signal (everything well below 11 kHz) */
function testSignal(seconds: number): { left: Float32Array; right: Float32Array } {
  const n = Math.round(seconds * RATE);
  const left = new Float32Array(n);
  const right = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / RATE;
    const env = 0.5 + 0.5 * Math.sin(2 * Math.PI * 0.7 * t);
    left[i] = 0.3 * Math.sin(2 * Math.PI * 220 * t) + 0.2 * env * Math.sin(2 * Math.PI * 1830 * t) + 0.05 * Math.sin(2 * Math.PI * 6100 * t);
    right[i] = 0.25 * Math.sin(2 * Math.PI * 330 * t + 1) + 0.15 * env * Math.sin(2 * Math.PI * 4400 * t);
  }
  // 50 ms fades: a hard start or end would be a click with energy above 11 kHz, which the split drops
  const F = 2205;
  for (let i = 0; i < F; i++) {
    const g = 0.5 - 0.5 * Math.cos((Math.PI * i) / F);
    left[i] *= g;
    right[i] *= g;
    left[n - 1 - i] *= g;
    right[n - 1 - i] *= g;
  }
  return { left, right };
}

/** the mono mix at the even samples (the half-rate output's timebase) */
function monoEven(left: Float32Array, right: Float32Array): Float32Array {
  const out = new Float32Array(Math.floor(left.length / 2));
  for (let i = 0; i < out.length; i++) out[i] = (left[2 * i] + right[2 * i]) * 0.5;
  return out;
}

function snrDb(ref: Float32Array, est: Float32Array, from = 0, to = ref.length): number {
  let s = 0;
  let e = 0;
  for (let i = from; i < to; i++) {
    s += ref[i] * ref[i];
    e += (ref[i] - est[i]) ** 2;
  }
  return 10 * Math.log10(s / Math.max(e, 1e-30));
}

/** nets whose vocal mask is `value(chunk)` everywhere (the vocals-only mask: v / |X|) */
function constantMask(value: (chunk: number) => number): { nets: ChunkNets; calls: () => number } {
  let k = 0;
  const nets: ChunkNets = async (mag) => {
    expect(mag.length).toBe(2 * SP_FRAMES * SP_BINS);
    const m = value(k++);
    const v = new Float32Array(mag.length);
    for (let i = 0; i < mag.length; i++) v[i] = mag[i] * m;
    return { vocals: v, accomp: null };
  };
  return { nets, calls: () => k };
}

describe('spleeter frame grid and chunks', () => {
  it('gives every sample all four of its frames', () => {
    for (const n of [1, 1000, 4096, 44100, 44100 * 12 + 17]) {
      const frames = frameCount(n);
      // Spleeter's grid: frame 0 is the silence before the song, frame 1 the first to reach sample 0
      expect(frameCentre(0)).toBe(-2 * SP_HOP);
      // the last frame's window still reaches the last sample, the next one would not
      expect(frameCentre(frames - 1) - SP_N_FFT / 2).toBeLessThanOrEqual(n - 1);
      expect(frameCentre(frames) - SP_N_FFT / 2).toBeGreaterThan(n - 1);
    }
  });

  it('covers every frame and cross-fades neighbouring chunks to a sum of 1', () => {
    for (const frames of [10, SP_FRAMES, SP_FRAMES + 1, 2000, 5 * SP_FRAMES]) {
      const { starts } = planChunks(frames);
      expect(starts[0]).toBe(0);
      expect(starts[starts.length - 1] + SP_FRAMES).toBeGreaterThanOrEqual(frames);
      for (let j = 0; j < frames; j++) {
        let sum = 0;
        starts.forEach((s, k) => {
          if (j >= s && j < s + SP_FRAMES) sum += chunkWeight(j - s, k, starts.length);
        });
        expect(sum).toBeCloseTo(1, 12);
      }
    }
  });
});

describe('spleeter vocal mask', () => {
  it("is Spleeter's soft ratio mask from both nets", () => {
    const v = Float32Array.from([1, 0, 3, 0]);
    const a = Float32Array.from([1, 2, 4, 0]);
    vocalMask(v, a, new Float32Array(4), 'ratio');
    expect(v[0]).toBeCloseTo(0.5, 6);
    expect(v[1]).toBeCloseTo(0, 6);
    expect(v[2]).toBeCloseTo(9 / 25, 6);
    expect(v[3]).toBeCloseTo(0.5, 6); // silence: an even split
  });

  it('is v / |X| clipped to [0, 1] from the vocals net alone', () => {
    const v = Float32Array.from([0.5, 2, 1]);
    vocalMask(v, null, Float32Array.from([1, 1, 0]), 'vocals-only');
    expect(Array.from(v)).toEqual([0.5, 1, 1]);
  });
});

describe('spleeter STFT / iSTFT at half rate', () => {
  it('gives the mono mix back with a unit mask (perfect reconstruction, chunk seams included)', async () => {
    const { left, right } = testSignal(30); // 3 chunks
    const { nets, calls } = constantMask(() => 1);
    const out = await spleeterVocalsHalf(left, right, nets, { mode: 'vocals-only' });
    expect(calls()).toBe(planChunks(frameCount(left.length)).starts.length);
    expect(calls()).toBeGreaterThanOrEqual(3);
    expect(out.length).toBe(Math.floor(left.length / 2));
    expect(snrDb(monoEven(left, right), out)).toBeGreaterThan(60);
  });

  it('scales by a constant mask, including at the very start and end', async () => {
    const { left, right } = testSignal(3);
    const out = await spleeterVocalsHalf(left, right, constantMask(() => 0.25).nets, { mode: 'vocals-only' });
    const ref = monoEven(left, right).map((x) => x * 0.25);
    expect(snrDb(ref, out, 0, 2048)).toBeGreaterThan(60);
    expect(snrDb(ref, out, ref.length - 2048)).toBeGreaterThan(60);
  });

  it('cross-fades chunks with different masks without a jump at the seams', async () => {
    const { left, right } = testSignal(40);
    const values = [0.2, 0.9, 0.4, 1, 0.1];
    const out = await spleeterVocalsHalf(left, right, constantMask((k) => values[k % values.length]).nets, { mode: 'vocals-only' });
    const ref = monoEven(left, right);
    // gain per 512-sample block (23 ms at 22.05 kHz) never jumps by more than the cross-fade allows
    const B = 512;
    const gains: number[] = [];
    for (let i = 0; i + B <= ref.length; i += B) {
      let num = 0;
      let den = 0;
      for (let k = i; k < i + B; k++) {
        num += out[k] * ref[k];
        den += ref[k] * ref[k];
      }
      gains.push(num / den);
    }
    // over the 64-frame (1.5 s) overlap a change of 0.8 is spread over ~64 blocks: ~0.013 per block
    let maxJump = 0;
    for (let i = 1; i < gains.length; i++) maxJump = Math.max(maxJump, Math.abs(gains[i] - gains[i - 1]));
    expect(maxJump).toBeLessThan(0.05);
    // inside a chunk (away from the overlaps) the gain is the chunk's own
    const framesPerBlock = B * 2 / SP_HOP;
    const mid = Math.round((SP_FRAMES - CHUNK_OVERLAP) / 2 / framesPerBlock);
    expect(gains[mid]).toBeCloseTo(0.2, 2);
  });

  it('stops between chunks when asked', async () => {
    const { left, right } = testSignal(30);
    let n = 0;
    await expect(spleeterVocalsHalf(left, right, constantMask(() => 1).nets, { mode: 'vocals-only', onChunk: () => n++, shouldStop: () => n >= 1 })).rejects.toThrow(/canceled/);
    expect(n).toBe(1);
  });
});
