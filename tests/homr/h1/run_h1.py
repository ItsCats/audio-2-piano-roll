# SPDX-License-Identifier: AGPL-3.0-only
"""
Piano2Vision H1, all steps in order (run it again after any stop: every step continues where it left off):

  0. its own Python environment, .venv-h1 (Python 3.11 + pinned packages, made once with uv, the installer day 1
     used); then everything below runs inside it
  1. checks: GPU, free disk (about 10 GB), packages
  2. homr's segmentation network (the teacher): downloaded from homr's GitHub release and checked by its sha256
  3. self-test (selftest_h1.py, a few minutes, no internet)
  4. DeepScoresV2 dense (742 MB) downloaded and prepared (prep_h1.py, about 10-30 minutes)
  5. training the students together (train_h1.py, --hours, 8 by default)
  6. ONNX files, parity check, test scores, timing, send-h1 folder (export_h1.py, about 10-20 minutes)

    .venv\\Scripts\\python.exe -u run_h1.py [--hours 8]

Logs: logs\\h1_*.log. Nothing is uploaded anywhere.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import shutil
import subprocess
import sys
import time
import zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
VENV = os.path.join(HERE, ".venv-h1")
LOGS = os.path.join(HERE, "logs")
DATA = os.path.join(HERE, "data", "h1")
RUN = os.path.join(HERE, "runs", "h1")
SEND = os.path.join(HERE, "send-h1")
TEACHER_DIR = os.path.join(HERE, "teacher")
TEACHER_NAME = "segnet_308-3296ccd40960f90ca6ab9c035cca945675d30a0f"
TEACHER_URL = f"https://github.com/liebharc/homr/releases/download/onnx_checkpoints/{TEACHER_NAME}.zip"
TEACHER_ZIP_SIZE = 53_214_519
TEACHER_ZIP_SHA256 = "1d4277354a8397a6830ef1279232e6d989c2d254b7451525e53ff3d3754b1f70"
TEACHER_ONNX_SIZE = 57_311_361
TEACHER_ONNX_SHA256 = "6ed36640db4ef5d223098b6d5efe4eda97c66b24a2c72faab8a018c749003a8d"
TORCH = "torch==2.10.0"
TORCH_INDEX = "https://download.pytorch.org/whl/cu128"
PACKAGES = ["numpy==2.4.6", "opencv-python-headless==4.13.0.92", "pillow==12.0.0", "onnx==1.23.2", "onnxruntime==1.31.0"]
NEED_GB = 10


def say(msg: str) -> None:
    line = time.strftime("%Y-%m-%d %H:%M:%S ") + msg
    print(line, flush=True)
    os.makedirs(LOGS, exist_ok=True)
    with open(os.path.join(LOGS, "h1_run.log"), "a", encoding="utf-8") as f:
        f.write(line + "\n")


def sha(path: str) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


# ------------------------------------------------------------------ 0. the environment


def venv_python() -> str:
    return os.path.join(VENV, "Scripts", "python.exe") if os.name == "nt" else os.path.join(VENV, "bin", "python")


def find_uv() -> str | None:
    uv = shutil.which("uv")
    if uv:
        return uv
    for p in (os.path.join(os.path.expanduser("~"), ".local", "bin", "uv.exe"), os.path.join(os.path.expanduser("~"), ".local", "bin", "uv"),
              os.path.join(os.path.expanduser("~"), ".cargo", "bin", "uv.exe")):
        if os.path.exists(p):
            return p
    return None


def run_logged(cmd: list[str]) -> int:
    say("  " + " ".join(cmd))
    with open(os.path.join(LOGS, "h1_setup.log"), "a", encoding="utf-8") as f:
        f.write(time.strftime("%Y-%m-%d %H:%M:%S ") + " ".join(cmd) + "\n")
        f.flush()
        return subprocess.run(cmd, cwd=HERE, stdout=f, stderr=subprocess.STDOUT).returncode


def ensure_venv(torch_spec: str, torch_index: str | None, packages: list[str]) -> str:
    """Makes .venv-h1 (Python 3.11) with the pinned packages, once; returns its python."""
    marker = os.path.join(VENV, "h1-packages.txt")
    want = "\n".join([torch_spec, torch_index or "", *packages])
    py = venv_python()
    if os.path.exists(marker) and os.path.exists(py) and open(marker, encoding="utf-8").read() == want:
        return py
    say("making the Python environment .venv-h1 (once; PyTorch with CUDA is about 2.5 GB, less if uv has it cached; logs\\h1_setup.log)")
    uv = find_uv()
    if uv:
        if not os.path.exists(py) and run_logged([uv, "venv", VENV, "--python", "3.11"]) != 0:
            raise SystemExit("could not make .venv-h1 with uv (see logs\\h1_setup.log)")
        base = [uv, "pip", "install", "--python", py]
    else:
        if sys.version_info[:2] != (3, 11):
            raise SystemExit("uv was not found and this Python is not 3.11: start run_h1.py with the day-1 .venv (Python 3.11)")
        if not os.path.exists(py) and run_logged([sys.executable, "-m", "venv", VENV]) != 0:
            raise SystemExit("could not make .venv-h1 (see logs\\h1_setup.log)")
        base = [py, "-m", "pip", "install", "--disable-pip-version-check"]
    if run_logged(base + [torch_spec] + (["--index-url", torch_index] if torch_index else [])) != 0:
        raise SystemExit(f"could not install {torch_spec} into .venv-h1 (see logs\\h1_setup.log)")
    if packages and run_logged(base + packages) != 0:
        raise SystemExit("could not install the packages into .venv-h1 (see logs\\h1_setup.log)")
    open(marker, "w", encoding="utf-8").write(want)
    say(".venv-h1 is ready")
    return py


def in_venv() -> bool:
    return os.path.normcase(os.path.abspath(sys.prefix)) == os.path.normcase(os.path.abspath(VENV))


# ------------------------------------------------------------------ 1. checks, 2. teacher


def check(allow_cpu: bool) -> None:
    import importlib

    missing = []
    for mod in ("torch", "numpy", "cv2", "PIL", "onnx", "onnxruntime"):
        try:
            importlib.import_module(mod)
        except Exception:  # noqa: BLE001
            missing.append(mod)
    if missing:
        raise SystemExit(f"missing Python packages in this environment: {', '.join(missing)} (delete .venv-h1 and run again)")
    import torch

    if torch.cuda.is_available():
        p = torch.cuda.get_device_properties(0)
        gpu = f"GPU {p.name}, {p.total_memory / 1e9:.0f} GB"
    elif allow_cpu:
        gpu = "no GPU (allowed for this test run)"
    else:
        raise SystemExit("PyTorch does not see the GPU (torch.cuda.is_available() is False)")
    free = shutil.disk_usage(HERE).free / 1e9
    say(f"{gpu}; torch {torch.__version__}; free disk {free:.0f} GB")
    if free < NEED_GB and not os.path.exists(os.path.join(DATA, "prep.done")):
        if not allow_cpu:
            raise SystemExit(f"only {free:.0f} GB free on this drive; H1 needs about {NEED_GB} GB")
        say(f"only {free:.0f} GB free (H1 needs about {NEED_GB} GB; allowed for this test run)")


def get_teacher() -> str:
    sys.path.insert(0, HERE)
    from prep_h1 import download

    onnx_path = os.path.join(TEACHER_DIR, TEACHER_NAME + ".onnx")
    if os.path.exists(onnx_path) and os.path.getsize(onnx_path) == TEACHER_ONNX_SIZE and sha(onnx_path) == TEACHER_ONNX_SHA256:
        return onnx_path
    say("downloading homr's segmentation network (53 MB) from homr's GitHub release")
    z = os.path.join(TEACHER_DIR, TEACHER_NAME + ".zip")
    download(TEACHER_URL, z, TEACHER_ZIP_SIZE, TEACHER_ZIP_SHA256, "sha256")
    with zipfile.ZipFile(z) as zf:
        info = zf.getinfo(TEACHER_NAME + ".onnx")
        if info.file_size != TEACHER_ONNX_SIZE:
            raise SystemExit("homr's zip holds an unexpected file")
        with zf.open(info) as src, open(onnx_path + ".tmp", "wb") as dst:
            shutil.copyfileobj(src, dst)
    if sha(onnx_path + ".tmp") != TEACHER_ONNX_SHA256:
        raise SystemExit("homr's network file does not match its known sha256")
    os.replace(onnx_path + ".tmp", onnx_path)
    say(f"teacher ready: teacher\\{TEACHER_NAME}.onnx (sha256 checked)")
    return onnx_path


def stream(cmd: list[str], log_name: str) -> int:
    with open(os.path.join(LOGS, log_name), "a", encoding="utf-8") as f:
        return subprocess.run(cmd, cwd=HERE, stdout=f, stderr=subprocess.STDOUT, env={**os.environ, "PYTHONUNBUFFERED": "1"}).returncode


# ------------------------------------------------------------------ main


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--hours", type=float, default=8.0, help="hours of training")
    ap.add_argument("--batch", type=int, default=32)
    ap.add_argument("--workers", type=int, default=max(2, min(12, (os.cpu_count() or 4) - 2)))
    ap.add_argument("--no-venv", action="store_true", help="use this Python as it is (no .venv-h1)")
    ap.add_argument("--until", choices=["venv", "teacher", "selftest", "prep", "train", "export"], default="export",
                    help="stop after this step (for testing)")
    ap.add_argument("--allow-cpu", action="store_true", help="for testing the first steps on a machine without a GPU")
    a = ap.parse_args()
    os.makedirs(LOGS, exist_ok=True)
    if not a.no_venv and not in_venv():
        say("H1 start")
        py = ensure_venv(os.environ.get("H1_TORCH", TORCH), os.environ.get("H1_TORCH_INDEX", TORCH_INDEX),
                         os.environ["H1_PACKAGES"].split() if "H1_PACKAGES" in os.environ else PACKAGES)
        if a.until == "venv":
            return
        sys.exit(subprocess.run([py, "-u", os.path.abspath(__file__), *sys.argv[1:]], cwd=HERE).returncode)
    say(f"H1 steps running in {sys.executable}")
    check(a.allow_cpu)
    teacher = get_teacher()
    if a.until == "teacher":
        return
    py = sys.executable
    if not os.path.exists(os.path.join(LOGS, "h1_selftest.ok")):
        say("self-test (a few minutes)")
        r = subprocess.run([py, "-u", "selftest_h1.py", "--teacher", teacher], cwd=HERE, capture_output=True, text=True)
        open(os.path.join(LOGS, "h1_selftest.log"), "w", encoding="utf-8").write(r.stdout + r.stderr)
        if r.returncode != 0 or "SELFTEST PASSED" not in r.stdout:
            raise SystemExit("self-test failed: see logs\\h1_selftest.log")
        open(os.path.join(LOGS, "h1_selftest.ok"), "w").write(time.strftime("%Y-%m-%d %H:%M:%S"))
        say("self-test passed")
    if a.until == "selftest":
        return
    tries = 0
    while not os.path.exists(os.path.join(DATA, "prep.done")):
        say("DeepScoresV2: download (742 MB) and page preparation (logs\\h1_prep.log)")
        code = stream([py, "-u", "prep_h1.py", DATA, "--workers", str(max(1, min(8, a.workers)))], "h1_prep.log")
        if code != 0:
            tries += 1
            if tries >= 3:
                raise SystemExit("the DeepScoresV2 step keeps stopping: see logs\\h1_prep.log")
            say(f"the DeepScoresV2 step stopped (code {code}); trying again in a minute")
            time.sleep(60)
    say("DeepScoresV2 ready: " + open(os.path.join(DATA, "prep.done")).read())
    if a.until == "prep":
        return
    batch = a.batch
    while not os.path.exists(os.path.join(RUN, "train.done")):
        say(f"training (batch {batch}, {a.hours} h of training; logs\\h1_train.log; checked every 30 minutes)")
        code = stream([py, "-u", "train_h1.py", "--data", DATA, "--teacher", teacher, "--out", RUN, "--hours", str(a.hours),
                       "--batch", str(batch), "--workers", str(a.workers)], "h1_train.log")
        if code == 0:
            break
        if code == 3 and batch > 8:
            batch = max(8, batch * 2 // 3)
            say(f"out of GPU memory: trying again with batch {batch}")
            continue
        raise SystemExit(f"training stopped with code {code}: see logs\\h1_train.log")
    if a.until == "train":
        return
    say("training done; ONNX files, parity check, test scores and timing (about 10-20 minutes; logs\\h1_export.log)")
    code = stream([py, "-u", "export_h1.py", "--run", RUN, "--data", DATA, "--teacher", teacher, "--send", SEND], "h1_export.log")
    if code != 0:
        raise SystemExit("scoring / packing failed: see logs\\h1_export.log")
    for f in ("h1_run.log", "h1_setup.log", "h1_prep.log", "h1_selftest.log", "h1_train.log", "h1_export.log"):
        p = os.path.join(LOGS, f)
        if os.path.exists(p):
            open(os.path.join(SEND, f), "wb").write(open(p, "rb").read()[-3_400_000:])
    st = os.path.join(RUN, "status.json")
    if os.path.exists(st):
        open(os.path.join(SEND, "status-h1.json"), "wb").write(open(st, "rb").read()[-3_400_000:])
    res = json.load(open(os.path.join(SEND, "results-h1.json")))
    t = res["test"]
    say(f"RESULTS on {t['pages']} test pages (mean pixel IoU of the 5 music classes; clean / photo):")
    say(f"  teacher vs answer key: {t['teacher']['clean']['gt']['miou']:.3f} / {t['teacher']['photo']['gt']['miou']:.3f}")
    for name, s in res["students"].items():
        tm = res["timing_ms_per_window"][name]
        say(f"  {name} ({s['gflop_per_window']} GFLOP, {s['params']:,} numbers): vs teacher {t[name]['clean']['teacher']['miou']:.3f} / "
            f"{t[name]['photo']['teacher']['miou']:.3f}, vs answer key {t[name]['clean']['gt']['miou']:.3f} / {t[name]['photo']['gt']['miou']:.3f}; "
            f"{tm['onnx_cpu_1_thread_ms']:.0f} ms per window on 1 processor thread (teacher {res['timing_ms_per_window']['teacher']['onnx_cpu_1_thread_ms']:.0f} ms)")
    say(f"  trained {res['training']['hours']} h, {res['training']['steps']} steps")
    say("H1 done: send everything in send-h1")


if __name__ == "__main__":
    main()
