/**
 * The beats and bars of a piano recording, heard in the sound itself ("Beat This!", public/models/beatthis/README.md) and
 * decoded for people who play with a free tempo (decode.ts). The song's beat grid comes from them; when anything fails the
 * beats are worked out from the notes, as before.
 */
import type { Note, TempoInfo } from '../../music/types';
import { decodeToRate, mixToMono } from '../../transcription/decode';
import { runBarnetWorker } from '../barnet/run';
import { struck, tempoFrom } from './bars';
import { withNotes } from './decode';
import { BEAT_RATE } from './mel';
import { runBeatModel } from './run';

export { struck, tempoFrom, thirds } from './bars';

/** Longer recordings keep the beats from the notes (memory on phones). */
const MAX_SECONDS = 20 * 60;
const MIN_NOTES = 16;

export async function heardTempo(blob: Blob, notes: Note[], duration: number, signal?: AbortSignal): Promise<TempoInfo | null> {
  if (notes.length < MIN_NOTES || duration > MAX_SECONDS) return null;
  const act = await runBeatModel(mixToMono(await decodeToRate(blob, BEAT_RATE)), signal);
  const fromNotes = await barlineStrengths(notes, struck(notes)[0], signal);
  return tempoFrom(act.beat, fromNotes ? withNotes(act.downbeat, fromNotes) : act.downbeat, notes);
}

/** What the barline model makes of the notes; null when it can't run (the sound alone decides). */
async function barlineStrengths(notes: Note[], firstNote: number, signal?: AbortSignal): Promise<Float32Array | null> {
  try {
    const r = await runBarnetWorker({ notes: notes.map((n) => ({ midi: n.midi, start: n.start, dur: n.dur, vel: n.vel })), pedal: [], firstNote, strengths: true }, signal, 60_000);
    return r.downbeat ?? null;
  } catch (err) {
    if ((err as Error)?.name === 'AbortError') throw err;
    return null;
  }
}
