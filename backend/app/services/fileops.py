"""Moving pictures between folders. Never overwrites: a name clash gets a numbered name. Every move is logged so it can be undone."""
from __future__ import annotations
import os, shutil, time
from pathlib import Path
from urllib.parse import quote


def unique_target(folder: Path, name: str) -> Path:
    t = folder / name
    if not t.exists() and not t.is_symlink():
        return t
    stem, suf = Path(name).stem, Path(name).suffix
    n = 1
    while True:
        t = folder / f"{stem} ({n}){suf}"
        if not t.exists() and not t.is_symlink():
            return t
        n += 1


def move_one(src: Path, dest_dir: Path, name: str | None = None) -> Path:
    """Move src into dest_dir (under `name` if given) and return the new path. Raises OSError if the result cannot be verified."""
    size = src.stat().st_size
    target = unique_target(dest_dir, name or src.name)
    shutil.move(str(src), str(target))
    if not target.is_file() or target.stat().st_size != size or src.exists():
        raise OSError("the file did not arrive intact")
    return target


def clean_folder_name(name: str) -> str:
    n = (name or "").strip()
    if not n or n in (".", "..") or any(c in n for c in "/\\\0") or len(n) > 200:
        raise ValueError("a folder name cannot be empty or contain slashes")
    return n


def copy_one(src: Path, dest_dir: Path, name: str | None = None) -> Path:
    size = src.stat().st_size
    target = unique_target(dest_dir, name or src.name)
    shutil.copy2(str(src), str(target))
    if not target.is_file() or target.stat().st_size != size:
        raise OSError("the copy did not arrive intact")
    return target


def trash_dir() -> Path:
    return Path(os.environ.get("XDG_DATA_HOME") or Path.home() / ".local/share") / "Trash"


def trash_one(src: Path) -> tuple[Path, Path]:
    """Put a file in the desktop Trash (the one the Files app shows), with the note that lets Files restore it."""
    t = trash_dir(); (t / "files").mkdir(parents=True, exist_ok=True); (t / "info").mkdir(exist_ok=True)
    size = src.stat().st_size
    target = unique_target(t / "files", src.name)
    info = t / "info" / (target.name + ".trashinfo")
    info.write_text(f"[Trash Info]\nPath={quote(str(src))}\nDeletionDate={time.strftime('%Y-%m-%dT%H:%M:%S')}\n")
    try:
        shutil.move(str(src), str(target))
        if not target.is_file() or target.stat().st_size != size or src.exists():
            raise OSError("the file could not be moved to the Trash")
    except OSError:
        info.unlink(missing_ok=True); raise
    return target, info


def label_for(img: Path) -> Path | None:
    """The YOLO label that goes with a picture: same name with .txt next to it, or labels/<name>.txt beside an images folder."""
    for c in (img.with_suffix(".txt"), img.parent.parent / "labels" / (img.stem + ".txt") if img.parent.name == "images" else None):
        if c is not None and c.is_file() and not c.is_symlink():
            return c
    return None


def label_dest(img: Path, dest_dir: Path) -> Path:
    """Where a picture's label belongs when the picture goes to dest_dir (an images folder keeps its labels folder in step)."""
    if img.parent.name == "images" and dest_dir.name == "images":
        d = dest_dir.parent / "labels"; d.mkdir(exist_ok=True); return d
    return dest_dir


def export_name(src: Path, cls: str) -> str:
    """Export naming: the old name plus the class, e.g. Image31300-S2724.jpg in class bus -> Image31300-S2724_bus.jpg."""
    return f"{src.stem}_{clean_folder_name(cls)}{src.suffix}"
