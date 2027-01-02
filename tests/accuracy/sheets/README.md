# Sheet music from recordings, against the real scores

73 public domain and CC0 piano recordings (Musopen's Chopin, Kimiko Ishizaka's Bach) with the real scores of the same pieces from the
Mutopia Project. 20 are held back (`held` in `pieces.json`): look at them only to check a finished change, never to choose one.
Everything is downloaded into a WORK folder outside the repo. The scores are for measuring only, not for training.

```
python fetch.py WORK                                   # recordings and scores (about 220 MB)
npx vite build --outDir /tmp/dist
node import.mjs WORK /tmp/dist [--out songs] [ids…]    # every recording through the real import (Piano solo, default model): about 25 s each
python truth.py WORK                                   # the score's beats and bar lines in each recording's time
node score.mjs WORK [--songs songs] [--all]            # the numbers
```

- **Bar lines**, **beats**: F-score at ±70 ms against the score's.
- **Notes at their place**: share of the score's chords our Hard sheet writes at the same place in the bar (as a part of the bar, so that
  half or double note values count as right). This is what a page looks like.

`truth.py` lines the chords of the score up with the notes of our transcription and follows the repeats the pianist plays. Pickups come from
the LilyPond source. Python needs numpy and mido.
