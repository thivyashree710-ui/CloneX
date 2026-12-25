import numpy as np
from PIL import Image
from app.services.dupeguru import dupeguru_groups


def test_dupeguru_groups_resized_copy_not_other_picture(tmp_path):
    rng = np.random.default_rng(0)
    base = (rng.random((60, 80, 3)) * 255).astype(np.uint8)
    other = (rng.random((60, 80, 3)) * 255).astype(np.uint8)
    a, b, c = tmp_path / "a.png", tmp_path / "b.png", tmp_path / "c.png"
    Image.fromarray(base).save(a); Image.fromarray(base).resize((160, 120)).save(b); Image.fromarray(other).save(c)
    recs = [{"path": str(p), "sha256": p.name} for p in (a, b, c)]
    groups = dupeguru_groups(recs)
    assert [[f["path"] for f in g["files"]] for g in groups] == [[str(a), str(b)]]
