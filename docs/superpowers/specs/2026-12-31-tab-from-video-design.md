# Read the tab off a guitar video: plan

Goal: the owner wants 90% of a real solo's notes right. Listening gives about 6 in 10 on a solo inside a band. Many guitar
videos show their tab, so its numbers can be read instead of guessed. (2026-12-31, asked for by the owner, who pointed out that
styles and tunings differ a lot.)

## What has to work
Test videos the owner sent (local only, never in the repo): a white page with notation over the tab, chords and muted x, no
steady line; a dark see-through tab with a sweeping line, H / P / slides; a tab scrolling under a fixed line with bold numbers.
Also: 4 to 8 strings, light on dark and dark on light, tab anywhere in the picture, other tunings and capos.

## Steps
1. **Find** the tab: groups of 4-8 thin, evenly spaced horizontal lines, by local contrast (so any colors), agreed on by frames
   from the whole video.
2. **Follow** it: a still page (with or without a sweeping line) or scrolling. Pages become one clean picture each (the middle
   value over time removes the line and what moves behind a see-through tab); a scrolling tab becomes one long strip.
3. **Read** the numbers: the strip is scaled so the strings are always the same distance apart; a small network of our own reads
   each string (0-24, x, nothing). It learns only from tabs we draw ourselves: many open fonts, colors, sizes, line styles,
   backgrounds, video compression, slurs, stems and letters in the way. No scraped tabs, no videos.
4. **Time** the notes: the sweeping or fixed line where there is one; otherwise the page's time window and the notes' order,
   lined up with the sound. Always moved to the nearest heard note start.
5. **Tuning**: not read but heard: the tunings and capos the site knows are tried on the notes, and the one that fits the sound
   wins. The user can change it.
6. Then: hammer-ons, pull-offs, slides, bends, vibrato from the marks; notes the tab does not cover stay the guitar model's.

## Checks before it goes on the site
- the second solo: 111 notes read by eye (strings, frets, times) before this was built;
- the other two videos: numbers checked by eye;
- drawn test videos in styles, fonts and tunings the network never practiced on;
- a video without a tab must say so and use the sound as today.

Everything runs in the browser; the video stays on the device.


## Result (2026-12-31)
Built as planned (`src/lib/guitar/video/`, docs/TRANSCRIPTION.md 3f). What changed on the way:
- the sound decides more than planned: the tuning, how pages belong together (a repeated riff and a page that repeats the end of
  the last one look the same), whether a line on the picture is really the playing line, and which of two numbers a blurry one is;
- the gap between the picture and the sound wanders by up to half a second, so it is followed from note to note;
- 22 new drawn videos, scored once at the end: 98% found, 97% right, 22 of 22 tunings. The second solo: 110 of 110 strings and frets
  (the 111th entry of the hand-read list is a muted string, which is left out).

Then the marks (step 6): a second network finds bows, slide lines, bends, waves and letters, plain rules give them to the notes
(`video/marks.ts`), and every note of the tab is measured in the recording (`video/sound.ts`). They are drawn in both tab views,
played by the guitar sound, can be changed on a note's card, and go in and out with tab files. What the practice drawings
had to learn on the way: names and titles over the tab, sheet music with beams, bends whose arrows touch.

Not done yet: tabs that scroll up or down, rhythm signs, palm mutes and harmonics.
