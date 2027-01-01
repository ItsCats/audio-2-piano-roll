/** A note's own sustain and reverb (Note.ring, Note.reverb): what plays, and that they survive saving, sharing and rebuilding. */
import { describe, expect, it } from 'vitest';
import { buildEvents } from '../../src/lib/audio/events';
import { PianoEngine } from '../../src/lib/audio/pianoEngine';
import { carryMarks } from '../../src/lib/sheet/carry';
import { demoSong, easyMediumFromHard, resetLevel } from '../../src/lib/songs';
import { sharePayloadToSong, songToSharePayload } from '../../src/lib/share/payload';
import { validateSharePayload } from '../../src/lib/share/format';
import { sanitizeSheetData } from '../../src/lib/sheet/sanitize';
import type { Arrangement, Note } from '../../src/lib/music/types';

const note = (id: number, start: number, extra: Partial<Note> = {}): Note => ({ id, midi: 60, start, dur: 0.5, vel: 0.7, hand: 'R', ...extra });

describe('what plays', () => {
  it('the events carry it, and say nothing for normal notes', () => {
    const ev = buildEvents([note(1, 0), note(2, 1, { ring: 0, reverb: 2 })], [], { L: true, R: true });
    expect(ev.map((e) => ('ring' in e ? e.ring : 'reverb' in e ? e.reverb : null))).toEqual([null, null, 2, 0]);
    expect(Object.keys(ev[0])).not.toContain('reverb');
  });

  /** an engine on a made-up audio context: when each string was told to stop, and how loud it goes into which bus */
  function engine() {
    const stops: number[] = [];
    const param = () => ({ value: 1, setValueAtTime: () => undefined, setTargetAtTime: () => undefined, cancelScheduledValues: () => undefined });
    const sends: number[] = [];
    const node = (kind: string): Record<string, unknown> => {
      const own: Record<string, unknown> = { connect: (x: unknown) => x, disconnect: () => undefined, start: () => undefined, stop: (t: number) => stops.push(t) };
      if (kind === 'Gain') {
        const g = param();
        own.gain = Object.defineProperty(g, 'value', { get: () => 1, set: (v: number) => sends.push(v) });
      }
      return new Proxy(own, { get: (o, k) => (k in o ? o[k as string] : (o[k as string] = param())), set: (o, k, v) => ((o[k as string] = v), true) });
    };
    const ctx = new Proxy({ currentTime: 0, sampleRate: 44100, createBuffer: (_c: number, n: number) => ({ length: n, getChannelData: () => new Float32Array(n) }) } as Record<string, unknown>, {
      get: (o, k) => (k in o ? o[k as string] : String(k).startsWith('create') ? () => node(String(k).slice(6)) : undefined),
    });
    const e = new PianoEngine(ctx as unknown as BaseAudioContext, {} as AudioNode);
    (e as unknown as { library: unknown }).library = { pick: (root: number) => ({ root, layerVel: 90, sample: { buffer: {}, offset: 0 } }), pedalNoise: () => undefined, release: () => undefined, def: { id: 'x' } };
    sends.length = 0;
    return { e, stops, sends };
  }
  const stopAfter = (ring: number | undefined, pedal: boolean) => {
    const { e, stops } = engine();
    if (pedal) e.setPedal(true, 0);
    e.noteOn(60, 0.7, 1, 1);
    e.noteOff(60, 2, 1, ring);
    return stops.at(-1);
  };

  it('stops with the key whatever the pedal does, or rings on without it', () => {
    const plain = stopAfter(undefined, false)!;
    expect(stopAfter(undefined, true)).toBeUndefined();
    expect(stopAfter(0, true)).toBeCloseTo(plain, 6);
    expect(stopAfter(1, false)).toBeCloseTo(plain + 1, 6);
    expect(stopAfter(1, true)).toBeCloseTo(plain + 1, 6);
  });

  it('a string that still rings is stopped when its key is struck again, and the pedal coming up leaves it alone', () => {
    const { e, stops } = engine();
    e.setPedal(true, 0);
    e.noteOn(60, 0.7, 1, 1);
    e.noteOff(60, 2, 1, 4);
    const end = stops.at(-1)!;
    e.setPedal(false, 2.5);
    expect(stops.at(-1)).toBe(end);
    e.noteOn(60, 0.7, 3, 2);
    expect(stops.at(-1)!).toBeLessThan(3.5);
  });

  it('its share of the reverb is its own; a normal note makes nothing extra', () => {
    const { e, sends } = engine();
    e.noteOn(60, 0.7, 1, 1);
    expect(sends).toEqual([]);
    e.noteOn(62, 0.7, 1, 2, 'R', 2);
    expect(sends.at(-1)).toBe(2);
    const n = sends.length;
    e.noteOn(64, 0.7, 1, 3, 'R', 0);
    expect(sends).toHaveLength(n);
  });
});

describe('what is kept', () => {
  const song = () => {
    const s = demoSong();
    s.arrangements.hard.notes[3] = { ...s.arrangements.hard.notes[3], ring: 2, reverb: 0 };
    s.arrangements.hard.edited = true;
    return s;
  };
  const marked = (a: Arrangement) => a.notes.filter((n) => n.ring !== undefined || n.reverb !== undefined).map((n) => [n.ring, n.reverb]);

  it('in a share link, but not in its detected notes', () => {
    const check = validateSharePayload(JSON.parse(JSON.stringify(songToSharePayload(song(), 'hard'))));
    if (!check.ok) throw new Error('refused');
    const back = sharePayloadToSong(check.payload, { id: 'x' });
    expect(marked(back.arrangements.hard)).toEqual([[2, 0]]);
    expect(back.base.some((n) => n.ring !== undefined || n.reverb !== undefined)).toBe(false);
  });
  it('a share with impossible values is refused', () => {
    const p = JSON.parse(JSON.stringify(songToSharePayload(song(), 'hard')));
    const x = p.levels.hard.notes.find((n: unknown[]) => (n[6] as { g?: number } | undefined)?.g !== undefined);
    x[6].g = 99;
    expect(validateSharePayload(p).ok).toBe(false);
  });
  it('in a saved song: impossible values are dropped', () => {
    const s = song();
    s.arrangements.hard.notes[4] = { ...s.arrangements.hard.notes[4], ring: -1, reverb: 'much' as never };
    expect(marked(sanitizeSheetData(s).arrangements.hard)).toEqual([[2, 0]]);
  });
  it('carried over to Easy and Medium where the note is there too, and gone after a reset', () => {
    const hard: Arrangement = { notes: [note(1, 0, { ring: 1 }), note(2, 1, { reverb: 2 })], pedal: [], edited: true, generatedAt: 0 };
    const easy: Arrangement = { notes: [note(7, 0), note(8, 2)], pedal: [], edited: false, generatedAt: 0 };
    expect(carryMarks(hard, easy).notes.map((n) => n.ring)).toEqual([1, undefined]);
    const s = song();
    for (const d of ['easy', 'medium'] as const) expect(marked(easyMediumFromHard(s).arrangements[d]).length).toBeLessThanOrEqual(1);
    const r = resetLevel(s, 'hard');
    expect(marked(r.song.arrangements.hard)).toEqual([]);
    expect(r.changed).toBe(true);
  });
});
