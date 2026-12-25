"""The "dupeGuru" scan option: our own code for the idea dupeGuru's Picture mode uses (github.com/arsenetar/dupeguru;
its code is GPL-3 and none of it is copied here).

Each picture -> 15 x 15 grid of average colours (cells follow the picture's own shape). Two pictures match when the
average colour difference over the cells (|dR| + |dG| + |dB|, 0-765 per cell) is at most 100 - threshold; dupeGuru's
default threshold is 80. Groups: strongest matches first, and a picture joins a group only if it matches EVERY member
(no chaining). Finds re-saved, resized or lightly edited copies of the same photo, not the same object in another frame.
"""
from __future__ import annotations
import os, threading
from concurrent.futures import ThreadPoolExecutor
import numpy as np
from PIL import Image, ImageOps

GRID = 15
THRESHOLD = 80


def blocks(path: str):
    try:
        with Image.open(path) as im:
            return np.asarray(ImageOps.exif_transpose(im).convert("RGB").resize((GRID, GRID), Image.BOX), np.int16).reshape(-1, 3)
    except Exception:
        return None


def dupeguru_groups(records: list[dict], cancel: threading.Event | None = None, progress=lambda s, d, t: None,
                    note=lambda m: None, apart: bool = False, threshold: int = THRESHOLD) -> list[dict]:
    n = len(records); B: list = [None] * n; done = [0]; lock = threading.Lock()
    def one(i):
        if cancel is not None and cancel.is_set(): return
        B[i] = blocks(records[i]["path"])
        with lock:
            done[0] += 1
            if done[0] % 25 == 0 or done[0] == n: progress("hash", done[0], n)
    with ThreadPoolExecutor(max_workers=max(1, min(4, os.cpu_count() or 1))) as ex: list(ex.map(one, range(n)))
    if cancel is not None and cancel.is_set(): raise InterruptedError()
    ok_i = [i for i in range(n) if B[i] is not None]
    if len(ok_i) < 2: return []
    A = np.stack([B[i] for i in ok_i]).astype(np.int32); mean = A.mean(1); limit = 100 - threshold
    dirs = [os.path.dirname(records[i]["path"]) for i in ok_i]
    matches = []
    for x in range(len(ok_i) - 1):
        if cancel is not None and cancel.is_set(): raise InterruptedError()
        cand = np.nonzero(np.abs(mean[x + 1:] - mean[x]).sum(1) <= limit)[0] + x + 1      # exact shortcut: the cell average can't beat the overall-colour difference
        if apart: cand = np.array([y for y in cand if dirs[y] == dirs[x]], int)
        if not len(cand): continue
        d = np.abs(A[cand] - A[x][None]).sum(-1).mean(-1)
        for y, dv in zip(cand[d <= limit], d[d <= limit]): matches.append((100 - int(dv), x, int(y)))
        if x % 200 == 0: progress("pixel", x, len(ok_i))
    pairs = {(x, y) for _, x, y in matches} | {(y, x) for _, x, y in matches}
    matches.sort(key=lambda m: -m[0]); g_of: dict[int, int] = {}; groups: list[list[int]] = []; worst: list[int] = []
    for pct, x, y in matches:
        gx, gy = g_of.get(x), g_of.get(y)
        if gx is not None and gy is not None: continue
        if gx is None and gy is None:
            groups.append([x, y]); worst.append(pct); g_of[x] = g_of[y] = len(groups) - 1; continue
        g, z = (gx, y) if gx is not None else (gy, x)
        if all((z, m) in pairs for m in groups[g]): groups[g].append(z); g_of[z] = g; worst[g] = min(worst[g], pct)
    out = []
    for g, w in zip(groups, worst):
        files = sorted((records[ok_i[i]] for i in g), key=lambda r: r["path"])
        exact = len({r.get("sha256") for r in files}) == 1 and files[0].get("sha256")
        out.append({"stage": "exact" if exact else "pixel", "method": "exact" if exact else "near", "similarity": float(w), "files": files})
    out.sort(key=lambda g: (g["stage"] != "exact", -len(g["files"]), g["files"][0]["path"]))
    progress("pixel", len(ok_i), len(ok_i))
    return out
