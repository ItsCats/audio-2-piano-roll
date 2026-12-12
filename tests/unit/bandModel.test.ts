import { describe, expect, it } from 'vitest';
import { BAND_LEFT_HAND_VELOCITY, COVER_MODEL_FAILED, EXTRACTION_PRESETS, bandDetail, bandNotes, coverDetail, coverSongNotes } from '../../src/lib/transcription/pipeline';
import { analysisLabel, presetOfInfo, sameAsLast } from '../../src/lib/transcription/analysisSummary';
import { BAND_MODEL, COVER_MODEL, MODELS, PIANO_MODELS } from '../../src/lib/pianoSpecialist/models';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import type { Note, TranscriptionInfo } from '../../src/lib/music/types';

const note = (id: number, midi: number, start: number, dur: number, vel: number, hand: Note['hand'], role?: Note['role']): Note => ({
  id,
  midi,
  start,
  dur,
  vel,
  hand,
  ...(role ? { role } : {}),
});

const bandInfo = (extra: Partial<TranscriptionInfo> = {}): TranscriptionInfo => ({
  method: 'basic-pitch',
  estimated: true,
  params: EXTRACTION_PRESETS.mix,
  backend: 'wasm',
  warnings: [],
  bandModel: { v: 1, status: 'ok' },
  ...extra,
});

describe('"Full song" with the band model', () => {
  it('ships the band model next to the piano models', () => {
    expect(MODELS.band).toBe(BAND_MODEL);
    expect(MODELS.normal).toBe(PIANO_MODELS.normal);
    expect(BAND_MODEL.path).toBe('models/piano-student/piano-band.fp16.onnx');
    expect(BAND_MODEL.cachePrefix).not.toBe(PIANO_MODELS.normal.cachePrefix);
  });

  it('ships the band cover model with its notes, license and cache rule', () => {
    expect(MODELS.cover).toBe(COVER_MODEL);
    expect(COVER_MODEL.path).toBe('models/c1/band-cover.fp16.onnx');
    expect(COVER_MODEL.cachePrefix).not.toBe(BAND_MODEL.cachePrefix);
    const root = path.resolve(__dirname, '../..');
    const file = path.join(root, 'public', COVER_MODEL.path);
    if (fs.existsSync(file)) {
      const buf = fs.readFileSync(file);
      expect(buf.length).toBe(COVER_MODEL.bytes);
      expect(createHash('sha256').update(buf).digest('hex')).toBe(COVER_MODEL.sha256);
    }
    const readme = fs.readFileSync(path.join(root, 'public/models/c1/README.md'), 'utf8');
    for (const x of ['Slakh2100', 'CC BY 4.0', 'POP909', 'MIT']) expect(readme).toContain(x);
    expect(fs.readFileSync(path.join(root, 'public/models/c1/LICENSE'), 'utf8')).toContain('licensed under the Creative');
    expect(fs.readFileSync(path.join(root, 'netlify.toml'), 'utf8')).toContain('for = "/models/c1/*.onnx"');
    // the notes at the model's own threshold
    expect(COVER_MODEL.thresholds?.onsetThreshold).toBe(0.3);
  });

  it('says what the band cover model is doing, and why it fell back', () => {
    expect(coverDetail({ stage: 'loading-model', loaded: 2e6, total: 6e6 })).toBe('Downloading the band model, once (2 of 6 MB)');
    expect(coverDetail({ stage: 'analyzing', done: 0, segments: 3 })).toBe('Arranging the band for piano (part 1 of 3)');
    expect(coverDetail({ stage: 'analyzing' })).toBe('Arranging the band for piano');
    expect(COVER_MODEL_FAILED).toMatch(/earlier band model method/);
  });

  it('band cover model: the sung line goes on top and every note keeps its loudness', () => {
    const model = [note(1, 40, 0, 1, 0.8, 'L'), note(2, 64, 0, 1, 0.7, 'R'), note(3, 43, 1, 1, 0.5, 'L')];
    const melody = [note(10, 76, 0, 0.5, 0.9, 'R', 'melody')];
    const out = coverSongNotes(model, melody, 2);
    expect(out.filter((n) => n.role === 'melody').map((n) => n.midi)).toEqual([76]);
    for (const n of out.filter((x) => x.role !== 'melody')) {
      const src = model.find((b) => b.midi === n.midi && Math.abs(b.start - n.start) < 1e-6);
      if (src) expect(n.vel).toBe(src.vel);
    }
  });

  it('puts the sung line on top and plays the left hand softer', () => {
    const band = [note(1, 40, 0, 1, 0.8, 'L'), note(2, 64, 0, 1, 0.7, 'R'), note(3, 43, 1, 1, 0.5, 'L')];
    const melody = [note(10, 76, 0, 0.5, 0.9, 'R', 'melody'), note(11, 74, 0.5, 0.5, 0.9, 'R', 'melody')];
    const out = bandNotes(band, melody, 2);
    const mel = out.filter((n) => n.role === 'melody');
    expect(mel.map((n) => n.midi)).toEqual([76, 74]);
    expect(mel.every((n) => n.hand === 'R' && n.vel === 0.9)).toBe(true);
    const left = out.filter((n) => n.hand === 'L');
    expect(left.length).toBeGreaterThan(0);
    for (const n of left) {
      const src = band.find((b) => b.midi === n.midi && Math.abs(b.start - n.start) < 1e-6)!;
      expect(n.vel).toBeCloseTo(src.vel * BAND_LEFT_HAND_VELOCITY, 3);
    }
    for (const n of out.filter((x) => x.hand === 'R' && x.role !== 'melody')) {
      const src = band.find((b) => b.midi === n.midi && Math.abs(b.start - n.start) < 1e-6);
      if (src) expect(n.vel).toBe(src.vel);
    }
  });

  it('without singing keeps every band note', () => {
    const band = [note(1, 40, 0, 1, 0.8, 'L'), note(2, 64, 0, 1, 0.7, 'R'), note(3, 67, 1, 1, 0.6, 'R')];
    const out = bandNotes(band, [], 2);
    expect(out.map((n) => n.midi).sort()).toEqual([40, 64, 67]);
  });

  it('says what it is doing', () => {
    expect(bandDetail({ stage: 'loading-model', loaded: 2e6, total: 6e6 })).toBe('Downloading the band model, once (2 of 6 MB)');
    expect(bandDetail({ stage: 'loading-model', loaded: 6e6, total: 6e6 })).toBe('Loading the band model');
    expect(bandDetail({ stage: 'analyzing', done: 1, segments: 4 })).toBe('Listening to the band (part 2 of 4)');
    expect(bandDetail({ stage: 'analyzing' })).toBe('Listening to the band');
  });

  it('labels the song and compares it with "Analyze again"', () => {
    const info = bandInfo({ separation: { engine: 'scnet-browser', vocals: true, ms: 1 } });
    expect(presetOfInfo(info)).toBe('mix');
    expect(analysisLabel(info)).toBe('Full song · vocals & drums separated · band model');
    const choice = { presetId: 'mix' as const, separate: true, transcriber: 'basic-pitch' as const, pianoBlend: false };
    expect(sameAsLast(info, { ...choice, bandModel: true })).toBe(true);
    expect(sameAsLast(info, { ...choice, bandModel: false })).toBe(false);
    expect(sameAsLast(bandInfo({ bandModel: undefined, separation: { engine: 'scnet-browser', vocals: true, ms: 1 } }), choice)).toBe(true);
  });

  it('the fast split: its own label, and "Analyze again" with the other Splitter is a new analysis', () => {
    const fast = bandInfo({ separation: { engine: 'spleeter-browser', vocals: true, ms: 1 } });
    expect(analysisLabel(fast)).toBe('Full song · singing separated (fast) · band model');
    const choice = { presetId: 'mix' as const, separate: true, transcriber: 'basic-pitch' as const, pianoBlend: false, bandModel: true };
    expect(sameAsLast(fast, { ...choice, fastSplit: true })).toBe(true);
    expect(sameAsLast(fast, choice)).toBe(false);
    const best = bandInfo({ separation: { engine: 'scnet-browser', vocals: true, ms: 1 } });
    expect(sameAsLast(best, { ...choice, fastSplit: true })).toBe(false);
    // not separated: the Splitter does not matter
    expect(sameAsLast(bandInfo(), { ...choice, separate: false, fastSplit: true })).toBe(true);
  });
});
