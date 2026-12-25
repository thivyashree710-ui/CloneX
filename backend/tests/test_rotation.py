import numpy as np
from PIL import Image
from app.services import duplicates as d


def test_rotated_copy_joins_only_with_rotation_pass(tmp_path):
    rng = np.random.default_rng(1)
    mk = lambda: Image.fromarray((rng.random((8, 12, 3)) * 255).astype("uint8")).resize((240, 160), Image.BICUBIC)
    a = mk(); a.save(tmp_path / "a.png"); a.rotate(90, expand=True).save(tmp_path / "a90.png"); mk().save(tmp_path / "c.png")
    recs = [{"path": str(p), "dir": ".", "size": 1, "mtime_ns": 1, **d.compute_hashes(p)} for p in sorted(tmp_path.glob("*.png"))]
    plain = d.find_groups(recs, "balanced", True, False)
    assert plain == []
    got = d.rotation_groups(recs, plain, "balanced")
    assert [sorted(f["path"].rsplit("/", 1)[1] for f in g["files"]) for g in got] == [["a.png", "a90.png"]]
