/**
 * The barline model on a played-in MIDI file: beats, bar lines, time signature, pickup and tempo
 * changes from how the music was played (our own small network, public/models/barnet/README.md).
 * Used when the file's own beats don't fit its notes (sheetTempo falls back to a tempo estimate);
 * the result is locked into the song's sheet (Song.sheet.grid, plus tempo marks). Any failure leaves
 * the song as it was.
 */
import type { Note, PedalRange, SheetTempo, Song, TempoInfo } from '../../music/types';
import { watchWorker } from '../../newVersion';
import { gridFromLock, gridParams, sheetTempo } from '../grid';
import { inferredTempoMarks } from '../score';
import type { BarResult } from './decode';
import type { BarnetRequest, BarnetResponse } from './worker';

const MODEL_VERSION = '2';
/** Longer songs keep the estimate (the model's input grows with the song). */
const MAX_SECONDS = 20 * 60;

let nextId = 1;

function runWorker(req: Omit<BarnetRequest, 'id' | 'modelUrl'>, signal?: AbortSignal, timeoutMs = 120_000): Promise<BarResult | null> {
  const base = typeof location === 'undefined' ? 'http://localhost/' : location.href;
  const modelUrl = new URL(`${import.meta.env.BASE_URL}models/barnet/barnet.onnx?v=${MODEL_VERSION}`, base).href;
  const id = nextId++;
  return new Promise((resolve, reject) => {
    const worker = watchWorker(new Worker(new URL('./worker.ts', import.meta.url), { type: 'module', name: 'barline-model' }));
    const done = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      worker.terminate();
    };
    const onAbort = () => {
      done();
      reject(new DOMException('Aborted', 'AbortError'));
    };
    const timer = setTimeout(() => {
      done();
      reject(new Error('barline model: timed out'));
    }, timeoutMs);
    signal?.addEventListener('abort', onAbort, { once: true });
    worker.onmessage = (e: MessageEvent<BarnetResponse>) => {
      if (e.data.id !== id) return;
      done();
      if (e.data.ok) resolve(e.data.result);
      else reject(new Error(e.data.error));
    };
    worker.onerror = (e) => {
      done();
      reject(new Error(e.message || 'barline model: worker failed'));
    };
    worker.postMessage({ ...req, id, modelUrl } satisfies BarnetRequest);
  });
}

/**
 * The decoded bars as the sheet's tempo: quarter-note beats, or 8th-note beats in compound time
 * (each dotted-quarter beat split in 3), the downbeat at the first bar line of the music. Without a
 * pickup, music starting a little before that bar line moves it onto the first note, and music
 * starting earlier gets a whole bar before it (starting with rests).
 */
export function tempoFromBars(r: BarResult, firstNote: number): TempoInfo | undefined {
  const raw = r.beats;
  if (raw.length < 4 || !r.downs.length) return undefined;
  const ibis = raw.slice(1).map((t, i) => t - raw[i]).sort((a, b) => a - b);
  const ibi = ibis[ibis.length >> 1];
  if (!(ibi > 0)) return undefined;
  let beats = [...raw];
  let db = r.downs[Math.max(0, Math.min(r.downs.length - 1, r.first))];
  const lead = beats[db] - firstNote;
  if (!r.pickup && lead > 0) {
    if (lead < 0.5 * ibi && (db === 0 || beats[db - 1] < firstNote - 0.05 * ibi)) beats[db] = firstNote;
    else if (lead >= 0.5 * ibi) {
      const need = r.beatsPerBar - db;
      if (need > 0) {
        const pre = Array.from({ length: need }, (_, i) => beats[0] - (need - i) * ibi);
        beats = [...pre, ...beats];
        db += need;
      }
      db -= r.beatsPerBar;
    }
  }
  if (beats[0] < 0) {
    // no beats before the song starts (except the one just before it)
    let cut = 0;
    while (cut + 1 < beats.length && beats[cut + 1] <= 0 && cut + 1 <= db) cut++;
    beats = beats.slice(cut);
    db -= cut;
  }
  let beatsPerBar = r.beatsPerBar;
  let beatUnit: 4 | 8 = 4;
  if (r.compound) {
    const eighths: number[] = [];
    for (let i = 0; i < beats.length; i++) {
      eighths.push(beats[i]);
      const next = i + 1 < beats.length ? beats[i + 1] : undefined;
      if (next !== undefined) for (const f of [1 / 3, 2 / 3]) eighths.push(beats[i] + f * (next - beats[i]));
    }
    beats = eighths;
    db *= 3;
    beatsPerBar *= 3;
    beatUnit = 8;
  }
  const bpm = Math.round(60 / (ibi / (r.compound ? 3 : 1)));
  return { bpm, beats, beatsPerBar, beatUnit, downbeatIndex: db, confidence: 0.8, source: 'manual' };
}

/** Tempo marks where the played tempo changes (sheet tempo marks, not re-timed). */
function tempoChanges(time: ReturnType<typeof gridFromLock>, duration: number): SheetTempo[] {
  const end = time.toPos(duration);
  const count = Math.max(1, time.measureOf(Math.max(0, end - 1)) + 1);
  const starts: number[] = [];
  for (let m = 0; m <= count; m++) starts.push(time.posToTime(time.measureStart(m)));
  const unit = time.compound ? 'q.' : time.beatUnit === 8 ? 'e' : time.beatUnit === 2 ? 'h' : 'q';
  return inferredTempoMarks(time, starts, count).map((mk) => ({ pos: time.measureStart(mk.measure), bpm: mk.bpm, unit, retimed: false }));
}

/** Whether a song is a played-in MIDI file the model should write the bars of. */
export function wantsBarModel(song: Song): boolean {
  if (song.source.kind !== 'midi' || song.transcription?.method !== 'midi-file' || song.sheet) return false;
  if (song.duration > MAX_SECONDS || song.base.length < 16) return false;
  return sheetTempo(song.tempo, song.base, song.duration).source === 'estimated';
}

/** The song with the model's bars locked into its sheet; the song unchanged when it doesn't apply or fails. */
export async function withBarModel(song: Song, signal?: AbortSignal): Promise<Song> {
  if (!wantsBarModel(song)) return song;
  try {
    const notes: Note[] = song.base;
    const pedal: PedalRange[] = song.basePedal ?? [];
    let firstNote = Infinity;
    for (const n of notes) if (n.start < firstNote) firstNote = n.start;
    const hint = sheetTempo(song.tempo, notes, song.duration).beatsPerBar;
    const r = await runWorker(
      { notes: notes.map((n) => ({ midi: n.midi, start: n.start, dur: n.dur, vel: n.vel })), pedal: pedal.map((p) => ({ start: p.start, end: p.end })), firstNote, hintBeatsPerBar: hint },
      signal,
    );
    if (!r) return song;
    const tempo = tempoFromBars(r, firstNote);
    if (!tempo) return song;
    const sheetNotes: { start: number }[] = [...song.arrangements.hard.notes];
    for (const lv of ['easy', 'medium'] as const) {
      let first = Infinity;
      for (const n of song.arrangements[lv]?.notes ?? []) first = Math.min(first, n.start);
      if (Number.isFinite(first)) sheetNotes.push({ start: first });
    }
    const p = gridParams(tempo, song.duration, sheetNotes);
    const grid = { ...p, beats: [...p.beats] };
    const tempos = tempoChanges(gridFromLock(grid, 'manual'), song.duration);
    return { ...song, sheet: { v: 1, grid, ...(tempos.length ? { tempos } : {}) } };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err;
    console.warn('barline model failed; keeping the estimated bars', err);
    return song;
  }
}
