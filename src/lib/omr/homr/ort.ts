// SPDX-License-Identifier: AGPL-3.0-only
// Modified (TypeScript port of homr 0.7.1) by the Piano2Vision contributors, 2026; see README.md here.
/**
 * homr's three networks on onnxruntime-web: segmentation, the transformer's encoder, and its decoder
 * stepped greedily with the KV cache the ONNX export already has (homr/transformer/decoder_inference.py).
 * The onnxruntime module is passed in, so the worker (onnxruntime-web/wasm) and the Node parity
 * check (onnxruntime-web's Node build) share this code.
 *
 * Derived from homr (AGPL-3.0, Copyright the homr contributors, https://github.com/liebharc/homr).
 */
import type * as OrtNs from 'onnxruntime-web';
import type { HomrInfer, TokenIds } from './pipeline';

type Ort = typeof OrtNs;
type Session = OrtNs.InferenceSession;
type Tensor = OrtNs.Tensor;

export interface HomrSessions {
  segnet: Session;
  encoder: Session;
  decoder: Session;
}

const DEPTH = 8;
const HEADS = 8;
const HEAD_DIM = 64;
const CACHES = DEPTH * 4;
const OUTS = ['out_rhythms', 'out_pitchs', 'out_lifts', 'out_articulations', 'out_slurs', 'out_positions'] as const;

function argmax(a: ArrayLike<number>): number {
  let best = 0;
  for (let i = 1; i < a.length; i++) if (a[i] > a[best]) best = i;
  return best;
}

/** Statistics of the network runs (milliseconds, steps). */
export interface InferStats {
  segmentMs: number;
  encodeMs: number;
  decodeMs: number;
  steps: number;
  windows: number;
  staffs: number;
}

export type SessionName = keyof HomrSessions;

/**
 * Low-memory variant (phones): only the networks of the current step exist. Segmentation runs with the
 * segmentation session alone; before the first staff is read it is released and the encoder and
 * decoder are created (and the other way round on the next page), so the WASM heap's high-water mark
 * is the larger of the two steps instead of their sum (freed WASM memory is reused, never returned).
 * Costs one session creation per step and page (a few seconds against minutes of reading on a phone).
 */
export function stagedInfer(ort: Ort, create: (name: SessionName) => Promise<Session>, stats?: InferStats): HomrInfer & { release(): Promise<void> } {
  const open: Partial<HomrSessions> = {};
  const drop = async (...names: SessionName[]) => {
    for (const n of names) {
      const sn = open[n];
      delete open[n];
      await sn?.release().catch(() => undefined);
    }
  };
  const ensure = async (...names: SessionName[]) => {
    for (const n of names) open[n] ??= await create(n);
  };
  const view = (): HomrSessions => open as HomrSessions;
  return {
    async segment(windows, n) {
      await drop('encoder', 'decoder');
      await ensure('segnet');
      return ortInfer(ort, view(), stats).segment(windows, n);
    },
    async transcribe(input, maxSteps, eos) {
      await drop('segnet');
      await ensure('encoder', 'decoder');
      return ortInfer(ort, view(), stats).transcribe(input, maxSteps, eos);
    },
    release: () => drop('segnet', 'encoder', 'decoder'),
  };
}

export function ortInfer(ort: Ort, s: HomrSessions, stats?: InferStats): HomrInfer {
  return {
    async segment(windows: Float32Array, n: number): Promise<Float32Array> {
      const t0 = performance.now();
      const input = new ort.Tensor('float32', windows, [n, 3, 320, 320]);
      const out = await s.segnet.run({ [s.segnet.inputNames[0]]: input });
      const t = out[s.segnet.outputNames[0]];
      const data = (t.data as Float32Array).slice();
      t.dispose();
      input.dispose();
      if (stats) {
        stats.segmentMs += performance.now() - t0;
        stats.windows += n;
      }
      return data;
    },

    async transcribe(inputData: Float32Array, maxSteps: number, eos: number): Promise<TokenIds[]> {
      const t0 = performance.now();
      const input = new ort.Tensor('float32', inputData, [1, 1, 256, 1280]);
      const enc = await s.encoder.run({ [s.encoder.inputNames[0]]: input });
      input.dispose();
      const context = enc[s.encoder.outputNames[0]];
      const t1 = performance.now();
      let out: TokenIds[];
      try {
        const names = s.decoder.inputNames;
        out = names.includes('max_steps')
          ? await decodeLoop(ort, s.decoder, context, maxSteps, eos)
          : names.includes('cross_bias')
            ? await decodeFast(ort, s.decoder, context, maxSteps, eos)
            : await decodeOriginal(ort, s.decoder, context, maxSteps, eos);
      } finally {
        context.dispose();
      }
      if (stats) {
        stats.encodeMs += t1 - t0;
        stats.decodeMs += performance.now() - t1;
        stats.steps += out.length;
        stats.staffs++;
      }
      return out;
    },
  };
}

const tok = (ort: Ort, v: number) => new ort.Tensor('int64', BigInt64Array.from([BigInt(v)]), [1, 1]);
const empty = (ort: Ort, len = 0) => new ort.Tensor('float32', new Float32Array(len * HEAD_DIM * HEADS), [1, HEADS, len, HEAD_DIM]);

/** argmax of each output head; disposes them */
function pick(res: Record<string, Tensor>): TokenIds {
  return OUTS.map((name) => {
    const t = res[name];
    const id = argmax(t.data as Float32Array);
    t.dispose();
    return id;
  }) as TokenIds;
}

/** homr's export as is: the whole context at step 0, then context[:, :1]; all 32 caches in and out every step */
async function decodeOriginal(ort: Ort, decoder: Session, context: Tensor, maxSteps: number, eos: number): Promise<TokenIds[]> {
  const dim = context.dims[2];
  // after the first step the decoder only gets the first context vector (homr: context[:, :1])
  const reduced = new ort.Tensor('float32', (context.data as Float32Array).slice(0, dim), [1, 1, dim]);
  let cache: Tensor[] = [];
  for (let i = 0; i < CACHES; i++) cache.push(empty(ort));
  let last: [number, number, number, number, number] = [1, 0, 0, 0, 0]; // rhythm (BOS), pitch, lift, articulation, slur
  const out: TokenIds[] = [];
  try {
    for (let step = 0; step < maxSteps; step++) {
      const feeds: Record<string, Tensor> = {
        rhythms: tok(ort, last[0]),
        pitchs: tok(ort, last[1]),
        lifts: tok(ort, last[2]),
        articulations: tok(ort, last[3]),
        slurs: tok(ort, last[4]),
        context: step === 0 ? context : reduced,
        cache_len: new ort.Tensor('int64', BigInt64Array.from([BigInt(step)]), [1]),
      };
      cache.forEach((c, i) => (feeds[`cache_in${i}`] = c));
      const res = await decoder.run(feeds);
      for (const k of ['rhythms', 'pitchs', 'lifts', 'articulations', 'slurs', 'cache_len']) feeds[k].dispose();
      for (const c of cache) c.dispose();
      cache = Array.from({ length: CACHES }, (_, i) => res[`cache_out${i}`]);
      const ids = pick(res);
      res.attention?.dispose();
      if (ids[0] === eos) break;
      out.push(ids);
      last = [ids[0], ids[1], ids[2], ids[3], ids[4]];
    }
  } finally {
    for (const c of cache) c.dispose();
    reduced.dispose();
  }
  return out;
}

/** caches of the self-attention layers (layer k: 4k, 4k + 1); 4k + 2 and 4k + 3 were cross-attention */
const SELF = Array.from({ length: CACHES }, (_, i) => i).filter((i) => i % 4 < 2);
const CROSS_LAYERS = DEPTH;

/**
 * The rewritten decoder (tests/homr/fast_decoder.py): the cross-attention keys and values are computed
 * once per staff, for the whole context and for context[:, :1] on its own, and joined into 1281 rows.
 * homr's export appends the context[:, :1] row once per step, so at step s it attends over s copies of
 * it; one copy with log(s) added to its score is the same attention (step 0: not attended at all).
 */
/** steps the loop decoder can take (the length of its score-bias table, tests/homr/loop_decoder.py) */
const LOOP_MAX_STEPS = 2048;

/**
 * The decoder of tests/homr/loop_decoder.py: decodeFast's steps inside one run (an ONNX Loop), so the
 * keys / values and caches never leave onnxruntime. Same tokens; `ids` [steps, 6] ends with the end
 * token's step when the loop stopped on it, which is left out as decodeFast leaves it out.
 */
async function decodeLoop(ort: Ort, decoder: Session, context: Tensor, maxSteps: number, eos: number): Promise<TokenIds[]> {
  const steps = Math.min(maxSteps, LOOP_MAX_STEPS);
  const feeds = {
    context,
    max_steps: new ort.Tensor('int64', BigInt64Array.from([BigInt(steps)]), []),
    eos: new ort.Tensor('int64', BigInt64Array.from([BigInt(eos)]), []),
  };
  try {
    const res = await decoder.run(feeds, ['ids']);
    const t = res.ids;
    const d = t.data as BigInt64Array;
    const out: TokenIds[] = [];
    for (let r = 0; r < t.dims[0]; r++) {
      const ids = Array.from(d.subarray(r * 6, r * 6 + 6), Number) as TokenIds;
      if (ids[0] === eos) break;
      out.push(ids);
    }
    t.dispose();
    return out;
  } finally {
    feeds.max_steps.dispose();
    feeds.eos.dispose();
  }
}

async function decodeFast(ort: Ort, decoder: Session, context: Tensor, maxSteps: number, eos: number): Promise<TokenIds[]> {
  const [, len, dim] = context.dims;
  const total = len + 1;
  const owned: Tensor[] = [];
  const keep = <T extends Tensor>(t: T): T => (owned.push(t), t);
  // inputs a run does not use still have to be given: the smallest tensors that fit
  const unused = (): Record<string, Tensor> => {
    const f: Record<string, Tensor> = {
      rhythms: keep(tok(ort, 1)),
      pitchs: keep(tok(ort, 0)),
      lifts: keep(tok(ort, 0)),
      articulations: keep(tok(ort, 0)),
      slurs: keep(tok(ort, 0)),
      cache_len: keep(new ort.Tensor('int64', BigInt64Array.from([0n]), [1])),
      context: keep(new ort.Tensor('float32', new Float32Array(dim), [1, 1, dim])),
      cross_bias: keep(new ort.Tensor('float32', new Float32Array(1), [1, 1, 1, 1])),
    };
    for (const i of SELF) f[`cache_in${i}`] = keep(empty(ort));
    for (let j = 0; j < CROSS_LAYERS; j++) {
      f[`cross_k${j}`] = keep(empty(ort, 1));
      f[`cross_v${j}`] = keep(empty(ort, 1));
    }
    return f;
  };
  const kvNames: string[] = [];
  for (let j = 0; j < CROSS_LAYERS; j++) kvNames.push(`kv_k${j}`, `kv_v${j}`);
  const reduced = keep(new ort.Tensor('float32', (context.data as Float32Array).slice(0, dim), [1, 1, dim]));
  const cross: Record<string, Tensor> = {};
  let cache: Record<string, Tensor> = {};
  try {
    const full = await decoder.run({ ...unused(), context }, kvNames);
    const one = await decoder.run({ ...unused(), context: reduced }, kvNames);
    const rows = HEAD_DIM;
    for (const name of kvNames) {
      const a = full[name].data as Float32Array;
      const b = one[name].data as Float32Array;
      const o = new Float32Array(HEADS * total * rows);
      for (let h = 0; h < HEADS; h++) {
        o.set(a.subarray(h * len * rows, (h + 1) * len * rows), h * total * rows);
        o.set(b.subarray(h * rows, (h + 1) * rows), (h * total + len) * rows);
      }
      full[name].dispose();
      one[name].dispose();
      cross[name.replace('kv_', 'cross_')] = new ort.Tensor('float32', o, [1, HEADS, total, HEAD_DIM]);
    }
    for (const t of owned.splice(0)) t.dispose();
    cache = Object.fromEntries(SELF.map((i) => [`cache_in${i}`, empty(ort)]));
    const fetch = [...OUTS, ...SELF.map((i) => `cache_out${i}`)];
    const dummyContext = keep(new ort.Tensor('float32', new Float32Array(dim), [1, 1, dim]));
    const bias = new Float32Array(total);
    let last: [number, number, number, number, number] = [1, 0, 0, 0, 0]; // rhythm (BOS), pitch, lift, articulation, slur
    const out: TokenIds[] = [];
    for (let step = 0; step < maxSteps; step++) {
      bias[len] = step === 0 ? -1e9 : Math.log(step);
      const feeds: Record<string, Tensor> = {
        rhythms: tok(ort, last[0]),
        pitchs: tok(ort, last[1]),
        lifts: tok(ort, last[2]),
        articulations: tok(ort, last[3]),
        slurs: tok(ort, last[4]),
        cache_len: new ort.Tensor('int64', BigInt64Array.from([BigInt(step)]), [1]),
        cross_bias: new ort.Tensor('float32', bias, [1, 1, 1, total]),
        context: dummyContext,
        ...cross,
        ...cache,
      };
      const res = await decoder.run(feeds, fetch);
      for (const k of ['rhythms', 'pitchs', 'lifts', 'articulations', 'slurs', 'cache_len', 'cross_bias']) feeds[k].dispose();
      for (const c of Object.values(cache)) c.dispose();
      cache = Object.fromEntries(SELF.map((i) => [`cache_in${i}`, res[`cache_out${i}`]]));
      const ids = pick(res);
      if (ids[0] === eos) break;
      out.push(ids);
      last = [ids[0], ids[1], ids[2], ids[3], ids[4]];
    }
    return out;
  } finally {
    for (const t of [...owned, ...Object.values(cross), ...Object.values(cache)]) t.dispose();
  }
}
