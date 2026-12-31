# The electric guitar's amps

`src/lib/guitar/ampData.ts` holds the clean, crunch and distorted amps of the Guitar view as a few filters and bends
(`src/lib/guitar/amp.ts` plays them). They are light copies of captured tube amps: running a capture itself (a neural
network) would be too slow on a phone.

| Sound | Amp capture | Cabinet | What the copy leaves out |
|---|---|---|---|
| Clean | `Tim_R_Fender_TwinVerb_Norm_Bright` at 0.25 | Princeton | 0.1 % |
| Crunch | `Tim_R_JCM2000_Crunch` at 0.16 | Princeton | 0.7 % |
| Distorted | `Tim_R_JCM2000_L2_G6` at 1.0 | 4x12 | 7.6 % |

(share of the sound's power, on notes the fit never saw; most of it in highs the cabinet turns down)

- Captures: Neural Amp Modeler files by Tim R. in <https://github.com/pelennor2170/NAM_models> (GPL-3.0).
- Cabinets: impulse responses of guitarix, `cab_data.cc` in <https://github.com/brummer10/guitarix> (GPL-2.0-or-later).
- Strings: `public/samples/guitar/strings` (EGFxSet, CC BY 4.0; `scripts/build-guitar-strings.py`).

`fit.py` makes a copy of a capture, `build.py` adds cabinet, tone balance and level and writes the TypeScript file.
