/**
 * The guitar's playback voice, in one of four sounds (the part's `sound`). Clean, Crunch and Distorted
 * play real clean electric guitar recordings (samples.ts: EGFxSet notes): Clean through a speaker-cabinet
 * tone and a room, Crunch and Distorted through a simulated amp (drive, cabinet, room; the strings fade
 * and the tone softens as they ring, as on a real amp). Recordings through real pedals were tried and
 * dropped: on many notes they hold a flat, almost square tone that sounds like a keyboard. Acoustic plays
 * our own plucked string (pluck.ts). Until the recordings have loaded (the first second or two), the
 * electric sounds use our own electric string through the same tone. A new note on a string stops the note still ringing on that string (one string
 * plays one note), a note's end damps it; the volume comes after the tone, so the drive of the simulated
 * amp doesn't change with the volume. The output is delayed
 * by the piano engine's 12 ms so the player's visual-latency compensation fits it too. Works in an
 * OfflineAudioContext as well (exports, later).
 */
import { renderElectric, renderPluck } from './pluck';
import type { PlayerVoice } from '../audio/player';
import type { GuitarSound } from './types';
import { isSampled, loadGuitarSamples, pickSample, type GuitarSampleNote, type LoadedGuitarSample } from './samples';

const LATENCY = 0.012;
/** time constant of the damping when a note ends (s) */
const DAMP = 0.035;
/** pitches (per string) whose rendered sound is kept (a guitar part rarely uses more than ~40) */
const MAX_BUFFERS = 48;
/** an electric note's rendered length (s): it rings longer than an acoustic one */
const ELECTRIC_SECONDS = 4.5;
const STANDARD_OPEN = [64, 59, 55, 50, 45, 40];

/** soft clipping, a little uneven (as a valve stage is), for the WaveShaper: tanh(drive · x) after the pre-gain */
function clipCurve(bias: number): Float32Array<ArrayBuffer> {
  const n = 4096;
  const c = new Float32Array(n);
  const k = 8;
  const off = Math.tanh(bias);
  const norm = Math.max(Math.tanh(k + bias) - off, off - Math.tanh(-k + bias));
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    c[i] = (Math.tanh(k * x + bias) - off) / norm;
  }
  return c;
}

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
  /** our own strings (acoustic; electric until the recordings load) */
  input: AudioNode;
  /** the recordings (Clean; Crunch and Distorted play theirs into `input`) */
  sampleInput: AudioNode;
  output: AudioNode;
  nodes: AudioNode[];
}

/**
 * Gain of the recordings into the Clean tone, so they play about as loud as the other sounds (measured on a
 * test phrase in Chromium).
 */
const SAMPLE_LEVEL_CLEAN = 0.65;
/**
 * Gain of a clean recording into the simulated amp (Crunch and Distorted), so it drives the amp as hard as
 * our own strings do (RMS of the first 0.4 s: recordings 0.29, our strings 0.15).
 */
const REAMP_LEVEL = 0.53;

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

/**
 * The tone of each sound, after the strings and before the volume. The output levels are set so the
 * four sounds play about equally loud (measured on a test phrase in Chromium).
 */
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
    // a little body: a soft high cut, like a guitar's own tone (the original voice), and a small room
    const tone = biquad(ctx, 'lowpass', 5200, 0.5);
    const body = biquad(ctx, 'peaking', 110, 1.2, 2.5);
    nodes.push(tone, body);
    series([input, tone, body, output]);
    const r = room(0.1, 0.8);
    series([body, r.conv, r.g, output]);
    return { input, sampleInput, output, nodes };
  }
  // the pickup and the cable: a resonant low-pass (a bridge humbucker's few-kHz peak)
  const pickup = biquad(ctx, 'lowpass', sound === 'clean' ? 4200 : 3600, 1.8);
  const lowCut = biquad(ctx, 'highpass', 70, 0.7);
  nodes.push(pickup, lowCut);
  if (sound === 'clean') {
    // a clean amp: a little warmth and sparkle, gentle compression, a room
    const warm = biquad(ctx, 'peaking', 220, 0.9, 1.5);
    const sparkle = biquad(ctx, 'highshelf', 3000, 0.7, 2);
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -20;
    comp.ratio.value = 3;
    comp.attack.value = 0.01;
    comp.release.value = 0.2;
    comp.knee.value = 10;
    const level = gainNode(ctx, 0.75);
    nodes.push(warm, sparkle, comp, level);
    series([input, pickup, lowCut, warm, sparkle, comp, level, output]);
    const r = room(0.14, 1.1);
    series([level, r.conv, r.g, output]);
    // the recordings (a Strat straight into the recorder): a little amp warmth, gentle compression
    const sWarm = biquad(ctx, 'peaking', 200, 0.9, 2);
    const sTop = biquad(ctx, 'lowpass', 9000, 0.7);
    const sComp = ctx.createDynamicsCompressor();
    sComp.threshold.value = -22;
    sComp.ratio.value = 2.5;
    sComp.attack.value = 0.008;
    sComp.release.value = 0.25;
    sComp.knee.value = 12;
    const sLevel = gainNode(ctx, SAMPLE_LEVEL_CLEAN);
    nodes.push(sWarm, sTop, sComp, sLevel);
    series([sampleInput, sWarm, sTop, sComp, sLevel, level]);
    return { input, sampleInput, output, nodes };
  }
  const hot = sound === 'distorted';
  // before the clipping: tighter lows and, for the distorted sound, a mid boost (as a drive pedal does)
  const tight = biquad(ctx, 'highpass', hot ? 160 : 110, 0.7);
  const mid = biquad(ctx, 'peaking', hot ? 850 : 700, 0.8, hot ? 7 : 3);
  // tanh(drive · x): crunch breaks up on the attack and cleans up as the note fades; distorted stays saturated
  const drive = hot ? 26 : 3.2;
  const pre = gainNode(ctx, drive / 8);
  const shaper = ctx.createWaveShaper();
  shaper.curve = clipCurve(hot ? 0.25 : 0.15);
  shaper.oversample = '4x';
  // the speaker cabinet: steep high cut, a little low thump, the fizz notched down
  const cab1 = biquad(ctx, 'lowpass', hot ? 4300 : 4800, 0.9);
  const cab2 = biquad(ctx, 'lowpass', hot ? 6000 : 6500, 0.6);
  const thump = biquad(ctx, 'peaking', 120, 1, hot ? 3 : 2);
  const fizz = biquad(ctx, 'peaking', 3200, 2, hot ? -4 : -2);
  const cabLow = biquad(ctx, 'highpass', 80, 0.7);
  const level = gainNode(ctx, hot ? 0.15 : 0.27);
  nodes.push(tight, mid, pre, shaper, cab1, cab2, thump, fizz, cabLow, level);
  series([input, pickup, lowCut, tight, mid, pre, shaper, cab1, cab2, thump, fizz, cabLow, level, output]);
  const r = room(hot ? 0.12 : 0.13, 1.2);
  series([level, r.conv, r.g, output]);
  if (hot) {
    // a soft echo, as lead players use
    const echo = ctx.createDelay(1);
    echo.delayTime.value = 0.34;
    const fb = gainNode(ctx, 0.28);
    const dark = biquad(ctx, 'lowpass', 2800, 0.7);
    const wet = gainNode(ctx, 0.16);
    nodes.push(echo, fb, dark, wet);
    series([level, echo, dark, wet, output]);
    series([dark, fb, echo]);
  }
  return { input, sampleInput, output, nodes };
}

interface Voice {
  src: AudioBufferSourceNode;
  gain: GainNode;
  string: number;
  midi: number;
  tag: number;
}

/** how long a bend's glide takes when it plays (s) */
const BEND_GLIDE = 0.12;

export class GuitarSynth implements PlayerVoice {
  /** where the strings play into (the amp chain's input) */
  private readonly strings: GainNode;
  private readonly out: GainNode;
  private readonly delay: DelayNode;
  private chain: Chain | null = null;
  private sound: GuitarSound = 'clean';
  /** the recordings of the current sound once loaded (null: our own strings play) */
  private samples: { notes: GuitarSampleNote[]; byFile: Map<string, LoadedGuitarSample> } | null = null;
  private disposed = false;
  private loadGen = 0;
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
  private bendOf = new Map<number, { amount: number; at: number; release?: number }>();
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
    this.out.connect(this.delay).connect(destination);
    this.sound = sound;
    this.connectChain();
    this.loadSamples();
  }

  /** Loads the current sound's recordings; until then (or if they can't load) our own strings play. */
  private loadSamples(): void {
    this.samples = null;
    // only the latest load counts (an earlier one finishing later must not bring its recordings back)
    const gen = ++this.loadGen;
    const sound = this.sound;
    if (!isSampled(sound)) {
      this.ready = Promise.resolve();
      return;
    }
    // every electric sound plays the clean recordings (Crunch and Distorted through the amp)
    this.ready = loadGuitarSamples('clean').then(
      (byFile) => {
        if (this.disposed || gen !== this.loadGen) return;
        this.samples = { notes: [...byFile.values()].map((s) => s.note), byFile };
      },
      () => {
        /* no recordings (offline, blocked): our own strings keep playing */
      },
    );
  }

  /** Crunch or Distorted: the clean recordings through the simulated amp. */
  private reamping(): boolean {
    return this.sound === 'crunch' || this.sound === 'distorted';
  }

  private connectChain(): void {
    if (this.chain) {
      this.strings.disconnect();
      for (const n of this.chain.nodes) n.disconnect();
    }
    this.chain = buildChain(this.ctx, this.sound);
    this.strings.connect(this.chain.input);
    this.chain.output.connect(this.out);
  }

  /** The guitar's sound. Notes already ringing stop (they were rendered for the old sound). */
  setSound(sound: GuitarSound): void {
    if (sound === this.sound) return;
    const wasElectric = this.sound !== 'acoustic';
    this.sound = sound;
    this.allNotesOff();
    // the electric sounds share their strings; only the acoustic one renders its own
    if (wasElectric !== (sound !== 'acoustic')) this.buffers.clear();
    this.connectChain();
    this.loadSamples();
    this.warm();
  }

  getSound(): GuitarSound {
    return this.sound;
  }

  setVolume(v: number): void {
    this.out.gain.value = Math.max(0, v);
  }

  /**
   * Which string each note id is on (a new note on a string stops the one ringing there). `warm`:
   * render the notes' fallback sounds ahead of time (a song); off for free play, where only the notes
   * actually played are rendered, when played.
   */
  setStrings(notes: readonly { id: number; string: number; midi: number; bend?: { amount: number; at: number; release?: number } }[], warm = true): void {
    this.stringOf = new Map(notes.map((n) => [n.id, n.string]));
    this.bendOf = new Map(notes.filter((n) => n.bend).map((n) => [n.id, n.bend!]));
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

  private stop(v: Voice, when: number, tau = DAMP): void {
    const t = Math.max(when, this.ctx.currentTime);
    try {
      v.gain.gain.cancelScheduledValues(t);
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
    for (const v of [...this.voices]) if (v.string === string) this.stop(v, time, 0.012);
    const src = this.ctx.createBufferSource();
    const gain = this.ctx.createGain();
    const vel = Math.max(0.05, Math.min(1, velocity));
    gain.gain.value = 0.25 + 0.75 * vel * vel;
    const pick = this.samples && this.chain ? pickSample(this.samples.notes, midi, string) : null;
    const rec = pick && this.samples!.byFile.get(pick.note.file);
    let offset = 0;
    if (rec && pick) {
      src.buffer = rec.buffer;
      src.playbackRate.value = pick.rate;
      offset = rec.offset;
      if (this.reamping()) {
        gain.gain.value *= REAMP_LEVEL;
        src.connect(gain).connect(this.strings);
      } else src.connect(gain).connect(this.chain!.sampleInput);
    } else {
      src.buffer = this.buffer(midi, string > 0 ? string : 0);
      src.connect(gain).connect(this.strings);
    }
    const v: Voice = { src, gain, string, midi, tag };
    src.onended = () => {
      this.voices.delete(v);
      this.live.delete(v);
      if (this.byTag.get(tag) === v) this.byTag.delete(tag);
      gain.disconnect();
    };
    const start = Math.max(time, this.ctx.currentTime);
    const bend = this.bendOf.get(tag);
    if (bend) {
      // the playback rate glides up by the bend (about 0.12 s, like a hand) and back down at the release
      const base = src.playbackRate.value;
      const up = base * Math.pow(2, bend.amount / 12);
      const t0 = time + bend.at;
      const p = src.playbackRate;
      if (t0 >= start) {
        p.setValueAtTime(base, t0);
        p.linearRampToValueAtTime(up, t0 + BEND_GLIDE);
      } else p.setValueAtTime(up, start);
      if (bend.release !== undefined && time + bend.release > start) {
        p.setValueAtTime(up, Math.max(start, time + bend.release));
        p.linearRampToValueAtTime(base, Math.max(start, time + bend.release) + BEND_GLIDE);
      }
    }
    src.start(start, offset);
    this.voices.add(v);
    this.live.add(v);
    if (tag >= 0) this.byTag.set(tag, v);
  }

  noteOff(midi: number, time: number, tag = -1): void {
    const v = tag >= 0 ? this.byTag.get(tag) : [...this.voices].find((x) => x.midi === midi);
    if (v) this.stop(v, time);
  }

  /** Everything stops now, notes with a later end already scheduled too (pause, seek, loop). */
  allNotesOff(time: number = this.ctx.currentTime, fast = true): void {
    for (const v of [...this.live]) this.stop(v, time, fast ? 0.01 : DAMP);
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
    this.out.disconnect();
    this.delay.disconnect();
    this.buffers.clear();
  }
}
