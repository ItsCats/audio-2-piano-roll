"""The Guitar view's sounds (public/samples/guitar/): four sets of single notes.

    python3 scripts/build-guitar-samples.py FSBS_DIR MUSESCORE_SF2 public/samples/guitar

- Clean, Crunch, Distorted: FreePats "FSBS Electric Guitar" (CC0): Clean #1, Distorted #1 and Distorted #2, the
  SFZ+FLAC archives from https://freepats.zenvoid.org/ElectricGuitar/ unpacked as FSBS_DIR/x_clean, x_dist1, x_dist2.
  Recorded through an amp and effects. Up to three hard takes and two soft ones per pitch.
- Acoustic: the "Steel Guitar" of MuseScore_General.sf2 (MIT), played with tinysoundfont at two strengths.

Per note: from 3 ms before the pick; at most 5 s (low) to 2.6 s (high), with a fade; one channel (the clean set's stereo
is a chorus: adding its channels would hollow it out); loudness matched within a set (RMS of the first 0.5 s), peak at
most 0.95; its tuning error measured and written down (the player corrects it); 44.1 kHz mono VBR MP3.
The driven sets fade and darken as they ring (settle()).
Needs numpy, scipy, soundfile, tinysoundfont and ffmpeg (libmp3lame)."""
# SPDX-License-Identifier: AGPL-3.0-or-later
import glob, json, os, re, shutil, subprocess, sys
from concurrent.futures import ThreadPoolExecutor
import numpy as np
import soundfile as sf

src, sf2, out = sys.argv[1:4]
SR = 44100
PC = {"C": 0, "C#": 1, "D": 2, "D#": 3, "E": 4, "F": 5, "F#": 6, "G": 7, "G#": 8, "A": 9, "A#": 10, "B": 11}
SETS = {"clean": ("x_clean", "FreePats FSBS Electric Guitar Clean #1 (CC0)"), "crunch": ("x_dist1", "FreePats FSBS Electric Guitar Distorted #1 (CC0)"),
        "distorted": ("x_dist2", "FreePats FSBS Electric Guitar Distorted #2 (CC0)")}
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


def settle(x, sr):
    """The driven sets: a compressed amp holds a long note at one level, which sounds like a keyboard. Here a note falls by at
    least 3.5 dB a second after its first 0.3 s, and loses some top as it rings, as a string does."""
    hop = sr // 20
    n = len(x) // hop
    e = np.sqrt(np.mean(x[: n * hop].reshape(n, hop) ** 2, 1)) + 1e-9
    e = np.convolve(np.pad(e, 2, mode="edge"), np.ones(5) / 5, "valid")
    t = (np.arange(n) + 0.5) * hop / sr
    want = e[: max(1, int(0.3 * sr / hop))].max() * 10 ** (-3.5 * np.maximum(0, t - 0.3) / 20)
    g = np.interp(np.arange(len(x)), (np.arange(n) + 0.5) * hop, np.minimum(1, want / e))
    a = np.exp(-2 * np.pi * 1800 / sr)
    from scipy.signal import lfilter

    dark = lfilter([1 - a], [1, -a], x)
    k = np.clip((np.arange(len(x)) / sr - 0.2) / 3, 0, 1) * 0.6
    return (x * (1 - k) + dark * k) * g


def electric(folder):
    for f in sorted(glob.glob(os.path.join(src, folder, "*", "samples", "bridge", "*.flac"))):
        m = re.match(r"([A-G]#?)(\d)_s\d_(soft_)?0?(\d)\.flac$", os.path.basename(f))
        midi, soft, take = 12 * (int(m[2]) + 1) + PC[m[1]], bool(m[3]), int(m[4])
        if take <= (2 if soft else 3):
            x, sr = sf.read(f, frames=48000 * 7)
            yield midi, soft, take, x[:, 0] if x.ndim > 1 else x, sr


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


man = {"version": 2, "sounds": {}}
shutil.rmtree(out, ignore_errors=True)
for sound in ("acoustic", "clean", "crunch", "distorted"):
    os.makedirs(os.path.join(out, sound), exist_ok=True)
    rows, jobs = [], []
    for midi, soft, take, x, sr in (acoustic() if sound == "acoustic" else electric(SETS[sound][0])):
        c = cents_off(x, sr, midi)
        y = cut(settle(x, sr) if sound in ("crunch", "distorted") else x, sr, midi)
        g = min(TARGET * (0.8 if soft else 1) / np.sqrt(np.mean(y[: sr // 2] ** 2)), 0.95 / np.abs(y).max())
        name = f"{sound}/{midi}-{'s' if soft else 'h'}{take}.mp3"
        rows.append({"midi": midi, **({"soft": True} if soft else {}), "take": take, "cents": round(c, 1), "file": name, "seconds": round(len(y) / sr, 2)})
        jobs.append((name, sr, (np.clip(y * g, -1, 1) * 32767).astype("<i2").tobytes()))
    enc = lambda j: subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-f", "s16le", "-ar", str(j[1]), "-ac", "1", "-i", "-", "-ar", str(SR), "-c:a",
                                    "libmp3lame", "-q:a", "5", os.path.join(out, j[0])], input=j[2], check=True)
    with ThreadPoolExecutor(4) as p:
        list(p.map(enc, jobs))
    rows.sort(key=lambda r: (r["midi"], r.get("soft", False), r["take"]))
    man["sounds"][sound] = {"source": "MuseScore_General.sf2, Steel Guitar (MIT)" if sound == "acoustic" else SETS[sound][1], "notes": rows}
    size = sum(os.path.getsize(os.path.join(out, r["file"])) for r in rows)
    print(sound, len(rows), "files, %.1f MB, %.0f s of sound, tuning off by up to %.0f cents" % (size / 1e6, sum(r["seconds"] for r in rows), max(abs(r["cents"]) for r in rows)))
json.dump(man, open(os.path.join(out, "manifest.json"), "w"), separators=(",", ":"))
