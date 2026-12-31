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

## Day 18 result (2026-12-30)
No candidate passed the written rule, so no model shipped. On the 42 check pieces behind real bands (notes F1 / written
notes that are right), each model at its best threshold there:

| | in bands | pop | rock | guitar alone: notes, string+fret |
|---|---|---|---|---|
| website's model (d2_swa) | 0.569 / 50% | 0.556 | 0.583 | 0.778, 0.594 |
| e1, real bands in 45% of the clips | 0.650 / 62% | 0.665 | 0.637 | 0.759, 0.564 |
| e2, 30% | 0.636 / 59% | 0.650 | 0.623 | 0.755, 0.550 |
| w1, half d2_swa, half e1 | 0.610 / 54% | 0.613 | 0.606 | 0.771, 0.583 |

Every condition about bands held for all three. All three missed the guitar-alone condition (at most 0.010 lost): e1 by
-0.019 / -0.030, w1 by -0.011 on string+fret.

## Final test of e1 (rule written 2026-12-30, before e1 was run on any of these songs)
This is a NEW rule, and it drops the guitar-alone condition that e1 missed. Reason: the site would run e1 only for a full
song with "Lead guitar" chosen; guitar alone and "All guitars" keep d2_swa, so e1's loss there reaches nobody. Because the
rule changed after a miss, it is judged on songs no Day 18 model was trained, chosen or scored on.

- Songs: the 12 solos of EGSet12 (real players, CC BY 4.0), first 30 s, each behind one pop and one rock band from Lakh
  MIDI songs that are not in Day 18's training songs, soft and loud as in Day 18's check, through the site's separation.
- One candidate, e1, at note threshold 0.8 (Day 18's choice). It is compared with d2_swa at 0.6 (the site today) and at
  0.85 (its best in bands on Day 18). Same decoding as the site.
- SHIP e1 as "Lead guitar" only if ALL hold, against BOTH d2_swa settings: notes F1 over all mixes higher with the 95%
  range (resampling the 12 solos) above 0; higher in pop and in rock separately; string+fret F1 not lower; share of the
  solo's notes found not more than 0.03 lower.
- Otherwise e1 does not ship, and a next training round follows. Guitar alone is reported, not deciding.


## Final test result (2026-12-31): e1 does not ship
12 solos x pop / rock x soft / loud = 48 mixes. Bands from Lakh MIDI songs; every song with any file version among Day 18's
training songs was left out. The site's own model file against e1's export.

| | notes F1 | pop | rock | solo's notes found | written notes right | string+fret F1 | guitar alone F1 |
|---|---|---|---|---|---|---|---|
| d2_swa at 0.6 (the site) | 0.603 | 0.621 | 0.585 | 71% | 52% | 0.437 | 0.847 |
| d2_swa at 0.85 | 0.577 | 0.598 | 0.558 | 58% | 58% | 0.413 | 0.799 |
| e1 at 0.8 | 0.594 | 0.619 | 0.571 | 54% | 66% | 0.401 | 0.790 |

e1 minus d2_swa: -0.008 [-0.092, +0.078] at 0.6, +0.017 [-0.033, +0.069] at 0.85. String+fret and notes found also miss.

A first run was thrown away: a loader made for 22 kHz files read only 13.8 s of these 48 kHz files while the answer key covered
30 s (d2_swa found 37% of the notes with no band, which cannot be right). Only the loading was changed. The verdict was the
same in both runs. Day 18's own check used 22 kHz files and was not affected.

Why (looked at afterwards, not a test): against the site's model e1 is better on 9 of the 12 solos and worse on 01, 02 and 06.
Those have many notes in chords (06: all of them), and e1 leaves them out (06: 24% found, the site's model 54%). In the Day 18
clips the band often had a second guitar playing chords that must not be written, so e1 probably learned "chords are not the
lead". A next round needs clips where the guitar in front plays chords, double stops and riffs itself, more clips than
645, a lower threshold in the search, and other songs for its final test, because EGSet12 has now been looked at.


## Day 19 result (2026-12-31)
Clips where the guitar in front also plays chords, double stops and riffs (2,087 new ones). All three candidates passed the
written checks; f1 (note threshold 0.5) gained most. Behind real bands, all check pieces: notes F1 0.608 against 0.532 for the
website's model, notes found 0.63, chord notes found 0.580 against 0.517. Guitar alone is worse (notes 0.762 against 0.778,
string+fret 0.559 against 0.594), so guitar alone keeps d2_swa.

By the rule's own words the pass means little: Day 18's e1, scored beside them, passes the same checks, and e1 failed the final
test. So f1 needs one too.

## Final test of f1 (rule written 2026-12-31, before f1 was run on any of these recordings)
f1 would read every "Full song" guitar import at High accuracy, solo or chords; "Guitar only" keeps d2_swa.

Recordings, each behind one pop and one rock band from Lakh MIDI songs that are in no training or check list, soft and loud,
through the site's separation, first 30 s (80 + 80 + 48 = 208 mixes, all of them counted):
- S: GuitarSet player 05, the 20 solos of progressions 1 and 2, each through one amp (captures no training used where there are
  any; half driven, half clean). No model was ever trained, chosen or scored on them (early tests used progression 3 only).
- C: the 20 accompaniments of the same songs, the same way.
- E: EGSet12, the 12 solos where e1 failed. Looked at when Day 19's clips were planned, not used to choose f1.

Compared: f1 at 0.5 (Day 19's choice) against d2_swa at 0.6 (the site today). The site's own decoding.
SHIP f1 only if ALL hold:
1. notes F1 over all mixes higher, the 95% range (resampling the pieces) above 0; and higher in pop and in rock;
2. notes F1 in S and in E not lower, in C at most 0.010 lower;
3. the share of the guitar's notes found at most 0.03 lower in each of S, C and E;
4. string+fret F1 over all mixes not lower;
5. it is not only a stricter setting: notes F1 over all mixes higher than d2_swa's at its best threshold on these very mixes
   (0.5, 0.6, 0.7, 0.8 or 0.85).
Otherwise f1 does not ship. e1 at 0.5 and 0.8 is reported beside it, not deciding.


## Final test result of f1 (2026-12-31): f1 does not ship
52 recordings, 208 mixes. 10 of the 11 conditions hold; one does not: in E the share of the solos' notes found is 0.052 lower
(allowed 0.03).

| | all: notes F1 / found / right / string+fret F1 | S, new solos: F1 / found | C, new accompaniments | E, EGSet12 |
|---|---|---|---|---|
| d2_swa at 0.6 (the site) | 0.621 / 68% / 57% / 0.519 | 0.682 / 86% | 0.604 / 61% | 0.603 / 71% |
| f1 at 0.5 | 0.678 / 69% / 67% / 0.583 | 0.786 / 87% | 0.663 / 63% | 0.618 / 66% |
| e1 at 0.5 (report only) | 0.666 / 66% / 67% / 0.565 | 0.778 / 87% | 0.643 / 60% | 0.615 / 65% |

f1 minus d2_swa, all mixes: notes F1 +0.057 [0.040, 0.074], string+fret +0.064 [0.039, 0.088]; d2_swa at its best threshold
here (0.7) reaches 0.624. f1 is better on all 40 new pieces and on 9 of the 12 in E. In E string+fret is 0.020 lower, and f1 is
worse there with no band at all (notes found 77% against 82%), so it is not only the band. E is the only group of real performances on
an electric guitar (S and C are an acoustic guitar's pickup through captured amps), and Day 19's new clips had none in front:
they come from SynthTab (rendered), GuitarSet and our generated riffs.

Which notes E's solos lose (looked at afterwards, not a test; share found by d2_swa at 0.6 and f1 at 0.5):

| | notes | alone | behind bands |
|---|---|---|---|
| single notes | 536 | 0.98, 0.98 | 0.84, 0.86 |
| two at once | 90 | 0.86, 0.82 | 0.81, 0.73 |
| three or more at once | 895 | 0.72, 0.64 | 0.63, 0.53 |

So solo lines did not get worse; full chords did, most of all in one piece of strummed chords (06: 390 of the 1,521 notes,
0.54 to 0.42). The first idea for Day 20 was strummed full chords; the next section shows that this would not have helped. S, C and E have now been looked
at, so its final test needs other recordings again.

## Why f1 finds less on E (2026-12-31, looked into before building a Day 20 kit)
Made-up strums (four to six strings, our string recordings, amps no training used) do not show the loss: alone f1 finds 0.856
against 0.866, behind bands 0.679 against 0.642, with more right notes (0.60 against 0.54). A lower threshold does not bring it
back either (0.4 in E: found 0.683, F1 0.601). What is common to every place where f1 finds less is a guitar on its own,
recorded for real: EGSet12 alone 0.77 against 0.82, Guitar-TECHS player 3 on its amp 0.78 against 0.82, 14 chord recordings of
players 1 and 2 on their amp 0.78 against 0.80. Training half on bands cost some of that. (Song 06's key also seems to have a
wrong note: both models write C4 where it says E4.)

So no new training: Day 19's third candidate, h1 (every weight half d2_swa, half f1; note threshold 0.55, both fixed on the
laptop before any final test), keeps most of it. Rebuilt from the two model files and scored on the same 52 recordings, it holds
all 11 conditions: notes F1 0.657 against 0.621 (+0.036 [0.027, 0.044]), found 0.691 against 0.680, right 0.625 against 0.571,
string+fret 0.564 against 0.519; in E found 0.701 against 0.714. But this was a second look at the same test, so it does not
count as passing.

## Final test of h1 (rule written 2026-12-31, before h1 was run on any of these recordings)
h1 at 0.55 would read every "Full song" guitar import at High accuracy; "Guitar only" keeps d2_swa at 0.6.

Recordings, first 30 s, each behind one pop and one rock band as before (new draws), soft and loud, through the site's separation:
- G: GuitarSet player 05, progression 3: 10 solos and 10 accompaniments, through the six unused amps as in S and C.
- T: real electric guitars on a real, miked amp: Guitar-TECHS players 1 and 2, 20 recordings spread evenly over the sorted names
  of their chords, scales, techniques and single notes, without the 14 chord recordings already scored.

SHIP h1 only if ALL hold against d2_swa at 0.6:
1. notes F1 over all mixes higher, the 95% range (resampling the recordings) above 0; and higher in pop and in rock;
2. notes F1 not lower in G and not lower in T;
3. the share of the guitar's notes found at most 0.03 lower in G and in T;
4. string+fret F1 over all mixes not lower;
5. notes F1 over all mixes higher than d2_swa's at its best threshold on these mixes (0.5, 0.6, 0.7, 0.8, 0.85).
The same guitars alone are reported, not deciding. If it fails, h1 does not ship, and these recordings are used up too.


## Final test result of h1 (2026-12-31): h1 ships for full songs
All nine conditions hold on the 40 recordings (160 mixes). The file that ships (8-bit weights; 94% of its notes are identical to
the full-precision model's) was then put through the same test by itself and holds them too; its numbers:

| | all: notes F1 / found / right / string+fret F1 | pop | rock | G, player 05 | T, real electric on a real amp |
|---|---|---|---|---|---|
| d2_swa at 0.6 (the site) | 0.495 / 66% / 40% / 0.403 | 0.552 | 0.446 | 0.616 | 0.269 |
| h1 at 0.55, 8-bit | 0.544 / 68% / 45% / 0.450 | 0.603 | 0.493 | 0.662 | 0.303 |

h1 minus d2_swa: notes F1 +0.049 [0.037, 0.060], found +0.019 [0.007, 0.029], string+fret +0.048 [0.029, 0.066]; d2_swa at its
best threshold here (0.8) reaches 0.505. Better on 37 of 40. T is low for both because those recordings are exercises with few
notes behind busy bands. Alone: G 0.891 against 0.895, T 0.906 against 0.916, so "Guitar only" keeps d2_swa.

Shipped as `guitar-song` (High accuracy + Full song). S, C, E, G and T are used up as final tests.
