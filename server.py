#!/usr/bin/env python3
"""Tiny Schiphol – mini-server.

Serveert de pagina en haalt live data op die browsers niet rechtstreeks mogen ophalen:
  /api/planes            live ADS-B (adsb.fi, met adsb.lol als reserve)
  /api/route?cs=KLM592   route bij een callsign (adsbdb.com)
  /api/aircraft?hex=...  toestelgegevens + foto (adsbdb.com)
  /api/flights           vluchtschema van Schiphol: gate, tijden, status (alleen met een eigen sleutel, zie hieronder)

Starten:  python3 server.py      en open dan http://localhost:8000

Vluchtschema (optioneel): maak een gratis account op https://developer.schiphol.nl, abonneer je op de Flight API en
start de server met je client-gegevens:
  SCHIPHOL_CLIENT_ID=... SCHIPHOL_CLIENT_SECRET=... python3 server.py
"""
import http.server
import json
import os
import re
import subprocess
import threading
import time
import urllib.parse
import urllib.request
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

PORT = int(os.environ.get("PORT", "8000"))
SOURCES = [
    "https://opendata.adsb.fi/api/v2/lat/52.31/lon/4.76/dist/25",
    "https://api.adsb.lol/v2/point/52.31/4.76/25",
]
_cache = {"t": 0.0, "body": b'{"ac":[],"src":null}'}
_lookup = {}  # url → (tijd, body)
_lock = threading.Lock()


def fetch(url, headers=None, data=None, timeout=8):
    """(json, headers) van een url. Eerst via Python; lukt dat niet (bv. ontbrekende SSL-certificaten op macOS), dan
    via curl. Kopregels en postdata gaan via stdin naar curl, zodat een sleutel niet in de proceslijst staat."""
    headers = {"User-Agent": "tiny-schiphol/1.0", **(headers or {})}
    try:
        req = urllib.request.Request(url, headers=headers, data=data)
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return json.load(r), dict(r.headers)
    except urllib.error.HTTPError as e:
        if e.code == 404:
            return None, {}
        raise
    except Exception:
        cfg = "".join(f'header = "{k}: {v}"\n' for k, v in headers.items())
        if data is not None:
            cfg += f'data = "{data.decode()}"\n'
        out = subprocess.run(["curl", "-s", "-D", "-", "-m", str(timeout), "-K", "-", url], input=cfg.encode(),
                             capture_output=True, check=True).stdout
        head, _, body = out.partition(b"\r\n\r\n")
        hdrs = dict(l.split(": ", 1) for l in head.decode(errors="replace").split("\r\n")[1:] if ": " in l)
        return (json.loads(body) if body.strip() else None), hdrs


def get_json(url):
    return fetch(url)[0]


# Geparkeerde toestellen: aan de gate zetten de meeste vliegtuigen hun transponder uit en verdwijnen ze uit de live
# data. Net als Tiny SFO onthouden we elk toestel dat op Schiphol tot stilstand kwam en laten we het daar staan
# (tot PARK_HOURS) totdat het weer beweegt. Bewaard in parked.json, zodat een herstart ze niet vergeet.
PARKED_FILE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "parked.json")
PARK_HOURS = 18
AIRPORT = (52.283, 52.367, 4.700, 4.805)  # lat/lon-vak rond het vliegveld
try:
    _parked = json.load(open(PARKED_FILE))
except Exception:
    _parked = {}
_saved = 0.0


def update_parked(ac):
    global _saved
    now = time.time()
    for a in ac:
        hx, lat, lon = a.get("hex"), a.get("lat"), a.get("lon")
        if not hx or lat is None or lon is None:
            continue
        alt = a.get("alt_baro")
        on_ground = alt == "ground" or (isinstance(alt, (int, float)) and alt < 30 and (a.get("gs") or 0) < 60)
        at_airport = AIRPORT[0] < lat < AIRPORT[1] and AIRPORT[2] < lon < AIRPORT[3]
        if on_ground and at_airport and (a.get("gs") or 0) < 3:
            keep = {k: a.get(k) for k in ("hex", "flight", "r", "t", "desc", "year", "ownOp", "lat", "lon", "track", "true_heading")}
            keep["flight"] = (keep["flight"] or "").replace("@", "").strip() or _parked.get(hx, {}).get("flight")  # "@@@@@@@@" = geen vluchtnaam
            _parked[hx] = {**keep, "since": _parked.get(hx, {}).get("since", now), "last": now}
        else:
            _parked.pop(hx, None)  # rijdt of vliegt: niet meer geparkeerd
    for hx in [h for h, p in _parked.items() if now - p["last"] > PARK_HOURS * 3600]:
        del _parked[hx]
    if now - _saved > 60:
        _saved = now
        try:
            json.dump(_parked, open(PARKED_FILE, "w"))
        except Exception as e:
            print("parked.json opslaan mislukt:", e, flush=True)


def fetch_planes():
    with _lock:
        if time.time() - _cache["t"] < 2.5:
            return _cache["body"]
        for url in SOURCES:
            try:
                data = get_json(url) or {}
                ac = data.get("aircraft") or data.get("ac") or []
                update_parked(ac)
                live, now = {a.get("hex") for a in ac}, time.time()
                # Stilgevallen geparkeerde toestellen: hun laatste plek, gemarkeerd als geparkeerd.
                quiet = [{**p, "alt_baro": "ground", "gs": 0, "parked": True, "seen": round(now - p["last"]), "seen_pos": 0}
                         for h, p in _parked.items() if h not in live]
                _cache["body"] = json.dumps({"ac": ac + quiet, "src": url.split("/")[2]}).encode()
                _cache["t"] = now
                break
            except Exception as e:  # volgende bron proberen
                print("bron faalde:", url, e, flush=True)
        return _cache["body"]


def lookup(url, ttl):
    hit = _lookup.get(url)
    if hit and time.time() - hit[0] < ttl:
        return hit[1]
    try:
        data = get_json(url)
        body = json.dumps((data or {}).get("response") if isinstance((data or {}).get("response"), dict) else None).encode()
    except Exception as e:
        print("opzoeken faalde:", url, e, flush=True)
        body = b"null"
    _lookup[url] = (time.time(), body)
    return body


def airport(icao):
    """Vliegveld uit hexdb.io, in de vorm die adsbdb gebruikt."""
    key = "airport:" + icao
    if key not in _lookup:
        try:
            a = get_json(f"https://hexdb.io/api/v1/airport/icao/{icao}") or {}
        except Exception:
            a = {}
        name = a.get("airport") or icao
        city = re.split(r"\s+(?:International\s+)?Air(?:port|field)\b", name)[0].strip() or name  # "Amsterdam Airport Schiphol" -> "Amsterdam"
        _lookup[key] = (time.time(), {"icao_code": icao, "iata_code": a.get("iata") or icao, "name": name, "municipality": city,
                                      "latitude": a.get("latitude"), "longitude": a.get("longitude")})
    return _lookup[key][1]


def route(cs):
    """Route bij een callsign. Eerst adsbdb; zit Schiphol daar niet in (een verouderde route) of is er niets,
    dan hexdb.io, en die nemen we alleen over als Schiphol erin zit."""
    key = "route:" + cs
    hit = _lookup.get(key)
    if hit and time.time() - hit[0] < 6 * 3600:
        return hit[1]
    fr = None
    try:
        resp = (get_json(f"https://api.adsbdb.com/v0/callsign/{cs}") or {}).get("response")
        fr = resp.get("flightroute") if isinstance(resp, dict) else None
    except Exception as e:
        print("adsbdb faalde:", cs, e, flush=True)
    is_ams = lambda a: bool(a) and a.get("icao_code") == "EHAM"
    if not fr or not (is_ams(fr.get("origin")) or is_ams(fr.get("destination"))):
        try:
            legs = ((get_json(f"https://hexdb.io/api/v1/route/icao/{cs}") or {}).get("route") or "").split("-")
            if len(legs) >= 2 and "EHAM" in legs:
                fr = {**(fr or {"callsign": cs}), "origin": airport(legs[0]), "destination": airport(legs[-1]), "source": "hexdb"}
        except Exception as e:
            print("hexdb faalde:", cs, e, flush=True)
    body = json.dumps({"flightroute": fr} if fr else None).encode()
    _lookup[key] = (time.time(), body)
    return body


# Vluchtschema van Schiphol (Public Flight API v4). Werkt alleen met een eigen client-id en -secret (OAuth 2.0
# client credentials); zonder die gegevens geeft /api/flights null en toont de pagina alleen wat ADS-B weet.
SCHIPHOL_ID = os.environ.get("SCHIPHOL_CLIENT_ID", "")
SCHIPHOL_SECRET = os.environ.get("SCHIPHOL_CLIENT_SECRET", "")
SCHIPHOL_API = os.environ.get("SCHIPHOL_API", "https://api.schiphol.nl/public/public-flights/v4")
SCHIPHOL_AUTH = os.environ.get("SCHIPHOL_AUTH", "https://api.auth.schiphol.nl/oauth/token")
AMS_TZ = ZoneInfo("Europe/Amsterdam")
_token = {"v": None, "exp": 0.0}
_flights = {"t": 0.0, "busy": False, "body": None, "places": {}}


def schiphol_token():
    if _token["v"] and time.time() < _token["exp"] - 60:
        return _token["v"]
    data = urllib.parse.urlencode({"grant_type": "client_credentials", "client_id": SCHIPHOL_ID,
                                   "client_secret": SCHIPHOL_SECRET, "audience": "https://api.schiphol.nl/public"}).encode()
    j, _ = fetch(SCHIPHOL_AUTH, {"Content-Type": "application/x-www-form-urlencoded"}, data, timeout=12)
    _token.update(v=j["access_token"], exp=time.time() + int(j.get("expires_in") or 1800))
    return _token["v"]


def schiphol_get(url):
    return fetch(url, {"Authorization": "Bearer " + schiphol_token(), "Accept": "application/json"}, timeout=15)


def next_link(headers):
    for part in (headers.get("Link") or headers.get("link") or "").split(","):
        if 'rel="next"' in part:
            return part.split(";")[0].strip(" <>")
    return None


def schiphol_flights():
    """Alle vluchten van een uur geleden tot over drie uur, beide richtingen, pagina voor pagina."""
    now = datetime.now(AMS_TZ)
    fmt = lambda d: d.strftime("%Y-%m-%dT%H:%M:%S")
    params = {"fromDateTime": fmt(now - timedelta(hours=1)), "toDateTime": fmt(now + timedelta(hours=3)),
              "searchDateTimeField": "scheduleDateTime", "sort": "+scheduleDateTime", "includedelays": "false", "page": 0}
    out, url = [], f"{SCHIPHOL_API}/flights?{urllib.parse.urlencode(params)}"
    for page in range(40):
        j, hdrs = schiphol_get(url)
        batch = (j or {}).get("flights") or []
        out += batch
        nxt = next_link(hdrs)
        if nxt:
            url = nxt
        elif len(batch) >= 20:
            params["page"] = page + 1
            url = f"{SCHIPHOL_API}/flights?{urllib.parse.urlencode(params)}"
        else:
            break
    return out


def place(iata):
    """Naam van een bestemming (Nederlands en Engels), één keer opgevraagd."""
    if iata in _flights["places"]:
        return _flights["places"][iata]
    try:
        d, _ = schiphol_get(f"{SCHIPHOL_API}/destinations/{iata}")
        d = d or {}
        pn = d.get("publicName") or {}
        _flights["places"][iata] = {"city": d.get("city"), "nl": pn.get("dutch") or d.get("city"), "en": pn.get("english") or d.get("city")}
    except Exception as e:
        print("bestemming faalde:", iata, e, flush=True)
        _flights["places"][iata] = None
    return _flights["places"][iata]


def compact(f):
    """Een vlucht in de vorm die de pagina gebruikt; None voor een codeshare (die zit bij de echte vlucht)."""
    name = f.get("flightName")
    if f.get("mainFlight") and name and f["mainFlight"] != name:
        return None
    arr = f.get("flightDirection") == "A"
    states = (f.get("publicFlightState") or {}).get("flightStates") or []
    belts = (f.get("baggageClaim") or {}).get("belts") or []
    shares = (f.get("codeshares") or {}).get("codeshares") or []
    return {
        "fn": name, "cs": (f.get("prefixICAO") or "") + str(f.get("flightNumber") or ""), "dir": "A" if arr else "D",
        "sched": f.get("scheduleDateTime"),
        "est": f.get("estimatedLandingTime") if arr else f.get("publicEstimatedOffBlockTime"),
        "act": f.get("actualLandingTime") if arr else f.get("actualOffBlockTime"),
        "gate": f.get("gate"), "pier": f.get("pier"), "belt": belts[0] if belts else None,
        "reg": re.sub(r"[^A-Z0-9]", "", (f.get("aircraftRegistration") or "").upper()),
        "type": (f.get("aircraftType") or {}).get("iataSub"), "route": (f.get("route") or {}).get("destinations") or [],
        "state": states[0] if states else None, "shares": [c for c in shares if c != name],
    }


def refresh_flights():
    try:
        fl = [c for c in (compact(f) for f in schiphol_flights()) if c and c["fn"] and c["sched"]]
        codes = {c for f in fl for c in f["route"]}
        for iata in [c for c in codes if c not in _flights["places"]][:25]:  # niet te veel per keer
            place(iata)
        places = {k: v for k, v in _flights["places"].items() if v and k in codes}
        _flights["body"] = json.dumps({"flights": fl, "places": places, "updated": int(time.time())}).encode()
        _flights["t"] = time.time()
    except Exception as e:
        print("vluchtschema faalde:", e, flush=True)
        _flights["t"] = time.time() - 480  # over twee minuten opnieuw
    finally:
        _flights["busy"] = False


def flights_body():
    if not (SCHIPHOL_ID and SCHIPHOL_SECRET):
        return b"null"
    if time.time() - _flights["t"] > 600 and not _flights["busy"]:
        _flights["busy"] = True
        threading.Thread(target=refresh_flights, daemon=True).start()
    return _flights["body"] or b'{"flights":[],"places":{},"updated":0}'


class Handler(http.server.SimpleHTTPRequestHandler):
    def send_json(self, body):
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        u = urllib.parse.urlparse(self.path)
        q = urllib.parse.parse_qs(u.query)
        if u.path == "/api/planes":
            return self.send_json(fetch_planes())
        if u.path == "/api/route":
            cs = re.sub(r"[^A-Z0-9]", "", q.get("cs", [""])[0].upper())[:8]
            return self.send_json(route(cs) if cs else b"null")
        if u.path == "/api/flights":
            return self.send_json(flights_body())
        if u.path == "/api/aircraft":
            hx = re.sub(r"[^a-f0-9]", "", q.get("hex", [""])[0].lower())[:6]
            return self.send_json(lookup(f"https://api.adsbdb.com/v0/aircraft/{hx}", 24 * 3600) if hx else b"null")
        if u.path in ("/", ""):
            self.path = "/index.html"
        super().do_GET()

    def log_message(self, *args):
        pass


if __name__ == "__main__":
    os.chdir(os.path.dirname(os.path.abspath(__file__)))
    print(f"Tiny Schiphol draait op http://localhost:{PORT}", flush=True)
    print("Vluchtschema van Schiphol: " + ("aan" if SCHIPHOL_ID and SCHIPHOL_SECRET else "uit (zet SCHIPHOL_CLIENT_ID en SCHIPHOL_CLIENT_SECRET)"), flush=True)
    http.server.ThreadingHTTPServer(("127.0.0.1", PORT), Handler).serve_forever()
