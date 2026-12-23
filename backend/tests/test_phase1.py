import os
from pathlib import Path
from fastapi.testclient import TestClient
from PIL import Image
from .conftest import make_image, TOKEN


def authorise(env, path=None):
    r = env.client.post("/api/roots", json={"path": str(path or env.lib)})
    assert r.status_code == 200, r.text
    return r.json()


# ---------------------------------------------------------------- authentication
def test_requires_token(env):
    bare = TestClient(env.app, base_url="http://127.0.0.1:8765")
    assert bare.get("/api/session").status_code == 401
    bare.headers["x-dif-token"] = "wrong"
    assert bare.get("/api/session").status_code == 401


def test_auth_endpoint_sets_cookie(env):
    bare = TestClient(env.app, base_url="http://127.0.0.1:8765", follow_redirects=False)
    assert bare.get("/auth?token=nope").status_code == 401
    r = bare.get(f"/auth?token={TOKEN}")
    assert r.status_code == 303 and "dif_session" in r.headers["set-cookie"]
    assert "httponly" in r.headers["set-cookie"].lower() and "samesite=strict" in r.headers["set-cookie"].lower()


def test_bad_host_header_rejected(env):
    c = TestClient(env.app, base_url="http://evil.example.com")
    c.cookies.set("dif_session", TOKEN)
    assert c.get("/api/session").status_code == 403


# ---------------------------------------------------------------- roots & path safety
def test_nothing_accessible_before_authorising_a_root(env):
    assert env.client.get("/api/images", params={"path": str(env.lib)}).status_code == 403


def test_add_root_rules(env):
    assert env.client.post("/api/roots", json={"path": "/"}).status_code == 400
    assert env.client.post("/api/roots", json={"path": str(env.lib / "a.jpg")}).status_code == 400
    assert env.client.post("/api/roots", json={"path": str(env.lib / "nope")}).status_code == 404
    r = authorise(env)
    assert authorise(env)["id"] == r["id"]  # idempotent
    assert env.client.delete(f"/api/roots/{r['id']}").status_code == 200
    assert env.client.get("/api/images", params={"path": str(env.lib)}).status_code == 403


def test_path_traversal_blocked(env):
    authorise(env)
    for bad in (str(env.lib / ".." / "outside"), str(env.outside), "/etc", str(env.lib) + "/../outside/secret.jpg"):
        assert env.client.get("/api/images", params={"path": bad}).status_code == 403, bad
    assert env.client.get("/api/image", params={"path": str(env.outside / "secret.jpg")}).status_code == 403
    assert env.client.get("/api/thumb", params={"path": str(env.lib / ".." / "outside" / "secret.jpg")}).status_code == 403


def test_symlink_escape_blocked(env):
    authorise(env)
    link = env.lib / "escape.jpg"; link.symlink_to(env.outside / "secret.jpg")
    assert env.client.get("/api/image", params={"path": str(link)}).status_code == 403
    dlink = env.lib / "escdir"; dlink.symlink_to(env.outside, target_is_directory=True)
    assert env.client.get("/api/images", params={"path": str(dlink)}).status_code == 403
    names = [i["name"] for i in env.client.get("/api/images", params={"path": str(env.lib), "recursive": True, "limit": 500}).json()["items"]]
    assert "escape.jpg" not in names and "secret.jpg" not in names   # symlinks are never listed


def test_only_image_types_are_served(env):
    authorise(env)
    assert env.client.get("/api/image", params={"path": str(env.lib / "notes.txt")}).status_code == 415
    (env.lib / "x.svg").write_text("<svg onload=alert(1)/>")
    assert env.client.get("/api/image", params={"path": str(env.lib / "x.svg")}).status_code == 415


# ---------------------------------------------------------------- tree / listing
def test_tree_counts_and_hidden(env):
    authorise(env)
    t = env.client.get("/api/tree", params={"path": str(env.lib)}).json()
    names = {c["name"]: c for c in t["children"]}
    assert set(names) == {"cars", "trucks"}                 # hidden folder skipped
    assert names["cars"]["image_count"] == 1 and names["trucks"]["has_children"] is True and names["trucks"]["image_count"] == 0


def test_listing_non_recursive_and_unsupported_files(env):
    authorise(env)
    d = env.client.get("/api/images", params={"path": str(env.lib), "limit": 100}).json()
    assert d["total"] == 5                                  # a.jpg b.png img10.bmp img2.webp broken.jpg ; txt ignored
    assert {i["name"] for i in d["items"]} == {"a.jpg", "b.png", "img10.bmp", "img2.webp", "broken.jpg"}


def test_listing_recursive_excludes_hidden(env):
    authorise(env)
    d = env.client.get("/api/images", params={"path": str(env.lib), "recursive": True, "limit": 100}).json()
    assert d["total"] == 7 and "h.jpg" not in {i["name"] for i in d["items"]}
    assert d["ext_counts"]["jpg"] == 3 and d["ext_counts"]["tiff"] == 1


def test_dimensions_and_corrupt_image_reported_not_crashing(env):
    authorise(env)
    items = {i["name"]: i for i in env.client.get("/api/images", params={"path": str(env.lib), "limit": 100}).json()["items"]}
    assert (items["a.jpg"]["width"], items["a.jpg"]["height"], items["a.jpg"]["format"]) == (120, 80, "JPEG")
    assert (items["b.png"]["width"], items["b.png"]["height"]) == (60, 60)
    assert items["broken.jpg"]["width"] is None and items["broken.jpg"]["error"]


def test_natural_sort_and_order(env):
    authorise(env)
    names = lambda **kw: [i["name"] for i in env.client.get("/api/images", params={"path": str(env.lib), "limit": 100, **kw}).json()["items"]]
    assert names().index("img2.webp") < names().index("img10.bmp")       # natural order: 2 before 10
    assert names(order="desc") == list(reversed(names()))
    sizes = [i["size"] for i in env.client.get("/api/images", params={"path": str(env.lib), "sort": "size", "limit": 100}).json()["items"]]
    assert sizes == sorted(sizes)


def test_filters_extension_and_name(env):
    authorise(env)
    g = lambda **kw: env.client.get("/api/images", params={"path": str(env.lib), "recursive": True, "limit": 100, **kw}).json()
    assert {i["ext"] for i in g(ext="jpg,png")["items"]} == {"jpg", "png"}
    assert [i["name"] for i in g(q="t1")["items"]] == ["t1.tiff"]
    assert g(ext="jpg")["ext_counts"]["png"] == 1            # counts are of the unfiltered folder (for building filter chips)


def test_pagination_covers_everything_once(env):
    authorise(env)
    big = env.lib / "big"
    for i in range(53):
        make_image(big / f"p{i:03d}.png", (16, 16), seed=100 + i)
    seen = []
    for off in range(0, 60, 20):
        d = env.client.get("/api/images", params={"path": str(big), "offset": off, "limit": 20}).json()
        assert d["total"] == 53
        seen += [i["name"] for i in d["items"]]
    assert seen == sorted(seen) and len(seen) == len(set(seen)) == 53
    assert env.client.get("/api/images", params={"path": str(big), "limit": 99999}).json()["limit"] == env.settings.max_page_size


def test_metadata_cache_invalidated_when_file_changes(env):
    authorise(env)
    f = env.lib / "a.jpg"
    get = lambda: {i["name"]: i for i in env.client.get("/api/images", params={"path": str(env.lib), "limit": 100, "refresh": True}).json()["items"]}["a.jpg"]
    assert (get()["width"]) == 120
    make_image(f, (300, 200), seed=11)
    os.utime(f, (1, 1_900_000_000))
    assert (get()["width"], get()["height"]) == (300, 200)


# ---------------------------------------------------------------- image / thumbnail / info
def test_image_served_byte_identical(env):
    authorise(env)
    r = env.client.get("/api/image", params={"path": str(env.lib / "a.jpg")})
    assert r.status_code == 200 and r.content == (env.lib / "a.jpg").read_bytes() and r.headers["content-type"] == "image/jpeg"


def test_thumbnail_generated_cached_and_original_untouched(env):
    authorise(env)
    src = env.lib / "a.jpg"; before = (src.stat().st_mtime_ns, src.read_bytes())
    r = env.client.get("/api/thumb", params={"path": str(src), "px": 64})
    assert r.status_code == 200 and r.headers["content-type"] == "image/jpeg"
    from io import BytesIO
    assert max(Image.open(BytesIO(r.content)).size) == 64
    files = list(env.settings.thumb_dir.rglob("*.jpg")); assert len(files) == 1
    mt = files[0].stat().st_mtime_ns
    env.client.get("/api/thumb", params={"path": str(src), "px": 64})
    assert files[0].stat().st_mtime_ns == mt                 # second call served from cache
    assert (src.stat().st_mtime_ns, src.read_bytes()) == before


def test_thumbnail_variants_png_alpha_and_corrupt(env):
    authorise(env)
    Image.new("RGBA", (50, 40), (255, 0, 0, 80)).save(env.lib / "alpha.png")
    assert env.client.get("/api/thumb", params={"path": str(env.lib / "alpha.png")}).status_code == 200
    assert env.client.get("/api/thumb", params={"path": str(env.lib / "broken.jpg")}).status_code == 415
    assert env.client.get("/api/thumb", params={"path": str(env.lib / "missing.jpg")}).status_code == 404


def test_image_info_sha256(env):
    authorise(env)
    import hashlib
    d = env.client.get("/api/image/info", params={"path": str(env.lib / "a.jpg")}).json()
    assert d["sha256"] == hashlib.sha256((env.lib / "a.jpg").read_bytes()).hexdigest() and d["width"] == 120 and d["format"] == "JPEG"


def test_folder_picker_lists_only_directories(env):
    d = env.client.get("/api/fs/dirs", params={"path": str(env.lib)}).json()
    assert {x["name"] for x in d["dirs"]} == {"cars", "trucks"} and d["parent"] == str(env.lib.parent)
    assert env.client.get("/api/fs/dirs", params={"path": str(env.lib / "a.jpg")}).status_code == 400


def test_recent_folders(env):
    r = authorise(env)
    assert env.client.get("/api/recent").json() == [str(env.lib)]


def test_large_directory_listing_is_fast(env):
    import time
    authorise(env)
    base = env.lib / "many"; base.mkdir()
    from shutil import copyfile
    src = env.lib / "b.png"
    for i in range(3000):
        copyfile(src, base / f"f{i:05d}.png")
    t = time.time()
    d = env.client.get("/api/images", params={"path": str(base), "limit": 200}).json()
    assert d["total"] == 3000 and len(d["items"]) == 200 and time.time() - t < 5


def test_image_paths_matches_listing(env):
    authorise(env)
    p = {"path": str(env.lib), "recursive": True, "ext": "jpg"}
    paths = env.client.get("/api/image-paths", params=p).json()
    listed = env.client.get("/api/images", params={**p, "limit": 100}).json()["items"]
    assert paths["total"] == len(listed) == 3 and paths["paths"] == [i["path"] for i in listed]


def test_nested_root_reuses_covering_root_and_parent_swallows_children(env):
    a = env.client.post("/api/roots", json={"path": str(env.lib / "cars")}).json()
    child = env.client.post("/api/roots", json={"path": str(env.lib / "cars")}).json()
    assert child["id"] == a["id"]
    top = env.client.post("/api/roots", json={"path": str(env.lib)}).json()
    assert [r["path"] for r in env.client.get("/api/roots").json()] == [str(env.lib)]        # nested root merged away
    inner = env.client.post("/api/roots", json={"path": str(env.lib / "trucks")}).json()
    assert inner["id"] == top["id"] and inner["opened"] == str(env.lib / "trucks")
    assert len(env.client.get("/api/roots").json()) == 1


# ---------------------------------------------------------------- LAN mode (opt-in, no token)
def _lan_client(env, client_host):
    from fastapi.testclient import TestClient
    from app.main import create_app
    from app.core.config import Settings
    s = Settings(data_dir=env.tmp / "d2", thumb_dir=env.tmp / "t2", cache_dir=env.tmp / "c2", frontend_dist=env.tmp / "nodist", token="x", lan=True)
    app = create_app(s); app.state.db.add_root(str(env.lib))
    return TestClient(app, base_url="http://10.0.0.80:8765", client=(client_host, 5000))


def test_lan_mode_serves_without_token_but_not_folder_admin(env):
    remote = _lan_client(env, "10.0.0.50")
    assert remote.get("/api/session").status_code == 200                       # no token, foreign Host header
    assert remote.get("/api/images", params={"path": str(env.lib)}).status_code == 200
    assert remote.get("/api/image", params={"path": str(env.outside / "secret.jpg")}).status_code == 403   # still confined to roots
    assert remote.post("/api/roots", json={"path": str(env.outside)}).status_code == 403
    assert remote.get("/api/fs/dirs").status_code == 403
    assert remote.delete("/api/roots/1").status_code == 403
    assert remote.post("/api/roots", json={"path": str(env.outside)}, headers={"origin": "http://evil.example"}).status_code == 403


def test_lan_mode_host_machine_can_manage_folders(env):
    local = _lan_client(env, "127.0.0.1")
    assert local.post("/api/roots", json={"path": str(env.outside)}).status_code == 200


def test_default_mode_still_requires_token(env):
    from fastapi.testclient import TestClient
    anon = TestClient(env.app, base_url="http://127.0.0.1:8765")
    assert anon.get("/api/session").status_code == 401


def test_own_address_counts_as_this_computer():
    from app.core.security import is_this_computer
    assert is_this_computer("127.0.0.1") and is_this_computer("127.0.0.2")
    assert not is_this_computer("203.0.113.9") and not is_this_computer("not-an-ip")
