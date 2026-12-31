/// <reference lib="webworker" />
/**
 * Dedicated module worker: the guitar tab model (Guitab architecture, ONNX with int8 weights,
 * public/models/guitar/) on onnxruntime-web's WASM backend. Downloads the model's pieces once (Cache API,
 * checked by sha256), computes the CQT feature, runs the 5 s windows and returns the notes
 * (pipeline.ts). The session is kept for the next job unless the request says `release`.
 */
import { fetchBig, stopMirror } from '../../bigFiles';
import * as ort from 'onnxruntime-web/wasm';
import ortWasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url';
import { runGuitarPipeline } from './pipeline';
import { CQT_BINS } from './cqt';
import { measureExpression } from './expression';
import { pitchStarts } from './starts';
import { fitTab } from '../video/match';
import { soundOfTab } from '../video/sound';
import { measureBend } from './bends';
import { FPS } from './decode';
import { guitarDownloadFailed, type GuitarProgressMessage, type GuitarRunRequest, type GuitarWorkerResponse } from './protocol';

declare const self: DedicatedWorkerGlobalScope;

const post = (msg: GuitarWorkerResponse) => self.postMessage(msg);
const CACHE_PREFIX = 'piano2vision-guitar-';

async function sha256Hex(buf: ArrayBuffer): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', buf));
  return Array.from(d, (b) => b.toString(16).padStart(2, '0')).join('');
}

async function loadModel(req: GuitarRunRequest, onBytes: (loaded: number, total: number) => void): Promise<{ bytes: ArrayBuffer; fromCache: boolean }> {
  const { modelUrl: url, modelParts: parts, modelSha256: sha256, modelBytes: expected, modelId } = req;
  const prefix = `${CACHE_PREFIX}${modelId}-`;
  const cacheName = `${prefix}${sha256.slice(0, 16)}`;
  let cache: Cache | null = null;
  try {
    cache = await caches.open(cacheName);
    // older versions of this model
    for (const k of await caches.keys()) if (k.startsWith(prefix) && k !== cacheName) await caches.delete(k);
  } catch {
    cache = null; // no Cache API (private mode, opaque origin)
  }
  const hit = cache ? await cache.match(url).catch(() => undefined) : undefined;
  if (hit) {
    const bytes = await hit.arrayBuffer();
    if ((await sha256Hex(bytes)) === sha256) return { bytes, fromCache: true };
    await cache?.delete(url).catch(() => false);
  }
  const chunks: Uint8Array[] = [];
  let got = 0;
  let last = 0;
  for (const u of parts) {
    let res: Response;
    try {
      // (no-store: the pieces are cached whole in the Cache API, a second HTTP-cache copy would only cost space)
      res = await fetchBig(u, { cache: 'no-store' });
    } catch (err) {
      throw new Error(guitarDownloadFailed(expected), { cause: err });
    }
    if (!res.ok || !res.body) throw new Error(`Could not download the guitar model (HTTP ${res.status}). Try again later.`);
    const reader = res.body.getReader();
    for (;;) {
      let step: ReadableStreamReadResult<Uint8Array>;
      try {
        step = await reader.read();
      } catch (err) {
        throw new Error(guitarDownloadFailed(expected), { cause: err });
      }
      if (step.done) break;
      chunks.push(step.value);
      got += step.value.length;
      const now = performance.now();
      if (now - last > 100) {
        last = now;
        onBytes(got, Math.max(expected, got));
      }
    }
  }
  onBytes(got, got);
  const bytes = await new Blob(chunks as BlobPart[]).arrayBuffer();
  chunks.length = 0;
  // the copy on the file host was wrong (bigFiles.ts): once more, from this site
  if ((await sha256Hex(bytes)) !== sha256) {
    if (stopMirror()) return loadModel(req, onBytes);
    throw new Error('The guitar model download was damaged. Please try again.');
  }
  if (cache) await cache.put(url, new Response(bytes, { headers: { 'content-type': 'application/octet-stream' } })).catch(() => undefined);
  return { bytes, fromCache: false };
}

let session: ort.InferenceSession | null = null;
let sessionKey = '';
let sessionThreads = 1;

async function getSession(req: GuitarRunRequest, progress: (m: Omit<GuitarProgressMessage, 'type' | 'jobId'>) => void) {
  const wanted = self.crossOriginIsolated ? Math.max(1, Math.min(8, req.threads)) : 1;
  const key = `${req.modelSha256}|${wanted}`;
  if (session && sessionKey === key) return { s: session, fromCache: true, reused: true, loadMs: 0, createMs: 0 };
  if (session) {
    await session.release().catch(() => undefined);
    session = null;
  }
  const t0 = performance.now();
  ort.env.wasm.wasmPaths = { wasm: new URL(ortWasmUrl, self.location.href).href };
  // onnxruntime-web reads numThreads when its WASM module first loads: a worker keeps its first count
  ort.env.wasm.numThreads = wanted;
  ort.env.wasm.proxy = false;
  progress({ stage: 'loading-model', progress: 0, loaded: 0, total: 0 });
  const { bytes, fromCache } = await loadModel(req, (loaded, total) =>
    progress({ stage: 'loading-model', progress: total > 0 ? 0.9 * Math.min(1, loaded / total) : 0, loaded, total }),
  );
  const t1 = performance.now();
  progress({ stage: 'loading-model', progress: 0.9 });
  const s = await ort.InferenceSession.create(new Uint8Array(bytes), {
    executionProviders: ['wasm'],
    graphOptimizationLevel: 'all',
    enableCpuMemArena: false,
    enableMemPattern: false,
  });
  const t2 = performance.now();
  progress({ stage: 'loading-model', progress: 1 });
  session = s;
  sessionKey = key;
  sessionThreads = Math.max(1, ort.env.wasm.numThreads ?? wanted);
  return { s, fromCache, reused: false, loadMs: t1 - t0, createMs: t2 - t1 };
}

async function run(req: GuitarRunRequest): Promise<void> {
  const t0 = performance.now();
  const { jobId } = req;
  const progress = (m: Omit<GuitarProgressMessage, 'type' | 'jobId'>) => post({ type: 'progress', jobId, ...m });
  const { s, fromCache, reused, loadMs, createMs } = await getSession(req, progress);
  const inName = s.inputNames[0];
  let classes = 0;
  const r = await runGuitarPipeline(
    req.audio,
    async (x, win) => {
      const res = await s.run({ [inName]: new ort.Tensor('float32', x, [1, win, CQT_BINS]) });
      const tab = res.tab;
      const onset = res.onset;
      if (!tab || !onset || tab.dims.length !== 4 || tab.dims[2] !== 6) throw new Error('The guitar model gave an unexpected result.');
      // the manifest's window and class count must be the model's own (a mismatch means a mixed-up file)
      if (tab.dims[1] !== win || tab.dims[3] !== req.tabClasses) {
        throw new Error(`The guitar model file doesn't match its settings (window ${tab.dims[1]}, ${tab.dims[3]} classes; expected ${win}, ${req.tabClasses}).`);
      }
      classes = tab.dims[3];
      // a model with a pitch-axis branch also gives pitch_onset / pitch_frame [1, window, bins]
      const pon = res.pitch_onset;
      const pfr = res.pitch_frame;
      const pitch = pon && pon.dims.length === 3 && pon.dims[1] === win ? { pitchOnset: pon.data as Float32Array, pitchBins: pon.dims[2], ...(pfr && pfr.dims.length === 3 && pfr.dims[2] === pon.dims[2] ? { pitchFrame: pfr.data as Float32Array } : {}) } : {};
      return { tab: tab.data as Float32Array, onset: onset.data as Float32Array, classes, ...pitch };
    },
    req.params,
    { progress: (p) => progress(p), window: req.window, rescue: req.rescue ?? null, shift: req.shift ?? 0, keepMag: !!req.tab },
  );
  // once more with the notes known: how each one was played (in the recording's own pitch: the model may have
  // heard it moved by `shift` semitones, and tuned)
  const how = measureExpression(
    req.audio,
    r.notes.map((n) => ({ pitch: n.pitch - r.shift, onset: n.onset, offset: n.offset, string: n.string })),
    r.tuning?.cents ?? 0,
  );
  const notes = r.notes.map((n, i) => ({ ...n, how: how[i] }));
  const fit = req.tab ? fitTab(req.tab, pitchStarts(r.probs, r.rate, r.shift), req.open, req.openPicked) : undefined;
  // every note of the tab as it sounds here (the model hears only a part of them)
  if (fit)
    fit.sound = soundOfTab(fit, {
      model: r.notes.map((n) => ({ pitch: n.pitch - r.shift, onset: n.onset, ...(n.bend ? { bend: n.bend } : {}) })),
      measure: (list) => measureExpression(req.audio, list, r.tuning?.cents ?? 0),
      bend: (pitch, from, to, others) => {
        const b = r.mag ? measureBend(r.mag, pitch + r.shift, Math.round(from * r.rate * FPS), Math.round(to * r.rate * FPS), others.map((o) => ({ pitch: o.pitch + r.shift, onset: from, offset: to }))) : null;
        return b ? { ...b, at: b.at / r.rate, ...(b.release !== undefined ? { release: b.release / r.rate } : {}) } : null;
      },
      duration: req.audio.length / 22050,
    });
  const threads = sessionThreads;
  if (req.release) {
    await session?.release().catch(() => undefined);
    session = null;
    sessionKey = '';
  }
  post({
    type: 'result',
    jobId,
    notes,
    ...(fit !== undefined ? { fit } : {}),
    frames: r.probs.frames,
    ms: performance.now() - t0,
    stats: { fromCache, reusedSession: reused, loadMs, createMs, featureMs: r.featureMs, inferMs: r.inferMs, decodeMs: r.decodeMs, windows: r.windows, threads, classes, tuningCents: r.tuning ? Math.round(r.tuning.cents * 10) / 10 : null, tuningFix: Math.round(r.tuningCorrection * 10) / 10, lowNotes: { share: Math.round(r.lowNotes.share * 1000) / 1000, midi: r.lowNotes.midi }, band: { low: Number.isFinite(r.band.low) ? Math.round(r.band.low * 10) / 10 : -99, likely: r.band.likely } },
  });
}

// onnxruntime-web starts its WASM threads as copies of this script (worker name em-pthread…); its own
// message handler must stay in place there.
if (!(self.name ?? '').startsWith('em-pthread')) {
  let queue: Promise<void> = Promise.resolve();
  self.onmessage = (e: MessageEvent<GuitarRunRequest>) => {
    const req = e.data;
    if (req?.type !== 'run') return;
    queue = queue.then(() =>
      run(req).catch(async (err) => {
        await session?.release().catch(() => undefined);
        session = null;
        sessionKey = '';
        post({ type: 'error', jobId: req.jobId, message: err instanceof Error ? err.message : String(err) });
      }),
    );
  };
}
