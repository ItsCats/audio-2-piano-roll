# SPDX-License-Identifier: AGPL-3.0-only
"""
Piano2Vision H1 training: two smaller copies of homr's segmentation network ("half" and "quarter" width) learn
from homr's network (the teacher) and from DeepScoresV2's answer-key masks at the same time, plus a control
("half-r": half width, started from random numbers instead of the cut-down teacher).

    python train_h1.py --data DATA --teacher TEACHER.onnx --out RUN [--hours 8] [--batch 32]

- The teacher is homr's released network, rebuilt in PyTorch with its weights read from the ONNX file
  (h1net.teacher_from_onnx). "half" and "quarter" start as the teacher cut down to its strongest channels;
  "half-r" starts from random numbers (does the cut-down start help? the results answer it).
- Every batch: random 320 px windows of random page views (clean, scanned, phone photo; h1data.page_view), CLAHE
  as in the reader. The teacher runs once on the batch; all students learn from it.
- Target per pixel: 0.7 x the teacher's class probabilities + 0.3 x the answer key (one-hot). Loss: cross-entropy
  with that soft target + 0.5 x a soft Dice loss (homr trained its network with a Dice loss).
- AdamW, learning rate 1e-3 (3 % warm-up, then cosine down to 2 %, over the training time), averaged weights
  (EMA, 0.9995) are what gets scored and kept.
- Every --eval-min minutes the averaged weights are scored on the check pages (val), clean and as a fixed photo
  view: pixel IoU per class against the teacher and against the answer key. The best (0.7 x mean IoU vs the
  teacher + 0.3 x mean IoU vs the answer key, classes 1-5, clean and photo averaged) is kept per student.
- Saves every 15 minutes; run it again after a stop and it continues (the training time already done counts).
  Exit code 3: out of GPU memory (run_h1.py retries with a smaller batch).

Derived from homr's training setup (AGPL-3.0-only); written for Piano2Vision H1, 2026.
"""
from __future__ import annotations

import argparse
import copy
import json
import math
import os
import random
import sys
import time

import numpy as np
import torch
import torch.nn.functional as F

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import h1data as D  # noqa: E402
import h1net as N  # noqa: E402

# name -> (width, start): "half-r" is the half-width student started from random numbers, trained alongside as a
# control, so the results show whether starting from the cut-down teacher helped
STUDENTS = {"half": ("half", "teacher"), "quarter": ("quarter", "teacher"), "half-r": ("half", "random")}
ALPHA = 0.7  # teacher share of the target
DICE = 0.5
EMA = 0.9995


def log(*a):
    print(time.strftime("%Y-%m-%d %H:%M:%S"), *a, flush=True)


def load_page(data: str, split: str, name: str) -> tuple[np.ndarray, np.ndarray]:
    import cv2

    base = os.path.join(data, "pages", split, name[:-4])
    g = cv2.imread(base + ".png", cv2.IMREAD_GRAYSCALE)
    l_ = cv2.imread(base + ".lab.png", cv2.IMREAD_GRAYSCALE)
    if g is None or l_ is None:
        raise IOError(f"cannot read {base}")
    return g, l_


class Windows(torch.utils.data.IterableDataset):
    """Endless random windows: each worker keeps a few page views and takes `per_view` windows from each."""

    def __init__(self, data: str, names: list[str], seed: int, per_view: int = 16, pool: int = 6):
        self.data, self.names, self.seed, self.per_view, self.pool = data, names, seed, per_view, pool

    def __iter__(self):
        import cv2

        cv2.setNumThreads(1)
        info = torch.utils.data.get_worker_info()
        wid = info.id if info else 0
        rng = np.random.default_rng([self.seed, wid])
        views = []
        while True:
            while len(views) < self.pool:
                g, l_ = load_page(self.data, "train", self.names[rng.integers(len(self.names))])
                img, lab, _ = D.page_view(g, l_, rng)
                x, y = D.sample_windows(img, lab, rng, self.per_view)
                views.append([x, y, 0])
            i = int(rng.integers(len(views)))
            v = views[i]
            yield torch.from_numpy(v[0][v[2]]), torch.from_numpy(v[1][v[2]])
            v[2] += 1
            if v[2] >= len(v[0]):
                views.pop(i)


def check_views(data: str, names: list[str], max_pages: int) -> list[tuple[str, np.ndarray, np.ndarray]]:
    """The fixed check views: every check page clean and as one photo view (seeded by the page's name)."""
    out = []
    for name in names[:max_pages]:
        g, l_ = load_page(data, "val", name)
        out.append(("clean", D.clahe(g), l_))
        rng = np.random.default_rng(int.from_bytes(name.encode()[-8:], "little") % (2 ** 32))
        img, lab, _ = D.page_view(g, l_, rng, "photo")
        out.append(("photo", img, lab))
    return out


@torch.no_grad()
def predict(net, windows: np.ndarray, device, batch: int = 32, half: bool = False) -> np.ndarray:
    out = []
    for i in range(0, len(windows), batch):
        x = torch.from_numpy(windows[i:i + batch]).to(device).float()[:, None].expand(-1, 3, -1, -1).contiguous(memory_format=torch.channels_last)
        with torch.autocast(device.type, dtype=torch.float16, enabled=half and device.type == "cuda"):
            y = net(x)
        out.append(y.argmax(1).to(torch.uint8).cpu().numpy())
    return np.concatenate(out)


def score(nets: dict, teacher, views, device, half: bool) -> dict:
    """Pixel IoU per class of each network against the teacher and against the answer key, per view kind."""
    conf = {}
    for kind, img, lab in views:
        win, ref = D.tile_page(img, lab)
        t = predict(teacher, win, device, half=half)
        conf.setdefault(("teacher", kind, "gt"), 0)
        conf[("teacher", kind, "gt")] = conf[("teacher", kind, "gt")] + D.confusion(t, ref)
        for name, net in nets.items():
            p = predict(net, win, device, half=half)
            for against, r in (("teacher", t), ("gt", ref)):
                k = (name, kind, against)
                conf[k] = conf.get(k, 0) + D.confusion(p, r)
    res = {}
    for (name, kind, against), c in conf.items():
        ious = D.iou_from_confusion(c)
        res.setdefault(name, {}).setdefault(kind, {})[against] = {"iou": ious, "miou": D.mean_iou(ious)}
    for name, r in res.items():
        if name == "teacher":
            continue
        r["select"] = float(np.mean([ALPHA * r[k]["teacher"]["miou"] + (1 - ALPHA) * r[k]["gt"]["miou"] for k in ("clean", "photo") if k in r]))
    return res


def soft_dice(prob: torch.Tensor, target: torch.Tensor, eps: float = 1.0) -> torch.Tensor:
    dims = (0, 2, 3)
    inter = (prob * target).sum(dims)
    den = prob.sum(dims) + target.sum(dims)
    present = target.sum(dims) > 0.5
    d = 1.0 - (2 * inter + eps) / (den + eps)
    return (d * present).sum() / present.sum().clamp(min=1)


def lr_at(frac: float, base: float) -> float:
    if frac < 0.03:
        return base * max(frac / 0.03, 0.01)
    p = (frac - 0.03) / 0.97
    return base * (0.02 + 0.98 * 0.5 * (1 + math.cos(math.pi * min(1.0, p))))


def atomic_save(obj, path: str) -> None:
    torch.save(obj, path + ".tmp")
    os.replace(path + ".tmp", path)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", required=True)
    ap.add_argument("--teacher", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--hours", type=float, default=8.0)
    ap.add_argument("--batch", type=int, default=32)
    ap.add_argument("--lr", type=float, default=1e-3)
    ap.add_argument("--workers", type=int, default=max(2, min(12, (os.cpu_count() or 4) - 2)))
    ap.add_argument("--eval-min", type=float, default=30.0)
    ap.add_argument("--save-min", type=float, default=15.0)
    ap.add_argument("--check-pages", type=int, default=40)
    ap.add_argument("--max-steps", type=int, default=0, help="stop after this many steps (tests)")
    ap.add_argument("--device", default="cuda")
    a = ap.parse_args()
    os.makedirs(a.out, exist_ok=True)
    device = torch.device(a.device if (a.device != "cuda" or torch.cuda.is_available()) else "cpu")
    cuda = device.type == "cuda"
    if cuda:
        torch.backends.cudnn.benchmark = True
        torch.backends.cuda.matmul.allow_tf32 = True
        torch.backends.cudnn.allow_tf32 = True
    ready = json.load(open(os.path.join(a.data, "ready.json")))
    train_names, val_names = ready["train"], ready["val"]
    log(f"device {device}; {len(train_names)} training pages, {len(val_names)} check pages; batch {a.batch}; {a.hours} h")

    teacher = N.teacher_from_onnx(a.teacher).to(device).to(memory_format=torch.channels_last).eval()
    for p in teacher.parameters():
        p.requires_grad_(False)

    ckpt_path = os.path.join(a.out, "last.pt")
    state = torch.load(ckpt_path, map_location="cpu", weights_only=False) if os.path.exists(ckpt_path) else None
    students, emas, opts = {}, {}, {}
    for name in STUDENTS:
        enc, dec = N.widths(STUDENTS[name][0])
        if state is None and STUDENTS[name][1] == "teacher":
            g, l_ = load_page(a.data, "train", train_names[0])
            win, _ = D.tile_page(D.clahe(g), l_)
            calib = torch.from_numpy(win[: min(16, len(win))]).float()[:, None].expand(-1, 3, -1, -1).contiguous()
            s = N.student_from_teacher(teacher.cpu(), enc, dec, calib)
            teacher.to(device)
        else:
            torch.manual_seed(1 + len(students))
            s = N.SegUnet(enc, dec, bn=True)
        if state is not None:
            s.load_state_dict(state["students"][name])
        s = s.to(device).to(memory_format=torch.channels_last)
        e = copy.deepcopy(s).eval()
        if state is not None:
            e.load_state_dict(state["emas"][name])
        for p in e.parameters():
            p.requires_grad_(False)
        o = torch.optim.AdamW(s.parameters(), lr=a.lr, weight_decay=1e-4)
        if state is not None:
            o.load_state_dict(state["opts"][name])
        students[name], emas[name], opts[name] = s, e, o
        log(f"student {name} (starts from {'the cut-down teacher' if STUDENTS[name][1] == 'teacher' else 'random numbers'}): widths {enc} / {dec}, {N.count_params(s):,} numbers, {N.flops_per_window(N.SegUnet(enc, dec)) / 1e9:.2f} GFLOP per window")
    step = state["step"] if state else 0
    trained_s = state["trained_s"] if state else 0.0
    best = state["best"] if state else {}
    history = state["history"] if state else []
    restarts = (state["restarts"] + 1) if state else 0
    budget_s = a.hours * 3600

    views = check_views(a.data, val_names, a.check_pages)
    log(f"check set: {len(views) // 2} pages, clean and photo, {sum(len(D.window_origins(v[1].shape[1], v[1].shape[0])) for v in views)} windows")

    def evaluate(tag: str) -> None:
        t0 = time.time()
        r = score(emas, teacher, views, device, half=cuda)
        entry = {"step": step, "hours": round(trained_s / 3600, 3), "tag": tag, "scores": r}
        history.append(entry)
        tl = r["teacher"]
        msg = [f"[check {tag}] step {step}, {trained_s / 3600:.2f} h; teacher vs answer key mIoU clean {tl['clean']['gt']['miou']:.4f} photo {tl['photo']['gt']['miou']:.4f}"]
        for name in STUDENTS:
            rn = r[name]
            msg.append(f"  {name}: vs teacher clean {rn['clean']['teacher']['miou']:.4f} photo {rn['photo']['teacher']['miou']:.4f}; "
                       f"vs answer key clean {rn['clean']['gt']['miou']:.4f} photo {rn['photo']['gt']['miou']:.4f}; score {rn['select']:.4f}")
            if tag != "start" and rn["select"] > best.get(name, {}).get("select", -1):
                best[name] = {"select": rn["select"], "step": step, "hours": round(trained_s / 3600, 3), "scores": rn}
                atomic_save({"name": name, "enc": N.widths(STUDENTS[name][0])[0], "dec": N.widths(STUDENTS[name][0])[1], "init": STUDENTS[name][1], "state": emas[name].state_dict(), "step": step}, os.path.join(a.out, f"best_{name}.pt"))
                msg[-1] += "  (best so far, kept)"
        log("\n".join(msg) + f"\n  ({time.time() - t0:.0f} s)")
        json.dump({"step": step, "trained_hours": round(trained_s / 3600, 3), "best": best, "history": history, "batch": a.batch},
                  open(os.path.join(a.out, "status.json"), "w"), indent=1)

    def save() -> None:
        atomic_save({"students": {k: v.state_dict() for k, v in students.items()}, "emas": {k: v.state_dict() for k, v in emas.items()},
                     "opts": {k: v.state_dict() for k, v in opts.items()}, "step": step, "trained_s": trained_s, "best": best,
                     "history": history, "restarts": restarts}, ckpt_path)

    if state is None:
        evaluate("start")
    loader = torch.utils.data.DataLoader(Windows(a.data, train_names, seed=1234 + 1000 * restarts), batch_size=a.batch,
                                         num_workers=a.workers, pin_memory=cuda, persistent_workers=a.workers > 0,
                                         multiprocessing_context="spawn" if a.workers > 0 else None,
                                         prefetch_factor=4 if a.workers > 0 else None)
    it = iter(loader)
    last_eval = last_save = time.time()
    t_log, n_log, loss_log = time.time(), 0, {k: 0.0 for k in STUDENTS}
    wait_s = 0.0
    try:
        while trained_s < budget_s and (not a.max_steps or step < a.max_steps):
            t_start = time.time()
            x8, y8 = next(it)
            wait_s += time.time() - t_start
            x = x8.to(device, non_blocking=True).float()[:, None].expand(-1, 3, -1, -1).contiguous(memory_format=torch.channels_last)
            y = y8.to(device, non_blocking=True).long()
            with torch.no_grad():
                with torch.autocast(device.type, dtype=torch.float16, enabled=cuda):
                    tl = teacher(x)
                target = ALPHA * torch.softmax(tl.float(), 1) + (1 - ALPHA) * F.one_hot(y, N.CLASSES).permute(0, 3, 1, 2).float()
            lr = lr_at(trained_s / budget_s, a.lr)
            for name in STUDENTS:
                s, o = students[name], opts[name]
                for g_ in o.param_groups:
                    g_["lr"] = lr
                with torch.autocast(device.type, dtype=torch.bfloat16, enabled=cuda):
                    out = s(x)
                logp = torch.log_softmax(out.float(), 1)
                loss = -(target * logp).sum(1).mean() + DICE * soft_dice(logp.exp(), target)
                o.zero_grad(set_to_none=True)
                loss.backward()
                torch.nn.utils.clip_grad_norm_(s.parameters(), 5.0)
                o.step()
                with torch.no_grad():
                    d = min(EMA, (1 + step) / (10 + step))
                    for pe, ps in zip(emas[name].parameters(), s.parameters()):
                        pe.mul_(d).add_(ps.detach(), alpha=1 - d)
                    for be, bs in zip(emas[name].buffers(), s.buffers()):
                        be.copy_(bs)
                loss_log[name] += float(loss.detach())
            step += 1
            n_log += 1
            trained_s += time.time() - t_start
            now = time.time()
            if now - t_log > 300 or (a.max_steps and step >= a.max_steps):
                log(f"step {step}, {trained_s / 3600:.2f} of {a.hours} h, lr {lr:.2e}, loss " + ", ".join(f"{k} {v / max(1, n_log):.4f}" for k, v in loss_log.items())
                    + f", {n_log * a.batch / (now - t_log):.0f} windows/s, waiting for data {100 * wait_s / (now - t_log):.0f} %")
                t_log, n_log, loss_log, wait_s = now, 0, {k: 0.0 for k in STUDENTS}, 0.0
            if now - last_save > a.save_min * 60:
                save()
                last_save = now
            if now - last_eval > a.eval_min * 60:
                evaluate("periodic")
                last_eval = time.time()
                save()
    except torch.cuda.OutOfMemoryError:
        log("out of GPU memory")
        sys.exit(3)
    evaluate("end")
    save()
    open(os.path.join(a.out, "train.done"), "w").write(json.dumps({"step": step, "hours": trained_s / 3600}))
    log(f"training done: {step} steps, {trained_s / 3600:.2f} h")


if __name__ == "__main__":
    main()
