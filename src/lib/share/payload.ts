/**
 * A song ↔ its share data (format.ts). `songToSharePayload` is what the Share dialog uploads;
 * `sharePayloadToSong` turns the data back into a Song for the share page (sheet, playback,
 * downloads) and for "Open in Studio".
 *
 * The sheet is locked before sharing (sheet/lock.ts, as the first sheet edit does), so the visitor
 * sees the bars the sharer saw without the song's detected-note list being uploaded. Times are
 * rounded to 0.1 ms (and a pinned note's pin with them, so the pin stays valid).
 */
import { DIFFICULTIES, REVERB_MAX, RING_MAX, type Arrangement, type Difficulty, type Note, type Song, type SongSource } from '../music/types';
import { ensureSheet } from '../sheet/lock';
import { bumpNoteIds } from '../music/cleanup';
import { fromWholeSong } from '../songs';
import { SHARE_FORMAT, SHARE_VERSION, type ShareKind, type ShareLevel, type ShareNote, type ShareNoteExtra, type SharePayload } from './format';

const r4 = (x: number) => Math.round(x * 1e4) / 1e4;
const r3 = (x: number) => Math.round(x * 1e3) / 1e3;

function noteOut(n: Note): ShareNote {
  const x: ShareNoteExtra = {};
  if (n.role) x.r = n.role;
  if (n.src) x.s = n.src;
  if (n.pin) x.p = [n.pin.on, n.pin.off, r4(n.pin.t), r4(n.pin.d)];
  if (n.finger) x.f = n.finger;
  if (n.art?.length) x.a = [...n.art];
  if (n.artBase && (n.artBase.dur !== undefined || n.artBase.vel !== undefined))
    x.b = { ...(n.artBase.dur !== undefined ? { dur: r4(n.artBase.dur) } : {}), ...(n.artBase.vel !== undefined ? { vel: r3(n.artBase.vel) } : {}) };
  if (n.ring !== undefined) x.g = r3(Math.min(RING_MAX, Math.max(0, n.ring)));
  if (n.reverb !== undefined) x.v = r3(Math.min(REVERB_MAX, Math.max(0, n.reverb)));
  const base: ShareNote = [n.id, n.midi, r4(n.start), Math.max(1e-4, r4(n.dur)), Math.min(1, Math.max(0, r3(n.vel))), n.hand === 'L' ? 0 : 1];
  if (Object.keys(x).length) base.push(x);
  return base;
}

function levelOut(a: Arrangement): ShareLevel {
  const out: ShareLevel = {
    notes: a.notes.filter((n) => Number.isFinite(n.start) && Number.isFinite(n.dur) && n.dur > 0 && n.midi >= 0 && n.midi <= 127).map(noteOut),
    pedal: a.pedal.filter((p) => Number.isFinite(p.start) && Number.isFinite(p.end) && p.end >= p.start).map((p) => [r4(p.start), r4(p.end)]),
  };
  if (a.marks?.length) out.marks = a.marks.map((m) => ({ ...m }));
  if (a.showPedal) out.showPedal = true;
  if (a.pedalEdited) out.pedalEdited = true;
  if (a.edited) out.edited = true;
  return out;
}

const kindOf = (s: SongSource): ShareKind => (s.kind === 'midi' || s.kind === 'score' || s.kind === 'demo' ? s.kind : 'audio');

/**
 * The share data of a song, opening on `level`. Every level with notes is included (a visitor can
 * switch between them, and "Open in Studio" gets the whole song).
 */
export function songToSharePayload(song: Song, level: Difficulty): SharePayload {
  const t = song.transcription;
  // the grid the sheet is written on right now, locked (the sharer's own song is not changed)
  const sheet = ensureSheet(song, level);
  const levels: SharePayload['levels'] = {};
  for (const d of DIFFICULTIES) {
    const a = song.arrangements[d];
    if (a && (a.notes.length || d === level)) levels[d] = levelOut(a);
  }
  const tp = song.tempo;
  return {
    format: SHARE_FORMAT,
    v: SHARE_VERSION,
    title: (song.title || 'Untitled').slice(0, 120),
    ...(song.artist ? { artist: song.artist.slice(0, 120) } : {}),
    level,
    duration: song.duration,
    tempo: {
      bpm: tp.bpm,
      beats: [...tp.beats],
      beatsPerBar: tp.beatsPerBar,
      ...(tp.beatUnit ? { beatUnit: tp.beatUnit } : {}),
      downbeatIndex: tp.downbeatIndex,
      confidence: Math.min(1, Math.max(0, tp.confidence)),
      source: tp.source,
      ...(tp.heard ? { heard: true as const } : {}),
      ...(tp.qpm !== undefined ? { qpm: tp.qpm } : {}),
      ...(tp.from ? { from: tp.from } : {}),
      ...(tp.fromText ? { fromText: tp.fromText } : {}),
    },
    ...(song.key ? { key: { tonic: song.key.tonic, mode: song.key.mode, name: song.key.name, confidence: Math.min(1, Math.max(0, song.key.confidence)), ...(song.key.fifths !== undefined ? { fifths: song.key.fifths } : {}) } } : {}),
    kind: kindOf(song.source),
    method: t.method,
    estimated: t.estimated,
    ...(t.handsFromScore ? { handsFromScore: true as const } : {}),
    ...(fromWholeSong(t) ? { wholeSong: true as const } : {}),
    ...(fromWholeSong(t) && t.bandModel?.cover ? { modelCover: true as const } : {}),
    ...(song.pianoCover ? { pianoCover: true as const } : {}),
    ...(song.pianoCover && song.coverStyle ? { coverStyle: song.coverStyle } : {}),
    ...(song.autoPedal ? { autoPedal: true as const } : {}),
    sheet: JSON.parse(JSON.stringify(sheet)),
    levels,
  };
}

function noteIn(n: ShareNote): Note {
  const [id, midi, start, dur, vel, hand, x] = n;
  const note: Note = { id, midi, start, dur, vel, hand: hand === 0 ? 'L' : 'R' };
  if (x?.r) note.role = x.r;
  if (x?.s) note.src = x.s;
  if (x?.p) note.pin = { on: x.p[0], off: x.p[1], t: x.p[2], d: x.p[3] };
  if (x?.f) note.finger = x.f;
  if (x?.a?.length) note.art = [...x.a];
  if (x?.b) note.artBase = { ...x.b };
  if (x?.g !== undefined) note.ring = x.g;
  if (x?.v !== undefined) note.reverb = x.v;
  return note;
}

function levelIn(l: ShareLevel, now: number): Arrangement {
  const a: Arrangement = {
    notes: l.notes.map(noteIn).sort((p, q) => p.start - q.start || p.midi - q.midi),
    pedal: l.pedal.map(([start, end]) => ({ start, end })),
    edited: l.edited === true,
    generatedAt: now,
  };
  if (l.marks?.length) a.marks = l.marks.map((m) => ({ ...m }));
  if (l.showPedal) a.showPedal = true;
  if (l.pedalEdited) a.pedalEdited = true;
  return a;
}

/**
 * A Song from (validated) share data. A level the data doesn't have gets a copy of the shared level.
 * The detected-note list (`base`) is Hard's notes without sheet fields, as for a MIDI file.
 */
export function sharePayloadToSong(p: SharePayload, opts: { id: string; now?: number }): Song {
  const now = opts.now ?? Date.now();
  const shared = p.levels[p.level]!;
  const arrangements = {} as Record<Difficulty, Arrangement>;
  for (const d of DIFFICULTIES) arrangements[d] = levelIn(p.levels[d] ?? shared, now);
  const hard = arrangements.hard;
  const base = hard.notes.map(({ pin: _p, finger: _f, art: _a, artBase: _b, ring: _r, reverb: _v, ...n }) => (void _p, void _f, void _a, void _b, void _r, void _v, { ...n }));
  for (const d of DIFFICULTIES) bumpNoteIds(arrangements[d].notes);
  const song: Song = {
    id: opts.id,
    title: p.title,
    ...(p.artist ? { artist: p.artist } : {}),
    createdAt: now,
    updatedAt: now,
    duration: p.duration,
    source: { kind: p.kind },
    tempo: { ...p.tempo, beats: [...p.tempo.beats] },
    ...(p.key ? { key: { ...p.key } } : {}),
    transcription: {
      method: p.method,
      estimated: p.estimated,
      warnings: [],
      ...(p.handsFromScore ? { handsFromScore: true } : {}),
      // only what decides how levels are built again (songs.ts arrangementOptions)
      ...(p.wholeSong ? { bandModel: { v: 1 as const, status: 'ok' as const, ...(p.modelCover ? { cover: true as const } : {}) } } : {}),
    },
    base,
    basePedal: hard.pedal.map((x) => ({ ...x })),
    arrangements,
    hasAudio: false,
    hasPosteriors: false,
    ...(p.pianoCover ? { pianoCover: true } : {}),
    ...(p.pianoCover && p.coverStyle ? { coverStyle: p.coverStyle } : {}),
    ...(p.autoPedal ? { autoPedal: true } : {}),
    ...(p.sheet ? { sheet: JSON.parse(JSON.stringify(p.sheet)) } : {}),
  };
  return song;
}
