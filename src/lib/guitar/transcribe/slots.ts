/**
 * The shipped guitar tab models (public/models/guitar/, listed in manifest.json by
 * scripts/package-guitar-model.mjs), which one each import option uses, and what they cost. Small on
 * purpose: the Import page reads it without loading the guitar code.
 */
import manifest from './manifest.json';

export type GuitarModelSlot = 'normal' | 'high';

export interface GuitarModelFile {
  /** Cache API key of the joined file (not served) */
  file: string;
  bytes: number;
  sha256: string;
  /** consecutive pieces, page-relative */
  parts: string[];
  /** frets the model can output (0..frets-1) */
  frets: number;
  /** classes per string: silent + frets */
  tabClasses: number;
  /** frames per model call */
  window: number;
  /** the model's own note-extraction settings (on top of Guitab's DEFAULT_PARAMS) */
  decoding: Record<string, number | boolean>;
  /** a model with a pitch-axis branch: its pitch-rescue settings (rescue.ts), tuned on check sets */
  rescue?: Record<string, number | string>;
}

export const GUITAR_MODELS: Record<string, GuitarModelFile> = manifest as Record<string, GuitarModelFile>;

/**
 * Which model each import option runs: "Normal" the small model (5.8 MB), "High accuracy" the big one
 * (23 MB). To use other files, package them (scripts/package-guitar-model.mjs) and change this line.
 */
export const GUITAR_MODEL_SLOTS: Record<GuitarModelSlot, string> = { normal: 'guitar-normal', high: 'guitar-high' };

/**
 * For a guitar taken out of a full song some options have a model of their own: it writes fewer notes of the other
 * instruments, but hears a guitar on its own a little less well (public/models/guitar/README.md).
 */
export const GUITAR_SONG_MODELS: Partial<Record<GuitarModelSlot, string>> = { high: 'guitar-song' };

/** The shipped model an import option runs on a recording of only a guitar, or (`song`) on a full song. */
export const guitarModelId = (slot: GuitarModelSlot, song = false): string => (song && GUITAR_SONG_MODELS[slot]) || GUITAR_MODEL_SLOTS[slot];

/**
 * Wall time per minute of audio for the model stage (spectrogram + model, the model already downloaded),
 * measured in headless Chromium on a shared 4-core x86 box with 1 and with 3 WASM threads
 * (tests/e2e/guitar-timing.mjs, 30 s clip, 2026-11-28; docs/TRANSCRIPTION.md): Normal 28-29 s per audio
 * minute with 1 thread, 12-13 s with 3; High accuracy 39-45 s and 16-18 s. Phones: × 1.5 (an estimate).
 */
export const GUITAR_SECONDS_PER_MINUTE: Record<GuitarModelSlot, { one: number; many: number }> = {
  normal: { one: 29, many: 13 },
  high: { one: 42, many: 17 },
};

export function guitarModelEstimate(slot: GuitarModelSlot, threads: number, phone: boolean, song = false): { downloadMB: number; secondsPerMinute: number } {
  const model = GUITAR_MODELS[guitarModelId(slot, song)];
  const t = GUITAR_SECONDS_PER_MINUTE[slot];
  return { downloadMB: Math.max(1, Math.round((model?.bytes ?? 0) / 1e6)), secondsPerMinute: (threads > 1 ? t.many : t.one) * (phone ? 1.5 : 1) };
}
