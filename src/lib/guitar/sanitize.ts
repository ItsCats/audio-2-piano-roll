/**
 * Song.guitar as read from storage or a project file. Forward compatible: only what this version reads
 * is checked, everything else passes through untouched, so a song saved by a newer version keeps its
 * newer guitar data when this version opens and saves it again.
 *
 *  - a part this version understands (v 1, a known source) has its fields checked: damaged notes are
 *    dropped, duplicate note ids renumbered, a pitch that disagrees with string + fret recomputed from
 *    them (string and fret are what the tab shows); unknown fields of the part and of its notes stay;
 *  - a part from a newer version (v > 1, or a source kind this version doesn't know) is kept exactly as
 *    it is and simply not shown (usablePart);
 *  - unknown fields of Song.guitar itself stay, and so does its `v`.
 *
 * A bad guitar part can never break opening the song: the piano part does not depend on it. Runs in
 * getSong (lib/storage/db.ts) and on project import. Pure: no DOM.
 */
import { GUITAR_SOUNDS, NOTE_FROM, type GuitarBend, type GuitarNote, type GuitarPart, type GuitarSound, type SongGuitar } from './types';
import { MAX_FRET, STANDARD_TUNING } from './tuning';

const finite = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
const DIFF = ['easy', 'medium', 'hard'];
const SOURCE_KINDS = ['transcribed', 'from-piano', 'tab-file'];

/** A part this version can show and edit (v 1 with a known source and a notes list). */
export function usablePart(p: unknown): p is GuitarPart {
  return isObj(p) && p.v === 1 && isObj(p.source) && SOURCE_KINDS.includes(p.source.kind as string) && Array.isArray(p.notes) && typeof p.id === 'string';
}

function source(s: Record<string, unknown>): Record<string, unknown> {
  if (s.kind === 'transcribed') {
    return { ...s, input: s.input === 'mix-other' ? 'mix-other' : 'guitar', model: s.model === 'high' ? 'high' : 'normal', modelId: typeof s.modelId === 'string' ? s.modelId.slice(0, 64) : '' };
  }
  if (s.kind === 'tab-file') return { ...s, format: typeof s.format === 'string' ? s.format.slice(0, 16) : '' };
  return { ...s, level: DIFF.includes(s.level as string) ? s.level : 'hard' };
}

function note(n: unknown, tuning: number[], capo: number): GuitarNote | null {
  if (!isObj(n)) return null;
  const { id, midi, start, dur, vel, string, fret } = n;
  if (!finite(id) || !finite(start) || !finite(dur) || !finite(string) || !finite(fret)) return null;
  if (start < 0 || dur <= 0) return null;
  if (!Number.isInteger(string) || string < 1 || string > tuning.length || !Number.isInteger(fret) || fret < 0 || fret > MAX_FRET) return null;
  // string and fret are what the tab shows: the pitch follows them
  const pitch = tuning[string - 1] + capo + fret;
  const out = { ...n, id, midi: pitch, start, dur, vel: finite(vel) ? Math.max(0, Math.min(1, vel)) : 0.7, string, fret } as GuitarNote & Record<string, unknown>;
  if (!finite(midi) || midi !== pitch) out.midi = pitch;
  if ('finger' in out && ![1, 2, 3, 4].includes(out.finger as number)) delete out.finger;
  if ('fixed' in out && out.fixed !== true) delete out.fixed;
  if ('heard' in out) {
    const h = out.heard as Record<string, unknown> | undefined;
    if (!isObj(h) || !Number.isInteger(h.string) || (h.string as number) < 1 || (h.string as number) > tuning.length || !Number.isInteger(h.fret) || (h.fret as number) < 0 || (h.fret as number) > MAX_FRET) delete out.heard;
  }
  if ('conf' in out) {
    if (finite(out.conf)) out.conf = Math.max(0, Math.min(1, out.conf));
    else delete out.conf;
  }
  if ('how' in out) {
    const h = out.how as unknown;
    const list = (x: unknown, lo: number, hi: number, max: number) => (Array.isArray(x) && x.length && x.length <= max && x.every(finite) ? (x as number[]).map((v) => Math.max(lo, Math.min(hi, v))) : null);
    const env = isObj(h) ? list(h.env, -60, 6, 400) : null;
    const cents = isObj(h) ? list(h.cents, -500, 500, 1000) : null;
    const how = { ...(env ? { env } : {}), ...(cents ? { cents } : {}), ...(isObj(h) && h.legato === true ? { legato: true as const } : {}) };
    if (Object.keys(how).length) out.how = how;
    else delete out.how;
  }
  if ('from' in out && !(NOTE_FROM as readonly unknown[]).includes(out.from)) delete out.from;
  if ('vibrato' in out && out.vibrato !== true) delete out.vibrato;
  if ('bend' in out) {
    const b = out.bend as unknown;
    if (isObj(b) && finite(b.amount) && b.amount > 0 && b.amount <= 4 && finite(b.at) && b.at >= 0 && b.at < dur) {
      const bend: GuitarBend = { amount: Math.round(b.amount * 2) / 2 || 0.5, at: b.at };
      if (finite(b.release) && b.release > b.at && b.release < dur) bend.release = b.release;
      out.bend = bend;
    } else delete out.bend;
  }
  return out;
}

function part(p: Record<string, unknown>): GuitarPart {
  const tuning =
    Array.isArray(p.tuning) && p.tuning.length >= 4 && p.tuning.length <= 8 && p.tuning.every((x) => finite(x) && x >= 20 && x <= 90)
      ? (p.tuning as number[]).map(Math.round)
      : [...STANDARD_TUNING];
  const capo = finite(p.capo) && p.capo >= 0 && p.capo <= 12 ? Math.round(p.capo) : 0;
  const notes = (p.notes as unknown[]).map((n) => note(n, tuning, capo)).filter((n): n is GuitarNote => !!n);
  // note ids are unique within a part (the player and the fix card find notes by id)
  const seen = new Set<number>();
  let next = notes.reduce((m, n) => Math.max(m, Number.isInteger(n.id) ? n.id : 0), 0) + 1;
  for (const n of notes) {
    if (!Number.isInteger(n.id) || seen.has(n.id)) n.id = next++;
    seen.add(n.id);
  }
  notes.sort((a, b) => a.start - b.start || a.string - b.string);
  return {
    ...p,
    v: 1,
    id: (p.id as string).slice(0, 64),
    name: typeof p.name === 'string' && p.name.trim() ? p.name.slice(0, 60) : 'Guitar',
    tuning,
    capo,
    source: source(p.source as Record<string, unknown>),
    estimated: p.estimated === true,
    notes,
    createdAt: finite(p.createdAt) ? p.createdAt : 0,
  } as GuitarPart;
}

/** Song.guitar from stored data, or null when there is nothing to keep (absent or damaged). */
export function sanitizeGuitarData(g: unknown): SongGuitar | null {
  if (!isObj(g)) return null;
  // a newer version's guitar data, laid out differently: kept as it is (nothing is shown)
  if (finite(g.v) && g.v > 1) return g as unknown as SongGuitar;
  if (!Array.isArray(g.parts)) return null;
  const parts = g.parts.filter(isObj).map((p) => (usablePart(p) ? part(p) : (p as unknown as GuitarPart)));
  if (!parts.length) return null;
  const out = { ...g, parts } as SongGuitar & Record<string, unknown>;
  if ('active' in out && !(typeof out.active === 'string' && parts.some((p) => p.id === out.active))) delete out.active;
  if (!('v' in out)) (out as Record<string, unknown>).v = 1;
  return out;
}

/** Repairs `song.guitar` in place (removes it when nothing is left to keep). Songs without it are untouched. */
export function sanitizeGuitar(song: { guitar?: SongGuitar }): void {
  if (!('guitar' in song)) return;
  const g = sanitizeGuitarData(song.guitar);
  if (g) song.guitar = g;
  else delete song.guitar;
}

/** The part's playback sound (absent, or a newer version's value this one doesn't know: clean electric). */
export function partSound(part: Pick<GuitarPart, 'sound'> | null | undefined): GuitarSound {
  const s = part?.sound;
  return s && (GUITAR_SOUNDS as readonly unknown[]).includes(s) ? s : 'clean';
}

/** The part the Guitar view shows: the active one if this version can show it, else the first it can (null: none). */
export function activePart(g: SongGuitar | undefined): GuitarPart | null {
  if (!g || g.v !== 1 || !Array.isArray(g.parts)) return null;
  const usable = g.parts.filter(usablePart);
  return usable.find((p) => p.id === g.active) ?? usable[0] ?? null;
}

/** The song has a guitar part this version can show. */
export const hasGuitarPart = (song: { guitar?: SongGuitar } | null | undefined): boolean => !!activePart(song?.guitar);

/** Song.guitar with one part replaced (the others, newer ones included, untouched). */
export function withPart(g: SongGuitar, next: GuitarPart): SongGuitar {
  return { ...g, parts: g.parts.map((p) => (p.id === next.id ? next : p)) };
}

/** Song.guitar without one part (undefined when no part is left). */
export function withoutPart(g: SongGuitar, id: string): SongGuitar | undefined {
  const parts = g.parts.filter((p) => p.id !== id);
  if (!parts.length) return undefined;
  const out = { ...g, parts };
  if (out.active === id) delete out.active;
  return out;
}
