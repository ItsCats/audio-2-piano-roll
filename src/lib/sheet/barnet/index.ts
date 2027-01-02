/**
 * The barline model on a played-in MIDI file: beats, bar lines, time signature, pickup and tempo
 * changes from how the music was played (our own small network, public/models/barnet/README.md).
 * Used when the file's own beats don't fit its notes (sheetTempo falls back to a tempo estimate);
 * the result is locked into the song's sheet (Song.sheet.grid, plus tempo marks). Any failure leaves
 * the song as it was.
 */
import type { Note, PedalRange, SheetTempo, Song, TempoInfo } from '../../music/types';
import { gridFromLock, gridParams, sheetTempo } from '../grid';
import { inferredTempoMarks } from '../score';
import type { BarResult } from './decode';
import { noteBars, type NoteBarsNote } from './noteBars';
import { runBarnetWorker } from './run';

/** Longer songs keep the estimate (the model's input grows with the song). */
const MAX_SECONDS = 20 * 60;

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

/**
 * The bars from the notes (noteBars.ts) in place of the model's, when the model counted the off-beats
 * as beats: no pickup and no compound time, yet the first note falls between two of the model's beats, and
 * most of its beats sit on the off-beat 8ths of the bars the notes give. Otherwise undefined (the
 * model's bars stay).
 */
export function offBeatFix(r: BarResult, tempo: TempoInfo, notes: NoteBarsNote[], firstNote: number): TempoInfo | undefined {
  if (r.compound || r.pickup || (tempo.beatUnit ?? 4) !== 4) return undefined;
  const bpb = tempo.beatsPerBar;
  // the model's own beats (tempoFromBars may have moved the first bar line onto the first note)
  const b = r.beats;
  const i = b.findIndex((t, k) => k + 1 < b.length && t <= firstNote && firstNote < b[k + 1]);
  if (i < 0) return undefined;
  const frac = (firstNote - b[i]) / (b[i + 1] - b[i]);
  if (frac < 0.3 || frac > 0.7) return undefined;
  const ibis = b.slice(1).map((t, k) => t - b[k]).sort((x, y) => x - y);
  const ibi = ibis[ibis.length >> 1];
  const bars = noteBars(notes, ibi / 2, bpb);
  if (!bars) return undefined;
  // the model's beats on the bars' off-beat 8ths
  const N = 2 * bpb;
  let off = 0, all = 0;
  for (const t of b) {
    if (t < bars[0] || t >= bars[bars.length - 1]) continue;
    let j = 0;
    while (j + 2 < bars.length && bars[j + 1] <= t) j++;
    const e = ((t - bars[j]) / (bars[j + 1] - bars[j])) * N;
    const k = Math.round(e);
    all++;
    if (Math.abs(e - k) < 0.25 && k % 2 === 1) off++;
  }
  if (!all || off / all < 0.5) return undefined;
  const beats: number[] = [];
  for (let j = 0; j + 1 < bars.length; j++) for (let q = 0; q < bpb; q++) beats.push(bars[j] + (q * (bars[j + 1] - bars[j])) / bpb);
  beats.push(bars[bars.length - 1]);
  const d = beats.slice(1).map((t, k) => t - beats[k]).sort((x, y) => x - y);
  const bpm = Math.round(60 / d[d.length >> 1]);
  return { bpm, beats, beatsPerBar: bpb, beatUnit: 4, downbeatIndex: 0, confidence: 0.8, source: 'manual' };
}

/**
 * The tempo a played-in MIDI file is written in, from the worker's answer: the bars from the notes where the model counted
 * the off-beats (offBeatFix, which needs the steady bars of decode.ts), else the free-tempo bars (played.ts), else the steady ones.
 */
export function playedTempo({ result, tempo }: { result: BarResult | null; tempo?: TempoInfo }, notes: NoteBarsNote[], firstNote: number): TempoInfo | undefined {
  const steady = result ? tempoFromBars(result, firstNote) : undefined;
  const fixed = result && steady ? offBeatFix(result, steady, notes, firstNote) : undefined;
  if (fixed || !tempo) return fixed ?? steady;
  const { heard: _, ...free } = tempo;
  return { ...free, confidence: 0.8, source: 'manual' };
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
    const res = await runBarnetWorker(
      { notes: notes.map((n) => ({ midi: n.midi, start: n.start, dur: n.dur, vel: n.vel })), pedal: pedal.map((p) => ({ start: p.start, end: p.end })), firstNote, hintBeatsPerBar: hint, played: true },
      signal,
    );
    const tempo = playedTempo(res, notes, firstNote);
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
