/**
 * Main-thread orchestration of the audio → notes pipeline:
 *   validate → decode/resample (22.05 kHz mono)
 *   → [optional source separation (SCNet, in the browser or stems from the processing server)]
 *   → neural pitch/onset estimation in a worker → note extraction → cleanup → hands
 *   → tempo/beat tracking → key detection.
 *
 * With separation the accompaniment stem (bass + other: no drums, no vocals) is transcribed with
 * the user's detection parameters; when the vocal stem holds no singing it is added back in
 * (addVocalsInto: the mix minus the drums). The drums stem is reduced to an onset envelope
 * (separation/dsp.ts) that is stored with the posteriors for a drum-hit false-note filter
 * (music/cleanup.ts suppressDrumHits; measured, currently off: see DrumHitRule).
 * When the vocal stem actually contains singing, the vocal stem is transcribed with
 * VOCAL_EXTRACTION and reduced to a single melody line (music/melody.ts) that goes on the right
 * hand (role 'melody').
 *
 * Engine 'piano-specialist' (solo piano, opt-in): decode at 16 kHz → the ByteDance piano
 * transcription model (lib/pianoSpecialist, in its own worker) → its regression post-processor
 * (pianoSpecialist/postprocess.ts) → hands → tempo/beats → key. None of the Basic Pitch cleanup
 * (see specialistNotes).
 *
 * "Remove singing and drums" (TranscribeOptions.pianoPart, the "Piano solo" preset with separation;
 * either engine): separate, then transcribe only SCNet's "other" stem (separation/index.ts
 * pianoPartStem: no vocals, drums or bass). No vocal pass, no melody line, nothing added back. The
 * piano model gets the stem resampled 22.05 → 16 kHz after the separation worker has ended (the two
 * models never hold their memory at the same time).
 */
import type { ExtractionParams, KeyInfo, Note, PedalRange, PianoBlendInfo, TempoInfo, TranscriptionInfo } from '../music/types';
import { BP_FPS, BP_MIDI_OFFSET, BP_N_PITCHES, BP_SAMPLE_RATE, frameToTime, timeToFrame } from './constants';
import type { NoteExtractionOptions, RawNoteEvent } from './noteExtraction';
import type { TranscriptionStage, WorkerRequest, WorkerResponse } from './workerProtocol';
import { analyzeLevel, decodeToRate, mixToMono, resampleToAsync } from './decode';
import { BASS_FOLD, DRUM_HIT_RULE, RESTRIKE, TAIL_GATE, mergeContinuations, mergeFragments, newNoteId, removeShortQuiet, removeTailGhosts, sortNotes, suppressDrumHits, suppressHarmonics, foldBassRestrikes } from '../music/cleanup';
import { assignHands } from '../music/hands';
import { pianoHands } from '../music/handTrack';
import { asPlayed } from '../music/noteLength';
import { estimateTempo } from '../music/beats';
import { c1Tempo } from '../music/c1Beats';
import { openingKey } from '../music/theory';
import { addExtraLead, recoverLead, type LeadRecoveryOptions } from '../music/leadRecovery';
import { PIANO_BLEND, blendFills, blendRestrikes, blendLeadCandidates, octaveFixes, packSpecNotes, prepareSpecialist, riffPassages, specNotesFromOutputs, unpackSpecNotes, type BlendEvidence, type SpecNote } from '../music/pianoBlend';
import { extractMelodyLine, instrumentLine, mergeMelody, tuneCandidates } from '../music/melody';
import { sustainTuneLine } from '../music/sustain';
import type { StoredPosteriors } from './posteriors';
import { BASS_BAND_PITCHES, BASS_LINE, bassBand, decodeBassLine, mergeBassLine, type BassPosteriors } from './bassLine';
import { gapCue, pitchContinues, pitchHeldEnd, pitchSupport, storedPitch, type StoredPitch } from './stemPitch';
import { isMemoryConstrained, pageDeviceInfo } from './backendChoice';
import { BROWSER_SEPARATION_MAX_SECONDS, DRUM_ENV_FPS, PIANO_PART_OLD_SERVER, longReason, pianoPartStem, separateFast, separateStems, separationSupport, spleeterSupport, stemsFromBlobs, type SeparationResult } from '../separation';
import { regressionToNotes, type RegressionOutputs } from '../pianoSpecialist/postprocess';
import { MODELS, type ModelKey, type PianoModelId } from '../pianoSpecialist/models';
import { watchWorker } from '../newVersion';
// (protocol.ts is pure: the specialist's runtime itself is only loaded when it is used)

/**
 * Which model turns the audio into notes: Spotify's Basic Pitch (default, any recording) or the
 * piano specialist (Kong et al. 2021; solo piano only, slower, downloads its model once).
 */
export type TranscriptionEngine = 'basic-pitch' | 'piano-specialist';

/** Sample rate the piano specialist's model takes. */
export const SPECIALIST_SAMPLE_RATE = 16000;

/**
 * Piano register curve: the top and bottom octaves get lower thresholds (Basic Pitch's posteriors
 * are weaker there), shorter minimum notes at the top. Recovers C6 recall .22 -> .41 and C7
 * .06 -> .24 on MAESTRO at unchanged precision.
 */
const PIANO_REGISTER: NonNullable<ExtractionParams['register']> = { lowMidi: 48, lowFrame: 0.5, lowOnset: 0.6, highMidi: 76, highFrame: 0.3, highMinFrames: 0.4 };

/**
 * The "Full song" preset's lead-line recovery pass (music/leadRecovery.ts): Sensitive-like
 * thresholds in the lead's register, on the same posteriors; its notes are only candidates, kept
 * where the instruments' tune line goes through them. The melodia trick stays on (a held lead note
 * whose onset is soft never starts an event without it: Sensitive's largest loss on the solo).
 *
 * Measured on band-instrumental-1 against an estimated lead reference (a vote of Melodia, pYIN,
 * CREPE and a multi-instrument transcriber; no human transcription exists), Hard, lead-note onset
 * recall at the exact pitch (±80 ms), offline on the stored posteriors, without → with the pass:
 *   full mix        solo 20 → 71 %, ending 49 → 71 %, whole song 42 → 63 %; 1556 → 1801 notes
 *   separated       solo 39 → 80 %, ending 60 → 69 %, whole song 47 → 63 %; 1676 → 1887 notes
 *   ("Sensitive" for comparison: solo 64 / 82 %, whole song 57 / 64 %, 2122 / 2172 notes)
 * Notes matching no lead note +0.5 / s (Sensitive +1.9 / s). Swept (frame 0.2-0.35, 40-70 ms,
 * register curve on/off, melodia on/off, lowest pitch 55-72, activation floor 0-0.35, density cap
 * 1-100 / s): frame 0.2 recovers less (longer events merge into the main notes), the density cap
 * binds below ~2.5 / s on the solo. The recovered notes are Hard-only (role 'lead'; see
 * accompFromRaw).
 *
 * Caveat: these settings were chosen on the same song and the same estimated reference they are
 * scored against (no second instrumental with a lead reference was available). Against references
 * that share nothing with the tuning (pYIN on a Demucs 'other' stem alone; the top line of a
 * multi-instrument transcriber) the whole-song gain is about half as large (+10..+14 points); the
 * solo gain holds (pYIN 38 -> 74 %); the 0:30-0:38 gain is not confirmed.
 *
 * The pass is read at run time (leadPassParams), not stored with a song, so re-detection always
 * uses the current settings.
 */
export const LEAD_PASS: Omit<ExtractionParams, 'leadPass'> = {
  onsetThreshold: 0.5,
  frameThreshold: 0.3,
  minNoteMs: 50,
  minMidi: 60,
  maxMidi: 100,
  melodiaTrick: true,
  suppressHarmonics: false,
  inferOnsets: true,
  continuationOnset: 0.5,
  register: { lowMidi: 21, highMidi: 76, highFrame: 0.3, highMinFrames: 0.4 },
};

/**
 * Detection presets. "piano" and "sensitive" were tuned on 5 MAESTRO pieces with exact MIDI
 * (tests/accuracy/sweep_extraction.mjs), with Liszt held out and the synthetic e2e gate enforced
 * (tests/e2e); the register curve recovers the top and bottom octaves. The melodia trick
 * (designed for voice-like continuous pitch) and a low frame threshold mostly add re-detections of
 * ringing piano strings, so they are off/raised for "piano". Onset F1@50 (mean of 5 pieces):
 * piano 0.824 -> 0.836, sensitive 0.794 -> 0.824 vs the previous values.
 */
export const EXTRACTION_PRESETS: Record<'piano' | 'mix' | 'sensitive', ExtractionParams> = {
  piano: {
    onsetThreshold: 0.55,
    frameThreshold: 0.4,
    minNoteMs: 60,
    minMidi: 21,
    maxMidi: 108,
    melodiaTrick: false,
    suppressHarmonics: true,
    inferOnsets: false,
    continuationOnset: 0.7,
    register: PIANO_REGISTER,
  },
  mix: {
    onsetThreshold: 0.5,
    frameThreshold: 0.35,
    minNoteMs: 100,
    minMidi: 28,
    maxMidi: 100,
    melodiaTrick: true,
    suppressHarmonics: true,
    inferOnsets: true,
    continuationOnset: 0.6,
    leadPass: true,
  },
  sensitive: {
    onsetThreshold: 0.55,
    frameThreshold: 0.25,
    minNoteMs: 50,
    minMidi: 21,
    maxMidi: 108,
    melodiaTrick: false,
    suppressHarmonics: true,
    inferOnsets: true,
    continuationOnset: 0.5,
    register: PIANO_REGISTER,
  },
};

/**
 * Detection parameters for the separated VOCAL stem (not a user preset). A sung line is
 * continuous pitch with soft, legato attacks, so the melodia trick and inferred onsets are on;
 * same-pitch re-detections inside held notes are folded (continuationOnset) and harmonics
 * suppressed. The range covers bass to soprano; extractMelodyLine() narrows it further.
 * Tuned on SCNet vocal stems of 5 songs against pitch-tracked vocal references (melody line raw
 * pitch accuracy 0.50 → 0.54 vs frameThreshold 0.3 / minNoteMs 80; lower frame thresholds add
 * more false voicing than they recover).
 */
export const VOCAL_EXTRACTION: ExtractionParams = {
  onsetThreshold: 0.4,
  frameThreshold: 0.25,
  minNoteMs: 50,
  minMidi: 36,
  maxMidi: 88,
  melodiaTrick: true,
  suppressHarmonics: true,
  inferOnsets: true,
  continuationOnset: 0.5,
  // the chopped-note join costs the sung line a little (5 songs: line raw pitch accuracy
  // 0.561 → 0.559, vocal-5 0.462 → 0.454); it runs on the accompaniment only
  joinRepeats: false,
  // the ghost-note gate (music/cleanup.ts TAIL_GATE) also removed quiet bleed notes from the vocal
  // stem while nobody sings (vocal-1: 8 of 327 line notes, the line's voicing-counted accuracy
  // 0.686 → 0.709), but those stretches then became instrumental gaps that Easy fills with the
  // instruments' tune (Easy voicing-counted accuracy vs the singer 0.518 → 0.474): off here
  tailGate: false,
};

/** Fewer melody notes than this over a whole song: treat the vocal stem as noise, not a melody. */
const MIN_MELODY_NOTES = 8;

/**
 * Systematic delay between a piano hammer strike and the model's onset frame. Measured on MAESTRO:
 * Basic Pitch onset frames already align with the hammer strike to within 1 ms (median bias
 * +0.4 ms at 0; it was -6.5 ms at the earlier 0.007).
 */
const ONSET_LATENCY = 0;

export interface ProgressEvent {
  stage: TranscriptionStage;
  /** 0..1 progress within the stage, or null when the stage has no measurable progress. */
  progress: number | null;
  detail?: string;
}

export interface TranscriptionResult {
  notes: Note[];
  duration: number;
  tempo: TempoInfo;
  key?: KeyInfo;
  /**
   * Posteriors of the audio the main notes came from (the accompaniment stem when separated),
   * plus the drum onset envelope when separated in the browser. Absent for the piano specialist
   * (its outputs are not Basic Pitch posteriors, so they cannot be re-detected from).
   */
  posteriors?: StoredPosteriors;
  /**
   * The sustain pedal heard in the recording, set by the piano specialist only: its notes are
   * "as played" (music/noteLength.ts asPlayed: a note ends when its key is let go) and this pedal
   * carries the rest of their sound. Absent for Basic Pitch results.
   */
  pedal?: PedalRange[];
  info: TranscriptionInfo;
  /**
   * Set when separation was asked for but did not run: 'memory' (it ran out of memory, or the
   * worker died, which on a big song almost always means the same), 'error' (anything else),
   * 'too-long' (the recording is longer than this device should separate in the browser).
   */
  separationFailure?: 'memory' | 'error' | 'too-long';
}

/** The separator for "Full song" with the band model: 'fast' = Spleeter 2-stem, 'best' = SCNet (TranscribeOptions.splitter). */
export type Splitter = 'fast' | 'best';

/**
 * Whether an import's separation uses the fast split (Spleeter): asked for, in the browser, for the piano part
 * ("Piano solo") or for Full song with the band model.
 */
export function usesFastSplit(opts: Pick<TranscribeOptions, 'splitter' | 'bandModel' | 'pianoPart' | 'stems' | 'engine'>): boolean {
  if (opts.splitter !== 'fast' || opts.stems) return false;
  return !!opts.pianoPart || (!!opts.bandModel && opts.engine !== 'piano-specialist');
}

export interface TranscribeOptions {
  /**
   * The barline model sets beat 1, the beats per bar and (where it clearly hears them better) the
   * beats of the tracked tempo (sheet/barnet/transcribed.ts). Default on; false: the tracker alone.
   */
  modelBars?: boolean;
  /** Separate vocals and drums in the browser (SCNet, or the fast split: `splitter`) before transcribing. */
  separate?: boolean;
  /**
   * Which separator `separate` uses in the browser for "Full song" with the band model (`bandModel`): 'fast'
   * (Spleeter 2-stem: vocals and everything else, ~15-25x faster and ~4x less memory) or 'best' (SCNet, the
   * default). Everything that needs four stems uses SCNet whatever this says ("Remove singing and drums", the
   * bass line and the piano-model blend of the older Full song method).
   */
  splitter?: Splitter;
  /**
   * Stems that were already separated (processing server); used instead of `separate`.
   * `serverMs`: the server's separation time, when it reported one. `other`: the "other" stem alone
   * (servers reporting `features.otherStem`), used by `pianoPart`.
   */
  stems?: { vocals: Blob; accomp: Blob; other?: Blob; serverMs?: number };
  /**
   * "Remove singing and drums" (the "Piano solo" preset with separation, either engine): transcribe
   * only the separated piano part (pianoPartStem), with no sung melody line and nothing added back.
   * Only used together with `separate`, `stems` or `separation`.
   */
  pianoPart?: boolean;
  /**
   * An in-page separation result of this same audio (tests, accuracy harness); used instead of
   * both. Not consumed: its arrays are copied, so the same result can be passed to several calls.
   */
  separation?: SeparationResult;
  /**
   * Transcription model (default 'basic-pitch'). 'piano-specialist' ignores the separation
   * options (it is for solo piano) and returns no posteriors.
   */
  engine?: TranscriptionEngine;
  /**
   * "Full song + piano model": run the piano model on the separated other stem and blend its notes in
   * (music/pianoBlend.ts). Only used where pianoBlendRuns allows it (in-browser separation with a bass
   * stem, the stem passes running, no sung line); a failure falls back to the standard result.
   */
  pianoBlend?: boolean;
  /** the piano model's file, instead of the shipped pieces (tests) */
  pianoModelUrl?: string;
  /**
   * "Full song" with the band model (pianoSpecialist/models.ts BAND_MODEL): the instruments' notes come from
   * the band model (on the separated accompaniment, or the whole recording when it was not separated) instead
   * of Basic Pitch; the sung line is found and merged on top as before. No posteriors are stored (re-detection
   * is not offered). A failure falls back to the Basic Pitch Full song result. Ignored with `pianoPart` and
   * engine 'piano-specialist'; replaces `pianoBlend`.
   */
  bandModel?: boolean;
  /** the band model's file, instead of the shipped one (tests) */
  bandModelUrl?: string;
  /**
   * With `bandModel`: the band cover model makes the cover (pianoSpecialist/models.ts COVER_MODEL, on the whole
   * recording; its notes are the cover and its beat outputs the bar lines). Default on; false: the older band
   * model's notes, arranged by Cover v2 (tests, measurements). A failure falls back to the older band model.
   */
  coverModel?: boolean;
  /** the band cover model's file, instead of the shipped one (tests) */
  coverModelUrl?: string;
  /**
   * Which piano solo model engine 'piano-specialist' runs (pianoSpecialist/models.ts): 'fast', 'normal' (small
   * students of the high-accuracy model) or 'high' (default). The "Full song + piano model" blend always uses 'high'.
   */
  pianoModel?: PianoModelId;
  /**
   * The piano model's notes of this same audio from an earlier run (the accuracy harness's cache:
   * tuning runs do not run the model again); used instead of running it.
   */
  specialistNotes?: SpecNote[];
  /**
   * 'piano-blend': right before the piano model starts (the import moves its crash marker there);
   * 'piano-blend-skipped': the blend was asked for but does not run for this song (a sung line, too
   * long, no separated stems; a warning says why);
   * 'piano-model': `pianoPart` with the piano model: separation is over and the model starts next;
   * 'band-model': `bandModel`: separation (and the sung line) are done and the band model starts next;
   * 'band-model-done': it finished or failed (a failure: the Basic Pitch passes follow)
   */
  onPhase?: (phase: 'piano-blend' | 'piano-blend-skipped' | 'piano-model' | 'band-model' | 'band-model-done') => void;
}

/**
 * Tempo of a transcription: beats from the cleaned accompaniment notes (before the melody is merged
 * in and before lead-line recovery), because vocal onsets are rhythmically loose and the recovered
 * lead notes would move the beat grid Easy and Medium are quantised to. Shared by import and re-detection so the two
 * cannot drift apart.
 */
function transcriptionTempo(accomp: Note[], merged: Note[], duration: number): TempoInfo {
  return estimateTempo(accomp.length ? accomp : merged, duration);
}

/** The beats and bars heard in a piano recording (sheet/beatthis); null when they can't be found or the song isn't one. */
async function heardBars(blob: Blob, result: TranscriptionResult, signal: AbortSignal | undefined): Promise<TempoInfo | null> {
  if (result.info.method !== 'piano-specialist') return null;
  try {
    const { heardTempo } = await import('../sheet/beatthis');
    return await heardTempo(blob, result.notes, result.duration, signal);
  } catch (err) {
    if (signal?.aborted || (err as Error)?.name === 'AbortError') throw aborted();
    console.warn('[transcription] beat model failed; the beats come from the notes', err);
    return null;
  }
}

/**
 * The tracked tempo with the barline model's bars (where beat 1 is, beats per bar, the beats where the
 * model clearly hears them better), from the transcription's notes. Applied by import and
 * re-detection alike, before the levels are made, so the piano roll's bar lines, the levels and the
 * sheet agree. Any failure keeps the tracked tempo.
 */
async function withModelBars(tempo: TempoInfo, notes: Note[], duration: number, signal: AbortSignal | undefined): Promise<TempoInfo> {
  try {
    const { withModelBars: refine } = await import('../sheet/barnet/transcribed');
    return await refine(tempo, notes, duration, signal);
  } catch (err) {
    if (signal?.aborted || (err as Error)?.name === 'AbortError') throw aborted();
    return tempo;
  }
}

/** Errors that mean the browser ran out of memory (onnxruntime, Emscripten, V8), or a worker that died without a message. */
const MEMORY_ERROR = /bad_alloc|out of memory|\bOOM\b|allocation failed|could not allocate|ERROR_CODE: 6\b|RangeError|WebAssembly\.Memory|worker failed/i;

/**
 * The warning for a separation that failed (memory errors get advice instead of the raw engine message).
 * `pianoPart`: worded for "Remove singing and drums".
 */
export function separationFailureWarning(err: unknown, pianoPart = false): { kind: 'memory' | 'error'; warning: string } {
  const e = err as Error | undefined;
  const raw = `${e?.name ?? ''} ${e?.message ?? String(err)}`.trim();
  if (pianoPart) {
    const memory = MEMORY_ERROR.test(raw);
    const why = memory ? 'out of memory' : (e?.message ?? String(err));
    return {
      kind: memory ? 'memory' : 'error',
      warning:
        `The singing could not be removed (${why}), so the whole recording was turned into notes: some notes may come from the singing.` +
        (memory ? ' Close other tabs and try again, or use a processing server with separation (Settings → Processing server).' : ''),
    };
  }
  if (MEMORY_ERROR.test(raw)) {
    const detail = (e?.message ?? String(err)).replace(/\s+/g, ' ').slice(0, 80);
    return {
      kind: 'memory',
      warning:
        'Separating vocals & drums ran out of memory on this device, so the full mix was transcribed and the right hand does not follow the singer. ' +
        `Close other tabs and try again, or use a processing server with separation (Settings → Processing server). (${detail})`,
    };
  }
  return { kind: 'error', warning: `Separating vocals and drums failed (${e?.message ?? err}); the full mix was transcribed instead.` };
}

export function toWorkerOptions(p: ExtractionParams): NoteExtractionOptions {
  return {
    onsetThreshold: p.onsetThreshold,
    frameThreshold: p.frameThreshold,
    minNoteFrames: Math.max(1, Math.round((p.minNoteMs / 1000) * BP_FPS)),
    inferOnsets: p.inferOnsets ?? true,
    melodiaTrick: p.melodiaTrick,
    energyTolerance: 11,
    minMidi: p.minMidi,
    maxMidi: p.maxMidi,
    ...(p.register ? { register: p.register } : {}),
    ...(p.joinRepeats === false ? { joinRepeats: null } : {}),
  };
}

type WithoutJob<T> = T extends unknown ? Omit<T, 'jobId'> : never;

class TranscriberClient {
  private worker: Worker | null = null;
  private jobSeq = 1;
  private handlers = new Map<number, (msg: WorkerResponse) => void>();

  private getWorker(): Worker {
    if (!this.worker) {
      this.worker = watchWorker(new Worker(new URL('./inference.worker.ts', import.meta.url), { type: 'module' }));
      this.worker.onmessage = (ev: MessageEvent<WorkerResponse>) => this.handlers.get(ev.data.jobId)?.(ev.data);
      this.worker.onerror = (ev) => {
        const err: WorkerResponse = { type: 'error', jobId: -1, message: ev.message || 'Transcription worker crashed' };
        for (const [id, h] of this.handlers) h({ ...err, jobId: id });
        // a crashed worker (e.g. out of memory) is not reused: the next job starts a fresh one
        this.worker?.terminate();
        this.worker = null;
      };
    }
    return this.worker;
  }

  /**
   * Stop the worker when no job is running. Its WebAssembly memory (~110 MB once Basic Pitch has run)
   * can only grow, never shrink: on phones it would otherwise sit under the Studio's piano samples.
   * The next job starts a fresh worker (re-extraction needs no model; an import reloads it).
   */
  releaseIfIdle(): boolean {
    if (!this.worker || this.handlers.size) return false;
    this.worker.terminate();
    this.worker = null;
    return true;
  }

  run<T extends WorkerResponse['type']>(
    req: WithoutJob<Extract<WorkerRequest, { type: 'transcribe' | 'extract' }>>,
    transfer: Transferable[],
    onProgress: (e: ProgressEvent & { backend?: string }) => void,
    signal?: AbortSignal,
    expect?: T,
  ): Promise<Extract<WorkerResponse, { type: T }>> {
    const worker = this.getWorker();
    const jobId = this.jobSeq++;
    return new Promise((resolve, reject) => {
      const onAbort = () => {
        worker.postMessage({ type: 'cancel', jobId } satisfies WorkerRequest);
        this.handlers.delete(jobId);
        reject(new DOMException('Transcription canceled', 'AbortError'));
      };
      if (signal?.aborted) return onAbort();
      signal?.addEventListener('abort', onAbort, { once: true });
      this.handlers.set(jobId, (msg) => {
        if (msg.type === 'progress') {
          onProgress({ stage: msg.stage, progress: msg.progress, backend: msg.backend });
          return;
        }
        this.handlers.delete(jobId);
        signal?.removeEventListener('abort', onAbort);
        if (msg.type === 'error') {
          // a failed job may have left the worker broken (a lost WebGL context, a WebAssembly abort):
          // the next job starts a fresh one
          if (msg.message !== 'cancelled' && this.worker === worker && !this.handlers.size) {
            worker.terminate();
            this.worker = null;
          }
          reject(new Error(msg.message));
        } else if (!expect || msg.type === expect) resolve(msg as Extract<WorkerResponse, { type: T }>);
      });
      worker.postMessage({ ...req, jobId } as WorkerRequest, transfer);
    });
  }
}

export const transcriber = new TranscriberClient();

function modelUrl(): string {
  return new URL(`${import.meta.env.BASE_URL}models/basic-pitch/model.json`, location.href).href;
}

/**
 * Model evidence beyond the note events that cleanNotes() can use. All optional: without it the
 * corresponding tests are skipped (older stored songs, unit tests).
 */
export interface CleanContext {
  /** frame posteriors the events were extracted from (nFrames x 88; 8-bit stored or float) */
  frames?: Uint8Array | Float32Array;
  /** onset posteriors of the same model run (same layout as `frames`): lead recovery's attack test */
  onsets?: Uint8Array | Float32Array;
  nFrames?: number;
  /** onset strength of the separated drums stem (8-bit, DRUM_ENV_FPS): drops drum-hit false low notes */
  drums?: Uint8Array;
  /**
   * Posteriors of the separated bass stem's own pass (browser separation, bass stem not silent):
   * the low notes it explains are replaced by one bass line (transcription/bassLine.ts).
   */
  bass?: BassPosteriors;
  /** pitch track of the lead-bearing stem (separated songs): the tune cue (transcription/stemPitch.ts) */
  leadPitch?: StoredPitch;
  /** the song was separated (any engine): with no sung line, LEAD_EVERY_LEVEL applies */
  separated?: boolean;
  /**
   * The piano model's notes on the other stem ("Full song + piano model", music/pianoBlend.ts):
   * blended in by accompFromRaw (separated, no sung line, "Full song" preset).
   */
  specialist?: SpecNote[];
}

/**
 * Separated (CleanContext.separated) with no sung line: the recovered lead notes are the
 * instruments' tune for every level, not Hard-only (see accompFromRaw).
 */
export const LEAD_EVERY_LEVEL = { instrumental: true };

/**
 * Run the pitch tracker on the other stem (browser separation of an instrumental, "Full song"
 * preset): the track holds tune notes and closes short gaps in the tune line (music/sustain.ts).
 * Using it to pick the tune line or to move its octave slips did not hold up on the Slakh band set
 * (CREPE-tiny on the mixed stem follows the loudest pitched part, and often reports the octave below).
 */
export const STEM_PITCH = { track: true };

/**
 * The bass stem's own pass and the stem pitch track are extra full-length passes: skipped on
 * memory-constrained devices (phones, tablets, small-memory machines) and above this length.
 */
export const EXTRA_STEM_PASS_MAX_SECONDS = BROWSER_SEPARATION_MAX_SECONDS;

/** Whether the optional stem passes (bass line, stem pitch track) run for a `duration` s import here. */
export function extraStemPasses(params: ExtractionParams, duration: number, constrained: boolean): boolean {
  return !!params.leadPass && !constrained && duration <= EXTRA_STEM_PASS_MAX_SECONDS;
}

/** Strongest drum onset (8-bit) of an envelope at DRUM_ENV_FPS in [t0, t1] seconds. */
export function drumOnsetMax(drums: Uint8Array, t0: number, t1: number): number {
  const a = Math.max(0, Math.round(t0 * DRUM_ENV_FPS));
  const b = Math.min(drums.length - 1, Math.round(t1 * DRUM_ENV_FPS));
  let m = 0;
  for (let i = a; i <= b; i++) if (drums[i] > m) m = drums[i];
  return m;
}

/**
 * Rise of the frame activation of `midi` at `startFrame`: peak over the next 4 frames minus the
 * minimum over the 3 frames before (≈ 35-45 ms each side). Large for a re-struck note, ~0 for a
 * model re-detection inside a ringing note (see music/cleanup.ts RestrikeRule).
 */
export function frameRise(frames: Uint8Array | Float32Array, nFrames: number, startFrame: number, midi: number): number {
  const f = midi - BP_MIDI_OFFSET;
  if (f < 0 || f >= BP_N_PITCHES) return 0;
  const scale = frames instanceof Uint8Array ? 1 / 255 : 1;
  let dip = Infinity;
  for (let t = startFrame - 3; t <= startFrame; t++) dip = Math.min(dip, t >= 0 && t < nFrames ? frames[t * BP_N_PITCHES + f] : 0);
  let peak = 0;
  for (let t = startFrame; t <= Math.min(nFrames - 1, startFrame + 4); t++) peak = Math.max(peak, frames[t * BP_N_PITCHES + f]);
  return Math.max(0, peak - dip) * scale;
}

/**
 * Frame evidence of a cleaned note: mean activation of its pitch over the note, and the
 * strongest neighbouring-semitone (±1, ±2) activation over its first 3 frames relative to its own
 * there (a broadband drum thump lights a cluster of low pitches; a bass note lights one).
 */
export function noteActivation(frames: Uint8Array | Float32Array, nFrames: number, n: Note): { mean: number; spread: number } {
  const f = n.midi - BP_MIDI_OFFSET;
  if (f < 0 || f >= BP_N_PITCHES || nFrames < 1) return { mean: 0, spread: 0 };
  const P = BP_N_PITCHES;
  const s0 = Math.min(nFrames - 1, timeToFrame(n.start));
  const s1 = Math.min(nFrames - 1, Math.max(s0, timeToFrame(n.start + n.dur)));
  let sum = 0;
  for (let t = s0; t <= s1; t++) sum += frames[t * P + f];
  let own = 0;
  let nb = 0;
  const e = Math.min(nFrames - 1, s0 + 2);
  for (let t = s0; t <= e; t++) {
    own += frames[t * P + f];
    for (const d of [-2, -1, 1, 2]) if (f + d >= 0 && f + d < P) nb = Math.max(nb, frames[t * P + f + d]);
  }
  own /= e - s0 + 1;
  const scale = frames instanceof Uint8Array ? 1 / 255 : 1;
  return { mean: (sum / (s1 - s0 + 1)) * scale, spread: own > 0 ? nb / own : nb > 0 ? Infinity : 0 };
}

/**
 * Strongest onset posterior of a note's pitch from 2 frames before to 5 frames after its start
 * (≈ -25..+60 ms): how clearly the model heard a new attack there.
 */
export function onsetPeak(onsets: Uint8Array | Float32Array, nFrames: number, n: Note): number {
  const f = n.midi - BP_MIDI_OFFSET;
  if (f < 0 || f >= BP_N_PITCHES || nFrames < 1) return 0;
  const s0 = Math.min(nFrames - 1, timeToFrame(n.start));
  let m = 0;
  for (let t = Math.max(0, s0 - 2); t <= Math.min(nFrames - 1, s0 + 5); t++) m = Math.max(m, onsets[t * BP_N_PITCHES + f]);
  return onsets instanceof Uint8Array ? m / 255 : m;
}

/** Posterior thresholds of heldEnd (music/sustain.ts): the "off" level and a new attack's onset. */
export const HOLD = { low: 0.2, restrike: 0.75 };

/**
 * End (s) of a note held while its pitch's frame posterior (median of 5 frames) stays at `low` or
 * above, scanning from its detected end to at most `limit`; a new attack of the pitch (onset
 * posterior at `restrike` or above, past the first 2 frames) stops it. The note's own end when it
 * is not held.
 */
export function heldEnd(
  frames: Uint8Array | Float32Array,
  onsets: Uint8Array | Float32Array | undefined,
  nFrames: number,
  n: Note,
  limit: number,
  rule = HOLD,
): number {
  const f = n.midi - BP_MIDI_OFFSET;
  const end = n.start + n.dur;
  if (f < 0 || f >= BP_N_PITCHES || nFrames < 1) return end;
  const P = BP_N_PITCHES;
  const fs = frames instanceof Uint8Array ? 255 : 1;
  const os = onsets instanceof Uint8Array ? 255 : 1;
  const low = rule.low * fs;
  const at = (t: number) => frames[Math.max(0, Math.min(nFrames - 1, t)) * P + f];
  const med = (t: number) => {
    const w = [at(t - 2), at(t - 1), at(t), at(t + 1), at(t + 2)].sort((a, b) => a - b);
    return w[2];
  };
  const t0 = Math.min(nFrames - 1, timeToFrame(end + ONSET_LATENCY));
  const tMax = Math.min(nFrames - 1, timeToFrame(limit + ONSET_LATENCY));
  let t = t0;
  while (t < tMax && med(t) >= low && !(onsets && t > t0 + 2 && onsets[t * P + f] >= rule.restrike * os)) t++;
  return t > t0 ? Math.min(limit, frameToTime(t) - ONSET_LATENCY) : end;
}

/**
 * The lead-recovery pass of detection parameters with ExtractionParams.leadPass set: LEAD_PASS,
 * unless the main pass is already at least as sensitive (frame threshold and minimum note length
 * at or below the pass's: then it would find nothing the main pass does not).
 */
export function leadPassParams(p: ExtractionParams): Omit<ExtractionParams, 'leadPass'> | undefined {
  if (!p.leadPass) return undefined;
  if (p.frameThreshold <= LEAD_PASS.frameThreshold && p.minNoteMs <= LEAD_PASS.minNoteMs) return undefined;
  return LEAD_PASS;
}

/** The worker options of the lead-recovery pass (leadPassParams), if there is one. */
export function leadWorkerOptions(p: ExtractionParams): NoteExtractionOptions | undefined {
  const lp = leadPassParams(p);
  return lp ? toWorkerOptions(lp) : undefined;
}

/** `v` with object keys sorted (for comparing stored detection parameters). */
export const canonical = (v: unknown): unknown =>
  Array.isArray(v)
    ? v.map(canonical)
    : v && typeof v === 'object'
      ? Object.fromEntries(Object.keys(v as object).sort().map((k) => [k, canonical((v as Record<string, unknown>)[k])]))
      : v;
/** Two sets of detection parameters are the same (key order ignored). */
export const sameParams = (a: object, b: object) => JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));

/**
 * Stored detection parameters as re-detection should use them: songs imported with the "Full song"
 * preset before lead-line recovery existed carry its parameters without the flag; they get it, so
 * re-detecting such a song gives what a new import would. Anything else is returned unchanged.
 */
export function withLeadPass(p: ExtractionParams): ExtractionParams {
  if (p.leadPass !== undefined) return p;
  const { leadPass: _flag, ...mix } = EXTRACTION_PRESETS.mix;
  void _flag;
  return sameParams(p, mix) ? { ...p, leadPass: true } : p;
}

/** Sung phrases (melody notes, `margin` s either side) as time ranges. */
export function sungRanges(melody: Note[], margin = 0.5): [number, number][] {
  const out: [number, number][] = [];
  for (const n of sortNotes(melody)) {
    const a = n.start - margin;
    const b = n.start + n.dur + margin;
    const last = out[out.length - 1];
    if (last && a <= last[1]) last[1] = Math.max(last[1], b);
    else out.push([a, b]);
  }
  return out;
}

export interface LeadContext {
  /** the sung melody line (separated songs with singing): nothing is recovered inside its phrases */
  melody?: Note[];
}

/**
 * The accompaniment (or full-mix) notes of a transcription: the main events cleaned (`main`), plus
 * the lead line recovered from the lead pass's events (ExtractionParams.leadPass;
 * music/leadRecovery.ts) in `notes`. Shared by import and re-detection.
 *
 * The recovered notes are Hard-only (role 'lead': Easy and Medium are built without them) unless
 * the song was separated (CleanContext.separated) and has no sung line (LEAD_EVERY_LEVEL): then the
 * tune they complete is the song's only tune and every level gets them, except those struck with a
 * main note an octave away (an octave doubling: Easy and Medium keep the main pass's note).
 * (A main note of the tune line the lead pass shows re-struck is split in two; those pieces are main
 * notes, so all levels get them: music/leadRecovery.ts splitRestrikes.)
 * Letting Easy and Medium use them everywhere was measured and is not worth it: without separation
 * it filled the singer's pauses of the 5 sung test songs (Easy voicing-counted accuracy 0.533 ->
 * 0.491, Easy LH bass 0.648 -> 0.639); with singing it doubled the instrumental-gap tune (vocal-1
 * 62 -> 112 notes) and lowered Easy's voicing-counted accuracy (vocal-1 0.518 -> 0.470). For a
 * separated instrumental it pays: band-instrumental-1 Medium lead-note recall 41 -> 54 % (the two
 * leave-one-source-out references 46 -> 59 %, 42 -> 55 %; pYIN on a separated stem, Medium RCA
 * 0.456 -> 0.506, Easy 0.456 -> 0.495). On the Slakh band set (19 synthesised tracks, exact notes)
 * it is smaller and mixed on Easy: lead recall exact / octaves forgiven Medium 27.9 -> 28.8 % /
 * 37.9 -> 39.5 %, Easy 21.8 -> 21.5 % / 30.6 -> 31.6 %; time the Medium top note is the lead
 * 30.0 -> 29.1 %.
 */
export function accompFromRaw(
  raw: RawNoteEvent[],
  leadRaw: RawNoteEvent[] | undefined,
  rms: Float32Array,
  params: ExtractionParams,
  duration: number,
  ctx: CleanContext = {},
  lead: LeadContext = {},
): { notes: Note[]; main: Note[]; blend?: BlendCounts } {
  const melody = lead.melody ?? [];
  let main = cleanNotes(raw, rms, params, duration, ctx);
  // the notes the beat is tracked on (the returned `main`): from before the bass-line swap below,
  // so the tempo and beat grid stay as without it (on vocal-3 the cleaner bass line moved the
  // estimate to double time, 85.7 -> 171.4 BPM)
  const tempoNotes = main;
  // everything below (and the bass line) is the "Full song" preset's (ExtractionParams.leadPass); it does not depend on
  // the extra pass having run (a re-detection with a more sensitive main pass has none)
  if (!params.leadPass) return { notes: main, main: tempoNotes };
  // the bass stem read as one bass line in place of the low notes it explains (bassLine.ts)
  const bassLine = ctx.bass ? decodeBassLine(ctx.bass) : [];
  if (ctx.bass && bassLine.length) main = mergeBassLine(main, bassLine, ctx.bass);
  const { frames, onsets, nFrames } = ctx;
  const rise = frames && nFrames ? (n: Note) => frameRise(frames, nFrames, timeToFrame(n.start + ONSET_LATENCY), n.midi) : undefined;
  // one bass note the kick drum chopped into several (music/cleanup.ts foldBassRestrikes)
  // (not needed with the bass line: it has one note at a time and splits only at clear attacks)
  let notes = rise && BASS_FOLD.enabled && !bassLine.length ? foldBassRestrikes(main, rise) : main;
  // "Full song + piano model" (music/pianoBlend.ts): separated, no sung line, with Basic Pitch's posteriors
  const blendEv = ctx.specialist?.length && ctx.separated && !melody.length && frames && nFrames ? blendEvidence(ctx) : undefined;
  const prepared = blendEv ? prepareSpecialist(ctx.specialist!, notes, blendEv) : undefined;
  const leadOpts: LeadRecoveryOptions = {
    ...(melody.length ? { exclude: sungRanges(melody) } : {}),
    ...(LEAD_EVERY_LEVEL.instrumental && ctx.separated && !melody.length ? { doublesHardOnly: true } : { hardOnly: true }),
  };
  const leadParams = leadPassParams(params);
  if (leadParams && leadRaw?.length) {
    const candidates = cleanNotes(leadRaw, rms, leadParams, duration, ctx);
    notes = recoverLead(notes, candidates, duration, {
      ...(frames && nFrames && rise
        ? {
            evidence: (n: Note) => ({
              ...noteActivation(frames, nFrames, n),
              rise: rise(n),
              ...(onsets ? { onset: onsetPeak(onsets, nFrames, n) } : {}),
            }),
          }
        : {}),
      ...leadOpts,
    });
  }
  let counts: BlendCounts | undefined;
  if (prepared && blendEv) {
    // lead notes in holes of the tune line the instruments' notes make (recovered ones included);
    // added as recovered lead notes are (leadRecovery.ts `extra`): the tune line's own notes stay
    // (off: PIANO_BLEND.hole.enabled; Hard-only when on: they were rarely the lead note)
    const inserts = PIANO_BLEND.hole.enabled ? blendLeadCandidates(prepared, tuneLineOf(notes, duration), blendEv) : [];
    const before = notes.length;
    if (inserts.length) notes = addExtraLead(notes, inserts, { exclude: leadOpts.exclude, hardOnly: true });
    const fixed = PIANO_BLEND.octave.enabled ? octaveFixes(notes, tuneLineOf(notes, duration), prepared, blendEv) : { notes, moved: 0 };
    notes = fixed.notes;
    counts = { leadAdded: notes.length - before, fills: 0, riffSegments: 0, octaveFixes: fixed.moved };
  }
  // With a sung line the singer carries the tune: nothing is held (holding the instruments' tune in
  // the singer's pauses lowered the 5 sung test songs' voicing-counted Easy / Medium accuracy).
  // Without separation there is no vocal stem to tell a sung song from an instrumental, so a sung
  // song's instruments are held as well (accepted: on the 5 sung test songs without separation Easy
  // / Medium right-hand chroma accuracy rose, 0.236 -> 0.247 / 0.225 -> 0.242, and the
  // voicing-counted accuracy fell, 0.533 -> 0.526 / 0.571 -> 0.556, held notes running into the
  // singer's rests).
  if (!frames || !nFrames || !rise || melody.length) return { notes, main: tempoNotes };
  // the tune line's notes held while the model still hears them (music/sustain.ts)
  let held = sustainTuneLine(notes, duration, {
    // ...and, on separated songs, while the stem's pitch track stays at their pitch class (stemPitch.ts)
    heldEnd: (n, limit) => {
      const e = heldEnd(frames, onsets, nFrames, n, limit);
      return ctx.leadPitch ? pitchHeldEnd(ctx.leadPitch, e > n.start + n.dur ? { ...n, dur: e - n.start } : n, limit) : e;
    },
    ...(onsets ? { onset: (n: Note) => onsetPeak(onsets, nFrames, n) } : {}),
    rise,
    ...(ctx.leadPitch
      ? {
          gapCue: (midi: number, t0: number, t1: number) => gapCue(ctx.leadPitch!, midi, t0, t1),
          continues: (n: Note, x: Note) => pitchContinues(ctx.leadPitch!, n.midi, x.start, x.midi),
        }
      : {}),
  });
  if (prepared && blendEv && counts) {
    // fills under the (held) tune line: keyboard parts and in-between notes
    // repeated notes the app held through, split where the piano model hears them re-struck
    const rs = blendRestrikes(held, prepared);
    held = rs.notes;
    const line = tuneLineOf(held, duration);
    const riff = PIANO_BLEND.riff.enabled ? riffPassages(line, prepared, duration) : [];
    const f = blendFills(held, prepared, line, duration, blendEv, { riff, skip: rs.used });
    held = f.notes;
    counts = { ...counts, ...(rs.split ? { restrikes: rs.split } : {}), fills: f.fills.length, riffSegments: riff.reduce((k, [a, b]) => k + Math.round((b - a) / PIANO_BLEND.riff.seg), 0) };
  }
  return { notes: held, main: tempoNotes, ...(counts ? { blend: counts } : {}) };
}

/** What the piano-model blend added (TranscriptionInfo.pianoBlend without its version and status). */
export type BlendCounts = Pick<PianoBlendInfo, 'leadAdded' | 'fills' | 'riffSegments' | 'octaveFixes' | 'restrikes'>;

/** The instruments' tune line through `notes` as the arrangements see it (Hard-only doublings aside). */
export function tuneLineOf(notes: Note[], duration: number): Note[] {
  return instrumentLine(tuneCandidates(assignHands(sortNotes(notes.filter((n) => n.role !== 'lead')), duration)));
}

/** Basic Pitch's evidence (and the drum and stem-pitch cues) for the piano-model blend. */
export function blendEvidence(ctx: CleanContext): BlendEvidence {
  const frames = ctx.frames!;
  const onsets = ctx.onsets;
  const nFrames = ctx.nFrames!;
  const note = (midi: number, start: number, dur: number): Note => ({ id: -1, midi, start, dur, vel: 0.5, hand: 'R' });
  const drums = ctx.drums;
  const pitch = ctx.leadPitch;
  return {
    mean: (midi, t0, t1) => noteActivation(frames, nFrames, note(midi, t0, Math.max(0.01, t1 - t0))).mean,
    onset: (midi, t) => (onsets ? onsetPeak(onsets, nFrames, note(midi, t, 0.05)) : 0),
    rise: (midi, t) => frameRise(frames, nFrames, timeToFrame(t + ONSET_LATENCY), midi),
    ...(drums?.length ? { drum: (t0: number, t1: number) => drumOnsetMax(drums, t0, t1) } : {}),
    ...(pitch
      ? {
          pitchAgrees: (midi: number, t0: number, t1: number) => {
            const s = pitchSupport(pitch, midi, t0, t1);
            return s.voiced >= 3 && s.pc >= 0.5;
          },
        }
      : {}),
    heldEnd: (midi, start, end, limit) => heldEnd(frames, onsets, nFrames, note(midi, start, end - start), limit),
  };
}

/** Turn raw model note events into cleaned, hand-assigned notes. */
export function postProcess(raw: RawNoteEvent[], rms: Float32Array, params: ExtractionParams, duration: number, ctx: CleanContext = {}): Note[] {
  return assignHands(cleanNotes(raw, rms, params, duration, ctx), duration);
}

/** Raw model note events → cleaned notes (velocity, fragment/continuation merge, harmonics), no hands. */
export function cleanNotes(raw: RawNoteEvent[], rms: Float32Array, params: ExtractionParams, duration: number, ctx: CleanContext = {}): Note[] {
  // loudness reference: 95th percentile of the RMS envelope
  const sortedRms = Array.from(rms).filter((v) => v > 1e-5).sort((a, b) => a - b);
  const ref = sortedRms[Math.floor(sortedRms.length * 0.95)] || 1;
  const amplitude = new Map<number, number>();
  const onsetStrength = new Map<number, number>();
  // re-strike test (music/cleanup.ts RestrikeRule): needs the frame posteriors, and only for presets with a strict continuation fold
  const rise = ctx.frames && ctx.nFrames && (params.continuationOnset ?? 0) >= RESTRIKE.minContinuation ? new Map<number, number>() : undefined;
  let notes: Note[] = raw.map((r) => {
    const start = Math.max(0, frameToTime(r.startFrame) - ONSET_LATENCY);
    const end = Math.max(start + 0.03, frameToTime(r.endFrame) - ONSET_LATENCY);
    const ri = Math.min(rms.length - 1, Math.round(start * 100) + 3);
    let loud = 0;
    for (let i = Math.max(0, ri - 3); i <= Math.min(rms.length - 1, ri + 3); i++) loud = Math.max(loud, rms[i]);
    const loudNorm = Math.min(1, loud / ref);
    const ampNorm = Math.max(0, Math.min(1, (r.amplitude - 0.2) / 0.6));
    const vel = Math.max(0.15, Math.min(1, 0.22 + 0.38 * ampNorm + 0.4 * Math.sqrt(loudNorm)));
    const id = newNoteId();
    amplitude.set(id, r.amplitude);
    onsetStrength.set(id, r.onset);
    if (rise) rise.set(id, frameRise(ctx.frames!, ctx.nFrames!, r.startFrame, r.midi));
    return { id, midi: r.midi, start, dur: Math.max(0.03, end - start), vel, hand: 'R' as const };
  });
  notes = mergeFragments(notes, 0.03, onsetStrength, { rise });
  if (params.continuationOnset) notes = mergeContinuations(notes, onsetStrength, params.continuationOnset, 0.3, { rise });
  if (params.suppressHarmonics) notes = suppressHarmonics(notes, amplitude);
  const drums = ctx.drums;
  if (drums?.length && DRUM_HIT_RULE.enabled) {
    const w = DRUM_HIT_RULE.window;
    notes = suppressDrumHits(notes, (n) => ({
      hit: drumOnsetMax(drums, n.start - w, n.start + w),
      onset: onsetStrength.get(n.id) ?? 1,
      ...(ctx.frames && ctx.nFrames ? noteActivation(ctx.frames, ctx.nFrames, n) : {}),
    }));
  }
  // ghosts in near-silence (reverb tails, fades, a stem's noise floor; music/cleanup.ts TAIL_GATE)
  if (TAIL_GATE.enabled && params.tailGate !== false && sortedRms.length) notes = removeTailGhosts(notes, rms, ref);
  notes = removeShortQuiet(notes, Math.min(0.045, params.minNoteMs / 1000), 0.1);
  // nothing sounds past the end of the audio
  notes = notes.filter((n) => n.start < duration).map((n) => (n.start + n.dur > duration ? { ...n, dur: Math.max(0.03, duration - n.start) } : n));
  return sortNotes(notes);
}

/** Vocal-stem note events → the right-hand melody line. */
export function melodyFromRaw(raw: RawNoteEvent[], rms: Float32Array, duration: number): Note[] {
  const line = extractMelodyLine(cleanNotes(raw, rms, VOCAL_EXTRACTION, duration));
  return line.length >= MIN_MELODY_NOTES ? line : [];
}

const aborted = () => new DOMException('Transcription canceled', 'AbortError');

/**
 * Whether the separated vocal stem goes back into the audio the accompaniment pass transcribes:
 * when separation found no singing (an instrumental, or vocals under the presence gate), or found
 * singing but no melody line came out of it (melodyFromRaw: too few notes), so that what is in the
 * stem is transcribed with the rest instead of being lost.
 */
export function vocalsIntoAccomp(vocalsPresent: boolean, melodyNotes: number): boolean {
  return !vocalsPresent || melodyNotes === 0;
}

/**
 * Adding the vocal stem back (vocalsIntoAccomp): per block of `block` samples, gain 0 where the
 * stem is more than `offDb` below the accompaniment block's level, 1 where it is within `onDb`,
 * linear in dB between; each block's gain is the largest of the `spread` blocks either side (so the
 * start and end of a phrase are not cut), and it is interpolated linearly sample by sample.
 *
 * Why: SCNet has 4 stems; a lead instrument that is not bass or "other" leaks into "vocals": in
 * band-instrumental-1 the vocal stem holds 35-62 % of the closing lead's energy (the held climax
 * notes, MIDI 84-86, 165-170.7 s; there the stem is 0-5 dB below the accompaniment) and 14-41 % of
 * the phrase at 143-148 s; on the accompaniment alone the final notes' posteriors fell to
 * 0.24-0.30 (0.44-0.63 on the mix). Elsewhere the stem is separator residue 40-50 dB down. Adding
 * that residue changes nothing musically but flips near-threshold notes: with the "Sensitive"
 * preset 3 short lead notes at 31-32 s (residue -42..-44 dB) were lost, 0:30-0:38 lead recall
 * 56 -> 44 %. With the gate the residue stays out.
 */
export const VOCAL_ADDBACK = { block: 2048, offDb: -30, onDb: -20, spread: 5 };

export function addVocalsInto(accomp: Float32Array, vocals: Float32Array, rule = VOCAL_ADDBACK): void {
  const n = Math.min(accomp.length, vocals.length);
  const B = rule.block;
  const nb = Math.ceil(n / B);
  if (!nb) return;
  const raw = new Float32Array(nb);
  for (let b = 0; b < nb; b++) {
    let ea = 0;
    let ev = 0;
    for (let i = b * B, e = Math.min(n, i + B); i < e; i++) {
      ea += accomp[i] * accomp[i];
      ev += vocals[i] * vocals[i];
    }
    if (ev <= 0) continue;
    const db = 10 * Math.log10(ev / Math.max(ea, 1e-20));
    raw[b] = Math.min(1, Math.max(0, (db - rule.offDb) / (rule.onDb - rule.offDb)));
  }
  const gain = new Float32Array(nb);
  for (let b = 0; b < nb; b++) {
    let g = 0;
    for (let k = Math.max(0, b - rule.spread); k <= Math.min(nb - 1, b + rule.spread); k++) g = Math.max(g, raw[k]);
    gain[b] = g;
  }
  for (let i = 0; i < n; i++) {
    // block centres at (b + 0.5) * B
    const x = i / B - 0.5;
    const b0 = Math.max(0, Math.min(nb - 1, Math.floor(x)));
    const b1 = Math.min(nb - 1, b0 + 1);
    const f = Math.max(0, Math.min(1, x - b0));
    const g = gain[b0] + (gain[b1] - gain[b0]) * f;
    if (g > 0) accomp[i] += g * vocals[i];
  }
}

/**
 * CREPE settings for the other stem's pitch track: the instruments' range. fmax stays below the
 * model's top bins (CREPE's Viterbi transition rows are normalised over all 360 bins, so the edge
 * bins keep a larger self-transition; with a 2 kHz ceiling the path stuck at ~1.98 kHz).
 */
export const STEM_PITCH_TRACK = { hopMs: 10, fmin: 65, fmax: 1700 };

/** Level of `stem` against `ref` in dB: 95th-percentile RMS of 2048-sample blocks. */
export function stemLevelDb(stem: Float32Array, ref: Float32Array): number {
  const B = 2048;
  const blocks = (x: Float32Array) => {
    const out: number[] = [];
    for (let i = 0; i + B <= x.length; i += B) {
      let e = 0;
      for (let k = i; k < i + B; k++) e += x[k] * x[k];
      out.push(Math.sqrt(e / B));
    }
    out.sort((a, b) => a - b);
    return out.length ? out[Math.floor(out.length * 0.95)] : 0;
  };
  const a = blocks(stem);
  const b = blocks(ref);
  return a > 0 && b > 0 ? 20 * Math.log10(a / b) : -Infinity;
}

/** Peak-normalise in place so detection thresholds behave the same for quiet and loud input. */
function normalise(audio: Float32Array): void {
  const level = analyzeLevel(audio);
  if (level.peak <= 1e-6) return;
  const gain = Math.min(8, 0.9 / level.peak);
  if (gain > 1.05) for (let i = 0; i < audio.length; i++) audio[i] *= gain;
}

type ModelRun = Extract<WorkerResponse, { type: 'transcribed' }>;

async function runModel(
  audio: Float32Array,
  params: ExtractionParams,
  onProgress: (e: ProgressEvent) => void,
  signal: AbortSignal | undefined,
  what: string,
): Promise<ModelRun> {
  let backend = '';
  return transcriber.run(
    { type: 'transcribe', audio, modelUrl: modelUrl(), options: toWorkerOptions(params), leadOptions: leadWorkerOptions(params), device: pageDeviceInfo() },
    [audio.buffer],
    (e) => {
      if (e.backend) backend = e.backend;
      onProgress({
        stage: e.stage,
        progress: e.progress,
        detail: e.stage === 'analyzing' ? `${what}${backend ? ` (${backend.toUpperCase()})` : ''}` : undefined,
      });
    },
    signal,
    'transcribed',
  );
}

const toStored = (r: ModelRun, drums?: Uint8Array): StoredPosteriors => ({
  nFrames: r.nFrames,
  frames: r.frames,
  onsets: r.onsets,
  rms: r.rms,
  ...(drums ? { drums } : {}),
});

export async function transcribeAudio(
  blob: Blob,
  params: ExtractionParams,
  onProgress: (e: ProgressEvent) => void,
  signal?: AbortSignal,
  opts: TranscribeOptions = {},
): Promise<TranscriptionResult> {
  try {
    const result = await transcribeAudioOnce(blob, params, onProgress, signal, opts);
    // (the band cover model's own beats and bar lines are kept as they are)
    if (opts.modelBars !== false && result.notes.length && !result.info.bandModel?.beats) {
      onProgress({ stage: 'arranging', progress: null, detail: 'Finding the bar lines' });
      result.tempo = (await heardBars(blob, result, signal)) ?? (await withModelBars(result.tempo, result.notes, result.duration, signal));
    }
    return result;
  } finally {
    // phones and small-memory devices: give the model's memory back once the import is done
    const device = pageDeviceInfo();
    if (device && isMemoryConstrained(device)) transcriber.releaseIfIdle();
  }
}

async function transcribeAudioOnce(
  blob: Blob,
  params: ExtractionParams,
  onProgress: (e: ProgressEvent) => void,
  signal: AbortSignal | undefined,
  opts: TranscribeOptions,
): Promise<TranscriptionResult> {
  const t0 = performance.now();
  if (opts.engine === 'piano-specialist') return transcribeWithSpecialist(blob, onProgress, signal, opts, t0);
  onProgress({ stage: 'decoding', progress: null, detail: 'Reading the audio' });
  // (the decoded AudioBuffer is not kept: separation decodes again at 44.1 kHz and memory is tight)
  let { audio, duration } = await decodeMono(blob, BP_SAMPLE_RATE);
  if (signal?.aborted) throw aborted();
  const warnings: string[] = [];
  let separationFailure: TranscriptionResult['separationFailure'];
  const level = analyzeLevel(audio);
  if (level.peak < 0.01) throw new Error('The audio is silent or nearly silent, so there are no notes to find.');
  if (level.rms < 0.01) warnings.push('The recording is very quiet; quiet notes may be missed.');

  // ---- optional source separation
  const pianoPart = !!opts.pianoPart;
  let sep: SeparationResult | null;
  ({ sep, failure: separationFailure } = await separateFor(blob, duration, opts, onProgress, signal, warnings, pianoPart));
  if (sep && sep.sampleRate !== BP_SAMPLE_RATE) throw new Error(`Separated stems have an unexpected sample rate (${sep.sampleRate} Hz).`);
  // "Remove singing and drums": only the piano part is transcribed (a failed separation: the full mix, below)
  if (sep && pianoPart) return transcribePianoPart(audio, sep, duration, params, onProgress, signal, warnings, t0);
  const withVocals = !!sep && sep.vocalPresence.present;

  // ---- the passes over the stems, numbered for the progress text
  // The bass line and the stem pitch track are the "Full song" preset's (a piano recording's low
  // register lands in the bass stem: read as one line it would lose the left hand's octaves and
  // chords), and are skipped on memory-constrained devices and long recordings (extraStemPasses).
  const device = pageDeviceInfo();
  const extra = !!sep?.bass && extraStemPasses(params, duration, !!device && isMemoryConstrained(device));
  // the bass stem as one bass line (bassLine.ts): browser separation with an audible bass stem
  const bassStem = extra && sep?.bass && stemLevelDb(sep.bass, sep.accomp) >= BASS_LINE.minLevelDb ? sep.bass : undefined;
  // the lead-bearing stem's pitch track (stemPitch.ts): only used without a sung line (decided after the vocal pass)
  const tracksPitch = extra && STEM_PITCH.track;
  const passes = (withVocals ? 1 : 0) + 1 + (bassStem ? 1 : 0);
  let pass = 0;
  const step = (what: string) => (passes > 1 ? `${what} (${++pass} of ${passes})` : what);

  // ---- vocal melody (first: whether a melody line comes out decides what the accompaniment pass hears)
  let vocal: ModelRun | null = null;
  let melody: Note[] = [];
  if (sep && withVocals) {
    // a copy: the stem itself may still be added back into the accompaniment (vocalsIntoAccomp)
    const v = sep.vocals.slice();
    normalise(v);
    vocal = await runModel(v, VOCAL_EXTRACTION, onProgress, signal, step('Finding notes: vocal melody'));
    melody = melodyFromRaw(vocal.notes, vocal.rms, duration);
  }
  const vocalsBack = !!sep && vocalsIntoAccomp(withVocals, melody.length);
  // the other stem (accompaniment minus bass), before the accompaniment is normalised and handed
  // over; with a sung line nothing uses the track (the singer carries the tune), so it is not run
  let other: Float32Array | null = null;
  if (sep && tracksPitch && sep.bass && !melody.length) {
    other = new Float32Array(sep.accomp.length);
    for (let i = 0; i < other.length; i++) other[i] = sep.accomp[i] - (sep.bass[i] ?? 0);
    if (vocalsBack) addVocalsInto(other, sep.vocals);
  }
  // "Full song" with the band model: the band cover model hears the whole recording (drums and singer included), at
  // its 16 kHz, copied before the accompaniment takes the mix's place below
  let mix16: Float32Array | null = null;
  if (opts.bandModel && opts.coverModel !== false) {
    mix16 = await resampleToAsync(audio, BP_SAMPLE_RATE, SPECIALIST_SAMPLE_RATE, { signal });
    normalise(mix16);
  }
  // the fast split found no singing (or no sung line): its accompaniment plus its vocals is the mix itself
  // (drums included), so the band model hears the whole recording, as without separation
  const wholeMix = !!sep && vocalsBack && sep.engine === 'spleeter-browser';
  if (sep && !wholeMix) {
    audio = sep.accomp;
    // no sung line: the vocal stem holds lead-instrument leakage (or singing nothing else will show), so it goes back into what is transcribed
    if (vocalsBack) addVocalsInto(audio, sep.vocals);
  }
  normalise(audio);

  // ---- "Full song" with the band model: the band cover model's cover of the whole recording, the sung line on top
  // (music/modelCover.ts); if it cannot run, the older band model's notes on the accompaniment (Cover v2 arranges them)
  let bandPhase = false;
  if (opts.bandModel && mix16) {
    opts.onPhase?.('band-model');
    bandPhase = true;
    if (device && isMemoryConstrained(device)) transcriber.releaseIfIdle();
    const input = mix16;
    mix16 = null;
    try {
      const cover = await runCoverModel(input, duration, onProgress, signal, opts.coverModelUrl);
      opts.onPhase?.('band-model-done');
      return coverResult(cover, melody, duration, params, warnings, t0, sep, vocalsBack, vocal, separationFailure);
    } catch (err) {
      if (signal?.aborted || (err as Error)?.name === 'AbortError') throw aborted();
      console.warn('[transcription] band cover model failed', specialistFailureMessage(err, 'band'), err);
      warnings.push(COVER_MODEL_FAILED);
    }
  }
  if (opts.bandModel) {
    if (!bandPhase) opts.onPhase?.('band-model');
    // on phones the Basic Pitch worker's memory (only ever grows) is let go before the bigger model loads
    if (device && isMemoryConstrained(device)) transcriber.releaseIfIdle();
    try {
      const band = await runBandModel(audio, duration, onProgress, signal, opts.bandModelUrl);
      opts.onPhase?.('band-model-done');
      return bandResult(band, melody, duration, params, warnings, t0, sep, vocalsBack, vocal, separationFailure);
    } catch (err) {
      if (signal?.aborted || (err as Error)?.name === 'AbortError') throw aborted();
      console.warn('[transcription] band model failed', specialistFailureMessage(err, 'band'), err);
      warnings.push(BAND_MODEL_FAILED);
      opts.onPhase?.('band-model-done');
    }
  }

  // ---- accompaniment (or the full mix)
  const what = sep ? step('Finding notes: accompaniment') : 'Finding notes';
  const result = await runModel(audio, params, onProgress, signal, what);

  // ---- bass stem: its own pass, read as one line in accompFromRaw (a failure only loses the line)
  let bass: StoredPosteriors['bass'];
  if (bassStem) {
    normalise(bassStem);
    const { leadPass: _lp, ...bassParams } = params;
    void _lp;
    try {
      const b = await runModel(bassStem, bassParams, onProgress, signal, step('Finding notes: bass line'));
      bass = { nFrames: b.nFrames, pitches: BASS_BAND_PITCHES, frames: bassBand(b.frames, b.nFrames), onsets: bassBand(b.onsets, b.nFrames) };
    } catch (err) {
      if (signal?.aborted || (err as Error)?.name === 'AbortError') throw aborted();
      console.warn('[transcription] bass stem pass failed', err);
      warnings.push('The bass line could not be read from its own stem; the low notes come from the accompaniment.');
    }
  }
  // ---- the tune cue: pitch track of the other stem (failures only lose the cue)
  let leadPitch: StoredPitch | undefined;
  // the piano model's input: the other stem at its rate (made before the stem is freed)
  let other16: Float32Array | null = null;
  const blend = !!opts.pianoBlend && !!other && pianoBlendRuns(params, duration, !!device && isMemoryConstrained(device), { separated: !!sep, bassStem: !!sep?.bass, sung: melody.length > 0 });
  if (opts.pianoBlend && !blend) {
    const constrained = !!device && isMemoryConstrained(device);
    warnings.push(
      melody.length
        ? PIANO_BLEND_SUNG
        : duration > EXTRA_STEM_PASS_MAX_SECONDS
          ? PIANO_BLEND_LONG
          : constrained
            ? PIANO_BLEND_LOW_MEMORY
            : !params.leadPass
              ? PIANO_BLEND_PRESET
              : PIANO_BLEND_NO_STEMS,
    );
    opts.onPhase?.('piano-blend-skipped');
  }
  if (other) {
    const detail = 'Following the tune in the instruments';
    try {
      const { trackVocalPitchDetailed } = await import('../pitch');
      const t = await trackVocalPitchDetailed(other, (f) => onProgress({ stage: 'analyzing', progress: f, detail }), signal, STEM_PITCH_TRACK);
      leadPitch = storedPitch({ f0: t.rawF0, periodicity: t.periodicity, rms: t.rms, hop: t.hop });
    } catch (err) {
      if (signal?.aborted || (err as Error)?.name === 'AbortError') throw aborted();
      console.warn('[transcription] stem pitch tracking failed', err);
    }
    if (blend) {
      try {
        other16 = await resampleToAsync(other, BP_SAMPLE_RATE, SPECIALIST_SAMPLE_RATE, { signal });
      } catch (err) {
        if (signal?.aborted || (err as Error)?.name === 'AbortError') throw aborted();
        throw err;
      }
    }
    other = null;
  }
  if (signal?.aborted) throw aborted();

  // ---- "Full song + piano model": the piano model on the other stem (a failure only loses the blend)
  let specialist: SpecNote[] | undefined;
  let pianoBlend: PianoBlendInfo | undefined;
  if (blend && other16) {
    opts.onPhase?.('piano-blend');
    const input = other16;
    other16 = null;
    try {
      specialist = opts.specialistNotes ?? (await runBlendModel(input, duration, onProgress, signal, opts.pianoModelUrl));
    } catch (err) {
      if (signal?.aborted || (err as Error)?.name === 'AbortError') throw aborted();
      console.warn('[transcription] piano model (blend) failed', specialistFailureMessage(err), err);
      warnings.push(PIANO_BLEND_FAILED);
      pianoBlend = { v: 1, status: 'failed', input: 'other', leadAdded: 0, fills: 0, riffSegments: 0, octaveFixes: 0 };
    }
    if (signal?.aborted) throw aborted();
  }

  onProgress({ stage: 'arranging', progress: null, detail: melody.length ? 'Fitting the vocal melody, assigning hands, tracking beats' : 'Cleaning notes, assigning hands, tracking beats' });
  const drums = sep?.drumOnsets;
  const accomp = accompFromRaw(
    result.notes,
    result.leadNotes,
    result.rms,
    params,
    duration,
    { frames: result.frames, onsets: result.onsets, nFrames: result.nFrames, drums, bass, leadPitch, separated: !!sep, ...(specialist?.length ? { specialist } : {}) },
    { melody },
  );
  if (specialist) pianoBlend = { v: 1, status: 'ok', input: 'other', leadAdded: 0, fills: 0, riffSegments: 0, octaveFixes: 0, ...accomp.blend };
  const accompNotes = accomp.notes;
  const notes = mergeMelody(accompNotes, melody, duration);
  if (result.backend === 'cpu') {
    warnings.push('Ran on the CPU fallback backend (no WebGL/WASM available); transcription was slower than usual.');
  }
  if (vocal && !melody.length) warnings.push('Singing was detected but no clear melody line could be extracted from it.');
  if (notes.length === 0) warnings.push('No notes were detected. Try the "Sensitive" detection preset.');
  const tempo = transcriptionTempo(accomp.main, notes, duration);
  if (tempo.confidence < 0.15) warnings.push('Tempo could not be detected reliably; the beat grid and quantization may be off.');
  const meanConf = result.notes.length ? result.notes.reduce((s, n) => s + n.amplitude, 0) / result.notes.length : 0;
  return {
    notes,
    duration,
    tempo,
    key: openingKey(notes),
    posteriors: {
      ...toStored(result, drums?.length ? drums : undefined),
      ...(bass ? { bass } : {}),
      ...(leadPitch ? { leadPitch } : {}),
      ...(sep ? { separated: true as const } : {}),
      ...(specialist?.length ? { specialist: packSpecNotes(specialist) } : {}),
    },
    info: {
      method: 'basic-pitch',
      estimated: true,
      params,
      backend: result.backend,
      processingMs: Math.round(performance.now() - t0),
      ...(sep
        ? {
            separated: true,
            separation: {
              engine: sep.engine,
              vocals: melody.length > 0,
              ...(vocalsBack ? { vocalsInAccomp: true } : {}),
              ms: Math.round(sep.ms),
              ...(sep.threads ? { threads: sep.threads } : {}),
            },
          }
        : {}),
      ...(pianoBlend ? { pianoBlend } : {}),
      warnings,
      confidence: Math.round(meanConf * 100) / 100,
    },
    ...(separationFailure ? { separationFailure } : {}),
  };
}

/**
 * The separation an import asked for (`opts.separation`, `opts.stems` or `opts.separate`), or null
 * with the reason it did not run (`failure`, and a warning in `warnings`). A reused in-page result is
 * copied: its arrays are normalised in place and transferred to workers. `pianoPart` words the
 * progress and the warnings for "Remove singing and drums".
 */
async function separateFor(
  blob: Blob,
  duration: number,
  opts: TranscribeOptions,
  onProgress: (e: ProgressEvent) => void,
  signal: AbortSignal | undefined,
  warnings: string[],
  pianoPart: boolean,
): Promise<{ sep: SeparationResult | null; failure?: TranscriptionResult['separationFailure'] }> {
  const given = opts.separation;
  let sep: SeparationResult | null = given
    ? {
        ...given,
        accomp: given.accomp.slice(),
        vocals: given.vocals.slice(),
        ...(given.bass ? { bass: given.bass.slice() } : {}),
        ...(given.other ? { other: given.other.slice() } : {}),
      }
    : null;
  let failure: TranscriptionResult['separationFailure'];
  // "Full song" with the band model and the fast split: Spleeter (vocals and everything else); SCNet otherwise
  const fast = usesFastSplit({ ...opts, pianoPart });
  const support = !sep && !opts.stems && opts.separate ? (fast ? spleeterSupport(duration) : separationSupport(duration)) : null;
  const what = pianoPart && !fast ? PIANO_PART_SEPARATING : fast && pianoPart ? PIANO_PART_FAST_SEPARATING : fast ? FAST_SPLIT_SEPARATING : 'Separating vocals and drums';
  if (support && support.ok && duration > support.maxSeconds) {
    warnings.push(
      pianoPart
        ? `${longReason(duration)} The singing was not removed, so some notes may come from it; a processing server with separation can handle long recordings.`
        : `${(fast && support.reason) || longReason(duration)} It was skipped, so the full mix was transcribed and the right hand does not follow the singer; a processing server with separation can handle long recordings.`,
    );
    failure = 'too-long';
  } else if (!sep && (opts.stems || opts.separate)) {
    try {
      if (opts.stems) {
        onProgress({ stage: 'separating', progress: null, detail: 'Reading the separated parts' });
        // the "other" stem is only decoded where it is used (the piano part)
        sep = await stemsFromBlobs(opts.stems.vocals, opts.stems.accomp, duration, opts.stems.serverMs, pianoPart ? opts.stems.other : undefined);
      } else {
        onProgress({ stage: 'separating', progress: 0, detail: what });
        sep = await (fast ? separateFast : separateStems)(
          blob,
          (fraction, detail) =>
            onProgress({ stage: 'separating', progress: fraction, detail: detail ? (pianoPart ? pianoPartDetail(detail) : detail) : what }),
          signal,
        );
      }
    } catch (err) {
      if (signal?.aborted || (err as Error)?.name === 'AbortError') throw aborted();
      const f = separationFailureWarning(err, pianoPart);
      warnings.push(f.warning);
      failure = f.kind;
      sep = null;
    }
    if (signal?.aborted) throw aborted();
  }
  return { sep, failure };
}

/** Progress text while the fast split runs. */
export const FAST_SPLIT_SEPARATING = 'Separating the singing';

// ---------------------------------------------------------------- "Remove singing and drums" (Piano solo)

/** Progress text while separating for the piano part. */
export const PIANO_PART_SEPARATING = 'Removing singing and drums';
/** …with the fast split, which only takes the singing out */
export const PIANO_PART_FAST_SEPARATING = 'Removing the singing';
/** "Separating vocals & drums: part 3 of 12" → "Removing singing and drums: part 3 of 12" */
export function pianoPartDetail(detail: string): string {
  return detail.replace(/^Separating vocals (&|and) drums/, PIANO_PART_SEPARATING).replace(/^Separating the singing/, PIANO_PART_FAST_SEPARATING);
}
/** The error when nothing is left once the singing and drums are removed (an a cappella song). */
export const PIANO_PART_EMPTY =
  'After removing the singing and drums, nothing was left to turn into notes. Untick “Remove singing and drums” to transcribe the whole recording.';
/** The piano model found fewer than PIANO_PART_FEW_NOTES_PER_SECOND notes in the piano part. */
export const PIANO_PART_FEW_NOTES = 'The piano model found very few piano notes. If this song has no piano, try “Full song”.';
/**
 * Below this many notes per second the piano model's result on a piano part gets PIANO_PART_FEW_NOTES:
 * on two of five sung songs it found 0.1-0.6 notes/s on the "other" stem where Basic Pitch found
 * 2.5-3.8/s (apparently little or no piano in them).
 */
export const PIANO_PART_FEW_NOTES_PER_SECOND = 0.5;
/**
 * The piano part counts as empty when its peak is under 0.01 or its level (stemLevelDb) is more than
 * this far below the recording's: what is left is separation residue.
 */
export const PIANO_PART_MIN_DB = -40;

/** Whether a separated piano part holds nothing to transcribe (PIANO_PART_MIN_DB). */
export function pianoPartEmpty(part: Float32Array, mix: Float32Array): boolean {
  return analyzeLevel(part).peak < 0.01 || stemLevelDb(part, mix) < PIANO_PART_MIN_DB;
}

/** TranscriptionInfo.separation of a piano-part import. */
function pianoPartInfo(sep: SeparationResult, bassRemoved: boolean): NonNullable<TranscriptionInfo['separation']> {
  return {
    engine: sep.engine,
    vocals: false,
    pianoPart: true,
    singing: sep.vocalPresence.present,
    bassRemoved,
    ms: Math.round(sep.ms),
    ...(sep.threads ? { threads: sep.threads } : {}),
  };
}

/**
 * Basic Pitch on the separated piano part (pianoPartStem) with the user's "Piano solo" parameters, one
 * pass: no vocal pass, no melody line, nothing added back, none of the "Full song" stem passes.
 * `mix`: the recording at 22.05 kHz (only for the empty-part check).
 */
async function transcribePianoPart(
  mix: Float32Array,
  sep: SeparationResult,
  duration: number,
  params: ExtractionParams,
  onProgress: (e: ProgressEvent) => void,
  signal: AbortSignal | undefined,
  warnings: string[],
  t0: number,
): Promise<TranscriptionResult> {
  const { audio, bassRemoved } = pianoPartStem(sep);
  if (pianoPartEmpty(audio, mix)) throw new Error(PIANO_PART_EMPTY);
  if (!bassRemoved && sep.engine === 'scnet-server') warnings.push(PIANO_PART_OLD_SERVER);
  const separation = pianoPartInfo(sep, bassRemoved);
  const drums = sep.drumOnsets;
  normalise(audio);
  const result = await runModel(audio, params, onProgress, signal, 'Finding the piano notes');
  onProgress({ stage: 'arranging', progress: null, detail: 'Cleaning notes, assigning hands, tracking beats' });
  const accomp = accompFromRaw(result.notes, result.leadNotes, result.rms, params, duration, {
    frames: result.frames,
    onsets: result.onsets,
    nFrames: result.nFrames,
    drums,
    separated: true,
  });
  const notes = accomp.notes;
  if (result.backend === 'cpu') {
    warnings.push('Ran on the CPU fallback backend (no WebGL/WASM available); transcription was slower than usual.');
  }
  if (notes.length === 0) warnings.push('No notes were detected. Try the "Sensitive" detection preset.');
  const tempo = transcriptionTempo(accomp.main, notes, duration);
  if (tempo.confidence < 0.15) warnings.push('Tempo could not be detected reliably; the beat grid and quantization may be off.');
  const meanConf = result.notes.length ? result.notes.reduce((s, n) => s + n.amplitude, 0) / result.notes.length : 0;
  return {
    notes,
    duration,
    tempo,
    key: openingKey(notes),
    posteriors: { ...toStored(result, drums?.length ? drums : undefined), separated: true },
    info: {
      method: 'basic-pitch',
      estimated: true,
      params,
      backend: result.backend,
      processingMs: Math.round(performance.now() - t0),
      separated: true,
      separation,
      warnings,
      confidence: Math.round(meanConf * 100) / 100,
    },
  };
}

// ---------------------------------------------------------------- "Full song" with the band model

/** Shown when the band model could not run (the song gets the Basic Pitch Full song result). */
export const BAND_MODEL_FAILED = 'The band model could not run, so this song uses the older Full song method.';

/**
 * Left-hand notes of a band-model song are played this much softer (velocity factor), so the tune on top
 * stands out: the band model writes every instrument, and the low ones (bass, chords, pads) otherwise cover
 * it. The owner's listening test on a band song, 2026-12-05: the right hand "almost perfect", the left hand
 * too loud; 0.6 (about 3 dB quieter below middle C) was the version kept.
 */
export const BAND_LEFT_HAND_VELOCITY = 0.6;

/** Progress text of the band model run. */
export function bandDetail(e: { stage: 'loading-model' | 'analyzing'; loaded?: number; total?: number; done?: number; segments?: number }): string {
  if (e.stage === 'loading-model') {
    if (e.total && e.loaded !== undefined && e.loaded < e.total) return `Downloading the band model, once (${Math.round(e.loaded / 1e6)} of ${Math.round(e.total / 1e6)} MB)`;
    return 'Loading the band model';
  }
  return e.segments ? `Listening to the band (part ${Math.min(e.segments, (e.done ?? 0) + 1)} of ${e.segments})` : 'Listening to the band';
}

/** The band model on `audio` (at BP_SAMPLE_RATE, not changed), its notes; the worker is released afterwards. */
async function runBandModel(
  audio: Float32Array,
  duration: number,
  onProgress: (e: ProgressEvent) => void,
  signal: AbortSignal | undefined,
  modelUrl?: string,
): Promise<{ notes: Note[]; threads: number }> {
  onProgress({ stage: 'analyzing', progress: null, detail: 'Loading the band model' });
  let runPianoSpecialist: typeof import('../pianoSpecialist').runPianoSpecialist;
  try {
    ({ runPianoSpecialist } = await import('../pianoSpecialist'));
  } catch (err) {
    throw new Error(SPECIALIST_CODE_FAILED, { cause: err });
  }
  const a16 = await resampleToAsync(audio, BP_SAMPLE_RATE, SPECIALIST_SAMPLE_RATE, { signal });
  if (signal?.aborted) throw aborted();
  const run = await runPianoSpecialist(
    a16,
    // one stage for download and listening: the plan's "analyzing" step (the vocal pass may have used it already)
    (e) => onProgress({ stage: 'analyzing', progress: e.stage === 'analyzing' ? e.progress : null, detail: bandDetail(e) }),
    signal,
    { release: true, transfer: true, model: 'band', ...(modelUrl ? { modelUrl } : {}) },
  );
  return { notes: specialistNotes(run, duration, 'band'), threads: run.threads };
}

/**
 * The band model's notes (and the sung line, when there is one) → the import's result: the sung line merged
 * on top with its collisions removed and the hands assigned as for Basic Pitch's accompaniment (mergeMelody),
 * the left hand played softer (BAND_LEFT_HAND_VELOCITY), the tempo from the band model's notes.
 */
export function bandNotes(band: Note[], melody: Note[], duration: number): Note[] {
  return mergeMelody(band, melody, duration).map((n) =>
    n.hand === 'L' && n.role !== 'melody' && n.vel !== undefined ? { ...n, vel: Math.round(n.vel * BAND_LEFT_HAND_VELOCITY * 1000) / 1000 } : n,
  );
}

function bandResult(
  band: { notes: Note[]; threads: number },
  melody: Note[],
  duration: number,
  params: ExtractionParams,
  warnings: string[],
  t0: number,
  sep: SeparationResult | null,
  vocalsBack: boolean,
  vocal: ModelRun | null,
  separationFailure: TranscriptionResult['separationFailure'],
): TranscriptionResult {
  const notes = bandNotes(band.notes, melody, duration);
  if (vocal && !melody.length) warnings.push('Singing was detected but no clear melody line could be extracted from it.');
  if (notes.length === 0) warnings.push('No notes were detected.');
  const tempo = transcriptionTempo(band.notes, notes, duration);
  if (tempo.confidence < 0.15) warnings.push('Tempo could not be detected reliably; the beat grid and quantization may be off.');
  return {
    notes,
    duration,
    tempo,
    key: openingKey(notes),
    info: {
      method: 'basic-pitch',
      estimated: true,
      params,
      backend: band.threads > 1 ? `wasm (${band.threads} threads)` : 'wasm',
      processingMs: Math.round(performance.now() - t0),
      bandModel: { v: 1, status: 'ok' },
      ...(sep
        ? {
            separated: true,
            separation: {
              engine: sep.engine,
              vocals: melody.length > 0,
              ...(vocalsBack ? { vocalsInAccomp: true } : {}),
              ms: Math.round(sep.ms),
              ...(sep.threads ? { threads: sep.threads } : {}),
            },
          }
        : {}),
      warnings,
    },
    ...(separationFailure ? { separationFailure } : {}),
  };
}

// ---------------------------------------------------------------- "Full song" with the band cover model

/** Shown when the band cover model could not run (the song gets the older band model's notes, arranged by Cover v2). */
export const COVER_MODEL_FAILED = 'The band model could not make its piano cover, so this song uses the earlier band model method.';

/** Progress text of the band cover model run. */
export function coverDetail(e: { stage: 'loading-model' | 'analyzing'; loaded?: number; total?: number; done?: number; segments?: number }): string {
  if (e.stage === 'loading-model') return bandDetail(e);
  return e.segments ? `Arranging the band for piano (part ${Math.min(e.segments, (e.done ?? 0) + 1)} of ${e.segments})` : 'Arranging the band for piano';
}

/**
 * The band cover model on the whole recording (16 kHz, handed to its worker): its notes, and its beat outputs when the
 * file has them. The worker is released afterwards.
 */
async function runCoverModel(
  audio16k: Float32Array,
  duration: number,
  onProgress: (e: ProgressEvent) => void,
  signal: AbortSignal | undefined,
  modelUrl?: string,
): Promise<{ notes: Note[]; threads: number; beat?: Float32Array; downbeat?: Float32Array }> {
  onProgress({ stage: 'analyzing', progress: null, detail: 'Loading the band model' });
  let runPianoSpecialist: typeof import('../pianoSpecialist').runPianoSpecialist;
  try {
    ({ runPianoSpecialist } = await import('../pianoSpecialist'));
  } catch (err) {
    throw new Error(SPECIALIST_CODE_FAILED, { cause: err });
  }
  if (signal?.aborted) throw aborted();
  const run = await runPianoSpecialist(
    audio16k,
    (e) => onProgress({ stage: 'analyzing', progress: e.stage === 'analyzing' ? e.progress : null, detail: coverDetail(e) }),
    signal,
    { release: true, transfer: true, model: 'cover', ...(modelUrl ? { modelUrl } : {}) },
  );
  return { notes: specialistNotes(run, duration, 'cover'), threads: run.threads, ...(run.beat && run.downbeat ? { beat: run.beat, downbeat: run.downbeat } : {}) };
}

/**
 * The band cover model's notes (and the sung line, when there is one) -> the song's notes: the sung line merged on
 * top with its collisions removed and the hands assigned (mergeMelody), every note at the model's own loudness. The
 * cover itself is made from these notes by music/modelCover.ts.
 */
export function coverSongNotes(model: Note[], melody: Note[], duration: number): Note[] {
  return mergeMelody(model, melody, duration);
}

/**
 * The import's result for the band cover model. The beats and bar lines come from the model's beat outputs on the
 * whole recording (c1Tempo); when they hold fewer than 8 beats (or the file has none), from the beat tracker on its
 * notes, and then the barline model (transcribeAudio).
 */
function coverResult(
  cover: { notes: Note[]; threads: number; beat?: Float32Array; downbeat?: Float32Array },
  melody: Note[],
  duration: number,
  params: ExtractionParams,
  warnings: string[],
  t0: number,
  sep: SeparationResult | null,
  vocalsBack: boolean,
  vocal: ModelRun | null,
  separationFailure: TranscriptionResult['separationFailure'],
): TranscriptionResult {
  const notes = coverSongNotes(cover.notes, melody, duration);
  if (vocal && !melody.length) warnings.push('Singing was detected but no clear melody line could be extracted from it.');
  if (notes.length === 0) warnings.push('No notes were detected.');
  const modelTempo = cover.beat && cover.downbeat ? c1Tempo(cover.beat, cover.downbeat, duration) : null;
  const tempo = modelTempo ?? transcriptionTempo(cover.notes, notes, duration);
  if (tempo.confidence < 0.15) warnings.push('Tempo could not be detected reliably; the beat grid and quantization may be off.');
  return {
    notes,
    duration,
    tempo,
    key: openingKey(notes),
    info: {
      method: 'basic-pitch',
      estimated: true,
      params,
      backend: cover.threads > 1 ? `wasm (${cover.threads} threads)` : 'wasm',
      processingMs: Math.round(performance.now() - t0),
      bandModel: { v: 1, status: 'ok', cover: true, ...(modelTempo ? { beats: true as const } : {}) },
      ...(sep
        ? {
            separated: true,
            separation: {
              engine: sep.engine,
              vocals: melody.length > 0,
              ...(vocalsBack ? { vocalsInAccomp: true } : {}),
              ms: Math.round(sep.ms),
              ...(sep.threads ? { threads: sep.threads } : {}),
            },
          }
        : {}),
      warnings,
    },
    ...(separationFailure ? { separationFailure } : {}),
  };
}

// ---------------------------------------------------------------- "Full song + piano model"

/** Shown when the blend's piano model could not run (the song gets the standard Full song result). */
export const PIANO_BLEND_FAILED = 'The piano model could not run, so this song uses the standard Full song result.';
/** Shown when the blend was asked for but the song has a sung line (the singer carries the tune). */
export const PIANO_BLEND_SUNG = 'The piano model is only added to instrumental songs. This song has singing, so it uses the standard Full song result.';
/** Shown when the blend was asked for on a song over EXTRA_STEM_PASS_MAX_SECONDS. */
export const PIANO_BLEND_LONG = 'Songs over 10 minutes use the standard Full song result, without the piano model.';
/** Shown when the blend was asked for on a device with little memory (phones). */
export const PIANO_BLEND_LOW_MEMORY = 'The piano model is skipped on this device to save memory, so this song uses the standard Full song result.';
/** Shown when the blend was asked for with a mode that has no tune pass. */
export const PIANO_BLEND_PRESET = 'The piano model is only added in Full song mode, so this song uses the standard result.';
/** Shown when the blend was asked for but the song could not be separated in the browser. */
export const PIANO_BLEND_NO_STEMS = 'The piano model needs the separated instrument parts, so this song uses the standard Full song result.';

/**
 * Whether the "Full song + piano model" blend runs for an import (asked for, and): the "Full song"
 * preset's stem passes run (extraStemPasses: not on memory-constrained devices, at most
 * EXTRA_STEM_PASS_MAX_SECONDS), the song was separated in the browser with a bass stem (server stems
 * have none), and there is no sung line (the singer carries the tune there).
 */
export function pianoBlendRuns(params: ExtractionParams, duration: number, constrained: boolean, s: { separated: boolean; bassStem: boolean; sung: boolean }): boolean {
  return extraStemPasses(params, duration, constrained) && s.separated && s.bassStem && !s.sung;
}

/** Progress text of the blend's piano model run (stage 'piano-model'). */
export function blendDetail(e: { stage: 'loading-model' | 'analyzing'; loaded?: number; total?: number; done?: number; segments?: number }): string {
  if (e.stage === 'loading-model') {
    if (e.total && e.loaded !== undefined && e.loaded < e.total) return `Downloading the piano model (${Math.round(e.loaded / 1e6)} of ${Math.round(e.total / 1e6)} MB)`;
    return 'Preparing the piano model';
  }
  return e.segments ? `Analyzing segment ${Math.min(e.segments, (e.done ?? 0) + 1)} of ${e.segments}` : 'Analyzing';
}

/**
 * The piano model on the 16 kHz other stem (handed to its worker), its notes with the evidence the
 * blend uses (music/pianoBlend.ts specNotesFromOutputs); the output maps are dropped. The worker is
 * released afterwards (the Studio opens next).
 */
async function runBlendModel(audio16k: Float32Array, duration: number, onProgress: (e: ProgressEvent) => void, signal: AbortSignal | undefined, modelUrl?: string): Promise<SpecNote[]> {
  onProgress({ stage: 'piano-model', progress: null, detail: 'Preparing the piano model' });
  let runPianoSpecialist: typeof import('../pianoSpecialist').runPianoSpecialist;
  try {
    ({ runPianoSpecialist } = await import('../pianoSpecialist'));
  } catch (err) {
    throw new Error(SPECIALIST_CODE_FAILED, { cause: err });
  }
  if (signal?.aborted) throw aborted();
  const run = await runPianoSpecialist(
    audio16k,
    (e) => onProgress({ stage: 'piano-model', progress: e.progress, detail: blendDetail(e) }),
    signal,
    { release: true, transfer: true, ...(modelUrl ? { modelUrl } : {}) },
  );
  return specNotesFromOutputs(run, duration);
}

// ---------------------------------------------------------------- piano specialist

/** What the pipeline uses of lib/pianoSpecialist's result (see pianoSpecialist/protocol.ts). */
type SpecialistRun = RegressionOutputs & { ms: number; threads: number };

/**
 * Specialist notes → the app's notes. None of the Basic Pitch cleanup is applied: its fragment and
 * continuation merges, harmonic suppression and short-quiet filter are fixes for Basic Pitch's
 * posteriors. Measured on the first 90 s of 3 MAESTRO pieces (onset F1@50 ms vs the exact MIDI):
 * none 0.970 / 0.965 / 0.991; the short-quiet filter drops correct soft notes (Mozart 0.991 →
 * 0.936); harmonic suppression changes nothing beyond ±0.001. Only notes past the end are dropped.
 */
export function specialistNotes(run: RegressionOutputs, duration: number, model: ModelKey = 'high'): Note[] {
  return regressionToNotes(run, MODELS[model].thresholds).filter((n) => n.start < duration);
}

/** Progress text for the piano specialist: real download bytes, then the 10 s parts done. */
export function specialistDetail(e: { stage: 'loading-model' | 'analyzing'; loaded?: number; total?: number; done?: number; segments?: number }): string {
  if (e.stage === 'loading-model') {
    if (e.total && e.loaded !== undefined && e.loaded < e.total) {
      return `Downloading the piano model, once (${Math.round(e.loaded / 1e6)} of ${Math.round(e.total / 1e6)} MB)`;
    }
    return 'Loading the piano model';
  }
  return e.segments ? `Listening to the piano (part ${Math.min(e.segments, (e.done ?? 0) + 1)} of ${e.segments})` : 'Listening to the piano';
}

/**
 * The error text for a failed piano-specialist run: out-of-memory errors of onnxruntime / Emscripten /
 * V8 (or a worker that died without a message) get plain advice instead of the engine's text; the
 * worker's own download / checksum errors are already plain and are kept.
 */
export function specialistFailureMessage(err: unknown, model: ModelKey = 'high'): string {
  const e = err as Error | undefined;
  const msg = e?.message ?? String(err);
  if (MEMORY_ERROR.test(`${e?.name ?? ''} ${msg}`)) {
    return model === 'high'
      ? 'The High accuracy piano model ran out of memory on this device. Close other tabs and try again, or pick the Normal piano model.'
      : 'The piano model ran out of memory on this device. Close other tabs and try again.';
  }
  return msg;
}

/** The on-demand load of the specialist's code failed (offline, or a tab left open across an app update). */
export const SPECIALIST_CODE_FAILED =
  'Could not load the piano model’s code. Check your internet connection, reload the page and try again.';

async function transcribeWithSpecialist(
  blob: Blob,
  onProgress: (e: ProgressEvent) => void,
  signal: AbortSignal | undefined,
  opts: TranscribeOptions,
  t0: number,
): Promise<TranscriptionResult> {
  onProgress({ stage: 'decoding', progress: null, detail: 'Reading the audio' });
  // "Remove singing and drums": separate first, then the model hears only the piano part
  const wantsPart = !!opts.pianoPart && !!(opts.separate || opts.stems || opts.separation);
  // only the mono samples and the duration are kept (the AudioBuffer is not)
  let audio: Float32Array | null;
  let duration: number;
  const warnings: string[] = [];
  let separation: TranscriptionInfo['separation'];
  let separationFailure: TranscriptionResult['separationFailure'];
  if (wantsPart) {
    // at the separation's rate (its stems are on this timebase); the model's 16 kHz input is made below
    let mix: Float32Array | null;
    ({ audio: mix, duration } = await decodeMono(blob, BP_SAMPLE_RATE));
    if (signal?.aborted) throw aborted();
    const level = analyzeLevel(mix);
    if (level.peak < 0.01) throw new Error('The audio is silent or nearly silent, so there are no notes to find.');
    if (level.rms < 0.01) warnings.push('The recording is very quiet; quiet notes may be missed.');
    let sep: SeparationResult | null;
    ({ sep, failure: separationFailure } = await separateFor(blob, duration, opts, onProgress, signal, warnings, true));
    if (sep) {
      if (sep.sampleRate !== BP_SAMPLE_RATE) throw new Error(`Separated stems have an unexpected sample rate (${sep.sampleRate} Hz).`);
      const part = pianoPartStem(sep);
      if (pianoPartEmpty(part.audio, mix)) throw new Error(PIANO_PART_EMPTY);
      if (!part.bassRemoved && sep.engine === 'scnet-server') warnings.push(PIANO_PART_OLD_SERVER);
      separation = pianoPartInfo(sep, part.bassRemoved);
      // from here only the piano part is kept (the separation worker has already ended and freed its memory)
      mix = null;
      sep = null;
      // the normal model's worker is not used on this path: on small-memory devices its memory goes back first
      const device = pageDeviceInfo();
      if (device && isMemoryConstrained(device)) transcriber.releaseIfIdle();
      onProgress({ stage: 'loading-model', progress: null, detail: 'Preparing the piano part' });
      audio = await resampleToAsync(part.audio, BP_SAMPLE_RATE, SPECIALIST_SAMPLE_RATE, { signal });
    } else {
      // separation did not run (a warning says why): the whole recording, as without the option
      mix = null;
      ({ audio } = await decodeMono(blob, SPECIALIST_SAMPLE_RATE));
    }
    if (signal?.aborted) throw aborted();
    opts.onPhase?.('piano-model');
  } else {
    ({ audio, duration } = await decodeMono(blob, SPECIALIST_SAMPLE_RATE));
    if (signal?.aborted) throw aborted();
    const level = analyzeLevel(audio);
    if (level.peak < 0.01) throw new Error('The audio is silent or nearly silent, so there are no notes to find.');
    if (level.rms < 0.01) warnings.push('The recording is very quiet; quiet notes may be missed.');
    if (opts.separate || opts.stems || opts.separation) warnings.push('"Separate vocals & drums" is not used with the piano solo models.');
  }
  // (not normalised: the model was trained on, and the reference runs on, the recording's own level;
  // a separated piano part keeps the mix's scale)

  // Any length runs, also on phones: the picker warns that long recordings might not work with High accuracy
  // on phones with little memory (PTI_CONSTRAINED_MAX_SECONDS), and if the tab is killed the interrupted-import
  // notice offers the Normal piano model.

  const pianoModel = opts.pianoModel ?? 'high';
  onProgress({ stage: 'loading-model', progress: null, detail: 'Loading the piano model' });
  // loaded on demand: the model's runtime is only downloaded when someone asks for it
  let runPianoSpecialist: typeof import('../pianoSpecialist').runPianoSpecialist;
  try {
    ({ runPianoSpecialist } = await import('../pianoSpecialist'));
  } catch (err) {
    throw new Error(SPECIALIST_CODE_FAILED, { cause: err });
  }
  if (signal?.aborted) throw aborted();
  let run: SpecialistRun;
  try {
    run = await runPianoSpecialist(
      audio,
      (e) => onProgress({ stage: e.stage, progress: e.progress, detail: specialistDetail(e) }),
      signal,
      // the Studio opens right after: free the model's memory now instead of keeping the worker warm;
      // the samples are handed to the worker (the pipeline only needs the duration from here on)
      { release: true, transfer: true, model: pianoModel },
    );
  } catch (err) {
    if ((err as Error)?.name === 'AbortError' || signal?.aborted) throw err;
    console.warn('[transcription] piano model failed', err);
    throw new Error(specialistFailureMessage(err, pianoModel), { cause: err });
  }
  audio = null;
  if (signal?.aborted) throw aborted();

  onProgress({ stage: 'arranging', progress: null, detail: 'Assigning hands, tracking beats' });
  const cleaned = specialistNotes(run, duration, pianoModel);
  const notes = pianoHands(cleaned);
  if (notes.length === 0) warnings.push('No notes were detected. Is this a piano recording? If it has singing or other instruments, try “Full song”.');
  else if (separation && notes.length < PIANO_PART_FEW_NOTES_PER_SECOND * duration) warnings.push(PIANO_PART_FEW_NOTES);
  const tempo = transcriptionTempo(notes, notes, duration);
  if (tempo.confidence < 0.15) warnings.push('Tempo could not be detected reliably; the beat grid and quantization may be off.');
  // the model's notes end where the sound stops (pedal included): drawn, written and practiced as
  // played, with the pedal heard in the recording carrying the sound (docs/TRANSCRIPTION.md "Note length")
  const played = asPlayed(notes);
  return {
    notes: played.notes,
    pedal: played.pedal,
    duration,
    tempo,
    key: openingKey(notes),
    info: {
      method: 'piano-specialist',
      pianoModel,
      estimated: true,
      // (no detection params: Basic Pitch's thresholds do not apply)
      backend: run.threads > 1 ? `wasm (${run.threads} threads)` : 'wasm',
      processingMs: Math.round(performance.now() - t0),
      ...(separation ? { separated: true, separation } : {}),
      warnings,
    },
    ...(separationFailure ? { separationFailure } : {}),
  };
}

/** Decode at a model's rate and mix down; only the mono samples and the duration are kept. */
async function decodeMono(blob: Blob, sampleRate: number): Promise<{ audio: Float32Array; duration: number }> {
  const buffer = await decodeToRate(blob, sampleRate);
  return { audio: mixToMono(buffer), duration: buffer.duration };
}

async function extractRaw(post: StoredPosteriors, params: ExtractionParams): Promise<{ notes: RawNoteEvent[]; leadNotes?: RawNoteEvent[] }> {
  const frames = post.frames.slice();
  const onsets = post.onsets.slice();
  const res = await transcriber.run(
    { type: 'extract', frames, onsets, nFrames: post.nFrames, options: toWorkerOptions(params), leadOptions: leadWorkerOptions(params) },
    [frames.buffer, onsets.buffer],
    () => {},
    undefined,
    'extracted',
  );
  return { notes: res.notes, leadNotes: res.leadNotes };
}

export interface ReextractOptions {
  /** The song's current melody notes (role 'melody'), kept as they are and merged back on the right hand. */
  melody?: Note[];
}

/**
 * Re-run note extraction on stored posteriors with new parameters (no model inference).
 * For a separated song `post` holds the accompaniment (and the drum onset envelope); the melody
 * line is kept from `melody` and merged back on the right hand.
 */
export async function reextractNotes(
  post: StoredPosteriors,
  params: ExtractionParams,
  duration: number,
  opts: ReextractOptions = {},
): Promise<Note[]> {
  return (await reextract(post, params, duration, opts)).notes;
}

/** reextractNotes plus the tempo made exactly as an import does (tracked from the accompaniment only, then the barline model). */
export async function redetectNotes(
  post: StoredPosteriors,
  params: ExtractionParams,
  duration: number,
  opts: ReextractOptions = {},
  signal?: AbortSignal,
): Promise<{ notes: Note[]; tempo: TempoInfo; blend?: BlendCounts }> {
  const { main, notes, blend } = await reextract(post, params, duration, opts);
  const tempo = await withModelBars(transcriptionTempo(main, notes, duration), notes, duration, signal);
  return { notes, tempo, ...(blend ? { blend } : {}) };
}

/**
 * TranscriptionInfo.pianoBlend after a re-detection: the new counts where the blend ran again, the
 * failure where the piano model had not run on import, and none otherwise (another preset, a sung line).
 */
export function redetectedBlendInfo(before: PianoBlendInfo | undefined, blend: BlendCounts | undefined): PianoBlendInfo | undefined {
  if (blend) return { v: 1, status: 'ok', input: 'other', ...blend };
  return before?.status === 'failed' ? before : undefined;
}

/** Whether the piano-model blend added anything (the song is labeled "Full song + piano model"). */
export function blendAddedNotes(b: PianoBlendInfo | undefined): boolean {
  return b?.status === 'ok' && b.fills + b.leadAdded + (b.restrikes ?? 0) + b.octaveFixes > 0;
}

/** The clean context of stored posteriors (re-detection): the same evidence an import passes to accompFromRaw. */
export function storedContext(post: StoredPosteriors): CleanContext {
  return {
    frames: post.frames,
    onsets: post.onsets,
    nFrames: post.nFrames,
    drums: post.drums,
    bass: post.bass,
    leadPitch: post.leadPitch,
    separated: !!post.separated,
    ...(post.specialist?.length ? { specialist: unpackSpecNotes(post.specialist) } : {}),
  };
}

async function reextract(post: StoredPosteriors, params: ExtractionParams, duration: number, opts: ReextractOptions): Promise<{ main: Note[]; notes: Note[]; blend?: BlendCounts }> {
  const raw = await extractRaw(post, params);
  const melody = (opts.melody ?? []).filter((n) => n.role === 'melody').map((n) => ({ ...n, hand: 'R' as const }));
  const accomp = accompFromRaw(raw.notes, raw.leadNotes, post.rms, params, duration, storedContext(post), { melody });
  return { main: accomp.main, notes: mergeMelody(accomp.notes, melody, duration), ...(accomp.blend ? { blend: accomp.blend } : {}) };
}
