#!/usr/bin/env python3
"""Tiny Schiphol – mini-server.

Serveert de pagina en haalt live data op die browsers niet rechtstreeks mogen ophalen:
  /api/planes            live ADS-B (adsb.fi, met adsb.lol als reserve)
  /api/route?cs=KLM592   route bij een callsign (adsbdb.com)
  /api/aircraft?hex=...  toestelgegevens + foto (adsbdb.com)

Starten:  python3 server.py      en open dan http://localhost:8000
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

PORT = int(os.environ.get("PORT", "8000"))
SOURCES = [
    "https://opendata.adsb.fi/api/v2/lat/52.31/lon/4.76/dist/25",
    "https://api.adsb.lol/v2/point/52.31/4.76/25",
]
_cache = {"t": 0.0, "body": b'{"ac":[],"src":null}'}
_lookup = {}  # url → (tijd, body)
_lock = threading.Lock()


def get_json(url):
    """Eerst via Python; lukt dat niet (bv. ontbrekende SSL-certificaten op macOS), dan via curl."""
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "tiny-schiphol/1.0"})
        with urllib.request.urlopen(req, timeout=8) as r:
            return json.load(r)
    except urllib.error.HTTPError as e:
        if e.code == 404:
            return None
        raise
    except Exception:
        out = subprocess.run(["curl", "-s", "-m", "8", "-A", "tiny-schiphol/1.0", url],
                             capture_output=True, check=True).stdout
        return json.loads(out) if out.strip() else None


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
            # Een stand heeft maar plek voor een toestel: een ouder geparkeerd toestel op (bijna) dezelfde plek is
            # dus al vertrokken zonder dat we het zagen rijden. Weg ermee, anders staan ze over elkaar heen.
            for other in [h for h, p in _parked.items() if h != hx and abs(p["lat"] - lat) < 0.0004 and abs(p["lon"] - lon) < 0.0006
                          and ((p["lat"] - lat) * 111320) ** 2 + ((p["lon"] - lon) * 68000) ** 2 < 35 ** 2]:
                del _parked[other]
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
        if u.path == "/api/routes":  # meerdere routes in één verzoek, zoals de Worker
            out = {}
            for cs in dict.fromkeys(re.sub(r"[^A-Z0-9]", "", c)[:8] for c in q.get("cs", [""])[0].upper().split(",")):
                if cs and len(out) < 10:
                    r = json.loads(route(cs)); out[cs] = r.get("flightroute") if r else None
            return self.send_json(json.dumps(out).encode())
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
    http.server.ThreadingHTTPServer(("127.0.0.1", PORT), Handler).serve_forever()
