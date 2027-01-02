/**
 * Measures and the time map of a song: song seconds ↔ positions in divisions, from the song's
 * beat grid (tracked beats, a MIDI tempo map, or a regular grid when there is none).
 */
import { beatPeriodAt, beatToTime, estimateTempo, regularBeats, timeToBeat, upperBound } from '../music/beats';
import type { Note, SheetGridLock, SheetMeter, TempoInfo } from '../music/types';
import { DIV, type TimeMap } from './types';
import { detectSwing, detectSwingAnyPhase, halfSpeedBeats, swingWithLocalShifts, unwarpQ, warpQ } from './swing';

export function resolveMeter(tempo: TempoInfo): { beatsPerBar: number; beatUnit: 2 | 4 | 8; compound: boolean } {
  const bpb = Number.isInteger(tempo.beatsPerBar) && tempo.beatsPerBar >= 1 && tempo.beatsPerBar <= 16 ? tempo.beatsPerBar : 4;
  let unit: 2 | 4 | 8 = tempo.beatUnit === 2 || tempo.beatUnit === 8 ? tempo.beatUnit : 4;
  if (!tempo.beatUnit && tempo.source === 'midi' && (bpb === 6 || bpb === 9 || bpb === 12)) unit = 8;
  return { beatsPerBar: bpb, beatUnit: unit, compound: unit === 8 && bpb % 3 === 0 };
}

/**
 * Share of note onsets that sit on the tempo map's 16th or triplet-8th grid (within 1/32 of a
 * quarter). A written-out MIDI file scores near 1; a recorded performance over a default
 * 120 BPM header scores about 0.4.
 */
export function gridFit(tempo: TempoInfo, onsets: number[]): number {
  if (tempo.beats.length < 2 || !onsets.length) return 1;
  const qPerBeat = 4 / resolveMeter(tempo).beatUnit;
  const pts = [0, 0.25, 1 / 3, 0.5, 2 / 3, 0.75, 1];
  const step = Math.max(1, Math.floor(onsets.length / 3000));
  let hit = 0;
  let n = 0;
  for (let i = 0; i < onsets.length; i += step) {
    const q = timeToBeat(tempo.beats, onsets[i], tempo.bpm) * qPerBeat;
    const x = q - Math.floor(q);
    if (pts.some((p) => Math.abs(x - p) <= 1 / 32)) hit++;
    n++;
  }
  return hit / n;
}

/**
 * The tempo to write the sheet with. A MIDI file whose tempo map is one constant tempo that the
 * notes don't follow (a recorded performance with a default 120 BPM header, e.g. MAESTRO) gets
 * its beats tracked from the notes instead, like an audio transcription; anything else is kept.
 */
export function sheetTempo(tempo: TempoInfo, notes: Note[], duration: number): TempoInfo {
  const t = trackedTempo(tempo, notes, duration);
  return swingOf(t, notes) ?? t;
}

/** sheetTempo without swing (also the beats Easy and Medium are made on, music/difficulty.ts). */
export function trackedTempo(tempo: TempoInfo, notes: Note[], duration: number): TempoInfo {
  if (tempo.source !== 'midi' || tempo.beats.length < 8 || notes.length < 16) return tempo;
  const fit = gridFit(tempo, notes.map((n) => n.start));
  const late = fit < 0.85 ? lateStart(tempo, notes, fit) : null;
  if (late) {
    // the file's speed from where the playing starts; the bar lines as the notes suggest them
    const est = estimateTempo(notes, duration);
    const down = timeToBeat(late, est.beats[est.downbeatIndex] ?? late[0], tempo.bpm);
    const bar = tempo.beatsPerBar;
    return { ...tempo, beats: late, downbeatIndex: ((Math.round(down) % bar) + bar) % bar, source: 'estimated', confidence: Math.max(0.7, est.confidence) };
  }
  const ibis = tempo.beats.slice(1).map((b, i) => b - tempo.beats[i]);
  const med = median(ibis);
  if (!(med > 0) || ibis.some((d) => Math.abs(d / med - 1) > 0.005)) return tempo;
  if (fit >= 0.6) return tempo;
  const est = estimateTempo(notes, duration);
  return est.beats.length >= 4 ? est : tempo;
}

/**
 * A file played to its own tempo but begun off the count (recording started a moment before the playing): its beats
 * moved by part of a beat to where the notes sit, or null when no move makes the notes fit clearly better. Several moves
 * fit alike (a 16th apart); the one with the long, low and full strikes on the beats wins.
 */
function lateStart(tempo: TempoInfo, notes: Note[], fit: number): number[] | null {
  const { beatUnit, compound } = resolveMeter(tempo);
  if (beatUnit !== 4 || compound) return null;
  const at = notes.map((n) => timeToBeat(tempo.beats, n.start, tempo.bpm));
  const STEPS = 48;
  const pts = [0, 0.25, 1 / 3, 0.5, 2 / 3, 0.75, 1];
  // how much is struck at each place in the beat: long and low notes count most
  const weight = new Float64Array(STEPS);
  let all = 0;
  notes.forEach((n, i) => {
    const w = Math.min(2, n.dur / beatPeriodAt(tempo.beats, n.start, tempo.bpm)) * (0.5 + n.vel) * (n.midi < 55 ? 2 : 1);
    weight[Math.round((at[i] - Math.floor(at[i])) * STEPS) % STEPS] += w;
    all += w;
  });
  const step = Math.max(1, Math.floor(at.length / 1500));
  let best: { shift: number; score: number } | null = null;
  for (let k = 0; k < STEPS; k++) {
    const shift = k / STEPS;
    let hit = 0;
    let n = 0;
    for (let i = 0; i < at.length; i += step, n++) {
      const x = at[i] - shift - Math.floor(at[i] - shift);
      if (pts.some((p) => Math.abs(x - p) <= 1 / 32)) hit++;
    }
    const f = hit / n;
    if (f < 0.8 || f < fit + 0.15) continue;
    const score = f + (weight[k] + weight[(k + 1) % STEPS] + weight[(k + STEPS - 1) % STEPS]) / all;
    if (!best || score > best.score) best = { shift, score };
  }
  if (!best) return null;
  // the exact place: the middle of what is struck near the beats
  let sum = 0;
  let n = 0;
  for (const b of at) {
    const d = b - best.shift - Math.round(b - best.shift);
    if (Math.abs(d) < 1 / 24) {
      sum += d;
      n++;
    }
  }
  const shift = best.shift + (n ? sum / n : 0);
  const out: number[] = [];
  for (let i = -1; i < tempo.beats.length; i++) {
    const t = beatToTime(tempo.beats, i + shift, tempo.bpm);
    if (t > -0.02) out.push(Math.max(0, t));
  }
  return out;
}

/**
 * Swung eighths in the notes, on the beats the sheet will use (quarter-note beats only): the tempo
 * with `swing` set, its beats moved onto the real beats when the tracker followed the off-beats
 * (everywhere, or in stretches). A tracked tempo at half the speed of the swung 8ths (the tracker
 * counted every second beat) gets the beats in between when the 8ths swing on those.
 */
function swingOf(tempo: TempoInfo, notes: Note[]): TempoInfo | undefined {
  const { beatUnit, compound } = resolveMeter(tempo);
  if (beatUnit !== 4 || compound || tempo.beats.length < 4 || notes.length < 16) return undefined;
  const { beats } = sheetBeats(tempo);
  const starts = notes.map((n) => n.start);
  const bpm = localBpm(beats, 0, beats.length);
  const found = detectSwingAnyPhase(starts, (t) => timeToBeat(beats, t, bpm));
  if (found && !found.shift) return { ...tempo, swing: found.swing };
  // moving the beats: only when the sheet uses the tracked beats as they are (no halving or doubling)
  if (beats.length !== tempo.beats.length) return undefined;
  const b = tempo.beats;
  if (found) {
    const moved = b.map((x, i) => x + found.shift * (i + 1 < b.length ? b[i + 1] - x : x - b[i - 1]));
    const swing = detectSwing(starts, (t) => timeToBeat(moved, t, bpm));
    if (swing) return { ...tempo, beats: moved, swing };
  }
  if (tempo.source !== 'estimated') return undefined;
  const local = swingWithLocalShifts(starts, b, (t) => timeToBeat(b, t, bpm));
  if (local) return { ...tempo, beats: local.beats, swing: local.swing };
  // half speed: swung 8ths are swung 16ths of the tracked beat; the sheet doubles the beats
  if (bpm * 2 >= DOUBLE_SWING_MAX_BPM || !halfSpeedBeats(starts, (t) => timeToBeat(b, t, bpm))) return undefined;
  const dbl: number[] = [];
  for (let i = 0; i < b.length; i++) {
    dbl.push(b[i]);
    if (i + 1 < b.length) dbl.push((b[i] + b[i + 1]) / 2);
  }
  const swing = detectSwing(starts, (t) => timeToBeat(dbl, t, bpm * 2));
  if (!swing) return undefined;
  return { ...tempo, beats: dbl, bpm: Math.round(tempo.bpm * 20) / 10, downbeatIndex: tempo.downbeatIndex * 2, swing };
}

/** Doubled tracked tempos stay under the speed sheetBeats halves again. */
const DOUBLE_SWING_MAX_BPM = 175;

/**
 * Tracked beats as the sheet uses them (at least 2): an estimated tempo at ≥ 180 BPM takes every
 * second beat (the tracker probably locked onto 8th notes); < 45 BPM adds midpoints.
 */
export function sheetBeats(tempo: TempoInfo): { beats: number[]; db: number } {
  let beats = tempo.beats;
  let db = Math.max(0, Math.min(beats.length - 1, Math.round(tempo.downbeatIndex) || 0));
  if (tempo.source === 'estimated' && !tempo.heard && beats.length >= 4) {
    const bpm0 = localBpm(beats, 0, beats.length);
    if (bpm0 >= 180) {
      const s = db % 2;
      beats = beats.filter((_, i) => i % 2 === s);
      db = (db - s) / 2;
    } else if (bpm0 < 45) {
      const out: number[] = [];
      for (let i = 0; i < beats.length; i++) {
        out.push(beats[i]);
        if (i + 1 < beats.length) out.push((beats[i] + beats[i + 1]) / 2);
      }
      beats = out;
      db *= 2;
    }
  }
  return { beats, db };
}

function median(xs: number[]): number {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  return s[s.length >> 1];
}

export function localBpm(beats: number[], from: number, count: number): number {
  const ibis: number[] = [];
  for (let i = Math.max(0, from); i < Math.min(beats.length - 1, from + count); i++) ibis.push(beats[i + 1] - beats[i]);
  const m = median(ibis);
  return m > 0 ? 60 / m : NaN;
}

/**
 * Builds the beat grid and measures.
 * - Beats: `tempo.beats` when there are at least 2, otherwise a regular grid at `tempo.bpm`
 *   starting at the first note.
 * - Estimated tempo only: ≥ 180 BPM takes every second beat (the tracker probably locked onto
 *   8th notes); < 45 BPM adds midpoints.
 * - A pickup measure (implicit, whole beats) when the music starts before the first downbeat;
 *   leading empty bars are dropped.
 */
export function buildGrid(tempo: TempoInfo, duration: number, notes: { start: number }[]): TimeMap {
  return gridFromLock(gridParams(tempo, duration, notes), tempo.source);
}

/**
 * Version of the rhythm-writing rules a grid lock is made with (SheetGridLock.rhythm). 1: Hard
 * writes the note ends of played music on the 8th grid before rests (score.ts). A sheet edited
 * under older rules keeps them, so its unedited notes look as they did.
 */
export const SHEET_RHYTHM = 1;

/** The values a TimeMap is made from (the same as a Song.sheet grid lock). */
export function gridParams(tempo: TempoInfo, duration: number, notes: { start: number }[]): SheetGridLock {
  const { beatsPerBar, beatUnit } = resolveMeter(tempo);
  // loops, not Math.min(...notes): Safari can't spread tens of thousands of arguments
  let firstStart = notes.length ? Infinity : 0;
  for (const n of notes) if (n.start < firstStart) firstStart = n.start;
  const fallbackBpm = tempo.bpm > 0 && Number.isFinite(tempo.bpm) ? tempo.bpm : 120;
  let beats: number[];
  let db: number;
  if (tempo.beats.length >= 2) {
    ({ beats, db } = sheetBeats(tempo));
  } else {
    beats = regularBeats(fallbackBpm, Math.max(0, firstStart), Math.max(duration, firstStart + 1));
    db = Math.max(0, upperBound(beats, firstStart + 1e-6) - 1);
  }
  const bpmBeats = localBpm(beats, db, beatsPerBar * 2);
  const bpm = Number.isFinite(bpmBeats) ? bpmBeats : fallbackBpm;
  const qPerBeat = 4 / beatUnit;
  const toQ = (t: number) => (timeToBeat(beats, t, bpm) - db) * qPerBeat;
  const measureQ = beatsPerBar * qPerBeat;
  const tol = qPerBeat / 8;
  let originQ = 0;
  let pickupQ = 0;
  if (notes.length) {
    const minQ = toQ(firstStart);
    if (minQ < -tol) {
      const need = -minQ;
      if (need <= measureQ + tol) {
        const p = Math.max(1, Math.ceil(need / qPerBeat - 0.125)) * qPerBeat;
        if (p >= measureQ - 1e-9) originQ = -measureQ;
        else {
          originQ = -p;
          pickupQ = p;
        }
      } else originQ = -Math.ceil(need / measureQ - 0.125 / beatsPerBar) * measureQ;
    } else if (minQ >= measureQ - tol) {
      originQ = Math.floor((minQ + tol) / measureQ) * measureQ;
    }
  }
  const swing = tempo.swing && beatUnit === 4 && beatsPerBar % 3 !== 0 ? { swing: tempo.swing } : {};
  return { beats, db, bpm, beatsPerBar, beatUnit, originQ, pickup: Math.round(pickupQ * DIV), ...swing, rhythm: SHEET_RHYTHM };
}

/** Beat group (divisions) and compound flag of a meter. */
export function meterShape(beatsPerBar: number, beatUnit: 2 | 4 | 8): { compound: boolean; beatLen: number; measureLen: number } {
  const compound = beatUnit === 8 && beatsPerBar % 3 === 0;
  return { compound, beatLen: compound ? 18 : beatUnit === 2 ? 24 : beatUnit === 8 ? 6 : 12, measureLen: Math.round(beatsPerBar * (4 / beatUnit) * DIV) };
}

/** A run of measures in one meter (time-signature changes split the piece into these). */
interface Seg {
  pos: number;
  m0: number;
  len: number;
  beatsPerBar: number;
  beatUnit: 2 | 4 | 8;
  compound: boolean;
  beatLen: number;
}

/**
 * The TimeMap of grid values (buildGrid's, or a song's locked grid). `meters` (Song.sheet.meters)
 * relabel the bars from a measure start: positions and seconds never change, only the grouping
 * into measures (a change that isn't on a bar line ends the measure before it early).
 */
export function gridFromLock(lock: SheetGridLock, source: TempoInfo['source'], meters?: SheetMeter[]): TimeMap {
  const { beats, db, bpm, beatsPerBar, beatUnit, originQ, pickup } = lock;
  const { compound, beatLen, measureLen } = meterShape(beatsPerBar, beatUnit);
  const qPerBeat = 4 / beatUnit;
  // swing (quarter-note beats only): positions are written time, seconds stay played time
  const sw = lock.swing && beatUnit === 4 && !compound && lock.swing > 0.5 && lock.swing < 0.8 ? lock.swing : 0;
  const toQ = sw ? (t: number) => warpQ((timeToBeat(beats, t, bpm) - db) * qPerBeat, sw) : (t: number) => (timeToBeat(beats, t, bpm) - db) * qPerBeat;
  const fromQ = sw ? (q: number) => unwarpQ(q, sw) : (q: number) => q;
  const base = {
    beatsPerBar,
    beatUnit,
    compound,
    beatLen,
    measureLen,
    pickup,
    toPos: (t: number) => (toQ(t) - originQ) * DIV,
    posToTime: (pos: number) => beatToTime(beats, fromQ(pos / DIV + originQ) / qPerBeat + db, bpm),
    bpm,
    source,
    ...(sw ? { swing: sw } : {}),
  };
  if (!meters?.length) {
    // one meter: the plain formulas
    const measureStart = (m: number) => (pickup ? (m <= 0 ? 0 : pickup + (m - 1) * measureLen) : Math.max(0, m) * measureLen);
    const measureOf = (pos: number) => {
      if (pos <= 0) return 0;
      if (!pickup) return Math.floor(pos / measureLen);
      return pos < pickup ? 0 : 1 + Math.floor((pos - pickup) / measureLen);
    };
    const meter = { beatsPerBar, beatUnit, compound, beatLen, measureLen };
    return {
      ...base,
      measureStart,
      measureOf,
      measureLenAt: (m) => (pickup && m <= 0 ? pickup : measureLen),
      meterAt: () => meter,
      changes: false,
    };
  }
  // measure-0 segment (a meter at pos 0 relabels it; the pickup stays), then one per change
  const at0 = meters.find((x) => x.pos === 0);
  const first = at0 ? { beatsPerBar: at0.beatsPerBar, beatUnit: at0.beatUnit, ...meterShape(at0.beatsPerBar, at0.beatUnit) } : { beatsPerBar, beatUnit, compound, beatLen, measureLen };
  // a pickup at least a bar of the relabelled meter long keeps only its remainder as the pickup (the
  // whole bars before it become ordinary measures; the bar lines after it stay where they were)
  const pk = pickup >= first.measureLen ? pickup % first.measureLen : pickup;
  const segs: Seg[] = [{ pos: 0, m0: 0, len: first.measureLen, beatsPerBar: first.beatsPerBar, beatUnit: first.beatUnit, compound: first.compound, beatLen: first.beatLen }];
  const segStart = (sg: Seg, m: number) => (sg.m0 === 0 && pk ? (m <= 0 ? 0 : pk + (m - 1) * sg.len) : sg.pos + (m - sg.m0) * sg.len);
  const segOf = (sg: Seg, pos: number) => (sg.m0 === 0 && pk ? (pos < pk ? 0 : 1 + Math.floor((pos - pk) / sg.len)) : sg.m0 + Math.floor((pos - sg.pos) / sg.len));
  for (const x of [...meters].sort((a, b) => a.pos - b.pos)) {
    if (x.pos <= 0 || (pk && x.pos < pk)) continue;
    const prev = segs[segs.length - 1];
    if (x.pos <= prev.pos) continue;
    const pm = segOf(prev, x.pos);
    const m0 = segStart(prev, pm) === x.pos ? pm : pm + 1;
    const sh = meterShape(x.beatsPerBar, x.beatUnit);
    const sg: Seg = { pos: x.pos, m0, len: sh.measureLen, beatsPerBar: x.beatsPerBar, beatUnit: x.beatUnit, compound: sh.compound, beatLen: sh.beatLen };
    if (m0 === prev.m0) segs[segs.length - 1] = { ...sg, pos: prev.pos };
    else segs.push(sg);
  }
  const segByM = (m: number) => {
    let i = segs.length - 1;
    while (i > 0 && segs[i].m0 > m) i--;
    return segs[i];
  };
  const segByPos = (pos: number) => {
    let i = segs.length - 1;
    while (i > 0 && segs[i].pos > pos) i--;
    return segs[i];
  };
  const measureStart = (m: number) => (m <= 0 ? 0 : segStart(segByM(m), m));
  const measureOf = (pos: number) => (pos <= 0 ? 0 : segOf(segByPos(pos), pos));
  return {
    ...base,
    pickup: pk,
    beatsPerBar: first.beatsPerBar,
    beatUnit: first.beatUnit,
    compound: first.compound,
    beatLen: first.beatLen,
    measureLen: first.measureLen,
    measureStart,
    measureOf,
    measureLenAt: (m) => measureStart(m + 1) - measureStart(m),
    meterAt: (m) => {
      const sg = segByM(m);
      return { beatsPerBar: sg.beatsPerBar, beatUnit: sg.beatUnit, compound: sg.compound, beatLen: sg.beatLen, measureLen: sg.len };
    },
    changes: true,
  };
}
