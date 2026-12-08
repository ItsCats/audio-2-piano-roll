/**
 * Bar tools of the sheet (whole bars only), as pure operations on the Song: copy, cut and paste
 * (also to the other hand or an octave up or down), repeat, insert empty bars, delete bars and clear
 * bars. Each returns a song patch for one undo step (`editSong`), or null when nothing changes.
 *
 * Copy, paste and clear keep the time: notes are written on the bars they land on, pinned
 * (Note.pin) exactly where the copied ones were written. Repeat, insert and delete change the time
 * (songs without a recording or hands video only: lib/sheet/retime.ts canRetime): the piece is
 * rebuilt as a list of stretches of the old music and new empty bars, and everything with a time or
 * a written position follows: every level's notes, pedal and markings, the notes the levels are
 * made from, the guitar part, the beat grid (song.tempo and the sheet's locked grid), the bar
 * count, and the key / time / tempo changes (a change inside a deleted bar moves to where the music
 * after it now starts). Notes held across the edge of the bars are cut there; the part outside
 * stays as it was.
 */
import type { Articulation, Difficulty, Hand, Note, PedalRange, SheetGridLock, SheetKey, SheetMark, SheetMeter, SheetTempo, Song, SongSheet, TempoInfo } from '../music/types';
import { DIFFICULTIES } from '../music/types';
import { newNoteId, sortNotes } from '../music/cleanup';
import { usablePart } from '../guitar/sanitize';
import { newMarkId } from './carry';
import { cutAt, finish, pinAt, spanOf, type SheetCtx } from './edit';
import { gridFromLock } from './grid';
import { buildSheet } from './index';
import { ensureSheet } from './lock';
import { fixSlurs } from './marks';
import { pinValid } from './score';
import { canRetime } from './retime';
import { DIV, type TimeMap } from './types';

/** Bars `from`–`to` (measure indexes, both included; a pickup is measure 0). */
export interface BarRange {
  from: number;
  to: number;
}

/** Both hands, or one ('R' treble staff, 'L' bass staff). */
export type BarHands = 'both' | Hand;

/** A copied note: positions (divisions) from the start of the copied bars. */
export interface ClipNote {
  midi: number;
  hand: Hand;
  on: number;
  off: number;
  vel: number;
  finger?: Note['finger'];
  art?: Articulation[];
  artBase?: Note['artBase'];
}

/** Copied bars (the app's own clipboard). */
export interface BarClip {
  /** Written length of each bar; `short`: a bar shorter than its meter (a pickup). */
  bars: { len: number; short: boolean }[];
  notes: ClipNote[];
  /** Markings, positions from the start of the copied bars; a slur's from / to are indexes into `notes`. */
  marks: SheetMark[];
  hands: BarHands;
}

/** What a bar tool returns: the song patch (one undo step), the notes to select and the bars to show as selected. */
export interface BarEdit {
  patch: Partial<Pick<Song, 'arrangements' | 'sheet' | 'duration' | 'tempo' | 'base' | 'basePedal' | 'guitar'>>;
  select: number[];
  bars: BarRange | null;
}

const staffOf = (h: Hand): 1 | 2 => (h === 'L' ? 2 : 1);
const handsOf = (h: BarHands): Hand[] => (h === 'both' ? ['R', 'L'] : [h]);
const arrOf = (ctx: SheetCtx) => ctx.song.arrangements[ctx.level];

/** Whether bar tools that change the time (repeat, insert, delete) can be used: not with a recording or hands video. */
export const canChangeBars = (song: Pick<Song, 'hasAudio' | 'handVideo'>): boolean => canRetime(song);

/** The range in order and inside the written bars. */
export function clampRange(ctx: SheetCtx, r: BarRange): BarRange {
  const last = Math.max(0, ctx.score.measureCount - 1);
  const a = Math.max(0, Math.min(last, Math.min(r.from, r.to)));
  const b = Math.max(0, Math.min(last, Math.max(r.from, r.to)));
  return { from: a, to: b };
}

/** "Bar 3" / "Bars 3–4" (bar numbers as on the sheet: a pickup is bar 0). */
export function barsLabel(ctx: SheetCtx, r: BarRange): string {
  const k = ctx.score.time.pickup ? 0 : 1;
  return r.from === r.to ? `Bar ${r.from + k}` : `Bars ${r.from + k}–${r.to + k}`;
}

const isShort = (t: TimeMap, m: number) => t.measureLenAt(m) < t.meterAt(m).measureLen;

/** A mark's staff belongs to these hands (staff 0, both hands, only when both are copied). */
const markIn = (mk: SheetMark, hands: Hand[]): boolean => (mk.kind === 'slur' ? true : mk.staff === 0 ? hands.length === 2 : hands.includes(mk.staff === 2 ? 'L' : 'R'));

// ---------------------------------------------------------------- copy, paste, clear

/** Copies bars (both hands, or one): notes held into the first bar start there, notes held past the last end there. */
export function copyBars(ctx: SheetCtx, range: BarRange, hands: BarHands = 'both'): BarClip {
  const { from, to } = clampRange(ctx, range);
  const t = ctx.score.time;
  const A = t.measureStart(from);
  const B = t.measureStart(to + 1);
  const hs = handsOf(hands);
  const bars: BarClip['bars'] = [];
  for (let m = from; m <= to; m++) bars.push({ len: t.measureLenAt(m), short: isShort(t, m) });
  const notes: ClipNote[] = [];
  const index = new Map<number, number>();
  for (const n of arrOf(ctx).notes) {
    if (!hs.includes(n.hand)) continue;
    const s = spanOf(ctx, n);
    const on = Math.max(s.on, A);
    const off = Math.min(s.off, B);
    if (off <= on) continue;
    const head = s.on >= A;
    const c: ClipNote = { midi: n.midi, hand: n.hand, on: on - A, off: off - A, vel: head ? n.vel : (n.artBase?.vel ?? n.vel) };
    if (head) {
      if (n.finger) c.finger = n.finger;
      if (n.art?.length) {
        c.art = [...n.art];
        if (n.artBase) c.artBase = { ...n.artBase };
      }
      index.set(n.id, notes.length);
    }
    notes.push(c);
  }
  const marks: SheetMark[] = [];
  for (const mk of arrOf(ctx).marks ?? []) {
    if (mk.kind === 'slur') {
      const a = index.get(mk.from);
      const b = index.get(mk.to);
      if (a !== undefined && b !== undefined) marks.push({ ...mk, from: a, to: b });
      continue;
    }
    if (!markIn(mk, hs) || mk.pos < A || mk.pos >= B) continue;
    if (mk.kind === 'wedge') marks.push({ ...mk, pos: mk.pos - A, end: Math.min(mk.end, B) - A });
    else marks.push({ ...mk, pos: mk.pos - A });
  }
  return { bars, notes, marks, hands };
}

/**
 * The hands' notes with [T0, T1) cleared: notes starting inside go, a note held into T0 is cut
 * there, and the part of a note held past T1 stays as a note from T1. `touched` gets the changed ones.
 */
function clearSpan(ctx: SheetCtx, notes: Note[], T0: number, T1: number, hands: Hand[], touched: Set<number>): Note[] {
  const out: Note[] = [];
  const t = ctx.score.time;
  for (const n of notes) {
    if (!hands.includes(n.hand)) {
      out.push(n);
      continue;
    }
    const s = spanOf(ctx, n);
    if (s.off <= T0 || s.on >= T1) {
      out.push(n);
      continue;
    }
    if (s.on < T0) {
      out.push(cutAt(ctx, n, s, T0));
      touched.add(n.id);
    }
    if (s.off > T1) {
      const { finger: _f, art: _a, artBase: _b, ...plain } = n;
      void _f;
      void _a;
      const id = s.on < T0 ? newNoteId() : n.id;
      out.push(pinAt(t, { ...plain, id, vel: _b?.vel ?? n.vel }, T1, s.off));
      touched.add(id);
    }
  }
  return out;
}

/** The level's markings with those in [T0, T1) of these hands removed. */
const clearMarks = (marks: SheetMark[] | undefined, T0: number, T1: number, hands: Hand[]): SheetMark[] => (marks ?? []).filter((mk) => mk.kind === 'slur' || !markIn(mk, hands) || mk.pos < T0 || mk.pos >= T1);

/** The patch of a level's new notes and markings (slurs on notes that are gone go too), with the lock and bar count. */
function levelPatch(ctx: SheetCtx, notes: Note[], marks: SheetMark[], extra: { bars?: number; duration?: number } = {}): BarEdit['patch'] {
  const arr = arrOf(ctx);
  const fixed = fixSlurs(marks, notes) ?? [];
  const next = { ...arr, notes: sortNotes(notes), edited: true };
  if (fixed.length) next.marks = fixed;
  else delete next.marks;
  const sheet = ensureSheet(ctx.song, ctx.level);
  return {
    arrangements: { ...ctx.song.arrangements, [ctx.level]: next },
    sheet: extra.bars !== undefined && extra.bars > (sheet.bars ?? 0) ? { ...sheet, bars: extra.bars } : sheet,
    ...(extra.duration !== undefined && extra.duration > ctx.song.duration + 1e-9 ? { duration: extra.duration } : {}),
  };
}

/** Clear bars: the notes (of both hands, or one) and markings go; the bars stay, as rests. */
export function clearBars(ctx: SheetCtx, range: BarRange, hands: BarHands = 'both'): BarEdit | null {
  const r = clampRange(ctx, range);
  const t = ctx.score.time;
  const T0 = t.measureStart(r.from);
  const T1 = t.measureStart(r.to + 1);
  const hs = handsOf(hands);
  const touched = new Set<number>();
  const before = arrOf(ctx).notes;
  const notes = clearSpan(ctx, before, T0, T1, hs, touched);
  const marks = clearMarks(arrOf(ctx).marks, T0, T1, hs);
  if (notes.length === before.length && !touched.size && marks.length === (arrOf(ctx).marks?.length ?? 0)) return null;
  return { patch: levelPatch(ctx, notes, marks), select: [], bars: r };
}

export interface PasteOptions {
  /** First bar written (measure index). */
  at: number;
  /** Every pasted note goes to this hand (the other hand's notes there stay). */
  hand?: Hand;
  /** Octaves up (1) or down (-1). */
  octave?: number;
}

/**
 * Pastes copied bars from bar `at` on, over what is there (the hands pasted only; bars are added at
 * the end when needed). Bar i of the clip goes to bar at + i, from its bar line (a pickup, or a bar
 * pasted into a pickup, lines up with the bar's end); notes that don't fit a shorter bar are cut
 * at its bar line.
 */
export function pasteBars(ctx: SheetCtx, clip: BarClip, opts: PasteOptions): BarEdit | null {
  if (!clip.bars.length) return null;
  const t = ctx.score.time;
  const at = Math.max(0, Math.floor(opts.at));
  const nb = clip.bars.length;
  const cs: number[] = [0];
  for (const b of clip.bars) cs.push(cs[cs.length - 1] + b.len);
  const ts: number[] = [];
  const tl: number[] = [];
  const offs: number[] = [];
  for (let i = 0; i < nb; i++) {
    const m = at + i;
    ts.push(t.measureStart(m));
    tl.push(t.measureLenAt(m));
    offs.push(clip.bars[i].short || isShort(t, m) ? t.measureLenAt(m) - clip.bars[i].len : 0);
  }
  const T0 = ts[0];
  const T1 = t.measureStart(at + nb);
  const barOf = (p: number) => {
    let i = 0;
    while (i + 1 < nb && cs[i + 1] <= p) i++;
    return i;
  };
  const place = (i: number, p: number) => ts[i] + offs[i] + (p - cs[i]);
  const same = (i: number) => offs[i] === 0 && tl[i] === clip.bars[i].len;
  /** A clip span on the target bars, or null when nothing of it fits. */
  const mapSpan = (on: number, off: number): { on: number; off: number } | null => {
    const i = barOf(on);
    const j = barOf(Math.max(on, off - 1));
    let a = place(i, on);
    let b: number;
    let cont = true;
    for (let k = i; k <= j; k++) if (!same(k)) cont = false;
    if (j === i) b = place(i, off);
    else b = cont ? place(j, off) : ts[i] + tl[i];
    a = Math.max(a, ts[i]);
    b = Math.min(b, ts[i] + tl[i] + (j > i && cont ? cs[j + 1] - cs[i + 1] : 0));
    return b > a ? { on: a, off: b } : null;
  };
  const oct = Math.round(opts.octave ?? 0) * 12;
  const hands = opts.hand ? [opts.hand] : handsOf(clip.hands);
  const touched = new Set<number>();
  const kept = clearSpan(ctx, arrOf(ctx).notes, T0, T1, hands, touched);
  const pasted: Note[] = [];
  const idAt = new Map<number, number>();
  clip.notes.forEach((c, k) => {
    const sp = mapSpan(c.on, c.off);
    if (!sp) return;
    const hand = opts.hand ?? c.hand;
    const base: Note = { id: newNoteId(), midi: Math.max(21, Math.min(108, c.midi + oct)), start: 0, dur: 0.1, vel: c.vel, hand };
    if (c.finger) base.finger = c.finger;
    if (c.art?.length) {
      base.art = [...c.art];
      if (c.artBase) base.artBase = { ...c.artBase };
    }
    const n = pinAt(t, base, sp.on, sp.off);
    pasted.push(n);
    touched.add(n.id);
    idAt.set(k, n.id);
  });
  const res = finish(ctx, [...kept, ...pasted], touched, pasted.map((n) => n.id));
  const marks = clearMarks(arrOf(ctx).marks, T0, T1, hands);
  for (const mk of clip.marks) {
    if (mk.kind === 'slur') {
      const a = idAt.get(mk.from);
      const b = idAt.get(mk.to);
      if (a !== undefined && b !== undefined) marks.push({ ...mk, id: newMarkId(), from: a, to: b, ...(opts.hand ? (opts.hand === 'L' ? { below: true } : { below: undefined }) : {}) });
      continue;
    }
    const sp = mapSpan(mk.pos, mk.kind === 'wedge' ? mk.end : mk.pos + 1);
    if (!sp) continue;
    const staff = opts.hand && mk.staff !== 0 ? staffOf(opts.hand) : mk.staff;
    if (mk.kind === 'wedge') marks.push({ ...mk, id: newMarkId(), pos: sp.on, end: sp.off, staff });
    else if (mk.kind === 'text') marks.push({ ...mk, id: newMarkId(), pos: sp.on, staff: staff === 0 ? 1 : staff });
    else marks.push({ ...mk, id: newMarkId(), pos: sp.on, staff });
  }
  for (const mk of marks) if (mk.kind === 'slur' && 'below' in mk && mk.below === undefined) delete (mk as { below?: boolean }).below;
  const need = at + nb;
  const bars = need > ctx.score.measureCount ? need : undefined;
  const end = bars !== undefined ? t.posToTime(t.measureStart(need)) : undefined;
  const duration = Math.max(res.duration ?? 0, end ?? 0) || undefined;
  return { patch: levelPatch(ctx, res.notes, marks, { bars, duration }), select: res.select ?? [], bars: { from: at, to: at + nb - 1 } };
}

// ---------------------------------------------------------------- repeat, insert, delete

/**
 * A stretch of the new piece: old music [from, to) (divisions; `hands`: only these hands' notes
 * and markings are copied), or `len` divisions of empty bars with the key / time / tempo of the old
 * position `like`.
 */
type Piece = { kind: 'old'; from: number; to: number; hands?: Hand[]; copy?: true } | { kind: 'new'; len: number; like: number };

interface Plan {
  pieces: Piece[];
  /** New start (divisions) of each piece. */
  ns: number[];
  /** Seconds a piece of old music moves by. */
  dt: number[];
  /** Seconds per division of each new piece, and its start time. */
  spd: number[];
  T: number[];
  old: TimeMap;
}

function makePlan(old: TimeMap, pieces: Piece[]): Plan {
  const ps = pieces.filter((p) => (p.kind === 'old' ? p.to > p.from : p.len > 0));
  const ns: number[] = [];
  const dt: number[] = [];
  const spd: number[] = [];
  const T: number[] = [];
  let pos = 0;
  let time = old.posToTime(0);
  for (const p of ps) {
    ns.push(pos);
    T.push(time);
    if (p.kind === 'old') {
      dt.push(time - old.posToTime(p.from));
      spd.push(0);
      if (Number.isFinite(p.to)) {
        time += old.posToTime(p.to) - old.posToTime(p.from);
        pos += p.to - p.from;
      } else pos = Infinity;
    } else {
      const s = (old.posToTime(p.like + DIV) - old.posToTime(p.like)) / DIV;
      dt.push(0);
      spd.push(s);
      time += p.len * s;
      pos += p.len;
    }
  }
  return { pieces: ps, ns, dt, spd, T, old };
}

/** New time (seconds) of a new position. */
function newTimeAt(pl: Plan, p: number): number {
  if (p < 0 || !pl.pieces.length) return pl.old.posToTime(p);
  let k = pl.pieces.length - 1;
  while (k > 0 && pl.ns[k] > p) k--;
  const pc = pl.pieces[k];
  if (pc.kind === 'old') return pl.old.posToTime(pc.from + (p - pl.ns[k])) + pl.dt[k];
  return pl.T[k] + (p - pl.ns[k]) * pl.spd[k];
}

/** Where an old position is now: in the last stretch that has it, or where the music after a deleted part starts. */
function mapPos(pl: Plan, x: number): number {
  if (x < 0) return x;
  for (let k = pl.pieces.length - 1; k >= 0; k--) {
    const pc = pl.pieces[k];
    if (pc.kind === 'old' && x >= pc.from && x < pc.to) return pl.ns[k] + x - pc.from;
  }
  for (let k = 0; k < pl.pieces.length; k++) {
    const pc = pl.pieces[k];
    if (pc.kind === 'old' && pc.from >= x) return pl.ns[k];
  }
  const k = pl.pieces.length - 1;
  const pc = pl.pieces[k];
  return pc ? pl.ns[k] + (pc.kind === 'old' ? pc.to - pc.from : pc.len) : x;
}

/** Pieces of a span of old positions in the new piece: [new on, new off, piece, cut at start, cut at end]. */
function fragments(pl: Plan, on: number, off: number, hand?: Hand): { on: number; off: number; k: number; cutStart: boolean; cutEnd: boolean }[] {
  const out: { on: number; off: number; k: number; cutStart: boolean; cutEnd: boolean }[] = [];
  pl.pieces.forEach((pc, k) => {
    if (pc.kind !== 'old' || (hand && pc.hands && !pc.hands.includes(hand))) return;
    const a = Math.max(on, pc.from);
    const b = Math.min(off, pc.to);
    if (b <= a) return;
    const shift = pl.ns[k] - pc.from;
    const prev = out[out.length - 1];
    // the music runs on across two stretches that follow each other: one piece
    if (prev && prev.off === a + shift && prev.cutEnd) {
      prev.off = b + shift;
      prev.cutEnd = b < off;
      return;
    }
    out.push({ on: a + shift, off: b + shift, k, cutStart: a > on, cutEnd: b < off });
  });
  return out;
}

/** Spans in seconds (pedal, the notes the levels are made from, guitar notes) mapped stretch by stretch. */
function mapTimes(pl: Plan, s: number, e: number): { s: number; e: number }[] {
  const out: { s: number; e: number }[] = [];
  pl.pieces.forEach((pc, k) => {
    if (pc.kind !== 'old' || pc.hands) return;
    const a = Math.max(s, pl.old.posToTime(pc.from));
    const b = Math.min(e, Number.isFinite(pc.to) ? pl.old.posToTime(pc.to) : Infinity);
    if (b <= a) return;
    const prev = out[out.length - 1];
    if (prev && Math.abs(prev.e - (a + pl.dt[k])) < 1e-6) {
      prev.e = b + pl.dt[k];
      return;
    }
    out.push({ s: a + pl.dt[k], e: b + pl.dt[k] });
  });
  return out;
}

/**
 * Key or time signatures of the new piece: the one in force at the start of each stretch (when it
 * differs from the one before), and the changes inside it. `fallback`: the signature with no entry.
 */
function mapChanges<T extends { pos: number }>(pl: Plan, list: T[] | undefined, eq: (a: T, b: T) => boolean, fallback: T): T[] {
  const sorted = [...(list ?? [])].sort((a, b) => a.pos - b.pos);
  const inForce = (p: number): T => {
    let v = fallback;
    for (const x of sorted) if (x.pos <= p) v = x;
    return v;
  };
  const out: T[] = [];
  let cur = fallback;
  const push = (x: T, pos: number) => {
    const last = out[out.length - 1];
    if (last && last.pos === pos) out.pop();
    out.push({ ...x, pos });
  };
  pl.pieces.forEach((pc, k) => {
    const v = inForce(pc.kind === 'old' ? pc.from : pc.like);
    if (!eq(v, cur) || (k === 0 && v !== fallback && pl.ns[k] === 0)) push(v, pl.ns[k]);
    cur = v;
    if (pc.kind !== 'old') return;
    for (const x of sorted)
      if (x.pos > pc.from && x.pos < pc.to) {
        push(x, pl.ns[k] + x.pos - pc.from);
        cur = x;
      }
  });
  // no entry the same as the one in force before it (a change at 0 always stays: it replaces the song's)
  const res: T[] = [];
  let prev = fallback;
  for (const x of out) {
    if (x.pos > 0 && eq(x, prev)) continue;
    if (x.pos === 0 && eq(x, fallback) && !sorted.some((y) => y.pos === 0)) continue;
    res.push(x);
    prev = x;
  }
  return res;
}

/**
 * Tempo marks of the new piece: those inside each stretch; a stretch that doesn't follow on from
 * the one before starts with the mark in force there (a mark in deleted bars moves to where the
 * music after them starts); empty bars made from a bar with a mark on it take that mark.
 */
function mapTempos(pl: Plan, list: SheetTempo[] | undefined): SheetTempo[] {
  if (!list?.length) return [];
  const sorted = [...list].sort((a, b) => a.pos - b.pos);
  const out: SheetTempo[] = [];
  let last: SheetTempo | null = null;
  pl.pieces.forEach((pc, k) => {
    if (pc.kind === 'new') {
      const x = sorted.find((y) => y.pos === pc.like);
      const next = pl.pieces[k + 1];
      if (x && next?.kind === 'old' && next.from === pc.like) {
        out.push({ ...x, pos: pl.ns[k] });
        last = x;
      }
      return;
    }
    const prevNew = k > 0 && pl.pieces[k - 1].kind === 'new';
    let inForce: SheetTempo | null = null;
    for (const x of sorted) if (x.pos <= pc.from) inForce = x;
    if (inForce && inForce !== last && inForce.pos < pc.from) out.push({ ...inForce, pos: pl.ns[k] });
    if (inForce) last = inForce;
    for (const x of sorted)
      if (x.pos >= pc.from && x.pos < pc.to) {
        // (the mark the empty bars before took stays with them)
        if (!(prevNew && x === last && x.pos === pc.from)) out.push({ ...x, pos: pl.ns[k] + x.pos - pc.from });
        last = x;
      }
  });
  // one mark per position (the later one wins)
  const byPos = new Map<number, SheetTempo>();
  for (const x of out) byPos.set(x.pos, x);
  return [...byPos.values()].sort((a, b) => a.pos - b.pos);
}

const sameKey = (a: SheetKey, b: SheetKey) => a.fifths === b.fifths && a.mode === b.mode;
const sameMeter = (a: SheetMeter, b: SheetMeter) => a.beatsPerBar === b.beatsPerBar && a.beatUnit === b.beatUnit;

/** The Score of another level (for where its notes are written), or null when it can't be built. */
function levelCtx(ctx: SheetCtx, lv: Difficulty): SheetCtx | null {
  if (lv === ctx.level) return ctx;
  if (!ctx.song.arrangements[lv]?.notes.length) return null;
  try {
    return { song: ctx.song, level: lv, score: buildSheet(ctx.song, lv) };
  } catch {
    return null;
  }
}

/**
 * Rebuilds the song as the stretches of `pieces` (one undo step). `bars`: the bars to show as
 * selected afterwards (new measure indexes).
 */
function splice(ctx: SheetCtx, pieces: Piece[], pickup: number | null, selectBars: (pl: Plan, t: TimeMap) => BarRange | null): BarEdit {
  const song = ctx.song;
  const sheet0 = ensureSheet(song, ctx.level);
  const lock = sheet0.grid;
  const old = ctx.score.time;
  const pl = makePlan(old, pieces);
  const src = song.tempo.source;

  // key / time / tempo changes
  const k0 = ctx.score.keys[0];
  const keys = mapChanges<SheetKey>(pl, sheet0.keys, sameKey, { pos: -1, fifths: k0.fifths, mode: k0.mode });
  let meters = mapChanges<SheetMeter>(pl, sheet0.meters, sameMeter, { pos: -1, beatsPerBar: lock.beatsPerBar, beatUnit: lock.beatUnit });
  const tempos = mapTempos(pl, sheet0.tempos);
  const pk = pickup ?? lock.pickup;
  const shape = { ...lock, pickup: pk };
  // every stretch starts on a bar line (a bar cut short before it stays cut short)
  let tm = gridFromLock(shape, src, meters.length ? meters : undefined);
  for (let k = 1; k < pl.pieces.length; k++) {
    const p = pl.ns[k];
    if (!Number.isFinite(p) || tm.measureStart(tm.measureOf(p)) === p) continue;
    const mt = tm.meterAt(tm.measureOf(p));
    meters = [...meters.filter((x) => x.pos !== p), { pos: p, beatsPerBar: mt.beatsPerBar, beatUnit: mt.beatUnit }].sort((a, b) => a.pos - b.pos);
    tm = gridFromLock(shape, src, meters);
  }

  // the bar count and the beats of the new grid (the same beat positions at their new times)
  const bars = Math.max(1, tm.measureOf(mapPos(pl, old.measureStart(ctx.score.measureCount))));
  const endPos = tm.measureStart(bars);
  const qPerBeat = 4 / lock.beatUnit;
  const posOfBeat = (i: number) => ((i - lock.db) * qPerBeat - lock.originQ) * DIV;
  const beatOfPos = (p: number) => (p / DIV + lock.originQ) / qPerBeat + lock.db;
  const iFirst = Math.min(0, Math.floor(beatOfPos(0)) - 1);
  const beats: number[] = [];
  for (let i = iFirst; ; i++) {
    const p = posOfBeat(i);
    beats.push(i >= 0 && i < lock.beats.length && p < 0 ? lock.beats[i] : newTimeAt(pl, p));
    if (p > endPos + 8 * qPerBeat * DIV && beats.length >= 2) break;
    if (beats.length >= 200000) break;
  }
  const grid: SheetGridLock = { ...lock, beats, db: lock.db - iFirst, pickup: pk };
  const nt = gridFromLock(grid, src, meters.length ? meters : undefined);

  // every level's notes, pedal and markings
  const arrangements = { ...song.arrangements };
  const select: number[] = [];
  let lastEnd = 0;
  for (const lv of DIFFICULTIES) {
    const a = song.arrangements[lv];
    if (!a) continue;
    const lc = levelCtx(ctx, lv);
    const span = (n: Note) => (lc ? spanOf(lc, n) : { on: old.toPos(n.start), off: old.toPos(n.start + n.dur) });
    const notes: Note[] = [];
    /** piece → old note id → new id (slurs on copies) */
    const ids = new Map<number, Map<number, number>>();
    for (const n of a.notes) {
      const s = span(n);
      const fr = fragments(pl, s.on, s.off, n.hand);
      fr.forEach((f, i) => {
        const id = i === 0 ? n.id : newNoteId();
        let m = ids.get(f.k);
        if (!m) ids.set(f.k, (m = new Map()));
        if (!f.cutStart) m.set(n.id, id);
        let out: Note;
        if (!f.cutStart && !f.cutEnd) {
          // the whole note moves with its stretch
          const start = n.start + pl.dt[f.k];
          const { pin: _p, ...rest } = n;
          void _p;
          out = { ...rest, id, start };
          if (pinValid(n)) out.pin = { on: f.on, off: f.off, t: start, d: n.dur };
        } else {
          const { pin: _p, ...rest } = n;
          void _p;
          let base: Note = { ...rest, id };
          if (f.cutStart) {
            const { finger: _f, art: _a, artBase: _b, ...plain } = base;
            void _f;
            void _a;
            base = { ...plain, vel: _b?.vel ?? n.vel };
          }
          out = pinAt(nt, base, f.on, f.off);
        }
        notes.push(out);
        if (lv === ctx.level && (pl.pieces[f.k] as { copy?: true }).copy) select.push(id);
        lastEnd = Math.max(lastEnd, out.start + out.dur);
      });
    }
    const marks: SheetMark[] = [];
    const alive = new Set(notes.map((n) => n.id));
    for (const mk of a.marks ?? []) {
      if (mk.kind === 'slur') {
        if (alive.has(mk.from) && alive.has(mk.to)) marks.push(mk);
        // copies: both notes copied in the same stretch
        for (const [k, m] of ids) {
          const f = m.get(mk.from);
          const g = m.get(mk.to);
          if (f !== undefined && g !== undefined && (f !== mk.from || g !== mk.to)) marks.push({ ...mk, id: newMarkId(), from: f, to: g });
          void k;
        }
        continue;
      }
      const hand: Hand | undefined = mk.staff === 0 ? undefined : mk.staff === 2 ? 'L' : 'R';
      const fr = fragments(pl, mk.pos, mk.kind === 'wedge' ? mk.end : mk.pos + 1, hand).filter((f) => !f.cutStart && (mk.staff !== 0 || !(pl.pieces[f.k] as { hands?: Hand[] }).hands));
      fr.forEach((f, i) => {
        const id = i === 0 ? mk.id : newMarkId();
        marks.push(mk.kind === 'wedge' ? { ...mk, id, pos: f.on, end: f.off } : { ...mk, id, pos: f.on });
      });
    }
    const pedal: PedalRange[] = [];
    for (const p of a.pedal) for (const m of mapTimes(pl, p.start, p.end)) pedal.push({ start: m.s, end: m.e });
    const next = { ...a, notes: sortNotes(notes), pedal, ...(lv === ctx.level ? { edited: true } : {}) };
    const fixed = fixSlurs(marks, next.notes) ?? [];
    if (fixed.length) next.marks = fixed;
    else delete next.marks;
    arrangements[lv] = next;
  }

  // the notes the levels are made from, and the guitar part
  const mapNotes = <N extends { start: number; dur: number }>(xs: N[]): N[] => {
    const out: N[] = [];
    for (const n of xs) for (const m of mapTimes(pl, n.start, n.start + n.dur)) out.push({ ...n, start: m.s, dur: Math.max(0.01, m.e - m.s) });
    return out;
  };
  const seen = new Set<number>();
  const base = mapNotes(song.base).map((n) => (seen.has(n.id) ? { ...n, id: newNoteId() } : (seen.add(n.id), n)));
  const basePedal = song.basePedal.flatMap((p) => mapTimes(pl, p.start, p.end).map((m) => ({ start: m.s, end: m.e })));
  const guitar = song.guitar ? { ...song.guitar, parts: song.guitar.parts.map((p) => (usablePart(p) ? { ...p, notes: mapNotes(p.notes) } : p)) } : undefined;

  // the song's beats: the grid's own when they are the same (a written song), else mapped stretch by stretch
  const tb = song.tempo.beats;
  const sameBeats = tb.length >= 2 && lock.beats.length >= 2 && tb.length <= lock.beats.length && tb.every((b, i) => Math.abs(b - lock.beats[i]) < 1e-6);
  let tempoBeats: number[];
  if (sameBeats) tempoBeats = beats.slice(-iFirst);
  else {
    tempoBeats = [];
    const period = tb.length >= 2 ? (tb[tb.length - 1] - tb[0]) / (tb.length - 1) : 0.5;
    pl.pieces.forEach((pc, k) => {
      if (pc.kind === 'old') {
        const a = old.posToTime(pc.from);
        const b = Number.isFinite(pc.to) ? old.posToTime(pc.to) : Infinity;
        for (const x of tb) if (x >= a - 1e-9 && x < b - 1e-9) tempoBeats.push(x + pl.dt[k]);
      } else {
        for (let x = pl.T[k]; x < pl.T[k] + pc.len * pl.spd[k] - 1e-6; x += period) tempoBeats.push(x);
      }
    });
    tempoBeats.sort((a, b) => a - b);
    tempoBeats = tempoBeats.filter((x, i) => i === 0 || x - tempoBeats[i - 1] > 1e-3);
    if (tempoBeats.length < 2) tempoBeats = [...tb];
  }
  const tempo: TempoInfo = { ...song.tempo, beats: tempoBeats };

  const sheet: SongSheet = { ...sheet0, grid, bars };
  if (keys.length) sheet.keys = keys;
  else delete sheet.keys;
  if (meters.length) sheet.meters = meters;
  else delete sheet.meters;
  if (tempos.length) sheet.tempos = tempos;
  else delete sheet.tempos;

  const mappedEnd = newTimeAt(pl, mapPos(pl, old.toPos(song.duration)));
  const duration = Math.max(0.1, song.source.written ? nt.posToTime(endPos) : Math.max(mappedEnd, lastEnd));
  return {
    patch: { arrangements, sheet, tempo, duration, base, basePedal, ...(guitar ? { guitar } : {}) },
    select,
    bars: selectBars(pl, nt),
  };
}

/** Why a bar tool that changes the time can't run on these bars, or null. */
export function barTimeBlock(ctx: SheetCtx, what: 'repeat' | 'insertBefore' | 'insertAfter' | 'delete', range: BarRange): string | null {
  if (!canChangeBars(ctx.song)) return 'This song plays a recording, so bars can’t be added or removed.';
  const r = clampRange(ctx, range);
  const pickup = isShort(ctx.score.time, 0) && ctx.score.time.pickup > 0;
  if (pickup && r.from === 0 && (what === 'repeat' || what === 'insertBefore')) return what === 'repeat' ? 'The pickup bar can’t be repeated.' : 'Bars can’t go before the pickup bar.';
  if (what === 'delete' && r.from === 0 && r.to >= ctx.score.measureCount - 1) return 'At least one bar has to stay.';
  return null;
}

/** Repeat: the bars copied right after themselves (bars are inserted; the music after moves later). */
export function repeatBars(ctx: SheetCtx, range: BarRange, hands: BarHands = 'both'): BarEdit | null {
  const r = clampRange(ctx, range);
  if (barTimeBlock(ctx, 'repeat', r)) return null;
  const t = ctx.score.time;
  const A = t.measureStart(r.from);
  const B = t.measureStart(r.to + 1);
  const n = r.to - r.from + 1;
  return splice(ctx, [{ kind: 'old', from: 0, to: B }, { kind: 'old', from: A, to: B, copy: true, ...(hands === 'both' ? {} : { hands: [hands] }) }, { kind: 'old', from: B, to: Infinity }], null, (_pl, nt) => ({
    from: nt.measureOf(B),
    to: nt.measureOf(B) + n - 1,
  }));
}

/** Insert `count` empty bars before or after bar `at` (in its key and time signature). */
export function insertBars(ctx: SheetCtx, at: number, count: number, where: 'before' | 'after'): BarEdit | null {
  const m = Math.max(0, Math.min(ctx.score.measureCount - 1, at));
  const c = Math.max(1, Math.min(64, Math.floor(count)));
  if (barTimeBlock(ctx, where === 'before' ? 'insertBefore' : 'insertAfter', { from: m, to: m })) return null;
  const t = ctx.score.time;
  const P = where === 'before' ? t.measureStart(m) : t.measureStart(m + 1);
  const len = c * t.meterAt(m).measureLen;
  return splice(ctx, [{ kind: 'old', from: 0, to: P }, { kind: 'new', len, like: t.measureStart(m) }, { kind: 'old', from: P, to: Infinity }], null, (_pl, nt) => {
    const first = nt.measureOf(P);
    return { from: first, to: first + c - 1 };
  });
}

/** Delete bars: their time goes, and the music after them moves earlier. */
export function deleteBars(ctx: SheetCtx, range: BarRange): BarEdit | null {
  const r = clampRange(ctx, range);
  if (barTimeBlock(ctx, 'delete', r)) return null;
  const t = ctx.score.time;
  const P = t.measureStart(r.from);
  const Q = t.measureStart(r.to + 1);
  const pickup = r.from === 0 ? 0 : null;
  return splice(ctx, [{ kind: 'old', from: 0, to: P }, { kind: 'old', from: Q, to: Infinity }], pickup, () => null);
}
