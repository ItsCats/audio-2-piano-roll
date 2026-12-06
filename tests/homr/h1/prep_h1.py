# SPDX-License-Identifier: AGPL-3.0-only
"""
Piano2Vision H1: fetch DeepScoresV2 (dense version) and turn every page into what training needs.

    python prep_h1.py DATA_DIR [--workers 6]

1. Download ds2_dense.tar.gz (741,814,529 bytes, Zenodo record 4012193, md5 7237318e381e6e0848ec30eb82decb83)
   to DATA_DIR/download. A dropped connection continues from the same byte; a stopped script continues from the
   bytes it already has. The md5 is checked at the end.
2. Unpack only the page images and their class maps (images/*.png, segmentation/*_seg.png, about 650 MB) and the
   two split lists (deepscores_train.json: 1,362 pages, deepscores_test.json: 352 pages). The instance maps and
   the JSON annotations themselves are not kept.
3. Splits (by piece: DeepScoresV2 renders the same piece with several music fonts, so all pages of a piece stay
   together):
     train: DeepScoresV2's train split, except the check pieces
     val:   the check pieces, about 8 % of the train split's pieces (a fixed choice by name); used to pick the
            best weights
     test:  DeepScoresV2's test split, scored once at the very end, never used to choose anything
4. Every page: homr's answer-key mask (h1data.build_label), then page and mask resized to 1920 px wide as the
   reader does. Saved as DATA_DIR/pages/<split>/<name>.png (gray page) and <name>.lab.png (classes 0..5).
   About 0.7 GB. Then the unpacked originals are deleted (the archive is kept for a re-run).

DeepScoresV2: Tuggener, Satyawan, Pacha, Schmidhuber, Stadelmann, "The DeepScoresV2 Dataset and Benchmark for
Music Object Detection", ICPR 2020. https://zenodo.org/records/4012193, CC BY 4.0.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import shutil
import sys
import tarfile
import time
import urllib.request
from concurrent.futures import ProcessPoolExecutor, as_completed

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

URL = "https://zenodo.org/records/4012193/files/ds2_dense.tar.gz?download=1"
SIZE = 741_814_529
MD5 = "7237318e381e6e0848ec30eb82decb83"
VAL_PERCENT = 8
NAME = re.compile(r"^lg-\d+-aug-[A-Za-z0-9_\-]+\.png$")


def log(*a):
    print(time.strftime("%H:%M:%S"), *a, flush=True)


def download(url: str, dest: str, size: int, digest: str, algo: str = "md5", tries: int = 40) -> None:
    """Resumable download (HTTP Range) into dest + '.part', checked (md5 or sha256), then renamed to dest."""
    if os.path.exists(dest):
        return
    part = dest + ".part"
    os.makedirs(os.path.dirname(dest), exist_ok=True)
    attempt = 0
    while True:
        pos = os.path.getsize(part) if os.path.exists(part) else 0
        if size and pos >= size:
            break
        try:
            req = urllib.request.Request(url, headers={"Range": f"bytes={pos}-", "User-Agent": "piano2vision-h1"} if pos else {"User-Agent": "piano2vision-h1"})
            with urllib.request.urlopen(req, timeout=90) as r:
                if pos and r.status != 206:
                    log(f"the server ignored the request to continue at {pos / 1e6:.0f} MB; starting over")
                    pos = 0
                    open(part, "wb").close()
                total = size or (pos + int(r.headers.get("Content-Length") or 0))
                last = time.time()
                with open(part, "ab" if pos else "wb") as f:
                    while True:
                        b = r.read(1 << 20)
                        if not b:
                            break
                        f.write(b)
                        pos += len(b)
                        if time.time() - last > 60:
                            log(f"downloaded {pos / 1e6:.0f} of {total / 1e6:.0f} MB")
                            last = time.time()
            if size and pos < size:
                raise IOError("connection ended early")
            if not size:
                break
        except Exception as e:  # noqa: BLE001
            attempt += 1
            if attempt > tries:
                raise SystemExit(f"could not download {url}: {e}")
            log(f"download interrupted at {pos / 1e6:.0f} MB: {e}; continuing ({attempt}/{tries})")
            time.sleep(min(120, 5 * attempt))
    h = hashlib.new(algo)
    with open(part, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    if digest and h.hexdigest() != digest:
        os.replace(part, part + ".bad")
        raise SystemExit(f"the download is damaged ({algo} {h.hexdigest()}, expected {digest}); it was set aside, run again")
    os.replace(part, dest)
    log(f"download complete and checked ({os.path.getsize(dest) / 1e6:.0f} MB)")


def unpack(archive: str, raw: str) -> dict[str, list[str]]:
    """Page images, class maps and the split lists; nothing else, and only plain file names."""
    done = os.path.join(raw, "unpack.done")
    if os.path.exists(done):
        return json.load(open(os.path.join(raw, "splits_ds2.json")))
    for sub in ("images", "segmentation"):
        os.makedirs(os.path.join(raw, sub), exist_ok=True)
    splits: dict[str, list[str]] = {}
    n = 0
    with tarfile.open(archive, "r:gz") as tf:
        for m in tf:
            if not m.isfile():
                continue
            parts = m.name.replace("\\", "/").split("/")
            base = parts[-1]
            if base in ("deepscores_train.json", "deepscores_test.json"):
                data = tf.extractfile(m).read()
                names = re.findall(rb'"filename"\s*:\s*"([^"]+)"', data)
                splits["train" if "train" in base else "test"] = sorted({x.decode() for x in names})
                continue
            if len(parts) >= 2 and parts[-2] in ("images", "segmentation") and m.size < 50_000_000:
                stem = base[:-8] + ".png" if base.endswith("_seg.png") else base
                if not NAME.match(stem):
                    continue
                with open(os.path.join(raw, parts[-2], base), "wb") as f:
                    shutil.copyfileobj(tf.extractfile(m), f)
                n += 1
                if n % 500 == 0:
                    log(f"unpacked {n} files")
    if set(splits) != {"train", "test"}:
        raise SystemExit("the archive has no deepscores_train.json / deepscores_test.json")
    json.dump(splits, open(os.path.join(raw, "splits_ds2.json"), "w"))
    open(done, "w").write(str(n))
    log(f"unpacked {n} files; DeepScoresV2 lists {len(splits['train'])} train and {len(splits['test'])} test pages")
    return splits


def piece(name: str) -> str:
    return name.split("-aug-")[0]


def is_val_piece(p: str) -> bool:
    return int(hashlib.sha1(p.encode()).hexdigest(), 16) % 100 < VAL_PERCENT


def make_splits(ds2: dict[str, list[str]]) -> dict[str, list[str]]:
    train_pieces = sorted({piece(n) for n in ds2["train"]})
    val_pieces = {p for p in train_pieces if is_val_piece(p)}
    if not val_pieces:  # tiny data sets (the self-test): at least one check piece
        val_pieces = {train_pieces[-1]}
    test = set(ds2["test"])
    out = {
        "train": [n for n in ds2["train"] if piece(n) not in val_pieces and n not in test],
        "val": [n for n in ds2["train"] if piece(n) in val_pieces and n not in test],
        "test": sorted(test),
    }
    return out


def _prep_one(args):
    import cv2

    from h1data import prepare_page

    raw, out_dir, name = args
    img = os.path.join(raw, "images", name)
    seg = os.path.join(raw, "segmentation", name[:-4] + "_seg.png")
    if not (os.path.exists(img) and os.path.exists(seg)):
        return name, "missing image or class map"
    try:
        gray, lab = prepare_page(img, seg)
    except Exception as e:  # noqa: BLE001
        return name, f"{type(e).__name__}: {e}"
    base = os.path.join(out_dir, name[:-4])
    cv2.imwrite(base + ".tmp.png", gray)
    cv2.imwrite(base + ".lab.tmp.png", lab)
    os.replace(base + ".lab.tmp.png", base + ".lab.png")
    os.replace(base + ".tmp.png", base + ".png")
    return name, None


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("data")
    ap.add_argument("--workers", type=int, default=6)
    ap.add_argument("--url", default=URL)
    ap.add_argument("--size", type=int, default=SIZE)
    ap.add_argument("--md5", default=MD5)
    ap.add_argument("--keep-raw", action="store_true")
    a = ap.parse_args()
    data = a.data
    os.makedirs(data, exist_ok=True)
    if os.path.exists(os.path.join(data, "prep.done")):
        log("already prepared")
        return
    archive = os.path.join(data, "download", "ds2_dense.tar.gz")
    log(f"DeepScoresV2 dense: {a.url}")
    download(a.url, archive, a.size, a.md5, "md5")
    raw = os.path.join(data, "raw")
    ds2 = unpack(archive, raw)
    splits = make_splits(ds2)
    json.dump({k: v for k, v in splits.items()}, open(os.path.join(data, "splits.json"), "w"), indent=0)
    shared = len({piece(n) for n in splits["test"]} & {piece(n) for n in splits["train"]})
    log(f"splits: train {len(splits['train'])} pages ({len({piece(n) for n in splits['train']})} pieces), "
        f"val {len(splits['val'])} pages ({len({piece(n) for n in splits['val']})} pieces), test {len(splits['test'])} pages; "
        f"{shared} test pieces also have other pages (other fonts or page numbers) in DeepScoresV2's train split")
    jobs = []
    for split, names in splits.items():
        out_dir = os.path.join(data, "pages", split)
        os.makedirs(out_dir, exist_ok=True)
        for n in names:
            if not os.path.exists(os.path.join(out_dir, n[:-4] + ".png")):
                jobs.append((raw, out_dir, n))
    log(f"preparing {len(jobs)} pages with {a.workers} processes")
    bad = []
    t0 = time.time()
    with ProcessPoolExecutor(max_workers=max(1, a.workers)) as ex:
        futs = [ex.submit(_prep_one, j) for j in jobs]
        for i, f in enumerate(as_completed(futs), 1):
            name, err = f.result()
            if err:
                bad.append((name, err))
                log(f"skipped {name}: {err}")
            if i % 100 == 0:
                log(f"{i}/{len(jobs)} pages ({(time.time() - t0) / i:.2f} s per page per process)")
    ready = {}
    for split, names in splits.items():
        out_dir = os.path.join(data, "pages", split)
        ready[split] = [n for n in names if os.path.exists(os.path.join(out_dir, n[:-4] + ".lab.png")) and os.path.exists(os.path.join(out_dir, n[:-4] + ".png"))]
    json.dump(ready, open(os.path.join(data, "ready.json"), "w"), indent=0)
    if bad:
        json.dump(bad, open(os.path.join(data, "skipped.json"), "w"), indent=1)
    if len(bad) > max(5, 0.02 * sum(len(v) for v in splits.values())):
        raise SystemExit(f"{len(bad)} pages could not be prepared (see skipped.json)")
    if not ready["train"] or not ready["val"] or not ready["test"]:
        raise SystemExit("a split is empty")
    if not a.keep_raw:
        shutil.rmtree(raw, ignore_errors=True)
    open(os.path.join(data, "prep.done"), "w").write(json.dumps({k: len(v) for k, v in ready.items()}))
    log(f"prepared: train {len(ready['train'])}, val {len(ready['val'])}, test {len(ready['test'])} pages; {len(bad)} skipped")


if __name__ == "__main__":
    main()
