/**
 * Matches the guitar sound to the guitar in the song's recording: every guitar, pickup and amp has its own balance of
 * lows, mids and highs, and the site's sound with that balance sounds like the same guitar. A few seconds of the tab are
 * played silently and compared, octave by octave, with the same seconds of the recording's guitar; the difference
 * becomes seven equalizer settings and a level that keeps the loudness (GuitarPart.tone, one set per sound).
 */
import { decodeToRate, mixToMono } from '../transcription/decode';
import { RealFFT } from '../separation/dsp';
import { GuitarSynth, TONE_BANDS } from './synth';
import type { GuitarNote, GuitarPart, GuitarSound, SongGuitar } from './types';

/** how far each may be turned down and up (dB): a separated guitar still has some bass and cymbals at the ends */
const MOST_CUT = -12;
const MOST_BOOST = [3, 5, 7, 7, 7, 6, 4];
/** the part of the difference that is taken (all of it would also copy the room and the other instruments) */
const AMOUNT = 0.8;
/** how much of the tab is compared (s) */
const LISTEN = 16;
const FRAME = 4096;
const RATE = 22050;

/** Level of each band (dB) over the loud half of the recording's frames. */
export function bandLevels(x: Float32Array, rate: number): number[] {
  const fft = new RealFFT(FRAME);
  const win = Float32Array.from({ length: FRAME }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / FRAME));
  const re = new Float64Array(FRAME / 2 + 1);
  const im = new Float64Array(FRAME / 2 + 1);
  const buf = new Float64Array(FRAME);
  const frames: { all: number; bands: number[] }[] = [];
  const edges = TONE_BANDS.map((f) => [Math.max(1, Math.round((f / Math.SQRT2) * (FRAME / rate))), Math.min(FRAME / 2, Math.round(f * Math.SQRT2 * (FRAME / rate)))]);
  for (let at = 0; at + FRAME <= x.length; at += FRAME / 2) {
    for (let i = 0; i < FRAME; i++) buf[i] = x[at + i] * win[i];
    fft.forward(buf, re, im);
    const bands = edges.map(([a, b]) => {
      let s = 0;
      for (let k = a; k < b; k++) s += re[k] * re[k] + im[k] * im[k];
      return s;
    });
    frames.push({ bands, all: bands.reduce((a, b) => a + b, 0) });
  }
  frames.sort((a, b) => b.all - a.all);
  const loud = frames.slice(0, Math.max(1, frames.length >> 1));
  return TONE_BANDS.map((_, b) => 10 * Math.log10(loud.reduce((s, f) => s + f.bands[b] / (f.all + 1e-12), 0) / loud.length + 1e-9));
}

/** The settings that bring a sound (its band levels) to the recording's: seven gains and the level that keeps it as loud (dB). */
export function toneBetween(recording: readonly number[], sound: readonly number[]): number[] {
  const diff = recording.map((r, i) => r - sound[i]);
  // compared around the middle, where a guitar's notes are
  const mid = (diff[1] + diff[2] + diff[3] + diff[4]) / 4;
  const gains = diff.map((d, i) => Math.max(MOST_CUT, Math.min(MOST_BOOST[i], AMOUNT * (d - mid))));
  // (the ear hears the mids and highs louder than the lows)
  const ear = [0.2, 0.5, 0.8, 1, 1.3, 1.6, 1.1];
  const power = (g: readonly number[]) => sound.reduce((s, l, i) => s + ear[i] * 10 ** ((l + g[i]) / 10), 0);
  const level = 10 * Math.log10(power(gains.map(() => 0)) / power(gains));
  return [...gains, Math.max(-9, Math.min(9, level))].map((g) => Math.round(g * 10) / 10);
}

/** The part's settings for a sound (null: never measured, or damaged). */
export function toneOf(part: Pick<GuitarPart, 'tone'> | null | undefined, sound: GuitarSound): number[] | null {
  const t = part?.tone?.[sound];
  return Array.isArray(t) && t.length === TONE_BANDS.length + 1 && t.every((g) => Number.isFinite(g) && Math.abs(g) <= 15) ? t : null;
}

/** Where `seconds` of the tab have the most playing in them. */
export function busiest(notes: readonly Pick<GuitarNote, 'start' | 'dur'>[], seconds = LISTEN): number {
  const at = [...notes].sort((a, b) => a.start - b.start);
  let best = 0;
  let from = at[0]?.start ?? 0;
  for (let i = 0; i < at.length; i++) {
    let s = 0;
    for (let k = i; k < at.length && at[k].start < at[i].start + seconds; k++) s += Math.min(at[k].dur, 1);
    if (s > best + 1e-9) [best, from] = [s, at[i].start];
  }
  return Math.max(0, from - 0.05);
}

/** Listens and compares; gives the change to the song's guitar data (null: stopped, or it can't be done here). */
export async function matchTone(guitar: Blob, part: GuitarPart, sound: GuitarSound, signal: AbortSignal): Promise<((g: SongGuitar) => SongGuitar) | null> {
  try {
    const from = busiest(part.notes);
    const notes = part.notes.filter((n) => n.start >= from && n.start < from + LISTEN);
    if (notes.length < 8) return null;
    const heard = mixToMono(await decodeToRate(guitar, RATE)).slice(Math.round(from * RATE), Math.round((from + LISTEN) * RATE));
    if (signal.aborted) return null;
    const ctx = new OfflineAudioContext(1, LISTEN * 44100, 44100);
    const synth = new GuitarSynth(ctx, ctx.destination, 0.5, sound);
    synth.setStrings(notes, false);
    await synth.ready;
    // our own strings (the recordings couldn't load) are not what will play
    if (signal.aborted || !synth.hasRecordings) return null;
    for (const n of notes) {
      synth.noteOn(n.midi, n.vel, n.start - from, n.id);
      synth.noteOff(n.midi, n.start + n.dur - from, n.id);
    }
    const played = (await ctx.startRendering()).getChannelData(0);
    synth.dispose();
    if (signal.aborted) return null;
    const tone = toneBetween(bandLevels(heard, RATE), bandLevels(played, 44100));
    return (g) => ({ ...g, parts: g.parts.map((p) => (p.id === part.id ? { ...p, tone: { ...p.tone, [sound]: tone } } : p)) });
  } catch {
    return null; // the sound plays with its own tone
  }
}
