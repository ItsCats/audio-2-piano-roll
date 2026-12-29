/** The anonymous import and export counts: what the app sends, what the server keeps, and the Privacy page. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { countExport, countFail, countImport, countMusic, countingAllowed, deviceKind, failReason, importKind, importPart } from '../../src/lib/countUse';
import { totalOf } from '../../src/lib/share/admin';
import { byLocalHour, countryName, detailSince, niceTop, rankedBy, sumBy } from '../../src/lib/share/usage';
import { USE_KINDS } from '../../src/lib/useKinds';
import { handleCount, readCounts, rollUpCounts } from '../../netlify/share/counts';
import { handleAdmin } from '../../netlify/share/core';
import { memoryKV } from '../../netlify/share/store';
import LegalPage from '../../src/pages/Legal';

const SITE = 'https://piano2vision.com';
const at = (s: string) => Date.parse(s);

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('what the app sends', () => {
  const page = (hostname: string, nav: Record<string, unknown> = { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) Mobile/15E148 Safari/604.1' }) => {
    const fetchMock = vi.fn((_url: string, _init: RequestInit) => Promise.resolve(new Response(null, { status: 204 })));
    vi.stubGlobal('location', { hostname });
    vi.stubGlobal('navigator', nav);
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
  };

  it('sends the event, its type, the kind of device and piano or guitar, and nothing else', () => {
    const f = page('piano2vision.com');
    countImport({ title: 'Secret Song', source: { kind: 'audio', fileName: 'Secret Song.mp3', fileSize: 123 }, guitar: { v: 1, parts: [] } } as never);
    countExport('pdf');
    expect(f.mock.calls.map((c) => c[0])).toEqual(['/api/count', '/api/count']);
    expect(f.mock.calls.map((c) => JSON.parse(c[1].body as string))).toEqual([{ e: 'import', k: 'audio', d: 'phone', p: 'guitar' }, { e: 'export', k: 'pdf', d: 'phone' }]);
    expect(f.mock.calls[0][1]).toMatchObject({ credentials: 'omit', referrerPolicy: 'origin' });
  });

  it('tells phones, tablets and computers apart, and what an import became', () => {
    const kind = (ua: string, maxTouchPoints = 0, mobile?: boolean) => deviceKind({ ua, maxTouchPoints, mobile });
    expect(kind('Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) Mobile/15E148')).toBe('phone');
    expect(kind('Mozilla/5.0 (Linux; Android 16; Pixel 10) Mobile Safari/537.36', 5, true)).toBe('phone');
    expect(kind('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 5)).toBe('tablet');
    expect(kind('Mozilla/5.0 (Linux; Android 15; SM-X910) Safari/537.36', 5, false)).toBe('tablet');
    expect(kind('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)')).toBe('computer');
    expect(kind('Mozilla/5.0 (Windows NT 10.0; Win64; x64)', 10)).toBe('computer');
    const source = { kind: 'audio' as const };
    expect([importPart({ source }), importPart({ source, guitar: { v: 1, parts: [] } }), importPart({ source, transcription: { bandModel: { v: 1, status: 'ok', cover: true } } } as never)]).toEqual(['piano', 'guitar', 'cover']);
  });

  it('a failed import: the reason from the list, never the message', () => {
    const f = page('piano2vision.com');
    const why = failReason('"My Secret Song.flv" is not a supported audio, video, MIDI or sheet-music file.');
    countFail(why, { kind: 'audio' });
    countFail('other', { kind: 'demo' }); // not an import
    countMusic('classical');
    expect(f.mock.calls.map((c) => JSON.parse(c[1].body as string))).toEqual([{ e: 'fail', k: 'file', d: 'phone', t: 'audio' }, { e: 'music', k: 'classical' }]);
  });

  it('finds the reason in the messages the app shows', () => {
    const cases: [string, string][] = [
      ['The sheet-music reader stopped, most likely because it ran out of memory on this device.', 'memory'],
      ['Array buffer allocation failed', 'memory'],
      ['This recording is 34 minutes long. The limit is 20 minutes: trim it first.', 'too-long'],
      ['Could not download the guitar model (23 MB). Check your internet connection and try again.', 'download'],
      ['No guitar notes were found. Is there a guitar in this recording?', 'no-notes'],
      ['The audio is silent or nearly silent, so there are no notes to find.', 'no-notes'],
      ['This MuseScore file could not be read.', 'file'],
      ['To read a PDF or photo of sheet music, use the “MIDI / Sheet music” tab.', 'file'],
      ['The browser storage is full. Delete songs you no longer need.', 'storage'],
      ['Something nobody thought of', 'other'],
    ];
    for (const [m, why] of cases) expect(failReason(m), m).toBe(why);
  });

  it('only on the live site, and not when the browser asks not to be tracked', () => {
    expect(countingAllowed('piano2vision.com', {})).toBe(true);
    expect(countingAllowed('piano2vision.com', { doNotTrack: '1' })).toBe(false);
    expect(countingAllowed('piano2vision.com', { globalPrivacyControl: true })).toBe(false);
    for (const host of ['localhost', 'piano2vision.netlify.app', 'deploy-preview-1--piano2vision.netlify.app']) expect(countingAllowed(host, {})).toBe(false);
    const f = page('piano2vision.com', { globalPrivacyControl: true });
    countExport('midi');
    expect(f).not.toHaveBeenCalled();
  });

  it('a failing request never reaches the import or export', async () => {
    page('piano2vision.com');
    vi.stubGlobal('fetch', () => Promise.reject(new Error('offline')));
    expect(() => countExport('wav')).not.toThrow();
    vi.stubGlobal('fetch', () => {
      throw new Error('blocked');
    });
    expect(() => countExport('wav')).not.toThrow();
    await Promise.resolve();
  });

  it('the demo and music written in the app are not imports', () => {
    expect(importKind({ kind: 'demo' })).toBeNull();
    expect(importKind({ kind: 'score', written: true })).toBeNull();
    expect((['audio', 'capture', 'midi', 'score'] as const).map((kind) => importKind({ kind }))).toEqual([...USE_KINDS.import]);
  });
});

describe('what the server keeps', () => {
  beforeEach(() => {
    vi.stubEnv('ADMIN_TOKEN', 'admin-secret-0123456789');
  });
  const post = (kv: ReturnType<typeof memoryKV>, body: unknown, now = at('2026-12-29T15:04:05Z'), origin = SITE, country?: string) =>
    handleCount(
      new Request(`${SITE}/api/count`, { method: 'POST', headers: { origin, 'x-nf-client-connection-ip': '203.0.113.7', 'user-agent': 'TestBrowser' }, body: typeof body === 'string' ? body : JSON.stringify(body) }),
      { kv, now: () => now, country },
    );

  it('the day, the event and the type, and separate counts of the rest: no address, browser, time or extra fields', async () => {
    const kv = memoryKV();
    expect((await post(kv, { e: 'import', k: 'midi', d: 'phone', p: 'guitar', title: 'Secret Song' }, undefined, undefined, 'KR')).status).toBe(204);
    const keys = [...kv.data.keys()].sort();
    // one key each, with a random end of its own: nothing ties them together
    expect(keys.map((k) => k.replace(/[0-9a-f]{16}$/, '#'))).toEqual(['use/by/2026-12-29/import/country/KR/#', 'use/by/2026-12-29/import/device/phone/#', 'use/by/2026-12-29/import/hour/15/#', 'use/by/2026-12-29/import/part/guitar/#', 'use/ev/2026-12-29/import/midi/#']);
    expect(new Set(keys.map((k) => k.slice(-16))).size).toBe(5);
    expect([...new Set(kv.data.values())]).toEqual(['1']);
  });

  it('a failure with its device and type; the music answer with nothing next to it, not even the country', async () => {
    const kv = memoryKV();
    expect((await post(kv, { e: 'fail', k: 'memory', d: 'phone', t: 'audio' }, undefined, undefined, 'JP')).status).toBe(204);
    expect((await post(kv, { e: 'music', k: 'anime', d: 'phone', t: 'audio', p: 'piano' }, undefined, undefined, 'JP')).status).toBe(204);
    expect((await post(kv, { e: 'music', k: 'My Secret Song' })).status).toBe(400);
    const [{ counts }] = await readCounts(kv, at('2026-12-29T15:04:05Z'), 1);
    expect(counts).toEqual({ 'fail/memory': 1, 'by/fail/device/phone': 1, 'by/fail/type/audio': 1, 'music/anime': 1 });
    expect([totalOf([{ day: '', counts }], 'import'), totalOf([{ day: '', counts }], 'fail')]).toEqual([0, 1]);
  });

  it('leaves out a device or part it doesn’t know, and a country that is none', async () => {
    const kv = memoryKV();
    for (const country of [undefined, '', 'Korea', '../x']) expect((await post(kv, { e: 'export', k: 'pdf', d: 'TestBrowser/1.0', p: 'guitar' }, undefined, undefined, country)).status).toBe(204);
    const [{ counts }] = await readCounts(kv, at('2026-12-29T15:04:05Z'), 1);
    expect(counts).toEqual({ 'export/pdf': 4, 'by/export/country/XX': 4, 'by/export/hour/15': 4 });
  });

  it('refuses anything else', async () => {
    const kv = memoryKV();
    for (const bad of [{ e: 'visit', k: 'midi' }, { e: 'import', k: 'pdf' }, { e: 'import', k: 'Secret Song' }, { e: 'import' }, null, [], 'x', { e: 'import', k: 'midi', pad: 'x'.repeat(300) }]) expect((await post(kv, bad)).status).toBe(400);
    expect((await post(kv, { e: 'import', k: 'midi' }, undefined, 'https://evil.example')).status).toBe(403);
    expect((await handleCount(new Request(`${SITE}/api/count`), { kv })).status).toBe(405);
    expect(kv.data.size).toBe(0);
  });

  it('adds up finished days once, waits a day before it does, and shows the same numbers before and after', async () => {
    const kv = memoryKV();
    await Promise.all([post(kv, { e: 'import', k: 'audio' }, at('2026-12-27T01:00:00Z')), post(kv, { e: 'import', k: 'audio' }, at('2026-12-27T23:59:59Z')), post(kv, { e: 'export', k: 'pdf' }, at('2026-12-27T12:00:00Z'))]);
    await post(kv, { e: 'export', k: 'video' }, at('2026-12-28T12:00:00Z'));
    const now = at('2026-12-29T00:00:10Z');
    const by = (e: string, n: number, hours: Record<string, number>) => ({ [`by/${e}/country/XX`]: n, ...Object.fromEntries(Object.entries(hours).map(([h, c]) => [`by/${e}/hour/${h}`, c])) });
    const before = await readCounts(kv, now, 3);
    expect(before).toEqual([
      { day: '2026-12-29', counts: {} },
      { day: '2026-12-28', counts: { 'export/video': 1, ...by('export', 1, { '12': 1 }) } },
      { day: '2026-12-27', counts: { 'import/audio': 2, 'export/pdf': 1, ...by('import', 2, { '01': 1, '23': 1 }), ...by('export', 1, { '12': 1 }) } },
    ]);
    expect(await rollUpCounts(kv, now)).toBe(1);
    expect([...kv.data.keys()].filter((k) => /^use\/(ev|by)\/2026-12-27/.test(k))).toEqual([]);
    expect([...kv.data.keys()].filter((k) => k.startsWith('use/ev/2026-12-28'))).toHaveLength(1);
    expect(await readCounts(kv, now, 3)).toEqual(before);
    // a run that stopped while deleting left one behind: not counted twice
    await kv.set('use/ev/2026-12-27/import/audio/00', '1');
    expect(await rollUpCounts(kv, now)).toBe(0);
    expect(await readCounts(kv, now, 3)).toEqual(before);
  });

  it('only the owner can read them', async () => {
    const kv = memoryKV();
    const now = () => at('2026-12-29T15:04:05Z');
    await post(kv, { e: 'import', k: 'sheet' });
    const ask = (token: string, days = '') => handleAdmin(new Request(`${SITE}/api/share-admin?view=counts${days}`, { headers: { authorization: `Bearer ${token}` } }), { kv, now });
    expect((await ask('wrong')).status).toBe(401);
    const { days } = await (await ask('admin-secret-0123456789')).json();
    expect(days).toHaveLength(30);
    expect([totalOf(days, 'import'), totalOf(days, 'import', 'sheet'), totalOf(days, 'import', 'midi'), totalOf(days, 'export')]).toEqual([1, 1, 0, 0]);
    expect((await (await ask('admin-secret-0123456789', '&days=9999')).json()).days).toHaveLength(90);
  });
});

it('the Usage tab’s sums: countries ranked, unknown last, hours in the reader’s time', () => {
  const days = [
    { day: '2026-12-29', counts: { 'import/audio': 3, 'by/import/country/KR': 2, 'by/import/country/XX': 9, 'by/export/country/US': 4, 'by/import/hour/02': 3 } },
    { day: '2026-12-28', counts: { 'by/import/country/US': 1, 'by/import/country/KR': 1, 'by/import/hour/23': 1 } },
    { day: '2026-12-27', counts: { 'import/audio': 5 } },
  ];
  // the country counts are not more imports
  expect(totalOf(days, 'import')).toBe(8);
  expect(rankedBy(sumBy(days, 'country'), 'import').map((r) => [r.key, r.import, r.export])).toEqual([['KR', 3, 0], ['US', 1, 4], ['XX', 9, 0]]);
  expect(rankedBy(sumBy(days, 'country'), 'export')[0].key).toBe('US');
  const eastern = byLocalHour(days, 300);
  expect([eastern[21].import, eastern[18].import]).toEqual([3, 1]);
  expect(detailSince(days)).toBe('2026-12-28');
  expect(detailSince(days.slice(2))).toBeNull();
  expect([countryName('KR'), countryName('XX')]).toEqual(['South Korea', 'Not known']);
  expect([0, 1, 3, 7, 11, 45, 130].map(niceTop)).toEqual([2, 2, 4, 8, 20, 60, 200]);
});

it('the Privacy page describes the counts', () => {
  const t = renderToStaticMarkup(createElement(MemoryRouter, null, createElement(LegalPage, { page: 'privacy' })))
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, ' ');
  for (const s of ['Import and export counts.', 'We store only the day', 'we get only the country, not the city or the address', 'kept apart', 'never the file’s name', 'answering is optional', 'Global Privacy Control or Do Not Track', 'We don’t send or store song names']) expect(t).toContain(s);
});
