/**
 * Ships a guitar tab model (ONNX, Guitab architecture) for the browser: splits it into pieces of at most
 * 9.5 MB (Netlify recommends at most 10 MB per deployed file) as public/models/guitar/<id>.partN.bin and
 * records its size, sha256, frets / tab classes and decoding settings (from the model's .json next to it)
 * in src/lib/guitar/transcribe/manifest.json, which the worker checks after joining the pieces.
 *
 *   node scripts/package-guitar-model.mjs <id> <model.onnx> [--json model.json]
 *   node scripts/package-guitar-model.mjs --remove <id>
 *
 * <id>: a short name made of letters, digits and dashes (e.g. "tab-small"). The model's .json (default:
 * the .onnx path with .json) may hold Guitab's decoding settings (onset, frame, legato, reattack, …) and
 * "frets" / "tab_classes"; absent ones mean 20 frets / 21 classes and Guitab's DEFAULT_PARAMS.
 * Which model each import option uses is GUITAR_MODEL_SLOTS in src/lib/guitar/transcribe/slots.ts.
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PIECE = 9_500_000;
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, 'public', 'models', 'guitar');
const manifestPath = path.join(root, 'src', 'lib', 'guitar', 'transcribe', 'manifest.json');

const args = process.argv.slice(2);
const manifest = fs.existsSync(manifestPath) ? JSON.parse(fs.readFileSync(manifestPath, 'utf8')) : {};
const removeParts = (id) => {
  for (const f of fs.existsSync(outDir) ? fs.readdirSync(outDir) : []) if (f.startsWith(`${id}.part`) && f.endsWith('.bin')) fs.rmSync(path.join(outDir, f));
};
const write = () => {
  const sorted = Object.fromEntries(Object.keys(manifest).sort().map((k) => [k, manifest[k]]));
  fs.writeFileSync(manifestPath, `${JSON.stringify(sorted, null, 2)}\n`);
  console.log('wrote', path.relative(root, manifestPath));
};

if (args[0] === '--remove') {
  const id = args[1];
  removeParts(id);
  delete manifest[id];
  write();
  process.exit(0);
}

const [id, onnx] = args;
if (!id || !/^[a-z0-9-]{1,40}$/.test(id) || !onnx) {
  console.error('usage: node scripts/package-guitar-model.mjs <id> <model.onnx> [--json model.json]');
  process.exit(2);
}
const ji = args.indexOf('--json');
const jsonPath = ji >= 0 ? args[ji + 1] : onnx.replace(/\.onnx$/, '.json');
const meta = fs.existsSync(jsonPath) ? JSON.parse(fs.readFileSync(jsonPath, 'utf8')) : {};
const data = fs.readFileSync(onnx);
fs.mkdirSync(outDir, { recursive: true });
removeParts(id);
const parts = [];
for (let i = 0; i < data.length; i += PIECE) {
  const name = `${id}.part${parts.length + 1}.bin`;
  fs.writeFileSync(path.join(outDir, name), data.subarray(i, i + PIECE));
  parts.push(`models/guitar/${name}`);
}
const frets = Number.isInteger(meta.frets) ? meta.frets : Number.isInteger(meta.tab_classes) ? meta.tab_classes - 1 : 20;
const tabClasses = Number.isInteger(meta.tab_classes) ? meta.tab_classes : frets + 1;
const decoding = {};
for (const k of ['onset', 'frame', 'min_frames', 'legato', 'orphan', 'fret_frames', 'dedup', 'reattack']) if (k in meta) decoding[k] = meta[k];
// a model with a pitch-axis branch: its pitch-rescue settings (src/lib/guitar/transcribe/rescue.ts)
let rescue;
if (meta.rescue && typeof meta.rescue === 'object') {
  rescue = {};
  for (const k of ['thr', 'min_pitch', 'block', 'place', 'near_frames', 'fret_frames', 'frame_thr', 'min_frames', 'max_frames', 'pitch_lo']) if (k in meta.rescue) rescue[k] = meta.rescue[k];
}
manifest[id] = {
  file: `${id}.onnx`,
  bytes: data.length,
  sha256: createHash('sha256').update(data).digest('hex'),
  parts,
  frets,
  tabClasses,
  window: Number.isInteger(meta.window) ? meta.window : 432,
  decoding,
  ...(rescue ? { rescue } : {}),
};
console.log(id, data.length, 'bytes,', parts.length, 'pieces, frets', frets, 'decoding', JSON.stringify(decoding));
write();
