"""One log file for the whole desktop app (set DIF_LOG_FILE to switch it on; off for the website).
It records start-up facts, every command (scan, add folder, put in class, move ...), what the matching did step by step, and every error with its traceback,
so a problem on any computer can be understood by reading this single file."""
from __future__ import annotations
import logging, os, platform, sys, threading
from pathlib import Path

NAME = "clonex"
MAX_BYTES = 4_000_000          # when it grows past this, only the newest part is kept (still ONE file)
KEEP_BYTES = 1_000_000


def enabled() -> bool:
    return bool(os.environ.get("DIF_LOG_FILE"))


def setup() -> None:
    path = os.environ.get("DIF_LOG_FILE")
    if not path or logging.getLogger(NAME).handlers:
        return
    p = Path(path)
    try:
        p.parent.mkdir(parents=True, exist_ok=True)
        if p.exists() and p.stat().st_size > MAX_BYTES:
            tail = p.read_bytes()[-KEEP_BYTES:]
            p.write_bytes(b"... (older lines removed)\n" + tail[tail.find(b"\n") + 1:])
        h = logging.FileHandler(p, encoding="utf-8")
    except OSError:
        return
    h.setFormatter(logging.Formatter("%(asctime)s %(levelname)-7s %(name)s: %(message)s"))
    root = logging.getLogger(NAME); root.setLevel(logging.INFO); root.addHandler(h); root.propagate = False

    def hook(t, v, tb):
        root.critical("uncaught error", exc_info=(t, v, tb))
    sys.excepthook = hook
    threading.excepthook = lambda a: root.critical("uncaught error in thread %s", getattr(a.thread, "name", "?"), exc_info=(a.exc_type, a.exc_value, a.exc_traceback))
    root.info("=== CloneX engine starting (version %s) ===", os.environ.get("DIF_APP_VERSION", "dev"))
    root.info("system: %s | python %s | machine %s | cpus %s", platform.platform(), sys.version.split()[0], platform.machine(), os.cpu_count())
    for mod in ("numpy", "PIL", "imagehash", "scipy", "cv2", "fastapi", "uvicorn", "pydantic"):
        try:
            m = __import__(mod)
            root.info("library %s %s", mod, getattr(m, "__version__", getattr(m, "VERSION", "?")))
        except Exception as e:
            root.error("library %s NOT AVAILABLE: %s: %s", mod, type(e).__name__, e)
    root.info("data folder: %s | deep check: %s", os.environ.get("DIF_DATA_DIR"), os.environ.get("DIF_DEEP"))


def get(name: str = "") -> logging.Logger:
    return logging.getLogger(NAME + ("." + name if name else ""))
