from app.services.duplicates import Embedder


def test_openvino_copy_is_found_and_only_used_when_wanted(tmp_path, monkeypatch):
    """The apps run DINOv2 from an OpenVINO copy (no PyTorch). On a PC with PyTorch the copy is used only when DIF_DINO_OV=1."""
    (tmp_path / "dinov2_vits14_224.xml").write_text("x"); (tmp_path / "dinov2_vits14_224.bin").write_bytes(b"x")
    monkeypatch.setenv("DIF_DINO_DIR", str(tmp_path))
    monkeypatch.delenv("DIF_DINO_OV", raising=False)
    import importlib.util
    has_torch = importlib.util.find_spec("torch") is not None
    assert (Embedder._ov_path(224) is None) == has_torch
    monkeypatch.setenv("DIF_DINO_OV", "1")
    assert Embedder._ov_path(224) == tmp_path / "dinov2_vits14_224.xml"
    assert Embedder._ov_path(168) is None            # no copy for that size
