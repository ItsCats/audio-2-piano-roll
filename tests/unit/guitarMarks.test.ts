/**
 * How tab notes are played: hammer-ons, pull-offs, slides, taps, vibrato and bends. Read off a video's tab
 * (video/marks.ts, video/notes.ts), out of tab files (Guitar Pro, MusicXML), written back to MusicXML, and what
 * happens to a mark when its note is moved (playing.ts).
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { addMessages, setLang } from '../../src/i18n';
import { keyOf } from '../../src/i18n/format';
import * as at from '@coderline/alphatab/core';
import { noteBefore, playedAs, reachedFrom, vibratoCents } from '../../src/lib/guitar/playing';
import { KINDS, findMarks, giveMarks, isSlide, runsOf, standsAlone, type Kind, type Run, type RunMarks } from '../../src/lib/guitar/video/marks';
import { HEAD } from '../../src/lib/guitar/video/strip';
import { MUTED, type ReadNumber } from '../../src/lib/guitar/video/digits';
import { notesFromTab } from '../../src/lib/guitar/video/notes';
import { soundOfTab, type NoteSound } from '../../src/lib/guitar/video/sound';
import { STANDARD } from '../../src/lib/guitar/video/match';
import { columnsOf } from '../../src/lib/guitar/video/join';
import { readGuitarPro } from '../../src/lib/guitar/guitarPro';
import { guitarPartsFromScore } from '../../src/lib/guitar/importTab';
import { guitarTabMusicXml } from '../../src/lib/guitar/tabMusicXml';
import { readScoreFile } from '../../src/lib/score';
import { sanitizeGuitarData } from '../../src/lib/guitar/sanitize';
import { captionOf, describeNow } from '../../src/lib/render/guitar/cleanTab';
import type { GuitarNote, GuitarPart } from '../../src/lib/guitar/types';

const note = (id: number, start: number, string: number, fret: number, more: Partial<GuitarNote> = {}): GuitarNote => ({ id, midi: STANDARD[string - 1] + fret, start, dur: 0.3, vel: 0.8, string, fret, ...more });

describe('a mark belongs to the note before', () => {
  const four = note(1, 0, 3, 4);
  it('a hammer-on goes up, a pull-off goes down, a slide either way', () => {
    const notes = [four, note(2, 0.3, 3, 6, { from: 'hammer' }), note(3, 0.6, 3, 4, { from: 'pull' }), note(4, 0.9, 3, 9, { from: 'slide' }), note(5, 1.2, 3, 7, { from: 'slide' })];
    expect([...reachedFrom(notes)].map(([id, r]) => [id, r.how, r.before?.id])).toEqual([[2, 'hammer', 1], [3, 'pull', 2], [4, 'slide', 3], [5, 'slide', 4]]);
  });
  it('is not there when the notes no longer fit', () => {
    const hammered = note(2, 0.3, 3, 6, { from: 'hammer' });
    // moved to another string; the fret before is now higher; too long ago; nothing before
    expect(reachedFrom([four, { ...hammered, string: 4, fret: 11 }]).size).toBe(0);
    expect(reachedFrom([{ ...four, fret: 8 }, hammered]).size).toBe(0);
    expect(reachedFrom([four, { ...hammered, start: 2 }]).size).toBe(0);
    expect(reachedFrom([hammered]).size).toBe(0);
    // a tap needs no note before
    expect(reachedFrom([note(9, 1, 2, 12, { from: 'tap' })]).get(9)).toEqual({ how: 'tap', before: null });
  });
  it('changing it by hand: the note before must be there, and "picked" is picked', () => {
    const b = note(2, 0.3, 3, 6, { from: 'hammer', how: { legato: true, env: [0, -3] } });
    expect(noteBefore([four, b], b)?.id).toBe(1);
    expect(noteBefore([b], b)).toBeNull();
    expect(noteBefore([four, { ...b, start: 3 }], { ...b, start: 3 })).toBeNull();
    expect(playedAs(b, null)).toEqual(note(2, 0.3, 3, 6, { how: { env: [0, -3] } }));
    expect(playedAs(playedAs(b, null), 'slide').from).toBe('slide');
  });
  it('says it in words', () => {
    const b = note(2, 0.3, 3, 6, { from: 'hammer', vibrato: true });
    expect(describeNow([b], undefined, reachedFrom([four, b]))).toBe('G string, fret 6, hammer-on, with vibrato');
    expect(describeNow([b], undefined, reachedFrom([b]))).toBe('G string, fret 6, with vibrato');
  });
  it('says it in the language of the site', () => {
    const b = note(2, 0.3, 3, 6, { from: 'hammer', bend: { amount: 2, at: 0.1, release: 0.2 }, vibrato: true });
    const de = Object.fromEntries(['app', 'engine'].flatMap((p) => Object.entries(JSON.parse(readFileSync(`src/i18n/locales/de/${p}.json`, 'utf8')) as Record<string, string>)));
    setLang('de');
    addMessages({ m: Object.fromEntries(Object.entries(de).map(([k, v]) => [keyOf(k), v])), p: [] });
    const now = captionOf({ start: 0, end: 1, notes: [b] }, null, undefined, reachedFrom([four, b]));
    const open = describeNow([note(3, 1, 6, 0)]);
    setLang('en');
    expect(now).toBe('Jetzt: G-Saite, Bund 6, Hammer-on, Bending (Ganzton) und zurück, mit Vibrato');
    expect(open).toBe('Leere tiefe E-Saite');
  });
  it('vibrato starts after a moment and only bends up', () => {
    const c = vibratoCents(1, 1 / 40);
    expect(c.slice(0, 6).every((x) => x === 0)).toBe(true);
    expect(Math.min(...c)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...c)).toBeGreaterThan(20);
  });
});

/** marks found on a strip: [row (negative: over the tab, else the string), kind, from x, to x] */
function found(strings: number, list: [number, Kind, number, number][]): Record<Kind, Run[]>[] {
  const rows = Array.from({ length: HEAD + strings }, () => Object.fromEntries(KINDS.map((k) => [k, []])) as unknown as Record<Kind, Run[]>);
  for (const [row, k, a, b] of list) rows[HEAD + row][k].push({ a, b, p: 0.9 });
  return rows;
}
const num = (string: number, x: number, fret: number, tied = false): ReadNumber => ({ string, x, fret, sure: 0.98, tied });
const said = (n: ReadNumber) => `${n.fret}${n.tied ? ' tied' : ''}${n.from ? ` ${n.from}` : ''}${n.bend ? ` bend ${n.bend.amount ?? '?'}${n.bend.release ? ' release' : ''}` : ''}${n.vibrato ? ' vibrato' : ''}`;

describe('giving marks to numbers', () => {
  it('bows and slide lines join the two numbers they run between', () => {
    const n = [num(2, 100, 4), num(2, 140, 6), num(2, 180, 4), num(2, 230, 7), num(3, 160, 5)];
    expect(giveMarks(n, found(6, [[2, 'slur', 104, 136], [2, 'slur', 144, 176], [2, 'slide_up', 192, 218]])).map(said)).toEqual(['4', '6 slur', '4 slur', '7 slide', '5']);
  });
  it('one bow over three numbers joins them all; a short bow to nothing joins none', () => {
    const n = [num(1, 100, 12), num(1, 130, 14), num(1, 160, 15), num(1, 300, 12)];
    expect(giveMarks(n, found(6, [[1, 'slur', 96, 164], [1, 'slur', 170, 210]])).map(said)).toEqual(['12', '14 slur', '15 slur', '12']);
  });
  it('a bow between equal frets is a tie', () => {
    expect(giveMarks([num(2, 100, 4), num(2, 160, 4)], found(6, [[2, 'slur', 108, 152]])).map(said)).toEqual(['4', '4 tied']);
  });
  it('letters over the tab go to the pair under them', () => {
    const n = [num(1, 100, 14), num(1, 140, 16), num(4, 200, 3), num(1, 260, 14)];
    // "sl." with no line; "H" over nothing that fits; "T" over a number
    expect(giveMarks(n, found(6, [[-1, 's', 114, 126], [-2, 's', 115, 125], [-1, 'h', 400, 408], [-1, 't', 256, 264]])).map(said)).toEqual(['14', '16 slide', '3', '14 tap']);
  });
  it('a letter decides between a bow and a line, and is read one way', () => {
    const n = [num(1, 100, 14), num(1, 140, 12), num(1, 300, 14), num(1, 340, 16)];
    // "P" over a doubtful line; a "T" that looks a little like an "s", over the first of two joined ones
    const m = found(6, [[1, 'slur', 108, 132], [1, 'slide_up', 112, 128], [-1, 'p', 114, 126], [-1, 't', 296, 304], [1, 'slur', 306, 334]]);
    m[HEAD - 1].s.push({ a: 296, b: 304, p: 0.6 });
    expect(giveMarks(n, m).map(said)).toEqual(['14', '12 slur', '14 tap', '16 slur']);
  });
  it('bends: how far from the label, and back down', () => {
    const n = [num(1, 100, 14), num(1, 200, 14), num(0, 300, 19), num(0, 380, 19, true), num(2, 460, 7)];
    const m = found(6, [[1, 'bend', 112, 160], [-2, 'full', 152, 168], [1, 'bend', 212, 232], [0, 'bend', 312, 332], [-3, 'half', 324, 340], [0, 'release', 332, 362], [2, 'bend', 466, 482]]);
    // (the second 19 is the first one let down again: not a note of its own)
    expect(giveMarks(n, m).map(said)).toEqual(['14 bend 2', '14 bend ?', '19 bend 1 release', '7 bend ?']);
  });
  it('a bow after the next number is not the bend coming back down', () => {
    const n = [num(1, 300, 14), num(1, 384, 14), num(1, 418, 12)];
    expect(giveMarks(n, found(6, [[1, 'bend', 312, 372], [1, 'release', 392, 408], [1, 'slur', 394, 410]])).map(said)).toEqual(['14 bend ?', '14', '12 slur']);
  });
  it('text tab: 7b9r7 is one note', () => {
    const n = [num(2, 100, 7), num(2, 130, 9), num(2, 160, 7), num(2, 220, 5)];
    expect(giveMarks(n, found(6, [[2, 'b', 112, 120], [2, 'r', 142, 150]])).map(said)).toEqual(['7 bend 2 release', '5']);
  });
  it('text tab: 5h7 is two notes, also when the h looks a little like a b', () => {
    const m = found(6, [[2, 'h', 112, 120]]);
    m[HEAD + 2].b.push({ a: 112, b: 120, p: 0.6 });
    expect(giveMarks([num(2, 100, 5), num(2, 130, 7)], m).map(said)).toEqual(['5', '7 slur']);
  });
  it('something like a letter in a wide gap is none', () => {
    expect(giveMarks([num(2, 100, 5), num(2, 190, 7)], found(6, [[2, 'p', 114, 122]])).map(said)).toEqual(['5', '7']);
  });
  it('vibrato: a wave over the tab where it begins, or right after a number', () => {
    const n = [num(2, 100, 7), num(1, 100, 8), num(3, 180, 5), num(3, 300, 5)];
    expect(giveMarks(n, found(6, [[-2, 'wave', 98, 170], [-3, 'wave', 98, 168], [3, 'wave', 188, 230]])).map(said)).toEqual(['7 vibrato', '8 vibrato', '5 vibrato', '5']);
  });
  it('a muted string is not joined to anything', () => {
    expect(giveMarks([num(2, 100, MUTED), num(2, 140, 6)], found(6, [[2, 'slur', 104, 136]])).map(said)).toEqual([String(MUTED), '6']);
  });
  it('runs: a missing column in the middle does not cut one', () => {
    expect(runsOf(Float32Array.from([0, 0.9, 0.9, 0.1, 0.9, 0, 0, 0.8])).map((r) => [r.a, r.b])).toEqual([[4, 20]]);
  });
  it('a letter inside a word is no mark, a letter on its own is', () => {
    const w = 400;
    const band = new Float32Array(64 * w);
    // letters 10 px wide, 3 px apart: a word from 40 to 141, one alone at 300
    for (const x0 of [40, 53, 66, 79, 92, 105, 118, 131, 300]) for (let y = 26; y < 38; y++) for (let x = x0; x < x0 + 10; x++) band[y * w + x] = 3;
    expect(standsAlone(band, w, { a: 80, b: 88, p: 0.9 })).toBe(false);
    expect(standsAlone(band, w, { a: 300, b: 308, p: 0.9 })).toBe(true);
  });
  it('a slide line slants; a flat bit of string between two numbers does not', () => {
    const w = 100;
    const flat = new Float32Array(64 * w);
    const line = new Float32Array(64 * w);
    for (let x = 40; x < 60; x++)
      for (let d = 0; d < 2; d++) {
        flat[(31 + d) * w + x] = 3;
        line[(36 - Math.floor((x - 40) / 2) + d) * w + x] = 3;
      }
    const r = { a: 40, b: 60, p: 0.8 };
    expect([isSlide(flat, w, r, 1), isSlide(line, w, r, 1), isSlide(line, w, r, -1)]).toEqual([false, true, false]);
    // dark on light too
    expect(isSlide(line.map((v) => -v), w, r, 1)).toBe(true);
    // hardly room to see it, but very sure
    expect(isSlide(flat, w, { ...r, p: 0.95 }, 1)).toBe(true);
  });
  it('a long strip is read in overlapping parts', async () => {
    const w = 2600;
    const data = new Uint8Array(w * 260);
    // a bright bar on string 3's row from 900 to 1000
    for (let y = 174; y < 186; y++) for (let x = 900; x < 1000; x++) data[y * w + x] = 255;
    const run: RunMarks = async (x, n, width) => {
      const c = width / 4;
      const out = new Float32Array(n * KINDS.length * c).fill(-9);
      for (let i = 0; i < n; i++) for (let j = 0; j < c; j++) if (x[(i * 64 + 32) * width + j * 4 + 2] > 0.8) out[i * KINDS.length * c + j] = 9;
      return out;
    };
    const m = await findMarks({ w, h: 260, data }, 6, run);
    const s = m[HEAD + 3].slur;
    expect(s).toHaveLength(1);
    expect(s[0].a).toBeGreaterThanOrEqual(892);
    expect(s[0].b).toBeLessThanOrEqual(1008);
  });
});

describe('from the video to notes', () => {
  const numbers: ReadNumber[] = [num(2, 0, 4), { ...num(2, 40, 6), from: 'slur' }, { ...num(2, 80, 4), from: 'slur' }, { ...num(1, 120, 7), vibrato: true }, { ...num(1, 160, 9), from: 'slide' }, { ...num(2, 200, 7), bend: {} }, num(1, 200, 5), { ...num(2, 240, 7), bend: { amount: 1, release: true } }, num(2, 280, 5)];
  const fit = { columns: columnsOf(numbers, 0, 9), times: [1, 1.2, 1.4, 2, 2.5, 3, 3.5, 4.2], heard: Array<number>(8).fill(1), open: STANDARD };
  const out = notesFromTab(fit, [[0, 9]], [], 9).notes;
  const get = (t: number, s: number) => out.find((n) => n.start === t && n.string === s)!;
  it('a bow is a hammer-on going up and a pull-off going down; the note before lasts until it', () => {
    expect([get(1, 3).from, get(1.2, 3).from, get(1.4, 3).from, get(2.5, 2).from]).toEqual([undefined, 'hammer', 'pull', 'slide']);
    expect(get(1, 3).dur).toBeCloseTo(0.2, 3);
    expect(get(2, 2).vibrato).toBe(true);
    expect([...reachedFrom(out.map((n, id) => ({ ...n, id }))).values()].map((r) => r.how)).toEqual(['hammer', 'pull', 'slide']);
  });
  it('a bend goes as far as written, else up to the note picked with it, else as heard', () => {
    // 7 on the G string under 5 on the B string: a unison bend, two half steps
    expect(get(3, 3).bend?.amount).toBe(2);
    expect(get(3.5, 3).bend).toMatchObject({ amount: 1 });
    expect(get(3.5, 3).bend!.release!).toBeGreaterThan(get(3.5, 3).bend!.at);
    const sound: (NoteSound | null)[][] = fit.columns.map((c) => c.notes.map(() => null));
    sound[0][0] = { onset: 1.02, how: { db: -3, offset: 1.19, env: [0] }, bend: { amount: 1, at: 0.05 } };
    const one = notesFromTab({ ...fit, columns: fit.columns.map((c, i) => (i ? c : { ...c, notes: [{ ...c.notes[0], bend: {} }] })), sound }, [[0, 9]], [], 9).notes[0];
    expect([one.start, one.bend]).toEqual([1.02, { amount: 1, at: 0.05 }]);
  });
  it('the measured pitch is played only when the whole bend is in it', () => {
    const bent = (cents: number[], release?: true) => {
      const columns = columnsOf([{ ...num(1, 0, 7), bend: { amount: 2, ...(release ? { release } : {}) } }], 0, 9);
      const sound: (NoteSound | null)[][] = [[{ onset: 1, how: { db: -3, offset: 1.5, env: [], cents } }]];
      return notesFromTab({ columns, times: [1], heard: [1], open: STANDARD, sound }, [[0, 9]], [], 9).notes[0];
    };
    const up = Array.from({ length: 20 }, (_, i) => Math.min(200, i * 25));
    expect(bent(up).how?.cents).toEqual(up);
    // cut off half way, or never let down again though the tab says so
    expect(bent(up.slice(0, 6)).how?.cents).toBeUndefined();
    expect(bent(up, true).how?.cents).toBeUndefined();
    expect(bent(up, true).bend).toMatchObject({ amount: 2 });
    expect(bent([...up.slice(0, 12), 150, 100, 50, 20, 0, 0, 0, 0], true).how?.cents).toHaveLength(20);
  });
  it('every note is measured in the sound, held-over and muted ones aside', () => {
    const columns = columnsOf([num(2, 0, 4), num(2, 40, 4, true), num(3, 80, MUTED), num(2, 120, 6)], 0, 9);
    const seen: number[] = [];
    const s = soundOfTab(
      { columns, times: [1, 2, 3, 4], heard: [1, 1, 1, 1], open: STANDARD },
      { model: [{ pitch: 59, onset: 1.05 }], measure: (l) => l.map((n) => (seen.push(n.pitch), { db: -6, offset: n.onset + 0.4, env: [] })), bend: () => null, duration: 9 },
    );
    expect(seen).toEqual([59, 61]);
    expect(s.map((c) => c[0]?.onset ?? null)).toEqual([1.05, null, null, 4]);
    expect(s[0][0]?.matched).toBe(true);
  });
});

describe('tab files', () => {
  const read = async (tex: string) => {
    const score = at.importer.ScoreLoader.loadAlphaTex(`\\title "marks" \\tempo 120 . \\track "G" \\staff {tabs} . ${tex} |`);
    const parsed = await readGuitarPro('m.gp', new at.exporter.Gp7Exporter().export(score, new at.Settings()));
    return guitarPartsFromScore(parsed.guitar!, parsed.format)[0];
  };
  it('Guitar Pro: hammer-on, pull-off, slide, vibrato, bend', async () => {
    const p = await read(':8 5.3{h} 7.3{h} 5.3 5.2{sl} 9.2 7.3{v} 7.3{b (0 4)} 7.3{b (0 4 0)}');
    expect(p.notes.map((n) => n.from ?? null)).toEqual([null, 'hammer', 'pull', null, 'slide', null, null, null]);
    expect(p.notes[5].vibrato).toBe(true);
    expect(p.notes[6].bend?.amount).toBe(2);
    expect(p.notes[6].bend?.release).toBeUndefined();
    expect(p.notes[7].bend?.release).toBeGreaterThan(0);
  });
  it('MusicXML: written out and read back the same', () => {
    const notes = [note(1, 0, 3, 4), note(2, 0.5, 3, 6, { from: 'hammer' }), note(3, 1, 3, 4, { from: 'pull' }), note(4, 1.5, 3, 9, { from: 'slide', vibrato: true }), note(5, 2, 2, 12, { from: 'tap' }), note(6, 2.5, 2, 5, { bend: { amount: 2, at: 0.1, release: 0.3 }, dur: 0.5 })].map((n) => ({ ...n, dur: 0.5 }));
    const part: GuitarPart = { v: 1, id: 'p', name: 'Guitar', tuning: [...STANDARD], capo: 0, source: { kind: 'tab-file', format: 'gp' }, estimated: false, notes, createdAt: 0 };
    const beats = Array.from({ length: 9 }, (_, i) => i * 0.5);
    const xml = guitarTabMusicXml({ tempo: { bpm: 120, beats, beatsPerBar: 4, downbeatIndex: 0, confidence: 1, source: 'manual' }, duration: 4 } as never, part, { title: 'marks', date: '2026-01-01' });
    expect(xml).toContain('<hammer-on type="start">H</hammer-on>');
    expect(xml).toContain('<slide type="stop" line-type="solid"/>');
    const back = guitarPartsFromScore(readScoreFile('m.musicxml', new TextEncoder().encode(xml)).guitar!, 'musicxml')[0];
    expect(back.notes.map((n) => [n.string, n.fret, n.from ?? null, n.vibrato ?? false, n.bend?.amount ?? 0, n.bend?.release !== undefined])).toEqual(notes.map((n) => [n.string, n.fret, n.from ?? null, n.vibrato ?? false, n.bend?.amount ?? 0, n.bend?.release !== undefined]));
  });
  it('stored songs: an unknown mark is dropped, a known one stays', () => {
    const part = { v: 1, id: 'p', name: 'G', tuning: [...STANDARD], capo: 0, source: { kind: 'tab-file', format: 'gp' }, estimated: false, createdAt: 0, notes: [note(1, 0, 3, 4, { from: 'wiggle' as never, vibrato: 1 as never }), note(2, 1, 3, 6, { from: 'hammer', vibrato: true })] };
    const out = sanitizeGuitarData({ v: 1, parts: [part] })!.parts[0].notes;
    expect([out[0].from, out[0].vibrato, out[1].from, out[1].vibrato]).toEqual([undefined, undefined, 'hammer', true]);
  });
});
