/**
 * Real electric guitar recordings for the Clean, Crunch and Distorted sounds: single notes from EGFxSet
 * (a Fender Stratocaster, clean; CC BY 4.0), trimmed and stored as small MP3s in
 * public/samples/guitar/ (see its README). Every third fret is recorded on each string; a note plays the
 * recording on its own string with the nearest fret, retuned by at most a semitone and a half, so it keeps
 * that string's sound. The site plays only the clean set now (Crunch and Distorted through its simulated amp);
the loader still takes a set name, and only one set is kept in memory.
 */
import { fetchBig, stopMirror } from '../bigFiles';
import type { GuitarSound } from './types';

export type SampledSound = Exclude<GuitarSound, 'acoustic'>;

export interface GuitarSampleNote {
  /** 1 = high e … 6 = low E */
  string: number;
  fret: number;
  midi: number;
  file: string;
  seconds: number;
}

export interface GuitarSampleManifest {
  version: 1;
  sounds: Partial<Record<SampledSound, { notes: GuitarSampleNote[] }>>;
}

export interface LoadedGuitarSample {
  note: GuitarSampleNote;
  buffer: AudioBuffer;
  /** seconds of encoder silence before the pick */
  offset: number;
}

export const isSampled = (s: GuitarSound): s is SampledSound => s !== 'acoustic';

/**
 * The recording a note plays and its playback rate: on the note's string, the nearest recorded fret
 * (a tie goes to the lower one, so the note is tuned up, as fretting higher does); for a note with no
 * usable string (unknown, or below that string's open note), the nearest recording on any string.
 */
export function pickSample(notes: readonly GuitarSampleNote[], midi: number, string: number): { note: GuitarSampleNote; rate: number } | null {
  if (!notes.length) return null;
  const near = (list: readonly GuitarSampleNote[]) =>
    list.reduce((best, n) => {
      const d = Math.abs(n.midi - midi);
      const bd = Math.abs(best.midi - midi);
      return d < bd || (d === bd && n.midi < best.midi) ? n : best;
    });
  const own = notes.filter((n) => n.string === string);
  const openOwn = own.length ? Math.min(...own.map((n) => n.midi - n.fret)) : Infinity;
  const note = own.length && midi >= openOwn ? near(own) : near(notes);
  return { note, rate: Math.pow(2, (midi - note.midi) / 12) };
}

const BASE = `${import.meta.env.BASE_URL}samples/guitar/`;
let manifest: Promise<GuitarSampleManifest> | null = null;
let decodeCtx: OfflineAudioContext | null = null;
/** the one sound kept in memory */
let cached: { sound: SampledSound; set: Promise<Map<string, LoadedGuitarSample>> } | null = null;

function loadManifest(): Promise<GuitarSampleManifest> {
  if (!manifest) {
    // (the list itself always from this site: it must match the app)
    manifest = fetch(`${BASE}manifest.json`).then((r) => {
      if (!r.ok) throw new Error(`Could not load the guitar sounds (HTTP ${r.status})`);
      return r.json() as Promise<GuitarSampleManifest>;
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
export function loadGuitarSamples(sound: SampledSound): Promise<Map<string, LoadedGuitarSample>> {
  if (cached?.sound === sound) return cached.set;
  const set = loadManifest().then(async (m) => {
    const notes = m.sounds[sound]?.notes ?? [];
    if (!notes.length) throw new Error(`No recordings for the ${sound} guitar sound`);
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
  cached = { sound, set };
  set.catch(() => {
    if (cached?.set === set) cached = null;
  });
  return set;
}
