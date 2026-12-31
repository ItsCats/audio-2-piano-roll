# SPDX-License-Identifier: MIT
"""Small, self-contained PyTorch inference for Neural Amp Modeler (.nam) WaveNet captures.

Written for this project from the published .nam file format (a JSON file: "architecture", "config", "weights",
optional "sample_rate" and "metadata"). It covers the standard NAM WaveNet (the "standard", "lite", "feather" and
"nano" presets and other layer-array WaveNets with tanh/relu/sigmoid... activations, gated or not). Newer
features (FiLM, head1x1, slimmable, condition DSP) and LSTM captures are refused with a clear error.
Checked against the official `neural-amp-modeler` package (MIT, v0.13.0): identical output on all captures tested.

    from namtorch import load_nam, run_nam
    m = load_nam("capture.nam")                 # torch.nn.Module, m.sample_rate (48000 if the file has none)
    y = run_nam(m, x48k, device="cuda")         # x: 1-D float32 numpy array at m.sample_rate -> same length

The model is causal: y[t] depends only on x[t-R+1 .. t], so it never shifts audio in time by itself (any delay
is in the captured amp/rig: under 0.5 ms in every capture measured).

License: MIT. No code copied from the NAM package.
"""
import json

import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F

_ACT = {"Tanh": torch.tanh, "ReLU": F.relu, "Sigmoid": torch.sigmoid, "Hardtanh": F.hardtanh,
        "LeakyReLU": F.leaky_relu, "SiLU": F.silu, "Softsign": F.softsign, "Fasttanh": torch.tanh,
        "LeakyHardtanh": F.hardtanh}


class _Layer(nn.Module):
    def __init__(self, cond, ch, k, d, act, gated):
        super().__init__()
        mid = 2 * ch if gated else ch
        self.conv = nn.Conv1d(ch, mid, k, dilation=d)
        self.mix = nn.Conv1d(cond, mid, 1, bias=False)
        self.l1x1 = nn.Conv1d(ch, ch, 1)
        self.act, self.gated, self.ch = act, gated, ch

    def forward(self, x, c, out_len):
        z = self.conv(x)
        z = z + self.mix(c)[:, :, -z.shape[2]:]
        if self.gated:
            p = self.act(z[:, :self.ch]) * torch.sigmoid(z[:, self.ch:])
        else:
            p = self.act(z)
        return x[:, :, -p.shape[2]:] + self.l1x1(p), p[:, :, -out_len:]


class _Array(nn.Module):
    def __init__(self, cfg):
        super().__init__()
        bad = [k for k in cfg if k in ("film_params", "head1x1", "conv_pre_film", "slimmable", "groups_input",
                                       "groups_1x1", "bottleneck") and cfg[k]]
        if bad:
            raise NotImplementedError(f"NAM layer feature not supported: {bad}")
        act = cfg["activation"]
        act = act.get("type", act.get("name")) if isinstance(act, dict) else act
        if act not in _ACT:
            raise NotImplementedError(f"activation {act}")
        gated = cfg.get("gated", False) or cfg.get("gating_mode", "none") == "gated"
        if cfg.get("gating_mode", "none") not in ("none", "gated"):
            raise NotImplementedError(f"gating mode {cfg['gating_mode']}")
        ch, k = cfg["channels"], cfg["kernel_size"]
        self.rechannel = nn.Conv1d(cfg["input_size"], ch, 1, bias=False)
        self.layers = nn.ModuleList(_Layer(cfg["condition_size"], ch, k, d, _ACT[act], gated) for d in cfg["dilations"])
        self.head = nn.Conv1d(ch, cfg["head_size"], 1, bias=cfg["head_bias"])
        self.rf = 1 + sum((k - 1) * d for d in cfg["dilations"])

    def forward(self, x, c, head_in):
        out_len = x.shape[2] - (self.rf - 1)
        x = self.rechannel(x)
        for lay in self.layers:
            x, h = lay(x, c, out_len)
            head_in = h if head_in is None else head_in[:, :, -out_len:] + h
        return self.head(head_in), x


class NamWaveNet(nn.Module):
    def __init__(self, cfg):
        super().__init__()
        if cfg.get("head") or cfg.get("condition_dsp"):
            raise NotImplementedError("WaveNet head / condition DSP not supported")
        self.arrays = nn.ModuleList(_Array(c) for c in cfg["layers"])
        self.head_scale = float(cfg.get("head_scale", 1.0))
        self.receptive_field = 1 + sum(a.rf - 1 for a in self.arrays)

    def import_weights(self, w):
        w = torch.as_tensor(np.asarray(w, np.float32))
        i = 0
        params = []
        for a in self.arrays:
            params.append(a.rechannel.weight)
            for lay in a.layers:
                params += [lay.conv.weight, lay.conv.bias, lay.mix.weight, lay.l1x1.weight, lay.l1x1.bias]
            params.append(a.head.weight)
            if a.head.bias is not None:
                params.append(a.head.bias)
        with torch.no_grad():
            for p in params:
                p.copy_(w[i:i + p.numel()].view_as(p))
                i += p.numel()
        if len(w) - i != 1:
            raise ValueError(f"weight count mismatch: {len(w)} given, {i + 1} expected")
        self.head_scale = float(w[i])

    def forward(self, x):
        """x: (B, 1, L) -> (B, 1, L - receptive_field + 1)"""
        y, head = x, None
        for a in self.arrays:
            head, y = a(y, x, head)
        return self.head_scale * head


def load_nam(path):
    d = json.load(open(path))
    if d.get("architecture") != "WaveNet":
        raise NotImplementedError(f"{path}: architecture {d.get('architecture')} (only WaveNet is supported)")
    m = NamWaveNet(d["config"])
    m.import_weights(d["weights"])
    m.sample_rate = float(d.get("sample_rate") or 48000.0)
    m.metadata = d.get("metadata") or {}
    m.eval()
    return m


@torch.inference_mode()
def run_nam(model, x, device="cpu", chunk=48000 * 4, batch=16):
    """Run a capture over a whole mono signal (numpy float32). Returns the same length (causal, zero history)."""
    model = model.to(device)
    R = model.receptive_field
    x = np.asarray(x, np.float32)
    n = len(x)
    xp = np.concatenate([np.zeros(R - 1, np.float32), x, np.zeros((-n) % chunk, np.float32)])
    nchunks = (len(xp) - (R - 1)) // chunk
    # overlapping windows: chunk outputs each, R-1 samples of history
    idx = np.arange(nchunks)[:, None] * chunk + np.arange(chunk + R - 1)[None]
    out = []
    for b in range(0, nchunks, batch):
        xb = torch.from_numpy(xp[idx[b:b + batch]]).to(device)[:, None, :]
        out.append(model(xb)[:, 0, :].float().cpu().numpy().reshape(-1))
    return np.concatenate(out)[:n]
