# Barline model (ONNX)

Our own small network that finds the beats, bar lines, time signature and pickup in a **played-in MIDI
file** (one recorded on a keyboard, whose own tempo map doesn't fit its notes) and in the notes of a
song made from audio. The app runs it on
MIDI import when it would otherwise have to guess the beats (`src/lib/sheet/barnet/`), and writes the
sheet music's bars, time signature, pickup and tempo marks from it. Any failure keeps the old estimate.

| | |
|---|---|
| File | `barnet.onnx` (float32, ≈ 1.9 MB, ≈ 460 k numbers) |
| Input | `x` [1, 176, T] float32 at 50 frames/s: 88 onset rows (velocity 0..1 at the note's first frame) and 88 sounding rows (1 while the key is down or the sustain pedal holds the note, at most 8 s longer); row 0 = MIDI 21 (`features.ts`) |
| Output | `act` [1, 3, T] float32, sigmoid inside: beat, downbeat and compound (6/8-like) activations |
| Network | front convolutions 176 → 64 → 96, 11 dilated residual blocks (kernel 3, dilation 1 … 1024, ≈ 41 s of context each way), skip sum, 3 outputs |
| License | AGPL-3.0-only, like the app (see [LICENSE](LICENSE)) |

## Decoding

**Played-in MIDI files** (`played.ts`, since 2027-01) use the free-tempo bar counter that piano recordings use
(`../beatthis/bars.ts`; see [its README](../beatthis/README.md)): the model's beat and bar line strengths are moved a little first (log-odds
minus 1), then the best path for a player who slows down and hurries is found, with the same number of beats in every bar.
A bar a beat short or long keeps its bar lines, and every beat sits on its note. Rule 5 below decides whether the notes before the first bar line
are a pickup or a full bar that opens with a rest. Its settings were chosen on half of 222 real performances (ASAP) and 60 pop songs (POP909) the model
never trained on, and checked on the other half: bar lines found within 70 ms there 26% → 45% (classical) and 51% → 67% (pop).

**Everything else** (the notes of a recording, syncopated files below) uses the steady counter (`decode.ts`):

1. Beats: a Viterbi search over (beat period, position) on the beat activation, 40–210 beats per minute.
2. Meter family (bars of 3 or 6, or of 2, 4 or 8 beats): the better-scoring bar search on the downbeat
   activation at the beats, with a small nudge toward the old estimate's family.
3. Bars: a Viterbi search over (bar length 3/4/6/8, position) with bars outside the family costing more;
   bars of 6 or 8 mean the beats were 8th notes, so every second beat is kept.
4. Compound time when the compound activation at the beats averages over 0.5.
5. A pickup when the music starts more than 3/4 of a beat (and at least half a beat less than a bar)
   before the first bar line, and its first note's downbeat activation is under 0.6 times that bar
   line's (songs that open with a bar of rests otherwise read as pickups).

## How it was made

Round 1 was trained from scratch on scores from **PDMX** (Phillip Long, Zachary Novack, Taylor Berg-Kirkpatrick,
Julian McAuley, "PDMX: A Large-Scale Public Domain MusicXML Dataset for Symbolic Music Processing",
2024; dataset CC BY 4.0, Zenodo record 15571083), using only scores marked public domain or CC0 with no
license conflict, solo piano, 16–400 bars. The scores' bar lines gave the answers (beats, bar starts,
compound meter); about 3 hours of training on one GPU. Each score was played by a "humanizer" on the fly: tempo drift and jumps (some 30–60% faster or
slower, like a slow intro into a fast verse), phrase
slowdowns, fermatas, uneven timing, rolled chords, pedal, dropped and added notes. No score files are
included here.

This file is **round 2**: it started from round 1 and trained 3 more hours on the same PDMX scores
(lower learning rate), with 40% of the practice songs made to look like the notes an audio
transcription writes: missed notes (more of the soft and inner ones), ghost notes an octave or a
twelfth up, long notes chopped into repeated onsets, looser timing, squashed velocities and no pedal.
Same input, output and size as round 1.

The steady counter was tuned on the validation split and measured on the test split of the Gangqinpu
dataset (CC BY-NC-SA 4.0); none of it was used for training and none of it is in this repository.
On that test split (503 played songs), the model's own bar starts found within 70 ms: F = 0.77 (round 1: 0.76).
That was before the bars became a sheet, which has the same number of beats in every bar: one odd bar moved
every later bar line. Measured again on 2027-01-02 on all 514 songs, from the bar lines the sheet writes:

| | Old beat guess | Steady counter | Free-tempo counter (now) |
|---|---|---|---|
| Bar lines within 70 ms (F) | 0.52 | 0.62 | **0.77** |
| Time signature exactly right | 74% | 81% | **84%** |
| Pickup right | 68% | 86% | **86%** |
| Songs with 0.9 or better | 130 | 175 | **236** |
| Songs under 0.25 | 149 | 109 | **27** |

A third round (8,000 more steps on PDMX, POP909 and made-up syncopated pieces) was tried the same day and not used: better on ASAP and POP909 (bar lines
0.45 → 0.49 and 0.67 → 0.75 on the halves not tuned on), but worse on these 514 songs (0.77 → 0.74), on recordings, and on syncopated
files, where the check below stopped finding its off-beats.

On transcribed-looking versions of the 503 songs (made with fixed seeds the way
round 2's practice songs are): F = 0.70 (round 1: 0.66).

## Syncopated music: a check from the notes

Music whose left hand plays on the "and" more often than on the beat can make the model count the
off-beats as beats, so every bar line lands half a beat (or a beat and a half) early. On MIDI import,
when the model found no pickup and no compound time but the first note falls between two of its
beats, the app also finds the bars from the notes (`noteBars.ts`): bar 1 starts at the first note, the
left hand's rhythm in the first 4 bars becomes a pattern, and a search over the bars follows that
pattern (or a bass on the beats) through the song. Those bars replace the model's only when most of
the model's beats sit on their off-beat 8ths (`offBeatFix` in `index.ts`). The same import drops
notes shorter than 25 ms in a played-in file (a key brushed, not played).

## Songs made from audio

The same model also runs on the notes of a transcribed recording (`src/lib/sheet/barnet/transcribed.ts`,
rules in `audio.ts`). There the beat tracker keeps its beats unless the model hears different, stronger
ones at the same tempo; the model moves beat 1 (and with it the pickup) and picks 3 or 4 beats per bar
from its downbeat activation; where that says little, the music starts on beat 1 and is in 4, and a
file exported from a music program starts its first bar at 0 s (since 2027-01, numbers in `audio.ts`). The rules' thresholds were
re-tuned for round 2 on the transcribed-looking validation songs; on the transcribed-looking test songs
the sheet's bar lines are found within 70 ms with F = 0.58 (round 1 with its rules: 0.55; the beat
tracker alone: 0.47). A newer model with the same
input and output only needs this file replaced (and `MODEL_VERSION` in `run.ts` raised, the cache key).

