// SPDX-License-Identifier: AGPL-3.0-or-later
// Part of the homr sheet-music reader (see README.md here); written for Piano2Vision, 2026.
/// <reference lib="webworker" />
/**
 * Dedicated module worker: the homr sheet-music reader (src/lib/omr/homr, derived from homr,
 * AGPL-3.0, https://github.com/liebharc/homr). Loads homr's three networks (segmentation, transformer
 * encoder and decoder; public/models/homr/) on onnxruntime-web's WASM backend, multi-threaded on
 * cross-origin-isolated pages, then reads the pages one at a time and returns their MusicXML.
 * Where the browser has WebGPU and the job asks for it, the worker loads onnxruntime-web's WebGPU build
 * instead and runs the segmentation network on the graphics chip (the encoder and decoder stay on the
 * CPU: their 8-bit matrix products have no WebGPU kernels); any WebGPU failure falls back to the CPU.
 *
 * The sessions are kept between jobs unless the request says `release`; in low-memory mode (phones)
 * only the networks of the current step exist (ort.ts stagedInfer). The page terminates an idle worker
 * (a WASM memory never shrinks while its worker lives).
 */
import { fetchBig, stopMirror } from '../../bigFiles';
import * as ortWasm from 'onnxruntime-web/wasm';
import ortWasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url';
import ortGpuWasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url';
import { expandFp16Weights } from './fp16w';
import { ortInfer, stagedInfer, type HomrSessions, type InferStats, type SessionName } from './ort';
import { pageImage, shrinkPixels, straighten } from './page';
import { NoMusicError, pagesToMusicXml, readPageUpright, SEG_BATCH, type HomrInfer, type PageProgress } from './pipeline';
import { downloadFailedMessage, PlainError } from './protocol';
import type { HomrModelSpec, HomrPageResult, ModelFile, PageInput, ProgressMessage, Quad, RunRequest, WorkerRequest, WorkerResponse } from './protocol';
import { plainEl, reviveEl, type El } from './xml';

declare const self: DedicatedWorkerGlobalScope;

const post = (msg: WorkerResponse) => self.postMessage(msg);

type Ort = typeof ortWasm;
/** the onnxruntime-web build of this worker: the WASM one, or the WebGPU one (chosen on the first job) */
let ort: Ort = ortWasm;
/** the segmentation network runs on the graphics chip (until a WebGPU error turns it off) */
let segOnGpu = false;
let gpuError = '';

/** the job being logged (RunRequest.debug), or null */
let logJob: number | null = null;
const log = (text: string) => {
  if (logJob !== null) post({ type: 'log', jobId: logJob, text });
};

/** `p`, or an error after `ms` (`p` keeps running; only for steps that do not enter onnxruntime's WASM) */
function within<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`${what}: no answer after ${Math.round(ms / 1000)} s`)), ms);
    p.then(
      (v) => (clearTimeout(t), resolve(v)),
      (e) => (clearTimeout(t), reject(e)),
    );
  });
}

/** Loads onnxruntime-web's WebGPU build if the browser offers a WebGPU adapter. */
async function loadGpuBuild(): Promise<boolean> {
  try {
    log(navigator.gpu ? 'asking for a WebGPU adapter' : 'no WebGPU in this worker');
    const adapter = await within(Promise.resolve(navigator.gpu?.requestAdapter()), 10_000, 'WebGPU adapter');
    if (!adapter) {
      gpuError = 'no WebGPU adapter';
      log(gpuError);
      return false;
    }
    log('WebGPU adapter found; loading the WebGPU build of onnxruntime');
    ort = (await within(import('onnxruntime-web/webgpu'), 30_000, 'onnxruntime WebGPU build')) as unknown as Ort;
    ort.env.wasm.wasmPaths = { wasm: new URL(ortGpuWasmUrl, self.location.href).href };
    return true;
  } catch (err) {
    gpuError = err instanceof Error ? err.message : String(err);
    log(`WebGPU off: ${gpuError}`);
    ort = ortWasm;
    return false;
  }
}
const CACHE_NAME = 'piano2vision-homr';

async function sha256Hex(buf: Uint8Array): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', buf as Uint8Array<ArrayBuffer>));
  return Array.from(d, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** cache keys whose content was sha256-checked by this worker (not hashed again when read back) */
const verified = new Set<string>();

interface FileBytes {
  bytes: Uint8Array;
  fromCache: boolean;
  /** in Cache Storage now (it can be read back from there instead of being kept in memory) */
  stored: boolean;
}

/** A model file from the Cache API (stored whole, sha256-checked) or the network (in pieces), with byte progress. */
async function loadFile(file: ModelFile, cache: Cache | null, onBytes: (n: number) => void): Promise<FileBytes> {
  const hit = cache ? await cache.match(file.url).catch(() => undefined) : undefined;
  if (hit) {
    const bytes = new Uint8Array(await hit.arrayBuffer());
    if (!file.sha256 || verified.has(file.url) || (await sha256Hex(bytes)) === file.sha256) {
      verified.add(file.url);
      return { bytes, fromCache: true, stored: true };
    }
    verified.delete(file.url);
    await cache?.delete(file.url).catch(() => false);
  }
  const urls = file.parts?.length ? file.parts : [file.url];
  // one buffer of the expected size, filled as the pieces arrive (no list of chunks + joined copy)
  let bytes = new Uint8Array(file.bytes);
  let got = 0;
  for (const u of urls) {
    let res: Response;
    try {
      res = await fetchBig(u);
    } catch (err) {
      throw new PlainError(downloadFailedMessage(file.bytes), { cause: err });
    }
    if (!res.ok || !res.body) throw new PlainError(`Could not download the sheet-music reader (HTTP ${res.status}). Try again later.`);
    const reader = res.body.getReader();
    for (;;) {
      let step: ReadableStreamReadResult<Uint8Array>;
      try {
        step = await reader.read();
      } catch (err) {
        throw new PlainError(downloadFailedMessage(file.bytes), { cause: err });
      }
      if (step.done) break;
      if (got + step.value.length > bytes.length) {
        // more than announced (test harness specs without a size): grow
        const grown = new Uint8Array(Math.max(2 * bytes.length, got + step.value.length));
        grown.set(bytes.subarray(0, got));
        bytes = grown;
      }
      bytes.set(step.value, got);
      got += step.value.length;
      onBytes(got);
    }
  }
  if (got !== bytes.length) bytes = bytes.slice(0, got);
  // the copy on the file host was wrong (bigFiles.ts): once more, from this site
  if (file.sha256 && (await sha256Hex(bytes)) !== file.sha256) {
    if (stopMirror()) return loadFile(file, cache, onBytes);
    throw new PlainError('The sheet-music reader download was corrupted. Please try again.');
  }
  let stored = false;
  if (cache) {
    try {
      await cache.put(file.url, new Response(bytes as Uint8Array<ArrayBuffer>, { headers: { 'content-type': 'application/octet-stream' } }));
      stored = true;
      verified.add(file.url);
    } catch {
      stored = false; // quota, private mode: read from memory this time, downloaded again next time
    }
  }
  return { bytes, fromCache: false, stored };
}

const NAMES = ['segnet', 'encoder', 'decoder'] as const;
const BASE_OPTIONS: ortWasm.InferenceSession.SessionOptions = {
  executionProviders: ['wasm'],
  graphOptimizationLevel: 'all',
  // the arena and memory patterns only raise the peak WASM heap
  enableCpuMemArena: false,
  enableMemPattern: false,
};

/** A session from the model bytes (float16-stored weights expanded first, see fp16w.ts). */
async function createSession(name: SessionName, bytes: Uint8Array): Promise<ortWasm.InferenceSession> {
  // the decoder steps one token at a time (small matrix products): more than two threads only cost
  // synchronisation there (rewritten decoder, Node, 150 steps: 25 ms per step with one thread, 17 with
  // two, 16–50 with four)
  const o = name === 'decoder' ? { ...BASE_OPTIONS, intraOpNumThreads: Math.min(2, ort.env.wasm.numThreads ?? 1) } : BASE_OPTIONS;
  const weights = expandFp16Weights(bytes);
  if (name === 'segnet' && segOnGpu) {
    try {
      log('creating the segmentation network on the graphics chip');
      const s = await ort.InferenceSession.create(weights, { ...o, executionProviders: ['webgpu', 'wasm'] });
      log('segmentation network ready (graphics chip)');
      return s;
    } catch (err) {
      segOnGpu = false;
      gpuError = err instanceof Error ? err.message : String(err);
      log(`graphics chip failed, CPU instead: ${gpuError}`);
    }
  }
  log(`creating the ${name} network (CPU)`);
  const s = await ort.InferenceSession.create(weights, o);
  log(`${name} network ready`);
  return s;
}

/**
 * One segmentation run on the graphics chip that takes longer than this switches to the CPU (the CPU
 * needs about 0.5 s per window with one thread on a phone; the first WebGPU run includes compiling its
 * shaders, a few seconds at most).
 */
const SLOW_GPU_MS = 10_000;
/** segmentation runs of the current job (debug log) */
let segRuns = 0;

/**
 * A WebGPU failure while segmenting (device lost, out of memory): the CPU takes over for the rest of
 * the worker's life; `reset` drops the GPU session so the next segmentation creates a CPU one.
 */
function gpuFallback(infer: HomrInfer, reset: () => Promise<void>): HomrInfer {
  return {
    ...infer,
    async segment(windows, n) {
      const onGpu = segOnGpu;
      try {
        const t0 = performance.now();
        const out = await infer.segment(windows, n);
        const ms = performance.now() - t0;
        if (++segRuns <= 3 || ms > 2000) log(`segmentation run ${segRuns} (${onGpu ? 'graphics chip' : 'CPU'}): ${(ms / 1000).toFixed(1)} s`);
        if (onGpu && segOnGpu && ms > SLOW_GPU_MS) {
          // far slower than the CPU (a software or struggling graphics chip): the CPU for the rest
          segOnGpu = false;
          gpuError = `the graphics chip took ${Math.round(ms / 1000)} s for ${n} window${n > 1 ? 's' : ''}`;
          log(`${gpuError}: CPU instead`);
          await reset();
        }
        return out;
      } catch (err) {
        if (!onGpu) throw err;
        segOnGpu = false;
        gpuError = err instanceof Error ? err.message : String(err);
        await reset();
        return infer.segment(windows, n);
      }
    },
  };
}

/** The networks of a job: all three kept (desktops), or created step by step (low-memory mode). */
interface Engine {
  key: string;
  infer: (stats: InferStats) => HomrInfer;
  release(): Promise<void>;
  threads: number;
}
let loaded: Engine | null = null;
let ortReady: number | null = null;

async function releaseSessions(): Promise<void> {
  const l = loaded;
  loaded = null;
  await l?.release().catch(() => undefined);
}

interface Loading {
  l: Engine;
  fromCache: boolean;
  reused: boolean;
  loadMs: number;
  createMs: number;
  notStored: boolean;
}

async function getEngine(req: RunRequest, progress: (m: Omit<ProgressMessage, 'type' | 'jobId'>) => void): Promise<Loading> {
  const spec: HomrModelSpec = req.model;
  const wanted = self.crossOriginIsolated ? Math.max(1, Math.min(8, req.threads)) : 1;
  const low = !!req.lowMemory;
  const key = `${spec.segnet.url}|${spec.encoder.url}|${spec.decoder.url}|${wanted}|${low}`;
  if (loaded && loaded.key === key) return { l: loaded, fromCache: true, reused: true, loadMs: 0, createMs: 0, notStored: false };
  await releaseSessions();
  if (ortReady === null) {
    segOnGpu = !!req.gpu && (await loadGpuBuild());
    log(`onnxruntime: ${segOnGpu ? 'WebGPU build' : 'WASM build'}, ${wanted} thread${wanted > 1 ? 's' : ''}${self.crossOriginIsolated ? '' : ' (page not isolated)'}`);
    if (!segOnGpu) ort.env.wasm.wasmPaths = { wasm: new URL(ortWasmUrl, self.location.href).href };
    // onnxruntime-web reads numThreads when its WASM module first loads, so a worker keeps its first count
    ort.env.wasm.numThreads = wanted;
    ort.env.wasm.proxy = false;
    ortReady = wanted;
  }
  let cache: Cache | null = null;
  try {
    cache = await caches.open(CACHE_NAME);
  } catch {
    cache = null; // no Cache API (private mode, opaque origin)
  }
  const files = [spec.segnet, spec.encoder, spec.decoder];
  // `total` counts only what has to be downloaded: 0 means everything comes from the cache (the
  // import screen then says "Starting the reader" instead of "Downloading")
  const cached = await Promise.all(files.map(async (f) => !!cache && !!(await cache.match(f.url).catch(() => undefined))));
  log(`model files: ${files.map((_f, i) => `${NAMES[i]} ${cached[i] ? 'saved' : 'to download'}`).join(', ')}${cache ? '' : ' (no Cache Storage)'}`);
  const total = files.reduce((a, f, i) => a + (cached[i] ? 0 : f.bytes), 0);
  const weight = files.map((f) => f.bytes / files.reduce((a, g) => a + g.bytes, 0));
  const done = [0, 0, 0];
  let last = 0;
  const report = (i: number, within: number) => {
    const now = performance.now();
    if (now - last < 100) return;
    last = now;
    const before = weight.slice(0, i).reduce((a, b) => a + b, 0);
    const got = done.reduce((a, b) => a + b, 0);
    progress({ stage: 'loading-model', progress: 0.95 * Math.min(1, before + weight[i] * within), loaded: total ? got : 0, total });
  };
  progress({ stage: 'loading-model', progress: 0, loaded: 0, total });
  let fromCache = true;
  let notStored = false;
  let loadMs = 0;
  let createMs = 0;
  let l: Engine;
  if (!low) {
    const sessions: Partial<HomrSessions> = {};
    try {
      for (let i = 0; i < files.length; i++) {
        // one file at a time: its bytes are dropped once its session exists (lower peak memory)
        const ta = performance.now();
        log(`${cached[i] ? 'reading' : 'downloading'} the ${NAMES[i]} file`);
        const r = await loadFile(files[i], cache, (n) => ((done[i] = n), report(i, cached[i] ? 0.5 : (0.8 * n) / files[i].bytes)));
        log(`${NAMES[i]} file ready (${Math.round(r.bytes.length / 1e6)} MB)`);
        fromCache &&= r.fromCache;
        notStored ||= !r.stored;
        const tb = performance.now();
        sessions[NAMES[i]] = await createSession(NAMES[i], r.bytes);
        loadMs += tb - ta;
        createMs += performance.now() - tb;
        report(i, 1);
      }
    } catch (err) {
      for (const s of Object.values(sessions)) await s?.release().catch(() => undefined);
      throw err;
    }
    const all = sessions as HomrSessions;
    l = {
      key,
      threads: Math.max(1, ort.env.wasm.numThreads ?? wanted),
      infer: (stats) =>
        gpuFallback(ortInfer(ort, all, stats), async () => {
          await all.segnet.release().catch(() => undefined);
          all.segnet = await createSession('segnet', (await loadFile(spec.segnet, cache, () => undefined)).bytes);
        }),
      release: async () => {
        for (const s of Object.values(all)) await s.release().catch(() => undefined);
      },
    };
  } else {
    // download / check all three now; sessions are made when their step comes (stagedInfer). Files in
    // Cache Storage are read back from there each time instead of being kept in memory.
    const kept: Partial<Record<SessionName, Uint8Array>> = {};
    for (let i = 0; i < files.length; i++) {
      const ta = performance.now();
      log(`${cached[i] ? 'reading' : 'downloading'} the ${NAMES[i]} file`);
      const r = await loadFile(files[i], cache, (n) => ((done[i] = n), report(i, n / files[i].bytes)));
      log(`${NAMES[i]} file ready (${Math.round(r.bytes.length / 1e6)} MB)`);
      fromCache &&= r.fromCache;
      notStored ||= !r.stored;
      if (!r.stored) kept[NAMES[i]] = r.bytes;
      loadMs += performance.now() - ta;
      report(i, 1);
    }
    const bytesOf = async (name: SessionName): Promise<Uint8Array> => {
      const k = kept[name];
      if (k) return k;
      const f = spec[name];
      return (await loadFile(f, cache, () => undefined)).bytes;
    };
    let staged: ReturnType<typeof stagedInfer> | null = null;
    l = {
      key,
      threads: Math.max(1, ort.env.wasm.numThreads ?? wanted),
      infer: (stats) => {
        const s = stagedInfer(ort, async (name) => createSession(name, await bytesOf(name)), stats);
        staged = s;
        return gpuFallback(s, () => s.release());
      },
      release: async () => {
        await staged?.release();
        staged = null;
      },
    };
  }
  if (cache) {
    // drop entries of older model versions (only in the folders of these models: a test spec elsewhere keeps the shipped ones)
    const dir = (u: string) => new URL(u, self.location.href).pathname.replace(/[^/]*$/, '');
    const keep = new Set(files.map((f) => new URL(f.url, self.location.href).href));
    const dirs = new Set(files.map((f) => dir(f.url)));
    let removed = 0;
    for (const r of await cache.keys().catch(() => [] as Request[])) if (!keep.has(r.url) && dirs.has(dir(r.url)) && (await cache.delete(r).catch(() => false))) removed++;
    if (removed) log(`removed ${removed} old model file${removed > 1 ? 's' : ''}`);
  }
  progress({ stage: 'loading-model', progress: 1, loaded: total, total });
  loaded = l;
  return { l, fromCache, reused: false, loadMs, createMs, notStored };
}

/** Reads one page (pixels from the page, optionally straightened to its corners). */
async function readOne(input: PageInput, infer: HomrInfer, segBatch: number, onProgress: (p: PageProgress) => void) {
  let image = pageImage(fitInput(input));
  if (input.quad) image = straighten(image, scaleQuad(input.quad, input, image));
  return readPageUpright(image, infer, { segBatch, onProgress });
}

/** The page's pixels, scaled down to MAX_INPUT_SIDE if larger (the page normally did that already). */
function fitInput(p: PageInput): PageInput {
  const s = shrinkPixels(p.data, p.w, p.h, p.channels);
  return s.w === p.w ? p : { ...p, w: s.w, h: s.h, data: s.data };
}

function scaleQuad(q: Quad, from: PageInput, to: { w: number; h: number }): Quad {
  const fx = to.w / from.w;
  const fy = to.h / from.h;
  if (fx === 1 && fy === 1) return q;
  return q.map(([x, y]) => [x * fx, y * fy]) as Quad;
}

async function run(req: RunRequest): Promise<void> {
  const { jobId } = req;
  logJob = req.debug ? jobId : null;
  segRuns = 0;
  log(`started${loaded ? ' (networks still loaded)' : ''}`);
  const progress = (m: Omit<ProgressMessage, 'type' | 'jobId'>) => post({ type: 'progress', jobId, ...m });
  const { l, fromCache, reused, loadMs, createMs, notStored } = await getEngine(req, progress);
  const stats: InferStats = { segmentMs: 0, encodeMs: 0, decodeMs: 0, steps: 0, windows: 0, staffs: 0 };
  const infer = l.infer(stats);
  const results: HomrPageResult[] = [];
  const trees: El[] = [];
  const n = req.pageCount;
  const segBatch = req.lowMemory ? 1 : SEG_BATCH;
  const done = new Map(req.done?.map((d) => [d.index, d.page]));
  for (let i = 0; i < n; i++) {
    const before = done.get(i);
    if (before) {
      if (before.xml) trees.push(reviveEl(before.xml));
      results.push(before.result);
      continue;
    }
    const input = await nextPage(jobId, i);
    log(`page ${i + 1}: ${input.w}×${input.h}`);
    const t0 = performance.now();
    try {
      const { r, rotated } = await readOne(input, infer, segBatch, (p) => {
        if (p.stage === 'reading') progress({ stage: 'reading', progress: p.progress, page: i, pages: n, line: p.staff, lines: p.staffs });
        else progress({ stage: 'finding-lines', progress: p.stage === 'segmenting' ? 0.9 * p.progress : 0.95, page: i, pages: n });
      });
      trees.push(r.xml);
      results.push({ staves: r.staffs, systems: r.systems, ms: performance.now() - t0, ...(rotated ? { rotated } : {}), bars: r.xml.find('part')?.findall('measure').length ?? 0, ...(r.places ? { places: r.places } : {}), ...(r.tempoSpots ? { tempoSpots: r.tempoSpots } : {}) });
      post({ type: 'page-read', jobId, index: i, page: { xml: plainEl(r.xml), result: results[results.length - 1] } });
    } catch (err) {
      if (!(err instanceof NoMusicError)) throw err;
      results.push({ staves: 0, systems: 0, error: err.message, errorKind: err.kind, ms: performance.now() - t0 });
      post({ type: 'page-read', jobId, index: i, page: { xml: null, result: results[results.length - 1] } });
    }
  }
  const threads = l.threads;
  if (req.release || req.lowMemory) await releaseSessions();
  post({
    type: 'result',
    jobId,
    musicXml: trees.length ? pagesToMusicXml(trees, req.title) : '',
    pages: results,
    stats: {
      fromCache,
      reusedSession: reused,
      loadMs,
      createMs,
      segmentMs: stats.segmentMs,
      encodeMs: stats.encodeMs,
      decodeMs: stats.decodeMs,
      steps: stats.steps,
      threads,
      ...(notStored ? { notStored } : {}),
      ...(req.lowMemory ? { lowMemory: true } : {}),
      ...(segOnGpu ? { gpu: true } : {}),
      ...(req.gpu && gpuError ? { gpuError } : {}),
    },
  });
}

/** pages asked for and not yet sent */
const waiting = new Map<string, (p: PageInput) => void>();

function nextPage(jobId: number, index: number): Promise<PageInput> {
  log(`asking for page ${index + 1}`);
  return new Promise((resolve) => {
    waiting.set(`${jobId}:${index}`, resolve);
    post({ type: 'need-page', jobId, index });
  });
}

// onnxruntime-web starts its WASM threads as copies of this script (worker name em-pthread…); its own
// message handler must stay in place there.
if (!(self.name ?? '').startsWith('em-pthread')) {
  // one job at a time, in order
  let queue: Promise<void> = Promise.resolve();
  self.onmessage = (e: MessageEvent<WorkerRequest>) => {
    const req = e.data;
    if (req?.type === 'page') {
      const k = `${req.jobId}:${req.index}`;
      waiting.get(k)?.(req.page);
      waiting.delete(k);
      return;
    }
    if (req?.type !== 'run') return;
    queue = queue.then(() =>
      run(req).catch(async (err) => {
        await releaseSessions();
        post({ type: 'error', jobId: req.jobId, message: err instanceof Error ? err.message : String(err), plain: err instanceof PlainError });
      }),
    );
  };
}
