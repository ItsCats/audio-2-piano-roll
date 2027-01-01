/**
 * Training data for the tune finder (src/lib/music/tuneNet.ts): POP909 songs (tracks.json from tracks.py) as the app
 * sees them, in several versions each, with its own features.
 *   node tools/tune-net/dump.mjs tracks.json OUTDIR part parts skip.json
 * skip.json: song numbers never used (the app's tests and measurements).
 */
import fs from 'node:fs';
import path from 'node:path';
import { createServer } from 'vite';

const [tracksFile, out, part, parts, skipFile] = process.argv.slice(2);
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const server = await createServer({ root, configFile: false, server: { middlewareMode: true, hmr: false, watch: null }, appType: 'custom', logLevel: 'silent' });
const { tuneFeatures, TUNE_FEATURES: F } = await server.ssrLoadModule('/src/lib/music/tuneNet.ts');
const { splitHands } = await server.ssrLoadModule('/src/lib/music/handSplit.ts');
const tracks = JSON.parse(fs.readFileSync(tracksFile, 'utf8'));
const skip = new Set(JSON.parse(fs.readFileSync(skipFile, 'utf8')));
let seed = 7 + +part;
const rnd = () => (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296;
const ids = Object.keys(tracks).filter((id) => !skip.has(id)).sort().filter((_, i) => i % +parts === +part);
fs.mkdirSync(out, { recursive: true });
const X = [];
const Y = [];
const T = [];
const lens = [];

/** the tune an octave up where the accompaniment sounds above it, as a pianist plays it (4 s at a time) */
function raise(tune, acc) {
  const shift = new Map();
  let j = 0;
  for (const m of tune) {
    while (j < acc.length && acc[j].start < m.start - 8) j++;
    const w = Math.floor(m.start / 4);
    const s = shift.get(w) ?? [0, 0];
    s[1]++;
    for (let k = j; k < acc.length && acc[k].start < m.start + m.dur; k++)
      if (acc[k].midi >= m.midi && acc[k].start + acc[k].dur > m.start) {
        s[0]++;
        break;
      }
    shift.set(w, s);
  }
  return tune.map((m) => {
    const [c, n] = shift.get(Math.floor(m.start / 4));
    return c > n * 0.25 ? { ...m, midi: m.midi + 12 } : m;
  });
}

/** a solo piano piece in the classical way: nothing above the tune while it sounds, often chords right under it */
function underTune(tune, acc, chords) {
  const out = [];
  let j = 0;
  for (const n of [...acc].sort((a, b) => a.start - b.start)) {
    while (j < tune.length && tune[j].start + tune[j].dur < n.start - 0.02) j++;
    const over = tune.slice(j, j + 6).filter((m) => m.start < n.start + n.dur && m.start + m.dur > n.start - 0.02);
    const roof = over.length ? Math.min(...over.map((m) => m.midi)) : 127;
    let midi = n.midi;
    while (midi >= roof - 1) midi -= 12;
    if (midi >= 24) out.push({ ...n, midi });
  }
  let at = 0;
  if (chords)
    for (const m of tune) {
      if (rnd() > chords) continue;
      while (at < acc.length && acc[at].start < m.start - 4) at++;
      const below = [];
      for (let k = at; k < acc.length && acc[k].start < m.start + 0.05; k++) if (acc[k].start + acc[k].dur > m.start + 0.05) below.push(acc[k].midi % 12);
      const tones = [...new Set(below)].map((pc) => m.midi - ((((m.midi - pc) % 12) + 12) % 12)).filter((x) => x < m.midi - 2);
      for (const midi of tones.slice(0, 1 + Math.floor(rnd() * 2))) out.push({ ...m, midi, vel: m.vel * (0.75 + rnd() * 0.25), role: 0 });
    }
  return out;
}

for (const id of ids) {
  const tr = tracks[id];
  const mk = (list, role) => (list ?? []).map(([start, midi, dur, vel]) => ({ start, midi, dur, vel, role }));
  const mel = mk(tr.MELODY, 1);
  const bridge = mk(tr.BRIDGE, 2);
  const piano = mk(tr.PIANO, 0);
  if (mel.length < 40) continue;
  const raised = raise(mel, piano);
  for (let v = 0; v < 6; v++) {
    const tune = v === 0 ? mel : raised;
    const acc = v < 4 ? piano : underTune(tune, piano, v === 5 ? 0.3 + rnd() * 0.7 : 0);
    const lead = v < 4 ? bridge : [];
    const key = Math.floor(rnd() * 9) - 4;
    const flat = v === 0 ? 0 : v >= 4 && rnd() < 0.5 ? 1 : rnd() * 0.8;
    const jitter = v === 0 ? 0.004 : rnd() * 0.02;
    const ring = v < 2 ? 1 : 0.6 + rnd() * 2;
    const louder = v < 2 ? 0 : rnd() * 0.15;
    const lose = v < 2 ? 0 : rnd() * 0.06;
    let id2 = 1;
    let ns = [...tune, ...lead, ...acc].filter(() => rnd() >= lose).map((n) => ({
      ...n,
      midi: n.midi + (v ? key : 0),
      start: Math.max(0, n.start + (rnd() - 0.5) * 2 * jitter),
      dur: Math.max(0.04, n.role === 1 ? n.dur * (1 + (ring - 1) * 0.3) : n.dur * ring),
      vel: Math.min(1, Math.max(0.08, 0.6 + (n.vel - 0.6) * (1 - flat) + (rnd() - 0.5) * 0.2 * flat + (n.role === 1 ? louder : 0))),
    }));
    // wrong extra notes, as a transcription hears them: an octave or a twelfth above a real one, quiet and short
    if (v >= 2) for (const n of [...ns]) if (rnd() < 0.02) ns.push({ ...n, midi: n.midi + (rnd() < 0.7 ? 12 : 19), vel: n.vel * 0.5, dur: n.dur * 0.4, role: 0 });
    ns = ns.filter((n) => n.midi >= 21 && n.midi <= 108).sort((a, b) => a.start - b.start || a.midi - b.midi);
    // the same key struck twice at once (tune and accompaniment) is one note, the tune's
    const last = new Map();
    const one = [];
    for (const n of ns) {
      const p = last.get(n.midi);
      if (p && n.start - p.start < 0.05) {
        if (n.role === 1 || (n.role === 2 && p.role === 0)) p.role = n.role;
        p.dur = Math.max(p.dur, n.start + n.dur - p.start);
        p.vel = Math.max(p.vel, n.vel);
        continue;
      }
      const c = { ...n, id: id2++, hand: 'R' };
      last.set(n.midi, c);
      one.push(c);
    }
    const hands = splitHands(one).sort((a, b) => a.start - b.start || a.midi - b.midi);
    X.push(tuneFeatures(hands));
    const tuneOn = hands.filter((n) => n.role === 1);
    let j = 0;
    for (const n of hands) {
      while (j < tuneOn.length && tuneOn[j].start + tuneOn[j].dur < n.start - 0.6) j++;
      // the second lead (BRIDGE) is the tune only while the first rests
      const busy = tuneOn.slice(j, j + 4).some((m) => m.start < n.start + 0.6);
      Y.push(n.role === 1 ? 1 : n.role === 2 ? (busy ? 2 : 1) : busy ? 0 : 3);
      T.push(n.start, n.midi, n.dur);
    }
    lens.push(hands.length);
  }
}
const cat = new Float32Array(X.reduce((s, x) => s + x.length, 0));
let o = 0;
for (const x of X) cat.set(x, o), (o += x.length);
fs.writeFileSync(path.join(out, `x${part}.bin`), Buffer.from(cat.buffer));
fs.writeFileSync(path.join(out, `y${part}.bin`), Buffer.from(Uint8Array.from(Y)));
fs.writeFileSync(path.join(out, `t${part}.bin`), Buffer.from(Float32Array.from(T).buffer));
fs.writeFileSync(path.join(out, `n${part}.json`), JSON.stringify({ features: F, lens }));
console.log(part, ids.length, 'songs', Y.length, 'notes', 'tune', (Y.filter((y) => y === 1).length / Y.length).toFixed(3));
await server.close();
process.exit(0);
