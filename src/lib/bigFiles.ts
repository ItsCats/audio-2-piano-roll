/**
 * The big files (AI models and instrument sounds) can come from a second host, to save the site's own
 * bandwidth: a copy of public/models and public/samples on Cloudflare Pages (scripts/files-site.mjs,
 * docs/DEPLOYMENT.md "Big files"). VITE_FILES_URL is its address; without it everything comes from this site.
 *
 * This site always keeps the same files. When the copy doesn't answer, has no such file, stops half-way or
 * sends something wrong, the download goes on from this site, and the page (or worker) stays with this site
 * from then on. The site's own address stays the name of a file everywhere else (Cache API keys), so models
 * already saved in a browser are not downloaded again.
 */

/** wait this long for the copy to start answering, and between two pieces of a file */
export const MIRROR_WAIT_MS = 8000;

/** The copy's address without a trailing slash; '' when there is none or it isn't a web address. */
export function filesBase(v: unknown): string {
  if (typeof v !== 'string' || !v.trim()) return '';
  try {
    const u = new URL(v.trim());
    return u.protocol === 'https:' || u.hostname === 'localhost' ? `${u.origin}${u.pathname}`.replace(/\/+$/, '') : '';
  } catch {
    return '';
  }
}

export const FILES_URL: string = filesBase(import.meta.env.VITE_FILES_URL);
/** Its host, for the Privacy page ('' when there is none). */
export const FILES_HOST: string = FILES_URL ? new URL(FILES_URL).host : '';

let stopped = false;

/** Is the copy still in use on this page (or in this worker)? */
export const mirrorInUse = (base: string = FILES_URL): boolean => !!base && !stopped;

/**
 * Stay with this site's own files from now on. Callers that check a file's sha256 call it when the check
 * fails; true: the copy was in use, so downloading once more can help.
 */
export function stopMirror(base: string = FILES_URL): boolean {
  const was = mirrorInUse(base);
  stopped = true;
  return was;
}

/** Tests. */
export function resetMirrorForTests(): void {
  stopped = false;
}

/** Where the copy has this file; null for anything but this site's models and samples. */
export function mirrorUrl(url: string, base: string = FILES_URL, here: string = location.href, root: string = import.meta.env.BASE_URL): string | null {
  if (!base) return null;
  try {
    const u = new URL(url, here);
    if (u.origin !== new URL(here).origin || !u.pathname.startsWith(root)) return null;
    const path = u.pathname.slice(root.length);
    return /^(models|samples)\//.test(path) ? `${base}/${path}${u.search}` : null;
  } catch {
    return null;
  }
}

function within<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error('The file host stopped answering')), ms)));
  return Promise.race([p, late]).finally(() => clearTimeout(timer));
}

/** fetch() for a model or sound file: from the copy when there is one, else (or when it fails) from this site. */
export async function fetchBig(url: string, init: { cache?: RequestCache } = {}, base: string = FILES_URL): Promise<Response> {
  const mirror = mirrorInUse(base) ? mirrorUrl(url, base) : null;
  if (!mirror) return fetch(url, init);
  const ctl = new AbortController();
  let res: Response;
  try {
    res = await within(fetch(mirror, { ...init, mode: 'cors', credentials: 'omit', referrerPolicy: 'origin', signal: ctl.signal }), MIRROR_WAIT_MS);
  } catch {
    ctl.abort();
    stopMirror(base);
    return fetch(url, init);
  }
  if (!res.ok || !res.body || (res.headers.get('content-type') ?? '').includes('text/html')) {
    ctl.abort();
    // a file the copy doesn't have yet (it is updated a little later than this site): only this one
    if (res.status !== 404) stopMirror(base);
    return fetch(url, init);
  }
  return new Response(continued(res, () => fetch(url, init), () => (ctl.abort(), stopMirror(base))), { status: 200, headers: res.headers });
}

/** The copy's bytes; if it stops before the end, the rest from this site. */
function continued(first: Response, again: () => Promise<Response>, onFail: () => void): ReadableStream<Uint8Array> {
  // the length is only the file's when it wasn't compressed on the way
  const length = first.headers.get('content-encoding') ? 0 : Number(first.headers.get('content-length')) || 0;
  let reader = first.body!.getReader();
  let own = false;
  let sent = 0;
  let skip = 0;
  return new ReadableStream<Uint8Array>({
    async pull(out) {
      for (;;) {
        let step: ReadableStreamReadResult<Uint8Array>;
        try {
          step = own ? await reader.read() : await within(reader.read(), MIRROR_WAIT_MS);
          if (step.done && !own && sent < length) throw new Error('The file host stopped early');
        } catch (err) {
          if (own) throw err;
          onFail();
          const res = await again();
          if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`, { cause: err });
          reader = res.body.getReader();
          own = true;
          skip = sent;
          continue;
        }
        if (step.done) return out.close();
        let part = step.value;
        if (skip) {
          const n = Math.min(skip, part.length);
          skip -= n;
          part = part.subarray(n);
        }
        if (!part.length) continue;
        sent += part.length;
        return out.enqueue(part);
      }
    },
    cancel(reason) {
      return reader.cancel(reason);
    },
  });
}
