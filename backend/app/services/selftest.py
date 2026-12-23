"""A 1-second end-to-end check the desktop app runs on every start, on the customer's own PC.
It builds a few tiny pictures (two identical, one re-saved smaller, one different), runs the real scan code on them and checks the groups.
If something on this PC stops matching from working, the app says so in plain words instead of silently showing "no match"."""
from __future__ import annotations
import random, tempfile
from pathlib import Path


def run() -> dict:
    problems: list[str] = []; notes: list[str] = []
    try:
        from PIL import Image
        from . import filesystem as fs
        from .duplicates import compute_hashes, find_groups
    except Exception as e:                                           # a library is missing or will not load on this PC
        return {"ok": False, "problems": [f"A part of the picture engine could not start: {type(e).__name__}: {e}"], "notes": []}
    try:
        with tempfile.TemporaryDirectory(prefix="clonex-selftest-") as td:
            d = Path(td); rnd = random.Random(7)
            def make(seed: int) -> "Image.Image":
                r = random.Random(seed); im = Image.new("RGB", (240, 180), (r.randrange(256),) * 3)
                px = im.load()
                for _ in range(60):
                    x0, y0, w, h = r.randrange(200), r.randrange(140), r.randrange(10, 60), r.randrange(10, 60)
                    c = (r.randrange(256), r.randrange(256), r.randrange(256))
                    for x in range(x0, min(240, x0 + w)):
                        for y in range(y0, min(180, y0 + h)): px[x, y] = c
                return im
            a = make(1); a.save(d / "a.jpg", quality=92)
            (d / "a_copy.jpg").write_bytes((d / "a.jpg").read_bytes())
            a.resize((160, 120), Image.LANCZOS).save(d / "a_small.jpg", quality=80)
            make(99).save(d / "other.jpg", quality=92)
            files = fs.scan_images(d, True)
            if len(files) != 4: problems.append(f"Reading a folder found {len(files)} of 4 test pictures.")
            recs = []
            for f in files:
                h = compute_hashes(Path(f["path"]))
                if h.get("error"): problems.append(f"Could not read a test picture: {h['error']}")
                if h.get("sha256"): recs.append({**f, **h})
            groups = find_groups(recs, "balanced", True, False)
            names = [sorted(m["name"] for m in g["files"]) for g in groups]
            if not any({"a.jpg", "a_copy.jpg"} <= set(n) for n in names): problems.append("Identical pictures were not matched together.")
            if not any({"a.jpg", "a_small.jpg"} <= set(n) for n in names): problems.append("A smaller copy of a picture was not matched.")
            if any("other.jpg" in n for n in names): problems.append("A different picture was wrongly matched.")
    except Exception as e:
        problems.append(f"The matching test crashed: {type(e).__name__}: {e}")
    try:
        import cv2  # noqa: F401
    except Exception as e:
        notes.append(f"Extra keypoint check unavailable ({type(e).__name__}); pictures that were cropped or rotated may not match.")
    return {"ok": not problems, "problems": problems, "notes": notes}
