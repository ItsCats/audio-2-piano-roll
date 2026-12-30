/**
 * Uploads one finished video to YouTube, with its thumbnail:
 *
 *   node tools/youtube/post.mjs DIR [--privacy public|unlisted|private] [--check-login]
 *
 * DIR is what make.mjs wrote. The channel's keys come from the environment (GitHub secrets, never in the repo):
 * YOUTUBE_CLIENT_ID, YOUTUBE_CLIENT_SECRET, YOUTUBE_REFRESH_TOKEN. They can only upload (scope youtube.upload).
 * Prints the video's address. `--check-login` only tries the keys.
 */
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const API = process.env.YOUTUBE_API ?? 'https://www.googleapis.com';
const TOKEN = process.env.YOUTUBE_TOKEN_URL ?? 'https://oauth2.googleapis.com/token';
const privacy = args.includes('--privacy') ? args[args.indexOf('--privacy') + 1] : 'public';
if (!['public', 'unlisted', 'private'].includes(privacy)) throw new Error(`Unknown privacy "${privacy}"`);

const need = (n) => {
  const v = process.env[n]?.trim();
  if (!v) throw new Error(`The secret ${n} is not set (GitHub → Settings → Secrets and variables → Actions).`);
  return v;
};
/** what Google says went wrong, without anything secret */
async function fail(res, what) {
  const j = await res.json().catch(() => ({}));
  const why = typeof j.error === 'string' ? `${j.error}: ${j.error_description ?? ''}` : (j.error?.errors?.[0]?.reason ?? j.error?.message ?? '');
  throw new Error(`${what}: HTTP ${res.status} ${why}`.trim());
}

const res = await fetch(TOKEN, {
  method: 'POST',
  body: new URLSearchParams({ client_id: need('YOUTUBE_CLIENT_ID'), client_secret: need('YOUTUBE_CLIENT_SECRET'), refresh_token: need('YOUTUBE_REFRESH_TOKEN'), grant_type: 'refresh_token' }),
});
if (!res.ok) await fail(res, 'YouTube login failed');
const { access_token: token } = await res.json();
if (args.includes('--check-login')) {
  console.log('YouTube login works.');
  process.exit(0);
}

const dir = args[0];
const meta = JSON.parse(fs.readFileSync(path.join(dir, 'meta.json'), 'utf8'));
const file = path.join(dir, 'video.mp4');
const size = fs.statSync(file).size;
const auth = { Authorization: `Bearer ${token}` };

// one resumable session: a cut connection goes on where it stopped, so the video is never uploaded twice
const start = await fetch(`${API}/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status`, {
  method: 'POST',
  headers: { ...auth, 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Length': String(size), 'X-Upload-Content-Type': 'video/mp4' },
  body: JSON.stringify({
    snippet: { title: meta.title, description: meta.description, tags: meta.tags, categoryId: '10', defaultLanguage: 'en' },
    status: { privacyStatus: privacy, selfDeclaredMadeForKids: false, embeddable: true },
  }),
});
if (!start.ok) await fail(start, 'YouTube refused the video');
const session = start.headers.get('location');
const CHUNK = 16 * 1024 * 1024;
const fd = fs.openSync(file, 'r');
let at = 0;
let id = null;
for (let tries = 0; !id; ) {
  try {
    const n = Math.min(CHUNK, size - at);
    const buf = Buffer.alloc(n);
    if (n) fs.readSync(fd, buf, 0, n, at);
    const r = await fetch(session, { method: 'PUT', headers: { ...auth, 'Content-Range': n ? `bytes ${at}-${at + n - 1}/${size}` : `bytes */${size}` }, body: n ? buf : undefined });
    if (r.status === 308) {
      const got = r.headers.get('range')?.match(/-(\d+)$/);
      at = got ? +got[1] + 1 : 0;
      tries = 0;
    } else if (r.ok) id = (await r.json()).id;
    else if (r.status < 500) await fail(r, 'The upload stopped');
    else throw Object.assign(new Error(`HTTP ${r.status}`), { again: true });
  } catch (e) {
    if (!e.again && e.name !== 'TypeError') throw e;
    if (++tries > 6) throw new Error(`The upload kept failing: ${e.message}`, { cause: e });
    await new Promise((r) => setTimeout(r, (process.env.YOUTUBE_API ? 5 : 1000) * 2 ** tries));
    const q = await fetch(session, { method: 'PUT', headers: { ...auth, 'Content-Range': `bytes */${size}` } }).catch(() => null);
    if (q?.status === 308) at = q.headers.get('range') ? +q.headers.get('range').match(/-(\d+)$/)[1] + 1 : 0;
    else if (q?.ok) id = (await q.json()).id;
  }
}
console.log(`https://www.youtube.com/watch?v=${id}`);

// the video is up either way, so nothing from here on is an error (a failed run would post it again)
try {
  const jpg = await fetch(`${API}/upload/youtube/v3/thumbnails/set?videoId=${id}&uploadType=media`, { method: 'POST', headers: { ...auth, 'Content-Type': 'image/jpeg' }, body: fs.readFileSync(path.join(dir, 'thumbnail.jpg')) });
  if (!jpg.ok) await fail(jpg, 'The video is up, but the thumbnail was refused (is the channel’s phone number verified? youtube.com/verify)');
} catch (e) {
  console.log(`::warning::${e.message}`);
}
