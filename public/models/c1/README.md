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
| SHA-256 | `3d88018e268a087499b482d2e188842f0a4191bedf2d6629f1c105b0f1ccb694` |
| Version | 3 (2026-12-30); the corrected version 2 file (2026-12-30) had SHA-256 `d4853984941a35bcbea59a8f10a56b5e63befab968eb28ce0187f57c37a263ac`; the first version 2 file (2026-12-12) had SHA-256 `7144aac62146b384c5c283d6e44e7abd4ede2efa651f81ac7ed6663846995cc6`; version 1 (2026-12-10) had SHA-256 `a21ab9530476b2ae5564912a1c1bff4fb5e6e2bde658f114f1de0723bdb02488` |
| Numbers (weights) | ≈ 2.5 M (the same network as the band model and the Normal piano model, plus a small beat head) |
| Input | `audio` [1, 160000] float32: 10 s of 16 kHz mono |
| Outputs | `frame`, `onset`, `offset`, `velocity` [1, 1001, 88] at 100 frames/s, pitch 0 = MIDI 21 (as the piano models); `beat`, `downbeat` [1, 1001] (0..1) |
| Note thresholds | onset 0.3, offset 0.2, frame 0.3 (the band model's) |
| License | CC BY 4.0, separate from the app's AGPL code (see [LICENSE](LICENSE)); also published as [ItsCats/band-to-piano-cover](https://huggingface.co/ItsCats/band-to-piano-cover) |

## How it was made

Version 1:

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

Version 2:

- **Trained further from version 1** by the owner on their own GPU (about 4.6 hours, 40,853 steps; the step kept,
  22,019, was picked on check songs only). No weights of any other model, and no non-commercial data.
- **New answer keys ("Cover v3")**, made by our arranger from each training song's true notes: the tune is always the
  top note of the right hand (nothing above it, and held notes above a new tune note are let go), with fuller chords
  under it and the same hand limits as the app.
- **More data**: besides version 1's, Lakh MIDI Dataset songs (CC BY 4.0) played by SoundFont instruments, and real
  singing from VocalSet (CC BY 4.0) over band songs, so the model learns to follow a real singer. The VocalSet
  singers used for tests and checks, the source songs of the band tests, and any other MIDI file of those songs were
  left out.
- **File**: the trained network's float16 weights (`c3_E.fp16.safetensors`, SHA-256
  `2c3b859b4f3ef0dd59bba1735b71ec0db0b4684c115fe33b5dbc5bf60b39e2da`) put into version 1's ONNX graph (the same
  network; batch norms folded into the convolutions, GRU gates in ONNX order). The owner's own export of the same
  weights scored the measurements below.
- **Corrected 2026-12-30**: the first version 2 file had folded those batch norms in with eps 0.00001, while this
  network's convolution batch norms use 0.01, so its first layer was wrong and about a fifth of its note starts
  differed from the trained network's. The weights didn't change. `tools/band-cover/rebuild.py` makes the file, and
  `tests/unit/coverParity.test.ts` now compares it with the trained network itself.

Version 3 (this file):

- **Halfway between two trained networks**: every weight is 0.5 × version 2 + 0.5 × "C4 arm G" (weight interpolation,
  WiSE-FT, Wortsman et al. 2022). C4 arm G is version 2 trained further by the owner with one new kind of song: the
  tune sung by 251 people from LibriSpeech train-clean-100 (CC BY 4.0), cut into syllables and re-pitched with the
  WORLD vocoder. By itself C4 arm G missed its ship rule; the blend kept most of its gain and lost nothing measurable.
- **File**: `blend.fp16.safetensors` (SHA-256 `f5f2d9d187b8f5f54839b75198a56e3f3e5b697146e71c34fb001dbceb3577b1`) put
  into the ONNX graph with `tools/band-cover/rebuild.py`; checked against the network by `coverParity.test.ts`.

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

## Measurements of version 3 (2026-12-30)

100 clips of 150 s from Lakh MIDI songs no model trained on and never scored before, through the app's cover code (Hard,
each model with its own beats, note threshold 0.3). The rule was written before the test: nothing lost beyond 0.010
(tune on top 0.015, bar lines 0.020), at least +0.050 with new voices, recorded singers not worse. Every part held. The
owner had also picked the blend for both of two songs without knowing which version was which.

| | Version 2 | Version 3 | Difference, 95 % range |
|---|---|---|---|
| Tune notes in the right hand (any octave) | 0.891 | 0.894 | +0.003 [-0.001, +0.007] |
| Tune on top | 0.800 | 0.802 | +0.002 [-0.004, +0.008] |
| Left hand on the bass pitch class | 0.742 | 0.745 | +0.003 [-0.001, +0.007] |
| Chord root | 0.771 | 0.772 | +0.001 [-0.004, +0.006] |
| Pitch-class note F (80 ms) | 0.774 | 0.774 | -0.000 [-0.002, +0.002] |
| Chord-tone F | 0.900 | 0.902 | +0.002 [+0.001, +0.003] |
| Bar lines (beat 1 F, 70 ms) | 0.769 | 0.764 | -0.005 [-0.047, +0.035] |
| New voices singing the tune (92 songs): Easy follows them (any octave) | 0.641 | 0.733 | +0.093 [+0.078, +0.108] |
| New voices: Hard plays their tune (any octave) | 0.759 | 0.875 | +0.116 [+0.099, +0.132] |
| New voices: their tune on top (Hard) | 0.386 | 0.561 | +0.175 [+0.135, +0.213] |
| VocalSet singers: Easy follows them (pitch class) | 0.429 | 0.443 | +0.014 [+0.009, +0.018] |
| vocadito singers (25 mixes) | 0.277 | 0.300 | |

The new voices are 20 LibriSpeech readers never heard in training, re-pitched the same way as in training, so real singers
will gain less, as the two last rows show. Bar lines changed on only 10 of the 100 songs (4 better, 6 worse).

## Measurements of version 2 (2026-12-12)

Measured by the training kit through the app's own cover code (the same tune merging, hand limits, `releaseHeld` and
quarter grid as the site, Hard level, each model with its own beats and bar lines, note threshold 0.3) on a **fresh
test set**: 20 clips of 150 s from Lakh MIDI songs never trained on, never used to pick a model and never scored
before, each with a VocalSet test singer over it. The ship rule was written before training started.

| Fresh set, Hard | Version 1 | Version 2 |
|---|---|---|
| Tune on top (the tune note, nothing higher in the right hand) | 0.648 | 0.693 |
| Tune notes in the right hand (any octave) | 0.799 | 0.822 |
| Left hand on the bass pitch class | 0.696 | 0.730 |
| Chord root | 0.690 | 0.755 |
| Pitch-class note F (80 ms) | 0.745 | 0.741 |
| Bar lines (beat 1 F, 70 ms) | 0.688 | 0.740 |
| Easy's top note follows the real singer (pitch class) | 0.333 | 0.423 |
| Chord-tone F | 0.876 | 0.902 |
| Notes per second | 7.5 | 11.3 |

Not deciding, also measured: on the 20 old Slakh band test songs (odd and even halves averaged) Hard's tune on top
0.490 → 0.468, tune any octave 0.797 → 0.761, bass octave 0.701 → 0.826, notes above the tune per second 0.56 → 0.51,
chord root 0.799 → 0.814, 12.7 notes per second (was 9.9). On POP909's test songs the notes match POP909's own piano
arrangements less often (0.722 → 0.648), because version 2 learned fuller covers than those arrangements, while its
tune on top rose (0.732 → 0.764) and its wide reaches fell (0.543 → 0.208).

## Measurements of version 1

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
