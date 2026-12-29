/// <reference lib="webworker" />
/**
 * Dedicated module worker: the fast vocals / accompaniment split (Spleeter 2-stem, Deezer, MIT; ONNX by the
 * sherpa-onnx project) with onnxruntime-web (WASM EP), the same runtime and threads as SCNet
 * (scnet.worker.ts). One worker per separation: the main thread terminates it afterwards, which gives the
 * WASM heap back. The DSP is spleeterDsp.ts.
 */
import { fetchBig, stopMirror } from '../bigFiles';
import * as ort from 'onnxruntime-web/wasm';
import ortWasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url';
import { decimate2 } from './dsp';
import { SP_BINS, SP_FRAMES, spleeterChunks, spleeterVocalsHalf, SPLEETER_RATE } from './spleeterDsp';
import type { SpleeterNetFile, SpleeterRequest, SpleeterResponse } from './protocol';

declare const self: DedicatedWorkerGlobalScope;

const post = (msg: SpleeterResponse, transfer: Transferable[] = []) => self.postMessage(msg, transfer);
const CACHE_PREFIX = 'piano2vision-spleeter-';

async function sha256Hex(buf: ArrayBuffer): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', buf));
  return Array.from(d, (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * The nets' bytes from the Cache API (one cache per net, named by its sha256; caches of other versions are
 * dropped) or the network (its parts, joined), checked against the sha256, with download progress over all nets.
 */
async function loadNets(nets: SpleeterNetFile[]): Promise<{ bytes: ArrayBuffer[]; fromCache: boolean }> {
  const names = nets.map((n) => `${CACHE_PREFIX}${n.sha256.slice(0, 16)}`);
  const total = nets.reduce((s, n) => s + n.bytes, 0);
  try {
    for (const k of await caches.keys()) if (k.startsWith(CACHE_PREFIX) && !names.includes(k)) await caches.delete(k);
  } catch {
    /* no Cache API (private mode, opaque origin) */
  }
  const out: ArrayBuffer[] = [];
  let fromCache = true;
  let base = 0;
  for (let i = 0; i < nets.length; i++) {
    const net = nets[i];
    let cache: Cache | null = null;
    try {
      cache = await caches.open(names[i]);
    } catch {
      cache = null;
    }
    const hit = cache ? await cache.match(net.url).catch(() => undefined) : undefined;
    if (hit) {
      const bytes = await hit.arrayBuffer();
      if ((await sha256Hex(bytes)) === net.sha256) {
        out.push(bytes);
        base += net.bytes;
        post({ type: 'progress', phase: 'download', done: base, total });
        continue;
      }
      await cache?.delete(net.url).catch(() => false);
    }
    fromCache = false;
    const chunks: Uint8Array[] = [];
    let got = 0;
    let last = 0;
    for (const u of net.parts) {
      let res: Response;
      try {
        res = await fetchBig(u);
      } catch (err) {
        throw new Error('Could not download the separation model. Check your connection and try again.', { cause: err });
      }
      if (!res.ok || !res.body) throw new Error(`Could not download the separation model (HTTP ${res.status}).`);
      const reader = res.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        got += value.length;
        const now = performance.now();
        if (now - last > 100) {
          last = now;
          post({ type: 'progress', phase: 'download', done: base + got, total });
        }
      }
    }
    const bytes = await new Blob(chunks as BlobPart[]).arrayBuffer();
    chunks.length = 0;
    // the copy on the file host was wrong (bigFiles.ts): once more, from this site
    if ((await sha256Hex(bytes)) !== net.sha256) {
      if (stopMirror()) {
        i--;
        continue;
      }
      throw new Error('The separation model download was corrupted. Please try again.');
    }
    if (cache) await cache.put(net.url, new Response(bytes.slice(0), { headers: { 'content-type': 'application/octet-stream' } })).catch(() => undefined);
    out.push(bytes);
    base += net.bytes;
    post({ type: 'progress', phase: 'download', done: base, total });
  }
  return { bytes: out, fromCache };
}

// onnxruntime-web starts its WASM threads as copies of this script (worker name em-pthread…); its own
// message handler must stay in place there.
if (!(self.name ?? '').startsWith('em-pthread')) self.onmessage = async (e: MessageEvent<SpleeterRequest>) => {
  const req = e.data;
  if (req.type !== 'spleeter') return;
  const sessions: ort.InferenceSession[] = [];
  try {
    const t0 = performance.now();
    ort.env.wasm.wasmPaths = { wasm: new URL(ortWasmUrl, self.location.href).href };
    // threads need cross-origin isolation (SharedArrayBuffer), enabled on every app route (src/lib/isolation.ts)
    ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 2) - 1)) : 1;
    ort.env.wasm.proxy = false;
    const wantNets = req.mode === 'ratio' ? 2 : 1;
    if (req.nets.length < wantNets) throw new Error('The separation model is incomplete.');
    const { bytes, fromCache } = await loadNets(req.nets.slice(0, wantNets));
    post({ type: 'progress', phase: 'init', done: 0, total: 1 });
    const t1 = performance.now();
    for (const b of bytes) {
      sessions.push(
        await ort.InferenceSession.create(new Uint8Array(b), {
          executionProviders: ['wasm'],
          graphOptimizationLevel: 'all',
          // as for SCNet: no arena / memory patterns, a lower peak heap
          enableCpuMemArena: false,
          enableMemPattern: false,
        }),
      );
    }
    bytes.length = 0;
    const t2 = performance.now();
    const { left, right } = req;
    const n = left.length;
    const total = spleeterChunks(n / SPLEETER_RATE);
    post({ type: 'progress', phase: 'separate', done: 0, total });
    let netMs = 0;
    const vocals = await spleeterVocalsHalf(
      left,
      right,
      async (mag) => {
        const t = performance.now();
        const outs: ort.Tensor[] = [];
        for (const s of sessions) {
          const input = new ort.Tensor('float32', mag, [2, 1, SP_FRAMES, SP_BINS]);
          const out = await s.run({ [s.inputNames[0]]: input });
          input.dispose();
          outs.push(out[s.outputNames[0]]);
        }
        netMs += performance.now() - t;
        return {
          vocals: outs[0].data as Float32Array,
          accomp: outs[1] ? (outs[1].data as Float32Array) : null,
          release: () => outs.forEach((o) => o.dispose()),
        };
      },
      { mode: req.mode, onChunk: (done, all) => post({ type: 'progress', phase: 'separate', done, total: all }) },
    );
    for (const s of sessions.splice(0)) await s.release();
    const t3 = performance.now();
    // the mono mixture at 22.05 kHz (built in place in `left`, which is not needed any more)
    const mono = left;
    for (let i = 0; i < n; i++) mono[i] = (left[i] + right[i]) * 0.5;
    const mix = decimate2(mono, vocals.length);
    const accomp = new Float32Array(vocals.length);
    for (let i = 0; i < accomp.length; i++) accomp[i] = mix[i] - vocals[i];
    post(
      {
        type: 'result',
        vocals,
        accomp,
        mix,
        stats: { fromCache, loadMs: t1 - t0, createMs: t2 - t1, separateMs: t3 - t2, netMs, threads: ort.env.wasm.numThreads ?? 1 },
      },
      [vocals.buffer, accomp.buffer, mix.buffer],
    );
  } catch (err) {
    for (const s of sessions) await s.release().catch(() => undefined);
    post({ type: 'error', message: err instanceof Error ? err.message : String(err) });
  }
};
