/**
 * The guitar transcription port (src/lib/guitar/transcribe: CQT front end, 5 s windows, note extraction)
 * against Guitab's Python pipeline on the same synthetic clip (tests/guitar/clip.ts), for each shipped
 * model an import option uses ("Normal" and "High accuracy"), with that model's own decoding settings.
 * The references (tests/unit/__golden__/guitar-parity-<model id>.json) are written by tests/guitar/makeRef.run.ts
 * with Python librosa + onnxruntime; here the same clip goes through the TypeScript pipeline with
 * onnxruntime-web (WASM) in Node.
 *
 * The reference must be made with librosa 0.11.0, the version the models were trained with (Guitab's
 * pinned one): librosa 1.0 computes a different CQT (mean difference 0.004, up to 0.46 in the low
 * octaves on this clip).
 *
 * The port itself is exact: on Python's own probabilities the TypeScript note extraction gives Python's
 * notes to the frame (checked by hand for both models, 2026-11-28). What is left comes from running the
 * model: onnxruntime-web (WebAssembly) and native onnxruntime differ by up to ~0.013 in a probability on
 * the same input (two native versions, 1.29 and 1.31, differ by up to 0.011 too), which can move a note
 * end that sits on a threshold by a few frames, or tip a borderline note in or out.
 *
 * Passes when: the feature matches Python's (mean difference under 1e-4), the model's probabilities to
 * 0.02, at least 95 % of the notes on each side are the same notes (string, fret) with onsets within one
 * frame (11.6 ms), at most one note per side has no partner, and at least 95 % of the paired note ends
 * are within one frame (none more than 4 frames, 46 ms, apart).
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as ort from 'onnxruntime-web';
import { CLIP_NOTES, parityClip } from '../guitar/clip';
import { cqtFeature, CQT_BINS, CQT_FPS } from '../../src/lib/guitar/transcribe/cqt';
import { runGuitarPipeline } from '../../src/lib/guitar/transcribe/pipeline';
import { decodeParams, FPS } from '../../src/lib/guitar/transcribe/decode';
import { rescueSettings } from '../../src/lib/guitar/transcribe/rescue';
import { GUITAR_MODELS, GUITAR_MODEL_SLOTS, GUITAR_SONG_MODELS } from '../../src/lib/guitar/transcribe/models';
import { existsSync } from 'node:fs';
import type { RawGuitarNote } from '../../src/lib/guitar/transcribe/decode';

interface Ref {
  model: string;
  sha256: string;
  params: Record<string, number | boolean>;
  frames: number;
  samples: number;
  notes: RawGuitarNote[];
  feature: [number, number][];
  onset: [number, number][];
  tab: [number, number][];
  /** a model with a pitch rescue: its settings and the notes it adds (Python, pab12.rescue_notes) */
  rescue?: Record<string, number | string>;
  rescued?: RawGuitarNote[];
  loudness?: string;
}

const modelIds = [...new Set([...Object.values(GUITAR_MODEL_SLOTS), ...Object.values(GUITAR_SONG_MODELS)])];
const goldenPath = (id: string) => join(__dirname, `__golden__/guitar-parity-${id}.json`);

/** Pairs every JS note with an unused Python note on the same string and fret, onset within `tol` frames. */
function matchNotes(js: RawGuitarNote[], py: RawGuitarNote[], tol = 1) {
  const used = new Set<number>();
  const pairs: { a: RawGuitarNote; b: RawGuitarNote }[] = [];
  const unmatched: RawGuitarNote[] = [];
  for (const a of js) {
    let best = -1;
    let bd = Infinity;
    py.forEach((b, i) => {
      if (used.has(i) || b.string !== a.string || b.fret !== a.fret) return;
      const d = Math.abs(b.onset - a.onset) * CQT_FPS;
      if (d <= tol + 1e-6 && d < bd) {
        bd = d;
        best = i;
      }
    });
    if (best >= 0) {
      used.add(best);
      pairs.push({ a, b: py[best] });
    } else unmatched.push(a);
  }
  return { pairs, unmatched, missing: py.filter((_, i) => !used.has(i)) };
}

describe.each(modelIds)('guitar transcription: TypeScript port vs Python, model %s', (id) => {
  const audio = parityClip();
  const model = GUITAR_MODELS[id];
  // a model swapped in without a new reference fails here: run tests/guitar/makeRef.run.ts
  const ref: Ref = existsSync(goldenPath(id)) ? JSON.parse(readFileSync(goldenPath(id), 'utf8')) : ({} as Ref);

  it('has a Python reference made with this very model file', () => {
    expect(existsSync(goldenPath(id))).toBe(true);
    expect(ref.sha256).toBe(model.sha256);
  });

  it('the clip is the one the reference was made from, and the frame rates agree', () => {
    expect(audio.length).toBe(ref.samples);
    expect(FPS).toBe(CQT_FPS);
  });

  it('the CQT feature matches librosa (float16 rounding)', () => {
    // the app's loudness scale (the reference was made with the same one)
    expect(ref.loudness).toBe('agc');
    const feat = cqtFeature(audio, undefined, undefined, undefined, 'agc');
    expect(feat.frames).toBe(ref.frames);
    let worst = 0;
    let sum = 0;
    for (const [i, v] of ref.feature) {
      const d = Math.abs(feat.data[i] - v);
      worst = Math.max(worst, d);
      sum += d;
    }
    // the FIR filter standing in for librosa's soxr resampler between octaves is not exact in the top
    // bins of each lower octave (up to ~0.018 there, measured on the whole clip); elsewhere the two agree
    // to float16 rounding (one step at 1.0 is 2^-11 ≈ 0.0005)
    expect(worst).toBeLessThan(0.02);
    expect(sum / ref.feature.length).toBeLessThan(1e-4);
  });

  it('the notes are the same notes, onsets within one frame', { timeout: 120_000 }, async () => {
    const bytes = Buffer.concat(model.parts.map((p) => readFileSync(join(__dirname, '../../public', p))));
    ort.env.wasm.numThreads = 1;
    const session = await ort.InferenceSession.create(new Uint8Array(bytes), { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
    const r = await runGuitarPipeline(
      audio,
      async (x, win) => {
        const res = await session.run({ x: new ort.Tensor('float32', x, [1, win, CQT_BINS]) });
        const pon = res.pitch_onset;
        const pitch = pon ? { pitchOnset: pon.data as Float32Array, pitchFrame: res.pitch_frame?.data as Float32Array | undefined, pitchBins: pon.dims[2] } : {};
        return { tab: res.tab.data as Float32Array, onset: res.onset.data as Float32Array, classes: res.tab.dims[3], ...pitch };
      },
      decodeParams(model.decoding),
      { rescue: rescueSettings(model.rescue) },
    );
    await session.release();
    // the synthetic clip is in tune: the app's tuning correction leaves it alone (so Python's notes compare)
    expect(r.tuningCorrection).toBe(0);
    // the model's outputs, stitched
    let worstOnset = 0;
    for (const [i, v] of ref.onset) worstOnset = Math.max(worstOnset, Math.abs(r.probs.onset[i] - v));
    let worstTab = 0;
    for (const [i, v] of ref.tab) worstTab = Math.max(worstTab, Math.abs(r.probs.tab[i] - v));
    expect(worstOnset).toBeLessThan(0.02);
    expect(worstTab).toBeLessThan(0.02);

    expect(decodeParams(model.decoding)).toEqual(ref.params);
    // a model with a pitch rescue: the reference has it too, with the same settings
    expect(!!model.rescue).toBe(!!ref.rescued);
    if (model.rescue) expect(ref.rescue).toEqual(model.rescue);
    const jsRescued = r.notes.filter((n) => n.rescued);
    if (ref.rescued) {
      const rm = matchNotes(jsRescued, ref.rescued);
      console.log(`  pitch rescue: ${jsRescued.length} TS notes added, ${ref.rescued.length} Python, ${rm.pairs.length} matched; unpaired TS ${JSON.stringify(rm.unmatched)}, Python ${JSON.stringify(rm.missing)}`);
      expect(rm.unmatched.length).toBeLessThanOrEqual(1);
      expect(rm.missing.length).toBeLessThanOrEqual(1);
    }
    // the notes (the normal extraction)
    const { pairs, unmatched, missing } = matchNotes(
      r.notes.filter((n) => !n.rescued),
      ref.notes,
    );
    const onsetErr = Math.max(0, ...pairs.map(({ a, b }) => Math.abs(a.onset - b.onset) * CQT_FPS));
    const offsetErr = Math.max(0, ...pairs.map(({ a, b }) => Math.abs(a.offset - b.offset) * CQT_FPS));
    console.log(
      `guitar parity (${id}, ${JSON.stringify(ref.params)}): ${r.notes.length - jsRescued.length} TS notes, ${ref.notes.length} Python notes, ${pairs.length} matched, ` +
        `max onset diff ${onsetErr.toFixed(2)} frames, max offset diff ${offsetErr.toFixed(2)} frames, ` +
        `max |onset prob diff| ${worstOnset.toExponential(1)}, max |tab prob diff| ${worstTab.toExponential(1)} ` +
        `(clip: ${CLIP_NOTES.length} notes played)`,
    );
    const offFar = pairs.filter(({ a, b }) => Math.abs(a.offset - b.offset) * CQT_FPS > 1 + 1e-6).length;
    console.log(`  unpaired: TS ${JSON.stringify(unmatched)}, Python ${JSON.stringify(missing)}; ends more than 1 frame apart: ${offFar}`);
    expect(unmatched.length).toBeLessThanOrEqual(1);
    expect(missing.length).toBeLessThanOrEqual(1);
    expect(pairs.length).toBeGreaterThanOrEqual(0.95 * Math.max(r.notes.length - jsRescued.length, ref.notes.length));
    expect(offFar).toBeLessThanOrEqual(0.05 * pairs.length);
    expect(offsetErr).toBeLessThanOrEqual(4);
  });
});
