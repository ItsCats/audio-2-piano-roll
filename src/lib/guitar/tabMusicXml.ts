/**
 * A guitar part as a MusicXML file with tab, for MuseScore, Guitar Pro and other tab programs: one
 * guitar part on two staves, as guitar music is usually printed: notation (treble clef an octave up,
 * as guitar is written) and a tab staff with every note's string and fret (<technical>), the part's
 * tuning and capo, the song's tempo and bars. Exact for songs from sheet music and tab files; for a
 * recording the times are rounded to the nearest sixteenth or eighth-note triplet on the song's beat
 * grid. One rhythm per staff (as most tab): a note that rings past the next one is shortened there.
 */
import type { Song, TempoInfo } from '../music/types';
import type { GuitarNote, GuitarPart, NoteFrom } from './types';
import { reachedFrom } from './playing';
import { CREDIT_LINE, xmlEscape } from '../sheet/musicxml';

/** divisions per quarter: sixteenths (3) and eighth-note triplets (4) are both whole numbers */
const DIV = 12;
const SHARP = ['C', 'C', 'D', 'D', 'E', 'F', 'F', 'G', 'G', 'A', 'A', 'B'];
const SHARP_ALT = [0, 1, 0, 1, 0, 0, 1, 0, 1, 0, 1, 0];
const FLAT = ['C', 'D', 'D', 'E', 'E', 'F', 'G', 'G', 'A', 'A', 'B', 'B'];
const FLAT_ALT = [0, -1, 0, -1, 0, 0, -1, 0, -1, 0, -1, 0];
/** note values a duration is made of (in DIV units), longest first; the ones not a multiple of 3 are triplets */
const VALUES: [number, string, boolean, boolean][] = [
  // [length, type, dotted, triplet]
  [48, 'whole', false, false],
  [36, 'half', true, false],
  [24, 'half', false, false],
  [18, 'quarter', true, false],
  [12, 'quarter', false, false],
  [9, 'eighth', true, false],
  [8, 'quarter', false, true],
  [6, 'eighth', false, false],
  [4, 'eighth', false, true],
  [3, '16th', false, false],
  [2, '16th', false, true],
  [1, '32nd', false, true],
];

/** Song seconds → quarters on the beat grid (before the first beat and after the last, at the nearest spacing). */
function timeMap(tempo: TempoInfo): (t: number) => number {
  const beats = tempo.beats.length >= 2 ? tempo.beats : [0, 60 / Math.max(20, tempo.bpm || 120)];
  const unit = tempo.beatUnit ?? 4;
  const qPerBeat = 4 / unit;
  const down = Math.max(0, Math.min(beats.length - 1, tempo.downbeatIndex));
  return (t: number) => {
    let lo = 0;
    let hi = beats.length - 1;
    if (t <= beats[0]) return ((t - beats[0]) / (beats[1] - beats[0]) - down) * qPerBeat;
    if (t >= beats[hi]) return ((t - beats[hi]) / (beats[hi] - beats[hi - 1]) + hi - down) * qPerBeat;
    while (hi - lo > 1) {
      const m = (lo + hi) >> 1;
      if (beats[m] <= t) lo = m;
      else hi = m;
    }
    return (lo + (t - beats[lo]) / (beats[hi] - beats[lo]) - down) * qPerBeat;
  };
}

/** Nearest grid point (DIV units): a sixteenth or an eighth-note triplet, whichever is closer. */
function snap(q: number): number {
  const u = q * DIV;
  const a = Math.round(u / 3) * 3;
  const b = Math.round(u / 4) * 4;
  return Math.abs(u - a) <= Math.abs(u - b) + 1e-6 ? a : b;
}

/** A length (DIV units) as note values, longest first (tied together when more than one). */
function pieces(len: number): [number, string, boolean, boolean][] {
  const out: [number, string, boolean, boolean][] = [];
  let left = len;
  while (left > 0) {
    const v = VALUES.find(([l, , , trip]) => l <= left && (!trip || left % 3 !== 0)) ?? VALUES[VALUES.length - 1];
    out.push(v);
    left -= v[0];
  }
  return out;
}

export interface TabXmlOptions {
  title: string;
  artist?: string;
  date?: string;
}

/** The MusicXML text for a guitar part of a song. */
export function guitarTabMusicXml(song: Pick<Song, 'tempo' | 'key' | 'duration'>, part: GuitarPart, opts: TabXmlOptions): string {
  const tempo = song.tempo;
  const toQ = timeMap(tempo);
  const unit = tempo.beatUnit ?? 4;
  const beatsPerBar = Math.max(1, tempo.beatsPerBar || 4);
  const barLen = Math.round(beatsPerBar * (4 / unit) * DIV);
  const flats = (song.key?.fifths ?? 0) < 0;
  // chords: notes starting at the same grid point; each lasts until the next chord or its own end
  const at = new Map<number, GuitarNote[]>();
  for (const n of part.notes) {
    const s = snap(toQ(n.start));
    let list = at.get(s);
    if (!list) at.set(s, (list = []));
    if (!list.some((x) => x.string === n.string)) list.push(n);
  }
  const starts = [...at.keys()].sort((a, b) => a - b);
  // notes before the first downbeat: a shorter first bar (a pickup)
  const shift = starts.length && starts[0] < 0 ? -starts[0] : 0;
  type Ev = { at: number; len: number; notes: GuitarNote[] | null };
  const events: Ev[] = [];
  let cursor = 0;
  starts.forEach((st, i) => {
    const pos = st + shift;
    const notes = at.get(st)!.sort((p, q) => p.string - q.string);
    const next = i + 1 < starts.length ? starts[i + 1] + shift : Infinity;
    const end = Math.max(...notes.map((n) => snap(toQ(n.start + n.dur)) + shift));
    const stop = Math.min(next, Math.max(pos + 1, end));
    if (pos > cursor) events.push({ at: cursor, len: pos - cursor, notes: null });
    events.push({ at: pos, len: stop - pos, notes });
    cursor = stop;
  });
  // bar lines: after the pickup (if any), every barLen
  const pick = shift % barLen;
  const bounds = [0];
  let edge = pick || barLen;
  while (true) {
    bounds.push(edge);
    if (edge >= cursor) break;
    edge += barLen;
  }
  const end = bounds[bounds.length - 1];
  if (end > cursor) events.push({ at: cursor, len: end - cursor, notes: null });

  const pitchXml = (midi: number) => {
    const w = midi + 12; // guitar is written an octave above how it sounds
    const pc = ((w % 12) + 12) % 12;
    const step = flats ? FLAT[pc] : SHARP[pc];
    const alt = flats ? FLAT_ALT[pc] : SHARP_ALT[pc];
    const oct = Math.floor(w / 12) - 1;
    return `<pitch><step>${step}</step>${alt ? `<alter>${alt}</alter>` : ''}<octave>${oct}</octave></pitch>`;
  };

  // how notes are reached, and what the note before leads into
  const reached = reachedFrom(part.notes);
  const leaves = new Map<number, NoteFrom>();
  for (const r of reached.values()) if (r.before && r.how !== 'tap') leaves.set(r.before.id, r.how);

  const x: string[] = [];
  x.push('<?xml version="1.0" encoding="UTF-8" standalone="no"?>');
  x.push('<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">');
  x.push('<score-partwise version="4.0">');
  const title = xmlEscape(opts.title || 'Untitled');
  x.push(`<work><work-title>${title}</work-title></work>`);
  x.push('<identification>');
  if (opts.artist) x.push(`<creator type="composer">${xmlEscape(opts.artist)}</creator>`);
  x.push(`<encoding><software>${CREDIT_LINE}</software><encoding-date>${opts.date ?? new Date().toISOString().slice(0, 10)}</encoding-date></encoding>`);
  x.push('</identification>');
  const name = xmlEscape(part.name || 'Guitar');
  x.push(
    `<part-list><score-part id="P1"><part-name>${name}</part-name><score-instrument id="P1-I1"><instrument-name>${name}</instrument-name></score-instrument>` +
      '<midi-instrument id="P1-I1"><midi-channel>1</midi-channel><midi-program>28</midi-program></midi-instrument></score-part></part-list>',
  );
  x.push('<part id="P1">');
  const lines = part.tuning.length;
  const qpm = tempo.qpm ?? tempo.bpm * (4 / unit);
  const triplet = '<time-modification><actual-notes>3</actual-notes><normal-notes>2</normal-notes></time-modification>';
  for (let m = 0; m + 1 < bounds.length; m++) {
    const a = bounds[m];
    const b = bounds[m + 1];
    x.push(`<measure number="${pick ? m : m + 1}"${pick && m === 0 ? ' implicit="yes"' : ''}>`);
    if (m === 0) {
      x.push('<attributes>');
      x.push(`<divisions>${DIV}</divisions>`);
      x.push(`<key><fifths>${song.key?.fifths ?? 0}</fifths></key>`);
      x.push(`<time><beats>${beatsPerBar}</beats><beat-type>${unit}</beat-type></time>`);
      x.push('<staves>2</staves>');
      x.push('<clef number="1"><sign>G</sign><line>2</line><clef-octave-change>-1</clef-octave-change></clef>');
      x.push('<clef number="2"><sign>TAB</sign><line>5</line></clef>');
      // line 1 is the bottom line (the lowest string)
      const tunings = part.tuning
        .map((midi, i) => {
          const pc = ((midi % 12) + 12) % 12;
          return `<staff-tuning line="${lines - i}"><tuning-step>${SHARP[pc]}</tuning-step>${SHARP_ALT[pc] ? `<tuning-alter>${SHARP_ALT[pc]}</tuning-alter>` : ''}<tuning-octave>${Math.floor(midi / 12) - 1}</tuning-octave></staff-tuning>`;
        })
        .reverse()
        .join('');
      x.push(`<staff-details number="2"><staff-lines>${lines}</staff-lines>${tunings}${part.capo ? `<capo>${part.capo}</capo>` : ''}</staff-details>`);
      x.push('<transpose><diatonic>0</diatonic><chromatic>0</chromatic><octave-change>-1</octave-change></transpose>');
      x.push('</attributes>');
      x.push(`<direction placement="above"><direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>${Math.round(qpm)}</per-minute></metronome></direction-type><sound tempo="${Math.round(qpm * 100) / 100}"/></direction>`);
    }
    for (const staff of [1, 2]) {
      if (staff === 2) x.push(`<backup><duration>${b - a}</duration></backup>`);
      const voice = staff === 1 ? 1 : 5;
      for (const ev of events) {
        const s0 = Math.max(ev.at, a);
        const e0 = Math.min(ev.at + ev.len, b);
        if (e0 <= s0) continue;
        const ps = pieces(e0 - s0);
        ps.forEach(([len, type, dot, trip], k) => {
          const look = `<duration>${len}</duration>`;
          const shape = `<type>${type}</type>${dot ? '<dot/>' : ''}${trip ? triplet : ''}<staff>${staff}</staff>`;
          if (!ev.notes) {
            x.push(`<note><rest/>${look}<voice>${voice}</voice>${shape}</note>`);
            return;
          }
          // a note longer than what fits is tied on (into the next value or the next bar)
          const tieStart = k < ps.length - 1 || ev.at + ev.len > e0;
          const tieStop = k > 0 || ev.at < s0;
          ev.notes.forEach((n, j) => {
            const ties = `${tieStop ? '<tie type="stop"/>' : ''}${tieStart ? '<tie type="start"/>' : ''}`;
            const tied = `${tieStop ? '<tied type="stop"/>' : ''}${tieStart ? '<tied type="start"/>' : ''}`;
            // a bend on the note's first piece: up, and back down when released
            const bend = n.bend && k === 0 ? `<bend><bend-alter>${n.bend.amount}</bend-alter></bend>${n.bend.release !== undefined ? `<bend><bend-alter>${-n.bend.amount}</bend-alter><release/></bend>` : ''}` : '';
            // joined to the note before (its last piece) and to the next one: hammer-on, pull-off, slide
            const into = k === 0 && ev.at >= a ? reached.get(n.id) : undefined;
            const out = !tieStart ? leaves.get(n.id) : undefined;
            const tag = (r: NoteFrom, type: string) => (r === 'hammer' ? `<hammer-on type="${type}">${type === 'start' ? 'H' : ''}</hammer-on>` : r === 'pull' ? `<pull-off type="${type}">${type === 'start' ? 'P' : ''}</pull-off>` : '');
            const joins = `${into?.before ? tag(into.how, 'stop') : ''}${out ? tag(out, 'start') : ''}${into?.how === 'tap' ? '<tap/>' : ''}`;
            const slide = `${into?.before && into.how === 'slide' ? '<slide type="stop" line-type="solid"/>' : ''}${out === 'slide' ? '<slide type="start" line-type="solid"/>' : ''}`;
            const wave = n.vibrato && k === 0 ? '<ornaments><wavy-line type="start"/><wavy-line type="stop"/></ornaments>' : '';
            const tech = staff === 2 ? `${slide}${wave}<technical>${joins}<string>${n.string}</string><fret>${n.fret}</fret>${bend}</technical>` : '';
            x.push(`<note>${j > 0 ? '<chord/>' : ''}${pitchXml(n.midi)}${look}${ties}<voice>${voice}</voice>${shape}${tied || tech ? `<notations>${tied}${tech}</notations>` : ''}</note>`);
          });
        });
      }
    }
    if (m === bounds.length - 2) x.push('<barline location="right"><bar-style>light-heavy</bar-style></barline>');
    x.push('</measure>');
  }
  x.push('</part>');
  x.push('</score-partwise>');
  return x.join('\n');
}
