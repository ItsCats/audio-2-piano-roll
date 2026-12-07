/**
 * The barline model on a song made from audio (transcription/pipeline.ts): the beat tracker's tempo
 * with beat 1, the beats per bar and (where the model clearly hears them better) the beats from the
 * model (audio.ts refineTempo), run in the model's worker. Every failure (no Worker, the model can't
 * load, a timeout) keeps the tracker's tempo; only an abort is passed on.
 */
import type { Note, TempoInfo } from '../../music/types';
import { runBarnetWorker } from './run';

/** Longer songs keep the tracker's bars (the model's input grows with the song). */
const MAX_SECONDS = 20 * 60;
/** The model runs in about a second for a song; a slow phone or network gets this long. */
const TIMEOUT_MS = 60_000;

export async function withModelBars(tracker: TempoInfo, notes: Note[], duration: number, signal?: AbortSignal): Promise<TempoInfo> {
  if (tracker.source !== 'estimated' || tracker.beats.length < 8 || notes.length < 16 || duration > MAX_SECONDS) return tracker;
  try {
    let firstNote = Infinity;
    for (const n of notes) if (n.start < firstNote) firstNote = n.start;
    const res = await runBarnetWorker(
      { notes: notes.map((n) => ({ midi: n.midi, start: n.start, dur: n.dur, vel: n.vel })), pedal: [], firstNote, hintBeatsPerBar: tracker.beatsPerBar, tracker },
      signal,
      TIMEOUT_MS,
    );
    return res.refined?.tempo ?? tracker;
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err;
    console.warn('barline model failed; keeping the tracked bars', err);
    return tracker;
  }
}
