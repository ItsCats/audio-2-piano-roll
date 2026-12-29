/**
 * How each note was played: the tab model only says which fret and about when, so its notes all sound alike.
 * Here the recording is heard once more with the notes known, and every note gets
 *  - its loudness, against the loudest notes of the recording;
 *  - how long it really rang: the model lets go of a note when it is no longer sure of it, long before (or
 *    after) the string is quiet;
 *  - how it faded (an amp's sustain holds a note, a palm mute kills it);
 *  - how its pitch moved: vibrato, bends, slides, a string a little sharp;
 *  - whether it was picked, or came from the note before on the same string (hammer-on, pull-off, slide).
 *
 * Method: a short-time Fourier transform (93 ms windows, the model's frame rate). A note's harmonics are
 * followed from its start; harmonics another sounding note shares are left out. The pitch comes from how fast
 * each harmonic's phase turns, which is far finer than the transform's own bins.
 */
import { FFT } from './cqt';
import { FPS } from './decode';

const SR = 22050;
const N = 2048;
const HOP = 256;
/** harmonics followed, up to this frequency */
const HARMONICS = 8;
const TOP_HZ = 5200;
/** the stored curves' steps (s) */
export const ENV_STEP = 1 / 16;
export const CENTS_STEP = 1 / 40;
/** a note is over when its harmonics are this far under its loudest moment (dB) */
const OVER_DB = 30;
/** the longest ring followed past the next note elsewhere (s) */
const MAX_RING = 8;

export interface HeardNote {
  /** sounding pitch (MIDI) in the recording */
  pitch: number;
  /** seconds */
  onset: number;
  offset: number;
  string: number;
}

export interface NoteExpression {
  /** loudness of the note's start against the recording's loud notes (dB, 0 or less; -30 at least) */
  db: number;
  /** when the string is quiet, damped or played again (s) */
  offset: number;
  /** level over time against the start (dB), every ENV_STEP */
  env: number[];
  /** pitch over time against the fret (cents), every CENTS_STEP; absent when it stays put */
  cents?: number[];
  /** not picked: hammered on, pulled off or slid to from the note before on the same string */
  legato?: true;
}

const median = (x: number[]) => {
  if (!x.length) return 0;
  const s = [...x].sort((a, b) => a - b);
  return s[s.length >> 1];
};
const wrap = (p: number) => p - 2 * Math.PI * Math.round(p / (2 * Math.PI));

interface Track {
  n: HeardNote;
  from: number;
  to: number;
  /** the next note on the same string starts here (frame) */
  next: number;
  f0: number;
  dev: number;
  /** power of each harmonic per frame, HARMONICS a frame; NaN: another note's harmonic is there too */
  power: number[];
  frames: number;
  /** heard dying away: its harmonics no longer cover others' */
  gone: boolean;
  peak: number;
  quiet: number;
  cents: (number | null)[];
}

/**
 * `cents`: the whole recording's tuning against A = 440. Notes may come in any order; the result is in the
 * same order.
 */
export function measureExpression(audio: Float32Array, notes: readonly HeardNote[], cents = 0, aborted: () => boolean = () => false): NoteExpression[] {
  const frames = Math.floor(audio.length / HOP) + 1;
  const order = notes.map((_, i) => i).sort((a, b) => notes[a].onset - notes[b].onset);
  const tracks: Track[] = notes.map((n) => {
    const from = Math.max(0, Math.round(n.onset * FPS));
    return { n, from, to: Math.min(frames, from + Math.round(MAX_RING * FPS)), next: frames, f0: 440 * 2 ** ((n.pitch - 69) / 12 + cents / 1200), dev: 0, power: [], frames: 0, gone: false, peak: 0, quiet: 0, cents: [] };
  });
  const lastOn = new Map<number, Track>();
  for (const i of order) {
    const t = tracks[i];
    const p = lastOn.get(t.n.string);
    if (p) {
      p.next = Math.max(p.from + 1, t.from);
      p.to = Math.min(p.to, p.next);
    }
    lastOn.set(t.n.string, t);
  }
  const fft = new FFT(N);
  const win = new Float64Array(N);
  for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N);
  const re = new Float64Array(N);
  const im = new Float64Array(N);
  const bins = Math.ceil((TOP_HZ * N) / SR) + 4;
  const mag = new Float64Array(bins);
  let ph = new Float64Array(bins);
  let was = new Float64Array(bins);
  // the pick's own noise: how much the band over the notes jumps, per frame
  const hiss = new Float32Array(frames);
  let hissWas = -100;
  const hz = SR / N;
  let head = 0;
  let active: Track[] = [];
  const byStart = order.map((i) => tracks[i]);
  for (let f = 0; f < frames; f++) {
    if ((f & 1023) === 0 && aborted()) break;
    const at = f * HOP - N / 2;
    for (let i = 0; i < N; i++) {
      const k = at + i;
      re[i] = k >= 0 && k < audio.length ? audio[k] * win[i] : 0;
      im[i] = 0;
    }
    fft.forward(re, im);
    [was, ph] = [ph, was];
    for (let k = 0; k < bins; k++) {
      mag[k] = Math.hypot(re[k], im[k]);
      ph[k] = Math.atan2(im[k], re[k]);
    }
    let e = 0;
    for (let k = Math.round(5500 / hz); k < N / 2; k++) e += re[k] * re[k] + im[k] * im[k];
    const now = 10 * Math.log10(e + 1e-9);
    hiss[f] = f ? now - hissWas : 0;
    hissWas = now;
    while (head < byStart.length && byStart[head].from <= f) active.push(byStart[head++]);
    active = active.filter((t) => f < t.to);
    for (const t of active) {
      let sum = 0;
      const row = new Array<number>(HARMONICS).fill(NaN);
      let sw = 0;
      let sd = 0;
      const got: { d: number; w: number }[] = [];
      const base = t.f0 * 2 ** (t.dev / 12);
      let used = 0;
      for (let h = 1; h <= HARMONICS; h++) {
        const want = h * base;
        if (want > TOP_HZ) break;
        // a harmonic another note also has can't be told apart
        const shared = active.some((o) => {
          if (o === t || o.gone) return false;
          const b = o.f0 * 2 ** (o.dev / 12);
          const g = Math.round(want / b);
          return g >= 1 && g <= HARMONICS + 2 && Math.abs(g * b - want) < 2.2 * hz;
        });
        if (shared) continue;
        let k = Math.round(want / hz);
        const reach = Math.max(1, Math.min(3, Math.round((want * 0.035) / hz)));
        let best = k;
        for (let j = Math.max(1, k - reach); j <= Math.min(bins - 2, k + reach); j++) if (mag[j] > mag[best]) best = j;
        k = best;
        used++;
        sum += mag[k] * mag[k];
        row[h - 1] = mag[k] * mag[k];
        if (f === 0 || mag[k] < mag[k - 1] || mag[k] < mag[k + 1]) continue;
        const turn = (2 * Math.PI * k * HOP) / N;
        const real = (k + (wrap(ph[k] - was[k] - turn) * N) / (2 * Math.PI * HOP)) * hz;
        const d = 12 * Math.log2(real / (h * t.f0));
        if (Number.isFinite(d) && Math.abs(d - t.dev) < 0.8) got.push({ d, w: mag[k] * Math.sqrt(h) });
      }
      let dev: number | null = null;
      if (got.length) {
        const s = [...got].sort((a, b) => a.d - b.d);
        const half = s.reduce((a, x) => a + x.w, 0) / 2;
        let c = 0;
        const mid = s.find((x) => (c += x.w) >= half)!.d;
        for (const x of s)
          if (Math.abs(x.d - mid) < 0.25) {
            sw += x.w;
            sd += x.w * x.d;
          }
        dev = sd / sw;
        if (Math.abs(dev) < 4.5) t.dev = 0.5 * t.dev + 0.5 * dev;
      }
      t.power.push(...row);
      t.frames++;
      if (used) {
        const level = sum / used;
        t.peak = Math.max(t.peak, level);
        t.quiet = level < t.peak * 10 ** (-OVER_DB / 10) ? t.quiet + 1 : 0;
        if (t.quiet >= 6) t.gone = true;
      }
      t.cents.push(dev === null ? null : dev * 100);
    }
  }
  // each harmonic's strongest moment in the note's first 90 ms
  const starts = tracks.map((t) => {
    const p = new Array<number>(HARMONICS).fill(NaN);
    for (let k = Math.min(1, t.frames - 1); k < Math.min(9, t.frames); k++)
      for (let h = 0; h < HARMONICS; h++) {
        const v = t.power[k * HARMONICS + h];
        if (v >= 0 && !(p[h] >= v)) p[h] = v;
      }
    return p;
  });
  // how this guitar's sound is shared out over the harmonics (low, middle and high notes), from the notes heard
  // whole: it fills in for harmonics another note covers, so a note in a chord isn't taken for a soft one
  const zone = (pitch: number) => (pitch < 52 ? 0 : pitch < 64 ? 1 : 2);
  const shares = [0, 1, 2].map((z) => {
    const whole = starts.filter((p, i) => zone(tracks[i].n.pitch) === z && p.slice(0, 5).every((v) => v >= 0)).map((p) => {
      const sum = p.reduce((a, v) => a + (v >= 0 ? v : 0), 0) || 1;
      return p.map((v) => (v >= 0 ? v / sum : 0));
    });
    return Array.from({ length: HARMONICS }, (_, h) => (whole.length >= 4 ? Math.max(1e-4, median(whole.map((w) => w[h]))) : 0.4 / (h + 1) ** 1.5));
  });
  // (too little of it heard on its own: no telling how loud, but still how it fades)
  const audible = starts.map((p) => p.some((v) => v >= 0));
  const loud = tracks.map((t, i) => {
    let p = 0;
    let share = 0;
    starts[i].forEach((v, h) => {
      if (!(v >= 0)) return;
      p += v;
      share += shares[zone(t.n.pitch)][h];
    });
    return share > 0.06 ? 10 * Math.log10(p / share + 1e-9) : NaN;
  });
  // the level over time against the start, each harmonic against itself (NaN: none to be heard)
  const levels = tracks.map((t, i) => {
    const out = new Float32Array(t.frames);
    for (let k = 0; k < t.frames; k++) {
      let p = 0;
      let ref = 0;
      for (let h = 0; h < HARMONICS; h++) {
        const v = t.power[k * HARMONICS + h];
        if (!(v >= 0) || !(starts[i][h] >= 0)) continue;
        p += v;
        ref += starts[i][h];
      }
      out[k] = ref > 0 ? 10 * Math.log10(p / ref + 1e-6) : NaN;
    }
    return out;
  });
  const heard = loud.filter(Number.isFinite).sort((a, b) => a - b);
  const top = heard.length ? heard[Math.min(heard.length - 1, Math.floor(heard.length * 0.9))] : 0;
  // a note other notes cover whole (an octave in a chord): as loud as what was struck with it, else as usual
  const usual = heard.length ? median(heard) : NaN;
  const guess = tracks.map((t, i) => {
    if (Number.isFinite(loud[i])) return loud[i];
    const mates = loud.filter((l, j) => Number.isFinite(l) && Math.abs(tracks[j].from - t.from) <= 4);
    return mates.length ? median(mates) : usual;
  });
  const stringBefore = new Map<number, Track>();
  const before = new Map<Track, Track>();
  for (const t of byStart) {
    const p = stringBefore.get(t.n.string);
    if (p) before.set(t, p);
    stringBefore.set(t.n.string, t);
  }
  const ends = new Map<Track, number>();
  const out = tracks.map((t, i): NoteExpression => {
    const modelEnd = Math.max(1, Math.round(t.n.offset * FPS) - t.from);
    const db = levels[i];
    const readable = audible[i] && db.slice(0, 12).filter(Number.isFinite).length >= 0.5 * Math.min(db.length, 12);
    let end = Math.min(modelEnd, t.frames || modelEnd);
    if (readable) {
      // quiet for 4 frames in a row, or cut: 14 dB down within 70 ms
      end = t.frames;
      let low = 0;
      let lastDb = 0;
      for (let k = 4; k < t.frames; k++) {
        const v = Number.isFinite(db[k]) ? db[k] : lastDb;
        lastDb = v;
        low = v < -OVER_DB ? low + 1 : 0;
        const past = db[Math.max(1, k - 6)];
        const cut = k > 6 && Number.isFinite(past) && past - v > 14;
        if (low >= 4 || cut) {
          end = Math.max(3, k - (cut ? 3 : 4));
          break;
        }
      }
    }
    // up to the next note on the string: it rang until that one was played
    const gap = t.next - t.from - end;
    if (t.next < frames && gap > 0 && gap <= 4) end = t.next - t.from;
    ends.set(t, t.from + end);
    const env: number[] = [];
    if (readable) {
      let held = 0;
      for (let s = 0; s * ENV_STEP * FPS < end; s++) {
        const c = Math.round(s * ENV_STEP * FPS);
        const around = [...db.slice(Math.max(1, c - 2), c + 3)].filter(Number.isFinite);
        // (covered by other notes for a moment: it goes on as it was)
        if (around.length) held = median(around);
        env.push(s < 2 ? Math.round(Math.max(-3, Math.min(0, held))) : Math.round(Math.max(-40, Math.min(2, held))));
      }
    }
    const pitch: number[] = [];
    if (readable) {
      let last = 0;
      const good = t.cents.map((c, k) => {
        const w = [t.cents[k - 1], c, t.cents[k + 1]].filter((x): x is number => typeof x === 'number');
        return w.length >= 2 ? median(w) : null;
      });
      for (let s = 0; s * CENTS_STEP * FPS < end; s++) {
        const k = Math.round(s * CENTS_STEP * FPS);
        const c = good[k] ?? null;
        // (the first two frames still hear the note before)
        if (c !== null && k >= 2 && Math.abs(c) < 420) last = c;
        else if (k < 2) last = good[2] ?? 0;
        pitch.push(Math.round(last));
      }
    }
    const spread = pitch.length > 3 ? [...pitch].sort((a, b) => a - b) : [];
    const moves = spread.length ? spread[Math.floor(spread.length * 0.92)] - spread[Math.floor(spread.length * 0.08)] : 0;
    return {
      db: Number.isFinite(guess[i]) ? Math.round(Math.max(-30, Math.min(0, guess[i] - top)) * 10) / 10 : -6,
      offset: (t.from + end) / FPS,
      env,
      ...(moves >= 14 || Math.abs(median(pitch)) >= 18 ? { cents: pitch } : {}),
    };
  });
  // picked or not: the note before still rang on this string, and there is no pick noise at the start
  tracks.forEach((t, i) => {
    const p = before.get(t);
    if (!p || p.n.pitch === t.n.pitch || Math.abs(p.n.pitch - t.n.pitch) > 7) return;
    if (t.from - ends.get(p)! > 3) return;
    let jump = 0;
    for (let k = Math.max(1, t.from - 4); k <= Math.min(frames - 1, t.from + 4); k++) jump = Math.max(jump, hiss[k] + (hiss[k + 1] ?? 0) + (hiss[k - 1] ?? 0));
    // a pick makes the string louder than it still was; a finger on a ringing string hardly does
    const tail = [...levels[tracks.indexOf(p)].slice(Math.max(1, ends.get(p)! - p.from - 6), Math.max(2, ends.get(p)! - p.from - 1))].filter(Number.isFinite).map((x) => x + loud[tracks.indexOf(p)]);
    if (!tail.length || !Number.isFinite(loud[i]) || loud[i] - median(tail) > LEGATO_RISE) return;
    if (jump < LEGATO_JUMP) out[i].legato = true;
  });
  return out;
}

/** rise of the band over 5.5 kHz (dB over three frames) from which a note counts as picked */
export const LEGATO_JUMP = 4;
/** a note this much louder than its string still was (dB) was picked */
export const LEGATO_RISE = 4;
