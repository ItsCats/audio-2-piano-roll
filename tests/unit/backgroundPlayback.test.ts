import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// A stand-in AudioContext: every node and parameter accepts any call; source stops are recorded.
const stops: { kind: string; at: number }[] = [];
function param(): unknown {
  return new Proxy(
    { value: 0 },
    {
      get: (t, k) => (k in t ? (t as Record<string | symbol, unknown>)[k] : () => undefined),
      set: (t, k, v) => ((t as Record<string | symbol, unknown>)[k] = v) !== undefined || true,
    },
  );
}
function node(kind: string): unknown {
  const params: Record<string | symbol, unknown> = {};
  const self: unknown = new Proxy(
    {},
    {
      get: (_t, k) => {
        if (k === 'connect') return (n: unknown) => n;
        if (k === 'stop') return (at = 0) => stops.push({ kind, at });
        if (k in params) return params[k];
        if (['gain', 'frequency', 'Q', 'playbackRate', 'delayTime', 'detune', 'threshold', 'ratio', 'knee', 'attack', 'release'].includes(String(k))) return (params[k] = param());
        return () => undefined;
      },
      set: (_t, k, v) => {
        params[k] = v;
        return true;
      },
    },
  );
  return self;
}
/** how the next contexts behave: 'frozen' says running but its clock stands still, 'dead' never answers resume() */
let kinds: ('ok' | 'frozen' | 'dead' | 'wakes')[] = [];
const made: FakeCtx[] = [];
class FakeCtx {
  kind = kinds.shift() ?? 'ok';
  closed = false;
  currentTime = 0;
  state = 'running';
  sampleRate = 48000;
  destination = node('dest');
  outputLatency = 0;
  baseLatency = 0;
  resume = (): Promise<void> => {
    if (this.kind === 'dead') return new Promise(() => undefined);
    this.state = 'running';
    return Promise.resolve();
  };
  suspend = async () => {
    this.state = 'suspended';
    if (this.kind === 'wakes') this.kind = 'ok';
  };
  close = async () => void (this.closed = true);
  createBuffer = (_c: number, n: number) => ({ length: n, getChannelData: () => new Float32Array(n), copyToChannel: () => undefined });
  constructor() {
    if (this.kind === 'dead') this.state = 'suspended';
    made.push(this);
    return new Proxy(this, {
      get: (t, k) => (k in t ? (t as unknown as Record<string | symbol, unknown>)[k] : String(k).startsWith('create') ? () => node(String(k).slice(6)) : undefined),
    });
  }
}

interface Ev {
  kind: 'on' | 'off' | 'all';
  midi?: number;
  at: number;
}

async function setup() {
  (globalThis as unknown as { window: unknown }).window = { AudioContext: FakeCtx, setTimeout, clearTimeout };
  const { PlaybackController, BACKGROUND_AHEAD } = await import('../../src/lib/audio/player');
  const p = new PlaybackController();
  const evs: Ev[] = [];
  p.setVoice({
    noteOn: (midi, _v, at) => evs.push({ kind: 'on', midi, at }),
    noteOff: (midi, at) => evs.push({ kind: 'off', midi, at }),
    allNotesOff: (at = 0) => evs.push({ kind: 'all', at }),
    setPedal: () => undefined,
  });
  // a note every half second for 3 minutes
  const notes = Array.from({ length: 360 }, (_, i) => ({ id: i + 1, midi: 60 + (i % 12), start: i * 0.5, dur: 0.4, vel: 0.7, hand: 'R' as const }));
  const beats = Array.from({ length: 360 }, (_, i) => i * 0.5);
  p.setSong(notes, [], { bpm: 120, beats, beatsPerBar: 4, downbeatIndex: 0 } as never, 180);
  const ctx = p.ctx as unknown as FakeCtx;
  return { p, evs, ctx, BACKGROUND_AHEAD };
}

const lastOn = (evs: Ev[]) => Math.max(...evs.filter((e) => e.kind === 'on').map((e) => e.at));

describe('playback in the background (iPhone: another app in front)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.resetModules();
    stops.length = 0;
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('schedules only a moment ahead while visible, a minute ahead once hidden', async () => {
    const { p, evs, ctx, BACKGROUND_AHEAD } = await setup();
    await p.play();
    expect(lastOn(evs)).toBeLessThan(0.5);
    ctx.currentTime = 1;
    p.setHidden(true);
    // right away, without waiting for a timer (the page may get no more time for a while)
    expect(lastOn(evs)).toBeGreaterThan(BACKGROUND_AHEAD - 1);
    expect(lastOn(evs)).toBeLessThan(BACKGROUND_AHEAD + 2);
    // later timers top it up, up to the end of the song
    ctx.currentTime = 150;
    vi.advanceTimersByTime(30);
    expect(lastOn(evs)).toBeGreaterThan(179);
    p.dispose();
  });

  it('pause and edits cut what was scheduled ahead', async () => {
    const { p, evs, ctx } = await setup();
    p.setOptions({ metronome: true });
    await p.play();
    p.setHidden(true);
    ctx.currentTime = 2;
    const clicksAhead = stops.filter((s) => s.kind === 'Oscillator').length;
    p.pause();
    const all = evs.filter((e) => e.kind === 'all');
    expect(all.at(-1)!.at).toBe(2);
    // every metronome click after now is stopped before it plays
    const cut = stops.filter((s) => s.kind === 'Oscillator').slice(clicksAhead);
    expect(cut.length).toBeGreaterThan(100);
    expect(cut.every((s) => s.at === 2)).toBe(true);

    // playing again in the background, then an edit: the changed notes are what plays
    await p.play();
    ctx.currentTime = 3;
    p.setHidden(true);
    evs.length = 0;
    p.updateNotes([{ id: 1, midi: 40, start: 10, dur: 1, vel: 0.5, hand: 'L' }], []);
    expect(evs[0].kind).toBe('all');
    expect(evs.filter((e) => e.kind === 'on').map((e) => e.midi)).toEqual([40]);
    p.dispose();
  });

  it('loops several times ahead while hidden', async () => {
    const { p, evs, ctx } = await setup();
    p.setOptions({ loop: { start: 0, end: 2 } });
    await p.play();
    ctx.currentTime = 0.5;
    p.setHidden(true);
    const ons = evs.filter((e) => e.kind === 'on');
    // 4 notes per 2-second pass, about 30 passes in a minute
    expect(ons.length).toBeGreaterThan(100);
    expect(new Set(ons.map((e) => e.midi))).toEqual(new Set([60, 61, 62, 63]));
    // song time keeps going round the loop
    ctx.currentTime = 40.7;
    expect(p.getTime()).toBeGreaterThanOrEqual(0);
    expect(p.getTime()).toBeLessThan(2);
    p.dispose();
  });

  it('back in front: wakes the audio if the phone paused it', async () => {
    const { p, ctx } = await setup();
    await p.play();
    const resume = vi.fn(async () => undefined);
    ctx.resume = resume;
    ctx.state = 'interrupted';
    p.setHidden(true);
    p.setHidden(false);
    expect(resume).toHaveBeenCalled();
    p.dispose();
  });
});

describe('piano engine: cutting notes scheduled ahead', () => {
  it('a note that starts and ends later never sounds after allNotesOff', async () => {
    stops.length = 0;
    const { PianoEngine } = await import('../../src/lib/audio/pianoEngine');
    const ctx = new FakeCtx() as unknown as AudioContext;
    const e = new PianoEngine(ctx, node('out') as AudioNode);
    (e as unknown as { library: unknown }).library = {
      pick: () => ({ sample: { buffer: {}, offset: 0 }, root: 60, layerVel: 64 }),
      release: () => undefined,
      pedalNoise: () => undefined,
      def: {},
    };
    e.noteOn(60, 0.7, 10, 1);
    e.noteOff(60, 11, 1);
    const before = stops.length;
    e.allNotesOff(0, false);
    const cut = stops.slice(before);
    expect(cut.length).toBe(1);
    expect(cut[0].at).toBeLessThan(10); // stopped before it starts: silent
    expect(e.activeVoices).toBe(0);
  });
});

describe('the phone\u2019s audio is stuck (iPhone: the song never starts after an import)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.resetModules();
    kinds = [];
    made.length = 0;
  });
  afterEach(() => {
    kinds = [];
    vi.useRealTimers();
  });
  /** real time passes: the clocks of the contexts that work move with it */
  const pass = async (ms: number) => {
    for (let t = 0; t < ms; t += 20) {
      for (const c of made) if (c.kind === 'ok' && c.state === 'running' && !c.closed) c.currentTime += 0.02;
      await vi.advanceTimersByTimeAsync(20);
    }
  };
  const start = async (...k: typeof kinds) => {
    kinds = k;
    const r = await setup();
    const stuck = vi.fn();
    const rebuilt = vi.fn();
    r.p.onSoundStuck = stuck;
    r.p.onAudioRebuilt(rebuilt);
    return { ...r, stuck, rebuilt };
  };

  it('a clock that moves is left alone', async () => {
    const { p, stuck, rebuilt } = await start('ok');
    await p.play();
    await pass(5000);
    expect(p.getTime()).toBeGreaterThan(4.5);
    expect([made.length, stuck.mock.calls.length, rebuilt.mock.calls.length]).toEqual([1, 0, 0]);
    p.dispose();
  });

  it('suspends and resumes a frozen context first', async () => {
    const { p, rebuilt } = await start('wakes');
    await p.play();
    await pass(2000);
    expect(p.getTime()).toBeGreaterThan(1);
    expect(rebuilt).not.toHaveBeenCalled();
    p.dispose();
  });

  it('then goes on from the same place on a new context', async () => {
    const { p, stuck, rebuilt } = await start('frozen', 'ok');
    p.seek(30);
    await p.play();
    await pass(3000);
    expect(p.isPlaying).toBe(true);
    expect(p.getTime()).toBeGreaterThan(31);
    expect(p.getTime()).toBeLessThan(33);
    expect([made.length, made[0].closed, rebuilt.mock.calls.length, stuck.mock.calls.length]).toEqual([2, true, 1, 0]);
    p.dispose();
  });

  it('a new context is made inside the next tap when a stuck song was paused', async () => {
    const { p } = await start('frozen', 'ok');
    await p.play();
    await pass(400);
    p.pause();
    expect(made).toHaveLength(1);
    void p.play();
    expect(made).toHaveLength(2); // before anything is awaited: still inside the tap
    await pass(1000);
    expect(p.getTime()).toBeGreaterThan(0.7);
    p.dispose();
  });

  it('a resume() that never answers does not leave Play dead', async () => {
    const { p } = await start('dead', 'ok');
    void p.play();
    await pass(3000);
    expect(p.isPlaying).toBe(true);
    expect(p.getTime()).toBeGreaterThan(1);
    p.dispose();
  });

  it('says so when nothing helps, and Play can be pressed again', async () => {
    for (const k of ['frozen', 'dead'] as const) {
      made.length = 0;
      const { p, stuck } = await start(k, k, 'ok');
      void p.play();
      await pass(6000);
      expect(p.isPlaying).toBe(false);
      expect(stuck).toHaveBeenCalledTimes(1);
      void p.play();
      await pass(1000);
      expect(p.getTime()).toBeGreaterThan(0.7);
      p.dispose();
    }
  });

  it('pause while the new context starts means pause', async () => {
    const { p, stuck } = await start('frozen', 'dead', 'ok');
    await p.play();
    await pass(1400);
    p.toggle();
    await pass(3000);
    expect([p.isPlaying, stuck.mock.calls.length]).toEqual([false, 0]);
    p.dispose();
  });
});
