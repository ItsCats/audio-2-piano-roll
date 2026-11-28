/**
 * The guitar model's whole pipeline on 22.05 kHz mono audio, with the model call passed in: CQT feature
 * → 5 s windows → probabilities → notes. The worker passes onnxruntime-web's session; the parity test
 * (tests/unit/guitarParity.test.ts) runs the same function in Node. No DOM, no onnxruntime here.
 */
import { CQT_BINS, cqtFeature } from './cqt';
import { extractNotes, predict, OPEN_PITCH, WINDOW, type DecodeParams, type RawGuitarNote, type TabProbs } from './decode';

/** One model call: x is [1, window, 288]; returns the tab [1, window, 6, C] and onset [1, window, 6] probabilities. */
export type RunWindow = (x: Float32Array, window: number) => Promise<{ tab: Float32Array; onset: Float32Array; classes: number }>;

export interface PipelineProgress {
  stage: 'features' | 'analyzing' | 'notes';
  progress: number;
  done?: number;
  windows?: number;
}

export interface PipelineResult {
  notes: RawGuitarNote[];
  probs: TabProbs;
  featureMs: number;
  inferMs: number;
  decodeMs: number;
  windows: number;
}

export async function runGuitarPipeline(
  audio: Float32Array,
  run: RunWindow,
  params: DecodeParams,
  opts: { window?: number; progress?: (p: PipelineProgress) => void; aborted?: () => boolean; openPitch?: Record<number, number> } = {},
): Promise<PipelineResult> {
  const win = opts.window ?? WINDOW;
  const progress = opts.progress ?? (() => {});
  const aborted = opts.aborted ?? (() => false);
  const t0 = performance.now();
  progress({ stage: 'features', progress: 0 });
  const feat = cqtFeature(audio, (f) => progress({ stage: 'features', progress: f }), aborted);
  const t1 = performance.now();
  let windows = 0;
  const probs = await predict(
    feat.data,
    feat.frames,
    CQT_BINS,
    async (x) => {
      if (aborted()) throw new DOMException('Canceled', 'AbortError');
      return run(x, win);
    },
    (done, total) => {
      windows = total;
      progress({ stage: 'analyzing', progress: done / total, done, windows: total });
    },
    win,
  );
  const t2 = performance.now();
  progress({ stage: 'notes', progress: 0 });
  const notes = extractNotes(probs, params, opts.openPitch ?? OPEN_PITCH);
  const t3 = performance.now();
  return { notes, probs, featureMs: t1 - t0, inferMs: t2 - t1, decodeMs: t3 - t2, windows };
}
