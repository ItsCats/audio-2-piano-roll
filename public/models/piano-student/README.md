# Fast, Normal and band piano models (ONNX, float16 weights)

Two small piano transcription models made for Piano2Vision. They are "students" of the High accuracy piano model
(ByteDance's note model, `../piano-specialist/`): trained to copy its answers and MAESTRO's exact notes, at a
fraction of its size. The app uses them for the Piano solo choices **Normal** (the default) and **Fast**; High accuracy
is the teacher itself. Code: `src/lib/pianoSpecialist/` (`models.ts` lists all three; the worker, segmenting and
note post-processing are shared). Like the teacher, they only know solo piano.

| | Normal | Fast |
|---|---|---|
| File | `piano-normal.fp16.onnx` | `piano-fast.fp16.onnx` |
| Size | 6,083,863 bytes | 2,583,173 bytes |
| SHA-256 | `a6eba1dfe82d102cc5f659b5c38aaa67d9344cb60a1d56e7a9b7ff1610a39e48` | `4bc7459dce53ee06b87c32645854f4bf42a583ed542bdd5436722aab21917dd1` |
| Network (`tests/accuracy/piano_student_export.py`) | `l`: conv 32-48-64-96, 512 features, GRU 256 | `s`: conv 16-24-32-48, 256 features, GRU 128 |
| Numbers (weights) | ≈ 2.5 M | ≈ 0.8 M |
| Teacher, for comparison | 20 M numbers, 41 MB | |
| License | weights CC BY-NC-SA 4.0, see [LICENSE](LICENSE) | same |

## Graph

The same interface as the teacher, so nothing else in the app changes: input `audio` [1, 160000] float32 (10 s of
16 kHz mono); outputs `frame`, `onset`, `offset`, `velocity`, each [1, 1001, 88] float32 at 100 frames/s, pitch 0 =
MIDI 21. The teacher's log-mel front end (n_fft 2048, hop 160, 229 mel bins 30–8000 Hz) is inside the graph, with
the STFT basis computed in the graph and the weights stored as float16, exactly as for the teacher
(`pti_export.py`'s `to_fp16_storage`).

Layout: the teacher's (convolution blocks, a bidirectional GRU, onset refined from onset + velocity and frame from
frame + onset + offset by small GRUs), but narrower and with one shared stack instead of the teacher's four.

## How they were made

- **Data**: MAESTRO v3.0.0, **train split only** (159.7 hours). Validation pieces chose the checkpoint and the note
  thresholds; the 5 test-split pieces below were used only for the final numbers.
- **Targets**: the teacher's outputs on the same audio (frame, onset, offset, velocity) mixed with MAESTRO's exact
  MIDI. The student heard the audio after random room, phone-microphone and noise changes; the teacher heard it clean.
- **Training**: one run on an RTX 4090 laptop GPU, three sizes at once (s, m, l), 31,419 steps, 10 hours, the
  owner's machine (the kit is not in this repository). The checkpoint with the best validation score was kept for each:
  validation note F1 (clean / phone) teacher 0.963 / 0.951, `l` 0.941 / 0.932, `m` 0.932 / 0.925, `s` 0.918 / 0.907.
  The middle size was not shipped: it sits between the other two.
- **Export**: `server/.venv/bin/python tests/accuracy/piano_student_export.py student_l.fp16.safetensors l piano-normal.fp16.onnx --check AUDIO.wav`
  (and `s` → `piano-fast.fp16.onnx`): torch `torch.onnx.export`, opset 17, then float16 storage.
- **Note thresholds** (`models.ts` `SMALL_THRESHOLDS`): onset 0.3, offset 0.2, frame 0.3, picked on 12 MAESTRO
  validation pieces (first 2 minutes, clean and through a fixed "phone in a room" change). The onset threshold is
  the package default; the lower offset and higher frame thresholds end notes closer to where they stop sounding.

## Measurements (2026-12-04)

Note F1 (pitch exact, onset within 50 ms) against MAESTRO's exact MIDI on the 5 test-split pieces (Bach BWV 850,
Debussy Des pas sur la neige, Mozart K. 280/1, Chopin Nocturne Op. 15/1, Liszt Waldesrauschen), mean over pieces.

PyTorch, the Python package's own segmenting and post-processing (default thresholds), clean audio / a fixed
"phone in a room" version of it:

| | High accuracy (teacher) | Normal | Fast | Basic Pitch ("Piano solo" before) |
|---|---|---|---|---|
| clean | 97.8% | 95.8% | 93.6% | 81.3% (in the browser) |
| phone in a room | 97.1% | 95.5% | 93.4% | |

In the browser, through the app's real pipeline (`tests/accuracy/transcribe.mjs --coi --presets specialist-normal,specialist-fast`,
whole recordings, 3 WASM threads, one at a time; scored by `tests/accuracy/specialist_eval.py`), with the thresholds above.
High accuracy and Basic Pitch are the 2026-11-12 runs on the same files. F1 (onset + offset F1 in brackets):

| piece | Basic Pitch | Fast | Normal | High accuracy |
|---|---|---|---|---|
| Bach BWV 850 | 0.923 (0.37) | 0.986 (0.74) | 0.990 (0.81) | 0.996 (0.91) |
| Debussy, Des pas sur la neige | 0.895 (0.17) | 0.952 (0.56) | 0.979 (0.71) | 0.985 (0.74) |
| Mozart K. 280/1 | 0.875 (0.43) | 0.976 (0.85) | 0.984 (0.89) | 0.993 (0.94) |
| Chopin Nocturne Op. 15/1 | 0.751 (0.33) | 0.905 (0.75) | 0.938 (0.82) | 0.968 (0.88) |
| Liszt, Waldesrauschen | 0.620 (0.16) | 0.862 (0.51) | 0.899 (0.64) | 0.941 (0.75) |
| **mean of 5** | **0.813 (0.29)** | **0.936 (0.68)** | **0.958 (0.77)** | **0.976 (0.84)** |
| Chopin Ballade No. 1 (train split, not counted) | 0.750 | 0.919 | 0.943 | 0.981 |

Precision (notes written that are real) 0.966 / 0.979 for Fast / Normal; velocity correlation 0.93 / 0.94. Notes found
(pooled, 8,773 notes; Basic Pitch / Fast / Normal / High): all 67 / 88 / 92 / 96%, fast runs 58 / 84 / 89 / 94%, top
octave 36 / 74 / 78 / 88%, below C2 28 / 53 / 60 / 78% (60 notes), softest third 57 / 80 / 84 / 91%.

**Parity.** The browser gives the Python numbers (0.958 and 0.936 both ways). The ONNX files against the float32 PyTorch
students on 10 s of Mozart K. 280/1 and Liszt: max abs difference ≤ 4.8e-4 (Normal) and ≤ 8.6e-4 (Fast) on every
output, thresholded agreement ≥ 0.99997 (float16 rounding of the weights).

**Speed and memory**, headless Chromium on a shared 4-core x86 box:

| | Fast | Normal | High accuracy |
|---|---|---|---|
| model alone, 1 thread (`pti_export_browser.mjs`, 2 pieces) | 6.4–6.5 s per audio minute | 14.2–14.4 s | ≈ 94 s |
| model alone, 3 threads | 2.5–2.6 s | 5.2–5.3 s | ≈ 36 s |
| whole import, 3 threads (6 recordings) | 2.7–3.0 s | 5.4–6.0 s | 36–41 s |
| peak tab memory through the app | 0.49–0.60 GB | 0.50–0.54 GB | 0.80–0.86 GB |
| session compile | 0.2–0.5 s | 0.2–0.5 s | 0.4–0.8 s |

Not yet timed on a phone.

## Band model (`piano-band.fp16.onnx`)

The Normal model, trained further on band songs, for **Full song** (`models.ts` `BAND_MODEL`, used by
`transcription/pipeline.ts` `runBandModel`; on by default, "Use the band model" on the Import page). It turns a
band's instruments (guitars, bass, keys, strings, synths…) into piano notes; the sung tune line is still found
from the separated vocals and put on top (`bandNotes`), with the left hand played at 0.6× loudness so the tune
stands out. Same network, size, speed and memory as Normal.

| | |
|---|---|
| Size | 6,083,863 bytes |
| SHA-256 | `edeeedd78ca55e66be8a98e7c89ded452b88104302386059175cca87b2a12624` |
| Network | `l` (as Normal), ≈ 2.5 M numbers |
| Note thresholds | `SMALL_THRESHOLDS` (onset 0.3, offset 0.2, frame 0.3); the onset threshold 0.3 was the best on the check songs |
| License | CC BY-NC-SA 4.0, see [LICENSE](LICENSE) |

**How it was made** (2026-12-04, the owner's RTX 4090 laptop, 8 hours, 116,279 steps; the kit is not in this
repository):

- **Start**: the Normal model's weights.
- **Data**: Slakh2100-redux (Manilow et al. 2019, CC BY 4.0; 2,100 band songs rendered from MIDI, so every
  instrument's notes are known), Slakh's training split **without Track00001–Track00020** (the app's band test songs):
  1,269 songs, 87.6 hours. Answer key: every pitched instrument's notes (no drums or sound effects), each moved to
  the octave it really sounds in (measured on its own recording), folded onto the 88 keys. 20% of the crops were
  MAESTRO training pieces (solo piano), so it keeps what it knew. The same room / phone / noise changes as Normal.
- **Choosing**: the averaged (EMA) weights were scored every 45 minutes on 21 check songs from Slakh's validation
  split; the best (6 hours) was kept. 30 songs of Slakh's test split were scored once at the end.

**Measurements.** Note F1 (pitch exact, onset within 50 ms) against all the band's pitched notes:

| | Normal (start) | band model |
|---|---|---|
| Slakh test split, 30 songs, clean / phone | 0.565 / 0.566 | 0.690 / 0.685 |
| the app's band test songs (Track00001–Track00020, 19 scored), through the app | Full song 0.426, Full song + piano blend 0.480, Normal 0.501 | **0.654** (better than the blend on 19 of 19 songs) |
| solo piano (6 MAESTRO validation pieces) | 0.929 | 0.905 |

The ONNX file against the PyTorch weights: max abs difference ≤ 7.3e-4 on every output.

## Citation

Training data: Curtis Hawthorne et al., "Enabling Factorized Piano Music Modeling and Generation with the MAESTRO
Dataset", ICLR 2019. Teacher: Qiuqiang Kong et al., "High-resolution Piano Transcription with Pedals by Regressing
Onset and Offset Times", IEEE/ACM TASLP 2021. Band model: Ethan Manilow et al., "Cutting Music Source Separation Some
Slakh: A Dataset to Study the Impact of Training Data Quality and Quantity", IEEE WASPAA 2019. Full attribution in
[LICENSE](LICENSE).
