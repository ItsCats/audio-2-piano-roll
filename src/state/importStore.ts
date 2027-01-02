/**
 * Import jobs (one at a time). Lives outside React components so an import keeps running
 * while the user navigates around the app.
 */
import { create } from 'zustand';
import { transcribeAudio, usesFastSplit, type ProgressEvent, type Splitter, type TranscribeOptions, type TranscriptionEngine } from '../lib/transcription/pipeline';
import type { TranscriptionStage } from '../lib/transcription/workerProtocol';
import { classifyFile, isVideoFile, plainDecodeError } from '../lib/transcription/decode';
import { parseMidi } from '../lib/music/midi';
import { buildSong, demoSong, songFromMidi, songFromReanalysis, songFromScore, songInputFromResult, titleFromFileName } from '../lib/songs';
import {
  commitReanalysis,
  deletePending,
  getAudioRecord,
  getSong,
  newId,
  saveAudio,
  saveGuitarTrack,
  pendingPages,
  savePending,
  savePendingPage,
  savePosteriors,
  saveSong,
  type PendingImport,
  type PendingSheet,
} from '../lib/storage/db';
import { settleStudioSave, useStudio } from './studioStore';
import { appNavigate } from '../lib/appNavigate';
import { countFail, countImport, failReason } from '../lib/countUse';
import { analysisLabel } from '../lib/transcription/analysisSummary';
import { createScreenWakeLock } from '../lib/wakeLock';
import { detectionParams, useSettings } from './settingsStore';
import { useLibrary } from './libraryStore';
import {
  configuredBackendUrl,
  createSeparationJob,
  createYouTubeJob,
  getJobAudio,
  health,
  waitForJob,
  type BackendHealth,
} from '../lib/backend/client';
// namespace import: fetchStems is read at call time, so this module still loads against an older client
import * as backendApi from '../lib/backend/client';
import { separationSupport, spleeterSupport, type SeparationSupport } from '../lib/separation';
import { pianoSpecialistSupport, type PianoModelId } from '../lib/pianoSpecialist';
import { isMemoryConstrained, pageDeviceInfo } from '../lib/transcription/backendChoice';
import { COVER_STYLE_IDS, type CoverStyle, type Song, type SongSource } from '../lib/music/types';
import type { ImportTempo, ParsedScore, ScoreMeta } from '../lib/score';
import type { PdfDocument, Quad } from '../lib/omr';
import type { PageSource, ReadPage, ReadProgress } from '../lib/omr/homr';
import { NO_TEMPO_READ_WARNING, tempoChangesNote } from '../lib/omr/readers';
import { toast } from './toastStore';
import { holdReload } from '../lib/newVersion';
import { useGuitarUi } from './guitarUi';
import { GUITAR_SOUNDS, type GuitarSound } from '../lib/guitar/types';
import { MAX_CAPO, TUNING_PRESETS } from '../lib/guitar/tuning';

export type ImportStage = TranscriptionStage | 'downloading' | 'uploading' | 'done' | 'error';

/** Where vocals/drums separation runs for an import. */
export type SeparationEngine = 'server' | 'browser';

export interface ImportJob {
  id: number;
  title: string;
  kind: SongSource['kind'];
  stage: ImportStage;
  progress: number | null;
  detail?: string;
  error?: string;
  songId?: string;
  warnings: string[];
  startedAt: number;
  finishedAt?: number;
  /** stages seen so far, in order (for the progress timeline) */
  history: ImportStage[];
  /** the stages this import is expected to go through, in order (for the progress timeline) */
  plan: ImportStage[];
  /** separation engine chosen for this import, if any */
  separation?: SeparationEngine;
  /** transcription model of this import (absent: Basic Pitch) */
  transcriber?: TranscriptionEngine;
  /** its piano solo model, when `transcriber` is 'piano-specialist' */
  pianoModel?: PianoModelId;
  /** "Remove singing and drums" (Piano solo with separation): only the piano part is transcribed */
  pianoPart?: boolean;
  /** in-browser separation with the fast split (Spleeter: the singing only), "Full song" with the band model */
  fastSplit?: boolean;
  /** a PDF or photos read by the sheet-music reader */
  sheet?: 'pdf' | 'photo';
  /**
   * Speed measurement for the current phase (same stage and same kind of detail message): where
   * progress was when the phase started, and the time remaining extrapolated from the measured
   * rate at the last update. Only set once there is real progress to extrapolate from.
   */
  rate?: { key: string; t0: number; p0: number; etaSec?: number; at?: number };
  /**
   * "Analyze again" (the Studio): this job analyzes a stored song's recording once more and replaces its
   * notes (the song keeps its id). `failure`: why it failed, when that needs its own words.
   */
  reanalyze?: { songId: string; failure?: ReanalyzeFailure };
  /** a finished "Analyze again": the new notes compared with the old ones */
  reanalyzeResult?: ReanalyzeResult;
  /** a failure with a heading of its own (above `error`) */
  errorTitle?: string;
  /** a guitar import (lib/guitar): the timeline says "Finding the guitar notes" */
  guitar?: { input: GuitarInputChoice; slot: GuitarSlotChoice };
}

/** Guitar import choices: a guitar-only recording or a full song; the normal or high-accuracy model. */
export type GuitarInputChoice = 'guitar' | 'mix';
export type GuitarSlotChoice = 'normal' | 'high';

/**
 * Why an "Analyze again" failed, when that needs its own words: the song was deleted while it ran, the
 * storage was too full to keep the old notes (the card offers saving without them), still too full
 * without them, or the recording is no longer stored.
 */
export type ReanalyzeFailure = 'deleted' | 'quota' | 'quota-again' | 'missing';

export interface ReanalyzeResult {
  /** the new analysis ("Piano solo · high-accuracy piano model") */
  label: string;
  /** Hard's notes now and before */
  notes: number;
  was: number;
  /** a tempo set by hand was kept (its BPM) */
  keptTempo?: number;
  /** the old notes were kept as the song's other version */
  keptOther: boolean;
}

/** What "Analyze again" runs with (built as the Import page builds an import's options). */
export interface ReanalyzeOptions {
  presetId: PresetId;
  separate: boolean;
  transcriber: TranscriptionEngine;
  /** which piano solo model, when `transcriber` is 'piano-specialist' (default: the user's choice) */
  pianoModel?: PianoModelId;
  pianoBlend: boolean;
  /** "Use the band model" as the dialog shows it (the import itself reads the same remembered choice) */
  bandModel?: boolean;
  /** the Splitter on Fast with in-browser separation, as the dialog shows it (the import reads the remembered Splitter) */
  fastSplit?: boolean;
}

/**
 * What the error card offers after a failed import, while the page stays open: the same import
 * again, and the recording itself (microphone / tab captures) so a failure never loses it.
 */
export interface FailedImport {
  jobId: number;
  /** the same import again (a failed high-accuracy piano model run follows the model selected now) */
  retry: () => Promise<string | null>;
  /** a failed high-accuracy piano model run: the same import with the normal model (and that choice selected) */
  retryFast?: () => Promise<string | null>;
  recording?: { blob: Blob; fileName: string };
  /** "Analyze again" with too little storage to keep the old notes: save the new ones without them */
  saveWithoutOld?: () => Promise<string | null>;
}

/** One photo for the sheet-music reader: the file, the size it was decoded at (when it was already) and the page corners. */
export interface SheetPhoto {
  blob: Blob;
  name: string;
  /** the size lib/omr loadPhoto decoded it at (absent: decoded again, e.g. after a crash) */
  size?: { w: number; h: number };
  /** page corners in that size's pixels (null: the whole photo) */
  quad: Quad | null;
}

/** What a sheet-music reader (Accurate or Quick) reads: chosen pages of a PDF, or photos in page order (one page each). */
export type SheetInput =
  | { kind: 'pdf'; file: Blob; fileName: string; pages: number[]; title?: string }
  | { kind: 'photo'; photos: SheetPhoto[]; fileName: string; title?: string };

/** Options shared by the audio imports (a resumed import passes the ones it was started with). */
export interface ImportRunOptions {
  /** detection preset to use (default: the current one) */
  presetId?: PresetId;
  /** reuse this interrupted-import record instead of writing a new one */
  pendingId?: string;
  /** transcription model (default: a piano solo model for "Piano solo", see transcriberChoice) */
  transcriber?: TranscriptionEngine;
  /** which piano solo model (default: the user's choice, see pianoModelChoice) */
  pianoModel?: PianoModelId;
  /** "Full song + piano model" (default: the user's choice, see pianoBlendChoice) */
  pianoBlend?: boolean;
}

/**
 * An interrupted-import record with the transcription model it was started with (absent in older
 * records: Basic Pitch), which piano solo model (absent in older records: the high-accuracy one) and
 * whether the piano-model blend was on (absent: off).
 */
export type PendingWithTranscriber = PendingImport & { transcriber?: TranscriptionEngine; pianoModel?: PianoModelId; pianoBlend?: boolean };

/** Detection preset ids (mirrors settings.detectionPreset). */
export type PresetId = 'piano' | 'mix' | 'sensitive' | 'custom';

export interface ImportPrefs {
  /** the user's last explicit "Separate vocals & drums" choice, per detection preset */
  separate: Partial<Record<PresetId, boolean>>;
  /** where separation would have run when that choice was made (a "yes" for the server is not a "yes" for a phone's browser) */
  engine?: Partial<Record<PresetId, SeparationEngine>>;
  /** the "High accuracy" piano solo model picked (stored as before the small models: true = 'high') */
  pianoModel?: boolean;
  /** the "Fast" piano solo model picked (absent, and pianoModel absent: "Normal"; see pianoModelChoice) */
  pianoFast?: boolean;
  /**
   * "Add the high-accuracy piano model" for the "Full song" preset (the piano-model blend), as the
   * user last set it (absent: PIANO_BLEND_DEFAULT)
   */
  pianoBlend?: boolean;
  /** "Use the band model" for the "Full song" preset, as the user last set it (absent: BAND_MODEL_DEFAULT) */
  bandModel?: boolean;
  /** the "Splitter" for "Full song" with the band model, as the user last set it (absent: splitterDefault) */
  splitter?: Splitter;
  /** the "Splitter" for "Piano solo", apart: Best quality is far better there (absent: splitterDefault) */
  pianoSplitter?: Splitter;
  /** the piano cover's style for songs from the band model (Song.coverStyle; absent: 'auto') */
  coverStyle?: CoverStyle;
  /**
   * The Import page's Guitar choices (absent: piano, the guitar defaults): `on` the page imports audio as
   * guitar, `input` guitar only or full song, `model` normal or high accuracy, `tuning` the guitar's tuning
   * (a TUNING_PRESETS id; absent: standard) and `capo` (absent: none). Older app versions drop it.
   */
  guitar?: { on: boolean; input: GuitarInputChoice; model: GuitarSlotChoice; sound?: GuitarSound; tuning?: string; capo?: number; /** read the tab a video shows (absent: yes) */ readTab?: boolean };
}

export const GUITAR_PREF_DEFAULT: NonNullable<ImportPrefs['guitar']> = { on: false, input: 'guitar', model: 'normal', sound: 'clean' };

interface ImportState {
  job: ImportJob | null;
  controller: AbortController | null;
  prefs: ImportPrefs;
  /** remember the user's separation choice for a detection preset (and where it would have run) */
  setSeparatePref: (preset: PresetId, value: boolean, engine?: SeparationEngine | null) => void;
  /** remember the High accuracy piano model choice (true: High accuracy; false: Normal) */
  setPianoModelPref: (value: boolean) => void;
  /** remember the piano solo model picked */
  setPianoModelChoice: (value: PianoModelId) => void;
  /** remember the "Full song + piano model" choice */
  setPianoBlendPref: (value: boolean) => void;
  /** remember the "Use the band model" choice (Full song) */
  setBandModelPref: (value: boolean) => void;
  /** remember the Splitter picked (Full song with the band model, or Piano solo) */
  setSplitterPref: (value: Splitter, preset?: PresetId) => void;
  /** remember the piano cover style picked (Full song with the band model) */
  setCoverStylePref: (value: CoverStyle) => void;
  /** remember the Guitar choices */
  setGuitarPref: (patch: Partial<NonNullable<ImportPrefs['guitar']>>) => void;
  /** the last failed import's retry and recording (cleared by the next import, Dismiss or Cancel) */
  failed: FailedImport | null;
  /** `separate` defaults to the user's choice for the current detection preset */
  /**
   * `keepVideo`: the file is a video of the user playing; it stays linked to the song (it is the
   * song's original recording, stored once) for hands video exports (lib/handcam).
   */
  importFile: (file: File, opts?: { separate?: boolean; title?: string; keepVideo?: boolean } & ImportRunOptions) => Promise<string | null>;
  /**
   * Sheet music as MusicXML text (the hook for PDF / photo recognition, which produces MusicXML):
   * same as importing a .musicxml file. `source` defaults to a sheet-music file named `fileName`.
   */
  importMusicXml: (xml: string, meta?: ScoreMeta & { title?: string; source?: SongSource & { kind: 'score' } }) => Promise<string | null>;
  /**
   * Read printed music from a PDF or photos (lib/omr/homr) and import it like a sheet-music file.
   */
  /** `tempo`: the starting tempo given on the import screen (typed, or found on the PDF page); the readers read none. */
  importSheet: (input: SheetInput, opts?: { pendingId?: string; lowMemory?: boolean; tempo?: ImportTempo; noTempo?: boolean; done?: ReadonlyMap<number, ReadPage> }) => Promise<string | null>;
  importAudioBlob: (
    blob: Blob,
    meta: { title: string; artist?: string; source: SongSource; separate?: boolean } & ImportRunOptions,
  ) => Promise<string | null>;
  /** run an import that a killed tab left behind (see lib/storage/db.ts PendingImport) again */
  /**
   * Resume an import a killed tab left behind (sheet music: once more in the reader's low-memory mode).
   */
  resumePending: (rec: PendingImport) => Promise<string | null>;
  /**
   * A YouTube link fetched by the processing server. Nothing in the app calls this since the
   * YouTube tab was replaced by "Computer sound" (2026-11), and the server has YouTube off by
   * default (ENABLE_YOUTUBE=0); kept until the server's YouTube job is removed too.
   */
  importYouTubeViaServer: (
    videoUrl: string,
    videoId: string,
    separate: boolean,
    meta?: { title?: string; artist?: string; transcriber?: TranscriptionEngine; pianoModel?: PianoModelId },
  ) => Promise<string | null>;
  importDemo: () => Promise<string>;
  /**
   * A recording imported as guitar (lib/guitar/importGuitar.ts): a full song is separated first (the
   * "other" stem), then our guitar model finds the notes with string and fret. Defaults: the remembered
   * Guitar choices.
   */
  importGuitar: (
    blob: Blob,
    meta: {
      title: string;
      artist?: string;
      source: SongSource;
      fileName?: string;
      input?: GuitarInputChoice;
      slot?: GuitarSlotChoice;
      sound?: GuitarSound;
      /** a TUNING_PRESETS id (absent: the prefs') and the capo */
      tuning?: string;
      capo?: number;
      pendingId?: string;
    },
  ) => Promise<string | null>;
  /**
   * "Analyze again": the stored song's recording analyzed once more with these options, its notes
   * replaced (every level rebuilt) and the old notes kept as its other version. Nothing is written
   * before the new notes exist, so a cancel, a failure or a killed tab leaves the song as it was.
   * Returns the song id once saved (null: refused because another import runs, cancelled or failed).
   */
  reanalyze: (songId: string, opts: ReanalyzeOptions) => Promise<string | null>;
  cancel: () => void;
  clear: () => void;
}

// ---------------------------------------------------------------- preferences (own key; the settings key is untouched)

const PREFS_KEY = 'piano2vision-import-prefs';

function loadPrefs(): ImportPrefs {
  try {
    return parsePrefs(localStorage.getItem(PREFS_KEY));
  } catch {
    return { separate: {} };
  }
}

/** A known tuning preset id (the guitar import's tuning). */
export const guitarTuningId = (x: unknown): x is string => typeof x === 'string' && TUNING_PRESETS.some((p) => p.id === x);
/** A capo the import offers (1..MAX_CAPO; 0 / absent: none). */
export const guitarCapo = (x: unknown): x is number => typeof x === 'number' && Number.isInteger(x) && x >= 1 && x <= MAX_CAPO;

/** The stored prefs (older records lack `engine`, `pianoModel`, `pianoBlend` and `guitar`; anything unexpected is dropped). */
export function parsePrefs(raw: string | null): ImportPrefs {
  try {
    if (!raw) return { separate: {} };
    const p = JSON.parse(raw) as Partial<ImportPrefs>;
    const sep: ImportPrefs['separate'] = {};
    const engine: NonNullable<ImportPrefs['engine']> = {};
    for (const k of ['piano', 'mix', 'sensitive', 'custom'] as PresetId[]) {
      if (typeof p.separate?.[k] === 'boolean') sep[k] = p.separate[k];
      const e = p.engine?.[k];
      if (e === 'server' || e === 'browser') engine[k] = e;
    }
    return {
      separate: sep,
      engine,
      ...(p.pianoModel === true ? { pianoModel: true } : p.pianoFast === true ? { pianoFast: true } : {}),
      ...(typeof p.pianoBlend === 'boolean' ? { pianoBlend: p.pianoBlend } : {}),
      ...(typeof p.bandModel === 'boolean' ? { bandModel: p.bandModel } : {}),
      ...(p.splitter === 'fast' || p.splitter === 'best' ? { splitter: p.splitter } : {}),
      ...(p.pianoSplitter === 'fast' || p.pianoSplitter === 'best' ? { pianoSplitter: p.pianoSplitter } : {}),
      ...(p.coverStyle && p.coverStyle !== 'auto' && COVER_STYLE_IDS.includes(p.coverStyle) ? { coverStyle: p.coverStyle } : {}),
      ...(p.guitar && typeof p.guitar === 'object'
        ? {
            guitar: {
              on: p.guitar.on === true,
              input: p.guitar.input === 'mix' ? ('mix' as const) : ('guitar' as const),
              model: p.guitar.model === 'high' ? ('high' as const) : ('normal' as const),
              ...(GUITAR_SOUNDS.includes(p.guitar.sound as GuitarSound) ? { sound: p.guitar.sound } : {}),
              ...(guitarTuningId(p.guitar.tuning) ? { tuning: p.guitar.tuning } : {}),
              ...(guitarCapo(p.guitar.capo) ? { capo: p.guitar.capo } : {}),
              ...(p.guitar.readTab === false ? { readTab: false } : {}),
            },
          }
        : {}),
    };
  } catch {
    return { separate: {} };
  }
}

function savePrefs(p: ImportPrefs) {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(p));
  } catch {
    /* private mode / storage full: the choice just isn't remembered */
  }
}

// ---------------------------------------------------------------- processing-server capabilities

/**
 * Whether a processing server can return separated stems (SCNet: vocals + drum-less accompaniment).
 * Old servers (Demucs) only return a single "piano part" file, which is not usable as stems.
 */
export function serverHasStems(h: BackendHealth | null | undefined): boolean {
  if (!h?.features.separation) return false;
  const f = h.features as BackendHealth['features'] & { stems?: boolean };
  return f.stems === true;
}

const healthCache = new Map<string, { at: number; value: Promise<BackendHealth | null> }>();

/**
 * Health of the processing server (null when unreachable). A reachable server is cached for a
 * minute; an unreachable one is not cached at all, so a server that just came up is used at once.
 */
export function serverHealth(url: string): Promise<BackendHealth | null> {
  const hit = healthCache.get(url);
  if (hit && Date.now() - hit.at < 60_000) return hit.value;
  const value = health(url).catch(() => {
    if (healthCache.get(url)?.value === value) healthCache.delete(url);
    return null;
  });
  healthCache.set(url, { at: Date.now(), value });
  return value;
}

/** Record a health check made elsewhere (Settings, the YouTube tab), so the import uses the same answer. */
export function rememberServerHealth(url: string, h: BackendHealth | null): void {
  if (h) healthCache.set(url, { at: Date.now(), value: Promise.resolve(h) });
  else healthCache.delete(url);
}

export interface SeparationAvailability {
  /** the checkbox can be ticked */
  available: boolean;
  /** where it would run */
  engine: SeparationEngine | null;
  /** default for the "Full song" preset: on unless this device is not recommended and there is no server */
  recommended: boolean;
  /** why it is disabled or not recommended (human readable) */
  reason?: string;
  browser: SeparationSupport;
}

export function separationAvailability(serverStems: boolean, browser: SeparationSupport = separationSupport()): SeparationAvailability {
  if (serverStems) return { available: true, engine: 'server', recommended: true, browser };
  if (!browser.ok) return { available: false, engine: null, recommended: false, reason: browser.reason, browser };
  return { available: true, engine: 'browser', recommended: browser.recommended, reason: browser.recommended ? undefined : browser.reason, browser };
}

/**
 * The separation default for a preset: the user's last choice, else on for "Full song" (when
 * recommended). A "yes" given while the server would have separated does not carry over to this
 * browser when separating here is not recommended (phones, low memory).
 */
export function separationChoice(prefs: ImportPrefs, preset: PresetId, avail: SeparationAvailability): boolean {
  if (!avail.available) return false;
  const remembered = prefs.separate[preset];
  if (remembered === true && avail.engine === 'browser' && !avail.recommended && prefs.engine?.[preset] === 'server') return false;
  if (remembered !== undefined) return remembered;
  return preset === 'mix' && avail.recommended;
}

/** Whether a failed server separation may fall back to separating in this browser: only where that is recommended. */
export function browserFallback(browser: SeparationSupport = separationSupport()): { ok: boolean; why?: string } {
  if (browser.ok && browser.recommended) return { ok: true };
  return { ok: false, why: browser.ok ? `separating in this browser is not recommended on this device: ${browser.reason ?? 'not enough memory'}` : browser.reason };
}

// ---------------------------------------------------------------- transcription model

/**
 * The transcription model for an import: a piano solo model (lib/pianoSpecialist; which one:
 * pianoModelChoice) for the "Piano solo" preset when this browser can run it; Basic Pitch otherwise
 * (the other presets, and browsers without Web Workers or WebAssembly SIMD).
 */
export function transcriberChoice(_prefs: ImportPrefs, preset: PresetId, available: boolean = pianoSpecialistSupport().available): TranscriptionEngine {
  return preset === 'piano' && available ? 'piano-specialist' : 'basic-pitch';
}

/** The piano solo model the user picked: "High accuracy", "Fast", or "Normal" (the default). */
export function pianoModelChoice(prefs: ImportPrefs): PianoModelId {
  return prefs.pianoModel === true ? 'high' : prefs.pianoFast === true ? 'fast' : 'normal';
}

/**
 * The model "Try again" uses for an interrupted-import record: the one it was started with (older
 * records: Basic Pitch; their piano solo model: the high-accuracy one), except that a High accuracy run
 * falls back to the Normal piano model when its tab was seen dying of it (the crash marker) and on
 * memory-constrained devices (phones, ≤ 4 GB), where a killed tab almost always means the model ran out
 * of memory and running it again would crash the same way. A small piano model that took the tab down,
 * or a browser that can no longer run them, falls back to Basic Pitch.
 */
export function resumeTranscriber(
  rec: Pick<PendingWithTranscriber, 'id' | 'transcriber' | 'pianoModel'>,
  env: { available?: boolean; constrained?: boolean; crashed?: boolean } = {},
): TranscriptionEngine {
  if (rec.transcriber !== 'piano-specialist') return 'basic-pitch';
  const available = env.available ?? pianoSpecialistSupport().available;
  const crashed = env.crashed ?? crashedSpecialistRecords.has(rec.id);
  const small = rec.pianoModel === 'fast' || rec.pianoModel === 'normal';
  return available && !(crashed && small) ? 'piano-specialist' : 'basic-pitch';
}

/** The piano solo model "Try again" uses for an interrupted-import record (see resumeTranscriber). */
export function resumePianoModel(
  rec: Pick<PendingWithTranscriber, 'id' | 'pianoModel'>,
  env: { constrained?: boolean; crashed?: boolean } = {},
): PianoModelId {
  const model = rec.pianoModel === 'fast' || rec.pianoModel === 'normal' ? rec.pianoModel : 'high';
  if (model !== 'high') return model;
  const device = env.constrained === undefined ? pageDeviceInfo() : undefined;
  const constrained = env.constrained ?? (!!device && isMemoryConstrained(device));
  const crashed = env.crashed ?? crashedSpecialistRecords.has(rec.id);
  return constrained || crashed ? 'normal' : 'high';
}

// ---------------------------------------------------------------- "Full song + piano model"

/**
 * Whether "Add the high-accuracy piano model" starts ticked for the "Full song" preset on a device
 * that can run it. Off: the tuned blend is better on every reference measured, but it misses some
 * of its own bars (the band song's bridge, the share of added notes another transcriber confirms;
 * docs/TRANSCRIPTION.md §3c), and it adds about 40 s per minute of audio, so it ships opt-in.
 */
export const PIANO_BLEND_DEFAULT = false;

export interface PianoBlendAvailability {
  /** the checkbox can be ticked */
  available: boolean;
  /** why not (UI text) */
  reason?: string;
}

/**
 * Where the piano-model blend can run: the piano model runs in this browser, the device is not
 * memory-constrained (separation already takes ~2 GB; the piano model adds ~0.8 GB) and separation
 * runs in this browser (server stems have no bass stem, and none means no other stem).
 */
export function pianoBlendAvailability(env: { specialist: boolean; constrained: boolean; browserSeparation: boolean }): PianoBlendAvailability {
  if (!env.specialist) return { available: false, reason: 'Not available in this browser.' };
  if (env.constrained) return { available: false, reason: 'Not recommended on this device: it needs about 0.8 GB more memory and may close the tab.' };
  if (!env.browserSeparation) return { available: false, reason: 'Needs in-browser instrument separation.' };
  return { available: true };
}

/** The blend's checkbox for `preset`: only "Full song"; the user's last choice, else PIANO_BLEND_DEFAULT; never where it cannot run. */
export function pianoBlendChoice(prefs: ImportPrefs, preset: PresetId, avail: PianoBlendAvailability): boolean {
  if (preset !== 'mix' || !avail.available) return false;
  return prefs.pianoBlend ?? PIANO_BLEND_DEFAULT;
}

/**
 * "Full song" uses the band model unless turned off: on the site's 19 band test songs it scored 0.654-0.658
 * against 0.426 (0.480 with the piano-model blend) for the older Basic Pitch Full song result
 * (pianoSpecialist/models.ts BAND_MODEL).
 */
export const BAND_MODEL_DEFAULT = true;

/**
 * The band model's checkbox for `preset`: only "Full song", only where the piano worker runs (Web Workers and
 * WebAssembly SIMD: pianoSpecialistSupport); the user's last choice, else BAND_MODEL_DEFAULT. It is the Normal
 * piano model's size, so it also runs on phones (with a length warning there: BAND_CONSTRAINED_MAX_SECONDS).
 */
export function bandModelChoice(prefs: ImportPrefs, preset: PresetId, available: boolean): boolean {
  if (preset !== 'mix' || !available) return false;
  return prefs.bandModel ?? BAND_MODEL_DEFAULT;
}

/** Whether the band model can run in this browser. */
export function bandModelAvailable(): boolean {
  return pianoSpecialistSupport(undefined, undefined, undefined, 'band').available;
}

// ---------------------------------------------------------------- the Splitter (Full song with the band model)

/**
 * The Splitter's default on computers (docs/TRANSCRIPTION.md, "Fast split"): Best quality. Measured 2026-12-08 the
 * fast split kept the band test within 0.01 F1 of SCNet (0.649 vs 0.657) but the 5 sung songs fell short of the
 * 45 % bar (Easy right hand on the singer's note 42.5 % vs SCNet's 49.1 %), so on computers it stays opt-in.
 * Phones and other memory-constrained devices default to 'fast' (splitterDefault): SCNet needs ~2 GB and minutes
 * per song there, so without it they would not separate at all.
 */
export const SPLITTER_DEFAULT_COMPUTER: Splitter = 'best';

/** The Splitter's default: 'fast' on memory-constrained devices (phones, <= 4 GB), SPLITTER_DEFAULT_COMPUTER elsewhere. */
export function splitterDefault(constrained: boolean): Splitter {
  return constrained ? 'fast' : SPLITTER_DEFAULT_COMPUTER;
}

/** memory-constrained device (phones, <= 4 GB: backendChoice.ts isMemoryConstrained), for this page */
export function pageConstrained(): boolean {
  const device = pageDeviceInfo();
  return !!device && isMemoryConstrained(device);
}

/**
 * The Splitter for "Full song" with the band model, or for "Piano solo": the user's last choice, else splitterDefault.
 * For piano the fast split is much weaker (measured 2026-12-29, piano + singing: note F1 0.78, SCNet 0.88, nothing
 * removed 0.69), so the two choices are remembered apart.
 */
export function splitterChoice(prefs: ImportPrefs, constrained: boolean = pageConstrained(), preset: PresetId = 'mix'): Splitter {
  return (preset === 'piano' ? prefs.pianoSplitter : prefs.splitter) ?? splitterDefault(constrained);
}

/**
 * Whether in-browser separation for `preset` is the fast split: "Full song" with the band model (where it can
 * run) or "Piano solo", and its Splitter on 'fast'. Everything else separates with SCNet.
 */
export function fastSplitFor(prefs: ImportPrefs, preset: PresetId, env: { constrained?: boolean; bandAvailable?: boolean } = {}): boolean {
  const constrained = env.constrained ?? pageConstrained();
  if (preset === 'piano') return splitterChoice(prefs, constrained, 'piano') === 'fast';
  const band = bandModelChoice(prefs, preset, env.bandAvailable ?? bandModelAvailable());
  return band && splitterChoice(prefs, constrained) === 'fast';
}

/** What separating `preset` in this browser takes and whether it is recommended here (SCNet or the fast split). */
export function browserSeparationSupport(prefs: ImportPrefs, preset: PresetId, seconds?: number): SeparationSupport {
  return fastSplitFor(prefs, preset) ? spleeterSupport(seconds) : separationSupport(seconds);
}

/** The device facts pianoBlendAvailability needs, for the page this runs in. */
export function pageBlendEnv(browserSeparation: boolean): { specialist: boolean; constrained: boolean; browserSeparation: boolean } {
  const device = pageDeviceInfo();
  return { specialist: pianoSpecialistSupport().available, constrained: !!device && isMemoryConstrained(device), browserSeparation };
}

// ---------------------------------------------------------------- crash markers (in-browser separation, piano specialist)

/**
 * Set while this browser runs one of the memory-hungry models (own keys; the settings and prefs keys
 * are untouched), together with a Web Lock held for as long as that tab lives. A marker left behind
 * without its lock means that tab died mid-run (almost always out of memory): the next load says so
 * and turns the option off. A normal unload (reload, close, navigation) removes it.
 */
const SEPARATING_KEY = 'piano2vision-separating';
const SEPARATING_LOCK = 'piano2vision-separating';
/** the piano specialist's marker: { pendingId?, at } */
export const SPECIALIST_RUNNING_KEY = 'piano2vision-piano-specialist-running';
const SPECIALIST_RUNNING_LOCK = 'piano2vision-piano-specialist-running';
/** markers this tab set and has not removed yet (the pagehide handler removes them) */
const ownedMarkers = new Set<string>();

/**
 * `keepOnUnload`: the marker stays through a normal unload too (a reload, closing the tab, a phone
 * evicting it), so the next load can say the run stopped (REANALYZE_RUNNING_KEY).
 */
function setCrashMarker(key: string, lock: string, payload: Record<string, unknown>, opts: { keepOnUnload?: boolean } = {}): () => void {
  const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
  if (!locks) return () => {};
  let release: () => void = () => {};
  const held = new Promise<void>((r) => (release = r));
  void locks.request(lock, () => held).catch(() => undefined);
  let set = false;
  try {
    localStorage.setItem(key, JSON.stringify({ ...payload, at: Date.now() }));
    if (opts.keepOnUnload) set = true;
    else ownedMarkers.add(key);
  } catch {
    /* storage blocked: no crash detection */
  }
  return () => {
    const mine = opts.keepOnUnload ? set : ownedMarkers.delete(key);
    set = false;
    if (mine) {
      try {
        localStorage.removeItem(key);
      } catch {
        /* ignore */
      }
    }
    release();
  };
}

/** The payload of a marker a dead tab left behind (removed here), or null. Markers older than 6 h are dropped silently. */
async function takeCrashMarker(key: string, lock: string): Promise<Record<string, unknown> | null> {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(key);
  } catch {
    return null;
  }
  if (!raw || typeof navigator === 'undefined' || !navigator.locks) return null;
  const state = await navigator.locks.query().catch(() => null);
  // another tab is running it right now
  if (!state || state.held?.some((l) => l.name === lock)) return null;
  try {
    localStorage.removeItem(key);
  } catch {
    /* ignore */
  }
  let m: Record<string, unknown>;
  try {
    m = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return null;
  }
  if (typeof m?.at !== 'number' || Date.now() - m.at > 6 * 3600_000) return null;
  return m;
}

/** The song an "Analyze again" run is for, in its crash markers (the toast after a crash says so and opens it). */
export interface ReanalyzeMark {
  reanalyze: string;
  title: string;
}

const reMark = (re?: { songId: string; title: string }): ReanalyzeMark | Record<string, never> => (re ? { reanalyze: re.songId, title: re.title } : {});

/** The "Analyze again" a marker was left by (absent: an import, or a marker of an older version). */
function reanalyzeOf(m: Record<string, unknown>): ReanalyzeMark | null {
  return typeof m.reanalyze === 'string' ? { reanalyze: m.reanalyze, title: typeof m.title === 'string' ? m.title : 'your song' } : null;
}

/**
 * Set while an "Analyze again" runs (with its tab's lock). Unlike the crash markers it is not removed
 * by a normal unload: a reload, closing the tab or a phone evicting it mid-run leaves it, and the next
 * load says that the run stopped and the song wasn't changed (checkInterruptedReanalysis).
 */
export const REANALYZE_RUNNING_KEY = 'piano2vision-reanalyze-running';
const REANALYZE_RUNNING_LOCK = 'piano2vision-reanalyze-running';
/** a crash toast for an "Analyze again" was shown on this load (the interrupted one is then not shown as well) */
let reanalyzeCrashShown = false;

function markReanalyzing(re: { songId: string; title: string }): () => void {
  return setCrashMarker(REANALYZE_RUNNING_KEY, REANALYZE_RUNNING_LOCK, { ...reMark(re) }, { keepOnUnload: true });
}

/** The toast after a page load ended an "Analyze again" of `title`. */
export function reanalyzeInterruptedNotice(title: string): [title: string, body: string] {
  return ['Analyze again stopped', `The page was closed or reloaded while “${title}” was being analyzed again, so it stopped. Your song wasn’t changed.`];
}

/**
 * An "Analyze again" that a page load ended: a toast says so, unless a crash toast already did
 * (`crashShown`: by default, whether one was shown on this load).
 */
export async function checkInterruptedReanalysis(crashShown = reanalyzeCrashShown): Promise<boolean> {
  const m = await takeCrashMarker(REANALYZE_RUNNING_KEY, REANALYZE_RUNNING_LOCK);
  const re = m && reanalyzeOf(m);
  if (!re || crashShown) return false;
  toast.info(...reanalyzeInterruptedNotice(re.title), openSongAction(re));
  return true;
}

/** The crash toast's button for an "Analyze again": the song, with the dialog open (the option is unticked by now). */
function openSongAction(re: ReanalyzeMark) {
  reanalyzeCrashShown = true;
  return { actions: [{ label: 'Open the song', variant: 'primary' as const, onClick: () => appNavigate(`/studio/${encodeURIComponent(re.reanalyze)}?analyze=1`) }], ttl: 0 };
}

function markSeparating(preset: PresetId, re?: { songId: string; title: string }): () => void {
  return setCrashMarker(SEPARATING_KEY, SEPARATING_LOCK, { preset, ...reMark(re) });
}

/**
 * The toast after a tab died while separating (the option is now off for that preset). `reanalyze`:
 * it was an "Analyze again" of a song (which was not changed).
 */
export function separationCrashNotice(preset: PresetId, reanalyze = false): [title: string, body: string] {
  if (reanalyze) {
    return preset === 'piano'
      ? [
          'Analyze again stopped while removing the singing and drums',
          'The page most likely ran out of memory. Your song wasn’t changed. “Remove singing and drums” is now off for Piano solo. Close other tabs and tick it again in Analyze again to retry.',
        ]
      : [
          'Analyze again stopped while separating vocals & drums',
          'The page most likely ran out of memory. Your song wasn’t changed. "Separate vocals & drums" is now off for this detection preset. Close other tabs and tick it again in Analyze again to retry.',
        ];
  }
  if (preset === 'piano') {
    return [
      'The last import stopped while removing the singing and drums',
      'The page most likely ran out of memory. “Remove singing and drums” is now off for Piano solo. Close other tabs and tick it again to retry, or use a processing server with separation.',
    ];
  }
  return [
    'The last import stopped while separating vocals & drums',
    'The page most likely ran out of memory. "Separate vocals & drums" is now off for this detection preset. Close other tabs and tick it again to retry, or use a processing server with separation.',
  ];
}

async function checkCrashedSeparation(turnOff: (preset: PresetId) => void): Promise<void> {
  const m = await takeCrashMarker(SEPARATING_KEY, SEPARATING_LOCK);
  const preset = m?.preset as PresetId | undefined;
  if (!preset || !['piano', 'mix', 'sensitive', 'custom'].includes(preset)) return;
  turnOff(preset);
  const re = reanalyzeOf(m!);
  if (re) toast.warn(...separationCrashNotice(preset, true), openSongAction(re));
  else toast.warn(...separationCrashNotice(preset));
}

/** the piano solo model's marker: { pendingId?, model?, at } (model absent in older markers: 'high') */
function markSpecialist(pendingId: string | undefined, re: { songId: string; title: string } | undefined, model: PianoModelId): () => void {
  return setCrashMarker(SPECIALIST_RUNNING_KEY, SPECIALIST_RUNNING_LOCK, { ...(pendingId ? { pendingId } : {}), model, ...reMark(re) });
}

/** the piano-model blend's marker: { pendingId?, at } (set when the import moves from separation to the blend) */
export const BLEND_RUNNING_KEY = 'piano2vision-piano-blend-running';
const BLEND_RUNNING_LOCK = 'piano2vision-piano-blend-running';

function markBlend(pendingId: string | undefined, re?: { songId: string; title: string }): () => void {
  return setCrashMarker(BLEND_RUNNING_KEY, BLEND_RUNNING_LOCK, { ...(pendingId ? { pendingId } : {}), ...reMark(re) });
}

/** the band model's marker: { pendingId?, at } (set when the import moves from separation to the band model) */
export const BAND_RUNNING_KEY = 'piano2vision-band-model-running';
const BAND_RUNNING_LOCK = 'piano2vision-band-model-running';

function markBand(pendingId: string | undefined, re?: { songId: string; title: string }): () => void {
  return setCrashMarker(BAND_RUNNING_KEY, BAND_RUNNING_LOCK, { ...(pendingId ? { pendingId } : {}), ...reMark(re) });
}

/** The notice after a tab died while the band model ran. */
export const BAND_CRASH_NOTICE =
  'The band model was turned off after the last import closed unexpectedly, so Full song uses the older method. You can turn it back on with “Use the band model” under Full song on the Import page.';

/** The same notice after the band model took down an "Analyze again" of `title`. */
export function bandReanalyzeCrashNotice(title: string): string {
  return `The page most likely ran out of memory while analyzing “${title}” again. Your song wasn’t changed. “Use the band model” is now off; you can tick it again under Full song in Analyze again.`;
}

/**
 * A tab that died while the band model ran: the band model is turned off (the pref; interrupted imports
 * resumed after this use the older Full song method) and a toast says why.
 */
export async function checkCrashedBand(turnOff: () => void): Promise<boolean> {
  const m = await takeCrashMarker(BAND_RUNNING_KEY, BAND_RUNNING_LOCK);
  if (!m) return false;
  turnOff();
  const re = reanalyzeOf(m);
  if (re) toast.warn('The band model stopped the page', bandReanalyzeCrashNotice(re.title), openSongAction(re));
  else toast.warn('The band model stopped the page', BAND_CRASH_NOTICE);
  return true;
}

/** interrupted-import records whose piano-model blend took the tab down (resumed without it) */
const crashedBlendRecords = new Set<string>();

/** The notice after a tab died during the blend's piano model. */
export const BLEND_CRASH_NOTICE = 'The piano model was turned off after the last import closed unexpectedly. You can turn it back on with “Add the high-accuracy piano model” under Full song on the Import page.';

/** The same notice after the blend took down an "Analyze again" of `title`. */
export function blendReanalyzeCrashNotice(title: string): string {
  return `The page most likely ran out of memory while analyzing “${title}” again. Your song wasn’t changed. “Add the high-accuracy piano model” is now off; you can tick it again under Full song in Analyze again.`;
}

/** The notice after the High accuracy piano model took down an "Analyze again" of `title`. */
export function specialistReanalyzeCrashNotice(title: string): string {
  return `The page most likely ran out of memory while analyzing “${title}” again. Your song wasn’t changed, and the Normal piano model is selected again. Close other tabs and pick “High accuracy” again to retry it.`;
}

/**
 * A tab that died while the blend's piano model ran: the blend is turned off (the pref), the record it
 * left is resumed with separation on and the blend off (resumeBlend), and a toast says why.
 */
export async function checkCrashedBlend(turnOff: () => void): Promise<boolean> {
  const m = await takeCrashMarker(BLEND_RUNNING_KEY, BLEND_RUNNING_LOCK);
  if (!m) return false;
  if (typeof m.pendingId === 'string') crashedBlendRecords.add(m.pendingId);
  turnOff();
  const re = reanalyzeOf(m);
  if (re) toast.warn('The piano model stopped the page', blendReanalyzeCrashNotice(re.title), openSongAction(re));
  else toast.warn('The piano model stopped the page', BLEND_CRASH_NOTICE);
  return true;
}

/** Whether "Try again" for an interrupted-import record runs the blend: as it was started, unless the blend took that tab down. */
export function resumeBlend(rec: Pick<PendingWithTranscriber, 'id' | 'pianoBlend'>, crashed: boolean = crashedBlendRecords.has(rec.id)): boolean {
  return rec.pianoBlend === true && !crashed;
}

/**
 * interrupted-import records whose piano solo model run took the tab down (High accuracy: resumed with the
 * Normal model; Normal or Fast: with Basic Pitch; resumeTranscriber, resumePianoModel)
 */
const crashedSpecialistRecords = new Set<string>();

/**
 * A tab that died while a piano solo model ran: after the High accuracy model the Normal one is selected
 * again (`turnOff`); the record it left is resumed more lightly (resumeTranscriber, resumePianoModel), and
 * a toast says why.
 */
export async function checkCrashedSpecialist(turnOff: () => void): Promise<boolean> {
  const m = await takeCrashMarker(SPECIALIST_RUNNING_KEY, SPECIALIST_RUNNING_LOCK);
  if (!m) return false;
  if (typeof m.pendingId === 'string') crashedSpecialistRecords.add(m.pendingId);
  const re = reanalyzeOf(m);
  const small = m.model === 'fast' || m.model === 'normal';
  if (small) {
    const where = re ? `while analyzing “${re.title}” again. Your song wasn’t changed.` : 'during the last import.';
    toast.warn('The piano model stopped the page', `The page most likely ran out of memory ${where} Close other tabs and try again.`, re ? openSongAction(re) : undefined);
    return true;
  }
  turnOff();
  if (re) toast.warn('The High accuracy piano model stopped the page', specialistReanalyzeCrashNotice(re.title), openSongAction(re));
  else
    toast.warn(
      'The High accuracy piano model stopped the page',
      'The page most likely ran out of memory while the High accuracy piano model was running, so the Normal piano model is selected again. Close other tabs and pick “High accuracy” again to retry it.',
    );
  return true;
}

/** the guitar import's marker: { pendingId?, phase: 'separating' | 'model', slot } */
export const GUITAR_RUNNING_KEY = 'piano2vision-guitar-running';
const GUITAR_RUNNING_LOCK = 'piano2vision-guitar-running';
/** interrupted guitar-import records whose run took the tab down, and where */
const crashedGuitarRecords = new Map<string, { phase: string; slot: string }>();

/**
 * A tab that died during a guitar import: the record it left is resumed more lightly (guitarResume) and a
 * toast says why. After a crash in separation the song is used as it is; after a crash in the
 * high-accuracy model the normal one is used.
 */
export async function checkCrashedGuitar(turnOffHigh: () => void): Promise<boolean> {
  const m = await takeCrashMarker(GUITAR_RUNNING_KEY, GUITAR_RUNNING_LOCK);
  if (!m) return false;
  const phase = m.phase === 'separating' ? 'separating' : 'model';
  const slot = m.slot === 'high' ? 'high' : 'normal';
  if (typeof m.pendingId === 'string') crashedGuitarRecords.set(m.pendingId, { phase, slot });
  if (phase === 'model' && slot === 'high') turnOffHigh();
  toast.warn(
    'The guitar import stopped the page',
    phase === 'separating'
      ? 'The page most likely ran out of memory while removing the singing, drums and bass. Close other tabs and try again, or use “Guitar only”.'
      : slot === 'high'
        ? 'The page most likely ran out of memory while the high-accuracy guitar model ran, so “Normal” is picked again.'
        : 'The page most likely ran out of memory while the guitar model ran. Close other tabs and try again.',
  );
  return true;
}

/** How an interrupted guitar import runs again: as started, unless that took the tab down. */
export function guitarResume(rec: { id: string; guitar?: { input?: unknown; slot?: unknown } }, crashed = crashedGuitarRecords.get(rec.id)): { input: GuitarInputChoice; slot: GuitarSlotChoice } {
  let input: GuitarInputChoice = rec.guitar?.input === 'mix' ? 'mix' : 'guitar';
  let slot: GuitarSlotChoice = rec.guitar?.slot === 'high' ? 'high' : 'normal';
  if (crashed?.phase === 'separating') input = 'guitar';
  if (crashed?.phase === 'model') slot = 'normal';
  return { input, slot };
}

let crashChecks: Promise<void> = Promise.resolve();
/** Resolves once this page load has looked for crash markers (the interrupted-import notice waits for it). */
export function crashChecksDone(): Promise<void> {
  return crashChecks;
}

if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', () => {
    for (const key of ownedMarkers) {
      try {
        localStorage.removeItem(key);
      } catch {
        /* ignore */
      }
    }
    ownedMarkers.clear();
  });
}

// ---------------------------------------------------------------- interrupted-import records

/**
 * Files above this size are not copied into the interrupted-import record (writing a 300 MB video
 * to IndexedDB first would slow every import down); the notice then asks to choose the file again.
 */
export const PENDING_COPY_MAX_BYTES = 200 * 1024 * 1024;
/** Web Lock held by the tab running an import: a record whose lock is held is not interrupted. */
export const PENDING_LOCK_PREFIX = 'piano2vision-import:';

/**
 * Write the record before any decoding and hold its lock for as long as this import runs. Never
 * throws and never holds the import up for long (a stuck IndexedDB must not block the import).
 * Returns the cleanup that deletes the record (after the write settled) and releases the lock.
 */
function persistPending(rec: PendingImport): () => Promise<void> {
  let release: () => void = () => {};
  try {
    const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
    if (locks) {
      const held = new Promise<void>((r) => (release = r));
      void locks.request(PENDING_LOCK_PREFIX + rec.id, () => held).catch(() => undefined);
    }
  } catch {
    /* no Web Locks: the record is still written */
  }
  const written = savePending(rec).catch((err: unknown) => console.warn('[import] could not keep a copy for crash recovery', err));
  let cleaned: Promise<void> | null = null;
  const cleanup = () =>
    (cleaned ??= written
      // only this run's record: an import resumed under the same id may have rewritten it since
      .then(() => deletePending(rec.id, rec.startedAt))
      .catch((err: unknown) => console.warn('[import] could not delete the crash-recovery copy', err))
      .finally(() => release()));
  // the caller waits for the write, but at most a few seconds
  (cleanup as unknown as { written: Promise<void> }).written = Promise.race([written, new Promise<void>((r) => setTimeout(r, 3000))]);
  return cleanup;
}

// ---------------------------------------------------------------- timeline plans

const TRANSCRIBE: ImportStage[] = ['decoding', 'loading-model', 'analyzing', 'arranging', 'saving'];
/** the sheet-music reader: preparing the pages, the reader (download once), reading, then as a score */
export const SHEET_PLAN: ImportStage[] = ['validating', 'loading-model', 'analyzing', 'arranging', 'saving'];
const BROWSER_SEP: ImportStage[] = ['decoding', 'separating', 'loading-model', 'analyzing', 'arranging', 'saving'];
/** in-browser separation with the piano-model blend: the piano model runs after pitch detection */
const BROWSER_SEP_BLEND: ImportStage[] = ['decoding', 'separating', 'loading-model', 'analyzing', 'piano-model', 'arranging', 'saving'];
const SERVER_SEP: ImportStage[] = ['uploading', 'separating', 'downloading', ...TRANSCRIBE];

/** a guitar import: decode, (separate,) the guitar model, build the song */
export function guitarPlan(input: GuitarInputChoice): ImportStage[] {
  return ['validating', 'decoding', ...(input === 'mix' ? (['separating'] as ImportStage[]) : []), 'loading-model', 'analyzing', 'arranging', 'saving'];
}

function planFor(kind: SongSource['kind'], sep: SeparationEngine | undefined, youtubeServer = false, blend = false): ImportStage[] {
  if (kind === 'midi' || kind === 'demo' || kind === 'score') return ['validating', 'arranging', 'saving'];
  const rest = sep === 'server' ? SERVER_SEP : sep === 'browser' ? (blend ? BROWSER_SEP_BLEND : BROWSER_SEP) : TRANSCRIBE;
  // unique: a YouTube import via the server downloads twice (the video's audio, then the stems)
  return [...new Set<ImportStage>(['validating', ...(youtubeServer ? (['downloading'] as ImportStage[]) : []), ...rest])];
}

/** "Separating vocals & drums: part 3 of 12" and "… part 4 of 12" are the same phase; numbers are dropped. */
/**
 * Human-readable text for a processing-server job stage (server 2.0: queued → decoding → separating → encoding → done).
 * `pianoPart`: "Remove singing and drums" wording.
 */
function serverStageDetail(stage: string, pianoPart = false): string {
  switch (stage) {
    case 'queued':
      return 'Waiting for your processing server';
    case 'downloading':
      return 'Fetching audio on your processing server';
    case 'decoding':
      return 'Preparing the audio on your processing server';
    case 'separating':
      return pianoPart ? 'Removing singing and drums on your server' : 'Separating vocals & drums on your server';
    case 'encoding':
      return 'Saving the separated parts on your server';
    default:
      return `Processing on your server (${stage})`;
  }
}

/** File extension for a recording's MIME type ("audio/webm;codecs=opus" → "webm", "audio/mp4" → "m4a"). */
export function extFor(mime: string): string {
  const m = mime.toLowerCase();
  if (m.includes('mp4') || m.includes('aac') || m.includes('m4a')) return 'm4a';
  if (m.includes('ogg')) return 'ogg';
  if (m.includes('wav')) return 'wav';
  if (m.includes('mpeg') || m.includes('mp3')) return 'mp3';
  return 'webm';
}

const phaseKey = (stage: ImportStage, detail?: string) => `${stage}|${(detail ?? '').replace(/[\d.,]+/g, '#')}`;

let seq = 1;

/** One import's handle: its updates are dropped once it was cancelled or replaced by a newer import. */
interface Ctx {
  id: number;
  /** detection preset when the import started */
  preset: PresetId;
  /** transcription model of this import */
  transcriber: TranscriptionEngine;
  /** its piano solo model (used when `transcriber` is 'piano-specialist') */
  pianoModel: PianoModelId;
  /** "Full song + piano model" asked for (used only where the pipeline can run it: pianoBlendRuns) */
  blend: boolean;
  /** "Full song" with the band model (replaces the blend) */
  band: boolean;
  /** with `band`, or for Piano solo: the Splitter for in-browser separation (fast: Spleeter, best: SCNet) */
  splitter?: Splitter;
  /** warnings from before transcription (kept in the song's warnings) */
  early: string[];
  signal: AbortSignal;
  update: (patch: Partial<ImportJob>) => void;
  onProgress: (e: ProgressEvent) => void;
  /** deletes this import's interrupted-import record (set once it was written) */
  unpend?: () => Promise<void>;
  /** that record's id (saveSong deletes it in the transaction that saves the song) */
  pendingId?: string;
  /** "Analyze again" of this song (its crash markers say so) */
  reanalyze?: { songId: string; title: string };
}

export const useImport = create<ImportState>((set, get) => {
  const apply = (id: number, patch: Partial<ImportJob>) => {
    const job = get().job;
    if (!job || job.id !== id) return;
    const history = patch.stage && job.history[job.history.length - 1] !== patch.stage ? [...job.history, patch.stage] : job.history;
    const next: ImportJob = { ...job, ...patch, history };
    // speed measurement: reset at every phase change, extrapolate from real progress only
    if ('progress' in patch || patch.stage || 'detail' in patch) {
      const key = phaseKey(next.stage, next.detail);
      const p = next.progress;
      const now = Date.now();
      if (p === null || p === undefined) next.rate = undefined;
      else if (!job.rate || job.rate.key !== key || p < job.rate.p0) next.rate = { key, t0: now, p0: p };
      else {
        const dp = p - job.rate.p0;
        const dt = (now - job.rate.t0) / 1000;
        const etaSec = dp >= 0.02 && dt >= 2 ? (dt / dp) * Math.max(0, 1 - p) : undefined;
        next.rate = { ...job.rate, etaSec, at: now };
      }
    }
    set({ job: next });
  };

  /** the running import's handle (to delete its record on Cancel) */
  let current: Ctx | null = null;

  const start = (
    title: string,
    kind: SongSource['kind'],
    plan: ImportStage[],
    separation?: SeparationEngine,
    preset?: PresetId,
    transcriber?: TranscriptionEngine,
    blendAsked?: boolean,
    extra?: { reanalyze?: { songId: string }; pianoModel?: PianoModelId; band?: boolean },
  ): Ctx => {
    get().controller?.abort();
    void current?.unpend?.();
    const controller = new AbortController();
    const id = seq++;
    const presetId = preset ?? (useSettings.getState().detectionPreset as PresetId);
    // audio imports only (MIDI, sheet music and the demo have no model)
    const model = kind === 'midi' || kind === 'demo' || kind === 'score' ? 'basic-pitch' : (transcriber ?? transcriberChoice(get().prefs, presetId));
    const pianoModel = extra?.pianoModel ?? pianoModelChoice(get().prefs);
    set({
      failed: null,
      controller,
      job: {
        id,
        title,
        kind,
        stage: 'validating',
        progress: null,
        warnings: [],
        startedAt: Date.now(),
        history: ['validating'],
        plan,
        separation,
        ...(model === 'piano-specialist' ? { transcriber: model, pianoModel } : {}),
        ...(extra?.reanalyze ? { reanalyze: { songId: extra.reanalyze.songId } } : {}),
      },
    });
    const update = (patch: Partial<ImportJob>) => {
      if (!controller.signal.aborted) apply(id, patch);
    };
    // the band model, else the blend: Basic Pitch audio imports of the "Full song" preset only (the default: the user's choice)
    const fullSong = model === 'basic-pitch' && presetId === 'mix' && kind !== 'midi' && kind !== 'demo' && kind !== 'score';
    const band = fullSong && (extra?.band ?? bandModelChoice(get().prefs, presetId, true)) && bandModelAvailable();
    const blend = fullSong && !band ? (blendAsked ?? pianoBlendChoice(get().prefs, presetId, pianoBlendAvailability(pageBlendEnv(true)))) : false;
    const ctx: Ctx = {
      id,
      preset: presetId,
      transcriber: model,
      pianoModel,
      blend,
      band,
      ...(band || presetId === 'piano' ? { splitter: splitterChoice(get().prefs, undefined, presetId) } : {}),
      early: [],
      signal: controller.signal,
      update,
      onProgress: (e) => update({ stage: e.stage, progress: e.progress, detail: e.detail }),
      ...(extra?.reanalyze ? { reanalyze: { songId: extra.reanalyze.songId, title } } : {}),
    };
    current = ctx;
    return ctx;
  };

  /**
   * The piano specialist outside "Piano solo" (where it is never offered): a ticked "Separate vocals &
   * drums" is not used with it. Under "Piano solo" separation is "Remove singing and drums", which
   * works with both models.
   */
  const skipSeparation = (ctx: Ctx) => {
    ctx.early.push('"Separate vocals & drums" is not used with the piano solo models.');
    ctx.update({ warnings: [...ctx.early] });
  };
  const separationUnused = (ctx: Ctx, separate: boolean | undefined) => !!separate && ctx.transcriber === 'piano-specialist' && ctx.preset !== 'piano';

  /** Keep a copy of the audio and the options until this import ends (see persistPending). */
  const pend = async (ctx: Ctx, rec: Omit<PendingImport, 'id' | 'startedAt' | 'presetId'> & { id?: string }) => {
    const id = rec.id ?? newId();
    const full: PendingWithTranscriber = { ...rec, id, startedAt: Date.now(), presetId: ctx.preset };
    // Try again after a killed tab uses the same model (older records have no field: Basic Pitch)
    if (ctx.transcriber === 'piano-specialist') {
      full.transcriber = ctx.transcriber;
      full.pianoModel = ctx.pianoModel;
    }
    if (ctx.blend) full.pianoBlend = true;
    const unpend = persistPending(full);
    ctx.unpend = unpend;
    ctx.pendingId = id;
    await (unpend as unknown as { written: Promise<void> }).written;
  };

  const finish = async ({ update, unpend, pendingId }: Ctx, song: Song) => {
    update({ stage: 'saving', progress: null, detail: 'Saving to your library' });
    // the record goes in the same transaction: a tab killed now never leaves both (see saveSong)
    await saveSong(song, pendingId ? { pendingId } : undefined);
    countImport(song); // anonymous: only "import", its type, piano or guitar, and phone or computer (Privacy page)
    void unpend?.();
    void useLibrary.getState().refresh();
    update({ stage: 'done', progress: 1, songId: song.id, finishedAt: Date.now(), detail: undefined });
    return song.id;
  };

  /** A sheet-music import's Song (the file's warnings are shown on the import card too). */
  const finishScore = async (ctx: Ctx, parsed: ParsedScore, source: SongSource & { kind: 'score' }, title?: string, extra?: (song: Song) => void) => {
    if (ctx.signal.aborted) return null;
    const song = songFromScore(parsed, source);
    if (title) song.title = title;
    if (parsed.guitar?.length) {
      // a guitar file (MusicXML tab, Guitar Pro): its tab becomes the song's guitar part(s), and the
      // song opens in the Guitar view
      const { guitarPartsFromScore } = await import('../lib/guitar/importTab');
      const parts = guitarPartsFromScore(parsed.guitar, parsed.format);
      if (parts.length) {
        song.guitar = { v: 1, parts };
        useGuitarUi.getState().markOpenOnce(song.id);
        if (parts.length > 1) song.transcription.warnings = [...song.transcription.warnings, `This file has ${parts.length} guitar parts (${parts.map((p) => p.name).join(', ')}). The Guitar view shows “${parts[0].name}”; pick another in its Guitar tab.`];
      }
    }
    extra?.(song);
    const warnings = song.transcription.warnings;
    if (warnings.length) ctx.update({ warnings });
    return await finish(ctx, song);
  };

  const isQuotaError = (err: unknown) => {
    const e = err as { name?: string; message?: string } | null;
    return /quota/i.test(`${e?.name ?? ''} ${e?.message ?? ''}`);
  };

  const isAbort = (err: unknown) => (err instanceof DOMException || err instanceof Error) && err.name === 'AbortError';

  /**
   * `again` (audio imports): what the error card's "Try again" runs while the page is open. The
   * interrupted-import record is deleted either way: it is only for a tab that gets killed.
   */
  const fail = (ctx: Ctx, err: unknown, again?: Omit<FailedImport, 'jobId'>) => {
    void ctx.unpend?.();
    if (isAbort(err) || ctx.signal.aborted) {
      if (get().job?.id === ctx.id) set({ job: null, controller: null });
      return null;
    }
    const raw = err instanceof Error ? err.message : String(err);
    // a file the browser can't decode: a plain message (the decoder's words go to the console)
    const plain = plainDecodeError(raw);
    if (plain) console.warn(raw);
    const msg = plain ?? raw;
    ctx.update({ stage: 'error', error: msg, finishedAt: Date.now() });
    // anonymous: the reason from a short list and the type of import, not the message (Privacy page)
    const job = get().job;
    if (job?.id === ctx.id && !job.reanalyze) countFail(isQuotaError(err) ? 'storage' : failReason(msg), { kind: job.kind });
    if (again && get().job?.id === ctx.id) set({ failed: { jobId: ctx.id, ...again } });
    return null;
  };

  /**
   * The model "Try again" on the error card runs: the import's own, except that a failed piano solo
   * model run follows the choice shown on the page now (the user may have picked another one).
   */
  const retryModel = (ctx: Ctx): TranscriptionEngine =>
    ctx.transcriber === 'piano-specialist' ? transcriberChoice(get().prefs, ctx.preset) : ctx.transcriber;
  /**
   * "Try with the Normal piano model" after a failed High accuracy run: select it (so the page shows what
   * runs) and run the import with it. Not offered for the small models (Normal and Fast fail for other
   * reasons than memory: the download, an unsupported browser).
   */
  const withFast = (ctx: Ctx, run: () => Promise<string | null>) =>
    ctx.transcriber === 'piano-specialist' && ctx.pianoModel === 'high'
      ? () => {
          get().setPianoModelChoice('normal');
          return run();
        }
      : undefined;

  const isRecording = (kind: SongSource['kind']) => kind === 'capture' || kind === 'youtube';
  const recordingName = (title: string, mime: string) => `${title.replace(/[\\/:*?"<>|]+/g, '-').trim() || 'Recording'}.${extFor(mime)}`;

  const backendUrl = () => configuredBackendUrl(useSettings.getState().backendUrl);

  /** Which engine to use when the user asked for separation (server with stems first, else this browser). */
  const pickEngine = async (separate: boolean, preset: PresetId): Promise<SeparationEngine | undefined> => {
    if (!separate) return undefined;
    const url = backendUrl();
    const serverStems = url ? serverHasStems(await serverHealth(url)) : false;
    const avail = separationAvailability(serverStems, browserSeparationSupport(get().prefs, preset));
    return avail.engine ?? undefined;
  };

  const defaultSeparate = async (preset: PresetId = useSettings.getState().detectionPreset as PresetId): Promise<boolean> => {
    const url = backendUrl();
    const serverStems = url ? serverHasStems(await serverHealth(url)) : false;
    return separationChoice(get().prefs, preset, separationAvailability(serverStems, browserSeparationSupport(get().prefs, preset)));
  };

  /** "Remove singing and drums": the Piano solo preset with separation (only the piano part is transcribed). */
  const isPianoPart = (ctx: Ctx) => ctx.preset === 'piano';

  /** Separate on the processing server and download both stems (and the "other" stem for the piano part, where the server has it). */
  const serverStems = async (ctx: Ctx, blob: Blob, name: string) => {
    const { update, signal } = ctx;
    const url = backendUrl();
    if (!url) throw new Error('No processing server is configured.');
    const pianoPart = isPianoPart(ctx);
    update({ stage: 'uploading', progress: null, detail: 'Uploading to your processing server' });
    const job = await createSeparationJob(url, blob, name);
    if (signal.aborted) throw new DOMException('Canceled', 'AbortError');
    const done = await waitForJob(
      url,
      job.id,
      (j) =>
        update({
          stage: 'separating',
          progress: j.progress,
          detail: serverStageDetail(j.stage, pianoPart),
        }),
      signal,
    );
    update({ stage: 'downloading', progress: null, detail: pianoPart ? 'Downloading the separated parts' : 'Downloading the separated vocals and accompaniment' });
    // the finished job lists its stems: a 2.1+ server's "other" (no bass) is fetched for the piano part
    // (decided from the job itself, not a health check that could time out right now)
    const withOther = pianoPart && !!done.stems?.includes('other');
    const stems = withOther ? await backendApi.fetchStems(url, job.id, signal, true) : await backendApi.fetchStems(url, job.id, signal);
    if (signal.aborted) throw new DOMException('Canceled', 'AbortError');
    return { ...stems, serverMs: done.separationMs ?? undefined };
  };

  /**
   * Transcribe (optionally separating first). `engine` decides where separation runs; a failing
   * server falls back to separating in this browser, so the user still gets what they ticked. Shared
   * by imports (transcribeAndSave) and "Analyze again" (reanalyze), with the same crash markers.
   */
  const analyze = async (
    ctx: Ctx,
    original: Blob,
    fileName: string,
    engine: SeparationEngine | undefined,
    /** stems the server already produced (a separated YouTube job): used as they are */
    prefetched?: { vocals: Blob; accomp: Blob; other?: Blob; serverMs?: number },
    /** warnings from earlier steps of this import */
    earlier: string[] = [],
  ): Promise<{ result: Awaited<ReturnType<typeof transcribeAudio>> }> => {
    const { update, onProgress, signal } = ctx;
    const re = ctx.reanalyze;
    const params = detectionParams(ctx.preset);
    const extraWarnings: string[] = [...ctx.early, ...earlier];
    // the timeline says "Removing singing and drums" from the start (also while a server separates)
    if (isPianoPart(ctx) && engine) update({ pianoPart: true });
    let opts: TranscribeOptions = {};
    let progress = onProgress;
    if (engine === 'server') {
      try {
        opts = { stems: prefetched ?? (await serverStems(ctx, original, fileName)) };
        // the pipeline's "separating" step for ready-made stems is only decoding them
        progress = (e) => onProgress(e.stage === 'separating' ? { ...e, stage: 'decoding', progress: null } : e);
      } catch (err) {
        if (isAbort(err) || signal.aborted) throw err;
        // fall back to this browser only where that is recommended (not on phones / low memory)
        const fb = browserFallback(browserSeparationSupport(get().prefs, ctx.preset));
        const why = (err as Error)?.message ?? String(err);
        if (fb.ok) {
          extraWarnings.push(`The processing server could not separate this song (${why}); it was separated in the browser instead.`);
          opts = { separate: true };
          const job = get().job;
          if (job) update({ plan: planFor(job.kind, 'browser', job.plan[1] === 'downloading'), separation: 'browser' });
        } else {
          extraWarnings.push(`The processing server could not separate this song (${why}); the full mix was transcribed${fb.why ? ` (${fb.why})` : ''}.`);
          const job = get().job;
          if (job) update({ plan: planFor(job.kind, undefined, job.plan[1] === 'downloading'), separation: undefined });
        }
        update({ warnings: [...(get().job?.warnings ?? []), ...extraWarnings] });
      }
    } else if (engine === 'browser') {
      opts = { separate: true };
    }
    if (ctx.transcriber === 'piano-specialist') opts = { ...opts, engine: 'piano-specialist', pianoModel: ctx.pianoModel };
    // "Remove singing and drums": Piano solo with separation, either model
    const pianoPart = isPianoPart(ctx) && (!!opts.separate || !!opts.stems);
    if (pianoPart) opts = { ...opts, pianoPart: true, ...(ctx.splitter ? { splitter: ctx.splitter } : {}) };
    if (!!get().job?.pianoPart !== pianoPart) update({ pianoPart });
    // the piano-model blend needs this browser's separation (its bass and other stems)
    const blendHere = ctx.blend && !!opts.separate && !!pianoBlendAvailability(pageBlendEnv(true)).available;
    // in-browser separation and the piano specialist: leave a marker in case the tab dies of it (setCrashMarker);
    // the piano model of a piano-part import runs after separation: the marker moves to it then
    const specialistAfterSeparation = opts.engine === 'piano-specialist' && pianoPart && !!opts.separate;
    let unmark =
      opts.engine === 'piano-specialist' && !specialistAfterSeparation
        ? markSpecialist(ctx.pendingId, re, ctx.pianoModel)
        : opts.separate
          ? markSeparating(ctx.preset, re)
          : () => {};
    if (specialistAfterSeparation) {
      opts = {
        ...opts,
        onPhase: (phase) => {
          if (phase !== 'piano-model') return;
          unmark();
          unmark = markSpecialist(ctx.pendingId, re, ctx.pianoModel);
        },
      };
    }
    if (blendHere) {
      // the blend's piano model runs after separation: the crash marker moves to it
      opts = {
        ...opts,
        pianoBlend: true,
        onPhase: (phase) => {
          if (phase === 'piano-blend-skipped') {
            // not run for this song (the pipeline's warning says why): no checkmark for a stage that never ran
            const job = get().job;
            if (job) update({ plan: job.plan.filter((st) => st !== 'piano-model') });
            return;
          }
          unmark();
          unmark = markBlend(ctx.pendingId, re);
        },
      };
    }
    if (ctx.band && !pianoPart && opts.engine !== 'piano-specialist') {
      // the band model runs after separation and the sung line: the crash marker moves to it, and goes once it is done
      opts = {
        ...opts,
        bandModel: true,
        ...(ctx.splitter ? { splitter: ctx.splitter } : {}),
        onPhase: (phase) => {
          if (phase === 'band-model') {
            unmark();
            unmark = markBand(ctx.pendingId, re);
          } else if (phase === 'band-model-done') {
            unmark();
            unmark = () => {};
          }
        },
      };
    }
    // the fast split: its own words on the timeline ("Separating the singing")
    const fastSplit = !!opts.separate && usesFastSplit(opts);
    if (!!get().job?.fastSplit !== fastSplit) update({ fastSplit });
    let result: Awaited<ReturnType<typeof transcribeAudio>>;
    try {
      result = await transcribeAudio(original, params, progress, signal, opts);
    } finally {
      unmark();
    }
    if (result.separationFailure === 'memory' && opts.separate) {
      // the next import of this preset would fail the same way
      get().setSeparatePref(ctx.preset, false, 'browser');
      result.info.warnings.push(
        pianoPart
          ? opts.splitter === 'fast'
            ? '“Remove the singing” is now off for Piano solo; tick it again to retry.'
            : '“Remove singing and drums” is now off for Piano solo; tick it again to retry. The Fast splitter needs much less memory.'
          : '"Separate vocals & drums" is now off for this detection preset; tick it again to retry.',
      );
    }
    result.info.warnings = [...extraWarnings, ...result.info.warnings];
    return { result };
  };

  /** A new song from an import's transcription: stored with its recording (and posteriors), then saved (finish). */
  const saveImported = async (
    ctx: Ctx,
    result: Awaited<ReturnType<typeof transcribeAudio>>,
    original: Blob,
    meta: { title: string; artist?: string; source: SongSource; fileName: string; keepVideo?: boolean },
  ) => {
    const { update, signal } = ctx;
    // (the piano specialist's outputs are not stored: re-detection works on Basic Pitch posteriors only)
    // (the cover style picked on the Import page; it applies to songs from the band model only)
    const coverStyle = get().prefs.coverStyle;
    const song = buildSong(songInputFromResult(result, { ...meta, ...(coverStyle ? { coverStyle } : {}) }));
    update({ warnings: result.info.warnings, stage: 'saving', progress: null, detail: 'Saving to your library' });
    const posteriors = result.posteriors;
    const storeOriginal = async () => {
      await saveAudio(song.id, original, meta.source.fileName ?? meta.title);
      // (separated songs: includes the drums stem's onset envelope)
      if (posteriors) await savePosteriors(song.id, posteriors);
    };
    try {
      try {
        await storeOriginal();
      } catch (err) {
        // the crash-recovery copy of the same audio may be what filled the storage: drop it, try once more
        if (!ctx.unpend || !isQuotaError(err)) throw err;
        await ctx.unpend();
        await storeOriginal();
      }
    } catch (err) {
      song.hasAudio = false;
      song.hasPosteriors = false;
      toast.warn('Original audio not stored', `Browser storage is full or unavailable (${(err as Error).message}). The arrangement is still saved.`);
    }
    if (meta.keepVideo) {
      if (!song.hasAudio) toast.warn('Your video wasn’t saved', 'There wasn’t room in this browser’s storage. The notes are saved.');
      else {
        update({ stage: 'saving', progress: null, detail: 'Linking your video' });
        try {
          const { probeVideo, measureImportOffset, handVideoFrom, HEVC_MESSAGE } = await import('../lib/handcam/media');
          const probe = await probeVideo(original);
          const offset = await measureImportOffset(original, probe, signal);
          song.handVideo = handVideoFrom(original, probe, { store: 'audio', offset, sync: { method: 'import', found: offset, confidence: 10, level: 'high' } });
          if (!probe.canDecode) toast.warn('Your video is saved, but this browser can’t show it', HEVC_MESSAGE);
          else toast.success('Your video is saved', 'Set up the hands video in Export video.');
        } catch (err) {
          if (isAbort(err) || signal.aborted) throw err;
          toast.warn('Your video couldn’t be linked', (err as Error).message);
        }
      }
    }
    return finish(ctx, song);
  };

  /** Transcribe (optionally separating first) and save as a new song. */
  const transcribeAndSave = async (
    ctx: Ctx,
    original: Blob,
    meta: { title: string; artist?: string; source: SongSource; fileName: string; keepVideo?: boolean },
    engine: SeparationEngine | undefined,
    prefetched?: { vocals: Blob; accomp: Blob; other?: Blob; serverMs?: number },
    earlier: string[] = [],
  ) => {
    const { result } = await analyze(ctx, original, meta.fileName, engine, prefetched, earlier);
    return saveImported(ctx, result, original, meta);
  };

  /** A failed "Analyze again" whose reason needs its own words. */
  const reanalyzeFailure = (failure: ReanalyzeFailure, message: string, title?: string) =>
    Object.assign(new Error(message), { reanalyzeFailure: failure, reanalyzeTitle: title });
  const failureOf = (err: unknown): { failure: ReanalyzeFailure; title?: string } | null => {
    const f = (err as { reanalyzeFailure?: ReanalyzeFailure } | null)?.reanalyzeFailure;
    return f ? { failure: f, title: (err as { reanalyzeTitle?: string }).reanalyzeTitle } : null;
  };

  return {
    job: null,
    controller: null,
    failed: null,
    prefs: loadPrefs(),

    setPianoBlendPref: (value) => {
      const prefs: ImportPrefs = { ...get().prefs, pianoBlend: value };
      set({ prefs });
      savePrefs(prefs);
    },

    setBandModelPref: (value) => {
      const prefs: ImportPrefs = { ...get().prefs, bandModel: value };
      set({ prefs });
      savePrefs(prefs);
    },

    setSplitterPref: (value, preset) => {
      const prefs: ImportPrefs = { ...get().prefs, ...(preset === 'piano' ? { pianoSplitter: value } : { splitter: value }) };
      set({ prefs });
      savePrefs(prefs);
    },

    setCoverStylePref: (value) => {
      const { coverStyle: _old, ...rest } = get().prefs;
      void _old;
      const prefs: ImportPrefs = value === 'auto' ? rest : { ...rest, coverStyle: value };
      set({ prefs });
      savePrefs(prefs);
    },

    setPianoModelPref: (value) => get().setPianoModelChoice(value ? 'high' : 'normal'),

    setPianoModelChoice: (value) => {
      const { pianoModel: _old, pianoFast: _fast, ...rest } = get().prefs;
      const prefs: ImportPrefs = value === 'high' ? { ...rest, pianoModel: true } : value === 'fast' ? { ...rest, pianoFast: true } : rest;
      set({ prefs });
      savePrefs(prefs);
    },

    setGuitarPref: (patch) => {
      const prefs: ImportPrefs = { ...get().prefs, guitar: { ...GUITAR_PREF_DEFAULT, ...get().prefs.guitar, ...patch } };
      set({ prefs });
      savePrefs(prefs);
    },

    setSeparatePref: (preset, value, engine) => {
      const cur = get().prefs;
      const eng = { ...cur.engine };
      if (engine) eng[preset] = engine;
      else delete eng[preset];
      const prefs = { ...cur, separate: { ...cur.separate, [preset]: value }, engine: eng };
      set({ prefs });
      savePrefs(prefs);
    },

    importFile: async (file, opts = {}) => {
      const kind = classifyFile(file);
      const title = opts.title ?? titleFromFileName(file.name);
      if (kind === 'score') {
        const ctx = start(title, 'score', planFor('score', undefined));
        try {
          ctx.update({ stage: 'arranging', detail: 'Reading sheet music' });
          const { readScoreFile, MAX_SCORE_BYTES } = await import('../lib/score');
          if (file.size > MAX_SCORE_BYTES) throw new Error('This sheet-music file is too large (max 30 MB).');
          const bytes = new Uint8Array(await file.arrayBuffer());
          // Guitar Pro tab (its reader loads only now)
          const gp = /\.(gp|gpx|gp5|gp4|gp3)$/i.test(file.name);
          if (gp) ctx.update({ detail: 'Reading Guitar Pro tab' });
          const parsed = gp ? await (await import('../lib/guitar/guitarPro')).readGuitarPro(file.name, bytes) : readScoreFile(file.name, bytes);
          return await finishScore(ctx, parsed, { kind: 'score', fileName: file.name, fileSize: file.size, ...(file.type ? { mimeType: file.type } : {}) }, opts.title);
        } catch (err) {
          return fail(ctx, err);
        }
      }
      if (kind === 'midi' || kind === 'unsupported') {
        const ctx = start(title, kind === 'midi' ? 'midi' : 'audio', planFor('midi', undefined));
        const { update } = ctx;
        try {
          if (kind === 'unsupported') {
            const sheet = /\.(pdf|jpe?g|png|heic|heif|webp|svg)$/i.test(file.name) || /^image\/|pdf/.test(file.type);
            throw new Error(
              sheet
                ? `To read a PDF or photo of sheet music, use the “MIDI / Sheet music” tab.`
                : `"${file.name}" is not a supported audio, video, MIDI or sheet-music file.`,
            );
          }
          update({ kind: 'midi', stage: 'arranging', detail: 'Reading MIDI file' });
          if (file.size > 20 * 1024 * 1024) throw new Error('MIDI file is unusually large (max 20 MB).');
          const parsed = parseMidi(await file.arrayBuffer());
          let song = songFromMidi(parsed, file.name, file.size);
          // a played-in file: the barline model writes the bars, time signature and tempo changes
          const barnet = await import('../lib/sheet/barnet');
          if (barnet.wantsBarModel(song)) {
            // played in on a keyboard: a key brushed for a few milliseconds isn't a note
            const blips = new Set(parsed.blips ?? []);
            const kept = blips.size ? parsed.notes.filter((n) => !blips.has(n.id)) : parsed.notes;
            if (blips.size && kept.length >= 16) song = songFromMidi({ ...parsed, notes: kept }, file.name, file.size);
            update({ kind: 'midi', stage: 'arranging', detail: 'Finding the bar lines' });
            song = await barnet.withBarModel(song, ctx.signal);
          }
          if (opts.title) song.title = opts.title;
          return await finish(ctx, song);
        } catch (err) {
          return fail(ctx, err);
        }
      }
      // start the job right away (the page shows it), then decide where separation runs
      const ctx = start(title, 'audio', planFor('audio', undefined), undefined, opts.presetId, opts.transcriber, opts.pianoBlend, { pianoModel: opts.pianoModel });
      let separate = opts.separate;
      try {
        separate ??= await defaultSeparate(ctx.preset);
        // the piano specialist outside Piano solo: no separation (the pipeline would ignore it)
        if (separationUnused(ctx, separate)) {
          skipSeparation(ctx);
          separate = false;
        }
        const source: SongSource = { kind: 'audio', fileName: file.name, mimeType: file.type, fileSize: file.size };
        await pend(ctx, {
          id: opts.pendingId,
          title,
          kind: 'audio',
          source,
          blob: file.size <= PENDING_COPY_MAX_BYTES ? file : undefined,
          mimeType: file.type,
          fileName: file.name,
          separate,
        });
        const engine = await pickEngine(separate, ctx.preset);
        if (ctx.signal.aborted) return null;
        ctx.update({ plan: planFor('audio', engine, false, ctx.blend), separation: engine });
        return await transcribeAndSave(ctx, file, { title, source, fileName: file.name, keepVideo: opts.keepVideo }, engine);
      } catch (err) {
        const again = (transcriber: TranscriptionEngine, pianoModel?: PianoModelId) => () =>
          get().importFile(file, { ...opts, separate, presetId: ctx.preset, transcriber, pianoModel, pianoBlend: ctx.blend, pendingId: undefined });
        return fail(ctx, err, { retry: () => again(retryModel(ctx))(), retryFast: withFast(ctx, again('piano-specialist', 'normal')) });
      }
    },

    importMusicXml: async (xml, meta = {}) => {
      const title = meta.title ?? (meta.fileName ? titleFromFileName(meta.fileName) : 'Sheet music');
      const ctx = start(title, 'score', planFor('score', undefined));
      try {
        ctx.update({ stage: 'arranging', detail: 'Reading sheet music' });
        const { importMusicXml } = await import('../lib/score');
        const parsed = importMusicXml(xml, meta);
        return await finishScore(ctx, parsed, meta.source ?? { kind: 'score', ...(meta.fileName ? { fileName: meta.fileName } : {}) }, meta.title);
      } catch (err) {
        return fail(ctx, err);
      }
    },

    importSheet: async (input, opts = {}) => {
      const fileName = input.fileName;
      const title = input.title ?? sheetTitle(fileName);
      const ctx = start(title, 'score', SHEET_PLAN);
      ctx.update({ sheet: input.kind, detail: input.kind === 'pdf' ? 'Opening the PDF' : 'Opening the photos' });
      const { update, signal } = ctx;
      const nPages = input.kind === 'pdf' ? input.pages.length : input.photos.length;
      /** the pages read so far: from an import that stopped (resumed, or "Try again"), then this one's */
      const done = new Map(opts.done);
      let pdf: PdfDocument | null = null;
      try {
        if (opts.pendingId) for (const [i, p] of await pendingPages(opts.pendingId).catch(() => new Map<number, ReadPage>())) if (i < nPages) done.set(i, p);
        // keep the PDF / photos until this import ends, so "Try again" works after a crash (persistPending)
        const sheet: PendingSheet = {
          ...(input.kind === 'pdf'
            ? { kind: 'pdf' as const, pages: [...input.pages] }
            : { kind: 'photo' as const, photos: input.photos.map((p) => ({ blob: p.blob, name: p.name, quad: p.quad ? p.quad.map((q) => [q[0], q[1]] as [number, number]) : null })) }),
          ...(opts.lowMemory ? { lowMemory: true } : {}),
          ...(done.size ? { had: done.size } : {}),
          ...(opts.tempo ? { tempo: opts.tempo } : {}),
          ...(opts.noTempo ? { noTempo: true } : {}),
        };
        const first = input.kind === 'pdf' ? input.file : input.photos[0]?.blob;
        const size = input.kind === 'pdf' ? input.file.size : input.photos.reduce((a, p) => a + p.blob.size, 0);
        // (sheetReader: songs read by the reader the app had before are labeled differently)
        const source: SongSource & { kind: 'score' } = { kind: 'score', reader: input.kind, sheetReader: 'accurate', fileName, pages: nPages, ...(first?.type ? { mimeType: first.type } : {}), fileSize: size };
        const kept = size <= PENDING_COPY_MAX_BYTES;
        await pend(ctx, {
          id: opts.pendingId,
          title,
          kind: 'score',
          source,
          blob: kept ? first : undefined,
          mimeType: first?.type ?? '',
          fileName,
          separate: false,
          ...(kept ? { sheet } : {}),
        });
        const keepPage = (i: number, page: ReadPage) => {
          done.set(i, page);
          // (nice to have: a full storage only means a stopped import starts over)
          if (kept && ctx.pendingId) void savePendingPage(ctx.pendingId, i, page).catch(() => undefined);
        };
        const [omr, homr] = await Promise.all([import('../lib/omr'), import('../lib/omr/homr')]);
        if (signal.aborted) return null;
        // 1. the page images, each made when the reader gets to it (a long piece never has them all in memory)
        update({ stage: 'validating', progress: null, detail: nPages > 1 ? 'Preparing the pages' : input.kind === 'pdf' ? 'Preparing the page' : 'Preparing the photo' });
        const pages: { image: () => Promise<PageSource>; quad?: Quad | null }[] = [];
        if (input.kind === 'pdf') {
          const doc = await omr.openPdf(new Uint8Array(await input.file.arrayBuffer()));
          pdf = doc;
          for (const n of input.pages) pages.push({ image: () => doc.render(n) });
        } else {
          for (const p of input.photos) {
            const page: (typeof pages)[number] = {
              image: async () => {
                const at = p.size ?? (await omr.loadPhoto(p.blob)).image;
                // the reader was measured on the photo in color (its page cropping looks at the paper's
                // color): the photo itself, scaled like the gray image the corners were set on
                const bmp = await photoBitmap(p.blob, at, await omr.pictureSize(p.blob).catch(() => null)).catch(() => null);
                const s = bmp ? bmp.width / at.w : 1;
                page.quad = p.quad && s !== 1 ? (p.quad.map(([x, y]) => [x * s, y * s]) as Quad) : p.quad;
                return bmp ?? (await omr.loadPhoto(p.blob)).image;
              },
            };
            pages.push(page);
          }
        }
        // the first one now: a file that can't be opened is said before the reader is downloaded
        const start = pages.findIndex((_, i) => !done.has(i));
        if (start >= 0) {
          const make = pages[start].image;
          let ready: PageSource | null = await make();
          pages[start].image = async () => {
            const im = ready ?? (await make());
            ready = null;
            return im;
          };
        }
        if (signal.aborted) return null;
        // 2. read them
        const mb = homr.homrReaderSupport().downloadMB;
        let last = '';
        // ?debug=reader (homr flags.ts): the card also shows the reader's current step and how long it has taken
        const debug = homr.readerDebug();
        let step = '';
        let stepAt = performance.now();
        let shown: Parameters<typeof update>[0] = {};
        const say = (patch: Parameters<typeof update>[0]) => {
          shown = { ...shown, ...patch };
          update(debug && step ? { ...patch, detail: `${shown.detail ?? ''} [${step}, ${Math.round((performance.now() - stepAt) / 1000)} s]` } : patch);
        };
        const ticker = debug ? setInterval(() => say({}), 1000) : null;
        const onLog = (text: string) => {
          step = text;
          stepAt = performance.now();
          say({});
        };
        const onProgress = (p: ReadProgress) => {
          if (p.stage === 'loading-model') {
            const downloading = !!p.total && (p.loaded ?? 0) < p.total;
            say({
              stage: 'loading-model',
              progress: p.total ? Math.min(1, (p.loaded ?? 0) / p.total) : null,
              detail: downloading ? `Downloading the sheet-music reader (once, ${mb} MB)` : 'Starting the sheet-music reader',
            });
          } else if (p.stage === 'finding-lines') {
            const pg = p.page !== undefined && (p.pages ?? 1) > 1 ? ` on page ${p.page + 1} of ${p.pages}` : '';
            // the reader finds the lines page by page (the bar keeps going over the whole job)
            say({ stage: 'analyzing', progress: Math.max(0, Math.min(1, (p.progress - 0.2) / 0.8)), detail: `Finding the lines of music${pg}` });
          } else {
            if (p.page !== undefined && p.pageLine !== undefined) {
              const pg = (p.pages ?? 1) > 1 ? `Reading page ${p.page + 1} of ${p.pages}, ` : 'Reading ';
              last = `${pg}line ${p.pageLine} of ${p.pageLines}`;
            }
            say({ stage: 'analyzing', progress: Math.max(0, Math.min(1, (p.progress - 0.2) / 0.8)), detail: last || 'Reading the music' });
          }
        };
        // after a crash: one WASM thread (about half the memory) and the model freed right after
        const low = opts.lowMemory ? { threads: 1, release: true } : {};
        const result = await homr
          .readSheetImages(pages, { signal, title, onProgress, done, onPageRead: keepPage, ...(debug ? { onLog } : {}), ...low })
          .finally(() => ticker && clearInterval(ticker));
        if (signal.aborted) return null;
        // 3. the MusicXML goes through the normal score import
        update({ stage: 'arranging', progress: null, detail: 'Building arrangements' });
        const doc = pdf as PdfDocument | null;
        // (not when the tempo found was deleted by hand on the import screen: then it starts at the default)
        const marks = opts.noTempo ? [] : await omr.tempoMarks(result.pageInfo, doc && input.kind === 'pdf' ? (i) => doc.text(input.pages[i]) : undefined, opts.tempo).catch(() => []);
        const changes = marks.filter((m) => m.bar > 0 || m.at > 0).length;
        if (signal.aborted) return null;
        const { importMusicXml } = await import('../lib/score');
        const parsed = importMusicXml(result.musicXml, { fileName, tempoMarks: marks, ...(opts.tempo ? { tempo: opts.tempo } : {}) });
        return await finishScore(ctx, parsed, source, input.title ?? title, (song) => {
          // the reader's notes are an estimate: its own notes first, then the score import's (reworded);
          // no tempo given or found: it plays at the default, say so
          const tempoNote = song.tempo.from === 'default' ? [NO_TEMPO_READ_WARNING] : changes ? [tempoChangesNote(changes)] : [];
          song.transcription.warnings = [...result.warnings, ...tempoNote, ...readScoreWarnings(song.transcription.warnings)];
          song.transcription.processingMs = Math.round(result.stats.ms);
        });
      } catch (err) {
        return fail(ctx, err, {
          // (goes on after the pages read so far)
          retry: () => get().importSheet(input, { lowMemory: opts.lowMemory, tempo: opts.tempo, noTempo: opts.noTempo, done }),
        });
      } finally {
        void pdf?.close();
      }
    },

    importAudioBlob: async (blob, meta) => {
      const ctx = start(meta.title, meta.source.kind, planFor(meta.source.kind, undefined), undefined, meta.presetId, meta.transcriber, meta.pianoBlend, {
        pianoModel: meta.pianoModel,
      });
      const fileName = recordingName(meta.title, blob.type);
      let separate = !!meta.separate;
      try {
        if (separationUnused(ctx, separate)) {
          skipSeparation(ctx);
          separate = false;
        }
        await pend(ctx, {
          id: meta.pendingId,
          title: meta.title,
          artist: meta.artist,
          kind: meta.source.kind,
          source: meta.source,
          blob,
          mimeType: blob.type,
          fileName,
          separate,
        });
        const engine = await pickEngine(separate, ctx.preset);
        if (ctx.signal.aborted) return null;
        ctx.update({ plan: planFor(meta.source.kind, engine, false, ctx.blend), separation: engine });
        return await transcribeAndSave(ctx, blob, { ...meta, fileName }, engine);
      } catch (err) {
        const again = (transcriber: TranscriptionEngine, pianoModel?: PianoModelId) => () =>
          get().importAudioBlob(blob, { ...meta, presetId: ctx.preset, transcriber, pianoModel, pianoBlend: ctx.blend, pendingId: undefined });
        return fail(ctx, err, {
          retry: () => again(retryModel(ctx))(),
          retryFast: withFast(ctx, again('piano-specialist', 'normal')),
          recording: isRecording(meta.source.kind) ? { blob, fileName } : undefined,
        });
      }
    },

    importGuitar: async (blob, meta) => {
      const pref = { ...GUITAR_PREF_DEFAULT, ...get().prefs.guitar };
      const input = meta.input ?? pref.input;
      const slot = meta.slot ?? pref.model;
      const sound = meta.sound ?? pref.sound ?? 'clean';
      const tuningId = guitarTuningId(meta.tuning) ? meta.tuning : guitarTuningId(pref.tuning) ? pref.tuning : 'standard';
      const capo = guitarCapo(meta.capo) ? meta.capo : meta.capo === 0 ? 0 : guitarCapo(pref.capo) ? pref.capo : 0;
      const preset = TUNING_PRESETS.find((p) => p.id === tuningId) ?? TUNING_PRESETS[0];
      const ctx = start(meta.title, meta.source.kind, guitarPlan(input), undefined, input === 'mix' ? 'mix' : 'piano', 'basic-pitch', false);
      ctx.update({ guitar: { input, slot } });
      const fileName = meta.fileName ?? meta.source.fileName ?? recordingName(meta.title, blob.type);
      let unmark: () => void = () => {};
      try {
        await pend(ctx, {
          id: meta.pendingId,
          title: meta.title,
          artist: meta.artist,
          kind: meta.source.kind,
          source: meta.source,
          blob: blob.size <= PENDING_COPY_MAX_BYTES ? blob : undefined,
          mimeType: blob.type,
          fileName,
          separate: input === 'mix',
          // the guitar choices, so a killed tab's import runs again as guitar (older versions ignore them)
          ...({ guitar: { input, slot, sound, tuning: tuningId, capo } } as Record<string, unknown>),
        });
        const { transcribeGuitar, songFromGuitar } = await import('../lib/guitar/importGuitar');
        if (ctx.signal.aborted) return null;
        const result = await transcribeGuitar(blob, {
          input,
          slot,
          tuning: preset.tuning,
          capo,
          readTab: pref.readTab !== false && isVideoFile({ name: fileName, type: blob.type }),
          signal: ctx.signal,
          onProgress: ctx.onProgress,
          onPhase: (phase) => {
            unmark();
            unmark = setCrashMarker(GUITAR_RUNNING_KEY, GUITAR_RUNNING_LOCK, { pendingId: ctx.pendingId, phase, slot });
          },
        });
        unmark();
        unmark = () => {};
        if (ctx.signal.aborted) return null;
        ctx.update({ stage: 'arranging', progress: null, detail: 'Building the tab and the piano levels' });
        const song = songFromGuitar(result, { title: meta.title, artist: meta.artist, source: meta.source, slot, sound });
        song.transcription.warnings = [...ctx.early, ...song.transcription.warnings];
        ctx.update({ warnings: song.transcription.warnings, stage: 'saving', progress: null, detail: 'Saving to your library' });
        try {
          try {
            await saveAudio(song.id, blob, fileName);
          } catch (err) {
            if (!ctx.unpend || !isQuotaError(err)) throw err;
            await ctx.unpend();
            await saveAudio(song.id, blob, fileName);
          }
        } catch (err) {
          song.hasAudio = false;
          toast.warn('Original audio not stored', `Browser storage is full or unavailable (${(err as Error).message}). The tab is still saved.`);
        }
        // the guitar on its own, to listen to (a full song): nice to have, so a full storage only leaves it out
        if (result.track && song.hasAudio) await saveGuitarTrack(song.id, result.track).catch(() => undefined);
        // its first open in the Studio shows the Guitar view
        useGuitarUi.getState().markOpenOnce(song.id);
        return await finish(ctx, song);
      } catch (err) {
        unmark();
        return fail(ctx, err, {
          retry: () => get().importGuitar(blob, { ...meta, input, slot, sound, tuning: tuningId, capo, pendingId: undefined }),
          recording: isRecording(meta.source.kind) ? { blob, fileName } : undefined,
        });
      }
    },

    resumePending: async (rec) => {
      if (!rec.blob) return null;
      // a guitar import runs again as guitar (more lightly if it took the tab down)
      if ((rec as PendingImport & { guitar?: unknown }).guitar) {
        await crashChecks;
        const g = rec as PendingImport & { guitar?: { input?: unknown; slot?: unknown; sound?: unknown; tuning?: unknown; capo?: unknown } };
        const { input, slot } = guitarResume(g);
        const sound = GUITAR_SOUNDS.includes(g.guitar?.sound as GuitarSound) ? (g.guitar!.sound as GuitarSound) : undefined;
        const tuning = guitarTuningId(g.guitar?.tuning) ? g.guitar!.tuning : 'standard';
        const capo = guitarCapo(g.guitar?.capo) ? g.guitar!.capo : 0;
        return get().importGuitar(rec.blob, { title: rec.title, artist: rec.artist, source: rec.source, fileName: rec.fileName, input, slot, sound, tuning, capo, pendingId: rec.id });
      }
      if (rec.kind === 'score') {
        const sheet = rec.sheet;
        if (!sheet) return null;
        const fileName = rec.fileName || rec.source.fileName || 'Sheet music';
        // the tab most likely ran out of memory (interruptedNotice says so): once more in the low-memory mode (a
        // second crash in that mode is not offered again)
        const tempo = validImportTempo(sheet.tempo);
        const again = { pendingId: rec.id, lowMemory: true, ...(tempo ? { tempo } : {}), ...(sheet.noTempo ? { noTempo: true } : {}) };
        if (sheet.kind === 'pdf') return get().importSheet({ kind: 'pdf', file: rec.blob, fileName, pages: sheet.pages, title: rec.title }, again);
        const photos: SheetPhoto[] = sheet.photos.map((p) => ({ blob: p.blob, name: p.name, quad: p.quad && p.quad.length === 4 ? (p.quad as Quad) : null }));
        return get().importSheet({ kind: 'photo', photos, fileName, title: rec.title }, again);
      }
      const presetId = (['piano', 'mix', 'sensitive', 'custom'] as PresetId[]).includes(rec.presetId as PresetId) ? (rec.presetId as PresetId) : undefined;
      // a separation that crashed the tab has already been switched off for this preset (checkCrashedSeparation)
      const separate = rec.separate && (presetId ? get().prefs.separate[presetId] !== false : true);
      // the model it was started with (older records: Basic Pitch), unless that model took the tab down
      await crashChecks;
      const transcriber = resumeTranscriber(rec as PendingWithTranscriber);
      const pianoModel = resumePianoModel(rec as PendingWithTranscriber);
      // the blend as it was started, unless it took that tab down (then separation stays on, the blend off)
      const pianoBlend = resumeBlend(rec as PendingWithTranscriber);
      if (rec.kind === 'audio') {
        const file = new File([rec.blob], rec.fileName, { type: rec.mimeType || rec.blob.type });
        return get().importFile(file, { title: rec.title, separate, presetId, transcriber, pianoModel, pianoBlend, pendingId: rec.id });
      }
      return get().importAudioBlob(rec.blob, { title: rec.title, artist: rec.artist, source: rec.source, separate, presetId, transcriber, pianoModel, pianoBlend, pendingId: rec.id });
    },

    importYouTubeViaServer: async (videoUrl, videoId, separate, meta) => {
      const ctx = start(meta?.title ?? 'YouTube video', 'youtube', planFor('youtube', undefined, true), undefined, undefined, meta?.transcriber, undefined, {
        pianoModel: meta?.pianoModel,
      });
      const { update, signal } = ctx;
      try {
        const backend = backendUrl();
        if (!backend) throw new Error('No processing server is configured (Settings → Processing server).');
        if (separationUnused(ctx, separate)) {
          skipSeparation(ctx);
          separate = false;
        }
        const engine = await pickEngine(separate, ctx.preset);
        if (signal.aborted) return null;
        const meta0 = { title: meta?.title ?? 'YouTube video', artist: meta?.artist };
        const sourceOf = (blob: Blob): SongSource => ({ kind: 'youtube', youtubeId: videoId, url: videoUrl, mimeType: blob.type, fileSize: blob.size });
        const earlier: string[] = [];
        let fallBackToBrowser = false;

        // the original mix of a separated job, when the server got that far (reused by the fallback)
        let mixFromServer: { blob: Blob; title: string; artist?: string } | null = null;
        if (engine === 'server') {
          // one server job fetches the video's audio and separates it: the original mix (for playback
          // in the Studio) and both stems come back from the same job, nothing is uploaded again
          update({ plan: [...new Set<ImportStage>(['validating', 'downloading', 'separating', ...TRANSCRIBE])], separation: 'server' });
          // only the server's part is inside this try: transcription and saving errors are not
          // separation failures and must not start the fallback
          let served: { mix: Blob; stems: { vocals: Blob; accomp: Blob; other?: Blob; serverMs?: number }; title: string; artist?: string } | null = null;
          let why = '';
          try {
            update({ stage: 'downloading', progress: null, detail: 'Fetching audio on your processing server' });
            const job = await createYouTubeJob(backend, videoUrl, true);
            const done = await waitForJob(
              backend,
              job.id,
              (j) =>
                update({
                  stage: j.stage === 'downloading' || j.stage === 'queued' ? 'downloading' : 'separating',
                  progress: j.progress,
                  detail: serverStageDetail(j.stage),
                  title: j.title ?? meta0.title,
                }),
              signal,
            );
            const title = done.title ?? meta0.title;
            const artist = done.artist ?? meta0.artist;
            update({ stage: 'downloading', progress: null, detail: 'Bringing the audio and the separated parts to the browser' });
            const mix = await getJobAudio(backend, job.id, 'mix', signal);
            mixFromServer = { blob: mix, title, artist };
            const hasStems = !!done.stems?.includes('vocals') && done.stems.includes('accomp');
            if (!hasStems) {
              why = done.separationError || 'it returned no separated parts';
            } else {
              const withOther = isPianoPart(ctx) && !!done.stems?.includes('other');
              const stems = withOther ? await backendApi.fetchStems(backend, job.id, signal, true) : await backendApi.fetchStems(backend, job.id, signal);
              served = { mix, stems: { ...stems, serverMs: done.separationMs ?? undefined }, title, artist };
            }
          } catch (err) {
            if (isAbort(err) || signal.aborted) throw err;
            why = (err as Error)?.message ?? String(err);
          }
          if (signal.aborted) return null;
          if (served) {
            return await transcribeAndSave(ctx, served.mix, { title: served.title, artist: served.artist, source: sourceOf(served.mix), fileName: `${served.title}.m4a` }, 'server', served.stems);
          }
          // e.g. the server could fetch but not separate: separate here (where recommended) or transcribe the full mix
          const fb = browserFallback();
          fallBackToBrowser = fb.ok;
          earlier.push(
            fb.ok
              ? `The processing server could not separate this video (${why}); it was separated in the browser instead.`
              : `The processing server could not separate this video (${why}); the full mix was transcribed${fb.why ? ` (${fb.why})` : ''}.`,
          );
          update({ warnings: [...earlier] });
        }

        const engine2: SeparationEngine | undefined = engine === 'server' ? (fallBackToBrowser ? 'browser' : undefined) : engine;
        update({ plan: planFor('youtube', engine2, true), separation: engine2 });
        if (mixFromServer) {
          // the separated job already fetched the video: no second download on the server
          const { blob, title, artist } = mixFromServer;
          return await transcribeAndSave(ctx, blob, { title, artist, source: sourceOf(blob), fileName: `${title}.m4a` }, engine2, undefined, earlier);
        }
        update({ stage: 'downloading', progress: null, detail: 'Fetching audio on your processing server' });
        // fetch the original mix: it is what plays back in the Studio; separation follows as for files
        const job = await createYouTubeJob(backend, videoUrl, false);
        const done = await waitForJob(
          backend,
          job.id,
          (j) =>
            update({
              stage: 'downloading',
              progress: j.progress,
              detail: j.stage === 'downloading' ? 'Fetching audio on your processing server' : `Preparing audio on your processing server (${j.stage})`,
              title: j.title ?? meta0.title,
            }),
          signal,
        );
        update({ stage: 'downloading', progress: null, detail: 'Bringing the audio to the browser' });
        const blob = await getJobAudio(backend, job.id, undefined, signal);
        const title = done.title ?? meta0.title;
        return await transcribeAndSave(
          ctx,
          blob,
          { title, artist: done.artist ?? meta0.artist, source: sourceOf(blob), fileName: `${title}.m4a` },
          engine2,
          undefined,
          earlier,
        );
      } catch (err) {
        return fail(ctx, err);
      }
    },

    importDemo: async () => {
      const ctx = start('Bach: Prelude in C major', 'demo', planFor('demo', undefined));
      const song = demoSong();
      return (await finish(ctx, song))!;
    },

    reanalyze: async (songId, opts) => {
      // never takes over another import
      if (importBusy(get().job)) return null;
      // a scheduled Studio save lands first (the song read below is the one on screen)
      await settleStudioSave();
      if (importBusy(get().job)) return null;
      const [song, rec] = await Promise.all([getSong(songId), getAudioRecord(songId).catch(() => undefined)]);
      const title = song?.title ?? useStudio.getState().song?.title ?? 'This song';
      const kind: SongSource['kind'] = song?.source.kind ?? 'audio';
      const ctx = start(title, kind, planFor(kind, undefined), undefined, opts.presetId, opts.transcriber, opts.pianoBlend, {
        reanalyze: { songId },
        pianoModel: opts.pianoModel,
        band: opts.bandModel,
      });
      ctx.update({ songId });
      const unmarkRun = markReanalyzing({ songId, title });
      let separate = !!opts.separate;
      /** the new analysis, once done (a storage-full card saves it without the old notes) */
      let analyzed: Awaited<ReturnType<typeof transcribeAudio>> | null = null;
      const again = (transcriber: TranscriptionEngine, pianoModel?: PianoModelId) => () =>
        get().reanalyze(songId, { ...opts, transcriber, pianoModel, pianoBlend: ctx.blend, bandModel: ctx.band });
      const commit = async (keepOther: boolean): Promise<string | null> => {
        const result = analyzed!;
        // the song as it is now (edited, renamed or given a hands video meanwhile, also while a
        // storage-full card waited for an answer; or deleted): the new notes go on that
        await settleStudioSave();
        const was = await getSong(songId);
        if (!was) throw reanalyzeFailure('deleted', `“${title}” was deleted while it was being analyzed again, so the new notes weren’t saved.`);
        const next = songFromReanalysis(was, result, Date.now());
        const label = analysisLabel(next.transcription, useSettings.getState().customDetection);
        const outcome = await commitReanalysis(next, result.posteriors, { keepOther });
        if (outcome === 'deleted') throw reanalyzeFailure('deleted', `“${title}” was deleted while it was being analyzed again, so the new notes weren’t saved.`);
        if (outcome === 'quota') {
          if (keepOther) throw reanalyzeFailure('quota', 'This browser’s storage is full. You can save the new notes without keeping the old ones (you won’t be able to go back), or cancel and keep your song as it is.', 'Not enough storage to keep the old notes');
          throw reanalyzeFailure('quota-again', 'Couldn’t save the new notes because this browser’s storage is full. Your song wasn’t changed.');
        }
        // the Studio shows the new notes if it has this song open (also after leaving the page: the store keeps it)
        const saved = (await getSong(songId)) ?? next;
        useStudio.getState().applyReanalysis(saved);
        void useLibrary.getState().refresh();
        const hard = (s: Song) => s.arrangements.hard.notes.length;
        ctx.update({
          stage: 'done',
          progress: 1,
          songId,
          finishedAt: Date.now(),
          detail: undefined,
          reanalyzeResult: {
            label,
            notes: hard(saved),
            was: hard(was),
            ...(was.tempo.source === 'manual' ? { keptTempo: was.tempo.bpm } : {}),
            keptOther: keepOther,
          },
        });
        const st = useStudio.getState();
        if (!(st.analyzeOpen && st.song?.id === songId)) {
          toast.success('New notes are ready', `“${title}” was analyzed again.`, {
            // (the Studio with the dialog open: the result, with the way back to the old notes)
            actions: [{ label: 'Open', variant: 'primary', onClick: () => appNavigate(`/studio/${encodeURIComponent(songId)}?analyze=1`) }],
            ttl: 0,
          });
        }
        return songId;
      };
      const failed = (err: unknown): null => {
        const f = failureOf(err);
        if (f) ctx.update({ reanalyze: { songId, failure: f.failure }, ...(f.title ? { errorTitle: f.title } : {}) });
        if (f?.failure === 'deleted' || f?.failure === 'missing' || f?.failure === 'quota-again') return fail(ctx, err);
        if (f?.failure === 'quota') {
          return fail(ctx, err, {
            retry: () => again(retryModel(ctx))(),
            saveWithoutOld: async (): Promise<string | null> => {
              set({ failed: null });
              ctx.update({ stage: 'saving', progress: null, detail: 'Replacing the notes', error: undefined, errorTitle: undefined, finishedAt: undefined, reanalyze: { songId } });
              try {
                return await commit(false);
              } catch (e) {
                return failed(e);
              }
            },
          });
        }
        return fail(ctx, err, { retry: () => again(retryModel(ctx))(), retryFast: withFast(ctx, again('piano-specialist', 'normal')) });
      };
      try {
        if (!song || !rec) throw reanalyzeFailure('missing', 'This browser no longer has this song’s recording (its stored data may have been cleared).');
        // the piano specialist outside Piano solo: no separation (the pipeline would ignore it)
        if (separationUnused(ctx, separate)) {
          skipSeparation(ctx);
          separate = false;
        }
        const engine = await pickEngine(separate, ctx.preset);
        if (ctx.signal.aborted) return null;
        ctx.update({ plan: planFor(kind, engine, false, ctx.blend), separation: engine });
        // the stored recording itself (not a copy), with its name and type: a large video is then decoded as a stream
        const name = rec.name || song.source.fileName || `${title}.${extFor(rec.type || rec.blob.type)}`;
        const original = new File([rec.blob], name, { type: rec.type || rec.blob.type });
        const { result } = await analyze(ctx, original, name, engine);
        if (ctx.signal.aborted) return null;
        // from here on the song is being replaced: Cancel is gone (cancel() ignores a saving re-analysis)
        ctx.update({ warnings: result.info.warnings, stage: 'saving', progress: null, detail: 'Replacing the notes' });
        analyzed = result;
        return await commit(true);
      } catch (err) {
        return failed(err);
      } finally {
        unmarkRun();
      }
    },

    cancel: () => {
      // an "Analyze again" that is writing its new notes can't be stopped any more (the commit is one
      // transaction, already under way): the run ends and says what happened
      const j = get().job;
      if (j?.reanalyze && j.stage === 'saving') return;
      get().controller?.abort();
      void current?.unpend?.();
      set({ job: null, controller: null, failed: null });
    },
    clear: () => {
      const j = get().job;
      if (j && (j.stage === 'done' || j.stage === 'error')) set({ job: null, controller: null, failed: null });
    },
  };
});

/** an import is running (not finished, failed or cancelled) */
export function importBusy(job: ImportJob | null): boolean {
  return !!job && job.stage !== 'done' && job.stage !== 'error';
}

if (typeof window !== 'undefined') {
  // A page load ends the document and the import with it. Router navigations keep the document
  // (App.tsx IsolationGate), but Back/Forward into a history entry of another document (the YouTube
  // route is its own document), a reload or closing the tab do not: ask first while an import runs.
  const onBeforeUnload = (e: BeforeUnloadEvent) => {
    e.preventDefault();
    e.returnValue = '';
  };
  let guarded = false;
  useImport.subscribe((st) => {
    const busy = importBusy(st.job);
    if (busy === guarded) return;
    guarded = busy;
    if (busy) window.addEventListener('beforeunload', onBeforeUnload);
    else window.removeEventListener('beforeunload', onBeforeUnload);
  });
  // a new version going online must not reload the page under a running import, or throw away a
  // recording that only lives in memory now (the error card's "Download recording")
  holdReload(() => {
    const st = useImport.getState();
    if (importBusy(st.job)) return 'Reload when the import has finished.';
    if (st.failed?.recording) return 'Download your recording first, then reload.';
    return null;
  });
  // keep the screen on while an import runs (a locked phone suspends the page)
  const wake = createScreenWakeLock();
  useImport.subscribe((st) => void wake.hold(importBusy(st.job)));
  crashChecks = new Promise<void>((resolve) =>
    setTimeout(() => {
      void Promise.all([
        checkCrashedSeparation((preset) => useImport.getState().setSeparatePref(preset, false, 'browser')),
        checkCrashedSpecialist(() => useImport.getState().setPianoModelChoice('normal')),
        checkCrashedBlend(() => useImport.getState().setPianoBlendPref(false)),
        checkCrashedBand(() => useImport.getState().setBandModelPref(false)),
        checkCrashedGuitar(() => useImport.getState().setGuitarPref({ model: 'normal' })),
      ])
        // (after them: a crash during "Analyze again" has said it already)
        .then(() => checkInterruptedReanalysis())
        .catch(() => undefined)
        .then(() => resolve());
    }, 0),
  );
}


/** Longest side the reader takes (src/lib/omr/homr/page.ts MAX_INPUT_SIDE). */
const HOMR_INPUT_SIDE = 4000;

/**
 * The size to decode a photo at for the reader: about the size of `gray` (the gray image the
 * corners were set on, at most 3000 px), or, for a photo that was larger than that, its own size up to
 * 4000 px (never larger than the photo itself: no scaling up). null: decode at the photo's own size.
 * `original`: the photo's upright size, when known.
 */
export function photoDecodeSize(gray: { w: number; h: number }, original: { w: number; h: number } | null): { w: number; h: number } | null {
  // gray images at the gray size limit came from a larger photo
  const big = Math.max(gray.w, gray.h) >= 2990;
  if (!big) return null;
  const side = Math.min(HOMR_INPUT_SIDE, original ? Math.max(original.w, original.h) : HOMR_INPUT_SIDE);
  const s = side / Math.max(gray.w, gray.h);
  return { w: Math.round(gray.w * s), h: Math.round(gray.h * s) };
}

/**
 * A photo decoded in color for the reader, upright per its EXIF, at photoDecodeSize; a 48 MP
 * photo is decoded straight at that size. Throws when the browser decoded a different picture shape
 * than the gray one (orientation or resize ignored): the corners would be misplaced, and the caller
 * falls back to the gray image.
 */
async function photoBitmap(blob: Blob, gray: { w: number; h: number }, original: { w: number; h: number } | null): Promise<ImageBitmap> {
  const size = photoDecodeSize(gray, original);
  const bmp = size
    ? await createImageBitmap(blob, { imageOrientation: 'from-image', resizeWidth: size.w, resizeHeight: size.h, resizeQuality: 'high' })
    : await createImageBitmap(blob, { imageOrientation: 'from-image' });
  if (Math.abs(bmp.width / bmp.height - gray.w / gray.h) > 0.02) {
    bmp.close();
    throw new Error('photo decoded differently');
  }
  return bmp;
}

/**
 * A song title from a sheet-music file name: "demo-prelude.pdf" → "Demo prelude" (file names often
 * use hyphens for spaces); names that already have spaces keep their hyphens ("Op. 28 - No. 4").
 */
export function sheetTitle(fileName: string): string {
  let t = titleFromFileName(fileName);
  if (!/\s/.test(t)) t = t.replace(/-+/g, ' ').trim() || t;
  return t.charAt(0).toUpperCase() + t.slice(1);
}

/**
 * The score import's warnings, reworded for music read from a PDF or photo: there, bar lines stop
 * matching the page because the reader made a bar longer, and the notes after it DO come later than
 * printed (for a MusicXML file the notes are exact, hence "the notes are not affected").
 */
export function readScoreWarnings(warnings: string[]): string[] {
  return warnings.map((w) => {
    const bar = /^From bar (\S+), the bar lines in the piano roll and in the sheet music view no longer match the original score/.exec(w);
    if (bar) return `From bar ${bar[1]}, the bar lines in the piano roll and in the sheet music view no longer match your page: a bar was read with too many beats. Notes after it may come later than printed.`;
    return w.replace(/;? ?the notes are not affected\.?$/i, '.').replace(/\.\.$/, '.');
  });
}

/** Timeline labels for the sheet-music reader's stages (the rest as in STAGE_LABELS). */
export const SHEET_STAGE_LABELS: Partial<Record<ImportStage, string>> = {
  validating: 'Preparing the pages',
  'loading-model': 'Loading the sheet-music reader',
  analyzing: 'Reading the music',
};

/** A stage's label in the progress timeline of this job. */
export function stageLabel(job: Pick<ImportJob, 'sheet' | 'pianoPart' | 'guitar' | 'fastSplit'>, stage: ImportStage): string {
  return (
    (job.guitar && GUITAR_STAGE_LABELS[stage]) ||
    (job.sheet && SHEET_STAGE_LABELS[stage]) ||
    (job.pianoPart && job.fastSplit && stage === 'separating' && 'Removing the singing') ||
    (job.pianoPart && PIANO_PART_STAGE_LABELS[stage]) ||
    (job.fastSplit && FAST_SPLIT_STAGE_LABELS[stage]) ||
    STAGE_LABELS[stage]
  );
}

/** Timeline labels of an import that separates with the fast split (the rest as in STAGE_LABELS). */
export const FAST_SPLIT_STAGE_LABELS: Partial<Record<ImportStage, string>> = {
  separating: 'Separating the singing',
};

/** Timeline labels of a guitar import (the rest as in STAGE_LABELS). */
export const GUITAR_STAGE_LABELS: Partial<Record<ImportStage, string>> = {
  separating: 'Removing singing, drums and bass',
  'loading-model': 'Getting the guitar model ready',
  analyzing: 'Finding the guitar notes',
  arranging: 'Building the tab',
};

/** Timeline labels of a "Remove singing and drums" import (the rest as in STAGE_LABELS). */
export const PIANO_PART_STAGE_LABELS: Partial<Record<ImportStage, string>> = {
  separating: 'Removing singing and drums',
  analyzing: 'Finding the piano notes',
};

export const STAGE_LABELS: Record<ImportStage, string> = {
  validating: 'Checking file',
  uploading: 'Uploading',
  downloading: 'Fetching audio',
  separating: 'Separating vocals & drums',
  decoding: 'Reading the audio',
  'loading-model': 'Getting the note finder ready',
  analyzing: 'Detecting notes',
  'piano-model': 'Piano model: keyboard parts and in-between notes',
  extracting: 'Extracting notes',
  arranging: 'Building arrangements',
  saving: 'Saving',
  done: 'Done',
  error: 'Failed',
};

/** A tempo kept on an interrupted import's record, when it is well formed (records are read back from storage). */
function validImportTempo(t: unknown): ImportTempo | undefined {
  if (!t || typeof t !== 'object') return undefined;
  const x = t as Partial<ImportTempo>;
  if (typeof x.bpm !== 'number' || !(x.bpm >= 20 && x.bpm <= 400)) return undefined;
  if (x.unit !== null && x.unit !== 'q' && x.unit !== 'h' && x.unit !== 'e' && x.unit !== 'q.') return undefined;
  if (x.from !== 'page' && x.from !== 'set') return undefined;
  return { bpm: x.bpm, unit: x.unit, from: x.from, ...(typeof x.text === 'string' ? { text: x.text.slice(0, 60) } : {}), ...(x.guess === true ? { guess: true } : {}) };
}
