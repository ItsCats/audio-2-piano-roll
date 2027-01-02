/// <reference lib="webworker" />
/**
 * Dedicated module worker: "Beat This!" (CPJKU, MIT; public/models/beatthis/README.md) on onnxruntime-web's WASM backend.
 * The sound of a song (22.05 kHz mono) → how much each 1/50 s sounds like a beat and like the first beat of a bar.
 */
import * as ort from 'onnxruntime-web/wasm';
import ortWasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url';
import { chunkInput, placeChunk, planChunks } from './chunks';
import { beatMel, MEL_BANDS } from './mel';

declare const self: DedicatedWorkerGlobalScope;

export interface BeatRequest {
  modelUrl: string;
  /** 22.05 kHz mono */
  audio: Float32Array;
}
export type BeatResponse = { ok: true; beat: Float32Array; downbeat: Float32Array; ms: number } | { ok: false; error: string };

// onnxruntime-web starts its WASM threads as copies of this script (worker name em-pthread…); its own messages to them are not
// for us
if (!(self.name ?? '').startsWith('em-pthread')) self.onmessage = async (e: MessageEvent<BeatRequest>) => {
  const t0 = performance.now();
  try {
    const { modelUrl, audio } = e.data;
    ort.env.wasm.wasmPaths = { wasm: new URL(ortWasmUrl, self.location.href).href };
    ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 2) - 1)) : 1;
    ort.env.wasm.proxy = false;
    const load = fetch(modelUrl).then(async (res) => {
      if (!res.ok) throw new Error(`beat model: HTTP ${res.status}`);
      return ort.InferenceSession.create(new Uint8Array(await res.arrayBuffer()), { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
    });
    const { data: mel, frames } = beatMel(audio);
    const session = await load;
    const beat = new Float32Array(frames);
    const downbeat = new Float32Array(frames);
    for (const c of planChunks(frames).reverse()) {
      const x = chunkInput(mel, frames, MEL_BANDS, c);
      const out = await session.run({ [session.inputNames[0]]: new ort.Tensor('float32', x, [1, c.length, MEL_BANDS]) });
      const act = out[session.outputNames[0]];
      if (!act || act.dims.length !== 3 || act.dims[1] !== 2 || act.dims[2] !== c.length) throw new Error('beat model: unexpected output');
      const a = act.data as Float32Array;
      placeChunk(beat, frames, c, a.subarray(0, c.length));
      placeChunk(downbeat, frames, c, a.subarray(c.length, 2 * c.length));
    }
    self.postMessage({ ok: true, beat, downbeat, ms: Math.round(performance.now() - t0) } satisfies BeatResponse, [beat.buffer, downbeat.buffer]);
  } catch (err) {
    self.postMessage({ ok: false, error: err instanceof Error ? err.message : String(err) } satisfies BeatResponse);
  }
};
