/**
 * Guitar Pro files (.gp from Guitar Pro 7/8, .gpx from 6, .gp5/.gp4/.gp3), read with alphaTab
 * (@coderline/alphatab, MPL-2.0; only its file reader, loaded when such a file is opened) and turned
 * into the app's score form (lib/score/ir.ts), so they play like any sheet-music file: repeats and
 * alternate endings in order, tempo changes, every track combined into the piano notes; each fretted
 * track also becomes a guitar part with the file's own strings and frets (lib/guitar/importTab.ts).
 *
 * alphaTab numbers strings from the lowest (1 = low E); the app from the highest (1 = high e). Frets
 * count from the capo in both. Jumps (D.C., D.S., Segno, To Coda, Coda, Fine; the double segno and
 * double coda too) become the score form's jump marks (directionMarks), so they play in order as
 * Guitar Pro and alphaTab play them: each jump once, repeats not taken again on the pass after it.
 */
import { fromIR, ScoreImportError, type ParsedScore, type ScoreFormat } from '../score';
import type { IRJump, IRMeasure, IRNote, IRPart, ScoreIR, TabPlace } from '../score/ir';

export const GUITAR_PRO_EXTENSIONS = ['gp', 'gpx', 'gp5', 'gp4', 'gp3'];
const MAX_BYTES = 30 * 1024 * 1024;
/** alphaTab's MIDI ticks per quarter note */
const TICKS = 960;
const DYN_VEL = [0.2, 0.3, 0.4, 0.5, 0.6, 0.72, 0.84, 0.92, 0.15, 0.12, 0.1, 0.96, 0.98, 1];

export const isGuitarProFileName = (name: string): boolean => GUITAR_PRO_EXTENSIONS.includes(/\.([a-z0-9]+)$/i.exec(name)?.[1].toLowerCase() ?? '');

/** How a note is played, as its tab says. A slide is marked on the note it goes to (`slidTo`). */
function howPlayed(n: AtNote, beat: AtBeat, slidTo: ReadonlySet<AtNote>): Omit<TabPlace, 'string' | 'fret'> {
  const o = n.hammerPullOrigin;
  const from = o && o.fret !== n.fret ? (n.fret > o.fret ? 'hammer' : 'pull') : slidTo.has(n) ? 'slide' : beat.tap || n.isLeftHandTapped ? 'tap' : null;
  // quarter steps over the note; the first time it is at the top, and when it leaves it to come back down
  const pts = n.isTieDestination ? [] : [...(n.bendPoints ?? [])].sort((a, b) => a.offset - b.offset);
  const top = pts.reduce((m, p) => Math.max(m, p.value), 0);
  let bend: TabPlace['bend'];
  if (top > 0 && top <= 8) {
    const first = pts.findIndex((p) => p.value === top);
    let leave = first;
    while (leave + 1 < pts.length && pts[leave + 1].value === top) leave++;
    const back = pts.slice(leave + 1).some((p) => p.value <= top * 0.3);
    // (the rise starts at the point before the top)
    const at = first > 0 ? pts[first - 1].offset : 0;
    bend = { amount: top / 2, at: Math.min(0.9, at / 60), ...(back ? { release: Math.min(0.95, Math.max(pts[leave].offset, at + 6) / 60) } : {}) };
  }
  return { ...(from ? { from } : {}), ...(n.vibrato || beat.vibrato ? { vibrato: true as const } : {}), ...(bend ? { bend } : {}) };
}

/** The parts of alphaTab's model this reader uses (kept loose: the library's own types are large). */
interface AtNote {
  fret: number;
  string: number;
  realValue: number;
  isDead: boolean;
  isTieDestination: boolean;
  isTieOrigin: boolean;
  dynamics: number;
  hammerPullOrigin?: AtNote | null;
  slideTarget?: AtNote | null;
  slideOutType?: number;
  isLeftHandTapped?: boolean;
  vibrato?: number;
  /** offset 0..60 over the note, value in quarter steps */
  bendPoints?: { offset: number; value: number }[] | null;
}
interface AtBeat {
  notes: AtNote[];
  isRest: boolean;
  isEmpty?: boolean;
  graceType: number;
  tap?: boolean;
  vibrato?: number;
  playbackStart: number;
  playbackDuration: number;
}
interface AtStaff {
  bars: { voices: { beats: AtBeat[] }[] }[];
  tuning: number[];
  capo: number;
  isStringed: boolean;
  isPercussion: boolean;
  showTablature?: boolean;
}
interface AtScore {
  title: string;
  artist: string;
  tempo: number;
  tracks: { name: string; staves: AtStaff[] }[];
  masterBars: {
    timeSignatureNumerator: number;
    timeSignatureDenominator: number;
    isRepeatStart: boolean;
    repeatCount: number;
    alternateEndings: number;
    isAnacrusis: boolean;
    keySignature: number;
    keySignatureType: number;
    tempoAutomations: { ratioPosition: number; value: number }[];
    directions: Set<unknown> | null;
    calculateDuration(): number;
  }[];
}

/** alphaTab's Direction values (alphaTab.model.Direction). */
const DIR = {
  fine: 0,
  segno: 1,
  segnoSegno: 2,
  coda: 3,
  doubleCoda: 4,
  daCoda: 17,
  daDoubleCoda: 18,
} as const;
/** The D.C. / D.S. directions: where they go and how the pass after them ends. */
const JUMPS: Record<number, { to: 'start' | 'segno' | 'segnoSegno'; al?: 'fine' | 'coda' | 'doubleCoda' }> = {
  5: { to: 'start' },
  6: { to: 'start', al: 'coda' },
  7: { to: 'start', al: 'doubleCoda' },
  8: { to: 'start', al: 'fine' },
  9: { to: 'segno' },
  10: { to: 'segno', al: 'coda' },
  11: { to: 'segno', al: 'doubleCoda' },
  12: { to: 'segno', al: 'fine' },
  13: { to: 'segnoSegno' },
  14: { to: 'segnoSegno', al: 'coda' },
  15: { to: 'segnoSegno', al: 'doubleCoda' },
  16: { to: 'segnoSegno', al: 'fine' },
};
/**
 * Codas are numbered in the score form: the coda "i", the double coda "ii", so a D.C. al Coda leaves
 * at "To Coda" only, never at "To Double Coda" (as Guitar Pro plays them).
 */
const CODA = 'i';
const DOUBLE = 'ii';

/**
 * A bar's Guitar Pro directions as the score form's jump marks. The double segno has no mark of its
 * own there, so a D.S.S. names its bar (`segnoSegnoAt`, the first bar with a double segno) exactly.
 */
export function directionMarks(dirs: Iterable<unknown>, segnoSegnoAt: number): Partial<IRMeasure> {
  const out: Partial<IRMeasure> = {};
  for (const raw of dirs) {
    const d = Number(raw);
    if (d === DIR.fine) out.fine = true;
    else if (d === DIR.segno) out.segno = true;
    else if (d === DIR.coda || d === DIR.doubleCoda) {
      out.coda = true;
      out.codaId = d === DIR.doubleCoda ? DOUBLE : CODA;
    } else if (d === DIR.daCoda || d === DIR.daDoubleCoda) {
      out.toCoda = true;
      out.toCodaId = d === DIR.daDoubleCoda ? DOUBLE : CODA;
    } else if (JUMPS[d] && !out.jump) {
      const j = JUMPS[d];
      const jump: IRJump = { to: j.to === 'start' ? 'start' : 'segno' };
      if (j.to === 'segnoSegno' && segnoSegnoAt >= 0) jump.target = segnoSegnoAt;
      if (j.al === 'fine') jump.alFine = true;
      if (j.al === 'coda' || j.al === 'doubleCoda') jump.alCoda = true;
      if (j.al === 'coda' || j.al === 'doubleCoda') jump.codaId = j.al === 'doubleCoda' ? DOUBLE : CODA;
      out.jump = jump;
    }
  }
  return out;
}

/** Reads a Guitar Pro file into a ParsedScore (with its guitar parts in `guitar`). */
export async function readGuitarPro(name: string, bytes: Uint8Array): Promise<ParsedScore> {
  if (bytes.length > MAX_BYTES) throw new ScoreImportError('This Guitar Pro file is too large (max 30 MB).');
  if (!bytes.length) throw new ScoreImportError('This file is empty.');
  const at = await import('@coderline/alphatab/core');
  let score: AtScore;
  try {
    score = at.importer.ScoreLoader.loadScoreFromBytes(bytes) as unknown as AtScore;
  } catch {
    throw new ScoreImportError('This Guitar Pro file could not be read. It may be damaged, or from a version this site can’t open yet.');
  }
  const ext = (/\.([a-z0-9]+)$/i.exec(name)?.[1].toLowerCase() ?? 'gp') as ScoreFormat;
  return fromIR(guitarProToIR(score), { fileName: name, format: GUITAR_PRO_EXTENSIONS.includes(ext) ? ext : 'gp' });
}

/** alphaTab's score → the app's score form. Exported for tests. */
export function guitarProToIR(score: AtScore): ScoreIR {
  const warnings: string[] = [];
  const parts: IRPart[] = [];
  const partOf: number[] = [];
  /** per track: the staff whose strings and frets are the tab (a staff showing tab, else the first fretted one) */
  const tabStaffOf: (AtStaff | undefined)[] = [];
  score.tracks.forEach((t, ti) => {
    const percussion = t.staves.every((s) => s.isPercussion);
    const ok = (s: AtStaff) => s.isStringed && !s.isPercussion && s.tuning.length >= 4 && s.tuning.length <= 8;
    // more than one: the one showing tab; else one with its own tuning or a capo (a notation staff gets a
    // default tuning); else the last (files put the notation first, the tab under it)
    const std = (s: AtStaff) => s.tuning.length === 6 && s.tuning.join() === '64,59,55,50,45,40' && !s.capo;
    const cands = t.staves.filter(ok);
    const fretted = cands.find((s) => s.showTablature) ?? (cands.length > 1 ? (cands.find((s) => !std(s)) ?? cands[cands.length - 1]) : cands[0]);
    tabStaffOf[ti] = fretted;
    const part: IRPart = { name: t.name || `Track ${ti + 1}`, staves: Math.max(1, t.staves.length), keyboard: /piano|keyboard|organ|synth/i.test(t.name) };
    if (percussion) {
      part.ignored = true;
      warnings.push(`“${part.name}” is a drum part and was left out.`);
    }
    if (fretted && fretted.tuning.every((m) => m >= 20 && m <= 90)) part.guitar = { tuning: [...fretted.tuning], capo: Math.max(0, Math.min(12, Math.round(fretted.capo || 0))) };
    partOf[ti] = parts.length;
    parts.push(part);
  });

  let seq = 0;
  let endingId = 0;
  let prevMask = 0;
  const segnoSegnoAt = score.masterBars.findIndex((mb) => !!mb.directions && [...mb.directions].some((d) => Number(d) === DIR.segnoSegno));
  const measures: IRMeasure[] = score.masterBars.map((mb, mi) => {
    const length = Math.max(0.25, mb.calculateDuration() / TICKS);
    const M: IRMeasure = {
      label: String(mi + 1),
      length,
      beats: mb.timeSignatureNumerator,
      beatType: mb.timeSignatureDenominator,
      tempos: [],
      notes: [],
      dynamics: [],
      pedal: [],
      fermatas: [],
    };
    if (mb.isAnacrusis) M.implicit = true;
    const prev = score.masterBars[mi - 1];
    if (prev && (prev.timeSignatureNumerator !== mb.timeSignatureNumerator || prev.timeSignatureDenominator !== mb.timeSignatureDenominator)) M.timeChange = true;
    if (mi === 0 || (prev && (prev.keySignature !== mb.keySignature || prev.keySignatureType !== mb.keySignatureType)))
      M.key = { fifths: mb.keySignature, mode: mb.keySignatureType === 1 ? 'minor' : 'major' };
    for (const a of mb.tempoAutomations ?? []) if (a.value > 0) M.tempos.push({ pos: Math.max(0, Math.min(1, a.ratioPosition)) * length, qpm: a.value });
    if (mi === 0 && !M.tempos.length && score.tempo > 0) M.tempos.push({ pos: 0, qpm: score.tempo });
    if (mb.isRepeatStart) M.repeatStart = true;
    if (mb.repeatCount > 0) M.repeatEnd = Math.max(2, mb.repeatCount);
    if (mb.alternateEndings) {
      if (mb.alternateEndings !== prevMask) endingId++;
      const passes: number[] = [];
      for (let b = 0; b < 16; b++) if (mb.alternateEndings & (1 << b)) passes.push(b + 1);
      M.ending = { id: endingId, passes };
    }
    prevMask = mb.alternateEndings;
    if (mb.directions && mb.directions.size) Object.assign(M, directionMarks(mb.directions, segnoSegnoAt));
    return M;
  });

  score.tracks.forEach((t, ti) => {
    const pi = partOf[ti];
    if (parts[pi].ignored) return;
    // notes a slide goes to (a shift or a legato slide)
    const slidTo = new Set<AtNote>();
    for (const st of t.staves) for (const bar of st.bars) for (const v of bar.voices) for (const beat of v.beats) for (const n of beat.notes) if (n.slideTarget && (n.slideOutType === 1 || n.slideOutType === 2)) slidTo.add(n.slideTarget);
    const guitar = parts[pi].guitar;
    t.staves.forEach((st, si) => {
      const strings = st.tuning.length;
      st.bars.forEach((bar, mi) => {
        const M = measures[mi];
        if (!M) return;
        bar.voices.forEach((voice, vi) => {
          for (const beat of voice.beats) {
            if (beat.isRest || beat.isEmpty || !beat.notes.length) continue;
            const grace = beat.graceType !== 0;
            const pos = beat.playbackStart / TICKS;
            const dur = grace ? 0 : Math.max(0.01, beat.playbackDuration / TICKS);
            beat.notes.forEach((n, k) => {
              if (n.isDead || !(n.realValue > 0)) return;
              const note: IRNote = {
                part: pi,
                staff: si + 1,
                voice: `${si + 1}:${vi}`,
                pos,
                dur,
                midi: n.realValue,
                seq: seq++,
                ...(k > 0 ? { chord: true } : {}),
                ...(n.isTieOrigin ? { tieStart: true } : {}),
                ...(n.isTieDestination ? { tieStop: true } : {}),
                ...(grace ? { grace: 'acciaccatura' as const } : {}),
                ...(DYN_VEL[n.dynamics] !== undefined ? { vel: DYN_VEL[n.dynamics] } : {}),
              };
              // the app counts strings from the highest
              if (guitar && st === tabStaffOf[ti] && strings >= 4 && n.string >= 1 && n.string <= strings && n.fret >= 0) note.tab = { string: strings - n.string + 1, fret: n.fret, ...howPlayed(n, beat, slidTo) };
              M.notes.push(note);
            });
          }
        });
      });
    });
  });
  return { title: score.title || undefined, composer: score.artist || undefined, parts, measures, warnings };
}
