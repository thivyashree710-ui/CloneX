"""Vehicle re-identification embeddings (OpenVINO vehicle-reid-0001, OSNet-AIN, MIT licence).

One 512-number vector per picture; the same physical vehicle gives close vectors, another vehicle of the
same model and colour gives farther ones. Used as an identity signal next to the keypoint/line-up check,
never alone. Preprocessing follows the model's accuracy-check.yml: Pillow bilinear resize to 208x208, RGB,
raw 0-255 values (the network normalises its own input with InstanceNorm).
"""
from __future__ import annotations

import os
import threading
from pathlib import Path

import numpy as np
from PIL import Image, ImageOps

_NAME = "data/models/osnet_ain_x1_0_vehicle_reid.onnx"
_HERE = Path(__file__).resolve()
# parents[3]: the source folder (<project>/data/models). parents[2]: the Windows/Linux app (<app_root>/data/models, next to the app folder).
MODEL = Path(os.environ.get("DIF_REID_MODEL") or next((p for p in (_HERE.parents[3] / _NAME, _HERE.parents[2] / _NAME) if p.is_file()), _HERE.parents[3] / _NAME))
SIZE = 208
BATCH = 16


class ReID:
    _compiled = None; _lock = threading.Lock(); _failed: str | None = None
    THREADS = max(1, min(4, os.cpu_count() or 4))     # leave cores for the rest of the PC

    @classmethod
    def available(cls) -> str | None:
        """None when usable, else a short reason."""
        if cls._failed: return cls._failed
        if not MODEL.is_file(): return "the vehicle Re-ID model is not on this computer"
        try:
            import openvino  # noqa: F401
        except ImportError:
            return "OpenVINO is not installed"
        return None

    @classmethod
    def _load(cls):
        with cls._lock:
            if cls._compiled is None:
                import openvino as ov
                core = ov.Core()
                cls._compiled = core.compile_model(str(MODEL), "CPU", {"INFERENCE_NUM_THREADS": cls.THREADS, "PERFORMANCE_HINT": "LATENCY"})
            return cls._compiled

    @staticmethod
    def _prep(path: str) -> np.ndarray | None:
        try:
            with Image.open(path) as im:
                im = ImageOps.exif_transpose(im).convert("RGB").resize((SIZE, SIZE), Image.BILINEAR)
                return np.asarray(im, np.float32).transpose(2, 0, 1)
        except Exception:
            return None

    @classmethod
    def embed(cls, paths: list[str], cancel: threading.Event | None = None, tick=lambda n: None) -> dict[str, np.ndarray]:
        """Unit-length 512-d vector per readable picture, in batches of BATCH."""
        net = cls._load(); out: dict[str, np.ndarray] = {}
        for k in range(0, len(paths), BATCH):
            if cancel is not None and cancel.is_set(): raise InterruptedError()
            chunk = paths[k:k + BATCH]; arrs = [cls._prep(p) for p in chunk]
            ok = [(p, a) for p, a in zip(chunk, arrs) if a is not None]
            if ok:
                v = net(np.stack([a for _, a in ok]))[0]
                v = v / np.maximum(np.linalg.norm(v, axis=1, keepdims=True), 1e-6)
                out.update({p: v[i].astype(np.float32) for i, (p, _) in enumerate(ok)})
            tick(len(chunk))
        return out
