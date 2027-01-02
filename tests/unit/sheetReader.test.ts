/** The sheet-music reader as the import uses it (the reader itself mocked): importSheet, crash recovery, words. */
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/lib/storage/db', () => ({
  saveSong: vi.fn(async () => undefined),
  saveAudio: vi.fn(async () => undefined),
  savePosteriors: vi.fn(async () => undefined),
  savePending: vi.fn(async () => undefined),
  savePendingPage: vi.fn(async () => undefined),
  pendingPages: vi.fn(async () => new Map()),
  deletePending: vi.fn(async () => undefined),
  listPending: vi.fn(async () => []),
  listSummaries: vi.fn(async () => []),
  requestPersistence: vi.fn(async () => true),
  newId: () => `id-${Math.random().toString(36).slice(2)}`,
}));

const XML = `<?xml version="1.0" encoding="UTF-8"?>
<score-partwise version="4.0"><part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list>
<part id="P1"><measure number="1"><attributes><divisions>1</divisions><key><fifths>0</fifths></key><time><beats>4</beats><beat-type>4</beat-type></time><clef><sign>G</sign><line>2</line></clef></attributes>
<note><pitch><step>C</step><octave>5</octave></pitch><duration>4</duration><type>whole</type></note></measure></part></score-partwise>`;

const page = { w: 4, h: 4, d: new Uint8Array(16).fill(255) };
/** tempo marks found on the pages */
let marks: { bar: number; at: number; bpm: number; unit: null }[] = [];
/** the PDF's pages as they are drawn, and whether it was closed */
const drawn: number[] = [];
const closed = vi.fn(async () => undefined);
const read = vi.fn(async (_pages: unknown, _opts: unknown) => ({ musicXml: XML, warnings: ['accurate'], pageInfo: [], stats: { ms: 20 } }));
vi.mock('../../src/lib/omr', () => ({
  openPdf: vi.fn(async () => ({ numPages: 9, render: async (n: number) => (drawn.push(n), { ...page, n }), close: closed })),
  tempoMarks: vi.fn(async () => marks),
  pictureSize: vi.fn(async () => ({ w: 4, h: 4 })),
  loadPhoto: vi.fn(async () => ({ image: page, quad: null })),
}));
vi.mock('../../src/lib/omr/homr', () => ({
  homrReaderSupport: () => ({ available: true, recommended: true, downloadMB: 93, memoryMB: 1200, estSecondsPerPage: 45, threads: 3, phone: false, maxPages: 20 }),
  readerDebug: () => false,
  readSheetImages: (pages: unknown, opts: unknown) => read(pages, opts),
}));

const readers = await import('../../src/lib/omr/readers');
const { useImport, parsePrefs, photoDecodeSize } = await import('../../src/state/importStore');
const { interruptedNotice } = await import('../../src/state/interruptedImport');
const { readByBeta } = await import('../../src/components/studio/SheetReaderNotice');
const { homrReaderSupport } = await import('../../src/lib/omr/homr/support');
const db = await import('../../src/lib/storage/db');

const desktop = { ua: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36', maxTouchPoints: 0, deviceMemory: 8 };
const iphone = { ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1', maxTouchPoints: 5 };
const ipadDesktopMode = { ua: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/17.0 Safari/605.1.15', maxTouchPoints: 5 };
const android = { ua: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36', maxTouchPoints: 5, mobile: true };
const smallLaptop = { ...desktop, deviceMemory: 4 };

describe('the sheet-music reader', () => {
  it('says it needs memory only where memory is tight', () => {
    expect(readers.readerMayBeTooHeavy(iphone)).toBe(true);
    expect(readers.readerMayBeTooHeavy(ipadDesktopMode)).toBe(true);
    expect(readers.readerMayBeTooHeavy(android)).toBe(true);
    expect(readers.readerMayBeTooHeavy(smallLaptop)).toBe(true);
    expect(readers.readerMayBeTooHeavy(desktop)).toBe(false);
    expect(readers.readerMayBeTooHeavy({ ua: desktop.ua })).toBe(false); // no memory reported (Firefox, Safari)
  });

  it('describes itself in plain words, and runs on phones too (one thread)', () => {
    const computer = homrReaderSupport(desktop, 3, { worker: true, simd: true });
    expect(readers.readerFacts(computer)).toBe('About 98% of notes right · 66 MB download once · about 20 seconds per page');
    const phone = homrReaderSupport(iphone, 4, { worker: true, simd: true });
    expect(phone).toMatchObject({ available: true, threads: 1, phone: true });
    expect(readers.readerFacts(phone)).toMatch(/about 30 seconds per page$/);
    const fast = homrReaderSupport(desktop, 4, { worker: true, simd: true });
    expect(readers.readerFacts(fast)).toMatch(/about 10 seconds per page$/);
    expect(readers.aboutTime(5 * fast.estSecondsPerPage)).toBe('about a minute');
    expect(readers.aboutTime(45)).toBe('about 50 seconds');
    expect(homrReaderSupport(desktop, 3, { worker: true, simd: false }).available).toBe(false);
  });

  it('songs read by the old Quick reader keep their Beta label', () => {
    const song = (sheetReader?: 'accurate' | 'quick') => ({ source: { kind: 'score' as const, reader: 'pdf' as const, ...(sheetReader ? { sheetReader } : {}) } });
    expect(readByBeta(song())).toBe(true);
    expect(readByBeta(song('quick'))).toBe(true);
    expect(readByBeta(song('accurate'))).toBe(false);
    expect(readByBeta({ source: { kind: 'score' } })).toBe(false); // a MusicXML file, not read
  });

  it('import prefs with the old reader choice still load', () => {
    expect(parsePrefs(JSON.stringify({ separate: { mix: true }, pianoModel: true, sheetReader: 'quick' }))).toEqual({ separate: { mix: true }, engine: {}, pianoModel: true });
    expect(parsePrefs(null)).toEqual({ separate: {} });
  });

  it('the old reader\u2019s download is let go of, other caches are not', async () => {
    const names = ['piano2vision-omr-1234', 'piano2vision-homr', 'piano2vision-scnet-1'];
    vi.stubGlobal('caches', { keys: async () => [...names], delete: async (k: string) => names.splice(names.indexOf(k), 1).length > 0 });
    await readers.dropOldReaderCache();
    vi.unstubAllGlobals();
    expect(names).toEqual(['piano2vision-homr', 'piano2vision-scnet-1']);
    await expect(readers.dropOldReaderCache()).resolves.toBeUndefined(); // no Cache API
  });
});

describe('importSheet', () => {
  beforeEach(() => {
    read.mockClear();
    drawn.length = 0;
    marks = [];
    closed.mockClear();
    vi.mocked(db.savePending).mockClear();
    vi.mocked(db.savePendingPage).mockClear();
    useImport.setState({ job: null, controller: null, failed: null, prefs: { separate: {} } });
  });
  const pdf = () => ({ kind: 'pdf' as const, file: new Blob(['%PDF'], { type: 'application/pdf' }), fileName: 'prelude.pdf', pages: [1] });

  it('reads the pages, on computers and phones alike', async () => {
    for (const ua of [desktop.ua, iphone.ua]) {
      vi.stubGlobal('navigator', { userAgent: ua, maxTouchPoints: ua === iphone.ua ? 5 : 0 });
      try {
        expect(await useImport.getState().importSheet(pdf())).toBeTruthy();
      } finally {
        vi.unstubAllGlobals();
      }
    }
    expect(read).toHaveBeenCalledTimes(2);
    expect(useImport.getState().job?.warnings).toContain('accurate');
    expect(vi.mocked(db.saveSong).mock.calls.at(-1)?.[0].source).toMatchObject({ kind: 'score', reader: 'pdf', sheetReader: 'accurate' });
  });

  it('a failed read can be tried again', async () => {
    read.mockRejectedValueOnce(new Error('The sheet-music reader stopped.'));
    await useImport.getState().importSheet(pdf());
    await useImport.getState().failed!.retry();
    expect(read).toHaveBeenCalledTimes(2);
    expect(useImport.getState().job?.stage).toBe('done');
  });

  it('after a crash: once more in the low-memory mode, also for pages the old reader was reading', async () => {
    for (const sheetReader of ['accurate', 'quick'] as const) {
      read.mockClear();
      await useImport.getState().resumePending({
        id: 'p1',
        title: 'Prelude',
        kind: 'score',
        source: { kind: 'score', reader: 'pdf', sheetReader, fileName: 'prelude.pdf' },
        blob: new Blob(['%PDF']),
        mimeType: 'application/pdf',
        fileName: 'prelude.pdf',
        separate: false,
        startedAt: 1,
        sheet: { kind: 'pdf', pages: [1, 2] },
      });
      expect(read).toHaveBeenCalledTimes(1);
      expect(read.mock.calls[0][1]).toMatchObject({ threads: 1, release: true });
      // the crash-recovery record says so (a second crash is not offered again)
      expect(vi.mocked(db.savePending).mock.calls.at(-1)?.[0]).toMatchObject({ id: 'p1', source: { sheetReader: 'accurate' }, sheet: { lowMemory: true } });
    }
  });

  it('photos: the gray image when the color photo cannot be decoded the same way', async () => {
    const photo = { kind: 'photo' as const, photos: [{ blob: new Blob(['x'], { type: 'image/jpeg' }), name: 'p.jpg', quad: null }], fileName: 'p.jpg' };
    await useImport.getState().importSheet(photo);
    expect(read).toHaveBeenCalledTimes(1);
    // (no createImageBitmap here: the gray page is read)
    expect(await images()[0]()).toBe(page);
  });

  /** the pages' pictures, as handed to the reader in its last run */
  const images = () => (read.mock.calls.at(-1)![0] as { image: () => Promise<unknown> }[]).map((p) => p.image);
  type Opts = { done: Map<number, unknown>; onPageRead: (i: number, p: unknown) => void };
  const readPage = (k: string) => ({ xml: { tag: k, attrs: [], text: null, children: [] }, result: { staves: 2, systems: 1, ms: 1 } });

  it('a long PDF: the first page is drawn before the reader starts, the others when it asks for them', async () => {
    let atStart: number[] = [];
    read.mockImplementationOnce(async (pages: unknown) => {
      atStart = [...drawn];
      for (const p of pages as { image: () => Promise<unknown> }[]) await p.image();
      expect(closed).not.toHaveBeenCalled();
      return { musicXml: XML, warnings: [], pageInfo: [], stats: { ms: 1 } };
    });
    await useImport.getState().importSheet({ ...pdf(), pages: [2, 3, 5, 7] });
    expect(atStart).toEqual([2]);
    expect(drawn).toEqual([2, 3, 5, 7]); // each once
    expect(closed).toHaveBeenCalledTimes(1);
  });

  it('the tempo printed on the page is the song’s, also against the one the Tempo box found', async () => {
    marks = [{ bar: 0, at: 0, bpm: 90, unit: null }];
    await useImport.getState().importSheet(pdf(), { tempo: { bpm: 85, unit: null, from: 'page' } });
    expect(vi.mocked(db.saveSong).mock.calls.at(-1)?.[0].tempo.bpm).toBeCloseTo(90);
    // typed by hand: that one
    await useImport.getState().importSheet(pdf(), { tempo: { bpm: 60, unit: null, from: 'set' } });
    expect(vi.mocked(db.saveSong).mock.calls.at(-1)?.[0].tempo.bpm).toBeCloseTo(60);
  });

  it('the tempo deleted on the import screen: the default, also after a crash', async () => {
    marks = [{ bar: 0, at: 0, bpm: 90, unit: null }];
    await useImport.getState().importSheet(pdf(), { noTempo: true });
    expect(vi.mocked(db.saveSong).mock.calls.at(-1)?.[0].tempo).toMatchObject({ bpm: 120, from: 'default' });
    const sheet = vi.mocked(db.savePending).mock.calls.at(-1)![0].sheet!;
    await useImport.getState().resumePending({ ...vi.mocked(db.savePending).mock.calls.at(-1)![0], blob: new Blob(['%PDF']), sheet });
    expect(vi.mocked(db.saveSong).mock.calls.at(-1)?.[0].tempo.from).toBe('default');
  });

  it('keeps each page it has read, and "Try again" goes on after them', async () => {
    read.mockImplementationOnce(async (_pages: unknown, opts: unknown) => {
      (opts as Opts).onPageRead(0, readPage('a'));
      (opts as Opts).onPageRead(1, readPage('b'));
      throw new Error('The sheet-music reader stopped.');
    });
    await useImport.getState().importSheet({ ...pdf(), pages: [1, 2, 3] });
    const id = vi.mocked(db.savePending).mock.calls.at(-1)![0].id;
    expect(vi.mocked(db.savePendingPage).mock.calls.map((c) => [c[0], c[1]])).toEqual([[id, 0], [id, 1]]);
    drawn.length = 0;
    await useImport.getState().failed!.retry();
    expect([...(read.mock.calls.at(-1)![1] as Opts).done.keys()]).toEqual([0, 1]);
    expect(drawn).toEqual([3]);
  });

  it('after the tab was closed: goes on after the pages in the library', async () => {
    vi.mocked(db.pendingPages).mockResolvedValueOnce(new Map([[0, readPage('a')], [1, readPage('b')]]) as never);
    await useImport.getState().resumePending({
      id: 'p2', title: 'Prelude', kind: 'score', source: { kind: 'score', reader: 'pdf' }, blob: new Blob(['%PDF']), mimeType: 'application/pdf', fileName: 'prelude.pdf', separate: false, startedAt: 1, presetId: 'mix',
      sheet: { kind: 'pdf', pages: [1, 2, 3, 4] },
    });
    expect([...(read.mock.calls.at(-1)![1] as Opts).done.keys()]).toEqual([0, 1]);
    expect(drawn).toEqual([3]);
    expect(vi.mocked(db.savePending).mock.calls.at(-1)?.[0]).toMatchObject({ id: 'p2', sheet: { had: 2, lowMemory: true } });
  });
});

describe('the photo size for the reader', () => {
  it('the gray size for photos up to 3000 px, the photo itself up to 4000 px for larger ones, never scaled up', () => {
    expect(photoDecodeSize({ w: 2000, h: 1500 }, { w: 2000, h: 1500 })).toBeNull();
    expect(photoDecodeSize({ w: 3000, h: 2250 }, { w: 8000, h: 6000 })).toEqual({ w: 4000, h: 3000 });
    // slightly over 3000 px: its own size, not 4000
    expect(photoDecodeSize({ w: 3000, h: 2250 }, { w: 3200, h: 2400 })).toEqual({ w: 3200, h: 2400 });
    expect(photoDecodeSize({ w: 2250, h: 3000 }, { w: 2400, h: 3200 })).toEqual({ w: 2400, h: 3200 });
    // size unknown: up to 4000
    expect(photoDecodeSize({ w: 3000, h: 2000 }, null)).toEqual({ w: 4000, h: 2667 });
  });
});

describe('the interrupted-import notice', () => {
  const base = { title: 'Prelude', kind: 'score' as const, blob: new Blob(['x']), sheet: { kind: 'pdf' as const, pages: [1] } };

  it('offers the slower mode on a computer; a phone reads in it from the start', () => {
    expect(interruptedNotice(base, undefined, desktop).body).toMatch(/slower mode that uses less memory/);
    const phone = interruptedNotice(base, undefined, iphone);
    expect(phone.canRetry).toBe(true);
    expect(phone.body).toMatch(/Try again reads it once more\. Close other tabs/);
  });

  it('a second crash is not offered again', () => {
    const again = interruptedNotice({ ...base, sheet: { ...base.sheet, lowMemory: true } }, undefined, iphone);
    expect(again.canRetry).toBe(false);
    expect(again.body).toMatch(/use a computer/);
  });

  it('says how far it got, and is offered again as long as it gets further', () => {
    const long = { ...base, sheet: { kind: 'pdf' as const, pages: [1, 2, 3, 4, 5, 6] } };
    const first = interruptedNotice({ ...long, pagesRead: 4 }, undefined, iphone);
    expect(first.canRetry).toBe(true);
    expect(first.body).toMatch(/4 of 6 pages are done\. Try again goes on from there\. Close other tabs/);
    const second = { ...long, sheet: { ...long.sheet, lowMemory: true, had: 4 } };
    expect(interruptedNotice({ ...second, pagesRead: 5 }, undefined, iphone).canRetry).toBe(true);
    expect(interruptedNotice({ ...second, pagesRead: 4 }, undefined, iphone).canRetry).toBe(false);
  });
});
