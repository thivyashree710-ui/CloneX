import os, sys
from pathlib import Path
import numpy as np, pytest
from PIL import Image
from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from app.core.config import Settings
from app.main import create_app

TOKEN = "test-token-123"


def make_image(path: Path, size=(120, 80), seed=0, fmt=None):
    rng = np.random.default_rng(seed)
    arr = rng.integers(0, 255, (size[1], size[0], 3), dtype=np.uint8)
    path.parent.mkdir(parents=True, exist_ok=True)
    Image.fromarray(arr).save(path, fmt)
    return path


@pytest.fixture()
def env(tmp_path):
    lib = tmp_path / "library"
    (lib / "cars").mkdir(parents=True); (lib / "trucks" / "heavy").mkdir(parents=True); (lib / ".hidden").mkdir()
    make_image(lib / "a.jpg", seed=1); make_image(lib / "b.png", (60, 60), seed=2); make_image(lib / "img10.bmp", seed=3); make_image(lib / "img2.webp", seed=4)
    make_image(lib / "cars" / "c1.jpg", seed=5); make_image(lib / "trucks" / "heavy" / "t1.tiff", seed=6)
    make_image(lib / ".hidden" / "h.jpg", seed=7)
    (lib / "notes.txt").write_text("not an image")
    (lib / "broken.jpg").write_bytes(b"this is not a jpeg")
    outside = tmp_path / "outside"; outside.mkdir(); make_image(outside / "secret.jpg", seed=9)
    s = Settings(data_dir=tmp_path / "data", thumb_dir=tmp_path / "thumbs", cache_dir=tmp_path / "cache", frontend_dist=tmp_path / "nodist", token=TOKEN, deep_enabled=False)
    app = create_app(s)
    client = TestClient(app, base_url="http://127.0.0.1:8765")
    client.cookies.set("dif_session", TOKEN)
    return type("Env", (), dict(tmp=tmp_path, lib=lib, outside=outside, client=client, app=app, settings=s))
