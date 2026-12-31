# Architecture

Piano2Vision is a **local-first single-page app**. The browser does the heavy lifting — neural transcription, sampled-piano synthesis, rendering and video encoding — so the site can be hosted as static files on Netlify with no per-user compute cost. An optional processing server runs source separation faster: the same SCNet model also runs in the browser.

```
┌──────────────────────────── Browser ────────────────────────────┐
│  React UI (Vite, Tailwind)        zustand stores                 │
│   Home · Import · Studio · Library · Settings                   │
│                                                                  │
│  Import ─► decode (Web Audio / mediabunny) ─► 22.05 kHz mono     │
│         ─► Web Worker: piano / band / guitar models (ONNX) or    │
│            TF.js Basic Pitch (WebGL ▸ WASM ▸ CPU)                │
│         ─► note extraction ─► cleanup ─► hands ─► beats ─► key   │
│         ─► Easy / Medium / Hard arrangements ─► IndexedDB        │
│                                                                  │
│  Studio ─► PlaybackController (AudioContext clock, look-ahead)   │
│            └► PianoEngine (samples, pedal, reverb, limiter)      │
│         ─► PianoRollRenderer (canvas, reads the audio clock)     │
│         ─► Export: OfflineAudioContext + same renderer ─►        │
│            WebCodecs (mediabunny) ─► MP4/WebM in OPFS            │
└───────────────┬──────────────────────────────┬──────────────────┘
                │ static files + 1 function     │ optional, user-configured
        ┌───────▼────────┐              ┌───────▼───────────────────┐
        │    Netlify     │  token (HMAC)│ Processing server (FastAPI)│
        │  dist/, CDN    ├─────────────►│ SCNet · ffmpeg             │
        │ backend-token  │              │ Docker; local/Fly/Cloud Run│
        └────────────────┘              └───────────────────────────┘
```

## Technology choices

| Need | Choice | Why |
| --- | --- | --- |
| UI | React 19 + TypeScript + Vite + Tailwind v4 | Requested stack; fast builds; code-split pages |
| State | zustand | Tiny, selector-based; high-frequency values (playback time, pressed keys) stay **outside** React so playback never re-renders the UI |
| Transcription | **Piano models** (Fast, Normal, High accuracy) for Piano solo, the **band model** for Full song, the **guitar models** for guitar, all ONNX on onnxruntime-web; Spotify **Basic Pitch** on **TensorFlow.js** for Sensitive, Full song without the band model, and as the fallback | See TRANSCRIPTION.md for each model, its size, speed and accuracy. Basic Pitch is polyphonic, instrument-agnostic and small (≈0.9 MB). |
| Inference runtime | TF.js WebGL → WASM (SIMD) → CPU | Best available backend is picked automatically; software WebGL is detected and skipped in favour of WASM |
| Source separation | **SCNet** int8 ONNX on **onnxruntime-web** (WASM, multi-threaded when the page is cross-origin isolated); the optional server runs the same model faster | MIT-licensed weights (Demucs weights are research-only, so it was removed), trained on MUSDB18-HQ, whose songs are "educational purposes only" (a grey area, noted on the Credits page and in `public/models/scnet/README.md`); 13 MB; the vocals stem feeds the right-hand melody, the accompaniment stem has no drums or vocals |
| Piano sound | Own Web Audio sampler + **Salamander Grand V3** (5 velocity layers) and **Upright KW** | Tone.js's Sampler has no velocity layers and doesn't run in `OfflineAudioContext` exports; our engine runs identically live and offline |
| Rendering | Canvas 2D | Visible-note culling keeps it cheap; the same class renders exported frames |
| Video | **WebCodecs** via **mediabunny** (+ WASM AAC encoder fallback) | Frame-exact, faster than real time, H.264/AAC MP4 in Chrome/Edge/Safari/Firefox 130+. FFmpeg.wasm was rejected: ~30 MB download, slower, memory-hungry. MediaRecorder is kept only as a fallback. |
| MIDI files | @tonejs/midi | Robust parser/writer |
| Storage | IndexedDB (`idb`) + `localStorage` for preferences + OPFS for export temp files | No account required; large blobs (audio, model output, media) stay on device |

### Why no Supabase (yet)

Supabase was considered for accounts and cloud sync. The app is deliberately **local-first**: no sign-up, nothing uploaded, no database bill. Songs can be moved between devices with *Export → Project file*. Cloud sync can be added later without changing the data model (each `Song` is a self-contained JSON document; binary blobs are keyed by song id) — a Supabase table with Row Level Security on `owner = auth.uid()` plus a private Storage bucket per user would map directly onto the IndexedDB stores.

## Data model

```ts
Song {
  id, title, artist, duration, source, tempo{bpm, beats[], beatsPerBar, downbeatIndex, confidence}, key,
  transcription{method, estimated, params, backend, warnings, confidence},
  base: Note[]                 // cleaned full transcription
  arrangements: { easy, medium, hard: { notes: Note[], pedal: PedalRange[], edited } }
}
Note { id, midi, start, dur, vel (0..1), hand: 'L' | 'R', pin?, finger?, art?, artBase? }   // the last four: sheet editing
```

The guitar section adds one optional field, `Song.guitar` (`src/lib/guitar/types.ts`): `{ v: 1, parts: GuitarPart[], active? }`, each part with its tuning, capo, source (transcribed by the guitar model, or made from the piano notes) and notes with `string` (1 = high e) and `fret`. No IndexedDB version bump: it lives in the song record, and `getSong` and project import check only what this version reads (`src/lib/guitar/sanitize.ts`): damaged notes are dropped, duplicate ids renumbered, a pitch that disagrees with string + fret recomputed, while unknown fields, parts from a newer version (v > 1 or an unknown source kind: kept, not shown) and a newer `Song.guitar` layout pass through untouched, so they survive this version saving the song; Analyze again keeps it, a tempo set for the song moves its notes, and guitar edits are in the Studio's undo history. The Studio shows it in a third view, Guitar (`src/components/studio/guitar/`), in one of two looks (`GuitarRenderer`; the Guitar tab's Show section). The default, "Guitar neck" (`src/lib/render/guitar/neckView.ts`, three.js, no model files), is a tilted 3D neck (`neckScene.ts`) with the notes lit gold, a glow down each ringing string and the next note in a dark ring, under a slim tab; the camera follows the hand on a path worked out for the whole part (`neckPath.ts`), so a picture depends on the song time only. It shows strings and frets, never fingers (the owner's choice). "Printed tab" (`cleanTab.ts`), also used when the browser has no WebGL, is a big clean tab moving under a fixed playhead with an upright guitar on the right. What is played now is also said in words in a hidden live region. The view is loaded only for songs that have a guitar part, played through the player's voice hook (`src/lib/guitar/synth.ts`) in the part's optional `sound` (`acoustic`, `clean`, `crunch` or `distorted`; absent or unknown: clean electric), chosen on the Import page (remembered in the import prefs) and in the Guitar view's Sound tab. A song with its recording plays the recording there by default (`PlaybackController.setOriginalMix`; the switch on the stage and "What plays" in the Sound tab: Original, Just guitar, Tab notes or Both); without one the guitar sound always plays. "Just guitar" is there for songs imported as a full song: the guitar the import separated to read the notes from, kept beside the recording (`saveGuitarTrack`: the `audio` store under `<song id>:guitar`, a mono 22 kHz WAV, about 2.6 MB a minute; deleted, backed up and restored with the song). The electric sounds share one set of recordings (`src/lib/guitar/samples.ts`, `public/samples/guitar/strings/`, built by `scripts/build-guitar-strings.py`: every string and fret of a Stratocaster recorded straight from the guitar, EGFxSet, CC BY 4.0, 3 MB; phones load every second fret), and all strings play together into one amp (`amp.ts`), as on a real guitar: until December 2026 each recorded note had already gone through an amp alone, which is why chords and solos sounded like a keyboard. The amps are light copies of captured tube amps with a speaker cabinet, at most three convolvers and two wave shapers (`ampData.ts`, made by `tools/guitar-amp/`, whose README has the sources and what the copies leave out). A note plays the recording of its own string and fret; played again it takes a neighboring fret's. When the song's guitar can be heard on its own ("Just guitar", or a recording of only a guitar), the sound takes on its tone (`tone.ts`): 16 s of the tab are played silently and compared with it in seven octave bands, and the difference becomes an equalizer after the amp (`Song.guitarTone`, once per part and sound, beside the parts so undo leaves it alone; the Sound tab's "Sound like the recording" turns it off). The acoustic sound plays single notes of MuseScore_General (MIT, `scripts/build-guitar-samples.py`). Our own Karplus-Strong strings (`pluck.ts`) stand in until they load. Guitar files bring their own tab: MusicXML with `<technical>` string/fret, a TAB staff, `<staff-tuning>` and `<capo>` (`src/lib/score/musicxml.ts` keeps them on the notes, `IRNote.tab`, `IRPart.guitar`; a part written as notation and as tab counts once), and Guitar Pro .gp/.gpx/.gp5/.gp4/.gp3 read by alphaTab's file reader (`@coderline/alphatab/core`, MPL-2.0, loaded only for such a file; `src/lib/guitar/guitarPro.ts` turns its model into the same score form, so repeats, endings, jumps (D.C., D.S., D.S.S., To Coda, Coda, Fine, as alphaTab plays them) and tempo changes play as for MusicXML); `fromIR` returns them as `ParsedScore.guitar` and `src/lib/guitar/importTab.ts` makes a guitar part per fretted track (source `tab-file`, the file's strings and frets kept, a part picker in the Guitar tab), shown in the Guitar view with the file's tuning (string names from it) and capo. The Export menu's "Guitar tab (MusicXML)" (`src/lib/guitar/tabMusicXml.ts`) writes the active part as notation plus a TAB staff with string/fret, tuning and capo (times on a sixteenth / eighth-triplet grid of the song's beats). View choices: localStorage `piano2vision-guitar`. Transcription: docs/TRANSCRIPTION.md section 3e.

Sheet editing adds only optional fields (no IndexedDB version bump; older songs open and draw exactly as before): `Song.sheet` (the locked bar grid, extra bars, key / time / tempo changes), per level `marks` (dynamics, hairpins, words, slurs), `showPedal` and `pedalEdited`, and per note the fields above. `sanitizeSheetData` (`src/lib/sheet/sanitize.ts`) runs in `getSong` and project import and drops anything damaged.

IndexedDB stores: `songs`, `summaries` (fast library listing), `audio` (original file, for A/B listening), `posteriors` (8-bit quantised model output, for instant re-detection), `media` (background images/videos).

## Timing & synchronization

* The **audio clock** (`AudioContext.currentTime`) is the single source of truth. The renderer asks the player for the current song time every animation frame, so dropped frames never cause drift.
* Notes are scheduled ~200 ms ahead by a 25 ms timer ("two clocks" pattern). Speed changes, seeks and loop wrap-around re-anchor the clock at an exact context time.
* Visual time is compensated for the device's output latency **and** the engine's own 12 ms processing latency (two `DynamicsCompressorNode`s with fixed 6 ms look-ahead). The metronome and the original recording are delayed by the same 12 ms so all three line up.
* Exports are rendered offline: frame *i* is drawn at exactly *i / fps* and the audio is rendered sample-accurately, so audio/video sync is by construction (measured ≤ 10 ms, see VIDEO_EXPORT.md).

## Performance

* Transcription runs in a Web Worker in 2-second windows (batched on WebGL), with tensors disposed every batch; the UI never blocks. A 5 min 17 s recording took **39 s** on the WASM backend (4-core cloud VM, no GPU).
* Model output is stored 8-bit so detection can be re-tuned in about a second.
* The renderer binary-searches the first visible note and only draws what is on screen; React never re-renders during playback.
* Long WAV/video renders are chunked (45–60 s chunks with an 18 s pre-roll so ringing notes and reverb carry across chunk boundaries) and video is streamed to the Origin Private File System, keeping memory bounded.

## Sheet music

`src/lib/sheet/` turns an arrangement into notation in pure TypeScript (unit-tested, no DOM), with our own **MusicXML 4.0** writer as the single source of truth for the screen, the PDF and the MusicXML download:

1. **Grid** (`grid.ts`): measures and a time map from the song's beats (MIDI tempo map or tracked beats; a regular grid when there are none). A MIDI file with one constant tempo that its notes don't follow (a recorded performance with a default 120 BPM header, e.g. MAESTRO) has its beats tracked from the notes instead. On import, such a file's bars come from the barline model (`barnet/`), or, when the model counted the off-beats of syncopated music as beats, from the notes (`barnet/noteBars.ts`); notes under 25 ms in it are dropped. Estimated tempos ≥ 180 BPM use every second beat, < 45 BPM add midpoints. Music before the first downbeat becomes an implicit pickup bar.
2. **Quantize** (`quantize.ts`): each quarter picks the simplest grid that fits its onsets (Easy 8ths, Medium and Hard 16ths, or triplets only when clearly better — the same rule keeps triplets in the Medium arrangement itself), from both hands together. A quickly re-struck note moves to the next grid point instead of being dropped.
3. **Voices** (`voices.ts`): right hand → treble staff, left hand → bass staff; legato overlaps trimmed; chords; at most two voices per staff (Easy one), a held note keeping its own voice under or over moving notes; when something must stop early, the choice that cuts the least held music; small gaps closed so there are no tiny rests, never across the other voice.
4. **Rhythm, spelling, clefs** (`rhythm.ts`, `spelling.ts`, `clefs.ts`): note values with at most one dot split at beats and bar lines with ties, beams per beat, spelling on the line of fifths for the key (minor leading tone; never a double sharp or flat, E♯/B♯/F♭/C♭ only when the key has them, no two notes of a chord on one letter), accidentals per bar, clef changes only when they clearly save ledger lines, 8va / 8vb per run of extreme notes.

The Studio draws it with **OpenSheetMusicDisplay** (lazy chunk, ~360 KB gzip): in chunks of whole lines (our own line breaks), the chunk at the playback position first, yielding between chunks — a dense 3-minute Hard song shows its first line in ~40 ms and has no task over ~60 ms once the library is loaded (the first open starts the library: one ~250 ms task). Measure boxes and note positions read from OSMD drive our own cursor and tap-to-seek. Redraws of the same level (new width, zoom, edits) keep the old music on screen until the new one is complete. The **PDF** is drawn one line at a time by OSMD (our line breaks) and packed onto A4/Letter pages by svg2pdf.js into jsPDF (vector, standard fonts; titles outside Windows-1252 are drawn as an image), yielding between lines with a progress bar: a dense 3-minute Hard song takes ~3 s with no task over ~0.35 s. All of this runs under the site's CSP (no `eval`).

## Sheet music editing

The song's notes in seconds stay the only truth; the sheet is still generated from them. Editing on the sheet (`src/lib/sheet/edit.ts`, `marks.ts`; state in `src/state/sheetEdit.ts`, `sheetMarks.ts`, UI in `src/components/studio/sheet/`) works like this:

* **Grid lock.** The first sheet edit freezes the song's beat grid (`Song.sheet.grid`, `lock.ts`) in the same undo step, so bar lines never move when notes change or the beat estimator changes. All three levels use it, so it starts at the earliest first note of any level (a level without the intro gets rests there). When a note is later placed before that start (the piano roll can), the store moves the start back by whole beats (`rebase.ts`), shifting every stored position by the same amount: bar lines and seconds stay put.
* **Pins.** An edited note gets `pin = {on, off, t, d}`: its written place (divisions, 12 per quarter) and the seconds it was set at. The quantizer and voices write a pinned note exactly there while `t`/`d` still equal its start and length; moving or resizing it in the piano roll releases it. Written ends always land on the level's grid for the beat they end in. Chord tones with different pinned lengths (or a note that starts while both voices hold pinned notes) are written as a chord with the longer tones tied on (`Chord.ends`, `tieIn`/`tieOut`, expanded by `voiceItems.ts` `segments`), so no pinned note is written longer or shorter than it sounds. Note ids run through quantize and voices to the written-note index (`written.ts`), which hit-testing and the status line use.
* **Sound is baked in.** Articulations change length and loudness (the old values kept in `artBase`, restored when the last one goes); dynamics and hairpins rewrite velocities; a tempo mark re-times the notes after it (`retime.ts`) only when the song has no recording or hands video, otherwise it is a label. On bar 1, and from the Studio's Notes → Tempo for sheet music, MIDI files and the demo, the tempo instead sets the start: `scaleSongTempo` scales every time in the song (all levels, base notes, pedal, beats, length, the locked grid) by one factor up to the first re-timed mark after bar 1 (a tempo the user typed there keeps its speed; the music after it only moves), so written tempo changes and fermatas keep their proportions and a round trip is exact. `songStart` works out the starting tempo: a re-timed mark on bar 1, else the sheet's own grid when it doesn't follow the song's tempo (a played-in MIDI file, whose grid is locked before scaling so the bars stay; or a song saved before the tempo was kept with it), else the song's tempo. "Set the tempo" links (the guess strip under the header, the sheet's tempo mark, the speed menu, the tips) go through `state/tempoUi.ts`. `TempoInfo.qpm` keeps the exact starting quarter tempo and `from` / `fromText` where it came from (a metronome mark, tempo words, the PDF page's text, the default 120, or the user); `bpm` counts the meter's beat unit everywhere (MIDI files imported before this stored the file's quarter tempo there; `tempoQpm` tells them apart by the import method). Same-pitch overlaps follow what the sheet writes: the earlier note is cut, a covered one is removed.
* **One undo history** of snapshots for piano-roll, arrangement and song-level edits (the automatic pedal switch included); a change made outside it (`updateSong` with arrangements) clears it. Saves flush on page hide and when another song opens. Scores are cached for the last 6 arrangements only, so the history doesn't keep one per edit.
* **Hit-testing and redraw.** While OSMD draws a chunk, `render.ts` records notehead boxes and staff lines (touch radius 18 px). After an edit the score is rebuilt on the next frame with the old line breaks, and only chunks whose MusicXML changed are redrawn (a full redraw above 3). On a 5½-minute Hard song (28 chunks) an edit is on screen in about 100 ms (about 300 ms with the CPU slowed 4×), one chunk redrawn.
* **Exports** read the same notes and `Song.sheet`: MIDI (with key FF 59, re-timed tempo FF 51 and time FF 58 events, the last only where they fall on a bar line of the file's own bars: a played-in song or one with a pickup keeps its opening signature), WAV, video (fingering on the falling notes with Labels → Fingering), PDF and MusicXML.
* **Input.** Keys are mapped in `src/state/sheetKeys.ts` (listed in Help, **?**, and in Settings); they are off while a dialog or menu is open, and Alt+←/→ pick notes only with a selection or with the music focused (Tab reaches it). Touch never drags notes: a tap counts only if it moved under 8 px, lasted under 450 ms and nothing scrolled; a second finger cancels it and pinches the zoom; press and hold opens an action sheet. Phones get a dock (Notes / Marks / Bar) above the transport, or a side rail when held sideways; in full screen the tools come along.

## Full screen

The Studio's view (piano roll or sheet music) goes full screen with **F** or its **Full screen** button (`src/components/studio/FullscreenStage.tsx`, rules in `src/lib/fullscreen.ts`): the real Fullscreen API where the browser has it, and on iPhone (no element full screen) a fixed layer over the whole viewport. Only the view and a few overlay controls show (title, Exit, play/pause, position bar, speed); while playing they fade out after 3 s and a tap brings them back. **Esc** (or F again) leaves, and edit mode (**E**) is off in full screen for the piano roll; the sheet music keeps it, with its edit tools inside the stage. The piano roll's button sits in its top-right corner; the sheet music has its own toolbar there, so its button is in that toolbar, and in full screen the toolbar moves below the overlay's top row (`--fs-top`). The overlay's position bar seeks like the Studio's (←/→ 5 s, Shift 1 s; Alt/Cmd + arrows are left to the browser). Checked by `node tests/e2e/fullscreen.mjs [--dist DIR]` (iPhone, iPad and desktop; both views).

## Known limitations

* **Transcription is an estimate.** On solo piano it is good (note-onset F1 ≈ 0.94 on our rendered benchmark); on dense full mixes it is noticeably worse — use the *Full song* preset with "Separate vocals & drums" (in the browser or on the processing server), or edit the result. The UI labels every audio transcription as AI-estimated.
* The sustain pedal is not heard directly: the piano models work it out from where the notes end (see TRANSCRIPTION.md, note length), and other audio songs get an automatic pedal from the notes. MIDI imports keep their pedal.
* Hand assignment and the Easy/Medium arrangements are heuristics — good starting points, not engraved editions. The same goes for sheet music written from audio: bar lines depend on the estimated beat and meter, and Hard keeps the performance's timing.
* Sound from other sites: the **Computer sound** tab records another tab's sound with the browser's screen-sharing dialog (Chrome / Edge on a computer, real time; `src/lib/audio/tabAudio.ts`). Phones can't share another app's sound with a website; there a screen recording uploaded as a video does the same. The YouTube tab (embedded player, server download) was removed in 2026-11.
* Video export needs WebCodecs for the fast path; older browsers fall back to real-time WebM recording.
* Web MIDI is unavailable in Safari; the computer keyboard and on-screen keys work everywhere.
