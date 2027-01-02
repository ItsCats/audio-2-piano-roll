/**
 * Runs the beat model in its own worker (worker.ts): one worker per song, terminated when it answers, fails, times out
 * or the signal aborts, so its memory is given back at once.
 */
import { watchWorker } from '../../newVersion';
import type { BeatRequest, BeatResponse } from './worker';

/** The start of the model file's sha256 (the cache key). */
export const BEAT_MODEL_VERSION = 'f32a14a4';

/** How much each 1/50 s of a song sounds like a beat, and like the first beat of a bar (0–1). */
export interface BeatActivations {
  beat: Float32Array;
  downbeat: Float32Array;
}

export function runBeatModel(audio: Float32Array, signal?: AbortSignal, timeoutMs = 240_000): Promise<BeatActivations> {
  const base = typeof location === 'undefined' ? 'http://localhost/' : location.href;
  const modelUrl = new URL(`${import.meta.env.BASE_URL}models/beatthis/beatthis-small.int8.onnx?v=${BEAT_MODEL_VERSION}`, base).href;
  if (signal?.aborted) return Promise.reject(new DOMException('Aborted', 'AbortError'));
  return new Promise((resolve, reject) => {
    const worker = watchWorker(new Worker(new URL('./worker.ts', import.meta.url), { type: 'module', name: 'beat-model' }));
    const done = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      worker.terminate();
    };
    const fail = (err: unknown) => {
      done();
      reject(err);
    };
    const onAbort = () => fail(new DOMException('Aborted', 'AbortError'));
    const timer = setTimeout(() => fail(new Error('beat model: timed out')), timeoutMs);
    signal?.addEventListener('abort', onAbort, { once: true });
    worker.onmessage = (e: MessageEvent<BeatResponse>) => {
      if (!e.data.ok) return fail(new Error(e.data.error));
      done();
      resolve({ beat: e.data.beat, downbeat: e.data.downbeat });
    };
    worker.onerror = (e) => fail(new Error(e.message || 'beat model: worker failed'));
    try {
      worker.postMessage({ modelUrl, audio } satisfies BeatRequest, [audio.buffer as ArrayBuffer]);
    } catch (err) {
      fail(err);
    }
  });
}
