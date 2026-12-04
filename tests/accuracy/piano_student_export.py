"""
Export the small piano models ("Fast" and "Normal" piano solo, src/lib/pianoSpecialist) to ONNX for the browser.

They are students of the high-accuracy piano model (ByteDance's note model, pti_export.py): one shared
conv + GRU network instead of its four, trained to copy its answers (and MAESTRO's exact MIDI) on MAESTRO v3.0.0's
train split, with room / phone / noise changes on the student's input. The training kit (P1) ran on the owner's
laptop; it produced the float16 weights this script reads. Same interface as the big model, so the app's
segmenting and post-processing are shared:

    input "audio" [1, 160000] float32 (10 s, 16 kHz mono) -> "frame", "onset", "offset", "velocity" [1, 1001, 88]

    server/.venv/bin/python tests/accuracy/piano_student_export.py WEIGHTS.fp16.safetensors {s|m|l} OUT.onnx [--check AUDIO.wav]

Weights stored as float16 and the STFT basis computed in the graph, exactly as pti_export.py does for the big
model (its to_fp16_storage is reused). --check compares the ONNX file with the PyTorch model on 10 s of a
recording. Weights: CC BY-NC-SA 4.0 (trained on MAESTRO, CC BY-NC-SA 4.0; public/models/piano-student/LICENSE).
"""
from __future__ import annotations

import argparse
import hashlib
import math
import os
import sys
import tempfile

import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

SR, N_FFT, HOP, MELS, FMIN, FMAX, KEYS, SEG = 16000, 2048, 160, 229, 30.0, 8000.0, 88, 160000

STUDENTS = {
    # conv channels per block (each halves the mel axis: 229 -> 114 -> 57 -> 28 -> 14), frame features, shared
    # GRU size, conditioning GRU size
    "s": {"ch": [16, 24, 32, 48], "fc": 256, "gru": 128, "cond": 48},
    "m": {"ch": [24, 32, 48, 64], "fc": 384, "gru": 192, "cond": 64},
    "l": {"ch": [32, 48, 64, 96], "fc": 512, "gru": 256, "cond": 64},
}


class LogMel(nn.Module):
    """The big model's front end: |STFT|^2 (n_fft 2048, hop 160, periodic Hann, reflect padding) as two Conv1d (the
    names conv_real / conv_imag are what pti_export.to_fp16_storage replaces with the in-graph basis), 229 librosa
    mel bins 30-8000 Hz, 10 log10(max(x, 1e-10))."""

    def __init__(self):
        super().__init__()
        import librosa

        n = torch.arange(N_FFT, dtype=torch.float64)
        k = torch.arange(N_FFT // 2 + 1, dtype=torch.float64)
        ang = 2 * math.pi * torch.outer(k, n) / N_FFT
        w = torch.hann_window(N_FFT, periodic=True, dtype=torch.float64)
        self.conv_real = nn.Conv1d(1, N_FFT // 2 + 1, N_FFT, stride=HOP, bias=False)
        self.conv_imag = nn.Conv1d(1, N_FFT // 2 + 1, N_FFT, stride=HOP, bias=False)
        with torch.no_grad():
            self.conv_real.weight.copy_((torch.cos(ang) * w).float()[:, None, :])
            self.conv_imag.weight.copy_((-torch.sin(ang) * w).float()[:, None, :])
        mel = librosa.filters.mel(sr=SR, n_fft=N_FFT, n_mels=MELS, fmin=FMIN, fmax=FMAX).astype(np.float32)
        self.register_buffer("melW", torch.from_numpy(mel.T.copy()), persistent=False)

    def forward(self, x):
        xp = F.pad(x[:, None, :], (N_FFT // 2, N_FFT // 2), mode="reflect")
        re, im = self.conv_real(xp), self.conv_imag(xp)
        p = (re * re + im * im).transpose(1, 2)
        return 10.0 * torch.log10(torch.clamp(torch.matmul(p, self.melW), min=1e-10))


class ConvBlock(nn.Module):
    def __init__(self, cin, cout):
        super().__init__()
        self.conv1 = nn.Conv2d(cin, cout, 3, 1, 1, bias=False)
        self.conv2 = nn.Conv2d(cout, cout, 3, 1, 1, bias=False)
        self.bn1 = nn.BatchNorm2d(cout, 0.01)  # eps 0.01, like the big model
        self.bn2 = nn.BatchNorm2d(cout, 0.01)

    def forward(self, x):
        x = F.relu(self.bn1(self.conv1(x)))
        x = F.relu(self.bn2(self.conv2(x)))
        return F.avg_pool2d(x, kernel_size=(1, 2))


class Student(nn.Module):
    """Shared conv stack + bidirectional GRU; onset refined from (onset, velocity) and frame from (frame, onset,
    offset) by small GRUs whose output is added to the first guess (the big model's layout, narrower)."""

    def __init__(self, ch, fc, gru, cond):
        super().__init__()
        self.logmel = LogMel()
        self.bn0 = nn.BatchNorm2d(MELS, 0.01)
        blocks, cin = [], 1
        for c in ch:
            blocks.append(ConvBlock(cin, c))
            cin = c
        self.blocks = nn.ModuleList(blocks)
        freq = MELS
        for _ in ch:
            freq //= 2
        self.fc5 = nn.Linear(ch[-1] * freq, fc, bias=False)
        self.bn5 = nn.BatchNorm1d(fc, momentum=0.01)
        self.gru = nn.GRU(fc, gru, num_layers=1, batch_first=True, bidirectional=True)
        h = 2 * gru
        self.frame0 = nn.Linear(h, KEYS)
        self.onset0 = nn.Linear(h, KEYS)
        self.offset = nn.Linear(h, KEYS)
        self.velocity = nn.Linear(h, KEYS)
        self.onset_gru = nn.GRU(KEYS * 2, cond, batch_first=True, bidirectional=True)
        self.onset_fc = nn.Linear(2 * cond, KEYS)
        self.frame_gru = nn.GRU(KEYS * 3, cond, batch_first=True, bidirectional=True)
        self.frame_fc = nn.Linear(2 * cond, KEYS)

    def forward(self, audio):
        x = self.logmel(audio)[:, None]
        x = self.bn0(x.transpose(1, 3)).transpose(1, 3)
        for b in self.blocks:
            x = b(x)
        x = x.transpose(1, 2).flatten(2)
        x = F.relu(self.bn5(self.fc5(x).transpose(1, 2)).transpose(1, 2))
        x, _ = self.gru(x)
        f0_l, o0_l = self.frame0(x), self.onset0(x)
        frame0, onset0 = torch.sigmoid(f0_l), torch.sigmoid(o0_l)
        offset = torch.sigmoid(self.offset(x))
        vel = torch.sigmoid(self.velocity(x))
        y, _ = self.onset_gru(torch.cat((onset0, (onset0 + 1e-6) ** 0.5 * vel), dim=2))
        onset = torch.sigmoid(o0_l + self.onset_fc(y))
        y, _ = self.frame_gru(torch.cat((frame0, onset, offset), dim=2))
        frame = torch.sigmoid(f0_l + self.frame_fc(y))
        return frame, onset, offset, vel


def load_student(weights: str, name: str) -> Student:
    from safetensors.torch import load_file

    m = Student(**STUDENTS[name])
    sd = {k: v.float() for k, v in load_file(weights).items() if not k.startswith("logmel.")}
    missing, unexpected = m.load_state_dict(sd, strict=False)
    missing = [k for k in missing if not k.startswith("logmel.") and not k.endswith("num_batches_tracked")]
    if missing or unexpected:
        sys.exit(f"weights do not fit student {name}: missing {missing[:5]} unexpected {unexpected[:5]}")
    return m.eval()


def main() -> None:
    from pti_export import to_fp16_storage

    ap = argparse.ArgumentParser()
    ap.add_argument("weights")
    ap.add_argument("name", choices=sorted(STUDENTS))
    ap.add_argument("out")
    ap.add_argument("--check", help="a recording: compare ONNX and PyTorch on 10 s of it (from 30 s in)")
    a = ap.parse_args()
    m = load_student(a.weights, a.name)
    with tempfile.TemporaryDirectory() as tmp:
        fp32 = os.path.join(tmp, "fp32.onnx")
        with torch.no_grad():
            torch.onnx.export(m, (torch.zeros(1, SEG),), fp32, input_names=["audio"], output_names=["frame", "onset", "offset", "velocity"],
                              opset_version=17, dynamo=False, do_constant_folding=True)
        stats = to_fp16_storage(fp32, a.out, "graph")
    import onnx

    model = onnx.load(a.out)
    model.doc_string = (f"Piano2Vision small piano model '{a.name}': a student of ByteDance's high-resolution piano transcription note model "
                        "(Kong et al. 2021), trained on MAESTRO v3.0.0 (CC BY-NC-SA 4.0). Weights CC BY-NC-SA 4.0. Weights stored as float16, "
                        "STFT basis computed in the graph.")
    onnx.save(model, a.out)
    data = open(a.out, "rb").read()
    print(f"{a.out}: {len(data):,} bytes, sha256 {hashlib.sha256(data).hexdigest()}")
    print("values stored as float16 / float32 / computed:", stats["fp16"], stats["fp32"], stats["dropped"],
          "| in-graph STFT basis max abs diff %.2e" % stats.get("basis_max_abs_diff", float("nan")))
    if a.check:
        import onnxruntime as ort
        from acclib import load_audio

        y = load_audio(a.check, SR, mono=False).mean(axis=0).astype(np.float32)[30 * SR: 30 * SR + SEG]
        y = np.pad(y, (0, SEG - len(y)))[None]
        with torch.no_grad():
            ref = [t.numpy() for t in m(torch.from_numpy(y))]
        got = ort.InferenceSession(a.out, providers=["CPUExecutionProvider"]).run(None, {"audio": y})
        for n, r, g in zip(("frame", "onset", "offset", "velocity"), ref, got):
            print(f"  {n}: max abs diff {np.abs(r - g).max():.2e}, thresholded agreement {np.mean((r > 0.3) == (g > 0.3)):.6f}")


if __name__ == "__main__":
    main()
