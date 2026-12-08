# Piano2Vision

Turn songs, recordings, videos, MIDI files and sheet music into an interactive **falling-note piano roll** — with a real sampled grand piano, Easy / Medium / Hard arrangements, note editing, practice tools with MIDI-keyboard scoring, and **1080p60 video export**.

Everything runs in the browser. Audio is transcribed on the user's device by a neural network; songs are stored locally. An optional self-hosted processing server adds faster source separation (separation also runs in the browser).

---

## Features

| Area | What you get |
| --- | --- |
| **Import** | MP3, WAV, M4A/AAC, MP4/MOV/WebM/MKV (audio track), FLAC, OGG/Opus, MIDI; sheet music (MusicXML `.musicxml`/`.xml`/`.mxl`, MuseScore 3–5 `.mscz`/`.mscx`, repeats played out in order); **PDFs and photos of printed music**: pick the PDF pages or take / choose photos (one per page, a corner screen to frame each page), read on the device by one of two readers — the **Accurate reader** (homr, about 98% of notes right on clean pages, 66 MB downloaded once, about 10–30 seconds per page on a computer; the default on computers) or the **Quick reader** (Sheet Music Transformer, Beta, about 88%, 24 MB, needs less memory; the default on phones and low-memory devices); the pick is remembered, and the Studio shows tips for checking the notes; the readers read notes, not tempo marks, so the tempo is found in a typeset PDF's text, typed on the import screen, or set later in Studio → Notes → Tempo, which re-times the whole song (every level, the sheet, practice and exports; Undo puts it back); microphone recording; **Computer sound**: record a song playing in another tab (Chrome / Edge on a computer; on iPhone, a screen recording uploaded as a video does the same) |
| **Transcription** | Spotify's Basic Pitch model (polyphonic) running in a Web Worker on WebGL/WASM, with a piano-tuned note-extraction pipeline (register curve for the top/bottom octaves, chopped-note join), beat tracking, key detection and hand assignment. **Separate vocals & drums** (SCNet, in the browser, on by default for "Full song") puts the singer's melody on the right hand and transcribes the accompaniment without drums; with the band model a **Splitter** picks **Fast** (Spleeter 2-stem: the singing only, a few seconds per minute of song and about 0.7 GB; the default on phones) or **Best quality** (SCNet; the default on computers). **The band model** (on by default for "Full song"; our Normal piano model trained further on 1,269 Slakh2100 band songs, 6.1 MB, about as fast as Normal) turns the accompaniment's guitars, bass, keys and strings into piano notes under the sung tune, with a softer left hand: about 65 % of the notes right on the band test songs, against 43 % for the older Full song method (which stays available by unticking it). Re-tune detection afterwards without re-running the model. For solo piano, an optional second model, **Solo piano – high accuracy (slower)** (ByteDance's piano transcription model, ONNX in the browser): far more accurate notes, note lengths and velocities on piano recordings, but a ≈ 41 MB one-time download, about 5× slower (≈ 38 s per audio minute with 3 threads, ≈ 97 s single-threaded) and ≈ 0.7 GB more memory. On its own it is for solo piano; for instrumental band songs it can be **added to "Full song"** (opt-in, in-browser separation, desktops): it then listens to the separated instruments and adds the keyboard parts and in-between notes it hears best, keeping the Full song melody line and bass (band test track: keyboard part found 24 → 36 %, Hard lead notes 64 → 70 %; about 40–60 s more per audio minute). For songs with singing on top of piano, **Remove singing and drums** under "Piano solo" (opt-in, either model) separates the song first and transcribes only the rest (SCNet's "other" stem: no vocals, drums or bass), so the singer is not turned into piano notes; guitars, synths and other instruments stay in, because the separation cannot tell them apart from the piano. Measured accuracy: in-app **Accuracy** page. |
| **Arrangements** | Easy (the sung melody — or one smooth instrument tune — on 8th notes + sustained bass), Medium (tune + chord tones, simplified left hand, never more than an octave per hand), Hard (full transcription, hands rebalanced for reach) — switch instantly, edit each independently |
| **Piano roll** | Smooth canvas renderer locked to the audio clock, 49–88 keys or fit-to-song, note speed/zoom, hand colors, glow, trails, sparks, guides, pedal lane, loop markers |
| **Sheet music** | Switch the Studio between *Piano roll* and *Sheet music*: the current level (with your edits) written out on a grand staff — readable rhythms for the level, chords, two voices, ties, key signature and accidentals, clef changes and 8va/8vb. A cursor follows playback and turns the page; tap a note or bar to jump there; zoom for phones |
| **Sheet editing** | Press **E** (or *Edit*) in the sheet view to fix the music right on the sheet: move notes up or down a step in the key, change their length, move them earlier or later, delete, add (double-click, or *Add* and tap), switch hands, tie and untie, add bars. Markings: fingering 1–5, staccato / accent / tenuto / marcato, slurs, dynamics (pp–fff, sf, sfz, fp) that change the loudness, crescendos and diminuendos, words, pedal, and key, time and tempo changes from any bar. Edits change the song's notes, so the piano roll, playback, MIDI, WAV, video (fingering on the falling notes too), PDF and MusicXML all follow; one Undo history covers everything. Keyboard shortcuts on a computer (**?** lists them), a touch dock with big buttons on phones (Notes / Marks / Bar tabs, a side rail when held sideways, press and hold for more, pinch to zoom; a swipe always scrolls). Without Edit the sheet looks and behaves as before |
| **Labels** | Letters, letters+octave, solfège, MIDI numbers or custom; sharps/flats/auto-by-key; font, size, color, position, opacity, size threshold |
| **Look** | Themes (incl. Blossom), gradients, opacity, corners, borders, shadows, falling-note glow, note brightness, keyboard themes/colors/height, flat or realistic keyboard, scene/color/image/video backgrounds with blur, brightness, contrast, overlay, fit, zoom, position |
| **Note decals** | 13 original procedural patterns (meadow, sakura, lavender, watercolor, marble, galaxy, aurora, holographic, glitter, stained glass, geometric, wood, confetti) or your own uploaded image inside every note; size, strength, color tint, moves-with-note or fixed-to-screen |
| **Effects** | Light bursts where notes hit the keys, drifting sparkle dust, colored light on the keys, outline glow, light trails, sparks — each with its own switch and intensity; all deterministic so videos match the app |
| **Sound** | Salamander Grand (5 real velocity layers, damper & pedal noises) and Upright Piano KW samples; Concert Grand / Bright Grand / Upright / Soft presets; true sustain-pedal model; convolution reverb (studio → church), chorus, tone, dynamics; limiter |
| **Practice** | Speed 0.25×–2×, A–B looping, left/right/both hands, metronome, count-in, Web MIDI + computer-keyboard input, correct / wrong / missed scoring with timing, wait-for-me mode |
| **Editing** | Select, marquee, move (time + pitch), resize, add, delete, hand assignment, velocity, transpose, quantize, snap grid, undo/redo, regenerate levels |
| **Export** | Video MP4 (H.264/AAC) or WebM (VP9/Opus), 720p/1080p/1440p, 30/60 fps, 16:9 / 9:16 / 1:1, YouTube Ready & social presets, saved presets, section/full song, speed, volume, fades; a video of your hands under the falling notes (notes land on your real keys) or in a corner, with automatic sync; your watermark/link and logo; MIDI; WAV; sheet music PDF (A4 / Letter, vector); MusicXML 4.0 (MuseScore, Sibelius, Finale); project file |
| **Library** | Local library with thumbnails, search, filters, sorting, favorites, project import/export |

## Quick start

Requirements: Node.js 20+ (22 recommended).

```bash
npm install
```

```bash
npm run dev
```

Open http://localhost:5173 and click **Play the demo**, or import a file.

Other scripts:

```bash
npm run build      # type-check + production build to dist/
```

```bash
npm test           # unit tests (vitest)
```

```bash
npm run preview    # serve the production build locally
```

## Testing

```bash
npm test             # unit tests (vitest): note extraction, timing, beats, hands, melody, difficulty, playability, MIDI, practice scoring …
```

```bash
npm run test:e2e     # browser benchmark: renders known pieces with the real piano engine, transcribes them, fails on F1 regression
```

Sheet-music readers: `npm run build && node tests/e2e/reader-choice.mjs --dist dist` checks the choice between the two readers on the production build under the netlify.toml headers (desktop: the Accurate reader by default, reading the demo's exported PDF and its first page as an image with notes F1 ≥ 0.95, then the Quick reader, picked and remembered; crash recovery that offers the Quick reader; iPhone 14: the Quick reader by default and the "may be too heavy" note; no CSP errors, cross-origin isolated). The Accurate reader (homr port): `node tests/e2e/homr.mjs` and `tests/e2e/homr-prod.mjs` (see `src/lib/omr/homr/README.md` and `public/models/homr/README.md` for its measurements). The Quick reader (Beta): `node tests/e2e/omr.mjs` engraves a made-up piece with OSMD, reads it back as a page image, a PDF and a phone-like photo, and fails below notes F1 0.8 (0.7 for the photo); the model and its measurements are described in `public/models/omr/README.md`. The user flow: `node tests/e2e/omr-ui.mjs --dist <build> --photo <photo.jpg> [--photo2 <photo.jpg>]` (desktop and iPhone 14 under the production headers: the demo exported as a PDF and read back, a photo through the corner screen with touch dragging, two photos as two pages, Cancel, a HEIC photo the browser can't open, crash recovery with Try again, the Studio / Library labels and the Accuracy section).

Hands video and watermark: `node tests/e2e/handcam.mjs --dist <build> [--out DIR]` (a synthetic camera video imported, set up, exported and checked frame by frame; auto-sync of a video added later) and `node tests/e2e/handcam-export.mjs` (dev server); see [docs/VIDEO_EXPORT.md](docs/VIDEO_EXPORT.md). Exporting from the Studio's dialog with the graphics on a (software) GPU: `node tests/e2e/export-ui.mjs --dist <build>`. Cancelling, closing and reopening the Export sheet (computer and iPhone, with and without WebCodecs): `node tests/e2e/export-cancel.mjs --dist <build>`.

Sheet editing: `node tests/e2e/sheet-edit.mjs --dist <build> [--only desktop,video,handcam,phone,landscape,perf]` edits the demo on the production build under the netlify.toml headers on a computer (keys, Help, MusicXML / MIDI / PDF downloads, the piano roll, reload, Undo) and on an iPhone 14 held upright and sideways (dock and rail, every button ≥ 44 px, swipe, pinch, tap, long press, Add + Undo, Select more, full screen), exports a video before and after a hand change (and one with a hands video in a corner, where a tempo mark stays a label), and times edits on a 5½-minute song (≈ 100 ms each, one line redrawn; ≈ 300 ms with the CPU slowed 4×); `tests/e2e/sheetEdit.mjs` and `tests/e2e/sheetMarks.mjs` go through every note edit and marking.

Tempo of sheet-music songs: `node tests/e2e/sheet-tempo.mjs --dist <build> [--no-read]` imports made-up scores (no tempo, a metronome mark, "Andante", 6/8, a tempo change with a fermata) on a computer and an iPhone 14 under the production headers, sets the tempo in Notes → Tempo and checks that Hard and every level, playback, the sheet, MusicXML and MIDI follow, that Undo, Half and a reload work, and reads PDFs with the Accurate reader (the tempo found in the PDF's text, typed on the import screen, or set afterwards from the Studio's notice).

Sheet music: `node tests/e2e/sheet.mjs --dist <build>` checks the sheet view, cursor, tap-to-seek, PDF/MusicXML downloads and drawing speed in Chromium under the production headers; `tests/sheet/export.mjs` + `tests/sheet/validate_musicxml.py` check the MusicXML against the official 4.0 schema and music21 (see the files for setup).

The E2E benchmark needs Chromium for Playwright (`npx playwright install chromium`). It is the regression gate on synthetic pieces (Bach BWV 846 F1 ≈ 0.94, chord/melody study ≈ 0.88, mean onset error ≈ 8–12 ms).

```bash
node tests/e2e/specialist.mjs [--maestro PIECE.wav]   # the high-accuracy piano model option end to end: F1 on a rendered excerpt (and a MAESTRO excerpt), cancel, support check
```

Accuracy on **real recordings** is measured with the harness in [`tests/accuracy/`](tests/accuracy/README.md) (real browser pipeline, full recordings; audio and references stay outside the repo). Latest results (2026-11-11), also on the in-app Accuracy page and in [docs/TRANSCRIPTION.md](docs/TRANSCRIPTION.md):

| What | Result |
| --- | --- |
| 6 MAESTRO concert performances with exact MIDI, note F1 ("Piano solo" / "Sensitive") | 0.80 / 0.82 (was 0.78 / 0.77) |
| 5 songs with a singer: Easy right hand plays the singer's note (any octave), with separation | 50 % of sung moments (was 19 %; best possible ≈ 62 %) |
| Same songs: Easy left hand on the bass note | 71 % (was 52 %) |
| Same songs, Full song with the band model, Splitter Fast (Spleeter) / Best quality (SCNet): Easy right hand on the singer's note; separation per minute of song (3 threads); band test note F1 (19 Slakh songs) | 42.5 % / 49.1 %; ≈ 3–5 s / ≈ 34–37 s; 0.649 / 0.657 |
| "High-accuracy piano model" in the browser, the 5 MAESTRO test-split pieces (whole recordings) | note F1 0.94–0.996, mean 0.976 (Basic Pitch "Piano solo" 0.62–0.92, mean 0.81, on the same pieces); note ends (onset + offset F1) 0.74–0.94, mean 0.84 (Basic Pitch 0.29); velocity correlation 0.97 (0.60); 94% of notes in fast runs found (58%), 88% of the top octave (36%). The original Python model scores 0.978 on the same pieces; the browser version gives the same notes for 99.7–100% of them. Chopin's Ballade No. 1 (0.98) is in the model's training data and is not counted. `tests/accuracy/specialist_eval.py` |
| Time per minute of audio (4-core CPU, no GPU), without / with separation | ≈ 7 s / ≈ 1 min with 3 threads, ≈ 2¼ min single-threaded (e.g. Safari); peak memory 0.4–0.9 / 1.9–2.2 GB. the high-accuracy piano model: ≈ 38 s with 3 threads (36–41 s, 11 recordings), ≈ 97 s single-threaded (e.g. Safari); peak tab 0.8–0.9 GB (≈ 0.7 GB above an idle tab) |

The piano presets were tuned on five of the six MAESTRO pieces (Liszt held out) and the vocal settings on the same five songs, whose reference pitch is AI-made (Demucs + CREPE); on phones separation is off by default and notes are detected on the processor (WASM). Details and caveats on the Accuracy page.

## Deploying to Netlify

1. Push this repository (or your fork of it) to your own GitHub repository.
2. In Netlify: **Add new site → Import an existing project → GitHub** and pick the repository. Netlify reads `netlify.toml`:
   - build command `npm run build`, publish directory `dist`, Node 22
   - SPA redirect, long-term caching for `/assets`, `/samples` and `/models`
   - security headers including a Content-Security-Policy
   - the `backend-token` function and the share-link functions in `netlify/functions/` (share links store data in Netlify Blobs; set `SHARE_IP_SALT` and `ADMIN_TOKEN`, see [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md#share-links))
3. Deploy. The site works without any environment variables (set `SHARE_IP_SALT` and `ADMIN_TOKEN` before people start sharing links).
4. *(Optional)* To use a processing server, set the variables below and redeploy.

| Variable | Where | Purpose |
| --- | --- | --- |
| `VITE_PROCESSING_URL` | Netlify build env | Default processing-server URL shown to users (public; no secrets) |
| `PROCESSING_SHARED_SECRET` | Netlify env (functions) | Secret used to mint 10-minute access tokens for the processing server. Must equal the server's `SHARED_SECRET`. |
| `EXTRA_ALLOWED_ORIGINS` | Netlify env (functions) | Extra origins (e.g. a custom domain) allowed to request tokens and make share links |
| `SHARE_IP_SALT` | Netlify env (functions) | Secret mixed into the hashed IP stored with share links and reports (spam limits, repeat infringers). Set once, keep it. See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md#share-links) |
| `ADMIN_TOKEN` | Netlify env (functions) | The owner's secret for `/api/share-admin` (review reports, remove links, block repeat infringers). 16+ characters; unset = admin off |

Never commit secrets — `.env*` files are git-ignored; `.env.example` documents them.

## Optional processing server

The browser does all transcription. The server in [`server/`](server/README.md) adds:

- **Faster source separation** — the same SCNet model the browser runs for "Separate vocals & drums" and "Remove singing and drums", on several CPU cores: it returns the vocal stem (the right-hand melody), the accompaniment without drums or vocals, and that accompaniment without the bass (the piano part "Remove singing and drums" transcribes). (Before 2.0 the server used Demucs, whose pretrained weights are research-only.)

```bash
cd server && docker build -t piano2vision-server . && docker run -p 8000:8000 -e ALLOW_ANONYMOUS=1 -e ALLOWED_ORIGINS=http://localhost:5173 piano2vision-server
```

Then enter `http://localhost:8000` in **Settings → Processing server**. See [server/README.md](server/README.md) for hosting options and costs.

## Documentation

- [Architecture & technical decisions](docs/ARCHITECTURE.md)
- [Transcription pipeline & accuracy](docs/TRANSCRIPTION.md)
- [Piano audio engine](docs/AUDIO_ENGINE.md)
- [Video export](docs/VIDEO_EXPORT.md)
- [Deployment, hosting & costs](docs/DEPLOYMENT.md)
- [Troubleshooting](docs/TROUBLESHOOTING.md)

## Project structure

```
src/
  lib/
    transcription/   Basic Pitch worker, note extraction, decoding, pipeline
    pianoSpecialist/ the high-accuracy piano model model: ONNX worker (ONNX Runtime Web) and its note post-processing
    separation/      SCNet vocals/drums and Spleeter fast-split workers (ONNX Runtime Web), stems, drum envelope
    pitch/           CREPE-tiny pitch tracker (built and measured, not wired into the import)
    music/           types, theory, beats, hands, cleanup, melody, difficulty, playability, MIDI, demo
    audio/           sample library, piano engine, effects, live player, offline render, WAV
    render/          piano-roll renderer, keyboard layout, themes, backgrounds
    export/          video export (WebCodecs/mediabunny), downloads, presets
    sheet/           sheet music: notes → measures/voices/spelling → MusicXML; OSMD view, PDF
    score/           sheet-music import: MusicXML / .mxl / MuseScore → repeats unrolled → notes, pedal, beats (importMusicXml is the entry point for PDF/photo recognition)
    omr/             sheet-music reading: readers.ts (which reader), PDF pages / photos → Quick reader: page clean-up, staff finding → Sheet Music Transformer (ONNX worker) → **kern → MusicXML; homr/: the Accurate reader (TypeScript port of homr, AGPL-3.0-only) → MusicXML; both → score/
    midiInput/       Web MIDI input and practice scoring
    storage/         IndexedDB persistence
    backend/         processing-server client
  state/             zustand stores (settings, studio, transport, import, playback)
  components/        UI kit, layout, studio panels, dialogs
  pages/             Home, Import, Studio, Library, Settings, Accuracy, Credits
public/
  samples/           piano samples (built by scripts/build-samples.py)
  models/            Basic Pitch TF.js model, SCNet and Spleeter separation (ONNX), piano specialist (ONNX, fp16 weights), CREPE-tiny (ONNX, not yet used)
netlify/functions/   backend-token
server/              optional FastAPI processing server
tests/               unit tests and the browser accuracy harness
```

## Credits & licenses

The full list (models, sounds, fonts, libraries, server components and the data used to measure accuracy) is on the in-app **Credits** page (`/credits`, source `src/lib/credits.ts`; linked from the sidebar, Settings and the Accuracy page) and, with copyright lines and license details, in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). In short:

- [Basic Pitch](https://github.com/spotify/basic-pitch) model by Spotify — Apache-2.0
- [Salamander Grand Piano V3](https://freepats.zenvoid.org/Piano/acoustic-grand-piano.html) by Alexander Holm — CC-BY 3.0
- Upright Piano KW (freepats.zenvoid.org) — CC0
- [SCNet](https://github.com/starrytong/SCNet) source-separation model by starrytong (Tong et al., ICASSP 2024) — MIT; int8 ONNX export by [audiojs](https://huggingface.co/audiojs/scnet); redistribution confirmed in [starrytong/SCNet#35](https://github.com/starrytong/SCNet/issues/35). Used in the browser and on the optional server; see [public/models/scnet/README.md](public/models/scnet/README.md)
- [Spleeter](https://github.com/deezer/spleeter) 2-stem source-separation model by Deezer Research (Hennequin et al., JOSS 2020) — MIT; int8 ONNX export by the [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) project — Apache-2.0. The "Fast" splitter; see [public/models/spleeter/README.md](public/models/spleeter/README.md)
- [CREPE](https://github.com/marl/crepe) "tiny" pitch model by Jong Wook Kim et al. — MIT; PyTorch weights from [torchcrepe](https://github.com/maxrmorrison/torchcrepe) by Max Morrison (MIT), converted to ONNX for this project. Shipped in `public/models/crepe/` (not yet run by the import); see [public/models/crepe/README.md](public/models/crepe/README.md)
- [High-resolution Piano Transcription](https://github.com/bytedance/piano_transcription) by Qiuqiang Kong, Bochen Li, Xuchen Song, Yuan Wan and Yuxuan Wang (ByteDance; IEEE/ACM TASLP 2021) — trained weights CC BY 4.0 ([Zenodo record 4034264](https://zenodo.org/records/4034264)), converted by us to ONNX with float16 weights (pedal model left out); inference code [piano_transcription_inference](https://github.com/qiuqiangkong/piano_transcription_inference) MIT, training code Apache-2.0. The optional "High-accuracy piano model" model; see [docs/TRANSCRIPTION.md](docs/TRANSCRIPTION.md#3b-piano-specialist-solo-piano--high-accuracy-slower)
- [Sheet Music Transformer](https://github.com/antoniorv6/SMT) by Antonio Ríos-Vila, Jorge Calvo-Zaragoza and Thierry Paquet (ICDAR 2024) — MIT; the authors' checkpoint `antoniorv6/smt-camera-grandstaff`, converted by us to ONNX with 8-bit weights. The Quick sheet-music reader (Beta; the default on phones) for PDFs and photos; see [public/models/omr/README.md](public/models/omr/README.md). Trained by its authors on GrandStaff / Camera-GrandStaff, built from KernScores encodings (Craig Stuart Sapp, CCARH); no training data is shipped
- [homr](https://github.com/liebharc/homr) by Christian Liebhardt and the homr contributors — **AGPL-3.0-only** (code and model weights). The Accurate sheet-music reader (the default on computers): its inference pipeline ported by us from Python to TypeScript in `src/lib/omr/homr/` (AGPL-3.0-only, see [its README](src/lib/omr/homr/README.md)), its three networks in `public/models/homr/` (segmentation with float16 weights, encoder with 8-bit weights; see [public/models/homr/README.md](public/models/homr/README.md)). Includes ported functions of OpenCV (BSD-3-Clause / Apache-2.0), Pillow's bicubic resize (MIT-CMU) and homr's page joining based on relieur (Apache-2.0). Its transformer was partly trained on Camera-PrIMuS, whose published copy is licensed for **non-commercial use only**: Piano2Vision is free and non-commercial
- [PDF.js](https://mozilla.github.io/pdf.js/) by Mozilla (pdfjs-dist 6.4.299) — Apache-2.0, with its WebAssembly decoders for scanned pages (PDFium JBIG2 BSD-3-Clause / Apache-2.0, OpenJPEG BSD-2-Clause, qcms MIT) served from `public/pdfjs/wasm/`. Its optional Node-only dependency `@napi-rs/canvas` (MIT) is installed by npm in the build but never shipped to the browser
- [ONNX Runtime](https://github.com/microsoft/onnxruntime) (onnxruntime-web in the browser, onnxruntime on the server) — MIT
- TensorFlow.js (Apache-2.0), mediabunny (MPL-2.0), @tonejs/midi (MIT), React (MIT), OpenSheetMusicDisplay (BSD-3-Clause, with VexFlow MIT), jsPDF and svg2pdf.js (MIT); server only: yt-dlp (Unlicense), FastAPI (MIT), Uvicorn (BSD-3), python-multipart (Apache-2.0), NumPy (BSD-3), FFmpeg (LGPL)

**Users are responsible for having the rights to the music they import, and for following the terms of the sites and apps they record from.** No copyrighted music is included in this repository; the songs used to measure accuracy were used privately and are not distributed.

## License

Piano2Vision
Copyright (C) 2026 Jack Anderson
The homr sheet-music reader (`src/lib/omr/homr/`, `public/models/homr/`): Copyright the homr contributors; the TypeScript port Copyright the Piano2Vision contributors, 2026.

This program is free software: you can redistribute it and/or modify it under the terms of the GNU Affero General Public License as published by the Free Software Foundation, either version 3 of the License, or (at your option) any later version — except the homr sheet-music reader (the port in `src/lib/omr/homr/` and the models in `public/models/homr/`), which is licensed under version 3 of the License only. In short: version 3 or later; the homr sheet-music reader is version 3 only (so the program as a whole can be passed on under version 3).

This program is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License along with this program (see [LICENSE](LICENSE)). If not, see <https://www.gnu.org/licenses/>.

SPDX expression: `AGPL-3.0-or-later AND AGPL-3.0-only` (in `package.json`: `(AGPL-3.0-or-later AND AGPL-3.0-only)`; each file's first line names its own license, and `src/lib/omr/homr/README.md` lists them). Source code: <https://github.com/ItsCats/audio-2-piano-roll>; a deployed build links to the exact commit it was built from (Netlify's `COMMIT_REF`, or `VITE_COMMIT`).

- Non-commercial: homr's transcription model was partly trained on Camera-PrIMuS (CC BY-NC 4.0 on its Hugging Face copy). Piano2Vision is free; adding ads, paid features or other commercial use needs that reviewed first (see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)).

- The AGPL also covers network use: if you run a modified version as a website or server, you must offer its users the source of your version (section 13). The app links to its source from the sidebar and the Credits page, and the optional server from its root response; keep those links pointing at your own source if you change the code.
- Third-party parts keep their own licenses: the AI models in `public/models/` (each folder has its own `LICENSE` and `README.md`), the piano samples in `public/samples/` (CC BY 3.0 and CC0, see [public/samples/README.md](public/samples/README.md)), and the npm packages and fonts bundled into the built site. See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

