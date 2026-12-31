# Guitar tab models (ONNX, int8 weights)

Piano2Vision's guitar transcription: given a recording of a guitar, these models say for every 11.6 ms
frame which fret each of the six strings plays (or that it is silent), and where notes start. The app
turns that into notes with string and fret (`src/lib/guitar/transcribe/`). They run in the browser with
ONNX Runtime Web (WebAssembly), only when you import a song with the Guitar option.

**License: CC BY-NC-SA 4.0 (non-commercial, share alike), separate from the site's AGPL code. See
[LICENSE](LICENSE) for the attribution and the training data.**

| | |
|---|---|
| Architecture | [Guitab](https://github.com/DanieleMorotti/guitab) (Daniele Morotti; MIT code): CQT front end, convolution + transformer, a tab head (per string: silent or a fret: 0..19, or 0..23 in models with C = 25) and an onset head |
| Weights | fine-tuned by the Piano2Vision contributors from Guitab's published weights ([huggingface.co/danmor/guitab](https://huggingface.co/danmor/guitab), CC BY-NC-SA 4.0) |
| Input | `x` [1, 432, 288] float32: 5 s of Guitab's log-CQT feature (22.05 kHz, hop 256, 36 bins per octave from E1, 0..1) |
| Outputs | `tab` [1, 432, 6, C] probabilities (C = 21: silent + frets 0..19; later models may have C = 25), `onset` [1, 432, 6] probabilities; string order low E … high e. Models with the pitch-axis branch also give `pitch_onset` and `pitch_frame` [1, 432, 48] (index k = MIDI 40 + k), used only by the pitch rescue (`rescue.ts`) |
| Note extraction | Guitab's `extract_notes` with its DEFAULT_PARAMS; each model's own settings (e.g. `onset`) are in `src/lib/guitar/transcribe/manifest.json` |
| Files | `<id>.part1.bin`, `<id>.part2.bin`, …: one ONNX file split into pieces of at most 9.5 MB (Netlify recommends at most 10 MB per file). `cat <id>.part*.bin > <id>.onnx` restores it; the worker joins the pieces, checks the sha256 and keeps the file in the browser's Cache API |

## Shipped models

| Id | Used for | Size | SHA-256 (joined) | Notes |
|---|---|---|---|---|
| `guitar-normal` | "Normal" | 5,816,566 bytes (1 piece) | `ae9c83665ca06bd72a15d6b766940fc63477cb81845d5b338e8271015e05d66b` | Guitab "small" size with a 24-fret head (25 classes), taught by the High accuracy model (day 12); note threshold `onset` 0.55; note lengths with Guitab's default `frame` 0.6, `legato` 8, `reattack` 0.75, kept on purpose (tuned ones found fewer notes with the small model on real songs) |
| `guitar-high` | "High accuracy" | 23,392,598 bytes (3 pieces) | `018fa9b1bee9b41c11bbde0dcdada407be8538969d61b15328238152bb81264b` | Guitab "mid" size with a 24-fret head (25 classes: silent + frets 0..23), trained further with generated "drone lead" clips (high lead notes over ringing open strings), then with a pitch-axis branch (a part that listens one semitone at a time) and higher harmonics (day 12), then on day 16 ("d2_swa", arm 2) with 15% full-song-like clips: training recordings behind a synthesized band, through the SCNet separation the website uses for "Full song"; `onset` 0.6 (its best note threshold with the website's loudness leveling and rescue), Guitab's default note lengths (`frame` 0.6, `legato` 8, `reattack` 0.75), and the pitch rescue re-tuned for it on day 16 (`rescue` in the manifest) |
| `guitar-song` | "High accuracy" on a full song | 23,392,598 bytes (3 pieces) | `515dd80b53cf520d83ccd6881bc96bc370bf1785c74688bd5c100288e1483cfa` | every weight half `guitar-high` and half a model trained further from it on days 18 and 19 with 45% clips behind real bands (`NOTICE-day19.txt`): writes fewer notes of the other instruments, hears a guitar on its own a little less well, so "Guitar only" keeps `guitar-high`; `onset` 0.55, the rest as `guitar-high`. In its final test (40 recordings no model was made, chosen or scored with, behind 160 bands, the site's separation): notes F1 0.544 against 0.495 for `guitar-high`, right notes 45% against 40%, found 68% against 66%, string+fret F1 0.450 against 0.403 (`docs/superpowers/specs/2026-12-29-lead-guitar-model-design.md`) |

All: 25 classes per string (silent + frets 0..23), int8 weights
(decoded notes 98% identical to the full-precision version on check clips). The settings were chosen on check sets, never on test songs. `GUITAR_MODEL_SLOTS` in
`src/lib/guitar/transcribe/slots.ts` says which file each option uses (`GUITAR_SONG_MODELS`: for a full song).

The training notices that must stay with the weights are next to them: `NOTICE-gen.txt`, `NOTICE-gen10.txt` and
`NOTICE-day11.txt` (generated clips made from EGFxSet and EG-IPT notes; the High accuracy model's "drone lead" clips
are described in `NOTICE-day11.txt`), `NOTICE-guitar-techs.txt` (Guitar-TECHS), `NOTICE-captures.txt` (the amp
captures and cabinet impulse responses used to process training audio; none of them is contained in the weights),
`NOTICE-day12.txt` / `NOTICE-day13.txt` (the Oslo recordings, used only as a check, and training days 12-13), and
`NOTICE-day14.txt` / `NOTICE-day15.txt` / `NOTICE-day16.txt` (the SCNet separation model and the synthesized band behind
the day-16 model's full-song-like training clips) and `NOTICE-day19.txt` (the real bands behind the full-song model's clips).

## The tab reader's networks

`tab-digits.onnx` and `tab-marks.onnx` (float weights) are not guitar models and not under the license above: they read the
fret numbers, and the bows, slides, bends, waves and letters around them, of a tab shown in a video (`src/lib/guitar/video/`,
docs/TRANSCRIPTION.md 3f). They are our own, trained only on tabs we drew ourselves (`tools/tab-reader`), and have the same
license as the site's code (AGPL-3.0).

## Adding or replacing a model

```bash
node scripts/package-guitar-model.mjs guitar-normal path/to/guitar-normal.int8.onnx   # reads path/to/guitar-normal.int8.json too
node scripts/package-guitar-model.mjs guitar-high   path/to/guitar-high.int8.onnx
# a new id instead (e.g. guitar-high-v2): point the option at it, one line in src/lib/guitar/transcribe/slots.ts:
#   export const GUITAR_MODEL_SLOTS = { normal: 'guitar-normal', high: 'guitar-high-v2' };
node scripts/package-guitar-model.mjs --remove guitar-high
```

Replacing a file under the same id is safe too: the browser asks for it with `?v=<sha256 prefix>`, so the new
file is fetched and the old cached copy is dropped.

The `.json` next to a model may hold Guitab's decoding settings (`onset`, `frame`, `legato`, `reattack`,
…) and `frets` / `tab_classes`; missing ones mean 20 frets / 21 classes and Guitab's defaults. After a
change, write the parity reference again (`tests/guitar/makeRef.run.ts`) so `tests/unit/guitarParity.test.ts`
checks the new model, and update this table.
