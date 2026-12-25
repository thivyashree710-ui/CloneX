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
def say(o): sys.stdout.write(json.dumps(o) + "\n"); sys.stdout.flush()

try:
    torch.set_num_threads(int(os.environ.get("DIF_SUGGEST_THREADS", "3")))
    P, E = [], []
    for c in sorted((VG / os.environ.get("DIF_VG_EMB", "data/embeddings/full_base")).glob("chunk_*.npz")):
        z = np.load(c, allow_pickle=False); P += z["paths"].tolist(); E.append(z["emb"])
    ref = np.concatenate(E).astype(np.float32)
    lab = np.array([Path(p).parent.name for p in P])
    classes = sorted(set(lab)); ci = {c: i for i, c in enumerate(classes)}
    li = np.array([ci[x] for x in lab]); freq = np.array([(lab == c).sum() for c in classes], np.float32)
    emb = Embedder("facebook/dinov2-base", device="cpu", pool="cls", mode="pad", fp16=False)
except Exception as e:                                 # tell the server why, then stop
    say({"error": f"{type(e).__name__}: {e}"[:300]}); sys.exit(1)
say({"ready": True, "refs": int(len(ref)), "classes": classes})

def vote(sims):                                        # sims: (n_pics, n_ref) -> class probabilities per picture
    out = np.zeros((len(sims), len(classes)), np.float32)
    for n, row in enumerate(sims):
        for j in np.argpartition(-row, K)[:K]:
            out[n, li[j]] += np.exp(TEMP * row[j]) / np.sqrt(freq[li[j]])
    return out / out.sum(1, keepdims=True)

for line in sys.stdin:
    try:
        req = json.loads(line)
        if req.get("each"):                            # one answer per picture (for the "By vehicle type" scan); None where a picture cannot be read
            ims, idx = [], []
            for k, p in enumerate(req["paths"]):
                try:
                    with Image.open(p) as im: ims.append(im.convert("RGB")); idx.append(k)
                except Exception: pass
            out = [None] * len(req["paths"])
            if ims:
                prob = vote(emb.embed_pil(ims) @ ref.T)
                for k, row in zip(idx, prob):
                    o = np.argsort(-row)
                    out[k] = {"class": classes[o[0]], "conf": round(float(row[o[0]]), 3), "second": classes[o[1]] if len(o) > 1 else "", "second_conf": round(float(row[o[1]]), 3) if len(o) > 1 else 0.0}
            say({"id": req["id"], "each": out}); continue
        ims = []
        for p in req["paths"]:
            try:
                with Image.open(p) as im: ims.append(im.convert("RGB"))
            except Exception: pass
        if not ims: say({"id": req["id"], "error": "no readable pictures"}); continue
        prob = vote(emb.embed_pil(ims) @ ref.T).mean(0)
        o = np.argsort(-prob)
        say({"id": req["id"], "class": classes[o[0]], "conf": round(float(prob[o[0]]), 3),
             "second": classes[o[1]] if len(o) > 1 else "", "second_conf": round(float(prob[o[1]]), 3) if len(o) > 1 else 0.0, "n": len(ims)})
    except Exception as e:
        say({"id": (locals().get("req") or {}).get("id"), "error": f"{type(e).__name__}: {e}"[:200]})
