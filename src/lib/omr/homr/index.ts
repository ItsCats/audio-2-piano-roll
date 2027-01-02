// SPDX-License-Identifier: AGPL-3.0-or-later
// Part of the homr sheet-music reader (see README.md here); written for Piano2Vision, 2026.
/**
 * The homr sheet-music reader: PDF pages and photos of printed music → MusicXML, which then goes through
 * the normal score import (src/lib/score importMusicXml → songFromScore).
 *
 * A TypeScript / onnxruntime-web port of homr 0.7.1 by Christian Liebhardt and the homr contributors
 * (https://github.com/liebharc/homr, AGPL-3.0; the models are AGPL-3.0 too, and were partly trained on
 * data that may only be used non-commercially, see public/models/homr/README.md). Pipeline (worker.ts →
 * pipeline.ts): segmentation network → staff lines, noteheads, stems, bar lines, clefs (TypeScript ports
 * of homr's image analysis) → per staff a transformer (encoder + decoder) → homr's MusicXML writer.
 * Title detection (homr's OCR) is not included.
 *
 * Same calling convention as the Sheet Music Transformer reader (src/lib/omr/index.ts on its branch):
 * pages in, MusicXML + plain-language warnings out, progress by stage ('loading-model', 'finding-lines',
 * 'reading'), an AbortSignal, and the worker kept warm between jobs on desktops.
 */
import { isMemoryConstrained, isPhoneOrTablet, pageDeviceInfo, type DeviceInfo } from '../../transcription/backendChoice';
import { wasmThreads } from '../../isolation';
import { HOMR_MODELS } from './manifest';
import { homrDownloadBytes, homrReaderSupport, MAX_PAGES } from './support';
import { fitSize, MAX_INPUT_SIDE, shrinkPixels } from './page';
import { READER_STOPPED_MESSAGE } from './protocol';
import { gpuForcedOn, gpuTurnedOff, markGpuStuck, readerDebug } from './flags';
import type { HomrModelSpec, HomrPageResult, ModelFile, PageInput, Quad, ReadPage, RunStats, Stage, WorkerRequest, WorkerResponse } from './protocol';

export type { HomrModelSpec, HomrPageResult, Quad, ReadPage, RunStats, Stage } from './protocol';
export { MAX_INPUT_SIDE } from './page';
export { HOMR_GPU_KEY, READER_DEBUG_KEY, readerDebug } from './flags';
export { estimateSecondsPerPage, HOMR_EXTRA_MB, HOMR_EXTRA_MB_LOW, homrDownloadBytes, homrReaderSupport, MAX_PAGES, PHONE_SLOWDOWN, type ReaderSupport } from './support';

/** An 8-bit gray image (the SMT reader's Gray: w, h, d). */
export interface GrayImage {
  w: number;
  h: number;
  d: Uint8Array;
}

export type PageSource = ImageBitmap | ImageData | GrayImage | HTMLCanvasElement | OffscreenCanvas;

/** One page to read; for photos optionally the page corners (in the source's pixels) from the corner screen. */
export interface HomrPage {
  /**
   * the picture, or a function that makes it when its turn comes (a page ahead, while the one before is read),
   * so a long piece never has all its pages in memory; a picture made by it is closed once it is read
   */
  image: PageSource | (() => Promise<PageSource>);
  quad?: Quad | null;
}

/**
 * Progress, in the Sheet Music Transformer reader's terms (src/lib/omr/index.ts ReadProgress on its
 * branch), so its import screen can show either reader: `progress` is 0–0.15 while loading the models
 * and 0.2–1 while reading the pages; `total` 0 means the models come from the cache (nothing to
 * download). One difference: homr reads page by page, so `line`/`lines` count within the current page,
 * the same as `pageLine`/`pageLines`: the staff images homr transcribes (a piano grand staff is normally
 * one image, so for piano music these are the lines of music; a part on its own staff is one more).
 */
export interface ReadProgress {
  stage: Stage;
  /** 0..1 over the whole job, never going back */
  progress: number;
  /** loading-model: bytes downloaded / bytes to download (total 0: all from the cache) */
  loaded?: number;
  total?: number;
  /** the page being read (0-based, as the SMT reader) / pages */
  page?: number;
  pages?: number;
  /** reading: the staff image being read on this page (1-based) / staff images on it */
  line?: number;
  lines?: number;
  pageLine?: number;
  pageLines?: number;
}

export interface ReadOptions {
  onProgress?: (p: ReadProgress) => void;
  signal?: AbortSignal;
  /** title written into the MusicXML */
  title?: string;
  /** WASM threads (default wasmThreads(4)) */
  threads?: number;
  /** release the models and end the worker afterwards (default: on phones / small-memory devices) */
  release?: boolean;
  /**
   * low-memory mode: one network at a time, one window per segmentation run (default: on phones /
   * small-memory devices, and whenever `release` is asked for, e.g. the import screen's retry after a crash)
   */
  lowMemory?: boolean;
  /** model files to use instead of the shipped ones (test harnesses) */
  model?: HomrModelSpec;
  /** segmentation on the graphics chip where the browser has WebGPU (default: homrGpuDefault()) */
  gpu?: boolean;
  /** what the worker is doing, step by step (only with ?debug=reader, see flags.ts; or when given here) */
  onLog?: (text: string) => void;
  /** pages (by index) read before, in an import that stopped: not read again */
  done?: ReadonlyMap<number, ReadPage>;
  /** a page was read: keep it to go on from there after a stop */
  onPageRead?: (index: number, page: ReadPage) => void;
  /** a run on the graphics chip that sends nothing for this long is stopped and run again on the CPU (default GPU_STALL_MS) */
  gpuStallMs?: number;
}

/**
 * A run on the graphics chip that stays silent this long (no download progress, no step) is taken as
 * stuck (a WebGPU setup that never finishes): the worker is ended, the job runs again on the CPU and
 * later jobs on this device stay on the CPU (flags.ts). Every step of a normal run reports far more often.
 */
export const GPU_STALL_MS = 60_000;

export interface ReadResult {
  musicXml: string;
  /** plain-language notes for the user */
  warnings: string[];
  pages: number;
  /** staffs found on all pages (a grand staff counts as two) */
  staves: number;
  /** systems (lines of music) read */
  lines: number;
  pageInfo: HomrPageResult[];
  stats: RunStats & { ms: number };
}

/** Thrown with a message meant for the user (nothing found, unsupported browser). */
export class SheetReadError extends Error {
  override name = 'SheetReadError';
}

export const ENGINE_ID = 'homr';
/** How long an idle worker keeps its loaded models (desktops). */
export const IDLE_WORKER_MS = 60_000;

/** Absolute URLs (with ?v=<sha256 prefix> so a new model never meets an old HTTP cache entry). */
export function homrModelSpec(base: string): HomrModelSpec {
  const file = (f: { file: string; bytes: number; sha256: string; parts: readonly string[] }): ModelFile => {
    const v = `?v=${f.sha256.slice(0, 8)}`;
    return { url: new URL(`models/homr/${f.file}${v}`, base).href, parts: f.parts.map((p) => new URL(`${p}${v}`, base).href), sha256: f.sha256, bytes: f.bytes };
  };
  return { name: 'homr-0.7.1', segnet: file(HOMR_MODELS.segnet), encoder: file(HOMR_MODELS.encoder), decoder: file(HOMR_MODELS.decoder) };
}

// ------------------------------------------------------------------ worker

/**
 * Segmentation on the graphics chip by default on computers whose browser offers WebGPU (the worker
 * still checks for an adapter and falls back to the CPU if anything fails), unless turned off (flags.ts:
 * ?gpu=off, or a run on the graphics chip that got stuck on this device). Phones and tablets stay on the
 * CPU unless ?gpu=on: on an iPhone 17 Pro the CPU read a page in 30-40 s, the graphics chip in ~50 s
 * (and ~2.5 min the first time, while Safari prepared its shaders).
 */
export function homrGpuDefault(): boolean {
  if (typeof navigator === 'undefined' || !('gpu' in navigator) || !navigator.gpu) return false;
  if (gpuTurnedOff()) return false;
  if (gpuForcedOn()) return true;
  const device = pageDeviceInfo();
  return !(device && isPhoneOrTablet(device));
}

interface Warm {
  worker: Worker;
  threads: number;
  gpu: boolean;
  timer: ReturnType<typeof setTimeout>;
}
let warm: Warm | null = null;
let nextJob = 1;

function takeWorker(threads: number, gpu: boolean): Worker {
  if (warm && warm.threads === threads && warm.gpu === gpu) {
    clearTimeout(warm.timer);
    const w = warm.worker;
    warm = null;
    return w;
  }
  // a warm worker with another thread count (e.g. the one-thread retry after a crash) or another
  // WebGPU choice is ended: two
  // workers would hold the models twice
  releaseHomrReader();
  return new Worker(new URL('./worker.ts', import.meta.url), { type: 'module', name: 'homr-reader' });
}

function parkWorker(worker: Worker, threads: number, gpu: boolean): void {
  if (warm) {
    worker.terminate();
    return;
  }
  const timer = setTimeout(() => {
    if (warm?.worker === worker) warm = null;
    worker.terminate();
  }, IDLE_WORKER_MS);
  warm = { worker, threads, gpu, timer };
}

/** End the idle worker now (frees its memory). */
export function releaseHomrReader(): void {
  if (!warm) return;
  clearTimeout(warm.timer);
  warm.worker.terminate();
  warm = null;
}

const abortError = () => new DOMException('Sheet-music reading cancelled', 'AbortError');

function baseUrl(): string {
  const origin = typeof location === 'undefined' ? 'http://localhost/' : location.href;
  return new URL(import.meta.env.BASE_URL ?? '/', origin).href;
}

/**
 * The page's pixels for the worker (RGBA from images and canvases, gray as is), scaled down to fit in
 * MAX_INPUT_SIDE, and the factor they were scaled by (for the page corners). Always a copy: the
 * caller keeps its image (the corner screen may still show it).
 */
export function pagePixels(src: PageSource): Omit<PageInput, 'quad'> & { scale: number } {
  if ('d' in src && 'w' in src) {
    const s = shrinkPixels(src.d, src.w, src.h, 1);
    return { w: s.w, h: s.h, channels: 1, data: s.data === src.d ? src.d.slice() : s.data, scale: s.w / src.w };
  }
  if (typeof ImageData !== 'undefined' && src instanceof ImageData) {
    const s = shrinkPixels(src.data, src.width, src.height, 4);
    return { w: s.w, h: s.h, channels: 4, data: s.w === src.width ? s.data.slice() : s.data, scale: s.w / src.width };
  }
  const s = src as ImageBitmap | HTMLCanvasElement | OffscreenCanvas;
  // drawn at the reduced size (a full-size canvas of a 48 MP photo would be 192 MB, and over iOS Safari's canvas limit)
  const { w, h } = fitSize(s.width, s.height, MAX_INPUT_SIDE);
  const canvas: OffscreenCanvas | HTMLCanvasElement = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(w, h) : Object.assign(document.createElement('canvas'), { width: w, height: h });
  const ctx = canvas.getContext('2d', { willReadFrequently: true }) as OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D | null;
  if (!ctx) throw new SheetReadError('This browser cannot read images.');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, w, h);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(s, 0, 0, w, h);
  const d = ctx.getImageData(0, 0, w, h);
  // drop the canvas's own pixels now (the page's memory, not the GC's timing, matters on phones)
  canvas.width = 0;
  canvas.height = 0;
  return { w, h, channels: 4, data: new Uint8Array(d.data.buffer), scale: w / s.width };
}

const scaleQuad = (q: Quad | null | undefined, s: number): Quad | null => (q ? (s === 1 ? q : (q.map(([x, y]) => [x * s, y * s]) as Quad)) : null);

/**
 * The error the user sees for a failed worker job: the worker's own plain messages (download failed,
 * corrupted files) as they are; technical ones (onnxruntime, WASM out of memory) become one plain
 * sentence, and their raw text goes to the console (as the SMT reader's workerError).
 */
export function workerError(message: string, plain: boolean): SheetReadError {
  if (plain && message) return new SheetReadError(message);
  console.warn('[homr reader]', message);
  return new ReaderStopped(READER_STOPPED_MESSAGE);
}

/** The reader itself stopped (most likely out of memory): a fresh one can go on with the pages left. */
class ReaderStopped extends SheetReadError {}

/** one job at a time: a second call waits (two workers would hold the models twice) */
let queue: Promise<unknown> = Promise.resolve();

/**
 * Reads printed music from page images with homr. Rejects with an AbortError when `signal` aborts (the
 * worker is ended at once) and with a SheetReadError (message for the user) when nothing could be read.
 */
export async function readSheetImages(pages: HomrPage[], opts: ReadOptions = {}): Promise<ReadResult> {
  const device = pageDeviceInfo() ?? { ua: '' };
  if (!pages.length) throw new SheetReadError('No pages to read.');
  if (pages.length > MAX_PAGES) throw new SheetReadError(`Please choose at most ${MAX_PAGES} pages at a time.`);
  if (opts.signal?.aborted) throw abortError();
  const prev = queue;
  let done!: () => void;
  const mine = new Promise<void>((r) => (done = r));
  // the next job waits for this one and for everything before it (also when this one is cancelled while waiting)
  queue = Promise.all([prev, mine]).then(() => undefined);
  try {
    // waiting for an earlier job: a cancel still takes effect at once
    const signal = opts.signal;
    if (signal) {
      let onAbort = () => {};
      await Promise.race([prev, new Promise<void>((_, reject) => signal.addEventListener('abort', (onAbort = () => reject(abortError())), { once: true }))]).finally(() => signal.removeEventListener('abort', onAbort));
    } else await prev;
    if (opts.signal?.aborted) throw abortError();
    return await readNow(pages, opts, isMemoryConstrained(device));
  } finally {
    done();
  }
}

async function readNow(pages: HomrPage[], opts: ReadOptions, constrained: boolean): Promise<ReadResult> {
  const t0 = performance.now();
  const threads = Math.max(1, opts.threads ?? (constrained ? 1 : wasmThreads(4)));
  const release = opts.release ?? constrained;
  const lowMemory = opts.lowMemory ?? (constrained || release);
  const gpu = opts.gpu ?? homrGpuDefault();
  const model = opts.model ?? homrModelSpec(baseUrl());
  const n = pages.length;
  const debug = !!opts.onLog || readerDebug();
  const log = (text: string) => {
    if (!debug) return;
    console.info(`[sheet reader] ${text}`);
    opts.onLog?.(text);
  };
  // the pages read so far, also in a run that stopped: the next run goes on after them
  const done = new Map(opts.done);
  const keep: ReadOptions = {
    ...opts,
    done,
    onPageRead: (i, page) => {
      done.set(i, page);
      opts.onPageRead?.(i, page);
    },
  };
  let useGpu = gpu;
  for (;;) {
    const before = done.size;
    try {
      const r = await runJob(pages, keep, { threads, release, lowMemory, gpu: useGpu, model, debug, log });
      if (useGpu !== gpu) r.stats = { ...r.stats, gpuError: r.stats.gpuError ?? `no answer for ${Math.round((opts.gpuStallMs ?? GPU_STALL_MS) / 1000)} s on the graphics chip` };
      return assemble(r, n, performance.now() - t0);
    } catch (err) {
      if (err instanceof GpuStalled) {
        // the graphics chip never answered: the CPU from now on (also for the next jobs on this device)
        markGpuStuck();
        log('the graphics chip did not answer: reading again on the CPU');
        useGpu = false;
      } else if (err instanceof ReaderStopped && done.size > before) {
        // it stopped later in the piece: a fresh reader (with its memory back) goes on with the next page;
        // one that stops before reading a single page is not tried again
        log(`job stopped: ${done.size}/${n}`);
      } else throw err;
    }
  }
}

type JobResult = { musicXml: string; pages: HomrPageResult[]; stats: RunStats };

/** A run on the graphics chip that stopped answering (readNow runs the job again on the CPU). */
class GpuStalled extends Error {}

interface JobSetup {
  threads: number;
  release: boolean;
  lowMemory: boolean;
  gpu: boolean;
  model: HomrModelSpec;
  debug: boolean;
  log: (text: string) => void;
}

function runJob(pages: HomrPage[], opts: ReadOptions, { threads, release, lowMemory, gpu, model, debug, log }: JobSetup): Promise<JobResult> {
  const jobId = nextJob++;
  const n = pages.length;
  /** the next page's picture, made while the worker reads the one before */
  let ahead: { index: number; image: Promise<PageSource> } | null = null;
  const picture = (i: number): Promise<PageSource> => {
    const src = pages[i].image;
    if (typeof src !== 'function') return Promise.resolve(src);
    const made = ahead?.index === i ? ahead.image : src();
    ahead = null;
    return made;
  };
  const drop = (i: number, image: PageSource) => {
    if (typeof pages[i].image === 'function' && typeof ImageBitmap !== 'undefined' && image instanceof ImageBitmap) image.close();
  };
  const prepareAfter = (i: number) => {
    let next = i + 1;
    while (opts.done?.has(next)) next++;
    const src = pages[next]?.image;
    if (typeof src !== 'function') return;
    ahead = { index: next, image: src() };
    ahead.image.catch(() => undefined); // (said when its turn comes)
  };
  return new Promise<JobResult>((resolve, reject) => {
    const worker = takeWorker(threads, gpu);
    log(`job ${jobId}: ${threads} thread${threads > 1 ? 's' : ''}${lowMemory ? ', low memory' : ''}, graphics chip ${gpu ? 'on' : 'off'}`);
    // a run on the graphics chip that stops answering is ended and run again on the CPU
    let lastHeard = performance.now();
    const stallMs = opts.gpuStallMs ?? GPU_STALL_MS;
    const watchdog = gpu
      ? setInterval(() => {
          if (settled || performance.now() - lastHeard < stallMs) return;
          finish(false);
          reject(new GpuStalled('the graphics chip did not answer'));
        }, Math.min(5000, stallMs / 4))
      : null;
    let settled = false;
    let shown = 0;
    const show = (p: ReadProgress) => {
      shown = Math.max(shown, p.progress);
      opts.onProgress?.({ ...p, progress: shown });
    };
    const finish = (keep: boolean) => {
      settled = true;
      if (watchdog) clearInterval(watchdog);
      worker.onmessage = null;
      worker.onerror = null;
      opts.signal?.removeEventListener('abort', onAbort);
      if (ahead) {
        const { index, image } = ahead;
        ahead = null;
        void image.then((im) => drop(index, im)).catch(() => undefined);
      }
      if (keep && !release) parkWorker(worker, threads, gpu);
      else worker.terminate();
    };
    const onAbort = () => {
      if (settled) return;
      finish(false);
      reject(abortError());
    };
    opts.signal?.addEventListener('abort', onAbort, { once: true });
    // overall progress (as the SMT reader): models 0–0.15, then the pages in equal shares of 0.2–1
    worker.onmessage = (e: MessageEvent<WorkerResponse>) => {
      const m = e.data;
      if (settled || m.jobId !== jobId) return;
      lastHeard = performance.now();
      if (m.type === 'log') {
        log(m.text);
        return;
      }
      if (m.type === 'need-page') {
        const i = m.index;
        const tp = performance.now();
        picture(i)
          .then((image) => {
            if (settled) return drop(i, image);
            const { scale, ...pix } = pagePixels(image);
            drop(i, image);
            log(`page ${i + 1} prepared here: ${pix.w}×${pix.h} in ${Math.round(performance.now() - tp)} ms`);
            lastHeard = performance.now();
            const msg: WorkerRequest = { type: 'page', jobId, index: i, page: { ...pix, quad: scaleQuad(pages[i].quad, scale) } };
            worker.postMessage(msg, [pix.data.buffer]);
            prepareAfter(i);
          })
          .catch((err: unknown) => {
            if (settled) return;
            finish(false);
            // (messages written for the user: this reader's, or the one that opens PDFs and photos)
            reject(['SheetReadError', 'AbortError'].includes((err as Error)?.name) ? err : new SheetReadError('This image could not be read.'));
          });
      } else if (m.type === 'page-read') {
        opts.onPageRead?.(m.index, m.page);
      } else if (m.type === 'progress') {
        if (m.stage === 'loading-model') {
          show({ stage: m.stage, progress: 0.15 * m.progress, loaded: m.loaded ?? 0, total: m.total ?? 0 });
        } else {
          const page = m.page ?? 0;
          // per page: finding the lines ~30 %, reading the staffs ~70 %
          const within = m.stage === 'finding-lines' ? 0.3 * m.progress : 0.3 + 0.7 * m.progress;
          show({ stage: m.stage, progress: 0.2 + 0.8 * ((page + within) / n), page, pages: n, line: m.line, lines: m.lines, pageLine: m.line, pageLines: m.lines });
        }
      } else if (m.type === 'error') {
        finish(false);
        reject(workerError(m.message, !!m.plain));
      } else if (m.type === 'result') {
        finish(true);
        resolve({ musicXml: m.musicXml, pages: m.pages, stats: m.stats });
      }
    };
    worker.onerror = (e) => {
      if (settled) return;
      finish(false);
      reject(workerError(e.message || 'worker error', false));
    };
    const req: WorkerRequest = { type: 'run', jobId, pageCount: n, model, threads, release, lowMemory, gpu, title: opts.title, ...(debug ? { debug } : {}), ...(opts.done?.size ? { done: [...opts.done].map(([index, page]) => ({ index, page })) } : {}) };
    worker.postMessage(req);
  });
}

/** Worker output → result and warnings (exported for tests). */
export function assemble(r: { musicXml: string; pages: HomrPageResult[]; stats: RunStats }, nPages: number, ms = 0): ReadResult {
  const warnings: string[] = [];
  const empty = r.pages.map((p, i) => (p.error && p.errorKind !== 'too-tall' ? i + 1 : 0)).filter(Boolean);
  const tall = r.pages.map((p, i) => (p.errorKind === 'too-tall' ? i + 1 : 0)).filter(Boolean);
  const list = (a: number[]) => (a.length > 1 ? `pages ${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}` : `page ${a[0]}`);
  if (!r.musicXml || empty.length + tall.length === nPages) {
    if (tall.length === nPages)
      throw new SheetReadError(
        nPages === 1
          ? 'This image is much taller than a page of music. Crop it into pages (or a few lines of music each) and try again.'
          : 'These images are much taller than pages of music. Crop them into pages (or a few lines of music each) and try again.',
      );
    throw new SheetReadError(
      nPages === 1
        ? 'No music was found on this page. The reader needs printed sheet music (not handwriting), upright, with the whole page sharp and evenly lit.'
        : 'No music was found on these pages. The reader needs printed sheet music (not handwriting), upright, with each page sharp and evenly lit.',
    );
  }
  if (empty.length) warnings.push(`No music was found on ${list(empty)}.`);
  if (tall.length) warnings.push(`${list(tall)[0].toUpperCase()}${list(tall).slice(1)} ${tall.length > 1 ? 'were' : 'was'} skipped: much taller than a page of music. Crop ${tall.length > 1 ? 'them' : 'it'} into pages to read ${tall.length > 1 ? 'them' : 'it'}.`);
  const turned = r.pages.map((p, i) => (p.rotated ? i + 1 : 0)).filter(Boolean);
  if (turned.length) warnings.push(`${list(turned)[0].toUpperCase()}${list(turned).slice(1)} ${turned.length > 1 ? 'were' : 'was'} sideways and ${turned.length > 1 ? 'were' : 'was'} read turned upright.`);
  if (r.stats.notStored) warnings.push('The sheet-music reader could not be saved in this browser (private browsing or not enough storage), so it will be downloaded again next time.');
  if (!/<pitch>/.test(r.musicXml)) throw new SheetReadError('No notes could be read. The reader works best on clear printed music.');
  const staves = r.pages.reduce((a, p) => a + p.staves, 0);
  const lines = r.pages.reduce((a, p) => a + p.systems, 0);
  return { musicXml: r.musicXml, warnings, pages: nPages, staves, lines, pageInfo: r.pages, stats: { ...r.stats, ms } };
}

/**
 * The engine object the import screen can choose (same shape as the Sheet Music Transformer reader's):
 * `readPages(images, { onProgress, signal })` → `{ musicXml, warnings, pages, staves }`.
 */
export const homrEngine = {
  id: ENGINE_ID,
  label: 'Accurate (homr)',
  /** support(kind?, device?, threads?): the same arguments as the SMT reader's sheetReaderSupport */
  support: (_kind?: 'pdf' | 'photo', device?: DeviceInfo, threads?: number) => homrReaderSupport(device, threads),
  downloadBytes: homrDownloadBytes,
  readPages(images: (PageSource | HomrPage)[], opts: ReadOptions = {}): Promise<ReadResult> {
    const pages = images.map((p) => (typeof p === 'object' && p !== null && 'image' in p ? (p as HomrPage) : { image: p as PageSource }));
    return readSheetImages(pages, opts);
  },
  release: releaseHomrReader,
};
