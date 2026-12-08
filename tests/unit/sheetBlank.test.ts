/** "Write music": a blank written song's sheet (meter, key, tempo, bars, pickup) and its empty exports. */
import { describe, expect, it } from 'vitest';
import { newWrittenSong, blankQpm, blankTempoUnit, tempoWord, type BlankSongOptions } from '../../src/lib/sheet/blank';
import { buildSheet, toMusicXml } from '../../src/lib/sheet';
import { exportMidi } from '../../src/lib/music/midi';
import { generateAllArrangements } from '../../src/lib/music/difficulty';
import { summarize } from '../../src/lib/storage/db';
import { validSheet, sanitizeSheetData } from '../../src/lib/sheet/sanitize';
import { songToSharePayload } from '../../src/lib/share/payload';
import { keyFromSignature } from '../../src/lib/music/keySignature';
import { easyMediumFromHard, refreshWrittenLevels } from '../../src/lib/songs';
import { DIV } from '../../src/lib/sheet/types';

const blank = (o: Partial<BlankSongOptions> = {}) => newWrittenSong({ title: 'My first piece', beatsPerBar: 4, beatUnit: 4, fifths: 0, mode: 'major', tempo: 100, ...o });

describe('newWrittenSong', () => {
  it('4/4, C major, 16 bars at quarter = 100: an exact, empty, written song', () => {
    const s = blank();
    expect(s.title).toBe('My first piece');
    expect(s.artist).toBeUndefined();
    expect(s.source).toEqual({ kind: 'score', written: true });
    expect(s.transcription).toMatchObject({ method: 'score-file', estimated: false });
    expect(s.tempo).toMatchObject({ source: 'midi', from: 'set', qpm: 100, bpm: 100, beatsPerBar: 4, beatUnit: 4, downbeatIndex: 0 });
    expect(s.base).toEqual([]);
    for (const d of ['easy', 'medium', 'hard'] as const) expect(s.arrangements[d].notes).toEqual([]);
    expect(s.duration).toBeCloseTo(16 * 4 * 0.6, 9);
    const sc = buildSheet(s, 'hard');
    expect(sc.measureCount).toBe(16);
    expect(sc.time.pickup).toBe(0);
    expect(sc.time.measureLenAt(0)).toBe(4 * DIV);
    expect([sc.time.beatsPerBar, sc.time.beatUnit]).toEqual([4, 4]);
    expect([sc.fifths, sc.mode]).toEqual([0, 'major']);
    expect(sc.tempoMarks[0]).toMatchObject({ measure: 0, bpm: 100, qpm: 100 });
    expect(sc.time.posToTime(sc.time.measureStart(16))).toBeCloseTo(s.duration, 9);
    // a written song reads as valid sheet data (storage keeps it)
    expect(validSheet(s.sheet)).toEqual(s.sheet);
  });

  it('3/4 in E♭ major at 90, a composer', () => {
    const s = blank({ beatsPerBar: 3, fifths: -3, tempo: 90, bars: 8, composer: ' A. Student ' });
    expect(s.artist).toBe('A. Student');
    expect(s.key).toMatchObject({ name: 'E♭ major', fifths: -3, mode: 'major' });
    const sc = buildSheet(s, 'hard');
    expect(sc.measureCount).toBe(8);
    expect(sc.time.measureLenAt(0)).toBe(36);
    expect([sc.time.beatsPerBar, sc.time.beatUnit]).toEqual([3, 4]);
    expect([sc.fifths, sc.mode]).toEqual([-3, 'major']);
    expect(sc.tempoMarks[0]).toMatchObject({ bpm: 90, qpm: 90 });
    expect(s.duration).toBeCloseTo(8 * 3 * (60 / 90), 9);
  });

  it('6/8: the tempo counts dotted quarters', () => {
    expect(blankTempoUnit(6, 8)).toBe('q.');
    expect(blankQpm(60, 6, 8)).toBe(90);
    const s = blank({ beatsPerBar: 6, beatUnit: 8, tempo: 60, bars: 4 });
    expect(s.tempo).toMatchObject({ beatsPerBar: 6, beatUnit: 8, qpm: 90, bpm: 180 });
    const sc = buildSheet(s, 'hard');
    expect(sc.time.compound).toBe(true);
    expect(sc.measureCount).toBe(4);
    expect(sc.time.measureLenAt(0)).toBe(36);
    expect(sc.tempoMarks[0]).toMatchObject({ bpm: 60, qpm: 90 });
    // a bar of 6/8 at dotted quarter = 60 lasts 2 s
    expect(s.duration).toBeCloseTo(8, 9);
    const xml = toMusicXml(sc, { title: 'x' });
    expect(xml).toContain('<beats>6</beats><beat-type>8</beat-type>');
    expect(xml).toMatch(/<beat-unit>quarter<\/beat-unit><beat-unit-dot\/><per-minute>60<\/per-minute>/);
  });

  it('2/2: the tempo counts half notes', () => {
    expect(blankTempoUnit(2, 2)).toBe('h');
    const s = blank({ beatsPerBar: 2, beatUnit: 2, tempo: 60, bars: 4 });
    expect(s.tempo).toMatchObject({ beatUnit: 2, qpm: 120, bpm: 60 });
    const sc = buildSheet(s, 'hard');
    expect(sc.measureCount).toBe(4);
    expect(sc.time.measureLenAt(0)).toBe(48);
    expect(sc.tempoMarks[0]).toMatchObject({ bpm: 60, qpm: 120 });
    expect(s.duration).toBeCloseTo(8, 9);
    expect(toMusicXml(sc, { title: 'x' })).toMatch(/<beat-unit>half<\/beat-unit><per-minute>60<\/per-minute>/);
  });

  it('a pickup is an implicit short first bar before the full bars', () => {
    const s = blank({ pickup: 1, bars: 8 });
    const sc = buildSheet(s, 'hard');
    expect(sc.measureCount).toBe(9);
    expect(sc.time.pickup).toBe(12);
    expect(sc.time.measureLenAt(0)).toBe(12);
    expect(sc.time.measureLenAt(1)).toBe(48);
    expect(sc.time.measureStart(1)).toBe(12);
    expect(s.duration).toBeCloseTo((1 + 8 * 4) * 0.6, 9);
    const xml = toMusicXml(sc, { title: 'x' });
    expect(xml).toContain('<measure number="0" implicit="yes">');
    // 3/4 with a two-beat pickup; never a full bar or more
    const t = buildSheet(blank({ beatsPerBar: 3, pickup: 2, bars: 4 }), 'hard');
    expect([t.time.pickup, t.measureCount]).toEqual([24, 5]);
    expect(buildSheet(blank({ beatsPerBar: 3, pickup: 5, bars: 4 }), 'hard').time.pickup).toBe(24);
  });

  it('minor keys and keys with many flats or sharps', () => {
    const a = buildSheet(blank({ fifths: 0, mode: 'minor' }), 'hard');
    expect([a.fifths, a.mode, a.minorTonic]).toEqual([0, 'minor', 9]);
    const d = blank({ fifths: -1, mode: 'minor' });
    expect(d.key).toMatchObject({ name: 'D minor', tonic: 2 });
    expect(buildSheet(d, 'hard')).toMatchObject({ fifths: -1, mode: 'minor', minorTonic: 2 });
    expect(buildSheet(blank({ fifths: -7 }), 'hard').fifths).toBe(-7);
    expect(keyFromSignature(-7, 'major').name).toBe('C♭ major');
    expect(keyFromSignature(7, 'major').name).toBe('C♯ major');
    expect(keyFromSignature(-6, 'minor').name).toBe('E♭ minor');
    expect(keyFromSignature(7, 'minor').name).toBe('A♯ minor');
    expect(buildSheet(blank({ fifths: 6, mode: 'minor' }), 'hard')).toMatchObject({ fifths: 6, mode: 'minor' });
  });

  it('tempo words and limits', () => {
    expect(tempoWord(100)).toBe('Moderato');
    expect(tempoWord(60)).toBe('Adagio');
    expect(tempoWord(140)).toBe('Allegro');
    expect(blank({ tempo: 1000 }).tempo.qpm).toBe(300);
    expect(blank({ tempo: 5 }).tempo.qpm).toBe(30);
    expect(blank({ title: '  ' }).title).toBe('Untitled');
  });
});

describe('an empty written song works everywhere', () => {
  it('MusicXML (rests only), MIDI, levels, library summary, share data, storage', () => {
    const s = blank({ bars: 2 });
    const xml = toMusicXml(buildSheet(s, 'hard'), { title: s.title });
    expect((xml.match(/<rest measure="yes"\/>/g) ?? []).length).toBe(4);
    expect(xml).not.toContain('<pitch>');
    const mid = exportMidi([], [], s.tempo, s.title);
    expect(mid.length).toBeGreaterThan(20);
    const all = generateAllArrangements([], [], s.tempo, s.duration, { handsFromScore: true });
    expect(all.easy.notes).toEqual([]);
    expect(summarize(s)).toMatchObject({ noteCount: 0, bpm: 100, keyName: 'C major' });
    for (const d of ['easy', 'medium'] as const) expect(buildSheet(easyMediumFromHard(s), d).measureCount).toBe(2);
    expect(refreshWrittenLevels(s)).toBeNull();
    const p = songToSharePayload(s, 'hard');
    expect(p.sheet).toEqual(s.sheet);
    const copy = sanitizeSheetData(JSON.parse(JSON.stringify(s)));
    expect(copy.sheet).toEqual(s.sheet);
    expect(copy.source.written).toBe(true);
  });

});
