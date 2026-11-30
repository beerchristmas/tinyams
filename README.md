# Tiny Schiphol

A small, living model of Amsterdam Airport Schiphol: every aircraft live where it really is, in a cloud-framed
miniature of the airport built from open data. Inspired by [Tiny SFO](https://tinysfo.com) (not affiliated).

![Aircraft at the gates](docs/gates.jpg)

**Live demo:** https://beerchristmas.github.io/tinyams/ (simulated traffic; run the server below for live flights)

## What's in it

- The whole airport from OpenStreetMap: runways with their markings, taxiways, aprons, stands with lead-in lines, the
  terminal and piers, ~31,000 buildings with their heights, and the 10,000 real airfield lights (on at night)
- Live aircraft from ADS-B, drawn as 3D models in their airline's colours, at their real size per type, with shadows,
  lights and trails; ground vehicles as little service vans
- Parked aircraft stay on their stand after switching off their transponder (the server remembers them for 18 hours)
- 3D jet bridges at the piers that dock to the door of the aircraft parked at their stand, and retract when it leaves
- Taxiing aircraft keep to the taxiway centrelines; a pushback gets a tug and wing walkers, a remote stand a marshaller,
  and a parked aircraft some service vehicles. Crash tenders wait at Schiphol's fire stations
- A live arrivals and departures board, with estimated landing times and the runway in use (a panel you pull up on a phone)
- Optional: the real schedule from Schiphol's Flight API, with gates, scheduled and expected times and status
- Click a plane for its route, aircraft model, registration, age and a photo; share it with a link
- Search for a flight number, callsign or registration (press `/`)
- Runways in use, with landings and takeoffs in the last hour; at night the lights of unused runways are dimmed
- A collection of every airline and aircraft type you have seen, kept in your browser
- Real weather (clouds, rain, wind) and day/night for Amsterdam; a hole in the clouds frames the airport
- Local touches: the KLM Fokker 100 on the Panorama Terrace (with visitors when it's open), spotters at the spotting
  places, motorway traffic under the taxiway viaducts
- In Dutch and English

![Arrivals board](docs/bord.jpg)

## Run it

You need Python 3. No other dependencies.

```bash
python3 server.py      # then open http://localhost:8000
```

The small server serves the page and passes on the live data that browsers aren't allowed to fetch directly
(aircraft from [adsb.fi](https://adsb.fi) / [adsb.lol](https://adsb.lol), routes and aircraft details from
[adsbdb](https://www.adsbdb.com)). Opened without it, the page shows simulated traffic.

### The flight schedule (optional)

With a free account on [Schiphol's developer portal](https://developer.schiphol.nl) and a subscription to the Flight
API, the board shows the real schedule: flight numbers, scheduled and expected times, gates, baggage belts and status,
including flights that are not on the map yet. Start the server with your client credentials:

```bash
SCHIPHOL_CLIENT_ID=... SCHIPHOL_CLIENT_SECRET=... python3 server.py
```

Without them everything works as before, from ADS-B alone.

### Links and keys

- `#KLM1234` (or `#KL1234`, `#PH-BXA`) opens the page on that aircraft; the **Share** button on a plane copies it
- `?view=52.3086,4.7639,1.2,-29` opens a view (latitude, longitude, zoom, rotation); **Display → Link to this view** makes one
- `?sky=day` or `?sky=night`, `?clouds=off` or `?clouds=ring`, `?tv=1`, `?lang=en` or `?lang=nl`
- Keys: `/` search, `Esc` close, `f` follow, `h` home view, `t` TV mode, `l` labels

## How it's built

| File | What |
| --- | --- |
| `index.html` | the page and its panels |
| `app.js` | the renderer: map, clouds, aircraft, lights, the live data, the board and the plane card |
| `data.js` | the map data, generated from OpenStreetMap by `tools/build_data.py` |
| `planes/` | aircraft sprite sheets: 8 families × 32 headings, with a colour mask and a shadow |
| `render/planes.js` | renders those sprites with three.js: narrow-bodies from `models/jet.glb`, the rest procedural |
| `models/` | 3D aircraft models used for the sprites |
| `server.py` | static server + live data proxy + parked-aircraft memory + the optional Schiphol schedule |

Regenerate the aircraft sprites (needs Node.js): `npm install && npx playwright install chromium && node render/planes.mjs --elev 40 --out planes`

## Help make it better

Contributions are very welcome, see [CONTRIBUTING.md](CONTRIBUTING.md) and the open issues.

## Credits and licence

Code: MIT (see [LICENSE](LICENSE)). Narrow-body aircraft model: ["Jet airplane" by weirdybeardyman](https://opengameart.org/content/jet-airplane) (CC0). Map data © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors
(ODbL). Weather: [Open-Meteo](https://open-meteo.com). Flight schedule (optional): [Schiphol Flight API](https://developer.schiphol.nl).
Aircraft positions, routes and photos belong to their sources above.
