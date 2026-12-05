// The rewritten homr decoder (tests/homr/fast_decoder.py) as ort.ts drives it: cross-attention keys and
// values computed once per staff (the whole context, then context[:, :1] as one extra row), and the
// score bias that stands for homr's growing cache (that row s times at step s → log(s)).
import { describe, expect, it } from 'vitest';
import * as ort from 'onnxruntime-web';
import { ortInfer, type HomrSessions } from '../../../src/lib/omr/homr/ort';
import { homrGpuDefault } from '../../../src/lib/omr/homr';

const LEN = 5; // context rows (homr: 1280)
const DIM = 512;
const SELF = Array.from({ length: 32 }, (_, i) => i).filter((i) => i % 4 < 2);
const OUTS = ['out_rhythms', 'out_pitchs', 'out_lifts', 'out_articulations', 'out_slurs', 'out_positions'];

const t = (data: Float32Array, dims: number[]) => new ort.Tensor('float32', data, dims);
/** logits whose argmax is `id` */
const logits = (id: number) => {
  const a = new Float32Array(8);
  a[id] = 1;
  return t(a, [1, 1, 8]);
};

function fakeDecoder(eosAt: number) {
  const steps: { bias: number[]; k0: Float32Array; cacheLen: number; rhythm: number }[] = [];
  const kvRuns: number[] = [];
  const session = {
    inputNames: ['rhythms', 'context', 'cache_len', 'cross_bias', ...SELF.map((i) => `cache_in${i}`), 'cross_k0'],
    outputNames: [],
    async run(feeds: Record<string, ort.Tensor>, fetch?: string[]) {
      if (fetch?.[0] === 'kv_k0') {
        // keys / values per head h, row r of the given context: (rows + 1) * 1000 + h * 100 + r, so the
        // test can tell the whole-context projection (rows 5) from the one-row one (rows 1)
        const rows = feeds.context.dims[1];
        kvRuns.push(rows);
        const out: Record<string, ort.Tensor> = {};
        for (const name of fetch) {
          const d = new Float32Array(8 * rows * 64);
          for (let h = 0; h < 8; h++) for (let r = 0; r < rows; r++) d.fill((rows + 1) * 1000 + h * 100 + r, (h * rows + r) * 64, (h * rows + r + 1) * 64);
          out[name] = t(d, [1, 8, rows, 64]);
        }
        return out;
      }
      const step = Number((feeds.cache_len.data as BigInt64Array)[0]);
      steps.push({ bias: Array.from(feeds.cross_bias.data as Float32Array), k0: (feeds.cross_k0.data as Float32Array).slice(), cacheLen: step, rhythm: Number((feeds.rhythms.data as BigInt64Array)[0]) });
      expect(fetch).toEqual([...OUTS, ...SELF.map((i) => `cache_out${i}`)]);
      expect(feeds.cache_in0.dims[2]).toBe(step); // self-attention caches passed back in, one row per step
      const out: Record<string, ort.Tensor> = {};
      OUTS.forEach((n, i) => (out[n] = logits(n === 'out_rhythms' ? (step === eosAt ? 2 : 3 + (step % 3)) : i)));
      for (const i of SELF) out[`cache_out${i}`] = t(new Float32Array(8 * (step + 1) * 64), [1, 8, step + 1, 64]);
      return out;
    },
    release: async () => undefined,
  };
  return { session: session as unknown as ort.InferenceSession, steps, kvRuns };
}

const encoder = {
  inputNames: ['x'],
  outputNames: ['ctx'],
  run: async () => ({ ctx: t(new Float32Array(LEN * DIM).map((_, i) => i), [1, LEN, DIM]) }),
  release: async () => undefined,
} as unknown as ort.InferenceSession;

describe('homr reader: rewritten decoder', () => {
  it('computes the keys and values once and biases the extra row by log(step)', async () => {
    const dec = fakeDecoder(4);
    const sessions = { segnet: null, encoder, decoder: dec.session } as unknown as HomrSessions;
    const tokens = await ortInfer(ort, sessions).transcribe(new Float32Array(256 * 1280), 100, 2);
    expect(dec.kvRuns).toEqual([LEN, 1]);
    expect(tokens.map((x) => x[0])).toEqual([3, 4, 5, 3]);
    expect(tokens[0]).toEqual([3, 1, 2, 3, 4, 5]);
    expect(dec.steps.map((s) => s.cacheLen)).toEqual([0, 1, 2, 3, 4]);
    expect(dec.steps.map((s) => s.rhythm)).toEqual([1, 3, 4, 5, 3]); // BOS, then the previous step's rhythm
    for (const [step, s] of dec.steps.entries()) {
      expect(s.bias.length).toBe(LEN + 1);
      expect(s.bias.slice(0, LEN)).toEqual([0, 0, 0, 0, 0]);
      if (step === 0) expect(s.bias[LEN]).toBeLessThan(-1e8);
      else expect(s.bias[LEN]).toBeCloseTo(Math.log(step), 6);
      // per head: the 5 context rows, then the row projected from context[:, :1] alone
      for (let h = 0; h < 8; h++) {
        for (let r = 0; r < LEN; r++) expect(s.k0[(h * (LEN + 1) + r) * 64]).toBe(6000 + h * 100 + r);
        expect(s.k0[(h * (LEN + 1) + LEN) * 64 + 63]).toBe(2000 + h * 100);
      }
    }
  });

  it('stops at maxSteps', async () => {
    const dec = fakeDecoder(-1);
    const sessions = { segnet: null, encoder, decoder: dec.session } as unknown as HomrSessions;
    const tokens = await ortInfer(ort, sessions).transcribe(new Float32Array(256 * 1280), 7, 2);
    expect(tokens.length).toBe(7);
  });
});

describe('homr reader: loop decoder', () => {
  it('reads a staff in one run and leaves out the end token row', async () => {
    const runs: { maxSteps: number; eos: number; rows: number }[] = [];
    const decoder = {
      inputNames: ['context', 'max_steps', 'eos'],
      outputNames: ['ids'],
      async run(feeds: Record<string, ort.Tensor>, fetch?: string[]) {
        expect(fetch).toEqual(['ids']);
        runs.push({ maxSteps: Number((feeds.max_steps.data as BigInt64Array)[0]), eos: Number((feeds.eos.data as BigInt64Array)[0]), rows: feeds.context.dims[1] });
        const ids = BigInt64Array.from([3, 1, 2, 3, 4, 5, 4, 0, 0, 0, 0, 1, 2, 9, 9, 9, 9, 9].map(BigInt));
        return { ids: new ort.Tensor('int64', ids, [3, 6]) };
      },
      release: async () => undefined,
    } as unknown as ort.InferenceSession;
    const sessions = { segnet: null, encoder, decoder } as unknown as HomrSessions;
    const tokens = await ortInfer(ort, sessions).transcribe(new Float32Array(256 * 1280), 608, 2);
    expect(runs).toEqual([{ maxSteps: 608, eos: 2, rows: LEN }]);
    expect(tokens).toEqual([
      [3, 1, 2, 3, 4, 5],
      [4, 0, 0, 0, 0, 1],
    ]);
  });
});

describe('homr reader: WebGPU default', () => {
  it('is off without navigator.gpu (Node)', () => {
    expect(homrGpuDefault()).toBe(false);
  });
});
