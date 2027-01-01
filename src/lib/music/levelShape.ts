/**
 * What makes Easy and Medium easy to play and still the song (difficulty.ts): the tune fitted into simple
 * rhythm as a whole, a second left-hand note so the harmony is heard, and a left hand that stays in one place.
 */
import type { Note, TempoInfo } from './types';
import { beatPeriodAt, beatToTime, timeToBeat } from './beats';
import { newNoteId, sortNotes } from './cleanup';

/** Tuning (measured on POP909's tunes and chords, see difficulty.ts). */
export const LEVEL_SHAPE = {
  /** Fit the whole tune into the grid (fitTune) instead of keeping the loudest note of each slot. */
  fitTune: true,
  /** Tune notes closer together than this (s) are hard for a beginner; much closer ones are not kept. */
  comfortGap: 0.26,
  tightGap: 0.19,
  /** Left hand on Easy: a second note of the harmony over the bass where it lasts long enough. */
  partner: true,
  /** Shortest bass note that gets one (s). */
  partnerMin: 0.55,
  /** Thirds sound muddy below this key (A2): a fifth there. */
  thirdFloor: 45,
  /** Share of the bass note's time the second note's pitch must sound in the music. */
  partnerSupport: 0.12,
  /** Easy: the low note of a broken chord rings on under the rest of it (ringingBass). */
  ringBass: true,
  /** Easy's bass is held over a silence of up to this many beats. */
  holdBeats: 1,
  /** … and a bass that stays the same is struck again with the music once a bar. */
  restrikeBass: true,
  /** The tune is picked by the tune finder (tuneNet.ts), where the notes come from a piano. */
  netTune: true,
  /** Medium: chord notes under the tune on the beats only, few notes between tune notes, a left hand without fast leaps. */
  calmMedium: true,
  /** Medium's strikes of one hand that aren't the tune are at least this far apart (s). */
  mediumGap: 0.24,
  /** Medium: a lone left-hand note on the beat gets a second note of the harmony where the next strikes don't bring it. */
  mediumFill: true,
  mediumFillMin: 0.42,
  /** A left-hand leap over an octave needs this long (s), or one of its ends moves an octave. */
  leapTime: 0.7,
};

/**
 * A single line fitted into `div` grid steps per beat: which notes stay and on which step, chosen for the line as a
 * whole. Notes on the beat, long and loud ones count most; a note may move to a free step next to it (the last 16th of
 * a beat to its off-beat 8th), so a dotted rhythm gets simpler and keeps its notes. Steps are used once, in order.
 */
export function fitTune(line: Note[], tempo: TempoInfo, div: number): { n: Note; slot: number; end: number }[] {
  const ns = sortNotes(line).filter((n) => Number.isFinite(n.start) && Number.isFinite(n.dur));
  if (!ns.length) return [];
  const P = LEVEL_SHAPE;
  const vels = ns.map((n) => n.vel).sort((a, b) => a - b);
  const medVel = Math.max(0.05, vels[vels.length >> 1]);
  const at = ns.map((n) => timeToBeat(tempo.beats, n.start, tempo.bpm) * div);
  const first = Math.floor(Math.min(...at)) - 1;
  const size = Math.ceil(Math.max(...at)) + 3 - first;
  // best value of a choice whose last note sits on this step, and that choice (a linked list)
  const val = new Float64Array(size).fill(-Infinity);
  const links: { i: number; slot: number; prev: number }[] = [];
  const linkOf = new Int32Array(size).fill(-1);
  // best over all steps up to one that no later note can change any more
  let settled = -1;
  let settledVal = 0;
  let settledLink = -1;
  for (let i = 0; i < ns.length; i++) {
    const n = ns[i];
    const beat = beatPeriodAt(tempo.beats, n.start, tempo.bpm);
    const step = beat / div;
    const p = at[i] - first;
    const nearest = Math.round(p);
    const onBeat = Math.abs(at[i] / div - Math.round(at[i] / div)) * div < 0.25;
    const repeat = i > 0 && ns[i - 1].midi === n.midi && n.start - ns[i - 1].start < step * 0.8;
    const worth = 1 + 0.35 * Math.min(1.5, n.vel / medVel) + 0.5 * Math.min(1, n.dur / beat) + (onBeat ? 0.5 : 0) - (repeat ? 0.5 : 0);
    const upTo = Math.max(-1, Math.floor(p) - 4);
    for (; settled < upTo; settled++) {
      const k = settled + 1;
      if (val[k] > settledVal) [settledVal, settledLink] = [val[k], linkOf[k]];
    }
    const options: { k: number; v: number; prev: number }[] = [];
    for (const k of [nearest - 1, nearest, nearest + 1]) {
      const off = Math.abs(k - p);
      if (off > 0.56 || k < 0 || k >= size) continue;
      let best = settledVal;
      let prev = settledLink;
      for (let q = settled + 1; q < k; q++) {
        if (!(val[q] > -Infinity)) continue;
        const gap = (k - q) * step;
        const v = val[q] - (gap < P.tightGap ? (gap < P.tightGap * 0.85 ? 2.6 : 1.3) : gap < P.comfortGap ? 0.35 : 0);
        if (v > best) [best, prev] = [v, linkOf[q]];
      }
      options.push({ k, v: best + worth - 0.9 * off, prev });
    }
    for (const o of options) {
      if (o.v <= val[o.k]) continue;
      val[o.k] = o.v;
      links.push({ i, slot: o.k, prev: o.prev });
      linkOf[o.k] = links.length - 1;
    }
  }
  let best = settledVal;
  let link = settledLink;
  for (let k = settled + 1; k < size; k++) if (val[k] > best) [best, link] = [val[k], linkOf[k]];
  const kept: { i: number; slot: number }[] = [];
  for (let l = link; l >= 0; l = links[l].prev) kept.push({ i: links[l].i, slot: links[l].slot + first });
  kept.reverse();
  // a kept note covers the ones left out after it, so the line has no holes
  return kept.map((x, j) => {
    const to = j + 1 < kept.length ? kept[j + 1].i : ns.length;
    let end = 0;
    for (let i = x.i; i < to; i++) end = Math.max(end, i === x.i || ns[i].start - end < 0.1 ? ns[i].start + ns[i].dur : 0);
    return { n: ns[x.i], slot: x.slot, end };
  });
}

/** fitTune as notes: starts on their steps, ends on the grid, one at a time. */
export function fittedLine(line: Note[], tempo: TempoInfo, div: number, strength: number): Note[] {
  const fit = fitTune(line, tempo, div);
  const T = (slot: number) => beatToTime(tempo.beats, slot / div, tempo.bpm);
  const out: Note[] = [];
  fit.forEach(({ n, slot, end }) => {
    const target = T(slot);
    const step = beatPeriodAt(tempo.beats, n.start, tempo.bpm) / div;
    // a note moved to another step goes all the way there; the others as far as the beats are trusted
    const moved = Math.abs(target - n.start) > 0.5 * step;
    const start = Math.max(0, moved ? target : n.start + (target - n.start) * strength);
    const endSlot = Math.max(slot + 1, Math.round(timeToBeat(tempo.beats, end, tempo.bpm) * div));
    const stop = end + (T(endSlot) - end) * strength;
    const prev = out[out.length - 1];
    if (prev && start - prev.start < 0.02) return;
    if (prev) prev.dur = Math.max(0.06, Math.min(prev.dur, start - prev.start - 0.01));
    out.push({ ...n, start, dur: Math.max(step * 0.9, stop - start), hand: 'R' });
  });
  return out;
}

/**
 * Easy's left hand with a second note of the harmony: for each bass note held long enough, the third or fifth above it
 * that the music itself sounds most meanwhile (nothing made up), when it stays clear of the right hand.
 */
export function withPartners(bass: Note[], music: Note[], right: Note[]): Note[] {
  const P = LEVEL_SHAPE;
  const all = sortNotes(music);
  const rh = sortNotes(right);
  const longest = all.reduce((m, n) => Math.max(m, n.dur), 0);
  const longestR = rh.reduce((m, n) => Math.max(m, n.dur), 0);
  const out: Note[] = [];
  let j = 0;
  let r = 0;
  for (const b of sortNotes(bass)) {
    out.push(b);
    if (b.dur < P.partnerMin) continue;
    const a = b.start;
    const z = b.start + b.dur;
    while (j < all.length && all[j].start < a - longest) j++;
    while (r < rh.length && rh[r].start < a - longestR) r++;
    const sound = new Float64Array(12);
    for (let k = j; k < all.length && all[k].start < z; k++) {
      const n = all[k];
      const t = Math.min(z, n.start + n.dur) - Math.max(a, n.start);
      if (t > 0) sound[n.midi % 12] += t * (0.5 + n.vel);
    }
    let low = Infinity;
    // not where the accompaniment is a single line as slow as this one
    let more = -1;
    for (let k = j; k < all.length && all[k].start < z - 0.05; k++) if (all[k].start > a - 0.05) more++;
    for (let k = r; k < rh.length && rh[k].start < z; k++) if (rh[k].start + rh[k].dur > a + 0.03) low = Math.min(low, rh[k].midi);
    if (more < 1) continue;
    let pick = 0;
    let bestS = 0;
    for (const [iv, like] of [[4, 1.25], [3, 1.25], [7, 1], [5, 0.5]] as const) {
      if (iv < 5 && b.midi < P.thirdFloor) continue;
      if (b.midi + iv > low - 2) continue;
      const s = sound[(b.midi + iv) % 12] / (z - a);
      if (s < P.partnerSupport) continue;
      if (s * like > bestS) [bestS, pick] = [s * like, iv];
    }
    if (pick) out.push({ ...b, id: newNoteId(), midi: b.midi + pick, vel: Math.max(0.1, b.vel - 0.06) });
  }
  return sortNotes(out);
}

/**
 * A left hand without quick leaps of more than an octave: where two strikes are far apart and close in time, one of
 * them moves by an octave (the low one up, or else the high one down), chosen for the whole part at once. `groups`:
 * the strikes in time order, each with its lowest note first. `roof`: the lowest right-hand note at a time.
 */
export function withoutFastLeaps(groups: Note[][], roof: (t: number) => number): Note[][] {
  const P = LEVEL_SHAPE;
  const SHIFTS = [0, 12, -12];
  const COST = [0, 0.8, 1.1];
  let prev: number[] = [];
  const back: number[][] = [];
  groups.forEach((g, i) => {
    const low = g[0].midi;
    const high = Math.max(...g.map((n) => n.midi));
    const top = roof(g[0].start);
    const now = SHIFTS.map((sh, s) => {
      let c = COST[s];
      if (sh && (low + sh < 33 || high + sh > Math.min(67, top - 2))) c += 50;
      return c;
    });
    if (!i) {
      prev = now;
      back.push([0, 0, 0]);
      return;
    }
    const before = groups[i - 1];
    const dt = g[0].start - before[0].start;
    const from: number[] = [];
    const next = now.map((c, s) => {
      let best = Infinity;
      SHIFTS.forEach((ps, q) => {
        const d = Math.abs(low + SHIFTS[s] - before[0].midi - ps);
        const v = prev[q] + (d > 12 && dt < P.leapTime ? 1.5 + (d - 12) * 0.05 : 0) + (d === 0 && SHIFTS[s] !== ps ? 0.3 : 0);
        if (v < best) [best, from[s]] = [v, q];
      });
      return best + c;
    });
    prev = next;
    back.push(from);
  });
  const out = groups.map((g) => g);
  let s = prev.indexOf(Math.min(...prev));
  for (let i = groups.length - 1; i >= 0; i--) {
    const sh = SHIFTS[s];
    if (sh) out[i] = groups[i].map((n) => ({ ...n, midi: n.midi + sh }));
    s = back[i][s];
  }
  return out;
}

/**
 * Medium's left hand (strikes in time order, lowest note first; changed in place): a note struck alone on a beat, with
 * no other note of this hand for the rest of the beat, gets the third, fifth or sixth above it that the music sounds then,
 * where the right hand (`right`, in time order) leaves the harmony incomplete.
 */
export function fillLeft(groups: Note[][], music: Note[], right: Note[], roof: (t: number) => number, onBeat: (t: number) => boolean): void {
  const all = sortNotes(music);
  const longest = all.reduce((m, n) => Math.max(m, n.dur), 0);
  let j = 0;
  let r = 0;
  groups.forEach((g, i) => {
    const b = g[0];
    const a = b.start;
    while (j < all.length && all[j].start < a - longest) j++;
    if (g.length > 1 || !onBeat(a)) return;
    const next = groups[i + 1]?.[0].start ?? Infinity;
    const z = Math.min(next, a + 1);
    if (z - a < LEVEL_SHAPE.mediumFillMin) return;
    while (r < right.length && right[r].start < a - 4) r++;
    const heard = new Set([b.midi % 12]);
    for (let k = r; k < right.length && right[k].start < z - 0.05; k++) if (right[k].start + right[k].dur > a + 0.05) heard.add(right[k].midi % 12);
    if (heard.size >= 3) return;
    const sound = new Float64Array(12);
    for (let k = j; k < all.length && all[k].start < z; k++) {
      const t = Math.min(z, all[k].start + all[k].dur) - Math.max(a, all[k].start);
      if (t > 0) sound[all[k].midi % 12] += t * (0.5 + all[k].vel);
    }
    const top = roof(a);
    let pick = 0;
    let best = 0;
    for (const [iv, like] of [[4, 1.3], [3, 1.3], [7, 1], [9, 0.9], [8, 0.9], [12, 0.3]] as const) {
      if (iv < 5 && b.midi < LEVEL_SHAPE.thirdFloor + 3) continue;
      if (b.midi + iv > top - 2 || heard.has((b.midi + iv) % 12)) continue;
      const s = (sound[(b.midi + iv) % 12] / (z - a)) * like;
      if (sound[(b.midi + iv) % 12] / (z - a) >= LEVEL_SHAPE.partnerSupport && s > best) [best, pick] = [s, iv];
    }
    if (pick) g.push({ ...b, id: newNoteId(), midi: b.midi + pick, vel: Math.max(0.1, b.vel - 0.06) });
  });
}

/**
 * A left hand's notes with the low note of each broken chord ringing on under the rest of the chord, as it does with the
 * pedal down: to the end of its half bar (its bar where bars don't halve), and on to the end of the bar while only notes
 * well above it follow. A lower note, or one a step away (a walking bass), ends it.
 */
export function ringingBass(left: Note[], tempo: TempoInfo): Note[] {
  const ns = sortNotes(left);
  const bar = tempo.beatsPerBar;
  const half = bar % 2 === 0 && bar >= 4 ? bar / 2 : bar;
  return ns.map((n, i) => {
    const b = timeToBeat(tempo.beats, n.start, tempo.bpm) - tempo.downbeatIndex + 0.1;
    const first = beatToTime(tempo.beats, Math.floor(b / half) * half + half + tempo.downbeatIndex, tempo.bpm);
    const last = beatToTime(tempo.beats, Math.floor(b / bar) * bar + bar + tempo.downbeatIndex, tempo.bpm);
    let end = last;
    for (let k = i + 1; k < ns.length && ns[k].start < last - 0.05; k++) {
      const m = ns[k];
      if (m.start - n.start < 0.04) continue;
      if (m.midi < n.midi + 3 && m.midi !== n.midi) {
        end = m.start;
        break;
      }
      // a new bass at the half bar, not the chord going on upwards
      if (m.start > first - 0.05 && m.midi < n.midi + 9) {
        end = Math.min(m.start, first);
        break;
      }
    }
    // (a lone note that stops is a rest, not a broken chord)
    const next = ns[i + 1];
    if (!next || next.start > n.start + n.dur + 0.6 * beatPeriodAt(tempo.beats, n.start, tempo.bpm)) return n;
    return end - n.start > n.dur ? { ...n, dur: end - n.start - 0.01 } : n;
  });
}
