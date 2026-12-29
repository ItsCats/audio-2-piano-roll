/**
 * Tabs transcribed before the import measured how each note was played (transcribe/expression.ts): their
 * recording is listened to once more, with the tab as it is now, when the guitar sound is first used. Only
 * loudness, length and the `how` of the notes change, never the notes, strings, frets or times.
 */
import { decodeToRate, mixToMono } from '../transcription/decode';
import { activePart, withPart } from './sanitize';
import { heardLength, howOf, velocityOf } from './importGuitar';
import { GUITAR_SAMPLE_RATE } from './transcribe';
import type { NoteExpression } from './transcribe/expression';
import type { GuitarPart, SongGuitar } from './types';

/** The active part, when it was transcribed from a guitar recording and never measured (null: nothing to do). */
export function needsHearing(g: SongGuitar | undefined): GuitarPart | null {
  const p = activePart(g);
  // (a full band's recording has other instruments over the guitar: measured only at import, on the guitar alone)
  if (!p || p.source.kind !== 'transcribed' || p.source.input !== 'guitar' || !p.notes.length || p.notes.some((n) => n.how)) return null;
  return p;
}

/** The part with what was heard; notes changed or added since then stay as they are. */
export function withHeard(g: SongGuitar, measured: GuitarPart, how: readonly NoteExpression[]): SongGuitar {
  const part = g.parts.find((p) => p.id === measured.id);
  if (!part) return g;
  const heard = new Map(measured.notes.map((n, i) => [n.id, { n, h: how[i] }]));
  const notes = part.notes.map((n) => {
    const x = heard.get(n.id);
    if (!x?.h || x.n.midi !== n.midi || x.n.start !== n.start || x.n.string !== n.string) return n;
    return { ...n, vel: velocityOf(x.h.db), dur: heardLength(x.h.offset - n.start, n.bend), ...howOf(x.h) };
  });
  return withPart(g, { ...part, notes });
}

/** Listens; gives the change to make to the song's guitar data (null: stopped, or the recording can't be read). */
export async function hearHow(blob: Blob, part: GuitarPart, signal: AbortSignal): Promise<((g: SongGuitar) => SongGuitar) | null> {
  try {
    const audio = mixToMono(await decodeToRate(blob, GUITAR_SAMPLE_RATE));
    if (signal.aborted) return null;
    const worker = new Worker(new URL('./transcribe/hear.worker.ts', import.meta.url), { type: 'module', name: 'guitar-hear' });
    try {
      const how = await new Promise<NoteExpression[]>((resolve, reject) => {
        signal.addEventListener('abort', () => reject(new DOMException('stopped', 'AbortError')), { once: true });
        worker.onmessage = (e: MessageEvent<NoteExpression[]>) => resolve(e.data);
        worker.onerror = () => reject(new Error('worker'));
        worker.postMessage({ audio, notes: part.notes.map((n) => ({ pitch: n.midi, onset: n.start, offset: n.start + n.dur, string: n.string })) }, [audio.buffer]);
      });
      return (g) => withHeard(g, part, how);
    } finally {
      worker.terminate();
    }
  } catch {
    return null; // the guitar sound plays the notes plainly, as before
  }
}
