# Duplicate Finder (local) - Phase 1

A local, offline web app for browsing image folders, inspecting images and (in the next phases) finding duplicates and organising ML datasets, inspired by VisiPics.
Everything runs on your PC: the Python backend listens on `127.0.0.1` only, images are never uploaded.

**Status: Phase 1 complete and verified.** Phases 2-4 are laid out below; their toolbar buttons are visible but disabled and labelled, so nothing pretends to work yet.

| Phase | Scope | State |
|---|---|---|
| 1 | Dashboard, folder authorisation + browser, thumbnail gallery (grid/list, virtual scroll), filters, sort, selection, preview/zoom, SHA-256 on demand | **done** |
| 2 | Exact (SHA-256) and perceptual (pHash/dHash/aHash) duplicate detection, grouping, side-by-side comparison, scan progress/cancel | next |
| 3 | Move / copy / rename / delete with undo + operation log, class folders, YOLO image+label pairs | planned |
| 4 | SSIM, optional DINOv2 + FAISS, incremental scan cache tuning | planned |

## Run
```bash
./start.sh            # Linux / macOS      (Windows: start.bat)
./start.sh --root ~/Pictures --root /data/dataset     # optional: pre-authorise folders
./start.sh --no-browser --port 8800
```
First run creates `.venv`, installs `requirements.txt`, and builds the UI (needs Node.js 20+ and internet once). The browser opens automatically at a URL that carries a one-time token; if it does not, copy the URL printed in the terminal.

## Using it
1. **Open Folder...** browses the server-side folder list (names only). Choosing a folder *authorises* it; the API can only touch authorised folders. Manage them in Settings.
2. The tree shows image counts. Click a folder to list its images; tick **Subfolders** to include everything below.
3. Click an image for details; double-click (or Enter) to inspect at full size (wheel/+/- zoom, drag to pan, arrows to step, Esc to close).
4. Select with the checkbox, Ctrl/Shift-click, Space, Ctrl+A (works across the whole folder, not only loaded thumbnails). Arrow keys move the focus.
5. Filter by extension / file name, sort by name (natural order), size, date, type or folder.

## Safety model
- Server binds to `127.0.0.1`; requests need the per-launch token (HttpOnly, SameSite=Strict cookie) and a localhost `Host` header (blocks other websites and DNS rebinding).
- Every path is resolved (symlinks included) and must be inside an authorised folder. Symlinks are never listed or followed.
- Only image types are served (SVG is excluded on purpose). Phase 1 never modifies, moves or deletes any user file: thumbnails and the SQLite cache live in this project (`thumbnails/`, `data/`).
- The folder picker lists directory *names* only, so the token is the access control for it. Authorising `/` is refused.

## Layout
```
backend/app/{api,core,database,services,models,utils}   FastAPI app (routes in api/routes.py, path security in core/security.py)
backend/tests                                            pytest, real image files
frontend/src/{components,pages,hooks,services,types}     React + TypeScript + Tailwind
thumbnails/  cache/  data/                               generated files (git-ignored)
```
Dev mode: `cd backend && ../.venv/bin/python run.py --no-browser` then `cd frontend && npm run dev` and open `http://127.0.0.1:5173/auth?token=<printed token>` (set `DIF_TOKEN=dev` for a fixed token).

## Tests
```bash
cd backend && ../.venv/bin/python -m pytest -q tests
```
Covers authentication, host check, path traversal and symlink escape, root management, tree/listing/pagination/sorting/filtering, corrupt and unsupported files, metadata-cache invalidation, thumbnails (cached, alpha PNG, corrupt), SHA-256, and a 3,000-file listing.
Browser end-to-end checks used a real headless browser against the running server (folder dialog, tree, selection across pages, filters, list/grid, lightbox, keyboard navigation).

## Known limits (Phase 1)
- Sorting by pixel dimensions is not offered (it would require decoding every header up front); size/date/name/type/folder are.
- HEIC/AVIF files are listed but their thumbnails need extra Pillow plugins.
- Folder listings are cached for 30 s; use the refresh button after changing files outside the app.

## Design system
Dark, dense desktop-tool UI. Tokens live in `frontend/src/index.css`: cool-tinted neutral surfaces (app < panel < raised < hover), one blue accent, text colours checked for WCAG AA contrast, a varied radius scale (2/4/6/10 px), layered tinted shadows, and 150-250 ms ease-out motion on opacity/transform only (disabled under `prefers-reduced-motion`). Fonts (Geist, Geist Mono) are bundled, so the app stays offline-capable. Principles adapted from the open-source "premium-web-design" agent skill, kept compact on purpose for a file-manager workflow.
