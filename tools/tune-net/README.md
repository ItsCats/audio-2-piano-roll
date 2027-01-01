# The tune finder

Two very small networks that say how likely each note of a piano part is the tune (`src/lib/music/tuneNet.ts`), used to
pick the tune for Easy and Medium. Trained from scratch on [POP909](https://github.com/music-x-lab/POP909-Dataset) (MIT).

1. `python tracks.py POP909 tracks.json` reads each song's three parts (the tune, a second lead, the accompaniment). Needs `mido`.
2. `node dump.mjs tracks.json DATA 0 4 skip.json` (and parts 1, 2, 3) makes the training data with the app's own
   features: six versions of each song (as it is; the tune an octave up where the accompaniment is above it; other keys;
   flatter loudness; loose timing; longer notes; missed and extra notes; nothing above the tune, with chords under it).
   `skip.json`: a list of song numbers never used. Ours holds the 239 songs the sheet-music tests use and every song
   whose number ends in 1 or 6 (the levels are measured on those).
3. `python train.py DATA net.json 45` trains for twice 45 seconds on a processor. Needs `torch`. Part 3 is only for checking.
4. `python pack.py net.json ../../src/lib/music/tuneNet.weights.ts`

Version 2027-01, note by note on part 3: 87 % of the notes it picks are the tune, it finds 93 % of the tune (F 0.90).
If the features (`tuneFeatures`) or what the second network sees (`context`, the same in `train.py`) change, train again.
