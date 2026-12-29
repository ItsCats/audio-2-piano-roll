/** The anonymous import and export counts: what the app sends, what the server keeps, and the Privacy page. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { countExport, countImport, countingAllowed, importKind } from '../../src/lib/countUse';
import { totalOf } from '../../src/lib/share/admin';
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
  const page = (hostname: string, nav: Record<string, unknown> = {}) => {
    const fetchMock = vi.fn((_url: string, _init: RequestInit) => Promise.resolve(new Response(null, { status: 204 })));
    vi.stubGlobal('location', { hostname });
    vi.stubGlobal('navigator', nav);
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
  };

  it('sends the event and its type, and nothing else', () => {
    const f = page('piano2vision.com');
    countImport({ kind: 'audio', fileName: 'Secret Song.mp3', fileSize: 123 } as never);
    countExport('pdf');
    expect(f.mock.calls.map((c) => c[0])).toEqual(['/api/count', '/api/count']);
    expect(f.mock.calls.map((c) => JSON.parse(c[1].body as string))).toEqual([{ e: 'import', k: 'audio' }, { e: 'export', k: 'pdf' }]);
    expect(f.mock.calls[0][1]).toMatchObject({ credentials: 'omit', referrerPolicy: 'origin' });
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
  const post = (kv: ReturnType<typeof memoryKV>, body: unknown, now = at('2026-12-29T15:04:05Z'), origin = SITE) =>
    handleCount(
      new Request(`${SITE}/api/count`, { method: 'POST', headers: { origin, 'x-nf-client-connection-ip': '203.0.113.7', 'user-agent': 'TestBrowser' }, body: typeof body === 'string' ? body : JSON.stringify(body) }),
      { kv, now: () => now },
    );

  it('the day, the event and the type: no address, browser, time or extra fields', async () => {
    const kv = memoryKV();
    expect((await post(kv, { e: 'import', k: 'midi', title: 'Secret Song' })).status).toBe(204);
    const [[key, value]] = [...kv.data.entries()];
    expect(key).toMatch(/^use\/ev\/2026-12-29\/import\/midi\/[0-9a-f]{16}$/);
    expect(value).toBe('1');
    expect(kv.data.size).toBe(1);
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
    const before = await readCounts(kv, now, 3);
    expect(before).toEqual([
      { day: '2026-12-29', counts: {} },
      { day: '2026-12-28', counts: { 'export/video': 1 } },
      { day: '2026-12-27', counts: { 'import/audio': 2, 'export/pdf': 1 } },
    ]);
    expect(await rollUpCounts(kv, now)).toBe(1);
    expect([...kv.data.keys()].filter((k) => k.startsWith('use/ev/2026-12-27'))).toEqual([]);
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

it('the Privacy page describes the counts', () => {
  const t = renderToStaticMarkup(createElement(MemoryRouter, null, createElement(LegalPage, { page: 'privacy' })))
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, ' ');
  for (const s of ['Import and export counts.', 'We store only the day', 'Global Privacy Control or Do Not Track', 'We don’t send or store song names']) expect(t).toContain(s);
});
