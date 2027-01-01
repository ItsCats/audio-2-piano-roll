import { describe, expect, it } from 'vitest';
import { DEFAULT_VISUAL, applyTheme } from '../../src/lib/render/settings';
import { DEFAULT_AUDIO_SETTINGS } from '../../src/lib/audio/types';
import { migrateSettings } from '../../src/state/settingsStore';

describe('settings migration (default level → Hard)', () => {
  it('moves the old default, Medium, to Hard', () => {
    expect(migrateSettings({ defaultDifficulty: 'medium', backendUrl: 'x' }, 1)).toEqual({ defaultDifficulty: 'hard', backendUrl: 'x' });
    expect(migrateSettings({ defaultDifficulty: 'medium' }, 0)).toEqual({ defaultDifficulty: 'hard' });
  });
  it('keeps Easy and Hard, and leaves current-version settings alone', () => {
    expect(migrateSettings({ defaultDifficulty: 'easy' }, 1)).toEqual({ defaultDifficulty: 'easy' });
    expect(migrateSettings({ defaultDifficulty: 'hard' }, 1)).toEqual({ defaultDifficulty: 'hard' });
    expect(migrateSettings({ defaultDifficulty: 'medium' }, 3)).toEqual({ defaultDifficulty: 'medium' });
  });
  it('copes with missing or broken saved data', () => {
    expect(migrateSettings(undefined, 1)).toEqual({ defaultDifficulty: 'hard' });
    expect(migrateSettings(null, 1)).toEqual({ defaultDifficulty: 'hard' });
  });
});

describe('settings migration (default sound → Soft Piano)', () => {
  const grand = { presetId: 'concert-grand', reverbType: 'hall', reverbMix: 0.22, volume: 0.7 };
  it('moves the untouched old default, Concert Grand with its hall reverb, to Soft Piano', () => {
    expect(migrateSettings({ defaultDifficulty: 'hard', audio: grand }, 2)).toEqual({ defaultDifficulty: 'hard', audio: { ...grand, presetId: 'soft', reverbMix: 0.3 } });
  });
  it('keeps a sound picked on purpose, a changed reverb, and current-version settings', () => {
    const upright = { ...grand, presetId: 'upright' };
    expect(migrateSettings({ defaultDifficulty: 'hard', audio: upright }, 2)).toEqual({ defaultDifficulty: 'hard', audio: upright });
    const room = { ...grand, reverbType: 'room' };
    expect(migrateSettings({ defaultDifficulty: 'hard', audio: room }, 2)).toEqual({ defaultDifficulty: 'hard', audio: room });
    expect(migrateSettings({ defaultDifficulty: 'hard', audio: grand }, 3)).toEqual({ defaultDifficulty: 'hard', audio: grand });
  });
  it('moves the old 60 FPS export default to 30 once', () => {
    const ex = { resolution: 1080, fps: 60, format: 'mp4' };
    expect(migrateSettings({ defaultDifficulty: 'hard', exportSettings: ex }, 3)).toEqual({ defaultDifficulty: 'hard', exportSettings: { ...ex, fps: 30 } });
    // 60 picked again after the change stays
    expect(migrateSettings({ defaultDifficulty: 'hard', exportSettings: ex }, 4)).toEqual({ defaultDifficulty: 'hard', exportSettings: ex });
  });
});

describe('settings migration (no theme has a falling glow)', () => {
  const blue = { ...DEFAULT_VISUAL, fallingGlow: 0.35 };
  const move = (visual: unknown, version = 4) => (migrateSettings({ defaultDifficulty: 'hard', visual }, version) as { visual: unknown }).visual;
  it('turns the old default glow off once', () => {
    expect(move(blue)).toEqual({ ...blue, fallingGlow: 0 });
    expect(move(blue, 6)).toEqual(blue); // set to 35% again after the change: kept
  });
  it('the other themes’ too, saved with their old glow; a glow set by hand stays', () => {
    const aurora = applyTheme(DEFAULT_VISUAL, 'aurora');
    const blossom = applyTheme(DEFAULT_VISUAL, 'blossom');
    for (const v of [4, 5]) {
      expect(move({ ...aurora, fallingGlow: 0.35 }, v)).toEqual(aurora);
      expect(move({ ...blossom, fallingGlow: 0.7 }, v)).toEqual(blossom);
    }
    expect(move({ ...aurora, fallingGlow: 0.7 }, 5)).toEqual({ ...aurora, fallingGlow: 0.7 });
    expect(move({ ...blue, fallingGlow: 0.6 })).toEqual({ ...blue, fallingGlow: 0.6 });
  });

  it('switches the key and pedal noises off once, and keeps them on for whoever switches them on again', () => {
    const audio = { presetId: 'upright', mechanicalNoise: true, volume: 0.5 };
    expect(migrateSettings({ defaultDifficulty: 'hard', audio }, 6)).toEqual({ defaultDifficulty: 'hard', audio: { ...audio, mechanicalNoise: false } });
    expect(migrateSettings({ defaultDifficulty: 'hard', audio }, 7)).toEqual({ defaultDifficulty: 'hard', audio });
    expect(DEFAULT_AUDIO_SETTINGS.mechanicalNoise).toBe(false);
  });
});

describe('settings migration (note names follow the language)', () => {
  const look = (style: string) => ({ ...DEFAULT_VISUAL, labels: { ...DEFAULT_VISUAL.labels, style, size: 20 } });
  const move = (visual: unknown, version: number) => (migrateSettings({ defaultDifficulty: 'hard', visual }, version) as { visual: unknown }).visual;
  it('saved letters were the old default: they move once, the rest of the labels stays', () => {
    expect(move(look('letter'), 7)).toEqual(look('auto'));
    expect(move(look('letter'), 8)).toEqual(look('letter')); // picked after the change
  });
  it('every other style was picked and is kept; settings without labels too', () => {
    for (const style of ['letter-octave', 'solfege', 'number', 'custom', 'none']) expect(move(look(style), 7)).toEqual(look(style));
    expect(migrateSettings({ defaultDifficulty: 'hard' }, 7)).toEqual({ defaultDifficulty: 'hard' });
    expect(move({ noteWidth: 1 }, 7)).toEqual({ noteWidth: 1 });
  });
});
