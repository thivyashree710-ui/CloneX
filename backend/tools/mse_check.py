"""Compare pictures by mean squared error (MSE): 0 = same pixels, higher = more different. A test tool, not used by the website.

    python tools/mse_check.py FOLDER     # lists the 20 closest pairs
"""
import sys
from pathlib import Path

import numpy as np
from PIL import Image

SIZE = 64


def load(path) -> np.ndarray:
    with Image.open(path) as im:
        return np.asarray(im.convert("L").resize((SIZE, SIZE)), np.float32)      # float: uint8 subtraction would wrap around


def mse(a: np.ndarray, b: np.ndarray) -> float:
    if a.shape != b.shape:
        raise ValueError("Images must have the same dimensions for MSE")
    return float(np.mean(np.square(a.astype(np.float32) - b.astype(np.float32))))


if __name__ == "__main__":
    dark, light = np.full((2, 2), 10, np.uint8), np.full((2, 2), 30, np.uint8)
    assert mse(dark, dark) == 0 and mse(dark, light) == 400
    paths = sorted(p for p in Path(sys.argv[1]).rglob("*") if p.suffix.lower() in (".jpg", ".jpeg", ".png"))
    ims = [load(p) for p in paths]                                               # shortcut: every pair, fine for a few thousand pictures
    pairs = sorted((mse(ims[i], ims[j]), i, j) for i in range(len(ims)) for j in range(i + 1, len(ims)))
    for score, i, j in pairs[:20]:
        print(f"{score:8.1f}  {paths[i].name}  {paths[j].name}")
