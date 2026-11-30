"""The guided tour (history.json). Helenaveen had a tour along its historic places; Tiny Schiphol has none yet,
so this writes an empty tour that the viewer simply leaves out. It keeps the two photo helpers that
build_hotspots.py uses."""

import hashlib
import json
import time
import urllib.error
import urllib.parse
import urllib.request

from config import BUILD


def commons_thumb(name, width=960):  # Wikimedia only serves a fixed set of thumbnail widths
    h = hashlib.md5(name.encode()).hexdigest()
    q = urllib.parse.quote(name)
    return f"https://upload.wikimedia.org/wikipedia/commons/thumb/{h[0]}/{h[:2]}/{q}/{width}px-{q}"


def download(url, tries=6):
    """Wikimedia rate-limits bursts of thumbnail requests; wait and retry."""
    req = urllib.request.Request(url, headers={"User-Agent": "tiny-schiphol/0.1 (personal map)"})
    for attempt in range(tries):
        try:
            data = urllib.request.urlopen(req, timeout=60).read()
            time.sleep(3)
            return data
        except urllib.error.HTTPError as e:
            if e.code != 429 or attempt == tries - 1:
                raise
            time.sleep(15 * (attempt + 1))


def main():
    (BUILD / "history").mkdir(parents=True, exist_ok=True)
    (BUILD / "history.json").write_text(json.dumps({"stops": []}))


if __name__ == "__main__":
    main()
