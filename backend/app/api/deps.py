from __future__ import annotations
from pathlib import Path
from fastapi import Depends, HTTPException, Request
from ..core.security import authenticated, resolve_inside, PathNotAllowed


def get_db(request: Request):
    return request.app.state.db


def get_roots(request: Request, _auth: None = Depends(authenticated)) -> list[Path]:
    roots = []
    for r in request.app.state.db.list_roots():
        p = Path(r["path"])
        if p.is_dir():
            roots.append(p.resolve())
    return roots


def safe_path(path: str, roots: list[Path]) -> Path:
    try:
        return resolve_inside(path, roots)
    except PathNotAllowed as e:
        raise HTTPException(status_code=403, detail=str(e))
