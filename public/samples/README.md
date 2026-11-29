# Samples

The piano sounds of Piano2Vision, and the electric guitar sounds of its Guitar view (`guitar/`, below). They are built by `scripts/build-samples.py` (see `docs/AUDIO_ENGINE.md`),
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

## `guitar/`: EGFxSet (electric guitar)

| | |
|---|---|
| Work | EGFxSet: Electric guitar tones processed through real effects of distortion, modulation, delays and reverbs (a Fender Stratocaster, single notes on every string and fret) |
| Authors | Hegel Pedroza, Gerardo Meza, Iran R. Roman |
| License | Creative Commons Attribution 4.0 International (CC BY 4.0), https://creativecommons.org/licenses/by/4.0/ |
| Source | https://zenodo.org/records/7044411 (doi:10.5281/zenodo.7044411) |
| Changes | This is a modified version (an adaptation) of the original. Three of its sets used, every third fret (0, 3 … 21) on each string: `clean/` from Clean (middle and neck pickups), `crunch/` from BluesDriver (bridge and middle pickups), `distorted/` from RAT (bridge pickup). Each note starts 3 ms before the pick, is cut where it has faded 48 dB (at most 4.5 s) with a 250 ms fade-out, its loudness is matched to the others of its set, and it is converted to 44.1 kHz mono VBR MP3. `guitar/manifest.json` lists the notes. The authors have not endorsed these changes or Piano2Vision. Built by `scripts/build-guitar-samples.py`. |

