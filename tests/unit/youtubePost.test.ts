// The YouTube poster (tools/youtube): the upload against a pretend YouTube, and what it says about each video.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
// @ts-expect-error plain JavaScript, run by Node on GitHub
import { follows, meta, pieces } from '../../tools/youtube/lib.mjs';
// @ts-expect-error plain JavaScript, run by Node on GitHub
import { next, postedOn } from '../../tools/youtube/next.mjs';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yt-post-'));
const video = Buffer.alloc(40 * 1024 * 1024, 7);
let server: http.Server;
let base = '';
let seen: { login?: string; body?: { snippet: { title: string }; status: Record<string, unknown> }; sessions: number; got: Buffer[]; thumb: number; cut: boolean; thumbStatus: number };

beforeAll(async () => {
  fs.writeFileSync(path.join(dir, 'video.mp4'), video);
  fs.writeFileSync(path.join(dir, 'thumbnail.jpg'), Buffer.alloc(1000, 1));
  fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify(meta(pieces()[0])));
  server = http.createServer((q, r) => {
    const parts: Buffer[] = [];
    q.on('data', (d) => parts.push(d));
    q.on('end', () => {
      const body = Buffer.concat(parts);
      const url = q.url ?? '';
      if (url === '/token') {
        seen.login = body.toString();
        const ok = seen.login.includes('refresh_token=good');
        r.writeHead(ok ? 200 : 400, { 'content-type': 'application/json' });
        return r.end(JSON.stringify(ok ? { access_token: 'tok' } : { error: 'invalid_grant', error_description: 'Token has been expired or revoked.' }));
      }
      if (q.headers.authorization !== 'Bearer tok') return r.writeHead(401).end();
      if (url.startsWith('/upload/youtube/v3/videos')) {
        seen.sessions++;
        seen.body = JSON.parse(body.toString());
        return r.writeHead(200, { location: `${base}/session` }).end();
      }
      if (url === '/session') {
        const size = () => seen.got.reduce((s, b) => s + b.length, 0);
        // the second part fails once, after nothing of it arrived
        if (body.length && seen.got.length === 1 && !seen.cut) {
          seen.cut = true;
          return r.writeHead(503).end();
        }
        if (body.length) seen.got.push(body);
        if (size() === video.length) {
          r.writeHead(200, { 'content-type': 'application/json' });
          return r.end(JSON.stringify({ id: 'abc123' }));
        }
        return r.writeHead(308, size() ? { range: `bytes=0-${size() - 1}` } : {}).end();
      }
      if (url.startsWith('/upload/youtube/v3/thumbnails/set?videoId=abc123')) {
        seen.thumb = body.length;
        r.writeHead(seen.thumbStatus, { 'content-type': 'application/json' });
        return r.end(JSON.stringify(seen.thumbStatus === 200 ? {} : { error: { message: 'no', errors: [{ reason: 'forbidden' }] } }));
      }
      r.writeHead(404).end();
    });
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
afterAll(() => {
  server.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

const run = (token: string, ...more: string[]) =>
  new Promise<{ code: number; out: string }>((ok) => {
    const env = { ...process.env, YOUTUBE_API: base, YOUTUBE_TOKEN_URL: `${base}/token`, YOUTUBE_CLIENT_ID: 'id', YOUTUBE_CLIENT_SECRET: 'hush', YOUTUBE_REFRESH_TOKEN: token };
    execFile(process.execPath, ['tools/youtube/post.mjs', dir, ...more], { env }, (e, o, x) => ok({ code: e ? 1 : 0, out: o + x }));
  });
const reset = () => (seen = { sessions: 0, got: [], thumb: 0, cut: false, thumbStatus: 200 });

describe('posting to YouTube', () => {
  it('uploads the whole video once, also when the connection breaks, then the thumbnail', async () => {
    reset();
    const r = await run('good');
    expect(r).toMatchObject({ code: 0, out: expect.stringContaining('https://www.youtube.com/watch?v=abc123') });
    expect(seen.sessions).toBe(1);
    expect(seen.cut).toBe(true);
    expect(Buffer.concat(seen.got).equals(video)).toBe(true);
    expect(seen.thumb).toBe(1000);
    expect(seen.body?.status).toMatchObject({ privacyStatus: 'public', selfDeclaredMadeForKids: false });
  }, 30_000);

  it('a refused thumbnail is only a warning: the video is up', async () => {
    reset();
    seen.thumbStatus = 403;
    const r = await run('good', '--privacy', 'private');
    expect(r.code).toBe(0);
    expect(r.out).toContain('::warning::The video is up, but the thumbnail was refused');
    expect(seen.body?.status.privacyStatus).toBe('private');
  }, 30_000);

  it('a login that stopped working says so, without the keys, and uploads nothing', async () => {
    reset();
    const r = await run('old');
    expect(r.code).toBe(1);
    expect(r.out).toContain('YouTube login failed: HTTP 400 invalid_grant');
    expect(r.out).not.toContain('hush');
    expect(seen.sessions).toBe(0);
  });
});

describe('the pieces', () => {
  it('have what YouTube needs, a free recording with its page, and the credits', () => {
    const ids = new Set<string>();
    for (const p of pieces()) {
      const m = meta(p);
      expect(m.title.length).toBeLessThanOrEqual(100);
      expect(m.description).not.toMatch(/[<>]/); // YouTube refuses them
      expect(m.description.length).toBeLessThan(5000);
      expect(m.tags.join(',').length).toBeLessThan(450);
      expect(p.recording.license).toMatch(/public domain|CC0|CC BY( |$|,)/);
      expect(p.recording.license).not.toMatch(/NC|ND|SA/);
      expect(p.recording.page).toMatch(/^https:/);
      for (const c of [p.recording.by, 'Salamander', 'ByteDance']) expect(m.description).toContain(c);
      expect(ids.has(p.id)).toBe(false);
      ids.add(p.id);
    }
  });

  it('follows(): the same shape scores high also when shifted, another one low', () => {
    const a = Array.from({ length: 120 }, (_, i) => Math.sin(i / 7) * 10 - 20);
    expect(follows(a, [...Array(5).fill(-90), ...a])).toBeGreaterThan(0.99);
    expect(follows(a, a.map((_, i) => Math.sin(i / 2.3) * 10))).toBeLessThan(0.4);
  });
});

describe('which video is next', () => {
  const list = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((id) => ({ id }));
  it('makes the next 5 that are neither posted nor approved', () => {
    expect(next('make', [], list, ['yt/posted/a', 'yt/ok/a/7', 'yt/ok/b/7'])).toBe('ids=["c","d","e","f","g"]');
    expect(next('make', ['b'], list, ['yt/ok/b/7'])).toBe('ids=["b"]');
    expect(next('make', [], list.slice(0, 1), ['yt/posted/a'])).toBe('ids=[]');
    expect(() => next('make', ['$(rm)'], list, [])).toThrow('No piece');
  });
  it('once a day: nothing more on a day something was posted (GitHub can start a schedule late, or not at all)', () => {
    const at = (s: string) => Date.parse(s) / 1000;
    const dated = [`yt/posted/a ${at('2026-12-30T21:11:00Z')}`, `yt/ok/b/12 ${at('2026-12-31T01:00:00Z')}`];
    expect(postedOn(dated, Date.parse('2026-12-30T22:17:00Z'))).toBe(true);
    expect(postedOn(dated, Date.parse('2026-12-31T20:17:00Z'))).toBe(false); // (approving is not posting)
    expect(postedOn([], Date.parse('2026-12-31T20:17:00Z'))).toBe(false);
  });

  it('a post that GitHub started after midnight belongs to the evening before', () => {
    const at = (s: string) => Date.parse(s) / 1000;
    const late = [`yt/posted/a ${at('2027-01-01T01:28:00Z')}`];
    expect(postedOn(late, Date.parse('2027-01-01T01:57:00Z'))).toBe(true); // the same evening's next try
    expect(postedOn(late, Date.parse('2027-01-01T20:17:00Z'))).toBe(false); // the next day's video still goes up
    expect(postedOn(late, Date.parse('2027-01-02T03:47:00Z'))).toBe(false); // … also when that one is late too
  });

  it('posts only approved ones, in order, each once, from the latest approved run', () => {
    expect(next('post', [], list, [])).toBe('id=\nrun=');
    expect(next('post', [], list, ['yt/ok/c/9', 'yt/ok/b/7', 'yt/ok/b/12'])).toBe('id=b\nrun=12');
    expect(next('post', [], list, ['yt/ok/c/9', 'yt/ok/b/12', 'yt/posted/b'])).toBe('id=c\nrun=9');
  });
});
