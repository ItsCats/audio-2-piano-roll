/**
 * The guitar import's pieces that need no browser: the remembered Import choices (in the existing
 * 'piano2vision-import-prefs' key), resuming an interrupted guitar import after a crash, the model's
 * notes as guitar notes, the song a guitar import makes, the Guitar view's words and neck window, and the Guitar
 * view's own preferences.
 */
import { describe, expect, it } from 'vitest';
import { guitarPlan, guitarResume, parsePrefs, stageLabel } from '../../src/state/importStore';
import { notesFromModel, separationPlan, songFromGuitar } from '../../src/lib/guitar/importGuitar';
import { longReason } from '../../src/lib/separation';
import { describeNow, neckWindow } from '../../src/lib/render/guitar/cleanTab';
import { parseGuitarPrefs, DEFAULT_GUITAR_PREFS } from '../../src/state/guitarUi';
import { decodeParams, DEFAULT_PARAMS } from '../../src/lib/guitar/transcribe/decode';
import { GUITAR_MODELS, GUITAR_MODEL_SLOTS, guitarModelEstimate, guitarModelId } from '../../src/lib/guitar/transcribe/slots';
import type { GuitarNote } from '../../src/lib/guitar/types';

describe('import prefs', () => {
  it('keeps the Guitar choices and drops bad values; older records have none', () => {
    expect(parsePrefs(JSON.stringify({ separate: {}, guitar: { on: true, input: 'mix', model: 'high' } })).guitar).toEqual({ on: true, input: 'mix', model: 'high' });
    expect(parsePrefs(JSON.stringify({ separate: {}, guitar: { on: 'yes', input: 'x', model: 3 } })).guitar).toEqual({ on: false, input: 'guitar', model: 'normal' });
    expect('guitar' in parsePrefs(JSON.stringify({ separate: { piano: true } }))).toBe(false);
  });
});

describe('guitar import plan and resume', () => {
  it('a full song is separated first', () => {
    expect(guitarPlan('mix')).toContain('separating');
    expect(guitarPlan('guitar')).not.toContain('separating');
    expect(stageLabel({ guitar: { input: 'guitar', slot: 'normal' } }, 'analyzing')).toBe('Finding the guitar notes');
    expect(stageLabel({}, 'analyzing')).toBe('Detecting notes');
  });
  it('runs again as started, more lightly after a crash', () => {
    expect(guitarResume({ id: 'a', guitar: { input: 'mix', slot: 'high' } }, undefined)).toEqual({ input: 'mix', slot: 'high' });
    expect(guitarResume({ id: 'a', guitar: { input: 'mix', slot: 'high' } }, { phase: 'separating', slot: 'high' })).toEqual({ input: 'guitar', slot: 'high' });
    expect(guitarResume({ id: 'a', guitar: { input: 'mix', slot: 'high' } }, { phase: 'model', slot: 'high' })).toEqual({ input: 'mix', slot: 'normal' });
  });
});

describe('model notes → song', () => {
  const raw = [
    { onset: 1.0, offset: 1.5, string: 2, fret: 5, pitch: 64, score: 0.9 },
    { onset: 0.5, offset: 0.51, string: 6, fret: 0, pitch: 40, score: 0.3 },
  ];
  it('sorted, ids from 1, a minimum length, confidence kept', () => {
    const notes = notesFromModel(raw);
    expect(notes.map((n) => [n.id, n.midi, n.string, n.fret])).toEqual([
      [1, 40, 6, 0],
      [2, 64, 2, 5],
    ]);
    expect(notes[0].dur).toBeGreaterThanOrEqual(0.03);
    expect(notes[0].conf).toBe(0.3);
    expect(notes[1].finger).toBe(1);
  });
  it('the song has piano notes, an existing method value, no automatic pedal, and the guitar part', () => {
    const song = songFromGuitar(
      { notes: notesFromModel(raw), duration: 3, modelId: 'm', input: 'mix', warnings: ['w'], ms: 10, modelMs: 5 },
      { title: 'Riff', source: { kind: 'audio', fileName: 'riff.wav' }, slot: 'high' },
    );
    expect(song.transcription.method).toBe('basic-pitch');
    expect(song.transcription.estimated).toBe(true);
    expect(song.transcription.backend).toBeUndefined();
    expect(song.autoPedal).toBe(false);
    expect(song.arrangements.hard.notes.length).toBe(2);
    expect(song.guitar!.parts[0].source).toEqual({ kind: 'transcribed', input: 'mix-other', model: 'high', modelId: 'm' });
  });
});

describe('model settings', () => {
  it("a model's .json values go over Guitab's defaults; others are ignored", () => {
    expect(decodeParams({ onset: 0.65, legato: 6, bogus: 1, frame: 'x' })).toEqual({ ...DEFAULT_PARAMS, onset: 0.65, legato: 6 });
    expect(decodeParams(undefined)).toEqual(DEFAULT_PARAMS);
  });
  it('every option points at a shipped model, with its size', () => {
    for (const slot of ['normal', 'high'] as const) {
      const m = GUITAR_MODELS[GUITAR_MODEL_SLOTS[slot]];
      expect(m).toBeDefined();
      expect(m.parts.length).toBeGreaterThan(0);
      expect(m.tabClasses).toBe(m.frets + 1);
      expect(guitarModelEstimate(slot, 1, false).downloadMB).toBe(Math.round(m.bytes / 1e6));
    }
  });
  it('a full song at High accuracy has its own model; a guitar alone and Normal keep theirs', () => {
    expect(guitarModelId('high', true)).toBe('guitar-song');
    expect([guitarModelId('high'), guitarModelId('normal'), guitarModelId('normal', true)]).toEqual(['guitar-high', 'guitar-normal', 'guitar-normal']);
    const [song, high] = [GUITAR_MODELS['guitar-song'], GUITAR_MODELS['guitar-high']];
    // the settings its final test used
    expect(song.decoding).toEqual({ ...high.decoding, onset: 0.55 });
    expect(song.rescue).toEqual(high.rescue);
    expect(guitarModelEstimate('high', 1, false, true).downloadMB).toBe(23);
  });
});

describe('Guitar view words and the guitar beside the tab', () => {
  const n = (string: number, fret: number, extra: Partial<GuitarNote> = {}): GuitarNote => ({ id: 1, midi: 0, start: 0, dur: 0.5, vel: 1, string, fret, ...extra });
  it('says the string and the fret', () => {
    expect(describeNow([n(3, 5, { finger: 3 })])).toBe('G string, fret 5');
    expect(describeNow([n(1, 0)])).toBe('open high E string');
    // several strings: low to high, with their frets
    expect(describeNow([n(3, 0), n(5, 3), n(4, 2)])).toBe('A 3 · D 2 · G 0');
    expect(describeNow([])).toBe('');
  });
  it('the neck shows the frets in play, from the nut when they fit', () => {
    expect(neckWindow([0, 2, 3, 5], 9)).toEqual({ lo: 0, hi: 9 });
    expect(neckWindow([12, 14, 15], 9)).toEqual({ lo: 10, hi: 19 });
    expect(neckWindow([17, 19, 22], 9)).toEqual({ lo: 15, hi: 24 });
    // kept still while the notes stay inside it; back to the nut when they fit there again
    expect(neckWindow([13], 9, { lo: 10, hi: 19 })).toEqual({ lo: 10, hi: 19 });
    expect(neckWindow([3], 9, { lo: 10, hi: 19 })).toEqual({ lo: 0, hi: 9 });
  });
});

describe('Guitar view prefs', () => {
  it('defaults and clamps', () => {
    expect(parseGuitarPrefs(null)).toEqual(DEFAULT_GUITAR_PREFS);
    expect(parseGuitarPrefs('{"zoom": 9, "volume": -1, "lowOnTop": true}')).toEqual({ ...DEFAULT_GUITAR_PREFS, zoom: 1.8, volume: 0, lowOnTop: true });
    expect(parseGuitarPrefs('not json')).toEqual(DEFAULT_GUITAR_PREFS);
    // the look and what plays: older records have neither; anything unknown is the default
    expect(DEFAULT_GUITAR_PREFS).toMatchObject({ look: 'neck', source: 'original' });
    expect(parseGuitarPrefs('{"look": "tab", "source": "both"}')).toMatchObject({ look: 'tab', source: 'both' });
    expect(parseGuitarPrefs('{"source": "track"}').source).toBe('track');
    expect(parseGuitarPrefs('{"look": "3d", "source": 7}')).toMatchObject({ look: 'neck', source: 'original' });
  });
});

describe('review fixes', () => {
  it('the fret confidence is the note’s confidence (the "check this note" cue)', () => {
    const notes = notesFromModel([{ onset: 0, offset: 0.5, string: 2, fret: 5, pitch: 64, score: 0.95, fretConf: 0.31 }]);
    expect(notes[0].conf).toBe(0.31);
  });

  it('a full song longer than the browser separation limit uses the whole recording, with the piano’s words', () => {
    expect(separationPlan(300, { ok: true, maxSeconds: 600 })).toEqual({ separate: true });
    const long = separationPlan(700, { ok: true, maxSeconds: 600 });
    expect(long.separate).toBe(false);
    expect(long.warning!.startsWith(longReason(700))).toBe(true);
    expect(separationPlan(60, { ok: false, maxSeconds: 600, reason: 'no WebAssembly' }).separate).toBe(false);
  });

});
