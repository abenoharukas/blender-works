#!/usr/bin/env python3
"""Render saved NSX v3 review views in a fresh Blender process."""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

import bpy

ROOT = Path(__file__).resolve().parent
OUT_DIR = Path("/tmp/blender-works/NSX")
VIEWS = {
    "front": ("Camera_V3_Front", "v3-ortho-front.png"),
    "rear": ("Camera_V3_Rear", "v3-ortho-rear.png"),
    "side": ("Camera_V3_Side", "v3-ortho-side.png"),
    "top": ("Camera_V3_Top", "v3-ortho-top.png"),
    "3q": ("Camera_V3_ThreeQuarter", "v3-3q-front.png"),
    "rear3q": ("Camera_V3_RearThreeQuarter", "v3-3q-rear.png"),
}


def parse_args():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    parser = argparse.ArgumentParser()
    parser.add_argument("--views", nargs="+", choices=tuple(VIEWS), default=list(VIEWS))
    return parser.parse_args(argv)


def main():
    args = parse_args()
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    scene = bpy.context.scene
    for view in args.views:
        camera_name, filename = VIEWS[view]
        scene.camera = bpy.data.objects[camera_name]
        if view in {"3q", "rear3q"}:
            scene.render.resolution_x, scene.render.resolution_y = 1400, 900
        else:
            scene.render.resolution_x, scene.render.resolution_y = 1200, 1200
        scene.render.filepath = str(OUT_DIR / filename)
        bpy.context.view_layer.update()
        bpy.ops.render.render(write_still=True)


if __name__ == "__main__":
    main()
