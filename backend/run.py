"""Launcher: starts the API (and the built UI) on 127.0.0.1 and opens the browser with the one-time token URL."""
from __future__ import annotations
import argparse, os, sys, threading, time, webbrowser
from pathlib import Path
import uvicorn
from app.core.config import Settings
from app.main import create_app


def main():
    for n in ("stdout", "stderr"):      # pythonw.exe (Windows auto-start) has no console: uvicorn's logging crashes on None
        if getattr(sys, n) is None: setattr(sys, n, open(Path(__file__).resolve().parents[1] / "clonex-run.log", "a", buffering=1))
    ap = argparse.ArgumentParser(description="Local AI Duplicate Image Finder")
    ap.add_argument("--port", type=int, default=None)
    ap.add_argument("--root", action="append", default=[], help="authorise a folder at startup (repeatable)")
    ap.add_argument("--no-browser", action="store_true")
    ap.add_argument("--lan", action="store_true", help="serve on the local network without a login token (folder changes stay host-only)")
    a = ap.parse_args()
    s = Settings()
    if a.port:
        s.port = a.port
    if a.lan:
        s.lan = True
    s.initial_roots = list(s.initial_roots) + a.root
    app = create_app(s)
    url = f"http://127.0.0.1:{s.port}/auth?token={s.token}"
    if s.lan:
        import subprocess
        import socket
        out = subprocess.run(["hostname", "-I"], capture_output=True, text=True).stdout.split() if os.name != "nt" else socket.gethostbyname_ex(socket.gethostname())[2]
        ips = [i for i in out if "." in i and not i.startswith(("172.", "192.168.122."))]
        print("Duplicate Finder (LAN mode, no login) - open from any device on this network:", flush=True)
        for ip in ips:
            print(f"  http://{ip}:{s.port}/", flush=True)
        print("Folders can only be added or removed on this computer.", flush=True)
        url = f"http://127.0.0.1:{s.port}/"
    else:
        print(f"Duplicate Finder running on http://127.0.0.1:{s.port}  (local only)\nIf the browser does not open, use:\n  {url}", flush=True)
    if not a.no_browser:
        threading.Thread(target=lambda: (time.sleep(1.0), webbrowser.open(url)), daemon=True).start()
    uvicorn.run(app, host="0.0.0.0" if s.lan else "127.0.0.1", port=s.port, log_level="warning")


if __name__ == "__main__":
    main()
