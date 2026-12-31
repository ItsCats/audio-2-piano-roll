/** Reads the tab shown in a guitar video, in a worker (worker.ts). Loaded only by a guitar import of a video. */
import { watchWorker } from '../../newVersion';
import type { TabRead } from './read';
import type { TabVideoRequest, TabVideoResponse } from './worker';
export type { TabRead } from './read';
export { fitIsGood, notesFromTab, tuningOf } from './notes';

/** public/models/guitar/, with the first digits of their sha256: the number reader, and the mark reader */
const MODEL = 'models/guitar/tab-digits.onnx?v=a8dc8407';
const MARKS = 'models/guitar/tab-marks.onnx?v=6edf993e';

export interface VideoTab {
  read: TabRead | null;
  /** why there was nothing to read */
  why?: 'no-video' | 'cannot-decode' | 'failed';
}

/** Whether this browser can take a video apart (WebCodecs, and drawing in a worker). */
export const canReadVideo = (): boolean => typeof VideoDecoder !== 'undefined' && typeof OffscreenCanvas !== 'undefined' && typeof Worker !== 'undefined';

/** The tab the video shows, or none. Never fails the import: without a tab the sound is used. Rejects only when canceled. */
export function readVideoTab(file: Blob, onProgress: (f: number) => void, signal?: AbortSignal): Promise<VideoTab> {
  const abort = () => new DOMException('Canceled', 'AbortError');
  if (signal?.aborted) return Promise.reject(abort());
  if (!canReadVideo()) return Promise.resolve({ read: null, why: 'cannot-decode' });
  return new Promise((resolve, reject) => {
    const worker = watchWorker(new Worker(new URL('./worker.ts', import.meta.url), { type: 'module', name: 'tab-video' }));
    const end = (f: () => void) => {
      signal?.removeEventListener('abort', onAbort);
      worker.terminate();
      f();
    };
    const onAbort = () => end(() => reject(abort()));
    signal?.addEventListener('abort', onAbort, { once: true });
    worker.onmessage = (e: MessageEvent<TabVideoResponse>) => {
      const m = e.data;
      if (m.type === 'progress') onProgress(m.progress);
      else if (m.type === 'done') end(() => resolve({ read: m.read, ...(m.why ? { why: m.why } : {}) }));
      else {
        console.warn('[guitar] the tab in the video could not be read', m.message);
        end(() => resolve({ read: null, why: 'failed' }));
      }
    };
    worker.onerror = (e) => {
      console.warn('[guitar] the tab in the video could not be read', e.message);
      end(() => resolve({ read: null, why: 'failed' }));
    };
    const at = (path: string) => new URL(`${import.meta.env.BASE_URL}${path}`, location.href).href;
    const req: TabVideoRequest = { file, modelUrl: at(MODEL), marksUrl: at(MARKS) };
    worker.postMessage(req);
  });
}
