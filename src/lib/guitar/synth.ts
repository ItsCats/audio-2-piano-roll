/**
 * The guitar's playback voice, in one of four sounds (the part's `sound`). The electric ones (clean, crunch,
 * distorted) play each string's own recordings, made straight from the guitar, all together into one amp (amp.ts);
 * the acoustic one plays recorded notes with gentle compression and a room. Until the recordings have loaded (the
 * first second or two), or when they can't, our own strings (pluck.ts) play through the same amp.
 * A note transcribed from a recording is played as it was played there (GuitarNote.how): its pitch follows the
 * recorded vibrato, bends and slides (and the acoustic one's level the recording's fade; an electric string keeps its
 * own), and a note that was hammered on, pulled off or slid to goes on from the string already ringing instead of being
 * picked again.
 * A new note on a string stops the note still ringing on that string (one string plays one note), a note's
 * end damps it; the volume comes after the tone, so the amp's drive doesn't change with it. The
 * output is delayed by the piano engine's 12 ms so the player's visual-latency compensation fits it too.
 * Works in an OfflineAudioContext as well.
 */
import { renderElectric, renderPluck } from './pluck';
import type { PlayerVoice } from '../audio/player';
import type { GuitarSound, NoteFrom, NoteHow } from './types';
import { reachedFrom, vibratoCents } from './playing';
import { CENTS_STEP, ENV_STEP } from './transcribe/expression';
import { buildAmp } from './amp';
import { loadGuitarSamples, pickSample, pickString, type GuitarSampleNote, type GuitarStringNote, type LoadedGuitarSample } from './samples';
import { isPhoneOrTablet, pageDeviceInfo } from '../transcription/backendChoice';

const LATENCY = 0.012;
/** time constant of the damping when a note ends (s) */
const DAMP = 0.035;
/** a fretting finger lifts off an electric string faster than an acoustic body stops ringing (s) */
const DAMP_ELECTRIC = 0.018;
/** pitches (per string) whose rendered sound is kept (a guitar part rarely uses more than ~40) */
const MAX_BUFFERS = 48;
/** an electric note's rendered length (s): it rings longer than an acoustic one */
const ELECTRIC_SECONDS = 4.5;
/** the bands (Hz) of the equalizer that matches a recording's guitar (tone.ts), an octave apart */
export const TONE_BANDS = [95, 190, 380, 760, 1520, 3040, 6080] as const;
const STANDARD_OPEN = [64, 59, 55, 50, 45, 40];
/** our own strings into the amp at the recordings' level (their RMS at the pick against ours) */
const PLUCK_LEVEL = 0.42;

/** A short, soft room (a deterministic decaying noise burst), the same every time. */
function roomImpulse(ctx: BaseAudioContext, seconds: number, seed: number): AudioBuffer {
  const sr = ctx.sampleRate;
  const len = Math.round(seconds * sr);
  const b = ctx.createBuffer(2, len, sr);
  for (let ch = 0; ch < 2; ch++) {
    const d = b.getChannelData(ch);
    let a = (seed + ch * 7919) >>> 0;
    let lp = 0;
    for (let i = 0; i < len; i++) {
      a = (Math.imul(a, 1664525) + 1013904223) >>> 0;
      const r = a / 4294967296 - 0.5;
      lp = 0.55 * r + 0.45 * lp;
      const t = i / sr;
      d[i] = lp * Math.exp(-t * (6.9 / seconds) * 2) * (i < sr * 0.004 ? i / (sr * 0.004) : 1);
    }
  }
  return b;
}

interface Chain {
  /** our own strings (until the recordings load) */
  input: AudioNode;
  /** the recordings */
  sampleInput: AudioNode;
  output: AudioNode;
  nodes: AudioNode[];
}

/** The acoustic recordings' level, so the four sounds play about equally loud (measured on test solos in Chromium). */
const ACOUSTIC_LEVEL = 1.2;
/** takes back the gain the browser's compressor adds by itself */
const ELECTRIC_LEVEL = 0.95;
/** the electric sounds' room: quiet and short */
const ROOM_ELECTRIC = 0.045;

/** The acoustic recordings' path: gentle compression (a phrase holds together) and a room. */
function sampleChain(ctx: BaseAudioContext, from: AudioNode, to: AudioNode, nodes: AudioNode[], room: (wet: number, seconds: number) => { conv: ConvolverNode; g: GainNode }): void {
  const low = biquad(ctx, 'highpass', 65, 0.7);
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -20;
  comp.ratio.value = 2.5;
  comp.attack.value = 0.012;
  comp.release.value = 0.22;
  comp.knee.value = 12;
  const level = gainNode(ctx, ACOUSTIC_LEVEL);
  nodes.push(low, comp, level);
  series([from, low, comp, level, to]);
  const r = room(0.12, 0.9);
  series([level, r.conv, r.g, to]);
}

function biquad(ctx: BaseAudioContext, type: BiquadFilterType, freq: number, q = 0.707, gain = 0): BiquadFilterNode {
  const f = ctx.createBiquadFilter();
  f.type = type;
  f.frequency.value = freq;
  f.Q.value = q;
  f.gain.value = gain;
  return f;
}

function gainNode(ctx: BaseAudioContext, v: number): GainNode {
  const g = ctx.createGain();
  g.gain.value = v;
  return g;
}

/** Connects the nodes in a row; returns them. */
function series(nodes: AudioNode[]): AudioNode[] {
  for (let i = 0; i + 1 < nodes.length; i++) nodes[i].connect(nodes[i + 1]);
  return nodes;
}

/** The tone of each sound, after the strings and before the volume. */
function buildChain(ctx: BaseAudioContext, sound: GuitarSound): Chain {
  const nodes: AudioNode[] = [];
  const input = gainNode(ctx, 1);
  const sampleInput = gainNode(ctx, 1);
  const output = gainNode(ctx, 1);
  nodes.push(input, sampleInput, output);
  const room = (wet: number, seconds: number) => {
    const conv = ctx.createConvolver();
    conv.buffer = roomImpulse(ctx, seconds, 20261129);
    const g = gainNode(ctx, wet);
    nodes.push(conv, g);
    return { conv, g };
  };
  if (sound === 'acoustic') {
    sampleChain(ctx, sampleInput, output, nodes, room);
    // a little body: a soft high cut, like a guitar's own tone (the original voice), and a small room
    const tone = biquad(ctx, 'lowpass', 5200, 0.5);
    const body = biquad(ctx, 'peaking', 110, 1.2, 2.5);
    nodes.push(tone, body);
    series([input, tone, body, output]);
    const r = room(0.1, 0.8);
    series([body, r.conv, r.g, output]);
    return { input, sampleInput, output, nodes };
  }
  const amp = buildAmp(ctx, sound);
  // our own strings are louder than the recorded ones
  const own = gainNode(ctx, PLUCK_LEVEL);
  nodes.push(own, ...amp.nodes);
  series([input, own, amp.input]);
  sampleInput.connect(amp.input);
  amp.output.connect(output);
  const r = room(ROOM_ELECTRIC, 0.5);
  series([amp.output, r.conv, r.g, output]);
  return { input, sampleInput, output, nodes };
}

/** A hard-picked electric note can peak far above the rest: caught after the equalizer, so it never clips. */
function peakCatcher(ctx: BaseAudioContext): { input: AudioNode; output: AudioNode } {
  const c = ctx.createDynamicsCompressor();
  c.threshold.value = -9;
  c.ratio.value = 10;
  c.knee.value = 6;
  c.attack.value = 0.002;
  c.release.value = 0.12;
  const level = gainNode(ctx, ELECTRIC_LEVEL);
  c.connect(level);
  return { input: c, output: level };
}

/** how far the follow-the-recording gain may go from the recorded note's own fade (dB) */
const FOLLOW_MIN = -30;
const FOLLOW_MAX = 10;
/** a hammer-on or a short slide: the time the string takes to its new pitch (s) */
const LEGATO_GLIDE = 0.022;
/** a slide is heard on its way (s) */
const SLIDE_GLIDE = 0.075;
/** a note this soon after the one before on its string (s) can go on from it */
const LEGATO_GAP = 0.08;
/** the strongest pitch change one ringing recording is stretched to (semitones) */
const LEGATO_MAX = 5;
/** a slide marked in the tab may go farther */
const SLIDE_MAX = 12;

/** A sound's own level over time (dB against its loudest start), every ENV_STEP. */
function ownLevel(b: AudioBuffer, offset: number): Float32Array {
  const d = b.getChannelData(0);
  const step = Math.round(b.sampleRate * ENV_STEP);
  const from = Math.round(offset * b.sampleRate);
  const n = Math.max(1, Math.floor((d.length - from) / step));
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let k = 0; k < step; k += 3) s += d[from + i * step + k] ** 2;
    out[i] = 10 * Math.log10((3 * s) / step + 1e-9);
  }
  const top = Math.max(...out.subarray(0, 3));
  for (let i = 0; i < n; i++) out[i] -= top;
  return out;
}

/** Drops what is scheduled from `t` on, going on from the value reached there (Firefox: from the last one set). */
function hold(p: AudioParam, t: number): void {
  const q = p as AudioParam & { cancelAndHoldAtTime?: (t: number) => void };
  if (q.cancelAndHoldAtTime) q.cancelAndHoldAtTime(t);
  else p.cancelScheduledValues(t);
}

const gainOf = (velocity: number): number => {
  const v = Math.max(0.05, Math.min(1, velocity));
  return 0.25 + 0.75 * v * v;
};
/** into an amp a softly played string is up to 11 dB quieter (and distorts less) */
const electricGainOf = (velocity: number): number => 10 ** ((-11 + 11 * Math.max(0.05, Math.min(1, velocity))) / 20);

/** A note as the synth needs it: the tab's note, or only its string and pitch (free play). */
export interface SynthNote {
  id: number;
  string: number;
  midi: number;
  start?: number;
  dur?: number;
  bend?: { amount: number; at: number; release?: number };
  how?: NoteHow;
  fret?: number;
  from?: NoteFrom;
  vibrato?: true;
}

interface Voice {
  src: AudioBufferSourceNode;
  gain: GainNode;
  string: number;
  midi: number;
  tag: number;
  /** the pitch the source plays at `rate` */
  root: number;
  rate: number;
  /** the rate its last note ends at (where a hammer-on starts from) */
  last: number;
  begun: number;
  level: Float32Array | null;
}

/** how long a bend's glide takes when it plays (s) */
const BEND_GLIDE = 0.12;

export class GuitarSynth implements PlayerVoice {
  /** where the strings play into (the amp chain's input) */
  private readonly strings: GainNode;
  private readonly out: GainNode;
  private readonly delay: DelayNode;
  private chain: Chain | null = null;
  /** after the amp: the equalizer that matches the recording's guitar (setTone), flat until then */
  private readonly eq: BiquadFilterNode[];
  private readonly eqLevel: GainNode;
  private readonly catcher: { input: AudioNode; output: AudioNode };
  private sound: GuitarSound = 'clean';
  /** the recordings of the current sound once loaded (null: our own strings play) */
  private samples: { notes: (GuitarSampleNote | GuitarStringNote)[]; byFile: Map<string, LoadedGuitarSample> } | null = null;
  private disposed = false;
  private loadGen = 0;
  /** the sound whose recordings are loaded or loading */
  private loadedFor: GuitarSound | null = null;
  /** a promise that settles when the current sound's recordings have loaded or failed (tests, exports) */
  ready: Promise<void> = Promise.resolve();
  /** rendered notes by pitch and string (midi · 8 + string) */
  private buffers = new Map<number, AudioBuffer>();
  private parts: readonly { id: number; string: number; midi: number }[] = [];
  /** notes still held (no end scheduled yet) */
  private voices = new Set<Voice>();
  /** every voice until its sound has ended, released ones included (allNotesOff cuts them all) */
  private live = new Set<Voice>();
  private byTag = new Map<number, Voice>();
  private stringOf = new Map<number, number>();
  /** bends by note id (the tab's notes): the pitch glides up and back during the note */
  /** counts the notes played at each pitch, so repeated notes take turns between the takes */
  private turns = new Map<number, number>();
  private bendOf = new Map<number, { amount: number; at: number; release?: number }>();
  /** the song's playback speed: a note's fade, bends and vibrato are in song time (the player sets it) */
  speed: () => number = () => 1;
  /** how each note was played in the recording, by id */
  private howOf = new Map<number, NoteHow>();
  /** notes that go on into the next one on their string (its id), and back */
  private into = new Map<number, number>();
  private from = new Map<number, number>();
  /** notes slid to */
  private slid = new Set<number>();
  private levels = new WeakMap<AudioBuffer, Float32Array>();
  private warmTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly ctx: BaseAudioContext,
    destination: AudioNode,
    volume = 0.55,
    sound: GuitarSound = 'clean',
  ) {
    this.strings = ctx.createGain();
    this.out = ctx.createGain();
    this.out.gain.value = volume;
    this.delay = ctx.createDelay(0.1);
    this.delay.delayTime.value = LATENCY;
    this.eq = TONE_BANDS.map((f) => {
      const b = biquad(ctx, 'peaking', f, 1.41);
      b.gain.value = 0;
      return b;
    });
    this.eqLevel = gainNode(ctx, 1);
    series([...this.eq, this.eqLevel]);
    this.catcher = peakCatcher(ctx);
    this.catcher.output.connect(this.out);
    this.out.connect(this.delay).connect(destination);
    this.sound = sound;
    this.connectChain();
    this.loadSamples();
  }

  /**
   * Loads the current sound's recordings; until then (or if they can't load) our own strings play. Nothing is
   * loaded while the guitar is silent (the song's own recording plays): setVolume loads them when it's heard.
   */
  private loadSamples(): void {
    this.samples = null;
    this.loadedFor = null;
    if (this.out.gain.value <= 0) return;
    this.loadedFor = this.sound;
    // only the latest load counts (an earlier one finishing later must not bring its recordings back)
    const gen = ++this.loadGen;
    this.ready = loadGuitarSamples(this.sound, isPhoneOrTablet(pageDeviceInfo() ?? { ua: '' })).then(
      (byFile) => {
        if (this.disposed || gen !== this.loadGen) return;
        this.samples = { notes: [...byFile.values()].map((s) => s.note), byFile };
      },
      () => {
        /* no recordings (offline, blocked): our own strings keep playing */
      },
    );
  }

  private connectChain(): void {
    if (this.chain) {
      this.strings.disconnect();
      for (const n of this.chain.nodes) n.disconnect();
    }
    this.chain = buildChain(this.ctx, this.sound);
    this.strings.connect(this.chain.input);
    this.chain.output.connect(this.eq[0]);
    this.eqLevel.disconnect();
    this.eqLevel.connect(this.electric ? this.catcher.input : this.out);
  }

  /** Seven band gains and a level (dB; tone.ts), or null for the sound's own tone. */
  setTone(tone: readonly number[] | null): void {
    const t = this.ctx.currentTime;
    this.eq.forEach((b, i) => b.gain.setTargetAtTime(tone?.[i] ?? 0, t, 0.03));
    this.eqLevel.gain.setTargetAtTime(10 ** ((tone?.[this.eq.length] ?? 0) / 20), t, 0.03);
  }

  /** The recordings have loaded (otherwise our own strings play). */
  get hasRecordings(): boolean {
    return !!this.samples;
  }

  /** The guitar's sound. Notes already ringing stop (they were rendered for the old sound). */
  setSound(sound: GuitarSound): void {
    if (sound === this.sound) return;
    const wasElectric = this.sound !== 'acoustic';
    this.sound = sound;
    this.allNotesOff();
    this.turns.clear();
    // the electric sounds share their strings; only the acoustic one renders its own
    if (wasElectric !== (sound !== 'acoustic')) this.buffers.clear();
    this.connectChain();
    // clean, crunch and distorted play the same recordings
    if (wasElectric && this.electric && this.samples && this.loadedFor) this.loadedFor = sound;
    else this.loadSamples();
    this.warm();
  }

  getSound(): GuitarSound {
    return this.sound;
  }

  setVolume(v: number): void {
    this.out.gain.value = Math.max(0, v);
    if (v > 0 && this.loadedFor !== this.sound) this.loadSamples();
  }

  /**
   * Which string each note id is on (a new note on a string stops the one ringing there). `warm`:
   * render the notes' fallback sounds ahead of time (a song); off for free play, where only the notes
   * actually played are rendered, when played.
   */
  setStrings(notes: readonly SynthNote[], warm = true): void {
    this.stringOf = new Map(notes.map((n) => [n.id, n.string]));
    this.bendOf = new Map(notes.filter((n) => n.bend).map((n) => [n.id, n.bend!]));
    this.howOf = new Map(notes.filter((n) => n.how).map((n) => [n.id, n.how!]));
    // vibrato marked in the tab, where the recording's own wasn't measured
    for (const n of notes) if (n.vibrato && !n.bend && !n.how?.cents) this.howOf.set(n.id, { ...n.how, cents: vibratoCents(n.dur ?? 1, CENTS_STEP) });
    this.into.clear();
    this.from.clear();
    this.slid.clear();
    const marked = reachedFrom(notes.filter((n): n is SynthNote & { start: number; dur: number; fret: number } => n.start !== undefined && n.dur !== undefined && n.fret !== undefined));
    const last = new Map<number, SynthNote>();
    for (const n of [...notes].sort((a, b) => (a.start ?? 0) - (b.start ?? 0))) {
      const p = last.get(n.string);
      const mark = marked.get(n.id);
      const joined = mark?.before && mark.how !== 'tap' ? Math.abs(n.midi - p!.midi) <= (mark.how === 'slide' ? SLIDE_MAX : LEGATO_MAX + 2) : n.how?.legato && p?.start !== undefined && n.start !== undefined && n.start - p.start - (p.dur ?? 0) < LEGATO_GAP && Math.abs(n.midi - p.midi) <= LEGATO_MAX;
      if (joined && p) {
        if (mark?.how === 'slide') this.slid.add(n.id);
        this.into.set(p.id, n.id);
        this.from.set(n.id, p.id);
      }
      last.set(n.string, n);
    }
    this.parts = warm ? notes : [];
    this.warm();
  }

  /** Renders the part's notes ahead of time, a few per task, so playback never waits for them. */
  private warm(): void {
    const keys = new Map<number, { midi: number; string: number }>();
    for (const n of this.parts) keys.set(this.key(n.midi, n.string), { midi: n.midi, string: n.string });
    const todo = [...keys].filter(([k]) => !this.buffers.has(k)).map(([, v]) => v);
    if (this.warmTimer) clearTimeout(this.warmTimer);
    this.warmTimer = null;
    const step = () => {
      for (let k = 0; k < 4 && todo.length; k++) {
        const t = todo.shift()!;
        this.buffer(t.midi, t.string);
      }
      this.warmTimer = todo.length ? setTimeout(step, 0) : null;
    };
    if (todo.length) this.warmTimer = setTimeout(step, 0);
  }

  /** the acoustic voice renders one sound per pitch (string 0); the electric ones per pitch and string */
  private key(midi: number, string: number): number {
    return midi * 8 + (this.sound === 'acoustic' ? 0 : Math.max(0, Math.min(7, string)));
  }

  private buffer(midi: number, string: number): AudioBuffer {
    const key = this.key(midi, string);
    let b = this.buffers.get(key);
    if (b) {
      // most recently used last (the oldest pitch goes first when the cache is full)
      this.buffers.delete(key);
      this.buffers.set(key, b);
      return b;
    }
    const sr = this.ctx.sampleRate;
    let data: Float32Array<ArrayBuffer>;
    if (this.sound === 'acoustic') data = renderPluck(midi, sr, { vel: 0.9, seed: midi * 31 + 7 });
    else {
      // a string the pitch can't be played on (a note from a newer version, a damaged part): the default
      const s = string >= 1 && string <= 6 && midi >= STANDARD_OPEN[string - 1] ? string : undefined;
      data = renderElectric(midi, sr, { vel: 0.9, string: s, seconds: ELECTRIC_SECONDS, seed: midi * 31 + string * 5 + 7 });
    }
    b = this.ctx.createBuffer(1, data.length, sr);
    b.copyToChannel(data, 0);
    this.buffers.set(key, b);
    // at most MAX_BUFFERS of them (up to 4.5 s each: ~0.85 MB at 48 kHz)
    while (this.buffers.size > MAX_BUFFERS) this.buffers.delete(this.buffers.keys().next().value!);
    return b;
  }

  private get electric(): boolean {
    return this.sound !== 'acoustic';
  }

  private stop(v: Voice, when: number, tau = this.electric ? DAMP_ELECTRIC : DAMP): void {
    const t = Math.max(when, this.ctx.currentTime);
    try {
      hold(v.gain.gain, t);
      v.gain.gain.setTargetAtTime(0, t, tau);
      v.src.stop(t + tau * 8);
    } catch {
      /* already stopped */
    }
    this.voices.delete(v);
    if (this.byTag.get(v.tag) === v) this.byTag.delete(v.tag);
  }

  noteOn(midi: number, velocity: number, time: number, tag = -1): void {
    const string = this.stringOf.get(tag) ?? -midi;
    const how = this.howOf.get(tag);
    const start = Math.max(time, this.ctx.currentTime);
    const before = this.from.get(tag);
    const ringing = before !== undefined ? this.byTag.get(before) : undefined;
    const slid = this.slid.has(tag);
    if (ringing && Math.abs(midi - ringing.root) <= (slid ? SLIDE_MAX : LEGATO_MAX) + 2) {
      // not picked: the ringing string goes to the new pitch
      this.byTag.delete(ringing.tag);
      ringing.tag = tag;
      ringing.midi = midi;
      this.byTag.set(tag, ringing);
      this.play(ringing, midi, velocity, start, tag, how, slid ? SLIDE_GLIDE : LEGATO_GLIDE);
      return;
    }
    for (const v of [...this.voices]) if (v.string === string) this.stop(v, time, 0.012);
    const src = this.ctx.createBufferSource();
    const gain = this.ctx.createGain();
    // (the acoustic takes turn by pitch, the electric ones by string and pitch)
    const turnKey = this.electric ? midi * 8 + Math.max(0, Math.min(7, string)) : midi;
    const turn = this.turns.get(turnKey) ?? 0;
    this.turns.set(turnKey, turn + 1);
    const pick = !this.samples || !this.chain ? null : this.electric ? pickString(this.samples.notes as GuitarStringNote[], string, midi, turn) : pickSample(this.samples.notes as GuitarSampleNote[], midi, velocity, turn);
    const rec = pick && this.samples!.byFile.get(pick.note.file);
    let offset = 0;
    if (rec && pick) {
      src.buffer = rec.buffer;
      src.playbackRate.value = pick.rate;
      offset = rec.offset;
      src.connect(gain).connect(this.chain!.sampleInput);
    } else {
      src.buffer = this.buffer(midi, string > 0 ? string : 0);
      src.connect(gain).connect(this.strings);
    }
    const follows = !!how?.env && !this.electric;
    let level = follows ? (this.levels.get(src.buffer!) ?? null) : null;
    if (follows && !level) this.levels.set(src.buffer!, (level = ownLevel(src.buffer!, offset)));
    const v: Voice = { src, gain, string, midi, tag, root: midi, rate: src.playbackRate.value, last: src.playbackRate.value, begun: start, level };
    src.onended = () => {
      this.voices.delete(v);
      this.live.delete(v);
      if (this.byTag.get(v.tag) === v) this.byTag.delete(v.tag);
      gain.disconnect();
    };
    this.play(v, midi, velocity, start, tag, how, 0);
    src.start(start, offset);
    this.voices.add(v);
    this.live.add(v);
    if (tag >= 0) this.byTag.set(tag, v);
  }

  /** The voice's level and pitch from `t0` on for one note: as it was played in the recording, or plain with its bend. */
  private play(v: Voice, midi: number, velocity: number, t0: number, tag: number, how: NoteHow | undefined, glide: number): void {
    const g = v.gain.gain;
    const p = v.src.playbackRate;
    const x = 1 / Math.max(0.05, this.speed());
    if (glide) {
      hold(g, t0);
      hold(p, t0);
    }
    const loud = this.electric ? electricGainOf(velocity) : gainOf(velocity);
    const base = v.rate * 2 ** ((midi - v.root) / 12);
    // level: the recording's fade, over the sound's own
    const level = v.level;
    const at = (t: number, db: number) => {
      const own = level ? level[Math.min(level.length - 1, Math.max(0, Math.floor(((t - v.begun) * base) / ENV_STEP)))] : 0;
      return loud * 10 ** (Math.max(FOLLOW_MIN, Math.min(FOLLOW_MAX, db - own)) / 20);
    };
    const env = this.electric ? undefined : how?.env;
    if (glide) g.linearRampToValueAtTime(env ? at(t0 + glide, env[0]) : loud, t0 + glide);
    else g.setValueAtTime(loud, t0);
    if (env && level) for (let k = 1; k < env.length; k++) g.linearRampToValueAtTime(at(t0 + k * ENV_STEP * x, env[k]), t0 + k * ENV_STEP * x);
    // pitch
    if (glide) {
      p.setValueAtTime(v.last, t0);
      p.linearRampToValueAtTime(base, t0 + glide);
    }
    v.last = base;
    const bend = this.bendOf.get(tag);
    if (how?.cents) {
      v.last = base * 2 ** (how.cents[how.cents.length - 1] / 1200);
      if (!glide) p.setValueAtTime(base * 2 ** (how.cents[0] / 1200), t0);
      how.cents.forEach((c, k) => {
        const t = t0 + k * CENTS_STEP * x;
        if (t > t0 + glide) p.linearRampToValueAtTime(base * 2 ** (c / 1200), t);
      });
    } else if (bend) {
      // the playback rate glides up by the bend (about 0.12 s, like a hand) and back down at the release
      const up = base * Math.pow(2, bend.amount / 12);
      const up0 = t0 + bend.at * x;
      p.setValueAtTime(base, up0);
      p.linearRampToValueAtTime(up, up0 + BEND_GLIDE);
      if (bend.release !== undefined) {
        p.setValueAtTime(up, t0 + bend.release * x);
        p.linearRampToValueAtTime(base, t0 + bend.release * x + BEND_GLIDE);
      }
    }
  }

  noteOff(midi: number, time: number, tag = -1): void {
    // the string goes on into the next note
    if (this.into.has(tag)) return;
    const v = tag >= 0 ? this.byTag.get(tag) : [...this.voices].find((x) => x.midi === midi);
    if (v) this.stop(v, time);
  }

  /** Everything stops now, notes with a later end already scheduled too (pause, seek, loop). */
  allNotesOff(time: number = this.ctx.currentTime, fast = true): void {
    for (const v of [...this.live]) this.stop(v, time, fast ? 0.01 : undefined);
  }

  /** A guitar has no sustain pedal. */
  setPedal(): void {}

  dispose(): void {
    this.disposed = true;
    this.samples = null;
    this.allNotesOff();
    if (this.warmTimer) clearTimeout(this.warmTimer);
    this.strings.disconnect();
    for (const n of this.chain?.nodes ?? []) n.disconnect();
    this.chain = null;
    for (const n of [...this.eq, this.eqLevel, this.catcher.output]) n.disconnect();
    this.out.disconnect();
    this.delay.disconnect();
    this.buffers.clear();
  }
}
