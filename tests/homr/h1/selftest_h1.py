# SPDX-License-Identifier: AGPL-3.0-only
"""
Piano2Vision H1 self-test (a few minutes, no internet, works without a GPU): every step on tiny made-up pages.

1. The teacher rebuilt in PyTorch gives the same output as homr's ONNX file (onnxruntime) on two windows.
2. The answer-key masks follow homr's rules (hollow noteheads filled, staff lines thickened, bar lines with the
   stems, braces and long unlabeled vertical lines as class 5, ledger lines not labeled).
3. The students start as the teacher cut down to its strongest channels, with the expected size.
4. The data step reads a small archive shaped like DeepScoresV2's dense archive, served by a local web server that
   drops the connection halfway: download continues, md5 checked, pages land in train / val / test.
5. Training: 3 steps for all three students (teacher on the processor), check-page scores, best weights kept; then
   2 more steps after a restart (continues from step 3).
6. Export: ONNX files, parity check, test-page scores, timing, the send folder.

    python selftest_h1.py --teacher TEACHER.onnx [--keep]
"""
from __future__ import annotations

import argparse
import hashlib
import http.server
import io
import json
import os
import shutil
import subprocess
import sys
import tarfile
import tempfile
import threading

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import cv2  # noqa: E402
import torch  # noqa: E402

import h1data as D  # noqa: E402
import h1net as N  # noqa: E402

ok_all = True


def check(cond: bool, msg: str) -> None:
    global ok_all
    print(("ok   " if cond else "FAIL ") + msg, flush=True)
    ok_all &= bool(cond)


# ------------------------------------------------------------------ made-up pages


def made_up_page(rng: np.random.Generator, w: int = 1000, h: int = 420) -> tuple[np.ndarray, np.ndarray]:
    """A white page with two 5-line staffs and a few symbols (black), and its DeepScoresV2-style class map."""
    img = np.full((h, w), 255, np.uint8)
    seg = np.zeros((h, w), np.uint8)

    def put(mask: np.ndarray, cls: int) -> None:
        img[mask] = 0
        seg[mask] = cls

    tops = [70, 250]
    sp = 12
    for t in tops:
        m = np.zeros_like(img, bool)
        for k in range(5):
            m[t + k * sp, 40:w - 40] = True
        put(m, 165)  # staff
        bar = np.zeros_like(img, bool)
        bar[t:t + 4 * sp + 1, w - 41:w - 39] = True
        put(bar, 3)  # bar line
        clef = np.zeros((h, w), np.uint8)
        cv2.ellipse(clef, (60, t + 2 * sp), (8, 26), 0, 0, 360, 1, -1)
        put(clef > 0, 10)
        sharp = np.zeros((h, w), np.uint8)
        cv2.rectangle(sharp, (85, t + sp), (93, t + 3 * sp), 1, 2)
        put(sharp > 0, 74)
        x = 130
        while x < w - 80:
            y = t + int(rng.integers(0, 9)) * sp // 2
            head = np.zeros((h, w), np.uint8)
            hollow = rng.random() < 0.4
            cv2.ellipse(head, (x, y), (7, 5), -20, 0, 360, 1, 2 if hollow else -1)
            put(head > 0, 39 if hollow else 35)
            stem = np.zeros_like(img, bool)
            stem[y - 35:y, x + 6:x + 8] = True
            put(stem & (seg == 0), 52)
            x += int(rng.integers(45, 70))
        ledger = np.zeros_like(img, bool)
        ledger[t - sp, 300:320] = True
        put(ledger, 2)
    brace = np.zeros((h, w), np.uint8)
    cv2.ellipse(brace, (25, (tops[0] + tops[1] + 4 * sp) // 2), (5, 110), 0, 0, 360, 1, -1)
    put(brace > 0, 1)
    line = np.zeros_like(img, bool)
    line[tops[0]:tops[1] + 4 * sp + 1, 38:40] = True  # a system line joining both staffs, not labeled
    img[line] = 0
    return img, seg


def png_bytes(a: np.ndarray, palette: bool = False) -> bytes:
    """PNG bytes; with palette=True a palette image whose pixel values are the class numbers (like *_seg.png)."""
    from PIL import Image

    b = io.BytesIO()
    if palette:
        im = Image.frombytes("P", (a.shape[1], a.shape[0]), np.ascontiguousarray(a, np.uint8).tobytes())
        im.putpalette([v for i in range(256) for v in ((i * 37) % 256, (i * 91) % 256, (i * 151) % 256)])
    else:
        im = Image.fromarray(a)
    im.save(b, format="PNG")
    return b.getvalue()


def make_archive(path: str) -> dict:
    rng = np.random.default_rng(3)
    train = [f"lg-{1000 + p}-aug-{font}--page-1.png" for p in range(4) for font in ("emmentaler", "gonville")]
    test = ["lg-2001-aug-lilyjazz--page-1.png", "lg-2002-aug-beethoven--page-1.png"]
    members = []
    for js, names in (("deepscores_train.json", train), ("deepscores_test.json", test)):
        body = {"info": {}, "categories": {}, "images": [{"id": i, "filename": n, "width": 1000, "height": 420} for i, n in enumerate(names)]}
        members.append((f"ds2_dense/{js}", json.dumps(body).encode()))
    for n in train + test:
        img, seg = made_up_page(rng)
        rgb = np.repeat(img[..., None], 3, 2)
        members.append((f"ds2_dense/instance/{n[:-4]}_inst.png", png_bytes(seg)))
        members.append((f"ds2_dense/segmentation/{n[:-4]}_seg.png", png_bytes(seg, palette=True)))
        members.append((f"ds2_dense/images/{n}", png_bytes(rgb)))
    members.append(("ds2_dense/images/../../evil.png", b"x"))
    with tarfile.open(path, "w:gz") as tf:
        for name, data in members:
            ti = tarfile.TarInfo(name)
            ti.size = len(data)
            tf.addfile(ti, io.BytesIO(data))
    return {"train": train, "test": test}


class Server(http.server.BaseHTTPRequestHandler):
    """Serves one file with Range support; the first full download is cut off halfway."""

    data = b""
    cut = True

    def log_message(self, *a):
        pass

    def do_GET(self):
        rng = self.headers.get("Range")
        start = int(rng.split("=")[1].split("-")[0]) if rng else 0
        body = self.data[start:]
        self.send_response(206 if rng else 200)
        self.send_header("Content-Length", str(len(body)))
        if rng:
            self.send_header("Content-Range", f"bytes {start}-{len(self.data) - 1}/{len(self.data)}")
        self.end_headers()
        if not rng and Server.cut:
            Server.cut = False
            self.wfile.write(body[: len(body) // 2])
            self.wfile.flush()
            self.connection.shutdown(2)
            return
        self.wfile.write(body)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--teacher", required=True)
    ap.add_argument("--keep", action="store_true")
    a = ap.parse_args()
    torch.set_num_threads(max(1, min(4, os.cpu_count() or 1)))
    py = sys.executable
    tmp = tempfile.mkdtemp(prefix="h1test-")
    print("working in", tmp, flush=True)
    rng = np.random.default_rng(0)

    # 1. teacher parity
    import onnxruntime as ort

    teacher = N.teacher_from_onnx(a.teacher)
    img, seg = made_up_page(rng)
    gray, lab = D.resize_page(img), cv2.resize(seg, (1920, round(420 * 1920 / 1000)), interpolation=cv2.INTER_NEAREST)
    win, _ = D.tile_page(D.clahe(gray), lab)
    x = np.repeat(win[[1, 7]][:, None].astype(np.float32), 3, 1)
    ref = ort.InferenceSession(a.teacher, providers=["CPUExecutionProvider"]).run(None, {"input": x})[0]
    with torch.no_grad():
        out = teacher(torch.from_numpy(x)).numpy()
    agree = float((out.argmax(1) == ref.argmax(1)).mean())
    check(np.abs(out - ref).max() < 0.05 * max(1.0, np.abs(ref).max()) and agree > 0.9999,
          f"teacher in PyTorch = homr's ONNX file: largest difference {np.abs(out - ref).max():.2e} (values up to {np.abs(ref).max():.0f}), same class {100 * agree:.3f} % of pixels")
    check(N.count_params(teacher) == 14_323_142 and abs(N.flops_per_window(teacher) / 1e9 - 17.02) < 0.05,
          f"teacher size: {N.count_params(teacher):,} numbers, {N.flops_per_window(teacher) / 1e9:.2f} GFLOP per window")
    found = np.bincount(ref.argmax(1).ravel(), minlength=6)
    check(found[4] > 0 and found[2] > 0, f"the teacher finds staff lines and noteheads on a made-up page (pixels per class {found.tolist()})")

    # 2. answer-key masks
    rgb = np.repeat(img[..., None], 3, 2)
    L = D.build_label(rgb, seg)
    hollow = (seg == 39).astype(np.uint8)
    filled = D.fill_hole(seg, 39)
    inside = (filled == 1) & (hollow == 0)
    check(inside.sum() > 0 and (L[inside & (seg == 0)] == 2).mean() > 0.6, f"hollow noteheads are filled in ({int(inside.sum())} pixels inside them become noteheads)")
    staff_rows = np.nonzero((seg == 165).any(1))[0]
    check(np.all(L[staff_rows[0] - 1, 200:210] == 4) and np.all(L[staff_rows[0] + 1, 200:210] == 4), "staff lines are thickened by one pixel (homr's 3 x 3 dilation)")
    check((L[seg == 52] == 1).mean() > 0.8, "stems are class 1")
    check((L[seg == 3] != 0).all() and (L[seg == 3] == 1).mean() > 0.5, "bar lines are class 1 (with the stems)")
    check((L[seg == 10] == 3).mean() > 0.8 and (L[seg == 74] == 3).mean() > 0.8, "clefs and accidentals are class 3")
    joined = np.zeros_like(seg, bool)
    joined[70:250, 38:40] = True
    check((L[joined & (seg == 0)] == 5).mean() > 0.9 and (L[seg == 1] == 5).all(), "braces and the long unlabeled system line are class 5")
    check((L[seg == 2] == 0).all(), "ledger lines are not labeled (as in homr)")

    # 3. students
    calib = torch.from_numpy(win[:4]).float()[:, None].expand(-1, 3, -1, -1).contiguous()
    for name, top in (("half", 0.30), ("quarter", 0.10)):
        enc, dec = N.widths(name)
        s = N.student_from_teacher(teacher, enc, dec, calib)
        cut = N.folded(s)
        with torch.no_grad():
            d = (s.eval()(calib) - cut(calib)).abs().max().item()
            s.train()
            d_train = (s(calib) - cut(calib)).abs().max().item() / max(1.0, cut(calib).abs().max().item())
        fl = N.flops_per_window(s) / N.flops_per_window(teacher)
        check(fl < top and d < 1e-2 and d_train < 1e-3, f"student {name}: {N.count_params(s):,} numbers, {100 * fl:.1f} % of the teacher's work; "
              f"starts as the cut-down teacher (difference {d:.1e}; in training mode {d_train:.1e} of the output's size)")

    # 4. the data step
    arch = os.path.join(tmp, "ds2_dense.tar.gz")
    names = make_archive(arch)
    Server.data = open(arch, "rb").read()
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Server)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    url = f"http://127.0.0.1:{srv.server_address[1]}/ds2_dense.tar.gz"
    data = os.path.join(tmp, "data")
    md5 = hashlib.md5(Server.data).hexdigest()
    r = subprocess.run([py, os.path.join(HERE, "prep_h1.py"), data, "--workers", "2", "--url", url, "--size", str(len(Server.data)), "--md5", md5],
                       capture_output=True, text=True, timeout=900)
    print(r.stdout[-2500:], r.stderr[-2500:])
    srv.shutdown()
    check(r.returncode == 0 and os.path.exists(os.path.join(data, "prep.done")), "data step finished")
    check("interrupted" in r.stdout, "the dropped connection was picked up again")
    ready = json.load(open(os.path.join(data, "ready.json"))) if os.path.exists(os.path.join(data, "ready.json")) else {}
    tr, va, te = set(ready.get("train", [])), set(ready.get("val", [])), set(ready.get("test", []))
    piece = lambda n: n.split("-aug-")[0]  # noqa: E731
    check(te == set(names["test"]) and (tr | va) == set(names["train"]) and va and tr and not ({piece(n) for n in tr} & {piece(n) for n in va}),
          f"splits: {len(tr)} train, {len(va)} val (whole pieces: {sorted({piece(n) for n in va})}), {len(te)} test pages")
    check(not os.path.exists(os.path.join(tmp, "evil.png")) and not os.path.exists(os.path.join(data, "raw")), "only plain page files were unpacked; the unpacked originals were removed")
    if tr:
        g, l_ = cv2.imread(os.path.join(data, "pages", "train", sorted(tr)[0][:-4] + ".png"), 0), cv2.imread(os.path.join(data, "pages", "train", sorted(tr)[0][:-4] + ".lab.png"), 0)
        check(g.shape == (806, 1920) and l_.shape == g.shape and set(np.unique(l_)) <= set(range(6)) and (l_ == 4).sum() > 0,
              f"pages are 1920 px wide with masks of classes 0-5 ({g.shape[1]} x {g.shape[0]}, classes {sorted(np.unique(l_).tolist())})")
        r2 = np.random.default_rng(1)
        for kind in ("clean", "scan", "photo"):
            v, m, _ = D.page_view(g, l_, r2, kind)
            check(v.shape == m.shape and v.shape[1] == 1920 and v.dtype == np.uint8 and (m == 4).sum() > 0, f"page view '{kind}': {v.shape[1]} x {v.shape[0]}, mask kept")

    # 5. training
    out = os.path.join(tmp, "run")
    base = [py, os.path.join(HERE, "train_h1.py"), "--data", data, "--teacher", a.teacher, "--out", out, "--batch", "2", "--device", "cpu",
            "--check-pages", "1", "--eval-min", "1000", "--workers", "1", "--hours", "1"]
    r = subprocess.run(base + ["--max-steps", "3"], capture_output=True, text=True, timeout=1800)
    print(r.stdout[-3000:], r.stderr[-3000:])
    st = json.load(open(os.path.join(out, "status.json"))) if os.path.exists(os.path.join(out, "status.json")) else {}
    check(r.returncode == 0 and st.get("step") == 3 and all(os.path.exists(os.path.join(out, f"best_{n}.pt")) for n in ("half", "quarter", "half-r"))
          and len(st.get("history", [])) == 2, "training: starting scores, 3 steps for all students, scores, best weights kept")
    os.remove(os.path.join(out, "train.done"))
    r = subprocess.run(base + ["--max-steps", "5"], capture_output=True, text=True, timeout=1800)
    print(r.stdout[-1500:], r.stderr[-1500:])
    st = json.load(open(os.path.join(out, "status.json"))) if os.path.exists(os.path.join(out, "status.json")) else {}
    check(r.returncode == 0 and st.get("step") == 5 and "step 5" in r.stdout and len(st.get("history", [])) == 3, "training continues after a restart (steps 4-5)")

    # 6. export
    send = os.path.join(tmp, "send-h1")
    r = subprocess.run([py, os.path.join(HERE, "export_h1.py"), "--run", out, "--data", data, "--teacher", a.teacher, "--send", send,
                        "--device", "cpu", "--timing-runs", "2"], capture_output=True, text=True, timeout=1800)
    print(r.stdout[-3000:], r.stderr[-3000:])
    res = json.load(open(os.path.join(send, "results-h1.json"))) if os.path.exists(os.path.join(send, "results-h1.json")) else {}
    good = r.returncode == 0 and bool(res)
    if good:
        for name, s in res["students"].items():
            joined = b"".join(open(os.path.join(send, p), "rb").read() for p in s["pieces"])
            good &= hashlib.sha256(joined).hexdigest() == s["sha256"] and s["parity"]["passed"]
            good &= all(len(open(os.path.join(send, p), "rb").read()) <= 3_400_000 for p in s["pieces"])
        good &= "teacher" in res["test"] and all(n in res["test"] for n in ("half", "quarter", "half-r")) and res["test"]["pages"] == 2
    check(good, "export: ONNX files (opset 17, float16 weights) match PyTorch, test pages scored, pieces join back to the same files")
    if good:
        import onnx

        m = onnx.load(os.path.join(out, "export", "segnet-h1-half.fp16w.onnx"))
        casts = [n for n in m.graph.node if n.op_type == "Cast"]
        check(m.opset_import[0].version == 17 and casts and all(n.name == "cast_" + n.output[0] and n.input[0] == n.output[0] + "__fp16" for n in casts),
              f"ONNX layout like the website's file: opset {m.opset_import[0].version}, {len(casts)} float16 weights cast to float32 inside the graph")
    if not a.keep:
        shutil.rmtree(tmp, ignore_errors=True)
    print("SELFTEST " + ("PASSED" if ok_all else "FAILED"), flush=True)
    sys.exit(0 if ok_all else 1)


if __name__ == "__main__":
    main()
