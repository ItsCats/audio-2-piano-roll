"""
The beats and bar lines of the real score, in the time of the recording: WORK/score/ID.mid|.ly + WORK/songs/ID.json -> WORK/truth/ID.json.

The chords of the score are lined up with the chords of our transcription (dynamic programming: a chord may be missing on either side, and
the player may jump back or ahead at a cost, for repeats and cuts). Between lined-up chords time runs evenly.

usage: python truth.py WORK [ids...]
"""
import json
import os
import re
import sys

import mido
import numpy as np

SKIP = 0.45  # a chord without a partner
JUMP = 9.0  # going on somewhere else in the score
SAME = 0.72  # cost under which two chords are a match


def score_notes(path: str):
    m = mido.MidiFile(path)
    notes, meters = [], []
    for track in m.tracks:
        t, on = 0, {}
        for e in track:
            t += e.time
            q = t / m.ticks_per_beat
            if e.type == "time_signature":
                meters.append((q, e.numerator, e.denominator))
            elif e.type == "note_on" and e.velocity:
                on.setdefault(e.note, []).append(q)
            elif e.type in ("note_off", "note_on") and on.get(e.note):
                notes.append((on[e.note].pop(0), q, e.note))
    return sorted(notes), sorted(set(meters))


def chords(events, tol: float):
    out = []
    for s, p in sorted(events):
        if out and s - out[-1][0] <= tol:
            out[-1][1].add(p)
        else:
            out.append((s, {p}))
    return out


def keys(groups) -> np.ndarray:
    v = np.zeros((len(groups), 88), np.float32)
    for i, (_, c) in enumerate(groups):
        v[i, [p - 21 for p in c if 21 <= p <= 108]] = 1
    return v


def line_up(score, played):
    """Pairs (played chord, score chord)."""
    a, b = keys(score), keys(played)
    cost = 1 - 2 * (b @ a.T) / (b.sum(1)[:, None] + a.sum(1)[None])
    m, n = cost.shape
    came = np.zeros((m, n), np.int32)
    left = np.zeros((m, n), bool)
    start = np.minimum(np.arange(n) * SKIP, JUMP)
    best = np.minimum(start + cost[0], start + SKIP)
    left[0] = start + SKIP < start + cost[0]
    came[0] = -1
    for j in range(1, m):
        steps = np.stack([best] + [np.concatenate([np.full(k, np.inf), best[:-k] + (k - 1) * SKIP]) for k in range(1, 7)])
        k = steps.argmin(0)
        v, src = steps.min(0), np.arange(n) - k
        i = int(best.argmin())
        jump = best[i] + JUMP < v
        v, src = np.where(jump, best[i] + JUMP, v), np.where(jump, i, src)
        hit, miss = v + cost[j], best + SKIP
        left[j] = miss < hit
        came[j] = np.where(left[j], np.arange(n), src)
        best = np.minimum(hit, miss)
    i, pairs = int(best.argmin()), []
    for j in range(m - 1, -1, -1):
        if not left[j, i] and cost[j, i] < SAME:
            pairs.append((j, i))
        if came[j, i] >= 0:
            i = int(came[j, i])
    return pairs[::-1]


def note_length(s: str) -> float:
    m = re.match(r"(\d+)(\.*)(?:\*(\d+)(?:/(\d+))?)?", s)
    return 4 / int(m[1]) * (2 - 0.5 ** len(m[2])) * int(m[3] or 1) / int(m[4] or 1)


def bar_lines(meters, end: float, pickup: float):
    """(position in quarters, beats, beat unit) of every bar."""
    meters = meters or [(0, 4, 4)]
    later = [x for x in meters if x[0] > 0]
    now, p, out = meters[0], pickup, []
    while p <= end + 1e-6:
        while later and later[0][0] <= p + 1e-6:
            now = later.pop(0)
        out.append((p, now[1], now[2]))
        q = p + now[1] * 4 / now[2]
        p = later[0][0] if later and p < later[0][0] < q - 1e-6 else q
    if pickup:
        out.insert(0, (pickup - meters[0][1] * 4 / meters[0][2], *meters[0][1:]))
    return out


def main(work: str, ids: list[str]) -> None:
    os.makedirs(f"{work}/truth", exist_ok=True)
    for id in ids or sorted(f[:-5] for f in os.listdir(f"{work}/songs")):
        song = json.load(open(f"{work}/songs/{id}.json"))
        notes, meters = score_notes(f"{work}/score/{id}.mid")
        m = re.search(r"partial\s+([0-9.*/]+)", open(f"{work}/score/{id}.ly", errors="ignore").read())
        pickup = note_length(m[1]) if m else 0.0
        score = chords([(round(s * 48) / 48, p) for s, _, p in notes], 1e-3)
        played = chords([(n["start"], n["midi"]) for n in song["base"]], 0.035)
        pairs = line_up(score, played)
        parts, last = [], None
        for j, i in pairs:
            q, t = score[i][0], played[j][0]
            if last is None or q < last - 1e-6 or q - last > 12:
                parts.append([])
            elif abs(q - last) < 1e-6:
                continue
            parts[-1].append((q, t))
            last = q
        bars = bar_lines(meters, max(e for _, e, _ in notes), pickup)
        downs, beats = set(), set()
        for part in (p for p in parts if len(p) >= 6):
            q = np.array([x[0] for x in part])
            t = np.maximum.accumulate(np.array([x[1] for x in part]) + np.arange(len(part)) * 1e-6)
            for k, (p, num, den) in enumerate(bars):
                beat = 1.5 if den == 8 and num in (6, 9, 12) else 4 / den
                length = min(num * 4 / den, bars[k + 1][0] - p if k + 1 < len(bars) else 99)
                inside = lambda x: q[0] - 0.26 <= x <= q[-1] + 1e-6  # noqa: E731
                if inside(p):
                    downs.add(float(np.interp(p, q, t)))
                for x in np.arange(p, p + length - 1e-6, beat):
                    if inside(x):
                        beats.add(float(np.interp(x, q, t)))
        starts = [b[0] for b in bars]
        place = {}
        for j, i in pairs:
            k = int(np.searchsorted(starts, score[i][0] + 1e-6)) - 1
            if k >= 0:
                place[j] = (score[i][0] - starts[k]) / (bars[k][1] * 4 / bars[k][2])
        out = {
            "meter": [bars[-1][1], bars[-1][2]], "pickup": pickup, "downs": sorted(downs), "beats": sorted(beats),
            "matched": len(pairs) / len(played), "covered": len({i for _, i in pairs}) / len(score),
            "places": [[played[j][0], round(x, 5)] for j, x in place.items()],
        }  # fmt: skip
        json.dump(out, open(f"{work}/truth/{id}.json", "w"))
        print(f"{id:28s} {out['meter'][0]}/{out['meter'][1]}  our chords matched {out['matched']:.2f}  score covered {out['covered']:.2f}  bars {len(downs)}")


main(sys.argv[1], sys.argv[2:])
