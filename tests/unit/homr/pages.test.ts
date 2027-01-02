/** Many pages in one read (src/lib/omr/homr/index.ts) with a pretend worker: one page at a time, going on after a stop. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readSheetImages, type GrayImage, type ReadPage } from '../../../src/lib/omr/homr';
import { pagesToMusicXml } from '../../../src/lib/omr/homr/pipeline';
import { El, plainEl, reviveEl } from '../../../src/lib/omr/homr/xml';
import type { PageReadMessage, WorkerRequest, WorkerResponse } from '../../../src/lib/omr/homr/protocol';

const readPage = (i: number): ReadPage => ({ xml: { tag: `page${i}`, attrs: [], text: null, children: [] }, result: { staves: 2, systems: 1, ms: 1 } });
const gray = (i: number): GrayImage => ({ w: 2, h: 2, d: new Uint8Array(4).fill(i) });

/** pages a worker reads before it stops (one entry per worker; none: it reads them all) */
let stopsAfter: number[] = [];
let workers: FakeWorker[] = [];
/** what happened, in order */
let log: string[] = [];

class FakeWorker {
  onmessage: ((e: { data: WorkerResponse }) => void) | null = null;
  onerror: unknown = null;
  terminated = false;
  n = 0;
  jobId = 0;
  done = new Map<number, ReadPage>();
  left = stopsAfter.shift() ?? Infinity;
  constructor() {
    workers.push(this);
  }
  terminate() {
    this.terminated = true;
  }
  say(m: WorkerResponse) {
    setTimeout(() => !this.terminated && this.onmessage?.({ data: m }), 1);
  }
  next(i: number) {
    while (this.done.has(i)) i++;
    if (i < this.n && this.left-- <= 0) return this.say({ type: 'error', jobId: this.jobId, message: 'RangeError: out of memory' });
    if (i < this.n) return this.say({ type: 'need-page', jobId: this.jobId, index: i });
    const pages = Array.from({ length: this.n }, (_, k) => this.done.get(k)!);
    this.say({ type: 'result', jobId: this.jobId, musicXml: `${pages.map((p) => p.xml?.tag).join(' ')}<note><pitch></pitch></note>`, pages: pages.map((p) => p.result), stats: {} as never });
  }
  postMessage(m: WorkerRequest) {
    if (m.type === 'run') {
      this.jobId = m.jobId;
      this.n = m.pageCount;
      for (const d of m.done ?? []) this.done.set(d.index, d.page);
      this.next(0);
    } else {
      log.push(`read ${m.index}`);
      const r: PageReadMessage = { type: 'page-read', jobId: m.jobId, index: m.index, page: readPage(m.page.data[0]) };
      this.done.set(m.index, r.page);
      this.say(r);
      this.next(m.index + 1);
    }
  }
}

beforeEach(() => {
  stopsAfter = [];
  workers = [];
  log = [];
  vi.stubGlobal('Worker', FakeWorker);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
const pages = (n: number) => Array.from({ length: n }, (_, i) => ({ image: async () => (log.push(`make ${i}`), gray(i)) }));
const opts = { threads: 1, release: true, gpu: false };
const order = (r: { musicXml: string }) => r.musicXml.replace(/<.*/, '');

describe('many pages in one read', () => {
  it('makes each picture once, at most one page ahead of the reader', async () => {
    const r = await readSheetImages(pages(5), opts);
    expect(order(r)).toBe('page0 page1 page2 page3 page4');
    expect(log.filter((l) => l.startsWith('make'))).toEqual(['make 0', 'make 1', 'make 2', 'make 3', 'make 4']);
    for (let i = 2; i < 5; i++) expect(log.indexOf(`make ${i}`)).toBeGreaterThan(log.indexOf(`read ${i - 2}`));
  });

  it('a reader that stops halfway is replaced by a fresh one, which goes on with the next page', async () => {
    stopsAfter = [3, 2];
    const kept: number[] = [];
    const r = await readSheetImages(pages(7), { ...opts, onPageRead: (i) => kept.push(i) });
    expect(order(r)).toBe('page0 page1 page2 page3 page4 page5 page6');
    expect(workers).toHaveLength(3);
    expect(workers.slice(0, 2).every((w) => w.terminated)).toBe(true);
    expect(log.filter((l) => l.startsWith('read'))).toEqual([0, 1, 2, 3, 4, 5, 6].map((i) => `read ${i}`)); // no page twice
    expect(kept).toEqual([0, 1, 2, 3, 4, 5, 6]);
  });

  it('a page it can’t get past ends the read with the plain message, not an endless loop', async () => {
    stopsAfter = [2, 0, 0, 0];
    await expect(readSheetImages(pages(5), opts)).rejects.toThrow(/most likely because it ran out of memory/);
    expect(workers).toHaveLength(2);
  });

  it('goes on after pages read before', async () => {
    const r = await readSheetImages(pages(4), { ...opts, done: new Map([[0, readPage(0)], [2, readPage(2)]]) });
    expect(order(r)).toBe('page0 page1 page2 page3');
    expect(log).toEqual(expect.arrayContaining(['make 1', 'read 1', 'make 3', 'read 3']));
    expect(log.some((l) => /[02]$/.test(l))).toBe(false);
  });

  it('a page that can’t be opened says so; a cancel stops at once', async () => {
    const bad = pages(3);
    bad[1].image = async () => {
      throw Object.assign(new Error('This image could not be opened. Please use a JPEG or PNG photo.'), { name: 'SheetReadError' });
    };
    await expect(readSheetImages(bad, opts)).rejects.toThrow(/could not be opened/);
    const ac = new AbortController();
    await expect(readSheetImages(pages(9), { ...opts, signal: ac.signal, onPageRead: (i) => i === 1 && ac.abort() })).rejects.toMatchObject({ name: 'AbortError' });
    expect(log.filter((l) => l === 'read 4')).toHaveLength(0);
  });
});

describe('a page kept as plain data', () => {
  const score = (bars: string[]) => {
    const root = new El('score-partwise', { version: '4.0' });
    root.sub('work').sub('work-title', {}, '');
    root.sub('part-list').sub('score-part', { id: 'P1' }).sub('part-name', {}, 'Piano');
    const part = root.sub('part', { id: 'P1' });
    bars.forEach((b, i) => {
      const m = part.sub('measure', { number: String(i + 1) });
      const a = m.sub('attributes');
      a.sub('divisions', {}, '1');
      const n = m.sub('note');
      const p = n.sub('pitch');
      p.sub('step', {}, b);
      p.sub('octave', {}, '4');
      n.sub('duration', {}, '4');
      n.sub('voice', {}, '1');
    });
    return root;
  };
  it('gives the same score as the page itself, also through a stored copy', () => {
    const direct = pagesToMusicXml([score(['C', 'D']), score(['E']), score(['F & "G"'])], 'Study');
    const stored = [score(['C', 'D']), score(['E']), score(['F & "G"'])].map((e) => reviveEl(JSON.parse(JSON.stringify(plainEl(e)))));
    expect(pagesToMusicXml(stored, 'Study')).toBe(direct);
  });
});
