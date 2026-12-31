/**
 * Writes the Python reference for the guitar transcription parity test: the synthetic clip
 * (tests/guitar/clip.ts) as a temporary WAV, Guitab's Python pipeline on it (tests/guitar/parity_ref.py)
 * with each shipped model the import options use, and the results into
 * tests/unit/__golden__/guitar-parity-<model id>.json. Not part of
 * `npm test`; run again after a model change:
 *
 *   GUITAR_PY=/path/to/python GUITAB_DIR=/path/to/guitab-repo [GUITAR_LIBS=dir1:dir2] [GUITAR_MODEL=guitar-high] [GUITAR_PAB=dir]
 *   npx vitest run --config tests/guitar/vitest.ref.config.ts
 *
 * GUITAR_PY needs numpy, torch, librosa 0.11.0 and soundfile (Guitab's pinned requirements; librosa 1.0
 * computes a different CQT, which the models were not trained on); librosa 0.11.0 and onnxruntime may
 * come from GUITAR_LIBS (put first on sys.path). GUITAR_MODEL: one model id from src/lib/guitar/transcribe/manifest.json (default: the
 * models of both import options). GUITAR_PAB: the folder with the training kit's pab12.py, needed for a model
 * with a pitch rescue (its manifest entry has `rescue`): the reference then holds the rescued notes too.
 */
import { it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CLIP_SR, parityClip, wavFloat32 } from './clip';
import { GUITAR_MODELS, GUITAR_MODEL_SLOTS, GUITAR_SONG_MODELS } from '../../src/lib/guitar/transcribe/models';

it('writes the Python reference', { timeout: 30 * 60 * 1000 }, () => {
  const py = process.env.GUITAR_PY;
  const guitab = process.env.GUITAB_DIR;
  if (!py || !guitab) throw new Error('Set GUITAR_PY and GUITAB_DIR.');
  const ids = process.env.GUITAR_MODEL ? [process.env.GUITAR_MODEL] : [...new Set([...Object.values(GUITAR_MODEL_SLOTS), ...Object.values(GUITAR_SONG_MODELS)])];
  const dir = mkdtempSync(join(tmpdir(), 'p2v-guitar-ref-'));
  const wav = join(dir, 'clip.wav');
  writeFileSync(wav, wavFloat32(parityClip(), CLIP_SR));
  for (const id of ids) {
    const m = GUITAR_MODELS[id];
    if (!m) throw new Error(`No model ${id} in the manifest.`);
    const onnx = join(dir, `${id}.onnx`);
    writeFileSync(onnx, Buffer.concat(m.parts.map((p) => readFileSync(join('public', p)))));
    writeFileSync(join(dir, `${id}.json`), JSON.stringify({ ...m.decoding, tab_classes: m.tabClasses, ...(m.rescue ? { rescue: m.rescue } : {}) }));
    const out = join(dir, `${id}.ref.json`);
    const r = spawnSync(py, ['-I', 'tests/guitar/parity_ref.py', '--guitab', guitab, '--libs', process.env.GUITAR_LIBS ?? '', '--model', onnx, '--wav', wav, '--out', out, '--pab', process.env.GUITAR_PAB ?? '', '--loudness', 'agc'], {
      encoding: 'utf8',
    });
    process.stdout.write(r.stdout);
    if (r.status !== 0) throw new Error(r.stderr);
    const ref = JSON.parse(readFileSync(out, 'utf8'));
    writeFileSync(`tests/unit/__golden__/guitar-parity-${id}.json`, JSON.stringify({ model: id, sha256: m.sha256, ...ref }) + '\n');
    console.log(`${id}: ${ref.notes.length} notes written`);
  }
});
