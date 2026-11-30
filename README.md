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
- 3D jet bridges at the piers
- A live arrivals and departures board, with estimated landing times and the runway in use
- Click a plane for its route, aircraft model, registration, age and a photo
- Real weather (clouds, rain, wind) and day/night for Amsterdam; a hole in the clouds frames the airport

![Arrivals board](docs/bord.jpg)

## Run it

You need Python 3. No other dependencies.

```bash
python3 server.py      # then open http://localhost:8000
```

The small server serves the page and passes on the live data that browsers aren't allowed to fetch directly
(aircraft from [adsb.fi](https://adsb.fi) / [adsb.lol](https://adsb.lol), routes and aircraft details from
[adsbdb](https://www.adsbdb.com)). Opened without it, the page shows simulated traffic.

## How it's built

| File | What |
| --- | --- |
| `index.html` | the page and its panels |
| `app.js` | the renderer: map, clouds, aircraft, lights, the live data, the board and the plane card |
| `data.js` | the map data, generated from OpenStreetMap by `tools/build_data.py` |
| `planes/` | aircraft sprite sheets: 8 families × 32 headings, with a colour mask and a shadow |
| `render/planes.js` | renders those sprites with three.js: narrow-bodies from `models/jet.glb`, wide-bodies and quads from the amvlab models, the rest procedural |
| `models/` | 3D aircraft models used for the sprites |
| `server.py` | static server + live data proxy + parked-aircraft memory |

Regenerate the aircraft sprites (needs Node.js): `npm install && npx playwright install chromium && node render/planes.mjs --elev 40 --out planes`

## Help make it better

Contributions are very welcome, see [CONTRIBUTING.md](CONTRIBUTING.md) and the open issues.

## Credits and licence

Code: MIT (see [LICENSE](LICENSE)). Narrow-body aircraft model: ["Jet airplane" by weirdybeardyman](https://opengameart.org/content/jet-airplane) (CC0). Wide-body and A380 models: [amvlab aircraft models](https://github.com/amvlab/aircraft-models) ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)); we wiped their paint to white and render them in airline colours. Map data © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors
(ODbL). Weather: [Open-Meteo](https://open-meteo.com). Aircraft positions, routes and photos belong to their sources
above.
