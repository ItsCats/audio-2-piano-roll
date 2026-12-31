"""The Guitar view's acoustic guitar (public/samples/guitar/acoustic/): single notes. (The electric sounds' strings:
build-guitar-strings.py.)

    python3 scripts/build-guitar-samples.py MUSESCORE_SF2 public/samples/guitar

The "Steel Guitar" of MuseScore_General.sf2 (MIT), played with tinysoundfont at two strengths. Per note: from 3 ms before
the pick; at most 5 s (low) to 2.6 s (high), with a fade; one channel; loudness matched (RMS of the first 0.5 s), peak at
most 0.95; its tuning error measured and written down (the player corrects it); 44.1 kHz mono VBR MP3. Writes the
"acoustic" list of manifest.json; the strings' list stays as it is.
Needs numpy, soundfile, tinysoundfont and ffmpeg (libmp3lame)."""
# SPDX-License-Identifier: AGPL-3.0-or-later
import json, os, shutil, subprocess, sys
from concurrent.futures import ThreadPoolExecutor
import numpy as np

sf2, out = sys.argv[1:3]
SR = 44100
TARGET = 0.17


def cents_off(x, sr, midi):
    """How far the note is from its pitch (cents), from the strongest harmonics of 0.25-1.6 s."""
    y = x[int(0.25 * sr): int(1.6 * sr)]
    if len(y) < sr // 2:
        return 0.0
    n = 1 << 19
    S = np.abs(np.fft.rfft(y * np.hanning(len(y)), n))
    f0 = 440 * 2 ** ((midi - 69) / 12)
    num = den = 0.0
    for h in range(1, 6):
        lo, hi = int(f0 * h * 2 ** (-45 / 1200) * n / sr), int(f0 * h * 2 ** (45 / 1200) * n / sr) + 2
        if hi >= len(S):
            break
        k = lo + int(np.argmax(S[lo:hi]))
        if lo < k < hi - 1:
            num += S[k] * 1200 * np.log2(k * sr / n / (f0 * h))
            den += S[k]
    return float(np.clip(num / den, -45, 45)) if den else 0.0


def cut(x, sr, midi):
    on = max(0, int(np.argmax(np.abs(x) > 0.06 * np.abs(x).max())) - int(0.003 * sr))
    n = int(sr * np.interp(midi, [40, 64, 86], [5.0, 4.0, 2.6]))
    y = x[on: on + n].copy()
    fade = min(len(y), int(0.7 * sr))
    y[-fade:] *= np.cos(np.linspace(0, np.pi / 2, fade)) ** 2
    y[: int(0.002 * sr)] *= np.linspace(0, 1, int(0.002 * sr))
    return y


def acoustic():
    from tinysoundfont import _tinysoundfont as t

    s = t.SoundFont(sf2)
    s.set_output(t.OutputMode.Mono, SR, 0.0)
    for midi in range(38, 89, 2):
        for soft, vel in ((False, 112), (True, 58)):
            s.reset()
            s.channel_set_bank(0, 0)
            s.channel_set_preset_number(0, 25, False)
            buf = np.zeros(int(5.2 * SR), np.float32)
            s.channel_note_on(0, midi, vel / 127)
            s.render(memoryview(buf).cast("B"), False)
            yield midi, soft, 1, buf.astype(float), SR


shutil.rmtree(os.path.join(out, "acoustic"), ignore_errors=True)
os.makedirs(os.path.join(out, "acoustic"))
rows, jobs = [], []
for midi, soft, take, x, sr in acoustic():
    c = cents_off(x, sr, midi)
    y = cut(x, sr, midi)
    g = min(TARGET * (0.8 if soft else 1) / np.sqrt(np.mean(y[: sr // 2] ** 2)), 0.95 / np.abs(y).max())
    name = f"acoustic/{midi}-{'s' if soft else 'h'}{take}.mp3"
    rows.append({"midi": midi, **({"soft": True} if soft else {}), "take": take, "cents": round(c, 1), "file": name, "seconds": round(len(y) / sr, 2)})
    jobs.append((name, sr, (np.clip(y * g, -1, 1) * 32767).astype("<i2").tobytes()))
enc = lambda j: subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-f", "s16le", "-ar", str(j[1]), "-ac", "1", "-i", "-", "-ar", str(SR), "-c:a",
                                "libmp3lame", "-q:a", "5", os.path.join(out, j[0])], input=j[2], check=True)
with ThreadPoolExecutor(4) as p:
    list(p.map(enc, jobs))
rows.sort(key=lambda r: (r["midi"], r.get("soft", False), r["take"]))
size = sum(os.path.getsize(os.path.join(out, r["file"])) for r in rows)
print(len(rows), "files, %.1f MB, tuning off by up to %.0f cents" % (size / 1e6, max(abs(r["cents"]) for r in rows)))
man = json.load(open(os.path.join(out, "manifest.json")))
man["sounds"]["acoustic"] = {"source": "MuseScore_General.sf2, Steel Guitar (MIT)", "notes": rows}
json.dump(man, open(os.path.join(out, "manifest.json"), "w"), separators=(",", ":"))
