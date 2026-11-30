# /// script
# requires-python = ">=3.11"
# dependencies = []
# ///
"""Airport details for the render (render/scene.js makeAirport): the paint on the tarmac, the airfield lights and the
jet bridges, from OpenStreetMap (data/raw/osm_airport.json, scripts/fetch_airport.py).

Output: data/build/airport.json, in RD meters.
  lines    taxiway centrelines, taxilanes, stand lead-in lines and other markings, with their kind and width
  runways  runway centrelines with width and designators, for the runway paint
  stands   each stand's nose position and the direction the plane faces, for the red stop marks
  holds    holding positions across the taxiway
  lights   [x, y, code] for every airfield light (see LIGHT)
  bridges  jet bridges: from the terminal wall to the aircraft door
"""

import json
import math

from config import BUILD, RAW, XMAX, XMIN, YMAX, YMIN
from geo import wgs_to_rd

# Light codes: 0 taxiway edge (blue), 1 taxiway centre (green), 2 runway centre (white), 3 runway edge (white),
# 4 approach (white), 5 touchdown zone (white), 6 stop bar (red), 7 approach (red), 8 taxiway centre (yellow),
# 9 threshold (green), 10 runway end (red), 11 other red, 12 PAPI.
LIGHT = {("txe", None): 0, ("txc", "green"): 1, ("txc", None): 1, ("rwc", "white"): 2, ("rwe", "white"): 3, ("als", "white"): 4,
         ("als", None): 4, ("tdz", "white"): 5, ("sbl", "red"): 6, ("als", "red"): 7, ("txc", "yellow"): 8, ("rwt", "green"): 9,
         ("rwc", "red"): 10, ("rwt", "red"): 10, ("rel", "red"): 11, ("rwe", "red"): 11, ("papi", None): 12}


def rd(p):
    x, y = wgs_to_rd(p["lat"], p["lon"])
    return [round(x, 2), round(y, 2)]


def inside(x, y, pad=0):
    return XMIN - pad <= x <= XMAX + pad and YMIN - pad <= y <= YMAX + pad


def num(v, d):
    try:
        return float(str(v).split()[0].replace(",", "."))
    except Exception:
        return d


def seg_dist(px, py, a, b):
    dx, dy = b[0] - a[0], b[1] - a[1]
    t = max(0.0, min(1.0, ((px - a[0]) * dx + (py - a[1]) * dy) / ((dx * dx + dy * dy) or 1)))
    x, y = a[0] + dx * t, a[1] + dy * t
    return math.hypot(px - x, py - y), x, y


def nearest_wall(px, py, terms):
    best = (1e9, 0, 0)
    for ring in terms:
        for a, b in zip(ring, ring[1:]):
            r = seg_dist(px, py, a, b)
            if r[0] < best[0]:
                best = r
    return best


def main():
    els = json.loads((RAW / "osm_airport.json").read_text())["elements"]
    out = {"lines": [], "runways": [], "stands": [], "holds": [], "lights": [], "bridges": [], "gates": []}
    terms, twy_segs = [], []
    for e in els:
        t = e.get("tags", {})
        a = t.get("aeroway")
        if e["type"] == "node":
            x, y = wgs_to_rd(e["lat"], e["lon"])
            if not inside(x, y):
                continue
            if a == "navigationaid":
                c = LIGHT.get((t.get("navigationaid"), t.get("light:colour") or t.get("colour")))
                if c is not None:
                    out["lights"].append([round(x, 1), round(y, 1), c])
            elif a == "holding_position":
                out["holds"].append([round(x, 1), round(y, 1)])
            elif a == "gate" and t.get("ref"):
                out["gates"].append([round(x, 1), round(y, 1), t["ref"]])
            continue
        if e["type"] != "way" or "geometry" not in e:
            continue
        pts = [rd(p) for p in e["geometry"] if p]
        if not any(inside(x, y, 200) for x, y in pts):
            continue
        closed = len(pts) > 3 and pts[0] == pts[-1]
        if a in ("taxiway", "taxilane") and not (closed and t.get("area") == "yes"):
            out["lines"].append({"kind": a, "w": num(t.get("width"), 23 if a == "taxiway" else 0), "pts": pts})
            if a == "taxiway":
                twy_segs += list(zip(pts, pts[1:]))
        elif a == "runway" and not closed:
            out["runways"].append({"ref": t.get("ref", ""), "w": num(t.get("width"), 45), "pts": pts})
        elif a == "aerodrome_marking":
            out["lines"].append({"kind": "mark", "w": 0.4, "pts": pts})
        elif a == "parking_position":
            out["lines"].append({"kind": "stand", "w": 0.35, "pts": pts, "ref": t.get("ref", "")})
        elif a == "terminal" and closed:
            terms.append(pts)
        elif a == "jet_bridge":
            out["bridges"] += [{"a": p, "b": q} for p, q in zip(pts, pts[1:])]

    # Stands: the end of the lead-in line nearest a terminal wall is where the nose stops.
    for ln in [l for l in out["lines"] if l["kind"] == "stand"]:
        p = ln["pts"]
        if len(p) < 2:
            continue
        da, db = nearest_wall(*p[0], terms), nearest_wall(*p[-1], terms)
        nose, prev, wall = (p[0], p[1], da) if da[0] < db[0] else (p[-1], p[-2], db)
        fx, fy = nose[0] - prev[0], nose[1] - prev[1]
        n = math.hypot(fx, fy) or 1
        fx, fy = fx / n, fy / n
        out["stands"].append({"ref": ln.get("ref", ""), "nose": nose, "dir": [round(fx, 4), round(fy, 4)]})
        # A jet bridge from the wall to the front door (left side, a few meters behind the nose), for stands at a pier.
        if 5 < wall[0] < 55:
            lx, ly = -fy, fx  # left of the aircraft, in RD (y north)
            door = (nose[0] - fx * 7 + lx * 2.6, nose[1] - fy * 7 + ly * 2.6)
            w = nearest_wall(*door, terms)
            if w[0] < 60:
                out["bridges"].append({"a": [round(w[1], 2), round(w[2], 2)], "b": [round(door[0] + lx * 1.6, 2), round(door[1] + ly * 1.6, 2)]})

    # Holding positions: the direction of the taxiway they cross.
    holds = []
    for x, y in out["holds"]:
        best = (1e9, 1, 0)
        for a, b in twy_segs:
            d = seg_dist(x, y, a, b)[0]
            if d < best[0]:
                L = math.hypot(b[0] - a[0], b[1] - a[1]) or 1
                best = (d, (b[0] - a[0]) / L, (b[1] - a[1]) / L)
        holds.append({"at": [x, y], "dir": [round(best[1], 4), round(best[2], 4)]})
    out["holds"] = holds

    BUILD.mkdir(parents=True, exist_ok=True)
    (BUILD / "airport.json").write_text(json.dumps(out))
    print({k: len(v) for k, v in out.items()})


if __name__ == "__main__":
    main()
