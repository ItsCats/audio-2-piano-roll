# SPDX-License-Identifier: AGPL-3.0-only
"""
H1 data: DeepScoresV2 pages -> answer-key masks, page views like the website sees them, 320 px windows, scores.

The answer-key masks follow homr 0.7.1's own training labels exactly (homr training/segmentation/train.py
D2DenseDataset._build_label, build_label.py fill_hole / reconstruct_lines_between_staffs,
dense_dataset_definitions.py, homr/staff_detection.py make_lines_stronger; AGPL-3.0-only, the homr
contributors): ported below with the same OpenCV calls, so the students learn the same 6 classes the
teacher learned. The page preparation follows homr's inference (homr/resize.py: Pillow resize to 1920 px
wide; homr/color_adjust.py: gray + CLAHE clip 1, 8 x 8 tiles; inference_segnet.py: 320 px windows, white
beyond the page), which is also what the website's reader does (src/lib/omr/homr/preprocess.ts).

The camera-like changes (`page_view`) are our own: homr's training uses albumentations on each window
(gradients, contrast, noise, blur, perspective); H1 makes whole-page views instead, so the CLAHE step sees a
whole page as in the reader, and the teacher and the students always see the same pixels.

Derived from homr (a modified version, AGPL-3.0-only); written for Piano2Vision H1, 2026.
"""
from __future__ import annotations

import math
import os

import cv2
import numpy as np
from PIL import Image

WIN = 320
TARGET_WIDTH = 1920
CLASSES = 6

# ------------------------------------------------------------------ homr's classes (dense_dataset_definitions.py)

STEM = [52]
BARLINE_BETWEEN = [3]
BARLINE_END = [4]
ALL_BARLINES = BARLINE_BETWEEN + BARLINE_END
NOTEHEADS_HOLLOW = [39, 41]
NOTEHEADS_WHOLE = [43, 45, 47, 49]
NOTEHEADS_ALL = [35, 37, 39, 41, 43, 45, 47, 49]
ALL_CLEFS = [10, 11, 12, 13]
ALL_KEYS = [78, 79, 80]
ALL_ACCIDENTALS = [70, 72, 74, 76]
STAFF = [165]
BRACKETS = [1]
HALF_WHOLE_NOTE = NOTEHEADS_HOLLOW + NOTEHEADS_WHOLE + [42]
CLASS_CHANNEL_LIST = [STEM + BARLINE_BETWEEN + BARLINE_END, NOTEHEADS_ALL, ALL_CLEFS + ALL_KEYS + ALL_ACCIDENTALS, STAFF, BRACKETS]
CLASS_CHANNEL_MAP = {color: idx + 1 for idx, colors in enumerate(CLASS_CHANNEL_LIST) for color in colors}


def make_lines_stronger(img: np.ndarray, kernel_size: tuple[int, int]) -> np.ndarray:
    kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, kernel_size)
    img = cv2.dilate(img.astype(np.uint8), kernel)
    return cv2.threshold(img, 0.1, 1, cv2.THRESH_BINARY)[1].astype(np.uint8)


def fill_hole(gt: np.ndarray, tar_color: int) -> np.ndarray:
    """homr build_label.fill_hole: hollow and whole noteheads filled in, row by row and column by column."""
    tar = np.where(gt == tar_color, 1, 0).astype(np.uint8)
    cnts, _ = cv2.findContours(tar, cv2.RETR_TREE, cv2.CHAIN_APPROX_SIMPLE)
    H, W = tar.shape
    for cnt in cnts:
        x, y, w, h = cv2.boundingRect(cnt)
        for yi in range(y, y + h):
            cur = x
            cand_y, cand_x = [], []
            while cur <= x + w and cur < W:
                if tar[yi, cur] > 0:
                    break
                cur += 1
            while cur <= x + w and cur < W:
                if tar[yi, cur] == 0:
                    break
                cur += 1
            while cur <= x + w and cur < W:
                if tar[yi, cur] > 0:
                    break
                cand_y.append(yi)
                cand_x.append(cur)
                cur += 1
            if cur <= x + w and cur < W:
                tar[np.array(cand_y, int), np.array(cand_x, int)] = 1
        for xi in range(x, x + w):
            cur = y
            cand_y, cand_x = [], []
            while cur <= y + h and cur < H:
                if tar[cur, xi] > 0:
                    break
                cur += 1
            while cur <= y + h and cur < H:
                if tar[cur, xi] == 0:
                    break
                cur += 1
            while cur <= y + h and cur < H:
                if tar[cur, xi] > 0:
                    break
                cand_y.append(cur)
                cand_x.append(xi)
                cur += 1
            if cur <= y + h and cur < H:
                tar[np.array(cand_y, int), np.array(cand_x, int)] = 1
    return tar


def reconstruct_lines_between_staffs(gray: np.ndarray, mask: np.ndarray) -> np.ndarray:
    """homr build_label.reconstruct_lines_between_staffs: long black vertical lines (at least twice the tallest
    bar line, at least 100 px) that have no class yet become 'brackets'."""
    height, width = mask.shape
    result = np.zeros((height, width), dtype=np.uint8)
    barline_mask = np.isin(mask, ALL_BARLINES).astype(np.uint8) * 255
    num_labels, _, stats, _ = cv2.connectedComponentsWithStats(barline_mask)
    max_h = 0
    for i in range(1, num_labels):
        max_h = max(max_h, int(stats[i][3]))
    min_required = max(2 * max_h, 100)
    black = (gray == 0).astype(np.uint8) * 255
    kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (1, min_required))
    connected = cv2.morphologyEx(black, cv2.MORPH_OPEN, kernel)
    num_labels, labels, stats, _ = cv2.connectedComponentsWithStats(connected)
    for i in range(1, num_labels):
        if stats[i][3] >= min_required:
            result[labels == i] = 1
    mask[(result == 1) & (mask == 0)] = BRACKETS[0]
    return mask


def build_label(rgb: np.ndarray, seg: np.ndarray) -> np.ndarray:
    """homr D2DenseDataset._build_label on a DeepScoresV2 page (RGB) and its *_seg.png class map."""
    gray = cv2.cvtColor(rgb, cv2.COLOR_BGR2GRAY)  # homr converts its RGB array with COLOR_BGR2GRAY here
    mask = reconstruct_lines_between_staffs(gray, seg.copy())
    remap = np.zeros_like(mask)
    for class_value, new_value in sorted(CLASS_CHANNEL_MAP.items()):
        if class_value in HALF_WHOLE_NOTE:
            remap[fill_hole(mask, class_value) == 1] = new_value
        if class_value in STAFF:
            t = np.zeros_like(remap)
            t[mask == class_value] = 1
            remap[make_lines_stronger(t, (3, 3)) == 1] = new_value
        else:
            remap[mask == class_value] = new_value
    return remap


def resize_page(arr: np.ndarray) -> np.ndarray:
    """homr resize_image: Pillow's default (bicubic) resize to 1920 px wide."""
    h, w = arr.shape[:2]
    th = round(h * TARGET_WIDTH / w)
    if w == TARGET_WIDTH:
        return arr
    return np.array(Image.fromarray(arr).resize((TARGET_WIDTH, th)))


def prepare_page(image_path: str, seg_path: str) -> tuple[np.ndarray, np.ndarray]:
    """A DeepScoresV2 page as (gray page 1920 px wide, uint8; class mask of the same size, 0..5)."""
    rgb = np.array(Image.open(image_path).convert("RGB"))
    seg = np.array(Image.open(seg_path))
    if seg.ndim == 3:
        seg = seg[..., 0]
    if seg.shape != rgb.shape[:2]:
        raise ValueError(f"{os.path.basename(seg_path)}: size {seg.shape} differs from its page {rgb.shape[:2]}")
    label = build_label(rgb, seg.astype(np.uint8))
    rgb = resize_page(rgb)
    label = cv2.resize(label, (rgb.shape[1], rgb.shape[0]), interpolation=cv2.INTER_NEAREST)
    gray = cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY)
    return gray, label


def clahe(gray: np.ndarray) -> np.ndarray:
    """homr apply_clahe (after the gray conversion): CLAHE, clip limit 1, 8 x 8 tiles."""
    return cv2.createCLAHE(clipLimit=1.0, tileGridSize=(8, 8)).apply(gray)


# ------------------------------------------------------------------ windows (homr inference_segnet.py)


def window_origins(w: int, h: int, step: int = WIN) -> list[tuple[int, int]]:
    """Top-left corners of the reader's windows (step 320: the website and homr's main.py)."""
    out = []
    for yl in range(0, max(h, WIN), step):
        y = min(yl, h - WIN)
        for xl in range(0, max(w, WIN), step):
            out.append((min(xl, w - WIN), y))
    return out


def window(img: np.ndarray, x: int, y: int, pad: int) -> np.ndarray:
    """One 320 x 320 window; `pad` beyond the page (255 for the page, 0 for masks), like homr's extract_patch."""
    out = np.full((WIN, WIN), pad, img.dtype)
    y0, x0 = max(y, 0), max(x, 0)
    y1, x1 = min(y + WIN, img.shape[0]), min(x + WIN, img.shape[1])
    if y1 > y0 and x1 > x0:
        out[y0 - y:y1 - y, x0 - x:x1 - x] = img[y0:y1, x0:x1]
    return out


def tile_page(page: np.ndarray, label: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """All reader windows of a (CLAHE) page and its mask: uint8 [n, 320, 320] each."""
    o = window_origins(page.shape[1], page.shape[0])
    return (np.stack([window(page, x, y, 255) for x, y in o]), np.stack([window(label, x, y, 0) for x, y in o]))


# ------------------------------------------------------------------ page views: clean, scanned, phone photo


def _smooth_field(rng: np.random.Generator, h: int, w: int, amp: float, cells: tuple[int, int]) -> np.ndarray:
    g = rng.normal(0, 1, cells).astype(np.float32)
    return cv2.resize(g, (w, h), interpolation=cv2.INTER_CUBIC) * amp


def page_view(gray: np.ndarray, label: np.ndarray, rng: np.random.Generator, kind: str | None = None) -> tuple[np.ndarray, np.ndarray, str]:
    """A random view of a prepared page, as the reader would get it after its own steps (straightened to the page
    corners, resized to 1920 px wide), then CLAHE exactly as the reader does. Returns (CLAHE page, mask, kind).

    kinds: 'clean' (the page as rendered, maybe a different music size), 'scan' (slight tilt, contrast and
    gamma, toner noise, slight blur), 'photo' (what is left of a phone photo after straightening: some
    perspective, a curved page, uneven light and shadows, lower resolution, blur, sensor noise, JPEG)."""
    if kind is None:
        kind = rng.choice(["clean", "scan", "photo"], p=[0.25, 0.3, 0.45])
    h, w = gray.shape
    # music size: the page's content scaled by z on the 1920 px canvas (smaller or larger notation)
    z = 1.0 if (kind == "clean" and rng.random() < 0.5) else float(np.exp(rng.uniform(math.log(0.65), math.log(1.45))))
    src = gray.astype(np.uint8)
    lab = label
    if z < 0.9:  # shrink with area averaging first (no aliasing of thin lines)
        src = cv2.resize(src, (max(8, round(w * z)), max(8, round(h * z))), interpolation=cv2.INTER_AREA)
        lab = cv2.resize(lab, (src.shape[1], src.shape[0]), interpolation=cv2.INTER_NEAREST)
        zr = 1.0
    else:
        zr = z
    sh, sw = src.shape
    out_w = TARGET_WIDTH
    out_h = max(WIN, int(round(h * z)))
    # page placement: centered horizontally when smaller, random crop when larger
    tx = (out_w - sw * zr) / 2 if sw * zr <= out_w else -rng.uniform(0, sw * zr - out_w)
    ty = 0.0
    A = np.array([[zr, 0, tx], [0, zr, ty], [0, 0, 1]], np.float64)
    if kind != "clean":
        ang = rng.normal(0, 0.6 if kind == "scan" else 1.2)
        c = (out_w / 2, out_h / 2)
        R = np.vstack([cv2.getRotationMatrix2D(c, float(ang), 1.0), [0, 0, 1]])
        A = R @ A
    if kind == "photo":
        j = 0.025 * min(out_w, out_h)
        pts = np.float32([[0, 0], [out_w, 0], [out_w, out_h], [0, out_h]])
        P = cv2.getPerspectiveTransform(pts, (pts + rng.uniform(-j, j, pts.shape)).astype(np.float32))
        A = P @ A
    img = cv2.warpPerspective(src, A, (out_w, out_h), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_CONSTANT, borderValue=255)
    msk = cv2.warpPerspective(lab, A, (out_w, out_h), flags=cv2.INTER_NEAREST, borderMode=cv2.BORDER_CONSTANT, borderValue=0)
    if kind == "photo" and rng.random() < 0.7:  # curved page: a smooth displacement field
        amp = rng.uniform(1.0, 7.0)
        dx = _smooth_field(rng, out_h, out_w, amp, (4, 3))
        dy = _smooth_field(rng, out_h, out_w, amp, (4, 3))
        gx, gy = np.meshgrid(np.arange(out_w, dtype=np.float32), np.arange(out_h, dtype=np.float32))
        img = cv2.remap(img, gx + dx, gy + dy, cv2.INTER_LINEAR, borderMode=cv2.BORDER_CONSTANT, borderValue=255)
        msk = cv2.remap(msk, gx + dx, gy + dy, cv2.INTER_NEAREST, borderMode=cv2.BORDER_CONSTANT, borderValue=0)
    if kind == "clean":
        return clahe(img), msk, kind
    f = img.astype(np.float32) / 255.0
    if kind == "photo":
        # lower resolution of the camera (then the reader's resize back to 1920 px)
        if rng.random() < 0.6:
            s = rng.uniform(0.45, 0.9)
            small = cv2.resize(f, (max(8, int(out_w * s)), max(8, int(out_h * s))), interpolation=cv2.INTER_AREA)
            f = cv2.resize(small, (out_w, out_h), interpolation=cv2.INTER_LINEAR if rng.random() < 0.5 else cv2.INTER_CUBIC)
        # paper and light: ink is not pure black, paper is not white, light falls off and has shadows
        ink = rng.uniform(0.0, 0.35)
        paper = rng.uniform(0.55, 1.0)
        light = 1.0 + _smooth_field(rng, out_h, out_w, rng.uniform(0.05, 0.25), (3, 3))
        yy, xx = np.mgrid[0:out_h, 0:out_w].astype(np.float32)
        gdir = rng.uniform(0, 2 * np.pi)
        grad = ((xx / out_w - 0.5) * np.cos(gdir) + (yy / out_h - 0.5) * np.sin(gdir)) * rng.uniform(0, 0.5)
        light = light * (1.0 + grad)
        if rng.random() < 0.35:  # a soft shadow (a hand or a phone)
            cx, cy = rng.uniform(0, out_w), rng.uniform(0, out_h)
            r = rng.uniform(0.2, 0.6) * out_w
            d = np.sqrt((xx - cx) ** 2 + (yy - cy) ** 2)
            light = light * (1.0 - rng.uniform(0.2, 0.55) * np.clip(1.0 - d / r, 0, 1) ** 0.5)
        f = (ink + (paper - ink) * f) * light
        if rng.random() < 0.8:
            k = rng.choice([3, 5, 7])
            if rng.random() < 0.3:  # motion blur
                kern = np.zeros((k, k), np.float32)
                kern[k // 2, :] = 1.0 / k
                M = cv2.getRotationMatrix2D((k / 2 - 0.5, k / 2 - 0.5), rng.uniform(0, 180), 1.0)
                kern = cv2.warpAffine(kern, M, (k, k))
                f = cv2.filter2D(f, -1, kern / max(kern.sum(), 1e-6))
            else:
                f = cv2.GaussianBlur(f, (k, k), rng.uniform(0.4, 1.6))
        f = f + rng.normal(0, rng.uniform(0.005, 0.04), f.shape).astype(np.float32)
    else:  # scan
        lo, hi = rng.uniform(0.0, 0.25), rng.uniform(0.8, 1.0)
        f = lo + (hi - lo) * f
        if rng.random() < 0.5:
            f = cv2.GaussianBlur(f, (3, 3), rng.uniform(0.3, 0.9))
        if rng.random() < 0.5:
            f = f + rng.normal(0, rng.uniform(0.005, 0.03), f.shape).astype(np.float32)
    f = np.clip(f, 0, 1) ** rng.uniform(0.7, 1.4)
    img = np.clip(f * 255.0 + 0.5, 0, 255).astype(np.uint8)
    if kind == "photo" and rng.random() < 0.7:
        ok, enc = cv2.imencode(".jpg", img, [cv2.IMWRITE_JPEG_QUALITY, int(rng.integers(35, 92))])
        if ok:
            img = cv2.imdecode(enc, cv2.IMREAD_GRAYSCALE)
    return clahe(img), msk, kind


def sample_windows(page: np.ndarray, label: np.ndarray, rng: np.random.Generator, n: int, focus: float = 0.75) -> tuple[np.ndarray, np.ndarray]:
    """n random 320 px windows of a view: `focus` of them around a random music pixel, the rest anywhere
    (margins too, which the reader also sees)."""
    h, w = page.shape
    ys, xs = np.nonzero(label[::4, ::4])
    imgs, labs = [], []
    for _ in range(n):
        if len(ys) and rng.random() < focus:
            i = rng.integers(len(ys))
            cx, cy = xs[i] * 4, ys[i] * 4
            x = int(np.clip(cx - rng.integers(0, WIN), 0, max(0, w - WIN)))
            y = int(np.clip(cy - rng.integers(0, WIN), 0, max(0, h - WIN)))
        else:
            x = int(rng.integers(0, max(1, w - WIN + 1)))
            y = int(rng.integers(0, max(1, h - WIN + 1)))
        imgs.append(window(page, x, y, 255))
        labs.append(window(label, x, y, 0))
    return np.stack(imgs), np.stack(labs)


# ------------------------------------------------------------------ scores


def confusion(pred: np.ndarray, ref: np.ndarray, k: int = CLASSES) -> np.ndarray:
    """k x k pixel counts (rows: reference class, columns: predicted class)."""
    return np.bincount(ref.astype(np.int64).ravel() * k + pred.astype(np.int64).ravel(), minlength=k * k).reshape(k, k)


def iou_from_confusion(c: np.ndarray) -> list[float | None]:
    out = []
    for i in range(c.shape[0]):
        tp = c[i, i]
        den = c[i, :].sum() + c[:, i].sum() - tp
        out.append(float(tp / den) if den > 0 else None)
    return out


def mean_iou(ious: list[float | None], classes=range(1, CLASSES)) -> float:
    v = [ious[i] for i in classes if ious[i] is not None]
    return float(np.mean(v)) if v else 0.0
