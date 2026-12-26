"""Suggest a class for a group of pictures by asking the worker (tools/suggest_worker.py). Suggestions only; nothing is labelled."""
from __future__ import annotations
import json, os, subprocess, threading
from pathlib import Path

import numpy as np
from PIL import Image

WORKER = Path(__file__).resolve().parents[2] / "tools" / "suggest_worker.py"
PY = Path(os.environ.get("DIF_SUGGEST_PY", str(Path.home() / "vehicle_grouping" / ".venv" / "bin" / "python")))
EMB = Path(os.environ.get("DIF_VG_DIR", str(Path.home() / "vehicle_grouping"))) / os.environ.get("DIF_VG_EMB", "data/embeddings/full_base")


K, TEMP = 10, 10.0                    # the same voting as tools/suggest_worker.py: the 10 nearest reference pictures vote, class-balanced
CLOSE = 0.85                          # likeness needed to take a correction, as in tools/suggest_worker.py
_MEAN = np.array([0.485, 0.456, 0.406], np.float32); _STD = np.array([0.229, 0.224, 0.225], np.float32)


def _ov_dir():
    """Folder with the app's own copy of the helper (no PyTorch): dinov2_base_224.xml/.bin (OpenVINO) and your labelled reference set (chunk_*.npz)."""
    here = Path(__file__).resolve()
    for d in ([Path(os.environ["DIF_VG_OV_DIR"])] if os.environ.get("DIF_VG_OV_DIR") else []) + [here.parents[3] / "data/vehicle_ref", here.parents[2] / "data/vehicle_ref"]:
        if (d / "dinov2_base_224.xml").is_file() and (d / "dinov2_base_224.bin").is_file() and list(d.glob("chunk_*.npz")): return d
    return None


class Suggester:
    ref_name = EMB.name        # part of the saved-answer version, so a different reference set gives fresh answers
    def __init__(self) -> None:
        self._proc: subprocess.Popen | None = None
        self._lock = threading.Lock()
        self._next = 0
        self.error = ""

    @property
    def _worker_ok(self) -> bool:
        return PY.is_file() and WORKER.is_file() and EMB.is_dir()

    @property
    def _use_ov(self) -> bool:
        """Run inside the app (OpenVINO) when the helper program is not on this computer, or when DIF_VG_OV=1 forces it."""
        return (os.environ.get("DIF_VG_OV") == "1" or not self._worker_ok) and _ov_dir() is not None

    @property
    def available(self) -> bool:
        return (self._worker_ok or _ov_dir() is not None) and os.environ.get("DIF_SUGGEST", "1") != "0"

    _ov = None
    def _ov_load(self):
        with self._lock:
            if self._ov is None:
                import openvino as ov
                d = _ov_dir(); P, E = [], []
                for c in sorted(d.glob("chunk_*.npz")):
                    z = np.load(c, allow_pickle=False); P += z["paths"].tolist(); E.append(z["emb"])
                ref = np.concatenate(E).astype(np.float32); lab = np.array([Path(p).parent.name for p in P])
                classes = [str(c) for c in sorted(set(lab))]; ci = {c: i for i, c in enumerate(classes)}
                li = np.array([ci[x] for x in lab]); freq = np.array([(lab == c).sum() for c in classes], np.float32)
                model = ov.Core().compile_model(str(d / "dinov2_base_224.xml"), "CPU", {"INFERENCE_NUM_THREADS": int(os.environ.get("DIF_SUGGEST_THREADS", "3")), "PERFORMANCE_HINT": "LATENCY"})
                self._ov = (ref, classes, li, freq, model)
            return self._ov

    def _ov_embed(self, images, model):
        out = []
        for i in range(0, len(images), 16):
            batch = []
            for im in images[i:i + 16]:
                w, h = im.size; sq = max(w, h); canvas = Image.new("RGB", (sq, sq), tuple(int(c * 255) for c in _MEAN))    # pad to a square with the mean colour
                canvas.paste(im, ((sq - w) // 2, (sq - h) // 2))
                a = (np.asarray(canvas.resize((224, 224), Image.BICUBIC), np.float32) / 255.0 - _MEAN) / _STD; batch.append(a.transpose(2, 0, 1))
            f = np.array(model(np.stack(batch).astype(np.float32))[0], np.float32); out.append(f / (np.linalg.norm(f, axis=1, keepdims=True) + 1e-12))
        return np.concatenate(out)

    @property
    def _learned_file(self) -> Path:
        return Path(os.environ.get("DIF_LEARNED_DIR", Path(__file__).resolve().parents[3] / "data" / "learned")) / "learned.npz"

    def _corrections(self) -> dict:
        """path -> (class, features): what the person said pictures are (the same file the helper program writes)."""
        if not self._learned_file.is_file(): return {}
        z = np.load(self._learned_file, allow_pickle=False)
        return {p: (c, e) for p, c, e in zip(z["paths"].tolist(), z["labels"].tolist(), z["emb"])}

    def _ov_learn(self, paths: list[str], name: str) -> dict:
        try: model = self._ov_load()[4]
        except Exception as e: return {"error": f"{type(e).__name__}: {e}"[:300]}
        ims, keys = [], []
        for p in paths:
            try:
                with Image.open(p) as im: ims.append(im.convert("RGB")); keys.append(p)
            except Exception: pass
        with self._lock:
            learned = self._corrections()
            if keys:
                for p, e in zip(keys, self._ov_embed(ims, model)): learned[p] = (name, e.astype(np.float32))
                f = self._learned_file; f.parent.mkdir(parents=True, exist_ok=True); tmp = f.with_suffix(".tmp.npz")
                np.savez(tmp, paths=np.array(list(learned)), labels=np.array([c for c, _ in learned.values()]), emb=np.stack([e for _, e in learned.values()]))
                os.replace(tmp, f)
        return {"learned": len(keys), "total": len(learned)}

    def _ov_answer(self, paths: list[str], each: bool) -> dict:
        try: ref, classes, li, freq, model = self._ov_load()
        except Exception as e:
            self.error = f"{type(e).__name__}: {e}"[:300]; return {"error": self.error}
        ims, idx = [], []
        for k, p in enumerate(paths):
            try:
                with Image.open(p) as im: ims.append(im.convert("RGB")); idx.append(k)
            except Exception: pass
        if not ims: return {"each": [None] * len(paths)} if each else {"error": "no readable pictures"}
        x = self._ov_embed(ims, model); sims = x @ ref.T; prob = np.zeros((len(sims), len(classes)), np.float32)
        for n, row in enumerate(sims):
            for j in np.argpartition(-row, K)[:K]: prob[n, li[j]] += np.exp(TEMP * row[j]) / np.sqrt(freq[li[j]])
        prob /= prob.sum(1, keepdims=True)
        def one(row):
            o = np.argsort(-row)
            return {"class": classes[o[0]], "conf": round(float(row[o[0]]), 3), "second": classes[o[1]] if len(o) > 1 else "", "second_conf": round(float(row[o[1]]), 3) if len(o) > 1 else 0.0}
        answers = [one(row) for row in prob]
        own = list(self._corrections().values()); fixed = []                       # a close correction wins over the vote
        if own:
            mine = x @ np.stack([e for _, e in own]).astype(np.float32).T
            for n in range(len(answers)):
                if mine[n].max() >= CLOSE:
                    answers[n] = {"class": own[int(mine[n].argmax())][0], "conf": round(float(min(1.0, mine[n].max())), 3), "second": "", "second_conf": 0.0}; fixed.append(answers[n]["class"])
        if each:
            res = [None] * len(paths)
            for k, a in zip(idx, answers): res[k] = a
            return {"each": res}
        if len(fixed) * 2 > len(ims):
            top = max(set(fixed), key=fixed.count)
            return {"class": top, "conf": round(fixed.count(top) / len(ims), 3), "second": "", "second_conf": 0.0, "n": len(ims)}
        r = one(prob.mean(0)); r["n"] = len(ims); return r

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

    @property
    def learned_rev(self) -> int:
        """Grows with every saved correction (it is part of the saved-answer version, so old answers are asked again)."""
        try: return self._learned_file.stat().st_mtime_ns
        except OSError: return 0

    def learn(self, paths: list[str], name: str) -> dict:
        """Remember the person's class for these pictures."""
        if self._use_ov: return self._ov_learn(paths, name)
        with self._lock:
            if not self._start(): return {"error": self.error}
            self._next += 1
            try:
                self._proc.stdin.write(json.dumps({"id": self._next, "paths": paths, "learn": True, "class": name}) + "\n"); self._proc.stdin.flush()
                return json.loads(self._proc.stdout.readline() or '{"error":"the helper stopped"}')
            except (OSError, ValueError):
                self.stop(); return {"error": "the helper stopped"}

    def classify(self, paths: list[str]) -> dict:
        """One answer per picture: {"each": [{"class","conf","second","second_conf"} or None, ...]}. Used by the "By vehicle type" scan."""
        if self._use_ov: return self._ov_answer(paths, True)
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
        if self._use_ov: return self._ov_answer(paths, False)
        with self._lock:                                                    # one group at a time (CPU only)
            if not self._start():
                return {"error": self.error}
            self._next += 1
            try:
                self._proc.stdin.write(json.dumps({"id": self._next, "paths": paths}) + "\n"); self._proc.stdin.flush()
                return json.loads(self._proc.stdout.readline() or '{"error":"the helper stopped"}')
            except (OSError, ValueError):
                self.stop(); return {"error": "the helper stopped"}
