#!/usr/bin/env python3
"""Slice the calico sprite sheets into individual, aligned animation frames.

Each sprite is found by connected-component labelling of the alpha channel,
grouped into rows, cleaned (the soft halo baked into the sheet is removed) and
pasted onto a square canvas so that every frame of a skin shares the same
scale and the same anchor point (bottom-centre = the cat's feet).

Usage:  python3 tools/extract_frames.py            (writes extension/skins/*)
"""
import json
import os
import sys
from collections import deque

import numpy as np
from PIL import Image, ImageFilter

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, "assets", "src")
OUT = os.path.join(ROOT, "extension", "skins")

OUT_SIZE = 256          # square canvas written to disk (px)
SOLID = 70              # alpha threshold used to find sprites
HALO_CUT = 48           # alpha below this is treated as background glow

# ---------------------------------------------------------------------------
# Skin manifests: row index -> list of (animation, [frame indices in that row])
# "fps" is the playback speed, "loop" whether the clip cycles.
# ---------------------------------------------------------------------------
SKINS = {
    "calico": {
        "file": "sheet_a.png",
        # the artist drew some rows at a smaller scale than others; these
        # factors bring every animation to the same cat size as "idle"
        "scale": {"walk": 1.1, "run": 1.17, "look": 1.16, "jump": 1.42,
                  "paw": 1.13, "stretch": 1.08, "sleep": 1.05, "yawn": 1.05},
        "rows": {
            0: [("idle", range(0, 8))],
            1: [("walk", range(0, 7))],
            2: [("run", range(0, 7))],
            3: [("look", range(0, 3)), ("sleep", range(3, 6)), ("jump", range(6, 10))],
            4: [("paw", range(0, 4)), ("yawn", [4]), ("stretch", range(5, 9))],
        },
    },
    "calico_kitten": {
        "file": "sheet_b.png",
        "scale": {"walk": 1.12, "run": 1.18, "look": 1.07, "pounce": 1.24,
                  "stretch": 1.12, "roll": 1.1, "sleep": 1.06, "yawn": 1.02},
        "rows": {
            0: [("idle", range(0, 7))],
            1: [("walk", range(0, 7))],
            2: [("run", range(0, 7))],
            3: [("look", range(0, 6))],
            4: [("sleep", range(0, 6))],
            5: [("pounce", range(0, 7))],
            6: [("roll", range(0, 7))],
            7: [("yawn", range(0, 4)), ("stretch", range(4, 7))],
        },
    },
}


def label(mask):
    """8-connected component labelling (pure numpy/python, no scipy)."""
    h, w = mask.shape
    lab = np.zeros((h, w), np.int32)
    n = 0
    ys, xs = np.nonzero(mask)
    for y0, x0 in zip(ys, xs):
        if lab[y0, x0]:
            continue
        n += 1
        lab[y0, x0] = n
        q = deque([(y0, x0)])
        while q:
            y, x = q.popleft()
            for dy in (-1, 0, 1):
                yy = y + dy
                if yy < 0 or yy >= h:
                    continue
                for dx in (-1, 0, 1):
                    xx = x + dx
                    if 0 <= xx < w and mask[yy, xx] and not lab[yy, xx]:
                        lab[yy, xx] = n
                        q.append((yy, xx))
    return lab, n


def find_sprites(alpha):
    mask = alpha > SOLID
    lab, n = label(mask)
    comps = []
    for i in range(1, n + 1):
        ys, xs = np.nonzero(lab == i)
        comps.append(dict(id=i, area=len(ys), x0=xs.min(), x1=xs.max() + 1,
                          y0=ys.min(), y1=ys.max() + 1))
    big = [c for c in comps if c["area"] >= 1500]
    small = [c for c in comps if c["area"] < 1500]
    # attach whiskers / stray specks to the nearest big sprite
    for s in small:
        cx, cy = (s["x0"] + s["x1"]) / 2, (s["y0"] + s["y1"]) / 2
        best = min(big, key=lambda b: max(b["x0"] - cx, 0, cx - b["x1"]) +
                   max(b["y0"] - cy, 0, cy - b["y1"]))
        d = max(best["x0"] - cx, 0, cx - best["x1"]) + max(best["y0"] - cy, 0, cy - best["y1"])
        if d < 25:
            best.setdefault("extra", []).append(s["id"])
    # rows: cluster by vertical centre
    big.sort(key=lambda c: (c["y0"] + c["y1"]) / 2)
    rows = []
    for c in big:
        cy = (c["y0"] + c["y1"]) / 2
        if rows and abs(cy - rows[-1]["cy"]) < 60:
            rows[-1]["items"].append(c)
            rows[-1]["cy"] = np.mean([(i["y0"] + i["y1"]) / 2 for i in rows[-1]["items"]])
        else:
            rows.append(dict(cy=cy, items=[c]))
    for r in rows:
        r["items"].sort(key=lambda c: c["x0"])
    return lab, [r["items"] for r in rows]


def cut_sprite(img, alpha, lab, comp):
    """Return RGBA crop of one sprite with halo removed, plus its bbox."""
    ids = [comp["id"]] + comp.get("extra", [])
    core = np.isin(lab, ids)
    # grow the core a little so anti-aliased edges are kept, but not the glow
    core_img = Image.fromarray((core * 255).astype(np.uint8)).filter(ImageFilter.MaxFilter(5))
    keep = np.array(core_img) > 0
    a = alpha.astype(np.float32)
    a = np.clip((a - HALO_CUT) / (230 - HALO_CUT), 0, 1) * 255
    a[~keep] = 0
    ys, xs = np.nonzero(a > 0)
    x0, x1, y0, y1 = xs.min(), xs.max() + 1, ys.min(), ys.max() + 1
    rgba = img[y0:y1, x0:x1].copy()
    rgba[..., 3] = a[y0:y1, x0:x1].astype(np.uint8)
    # de-fringe: pull edge colours towards the dark outline so no glow tint
    edge = (rgba[..., 3] > 0) & (rgba[..., 3] < 200)
    rgba[..., :3][edge] = (rgba[..., :3][edge] * 0.55).astype(np.uint8)
    return rgba, (x0, y0, x1, y1)


def build(skin_name, spec):
    src = np.array(Image.open(os.path.join(SRC, spec["file"])).convert("RGBA"))
    alpha = src[..., 3]
    lab, rows = find_sprites(alpha)
    print(f"[{skin_name}] rows found: {[len(r) for r in rows]}")

    frames = {}  # anim -> list of (rgba, anchor_x, baseline)
    for ri, groups in spec["rows"].items():
        row = rows[ri]
        for anim, idxs in groups:
            idxs = list(idxs)
            cuts = [cut_sprite(src, alpha, lab, row[i]) for i in idxs]
            baseline = max(b[3] for _, b in cuts)   # shared floor of the clip
            f = spec.get("scale", {}).get(anim, 1.0)
            if f != 1.0:
                # rescale each sprite, keeping its offset from the clip floor
                scaled = []
                for rgba, (x0, y0, x1, y1) in cuts:
                    h, w = rgba.shape[:2]
                    nw, nh = max(1, round(w * f)), max(1, round(h * f))
                    im = Image.fromarray(rgba).resize((nw, nh), Image.LANCZOS)
                    ny1 = baseline - (baseline - y1) * f
                    scaled.append((np.array(im), (x0, round(ny1 - nh), x0 + nw, round(ny1))))
                cuts = scaled
            out = []
            for rgba, (x0, y0, x1, y1) in cuts:
                a = rgba[..., 3].astype(np.float64)
                # horizontal anchor = centre of mass of the body (stable gait)
                cx = (a.sum(0) * np.arange(a.shape[1])).sum() / a.sum()
                out.append((rgba, x0 + cx, y0, baseline))
            frames[anim] = out

    # common canvas: max extent around the anchor over all frames
    ext_l = ext_r = ext_u = 0
    entries = []
    for anim, clip in frames.items():
        for i, (rgba, ax_abs, y0, base) in enumerate(clip):
            a = rgba[..., 3].astype(np.float64)
            cx = (a.sum(0) * np.arange(a.shape[1])).sum() / a.sum()
            h, w = rgba.shape[:2]
            entries.append((anim, i, rgba, cx, base - y0))  # bottom gap = base-(y0+h)
            ext_l = max(ext_l, cx)
            ext_r = max(ext_r, w - cx)
            ext_u = max(ext_u, base - y0)
    half = max(ext_l, ext_r)
    side = int(np.ceil(max(2 * half, ext_u) + 8))
    scale = OUT_SIZE / side
    print(f"[{skin_name}] canvas {side}px -> {OUT_SIZE}px (scale {scale:.3f})")

    skin_dir = os.path.join(OUT, skin_name)
    os.makedirs(skin_dir, exist_ok=True)
    for f in os.listdir(skin_dir):
        if f.endswith(".png"):
            os.remove(os.path.join(skin_dir, f))
    meta = {"size": OUT_SIZE, "baseline": round((side - 4) / side, 4),
            "anims": {}, "boxes": {}}
    for anim, i, rgba, cx, top_to_base in entries:
        h, w = rgba.shape[:2]
        canvas = Image.new("RGBA", (side, side), (0, 0, 0, 0))
        px = int(round(side / 2 - cx))
        py = int(round(side - 4 - top_to_base))
        canvas.paste(Image.fromarray(rgba), (px, py))
        # hit box (fractions of the canvas) so clicks only land on the cat
        meta["boxes"].setdefault(anim, []).append(
            [round(px / side, 3), round(py / side, 3),
             round((px + w) / side, 3), round((py + h) / side, 3)])
        canvas = canvas.resize((OUT_SIZE, OUT_SIZE), Image.LANCZOS)
        canvas.save(os.path.join(skin_dir, f"{anim}_{i}.png"), optimize=True)
        meta["anims"].setdefault(anim, 0)
        meta["anims"][anim] += 1
    # how tall a sitting cat is, relative to the canvas (for sizing)
    idle = [e for e in entries if e[0] == "idle"][0]
    meta["sitHeight"] = round(float(idle[4]) / side, 3)
    with open(os.path.join(skin_dir, "skin.json"), "w") as fh:
        json.dump(meta, fh, indent=1)
    print(f"[{skin_name}] {meta}")


if __name__ == "__main__":
    for name, spec in SKINS.items():
        if len(sys.argv) > 1 and name not in sys.argv[1:]:
            continue
        build(name, spec)
