"""SQLite persistence. One connection per call (cheap for SQLite, and thread-safe for FastAPI worker threads).
Schema contains tables for later phases (hashes, scans, operations) so migrations are not needed when they are implemented."""
from __future__ import annotations
import sqlite3, time
from contextlib import contextmanager
from pathlib import Path

SCHEMA = """
PRAGMA journal_mode=WAL;
CREATE TABLE IF NOT EXISTS roots (id INTEGER PRIMARY KEY, path TEXT UNIQUE NOT NULL, added_at REAL NOT NULL);
CREATE TABLE IF NOT EXISTS recent_folders (path TEXT PRIMARY KEY, opened_at REAL NOT NULL);
CREATE TABLE IF NOT EXISTS image_meta (            -- cheap per-file metadata cache, keyed by path+size+mtime
  path TEXT PRIMARY KEY, size INTEGER NOT NULL, mtime_ns INTEGER NOT NULL,
  width INTEGER, height INTEGER, format TEXT, error TEXT);
CREATE TABLE IF NOT EXISTS image_hashes (          -- filled by the duplicate engine (phase 2)
  path TEXT PRIMARY KEY, size INTEGER NOT NULL, mtime_ns INTEGER NOT NULL,
  sha256 TEXT, phash TEXT, dhash TEXT, ahash TEXT, sig BLOB, hist BLOB, emb BLOB);
CREATE INDEX IF NOT EXISTS idx_hash_sha ON image_hashes(sha256);
CREATE TABLE IF NOT EXISTS image_class (        -- the vehicle type the reference check gave a picture; reused so a second scan is quick
  path TEXT PRIMARY KEY, size INTEGER NOT NULL, mtime_ns INTEGER NOT NULL, ver TEXT, cls TEXT, conf REAL, second TEXT, second_conf REAL);
CREATE TABLE IF NOT EXISTS scans (id INTEGER PRIMARY KEY, root TEXT, started_at REAL, finished_at REAL, status TEXT, params TEXT, stats TEXT);
CREATE TABLE IF NOT EXISTS saved (                 -- a finished scan and the person's labelling work, so they survive a restart
  key TEXT PRIMARY KEY, data TEXT NOT NULL, updated REAL NOT NULL);
CREATE TABLE IF NOT EXISTS never_group (path TEXT PRIMARY KEY);   -- pictures the person said must never be put in a duplicate group
CREATE TABLE IF NOT EXISTS operations (            -- transaction-like operation log with undo data (phase 3)
  id INTEGER PRIMARY KEY, ts REAL NOT NULL, kind TEXT NOT NULL, status TEXT NOT NULL, detail TEXT, undone INTEGER DEFAULT 0);
"""


class Database:
    def __init__(self, path: Path):
        self.path = Path(path)
        self.path.parent.mkdir(parents=True, exist_ok=True)
        with self.connect() as c:
            c.executescript(SCHEMA)
            cols = {r["name"] for r in c.execute("PRAGMA table_info(image_hashes)")}
            for col in ("sig", "hist", "emb", "embv", "reid"):  # databases created by an earlier version (reid: vehicle Re-ID vector)
                if col not in cols:
                    c.execute(f"ALTER TABLE image_hashes ADD COLUMN {col} BLOB")

    @contextmanager
    def connect(self):
        conn = sqlite3.connect(self.path, timeout=30)
        conn.row_factory = sqlite3.Row
        try:
            yield conn
            conn.commit()
        finally:
            conn.close()

    # ---- roots
    def list_roots(self) -> list[dict]:
        with self.connect() as c:
            return [dict(r) for r in c.execute("SELECT id, path, added_at FROM roots ORDER BY id")]

    def add_root(self, path: str) -> dict:
        with self.connect() as c:
            c.execute("INSERT OR IGNORE INTO roots(path, added_at) VALUES (?, ?)", (path, time.time()))
            return dict(c.execute("SELECT id, path, added_at FROM roots WHERE path=?", (path,)).fetchone())

    def remove_root(self, root_id: int) -> bool:
        with self.connect() as c:
            return c.execute("DELETE FROM roots WHERE id=?", (root_id,)).rowcount > 0

    # ---- recent
    def touch_recent(self, path: str, keep: int = 12) -> None:
        with self.connect() as c:
            c.execute("INSERT INTO recent_folders(path, opened_at) VALUES (?, ?) ON CONFLICT(path) DO UPDATE SET opened_at=excluded.opened_at", (path, time.time()))
            c.execute("DELETE FROM recent_folders WHERE path NOT IN (SELECT path FROM recent_folders ORDER BY opened_at DESC LIMIT ?)", (keep,))

    def list_recent(self) -> list[str]:
        with self.connect() as c:
            return [r["path"] for r in c.execute("SELECT path FROM recent_folders ORDER BY opened_at DESC")]

    def forget_recent(self, path: str) -> None:
        with self.connect() as c:
            c.execute("DELETE FROM recent_folders WHERE path=?", (path,))

    # ---- image metadata cache
    def get_meta(self, rows: list[tuple[str, int, int]]) -> dict[str, dict]:
        """rows: (path, size, mtime_ns). Returns {path: meta} for entries whose cached size+mtime still match."""
        out: dict[str, dict] = {}
        if not rows:
            return out
        with self.connect() as c:
            for i in range(0, len(rows), 500):
                chunk = rows[i:i + 500]
                q = ",".join("?" * len(chunk))
                found = c.execute(f"SELECT * FROM image_meta WHERE path IN ({q})", [r[0] for r in chunk]).fetchall()
                want = {r[0]: (r[1], r[2]) for r in chunk}
                for f in found:
                    if want.get(f["path"]) == (f["size"], f["mtime_ns"]):
                        out[f["path"]] = dict(f)
        return out

    def put_meta(self, items: list[dict]) -> None:
        if not items:
            return
        with self.connect() as c:
            c.executemany("INSERT OR REPLACE INTO image_meta(path,size,mtime_ns,width,height,format,error) VALUES (:path,:size,:mtime_ns,:width,:height,:format,:error)", items)

    # ---- perceptual / content hashes (phase 2)
    def get_hashes(self, rows: list[tuple[str, int, int]]) -> dict[str, dict]:
        """Cached features for files whose size+mtime still match. Rows cached by an older version (no pixel signature) count as misses."""
        out: dict[str, dict] = {}
        with self.connect() as c:
            for i in range(0, len(rows), 500):
                chunk = rows[i:i + 500]
                q = ",".join("?" * len(chunk))
                for r in c.execute(f"SELECT * FROM image_hashes WHERE path IN ({q})", [x[0] for x in chunk]):
                    out[r["path"]] = dict(r)
        want = {p: (s, m) for p, s, m in rows}
        keep = ("sha256", "phash", "dhash", "ahash", "sig", "hist", "emb", "embv", "reid")
        return {p: {k: h[k] for k in keep} for p, h in out.items() if want.get(p) == (h["size"], h["mtime_ns"]) and h["sig"] is not None and h["phash"] is not None}      # entries without picture data (a failed read, e.g. from an older broken version) are tried again

    def put_hashes(self, recs: list[dict]) -> None:
        with self.connect() as c:
            c.executemany("INSERT OR REPLACE INTO image_hashes(path,size,mtime_ns,sha256,phash,dhash,ahash,sig,hist,emb) VALUES (?,?,?,?,?,?,?,?,?,?)",
                          [(r["path"], r["size"], r["mtime_ns"], r.get("sha256"), r.get("phash"), r.get("dhash"), r.get("ahash"), r.get("sig"), r.get("hist"), r.get("emb")) for r in recs])

    def get_classes(self, rows: list[tuple[str, int, int]], ver: str) -> dict[str, dict]:
        want = {p: (s, m) for p, s, m in rows}; out: dict[str, dict] = {}
        with self.connect() as c:
            for i in range(0, len(rows), 500):
                chunk = rows[i:i + 500]; q = ",".join("?" * len(chunk))
                for r in c.execute(f"SELECT * FROM image_class WHERE path IN ({q})", [x[0] for x in chunk]):
                    if r["ver"] == ver and want.get(r["path"]) == (r["size"], r["mtime_ns"]):
                        out[r["path"]] = {"class": r["cls"], "conf": r["conf"], "second": r["second"], "second_conf": r["second_conf"]}
        return out

    def put_classes(self, recs: list[tuple]) -> None:
        if not recs: return
        with self.connect() as c:
            c.executemany("INSERT OR REPLACE INTO image_class(path,size,mtime_ns,ver,cls,conf,second,second_conf) VALUES (?,?,?,?,?,?,?,?)", recs)

    def put_embeddings(self, rows: list[tuple[str, bytes]], col: str = "emb") -> None:
        if col not in ("emb", "embv", "reid"): raise ValueError("unknown column")
        with self.connect() as c:
            c.executemany(f"UPDATE image_hashes SET {col}=? WHERE path=?", [(e, p) for p, e in rows])

    def log_scan(self, root: str, started: float, finished: float, status: str, params: dict, stats: dict) -> None:
        import json
        with self.connect() as c:
            c.execute("INSERT INTO scans(root, started_at, finished_at, status, params, stats) VALUES (?,?,?,?,?,?)", (root, started, finished, status, json.dumps(params), json.dumps(stats)))

    # ---- saved work (scan results, labelling state) -----------------------------
    def never_list(self) -> list[str]:
        with self.connect() as c: return [r[0] for r in c.execute("SELECT path FROM never_group ORDER BY path")]

    def never_set(self, paths: list[str], on: bool) -> None:
        with self.connect() as c:
            if on: c.executemany("INSERT OR IGNORE INTO never_group(path) VALUES (?)", [(p,) for p in paths])
            else: c.executemany("DELETE FROM never_group WHERE path=?", [(p,) for p in paths])

    def save_blob(self, key: str, obj) -> None:
        import json
        with self.connect() as c:
            c.execute("INSERT INTO saved(key, data, updated) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET data=excluded.data, updated=excluded.updated", (key, json.dumps(obj), time.time()))

    def load_blob(self, key: str):
        import json
        with self.connect() as c:
            r = c.execute("SELECT data, updated FROM saved WHERE key=?", (key,)).fetchone()
        return (json.loads(r["data"]), r["updated"]) if r else (None, None)

    # ---- operation log (moves) -------------------------------------------------
    def log_op(self, kind: str, detail: dict) -> int:
        import json, time
        with self.connect() as c:
            return c.execute("INSERT INTO operations(ts, kind, status, detail, undone) VALUES (?,?,?,?,0)", (time.time(), kind, "done", json.dumps(detail))).lastrowid

    def get_op(self, op_id: int) -> dict | None:
        import json
        with self.connect() as c:
            r = c.execute("SELECT id, ts, kind, status, detail, undone FROM operations WHERE id=?", (op_id,)).fetchone()
        return None if r is None else {"id": r[0], "ts": r[1], "kind": r[2], "status": r[3], "detail": json.loads(r[4] or "{}"), "undone": bool(r[5])}

    def update_op(self, op_id: int, detail: dict, undone: bool) -> None:
        import json
        with self.connect() as c:
            c.execute("UPDATE operations SET detail=?, undone=? WHERE id=?", (json.dumps(detail), int(undone), op_id))

    def list_ops(self, limit: int = 20) -> list[dict]:
        import json
        with self.connect() as c:
            rows = c.execute("SELECT id, ts, kind, detail, undone FROM operations ORDER BY id DESC LIMIT ?", (limit,)).fetchall()
        out = []
        for i, ts, kind, d, u in rows:
            det = json.loads(d or "{}")
            out.append({"id": i, "ts": ts, "kind": kind, "dest": det.get("dest"), "count": len(det.get("items", [])), "undone": bool(u)})
        return out

    def rename_cached(self, pairs: list[tuple[str, str]]) -> None:
        """Keep the picture fingerprints when files are moved, so the next scan does not recompute them."""
        with self.connect() as c:
            for old, new in pairs:
                c.execute("DELETE FROM image_hashes WHERE path=?", (new,))
                c.execute("UPDATE image_hashes SET path=? WHERE path=?", (new, old))

