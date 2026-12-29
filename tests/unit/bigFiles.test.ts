/** Big files from the copy on the file host, and from this site whenever the copy fails (src/lib/bigFiles.ts). */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { FILES_URL, MIRROR_WAIT_MS, fetchBig, filesBase, mirrorInUse, mirrorUrl, resetMirrorForTests, stopMirror } from '../../src/lib/bigFiles';

const COPY = 'https://files.example';
const HERE = 'https://piano2vision.com/import';
const URL_ = '/models/c1/x.onnx?v=1234';
const DATA = Uint8Array.from({ length: 1000 }, (_, i) => i % 251);

/** a body in pieces of 100 bytes that ends, breaks or hangs after `n` bytes */
function body(data: Uint8Array, n = data.length, end: 'close' | 'break' | 'hang' = 'close'): ReadableStream<Uint8Array> {
  let at = 0;
  return new ReadableStream({
    pull(c) {
      if (at < n) {
        c.enqueue(data.slice(at, Math.min(n, at + 100)));
        at += 100;
      } else if (end === 'close') c.close();
      else if (end === 'break') c.error(new TypeError('network error'));
      else return new Promise(() => undefined);
    },
  });
}

let calls: string[] = [];
const serve = (copy: () => Response | Promise<Response>) => {
  calls = [];
  vi.stubGlobal('fetch', (u: string) => {
    calls.push(u.startsWith(COPY) ? 'copy' : 'site');
    return u.startsWith(COPY) ? Promise.resolve().then(copy) : Promise.resolve(new Response(body(DATA)));
  });
};
const file = (b: BodyInit | null, headers: Record<string, string> = {}, status = 200) => new Response(b, { status, headers: { 'content-type': 'application/octet-stream', ...headers } });
const get = async () => new Uint8Array(await (await fetchBig(URL_, {}, COPY)).arrayBuffer());

beforeEach(() => {
  resetMirrorForTests();
  vi.stubGlobal('location', { href: HERE });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('addresses', () => {
  it('only this site’s models and sounds have a copy', () => {
    expect(mirrorUrl(URL_, COPY)).toBe(`${COPY}/models/c1/x.onnx?v=1234`);
    expect(mirrorUrl('https://piano2vision.com/samples/grand/a.mp3', COPY)).toBe(`${COPY}/samples/grand/a.mp3`);
    for (const u of ['/api/count', '/assets/models/x.js', 'https://other.example/models/x', '/ocr/worker.js']) expect(mirrorUrl(u, COPY)).toBeNull();
    expect(mirrorUrl(URL_, '')).toBeNull();
  });
  it('the setting must be a https address', () => {
    expect(filesBase(' https://files.example/ ')).toBe(COPY);
    for (const v of [undefined, '', 'files.example', 'http://files.example', 'javascript:1']) expect(filesBase(v)).toBe('');
    expect(FILES_URL).toBe('');
  });
});

describe('downloads', () => {
  it('without a copy: this site, as before', async () => {
    serve(() => file(body(DATA)));
    expect(new Uint8Array(await (await fetchBig(URL_)).arrayBuffer())).toEqual(DATA);
    expect(calls).toEqual(['site']);
  });
  it('from the copy when it works', async () => {
    serve(() => file(body(DATA), { 'content-length': '1000' }));
    const res = await fetchBig(URL_, {}, COPY);
    expect(res.headers.get('content-length')).toBe('1000');
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(DATA);
    expect(calls).toEqual(['copy']);
  });
  it.each([
    ['unreachable or blocked', () => Promise.reject(new TypeError('Failed to fetch'))],
    ['an error', () => file('busy', {}, 503)],
    ['a web page (a school or hotel network’s block page)', () => file('<html>', { 'content-type': 'text/html' })],
    ['cut off', () => file(body(DATA, 350, 'break'))],
    ['ended early', () => file(body(DATA, 350), { 'content-length': '1000' })],
  ])('%s: complete from this site, and the copy is left alone after that', async (_name, copy) => {
    serve(copy);
    expect(await get()).toEqual(DATA);
    expect(calls).toEqual(['copy', 'site']);
    expect(await get()).toEqual(DATA);
    expect(calls).toEqual(['copy', 'site', 'site']);
  });
  it('a file the copy doesn’t have yet: only that one from this site', async () => {
    serve(() => file('', {}, 404));
    expect(await get()).toEqual(DATA);
    expect(mirrorInUse(COPY)).toBe(true);
  });
  it.each([
    ['before', () => new Promise<Response>(() => undefined)],
    ['during', () => file(body(DATA, 350, 'hang'))],
  ])('no answer %s the download: goes on from this site after a while', async (_name, copy) => {
    vi.useFakeTimers();
    serve(copy);
    const got = get();
    await vi.advanceTimersByTimeAsync(MIRROR_WAIT_MS + 10);
    expect(await got).toEqual(DATA);
    expect(calls).toEqual(['copy', 'site']);
  });
  it('fails only when this site fails too', async () => {
    vi.stubGlobal('fetch', () => Promise.reject(new TypeError('offline')));
    await expect(get()).rejects.toThrow('offline');
  });
  it('stopMirror says whether trying again can help', () => {
    expect([stopMirror(COPY), stopMirror(COPY)]).toEqual([true, false]);
    resetMirrorForTests();
    expect(stopMirror('')).toBe(false);
  });
});

it('the files-only site has every folder the app asks the copy for', () => {
  const folders = [...readFileSync('scripts/files-site.mjs', 'utf8').match(/FOLDERS = \[(.*)\]/)![1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
  const src = ['omr/models', 'omr/homr/manifest', 'separation/index', 'pianoSpecialist/models'].map((f) => readFileSync(`src/lib/${f}.ts`, 'utf8')).join('\n');
  const used = new Set([...src.matchAll(/['"`](models\/[a-z0-9-]+)\//g)].map((m) => m[1]));
  expect(used.size).toBeGreaterThan(5);
  for (const f of [...used, 'models/guitar', 'samples']) expect(folders).toContain(f);
  for (const f of folders) expect(existsSync(`public/${f}`)).toBe(true);
});
