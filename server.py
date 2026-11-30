#!/usr/bin/env python3
"""Tiny Schiphol – mini-server.

Serveert de pagina en haalt live data op die browsers niet rechtstreeks mogen ophalen:
  /api/planes            live ADS-B (adsb.fi, met adsb.lol als reserve)
  /api/route?cs=KLM592   route bij een callsign (adsbdb.com)
  /api/aircraft?hex=...  toestelgegevens + foto (adsbdb.com)

Starten:  python3 server.py      en open dan http://localhost:8000
"""
from collections import OrderedDict
import http.server
import json
import math
import os
import re
import ssl
import subprocess
import tempfile
import threading
import time
import urllib.error
import urllib.parse
import urllib.request

PORT = int(os.environ.get("PORT", "8000"))
SOURCES = [
    "https://opendata.adsb.fi/api/v2/lat/52.31/lon/4.76/dist/25",
    "https://api.adsb.lol/v2/point/52.31/4.76/25",
]
ALLOWED_UPSTREAM_HOSTS = {"opendata.adsb.fi", "api.adsb.lol", "api.adsbdb.com", "hexdb.io"}
MAX_RESPONSE_BYTES = 5 * 1024 * 1024
MAX_LOOKUP_ENTRIES = 2000
MAX_PARKED_ENTRIES = 500
ERROR_TTL = 60
HEX_RE = re.compile(r"^[0-9a-f]{6}$")
ICAO_RE = re.compile(r"^[A-Z0-9]{4}$")
CSP = (
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
    "img-src 'self' https://airport-data.com https://*.airport-data.com "
    "https://*.jetphotos.com https://*.plnspttrs.net https://*.planespotters.net; "
    "connect-src 'self' https://tinyams-api.tinyschiphol.workers.dev https://api.open-meteo.com; "
    "object-src 'none'; base-uri 'self'; form-action 'none'; frame-ancestors 'none'"
)

_cache = {"t": 0.0, "body": b'{"ac":[],"src":null}'}
_lookup = OrderedDict()  # key → (vervaltijd, waarde)
_lock = threading.Lock()
_lookup_lock = threading.Lock()


class _SafeRedirectHandler(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        u = urllib.parse.urlparse(newurl)
        if u.scheme != "https" or u.hostname not in ALLOWED_UPSTREAM_HOSTS:
            raise urllib.error.URLError(f"Geblokkeerde redirect naar {newurl}")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


_opener = urllib.request.build_opener(_SafeRedirectHandler())


def _is_ssl_error(err):
    return isinstance(err, ssl.SSLError) or (
        isinstance(err, urllib.error.URLError) and isinstance(err.reason, ssl.SSLError)
    )


def get_json(url):
    """Eerst via Python; alleen bij een SSL-certificaatfout (bv. macOS) via curl."""
    u = urllib.parse.urlparse(url)
    if u.scheme != "https" or u.hostname not in ALLOWED_UPSTREAM_HOSTS:
        raise ValueError(f"Niet-toegestane upstream URL: {url}")
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "tiny-schiphol/1.0"})
        with _opener.open(req, timeout=8) as r:
            raw = r.read(MAX_RESPONSE_BYTES + 1)
            if len(raw) > MAX_RESPONSE_BYTES:
                raise ValueError("Upstream antwoord te groot")
            return json.loads(raw) if raw.strip() else None
    except urllib.error.HTTPError as e:
        if e.code == 404:
            return None
        raise
    except Exception as e:
        if not _is_ssl_error(e):
            raise
        res = subprocess.run(
            ["curl", "-sS", "-g", "-m", "8", "--proto", "=https",
             "--max-filesize", str(MAX_RESPONSE_BYTES), "-A", "tiny-schiphol/1.0",
             "-w", "\n%{http_code}", "--", url],
            capture_output=True, check=True,
        )
        body, _, code = res.stdout.rpartition(b"\n")
        if code == b"404":
            return None
        if not code.startswith(b"2"):
            raise RuntimeError(f"curl HTTP {code.decode('ascii', 'replace')}")
        if len(body) > MAX_RESPONSE_BYTES:
            raise ValueError("Upstream antwoord te groot")
        return json.loads(body) if body.strip() else None


def _lookup_get(key):
    now = time.time()
    with _lookup_lock:
        hit = _lookup.get(key)
        if hit and now < hit[0]:
            _lookup.move_to_end(key)
            return True, hit[1]
        if hit:
            del _lookup[key]
    return False, None


def _lookup_set(key, value, ttl):
    with _lookup_lock:
        _lookup[key] = (time.time() + ttl, value)
        _lookup.move_to_end(key)
        while len(_lookup) > MAX_LOOKUP_ENTRIES:
            _lookup.popitem(last=False)


# Geparkeerde toestellen: aan de gate zetten de meeste vliegtuigen hun transponder uit en verdwijnen ze uit de live
# data. Net als Tiny SFO onthouden we elk toestel dat op Schiphol tot stilstand kwam en laten we het daar staan
# (tot PARK_HOURS) totdat het weer beweegt. Bewaard in parked.json, zodat een herstart ze niet vergeet.
PARKED_DIR = os.path.dirname(os.path.abspath(__file__))
PARKED_FILE = os.path.join(PARKED_DIR, "parked.json")
PARK_HOURS = 18
AIRPORT = (52.283, 52.367, 4.700, 4.805)  # lat/lon-vak rond het vliegveld
try:
    with open(PARKED_FILE, encoding="utf-8") as _f:
        _loaded = json.load(_f)
    _parked = {
        k.lower(): v for k, v in _loaded.items()
        if isinstance(k, str) and HEX_RE.fullmatch(k.lower()) and isinstance(v, dict)
    } if isinstance(_loaded, dict) else {}
except Exception:
    _parked = {}
_saved = 0.0


def _save_parked():
    tmp_path = None
    try:
        with tempfile.NamedTemporaryFile(
            "w", encoding="utf-8", dir=PARKED_DIR, prefix=".parked.", suffix=".tmp", delete=False
        ) as f:
            tmp_path = f.name
            json.dump(_parked, f)
        os.replace(tmp_path, PARKED_FILE)
    except Exception as e:
        print("parked.json opslaan mislukt:", e, flush=True)
        if tmp_path and os.path.exists(tmp_path):
            try:
                os.unlink(tmp_path)
            except OSError:
                pass


def update_parked(ac):
    global _saved
    now = time.time()
    for a in ac:
        if not isinstance(a, dict):
            continue
        raw_hx = a.get("hex")
        hx = raw_hx.strip().lower() if isinstance(raw_hx, str) else ""
        lat, lon = a.get("lat"), a.get("lon")
        if not HEX_RE.fullmatch(hx) or not isinstance(lat, (int, float)) or not isinstance(lon, (int, float)):
            continue
        if not (math.isfinite(lat) and math.isfinite(lon)):
            continue
        gs = a.get("gs") if isinstance(a.get("gs"), (int, float)) and math.isfinite(a.get("gs")) else 0
        alt = a.get("alt_baro")
        on_ground = alt == "ground" or (isinstance(alt, (int, float)) and alt < 30 and gs < 60)
        at_airport = AIRPORT[0] < lat < AIRPORT[1] and AIRPORT[2] < lon < AIRPORT[3]
        if on_ground and at_airport and gs < 3:
            keep = {k: a.get(k) for k in ("hex", "flight", "r", "t", "desc", "year", "ownOp", "lat", "lon", "track", "true_heading")}
            keep["hex"] = hx
            flight = keep["flight"] if isinstance(keep["flight"], str) else ""
            keep["flight"] = flight.replace("@", "").strip() or _parked.get(hx, {}).get("flight")  # "@@@@@@@@" = geen vluchtnaam
            _parked[hx] = {**keep, "since": _parked.get(hx, {}).get("since", now), "last": now}
            # Een stand heeft maar plek voor een toestel: een ouder geparkeerd toestel op (bijna) dezelfde plek is
            # dus al vertrokken zonder dat we het zagen rijden. Weg ermee, anders staan ze over elkaar heen.
            for other in [h for h, p in _parked.items() if h != hx and abs(p["lat"] - lat) < 0.0004 and abs(p["lon"] - lon) < 0.0006
                          and ((p["lat"] - lat) * 111320) ** 2 + ((p["lon"] - lon) * 68000) ** 2 < 35 ** 2]:
                del _parked[other]
        else:
            _parked.pop(hx, None)  # rijdt of vliegt: niet meer geparkeerd
    for hx in [h for h, p in _parked.items() if now - p.get("last", 0) > PARK_HOURS * 3600]:
        del _parked[hx]
    if len(_parked) > MAX_PARKED_ENTRIES:
        oldest = sorted(_parked.items(), key=lambda kv: kv[1].get("last", 0))
        for hx, _ in oldest[: len(_parked) - MAX_PARKED_ENTRIES]:
            del _parked[hx]
    if now - _saved > 60:
        _saved = now
        _save_parked()


def fetch_planes():
    with _lock:
        if time.time() - _cache["t"] < 2.5:
            return _cache["body"]
        for url in SOURCES:
            try:
                data = get_json(url) or {}
                ac = data.get("aircraft") or data.get("ac") or []
                if not isinstance(ac, list):
                    ac = []
                update_parked(ac)
                live = {a.get("hex").strip().lower() for a in ac if isinstance(a, dict) and isinstance(a.get("hex"), str)}
                now = time.time()
                # Stilgevallen geparkeerde toestellen: hun laatste plek, gemarkeerd als geparkeerd.
                quiet = [{**p, "alt_baro": "ground", "gs": 0, "parked": True, "seen": round(now - p["last"]), "seen_pos": 0}
                         for h, p in _parked.items() if h not in live]
                _cache["body"] = json.dumps({"ac": ac + quiet, "src": urllib.parse.urlparse(url).hostname}).encode()
                _cache["t"] = now
                break
            except Exception as e:  # volgende bron proberen
                print("bron faalde:", url, e, flush=True)
        return _cache["body"]


def lookup(url, ttl):
    found, body = _lookup_get(url)
    if found:
        return body
    ok = True
    try:
        data = get_json(url)
        body = json.dumps((data or {}).get("response") if isinstance((data or {}).get("response"), dict) else None).encode()
    except Exception as e:
        print("opzoeken faalde:", url, e, flush=True)
        body = b"null"
        ok = False
    _lookup_set(url, body, ttl if ok else ERROR_TTL)
    return body


def airport(icao):
    """Vliegveld uit hexdb.io, in de vorm die adsbdb gebruikt."""
    code = icao.strip().upper() if isinstance(icao, str) else ""
    if not ICAO_RE.fullmatch(code):
        return None
    key = "airport:" + code
    found, val = _lookup_get(key)
    if found:
        return val
    ok = True
    try:
        a = get_json(f"https://hexdb.io/api/v1/airport/icao/{code}") or {}
    except Exception:
        a = {}
        ok = False
    name = a.get("airport") or code
    city = re.split(r"\s+(?:International\s+)?Air(?:port|field)\b", name)[0].strip() or name  # "Amsterdam Airport Schiphol" -> "Amsterdam"
    val = {
        "icao_code": code,
        "iata_code": a.get("iata") or code,
        "name": name,
        "municipality": city,
        "latitude": a.get("latitude"),
        "longitude": a.get("longitude"),
    }
    _lookup_set(key, val, 24 * 3600 if ok else ERROR_TTL)
    return val


def route(cs):
    """Route bij een callsign. Eerst adsbdb; zit Schiphol daar niet in (een verouderde route) of is er niets,
    dan hexdb.io, en die nemen we alleen over als Schiphol erin zit."""
    key = "route:" + cs
    found, body = _lookup_get(key)
    if found:
        return body
    fr = None
    ok = True
    try:
        resp = (get_json(f"https://api.adsbdb.com/v0/callsign/{cs}") or {}).get("response")
        fr = resp.get("flightroute") if isinstance(resp, dict) else None
    except Exception as e:
        print("adsbdb faalde:", cs, e, flush=True)
        ok = False
    is_ams = lambda a: bool(a) and a.get("icao_code") == "EHAM"
    if not fr or not (is_ams(fr.get("origin")) or is_ams(fr.get("destination"))):
        try:
            raw_route = (get_json(f"https://hexdb.io/api/v1/route/icao/{cs}") or {}).get("route") or ""
            legs = [leg.strip().upper() for leg in raw_route.split("-") if leg.strip()]
            if len(legs) >= 2 and "EHAM" in legs and ICAO_RE.fullmatch(legs[0]) and ICAO_RE.fullmatch(legs[-1]):
                orig, dest = airport(legs[0]), airport(legs[-1])
                if orig and dest:
                    fr = {**(fr or {"callsign": cs}), "origin": orig, "destination": dest, "source": "hexdb"}
                    ok = True
        except Exception as e:
            print("hexdb faalde:", cs, e, flush=True)
            ok = False
    body = json.dumps({"flightroute": fr} if fr else None).encode()
    _lookup_set(key, body, 6 * 3600 if ok else ERROR_TTL)
    return body


class Handler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Cross-Origin-Resource-Policy", "same-origin")
        self.send_header("Content-Security-Policy", CSP)
        super().end_headers()

    def send_json(self, body):
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    # Alleen verzoeken voor onze eigen naam. Een andere site kan zijn domeinnaam naar 127.0.0.1 laten wijzen
    # (DNS-rebinding) en zo deze server uitlezen; de browser stuurt dan zijn eigen naam mee in Host.
    def host_ok(self):
        port = getattr(self.server, "server_port", PORT)
        allowed = {f"localhost:{port}", f"127.0.0.1:{port}", f"[::1]:{port}"}
        if port == 80:
            allowed |= {"localhost", "127.0.0.1", "[::1]"}
        return self.headers.get("Host", "").lower() in allowed

    # Alleen de bestanden die de live pagina zelf nodig heeft (allowlist): dus niet .git, parked.json, server.py,
    # tools/ of render/. Geen percent-encoded paden, geen punt aan het begin van een naam, geen \ of :.
    PUBLIC = re.compile(r"/(|index\.html|app\.js|data\.js|planes/[\w\-]+\.(?:webp|png|json))|/api/(?:planes|route|aircraft)")

    def refuse(self):
        if not self.host_ok():
            self.send_error(403, "Onbekende host")
            return True
        raw_path = urllib.parse.urlparse(self.path).path
        unquoted = urllib.parse.unquote(raw_path)
        if raw_path != unquoted or not self.PUBLIC.fullmatch(unquoted):
            self.send_error(404)
            return True
        return False

    def do_HEAD(self):
        if not self.refuse():
            super().do_HEAD()

    def do_GET(self):
        if self.refuse():
            return
        u = urllib.parse.urlparse(self.path)
        q = urllib.parse.parse_qs(u.query)
        if u.path == "/api/planes":
            return self.send_json(fetch_planes())
        if u.path == "/api/route":
            cs = re.sub(r"[^A-Z0-9]", "", q.get("cs", [""])[0].upper())[:8]
            return self.send_json(route(cs) if cs else b"null")
        if u.path == "/api/aircraft":
            hx = re.sub(r"[^a-f0-9]", "", q.get("hex", [""])[0].lower())[:6]
            return self.send_json(lookup(f"https://api.adsbdb.com/v0/aircraft/{hx}", 24 * 3600) if HEX_RE.fullmatch(hx) else b"null")
        if u.path in ("/", ""):
            self.path = "/index.html"
        super().do_GET()

    def log_message(self, *args):
        pass


if __name__ == "__main__":
    os.chdir(PARKED_DIR)
    print(f"Tiny Schiphol draait op http://localhost:{PORT}", flush=True)
    http.server.ThreadingHTTPServer(("127.0.0.1", PORT), Handler).serve_forever()
