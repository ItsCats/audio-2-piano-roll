/** Reviews and manga recommendations: what the server keeps, and what the admin page gets. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MESSAGES_MAX, handleMessage, sweepMessages } from '../../netlify/share/messages';
import { handleAdmin, type Deps } from '../../netlify/share/core';
import { memoryKV } from '../../netlify/share/store';

const SITE = 'https://piano2vision.com';
const ADMIN = 'admin-secret-0123456789';
const T = Date.parse('2026-12-30T12:00:00Z');
const YEAR = 365 * 24 * 3600 * 1000;

const send = (kv: ReturnType<typeof memoryKV>, body: unknown, now = T, headers: Record<string, string> = { origin: SITE }) =>
  handleMessage(new Request(`${SITE}/api/message`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: typeof body === 'string' ? body : JSON.stringify({ kind: 'manga', ...(body as object) }) }), { kv, now: () => now });
const admin = async (kv: ReturnType<typeof memoryKV>, body?: unknown, token = ADMIN) => {
  const res = await handleAdmin(
    new Request(`${SITE}/api/share-admin${body ? '' : '?view=messages&kind=manga'}`, { method: body ? 'POST' : 'GET', headers: { authorization: `Bearer ${token}` }, ...(body ? { body: JSON.stringify(body) } : {}) }),
    { kv, ip: '203.0.113.7', now: () => T } as Deps,
  );
  return { status: res.status, body: await res.json() };
};

beforeEach(() => {
  vi.stubEnv('URL', SITE);
  vi.stubEnv('ADMIN_TOKEN', ADMIN);
});
afterEach(() => vi.unstubAllEnvs());

describe('reviews and manga recommendations', () => {
  it('keeps the text, the language and the time, and nothing about the sender', async () => {
    const kv = memoryKV();
    expect((await send(kv, { text: '  静かな漫画\n最高です  ', lang: 'ja', name: 'x', ip: '1.2.3.4' }, T, { origin: SITE, 'x-nf-client-connection-ip': '203.0.113.7', 'user-agent': 'Phone' })).status).toBe(201);
    expect(kv.data.size).toBe(1);
    const kept = JSON.parse([...kv.data.values()][0]);
    expect(kept).toEqual({ ref: expect.stringMatching(/^[0-9a-z]{9}-[0-9a-f]{8}$/), at: T, lang: 'ja', text: '静かな漫画\n最高です' });
  });

  it('takes no empty, foreign, broken or huge ones, and cuts long ones', async () => {
    const kv = memoryKV();
    expect((await send(kv, { text: ' \n ', lang: 'ja' })).status).toBe(400);
    expect((await send(kv, { text: 'a', lang: 'xx' })).status).toBe(400);
    expect((await send(kv, 'null')).status).toBe(400);
    expect((await send(kv, '{')).status).toBe(400);
    expect((await send(kv, { text: 'a', lang: 'ko' }, T, { origin: 'https://elsewhere.example' })).status).toBe(403);
    expect((await send(kv, { text: 'a'.repeat(9000), lang: 'ko' })).status).toBe(413);
    expect(kv.data.size).toBe(0);
    expect((await send(kv, { text: '가'.repeat(400), lang: 'ko' })).status).toBe(201);
    expect(JSON.parse([...kv.data.values()][0]).text).toHaveLength(300);
  });

  it('stops taking them when the box is full', async () => {
    const kv = memoryKV();
    for (let i = 0; i < MESSAGES_MAX; i++) kv.data.set(`msg/manga/${i}`, '{}');
    expect((await send(kv, { text: 'a', lang: 'ko' })).status).toBe(503);
    expect(kv.data.size).toBe(MESSAGES_MAX);
  });

  it('the admin page lists them, newest first, and deletes one; only with the token', async () => {
    const kv = memoryKV();
    await send(kv, { text: 'first', lang: 'ja' }, T - 1000);
    await send(kv, { text: 'second', lang: 'ko' });
    expect((await admin(kv, undefined, 'wrong-token-000000000')).status).toBe(401);
    const { body } = await admin(kv);
    expect(body.messages.map((m: { text: string }) => m.text)).toEqual(['second', 'first']);
    expect((await admin(kv, { action: 'delete-message', kind: 'manga', ref: body.messages[0].ref })).status).toBe(200);
    expect((await admin(kv, { action: 'delete-message', kind: 'manga', ref: body.messages[0].ref })).status).toBe(404);
    expect((await admin(kv, { action: 'delete-message', kind: 'manga', ref: '../meta/x' })).status).toBe(404);
    expect((await admin(kv)).body.messages.map((m: { text: string }) => m.text)).toEqual(['first']);
  });

  it('reviews are kept apart, and can be longer', async () => {
    const kv = memoryKV();
    expect((await send(kv, { kind: 'review', text: 'x'.repeat(1200), lang: 'en' })).status).toBe(201);
    expect((await send(kv, { kind: 'other', text: 'a', lang: 'en' })).status).toBe(400);
    expect((await send(kv, { kind: 'toString', text: 'a', lang: 'en' })).status).toBe(400);
    expect([...kv.data.keys()]).toEqual([expect.stringMatching(/^msg\/review\/[0-9a-z]{9}-[0-9a-f]{8}$/)]);
    const kept = JSON.parse([...kv.data.values()][0]);
    expect(kept.text).toHaveLength(1000);
    expect((await admin(kv)).body.messages).toEqual([]);
    expect((await admin(kv, { action: 'delete-message', kind: 'manga', ref: kept.ref })).status).toBe(404);
    expect((await admin(kv, { action: 'delete-message', kind: 'review', ref: kept.ref })).status).toBe(200);
    expect(kv.data.size).toBe(0);
  });

  it('the daily cleanup deletes the ones older than a year', async () => {
    const kv = memoryKV();
    await send(kv, { text: 'old', lang: 'ja' }, T - YEAR - 1000);
    await send(kv, { text: 'new', lang: 'ja' }, T - YEAR + 1000);
    expect(await sweepMessages(kv, T)).toBe(1);
    expect((await admin(kv)).body.messages.map((m: { text: string }) => m.text)).toEqual(['new']);
  });
});
