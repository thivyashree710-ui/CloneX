"""Find Similar Vehicles: for pictures that matched nothing, list their closest vehicle look-alikes anywhere in the folder (also inside groups)
so a person can approve or reject each pair. It never groups anything by itself and never changes a picture."""
from __future__ import annotations
import os, threading
import numpy as np
from . import duplicates as dup
from .reid import ReID

TOP_K = 5            # closest Re-ID neighbours kept per picture
MIN_REID = 0.65      # below this Re-ID score a pair is not shown at all
SAME_REID = 0.85     # Re-ID + colour alone (colour pictures only) is enough for "same vehicle candidate"
SAME_COLOUR = 0.80


def _hs(b): return None if b is None else np.frombuffer(b, np.float16).astype(np.float32).reshape(4, 4, 4).sum(2)   # hue x saturation, brightness ignored


TWO_WHEELER = {"two_Wheeler", "cycle"}   # vehicle types that get their own, stricter rule
TW_SAME_REID, TW_SHOW_REID, TW_MIN_CONF = 0.75, 0.80, 0.50   # two-wheelers: proof needed for "same", and a higher Re-ID score just to be listed


def _kinds(db, suggester, paths: list[str]) -> dict[str, str]:
    """"two" (two-wheeler), "big" (any other type) or "?" (type unknown) per picture, from the same vehicle-type check the By vehicle type scan uses. Answers are cached."""
    out = {p: "?" for p in paths}
    if suggester is None or not suggester.available or not paths: return out
    ver = "dinov2-base|" + str(getattr(suggester, "ref_name", "full_base"))
    rows = []
    for p in paths:
        try: s = os.stat(p); rows.append((p, s.st_size, s.st_mtime_ns))
        except OSError: pass
    have = db.get_classes(rows, ver); todo = [r for r in rows if r[0] not in have]
    for k in range(0, len(todo), 32):
        chunk = todo[k:k + 32]; res = suggester.classify([r[0] for r in chunk])
        if not isinstance(res, dict) or res.get("error") or "each" not in res: break      # no type answer: those pictures keep the big-vehicle rule
        save = []
        for r, o in zip(chunk, res["each"]):
            if o: have[r[0]] = o; save.append((r[0], r[1], r[2], ver, o["class"], o["conf"], o["second"], o["second_conf"]))
        db.put_classes(save)
    for p, o in have.items(): out[p] = "two" if o["class"] in TWO_WHEELER and o["conf"] >= TW_MIN_CONF else "big" if o["conf"] >= TW_MIN_CONF else "?"
    return out


def find_similar(db, queries: list[str], pool: list[str], tick=lambda done, total: None, cancel: threading.Event | None = None, suggester=None) -> list[dict]:
    """Pairs (query picture, look-alike in pool) with Re-ID score, colour overlap, line-up evidence and a category: exact / same / uncertain."""
    paths = list(dict.fromkeys([*pool, *queries])); n = len(paths)
    stat = {}
    for p in paths:
        try: s = os.stat(p); stat[p] = (p, s.st_size, s.st_mtime_ns)
        except OSError: pass
    paths = [p for p in paths if p in stat]
    rows = db.get_hashes([stat[p] for p in paths])
    miss = [p for p in paths if rows.get(p, {}).get("reid") is None]
    total = len(miss) + len(queries); done = 0
    vec: dict[str, np.ndarray] = {p: np.frombuffer(rows[p]["reid"], np.float32) for p in paths if rows.get(p, {}).get("reid") is not None}
    if miss:
        err = ReID.available()
        if err: raise RuntimeError(err)
        def t(k):
            nonlocal done; done += k; tick(done, total)
        got = ReID.embed(miss, cancel, t)
        vec.update(got)
        try: db.put_embeddings([(p, v.astype(np.float32).tobytes()) for p, v in got.items() if p in rows], "reid")   # cached: never recomputed for an unchanged picture
        except Exception: pass
    ids = [p for p in paths if p in vec]; pos = {p: i for i, p in enumerate(ids)}
    M = np.stack([vec[p] for p in ids]) if ids else np.zeros((0, 512), np.float32)
    try: sift = dup._Sift()
    except ImportError: sift = None
    out: dict[tuple[str, str], dict] = {}
    for q in queries:
        if cancel is not None and cancel.is_set(): raise InterruptedError()
        if q not in pos: done += 1; tick(done, total); continue
        s = M @ M[pos[q]]; s[pos[q]] = -1
        for j in np.argsort(-s)[:TOP_K]:
            r = float(s[j]); c = ids[int(j)]
            if r < MIN_REID: break
            key = (q, c) if q < c else (c, q)
            if key in out: continue
            hq, hc = _hs(rows[q].get("hist")), _hs(rows[c].get("hist"))
            col = float(np.minimum(hq, hc).sum()) if hq is not None and hc is not None else 0.0
            grey = any(h is not None and float(h[:, 0].sum()) > dup.GREY_SHARE for h in (hq, hc))
            inl, ncc = sift.detail(q, c) if sift else (0, 0.0)
            lined = inl >= dup.DETAIL_INL and (ncc >= dup.DETAIL_NCC or (inl >= dup.DETAIL_MANY and ncc >= dup.DETAIL_MANY_NCC))
            if rows[q].get("sha256") and rows[q].get("sha256") == rows[c].get("sha256"): cat = "exact"
            elif lined or (not grey and r >= SAME_REID and col >= SAME_COLOUR): cat = "same"      # white / black / grey vehicles have no colour to go on: they need the detail line-up
            else: cat = "uncertain"
            out[key] = {"a": q, "b": c, "reid": round(r, 3), "colour": round(col, 3), "inliers": int(inl), "lineup": round(float(ncc), 3), "category": cat, "lined": bool(lined)}
        done += 1; tick(done, total)
    if sift: sift.forget()
    kind = _kinds(db, suggester, sorted({p for x in out.values() for p in (x["a"], x["b"])}))
    for key in list(out):
        x = out[key]; two = "two" in (kind[x["a"]], kind[x["b"]])
        x["kind"] = "two-wheeler" if two else "large"
        if not two: continue
        if x["category"] == "same" and not (x["lined"] and x["reid"] >= TW_SAME_REID): x["category"] = "uncertain"      # a two-wheeler is never "same" on Re-ID and colour alone
        if x["category"] == "uncertain" and x["reid"] < TW_SHOW_REID: del out[key]
    for x in out.values(): x.pop("lined", None)
    order = {"exact": 0, "same": 1, "uncertain": 2}
    return sorted(out.values(), key=lambda x: (order[x["category"]], -x["reid"]))
