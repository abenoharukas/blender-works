"""Build a Blender scene of the largest of the three ships in
``longtest 25.skp``: the 345 x 64 x 58 m purple-hulled liner.

The previous conversion invented extra geometry (V-stem, full-beam
bulkhead, convex-hull deck fills, promenade liners) and recolored the
slate-blue hull as navy.  This rebuild is a faithful import:

* keep the SketchUp mesh and material colours, hull shape untouched
  (no lofted bow/stern skins);
* drop zero-area triangles;
* push coplanar material layers a few centimetres apart so they stop
  z-fighting;
* add a solid deck slab on every storey inside the SKP walls, and
  clear reflective glass divided by frames;
* centre the waterline at the origin.

Run:
    blender --background --factory-startup --python-exit-code 1 \\
        --python build_ship.py
    blender ... --python build_ship.py -- --no-render
"""

from __future__ import annotations

import json
import math
import os
import random
import sys

import bmesh
import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from mathutils.geometry import tessellate_polygon
from mathutils.kdtree import KDTree

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "shared"))
from materials import (CEILING_LIGHT_DAYLIGHT, CEILING_LIGHT_WARM,  # noqa: E402
                       make_ceiling_light, make_glass)

DATA = os.path.join(HERE, "ship_data")
OUT = os.path.join(HERE, "out")

ARGS = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
RENDER = "--no-render" not in ARGS

# sRGB SketchUp factors from the SKP (mat 26 = slate-blue / "purple" hull).
# last field is an optional SKP texture; we skip it at ship scale.
MATS = {
    0:  ("Hull_White",           (1.000, 1.000, 1.000), 0.34, 0.00, 1.00, None),
    1:  ("Hull_Shadow",          (0.416, 0.416, 0.416), 0.42, 0.10, 1.00, None),
    2:  ("Trim_DarkBrown",       (0.200, 0.141, 0.102), 0.55, 0.00, 1.00, None),
    3:  ("Pale_Blue",            (0.941, 0.973, 1.000), 0.35, 0.00, 1.00, None),
    4:  ("Light_Grey",           (0.749, 0.749, 0.749), 0.40, 0.10, 1.00, None),
    5:  ("Hull_Charcoal",        (0.318, 0.318, 0.318), 0.28, 0.10, 1.00, None),
    6:  ("Superstructure_White", (1.000, 1.000, 1.000), 0.32, 0.00, 1.00, None),
    7:  ("Trim_Green",           (0.561, 0.737, 0.561), 0.45, 0.00, 1.00, None),
    8:  ("Glass_Canopy",         (0.243, 0.357, 0.020), 0.06, 0.05, 0.18, None),
    9:  ("Glass_Canopy_Back",    (0.243, 0.357, 0.020), 0.06, 0.05, 0.18, None),
    10: ("Off_White",            (0.961, 0.961, 0.961), 0.38, 0.00, 1.00, None),
    11: ("Window_Glass",         (0.835, 0.878, 0.878), 0.08, 0.05, 0.55, "tex_0.jpg"),
    12: ("Panel_Grey",           (0.600, 0.600, 0.600), 0.45, 0.10, 1.00, "tex_1.jpg"),
    13: ("Deck_Wood",            (0.800, 0.690, 0.498), 0.52, 0.00, 1.00, "tex_2.jpg"),
    14: ("Wood_Siding_Back",     (0.800, 0.690, 0.498), 0.52, 0.00, 1.00, "tex_2.jpg"),
    15: ("Beadboard",            (0.855, 0.561, 0.353), 0.50, 0.00, 1.00, "tex_3.jpg"),
    16: ("Glass_Frosted",        (0.722, 0.722, 0.722), 0.22, 0.00, 0.80, "tex_4.jpg"),
    17: ("Glass_Ribbed",         (0.553, 0.620, 0.569), 0.16, 0.10, 0.75, "tex_5.jpg"),
    18: ("Glass_Ribbed_Back",    (0.553, 0.620, 0.569), 0.16, 0.10, 0.75, "tex_5.jpg"),
    19: ("Cladding_White",       (0.812, 0.812, 0.812), 0.42, 0.00, 1.00, "tex_6.jpg"),
    20: ("Cladding_White_Back",  (0.812, 0.812, 0.812), 0.42, 0.00, 1.00, "tex_6.jpg"),
    21: ("Deck_Beige",           (0.961, 0.961, 0.863), 0.45, 0.00, 1.00, None),
    22: ("Siding_Wood",          (0.749, 0.518, 0.392), 0.52, 0.00, 1.00, "tex_7.jpg"),
    23: ("Deck_Tan",             (0.635, 0.494, 0.373), 0.55, 0.00, 1.00, "tex_8.jpg"),
    24: ("Accent_LightBlue",     (0.635, 0.733, 0.812), 0.36, 0.00, 1.00, None),
    25: ("Pool_Water",           (0.498, 1.000, 0.831), 0.04, 0.00, 1.00, None),
    26: ("Hull_Purple",          (0.282, 0.239, 0.545), 0.28, 0.05, 1.00, None),
    27: ("Glass_Block",          (0.486, 0.486, 0.475), 0.12, 0.15, 0.80, "tex_9.jpg"),
    28: ("White_Soft",           (0.886, 0.886, 0.886), 0.38, 0.00, 1.00, None),
    29: ("Glass_Block_Back",     (0.486, 0.486, 0.475), 0.12, 0.15, 0.80, "tex_9.jpg"),
    30: ("Siding_Wood_Back",     (0.749, 0.518, 0.392), 0.52, 0.00, 1.00, "tex_7.jpg"),
    31: ("Aquamarine_Back",      (0.498, 1.000, 0.831), 0.15, 0.00, 1.00, None),
    32: ("Accent_LightBlue_2",   (0.635, 0.733, 0.812), 0.36, 0.00, 1.00, None),
    33: ("Detail_Dark_Back",     (0.318, 0.318, 0.318), 0.50, 0.30, 1.00, None),
    34: ("Glass_Resin",          (0.722, 0.722, 0.722), 0.20, 0.00, 0.80, "tex_4.jpg"),
    35: ("Lawn_Green",           (0.416, 0.616, 0.216), 0.70, 0.00, 1.00, "tex_10.jpg"),
    36: ("Detail_Charcoal",      (0.216, 0.216, 0.216), 0.45, 0.20, 1.00, None),
    37: ("Lifeboat_Orange",      (1.000, 0.247, 0.000), 0.38, 0.00, 1.00, None),
    38: ("Deck_Beige_Back",      (0.961, 0.961, 0.863), 0.45, 0.00, 1.00, None),
    39: ("Accent_Red",           (1.000, 0.255, 0.275), 0.38, 0.00, 1.00, None),
}

# World-space mid-point of the SKP purple ship (before centering).
SHIP_CENTER = ((-53.16 + 291.84) / 2, (-252.09 + -188.09) / 2)
SHIP_WATERLINE = 0.0

# Storey levels (m above waterline) that get a full deck slab: the hull
# decks behind the portholes and every superstructure storey, read from the
# SKP glazing/cladding bands (18-22.5-27, then 3 m to 36 after removing one
# 3 m cabin storey, roof 36.5, top 41).
DECK_LEVELS = (6.0, 9.0, 12.0, 15.0, 18.0, 22.5, 27.0, 30.0, 33.0, 36.5, 41.0)
DECK_CELL = 0.2          # raster resolution of the deck outline
DECK_T = 0.30            # slab thickness
DECK_DROP = 0.04         # slab top below the storey level (under SKP decks)
DECK_SPECKLE = 6         # cells: opening radius against stray slab bits
DECK_GAP = 8             # cells: closes wall gaps up to ~3 m (balcony doors)

# Curtain-wall frames on every glazed face (chunky marine-grade structural ribs).
GLASS_TINT = (0.93, 0.97, 1.00)
FRAME_SPACING = 1.8      # mullion module along the pane
FRAME_EDGE = (0.30, 0.50)     # boundary frame width, depth (strictly inside glass)
FRAME_MULLION = (0.22, 0.42)  # narrower & shallower than edges: no coplanar joints
FRAME_END_GAP = 0.015    # bar ends pulled in off the surfaces panes meet
FRAME_GLASS_GAP = 0.015  # clearance behind the outer glass skin (flush glazing)
FRAMED_GLASS = ("Window_Glass", "Glass_Ribbed", "Glass_Ribbed_Back")

# 50 m superyacht-style railings replacing the SKP frosted-glass parapets:
# lower half solid white painted-metal bulwark (0.75 m) + upper half open white
# stanchion guardrail with two intermediate horizontal bars (total 1.50 m).
RAILING_BULWARK_H = 0.70     # solid white metal lower wall
RAILING_CAP_H = 0.05         # slightly wider cap moulding (top at +0.75 m)
RAILING_BULWARK_W = 0.18
RAILING_CAP_W = 0.22
RAILING_TOP_W, RAILING_TOP_H = 0.08, 0.06
RAILING_BAR_W, RAILING_BAR_H = 0.035, 0.035
RAILING_BAR_ZS = (0.98, 1.21)  # two horizontal guard rails in upper 0.75 m
RAILING_POST_W = 0.06
RAILING_POST_SPACING = 1.50
# SKP paints the whole porthole storey as Window_Glass / Frosted / Ribbed.
# Only the ~1.8 m circular ports are glass; the rest of that storey is hull.
PORTHOLE_Z0, PORTHOLE_Z1 = 17.5, 22.5
PORTHOLE_DISK_AREA = 0.35   # one 22-gon port fan triangle is ~0.2 m2
HULL_FROM_GLASS = 6         # Superstructure_White
GLASS_MATS = (8, 9, 11, 16, 17, 18, 27, 29, 34)


def srgb_to_linear(c: float) -> float:
    if c <= 0.04045:
        return c / 12.92
    return ((c + 0.055) / 1.055) ** 2.4


def is_glass(name: str) -> bool:
    return name.startswith("Glass") or name == "Window_Glass"


def make_material(idx: int) -> bpy.types.Material:
    name, color, rough, metal, alpha, _tex = MATS[idx]
    if is_glass(name):
        # clear, reflective float glass shared with the other buildings
        return make_glass(name=name, engine="BLENDER_EEVEE", tint=GLASS_TINT)
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes["Principled BSDF"]
    lin = tuple(srgb_to_linear(c) for c in color)
    bsdf.inputs["Base Color"].default_value = (*lin, 1.0)
    bsdf.inputs["Roughness"].default_value = rough
    bsdf.inputs["Metallic"].default_value = metal
    bsdf.inputs["Alpha"].default_value = alpha
    bsdf.inputs["IOR"].default_value = 1.45
    if name == "Hull_Purple":
        bsdf.inputs["Specular IOR Level"].default_value = 0.55
        bsdf.inputs["Coat Weight"].default_value = 0.25
        bsdf.inputs["Coat Roughness"].default_value = 0.12
    return mat


def clear_scene() -> None:
    bpy.ops.wm.read_factory_settings(use_empty=True)
    for block in (bpy.data.meshes, bpy.data.materials, bpy.data.images,
                  bpy.data.cameras, bpy.data.lights):
        for item in list(block):
            if item.users == 0:
                block.remove(item)


def _load_ship_triangles():
    data = np.load(os.path.join(DATA, "ship_mesh.npz"))
    meta = json.load(open(os.path.join(DATA, "parts.json")))
    tris, uvs, mats = [], [], []
    for i, part in enumerate(meta["parts"]):
        pos = data[f"p{i}_pos"]
        idx = data[f"p{i}_idx"].ravel().reshape(-1, 3)
        uv = data[f"p{i}_uv"]
        tris.append(pos[idx])
        uvs.append(uv[idx])
        mats.append(np.full(len(idx), part["mat"], dtype=np.int32))
    return np.concatenate(tris), np.concatenate(uvs), np.concatenate(mats)


# Midship curved glass bay, two storeys (z 17.95-22.45-26.95): the SKP has
# it on the -y side only; mirror its glass walls and roof to +y (that side
# already has the 22.45 m deck in between).
ARC_BAY_X = (-17.6, 38.6)
ARC_BAY_Z = (17.8, 27.3)
ARC_BAY_Y = (21.9, 27.3)
ARC_BAY_MATS = (11, 18)   # Window_Glass wall, Glass_Ribbed_Back roof


# Remove the lowest 3 m balcony-cabin storey (z 26.95-29.95 m) and drop
# everything above it by 3 m so the 4 cabin storeys become 3 while keeping
# the 45-degree bow/stern setback slope intact.
DROP_STOREY_Z0 = 26.95
DROP_STOREY_Z1 = 29.95
DROP_STOREY_H = DROP_STOREY_Z1 - DROP_STOREY_Z0

# Midship cutout (X in [-16.50, +37.50]): remove the remaining cabin storey
# inside the cutout (z 26.95-29.95 m) and drop the pool atrium above it
# (z 29.95-36.95 m) by 3 m so the pool rests directly on the 26.95 m glass bay.
MIDSHIP_X0, MIDSHIP_X1 = -16.50, 37.50
MIDSHIP_POOL_Z1 = 37.00

# Full-height vertical core shafts matching the two top-deck white core boxes
# (forward mast core and aft funnel core), running from keel to top deck.
CORE_SHAFTS = (
    (-39.18, -18.36, -10.00, 10.00),   # forward core under twin masts
    (37.51,   64.37, -10.00, 10.00),   # aft core under red funnel
)
CORE_SHAFT_Z0, CORE_SHAFT_Z1 = 0.05, 40.95

# Top-deck glass houses: trim each 42x20 m twin-X house in half to 21x20 m,
# keeping the bay closer to its core shaft and sliding the outer white end cap
# inward by one bay (20.98 m) to close the trimmed end.
TOP_GLASS_TRIM = (
    # (span_x0, span_x1, drop_x0, drop_x1, shift_outer_x)
    (-95.10, -45.00, -91.00, -70.02, +20.98),   # forward: drop bow half
    ( 64.30, 114.40,  89.35, 110.33, -20.98),   # aft: drop stern half
)

# Smooth multi-station vertical axe bow (Icon of the Seas style, x in [-162.5, -78.5],
# z in [-0.05, 14.95]): completely vertical stem at x = -162.5 m from forecastle down
# through the waterline, lofted smoothly across BOW_STATIONS to meet full beam
# (|y|=22.03) C1-tangently along the gentle crease (-128.5, 14.95) -> (-78.5, -0.05).
BOW_SHORTEN = 10.0
BOW_STEM_TOP_X = -162.50
BOW_STEM_WL_X = -162.50
BOW_FLARE_TOP_X, BOW_FLARE_TOP_Z = -128.50, 14.95
BOW_FLARE_BOT_X, BOW_FLARE_BOT_Z = -78.50, -0.05
BOW_FLARE_BEAM_Y = 22.00
BOW_OUTER_BEAM_Y = 22.03       # matches coplanar-offset Hull_Purple side plate
BOW_STATIONS = 10
BOW_Z_LEVELS = (-0.05, 2.95, 5.95, 8.95, 11.95, 14.95)

# Red antifouling underwater hull (draft 8.7 m below waterline z = -0.05 m).
HULL_DRAFT = 8.70
HULL_KEEL_Z = BOW_FLARE_BOT_Z - HULL_DRAFT  # -8.75 m

# Align the lower hull stern transom (z <= 17.95 m) with the upper aft
# superstructure slope running from top parapet (119.60, 42.45) through the
# lower sloped glass base (140.60, 22.95), unioned with a vertical trapezoidal
# prism matching the overhanging z=22.5 stern deck ((149, +-22) -> (161.6, +-4)).
STERN_SLOPE_X0, STERN_SLOPE_Z0 = 140.60, 22.95
STERN_SLOPE_DX_DZ = (140.60 - 119.60) / (42.45 - 22.95)  # ~1.0769 (42.9 deg)
# Broad bow-symmetric stern deck bevel: (142, +-32) -> (149, +-22) -> (154.73, +-13.82)
# (27.64 m flat end matching the bow's (-128.5, +-32) -> (-141.23, +-13.82) plan).
# Align the sloped lower hull chamfer corner identically to the vertical prism
# corner (y = +-13.82, dx = 5.73 -> exact 0.70 bevel) so the vertical corner
# creases continue straight down the sloped transom with a single level crease.
STERN_PRISM_X0, STERN_PRISM_Y0 = 154.73, 13.82
STERN_PRISM_X1, STERN_PRISM_Y1 = 149.00, 22.00
STERN_CHAMFER_Y0, STERN_CHAMFER_Y1 = STERN_PRISM_Y0, STERN_PRISM_Y1
STERN_CHAMFER_DX = STERN_PRISM_X0 - STERN_PRISM_X1  # 5.73 m (0.70 slope)
STERN_POOL_R_RIM = 10.35
STERN_POOL_R_WATER = 9.85
STERN_POOL_AFT_X = 154.25
STERN_POOL_SEGS = 16

# Balcony cabins (storeys 26.95-35.95 m after removing one 3 m storey):
# the SKP back wall of every balcony is one opaque sheet at |y|=20.
# It is replaced by a sliding glass door per balcony bay, a wall surface
# round it, partitions between the cabins and one ceiling light per cabin.
CABIN_WALL_Y = (20.0, 18.7)
CABIN_Z = (26.9, 36.0)
CABIN_STOREY_H = 3.0
CABIN_Y = 19.98          # new wall plane, just inside the divider ends
CABIN_DEPTH = 8.0        # 8 m deep enclosed rooms & suites
CABIN_LIGHT_DEPTHS = (1.6, 4.0, 6.4)  # 3 rows of starry downlights across 8 m depth
DOOR_JAMB = 0.25
DOOR_SILL = 0.04
DOOR_PANE_Y = (0.05, 0.11)   # the two sliding leaves, set back from the wall
DOOR_BAR = 0.06

# Interior lights: uniform star-like field of small round recessed downlights
# under every storey ceiling, top-deck glass house, and cabin.
LIGHT_ROW_PITCH = 2.5        # row spacing along Y (m)
LIGHT_COL_PITCH = 2.0        # column spacing along X (m), half-staggered on odd rows
LIGHT_RADIUS = 0.16          # small round downlight radius (m)
LIGHT_DROP = 0.10            # slight dome drop so dots stay crisp from side views
LIGHT_SEGS = 6               # hexagonal dome (6 tris/light) for low tri budget
LIGHT_EDGE_CLEAR = 0.8
LIGHT_HANG = 2.55            # mount height above floor on 3 m storeys
LIGHT_SEED = 20261023
LIGHT_ON_RATIO = 0.85
LIGHT_WARM_RATIO = 0.65      # warm-leaning cruise interior with cool star accents
LIGHT_EMISSION_STRENGTH = 280.0
CABIN_LIGHT_IN = 2.5         # centre distance inside the balcony wall
LIGHT_CEIL_MAX = 1.2         # a fixture needs a ceiling this close above it
LIGHT_RAYS = 8               # horizontal rays that must all hit the ship
# Top-deck glass houses (z 41 deck, ceilings 43-45 m after -3 m drop):
# the deck mask has no room there, so their downlight rows follow the ceiling
# found by ray casts.
TOP_DECK_Z = 40.98
TOP_ROWS_Y = 7.5             # rows at |y| <= this, LIGHT_ROW_PITCH apart
TOP_CEIL_MAX = 5.0           # ceiling search height above the deck
TOP_SAMPLE = 0.5             # x step of the ceiling scan
# A few real light sources so the whole ship glows from inside.  They cast
# no shadows (light goes straight through decks and walls) and the floors
# are light-linked out, so slabs neither block nor receive this light.
INTERIOR_LIGHTS = tuple((x, 0.0, z) for z in (14.0, 31.0)
                        for x in (-100.0, -35.0, 35.0, 100.0))
INTERIOR_LIGHT_POWER = 150000.0  # W per light
INTERIOR_LIGHT_RADIUS = 6.0
INTERIOR_LIGHT_COLOR = (1.0, 0.86, 0.68)
INTERIOR_LIGHT_CUTOFF = 120.0
INTERIOR_LIGHT_SKIP = ("Interior_Decks", "Deck_", "Pool_Water")


def _open_cabin_fronts(T, UV, M):
    """Drop the opaque balcony back walls; return the cabin bays."""
    n = np.cross(T[:, 1] - T[:, 0], T[:, 2] - T[:, 0])
    n /= np.linalg.norm(n, axis=1)[:, None] + 1e-12
    ay = np.abs(T[:, :, 1])
    zmin, zmax = T[:, :, 2].min(1), T[:, :, 2].max(1)
    on = np.zeros(len(T), bool)
    for wy in CABIN_WALL_Y:
        # _fix_coplanar pushes stacked layers a few cm apart
        on |= np.abs(ay - wy).max(1) < 0.1
    sel = (on & (np.abs(n[:, 1]) > 0.99) & np.isin(M, (0, 19))
           & (zmin > CABIN_Z[0]) & (zmax < CABIN_Z[1]))
    runs = {}
    for t in T[sel]:
        key = (int(np.sign(t[0, 1])), round(float(t[:, 2].min()), 2))
        runs.setdefault(key, []).append((t[:, 0].min(), t[:, 0].max()))
    divider = ((np.abs(n[:, 0]) > 0.99) & (ay.min(1) > 19.9)
               & (ay.max(1) < 22.1))
    cabins = []
    for (s, z0), iv in sorted(runs.items()):
        merged = []
        for a, b in sorted(iv):
            if merged and a <= merged[-1][1] + 0.05:
                merged[-1][1] = max(merged[-1][1], b)
            else:
                merged.append([a, b])
        d = (divider & (np.sign(T[:, 0, 1]) == s) & (zmin > z0 - 0.05)
             & (zmax < z0 + CABIN_STOREY_H + 0.05))
        xs = np.sort(T[d, :, 0].mean(1))
        centres, group = [], []
        for x in xs:
            if group and x - group[-1] > 0.5:
                centres.append((group[0] + group[-1]) / 2)
                group = []
            group.append(x)
        if group:
            centres.append((group[0] + group[-1]) / 2)
        for xa, xb in merged:
            cut = [xa] + [c for c in centres if xa + 0.5 < c < xb - 0.5] + [xb]
            for b0, b1 in zip(cut, cut[1:]):
                cabins.append((s, z0, b0, b1, b0 != xa, b1 != xb))
    print(f"[ship] cabin fronts: {int(sel.sum())} wall tris removed, "
          f"{len(cabins)} balcony bays")
    return T[~sel], UV[~sel], M[~sel], cabins


def _box(verts, faces, x0, x1, y0, y1, z0, z1):
    b = len(verts)
    verts += [(x0, y0, z0), (x1, y0, z0), (x1, y1, z0), (x0, y1, z0),
              (x0, y0, z1), (x1, y0, z1), (x1, y1, z1), (x0, y1, z1)]
    faces += [(b, b + 3, b + 2, b + 1), (b + 4, b + 5, b + 6, b + 7),
              (b, b + 1, b + 5, b + 4), (b + 1, b + 2, b + 6, b + 5),
              (b + 2, b + 3, b + 7, b + 6), (b + 3, b, b + 4, b + 7)]


def _quad(verts, faces, x0, x1, y, z0, z1, s):
    """Flat x-z quad at ``y`` facing ``s`` * y."""
    b = len(verts)
    verts += [(x0, y, z0), (x1, y, z0), (x1, y, z1), (x0, y, z1)]
    faces.append((b, b + 1, b + 2, b + 3) if s < 0 else (b + 3, b + 2, b + 1, b))


def _downlight(verts, faces, cx, cy, z, r=LIGHT_RADIUS, drop=LIGHT_DROP, segs=LIGHT_SEGS):
    """Small round downward-facing recessed dome light (6 tris per fixture)."""
    b = len(verts)
    for i in range(segs):
        a = 2.0 * math.pi * i / segs
        verts.append((cx + r * math.cos(a), cy + r * math.sin(a), z))
    tip = b + segs
    verts.append((cx, cy, z - drop))
    for i in range(segs):
        j = (i + 1) % segs
        faces.append((tip, b + j, b + i))


def _add_cabin_fronts(coll, root, cabins):
    """Wall with a two-leaf sliding glass door per balcony bay, plus the
    partitions between cabins."""
    wv, wf, gv, gf, fv, ff, pv, pf = [], [], [], [], [], [], [], []
    for s, z0, b0, b1, wall0, wall1 in cabins:
        y = s * CABIN_Y
        # doors run the full storey height: floor to ceiling, no header
        z1 = z0 + CABIN_STOREY_H
        zd = z1 - 0.01
        d0, d1 = b0 + DOOR_JAMB, b1 - DOOR_JAMB
        # wall surface round the door: the two jambs
        b = len(wv)
        for x, z in ((b0, z0), (d0, z0), (d1, z0), (b1, z0),
                     (b0, z1), (d0, z1), (d1, z1), (b1, z1)):
            wv.append((x, y, z))
        quads = ((0, 1, 5, 4), (2, 3, 7, 6))
        wf += [tuple(b + i for i in (q if s < 0 else q[::-1])) for q in quads]
        # two sliding leaves overlapping 10 cm at the meeting stile
        mid = (d0 + d1) / 2
        for (xa, xb), off in zip(((d0, mid + 0.05), (mid - 0.05, d1)),
                                 DOOR_PANE_Y):
            yp = s * (CABIN_Y - off)
            za = z0 + DOOR_SILL
            b = len(gv)
            gv += [(xa, yp, za), (xb, yp, za), (xb, yp, zd), (xa, yp, zd)]
            gf.append((b, b + 1, b + 2, b + 3) if s < 0 else (b + 3, b + 2, b + 1, b))
            # leaf frame: flat strips 1 cm proud of the pane (tri budget);
            # stiles over the full height, rails between them
            yf = yp + s * 0.01
            for ra, rb, rz0, rz1 in ((xa, xa + DOOR_BAR, za, zd),
                                     (xb - DOOR_BAR, xb, za, zd),
                                     (xa + DOOR_BAR, xb - DOOR_BAR, za, za + DOOR_BAR),
                                     (xa + DOOR_BAR, xb - DOOR_BAR, zd - DOOR_BAR, zd)):
                _quad(fv, ff, ra, rb, yf, rz0, rz1, s)
        # enclosed 8 m deep room: side partitions (deduplicated) + back corridor wall
        ya, yb = sorted((s * (CABIN_Y - 0.01), s * (CABIN_Y - CABIN_DEPTH)))
        zt_w = z1 - DECK_T - 0.02
        _box(pv, pf, b0 - 0.05, b0 + 0.05, ya, yb, z0 + 0.02, zt_w)
        if not wall1:
            _box(pv, pf, b1 - 0.05, b1 + 0.05, ya, yb, z0 + 0.02, zt_w)
        y_back = s * (CABIN_Y - CABIN_DEPTH)
        _box(pv, pf, b0 + 0.05, b1 - 0.05, y_back - 0.05, y_back + 0.05, z0 + 0.02, zt_w)
    glass = bpy.data.materials["Window_Glass"]
    frame = bpy.data.materials.new("Cabin_Door_Frame")
    frame.use_nodes = True
    frame.use_backface_culling = False
    fb = frame.node_tree.nodes["Principled BSDF"]
    fb.inputs["Base Color"].default_value = (0.80, 0.81, 0.82, 1.0)
    fb.inputs["Metallic"].default_value = 0.6
    fb.inputs["Roughness"].default_value = 0.3
    part = bpy.data.materials.new("Cabin_Partition")
    part.use_nodes = True
    part.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (
        0.78, 0.74, 0.66, 1.0)
    for name, v, f, mat in (("Cabin_Walls", wv, wf, bpy.data.materials["Cladding_White"]),
                            ("Cabin_Door_Glass", gv, gf, glass),
                            ("Cabin_Door_Frames", fv, ff, frame),
                            ("Cabin_Partitions", pv, pf, part)):
        ob = _add_object(coll, root, name, v, f, mat)
        for p in ob.data.polygons:
            p.use_smooth = False
    print(f"[ship] cabins: {len(cabins)} sliding doors, "
          f"{len(pf) // 6} partitions")


def _light_state(rng):
    if rng.random() >= LIGHT_ON_RATIO:
        return "off"
    return "warm" if rng.random() < LIGHT_WARM_RATIO else "daylight"


# Hull cabins (storeys 5.95-17.95 m): SKP paints the hull windows as glass
# decals outside a solid plate at |y|=22; behind it the SKP has a 2 m deep
# room strip (inner wall at |y|=20, partitions every 3 m).  Cut the plate
# open behind every window (the SKP outline of each storey's plating is
# kept) and give every window's room a ceiling light plus a soft glow on
# its back wall, so a lit room reads from outside.
HULL_CABIN_Z = (5.9, 18.0)
HULL_STOREYS = (5.95, 8.95, 11.95, 14.95)
HULL_WALL_Y = (22.0, 20.0)
HULL_CABIN_DEPTH = 8.0           # 8 m deep real rooms (~3 x 8 = 24 m2)
HULL_WINDOW_MATS = (8, 9)        # Glass_Canopy (2 x 1.28), _Back (1.2 sq)
HULL_HOLE_INSET = {8: 0.05, 9: 0.10}   # hole stays behind the glass


def _convex_hull(pts):
    pts = sorted(set(pts))
    def half(seq):
        h = []
        for q in seq:
            while len(h) >= 2 and ((h[-1][0] - h[-2][0]) * (q[1] - h[-2][1])
                                   - (h[-1][1] - h[-2][1]) * (q[0] - h[-2][0])) <= 1e-9:
                h.pop()
            h.append(q)
        return h
    lo, hi = half(pts), half(pts[::-1])
    return lo[:-1] + hi[:-1]


def _poly_area(P):
    return abs(sum(P[i][0] * P[i - 1][1] - P[i - 1][0] * P[i][1]
                   for i in range(len(P)))) / 2


def _clip(P, axis, v, keep_below):
    """Clip convex polygon P (x, z) to axis <= v (or >= v)."""
    out = []
    for i in range(len(P)):
        a, b = P[i - 1], P[i]
        ia = (a[axis] <= v) if keep_below else (a[axis] >= v)
        ib = (b[axis] <= v) if keep_below else (b[axis] >= v)
        if ia != ib:
            t = (v - a[axis]) / (b[axis] - a[axis])
            out.append((a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])))
        if ib:
            out.append(b)
    return out


def _open_hull_windows(T, UV, M):
    """Remove the hull plate and inner wall of the window storeys; return
    the plate outlines and the window holes."""
    n = np.cross(T[:, 1] - T[:, 0], T[:, 2] - T[:, 0])
    a = np.linalg.norm(n, axis=1) / 2
    n /= 2 * a[:, None] + 1e-12
    ay = np.abs(T[:, :, 1])
    side = np.sign(T[:, :, 1].mean(1))
    flat = (np.abs(n[:, 1]) > 0.99) & (np.ptp(ay, 1) < 0.01)
    band = (T[:, :, 2].min(1) > HULL_CABIN_Z[0]) & (T[:, :, 2].max(1) < HULL_CABIN_Z[1])
    plate = flat & band & (np.abs(ay[:, 0] - HULL_WALL_Y[0]) < 0.1) & np.isin(M, (0, 26))
    plates = {}
    for s in (-1, 1):
        for z0 in HULL_STOREYS:
            k = (plate & (M == 26) & (side == s) & (T[:, :, 2].min(1) > z0 - 0.05)
                 & (T[:, :, 2].max(1) < z0 + 3.05))
            pts = [(round(float(x), 3), round(float(z), 3))
                   for x, z in T[k][:, :, [0, 2]].reshape(-1, 2)]
            P = _convex_hull(pts)
            print(f"[ship] hull plate s={s:+d} z={z0}: outline {_poly_area(P):.1f} m2,"
                  f" SKP {a[k].sum():.1f} m2")
            plates[(s, z0)] = (P, float(ay[k].mean()))
    # windows: connected glass pieces outside the plate
    g = (np.isin(M, HULL_WINDOW_MATS) & (ay.min(1) > 21.9) & band)
    G, gm = T[g], M[g]
    key = np.round(G.reshape(-1, 3), 3)
    _, inv = np.unique(key, axis=0, return_inverse=True)
    inv = inv.reshape(-1, 3)
    par = list(range(inv.max() + 1))
    def find(i):
        while par[i] != i:
            par[i] = par[par[i]]
            i = par[i]
        return i
    for t in inv:
        r = find(t[0])
        for v in t[1:]:
            par[find(v)] = r
    roots = np.array([find(t[0]) for t in inv])
    windows = {}
    for r in np.unique(roots):
        k = roots == r
        P = G[k].reshape(-1, 3)
        s = int(np.sign(P[0, 1]))
        z0 = min(HULL_STOREYS, key=lambda z: abs(z + 1.5 - P[:, 2].mean()))
        mat_id = int(gm[k][0])
        if mat_id == 9:
            # Circular hull portholes (bottom two storeys): keep the full glass
            # bounding square for the horizontal strip split; _add_hull_cabins
            # fills the spandrel ring around a true 24-segment circular hole.
            windows.setdefault((s, z0), []).append(
                (float(P[:, 0].min()), float(P[:, 0].max()),
                 float(P[:, 2].min()), float(P[:, 2].max()), True))
        else:
            e = HULL_HOLE_INSET[mat_id]
            windows.setdefault((s, z0), []).append(
                (float(P[:, 0].min() + e), float(P[:, 0].max() - e),
                 float(P[:, 2].min() + e), float(P[:, 2].max() - e), False))
    for key in windows:
        windows[key].sort()
    # Also remove the old 2 m shallow SKP inner wall (|y|~20) and shallow
    # 2 m partitions so _add_hull_cabins can build true 8 m deep enclosed rooms.
    inner_wall = flat & band & (ay[:, 0] > 19.7) & (ay[:, 0] < 20.15) & (M == 6)
    old_div = band & (np.abs(n[:, 0]) > 0.95) & (ay.min(1) > 19.7) & (ay.max(1) < 22.05) & (M == 6)
    drop = plate | inner_wall | old_div
    print(f"[ship] hull windows: {sum(len(w) for w in windows.values())} opened, "
          f"{int(plate.sum())} plate + {int(inner_wall.sum())} inner-wall + "
          f"{int(old_div.sum())} shallow-div tris replaced")
    return T[~drop], UV[~drop], M[~drop], plates, windows


GLASS_BACKING_GAP = 0.4   # opaque sheet this close behind/in front of glass


def _drop_glass_backing(T, UV, M):
    """Remove opaque SKP sheets fully covered by a parallel glass pane
    within GLASS_BACKING_GAP: they make the glazing read as solid."""
    from mathutils import Vector
    from mathutils.bvhtree import BVHTree
    n = np.cross(T[:, 1] - T[:, 0], T[:, 2] - T[:, 0])
    a = np.linalg.norm(n, axis=1) / 2
    n /= 2 * a[:, None] + 1e-12
    glass = np.array([is_glass(MATS[m][0]) if m in MATS else False for m in M])
    gk = glass & (np.abs(n[:, 2]) < 0.85) & (a > 0.005)
    G = T[gk].reshape(-1, 3)
    bvh = BVHTree.FromPolygons([Vector(v) for v in G],
                               [(i, i + 1, i + 2) for i in range(0, len(G), 3)])
    cand = np.where(~glass & (np.abs(n[:, 2]) < 0.85) & (a > 0.005))[0]
    drop = np.zeros(len(T), bool)
    for i in cand:
        t = T[i]
        ni = Vector(n[i])
        dirs = (ni, -ni)
        c = t.mean(0)
        pts = [c] + [0.8 * t[j] + 0.1 * t[(j + 1) % 3] + 0.1 * t[(j + 2) % 3]
                     for j in range(3)]
        if all(any((hit := bvh.ray_cast(Vector(q), d, GLASS_BACKING_GAP))[0] is not None
                   and abs(hit[1].dot(ni)) > 0.95
                   for d in dirs) for q in pts):
            drop[i] = True
    print(f"[ship] glass backing: {int(drop.sum())} opaque tris behind glass removed, "
          f"{a[drop].sum():.0f} m2")
    return T[~drop], UV[~drop], M[~drop]


def _add_hull_cabins(coll, root, plates, windows):
    """Hull plate with a hole per window; returns one cabin per window as
    (side, z0, x0, x1) for the lights.  The SKP already has a partition
    wall between every pair of windows."""
    layers = {"Hull_Purple": ([], [], 0.0, 1), "Hull_White": ([], [], -0.05, -1)}
    rooms = []
    for (s, z0), (P, wy) in plates.items():
        holes = windows.get((s, z0), [])
        pieces = []
        if holes:
            hz0 = min(h[2] for h in holes)
            hz1 = max(h[3] for h in holes)
            pieces.append(_clip(P, 1, hz0, True))
            pieces.append(_clip(P, 1, hz1, False))
            mid = _clip(_clip(P, 1, hz0, False), 1, hz1, True)
            edges = [-1e9] + [v for h in holes for v in (h[0], h[1])] + [1e9]
            for xa, xb in zip(edges[0::2], edges[1::2]):
                pieces.append(_clip(_clip(mid, 0, xa, False), 0, xb, True))
            # rows of differing window heights: fill above/below each hole
            for h in holes:
                for za, zb in ((hz0, h[2]), (h[3], hz1)):
                    if zb - za > 1e-3:
                        pieces.append([(h[0], za), (h[1], za), (h[1], zb), (h[0], zb)])
                if h[4]:
                    # Circular porthole: fill the spandrel ring between the
                    # square cutout and a true 24-segment circular opening
                    # (45/135/225/315 deg hit the exact square corners).
                    cx, cz = (h[0] + h[1]) / 2, (h[2] + h[3]) / 2
                    rx, rz = (h[1] - h[0]) / 2, (h[3] - h[2]) / 2
                    r_hole = min(rx, rz) - 0.03
                    n_seg = 24
                    sq, ci = [], []
                    for i in range(n_seg):
                        t = 2 * math.pi * i / n_seg
                        c, sn = math.cos(t), math.sin(t)
                        m = 1.0 / max(abs(c) / rx, abs(sn) / rz)
                        sq.append((cx + c * m, cz + sn * m))
                        ci.append((cx + c * r_hole, cz + sn * r_hole))
                    for i in range(n_seg):
                        j = (i + 1) % n_seg
                        pieces.append([sq[i], sq[j], ci[j], ci[i]])
        else:
            pieces.append(P)
        for name, (v, f, dy, out) in layers.items():
            y = s * (wy + dy)
            for Q in pieces:
                if len(Q) < 3 or _poly_area(Q) < 1e-4:
                    continue
                if _poly_area(Q) and sum(Q[i][0] * Q[i - 1][1] - Q[i - 1][0] * Q[i][1]
                                         for i in range(len(Q))) < 0:
                    Q = Q[::-1]          # CCW in (x, z): normal -y
                b = len(v)
                v += [(x, y, z) for x, z in Q]
                idx = list(range(b, b + len(Q)))
                f.append(tuple(idx if s * out < 0 else idx[::-1]))
        # cabins: one ~3x8 m enclosed room per window, partitions halfway between windows
        cx = [(h[0] + h[1]) / 2 for h in holes]
        for i, x in enumerate(cx):
            lo = (x + cx[i - 1]) / 2 if i and x - cx[i - 1] < 3.5 else x - 1.5
            hi = (x + cx[i + 1]) / 2 if i + 1 < len(cx) and cx[i + 1] - x < 3.5 else x + 1.5
            rooms.append((s, z0, lo, hi))
    # Build real 8 m deep side partitions + back corridor walls for every hull cabin
    pv, pf = [], []
    seen_div = set()
    y_out = HULL_WALL_Y[0] - 0.05
    y_in = y_out - HULL_CABIN_DEPTH
    for s, z0, lo, hi in rooms:
        ya, yb = sorted((s * y_out, s * y_in))
        zb0, zb1 = z0 + 0.02, z0 + CABIN_STOREY_H - DECK_T - 0.02
        for x_div in (lo, hi):
            dk = (s, round(z0, 1), round(x_div, 1))
            if dk not in seen_div:
                seen_div.add(dk)
                _box(pv, pf, x_div - 0.05, x_div + 0.05, ya, yb, zb0, zb1)
        y_back = s * y_in
        _box(pv, pf, lo + 0.05, hi - 0.05, y_back - 0.05, y_back + 0.05, zb0, zb1)
    for name, (v, f, _, _) in layers.items():
        ob = _add_object(coll, root, f"Hull_Cabin_Plate_{name.split('_')[1]}", v, f,
                         bpy.data.materials[name])
        for p in ob.data.polygons:
            p.use_smooth = False
    ob_p = _add_object(coll, root, "Hull_Cabin_Partitions", pv, pf,
                       bpy.data.materials["Cabin_Partition"])
    for p in ob_p.data.polygons:
        p.use_smooth = False
    print(f"[ship] hull cabins: {len(rooms)} enclosed 8 m rooms, {len(pf) // 6} partition walls")
    return rooms


def _ship_bvh(coll):
    T, _ = _world_triangles(coll)
    co = T.reshape(-1, 3)
    return BVHTree.FromPolygons([tuple(v) for v in co],
                                [(i, i + 1, i + 2) for i in range(0, len(co), 3)])


def _indoors(bvh, p, ceil_max=LIGHT_CEIL_MAX):
    """True if ``p`` has a ceiling right above it and is closed in by
    ship geometry (walls or glass) in every horizontal direction."""
    p = Vector(p)
    hit = bvh.ray_cast(p, Vector((0, 0, 1)), ceil_max)
    if hit[0] is None:
        return False
    for k in range(LIGHT_RAYS):
        a = 2 * math.pi * k / LIGHT_RAYS
        if bvh.ray_cast(p, Vector((math.cos(a), math.sin(a), 0)))[0] is None:
            return False
    return True


def _add_lights(coll, root, rooms, cabins, hull_rooms):
    """Uniform star-like field of small round recessed downlights over every
    storey's floor plate, midship glass pool hall, top-deck glass houses, and
    cabins, merged per state (daylight / warm / off).  Every fixture ray-casts
    upward to its actual ceiling and is kept only if it is inside the ship."""
    rng = random.Random(LIGHT_SEED)
    bvh = _ship_bvh(coll)
    up, down = Vector((0, 0, 1)), Vector((0, 0, -1))
    dropped = 0
    buf = {k: ([], []) for k in ("daylight", "warm", "off")}
    count = {k: 0 for k in buf}
    x0, y0 = -176.0, -36.0
    cabin_runs = {}
    for s, z0, b0, b1, *_ in cabins:
        level = round(z0 + 0.05, 1)
        cabin_runs.setdefault((level, s), []).append((b0, b1))
    for li, level in enumerate(DECK_LEVELS[:-1]):
        # Hull cabin storeys (6..15 m) are enclosed behind 8 m hull rooms;
        # their downlights are placed per-room in the fixtures loop below.
        if level < 17.5:
            continue
        room = rooms.get(level)
        if room is None:
            continue
        nxt = DECK_LEVELS[li + 1]
        is_tall = (nxt - level) >= 4.0
        ceil_reach = (nxt - level) + 0.5
        for row_idx, y in enumerate(np.arange(-31.5, 31.6, LIGHT_ROW_PITCH)):
            j = int((y - y0) / DECK_CELL)
            row = room[j]
            d = np.diff(np.concatenate([[0], row.astype(np.int8), [0]]))
            spans = [(x0 + a * DECK_CELL + LIGHT_EDGE_CLEAR,
                      x0 + b * DECK_CELL - LIGHT_EDGE_CLEAR)
                     for a, b in zip(np.where(d == 1)[0], np.where(d == -1)[0])]
            # cabins get their own downlights; keep the main grid out of them
            if abs(y) > CABIN_Y - CABIN_DEPTH - LIGHT_EDGE_CLEAR:
                for b0, b1 in cabin_runs.get((level, int(np.sign(y))), []):
                    cut = []
                    for a, b in spans:
                        if b1 <= a or b0 >= b:
                            cut.append((a, b))
                            continue
                        if b0 > a:
                            cut.append((a, b0 - LIGHT_EDGE_CLEAR))
                        if b1 < b:
                            cut.append((b1 + LIGHT_EDGE_CLEAR, b))
                    spans = cut
            stagger = 0.5 * LIGHT_COL_PITCH if (row_idx % 2) else 0.0
            for a, b in spans:
                if b - a < 0.4:
                    continue
                x_start = math.ceil((a - stagger) / LIGHT_COL_PITCH) * LIGHT_COL_PITCH + stagger
                xs_row = [(a + b) / 2.0] if x_start > b else np.arange(x_start, b + 1e-6, LIGHT_COL_PITCH)
                for xx in xs_row:
                    xx = float(xx)
                    hit = bvh.ray_cast(Vector((xx, float(y), level + 1.2)), up, ceil_reach)[0]
                    if hit is None or hit.z - level < 1.8:
                        dropped += 1
                        continue
                    # Tall glazed halls (4.0-4.5 m) drop 34 cm below their actual
                    # ceiling so downlights clear the 30 cm top window border bar
                    # even in level side views; 3 m storeys stay near the slab.
                    z = (hit.z - 0.34) if is_tall else min(level + LIGHT_HANG, hit.z - 0.08)
                    if not _indoors(bvh, (xx, float(y), z - LIGHT_DROP - 0.02)):
                        dropped += 1
                        continue
                    st = _light_state(rng)
                    v, f = buf[st]
                    _downlight(v, f, xx, float(y), z)
                    count[st] += 1
    # midship indoor glass pool pavilion (excluded from rooms[27.0] cutout)
    n_pool = 0
    for row_idx, y in enumerate(np.arange(-21.0, -0.8, LIGHT_ROW_PITCH)):
        stagger = 0.5 * LIGHT_COL_PITCH if (row_idx % 2) else 0.0
        for xx in np.arange(-11.0 + stagger, 32.0, LIGHT_COL_PITCH):
            xx = float(xx)
            hit = bvh.ray_cast(Vector((xx, float(y), 28.0)), up, 6.5)[0]
            if hit is None or hit.z < 30.0:
                continue
            z = hit.z - 0.34
            if not _indoors(bvh, (xx, float(y), z - LIGHT_DROP - 0.02)):
                dropped += 1
                continue
            st = _light_state(rng)
            v, f = buf[st]
            _downlight(v, f, xx, float(y), z)
            count[st] += 1
            n_pool += 1
    print(f"[ship] midship indoor pool hall: {n_pool} round downlights")
    # Overhanging porthole wings (|y|=22..32 m, built after _add_decks so absent
    # from rooms[18.0]), lifeboat promenade soffit, and stepped stern overhang:
    # every covered ceiling under the z=22.45 m deck gets the same starry grid.
    n_over = 0
    for sgn in (1.0, -1.0):
        for row_idx, ay in enumerate(np.arange(22.6, 31.3, LIGHT_ROW_PITCH)):
            y = sgn * float(ay)
            stagger = 0.5 * LIGHT_COL_PITCH if (row_idx % 2) else 0.0
            for xx in np.arange(-138.0 + stagger, 147.0, LIGHT_COL_PITCH):
                xx = float(xx)
                hit = bvh.ray_cast(Vector((xx, y, 20.6)), up, 2.2)[0]
                if hit is None or not (21.6 <= hit.z <= 22.6):
                    continue
                st = _light_state(rng)
                v, f = buf[st]
                _downlight(v, f, xx, y, hit.z - 0.14)
                count[st] += 1
                n_over += 1
    # Stepped stern terrace (z=17.95 m) under the overhanging z=22.45 m pool deck
    for row_idx, y in enumerate(np.arange(-20.5, 20.6, LIGHT_ROW_PITCH)):
        stagger = 0.5 * LIGHT_COL_PITCH if (row_idx % 2) else 0.0
        for xx in np.arange(149.4 + stagger, 154.3, LIGHT_COL_PITCH):
            xx = float(xx)
            hit = bvh.ray_cast(Vector((xx, float(y), 19.6)), up, 3.0)[0]
            if hit is None or not (20.8 <= hit.z <= 22.5):
                continue
            st = _light_state(rng)
            v, f = buf[st]
            _downlight(v, f, xx, float(y), hit.z - 0.10)
            count[st] += 1
            n_over += 1
    print(f"[ship] overhang & porthole-wing ceilings: {n_over} round downlights")
    # Every 8 m deep cabin (upper balcony rooms/suites + lower hull rooms):
    # tuple of (side, z0, x0, x1, y_outer_plane)
    fixtures = ([(s, z0, b0, b1, CABIN_Y) for s, z0, b0, b1, _, _ in cabins]
                + [(s, z0, b0, b1, HULL_WALL_Y[0] - 0.05) for s, z0, b0, b1 in hull_rooms])
    # top-deck glass houses: staggered downlights under the ray-cast ceiling
    xs = np.arange(-176.0, 176.0, TOP_SAMPLE)
    n_top = 0
    for row_idx, y in enumerate(np.arange(-TOP_ROWS_Y, TOP_ROWS_Y + 0.1, LIGHT_ROW_PITCH)):
        ceil = []
        for x in xs:
            p = Vector((x, y, TOP_DECK_Z + 0.3))
            hit = bvh.ray_cast(p, up, TOP_CEIL_MAX)[0]
            flr = bvh.ray_cast(p, down, 0.5)[0]
            ceil.append(round(hit.z, 1) if hit is not None and flr is not None else None)
        runs, i = [], 0
        while i < len(xs):
            if ceil[i] is None:
                i += 1
                continue
            j = i
            while j + 1 < len(xs) and ceil[j + 1] is not None and abs(ceil[j + 1] - ceil[i]) < 0.15:
                j += 1
            runs.append((xs[i] + LIGHT_EDGE_CLEAR, xs[j] - LIGHT_EDGE_CLEAR, ceil[i]))
            i = j + 1
        stagger = 0.5 * LIGHT_COL_PITCH if (row_idx % 2) else 0.0
        for a, b, cz in runs:
            if b - a < 0.4:
                continue
            # Keep below the 42.95 m eave & 30 cm top frame bar so stars show from side views
            zt = min(cz - 0.15, 42.58)
            x_start = math.ceil((a - stagger) / LIGHT_COL_PITCH) * LIGHT_COL_PITCH + stagger
            xs_row = [(a + b) / 2.0] if x_start > b else np.arange(x_start, b + 1e-6, LIGHT_COL_PITCH)
            for xx in xs_row:
                xx = float(xx)
                if not _indoors(bvh, (xx, float(y), zt - LIGHT_DROP - 0.05), ceil_max=2.5):
                    dropped += 1
                    continue
                st = _light_state(rng)
                v, f = buf[st]
                _downlight(v, f, xx, float(y), zt)
                count[st] += 1
                n_top += 1
    print(f"[ship] top glass houses: {n_top} round downlights")
    n_cab_lights = 0
    for s, z0, b0, b1, y_outer in fixtures:
        top = z0 + CABIN_STOREY_H - DECK_T - 0.08
        w = b1 - b0
        if w < 0.8:
            continue
        nx = max(2, int(round(w / 1.5)))
        xs_cab = [b0 + (k + 0.5) * w / nx for k in range(nx)]
        ys_cab = [s * (y_outer - d) for d in CABIN_LIGHT_DEPTHS]
        # All starry downlights inside one room share its on/off & colour state
        st = _light_state(rng)
        v, f = buf[st]
        for yc in ys_cab:
            for xc in xs_cab:
                if not _indoors(bvh, (xc, yc, top - LIGHT_DROP - 0.02)):
                    dropped += 1
                    continue
                _downlight(v, f, xc, yc, top)
                count[st] += 1
                n_cab_lights += 1
    mats = {
        "daylight": make_ceiling_light(name="Ship_Light_Daylight",
                                       color=CEILING_LIGHT_DAYLIGHT,
                                       strength=LIGHT_EMISSION_STRENGTH),
        "warm": make_ceiling_light(name="Ship_Light_Warm",
                                   color=CEILING_LIGHT_WARM,
                                   strength=LIGHT_EMISSION_STRENGTH),
        "off": make_ceiling_light(name="Ship_Light_Off",
                                  color=(0.85, 0.85, 0.83), strength=0.0),
    }
    for st, (v, f) in buf.items():
        ob = _add_object(coll, root, f"Ship_Lights_{st.capitalize()}", v, f, mats[st])
        ob["fixture_count"] = count[st]
        for p in ob.data.polygons:
            p.use_smooth = False
    print(f"[ship] round downlights: {count} ({n_cab_lights} in 8 m cabins), "
          f"{dropped} outside the ship dropped")


def _add_interior_lights(coll, root):
    """Shadowless point lights inside the ship; floors are light-linked out."""
    skip = bpy.data.collections.new("Ship_Light_Skip")
    for ob in coll.objects:
        if ob.type == "MESH" and any(ob.name.startswith(k) for k in INTERIOR_LIGHT_SKIP):
            skip.objects.link(ob)
    for i, loc in enumerate(INTERIOR_LIGHTS):
        ld = bpy.data.lights.new(f"Ship_Interior_Light_{i}", "POINT")
        ld.energy = INTERIOR_LIGHT_POWER
        ld.color = INTERIOR_LIGHT_COLOR
        ld.shadow_soft_size = INTERIOR_LIGHT_RADIUS
        ld.use_shadow = False
        ld.use_custom_distance = True
        ld.cutoff_distance = INTERIOR_LIGHT_CUTOFF
        ob = bpy.data.objects.new(ld.name, ld)
        ob.location = loc
        coll.objects.link(ob)
        ob.parent = root
        ob.light_linking.receiver_collection = skip
        for item in skip.collection_objects:
            item.light_linking.link_state = "EXCLUDE"
    print(f"[ship] interior lights: {len(INTERIOR_LIGHTS)} shadowless, "
          f"{len(skip.objects)} floor objects excluded")


def _mirror_arc_bay(T, UV, M):
    """Copy the -y midship arc bay to +y so the ship is Y-symmetric."""
    x = T[:, :, 0] - SHIP_CENTER[0]
    y = T[:, :, 1] - SHIP_CENTER[1]
    sel = (np.isin(M, ARC_BAY_MATS)
           & (x.min(1) >= ARC_BAY_X[0]) & (x.max(1) <= ARC_BAY_X[1])
           & (-y.max(1) >= ARC_BAY_Y[0]) & (-y.min(1) <= ARC_BAY_Y[1])
           & (T[:, :, 2].min(1) >= ARC_BAY_Z[0])
           & (T[:, :, 2].max(1) <= ARC_BAY_Z[1]))
    Tm = T[sel].copy()
    Tm[:, :, 1] = 2 * SHIP_CENTER[1] - Tm[:, :, 1]
    Tm = Tm[:, ::-1]                 # mirroring flips the winding
    UVm = UV[sel][:, ::-1]
    print(f"[ship] arc bay: {int(sel.sum())} tris mirrored to +y")
    return (np.concatenate([T, Tm]), np.concatenate([UV, UVm]),
            np.concatenate([M, M[sel]]))


def _hull_porthole_band(T, UV, M):
    """Keep only the circular ports as glass on the porthole storey.

    SketchUp tagged the whole 18-24 m band Window_Glass / Glass_Frosted /
    Glass_Ribbed.  Keep only the circular ports (tiny fan triangles) as
    glass; every other vertical pane on that storey is hull plating.
    """
    n = np.cross(T[:, 1] - T[:, 0], T[:, 2] - T[:, 0])
    ln = np.linalg.norm(n, axis=1)
    area = 0.5 * ln
    z0 = T[:, :, 2].min(1)
    z1 = T[:, :, 2].max(1)
    vertical = ln > 1e-5
    vertical[vertical] = np.abs(n[vertical, 2]) < 0.4 * ln[vertical]
    glass = np.isin(M, GLASS_MATS)
    on_outer = (vertical & (z0 >= PORTHOLE_Z0) & (z1 <= PORTHOLE_Z1)
                & (np.abs(T[:, :, 1] - SHIP_CENTER[1]).min(1) > 30.0))
    on_storey = on_outer & glass
    disk = area < PORTHOLE_DISK_AREA
    # Drop the unperforated SketchUp outer wall (mat 6 & non-disk glass) and
    # opaque Hull_White (mat 0) back-face disks on |y| = 32 m: _add_porthole_storey
    # replaces that wall with real perforated circular-hole plating.
    drop = (on_storey & ~disk) | (on_outer & (np.abs(n[:, 1]) > 0.9 * ln) & np.isin(M, (0, 6)))
    print(f"[ship] porthole band: {int(drop.sum())} solid/backing outer tris removed, "
          f"{int((on_storey & disk).sum())} circular ports kept as transparent glass")
    return T[~drop], UV[~drop], M[~drop]


def _fix_asymmetric_glass(T, UV, M):
    """Repair two asymmetric SketchUp glass glitches before coplanar separation.

    1) Bow outer starboard chamfer (y < 0, x < -128): SketchUp let Glass_Frosted
       bleed down into z 19.45-22.45 (overlapping Window_Glass) with a folded
       inverted-winding triangle; mirror the clean port parapet (z 22.45-23.95).
    2) Stern port wall at y = +22 (x 37.5-149, z 18-27): SketchUp painted the
       white wall behind the lifeboats/windows as Glass_Ribbed (unlike starboard
       Superstructure_White); retag to Superstructure_White so glass backing is
       dropped cleanly and no stray diagonal bars are framed on the stern side.
    """
    cx, cy = SHIP_CENTER
    xc = T[:, :, 0].mean(1) - cx
    yc = T[:, :, 1].mean(1) - cy
    zmin = T[:, :, 2].min(1)
    zmax = T[:, :, 2].max(1)
    n = np.cross(T[:, 1] - T[:, 0], T[:, 2] - T[:, 0])
    ln = np.linalg.norm(n, axis=1) + 1e-12
    vert = np.abs(n[:, 2]) / ln < 0.2

    # 1) Mirror clean port bow outer Glass_Frosted parapet to starboard
    port_chamfer = (M == 16) & (xc < -128.0) & (yc > 13.0) & (zmin >= 22.3) & (zmax <= 24.1)
    stbd_chamfer = (M == 16) & (xc < -128.0) & (yc < -13.0) & (zmin >= 19.3) & (zmax <= 24.1)
    replaced = 0
    if port_chamfer.any() and stbd_chamfer.any():
        y_sym = 0.5 * (float(T[port_chamfer, :, 1].max()) + float(T[stbd_chamfer, :, 1].min()))
        T_mir = T[port_chamfer].copy()
        T_mir[:, :, 1] = 2.0 * y_sym - T_mir[:, :, 1]
        T_mir = T_mir[:, ::-1, :]
        UV_mir = UV[port_chamfer][:, ::-1, :].copy()
        M_mir = M[port_chamfer].copy()
        keep = ~stbd_chamfer
        T = np.concatenate([T[keep], T_mir])
        UV = np.concatenate([UV[keep], UV_mir])
        M = np.concatenate([M[keep], M_mir])
        replaced = int(stbd_chamfer.sum())
        xc = T[:, :, 0].mean(1) - cx
        yc = T[:, :, 1].mean(1) - cy
        zmin = T[:, :, 2].min(1)
        zmax = T[:, :, 2].max(1)
        n = np.cross(T[:, 1] - T[:, 0], T[:, 2] - T[:, 0])
        ln = np.linalg.norm(n, axis=1) + 1e-12
        vert = np.abs(n[:, 2]) / ln < 0.2

    # 2) Retag mispainted stern port Glass_Ribbed wall at y ~ +22 to white wall
    stern_ribbed = ((M == 17) & vert & (xc >= 37.4) & (xc <= 150.0)
                    & (yc >= 21.5) & (yc <= 22.5)
                    & (zmin >= 17.8) & (zmax <= 27.2))
    M = M.copy()
    M[stern_ribbed] = HULL_FROM_GLASS
    print(f"[ship] asymmetric glass fix: {replaced} bow frosted tris replaced, "
          f"{int(stern_ribbed.sum())} stern ribbed tris -> hull")
    return T, UV, M


def _fix_coplanar(T, UV, M, step=0.03):
    """Separate coplanar material layers so EEVEE/Cycles stop z-fighting.

    Planes are grouped regardless of facing (an up-facing roof and a
    down-facing ceiling on the same plane fight just as hard), and each
    minor layer moves along its own normal.  The step is a few centimetres
    so the depth buffer still resolves it from ~800 m away.
    """
    v0 = T[:, 1] - T[:, 0]
    v1 = T[:, 2] - T[:, 0]
    n = np.cross(v0, v1)
    ln = np.linalg.norm(n, axis=1)
    keep = ln > 1e-5
    T, UV, M = T[keep], UV[keep], M[keep]
    n = n[keep] / ln[keep, None]
    area = 0.5 * ln[keep]
    # canonical (unoriented) plane: flip so the first significant component is +
    # (deterministic on 45-degree slopes where |nx| == |nz|)
    sign = np.where(np.abs(n[:, 0]) > 1e-2, np.sign(n[:, 0]),
           np.where(np.abs(n[:, 1]) > 1e-2, np.sign(n[:, 1]),
                    np.sign(n[:, 2])))
    sign = np.where(sign == 0, 1.0, sign)
    cn = n * sign[:, None]
    origin = np.array([SHIP_CENTER[0], SHIP_CENTER[1], SHIP_WATERLINE])
    d = (cn * (T[:, 0] - origin)).sum(1)
    key = np.concatenate([np.round(cn, 2), np.round(d[:, None] * 20)], 1)
    uniq, inv = np.unique(key, axis=0, return_inverse=True)
    offsets = np.zeros(len(T))
    layers = 0
    for gi in range(len(uniq)):
        sel = np.where(inv == gi)[0]
        if len(sel) < 2:
            continue
        mats = M[sel]
        um = np.unique(mats)
        if len(um) < 2:
            continue
        totals = sorted(((m, area[sel][mats == m].sum()) for m in um),
                        key=lambda x: -x[1])
        for rank, (m, _) in enumerate(totals):
            if rank == 0:
                continue
            offsets[sel[mats == m]] = step * rank
            layers += 1
    T = T + n[:, None, :] * offsets[:, None, None]
    print(f"[ship] coplanar: {layers} material layers separated, "
          f"{len(T)} triangles kept")
    return T, UV, M


def _add_object(coll, root, name, verts, faces, material):
    me = bpy.data.meshes.new(name + "_mesh")
    me.from_pydata(verts, [], faces)
    me.validate()
    me.update()
    ob = bpy.data.objects.new(name, me)
    ob.data.materials.append(material)
    for p in me.polygons:
        p.use_smooth = True
    coll.objects.link(ob)
    ob.parent = root
    return ob


def _world_triangles(coll):
    """(tris, material-name) for every mesh already in the Ship collection."""
    tris, names = [], []
    for ob in coll.objects:
        if ob.type != "MESH":
            continue
        me = ob.data
        me.calc_loop_triangles()
        co = np.zeros(len(me.vertices) * 3)
        me.vertices.foreach_get("co", co)
        mw = np.array(ob.matrix_world)
        co = co.reshape(-1, 3) @ mw[:3, :3].T + mw[:3, 3]
        idx = np.zeros(len(me.loop_triangles) * 3, dtype=np.int32)
        me.loop_triangles.foreach_get("vertices", idx)
        tris.append(co[idx.reshape(-1, 3)])
        names.extend([ob.name] * len(me.loop_triangles))
    return np.concatenate(tris), np.array(names)


def _runs(mask):
    """Label consecutive True runs along axis 1; returns run ids (-1 off)."""
    pad = np.zeros((mask.shape[0], 1), bool)
    start = mask & ~np.concatenate([pad, mask[:, :-1]], 1)
    ids = np.cumsum(start.ravel()).reshape(mask.shape) - 1
    ids[~mask] = -1
    return ids


def _flood_outside(free):
    """Cells of ``free`` connected to the grid border (4-neighbour)."""
    out = np.zeros_like(free)
    out[0, :] = free[0, :]
    out[-1, :] = free[-1, :]
    out[:, 0] = free[:, 0]
    out[:, -1] = free[:, -1]
    prev = -1
    while out.sum() != prev:
        prev = out.sum()
        for transpose in (False, True):
            f = free.T if transpose else free
            o = out.T if transpose else out
            ids = _runs(f)
            hit = np.zeros(ids.max() + 2, bool)
            hit[ids[o & f]] = True
            grown = f & hit[ids]
            out = grown.T | out if transpose else grown | out
    return out


def _dilate(mask, r):
    out = mask.copy()
    for _ in range(r):
        m = out.copy()
        m[1:] |= out[:-1]
        m[:-1] |= out[1:]
        m[:, 1:] |= out[:, :-1]
        m[:, :-1] |= out[:, 1:]
        out = m
    return out


def _raster_tris(tris, x0, y0, nx, ny):
    """Mark grid cells whose centre lies inside any triangle (plan view)."""
    grid = np.zeros((ny, nx), bool)
    for t in tris:
        a, b, c = t[:, :2]
        lo = np.floor((t[:, :2].min(0) - (x0, y0)) / DECK_CELL).astype(int)
        hi = np.ceil((t[:, :2].max(0) - (x0, y0)) / DECK_CELL).astype(int)
        lo = np.clip(lo, 0, (nx, ny))
        hi = np.clip(hi, 0, (nx, ny))
        if (hi <= lo).any():
            continue
        xs = x0 + (np.arange(lo[0], hi[0]) + 0.5) * DECK_CELL
        ys = y0 + (np.arange(lo[1], hi[1]) + 0.5) * DECK_CELL
        px, py = np.meshgrid(xs, ys)
        den = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1])
        if abs(den) < 1e-9:
            continue
        l1 = ((b[1] - c[1]) * (px - c[0]) + (c[0] - b[0]) * (py - c[1])) / den
        l2 = ((c[1] - a[1]) * (px - c[0]) + (a[0] - c[0]) * (py - c[1])) / den
        inside = (l1 >= -1e-6) & (l2 >= -1e-6) & (l1 + l2 <= 1 + 1e-6)
        grid[lo[1]:hi[1], lo[0]:hi[0]] |= inside
    return grid


def _label_components(mask):
    """4-connected components via row runs + union-find.

    Returns a list of ``(area_cells, (j0, j1, i0, i1), submask)`` sorted by
    descending area, where ``submask`` is padded by 1 False cell on all sides.
    """
    ny, nx = mask.shape
    run_ids = _runs(mask)
    n_runs = int(run_ids.max()) + 1
    if n_runs <= 0:
        return []
    parent = list(range(n_runs))

    def find(a):
        while parent[a] != a:
            parent[a] = parent[parent[a]]
            a = parent[a]
        return a

    def union(a, b):
        ra, rb = find(a), find(b)
        if ra != rb:
            parent[rb] = ra

    # Link vertically adjacent True cells across consecutive rows.
    adj = (run_ids[:-1] >= 0) & (run_ids[1:] >= 0)
    ys, xs = np.where(adj)
    for a, b in zip(run_ids[ys, xs], run_ids[ys + 1, xs]):
        union(int(a), int(b))

    # Map each run id to its canonical root id.
    roots = np.array([find(i) for i in range(n_runs)], dtype=np.int32)
    labels = np.where(run_ids >= 0, roots[np.maximum(run_ids, 0)], -1)
    uniq, counts = np.unique(labels[labels >= 0], return_counts=True)
    comps = []
    for root, cnt in sorted(zip(uniq.tolist(), counts.tolist()),
                            key=lambda kv: -kv[1]):
        ys_c, xs_c = np.where(labels == root)
        j0, j1 = int(ys_c.min()), int(ys_c.max()) + 1
        i0, i1 = int(xs_c.min()), int(xs_c.max()) + 1
        sub = np.zeros((j1 - j0 + 2, i1 - i0 + 2), bool)
        sub[1:-1, 1:-1] = labels[j0:j1, i0:i1] == root
        comps.append((cnt, (j0 - 1, j1 + 1, i0 - 1, i1 + 1), sub))
    return comps


def _trace_mask_loops(sub):
    """Extract closed boundary loops (CCW outer, CW holes) on a padded 4-connected mask."""
    ny, nx = sub.shape
    # Directed boundary edges with filled cell on the LEFT.
    out_edges = {}

    def add(u, v):
        out_edges.setdefault(u, []).append(v)

    ys, xs = np.where(sub)
    for j, i in zip(ys.tolist(), xs.tolist()):
        if not sub[j - 1, i]:
            add((i, j), (i + 1, j))
        if not sub[j, i + 1]:
            add((i + 1, j), (i + 1, j + 1))
        if not sub[j + 1, i]:
            add((i + 1, j + 1), (i, j + 1))
        if not sub[j, i - 1]:
            add((i, j + 1), (i, j))

    used = set()
    loops = []
    for u, vs in out_edges.items():
        for v in vs:
            if (u, v) in used:
                continue
            loop = [u]
            prev, cur = u, v
            used.add((prev, cur))
            while cur != u:
                loop.append(cur)
                dx, dy = cur[0] - prev[0], cur[1] - prev[1]
                cands = [w for w in out_edges[cur] if (cur, w) not in used]
                if len(cands) == 1:
                    nxt = cands[0]
                else:
                    # Saddle vertex: turn LEFT (-dy, dx) to hug the filled side.
                    left = (cur[0] - dy, cur[1] + dx)
                    nxt = left if left in cands else cands[0]
                used.add((cur, nxt))
                prev, cur = cur, nxt
            loops.append(loop)
    return loops


def _rdp_open(pts, eps):
    """Ramer-Douglas-Peucker simplification on an open 2D polyline."""
    if len(pts) <= 2:
        return list(pts)
    a, b = pts[0], pts[-1]
    ab = b - a
    lab = math.hypot(ab[0], ab[1])
    best_i, best_d = -1, -1.0
    for i in range(1, len(pts) - 1):
        ap = pts[i] - a
        d = (abs(ab[0] * ap[1] - ab[1] * ap[0]) / lab
             if lab > 1e-9 else math.hypot(ap[0], ap[1]))
        if d > best_d:
            best_d, best_i = d, i
    if best_d > eps:
        left = _rdp_open(pts[:best_i + 1], eps)
        right = _rdp_open(pts[best_i:], eps)
        return left[:-1] + right
    return [a, b]


def _smooth_contour(pts):
    """Turn a rasterised pixel-staircase loop into a smooth architectural polygon.

    True architectural corners (both incident edges >= 1.0 m) stay pinned;
    short pixel-grid staircase steps are replaced by dual edge-midpoint chords,
    lightly smoothed along gentle curves, and simplified with RDP.
    """
    # 1. Collapse collinear grid runs.
    raw = [np.asarray(p, float) for p in pts]
    clean = []
    n = len(raw)
    for i in range(n):
        a, b, c = raw[(i - 1) % n], raw[i], raw[(i + 1) % n]
        u, v = b - a, c - b
        if abs(u[0] * v[1] - u[1] * v[0]) > 1e-9 or (u[0] * v[0] + u[1] * v[1]) < 0:
            clean.append(b)
    if len(clean) < 3:
        return clean

    # 2. Pin corners whose two incident runs are both >= 1.0 m.
    m = len(clean)
    lens = [float(np.linalg.norm(clean[(i + 1) % m] - clean[i])) for i in range(m)]
    pinned = [lens[(i - 1) % m] >= 1.0 and lens[i] >= 1.0 for i in range(m)]

    # 3. Dual edge-midpoint corner cutting on unpinned staircase steps.
    cut = []
    cap = 1.2
    for i in range(m):
        p0, p1 = clean[i], clean[(i + 1) % m]
        L = lens[i]
        if L < 1e-6:
            continue
        t0 = 0.0 if pinned[i] else min(0.5, cap / L)
        t1 = 1.0 if pinned[(i + 1) % m] else max(0.5, 1.0 - cap / L)
        q0 = p0 + t0 * (p1 - p0)
        if not cut or np.linalg.norm(q0 - cut[-1]) > 1e-4:
            cut.append(q0)
        if t1 > t0 + 1e-5:
            q1 = p0 + t1 * (p1 - p0)
            if np.linalg.norm(q1 - cut[-1]) > 1e-4:
                cut.append(q1)
    if len(cut) > 1 and np.linalg.norm(cut[0] - cut[-1]) < 1e-4:
        cut.pop()
    if len(cut) < 3:
        return clean

    # 4. One light Laplacian pass on gentle curve vertices (keep sharp turns >= 35 deg).
    k = len(cut)
    sm = list(cut)
    for i in range(k):
        a, b, c = cut[(i - 1) % k], cut[i], cut[(i + 1) % k]
        u, v = b - a, c - b
        lu, lv = float(np.linalg.norm(u)), float(np.linalg.norm(v))
        if lu < 1e-6 or lv < 1e-6:
            continue
        cos_a = float(np.clip(np.dot(u, v) / (lu * lv), -1.0, 1.0))
        if cos_a > 0.82 and min(lu, lv) < 2.0:  # < ~35 deg turn
            sm[i] = 0.25 * a + 0.5 * b + 0.25 * c

    # 5. RDP simplification anchored at sharp corners (>= 30 deg).
    k = len(sm)
    anchors = []
    for i in range(k):
        a, b, c = sm[(i - 1) % k], sm[i], sm[(i + 1) % k]
        u, v = b - a, c - b
        lu, lv = float(np.linalg.norm(u)), float(np.linalg.norm(v))
        if lu < 1e-6 or lv < 1e-6:
            continue
        cos_a = float(np.clip(np.dot(u, v) / (lu * lv), -1.0, 1.0))
        if cos_a < 0.866:  # >= 30 deg corner
            anchors.append(i)
    if not anchors:
        anchors = [0, k // 2]
    out = []
    for idx in range(len(anchors)):
        i0 = anchors[idx]
        i1 = anchors[(idx + 1) % len(anchors)]
        if i1 > i0:
            seg = sm[i0:i1 + 1]
        else:
            seg = sm[i0:] + sm[:i1 + 1]
        simp = _rdp_open(seg, 0.035)
        out.extend(simp[:-1])
    return out if len(out) >= 3 else clean


def _smooth_mask_slab(mask, x0, y0, z0, z1, min_area_m2=4.0, min_hole_m2=0.5):
    """Convert a 2D boolean mask into watertight smooth-edged extruded slabs."""
    verts, faces = [], []
    min_cells = max(1, int(round(min_area_m2 / (DECK_CELL ** 2))))
    min_hole_cells = max(1, int(round(min_hole_m2 / (DECK_CELL ** 2))))
    nslabs = 0
    for cnt, (j0, _j1, i0, _i1), sub in _label_components(mask):
        if cnt < min_cells:
            continue
        # Fill tiny interior pinholes inside this component.
        bg = ~sub
        outside = _flood_outside(bg)
        holes_mask = bg & ~outside
        if holes_mask.any():
            for h_cnt, (hj0, _hj1, hi0, _hi1), hsub in _label_components(holes_mask):
                if h_cnt < min_hole_cells:
                    ys_h, xs_h = np.where(hsub[1:-1, 1:-1])
                    sub[hj0 + 1 + ys_h, hi0 + 1 + xs_h] = True
        raw_loops = _trace_mask_loops(sub)
        outer = None
        holes = []
        for loop in raw_loops:
            world = [(x0 + (i0 + i) * DECK_CELL, y0 + (j0 + j) * DECK_CELL)
                     for i, j in loop]
            area2 = sum(world[k][0] * world[(k + 1) % len(world)][1]
                        - world[(k + 1) % len(world)][0] * world[k][1]
                        for k in range(len(world)))
            sm = _smooth_contour(world)
            if len(sm) < 3:
                continue
            sm_area2 = sum(sm[k][0] * sm[(k + 1) % len(sm)][1]
                           - sm[(k + 1) % len(sm)][0] * sm[k][1]
                           for k in range(len(sm)))
            if area2 > 0:
                if sm_area2 < 0:
                    sm.reverse()
                outer = sm
            else:
                if sm_area2 > 0:
                    sm.reverse()
                holes.append(sm)
        if outer is None:
            continue
        loops = [outer] + holes
        poly_loops = [[Vector((float(p[0]), float(p[1]), 0.0)) for p in lp]
                      for lp in loops]
        tris = tessellate_polygon(poly_loops)
        if not tris:
            continue
        flat_xy = [p for lp in loops for p in lp]
        n_pts = len(flat_xy)
        b = len(verts)
        for p in flat_xy:
            verts.append((float(p[0]), float(p[1]), z0))
        for p in flat_xy:
            verts.append((float(p[0]), float(p[1]), z1))
        for i1, i2, i3 in tris:
            p1, p2, p3 = flat_xy[i1], flat_xy[i2], flat_xy[i3]
            cross = ((p2[0] - p1[0]) * (p3[1] - p1[1])
                     - (p2[1] - p1[1]) * (p3[0] - p1[0]))
            if abs(cross) < 1e-8:
                continue
            if cross < 0:
                i2, i3 = i3, i2
            # Top cap (+Z) and bottom cap (-Z).
            faces.append((b + n_pts + i1, b + n_pts + i2, b + n_pts + i3))
            faces.append((b + i1, b + i3, b + i2))
        # Side walls along outer (CCW) and hole (CW) boundaries — outward normals.
        off = 0
        for lp in loops:
            ln = len(lp)
            for k in range(ln):
                u = off + k
                v = off + (k + 1) % ln
                faces.append((b + u, b + v, b + n_pts + v, b + n_pts + u))
            off += ln
        nslabs += 1
    return verts, faces, nslabs


def _add_decks(coll, root):
    """A solid slab on every storey so the ship is not a hollow shell.

    Each level is sliced 1.2 m above its floor; the cut through the SKP
    walls is rasterised, small gaps (doors, open bays) are closed by a
    0.6 m dilation, and everything not reachable from outside becomes deck.
    Wherever the SKP already has a horizontal surface at that level the
    slab is left out, so the new slab never lies coplanar with SKP faces.
    """
    T, names = _world_triangles(coll)
    # cabin partitions are interior walls; they must not split the slab
    keep = ~np.isin(names, ("Cabin_Partitions", "Hull_Cabin_Partitions"))
    T, names = T[keep], names[keep]
    x0, y0 = -176.0, -36.0
    nx, ny = int(352 / DECK_CELL), int(72 / DECK_CELL)
    mat = bpy.data.materials.new("Interior_Deck")
    mat.use_nodes = True
    b = mat.node_tree.nodes["Principled BSDF"]
    b.inputs["Base Color"].default_value = (0.62, 0.56, 0.47, 1.0)
    b.inputs["Roughness"].default_value = 0.6

    nrm = np.cross(T[:, 1] - T[:, 0], T[:, 2] - T[:, 0])
    nrm /= np.linalg.norm(nrm, axis=1)[:, None] + 1e-12
    horiz = np.abs(nrm[:, 2]) > 0.9
    pool = T[names == "Pool_Water"]
    pool_z = (pool[:, :, 2].min(), pool[:, :, 2].max()) if len(pool) else None
    pool_cells = _raster_tris(pool, x0, y0, nx, ny) if len(pool) else None
    core_cells = np.zeros((ny, nx), bool)
    for cx0, cx1, cy0, cy1 in CORE_SHAFTS:
        ix0 = max(0, int(np.floor((cx0 - x0) / DECK_CELL)))
        ix1 = min(nx, int(np.ceil((cx1 - x0) / DECK_CELL)))
        iy0 = max(0, int(np.floor((cy0 - y0) / DECK_CELL)))
        iy1 = min(ny, int(np.ceil((cy1 - y0) / DECK_CELL)))
        core_cells[iy0:iy1, ix0:ix1] = True

    verts, faces, total = [], [], 0
    rooms = {}
    z = T[:, :, 2]
    for li, level in enumerate(DECK_LEVELS):
        # A slab is the floor of the storey above it and the ceiling of the
        # one below, so it is bounded by walls from just under the level up
        # through the next storey.  Stacking cuts closes door/window gaps a
        # single cut would leak through; the short reach below closes the
        # SKP's open-topped bow wedge (its walls stop at z=15).
        above = DECK_LEVELS[li + 1] if li + 1 < len(DECK_LEVELS) else level + 3.0
        # Porthole storey: slice below the circular ports so the cabin
        # floor is bounded by hull plating, not leaked through the disks.
        if abs(level - 18.0) < 0.01:
            cuts = np.arange(level + 0.15, min(level + 1.9, above) - 0.05, 0.3)
        else:
            cuts = np.arange(level - 0.6, above - 0.1, 0.4)
        wall = np.zeros((ny, nx), bool)
        for cut in cuts:
            cross = ((z > cut).sum(1) % 3) != 0
            for t in T[cross]:
                pts = []
                for a, c in ((0, 1), (1, 2), (2, 0)):
                    if (t[a, 2] > cut) != (t[c, 2] > cut):
                        f = (cut - t[a, 2]) / (t[c, 2] - t[a, 2])
                        pts.append(t[a, :2] + f * (t[c, :2] - t[a, :2]))
                if len(pts) != 2:
                    continue
                n = int(np.linalg.norm(pts[1] - pts[0]) / (DECK_CELL / 2)) + 2
                p = np.linspace(pts[0], pts[1], n)
                ij = np.floor((p - (x0, y0)) / DECK_CELL).astype(int)
                ok = ((ij[:, 0] >= 0) & (ij[:, 0] < nx)
                      & (ij[:, 1] >= 0) & (ij[:, 1] < ny))
                wall[ij[ok, 1], ij[ok, 0]] = True
        if not wall.any():
            continue
        closed = _dilate(wall, DECK_GAP)
        inside = ~_flood_outside(~closed)
        # grow back to the wall line, never past the dilated wall band
        deck = _dilate(inside & ~closed, DECK_GAP) & inside
        room = deck.copy()
        if abs(level - 36.5) < 0.01:
            # Forward skylight floor sits at 36.45 m while the aft tower floor
            # sits at 35.95 m; recognise both as existing so we never float a
            # duplicate slab 0.5 m above the real aft floor.
            existing = horiz & (np.abs(z.mean(1) - 36.2) < 0.45)
        else:
            existing = horiz & (np.abs(z.mean(1) - level) < 0.3)
        # Porthole storey: SKP only has a thin outer walkway at 18 m, so
        # subtracting those faces would leave the cabin floor empty. Keep
        # the interior fill; skip the existing-deck subtraction here only.
        if abs(level - 18.0) > 0.01:
            deck &= ~_raster_tris(T[existing], x0, y0, nx, ny)
        if pool_cells is not None and pool_z[0] - 0.5 < level < pool_z[1] + 3.0:
            deck &= ~_dilate(pool_cells, 1)
            room &= ~_dilate(pool_cells, 1)
        if level < CORE_SHAFT_Z1 - 0.05:
            deck &= ~core_cells
            room &= ~core_cells
        if level >= 26.5:
            # Midship open pool & glass-atrium cutout between the two curved
            # tower facades (R=50.83 m arcs centred at x=-62.38 and x=+83.38).
            # Tuck slab edges 10 cm behind the curved glass mullions so they
            # never poke outside or leave a floating air gap behind the glass.
            xs_c = x0 + (np.arange(nx) + 0.5) * DECK_CELL
            ys_c = y0 + (np.arange(ny) + 0.5) * DECK_CELL
            dy = np.minimum(np.abs(ys_c), 24.0)
            arc = np.sqrt(np.maximum(50.83 ** 2 - dy ** 2, 0.0))
            midship = ((xs_c[None, :] >= (-62.38 + arc)[:, None] - 0.10)
                       & (xs_c[None, :] <= (83.38 - arc)[:, None] + 0.10))
            deck &= ~midship
            room &= ~midship
        rooms[level] = room
        # Light 1-cell opening breaks single-pixel bridges without chewing off
        # tapered room corners; _smooth_mask_slab drops islands < 4 m2.
        deck &= _dilate(~_dilate(~deck, 1), 1)
        if level < 17.5:
            deck &= ~_dilate(~deck, 1)
        if abs(level - 18.0) < 0.01:
            # z=17.66..17.96 sits below the 17.95 m overhang soffit and open
            # lifeboat bays; confine this slab inside the lower hull beam and
            # bow bulkhead (Porthole_Storey supplies the flush bridge floor).
            xs_c = x0 + (np.arange(nx) + 0.5) * DECK_CELL
            ys_c = y0 + (np.arange(ny) + 0.5) * DECK_CELL
            deck &= (xs_c[None, :] >= -125.3) & (np.abs(ys_c[:, None]) <= 21.6)
        top = level - DECK_DROP
        v, f, nrect = _smooth_mask_slab(deck, x0, y0, top - DECK_T, top)
        off = len(verts)
        verts += v
        faces += [tuple(i + off for i in face) for face in f]
        total += deck.sum() * DECK_CELL ** 2
        print(f"[ship] deck z={level:5.1f}: {deck.sum() * DECK_CELL ** 2:7.0f} m2, "
              f"{nrect} slabs")
    ob = _add_object(coll, root, "Interior_Decks", verts, faces, mat)
    for p in ob.data.polygons:
        p.use_smooth = False
    print(f"[ship] interior decks: {total:.0f} m2 over {len(DECK_LEVELS)} levels")
    return rooms


# Porthole storey (z 18-22.45): the SKP overhang out to |y|=32 only has the
# 22.45 m deck above it and the loose port disks; no side plating, no floor.
PORT_Z0, PORT_Z1, PORT_TOP = 17.95, 22.45, 19.45
PORT_ZC, PORT_R, PORT_PITCH = 20.95, 0.9, 3.0
PORT_RUNS = ((-127.0, 16), (104.5, 13))   # first centre x, count (SKP)
PORT_Y, PORT_WALL_T = 31.99, 0.15
PORT_SEG = 32
# Bridge front (22.45 m deck outline), port side half, from the side wall
# round to the centreline; mirrored for starboard.
BRIDGE_OUTLINE = ((-141.23, 0.0), (-141.23, 13.82), (-138.36, 17.91),
                  (-135.5, 22.0), (-132.0, 27.0), (-128.5, 32.0))


def _soffit(y):
    """Underside of the porthole overhang: 4.5 m deep at the hull (|y| 22),
    3 m at the outer edge (PORT_Y), so the section is a trapezoid (SKP)."""
    t = min(max((abs(y) - 22.0) / (PORT_Y - 22.0), 0.0), 1.0)
    return PORT_Z0 + (PORT_TOP - PORT_Z0) * t


def _wall_quad(verts, faces, a, b, z0, z1, y_in):
    """Slab of plating between plan points a, b (outer face) z0..z1."""
    a, b = np.asarray(a, float), np.asarray(b, float)
    d = b - a
    n = np.array([d[1], -d[0]]) / np.linalg.norm(d)
    if np.dot(n, (a + b) / 2) < 0:
        n = -n
    ia, ib = a - n * y_in, b - n * y_in
    za, zb = z0 if isinstance(z0, tuple) else (z0, z0)
    if z1 - max(za, zb) < 0.01 and z1 - min(za, zb) < 0.01:
        return
    k = len(verts)
    for p, z in ((a, za), (b, zb), (ib, zb), (ia, za)):
        verts.append((p[0], p[1], z))
    for p in (a, b, ib, ia):
        verts.append((p[0], p[1], z1))
    faces += [(k, k + 1, k + 5, k + 4), (k + 3, k + 7, k + 6, k + 2),
              (k, k + 4, k + 7, k + 3), (k + 1, k + 2, k + 6, k + 5),
              (k, k + 3, k + 2, k + 1), (k + 4, k + 5, k + 6, k + 7)]


def _port_tile(verts, faces, cx, s):
    """3x3 m plating tile with a round hole, outer face at y=s*PORT_Y."""
    h = PORT_PITCH / 2
    rings = []
    for y in (PORT_Y, PORT_Y - PORT_WALL_T):
        sq, ci = [], []
        for i in range(PORT_SEG):
            t = 2 * math.pi * i / PORT_SEG
            c, sn = math.cos(t), math.sin(t)
            m = h / max(abs(c), abs(sn))
            sq.append(len(verts))
            verts.append((cx + c * m, s * y, PORT_ZC + sn * m))
            ci.append(len(verts))
            verts.append((cx + c * PORT_R, s * y, PORT_ZC + sn * PORT_R))
        rings.append((sq, ci))
    (so, co), (si, cin) = rings
    for i in range(PORT_SEG):
        j = (i + 1) % PORT_SEG
        faces.append((so[i], so[j], co[j], co[i]))      # outer face
        faces.append((si[i], cin[i], cin[j], si[j]))     # inner face
        faces.append((co[i], co[j], cin[j], cin[i]))    # hole reveal


def _add_porthole_storey(coll, root):
    """Side plating with round holes and a floor for the porthole storey."""
    verts, faces = [], []
    w = PORT_WALL_T
    for s in (1, -1):
        for x0, cnt in PORT_RUNS:
            xa = x0 - PORT_PITCH / 2
            xb = x0 + PORT_PITCH * (cnt - 1) + PORT_PITCH / 2
            for k in range(cnt):
                _port_tile(verts, faces, x0 + k * PORT_PITCH, s)
            # plating above the 3 m port tiles (they start on the soffit edge)
            _wall_quad(verts, faces, (xa, s * PORT_Y), (xb, s * PORT_Y),
                       PORT_ZC + PORT_PITCH / 2, PORT_Z1, w)
            # close each cabin run from the open lifeboat bay
            for xe in (xa, xb):
                if -128.0 < xe < 141.0:
                    _wall_quad(verts, faces, (xe, s * 22.0), (xe, s * PORT_Y),
                               (PORT_Z0, PORT_TOP), PORT_Z1, w)
        # bow: below the SKP glazing (it starts at z 19.45)
        for a, b in zip(BRIDGE_OUTLINE[:-1], BRIDGE_OUTLINE[1:]):
            _wall_quad(verts, faces, (a[0], s * a[1]), (b[0], s * b[1]),
                       (_soffit(a[1]), _soffit(b[1])), PORT_TOP - 0.01, w)
        # stern: the diagonal back to the hull is open in the SKP
        _wall_quad(verts, faces, (142.0, s * PORT_Y), (149.0, s * 22.0),
                   (PORT_TOP, PORT_Z0), PORT_Z1, w)
        # Close only the two small bow/stern diagonal overhang corners flush
        # at _soffit(y) (Superstructure_White already carries the sloped soffit
        # under the porthole cabins, and the midship lifeboat bays stay open).
        y_tip = PORT_Y - 0.12
        for tri in (((-135.44, 22.0), (-128.50, y_tip), (-121.0, 22.0)),
                    ((138.5, 22.0), (142.0, y_tip), (148.94, 22.0))):
            k = len(verts)
            for x, y in tri:
                verts.append((x, s * y, _soffit(y)))
            for x, y in tri:
                verts.append((x, s * y, min(_soffit(y) + 0.04, PORT_TOP - 0.01)))
            faces.append((k, k + 1, k + 2))
            faces.append((k + 3, k + 4, k + 5))
            for i in range(3):
                j = (i + 1) % 3
                faces.append((k + i, k + j, k + 3 + j, k + 3 + i))
    # close the gap between the foredeck (z 14.95) and the bridge floor:
    # front wall under the bridge front, side walls along the hull rim
    rim = ((-141.23, 13.82), (-128.5, 22.0), (-125.5, 22.0))
    gz0, gz1 = 14.95, PORT_Z0
    _wall_quad(verts, faces, (rim[0][0], -rim[0][1]), rim[0], gz0, gz1, w)
    for s in (1, -1):
        for a, b in zip(rim[:-1], rim[1:]):
            _wall_quad(verts, faces, (a[0], s * a[1]), (b[0], s * b[1]),
                       gz0, gz1, w)
    # floor of the bridge overhang over the foredeck, flush at PORT_Z0
    outline = ([(x, -y) for x, y in BRIDGE_OUTLINE[::-1]][:-1]
               + list(BRIDGE_OUTLINE[1:]) + [(-125.5, 22.0), (-125.5, -22.0)])
    outline = [(x + (0.05 if x < -130.0 else 0.0), y)
               for x, y in outline if abs(y) <= 22.0]
    bot, top = PORT_Z0, PORT_Z0 + 0.15
    k = len(verts)
    for x, y in outline:
        verts.append((x, y, bot))
    for x, y in outline:
        verts.append((x, y, top))
    n = len(outline)
    faces.append(tuple(range(k, k + n)))
    faces.append(tuple(range(k + n, k + 2 * n)))
    for i in range(n):
        j = (i + 1) % n
        faces.append((k + i, k + j, k + n + j, k + n + i))
    mat = bpy.data.materials["Superstructure_White"]
    ob = _add_object(coll, root, "Porthole_Storey", verts, faces, mat)
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(ob.data)
    bm.free()
    for p in ob.data.polygons:
        p.use_smooth = False
    print(f"[ship] porthole storey: {len(faces)} faces of side plating + floor")


def _bar(verts, faces, p, q, side, normal, width, depth):
    """Box from p to q, ``width`` along ``side`` and ``depth`` along normal."""
    s = side * (width / 2)
    n = normal * (depth / 2)
    # stop the end caps short of the pane edge: there they would lie on
    # the deck/wall plane the pane meets and z-fight with it
    axis = q - p
    length = np.linalg.norm(axis)
    if length > 4 * FRAME_END_GAP:
        axis = axis / length * FRAME_END_GAP
        p, q = p + axis, q - axis
    b = len(verts)
    for e in (p, q):
        verts += [tuple(e - s - n), tuple(e + s - n), tuple(e + s + n),
                  tuple(e - s + n)]
    faces += [(b, b + 1, b + 2, b + 3), (b + 7, b + 6, b + 5, b + 4),
              (b, b + 4, b + 5, b + 1), (b + 1, b + 5, b + 6, b + 2),
              (b + 2, b + 6, b + 7, b + 3), (b + 3, b + 7, b + 4, b)]


def _extract_railings(T, UV, M):
    """Extract ordered 2D polylines from all Glass_Frosted (mat 16) railing
    bands before _fix_coplanar shifts them, and drop mat 16 so the glass
    parapets are replaced by superyacht half-bulwark + stanchion railings.
    """
    sel = M == 16
    if not sel.any():
        return T, UV, M, []
    cx, cy = SHIP_CENTER
    segs_by_z = {}
    for tri in T[sel]:
        z0, z1 = float(tri[:, 2].min()), float(tri[:, 2].max())
        if z1 - z0 < 1.0:
            continue
        zk = (round(z0, 2), round(z1, 2))
        for j in range(3):
            a, b = tri[j], tri[(j + 1) % 3]
            if abs(a[2] - z1) < 0.05 and abs(b[2] - z1) < 0.05:
                if math.hypot(b[0] - a[0], b[1] - a[1]) > 0.1:
                    pa = (round(float(a[0] - cx), 2), round(float(a[1] - cy), 2))
                    pb = (round(float(b[0] - cx), 2), round(float(b[1] - cy), 2))
                    if pa != pb:
                        segs_by_z.setdefault(zk, set()).add((min(pa, pb), max(pa, pb)))

    chains = []
    for (z0, z1), edges in sorted(segs_by_z.items()):
        adj = {}
        for a, b in edges:
            adj.setdefault(a, []).append(b)
            adj.setdefault(b, []).append(a)
        used = set()

        def ek(u, v):
            return (min(u, v), max(u, v))

        # Start open polylines from degree != 2 endpoints first, then closed loops
        starts = [v for v in sorted(adj) if len(adj[v]) != 2] + sorted(adj)
        for start in starts:
            for nxt in sorted(adj[start]):
                if ek(start, nxt) in used:
                    continue
                pts = [start, nxt]
                used.add(ek(start, nxt))
                cur = nxt
                while True:
                    cands = [v for v in sorted(adj[cur]) if ek(cur, v) not in used]
                    if not cands:
                        break
                    # Follow the straightest continuation if a vertex has >2 edges
                    dx, dy = cur[0] - pts[-2][0], cur[1] - pts[-2][1]
                    L = math.hypot(dx, dy) + 1e-12
                    best = max(
                        cands,
                        key=lambda v: ((v[0] - cur[0]) * dx + (v[1] - cur[1]) * dy)
                                      / (math.hypot(v[0] - cur[0], v[1] - cur[1]) * L + 1e-12),
                    )
                    used.add(ek(cur, best))
                    if best == start:
                        chains.append((z0, z1, pts, True))
                        pts = None
                        break
                    pts.append(best)
                    cur = best
                if pts is not None:
                    chains.append((z0, z1, pts, False))
    keep = ~sel
    print(f"[ship] railings extracted: {len(chains)} chains "
          f"({sum(len(c[2]) for c in chains)} corners), {int(sel.sum())} frosted glass tris removed")
    return T[keep], UV[keep], M[keep], chains


def _add_miter_band(verts, faces, pts, closed, width, z0, z1):
    """Extrude a rectangular band (width, z0..z1) along a 2D polyline with
    clean mitered corners."""
    n = len(pts)
    if n < 2:
        return
    P = [np.array((p[0], p[1]), dtype=np.float64) for p in pts]
    miters = []
    for i in range(n):
        has_prev = closed or i > 0
        has_next = closed or i < n - 1
        n_in = n_out = None
        if has_prev:
            d = P[i] - P[(i - 1) % n]
            L = float(np.linalg.norm(d))
            if L > 1e-9:
                n_in = np.array((-d[1] / L, d[0] / L))
        if has_next:
            d = P[(i + 1) % n] - P[i]
            L = float(np.linalg.norm(d))
            if L > 1e-9:
                n_out = np.array((-d[1] / L, d[0] / L))
        if n_in is not None and n_out is not None:
            bis = n_in + n_out
            denom = float(bis @ n_in)
            if abs(denom) > 0.35:
                m = bis / denom
            else:
                m = n_out
            ml = float(np.linalg.norm(m))
            if ml > 1.8:
                m = m * (1.8 / ml)
        else:
            m = n_out if n_out is not None else n_in
        miters.append(m * (width / 2.0))

    base = len(verts)
    for p, m in zip(P, miters):
        pL, pR = p - m, p + m
        verts += [
            (float(pL[0]), float(pL[1]), z0),
            (float(pR[0]), float(pR[1]), z0),
            (float(pR[0]), float(pR[1]), z1),
            (float(pL[0]), float(pL[1]), z1),
        ]
    n_seg = n if closed else n - 1
    for i in range(n_seg):
        a = base + 4 * i
        b = base + 4 * ((i + 1) % n)
        faces += [
            (a, a + 1, b + 1, b),
            (a + 1, a + 2, b + 2, b + 1),
            (a + 2, a + 3, b + 3, b + 2),
            (a + 3, a, b, b + 3),
        ]
    if not closed:
        e = base + 4 * (n - 1)
        faces += [(base, base + 3, base + 2, base + 1),
                  (e, e + 1, e + 2, e + 3)]


def _add_yacht_railings(coll, root, chains):
    """Build 50 m superyacht-style railings: lower 0.75 m solid white metal
    bulwark with cap moulding + upper 0.75 m open white stanchion posts, top
    handrail, and two intermediate horizontal guard rails."""
    if not chains:
        return
    bulwark_mat = bpy.data.materials.new("Yacht_Bulwark_White")
    bulwark_mat.use_nodes = True
    bb = bulwark_mat.node_tree.nodes["Principled BSDF"]
    bb.inputs["Base Color"].default_value = (0.94, 0.95, 0.96, 1.0)
    bb.inputs["Metallic"].default_value = 0.15
    bb.inputs["Roughness"].default_value = 0.22
    bb.inputs["Coat Weight"].default_value = 0.30
    bb.inputs["Coat Roughness"].default_value = 0.10

    rail_mat = bpy.data.materials.new("Yacht_Railing_White")
    rail_mat.use_nodes = True
    rb = rail_mat.node_tree.nodes["Principled BSDF"]
    rb.inputs["Base Color"].default_value = (0.96, 0.97, 0.98, 1.0)
    rb.inputs["Metallic"].default_value = 0.35
    rb.inputs["Roughness"].default_value = 0.18
    rb.inputs["Coat Weight"].default_value = 0.30
    rb.inputs["Coat Roughness"].default_value = 0.08

    b_verts, b_faces = [], []
    r_verts, r_faces = [], []
    n_posts = 0

    for z0, z1, pts, closed in chains:
        z_bul = z0 + RAILING_BULWARK_H
        z_cap = z_bul + RAILING_CAP_H
        z_top1 = z1
        z_top0 = z1 - RAILING_TOP_H

        # Lower solid white painted-metal bulwark + cap moulding (0.00..0.75 m)
        _add_miter_band(b_verts, b_faces, pts, closed, RAILING_BULWARK_W, z0, z_bul)
        _add_miter_band(b_verts, b_faces, pts, closed, RAILING_CAP_W, z_bul, z_cap)

        # Upper open yacht guardrail: top handrail + 2 horizontal bars
        _add_miter_band(r_verts, r_faces, pts, closed, RAILING_TOP_W, z_top0, z_top1)
        for zb in RAILING_BAR_ZS:
            _add_miter_band(r_verts, r_faces, pts, closed,
                            RAILING_BAR_W, z0 + zb, z0 + zb + RAILING_BAR_H)

        # Vertical white stanchion posts from bulwark cap up to handrail underside
        n = len(pts)
        n_seg = n if closed else n - 1
        placed_corners = set()
        for i in range(n_seg):
            p0 = np.array(pts[i], dtype=np.float64)
            p1 = np.array(pts[(i + 1) % n], dtype=np.float64)
            d = p1 - p0
            L = float(np.linalg.norm(d))
            if L < 0.05:
                continue
            tx, ty = d[0] / L, d[1] / L
            nx, ny = -ty, tx
            u_vec = np.array((tx, ty, 0.0))
            n_vec = np.array((nx, ny, 0.0))
            n_div = max(1, int(round(L / RAILING_POST_SPACING)))
            for k in range(n_div + 1):
                if k == 0:
                    if i in placed_corners:
                        continue
                    placed_corners.add(i)
                elif k == n_div:
                    j_end = (i + 1) % n
                    if j_end in placed_corners:
                        continue
                    placed_corners.add(j_end)
                pt = p0 + (k / n_div) * d
                pa = np.array((pt[0], pt[1], z_cap - FRAME_END_GAP - 0.005))
                pb = np.array((pt[0], pt[1], z_top0 + FRAME_END_GAP + 0.005))
                _bar(r_verts, r_faces, pa, pb, u_vec, n_vec, RAILING_POST_W, RAILING_POST_W)
                n_posts += 1

    for name, v, f, mat in (
        ("Deck_Bulwarks", b_verts, b_faces, bulwark_mat),
        ("Deck_Railings", r_verts, r_faces, rail_mat),
    ):
        ob = _add_object(coll, root, name, v, f, mat)
        for p in ob.data.polygons:
            p.use_smooth = False
    print(f"[ship] yacht railings: {len(chains)} loops, {n_posts} stanchion posts, "
          f"{len(b_faces)} bulwark faces, {len(r_faces)} railing faces")


def _inward_glass_normal(bvh, center, n):
    """Orient unit normal ``n`` of a glass panel to point strictly indoors."""
    cx, cy, cz = float(center[0]), float(center[1]), float(center[2])
    # 1. Horizontal skylights and sloped tumblehome bow/stern glazing:
    #    inward always points downward (nz < 0).
    if abs(n[2]) > 0.15:
        return -n if n[2] > 0 else n

    # 2. Top sun-deck glass houses (z > 40.5): BVH ceiling/enclosure test.
    if cz > 40.5:
        p_pos = center + 0.6 * n
        p_neg = center - 0.6 * n
        in_pos = _indoors(bvh, p_pos)
        in_neg = _indoors(bvh, p_neg)
        if in_pos != in_neg:
            return n if in_pos else -n
        # Fallback: forward house centre ~(-62, 0), aft house centre ~(90, 0).
        hx = -62.0 if cx < 10.0 else 90.0
        to_h = np.array((hx - cx, -cy))
        return n if float(np.dot(n[:2], to_h)) >= 0 else -n

    # 3. Curved midship tower glass walls (exact R=50.83 m arcs facing the
    #    open midship pool): inward points radially toward each arc's centre.
    if cz >= 26.5 and abs(cy) < 21.8:
        if -18.0 <= cx <= -10.5 and abs(math.hypot(cx + 62.38, cy) - 50.83) < 0.9:
            to_c = np.array((-62.38 - cx, -cy))
            return n if float(np.dot(n[:2], to_c)) >= 0 else -n
        if 31.5 <= cx <= 39.0 and abs(math.hypot(cx - 83.38, cy) - 50.83) < 0.9:
            to_c = np.array((83.38 - cx, -cy))
            return n if float(np.dot(n[:2], to_c)) >= 0 else -n

    # 4. Midship indoor-pool glass pavilion (x in [-12, 33], y in [-22.5, -0.5],
    #    z in [26.5, 34.0]): inward points toward the hall centre (10.5, -18.0).
    if -12.0 <= cx <= 33.0 and -22.5 <= cy <= -0.5 and 26.5 <= cz <= 34.0:
        to_pool = np.array((10.5 - cx, -18.0 - cy))
        if abs(float(np.dot(n[:2], to_pool))) > 1e-4:
            return n if float(np.dot(n[:2], to_pool)) > 0 else -n

    # 5. All other vertical exterior walls (promenade, upper lounge, bow
    #    bridge, bow/stern bulkheads, midship promenade bulge): inward points
    #    toward the ship's horizontal centre (10.5, 0.0).
    to_ship = np.array((10.5 - cx, -cy))
    return n if float(np.dot(n[:2], to_ship)) >= 0 else -n


def _add_glass_frames(coll, root):
    """Frame every glazed surface with flush exterior glazing: group coplanar
    adjacent triangles into panels and place chunky structural border bars and
    evenly spaced mullions strictly on the indoor side behind the glass skin.
    """
    bvh = _ship_bvh(coll)
    mat = bpy.data.materials.new("Window_Frame")
    mat.use_nodes = True
    b = mat.node_tree.nodes["Principled BSDF"]
    b.inputs["Base Color"].default_value = (0.86, 0.87, 0.89, 1.0)
    b.inputs["Metallic"].default_value = 0.15
    b.inputs["Roughness"].default_value = 0.38
    verts, faces = [], []
    up = np.array((0.0, 0.0, 1.0))
    edge_w, edge_d = FRAME_EDGE
    mull_w, mull_d = FRAME_MULLION
    edge_in_off = FRAME_GLASS_GAP + edge_d / 2.0
    mull_in_off = FRAME_GLASS_GAP + 0.02 + mull_d / 2.0
    for name in FRAMED_GLASS:
        ob = bpy.data.objects.get(name)
        if ob is None:
            continue
        me = ob.data
        co = np.array([v.co[:] for v in me.vertices])
        if len(co) == 0:
            continue
        # Weld vertices within 1 cm via KDTree (avoids grid-boundary splits and
        # collapses 1 mm SketchUp sliver triangles along panel diagonals).
        n_v = len(co)
        kd = KDTree(n_v)
        for i, p in enumerate(co):
            kd.insert(p, i)
        kd.balance()
        parent = list(range(n_v))

        def _find(x):
            while parent[x] != x:
                parent[x] = parent[parent[x]]
                x = parent[x]
            return x

        for i, p in enumerate(co):
            ri = _find(i)
            for _, j, _ in kd.find_range(p, 0.01):
                rj = _find(j)
                if ri != rj:
                    if ri < rj:
                        parent[rj] = ri
                    else:
                        parent[ri] = rj
                        ri = rj
        weld = np.array([_find(i) for i in range(n_v)], dtype=np.int32)
        first = {}
        for i, w in enumerate(weld):
            first.setdefault(int(w), i)
        # Keep all non-degenerate triangles during panel grouping so narrow
        # sliver triangles bridge coplanar panels instead of splitting them;
        # circular porthole fans (all tris < PORTHOLE_DISK_AREA) are filtered
        # out per connected component below.
        valid = []
        edge_polys = {}
        poly_vs = {}
        poly_n = {}
        for i, poly in enumerate(me.polygons):
            if poly.area < 1e-6:
                continue
            vs = [int(weld[v]) for v in poly.vertices]
            if len(set(vs)) < 3:
                continue
            valid.append(i)
            poly_vs[i] = vs
            poly_n[i] = np.array(poly.normal[:])
            for a, c in zip(vs, vs[1:] + vs[:1]):
                edge_polys.setdefault((min(a, c), max(a, c)), []).append(i)
        visited = set()
        drawn_edges = set()
        for start in valid:
            if start in visited:
                continue
            comp = []
            stack = [start]
            visited.add(start)
            while stack:
                cur = stack.pop()
                comp.append(cur)
                vs = poly_vs[cur]
                nc = poly_n[cur]
                for a, c in zip(vs, vs[1:] + vs[:1]):
                    for nb in edge_polys[(min(a, c), max(a, c))]:
                        if nb not in visited and abs(float(nc @ poly_n[nb])) > 0.9996:
                            visited.add(nb)
                            stack.append(nb)
            if max(me.polygons[i].area for i in comp) < PORTHOLE_DISK_AREA:
                continue
            total_area = sum(me.polygons[i].area for i in comp)
            if total_area < 1.0:
                continue
            # Panel normal (area-weighted, oriented strictly indoors using a
            # point lying directly on the largest panel triangle, not a chord
            # centroid that can float off curved walls).
            ref_i = max(comp, key=lambda i: me.polygons[i].area)
            ref_n = poly_n[ref_i]
            n = sum((poly_n[i] if float(poly_n[i] @ ref_n) >= 0 else -poly_n[i])
                    * me.polygons[i].area for i in comp)
            ln = np.linalg.norm(n)
            if ln < 1e-6:
                continue
            n = n / ln
            center = np.array(me.polygons[ref_i].center[:])
            n = _inward_glass_normal(bvh, center, n)
            comp_edges = {}
            edge_owner = {}
            for i in comp:
                vs = poly_vs[i]
                for a, c in zip(vs, vs[1:] + vs[:1]):
                    ek = (min(a, c), max(a, c))
                    comp_edges[ek] = comp_edges.get(ek, 0) + 1
                    edge_owner[ek] = i
            boundary = [ek for ek, cnt in comp_edges.items() if cnt == 1]
            for a, c in boundary:
                if (a, c) in drawn_edges:
                    continue
                drawn_edges.add((a, c))
                pa, pc = co[first[a]], co[first[c]]
                d = pc - pa
                ld = np.linalg.norm(d)
                if ld < 0.05:
                    continue
                side = np.cross(n, d / ld)
                ls = np.linalg.norm(side)
                if ls < 1e-6:
                    continue
                side = side / ls
                # Orient side strictly into the panel interior so corner/roof
                # perimeter bars never poke past adjacent glass panes.
                owner_vs = poly_vs[edge_owner[(a, c)]]
                others = [co[first[v]] for v in owner_vs if v != a and v != c]
                if others:
                    to_in = np.mean(others, axis=0) - pa
                    if float(np.dot(side, to_in)) < 0:
                        side = -side
                shift = n * edge_in_off + side * (edge_w / 2.0 + FRAME_GLASS_GAP)
                _bar(verts, faces, pa + shift, pc + shift, side, n, edge_w, edge_d)
            # Evenly spaced mullions across the whole coplanar panel (strictly inside)
            b_pts = np.array([co[first[w]] for ek in boundary for w in ek])
            if len(b_pts) < 3:
                continue
            if abs(n[2]) > 0.9:
                dirs = (np.array((1.0, 0, 0)), np.array((0, 1.0, 0)))
                spacing = FRAME_SPACING * 2
            else:
                u = np.cross(up, n)
                u_len = np.linalg.norm(u)
                if u_len < 1e-6:
                    continue
                dirs = (u / u_len,)
                spacing = FRAME_SPACING
            mull_shift = n * mull_in_off
            for u in dirs:
                v_ax = np.cross(n, u)
                s_all = b_pts @ u
                smin, smax = float(s_all.min()), float(s_all.max())
                span = smax - smin
                n_div = max(1, int(round(span / spacing)))
                for k in range(1, n_div):
                    sv = smin + (k / n_div) * span
                    pts = []
                    for a, c in boundary:
                        pa, pc = co[first[a]], co[first[c]]
                        sa, sc = float(pa @ u), float(pc @ u)
                        if (sa - sv) * (sc - sv) < 0:
                            f = (sv - sa) / (sc - sa)
                            pts.append(pa + f * (pc - pa))
                    pts.sort(key=lambda p: float(p @ v_ax))
                    for p0, p1 in zip(pts[0::2], pts[1::2]):
                        if np.linalg.norm(p1 - p0) > 0.05:
                            _bar(verts, faces, p0 + mull_shift, p1 + mull_shift,
                                 u, n, mull_w, mull_d)
    ob = _add_object(coll, root, "Window_Frames", verts, faces, mat)
    for p in ob.data.polygons:
        p.use_smooth = False
    print(f"[ship] glass frames: {len(faces) // 6} bars")


def _remove_cabin_storey(T, UV, M):
    """Drop the lowest 3 m cabin storey (z 26.95-29.95 m) and shift
    everything above it down by 3 m.

    The flat deck/roof at z=26.95 (including the mirrored arc-bay roof) is
    kept; the removed storey's walls and its top deck at z=29.95 are
    dropped so they do not overlap z=26.95 after the shift.
    """
    zmin = T[:, :, 2].min(1)
    zmax = T[:, :, 2].max(1)
    at_z0 = (zmin >= DROP_STOREY_Z0 - 0.05) & (zmax <= DROP_STOREY_Z0 + 0.05)
    drop = (zmin >= DROP_STOREY_Z0 - 0.05) & (zmax <= DROP_STOREY_Z1 + 0.05) & ~at_z0
    T = T[~drop].copy()
    UV = UV[~drop]
    M = M[~drop]
    above = T[:, :, 2].min(1) >= DROP_STOREY_Z1 - 0.05
    T[above, :, 2] -= DROP_STOREY_H
    print(f"[ship] remove storey {DROP_STOREY_Z0:.2f}-{DROP_STOREY_Z1:.2f} m: "
          f"{int(drop.sum())} tris dropped, {int(above.sum())} tris shifted -{DROP_STOREY_H:.2f} m")
    return T, UV, M


def _clip_tris_x(T, UV, M, x_cut, keep_below):
    """Clip triangles against x <= x_cut (or x >= x_cut), preserving UVs."""
    if len(T) == 0:
        return T, UV, M
    xs = T[:, :, 0]
    inside = (xs <= x_cut + 1e-6) if keep_below else (xs >= x_cut - 1e-6)
    all_in = inside.all(1)
    any_in = inside.any(1)
    out_T = [T[all_in]] if all_in.any() else []
    out_UV = [UV[all_in]] if all_in.any() else []
    out_M = [M[all_in]] if all_in.any() else []
    split = np.where(any_in & ~all_in)[0]
    if len(split):
        st, suv, sm = [], [], []
        for idx in split:
            t, uv, m = T[idx], UV[idx], M[idx]
            poly_p, poly_u = [], []
            for i in range(3):
                j = (i + 1) % 3
                pa, pb = t[i], t[j]
                ua, ub = uv[i], uv[j]
                ia = (pa[0] <= x_cut) if keep_below else (pa[0] >= x_cut)
                ib = (pb[0] <= x_cut) if keep_below else (pb[0] >= x_cut)
                if ia:
                    poly_p.append(pa)
                    poly_u.append(ua)
                if ia != ib:
                    f = (x_cut - pa[0]) / (pb[0] - pa[0])
                    poly_p.append(pa + f * (pb - pa))
                    poly_u.append(ua + f * (ub - ua))
            if len(poly_p) >= 3:
                for k in range(1, len(poly_p) - 1):
                    st.append([poly_p[0], poly_p[k], poly_p[k + 1]])
                    suv.append([poly_u[0], poly_u[k], poly_u[k + 1]])
                    sm.append(m)
        if st:
            st_arr = np.array(st, dtype=T.dtype)
            area = 0.5 * np.linalg.norm(
                np.cross(st_arr[:, 1] - st_arr[:, 0], st_arr[:, 2] - st_arr[:, 0]), axis=1
            )
            ok = area > 1e-4
            if ok.any():
                out_T.append(st_arr[ok])
                out_UV.append(np.array(suv, dtype=UV.dtype)[ok])
                out_M.append(np.array(sm, dtype=M.dtype)[ok])
    if not out_T:
        return T[:0], UV[:0], M[:0]
    return np.concatenate(out_T), np.concatenate(out_UV), np.concatenate(out_M)


def _lower_midship_pool(T, UV, M):
    """Remove the cabin storey inside the midship cutout (X in [MIDSHIP_X0,
    MIDSHIP_X1], z 26.95-29.95 m) and drop the pool atrium (z 29.95-36.95 m)
    down by 3 m so the pool sits directly on the 26.95 m glass storey.
    """
    x0 = MIDSHIP_X0 + SHIP_CENTER[0]
    x1 = MIDSHIP_X1 + SHIP_CENTER[0]
    zmin = T[:, :, 2].min(1)
    zmax = T[:, :, 2].max(1)
    xmin = T[:, :, 0].min(1)
    xmax = T[:, :, 0].max(1)
    at_z0 = (zmin >= DROP_STOREY_Z0 - 0.05) & (zmax <= DROP_STOREY_Z0 + 0.05)
    at_z1 = (zmin >= DROP_STOREY_Z1 - 0.05) & (zmax <= DROP_STOREY_Z1 + 0.05)

    # 1) Cabin storey (26.95..29.95, excluding flat@26.95 and flat@29.95):
    #    clip out the midship span (x0, x1), keeping forward/aft blocks.
    cabin_band = (zmin >= DROP_STOREY_Z0 - 0.05) & (zmax <= DROP_STOREY_Z1 + 0.05) & ~at_z0 & ~at_z1
    # Also clip long flat@29.95 strips that cross x0/x1 (keep outside [x0, x1])
    cross_z1 = at_z1 & ((xmin < x0 - 0.05) | (xmax > x1 + 0.05))
    clip_mask = cabin_band | cross_z1
    T_keep, UV_keep, M_keep = T[~clip_mask].copy(), UV[~clip_mask], M[~clip_mask]
    Tl, UVl, Ml = _clip_tris_x(T[clip_mask], UV[clip_mask], M[clip_mask], x0, True)
    Tr, UVr, Mr = _clip_tris_x(T[clip_mask], UV[clip_mask], M[clip_mask], x1, False)
    T = np.concatenate([T_keep, Tl, Tr])
    UV = np.concatenate([UV_keep, UVl, UVr])
    M = np.concatenate([M_keep, Ml, Mr])

    # 2) Pool atrium inside [x0, x1] at z in [29.95, 37.00]: drop by -3.0 m.
    #    Keep a copy of the curved forward/aft tower end-walls at z 32.95-36.0
    #    so the forward and aft blocks remain closed above the lowered pool roof.
    zmin = T[:, :, 2].min(1)
    zmax = T[:, :, 2].max(1)
    xmin = T[:, :, 0].min(1)
    xmax = T[:, :, 0].max(1)
    in_mid = (xmin >= x0 - 0.05) & (xmax <= x1 + 0.05)
    pool_atrium = in_mid & (zmin >= DROP_STOREY_Z1 - 0.05) & (zmax <= MIDSHIP_POOL_Z1)

    # Identify vertical/curved end-tower walls at z 32.95..36.05 near x0/x1
    n = np.cross(T[:, 1] - T[:, 0], T[:, 2] - T[:, 0])
    ln = np.linalg.norm(n, axis=1) + 1e-12
    vert = np.abs(n[:, 2] / ln) < 0.5
    ay = np.abs(T[:, :, 1] - SHIP_CENTER[1]).max(1)
    end_tower = (pool_atrium & vert & (zmin >= 32.90) & (zmax <= 36.05)
                 & (ay < 21.5) & ((xmax <= x0 + 6.5) | (xmin >= x1 - 6.5)))
    T_copy, UV_copy, M_copy = T[end_tower].copy(), UV[end_tower], M[end_tower]

    # 3) Fill the 3.5 m vertical gap (z 32.95..36.45) opened under the two
    #    protruding curved glass bays (z 36.38..40.45) by duplicating their
    #    vertical Window_Glass (mat 11) panels down onto the lowered pool roof.
    bay_glass = (in_mid & (M == 11) & vert
                 & (zmin >= 36.20) & (zmax <= 40.60))
    T_bay = T[bay_glass].copy()
    UV_bay = UV[bay_glass].copy()
    M_bay = M[bay_glass].copy()
    if len(T_bay):
        z_floor = 32.95
        seam_z = {}
        for v in T_bay.reshape(-1, 3):
            if v[2] < 38.0:
                k = (round(float(v[0]), 2), round(float(v[1]), 2))
                seam_z[k] = min(seam_z.get(k, float(v[2])), float(v[2]))
        for i in range(len(T_bay)):
            for j in range(3):
                v = T_bay[i, j]
                if v[2] < 38.0:
                    T_bay[i, j, 2] = z_floor
                else:
                    k = (round(float(v[0]), 2), round(float(v[1]), 2))
                    T_bay[i, j, 2] = seam_z.get(k, 36.453)

    T[pool_atrium, :, 2] -= DROP_STOREY_H
    extra_T = [T] + ([T_copy] if len(T_copy) else []) + ([T_bay] if len(T_bay) else [])
    extra_UV = [UV] + ([UV_copy] if len(UV_copy) else []) + ([UV_bay] if len(UV_bay) else [])
    extra_M = [M] + ([M_copy] if len(M_copy) else []) + ([M_bay] if len(M_bay) else [])
    T = np.concatenate(extra_T)
    UV = np.concatenate(extra_UV)
    M = np.concatenate(extra_M)
    print(f"[ship] midship cutout [{MIDSHIP_X0:.1f}, {MIDSHIP_X1:.1f}]: "
          f"{int(clip_mask.sum())} cabin tris clipped, "
          f"{int(pool_atrium.sum())} pool-atrium tris lowered -{DROP_STOREY_H:.2f} m "
          f"({len(T_copy)} end-tower wall tris preserved, "
          f"{len(T_bay)} curved-bay glass tris added)")
    return T, UV, M


def _recess_midship_pools(T, UV, M):
    """Recess both midship pools (outdoor semi-circular pool on y > 0 and
    indoor rectangular pool on y < 0) flush into thickened deck slabs,
    matching the stern infinity pool's sunken coping/water construction.
    """
    cx, cy = SHIP_CENTER
    z_out_deck = 27.9529
    z_out_rim = 27.980
    z_out_water = 27.850
    z_out_basin = 27.050
    z_out_soffit = 26.150

    z_in_deck = 26.9529
    z_in_rim = 26.980
    z_in_water = 26.850
    z_in_basin = 25.550
    z_in_soffit = 25.350
    coping_w = 0.45

    lx = T[:, :, 0] - cx
    ly = T[:, :, 1] - cy
    lz = T[:, :, 2]
    xmin, xmax = lx.min(1), lx.max(1)
    ymin, ymax = ly.min(1), ly.max(1)
    zmin, zmax = lz.min(1), lz.max(1)

    n = np.cross(T[:, 1] - T[:, 0], T[:, 2] - T[:, 0])
    ln = np.linalg.norm(n, axis=1) + 1e-12
    horiz = np.abs(n[:, 2] / ln) > 0.9

    # 1) Extract exact outer arc vertices of the outdoor pool from the raw SKP
    #    Pool_Water top polygon so the coping rim meets Deck_Wood with 0 mm gap.
    out_box = (xmin >= -4.6) & (xmax <= 25.6) & (ymin >= 11.9) & (ymax <= 21.9)
    out_water_top = out_box & (M == 25) & (zmin >= 28.90)
    raw_pts = np.unique(
        np.round(np.column_stack([lx[out_water_top].ravel(),
                                  ly[out_water_top].ravel()]), 4),
        axis=0,
    )
    arc_pts = sorted([(float(x), float(y)) for x, y in raw_pts if y <= 20.05])
    # Full D-shaped outer loop (CCW in plan: left side -> curve -> right side -> outer edge)
    out_outer = [(-4.5, 21.92)] + arc_pts + [(25.5, 21.92)]
    # Inset inner water loop by coping_w toward the pool interior (center near (10.5, 21.8))
    out_inner = []
    for k, (px, py) in enumerate(out_outer):
        if k == 0:
            out_inner.append((-4.5 + coping_w, 21.35))
        elif k == len(out_outer) - 1:
            out_inner.append((25.5 - coping_w, 21.35))
        elif k == 1:
            out_inner.append((-4.5 + coping_w, py + 0.15))
        elif k == len(out_outer) - 2:
            out_inner.append((25.5 - coping_w, py + 0.15))
        else:
            # Inward normal along the circular arc (center at (10.5, 30.0))
            dx, dy = 10.5 - px, 30.0 - py
            d = math.hypot(dx, dy) + 1e-12
            out_inner.append((px + coping_w * dx / d, py + coping_w * dy / d))

    # 2) Drop old raised outdoor & indoor pool tank faces and outdoor z=27.95 cap
    drop_out = (out_box & np.isin(M, (0, 25)) & (zmin >= 27.40) & (zmax <= 29.10))
    drop_out_cap = (out_box & (M == 6) & horiz & (np.abs(lz.mean(1) - z_out_deck) < 0.08))
    in_box = (xmin >= -4.6) & (xmax <= 25.6) & (ymin >= -21.75) & (ymax <= -13.90)
    drop_in = (in_box & np.isin(M, (0, 6, 21, 25))
               & (zmin >= 26.90) & (zmax > 27.05) & (zmax <= 28.60))

    # 3) Punch exact convex cutouts for BOTH pools out of the surrounding
    #    horizontal deck triangles (SKP's Deck_Wood/Hull_White triangle fan at
    #    z=27.95 spans across the outdoor semi-circle, and the z=26.95 floor
    #    spans across the indoor pool rectangle).
    def punch_convex_hole(ts, uvs, ms, loop, center_xy):
        parts = []
        rt, ru, rm = ts, uvs, ms
        npts = len(loop)
        for i in range(npts):
            if not len(rt):
                break
            o0, o1 = loop[i], loop[(i + 1) % npts]
            ex, ey = o1[0] - o0[0], o1[1] - o0[1]
            nx_e, ny_e = ey, -ex
            if (nx_e * (0.5 * (o0[0] + o1[0]) - center_xy[0])
                    + ny_e * (0.5 * (o0[1] + o1[1]) - center_xy[1])) < 0:
                nx_e, ny_e = -nx_e, -ny_e
            ox, oy = cx + o0[0], cy + o0[1]
            # Keep pieces strictly outside this edge; continue clipping the inside
            ot, ou, om = _clip_tris_plane(
                rt, ru, rm, lambda p, ox=ox, oy=oy, nx_e=nx_e, ny_e=ny_e:
                -((p[:, 0] - ox) * nx_e + (p[:, 1] - oy) * ny_e))
            if len(ot):
                parts.append((ot, ou, om))
            rt, ru, rm = _clip_tris_plane(
                rt, ru, rm, lambda p, ox=ox, oy=oy, nx_e=nx_e, ny_e=ny_e:
                (p[:, 0] - ox) * nx_e + (p[:, 1] - oy) * ny_e)
        return parts

    in_rx0, in_rx1 = -4.5, 25.5
    in_ry0, in_ry1 = -21.65, -14.0
    in_outer = [(in_rx0, in_ry0), (in_rx1, in_ry0), (in_rx1, in_ry1), (in_rx0, in_ry1)]

    alive = ~(drop_out | drop_out_cap | drop_in)
    out_floor_hit = (
        alive & horiz
        & (np.abs(lz.mean(1) - z_out_deck) < 0.08)
        & (xmax > -4.45) & (xmin < 25.45)
        & (ymax > 12.05) & (ymin < 21.85)
    )
    in_floor_hit = (
        alive & horiz
        & (np.abs(lz.mean(1) - z_in_deck) < 0.08)
        & (xmax > in_rx0 + 0.05) & (xmin < in_rx1 - 0.05)
        & (ymax > in_ry0 + 0.05) & (ymin < in_ry1 - 0.05)
    )
    keep_base = alive & ~out_floor_hit & ~in_floor_hit

    c_parts = []
    if out_floor_hit.any():
        c_parts.extend(punch_convex_hole(
            T[out_floor_hit], UV[out_floor_hit], M[out_floor_hit],
            out_outer, (10.5, 20.5)))
    if in_floor_hit.any():
        c_parts.extend(punch_convex_hole(
            T[in_floor_hit], UV[in_floor_hit], M[in_floor_hit],
            in_outer, (10.5, -17.825)))

    # 4) Build new flush recessed pool geometry + thickened midship deck slab fascia/soffit
    new_t, new_uv, new_m = [], [], []

    def add_tri(a, b, c, mat, want_n):
        va = np.array((cx + a[0], cy + a[1], a[2]), dtype=np.float64)
        vb = np.array((cx + b[0], cy + b[1], b[2]), dtype=np.float64)
        vc = np.array((cx + c[0], cy + c[1], c[2]), dtype=np.float64)
        if float(np.cross(vb - va, vc - va) @ np.array(want_n)) < 0:
            vb, vc = vc, vb
        new_t.append([va, vb, vc])
        new_uv.append(np.zeros((3, 2)))
        new_m.append(mat)

    def add_quad(a, b, c, d, mat, want_n):
        add_tri(a, b, c, mat, want_n)
        add_tri(a, c, d, mat, want_n)

    def build_recessed_pool(outer_loop, inner_loop, center_xy,
                            z_deck, z_rim, z_water, z_basin):
        npts = len(outer_loop)
        for i in range(npts):
            j = (i + 1) % npts
            o0, o1 = outer_loop[i], outer_loop[j]
            i0, i1 = inner_loop[i], inner_loop[j]
            ex, ey = o1[0] - o0[0], o1[1] - o0[1]
            # Outward edge normal in plan (pointing away from center_xy)
            nx_e, ny_e = ey, -ex
            if nx_e * (0.5 * (o0[0] + o1[0]) - center_xy[0]) + ny_e * (0.5 * (o0[1] + o1[1]) - center_xy[1]) < 0:
                nx_e, ny_e = -nx_e, -ny_e
            # Flush coping top strip
            add_quad((o0[0], o0[1], z_rim), (o1[0], o1[1], z_rim),
                     (i1[0], i1[1], z_rim), (i0[0], i0[1], z_rim), 6, (0, 0, 1))
            # Crisp 2.7 cm outer coping lip down to deck surface
            add_quad((o0[0], o0[1], z_deck), (o1[0], o1[1], z_deck),
                     (o1[0], o1[1], z_rim), (o0[0], o0[1], z_rim), 6, (nx_e, ny_e, 0))
            # Recessed inner white basin wall down from coping to basin floor
            add_quad((i0[0], i0[1], z_basin), (i1[0], i1[1], z_basin),
                     (i1[0], i1[1], z_rim), (i0[0], i0[1], z_rim), 6, (-nx_e, -ny_e, 0))
            # Recessed water surface fan & white basin floor fan
            add_tri((center_xy[0], center_xy[1], z_water),
                    (i0[0], i0[1], z_water), (i1[0], i1[1], z_water), 25, (0, 0, 1))
            add_tri((center_xy[0], center_xy[1], z_basin),
                    (i0[0], i0[1], z_basin), (i1[0], i1[1], z_basin), 6, (0, 0, 1))

    # Outdoor semi-circular pool (sunk flush into z=27.953 deck)
    build_recessed_pool(out_outer, out_inner, (10.5, 20.5),
                        z_out_deck, z_out_rim, z_out_water, z_out_basin)

    # Indoor rectangular pool (sunk flush into z=26.953 indoor hall floor)
    in_inner = [(in_rx0 + coping_w, in_ry0 + coping_w),
                (in_rx1 - coping_w, in_ry0 + coping_w),
                (in_rx1 - coping_w, in_ry1 - coping_w),
                (in_rx0 + coping_w, in_ry1 - coping_w)]
    build_recessed_pool(in_outer, in_inner, (10.5, -17.825),
                        z_in_deck, z_in_rim, z_in_water, z_in_basin)

    # Thickened midship deck slab fascia & pool-belly soffit enclosure
    # (1.80 m total slab thickness under outdoor deck, 1.60 m under indoor pool)
    for s in (-1.0, 1.0):
        add_quad((MIDSHIP_X0, s * 21.95, z_out_soffit),
                 (MIDSHIP_X1, s * 21.95, z_out_soffit),
                 (MIDSHIP_X1, s * 21.95, z_in_deck),
                 (MIDSHIP_X0, s * 21.95, z_in_deck), 6, (0, s, 0))
    # Outdoor pool thickened underside slab box (z = 26.15 .. 26.953)
    for i in range(len(out_outer)):
        j = (i + 1) % len(out_outer)
        o0, o1 = out_outer[i], out_outer[j]
        ex, ey = o1[0] - o0[0], o1[1] - o0[1]
        nx_e, ny_e = ey, -ex
        if nx_e * (0.5 * (o0[0] + o1[0]) - 10.5) + ny_e * (0.5 * (o0[1] + o1[1]) - 20.5) < 0:
            nx_e, ny_e = -nx_e, -ny_e
        add_quad((o0[0], o0[1], z_out_soffit), (o1[0], o1[1], z_out_soffit),
                 (o1[0], o1[1], z_in_deck), (o0[0], o0[1], z_in_deck), 6, (nx_e, ny_e, 0))
        add_tri((10.5, 20.5, z_out_soffit), (o0[0], o0[1], z_out_soffit),
                (o1[0], o1[1], z_out_soffit), 6, (0, 0, -1))
    # Indoor pool thickened soffit box enclosing recessed basin (z = 25.35 .. 26.953)
    for i in range(4):
        j = (i + 1) % 4
        o0, o1 = in_outer[i], in_outer[j]
        ex, ey = o1[0] - o0[0], o1[1] - o0[1]
        nx_e, ny_e = ey, -ex
        if nx_e * (0.5 * (o0[0] + o1[0]) - 10.5) + ny_e * (0.5 * (o0[1] + o1[1]) + 17.825) < 0:
            nx_e, ny_e = -nx_e, -ny_e
        add_quad((o0[0], o0[1], z_in_soffit), (o1[0], o1[1], z_in_soffit),
                 (o1[0], o1[1], z_in_deck), (o0[0], o0[1], z_in_deck), 6, (nx_e, ny_e, 0))
    add_quad((in_rx0, in_ry0, z_in_soffit), (in_rx1, in_ry0, z_in_soffit),
             (in_rx1, in_ry1, z_in_soffit), (in_rx0, in_ry1, z_in_soffit), 6, (0, 0, -1))

    T_all = [T[keep_base]] + [p[0] for p in c_parts] + [np.array(new_t, dtype=T.dtype)]
    UV_all = [UV[keep_base]] + [p[1] for p in c_parts] + [np.array(new_uv, dtype=UV.dtype)]
    M_all = [M[keep_base]] + [p[2] for p in c_parts] + [np.array(new_m, dtype=M.dtype)]
    print(f"[ship] midship pools recessed: outdoor water z={z_out_water:.2f} (deck {z_out_deck:.2f}, "
          f"slab {z_out_deck - z_out_soffit:.2f} m), indoor water z={z_in_water:.2f} "
          f"(deck {z_in_deck:.2f}, slab {z_in_deck - z_in_soffit:.2f} m); "
          f"{int((drop_out | drop_out_cap | drop_in).sum())} raised tris replaced by {len(new_t)} tris")
    return np.concatenate(T_all), np.concatenate(UV_all), np.concatenate(M_all)


def _trim_top_glass_houses(T, UV, M):
    """Shorten both top-deck glass houses by half (keeping the bay adjacent
    to each core shaft) and slide each outer white end cap inward to close it.
    """
    zmin = T[:, :, 2].min(1)
    zmax = T[:, :, 2].max(1)
    xmin = T[:, :, 0].min(1)
    xmax = T[:, :, 0].max(1)
    ay = np.abs(T[:, :, 1] - SHIP_CENTER[1]).max(1)
    top_gh = (zmin >= 40.90) & (zmax <= 45.50) & (zmax > 41.00) & (ay <= 10.2)
    removed = 0
    for sx0, sx1, dx0, dx1, shift_x in TOP_GLASS_TRIM:
        xa = sx0 + SHIP_CENTER[0]
        xb = sx1 + SHIP_CENTER[0]
        da = dx0 + SHIP_CENTER[0]
        db = dx1 + SHIP_CENTER[0]
        sel = top_gh & (xmin >= xa) & (xmax <= xb)
        if not sel.any():
            continue
        T_rest, UV_rest, M_rest = T[~sel], UV[~sel], M[~sel]
        Tl, UVl, Ml = _clip_tris_x(T[sel], UV[sel], M[sel], da, True)
        Tr, UVr, Mr = _clip_tris_x(T[sel], UV[sel], M[sel], db, False)
        if shift_x > 0 and len(Tl):
            Tl = Tl.copy()
            Tl[:, :, 0] += shift_x
        elif shift_x < 0 and len(Tr):
            Tr = Tr.copy()
            Tr[:, :, 0] += shift_x
        removed += int(sel.sum()) - len(Tl) - len(Tr)
        T = np.concatenate([T_rest, Tl, Tr])
        UV = np.concatenate([UV_rest, UVl, UVr])
        M = np.concatenate([M_rest, Ml, Mr])
        zmin = T[:, :, 2].min(1)
        zmax = T[:, :, 2].max(1)
        xmin = T[:, :, 0].min(1)
        xmax = T[:, :, 0].max(1)
        ay = np.abs(T[:, :, 1] - SHIP_CENTER[1]).max(1)
        top_gh = (zmin >= 40.90) & (zmax <= 45.50) & (zmax > 41.00) & (ay <= 10.2)
    print(f"[ship] top glass houses trimmed to 20x20 m: {removed} net tris removed")
    return T, UV, M


def _shorten_bow(T, UV, M):
    """Pull the forward bow stem vertices (centered x < -170 m) aft by
    BOW_SHORTEN metres, keeping all adjoining hull/foredeck faces watertight.
    """
    if BOW_SHORTEN == 0.0:
        return T, UV, M
    T = T.copy()
    stem_x = SHIP_CENTER[0] - 170.0
    mask = T[:, :, 0] < stem_x
    T[mask, 0] += BOW_SHORTEN
    print(f"[ship] bow shortened by {BOW_SHORTEN:.1f} m ({int(mask.sum())} stem verts shifted)")
    return T, UV, M


def _bow_u_vals():
    return [(k / BOW_STATIONS) ** 1.15 for k in range(BOW_STATIONS + 1)]


def _bow_x_stem(s: float) -> float:
    return BOW_STEM_WL_X + (BOW_STEM_TOP_X - BOW_STEM_WL_X) * (s ** 1.25)


def _bow_x_shoulder(s: float) -> float:
    return BOW_FLARE_BOT_X + (BOW_FLARE_TOP_X - BOW_FLARE_BOT_X) * s


def _bow_point(u: float, s: float, beam_y: float = BOW_OUTER_BEAM_Y):
    """Centered (x, half_beam, z) on the smooth flared naval bow surface."""
    xs = _bow_x_stem(s)
    xe = _bow_x_shoulder(s)
    x = xs + (xe - xs) * u
    p = 1.15 - 0.43 * (s ** 0.85)
    y = beam_y * (math.sin(0.5 * math.pi * u) ** p)
    z = BOW_FLARE_BOT_Z + (BOW_FLARE_TOP_Z - BOW_FLARE_BOT_Z) * s
    return (x, y, z)


def _soften_bow_flare(T, UV, M):
    """Drop the 4-plane blocky SKP bow (x < -78.5, z <= 14.95), replace the
    triangular foredeck with the matching curved foredeck, clip hull side
    plates & interior walls cleanly inside the smooth curved bow envelope,
    and remove intersecting bow hull windows.  The smooth welded curved bow
    skin itself is added in _add_curved_bow() using Hull_Purple."""
    cx, cy = SHIP_CENTER
    dz = BOW_FLARE_TOP_Z - BOW_FLARE_BOT_Z
    dx_crease = BOW_FLARE_BOT_X - BOW_FLARE_TOP_X  # +50.0 m over 15.0 m

    def x_crease(z):
        return cx + BOW_FLARE_TOP_X + (dx_crease / dz) * (BOW_FLARE_TOP_Z - z)

    zmin = T[:, :, 2].min(1)
    zmax = T[:, :, 2].max(1)
    xmin = T[:, :, 0].min(1)
    ay_min = np.abs(T[:, :, 1] - cy).min(1)
    n = np.cross(T[:, 1] - T[:, 0], T[:, 2] - T[:, 0])
    ln = np.linalg.norm(n, axis=1) + 1e-12
    nu = n / ln[:, None]

    # 1) Drop old blocky bow cheeks/flare (Hull_Purple / Hull_White not on |y|=22),
    #    old interior diagonal bow bulkheads (x < -127.5, below z=14.95),
    #    old triangular foredeck (z=14.95, x<-129), and old flat waterline bottom
    #    caps (z<=0.05; closed below by the new 8.7 m underwater hull).
    is_flat_side = (np.abs(nu[:, 1]) > 0.98) & (ay_min > 21.5)
    old_bow_skin = np.isin(M, (0, 26)) & (zmax <= 15.05) & (xmin < cx - 106.0) & ~is_flat_side
    old_bow_bulkhead = np.isin(M, (0, 6)) & (zmax <= 15.05) & (zmin < 14.85) & (xmin < cx - 127.5)
    old_foredeck = (M == 6) & (zmin >= 14.85) & (zmax <= 15.05) & (xmin < cx - 129.0)
    old_bottom = zmax <= 0.05

    # 2) Drop whole hull windows (Glass_Canopy / Glass_Canopy_Back) that fall
    #    forward of or within 1.5 m of the gentle shoulder crease.
    drop_win = np.zeros(len(T), bool)
    win_idx = np.where(np.isin(M, HULL_WINDOW_MATS) & (zmax <= 15.05) & (xmin < cx + BOW_FLARE_BOT_X + 2.0))[0]
    if len(win_idx):
        G = T[win_idx]
        key = np.round(G.reshape(-1, 3), 3)
        _, inv = np.unique(key, axis=0, return_inverse=True)
        inv = inv.reshape(-1, 3)
        par = list(range(inv.max() + 1))

        def _find(i):
            while par[i] != i:
                par[i] = par[par[i]]
                i = par[i]
            return i

        for t in inv:
            r = _find(t[0])
            for v in t[1:]:
                par[_find(v)] = r
        roots = np.array([_find(t[0]) for t in inv])
        n_dropped_wins = 0
        for r in np.unique(roots):
            k = roots == r
            P = G[k].reshape(-1, 3)
            if P[:, 0].min() < x_crease(float(P[:, 2].min())) + 1.5:
                drop_win[win_idx[k]] = True
                n_dropped_wins += 1
    else:
        n_dropped_wins = 0

    # 3) Clip hull side plates at x >= x_crease(z) and clip interior walls/floors
    #    cleanly inside the curved bow envelope (inset 0.25 m across 5 chords).
    drop_mask = old_bow_skin | old_bow_bulkhead | old_foredeck | old_bottom | drop_win
    to_clip = ~drop_mask & (zmax <= 15.05) & (xmin < cx + BOW_FLARE_BOT_X + 0.5) & ~np.isin(M, HULL_WINDOW_MATS)
    T_keep = T[~(drop_mask | to_clip)]
    UV_keep = UV[~(drop_mask | to_clip)]
    M_keep = M[~(drop_mask | to_clip)]

    Tc, UVc, Mc = T[to_clip], UV[to_clip], M[to_clip]
    ay_c = np.abs(Tc[:, :, 1] - cy).min(1)
    is_outer_side = (Mc == 26) & (ay_c > 21.5)
    To, UVo, Mo = Tc[is_outer_side], UVc[is_outer_side], Mc[is_outer_side]
    Ti, UVi, Mi = Tc[~is_outer_side], UVc[~is_outer_side], Mc[~is_outer_side]

    To, UVo, Mo = _clip_tris_plane(To, UVo, Mo, lambda p: x_crease(p[:, 2]) - p[:, 0])

    chord_planes = []
    for ua, ub in ((0.0, 0.20), (0.20, 0.40), (0.40, 0.60), (0.60, 0.80), (0.80, 1.0)):
        p0 = np.array(_bow_point(ua, 0.0, BOW_FLARE_BEAM_Y))
        p1 = np.array(_bow_point(ub, 0.0, BOW_FLARE_BEAM_Y))
        p2 = np.array(_bow_point(ub, 1.0, BOW_FLARE_BEAM_Y))
        pn = np.cross(p1 - p0, p2 - p0)
        if pn[1] < 0:
            pn = -pn
        pn /= np.linalg.norm(pn)
        d0 = float(pn @ p0) - 0.25
        chord_planes.append((pn, d0))

    for pn, d0 in chord_planes:
        for s in (-1.0, 1.0):
            ns = np.array((pn[0], s * pn[1], pn[2]))
            Ti, UVi, Mi = _clip_tris_plane(
                Ti, UVi, Mi,
                lambda p, ns=ns, d0=d0: (p[:, 0] - cx) * ns[0] + (p[:, 1] - cy) * ns[1] + p[:, 2] * ns[2] - d0,
            )
    Tc = np.concatenate([To, Ti])
    UVc = np.concatenate([UVo, UVi])
    Mc = np.concatenate([Mo, Mi])

    # 4) Replace triangular foredeck with exact curved forecastle deck at z = 14.95
    u_vals = _bow_u_vals()
    top_row = [_bow_point(u, 1.0, BOW_OUTER_BEAM_Y) for u in u_vals]
    new_t, new_uv, new_m = [], [], []
    for iu in range(len(u_vals) - 1):
        p0, p1 = top_row[iu], top_row[iu + 1]
        aL = np.array((cx + p0[0], cy + p0[1], BOW_FLARE_TOP_Z))
        bL = np.array((cx + p1[0], cy + p1[1], BOW_FLARE_TOP_Z))
        bR = np.array((cx + p1[0], cy - p1[1], BOW_FLARE_TOP_Z))
        aR = np.array((cx + p0[0], cy - p0[1], BOW_FLARE_TOP_Z))
        if iu == 0:
            new_t.append([aL, bR, bL])
            new_uv.append(np.zeros((3, 2)))
            new_m.append(6)
        else:
            new_t.extend([[aL, aR, bR], [aL, bR, bL]])
            new_uv.extend([np.zeros((3, 2)), np.zeros((3, 2))])
            new_m.extend([6, 6])

    T = np.concatenate([T_keep, Tc, np.array(new_t, dtype=T.dtype)])
    UV = np.concatenate([UV_keep, UVc, np.array(new_uv, dtype=UV.dtype)])
    M = np.concatenate([M_keep, Mc, np.array(new_m, dtype=M.dtype)])
    print(f"[ship] curved bow prep: {len(new_t)} foredeck tris, "
          f"{n_dropped_wins} bow hull windows removed, {int(to_clip.sum())} -> {len(Tc)} tris clipped")
    return T, UV, M


def _add_curved_bow(coll, root):
    """Add the smooth-shaded welded multi-station curved purple bow skin
    (10x5 quads per side) meeting Hull_Purple / Hull_Cabin_Plate_Purple at
    |y| = 22.03 m C1-tangently with zero step or diagonal faceting."""
    dz = BOW_FLARE_TOP_Z - BOW_FLARE_BOT_Z
    u_vals = _bow_u_vals()
    s_vals = [(z - BOW_FLARE_BOT_Z) / dz for z in BOW_Z_LEVELS]
    grid = [[_bow_point(u, s, BOW_OUTER_BEAM_Y) for u in u_vals] for s in s_vals]

    verts, faces = [], []
    # Separate port and starboard vertex grids so the sharp stem crease (u=0)
    # stays crisp while each curved cheek smooth-shades seamlessly.
    for sgn in (1.0, -1.0):
        idx = []
        for iz in range(len(s_vals)):
            row = []
            for iu in range(len(u_vals)):
                x, y, z = grid[iz][iu]
                row.append(len(verts))
                verts.append((float(x), float(sgn * y), float(z)))
            idx.append(row)
        for iz in range(len(s_vals) - 1):
            for iu in range(len(u_vals) - 1):
                i00, i10 = idx[iz][iu], idx[iz][iu + 1]
                i11, i01 = idx[iz + 1][iu + 1], idx[iz + 1][iu]
                v0, v1, v2 = np.array(verts[i00]), np.array(verts[i10]), np.array(verts[i11])
                want = np.array((-0.35, sgn * 0.90, -0.25))
                if float(np.cross(v1 - v0, v2 - v0) @ want) < 0:
                    faces.append((i00, i01, i11, i10))
                else:
                    faces.append((i00, i10, i11, i01))

    ob = _add_object(coll, root, "Hull_Bow", verts, faces, bpy.data.materials["Hull_Purple"])
    for p in ob.data.polygons:
        p.use_smooth = True
    print(f"[ship] smooth curved bow: {len(faces)} quads ({BOW_STATIONS}x{len(s_vals)-1} per side, "
          f"raked stem x={BOW_STEM_WL_X:.1f}..{BOW_STEM_TOP_X:.1f})")


def _add_bow_anchors(coll, root):
    """Add symmetric port/starboard Icon-of-the-Seas-style rectangular bow
    anchor pockets (dark recessed-look cutouts with a stylized dark-steel
    stockless anchor nestled inside) near the waterline on Hull_Bow."""
    dz = BOW_FLARE_TOP_Z - BOW_FLARE_BOT_Z

    def bow_surf(x, z, sgn, off):
        s = (z - BOW_FLARE_BOT_Z) / dz
        xs, xe = _bow_x_stem(s), _bow_x_shoulder(s)
        u = (x - xs) / (xe - xs)
        p0 = _bow_point(u, s, BOW_OUTER_BEAM_Y)
        pu = _bow_point(u + 1e-3, s, BOW_OUTER_BEAM_Y)
        ps = _bow_point(u, s + 1e-3, BOW_OUTER_BEAM_Y)
        v0 = np.array((p0[0], sgn * p0[1], p0[2]))
        du = np.array((pu[0], sgn * pu[1], pu[2])) - v0
        ds = np.array((ps[0], sgn * ps[1], ps[2])) - v0
        n = np.cross(du, ds)
        n /= np.linalg.norm(n) + 1e-12
        if float(n @ np.array((-0.35, sgn * 0.90, 0.0))) < 0:
            n = -n
        return tuple(float(c) for c in (v0 + off * n))

    def add_patch(verts, faces, x0, x1, z0, z1, sgn, off_in, off_out):
        b = len(verts)
        corners = ((x0, z0), (x1, z0), (x1, z1), (x0, z1))
        for off in (off_in, off_out):
            for cx, cz in corners:
                verts.append(bow_surf(cx, cz, sgn, off))
        # Ensure outward winding on front face (b+4..b+7)
        v4, v5, v6 = np.array(verts[b + 4]), np.array(verts[b + 5]), np.array(verts[b + 6])
        want = np.array((-0.35, sgn * 0.90, 0.0))
        if float(np.cross(v5 - v4, v6 - v4) @ want) > 0:
            faces += [(b + 4, b + 5, b + 6, b + 7), (b, b + 3, b + 2, b + 1),
                      (b, b + 1, b + 5, b + 4), (b + 1, b + 2, b + 6, b + 5),
                      (b + 2, b + 3, b + 7, b + 6), (b + 3, b, b + 4, b + 7)]
        else:
            faces += [(b + 4, b + 7, b + 6, b + 5), (b, b + 1, b + 2, b + 3),
                      (b, b + 4, b + 5, b + 1), (b + 1, b + 5, b + 6, b + 2),
                      (b + 2, b + 6, b + 7, b + 3), (b + 3, b + 7, b + 4, b)]

    pocket_mat = bpy.data.materials.new("Bow_Anchor_Pocket")
    pocket_mat.use_nodes = True
    pb = pocket_mat.node_tree.nodes["Principled BSDF"]
    pb.inputs["Base Color"].default_value = (0.012, 0.014, 0.018, 1.0)
    pb.inputs["Roughness"].default_value = 0.88
    pb.inputs["Specular IOR Level"].default_value = 0.15

    anchor_mat = bpy.data.materials.new("Bow_Anchor_Steel")
    anchor_mat.use_nodes = True
    ab = anchor_mat.node_tree.nodes["Principled BSDF"]
    ab.inputs["Base Color"].default_value = (0.11, 0.12, 0.14, 1.0)
    ab.inputs["Metallic"].default_value = 0.72
    ab.inputs["Roughness"].default_value = 0.34

    pv, pf, av, af = [], [], [], []
    for sgn in (1.0, -1.0):
        # Dark rectangular recessed anchor pocket directly below the bridge, close to waterline
        add_patch(pv, pf, -137.2, -134.2, 0.6, 4.0, sgn, -0.04, 0.06)
        # Stylized stockless anchor crown/flukes + upper shank nestled in the pocket
        add_patch(av, af, -136.75, -134.65, 0.95, 2.25, sgn, 0.04, 0.16)
        add_patch(av, af, -135.95, -135.45, 2.20, 3.45, sgn, 0.04, 0.14)

    for name, v, f, mat in (("Bow_Anchor_Pockets", pv, pf, pocket_mat),
                            ("Bow_Anchors", av, af, anchor_mat)):
        ob = _add_object(coll, root, name, v, f, mat)
        for p in ob.data.polygons:
            p.use_smooth = False
    print("[ship] bow anchor pockets: port & starboard recessed pockets + anchors at x=[-137.2,-134.2], z=[0.6,4.0]")


def _add_underwater_hull(coll, root):
    """Build the 8.7 m red antifouling underwater hull (z = -0.05 down to
    -8.75 m) seamlessly matching the curved bow waterline, parallel midbody,
    and sloped stern waterline, with rounded bilges, stern cut-up, flat keel
    bottom, and a sleek naval bulbous bow."""
    mat = bpy.data.materials.new("Hull_Antifouling_Red")
    mat.use_nodes = True
    b = mat.node_tree.nodes["Principled BSDF"]
    b.inputs["Base Color"].default_value = (0.36, 0.045, 0.038, 1.0)
    b.inputs["Metallic"].default_value = 0.05
    b.inputs["Roughness"].default_value = 0.34
    b.inputs["Coat Weight"].default_value = 0.15
    b.inputs["Coat Roughness"].default_value = 0.18

    z_wl = BOW_FLARE_BOT_Z  # -0.05 m
    z_keel_max = HULL_KEEL_Z  # -8.75 m

    # Build longitudinal stations: (x_wl, y_wl, x_keel, y_keel, z_keel)
    stations = []
    # 1) Bow stations (exact match to _bow_point(u, 0.0) waterline, vertical axe bow)
    for u in _bow_u_vals():
        xw, yw, _ = _bow_point(u, 0.0, BOW_OUTER_BEAM_Y)
        # Vertical axe stem down through upper/mid draft, curving smoothly into
        # the flat keel at the bottom forefoot (x = -157.5 at z = -8.75).
        xk = max(xw, -157.5 + (xw - BOW_STEM_WL_X) * 0.85)
        s_w = u * u * (3.0 - 2.0 * u)
        yk = max(0.0, yw - 3.8) * s_w
        stations.append((xw, yw, xk, yk, z_keel_max))

    # 2) Parallel midbody (full beam 22.03 m, flat keel 18.2 m at z = -8.75 m)
    for xm in (0.0, 115.0):
        stations.append((xm, BOW_OUTER_BEAM_Y, xm, 18.2, z_keel_max))

    # 3) Stern cut-up / skeg run (x = 115.0 -> 160.87)
    x_st_c0 = STERN_SLOPE_X0 + STERN_SLOPE_DX_DZ * (STERN_SLOPE_Z0 - z_wl)  # 165.37
    x_st_side = x_st_c0 - STERN_CHAMFER_DX                                   # 160.87
    n_stern = 6
    for k in range(1, n_stern + 1):
        v = k / n_stern
        xw = 115.0 + v * (x_st_side - 115.0)
        zk = z_keel_max + (z_wl - 1.40 - z_keel_max) * (v ** 1.45)
        yk = 18.2 - 5.2 * (v ** 1.2)
        stations.append((xw, BOW_OUTER_BEAM_Y, xw, yk, zk))

    # 4) Stern chamfer waterline closure to transom tip (165.37, +-14.67 -> 0)
    stations.append((x_st_c0, STERN_CHAMFER_Y0, x_st_c0 - 0.8, 10.5, z_wl - 0.45))
    stations.append((x_st_c0, 0.0, x_st_c0, 0.0, z_wl))

    # Cross-section bilge curve from waterline (0) down to keel chine (5)
    bilge = (
        (0.00, 1.000),
        (0.32, 1.000),
        (0.60, 0.960),
        (0.80, 0.810),
        (0.94, 0.520),
        (1.00, 0.000),
    )
    n_st = len(stations)
    n_r = len(bilge)

    verts, faces = [], []
    grid_idx = {1: [], -1: []}
    for sgn in (1, -1):
        for xw, yw, xk, yk, zk in stations:
            col = []
            for tz, ty in bilge:
                z = z_wl + tz * (zk - z_wl)
                x = xw + (tz ** 3.2) * (xk - xw)
                y = sgn * (yk + ty * (yw - yk))
                col.append(len(verts))
                verts.append((float(x), float(y), float(z)))
            grid_idx[sgn].append(col)

    def add_quad_idx(i0, i1, i2, i3, want_n):
        v0, v1, v2 = np.array(verts[i0]), np.array(verts[i1]), np.array(verts[i2])
        if float(np.cross(v1 - v0, v2 - v0) @ np.array(want_n)) < 0:
            faces.append((i0, i3, i2, i1))
        else:
            faces.append((i0, i1, i2, i3))

    for sgn in (1, -1):
        g = grid_idx[sgn]
        for i in range(n_st - 1):
            for r in range(n_r - 1):
                i00, i10 = g[i][r], g[i + 1][r]
                i11, i01 = g[i + 1][r + 1], g[i][r + 1]
                add_quad_idx(i00, i10, i11, i01, (0.0, sgn * 0.9, -0.3))

    gp, gs = grid_idx[1], grid_idx[-1]
    for i in range(n_st - 1):
        p0, p1 = gp[i][-1], gp[i + 1][-1]
        s0, s1 = gs[i][-1], gs[i + 1][-1]
        add_quad_idx(p0, p1, s1, s0, (0.0, 0.0, -1.0))

    ob = _add_object(coll, root, "Hull_Underwater", verts, faces, mat)
    for p in ob.data.polygons:
        p.use_smooth = abs(p.normal[2]) < 0.95
    print(f"[ship] underwater red hull (axe bow): draft {HULL_DRAFT:.1f} m "
          f"(keel z={z_keel_max:.2f} m), {len(faces)} faces")


def _clip_tris_plane(T, UV, M, dist_fn):
    """Clip triangles to the half-space dist_fn(pts) <= 0."""
    if len(T) == 0:
        return T, UV, M
    d = dist_fn(T.reshape(-1, 3)).reshape(-1, 3)
    all_in = (d <= 1e-6).all(1)
    all_out = (d > 1e-6).all(1)
    cross = ~all_in & ~all_out
    out_T, out_UV, out_M = [T[all_in]], [UV[all_in]], [M[all_in]]
    if cross.any():
        st, suv, sm = [], [], []
        for tri, uv, mat, di in zip(T[cross], UV[cross], M[cross], d[cross]):
            poly_v, poly_u = [], []
            for j in range(3):
                k = (j + 1) % 3
                dj, dk = float(di[j]), float(di[k])
                if dj <= 1e-6:
                    poly_v.append(tri[j])
                    poly_u.append(uv[j])
                if (dj <= 1e-6) != (dk <= 1e-6):
                    f = dj / (dj - dk)
                    poly_v.append(tri[j] + f * (tri[k] - tri[j]))
                    poly_u.append(uv[j] + f * (uv[k] - uv[j]))
            for j in range(1, len(poly_v) - 1):
                st.append([poly_v[0], poly_v[j], poly_v[j + 1]])
                suv.append([poly_u[0], poly_u[j], poly_u[j + 1]])
                sm.append(mat)
        if st:
            st_arr = np.array(st, dtype=T.dtype)
            area = 0.5 * np.linalg.norm(
                np.cross(st_arr[:, 1] - st_arr[:, 0], st_arr[:, 2] - st_arr[:, 0]), axis=1
            )
            ok = area > 1e-4
            if ok.any():
                out_T.append(st_arr[ok])
                out_UV.append(np.array(suv, dtype=UV.dtype)[ok])
                out_M.append(np.array(sm, dtype=M.dtype)[ok])
    return np.concatenate(out_T), np.concatenate(out_UV), np.concatenate(out_M)


def _align_stern_hull(T, UV, M):
    """Build the lower stern hull (z = -0.05..17.95 m) as a completely
    vertical beveled prism extending straight up from the waterline
    ((159.64, +-22.0) -> (165.37, +-13.82)), creating a crisp stepped open
    stern terrace deck at z = 17.95 m below the z = 22.45 m pool deck."""
    cx, cy = SHIP_CENTER
    y0, y2 = STERN_CHAMFER_Y0, STERN_CHAMFER_Y1
    k_ch = STERN_CHAMFER_DX / (y2 - y0)  # 0.70 bevel
    z_bot, z_top, z_rail_top = -0.05, 17.95, 19.45
    x_end = cx + STERN_SLOPE_X0 + STERN_SLOPE_DX_DZ * (STERN_SLOPE_Z0 - z_bot)  # cx + 165.37
    x_side = x_end - STERN_CHAMFER_DX                                           # cx + 159.64
    x_join = cx + 157.50
    x_blk = cx + STERN_PRISM_X1                                                 # cx + 149.00

    zmax = T[:, :, 2].max(1)
    zmin = T[:, :, 2].min(1)
    xmin = T[:, :, 0].min(1)
    xmax = T[:, :, 0].max(1)
    n = np.cross(T[:, 1] - T[:, 0], T[:, 2] - T[:, 0])
    ln = np.linalg.norm(n, axis=1) + 1e-12
    nu = n / ln[:, None]

    lower = (zmax <= 18.05) & (xmax > cx + 140.0)
    # Keep the z=17.95 underside of the overhanging porthole storey intact
    prom_soffit = (M == 6) & (zmin >= 17.85) & (zmax <= 18.05) & (xmax <= cx + 149.2)
    # Drop old stern transom/chamfer faces and old z=17.95 aft terrace caps
    stern_face = lower & (xmin >= cx + 157.5) & (np.abs(nu[:, 1]) < 0.9) & (np.abs(nu[:, 2]) < 0.9)
    old_cap = lower & (zmin >= 17.85) & (xmax > cx + 149.2)
    # Classify remaining lower-hull tris to clip: side plates vs horizontal decks
    to_clip = lower & ~stern_face & ~old_cap & ~prom_soffit
    is_side = to_clip & (np.abs(nu[:, 1]) > 0.9)
    is_horiz = to_clip & ~is_side

    T_keep = T[~(stern_face | old_cap | to_clip)]
    UV_keep = UV[~(stern_face | old_cap | to_clip)]
    M_keep = M[~(stern_face | old_cap | to_clip)]

    # 1) Clip hull side plates (|y| = 22) cleanly at x <= x_join; vertical
    #    Hull_Purple quads below extend them seamlessly to x_side on every storey.
    Ts, UVs, Ms = _clip_tris_plane(T[is_side], UV[is_side], M[is_side],
                                   lambda p: p[:, 0] - x_join)

    # 2) Clip interior horizontal slabs to the vertical beveled stern prism
    Th, UVh, Mh = T[is_horiz], UV[is_horiz], M[is_horiz]
    for fn in (
        lambda p: p[:, 0] - x_end,
        lambda p: p[:, 0] + k_ch * ((p[:, 1] - cy) - y0) - x_end,
        lambda p: p[:, 0] + k_ch * (-(p[:, 1] - cy) - y0) - x_end,
    ):
        Th, UVh, Mh = _clip_tris_plane(Th, UVh, Mh, fn)

    # 3) Build watertight vertical beveled stern + stepped z=17.95 terrace + railing
    new_t, new_uv, new_m = [], [], []

    def add_quad(a, b, c, d, mat, want_n):
        va, vb, vc, vd = (np.array(p, dtype=np.float64) for p in (a, b, c, d))
        if float(np.cross(vb - va, vc - va) @ np.array(want_n)) < 0:
            vb, vd = vd, vb
        new_t.append([va, vb, vc])
        new_t.append([va, vc, vd])
        new_uv.extend([np.zeros((3, 2)), np.zeros((3, 2))])
        new_m.extend([mat, mat])

    # Side hull extension from x_join to x_side on |y| = 22 (split per storey so
    # _open_hull_windows picks up the exact rectangular outline on each level)
    for s in (-1, 1):
        for za, zb in ((z_bot, 5.95), (5.95, 8.95), (8.95, 11.95),
                       (11.95, 14.95), (14.95, z_top)):
            add_quad((x_join, cy + s * y2, za), (x_side, cy + s * y2, za),
                     (x_side, cy + s * y2, zb), (x_join, cy + s * y2, zb), 26, (0, s, 0))
    # Completely vertical beveled stern transom (z_bot .. z_top)
    add_quad((x_end, cy - y0, z_bot), (x_end, cy + y0, z_bot),
             (x_end, cy + y0, z_top), (x_end, cy - y0, z_top), 26, (1, 0, 0))
    for s in (-1, 1):
        add_quad((x_side, cy + s * y2, z_bot), (x_end, cy + s * y0, z_bot),
                 (x_end, cy + s * y0, z_top), (x_side, cy + s * y2, z_top), 26, (1, s, 0))
    # Stepped open aft terrace deck at z = 17.95 (Deck_Wood, mat 13)
    add_quad((x_blk, cy - y2, z_top), (x_side, cy - y2, z_top),
             (x_side, cy + y2, z_top), (x_blk, cy + y2, z_top), 13, (0, 0, 1))
    add_quad((x_side, cy - y2, z_top), (x_end, cy - y0, z_top),
             (x_end, cy + y0, z_top), (x_side, cy + y2, z_top), 13, (0, 0, 1))
    # Matching superyacht railing around the stepped stern terrace (mat 16 -> _extract_railings)
    rail_pts = [(x_blk, cy - y2), (x_side, cy - y2), (x_end, cy - y0),
                (x_end, cy + y0), (x_side, cy + y2), (x_blk, cy + y2)]
    for pa, pb in zip(rail_pts, rail_pts[1:]):
        dx, dy = pb[0] - pa[0], pb[1] - pa[1]
        add_quad((pa[0], pa[1], z_top), (pb[0], pb[1], z_top),
                 (pb[0], pb[1], z_rail_top), (pa[0], pa[1], z_rail_top), 16, (dy, -dx, 0.0))

    T_new = np.array(new_t, dtype=T.dtype)
    UV_new = np.array(new_uv, dtype=UV.dtype)
    M_new = np.array(new_m, dtype=M.dtype)

    T = np.concatenate([T_keep, Ts, Th, T_new])
    UV = np.concatenate([UV_keep, UVs, UVh, UV_new])
    M = np.concatenate([M_keep, Ms, Mh, M_new])
    print(f"[ship] vertical beveled stern hull: {len(T_new)} tris, "
          f"x_side={x_side - cx:.2f} m -> x_end={x_end - cx:.2f} m (z={z_bot:.2f}..{z_top:.2f} m)")
    return T, UV, M


def _reshape_stern_deck_and_pool(T, UV, M):
    """Widen the stern z=22.45 promenade deck to match the bow's blunt bevel
    ((142, +-32) -> (154.73, +-13.82), 27.64 m wide, zero overhang past x=154.73)
    and replace the rectangular stern pool with an inward-curving bow-shaped
    circular-segment (1/4-diameter sagitta, 120-deg arc) infinity pool nestled
    flush inside the stern deck edge.
    """
    cx, cy = SHIP_CENTER
    z_deck = 22.4529
    z_rail_top = 23.9529
    z_deck_bot = 22.0529
    z_pool_bot = 21.1529
    z_water = 22.38
    z_rim = 22.48

    x_blk = STERN_PRISM_X1      # 149.00
    x_end = STERN_PRISM_X0      # 154.73
    y_end = STERN_PRISM_Y0      # 13.82
    x_aft = STERN_POOL_AFT_X    # 154.25
    r_rim = STERN_POOL_R_RIM    # 10.35 (sagitta = r_rim / 2 = 5.175 m = 1/4 diameter)
    r_wat = STERN_POOL_R_WATER  # 9.85
    # Circle center sits aft of the straight chord so the arc curves INWARD
    # toward the ship (apex at x_c - r_rim = 149.075 > 149.00).
    x_c = x_aft + 0.5 * r_rim
    half_ang_rim = math.acos((x_c - x_aft) / r_rim)  # pi / 3 (60 deg)
    half_ang_wat = math.acos((x_c - x_aft) / r_wat)
    y_rim = r_rim * math.sin(half_ang_rim)           # ~8.96 m
    y_wat = r_wat * math.sin(half_ang_wat)           # ~8.38 m

    xmin = T[:, :, 0].min(1)
    xmax = T[:, :, 0].max(1)
    zmin = T[:, :, 2].min(1)
    zmax = T[:, :, 2].max(1)

    old_deck_over = np.isin(M, (0, 13)) & (xmin >= cx + x_blk - 0.05) & (zmin >= 20.85) & (zmax <= 22.60)
    old_pool = (M == 25) & (xmin >= cx + x_blk - 0.1) & (zmax <= 23.0)
    old_rail = (M == 16) & (xmax > cx + 142.1) & (zmin >= 22.30) & (zmax <= 24.10)
    keep = ~(old_deck_over | old_pool | old_rail)

    new_t, new_uv, new_m = [], [], []

    def add_tri(a, b, c, mat, want_n):
        va = np.array((cx + a[0], cy + a[1], a[2]), dtype=np.float64)
        vb = np.array((cx + b[0], cy + b[1], b[2]), dtype=np.float64)
        vc = np.array((cx + c[0], cy + c[1], c[2]), dtype=np.float64)
        if float(np.cross(vb - va, vc - va) @ np.array(want_n)) < 0:
            vb, vc = vc, vb
        new_t.append([va, vb, vc])
        new_uv.append(np.zeros((3, 2)))
        new_m.append(mat)

    def add_quad(a, b, c, d, mat, want_n):
        add_tri(a, b, c, mat, want_n)
        add_tri(a, c, d, mat, want_n)

    # 1) Broad wooden stern deck wings (|y| from y_rim to 13.82/22.00)
    for s in (-1.0, 1.0):
        add_quad((x_blk, s * y_rim, z_deck), (x_end, s * y_rim, z_deck),
                 (x_end, s * y_end, z_deck), (x_blk, s * 22.0, z_deck), 13, (0, 0, 1))
        # Outer chamfer white fascia
        add_quad((x_blk, s * 22.0, z_deck_bot), (x_end, s * y_end, z_deck_bot),
                 (x_end, s * y_end, z_deck), (x_blk, s * 22.0, z_deck), 6, (1, s, 0))
    # Full flat white underside and straight stern edge fascia at x = x_end
    add_quad((x_blk, -22.0, z_deck_bot), (x_end, -y_end, z_deck_bot),
             (x_end, y_end, z_deck_bot), (x_blk, 22.0, z_deck_bot), 6, (0, 0, -1))
    add_quad((x_end, -y_end, z_deck_bot), (x_end, y_end, z_deck_bot),
             (x_end, y_end, z_deck), (x_end, -y_end, z_deck), 6, (1, 0, 0))

    # 2) Inward-curving bow-shaped circular-segment pool (arc faces bow, chord along stern)
    angs_rim = [math.pi - half_ang_rim + 2.0 * half_ang_rim * k / STERN_POOL_SEGS
                for k in range(STERN_POOL_SEGS + 1)]
    angs_wat = [math.pi - half_ang_wat + 2.0 * half_ang_wat * k / STERN_POOL_SEGS
                for k in range(STERN_POOL_SEGS + 1)]
    arc_rim = [(x_c + r_rim * math.cos(a), r_rim * math.sin(a)) for a in angs_rim]
    arc_wat = [(x_c + r_wat * math.cos(a), r_wat * math.sin(a)) for a in angs_wat]

    # Aft coping strip between pool chord (x_aft) and stern railing (x_end)
    add_quad((x_aft, -y_rim, z_rim), (x_end, -y_rim, z_rim),
             (x_end, y_rim, z_rim), (x_aft, y_rim, z_rim), 6, (0, 0, 1))
    add_quad((x_aft, -y_wat, z_water), (x_aft, y_wat, z_water),
             (x_aft, y_wat, z_rim), (x_aft, -y_wat, z_rim), 6, (-1, 0, 0))

    for k in range(STERN_POOL_SEGS):
        r0, r1 = arc_rim[k], arc_rim[k + 1]
        w0, w1 = arc_wat[k], arc_wat[k + 1]
        am = 0.5 * (angs_rim[k] + angs_rim[k + 1])
        nin = (-math.cos(am), -math.sin(am), 0.0)  # points into pool center (+x)
        # Inboard wooden deck filling between x=149 bulkhead and curved coping arc
        add_quad((x_blk, r0[1], z_deck), (r0[0], r0[1], z_deck),
                 (r1[0], r1[1], z_deck), (x_blk, r1[1], z_deck), 13, (0, 0, 1))
        # Curved white coping rim between outer arc and water arc
        add_quad((r0[0], r0[1], z_rim), (w0[0], w0[1], z_rim),
                 (w1[0], w1[1], z_rim), (r1[0], r1[1], z_rim), 6, (0, 0, 1))
        # Inner step down from coping rim to water surface
        add_quad((w0[0], w0[1], z_water), (w1[0], w1[1], z_water),
                 (w1[0], w1[1], z_rim), (w0[0], w0[1], z_rim), 6, nin)
        # Water surface triangle fan from aft chord midpoint (x_aft, 0)
        add_tri((x_aft, 0.0, z_water), (w0[0], w0[1], z_water),
                (w1[0], w1[1], z_water), 25, (0, 0, 1))
        # Shallow underwater pool belly under the deck soffit (z = 21.15 .. 22.05)
        add_quad((r0[0], r0[1], z_pool_bot), (r1[0], r1[1], z_pool_bot),
                 (r1[0], r1[1], z_deck_bot), (r0[0], r0[1], z_deck_bot), 6, (-nin[0], -nin[1], 0.0))
        add_tri((x_aft, 0.0, z_pool_bot), (r0[0], r0[1], z_pool_bot),
                (r1[0], r1[1], z_pool_bot), 6, (0, 0, -1))
    # Aft belly wall closing the shallow pool basin under x_aft
    add_quad((x_aft, -y_rim, z_pool_bot), (x_aft, y_rim, z_pool_bot),
             (x_aft, y_rim, z_deck_bot), (x_aft, -y_rim, z_deck_bot), 6, (1, 0, 0))

    # 3) Clean bow-symmetric stern railing polyline (mat 16, consumed by _extract_railings)
    rail_pts = [(142.0, -32.0), (x_end, -y_end), (x_end, y_end), (142.0, 32.0)]
    for pa, pb in zip(rail_pts, rail_pts[1:]):
        dx, dy = pb[0] - pa[0], pb[1] - pa[1]
        add_quad((pa[0], pa[1], z_deck), (pb[0], pb[1], z_deck),
                 (pb[0], pb[1], z_rail_top), (pa[0], pa[1], z_rail_top), 16, (dy, -dx, 0.0))

    T = np.concatenate([T[keep], np.array(new_t, dtype=T.dtype)])
    UV = np.concatenate([UV[keep], np.array(new_uv, dtype=UV.dtype)])
    M = np.concatenate([M[keep], np.array(new_m, dtype=M.dtype)])
    print(f"[ship] stern deck & inward bow-shaped pool: blunt end x={x_end:.2f} (w={2*y_end:.2f} m), "
          f"inward arc R={r_rim:.2f} m, chord={2*y_wat:.1f} m, sagitta={x_aft-(x_c-r_wat):.2f} m ({len(new_t)} tris)")
    return T, UV, M


def _add_core_shafts(coll, root):
    """Add full-height structural core shafts under the two top-deck white
    core boxes (forward mast core and aft funnel core), running continuously
    from keel to top deck.
    """
    verts, faces = [], []
    for x0, x1, y0, y1 in CORE_SHAFTS:
        _box(verts, faces, x0, x1, y0, y1, CORE_SHAFT_Z0, CORE_SHAFT_Z1)
    ob = _add_object(coll, root, "Ship_Core_Shafts", verts, faces,
                     bpy.data.materials["Superstructure_White"])
    for p in ob.data.polygons:
        p.use_smooth = False
    print(f"[ship] core shafts: {len(CORE_SHAFTS)} full-height shafts "
          f"(z {CORE_SHAFT_Z0:.2f}-{CORE_SHAFT_Z1:.2f} m)")


def build_ship() -> dict:
    T, UV, M = _load_ship_triangles()
    T, UV, M = _mirror_arc_bay(T, UV, M)
    T, UV, M = _remove_cabin_storey(T, UV, M)
    T, UV, M = _lower_midship_pool(T, UV, M)
    T, UV, M = _recess_midship_pools(T, UV, M)
    T, UV, M = _trim_top_glass_houses(T, UV, M)
    T, UV, M = _shorten_bow(T, UV, M)
    T, UV, M = _soften_bow_flare(T, UV, M)
    T, UV, M = _align_stern_hull(T, UV, M)
    T, UV, M = _reshape_stern_deck_and_pool(T, UV, M)
    T, UV, M = _hull_porthole_band(T, UV, M)
    T, UV, M = _fix_asymmetric_glass(T, UV, M)
    T, UV, M, railing_chains = _extract_railings(T, UV, M)
    T, UV, M = _fix_coplanar(T, UV, M)
    T = T - np.array(
        [SHIP_CENTER[0], SHIP_CENTER[1], SHIP_WATERLINE], dtype=np.float64
    )
    T, UV, M, cabins = _open_cabin_fronts(T, UV, M)
    T, UV, M, hull_plates, hull_windows = _open_hull_windows(T, UV, M)
    T, UV, M = _drop_glass_backing(T, UV, M)

    materials = {i: make_material(i) for i in MATS}
    coll = bpy.data.collections.new("Ship")
    bpy.context.scene.collection.children.link(coll)

    total_v = total_t = 0
    for mi in sorted(set(M.tolist())):
        if mi not in MATS:
            print(f"[ship] skip unknown material {mi}")
            continue
        sel = np.where(M == mi)[0]
        pos = T[sel].reshape(-1, 3).astype(np.float32)
        loop_uv = UV[sel].reshape(-1, 2).astype(np.float32)
        nverts = len(pos)
        idx = np.arange(nverts, dtype=np.int32)

        me = bpy.data.meshes.new(f"{MATS[mi][0]}_mesh")
        me.vertices.add(nverts)
        me.vertices.foreach_set("co", pos.ravel())
        me.loops.add(nverts)
        me.loops.foreach_set("vertex_index", idx)
        me.polygons.add(nverts // 3)
        me.polygons.foreach_set("loop_start", np.arange(0, nverts, 3, dtype=np.int32))
        me.polygons.foreach_set("loop_total", np.full(nverts // 3, 3, dtype=np.int32))
        uv_layer = me.uv_layers.new(name="UVMap")
        uv_layer.data.foreach_set("uv", loop_uv.ravel())
        me.update(calc_edges=True)
        me.validate()

        ob = bpy.data.objects.new(MATS[mi][0], me)
        ob.data.materials.append(materials[mi])
        for p in me.polygons:
            p.use_smooth = False
        coll.objects.link(ob)
        total_v += nverts
        total_t += nverts // 3

    root = bpy.data.objects.new("ELEGANT_SHIP", None)
    root.empty_display_type = "PLAIN_AXES"
    root.empty_display_size = 25
    coll.objects.link(root)
    for ob in list(coll.objects):
        if ob is not root:
            ob.parent = root

    _add_cabin_fronts(coll, root, cabins)
    hull_rooms = _add_hull_cabins(coll, root, hull_plates, hull_windows)
    _add_core_shafts(coll, root)
    _add_curved_bow(coll, root)
    rooms = _add_decks(coll, root)
    _add_porthole_storey(coll, root)
    _add_underwater_hull(coll, root)
    _add_bow_anchors(coll, root)
    _add_yacht_railings(coll, root, railing_chains)
    _add_glass_frames(coll, root)
    _add_lights(coll, root, rooms, cabins, hull_rooms)
    _add_interior_lights(coll, root)

    return {"verts": total_v, "tris": total_t, "objects": len(set(M.tolist()))}


def add_environment() -> None:
    scene = bpy.context.scene
    env = bpy.data.collections.new("Environment")
    scene.collection.children.link(env)

    bpy.ops.mesh.primitive_plane_add(size=50000, location=(0, 0, -0.18))
    water = bpy.context.object
    water.name = "Sea"
    water.data.name = "Sea"
    for c in water.users_collection:
        c.objects.unlink(water)
    env.objects.link(water)

    mat = bpy.data.materials.new("Sea_Water")
    mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes["Principled BSDF"]
    bsdf.inputs["Base Color"].default_value = (0.008, 0.045, 0.075, 1)
    bsdf.inputs["Roughness"].default_value = 0.14
    bsdf.inputs["Metallic"].default_value = 0.0
    bsdf.inputs["IOR"].default_value = 1.333
    bsdf.inputs["Specular IOR Level"].default_value = 0.55
    noise = nt.nodes.new("ShaderNodeTexNoise")
    noise.inputs["Scale"].default_value = 0.9
    noise.inputs["Detail"].default_value = 6.0
    noise.inputs["Roughness"].default_value = 0.55
    noise.location = (-500, -200)
    bump = nt.nodes.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = 0.30
    bump.inputs["Distance"].default_value = 1.5
    bump.location = (-260, -200)
    nt.links.new(noise.outputs["Fac"], bump.inputs["Height"])
    nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])
    water.data.materials.append(mat)

    world = bpy.data.worlds.new("Sea_Sky")
    scene.world = world
    world.use_nodes = True
    nt = world.node_tree
    nt.nodes.clear()
    coord = nt.nodes.new("ShaderNodeTexCoord")
    sep = nt.nodes.new("ShaderNodeSeparateXYZ")
    ramp = nt.nodes.new("ShaderNodeValToRGB")
    ramp.color_ramp.elements[0].position = 0.0
    ramp.color_ramp.elements[0].color = (0.72, 0.83, 0.93, 1.0)
    ramp.color_ramp.elements[1].position = 1.0
    ramp.color_ramp.elements[1].color = (0.045, 0.14, 0.34, 1.0)
    mid = ramp.color_ramp.elements.new(0.35)
    mid.color = (0.16, 0.35, 0.62, 1.0)
    mapr = nt.nodes.new("ShaderNodeMapRange")
    mapr.inputs["From Min"].default_value = -0.04
    mapr.inputs["From Max"].default_value = 0.55
    bg = nt.nodes.new("ShaderNodeBackground")
    bg.inputs["Strength"].default_value = 1.0
    out = nt.nodes.new("ShaderNodeOutputWorld")
    nt.links.new(coord.outputs["Generated"], sep.inputs["Vector"])
    nt.links.new(sep.outputs["Z"], mapr.inputs["Value"])
    nt.links.new(mapr.outputs["Result"], ramp.inputs["Fac"])
    nt.links.new(ramp.outputs["Color"], bg.inputs["Color"])
    nt.links.new(bg.outputs["Background"], out.inputs["Surface"])

    sun_data = bpy.data.lights.new("Sun", "SUN")
    sun_data.energy = 6.5
    sun_data.angle = math.radians(1.2)
    sun_data.color = (1.0, 0.88, 0.74)
    sun = bpy.data.objects.new("Sun", sun_data)
    sun.rotation_euler = Vector((0.85, 0.50, -0.55)).to_track_quat("-Z", "Y").to_euler()
    env.objects.link(sun)

    fill_data = bpy.data.lights.new("Sky_Fill", "SUN")
    fill_data.energy = 0.8
    fill_data.angle = math.radians(25)
    fill_data.color = (0.62, 0.76, 1.0)
    fill = bpy.data.objects.new("Sky_Fill", fill_data)
    fill.rotation_euler = Vector((-0.7, -0.4, -0.35)).to_track_quat("-Z", "Y").to_euler()
    env.objects.link(fill)


def add_cameras() -> None:
    scene = bpy.context.scene
    coll = bpy.data.collections.new("Cameras")
    scene.collection.children.link(coll)

    def camera(name, loc, target, lens, ortho=None):
        cd = bpy.data.cameras.new(name)
        cd.lens = lens
        cd.clip_start = 5.0
        cd.clip_end = 30000.0
        if ortho:
            cd.type = "ORTHO"
            cd.ortho_scale = ortho
        ob = bpy.data.objects.new(name, cd)
        ob.location = Vector(loc)
        ob.rotation_euler = (Vector(target) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()
        coll.objects.link(ob)
        return ob

    overview = camera("CAM_Overview", (-720, -720, 340), (0, 0, 24), 45)
    camera("CAM_Hero", (-390, -390, 165), (0, 0, 20), 55)
    camera("CAM_Side", (0, -790, 30), (0, 0, 30), 70)
    camera("CAM_Aerial", (-160, -350, 320), (0, 0, 14), 50)
    camera("CAM_Bow", (-350, -210, 60), (-140, 0, 22), 60)
    scene.camera = overview


def setup_render() -> None:
    scene = bpy.context.scene
    scene.render.engine = "BLENDER_EEVEE"
    scene.eevee.taa_render_samples = 64
    scene.render.resolution_x = 1920
    scene.render.resolution_y = 1080
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.view_settings.look = "AgX - Medium High Contrast"
    scene.view_settings.exposure = -0.10
    scene.render.film_transparent = False
    for attr, val in (
        ("use_raytracing", False),
        ("use_shadows", False),
        ("use_fast_gi", False),
    ):
        if hasattr(scene.eevee, attr):
            setattr(scene.eevee, attr, val)


def render_views() -> None:
    scene = bpy.context.scene
    os.makedirs(OUT, exist_ok=True)
    for cam_name, filename in [
        ("CAM_Hero", "hero.png"),
        ("CAM_Side", "side.png"),
        ("CAM_Aerial", "aerial.png"),
        ("CAM_Bow", "bow.png"),
    ]:
        scene.camera = bpy.data.objects[cam_name]
        scene.render.filepath = os.path.join(OUT, filename)
        bpy.ops.render.render(write_still=True)
        print(f"[ship] rendered {filename}")


def frame_viewport() -> None:
    """Save a 3/4 overview in every 3D viewport so the file opens on the
    whole ship instead of a default close-up inside the model."""
    direction = Vector((-1.0, -1.0, 0.55)).normalized()
    rotation = direction.to_track_quat("Z", "Y")
    count = 0
    for screen in bpy.data.screens:
        for area in screen.areas:
            if area.type != "VIEW_3D":
                continue
            for space in area.spaces:
                if space.type != "VIEW_3D":
                    continue
                r3d = space.region_3d
                r3d.view_location = (0.0, 0.0, 28.0)
                r3d.view_distance = 760.0
                r3d.view_rotation = rotation
                r3d.view_perspective = "PERSP"
                space.clip_start = 1.0
                space.clip_end = 30000.0
                count += 1
    print(f"[ship] viewport framed: {count} 3D views at 760 m")


def main() -> None:
    clear_scene()
    stats = build_ship()
    add_environment()
    skip = bpy.data.collections["Ship_Light_Skip"]
    skip.objects.link(bpy.data.objects["Sea"])
    for item in skip.collection_objects:
        item.light_linking.link_state = "EXCLUDE"
    add_cameras()
    setup_render()
    print(f"[ship] geometry: {stats['verts']} verts, {stats['tris']} tris, "
          f"{stats['objects']} material objects")
    frame_viewport()
    os.makedirs(OUT, exist_ok=True)
    blend = os.path.join(OUT, "elegant_ship.blend")
    bpy.ops.wm.save_as_mainfile(filepath=blend)
    print(f"[ship] saved {blend}")
    if RENDER:
        render_views()


if __name__ == "__main__":
    main()
