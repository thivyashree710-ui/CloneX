"""Path authorisation and request authentication.

Threat model: the server listens on 127.0.0.1 only, but any web page open in the user's browser can still send requests to it.
Defences: (1) random per-launch token delivered once through the launch URL and stored in a SameSite=Strict HttpOnly cookie,
(2) Host header allow-list (blocks DNS rebinding), (3) every filesystem path is resolved and must lie inside an authorised root.
"""
from __future__ import annotations
import hmac, os, socket
from pathlib import Path
from fastapi import HTTPException, Request

COOKIE_NAME = "dif_session"


class PathNotAllowed(Exception):
    pass


def resolve_inside(path: str | os.PathLike, roots: list[Path]) -> Path:
    """Return the fully resolved path if it is a root or lies inside one (symlinks are resolved first, so a link that escapes a root is rejected)."""
    if path is None or str(path).strip() == "" or "\x00" in str(path):
        raise PathNotAllowed("empty or invalid path")
    try:
        p = Path(path).expanduser().resolve(strict=False)
    except (OSError, RuntimeError, ValueError) as e:
        raise PathNotAllowed(f"cannot resolve path: {e}")
    for r in roots:
        if p == r or r in p.parents:
            return p
    raise PathNotAllowed("path is outside the authorised folders")


LOOPBACK = {"127.0.0.1", "::1", "localhost", "testclient"}


def authenticated(request: Request) -> None:
    settings = request.app.state.settings
    if settings.lan:
        # No token on a trusted network, but still refuse cross-site writes (a page on another origin poking the API).
        origin = request.headers.get("origin")
        if request.method not in ("GET", "HEAD") and origin and origin.split("://", 1)[-1].lower() != (request.headers.get("host") or "").lower():
            raise HTTPException(status_code=403, detail="cross-origin request refused")
        return
    host = (request.headers.get("host") or "").lower()
    allowed = {f"127.0.0.1:{settings.port}", f"localhost:{settings.port}", "127.0.0.1", "localhost", "testserver"}
    if host not in allowed:
        raise HTTPException(status_code=403, detail="bad host header")
    supplied = request.cookies.get(COOKIE_NAME) or request.headers.get("x-dif-token") or ""
    if not hmac.compare_digest(supplied.encode(), settings.token.encode()):
        raise HTTPException(status_code=401, detail="not authenticated - open the app from the launch URL")


def is_this_computer(addr: str) -> bool:
    """True for loopback and for any address that belongs to this machine (e.g. its own Wi-Fi IP).
    Binding a socket only succeeds for a local address, so a device elsewhere on the network can never pass."""
    if addr in LOOPBACK:
        return True
    try:
        fam = socket.AF_INET6 if ":" in addr else socket.AF_INET
        with socket.socket(fam, socket.SOCK_STREAM) as s:
            s.bind((addr, 0))
        return True
    except (OSError, ValueError):
        return False


def local_admin(request: Request) -> None:
    """Choosing which folders are authorised is only allowed from the computer running the app.
    Without this, anyone on the network could authorise a folder like /home and browse it."""
    settings = request.app.state.settings
    if settings.lan and not is_this_computer(request.client.host if request.client else ""):
        raise HTTPException(status_code=403, detail="Folders can only be added or removed on the computer that runs Duplicate Finder.")
