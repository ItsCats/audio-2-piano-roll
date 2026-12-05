// The homr reader on a device whose graphics chip never answers (a WebGPU setup that hangs, as on a
// phone): the job is ended after a silence, read again on the CPU, and later jobs stay on the CPU.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyReaderUrlFlags, gpuForcedOn, gpuTurnedOff, HOMR_GPU_KEY, READER_DEBUG_KEY, readerDebug } from '../../../src/lib/omr/homr/flags';
import type { RunRequest, WorkerResponse } from '../../../src/lib/omr/homr/protocol';

const store = new Map<string, string>();
const runs: { gpu: boolean; debug: boolean; terminated: boolean }[] = [];

class FakeWorker {
  onmessage: ((e: { data: WorkerResponse }) => void) | null = null;
  onerror: ((e: unknown) => void) | null = null;
  rec = { gpu: false, debug: false, terminated: false };
  postMessage(req: RunRequest | { type: 'page' }) {
    if (req.type === 'page') {
      this.send({ type: 'result', jobId: this.job, musicXml: '<score-partwise><note><pitch><step>C</step></pitch></note></score-partwise>', pages: [{ staves: 2, systems: 1, ms: 1 }], stats: { fromCache: true, reusedSession: false, loadMs: 0, createMs: 0, segmentMs: 0, encodeMs: 0, decodeMs: 0, steps: 0, threads: 1 } });
      return;
    }
    if (req.type !== 'run') return;
    this.job = req.jobId;
    this.rec = { gpu: !!req.gpu, debug: !!req.debug, terminated: false };
    runs.push(this.rec);
    // on the graphics chip: silence forever; on the CPU: a normal job
    if (req.gpu) return;
    this.send({ type: 'log', jobId: req.jobId, text: 'creating the segnet network (CPU)' });
    this.send({ type: 'need-page', jobId: req.jobId, index: 0 });
  }
  job = -1;
  send(m: WorkerResponse) {
    setTimeout(() => !this.rec.terminated && this.onmessage?.({ data: m }), 1);
  }
  terminate() {
    this.rec.terminated = true;
  }
}

beforeEach(() => {
  store.clear();
  runs.length = 0;
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  });
  vi.stubGlobal('Worker', FakeWorker);
  vi.stubGlobal('navigator', { gpu: {}, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X)', maxTouchPoints: 5 });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

const page = { image: { w: 4, h: 4, d: new Uint8Array(16) } };

describe('homr reader: a graphics chip that never answers', () => {
  it('reads again on the CPU and keeps the CPU for the next jobs', async () => {
    const { readSheetImages, homrGpuDefault } = await import('../../../src/lib/omr/homr');
    expect(homrGpuDefault()).toBe(false); // a phone: the CPU unless ?gpu=on
    applyReaderUrlFlags('?gpu=on');
    expect(homrGpuDefault()).toBe(true);
    const logs: string[] = [];
    const r = await readSheetImages([page], { gpuStallMs: 40, onLog: (t) => logs.push(t), model: { name: 't', segnet: { url: 's', bytes: 1 }, encoder: { url: 'e', bytes: 1 }, decoder: { url: 'd', bytes: 1 } } });
    expect(runs.map((x) => x.gpu)).toEqual([true, false]);
    expect(runs[0].terminated).toBe(true);
    expect(runs.every((x) => x.debug)).toBe(true);
    expect(r.stats.gpuError).toMatch(/no answer/);
    expect(logs.some((t) => /did not answer: reading again on the CPU/.test(t))).toBe(true);
    expect(logs).toContain('creating the segnet network (CPU)');
    expect(store.get(HOMR_GPU_KEY)).toBe('stuck');
    expect(homrGpuDefault()).toBe(false);
  });
});

describe('homr reader: address switches', () => {
  it('?gpu=off and ?debug=reader are kept across pages; ?gpu=on and ?debug=off undo them', () => {
    applyReaderUrlFlags('?gpu=off&debug=reader');
    expect(store.get(HOMR_GPU_KEY)).toBe('off');
    expect(store.get(READER_DEBUG_KEY)).toBe('on');
    expect(gpuTurnedOff()).toBe(true);
    expect(readerDebug()).toBe(true);
    applyReaderUrlFlags('?gpu=on&debug=off');
    expect(gpuTurnedOff()).toBe(false);
    expect(gpuForcedOn()).toBe(true);
    applyReaderUrlFlags('?gpu=auto');
    expect(gpuForcedOn()).toBe(false);
    expect(readerDebug()).toBe(false);
    store.set(HOMR_GPU_KEY, 'stuck');
    expect(gpuTurnedOff()).toBe(true);
    applyReaderUrlFlags('');
    expect(gpuTurnedOff()).toBe(true);
  });
});
