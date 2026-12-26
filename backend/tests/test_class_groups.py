"""By class: main categories only (brand/axle are not categories), doubtful pictures to Review Required, copies share a category, each picture once."""
from types import SimpleNamespace
from app.services import duplicates as D

def test_categories():
    d = D.decide_category
    assert d({"class": "Eicher", "conf": .8})[0] == d({"class": "Truck_6Axle", "conf": .9})[0] == "Truck / Lorry"
    assert d({"class": "Truck_6Axle", "conf": .38, "second": "car", "second_conf": .3})[0] == D.REVIEW      # a 38% guess is not accepted
    assert d({"class": "Truck_4Axle", "conf": .35, "second": "Truck_3Axle", "second_conf": .3})[0] == "Truck / Lorry"
    assert d({"class": "car", "conf": .52, "second": "van", "second_conf": .45})[0] == D.REVIEW              # too close to call
    assert d({"class": "auto_rickshaw", "conf": .9})[0] != d({"class": "two_Wheeler", "conf": .9})[0]
    assert d(None)[0] == D.REVIEW
    assert d({"class": "Review Required", "conf": 1.0})[0] == D.REVIEW                                        # your own "not sure" stays in review

def test_one_group_per_category_and_copies_agree(monkeypatch):
    files = [{"path": str(i)} for i in range(7)]
    ans = {"0": ("Eicher", .9), "1": ("Truck_2Axle", .9), "2": ("lcv", .9), "3": ("van", .8), "4": ("car", .9), "5": ("car", .3)}   # "6" unreadable
    monkeypatch.setattr(D, "find_groups", lambda good, *a, **k: [{"files": [good[4], good[5]]}])                                  # 5 is a copy of 4
    m = D.ScanManager(db=None); m.suggester = SimpleNamespace(available=True, error="")
    m._classify = lambda s, g: {p: {"class": c, "conf": v} for p, (c, v) in ans.items()}
    groups = m._by_vehicle(SimpleNamespace(cancel=None), files)
    assert [g["title"] for g in groups] == ["Car", "Truck / Lorry", "Van / LCV", "Review Required"]
    assert sorted(f["path"] for f in groups[0]["files"]) == ["4", "5"]
    assert sorted(f["path"] for g in groups for f in g["files"]) == list("0123456")


def test_look_alikes_sit_together(monkeypatch):
    """Pictures of two vehicles given alternately come out grouped, none lost."""
    import numpy as np
    vec = {"a1": [1, 0, 0], "b1": [0, 1, 0], "a2": [.99, .1, 0], "b2": [.1, .99, 0], "a3": [.98, 0, .2], "b3": [0, .98, .2]}
    monkeypatch.setattr(D.ReID, "available", classmethod(lambda c: None))
    monkeypatch.setattr(D.ReID, "embed", classmethod(lambda c, paths, cancel=None, tick=None: {p: np.array(vec[p], np.float32) for p in paths}))
    got = D.look_alike_order([{"path": p} for p in vec]); out = "".join(f["path"][0] for f in got)
    assert out in ("aaabbb", "bbbaaa")
    assert [i for i, f in enumerate(got) if f.get("row")] == [0, 3]                 # a new line at each vehicle


def test_one_vehicle_gets_one_class(monkeypatch):
    """Frames of one vehicle that the classifier split between two classes end up together; another vehicle is left alone."""
    import numpy as np
    vec = {"a1": [1, 0, 0], "a2": [.99, .1, 0], "a3": [.98, 0, .2], "b1": [0, 1, 0]}
    ans = {"a1": ("Truck", .9), "a2": ("Truck", .8), "a3": ("van", .7), "b1": ("van", .9)}
    monkeypatch.setattr(D, "find_groups", lambda *a, **k: [])
    monkeypatch.setattr(D.ReID, "available", classmethod(lambda c: None))
    monkeypatch.setattr(D.ReID, "embed", classmethod(lambda c, paths, cancel=None, tick=None: {p: np.array(vec[p], np.float32) for p in paths}))
    m = D.ScanManager(db=None); m.suggester = SimpleNamespace(available=True, error="")
    m._classify = lambda s, g: {p: {"class": c, "conf": v} for p, (c, v) in ans.items()}
    groups = m._by_vehicle(SimpleNamespace(cancel=None), [{"path": p} for p in vec])
    assert {g["title"]: sorted(f["path"] for f in g["files"]) for g in groups} == {"Truck / Lorry": ["a1", "a2", "a3"], "Van / LCV": ["b1"]}


def test_night_pictures_need_a_closer_match(tmp_path):
    """Infrared (colourless) pictures join only on a very close match; colour pictures keep the usual limit."""
    import numpy as np
    from PIL import Image
    paths = []
    for name, colour in (("night1", (90, 90, 90)), ("night2", (200, 200, 200)), ("day1", (200, 40, 40)), ("day2", (40, 40, 200))):
        Image.new("RGB", (40, 40), colour).save(tmp_path / f"{name}.png"); paths.append(str(tmp_path / f"{name}.png"))
    assert [D.is_night(p) for p in paths] == [True, True, False, False]
    d = D.night_apart(np.full(6, 0.3), paths)                  # pairs: n1n2 n1d1 n1d2 n2d1 n2d2 d1d2
    assert (d[:5] > D.SAME_VEHICLE).all() and d[5] == 0.3


def test_unsure_picture_follows_a_very_close_look_alike():
    import numpy as np
    vec = {p: np.array(v, np.float32) / np.linalg.norm(v) for p, v in {"car": [1, 0, 0], "close": [.98, .2, 0], "far": [.5, .86, 0], "mine": [1, .05, 0]}.items()}
    verdict = {"car": ("Car", .9), "close": (D.REVIEW, .4), "far": (D.REVIEW, .4), "mine": (D.REVIEW, 1.0)}
    D.follow_look_alikes(verdict, vec, {"mine"})
    assert [verdict[p][0] for p in ("car", "close", "far", "mine")] == ["Car", "Car", D.REVIEW, D.REVIEW]


def test_pictures_seen_once_are_cut_into_rows_of_look_alikes():
    import numpy as np
    rng = np.random.default_rng(0)
    v = np.concatenate([np.eye(3)[k] + rng.normal(0, .05, (7, 3)) for k in range(3)]).astype(np.float32)
    rows = D.similar_rows(v)
    assert sorted(i for r in rows for i in r) == list(range(21))              # none lost
    assert max(map(len, D.similar_rows(np.tile(v[:1], (45, 1))))) <= D.ROW_MAX   # 45 alike pictures do not make one long row
    assert all(len(r) > 1 and len({i // 7 for i in r}) == 1 for r in rows)    # no row of one, no row mixing two kinds


def test_long_loose_row_is_cut_but_a_long_run_of_one_vehicle_stays():
    import numpy as np
    from scipy.spatial.distance import pdist
    rng = np.random.default_rng(0)
    run = np.array([1, 0, 0, 0]) + rng.normal(0, .02, (20, 4))                      # 20 frames of one vehicle
    loose = np.array([[0, np.cos(a), np.sin(a), 0] for a in np.linspace(0, 2.4, 20)])   # 20 pictures that only drift into each other
    out = D.split_loose(pdist(np.concatenate([run, loose]), "cosine"), np.ones(40, int))
    assert len(set(out[:20])) == 1
    assert len(set(out[20:])) > 1 and not set(out[:20]) & set(out[20:])
