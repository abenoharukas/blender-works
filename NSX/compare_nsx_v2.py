#!/usr/bin/env python3
"""Build a reference-vs-render contact sheet for NSX v2."""
from pathlib import Path
import numpy as np
import bpy

ROOT = Path(__file__).resolve().parent
OUT = Path("/tmp/blender-works/NSX")
OUT.mkdir(parents=True, exist_ok=True)
REF = ROOT / "refs"


def load(path):
    img = bpy.data.images.load(str(path))
    w, h = img.size
    return np.array(img.pixels[:], dtype=np.float32).reshape(h, w, 4)[::-1, :, :3].copy()


def save(px, path):
    h, w = px.shape[:2]
    rgba = np.concatenate([np.clip(px, 0, 1), np.ones((h, w, 1), np.float32)], axis=2)
    img = bpy.data.images.new(path.stem, width=w, height=h, alpha=False)
    img.pixels.foreach_set(rgba[::-1].ravel())
    img.filepath_raw = str(path)
    img.file_format = "PNG"
    img.save()


def resize(src, width):
    h, w, _ = src.shape
    oh = max(1, int(round(h * width / w)))
    ys = np.clip(np.rint(np.arange(oh) * h / oh).astype(int), 0, h - 1)
    xs = np.clip(np.rint(np.arange(width) * w / width).astype(int), 0, w - 1)
    return src[ys][:, xs]


def place_panel(car, target_px, panel_w, panel_h, baseline, guides=True):
    h, w, _ = car.shape
    scale = target_px / w
    img = resize(car, target_px)
    ph, pw, _ = img.shape
    out = np.full((panel_h, panel_w, 3), 0.26, dtype=np.float32)
    ox = (panel_w - pw) // 2
    oy = baseline - ph
    y0, y1 = max(0, oy), min(panel_h, oy + ph)
    x0, x1 = max(0, ox), min(panel_w, ox + pw)
    if y1 > y0 and x1 > x0:
        out[y0:y1, x0:x1] = img[y0 - oy:y1 - oy, x0 - ox:x1 - ox]
    if guides:
        for frac in (0.25, 0.5, 0.75):
            gx = int(ox + pw * frac)
            if 0 <= gx < panel_w:
                out[:, gx] = out[:, gx] * 0.72 + np.array([0.10, 0.45, 0.95]) * 0.28
        gy = int(baseline - ph * 0.5)
        if 0 <= gy < panel_h:
            out[gy, :] = out[gy, :] * 0.72 + np.array([0.95, 0.15, 0.10]) * 0.28
    return out


def crop_render(name, axis, span, center, cross_span):
    ppm = 1200 / (4.95 if axis == "length" else 2.55)
    if name == "side":
        x0, x1 = int(600 - 2.36 * ppm), int(600 + 2.36 * ppm)
        y0, y1 = int(600 - (1.27 - 0.62) * ppm), int(600 - (-0.06 - 0.62) * ppm)
    elif name == "top":
        x0, x1 = int(600 - 2.36 * ppm), int(600 + 2.36 * ppm)
        y0, y1 = int(600 - 1.08 * ppm), int(600 + 1.08 * ppm)
    else:
        x0, x1 = int(600 - cross_span * ppm), int(600 + cross_span * ppm)
        y0, y1 = int(600 - (1.27 - 0.62) * ppm), int(600 - (-0.06 - 0.62) * ppm)
    return load(OUT / f"v2-ortho-{name}.png")[y0:y1, x0:x1]


cells = []
for name, ref_name, ref_crop, axis, target in (
    ("side", "clean_side.png", (45, 375, 10, 1110), "length", 760),
    ("front", "clean_front.png", (80, 400, 25, 525), "width", 610),
    ("rear", "clean_rear.png", (60, 400, 25, 525), "width", 610),
    ("top", "clean_top.png", (10, 460, 10, 1110), "length", 760),
):
    ref = load(REF / ref_name)
    if ref_crop:
        y0, y1, x0, x1 = ref_crop
        ref = ref[y0:y1, x0:x1]
    ren = crop_render(name, axis, 4.95 if axis == "length" else 2.55, 0.62, 1.08)
    top = place_panel(ref, target, 900, 270, 250)
    bot = place_panel(ren, target, 900, 270, 250)
    cell = np.concatenate([top, bot], axis=0)
    cell[265:275, :, :] = 0.08
    cells.append(cell)

sheet = np.concatenate([np.concatenate(cells[:2], axis=1), np.concatenate(cells[2:], axis=1)], axis=0)
save(sheet, OUT / "v2-reference-comparison.png")
print("wrote", OUT / "v2-reference-comparison.png")
