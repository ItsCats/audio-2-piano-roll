/**
 * Piano-roll video rendering.
 *
 * Primary path (Chrome, Edge, Firefox 130+, Safari 16.4+): frame-exact, faster-or-slower-
 * than-real-time rendering with WebCodecs via mediabunny.
 *   1. Audio is rendered offline with the same piano engine (chunked, bounded memory)
 *      and encoded to AAC (MP4; WASM encoder fallback) or Opus (WebM).
 *   2. Each video frame is drawn by the same renderer as the live Studio at an exact
 *      timestamp (frame i ↔ t = i / fps), so audio and video are locked by construction.
 *   3. The muxed file is streamed to the Origin Private File System when available, so
 *      long exports don't have to fit in RAM.
 *
 * Optional original recording (songs imported from audio): decoded once at 48 kHz and added
 * sample by sample at the song time the picture shows (src/lib/export/originalMix.ts). Only at
 * 100 % speed; it is dropped before the video frames are drawn.
 *
 * Optional title page / end card (src/lib/render/titleCard/exportHooks.ts): the roll export is
 * unchanged; the cards wrap its audio and video tracks (everything moves by the title's length).
 *
 * Optional hands video (src/lib/handcam): a video of the player's hands, decoded frame by frame in step
 * with the timeline (video time = song time + offset), straightened and shown under the falling notes
 * ('bottom', the notes land on the real keys) or in a corner ('pip'). Its sound can be the sound track
 * (sample-exact, through the same mixing as the original recording). Speed is locked to 100 %.
 *
 * Optional watermark (src/lib/watermark): a text line and/or logo over every roll frame (and the cards).
 *
 * Fallback (no WebCodecs): real-time capture with MediaRecorder (WebM), piano only.
 */
import {
  ALL_FORMATS,
  AudioSample,
  AudioSampleSource,
  BlobSource,
  BufferTarget,
  CanvasSink,
  CanvasSource,
  Input,
  Mp4OutputFormat,
  Output,
  StreamTarget,
  WebMOutputFormat,
  canEncodeAudio,
  getFirstEncodableVideoCodec,
  type AudioCodec,
  type VideoCodec,
} from 'mediabunny';
import type { Difficulty, Song } from '../music/types';
import type { VisualSettings } from '../render/settings';
import type { AudioSettings } from '../audio/types';
import { PianoRollRenderer } from '../render/renderer';
import { renderOfflineChunks } from '../audio/offlineRender';
import { PianoEngine } from '../audio/pianoEngine';
import { buildEvents } from '../audio/events';
import { getAudio, getHandVideoBlob, getMedia } from '../storage/db';
import { decodeToRate } from '../transcription/decode';
import { isMemoryConstrained, pageDeviceInfo } from '../transcription/backendChoice';
import { withWebmDuration } from './webmDuration';
import { isAppleWebKit, recorderMimeOrder, recorderVideoCodec } from './recorderFormat';
import { outputSize, type ExportSettings, type ExportSound } from './types';
import { prepareTitleCards, type TitleCardHooks, type TitleCardJob } from '../render/titleCard/exportHooks';
import { STEP_TIMEOUT_MS, abortError, finalizeTimeoutMs, guardStep, pageBreather, settleWithin, untilAborted } from './guard';
import { openExportFile } from './exportFiles';
import {
  EXPORT_SAMPLE_RATE,
  createLimiter,
  effectiveRate,
  effectiveSound,
  exportTimeline,
  fadeGain,
  flushTinyInPlace,
  mixOriginal,
  neededSpan,
  originalGain,
  shouldDownmix,
  soundWithoutPiano,
  trimOriginal,
  usesHandsSound,
  usesOriginalRecording,
  type ExportTimeline,
  type OriginalSource,
} from './originalMix';
import type { Corner, HandVideo, HandsLayout } from '../handcam/types';
import type { WatermarkSettings } from '../watermark/types';
import { watermarkActive } from '../watermark/types';
import { watermarkBand, displayText, logoClearOf } from '../watermark/layout';
import { watermarkPainter, type WatermarkPainter } from '../watermark/draw';
import type { Ctx2D } from '../render/color';
import type { HandsCompositor } from '../handcam/compose';
import type { FrameStream, HandFrames } from '../handcam/frames';
import { noteSpan } from '../handcam/calibration';

export interface ExportProgress {
  /** 'handsAudio': reading the hands video's sound; 'handsVideo': drawing frames while decoding the hands video */
  phase: 'preparing' | 'original' | 'handsAudio' | 'audio' | 'video' | 'handsVideo' | 'finalizing';
  fraction: number; // overall 0..1
  framesDone?: number;
  framesTotal?: number;
  renderFps?: number;
  etaSeconds?: number;
  /** average milliseconds per frame drawing the picture, and handing it to the video encoder */
  drawMs?: number;
  encodeMs?: number;
}

export interface ExportResult {
  blob: Blob;
  mime: string;
  extension: 'mp4' | 'webm';
  videoCodec: string;
  audioCodec: string;
  width: number;
  height: number;
  duration: number;
  method: 'webcodecs' | 'mediarecorder';
  /** what the sound track holds */
  sound: ExportSound;
  /** where the file is: in the browser's private storage (OPFS) or in memory */
  stored: 'disk' | 'memory';
  /** removes the file from the browser's storage once the video is no longer wanted (nothing for one in memory) */
  discard: () => Promise<void>;
}

export interface ExportJob {
  song: Song;
  difficulty: Difficulty;
  visual: VisualSettings;
  audio: AudioSettings;
  settings: ExportSettings;
  loop: { start: number; end: number } | null;
  /** optional title page / end card; absent = no change */
  titleCard?: TitleCardJob;
  signal?: AbortSignal;
  onProgress?: (p: ExportProgress) => void;
  /** loads the song's original recording (default: from storage); a test hook */
  loadOriginal?: () => Promise<Blob | undefined>;
  /** loads the song's hands video file (default: from storage); a test hook */
  loadHandVideo?: () => Promise<Blob | undefined>;
  /** the creator's watermark (absent or disabled: none) */
  watermark?: WatermarkSettings;
  /** loads the watermark logo (default: from the media store); a test hook */
  loadLogo?: (mediaId: string) => Promise<ImageBitmap | null>;
}

/** What the exported sound track holds for this job (piano only without WebCodecs or a recording). */
export function jobSound(job: Pick<ExportJob, 'song' | 'settings'>) {
  return effectiveSound(job.settings, { hasOriginal: !!job.song.hasAudio, webCodecs: webCodecsAvailable(), hasHandsSound: job.song.handVideo?.store === 'handcam' });
}

/** The hands video layout this job really uses ('off' without a video, or 'bottom' without a calibration). */
export function jobHandsLayout(job: Pick<ExportJob, 'song' | 'settings'>): HandsLayout {
  const hv = job.song.handVideo;
  const want = job.settings.handsLayout ?? 'off';
  if (!hv || want === 'off') return 'off';
  if (want === 'bottom' && !hv.calibration) return 'off';
  return want;
}

export const HANDS_NEED_WEBCODECS = 'Hands videos need a browser that can encode video (Chrome, Edge, Firefox, or Safari 16.4 or later).';
export const NO_HAND_VIDEO_MESSAGE = 'The hands video for this song is no longer saved. Add it again, or turn the hands video off.';

export { STALL_MESSAGE } from './guard';
export const NO_ORIGINAL_MESSAGE = 'The original recording for this song is no longer saved. Choose “Piano” to export without it.';
export const ORIGINAL_DECODE_MESSAGE = 'Couldn’t load the original song on this device. Choose “Piano” to export without it.';
/**
 * Best effort: stops the audio encoder by force (the WASM AAC encoder runs in a worker that would keep
 * running until the tab closes). Uses mediabunny internals, so every step is optional. The worker is
 * told it failed first: that rejects the commands it still holds, so a flush that was waiting on them
 * ends (terminate() alone would leave it waiting forever, and output.cancel() with it).
 */
function forceStopAudioEncoder(src: AudioSampleSource): void {
  try {
    const enc = (src as unknown as { _encoder?: { customEncoder?: { worker?: (Worker & { terminate?: () => void }) | null } | null; encoder?: { state?: string; close?: () => void } | null } })._encoder;
    const worker = enc?.customEncoder?.worker;
    if (worker) {
      try {
        if (typeof ErrorEvent !== 'undefined') worker.dispatchEvent?.(new ErrorEvent('error', { message: 'Export canceled' }));
      } catch {
        /* ignore */
      }
      worker.terminate?.();
    }
    if (enc?.encoder && enc.encoder.state !== 'closed') enc.encoder.close?.();
  } catch {
    /* ignore */
  }
}

/**
 * Best effort: closes the video encoder by force. Used when the end of the file is stuck on its flush
 * (a stalled hardware encoder): mediabunny can't cancel while finalizing, and closing the encoder
 * ends the flush with an error, after which mediabunny lets go of what it holds.
 */
function forceStopVideoEncoder(src: CanvasSource): void {
  try {
    const enc = (src as unknown as { _encoder?: { encoder?: { state?: string; close?: () => void } | null; alphaEncoder?: { state?: string; close?: () => void } | null } })._encoder;
    for (const e of [enc?.encoder, enc?.alphaEncoder]) if (e && e.state !== 'closed') e.close?.();
  } catch {
    /* ignore */
  }
}

/** how long a cancelled export may wait for the encoders to let go of their last blocks before they are stopped by force */
export const CLEAN_CANCEL_MS = 300;
/** the longest a cancelled export waits for its clean-up before it answers (the rest goes on in the background) */
export const CANCEL_ANSWER_MS = 1500;

/** Notes after the end of the exported range stay off screen while the ending rings out. */
function notesUpTo<T extends { start: number }>(notes: T[], end: number): T[] {
  return notes.some((n) => n.start > end) ? notes.filter((n) => n.start <= end) : notes;
}

/**
 * Throws away an export that failed or was cancelled: the encoders are released and the file is
 * closed and removed. On a cancel the encoders are healthy: they get a moment to finish the few
 * blocks they hold (otherwise their copies are never closed) and are stopped by force after that;
 * a failed (stalled) encoder is stopped by force at once. output.cancel() waits for the audio
 * encoder's flush, which with the WASM AAC encoder can be the whole song, so it is never waited on
 * for long: the file is closed by us, not by mediabunny.
 */
async function abandonOutput(output: Output, audioTrack: AudioSampleSource, videoTrack: CanvasSource, discard: () => Promise<void>, canceled: boolean): Promise<void> {
  // nothing to cancel while finalizing (mediabunny ignores it): the file is closed under it below, and the
  // encoders (whose flush the end of the file may be stuck on) are stopped at once
  const finalizing = output.state === 'finalizing' || output.state === 'finalized';
  const cancel = finalizing ? Promise.resolve() : output.cancel().catch(() => {});
  if (finalizing) forceStopVideoEncoder(videoTrack);
  if (finalizing || !canceled || !(await settleWithin(cancel, CLEAN_CANCEL_MS))) {
    forceStopAudioEncoder(audioTrack);
    await settleWithin(cancel, 1000);
  }
  await discard();
}

/** Heavy decodes (the whole original recording) one at a time, even when a cancelled export's is still running. */
let heavyDecode: Promise<void> = Promise.resolve();

/** Decodes the original recording at the export rate and keeps only the part this export can hear. */
async function loadOriginalSource(job: ExportJob, range: { start: number; end: number }, tl: ExportTimeline): Promise<OriginalSource> {
  let blob: Blob | undefined;
  try {
    blob = await (job.loadOriginal ?? (() => getAudio(job.song.id)))();
  } catch {
    blob = undefined;
  }
  if (!blob) throw new Error(NO_ORIGINAL_MESSAGE);
  if (job.signal?.aborted) throw abortError();
  // decoding can't be stopped part-way: a cancel stops waiting for it (the decoded sound is then dropped),
  // and the next export's decode waits until it has ended, so two never take up memory at once
  await untilAborted(heavyDecode, job.signal);
  const decoding = decodeToRate(blob, tl.sr);
  // only its end is waited for: the decoded sound itself must not be held here (.catch would keep it)
  heavyDecode = decoding.then(
    () => {},
    () => {},
  );
  let buffer: AudioBuffer | null;
  try {
    buffer = await untilAborted(decoding, job.signal);
  } catch (e) {
    if ((e as Error)?.name === 'AbortError') throw e;
    throw new Error(ORIGINAL_DECODE_MESSAGE, { cause: e });
  }
  blob = undefined;
  const device = pageDeviceInfo();
  const mono = shouldDownmix(buffer.duration, buffer.numberOfChannels, !!device && isMemoryConstrained(device));
  const src = trimOriginal(buffer, neededSpan(range, tl.lead, tl.tail, tl.rate), { mono });
  buffer = null; // only the part this export hears is kept
  return src;
}

/** The hands video's sound for the part of the song this export can hear (video time = song time + offset). */
async function loadHandsSound(job: ExportJob, hv: HandVideo, range: { start: number; end: number }, tl: ExportTimeline, onProgress: (f: number) => void): Promise<OriginalSource> {
  const blob = await (job.loadHandVideo ?? (() => getHandVideoBlob(job.song)))().catch(() => undefined);
  if (!blob) throw new Error(NO_HAND_VIDEO_MESSAGE);
  const device = pageDeviceInfo();
  const span = neededSpan(range, tl.lead, tl.tail, tl.rate);
  const { videoSoundForSpan } = await import('../handcam/media');
  return videoSoundForSpan(blob, hv.offset, span, tl.sr, {
    mono: !!device && isMemoryConstrained(device) && span.end - span.start > 4 * 60,
    signal: job.signal,
    onProgress,
  });
}

interface HandsRuntime {
  compositor: HandsCompositor;
  frames: HandFrames;
  stream: FrameStream | null;
  hv: HandVideo;
}

function disposeHands(h: HandsRuntime | null): void {
  h?.frames.dispose();
  h?.compositor.dispose();
}

/** Opens the hands video and builds the compositor (before the output file exists, so a failure leaves nothing). */
async function prepareHands(job: ExportJob, layout: HandsLayout, W: number, H: number, opts: { wmBand: number; pipBottom: number; hitLine: boolean }): Promise<HandsRuntime | null> {
  const hv = job.song.handVideo;
  if (layout === 'off' || !hv) return null;
  const blob = await (job.loadHandVideo ?? (() => getHandVideoBlob(job.song)))().catch(() => undefined);
  if (!blob) throw new Error(NO_HAND_VIDEO_MESSAGE);
  const [{ HandFrames: Frames }, { HandsCompositor: Compositor }] = await Promise.all([import('../handcam/frames'), import('../handcam/compose')]);
  const frames = await Frames.open(blob);
  try {
    const arr = job.song.arrangements[job.difficulty];
    const compositor = new Compositor(W, H, {
      layout: layout === 'bottom' ? 'bottom' : 'pip',
      cal: hv.calibration,
      display: { w: hv.displayW, h: hv.displayH },
      pipCorner: job.settings.pipCorner,
      pipSize: job.settings.pipSize,
      wmBand: opts.wmBand,
      pipBottom: opts.pipBottom,
      song: noteSpan(arr.notes),
      hitLine: opts.hitLine,
    });
    return { compositor, frames, stream: null, hv };
  } catch (e) {
    frames.dispose();
    throw e;
  }
}

/** The watermark painter for a W × H frame (fonts loaded first; never fails the export). */
async function prepareWatermark(job: ExportJob, W: number, H: number, ctx: Ctx2D, opts: { band: number; avoidBottom: number; pipCorner?: Corner | null }): Promise<{ painter: WatermarkPainter; logo: ImageBitmap | null } | null> {
  if (!job.watermark || !watermarkActive(job.watermark)) return null;
  const w = logoClearOf(job.watermark, opts.pipCorner);
  try {
    const text = displayText(w);
    if (text) {
      const { ensureFont } = await import('../render/titleCard/fonts');
      await ensureFont(w.font, w.font === 'cormorant' ? 600 : 400, text).catch(() => null);
    }
    let logo: ImageBitmap | null = null;
    if (w.logo) {
      const load = job.loadLogo ?? (async (id: string) => (await import('../watermark/logo')).loadLogo(id));
      logo = await load(w.logo.mediaId).catch(() => null);
    }
    const painter = watermarkPainter(w, W, H, ctx, { band: opts.band, avoidBottom: opts.avoidBottom, logo, logoAspect: logo ? logo.width / Math.max(1, logo.height) : 1 });
    return { painter, logo };
  } catch {
    return null;
  }
}

export function webCodecsAvailable(): boolean {
  return typeof VideoEncoder !== 'undefined' && typeof AudioEncoder !== 'undefined' && typeof OffscreenCanvas !== 'undefined';
}

/**
 * Song-time range shown in the video. `sound` is what the sound track holds: with the original
 * recording, "Full song" starts at 0 so a long intro before the first note is kept.
 */
export function exportRange(job: Pick<ExportJob, 'song' | 'settings' | 'loop'>, sound: ExportSound = 'piano'): { start: number; end: number } {
  const s = job.settings;
  if (s.range === 'loop' && job.loop) return { start: job.loop.start, end: job.loop.end };
  if (s.range === 'custom') {
    const start = Math.max(0, Math.min(s.customStart, job.song.duration));
    return { start, end: Math.max(start + 1, Math.min(s.customEnd, job.song.duration)) };
  }
  if (sound !== 'piano') return { start: 0, end: job.song.duration };
  // full song: trim leading silence
  const notes = job.song.arrangements.hard.notes;
  const first = notes.length ? Math.min(...notes.slice(0, 50).map((n) => n.start)) : 0;
  return { start: Math.max(0, first - 0.25), end: job.song.duration };
}

/** Visual settings used for export, derived from the Studio look plus export options. */
export function exportVisual(job: Pick<ExportJob, 'visual' | 'settings'>, handsLayout: HandsLayout = 'off'): VisualSettings {
  const v = job.visual;
  const s = job.settings;
  const range = s.keyboardRange === 'match' ? v.range : s.keyboardRange;
  // vertical videos have little width: fewer, wider keys look much better
  const portraitRange = s.orientation === 'portrait' && range === 'full' ? 'auto' : range;
  const out: VisualSettings = {
    ...v,
    range: portraitRange,
    showKeyboard: s.showKeyboard,
    keyboardHeight: s.orientation === 'portrait' ? Math.min(v.keyboardHeight, 0.12) : v.keyboardHeight,
  };
  if (handsLayout === 'bottom') {
    // the real keys light up and sparkle where the notes land (the export's own switches)
    const keyLight = s.handsKeyLight !== false;
    const sparkles = s.handsSparkles !== false;
    out.showKeyboard = true;
    out.particles = sparkles;
    out.effects = {
      ...v.effects,
      keyLight,
      keyLightIntensity: keyLight ? Math.max(0.6, v.effects.keyLightIntensity) : v.effects.keyLightIntensity,
      bursts: sparkles,
      burstIntensity: sparkles ? Math.max(0.5, v.effects.burstIntensity) : v.effects.burstIntensity,
    };
  }
  return out;
}

function bitrateFor(width: number, height: number, fps: number, quality: 'standard' | 'high'): number {
  // piano-roll content (flat colours, smooth motion) compresses well; these are generous
  const pixels = width * height;
  const base = pixels * fps * (quality === 'high' ? 0.075 : 0.045);
  return Math.round(Math.min(40e6, Math.max(2e6, base)));
}

async function pickCodecs(format: 'mp4' | 'webm', width: number, height: number, bitrate: number) {
  const video: VideoCodec[] = format === 'mp4' ? ['avc', 'hevc', 'vp9', 'av1'] : ['vp9', 'vp8', 'av1'];
  const videoCodec = await getFirstEncodableVideoCodec(video, { width, height, bitrate });
  let audioCodec: AudioCodec | null = null;
  if (format === 'mp4') {
    if (await canEncodeAudio('aac', { numberOfChannels: 2, sampleRate: 48000, bitrate: 192e3 })) audioCodec = 'aac';
    else {
      // register the WASM AAC encoder and try again
      const { registerAacEncoder } = await import('@mediabunny/aac-encoder');
      registerAacEncoder();
      if (await canEncodeAudio('aac', { numberOfChannels: 2, sampleRate: 48000, bitrate: 192e3 })) audioCodec = 'aac';
    }
    if (!audioCodec && (await canEncodeAudio('opus', { numberOfChannels: 2, sampleRate: 48000 }))) audioCodec = 'opus';
  } else if (await canEncodeAudio('opus', { numberOfChannels: 2, sampleRate: 48000 })) audioCodec = 'opus';
  return { videoCodec, audioCodec };
}

interface ExportTarget {
  target: BufferTarget | StreamTarget;
  getBlob: (mime: string) => Promise<Blob>;
  /** closes and removes the file (nothing for a video in memory) */
  discard: () => Promise<void>;
  stored: 'disk' | 'memory';
}

async function makeTarget(ext: string): Promise<ExportTarget> {
  // Stream to the Origin Private File System so large videos don't live in memory.
  const file = await openExportFile(ext);
  if (file) {
    return {
      target: new StreamTarget(file.writable, { chunked: true }),
      getBlob: async (mime) => new Blob([await file.getFile()], { type: mime }),
      discard: file.discard,
      stored: 'disk',
    };
  }
  const target = new BufferTarget();
  return {
    target,
    getBlob: async (mime) => new Blob([target.buffer!], { type: mime }),
    discard: async () => {},
    stored: 'memory',
  };
}

/** Old OPFS export files are removed on startup (exports are downloaded, not kept). */
export { cleanupExportFiles } from './exportFiles';

interface BackgroundProvider {
  kind: 'image' | 'video' | null;
  frameAt(t: number): Promise<CanvasImageSource | null>;
  dispose(): void;
}

async function backgroundProvider(visual: VisualSettings, timestamps: () => Iterable<number>): Promise<BackgroundProvider> {
  const bg = visual.background;
  const none: BackgroundProvider = { kind: null, frameAt: async () => null, dispose: () => {} };
  if (!bg.mediaId || (bg.kind !== 'image' && bg.kind !== 'video')) return none;
  const item = await getMedia(bg.mediaId);
  if (!item) return none;
  if (item.kind === 'image') {
    const bmp = await createImageBitmap(item.blob);
    return { kind: 'image', frameAt: async () => bmp, dispose: () => bmp.close() };
  }
  const input = new Input({ source: new BlobSource(item.blob), formats: ALL_FORMATS });
  const track = await input.getPrimaryVideoTrack();
  if (!track || !(await track.canDecode())) {
    input.dispose();
    return none;
  }
  const dur = await track.computeDuration();
  const sink = new CanvasSink(track, { width: Math.min(1920, track.displayWidth), height: Math.min(1080, track.displayHeight), fit: 'contain' });
  // decode frames sequentially for the exact (looped) timestamps we need
  const gen = sink.canvasesAtTimestamps(
    (function* () {
      for (const t of timestamps()) yield dur > 0 ? t % dur : 0;
    })(),
  );
  let last: CanvasImageSource | null = null;
  return {
    kind: 'video',
    frameAt: async () => {
      const r = await gen.next();
      if (!r.done && r.value) last = r.value.canvas as CanvasImageSource;
      return last;
    },
    dispose: () => {
      void gen.return(undefined).finally(() => input.dispose());
    },
  };
}

/** Loads the user's uploaded decal image (decal.source === 'image') as an ImageBitmap. */
async function loadDecalBitmap(visual: VisualSettings): Promise<ImageBitmap | null> {
  const d = visual.decal;
  if (d.source !== 'image' || !d.mediaId) return null;
  try {
    const item = await getMedia(d.mediaId);
    if (!item || item.kind !== 'image') return null;
    return await createImageBitmap(item.blob);
  } catch {
    return null; // a broken/missing decal shouldn't fail the whole export
  }
}

function applyDecal(renderer: PianoRollRenderer, bmp: ImageBitmap | null): void {
  if (bmp) renderer.setDecalImage(bmp, bmp.width, bmp.height);
  else renderer.setDecalImage(null);
}

export async function exportVideo(job: ExportJob): Promise<ExportResult> {
  const handsLayout = jobHandsLayout(job);
  if (!webCodecsAvailable()) {
    if (handsLayout !== 'off') throw new Error(HANDS_NEED_WEBCODECS);
    return exportWithMediaRecorder(job);
  }
  const { song, settings: s, signal } = job;
  const progress = (p: ExportProgress) => job.onProgress?.(p);
  progress({ phase: 'preparing', fraction: 0 });
  const { width, height } = outputSize(s);
  const fps = s.fps;
  const sound = jobSound(job);
  const range = exportRange(job, sound);
  const rate = effectiveRate(s, sound, handsLayout !== 'off');
  const sr = EXPORT_SAMPLE_RATE;
  const tl = exportTimeline(s, range, rate, sr);
  const { lead, tail, duration } = tl;
  const totalFrames = Math.ceil(duration * fps);
  const bitrate = bitrateFor(width, height, fps, s.quality);

  const { videoCodec, audioCodec } = await untilAborted(pickCodecs(s.format, width, height, bitrate), signal);
  if (!videoCodec) throw new Error(`This browser cannot encode ${s.format.toUpperCase()} video at ${width}×${height}. Try WebM or a lower resolution.`);
  if (!audioCodec) throw new Error('This browser cannot encode audio for this format. Try WebM.');

  // the original recording is decoded before the output file exists, so a failure leaves nothing behind
  let orig: OriginalSource | null = null;
  if (usesOriginalRecording(sound)) {
    progress({ phase: 'original', fraction: 0.005 });
    orig = await loadOriginalSource(job, range, tl);
    if (signal?.aborted) throw abortError();
  } else if (usesHandsSound(sound) && song.handVideo) {
    progress({ phase: 'handsAudio', fraction: 0.005 });
    orig = await untilAborted(
      loadHandsSound(job, song.handVideo, range, tl, (f) => progress({ phase: 'handsAudio', fraction: 0.005 + 0.02 * f })),
      signal,
    );
    if (signal?.aborted) throw abortError();
  }
  const origGain = originalGain(s, job.audio.originalVolume);

  // the hands video, the watermark: opened before the output file exists too
  const visual = exportVisual(job, handsLayout);
  const wm = job.watermark && watermarkActive(job.watermark) ? job.watermark : null;
  const wmBand = wm && handsLayout === 'bottom' ? watermarkBand(wm, width, height) : 0;
  const drawnKeys = visual.showKeyboard ? Math.round(height * visual.keyboardHeight) : 0;
  let hands: HandsRuntime | null = null;
  try {
    hands = await untilAborted(
      prepareHands(job, handsLayout, width, height, {
        wmBand,
        pipBottom: drawnKeys + (wm && wm.position[0] === 'b' ? Math.round(2.6 * 26 * (Math.min(width, height) / 1080) * wm.size) : 0),
        hitLine: visual.hitLine,
      }),
      signal,
      disposeHands,
    );
  } catch (e) {
    orig = null;
    throw e;
  }
  if (signal?.aborted) {
    disposeHands(hands);
    throw abortError();
  }

  const ext = s.format;
  const mime = s.format === 'mp4' ? 'video/mp4' : 'video/webm';
  let file: ExportTarget;
  try {
    file = await untilAborted(makeTarget(ext), signal, (t) => void t.discard());
  } catch (e) {
    disposeHands(hands);
    throw e;
  }
  const { target, getBlob, discard, stored } = file;
  // a codec or canvas that fails to set up: the empty file and the hands video are released
  let setup;
  try {
    setup = (() => {
      const output = new Output({
        format: s.format === 'mp4' ? new Mp4OutputFormat({ fastStart: target instanceof BufferTarget ? 'in-memory' : false }) : new WebMOutputFormat(),
        target,
      });

      const canvas = new OffscreenCanvas(width, height);
      const renderer = new PianoRollRenderer(canvas, visual);
      renderer.resize(width, height);
      const arr = song.arrangements[job.difficulty];
      renderer.setNotes(notesUpTo(arr.notes, range.end), arr.pedal, song.tempo, song.key);
      if (hands) renderer.setStage(hands.compositor.stage());
      const ctx2d = canvas.getContext('2d')!;
      const videoTrack = new CanvasSource(canvas, {
        codec: videoCodec,
        bitrate,
        keyFrameInterval: 2,
        latencyMode: 'quality',
      });
      output.addVideoTrack(videoTrack, { frameRate: fps });
      const audioTrack = new AudioSampleSource({ codec: audioCodec, bitrate: 192e3 });
      output.addAudioTrack(audioTrack);
      return { output, canvas, renderer, arr, ctx2d, videoTrack, audioTrack };
    })();
  } catch (e) {
    disposeHands(hands);
    await discard().catch(() => {});
    throw e;
  }
  const { output, canvas, renderer, arr, ctx2d, videoTrack, audioTrack } = setup;
  let mark: Awaited<ReturnType<typeof prepareWatermark>> = null;
  let cards: TitleCardHooks | null = null;
  // a cancel while the fonts, the logo or the title page load: nothing has been encoded yet
  const releaseEarly = async () => {
    mark?.logo?.close();
    cards?.dispose();
    renderer.setStage(null);
    disposeHands(hands);
    await abandonOutput(output, audioTrack, videoTrack, discard, true);
  };

  try {
    mark = await untilAborted(
      prepareWatermark(job, width, height, ctx2d, { band: wmBand, avoidBottom: handsLayout === 'bottom' ? 0 : drawnKeys, pipCorner: handsLayout === 'pip' ? (s.pipCorner ?? 'br') : null }),
      signal,
      (m) => m?.logo?.close(),
    );
  } catch (e) {
    await releaseEarly();
    throw e;
  }
  // ---- title page / end card: wrap the tracks (null when off, then nothing changes) ----
  const cardMark = mark && wm?.onCards ? mark : null;
  // the page gets a turn every few dozen milliseconds of frames, so a tap on Cancel is answered at once
  const breathe = pageBreather();
  try {
    cards = await untilAborted(
      prepareTitleCards(job.titleCard, {
        width,
        height,
        fps,
        visual,
        canvas,
        renderer,
        rollFrames: totalFrames,
        signal,
        guard: (step) => guardStep(step, signal, STEP_TIMEOUT_MS),
        breathe,
        sampleRate: 48000,
        onFrame: (done, total, part) => progress({ phase: 'video', fraction: part === 'end' ? 0.98 : 0.18, framesDone: done, framesTotal: total }),
        overlay: cardMark ? (c) => cardMark.painter.draw(c) : undefined,
      }),
      signal,
      (c) => c?.dispose(),
    );
    await untilAborted(output.start(), signal);
  } catch (e) {
    await releaseEarly();
    throw e;
  }
  const videoSource = cards ? cards.video(videoTrack) : videoTrack;
  const audioSource = cards ? cards.audio(audioTrack) : audioTrack;
  const picFadeIn = cards?.timeline.intro ? 0 : s.fadeIn; // the title page crossfades into the roll instead

  let bg: BackgroundProvider | null = null;
  let decal: ImageBitmap | null = null;
  try {
    decal = await untilAborted(loadDecalBitmap(visual), signal, (b) => b?.close());
    applyDecal(renderer, decal);
    // ---------- audio ----------
    // The audio is rendered while the frames are drawn and encoded (the piano's offline render runs on
    // the browser's audio thread), except with a hands video, whose decoder already needs the memory.
    const overlap = !hands;
    const audioWeight = overlap ? 0.02 : 0.18;
    let videoStarted = false;
    let audioFailure: unknown = null;
    const audioProgress = (fraction: number) => {
      if (!videoStarted) progress({ phase: 'audio', fraction });
    };
    const renderAudio = async () => {
    const limiter = orig ? createLimiter(sr) : null;
    // planar stereo block at output frame `outFrame0`, with the original mixed in when used
    const addBlock = async (data: Float32Array, n: number, outFrame0: number, timestamp: number) => {
      const chans = [data.subarray(0, n), data.subarray(n, 2 * n)];
      if (orig) {
        mixOriginal(chans, outFrame0, n, orig, tl, origGain);
        limiter!.process(chans);
      }
      // the WASM AAC encoder can stall forever on some near-silent content; values this small are inaudible
      if (audioCodec === 'aac') for (const c of chans) flushTinyInPlace(c);
      const sample = new AudioSample({ data, format: 'f32-planar', numberOfChannels: 2, sampleRate: sr, timestamp });
      try {
        await guardStep(audioSource.add(sample), signal, STEP_TIMEOUT_MS);
      } finally {
        sample.close();
      }
    };
    // lead-in: silence, or the original from before range.start
    if (lead > 0) await addBlock(new Float32Array(tl.leadFrames * 2), tl.leadFrames, 0, 0);
    if (soundWithoutPiano(sound)) {
      // no piano: the same 45 s pieces, holding only the original
      const chunk = 45 * sr;
      for (let f0 = 0; f0 < tl.bodyFrames; f0 += chunk) {
        if (signal?.aborted) throw abortError();
        const n = Math.min(chunk, tl.bodyFrames - f0);
        await addBlock(new Float32Array(n * 2), n, tl.leadFrames + f0, lead + f0 / sr);
        audioProgress(((f0 + n) / tl.bodyFrames) * audioWeight);
      }
    } else {
      await renderOfflineChunks(
        {
          notes: arr.notes,
          pedal: arr.pedal,
          settings: job.audio,
          start: range.start,
          end: range.end,
          rate,
          sampleRate: sr,
          volume: s.volume,
          fadeIn: s.fadeIn,
          fadeOut: s.fadeOut,
          // fades follow the picture: measured from the start of the file, not of the piano (after the lead-in)
          fadeTimeline: { offset: lead, duration },
          tail,
          chunkSeconds: 45,
          signal,
          onProgress: (f) => audioProgress(f * audioWeight),
        },
        async (buf, from, to, offset) => {
          const n = to - from;
          const data = new Float32Array(n * 2);
          data.set(buf.getChannelData(0).subarray(from, to), 0);
          data.set(buf.getChannelData(1).subarray(from, to), n);
          await addBlock(data, n, tl.leadFrames + Math.round(offset * sr), lead + offset);
        },
      );
    }
    audioSource.close();
    orig = null; // free the decoded recording
    };
    const audioTask = renderAudio();
    // a failure is raised by the frame loop (or below); never left unhandled
    audioTask.catch((e) => {
      audioFailure = e;
    });
    if (!overlap) await audioTask;

    // ---------- video ----------
    const songTimeAt = (o: number) => range.start + (o - lead) * rate;
    bg = await untilAborted(
      backgroundProvider(visual, function* () {
        for (let i = 0; i < totalFrames; i++) yield i / fps;
      }),
      signal,
      (b) => b.dispose(),
    );
    const videoPhase = hands ? 'handsVideo' : 'video';
    let handsDraw: ((o: number) => Promise<void>) | null = null;
    if (hands) {
      const h = hands;
      const { endFade } = await import('../handcam/frames');
      const offset = h.hv.offset;
      // video time for each output frame, in order (the decoder reads each packet once)
      h.stream = h.frames.stream(
        (function* () {
          for (let i = 0; i < totalFrames; i++) yield songTimeAt(i / fps) + offset;
        })(),
      );
      let lastTs = NaN;
      let lastRot = 0;
      handsDraw = async (o: number) => {
        const tv = songTimeAt(o) + offset;
        const alpha = endFade(tv, h.frames.end);
        const sample = await guardStep(h.stream!.next(), signal, STEP_TIMEOUT_MS);
        if (!sample) {
          if (Number.isNaN(lastTs)) h.compositor.setFrame(null, 0, 0, 0);
          else h.compositor.redraw(lastRot, alpha);
          return;
        }
        try {
          if (sample.timestamp !== lastTs) {
            const frame = sample.toVideoFrame();
            try {
              h.compositor.setFrame(frame, frame.displayWidth, frame.displayHeight, sample.rotation, alpha);
            } finally {
              frame.close();
            }
            lastTs = sample.timestamp;
            lastRot = sample.rotation;
          } else h.compositor.redraw(lastRot, alpha);
        } finally {
          sample.close();
        }
      };
    }
    const t0 = performance.now();
    videoStarted = true;
    let drawMs = 0;
    let encodeMs = 0;
    for (let i = 0; i < totalFrames; i++) {
      if (signal?.aborted) throw abortError();
      if (audioFailure) throw audioFailure;
      const d0 = performance.now();
      const o = i / fps;
      if (bg.kind) renderer.setBackgroundMedia(await guardStep(bg.frameAt(o), signal, STEP_TIMEOUT_MS), bg.kind);
      if (handsDraw) await handsDraw(o);
      renderer.render({ time: songTimeAt(o) });
      if (handsLayout === 'pip') hands?.compositor.drawPip(ctx2d);
      mark?.painter.draw(ctx2d);
      // fade the picture in/out with the audio
      const fade = fadeGain(o, duration, picFadeIn, s.fadeOut);
      if (fade < 1) {
        ctx2d.fillStyle = `rgba(0,0,0,${1 - fade})`;
        ctx2d.fillRect(0, 0, width, height);
      }
      // the title page goes first, each of its frames under its own time limit (not all of them under this frame's)
      if (i === 0) await cards?.intro();
      const d1 = performance.now();
      await guardStep(videoSource.add(o, 1 / fps), signal, STEP_TIMEOUT_MS);
      const d2 = performance.now();
      if (i > 0) {
        drawMs += d1 - d0;
        encodeMs += d2 - d1;
      }
      await breathe();
      if (i % 15 === 0 || i === totalFrames - 1) {
        const elapsed = (performance.now() - t0 - (cards?.introMs ?? 0)) / 1000; // without the title page frames
        const rfps = (i + 1) / Math.max(0.001, elapsed);
        progress({
          phase: videoPhase,
          fraction: audioWeight + ((i + 1) / totalFrames) * (1 - audioWeight - 0.02),
          framesDone: i + 1,
          framesTotal: totalFrames,
          renderFps: rfps,
          etaSeconds: (totalFrames - i - 1) / rfps,
          drawMs: i > 0 ? drawMs / i : undefined,
          encodeMs: i > 0 ? encodeMs / i : undefined,
        });
      }
    }
    // the audio is finished before the end card (its silence follows the music) and the file is closed
    await untilAborted(audioTask, signal);
    if (cards) await untilAborted(cards.finish(), signal); // end card frames (each encoder step guarded inside)
    videoSource.close();
    progress({ phase: 'finalizing', fraction: 0.99 });
    await guardStep(output.finalize(), signal, finalizeTimeoutMs(cards ? cards.total : duration));
    const blob = await getBlob(mime);
    progress({ phase: 'finalizing', fraction: 1 });
    return { blob, mime, extension: ext, videoCodec, audioCodec, width, height, duration: cards ? cards.total : duration, method: 'webcodecs', sound, stored, discard };
  } catch (err) {
    // the real track, not the title-card wrapper (which has no encoder of its own)
    const canceled = !!signal?.aborted && (err as Error)?.name === 'AbortError';
    const abandoned = abandonOutput(output, audioTrack, videoTrack, discard, canceled);
    // a cancel is answered at once: what is left of the clean-up goes on in the background
    if (canceled) await settleWithin(abandoned, CANCEL_ANSWER_MS);
    else await abandoned;
    throw err;
  } finally {
    orig = null;
    bg?.dispose();
    renderer.setDecalImage(null);
    renderer.setStage(null);
    decal?.close();
    cards?.dispose();
    mark?.logo?.close();
    // the hands video's decoder can take a moment to let go (2 s at most): not waited for on a cancel
    const closing = hands?.stream?.close().catch(() => {});
    if (signal?.aborted) void Promise.resolve(closing).then(() => disposeHands(hands));
    else {
      await closing;
      disposeHands(hands);
    }
  }
}

/**
 * Fallback for browsers without WebCodecs: renders in real time to a canvas and records it
 * together with the live piano audio. Output is WebM and takes as long as the music.
 */
async function exportWithMediaRecorder(job: ExportJob): Promise<ExportResult> {
  if (typeof MediaRecorder === 'undefined') throw new Error('This browser supports neither WebCodecs nor MediaRecorder, so videos cannot be exported here.');
  const { song, settings: s, signal } = job;
  const { width, height } = outputSize(s);
  const range = exportRange(job);
  const rate = s.rate;
  const lead = s.leadIn;
  const tail = Math.max(1.5, s.fadeOut);
  const duration = lead + (range.end - range.start) / rate + tail;
  const canvas = document.createElement('canvas');
  const visual = exportVisual(job);
  const renderer = new PianoRollRenderer(canvas, visual);
  renderer.resize(width, height);
  const arr = song.arrangements[job.difficulty];
  renderer.setNotes(notesUpTo(arr.notes, range.end), arr.pedal, song.tempo, song.key);
  let bg: BackgroundProvider | null = null;
  let decal: ImageBitmap | null = null;
  let mark: Awaited<ReturnType<typeof prepareWatermark>> = null;
  let cards: TitleCardHooks | null = null;
  // audio graph + capture stream: released in `finally` so a cancelled or failed export doesn't leak a running AudioContext
  let engine: PianoEngine | null = null;
  let stream: MediaStream | null = null;
  let rec: MediaRecorder | null = null;
  // made before the first await, while the tap that started the export still counts (everything up to
  // here runs in that tap): on iPhone an audio context made later can stay suspended, and its clock never moves
  const ac = new AudioContext({ sampleRate: 48000 });
  void ac.resume().catch(() => {});
  try {
    bg = await untilAborted(
      backgroundProvider(visual, function* () {
        for (;;) yield 0;
      }),
      signal,
      (b) => b.dispose(),
    );
    if (bg.kind === 'image') renderer.setBackgroundMedia(await untilAborted(bg.frameAt(0), signal), 'image');
    decal = await untilAborted(loadDecalBitmap(visual), signal, (b) => b?.close());
    applyDecal(renderer, decal);
    const c2 = canvas.getContext('2d')!;
    mark = await untilAborted(prepareWatermark(job, width, height, c2, { band: 0, avoidBottom: visual.showKeyboard ? Math.round(height * visual.keyboardHeight) : 0 }), signal, (m) => m?.logo?.close());
    cards = await untilAborted(prepareTitleCards(job.titleCard, { width, height, fps: s.fps, visual, canvas, renderer, rollFrames: Math.ceil(duration * s.fps), signal }), signal, (c) => c?.dispose());
    const intro = cards?.timeline.intro ?? 0;
    const rollEnd = intro + duration;
    const total = rollEnd + (cards?.timeline.outro ?? 0);

    const dest = ac.createMediaStreamDestination();
    const gain = ac.createGain();
    gain.gain.value = s.volume;
    gain.connect(dest);
    engine = new PianoEngine(ac, gain);
    await untilAborted(engine.applySettings(job.audio, undefined, true), signal);
    stream = new MediaStream([...canvas.captureStream(s.fps).getVideoTracks(), ...dest.stream.getAudioTracks()]);
    const apple = typeof navigator !== 'undefined' && isAppleWebKit(navigator.userAgent ?? '', navigator.maxTouchPoints ?? 0);
    const mime = recorderMimeOrder(apple).find((m) => MediaRecorder.isTypeSupported(m)) ?? '';
    const recorder = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: bitrateFor(width, height, s.fps, s.quality) });
    rec = recorder;
    const chunks: Blob[] = [];
    recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    if (ac.state === 'suspended') await untilAborted(ac.resume().catch(() => {}), signal);

    const startCtx = ac.currentTime + 0.3;
    // the pedal as it stands where the range starts (pressed earlier, still down)
    let pedalAtStart = false;
    for (const e of buildEvents(arr.notes, arr.pedal, { L: true, R: true })) {
      if (e.t < range.start) {
        if (e.kind === 'pedal') pedalAtStart = e.down;
        continue;
      }
      if (e.t > range.end + 10 || (e.kind === 'on' && e.t > range.end)) continue;
      if (pedalAtStart) {
        engine.setPedal(true, startCtx + intro + lead);
        pedalAtStart = false;
      }
      const when = startCtx + intro + lead + (e.t - range.start) / rate;
      if (e.kind === 'on') engine.noteOn(e.midi, e.vel, when, e.tag, undefined, e.reverb);
      else if (e.kind === 'off') engine.noteOff(e.midi, when, e.tag, e.ring === undefined ? undefined : e.ring / rate);
      else engine.setPedal(e.down, when);
    }
    if (cards && intro > 0) {
      renderer.render({ time: range.start - lead * rate });
      cards.captureRollFirst();
    }
    // the end card is silent: cut the sound (notes and pedal tails) where the roll ends
    if (cards && cards.timeline.outro > 0) {
      gain.gain.setValueAtTime(s.volume, startCtx + rollEnd - 0.05);
      gain.gain.linearRampToValueAtTime(0, startCtx + rollEnd);
    }
    const hooks = cards;
    recorder.start(1000);
    const recordStart = performance.now();
    await new Promise<void>((resolve, reject) => {
      // a cancel ends it at once, also while the tab is in the background (no animation frames then)
      const onAbort = () => reject(abortError());
      if (signal?.aborted) return onAbort();
      signal?.addEventListener('abort', onAbort, { once: true });
      const frame = () => {
        if (signal?.aborted) return;
        const o = ac.currentTime - startCtx;
        const c2d = canvas.getContext('2d')!;
        if (hooks && o < intro) hooks.drawIntro(c2d, Math.max(0, o));
        else if (hooks && o >= rollEnd) hooks.drawOutro(c2d, o - rollEnd);
        else {
          renderer.render({ time: range.start + (o - intro - lead) * rate });
          mark?.painter.draw(c2d);
        }
        job.onProgress?.({ phase: 'video', fraction: Math.max(0, Math.min(1, o / total)) });
        if (o >= total) {
          signal?.removeEventListener('abort', onAbort);
          resolve();
        } else requestAnimationFrame(frame);
      };
      requestAnimationFrame(frame);
    });
    const recorded = await new Promise<Blob>((resolve) => {
      recorder.onstop = () => resolve(new Blob(chunks, { type: recorder.mimeType || mime || 'video/webm' }));
      recorder.stop();
    });
    rec = null;
    const isMp4 = recorded.type.includes('mp4');
    // a recorded WebM has no duration of its own (players would show no length and couldn't scrub it)
    const blob = isMp4 ? recorded : await withWebmDuration(recorded, (performance.now() - recordStart) / 1000);
    const type = recorder.mimeType || mime;
    return {
      blob,
      mime: blob.type,
      extension: isMp4 ? 'mp4' : 'webm',
      videoCodec: recorderVideoCodec(type, isMp4),
      audioCodec: /opus/i.test(type) || !isMp4 ? 'opus' : 'aac',
      width,
      height,
      duration: total,
      method: 'mediarecorder',
      sound: 'piano',
      stored: 'memory',
      discard: async () => {},
    };
  } finally {
    try {
      if (rec && rec.state !== 'inactive') rec.stop();
    } catch {
      /* ignore */
    }
    stream?.getTracks().forEach((t) => t.stop());
    engine?.dispose();
    if (ac.state !== 'closed') void ac.close().catch(() => {});
    bg?.dispose();
    renderer.setDecalImage(null);
    decal?.close();
    cards?.dispose();
    mark?.logo?.close();
  }
}
