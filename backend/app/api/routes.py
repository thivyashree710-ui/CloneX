from __future__ import annotations
import threading
import hashlib, mimetypes, os, shutil, subprocess
from pathlib import Path
from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.responses import FileResponse, JSONResponse
from ..core.config import IMAGE_EXTENSIONS
from ..models.schemas import DeleteBody, ExportLabelsBody, ExportZipBody, MkdirBody, MoveBody, NeverBody, PathBody, RenameBody, ScanBody
from ..services import filesystem as fs
from ..utils import images as imgu
from ..services import duplicates as dup
from ..services import similar as sim
from ..services import fileops
from .deps import get_roots, safe_path
from ..core.security import authenticated, is_this_computer, local_admin

router = APIRouter(prefix="/api", dependencies=[Depends(authenticated)])
VERSION = "0.1.0-phase1"


@router.get("/session")
def session(request: Request):
    s = request.app.state.settings
    return {"app": "duplicate-finder", "version": VERSION, "phase": 1, "home": str(Path.home()),
            "roots": request.app.state.db.list_roots(), "recent": request.app.state.db.list_recent(),
            "max_page_size": s.max_page_size}


# ------------------------------------------------------------------ authorised roots
@router.get("/roots")
def list_roots(request: Request):
    out = []
    for r in request.app.state.db.list_roots():
        out.append({**r, "exists": Path(r["path"]).is_dir()})
    return out


@router.post("/roots", dependencies=[Depends(local_admin)])
def add_root(body: PathBody, request: Request):
    """Authorise a folder. This is the explicit user action that widens what the API may touch."""
    try:
        p = Path(body.path).expanduser().resolve(strict=True)
    except (FileNotFoundError, OSError, RuntimeError):
        raise HTTPException(404, "folder does not exist")
    if not p.is_dir():
        raise HTTPException(400, "not a folder")
    if p.parent == p:
        raise HTTPException(400, "refusing to authorise the filesystem root; pick a specific folder")
    db = request.app.state.db
    existing = [Path(r["path"]) for r in db.list_roots()]
    cover = next((r for r in existing if r == p or r in p.parents), None)
    if cover is not None:                     # already inside an authorised folder: no new authority is granted
        row = next(r for r in db.list_roots() if r["path"] == str(cover))
    else:
        for r in db.list_roots():             # new root swallows roots nested inside it
            if p in Path(r["path"]).parents:
                db.remove_root(r["id"])
        row = db.add_root(str(p))
    db.touch_recent(str(p))
    return {**row, "opened": str(p)}


@router.delete("/roots/{root_id}", dependencies=[Depends(local_admin)])
def remove_root(root_id: int, request: Request):
    if not request.app.state.db.remove_root(root_id):
        raise HTTPException(404, "no such root")
    return {"ok": True}


@router.get("/recent")
def recent(request: Request):
    return [p for p in request.app.state.db.list_recent() if Path(p).is_dir()]


@router.post("/recent")
def touch_recent(body: PathBody, request: Request, roots=Depends(get_roots)):
    p = safe_path(body.path, roots)
    request.app.state.db.touch_recent(str(p))
    return {"ok": True}


@router.delete("/recent")
def forget_recent(body: PathBody, request: Request):
    request.app.state.db.forget_recent(body.path)
    return {"ok": True}


# ------------------------------------------------------------------ "Open a folder from THIS computer": a visitor's pictures are copied to the server
# A web page cannot let the server read a visitor's disk. So the visitor's own browser folder chooser is used, and the pictures are
# copied into a private area under the data folder, which then joins the Library. The visitor's originals are never touched.
import re, shutil as _sh, time as _time, secrets as _secrets
_UP_ID = re.compile(r"^[a-f0-9]{16}$")
UPLOAD_MAX_FILES = 20000
UPLOAD_MAX_FILE = 200 * 1024 * 1024            # one picture
UPLOAD_MAX_TOTAL = 6 * 1024 * 1024 * 1024      # one folder
UPLOAD_KEEP_FREE = 4 * 1024 * 1024 * 1024      # never fill the disk: keep this much free


def _uploads_dir(request: Request) -> Path:
    d = request.app.state.settings.data_dir / "uploads"; d.mkdir(parents=True, exist_ok=True); return d


def _clean_part(x: str) -> str:
    x = "".join(ch for ch in x if ch >= " " and ch not in '<>:"|?*\\').strip().strip(".")
    return x[:150]


def _upload_session(request: Request, sid: str) -> Path:
    if not _UP_ID.match(sid):
        raise HTTPException(400, "bad upload id")
    d = _uploads_dir(request) / sid
    if not d.is_dir():
        raise HTTPException(404, "this upload does not exist (any more)")
    return d


@router.post("/upload/start")
def upload_start(body: dict, request: Request, _auth: None = Depends(authenticated)):
    name = _clean_part(str(body.get("name") or "")) or "Uploaded folder"
    total = int(body.get("bytes") or 0); count = int(body.get("count") or 0)
    if count > UPLOAD_MAX_FILES:
        raise HTTPException(413, f"Too many pictures at once ({count:,}). The limit is {UPLOAD_MAX_FILES:,}. Choose a smaller folder.")
    if total > UPLOAD_MAX_TOTAL:
        raise HTTPException(413, f"This folder is {total / 2**30:.1f} GB. The limit is {UPLOAD_MAX_TOTAL / 2**30:.0f} GB. Choose a smaller folder.")
    base = _uploads_dir(request)
    if _sh.disk_usage(base).free - total < UPLOAD_KEEP_FREE:
        raise HTTPException(507, "The computer that runs Duplicate Finder does not have enough free disk space for this folder.")
    sid = _secrets.token_hex(8)
    root = base / sid / name
    root.mkdir(parents=True)
    request.app.state.db.add_root(str(root.resolve()))
    return {"session": sid, "path": str(root.resolve()), "name": name}


@router.put("/upload/{sid}/file")
async def upload_file(sid: str, path: str, request: Request, _auth: None = Depends(authenticated)):
    d = _upload_session(request, sid)
    root = next(iter([p for p in d.iterdir() if p.is_dir()]), None)
    if root is None:
        raise HTTPException(404, "upload folder missing")
    parts = [_clean_part(x) for x in path.replace("\\", "/").split("/") if x not in ("", ".")]
    if not parts or any(x in ("", "..") for x in parts) or len(parts) > 30:
        raise HTTPException(400, "bad file name")
    target = root.joinpath(*parts)
    if target.suffix.lower() not in IMAGE_EXTENSIONS:
        raise HTTPException(415, "only picture files are accepted")
    if root.resolve() not in target.resolve().parents:
        raise HTTPException(400, "bad file name")
    n = int(request.headers.get("content-length") or 0)
    if n > UPLOAD_MAX_FILE:
        raise HTTPException(413, "picture is too large")
    if _sh.disk_usage(root).free < UPLOAD_KEEP_FREE:
        raise HTTPException(507, "The server is almost out of disk space")
    target.parent.mkdir(parents=True, exist_ok=True)
    tmp = target.with_name(target.name + ".part")
    size = 0
    try:
        with open(tmp, "wb") as fh:
            async for chunk in request.stream():
                size += len(chunk)
                if size > UPLOAD_MAX_FILE:
                    raise HTTPException(413, "picture is too large")
                fh.write(chunk)
        os.replace(tmp, target)
    except BaseException:
        tmp.unlink(missing_ok=True); raise
    return {"ok": True, "size": size}


@router.delete("/upload/{sid}")
def upload_remove(sid: str, request: Request, _auth: None = Depends(authenticated)):
    """Remove a copy that was uploaded (never anything else): the copied pictures and its Library entry."""
    d = _upload_session(request, sid)
    db = request.app.state.db
    for row in db.list_roots():
        p = Path(row["path"])
        if d.resolve() in p.resolve().parents:
            db.remove_root(row["id"])
    _sh.rmtree(d, ignore_errors=True)
    return {"ok": True}


# ------------------------------------------------------------------ folder picker (directories only)
@router.get("/fs/places")
def fs_places(request: Request, roots=Depends(get_roots)):
    """What the Open Folder dialog can offer on THIS device. Only the computer running the app may add folders; other computers on the network can open the ones already in the Library."""
    s = request.app.state.settings
    host = (not s.lan) or is_this_computer(request.client.host if request.client else "")
    has_display = bool(os.environ.get("DISPLAY") or os.environ.get("WAYLAND_DISPLAY")) and bool(shutil.which("zenity") or shutil.which("kdialog"))
    return {"can_add": host, "native": host and has_display, "home": str(Path.home()) if host else None, "library": [str(r) for r in roots], **(fs.places() if host else {"places": [], "drives": [], "network": []})}


@router.get("/fs/dirs", dependencies=[Depends(local_admin)])
def pick_dirs(request: Request, path: str | None = None, show_hidden: bool = False):
    try:
        net = fs.resolve_network_path(path) if path else None
    except FileNotFoundError as e:
        raise HTTPException(404, str(e))
    base = net or (Path(path).expanduser() if path else Path.home())
    try:
        base = base.resolve(strict=True)
    except (FileNotFoundError, OSError, RuntimeError):
        raise HTTPException(404, "folder does not exist")
    if not base.is_dir():
        raise HTTPException(400, "not a folder")
    return fs.picker_children(base, show_hidden)


@router.post("/fs/native-pick", dependencies=[Depends(local_admin)])
def native_pick(body: dict | None = None):
    """Show the desktop's own folder chooser (GNOME Files etc.) on the computer running the app and return the chosen path.
    Choosing a folder here is the user's explicit act; it is still authorised through POST /roots afterwards."""
    start = str((body or {}).get("start") or Path.home())
    if not Path(start).is_dir():
        start = str(Path.home())
    if not (os.environ.get("DISPLAY") or os.environ.get("WAYLAND_DISPLAY")):
        raise HTTPException(501, "no desktop session available to show a folder chooser")
    if shutil.which("zenity"):
        cmd = ["zenity", "--file-selection", "--directory", "--title=Open Folder", f"--filename={start.rstrip('/')}/"]
    elif shutil.which("kdialog"):
        cmd = ["kdialog", "--getexistingdirectory", start, "--title", "Open Folder"]
    else:
        raise HTTPException(501, "no native folder chooser installed (install zenity)")
    try:
        r = subprocess.run(cmd, capture_output=True, text=True, timeout=600)
    except subprocess.TimeoutExpired:
        return {"cancelled": True}
    chosen = r.stdout.strip()
    if r.returncode != 0 or not chosen:
        if r.returncode in (0, 1, 255) and not r.stderr.strip():
            return {"cancelled": True}           # user pressed Cancel / closed the window
        raise HTTPException(501, "the folder chooser could not be opened")
    return {"path": chosen}


# ------------------------------------------------------------------ duplicate scan (phase 2; read-only)
def _mgr(request: Request) -> dup.ScanManager:
    st = request.app.state
    if not hasattr(st, "scans"):
        st.scans = dup.ScanManager(st.db, st.settings.deep_enabled)
        st.scans.suggester = getattr(st, "suggester", None)
    return st.scans


def _scan_or_404(request: Request, scan_id: int) -> dup.Scan:
    s = _mgr(request).scans.get(scan_id)
    if not s:
        raise HTTPException(404, "no such scan")
    return s


@router.post("/scan")
def start_scan(body: ScanBody, request: Request, roots=Depends(get_roots)):
    folder = safe_path(body.path, roots)
    if not folder.is_dir():
        raise HTTPException(400, "not a folder")
    try:
        return _mgr(request).start(folder, body.recursive, body.sensitivity, body.thorough, body.apart, body.force, {"rotations": body.rotations, "min_kb": body.min_kb, "max_kb": body.max_kb}).public()
    except RuntimeError as e:
        raise HTTPException(409, str(e))


@router.get("/never-group")
def never_list(request: Request):
    return request.app.state.db.never_list()


@router.post("/never-group")
def never_set(body: NeverBody, request: Request, roots=Depends(get_roots)):
    request.app.state.db.never_set([str(safe_path(p, roots)) for p in body.paths], body.on)
    return {"ok": True}


@router.get("/scan/latest")
def latest_scan(request: Request, path: str | None = None, roots=Depends(get_roots)):
    if path:
        path = str(safe_path(path, roots))
    mgr = _mgr(request)
    s = mgr.active(path) or mgr.latest(path)
    return s.public() if s else None


@router.get("/scan/{scan_id}")
def scan_status(scan_id: int, request: Request):
    return _scan_or_404(request, scan_id).public()


@router.post("/scan/{scan_id}/cancel")
def cancel_scan(scan_id: int, request: Request):
    s = _scan_or_404(request, scan_id)
    s.cancel.set(); s.unpause()
    return s.public()


@router.post("/scan/{scan_id}/pause")
def pause_scan(scan_id: int, request: Request):
    s = _scan_or_404(request, scan_id); s.pause(); return s.public()


@router.post("/scan/{scan_id}/resume")
def resume_scan(scan_id: int, request: Request):
    s = _scan_or_404(request, scan_id); s.unpause(); return s.public()


@router.get("/scan/{scan_id}/groups")
def scan_groups(scan_id: int, request: Request, method: str | None = None, offset: int = Query(0, ge=0), limit: int = Query(100, ge=1, le=500), roots=Depends(get_roots)):
    s = _scan_or_404(request, scan_id)
    if s.status != "done":
        raise HTTPException(409, "scan has not finished")
    gs = [g for g in s.groups if method in (None, "", g["method"])]
    # drop members whose folder is no longer authorised (e.g. the folder was revoked after the scan)
    def ok(p):
        try: safe_path(p, roots); return True
        except HTTPException: return False
    page = [{**g, "members": [m for m in g["members"] if ok(m["path"])]} for g in gs[offset:offset + limit]]
    return {"total": len(gs), "offset": offset, "groups": page}


@router.get("/scan/{scan_id}/ungrouped")
def scan_ungrouped(scan_id: int, request: Request, roots=Depends(get_roots)):
    """The pictures that matched nothing in this scan (the "No match" pictures). At most a few thousand are sent; `total` says how many there are."""
    s = _scan_or_404(request, scan_id)
    if s.status != "done":
        raise HTTPException(409, "scan has not finished")
    def ok(p):
        try: safe_path(p, roots); return True
        except HTTPException: return False
    return {"total": s.ungrouped_total, "members": [m for m in s.ungrouped if os.path.exists(m["path"]) and ok(m["path"])]}


# ------------------------------------------------------------------ export of finished classes
@router.post("/export/labels", dependencies=[Depends(local_admin)])
def export_labels(body: ExportLabelsBody, request: Request, roots=Depends(get_roots)):
    """Write labels.csv (new file name, class, original path) into the export folder. Never overwrites an older one."""
    import csv, io
    dest = safe_path(body.dest, roots)
    if not dest.is_dir():
        raise HTTPException(404, "the destination folder does not exist")
    buf = io.StringIO(newline="")
    w = csv.writer(buf); w.writerow(["file", "class", "original_path"])
    for r in body.rows:
        w.writerow([r.file, r.cls, r.original])
    target = fileops.unique_target(dest, "labels.csv")
    target.write_text("\ufeff" + buf.getvalue(), encoding="utf-8", newline="")
    return {"path": str(target), "rows": len(body.rows)}


_EXPORT_ID = re.compile(r"^[a-f0-9]{16}$")
EXPORT_MAX_FILES, EXPORT_MAX_BYTES = 50_000, 8 * 1024 ** 3


def _exports_dir(request: Request) -> Path:
    d = request.app.state.settings.data_dir / "exports"; d.mkdir(parents=True, exist_ok=True)
    for old in d.glob("*.zip"):                                   # forget downloads nobody fetched
        try:
            if _time.time() - old.stat().st_mtime > 3600: old.unlink()
        except OSError: pass
    return d


@router.post("/export/zip")
def export_zip(body: ExportZipBody, request: Request, roots=Depends(get_roots)):
    """Pack the chosen classes into a ZIP: one folder per class, files named <old name>_<class>, plus labels.csv. The browser then downloads it."""
    import csv, io, zipfile
    plan, total_bytes, seen, skipped = [], 0, set(), 0
    for g in body.groups:
        try: cls = fileops.clean_folder_name(g.name)
        except ValueError: continue
        for _raw, src, why in _pictures(g.paths, roots):
            if why or src is None: skipped += 1; continue
            arc = f"{cls}_grouped/{fileops.export_name(src, cls + '_grouped')}"
            base, n = arc, 1
            while arc.lower() in seen:
                n += 1; arc = f"{Path(base).with_suffix('').as_posix()} ({n}){Path(base).suffix}"
            seen.add(arc.lower()); plan.append((src, arc, cls)); total_bytes += src.stat().st_size
    if not plan:
        raise HTTPException(400, "there are no pictures to export")
    if len(plan) > EXPORT_MAX_FILES or total_bytes > EXPORT_MAX_BYTES:
        raise HTTPException(413, f"too big for one ZIP (limit {EXPORT_MAX_FILES:,} pictures or {EXPORT_MAX_BYTES // 1024 ** 3} GB). Export fewer classes at a time.")
    d = _exports_dir(request)
    if shutil.disk_usage(d).free < total_bytes + 2 * 1024 ** 3:
        raise HTTPException(507, "not enough free disk space on the server to make the ZIP")
    eid = _secrets.token_hex(8); tmp = d / f"{eid}.zip.part"
    buf = io.StringIO(newline=""); w = csv.writer(buf); w.writerow(["file", "class", "original_path"])
    with zipfile.ZipFile(tmp, "w", zipfile.ZIP_STORED, allowZip64=True) as z:       # pictures are already compressed: store, do not squeeze
        for src, arc, cls in plan:
            z.write(src, arc); w.writerow([arc, cls, str(src)])
        z.writestr("labels.csv", "\ufeff" + buf.getvalue())
    tmp.rename(d / f"{eid}.zip")
    return {"id": eid, "files": len(plan), "bytes": total_bytes, "skipped": skipped}


@router.get("/export/zip/{eid}")
def export_zip_download(eid: str, request: Request, _auth: None = Depends(authenticated)):
    from starlette.background import BackgroundTask
    if not _EXPORT_ID.match(eid):
        raise HTTPException(400, "bad export id")
    f = request.app.state.settings.data_dir / "exports" / f"{eid}.zip"
    if not f.is_file():
        raise HTTPException(404, "this ZIP is gone: export again")
    return FileResponse(f, media_type="application/zip", filename="exported-classes.zip", background=BackgroundTask(lambda: f.unlink(missing_ok=True)))


# ------------------------------------------------------------------ network paths: how other computers reach this computer's folders (for "Copy path")
@router.get("/netpaths")
def get_netpaths(request: Request, _auth: None = Depends(authenticated)):
    data, _saved = request.app.state.db.load_blob("netpaths")
    return {"maps": (data or {}).get("maps", [])}


@router.put("/netpaths", dependencies=[Depends(local_admin)])
def put_netpaths(body: dict, request: Request):
    raw = body.get("maps")
    if not isinstance(raw, list) or len(raw) > 50:
        raise HTTPException(400, "maps must be a list of at most 50 entries")
    maps = []
    for m in raw:
        if not isinstance(m, dict) or not isinstance(m.get("local"), str) or not isinstance(m.get("network"), str):
            raise HTTPException(400, "each entry needs a local and a network path")
        local, network = m["local"].strip(), m["network"].strip()
        if local and network and len(local) <= 1024 and len(network) <= 1024:
            maps.append({"local": local, "network": network})
    request.app.state.db.save_blob("netpaths", {"maps": maps})
    return {"maps": maps}


# ------------------------------------------------------------------ class suggestions (never labels anything by itself)
@router.get("/suggest/status")
def suggest_status(request: Request, _auth: None = Depends(authenticated)):
    return {"available": request.app.state.suggester.available}


@router.post("/suggest")
def suggest_class(body: dict, request: Request, roots=Depends(get_roots)):
    sg = request.app.state.suggester
    raw = body.get("paths")
    if not isinstance(raw, list) or not raw or len(raw) > 8 or not all(isinstance(x, str) for x in raw):
        raise HTTPException(400, "paths must be a list of 1 to 8 picture paths")
    if not sg.available:
        raise HTTPException(503, "class suggestions are not set up on this computer")
    ok = [str(src) for _raw, src, why in _pictures(raw, roots) if src is not None and why is None]
    if not ok:
        raise HTTPException(400, "none of these are pictures in your authorised folders")
    return sg.suggest(ok)


@router.post("/learn")
def learn_class(body: dict, request: Request, roots=Depends(get_roots)):
    """The person put pictures in a class: remember it, so the next scan gets similar pictures right. Runs in the background."""
    sg = request.app.state.suggester
    raw, name = body.get("paths"), " ".join(str(body.get("class", "")).split())[:40]
    if not isinstance(raw, list) or not raw or len(raw) > 5000 or not all(isinstance(x, str) for x in raw) or not re.fullmatch(r"[\w -]+", name):
        raise HTTPException(400, "paths and a class name are needed")
    if not sg.available:
        raise HTTPException(503, "class suggestions are not set up on this computer")
    ok = [str(src) for _raw, src, why in _pictures(raw, roots) if src is not None and why is None]
    if ok:
        threading.Thread(target=lambda: [sg.learn(ok[i:i + 64], name) for i in range(0, len(ok), 64)], daemon=True).start()
    return {"queued": len(ok)}


# ------------------------------------------------------------------ the class names used for labelling (the same list on every computer)
@router.get("/classes")
def get_classes(request: Request, _auth: None = Depends(authenticated)):
    data, _saved = request.app.state.db.load_blob("classes")
    return {"classes": (data or {}).get("classes")}          # null = nothing saved yet: the page uses its default list


@router.put("/classes")
def put_classes(body: dict, request: Request, _auth: None = Depends(authenticated)):
    raw = body.get("classes")
    if not isinstance(raw, list) or len(raw) > 100:
        raise HTTPException(400, "classes must be a list of at most 100 names")
    names: list[str] = []
    for x in raw:
        n = " ".join(str(x).split())[:40]
        if n and n.lower() not in {y.lower() for y in names}:
            names.append(n)
    request.app.state.db.save_blob("classes", {"classes": names})
    return {"classes": names}


# ------------------------------------------------------------------ saved labelling work (groups you made, moves, "done" marks) for a folder
@router.get("/work")
def get_work(request: Request, path: str, roots=Depends(get_roots)):
    data, saved = request.app.state.db.load_blob("session:" + str(safe_path(path, roots)))
    return {"data": data, "saved": saved}


@router.put("/work")
def put_work(body: dict, request: Request, roots=Depends(get_roots)):
    folder = str(safe_path(str(body.get("path", "")), roots))
    data = body.get("data")
    if not isinstance(data, dict) or len(str(data)) > 8_000_000:
        raise HTTPException(400, "nothing to save, or too large")
    request.app.state.db.save_blob("session:" + folder, data)
    return {"ok": True}


# ------------------------------------------------------------------ tree & images
@router.get("/tree")
def tree(path: str, roots=Depends(get_roots)):
    p = safe_path(path, roots)
    if not p.is_dir():
        raise HTTPException(404, "folder not found")
    return {"path": str(p), "children": fs.tree_children(p)}


@router.get("/folder")
def folder_summary(path: str, recursive: bool = False, roots=Depends(get_roots)):
    p = safe_path(path, roots)
    if not p.is_dir():
        raise HTTPException(404, "folder not found")
    items = fs.scan_images(p, recursive)
    return {"path": str(p), "total": len(items), "bytes": sum(i["size"] for i in items)}


def _filtered(p: Path, recursive: bool, ext, q, sort, order):
    items = fs.scan_images(p, recursive)
    if ext:
        wanted = {e.strip().lower().lstrip(".") for e in ext.split(",") if e.strip()}
        items = [i for i in items if i["ext"] in wanted]
    if q:
        ql = q.lower()
        items = [i for i in items if ql in i["name"].lower()]
    return fs.sort_items(items, sort, order)


@router.get("/image-paths")
def image_paths(path: str, recursive: bool = False, sort: str = "name", order: str = "asc", ext: str | None = None, q: str | None = None,
                roots=Depends(get_roots)):
    """Every path matching the current filter (used by Select All across pages). Paths only - no metadata."""
    p = safe_path(path, roots)
    if not p.is_dir():
        raise HTTPException(404, "folder not found")
    items = _filtered(p, recursive, ext, q, sort, order)
    return {"total": len(items), "paths": [i["path"] for i in items]}


@router.get("/images")
def list_images(request: Request, path: str, recursive: bool = False, offset: int = Query(0, ge=0), limit: int = Query(200, ge=1),
                sort: str = "name", order: str = "asc", ext: str | None = None, q: str | None = None, refresh: bool = False,
                roots=Depends(get_roots)):
    p = safe_path(path, roots)
    if not p.is_dir():
        raise HTTPException(404, "folder not found")
    limit = min(limit, request.app.state.settings.max_page_size)
    if refresh:
        fs.invalidate_listing_cache()
    everything = fs.scan_images(p, recursive)
    ext_counts: dict[str, int] = {}
    for i in everything:
        ext_counts[i["ext"]] = ext_counts.get(i["ext"], 0) + 1
    items = _filtered(p, recursive, ext, q, sort, order)
    page = items[offset:offset + limit]
    db = request.app.state.db
    cached = db.get_meta([(i["path"], i["size"], i["mtime_ns"]) for i in page])
    fresh, out = [], []
    for i in page:
        m = cached.get(i["path"])
        if m is None:
            h = imgu.read_header(Path(i["path"]))
            m = {"path": i["path"], "size": i["size"], "mtime_ns": i["mtime_ns"], **h}
            fresh.append(m)
        out.append({**i, "rel": os.path.relpath(i["dir"], p), "width": m["width"], "height": m["height"], "format": m["format"], "error": m["error"]})
    db.put_meta(fresh)
    return {"folder": str(p), "total": len(items), "offset": offset, "limit": limit, "ext_counts": ext_counts, "items": out}


def _image_file(path: str, roots) -> Path:
    p = safe_path(path, roots)
    if p.suffix.lower() not in IMAGE_EXTENSIONS:
        raise HTTPException(415, "not an image type this app serves")
    if not p.is_file():
        raise HTTPException(404, "file not found")
    return p


@router.get("/image")
def get_image(path: str, roots=Depends(get_roots)):
    p = _image_file(path, roots)
    mt = mimetypes.guess_type(p.name)[0] or "application/octet-stream"
    return FileResponse(p, media_type=mt, headers={"Cache-Control": "private, max-age=3600", "X-Content-Type-Options": "nosniff"})


@router.get("/thumb")
def get_thumb(request: Request, path: str, px: int = Query(192, ge=32), v: str = "", roots=Depends(get_roots)):
    s = request.app.state.settings
    px = min(px, s.max_thumb_size)
    p = _image_file(path, roots)
    st = p.stat()
    key = hashlib.sha1(f"{p}|{st.st_size}|{st.st_mtime_ns}|{px}".encode()).hexdigest()
    dst = s.thumb_dir / key[:2] / f"{key}.jpg"
    if not dst.exists():
        try:
            imgu.make_thumbnail(p, dst, px)
        except Exception as e:
            return JSONResponse({"detail": f"cannot decode image: {type(e).__name__}"}, status_code=415)
    return FileResponse(dst, media_type="image/jpeg", headers={"Cache-Control": "private, max-age=86400", "X-Content-Type-Options": "nosniff"})


@router.get("/image/info")
def image_info(request: Request, path: str, hash: bool = True, roots=Depends(get_roots)):
    p = _image_file(path, roots)
    st = p.stat()
    h = imgu.read_header(p)
    info = {"path": str(p), "name": p.name, "folder": str(p.parent), "size": st.st_size, "mtime_ns": st.st_mtime_ns,
            "ext": p.suffix.lower().lstrip("."), **h}
    if hash:
        try:
            info["sha256"] = imgu.sha256_file(p)
        except OSError as e:
            info["sha256"] = None
            info["hash_error"] = str(e)
    return info


# ------------------------------------------------------------------ changing files (move, copy, delete, rename)
# Every change is confined to authorised folders, never overwrites, is verified, and is logged so it can be undone.
def _pictures(raw_paths, roots):
    """Yield (raw, resolved path or None, skip reason or None) for each requested picture."""
    for raw in dict.fromkeys(raw_paths):
        try:
            src = safe_path(raw, roots)
        except HTTPException:
            yield raw, None, "outside the authorised folders"; continue
        if Path(raw).is_symlink() or src.suffix.lower() not in IMAGE_EXTENSIONS or not src.is_file():
            yield raw, None, "not a picture file"; continue
        yield raw, src, None


def _label(src: Path, roots, with_labels: bool):
    lb = fileops.label_for(src) if with_labels else None
    if lb is None: return None
    try: return safe_path(str(lb), roots)
    except HTTPException: return None


def _finish(db, kind: str, dest, items: list[dict], skipped: list[dict], moved_cache: bool):
    op_id = None
    if items:
        op_id = db.log_op(kind, {"dest": str(dest) if dest else None, "items": items})
        if moved_cache: db.rename_cached([(m["from"], m["to"]) for m in items if m["kind"] == "image"])
        fs.invalidate_listing_cache()
    return {"id": op_id, "kind": kind, "dest": str(dest) if dest else None, "moved": [m for m in items if m["kind"] == "image"],
            "labels": sum(1 for m in items if m["kind"] == "label"), "skipped": skipped}


@router.post("/files/move", dependencies=[Depends(local_admin)])
def move_or_copy(body: MoveBody, request: Request, roots=Depends(get_roots)):
    """Move (or copy) the chosen pictures into one folder, with their label files if asked."""
    db = request.app.state.db
    dest = safe_path(body.dest, roots)
    if not dest.is_dir():
        raise HTTPException(404, "the destination folder does not exist")
    if body.new_folder:
        try: dest = dest / fileops.clean_folder_name(body.new_folder)
        except ValueError as e: raise HTTPException(400, str(e))
        dest.mkdir(exist_ok=True); safe_path(str(dest), roots)
    op = fileops.move_one if body.mode == "move" else fileops.copy_one
    items, skipped = [], []
    for raw, src, why in _pictures(body.paths, roots):
        if why: skipped.append({"path": raw, "reason": why}); continue
        if body.mode == "move" and src.parent == dest:
            skipped.append({"path": raw, "reason": "already in that folder"}); continue
        lb = _label(src, roots, body.with_labels)
        try:
            new = op(src, dest, fileops.export_name(src, body.name_suffix) if body.name_suffix else None)
        except (OSError, ValueError) as e:
            skipped.append({"path": raw, "reason": str(e)}); continue
        items.append({"kind": "image", "from": str(src), "to": str(new), "renamed": new.name != src.name})
        if lb is not None:
            try:
                newl = op(lb, fileops.label_dest(src, dest), new.stem + lb.suffix if body.name_suffix else None)
                items.append({"kind": "label", "from": str(lb), "to": str(newl), "renamed": newl.name != lb.name})
            except OSError as e:
                skipped.append({"path": str(lb), "reason": "label: " + str(e)})
    return _finish(db, body.mode, dest, items, skipped, body.mode == "move")


@router.post("/files/delete", dependencies=[Depends(local_admin)])
def delete_files(body: DeleteBody, request: Request, roots=Depends(get_roots)):
    """Send pictures to the Trash (not erased: the Files app can restore them, and so can Undo)."""
    items, skipped = [], []
    for raw, src, why in _pictures(body.paths, roots):
        if why: skipped.append({"path": raw, "reason": why}); continue
        lb = _label(src, roots, body.with_labels)
        try:
            tgt, info = fileops.trash_one(src)
        except OSError as e:
            skipped.append({"path": raw, "reason": str(e)}); continue
        items.append({"kind": "image", "from": str(src), "to": str(tgt), "info": str(info)})
        if lb is not None:
            try:
                tl, il = fileops.trash_one(lb); items.append({"kind": "label", "from": str(lb), "to": str(tl), "info": str(il)})
            except OSError as e:
                skipped.append({"path": str(lb), "reason": "label: " + str(e)})
    return _finish(request.app.state.db, "delete", None, items, skipped, False)


@router.post("/files/rename", dependencies=[Depends(local_admin)])
def rename_file(body: RenameBody, request: Request, roots=Depends(get_roots)):
    src = safe_path(body.path, roots)
    if src.suffix.lower() not in IMAGE_EXTENSIONS or not src.is_file() or Path(body.path).is_symlink():
        raise HTTPException(400, "not a picture file")
    try: name = fileops.clean_folder_name(body.new_name)
    except ValueError: raise HTTPException(400, "a name cannot be empty or contain slashes")
    if Path(name).suffix.lower() != src.suffix.lower(): name += src.suffix        # keep the picture's type
    target = src.with_name(name)
    if target == src: raise HTTPException(400, "that is already its name")
    if target.exists() or target.is_symlink(): raise HTTPException(409, "a file with that name already exists here")
    lb = _label(src, roots, body.with_labels); lbt = lb.with_name(Path(name).stem + ".txt") if lb else None
    if lbt is not None and (lbt.exists() or lbt.is_symlink()): raise HTTPException(409, "a label file with that name already exists here")
    src.rename(target); items = [{"kind": "image", "from": str(src), "to": str(target)}]
    if lb is not None and lbt is not None:
        lb.rename(lbt); items.append({"kind": "label", "from": str(lb), "to": str(lbt)})
    return _finish(request.app.state.db, "rename", target.parent, items, [], True)


@router.post("/files/mkdir", dependencies=[Depends(local_admin)])
def make_folder(body: MkdirBody, roots=Depends(get_roots)):
    """Make a new, empty folder inside an authorised folder. It never replaces anything."""
    parent = safe_path(body.parent, roots)
    if not parent.is_dir(): raise HTTPException(404, "the folder does not exist")
    try: name = fileops.clean_folder_name(body.name)
    except ValueError as e: raise HTTPException(400, str(e))
    target = parent / name
    if target.exists() or target.is_symlink(): raise HTTPException(409, "something with that name already exists here")
    safe_path(str(target), roots)
    target.mkdir()
    fs.invalidate_listing_cache()
    return {"path": str(target)}


@router.post("/ops/{op_id}/undo", dependencies=[Depends(local_admin)])
def undo_op(op_id: int, request: Request, roots=Depends(get_roots)):
    """Reverse an earlier change. A name clash gets a numbered name instead of an overwrite."""
    db = request.app.state.db
    op = db.get_op(op_id)
    if op is None:
        raise HTTPException(404, "no such operation")
    if op["undone"]:
        raise HTTPException(409, "this was already undone")
    kind = op["kind"]; restored, failed = 0, []
    for it in op["detail"]["items"]:
        if it.get("restored"):
            restored += 1; continue
        try:
            cur = Path(it["to"]).resolve(strict=False) if kind == "delete" else safe_path(it["to"], roots)
            orig = safe_path(it["from"], roots)
            if not cur.is_file():
                raise OSError("the file is no longer there")
            if kind == "copy":                                   # undoing a copy puts the copy in the Trash
                tgt, info = fileops.trash_one(cur); it["back"] = str(tgt)
            else:
                orig.parent.mkdir(parents=True, exist_ok=True)
                if orig.exists():
                    back = fileops.move_one(cur, orig.parent)
                else:
                    size = cur.stat().st_size; shutil.move(str(cur), str(orig)); back = orig
                    if not orig.is_file() or orig.stat().st_size != size: raise OSError("the file did not arrive intact")
                it["back"] = str(back)
                if kind == "delete" and it.get("info"): Path(it["info"]).unlink(missing_ok=True)
                if it["kind"] == "image": db.rename_cached([(str(cur), str(back))])
            it["restored"] = True; restored += 1
        except (OSError, HTTPException) as e:
            failed.append({"path": it["to"], "reason": e.detail if isinstance(e, HTTPException) else str(e)})
    db.update_op(op_id, op["detail"], undone=not failed)
    fs.invalidate_listing_cache()
    return {"restored": restored, "failed": failed}


@router.get("/ops")
def list_ops(request: Request):
    return request.app.state.db.list_ops()


# ---- Find Similar Vehicles: a background search, polled by the page ---------------------------------
@router.post("/similar")
def start_similar(body: dict, request: Request, roots=Depends(get_roots)):
    import threading, uuid
    def clean(v):
        if not isinstance(v, list) or len(v) > 20000: raise HTTPException(400, "bad list of pictures")
        return [str(safe_path(str(x), roots)) for x in v]
    queries, pool = clean(body.get("queries")), clean(body.get("pool"))
    st = request.app.state
    jobs = getattr(st, "similar_jobs", None)
    if jobs is None: jobs = st.similar_jobs = {}
    for k in list(jobs)[:-9]: jobs.pop(k, None)
    jid = uuid.uuid4().hex[:12]; job = jobs[jid] = {"status": "running", "done": 0, "total": 1, "pairs": [], "error": None}
    def tick(d, t): job["done"], job["total"] = d, max(1, t)
    def run():
        try: job["pairs"] = sim.find_similar(st.db, queries, pool, tick, None, getattr(st, "suggester", None)); job["status"] = "done"
        except Exception as e: job["status"], job["error"] = "error", str(e) or type(e).__name__
    threading.Thread(target=run, daemon=True).start()
    return {"id": jid}


@router.get("/similar/{jid}")
def similar_status(jid: str, request: Request):
    job = getattr(request.app.state, "similar_jobs", {}).get(jid)
    if not job: raise HTTPException(404, "no such search")
    return job
