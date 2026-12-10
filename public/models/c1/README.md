# Band cover model (ONNX, float16 weights)

Our own model for **Full song** with the band model: it listens to a whole band song (drums and singer
included) and writes a piano cover you can play: the tune on top in the right hand, the bass and chords in the
left hand. It also marks every beat and every bar line, which the app uses for the song's bar lines. Code:
`src/lib/pianoSpecialist/` (`models.ts` `COVER_MODEL`; the worker, segmenting and note post-processing are
shared with the piano models), `src/lib/transcription/pipeline.ts` (where it runs), `src/lib/music/modelCover.ts`
(the cover made from its notes) and `src/lib/music/c1Beats.ts` (its beats and bar lines).

| | |
|---|---|
| File | `band-cover.fp16.onnx` |
| Size | 6,086,775 bytes |
| SHA-256 | `a21ab9530476b2ae5564912a1c1bff4fb5e6e2bde658f114f1de0723bdb02488` |
| Numbers (weights) | ≈ 2.5 M (the same network as the band model and the Normal piano model, plus a small beat head) |
| Input | `audio` [1, 160000] float32: 10 s of 16 kHz mono |
| Outputs | `frame`, `onset`, `offset`, `velocity` [1, 1001, 88] at 100 frames/s, pitch 0 = MIDI 21 (as the piano models); `beat`, `downbeat` [1, 1001] (0..1) |
| Note thresholds | onset 0.3, offset 0.2, frame 0.3 (the band model's) |
| License | CC BY 4.0, separate from the app's AGPL code (see [LICENSE](LICENSE)); also published as [ItsCats/band-to-piano-cover](https://huggingface.co/ItsCats/band-to-piano-cover) |

## How it was made

- **Trained from scratch** (random starting weights) by the site’s owner on their own GPU, in about a night. No
  weights of any other model were used, and no non-commercial data.
- **Data**: Slakh2100-redux (CC BY 4.0) training songs, without the 20 songs the app's band tests use, and POP909
  (MIT) songs played by a band made of SoundFont instruments, without the POP909 songs the app's sheet-music
  tests use. Some songs got a synthesized singer-like voice on top (it slides into notes and wobbles like a
  singer), so the model learns to follow a singer too.
- **Answer keys**: for Slakh, the app's own Cover v2 arranger run on each song's true notes (the song's lead
  instrument as the tune); for POP909, its real piano arrangements. The beats and bar lines come from the songs'
  MIDI files (Slakh) and POP909's beat files.
- **Export**: PyTorch → ONNX (opset 17) with the weights stored as float16; checked to give the same answers as
  the trained network.

## How the app uses it

1. The whole recording, at 16 kHz, in 10 s windows (the middle halves kept), as for the piano models.
2. Its notes, with the sung tune (found separately in the separated singing) merged on top, are the song's notes.
   The piano cover is made from them (`modelCover.ts`): the hand limits, the sung tune on top of the right hand
   (the model's right-hand notes that clash with it or would cut it go), and a stretch limit that keeps each hand
   within reach across every note still held. Easy and Medium are made from that cover.
3. Its beat outputs → the song's beats and bar lines (`c1Beats.ts`: a steady beat period, a dynamic-programming
   beat tracker, then the bar phase of 4 or 3 beats with the most downbeat activation). With fewer than 8 beats
   the app's beat tracker and barline model are used instead.
4. If it cannot run, the older band model and Cover v2 make the song.

## Measurements

Measured 2026-12-10 through the real app (production build, headless Chromium, 3 WASM threads): the 20 Slakh band
test clips (Track00001–Track00020, 19 with answer keys; never trained on) and 25 test mixes of a real singer over a
band song, with both splitters. Odd-numbered songs were used for the few tuning choices; even-numbered songs only
to confirm. "Before" is the earlier band model with the Cover v2 arranger. Odd / even halves:

| | Before, Best quality | Now, Best quality | Before, Fast | Now, Fast |
|---|---|---|---|---|
| Hard: tune notes in the right hand (any octave) | 0.593 / 0.752 | 0.691 / 0.803 | 0.638 / 0.757 | 0.716 / 0.811 |
| Hard: left hand on the bass pitch class | 0.696 / 0.720 | 0.692 / 0.757 | 0.681 / 0.712 | 0.693 / 0.763 |
| Hard: pitch-class note F (80 ms) | 0.780 / 0.752 | 0.778 / 0.782 | 0.783 / 0.741 | 0.785 / 0.775 |
| Hard: right-hand strikes wider than an octave | 0.0 % / 0.0 % | 0.0 % / 0.0 % | 0.0 % / 0.1 % | 0.0 % / 0.0 % |
| Hard: left-hand strikes wider than an octave | 0.9 % / 1.3 % | 0.7 % / 1.1 % | 0.9 % / 1.2 % | 0.7 % / 1.2 % |
| Chord root | 0.793 / 0.770 | 0.794 / 0.814 | 0.793 / 0.766 | 0.798 / 0.808 |
| Downbeat F | 0.529 / 0.702 | 0.660 / 0.778 | 0.406 / 0.731 | 0.660 / 0.778 |
| Tempo right (of 10 / 10) | 9 / 6 | 9 / 8 | 9 / 6 | 9 / 8 |
| Sung mixes: Easy plays the singer (any octave) | 0.446 / 0.443 | 0.573 / 0.580 | 0.383 / 0.421 | 0.521 / 0.547 |
| Sung mixes: Easy in the singer's exact octave | 0.232 / 0.294 | 0.063 / 0.122 | 0.189 / 0.298 | 0.088 / 0.141 |
| Sung mixes: Hard plays the singer (any octave) | 0.690 / 0.702 | 0.692 / 0.707 | 0.597 / 0.645 | 0.609 / 0.649 |

The model's notes used directly as the cover (no stretch limit, no sung tune on top) had 3.7 % / 4.0 % right-hand
strikes wider than an octave and Easy followed the singer only 0.34 / 0.35 of the time; the cover step above fixes
both. The exact-octave figure fell because a low voice is played an octave up, into the right hand's register.

Time: the model step (from loading the model to the saved song) took 6.5–10.7 s per minute of audio with 3 threads.
Whole import per minute of audio, against the same test run of the earlier band model on 4 band clips and 4 sung mixes: Best quality splitter 57 → 55 s (band) and 85 → 72 s (sung), Fast splitter 14 → 13 s and 25 → 23 s. Over all 45 clips: Best quality 55 s (band) and 66 s (sung), Fast 14 s and 22 s (the sung mixes are short, so loading the models weighs more).

Scorers: the band test's cover metrics (tune, bass, note F, stretch), bars and chords, and the sung-mix scorer, as
used for the earlier band model. Details: `docs/TRANSCRIPTION.md` 3b2 and the Accuracy page.
