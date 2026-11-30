# /// script
# requires-python = ">=3.11"
# dependencies = ["numpy"]
# ///
"""Named places of Schiphol: style overrides and extra geometry for buildings, plus the viewer's place list.

Sources: Monumenten in Nederland, Noord-Brabant (1997), Rijksmonumenten photos on Wikimedia Commons,
OpenStreetMap, and AHN for tower positions and heights.

Output: data/build/landmarks.json
"""

import json

import numpy as np

from config import BUILD, RAW
from geo import wgs_to_rd

# Buildings with their own colours (none yet); places are matched by point.
BUILDINGS = []

POINTS = [
    {"name": "Schiphol Plaza", "latlon": (52.3094, 4.7613), "kind": "Terminal · station", "text": "Het hart van de luchthaven: aankomst- en vertrekhallen boven het treinstation, dat in een tunnel onder het vliegveld ligt."},
    {"name": "Panoramaterras", "latlon": (52.3102, 4.7628), "kind": "Uitkijkpunt", "text": "Het dakterras boven de terminal, met uitzicht over het platform en de pieren."},
    {"name": "Verkeerstoren", "latlon": (52.3046, 4.7609), "kind": "Luchtverkeersleiding", "text": "Vanuit de verkeerstoren regelt de luchtverkeersleiding het verkeer op de banen en de taxibanen."},
    {"name": "Polderbaan", "latlon": (52.3450, 4.7115), "kind": "Baan 18R/36L · 3800 m", "text": "De nieuwste en langste baan, in 2003 geopend. Ver weg van de terminal, dus vliegtuigen taxiën er soms een kwartier naartoe."},
    {"name": "Zwanenburgbaan", "latlon": (52.3140, 4.7387), "kind": "Baan 18C/36C · 3300 m", "text": "Een van de hoofdbanen, vlak langs de A4 en de A5."},
    {"name": "Aalsmeerbaan", "latlon": (52.3060, 4.7787), "kind": "Baan 18L/36R · 3400 m", "text": "Wordt veel gebruikt voor landingen uit het zuiden."},
    {"name": "Kaagbaan", "latlon": (52.2961, 4.7562), "kind": "Baan 06/24 · 3500 m", "text": "De belangrijkste startbaan richting het zuidwesten."},
    {"name": "Buitenveldertbaan", "latlon": (52.3174, 4.7718), "kind": "Baan 09/27 · 3450 m", "text": "Loopt van west naar oost, met Amsterdam-Buitenveldert aan het eind."},
    {"name": "Oostbaan", "latlon": (52.3071, 4.7904), "kind": "Baan 04/22 · 2000 m", "text": "De kortste en oudste baan, vooral voor kleinere toestellen."},
    {"name": "Schiphol-Oost", "latlon": (52.3115, 4.8010), "kind": "Hangars", "text": "Onderhoudshangars en de general aviation, aan de oostkant van het vliegveld."},
    {"name": "Vrachtgebied Zuid", "latlon": (52.2905, 4.7740), "kind": "Vracht", "text": "Vrachtloodsen en het vrachtplatform aan de zuidkant."},
    {"name": "Spotterplaats Polderbaan", "latlon": (52.3460, 4.7060), "kind": "Spotten", "text": "Een geliefde plek om landende en startende toestellen van dichtbij te zien."},
]

# Series in the viewer's panel.
CATEGORIES = [
    ("banen", "Banen", ["Polderbaan", "Zwanenburgbaan", "Aalsmeerbaan", "Kaagbaan", "Buitenveldertbaan", "Oostbaan"]),
    ("luchthaven", "Luchthaven", ["Schiphol Plaza", "Panoramaterras", "Verkeerstoren", "Schiphol-Oost", "Vrachtgebied Zuid", "Spotterplaats Polderbaan"]),
]

# What the viewer shows when a place is clicked; the rest of an entry is for the render.
INFO = ("note", "kind", "text", "address", "web", "more", "photo", "stop")

MASTS = []


def point_in_ring(x, y, ring):
    inside = False
    for (x1, y1), (x2, y2) in zip(ring, np.roll(ring, -1, axis=0)):
        if (y1 > y) != (y2 > y) and x < (x2 - x1) * (y - y1) / (y2 - y1) + x1:
            inside = not inside
    return inside


ADDRESSES = None


def address_xy(name):
    """RD position of a BAG address such as "Geldersestraat 3" (data/raw/addresses.json, from scripts/fetch.py)."""
    global ADDRESSES
    if ADDRESSES is None:
        ADDRESSES = {label.replace(", Schiphol", "").split(", ")[0]: (x, y) for x, y, label in json.loads((RAW / "addresses.json").read_text())}
    return ADDRESSES[name]


def building_at(rings, x, y):
    for rid, ring, a in rings:
        if point_in_ring(x, y, ring):
            return rid, a
    return None, None


def main():
    feats = [json.loads(line) for line in open(RAW / "3dbag.jsonl")]
    rings = []
    for f in feats:
        t = f["transform"]
        V = np.array(f["vertices"], dtype=np.float64) * t["scale"] + t["translate"]
        co = f["CityObjects"][f["id"]]
        rings.append((f["id"], V[co["geometry"][0]["boundaries"][0][0]][:, :2], co["attributes"]))

    out = {"buildings": {}, "places": [], "masts": [], "hotspots": [], "categories": []}
    for b in BUILDINGS:
        if "addrs" in b:
            pts = [address_xy(a) for a in b["addrs"]]
            pids = [building_at(rings, *pt)[0] for pt in pts]
            assert all(pids), f"{b['name']}: no building at {b['addrs']}"
            x, y = np.mean(pts, axis=0)
            out["places"].append({"name": b["name"], "note": b.get("note"), "x": x, "y": y, "h": 4.0})
            out["hotspots"].append({"name": b["name"], "pids": pids, "x": x, "y": y, **{k: b[k] for k in INFO if k in b}})
            print(f"{b['name']}: {', '.join(pids)}")
            continue
        x, y = b["at"] if "at" in b else wgs_to_rd(*b["latlon"])
        pid, attrs = None, None
        for rid, ring, a in rings:
            if point_in_ring(x, y, ring):
                pid, attrs = rid, a
                break
        if pid is None:
            d = [(np.hypot(*(ring.mean(0) - (x, y))), rid, a) for rid, ring, a in rings]
            dist, pid, attrs = min(d, key=lambda t: t[0])
            if dist > 20:
                pid = None
        height = ((attrs or {}).get("b3_h_dak_max") or 0) - ((attrs or {}).get("b3_h_maaiveld") or 0)
        if "tower" in b:
            height = b["tower"]["top"]
        elif "turret" in b:
            height = b["turret"]["top"]
        out["places"].append({"name": b["name"], "note": b.get("note"), "x": x, "y": y, "h": round(height, 1)})
        if pid and "style" in b:
            out["buildings"][pid] = {k: v for k, v in b.items() if k not in ("at", "latlon", *INFO)}
        if pid:
            out["hotspots"].append({"name": b["name"], "pid": pid, "x": x, "y": y, **{k: b[k] for k in INFO if k in b}})
        print(f"{b['name']}: {pid or 'no building'}")
    for p in POINTS:
        x, y = p["at"] if "at" in p else address_xy(p["addr"]) if "addr" in p else wgs_to_rd(*p["latlon"])
        out["places"].append({"name": p["name"], "note": p.get("note"), "x": x, "y": y, "h": 2.0})
        out["hotspots"].append({"name": p["name"], "x": x, "y": y, **{k: p[k] for k in INFO if k in p}})
    for m in MASTS:
        x, y = wgs_to_rd(*m["latlon"])
        out["masts"].append({**{k: v for k, v in m.items() if k != "latlon"}, "x": x, "y": y})
    names = {h["name"] for h in out["hotspots"]}
    for key, label, members in CATEGORIES:
        missing = [n for n in members if n not in names]
        assert not missing, f"{label}: no hotspot for {missing}"
        out["categories"].append({"key": key, "label": label, "names": members})
    BUILD.mkdir(parents=True, exist_ok=True)
    (BUILD / "landmarks.json").write_text(json.dumps(out, indent=1))


if __name__ == "__main__":
    main()
