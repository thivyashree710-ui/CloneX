from __future__ import annotations
import hashlib
from pathlib import Path
from PIL import Image, ImageOps, UnidentifiedImageError

Image.MAX_IMAGE_PIXELS = 400_000_000  # decompression-bomb guard: Pillow raises above 2x this; ordinary photos/datasets are far below


def read_header(path: Path) -> dict:
    """Width/height/format without decoding pixel data. Never raises; errors are returned in the dict."""
    try:
        with Image.open(path) as im:
            w, h = im.size
            return {"width": w, "height": h, "format": im.format, "error": None}
    except (UnidentifiedImageError, OSError, ValueError, Image.DecompressionBombError, SyntaxError) as e:
        return {"width": None, "height": None, "format": None, "error": f"{type(e).__name__}: {e}"[:200]}


def make_thumbnail(src: Path, dst: Path, px: int) -> None:
    """Write a JPEG thumbnail whose longest side is `px`. Uses JPEG draft mode so large JPEGs are decoded at reduced size (fast, low RAM)."""
    with Image.open(src) as im:
        try:
            im.draft("RGB", (px * 2, px * 2))
        except Exception:
            pass
        im = ImageOps.exif_transpose(im)
        if im.mode in ("RGBA", "LA") or (im.mode == "P" and "transparency" in im.info):
            bg = Image.new("RGB", im.size, (36, 36, 40))
            im = im.convert("RGBA"); bg.paste(im, mask=im.getchannel("A")); im = bg
        else:
            im = im.convert("RGB")
        im.thumbnail((px, px), Image.LANCZOS)
        dst.parent.mkdir(parents=True, exist_ok=True)
        tmp = dst.with_suffix(".tmp")
        im.save(tmp, format="JPEG", quality=82)
        tmp.replace(dst)


def sha256_file(path: Path, chunk: int = 1 << 20) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        while True:
            b = f.read(chunk)
            if not b:
                break
            h.update(b)
    return h.hexdigest()
