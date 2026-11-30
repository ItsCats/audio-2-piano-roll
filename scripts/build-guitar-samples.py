"""The Guitar view's electric guitar sounds (public/samples/guitar/) from EGFxSet (Zenodo 7044411, CC BY 4.0).

    python3 scripts/build-guitar-samples.py EGFXSET_DIR public/samples/guitar

EGFXSET_DIR holds the unzipped Clean set as published: Clean/<Pickup>/<string>-<fret>.wav (Clean.zip; only frets
0, 3 ... 21 of the pickup below are read). The site's Crunch and Distorted play these clean notes through its simulated
amp (src/lib/guitar/synth.ts): the BluesDriver and RAT recordings were tried and dropped, as they sound like a keyboard. Needs numpy and ffmpeg (libmp3lame).
Per note: from 3 ms before the pick; ends where the sound has fallen 48 dB below its start (at most 4.5 s), with a
250 ms fade; loudness matched (RMS of the first 0.4 s) within each sound, peak at most 0.95; 44.1 kHz VBR MP3."""
# SPDX-License-Identifier: AGPL-3.0-or-later
import json, os, subprocess, sys, wave
import numpy as np
dl, out = sys.argv[1:3]
SOUNDS = {"clean": ("Clean", "Middle-Neck")}
OPEN = {1: 64, 2: 59, 3: 55, 4: 50, 5: 45, 6: 40}
SR = 48000

def load(f):
    w = wave.open(f)
    assert w.getframerate() == SR and w.getsampwidth() == 3 and w.getnchannels() == 1, f
    a = np.frombuffer(w.readframes(w.getnframes()), np.uint8).reshape(-1, 3)
    x = a[:, 0].astype(np.int32) | (a[:, 1].astype(np.int32) << 8) | (a[:, 2].astype(np.int32) << 16)
    return np.where(x >= 1 << 23, x - (1 << 24), x) / float(1 << 23)

man = {"version": 1, "sounds": {}}
for sound, (eff, pu) in SOUNDS.items():
    os.makedirs(os.path.join(out, sound), exist_ok=True)
    notes, clips = [], []
    for s in range(1, 7):
        for fr in range(0, 22, 3):
            x = load(os.path.join(dl, eff, pu, f"{s}-{fr}.wav"))
            on = max(0, int(np.argmax(np.abs(x) > 0.05 * np.abs(x).max())) - int(0.003 * SR))
            x = x[on:]
            hop = 480
            env = np.sqrt(np.convolve(x ** 2, np.ones(hop) / hop, "same"))[::hop]
            ref = env[: int(0.4 * SR / hop)].max()
            below = np.nonzero(env[int(0.2 * SR / hop):] < ref * 10 ** (-48 / 20))[0]
            end = (below[0] + int(0.2 * SR / hop)) * hop if len(below) else len(x)
            end = min(end + int(0.25 * SR), len(x), int(4.5 * SR))
            x = x[:end].copy()
            fade = int(0.25 * SR)
            x[-fade:] *= np.linspace(1, 0, fade) ** 2
            x[: int(0.002 * SR)] *= np.linspace(0, 1, int(0.002 * SR))
            clips.append((s, fr, x))
    # loudness: RMS of the first 0.4 s, matched to the median of this sound, peak <= 0.95
    rms = np.array([np.sqrt(np.mean(c[2][: int(0.4 * SR)] ** 2)) for c in clips])
    target = float(np.median(rms))
    for (s, fr, x), r in zip(clips, rms):
        g = min(target / max(r, 1e-6), 0.95 / max(np.abs(x).max(), 1e-6))
        y = np.clip(x * g, -1, 1)
        name = f"{sound}/{s}-{fr}.mp3"
        pcm = (y * 32767).astype("<i2").tobytes()
        subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-f", "s16le", "-ar", str(SR), "-ac", "1", "-i", "-",
                        "-ar", "44100", "-c:a", "libmp3lame", "-q:a", "5", os.path.join(out, name)], input=pcm, check=True)
        notes.append({"string": s, "fret": fr, "midi": OPEN[s] + fr, "file": name, "seconds": round(len(y) / SR, 2)})
    man["sounds"][sound] = {"source": f"EGFxSet {eff}, {pu} pickup", "rms": round(target, 4), "notes": notes}
    print(sound, len(notes), "notes, median rms %.3f" % target, "max len %.2f s" % max(n["seconds"] for n in notes))
json.dump(man, open(os.path.join(out, "manifest.json"), "w"), indent=1)
