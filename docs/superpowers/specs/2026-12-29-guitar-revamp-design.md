# Guitar section revamp

**Why.** People will drop in guitar solos they saw on Instagram or YouTube and their favorite rock songs, and want to learn
them. The goal: the best free place to turn audio into tab and into something you can play along with.

**Decided by the owner (2026-12-29).** The look is "Midnight neck" (of six prototypes): a tilted 3D neck, a camera that
follows the hand, gold notes, the next note shown early, a slim tab on top. **No fingering**: which finger to use depends on
the player. The site shows strings and frets only.

## Steps, each shown to the owner before it goes live

1. **Look and sound** (this branch)
   - Midnight neck is the Guitar view's default. The printed-style tab stays as a choice, and is used where 3D can't run.
   - Songs with a recording play the recording; the guitar sounds are a choice, and are used when there is no recording.
   - New guitar recordings: several takes per note, soft and hard, through a real amp; a real steel-string acoustic.
2. **Practice**: short sections to loop, slow start that speeds up, chord names; listening to the player later.
3. **Playable and correct**: one tap to play a phrase lower or higher on the neck; bar lines easy to fix; slides,
   hammer-ons and more bends found; Guitar Pro export.
4. **Solos out of full songs**: a guitar-only stem (test htdemucs_6s, MIT, against today's "other" stem), then retrain the tab
   model on what it gives. The owner records a test set and techniques on their electric guitar.
5. **Videos** in the new look.

## Approaches considered for the look

- *Three.js scene* (picked): real perspective, light and wood; about 150 KB more, loaded only with the Guitar view.
- *2D canvas with drawn perspective*: lighter, but the neck looks flat and a moving camera is hard to get right.
- *Pre-rendered neck images*: no free camera, large files, no other tunings or string counts.

## Rules for step 1

- Everything drawn is a function of the song time (also the camera), so seeking, pausing and a later video export match.
- Any tuning, capo and 4 to 8 strings work. Fret numbers count from the capo, like the tab.
- Tapping a note (tab or neck) still opens the fix card; dragging still moves through the song.
- The recording is only used when it is really there; otherwise the guitar sound plays, never silence.
