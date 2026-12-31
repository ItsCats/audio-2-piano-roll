"""src/lib/guitar/ampData.ts: each sound's amp (fit.py), its speaker cabinet and its tone balance in as few filters as possible.

    python build.py NAM_DIR cab_data.cc CRUNCH.npz DISTORTED.npz NOTES.json ../../src/lib/guitar/ampData.ts

NOTES: any tab ([{string, fret, start, dur, vel}]) of 11 s or more; the clean amp is measured with it.
Needs numpy, scipy, torch and ffmpeg."""
# SPDX-License-Identifier: AGPL-3.0-or-later
import base64, json, re, sys
import numpy as np
from scipy.linalg import solve_toeplitz
from scipy.signal import butter, fftconvolve, sosfilt
from namtorch import load_nam, run_nam
from strings import SR, play

nam_dir, cab_file, crunch, distorted, notes, out = sys.argv[1:7]
# tone balance (dB at these Hz): a third of an octave's average of real guitar recordings against ours playing the same notes
HZ = [60, 90, 130, 200, 300, 450, 700, 1000, 1500, 2200, 3200, 4800, 7000, 10000, 16000]
BALANCE = {
    "clean": [5.0, -2.6, -9.0, -4.8, 3.8, 9.7, 10.0, 10.0, 2.7, -6.9, -14.0, -14.0, -13.0, -12.7, -12.7],
    "crunch": [-2.0, -5.5, -7.4, -3.9, 1.3, 5.3, 6.6, 5.7, 3.4, -0.5, -4.3, -5.8, -7.1, -8.7, -12.0],
    "distorted": [-2.0, -0.2, 1.4, 1.0, -0.1, -0.6, 2.1, 2.7, 0.9, -3.7, -9.2, -11.8, -10.0, -7.2, -5.3],
}
# so the three play equally loud (dB; -16 LUFS on test solos)
GAIN = {"clean": 21.15, "crunch": -4.11, "distorted": -6.94}
CAB = {"clean": "Princeton", "crunch": "Princeton", "distorted": "4x12"}
TAPS = 2048


def cabinet(name):
    body = re.search(r"cab_data_" + name + r" __rt_data = \{(.*?)\n\};", open(cab_file).read(), re.S).group(1)
    v = [float(q) for q in re.findall(r"-?\d+\.?\d*(?:e[-+]?\d+)?", re.sub(r"/\*.*?\*/|//.*", "", body).replace("f", ""))]
    count, rate = int(v[0]), int(v[1])
    h = np.array(v[2: 2 + count])
    # (the file has the count before the rate: read the other way round, the cabinet comes out 48 times too long)
    assert rate == SR and 100 < len(h) <= count, (rate, len(h), count)
    return h / np.sqrt((h ** 2).sum())


def balance(db):
    """A minimum-phase filter (no delay) with this curve."""
    n = 4096
    f = np.maximum(np.fft.rfftfreq(n, 1 / SR), 1)
    c = np.fft.irfft(np.log(10 ** (np.interp(np.log(f), np.log(HZ), db) / 20)))
    w = np.r_[1, np.full(n // 2 - 1, 2), 1, np.zeros(n // 2 - 1)]
    return np.fft.irfft(np.exp(np.fft.rfft(c * w)))[:TAPS]


def clean_amp():
    """At this level the clean amp is a plain filter: 0.1 % of its sound is anything else."""
    b = play(json.load(open(notes)), 1, 10)
    x = (b / np.percentile(np.abs(b[np.abs(b) > 1e-5]), 99.5) * 0.25).astype("f4")
    y = run_nam(load_nam(f"{nam_dir}/Tim_R_Fender_TwinVerb_Norm_Bright.nam"), x).astype(float)
    low = butter(2, 40, "high", fs=SR, output="sos")
    X, Y = np.fft.rfft(sosfilt(low, b), 1 << 20), np.fft.rfft(sosfilt(low, y), 1 << 20)
    r = np.fft.irfft(np.abs(X) ** 2, 1 << 20)[:768]
    r[0] *= 1.0002
    return solve_toeplitz(r, np.fft.irfft(X.conj() * Y, 1 << 20)[:768])


def packed(v):
    k = float(np.abs(v).max())
    return "{ v: '%s', k: %.8g }" % (base64.b64encode(np.round(v / k * 32767).astype("<i2").tobytes()).decode(), k)


def finish(sound, post):
    h = fftconvolve(fftconvolve(post, cabinet(CAB[sound])), balance(BALANCE[sound]))[:TAPS] * 10 ** (GAIN[sound] / 20)
    h[-256:] *= np.cos(np.linspace(0, np.pi / 2, 256)) ** 2
    return packed(h)


text = ["""/**
 * The numbers of the electric guitar's three amps (amp.ts): filter taps at 48 kHz and bends, 16-bit in base64, `k` their
 * scale. Made by tools/guitar-amp/build.py from amp captures by Tim R. (NAM_models, GPL-3.0) and speaker cabinets of
 * guitarix (GPL-2.0-or-later); its README says more. Don't edit by hand.
 * SPDX-License-Identifier: GPL-3.0-only
 */
export const AMP_RATE = 48000;

interface Packed {
  v: string;
  k: number;
}

export interface AmpNumbers {
  post: Packed;
  drive?: { pre: Packed; mid: Packed; bend1: Packed; bend2: Packed };
}

export const AMP_DATA = {""", "  clean: { post: %s }," % finish("clean", clean_amp())]
for sound, path in (("crunch", crunch), ("distorted", distorted)):
    z = np.load(path)
    text.append("  %s: {\n    post: %s,\n    drive: {" % (sound, finish(sound, z["post"])))
    text += ["      %s: %s," % (k, packed(z[k])) for k in ("pre", "mid", "bend1", "bend2")]
    text.append("    },\n  },")
open(out, "w").write("\n".join(text + ["} satisfies Record<string, AmpNumbers>;\n"]))
