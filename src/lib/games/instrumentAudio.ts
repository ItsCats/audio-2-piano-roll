/**
 * The sound of the free-play instruments in "Play a game while you wait": the mini piano plays the
 * site's light upright piano recordings (Upright Piano KW, public/samples/upright: 26 notes, 0.5 MB,
 * never the big grand set), the guitar plays the Guitar view's own voice (lib/guitar/synth.ts: clean
 * recordings, Crunch and Distorted through its amp, Acoustic its plucked string).
 *
 * Like the games' sound (lib/games/synth.ts): the audio context is made on the first tap or key press,
 * on an iPhone with the 'ambient' audio session (the silent switch mutes it, other music keeps
 * playing), suspended when nothing has sounded for a while (a running context keeps an audio thread
 * busy while the import needs the processor) and closed when the instrument closes.
 */
import { fetchBig } from '../bigFiles';
import { audioSessionForEffects } from '../audio/audioSession';
import { loadManifest } from '../audio/sampleLibrary';
import type { GuitarSound } from '../guitar/types';
import type { GuitarSynth } from '../guitar/synth';
import { GUITAR_MAX_FRET, GUITAR_OPEN } from './instruments';

/** the instruments are meant to be heard (the games' effects are quieter, GAME_VOLUME) */
export const INSTRUMENT_VOLUME = 0.6;
/** suspend after this long without a new note (the last one has rung out by then) */
export const INSTRUMENT_IDLE_MS = 6000;
const PIANO_RELEASE = 0.12;

const SAMPLE_BASE = `${import.meta.env.BASE_URL}samples/`;

interface Host {
  /** the context, made / woken from a gesture; null while muted or without Web Audio */
  ensure(): AudioContext | null;
  ctx(): AudioContext | null;
  out(): AudioNode | null;
  /** a note was played: push the idle suspend back */
  touch(): void;
  setMuted(m: boolean): void;
  muted(): boolean;
  close(): void;
  closed(): boolean;
}

function createHost(muted: boolean, onCreate: (ctx: AudioContext, out: AudioNode) => void): Host {
  let ctx: AudioContext | null = null;
  let out: AudioNode | null = null;
  let isMuted = muted;
  let isClosed = false;
  let idle: ReturnType<typeof setTimeout> | null = null;
  let endSession: (() => void) | null = null;
  const idleLater = () => {
    if (idle) clearTimeout(idle);
    idle = setTimeout(() => {
      idle = null;
      if (ctx && ctx.state === 'running') void ctx.suspend().catch(() => undefined);
    }, INSTRUMENT_IDLE_MS);
  };
  const host: Host = {
    ensure() {
      if (isClosed || isMuted) return null;
      if (!ctx) {
        try {
          const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
          if (!AC) return null;
          endSession ??= audioSessionForEffects();
          ctx = new AC({ latencyHint: 'interactive' });
          // chords stay clean: a gentle limiter before the speaker
          const comp = ctx.createDynamicsCompressor();
          comp.threshold.value = -10;
          comp.ratio.value = 6;
          comp.attack.value = 0.003;
          comp.release.value = 0.2;
          const g = ctx.createGain();
          g.gain.value = INSTRUMENT_VOLUME;
          g.connect(comp).connect(ctx.destination);
          out = g;
          onCreate(ctx, g);
        } catch {
          ctx = null;
          out = null;
          return null;
        }
      }
      if (ctx.state === 'suspended') void ctx.resume().catch(() => undefined);
      idleLater();
      return ctx;
    },
    ctx: () => (isMuted || isClosed ? null : ctx),
    out: () => out,
    touch: idleLater,
    setMuted(m) {
      isMuted = m;
      if (m && ctx && ctx.state === 'running') void ctx.suspend().catch(() => undefined);
    },
    muted: () => isMuted,
    close() {
      isClosed = true;
      if (idle) clearTimeout(idle);
      endSession?.();
      const c = ctx;
      ctx = null;
      out = null;
      if (c) void c.close().catch(() => undefined);
    },
    closed: () => isClosed,
  };
  return host;
}

// ---------------------------------------------------------------- piano

export interface PianoAudio {
  /** call from a tap / key press: creates or wakes the sound, starts loading the recordings */
  unlock(): void;
  down(midi: number, velocity?: number): void;
  up(midi: number): void;
  setSustain(on: boolean): void;
  setMuted(muted: boolean): void;
  close(): void;
  /** how many of the recordings have loaded (tests) */
  loaded(): number;
}

interface Zone {
  midi: number;
  buffer: AudioBuffer;
  offset: number;
}

function leadingSilence(buf: AudioBuffer): number {
  const ch = buf.getChannelData(0);
  const limit = Math.min(ch.length, Math.round(buf.sampleRate * 0.08));
  for (let i = 0; i < limit; i++) if (Math.abs(ch[i]) > 0.0006) return Math.max(0, (i - 32) / buf.sampleRate);
  return 0;
}

export function createPianoAudio(muted: boolean): PianoAudio {
  const zones: Zone[] = [];
  const voices = new Map<number, { src: AudioBufferSourceNode; gain: GainNode }>();
  const held = new Set<number>();
  let sustain = false;
  let loading: Promise<void> | null = null;

  const load = (ctx: BaseAudioContext) => {
    if (loading) return;
    loading = loadManifest()
      .then(async (m) => {
        const lib = m.libraries.find((l) => l.id === 'upright-kw');
        if (!lib) return;
        // middle of the keyboard first: those are played first
        const todo = lib.zones.map((z) => ({ midi: z.midi, file: z.layers[0].file })).sort((a, b) => Math.abs(a.midi - 64) - Math.abs(b.midi - 64));
        let next = 0;
        await Promise.all(
          Array.from({ length: 4 }, async () => {
            while (next < todo.length && !host.closed()) {
              const z = todo[next++];
              try {
                const res = await fetchBig(SAMPLE_BASE + z.file);
                if (!res.ok) continue;
                const buffer = await ctx.decodeAudioData(await res.arrayBuffer());
                zones.push({ midi: z.midi, buffer, offset: leadingSilence(buffer) });
              } catch {
                /* that note plays from a neighbor (or the simple tone) */
              }
            }
          }),
        );
      })
      .catch(() => undefined);
  };
  const host = createHost(muted, (ctx) => load(ctx));

  const stop = (midi: number, at: number) => {
    const v = voices.get(midi);
    if (!v) return;
    voices.delete(midi);
    try {
      v.gain.gain.cancelScheduledValues(at);
      v.gain.gain.setTargetAtTime(0, at, PIANO_RELEASE);
      v.src.stop(at + PIANO_RELEASE * 8);
    } catch {
      /* already stopped */
    }
  };

  return {
    unlock() {
      host.ensure();
    },
    down(midi, velocity = 0.8) {
      const ctx = host.ctx() ?? host.ensure();
      const out = host.out();
      if (!ctx || !out) return;
      host.touch();
      held.add(midi);
      const at = ctx.currentTime + 0.003;
      stop(midi, at);
      const gain = ctx.createGain();
      const vel = Math.max(0.1, Math.min(1, velocity));
      gain.gain.value = 0.3 + 0.7 * vel * vel;
      let src: AudioBufferSourceNode;
      let offset = 0;
      const zone = zones.length ? zones.reduce((a, b) => (Math.abs(b.midi - midi) < Math.abs(a.midi - midi) ? b : a)) : null;
      if (zone && Math.abs(zone.midi - midi) <= 6) {
        src = ctx.createBufferSource();
        src.buffer = zone.buffer;
        src.playbackRate.value = Math.pow(2, (midi - zone.midi) / 12);
        offset = zone.offset;
      } else {
        // the recordings are still loading: a simple soft tone
        const len = Math.round(ctx.sampleRate * 1.2);
        const b = ctx.createBuffer(1, len, ctx.sampleRate);
        const d = b.getChannelData(0);
        const f = 440 * Math.pow(2, (midi - 69) / 12);
        for (let i = 0; i < len; i++) {
          const t = i / ctx.sampleRate;
          d[i] = 0.35 * Math.exp(-3.2 * t) * (Math.sin(2 * Math.PI * f * t) + 0.3 * Math.sin(4 * Math.PI * f * t)) * Math.min(1, t * 400);
        }
        src = ctx.createBufferSource();
        src.buffer = b;
      }
      src.connect(gain).connect(out);
      src.onended = () => {
        gain.disconnect();
        if (voices.get(midi)?.src === src) voices.delete(midi);
      };
      src.start(at, offset);
      voices.set(midi, { src, gain });
    },
    up(midi) {
      held.delete(midi);
      const ctx = host.ctx();
      if (!ctx || sustain) return;
      stop(midi, ctx.currentTime);
    },
    setSustain(on) {
      sustain = on;
      const ctx = host.ctx();
      if (on || !ctx) return;
      for (const m of [...voices.keys()]) if (!held.has(m)) stop(m, ctx.currentTime);
    },
    setMuted(m) {
      if (m) {
        const ctx = host.ctx();
        if (ctx) for (const k of [...voices.keys()]) stop(k, ctx.currentTime);
      }
      host.setMuted(m);
    },
    close() {
      voices.clear();
      host.close();
    },
    loaded: () => zones.length,
  };
}

// ---------------------------------------------------------------- guitar

export interface GuitarAudio {
  unlock(): void;
  /** string 1 = high e … 6 = low E; `delay` seconds from now (a strum) */
  pluck(string: number, fret: number, velocity?: number, delay?: number): void;
  setSound(sound: GuitarSound): void;
  setMuted(muted: boolean): void;
  close(): void;
}

/** the id of a string + fret for the guitar voice (it stops the note still ringing on the same string) */
const posId = (string: number, fret: number) => string * 100 + fret;

export function createGuitarAudio(muted: boolean, sound: GuitarSound): GuitarAudio {
  let synth: GuitarSynth | null = null;
  let current = sound;
  let making: Promise<void> | null = null;
  const host = createHost(muted, (ctx, out) => {
    // the guitar voice is its own chunk (the Guitar view's); loaded on the first tap
    making = import('../guitar/synth').then(({ GuitarSynth }) => {
      if (host.closed() || host.ctx() !== ctx) return;
      const s = new GuitarSynth(ctx, out, 1, current);
      const positions: { id: number; string: number; midi: number }[] = [];
      for (let st = 1; st <= 6; st++) for (let f = 0; f <= GUITAR_MAX_FRET + 4; f++) positions.push({ id: posId(st, f), string: st, midi: GUITAR_OPEN[st - 1] + f });
      s.setStrings(positions, false);
      synth = s;
    });
  });
  const play = (string: number, fret: number, velocity: number, delay: number) => {
    const ctx = host.ctx();
    if (!ctx || !synth) return;
    host.touch();
    synth.noteOn(GUITAR_OPEN[string - 1] + fret, velocity, ctx.currentTime + 0.003 + delay, posId(string, fret));
  };
  return {
    unlock() {
      host.ensure();
    },
    pluck(string, fret, velocity = 0.8, delay = 0) {
      if (!host.ensure()) return;
      if (synth) play(string, fret, velocity, delay);
      // the first tap: the voice is still loading (a moment); play the note when it is there
      else void making?.then(() => play(string, fret, velocity, delay));
    },
    setSound(s) {
      current = s;
      synth?.setSound(s);
    },
    setMuted(m) {
      if (m) synth?.allNotesOff();
      host.setMuted(m);
    },
    close() {
      synth?.dispose();
      synth = null;
      host.close();
    },
  };
}
