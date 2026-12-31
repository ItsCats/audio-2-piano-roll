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
import type { GuitarNote, GuitarPart, GuitarSound, NoteHow } from './types';
import type { NoteExpression } from './transcribe/expression';
import { STANDARD_TUNING, tuningPreset } from './tuning';
import { WavWriter } from '../audio/wav';
import { assignFingering, assignFingers } from './fingering';
import { guitarToPiano } from './convert';
import { GUITAR_SAMPLE_RATE, retuneNotes, retunePlan, isIdentityPlan, runGuitarModel, type GuitarModelSlot, type RawGuitarNote } from './transcribe';
import type { TabRead } from './video';

export type GuitarInput = 'guitar' | 'mix';

export interface GuitarImportOptions {
  input: GuitarInput;
  slot: GuitarModelSlot;
  signal?: AbortSignal;
  onProgress: (e: ProgressEvent) => void;
  /** the run moves to a phase that can take the tab down (crash markers) */
  onPhase?: (phase: 'separating' | 'model') => void;
  /** the guitar's tuning (string 1 first; absent: standard) and capo (absent: none) */
  tuning?: readonly number[];
  capo?: number;
  /** the recording is a video: read the tab it shows, if any (lib/guitar/video) */
  readTab?: boolean;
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
  /** the tuning and capo the tab is in */
  tuning: number[];
  capo: number;
  /** the most common note under a standard low E the recording has, when there are clearly some (null: none) */
  lowNote: number | null;
  /** a full song's guitar on its own (WAV): what the notes were read from */
  track?: Blob;
  /** a "Guitar only" recording that sounds like a full band (bass or drums): the tab suggests "Full song" */
  band: boolean;
  /** the strings and frets come from the tab in the video: how many notes */
  fromTab?: number;
}

export const BAND_WARNING =
  'This sounds like a full song (there is bass or drums). For a song, import it again with "Full song" picked: the bass, drums and singing are taken out first, so fewer of their notes end up in the tab.';

/** share of the recording's low notes under the standard low E from which the tab suggests another tuning */
export const LOW_NOTE_SHARE = 0.04;
const NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];

/**
 * The warning for notes under a standard guitar's range, when the tab was made in standard tuning. Only
 * an Eb or a D names a tuning: measured on ten recordings played a half step down, a lower reading
 * (C, C#) came from leakage under higher notes, not from the guitar's lowest string.
 */
export function lowNoteWarning(midi: number): string {
  const name = NAMES[((midi % 12) + 12) % 12];
  const which = midi === 39 ? 'Half step down (Eb)' : midi === 38 ? 'Drop D or Whole step down (D)' : null;
  return which
    ? `Some notes sound lower than a standard guitar's low E (${name === 'Eb' ? 'an' : 'a'} ${name}). If the guitar was tuned down, import it again with the tuning set to ${which}: the frets will match and the lowest notes will be there.`
    : "Some notes sound lower than a standard guitar's low E. If the guitar was tuned down, import it again with its tuning (for example Half step down or Drop D): the frets will match and the lowest notes will be there.";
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

/** The model's notes as guitar notes (sorted, ids from 1, with fingers worked out). */
export function notesFromModel(raw: readonly RawGuitarNote[]): GuitarNote[] {
  const sorted = [...raw].sort((a, b) => a.onset - b.onset || a.string - b.string);
  const notes = sorted.map((n, i) => ({
    id: i + 1,
    midi: n.pitch,
    start: Math.round(n.onset * 1e4) / 1e4,
    dur: heardLength((n.how?.offset ?? n.offset) - n.onset, n.bend),
    // how loud it was played; without that, how sure the model was (all notes about alike)
    vel: n.how ? velocityOf(n.how.db) : Math.round((0.55 + 0.4 * Math.max(0, Math.min(1, n.score))) * 100) / 100,
    string: n.string,
    fret: n.fret,
    // how sure the model is of the fret (the "check this note" cue)
    conf: Math.round(Math.max(0, Math.min(1, n.fretConf ?? n.score)) * 100) / 100,
    ...howOf(n.how),
    ...(n.bend ? { bend: { amount: n.bend.amount, at: Math.round(n.bend.at * 1e3) / 1e3, ...(n.bend.release !== undefined ? { release: Math.round(n.bend.release * 1e3) / 1e3 } : {}) } } : {}),
  }));
  return assignFingers(notes);
}

/** A note's length (s): as heard, but never ending before its bend does. */
export function heardLength(seconds: number, bend?: { at: number; release?: number }): number {
  const least = bend ? (bend.release ?? bend.at) + 0.05 : 0.03;
  return Math.max(0.03, Math.round(Math.max(least, seconds) * 1e4) / 1e4);
}

/** What was heard of a note, as it is stored (nothing when there is nothing to say). */
export function howOf(h: NoteExpression | undefined): { how?: NoteHow } {
  if (!h || !(h.env.length || h.cents || h.legato)) return {};
  return { how: { ...(h.env.length ? { env: h.env } : {}), ...(h.cents ? { cents: h.cents } : {}), ...(h.legato ? { legato: true as const } : {}) } };
}

/** The velocity the guitar sound (synth.ts: gain 0.25 + 0.75 v²) plays at a level `db` under the loudest notes. */
export function velocityOf(db: number): number {
  const gain = 10 ** (Math.max(-12, db) / 20);
  return Math.round(Math.sqrt(Math.max(0.01, (gain - 0.25) / 0.75)) * 100) / 100;
}

/** The separated guitar as a file, its loudest peak brought up (a guitar deep in a mix comes out quiet), at most four times. */
export function monoWav(audio: Float32Array, sampleRate: number): Blob {
  let peak = 0;
  for (let i = 0; i < audio.length; i++) peak = Math.max(peak, Math.abs(audio[i]));
  const w = new WavWriter(sampleRate, 1);
  w.appendMono(audio, Math.min(4, 0.89 / Math.max(peak, 1e-4)));
  return w.finish();
}

/** What the song says after a tab was read from its video. */
export function tabReadNote(tuning: readonly number[], capo: number): string {
  const name = tuningPreset(tuning)?.name;
  if (!name) return 'The strings and frets were read from the tab in the video. The guitar sounds like it is in a special tuning, so check the tuning in the Guitar view.';
  return capo
    ? `The strings and frets were read from the tab in the video. Tuning found by listening: ${name}, with a capo on fret ${capo}.`
    : `The strings and frets were read from the tab in the video. Tuning found by listening: ${name}.`;
}
export const TAB_OTHER_SONG = 'The video shows a tab, but it doesn’t match what the guitar plays, so the notes were found by listening.';
export const TAB_NONE = 'No tab was found in the video’s picture, so the notes were found by listening.';
export const TAB_FAILED = 'The video’s picture could not be read, so the notes were found by listening.';
export const TAB_CANNOT_DECODE = 'This browser can’t open the video’s picture, so a tab shown in it could not be read. The notes were found by listening.';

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
  // a video that shows a tab: the numbers are read from the picture (the times come from the sound, below)
  let read: TabRead | null = null;
  if (opts.readTab) {
    const { readVideoTab } = await import('./video');
    const v = await readVideoTab(blob, (f) => onProgress({ stage: 'decoding', progress: f, detail: f <= 0.05 ? 'Looking for a tab in the video' : 'Reading the tab in the video' }), signal);
    read = v.read;
    if (v.why === 'cannot-decode') warnings.push(TAB_CANNOT_DECODE);
    else if (v.why === 'failed') warnings.push(TAB_FAILED);
    // (a video file with only sound in it: nothing to say)
    else if (!v.read && !v.why) warnings.push(TAB_NONE);
  }
  let separation: GuitarImportResult['separation'];
  let track: Blob | undefined;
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
        track = monoWav(audio, sep.sampleRate);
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
  // another tuning or a capo: the recording is moved into standard tuning for the model, the notes moved back
  const plan = retunePlan(opts.tuning ?? STANDARD_TUNING, opts.capo ?? 0);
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
    { transfer: true, shift: plan.shift, song: opts.input === 'mix', ...(read ? { tab: read.sheet, open: plan.tuning.map((m) => m + plan.capo), openPicked: !isIdentityPlan(plan) } : {}) },
  );
  let notes = notesFromModel(retuneNotes(res.notes, plan));
  let tuning = [...plan.tuning];
  let capo = plan.capo;
  let fromTab = 0;
  if (read) {
    const { fitIsGood, notesFromTab, tuningOf } = await import('./video');
    const fit = res.fit;
    if (fit && fitIsGood(fit)) {
      const t = tuningOf(fit.open, plan.capo);
      const got = notesFromTab(fit, read.shown, notes, duration);
      fromTab = got.fromTab;
      tuning = t.tuning;
      capo = t.capo;
      notes = placed(got.notes, tuning, capo);
      warnings.push(tabReadNote(tuning, capo));
    } else warnings.push(TAB_OTHER_SONG);
  }
  if (!notes.length) throw new Error(GUITAR_NO_NOTES);
  // a standard-tuned tab of a recording with notes under the low E: the guitar was probably tuned down
  // a bass guitar also plays under the low E: with a band, only the band tip
  const band = opts.input === 'guitar' && !!res.stats.band?.likely;
  if (band) warnings.push(BAND_WARNING);
  const low = res.stats.lowNotes;
  const lowNote = !fromTab && !band && plan.shift === 0 && !plan.capo && low && low.share >= LOW_NOTE_SHARE && low.midi !== null && opts.input === 'guitar' ? low.midi : null;
  if (lowNote !== null) warnings.push(lowNoteWarning(lowNote));
  return {
    notes,
    duration,
    modelId: res.modelId,
    input: opts.input,
    warnings,
    ...(separation ? { separation } : {}),
    ...(track ? { track } : {}),
    ms: performance.now() - t0,
    modelMs: performance.now() - tm,
    tuning,
    capo,
    lowNote,
    band,
    ...(fromTab ? { fromTab } : {}),
  };
}

/**
 * Notes in the tab's tuning: the ones the model heard where no tab was shown keep their pitch and get a
 * string and fret that fit this tuning.
 */
function placed(notes: readonly Omit<GuitarNote, 'id' | 'finger'>[], tuning: readonly number[], capo: number): GuitarNote[] {
  const right = (n: Omit<GuitarNote, 'id' | 'finger'>) => n.string <= tuning.length && tuning[n.string - 1] + capo + n.fret === n.midi;
  const all = notes.map((n) => (right(n) ? { ...n, fixed: true as const } : { ...n, fixed: undefined }));
  const at = all.every((n) => n.fixed) ? null : assignFingering(all, tuning, capo);
  const out: GuitarNote[] = [];
  all.forEach((n, i) => {
    const { fixed, ...m } = n;
    if (fixed) out.push({ ...m, id: out.length + 1 });
    else if (at?.[i]) out.push({ ...m, id: out.length + 1, string: at[i]!.string, fret: at[i]!.fret });
  });
  return assignFingers(out);
}

/** The Song for a guitar import: piano notes from the guitar notes, the guitar part in Song.guitar. */
export function songFromGuitar(r: GuitarImportResult, meta: { title: string; artist?: string; source: SongSource; slot: GuitarModelSlot; sound?: GuitarSound }): Song {
  const piano = guitarToPiano(r.notes, r.duration);
  const part: GuitarPart = {
    v: 1,
    id: newId(),
    name: 'Guitar',
    tuning: [...(r.tuning ?? STANDARD_TUNING)],
    capo: r.capo ?? 0,
    source: { kind: 'transcribed', input: r.input === 'mix' ? 'mix-other' : 'guitar', model: meta.slot, modelId: r.modelId, ...(r.fromTab ? { tab: 'video' as const } : {}) },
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
