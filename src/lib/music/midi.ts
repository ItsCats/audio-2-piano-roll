import { Midi } from '@tonejs/midi';
import type { Note, PedalRange, TempoInfo } from './types';
import { splitHands } from './handSplit';
import { newNoteId, sortNotes, songDuration } from './cleanup';
import { tempoQpm } from './beats';

export interface ParsedMidi {
  title?: string;
  notes: Note[];
  pedal: PedalRange[];
  tempo: TempoInfo;
  duration: number;
  warnings: string[];
  /** The hands come from the file (named hand tracks or the two-staff layout), not from splitHands. */
  handsKnown: boolean;
  /**
   * Ids of notes shorter than BLIP_SECONDS: in a file played in on a keyboard, a finger brushing a
   * key, not a note (the import drops them there, importStore.ts). Absent when there are none.
   */
  blips?: number[];
  /** Time-signature changes after the first measure (song seconds), for the sheet (Song.sheet.meters). */
  meters?: { time: number; beatsPerBar: number; beatUnit: 2 | 4 | 8 }[];
}

/** Shorter notes are key brushes in a played-in file (ParsedMidi.blips). */
export const BLIP_SECONDS = 0.025;

const handFromName = (name: string): Note['hand'] | null => {
  const n = name.toLowerCase();
  if (/\b(left|lh|l\.h\.|bass)\b|left hand|links/.test(n)) return 'L';
  if (/\b(right|rh|r\.h\.|treble|melody)\b|right hand|rechts/.test(n)) return 'R';
  return null;
};

/** semitones between the lowest and the highest key one hand can hold (a tenth) */
const HAND_SPAN = 16;
/** music for two hands: this share of the strikes is further apart than that */
const TWO_HANDS = 0.1;

/** More than one hand can play: keys too far apart are down together, and not just once in a while. */
function needsTwoHands(notes: Note[]): boolean {
  const ns = sortNotes(notes);
  let held: Note[] = [];
  let strikes = 0;
  let wide = 0;
  for (let i = 0; i < ns.length; ) {
    const t = ns[i].start;
    held = held.filter((n) => n.start + n.dur > t + 0.05);
    for (; i < ns.length && ns[i].start <= t + 0.03; i++) held.push(ns[i]);
    strikes++;
    if (Math.max(...held.map((n) => n.midi)) - Math.min(...held.map((n) => n.midi)) > HAND_SPAN) wide++;
  }
  return wide >= TWO_HANDS * strikes && wide > 0;
}

export function parseMidi(data: ArrayBuffer): ParsedMidi {
  const midi = new Midi(data);
  const warnings: string[] = [];
  const tracks = midi.tracks.filter((t) => t.notes.length > 0 && t.channel !== 9);
  if (midi.tracks.some((t) => t.channel === 9 && t.notes.length)) warnings.push('Drum track ignored.');
  if (!tracks.length) throw new Error('This MIDI file contains no playable notes.');

  // hand hints: named tracks, or the classic two-staff piano layout (track 1 = RH, track 2 = LH)
  const named = tracks.map((t) => handFromName(t.name || t.instrument?.name || ''));
  const twoStaff = tracks.length === 2 && (() => {
    const avg = (t: (typeof tracks)[number]) => t.notes.reduce((s, n) => s + n.midi, 0) / t.notes.length;
    return avg(tracks[0]) > avg(tracks[1]) + 5;
  })();

  let notes: Note[] = [];
  const blips: number[] = [];
  tracks.forEach((t, ti) => {
    const hint = named[ti] ?? (twoStaff ? (ti === 0 ? 'R' : 'L') : null);
    for (const n of t.notes) {
      if (n.midi < 21 || n.midi > 108) continue;
      const id = newNoteId();
      if (n.duration < BLIP_SECONDS) blips.push(id);
      notes.push({
        id,
        midi: n.midi,
        start: n.time,
        dur: Math.max(0.02, n.duration),
        vel: n.velocity,
        hand: hint ?? 'R',
      });
    }
  });
  let hintsKnown = tracks.every((_, i) => named[i] !== null) || twoStaff;
  // some programs call everything "right hand": one hand can't play that, so the hands are found like in a file without names
  if (hintsKnown && notes.every((n) => n.hand === notes[0].hand) && needsTwoHands(notes)) hintsKnown = false;
  const duration = Math.max(songDuration(notes), midi.duration);
  if (!hintsKnown) notes = splitHands(notes);

  // sustain pedal (CC64) from any track
  const pedalEvents: { time: number; down: boolean }[] = [];
  for (const t of midi.tracks) {
    const cc = t.controlChanges[64] ?? [];
    for (const c of cc) pedalEvents.push({ time: c.time, down: c.value >= 0.5 });
  }
  pedalEvents.sort((a, b) => a.time - b.time);
  const pedal: PedalRange[] = [];
  let downAt: number | null = null;
  for (const e of pedalEvents) {
    if (e.down && downAt === null) downAt = e.time;
    else if (!e.down && downAt !== null) {
      if (e.time - downAt > 0.01) pedal.push({ start: downAt, end: e.time });
      downAt = null;
    }
  }
  if (downAt !== null) pedal.push({ start: downAt, end: duration });

  // time signatures -> meter, beat times, pickup and later changes. A notation program exports a
  // pickup as a short first bar: a signature that lasts one bar of its own, then the real one.
  const ppq = midi.header.ppq;
  const bpm = midi.header.tempos[0]?.bpm ?? 120;
  const unitOf = (d: number): 2 | 4 | 8 | null => (d === 2 || d === 4 || d === 8 ? d : null);
  const sigs: { ticks: number; n: number; d: 2 | 4 | 8 }[] = [];
  for (const x of [...midi.header.timeSignatures].sort((a, b) => a.ticks - b.ticks)) {
    const [n, d0] = x.timeSignature;
    const d = unitOf(d0);
    if (!d || !(n >= 1 && n <= 32)) continue;
    const prev = sigs[sigs.length - 1];
    if (prev && prev.ticks === x.ticks) sigs.pop();
    const last = sigs[sigs.length - 1];
    if (!last || last.n !== n || last.d !== d) sigs.push({ ticks: x.ticks, n, d });
  }
  const barTicks = (g: { n: number; d: number }) => (ppq * 4 * g.n) / g.d;
  let main = sigs[0] && sigs[0].ticks <= 0 ? sigs[0] : { ticks: 0, n: 4, d: 4 as const };
  let later = sigs.filter((g) => g.ticks > 0);
  let pickupTicks = 0;
  if (sigs[0]?.ticks <= 0 && later.length && later[0].ticks === barTicks(main) && barTicks(main) < barTicks(later[0])) {
    pickupTicks = later[0].ticks;
    main = later[0];
    later = later.slice(1);
  }
  const ts = [main.n, main.d];
  const beatTicks = ppq * (4 / main.d);
  const pre = Math.ceil(pickupTicks / beatTicks - 1e-9);
  const secPerTick0 = 60 / (bpm * ppq);
  const tickSec = (tk: number) => (tk >= 0 ? midi.header.ticksToSeconds(tk) : tk * secPerTick0);
  const beats: number[] = [];
  for (let b = -pre; ; b++) {
    const t = tickSec(pickupTicks + b * beatTicks);
    beats.push(t);
    if (t > duration + 2 || b > 20000) break;
  }
  // a short last bar exported as its own signature isn't a new meter
  let endTicks = 0;
  for (const t of tracks) for (const n of t.notes) endTicks = Math.max(endTicks, n.ticks + n.durationTicks);
  const fin = later[later.length - 1];
  const prevSig = later.length > 1 ? later[later.length - 2] : main;
  if (fin && (fin.ticks >= endTicks || (endTicks <= fin.ticks + barTicks(fin) && barTicks(fin) < barTicks(prevSig)))) later = later.slice(0, -1);
  const meters = later.map((g) => ({ time: tickSec(g.ticks), beatsPerBar: g.n, beatUnit: g.d }));
  return {
    title: midi.name || undefined,
    notes: sortNotes(notes),
    pedal,
    tempo: {
      // beats of the time signature's lower note per minute, like every other song (the file's
      // tempo is in quarters: 6/8 at a quarter of 120 counts 240 eighths)
      bpm: Math.round(bpm * ((ts[1] === 2 || ts[1] === 8 ? ts[1] : 4) / 4) * 10) / 10,
      qpm: bpm,
      beats,
      beatsPerBar: ts[0] || 4,
      ...(ts[1] === 2 || ts[1] === 8 ? { beatUnit: ts[1] as 2 | 8 } : {}),
      downbeatIndex: pre,
      confidence: 1,
      source: 'midi',
    },
    duration,
    warnings,
    handsKnown: hintsKnown,
    ...(blips.length ? { blips } : {}),
    ...(meters.length ? { meters } : {}),
  };
}

/** Key, time-signature and tempo changes (in song seconds) written as MIDI meta events (lib/sheet/midiMeta.ts). */
export interface MidiMeta {
  keys: { time: number; fifths: number; mode: 'major' | 'minor' }[];
  meters: { time: number; beatsPerBar: number; beatUnit: number }[];
  /** Quarter notes per minute from that time on. */
  tempos: { time: number; qpm: number }[];
}

const KEY_NAMES = ['Cb', 'Gb', 'Db', 'Ab', 'Eb', 'Bb', 'F', 'C', 'G', 'D', 'A', 'E', 'B', 'F#', 'C#'];

export function exportMidi(notes: Note[], pedal: PedalRange[], tempo: TempoInfo, title: string, meta?: MidiMeta): Uint8Array {
  const midi = new Midi();
  midi.name = title;
  // the file's tempo is in quarter notes per minute (tempo.bpm counts the beat unit)
  midi.header.setTempo(tempoQpm(tempo));
  midi.header.timeSignatures.push({ ticks: 0, timeSignature: [tempo.beatsPerBar, tempo.beatUnit ?? 4], measures: 0 });
  midi.header.update();
  if (meta) {
    const h = midi.header;
    // tempo changes one by one: each one's tick follows from the tempos before it
    for (const t of [...meta.tempos].sort((a, b) => a.time - b.time)) {
      if (!(t.qpm > 0) || !Number.isFinite(t.time)) continue;
      const ticks = h.secondsToTicks(t.time);
      if (ticks <= 0) h.tempos = h.tempos.filter((x) => x.ticks > 0);
      h.tempos = h.tempos.filter((x) => x.ticks !== ticks);
      h.tempos.push({ ticks, bpm: t.qpm });
      h.tempos.sort((a, b) => a.ticks - b.ticks);
      h.update();
    }
    // a time signature only where it lands on a bar line of the file's own bars (a played-in song
    // or one with a pickup has its sheet bars elsewhere: an event mid-bar would be moved or ignored)
    let prev = h.timeSignatures[0];
    for (const m of [...meta.meters].sort((a, b) => a.time - b.time)) {
      if (!Number.isFinite(m.time)) continue;
      const bar = (prev.timeSignature[0] * h.ppq * 4) / prev.timeSignature[1];
      const k = (h.secondsToTicks(m.time) - prev.ticks) / bar;
      if (Math.abs(k - Math.round(k)) * bar > h.ppq / 8) continue;
      const ticks = Math.round(prev.ticks + Math.round(k) * bar);
      if (ticks < prev.ticks) continue;
      h.timeSignatures = h.timeSignatures.filter((x) => x.ticks !== ticks);
      prev = { ticks, timeSignature: [m.beatsPerBar, m.beatUnit] };
      h.timeSignatures.push(prev);
    }
    h.timeSignatures.sort((a, b) => a.ticks - b.ticks);
    for (const k of meta.keys) {
      const ticks = h.secondsToTicks(k.time);
      h.keySignatures = h.keySignatures.filter((x) => x.ticks !== ticks);
      h.keySignatures.push({ ticks, key: KEY_NAMES[k.fifths + 7] ?? 'C', scale: k.mode });
    }
    h.keySignatures.sort((a, b) => a.ticks - b.ticks);
    h.update();
  }
  const rh = midi.addTrack();
  rh.name = 'Right Hand';
  rh.channel = 0;
  const lh = midi.addTrack();
  lh.name = 'Left Hand';
  lh.channel = 0;
  // Both hands share channel 0 and a note-off says only which key: a note still held when the same
  // key is struck again ends there (as re-striking a piano key does), else the first note-off would
  // end the wrong one. Two strikes at the same moment are one note.
  const out: { hand: Note['hand']; midi: number; start: number; dur: number; vel: number }[] = [];
  const last = new Map<number, (typeof out)[number]>();
  for (const n of sortNotes(notes)) {
    const p = last.get(n.midi);
    if (p && p.start + p.dur > n.start) {
      if (n.start - p.start < 0.005) {
        p.dur = Math.max(p.dur, n.dur);
        p.vel = Math.max(p.vel, n.vel);
        continue;
      }
      p.dur = n.start - p.start;
    }
    const q = { hand: n.hand, midi: n.midi, start: n.start, dur: n.dur, vel: n.vel };
    last.set(n.midi, q);
    out.push(q);
  }
  for (const n of out) {
    (n.hand === 'L' ? lh : rh).addNote({
      midi: n.midi,
      time: n.start,
      duration: n.dur,
      velocity: Math.max(0.01, Math.min(1, n.vel)),
    });
  }
  for (const p of pedal) {
    rh.addCC({ number: 64, value: 1, time: p.start });
    rh.addCC({ number: 64, value: 0, time: p.end });
  }
  const bytes = midi.toArray();
  return meta?.keys.length ? fixKeySignatures(bytes) : bytes;
}

/**
 * @tonejs/midi 2.0.28 writes a key signature's sharps/flats byte 14 too high (it adds 7 to an index
 * that is already offset by 7), so the file would read back wrong everywhere. Walks the first
 * track (tempo, time and key events only) and puts the right value in each FF 59 event.
 */
function fixKeySignatures(bytes: Uint8Array): Uint8Array {
  const b = new Uint8Array(bytes);
  const u32 = (i: number) => ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;
  let i = 8 + u32(4); // after the MThd chunk
  if (String.fromCharCode(b[i], b[i + 1], b[i + 2], b[i + 3]) !== 'MTrk') return bytes;
  const end = i + 8 + u32(i + 4);
  i += 8;
  const varint = () => {
    let v = 0;
    for (let k = 0; k < 4 && i < end; k++) {
      const c = b[i++];
      v = (v << 7) | (c & 0x7f);
      if (!(c & 0x80)) break;
    }
    return v;
  };
  while (i < end) {
    varint(); // delta time
    const status = b[i++];
    if (status === 0xff) {
      const type = b[i++];
      const len = varint();
      if (type === 0x59 && len === 2) {
        // every key event here was written by tonejs (7…21 for −7…7)
        b[i] = (((b[i] << 24) >> 24) - 14) & 0xff;
      }
      i += len;
    } else if (status === 0xf0 || status === 0xf7) i += varint();
    else return b; // channel messages: not in the tempo track
  }
  return b;
}
