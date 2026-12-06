# SPDX-License-Identifier: AGPL-3.0-only
"""
Piano2Vision H1, the end: ONNX files for the website, a parity check, the one-time test scores, timing, and the
send-h1 folder.

    python export_h1.py --run RUN --data DATA --teacher TEACHER.onnx --send SEND

1. For each student, its best averaged weights (chosen on the check pages only) become an ONNX file (opset 17)
   with the website's contract (input 'input' [n, 3, 320, 320] float32 0..255, output 'output' [n, 6, 320, 320]),
   weights stored as float16 and cast to float32 inside the graph like the shipped segnet.fp16w.onnx.
2. Parity: onnxruntime runs the file on real windows; it must give the same classes as PyTorch (with the same
   float16-rounded weights: at least 99.99 % of pixels; with the full-precision weights: at least 99.5 %).
3. Test pages (DeepScoresV2's test split, never used before), clean and as a fixed phone-photo view: pixel IoU per
   class for the teacher (against the answer key) and for each student (against the teacher and the answer key).
   The students are scored with exactly the numbers in their ONNX files.
4. Timing per 320 px window: onnxruntime on this laptop's processor (1 and 4 threads) and PyTorch on the GPU.
5. send-h1: the ONNX files in pieces of at most 3.4 MB, results-h1.json, NOTICE-h1.txt.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import shutil
import sys
import time

import numpy as np
import torch

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import h1data as D  # noqa: E402
import h1net as N  # noqa: E402
from train_h1 import STUDENTS, load_page  # noqa: E402

PIECE = 3_400_000


def log(*a):
    print(time.strftime("%H:%M:%S"), *a, flush=True)


def sha(path: str) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def split_file(path: str, out_dir: str) -> list[str]:
    data = open(path, "rb").read()
    base = os.path.basename(path)
    if len(data) <= PIECE:
        shutil.copyfile(path, os.path.join(out_dir, base))
        return [base]
    names = []
    for i in range(0, len(data), PIECE):
        n = f"{base}.part{i // PIECE + 1}"
        open(os.path.join(out_dir, n), "wb").write(data[i:i + PIECE])
        names.append(n)
    return names


def ort_session(path: str, threads: int):
    import onnxruntime as ort

    so = ort.SessionOptions()
    so.intra_op_num_threads = threads
    so.inter_op_num_threads = 1
    so.execution_mode = ort.ExecutionMode.ORT_SEQUENTIAL
    return ort.InferenceSession(path, so, providers=["CPUExecutionProvider"])


def ort_ms(path: str, threads: int, runs: int) -> float:
    s = ort_session(path, threads)
    x = np.random.default_rng(0).uniform(0, 255, (1, 3, 320, 320)).astype(np.float32)
    for _ in range(2):
        s.run(None, {"input": x})
    t = []
    for _ in range(runs):
        t0 = time.perf_counter()
        s.run(None, {"input": x})
        t.append(time.perf_counter() - t0)
    return float(np.median(t) * 1000)


@torch.no_grad()
def gpu_ms(net, device, batch: int = 32, runs: int = 20) -> float | None:
    if device.type != "cuda":
        return None
    x = torch.rand(batch, 3, 320, 320, device=device).mul(255).contiguous(memory_format=torch.channels_last)
    net = net.to(device).to(memory_format=torch.channels_last).eval()
    for _ in range(3):
        with torch.autocast("cuda", dtype=torch.float16):
            net(x)
    torch.cuda.synchronize()
    t0 = time.perf_counter()
    for _ in range(runs):
        with torch.autocast("cuda", dtype=torch.float16):
            net(x)
    torch.cuda.synchronize()
    return (time.perf_counter() - t0) / (runs * batch) * 1000


def r4(v):
    if isinstance(v, float):
        return round(v, 4)
    if isinstance(v, list):
        return [r4(x) for x in v]
    if isinstance(v, dict):
        return {k: r4(x) for k, x in v.items()}
    return v


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--run", required=True)
    ap.add_argument("--data", required=True)
    ap.add_argument("--teacher", required=True)
    ap.add_argument("--send", required=True)
    ap.add_argument("--test-pages", type=int, default=0, help="0 = all")
    ap.add_argument("--timing-runs", type=int, default=20)
    ap.add_argument("--device", default="cuda")
    a = ap.parse_args()
    device = torch.device(a.device if (a.device != "cuda" or torch.cuda.is_available()) else "cpu")
    os.makedirs(a.send, exist_ok=True)
    work = os.path.join(a.run, "export")
    os.makedirs(work, exist_ok=True)
    ready = json.load(open(os.path.join(a.data, "ready.json")))
    status = json.load(open(os.path.join(a.run, "status.json")))
    import onnxruntime as ort

    teacher = N.teacher_from_onnx(a.teacher).eval()
    res: dict = {"kit": "H1", "made": time.strftime("%Y-%m-%d %H:%M"), "teacher": {"file": os.path.basename(a.teacher), "sha256": sha(a.teacher),
                 "params": N.count_params(teacher), "gflop_per_window": round(N.flops_per_window(teacher) / 1e9, 3)},
                 "pages": {k: len(v) for k, v in ready.items()}, "training": {"steps": status["step"], "hours": status["trained_hours"], "batch": status.get("batch")},
                 "students": {}, "history": [{"step": h["step"], "hours": h["hours"], "tag": h["tag"],
                                              **{n: {"select": h["scores"][n].get("select"), "clean_vs_teacher": h["scores"][n]["clean"]["teacher"]["miou"],
                                                     "photo_vs_teacher": h["scores"][n]["photo"]["teacher"]["miou"], "clean_vs_gt": h["scores"][n]["clean"]["gt"]["miou"],
                                                     "photo_vs_gt": h["scores"][n]["photo"]["gt"]["miou"]} for n in STUDENTS}} for h in status["history"]]}
    # parity windows: real check-page windows, clean and photo, plus two noise windows
    g, l_ = load_page(a.data, "val", ready["val"][0])
    win, _ = D.tile_page(D.clahe(g), l_)
    pw, plab, _ = D.page_view(g, l_, np.random.default_rng(5), "photo")
    win2, _ = D.tile_page(pw, plab)
    rng = np.random.default_rng(1)
    par_x = np.concatenate([win[rng.permutation(len(win))[:6]], win2[rng.permutation(len(win2))[:6]], rng.integers(0, 256, (2, 320, 320)).astype(np.uint8)])
    par_in = np.repeat(par_x[:, None].astype(np.float32), 3, axis=1)

    nets = {}
    for name in STUDENTS:
        ck = torch.load(os.path.join(a.run, f"best_{name}.pt"), map_location="cpu", weights_only=False)
        s = N.SegUnet(tuple(ck["enc"]), tuple(ck["dec"]), bn=True)
        s.load_state_dict(ck["state"])
        s.eval()
        path = os.path.join(work, f"segnet-h1-{name}.fp16w.onnx")
        N.to_onnx(s, path, fp16_weights=True)
        f16 = N.fp16_rounded(s)
        sess = ort_session(path, 4)
        names_in = [i.name for i in sess.get_inputs()]
        names_out = [o.name for o in sess.get_outputs()]
        shp = sess.get_inputs()[0].shape
        onnx_out = np.concatenate([sess.run(None, {"input": par_in[i:i + 4]})[0] for i in range(0, len(par_in), 4)])
        with torch.no_grad():
            pt16 = f16(torch.from_numpy(par_in)).numpy()
            pt32 = s(torch.from_numpy(par_in)).numpy()
        parity = {"windows": len(par_in), "max_abs_logit_diff_vs_pytorch_same_weights": float(np.abs(onnx_out - pt16).max()),
                  "class_agreement_vs_pytorch_same_weights": float((onnx_out.argmax(1) == pt16.argmax(1)).mean()),
                  "class_agreement_vs_pytorch_full_precision": float((onnx_out.argmax(1) == pt32.argmax(1)).mean()),
                  "input": names_in, "output": names_out, "input_shape": [str(d) for d in shp], "output_shape": list(onnx_out.shape[1:])}
        ok = (names_in == ["input"] and names_out == ["output"] and list(onnx_out.shape[1:]) == [6, 320, 320]
              and parity["class_agreement_vs_pytorch_same_weights"] >= 0.9999 and parity["class_agreement_vs_pytorch_full_precision"] >= 0.995)
        parity["passed"] = bool(ok)
        log(f"{name}: wrote {os.path.basename(path)} ({os.path.getsize(path) / 1e6:.2f} MB); parity: {json.dumps(r4(parity))}")
        if not ok:
            raise SystemExit(f"parity check failed for {name}")
        nets[name] = f16
        res["students"][name] = {"start": ck.get("init"), "widths": {"encoder": list(ck["enc"]), "decoder": list(ck["dec"])}, "params": N.count_params(s),
                                 "gflop_per_window": round(N.flops_per_window(N.SegUnet(tuple(ck["enc"]), tuple(ck["dec"]))) / 1e9, 3),
                                 "file": os.path.basename(path), "bytes": os.path.getsize(path), "sha256": sha(path),
                                 "chosen_at": {"step": ck.get("step"), **{k: v for k, v in status["best"].get(name, {}).items() if k in ("hours", "select")}},
                                 "check_scores_when_chosen": r4(status["best"].get(name, {}).get("scores")), "parity": r4(parity)}

    # test pages: scored once
    names = ready["test"][: a.test_pages] if a.test_pages else ready["test"]
    log(f"scoring {len(names)} test pages, clean and photo (teacher and the students)")
    dev_nets = {k: v.to(device) for k, v in nets.items()}
    teacher_d = teacher.to(device)
    conf: dict = {}
    t0 = time.time()
    for i, name in enumerate(names):
        g, l_ = load_page(a.data, "test", name)
        rng = np.random.default_rng(int.from_bytes(name.encode()[-8:], "little") % (2 ** 32) + 17)
        for kind, img, lab in (("clean", D.clahe(g), l_), ("photo", *D.page_view(g, l_, rng, "photo")[:2])):
            w, ref = D.tile_page(img, lab)
            t = _pred(teacher_d, w, device)
            conf[("teacher", kind, "gt")] = conf.get(("teacher", kind, "gt"), 0) + D.confusion(t, ref)
            for n_, net in dev_nets.items():
                p = _pred(net, w, device)
                conf[(n_, kind, "teacher")] = conf.get((n_, kind, "teacher"), 0) + D.confusion(p, t)
                conf[(n_, kind, "gt")] = conf.get((n_, kind, "gt"), 0) + D.confusion(p, ref)
        if (i + 1) % 50 == 0:
            log(f"{i + 1}/{len(names)} test pages ({time.time() - t0:.0f} s)")
    test = {}
    for (n_, kind, against), c in conf.items():
        ious = D.iou_from_confusion(c)
        test.setdefault(n_, {}).setdefault(kind, {})[against] = {"iou": r4(ious), "miou": r4(D.mean_iou(ious)),
                                                                 "pixel_agreement": r4(float(np.trace(c) / c.sum()))}
    res["test"] = {"pages": len(names), "classes": N.CLASS_NAMES, "note": "IoU per class 0..5; miou = mean of classes 1-5. "
                   "The teacher was trained by homr on a random 90 % of all DeepScoresV2 dense pages (train and test), so its "
                   "answer-key scores on these pages are flattered.", **test}

    # timing
    log("timing (onnxruntime on the processor, PyTorch on the GPU)")
    timing = {"teacher": {"onnx_cpu_1_thread_ms": ort_ms(a.teacher, 1, a.timing_runs), "onnx_cpu_4_threads_ms": ort_ms(a.teacher, 4, a.timing_runs),
                          "gpu_fp16_ms": gpu_ms(N.teacher_from_onnx(a.teacher), device)}}
    for name in STUDENTS:
        path = os.path.join(work, f"segnet-h1-{name}.fp16w.onnx")
        timing[name] = {"onnx_cpu_1_thread_ms": ort_ms(path, 1, a.timing_runs), "onnx_cpu_4_threads_ms": ort_ms(path, 4, a.timing_runs),
                        "gpu_fp16_ms": gpu_ms(nets[name], device)}
    res["timing_ms_per_window"] = r4(timing)
    res["timing_note"] = "median of single-window runs after warm-up; the website's speed (onnxruntime-web, WASM) is measured afterwards, not here"
    try:
        import platform

        res["machine"] = {"cpu": platform.processor(), "gpu": torch.cuda.get_device_name(0) if torch.cuda.is_available() else None,
                          "torch": torch.__version__, "onnxruntime": ort.__version__}
    except Exception:  # noqa: BLE001
        pass
    for k, v in timing.items():
        log(f"  {k}: {json.dumps(r4(v))}")

    # send folder
    for name in STUDENTS:
        path = os.path.join(work, f"segnet-h1-{name}.fp16w.onnx")
        res["students"][name]["pieces"] = split_file(path, a.send)
    res["join"] = "join the pieces in order (part1, part2, ...) and check the sha256 above"
    json.dump(res, open(os.path.join(a.send, "results-h1.json"), "w"), indent=1)
    for f in ("NOTICE-h1.txt", "LICENSE-AGPL-3.0.txt"):
        if os.path.exists(os.path.join(HERE, f)):
            shutil.copyfile(os.path.join(HERE, f), os.path.join(a.send, f))
    log("test scores (mean IoU of classes 1-5; clean / photo):")
    log(f"  teacher vs answer key: {test['teacher']['clean']['gt']['miou']:.4f} / {test['teacher']['photo']['gt']['miou']:.4f}")
    for name in STUDENTS:
        log(f"  {name}: vs teacher {test[name]['clean']['teacher']['miou']:.4f} / {test[name]['photo']['teacher']['miou']:.4f}; "
            f"vs answer key {test[name]['clean']['gt']['miou']:.4f} / {test[name]['photo']['gt']['miou']:.4f}")
    log(f"wrote {a.send}")


@torch.no_grad()
def _pred(net, windows: np.ndarray, device, batch: int = 32) -> np.ndarray:
    out = []
    for i in range(0, len(windows), batch):
        x = torch.from_numpy(windows[i:i + batch]).to(device).float()[:, None].expand(-1, 3, -1, -1).contiguous()
        out.append(net(x).argmax(1).to(torch.uint8).cpu().numpy())
    return np.concatenate(out)


if __name__ == "__main__":
    main()
