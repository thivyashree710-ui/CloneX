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
import hashlib, io, os, logging
import heapq, math, threading, time
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from pathlib import Path
import numpy as np
from PIL import Image, ImageOps
import imagehash
from . import filesystem as fs
log = logging.getLogger("clonex.scan")
from ..utils import images as imgu

STAGES = ["exact", "hash", "pixel", "feature", "deep", "closest"]
MAX_NODES = 60_000          # the pairwise hash comparison is O(n^2)
MAX_EDGES = 3_000_000
MAX_FEATURE_PAIRS = 20_000
READ_ONCE_MAX = 48 * 1024 * 1024   # bigger files are read in pieces, as before
HASH_THREADS = int(os.environ.get("DIF_HASH_THREADS", "12"))   # reading is mostly waiting for the disk or network, so more readers than cores is fine
HASH_CHUNK = 256      # pictures per chunk: results are saved after every chunk
SENS = {
    "strict":   dict(hash=3,  pix_cand=8,  pix_corr=0.93, pix_hist=0.88, feat_inliers=24, deep=0.93),
    "balanced": dict(hash=8,  pix_cand=12, pix_corr=0.80, pix_hist=0.82, feat_inliers=16, deep=0.88),
    "loose":    dict(hash=12, pix_cand=16, pix_corr=0.68, pix_hist=0.72, feat_inliers=12, deep=0.84),
    "everything": dict(hash=12, pix_cand=16, pix_corr=0.68, pix_hist=0.72, feat_inliers=12, deep=0.84, closest=-1.0),
}
VER_RES, VER_MIN = 168, 0.70   # Basic mode: a quicker AI look (smaller pictures) is enough to veto wrong keypoint matches
AI_JOIN = 0.85    # Basic/Loose: AI score at or above this joins two pictures even if the picture-detail check missed them
FEAT_VERIFY = 0.70          # a keypoint match only counts if the AI also finds the two pictures alike (cosine); static backgrounds fool keypoints
MAX_EMBED_ALL = 5000        # up to this many distinct pictures every picture is embedded, so a leftover can match any member of a group
LAST_STAGE = {"strict": 2, "balanced": 3, "loose": 4, "everything": 5}   # how deep into the chain each setting goes (index into STAGES)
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
                self.cache[path] = (np.float32([k.pt for k in kp]) if kp else np.zeros((0, 2), np.float32), desc)
            except Exception:
                self.cache[path] = (np.zeros((0, 2), np.float32), None)
        return self.cache[path]

    def match(self, a: str, b: str) -> tuple[int, float]:
        """(RANSAC inliers, inlier share of good matches). (0, 0) when the pictures share no consistent geometry."""
        (pa, da), (pb, db) = self.features(a), self.features(b)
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
        if not cls.REPO.is_dir() or not cls.CKPT.is_file(): return "the DINOv2 model is not on this computer"
        return None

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
    # A picture whose only matches are other members (not the centre) of a finished group joins that group through its best match.
    where = {x: gi for gi, g in enumerate(groups) for x in g["nodes"]}
    for x in sorted(adj):
        if x in where: continue
        best = max(((v[1], y) for y, v in adj[x].items() if y in where), default=None)
        if best is None: continue
        score, y = best; g = groups[where[y]]
        g["nodes"].append(x); where[x] = where[y]
        g["stage"] = STAGES[max(STAGES.index(g["stage"]), adj[x][y][0])]; g["similarity"] = round(min(g["similarity"], adj[x][y][1]), 1)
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

    def add(a, b, stage, score):
        if apart and stage > 0 and rep[a].get("dir") != rep[b].get("dir"): return      # "keep folders apart": never join pictures from different folders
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
            pairs = sorted(cand, key=lambda k: -cand[k])[:MAX_FEATURE_PAIRS]
            try:
                sift = _Sift()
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
                            if inl >= cfg["feat_inliers"] and share >= 0.35:
                                if verify: pending.append((a, b, min(99.0, 100.0 * share)))
                                else: add(a, b, 3, min(99.0, 100.0 * share))
                sift.forget()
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

    out = []
    for g in _star_groups(n, edges, multi):
        files = sorted((f for x in g["nodes"] for f in items[x]), key=lambda f: f["path"])
        out.append({"stage": g["stage"], "method": "exact" if g["stage"] == "exact" else "near", "similarity": g["similarity"], "files": files})
    out.sort(key=lambda g: (STAGES.index(g["stage"]), -len(g["files"]), g["files"][0]["path"]))
    return out


def group_records(records: list[dict], threshold: int, cancel: threading.Event | None = None) -> list[dict]:
    """Hash-only grouping (stages 1-2) with an explicit pHash limit; kept for callers and tests that have no pixel features."""
    return find_groups(records, threshold, thorough=False, deep=False, cancel=cancel)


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

    def active(self) -> Scan | None:
        return next((s for s in self.scans.values() if s.status == "running"), None)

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
            s = Scan(self.next_id, folder, bool(blob.get("recursive")), blob.get("sensitivity", "balanced"), bool(blob.get("thorough", True)), apart=bool(blob.get("apart")))
            self.next_id += 1
            s.ungrouped = [m for m in blob.get("ungrouped", []) if os.path.exists(m["path"])]; s.ungrouped_total = int(blob.get("ungrouped_total", len(s.ungrouped)))
            s.status = "done"; s.groups = groups; s.total = s.done = int(blob.get("total", 0)); s.started = blob.get("started", s.started); s.finished = blob.get("finished", s.started)
            s.fingerprint = str(blob.get("fingerprint", "")); s.restored = saved_at; self.scans[s.id] = s
        return s

    def _same_as_saved(self, folder: Path, recursive: bool, sensitivity: str, thorough: bool, apart: bool) -> Scan | None:
        """The saved scan of this folder, if it used the same settings and the pictures are exactly the same (names, sizes, times)."""
        try: blob, _at = self.db.load_blob("scan:" + str(folder))
        except Exception: return None
        if not blob or not blob.get("fingerprint"): return None
        if (bool(blob.get("recursive")), blob.get("sensitivity"), bool(blob.get("thorough", True)), bool(blob.get("apart"))) != (recursive, sensitivity, thorough, apart): return None
        fs.invalidate_listing_cache()                    # look at the real folder, not a list remembered a moment ago
        try: files = fs.scan_images(folder, recursive)
        except OSError: return None
        if _fingerprint(files) != blob["fingerprint"]: return None
        return self._restore(str(folder))

    def _save(self, s: Scan) -> None:
        try:
            self.db.save_blob("scan:" + s.folder, {"recursive": s.recursive, "sensitivity": s.sensitivity, "thorough": s.thorough, "apart": s.apart, "total": s.total,
                                                    "started": s.started, "finished": s.finished, "groups": s.groups, "ungrouped": s.ungrouped, "ungrouped_total": s.ungrouped_total, "fingerprint": s.fingerprint})
        except Exception:
            pass

    def start(self, folder: Path, recursive: bool, sensitivity: str, thorough: bool = True, apart: bool = False, force: bool = False) -> Scan:
        if not force and not self.active():
            saved = self._same_as_saved(folder, recursive, sensitivity, thorough, apart)
            if saved: return saved                         # nothing changed since the last scan: reuse it, no new scan needed
        with self.lock:
            if self.active():
                raise RuntimeError("a scan is already running")
            s = Scan(self.next_id, str(folder), recursive, sensitivity, thorough, apart=apart); self.next_id += 1
            self.scans[s.id] = s
            for old in sorted(self.scans)[:-5]:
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

    def _run(self, s: Scan, folder: Path) -> None:
        try:
            fs.invalidate_listing_cache()
            files = fs.scan_images(folder, s.recursive)
            s.fingerprint = _fingerprint(files)
            s.total = len(files)
            log.info("scan #%s found %d picture files (first: %s)", s.id, len(files), files[0]["path"] if files else "-")
            if s.sensitivity == "folders":                 # no comparing: one group per folder, so a labelled dataset can be checked folder by folder
                self._by_folder(s, folder, files); s.finished = time.time(); self._save(s); s.status = "done"; return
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
            raw = find_groups(good, s.sensitivity, s.thorough, s.thorough and self.deep_enabled, s.cancel, progress, self.db, lambda m: (log.info("scan #%s note: %s", s.id, m), setattr(s, "message", (s.message + " " + m).strip()))[1], s.apart)
            for g in raw:
                members = []
                for f in g["files"]:
                    hdr = imgu.read_header(Path(f["path"]))
                    members.append({"path": f["path"], "name": f["name"], "dir": f["dir"], "size": f["size"], "mtime_ns": f["mtime_ns"], "ext": f["ext"],
                                    "width": hdr["width"], "height": hdr["height"], "sha256": f["sha256"]})
                s.groups.append({"id": len(s.groups) + 1, "method": g["method"], "stage": g["stage"], "similarity": g["similarity"], "keep": suggest_keep(members), "members": members})
            used = {m["path"] for g in s.groups for m in g["members"]}
            singles = [r for r in good if r["path"] not in used]                # matched nothing: the "No match" pictures
            s.ungrouped_total = len(singles)
            log.info("scan #%s RESULT: %d groups (exact %d, similar %d), %d pictures with no match", s.id, len(s.groups), sum(1 for g in s.groups if g["method"] == "exact"), sum(1 for g in s.groups if g["method"] != "exact"), len(singles))
            for f in singles[:UNGROUPED_CAP]:
                hdr = imgu.read_header(Path(f["path"]))
                s.ungrouped.append({"path": f["path"], "name": f["name"], "dir": f["dir"], "size": f["size"], "mtime_ns": f["mtime_ns"], "ext": f["ext"],
                                    "width": hdr["width"], "height": hdr["height"], "sha256": f["sha256"]})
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
