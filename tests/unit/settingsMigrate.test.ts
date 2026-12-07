import { describe, expect, it } from 'vitest';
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
