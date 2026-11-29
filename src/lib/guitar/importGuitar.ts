/**
 * A guitar import, from a recording to a Song: the audio at 22.05 kHz mono; for a full song, SCNet's
 * "other" stem first (no singing, drums or bass: the same separation as the piano's "Remove singing and
 * drums"); then our guitar model (transcribe/) for notes with string and fret. The song's piano notes are
 * the guitar notes (hands by pitch), so the piano roll, the sheet and the exports work as for any song;
 * the guitar part itself is Song.guitar. Loaded only when a guitar import runs.
 */
import type { ProgressEvent } from '../transcription/pipeline';
import { pianoPartEmpty, separationFailureWarning } from '../transcription/pipeline';
import { MAX_DURATION_SECONDS, decodeToRate, mixToMono } from '../transcription/decode';
import { longReason, pianoPartStem, separateStems, separationSupport, type SeparationSupport } from '../separation';
import { isMemoryConstrained, pageDeviceInfo } from '../transcription/backendChoice';
import { estimateTempo } from '../music/beats';
import { buildSong } from '../songs';
import { newId } from '../storage/db';
import type { Song, SongSource, TranscriptionInfo } from '../music/types';
import type { GuitarNote, GuitarPart, GuitarSound } from './types';
import { STANDARD_TUNING } from './tuning';
import { assignFingers } from './fingering';
import { guitarToPiano } from './convert';
import { GUITAR_SAMPLE_RATE, runGuitarModel, type GuitarModelSlot, type RawGuitarNote } from './transcribe';

export type GuitarInput = 'guitar' | 'mix';

export interface GuitarImportOptions {
  input: GuitarInput;
  slot: GuitarModelSlot;
  signal?: AbortSignal;
  onProgress: (e: ProgressEvent) => void;
  /** the run moves to a phase that can take the tab down (crash markers) */
  onPhase?: (phase: 'separating' | 'model') => void;
}

export interface GuitarImportResult {
  notes: GuitarNote[];
  duration: number;
  modelId: string;
  input: GuitarInput;
  warnings: string[];
  separation?: NonNullable<TranscriptionInfo['separation']>;
  ms: number;
  /** wall time of the model stage (download, spectrogram, windows) */
  modelMs: number;
}

/**
 * Longest recording the guitar model takes on phones, tablets and other memory-constrained devices: the
 * spectrogram, the model's outputs and the decoded audio grow with the length (about 0.3 MB per second
 * of audio besides the model; docs/TRANSCRIPTION.md), and a phone's browser reloads the page when it
 * runs out. Computers take up to MAX_DURATION_SECONDS (20 minutes).
 */
export const GUITAR_CONSTRAINED_MAX_SECONDS = 10 * 60;

/**
 * Whether a full song is separated before the guitar model: not where this browser can't, nor when the
 * recording is longer than the browser separation's limit (the same check and words as the piano's,
 * transcription/pipeline.ts). Otherwise the whole recording is used, with the warning.
 */
export function separationPlan(duration: number, support: Pick<SeparationSupport, 'ok' | 'reason' | 'maxSeconds'>): { separate: boolean; warning?: string } {
  if (!support.ok) return { separate: false, warning: `The singing, drums and bass could not be removed here (${support.reason ?? 'not supported'}), so the whole song was used.` };
  if (duration > support.maxSeconds) {
    return { separate: false, warning: `${longReason(duration)} The singing, drums and bass were not removed, so some notes may come from them; a processing server with separation can handle long recordings.` };
  }
  return { separate: true };
}

export const GUITAR_EMPTY = 'Nothing was left after removing the singing, drums and bass, so no guitar notes could be found.';
export const GUITAR_NO_NOTES = 'No guitar notes were found. Is there a guitar in this recording?';

const abort = () => new DOMException('Canceled', 'AbortError');

/** The model's notes as guitar notes (sorted, ids from 1, fingers for the hand coach). */
export function notesFromModel(raw: readonly RawGuitarNote[]): GuitarNote[] {
  const sorted = [...raw].sort((a, b) => a.onset - b.onset || a.string - b.string);
  const notes = sorted.map((n, i) => ({
    id: i + 1,
    midi: n.pitch,
    start: Math.round(n.onset * 1e4) / 1e4,
    dur: Math.max(0.03, Math.round((n.offset - n.onset) * 1e4) / 1e4),
    vel: Math.round((0.55 + 0.4 * Math.max(0, Math.min(1, n.score))) * 100) / 100,
    string: n.string,
    fret: n.fret,
    // how sure the model is of the fret (the "check this note" cue)
    conf: Math.round(Math.max(0, Math.min(1, n.fretConf ?? n.score)) * 100) / 100,
  }));
  return assignFingers(notes);
}

export async function transcribeGuitar(blob: Blob, opts: GuitarImportOptions): Promise<GuitarImportResult> {
  const { signal, onProgress } = opts;
  const t0 = performance.now();
  const warnings: string[] = [];
  onProgress({ stage: 'decoding', progress: null, detail: 'Reading the audio' });
  const buf = await decodeToRate(blob, GUITAR_SAMPLE_RATE);
  if (signal?.aborted) throw abort();
  const duration = buf.duration;
  if (duration > MAX_DURATION_SECONDS) throw new Error(`This recording is ${Math.round(duration / 60)} minutes long. The limit is ${MAX_DURATION_SECONDS / 60} minutes: trim it first.`);
  if (duration > GUITAR_CONSTRAINED_MAX_SECONDS && isMemoryConstrained(pageDeviceInfo() ?? { ua: '' })) {
    throw new Error(`This recording is ${Math.round(duration / 60)} minutes long. On this device the guitar model takes up to ${GUITAR_CONSTRAINED_MAX_SECONDS / 60} minutes: trim it first, or use a computer.`);
  }
  let audio: Float32Array = mixToMono(buf);
  let separation: GuitarImportResult['separation'];
  if (opts.input === 'mix') {
    const plan = separationPlan(duration, separationSupport(duration));
    if (plan.warning) warnings.push(plan.warning);
    if (plan.separate) {
      opts.onPhase?.('separating');
      try {
        const sep = await separateStems(
          blob,
          (f, detail) => onProgress({ stage: 'separating', progress: f, detail: detail?.replace('Separating vocals & drums', 'Removing singing, drums and bass') }),
          signal,
        );
        const part = pianoPartStem(sep);
        if (pianoPartEmpty(part.audio, audio)) throw new Error(GUITAR_EMPTY);
        audio = part.audio;
        separation = { engine: sep.engine, vocals: false, singing: sep.vocalPresence.present, bassRemoved: part.bassRemoved, ms: Math.round(sep.ms), ...(sep.threads ? { threads: sep.threads } : {}) };
      } catch (err) {
        if (signal?.aborted || (err as Error)?.name === 'AbortError') throw err;
        if ((err as Error)?.message === GUITAR_EMPTY) throw err;
        const { warning } = separationFailureWarning(err, true);
        warnings.push(warning.replace('turned into notes: some notes may come from the singing', 'used: some notes may come from the singing, drums or bass'));
      }
    }
  }
  if (signal?.aborted) throw abort();
  opts.onPhase?.('model');
  const tm = performance.now();
  const res = await runGuitarModel(
    audio,
    opts.slot,
    (e) => {
      if (e.stage === 'loading-model') {
        const mb = (x?: number) => ((x ?? 0) / 1e6).toFixed(1);
        onProgress({ stage: 'loading-model', progress: e.progress, detail: e.total ? `Downloading the guitar model (${mb(e.loaded)} of ${mb(e.total)} MB)` : 'Starting the guitar model' });
      } else if (e.stage === 'features') onProgress({ stage: 'analyzing', progress: 0.1 * e.progress, detail: 'Listening to the recording' });
      else if (e.stage === 'analyzing') onProgress({ stage: 'analyzing', progress: 0.1 + 0.9 * e.progress, detail: `Finding guitar notes: part ${Math.min(e.windows ?? 1, (e.done ?? 0) + 1)} of ${e.windows ?? 1}` });
      else onProgress({ stage: 'analyzing', progress: 1, detail: 'Finding guitar notes' });
    },
    signal,
    { transfer: true },
  );
  const notes = notesFromModel(res.notes);
  if (!notes.length) throw new Error(GUITAR_NO_NOTES);
  return { notes, duration, modelId: res.modelId, input: opts.input, warnings, ...(separation ? { separation } : {}), ms: performance.now() - t0, modelMs: performance.now() - tm };
}

/** The Song for a guitar import: piano notes from the guitar notes, the guitar part in Song.guitar. */
export function songFromGuitar(r: GuitarImportResult, meta: { title: string; artist?: string; source: SongSource; slot: GuitarModelSlot; sound?: GuitarSound }): Song {
  const piano = guitarToPiano(r.notes, r.duration);
  const part: GuitarPart = {
    v: 1,
    id: newId(),
    name: 'Guitar',
    tuning: [...STANDARD_TUNING],
    capo: 0,
    source: { kind: 'transcribed', input: r.input === 'mix' ? 'mix-other' : 'guitar', model: meta.slot, modelId: r.modelId },
    estimated: true,
    notes: r.notes,
    ...(meta.sound ? { sound: meta.sound } : {}),
    createdAt: Date.now(),
  };
  const song = buildSong({
    title: meta.title,
    artist: meta.artist,
    source: meta.source,
    notes: piano,
    pedal: [],
    tempo: estimateTempo(piano, r.duration),
    duration: r.duration,
    // an existing method value, so older app versions open these songs like any audio song (the guitar
    // details are in Song.guitar); no backend: the Notes tab doesn't name a piano engine for them
    transcription: { method: 'basic-pitch', estimated: true, warnings: r.warnings, processingMs: Math.round(r.ms), ...(r.separation ? { separation: r.separation } : {}) },
    hasAudio: true,
    hasPosteriors: false,
    autoPedal: false,
  });
  song.guitar = { v: 1, parts: [part] };
  return song;
}
