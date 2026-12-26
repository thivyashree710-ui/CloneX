"""Duplicate engine: a chain of checks, strongest evidence first. Each later check only searches for pictures that no earlier check matched.

  1 exact    SHA-256 of the file bytes (certain)                                  - imagededup / fastdup style
  2 hash     pHash + dHash on an 8x8 greyscale stamp (resized / recompressed)     - imagededup / VisiPics style
  3 pixel    32x32 structure correlation + colour histogram (shifted / edited)    - VisiPics style multi-filter
  4 feature  SIFT keypoints + ratio test + RANSAC (same object, other crop/scale) - SIFTImageSimilarity style
  5 deep     DINOv2-small embeddings, cosine similarity (looks alike)             - deep-similarity / immich-deduper style
  6 closest  (only in "everything") every leftover picture joins its nearest neighbour - a best guess, labelled as such

Every match is an edge tagged with the check that found it. Groups are "stars" (a centre plus pictures that match the centre), so chains of
look-alikes do not melt into one huge group. Read-only: nothing is modified, moved or deleted.
"""
from __future__ import annotations
import importlib.util
import hashlib, io, os, logging
import heapq, math, threading, time
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from pathlib import Path
import numpy as np
from PIL import Image, ImageOps
import imagehash
from .reid import ReID
from .dupeguru import dupeguru_groups
from . import filesystem as fs
log = logging.getLogger("clonex.scan")
from ..utils import images as imgu

STAGES = ["exact", "hash", "pixel", "feature", "deep", "closest"]
MAX_NODES = 60_000          # the pairwise hash comparison is O(n^2)
MAX_EDGES = 3_000_000
MAX_FEATURE_PAIRS = 20_000
AI_NEIGHBOURS = 5          # each lonely picture's closest AI look-alikes always get the keypoint check
READ_ONCE_MAX = 48 * 1024 * 1024   # bigger files are read in pieces, as before
HASH_THREADS = int(os.environ.get("DIF_HASH_THREADS", "12"))   # reading is mostly waiting for the disk or network, so more readers than cores is fine
HASH_CHUNK = 256      # pictures per chunk: results are saved after every chunk
SENS = {
    "strict":   dict(hash=3,  pix_cand=8,  pix_corr=0.93, pix_hist=0.88, feat_inliers=24, deep=0.93),
    "balanced": dict(hash=8,  pix_cand=12, pix_corr=0.82, pix_hist=0.84, feat_inliers=30, feat_share=0.60, deep=0.88),
    "loose":    dict(hash=10, pix_cand=16, pix_corr=0.74, pix_hist=0.78, feat_inliers=15, feat_share=0.50, deep=0.95, near=(0.70, 0.75)),   # near: (Re-ID, colour) minimums for review-only near matches
    "samevehicle": dict(hash=10, pix_cand=16, pix_corr=0.74, pix_hist=0.78, feat_inliers=15, feat_share=0.50, deep=0.95, near=(0.70, 0.75), attach=True),   # Loose + doubtful look-alikes (Re-ID + colour) as REVIEW groups; leftovers join the group they look most like and same-looking groups merge, judged against the dataset's own similarity spread (adaptive_join)
    "everything": dict(hash=12, pix_cand=16, pix_corr=0.68, pix_hist=0.72, feat_inliers=12, deep=0.84, closest=-1.0),
}
VER_RES, VER_MIN = 168, 0.70   # Basic mode: a quicker AI look (smaller pictures) is enough to veto wrong keypoint matches
AI_JOIN = 0.95    # Basic/Loose: AI score at or above this joins two pictures even if the picture-detail check missed them
COLOUR_MIN = 0.5   # hue/saturation overlap needed for keypoint/AI joins (330-set test: keeps 98% of real copies, blocks 27% of look-alikes)
# A look-alike below STRONG (hash or pixel score) joins only if, once lined up, fine detail matches this well. Crop test: same truck in other frames 0.73-0.92, other trucks of the same model 0.30-0.71.
STRONG, DETAIL_INL, DETAIL_NCC = 93.0, 15, 0.72
NEAR_REVIEW, NEAR_AI, NEAR_NEIGHBOURS = 70.0, 0.80, 5   # near matches always show "review"; candidates: each lonely picture's 5 closest AI look-alikes at 0.80+
REID_NEIGHBOURS, REID_CAND = 5, 0.65   # Loose: each lonely picture's 5 closest vehicles by Re-ID are checked (proof still required)
PARTS_MIN, PARTS_COLOURFUL, PARTS_REID = 9.0, 0.25, 0.70   # colour-by-part OFF (9.0 is never reached): it joined different same-colour vehicles in the car folder
VEHICLE_CENTROID = Path(os.environ.get("DIF_VEHICLE_CENTROID", Path(__file__).resolve().parents[3] / "data" / "models" / "vehicle_centroid.npy"))
VEHICLE_SCORE = 0.3   # DINOv2 similarity to the average vehicle: vehicle pictures median 0.60, wallpapers at most 0.13
TW_CENTROID, BIG_CENTROID = VEHICLE_CENTROID.with_name("tw_centroid.npy"), VEHICLE_CENTROID.with_name("big_centroid.npy")   # two-wheeler vs big vehicle (held-out: 98% / 90% right)
GREY_BIG_REID, GREY_BIG_LAYOUT = 0.70, 0.55   # white/grey big vehicles, review only: VSDS about 56 wrong pairs to reject (measured)
REID_BLUR, REID_BLUR_COL = 0.85, 0.80   # blurry-crop rescue: Re-ID >= 0.85 and colour overlap >= 0.80
REID_MIN, REID_INL, REID_REVIEW = 0.80, 25, 80.0   # Re-ID rescue: cosine >= 0.80 plus 25+ matching details. Labelled test (83 pairs): recall 0.69 -> 0.81, no new false matches
DETAIL_MANY, DETAIL_MANY_NCC = 85, 0.60   # with this many matching details (other trucks of one model reached <= 67) a lower line-up score is enough
GREY_SHARE, GREY_PIX = 0.9, 93.0   # a picture is greyscale if this share of its colour is unsaturated; greyscale pairs need this pixel score
GREY_DETAIL_INL = 40   # greyscale pairs that are not near copies need this many matching details (clear infrared shots have 70-178, glare blobs few)
FEAT_VERIFY = 0.70          # a keypoint match only counts if the AI also finds the two pictures alike (cosine); static backgrounds fool keypoints
MAX_EMBED_ALL = 5000        # up to this many distinct pictures every picture is embedded, so a leftover can match any member of a group
LAST_STAGE = {"strict": 2, "balanced": 3, "loose": 4, "samevehicle": 4, "everything": 5}   # how deep into the chain each setting goes (index into STAGES)
SENSITIVITY = {k: v["hash"] for k, v in SENS.items()}      # kept for callers that only know the hash limit


# ------------------------------------------------------------------ per-picture features (computed once, cached in SQLite)
def compute_hashes(path: Path) -> dict:
    """SHA-256, three perceptual hashes, a 32x32 grey signature and a 64-bin colour histogram. Perceptual parts are None if undecodable."""
    data = None
    try:
        if path.stat().st_size <= READ_ONCE_MAX: data = path.read_bytes()      # one read over the network / OneDrive instead of two
    except OSError:
        data = None
    out = {"sha256": hashlib.sha256(data).hexdigest() if data is not None else imgu.sha256_file(path), "phash": None, "dhash": None, "ahash": None, "sig": None, "hist": None, "emb": None, "embv": None, "error": None}
    try:
        src = io.BytesIO(data) if data is not None else path
        with Image.open(src) as im:
            try:
                im.draft("RGB", (256, 256))
            except Exception:
                pass
            im = ImageOps.exif_transpose(im)
            if im.mode in ("RGBA", "LA", "P"):
                im = im.convert("RGBA"); bg = Image.new("RGBA", im.size, (255, 255, 255, 255)); bg.alpha_composite(im); im = bg
            rgb = im.convert("RGB"); g = rgb.convert("L")
            out["phash"] = str(imagehash.phash(g, hash_size=8)); out["dhash"] = str(imagehash.dhash(g, hash_size=8)); out["ahash"] = str(imagehash.average_hash(g, hash_size=8))
            out["sig"] = np.asarray(g.resize((32, 32), Image.LANCZOS), dtype=np.uint8).tobytes()
            hsv = np.asarray(rgb.resize((32, 32), Image.LANCZOS).convert("HSV")).reshape(-1, 3) // 64
            hist = np.bincount(hsv[:, 0] * 16 + hsv[:, 1] * 4 + hsv[:, 2], minlength=64).astype(np.float32); hist /= hist.sum()
            out["hist"] = hist.astype(np.float16).tobytes()
    except Exception as e:                      # corrupt / unsupported: still usable for exact matching
        out["error"] = f"{type(e).__name__}: {e}".replace(repr(src) if data is not None else "\0", repr(str(path)))[:160]
    return out


def _u64(hexes: list[str | None]) -> np.ndarray:
    return np.array([int(h, 16) if h else 0 for h in hexes], dtype=np.uint64)


# ------------------------------------------------------------------ stage 4: SIFT keypoints
class _Sift:
    def __init__(self):
        import cv2
        self.cv2 = cv2; self.cache: dict[str, tuple] = {}; self._tl = threading.local()   # OpenCV objects are not shared between threads

    @property
    def sift(self):
        if not hasattr(self._tl, "sift"): self._tl.sift = self.cv2.SIFT_create(nfeatures=int(os.environ.get("DIF_SIFT_N", "400")))
        return self._tl.sift

    @property
    def bf(self):
        if not hasattr(self._tl, "bf"): self._tl.bf = self.cv2.BFMatcher(self.cv2.NORM_L2)
        return self._tl.bf

    def features(self, path: str):
        if path not in self.cache:
            try:
                with Image.open(path) as im:
                    try: im.draft("L", (512, 512))
                    except Exception: pass
                    im = ImageOps.exif_transpose(im).convert("L"); w, h = im.size; s = 256 / max(w, h)
                    arr = np.asarray(im.resize((max(8, round(w * s)), max(8, round(h * s))), Image.LANCZOS))
                kp, desc = self.sift.detectAndCompute(arr, None)
                if desc is not None: desc = np.sqrt(desc / (np.abs(desc).sum(1, keepdims=True) + 1e-7)).astype(np.float32)   # RootSIFT: labelled pairs 19/26 same found vs 18 before, no extra wrong ones
                self.cache[path] = (np.float32([k.pt for k in kp]) if kp else np.zeros((0, 2), np.float32), desc, arr)
            except Exception:
                self.cache[path] = (np.zeros((0, 2), np.float32), None, None)
        return self.cache[path]

    def match(self, a: str, b: str) -> tuple[int, float]:
        """(RANSAC inliers, inlier share of good matches). (0, 0) when the pictures share no consistent geometry."""
        (pa, da, _), (pb, db, _) = self.features(a), self.features(b)
        if da is None or db is None or len(da) < 8 or len(db) < 8:
            return 0, 0.0
        good = [m[0] for m in self.bf.knnMatch(da, db, k=2) if len(m) == 2 and m[0].distance < 0.75 * m[1].distance]
        if len(good) < 8:
            return 0, 0.0
        src = pa[[g.queryIdx for g in good]]; dst = pb[[g.trainIdx for g in good]]
        M, mask = self.cv2.estimateAffinePartial2D(src, dst, method=self.cv2.RANSAC, ransacReprojThreshold=5.0)
        if M is None or mask is None:
            return 0, 0.0
        scale = math.sqrt(abs(M[0, 0] * M[1, 1] - M[0, 1] * M[1, 0]))
        if not 0.5 <= scale <= 2.0:
            return 0, 0.0
        inl = int(mask.sum())
        return inl, inl / len(good)

    def detail(self, a: str, b: str) -> tuple[int, float]:
        """(RANSAC inliers, fine-detail correlation after lining b up on a). Same vehicle in another frame lines up closely; another truck of the same model does not."""
        cv2 = self.cv2
        (pa, da, A), (pb, db, B) = self.features(a), self.features(b)
        if da is None or db is None or len(da) < 8 or len(db) < 8: return 0, 0.0
        good = [m[0] for m in self.bf.knnMatch(db, da, k=2) if len(m) == 2 and m[0].distance < 0.75 * m[1].distance]
        if len(good) < 8: return 0, 0.0
        M, mask = cv2.estimateAffinePartial2D(pb[[g.queryIdx for g in good]], pa[[g.trainIdx for g in good]], method=cv2.RANSAC, ransacReprojThreshold=5.0)
        if M is None or mask is None: return 0, 0.0
        inl = int(mask.sum())
        W = cv2.warpAffine(B.astype(np.float32), M, (A.shape[1], A.shape[0]), flags=cv2.INTER_LINEAR, borderValue=-1)
        ov = W >= 0
        if ov.mean() < 0.3: return inl, 0.0
        hp = lambda x: x - cv2.GaussianBlur(x, (0, 0), 3)
        x = hp(A.astype(np.float32)); y = hp(np.where(ov, W, A).astype(np.float32))
        k = cv2.erode(ov.astype(np.uint8), np.ones((7, 7), np.uint8)) > 0
        x, y = x[k] - x[k].mean(), y[k] - y[k].mean()
        return inl, float((x * y).sum() / np.sqrt((x * x).sum() * (y * y).sum() + 1e-6))

    def forget(self):
        self.cache.clear()


# ------------------------------------------------------------------ stage 5: DINOv2 embeddings (cached weights on this machine, no download)
class Embedder:
    REPO = Path.home() / ".cache/torch/hub/facebookresearch_dinov2_main"
    CKPT = Path.home() / ".cache/torch/hub/checkpoints/dinov2_vits14_pretrain.pth"
    _model = None; _lock = threading.Lock(); _failed: str | None = None
    THREADS = max(1, min(4, os.cpu_count() or 4))           # cores the model may use right now (find_groups lowers it while keypoint matching runs)
    RES = int(os.environ.get("DIF_EMBED_RES", "224"))   # picture side length fed to the model (multiple of 14)

    @classmethod
    def available(cls) -> str | None:
        """None if usable, otherwise the reason it is not."""
        if cls._failed: return cls._failed
        if cls._ov_path(cls.RES): return None                      # the app's own copy of the model (OpenVINO), used when PyTorch is not installed
        if importlib.util.find_spec("torch") is None: return "PyTorch is not installed and the app has no OpenVINO copy of the DINOv2 model"
        if not cls.REPO.is_dir() or not cls.CKPT.is_file(): return "the DINOv2 model is not on this computer"
        return None

    _ov: dict = {}
    @classmethod
    def _ov_path(cls, res: int):
        """The OpenVINO copy of the model for this picture size, when it should be used: PyTorch is not installed (the Windows/Linux apps), or DIF_DINO_OV=1 forces it."""
        if importlib.util.find_spec("torch") is not None and os.environ.get("DIF_DINO_OV") != "1": return None
        here = Path(__file__).resolve(); name = f"data/models/dinov2_vits14_{res}.xml"
        for p in ([Path(os.environ["DIF_DINO_DIR"]) / f"dinov2_vits14_{res}.xml"] if os.environ.get("DIF_DINO_DIR") else []) + [here.parents[3] / name, here.parents[2] / name]:
            if p.is_file() and p.with_suffix(".bin").is_file(): return p
        return None

    @classmethod
    def _embed_ov(cls, paths, cancel, tick, res):
        import openvino as ov
        with cls._lock:
            if res not in cls._ov: cls._ov[res] = ov.Core().compile_model(str(cls._ov_path(res)), "CPU", {"INFERENCE_NUM_THREADS": cls.THREADS, "PERFORMANCE_HINT": "LATENCY"})
        c = cls._ov[res]; out: dict[str, np.ndarray] = {}
        mean = np.array([0.485, 0.456, 0.406], np.float32); std = np.array([0.229, 0.224, 0.225], np.float32)
        for i in range(0, len(paths), 16):
            if cancel is not None and cancel.is_set(): raise InterruptedError()
            batch, ok = [], []
            for p in paths[i:i + 16]:
                try:
                    with Image.open(p) as im:
                        try: im.draft("RGB", (2 * res, 2 * res))
                        except Exception: pass
                        a = (np.asarray(ImageOps.exif_transpose(im).convert("RGB").resize((res, res), Image.BICUBIC), np.float32) / 255 - mean) / std
                    batch.append(a.transpose(2, 0, 1)); ok.append(p)
                except Exception:
                    continue
            if batch:
                f = np.array(c(np.stack(batch).astype(np.float32))[0], np.float32)
                f /= np.linalg.norm(f, axis=1, keepdims=True) + 1e-9
                for p, v in zip(ok, f): out[p] = v
            tick(len(paths[i:i + 16]))
        return out

    @classmethod
    def _load(cls):
        with cls._lock:
            if cls._model is None:
                import torch
                torch.set_num_threads(4)
                m = torch.hub.load(str(cls.REPO), "dinov2_vits14", source="local", pretrained=False, trust_repo=True)
                m.load_state_dict(torch.load(cls.CKPT, map_location="cpu", weights_only=True)); m.eval(); cls._model = m
            return cls._model

    @classmethod
    def embed(cls, paths: list[str], cancel: threading.Event | None = None, tick=lambda n: None, res: int | None = None) -> dict[str, np.ndarray]:
        if cls._ov_path(res or cls.RES): return cls._embed_ov(paths, cancel, tick, res or cls.RES)
        import torch
        model = cls._load(); out: dict[str, np.ndarray] = {}
        mean = np.array([0.485, 0.456, 0.406], np.float32); std = np.array([0.229, 0.224, 0.225], np.float32)
        for i in range(0, len(paths), 16):
            if cancel is not None and cancel.is_set(): raise InterruptedError()
            torch.set_num_threads(cls.THREADS)
            batch, ok = [], []
            for p in paths[i:i + 16]:
                try:
                    with Image.open(p) as im:
                        try: im.draft("RGB", (2 * (res or cls.RES), 2 * (res or cls.RES)))
                        except Exception: pass
                        a = (np.asarray(ImageOps.exif_transpose(im).convert("RGB").resize((res or cls.RES, res or cls.RES), Image.BICUBIC), np.float32) / 255 - mean) / std
                    batch.append(a.transpose(2, 0, 1)); ok.append(p)
                except Exception:
                    continue
            if batch:
                with torch.no_grad():
                    f = model(torch.from_numpy(np.stack(batch))).numpy()
                f /= np.linalg.norm(f, axis=1, keepdims=True) + 1e-9
                for p, v in zip(ok, f): out[p] = v.astype(np.float32)
            tick(len(paths[i:i + 16]))
        return out


# ------------------------------------------------------------------ the chain
def _parts(path: str):
    """Colour by part: hue histogram of the top, middle and bottom third (plus a 'no colour' bin), and how colourful the picture is.
    Same cab / body / load colours in the same places is specific; 'mostly red overall' is not."""
    try:
        with Image.open(path) as im: a = np.asarray(ImageOps.exif_transpose(im).convert("RGB").resize((32, 48)).convert("HSV")).astype(np.float32)
    except Exception:
        return None
    H, S, V = a[..., 0], a[..., 1], a[..., 2]; col = (S > 70) & (V > 50); out = []
    for k in range(3):
        sl = slice(16 * k, 16 * (k + 1)); h = np.zeros(13, np.float32)
        np.add.at(h, (H[sl][col[sl]] / 256 * 12).astype(int), 1); h[12] = (~col[sl]).sum(); out.append(h / h.sum())
    return np.array(out), float(col.mean())


def _layout(path: str):
    """Brightness by part (3 rows x 2 columns, 8 brightness levels each): for vehicles with no colour (white, grey, black)."""
    try:
        with Image.open(path) as im: a = np.asarray(ImageOps.exif_transpose(im).convert("L").resize((32, 48))).astype(np.float32)
    except Exception:
        return None
    out = []
    for r in range(3):
        for c in range(2):
            h = np.histogram(a[16 * r:16 * (r + 1), 16 * c:16 * (c + 1)], bins=8, range=(0, 256))[0].astype(np.float32); out.append(h / h.sum())
    return np.array(out)


def _star_groups(n_nodes: int, edges: dict[tuple[int, int], tuple[int, float]], multi: set[int]) -> list[dict]:
    """Star clustering: repeatedly take the node with most remaining neighbours as a centre and group it with those neighbours."""
    adj: dict[int, dict[int, tuple[int, float]]] = defaultdict(dict)
    for (a, b), v in edges.items():
        adj[a][b] = v; adj[b][a] = v
    free = set(adj)
    heap = [(-len(adj[x]), x) for x in adj]; heapq.heapify(heap)
    groups: list[dict] = []
    while heap:
        negd, c = heapq.heappop(heap)
        if c not in free: continue
        nb = [y for y in adj[c] if y in free]
        if -negd != len(nb):
            if nb: heapq.heappush(heap, (-len(nb), c))
            else: free.discard(c)
            continue
        members = [c] + nb; free.difference_update(members)
        st = max(adj[c][y][0] for y in nb); sim = min(adj[c][y][1] for y in nb)
        groups.append({"nodes": members, "stage": STAGES[st], "similarity": round(sim, 1)})
    # No chaining: a picture that matches only a non-centre member stays out of that group (it may still pair with other leftovers below).
    where = {x: gi for gi, g in enumerate(groups) for x in g["nodes"]}
    leftover = [x for x in sorted(adj) if x not in where]
    if leftover:                                   # leftovers that only match each other
        sub = {k: v for k, v in edges.items() if k[0] in leftover and k[1] in leftover}
        if sub:
            groups.extend(_star_groups(n_nodes, sub, set()))
    grouped = {x for g in groups for x in g["nodes"]}
    for x in sorted(multi - grouped):
        groups.append({"nodes": [x], "stage": "exact", "similarity": 100.0})
    return groups


LABEL_TIERS = (0.85, 0.80, 0.75)   # strict to loose; see label_groups
LABEL_MIN = 0.75     # "For labelling": AI score at or above this puts two pictures in the same group (about 99% the same class on a class-labelled test set)


def label_groups(records: list[dict], cancel, progress, db, note, apart: bool = False) -> list[dict]:
    """Group EVERY picture by what it shows (AI look), so one person can label a whole group in one go. Biggest groups first."""
    why = Embedder.available()
    if why:
        note(f"The AI check is not available ({why}); used the plain look-alike check instead.")
        return find_groups(records, "loose", False, False, cancel, progress, db, note, apart)
    by: dict[str, list[dict]] = {}
    for r in records:
        if r.get("sha256"): by.setdefault(r["sha256"], []).append(r)
    items = [sorted(by[s], key=lambda f: f["path"]) for s in sorted(by)]
    n = len(items); rep = [it[0] for it in items]
    if n > MAX_EMBED_ALL: raise ValueError(f"{n:,} pictures is too many for the labelling mode (limit {MAX_EMBED_ALL:,}); scan a smaller folder")
    multi = {i for i, it in enumerate(items) if len(it) > 1}
    progress("exact", n, n)
    have: dict[int, np.ndarray] = {i: np.frombuffer(rep[i]["embv"], np.float16).astype(np.float32) for i in range(n) if rep[i].get("embv") is not None}
    missing = [i for i in range(n) if i not in have]
    if missing:
        done = [0]
        def tick(k): done[0] += k; progress("deep", done[0], len(missing))
        new = Embedder.embed([rep[i]["path"] for i in missing], cancel, tick, VER_RES)
        fresh = []
        for i in missing:
            v = new.get(rep[i]["path"])
            if v is not None: have[i] = v; fresh.append((rep[i]["path"], v.astype(np.float16).tobytes()))
        if db is not None and fresh: db.put_embeddings(fresh, "embv")
    ids = sorted(have)
    dirs = [rep[i].get("dir") for i in ids]
    groups: list[tuple[list[int], str, float]] = []            # (nodes, stage, similarity)
    rest = list(range(len(ids)))                                # positions in ids still ungrouped
    for tier in LABEL_TIERS:                                    # strict first; each looser tier only sees what is still alone, so weak guesses never pollute strong groups
        if len(rest) < 2: break
        if cancel is not None and cancel.is_set(): raise InterruptedError()
        E = np.stack([have[ids[x]] for x in rest]); S = E @ E.T
        if apart:
            d = np.array([dirs[x] for x in rest], dtype=object); S = np.where(d[:, None] == d[None, :], S, -1.0)
        taken = np.zeros(len(rest), bool); left = []
        for c in np.argsort(-(S >= tier).sum(1)):
            if taken[c]: continue
            mem = [int(j) for j in np.where((S[c] >= tier) & ~taken)[0]]
            if len(mem) > 1:
                taken[mem] = True; groups.append(([rest[j] for j in mem], "deep", 100.0 * tier))
            else: taken[c] = True; left.append(int(c))
        rest = [rest[j] for j in left]
    out = []
    for nodes, stage, sim in groups:
        files = sorted((f for x in nodes for f in items[ids[x]]), key=lambda f: f["path"])
        out.append({"stage": stage, "method": "near", "similarity": sim, "files": files})
    unsure = []
    for x in rest:                                              # exact copies that matched nothing else keep their own group
        if len(items[ids[x]]) > 1: out.append({"stage": "exact", "method": "exact", "similarity": 100.0, "files": items[ids[x]]})
        else: unsure.append(items[ids[x]][0])
    unsure += [it[0] for i, it in enumerate(items) if i not in have]    # pictures the AI could not read
    if unsure:                                                  # nothing matches these well: one clearly named group, to be checked one by one
        out.append({"stage": "closest", "method": "near", "similarity": 0.0, "files": sorted(unsure, key=lambda f: f["path"])})
    out.sort(key=lambda g: (g["stage"] == "closest", -len(g["files"]), g["files"][0]["path"]))
    return out


def find_groups(records: list[dict], sens: str | int = "balanced", thorough: bool = True, deep: bool = True, cancel: threading.Event | None = None,
                progress=lambda stage, done, total: None, db=None, note=lambda m: None, apart: bool = False) -> list[dict]:
    """records: {path,size,mtime_ns,sha256,phash,dhash,ahash,sig,hist,emb}. Returns [{stage, method, similarity, files}]."""
    if sens == "label": return label_groups(records, cancel, progress, db, note, apart)
    if sens == "modelfree":                     # "No AI": hashes, colour, HOG and ORB only (services/modelfree.py)
        from .modelfree import modelfree_groups
        return modelfree_groups(records, cancel, progress, note, apart)
    if sens == "dupeguru": return dupeguru_groups(records, cancel, progress, note, apart)   # extra option: dupeGuru-style 15x15 colour blocks only
    cfg = SENS[sens] if isinstance(sens, str) else dict(SENS["balanced"], hash=int(sens))
    last = LAST_STAGE[sens] if isinstance(sens, str) else 1
    chk = lambda: (_ for _ in ()).throw(InterruptedError()) if (cancel is not None and cancel.is_set()) else None
    by: dict[str, list[dict]] = {}
    for r in records:
        if r.get("sha256"): by.setdefault(r["sha256"], []).append(r)
    items = [sorted(by[s], key=lambda f: f["path"]) for s in sorted(by)]
    n = len(items)
    if n > MAX_NODES:
        raise ValueError(f"{n:,} distinct images is too many for one scan (limit {MAX_NODES:,}); scan a smaller folder")
    rep = [it[0] for it in items]
    multi = {i for i, it in enumerate(items) if len(it) > 1}                         # stage 1: exact copies
    progress("exact", n, n)
    edges: dict[tuple[int, int], tuple[int, float]] = {}
    matched = np.zeros(n, bool)
    for i in multi: matched[i] = True

    # Loose/Everything: start reading pictures with the AI model now, in the background, while the cheaper checks run. Same results, less waiting.
    pre = None
    if thorough and deep and last >= 3 and 1 < n <= MAX_EMBED_ALL and Embedder.available() is None:
        pkey, pres = ("emb", Embedder.RES) if last >= 4 else ("embv", VER_RES)
        todo = [i for i in range(n) if rep[i].get(pkey) is None]
        pre = {"key": pkey, "res": pres, "idx": todo, "paths": [rep[i]["path"] for i in todo], "done": 0, "out": {}, "err": None, "used": False}
        def _work():
            try: pre["out"] = Embedder.embed(pre["paths"], cancel, lambda k: pre.__setitem__("done", pre["done"] + k), pres) if pre["paths"] else {}
            except BaseException as e: pre["err"] = e
        pre["th"] = threading.Thread(target=_work, daemon=True); pre["th"].start()

    # Infrared night pictures are greyscale blobs of headlights: different vehicles look alike, so two of them join only as very close copies.
    grey = np.array([r.get("hist") is not None and float(np.frombuffer(r["hist"], np.float16).astype(np.float32).reshape(4, 4, 4)[:, 0, :].sum()) > GREY_SHARE for r in rep])
    hs = [None if r.get("hist") is None else np.frombuffer(r["hist"], np.float16).astype(np.float32).reshape(4, 4, 4).sum(2) for r in rep]   # hue x saturation, brightness ignored
    try: proof = _Sift()
    except ImportError: proof = None                          # shortcut: without OpenCV the detail check is skipped (old behaviour)
    near = cfg.get("near") if os.environ.get("DIF_NEAR", "1") != "0" else None
    use_reid = os.environ.get("DIF_REID", "1") != "0" and ReID.available() is None    # DIF_REID=0 switches back to the keypoint-only engine
    if use_reid and n > 1:      # the vehicle-only checks (Re-ID, colour by part) run only when the folder holds vehicle pictures
        try:
            cen = np.load(VEHICLE_CENTROID)
            smp = [rep[int(i)] for i in np.linspace(0, n - 1, min(n, 24)).astype(int)]
            vecs = [np.frombuffer(r["emb"], np.float16).astype(np.float32) for r in smp if r.get("emb") is not None]
            if len(vecs) < len(smp) // 2 and deep: vecs += list(Embedder.embed([r["path"] for r in smp if r.get("emb") is None], cancel).values())
            sc = np.array([float(v @ cen) / (float(np.linalg.norm(v)) + 1e-9) for v in vecs])
            if len(sc) and float((sc >= VEHICLE_SCORE).mean()) < 0.5:
                use_reid = False; note("These do not look like vehicle pictures, so the vehicle-only checks are off for this folder.")
        except InterruptedError: raise
        except Exception: pass         # no centroid or no AI: keep the vehicle checks as before
    rvec: dict[int, np.ndarray] = {}; rfresh: list[tuple[str, bytes]] = []
    def reid_score(a, b):
        for i in (a, b):
            if i in rvec: continue
            if rep[i].get("reid") is not None: rvec[i] = np.frombuffer(rep[i]["reid"], np.float32)
            else:
                v = ReID.embed([rep[i]["path"]]).get(rep[i]["path"])
                if v is None: return -1.0
                rvec[i] = v; rfresh.append((rep[i]["path"], v.astype(np.float32).tobytes()))
        return float(rvec[a] @ rvec[b])
    def same_detail(a, b, need=DETAIL_INL):
        """0 = not proven; 1 = small details (stickers, text, dents) line up: same vehicle; 2 = Re-ID rescue (shown for review)."""
        if proof is None: return int(need == DETAIL_INL)      # without OpenCV greyscale pairs stay apart, as before
        inl, ncc = proof.detail(rep[a]["path"], rep[b]["path"])
        if inl >= need and (ncc >= DETAIL_NCC or (inl >= DETAIL_MANY and ncc >= DETAIL_MANY_NCC)): return 1
        # Vehicle Re-ID second opinion, colour pictures only (not validated on greyscale): rescues same-vehicle pairs the line-up check missed.
        if use_reid and need == DETAIL_INL and not (grey[a] or grey[b]):
            if inl >= REID_INL and reid_score(a, b) >= REID_MIN: return 2
            # Blurry or tiny crops have too few details to prove anything: only a very strong Re-ID score AND the same colours count (never joined 0 of 97 labelled different pairs).
            if hs[a] is not None and hs[b] is not None and float(np.minimum(hs[a], hs[b]).sum()) >= REID_BLUR_COL and reid_score(a, b) >= REID_BLUR: return 2
            # Loose only: a near match (not proven) joins as a low-confidence REVIEW group. Can join different vehicles; the label tells the user to check.
            if near and hs[a] is not None and hs[b] is not None and float(np.minimum(hs[a], hs[b]).sum()) >= near[1] and reid_score(a, b) >= near[0]: return 3
        return 0
    proven: set[tuple[int, int]] = set()
    def add(a, b, stage, score, proof_only=False):
        # Greyscale (infrared) pairs: headlight blobs of different vehicles look alike, so they join only as near copies or with many matching details.
        if stage >= 1 and grey[a] and grey[b] and (stage >= 3 or score < GREY_PIX) and not same_detail(a, b, GREY_DETAIL_INL): return
        # Other-angle / AI matches: a vehicle of clearly different colours is a different vehicle, however alike the shape.
        if stage >= 3 and not (grey[a] or grey[b]) and hs[a] is not None and hs[b] is not None and float(np.minimum(hs[a], hs[b]).sum()) < COLOUR_MIN: return
        if apart and stage > 0 and rep[a].get("dir") != rep[b].get("dir"): return      # "keep folders apart": never join pictures from different folders
        if 1 <= stage <= 4 and not (stage <= 2 and score >= STRONG):
            ok = same_detail(a, b)
            if not ok or (proof_only and ok == 3): return
            if ok == 1: proven.add((a, b) if a < b else (b, a))      # fine details lined up: this pair is proven the same vehicle
            if ok == 2: score = min(score, REID_REVIEW)          # Re-ID rescues always show "review"
            if ok == 3: score = min(score, NEAR_REVIEW)
        k = (a, b) if a < b else (b, a)
        if k not in edges or edges[k][0] > stage:
            if len(edges) >= MAX_EDGES: raise ValueError("too many matches to group; use a stricter sensitivity or a smaller folder")
            edges[k] = (stage, float(score))
        matched[a] = matched[b] = True

    has_h = np.array([bool(r.get("phash") and r.get("dhash")) for r in rep])
    P = _u64([r.get("phash") for r in rep]); D = _u64([r.get("dhash") for r in rep])
    B = max(1, min(max(n, 1), 12_000_000 // max(n, 1)))

    # stage 2: hash look-alikes (everyone)
    if n > 1:
        chk()
        for i0 in range(0, n, B):
            chk(); i1 = min(n, i0 + B)
            dp = np.bitwise_count(P[i0:i1, None] ^ P[None, :]).astype(np.int16); dd = np.bitwise_count(D[i0:i1, None] ^ D[None, :]).astype(np.int16)
            hit = (dp <= cfg["hash"]) & (dd <= cfg["hash"] + 2) & has_h[i0:i1, None] & has_h[None, :]
            for a, b in zip(*np.nonzero(hit)):
                a = int(a) + i0; b = int(b)
                if b > a: add(a, b, 1, 100.0 * (1 - (int(dp[a - i0, b]) + int(dd[a - i0, b])) / 128))
        progress("hash", n, n)

    if thorough and last >= 2 and n > 1:
        has_f = np.array([r.get("sig") is not None and r.get("hist") is not None for r in rep])
        S = np.zeros((n, 1024), np.float32); H = np.zeros((n, 64), np.float32)
        for i, r in enumerate(rep):
            if has_f[i]:
                a = np.frombuffer(r["sig"], np.uint8).astype(np.float32); a -= a.mean(); S[i] = a / (np.linalg.norm(a) or 1)
                H[i] = np.frombuffer(r["hist"], np.float16).astype(np.float32)
        # stage 3: pixel structure + colour, only for pictures nothing has matched yet
        lonely = np.where(~matched & has_f)[0]
        for k0 in range(0, len(lonely), 64):
            chk(); L = lonely[k0:k0 + 64]
            dp = np.bitwise_count(P[L, None] ^ P[None, :]).astype(np.int16)
            ii, jj = np.nonzero((dp <= cfg["pix_cand"]) & has_f[None, :])
            keep = L[ii] != jj; ii, jj = ii[keep], jj[keep]
            if len(ii):
                corr = np.einsum("ij,ij->i", S[L[ii]], S[jj]); m = corr >= cfg["pix_corr"]; ii, jj, corr = ii[m], jj[m], corr[m]
                if len(ii):
                    hint = np.minimum(H[L[ii]], H[jj]).sum(1); m = hint >= cfg["pix_hist"]
                    for a, b, c in zip(L[ii][m], jj[m], corr[m]): add(int(a), int(b), 2, 100.0 * float(c))
        progress("pixel", n, n)
        # stage 4: SIFT keypoints for what is still unmatched
        lonely = np.where(~matched & has_f)[0]
        verify = bool(deep) and last >= 3 and Embedder.available() is None   # keypoint matches get a second opinion from the AI
        pending: list[tuple[int, int, float]] = []
        if last >= 3 and len(lonely):
            cand: dict[tuple[int, int], float] = {}
            for k0 in range(0, len(lonely), 64):
                chk(); L = lonely[k0:k0 + 64]
                corr = S[L] @ S.T
                ii, vv = np.nonzero((corr >= 0.20) & has_f[None, :])
                aa = L[ii]; keep = aa != vv; aa, vv = aa[keep], vv[keep]
                if len(aa):
                    hh = np.minimum(H[aa], H[vv]).sum(1); ok = hh >= 0.45
                    for x, y, h in zip(aa[ok].tolist(), vv[ok].tolist(), hh[ok].tolist()): cand[(min(x, y), max(x, y))] = h
            # Each picture's closest AI look-alikes are always checked first: ranking by colour alone dropped real pairs in big folders of similar vehicles.
            if pre is not None:
                while pre["th"].is_alive(): pre["th"].join(0.3); chk()
            vkey = pre["key"] if pre is not None else ("emb" if last >= 4 else "embv")
            vec = {i: np.frombuffer(rep[i][vkey], np.float16).astype(np.float32) for i in range(n) if rep[i].get(vkey) is not None}
            if pre is not None and pre["err"] is None:
                vec.update({i: pre["out"][rep[i]["path"]] for i in pre["idx"] if rep[i]["path"] in pre["out"]})
            if len(vec) > 1:
                vid = np.array(sorted(vec)); V = np.stack([vec[i] for i in vid]); vpos = {int(a): x for x, a in enumerate(vid)}
                for a in (int(x) for x in lonely if int(x) in vpos):
                    row = V @ V[vpos[a]]; row[vpos[a]] = -1
                    for y in np.argsort(-row)[:AI_NEIGHBOURS]:
                        if row[y] >= 0.85: b = int(vid[y]); cand[(min(a, b), max(a, b))] = 2.0 + float(row[y])
            pairs = sorted(cand, key=lambda k: -cand[k])[:MAX_FEATURE_PAIRS]
            try:
                sift = proof or _Sift()                       # one shared cache: the final check reuses these details instead of reading every picture again
                todo = [(a, b) for a, b in pairs if (a, b) not in edges]
                cores = os.cpu_count() or 2
                ai_busy = pre is not None and pre["th"].is_alive()
                workers = max(2, cores // 2) if ai_busy else max(1, min(8, cores))     # share the cores with the AI while it runs
                if ai_busy: Embedder.THREADS = max(1, cores - workers)
                with ThreadPoolExecutor(workers) as ex:               # OpenCV releases the GIL, so the cores really work in parallel
                    need = sorted({i for ab in todo for i in ab})
                    for k0 in range(0, len(need), 128):
                        chk(); list(ex.map(lambda i: sift.features(rep[i]["path"]), need[k0:k0 + 128]))
                    for k0 in range(0, len(todo), 400):
                        chk(); progress("feature", k0, len(todo)); chunk = todo[k0:k0 + 400]
                        for (a, b), (inl, share) in zip(chunk, ex.map(lambda ab: sift.match(rep[ab[0]]["path"], rep[ab[1]]["path"]), chunk)):
                            if inl >= cfg["feat_inliers"] and share >= cfg.get("feat_share", 0.35):
                                if verify: pending.append((a, b, min(99.0, 100.0 * share)))
                                else: add(a, b, 3, min(99.0, 100.0 * share))
                Embedder.THREADS = max(1, min(6, os.cpu_count() or 4))     # keypoints done: the AI may use every core
            except ImportError:
                note("The keypoint check needs OpenCV and was skipped.")
        progress("feature", n, n)
        # The AI's view of each picture: cached, prefetched in the background, or computed now. key/res pick the full-size ("emb") or quick ("embv") version.
        have: dict[int, np.ndarray] = {}; vhave: dict[int, np.ndarray] = {}
        def get_embeddings(need, store, key="emb", res=None):
            for i in need:
                if i not in store and rep[i].get(key) is not None: store[i] = np.frombuffer(rep[i][key], np.float16).astype(np.float32)
            missing = [i for i in need if i not in store]
            if not missing: return
            done_ct = [0]
            def tick(k): done_ct[0] += k; progress("deep", done_ct[0], max(1, len(missing)))
            if pre is not None and not pre["used"] and pre["key"] == key and set(missing) <= set(pre["idx"]):
                while pre["th"].is_alive():
                    pre["th"].join(0.3); chk(); progress("deep", pre["done"], max(1, len(pre["paths"])))
                if pre["err"] is not None: raise pre["err"]
                new, fetched = pre["out"], pre["idx"]; pre["used"] = True
            else:
                new, fetched = (Embedder.embed([rep[i]["path"] for i in missing], cancel, tick, res), missing)
            fresh = []
            for i in fetched:
                v = new.get(rep[i]["path"])
                if v is not None: store[i] = v; fresh.append((rep[i]["path"], v.astype(np.float16).tobytes()))
            if db is not None and fresh: db.put_embeddings(fresh, key)

        if pending:                                 # stage 4b: keep only keypoint matches the AI agrees with
            try:
                deep_mode = last >= 4
                store, key, res, floor = (have, "emb", None, FEAT_VERIFY) if deep_mode else (vhave, "embv", VER_RES, VER_MIN)
                get_embeddings(list(range(n)) if n <= MAX_EMBED_ALL else sorted({i for a, b, _ in pending for i in (a, b)}), store, key, res)
                for a, b, sc in pending:
                    if a in store and b in store and float(store[a] @ store[b]) >= floor: add(a, b, 3, sc)
                if len(store) == n and n > 1:           # the AI is also allowed to join pictures it is very sure about (same object, other angle or light)
                    ids = np.arange(n); M = np.stack([store[i] for i in ids]); S = M @ M.T
                    ia, ib = np.where(np.triu(S >= AI_JOIN, 1))
                    for a, b in zip(ia.tolist(), ib.tolist()): add(a, b, 3, 100.0 * float(S[a, b]))
            except InterruptedError:
                raise
            except Exception as e:
                note(f"Keypoint matches could not be double-checked ({type(e).__name__}); they were not used.")
        # stage 5: deep embeddings. Leftover pictures may match ANY picture (not just a group's centre); stage 6 pairs up whatever is still alone.
        if deep and last >= 4:
            why = Embedder.available()
            lonely = np.where(~matched)[0]
            if why:
                note(f"Deep check skipped: {why}.")
            elif len(lonely):
                try:
                    if n <= MAX_EMBED_ALL: need = list(range(n))
                    else:
                        centres = [g["nodes"][0] for g in _star_groups(n, edges, multi)]
                        need = sorted(set(int(x) for x in lonely) | set(centres))
                    get_embeddings(need, have, "emb", None)
                    ids = [i for i in need if i in have]; E = np.stack([have[i] for i in ids]); pos = {a: x for x, a in enumerate(ids)}
                    sim = E @ E.T
                    for a in (int(x) for x in lonely):
                        if a not in pos: continue
                        for y in np.nonzero(sim[pos[a]] >= cfg["deep"])[0]:
                            b = ids[int(y)]
                            if b != a: add(a, b, 4, 100.0 * float(sim[pos[a], y]))
                    if near and use_reid:                       # near matches: only ever the closest few, never a flood of weak pairs
                        for a in (int(x) for x in np.where(~matched)[0]):
                            if a not in pos: continue
                            row = sim[pos[a]].copy(); row[pos[a]] = -1
                            for y in np.argsort(-row)[:NEAR_NEIGHBOURS]:
                                if row[y] >= NEAR_AI: add(a, ids[int(y)], 4, 100.0 * float(row[y]))
                    if near and use_reid:                       # Loose: each lonely picture is also checked against its closest vehicles by Re-ID, anywhere in the folder (also inside groups); it joins only with proof
                        todo = [i for i in range(n) if i not in rvec and rep[i].get("reid") is None]
                        if todo:
                            got = ReID.embed([rep[i]["path"] for i in todo], cancel)
                            for i in todo:
                                v = got.get(rep[i]["path"])
                                if v is not None: rvec[i] = v; rfresh.append((rep[i]["path"], v.astype(np.float32).tobytes()))
                        for i in range(n):
                            if i not in rvec and rep[i].get("reid") is not None: rvec[i] = np.frombuffer(rep[i]["reid"], np.float32)
                        rids = sorted(rvec); rpos = {a: x for x, a in enumerate(rids)}; parts: dict = {}; lay: dict = {}
                        try: c_tw, c_big = np.load(TW_CENTROID), np.load(BIG_CENTROID)
                        except Exception: c_tw = c_big = None
                        def is_big(i):          # big vehicle, not a two-wheeler: closer to the average big vehicle than to the average two-wheeler (DINOv2)
                            if c_big is None: return False
                            v = have.get(i)
                            if v is None and rep[i].get("emb") is not None: v = np.frombuffer(rep[i]["emb"], np.float16).astype(np.float32)
                            return v is not None and float(v @ c_big) > float(v @ c_tw)
                        if len(rids) > 1:
                            R = np.stack([rvec[i] for i in rids])
                            ingroup = {x for g in _star_groups(n, edges, multi) if len(g["nodes"]) > 1 for x in g["nodes"]}
                            for a in (i for i in range(n) if i not in ingroup):   # every picture that would end up in No match, also ones with only a failed partial match
                                if a not in rpos: continue
                                row = R @ R[rpos[a]]; row[rpos[a]] = -1
                                for rank, y in enumerate(np.argsort(-row)[:REID_NEIGHBOURS]):
                                    if row[y] < REID_CAND: break
                                    b = rids[int(y)]; k = (a, b) if a < b else (b, a)
                                    add(a, b, 3, 100.0 * float(row[y]), proof_only=True)
                                    if k in edges or (apart and rep[a].get("dir") != rep[b].get("dir")): continue
                                    pa = parts.setdefault(a, _parts(rep[a]["path"])); pb = parts.setdefault(b, _parts(rep[b]["path"]))
                                    if not pa or not pb: continue
                                    # colourful vehicles: the same colours in the same parts (cab / body / load) + Re-ID = same vehicle, even when too blurry for detail proof
                                    # colourful vehicles, strict and REVIEW only: the single closest vehicle, same colours in the same parts, Re-ID >= 0.70; never pulls other pictures in
                                    if rank == 0 and row[y] >= PARTS_REID and not (grey[a] or grey[b]) and min(pa[1], pb[1]) >= PARTS_COLOURFUL and min(float(np.minimum(pa[0][j], pb[0][j]).sum()) for j in range(3)) >= PARTS_MIN:
                                        edges[k] = (3, min(100.0 * float(row[y]), NEAR_REVIEW)); matched[a] = matched[b] = True
                                    # white / grey / black BIG vehicles (never two-wheelers): same brightness by part + Re-ID = REVIEW only (Uncertain), never confirmed and never chained
                                    elif max(pa[1], pb[1]) < PARTS_COLOURFUL and row[y] >= GREY_BIG_REID and is_big(a) and is_big(b):
                                        la = lay.setdefault(a, _layout(rep[a]["path"])); lb = lay.setdefault(b, _layout(rep[b]["path"]))
                                        if la is not None and lb is not None and min(float(np.minimum(la[j], lb[j]).sum()) for j in range(6)) >= GREY_BIG_LAYOUT:
                                            edges[k] = (3, min(100.0 * float(row[y]), NEAR_REVIEW)); matched[a] = matched[b] = True
                    if last >= 5:                          # stage 6: everything left joins its closest neighbour (best guess)
                        progress("closest", 0, 1)
                        for a in (int(x) for x in np.where(~matched)[0]):
                            if a not in pos: continue
                            row = sim[pos[a]].copy(); row[pos[a]] = -1; y = int(row.argmax())
                            if row[y] >= cfg["closest"]: add(a, ids[y], 5, 100.0 * float(row[y]))
                        progress("closest", 1, 1)
                except InterruptedError:
                    raise
                except Exception as e:
                    note(f"Deep check skipped: {type(e).__name__}.")
        progress("deep", n, n)

    # A picture left out because it matched only a non-centre member gets one direct check against that group's centre. Not chaining: it must pass against the centre itself.
    centre_of = {x: g["nodes"][0] for g in _star_groups(n, edges, multi) if len(g["nodes"]) > 1 for x in g["nodes"]}
    tried = set()
    for (a, b), (_, sc) in list(edges.items()):
        for x, y in ((a, b), (b, a)):
            if x in centre_of or y not in centre_of or (x, centre_of[y]) in tried: continue
            tried.add((x, centre_of[y])); add(x, centre_of[y], 3, sc)
    out = []; hint_V = None
    groups = _star_groups(n, edges, multi)
    if near and proven:     # Loose: a lonely picture with a PROVEN match (details line up) to any member joins that member's group; look-alike scores never chain
        where = {x: gi for gi, g in enumerate(groups) if len(g["nodes"]) > 1 for x in g["nodes"]}
        moved = set()
        for a, b in sorted((k for k in proven if k in edges), key=lambda k: -edges[k][1]):
            for x, y in ((a, b), (b, a)):
                if x not in where and y in where: groups[where[y]]["nodes"].append(x); where[x] = where[y]; moved.add(x)
        groups = [g for g in groups if not (len(g["nodes"]) == 1 and g["nodes"][0] in moved)]
    if cfg.get("attach") and use_reid and n > 1:      # Same vehicle: every picture that matched nothing joins the group it looks most like (best guess, shown as review)
        where = {x: gi for gi, g in enumerate(groups) if len(g["nodes"]) > 1 or len(items[g["nodes"][0]]) > 1 for x in g["nodes"]}
        lonely = [x for x in range(n) if x not in where]
        if where and lonely:
            need = [i for i in (*where, *lonely) if i not in rvec and rep[i].get("reid") is None]
            if need:
                try:
                    got = ReID.embed([rep[i]["path"] for i in need], cancel)
                    for i in need:
                        v = got.get(rep[i]["path"])
                        if v is not None: rvec[i] = v; rfresh.append((rep[i]["path"], v.astype(np.float32).tobytes()))
                except InterruptedError: raise
                except Exception: pass
            vec = lambda i: rvec.get(i) if i in rvec else (np.frombuffer(rep[i]["reid"], np.float32) if rep[i].get("reid") is not None else None)
            mem = [x for x in where if vec(x) is not None]
            if mem:
                M = np.stack([vec(x) for x in mem]); gid = np.array([where[x] for x in mem])
                allx = mem + [x for x in lonely if vec(x) is not None and x not in set(mem)]
                V = np.stack([vec(x) for x in allx]); gall = np.array([where.get(x, -1) for x in allx])
                hint_V = (V, allx)
                colour_ok = lambda i, j: grey[allx[i]] or grey[allx[j]] or hs[allx[i]] is None or hs[allx[j]] is None or float(np.minimum(hs[allx[i]], hs[allx[j]]).sum()) >= COLOUR_MIN
                dirs_ok = lambda i, j: not apart or rep[allx[i]].get("dir") == rep[allx[j]].get("dir")
                V2 = None                       # the AI look-alike vectors: both models must agree. Taken from this scan, the cache, or computed now (if the AI model is available)
                if deep and Embedder.available() is None and len(allx) <= MAX_EMBED_ALL:
                    got = dict(locals().get("have", {}))
                    for x in allx:
                        if x not in got and rep[x].get("emb") is not None: got[x] = np.frombuffer(rep[x]["emb"], np.float16).astype(np.float32)
                    miss = [x for x in allx if x not in got]
                    if miss:
                        new = Embedder.embed([rep[x]["path"] for x in miss], cancel)
                        for x in miss:
                            v = new.get(rep[x]["path"])
                            if v is not None: got[x] = v
                        if db is not None: db.put_embeddings([(rep[x]["path"], got[x].astype(np.float16).tobytes()) for x in miss if x in got], "emb")
                    if all(x in got for x in allx):
                        V2 = np.stack([got[x] for x in allx]); V2 /= np.linalg.norm(V2, axis=1, keepdims=True) + 1e-9
                merges, attach, newg = adaptive_join(V, gall, colour_ok, dirs_ok, V2=V2)
                par = list(range(len(groups)))
                def _root(a):
                    while par[a] != a: par[a] = par[par[a]]; a = par[a]
                    return a
                for a_, b_ in merges: par[_root(a_)] = _root(b_)
                comp: dict[int, list[int]] = {}
                for a_ in range(len(groups)):
                    if groups[a_]["nodes"]: comp.setdefault(_root(a_), []).append(a_)
                for ms in comp.values():
                    if len(ms) < 2: continue
                    ms.sort(key=lambda a_: -sum(len(items[x]) for x in groups[a_]["nodes"])); t = ms[0]
                    for a_ in ms[1:]: groups[t]["nodes"] += groups[a_]["nodes"]; groups[a_]["nodes"] = []
                    groups[t]["similarity"] = min(groups[t]["similarity"], NEAR_REVIEW)
                    if groups[t]["stage"] == "exact": groups[t]["stage"] = "deep"
                for rows_ in newg:
                    groups.append({"nodes": [allx[i] for i in rows_], "stage": "deep", "similarity": NEAR_REVIEW, "guess": [allx[i] for i in rows_]})
                for i, g_ in attach.items():
                    t = _root(int(g_)); groups[t]["nodes"].append(allx[i]); groups[t].setdefault("guess", []).append(allx[i]); groups[t]["similarity"] = min(groups[t]["similarity"], NEAR_REVIEW)
                    if groups[t]["stage"] == "exact": groups[t]["stage"] = "deep"
                # No match must stay small (at most NO_MATCH_MAX): every other leftover joins the group it looks most like, the weakest few stay out
                placed = set(attach) | {i for rows_ in newg for i in rows_}
                left = [i for i in range(len(allx)) if gall[i] < 0 and i not in placed]
                mem_rows = np.where(gall >= 0)[0]
                if len(left) > NO_MATCH_MAX and len(mem_rows):
                    best = sorted(((float((V[mem_rows] @ V[i]).max()), i, int(mem_rows[int(np.argmax(V[mem_rows] @ V[i]))])) for i in left), reverse=True)
                    for sim_, i, j in best[:len(left) - NO_MATCH_MAX]:
                        t = _root(int(gall[j])); groups[t]["nodes"].append(allx[i]); groups[t].setdefault("guess", []).append(allx[i]); groups[t].setdefault("forced", []).append(allx[i]); groups[t]["similarity"] = min(groups[t]["similarity"], NEAR_REVIEW)
                        if groups[t]["stage"] == "exact": groups[t]["stage"] = "deep"
    groups = [g for g in groups if g["nodes"]]
    if hint_V is not None and len(groups) >= 3:
        V, allx = hint_V; row_of = {x: i for i, x in enumerate(allx)}      # the Same-vehicle block above
        keep_ = [gi for gi, g in enumerate(groups) if all(x in row_of for x in g["nodes"])]
        for a_, b_ in merge_hints(V, [np.array([row_of[x] for x in groups[gi]["nodes"]]) for gi in keep_]).items(): groups[keep_[a_]]["hint"] = keep_[b_]
    for g in groups:
        files = sorted((f for x in g["nodes"] for f in items[x]), key=lambda f: f["path"])
        out.append({"stage": g["stage"], "method": "exact" if g["stage"] == "exact" else "near", "similarity": g["similarity"], "files": files, **({"guess": [f["path"] for x in g["guess"] for f in items[x]]} if g.get("guess") else {}), **({"_hint": g["hint"]} if "hint" in g else {}), **({"forced": [f["path"] for x in g["forced"] for f in items[x]]} if g.get("forced") else {})})
    for g in out:                                   # a hint names the other group by its first picture, so sorting and renumbering cannot break it
        if "_hint" in g: g["hint_path"] = out[g.pop("_hint")]["files"][0]["path"]
    out.sort(key=lambda g: (STAGES.index(g["stage"]), -len(g["files"]), g["files"][0]["path"]))
    if proof is not None: proof.forget()
    if db is not None and rfresh:
        try: db.put_embeddings(rfresh, "reid")              # cached: an unchanged picture is never run through Re-ID twice
        except Exception: pass
    return out


def rotation_groups(records: list[dict], groups: list[dict], sens: str, cancel: threading.Event | None = None, apart: bool = False) -> list[dict]:
    """VisiPics "scan for 90 degree rotations": every picture that matched nothing is turned 90 and 270 degrees and hash-compared with all others
    (same hash limits + pixel structure as the chosen setting). A match joins that picture's group, or makes a new pair. Returns the groups plus the new ones."""
    cfg = SENS.get(sens)
    if cfg is None or sens in ("label", "folders", "vehicle", "dupeguru"): return groups
    used = {f["path"] for g in groups for f in g["files"]}
    lonely = [r for r in records if r["path"] not in used and r.get("sha256")]
    base = [r for r in records if r.get("phash") and r.get("dhash") and r.get("sig") is not None]
    if not lonely or len(base) < 2: return groups
    P, D = _u64([r["phash"] for r in base]), _u64([r["dhash"] for r in base])
    S = np.stack([np.frombuffer(r["sig"], np.uint8).astype(np.float32) for r in base]); S -= S.mean(1, keepdims=True); S /= np.linalg.norm(S, axis=1, keepdims=True) + 1e-9
    where = {f["path"]: gi for gi, g in enumerate(groups) for f in g["files"]}
    new: dict[str, list] = {}                                  # lonely path -> [(base index, score)]
    for r in lonely:
        if cancel is not None and cancel.is_set(): raise InterruptedError()
        try:
            with Image.open(r["path"]) as im:
                im.draft("RGB", (256, 256)); g = ImageOps.exif_transpose(im).convert("L")
        except Exception: continue
        for angle in (90, 270):
            t = g.rotate(angle, expand=True)
            p = int(str(imagehash.phash(t, hash_size=8)), 16); d = int(str(imagehash.dhash(t, hash_size=8)), 16)
            a = np.asarray(t.resize((32, 32), Image.LANCZOS), dtype=np.uint8).astype(np.float32).ravel(); a -= a.mean(); a /= np.linalg.norm(a) or 1
            dp = np.bitwise_count(P ^ np.uint64(p)); dd = np.bitwise_count(D ^ np.uint64(d)); corr = S @ a
            for j in np.nonzero((dp <= cfg["hash"]) & (dd <= cfg["hash"] + 2) & (corr >= cfg["pix_corr"]))[0]:
                o = base[int(j)]
                if o["path"] == r["path"] or (apart and o.get("dir") != r.get("dir")): continue
                new.setdefault(r["path"], []).append((o, 100.0 * (1 - (int(dp[j]) + int(dd[j])) / 128)))
    by_path = {r["path"]: r for r in records}
    parent: dict[str, str] = {}                                # lonely pictures that matched only each other form new groups (union-find)
    def root(x):
        while parent.setdefault(x, x) != x: x = parent[x]
        return x
    out = [dict(g, files=list(g["files"])) for g in groups]; scores = []
    for path, hits in new.items():
        o, sc = max(hits, key=lambda h: h[1])
        if o["path"] in where: out[where[o["path"]]]["files"].append(by_path[path])
        else: parent[root(path)] = root(o["path"]); scores.append(sc)
    comps: dict[str, list] = {}
    for p in list(parent): comps.setdefault(root(p), []).append(by_path[p])
    for files in comps.values():
        if len(files) > 1: out.append({"stage": "pixel", "method": "near", "similarity": round(min(scores), 1), "files": files})
    for g in out: g["files"] = sorted({f["path"]: f for f in g["files"]}.values(), key=lambda f: f["path"])
    return out


# Adaptive look-alike joining (Same vehicle mode). No fixed similarity limits: every picture is judged against how similar it is to everything else
# in the same dataset (robust z-score: median and MAD of its own similarity row), so the rule holds on any dataset.
ADAPT = dict(floor=0.40, merge_z=4.0, attach_z=2.5, agree_z=1.0, merge_z2=2.0, k=3, group_z=3.0, group_z2=0.5)   # agree_z / merge_z2: the bar for the second model, which must only agree
NO_MATCH_MAX = 9      # Same vehicle: the most pictures left in "No match"
ADAPT_MAX = 4000      # shortcut: the merge step builds a full similarity matrix; above this many pictures only the attach step (row by row) runs


def merge_hints(V: np.ndarray, rows_of: list, zmin: float = 1.5, floor: float = 0.40) -> dict[int, int]:
    """For each group (rows of V) the other group that looks most like it, when clearly above this dataset's background but not sure enough to merge by itself.
    Returns {group index: other group index}. Only a suggestion: the person decides."""
    K = len(rows_of)
    if K < 3: return {}
    C = np.stack([V[r].mean(0) / (np.linalg.norm(V[r].mean(0)) + 1e-9) for r in rows_of]); S = C @ C.T; np.fill_diagonal(S, np.nan)
    off = S[~np.isnan(S)]; m0 = float(np.median(off)); sd = 1.4826 * float(np.median(np.abs(off - m0))) + 1e-3
    out: dict[int, int] = {}
    for a in range(K):
        b = int(np.nanargmax(S[a]))
        if S[a, b] >= floor and (S[a, b] - m0) / sd >= zmin: out[a] = b
    return {a: b for a, b in out.items() if out.get(b) == a}      # only when each picks the other: far fewer wrong suggestions


def adaptive_join(V: np.ndarray, gall: np.ndarray, colour_ok=lambda i, j: True, dirs_ok=lambda i, j: True, p: dict = ADAPT, V2: np.ndarray | None = None) -> tuple[list[tuple[int, int]], dict[int, int], list[list[int]]]:
    """V: unit vectors; gall: group index per row (-1 = in no group). V2: a second, independent set of vectors (the AI look-alike model); when given, BOTH must agree.
    Returns (group pairs to merge, {row: group} for ungrouped rows to attach, new groups made of ungrouped rows that are each other's closest match)."""
    n = len(V); merges: list[tuple[int, int]] = []; attach: dict[int, int] = {}; newg: list[list[int]] = []
    spaces = [V] + ([V2] if V2 is not None else [])
    def zrow(row, i):
        r = np.delete(row, i); med = float(np.median(r)); return med, 1.4826 * float(np.median(np.abs(r - med))) + 1e-3
    gid = gall.copy()
    if n <= ADAPT_MAX:
        Q = np.ones((n, n), bool)
        for k, X in enumerate(spaces):
            A = X @ X.T; np.fill_diagonal(A, -1.0)
            med = np.median(A, axis=1); mad = 1.4826 * np.median(np.abs(A - med[:, None]), axis=1) + 1e-3
            Z = (A - med[:, None]) / mad[:, None]
            same = (gid[:, None] == gid[None, :]) & (gid[:, None] >= 0)          # a picture's own group does not count as its neighbours: the question is which OTHER group it looks like
            top = np.zeros((n, n), bool); idx = np.argsort(-np.where(same, -1.0, A), axis=1)[:, :p["k"]]; top[np.arange(n)[:, None], idx] = True
            mz = p["merge_z"] if k == 0 else p["merge_z2"]; Q &= (Z >= mz) & (Z.T >= mz) & (top | top.T)          # close neighbours either way (a big, dense group crowds a small one out of its top-k), clearly above this dataset's background
            if k == 0: Q &= A >= p["floor"]
        par: dict[int, int] = {}
        def root(a):
            while par.setdefault(a, a) != a: a = par[a]
            return a
        for i, j in np.argwhere(np.triu(Q, 1)):
            a, b = int(gid[i]), int(gid[j])
            if a >= 0 and b >= 0 and root(a) != root(b) and colour_ok(i, j) and dirs_ok(i, j): par[root(a)] = root(b); merges.append((a, b))
        gid = np.array([root(int(g)) if g >= 0 else -1 for g in gid])
        # Whole groups against whole groups: the average look of each group, compared with how every other pair of groups scores in THIS dataset.
        # Many pictures of one vehicle agree even when single pairs are weak (blur, other angle); the second model and the colour check must still agree.
        ids = sorted(int(g) for g in set(gid.tolist()) if g >= 0)
        if len(ids) >= 6:
            rows_of = [np.where(gid == g)[0] for g in ids]; Zg = []; Cs = []
            for X in spaces:
                C = np.stack([X[r].mean(0) / (np.linalg.norm(X[r].mean(0)) + 1e-9) for r in rows_of]); S = C @ C.T; np.fill_diagonal(S, np.nan)
                off = S[~np.isnan(S)]; m0 = float(np.median(off)); sd = 1.4826 * float(np.median(np.abs(off - m0))) + 1e-3
                Zg.append((S - m0) / sd); Cs.append(S)
            K = len(ids); rank = np.argsort(-np.nan_to_num(Cs[0], nan=-9.0), axis=1)[:, :2]; best = np.zeros((K, K), bool); best[np.arange(K)[:, None], rank] = True
            par2: dict[int, int] = {}
            def root3(a):
                while par2.setdefault(a, a) != a: a = par2[a]
                return a
            for a, b in zip(*np.where(np.triu(np.nan_to_num(Zg[0], nan=-9.0) >= p["group_z"], 1))):
                if len(spaces) > 1 and Zg[1][a, b] < p["group_z2"]: continue
                if not (best[a, b] or best[b, a]): continue
                sub = V[rows_of[a]] @ V[rows_of[b]].T; i0, j0 = np.unravel_index(int(np.argmax(sub)), sub.shape); i, j = int(rows_of[a][i0]), int(rows_of[b][j0])
                if colour_ok(i, j) and dirs_ok(i, j) and root3(ids[a]) != root3(ids[b]): par2[root3(ids[a])] = root3(ids[b]); merges.append((ids[a], ids[b]))
            gid = np.array([root3(int(g)) if g >= 0 else -1 for g in gid])
    members = np.where(gid >= 0)[0]; lonely = np.where(gall < 0)[0]
    def passes(i, j, rows, zmin):          # j stands out from picture i's background in the first model (and the second model agrees)
        if rows[0][j] < p["floor"] or (rows[0][j] - rows[2][0]) / rows[2][1] < zmin or not colour_ok(int(i), int(j)) or not dirs_ok(int(i), int(j)): return False
        return V2 is None or (rows[1][j] - rows[3][0]) / rows[3][1] >= p["agree_z"]
    bestg: dict[int, tuple[float, int]] = {}; bestp: dict[int, tuple[float, int]] = {}
    for i in lonely:
        row = V @ V[i]; row[i] = -1.0; zr = zrow(row, i)
        r2 = None; z2 = None
        if V2 is not None: r2 = V2 @ V2[i]; r2[i] = -1.0; z2 = zrow(r2, i)
        rows = (row, r2, zr, z2)
        if len(members):
            j = int(members[np.argmax(row[members])])                # the closest grouped picture decides; it must stand out from this picture's background
            if passes(i, j, rows, p["attach_z"]): bestg[int(i)] = (float(row[j]), int(gid[j]))
        rl = np.where(gall < 0, row, -1.0); j = int(np.argmax(rl))   # the closest other ungrouped picture
        if rl[j] > 0 and passes(i, j, rows, p["attach_z"]): bestp[int(i)] = (float(row[j]), j)
    par: dict[int, int] = {}
    def root2(a):
        while par.setdefault(a, a) != a: a = par[a]
        return a
    linked: set[int] = set()
    for i, (sp, j) in bestp.items():                                   # two ungrouped pictures that pick each other, and look more alike than either looks like any group, make a group of their own
        if bestp.get(j, (0, -1))[1] == i and sp >= bestg.get(i, (-1, 0))[0] and sp >= bestg.get(j, (-1, 0))[0]:
            par[root2(i)] = root2(j); linked.update((i, j))
    comp: dict[int, list[int]] = {}
    for i in linked: comp.setdefault(root2(i), []).append(i)
    newg = [sorted(c) for c in comp.values() if len(c) > 1]
    for i, (sg, g) in bestg.items():
        if i not in linked: attach[i] = g
    return merges, attach, newg


def group_records(records: list[dict], threshold: int, cancel: threading.Event | None = None) -> list[dict]:
    """Hash-only grouping (stages 1-2) with an explicit pHash limit; kept for callers and tests that have no pixel features."""
    return find_groups(records, threshold, thorough=False, deep=False, cancel=cancel)


REVIEW = "Review Required"
CATEGORY_ORDER = ["Car", "SUV / Jeep", "Truck / Lorry", "Bus / Mini Bus", "Van / LCV", "Auto-rickshaw", "Two-wheeler", "Tractor", "Construction Vehicle", "Bicycle", "Other", REVIEW]
# reference folder name (or a class you typed) -> main category. Brand (Eicher) and axle count are attributes, not categories.
CATEGORY_OF = {"car": "Car", "suv": "SUV / Jeep", "jeep": "SUV / Jeep", "eicher": "Truck / Lorry", "truck": "Truck / Lorry", "truck_2axle": "Truck / Lorry", "truck_3axle": "Truck / Lorry",
               "truck_4axle": "Truck / Lorry", "truck_6axle": "Truck / Lorry", "multi_axle": "Truck / Lorry", "bus": "Bus / Mini Bus", "mini_bus": "Bus / Mini Bus", "van": "Van / LCV", "lcv": "Van / LCV",
               "auto_rickshaw": "Auto-rickshaw", "two_wheeler": "Two-wheeler", "tracktor": "Tractor", "tracktor_trailer": "Tractor", "others_earth_mover": "Construction Vehicle", "cycle": "Bicycle", "person": "Other", "review required": "Review Required"}
REVIEW_BELOW, REVIEW_MARGIN = 0.5, 0.15      # chosen on a validation half of the labelled reference pictures (experiments/clonex-audit)


def decide_category(ans: dict | None, below: float = REVIEW_BELOW, margin: float = REVIEW_MARGIN) -> tuple[str, float]:
    """(main category or Review Required, confidence). The two best classes add up when they are the same category (all truck classes are trucks);
    otherwise the winner must lead the runner-up by `margin`."""
    if not ans: return REVIEW, 0.0
    first, second = CATEGORY_OF.get(str(ans["class"]).lower(), "Other"), CATEGORY_OF.get(str(ans.get("second") or "").lower())
    p, q = float(ans["conf"]), float(ans.get("second_conf") or 0.0)
    if second == first: p, q = min(1.0, p + q), 0.0
    return (first, p) if p >= below and p - q >= margin else (REVIEW, p)


SAME_VEHICLE = 0.50          # Re-ID cosine distance for one row (average linkage): keeps blurry/angled frames of one vehicle & look-alikes together without chaining unrelated blobs


ONE_VEHICLE = 0.40           # stricter than SAME_VEHICLE: these pictures get ONE class. 156 hand-checked pictures: no two vehicles that differ in class joined


NIGHT_SPREAD = 3.0           # infrared night frames have no colour. Sampled: 72% of night pictures are under this, at most 1% of any daytime set
NIGHT_VEHICLE = 0.20         # their row limit: at 0.50 most strangers in headlight glare were grouped together, at 0.20 almost none


def is_night(path: str) -> bool:
    try:
        with Image.open(path) as im:
            a = np.asarray(im.convert("RGB").resize((32, 32)), np.int16)
    except Exception:
        return False
    return float((a.max(2) - a.min(2)).mean()) < NIGHT_SPREAD


def night_apart(d: np.ndarray, paths: list[str]) -> np.ndarray:
    """Push night pictures further from everything, so only a very close match (NIGHT_VEHICLE at the usual row limit) puts one in a group."""
    night = np.array([is_night(p) for p in paths])
    if not night.any(): return d
    i, j = np.triu_indices(len(paths), 1)                                      # same order as pdist
    return np.where(night[i] | night[j], d * (SAME_VEHICLE / NIGHT_VEHICLE), d)


FOLLOW = 0.15                # an unsure picture takes a sure picture's class only when this close (on sure pictures that agreed 97-100% of the time)


def follow_look_alikes(verdict: dict, vectors: dict, keep: set) -> None:
    """Review Required pictures take the class of their closest sure look-alike. `keep`: pictures the person marked for review themselves."""
    unsure = [p for p in vectors if verdict[p][0] == REVIEW and p not in keep]
    sure = [p for p in vectors if verdict[p][0] != REVIEW]
    if not unsure or not sure: return
    d = 1 - np.array([vectors[p] for p in unsure], np.float32) @ np.array([vectors[p] for p in sure], np.float32).T
    night = np.array([is_night(p) for p in sure])
    for i, p in enumerate(unsure):
        row = np.where(night | is_night(p), d[i] * (SAME_VEHICLE / NIGHT_VEHICLE), d[i])
        j = int(row.argmin())
        if row[j] < FOLLOW: verdict[p] = (verdict[sure[j]][0], verdict[p][1])


def same_vehicles(got: dict) -> list[list[str]]:
    """Paths of the pictures that are surely one vehicle (average linkage on the Re-ID vectors); only clusters of two or more."""
    if not 1 < len(got) <= 6000: return []                                     # shortcut: whole distance matrix in memory, as in look_alike_order
    from scipy.cluster.hierarchy import linkage, fcluster
    from scipy.spatial.distance import pdist
    paths = list(got)
    d = night_apart(pdist(np.array([got[p] for p in paths], np.float32), "cosine").clip(0), paths)
    lab = fcluster(linkage(d, "average"), ONE_VEHICLE, "distance")
    by: dict[int, list[str]] = {}
    for p, k in zip(paths, lab): by.setdefault(k, []).append(p)
    return [g for g in by.values() if len(g) > 1]


ROW_SIZE, ROW_MAX = 6, 10    # pictures with no other frame of their vehicle are set out in rows of look-alikes: about 6, never more than 10


LONG_ROW, TIGHT = 12, 0.35   # a row longer than this must really be one vehicle: it is cut again at this stricter distance (a true run of frames stays whole)


def split_loose(d: np.ndarray, lab: np.ndarray) -> np.ndarray:
    """Re-cut the long clusters of `lab` (condensed distances `d`) so that look-alikes of different vehicles do not make one long row."""
    from scipy.cluster.hierarchy import linkage, fcluster
    from scipy.spatial.distance import squareform
    full, out = squareform(d), lab.copy()
    for k in np.flatnonzero(np.bincount(lab) > LONG_ROW):
        i = np.flatnonzero(lab == k)
        out[i] = out.max() + fcluster(linkage(squareform(full[np.ix_(i, i)], checks=False), "average"), TIGHT, "distance")
    return out


def similar_rows(vectors: np.ndarray) -> list[list[int]]:
    """Cut pictures into short rows of look-alikes (plain likeness, no night limit: a row here does not claim it is one vehicle). No row of one."""
    n = len(vectors)
    if n < 4: return [list(range(n))] if n else []
    from scipy.cluster.hierarchy import linkage, leaves_list, fcluster
    from scipy.spatial.distance import pdist, squareform
    d = pdist(vectors, "cosine").clip(0); z = linkage(d, "average"); full = squareform(d)
    lab = fcluster(z, max(1, round(n / ROW_SIZE)), "maxclust"); size = np.bincount(lab)
    big = np.flatnonzero(size[lab] > 1)
    if len(big):
        for i in np.flatnonzero(size[lab] == 1): lab[i] = lab[big[full[i, big].argmin()]]     # one on its own joins its closest look-alike's row
    rows: dict[int, list[int]] = {}
    for i in leaves_list(z): rows.setdefault(int(lab[i]), []).append(int(i))
    # a row that is still long is cut into pieces; its pictures are in leaf order, so neighbours stay the most alike
    return [[int(i) for i in piece] for r in rows.values() for piece in np.array_split(r, -(-len(r) // ROW_MAX))]


def look_alike_order(files: list[dict], scan=None, must_link: list[list[str]] | None = None, vectors: dict | None = None) -> list[dict]:
    """The same pictures, vehicle by vehicle (vehicle Re-ID likeness, else colour + shape): each vehicle's frames together, the first picture of each
    marked "row" so the page starts a new line there; pictures seen only once come last, in short rows of look-alikes. Any failure keeps the order given."""
    if not 2 < len(files) <= 6000: return files                              # shortcut: whole distance matrix in memory; above this the given order stays
    try:
        from scipy.cluster.hierarchy import linkage, leaves_list, optimal_leaf_ordering, fcluster
        from scipy.spatial.distance import pdist, squareform
        if vectors:
            got = {f["path"]: vectors[f["path"]] for f in files if f["path"] in vectors}
        elif ReID.available() is None:
            got = ReID.embed([f["path"] for f in files], getattr(scan, "cancel", None))
        else:
            got = {}
            for f in files:
                h = np.asarray(f.get("hist") if f.get("hist") is not None else [], np.float32)
                if h.size: got[f["path"]] = h / (np.linalg.norm(h) + 1e-9)
        have = [f for f in files if f["path"] in got]
        if len(have) < 3: return files
        d = pdist(np.array([got[f["path"]] for f in have], np.float32), "cosine").clip(0)
        d = night_apart(d, [f["path"] for f in have])
        if must_link:
            pos = {f["path"]: idx for idx, f in enumerate(have)}
            mat = squareform(d)
            for grp in must_link:
                idxs = [pos[p] for p in grp if p in pos]
                for a in range(len(idxs)):
                    for b in range(a + 1, len(idxs)):
                        mat[idxs[a], idxs[b]] = mat[idxs[b], idxs[a]] = 0.0
            d = squareform(mat, checks=False)
        z = linkage(d, "average")
        if len(have) <= 1500: z = optimal_leaf_ordering(z, d)                  # best neighbour order; too slow for very large groups
        lab = split_loose(d, fcluster(z, SAME_VEHICLE, "distance")); size = np.bincount(lab); order = leaves_list(z)
        first = {}                                                              # keep each row's pictures side by side, rows in leaf order
        for n, i in enumerate(order): first.setdefault(lab[i], n)
        order = sorted(order, key=lambda i: first[lab[i]])
        out, last = [], None
        for i in [i for i in order if size[lab[i]] > 1]:
            out.append(dict(have[i], row=True) if lab[i] != last else have[i]); last = lab[i]
        alone = [i for i in order if size[lab[i]] == 1]
        for row in similar_rows(np.array([got[have[i]["path"]] for i in alone], np.float32)):
            out += [dict(have[alone[k]], row=True) if n == 0 and out else have[alone[k]] for n, k in enumerate(row)]
        rest = [f for f in files if f["path"] not in got]                       # unreadable pictures
        if rest and out: rest[0] = dict(rest[0], row=True)
        return out + rest
    except InterruptedError: raise
    except Exception as e:
        log.warning("look-alike ordering skipped: %s", e); return files


def suggest_keep(members: list[dict]) -> str:
    """A suggestion only: highest resolution, then largest file, then oldest. Nothing is ever deleted automatically."""
    return max(members, key=lambda m: ((m.get("width") or 0) * (m.get("height") or 0), m["size"], -m["mtime_ns"]))["path"]


def _set_event() -> threading.Event:
    e = threading.Event(); e.set(); return e


def _fingerprint(files: list[dict]) -> str:
    h = hashlib.sha1()
    for f in sorted(files, key=lambda f: f["path"]):
        h.update(f"{f['path']}|{f['size']}|{f['mtime_ns']}\n".encode())
    return h.hexdigest()


UNGROUPED_CAP = 3000      # at most this many "No match" pictures are kept and shown


@dataclass
class Scan:
    id: int
    folder: str
    recursive: bool
    sensitivity: str
    thorough: bool = True
    apart: bool = False
    opts: dict = field(default_factory=dict)   # rotations, min_kb, max_kb
    status: str = "running"            # running | done | cancelled | error
    total: int = 0
    done: int = 0
    errors: int = 0
    phase: str = "hashing"             # hashing | exact | hash | pixel | feature | deep | closest
    stage_done: int = 0
    stage_total: int = 0
    message: str = ""
    started: float = field(default_factory=time.time)
    finished: float | None = None
    groups: list[dict] = field(default_factory=list)
    ungrouped: list[dict] = field(default_factory=list)   # pictures that matched nothing (at most UNGROUPED_CAP, with their details)
    ungrouped_total: int = 0                              # how many there really are
    cancel: threading.Event = field(default_factory=threading.Event)
    resume: threading.Event = field(default_factory=lambda: _set_event())   # cleared = paused
    current: str = ""
    distinct: int = 0
    paused_total: float = 0.0
    paused_at: float | None = None
    fingerprint: str = ""              # which pictures (name, size, time) the scan saw: if it is the same next time, the saved result is reused
    restored: float | None = None      # set when this scan was loaded from disk after a restart: the time it was saved

    @property
    def paused(self) -> bool:
        return self.paused_at is not None

    def elapsed(self) -> float:
        end = self.finished or time.time()
        extra = self.paused_total + ((time.time() - self.paused_at) if self.paused_at else 0.0)
        return max(0.0, end - self.started - extra)

    def pause(self) -> None:
        if self.status == "running" and self.paused_at is None:
            self.paused_at = time.time(); self.resume.clear()

    def unpause(self) -> None:
        if self.paused_at is not None:
            self.paused_total += time.time() - self.paused_at; self.paused_at = None
        self.resume.set()

    def stats(self) -> dict:
        ex = [g for g in self.groups if g["method"] == "exact"]; ne = [g for g in self.groups if g["method"] == "near"]
        by_stage = {s: sum(1 for g in self.groups if g["stage"] == s) for s in STAGES}
        return {"exact_groups": len(ex), "exact_files": sum(len(g["members"]) for g in ex), "exact_redundant": sum(len(g["members"]) - 1 for g in ex),
                "near_groups": len(ne), "near_files": sum(len(g["members"]) for g in ne), "near_redundant": sum(len(g["members"]) - 1 for g in ne), "stage_groups": by_stage}

    def public(self) -> dict:
        return {"id": self.id, "folder": self.folder, "recursive": self.recursive, "sensitivity": self.sensitivity, "thorough": self.thorough, "status": self.status, "phase": self.phase,
                "total": self.total, "done": self.done, "errors": self.errors, "message": self.message, "paused": self.paused, "current": self.current, "distinct": self.distinct,
                "stage_done": self.stage_done, "stage_total": self.stage_total, "elapsed": round(self.elapsed(), 1), "started": self.started, "finished": self.finished, "restored": self.restored, "ungrouped_total": self.ungrouped_total, **self.stats()}


class ScanManager:
    def __init__(self, db, deep_enabled: bool = True):
        self.db = db; self.deep_enabled = deep_enabled; self.scans: dict[int, Scan] = {}; self.lock = threading.Lock(); self.next_id = 1
        self.suggester = None        # set by the server: the helper that knows your labelled reference pictures

    def active(self, folder: str | None = None) -> Scan | None:
        return next((s for s in self.scans.values() if s.status == "running" and (folder is None or s.folder == folder)), None)

    def latest(self, folder: str | None = None) -> Scan | None:
        c = [s for s in self.scans.values() if s.status == "done" and (folder is None or s.folder == folder)]
        if c: return max(c, key=lambda s: s.id)
        return self._restore(folder) if folder else None

    def _restore(self, folder: str) -> Scan | None:
        """After a restart: bring back the last finished scan of this folder from the database, minus pictures that are gone."""
        try: blob, saved_at = self.db.load_blob("scan:" + folder)
        except Exception: return None
        if not blob: return None
        folders_view = blob.get("sensitivity") == "folders"
        groups = []
        for g in blob.get("groups", []):
            members = [m for m in g["members"] if os.path.exists(m["path"])]
            if len(members) >= (1 if folders_view else 2):
                groups.append({**g, "members": members, "keep": g["keep"] if any(m["path"] == g["keep"] for m in members) else members[0]["path"]})
        with self.lock:
            s = Scan(self.next_id, folder, bool(blob.get("recursive")), blob.get("sensitivity", "balanced"), bool(blob.get("thorough", True)), apart=bool(blob.get("apart")), opts=blob.get("opts", {}))
            self.next_id += 1
            s.ungrouped = [m for m in blob.get("ungrouped", []) if os.path.exists(m["path"])]; s.ungrouped_total = int(blob.get("ungrouped_total", len(s.ungrouped)))
            s.status = "done"; s.groups = groups; s.total = s.done = int(blob.get("total", 0)); s.started = blob.get("started", s.started); s.finished = blob.get("finished", s.started)
            s.fingerprint = str(blob.get("fingerprint", "")); s.restored = saved_at; self.scans[s.id] = s
        return s

    def _same_as_saved(self, folder: Path, recursive: bool, sensitivity: str, thorough: bool, apart: bool, opts: dict) -> Scan | None:
        """The saved scan of this folder, if it used the same settings and the pictures are exactly the same (names, sizes, times)."""
        try: blob, _at = self.db.load_blob("scan:" + str(folder))
        except Exception: return None
        if not blob or not blob.get("fingerprint"): return None
        if (bool(blob.get("recursive")), blob.get("sensitivity"), bool(blob.get("thorough", True)), bool(blob.get("apart"))) != (recursive, sensitivity, thorough, apart): return None
        if blob.get("opts", {}) != opts or blob.get("never", 0) != len(self.db.never_list()): return None      # other options or a new never-group list: scan again
        fs.invalidate_listing_cache()                    # look at the real folder, not a list remembered a moment ago
        try: files = fs.scan_images(folder, recursive)
        except OSError: return None
        if _fingerprint(files) != blob["fingerprint"]: return None
        return self._restore(str(folder))

    def _save(self, s: Scan) -> None:
        try:
            self.db.save_blob("scan:" + s.folder, {"recursive": s.recursive, "sensitivity": s.sensitivity, "thorough": s.thorough, "apart": s.apart, "opts": s.opts, "never": len(self.db.never_list()), "total": s.total,
                                                    "started": s.started, "finished": s.finished, "groups": s.groups, "ungrouped": s.ungrouped, "ungrouped_total": s.ungrouped_total, "fingerprint": s.fingerprint})
        except Exception:
            pass

    def start(self, folder: Path, recursive: bool, sensitivity: str, thorough: bool = True, apart: bool = False, force: bool = False, opts: dict | None = None) -> Scan:
        opts = opts or {}
        if not force and not self.active(str(folder)):
            saved = self._same_as_saved(folder, recursive, sensitivity, thorough, apart, opts)
            if saved: return saved                         # nothing changed since the last scan: reuse it, no new scan needed
        with self.lock:
            s = Scan(self.next_id, str(folder), recursive, sensitivity, thorough, apart=apart, opts=opts); self.next_id += 1
            self.scans[s.id] = s
            for old in sorted(self.scans)[:-20]:          # any number of people may scan at once, even the same folder
                if self.scans[old].status != "running": del self.scans[old]
        log.info("scan #%s START folder=%s recursive=%s sensitivity=%s thorough=%s keep-folders-apart=%s", s.id, folder, recursive, sensitivity, thorough, apart)
        threading.Thread(target=self._run, args=(s, folder), daemon=True, name=f"scan-{s.id}").start()
        return s

    def _by_folder(self, s: Scan, folder: Path, files: list[dict]) -> None:
        """One group per folder, named by its path inside the scanned folder. Nothing is hashed or compared, so it is quick."""
        by: dict[str, list[dict]] = {}
        for f in files: by.setdefault(f["dir"], []).append(f)
        for d in sorted(by, key=str.lower):
            members = []
            for f in sorted(by[d], key=lambda x: x["name"].lower()):
                if s.cancel.is_set(): raise InterruptedError()
                s.current = f["path"]; s.done += 1
                hdr = imgu.read_header(Path(f["path"]))
                members.append({"path": f["path"], "name": f["name"], "dir": f["dir"], "size": f["size"], "mtime_ns": f["mtime_ns"], "ext": f["ext"], "width": hdr["width"], "height": hdr["height"], "sha256": ""})
            rel = os.path.relpath(d, str(folder))
            s.groups.append({"id": len(s.groups) + 1, "method": "near", "stage": "closest", "similarity": 0, "keep": members[0]["path"], "members": members,
                             "folder": d, "rel": "(this folder)" if rel == "." else rel})
        s.current = ""

    VEHICLE_MIN = 0.5                      # below this the helper is not sure: the picture stays in "No match"
    FAMILY = {"Truck_2Axle": "truck", "Truck_3Axle": "truck", "Truck_4Axle": "truck", "Truck_6Axle": "truck", "multi_axle": "truck"}   # axle classes are one family

    def _type_groups(self, s: Scan, raw: list[dict]) -> list[dict]:
        """Same vehicle: pictures the cap pushed into a group only by best guess are pulled out and sorted by vehicle TYPE instead ("Looks like car"), when the helper
        is set up. A type with a single picture, or a picture the helper is unsure of, goes back where it was. Suggestions only."""
        sg = self.suggester
        forced = {p for g in raw for p in g.get("forced", [])}
        if s.sensitivity != "samevehicle" or not forced or sg is None or not sg.available:
            for g in raw: g.pop("forced", None)
            return raw
        pool = []                                                          # (group, file)
        for g in raw:
            fp = set(g.pop("forced", []))
            if fp and len(g["files"]) >= len(fp) + 2:
                mv = [f for f in g["files"] if f["path"] in fp]; g["files"] = [f for f in g["files"] if f["path"] not in fp]; pool += [(g, f) for f in mv]
        have = self._classify(s, [f for _, f in pool])
        by: dict[str, list[tuple[float, dict]]] = {}
        for _, f in pool:
            h = have.get(f["path"])
            if h and h["conf"] >= self.VEHICLE_MIN: by.setdefault(self.FAMILY.get(h["class"], h["class"]), []).append((h["conf"], f))
        typed = set()
        for cls, its in by.items():
            if len(its) < 2: continue
            its.sort(key=lambda x: (-x[0], x[1]["path"])); typed |= {f["path"] for _, f in its}
            name = "truck (any number of axles)" if cls == "truck" else cls.replace("_", " ")
            raw.append({"stage": "deep", "method": "near", "similarity": NEAR_REVIEW, "title": "Looks like " + name, "files": [f for _, f in its]})
        for g, f in pool:
            if f["path"] not in typed: g["files"].append(f)               # not typed: back to its best-guess group
        return raw

    def _classify(self, s: Scan, files: list[dict]) -> dict:
        """Vehicle class of each picture from the helper, cached in the database. Stops early (keeping what it has) if the helper fails."""
        sg = self.suggester; ver = "dinov2-base|" + str(getattr(sg, "ref_name", "full_base"))
        if getattr(sg, "learned_rev", 0): ver += f"|L{sg.learned_rev}.close85"     # .close85: how corrections apply; change it when that rule changes
        have = self.db.get_classes([(f["path"], f["size"], f["mtime_ns"]) for f in files], ver)
        todo = [f for f in files if f["path"] not in have]
        s.phase = "vehicle"; s.stage_total = len(files); s.stage_done = len(have)
        for c0 in range(0, len(todo), 8):     # small batches: Pause and Stop act between batches
            while not s.resume.wait(0.2):
                if s.cancel.is_set(): raise InterruptedError()
            if s.cancel.is_set(): raise InterruptedError()
            chunk = todo[c0:c0 + 8]; res = sg.classify([f["path"] for f in chunk])
            if not isinstance(res, dict) or res.get("error") or "each" not in res: break      # the helper failed: callers keep their groups as they were
            save = []
            for f, o_ in zip(chunk, res["each"]):
                if o_: have[f["path"]] = o_; save.append((f["path"], f["size"], f["mtime_ns"], ver, o_["class"], o_["conf"], o_["second"], o_["second_conf"]))
            self.db.put_classes(save); s.stage_done = len(have)
        return have

    def _typed_modelfree(self, s: Scan, raw: list[dict], good: list[dict]) -> list[dict]:
        """Type + same vehicle level. The model-free engine's groups stay as they are (same vehicle / same picture); each is named and sorted by its
        vehicle type (helper vote weighted by confidence). NOTHING is left in No match: a leftover joins the group of ITS type that holds its most similar
        picture (model-free distance); if its type has no group, the leftovers of that type form one; a picture with no usable type, or alone in its type,
        joins the most similar group of any type. Joined pictures are best guesses and the group title says how many."""
        sg = self.suggester
        if s.sensitivity != "modelfree": return raw
        used = {f["path"] for g in raw for f in g["files"]}; left = [f for f in good if f["path"] not in used]
        have = self._classify(s, [f for g in raw for f in g["files"]] + left) if (sg is not None and sg.available) else {}
        fam = lambda h: self.FAMILY.get(h["class"], h["class"]) if h and h["conf"] >= self.VEHICLE_MIN else None
        nice = lambda c: "Truck (any axles)" if c == "truck" else c.replace("_", " ").capitalize()
        groups = []                                                        # [type, files, n_guess]
        for g in raw:
            votes: dict[str, float] = {}
            for f in g["files"]:
                c = fam(have.get(f["path"]))
                if c: votes[c] = votes.get(c, 0.0) + have[f["path"]]["conf"]
            groups.append([max(votes, key=votes.get) if votes else None, g, 0])
        if left:
            from .modelfree import _features, _distance                     # same picture measurements as the engine (no AI)
            # shortcut: features are computed again for every picture here (~50 ms each); pass them out of the engine if big folders get slow
            pics = [f for _, g, _ in groups for f in g["files"]] + left; idx = {f["path"]: k for k, f in enumerate(pics)}
            feats = []
            for k, f in enumerate(pics):
                if k % 50 == 0:
                    if s.cancel.is_set(): raise InterruptedError()
                    s.phase = "attach"; s.stage_done, s.stage_total = k, len(pics)
                feats.append(_features(f["path"]))
            D = _distance(feats)[0]
            lt = {f["path"]: fam(have.get(f["path"])) for f in left}
            for c in {c for c in lt.values() if c} - {t for t, _, _ in groups}:            # a type with no group yet: its leftovers start one
                fs = [f for f in left if lt[f["path"]] == c]
                if len(fs) >= 2: groups.append([c, {"stage": "deep", "method": "near", "similarity": NEAR_REVIEW, "files": fs}, len(fs)]); used |= {f["path"] for f in fs}
            for f in left:
                if f["path"] in used: continue
                c = lt[f["path"]]; cand = [x for x in groups if c and x[0] == c] or groups    # same type first, else any group
                if not cand: continue
                best = min(cand, key=lambda x: min(D[idx[f["path"]], idx[m["path"]]] for m in x[1]["files"]))
                best[1]["files"].append(f); best[2] += 1; best[1]["similarity"] = min(best[1]["similarity"], NEAR_REVIEW)
            if not groups and len(left) > 1:                                # nothing grouped at all: one group of everything, by best guess
                groups.append([None, {"stage": "deep", "method": "near", "similarity": NEAR_REVIEW, "files": left}, len(left)])
        for c, g, ng in groups:
            g["title"] = (f"{nice(c)} · same vehicle" if c else "Type unsure · same vehicle") + (f" · +{ng} best guess" if ng else "")
        return [g for _, g, _ in sorted(groups, key=lambda x: (x[0] is None, x[0] or "", -len(x[1]["files"])))]

    def _by_vehicle(self, s: Scan, good: list[dict]) -> list[dict]:
        """By class: exactly one group per class (every axle class on its own), from the labelled reference pictures. Surest pictures first. Suggestions only."""
        sg = self.suggester
        if sg is None or not sg.available:
            raise ValueError("The vehicle-type scan is not set up on this computer. It needs your labelled reference pictures and the helper program, so it only runs on the website.")
        have = self._classify(s, good)
        if not have:
            raise ValueError("The vehicle-type check stopped: " + str(getattr(sg, "error", "") or "no answer")[:200])
        verdict = {r["path"]: decide_category(have.get(r["path"])) for r in good}
        # copies of one picture (exact, resized, re-saved, edited: found across the whole folder, whatever class they got) share one category
        try: copies = find_groups(good, "strict", cancel=s.cancel)
        except InterruptedError: raise
        except Exception as e: copies = []; log.warning("copy check skipped: %s", e)
        vectors, vehicles = {}, []
        if ReID.available() is None:
            try:
                vectors = ReID.embed([r["path"] for r in good], s.cancel)
                vehicles = same_vehicles(vectors)
            except InterruptedError: raise
            except Exception as e: log.warning("same-vehicle check skipped: %s", e)
        # copies of one picture, then all pictures of one vehicle, share the class most of them (by confidence) were given
        for paths in [[f["path"] for f in g["files"]] for g in copies] + vehicles:
            votes: dict[str, float] = {}
            for x in paths:
                c, p = verdict[x]
                if c != REVIEW: votes[c] = votes.get(c, 0.0) + p
            if votes:
                best = max(votes, key=votes.get)
                for x in paths: verdict[x] = (best, verdict[x][1])
        follow_look_alikes(verdict, vectors, {p for p, a in have.items() if str(a["class"]).lower() == "review required"})
        by: dict[str, list[tuple[float, dict]]] = {}                    # ONE group per main vehicle category; doubtful pictures in "Review Required"
        for r in good:
            c, p = verdict[r["path"]]
            by.setdefault(c, []).append((p, r))
        must_link = [[f["path"] for f in g["files"]] for g in copies if len(g.get("files", [])) > 1]
        out = []
        for c in CATEGORY_ORDER:
            items = by.get(c)
            if not items: continue
            if s.cancel is not None and s.cancel.is_set(): raise InterruptedError()
            items.sort(key=lambda x: (-x[0], x[1]["path"]))
            out.append({"stage": "deep", "method": "near", "similarity": 0.0, "title": c, "files": look_alike_order([r for _, r in items], s, must_link=must_link, vectors=vectors)})
        return out

    def _run(self, s: Scan, folder: Path) -> None:
        try:
            fs.invalidate_listing_cache()
            files = fs.scan_images(folder, s.recursive)
            s.fingerprint = _fingerprint(files)
            log.info("scan #%s found %d picture files (first: %s)", s.id, len(files), files[0]["path"] if files else "-")
            s.total = len(files)
            if s.sensitivity == "folders":                 # no comparing: one group per folder, so a labelled dataset can be checked folder by folder
                self._by_folder(s, folder, files); s.finished = time.time(); self._save(s); s.status = "done"; return
            lo, hi = int(s.opts.get("min_kb", 0)) * 1024, int(s.opts.get("max_kb", 0)) * 1024     # loader size limits
            never = set(self.db.never_list())                                                    # pictures the person said never to group
            files = [f for f in files if f["path"] not in never and f["size"] >= lo and (not hi or f["size"] <= hi)]
            s.total = len(files)
            cached = self.db.get_hashes([(f["path"], f["size"], f["mtime_ns"]) for f in files])
            records: list[dict] = []; todo = []
            for f in files:
                h = cached.get(f["path"])
                if h: records.append({**f, **h}); s.done += 1
                else: todo.append(f)

            log.info("scan #%s hashing %d pictures (%d already remembered)", s.id, len(todo), len(records))

            def work(f):
                while not s.resume.wait(0.2):          # paused
                    if s.cancel.is_set(): return None
                if s.cancel.is_set(): return None
                s.current = f["path"]
                try:
                    return {**f, **compute_hashes(Path(f["path"]))}
                except OSError as e:
                    return {**f, "sha256": None, "error": str(e)[:160]}
            with ThreadPoolExecutor(max_workers=HASH_THREADS) as ex:
                for c0 in range(0, len(todo), HASH_CHUNK):          # chunk by chunk: what is done is saved at once, so Stop or a crash loses nothing
                    fresh = []
                    for r in ex.map(work, todo[c0:c0 + HASH_CHUNK]):
                        s.done += 1
                        if r is None: continue
                        if r.get("sha256") is None or r.get("error"):
                            s.errors += 1
                            if s.errors <= 40: log.warning("scan #%s could not fully read %s: %s", s.id, r.get("path"), r.get("error"))
                        if r.get("sha256") and not r.get("error"): fresh.append(r)     # never remember a picture that failed to read: it must be tried again next time
                        records.append(r)
                    if fresh: self.db.put_hashes(fresh)
                    if s.cancel.is_set(): break
            if s.cancel.is_set():
                log.info("scan #%s stopped; %d of %d pictures were already saved, the next scan continues from there", s.id, s.done, s.total)
                s.status = "cancelled"; return
            good = [r for r in records if r.get("sha256")]
            s.distinct = len({r["sha256"] for r in good}); s.current = ""
            log.info("scan #%s hashed: %d readable, %d distinct, %d problems", s.id, len(good), s.distinct, s.errors)

            def progress(stage, done, total):
                while not s.resume.wait(0.2):
                    if s.cancel.is_set(): raise InterruptedError()
                if s.phase != stage: log.info("scan #%s stage: %s (%d items)", s.id, stage, total)
                s.phase = stage; s.stage_done, s.stage_total = done, total
            raw = self._by_vehicle(s, good) if s.sensitivity == "vehicle" else find_groups(good, s.sensitivity, s.thorough, s.thorough and self.deep_enabled, s.cancel, progress, self.db, lambda m: (log.info("scan #%s note: %s", s.id, m), setattr(s, "message", (s.message + " " + m).strip()))[1], s.apart)
            snap = [(g, list(g["files"])) for g in raw]; n0 = len(raw)
            try: raw = self._type_groups(s, raw); raw = self._typed_modelfree(s, raw, good)
            except InterruptedError: raise
            except Exception as e:                                         # the type step is a bonus: on any failure keep the groups exactly as the engine made them
                log.warning("scan #%s vehicle-type step skipped: %s", s.id, e)
                del raw[n0:]
                raw = [g for g, _ in snap]
                for g, fl in snap: g["files"] = fl; g.pop("forced", None); g.pop("title", None) if s.sensitivity == "modelfree" else None
            if s.opts.get("rotations") and s.sensitivity not in ("vehicle",): raw = rotation_groups(good, raw, s.sensitivity, s.cancel, s.apart)
            for g in raw:
                members = []
                for f in g["files"]:
                    hdr = imgu.read_header(Path(f["path"]))
                    members.append({"path": f["path"], "name": f["name"], "dir": f["dir"], "size": f["size"], "mtime_ns": f["mtime_ns"], "ext": f["ext"],
                                    "width": hdr["width"], "height": hdr["height"], "sha256": f["sha256"], **({"row": True} if f.get("row") else {})})
                s.groups.append({"id": len(s.groups) + 1, "method": g["method"], "stage": g["stage"], "similarity": g["similarity"], "keep": suggest_keep(members), "members": members, **({"title": g["title"]} if g.get("title") else {}), **({"_hp": g["hint_path"]} if g.get("hint_path") else {})})
            where_ = {m["path"]: g["id"] for g in s.groups for m in g["members"]}
            for g in s.groups:                                                # "maybe the same as group N": only a suggestion the person can accept
                hp = g.pop("_hp", None)
                if hp and where_.get(hp) not in (None, g["id"]): g["hint"] = where_[hp]
            used = {m["path"] for g in s.groups for m in g["members"]}
            singles = [r for r in good if r["path"] not in used]                # matched nothing: the "No match" pictures
            s.ungrouped_total = len(singles)
            log.info("scan #%s RESULT: %d groups (exact %d, similar %d), %d pictures with no match", s.id, len(s.groups), sum(1 for g in s.groups if g["method"] == "exact"), sum(1 for g in s.groups if g["method"] != "exact"), len(singles))
            for f in singles[:UNGROUPED_CAP]:
                hdr = imgu.read_header(Path(f["path"]))
                s.ungrouped.append({"path": f["path"], "name": f["name"], "dir": f["dir"], "size": f["size"], "mtime_ns": f["mtime_ns"], "ext": f["ext"],
                                    "width": hdr["width"], "height": hdr["height"], "sha256": f["sha256"], **({"row": True} if f.get("row") else {})})
            if s.cancel.is_set(): raise InterruptedError()      # Stop pressed during the last steps: do not save it as finished
            s.finished = time.time(); self._save(s)       # saved BEFORE it counts as done, so an immediate second Start scan can reuse it
            s.status = "done"
        except InterruptedError:
            s.status = "cancelled"; log.info("scan #%s cancelled", s.id)
        except Exception as e:
            s.status = "error"; s.message = str(e)[:300]; log.exception("scan #%s FAILED", s.id)
        finally:
            s.unpause(); s.current = ""
            s.finished = time.time(); log.info("scan #%s END status=%s in %.1fs", s.id, s.status, s.finished - s.started)
            try: self.db.log_scan(s.folder, s.started, s.finished, s.status, {"recursive": s.recursive, "sensitivity": s.sensitivity, "thorough": s.thorough}, s.stats())
            except Exception: pass
