/** Share links: a song → share data → a song again shows the same notes and sheet (src/lib/share). */
import { describe, expect, it } from 'vitest';
import { gzipSync, strToU8 } from 'fflate';
import { demoSong } from '../../src/lib/songs';
import { songToSharePayload, sharePayloadToSong } from '../../src/lib/share/payload';
import { SHARE_MAX_GZIP_BYTES, validateSharePayload, type SharePayload } from '../../src/lib/share/format';
import { buildSheet, toMusicXml } from '../../src/lib/sheet';
import { DIFFICULTIES, type Note, type Song } from '../../src/lib/music/types';

const plain = (n: Note) => ({ id: n.id, midi: n.midi, start: n.start, dur: n.dur, vel: n.vel, hand: n.hand, finger: n.finger, art: n.art, pin: n.pin });
const byId = (notes: Note[]) => [...notes].sort((a, b) => a.id - b.id).map(plain);

/** a made-up song with sheet edits: fingering, an articulation, a dynamic and a slur on Medium */
function editedSong(): Song {
  const s = demoSong();
  s.title = 'Paper Lanterns';
  s.artist = 'The Imaginary Band';
  const med = s.arrangements.medium;
  const r = med.notes.filter((n) => n.hand === 'R');
  med.notes = med.notes.map((n) => (n.id === r[0].id ? { ...n, finger: 3 as const, art: ['staccato' as const] } : n));
  med.marks = [
    { id: 'm1', kind: 'dyn', pos: 0, staff: 0, value: 'mf' },
    { id: 'm2', kind: 'slur', from: r[1].id, to: r[2].id },
  ];
  med.edited = true;
  return s;
}

describe('share data', () => {
  it('round-trips a song: same notes on every level, same sheet music', () => {
    const song = editedSong();
    const payload = songToSharePayload(song, 'medium');
    const check = validateSharePayload(JSON.parse(JSON.stringify(payload)));
    expect(check.ok).toBe(true);
    if (!check.ok) return;
    const back = sharePayloadToSong(check.payload, { id: 'copy' });
    expect(back.title).toBe('Paper Lanterns');
    expect(back.artist).toBe('The Imaginary Band');
    for (const d of DIFFICULTIES) {
      const a = byId(song.arrangements[d].notes);
      const b = byId(back.arrangements[d].notes);
      expect(b.length).toBe(a.length);
      for (let i = 0; i < a.length; i++) {
        expect(b[i].id).toBe(a[i].id);
        expect(b[i].midi).toBe(a[i].midi);
        expect(b[i].hand).toBe(a[i].hand);
        expect(Math.abs(b[i].start - a[i].start)).toBeLessThanOrEqual(6e-5);
        expect(Math.abs(b[i].dur - a[i].dur)).toBeLessThanOrEqual(6e-5);
        expect(b[i].finger).toBe(a[i].finger);
        expect(b[i].art).toEqual(a[i].art);
      }
      expect(back.arrangements[d].pedal.length).toBe(song.arrangements[d].pedal.length);
    }
    expect(back.arrangements.medium.marks).toEqual(song.arrangements.medium.marks);
    expect(back.sheet?.grid).toBeTruthy();
    // the sheet the visitor sees is the sheet the sharer saw
    for (const d of DIFFICULTIES) {
      const mine = toMusicXml(buildSheet({ ...song, sheet: back.sheet }, d), { title: song.title });
      const theirs = toMusicXml(buildSheet(back, d), { title: song.title });
      expect(theirs).toBe(mine);
    }
    expect(toMusicXml(buildSheet(back, 'medium'), { title: 'x' })).toBe(toMusicXml(buildSheet(song, 'medium'), { title: 'x' }));
  });

  it('is stable: share data of a shared song is the same data', () => {
    const p1 = songToSharePayload(editedSong(), 'hard');
    const back = sharePayloadToSong(p1, { id: 'x', now: 1 });
    const p2 = songToSharePayload(back, 'hard');
    expect(p2.levels).toEqual(p1.levels);
    expect(p2.tempo).toEqual(p1.tempo);
    expect(p2.sheet).toEqual(p1.sheet);
  });

  it('uploads no audio, thumbnail or file names', () => {
    const song = { ...editedSong(), thumbnail: 'data:image/webp;base64,AAAA', source: { kind: 'audio' as const, fileName: 'my-recording.mp3' } };
    const text = JSON.stringify(songToSharePayload(song, 'easy'));
    expect(text).not.toContain('my-recording');
    expect(text).not.toContain('data:image');
    expect(text).not.toContain('"base"');
  });

  it('a long song fits the upload limit', () => {
    const song = demoSong();
    // ~10 minutes of notes on every level
    for (const d of DIFFICULTIES) {
      const a = song.arrangements[d];
      const notes: Note[] = [];
      for (let k = 0; k < 6; k++) for (const n of a.notes) notes.push({ ...n, id: n.id + k * 100000, start: n.start + k * song.duration });
      a.notes = notes;
    }
    song.duration *= 6;
    const payload = songToSharePayload(song, 'hard');
    const gz = gzipSync(strToU8(JSON.stringify(payload)));
    expect(gz.byteLength).toBeLessThan(SHARE_MAX_GZIP_BYTES);
  });
});

describe('validateSharePayload', () => {
  const good = (): SharePayload => JSON.parse(JSON.stringify(songToSharePayload(editedSong(), 'medium')));

  it('drops unknown fields and keeps the rest', () => {
    const p = { ...good(), extra: 'x', levels: { ...good().levels } } as unknown as Record<string, unknown>;
    const c = validateSharePayload(p);
    expect(c.ok).toBe(true);
    if (c.ok) expect(c.payload).not.toHaveProperty('extra');
  });

  it('refuses bad data', () => {
    const cases: [string, (p: SharePayload) => unknown][] = [
      ['not an object', () => 'hello'],
      ['wrong format', (p) => ({ ...p, format: 'other' })],
      ['bad level', (p) => ({ ...p, level: 'expert' })],
      ['shared level missing', (p) => ({ ...p, levels: { easy: p.levels.easy } })],
      ['pitch out of range', (p) => ((p.levels.medium!.notes[0][1] = 200), p)],
      ['negative length', (p) => ((p.levels.medium!.notes[0][3] = -1), p)],
      ['NaN start', (p) => ((p.levels.medium!.notes[0][2] = 'x' as unknown as number), p)],
      ['duplicate note id', (p) => ((p.levels.medium!.notes[1][0] = p.levels.medium!.notes[0][0]), p)],
      ['bad hand', (p) => ((p.levels.medium!.notes[0][5] = 2 as 0), p)],
      ['bad mark', (p) => ((p.levels.medium!.marks = [{ id: 'z', kind: 'dyn', pos: 0, staff: 0, value: 'loud' as 'f' }]), p)],
      ['slur to a missing note', (p) => ((p.levels.medium!.marks = [{ id: 'z', kind: 'slur', from: 1e9, to: 1e9 + 1 }]), p)],
      ['bad sheet', (p) => ({ ...p, sheet: { v: 1, grid: { beats: [2, 1] } } })],
      ['beats not increasing', (p) => ({ ...p, tempo: { ...p.tempo, beats: [1, 1] } })],
      ['unknown level name', (p) => ({ ...p, levels: { ...p.levels, expert: p.levels.hard } })],
      ['too many notes', (p) => ((p.levels.medium!.notes = Array.from({ length: 30001 }, (_, i) => [i, 60, i, 0.5, 0.5, 1])), p)],
    ];
    for (const [what, f] of cases) expect(validateSharePayload(f(good())).ok, what).toBe(false);
  });

  it('cleans the title', () => {
    const c = validateSharePayload({ ...good(), title: '  A\u0000 Song\n' + 'x'.repeat(300) });
    expect(c.ok && c.payload.title.length).toBe(120);
    expect(c.ok && c.payload.title.startsWith('A Song')).toBe(true);
  });
});
