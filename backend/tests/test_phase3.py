import hashlib
from tests.conftest import make_image


def authorise(env, *folders):
    for f in folders:
        assert env.client.post("/api/roots", json={"path": str(f)}).status_code == 200


def sha(p): return hashlib.sha256(p.read_bytes()).hexdigest()


def test_move_changes_the_real_folders_and_can_be_undone(env):
    authorise(env, env.lib)
    src, dest = env.lib / "a.jpg", env.lib / "cars"
    before = sha(src)
    r = env.client.post("/api/files/move", json={"paths": [str(src)], "dest": str(dest)}).json()
    assert [m["to"] for m in r["moved"]] == [str(dest / "a.jpg")]
    assert not src.exists() and sha(dest / "a.jpg") == before
    u = env.client.post(f"/api/ops/{r['id']}/undo").json()
    assert u == {"restored": 1, "failed": []} and src.exists() and not (dest / "a.jpg").exists() and sha(src) == before
    assert env.client.post(f"/api/ops/{r['id']}/undo").status_code == 409      # cannot undo twice


def test_move_never_overwrites_and_can_create_a_folder(env):
    authorise(env, env.lib)
    make_image(env.lib / "cars" / "a.jpg", seed=42)
    keep = sha(env.lib / "cars" / "a.jpg")
    r = env.client.post("/api/files/move", json={"paths": [str(env.lib / "a.jpg")], "dest": str(env.lib / "cars")}).json()
    assert r["moved"][0]["renamed"] and r["moved"][0]["to"].endswith("a (1).jpg")
    assert sha(env.lib / "cars" / "a.jpg") == keep                                # the file already there is untouched
    r2 = env.client.post("/api/files/move", json={"paths": [str(env.lib / "b.png")], "dest": str(env.lib), "new_folder": "sorted"}).json()
    assert (env.lib / "sorted" / "b.png").is_file()
    assert env.client.post("/api/files/move", json={"paths": [str(env.lib / "img2.webp")], "dest": str(env.lib), "new_folder": "../x"}).status_code == 400


def test_move_is_confined_to_authorised_folders_and_pictures(env):
    authorise(env, env.lib)
    assert env.client.post("/api/files/move", json={"paths": [str(env.lib / "a.jpg")], "dest": str(env.outside)}).status_code == 403
    r = env.client.post("/api/files/move", json={"paths": [str(env.outside / "secret.jpg"), str(env.lib / "notes.txt"), str(env.lib / "cars" / "c1.jpg")], "dest": str(env.lib / "trucks")}).json()
    assert len(r["moved"]) == 1 and len(r["skipped"]) == 2
    assert (env.outside / "secret.jpg").exists() and (env.lib / "notes.txt").exists()
    r3 = env.client.post("/api/files/move", json={"paths": [str(env.lib / "trucks" / "c1.jpg")], "dest": str(env.lib / "trucks")}).json()
    assert r3["moved"] == [] and r3["skipped"][0]["reason"] == "already in that folder"


def test_move_keeps_cached_fingerprints(env):
    authorise(env, env.lib)
    env.app.state.db.put_hashes([{"path": str(env.lib / "a.jpg"), "size": 1, "mtime_ns": 1, "sha256": "x", "phash": "0", "dhash": "0", "ahash": "0", "sig": None, "hist": None}])
    env.client.post("/api/files/move", json={"paths": [str(env.lib / "a.jpg")], "dest": str(env.lib / "cars")})
    with env.app.state.db.connect() as c:
        assert [r[0] for r in c.execute("SELECT path FROM image_hashes")] == [str(env.lib / "cars" / "a.jpg")]


def test_copy_keeps_the_original_and_undo_removes_only_the_copy(env, monkeypatch, tmp_path):
    monkeypatch.setenv("XDG_DATA_HOME", str(tmp_path / "share"))
    authorise(env, env.lib)
    r = env.client.post("/api/files/move", json={"paths": [str(env.lib / "a.jpg")], "dest": str(env.lib / "cars"), "mode": "copy"}).json()
    assert (env.lib / "a.jpg").exists() and sha(env.lib / "a.jpg") == sha(env.lib / "cars" / "a.jpg") and r["kind"] == "copy"
    assert env.client.post(f"/api/ops/{r['id']}/undo").json()["restored"] == 1
    assert (env.lib / "a.jpg").exists() and not (env.lib / "cars" / "a.jpg").exists()


def test_label_files_travel_with_their_pictures(env):
    authorise(env, env.lib)
    (env.lib / "a.txt").write_text("0 0.5 0.5 0.2 0.2")
    r = env.client.post("/api/files/move", json={"paths": [str(env.lib / "a.jpg")], "dest": str(env.lib / "cars")}).json()
    assert r["labels"] == 1 and (env.lib / "cars" / "a.txt").read_text().startswith("0 0.5") and not (env.lib / "a.txt").exists()
    env.client.post(f"/api/ops/{r['id']}/undo")
    assert (env.lib / "a.txt").exists() and (env.lib / "a.jpg").exists()
    (env.lib / "images").mkdir(); (env.lib / "labels").mkdir(); (env.lib / "images2").mkdir()
    make = lambda p, s: __import__("tests.conftest", fromlist=["x"]).make_image(p, seed=s)
    make(env.lib / "images" / "z.jpg", 77); (env.lib / "labels" / "z.txt").write_text("1 0 0 1 1")
    (env.lib / "dst" / "images").mkdir(parents=True); (env.lib / "dst" / "labels").mkdir()
    r2 = env.client.post("/api/files/move", json={"paths": [str(env.lib / "images" / "z.jpg")], "dest": str(env.lib / "dst" / "images")}).json()
    assert (env.lib / "dst" / "labels" / "z.txt").exists() and r2["labels"] == 1
    r3 = env.client.post("/api/files/move", json={"paths": [str(env.lib / "dst" / "images" / "z.jpg")], "dest": str(env.lib / "cars"), "with_labels": False}).json()
    assert r3["labels"] == 0 and (env.lib / "dst" / "labels" / "z.txt").exists()


def test_delete_goes_to_the_trash_and_can_be_restored(env, monkeypatch, tmp_path):
    share = tmp_path / "share"; monkeypatch.setenv("XDG_DATA_HOME", str(share))
    authorise(env, env.lib)
    before = sha(env.lib / "a.jpg")
    r = env.client.post("/api/files/delete", json={"paths": [str(env.lib / "a.jpg"), str(env.outside / "secret.jpg")]}).json()
    assert len(r["moved"]) == 1 and len(r["skipped"]) == 1 and (env.outside / "secret.jpg").exists()
    assert not (env.lib / "a.jpg").exists()
    trashed = list((share / "Trash" / "files").iterdir()); info = list((share / "Trash" / "info").iterdir())
    assert len(trashed) == 1 and sha(trashed[0]) == before and info[0].read_text().startswith("[Trash Info]\nPath=")
    assert env.client.post(f"/api/ops/{r['id']}/undo").json()["restored"] == 1
    assert sha(env.lib / "a.jpg") == before and not list((share / "Trash" / "files").iterdir()) and not list((share / "Trash" / "info").iterdir())


def test_rename_refuses_clashes_and_keeps_the_type(env):
    authorise(env, env.lib)
    (env.lib / "a.txt").write_text("0 0 0 1 1")
    r = env.client.post("/api/files/rename", json={"path": str(env.lib / "a.jpg"), "new_name": "tractor"}).json()
    assert (env.lib / "tractor.jpg").exists() and (env.lib / "tractor.txt").exists() and not (env.lib / "a.jpg").exists()
    assert env.client.post("/api/files/rename", json={"path": str(env.lib / "tractor.jpg"), "new_name": "broken.jpg"}).status_code == 409
    assert env.client.post("/api/files/rename", json={"path": str(env.lib / "tractor.jpg"), "new_name": "../x"}).status_code == 400
    env.client.post(f"/api/ops/{r['id']}/undo")
    assert (env.lib / "a.jpg").exists() and (env.lib / "a.txt").exists()


def test_make_folder(env):
    authorise(env, env.lib)
    c = env.client
    r = c.post("/api/files/mkdir", json={"parent": str(env.lib), "name": "fresh"})
    assert r.status_code == 200 and (env.lib / "fresh").is_dir()
    assert c.post("/api/files/mkdir", json={"parent": str(env.lib), "name": "fresh"}).status_code == 409      # never replaces
    assert c.post("/api/files/mkdir", json={"parent": str(env.lib), "name": "a/b"}).status_code == 400         # no slashes
    assert c.post("/api/files/mkdir", json={"parent": str(env.lib), "name": ".."}).status_code == 400
    assert c.post("/api/files/mkdir", json={"parent": str(env.lib.parent), "name": "outside"}).status_code in (403, 404)


def test_saved_session_and_places(env):
    c = env.client
    authorise(env, env.lib)
    r = c.put("/api/work", json={"path": str(env.lib), "data": {"done": [1, 2], "sig": 5.5}})
    assert r.status_code == 200
    g = c.get("/api/work", params={"path": str(env.lib)}); assert g.status_code == 200, g.text
    assert g.json()["data"] == {"done": [1, 2], "sig": 5.5}
    assert c.put("/api/work", json={"path": "/etc", "data": {}}).status_code == 403
    p = c.get("/api/fs/places").json()
    assert p["can_add"] is True and any(x["name"] == "Home" for x in p["places"]) and str(env.lib) in p["library"]


def test_network_path_text():
    from app.services import filesystem as fsx
    assert fsx.resolve_network_path("/home/me/pics") is None
    try:
        fsx.resolve_network_path("\\\\10.9.9.9\\nothing\\x")
        raise AssertionError("should not be connected")
    except FileNotFoundError as e:
        assert "10.9.9.9" in str(e) and "Files app" in str(e)
    try:
        fsx.resolve_network_path("smb://10.9.9.9/nothing")
    except FileNotFoundError as e:
        assert "nothing" in str(e)


def test_export_names_files_old_name_plus_class_and_never_overwrites(env):
    authorise(env, env.lib)
    out = env.lib / "export_out"; out.mkdir()
    src = env.lib / "a.jpg"; before = sha(src)
    r = env.client.post("/api/files/move", json={"paths": [str(src)], "dest": str(out), "new_folder": "bus", "mode": "copy", "name_suffix": "bus"}).json()
    assert [m["to"] for m in r["moved"]] == [str(out / "bus" / "a_bus.jpg")]
    assert src.exists() and sha(out / "bus" / "a_bus.jpg") == before                      # copy: the original stays
    r2 = env.client.post("/api/files/move", json={"paths": [str(src)], "dest": str(out), "new_folder": "bus", "mode": "copy", "name_suffix": "bus"}).json()
    assert r2["moved"][0]["to"].endswith("a_bus (1).jpg") and (out / "bus" / "a_bus.jpg").is_file()      # a clash gets a number
    assert env.client.post("/api/files/move", json={"paths": [str(src)], "dest": str(out), "new_folder": "bus", "mode": "copy", "name_suffix": "../x"}).json()["skipped"]   # a bad class name is refused, not used
    u = env.client.post(f"/api/ops/{r['id']}/undo").json()
    assert u["restored"] == 1 and not (out / "bus" / "a_bus.jpg").exists()               # Undo takes the export copy away


def test_export_labels_csv_and_zip(env):
    authorise(env, env.lib)
    out = env.lib / "export_out2"; out.mkdir()
    rows = [{"file": "bus/a_bus.jpg", "class": "bus", "original": str(env.lib / "a.jpg")}]
    c = env.client.post("/api/export/labels", json={"dest": str(out), "rows": rows}).json()
    assert c["rows"] == 1 and (out / "labels.csv").read_text(encoding="utf-8").splitlines()[1] == f"bus/a_bus.jpg,bus,{env.lib / 'a.jpg'}"
    assert env.client.post("/api/export/labels", json={"dest": str(env.outside), "rows": rows}).status_code == 403       # only inside authorised folders
    c2 = env.client.post("/api/export/labels", json={"dest": str(out), "rows": rows}).json()
    assert c2["path"].endswith("labels (1).csv") and (out / "labels.csv").is_file()                                       # never overwrites
    z = env.client.post("/api/export/zip", json={"groups": [{"name": "bus", "paths": [str(env.lib / "a.jpg"), str(env.outside / "secret.jpg")]}, {"name": "car", "paths": [str(env.lib / "b.png")]}]}).json()
    assert z["files"] == 2 and z["skipped"] == 1                                                                           # the picture outside is left out
    import io, zipfile
    got = env.client.get(f"/api/export/zip/{z['id']}")
    assert got.status_code == 200
    names = sorted(zipfile.ZipFile(io.BytesIO(got.content)).namelist())
    assert names == ["bus_grouped/a_bus_grouped.jpg", "car_grouped/b_car_grouped.png", "labels.csv"]
    assert env.client.get(f"/api/export/zip/{z['id']}").status_code == 404                                                  # one download, then it is gone
    assert env.client.get("/api/export/zip/../../etc").status_code in (400, 404)
    assert env.client.post("/api/export/zip", json={"groups": [{"name": "../x", "paths": [str(env.lib / "a.jpg")]}]}).status_code == 400
