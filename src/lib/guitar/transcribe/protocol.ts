/** Messages between src/lib/guitar/transcribe/index.ts and worker.ts. Pure: no DOM, no onnxruntime. */
import type { DecodeParams, RawGuitarNote } from './decode';
import type { RescueSettings } from './rescue';
import type { Sheet } from '../video/join';
import type { TabFit } from '../video/match';

export interface GuitarRunRequest {
  type: 'run';
  jobId: number;
  /** mono 22.05 kHz audio (transferred) */
  audio: Float32Array;
  /** absolute URL used as the Cache API key of the joined model file */
  modelUrl: string;
  /** absolute URLs of the model's consecutive pieces */
  modelParts: string[];
  modelBytes: number;
  modelSha256: string;
  /** short model id (cache naming) */
  modelId: string;
  params: DecodeParams;
  /** the model's pitch-rescue settings (null: none; only a model with pitch outputs uses them) */
  rescue?: RescueSettings | null;
  /** semitones to raise the recording before the model, for another tuning or a capo (retune.ts) */
  shift?: number;
  /** frames per model call and classes per string the manifest says the model has (checked on its output) */
  window: number;
  tabClasses: number;
  /** WASM threads wanted (1 unless the worker is cross-origin isolated) */
  threads: number;
  /** release the onnxruntime session afterwards */
  release?: boolean;
  /** a tab read from the video's picture: lined up with what the model hears (video/match.ts) */
  tab?: Sheet;
  /** its open strings as picked by the user (string 1 first, capo added; default standard) */
  open?: number[];
  /** the user picked them (video/match.ts fitTab) */
  openPicked?: boolean;
}

export type GuitarStage = 'loading-model' | 'features' | 'analyzing' | 'notes';

export interface GuitarProgressMessage {
  type: 'progress';
  jobId: number;
  stage: GuitarStage;
  /** 0..1 within the stage */
  progress: number;
  /** loading-model: bytes so far / expected (0 when served from the cache) */
  loaded?: number;
  total?: number;
  /** analyzing: 5 s windows done / total */
  done?: number;
  windows?: number;
}

export interface GuitarRunStats {
  fromCache: boolean;
  reusedSession: boolean;
  loadMs: number;
  createMs: number;
  featureMs: number;
  inferMs: number;
  decodeMs: number;
  windows: number;
  threads: number;
  /** classes per string the model returned */
  classes: number;
  /** the recording's measured tuning (cents from A = 440; null: not measured) and the correction applied (0: none) */
  tuningCents?: number | null;
  tuningFix?: number;
  /** the recording's notes under the standard low E (share of frames, the most common pitch) */
  lowNotes?: { share: number; midi: number | null };
  /** bass / kick drum energy (dB, pipeline `band`) and whether it sounds like a full band */
  band?: { low: number; likely: boolean };
}

export interface GuitarResultMessage {
  type: 'result';
  jobId: number;
  notes: RawGuitarNote[];
  /** the request's tab: every column's time, and the tuning */
  fit?: TabFit | null;
  frames: number;
  ms: number;
  stats: GuitarRunStats;
}

export interface GuitarErrorMessage {
  type: 'error';
  jobId: number;
  message: string;
}

export type GuitarWorkerResponse = GuitarProgressMessage | GuitarResultMessage | GuitarErrorMessage;

export function guitarDownloadFailed(expectedBytes: number): string {
  const mb = expectedBytes > 0 ? ` (${Math.round(expectedBytes / 1e6)} MB)` : '';
  return `Could not download the guitar model${mb}. Check your internet connection and try again.`;
}
