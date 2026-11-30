"""
Python reference for the guitar transcription port (src/lib/guitar/transcribe): runs Guitab's own
pipeline (guitab.audio.load_audio / compute_cqt, guitab.inference.predict / extract_notes) with an
exported .onnx tab model through onnxruntime, and writes the notes plus samples of the feature and of
the model's probabilities as JSON, for tests/unit/guitarParity.test.ts.

    python -I tests/guitar/parity_ref.py --guitab GUITAB_REPO --libs EXTRA_SITE_DIRS \
        --model model.onnx [--json model.json] --wav clip.wav --out ref.json [--pab DIR]

A model with a pitch-axis branch (outputs pitch_onset / pitch_frame) whose .json has a "rescue" block also gets
the pitch rescue: --pab names the folder with the training kit's pab12.py (day 12, MIT), whose predict12 stitches
the pitch outputs like tab / onset and whose rescue_notes is the rule the app ports (src/lib/guitar/transcribe/
rescue.ts); the added notes are written as "rescued".

--libs: extra directories put on sys.path first (e.g. folders with librosa 0.11.0 and onnxruntime),
':'-separated. Use librosa 0.11.0, the version the models were trained with (Guitab pins it): librosa
1.0 computes a different CQT.
The model's .json (decoding settings such as {"onset": 0.65}) is applied on top of DEFAULT_PARAMS, as
the app does. Nothing here is shipped; Guitab is MIT (Daniele Morotti).
"""

import argparse
import json
import os
import sys


class OnnxModel:
    """An exported .onnx tab model behind the interface guitab.inference.predict expects (its outputs are
    probabilities; predict applies softmax / sigmoid, so log-probabilities / logits are passed back)."""

    def __init__(self, path, n_classes):
        import onnxruntime as ort

        self.sess = ort.InferenceSession(path, providers=["CPUExecutionProvider"])
        self.n_classes = n_classes
        names = {o.name for o in self.sess.get_outputs()}
        self.pitch = "pitch_onset" in names and "pitch_frame" in names

    def __call__(self, x):
        import numpy as np
        import torch

        names = ["tab", "onset"] + (["pitch_onset", "pitch_frame"] if self.pitch else [])
        outs = [[] for _ in names]
        for i in range(x.shape[0]):
            for j, v in enumerate(self.sess.run(names, {"x": x[i : i + 1].cpu().numpy().astype(np.float32)})):
                outs[j].append(v)
        logit = lambda v: (lambda q: torch.log(q / (1 - q)))(torch.from_numpy(np.concatenate(v)).clamp(1e-7, 1 - 1e-7))
        t = torch.from_numpy(np.concatenate(outs[0])).clamp(min=1e-12)
        res = {"tab": t.log(), "onset": logit(outs[1])}
        if self.pitch:
            res["pitch_onset48"] = logit(outs[2])
            res["pitch_frame48"] = logit(outs[3])
        return res


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--guitab", required=True)
    ap.add_argument("--libs", default="")
    ap.add_argument("--model", required=True)
    ap.add_argument("--json")
    ap.add_argument("--wav", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--pab", default="")
    a = ap.parse_args()
    sys.path[:0] = [p for p in a.libs.split(":") if p] + [a.guitab]
    import librosa
    import numpy as np
    import onnxruntime as ort

    from guitab.audio import compute_cqt, load_audio
    from guitab.inference import DEFAULT_PARAMS, extract_notes, predict

    meta_path = a.json or a.model.rsplit(".", 1)[0] + ".json"
    meta = json.load(open(meta_path)) if os.path.exists(meta_path) else {}
    classes = int(meta.get("tab_classes", int(meta.get("frets", 20)) + 1))
    params = {**DEFAULT_PARAMS, **{k: v for k, v in meta.items() if k in DEFAULT_PARAMS}}

    y = load_audio(a.wav)
    feat = compute_cqt(y)
    model = OnnxModel(a.model, classes)
    tab, onset = predict(model, feat, "cpu")
    notes = extract_notes(tab, onset, params)
    rescued = None
    if model.pitch and isinstance(meta.get("rescue"), dict):
        if not a.pab:
            raise SystemExit("this model has a pitch rescue: pass --pab (the folder with pab12.py)")
        sys.path.insert(0, a.pab)
        import pab12

        _, _, pon, pfr = pab12.predict12(model, feat, "cpu")
        fps = 22050 / 256
        rescued = pab12.rescue_notes(notes, tab, pon, pfr, fps, {k: v for k, v in meta["rescue"].items() if k in pab12.RESCUE_DEFAULT})

    rng = np.random.default_rng(0)
    T = feat.shape[0]
    fi = rng.integers(0, T * feat.shape[1], 2000)
    oi = rng.integers(0, T * 6, 1000)
    ti = rng.integers(0, T * 6 * classes, 2000)
    out = {
        "onnxruntime": ort.__version__,
        "librosa": librosa.__version__,
        "params": params,
        "frames": int(T),
        "samples": int(len(y)),
        "notes": [{k: (float(v) if isinstance(v, (float, np.floating)) else int(v)) for k, v in n.items()} for n in notes],
        **({"rescue": meta["rescue"], "rescued": [{k: (float(v) if isinstance(v, (float, np.floating)) else int(v)) for k, v in n.items()} for n in rescued]} if rescued is not None else {}),
        "feature": [[int(i), round(float(feat.reshape(-1)[i]), 8)] for i in fi],
        "onset": [[int(i), round(float(onset.reshape(-1)[i]), 8)] for i in oi],
        "tab": [[int(i), round(float(tab.reshape(-1)[i]), 8)] for i in ti],
    }
    with open(a.out, "w") as fh:
        json.dump(out, fh)
    print(f"{len(notes)} notes{f' + {len(rescued)} rescued' if rescued is not None else ''}, {T} frames -> {a.out}")


if __name__ == "__main__":
    main()
