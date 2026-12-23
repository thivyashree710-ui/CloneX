"""Runtime configuration. Everything is overridable by environment variables so tests can use temp dirs."""
from __future__ import annotations
import os, secrets
from dataclasses import dataclass, field
from pathlib import Path

PROJECT_DIR = Path(__file__).resolve().parents[3]

IMAGE_EXTENSIONS = {".jpg", ".jpeg", ".png", ".bmp", ".tif", ".tiff", ".webp", ".gif", ".jfif", ".ppm", ".pgm", ".ico", ".avif", ".heic"}
# Formats Pillow can decode out of the box (avif/heic need plugins); they are still listed, but thumbnails may fail gracefully.


@dataclass
class Settings:
    data_dir: Path = field(default_factory=lambda: Path(os.environ.get("DIF_DATA_DIR", PROJECT_DIR / "data")))
    thumb_dir: Path = field(default_factory=lambda: Path(os.environ.get("DIF_THUMB_DIR", PROJECT_DIR / "thumbnails")))
    cache_dir: Path = field(default_factory=lambda: Path(os.environ.get("DIF_CACHE_DIR", PROJECT_DIR / "cache")))
    frontend_dist: Path = field(default_factory=lambda: Path(os.environ.get("DIF_FRONTEND_DIST", PROJECT_DIR / "frontend" / "dist")))
    # LAN mode (opt-in): listen on the local network, no login token. Adding/removing folders stays limited to the host computer.
    lan: bool = field(default_factory=lambda: os.environ.get("DIF_LAN") == "1")
    host: str = "127.0.0.1"
    port: int = int(os.environ.get("DIF_PORT", "8765"))
    token: str = field(default_factory=lambda: os.environ.get("DIF_TOKEN") or secrets.token_urlsafe(24))
    initial_roots: list[str] = field(default_factory=lambda: [p for p in os.environ.get("DIF_ROOTS", "").split(os.pathsep) if p])
    deep_enabled: bool = field(default_factory=lambda: os.environ.get("DIF_DEEP", "1") != "0")   # allow the DINOv2 check (CPU, local model)
    thumb_size_default: int = 192
    max_page_size: int = 500
    max_thumb_size: int = 1024

    @property
    def db_path(self) -> Path:
        return self.data_dir / "duplicate_finder.sqlite3"

    def ensure_dirs(self) -> None:
        for d in (self.data_dir, self.thumb_dir, self.cache_dir):
            d.mkdir(parents=True, exist_ok=True)
