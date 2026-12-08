/**
 * /s/:id, the share page: the app page (app.html) with the song's title in <title> and in the
 * link-preview tags, so a link posted on YouTube or in a chat shows what it is. The app then shows
 * the sheet music (src/pages/Share.tsx). An unknown or removed link gets the same page with a 404.
 * If this function is not running, netlify.toml's /s/* rule serves the plain app page instead.
 */
import type { Config, Context } from '@netlify/functions';
import { KEEP_HEADERS, handleSharePage } from '../share/core';
import { blobsKV, shareStoreFor } from '../share/store';

let shell: { html: string; headers: Headers; at: number } | null = null;

/** app.html from this deploy (kept 5 minutes: it only changes with a deploy, which starts new function instances anyway) */
async function appShell(req: Request): Promise<{ html: string; headers: Headers }> {
  if (shell && Date.now() - shell.at < 300_000) return shell;
  const res = await fetch(new URL('/app.html', req.url));
  if (!res.ok) throw new Error(`app.html: ${res.status}`);
  shell = { html: await res.text(), headers: res.headers, at: Date.now() };
  return shell;
}

export default async (req: Request, context: Context): Promise<Response> => {
  let page: { html: string; headers: Headers };
  try {
    page = await appShell(req);
  } catch (e) {
    console.error(e);
    return new Response('Please reload the page.', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'Retry-After': '5' } });
  }
  try {
    return await handleSharePage(req, { kv: await blobsKV(shareStoreFor(req.url)) }, context.params?.id ?? '', page);
  } catch (e) {
    // Blobs unavailable: the plain page (the app shows the link's state itself)
    console.error(e);
    const headers: Record<string, string> = { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' };
    for (const h of KEEP_HEADERS) {
      const v = page.headers.get(h);
      if (v) headers[h] = v;
    }
    return new Response(page.html, { status: 200, headers });
  }
};

export const config: Config = { path: '/s/:id' };
