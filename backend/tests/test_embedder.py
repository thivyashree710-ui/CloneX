import importlib.util
from app.services.duplicates import Embedder


def test_embedder_unavailable_without_torch(monkeypatch):
    """The app builds ship without PyTorch: the AI check must report itself unavailable (so labelling falls back to the plain check), not crash on import."""
    real = importlib.util.find_spec
    monkeypatch.setattr(importlib.util, "find_spec", lambda name, *a, **k: None if name == "torch" else real(name, *a, **k))
    monkeypatch.setattr(Embedder, "_failed", None)
    assert "PyTorch" in (Embedder.available() or "")
