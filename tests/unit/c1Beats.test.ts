import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { c1Tempo } from '../../src/lib/music/c1Beats';
import type { TempoInfo } from '../../src/lib/music/types';

/**
 * The band cover model's beat outputs on 4 band test clips and one sung mix (cropped to 25-45 s, rounded to 3
 * decimals), with what the training kit's Python decode (c1beats.py decode + tempo_info) makes of them. Made by
 * the scratch script beat_fixtures.py; the clips are benchmark songs, never training data.
 */
interface Case {
  name: string;
  duration: number;
  beat: number[];
  downbeat: number[];
  tempo: TempoInfo | null;
}
const CASES = JSON.parse(readFileSync(new URL('./__golden__/c1-beats.json', import.meta.url), 'utf8')) as Case[];

describe('c1Tempo (band cover model beats -> TempoInfo)', () => {
  it('has fixtures with and without a tempo', () => {
    expect(CASES.filter((c) => c.tempo).length).toBeGreaterThanOrEqual(4);
    expect(CASES.some((c) => !c.tempo)).toBe(true);
  });

  for (const c of CASES) {
    it(`matches the Python decode: ${c.name}`, () => {
      const t = c1Tempo(Float32Array.from(c.beat), Float32Array.from(c.downbeat), c.duration);
      if (!c.tempo) {
        expect(t).toBeNull();
        return;
      }
      expect(t).not.toBeNull();
      expect(t!.beats.length).toBe(c.tempo.beats.length);
      t!.beats.forEach((b, i) => expect(b).toBeCloseTo(c.tempo!.beats[i], 3));
      expect(t!.bpm).toBeCloseTo(c.tempo.bpm, 1);
      expect(t!.beatsPerBar).toBe(c.tempo.beatsPerBar);
      expect(t!.downbeatIndex).toBe(c.tempo.downbeatIndex);
      expect(t!.source).toBe('estimated');
    });
  }

  it('gives no tempo when the model hears fewer than 8 beats', () => {
    const n = 600;
    const beat = new Float32Array(n);
    beat[100] = 1;
    beat[400] = 1;
    expect(c1Tempo(beat, new Float32Array(n), (n - 1) / 100)).toBeNull();
  });
});
