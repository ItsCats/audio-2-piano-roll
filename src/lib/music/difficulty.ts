/**
 * Generates Easy / Medium / Hard arrangements from the full (cleaned) transcription.
 *
 *  HARD   — the full transcription with both hands, untouched timing (hands only reassigned
 *           where a chord is out of one hand's reach: playability pass).
 *  MEDIUM — the tune on top with up to two supporting chord tones below it in the right hand,
 *           bass plus one consonant chord tone in the left hand, fast passages thinned to a
 *           16th-note grid, light quantisation, then the playability pass.
 *  EASY   — a single-line tune on 8th notes over a sustained left-hand bass line that follows the
 *           lowest sounding note beat by beat.
 *  COVER  — Hard of a song arranged from a whole band (Song.pianoCover): Hard's right hand made tidy
 *           (tune on top, the band's figures, soft chords in rests) over a steady broken-chord left
 *           hand (music/cover.ts, generateCover).
 *
 * The tune without a singer is the instruments' tune (music/melody.ts instrumentLine): ONE smooth
 * lead line through the right-hand notes, found like the sung line (best path, jumps cost), so
 * the right hand no longer hops between a band's piano chord tops and the lead instrument. Easy
 * plays it on the 8th grid (easySungLine) with isolated octave leaps folded back; Medium strikes
 * each tune note with chord tones below it, keeps chords struck under a held tune note only up
 * to a sixth above it (MEDIUM_TUNE) and drops the chord tops further up.
 *
 * When the transcription carries a sung melody line (notes with role 'melody', from the
 * separated vocal stem), the arrangements are built around it instead:
 *  EASY   right hand = the melody line itself, simplified to 8th notes (one note per 8th: the most
 *         salient / longest; long notes held across 8ths, not re-struck);
 *  MEDIUM right hand = the melody (16th-note grid) plus up to two consonant chord tones BELOW it
 *         taken from the accompaniment; left hand as usual from the accompaniment;
 *  HARD   everything, at the sung pitch.
 * Easy and Medium move the sung line by whole phrases into the right-hand register (median E4–E5,
 * clear of the left hand: music/melody.ts rightHandShifts). Where nobody sings for two bars or more
 * (rap / spoken sections are not in the line, see melody.ts speechSections) the right hand plays
 * the instruments' tune there, as in a song without a singer.
 *
 * Measured (tests/accuracy/inst_eval.py, Easy RH vs the reference tune; old per-onset skyline →
 * tune line; app-run base transcriptions). Raw chroma accuracy (RCA) only credits frames where
 * Easy sounds, so it rises with voicing recall: the tune line's notes are held legato on the 8th
 * grid (easySungLine), and that, not a better choice of notes, is most of its RCA gain (6 MAESTRO
 * pieces 0.395 → 0.451 with voicing recall 0.637 → 0.721). Which notes are chosen, independent of
 * their length: onsetPC (RH onset pitch class vs the reference) / legatoRCA (RCA with both
 * versions' notes held to the next onset):
 *   MAESTRO top voice (6 pieces)          0.600 / 0.546 → 0.636 / 0.563
 *   4 solo piano recordings (PTI top)     0.353 / 0.382 → 0.380 / 0.408 (jazz piece 0.206 / 0.188
 *                                         → 0.198 / 0.172: still slightly worse; Medium 0.124 → 0.108)
 *   band track (band-instrumental-1, lead)   0.584 / 0.479 → 0.580 / 0.477 (flat; confident lead
 *                                         frames legatoRCA 0.553 → 0.551)
 *   instrumental gaps of 4 sung songs     0.470 / 0.314 → 0.426 / 0.273 (114 → 104 scored onsets:
 *                                         flat to slightly worse, not shown better)
 * Levels 2027-01 (levelShape.ts, tuneNet.ts). Solo piano songs (not a band, no singer): the tune is picked by a small
 * trained tune finder (pianoTune), fitted into Easy's 8ths as a whole (fitTune); Easy's bass gets a second note of the
 * harmony, rings on under a broken chord (ringingBass) and is struck again every bar; Medium has chord notes under the tune on the beats only, hands chords the
 * right hand can't reach to the free left hand, and has no quick left-hand leaps. MIDI files begun off the count use the
 * sheet's corrected beats (trackedTempo). Measured on POP909 songs kept out of the training, before → after:
 *   Easy    tune notes played 69 → 84 %, those on a beat or long 75 → 89 %; left hand fits the chord 88 → 94 %, on its root
 *           77 → 89 %; the chord's third heard 20 → 40 % of the time; strikes per second right 1.6 → 1.8, left 0.6 → 0.5
 *   Medium  tune notes 91 → 94 %, left hand fits the chord 81 → 88 %, left-hand leaps over an octave within 0.6 s 6.3 → 0.1
 *           a minute, notes 76 → 69 % of Hard's
 *   played-in MIDI files whose Easy is on the wrong beats: 74 → 14 of 91
 *   piano covers of bands (Easy): chord 89 → 89 %, root 72 → 81 %, third 18 → 35 %, tune 76 → 76 %
 *   161 classical scores, such leaps in all: Medium 3466 → 89, Easy 101 → 22; top line kept: Medium 95 → 97 %, Easy
 *           90 → 87 % (tunes faster than about five notes a second are thinned on purpose, levelShape.ts tightGap)
 * Smoothness is the clear gain of the instruments' tune: Easy leaps over an octave 3.3 → 1.4 % (MAESTRO), 6.0 → 0.8 %
 * (band-instrumental-1). Sung sections of vocal songs and Easy LH are unchanged.
 */
import type { Arrangement, Difficulty, Note, PedalRange, TempoInfo } from './types';
import { autoPedal } from './autoPedal';
import { asHeard } from './noteLength';
import { clusterOnsets } from './hands';
import { beatPeriodAt, beatToTime, timeToBeat } from './beats';
import { quarterGrid } from './tempoFix';
import { quantizeNotes } from './quantize';
import { newNoteId, songDuration, sortNotes } from './cleanup';
import { BAND_TUNE, fixOctaveOutliers, instrumentLine, rightHandShifts, tuneCandidates, type TuneOptions } from './melody';
import { enforcePlayability, LEVEL_OPTIONS, playabilityPass } from './playability';
import {
  COVER,
  bandFill,
  chordWindowBeats,
  chordsFromProfiles,
  chorusDynamics,
  cleanIntro,
  cleanRightHand,
  dropUnderLeft,
  finalChord,
  limitReach,
  rightHandCeiling,
  rightHandPads,
  rightHandWithTones,
  songKey,
  tuneOnTopV2,
  windowKeys,
  windowProfiles,
  windowsPerBar,
} from './cover';
import { refineChords, smoothChords } from './coverChords';
import { coverSections, voteProfiles } from './coverSections';
import { type CoverStyle, coverLeftHand, patternOf, rightHandStabs } from './coverStyles';
import { modelCover } from './modelCover';
import { LEVEL_SHAPE, fittedLine, fillLeft, ringingBass, withPartners, withoutFastLeaps } from './levelShape';
import { netLine, tuneScores } from './tuneNet';
import { trackedTempo } from '../sheet/grid';

/**
 * Hand-span pass (music/playability.ts enforcePlayability): no hand holds or strikes notes further
 * apart than it can reach. On Medium, out-of-reach notes move to the other hand when it is free
 * and in range, else the least important ones (inner / doubled) go; on Hard notes are only
 * reassigned to the other hand (every note is kept), except for songs arranged from a whole band
 * (playableBand).
 */
function playable(notes: Note[], level: 'medium' | 'hard'): Note[] {
  return sortNotes(enforcePlayability(notes, level));
}

/**
 * Hard for a song arranged from a whole band (ArrangementOptions.handLimits): the same reach (a ninth)
 * and up to five notes per hand, but held notes may be let go early and doubled / inner notes dropped
 * as on Medium, since the band model and Basic Pitch write down every instrument (bass an octave below
 * the left hand, chords doubled in octaves). Measured on a full-song band-model transcription
 * (3,972 notes): onsets where a hand spanned more than a ninth, left / right, 76 / 67 % → 0 / 0 %, with
 * 22 % of the notes dropped (mostly octave doubles and inner notes); a Basic Pitch full song 7 / 12 % →
 * 0 / 0 % with 4.5 % dropped.
 */
function playableBand(notes: Note[]): Note[] {
  return sortNotes(playabilityPass(notes, { ...LEVEL_OPTIONS.hard, trimShort: true, trimLong: true, drop: true }).notes);
}

const CONSONANCE: Record<number, number> = { 3: 0.9, 4: 1, 5: 0.7, 7: 1, 8: 0.8, 9: 0.9, 12: 0.95, 15: 0.8, 16: 0.8 };

function fixSamePitchOverlaps(notes: Note[]): Note[] {
  const sorted = sortNotes(notes);
  const lastByPitch = new Map<number, Note>();
  const out: Note[] = [];
  for (const n of sorted) {
    const prev = lastByPitch.get(n.midi);
    if (prev && Math.abs(prev.start - n.start) < 0.01) {
      prev.dur = Math.max(prev.dur, n.dur);
      prev.vel = Math.max(prev.vel, n.vel);
      continue;
    }
    if (prev && prev.start + prev.dur > n.start) prev.dur = Math.max(0.03, n.start - prev.start - 0.005);
    lastByPitch.set(n.midi, n);
    out.push(n);
  }
  return out;
}

function quantStrength(tempo: TempoInfo): number {
  // weak tempo estimates should not drag notes onto a wrong grid
  return tempo.confidence > 0.25 ? 1 : tempo.confidence > 0.1 ? 0.6 : 0.3;
}

/**
 * Grid refinement for a slow, unreliable tempo estimate: below 84 BPM with confidence < 0.5 the
 * tracker has almost always locked onto every other beat of a faster song (vocal-5:
 * 65 BPM at 0.12 for a ~130 BPM song, vocal-4 73 vs ~145), so Easy's "8ths" would really be
 * quarter notes. Then the grids are taken twice as fine (Easy 16ths of the estimate = 8ths of the
 * song). Confident slow tempos are left alone. Only used for songs with a sung line (piano and
 * instrumental arrangements keep their grids).
 */
export function gridFactor(tempo: TempoInfo): 1 | 2 {
  return tempo.bpm < 84 && tempo.confidence < 0.5 ? 2 : 1;
}

/** Two bars of 4/4 without singing count as an instrumental stretch. */
const MELODY_GAP_BEATS = 8;

/**
 * Stretches of at least `minBeats` beats in which no melody note sounds, shrunk by one beat at
 * each end (so instrumental fills never butt against the sung line). `factor` (gridFactor) is how
 * many real beats one tracked beat spans: on a half-time estimate (factor 2) the threshold and the
 * trim are still counted in real beats, so two real bars without singing are a gap.
 */
export function melodyGaps(melody: Note[], tempo: TempoInfo, duration: number, minBeats = MELODY_GAP_BEATS, factor = 1): [number, number][] {
  const gaps: [number, number][] = [];
  const mel = sortNotes(melody);
  let cursor = 0;
  const push = (a: number, b: number, last: boolean) => {
    const beat = beatPeriodAt(tempo.beats, a, tempo.bpm) / Math.max(1, factor);
    if (b - a >= beat * minBeats) gaps.push([a === 0 ? -Infinity : a + beat, last ? Infinity : b - beat]);
  };
  for (const m of mel) {
    if (m.start > cursor) push(cursor, m.start, false);
    cursor = Math.max(cursor, m.start + m.dur);
  }
  if (duration > cursor) push(cursor, duration, true);
  return gaps;
}

function inRanges(ranges: [number, number][], t: number): boolean {
  for (const [a, b] of ranges) if (t >= a && t < b) return true;
  return false;
}

export interface ArrangementOptions {
  /**
   * The base's hands come from the score (TranscriptionInfo.handsFromScore): Hard is then the
   * part exactly as written, without the hand-span pass (that pass is for transcriptions, whose
   * hands are guessed).
   */
  handsFromScore?: boolean;
  /**
   * Song made from audio with the automatic pedal on (Song.autoPedal): Medium and Hard get
   * sustain pedal derived from their notes (music/autoPedal.ts) instead of `basePedal`.
   */
  autoPedal?: boolean;
  /**
   * The base is "as played", with `basePedal` carrying the sound (Song.noteLength 'played', the
   * high-accuracy piano model): Easy has no pedal, so it is built from the notes as they ring under
   * that pedal (music/noteLength.ts asHeard), the way it is for every other song. Its tune line and
   * bass then hold their notes instead of re-striking them.
   */
  easyAsHeard?: boolean;
  /**
   * The base was arranged from a whole song, not a piano (songs.ts arrangementOptions): Hard keeps
   * every hand within reach by letting go of held notes and dropping doubled / inner ones too
   * (playableBand), not only by moving notes to the other hand. Off: Hard keeps every note as
   * transcribed (piano recordings: those notes were played).
   */
  handLimits?: boolean;
  /**
   * Hard is a piano cover of a song arranged from a whole band (Song.pianoCover, generateCover)
   * instead of every note heard.
   */
  cover?: boolean;
  /**
   * The piano cover's style (Song.coverStyle, coverStyles.ts); with `cover`, Easy and Medium are made
   * from the cover too. Absent: 'auto'.
   */
  coverStyle?: CoverStyle;
  /**
   * With `cover`: the base is the band cover model's own piano cover (TranscriptionInfo.bandModel `cover`), so the
   * cover is made from it by music/modelCover.ts (hand limits, the sung line on top, the stretch limit; a style
   * other than Auto puts its left-hand pattern under the model's right hand) instead of Cover v2 (generateCover).
   */
  modelCover?: boolean;
  /**
   * A song made from audio (songs.ts arrangementOptions): Easy, Medium, the cover's simpler levels and
   * the automatic pedal count the grid in quarter notes (tempoFix.ts quarterGrid), whatever time
   * signature was chosen for it (6/8 counts eighth notes, 2/2 half notes). So Easy's 8th-note grid stays
   * 8th notes, and 4/4 or 2/2 give the same notes. The cover itself follows a 6/8 grid's own beats.
   * Off (MIDI files, sheet music, the demo): their levels keep the grid they always had.
   */
  quarterGrid?: boolean;
}

const playedTempos = new WeakMap<Note[], { tempo: TempoInfo; out: TempoInfo }>();
function playedTempo(tempo: TempoInfo, base: Note[], duration: number): TempoInfo {
  const hit = playedTempos.get(base);
  if (hit?.tempo === tempo) return hit.out;
  const out = trackedTempo(tempo, base, duration);
  playedTempos.set(base, { tempo, out });
  return out;
}

/** The grids a level is made on: `q` for quantizing and the pedal, `cover` for the piano cover (see quarterGrid). */
function levelGrids(tempo: TempoInfo, opts: ArrangementOptions, base: Note[] = [], duration = 0): { q: TempoInfo; cover: TempoInfo } {
  // a MIDI file played in without a click has beats its notes don't follow: the levels use the sheet's
  if (!opts.quarterGrid) return { q: tempo.source === 'midi' ? playedTempo(tempo, base, duration) : tempo, cover: tempo };
  const q = quarterGrid(tempo);
  return { q, cover: (tempo.beatUnit ?? 4) === 8 ? tempo : q };
}

export function generateHard(base: Note[], opts: ArrangementOptions = {}): Note[] {
  const notes = sortNotes(base.map((n) => ({ ...n })));
  if (opts.handsFromScore) return notes;
  return opts.handLimits ? playableBand(notes) : playable(notes, 'hard');
}

/**
 * The instruments' tune (melody.ts instrumentLine) through the accompaniment notes that start in
 * `ranges` (the instrumental stretches; everywhere for a song without a sung line).
 */
export function tuneLine(accomp: Note[], ranges: [number, number][], opts?: Partial<TuneOptions>): Note[] {
  return instrumentLine(
    tuneCandidates(accomp, opts?.leftMin).filter((n) => inRanges(ranges, n.start)),
    opts,
  );
}

/** The line note sounding at time t (or the nearest one within `reach` s), from a time-sorted monophonic line. */
function lineNoteNear(line: Note[], starts: number[], t: number, reach: number): Note | null {
  let lo = 0;
  let hi = starts.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (starts[mid] <= t) lo = mid + 1;
    else hi = mid;
  }
  const prev = line[lo - 1];
  if (prev && prev.start + prev.dur > t + 0.03) return prev;
  const next = line[lo];
  const dPrev = prev ? t - (prev.start + prev.dur) : Infinity;
  const dNext = next ? next.start - t : Infinity;
  if (Math.min(dPrev, dNext) > reach) return null;
  return dPrev <= dNext ? prev : next;
}

function chordTones(top: Note, below: Note[], count: number, noDouble = false): Note[] {
  const inReach = below.filter((n) => n.midi < top.midi && top.midi - n.midi <= 12);
  // (an octave under the tune adds no harmony: another chord note first)
  const other = noDouble ? inReach.filter((n) => top.midi - n.midi < 12 && top.midi - n.midi > 2) : inReach;
  return (other.length ? other : inReach)
    .map((n) => ({ n, s: (CONSONANCE[top.midi - n.midi] ?? 0.2) + n.vel * 0.5 - (n.src === 'piano' ? BLEND_LEVELS.fillChordPenalty : 0) }))
    .sort((a, b) => b.s - a.s)
    .slice(0, count)
    .map((x) => x.n);
}

/**
 * The piano-model blend's fills (Note.src 'piano') in the tune line Easy and Medium follow: 'holes'
 * lets them into it only where the line without them has no note (a run of fills under the tune took
 * the line over: band-instrumental-1 Medium lost two bridge lead notes that way, while keeping them out
 * altogether lost the notes they add between the tune's phrases); 'all' / 'none' for measurements.
 * `fillChordPenalty`: Medium's chord tones under the tune prefer the app's own notes to fills by this
 * much of the chord-tone score (a fill had replaced a bridge lead note). `mediumRestrikes` false: Medium,
 * like Easy, joins re-strike pieces back into one note (withoutRestrikes); with them Medium had 17.9 %
 * more notes per second than without the blend on band-instrumental-1 (limit 15 %), and the Slakh set's
 * Medium lead coverage fell 58.2 -> 57.9 % instead of rising to 59.4 %.
 */
export const BLEND_LEVELS = { fillsInTune: 'holes' as 'all' | 'holes' | 'none', fillChordPenalty: 0.3, mediumRestrikes: false };
const withoutFills = (notes: Note[]) => notes.filter((n) => n.src !== 'piano');

/**
 * The tune of a piano part (no band): the tune finder's line (tuneNet.ts), and where it finds none for a while
 * (an intro, a stretch of accompaniment) the instruments' line by the rules.
 */
export function pianoTune(notes: Note[], ranges: [number, number][], tempo: TempoInfo, written = false): Note[] {
  // written music says which hand plays what: the tune is the right hand's (or a high left-hand note)
  const may = written ? tuneCandidates(notes) : notes;
  const found = netLine(may, written ? tuneScores(notes) : undefined, written).filter((n) => inRanges(ranges, n.start));
  const rules = tuneLine(notes, ranges);
  if (found.length < 8) return rules;
  const out = [...found];
  let from = -Infinity;
  let r = 0;
  for (const n of [...found, null]) {
    const to = n ? n.start : Infinity;
    const beat = beatPeriodAt(tempo.beats, Number.isFinite(from) ? from : to, tempo.bpm);
    if (to - from > 1.5 * beat) {
      while (r < rules.length && rules[r].start < from + 0.45 * beat) r++;
      for (; r < rules.length && rules[r].start < to - 0.45 * beat; r++) out.push({ ...rules[r], dur: Math.min(rules[r].dur, Math.max(0.05, to - rules[r].start - 0.005)) });
    }
    if (n) from = n.start + n.dur;
  }
  return sortNotes(out);
}

/** tuneLine with the blend's fills as BLEND_LEVELS.fillsInTune says. */
export function blendTuneLine(accomp: Note[], ranges: [number, number][], opts?: Partial<TuneOptions>): Note[] {
  const mode = BLEND_LEVELS.fillsInTune;
  if (mode === 'all' || !accomp.some((n) => n.src === 'piano')) return tuneLine(accomp, ranges, opts);
  const own = tuneLine(withoutFills(accomp), ranges, opts);
  if (mode === 'none') return own;
  const ownIdx = sortNotes(own);
  const free = (n: Note) => !ownIdx.some((m) => m.start < n.start + n.dur - 0.03 && n.start < m.start + m.dur - 0.03);
  const added = tuneLine(accomp, ranges, opts).filter((n) => n.src === 'piano' && free(n));
  return added.length ? sortNotes([...own, ...added]) : own;
}

/**
 * Medium right hand in instrumental stretches: a chord struck under a held tune note keeps its
 * tones below the tune and those at most `keepAbove` semitones above it (a melody note the line
 * reduction skipped, an ornament); chord tops further above (another instrument's register, the
 * hopping skyline) are dropped. `reach` (s): how far from a tune note a chord still counts as
 * under it. `blendFills`: the piano-model blend's fills (Note.src 'piano') Medium keeps: 'tune' only
 * those its tune line picks (BLEND_LEVELS), 'withApp' also those struck with an app note of their hand
 * (chord tones), 'all' every one. 'withApp' (re-strikes joined back): band-instrumental-1 Medium lead
 * recall 52.3 % with 'tune' -> 54.5 %, notes per second +14 % over the song without the blend (limit 15 %).
 */
export const MEDIUM_TUNE = { keepAbove: 9, reach: 0.5, blendFills: 'withApp' as 'all' | 'tune' | 'withApp' };

/**
 * Re-strike pieces (Note.src 'restrike', music/pianoBlend.ts blendRestrikes) joined back into the note
 * they were split from (Easy, and Medium unless BLEND_LEVELS.mediumRestrikes): Easy's 8th-grid tune
 * dropped the short second piece, which left a hole where the held note sounded.
 */
export function withoutRestrikes(notes: Note[]): Note[] {
  if (!notes.some((n) => n.src === 'restrike')) return notes;
  const out: Note[] = [];
  const lastOf = new Map<number, Note>();
  for (const n of [...notes].sort((a, b) => a.start - b.start)) {
    const prev = lastOf.get(n.midi);
    if (n.src === 'restrike' && prev && n.start - (prev.start + prev.dur) <= 0.02) {
      prev.dur = n.start + n.dur - prev.start;
      continue;
    }
    const c = { ...n };
    out.push(c);
    lastOf.set(n.midi, c);
  }
  return out;
}

/** Easy and Medium are built without Hard-only notes (role 'lead', see Note.role). */
export function withoutHardOnly(notes: Note[]): Note[] {
  return notes.some((n) => n.role === 'lead') ? notes.filter((n) => n.role !== 'lead') : notes;
}

/**
 * `written`: sheet music whose hands are known. `released`: gets the pedal that keeps a low note ringing where the left
 * hand lets go of it for a chord.
 */
export function generateMedium(allNotes: Note[], tempo: TempoInfo, band = false, { written = false, released }: { written?: boolean; released?: PedalRange[] } = {}): Note[] {
  const base = BLEND_LEVELS.mediumRestrikes ? withoutHardOnly(allNotes) : withoutRestrikes(withoutHardOnly(allNotes));
  const melody = base.filter((n) => n.role === 'melody');
  const fine = melody.length ? gridFactor(tempo) : 1;
  const accomp = melody.length ? base.filter((n) => n.role !== 'melody') : base;
  const clusters = clusterOnsets(accomp, 0.04);
  // with a sung line the right hand follows it; the accompaniment's right hand only fills long
  // instrumental stretches, where its top voice follows the instruments' tune
  const gaps = melody.length ? melodyGaps(melody, tempo, songDuration(base), MELODY_GAP_BEATS, fine) : [[-Infinity, Infinity] as [number, number]];
  const calm = LEVEL_SHAPE.calmMedium;
  const tune = !band && !melody.length && LEVEL_SHAPE.netTune ? pianoTune(accomp, gaps, tempo, written) : blendTuneLine(accomp, gaps, band ? BAND_TUNE : undefined);
  const onBeat = (t: number) => {
    const b = timeToBeat(tempo.beats, t, tempo.bpm) * fine;
    return (Math.abs(b - Math.round(b)) * beatPeriodAt(tempo.beats, t, tempo.bpm)) / fine <= 0.07;
  };
  const tuneIds = new Set(tune.map((n) => n.id));
  const tuneStarts = tune.map((n) => n.start);
  // the piano-model blend's fills (Note.src): 'tune' keeps only those the tune line picks; 'withApp'
  // also those struck with an app note of the same hand (chord tones), not fills on their own
  const fillMode = MEDIUM_TUNE.blendFills;
  const isFill = (n: Note) => n.src === 'piano' && !tuneIds.has(n.id);
  const rh: Note[][] = [];
  const lh: Note[][] = [];
  /** chords handed to the left hand (calm) */
  const handed = new Set<Note[]>();
  // groups whose first note is a line note (the tune or the sung melody): kept when thinning
  const lineGroups = new Set<Note[]>();
  for (const c0 of clusters) {
    const c =
      fillMode === 'all' || !c0.some(isFill)
        ? c0
        : c0.filter((n) => !isFill(n) || (fillMode === 'withApp' && c0.some((m) => m.hand === n.hand && m.src !== 'piano')));
    if (!c.length) continue;
    const r = c.filter((n) => n.hand === 'R' && !tuneIds.has(n.id)).sort((a, b) => b.midi - a.midi);
    const l = c.filter((n) => n.hand === 'L' && !tuneIds.has(n.id)).sort((a, b) => a.midi - b.midi);
    if (inRanges(gaps, c[0].start)) {
      const own = c.find((n) => tuneIds.has(n.id));
      if (calm && !l.length && r.length >= 2 && onBeat(c[0].start)) {
        // a chord too far under the tune for the right hand: the free left hand plays it
        const over = own ?? lineNoteNear(tune, tuneStarts, c[0].start, 0);
        const low = r[r.length - 1];
        const mate = r[r.length - 2];
        if (over && over.midi - low.midi >= 7 && mate.midi <= 65 && mate.midi - low.midi <= 9 && over.midi - mate.midi >= 3) {
          const g = [low, mate].map((n) => ({ ...n, hand: 'L' as const }));
          handed.add(g);
          lh.push(g);
          // (two notes and the bass carry the harmony: the rest of the chord is left out)
          r.length = 0;
        }
      }
      const on = !calm || onBeat(c[0].start);
      const count = !on ? 0 : r.length + (own ? 1 : 0) >= 4 ? 2 : 1;
      if (own) {
        // the tune note on top, chord tones below it
        const top = { ...own, hand: 'R' as const };
        const g = [top, ...chordTones(top, r, count, calm)];
        lineGroups.add(g);
        rh.push(g);
      } else if (r.length) {
        // chord under a held tune note: only the tones below it (the tops above it were the
        // hopping skyline); far from any tune note: as before, top + support
        const ref = lineNoteNear(tune, tuneStarts, c[0].start, MEDIUM_TUNE.reach);
        const top = ref ? r.find((n) => n.midi - ref.midi <= (calm ? -1 : MEDIUM_TUNE.keepAbove)) : r[0];
        if (top && calm && ref) {
          // between tune notes: one quiet note under the tune, in reach, not crowding it
          const next = tuneStarts.find((t) => t > c[0].start + 0.02) ?? Infinity;
          const near = r.find((n) => n.midi < ref.midi && ref.midi - n.midi <= 12);
          if (near && c[0].start - ref.start >= LEVEL_SHAPE.mediumGap && next - c[0].start >= LEVEL_SHAPE.mediumGap) rh.push([near]);
        } else if (top) {
          const g = !ref || top.midi > ref.midi ? [top, ...chordTones(top, r.filter((n) => n !== top), count, calm)] : chordTones(ref, r, count);
          if (g.length) rh.push(g);
        }
      }
    }
    if (l.length) {
      const bass = l[0];
      const extra = l
        .slice(1)
        .filter((n) => n.midi - bass.midi <= (calm ? 12 : 16) && (!calm || onBeat(bass.start)))
        .map((n) => ({ n, s: (CONSONANCE[n.midi - bass.midi] ?? 0.1) + n.vel * 0.3 }))
        .sort((a, b) => b.s - a.s)
        .slice(0, 1)
        .map((x) => x.n);
      lh.push([bass, ...extra]);
    }
  }
  if (handed.size) lh.sort((a, b) => a[0].start - b[0].start);
  const sungGroups = new Set<Note[]>(melody.length ? placeSungGroups(melodyWithChordTones(melody, accomp, 2), accomp.filter((n) => n.hand === 'L')) : []);
  for (const g of sungGroups) lineGroups.add(g);
  rh.push(...sungGroups);
  rh.sort((a, b) => a[0].start - b[0].start);
  const thin = (groups: Note[][], divisions: number): Note[] => {
    const kept: Note[][] = [];
    for (const g of groups) {
      const prev = kept[kept.length - 1];
      const minGap = (beatPeriodAt(tempo.beats, g[0].start, tempo.bpm) / divisions) * 0.85;
      if (prev && g[0].start - prev[0].start < minGap) {
        const strength = (x: Note[]) => Math.max(...x.map((n) => n.vel)) + x[0].midi / 400;
        const gLine = lineGroups.has(g);
        const pLine = lineGroups.has(prev);
        // a line note is never dropped for a chord without one, nor for the ornament right before it
        const ornament = calm && gLine && pLine && prev[0].dur < 0.7 * minGap && g[0].dur > 2 * prev[0].dur;
        if ((gLine && !pLine) || ornament || (gLine === pLine && strength(g) > strength(prev) + 0.15)) kept[kept.length - 1] = g;
        continue;
      }
      kept.push(g);
    }
    return kept.flat();
  };
  const sungNotes = new Set<Note>([...sungGroups].flat());
  const rhKept = thin(rh, 4 * fine);
  const keepEnd = rhKept.map((n) => sungNotes.has(n));
  let lhKept: Note[];
  if (calm) {
    // every half beat, or every beat of a fast song; held to the next strike; no quick leaps
    const half = beatPeriodAt(tempo.beats, songDuration(base) / 2, tempo.bpm) / (2 * fine);
    const strikes = clusterOnsets(thin(lh, half >= LEVEL_SHAPE.mediumGap ? 2 * fine : fine), 0.04).map((g) => g.sort((a, b) => a.midi - b.midi));
    const rs = [...rhKept].sort((a, b) => a.start - b.start);
    let j = 0;
    const roof = (t: number) => {
      while (j < rs.length && rs[j].start < t - 4) j++;
      let low = Infinity;
      for (let k = j; k < rs.length && rs[k].start <= t + 0.05; k++) if (rs[k].start + rs[k].dur > t + 0.03) low = Math.min(low, rs[k].midi);
      return low;
    };
    const even = withoutFastLeaps(strikes, roof);
    if (LEVEL_SHAPE.mediumFill) fillLeft(even, base, rs, roof, onBeat);
    lhKept = even.flatMap((g, i, all) => {
      const next = all[i + 1]?.[0].start ?? Infinity;
      const upTo = Math.min(next - g[0].start - 0.02, beatPeriodAt(tempo.beats, g[0].start, tempo.bpm));
      // a note the hand can't hold while it plays the next strike is let go there
      const reach = next < Infinity ? Math.max(...all[i + 1].map((n) => n.midi)) : 0;
      if (released && handed.size && g.some((n) => n.start + n.dur > next + 0.2 && reach - n.midi > 12)) {
        const last = released[released.length - 1];
        if (last && last.end > g[0].start - 0.03) last.end = Math.max(last.start + 0.05, g[0].start - 0.03);
        released.push({ start: g[0].start, end: Math.max(...g.map((n) => n.start + n.dur)) });
      }
      return g.map((n) => ({ ...n, dur: n.start + n.dur > next && reach - n.midi > 12 ? Math.max(0.05, next - n.start - 0.02) : Math.max(n.dur, upTo) }));
    });
  } else lhKept = thin(lh, 2 * fine);
  const notes = [...rhKept, ...lhKept].map((n) => ({ ...n, id: newNoteId() }));
  const q = quantizeNotes(notes, tempo, {
    subdivision: 4 * fine,
    strength: quantStrength(tempo),
    quantizeDurations: false,
    window: 0.45,
    // triplet passages (shuffle, 12/8 ballads) stay triplets instead of becoming 16th rhythms
    triplets: true,
  });
  // a sung line (and the chord tones struck with it) keeps its note ends
  for (let i = 0; i < keepEnd.length; i++) if (keepEnd[i]) q[i] = { ...q[i], dur: Math.max(0.06, notes[i].start + notes[i].dur - q[i].start) };
  return playable(fixSamePitchOverlaps(q), 'medium');
}

/**
 * Piano cover of a song arranged from a whole band (music/cover.ts, cover v2): Hard's right hand made
 * tidy with the tune on top and a little louder; the style's left-hand pattern (coverStyles.ts) on the
 * band's chords (with 7ths, sus and slash chords: coverChords.ts), the same in every repeat of a
 * section (coverSections.ts); louder choruses, a clean start and a held final chord.
 */
export function generateCover(allNotes: Note[], tempo: TempoInfo, duration: number, style: CoverStyle = 'auto'): Note[] {
  const base = withoutRestrikes(withoutHardOnly(allNotes));
  if (!base.length) return [];
  const melody = base.filter((n) => n.role === 'melody');
  const fine = melody.length ? gridFactor(tempo) : 1;
  const accomp = melody.length ? base.filter((n) => n.role !== 'melody') : base;
  const end = duration > 0 ? duration : songDuration(base);
  const wb = chordWindowBeats(tempo, end);
  const windows = wb.map(([s, e]) => [s, e] as [number, number]);
  const keys = COVER.keyChanges ? windowKeys(base, windows, songKey(base), windowsPerBar(tempo)) : songKey(base);
  const own = windowProfiles(accomp, windows);
  const sec = coverSections(own, windows, wb.map((x) => x[2]), tempo, accomp);
  const profiles = COVER.voteRepeats ? voteProfiles(own, sec.group) : own;
  const chords = refineChords(smoothChords(chordsFromProfiles(profiles, windows, keys), profiles, keys), profiles, keys);
  const pattern = patternOf(style, tempo);
  const boost = sec.chorus.map(() => 0);
  if (COVER.rhFrom === 'hard') {
    // the right hand first (the tune is what matters), then the left hand under it
    const tuneHint = !melody.length && COVER.rhTuneTop ? blendTuneLine(accomp, [[-Infinity, Infinity]], BAND_TUNE) : [];
    const cleaned = cleanRightHand(playableBand(sortNotes(allNotes.map((n) => ({ ...n })))).filter((n) => n.hand === 'R'), [], tuneHint);
    const { notes: rh0, tune } = tuneOnTopV2(cleaned);
    const left = coverLeftHand(chords, tempo, accomp, { pattern, group: sec.group, boost, fuller: sec.lastChorus, ceiling: rightHandCeiling(rh0, tune) });
    const right = dropUnderLeft(rh0, left, tune);
    const stabs = pattern === 'energetic' ? rightHandStabs(right, left, chords, tempo, (b) => tempo.beatsPerBar % 2 === 0 && b % 2 === 1) : [];
    const full = rightHandStabs([...right, ...stabs], left, chords, tempo, (b) => b === 0, (ci) => sec.lastChorus[ci]);
    const pads = rightHandPads([...right, ...stabs, ...full], left, chords, tempo);
    let out = chorusDynamics([...right, ...stabs, ...full, ...pads, ...left], windows, sec.chorus, sec.lastChorus);
    if (COVER.cleanIntro) out = cleanIntro(out, chords, tune);
    if (COVER.finalChord) out = finalChord(out, chords, end, windowsPerBar(tempo));
    out = limitReach(limitReach(out, 'R', COVER.rhReach), 'L', COVER.lhReach);
    return sortNotes(out);
  }
  const left = coverLeftHand(chords, tempo, accomp, { pattern, group: sec.group });
  const gaps = melody.length ? melodyGaps(melody, tempo, end, COVER.gapBeats, fine) : [[-Infinity, Infinity] as [number, number]];
  const line = sortNotes([...melody, ...blendTuneLine(accomp, gaps, BAND_TUNE)]);
  const shifts = rightHandShifts(line, left);
  const placed = line.map((n) => ({ ...n, id: newNoteId(), midi: Math.min(108, n.midi + (shifts.get(n) ?? 0)), hand: 'R' as const }));
  const q = !COVER.quantizeLine ? placed : quantizeNotes(placed, tempo, { subdivision: 4 * fine, strength: quantStrength(tempo), quantizeDurations: false, window: 0.45, triplets: true });
  if (!COVER.bandFill) {
    const rh0 = rightHandWithTones(q, chords, tempo);
    return sortNotes([...rh0, ...rightHandPads(rh0, left, chords, tempo), ...left]);
  }
  // the band's own notes under the tune; made-up chord tones only where the band strikes nothing with a tune note
  const raw = bandFill(q, accomp, tempo, line);
  const fill = !COVER.quantizeLine ? raw : quantizeNotes(raw, tempo, { subdivision: 4 * fine, strength: quantStrength(tempo), quantizeDurations: false, window: 0.45, triplets: true });
  const fillStarts = new Set(fill.map((n) => Math.round(n.start * 20)));
  const qIds = new Set(q.map((n) => n.id));
  const rh = rightHandWithTones(q, chords, tempo).filter((n) => qIds.has(n.id) || !fillStarts.has(Math.round(n.start * 20)));
  const pads = rightHandPads([...rh, ...fill], left, chords, tempo);
  return sortNotes([...rh, ...fill, ...pads, ...left]);
}

/**
 * The cover's right-hand strikes that carry its tune (each strike's top note is the tune there). With
 * `underSung` (a band model cover with a sung line, music/modelCover.ts), a strike that starts under a sung note
 * still held is an accompaniment fill under the singer, not the tune: it is left out, so Easy and Medium hold the
 * singer's note there.
 */
export function tuneStrikes(rh: Note[], underSung = false): Note[][] {
  const groups = clusterOnsets(rh, 0.04);
  if (!underSung) return groups;
  const sung = rh.filter((n) => n.role === 'melody').sort((a, b) => a.start - b.start);
  if (!sung.length) return groups;
  const maxDur = Math.max(...sung.map((n) => n.dur));
  let lo = 0;
  return groups.filter((g) => {
    if (g.some((n) => n.role === 'melody')) return true;
    const t = Math.min(...g.map((n) => n.start));
    while (lo < sung.length && sung[lo].start + maxDur < t) lo++;
    for (let i = lo; i < sung.length && sung[i].start < t - 0.04; i++) if (sung[i].start + sung[i].dur > t + 0.03) return false;
    return true;
  });
}

/**
 * Medium of a piano cover, made from the cover itself (so every level is the same arrangement): the
 * cover's tune (its right hand's top note at each strike) with one chord tone under it on the beats,
 * and the cover's bass with the next note of its pattern on each chord's first beat, thinned to
 * quarter notes, then the hand-span pass.
 */
export function coverMedium(cover: Note[], tempo: TempoInfo, underSung = false): Note[] {
  const onBeat = (t: number) => {
    const b = timeToBeat(tempo.beats, t, tempo.bpm);
    return Math.abs(b - Math.round(b)) * beatPeriodAt(tempo.beats, t, tempo.bpm) <= 0.07;
  };
  const rh: Note[] = [];
  for (const g of tuneStrikes(cover.filter((n) => n.hand === 'R'), underSung)) {
    const s = [...g].sort((a, b) => b.midi - a.midi);
    const top = s[0];
    rh.push({ ...top, id: newNoteId() });
    if (!onBeat(top.start)) continue;
    const tone = chordTones(top, s.slice(1).filter((n) => top.midi - n.midi >= 3), 1)[0];
    if (tone) rh.push({ ...tone, id: newNoteId(), start: top.start, dur: Math.min(tone.dur, top.dur) });
  }
  const lh: Note[] = [];
  let lastBass = -1;
  for (const g of clusterOnsets(cover.filter((n) => n.hand === 'L'), 0.04)) {
    const s = [...g].sort((a, b) => a.midi - b.midi);
    const low = s[0];
    if (!onBeat(low.start)) continue;
    const prev = lh[lh.length - 1];
    if (prev && low.start - prev.start < beatPeriodAt(tempo.beats, low.start, tempo.bpm) * 0.85) continue;
    lh.push({ ...low, id: newNoteId() });
    if (low.midi !== lastBass && s[1] && s[1].midi - low.midi <= 12) lh.push({ ...s[1], id: newNoteId(), start: low.start });
    lastBass = low.midi;
  }
  // each left-hand note held to the next one (the quarter-note pulse rings)
  const lstarts = [...new Set(lh.map((n) => n.start))].sort((a, b) => a - b);
  for (const n of lh) {
    const nxt = lstarts.find((t) => t > n.start + 0.02);
    if (nxt !== undefined) n.dur = Math.max(n.dur, Math.min(nxt - n.start - 0.02, beatPeriodAt(tempo.beats, n.start, tempo.bpm) * 2));
  }
  const q = quantizeNotes([...rh, ...lh], tempo, { subdivision: 4, strength: quantStrength(tempo), quantizeDurations: false, window: 0.45, triplets: true });
  return playable(fixSamePitchOverlaps(q), 'medium');
}

/**
 * Easy of a piano cover, made from the cover itself: the cover's tune (its right hand's top line) on
 * the 8th grid, isolated octave leaps folded back, over the cover's bass line held beat by beat.
 */
export function coverEasy(cover: Note[], tempo: TempoInfo, duration: number, underSung = false): Note[] {
  const top: Note[] = [];
  for (const g of tuneStrikes(cover.filter((n) => n.hand === 'R'), underSung)) top.push(g.reduce((a, b) => (b.midi > a.midi ? b : a)));
  const line = fixOctaveOutliers(easySungLine(top, tempo, 2), 3, EASY_TUNE.octaveFix).map((n) => ({ ...n, id: newNoteId(), hand: 'R' as const }));
  const lower = cover.filter((n) => n.hand === 'L');
  const lh = easyBassLine(LEVEL_SHAPE.ringBass ? ringingBass(lower, tempo) : lower, tempo, duration);
  for (const l of lh) {
    const over = line.find((m) => m.start <= l.start + 0.05 && m.start + m.dur > l.start && m.midi - l.midi < 4);
    if (over && l.midi - 12 >= 36) l.midi -= 12;
  }
  const qOpts = { subdivision: 2, strength: quantStrength(tempo), quantizeDurations: false, window: 0.5 };
  const left = oneAtATime(quantizeNotes(lh, tempo, qOpts));
  return fixSamePitchOverlaps([...line, ...(LEVEL_SHAPE.partner ? withPartners(left, cover, line) : left)]);
}
/**
 * Medium: moves each melody group (melody note first, then its chord tones) by its phrase's
 * right-hand shift (rightHandShifts against the accompaniment's left hand); chord tones that would
 * then reach down to within 2 semitones of the left hand's top note at that moment are dropped.
 */
export function placeSungGroups(groups: Note[][], left: Note[]): Note[][] {
  const shifts = rightHandShifts(groups.map((g) => g[0]), left);
  const lh = sortNotes(left);
  const lhTopAt = (t: number) => {
    let top = -Infinity;
    for (const l of lh) {
      if (l.start > t + 0.03) break;
      if (l.start + l.dur > t) top = Math.max(top, l.midi);
    }
    return top;
  };
  return groups.map((g) => {
    const s = shifts.get(g[0]) ?? 0;
    const m = { ...g[0], midi: Math.min(108, g[0].midi + s) };
    if (!s) return [m, ...g.slice(1)];
    const floor = lhTopAt(m.start) + 2;
    return [m, ...g.slice(1).map((c) => ({ ...c, midi: c.midi + s })).filter((c) => c.midi > floor && c.midi <= 108)];
  });
}

/**
 * Melody notes, each with up to `maxTones` consonant accompaniment notes below it (within an
 * octave, not a unison/octave of the melody) that are struck with it (±60 ms) or sound at its
 * onset after starting shortly before. Chord tones are re-timed to the melody note, right hand.
 * Groups are sorted by time; the melody note comes first in each group.
 */
export function melodyWithChordTones(melody: Note[], accomp: Note[], maxTones: number): Note[][] {
  const acc = sortNotes(accomp);
  const starts = acc.map((n) => n.start);
  const groups: Note[][] = [];
  for (const m of sortNotes(melody)) {
    const tones: { n: Note; s: number }[] = [];
    // accompaniment notes starting within [m.start - 0.3, m.start + 0.06]
    let lo = 0;
    let hi = starts.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (starts[mid] < m.start - 0.3) lo = mid + 1;
      else hi = mid;
    }
    for (let k = lo; k < acc.length && acc[k].start <= m.start + 0.06; k++) {
      const a = acc[k];
      const iv = m.midi - a.midi;
      if (iv <= 0 || iv >= 12) continue; // below the melody, within an octave (unison/octave: no)
      const struck = Math.abs(a.start - m.start) <= 0.06;
      if (!struck && a.start + a.dur < m.start + 0.1) continue; // not sounding at the melody onset
      const cons = CONSONANCE[iv];
      if (!cons || cons < 0.7) continue;
      tones.push({ n: a, s: cons + a.vel * 0.5 + (struck ? 0.3 : 0) });
    }
    tones.sort((a, b) => b.s - a.s);
    const picked: Note[] = [];
    for (const t of tones) {
      if (picked.length >= maxTones) break;
      if (picked.some((p) => p.midi === t.n.midi || Math.abs(p.midi - t.n.midi) < 2)) continue; // no seconds
      picked.push(t.n);
    }
    groups.push([
      m,
      ...picked.map((p) => {
        const c: Note = { ...p, start: m.start, dur: Math.max(0.1, Math.min(m.dur, p.start + p.dur - m.start)), hand: 'R' };
        delete c.role;
        return c;
      }),
    ]);
  }
  return groups;
}

function median(values: number[]): number {
  if (!values.length) return 0;
  const s = [...values].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

/**
 * Easy right hand from a sung line: one note per 8th-note slot (the most salient / longest; it
 * covers the notes it replaced, legato), starts and ends on the 8th grid, so long notes are held
 * across 8ths instead of re-struck. `div` = grid divisions per beat (2, or 4 for a half-time tempo
 * estimate, see gridFactor). Very short quiet notes (ornaments, scoops) are dropped first.
 */
export function easySungLine(sung: Note[], tempo: TempoInfo, div = 2): Note[] {
  if (!sung.length) return [];
  const medVel = median(sung.map((n) => n.vel));
  const cands = sortNotes(sung).filter((n) => {
    const slotLen = beatPeriodAt(tempo.beats, n.start, tempo.bpm) / div;
    return !(n.dur < slotLen * 0.4 && n.vel < medVel * 0.85);
  });
  if (LEVEL_SHAPE.fitTune) return fittedLine(cands, tempo, div, quantStrength(tempo));
  const bySlot = new Map<number, Note>();
  const slotEnd = new Map<number, number>();
  const score = (x: Note) => x.vel + Math.min(x.dur, 1) * 0.4;
  for (const n of cands) {
    const slot = Math.round(timeToBeat(tempo.beats, n.start, tempo.bpm) * div);
    const prev = bySlot.get(slot);
    if (!prev || score(n) > score(prev)) bySlot.set(slot, n);
    slotEnd.set(slot, Math.max(slotEnd.get(slot) ?? 0, n.start + n.dur));
  }
  const kept = [...bySlot.entries()]
    .sort((x, y) => x[1].start - y[1].start)
    .map(([slot, n]) => ({ ...n, dur: Math.max(n.dur, slotEnd.get(slot)! - n.start), hand: 'R' as const }));
  const q = quantizeNotes(kept, tempo, { subdivision: div, strength: quantStrength(tempo), quantizeDurations: true, window: 0.5 });
  // monophonic: a note ends where the next one starts
  const out: Note[] = [];
  for (const n of q.sort((x, y) => x.start - y.start)) {
    const prev = out[out.length - 1];
    if (prev && n.start - prev.start < 0.02) continue;
    if (prev) prev.dur = Math.max(0.06, Math.min(prev.dur, n.start - prev.start - 0.01));
    out.push({ ...n });
  }
  return out;
}

/** Easy tune notes this many semitones or more from the local median move by an octave (fixOctaveOutliers). */
export const EASY_TUNE = { octaveFix: 9 };

export function generateEasy(allNotes: Note[], tempo: TempoInfo, duration: number, band = false, written = false): Note[] {
  const base = withoutRestrikes(withoutHardOnly(allNotes));
  if (!base.length) return [];
  const sung = base.filter((n) => n.role === 'melody');
  const div = 2 * (sung.length ? gridFactor(tempo) : 1);
  const accomp = sung.length ? base.filter((n) => n.role !== 'melody') : base;
  // left hand first: the sung line is placed clear above it
  const lower = accomp.filter((n) => n.hand === 'L');
  const lhNotes = easyBassLine(LEVEL_SHAPE.ringBass ? ringingBass(lower, tempo) : lower, tempo, duration);

  // 1) instruments' tune (one smooth lead line, melody.ts instrumentLine) in long instrumental
  //    stretches of a song with singing (intro, interludes, solos, rap), else everywhere; on the
  //    8th grid like the sung line
  const gaps = sung.length ? melodyGaps(sung, tempo, duration, MELODY_GAP_BEATS, gridFactor(tempo)) : [[-Infinity, Infinity] as [number, number]];
  // isolated octave leaps are moved back into the line (a beginner's hand stays in one place)
  const line0 = !band && !sung.length && LEVEL_SHAPE.netTune ? pianoTune(accomp, gaps, tempo, written) : blendTuneLine(accomp, gaps, band ? BAND_TUNE : undefined);
  let tune = fixOctaveOutliers(easySungLine(line0, tempo, div), 3, EASY_TUNE.octaveFix);
  // comfortable register: only an implausibly high / low line moves (by octaves, as a whole)
  const med = median(tune.map((n) => n.midi));
  const globalShift = med > 84 ? -12 * Math.ceil((med - 79) / 12) : med < 60 ? 12 * Math.ceil((60 - med) / 12) : 0;
  tune = tune.map((n) => ({ ...n, midi: Math.max(21, Math.min(108, n.midi + globalShift)) }));
  const qOpts = { subdivision: div, strength: quantStrength(tempo), quantizeDurations: false, window: 0.5 };
  const tuneQ = tune.map((n) => ({ ...n, id: newNoteId(), vel: Math.min(1, 0.45 + n.vel * 0.45) }));

  // 2) the sung line on the 8th grid, moved by whole phrases into the right-hand register
  const sungLine = easySungLine(sung, tempo, div);
  const shifts = rightHandShifts(sungLine, lhNotes);
  const sungRh = sungLine.map((n) => ({
    ...n,
    id: newNoteId(),
    midi: Math.min(108, n.midi + (shifts.get(n) ?? 0)),
    vel: Math.min(1, 0.45 + n.vel * 0.45),
  }));

  // 3) one right-hand line (quantising can pull notes together: keep the first per slot)
  const line: Note[] = [];
  for (const n of [...sungRh, ...tuneQ].sort((a, b) => a.start - b.start || b.midi - a.midi)) {
    const prev = line[line.length - 1];
    if (prev && n.start - prev.start < 0.02) continue;
    if (prev) prev.dur = Math.max(0.06, Math.min(prev.dur, n.start - prev.start - 0.01));
    line.push(n);
  }
  // keep the left hand below the melody
  const melodyAt = [...tune, ...sungRh];
  for (const l of lhNotes) {
    const over = melodyAt.find((m) => m.start <= l.start + 0.05 && m.start + m.dur > l.start && m.midi - l.midi < 4);
    if (over && l.midi - 12 >= 36) l.midi -= 12;
  }
  const left = oneAtATime(quantizeNotes(lhNotes, tempo, qOpts));
  // (the second note comes from the accompaniment: a tune note over it need not be in the chord)
  const own = new Set(line0.map((n) => n.id));
  return fixSamePitchOverlaps([...line, ...(LEVEL_SHAPE.partner ? withPartners(left, accomp.filter((n) => !own.has(n.id)), line) : left)]);
}

/** A bass line after quantising: of two notes pulled onto the same moment only the longer stays. */
function oneAtATime(line: Note[]): Note[] {
  const out: Note[] = [];
  for (const n of sortNotes(line)) {
    const prev = out[out.length - 1];
    if (prev && n.start - prev.start < 0.05) {
      if (n.dur > prev.dur) out[out.length - 1] = n;
      continue;
    }
    out.push(n);
  }
  return out;
}

/** Easy left-hand register (pitch classes are kept, octaves folded into it). */
const EASY_BASS_LOW = 43; // G2
const EASY_BASS_HIGH = 57; // A3

/** Easy left hand follows the bass line (role 'bass') where it sounds (see easyBassLine). */
export const EASY_BASS = { followBassLine: true };

export interface EasyBassOptions {
  /** Analysis slot length in beats (default: 1, or ½ at slow tempos where a beat lasts ≥ 0.75 s). */
  slotBeats: number;
}

/**
 * Easy left hand: follows the lowest sounding left-hand note slot by slot (a beat, or half a
 * beat at slow tempos). Each slot is sampled at several points; the pitch that is the lowest
 * sounding note for most of the slot (weighted by velocity) wins. Consecutive slots with the
 * same pitch become one sustained note (pumping 8ths on one bass note → one held note);
 * octaves are folded into G2–A3, pitch classes are kept. Silent slots stay silent. Where the
 * separated bass stem's line (role 'bass') sounds, it is the sampled note: the lowest left-hand
 * note there is often another instrument's (on the first 10 Slakh band tracks, 136 of the 204
 * Easy bass notes at a wrong pitch class were picked while the bass line sounded).
 *
 * (The previous version took the lowest note STARTING in each 2-beat window and held it for
 * the whole window: held bass notes and every change inside the window were lost, and a short
 * low passing/drum note could win — Easy LH matched the bass pitch class on 0.47 of voiced
 * frames vs 0.70 for the transcription's own lowest line; now 0.63.)
 */
export function easyBassLine(left: Note[], tempo: TempoInfo, duration: number, opts?: Partial<EasyBassOptions>): Note[] {
  if (!left.length) return [];
  const o: EasyBassOptions = { slotBeats: 60 / tempo.bpm >= 0.75 ? 0.5 : 1, ...opts };
  const sb = o.slotBeats;
  const notes = sortNotes(left);
  let maxDur = 0;
  for (const n of notes) maxDur = Math.max(maxDur, n.dur);
  const firstBeat = Math.floor(timeToBeat(tempo.beats, notes[0].start, tempo.bpm));
  const lastBeat = Math.ceil(timeToBeat(tempo.beats, Math.min(duration, songDuration(notes)), tempo.bpm));
  const K = Math.max(4, Math.round(8 * sb));
  type Slot = { b: number; t0: number; t1: number; midi: number; vel: number; onset: number; struck: boolean } | null;
  const slots: Slot[] = [];
  let j = 0;
  for (let b = firstBeat; b < lastBeat; b += sb) {
    const t0 = beatToTime(tempo.beats, b, tempo.bpm);
    const t1 = beatToTime(tempo.beats, b + sb, tempo.bpm);
    while (j < notes.length && notes[j].start < t0 - maxDur) j++;
    const active: Note[] = [];
    for (let k = j; k < notes.length && notes[k].start < t1; k++) if (notes[k].start + notes[k].dur > t0) active.push(notes[k]);
    if (!active.length) {
      slots.push(null);
      continue;
    }
    const weight = new Map<number, number>();
    const first = new Map<number, Note>();
    for (let s = 0; s < K; s++) {
      const t = t0 + ((s + 0.5) / K) * (t1 - t0);
      // the bass line (role 'bass', separated band songs) where it sounds, else the lowest note
      let low: Note | null = null;
      let bass: Note | null = null;
      for (const n of active) {
        if (!(n.start <= t && n.start + n.dur > t)) continue;
        if (!low || n.midi < low.midi) low = n;
        if (n.role === 'bass' && (!bass || n.midi < bass.midi)) bass = n;
      }
      if (bass && EASY_BASS.followBassLine) low = bass;
      if (!low) continue;
      weight.set(low.midi, (weight.get(low.midi) ?? 0) + 0.5 + low.vel);
      const f = first.get(low.midi);
      if (!f || low.start < f.start) first.set(low.midi, low);
    }
    let bestMidi = -1;
    let bestW = 0;
    for (const [m, w] of weight) if (w > bestW + 1e-9 || (Math.abs(w - bestW) <= 1e-9 && m < bestMidi)) [bestMidi, bestW] = [m, w];
    if (bestMidi < 0) {
      slots.push(null);
      continue;
    }
    const src = first.get(bestMidi)!;
    // struck in this slot (or a hair before it), not only held into it
    const struck = active.some((n) => n.midi === bestMidi && n.start > t0 - 0.08 && n.start < t0 + 0.5 * (t1 - t0));
    slots.push({ b, t0, t1, midi: bestMidi, vel: src.vel, onset: src.start, struck });
  }
  const fold = (m: number) => {
    let p = m;
    while (p < EASY_BASS_LOW) p += 12;
    while (p > EASY_BASS_HIGH) p -= 12;
    return p;
  };
  const out: Note[] = [];
  let prevSlot: Slot = null;
  let silent = 0;
  let lastBeat0 = -Infinity;
  for (const sl of slots) {
    if (!sl) {
      // a short silence: the bass is held over it
      const last = out[out.length - 1];
      if (last && prevSlot && (silent += sb) <= LEVEL_SHAPE.holdBeats) {
        last.dur = beatToTime(tempo.beats, prevSlot.b + sb + silent, tempo.bpm) - last.start - 0.02;
        continue;
      }
      prevSlot = null;
      continue;
    }
    silent = 0;
    const p = fold(sl.midi);
    const last = out[out.length - 1];
    // the same bass goes on: held, and struck again with the music once a bar (a piano note fades)
    const bar = (((sl.b - tempo.downbeatIndex) % tempo.beatsPerBar) + tempo.beatsPerBar) % tempo.beatsPerBar < 1e-6;
    const again = LEVEL_SHAPE.restrikeBass && sl.struck && last && (bar ? sl.b - lastBeat0 >= 1 : sl.b - lastBeat0 >= tempo.beatsPerBar);
    if (last && prevSlot && last.midi === p && !again) {
      last.dur = sl.t1 - last.start - 0.02;
      prevSlot = sl;
      continue;
    }
    // start on the beat unless the bass note clearly begins later in it
    const start = sl.onset > sl.t0 + (sl.t1 - sl.t0) * 0.4 ? sl.onset : sl.t0;
    if (last && last.start + last.dur > start - 0.01) last.dur = Math.max(0.1, start - last.start - 0.02);
    lastBeat0 = sl.b;
    out.push({ id: newNoteId(), midi: p, start, dur: Math.max(0.15, sl.t1 - start - 0.02), vel: Math.min(1, 0.35 + sl.vel * 0.45), hand: 'L' });
    prevSlot = sl;
  }
  return out;
}

/** Notes cut at `duration` (s); notes starting at or after it are dropped. */
export function clampToDuration(notes: Note[], duration: number): Note[] {
  return notes
    .filter((n) => n.start < duration)
    .map((n) => (n.start + n.dur > duration ? { ...n, dur: Math.max(0.03, duration - n.start) } : n));
}

/** The piano cover of `base` for these options (opts.cover): the band cover model's own, or Cover v2. */
export function makeCover(base: Note[], tempo: TempoInfo, duration: number, opts: ArrangementOptions): Note[] {
  return opts.modelCover ? modelCover(base, tempo, duration, opts.coverStyle) : generateCover(base, tempo, duration, opts.coverStyle);
}

export function generateArrangement(
  difficulty: Difficulty,
  base: Note[],
  basePedal: PedalRange[],
  tempo: TempoInfo,
  duration: number,
  opts: ArrangementOptions = {},
  /** the cover already made with these options (generateAllArrangements makes it once for the three levels) */
  madeCover?: Note[],
): Arrangement {
  const grid = levelGrids(tempo, opts, base, duration);
  const cover = opts.cover ? (madeCover ?? makeCover(base, grid.cover, duration, opts)).map((n) => ({ ...n })) : null;
  const released: PedalRange[] = [];
  const generated = cover
    ? difficulty === 'hard'
      ? cover
      : difficulty === 'medium'
        ? coverMedium(cover, grid.q, !!opts.modelCover)
        : coverEasy(cover, grid.q, duration, !!opts.modelCover)
    : difficulty === 'hard'
      ? generateHard(base, opts)
      : difficulty === 'medium'
        ? generateMedium(base, grid.q, !!opts.handLimits, { written: !!opts.handsFromScore, released })
        : generateEasy(opts.easyAsHeard ? asHeard(base, basePedal) : base, grid.q, duration, !!opts.handLimits, !!opts.handsFromScore);
  // no note sounds past the end of the audio (Easy's bass slots and minimum lengths could reach past it)
  const notes = duration > 0 ? clampToDuration(generated, duration) : generated;
  // a Ballad cover's broken chords ring under the pedal
  const pedalOn = opts.autoPedal || (!!cover && patternOf(opts.coverStyle, grid.cover) === 'ballad');
  return {
    notes,
    pedal: difficulty === 'easy' ? [] : pedalOn ? autoPedal(notes, grid.q, duration > 0 ? duration : Infinity) : basePedal.length ? basePedal.map((p) => ({ ...p })) : released,
    edited: false,
    generatedAt: Date.now(),
  };
}

export function generateAllArrangements(
  base: Note[],
  basePedal: PedalRange[],
  tempo: TempoInfo,
  duration: number,
  opts: ArrangementOptions = {},
  /** with `opts.cover`: the cover to make the levels from (Easy & Medium from Hard pass Hard's notes) */
  madeCover?: Note[],
): Record<Difficulty, Arrangement> {
  const cover = opts.cover ? (madeCover ?? makeCover(base, levelGrids(tempo, opts).cover, duration, opts)) : undefined;
  return {
    easy: generateArrangement('easy', base, basePedal, tempo, duration, opts, cover),
    medium: generateArrangement('medium', base, basePedal, tempo, duration, opts, cover),
    hard: generateArrangement('hard', base, basePedal, tempo, duration, opts, cover),
  };
}
