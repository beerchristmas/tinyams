"""The guided tour (history.json). Helenaveen had a tour along its historic places; Tiny Schiphol has none yet,
so this writes an empty tour that the viewer simply leaves out."""

import json

from config import BUILD


def main():
    (BUILD / "history").mkdir(parents=True, exist_ok=True)
    (BUILD / "history.json").write_text(json.dumps({"stops": []}))


if __name__ == "__main__":
    main()
