"""Plays notes on the site's own string recordings (public/samples/guitar/strings), all strings on one track, no amp."""
# SPDX-License-Identifier: AGPL-3.0-or-later
import json, os, subprocess
from functools import lru_cache
import numpy as np

SR = 48000
GUITAR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "../../public/samples/guitar/")
CENTS = {(n["string"], n["fret"]): n["cents"] for n in json.load(open(GUITAR + "manifest.json"))["strings"]["notes"]}


@lru_cache(None)
def recording(string, fret):
    raw = subprocess.run(["ffmpeg", "-v", "error", "-i", f"{GUITAR}strings/{string}-{fret}.mp3", "-ac", "1", "-ar", str(SR), "-f", "f32le", "-"], check=True, capture_output=True).stdout
    return np.frombuffer(raw, np.float32).astype(float)


def play(notes, start, seconds):
    """notes: [{string, fret, start, dur, vel}] (a tab's notes); the `seconds` from `start` on."""
    out = np.zeros(int(seconds * SR))
    for s in range(1, 7):
        mine = sorted((n for n in notes if n["string"] == s and start <= n["start"] < start + seconds), key=lambda n: n["start"])
        for i, n in enumerate(mine):
            fret = int(min(22, max(0, n["fret"])))
            y = recording(s, fret)
            end = min(n["start"] + n["dur"], mine[i + 1]["start"] if i + 1 < len(mine) else 1e9)
            at, held = int((n["start"] - start) * SR), int((end - n["start"]) * SR)
            k = np.arange(min(held + int(0.3 * SR), len(out) - at))
            z = np.interp(k * 2 ** (-CENTS[s, fret] / 1200), np.arange(len(y)), y, right=0) * 10 ** ((-11 + 11 * n.get("vel", 0.8)) / 20)
            z[held:] *= np.exp(-np.arange(len(z[held:])) / (0.018 * SR))
            out[at: at + len(z)] += z
    return out
