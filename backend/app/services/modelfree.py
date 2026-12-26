"""Model-free grouping ("No AI" level): no neural networks, no pretrained models, no learned embeddings.
Experiment F from ~/experiments/modelfree-cluster-namakal-600 (HSV histogram + HOG + pHash, ORB + RANSAC check, complete linkage).
Settings were tuned on validation pictures only: T and ORB_K below. Test half: precision 1.000, recall 1.000; all 600: precision 1.000, recall 0.986."""
from __future__ import annotations
import os, threading
import numpy as np, cv2
from PIL import Image, ImageOps
from scipy.fft import dctn
from scipy.cluster.hierarchy import linkage, fcluster
from scipy.spatial.distance import squareform
from skimage.feature import hog

T = -1.4669                 # combined robust-z cut, re-tuned on the validation half after "check every pair under the cut" (configs/website_v2_params.json)
ORB_K = 8                    # RANSAC inliers needed to call two pictures the same (tuned on the validation half)
MAX_N = 6000                 # shortcut: whole n x n matrices in memory (~1.5 GB at 6000), upgrade to blocked/candidate-only distances for bigger folders
BIG = 1e6
PH_ABS = 6                   # pHash bits: standard near-duplicate limit (not tuned on any dataset)

def _features(path):
    with Image.open(path) as im:
        im = ImageOps.exif_transpose(im); rgb = np.asarray(im.convert("RGB"))
    g = cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY)
    d = dctn(cv2.resize(g.astype(np.float32), (32, 32), interpolation=cv2.INTER_AREA), norm="ortho")[:8, :8].ravel()
    hsv = cv2.calcHist([cv2.cvtColor(rgb, cv2.COLOR_RGB2HSV)], [0, 1, 2], None, [16, 4, 4], [0, 180, 0, 256, 0, 256]).ravel().astype(np.float32)
    h = hog(cv2.resize(g, (64, 64), interpolation=cv2.INTER_AREA), orientations=9, pixels_per_cell=(8, 8), cells_per_block=(2, 2), block_norm="L2-Hys").astype(np.float32)
    s = 320 / max(g.shape)
    go = cv2.resize(g, None, fx=s, fy=s, interpolation=cv2.INTER_AREA) if s < 1 else (cv2.resize(g, None, fx=min(s, 3), fy=min(s, 3), interpolation=cv2.INTER_CUBIC) if s > 1.5 else g)
    kp, des = cv2.ORB_create(nfeatures=500, fastThreshold=12).detectAndCompute(go, None)
    return {"phash": (d > np.median(d[1:])).astype(np.float32), "hsv": hsv / max(hsv.sum(), 1e-9), "hog": h / max(np.linalg.norm(h), 1e-9),
            "xy": np.float32([k.pt for k in kp]) if kp else np.zeros((0, 2), np.float32), "des": des if des is not None else np.zeros((0, 32), np.uint8)}

def _rz(d):
    u = d[np.triu_indices(len(d), 1)]; med = np.median(u); return (d - med) / (1.4826 * np.median(np.abs(u - med)) + 1e-12)

def _distance(F):
    """Combined distance = mean of robust-z (colour histogram, HOG shape, pHash). Returns (D, HOG cosine similarity, pHash distance 0-1)."""
    P = np.array([f["phash"] for f in F]); c = P.sum(1); ph = (c[:, None] + c[None, :] - 2 * P @ P.T) / 64.0     # pHash Hamming / 64
    H = np.array([f["hsv"] for f in F], np.float64); Hc = H - H.mean(1, keepdims=True); Hc /= np.linalg.norm(Hc, axis=1, keepdims=True) + 1e-12
    hsv = (_rz((1 - Hc @ Hc.T) / 2) + _rz(np.sqrt(np.clip(1 - np.sqrt(H) @ np.sqrt(H).T, 0, None)))) / 2
    G = np.array([f["hog"] for f in F]); hsim = G @ G.T
    D = (hsv + _rz(1 - hsim) + _rz(ph)) / 3; np.fill_diagonal(D, 0); return D, hsim, ph

_bf = cv2.BFMatcher(cv2.NORM_HAMMING)
def _inliers(a, b):
    if len(a["des"]) < 8 or len(b["des"]) < 8: return 0
    good = [m for m, s in (p for p in _bf.knnMatch(a["des"], b["des"], k=2) if len(p) == 2) if m.distance <= 64 and m.distance < 0.8 * s.distance]
    if len(good) < 6: return 0
    H, mask = cv2.findHomography(a["xy"][[m.queryIdx for m in good]], b["xy"][[m.trainIdx for m in good]], cv2.RANSAC, 5.0)
    return int(mask.sum()) if H is not None else 0

def modelfree_groups(records: list[dict], cancel: threading.Event | None = None, progress=lambda stage, done, total: None, note=lambda m: None, apart: bool = False) -> list[dict]:
    """records: {path, sha256, ...}. Returns [{stage, method, similarity, files}] like find_groups. Pictures it is not sure about stay unmatched."""
    chk = lambda: (_ for _ in ()).throw(InterruptedError()) if (cancel is not None and cancel.is_set()) else None
    by: dict[str, list[dict]] = {}
    for r in records: by.setdefault(r.get("sha256") or r["path"], []).append(r)
    items = [sorted(v, key=lambda f: f["path"]) for _, v in sorted(by.items())]      # identical files are compared once
    if len(items) > MAX_N:
        note(f"No AI mode handles up to {MAX_N} different pictures; this folder has {len(items)}. Only identical copies were grouped.")
        return [{"stage": "exact", "method": "exact", "similarity": 100.0, "files": g} for g in items if len(g) > 1]
    F, keep, out = [], [], []
    for i, g in enumerate(items):
        chk()
        try: F.append(_features(g[0]["path"])); keep.append(g)
        except Exception:                                                              # unreadable picture: only byte-identical copies are grouped
            if len(g) > 1: out.append({"stage": "exact", "method": "exact", "similarity": 100.0, "files": g})
        progress("feature", i + 1, len(items))
    n = len(keep)
    if n < 2: return out + [{"stage": "exact", "method": "exact", "similarity": 100.0, "files": g} for g in keep if len(g) > 1]
    D, hsim, ph = _distance(F)
    # The cut T is relative to this folder's typical pair; if one subject fills the folder, copies stop standing out. Near-identical pictures
    # (pHash within PH_ABS bits, the usual near-duplicate limit) therefore always pass the cut; they still need the ORB check below.
    D = np.where(ph <= PH_ABS / 64.0, np.minimum(D, T), D)
    # ORB-check EVERY pair under the cut (only those can share a group). A nearest-10 shortcut split big groups: unchecked pairs count as "no".
    # shortcut: thousands of near-identical frames give many pairs (about 2 ms each); upgrade to checking against a few anchors per group if that gets slow
    a, b = np.where(np.triu(D <= T, 1)); cand = list(zip(a.tolist(), b.tolist()))
    ok = np.zeros((n, n), bool)
    for k, (i, j) in enumerate(cand):
        if k % 200 == 0: chk(); progress("feature", k, len(cand))
        if apart and os.path.dirname(keep[i][0]["path"]) != os.path.dirname(keep[j][0]["path"]): continue
        ok[i, j] = ok[j, i] = _inliers(F[i], F[j]) >= ORB_K
    M = np.where(ok, D, BIG).astype(np.float64); lo = min(0.0, M[np.triu_indices(n, 1)].min()) - 1.0; M -= lo; np.fill_diagonal(M, 0)
    lab = fcluster(linkage(squareform(M, checks=False), "complete"), T - lo, "distance")       # every pair in a group must pass: no chaining
    for g in sorted(set(lab)):
        m = np.where(lab == g)[0]
        if len(m) < 2:
            if len(keep[m[0]]) > 1: out.append({"stage": "exact", "method": "exact", "similarity": 100.0, "files": keep[m[0]]})
            continue
        sim = float(np.mean([hsim[i, j] for x, i in enumerate(m) for j in m[x + 1:]])) * 100
        out.append({"stage": "feature", "method": "near", "similarity": round(sim, 1), "files": [f for i in m for f in keep[i]]})
    return out
