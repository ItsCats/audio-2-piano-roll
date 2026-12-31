"""The electric guitar's strings (public/samples/guitar/strings/): every string and fret of a Stratocaster, recorded
straight from the guitar (no amp), cleaned of hum and hiss. The site plays them all together into its amp (lib/guitar/amp.ts).

    python3 scripts/build-guitar-strings.py EGFXSET/Clean/Middle-Neck public/samples/guitar

Source: EGFxSet (Hegel Pedroza, Gerardo Meza, Iran R. Roman, ISMIR 2022 late-breaking; CC BY 4.0), https://zenodo.org/records/7044411,
files STRING-FRET.wav (string 1 = high e). A single-coil guitar hums (60 Hz) and hisses, and an amp turns that up with every string
that rings, so each note keeps only its own partials after the pick:
 - the note's partials are found one by one (a string's are a little sharp of whole multiples);
 - what is steady between them over the last seconds is the hum and hiss: taken off everywhere, and off everything between the partials;
 - the first moment of the pick stays whole, lows under the note go, the end fades.
Then: from 3 ms before the pick, 4.5 s (low) to 2.6 s (high), loudness matched, tuning error written down (the player corrects it),
44.1 kHz mono VBR MP3. Writes the "strings" list of manifest.json; the other lists stay as they are.
Needs numpy, scipy, soundfile and ffmpeg (libmp3lame)."""
# SPDX-License-Identifier: AGPL-3.0-or-later
import json, os, subprocess, sys
from concurrent.futures import ProcessPoolExecutor
import numpy as np
import soundfile as sf
from scipy.ndimage import uniform_filter1d
from scipy.signal import butter, istft, resample_poly, sosfiltfilt, stft

SR, OPEN = 48000, [64, 59, 55, 50, 45, 40]
WIN, HOP = 4096, 512
# RMS of a note's first 0.2 s (amp.ts STRING_LEVEL is the same number)
LEVEL = 0.12


def partials(y, f0):
    seg = y[int(0.08 * SR): int(1.28 * SR)]
    n = 1 << 18
    sp, fr = np.abs(np.fft.rfft(seg * np.hanning(len(seg)), n)), np.fft.rfftfreq(n, 1 / SR)
    out, r = [], 1.0
    for k in range(1, 200):
        c = k * f0 * r
        if c > 9000:
            break
        w = max(6.0, 0.012 * c)
        i = (fr > c - w) & (fr < c + w)
        j = int(np.argmax(sp[i]))
        p = float(fr[i][j])
        strong = sp[i][j] > 8 * np.median(sp[(fr > c - 0.45 * f0) & (fr < c + 0.45 * f0)])
        if strong:
            r = 0.6 * r + 0.4 * (p / (k * f0)) if k > 1 else p / f0
        out.append(p if strong else c)
    return np.array(out)


def clean(y, midi):
    f0 = 440 * 2 ** ((midi - 69) / 12)
    P = partials(y, f0)
    f, t, Y = stft(y, SR, nperseg=WIN, noverlap=WIN - HOP, boundary="zeros")
    A = np.abs(Y)
    d = np.min(np.abs(f[:, None] - P[None]) / np.maximum(14.0, 0.007 * P)[None], 1)
    keep = np.clip(2 - d, 0, 1)
    steady = np.median(A[:, t > 1.8], 1)
    off = (keep == 0) & (np.abs((f + 30) % 60 - 30) > 8)
    hiss = np.interp(f, f[off], uniform_filter1d(steady[off], 9))
    noise = np.maximum(np.where(keep == 0, steady, hiss), hiss)[:, None]
    A = np.maximum(A, 1e-12)
    G = np.clip(1 - (4 * noise / A) ** 2, 0, 1) * (0.004 + 0.996 * keep[:, None])
    a = np.clip((t - 0.035) / 0.10, 0, 1)[None]
    G = (1 - a) * np.clip(1 - (2.5 * noise / A) ** 2, 0, 1) + a * G
    _, z = istft(Y * G, SR, nperseg=WIN, noverlap=WIN - HOP)
    z = np.pad(z[: len(y)], (0, max(0, len(y) - len(z))))
    b = np.clip((np.arange(len(y)) / SR - 0.004) / 0.012, 0, 1)
    return sosfiltfilt(butter(3, 0.62 * f0, "high", fs=SR, output="sos"), y * (1 - b) + z * b)


def cents_off(x, midi):
    y = x[int(0.25 * SR): int(1.6 * SR)]
    n = 1 << 19
    S = np.abs(np.fft.rfft(y * np.hanning(len(y)), n))
    f0 = 440 * 2 ** ((midi - 69) / 12)
    num = den = 0.0
    for h in range(1, 6):
        lo, hi = int(f0 * h * 2 ** (-45 / 1200) * n / SR), int(f0 * h * 2 ** (45 / 1200) * n / SR) + 2
        k = lo + int(np.argmax(S[lo:hi]))
        if lo < k < hi - 1:
            num += S[k] * 1200 * np.log2(k * SR / n / (f0 * h))
            den += S[k]
    return float(np.clip(num / den, -45, 45)) if den else 0.0


def one(a):
    src, out, s, fret = a
    midi = OPEN[s - 1] + fret
    y, sr = sf.read(f"{src}/{s}-{fret}.wav", dtype="float64", always_2d=True)
    y = resample_poly(y.mean(1), 160, 147) if sr == 44100 else y.mean(1)
    y -= y.mean()
    e = np.sqrt((y[: len(y) // 48 * 48].reshape(-1, 48) ** 2).mean(1))
    y = y[max(0, int(np.argmax(e > 0.12 * e.max())) * 48 - 144):]
    y[:48] *= np.linspace(0, 1, 48)
    y = clean(y, midi)
    n = int(SR * np.interp(midi, [40, 64, 86], [4.5, 3.8, 2.6]))
    y = y[:n]
    m = min(len(y), int(0.6 * SR))
    y[-m:] *= np.cos(np.linspace(0, np.pi / 2, m)) ** 2
    y *= LEVEL / (np.sqrt((y[: int(0.2 * SR)] ** 2).mean()) + 1e-9)
    peak = float(np.abs(y).max())
    name = f"strings/{s}-{fret}.mp3"
    wav = f"{out}/{name}.wav"
    sf.write(wav, resample_poly(y, 147, 160), 44100, subtype="FLOAT")
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", wav, "-ac", "1", "-c:a", "libmp3lame", "-q:a", "3", "-map_metadata", "-1", f"{out}/{name}"], check=True)
    os.remove(wav)
    return {"string": s, "fret": fret, "midi": midi, "cents": round(cents_off(y, midi), 1), "file": name, "seconds": round(len(y) / SR, 2)}, peak


def main():
    src, out = sys.argv[1:3]
    os.makedirs(f"{out}/strings", exist_ok=True)
    with ProcessPoolExecutor(3) as p:
        rows = list(p.map(one, [(src, out, s, f) for s in range(1, 7) for f in range(23)]))
    print("loudest peak", round(max(p for _, p in rows), 3), "| tuning errors up to", max(abs(r["cents"]) for r, _ in rows), "cents")
    m = json.load(open(f"{out}/manifest.json"))
    m["strings"] = {"source": "EGFxSet, Clean, Middle-Neck pickups (CC BY 4.0), cleaned", "notes": [r for r, _ in rows]}
    json.dump(m, open(f"{out}/manifest.json", "w"), separators=(",", ":"))


if __name__ == "__main__":
    main()
