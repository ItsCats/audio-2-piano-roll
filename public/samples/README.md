# Samples

The piano sounds of Piano2Vision, and the guitar sounds of its Guitar view (`guitar/`, below). They are built by `scripts/build-samples.py` (see `docs/AUDIO_ENGINE.md`),
and `manifest.json` tells the audio engine which file plays which key and velocity. These recordings are not
covered by Piano2Vision's AGPL-3.0 license; each keeps its own license, listed below and in `LICENSE`.

## `grand/`: Salamander Grand Piano V3

| | |
|---|---|
| Work | Salamander Grand Piano V3 (Yamaha C5), 44.1 kHz / 16-bit version |
| Author | Alexander Holm |
| License | Creative Commons Attribution 3.0 Unported (CC BY 3.0), https://creativecommons.org/licenses/by/3.0/ |
| Source | https://freepats.zenvoid.org/Piano/acoustic-grand-piano.html |
| Changes | This is a modified version (an adaptation) of the original. 5 of the 16 velocity layers kept (layers 2, 6, 9, 12, 15) for each of the 30 sampled pitches, plus the key-release (damper) noises and the pedal down/up noises. Leading silence trimmed, tails shortened by register with an exponential fade-out, converted to stereo VBR MP3. The author has not endorsed these changes or Piano2Vision. |

## `upright/`: Upright Piano KW

| | |
|---|---|
| Work | Upright Piano KW (small version, 2019-07-03 release), a Kawai upright piano |
| Author | FreePats project (freepats.zenvoid.org) |
| License | Creative Commons CC0 1.0 Universal public domain dedication, https://creativecommons.org/publicdomain/zero/1.0/ (as stated on the source page, checked 2026-11-13) |
| Source | https://freepats.zenvoid.org/Piano/acoustic-grand-piano.html (section "Upright Piano KW") |
| Changes | Only the louder of its 2 velocity layers kept; leading silence trimmed, tails shortened with a fade-out, converted to stereo VBR MP3. (CC0 requires no attribution; it is given anyway.) |

## `guitar/strings`: EGFxSet, clean Stratocaster

| | |
|---|---|
| Work | EGFxSet, folder `Clean/Middle-Neck`: every string and fret (0 to 22) of a Stratocaster recorded straight from the guitar, no amplifier |
| Author | Hegel Pedroza, Gerardo Meza, Iran R. Roman |
| License | Creative Commons Attribution 4.0 International (CC BY 4.0), https://creativecommons.org/licenses/by/4.0/ |
| Source | https://zenodo.org/records/7044411 |
| Changes | Modified: hum and hiss removed, trimmed, faded, loudness matched, converted to 44.1 kHz mono VBR MP3. The authors have not endorsed these changes or Piano2Vision. |

The app plays all strings together into one amp, whose numbers (`src/lib/guitar/ampData.ts`) come from other sources:
see `tools/guitar-amp/README.md`.

## `guitar/acoustic`: MuseScore_General, "Steel Guitar"

| | |
|---|---|
| Work | MuseScore_General.sf2 0.2, preset "Steel Guitar" |
| Author | S. Christian Collins (2018-19), from FluidR3Mono by Michael Cowgill (2014-17) and FluidR3 by Frank Wen (2000-02) |
| License | MIT (full text and notices in `LICENSE`) |
| Source | https://ftp.osuosl.org/pub/musescore/soundfont/MuseScore_General/ |
| Changes | Every second pitch played alone at two strengths, trimmed, faded, loudness-matched, converted to 44.1 kHz mono VBR MP3. |

`guitar/manifest.json` lists every note with its pitch and measured tuning error (the player corrects it). Built by
`scripts/build-guitar-strings.py` (the electric strings) and `scripts/build-guitar-samples.py` (the acoustic guitar).
