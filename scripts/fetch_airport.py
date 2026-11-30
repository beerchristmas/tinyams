# /// script
# requires-python = ">=3.11"
# dependencies = []
# ///
"""The airport itself from OpenStreetMap: runways, taxiways, aprons, stands, holding positions, gates, jet bridges,
terminals and the airfield lights (aeroway=navigationaid). Output: data/raw/osm_airport.json."""

from config import RAW
from fetch import osm_bbox, overpass


def main():
    out = RAW / "osm_airport.json"
    if out.exists():
        return
    b = osm_bbox()
    q = f"""[out:json][timeout:180];
( way["aeroway"]({b}); relation["aeroway"]({b});
  node["aeroway"~"^(navigationaid|holding_position|gate|parking_position|windsock)$"]({b}); );
out geom tags;"""
    overpass(out, q, "airport details")


if __name__ == "__main__":
    RAW.mkdir(parents=True, exist_ok=True)
    main()
