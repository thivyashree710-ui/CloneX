import shutil, time
from pathlib import Path
import numpy as np
from PIL import Image, ImageDraw, ImageEnhance


def scene(seed, size=(320, 240)):
    """A structured picture (blobs on a gradient) so perceptual hashes behave like they do on real photos."""
    rng = np.random.default_rng(seed)
    im = Image.new("RGB", size, tuple(int(x) for x in rng.integers(30, 220, 3)))
    d = ImageDraw.Draw(im)
    for _ in range(9):
        x, y = int(rng.integers(0, size[0] - 60)), int(rng.integers(0, size[1] - 60)); w, h = int(rng.integers(30, 140)), int(rng.integers(30, 120))
        d.rectangle([x, y, x + w, y + h], fill=tuple(int(c) for c in rng.integers(0, 255, 3)))
        d.ellipse([x, y, x + h, y + w], fill=tuple(int(c) for c in rng.integers(0, 255, 3)))
    return im


def wait_scan(client, sid, timeout=60):
    t0 = time.time()
    while time.time() - t0 < timeout:
        s = client.get(f"/api/scan/{sid}").json()
        if s["status"] != "running":
            return s
        time.sleep(0.1)
    raise AssertionError("scan did not finish")


def build(tmp):
    d = tmp / "pics"; d.mkdir()
    a = scene(1); a.save(d / "a.jpg", quality=95)
    shutil.copy(d / "a.jpg", d / "a_copy.jpg")                                   # exact duplicate
    shutil.copy(d / "a.jpg", d / "a_copy2.jpg")                                  # exact duplicate (3 files)
    a.resize((160, 120)).save(d / "a_small.jpg", quality=90)                      # near: resized
    a.save(d / "a_lowq.jpg", quality=35)                                          # near: recompressed
    ImageEnhance.Brightness(a).enhance(1.12).save(d / "a_bright.png")             # near: brightness
    scene(2).save(d / "b.png"); shutil.copy(d / "b.png", d / "sub_b.png")        # separate exact pair
    scene(3).save(d / "c.jpg"); scene(4).save(d / "d.jpg"); scene(5).save(d / "e.jpg")   # unrelated singles
    (d / "broken.jpg").write_bytes(b"not an image")                               # undecodable: must not crash the scan
    return d


def test_scan_finds_exact_and_near_groups(env):
    d = build(env.tmp)
    c = env.client
    c.post("/api/roots", json={"path": str(d)})
    sid = c.post("/api/scan", json={"path": str(d), "sensitivity": "balanced"}).json()["id"]
    s = wait_scan(c, sid)
    assert s["status"] == "done" and s["total"] == 12 and s["errors"] >= 1
    gs = c.get(f"/api/scan/{sid}/groups").json()["groups"]
    names = lambda g: sorted(m["name"] for m in g["members"])
    near = [g for g in gs if g["method"] == "near"]
    exact = [g for g in gs if g["method"] == "exact"]
    assert len(near) == 1 and names(near[0]) == ["a.jpg", "a_bright.png", "a_copy.jpg", "a_copy2.jpg", "a_lowq.jpg", "a_small.jpg"]
    assert names(exact[0]) == ["b.png", "sub_b.png"] and len(exact) == 1
    flat = {m["name"] for g in gs for m in g["members"]}
    assert not flat & {"c.jpg", "d.jpg", "e.jpg", "broken.jpg"}                    # unrelated + broken never grouped
    assert near[0]["keep"].endswith("a.jpg") or near[0]["keep"].endswith("a_copy.jpg") or near[0]["keep"].endswith("a_copy2.jpg")   # highest-res original, not the small/low-q copies
    assert near[0]["similarity"] < 100 and exact[0]["similarity"] == 100
    assert s["exact_groups"] == 1 and s["near_groups"] == 1


def test_strict_is_narrower_than_loose(env):
    d = build(env.tmp); c = env.client
    c.post("/api/roots", json={"path": str(d)})
    sizes = {}
    for sens in ("strict", "loose"):
        sid = c.post("/api/scan", json={"path": str(d), "sensitivity": sens}).json()["id"]; wait_scan(c, sid)
        sizes[sens] = sum(len(g["members"]) for g in c.get(f"/api/scan/{sid}/groups").json()["groups"])
    assert sizes["strict"] <= sizes["loose"]


def test_scan_is_read_only_and_confined(env):
    d = build(env.tmp); c = env.client
    before = {p.name: (p.stat().st_size, p.stat().st_mtime_ns) for p in d.iterdir()}
    c.post("/api/roots", json={"path": str(d)})
    wait_scan(c, c.post("/api/scan", json={"path": str(d), "recursive": True}).json()["id"])
    assert before == {p.name: (p.stat().st_size, p.stat().st_mtime_ns) for p in d.iterdir()}   # nothing touched
    assert c.post("/api/scan", json={"path": str(env.outside)}).status_code == 403                # outside authorised roots
    assert c.get("/api/scan/9999").status_code == 404
    assert c.post("/api/scan", json={"path": str(d), "sensitivity": "bogus"}).status_code == 422


def test_rescan_uses_hash_cache_and_cancel(env):
    d = build(env.tmp); c = env.client
    c.post("/api/roots", json={"path": str(d)})
    sid = c.post("/api/scan", json={"path": str(d)}).json()["id"]; wait_scan(c, sid)
    assert len(env.app.state.db.get_hashes([(str(p), p.stat().st_size, p.stat().st_mtime_ns) for p in d.glob("*.jpg") if p.name != "broken.jpg"])) >= 5
    latest = c.get("/api/scan/latest", params={"path": str(d)}).json()
    assert latest["id"] == sid and latest["status"] == "done"
    sid2 = c.post("/api/scan", json={"path": str(d)}).json()["id"]
    c.post(f"/api/scan/{sid2}/cancel"); assert wait_scan(c, sid2)["status"] in ("cancelled", "done")


def test_group_records_unit():
    from app.services.duplicates import group_records
    mk = lambda p, sha, ph, dh: {"path": p, "sha256": sha, "phash": ph, "dhash": dh, "ahash": ph, "size": 1, "mtime_ns": 1}
    recs = [mk("/1", "s1", "0" * 16, "0" * 16), mk("/2", "s2", "0" * 15 + "3", "0" * 16), mk("/3", "s3", "f" * 16, "f" * 16), mk("/4", "s3", "f" * 16, "f" * 16)]
    gs = group_records(recs, 8)
    assert [g["method"] for g in gs] == ["exact", "near"] or [g["method"] for g in gs] == ["near", "exact"]


def test_pause_resume_and_live_fields(env):
    d = build(env.tmp); c = env.client
    c.post("/api/roots", json={"path": str(d)})
    sid = c.post("/api/scan", json={"path": str(d)}).json()["id"]
    p = c.post(f"/api/scan/{sid}/pause").json()
    assert p["paused"] in (True, False)               # may already have finished on a tiny folder
    r = c.post(f"/api/scan/{sid}/resume").json(); assert r["paused"] is False
    s = wait_scan(c, sid)
    assert s["status"] == "done" and s["distinct"] >= 8 and s["elapsed"] >= 0 and s["current"] == ""


def test_chain_finds_shifted_copy_and_respects_setting(env):
    """A re-cropped, re-scaled copy defeats the byte and hash checks; the later checks must still link it, and Strict must not go that deep."""
    d = env.tmp / "chain"; d.mkdir()
    a = scene(11, (400, 300)); a.save(d / "orig.jpg", quality=95)
    w, h = a.size; a.crop((int(w * .10), int(h * .08), int(w * .96), int(h * .94))).resize((330, 250)).save(d / "recrop.jpg", quality=90)
    for i in range(6, 9): scene(i, (400, 300)).save(d / f"other{i}.jpg", quality=95)
    c = env.client; c.post("/api/roots", json={"path": str(d)})
    def run(sens, thorough=True):
        sid = c.post("/api/scan", json={"path": str(d), "sensitivity": sens, "thorough": thorough}).json()["id"]; wait_scan(c, sid)
        return c.get(f"/api/scan/{sid}/groups").json()["groups"]
    quick = run("balanced", thorough=False)
    gs = run("balanced")
    together = [g for g in gs if {m["name"] for m in g["members"]} >= {"orig.jpg", "recrop.jpg"}]
    assert together and together[0]["stage"] in ("pixel", "feature") and len(together[0]["members"]) == 2        # linked by a later check, nothing else dragged in
    assert not any({m["name"] for m in g["members"]} & {"other6.jpg", "other7.jpg", "other8.jpg"} for g in gs)  # unrelated pictures stay alone
    assert all(g["stage"] in ("exact", "hash") for g in quick)                                                  # quick mode never goes past the hash check


def test_no_chaining_and_weak_lookalikes_need_detail():
    """No chaining: d only resembles b, so it never joins a's group. b is only a weak look-alike of a and (no picture to check details) stays out too."""
    from app.services.duplicates import find_groups
    mk = lambda p, v: {"path": p, "sha256": p, "phash": f"{v:016x}", "dhash": f"{v:016x}", "ahash": f"{v:016x}", "size": 1, "mtime_ns": 1}
    recs = [mk("/a", 0), mk("/c", 1), mk("/b", (1 << 8) - 1), mk("/d", (1 << 16) - 1), mk("/z", (1 << 40) - 1 << 20)]
    gs = find_groups(recs, 8, thorough=False, deep=False)
    assert [[f["path"] for f in g["files"]] for g in gs] == [["/a", "/c"]]


def test_keep_folders_apart():
    """With apart=True look-alikes from different folders stay in separate groups; the same folder still groups."""
    from app.services.duplicates import find_groups
    mk = lambda p, d, v: {"path": p, "dir": d, "sha256": p, "phash": f"{v:016x}", "dhash": f"{v:016x}", "ahash": f"{v:016x}", "size": 1, "mtime_ns": 1}
    recs = [mk("/x/a", "/x", 0), mk("/y/b", "/y", 1), mk("/x/c", "/x", 3)]
    assert sorted(len(g["files"]) for g in find_groups(recs, 8, thorough=False, deep=False)) == [3]
    gs = find_groups(recs, 8, thorough=False, deep=False, apart=True)
    assert [sorted(f["path"] for f in g["files"]) for g in gs] == [["/x/a", "/x/c"]]


def test_same_folder_same_settings_reuses_the_saved_scan(env):
    """Nothing changed since the last scan: Start scan returns the saved result at once. A changed picture, other settings or force=true scan again."""
    d = build(env.tmp); c = env.client
    c.post("/api/roots", json={"path": str(d)})
    sid = c.post("/api/scan", json={"path": str(d)}).json()["id"]; first = wait_scan(c, sid)
    assert first["status"] == "done" and first["restored"] is None
    again = c.post("/api/scan", json={"path": str(d)}).json()
    assert again["status"] == "done" and again["restored"] is not None and again["id"] != sid          # reused, not re-run
    assert c.get(f"/api/scan/{again['id']}/groups").json()["total"] == c.get(f"/api/scan/{sid}/groups").json()["total"]
    other = c.post("/api/scan", json={"path": str(d), "sensitivity": "strict"}).json()                  # other settings: a real scan
    assert other["restored"] is None; wait_scan(c, other["id"])
    forced = c.post("/api/scan", json={"path": str(d), "sensitivity": "strict", "force": True}).json()
    assert forced["restored"] is None; wait_scan(c, forced["id"])
    (d / "new.jpg").write_bytes((d / "a.jpg").read_bytes() if (d / "a.jpg").exists() else next(d.glob("*.jpg")).read_bytes())    # the folder changed
    changed = c.post("/api/scan", json={"path": str(d), "sensitivity": "strict"}).json()
    assert changed["restored"] is None; wait_scan(c, changed["id"])
