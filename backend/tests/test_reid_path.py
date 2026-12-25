import importlib
from pathlib import Path


def test_model_found_in_app_layout(monkeypatch):
    """In the Windows/Linux app the model sits in <app_root>/data/models, one folder nearer than in the source tree."""
    monkeypatch.delenv("DIF_REID_MODEL", raising=False)
    from app.services import reid
    here = Path(reid.__file__).resolve(); app_copy = here.parents[2] / "data/models/osnet_ain_x1_0_vehicle_reid.onnx"
    real = Path.is_file
    monkeypatch.setattr(Path, "is_file", lambda self: self == app_copy or (real(self) and self != here.parents[3] / "data/models/osnet_ain_x1_0_vehicle_reid.onnx"))
    try:
        importlib.reload(reid)
        assert reid.MODEL == app_copy
    finally:
        monkeypatch.undo(); importlib.reload(reid)
