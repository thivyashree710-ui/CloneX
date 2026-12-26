"""No AI level: copies of one picture group together, an unrelated picture does not, and nothing imports an AI library."""
import sys, numpy as np
from PIL import Image, ImageEnhance
from app.services.modelfree import modelfree_groups

def _pic(seed):
    rng = np.random.default_rng(seed); a = np.zeros((240, 320, 3), np.uint8)
    for _ in range(40):                                   # random rectangles = lots of corners for ORB
        x, y = rng.integers(0, 280), rng.integers(0, 200); a[y:y + rng.integers(10, 40), x:x + rng.integers(10, 40)] = rng.integers(0, 255, 3)
    return Image.fromarray(a)

def test_groups_copies_not_strangers(tmp_path):
    recs = []
    for s in range(6):                                    # 6 different pictures, each with a resized and a brighter copy
        im = _pic(s); im.save(tmp_path / f"{s}_a.jpg", quality=92); im.resize((200, 150)).save(tmp_path / f"{s}_b.jpg", quality=90)
        ImageEnhance.Brightness(im).enhance(1.2).save(tmp_path / f"{s}_c.jpg", quality=90)
        recs += [{"path": str(tmp_path / f"{s}_{k}.jpg"), "sha256": f"{s}{k}"} for k in "abc"]
    groups = modelfree_groups(recs)
    for g in groups: assert len({p["path"].split("/")[-1][0] for p in g["files"]}) == 1      # never mixes two pictures
    assert sum(len(g["files"]) for g in groups) >= 12                                          # most copies found


def test_no_ai_imports():
    import app.services.modelfree as m
    src = open(m.__file__).read()
    assert not any(f"import {x}" in src or f"from {x}" in src for x in ("torch", "onnxruntime", "openvino", "transformers", "sklearn", ".reid", ".suggest"))


def test_big_group_not_split(tmp_path):
    """15 copies of one picture must form ONE group (an old nearest-10 shortcut split groups bigger than 11)."""
    im = _pic(99); recs = []
    for k in range(15):
        im.resize((320 - 6 * k, 240 - 4 * k)).save(tmp_path / f"c{k}.jpg", quality=95 - k)
        recs.append({"path": str(tmp_path / f"c{k}.jpg"), "sha256": f"c{k}"})
    for s in range(3):
        _pic(s).save(tmp_path / f"o{s}.jpg"); recs.append({"path": str(tmp_path / f"o{s}.jpg"), "sha256": f"o{s}"})
    groups = [g for g in modelfree_groups(recs) if any("/c" in f["path"] for f in g["files"])]
    assert len(groups) == 1 and len(groups[0]["files"]) == 15
