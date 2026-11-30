# Tiny Schiphol

Amsterdam Airport Schiphol as a small isometric pixel-art model, with every plane live where it really is.

The map is rendered procedurally from Dutch open data: buildings with their roof shapes from the 3D BAG, the ground
from the BGT, trees and terrain from the AHN and an aerial photo from PDOK. On top of it a live layer shows the
aircraft around Schiphol from ADS-B, drawn as little 3D models in the same camera, sunlight and ink outline as the map,
in their airline's colours. Click a plane for its route, aircraft model, registration and age; the panel lists arriving,
departing and taxiing flights and works out which runways are in use from the traffic itself.

## Built on Isometric Helenaveen

The map pipeline and viewer are the work of [@jankeesvw](https://x.com/jankeesvw):
[Isometric Helenaveen](https://jankeesvw.github.io/isometric-helenaveen/)
([code](https://github.com/jankeesvw/isometric-helenaveen)), who invites people to use it for their own place.
Tiny Schiphol changes the area, the places and the tour, and adds the live aircraft layer:

- `scripts/config.py` – the area: all six runways, 7.5 × 9 km, rendered at 2 px/m from one direction
- `scripts/landmarks.py` – runways, terminal, tower and other places at Schiphol
- `render/planes.js`, `render/planes.mjs` – procedural 3D aircraft per family (narrow-body, wide-body, four-engined,
  regional jet, turboprop, business jet, light aircraft, helicopter), rendered from 32 headings into sprite sheets with
  a repaint mask for airline colours and a sun-cast shadow
- `viewer/live.js` – the live layer: positions, altitude, shadows, lights, trails, the flight list and the plane card
- `server.py` – serves `site/` and passes on the live data that browsers may not fetch directly

## Build and run

Needs Python 3 with [uv](https://docs.astral.sh/uv/), Node.js and [libvips](https://www.libvips.org/) (`brew install vips`).

```bash
./build.sh            # fetch the data, render the map and the plane sprites, cut the tiles into site/
python3 server.py     # http://localhost:8000
```

The plane positions come from a small server because the ADS-B sources don't allow browsers to fetch them directly.
Opened from a static host without that server, the map shows simulated traffic instead (or set `window.TS_API` to a
proxy that serves the same `/planes`, `/route` and `/aircraft` endpoints).

## Data

3D BAG (TU Delft, 3DGI, CC BY 4.0), BGT (CC0), AHN (CC0), BAG addresses and the aerial photo (Beeldmateriaal
Nederland, CC BY 4.0), all via [PDOK](https://www.pdok.nl). OpenStreetMap (ODbL). Aircraft positions from
[adsb.fi](https://adsb.fi) and [adsb.lol](https://adsb.lol); routes, aircraft details and photos from
[adsbdb](https://www.adsbdb.com) / airport-data.com. Inspired by [Tiny SFO](https://tinysfo.com).
