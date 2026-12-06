/// <reference lib="webworker" />
/**
 * Dedicated module worker: the barline model (public/models/barnet/, our own small network trained
 * on public-domain / CC0 scores from PDMX) on onnxruntime-web's WASM backend, one thread. Input:
 * frames [176][T] (features.ts); output: beat, downbeat and compound activations, T values each.
 */
import * as ort from 'onnxruntime-web/wasm';
import ortWasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url';

declare const self: DedicatedWorkerGlobalScope;

export interface BarnetRequest {
  id: number;
  modelUrl: string;
  frames: Float32Array;
  T: number;
}
export type BarnetResponse = { id: number; ok: true; act: Float32Array; T: number } | { id: number; ok: false; error: string };

let session: Promise<ort.InferenceSession> | null = null;

function getSession(url: string): Promise<ort.InferenceSession> {
  if (!session) {
    ort.env.wasm.wasmPaths = { wasm: new URL(ortWasmUrl, self.location.href).href };
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.proxy = false;
    session = (async () => {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`barline model: HTTP ${res.status}`);
      return ort.InferenceSession.create(new Uint8Array(await res.arrayBuffer()), { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
    })();
    session.catch(() => (session = null));
  }
  return session;
}

self.onmessage = async (e: MessageEvent<BarnetRequest>) => {
  const { id, modelUrl, frames, T } = e.data;
  try {
    const s = await getSession(modelUrl);
    const out = await s.run({ [s.inputNames[0]]: new ort.Tensor('float32', frames, [1, 176, T]) });
    const act = out[s.outputNames[0]];
    if (!act || act.dims.length !== 3 || act.dims[1] !== 3 || act.dims[2] !== T) throw new Error('barline model: unexpected output');
    const data = act.data as Float32Array;
    self.postMessage({ id, ok: true, act: data, T } satisfies BarnetResponse, [data.buffer]);
  } catch (err) {
    self.postMessage({ id, ok: false, error: err instanceof Error ? err.message : String(err) } satisfies BarnetResponse);
  }
};
