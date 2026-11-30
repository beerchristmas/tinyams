#!/usr/bin/env python3
"""Zet een OpenStreetMap-export (Overpass, 'out geom') om naar data.js voor Tiny Schiphol.

Gebruik:  python3 tools/build_data.py raw.json   → schrijft data.js naast index.html
Coördinaten worden lokale meters (x = oost, y = zuid) t.o.v. ORIGIN, opgeslagen in decimeters.
Data © OpenStreetMap-bijdragers (ODbL).
"""
import json
import math
import os
import sys

ORIGIN = (52.3150, 4.7580)
RADIUS = 8200  # m: alles verder weg zit onder de wolken
KX = 111320 * math.cos(math.radians(ORIGIN[0]))
KY = 110574


def proj(lat, lon):
    return ((lon - ORIGIN[1]) * KX, -(lat - ORIGIN[0]) * KY)


def rdp(pts, eps):
    if len(pts) < 3:
        return pts
    (x1, y1), (x2, y2) = pts[0], pts[-1]
    dx, dy = x2 - x1, y2 - y1
    L = math.hypot(dx, dy) or 1e-9
    imax, dmax = 0, 0.0
    for i in range(1, len(pts) - 1):
        x, y = pts[i]
        d = abs(dy * x - dx * y + x2 * y1 - y2 * x1) / L if L > 1e-6 else math.hypot(x - x1, y - y1)
        if d > dmax:
            imax, dmax = i, d
    if dmax > eps:
        return rdp(pts[: imax + 1], eps)[:-1] + rdp(pts[imax:], eps)
    return [pts[0], pts[-1]]


def flat(pts):
    out = []
    for x, y in pts:
        out += [round(x * 10), round(y * 10)]
    return out


def geom(e):
    return [proj(p["lat"], p["lon"]) for p in e.get("geometry", []) if p]


def near(pts):
    return any(math.hypot(x, y) < RADIUS for x, y in pts[:: max(1, len(pts) // 8)] + pts[-1:])


def area(pts):
    a = 0
    for i in range(len(pts)):
        x1, y1 = pts[i]
        x2, y2 = pts[(i + 1) % len(pts)]
        a += x1 * y2 - x2 * y1
    return abs(a) / 2


def stitch(members):
    """Losse 'outer'-wegen aan elkaar knopen tot gesloten ringen."""
    segs = [m for m in members if len(m) > 1]
    rings = []
    while segs:
        ring = segs.pop(0)
        changed = True
        while changed and ring[0] != ring[-1]:
            changed = False
            for i, s in enumerate(segs):
                if s[0] == ring[-1]:
                    ring = ring + s[1:]
                elif s[-1] == ring[-1]:
                    ring = ring + s[::-1][1:]
                elif s[-1] == ring[0]:
                    ring = s + ring[1:]
                elif s[0] == ring[0]:
                    ring = s[::-1] + ring[1:]
                else:
                    continue
                segs.pop(i)
                changed = True
                break
        rings.append(ring)
    return rings


def rel_outers(e):
    mem = []
    for m in e.get("members", []):
        if m.get("role", "outer") in ("outer", "") and m.get("geometry"):
            mem.append([proj(p["lat"], p["lon"]) for p in m["geometry"] if p])
    return stitch(mem)


def num(v):
    try:
        return float(str(v).replace(",", ".").split()[0].rstrip("m"))
    except Exception:
        return None


LAND = {
    "grass": 0, "meadow": 1, "farmland": 2, "greenfield": 1, "recreation_ground": 0, "village_green": 0,
    "forest": 3, "wood": 3, "scrub": 4, "residential": 5, "industrial": 6, "commercial": 6, "retail": 6,
    "construction": 7, "brownfield": 7, "farmyard": 8, "cemetery": 9, "allotments": 10, "orchard": 11,
    "flowerbed": 12, "plant_nursery": 10, "education": 5, "park": 0, "golf_course": 1, "military": 6, "asphalt": 13,
}
ROADW = {"motorway": 0, "trunk": 1, "primary": 2, "secondary": 3, "tertiary": 4, "motorway_link": 5, "trunk_link": 5,
         "primary_link": 5, "secondary_link": 5, "tertiary_link": 5, "unclassified": 6, "residential": 6, "service": 7}
BTYPE = {"house": 0, "detached": 0, "semidetached_house": 0, "terrace": 0, "apartments": 1, "residential": 1,
         "industrial": 2, "warehouse": 2, "hangar": 2, "commercial": 3, "office": 3, "retail": 3, "hotel": 3,
         "shed": 4, "garage": 4, "garages": 4, "roof": 5, "greenhouse": 6, "school": 3, "church": 7,
         "airport_terminal": 8, "transportation": 8, "data_center": 2, "storage_tank": 9, "houseboat": 10, "service": 4}
BDEF_H = {0: 8, 1: 15, 2: 11, 3: 14, 4: 3, 5: 6, 6: 4, 7: 14, 8: 14, 9: 10, 10: 3}
LIGHT = {("txe", None): 0, ("txc", "green"): 1, ("txc", None): 1, ("rwc", "white"): 2, ("rwe", "white"): 3,
         ("als", "white"): 4, ("als", None): 4, ("tdz", "white"): 5, ("sbl", "red"): 6, ("als", "red"): 7,
         ("txc", "yellow"): 8, ("rwt", "green"): 9, ("rwc", "red"): 10, ("rwt", "red"): 11, ("rel", "red"): 11,
         ("rwe", "red"): 11, ("papi", None): 12}


def main(src, dst):
    with open(src, encoding="utf-8") as f:
        els = json.load(f)["elements"]
    D = {k: [] for k in ["land", "water", "wline", "apron", "twy", "runway", "mark", "stand", "hold", "gate",
                          "road", "rail", "bld", "term", "jetb", "tower", "lights", "helipad", "wsock"]}
    for e in els:
        t = e.get("tags", {})
        ty = e["type"]
        if ty == "node":
            x, y = proj(e["lat"], e["lon"])
            if math.hypot(x, y) > RADIUS:
                continue
            a = t.get("aeroway")
            if a == "navigationaid":
                c = LIGHT.get((t.get("navigationaid"), t.get("light:colour") or t.get("colour")))
                if c is not None:
                    D["lights"] += [round(x), round(y), c]
            elif a == "holding_position":
                D["hold"].append([round(x), round(y)])
            elif a == "gate" and t.get("ref"):
                D["gate"].append([round(x), round(y), t["ref"]])
            elif a == "windsock":
                D["wsock"].append([round(x), round(y)])
            continue

        rings = rel_outers(e) if ty == "relation" else [geom(e)]
        for pts in rings:
            if len(pts) < 2 or not near(pts):
                continue
            closed = len(pts) > 3 and pts[0] == pts[-1]
            a = t.get("aeroway")
            if "building" in t or a in ("terminal", "tower"):
                if not closed:
                    continue
                pts = rdp(pts, 0.35)[:-1]
                if len(pts) < 3:
                    continue
                ar = area(pts)
                h = num(t.get("height"))
                if h is None and t.get("building:levels"):
                    lv = num(t["building:levels"])
                    h = lv * 3.2 + 1 if lv else None
                if a == "tower":
                    D["tower"].append([round(h or 60), flat(pts)])
                    continue
                if a == "terminal" or t.get("building") == "airport_terminal":
                    D["term"].append([round((h or 14) * 10), flat(pts)])
                    continue
                bt = BTYPE.get(t.get("building"), 5 if ar > 1500 else 0)
                if t.get("building") == "yes" and ar > 600:
                    bt = 2 if ar > 2500 else 3
                if h is None:
                    h = BDEF_H[bt]
                if ar < 12:
                    continue
                D["bld"].append([round(h * 10), bt, flat(pts)])
            elif a == "apron":
                if closed:
                    D["apron"].append(flat(rdp(pts, 0.4)))
            elif a in ("taxiway", "taxilane"):
                w = num(t.get("width")) or (23 if a == "taxiway" else 12)
                if closed and t.get("area") == "yes":
                    D["apron"].append(flat(rdp(pts, 0.4)))
                else:
                    D["twy"].append([round(w), 1 if a == "taxilane" else 0, flat(rdp(pts, 0.3))])
            elif a == "runway":
                if closed and t.get("area") == "yes":
                    continue
                D["runway"].append([round(num(t.get("width")) or 45), t.get("ref", ""), flat(rdp(pts, 0.3))])
            elif a == "aerodrome_marking":
                D["mark"].append(flat(rdp(pts, 0.2)))
            elif a == "parking_position":
                D["stand"].append([t.get("ref", ""), flat(rdp(pts, 0.2))])
            elif a == "jet_bridge":
                D["jetb"].append(flat(pts))
            elif a == "helipad":
                if closed:
                    D["helipad"].append(flat(pts))
            elif t.get("natural") == "water" or t.get("waterway") in ("riverbank", "dock") or t.get("landuse") in ("basin", "reservoir"):
                if closed:
                    D["water"].append(flat(rdp(pts, 0.8)))
            elif "waterway" in t:
                w = {"canal": 18, "river": 25, "stream": 5, "ditch": 3, "drain": 3}.get(t["waterway"])
                if w and t.get("tunnel") not in ("yes", "culvert"):
                    D["wline"].append([w, flat(rdp(pts, 0.8))])
            elif "highway" in t:
                c = ROADW.get(t["highway"])
                if c is None or t.get("tunnel") in ("yes", "building_passage"):
                    continue
                if c == 7 and t.get("service") in ("parking_aisle", "drive-through"):
                    c = 8
                D["road"].append([c, 1 if t.get("bridge") == "yes" else 0, flat(rdp(pts, 0.6))])
            elif "railway" in t:
                if t.get("tunnel") == "yes":
                    continue
                D["rail"].append([1 if t.get("bridge") == "yes" else 0, flat(rdp(pts, 0.6))])
            else:
                cls = LAND.get(t.get("landuse")) if "landuse" in t else LAND.get(t.get("natural")) if "natural" in t else LAND.get(t.get("leisure"))
                if cls is not None and closed:
                    D["land"].append([cls, flat(rdp(pts, 0.8))])
    # grote vlakken eerst, kleine erbovenop
    D["land"].sort(key=lambda r: -area(list(zip(r[1][::2], r[1][1::2]))))
    D["bld"].sort(key=lambda r: r[0])
    D["origin"] = list(ORIGIN)
    D["radius"] = RADIUS
    with open(dst, "w", encoding="utf-8") as f:
        f.write("/* Data © OpenStreetMap-bijdragers, ODbL – gegenereerd door tools/build_data.py */\nwindow.TS_DATA=")
        json.dump(D, f, separators=(",", ":"))
        f.write(";\n")
    print({k: len(v) for k, v in D.items() if isinstance(v, list)}, os.path.getsize(dst) // 1024, "KB")


if __name__ == "__main__":
    here = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    main(sys.argv[1], os.path.join(here, "data.js"))
