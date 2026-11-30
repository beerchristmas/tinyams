# /// script
# requires-python = ">=3.11"
# dependencies = ["numpy", "pillow"]
# ///
"""Drop "trees" on the airfield: on aprons and within 40 m of taxiways and runways. The lidar sees parked and
taxiing aircraft as tall objects, and the tree step (build_trees.py) would plant a tree for each of them."""

import numpy as np

from airport_mask import mask
from config import BUILD, CX, CY, XMAX, XMIN, YMAX, YMIN

RES = 1.0


def main():
    t = np.fromfile(BUILD / "trees.bin", dtype=np.float32).reshape(-1, 10)
    m = mask((int((YMAX - YMIN) / RES), int((XMAX - XMIN) / RES)), RES, pad=40)
    col = ((t[:, 0] + CX - XMIN) / RES).astype(int).clip(0, m.shape[1] - 1)
    row = ((YMAX - (CY - t[:, 1])) / RES).astype(int).clip(0, m.shape[0] - 1)
    keep = ~m[row, col]
    t[keep].tofile(BUILD / "trees.bin")
    print(f"trees on the airfield removed: {(~keep).sum()} of {len(t)}")


if __name__ == "__main__":
    main()
