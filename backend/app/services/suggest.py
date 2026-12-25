"""Suggest a class for a group of pictures by asking the worker (tools/suggest_worker.py). Suggestions only; nothing is labelled."""
from __future__ import annotations
import json, os, subprocess, threading
from pathlib import Path

WORKER = Path(__file__).resolve().parents[2] / "tools" / "suggest_worker.py"
PY = Path(os.environ.get("DIF_SUGGEST_PY", str(Path.home() / "vehicle_grouping" / ".venv" / "bin" / "python")))
EMB = Path(os.environ.get("DIF_VG_DIR", str(Path.home() / "vehicle_grouping"))) / os.environ.get("DIF_VG_EMB", "data/embeddings/full_base")


class Suggester:
    ref_name = EMB.name        # part of the saved-answer version, so a different reference set gives fresh answers
    def __init__(self) -> None:
        self._proc: subprocess.Popen | None = None
        self._lock = threading.Lock()
        self._next = 0
        self.error = ""

    @property
    def available(self) -> bool:
        return PY.is_file() and WORKER.is_file() and EMB.is_dir() and os.environ.get("DIF_SUGGEST", "1") != "0"

    def _start(self) -> bool:
        if self._proc and self._proc.poll() is None:
            return True
        self._proc = subprocess.Popen([str(PY), str(WORKER)], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True, bufsize=1)
        first = json.loads(self._proc.stdout.readline() or "{}")           # waits while the model loads
        if not first.get("ready"):
            self.error = first.get("error", "the helper did not start"); self.stop(); return False
        self.error = ""; return True

    def stop(self) -> None:
        if self._proc and self._proc.poll() is None:
            self._proc.kill()
        self._proc = None

    def classify(self, paths: list[str]) -> dict:
        """One answer per picture: {"each": [{"class","conf","second","second_conf"} or None, ...]}. Used by the "By vehicle type" scan."""
        with self._lock:
            if not self._start():
                return {"error": self.error}
            self._next += 1
            try:
                self._proc.stdin.write(json.dumps({"id": self._next, "paths": paths, "each": True}) + "\n"); self._proc.stdin.flush()
                return json.loads(self._proc.stdout.readline() or '{"error":"the helper stopped"}')
            except (OSError, ValueError):
                self.stop(); return {"error": "the helper stopped"}

    def suggest(self, paths: list[str]) -> dict:
        with self._lock:                                                    # one group at a time (CPU only)
            if not self._start():
                return {"error": self.error}
            self._next += 1
            try:
                self._proc.stdin.write(json.dumps({"id": self._next, "paths": paths}) + "\n"); self._proc.stdin.flush()
                return json.loads(self._proc.stdout.readline() or '{"error":"the helper stopped"}')
            except (OSError, ValueError):
                self.stop(); return {"error": "the helper stopped"}
