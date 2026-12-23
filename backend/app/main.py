from __future__ import annotations
import atexit, secrets, time
from pathlib import Path
from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, RedirectResponse, JSONResponse
from .api.routes import router
from .core.config import Settings
from .core.security import COOKIE_NAME
from .core import logsetup
from .database.db import Database
from .services.suggest import Suggester


def create_app(settings: Settings | None = None) -> FastAPI:
    logsetup.setup()
    settings = settings or Settings()
    settings.ensure_dirs()
    app = FastAPI(title="Duplicate Finder", version="0.1.0", docs_url=None, redoc_url=None, openapi_url=None)
    app.state.settings = settings
    app.state.db = Database(settings.db_path)
    app.state.suggester = Suggester()
    atexit.register(app.state.suggester.stop)          # stop the helper when the server stops
    for r in settings.initial_roots:
        p = Path(r).expanduser()
        if p.is_dir() and p.resolve().parent != p.resolve():
            app.state.db.add_root(str(p.resolve()))

    @app.get("/auth")
    def auth(request: Request, token: str = ""):
        if settings.lan:
            return RedirectResponse("/", status_code=303)
        host = (request.headers.get("host") or "").lower()
        if host.split(":")[0] not in ("127.0.0.1", "localhost", "testserver"):
            raise HTTPException(403, "bad host header")
        if not secrets.compare_digest(token.encode(), settings.token.encode()):
            raise HTTPException(401, "invalid token")
        resp = RedirectResponse("/", status_code=303)
        resp.set_cookie(COOKIE_NAME, settings.token, httponly=True, samesite="strict", path="/")
        return resp

    if logsetup.enabled():
        rlog = logsetup.get("api")
        @app.middleware("http")
        async def _log_requests(request: Request, call_next):
            t0 = time.time(); path = request.url.path
            try:
                resp = await call_next(request)
            except Exception:
                rlog.exception("%s %s crashed", request.method, path); raise
            ms = int((time.time() - t0) * 1000)
            if path.startswith("/api/") and (request.method != "GET" or resp.status_code >= 400):
                (rlog.warning if resp.status_code >= 400 else rlog.info)("%s %s -> %s (%d ms)%s", request.method, path, resp.status_code, ms, (" host=%s origin=%s cookie=%s" % (request.headers.get("host"), request.headers.get("origin"), "yes" if request.cookies else "no")) if resp.status_code in (401, 403) else "")
            return resp

    app.include_router(router)

    dist = settings.frontend_dist
    if dist.is_dir():
        @app.get("/{full_path:path}", include_in_schema=False)
        def spa(full_path: str):
            if full_path.startswith("api/"):
                raise HTTPException(404)
            f = (dist / full_path).resolve()
            if full_path and dist.resolve() in f.parents and f.is_file():
                return FileResponse(f)
            return FileResponse(dist / "index.html", headers={"Cache-Control": "no-store"})
    else:
        @app.get("/", include_in_schema=False)
        def no_ui():
            return JSONResponse({"detail": "frontend not built - run scripts/build_frontend (see README)"}, status_code=503)
    return app
