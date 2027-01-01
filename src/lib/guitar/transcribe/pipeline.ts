/**
 * The guitar model's whole pipeline on 22.05 kHz mono audio, with the model call passed in: CQT feature
 * → 5 s windows → probabilities → notes. The worker passes onnxruntime-web's session; the parity test
 * (tests/unit/guitarParity.test.ts) runs the same function in Node. No DOM, no onnxruntime here.
 */
import { CQT_BINS, cqtMagnitudes, cqtScale, type CqtMagnitudes, type Loudness } from './cqt';
import { markBends } from './bends';
import { bandEvidence, estimateTuning, lowNoteEvidence, resampleBy, tuningCorrection, type TuningEstimate } from './tuning';
import { extractNotes, predict, OPEN_PITCH, WINDOW, type DecodeParams, type RawGuitarNote, type TabProbs, type WindowOut } from './decode';
import { rescueNotes, type RescueSettings } from './rescue';

/**
 * One model call: x is [1, window, 288]; returns the tab [1, window, 6, C] and onset [1, window, 6]
 * probabilities (and, from a model with a pitch-axis branch, pitch_onset / pitch_frame [1, window, 48]).
 */
export type RunWindow = (x: Float32Array, window: number) => Promise<WindowOut>;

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
  /** the recording's measured tuning (cents from A = 440) and the correction applied before the model (0: none) */
  tuning: TuningEstimate | null;
  tuningCorrection: number;
  /** semitones the recording was raised for another tuning or a capo (retune.ts; 0: none) */
  shift: number;
  /** notes under the standard low E in the recording (tuning.ts lowNoteEvidence), measured before any move */
  lowNotes: { share: number; midi: number | null };
  /** bass or kick drum energy under any guitar's range (tuning.ts bandEvidence): a full song, not a guitar alone */
  band: { low: number; likely: boolean };
  /** the magnitudes the model heard (`keepMag`), and how much faster than the recording that was */
  mag?: CqtMagnitudes;
  rate: number;
}

export async function runGuitarPipeline(
  audio: Float32Array,
  run: RunWindow,
  params: DecodeParams,
  opts: {
    window?: number;
    progress?: (p: PipelineProgress) => void;
    aborted?: () => boolean;
    openPitch?: Record<number, number>;
    /** the model's pitch-rescue settings (rescue.ts); used only when the model gives pitch outputs */
    rescue?: RescueSettings | null;
    /** the feature's loudness scale (cqt.ts Loudness; default 'agc') */
    loudness?: Loudness;
    /** measure the recording's tuning and move it into tune before the model (tuning.ts; default on) */
    tuning?: boolean;
    /**
     * raise the recording this many semitones before the model (negative: lower), for a guitar in another
     * tuning or with a capo (retune.ts); the notes come back in the model's standard tuning, at the
     * recording's own times
     */
    shift?: number;
    /** mark bends (bends.ts; default on) */
    bends?: boolean;
    keepMag?: boolean;
  } = {},
): Promise<PipelineResult> {
  const win = opts.window ?? WINDOW;
  const progress = opts.progress ?? (() => {});
  const aborted = opts.aborted ?? (() => false);
  const t0 = performance.now();
  progress({ stage: 'features', progress: 0 });
  const tune = opts.tuning ?? true;
  const shift = Math.round(opts.shift ?? 0);
  const twice = tune || shift !== 0;
  let mag = cqtMagnitudes(audio, (f) => progress({ stage: 'features', progress: twice ? f * 0.6 : f }), aborted);
  const lowNotes = lowNoteEvidence(mag);
  const band = bandEvidence(mag);
  // a recording out of tune: resampled into tune (rate > 1 lowers it), and moved by `shift` semitones for
  // another tuning or a capo, in one resampling; the spectrogram made again
  const tuning = tune ? estimateTuning(mag) : null;
  const fix = tuning ? tuningCorrection(tuning) : 0;
  const rate = fix || shift ? Math.pow(2, (fix - 100 * shift) / 1200) : 1;
  if (rate !== 1) mag = cqtMagnitudes(resampleBy(audio, rate), (f) => progress({ stage: 'features', progress: 0.6 + f * 0.4 }), aborted);
  const feat = cqtScale(mag, opts.loudness ?? 'agc');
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
  let notes = extractNotes(probs, params, opts.openPitch ?? OPEN_PITCH);
  if (opts.rescue && probs.pitchOnset && probs.pitchBins) {
    const added = rescueNotes(notes, { tab: probs.tab, pitchOnset: probs.pitchOnset, pitchFrame: probs.pitchFrame ?? null, frames: probs.frames, classes: probs.classes, bins: probs.pitchBins }, opts.rescue);
    if (added.length) notes = [...notes, ...added].sort((a, b) => a.onset - b.onset || a.string - b.string);
  }
  if (opts.bends ?? true) notes = markBends(notes, mag);
  // back to the recording's own time (the probabilities stay on the corrected recording's frames)
  if (rate !== 1)
    notes = notes.map((n) => ({
      ...n,
      onset: n.onset / rate,
      offset: n.offset / rate,
      ...(n.bend ? { bend: { ...n.bend, at: n.bend.at / rate, ...(n.bend.release !== undefined ? { release: n.bend.release / rate } : {}) } } : {}),
    }));
  const t3 = performance.now();
  return { notes, probs, featureMs: t1 - t0, inferMs: t2 - t1, decodeMs: t3 - t2, windows, tuning, tuningCorrection: fix, shift, lowNotes, band, rate, ...(opts.keepMag ? { mag } : {}) };
}
