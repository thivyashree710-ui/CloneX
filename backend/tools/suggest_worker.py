"""Class suggestion worker (runs in the vehicle_grouping Python, which has transformers + torch).

Same method as the vehicle-video-dataset-generator skill's `reference_knn` backend: compare a picture with YOUR labelled
reference crops (folder name = class) using DINOv2 features, then let the nearest neighbours vote (class-balanced).
For a group, the votes of its pictures are averaged. It only SUGGESTS: nothing is ever labelled by this program.
Talks JSON lines: stdin {"id":1,"paths":[...]}  ->  stdout {"id":1,"class":..,"conf":..,"second":..,"n":..}
"""
import json, os, sys
from pathlib import Path
os.environ.setdefault("HF_HUB_OFFLINE", "1")          # never download anything
try: os.nice(10)                                       # low priority: suggestions run in the background and must not slow your other programs
except OSError: pass
import numpy as np, torch
from PIL import Image

VG = Path(os.environ.get("DIF_VG_DIR", "/home/cosai/vehicle_grouping"))
sys.path.insert(0, str(VG / "src"))
from vgroup.features.dinov2 import Embedder           # noqa: E402

K, TEMP = 10, 10.0
LEARNED = Path(os.environ.get("DIF_LEARNED_DIR", Path(__file__).resolve().parents[2] / "data" / "learned")) / "learned.npz"
CLOSE = 0.85       # likeness needed to take a correction: on the labelled reference pictures, pairs this alike share a class 98% of the time

def rebuild():
    """Your corrections are matched on their own (see vote): only pictures VERY close to a corrected one take its class. They never join the neighbour
    vote, because pictures from one camera all look somewhat alike and a few corrections would then drag the whole camera into one class."""
    global own_emb, own_lab
    own = list(learned.values())
    own_lab = [c for c, _ in own]; own_emb = np.stack([e for _, e in own]).astype(np.float32) if own else None

def say(o): sys.stdout.write(json.dumps(o) + "\n"); sys.stdout.flush()

try:
    torch.set_num_threads(int(os.environ.get("DIF_SUGGEST_THREADS", "3")))
    P, E = [], []
    for c in sorted((VG / os.environ.get("DIF_VG_EMB", "data/embeddings/full_base")).glob("chunk_*.npz")):
        z = np.load(c, allow_pickle=False); P += z["paths"].tolist(); E.append(z["emb"])
    base = np.concatenate(E).astype(np.float32)
    base_lab = [Path(p).parent.name for p in P]
    learned = {}                                       # your corrections: picture path -> (class, features). Kept apart from your reference set.
    if LEARNED.is_file():
        z = np.load(LEARNED, allow_pickle=False); learned = {p: (c, e) for p, c, e in zip(z["paths"].tolist(), z["labels"].tolist(), z["emb"])}
    emb = Embedder("facebook/dinov2-base", device="cpu", pool="cls", mode="pad", fp16=False)
    ref = base
    lab = np.array(base_lab); classes = sorted(set(base_lab)); ci = {c: i for i, c in enumerate(classes)}
    li = np.array([ci[x] for x in lab]); freq = np.array([(lab == c).sum() for c in classes], np.float32)
    emb_cache = {}                                     # path -> (mtime_ns, embedding) so re-scans after corrections skip DINOv2
    rebuild()
except Exception as e:                                 # tell the server why, then stop
    say({"error": f"{type(e).__name__}: {e}"[:300]}); sys.exit(1)
say({"ready": True, "refs": int(len(ref)), "classes": classes})

def vote(sims):                                        # sims: (n_pics, n_ref) -> class probabilities per picture
    out = np.zeros((len(sims), len(classes)), np.float32)
    for n, row in enumerate(sims):
        for j in np.argpartition(-row, K)[:K]:
            out[n, li[j]] += np.exp(TEMP * row[j]) / np.sqrt(freq[li[j]])
    return out / out.sum(1, keepdims=True)

def answers(x):                                        # features -> one answer per picture; a close correction of yours wins over the vote
    out = []
    mine = x @ own_emb.T if own_emb is not None else None
    for n, row in enumerate(vote(x @ ref.T)):
        o = np.argsort(-row)
        a = {"class": classes[o[0]], "conf": round(float(row[o[0]]), 3), "second": classes[o[1]] if len(o) > 1 else "", "second_conf": round(float(row[o[1]]), 3) if len(o) > 1 else 0.0}
        if mine is not None and mine[n].max() >= CLOSE:
            a = {"class": own_lab[int(mine[n].argmax())], "conf": round(float(min(1.0, mine[n].max())), 3), "second": "", "second_conf": 0.0}
        out.append(a)
    return out

for line in sys.stdin:
    try:
        req = json.loads(line)
        if req.get("learn"):                           # remember what you said these pictures are
            ims, keys = [], []
            for p in req["paths"]:
                try:
                    with Image.open(p) as im: ims.append(im.convert("RGB")); keys.append(p)
                except Exception: pass
            for i in range(0, len(ims), 16):
                for p, e in zip(keys[i:i + 16], emb.embed_pil(ims[i:i + 16])): learned[p] = (req["class"], e.astype(np.float32))
            if keys:
                LEARNED.parent.mkdir(parents=True, exist_ok=True); tmp = LEARNED.with_suffix(".tmp.npz")
                np.savez(tmp, paths=np.array(list(learned)), labels=np.array([c for c, _ in learned.values()]), emb=np.stack([e for _, e in learned.values()]))
                os.replace(tmp, LEARNED); rebuild()
            say({"id": req["id"], "learned": len(keys), "total": len(learned)}); continue
        if req.get("each"):                            # one answer per picture (for the "By vehicle type" scan); None where a picture cannot be read
            out = [None] * len(req["paths"])
            ims, idx, mtimes = [], [], []
            cached_vecs, cached_idx = [], []
            for k, p in enumerate(req["paths"]):
                try:
                    mt = os.stat(p).st_mtime_ns
                except OSError:
                    continue
                hit = emb_cache.get(p)
                if hit is not None and hit[0] == mt:
                    cached_vecs.append(hit[1]); cached_idx.append(k)
                else:
                    try:
                        with Image.open(p) as im: ims.append(im.convert("RGB")); idx.append(k); mtimes.append(mt)
                    except Exception: pass
            if cached_vecs:
                for k, a in zip(cached_idx, answers(np.stack(cached_vecs))): out[k] = a
            if ims:
                vecs = emb.embed_pil(ims)
                if len(emb_cache) > 50000: emb_cache.clear()
                for k, mt, v, a in zip(idx, mtimes, vecs, answers(vecs)):
                    emb_cache[req["paths"][k]] = (mt, v.astype(np.float32)); out[k] = a
            say({"id": req["id"], "each": out}); continue
        ims = []
        for p in req["paths"]:
            try:
                with Image.open(p) as im: ims.append(im.convert("RGB"))
            except Exception: pass
        if not ims: say({"id": req["id"], "error": "no readable pictures"}); continue
        x = emb.embed_pil(ims)
        got = [a for a in answers(x) if not a["second"]]                       # pictures decided by your corrections
        if len(got) * 2 > len(ims):
            top = max({a["class"] for a in got}, key=lambda c: sum(a["class"] == c for a in got))
            say({"id": req["id"], "class": top, "conf": round(sum(a["class"] == top for a in got) / len(ims), 3), "second": "", "second_conf": 0.0, "n": len(ims)}); continue
        prob = vote(x @ ref.T).mean(0)
        o = np.argsort(-prob)
        say({"id": req["id"], "class": classes[o[0]], "conf": round(float(prob[o[0]]), 3),
             "second": classes[o[1]] if len(o) > 1 else "", "second_conf": round(float(prob[o[1]]), 3) if len(o) > 1 else 0.0, "n": len(ims)})
    except Exception as e:
        say({"id": (locals().get("req") or {}).get("id"), "error": f"{type(e).__name__}: {e}"[:200]})
