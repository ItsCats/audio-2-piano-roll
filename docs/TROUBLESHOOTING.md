# Troubleshooting

### No sound
* Click Play (browsers only start audio after a user gesture). Check the volume slider and the system output device.
* While samples download the transport shows a note icon with a percentage; playback starts when the first set is ready.
* iPhone/iPad: the hardware silent switch mutes Web Audio — turn it off.

### "Could not decode this file"
The browser lacks a decoder for that codec (e.g. ALAC, WMA, some AVI). Convert to MP3/WAV/M4A, or use a processing server (it decodes anything ffmpeg can).

### Transcription is slow
The worker uses WebGL when a hardware GPU is available, otherwise WASM (SIMD), otherwise plain CPU (much slower; a warning is shown). Close other heavy tabs; keep the tab visible. Typical on WASM: about 7 s per minute of audio; with *Separate vocals & drums* about 1 minute per minute (≈ 2 min per minute in browsers without cross-origin isolation, e.g. Safari).

### Too many / too few notes
* Studio → **Notes** tab → *Analyze again*: try another piano model (Piano solo) or the band model (Full song). The piano models and the band model keep no data to re-tune from, so *Re-detect notes* is shown only for songs made with the basic model (Sensitive, or Full song with the band model off). There, *Re-detect notes*: raise *Note onset sensitivity* for missed notes, lower it for false ones; increase *Merge ringing re-detections* if sustained notes are broken into repeats; enable *Follow sustained melodies* for vocals.
* For songs with a singer use the *Full song* preset with *Separate vocals & drums* on (the right hand then follows the singer); a processing server makes the separation faster.
* Blend in the original recording (Sound tab → *Original recording*) to hear what's wrong, then fix notes in Edit mode.

### Tempo / beat grid is wrong
* **Sheet music, MIDI files, the demo** (songs that follow a written tempo): Studio → Notes → *Tempo*: pick the beat (♩, ♩., 𝅗𝅥, ♪), type the tempo printed on your page (or use −/+, *Half*, *Double*) and press *Set tempo*. The whole song is re-timed: every level (Hard too), the sheet music, practice and every export; edits, fingering and markings stay, the piece's tempo changes and fermatas keep their proportions, a tempo you set later on the sheet keeps its speed, and Undo puts it back. The line above the field says where the tempo came from. When the tempo is a guess, the strip under the Studio header has a *Set tempo* link; tapping the tempo mark on the sheet or *Wrong tempo?* in the speed menu opens the same field. The sheet-music readers read the tempo mark at the top of the page (a metronome mark, or tempo words like *Andante*, which give a guess): from a PDF's text, or by reading the picture of a photo or scan (`src/lib/omr/tempoOcr.ts`). With no mark found, the song plays at ♩ = 120 and is marked as a guess.
* **Songs from audio**: Studio → Notes → *Tempo* → *Fix the rhythm*: *Tempo ×2* or *÷2* when the count feels twice too fast or too slow; the *Time signature* (4/4, 3/4, 6/8, 2/2) when the bars hold the wrong number of beats; bar lines *Earlier* / *Later* (one beat) or *Beat 1 is here* (stop playback on a strong first beat) when the bars start on the wrong beat. Each is one tap and one undo step (Undo in the toast); every level, the sheet music and the exports follow. Or type the correct BPM and press *Set tempo* for a steady grid (the notes keep following the recording).

### Hands are split wrongly
Edit mode → select notes → press **L**/**R** (or **H** to swap). Then *Easy & Medium from Hard* to propagate.

### Video export fails or is slow
* "Cannot encode … at W×H": choose WebM or a lower resolution.
* Very long exports: prefer 30 fps / 1080p; keep the tab in the foreground.
* Firefox < 130 and old Safari have no WebCodecs → real-time WebM fallback.

### MIDI keyboard not detected
Use Chrome, Edge or Firefox on a computer (Safari has no Web MIDI). On iPhone and iPad every browser runs on Safari's engine, so none can connect a MIDI keyboard there: tap the on-screen keys under the falling notes instead. Click *Connect MIDI keyboard* and allow access; devices connected later appear automatically. The computer keyboard (A W S E D F T G Y H U J K, Z/X octave) works everywhere.

### Computer sound (recording another tab)
* Needs Chrome or Edge on a computer: press **Start recording**, pick the tab that plays the music and turn on **Share tab audio**. It records in real time.
* "Nothing was recorded": the **Share tab audio** switch was off, or the song was not playing.
* iPhone / iPad and Android can't share another app's sound with a website. Use the phone's screen recorder, then upload the video under **Audio / Video** (only its sound is used), or play the song out loud and use **Record**.

### Storage full / songs disappeared
Original audio is the largest item. Delete old songs in the Library. Browsers can clear site data in private windows or when the user clears browsing data — export project files for backups.

### Processing server: "Invalid or expired access token"
`PROCESSING_SHARED_SECRET` (Netlify) and `SHARED_SECRET` (server) must match, and the server clock must be correct. For local development use `ALLOW_ANONYMOUS=1`.
