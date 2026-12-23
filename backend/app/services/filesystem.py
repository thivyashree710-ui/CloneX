"""Read-only filesystem services: folder tree, directory picker, image listing. (Mutating operations arrive in phase 3.)"""
from __future__ import annotations
import os, threading, time
from pathlib import Path
from ..core.config import IMAGE_EXTENSIONS

_LIST_TTL = 30.0
_list_cache: dict[tuple[str, bool], tuple[float, list[dict]]] = {}
_list_lock = threading.Lock()


def is_hidden(name: str) -> bool:
    return name.startswith(".")


def list_subdirs(path: Path, show_hidden: bool = False) -> list[os.DirEntry]:
    out = []
    try:
        with os.scandir(path) as it:
            for e in it:
                try:
                    if e.is_dir(follow_symlinks=False) and (show_hidden or not is_hidden(e.name)):
                        out.append(e)
                except OSError:
                    continue
    except (PermissionError, FileNotFoundError, NotADirectoryError, OSError):
        return []
    out.sort(key=lambda e: e.name.lower())
    return out


def count_dir(path: Path) -> tuple[int, bool]:
    """(number of image files directly inside, has_subfolders). Symlinks are ignored."""
    n, sub = 0, False
    try:
        with os.scandir(path) as it:
            for e in it:
                try:
                    if e.is_dir(follow_symlinks=False):
                        if not is_hidden(e.name):
                            sub = True
                    elif e.is_file(follow_symlinks=False) and os.path.splitext(e.name)[1].lower() in IMAGE_EXTENSIONS:
                        n += 1
                except OSError:
                    continue
    except OSError:
        pass
    return n, sub


def tree_children(path: Path) -> list[dict]:
    res = []
    for e in list_subdirs(path):
        n, sub = count_dir(Path(e.path))
        res.append({"name": e.name, "path": e.path, "image_count": n, "has_children": sub})
    return res


def picker_children(path: Path, show_hidden: bool = False) -> dict:
    """Directory-only listing used by the 'Open Folder' dialog (names of folders, never file contents)."""
    dirs = [{"name": e.name, "path": e.path} for e in list_subdirs(path, show_hidden)]
    parent = str(path.parent) if path.parent != path else None
    return {"path": str(path), "parent": parent, "dirs": dirs}


def scan_images(folder: Path, recursive: bool) -> list[dict]:
    """All image files in `folder` (optionally recursive). Cheap stat-only pass; no pixel decoding."""
    key = (str(folder), recursive)
    now = time.time()
    with _list_lock:
        hit = _list_cache.get(key)
        if hit and now - hit[0] < _LIST_TTL:
            return hit[1]
    items: list[dict] = []
    stack = [folder]
    while stack:
        d = stack.pop()
        try:
            with os.scandir(d) as it:
                for e in it:
                    try:
                        if e.is_dir(follow_symlinks=False):
                            if recursive and not is_hidden(e.name):
                                stack.append(Path(e.path))
                        elif e.is_file(follow_symlinks=False):
                            ext = os.path.splitext(e.name)[1].lower()
                            if ext in IMAGE_EXTENSIONS:
                                st = e.stat(follow_symlinks=False)
                                items.append({"path": e.path, "name": e.name, "dir": str(d), "ext": ext.lstrip("."),
                                              "size": st.st_size, "mtime_ns": st.st_mtime_ns})
                    except OSError:
                        continue
        except OSError:
            continue
    with _list_lock:
        if len(_list_cache) > 32:
            _list_cache.clear()
        _list_cache[key] = (now, items)
    return items


def invalidate_listing_cache() -> None:
    with _list_lock:
        _list_cache.clear()


def natural_key(s: str):
    import re
    return [int(t) if t.isdigit() else t.lower() for t in re.split(r"(\d+)", s)]


def sort_items(items: list[dict], sort: str, order: str) -> list[dict]:
    rev = order == "desc"
    if sort == "size":
        key = lambda i: (i["size"], natural_key(i["name"]))
    elif sort == "mtime":
        key = lambda i: (i["mtime_ns"], natural_key(i["name"]))
    elif sort == "type":
        key = lambda i: (i["ext"], natural_key(i["name"]))
    elif sort == "folder":
        key = lambda i: (natural_key(i["dir"]), natural_key(i["name"]))
    else:
        key = lambda i: natural_key(i["name"])
    return sorted(items, key=key, reverse=rev)


# ------------------------------------------------------------------ places for the Open Folder dialog
def _gvfs_dirs() -> list[Path]:
    base = Path(os.environ.get("XDG_RUNTIME_DIR") or f"/run/user/{os.getuid()}") / "gvfs" if hasattr(os, "getuid") else None
    try:
        return sorted(p for p in base.iterdir() if p.is_dir()) if base and base.is_dir() else []
    except OSError:
        return []


def _gvfs_label(name: str) -> tuple[str, str]:
    """'smb-share:server=10.0.0.2,share=dataset' -> ('dataset on 10.0.0.2', 'network')."""
    kind, _, rest = name.partition(":")
    opts = dict(kv.split("=", 1) for kv in rest.split(",") if "=" in kv)
    if kind == "smb-share":
        return f"{opts.get('share', name)} on {opts.get('server', '?')}", "network"
    if kind in ("sftp", "ftp", "dav", "davs", "nfs", "afp-volume"):
        return f"{opts.get('host') or opts.get('server') or name} ({kind})", "network"
    if kind in ("mtp", "gphoto2"):
        return f"Phone or camera ({opts.get('host', name)})", "device"
    return name, "network"


def places() -> dict:
    """Quick links for the folder chooser: the person's own folders, drives, and network locations that are connected to this computer."""
    home = Path.home()
    out: dict[str, list[dict]] = {"places": [], "drives": [], "network": []}
    for label, sub in (("Home", ""), ("Desktop", "Desktop"), ("Documents", "Documents"), ("Downloads", "Downloads"), ("Pictures", "Pictures")):
        p = home / sub if sub else home
        if p.is_dir():
            out["places"].append({"name": label, "path": str(p)})
    if os.name == "nt":
        import string
        for L in string.ascii_uppercase:
            if os.path.exists(f"{L}:\\"):
                out["drives"].append({"name": f"Drive {L}:", "path": f"{L}:\\"})
    else:
        out["drives"].append({"name": "Computer (all files)", "path": "/"})
        seen: set[str] = set()
        try:
            lines = Path("/proc/mounts").read_text().splitlines()
        except OSError:
            lines = []
        for ln in lines:
            parts = ln.split()
            if len(parts) < 3: continue
            src, mp, typ = parts[0], parts[1].replace("\\040", " "), parts[2]
            if typ in ("cifs", "smb3", "nfs", "nfs4", "fuse.sshfs", "fuse.rclone") and mp not in seen:
                seen.add(mp); out["network"].append({"name": f"{os.path.basename(mp) or mp} ({src})", "path": mp})
            elif mp.startswith(("/media/", "/run/media/", "/mnt/")) and mp not in seen and os.path.isdir(mp):
                seen.add(mp); out["drives"].append({"name": os.path.basename(mp), "path": mp})
        for g in _gvfs_dirs():
            label, kind = _gvfs_label(g.name)
            out["network" if kind != "device" else "drives"].append({"name": label, "path": str(g)})
    return out


def resolve_network_path(raw: str) -> Path | None:
    """Turn a pasted Windows/URL path such as \\\\10.0.0.2\\dataset\\pics or smb://10.0.0.2/dataset/pics into the folder it is mounted at on this computer.
    Returns None when it is not a network path; raises FileNotFoundError when it is one that is not connected."""
    s = raw.strip().strip('"')
    if s.startswith("\\\\"):
        parts = [x for x in s.replace("\\", "/").split("/") if x]
    elif s.lower().startswith(("smb://", "cifs://")):
        parts = [x for x in s.split("://", 1)[1].split("/") if x]
    else:
        return None
    if os.name == "nt":
        return Path("\\\\" + "\\".join(parts))
    if len(parts) < 2:
        raise FileNotFoundError("Type the share too, like \\\\server\\share\\folder")
    server, share, rest = parts[0].lower(), parts[1].lower(), parts[2:]
    for g in _gvfs_dirs():
        if g.name.startswith("smb-share:"):
            o = dict(kv.split("=", 1) for kv in g.name.split(":", 1)[1].split(",") if "=" in kv)
            if o.get("server", "").lower() == server and o.get("share", "").lower() == share:
                return g.joinpath(*rest)
    try:
        for ln in Path("/proc/mounts").read_text().splitlines():
            p = ln.split()
            if len(p) > 2 and p[2] in ("cifs", "smb3") and p[0].lower().lstrip("/").split("/")[:2] == [server, share]:
                return Path(p[1].replace("\\040", " ")).joinpath(*rest)
    except OSError:
        pass
    raise FileNotFoundError(f"This computer is not connected to \\\\{parts[0]}\\{parts[1]} yet. Open smb://{parts[0]}/{parts[1]} in the Files app (Other Locations), sign in once, then try again.")
