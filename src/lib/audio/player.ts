/**
 * Live playback controller.
 *
 * Song time is derived from the AudioContext clock (never from requestAnimationFrame), so
 * visuals and audio stay locked even when frames are dropped. Notes are scheduled ~200 ms
 * ahead by a 25 ms timer (the "two clocks" pattern). Looping re-anchors the clock exactly at
 * the loop end, and the visual time is compensated by the device's output latency.
 *
 * In the background (another app or tab in front) the page's timers slow down, so the timer runs
 * in a worker (ticker.ts) and the notes are scheduled a minute ahead: the sound keeps going even if
 * the page gets no time for a while. Pause, seek and changes cut what was scheduled ahead.
 */
import type { Hand, Note, PedalRange, TempoInfo } from '../music/types';
import { PianoEngine } from './pianoEngine';
import { buildEvents, firstEventIndexAtOrAfter, pedalDownAt, type PlayEvent } from './events';
import { scheduleClick } from './metronome';
import type { AudioSettings } from './types';
import { audioSessionForPlayback } from './audioSession';
import { newSyncState, syncStep, type SyncState } from './originalSync';
import { startTicker } from './ticker';
import { setMediaSession } from './mediaSession';

const LOOKAHEAD = 0.2;
/** seconds scheduled ahead while the page is hidden (its timers may barely run) */
export const BACKGROUND_AHEAD = 60;
const BOTH_HANDS: Record<Hand, boolean> = { L: true, R: true };
const TICK_MS = 25;

interface Anchor {
  ctxTime: number;
  songTime: number;
  rate: number;
}

export interface PlayerOptions {
  metronome: boolean;
  metronomeVolume: number;
  countIn: boolean;
  hands: Record<Hand, boolean>;
  rate: number;
  loop: { start: number; end: number } | null;
}

type Listener = () => void;

/**
 * What plays the scheduled notes: the piano engine, or another instrument (the guitar view's plucked
 * strings, lib/guitar/synth.ts) set with setVoice. `tag` is the note's id.
 */
export interface PlayerVoice {
  noteOn(midi: number, velocity: number, time: number, tag?: number, hand?: Hand): void;
  noteOff(midi: number, time: number, tag?: number): void;
  allNotesOff(time?: number, fast?: boolean): void;
  setPedal(down: boolean, time: number): void;
}

export class PlaybackController {
  readonly ctx: AudioContext;
  readonly engine: PianoEngine;
  private master: GainNode;
  private clickBus: GainNode;
  private originalGain: GainNode;
  private originalEl: HTMLAudioElement | null = null;
  private originalSrc: MediaElementAudioSourceNode | null = null;
  /** keeping the original recording in step (originalSync.ts) */
  private originalSync: SyncState = newSyncState(0);
  private notes: Note[] = [];
  private pedal: PedalRange[] = [];
  private tempo: TempoInfo | null = null;
  private events: PlayEvent[] = [];
  private eventIdx = 0;
  private beatIdx = 0;
  private anchors: Anchor[] = [];
  private scheduledUntil = 0; // song time
  private stopTimer: (() => void) | null = null;
  /** the page is in the background: schedule far ahead */
  private hidden = false;
  /** metronome clicks not yet played (pause and seek cut them) */
  private clicks: { osc: OscillatorNode; at: number }[] = [];
  private title = '';
  private playing = false;
  private pausedAt = 0;
  private duration = 0;
  private countInUntilCtx = 0;
  private listeners = new Set<Listener>();
  private holdAt: number | null = null; // wait-mode freeze point
  /** another instrument playing the song's notes instead of the piano (null: the piano) */
  private altVoice: PlayerVoice | null = null;
  opts: PlayerOptions = {
    metronome: false,
    metronomeVolume: 0.7,
    countIn: false,
    hands: { L: true, R: true },
    rate: 1,
    loop: null,
  };

  constructor() {
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    this.ctx = new AC({ latencyHint: 'interactive' });
    this.master = this.ctx.createGain();
    this.master.connect(this.ctx.destination);
    this.engine = new PianoEngine(this.ctx, this.master);
    // metronome and original recording bypass the piano's compressors: delay them to match
    const align = () => {
      const d = this.ctx.createDelay(0.1);
      d.delayTime.value = PianoEngine.LATENCY;
      d.connect(this.master);
      return d;
    };
    this.clickBus = this.ctx.createGain();
    this.clickBus.connect(align());
    this.originalGain = this.ctx.createGain();
    this.originalGain.gain.value = 0;
    this.originalGain.connect(align());
    const doc = typeof document === 'undefined' ? null : document;
    if (doc) {
      this.hidden = doc.visibilityState === 'hidden';
      doc.addEventListener('visibilitychange', () => this.setHidden(doc.visibilityState === 'hidden'));
    }
  }

  /**
   * The page went to the background (or came back). Hidden: schedule a minute ahead right away.
   * Back: wake the audio up if the phone paused it (a call, Siri).
   */
  setHidden(hidden: boolean): void {
    this.hidden = hidden;
    if (!this.playing) return;
    if (hidden) this.tick();
    else if (this.ctx.state !== 'running') void this.ctx.resume().catch(() => {});
  }

  /** The song's name for the lock screen and Control Center. */
  setNowPlaying(title: string): void {
    this.title = title;
    this.updateMediaSession();
  }

  private updateMediaSession() {
    setMediaSession({
      title: this.title,
      playing: this.playing,
      duration: this.duration,
      position: this.getTime(),
      rate: this.opts.rate,
      onPlay: () => void this.play(),
      onPause: () => this.pause(),
      onSeek: (t) => this.seek(t),
      now: () => this.getTime(),
    });
  }

  /** Scheduled ahead further than the normal look-ahead (the page was in the background). */
  private get scheduledFarAhead(): boolean {
    return this.playing && this.scheduledUntil - this.getTime() > (LOOKAHEAD + 0.3) * this.opts.rate;
  }

  /** Start again from here, after a change to what is scheduled (notes, hands, metronome, loop). */
  private reschedule() {
    if (!this.playing) return;
    const t = this.getTime();
    this.voice.allNotesOff(this.ctx.currentTime, false);
    this.startFrom(t, false);
  }

  /** The instrument that plays the scheduled notes. */
  private get voice(): PlayerVoice {
    return this.altVoice ?? this.engine;
  }

  /**
   * Play the notes with another instrument (null: the piano again). What was sounding stops; while
   * playing, the notes from here on are scheduled on the new voice.
   */
  setVoice(v: PlayerVoice | null): void {
    if (v === this.altVoice) return;
    this.voice.allNotesOff(this.ctx.currentTime, true);
    this.altVoice = v;
    this.rebuildEvents();
    if (this.playing) this.startFrom(this.getTime(), false);
  }

  /** Where another voice connects (the player's master bus). */
  get output(): AudioNode {
    return this.master;
  }

  subscribe(l: Listener): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }
  private emit() {
    this.updateMediaSession();
    for (const l of this.listeners) l();
  }

  get isPlaying(): boolean {
    return this.playing;
  }

  setSong(notes: Note[], pedal: PedalRange[], tempo: TempoInfo, duration: number): void {
    this.notes = notes;
    this.pedal = pedal;
    this.tempo = tempo;
    this.duration = duration;
    this.rebuildEvents();
  }

  /** Downbeat test for the metronome's accent (time-signature changes on the sheet); null: every beatsPerBar beats. */
  private barAccent: ((beatTime: number) => boolean) | null = null;
  setBarAccent(fn: ((beatTime: number) => boolean) | null): void {
    this.barAccent = fn;
  }

  /** Replace notes (after edits / difficulty switch) without interrupting playback. */
  updateNotes(notes: Note[], pedal: PedalRange[]): void {
    this.notes = notes;
    this.pedal = pedal;
    this.rebuildEvents();
    // notes scheduled a minute ahead in the background: play the changed ones
    if (this.scheduledFarAhead) this.reschedule();
  }

  /** Hands that play: both while another voice plays (the guitar has no hands to mute). */
  private get playHands(): Record<Hand, boolean> {
    return this.altVoice ? BOTH_HANDS : this.opts.hands;
  }

  private rebuildEvents() {
    this.events = buildEvents(this.notes, this.pedal, this.playHands);
    this.eventIdx = firstEventIndexAtOrAfter(this.events, this.playing ? this.scheduledUntil : this.pausedAt);
  }

  setOptions(partial: Partial<PlayerOptions>): void {
    const prev = this.opts;
    const prevHands = this.opts.hands;
    const prevRate = this.opts.rate;
    this.opts = { ...this.opts, ...partial };
    if (partial.hands && (partial.hands.L !== prevHands.L || partial.hands.R !== prevHands.R) && !this.altVoice) {
      this.rebuildEvents();
      if (this.scheduledFarAhead) this.reschedule();
      else if (this.playing) this.voice.allNotesOff(this.ctx.currentTime, false);
    }
    const loopChanged = 'loop' in partial && (partial.loop?.start !== prev.loop?.start || partial.loop?.end !== prev.loop?.end);
    const clickChanged = partial.metronome !== undefined && partial.metronome !== prev.metronome;
    if ((loopChanged || clickChanged) && this.scheduledFarAhead && !(partial.rate !== undefined && partial.rate !== prevRate)) this.reschedule();
    if (partial.rate !== undefined && partial.rate !== prevRate && this.playing) {
      // re-anchor at the current position with the new rate
      const now = this.getTime();
      this.voice.allNotesOff(this.ctx.currentTime, false);
      this.startFrom(now, false);
    }
    if (this.originalEl) this.originalEl.playbackRate = this.opts.rate * this.originalSync.nudge;
    this.emit();
  }

  async applyAudioSettings(s: AudioSettings, onProgress?: (l: number, t: number) => void): Promise<void> {
    this.originalGain.gain.setTargetAtTime(s.originalVolume, this.ctx.currentTime, 0.05);
    await this.engine.applySettings(s, onProgress);
  }

  /** Attach the original recording for A/B comparison with the transcription. */
  setOriginalAudio(blob: Blob | null): void {
    if (this.originalEl) {
      this.originalEl.pause();
      URL.revokeObjectURL(this.originalEl.src);
      this.originalSrc?.disconnect();
      this.originalEl = null;
      this.originalSrc = null;
    }
    if (!blob) return;
    const el = new Audio();
    el.src = URL.createObjectURL(blob);
    el.preload = 'auto';
    (el as HTMLAudioElement & { preservesPitch: boolean }).preservesPitch = true;
    this.originalSrc = this.ctx.createMediaElementSource(el);
    this.originalSrc.connect(this.originalGain);
    this.originalEl = el;
  }

  get hasOriginalAudio(): boolean {
    return this.originalEl !== null;
  }

  /** Current song time in seconds (audio clock). */
  getTime(): number {
    if (!this.playing) return this.pausedAt;
    const now = this.ctx.currentTime;
    let a = this.anchors[0];
    for (const x of this.anchors) if (x.ctxTime <= now) a = x;
    const t = a.songTime + (now - a.ctxTime) * a.rate;
    if (this.holdAt !== null && t > this.holdAt) return this.holdAt;
    return t;
  }

  /** Song time of what the listener hears right now (compensates output latency). */
  getVisualTime(): number {
    if (!this.playing) return this.pausedAt;
    const latency = (this.ctx.outputLatency || 0) + (this.ctx.baseLatency || 0) + PianoEngine.LATENCY;
    return this.getTime() - latency * this.opts.rate;
  }

  /** Seconds of count-in remaining (for the UI), 0 if none. */
  getCountInRemaining(): number {
    return this.playing ? Math.max(0, this.countInUntilCtx - this.ctx.currentTime) : 0;
  }

  getDuration(): number {
    return this.duration;
  }

  /** a play() waiting for the sound to start or the samples to load (a second tap must not start twice) */
  private starting: Promise<void> | null = null;
  /** pause() pressed while play() was still waiting: it doesn't start */
  private startCancelled = false;

  play(): Promise<void> {
    if (this.playing) return Promise.resolve();
    if (this.starting) return this.starting;
    this.startCancelled = false;
    this.starting = this.startPlaying().finally(() => (this.starting = null));
    return this.starting;
  }

  private async startPlaying(): Promise<void> {
    audioSessionForPlayback(); // iPhone: sound even with the silent switch on
    if (this.ctx.state !== 'running') await this.ctx.resume();
    if (!this.engine.loaded && !this.altVoice) await this.engine.load();
    if (this.startCancelled || this.playing) return;
    let from = this.pausedAt;
    if (from >= this.duration - 0.05) from = this.opts.loop?.start ?? 0;
    this.startFrom(from, this.opts.countIn);
    this.emit();
  }

  pause(): void {
    if (this.starting) this.startCancelled = true;
    if (!this.playing) return;
    this.pausedAt = Math.max(0, this.getTime());
    this.stopScheduling();
    this.voice.allNotesOff(this.ctx.currentTime, false);
    this.originalEl?.pause();
    this.emit();
  }

  toggle(): void {
    // a second tap while the sound is still starting means stop
    if (this.playing || this.starting) this.pause();
    else void this.play();
  }

  seek(t: number): void {
    const clamped = Math.max(0, Math.min(this.duration, t));
    this.holdAt = null; // a seek ends a wait-mode freeze (practice holds again at the next note)
    if (this.playing) {
      this.voice.allNotesOff(this.ctx.currentTime);
      this.startFrom(clamped, false);
    } else {
      this.pausedAt = clamped;
    }
    this.emit();
  }

  /** Wait mode: freeze the clock at `t` until released (practice). */
  hold(t: number | null): void {
    if (t === null && this.holdAt !== null && this.playing) {
      const resumeAt = this.holdAt;
      this.holdAt = null;
      this.startFrom(resumeAt, false);
      return;
    }
    this.holdAt = t;
  }
  get heldAt(): number | null {
    return this.holdAt;
  }

  private startFrom(songTime: number, countIn: boolean) {
    this.stopScheduling(false);
    const rate = this.opts.rate;
    const ctxNow = this.ctx.currentTime;
    let ctxStart = ctxNow + 0.06;
    this.countInUntilCtx = 0;
    if (countIn && this.tempo) {
      const beat = 60 / this.tempo.bpm / rate;
      const n = this.tempo.beatsPerBar;
      for (let i = 0; i < n; i++) this.click(ctxStart + i * beat, i === 0);
      ctxStart += n * beat;
      this.countInUntilCtx = ctxStart;
    }
    this.anchors = [{ ctxTime: ctxStart, songTime, rate }];
    if (countIn) this.anchors.unshift({ ctxTime: ctxNow, songTime: songTime - (ctxStart - ctxNow) * rate, rate });
    this.playing = true;
    this.scheduledUntil = songTime;
    this.eventIdx = firstEventIndexAtOrAfter(this.events, songTime);
    // notes already sounding at the seek point: re-strike those that began just before it
    const recent = this.notes.filter(
      (n) => this.playHands[n.hand] && n.start < songTime && n.start > songTime - 0.06 && n.start + n.dur > songTime,
    );
    for (const n of recent) this.voice.noteOn(n.midi, n.vel, ctxStart, n.id, n.hand);
    if (pedalDownAt(this.pedal, songTime)) this.voice.setPedal(true, ctxStart);
    this.beatIdx = this.tempo ? this.tempo.beats.findIndex((b) => b >= songTime) : -1;
    this.syncOriginal(ctxStart);
    this.tick();
    this.stopTimer = startTicker(() => this.tick(), TICK_MS);
  }

  /** Stop the scheduler; metronome clicks scheduled after now are cut (the notes: voice.allNotesOff). */
  private stopScheduling(setPlaying = true) {
    this.stopTimer?.();
    this.stopTimer = null;
    const now = this.ctx.currentTime;
    for (const c of this.clicks) {
      if (c.at <= now) continue;
      try {
        c.osc.stop(now);
      } catch {
        /* already stopped */
      }
    }
    this.clicks = [];
    if (setPlaying) this.playing = false;
  }

  private click(at: number, accent: boolean) {
    const now = this.ctx.currentTime;
    if (this.clicks.length > 64) this.clicks = this.clicks.filter((c) => c.at > now);
    this.clicks.push({ osc: scheduleClick(this.ctx, this.clickBus, at, accent, this.opts.metronomeVolume), at });
  }

  private songToCtx(t: number): number {
    const a = this.anchors[this.anchors.length - 1];
    return a.ctxTime + (t - a.songTime) / a.rate;
  }

  private syncOriginal(ctxStart: number) {
    const el = this.originalEl;
    if (!el) return;
    el.playbackRate = this.opts.rate;
    const delayMs = Math.max(0, (ctxStart - this.ctx.currentTime) * 1000);
    el.pause();
    // the element takes a moment to start: no correction before it has settled
    this.originalSync = newSyncState(ctxStart);
    window.setTimeout(() => {
      if (!this.playing) return;
      el.currentTime = Math.max(0, this.getTime());
      void el.play().catch(() => {});
    }, delayMs);
  }

  private tick() {
    if (!this.playing) return;
    const now = this.ctx.currentTime;
    const horizonCtx = now + (this.hidden ? BACKGROUND_AHEAD : LOOKAHEAD);
    const a = this.anchors[this.anchors.length - 1];
    let horizon = a.songTime + (horizonCtx - a.ctxTime) * a.rate;
    if (this.holdAt !== null) horizon = Math.min(horizon, this.holdAt);
    const loop = this.opts.loop;

    // (several passes when scheduling far ahead in the background)
    while (loop && loop.end > loop.start + 0.2 && horizon >= loop.end && this.scheduledUntil < loop.end) {
      this.scheduleRange(this.scheduledUntil, loop.end);
      const loopCtx = this.songToCtx(loop.end);
      this.voice.allNotesOff(loopCtx, false);
      const past = this.anchors.filter((x) => x.ctxTime <= now);
      const future = this.anchors.filter((x) => x.ctxTime > now);
      this.anchors = [...past.slice(-1), ...future, { ctxTime: loopCtx, songTime: loop.start, rate: a.rate }];
      this.scheduledUntil = loop.start;
      this.eventIdx = firstEventIndexAtOrAfter(this.events, loop.start);
      this.beatIdx = this.tempo ? this.tempo.beats.findIndex((b) => b >= loop.start) : -1;
      if (pedalDownAt(this.pedal, loop.start)) this.voice.setPedal(true, loopCtx);
      if (this.originalEl) {
        window.setTimeout(() => this.originalEl && (this.originalEl.currentTime = loop.start), Math.max(0, (loopCtx - now) * 1000));
        this.originalSync = newSyncState(loopCtx);
      }
      horizon = loop.start + (horizonCtx - loopCtx) * a.rate;
    }
    if (this.hidden) horizon = Math.min(horizon, this.duration + 0.5);
    if (horizon > this.scheduledUntil) {
      this.scheduleRange(this.scheduledUntil, horizon);
      this.scheduledUntil = horizon;
    }
    // end of song (also with a loop when playing on past its end: the playhead was after B)
    const t = this.getTime();
    const looping = !!loop && loop.end > loop.start + 0.2 && t <= loop.end + 0.5;
    if (!looping && t >= this.duration + 0.5) {
      this.pausedAt = this.duration;
      this.stopScheduling();
      this.voice.allNotesOff(now, false);
      this.originalEl?.pause();
      this.emit();
      return;
    }
    // keep the original recording in step (media elements drift): a gentle speed nudge, a seek only when far off
    const el = this.originalEl;
    if (el && !el.paused && this.countInUntilCtx <= now) {
      const act = syncStep(this.originalSync, now, t, el.currentTime, el.seeking || el.readyState < 3);
      if (act.kind === 'seek') {
        el.playbackRate = this.opts.rate;
        el.currentTime = act.to;
      } else if (act.kind === 'rate') el.playbackRate = this.opts.rate * act.factor;
    }
  }

  private scheduleRange(from: number, to: number) {
    const ev = this.events;
    while (this.eventIdx < ev.length && ev[this.eventIdx].t < to) {
      const e = ev[this.eventIdx++];
      if (e.t < from - 1e-6) continue;
      const when = this.songToCtx(e.t);
      const v = this.voice;
      if (e.kind === 'on') v.noteOn(e.midi, e.vel, when, e.tag, e.hand);
      else if (e.kind === 'off') v.noteOff(e.midi, when, e.tag);
      else v.setPedal(e.down, when);
    }
    if (this.opts.metronome && this.tempo && this.beatIdx >= 0) {
      const beats = this.tempo.beats;
      while (this.beatIdx < beats.length && beats[this.beatIdx] < to) {
        const b = beats[this.beatIdx];
        if (b >= from) {
          const accent = this.barAccent ? this.barAccent(b) : (this.beatIdx - this.tempo.downbeatIndex) % this.tempo.beatsPerBar === 0;
          this.click(this.songToCtx(b), accent);
        }
        this.beatIdx++;
      }
    }
  }

  /** Play a note immediately (MIDI keyboard / clicking the on-screen piano). */
  liveNoteOn(midi: number, vel: number): void {
    if (this.ctx.state !== 'running') {
      audioSessionForPlayback();
      void this.ctx.resume();
    }
    this.engine.noteOn(midi, vel, this.ctx.currentTime);
  }
  liveNoteOff(midi: number): void {
    this.engine.noteOff(midi, this.ctx.currentTime);
  }
  livePedal(down: boolean): void {
    this.engine.setPedal(down, this.ctx.currentTime);
  }

  dispose(): void {
    this.stopScheduling();
    this.setOriginalAudio(null);
    this.engine.dispose();
    void this.ctx.close();
  }
}
