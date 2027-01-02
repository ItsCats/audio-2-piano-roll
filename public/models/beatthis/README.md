# Beat This! (small), for the beats and bars of piano recordings

`beatthis-small.int8.onnx` (4.8 MB, sha256 `f32a14a485f5717652a86d49512ae9496bb8314bd82aced1b7c365159232f2da`) is the checkpoint `small0` of
**Beat This!** by Francesco Foscarin, Jan Schlüter and Gerhard Widmer (Institute of Computational Perception, JKU Linz): "Beat this! Accurate
beat tracking without DBN postprocessing", ISMIR 2024, <https://arxiv.org/abs/2407.21658>, <https://github.com/CPJKU/beat_this>.
Code and weights: MIT, Copyright (c) 2024 Institute of Computational Perception, JKU Linz, Austria (see `LICENSE`).

Changed by us: converted to ONNX (opset 17) with the two outputs as probabilities, and the matrix weights quantized to int8
(`tests/accuracy/sheets/export_beatthis.py`). On 31 recordings the bar lines found are as good as with the original weights.

- Input `mel` [1, frames, 128]: 50 frames a second, log(1 + 1000 × mel magnitude) of 22.05 kHz mono sound (`src/lib/sheet/beatthis/mel.ts`).
- Output `act` [1, 2, frames]: how much each frame sounds like a beat, and like the first beat of a bar.
- Long songs go through in windows of 30 s (`chunks.ts`), as in the original.

## What the app does with it

Used for piano recordings (the Piano solo models). `decode.ts` finds the best path through the strengths and the struck notes: it may slow
down and hurry as a pianist does, and counts the same number of beats in every bar. The barline model (`../barnet`), which reads the notes,
gets a small say in where the bars start. `pairs.ts` joins bars of two into 4/4, `index.ts thirds` tells 6/8 from 2/4, and `tempo.ts` writes
the beat grid of the song. Any failure keeps the beats worked out from the notes, as before.

## Measured (2027-01-02)

73 public domain and CC0 recordings (Chopin, Bach) through the app's real import, against their real scores (`tests/accuracy/sheets`): F-score
of bar lines and beats at ±70 ms, and the share of the score's chords written at their place in the bar.

| | bar lines | beats | notes at their place |
|---|---|---|---|
| 53 pieces used to set the decoder | 29 % → 59 % | 50 % → 72 % | 13 % → 33 % |
| 20 pieces held back | 33 % → 70 % | 59 % → 79 % | 21 % → 48 % |

14 pop songs played on a piano (POP909, rendered with a SoundFont; the beats of the strengths and notes, not the whole import): bar lines
68 % → 85 % (7 for setting) and 65 % → 71 % (7 held back). The settings were chosen on the 53; the rules for pairs of bars and for 6/8 were written
after looking at all 73, so the held-back numbers may be a little high. The original model may have been trained on other performances of some of these
pieces. 57 of the 73 pieces got clearly better (10 points or more bar lines), 10 stayed about the same and 6 got worse, all Bach (Fugue No. 16: 100 % → 30 %,
its bars now start on beat 3).
