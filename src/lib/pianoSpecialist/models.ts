/**
 * The three piano solo models. Same input and outputs (10 s of 16 kHz mono -> frame / onset / offset /
 * velocity, 100 frames/s x 88 keys), so the worker, segmenting and post-processing are shared:
 *
 * - 'high': ByteDance's high-resolution piano transcription note model (Kong et al. 2021; checkpoint CC BY 4.0,
 *   public/models/piano-specialist/), 20 M numbers, 41 MB.
 * - 'normal' and 'fast': small students of it (2.5 M and 0.8 M numbers), trained to copy its answers on
 *   MAESTRO (CC BY-NC-SA 4.0, so their weights are too: public/models/piano-student/), with room, phone
 *   and noise changes on what they hear. tests/accuracy/piano_student_export.py.
 *
 * Accuracy on the 5 MAESTRO test pieces (note F1, onset within 50 ms; tests/accuracy, 2026-12-04, Python):
 * high 97.8%, normal 95.8%, fast 93.6% (the previous Basic Pitch "Piano solo" result: 81.3%); through a fixed
 * "phone in a room" change 97.1 / 95.5 / 93.4%. Through the app in the browser (transcribe.mjs + specialist_eval.py):
 * high 97.6%, normal 95.8%, fast 93.6%.
 */
export type PianoModelId = 'fast' | 'normal' | 'high';

/**
 * Every model the piano worker can run: the three piano solo models, the band cover model ('cover': makes the
 * piano cover of a whole band song, used by "Full song") and the older band model ('band': the Normal model
 * trained further on band songs; "Full song" falls back to it when the cover model cannot run). The last two are
 * never offered as piano solo choices.
 */
export type ModelKey = PianoModelId | 'band' | 'cover';

export const PIANO_MODEL_IDS: readonly PianoModelId[] = ['fast', 'normal', 'high'];

export interface PianoModelInfo {
  id: ModelKey;
  /** UI name */
  label: string;
  /** Cache API key (and the file's URL when it is not split) */
  path: string;
  /** consecutive pieces the file is shipped as (Netlify: at most 10 MB per file); absent = one file at `path` */
  parts?: string[];
  sha256: string;
  bytes: number;
  /** Cache API name prefix: each model keeps its own cache, and a new version replaces only its own */
  cachePrefix: string;
  /**
   * Measured wall time per minute of audio by WASM thread count (index = threads; index 0 = 1 thread), headless
   * Chromium on a shared 4-core x86 box, model compiled. Phones use the 1-thread figure.
   */
  secondsPerMinute: readonly number[];
  /** extra tab memory while it runs: base MB + MB per second of audio (protocol.ts specialistMemoryMB for 'high') */
  memBaseMB: number;
  memPerSecondMB: number;
  /** weights license (UI / credits) */
  license: string;
  /**
   * Note post-processing thresholds (postprocess.ts RegressionOptions; absent: the package's defaults 0.3 / 0.3 / 0.1).
   * The small models' were picked on 12 MAESTRO validation pieces (never the test pieces).
   */
  thresholds?: { onsetThreshold?: number; offsetThreshold?: number; frameThreshold?: number };
}

/**
 * The small models' note thresholds, picked on 12 MAESTRO validation pieces (first 2 minutes each, clean and through
 * a fixed "phone in a room" change; never the test pieces), 2026-12-04: the onset threshold stays at the package's
 * 0.3 (0.15-0.45 tried: lower adds wrong notes, higher misses notes), and a lower offset (0.2) with a higher frame
 * threshold (0.3) ends notes closer to where they stop sounding: onset + offset F1 Normal 0.771 -> 0.807, Fast
 * 0.658 -> 0.715 (onset F1 unchanged).
 */
const SMALL_THRESHOLDS = { onsetThreshold: 0.3, offsetThreshold: 0.2, frameThreshold: 0.3 } as const;

const HIGH_PARTS = Array.from({ length: 5 }, (_, i) => `models/piano-specialist/piano-note.fp16.part${i + 1}.bin`);

export const PIANO_MODELS: Record<PianoModelId, PianoModelInfo> = {
  high: {
    id: 'high',
    label: 'High accuracy',
    path: 'models/piano-specialist/piano-note.fp16.onnx',
    parts: HIGH_PARTS,
    sha256: '8fd48c407cd15dd88b98c3803b5f037291a93003767ed590dc647fff21e03c59',
    bytes: 41_044_512,
    cachePrefix: 'piano2vision-piano-specialist-',
    // 2026-11-12, whole app pipeline: 36-41 s/min with 3 threads, 97 with 1 (index.ts history)
    secondsPerMinute: [97, 97, 52, 38, 36],
    memBaseMB: 700,
    memPerSecondMB: 0.25,
    license: 'CC BY 4.0',
  },
  normal: {
    id: 'normal',
    label: 'Normal',
    path: 'models/piano-student/piano-normal.fp16.onnx',
    sha256: 'a6eba1dfe82d102cc5f659b5c38aaa67d9344cb60a1d56e7a9b7ff1610a39e48',
    bytes: 6_083_863,
    cachePrefix: 'piano2vision-piano-normal-',
    // 2026-12-04: model alone 14.2-14.4 s/min with 1 thread, 5.2-5.3 with 3 (pti_export_browser.mjs); whole app pipeline
    // with 3 threads 5.4-6.0 on 6 MAESTRO recordings (transcribe.mjs); 2 and 4 threads interpolated
    secondsPerMinute: [15, 15, 9, 6, 6],
    // browser RSS +170-380 MB while it ran (3:14 and 4:03 pieces); peak tab 0.50-0.54 GB through the app
    memBaseMB: 330,
    memPerSecondMB: 0.25,
    license: 'CC BY-NC-SA 4.0',
    thresholds: SMALL_THRESHOLDS,
  },
  fast: {
    id: 'fast',
    label: 'Fast',
    path: 'models/piano-student/piano-fast.fp16.onnx',
    sha256: '4bc7459dce53ee06b87c32645854f4bf42a583ed542bdd5436722aab21917dd1',
    bytes: 2_583_173,
    cachePrefix: 'piano2vision-piano-fast-',
    // 2026-12-04: model alone 6.4-6.5 s/min with 1 thread, 2.5-2.6 with 3; whole app with 3 threads 2.7-3.0
    secondsPerMinute: [7, 7, 4, 3, 3],
    // browser RSS +160-350 MB while it ran; peak tab 0.49-0.60 GB through the app
    memBaseMB: 300,
    memPerSecondMB: 0.25,
    license: 'CC BY-NC-SA 4.0',
    thresholds: SMALL_THRESHOLDS,
  },
};

/**
 * The band model ("Full song"): the Normal piano model (same network, 2.5 M numbers) trained further on 1,269
 * band songs of Slakh2100 (CC BY 4.0; rendered from MIDI, every instrument's notes known), learning to write every
 * pitched instrument except the drums as piano notes, at the octave it sounds in. 20% of what it heard was still
 * solo piano (MAESTRO), so its weights stay CC BY-NC-SA 4.0. Measured 2026-12-05 on the 19 Slakh songs the site's
 * band tests use (Track00001-00020, never trained on; note F1, onset within 50 ms, Python): 0.654 on the full mix,
 * 0.658 on the separated accompaniment (no singing, no drums), against 0.501 for the Normal piano model and 0.426 /
 * 0.480 for the Basic Pitch Full song result without / with the piano-model blend (through the app). Thresholds:
 * the Normal model's (picked again on 21 Slakh validation songs: 0.3 was best for both).
 */
export const BAND_MODEL: PianoModelInfo = {
  id: 'band',
  label: 'Band model',
  path: 'models/piano-student/piano-band.fp16.onnx',
  sha256: 'edeeedd78ca55e66be8a98e7c89ded452b88104302386059175cca87b2a12624',
  bytes: 6_083_863,
  cachePrefix: 'piano2vision-piano-band-',
  // the same network as Normal: the same speed and memory
  secondsPerMinute: [15, 15, 9, 6, 6],
  memBaseMB: 330,
  memPerSecondMB: 0.25,
  license: 'CC BY-NC-SA 4.0',
  thresholds: SMALL_THRESHOLDS,
};

/**
 * The band model's memory, measured 2026-12-08 through the whole app ("Full song", band model on, no splitter,
 * 3 WASM threads, desktop Chromium, synthetic band mixes): peak tab 558 MB for 4 minutes, 653 MB for 10 and 826
 * MB for 20 (~17 MB more per minute, in line with memPerSecondMB). Phones were not measured. On memory-constrained
 * devices (phones, tablets, <= 4 GB) the checkbox warns about songs longer than this; the model still runs, and if
 * the page dies the band model is turned off (importStore checkCrashedBand). 10 minutes keeps the whole tab near
 * 650 MB, about what the High accuracy piano model needs at its own phone limit (PTI_CONSTRAINED_MAX_SECONDS).
 */
export const BAND_CONSTRAINED_MAX_SECONDS = 10 * 60;

/**
 * The band cover model ("Full song" with the band model): the same network as the band model (2.5 M numbers, the
 * same speed and memory) with two more outputs, `beat` and `downbeat` [1, 1001] (0..1 at 100 frames/s), trained
 * by the owner to write a piano cover you can play: the tune on top in the right hand, the bass and chords in the
 * left (public/models/c1/README.md). Version 1 (2026-12-10) was trained from scratch on Slakh2100-redux (CC BY 4.0)
 * and POP909 (MIT); version 2 (2026-12-12) is version 1 trained further with fuller answer keys (nothing above the
 * tune) and more data: Lakh MIDI (CC BY 4.0) songs and VocalSet (CC BY 4.0) singers; version 3 (2026-12-30) is the
 * weights halfway between version 2 and a further training with 251 LibriSpeech (CC BY 4.0) voices re-pitched to sing
 * the tunes, so it follows a singer better. It hears the whole recording
 * (drums and singer included): its notes are the cover (music/modelCover.ts) and its beat outputs give the beats and
 * bar lines (music/c1Beats.ts). No non-commercial data; the weights are CC BY 4.0, separate from the AGPL code.
 * Thresholds: the band model's (onset 0.3).
 */
export const COVER_MODEL: PianoModelInfo = {
  id: 'cover',
  label: 'Band model',
  path: 'models/c1/band-cover.fp16.onnx',
  sha256: '3d88018e268a087499b482d2e188842f0a4191bedf2d6629f1c105b0f1ccb694',
  bytes: 6_086_775,
  // the cache name ends with the file's hash, so version 1 in a visitor's cache is dropped (worker.ts loadModel)
  cachePrefix: 'piano2vision-band-cover-',
  // 2026-12-10, whole app (production build, 3 threads): 6.5-10.7 s per minute of audio from loading the model to
  // the saved song (median 7.1 on the 20 Slakh clips, 8.2 on the 25 sung mixes), so 8 with 3 threads; the band
  // model's 1- and 2-thread figures scaled the same way
  secondsPerMinute: [18, 18, 11, 8, 8],
  memBaseMB: 330,
  memPerSecondMB: 0.25,
  license: 'CC BY 4.0',
  thresholds: SMALL_THRESHOLDS,
};

/** Every model by key (the piano solo ones, the band model and the band cover model). */
export const MODELS: Record<ModelKey, PianoModelInfo> = { ...PIANO_MODELS, band: BAND_MODEL, cover: COVER_MODEL };

/** Any stored value -> a model id ('normal' unless it is one of the three). */
export function asPianoModelId(v: unknown): PianoModelId {
  return v === 'fast' || v === 'high' || v === 'normal' ? v : 'normal';
}
