/// <reference lib="webworker" />
/**
 * Dedicated module worker: reads the tab a guitar video shows (read.ts). The frames come from the file with
 * mediabunny (WebCodecs) and are drawn small and gray; the numbers are read by our own small network
 * (public/models/guitar/tab-digits.onnx and tab-marks.onnx) on onnxruntime-web. The video never leaves the device.
 */
import { ALL_FORMATS, BlobSource, Input, VideoSampleSink } from 'mediabunny';
import * as ort from 'onnxruntime-web/wasm';
import ortWasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url';
import { readTab, type FrameSource, type TabRead } from './read';
import type { RunDigits } from './digits';
import type { RunMarks } from './marks';
import type { Gray } from './gray';

declare const self: DedicatedWorkerGlobalScope;

export interface TabVideoRequest {
  file: Blob;
  /** the number reader, and the mark reader */
  modelUrl: string;
  marksUrl: string;
}
export type TabVideoResponse = { type: 'progress'; progress: number } | { type: 'done'; read: TabRead | null; why?: 'no-video' | 'cannot-decode' } | { type: 'error'; message: string };

const post = (m: TabVideoResponse) => self.postMessage(m);
/** frames are drawn at most this large: tab numbers are still 9 px and more */
const LONGEST = 1280;

async function run(req: TabVideoRequest): Promise<void> {
  const input = new Input({ source: new BlobSource(req.file), formats: ALL_FORMATS });
  try {
    const track = await input.getPrimaryVideoTrack().catch(() => null);
    // (a cover picture is a "video" of one frame)
    if (!track) return post({ type: 'done', read: null, why: 'no-video' });
    const [first, end] = await Promise.all([track.getFirstTimestamp(), track.computeDuration()]);
    if (end - first < 3) return post({ type: 'done', read: null, why: 'no-video' });
    if (!(await track.canDecode())) return post({ type: 'done', read: null, why: 'cannot-decode' });
    const k = Math.min(1, LONGEST / Math.max(track.displayWidth, track.displayHeight));
    const w = Math.max(2, Math.round(track.displayWidth * k));
    const h = Math.max(2, Math.round(track.displayHeight * k));
    const canvas = new OffscreenCanvas(w, h);
    const ctx = canvas.getContext('2d', { willReadFrequently: true, alpha: false });
    if (!ctx) throw new Error('This browser can’t read pictures from the video.');
    ctx.imageSmoothingQuality = 'high';
    const sink = new VideoSampleSink(track);
    const src: FrameSource = {
      duration: end,
      async *frames(times) {
        const at = times.map((t) => Math.max(first, Math.min(end - 1e-3, t)));
        let last = -1;
        for await (const s of sink.samplesAtTimestamps(at)) {
          if (!s) continue;
          const t = Math.max(0, s.timestamp);
          if (t <= last) {
            s.close();
            continue;
          }
          last = t;
          s.draw(ctx, 0, 0, w, h);
          s.close();
          const p = ctx.getImageData(0, 0, w, h).data;
          const g = new Uint8Array(w * h);
          // (all three colors count the same, so a blue number is as clear as a green one)
          for (let j = 0, o = 0; j < g.length; j++, o += 4) g[j] = (p[o] + p[o + 1] + p[o + 2] + 1) / 3;
          yield { t, g: { w, h, data: g } satisfies Gray };
        }
      },
    };
    // the networks load when the first page is read, not for a video without a tab
    const load = async (url: string) => {
      ort.env.wasm.wasmPaths = { wasm: new URL(ortWasmUrl, self.location.href).href };
      ort.env.wasm.numThreads = 1;
      const res = await fetch(url);
      if (!res.ok) throw new Error(`Could not download the number reader (HTTP ${res.status}).`);
      return ort.InferenceSession.create(new Uint8Array(await res.arrayBuffer()), { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
    };
    let forNumbers: ort.InferenceSession | null = null;
    let forMarks: ort.InferenceSession | null = null;
    let noMarks = false;
    const digits: RunDigits = async (x, n, width) => {
      forNumbers ??= await load(req.modelUrl);
      return (await forNumbers.run({ strip: new ort.Tensor('float32', x, [n, 1, 40, width]) })).numbers.data as Float32Array;
    };
    // (the numbers are what matters: when the marks can't be read, the tab goes on without them)
    const marks: RunMarks = async (x, n, width) => {
      try {
        if (!noMarks) {
          forMarks ??= await load(req.marksUrl);
          return (await forMarks.run({ band: new ort.Tensor('float32', x, [n, 1, 64, width]) })).marks.data as Float32Array;
        }
      } catch (err) {
        noMarks = true;
        console.warn('[guitar] the marks in the tab could not be read', err);
      }
      return new Float32Array((n * 16 * width) / 4).fill(-20);
    };
    let last = 0;
    const read = await readTab(src, digits, (f) => {
      const now = performance.now();
      if (now - last < 100 && f < 1) return;
      last = now;
      post({ type: 'progress', progress: f });
    }, marks);
    for (const s of [forNumbers, forMarks] as (ort.InferenceSession | null)[]) await s?.release().catch(() => undefined);
    post({ type: 'done', read });
  } finally {
    input.dispose();
  }
}

if (!(self.name ?? '').startsWith('em-pthread'))
  self.onmessage = (e: MessageEvent<TabVideoRequest>) => {
    if (!e.data?.file) return;
    void run(e.data).catch((err) => post({ type: 'error', message: err instanceof Error ? err.message : String(err) }));
  };
