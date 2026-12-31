/**
 * Guitar transcription in the browser: our own guitar tab models (Guitab architecture, weights CC BY-NC-SA
 * 4.0, public/models/guitar/README.md) on onnxruntime-web in a module worker. "Normal" is the small model,
 * "High accuracy" the big one (slots.ts GUITAR_MODEL_SLOTS). Loaded only when a guitar import runs.
 *
 * runGuitarModel() takes mono 22.05 kHz audio and returns notes with string and fret (string 1 = high e).
 */
import { wasmThreads } from '../../isolation';
import { watchWorker } from '../../newVersion';
import { isMemoryConstrained, pageDeviceInfo } from '../../transcription/backendChoice';
import { modelFor, type GuitarModelSlot } from './models';
export { guitarModelEstimate, GUITAR_SECONDS_PER_MINUTE } from './slots';
import type { RawGuitarNote } from './decode';
import type { Sheet } from '../video/join';
import type { TabFit } from '../video/match';
import type { GuitarRunRequest, GuitarRunStats, GuitarStage, GuitarWorkerResponse } from './protocol';

/** the guitar model's input rate (cqt.ts CQT_SR) */
export const GUITAR_SAMPLE_RATE = 22050;
export type { RawGuitarNote } from './decode';
export type { GuitarStage, GuitarRunStats } from './protocol';
export { GUITAR_MODEL_SLOTS, modelFor, type GuitarModelSlot } from './models';
export { retunePlan, retuneNotes, isIdentityPlan, type RetunePlan } from './retune';

export interface GuitarProgress {
  stage: GuitarStage;
  progress: number;
  loaded?: number;
  total?: number;
  done?: number;
  windows?: number;
}

export interface GuitarModelResult {
  notes: RawGuitarNote[];
  modelId: string;
  ms: number;
  stats: GuitarRunStats;
  /** `opts.tab` lined up with the recording */
  fit?: TabFit | null;
}

const abortError = () => new DOMException('Guitar transcription canceled', 'AbortError');
const IDLE_WORKER_MS = 60_000;

interface Warm {
  worker: Worker;
  threads: number;
  timer: ReturnType<typeof setTimeout>;
}
let warm: Warm | null = null;
let nextJob = 1;

function takeWorker(threads: number): Worker {
  if (warm && warm.threads === threads) {
    clearTimeout(warm.timer);
    const w = warm.worker;
    warm = null;
    return w;
  }
  if (warm) {
    clearTimeout(warm.timer);
    warm.worker.terminate();
    warm = null;
  }
  return watchWorker(new Worker(new URL('./worker.ts', import.meta.url), { type: 'module', name: 'guitar-model' }));
}

function parkWorker(worker: Worker, threads: number): void {
  if (warm) {
    worker.terminate();
    return;
  }
  const timer = setTimeout(() => {
    if (warm?.worker === worker) warm = null;
    worker.terminate();
  }, IDLE_WORKER_MS);
  warm = { worker, threads, timer };
}

/** Terminate the idle worker now (frees its WASM memory). */
export function releaseGuitarModel(): void {
  if (!warm) return;
  clearTimeout(warm.timer);
  warm.worker.terminate();
  warm = null;
}

/**
 * Run the guitar model of `slot` on mono 22.05 kHz audio (copied unless `opts.transfer`; `opts.song`: a guitar taken out
 * of a full song, slots.ts GUITAR_SONG_MODELS). Progress:
 * the model download ('loading-model', once; cached afterwards), the spectrogram ('features'), the 5 s
 * windows ('analyzing'). Rejects with an AbortError when `signal` aborts (the worker is terminated).
 */
export function runGuitarModel(
  audio: Float32Array,
  slot: GuitarModelSlot,
  onProgress?: (e: GuitarProgress) => void,
  signal?: AbortSignal,
  opts: { threads?: number; release?: boolean; transfer?: boolean; shift?: number; song?: boolean; tab?: Sheet; open?: number[]; openPicked?: boolean } = {},
): Promise<GuitarModelResult> {
  if (signal?.aborted) return Promise.reject(abortError());
  const t0 = performance.now();
  const { id, model, params, rescue } = modelFor(slot, opts.song);
  const threads = Math.max(1, opts.threads ?? wasmThreads(4));
  const release = opts.release ?? isMemoryConstrained(pageDeviceInfo() ?? { ua: '' });
  const base = typeof location === 'undefined' ? 'http://localhost/' : location.href;
  const v = `?v=${model.sha256.slice(0, 8)}`;
  const modelUrl = new URL(`${import.meta.env.BASE_URL}models/guitar/${model.file}${v}`, base).href;
  const modelParts = model.parts.map((p) => new URL(`${import.meta.env.BASE_URL}${p}${v}`, base).href);
  const jobId = nextJob++;
  const whole = audio.byteOffset === 0 && audio.byteLength === audio.buffer.byteLength;
  const data = opts.transfer && whole ? audio : audio.slice();
  if (data.length < GUITAR_SAMPLE_RATE * 0.2) return Promise.reject(new Error('The recording is too short to find notes in.'));
  return new Promise<GuitarModelResult>((resolve, reject) => {
    const worker = takeWorker(threads);
    let settled = false;
    const finish = (keep: boolean) => {
      settled = true;
      worker.onmessage = null;
      worker.onerror = null;
      signal?.removeEventListener('abort', onAbort);
      if (keep && !release) parkWorker(worker, threads);
      else worker.terminate();
    };
    const onAbort = () => {
      if (settled) return;
      finish(false);
      reject(abortError());
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    worker.onmessage = (e: MessageEvent<GuitarWorkerResponse>) => {
      const m = e.data;
      if (settled || m.jobId !== jobId) return;
      if (m.type === 'progress') {
        const { stage, progress, loaded, total, done, windows } = m;
        onProgress?.({ stage, progress, loaded, total, done, windows });
      } else if (m.type === 'error') {
        finish(false);
        reject(new Error(m.message));
      } else {
        finish(true);
        resolve({ notes: m.notes, modelId: id, ms: performance.now() - t0, stats: m.stats, ...(m.fit !== undefined ? { fit: m.fit } : {}) });
      }
    };
    worker.onerror = (e) => {
      if (settled) return;
      finish(false);
      reject(new Error(`The guitar model stopped working${e.message ? `: ${e.message}` : ''}.`));
    };
    const req: GuitarRunRequest = {
      type: 'run',
      jobId,
      audio: data,
      modelUrl,
      modelParts,
      modelBytes: model.bytes,
      modelSha256: model.sha256,
      modelId: id,
      params,
      rescue,
      window: model.window,
      tabClasses: model.tabClasses,
      threads,
      release,
      ...(opts.shift ? { shift: opts.shift } : {}),
      ...(opts.tab ? { tab: opts.tab, open: opts.open, openPicked: opts.openPicked } : {}),
    };
    worker.postMessage(req, [data.buffer]);
  });
}
