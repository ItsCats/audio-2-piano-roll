/**
 * A blank written song ("Write music"): no notes, an exact tempo, and the sheet's grid locked from
 * the start, so the sheet shows the chosen number of empty bars in the chosen meter, key and tempo
 * (an optional pickup is an implicit short first bar). Writing on it (write.ts, edit.ts) then adds
 * notes like any sheet edit: the piano roll, playback and exports follow from the notes.
 */
import type { Song, SongSheet, TempoInfo } from '../music/types';
import { keyFromSignature } from '../music/keySignature';
import { meterTempoUnit, TEMPO_UNIT_QUARTERS, type WrittenTempoUnit } from '../score/ir';
import { buildSong, hardSignature } from '../songs';
import { SHEET_RHYTHM } from './grid';
import { DIV } from './types';

export interface BlankSongOptions {
  title: string;
  composer?: string;
  beatsPerBar: number;
  beatUnit: 2 | 4 | 8;
  fifths: number;
  mode: 'major' | 'minor';
  /**
   * Beats per minute of the meter's felt beat (`blankTempoUnit`): a dotted quarter in 6/8, 9/8 and
   * 12/8, a half note in 2/2, an eighth in other 8ths meters, else a quarter.
   */
  tempo: number;
  /** Full bars to start with (default 16); a pickup is one more, short bar before them. */
  bars?: number;
  /** Beats (of the time signature's lower number) in the pickup bar, 0 = none; less than a bar. */
  pickup?: number;
}

export const BLANK_BARS = 16;
export const TEMPO_MIN = 30;
export const TEMPO_MAX = 300;

/** The beat a written song's tempo counts (the felt beat of its meter, as the sheet writes it). */
export const blankTempoUnit = (beatsPerBar: number, beatUnit: 2 | 4 | 8): WrittenTempoUnit => meterTempoUnit(beatsPerBar, beatUnit);

/** Quarter notes per minute of a tempo given in the meter's felt beat. */
export const blankQpm = (tempo: number, beatsPerBar: number, beatUnit: 2 | 4 | 8): number => tempo * TEMPO_UNIT_QUARTERS[blankTempoUnit(beatsPerBar, beatUnit)];

/** The usual Italian word for a tempo in beats per minute (a hint next to the number). */
export function tempoWord(bpm: number): string {
  if (bpm < 50) return 'Largo';
  if (bpm < 66) return 'Adagio';
  if (bpm < 80) return 'Andante';
  if (bpm < 108) return 'Moderato';
  if (bpm < 120) return 'Allegretto';
  if (bpm < 156) return 'Allegro';
  if (bpm < 176) return 'Vivace';
  return 'Presto';
}

const clampInt = (x: number, lo: number, hi: number, def: number) => (Number.isFinite(x) ? Math.max(lo, Math.min(hi, Math.round(x))) : def);

/**
 * The beat grid of a written song: regular beats of the time signature's lower note from time 0,
 * the pickup's beats first (the first downbeat is after them). TempoInfo.bpm counts that note, as
 * for every imported score; `qpm` is the exact quarter-note speed.
 */
export function blankTempo(o: Pick<BlankSongOptions, 'beatsPerBar' | 'beatUnit' | 'tempo'>, pickupBeats: number, totalBeats: number): TempoInfo {
  const qpm = blankQpm(o.tempo, o.beatsPerBar, o.beatUnit);
  const beatBpm = qpm * (o.beatUnit / 4);
  const period = 60 / beatBpm;
  const beats: number[] = [];
  // a few beats past the end: the grid extends itself at the same speed beyond them
  for (let k = 0; k <= totalBeats + o.beatsPerBar; k++) beats.push(k * period);
  return {
    bpm: Math.round(beatBpm * 10) / 10,
    beats,
    beatsPerBar: o.beatsPerBar,
    beatUnit: o.beatUnit,
    downbeatIndex: pickupBeats,
    confidence: 1,
    source: 'midi',
    qpm,
    from: 'set',
  };
}

/** A new song with no notes, written from a blank page. */
export function newWrittenSong(opts: BlankSongOptions): Song {
  const beatsPerBar = clampInt(opts.beatsPerBar, 1, 16, 4);
  const beatUnit: 2 | 4 | 8 = opts.beatUnit === 2 || opts.beatUnit === 8 ? opts.beatUnit : 4;
  const bars = clampInt(opts.bars ?? BLANK_BARS, 1, 999, BLANK_BARS);
  const pickup = clampInt(opts.pickup ?? 0, 0, beatsPerBar - 1, 0);
  const tempoIn = clampInt(opts.tempo, TEMPO_MIN, TEMPO_MAX, 100);
  const fifths = clampInt(opts.fifths, -7, 7, 0);
  const mode = opts.mode === 'minor' ? 'minor' : 'major';
  const o = { beatsPerBar, beatUnit, tempo: tempoIn };
  const tempo = blankTempo(o, pickup, pickup + bars * beatsPerBar);
  const period = tempo.beats[1];
  const duration = (pickup + bars * beatsPerBar) * period;
  const qPerBeat = 4 / beatUnit;
  // the lock as gridParams would make it for these beats (lock.ts), with the pickup set exactly
  const sheet: SongSheet = {
    v: 1,
    grid: {
      beats: [...tempo.beats],
      db: pickup,
      bpm: 60 / period,
      beatsPerBar,
      beatUnit,
      originQ: pickup ? -pickup * qPerBeat : 0,
      pickup: Math.round(pickup * qPerBeat * DIV),
      rhythm: SHEET_RHYTHM,
    },
    bars: bars + (pickup ? 1 : 0),
  };
  const key = keyFromSignature(fifths, mode);
  const song = buildSong({
    title: opts.title.trim() || 'Untitled',
    artist: opts.composer?.trim() || undefined,
    source: { kind: 'score', written: true },
    notes: [],
    pedal: [],
    tempo,
    duration,
    key,
    transcription: { method: 'score-file', estimated: false, warnings: [], handsFromScore: true },
    hasAudio: false,
    hasPosteriors: false,
  });
  if (!song.artist) delete song.artist;
  // Easy and Medium are made from Hard (empty now): songs.ts refreshWrittenLevels remakes them as it grows
  const sig = hardSignature([]);
  const arrangements = { ...song.arrangements, easy: { ...song.arrangements.easy, fromHard: sig }, medium: { ...song.arrangements.medium, fromHard: sig } };
  return { ...song, arrangements, sheet };
}
