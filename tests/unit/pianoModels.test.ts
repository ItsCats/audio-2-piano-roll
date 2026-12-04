/**
 * The three piano solo models (src/lib/pianoSpecialist/models.ts): the shipped files match their
 * records, the small ones are recommended everywhere, and the labels / hints name the right one.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  PIANO_MODELS,
  PIANO_MODEL_IDS,
  asPianoModelId,
  estimateSecondsPerMinute,
  pianoModelMemoryMB,
  pianoSpecialistSupport,
} from '../../src/lib/pianoSpecialist';
import { specialistMemoryMB } from '../../src/lib/pianoSpecialist/protocol';
import { analysisLabel, choiceOf, sameAsLast } from '../../src/lib/transcription/analysisSummary';
import { perMinuteText, pianoModelHint } from '../../src/components/import/PianoModelOption';
import type { TranscriptionInfo } from '../../src/lib/music/types';

const iphone = { ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1', maxTouchPoints: 5 };
const desktop = { ua: 'Mozilla/5.0 (X11; Linux x86_64) Chrome/140', maxTouchPoints: 0, deviceMemory: 16 };
const env = { worker: true, simd: true };

describe('piano solo models', () => {
  it('the small models in public/ are the files their records name', () => {
    for (const id of ['fast', 'normal'] as const) {
      const m = PIANO_MODELS[id];
      expect(m.parts).toBeUndefined();
      const data = readFileSync(path.join(__dirname, '../../public', m.path));
      expect(data.length).toBe(m.bytes);
      expect(createHash('sha256').update(data).digest('hex')).toBe(m.sha256);
      // under Netlify's 10 MB per file, one file each
      expect(m.bytes).toBeLessThan(10_000_000);
    }
    // each keeps its own cache: a new version of one never drops another
    expect(new Set(PIANO_MODEL_IDS.map((id) => PIANO_MODELS[id].cachePrefix)).size).toBe(3);
    expect(PIANO_MODELS.high.cachePrefix).toBe('piano2vision-piano-specialist-');
  });

  it('stored values map to a model (Normal unless it is one of the three)', () => {
    expect(asPianoModelId('fast')).toBe('fast');
    expect(asPianoModelId('high')).toBe('high');
    expect(asPianoModelId(undefined)).toBe('normal');
    expect(asPianoModelId('huge')).toBe('normal');
  });

  it('the small models are faster, lighter and recommended on phones; High accuracy keeps its phone warning', () => {
    for (const threads of [1, 3]) {
      expect(estimateSecondsPerMinute(threads, false, 'fast')).toBeLessThan(estimateSecondsPerMinute(threads, false, 'normal'));
      expect(estimateSecondsPerMinute(threads, false, 'normal')).toBeLessThan(estimateSecondsPerMinute(threads, false, 'high'));
    }
    expect(estimateSecondsPerMinute(3)).toBe(estimateSecondsPerMinute(3, false, 'high'));
    expect(pianoModelMemoryMB('high', 600)).toBe(specialistMemoryMB(600));
    expect(pianoModelMemoryMB('normal', 600)).toBeLessThan(pianoModelMemoryMB('high', 600) * 0.6);
    expect(pianoModelMemoryMB('fast', 600)).toBeLessThanOrEqual(pianoModelMemoryMB('normal', 600));
    const phoneHigh = pianoSpecialistSupport(iphone, 1, env, 'high');
    expect(phoneHigh).toMatchObject({ available: true, recommended: false, phone: true });
    for (const id of ['fast', 'normal'] as const) {
      const s = pianoSpecialistSupport(iphone, 1, env, id);
      expect(s).toMatchObject({ available: true, recommended: true, phone: true });
      expect(s.warnAboveSeconds).toBeUndefined();
    }
    expect(pianoSpecialistSupport(desktop, 3, env, 'fast').downloadMB).toBe(2.6);
    expect(pianoSpecialistSupport(desktop, 3, env, 'normal').downloadMB).toBe(6.1);
    expect(pianoSpecialistSupport(desktop, 3, env, 'high').downloadMB).toBe(41);
    // no WebAssembly SIMD: none of them
    expect(pianoSpecialistSupport(desktop, 3, { worker: true, simd: false }, 'fast').available).toBe(false);
  });

  it('the picker’s hint names the trade-off, the time here and the download', () => {
    expect(perMinuteText(7)).toBe('about 5 seconds');
    expect(perMinuteText(38)).toBe('about 40 seconds');
    expect(perMinuteText(97)).toBe('about 1½ minutes');
    expect(pianoModelHint('fast', { downloadMB: 2.6, estSecondsPerMinute: 4 })).toBe(
      'Quickest, for a fast look. Gets about 94% of notes right on our piano test pieces. Takes about 5 seconds per minute of song on this device; downloads 2.6 MB the first time.',
    );
    expect(pianoModelHint('normal', { downloadMB: 6.1, estSecondsPerMinute: 9 })).toMatch(/^Good for most songs: gets about 96% of notes right/);
    expect(pianoModelHint('high', { downloadMB: 41, estSecondsPerMinute: 38 })).toBe(
      'The most accurate (about 98% of notes right), but slower: about 40 seconds per minute of song on this device. Uses more memory; downloads 41 MB the first time.',
    );
  });

  it('a song says which piano model found its notes ("Analyze again", the version card)', () => {
    const info = (extra: Partial<TranscriptionInfo> = {}) =>
      ({ method: 'piano-specialist', estimated: true, backend: 'wasm', warnings: [], ...extra }) as unknown as TranscriptionInfo;
    expect(analysisLabel(info())).toBe('Piano solo · High accuracy piano model');
    expect(analysisLabel(info({ pianoModel: 'normal' }))).toBe('Piano solo · Normal piano model');
    expect(analysisLabel(info({ pianoModel: 'fast' }))).toBe('Piano solo · Fast piano model');
    expect(choiceOf(info()).pianoModel).toBe('high');
    // the same piano model again is "the same as last time"; another one is not
    const choice = { presetId: 'piano' as const, separate: false, transcriber: 'piano-specialist' as const, pianoBlend: false };
    expect(sameAsLast(info({ pianoModel: 'normal' }), { ...choice, pianoModel: 'normal' })).toBe(true);
    expect(sameAsLast(info({ pianoModel: 'normal' }), { ...choice, pianoModel: 'fast' })).toBe(false);
    expect(sameAsLast(info(), choice)).toBe(true);
    expect(sameAsLast(info(), { ...choice, pianoModel: 'normal' })).toBe(false);
  });
});
