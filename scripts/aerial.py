"""Aerial photo mosaic at GROUND_RES, with row 0 at the north edge."""

import numpy as np
from PIL import Image

from config import BUILD, CHUNK, GROUND_RES, NX, NY, RAW, XMIN, YMAX


def load_aerial():
    cache = BUILD / "aerial.npy"
    if cache.exists():
        return np.load(cache)
    px = int(CHUNK / GROUND_RES)
    out = np.zeros((NY * px, NX * px, 3), dtype=np.uint8)
    for ix in range(NX):
        for iy in range(NY):
            im = Image.open(RAW / "aerial" / f"{ix}_{iy}.jpg").convert("RGB")
            if im.size != (px, px):  # downloaded at 0.25 m; the ground raster may be coarser (config.GROUND_RES)
                im = im.resize((px, px), Image.LANCZOS)
            img = np.array(im)
            row = (NY - 1 - iy) * px
            out[row : row + px, ix * px : ix * px + px] = img
    BUILD.mkdir(parents=True, exist_ok=True)
    np.save(cache, out)
    return out


def world_to_px(xy):
    """RD meters (N,2) to fractional pixel coordinates (col, row) in the mosaic."""
    xy = np.asarray(xy, dtype=np.float64)
    return np.stack([(xy[:, 0] - XMIN) / GROUND_RES, (YMAX - xy[:, 1]) / GROUND_RES], axis=-1)
