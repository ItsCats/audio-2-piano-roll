# Deployment, hosting & costs

## Frontend on Netlify (required)

The web app is a static build plus a few small functions (the processing-server token and [share links](#share-links)), so it fits Netlify's free plan for personal use.

1. Create a **private** GitHub repository and push this project.
2. Netlify → *Add new site* → *Import an existing project* → GitHub → select the repo. Settings are read from `netlify.toml` (build `npm run build`, publish `dist`, Node 22, functions in `netlify/functions`).
3. Deploy. Every push to the production branch redeploys; pull requests get deploy previews.

What the CDN serves: the app (~0.8 MB gzipped for the first page; the transcription worker ≈ 0.45 MB gzipped + WASM loads on first import), piano samples (9.4 MB, loaded on first playback, cached 30 days) and the AI model (0.9 MB).

**Bandwidth**: a first-time visitor who imports and plays one song downloads roughly 12 MB; returning visitors mostly hit their browser cache.

### Cross-origin isolation (other static hosts)

In-browser separation runs multi-threaded only when the page is cross-origin isolated (SharedArrayBuffer).
`netlify.toml` sends, on every app route:

```
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: credentialless
```

* Unknown paths get no isolation headers; the app reloads the page once when moving on from one
  (`src/lib/isolation.ts`). The old `/import/youtube` address redirects to `/import?tab=computer`.
* Each route must receive exactly one copy of each header (overlapping rules can send two, which browsers
  treat as invalid). `tests/e2e/isolation.mjs app` checks every route against `netlify.toml`.
* The route list lives in `src/lib/isolation.ts` (`ISOLATED_ROUTES`) and in `netlify.toml`; keep them in sync.

On another static host, set the same headers per route. Without them everything still works, but separation
falls back to one thread (about 2–3× slower).

## Optional processing server

Needed only for faster source separation. Transcription never needs it, and the
"Separate vocals & drums" import option also runs in the browser (SCNet, about 2–3× real time single-threaded);
a server runs the same SCNet model on several cores (about 0.4–0.6× real time) and returns the same two stems:
the vocals and the accompaniment without drums.

### Security model

* The browser calls `/.netlify/functions/backend-token`, which returns a 10-minute HMAC token signed with `PROCESSING_SHARED_SECRET` (requests without an Origin header naming this site are refused).
* The server verifies the token with the same secret (`SHARED_SECRET`), restricts CORS to `ALLOWED_ORIGINS`, rate-limits jobs per IP, limits upload size and duration, validates media with ffprobe, only accepts YouTube hosts (no SSRF), and deletes job files after `JOB_TTL_SEC`.
* This keeps random sites and bots off your server; it does not make a public deployment safe from a determined user of your own site — keep the rate limit sensible.

### Where to run it

| Option | Good for | Approximate cost* |
| --- | --- | --- |
| **Your own computer** (`docker run …` or `uvicorn`) | Personal use. | Free |
| **Google Cloud Run** (CPU, scale to zero, 2–4 vCPU/4 GB, concurrency 1) | Occasional separation jobs | Pay per use; a 4-minute song ≈ 3–5 vCPU-minutes ≈ a few US cents. Free tier covers light use. |
| **Fly.io / Railway / Render** (2–4 shared vCPU, 3–4 GB RAM) | Always-on small server | ~US$10–30 per month always-on; less with auto-stop |

\* Indicative 2025–26 list prices; check the provider's current pricing.

Measured on a shared 4-core cloud VM (CPU only), SCNet int8 via onnxruntime, 20 s excerpt end to end (upload, decode,
separation, FLAC encoding): 12.1 s with 2 threads, 8.4 s with 4 threads; peak RAM ≈ 1.7 GB per job for a short song, plus roughly 50–100 MB per minute of audio (give the server 3 GB for typical songs, 4 GB for the 20-minute limit). Separation scales
linearly with song length (one 11 s segment every 9.9 s), so a 4-minute song (≈ 26 segments of 2.5–3.7 s each here) takes roughly 1–1.6 minutes on 2–4 cores.
The image no longer contains PyTorch (≈ 70 MB for onnxruntime plus the 12.9 MB model instead of ≈ 0.8 GB for torch and Demucs).

The server used Demucs before version 2.0; Demucs' pretrained weights are research-only
([facebookresearch/demucs#327](https://github.com/facebookresearch/demucs/issues/327)), SCNet's are MIT
([starrytong/SCNet#35](https://github.com/starrytong/SCNet/issues/35)).

### Deploying with Docker

```bash
cd server
```

```bash
docker build -t piano2vision-server .
```

```bash
docker run -p 8000:8000 -e SHARED_SECRET=$(openssl rand -hex 32) -e ALLOWED_ORIGINS=https://your-site.netlify.app piano2vision-server
```

The build downloads the SCNet model from a pinned Hugging Face revision and verifies its SHA-256. Build with
`--build-arg WITH_SEPARATION=0` for a YouTube-only image without onnxruntime and the model.

Then in Netlify set `PROCESSING_SHARED_SECRET` (same value) and optionally `VITE_PROCESSING_URL=https://your-server.example`, and redeploy. Users can also enter a server URL under **Settings → Processing server**. With `VITE_PROCESSING_URL` set, imports use that server by default and the Privacy page (/privacy) says so and names its host; read that page once after the deploy to check it still matches how you run the server.

### Local development with the server

```bash
cd server && python3 -m venv .venv && .venv/bin/pip install -r requirements.txt -r requirements-separation.txt
```

```bash
cd server && ALLOW_ANONYMOUS=1 ALLOWED_ORIGINS=http://localhost:5173 .venv/bin/uvicorn app.main:app --port 8000
```

`ALLOW_ANONYMOUS=1` is for local use only (there is no Netlify function in `vite dev`).

## Share links

"Share sheet music link" (Studio → Export) uploads a song's notes and sheet (no audio) and gives a short link, `/s/<id>`, that opens the sheet music for anyone. It is the only feature that stores user content on the server; the Privacy, Terms and Copyright pages describe it, so keep them in step with `netlify/share/core.ts`.

| Piece | What it does |
| --- | --- |
| `netlify/functions/share.ts` | `POST /api/share` makes a link (same-site Origin only, gzipped data ≤ 512 KB, strictly validated by `src/lib/share/format.ts`, 20 links a day per hashed IP, blocked sharers refused); `GET /api/share/<id>` reads one (cached, tagged `share-<id>`); `DELETE /api/share/<id>` with the `X-Delete-Token` header deletes one |
| `netlify/functions/share-page.ts` | `/s/<id>`: the app page with the song's title in `<title>` and the link-preview tags (`netlify.toml`'s `/s/*` rule is the fallback) |
| `netlify/functions/share-report.ts` | `POST /api/share-report`: reports and copyright notices, stored for review (10 a day per hashed IP). Nothing is removed automatically |
| `netlify/functions/share-admin.ts` | `/api/share-admin`: the owner's tools, below |
| `netlify/functions/share-cleanup.ts` | daily: deletes earlier days' counts |

Data lives in **Netlify Blobs** (store `shares`). Blobs is on by default for sites on Netlify, with nothing to set up; the store appears under *Site configuration → Blobs* (*Project configuration → Blobs*) after the first link. Locally (`vite dev`) there are no functions, so Share says it isn't available; the handlers are unit-tested with an in-memory store (`tests/unit/shareServer.test.ts`) and the page with mocked answers (`npm run test:e2e:share`).

Environment variables (*Site configuration → Environment variables*, scope *Functions*, then redeploy):

| Variable | Purpose |
| --- | --- |
| `SHARE_IP_SALT` | Secret mixed into the IP hash: `sha256(salt \| ip)`. Without it a fixed value plus the site id is used, which anyone reading the source could repeat, so set a long random value (`openssl rand -hex 32`). Changing it later makes old hashes, and blocks, stop matching. |
| `ADMIN_TOKEN` | The owner's secret for `/api/share-admin`, 16+ characters (`openssl rand -hex 24`). Unset: admin answers 404. Never put it in a `VITE_` variable or the app. |
| `SHARE_DAILY_LIMIT`, `REPORT_DAILY_LIMIT` | Optional: links (default 20) and reports (default 10) per hashed IP per day. |
| `EXTRA_ALLOWED_ORIGINS` | Also needed for a custom domain that isn't the site's main `URL`. |

### Reviewing reports and removing a link

All admin calls need `Authorization: Bearer $ADMIN_TOKEN`. In a terminal (never paste the token into a web page):

```bash
SITE=https://piano2vision.com
ADMIN_TOKEN='<your ADMIN_TOKEN>'
H="Authorization: Bearer $ADMIN_TOKEN"

# open reports and copyright notices, newest first (each has a "ref" and the link ids)
curl -s -H "$H" "$SITE/api/share-admin?view=reports&status=open"

# one link: title, created, hashed IP of the sharer, removed or not, strikes, blocked
curl -s -H "$H" "$SITE/api/share-admin?view=share&id=AbCd1234"

# remove a link after a valid copyright notice (records a strike for its sharer); the link then says
# "Removed after a copyright notice". reason "other" for spam / offensive links (no strike).
curl -s -H "$H" -H 'Content-Type: application/json' -d '{"action":"remove","id":"AbCd1234","reason":"copyright","note":"notice abc-1234"}' "$SITE/api/share-admin"

# mark the report handled ("done" or "rejected")
curl -s -H "$H" -H 'Content-Type: application/json' -d '{"action":"resolve","ref":"<ref>","status":"done"}' "$SITE/api/share-admin"

# a valid counter-notice and no lawsuit after 10-14 business days: put the link back (removes the strike)
curl -s -H "$H" -H 'Content-Type: application/json' -d '{"action":"restore","id":"AbCd1234"}' "$SITE/api/share-admin"

# repeat infringer: every link of that sharer, then block them from making new links
curl -s -H "$H" "$SITE/api/share-admin?view=sharer&ipHash=<ipHash>"
curl -s -H "$H" -H 'Content-Type: application/json' -d '{"action":"block","id":"AbCd1234","note":"3 valid notices"}' "$SITE/api/share-admin"
curl -s -H "$H" "$SITE/api/share-admin?view=blocked"
curl -s -H "$H" -H 'Content-Type: application/json' -d '{"action":"unblock","ipHash":"<ipHash>"}' "$SITE/api/share-admin"

# delete a link and its data for good, or a report you no longer need
curl -s -H "$H" -H 'Content-Type: application/json' -d '{"action":"delete","id":"AbCd1234"}' "$SITE/api/share-admin"
curl -s -H "$H" -H 'Content-Type: application/json' -d '{"action":"delete-report","ref":"<ref>"}' "$SITE/api/share-admin"
```

The process the Copyright page promises: check each notice (complete, names a real share link, plausible owner), then remove the link and email the sender; email back for anything missing. Forward a counter-notice (with the sharer's details) to the notice's sender, and restore the link 10–14 business days later unless they say they went to court. Block a sharer after repeated valid notices. The Privacy page promises that removed links' records and reports are kept no longer than 3 years: the daily cleanup function (`share-cleanup`, published deploys only) deletes removed links, repeat-infringer records, blocks, reports and notices older than that by itself. A removal or delete drops the link from Netlify's CDN at once (cache tag `share-<id>`); browsers may keep their copy up to 5 minutes.

For US safe harbor protection, register a DMCA designated agent with the U.S. Copyright Office (copyright.gov/dmca-directory) and keep the Copyright page's email (`VITE_COPYRIGHT_EMAIL`, or the contact address) the same as that registration.

## Storage

User data lives in the browser (IndexedDB): songs, arrangements, original audio and backgrounds. The one exception is share links (above), whose notes and sheet are stored in Netlify Blobs. The app requests persistent storage so the browser doesn't evict it under pressure. Users back up or move songs with *Export → Project file* and *Library → Import project*. Clearing site data deletes the library.
