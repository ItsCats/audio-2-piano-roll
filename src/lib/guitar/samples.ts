/**
 * The guitar's recordings: four sets of single notes (acoustic, clean, crunch, distorted) in
 * public/samples/guitar/ (its README says where they come from; built by scripts/build-guitar-samples.py).
 * The electric ones were recorded through an amp, with up to three hard and two soft takes per pitch, so a
 * note played again doesn't sound like the same note pasted twice. A note plays the nearest recorded pitch,
 * retuned, with the recording's own small tuning error taken out. Only one set is kept in memory; phones
 * keep fewer takes.
 */
import { fetchBig, stopMirror } from '../bigFiles';
import type { GuitarSound } from './types';

export interface GuitarSampleNote {
  midi: number;
  /** played softly */
  soft?: true;
  /** 1, 2, 3: recordings of the same note */
  take: number;
  /** how far the recording is from its pitch (cents) */
  cents: number;
  file: string;
  seconds: number;
}

export interface GuitarSampleManifest {
  version: 2;
  sounds: Record<GuitarSound, { source: string; notes: GuitarSampleNote[] }>;
}

export interface LoadedGuitarSample {
  note: GuitarSampleNote;
  buffer: AudioBuffer;
  /** seconds of encoder silence before the pick */
  offset: number;
}

/** below this velocity a note plays a soft take, where there is one */
export const SOFT_BELOW = 0.55;

/**
 * The recording a note plays and its playback rate: the nearest recorded pitch (a tie goes to the lower one,
 * so the note is tuned up), a soft or a hard take by velocity, and the takes in turn (`turn` counts up).
 */
export function pickSample(notes: readonly GuitarSampleNote[], midi: number, velocity: number, turn = 0): { note: GuitarSampleNote; rate: number } | null {
  if (!notes.length) return null;
  let root = notes[0].midi;
  for (const n of notes) {
    const d = Math.abs(n.midi - midi) - Math.abs(root - midi);
    if (d < 0 || (d === 0 && n.midi < root)) root = n.midi;
  }
  const at = notes.filter((n) => n.midi === root);
  const wantSoft = velocity < SOFT_BELOW;
  const layer = at.filter((n) => !!n.soft === wantSoft);
  const takes = layer.length ? layer : at;
  const note = takes[((turn % takes.length) + takes.length) % takes.length];
  return { note, rate: Math.pow(2, (midi - root - note.cents / 100) / 12) };
}

/** Phones and tablets keep two hard takes and one soft one (about 60 % of the memory). */
export const lightTakes = (notes: readonly GuitarSampleNote[]): GuitarSampleNote[] => notes.filter((n) => n.take <= (n.soft ? 1 : 2));

const BASE = `${import.meta.env.BASE_URL}samples/guitar/`;
let manifest: Promise<GuitarSampleManifest> | null = null;
let decodeCtx: OfflineAudioContext | null = null;
/** the one sound kept in memory */
let cached: { sound: GuitarSound; light: boolean; set: Promise<Map<string, LoadedGuitarSample>> } | null = null;

function loadManifest(): Promise<GuitarSampleManifest> {
  if (!manifest) {
    // (the list itself always from this site, and never an old copy: it must match the app)
    manifest = fetch(`${BASE}manifest.json`, { cache: 'no-cache' }).then(async (r) => {
      if (!r.ok) throw new Error(`Could not load the guitar sounds (HTTP ${r.status})`);
      const m = (await r.json()) as GuitarSampleManifest;
      if (m.version !== 2) throw new Error('The guitar sounds are from another version of the site');
      return m;
    });
    manifest.catch(() => (manifest = null));
  }
  return manifest;
}

/** Encoder padding before the pick (MP3 decoders differ in whether they remove it). */
function leadingSilence(buf: AudioBuffer): number {
  const ch = buf.getChannelData(0);
  const limit = Math.min(ch.length, Math.round(buf.sampleRate * 0.08));
  for (let i = 0; i < limit; i++) if (Math.abs(ch[i]) > 0.0006) return Math.max(0, (i - 32) / buf.sampleRate);
  return 0;
}

async function fetchDecode(note: GuitarSampleNote): Promise<LoadedGuitarSample> {
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetchBig(BASE + note.file);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      if (!decodeCtx) decodeCtx = new OfflineAudioContext(1, 1, 44100);
      const buffer = await decodeCtx.decodeAudioData(await res.arrayBuffer());
      return { note, buffer, offset: leadingSilence(buffer) };
    } catch (err) {
      stopMirror(); // the next try comes from this site
      if (attempt >= 2) throw new Error(`Failed to load guitar sound ${note.file}: ${(err as Error).message}`);
      await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
    }
  }
}

/** All recordings of one sound (by file), six at a time. Loading another sound lets this one go. */
export function loadGuitarSamples(sound: GuitarSound, light = false): Promise<Map<string, LoadedGuitarSample>> {
  if (cached?.sound === sound && cached.light === light) return cached.set;
  const set = loadManifest().then(async (m) => {
    const all = m.sounds[sound]?.notes ?? [];
    if (!all.length) throw new Error(`No recordings for the ${sound} guitar sound`);
    const notes = light ? lightTakes(all) : all;
    const out = new Map<string, LoadedGuitarSample>();
    let next = 0;
    await Promise.all(
      Array.from({ length: Math.min(6, notes.length) }, async () => {
        while (next < notes.length) {
          const n = notes[next++];
          out.set(n.file, await fetchDecode(n));
        }
      }),
    );
    return out;
  });
  cached = { sound, light, set };
  set.catch(() => {
    if (cached?.set === set) cached = null;
  });
  return set;
}
