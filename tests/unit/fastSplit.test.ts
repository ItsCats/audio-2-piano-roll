/**
 * The Splitter (TranscribeOptions.splitter) through the real transcribeAudio, with the decoder, the Basic Pitch
 * worker, both separators and the band model faked: which separator runs, what the band model hears, and
 * what the result and the progress say.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SeparationResult } from '../../src/lib/separation';

const SR = 22050;
const SECONDS = 4;
const N = SR * SECONDS;
const tone = (f: number, a: number, n = N, rate = SR) => Float32Array.from({ length: n }, (_, i) => a * Math.sin((2 * Math.PI * f * i) / rate));
/** the mix: an instrument (440 Hz), a bass (55 Hz) and a singer (660 Hz) */
const other = tone(440, 0.4);
const bass = tone(55, 0.3);
const vocals = tone(660, 0.4);
const mix22 = Float32Array.from(other, (v, i) => v + bass[i] + vocals[i]);

vi.mock('../../src/lib/transcription/decode', async (orig) => ({
  ...(await orig<typeof import('../../src/lib/transcription/decode')>()),
  decodeToRate: vi.fn(async (_blob: Blob, rate: number) => {
    const data = mix22;
    return { numberOfChannels: 1, length: data.length, sampleRate: rate, duration: data.length / rate, getChannelData: () => data } as unknown as AudioBuffer;
  }),
}));
vi.mock('../../src/lib/separation', async (orig) => ({
  ...(await orig<typeof import('../../src/lib/separation')>()),
  separateStems: vi.fn(),
  separateFast: vi.fn(),
  separationSupport: () => ({ ok: true, recommended: true, estSecondsPerMinute: 60, maxSeconds: 600 }),
  spleeterSupport: () => ({ ok: true, recommended: true, estSecondsPerMinute: 4, maxSeconds: 600 }),
}));
vi.mock('../../src/lib/pianoSpecialist', () => ({
  runPianoSpecialist: vi.fn(async () => ({ frame: new Float32Array(0), onset: new Float32Array(0), offset: new Float32Array(0), velocity: new Float32Array(0), nFrames: 0, fps: 100, ms: 1, threads: 3 })),
}));
vi.mock('../../src/lib/pianoSpecialist/postprocess', () => ({
  regressionToNotes: () => Array.from({ length: 8 }, (_, k) => ({ id: k + 1, midi: 48 + k * 3, start: k * 0.4, dur: 0.3, vel: 0.7, hand: k < 3 ? 'L' : 'R' })),
}));

/** The Basic Pitch worker (the vocal pass): a clear sung line, and what it heard. */
class FakeWorker {
  static heard: Float32Array[] = [];
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  onerror: unknown = null;
  postMessage(msg: { type: string; jobId: number; audio?: Float32Array; id?: number }) {
    // the barline model (its own worker, requests by id): not here, so the tracked bars are kept
    if (msg.id !== undefined && msg.jobId === undefined) return queueMicrotask(() => this.onmessage?.({ data: { id: msg.id, ok: false, error: 'no barline model in tests' } }));
    if (msg.type === 'extract') queueMicrotask(() => this.onmessage?.({ data: { type: 'extracted', jobId: msg.jobId, notes: [] } }));
    if (msg.type !== 'transcribe') return;
    FakeWorker.heard.push(msg.audio!.slice());
    const nFrames = Math.ceil(SECONDS * 86.13);
    const ev = (midi: number, s: number, e: number) => ({ midi, startFrame: s, endFrame: e, amplitude: 0.8, onset: 0.9 });
    queueMicrotask(() =>
      this.onmessage?.({
        data: {
          type: 'transcribed',
          jobId: msg.jobId,
          notes: [72, 74, 76, 77, 79, 77, 76, 74, 72, 74].map((m, k) => ev(m, 5 + k * 33, 33 + k * 33)),
          nFrames,
          frames: new Uint8Array(nFrames * 88),
          onsets: new Uint8Array(nFrames * 88),
          rms: new Float32Array(nFrames).fill(0.3),
          backend: 'wasm',
          ms: 1,
        },
      }),
    );
  }
  terminate() {}
}

const P = await import('../../src/lib/transcription/pipeline');
const separation = await import('../../src/lib/separation');
const specialist = await import('../../src/lib/pianoSpecialist');
const mix = P.EXTRACTION_PRESETS.mix;
const blob = () => new Blob([new Uint8Array(100)], { type: 'audio/wav' });

/** a separation whose accompaniment is the instrument only, so what the band model hears shows where it came from */
function sepResult(engine: SeparationResult['engine'], present: boolean): SeparationResult {
  return {
    sampleRate: SR,
    vocals: vocals.slice(),
    accomp: other.slice(),
    ...(engine === 'scnet-browser' ? { bass: bass.slice() } : {}),
    vocalPresence: { activeFraction: present ? 0.9 : 0, relDb: present ? -3 : -40, present },
    engine,
    ms: engine === 'spleeter-browser' ? 900 : 60_000,
    threads: 3,
  };
}
/** normalised dot product of two signals */
const corr = (a: Float32Array, b: Float32Array) => {
  let ab = 0;
  let aa = 0;
  let bb = 0;
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    ab += a[i] * b[i];
    aa += a[i] * a[i];
    bb += b[i] * b[i];
  }
  return ab / Math.sqrt(aa * bb + 1e-20);
};
/** what the band model heard, against a 16 kHz tone */
const heardTone = (f: number) => corr(vi.mocked(specialist.runPianoSpecialist).mock.calls[0][0], tone(f, 1, 16000 * SECONDS, 16000));

beforeEach(() => {
  vi.stubGlobal('Worker', FakeWorker);
  vi.stubGlobal('location', new URL('http://localhost/import'));
  FakeWorker.heard = [];
  vi.mocked(separation.separateStems).mockReset();
  vi.mocked(separation.separateFast).mockReset();
  vi.mocked(specialist.runPianoSpecialist).mockClear();
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('usesFastSplit', () => {
  it('for Full song with the band model and for Piano solo, separated in the browser, and the Splitter on Fast', () => {
    const base = { splitter: 'fast' as const, bandModel: true };
    expect(P.usesFastSplit(base)).toBe(true);
    expect(P.usesFastSplit({ ...base, splitter: 'best' })).toBe(false);
    expect(P.usesFastSplit({ bandModel: true })).toBe(false);
    expect(P.usesFastSplit({ ...base, bandModel: false })).toBe(false);
    expect(P.usesFastSplit({ splitter: 'fast', pianoPart: true })).toBe(true);
    expect(P.usesFastSplit({ splitter: 'fast', pianoPart: true, engine: 'piano-specialist' })).toBe(true);
    expect(P.usesFastSplit({ splitter: 'best', pianoPart: true })).toBe(false);
    expect(P.usesFastSplit({ ...base, engine: 'piano-specialist' })).toBe(false);
    const stems = { vocals: blob(), accomp: blob() } as NonNullable<Parameters<typeof P.usesFastSplit>[0]['stems']>;
    expect(P.usesFastSplit({ ...base, stems })).toBe(false);
    expect(P.usesFastSplit({ splitter: 'fast', pianoPart: true, stems })).toBe(false);
  });
});

describe('the Splitter in the pipeline', () => {
  it('Fast: the fast split runs (not SCNet), says "Separating the singing", and the result records it', async () => {
    vi.mocked(separation.separateFast).mockImplementation(async (_b, onProgress) => {
      onProgress(0.5, 'Separating the singing: part 1 of 2');
      return sepResult('spleeter-browser', true);
    });
    const details: string[] = [];
    const r = await P.transcribeAudio(blob(), mix, (e) => e.detail && details.push(e.detail), undefined, { separate: true, bandModel: true, splitter: 'fast' });
    expect(separation.separateFast).toHaveBeenCalledTimes(1);
    expect(separation.separateStems).not.toHaveBeenCalled();
    expect(details).toContain(P.FAST_SPLIT_SEPARATING);
    expect(details).toContain('Separating the singing: part 1 of 2');
    expect(r.info.separation).toMatchObject({ engine: 'spleeter-browser', vocals: true, ms: 900 });
    expect(r.info.bandModel).toEqual({ v: 1, status: 'ok', cover: true });
    // the vocal pass heard the vocal stem; the band cover model hears the whole decoded recording
    expect(corr(FakeWorker.heard[0], vocals)).toBeGreaterThan(0.999);
    expect(vi.mocked(specialist.runPianoSpecialist).mock.calls[0][3]).toMatchObject({ model: 'cover' });
    expect(heardTone(55)).toBeGreaterThan(0.4);
    expect(heardTone(440)).toBeGreaterThan(0.5);
  });

  it('Fast, with the earlier band model (coverModel off): with a sung line it hears the accompaniment only', async () => {
    vi.mocked(separation.separateFast).mockResolvedValue(sepResult('spleeter-browser', true));
    const r = await P.transcribeAudio(blob(), mix, () => {}, undefined, { separate: true, bandModel: true, coverModel: false, splitter: 'fast' });
    expect(r.info.bandModel).toEqual({ v: 1, status: 'ok' });
    expect(heardTone(440)).toBeGreaterThan(0.99);
    expect(Math.abs(heardTone(55))).toBeLessThan(0.01);
    expect(Math.abs(heardTone(660))).toBeLessThan(0.01);
  });

  it('Fast with no singing: no vocal pass, and the band model hears the whole recording', async () => {
    vi.mocked(separation.separateFast).mockResolvedValue(sepResult('spleeter-browser', false));
    const r = await P.transcribeAudio(blob(), mix, () => {}, undefined, { separate: true, bandModel: true, splitter: 'fast' });
    expect(FakeWorker.heard).toHaveLength(0);
    expect(r.info.separation).toMatchObject({ engine: 'spleeter-browser', vocals: false, vocalsInAccomp: true });
    // the decoded mix, bass included (the fake accompaniment has none)
    expect(heardTone(55)).toBeGreaterThan(0.4);
    expect(heardTone(440)).toBeGreaterThan(0.5);
  });

  it('Best quality (and no Splitter): SCNet, as before; without singing its stems go back together', async () => {
    vi.mocked(separation.separateStems).mockResolvedValue(sepResult('scnet-browser', false));
    const r = await P.transcribeAudio(blob(), mix, () => {}, undefined, { separate: true, bandModel: true, splitter: 'best' });
    expect(separation.separateStems).toHaveBeenCalledTimes(1);
    expect(separation.separateFast).not.toHaveBeenCalled();
    expect(r.info.separation).toMatchObject({ engine: 'scnet-browser' });
    // the band cover model hears the decoded mix, never SCNet's accompaniment
    expect(heardTone(55)).toBeGreaterThan(0.4);
    // the earlier band model: SCNet's accompaniment plus its vocal stem, not the decoded mix
    vi.mocked(specialist.runPianoSpecialist).mockClear();
    await P.transcribeAudio(blob(), mix, () => {}, undefined, { separate: true, bandModel: true, coverModel: false, splitter: 'best' });
    expect(Math.abs(heardTone(55))).toBeLessThan(0.01);
    vi.mocked(separation.separateStems).mockClear();
    await P.transcribeAudio(blob(), mix, () => {}, undefined, { separate: true, bandModel: true });
    expect(separation.separateStems).toHaveBeenCalledTimes(1);
    expect(separation.separateFast).not.toHaveBeenCalled();
  });

  it('Basic Pitch Full song separates with SCNet also on Fast; Piano solo with the fast split, which only takes the singing out', async () => {
    vi.mocked(separation.separateStems).mockResolvedValue(sepResult('scnet-browser', true));
    await P.transcribeAudio(blob(), mix, () => {}, undefined, { separate: true, splitter: 'fast' });
    expect(separation.separateFast).not.toHaveBeenCalled();
    vi.mocked(separation.separateFast).mockResolvedValue(sepResult('spleeter-browser', true));
    const said: string[] = [];
    const r = await P.transcribeAudio(blob(), P.EXTRACTION_PRESETS.piano, (e) => e.detail && said.push(e.detail), undefined, { separate: true, splitter: 'fast', pianoPart: true });
    expect(separation.separateStems).toHaveBeenCalledTimes(1);
    expect(separation.separateFast).toHaveBeenCalledTimes(1);
    expect(r.info.separation).toMatchObject({ engine: 'spleeter-browser', pianoPart: true, bassRemoved: false });
    // (that warning is for an old processing server)
    expect(r.info.warnings).not.toContain(separation.PIANO_PART_OLD_SERVER);
    expect(said).toContain('Removing the singing');
  });

  it('a failed fast split: the whole recording goes to the band model with the usual notice', async () => {
    vi.mocked(separation.separateFast).mockRejectedValue(new Error('The separation worker failed.'));
    const r = await P.transcribeAudio(blob(), mix, () => {}, undefined, { separate: true, bandModel: true, splitter: 'fast' });
    expect(r.separationFailure).toBe('memory');
    expect(r.info.separation).toBeUndefined();
    expect(heardTone(55)).toBeGreaterThan(0.4);
  });
});
