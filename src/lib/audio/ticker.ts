/**
 * A repeating timer for the playback scheduler that keeps ticking while the page is in the
 * background. Browsers slow down a hidden page's own timers (Safari on iPhone to about once a
 * second, sometimes much less), which left gaps in the sound when you switched apps. A timer
 * inside a small worker is not slowed the same way; its messages still reach the page. Without
 * workers (or if one can't start) it falls back to the page's setInterval.
 */

type Tick = () => void;

const WORKER_SRC = 'let id=null;onmessage=(e)=>{if(id!==null)clearInterval(id);id=null;if(e.data>0)id=setInterval(()=>postMessage(0),e.data)}';

let worker: Worker | null | undefined;
let current: Tick | null = null;

function getWorker(): Worker | null {
  if (worker !== undefined) return worker;
  worker = null;
  try {
    if (typeof Worker === 'undefined' || typeof Blob === 'undefined' || typeof URL?.createObjectURL !== 'function') return null;
    const url = URL.createObjectURL(new Blob([WORKER_SRC], { type: 'text/javascript' }));
    const w = new Worker(url);
    w.onmessage = () => current?.();
    w.onerror = () => {
      // the worker could not run: the page timer takes over
      w.terminate();
      worker = null;
      const fn = current;
      if (fn) {
        current = null;
        startTicker(fn, lastMs);
      }
    };
    worker = w;
  } catch {
    worker = null;
  }
  return worker;
}

let fallback: ReturnType<typeof setInterval> | null = null;
let lastMs = 25;

/**
 * Call `fn` every `ms` milliseconds until the returned stop function runs. One ticker at a time
 * (the app has one player): starting another stops the previous one.
 */
export function startTicker(fn: Tick, ms: number): () => void {
  stopAll();
  current = fn;
  lastMs = ms;
  const w = getWorker();
  if (w) w.postMessage(ms);
  else fallback = setInterval(fn, ms);
  return () => {
    if (current === fn) stopAll();
  };
}

function stopAll() {
  current = null;
  if (fallback !== null) clearInterval(fallback);
  fallback = null;
  worker?.postMessage(0);
}

/** Tests: forget the worker so the next start makes a new one. */
export function resetTickerForTests(): void {
  stopAll();
  worker?.terminate();
  worker = undefined;
}
