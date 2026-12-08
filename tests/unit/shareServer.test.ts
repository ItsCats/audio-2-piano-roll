/** Share links on the server (netlify/share/core.ts) with an in-memory store instead of Netlify Blobs. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { gzipSync } from 'node:zlib';
import { handleAdmin, handleReport, handleShare, handleSharePage, injectShareHead, ipHashOf, newShareId, sharerIp, shareIdIn, sweepOld, sweepRates, type Deps, type ShareMeta } from '../../netlify/share/core';
import { memoryKV, shareStoreFor } from '../../netlify/share/store';
import { songToSharePayload } from '../../src/lib/share/payload';
import { demoSong } from '../../src/lib/songs';
import shareFn from '../../netlify/functions/share';

const SITE = 'https://example-site.netlify.app';
const ADMIN = 'admin-secret-0123456789';

const payload = () => {
  const s = demoSong();
  s.title = 'Paper Lanterns';
  return songToSharePayload(s, 'medium');
};

function setup(ip = '203.0.113.7') {
  const kv = memoryKV();
  const purged: string[] = [];
  let now = Date.parse('2026-12-07T12:00:00Z');
  const deps: Deps = { kv, ip, now: () => now, purge: async (ids) => void purged.push(...ids) };
  return { kv, deps, purged, setNow: (t: number) => (now = t), withIp: (other: string): Deps => ({ ...deps, ip: other }) };
}

const create = (deps: Deps, body: unknown = payload(), headers: Record<string, string> = { origin: SITE }, gzip = true) =>
  handleShare(
    new Request(`${SITE}/api/share`, {
      method: 'POST',
      headers: { 'content-type': gzip ? 'application/gzip' : 'application/json', ...headers },
      body: gzip ? gzipSync(JSON.stringify(body)) : JSON.stringify(body),
    }),
    deps,
  );
const get = (deps: Deps, id: string) => handleShare(new Request(`${SITE}/api/share/${id}`), deps, id);
const del = (deps: Deps, id: string, token: string) => handleShare(new Request(`${SITE}/api/share/${id}`, { method: 'DELETE', headers: { 'x-delete-token': token } }), deps, id);
const report = (deps: Deps, body: unknown, origin = SITE) =>
  handleReport(new Request(`${SITE}/api/share-report`, { method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify(body) }), deps);
const admin = (deps: Deps, init: { method?: string; query?: string; body?: unknown; token?: string } = {}) =>
  handleAdmin(
    new Request(`${SITE}/api/share-admin${init.query ?? ''}`, {
      method: init.method ?? (init.body ? 'POST' : 'GET'),
      headers: { authorization: `Bearer ${init.token ?? ADMIN}`, 'content-type': 'application/json' },
      ...(init.body ? { body: JSON.stringify(init.body) } : {}),
    }),
    deps,
  );

beforeEach(() => {
  vi.stubEnv('URL', SITE);
  vi.stubEnv('DEPLOY_PRIME_URL', '');
  vi.stubEnv('DEPLOY_URL', '');
  vi.stubEnv('EXTRA_ALLOWED_ORIGINS', 'https://custom.example');
  vi.stubEnv('SHARE_IP_SALT', 'test-salt');
  vi.stubEnv('ADMIN_TOKEN', ADMIN);
  vi.stubEnv('SHARE_DAILY_LIMIT', '');
  vi.stubEnv('REPORT_DAILY_LIMIT', '');
});
afterEach(() => vi.unstubAllEnvs());

describe('creating a share link', () => {
  it('stores the data and gives back an id, a link and a delete token', async () => {
    const { kv, deps } = setup();
    const res = await create(deps);
    expect(res.status).toBe(201);
    const j = await res.json();
    expect(j.id).toMatch(/^[0-9A-Za-z]{8}$/);
    expect(j.url).toBe(`${SITE}/s/${j.id}`);
    expect(j.deleteToken.length).toBeGreaterThanOrEqual(32);
    const meta: ShareMeta = JSON.parse(kv.data.get(`meta/${j.id}`)!);
    expect(meta.title).toBe('Paper Lanterns');
    expect(meta.ipHash).toBe(ipHashOf('203.0.113.7'));
    expect(meta.ipHash).toMatch(/^[0-9a-f]{32}$/);
    expect(meta.size).toBeGreaterThan(100);
    // no IP address and no delete token, only their hashes
    const all = [...kv.data.values()].join('\n');
    expect(all).not.toContain('203.0.113.7');
    expect(all).not.toContain(j.deleteToken);
  });

  it('also takes plain JSON', async () => {
    const { deps } = setup();
    expect((await create(deps, payload(), { origin: SITE }, false)).status).toBe(201);
  });

  it('refuses other sites and requests without an Origin', async () => {
    const { deps } = setup();
    expect((await create(deps, payload(), {})).status).toBe(403);
    expect((await create(deps, payload(), { origin: 'https://evil.example' })).status).toBe(403);
    expect((await create(deps, payload(), { origin: 'https://custom.example' })).status).toBe(201);
  });

  it('accepts the site it is called on when Netlify gives no URL variables (deploy previews)', async () => {
    const { deps } = setup();
    vi.stubEnv('URL', '');
    vi.stubEnv('DEPLOY_PRIME_URL', '');
    vi.stubEnv('DEPLOY_URL', '');
    vi.stubEnv('EXTRA_ALLOWED_ORIGINS', '');
    expect((await create(deps, payload(), { origin: SITE })).status).toBe(201);
    expect((await create(deps, payload(), { origin: 'https://evil.example' })).status).toBe(403);
    expect((await report(deps, { id: 'nope', reason: 'spam' }, 'https://evil.example')).status).toBe(403);
  });

  it('refuses invalid data, with the reason', async () => {
    const { kv, deps } = setup();
    const p = payload();
    p.levels.medium!.notes[0][1] = 500;
    const res = await create(deps, p);
    expect(res.status).toBe(400);
    expect((await res.json()).message).toContain('pitch');
    expect((await create(deps, 'nope')).status).toBe(400);
    expect([...kv.data.keys()].filter((k) => k.startsWith('data/'))).toHaveLength(0);
  });

  it('refuses a body that is too big, and a gzip bomb', async () => {
    const { deps } = setup();
    const big = new Request(`${SITE}/api/share`, { method: 'POST', headers: { origin: SITE, 'content-type': 'application/json' }, body: 'x'.repeat(600 * 1024) });
    expect((await handleShare(big, deps)).status).toBe(413);
    const bomb = gzipSync(Buffer.alloc(20 * 1024 * 1024, 32));
    expect(bomb.byteLength).toBeLessThan(512 * 1024);
    const req = new Request(`${SITE}/api/share`, { method: 'POST', headers: { origin: SITE, 'content-type': 'application/gzip' }, body: bomb });
    expect((await handleShare(req, deps)).status).toBe(413);
  });

  it('limits each IP to 20 links a day, and counts again the next day', async () => {
    const { kv, deps, setNow, withIp } = setup();
    for (let i = 0; i < 20; i++) expect((await create(deps)).status).toBe(201);
    const res = await create(deps);
    expect(res.status).toBe(429);
    expect((await create(withIp('198.51.100.1'))).status).toBe(201);
    setNow(Date.parse('2026-12-08T09:00:00Z'));
    expect((await create(deps)).status).toBe(201);
    // one key per attempt; the daily cleanup drops yesterday's
    const mine = () => [...kv.data.keys()].filter((k) => k.startsWith(`rate/share/${ipHashOf('203.0.113.7')}/`));
    expect(mine().filter((k) => k.includes('/2026-12-08/'))).toHaveLength(1);
    await sweepRates(kv, Date.parse('2026-12-08T10:00:00Z'));
    expect(mine()).toHaveLength(1);
  });

  it('parallel requests cannot slip past the daily limit', async () => {
    vi.stubEnv('SHARE_DAILY_LIMIT', '5');
    const { deps } = setup();
    const codes = await Promise.all(Array.from({ length: 30 }, () => create(deps).then((r) => r.status)));
    expect(codes.filter((c) => c === 201).length).toBeLessThanOrEqual(5);
  });

  it('invalid uploads count towards the limit too', async () => {
    vi.stubEnv('SHARE_DAILY_LIMIT', '3');
    const { deps } = setup();
    for (let i = 0; i < 3; i++) expect((await create(deps, { nope: 1 })).status).toBe(400);
    expect((await create(deps)).status).toBe(429);
  });

  it('counts an IPv6 sharer by its /64', async () => {
    vi.stubEnv('SHARE_DAILY_LIMIT', '2');
    const { withIp } = setup();
    expect(sharerIp('2001:db8:1:2:aaaa::1')).toBe('2001:db8:1:2::/64');
    expect(sharerIp('2001:DB8:1:2:0:0:0:9')).toBe('2001:db8:1:2::/64');
    expect(sharerIp('::ffff:203.0.113.7')).toBe('203.0.113.7');
    expect((await create(withIp('2001:db8:1:2::1'))).status).toBe(201);
    expect((await create(withIp('2001:db8:1:2::2'))).status).toBe(201);
    expect((await create(withIp('2001:db8:1:2:ffff::3'))).status).toBe(429);
    expect((await create(withIp('2001:db8:1:3::1'))).status).toBe(201);
  });

  it('the daily cleanup deletes earlier days’ counts only', async () => {
    const { kv, deps, setNow } = setup();
    await create(deps);
    setNow(Date.parse('2026-12-08T09:00:00Z'));
    await create({ ...deps, ip: '198.51.100.9' });
    expect([...kv.data.keys()].filter((k) => k.startsWith('rate/'))).toHaveLength(2);
    expect(await sweepRates(kv, Date.parse('2026-12-08T23:00:00Z'))).toBe(1);
    expect([...kv.data.keys()].filter((k) => k.startsWith('rate/')).map((k) => k.split('/').slice(0, 4).join('/'))).toEqual([`rate/share/${ipHashOf('198.51.100.9')}/2026-12-08`]);
  });

  it('the daily cleanup deletes removed links, reports and blocks after 3 years, never live links', async () => {
    const kv = memoryKV();
    const t0 = Date.parse('2026-01-01T00:00:00Z');
    const meta = (id: string, removedAt?: number) => JSON.stringify({ id, created: t0, ipHash: 'h', size: 1, title: 't', deleteHash: 'd', ...(removedAt ? { removed: { at: removedAt, reason: 'copyright' } } : {}) });
    kv.data.set('meta/live0001', meta('live0001'));
    kv.data.set('data/live0001', 'x');
    kv.data.set('meta/gone0001', meta('gone0001', t0));
    kv.data.set('data/gone0001', 'x');
    kv.data.set('removed/gone0001', JSON.stringify({ at: t0 }));
    kv.data.set('meta/gone0002', meta('gone0002', t0 + 400 * 86400e3));
    kv.data.set('data/gone0002', 'x');
    kv.data.set('removed/gone0002', JSON.stringify({ at: t0 + 400 * 86400e3 }));
    kv.data.set('strike/h/gone0001', JSON.stringify({ at: t0 }));
    kv.data.set('block/h', JSON.stringify({ at: t0 + 400 * 86400e3 }));
    kv.data.set('report/r1', JSON.stringify({ at: t0 }));
    kv.data.set('report/r2', JSON.stringify({ at: t0 + 400 * 86400e3 }));
    const now = t0 + 3 * 365 * 86400e3 + 86400e3;
    expect(await sweepOld(kv, now)).toBe(3);
    expect([...kv.data.keys()].sort()).toEqual(['block/h', 'data/gone0002', 'data/live0001', 'meta/gone0002', 'meta/live0001', 'removed/gone0002', 'report/r2']);
    // years later the live link is still there
    await sweepOld(kv, now + 10 * 365 * 86400e3);
    expect([...kv.data.keys()].sort()).toEqual(['data/live0001', 'meta/live0001']);
  });

  it('the daily limit can be set', async () => {
    vi.stubEnv('SHARE_DAILY_LIMIT', '2');
    const { deps } = setup();
    expect((await create(deps)).status).toBe(201);
    expect((await create(deps)).status).toBe(201);
    expect((await create(deps)).status).toBe(429);
  });

  it('refuses a blocked sharer', async () => {
    const { kv, deps } = setup();
    kv.data.set(`block/${ipHashOf('203.0.113.7')}`, JSON.stringify({ at: 1 }));
    const res = await create(deps);
    expect(res.status).toBe(403);
    expect((await res.json()).error).toBe('blocked');
  });

  it('only POST makes a link', async () => {
    const { deps } = setup();
    expect((await handleShare(new Request(`${SITE}/api/share`), deps)).status).toBe(405);
  });
});

describe('reading and deleting a share link', () => {
  it('anyone can read it; it is cacheable and tagged', async () => {
    const { deps } = setup();
    const { id } = await (await create(deps)).json();
    const res = await get({ ...deps, ip: '192.0.2.1' }, id);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toContain('public');
    expect(res.headers.get('netlify-cache-tag')).toBe(`share-${id}`);
    const j = await res.json();
    expect(j.id).toBe(id);
    expect(j.payload.title).toBe('Paper Lanterns');
    expect(j.payload.levels.medium.notes.length).toBeGreaterThan(10);
  });

  it('unknown or malformed ids are 404', async () => {
    const { deps } = setup();
    expect((await get(deps, 'AAAAAAAA')).status).toBe(404);
    expect((await get(deps, '../meta')).status).toBe(404);
  });

  it('the sharer deletes it with the delete token; a wrong token does nothing', async () => {
    const { kv, deps, purged } = setup();
    const { id, deleteToken } = await (await create(deps)).json();
    expect((await del(deps, id, 'wrong-token')).status).toBe(403);
    expect((await get(deps, id)).status).toBe(200);
    expect((await del(deps, id, deleteToken)).status).toBe(200);
    expect((await get(deps, id)).status).toBe(404);
    expect(kv.data.has(`data/${id}`)).toBe(false);
    expect(kv.data.has(`meta/${id}`)).toBe(false);
    expect(purged).toContain(id);
    expect((await del(deps, id, deleteToken)).status).toBe(404);
  });
});

describe('reports and copyright notices', () => {
  const takedown = (links: string[]) => ({
    type: 'takedown',
    name: 'Alex Example',
    email: 'alex@example.com',
    work: 'The song "Paper Lanterns" (music and lyrics), which I wrote.',
    links,
    goodFaith: true,
    accurate: true,
    signature: 'Alex Example',
  });

  it('stores a report for the owner', async () => {
    const { kv, deps } = setup();
    const { id } = await (await create(deps)).json();
    const res = await report(deps, { type: 'report', id: `${SITE}/s/${id}`, reason: 'offensive', details: 'Bad words\nin the title', contact: 'me@example.com' });
    expect(res.status).toBe(201);
    const { ref } = await res.json();
    const stored = JSON.parse(kv.data.get(`report/${ref}`)!);
    expect(stored).toMatchObject({ kind: 'report', ids: [id], reason: 'offensive', details: 'Bad words\nin the title', contact: 'me@example.com', status: 'open' });
    // reporting doesn't remove anything
    expect((await get(deps, id)).status).toBe(200);
  });

  it('refuses incomplete reports', async () => {
    const { deps } = setup();
    const { id } = await (await create(deps)).json();
    expect((await report(deps, { type: 'report', id, reason: 'boring' })).status).toBe(400);
    expect((await report(deps, { type: 'report', id: 'ZZZZZZZZ', reason: 'spam' })).status).toBe(404);
    expect((await report(deps, { type: 'other' })).status).toBe(400);
    expect((await report(deps, { type: 'report', id, reason: 'spam' }, 'https://evil.example')).status).toBe(403);
  });

  it('stores a complete copyright notice, and does not remove the link by itself', async () => {
    const { kv, deps } = setup();
    const { id } = await (await create(deps)).json();
    const res = await report(deps, takedown([`${SITE}/s/${id}`, `${SITE}/s/${id}?x=1`]));
    expect(res.status).toBe(201);
    const { ref } = await res.json();
    const stored = JSON.parse(kv.data.get(`report/${ref}`)!);
    expect(stored).toMatchObject({ kind: 'takedown', ids: [id], name: 'Alex Example', email: 'alex@example.com', goodFaith: true, accurate: true, signature: 'Alex Example' });
    expect((await get(deps, id)).status).toBe(200);
  });

  it('a notice needs every part', async () => {
    const { deps } = setup();
    const { id } = await (await create(deps)).json();
    const full = takedown([`${SITE}/s/${id}`]);
    for (const change of [{ name: '' }, { email: 'not-an-email' }, { work: '' }, { links: ['https://example.com/'] }, { goodFaith: false }, { accurate: undefined }, { signature: '' }]) {
      expect((await report(deps, { ...full, ...change })).status, JSON.stringify(change)).toBe(400);
    }
  });

  it('limits reports per IP per day', async () => {
    vi.stubEnv('REPORT_DAILY_LIMIT', '3');
    const { deps } = setup();
    const { id } = await (await create(deps)).json();
    for (let i = 0; i < 3; i++) expect((await report(deps, { type: 'report', id, reason: 'spam' })).status).toBe(201);
    expect((await report(deps, { type: 'report', id, reason: 'spam' })).status).toBe(429);
  });

  it('finds the id in a link', () => {
    expect(shareIdIn('https://piano2vision.com/s/AbCd1234')).toBe('AbCd1234');
    expect(shareIdIn('https://piano2vision.com/s/AbCd1234?utm=yt')).toBe('AbCd1234');
    expect(shareIdIn('AbCd1234')).toBe('AbCd1234');
    expect(shareIdIn('https://piano2vision.com/studio/AbCd1234')).toBeNull();
    expect(shareIdIn('https://piano2vision.com/s/AbCd12345')).toBeNull();
  });
});

describe('admin', () => {
  it('needs the admin token; off without one', async () => {
    const { deps } = setup();
    expect((await admin(deps, { token: 'wrong' })).status).toBe(401);
    expect((await admin(deps)).status).toBe(200);
    vi.stubEnv('ADMIN_TOKEN', 'short');
    expect((await admin(deps, { token: 'short' })).status).toBe(404);
    vi.stubEnv('ADMIN_TOKEN', '');
    expect((await admin(deps, { token: '' })).status).toBe(404);
  });

  it('lists reports, removes a link after a notice, counts strikes, restores, blocks', async () => {
    const { kv, deps, purged } = setup();
    const { id } = await (await create(deps)).json();
    await report({ ...deps, ip: '192.0.2.50' }, { type: 'report', id, reason: 'copyright' });
    const list = await (await admin(deps, { query: '?view=reports&status=open' })).json();
    expect(list.reports).toHaveLength(1);
    const ref = list.reports[0].ref;

    const removed = await (await admin(deps, { body: { action: 'remove', id, reason: 'copyright' } })).json();
    expect(removed).toMatchObject({ ok: true, strikes: 1, blocked: false });
    expect(purged).toContain(id);
    const gone = await get(deps, id);
    expect(gone.status).toBe(404);
    expect(await gone.json()).toEqual({ error: 'removed', reason: 'copyright' });
    // the data is kept, hidden, in case of a counter-notice
    expect(kv.data.has(`data/${id}`)).toBe(true);

    const info = await (await admin(deps, { query: `?view=share&id=${id}` })).json();
    expect(info.share).not.toHaveProperty('deleteHash');
    expect(info.strikes).toBe(1);

    expect((await admin(deps, { body: { action: 'restore', id } })).status).toBe(200);
    expect((await get(deps, id)).status).toBe(200);
    expect(kv.data.has(`strike/${removed.ipHash}/${id}`)).toBe(false);

    expect((await admin(deps, { body: { action: 'block', id, note: 'repeat infringer' } })).status).toBe(200);
    expect((await create(deps)).status).toBe(403);
    const blocked = await (await admin(deps, { query: '?view=blocked' })).json();
    expect(blocked.blocked[0]).toMatchObject({ ipHash: removed.ipHash, note: 'repeat infringer' });
    const sharer = await (await admin(deps, { query: `?view=sharer&ipHash=${removed.ipHash}` })).json();
    expect(sharer.shares.map((s: ShareMeta) => s.id)).toEqual([id]);
    expect((await admin(deps, { body: { action: 'unblock', ipHash: removed.ipHash } })).status).toBe(200);
    expect((await create(deps)).status).toBe(201);

    expect((await (await admin(deps, { body: { action: 'resolve', ref, status: 'done', note: 'removed' } })).json()).status).toBe('done');
    expect((await (await admin(deps, { query: '?view=reports&status=open' })).json()).reports).toHaveLength(0);
    expect((await admin(deps, { body: { action: 'delete-report', ref } })).status).toBe(200);
    expect((await admin(deps, { body: { action: 'delete', id } })).status).toBe(200);
    expect((await get(deps, id)).status).toBe(404);
    expect((await admin(deps, { body: { action: 'dance' } })).status).toBe(400);
  });

  it('the sharer deleting a removed link keeps its record for repeat-infringer checks', async () => {
    const { kv, deps } = setup();
    const { id, deleteToken } = await (await create(deps)).json();
    await admin(deps, { body: { action: 'remove', id } });
    expect((await del(deps, id, deleteToken)).status).toBe(200);
    expect(kv.data.has(`data/${id}`)).toBe(false);
    expect(JSON.parse(kv.data.get(`meta/${id}`)!).removed.reason).toBe('copyright');
    expect((await admin(deps, { body: { action: 'restore', id } })).status).toBe(409);
  });
});

describe('the share page and the function', () => {
  const shell = `<!doctype html><html><head><title>Piano2Vision</title><meta name="description" content="x" /><meta name="robots" content="noindex" /><meta property="og:title" content="Piano2Vision" /><meta property="og:description" content="x" /><meta property="og:url" content="https://p/" /></head><body><div id="root"></div></body></html>`;

  it('puts the song title in the link preview, escaped', async () => {
    const { deps } = setup();
    const p = payload();
    p.title = 'Paper <Lanterns> & "Kites"';
    delete p.artist;
    const { id } = await (await create(deps, p)).json();
    const res = await handleSharePage(new Request(`${SITE}/s/${id}`), deps, id, { html: shell, headers: new Headers({ 'content-security-policy': "default-src 'self'", 'x-frame-options': 'DENY' }) });
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('<title>Paper &lt;Lanterns&gt; &amp; &quot;Kites&quot; – Piano sheet music | Piano2Vision</title>');
    expect(html).toContain('<meta property="og:title" content="Paper &lt;Lanterns&gt;');
    expect(html).toContain(`<meta property="og:url" content="${SITE}/s/${id}" />`);
    expect(html).not.toContain('<Lanterns>');
    expect(res.headers.get('content-security-policy')).toBe("default-src 'self'");
    expect(res.headers.get('x-frame-options')).toBe('DENY');
  });

  it('a removed or unknown link: the page with a 404', async () => {
    const { deps } = setup();
    const res = await handleSharePage(new Request(`${SITE}/s/AAAAAAAA`), deps, 'AAAAAAAA', { html: shell, headers: new Headers() });
    expect(res.status).toBe(404);
    expect(await res.text()).toContain('<title>Shared sheet music | Piano2Vision</title>');
  });

  it('adds tags the page lacks', () => {
    expect(injectShareHead('<html><head></head></html>', { title: 'T', description: 'D' }, 'https://u/')).toContain('<meta property="og:title" content="T" />');
  });

  it('ids are 8 base62 characters', () => {
    const ids = new Set(Array.from({ length: 2000 }, newShareId));
    expect(ids.size).toBe(2000);
    for (const id of ids) expect(id).toMatch(/^[0-9A-Za-z]{8}$/);
  });

  it('the function module routes /api/share and /api/share/:id', async () => {
    const mod = await import('../../netlify/functions/share');
    expect(mod.config.path).toEqual(['/api/share', '/api/share/:id']);
    expect(typeof shareFn).toBe('function');
  });
});

describe('review fixes', () => {
  it('a title with $ patterns does not copy the page into the head', () => {
    const shell = '<html><head><title>x</title><meta property="og:url" content="u" /></head><body>BODY</body></html>';
    const out = injectShareHead(shell, { title: "A $' B $` C $&", description: 'D' }, 'https://u/s/x');
    expect(out).toContain("<title>A $' B $` C $&amp;</title>");
    expect(out.match(/BODY/g)).toHaveLength(1);
    expect(out.length).toBeLessThan(shell.length + 200);
  });

  it('deploy previews and branch deploys use their own store', () => {
    expect(shareStoreFor('https://deploy-preview-46--piano2vision.netlify.app/api/share')).toBe('shares-preview');
    expect(shareStoreFor('https://some-branch--piano2vision.netlify.app/api/share')).toBe('shares-preview');
    expect(shareStoreFor('https://piano2vision.com/api/share')).toBe('shares');
    expect(shareStoreFor('https://piano2vision.netlify.app/api/share')).toBe('shares');
  });

  it('the admin list shows the newest reports even past 5000', async () => {
    vi.stubEnv('ADMIN_TOKEN', 'a-very-long-admin-token');
    const kv = memoryKV();
    const at = (i: number) => (1_700_000_000_000 + i * 1000).toString(36).padStart(9, '0');
    for (let i = 0; i < 5100; i++) kv.data.set(`report/${at(i)}-0000000${i % 10}`, JSON.stringify({ ref: `${at(i)}-0000000${i % 10}`, at: i, status: 'open' }));
    const res = await handleAdmin(new Request('https://x/api/share-admin?view=reports', { headers: { authorization: 'Bearer a-very-long-admin-token' } }), { kv });
    const { reports } = await res.json();
    expect(reports[0].at).toBe(5099);
  });
});
