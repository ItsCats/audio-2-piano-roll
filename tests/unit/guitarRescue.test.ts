/**
 * The pitch rescue (src/lib/guitar/transcribe/rescue.ts) against the Python it was ported from (the day-12
 * training kit's pab12.rescue_notes): the same synthetic probabilities and normal notes give the same added
 * notes (start and end frame, string, fret, pitch) for three settings, including peaks blocked by a nearby
 * or sounding note, strings already in use, an exact tie between two strings, and a peak on the last frames.
 * Also: settings from the manifest, the stitching of the pitch outputs, and the pipeline using them only
 * for a model that has them.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { rescueNotes, rescueSettings, pitchPeaks } from '../../src/lib/guitar/transcribe/rescue';
import { FPS, predict, roundHalfEven } from '../../src/lib/guitar/transcribe/decode';

const fx = JSON.parse(readFileSync('tests/unit/__golden__/guitar-rescue.json', 'utf8'));
const f32 = (b64: string) => {
  const buf = Buffer.from(b64, 'base64');
  return new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4);
};
const probs = { tab: f32(fx.tab), pitchOnset: f32(fx.pitch_onset), pitchFrame: f32(fx.pitch_frame), frames: fx.frames, classes: fx.classes, bins: fx.bins };

describe('pitch rescue: the same notes as the Python original', () => {
  for (const [name, c] of Object.entries(fx.cases as Record<string, { settings: object; added: { t: number; end: number; string: number; fret: number; pitch: number }[] }>)) {
    it(`settings "${name}" (${c.added.length} notes added)`, () => {
      const got = rescueNotes(fx.base, probs, c.settings).map((n) => ({ t: roundHalfEven(n.onset * FPS), end: roundHalfEven(n.offset * FPS), string: n.string, fret: n.fret, pitch: n.pitch }));
      expect(got).toEqual(c.added);
    });
  }
  it('every added note is playable where it is placed and marked as rescued', () => {
    const added = rescueNotes(fx.base, probs, {});
    const open = [64, 59, 55, 50, 45, 40];
    for (const n of added) {
      expect(n.rescued).toBe(true);
      expect(open[n.string - 1] + n.fret).toBe(n.pitch);
      expect(n.offset).toBeGreaterThan(n.onset);
    }
  });
});

describe('pitch rescue settings and stitching', () => {
  it('reads the settings from the manifest, none without them', () => {
    expect(rescueSettings(undefined)).toBeNull();
    const s = rescueSettings({ thr: 0.9, min_pitch: 55, block: 'sounding', place: 'free_first', near_frames: 3, fret_frames: 4, frame_thr: 0.5, junk: 1 })!;
    expect(s).toMatchObject({ thr: 0.9, min_pitch: 55, block: 'sounding', place: 'free_first', near_frames: 3, fret_frames: 4, frame_thr: 0.5, min_frames: 3, max_frames: 430, pitch_lo: 40 });
    expect(rescueSettings({ thr: 7, block: 'x' })).toMatchObject({ thr: 1, block: 'onset' });
  });

  it('peaks: local maxima at or above the threshold, never the last frame', () => {
    const pon = new Float32Array([0.1, 0.9, 0.2, 0.95]); // 4 frames × 1 bin
    expect(pitchPeaks(pon, 4, 1, 0.5)).toEqual([[1, 0, pon[1]]]);
  });

  it('the pitch outputs are stitched over windows like the tab, and absent for a model without them', async () => {
    const win = 8;
    const frames = 20;
    const K = 3;
    const run = async (withPitch: boolean) =>
      predict(new Float32Array(frames * 2), frames, 2, async () => ({
        tab: new Float32Array(win * 6 * 2).fill(0.5),
        onset: new Float32Array(win * 6).fill(0.25),
        classes: 2,
        ...(withPitch ? { pitchOnset: new Float32Array(win * K).fill(0.75), pitchFrame: new Float32Array(win * K).fill(0.5), pitchBins: K } : {}),
      }), () => {}, win, 4);
    const p = await run(true);
    expect(p.pitchBins).toBe(K);
    expect(p.pitchOnset!.length).toBe(frames * K);
    for (const v of p.pitchOnset!) expect(v).toBeCloseTo(0.75, 6);
    for (const v of p.pitchFrame!) expect(v).toBeCloseTo(0.5, 6);
    const q = await run(false);
    expect(q.pitchOnset).toBeUndefined();
  });
});
