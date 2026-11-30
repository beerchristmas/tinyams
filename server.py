#!/usr/bin/env python3
"""Tiny Schiphol – serves the built site (site/) with the live data the browser can't fetch itself.

  /api/planes            live ADS-B around Schiphol (adsb.fi, with adsb.lol as a fallback)
  /api/route?cs=KLM592   the route of a callsign (adsbdb.com)
  /api/aircraft?hex=...  aircraft details and a photo (adsbdb.com)

Run:  python3 server.py      then open http://localhost:8000   (PORT=8001 python3 server.py for another port)
"""
import http.server
import json
import os
import re
import ssl
import subprocess
import threading
import time
import urllib.error
import urllib.parse
import urllib.request

PORT = int(os.environ.get("PORT", "8000"))
ROOT = os.path.dirname(os.path.abspath(__file__))
SITE = os.path.join(ROOT, "site")
SOURCES = [
    "https://opendata.adsb.fi/api/v2/lat/52.31/lon/4.76/dist/25",
    "https://api.adsb.lol/v2/point/52.31/4.76/25",
]
UA = {"User-Agent": "tiny-schiphol/1.0"}
# Python from python.org on macOS ships without root certificates; fall back to the system's.
CTX = ssl.create_default_context(cafile="/etc/ssl/cert.pem") if os.path.exists("/etc/ssl/cert.pem") else None
_cache = {"t": 0.0, "body": b'{"ac":[],"src":null}'}
_lookup = {}
_lock = threading.Lock()


def get_json(url):
    try:
        with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=8, context=CTX) as r:
            return json.load(r)
    except urllib.error.HTTPError as e:
        if e.code == 404:
            return None
        raise
    except Exception:
        out = subprocess.run(["curl", "-s", "-m", "8", "-A", UA["User-Agent"], url], capture_output=True, check=True).stdout
        return json.loads(out) if out.strip() else None


# Parked aircraft: at the gate most planes switch their transponder off and drop out of the live data. Like Tiny SFO,
# remember every aircraft that came to a stop on the airport and keep showing it there (for up to PARK_HOURS) until it
# moves again. Kept in parked.json next to this file, so a restart doesn't forget them.
PARKED_FILE = os.path.join(ROOT, "parked.json")
PARK_HOURS = 18
AIRPORT = (52.283, 52.367, 4.700, 4.805)  # lat/lon box around the airfield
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
        on_ground = a.get("alt_baro") == "ground" or (isinstance(a.get("alt_baro"), (int, float)) and a["alt_baro"] < 30 and (a.get("gs") or 0) < 60)
        at_airport = AIRPORT[0] < lat < AIRPORT[1] and AIRPORT[2] < lon < AIRPORT[3]
        if on_ground and at_airport and (a.get("gs") or 0) < 3:
            _parked[hx] = {**{k: a.get(k) for k in ("hex", "flight", "r", "t", "desc", "year", "ownOp", "lat", "lon", "track", "true_heading")}, "since": _parked.get(hx, {}).get("since", now), "last": now}
        else:
            _parked.pop(hx, None)  # moving, or flying: no longer parked
    for hx in [h for h, p in _parked.items() if now - p["last"] > PARK_HOURS * 3600]:
        del _parked[hx]
    if now - _saved > 60:
        _saved = now
        try:
            json.dump(_parked, open(PARKED_FILE, "w"))
        except Exception as e:
            print("could not save parked.json:", e, flush=True)


def fetch_planes():
    with _lock:
        if time.time() - _cache["t"] < 2.5:
            return _cache["body"]
        for url in SOURCES:
            try:
                data = get_json(url) or {}
                ac = data.get("aircraft") or data.get("ac") or []
                update_parked(ac)
                live = {a.get("hex") for a in ac}
                now = time.time()
                # Parked planes that went quiet: their last spot, marked as parked, with how long ago they were heard.
                quiet = [{**p, "alt_baro": "ground", "gs": 0, "parked": True, "seen": round(now - p["last"]), "seen_pos": 0}
                         for h, p in _parked.items() if h not in live]
                _cache.update(t=now, body=json.dumps({"ac": ac + quiet, "src": url.split("/")[2]}).encode())
                break
            except Exception as e:
                print("source failed:", url, e, flush=True)
        return _cache["body"]


def lookup(url, ttl):
    hit = _lookup.get(url)
    if hit and time.time() - hit[0] < ttl:
        return hit[1]
    try:
        data = get_json(url) or {}
        body = json.dumps(data.get("response") if isinstance(data.get("response"), dict) else None).encode()
    except Exception as e:
        print("lookup failed:", url, e, flush=True)
        body = b"null"
    _lookup[url] = (time.time(), body)
    return body


class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=SITE, **kw)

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
            return self.send_json(lookup(f"https://api.adsbdb.com/v0/callsign/{cs}", 6 * 3600) if cs else b"null")
        if u.path == "/api/aircraft":
            hx = re.sub(r"[^a-f0-9]", "", q.get("hex", [""])[0].lower())[:6]
            return self.send_json(lookup(f"https://api.adsbdb.com/v0/aircraft/{hx}", 24 * 3600) if hx else b"null")
        super().do_GET()

    def log_message(self, *args):
        pass


if __name__ == "__main__":
    if not os.path.isdir(SITE):
        raise SystemExit("site/ is missing: run ./build.sh (or ./site.sh after a render) first")
    print(f"Tiny Schiphol: http://localhost:{PORT}", flush=True)
    http.server.ThreadingHTTPServer(("127.0.0.1", PORT), Handler).serve_forever()
