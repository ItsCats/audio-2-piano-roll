"""
The answers of the trained band cover network (PyTorch) on a small made-up clip, for tests/unit/coverParity.test.ts:

    python golden.py KIT_DIR WEIGHTS.safetensors > ../../tests/unit/__golden__/band-cover-parity.json

KIT_DIR: the training kit (c1model.py, pmodel.py). Run it for every new version of public/models/c1/band-cover.fp16.onnx,
with the weights that file was made from. The network itself is the reference, never another ONNX file.
"""
import hashlib
import json
import math
import sys

import numpy as np
import torch
from safetensors.torch import load_file

sys.path.insert(0, sys.argv[1])
from c1model import make_c1  # noqa: E402

SR, N = 16000, 160000


def clip() -> np.ndarray:
    """10 s: a tune over bass and chords with overtones and a drum-like click. The same formula as in the test."""
    t = np.arange(N) / SR
    x = np.zeros(N)
    tune = [72, 74, 76, 79, 77, 76, 74, 71]
    roots = [48, 45, 53, 43]
    for b in range(19):
        s = 0.25 + b * 0.5
        chord = roots[(b // 4) % 4]
        for midi, dur, amp in [(tune[b % 8], 0.45, 0.3)] + ([(chord, 0.9, 0.35), (chord + 12, 0.9, 0.12), (chord + 16, 0.9, 0.12), (chord + 19, 0.9, 0.12)] if b % 2 == 0 else []):
            f = 440 * 2 ** ((midi - 69) / 12)
            u = t - s
            on = (u >= 0) & (u < dur)
            for k in range(1, 5):
                x[on] += amp / (k * k) * np.sin(2 * math.pi * f * k * u[on]) * np.exp(-3 * u[on])
        u = t - s
        on = (u >= 0) & (u < 0.03)
        x[on] += 0.2 * np.sin(2 * math.pi * 1800 * u[on]) * np.exp(-150 * u[on])
    return (x * 0.5).astype(np.float32)


def main() -> None:
    m = make_c1()
    r = m.load_state_dict({k: v.float() for k, v in load_file(sys.argv[2]).items()}, strict=False)
    assert not r.unexpected_keys and all(k.endswith("num_batches_tracked") for k in r.missing_keys), r
    m.eval()
    with torch.no_grad():
        out = [y.numpy().ravel() for y in m(torch.from_numpy(clip()[None]))]
    rng = np.random.default_rng(0)
    golden = {"weights": hashlib.sha256(open(sys.argv[2], "rb").read()).hexdigest()}
    for name, y in zip(["frame", "onset", "offset", "velocity", "beat", "downbeat"], out):
        # the undecided answers (a wrong file moves those most) and some at random
        mid = np.where((y > 0.1) & (y < 0.9))[0]
        i = np.unique(np.concatenate([rng.permutation(mid)[:160], rng.integers(0, len(y), 40)]))
        golden[name] = [[int(j), round(float(y[j]), 4)] for j in i]
    json.dump(golden, sys.stdout, separators=(",", ":"))


main()
