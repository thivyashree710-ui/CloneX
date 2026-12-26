"""Backend entry point for the packaged desktop app (also runs from source: `python desktop_server.py --data-dir X`).

The desktop shell (Tauri) starts this program and reads ONE line from its stdout:
    {"port": 51234, "token": "...", "version": "..."}
It then opens  http://127.0.0.1:<port>/auth?token=<token>  in its window. The server only listens on 127.0.0.1, uses a fresh random port and
a fresh secret token on every launch, and stops by itself if the shell that started it disappears (--parent-pid), so no stray server is left behind.
"""
from __future__ import annotations
import argparse, json, os, socket, sys, threading, time
from pathlib import Path


def default_data_dir() -> Path:
    if sys.platform == "win32":
        return Path(os.environ.get("APPDATA") or Path.home() / "AppData" / "Roaming") / "DuplicateFinder"
    if sys.platform == "darwin":
        return Path.home() / "Library" / "Application Support" / "DuplicateFinder"
    return Path(os.environ.get("XDG_DATA_HOME") or Path.home() / ".local" / "share") / "DuplicateFinder"


def bundled(*parts: str) -> Path:
    """A file shipped inside the PyInstaller bundle (or next to this file when run from source)."""
    base = Path(getattr(sys, "_MEIPASS", Path(__file__).resolve().parent))
    return base.joinpath(*parts)


def pid_alive(pid: int) -> bool:
    if pid <= 0:
        return True
    if sys.platform == "win32":
        import ctypes
        k = ctypes.windll.kernel32
        h = k.OpenProcess(0x1000, False, pid)          # PROCESS_QUERY_LIMITED_INFORMATION
        if not h:
            return False
        code = ctypes.c_ulong()
        ok = k.GetExitCodeProcess(h, ctypes.byref(code)); k.CloseHandle(h)
        return bool(ok) and code.value == 259          # STILL_ACTIVE
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    except PermissionError:
        return True
    return True


def main() -> int:
    ap = argparse.ArgumentParser(description="Duplicate Finder backend for the desktop app")
    ap.add_argument("--data-dir", default=None, help="where the library, thumbnails and cache live (default: the platform's app-data folder)")
    ap.add_argument("--parent-pid", type=int, default=0, help="exit when this process is gone")
    ap.add_argument("--root", action="append", default=[], help="authorise a folder at startup (repeatable)")
    ap.add_argument("--version", action="store_true")
    a = ap.parse_args()
    version = (bundled("VERSION").read_text().strip() if bundled("VERSION").is_file() else "dev")
    if a.version:
        print(version); return 0

    data = Path(a.data_dir) if a.data_dir else default_data_dir()
    os.environ["DIF_DATA_DIR"] = str(data)
    os.environ["DIF_THUMB_DIR"] = str(data / "thumbnails")
    os.environ["DIF_CACHE_DIR"] = str(data / "cache")
    os.environ.setdefault("DIF_LOG_FILE", str(data / "clonex.log"))   # the one log file
    os.environ["DIF_APP_VERSION"] = version                       # so the log says which CloneX version ran
    learned = data / "learned"                                    # class corrections: start from the ones shipped with the app, then this PC adds its own
    shipped = bundled("data", "learned", "learned.npz")
    if shipped.is_file() and not (learned / "learned.npz").is_file():
        learned.mkdir(parents=True, exist_ok=True); (learned / "learned.npz").write_bytes(shipped.read_bytes())
    os.environ["DIF_LEARNED_DIR"] = str(learned)
    os.environ.setdefault("DIF_DEEP", "1")                       # the AI look-alike check: runs on the OpenVINO copy of DINOv2 in data/models (no PyTorch); it turns itself off if that copy is missing
    dist = bundled("frontend_dist")
    if dist.is_dir():
        os.environ["DIF_FRONTEND_DIST"] = str(dist)

    # imported only now, so the environment above is what Settings reads
    import uvicorn
    from app.core.config import Settings
    from app.main import create_app

    s = Settings()
    sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    sock.bind(("127.0.0.1", 0))                                   # the OS picks a free port: no clash with anything else
    s.port = sock.getsockname()[1]
    s.initial_roots = list(s.initial_roots) + a.root
    app = create_app(s)
    server = uvicorn.Server(uvicorn.Config(app, log_level="warning", loop="asyncio", http="h11", ws="none", lifespan="on"))

    def watch():
        while True:
            time.sleep(1.5)
            if a.parent_pid and not pid_alive(a.parent_pid):
                server.should_exit = True
                time.sleep(3); os._exit(0)                        # if a request is stuck, do not wait for it
    if a.parent_pid:
        threading.Thread(target=watch, daemon=True).start()

    def announce():
        while not server.started:
            time.sleep(0.05)
        try:
            from app.services import selftest
            test = selftest.run()
        except Exception as e:
            test = {"ok": False, "problems": [f"Self-test could not run: {type(e).__name__}: {e}"], "notes": []}
        try:
            from app.core import logsetup
            logsetup.get().info("self-test: %s", json.dumps(test))
        except Exception:
            pass
        print(json.dumps({"port": s.port, "token": s.token, "version": version, "selftest": test}), flush=True)
    threading.Thread(target=announce, daemon=True).start()
    server.run(sockets=[sock])
    return 0


if __name__ == "__main__":
    sys.exit(main())
