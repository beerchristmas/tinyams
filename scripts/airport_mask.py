"""Where the airfield's own tarmac is: aprons, taxiways and runways from OpenStreetMap (data/raw/osm_airport.json).

The ground step uses it to keep the aerial photo's parked aircraft off the aprons, and the tree filter to drop
"trees" that are really aircraft in the lidar heights.
"""

import json

import numpy as np
from PIL import Image, ImageDraw

from config import RAW, XMIN, YMAX
from geo import wgs_to_rd


def _shapes():
    els = json.loads((RAW / "osm_airport.json").read_text())["elements"]
    polys, lines = [], []
    for e in els:
        a = e.get("tags", {}).get("aeroway")
        geoms = []
        if e["type"] == "way" and "geometry" in e:
            geoms = [e["geometry"]]
        elif e["type"] == "relation":
            geoms = [m["geometry"] for m in e.get("members", []) if m.get("role", "outer") == "outer" and m.get("geometry")]
        for g in geoms:
            pts = [wgs_to_rd(p["lat"], p["lon"]) for p in g if p]
            if len(pts) < 2:
                continue
            closed = len(pts) > 3 and pts[0] == pts[-1]
            if a == "apron" and closed:
                polys.append(pts)
            elif a in ("taxiway", "runway") and not closed:
                w = 60.0 if a == "runway" else 23.0
                try:
                    w = float(str(e["tags"].get("width", w)).split()[0])
                except ValueError:
                    pass
                lines.append((pts, w))
    return polys, lines


def mask(shape, res, pad=0.0):
    """Boolean raster (row 0 north) at `res` m/px: True on aprons and on taxiways and runways plus `pad` m."""
    polys, lines = _shapes()
    img = Image.new("L", (shape[1], shape[0]), 0)
    d = ImageDraw.Draw(img)
    px = lambda pts: [((x - XMIN) / res, (YMAX - y) / res) for x, y in pts]
    for p in polys:
        d.polygon(px(p), fill=255)
    for pts, w in lines:
        d.line(px(pts), fill=255, width=max(1, int((w + 2 * pad) / res)), joint="curve")
    return np.array(img) > 0
