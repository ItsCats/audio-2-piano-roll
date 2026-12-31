/**
 * The guitar's recordings, in public/samples/guitar/ (its README says where they come from).
 *  - Electric (clean, crunch and distorted share them): every string and fret recorded straight from the guitar, with no
 *    amp (built by scripts/build-guitar-strings.py). All strings play into one amp (amp.ts), as on a real guitar.
 *  - Acoustic: single notes at two strengths (scripts/build-guitar-samples.py).
 * A note plays the nearest recorded pitch, retuned, with the recording's own small tuning error taken out, and a note
 * played again takes a neighbor's recording in turn, so it never sounds like the same note pasted twice. Only one set is
 * kept in memory; phones keep fewer, shorter recordings.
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

/** One string and fret of the electric guitar. */
export interface GuitarStringNote {
  /** 1 = high e … 6 = low E */
  string: number;
  fret: number;
  midi: number;
  cents: number;
  file: string;
  seconds: number;
}

export interface GuitarSampleManifest {
  version: 3;
  strings: { source: string; notes: GuitarStringNote[] };
  sounds: { acoustic: { source: string; notes: GuitarSampleNote[] } };
}

export interface LoadedGuitarSample<N = GuitarSampleNote | GuitarStringNote> {
  note: N;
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

const OPEN = [64, 59, 55, 50, 45, 40];
/** the frets a repeated note borrows from, in turn (its own first) */
const TURNS = [0, 1, -1, 0, 2];

/** The string a pitch is on when the note doesn't say (or says one the electric guitar doesn't have): the lowest fret. */
export function stringFor(midi: number, string?: number): number {
  if (string && string >= 1 && string <= 6) return string;
  for (let s = 1; s <= 6; s++) if (midi >= OPEN[s - 1]) return s;
  return 6;
}

/** The recording a note on a string plays and its playback rate; `turn` counts how often this note has been played. */
export function pickString(notes: readonly GuitarStringNote[], string: number | undefined, midi: number, turn = 0): { note: GuitarStringNote; rate: number } | null {
  const s = stringFor(midi, string);
  const on = notes.filter((n) => n.string === s);
  if (!on.length) return null;
  const own = midi - OPEN[s - 1];
  // an open string only takes turns with itself: a fretted one sounds different
  const want = own > 0 ? Math.max(1, own + TURNS[((turn % TURNS.length) + TURNS.length) % TURNS.length]) : own;
  // (between two, the higher one: next to an open string that is the fretted one)
  const note = on.reduce((a, b) => (Math.abs(b.fret - want) <= Math.abs(a.fret - want) ? b : a));
  return { note, rate: Math.pow(2, (midi - note.midi - note.cents / 100) / 12) };
}

/** Phones and tablets keep every second fret of the electric guitar, and of each at most this long (s). */
export const lightStrings = (notes: readonly GuitarStringNote[]): GuitarStringNote[] => notes.filter((n) => n.fret % 2 === 0);
const LIGHT_SECONDS = 2.6;

/** Phones and tablets keep two hard takes and one soft one (about 60 % of the memory). */
export const lightTakes = (notes: readonly GuitarSampleNote[]): GuitarSampleNote[] => notes.filter((n) => n.take <= (n.soft ? 1 : 2));

const BASE = `${import.meta.env.BASE_URL}samples/guitar/`;
let manifest: Promise<GuitarSampleManifest> | null = null;
let decodeCtx: OfflineAudioContext | null = null;
/** the one sound kept in memory */
let cached: { set: SampleSet; light: boolean; files: Promise<Map<string, LoadedGuitarSample>> } | null = null;

type SampleSet = 'acoustic' | 'strings';
const setOf = (sound: GuitarSound): SampleSet => (sound === 'acoustic' ? 'acoustic' : 'strings');

function loadManifest(): Promise<GuitarSampleManifest> {
  if (!manifest) {
    // (the list itself always from this site, and never an old copy: it must match the app)
    manifest = fetch(`${BASE}manifest.json`, { cache: 'no-cache' }).then(async (r) => {
      if (!r.ok) throw new Error(`Could not load the guitar sounds (HTTP ${r.status})`);
      const m = (await r.json()) as GuitarSampleManifest;
      if (m.version !== 3) throw new Error('The guitar sounds are from another version of the site');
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

/** The first `seconds` of a recording, faded out. */
function shorten(b: AudioBuffer, seconds: number): AudioBuffer {
  const n = Math.round(seconds * b.sampleRate);
  if (b.length <= n) return b;
  const d = b.getChannelData(0).slice(0, n);
  const fade = Math.round(0.3 * b.sampleRate);
  for (let i = 0; i < fade; i++) d[n - 1 - i] *= i / fade;
  const out = new AudioBuffer({ length: n, numberOfChannels: 1, sampleRate: b.sampleRate });
  out.copyToChannel(d, 0);
  return out;
}

async function fetchDecode(note: GuitarSampleNote | GuitarStringNote, light: boolean): Promise<LoadedGuitarSample> {
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetchBig(BASE + note.file);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      if (!decodeCtx) decodeCtx = new OfflineAudioContext(1, 1, 44100);
      const whole = await decodeCtx.decodeAudioData(await res.arrayBuffer());
      const buffer = light && 'fret' in note ? shorten(whole, LIGHT_SECONDS) : whole;
      return { note, buffer, offset: leadingSilence(buffer) };
    } catch (err) {
      stopMirror(); // the next try comes from this site
      if (attempt >= 2) throw new Error(`Failed to load guitar sound ${note.file}: ${(err as Error).message}`);
      await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
    }
  }
}

/** All recordings of one sound (by file), six at a time. Loading another set lets this one go. */
export function loadGuitarSamples(sound: GuitarSound, light = false): Promise<Map<string, LoadedGuitarSample>> {
  const set = setOf(sound);
  if (cached?.set === set && cached.light === light) return cached.files;
  const files = loadManifest().then(async (m) => {
    const all: readonly (GuitarSampleNote | GuitarStringNote)[] = set === 'strings' ? m.strings.notes : m.sounds.acoustic.notes;
    if (!all.length) throw new Error(`No recordings for the ${sound} guitar sound`);
    const notes = !light ? all : set === 'strings' ? lightStrings(m.strings.notes) : lightTakes(m.sounds.acoustic.notes);
    const out = new Map<string, LoadedGuitarSample>();
    let next = 0;
    await Promise.all(
      Array.from({ length: Math.min(6, notes.length) }, async () => {
        while (next < notes.length) {
          const n = notes[next++];
          out.set(n.file, await fetchDecode(n, light));
        }
      }),
    );
    return out;
  });
  cached = { set, light, files };
  files.catch(() => {
    if (cached?.files === files) cached = null;
  });
  return files;
}
