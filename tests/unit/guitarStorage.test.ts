/**
 * The guitar part (Song.guitar) and storage: no IndexedDB version bump, songs without a guitar part are
 * stored and read exactly as before, a song with one round-trips through every save path (save / read,
 * project file, Analyze again and switching versions, a tempo set for the song, undo), an older app
 * version that saves the whole object keeps the field, and damaged guitar data is repaired or dropped
 * without touching the piano part.
 */
import 'fake-indexeddb/auto';
import { describe, expect, it, vi } from 'vitest';
import { openDB } from 'idb';
import type { Song } from '../../src/lib/music/types';
import type { SongGuitar } from '../../src/lib/guitar/types';
import { DB_NAME, DB_VERSION, commitReanalysis, getSong, saveSong, swapWithOther } from '../../src/lib/storage/db';
import { KEPT_KEYS, songFromReanalysis, withAnalysisOf } from '../../src/lib/songs';
import { sanitizeGuitarData, activePart, hasGuitarPart } from '../../src/lib/guitar/sanitize';
import { scaleSongTempo } from '../../src/lib/sheet/retime';
import { useStudio } from '../../src/state/studioStore';

// the Studio store schedules its saves with window.setTimeout
vi.stubGlobal('window', { setTimeout: (f: () => void, ms: number) => setTimeout(f, ms), clearTimeout: (t: number) => clearTimeout(t) });

const guitar = (): SongGuitar => ({
  v: 1,
  parts: [
    {
      v: 1,
      id: 'p1',
      name: 'Guitar',
      tuning: [64, 59, 55, 50, 45, 40],
      capo: 0,
      source: { kind: 'transcribed', input: 'guitar', model: 'high', modelId: 'm' },
      estimated: true,
      notes: [
        { id: 1, midi: 52, start: 0.5, dur: 0.4, vel: 0.8, string: 4, fret: 2, finger: 2 },
        { id: 2, midi: 55, start: 1, dur: 0.5, vel: 0.7, string: 3, fret: 0 },
      ],
      createdAt: 5,
    },
  ],
});

let n = 0;
const song = (id: string, extra: Partial<Song> = {}): Song =>
  ({
    id,
    title: 'Practice piece',
    createdAt: 1,
    updatedAt: ++n,
    duration: 4,
    source: { kind: 'midi', fileName: 'piece.mid' },
    tempo: { bpm: 120, beats: [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5], beatsPerBar: 4, downbeatIndex: 0, confidence: 1, source: 'midi', qpm: 120 },
    transcription: { method: 'midi-file', estimated: false, warnings: [] },
    base: [{ id: 1, midi: 60, start: 0.5, dur: 0.4, vel: 0.7, hand: 'R' }],
    basePedal: [],
    arrangements: {
      easy: { notes: [{ id: 2, midi: 60, start: 0.5, dur: 0.4, vel: 0.7, hand: 'R' }], pedal: [], edited: false, generatedAt: 1 },
      medium: { notes: [{ id: 3, midi: 60, start: 0.5, dur: 0.4, vel: 0.7, hand: 'R' }], pedal: [], edited: false, generatedAt: 1 },
      hard: { notes: [{ id: 4, midi: 60, start: 0.5, dur: 0.4, vel: 0.7, hand: 'R' }], pedal: [], edited: false, generatedAt: 1 },
    },
    hasAudio: false,
    hasPosteriors: false,
    ...extra,
  }) as Song;

describe('storage', () => {
  it('keeps the database name and version (a guitar part needs no new store)', () => {
    expect(DB_NAME).toBe('pianovision');
    expect(DB_VERSION).toBe(3);
  });

  it('stores and reads a song without a guitar part exactly as before (no guitar field appears)', async () => {
    const s = song('g-none');
    await saveSong(s);
    const back = await getSong('g-none');
    expect(back).toEqual(s);
    expect('guitar' in back!).toBe(false);
  });

  it('round-trips a song with a guitar part', async () => {
    const s = song('g-one', { guitar: guitar() });
    await saveSong(s);
    expect((await getSong('g-one'))!.guitar).toEqual(guitar());
  });

  it('an older app version that loads and saves the whole song keeps the guitar part', async () => {
    await saveSong(song('g-old', { guitar: guitar() }));
    // what an older version does: read the record and put it back with its own change
    const db = await openDB(DB_NAME, DB_VERSION);
    const rec = await db.get('songs', 'g-old');
    await db.put('songs', { ...rec, title: 'Renamed by an older version', updatedAt: 99 });
    db.close();
    const back = await getSong('g-old');
    expect(back!.title).toBe('Renamed by an older version');
    expect(back!.guitar).toEqual(guitar());
  });

  it('a damaged guitar field never stops the song from opening; a part it cannot read is not shown', async () => {
    const db = await openDB(DB_NAME, DB_VERSION);
    await db.put('songs', { ...song('g-bad'), guitar: { v: 1, parts: [{ id: 'x', notes: 'nope' }] } });
    await db.put('songs', { ...song('g-bad2'), guitar: 'garbage' });
    db.close();
    const back = await getSong('g-bad');
    expect(back!.arrangements.hard.notes).toHaveLength(1);
    expect(hasGuitarPart(back)).toBe(false);
    const back2 = await getSong('g-bad2');
    expect('guitar' in back2!).toBe(false);
    expect(back2!.arrangements.hard.notes).toHaveLength(1);
  });

  it('Analyze again keeps the guitar part, and switching versions keeps it too', async () => {
    const old = song('g-re', { guitar: guitar(), source: { kind: 'audio', fileName: 'a.wav' }, transcription: { method: 'basic-pitch', estimated: true, warnings: [] }, hasAudio: true });
    await saveSong(old);
    expect(KEPT_KEYS).toContain('guitar');
    const next = songFromReanalysis(
      old,
      {
        notes: [{ id: 9, midi: 64, start: 0, dur: 1, vel: 0.5, hand: 'R' }],
        tempo: old.tempo,
        duration: 4,
        info: { method: 'basic-pitch', estimated: true, warnings: [] },
      },
      1000,
    );
    expect(next.guitar).toEqual(guitar());
    expect(await commitReanalysis(next, undefined)).toBe('ok');
    expect((await getSong('g-re'))!.guitar).toEqual(guitar());
    const swapped = await swapWithOther('g-re', withAnalysisOf);
    expect(swapped!.guitar).toEqual(guitar());
  });
});

describe('save paths', () => {
  it('setting the tempo of a song moves the guitar notes with the piano notes', () => {
    const s = song('g-tempo', { guitar: guitar() });
    const { patch } = scaleSongTempo(s, 60, 'q');
    // 120 → 60 quarter notes per minute: every time doubles
    expect(patch.guitar!.parts[0].notes.map((x) => [x.start, x.dur])).toEqual([
      [1, 0.8],
      [2, 1],
    ]);
    expect(patch.arrangements.hard.notes[0].start).toBe(1);
  });

  it('a song without a guitar part gets no guitar field from a tempo change', () => {
    const { patch } = scaleSongTempo(song('g-tempo2'), 60, 'q');
    expect('guitar' in patch).toBe(false);
  });

  it('a guitar edit is one undo step, and undo of a piano edit leaves the guitar part alone', () => {
    const st = useStudio.getState();
    st.openSong(song('g-undo', { guitar: guitar() }));
    useStudio.getState().editSong((s) => ({ guitar: { ...s.guitar!, parts: [{ ...s.guitar!.parts[0], notes: s.guitar!.parts[0].notes.slice(1), edited: true }] } }));
    expect(useStudio.getState().song!.guitar!.parts[0].notes).toHaveLength(1);
    useStudio.getState().edit((notes) => notes.map((x) => ({ ...x, midi: 62 })));
    useStudio.getState().undo();
    expect(useStudio.getState().song!.guitar!.parts[0].notes).toHaveLength(1);
    useStudio.getState().undo();
    expect(useStudio.getState().song!.guitar).toEqual(guitar());
    // a song without a guitar part: undo never adds the field
    useStudio.getState().openSong(song('g-undo2'));
    useStudio.getState().edit((notes) => notes.map((x) => ({ ...x, midi: 62 })));
    useStudio.getState().undo();
    expect('guitar' in useStudio.getState().song!).toBe(false);
  });
});

describe('sanitizeGuitarData', () => {
  it('keeps valid data unchanged', () => {
    expect(sanitizeGuitarData(guitar())).toEqual(guitar());
  });
  it('drops bad notes, fixes bad fields and keeps good ones', () => {
    const g = guitar() as unknown as { parts: Record<string, unknown>[] };
    g.parts[0].notes = [
      ...(g.parts[0].notes as unknown[]),
      { id: 3, midi: 60, start: 1, dur: 0.2, vel: 0.5, string: 9, fret: 1 },
      { id: 4, midi: 60, start: -1, dur: 0.2, vel: 0.5, string: 2, fret: 1 },
      { id: 5, midi: 60, start: 2, dur: 0.2, vel: 7, string: 2, fret: 1, finger: 9 },
    ];
    g.parts[0].capo = 99;
    g.parts[0].tuning = 'x';
    const out = sanitizeGuitarData(g)!;
    expect(out.parts[0].notes.map((x) => x.id)).toEqual([1, 2, 5]);
    expect(out.parts[0].notes[2]).toEqual({ id: 5, midi: 60, start: 2, dur: 0.2, vel: 1, string: 2, fret: 1 });
    expect(out.parts[0].capo).toBe(0);
    expect(out.parts[0].tuning).toEqual([64, 59, 55, 50, 45, 40]);
  });
  it('returns null without anything to keep, and the active part falls back to the first', () => {
    expect(sanitizeGuitarData(null)).toBeNull();
    expect(sanitizeGuitarData({ parts: [] })).toBeNull();
    const g = { ...guitar(), active: 'gone' };
    expect(sanitizeGuitarData(g)!.active).toBeUndefined();
    expect(activePart(sanitizeGuitarData(g)!)!.id).toBe('p1');
  });

  it('renumbers duplicate note ids and trusts string + fret over a wrong pitch', () => {
    const g = guitar() as unknown as { parts: { notes: Record<string, unknown>[] }[] };
    g.parts[0].notes[1] = { ...g.parts[0].notes[1], id: 1, midi: 99 };
    const out = sanitizeGuitarData(g)!.parts[0].notes;
    expect(new Set(out.map((n) => n.id)).size).toBe(2);
    expect(out[1].midi).toBe(55); // G string, open
  });
});

describe('forward compatibility (data from a newer version of the app)', () => {
  const future = () =>
    ({
      v: 1,
      takes: [{ id: 't1', name: 'Take 1' }],
      mix: { song: 0.8 },
      parts: [
        { ...guitar().parts[0], arrangements: { easy: [1, 2] }, notes: guitar().parts[0].notes.map((n) => ({ ...n, tech: { slide: { to: 7 } } })) },
        { v: 2, id: 'p2', name: 'Bass', source: { kind: 'tab', format: 'gp' }, lanes: [[1, 2, 3]], notes: 'packed' },
        { v: 1, id: 'p3', name: 'Lead', source: { kind: 'take', takeId: 't1' }, notes: [] },
      ],
      active: 'p2',
    }) as unknown as SongGuitar;

  it('keeps parts, fields and values it does not understand, and shows only what it does', () => {
    const out = sanitizeGuitarData(future()) as unknown as Record<string, unknown> & SongGuitar;
    expect(out.takes).toEqual(future().takes as unknown);
    expect(out.mix).toEqual({ song: 0.8 });
    expect(out.active).toBe('p2');
    expect(out.parts[1]).toEqual(future().parts[1]);
    expect(out.parts[2]).toEqual(future().parts[2]);
    expect((out.parts[0] as unknown as { arrangements: unknown }).arrangements).toEqual({ easy: [1, 2] });
    expect((out.parts[0].notes[0] as unknown as { tech: unknown }).tech).toEqual({ slide: { to: 7 } });
    // the newer parts are not shown: the view falls back to the part this version can show
    expect(activePart(out)!.id).toBe('p1');
    // a newer layout of the whole field is kept as it is and shows nothing
    const v2 = { v: 2, tracks: [{ id: 'x' }] } as unknown as SongGuitar;
    expect(sanitizeGuitarData(v2)).toEqual(v2);
    expect(activePart(sanitizeGuitarData(v2)!)).toBeNull();
  });

  it('a song with newer guitar data survives load, a guitar edit and save with those fields byte for byte', async () => {
    const db = await openDB(DB_NAME, DB_VERSION);
    await db.put('songs', { ...song('g-future'), guitar: future() });
    db.close();
    const loaded = (await getSong('g-future'))!;
    useStudio.getState().openSong(loaded);
    // an edit of the part this version shows (move the first note's id-1 note to another string)
    useStudio.getState().editSong((s) => ({
      guitar: { ...s.guitar!, parts: s.guitar!.parts.map((p) => (p.id === 'p1' ? { ...p, notes: p.notes.map((n) => (n.id === 1 ? { ...n, string: 5, fret: 7 } : n)) } : p)) },
    }));
    await saveSong(useStudio.getState().song!);
    const raw = await (await openDB(DB_NAME, DB_VERSION)).get('songs', 'g-future');
    const keep = (g: Record<string, unknown>) => JSON.stringify({ takes: g.takes, mix: g.mix, active: g.active, p2: (g.parts as unknown[])[1], p3: (g.parts as unknown[])[2] });
    expect(keep(raw.guitar)).toBe(keep(future() as unknown as Record<string, unknown>));
    expect(raw.guitar.parts[0].arrangements).toEqual({ easy: [1, 2] });
    expect(raw.guitar.parts[0].notes[0].tech).toEqual({ slide: { to: 7 } });
    expect(raw.guitar.parts[0].notes[0].string).toBe(5);
  });
});
