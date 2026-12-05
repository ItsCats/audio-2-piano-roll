// Per-hand volume (Sound panel "Left hand" / "Right hand"): each note's level is scaled by its hand's slider.
import { describe, expect, it } from 'vitest';
import { buildEvents } from '../../src/lib/audio/events';
import { PianoEngine } from '../../src/lib/audio/pianoEngine';
import { DEFAULT_AUDIO_SETTINGS, type AudioSettings } from '../../src/lib/audio/types';

// A stand-in AudioContext: any node / parameter call is accepted; the first level set on each voice gain is kept.
const levels: number[] = [];
function param(owner: string): unknown {
  return new Proxy(
    { value: 0 },
    {
      get: (t, k) => {
        if (k in t) return (t as Record<string | symbol, unknown>)[k];
        if (k === 'setValueAtTime' && owner === 'voice') return (v: number) => levels.push(v);
        return () => undefined;
      },
      set: (t, k, v) => ((t as Record<string | symbol, unknown>)[k] = v) !== undefined || true,
    },
  );
}
function node(kind: string): unknown {
  const params: Record<string | symbol, unknown> = {};
  return new Proxy(
    {},
    {
      get: (_t, k) => {
        if (k === 'connect') return (n: unknown) => n;
        if (k in params) return params[k];
        if (['gain', 'frequency', 'Q', 'playbackRate', 'delayTime', 'detune', 'threshold', 'ratio', 'knee', 'attack', 'release'].includes(String(k)))
          return (params[k] = param(kind));
        return () => undefined;
      },
      set: (_t, k, v) => {
        params[k] = v;
        return true;
      },
    },
  );
}
function fakeCtx(): AudioContext {
  let gains = 0;
  const base = {
    currentTime: 0,
    sampleRate: 48000,
    destination: node('dest'),
    createBuffer: (_c: number, n: number) => ({ length: n, getChannelData: () => new Float32Array(n), copyToChannel: () => undefined }),
    // the engine's own buses are made in its constructor; gains made after that are voices
    createGain: () => node(gains++ >= 100 ? 'voice' : 'bus'),
  };
  return new Proxy(base, {
    get: (t, k) => (k in t ? (t as Record<string | symbol, unknown>)[k] : String(k).startsWith('create') ? () => node(String(k).slice(6)) : undefined),
  }) as unknown as AudioContext;
}

function engineWith(s: Partial<AudioSettings>) {
  const ctx = fakeCtx();
  const engine = new PianoEngine(ctx, node('master') as AudioNode);
  const e = engine as unknown as { settings: AudioSettings; library: unknown; voiceGains: number };
  e.settings = { ...DEFAULT_AUDIO_SETTINGS, ...s };
  e.library = { def: { id: 'x' }, pick: () => ({ sample: { buffer: {}, offset: 0 }, root: 60, layerVel: 80 }) };
  // from here on, every new gain is a voice's
  (ctx as unknown as { createGain: () => unknown }).createGain = () => node('voice');
  return engine;
}

function levelOf(s: Partial<AudioSettings>, hand?: 'L' | 'R'): number {
  levels.length = 0;
  engineWith(s).noteOn(60, 0.7, 0, 1, hand);
  expect(levels.length).toBe(1);
  return levels[0];
}

describe('per-hand volume', () => {
  it('scales the left and right hand separately', () => {
    const full = levelOf({}, 'L');
    expect(levelOf({ leftHandVolume: 0.5 }, 'L')).toBeCloseTo(full * 0.5, 6);
    expect(levelOf({ leftHandVolume: 0.5 }, 'R')).toBeCloseTo(full, 6);
    expect(levelOf({ rightHandVolume: 1.5 }, 'R')).toBeCloseTo(full * 1.5, 6);
    expect(levelOf({ leftHandVolume: 0 }, 'L')).toBe(0);
  });

  it('leaves live playing (no hand) and old saved settings alone', () => {
    const full = levelOf({}, undefined);
    expect(levelOf({ leftHandVolume: 0.2, rightHandVolume: 0.2 }, undefined)).toBeCloseTo(full, 6);
    expect(levelOf({ leftHandVolume: undefined as unknown as number }, 'L')).toBeCloseTo(full, 6);
  });

  it('note-on events carry the hand', () => {
    const notes = [
      { id: 1, midi: 40, start: 0, dur: 1, vel: 0.6, hand: 'L' as const },
      { id: 2, midi: 72, start: 0, dur: 1, vel: 0.6, hand: 'R' as const },
    ];
    const on = buildEvents(notes, [], { L: true, R: true }).filter((e) => e.kind === 'on');
    expect(on.map((e) => (e.kind === 'on' ? [e.tag, e.hand] : null))).toEqual([
      [1, 'L'],
      [2, 'R'],
    ]);
  });
});
