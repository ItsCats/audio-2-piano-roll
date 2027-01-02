/**
 * The data of a share link (/s/:id): the notes and sheet of one song, compact, and the checks the
 * server and the share page run on it. Pure TypeScript with no DOM, so the Netlify function
 * (netlify/share/core.ts) uses the same rules as the app.
 *
 * What is in it: the title (and artist, when the song has one), the notes and pedal of each level, the
 * sheet markings and sheet edits, the tempo, beats, key and time signature, and the level the sharer
 * picked. Never the audio, the thumbnail, a hands video or any setting.
 *
 * A note is a tuple, [id, midi, start, dur, vel, hand (0 = left, 1 = right), extra?], so a whole song
 * stays small; `extra` holds the sheet fields (pin, fingering, articulations) and the note's role.
 */
import { ARTICULATIONS, COVER_STYLE_IDS, DIFFICULTIES, REVERB_MAX, RING_MAX, type Articulation, type CoverStyle, type Difficulty, type KeyInfo, type SheetMark, type SongSheet, type TempoInfo, type TranscriptionInfo } from '../music/types';
import { cleanText, validMark, validSheet } from '../sheet/sanitize';

export const SHARE_FORMAT = 'p2v-share';
export const SHARE_VERSION = 1;

/** Upload limits: the gzipped request body, and the JSON inside it. */
export const SHARE_MAX_GZIP_BYTES = 512 * 1024;
export const SHARE_MAX_JSON_BYTES = 4 * 1024 * 1024;
/** Notes of one level, and of all levels together. */
export const SHARE_MAX_NOTES_PER_LEVEL = 30000;
export const SHARE_MAX_NOTES = 60000;
export const SHARE_MAX_TITLE = 120;

/** A share id: 8 letters and digits (base62). */
export const SHARE_ID_RE = /^[0-9A-Za-z]{8}$/;
export const isShareId = (s: unknown): s is string => typeof s === 'string' && SHARE_ID_RE.test(s);

export interface ShareNoteExtra {
  /** Note.role */
  r?: 'melody' | 'lead' | 'bass';
  /** Note.src */
  s?: 'piano' | 'piano-lead' | 'restrike';
  /** Note.pin as [on, off, t, d] */
  p?: [number, number, number, number];
  /** Note.finger */
  f?: 1 | 2 | 3 | 4 | 5;
  /** Note.art */
  a?: Articulation[];
  /** Note.artBase */
  b?: { dur?: number; vel?: number };
  /** Note.ring (s) */
  g?: number;
  /** Note.reverb */
  v?: number;
}

export type ShareNote = [id: number, midi: number, start: number, dur: number, vel: number, hand: 0 | 1, extra?: ShareNoteExtra];

export interface ShareLevel {
  notes: ShareNote[];
  /** [start, end] in seconds */
  pedal: [number, number][];
  marks?: SheetMark[];
  showPedal?: true;
  pedalEdited?: true;
  /** edited by hand (Arrangement.edited) */
  edited?: true;
}

export type ShareTempo = Pick<TempoInfo, 'bpm' | 'beats' | 'beatsPerBar' | 'beatUnit' | 'downbeatIndex' | 'confidence' | 'source' | 'heard' | 'qpm' | 'from' | 'fromText'>;

/** Where the song came from (SongSource.kind, without file names or links). */
export type ShareKind = 'audio' | 'midi' | 'score' | 'demo';

export interface SharePayload {
  format: typeof SHARE_FORMAT;
  v: typeof SHARE_VERSION;
  title: string;
  artist?: string;
  /** the level the sharer picked: shown first */
  level: Difficulty;
  duration: number;
  tempo: ShareTempo;
  key?: KeyInfo;
  kind: ShareKind;
  method: TranscriptionInfo['method'];
  estimated: boolean;
  handsFromScore?: true;
  /** notes from a whole band (songs.ts fromWholeSong): Hard has hand limits */
  wholeSong?: true;
  /** with wholeSong: the notes are the band cover model's own cover (TranscriptionInfo.bandModel `cover`) */
  modelCover?: true;
  pianoCover?: true;
  /** with pianoCover: the cover's style (Song.coverStyle) */
  coverStyle?: CoverStyle;
  autoPedal?: true;
  sheet?: SongSheet;
  levels: Partial<Record<Difficulty, ShareLevel>>;
}

export type ShareCheck = { ok: true; payload: SharePayload; notes: number } | { ok: false; error: string };

const isNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const isInt = (x: unknown, min: number, max: number): x is number => typeof x === 'number' && Number.isInteger(x) && x >= min && x <= max;
const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);

const MAX_SECONDS = 6 * 3600;
const METHODS: TranscriptionInfo['method'][] = ['basic-pitch', 'piano-specialist', 'midi-file', 'score-file', 'demo'];
const KINDS: ShareKind[] = ['audio', 'midi', 'score', 'demo'];
const TEMPO_SOURCES: TempoInfo['source'][] = ['midi', 'estimated', 'manual'];
const TEMPO_FROM = ['mark', 'words', 'page', 'default', 'set'] as const;

class Bad extends Error {}
const need = (cond: unknown, what: string): void => {
  if (!cond) throw new Bad(what);
};

function checkTempo(raw: unknown): ShareTempo {
  need(isObj(raw), 'tempo');
  const t = raw as Record<string, unknown>;
  need(isNum(t.bpm) && t.bpm >= 1 && t.bpm <= 2000, 'tempo.bpm');
  need(Array.isArray(t.beats) && t.beats.length <= 100000, 'tempo.beats');
  const beats = t.beats as unknown[];
  for (let i = 0; i < beats.length; i++) need(isNum(beats[i]) && Math.abs(beats[i] as number) <= MAX_SECONDS && (i === 0 || (beats[i] as number) > (beats[i - 1] as number)), 'tempo.beats');
  need(isInt(t.beatsPerBar, 1, 32), 'tempo.beatsPerBar');
  need(t.beatUnit === undefined || t.beatUnit === 2 || t.beatUnit === 4 || t.beatUnit === 8, 'tempo.beatUnit');
  need(isInt(t.downbeatIndex, 0, Math.max(0, beats.length)), 'tempo.downbeatIndex');
  need(isNum(t.confidence) && t.confidence >= 0 && t.confidence <= 1, 'tempo.confidence');
  need(TEMPO_SOURCES.includes(t.source as TempoInfo['source']), 'tempo.source');
  need(t.heard === undefined || t.heard === true, 'tempo.heard');
  need(t.qpm === undefined || (isNum(t.qpm) && t.qpm >= 1 && t.qpm <= 2000), 'tempo.qpm');
  need(t.from === undefined || TEMPO_FROM.includes(t.from as never), 'tempo.from');
  need(t.fromText === undefined || typeof t.fromText === 'string', 'tempo.fromText');
  const out: ShareTempo = {
    bpm: t.bpm as number,
    beats: beats as number[],
    beatsPerBar: t.beatsPerBar as number,
    downbeatIndex: t.downbeatIndex as number,
    confidence: t.confidence as number,
    source: t.source as TempoInfo['source'],
  };
  if (t.beatUnit !== undefined) out.beatUnit = t.beatUnit as 2 | 4 | 8;
  if (t.heard) out.heard = true;
  if (t.qpm !== undefined) out.qpm = t.qpm as number;
  if (t.from !== undefined) out.from = t.from as ShareTempo['from'];
  const fromText = typeof t.fromText === 'string' ? cleanText(t.fromText, 40) : '';
  if (fromText) out.fromText = fromText;
  return out;
}

function checkKey(raw: unknown): KeyInfo {
  need(isObj(raw), 'key');
  const k = raw as Record<string, unknown>;
  need(isInt(k.tonic, 0, 11), 'key.tonic');
  need(k.mode === 'major' || k.mode === 'minor', 'key.mode');
  need(typeof k.name === 'string' && k.name.length <= 24, 'key.name');
  need(isNum(k.confidence) && k.confidence >= 0 && k.confidence <= 1, 'key.confidence');
  need(k.fifths === undefined || isInt(k.fifths, -7, 7), 'key.fifths');
  const out: KeyInfo = { tonic: k.tonic as number, mode: k.mode as 'major' | 'minor', name: cleanText(k.name as string, 24), confidence: k.confidence as number };
  if (k.fifths !== undefined) out.fifths = k.fifths as number;
  return out;
}

function checkExtra(raw: unknown, sheet: SongSheet | undefined): ShareNoteExtra | undefined {
  need(isObj(raw), 'note extra');
  const x = raw as Record<string, unknown>;
  const out: ShareNoteExtra = {};
  if (x.r !== undefined) {
    need(x.r === 'melody' || x.r === 'lead' || x.r === 'bass', 'note role');
    out.r = x.r as ShareNoteExtra['r'];
  }
  if (x.s !== undefined) {
    need(x.s === 'piano' || x.s === 'piano-lead' || x.s === 'restrike', 'note src');
    out.s = x.s as ShareNoteExtra['s'];
  }
  if (x.p !== undefined) {
    const p = x.p as unknown[];
    need(sheet && Array.isArray(p) && p.length === 4 && isInt(p[0], 0, 1e9) && isInt(p[1], 0, 1e9) && (p[1] as number) > (p[0] as number) && isNum(p[2]) && isNum(p[3]), 'note pin');
    out.p = [p[0], p[1], p[2], p[3]] as ShareNoteExtra['p'];
  }
  if (x.f !== undefined) {
    need(isInt(x.f, 1, 5), 'note finger');
    out.f = x.f as ShareNoteExtra['f'];
  }
  if (x.a !== undefined) {
    need(Array.isArray(x.a) && x.a.length <= 4 && x.a.every((a) => ARTICULATIONS.includes(a as Articulation)), 'note articulation');
    out.a = [...new Set(x.a as Articulation[])];
  }
  if (x.b !== undefined) {
    need(isObj(x.b), 'note artBase');
    const b = x.b as Record<string, unknown>;
    need(b.dur === undefined || (isNum(b.dur) && b.dur > 0 && b.dur <= 3600), 'note artBase');
    need(b.vel === undefined || (isNum(b.vel) && b.vel >= 0 && b.vel <= 1), 'note artBase');
    out.b = { ...(b.dur !== undefined ? { dur: b.dur as number } : {}), ...(b.vel !== undefined ? { vel: b.vel as number } : {}) };
  }
  if (x.g !== undefined) {
    need(isNum(x.g) && x.g >= 0 && x.g <= RING_MAX, 'note ring');
    out.g = x.g as number;
  }
  if (x.v !== undefined) {
    need(isNum(x.v) && x.v >= 0 && x.v <= REVERB_MAX, 'note reverb');
    out.v = x.v as number;
  }
  return Object.keys(out).length ? out : undefined;
}

function checkLevel(raw: unknown, sheet: SongSheet | undefined, name: string): ShareLevel {
  need(isObj(raw), name);
  const l = raw as Record<string, unknown>;
  need(Array.isArray(l.notes) && l.notes.length <= SHARE_MAX_NOTES_PER_LEVEL, `${name}: too many notes`);
  const notes: ShareNote[] = [];
  const hands = new Map<number, string>();
  for (const n of l.notes as unknown[]) {
    need(Array.isArray(n) && (n.length === 6 || n.length === 7), `${name}: note`);
    const [id, midi, start, dur, vel, hand, extra] = n as unknown[];
    need(isInt(id, 0, Number.MAX_SAFE_INTEGER) && !hands.has(id as number), `${name}: note id`);
    need(isInt(midi, 0, 127), `${name}: note pitch`);
    need(isNum(start) && start >= -60 && start <= MAX_SECONDS, `${name}: note start`);
    need(isNum(dur) && dur > 0 && dur <= 3600, `${name}: note length`);
    need(isNum(vel) && vel >= 0 && vel <= 1, `${name}: note velocity`);
    need(hand === 0 || hand === 1, `${name}: note hand`);
    hands.set(id as number, hand === 0 ? 'L' : 'R');
    const x = extra === undefined ? undefined : checkExtra(extra, sheet);
    const note = [id, midi, start, dur, vel, hand] as ShareNote;
    if (x) note.push(x);
    notes.push(note);
  }
  need(Array.isArray(l.pedal) && l.pedal.length <= 20000, `${name}: pedal`);
  const pedal: [number, number][] = [];
  for (const p of l.pedal as unknown[]) {
    const q = p as number[];
    need(Array.isArray(q) && q.length === 2 && isNum(q[0]) && isNum(q[1]) && q[1] >= q[0] && Math.abs(q[0]) <= MAX_SECONDS && q[1] <= MAX_SECONDS, `${name}: pedal`);
    pedal.push([q[0], q[1]]);
  }
  const out: ShareLevel = { notes, pedal };
  if (l.marks !== undefined) {
    need(Array.isArray(l.marks) && l.marks.length <= 5000, `${name}: marks`);
    const ids = new Set<string>();
    const marks: SheetMark[] = [];
    for (const m of l.marks as unknown[]) {
      const mk = validMark(m, hands);
      need(mk && !ids.has(mk.id), `${name}: mark`);
      ids.add(mk!.id);
      marks.push(mk!);
    }
    if (marks.length) out.marks = marks;
  }
  need(l.showPedal === undefined || l.showPedal === true, `${name}: showPedal`);
  need(l.pedalEdited === undefined || l.pedalEdited === true, `${name}: pedalEdited`);
  need(l.edited === undefined || l.edited === true, `${name}: edited`);
  if (l.showPedal) out.showPedal = true;
  if (l.pedalEdited) out.pedalEdited = true;
  if (l.edited) out.edited = true;
  return out;
}

/**
 * Checks share data strictly and returns a clean copy (unknown fields dropped), or why it was refused.
 * Never throws.
 */
export function validateSharePayload(raw: unknown): ShareCheck {
  try {
    need(isObj(raw), 'not an object');
    const r = raw as Record<string, unknown>;
    need(r.format === SHARE_FORMAT && r.v === SHARE_VERSION, 'format');
    need(typeof r.title === 'string', 'title');
    const title = cleanText(r.title as string, SHARE_MAX_TITLE) || 'Untitled';
    need(r.artist === undefined || typeof r.artist === 'string', 'artist');
    const artist = typeof r.artist === 'string' ? cleanText(r.artist, SHARE_MAX_TITLE) : '';
    need(DIFFICULTIES.includes(r.level as Difficulty), 'level');
    need(isNum(r.duration) && r.duration > 0 && r.duration <= MAX_SECONDS, 'duration');
    const tempo = checkTempo(r.tempo);
    const key = r.key === undefined ? undefined : checkKey(r.key);
    need(KINDS.includes(r.kind as ShareKind), 'kind');
    need(METHODS.includes(r.method as TranscriptionInfo['method']), 'method');
    need(typeof r.estimated === 'boolean', 'estimated');
    for (const f of ['handsFromScore', 'wholeSong', 'modelCover', 'pianoCover', 'autoPedal'] as const) need(r[f] === undefined || r[f] === true, f);
    need(r.coverStyle === undefined || COVER_STYLE_IDS.includes(r.coverStyle as CoverStyle), 'coverStyle');
    let sheet: SongSheet | undefined;
    if (r.sheet !== undefined) {
      const s = validSheet(r.sheet);
      need(s, 'sheet');
      sheet = s!;
    }
    need(isObj(r.levels), 'levels');
    const rl = r.levels as Record<string, unknown>;
    need(Object.keys(rl).every((k) => DIFFICULTIES.includes(k as Difficulty)), 'levels');
    const levels: SharePayload['levels'] = {};
    let total = 0;
    for (const d of DIFFICULTIES) {
      if (rl[d] === undefined) continue;
      const l = checkLevel(rl[d], sheet, d);
      total += l.notes.length;
      levels[d] = l;
    }
    need(total <= SHARE_MAX_NOTES, 'too many notes');
    const level = r.level as Difficulty;
    need(levels[level] && levels[level]!.notes.length > 0, 'the shared level has no notes');
    const payload: SharePayload = {
      format: SHARE_FORMAT,
      v: SHARE_VERSION,
      title,
      ...(artist ? { artist } : {}),
      level,
      duration: r.duration as number,
      tempo,
      ...(key ? { key } : {}),
      kind: r.kind as ShareKind,
      method: r.method as TranscriptionInfo['method'],
      estimated: r.estimated as boolean,
      ...(r.handsFromScore ? { handsFromScore: true as const } : {}),
      ...(r.wholeSong ? { wholeSong: true as const } : {}),
      ...(r.wholeSong && r.modelCover ? { modelCover: true as const } : {}),
      ...(r.pianoCover ? { pianoCover: true as const } : {}),
      ...(r.pianoCover && r.coverStyle ? { coverStyle: r.coverStyle as CoverStyle } : {}),
      ...(r.autoPedal ? { autoPedal: true as const } : {}),
      ...(sheet ? { sheet } : {}),
      levels,
    };
    return { ok: true, payload, notes: total };
  } catch (e) {
    if (e instanceof Bad) return { ok: false, error: `Invalid share data (${e.message})` };
    return { ok: false, error: 'Invalid share data' };
  }
}
