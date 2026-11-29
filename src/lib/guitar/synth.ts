/**
 * The guitar's playback voice: plucked strings rendered by our own Karplus-Strong code (pluck.ts), no
 * samples. One cached buffer per pitch, played through a gain envelope; a new note on a string stops
 * the note still ringing on that string (one string plays one note), a note's end damps it. The output
 * is delayed by the piano engine's 12 ms so the player's visual-latency compensation fits it too. Works
 * in an OfflineAudioContext as well (exports, later).
 */
import { renderPluck } from './pluck';
import type { PlayerVoice } from '../audio/player';

const LATENCY = 0.012;
/** time constant of the damping when a note ends (s) */
const DAMP = 0.035;
/** pitches whose rendered sound is kept (a guitar part rarely uses more than ~40) */
const MAX_BUFFERS = 48;

interface Voice {
  src: AudioBufferSourceNode;
  gain: GainNode;
  string: number;
  midi: number;
  tag: number;
}

export class GuitarSynth implements PlayerVoice {
  private readonly out: GainNode;
  private readonly tone: BiquadFilterNode;
  private readonly delay: DelayNode;
  private buffers = new Map<number, AudioBuffer>();
  /** notes still held (no end scheduled yet) */
  private voices = new Set<Voice>();
  /** every voice until its sound has ended, released ones included (allNotesOff cuts them all) */
  private live = new Set<Voice>();
  private byTag = new Map<number, Voice>();
  private stringOf = new Map<number, number>();
  private warmTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly ctx: BaseAudioContext,
    destination: AudioNode,
    volume = 0.55,
  ) {
    this.out = ctx.createGain();
    this.out.gain.value = volume;
    // a little body: a soft high cut, like a guitar's own tone
    this.tone = ctx.createBiquadFilter();
    this.tone.type = 'lowpass';
    this.tone.frequency.value = 5200;
    this.tone.Q.value = 0.5;
    this.delay = ctx.createDelay(0.1);
    this.delay.delayTime.value = LATENCY;
    this.out.connect(this.tone).connect(this.delay).connect(destination);
  }

  setVolume(v: number): void {
    this.out.gain.value = Math.max(0, v);
  }

  /** Which string each note id is on (a new note on a string stops the one ringing there). */
  setStrings(notes: readonly { id: number; string: number; midi: number }[]): void {
    this.stringOf = new Map(notes.map((n) => [n.id, n.string]));
    // render the part's pitches ahead of time, a few per task, so playback never waits for them
    const todo = [...new Set(notes.map((n) => n.midi))].filter((m) => !this.buffers.has(m));
    if (this.warmTimer) clearTimeout(this.warmTimer);
    const step = () => {
      for (let k = 0; k < 4 && todo.length; k++) this.buffer(todo.shift()!);
      this.warmTimer = todo.length ? setTimeout(step, 0) : null;
    };
    if (todo.length) this.warmTimer = setTimeout(step, 0);
  }

  private buffer(midi: number): AudioBuffer {
    let b = this.buffers.get(midi);
    if (b) {
      // most recently used last (the oldest pitch goes first when the cache is full)
      this.buffers.delete(midi);
      this.buffers.set(midi, b);
      return b;
    }
    const sr = this.ctx.sampleRate;
    const data = renderPluck(midi, sr, { vel: 0.9, seed: midi * 31 + 7 });
    b = this.ctx.createBuffer(1, data.length, sr);
    b.copyToChannel(data, 0);
    this.buffers.set(midi, b);
    // at most MAX_BUFFERS pitches (up to 4 s each: ~0.75 MB at 48 kHz)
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
    src.buffer = this.buffer(midi);
    const gain = this.ctx.createGain();
    const vel = Math.max(0.05, Math.min(1, velocity));
    gain.gain.value = 0.25 + 0.75 * vel * vel;
    src.connect(gain).connect(this.out);
    const v: Voice = { src, gain, string, midi, tag };
    src.onended = () => {
      this.voices.delete(v);
      this.live.delete(v);
      if (this.byTag.get(tag) === v) this.byTag.delete(tag);
      gain.disconnect();
    };
    src.start(Math.max(time, this.ctx.currentTime));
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
    this.allNotesOff();
    if (this.warmTimer) clearTimeout(this.warmTimer);
    this.out.disconnect();
    this.delay.disconnect();
    this.buffers.clear();
  }
}
