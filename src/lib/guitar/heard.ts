/** What was measured of a note in the recording (transcribe/expression.ts), as it is stored. */
import type { NoteHow } from './types';
import type { NoteExpression } from './transcribe/expression';

/** A note's length (s): as heard, but never ending before its bend does. */
export function heardLength(seconds: number, bend?: { at: number; release?: number }): number {
  const least = bend ? (bend.release ?? bend.at) + 0.05 : 0.03;
  return Math.max(0.03, Math.round(Math.max(least, seconds) * 1e4) / 1e4);
}

/** What was heard of a note, as it is stored (nothing when there is nothing to say). */
export function howOf(h: NoteExpression | undefined): { how?: NoteHow } {
  if (!h || !(h.env.length || h.cents || h.legato)) return {};
  return { how: { ...(h.env.length ? { env: h.env } : {}), ...(h.cents ? { cents: h.cents } : {}), ...(h.legato ? { legato: true as const } : {}) } };
}

/** The velocity the guitar sound (synth.ts: gain 0.25 + 0.75 v²) plays at a level `db` under the loudest notes. */
export function velocityOf(db: number): number {
  const gain = 10 ** (Math.max(-12, db) / 20);
  return Math.round(Math.sqrt(Math.max(0.01, (gain - 0.25) / 0.75)) * 100) / 100;
}
