/**
 * Our sheets against the real scores (README.md): bar lines, beats, and notes at their place in the bar.
 *
 *   node tests/accuracy/sheets/score.mjs WORK [--songs songs] [--all]
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');
const args = process.argv.slice(2);
const all = args.includes('--all');
const at = args.indexOf('--songs');
const songs = at < 0 ? 'songs' : args[at + 1];
const work = args[0];
const json = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
const server = await createServer({ root, logLevel: 'error', server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom', resolve: { alias: { '@tonejs/midi': path.join(root, 'tests/sheet/tonejs-midi-shim.mjs') } }, optimizeDeps: { noDiscovery: true, include: [] } });
const { buildSheet } = await server.ssrLoadModule('/src/lib/sheet/index.ts');
const { beatF } = await server.ssrLoadModule('/src/lib/sheet/barnet/audio.ts');

/** Share of the score's chords our Hard sheet writes at the same place in the bar (±1/47 of a bar). */
function places(song, truth) {
  const none = { notes: [], pedal: [], edited: false, generatedAt: 0 };
  const score = buildSheet({ title: '', tempo: song.tempo, key: song.key, duration: song.duration, arrangements: { easy: none, medium: none, hard: { ...none, notes: song.hard } } }, 'hard');
  const T = score.time;
  const written = new Map();
  for (const s of score.staves) for (const v of s.voices) for (const c of v) for (const l of c.srcByMidi ?? []) for (const id of l) if (!written.has(id)) written.set(id, c.on);
  const notes = song.hard.map((n) => [n.start, n.id]).sort((a, b) => a[0] - b[0]);
  let right = 0;
  for (const [t, place] of truth.places) {
    const n = notes.find(([s, id]) => Math.abs(s - t) <= 0.04 && written.has(id));
    if (!n) continue;
    const on = written.get(n[1]);
    const m = T.measureOf(on);
    const pickup = m === 0 ? T.measureLen - T.measureLenAt(m) : 0;
    const off = Math.abs((on - T.measureStart(m) + pickup) / T.measureLen - place) % 1;
    if (Math.min(off, 1 - off) < 1 / 47) right++;
  }
  return right / truth.places.length;
}

const rows = [];
for (const p of json(path.join(here, 'pieces.json'))) {
  const [s, t] = [path.join(work, songs, `${p.id}.json`), path.join(work, 'truth', `${p.id}.json`)];
  if (!fs.existsSync(s) || !fs.existsSync(t)) continue;
  const song = json(s);
  const truth = json(t);
  const { beats, beatsPerBar: m, downbeatIndex: d, beatUnit = 4 } = song.tempo;
  const inside = (x) => x >= truth.downs[0] - 0.3 && x <= truth.downs.at(-1) + 0.3;
  const lines = beats.filter((_, i) => (((i - d) % m) + m) % m === 0);
  const felt = beatUnit === 8 && m % 3 === 0 ? beats.filter((_, i) => (((i - d) % 3) + 3) % 3 === 0) : beats;
  rows.push({ id: p.id, held: p.held, real: truth.meter.join('/'), ours: `${m}/${beatUnit}`, v: [beatF(lines.filter(inside), truth.downs), beatF(felt.filter(inside), truth.beats), places(song, truth)] });
}
const pct = (x) => (100 * x).toFixed(0).padStart(4);
if (all) for (const r of rows) console.log(r.id.padEnd(28), r.real.padEnd(5), 'ours', r.ours.padEnd(5), r.v.map(pct).join(' '));
for (const [name, l] of [['for tuning', rows.filter((r) => !r.held)], ['held back', rows.filter((r) => r.held)]])
  if (l.length) console.log(`${name}: ${l.length} pieces. bar lines${pct(l.reduce((s, r) => s + r.v[0], 0) / l.length)} %, beats${pct(l.reduce((s, r) => s + r.v[1], 0) / l.length)} %, notes at their place${pct(l.reduce((s, r) => s + r.v[2], 0) / l.length)} %`);
await server.close();
