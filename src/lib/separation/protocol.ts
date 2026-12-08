/** Messages between src/lib/separation/index.ts and scnet.worker.ts. */

export interface SeparateRequest {
  type: 'separate';
  /** 44.1 kHz stereo (transferred) */
  left: Float32Array;
  right: Float32Array;
  modelUrl: string;
  modelSha256: string;
  /** segment hop as a fraction of the 11 s segment */
  step?: number;
  /** also return the 44.1 kHz mono stems, drums included (tests) */
  keep44?: boolean;
  /**
   * Separate the drums stem too and return its onset envelope (only while the drum-hit filter,
   * music/cleanup.ts DRUM_HIT_RULE, is enabled). Otherwise drumOnsets comes back empty and the
   * stems are overlap-added at 22.05 kHz, which needs far less memory.
   */
  wantDrums?: boolean;
}

export type WorkerRequest = SeparateRequest;

export interface WorkerStats {
  fromCache: boolean;
  loadMs: number;
  createMs: number;
  separateMs: number;
  resampleMs: number;
  /** time spent on the drum onset envelope */
  drumsMs: number;
  threads: number;
  sampleRate: number;
}

export type WorkerResponse =
  | { type: 'progress'; phase: 'download' | 'init' | 'separate'; done: number; total: number }
  | {
      type: 'result';
      /** mono 22.05 kHz */
      vocals: Float32Array;
      /** bass + other */
      accomp: Float32Array;
      /** the bass stem alone (also in accomp) */
      bass: Float32Array;
      mix: Float32Array;
      /** onset strength of the drums stem, 8-bit at DRUM_ENV_FPS (dsp.drumOnsetEnvelope); empty unless wantDrums */
      drumOnsets: Uint8Array;
      vocals44?: Float32Array;
      accomp44?: Float32Array;
      drums44?: Float32Array;
      stats: WorkerStats;
    }
  | { type: 'error'; message: string };

// ---------------------------------------------------------------- the fast split (spleeter.worker.ts)

/** One Spleeter net: the file is fetched as `parts` (each under Netlify's recommended 10 MB) and checked against `sha256`. */
export interface SpleeterNetFile {
  /** cache key (the whole file's URL) */
  url: string;
  parts: string[];
  sha256: string;
  bytes: number;
}

export interface SpleeterRequest {
  type: 'spleeter';
  /** 44.1 kHz stereo (transferred) */
  left: Float32Array;
  right: Float32Array;
  /** the vocals net, then (mask 'ratio') the accompaniment net */
  nets: SpleeterNetFile[];
  mode: 'ratio' | 'vocals-only';
}

export interface SpleeterStats {
  fromCache: boolean;
  loadMs: number;
  createMs: number;
  separateMs: number;
  /** time inside the nets (the rest of separateMs is the STFT / iSTFT) */
  netMs: number;
  threads: number;
}

export type SpleeterResponse =
  | { type: 'progress'; phase: 'download' | 'init' | 'separate'; done: number; total: number }
  | {
      type: 'result';
      /** mono 22.05 kHz */
      vocals: Float32Array;
      /** mix - vocals: everything else (drums included), mono 22.05 kHz */
      accomp: Float32Array;
      mix: Float32Array;
      stats: SpleeterStats;
    }
  | { type: 'error'; message: string };
