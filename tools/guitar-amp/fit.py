"""A light copy of a captured amp (.nam): filter, bend, filter, bend, filter, fitted to what the capture does with the
site's own guitar strings, so it can run live in any browser (src/lib/guitar/amp.ts).

    python fit.py CAPTURE.nam DRIVE OUT.npz STEPS NOTES.json [NOTES.json ...] HELD_OUT.json

NOTES: tabs ([{string, fret, start, dur, vel}]) the strings play; the last one is only used to measure the copy.
Needs numpy, scipy, torch and ffmpeg. On four processor cores 1,500 steps take about 90 s."""
# SPDX-License-Identifier: AGPL-3.0-or-later
import json, sys
import numpy as np
import torch
from scipy.linalg import solve_toeplitz
from namtorch import load_nam, run_nam
from strings import play

capture, drive, out, steps = sys.argv[1], float(sys.argv[2]), sys.argv[3], int(sys.argv[4])
torch.manual_seed(1)
tracks = [play(json.load(open(p)), 1, 10) for p in sys.argv[5:]]
# the level the strings reach at a hard pick: `drive` is what the amp gets there
level = float(np.median([np.percentile(np.abs(b[np.abs(b) > 1e-5]), 99.5) for b in tracks]))
nam = load_nam(capture)
xs = [(b / level * drive).astype("f4") for b in tracks]
ys = [run_nam(nam, x) for x in xs]
scale = float(np.sqrt(np.mean([np.mean(y ** 2) for y in ys])))
x_fit, y_fit = torch.tensor(np.concatenate(xs[:-1])), torch.tensor(np.concatenate(ys[:-1])) / scale
x_new, y_new = torch.tensor(xs[-1]), torch.tensor(ys[-1]) / scale

TAPS, KNOTS = (192, 192, 768), 41
knots = torch.linspace(-1, 1, KNOTS)
filters = [torch.nn.Parameter((torch.arange(n) == 0).float()) for n in TAPS]
bends = [torch.nn.Parameter(torch.tanh(1.5 * knots) * 0.9), torch.nn.Parameter(torch.tanh(1.2 * knots) * 0.9)]
gains = [torch.nn.Parameter(torch.tensor(float(np.log(1.5 / np.percentile(np.abs(x_fit.numpy()), 99))))), torch.nn.Parameter(torch.tensor(0.3))]


def bend(u, points):
    v = (torch.tanh(u) + 1) / 2 * (KNOTS - 1)
    i = v.detach().floor().clamp(0, KNOTS - 2).long()
    return points[i] * (1 - (v - i)) + points[i + 1] * (v - i)


def model(x):
    n = x.shape[-1]
    size = 1 << int(np.ceil(np.log2(n + 1024)))
    f = lambda u, h: torch.fft.irfft(torch.fft.rfft(u, size) * torch.fft.rfft(h, size), size)[..., :n]
    return f(bend(f(bend(f(x, filters[0]) * gains[0].exp(), bends[0]), filters[1]) * gains[1].exp(), bends[1]), filters[2])


def error(z, y):
    """Difference with the highs lifted (they are quiet and matter), as a share of the sound."""
    lift = lambda q: q[..., 1:] - 0.9 * q[..., :-1]
    return lift(z - y).pow(2).mean() / lift(y).pow(2).mean()


with torch.no_grad():  # start from the best last filter for what the first bends make
    u = model(x_fit[None])[0].numpy()
    size = 1 << int(np.ceil(np.log2(len(u) + 4096)))
    U, Y = np.fft.rfft(u, size), np.fft.rfft(y_fit.numpy(), size)
    r = np.fft.irfft(np.abs(U) ** 2, size)[: TAPS[2]]
    r[0] *= 1.0005
    filters[2].copy_(torch.tensor(solve_toeplitz(r, np.fft.irfft(U.conj() * Y, size)[: TAPS[2]])).float())

opt = torch.optim.Adam([{"params": filters}, {"params": bends + gains}])
rate = torch.optim.lr_scheduler.OneCycleLR(opt, [6e-3, 1.5e-2], total_steps=steps, pct_start=0.1)
N = 24000
for k in range(steps):
    at = torch.randint(0, len(x_fit) - N, (12,))
    x, y = torch.stack([x_fit[a: a + N] for a in at]), torch.stack([y_fit[a: a + N] for a in at])
    z = model(x)[:, 2000:]
    y = y[:, 2000:]
    loss = error(z, y) + 0.3 * (z - y).pow(2).mean() / y.pow(2).mean().clamp(min=0.05)
    opt.zero_grad()
    loss.backward()
    opt.step()
    rate.step()
    if k % 500 == 499 or k == steps - 1:
        with torch.no_grad():
            z = model(x_new[None])[0]
            print(k + 1, "on the held-out notes: left over", round(float((z - y_new).pow(2).mean() / y_new.pow(2).mean()), 4), "of the sound, highs lifted", round(float(error(z, y_new)), 4), flush=True)
g = [float(q.detach().exp()) for q in gains]
np.savez(out, pre=filters[0].detach().numpy() * g[0] * drive / level, mid=filters[1].detach().numpy() * g[1], post=filters[2].detach().numpy() * scale,
         bend1=bends[0].detach().numpy(), bend2=bends[1].detach().numpy())
