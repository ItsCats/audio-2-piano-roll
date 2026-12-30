# Lead guitar model (guitar training day 18): plan

Status (2026-12-30): the training code arrived and the day 18 kit is built from it. Day 17 had already run (nothing new
passed), so this is day 18. One change to the plan below: instead of a new "lead" output inside the model, day 18 trains
a **second model** for "Lead guitar", with the existing trainer unchanged. The present model stays for "All guitars" and
for guitar alone, so it cannot get worse. Switching on the site then runs the other model on the separated song.

## Why
People upload solos and rock songs, so the guitar is nearly always inside a band. Measured 2026-12-29 with the live
High accuracy model on 8 real electric solos (EGSet12, CC BY 4.0, never trained on; first 20 s of each), alone and in
front of two bands played from a soundfont (MuseScore_General) in the solo's key and tempo, note starts within 50 ms:

| | notes F1 | solo's notes found | written notes that are right | notes + string/fret F1 |
|---|---|---|---|---|
| guitar alone | 0.913 | 93% | 90% | 0.770 |
| pop band (drums, bass, electric piano, strings), site's separation | 0.671 | 87% | 55% | 0.475 |
| rock band (drums, bass, rhythm guitar, organ), site's separation | 0.539 | 80% | 41% | 0.398 |

Where the written notes come from: pop 55% the solo, 28% electric piano, 10% strings; rock 41% the solo, **50% the rhythm
guitar**. So the solo is mostly heard; the other instruments are written down with it.

Tried without training, not good enough:
- the guitar stem of htdemucs_6s instead of SCNet's "other": pop 0.685 (about the same), rock 0.232 (it loses the solo);
- keeping only notes that also sound in that guitar stem, or only surer notes: no gain with settings picked on other songs;
- picking strings by hand movement (Viterbi over the model's choice): string+fret right 505 -> 515 of 620 notes. Small;
  can be added on its own.

Limits: 8 solos, 20 s each, synthetic bands, solo a little louder than the band. Real songs may differ.

## What to train
Start from the live High model (d2_swa). Day 16 used 15% full-song-like clips with a band of simple synthesized waves.
- **Harder, more real bands** in 40-50% of the clips: soundfont bands (several soundfonts) with electric piano, piano,
  organ, strings, synths and one or two rhythm guitars, from real song MIDI, through SCNet as on the site.
- **A new "lead" output**: for each string and frame, is this the lead guitar? Rhythm guitar notes are still notes, but
  marked as not lead; keyboards and strings are never notes.
- On the site: "Lead guitar" or "All guitars" for full songs, switchable after the import without running it again.
- A control arm: the same extra training with day 16's clips, so a gain is known to come from the new bands.

## Rule for shipping (written before training)
On held-out bands and soundfonts and Guitar-TECHS player 3 (never trained on), plus the table above:
- notes F1 of the lead in bands better than the live model, the 95% range above 0, in both band kinds;
- guitar alone: notes and string+fret not more than 0.010 lower.

EGSet12, GuitarSet players 04/05, Guitar-TECHS player 3 and the owner's recordings are never trained on.
