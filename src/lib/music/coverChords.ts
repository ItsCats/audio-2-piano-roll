/**
 * Cover v2 chords (music/cover.ts findChords finds the triads): 7ths, sus chords and slash chords on
 * the band's own bass note, and no chord changes on passing notes. Every rule reads the window's
 * sound profile (cover.ts windowProfiles: how long and loud each pitch class sounds, the low notes
 * apart), so a chord can be explained: "C/E because E is 70 % of the bass", "G7 because F sounds 15 %
 * of the window".
 */
import type { KeyInfo } from './types';
import { type Chord, type WindowProfile, chordPcs, diatonicAt, triadFit } from './cover';

/** Tuning of the chord extras (odd Slakh band songs; confirmed on the even ones). */
export const COVER_CHORDS = {
  /** A 7th is added when it carries at least this share of the window's sound … */
  seventhMin: 0.12,
  /** … and at least this share of the weakest triad tone's. */
  seventhVsTriad: 0.5,
  /** A dominant 7th (♭7 over a major triad) outside the key needs this much. */
  dominantMin: 0.16,
  /** Sus chord: the third under this share of the sound, the 2nd / 4th at least `susMin`. */
  susThirdMax: 0.035,
  susMin: 0.1,
  /** Slash chord: the band's bass note carries at least this share of the low notes … */
  slashMin: 0.5,
  /** … or this much when it isn't a chord tone (a pedal bass, F/G). 0 = chord tones only. */
  slashOther: 0.7,
  /** The low notes must sound at least this share of the window (else no slash: no real bass). */
  slashBassSound: 0.15,
  /**
   * Inversion: a triad read on the band's bass note whose 5th isn't heard (under `invFifthMax`) is
   * the triad over that bass (C/E, not Em) when that triad's tones carry `invMargin` more of the sound.
   */
  invFifthMax: 0.03,
  invMargin: 0.15,
  /**
   * A chord between two windows of the same chord is a passing chord (kept as that chord) when that
   * chord fits its window within this much of its own best fit.
   */
  passMargin: 0.12,
};

const share = (p: WindowProfile, pc: number) => (p.total > 0 ? p.w[((pc % 12) + 12) % 12] / p.total : 0);

/** The major scale of a key (a minor key's relative major: its natural minor notes). */
function scaleOf(key: KeyInfo | undefined): Set<number> | null {
  if (!key) return null;
  const tonic = key.mode === 'major' ? key.tonic : (key.tonic + 3) % 12;
  const s = new Set([0, 2, 4, 5, 7, 9, 11].map((d) => (tonic + d) % 12));
  // harmonic minor's raised 7th (the major V's third)
  if (key.mode === 'minor') s.add((key.tonic + 11) % 12);
  return s;
}

/**
 * 7th, sus and slash for each chord, from its window's profile (`profiles[i]` for `chords[i]`). A 7th
 * or a sus note must be heard clearly (COVER_CHORDS); the slash bass is the band's main low note when
 * it carries most of the low sound.
 */
export function refineChords(chords: (Chord | null)[], profiles: WindowProfile[], key: KeyInfo | undefined | (KeyInfo | undefined)[], P = COVER_CHORDS): (Chord | null)[] {
  return chords.map((c, i) => {
    if (!c) return c;
    const p = profiles[i];
    const k = Array.isArray(key) ? key[i] : key;
    const scale = scaleOf(k);
    const out: Chord = { start: c.start, end: c.end, root: c.root, third: c.third, ...inversionOf(c, p, scale, P) };
    const at = (iv: number) => share(p, out.root + iv);
    // sus: no third heard, a clear 2nd or 4th instead
    if (at(3) < P.susThirdMax && at(4) < P.susThirdMax) {
      const s2 = at(2);
      const s4 = at(5);
      if (Math.max(s2, s4) >= P.susMin) out.sus = s4 >= s2 ? 5 : 2;
    }
    // 7th: as strong as half the weakest triad tone, and in the key (a dominant 7th may leave it)
    const weakest = Math.min(at(0), at(out.sus ?? out.third), at(7));
    const b7 = at(10);
    const M7 = at(11);
    const inKey = (iv: number) => !scale || scale.has((out.root + iv) % 12);
    if (!out.sus || out.sus === 5) {
      if (out.third === 4 && M7 >= P.seventhMin && M7 > b7 && M7 >= P.seventhVsTriad * weakest && inKey(11)) out.seventh = 11;
      else if (b7 >= P.seventhMin && b7 >= P.seventhVsTriad * weakest && (inKey(10) || (out.third === 4 && b7 >= P.dominantMin))) out.seventh = 10;
    }
    // slash: the band's bass note, when it's not the root and carries most of the low sound
    const { pc: bp, share: bShare } = mainBass(p, P);
    if (bp >= 0 && bp !== out.root) {
      const tone = chordPcs(out).includes(bp);
      if ((tone && bShare >= P.slashMin) || (P.slashOther > 0 && bShare >= P.slashOther && (!scale || scale.has(bp)))) out.bass = bp;
    }
    return out;
  });
}

/** The main low note's pitch class and its share of the low sound (-1 without a real bass). */
function mainBass(p: WindowProfile, P = COVER_CHORDS): { pc: number; share: number } {
  if (!(p.bassTotal > 0) || p.bassTotal < P.slashBassSound * p.total) return { pc: -1, share: 0 };
  let bp = 0;
  for (let q = 1; q < 12; q++) if (p.bw[q] > p.bw[bp]) bp = q;
  return { pc: bp, share: p.bw[bp] / p.bassTotal };
}

/**
 * A triad read on its bass note (the bass made it the root) with no 5th heard: the in-key triad that
 * has that bass as its 3rd or 5th, when its tones carry clearly more of the sound (the root and third
 * of the new chord). Undefined: keep the chord.
 */
function inversionOf(c: Chord, p: WindowProfile, scale: Set<number> | null, P = COVER_CHORDS): Pick<Chord, 'root' | 'third'> | undefined {
  if (share(p, c.root + 7) >= P.invFifthMax) return undefined;
  const b = mainBass(p, P);
  if (b.pc !== c.root || b.share < P.slashMin) return undefined;
  const own = share(p, c.root) + share(p, c.root + c.third);
  let best: Pick<Chord, 'root' | 'third'> | undefined;
  let bestFit = own + P.invMargin;
  for (let r = 0; r < 12; r++)
    for (const t of [3, 4] as const) {
      if (r === c.root || ![t, 7].some((iv) => (r + iv) % 12 === c.root)) continue;
      if (scale && ![r, r + t, r + 7].every((x) => scale.has(x % 12))) continue;
      const fit = share(p, r) + share(p, r + t) + share(p, r + 7);
      if (fit >= bestFit) {
        bestFit = fit;
        best = { root: r, third: t };
      }
    }
  return best;
}

const sameChord = (a: Chord | null, b: Chord | null) => !!a && !!b && a.root === b.root && a.third === b.third && a.sus === b.sus && a.seventh === b.seventh;

/**
 * Passing chords: a window whose chord differs from the same chord on both sides (A B A) plays A when
 * A explains that window's sound nearly as well (within `passMargin` of its own triad's fit), so the
 * cover doesn't jump to a chord for one passing note. The window keeps its own slash bass when A has
 * that bass as a chord tone.
 */
export function smoothChords(chords: (Chord | null)[], profiles: WindowProfile[], key: KeyInfo | undefined | (KeyInfo | undefined)[], P = COVER_CHORDS): (Chord | null)[] {
  const dia = diatonicAt(key);
  const out = chords.map((c) => (c ? { ...c } : c));
  for (let i = 1; i + 1 < out.length; i++) {
    const a = out[i - 1];
    const b = out[i];
    const c = out[i + 1];
    if (!a || !b || !c || sameChord(a, b) || !sameChord(a, c)) continue;
    const p = profiles[i];
    const own = triadFit(p, b.root, b.third, dia(i));
    const theirs = triadFit(p, a.root, a.third, dia(i));
    if (theirs < own - P.passMargin) continue;
    const next: Chord = { start: b.start, end: b.end, root: a.root, third: a.third };
    if (a.seventh) next.seventh = a.seventh;
    if (a.sus) next.sus = a.sus;
    const bass = b.bass ?? b.root;
    if (bass !== a.root && chordPcs(next).includes(bass) && b.bass !== undefined) next.bass = bass;
    else if (a.bass !== undefined) next.bass = a.bass;
    out[i] = next;
  }
  return out;
}

const NAMES = ['C', 'D♭', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];

/** The chord's name as a pianist reads it: C, Am, G7, Fmaj7, Am7, Dsus4, C/E. */
export function chordName(c: Chord): string {
  const r = NAMES[c.root];
  let q = '';
  if (c.sus) q = c.seventh === 10 ? `7sus${c.sus === 5 ? 4 : 2}` : `sus${c.sus === 5 ? 4 : 2}`;
  else if (c.third === 3) q = c.seventh === 10 ? 'm7' : c.seventh === 11 ? 'm(maj7)' : 'm';
  else q = c.seventh === 10 ? '7' : c.seventh === 11 ? 'maj7' : '';
  return `${r}${q}${c.bass !== undefined && c.bass !== c.root ? `/${NAMES[c.bass]}` : ''}`;
}
