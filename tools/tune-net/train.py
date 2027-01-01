"""Trains the tune finder (src/lib/music/tuneNet.ts) from dump.mjs data: python train.py DATADIR OUT.json [seconds]

Two tiny networks: the first guesses each note on its own features, the second sees the first's guesses for the notes
around it too (context()). Labels: 0 accompaniment, 1 the tune, 2 a second lead while the tune sounds (counts half as
accompaniment), 3 accompaniment while the tune rests (left out: the app fills those places by its rules).
"""
import json
import sys
import time

import numpy as np
import torch
import torch.nn as nn

D, OUT = sys.argv[1], sys.argv[2]
SECONDS = float(sys.argv[3]) if len(sys.argv) > 3 else 45
torch.manual_seed(1)
K = 32  # neighbours looked at on each side


def load(parts):
    x, y, t, sid, k = [], [], [], [], 0
    for p in parts:
        m = json.load(open(f"{D}/n{p}.json"))
        x.append(np.fromfile(f"{D}/x{p}.bin", np.float32).reshape(-1, m["features"]))
        y.append(np.fromfile(f"{D}/y{p}.bin", np.uint8))
        t.append(np.fromfile(f"{D}/t{p}.bin", np.float32).reshape(-1, 3))
        for n in m["lens"]:
            sid.append(np.full(n, k, np.int32))
            k += 1
    return [torch.from_numpy(np.concatenate(a)) for a in (x, y, t, sid)]


def net(n_in):
    return nn.Sequential(nn.Linear(n_in, 32), nn.ReLU(), nn.Linear(32, 16), nn.ReLU(), nn.Linear(16, 1))


def context(t, sid, logit):
    """What the first guesses say around each note (the same numbers as tuneNet.ts context())."""
    n = len(t)
    p = torch.sigmoid(logit)
    start, midi = t[:, 0], t[:, 1]
    with_ = torch.zeros(n)
    before = torch.zeros(n)
    after = torch.zeros(n)
    wsum = torch.zeros(n)
    wmid = torch.zeros(n)
    rival = torch.zeros(n)
    for d in range(-K, K + 1):
        if d == 0:
            continue
        idx = (torch.arange(n) + d).clamp(0, n - 1)
        ok = (sid[idx] == sid) & (idx == torch.arange(n) + d)
        gap = start[idx] - start
        q = p[idx]
        close = torch.exp(-(midi[idx] - midi).abs() / 4)
        struck = ok & (gap.abs() <= 0.035)
        with_ = torch.where(struck, torch.maximum(with_, q), with_)
        b = ok & (gap < -0.035) & (gap > -1.2)
        a = ok & (gap > 0.035) & (gap < 1.2)
        before = torch.where(b, torch.maximum(before, q * close), before)
        after = torch.where(a, torch.maximum(after, q * close), after)
        r = ok & (gap.abs() < 0.2)
        rival = torch.where(r, torch.maximum(rival, q * (1 - close)), rival)
        w = torch.where(ok & (gap.abs() < 2), q, torch.zeros(()))
        wsum += w
        wmid += w * midi[idx]
    mean = torch.where(wsum > 0.2, wmid / wsum.clamp(min=1e-6), midi)
    return torch.stack([logit / 4, with_, before, after, rival, (midi - mean) / 12, wsum / 8], 1)


def train(x, y, seconds):
    keep = y != 3
    x, y = x[keep], y[keep]
    target = (y == 1).float()
    weight = torch.where(y == 2, 0.5, 1.0)
    m = net(x.shape[1])
    mean, std = x.mean(0), x.std(0).clamp(min=0.05)
    x = (x - mean) / std
    opt = torch.optim.Adam(m.parameters(), 3e-3)
    t0, n, B = time.time(), len(x), 8192
    while time.time() - t0 < seconds:
        for g in opt.param_groups:
            g["lr"] = 3e-3 * max(0.03, 1 - (time.time() - t0) / seconds)
        i = torch.randint(0, n, (B,))
        loss = (nn.functional.binary_cross_entropy_with_logits(m(x[i])[:, 0], target[i], reduction="none") * weight[i]).mean()
        opt.zero_grad()
        loss.backward()
        opt.step()
    # the input scaling goes into the first layer
    with torch.no_grad():
        l = m[0]
        l.weight /= std
        l.bias -= l.weight @ mean
    return m.eval()


def run(m, x):
    with torch.no_grad():
        return torch.cat([m(c)[:, 0] for c in x.split(200000)])


def report(name, logit, y, sid):
    k = y != 3
    p, t = logit[k] > 0, y[k] == 1
    tp = (p & t).sum().item()
    print(f"{name}: right of picked {tp / p.sum().item():.3f}, found of tune {tp / t.sum().item():.3f}, F {2 * tp / (p.sum().item() + t.sum().item()):.3f}", flush=True)


X, Y, T, I = load([0, 1, 2])
XV, YV, TV, IV = load([3])
a = train(X, Y, SECONDS)
LV = run(a, XV)
report("first guess ", LV, YV, IV)
C = torch.cat([X, context(T, I, run(a, X))], 1)
CV = torch.cat([XV, context(TV, IV, LV)], 1)
b = train(C, Y, SECONDS)
V = run(b, CV)
report("second look ", V, YV, IV)


def dump(m):
    # a row per output: its weights, then its bias
    return [[[round(v, 4) for v in r] for r in torch.cat([l.weight, l.bias[:, None]], 1).tolist()] for l in m if isinstance(l, nn.Linear)]


json.dump({"first": dump(a), "second": dump(b)}, open(OUT, "w"), separators=(",", ":"))
