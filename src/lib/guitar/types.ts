/**
 * The guitar part of a song (Song.guitar). Every field is optional on Song, so songs without a guitar
 * part, and older app versions, are unaffected: an older version keeps the field when it saves the song
 * (it stores the whole object) and simply does not show it.
 *
 * Strings are numbered as in tab, MusicXML and Guitar Pro: 1 = the highest string (high e), 6 = the
 * lowest (low E). Frets count from the capo (0 = open string, or the capo).
 */
import type { Difficulty } from '../music/types';

export interface GuitarNote {
  id: number;
  /** sounding pitch (tuning and capo applied) */
  midi: number;
  /** seconds of song time, like Note */
  start: number;
  dur: number;
  /** 0..1 */
  vel: number;
  /** 1 = high e … 6 = low E */
  string: number;
  /** fret relative to the capo */
  fret: number;
  /** fretting finger (1 = index … 4 = little finger), when worked out */
  finger?: 1 | 2 | 3 | 4;
  /** string and fret were set by the user: the fingering pass never moves the note */
  fixed?: true;
  /** how sure the model was of this note's fret (0..1), when it came from a transcription */
  conf?: number;
  /** a transcribed note moved to another string: where the model heard it (set once, on the first move) */
  heard?: { string: number; fret: number };
  /**
   * A bend: the note rises `amount` semitones (1 = half, 2 = full) `at` seconds after its start and,
   * when `release` is set, comes back down that many seconds after its start. `midi` and `fret` stay
   * the note before the bend, as in tab ("7b9").
   */
  bend?: GuitarBend;
  /** how the note was played in the recording (transcribe/expression.ts): the guitar sound follows it */
  how?: NoteHow;
  /**
   * As marked in a tab: hammered on, pulled off or slid to from the note before on its string (not picked), or
   * tapped. Only means something while that note is there and fits (playing.ts reachedFrom).
   */
  from?: NoteFrom;
  /** marked with vibrato in a tab */
  vibrato?: true;
}

export type NoteFrom = 'hammer' | 'pull' | 'slide' | 'tap';
export const NOTE_FROM: readonly NoteFrom[] = ['hammer', 'pull', 'slide', 'tap'];

/** (seconds are song time: they stretch with the playback speed) */
export interface NoteHow {
  /** level over time against the note's start (dB), every 1/16 s */
  env?: number[];
  /** pitch over time against the fret (cents), every 1/40 s: vibrato, bends, slides; absent when it stays put */
  cents?: number[];
  /** hammered on, pulled off or slid to from the note before on the same string: no pick */
  legato?: true;
}

export interface GuitarBend {
  amount: number;
  at: number;
  release?: number;
}

/** "7b9", "7b9r7", "7b8½" */
export function bendLabel(fret: number, bend: GuitarBend): string {
  const to = fret + bend.amount;
  const top = Number.isInteger(to) ? String(to) : `${Math.floor(to)}½`;
  return `${fret}b${top}${bend.release !== undefined ? `r${fret}` : ''}`;
}

/** "half step" / "full step" / "1½ steps" */
export function bendWords(amount: number): string {
  const steps = amount / 2;
  return steps === 0.5 ? 'half step' : steps === 1 ? 'full step' : steps === 0.25 ? 'quarter step' : `${Number.isInteger(steps) ? steps : `${Math.floor(steps) || ''}½`} steps`;
}

/** Where a guitar part came from. */
export type GuitarSource =
  /** heard in a recording by the guitar model ('guitar': a guitar-only recording; 'mix-other': the "other" stem of a full song) */
  /** (`tab`: strings and frets read from the tab the video shows, lib/guitar/video; the sound gave the times) */
  | { kind: 'transcribed'; input: 'guitar' | 'mix-other'; model: 'normal' | 'high'; modelId: string; tab?: 'video' }
  /** the song's piano notes of one level, fingered for guitar */
  | { kind: 'from-piano'; level: Difficulty }
  /** the tab of a guitar file (MusicXML or Guitar Pro): the file's own strings and frets */
  | { kind: 'tab-file'; format: string };

/**
 * How the guitar part sounds when the Studio plays it (playback only: the tab is the same). Absent, or a
 * value from a newer version: 'clean'.
 */
export type GuitarSound = 'acoustic' | 'clean' | 'crunch' | 'distorted';

export const GUITAR_SOUNDS: readonly GuitarSound[] = ['acoustic', 'clean', 'crunch', 'distorted'];

export interface GuitarPart {
  v: 1;
  id: string;
  /** "Guitar", "Lead" … */
  name: string;
  /** MIDI pitch of each open string, string 1 first (standard: 64 59 55 50 45 40) */
  tuning: number[];
  capo: number;
  source: GuitarSource;
  /** inferred from audio (an estimate) */
  estimated: boolean;
  notes: GuitarNote[];
  /** the user changed notes by hand */
  edited?: boolean;
  /** the playback sound (absent: clean electric) */
  sound?: GuitarSound;
  createdAt: number;
}

/**
 * Song.guitarTone: per part (its id) and sound, the equalizer that matches it to the recording's guitar (tone.ts). Beside
 * the parts, not in them: it is measured, not edited, so undo leaves it alone.
 */
export type GuitarTones = Record<string, Partial<Record<GuitarSound, number[]>>>;

export interface SongGuitar {
  v: 1;
  parts: GuitarPart[];
  /** id of the part shown in the Guitar view (absent: the first) */
  active?: string;
}
