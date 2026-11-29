/**
 * Keeping the guitar part and the piano notes in step. They are separate on purpose (the piano levels
 * have their own edits), so the Guitar panel offers to bring one over to the other, as one undo step:
 *  - a transcribed part: "Rebuild piano notes from the tab" (the piano notes, every level, from the
 *    guitar notes as they are now, fixes included);
 *  - a part made from the piano notes: "Refresh from piano notes" (made again from the current level).
 * Pure: they return the song fields to change.
 */
import type { Difficulty, Song } from '../music/types';
import type { GuitarPart } from './types';
import { guitarToPiano, partFromPiano } from './convert';
import { generateAllArrangements } from '../music/difficulty';
import { arrangementOptions, makeThumbnail } from '../songs';
import { songDuration } from '../music/cleanup';
import { withPart } from './sanitize';

/** The piano notes (base and every level) made again from the part's notes. */
export function pianoFromPart(song: Song, part: GuitarPart): Pick<Song, 'base' | 'basePedal' | 'arrangements' | 'thumbnail' | 'duration'> {
  const base = guitarToPiano(part.notes, song.duration);
  const duration = Math.max(song.duration, songDuration(base));
  const all = generateAllArrangements(base, [], song.tempo, duration, arrangementOptions(song));
  return { base, basePedal: [], arrangements: all, thumbnail: makeThumbnail(base, duration), duration };
}

/** Piano levels the user edited by hand (rebuilding them would replace those edits). */
export const editedLevels = (song: Song): Difficulty[] => (['easy', 'medium', 'hard'] as Difficulty[]).filter((d) => song.arrangements[d].edited);

/** The part made again from the piano notes of `level`, keeping its id and name. */
export function partRefreshedFromPiano(song: Song, part: GuitarPart, level: Difficulty): Pick<Song, 'guitar'> {
  const fresh = partFromPiano(song, level);
  const next: GuitarPart = { ...fresh, id: part.id, name: part.name, ...(part.sound ? { sound: part.sound } : {}) };
  return { guitar: withPart(song.guitar!, next) };
}
