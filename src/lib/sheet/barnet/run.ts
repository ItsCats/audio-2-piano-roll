/**
 * Runs the barline model in its own worker (worker.ts): one worker per request, terminated when it
 * answers, fails, times out or the signal aborts. Swapping public/models/barnet/barnet.onnx for a
 * newer model with the same input and output needs only a new MODEL_VERSION (the cache key).
 */
import { watchWorker } from '../../newVersion';
import type { BarnetRequest, BarnetResponse } from './worker';

export const MODEL_VERSION = '4';

let nextId = 1;

export function runBarnetWorker(req: Omit<BarnetRequest, 'id' | 'modelUrl'>, signal?: AbortSignal, timeoutMs = 120_000): Promise<Extract<BarnetResponse, { ok: true }>> {
  const base = typeof location === 'undefined' ? 'http://localhost/' : location.href;
  const modelUrl = new URL(`${import.meta.env.BASE_URL}models/barnet/barnet.onnx?v=${MODEL_VERSION}`, base).href;
  const id = nextId++;
  if (signal?.aborted) return Promise.reject(new DOMException('Aborted', 'AbortError'));
  return new Promise((resolve, reject) => {
    const worker = watchWorker(new Worker(new URL('./worker.ts', import.meta.url), { type: 'module', name: 'barline-model' }));
    const done = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      worker.terminate();
    };
    const onAbort = () => {
      done();
      reject(new DOMException('Aborted', 'AbortError'));
    };
    const timer = setTimeout(() => {
      done();
      reject(new Error('barline model: timed out'));
    }, timeoutMs);
    signal?.addEventListener('abort', onAbort, { once: true });
    worker.onmessage = (e: MessageEvent<BarnetResponse>) => {
      if (e.data.id !== id) return;
      done();
      if (e.data.ok) resolve(e.data);
      else reject(new Error(e.data.error));
    };
    worker.onerror = (e) => {
      done();
      reject(new Error(e.message || 'barline model: worker failed'));
    };
    try {
      worker.postMessage({ ...req, id, modelUrl } satisfies BarnetRequest);
    } catch (err) {
      done();
      reject(err);
    }
  });
}
