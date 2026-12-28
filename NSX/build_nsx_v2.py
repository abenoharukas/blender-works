#!/usr/bin/env python3
"""Procedural 1990 Honda NSX NA1, rebuilt at real-world metre scale.

Run from the repository root:
    blender --background --factory-startup --python-exit-code 1 --python NSX/build_nsx_v2.py

The shared construction helpers live in nsx_utils.py.  All outputs stay under
NSX/out/.
"""

from __future__ import annotations

import argparse
import json
import math
import sys
from pathlib import Path
from typing import Sequence

import bmesh
import bpy
from mathutils import Vector

ROOT = Path(__file__).resolve().parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

import nsx_utils as base


OUT_DIR = ROOT / "out"
CHECK_DIR = Path("/tmp/blender-works/NSX")
BLEND_PATH = OUT_DIR / "nsx_na1_v2.blend"
JSON_REPORT_PATH = CHECK_DIR / "nsx_v2_dimensions_report.json"
TXT_REPORT_PATH = CHECK_DIR / "nsx_v2_dimensions_report.txt"

TARGET = {
    "length": 4.430,
    "width_excluding_mirrors": 1.810,
    "height": 1.170,
    "wheelbase": 2.530,
    "front_track": 1.510,
    "rear_track": 1.530,
    "ground_clearance": 0.135,
}

FRONT_AXLE_X = 1.215
REAR_AXLE_X = -1.315
FRONT_TRACK = 1.510
REAR_TRACK = 1.530
FRONT_TYRE_R = 0.315
REAR_TYRE_R = 0.325
FRONT_TYRE_W = 0.235
REAR_TYRE_W = 0.255
BODY_HALF_WIDTH = 0.905
FRONT_TIP_X = 2.215
REAR_TIP_X = -2.215
ROOF_APEX_Z = 1.170
ROOF_APEX_X = -0.170
ROOF_FRONT_X = 0.320
ROOF_REAR_X = -0.700
COWL_X = 0.820
HATCH_END_X = -1.480
ARCH_F_RADIUS = 0.335
ARCH_R_RADIUS = 0.345
WINDSHIELD_BASE_HALF_W = 0.625
WINDSHIELD_TOP_INSET = 0.045
SIDE_GLASS_FRONT_HALF_W = 0.720
SIDE_GLASS_FRONT_BOTTOM_X = 0.820
SIDE_GLASS_REAR_BOTTOM_X = -0.820
SIDE_GLASS_A_PILLAR_SETBACK = 0.018
REAR_GLASS_BOTTOM_HALF_W = 0.550

COLLECTION_NAMES = ("Body", "Glass", "Wheels", "Trim", "Interior", "Lights")

# x, maximum half width, centre top, shoulder top, top shoulder half width, bottom
STATION_KEYS = [
    (-2.215, 0.760, 0.800, 0.820, 0.680, 0.205),
    (-2.120, 0.830, 0.815, 0.840, 0.730, 0.175),
    (-1.950, 0.880, 0.835, 0.865, 0.720, 0.155),
    (-1.700, 0.905, 0.840, 0.880, 0.720, 0.140),
    (-1.265, 0.905, 0.825, 0.885, 0.730, 0.135),
    (-0.900, 0.880, 0.805, 0.850, 0.720, 0.135),
    (-0.550, 0.870, 0.785, 0.825, 0.720, 0.135),
    (-0.250, 0.865, 0.775, 0.825, 0.710, 0.135),
    (0.200, 0.865, 0.775, 0.825, 0.710, 0.135),
    (0.600, 0.870, 0.790, 0.825, 0.710, 0.135),
    (0.900, 0.880, 0.820, 0.850, 0.690, 0.140),
    (1.200, 0.905, 0.805, 0.875, 0.670, 0.140),
    (1.500, 0.905, 0.795, 0.870, 0.680, 0.145),
    (1.850, 0.860, 0.775, 0.830, 0.690, 0.150),
    (2.050, 0.835, 0.785, 0.815, 0.680, 0.170),
    (2.150, 0.790, 0.790, 0.810, 0.670, 0.200),
    (2.215, 0.770, 0.790, 0.805, 0.660, 0.245),
]


def clamp(v: float, lo: float, hi: float) -> float:
    return max(lo, min(hi, v))


def lerp(a: float, b: float, t: float) -> float:
    return a + (b - a) * t


def station_value(x: float, column: int) -> float:
    return base.pchip([(row[0], row[column]) for row in STATION_KEYS], x)


def half_width(x: float) -> float:
    return station_value(x, 1)


def top_center_z(x: float) -> float:
    return station_value(x, 2)


def shoulder_z(x: float) -> float:
    return station_value(x, 3)


def top_half_width(x: float) -> float:
    return station_value(x, 4)


def bottom_z(x: float) -> float:
    return station_value(x, 5)


def front_face_x(y: float, z: float) -> float:
    # A single rounded fascia.  The corners fall away from the projecting
    # centre, while the brow recedes continuously into the pop-up covers.
    lateral = abs(y) / 0.780
    corner_recess = 0.160 * lateral ** 3
    lower_recess = 0.020 * lateral ** 2 * (1.0 - base.smoothstep(0.240, 0.550, z))
    hood_lip = 0.020 * base.smoothstep(0.560, 0.680, z) * (1.0 - 0.25 * lateral)
    nose_slope = 0.055 * base.smoothstep(0.550, 0.720, z) * (1.0 - 0.22 * lateral)
    waist = 0.006 * math.exp(-(((z - 0.510) / 0.045) ** 2)) * (1.0 - 0.25 * lateral)
    bumper_ridge = -0.003 * math.exp(-(((z - 0.465) / 0.032) ** 2)) * (1.0 - 0.20 * lateral)
    crown = 0.008 * ((z - 0.400) / 0.250) ** 2
    return FRONT_TIP_X - corner_recess - lower_recess - hood_lip - nose_slope - waist - bumper_ridge - crown


def hood_surface_point(x: float, y: float, z_offset: float = 0.0) -> tuple[float, float, float]:
    """Map a nominal hood coordinate onto the shell's deformed front skin."""
    z = top_surface_z(x, y) + z_offset
    xx = x
    if x > 1.85:
        t = base.smoothstep(1.85, FRONT_TIP_X, x)
        xx = lerp(x, front_face_x(y, z), t)
    return xx, y, z


def rear_face_x(y: float, z: float) -> float:
    return REAR_TIP_X + 0.120 * (abs(y) / 0.760) ** 2 + 0.200 * clamp(z / 0.800, 0.0, 1.0) ** 2


def top_surface_z(x: float, y: float) -> float:
    hw = top_half_width(x)
    s = clamp(abs(y) / hw, 0.0, 1.0)
    # One continuous crown with zero slope at the centre and fender crest, so
    # the shoulder flows into the side instead of forming a hard body ridge.
    z = lerp(top_center_z(x), shoulder_z(x), s ** 2.4)
    # The closed pop-up lamp covers are part of the shell crown, not added
    # panels.  A shallow paired bulge gives the nose its NA1 brow in reflection.
    if x > 1.20:
        along = base.smoothstep(1.20, 1.43, x) * (1.0 - base.smoothstep(1.92, 2.08, x))
        across = base.smoothstep(0.340, 0.455, abs(y)) * (1.0 - base.smoothstep(0.625, 0.715, abs(y)))
        z += 0.034 * along * across
    return z


def windshield_half_width(x: float) -> float:
    u = clamp((COWL_X - x) / (COWL_X - ROOF_FRONT_X), 0.0, 1.0)
    return lerp(WINDSHIELD_BASE_HALF_W, roof_half_width(ROOF_FRONT_X) - WINDSHIELD_TOP_INSET, u)


def windshield_center_z(x: float) -> float:
    u = clamp((COWL_X - x) / (COWL_X - ROOF_FRONT_X), 0.0, 1.0)
    zlo = top_surface_z(COWL_X, 0.0) - 0.008
    zhi = roof_z(ROOF_FRONT_X, 0.0)
    return lerp(zlo, zhi, u) + 0.008 * math.sin(math.pi * u)


def rear_glass_half_width(x: float) -> float:
    u = clamp((ROOF_REAR_X - x) / (ROOF_REAR_X - HATCH_END_X), 0.0, 1.0)
    return lerp(roof_half_width(ROOF_REAR_X), REAR_GLASS_BOTTOM_HALF_W, u)


def rear_glass_center_z(x: float) -> float:
    u = clamp((ROOF_REAR_X - x) / (ROOF_REAR_X - HATCH_END_X), 0.0, 1.0)
    zhi = roof_center_z(ROOF_REAR_X)
    zlo = top_surface_z(HATCH_END_X, 0.0) - 0.002
    return lerp(zhi, zlo, u) + 0.012 * math.sin(math.pi * u)


def greenhouse_top_profile(x: float):
    """Return the fixed nine-point top centreline and its surface kind."""
    thw = top_half_width(x)
    if x > COWL_X:
        edge = thw - 0.120
        return [(edge * i / 8.0, top_surface_z(x, edge * i / 8.0)) for i in range(9)], "body"
    if x >= ROOF_FRONT_X:
        hw = windshield_half_width(x)
        zc = windshield_center_z(x)
        drop = windshield_edge_drop(x)
        return [(hw * i / 8.0, zc - drop * (i / 8.0) ** 2) for i in range(9)], "windshield"
    if x >= ROOF_REAR_X:
        hw = roof_half_width(x)
        return [(hw * i / 8.0, roof_z(x, hw * i / 8.0)) for i in range(9)], "roof"
    if x >= HATCH_END_X:
        hw = rear_glass_half_width(x)
        zc = rear_glass_center_z(x)
        drop = rear_glass_edge_drop(x)
        return [(hw * i / 8.0, zc - drop * (i / 8.0) ** 2) for i in range(9)], "rear_glass"
    edge = thw - 0.120
    return [(edge * i / 8.0, top_surface_z(x, edge * i / 8.0)) for i in range(9)], "body"


def side_tuck(x: float, z: float) -> float:
    return 0.024 * math.exp(-(((x + 0.03) / 0.72) ** 4)) * math.exp(-(((z - 0.46) / 0.19) ** 2))


def side_surface_y(x: float, z: float, offset: float = 0.0) -> float:
    """Approximate outer body Y at a side point, always inside the official width."""
    hw = half_width(x)
    thw = top_half_width(x)
    sh = shoulder_z(x)
    zb = bottom_z(x)
    zmid = max(0.515, zb + 0.25)
    if z >= zmid:
        y = thw + (hw - thw) * (clamp((sh - z) / max(sh - zmid, 1e-4), 0.0, 1.0) ** (1.0 / 0.72))
    else:
        lower = clamp((z - zb) / max(zmid - zb, 1e-4), 0.0, 1.0)
        y = hw * lerp(0.68, 1.0, math.sin(lower * math.pi * 0.5))
    # A shallow door tuck prevents the flanks from reading as slab sides.
    y -= side_tuck(x, z)
    return min(y + offset, 0.9025)


def raw_body_ring(x: float) -> list[tuple[float, float]]:
    """One continuous outer-shell section, including the greenhouse.

    The roof, windscreen and rear-glass slopes are part of this same ring.
    They are not separate sheets laid over a second body skin.
    """
    hw = half_width(x)
    thw = top_half_width(x)
    sh = shoulder_z(x)
    zb = bottom_z(x)
    zmid = max(0.515, zb + 0.25)
    top, kind = greenhouse_top_profile(x)
    half: list[tuple[float, float]] = list(top)

    edge_y, edge_z = top[-1]
    side_glass_band = (
        kind in {"windshield", "roof", "rear_glass"}
        and SIDE_GLASS_REAR_BOTTOM_X <= x <= SIDE_GLASS_FRONT_BOTTOM_X
    )
    for i in range(1, 5):
        t = i / 4.0
        if side_glass_band:
            y = lerp(edge_y, thw - 0.004, t)
            z = lerp(edge_z, belt_z(x), t) + 0.004 * math.sin(math.pi * t)
        else:
            y = lerp(edge_y, thw, t)
            zouter = top_surface_z(x, y)
            z = lerp(edge_z, zouter, t) + 0.003 * math.sin(math.pi * t)
        half.append((y, z))

    for deg in (12, 24, 36, 48, 60, 72, 84, 90):
        a = math.radians(deg)
        half.append((thw + (hw - thw) * math.sin(a) - side_tuck(x, sh - (sh - zmid) * (1.0 - math.cos(a))), sh - (sh - zmid) * (1.0 - math.cos(a))))
    lower_zs = (zmid - 0.045, zmid - 0.095, zmid - 0.145, zmid - 0.195, zb + 0.045, zb + 0.018, zb)
    lower_y_scale = (0.990, 0.970, 0.940, 0.900, 0.860, 0.700, 0.480)
    half.extend((hw * scale - side_tuck(x, z), z) for z, scale in zip(lower_zs, lower_y_scale))
    half.append((0.0, zb))
    return half + [(-y, z) for y, z in reversed(half[1:-1])]


def roof_center_z(x: float) -> float:
    x = clamp(x, ROOF_REAR_X, ROOF_FRONT_X)
    if x >= ROOF_APEX_X:
        t = (x - ROOF_APEX_X) / (ROOF_FRONT_X - ROOF_APEX_X)
        return ROOF_APEX_Z - 0.045 * t * t
    t = (ROOF_APEX_X - x) / (ROOF_APEX_X - ROOF_REAR_X)
    return ROOF_APEX_Z - 0.055 * t * t


def roof_half_width(x: float) -> float:
    t = clamp((ROOF_FRONT_X - x) / (ROOF_FRONT_X - ROOF_REAR_X), 0.0, 1.0)
    return lerp(0.540, 0.560, t)


def roof_z(x: float, y: float) -> float:
    hw = roof_half_width(x)
    s = clamp(abs(y) / hw, 0.0, 1.0)
    return roof_center_z(x) - 0.040 * s * s


def windshield_edge_drop(x: float) -> float:
    u = clamp((COWL_X - x) / (COWL_X - ROOF_FRONT_X), 0.0, 1.0)
    return lerp(0.008, 0.040, u)


def rear_glass_edge_drop(x: float) -> float:
    u = clamp((ROOF_REAR_X - x) / (ROOF_REAR_X - HATCH_END_X), 0.0, 1.0)
    return lerp(0.040, 0.012, u)


def belt_z(x: float) -> float:
    return shoulder_z(x) - 0.085


def belt_y(x: float) -> float:
    return top_half_width(x) - 0.004


def side_window_bottom_z(x: float) -> float:
    return belt_z(x) + 0.014


def side_window_top_x(x: float) -> float:
    if x >= ROOF_FRONT_X:
        return ROOF_FRONT_X
    if x >= ROOF_REAR_X:
        return x
    return ROOF_REAR_X + 0.035


def side_window_top_z(x: float) -> float:
    tx = side_window_top_x(x)
    return roof_z(tx, roof_half_width(tx)) - 0.004


def side_window_front_edge(samples: int = 9) -> list[tuple[float, float]]:
    """Curved glass edge following the windscreen, with a thin painted pillar."""
    z_bottom = side_window_bottom_z(SIDE_GLASS_FRONT_BOTTOM_X)
    z_top = side_window_top_z(ROOF_FRONT_X)
    z_base = windshield_center_z(COWL_X) - windshield_edge_drop(COWL_X)
    edge = []
    for i in range(samples):
        z = lerp(z_bottom, z_top, i / (samples - 1))
        if z <= z_base:
            x = SIDE_GLASS_FRONT_BOTTOM_X
        else:
            lo, hi = ROOF_FRONT_X, COWL_X
            for _ in range(24):
                mid = (lo + hi) * 0.5
                if windshield_center_z(mid) - windshield_edge_drop(mid) < z:
                    hi = mid
                else:
                    lo = mid
            x = (lo + hi) * 0.5 - SIDE_GLASS_A_PILLAR_SETBACK
        edge.append((x, z))
    return edge


def greenhouse_side_y(x: float, z: float) -> float:
    """Y of the continuous shell's greenhouse flank at a given X/Z."""
    if ROOF_FRONT_X <= x <= COWL_X:
        edge_y = windshield_half_width(x)
        edge_z = windshield_center_z(x) - windshield_edge_drop(x)
    elif ROOF_REAR_X <= x < ROOF_FRONT_X:
        edge_y = roof_half_width(x)
        edge_z = roof_z(x, edge_y)
    elif HATCH_END_X <= x < ROOF_REAR_X:
        edge_y = rear_glass_half_width(x)
        edge_z = rear_glass_center_z(x) - rear_glass_edge_drop(x)
    else:
        edge_y = roof_half_width(ROOF_REAR_X)
        edge_z = roof_z(ROOF_REAR_X, edge_y)
    outer_y = top_half_width(x) - 0.004
    outer_z = belt_z(x)
    t = clamp((edge_z - z) / max(edge_z - outer_z, 1e-4), 0.0, 1.0)
    return lerp(edge_y, outer_y, t)


def make_materials() -> dict[str, bpy.types.Material]:
    return {
        "paint": base.make_material("NSX_V2_Yellow_Paint", (0.95, 0.56, 0.008), metallic=0.10, roughness=0.32, coat=0.45),
        "black": base.make_material("NSX_V2_Black_Trim", (0.004, 0.005, 0.006), roughness=0.56, specular=0.10),
        "rubber": base.make_material("NSX_V2_Rubber", (0.010, 0.011, 0.012), roughness=0.86),
        "tread": base.make_material("NSX_V2_Tread", (0.005, 0.005, 0.005), roughness=0.95),
        "glass": base.make_material("NSX_V2_Glass", (0.006, 0.010, 0.014), metallic=0.0, roughness=0.26, alpha=1.0, coat=0.08, specular=0.22),
        "rear_glass": base.make_material("NSX_V2_Rear_Glass", (0.004, 0.007, 0.010), metallic=0.0, roughness=0.30, alpha=1.0, coat=0.0, specular=0.12),
        "silver": base.make_material("NSX_V2_Wheel_Silver", (0.66, 0.69, 0.72), metallic=1.0, roughness=0.20),
        "chrome": base.make_material("NSX_V2_Chrome", (0.82, 0.84, 0.86), metallic=1.0, roughness=0.10),
        "brake": base.make_material("NSX_V2_Brake_Disc", (0.20, 0.21, 0.22), metallic=0.92, roughness=0.40),
        "caliper": base.make_material("NSX_V2_Caliper_Red", (0.62, 0.018, 0.010), metallic=0.35, roughness=0.30),
        "tail": base.make_material("NSX_V2_Tail_Lens", (0.50, 0.002, 0.002), roughness=0.14, coat=0.75, emission=(1.0, 0.004, 0.002), emission_strength=0.28),
        "amber": base.make_material("NSX_V2_Amber_Lens", (0.95, 0.20, 0.002), roughness=0.16, coat=0.65, emission=(1.0, 0.12, 0.001), emission_strength=0.20),
        "headlight": base.make_material("NSX_V2_Headlight_Lens", (0.75, 0.83, 0.90), metallic=0.10, roughness=0.06, transmission=0.25, alpha=0.88),
        "interior": base.make_material("NSX_V2_Interior", (0.014, 0.015, 0.017), roughness=0.62),
        "plate": base.make_material("NSX_V2_Plate", (0.84, 0.85, 0.82), roughness=0.42),
        "red": base.make_material("NSX_V2_Badge_Red", (0.55, 0.008, 0.004), roughness=0.30, coat=0.5),
    }


def grid_surface(
    name: str,
    rows: Sequence[Sequence[tuple[float, float, float]]],
    collection: bpy.types.Collection,
    material: bpy.types.Material,
    *,
    smooth: bool = True,
) -> bpy.types.Object:
    verts = [co for row in rows for co in row]
    cols = len(rows[0])
    faces = []
    for r in range(len(rows) - 1):
        for c in range(cols - 1):
            a = r * cols + c
            faces.append((a, a + cols, a + cols + 1, a + 1))
    return base.mesh_object(name, verts, faces, collection, material, smooth=smooth, recalc=True)


def make_polycurve(
    name: str,
    points: Sequence[Sequence[float]],
    radius: float,
    collection: bpy.types.Collection,
    material: bpy.types.Material,
    *,
    cyclic: bool = False,
) -> bpy.types.Object:
    return base.curve_object(name, points, radius, collection, material, cyclic=cyclic)


def rounded_rect_2d(cx, cy, hx, hy, radius, segments=5):
    points = []
    corners = (
        (cx + hx - radius, cy + hy - radius, 0.0),
        (cx - hx + radius, cy + hy - radius, 90.0),
        (cx - hx + radius, cy - hy + radius, 180.0),
        (cx + hx - radius, cy - hy + radius, 270.0),
    )
    for x, y, start in corners:
        for i in range(segments + 1):
            a = math.radians(start + 90.0 * i / segments)
            points.append((x + radius * math.cos(a), y + radius * math.sin(a)))
    return points


def prism_from_2d(name, points, axis, start, end, collection, material=None):
    verts = []
    for value in (start, end):
        for a, b in points:
            if axis == "Z":
                verts.append((a, b, value))
            elif axis == "X":
                verts.append((value, a, b))
            else:
                verts.append((a, value, b))
    n = len(points)
    faces = [tuple(range(n)), tuple(reversed(range(n, 2 * n)))]
    faces += [(i, (i + 1) % n, n + (i + 1) % n, n + i) for i in range(n)]
    return base.mesh_object(name, verts, faces, collection, material, smooth=False, recalc=True)


def rounded_prism(name, center, half_size, radius, axis, start, end, collection, material=None):
    points = rounded_rect_2d(center[0], center[1], half_size[0], half_size[1], radius)
    return prism_from_2d(name, points, axis, start, end, collection, material)


def orient_mesh_outward(obj):
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    if bm.calc_volume(signed=True) < 0.0:
        bmesh.ops.reverse_faces(bm, faces=list(bm.faces))
        bm.to_mesh(obj.data)
        obj.data.update()
    bm.free()


def keep_largest_component(obj):
    """Remove tiny boolean offcuts so the painted shell stays one body."""
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bm.verts.ensure_lookup_table()
    bm.verts.index_update()
    unseen = {v.index for v in bm.verts}
    components = []
    while unseen:
        seed = unseen.pop()
        indices = {seed}
        stack = [seed]
        while stack:
            vert = bm.verts[stack.pop()]
            for edge in vert.link_edges:
                other = edge.other_vert(vert)
                if other.index in unseen:
                    unseen.remove(other.index)
                    indices.add(other.index)
                    stack.append(other.index)
        components.append(indices)
    if len(components) > 1:
        largest = max(components, key=len)
        bmesh.ops.delete(bm, geom=[bm.verts[i] for i in set().union(*components) - largest], context="VERTS")
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        bm.to_mesh(obj.data)
        obj.data.update()
    bm.free()


def subtract_from_body(body, cutter, *, solver="MANIFOLD"):
    bpy.context.view_layer.update()
    bpy.context.view_layer.objects.active = body
    modifier = body.modifiers.new(cutter.name, "BOOLEAN")
    modifier.operation = "DIFFERENCE"
    modifier.solver = solver
    modifier.object = cutter
    bpy.ops.object.modifier_apply(modifier=modifier.name)
    orient_mesh_outward(body)
    bpy.data.objects.remove(cutter, do_unlink=True)


def closed_panel_from_boundary(name, top_boundary, thickness, collection, material):
    bottom_boundary = [(x, y, z - thickness) for x, y, z in top_boundary]
    n = len(top_boundary)
    top_center = tuple(sum(p[k] for p in top_boundary) / n for k in range(3))
    bottom_center = (top_center[0], top_center[1], top_center[2] - thickness)
    verts = list(top_boundary) + list(bottom_boundary) + [top_center, bottom_center]
    faces = []
    for i in range(n):
        j = (i + 1) % n
        faces.append((2 * n, i, j))
        faces.append((2 * n + 1, n + j, n + i))
        faces.append((i, n + i, n + j, j))
    return base.mesh_object(name, verts, faces, collection, material, smooth=True, recalc=True)


def side_points(name: str, xz: Sequence[tuple[float, float]], side: int, coll, mat, radius=0.0016, body=None):
    if body is None:
        pts = [(x, side * side_surface_y(x, z, 0.0015), z) for x, z in xz]
    else:
        pts = [(x, body_side_y(body, x, z, side) + side * 0.0015, z) for x, z in xz]
    return make_polycurve(name, pts, radius, coll, mat)


def headlight_outline(side):
    """Closed NA1 lamp cover: a broad tapered panel on each fender."""
    points = []
    # Inner/rear corner sits beside the hood shut line; the outboard edge
    # follows the fender crest rather than forming a small rectangular lamp.
    for i in range(13):
        t = i / 12
        points.append((lerp(1.300, 1.360, t), side * lerp(0.380, 0.675, t)))
    for i in range(1, 19):
        t = i / 18
        points.append((lerp(1.360, 1.965, t), side * (0.675 + 0.028 * math.sin(math.pi * t) - 0.008 * t)))
    # The leading edge is diagonal in plan and wraps down the nose slope.
    for i in range(1, 15):
        t = i / 14
        points.append((lerp(1.965, 2.035, t), side * lerp(0.695, 0.455, t)))
    for i in range(1, 14):
        t = i / 13
        points.append((lerp(2.035, 1.300, t), side * (0.455 - 0.075 * t - 0.006 * math.sin(math.pi * t))))
    return points


def offset_polygon(points, distance):
    """Return a closed 2D polygon expanded outward by a fixed distance."""
    area = sum(points[i][0] * points[(i + 1) % len(points)][1] - points[(i + 1) % len(points)][0] * points[i][1] for i in range(len(points)))
    sign = 1.0 if area > 0.0 else -1.0
    normals = []
    for i, p in enumerate(points):
        q = points[(i + 1) % len(points)]
        dx, dy = q[0] - p[0], q[1] - p[1]
        length = math.hypot(dx, dy)
        normals.append((sign * dy / length, -sign * dx / length))
    result = []
    for i, p in enumerate(points):
        prev = normals[i - 1]
        curr = normals[i]
        mx, my = prev[0] + curr[0], prev[1] + curr[1]
        length = math.hypot(mx, my)
        if length < 1e-8:
            result.append((p[0] + curr[0] * distance, p[1] + curr[1] * distance))
        else:
            miter = distance / max(0.35, (mx / length) * curr[0] + (my / length) * curr[1])
            result.append((p[0] + mx / length * miter, p[1] + my / length * miter))
    return result


def popup_surface_cutter(name, outline):
    """Cut only the hood skin, not the vertical fascia below it."""
    n = len(outline)
    verts = [hood_surface_point(x, y, -0.030) for x, y in outline]
    verts += [(x, y, 0.950) for x, y in outline]
    faces = []
    for i in range(n):
        j = (i + 1) % n
        faces.append((i, j, n + j, n + i))
    faces.append(tuple(reversed(range(n))))
    faces.append(tuple(range(n, 2 * n)))
    return base.mesh_object(
        name, verts, faces, bpy.context.scene.collection,
        bpy.data.materials.get("NSX_V2_Black_Trim"), smooth=False, recalc=True,
    )


def build_body(col, mat) -> bpy.types.Object:
    xs = [lerp(REAR_TIP_X, FRONT_TIP_X, i / 280) for i in range(281)]
    ring_size = len(raw_body_ring(0.0))
    verts = []
    for x in xs:
        for y, z in raw_body_ring(x):
            if x > 1.85:
                t = base.smoothstep(1.85, FRONT_TIP_X, x)
                xx = lerp(x, front_face_x(y, z), t)
            elif x < -1.90:
                t = base.smoothstep(-1.90, REAR_TIP_X, x)
                xx = lerp(x, rear_face_x(y, z), t)
            else:
                xx = x
            verts.append((xx, y, z))
    faces = []
    for i in range(len(xs) - 1):
        a, b = i * ring_size, (i + 1) * ring_size
        for k in range(ring_size):
            k2 = (k + 1) % ring_size
            faces.append((a + k, a + k2, b + k2, b + k))

    def add_radial_cap(start: int, front: bool) -> None:
        """Cap an end with concentric rings instead of a faceted fan/ngon."""
        boundary = [verts[start + k] for k in range(ring_size)]
        centre_z = 0.430
        centre_index = len(verts)
        if front:
            verts.append((front_face_x(0.0, centre_z) + 0.002, 0.0, centre_z))
        else:
            verts.append((rear_face_x(0.0, centre_z) - 0.002, 0.0, centre_z))
        rings = []
        radial_steps = 12
        for r_index in range(1, radial_steps + 1):
            r = r_index / radial_steps
            ring = []
            for bx, by, bz in boundary:
                y = by * r
                z = centre_z + (bz - centre_z) * r
                bulge = 0.002 * (1.0 - r * r)
                if front:
                    x = front_face_x(y, z) + bulge
                else:
                    x = rear_face_x(y, z) - bulge
                if r_index == radial_steps:
                    # Share the actual shell boundary vertices and edges.
                    ring.append(start + len(ring))
                else:
                    ring.append(len(verts))
                    verts.append((x, y, z))
            rings.append(ring)
        first = rings[0]
        for k in range(ring_size):
            k2 = (k + 1) % ring_size
            faces.append((centre_index, first[k2], first[k]))
        for inner, outer in zip(rings[:-1], rings[1:]):
            for k in range(ring_size):
                k2 = (k + 1) % ring_size
                faces.append((inner[k], outer[k], outer[k2], inner[k2]))

    add_radial_cap((len(xs) - 1) * ring_size, front=True)
    add_radial_cap(0, front=False)
    body = base.mesh_object("NSX_V2_Body_Shell", verts, faces, col["Body"], mat["paint"], smooth=True, recalc=True)
    bm = bmesh.new()
    bm.from_mesh(body.data)
    if bm.calc_volume(signed=True) < 0.0:
        bmesh.ops.reverse_faces(bm, faces=list(bm.faces))
        bm.to_mesh(body.data)
        body.data.update()
    bm.free()

    # Real through-openings.  Cutters span the full body width and open to the underside.
    for label, axle, radius, cz in (
        ("Front", FRONT_AXLE_X, ARCH_F_RADIUS, FRONT_TYRE_R),
        ("Rear", REAR_AXLE_X, ARCH_R_RADIUS, REAR_TYRE_R),
    ):
        bpy.ops.mesh.primitive_cylinder_add(vertices=96, radius=radius, depth=3.0, location=(axle, 0.0, cz), rotation=(math.pi / 2, 0.0, 0.0))
        cutter = bpy.context.object
        cutter.name = f"TEMP_{label}_Arch_Cutter"
        subtract_from_body(body, cutter, solver="MANIFOLD")

    # Real panel openings.  These are cut through the shell and closed by
    # separate covers/housings below, rather than simulated with black decals.
    for side in (-1, 1):
        # A closed lamp cover needs no nose-mounted aperture.  The larger
        # outer opening is the fog-lamp / brake-cooling housing in the bumper.
        duct_cut = rounded_prism(
            f"TEMP_Front_Duct_Cut_{side:+d}", (side * 0.690, 0.330), (0.125, 0.075), 0.018,
            "X", 1.980, 2.300, bpy.context.scene.collection,
        )
        subtract_from_body(body, duct_cut)
        intake_points = [(-0.480, 0.620), (-0.720, 0.640), (-0.680, 0.455), (-0.550, 0.440)]
        side_cut = prism_from_2d(
            f"TEMP_Side_Intake_Cut_{side:+d}", intake_points, "Y", side * 0.550, side * 1.000,
            bpy.context.scene.collection,
        )
        subtract_from_body(body, side_cut)
    front_cut = rounded_prism(
        "TEMP_Front_Intake_Cut", (0.0, 0.360), (0.470, 0.105), 0.028,
        "X", 2.00, 2.30, bpy.context.scene.collection,
    )
    subtract_from_body(body, front_cut)
    tail_cut = rounded_prism(
        "TEMP_Tail_Bar_Cut", (0.0, 0.750), (0.775, 0.035), 0.022,
        "X", -2.30, -2.05, bpy.context.scene.collection,
    )
    subtract_from_body(body, tail_cut)

    # Hollow the cabin as one clean interior volume.  The outer shell already
    # contains the roof and curved greenhouse, so there is no second skin and
    # no stepped transfer ledge visible around the glazing.
    cabin_cut = rounded_prism(
        "TEMP_Cabin_Opening", (-0.300, 0.0), (1.100, 0.500), 0.120,
        "Z", 0.350, 0.980, bpy.context.scene.collection,
    )
    subtract_from_body(body, cabin_cut)

    # Glazing openings are cut only after the continuous shell exists.  Their
    # fillers are separate glass objects, not painted sheets stacked on top.
    windshield_plan = [
        (COWL_X + 0.002, -WINDSHIELD_BASE_HALF_W - 0.002),
        (COWL_X + 0.002, WINDSHIELD_BASE_HALF_W + 0.002),
        (ROOF_FRONT_X - 0.002, roof_half_width(ROOF_FRONT_X) - WINDSHIELD_TOP_INSET + 0.002),
        (ROOF_FRONT_X - 0.002, -roof_half_width(ROOF_FRONT_X) + WINDSHIELD_TOP_INSET - 0.002),
    ]
    subtract_from_body(body, prism_from_2d(
        "TEMP_Windshield_Opening", windshield_plan, "Z", 0.780, 1.300,
        bpy.context.scene.collection,
    ))
    rear_glass_plan = [
        (ROOF_REAR_X + 0.002, -roof_half_width(ROOF_REAR_X) - 0.002),
        (ROOF_REAR_X + 0.002, roof_half_width(ROOF_REAR_X) + 0.002),
        (HATCH_END_X - 0.002, REAR_GLASS_BOTTOM_HALF_W + 0.002),
        (HATCH_END_X - 0.002, -REAR_GLASS_BOTTOM_HALF_W - 0.002),
    ]
    subtract_from_body(body, prism_from_2d(
        "TEMP_Rear_Glass_Opening", rear_glass_plan, "Z", 0.780, 1.300,
        bpy.context.scene.collection,
    ))
    front_edge = side_window_front_edge()
    side_window_xz = [
        front_edge[0],
        (SIDE_GLASS_REAR_BOTTOM_X - 0.006, side_window_bottom_z(SIDE_GLASS_REAR_BOTTOM_X) - 0.008),
        (side_window_top_x(SIDE_GLASS_REAR_BOTTOM_X), side_window_top_z(SIDE_GLASS_REAR_BOTTOM_X) + 0.008),
        front_edge[-1],
        *reversed(front_edge[1:-1]),
    ]
    for side in (-1, 1):
        subtract_from_body(body, prism_from_2d(
            f"TEMP_Side_Window_Opening_{side:+d}", side_window_xz, "Y",
            side * 0.520, side * 0.950, bpy.context.scene.collection,
        ))

    keep_largest_component(body)

    # Keep the shell smoothly shaded.  A weighted-normal modifier makes the
    # large nose transitions read as separate flat triangles in orthographic
    # front views, destroying the intended continuous curvature.
    return body


def body_side_y(body, x: float, z: float, side: int) -> float:
    """Return the evaluated shell's real outer Y at an X/Z point."""
    hit, loc, _, _ = body.ray_cast(
        Vector((x, side * 1.5, z)), Vector((0, -side, 0)), distance=3.0,
    )
    if not hit:
        raise RuntimeError(f"No body side surface at x={x:.4f}, z={z:.4f}, side={side:+d}")
    return loc.y


def build_arch_liners(col, mat, body):
    bpy.context.view_layer.update()
    for label, axle, radius, cz in (
        ("Front", FRONT_AXLE_X, ARCH_F_RADIUS, FRONT_TYRE_R),
        ("Rear", REAR_AXLE_X, ARCH_R_RADIUS, REAR_TYRE_R),
    ):
        for side in (-1, 1):
            rows = []
            lip = []
            for i in range(49):
                a = math.pi * i / 48
                # Overlap the boolean opening by 4 mm.  A centreline exactly on
                # the cutter radius leaves a visible slit after thickening.
                x = axle + (radius + 0.002) * math.cos(a)
                z = cz + (radius + 0.002) * math.sin(a)
                surface_y = body_side_y(body, x, z, side)
                outer = surface_y - side * 0.002
                inner = side * 0.585
                rows.append([(x, outer, z), (x, inner, z - 0.010)])
                lip.append((x, surface_y - side * 0.007, z))
            grid_surface(f"NSX_V2_{label}_Arch_Liner_{side:+d}", rows, col["Trim"], mat["black"])
            well_points = [
                (axle + radius * math.cos(math.pi * i / 40), cz + radius * math.sin(math.pi * i / 40))
                for i in range(41)
            ]
            well_points += [(axle - radius, 0.135), (axle + radius, 0.135)]
            prism_from_2d(
                f"NSX_V2_{label}_Wheel_Well_Inner_{side:+d}", well_points, "Y", side * 0.570, side * 0.585,
                col["Trim"], mat["black"],
            )
            make_polycurve(f"NSX_V2_{label}_Arch_Lip_{side:+d}", lip, 0.007, col["Body"], mat["paint"])


def build_hood_and_nose(col, mat):
    # The shell itself is the closed cover.  Only a fine seam is added: a
    # second painted sheet above the hood creates a conspicuous highlight and
    # makes the panel look raised rather than flush.
    def front_patch(name, center_yz, half_size, radius, collection, material, offset):
        cy, cz = center_yz
        outline = rounded_rect_2d(cy, cz, half_size[0], half_size[1], radius)
        verts = [(front_face_x(cy, cz) + offset, cy, cz)]
        verts += [(front_face_x(y, z) + offset, y, z) for y, z in outline]
        faces = [(0, i + 1, (i + 1) % len(outline) + 1) for i in range(len(outline))]
        return base.mesh_object(name, verts, faces, collection, material, smooth=False, recalc=True)

    for side in (-1, 1):
        opening = headlight_outline(side)
        make_polycurve(
            f"NSX_V2_PopUp_Seam_{side:+d}",
            [hood_surface_point(x, y, 0.0012) for x, y in opening] + [hood_surface_point(*opening[0], 0.0012)],
            0.00035, col["Trim"], mat["black"],
        )
        # The closed NA1 pop-up cover is body coloured.  Only its fine perimeter
        # seam is visible; nose-mounted black boxes and round lamps belong to
        # later fixed-headlight cars and destroy the front elevation.

    # Hood shut lines define the low central panel between the fender crests.
    for side in (-1, 1):
        hood_seam_xy = [
            (0.800, 0.350), (1.050, 0.365), (1.350, 0.385),
            (1.620, 0.410), (1.850, 0.435), (2.080, 0.455),
        ]
        make_polycurve(
            f"NSX_V2_Hood_Fender_Seam_{side:+d}",
            [hood_surface_point(x, side * y, 0.0015) for x, y in hood_seam_xy],
            0.00050, col["Trim"], mat["black"],
        )
    hood_front = [(2.055, lerp(-0.460, 0.460, i / 24), 0.0) for i in range(25)]
    make_polycurve(
        "NSX_V2_Hood_Front_Seam",
        [hood_surface_point(x, y, 0.0010) for x, y, _ in hood_front],
        0.0004, col["Trim"], mat["black"],
    )

    # Recessed, closed intake cavity behind the actual front opening.
    rounded_prism(
        "NSX_V2_Front_Intake", (0.0, 0.360), (0.450, 0.098), 0.025,
        "X", 2.000, 2.195, col["Trim"], mat["black"],
    )
    for side in (-1, 1):
        duct_x = front_face_x(side * 0.690, 0.330)
        rounded_prism(
            f"NSX_V2_Front_Brake_Duct_{side:+d}", (side * 0.690, 0.330), (0.115, 0.065), 0.016,
            "X", duct_x - 0.040, duct_x - 0.004, col["Trim"], mat["black"],
        )
        front_patch(
            f"NSX_V2_Fog_Lamp_{side:+d}", (side * 0.690, 0.345),
            (0.070, 0.023), 0.006, col["Lights"], mat["headlight"], 0.003,
        )
        base.cube_object(
            f"NSX_V2_Front_Indicator_{side:+d}",
            (front_face_x(side * 0.690, 0.455) - 0.0005, side * 0.690, 0.455),
            (0.001, 0.150, 0.024), col["Lights"], mat["amber"], bevel=0.004,
        )
    plate_x = front_face_x(0.0, 0.400)
    base.cube_object("NSX_V2_Front_Plate", (plate_x - 0.0015, 0.0, 0.400), (0.003, 0.230, 0.060), col["Trim"], mat["plate"], bevel=0.003)
    base.text_object("NSX_V2_Front_Plate_Text", "NSX", (plate_x - 0.0002, 0.0, 0.400), 0.032, (math.pi / 2, 0, math.pi / 2), col["Trim"], mat["black"], extrude=0.0001)

    # Small red Honda H on the nose, drawn as three strips on the hood slope.
    for name, x0, x1, y in (
        ("Left", 1.950, 2.015, -0.011),
        ("Right", 1.950, 2.015, 0.011),
        ("Cross", 1.9825, 1.9825, 0.0),
    ):
        if name == "Cross":
            pts = [hood_surface_point(x0, lerp(-0.014, 0.014, i / 8), 0.003) for i in range(9)]
        else:
            pts = [hood_surface_point(lerp(x0, x1, i / 8), y, 0.003) for i in range(9)]
        make_polycurve(f"NSX_V2_Hood_Badge_{name}", pts, 0.0016, col["Trim"], mat["red"])

    # Full-width front lip / splitter, with the ends turning up into the bumper.
    lip_rows = []
    for i in range(33):
        y = lerp(-0.790, 0.790, i / 32)
        t = abs(y) / 0.790
        x = front_face_x(y, 0.190) - 0.004
        ztop = 0.205 + 0.035 * t ** 4
        lip_rows.append([(x, y, 0.160 + 0.020 * t ** 4), (x + 0.008, y, ztop)])
    grid_surface("NSX_V2_Front_Splitter", lip_rows, col["Trim"], mat["black"])

    # Bumper break and lower valance lines: one clean horizontal feature,
    # not stacks of decorative trim.
    for label, z in (("Bumper_Break", 0.515), ("Lower_Valance", 0.195)):
        pts = []
        for i in range(41):
            y = lerp(-0.760, 0.760, i / 40)
            pts.append((front_face_x(y, z) + 0.0015, y, z))
        make_polycurve(f"NSX_V2_Front_{label}", pts, 0.0010, col["Trim"], mat["black"])


def build_side_details(col, mat, body):
    for side in (-1, 1):
        # Door shut line, handle and black rocker.
        door = [(0.610, 0.710), (0.570, 0.610), (0.545, 0.470), (0.520, 0.270), (-0.250, 0.255), (-0.340, 0.270), (-0.340, 0.360), (-0.340, 0.705), (-0.340, 0.725)]
        side_points(f"NSX_V2_Door_Seam_{side:+d}", door, side, col["Trim"], mat["black"], 0.0017, body=body)
        hx, hz = -0.330, 0.655
        base.cube_object(
            f"NSX_V2_Door_Handle_{side:+d}",
            (hx, side * side_surface_y(hx, hz, 0.001), hz),
            (0.120, 0.006, 0.024),
            col["Trim"],
            mat["black"],
            bevel=0.004,
        )

        rocker_rows = []
        for i in range(35):
            # Stop short of both wheel openings and follow the real lower
            # body taper instead of the old approximate constant-Y sheet.
            x = lerp(-0.875, 0.825, i / 34)
            low_y = body_side_y(body, x, 0.150, side) - side * 0.001
            high_y = body_side_y(body, x, 0.188, side) - side * 0.001
            rocker_rows.append([(x, low_y, 0.150), (x, high_y, 0.188)])
        grid_surface(f"NSX_V2_Rocker_{side:+d}", rocker_rows, col["Trim"], mat["black"])

        # Side air intake ahead of the rear wheel: a low, deep NA1 opening
        # with its upper edge below the door shut line.
        intake_xz = [(-0.480, 0.620), (-0.720, 0.640), (-0.680, 0.455), (-0.550, 0.440)]
        # Recess the black back and join it to the real body opening with
        # cavity walls; a single protruding slab reads as a stuck-on decal.
        prism_from_2d(
            f"NSX_V2_Side_Intake_{side:+d}", intake_xz, "Y", side * 0.675, side * 0.681,
            col["Trim"], mat["black"],
        )
        for i, (x0, z0) in enumerate(intake_xz):
            x1, z1 = intake_xz[(i + 1) % len(intake_xz)]
            wall = []
            for j in range(9):
                t = j / 8
                x, z = lerp(x0, x1, t), lerp(z0, z1, t)
                outer = side_surface_y(x, z)
                wall.append([(x, side * outer, z), (x, side * 0.680, z)])
            grid_surface(f"NSX_V2_Intake_Cavity_{side:+d}_{i}", wall, col["Trim"], mat["black"])

        # Amber side marker.
        base.cube_object(f"NSX_V2_Side_Marker_{side:+d}", (1.045, side * side_surface_y(1.045, 0.565, 0.001), 0.565), (0.105, 0.005, 0.032), col["Lights"], mat["amber"], bevel=0.004)

        # Fuel cap on the left rear quarter.
        if side == -1:
            fx, fz = -1.560, 0.655
            fy = side * side_surface_y(fx, fz, 0.001)
            base.cylinder_object("NSX_V2_Fuel_Cap", (fx, fy, fz), 0.060, 0.005, "Y", col["Body"], mat["paint"], vertices=40)
            base.torus_object("NSX_V2_Fuel_Cap_Ring", (fx, fy - 0.001, fz), 0.061, 0.0015, "Y", col["Trim"], mat["black"], major_segments=40, minor_segments=6)


def build_greenhouse(col, mat, body):
    """Fill the glazing openings in the one-piece outer shell."""
    # Windscreen: the painted roof and A-pillars remain part of Body_Shell.
    rows = []
    for i in range(25):
        x = lerp(COWL_X, ROOF_FRONT_X, i / 24.0)
        hw = windshield_half_width(x)
        row = []
        for j in range(25):
            v = lerp(-1.0, 1.0, j / 24.0)
            z = windshield_center_z(x) - windshield_edge_drop(x) * v * v + 0.0015
            row.append((x, v * hw, z))
        rows.append(row)
    grid_surface("NSX_V2_Windshield", rows, col["Glass"], mat["glass"])

    # Rear hatch glass uses the same continuous deck slope as the shell.
    rows = []
    for i in range(25):
        x = lerp(ROOF_REAR_X, HATCH_END_X, i / 24.0)
        hw = rear_glass_half_width(x)
        row = []
        for j in range(25):
            v = lerp(-1.0, 1.0, j / 24.0)
            z = rear_glass_center_z(x) - rear_glass_edge_drop(x) * v * v + 0.0015
            row.append((x, v * hw, z))
        rows.append(row)
    grid_surface("NSX_V2_Rear_Glass", rows, col["Glass"], mat["rear_glass"])

    rear_boundary = (
        list(rows[-1])
        + [rows[i][-1] for i in range(len(rows) - 2, 0, -1)]
        + list(reversed(rows[0]))
        + [rows[i][0] for i in range(1, len(rows) - 1)]
    )
    make_polycurve("NSX_V2_Rear_Glass_Surround", rear_boundary, 0.0008, col["Trim"], mat["black"], cyclic=True)

    # Exactly one uninterrupted side-glass object per side.  The opening was
    # cut through the shell; this surface fills it without a second body skin.
    for side in (-1, 1):
        bottom, top = [], []
        for i in range(33):
            x = lerp(SIDE_GLASS_FRONT_BOTTOM_X, SIDE_GLASS_REAR_BOTTOM_X, i / 32.0)
            tx = side_window_top_x(x)
            bz = side_window_bottom_z(x) + 0.0015
            tz = side_window_top_z(x) + 0.0015
            by = greenhouse_side_y(x, bz)
            ty = greenhouse_side_y(tx, tz)
            bottom.append((x, side * (by + 0.0015), bz))
            top.append((tx, side * (ty + 0.0015), tz))

        rows = []
        front_edge = side_window_front_edge()
        rows.append([
            (x, side * (greenhouse_side_y(x, z) + 0.0015 + 0.002 * math.sin(math.pi * j / 8.0)), z)
            for j, (x, z) in enumerate(front_edge)
        ])
        for i in range(1, 33):
            bx, by, bz = bottom[i]
            tx, ty, tz = top[i]
            row = []
            for j in range(9):
                t = j / 8.0
                x = lerp(bx, tx, t)
                z = lerp(bz, tz, t)
                y = greenhouse_side_y(x, z) + 0.0015 + 0.002 * math.sin(math.pi * t)
                row.append((x, side * y, z))
            rows.append(row)
        grid_surface(f"NSX_V2_Side_Glass_{side:+d}", rows, col["Glass"], mat["glass"])
        trim_boundary = rows[0] + [row[-1] for row in rows[1:]] + [row[0] for row in reversed(rows[1:-1])]
        make_polycurve(f"NSX_V2_Window_Surround_{side:+d}", [(x, y - side * 0.002, z) for x, y, z in trim_boundary], 0.0008, col["Trim"], mat["black"])

        # Low, teardrop-like mirrors rather than spherical eggs on stalks.
        stalk = make_polycurve(
            f"NSX_V2_Mirror_Stalk_{side:+d}",
            [(0.650, side * 0.770, 0.825), (0.620, side * 0.840, 0.850)],
            0.011, col["Trim"], mat["black"],
        )
        stalk["exclude_from_body_dimensions"] = True
        shell = base.uv_sphere_object(
            f"NSX_V2_Mirror_{side:+d}", (0.610, side * 0.875, 0.865),
            (0.125, 0.043, 0.026), col["Body"], mat["paint"], segments=28, rings=14,
        )
        shell["exclude_from_body_dimensions"] = True
        mirror_glass = base.uv_sphere_object(
            f"NSX_V2_Mirror_Glass_{side:+d}", (0.500, side * 0.877, 0.865),
            (0.008, 0.036, 0.021), col["Glass"], mat["chrome"], segments=24, rings=12,
        )
        mirror_glass["exclude_from_body_dimensions"] = True

    # Windscreen edge trim and wiper.
    header = []
    windscreen_base = []
    for i in range(25):
        v = lerp(-1.0, 1.0, i / 24.0)
        hw = roof_half_width(ROOF_FRONT_X) - WINDSHIELD_TOP_INSET
        header.append((ROOF_FRONT_X, v * hw, windshield_center_z(ROOF_FRONT_X) - windshield_edge_drop(ROOF_FRONT_X) * v * v + 0.0015))
        windscreen_base.append((COWL_X, v * WINDSHIELD_BASE_HALF_W, windshield_center_z(COWL_X) - 0.008 * v * v + 0.0015))
    make_polycurve("NSX_V2_Windshield_Header", header, 0.0008, col["Trim"], mat["black"])
    make_polycurve("NSX_V2_Windshield_Base", windscreen_base, 0.0008, col["Trim"], mat["black"])
    for side in (-1, 1):
        edge = []
        for i in range(20):
            u = i / 19.0
            x = lerp(COWL_X, ROOF_FRONT_X, u)
            hw = windshield_half_width(x)
            edge.append((x, side * hw, windshield_center_z(x) - windshield_edge_drop(x) + 0.0015))
        make_polycurve(f"NSX_V2_Windshield_Side_Trim_{side:+d}", edge, 0.0008, col["Trim"], mat["black"])

    wiper_z = windshield_center_z(0.735) + 0.004
    make_polycurve("NSX_V2_Wiper", [(0.735, -0.50, wiper_z), (0.725, -0.08, wiper_z + 0.010), (0.720, 0.30, wiper_z + 0.004)], 0.0025, col["Trim"], mat["black"])

    # Rear-window slats remain thin inserts in the glass, not body layers.
    for i in range(5):
        u0 = 0.38 + i * 0.085
        u1 = u0 + 0.006
        rows = []
        for u in (u0, u1):
            x = lerp(ROOF_REAR_X, HATCH_END_X, u)
            hw = rear_glass_half_width(x)
            pts = []
            for j in range(17):
                v = lerp(-0.92, 0.92, j / 16.0)
                z = rear_glass_center_z(x) - rear_glass_edge_drop(x) * v * v + 0.004
                pts.append((x, v * hw, z))
            rows.append(pts)
        grid_surface(f"NSX_V2_Rear_Slat_{i+1}", rows, col["Trim"], mat["black"])

def build_rear_details(col, mat):
    # Full-width NA1 tail lamp bar in a real rear opening, with closed lenses.
    # All three layers follow the curved tail surface; flat prisms disappear
    # into the body toward their outboard ends.
    def rear_strip(name, y0, y1, z0, z1, collection, material, offset=0.003):
        rows = []
        for z in (z0, z1):
            row = []
            for i in range(41):
                y = lerp(y0, y1, i / 40)
                row.append((rear_face_x(y, z) - offset, y, z))
            rows.append(row)
        grid_surface(name, rows, collection, material)

    rear_strip("NSX_V2_Tail_Bar", -0.790, 0.790, 0.720, 0.780, col["Trim"], mat["black"], 0.003)
    for side in (-1, 1):
        rear_strip(f"NSX_V2_Tail_Lens_{side:+d}", side * 0.045, side * 0.720, 0.732, 0.768, col["Lights"], mat["tail"], 0.005)
        rear_strip(f"NSX_V2_Rear_Indicator_{side:+d}", side * 0.722, side * 0.777, 0.732, 0.768, col["Lights"], mat["amber"], 0.005)
    badge_x = rear_face_x(0.0, 0.762)
    base.text_object("NSX_V2_Rear_Badge", "NSX", (badge_x - 0.0002, 0.0, 0.690), 0.044, (math.pi / 2, 0, -math.pi / 2), col["Trim"], mat["plate"], extrude=0.0001)
    plate_x = rear_face_x(0.0, 0.455)
    base.cube_object("NSX_V2_Rear_Plate", (plate_x + 0.00025, 0.0, 0.455), (0.0005, 0.300, 0.085), col["Trim"], mat["plate"], bevel=0.001)
    valance_rows = []
    for z in (0.205, 0.365):
        valance_rows.append([(rear_face_x(y, z) - 0.006, y, z) for y in [lerp(-0.72, 0.72, i / 32) for i in range(33)]])
    grid_surface("NSX_V2_Rear_Valance", valance_rows, col["Trim"], mat["black"])

    for side in (-1, 1):
        base.cylinder_object(f"NSX_V2_Exhaust_Tip_{side:+d}", (-2.205, side * 0.520, 0.315), 0.043, 0.020, "X", col["Trim"], mat["chrome"], vertices=40, cap=False)
        base.cylinder_object(f"NSX_V2_Exhaust_Inner_{side:+d}", (-2.214, side * 0.520, 0.315), 0.035, 0.002, "X", col["Trim"], mat["black"], vertices=32)

    diffuser_rows = []
    for z in (0.150, 0.210):
        diffuser_rows.append([(rear_face_x(y, z) - 0.006, y, z) for y in [lerp(-0.700, 0.700, i / 28) for i in range(29)]])
    grid_surface("NSX_V2_Rear_Diffuser", diffuser_rows, col["Trim"], mat["black"])

    # A narrow painted lip follows the tail surface instead of forming a broad,
    # white-catching spoiler slab in rear three-quarter light.
    lip = []
    for i in range(33):
        y = lerp(-0.650, 0.650, i / 32)
        x = -2.075 + 0.040 * (abs(y) / 0.650) ** 2
        lip.append((x, y, top_surface_z(x, y) + 0.004))
    make_polycurve("NSX_V2_Rear_Spoiler", lip, 0.0015, col["Trim"], mat["black"])

    # Engine cover and louvres.
    base.cube_object("NSX_V2_Engine_Cover", (-1.835, 0.0, top_surface_z(-1.835, 0.0) + 0.002), (0.300, 0.680, 0.003), col["Body"], mat["paint"], bevel=0.012)
    for i in range(7):
        x = -1.700 - i * 0.052
        base.cube_object(f"NSX_V2_Engine_Louvre_{i+1}", (x, 0.0, top_surface_z(x, 0.0) + 0.009), (0.022, 0.735, 0.008), col["Trim"], mat["black"], bevel=0.003)


def build_wheel(name, axle_x, side, track, tyre_radius, tyre_width, col, mat):
    coll = col["Wheels"]
    cy = side * track / 2
    cz = tyre_radius
    profile = [
        (-0.78, base.RIM_RADIUS), (-0.94, base.RIM_RADIUS + 0.020), (-1.00, 0.240),
        (-0.96, 0.268), (-0.82, tyre_radius - 0.016), (-0.55, tyre_radius),
        (0.55, tyre_radius), (0.82, tyre_radius - 0.016), (0.96, 0.268),
        (1.00, 0.240), (0.94, base.RIM_RADIUS + 0.020), (0.78, base.RIM_RADIUS),
    ]
    seg = 72
    verts = []
    for axial, radial in profile:
        for i in range(seg):
            a = math.tau * i / seg
            verts.append((axle_x + radial * math.cos(a), cy + side * axial * tyre_width * 0.5, cz + radial * math.sin(a)))
    faces = []
    for p in range(len(profile)):
        np = (p + 1) % len(profile)
        for i in range(seg):
            ni = (i + 1) % seg
            faces.append((p * seg + i, p * seg + ni, np * seg + ni, np * seg + i))
    tyre = base.mesh_object(name + "_Tyre", verts, faces, coll, mat["rubber"], smooth=True, recalc=True)
    tyre["axle_x"] = axle_x
    tyre["track"] = track
    tyre["tyre_radius"] = tyre_radius

    face_y = cy + side * (tyre_width * 0.5 - 0.018)
    base.cylinder_object(name + "_Barrel", (axle_x, face_y - side * 0.035, cz), 0.186, 0.050, "Y", coll, mat["black"], vertices=56)
    base.torus_object(name + "_Rim_Lip", (axle_x, face_y, cz), 0.183, 0.009, "Y", coll, mat["silver"], major_segments=56, minor_segments=10)
    base.cylinder_object(name + "_Brake_Disc", (axle_x, face_y - side * 0.027, cz), 0.145, 0.012, "Y", coll, mat["brake"], vertices=48)
    base.cube_object(name + "_Caliper", (axle_x - 0.103, face_y - side * 0.028, cz + 0.025), (0.065, 0.038, 0.115), coll, mat["caliper"], bevel=0.010)

    for k in range(5):
        a = math.pi / 2 + math.tau * k / 5
        ca, sa = math.cos(a), math.sin(a)
        r0, r1, w0, w1, thick = 0.038, 0.181, 0.020, 0.034, 0.023
        sv = []
        for yo in (-thick / 2, thick / 2):
            for r, w in ((r0, w0), (r1, w1)):
                for sgn in (-1, 1):
                    sv.append((axle_x + r * ca - sgn * w * sa, face_y + yo, cz + r * sa + sgn * w * ca))
        sf = [(0, 1, 5, 4), (2, 3, 7, 6), (1, 3, 7, 5), (0, 2, 6, 4), (0, 1, 3, 2), (4, 5, 7, 6)]
        base.mesh_object(f"{name}_Spoke_{k+1}", sv, sf, coll, mat["silver"], smooth=False, recalc=True)

    base.cylinder_object(name + "_Hub", (axle_x, face_y + side * 0.004, cz), 0.047, 0.028, "Y", coll, mat["silver"], vertices=32)
    base.cylinder_object(name + "_Center_Cap", (axle_x, face_y + side * 0.020, cz), 0.022, 0.007, "Y", coll, mat["red"], vertices=28)
    return tyre


def build_cabin_tub(col, mat):
    """Line the deep cabin opening so no yellow boolean shelf shows through glass."""
    c = col["Interior"]
    rounded_prism(
        "NSX_V2_Cabin_Tub_Floor", (-0.165, 0.0), (1.080, 0.820), 0.080,
        "Z", 0.290, 0.370, c, mat["black"],
    )

    def closed_strip(name, rows):
        verts = [p for row in rows for p in row]
        n = len(rows[0])
        faces = []
        for r in range(len(rows) - 1):
            for k in range(n):
                k2 = (k + 1) % n
                a, b = r * n, (r + 1) * n
                faces.append((a + k, a + k2, b + k2, b + k))
        faces.append(tuple(range(n - 1, -1, -1)))
        faces.append(tuple((len(rows) - 1) * n + k for k in range(n)))
        return base.mesh_object(name, verts, faces, c, mat["interior"], smooth=True, recalc=True)

    for side in (-1, 1):
        rows = []
        for i in range(41):
            x = lerp(-1.150, 0.620, i / 40)
            ztop = belt_z(x) + 0.001
            outer = side * 0.670
            inner = side * 0.570
            rows.append([
                (x, outer, 0.295), (x, outer, ztop),
                (x, inner, ztop), (x, inner, 0.295),
            ])
        closed_strip(f"NSX_V2_Cabin_Tub_Side_{side:+d}", rows)

    base.cube_object("NSX_V2_Cabin_Tub_Front", (0.780, 0.0, 0.540), (0.060, 1.460, 0.400), c, mat["interior"], bevel=0.012)
    base.cube_object("NSX_V2_Cabin_Tub_Rear", (-1.075, 0.0, 0.545), (0.070, 1.460, 0.500), c, mat["interior"], bevel=0.012)


def build_interior(col, mat):
    c = col["Interior"]
    base.cube_object("NSX_V2_Interior_Floor", (0.0, 0.0, 0.245), (2.15, 1.30, 0.050), c, mat["black"])
    base.cube_object("NSX_V2_Dashboard", (0.490, 0.0, 0.625), (0.280, 1.28, 0.160), c, mat["interior"], bevel=0.030)
    base.cube_object("NSX_V2_Console", (0.050, 0.0, 0.575), (0.650, 0.170, 0.130), c, mat["interior"], bevel=0.020)
    base.torus_object("NSX_V2_Steering_Wheel", (0.300, -0.355, 0.720), 0.160, 0.018, "X", c, mat["interior"], major_segments=40, minor_segments=10)
    base.cylinder_object("NSX_V2_Steering_Column", (0.385, -0.355, 0.720), 0.028, 0.160, "X", c, mat["black"], vertices=20)
    for side in (-1, 1):
        base.cube_object(f"NSX_V2_Seat_Cushion_{side:+d}", (-0.045, side * 0.350, 0.535), (0.500, 0.400, 0.105), c, mat["interior"], bevel=0.035)
        base.cube_object(f"NSX_V2_Seat_Back_{side:+d}", (-0.295, side * 0.350, 0.725), (0.120, 0.400, 0.430), c, mat["interior"], bevel=0.035, rotation=(0, -0.10, 0))
        base.cube_object(f"NSX_V2_Headrest_{side:+d}", (-0.310, side * 0.350, 0.930), (0.090, 0.235, 0.135), c, mat["interior"], bevel=0.028)


def make_cameras():
    return {
        "front": base.make_camera("Camera_V2_Front", (7, 0, 0.62), (0, 0, 0.62), ortho_scale=2.55),
        "rear": base.make_camera("Camera_V2_Rear", (-7, 0, 0.62), (0, 0, 0.62), ortho_scale=2.55),
        "side": base.make_camera("Camera_V2_Side", (0, 7, 0.62), (0, 0, 0.62), ortho_scale=4.95),
        "top": base.make_camera("Camera_V2_Top", (0, 0, 7), (0, 0, 0), ortho_scale=4.95, up_hint=(1, 0, 0)),
        "3q": base.make_camera("Camera_V2_ThreeQuarter", (5.5, -6.0, 2.35), (0, 0, 0.55), lens=58),
        "rear3q": base.make_camera("Camera_V2_RearThreeQuarter", (-5.6, -5.8, 2.25), (0, 0, 0.55), lens=58),
    }


def seal_open_surfaces():
    """Give every remaining sheet mesh a real thickness and closed rim."""
    for obj in list(bpy.context.scene.objects):
        if obj.type != "MESH":
            continue
        bm = bmesh.new()
        bm.from_mesh(obj.data)
        has_boundary = any(edge.is_boundary for edge in bm.edges)
        bm.free()
        if not has_boundary:
            continue
        if "Glass" in obj.name or "Windshield" in obj.name:
            thickness = 0.003
        elif "Arch_Liner" in obj.name:
            thickness = 0.004
        elif "Front_Splitter" in obj.name:
            thickness = 0.008
        elif "Roof" in obj.name:
            thickness = 0.006
        elif "Rear_Slat" in obj.name:
            thickness = 0.001
        elif "Exhaust_Tip" in obj.name:
            thickness = 0.003
        else:
            thickness = 0.002
        base.solidify_object(obj, thickness, offset=-1.0 if ("Roof" in obj.name or "Front_Splitter" in obj.name) else 0.0)


def collect_body_objects():
    return [
        o for o in bpy.context.scene.objects
        if any(c.name in {"Body", "Glass", "Trim", "Lights"} for c in o.users_collection)
        and not bool(o.get("exclude_from_body_dimensions", False))
    ]


def collect_model_objects():
    return [o for o in bpy.context.scene.objects if any(c.name in COLLECTION_NAMES for c in o.users_collection)]


def measure(body):
    bpy.context.view_layer.update()
    bmin, bmax = base.world_bounds(collect_body_objects())
    amin, amax = base.world_bounds(collect_model_objects())
    wheels = [o for o in collect_model_objects() if o.name.startswith("NSX_V2_Wheel_") and o.name.endswith("_Tyre")]
    centers = {o.name: (float(o["axle_x"]), float(o["track"]), float(o["tyre_radius"])) for o in wheels}
    front_x = sorted({round(v[0], 6) for k, v in centers.items() if "Front" in k})
    rear_x = sorted({round(v[0], 6) for k, v in centers.items() if "Rear" in k})
    front_t = sorted({round(v[1], 6) for k, v in centers.items() if "Front" in k})
    rear_t = sorted({round(v[1], 6) for k, v in centers.items() if "Rear" in k})
    measured = {
        "length": bmax.x - bmin.x,
        "width_excluding_mirrors": bmax.y - bmin.y,
        "height": bmax.z,
        "wheelbase": front_x[0] - rear_x[0],
        "front_track": front_t[0],
        "rear_track": rear_t[0],
        "ground_clearance": bmin.z,
    }
    arch_checks = {}
    for label, axle, cz in (("Front", FRONT_AXLE_X, FRONT_TYRE_R), ("Rear", REAR_AXLE_X, REAR_TYRE_R)):
        for side in (-1, 1):
            origin = Vector((axle, side * 1.5, cz))
            direction = Vector((0, -side, 0))
            hit, loc, normal, index = body.ray_cast(origin, direction, distance=3.0)
            arch_checks[f"{label}_{side:+d}_center_clear"] = not hit
    return {
        "target": TARGET,
        "measured": measured,
        "delta": {k: measured[k] - TARGET[k] for k in TARGET},
        "body_envelope_min": list(bmin),
        "body_envelope_max": list(bmax),
        "full_model_min": list(amin),
        "full_model_max": list(amax),
        "full_model_dimensions": list(amax - amin),
        "wheel_centers": centers,
        "wheel_arch_center_rays_clear": arch_checks,
        "collection_counts": {n: len([o for o in bpy.context.scene.objects if any(c.name == n for c in o.users_collection)]) for n in COLLECTION_NAMES},
    }


def render_views(scene, cameras, views):
    CHECK_DIR.mkdir(parents=True, exist_ok=True)
    names = {"front": "v2-ortho-front.png", "rear": "v2-ortho-rear.png", "side": "v2-ortho-side.png", "top": "v2-ortho-top.png", "3q": "v2-3q-front.png", "rear3q": "v2-3q-rear.png"}
    for view in views:
        scene.camera = cameras[view]
        if view in {"3q", "rear3q"}:
            scene.render.resolution_x, scene.render.resolution_y = 1400, 900
        else:
            scene.render.resolution_x, scene.render.resolution_y = 1200, 1200
        scene.render.filepath = str(CHECK_DIR / names[view])
        bpy.ops.render.render(write_still=True)


def parse_args():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    p = argparse.ArgumentParser()
    p.add_argument("--no-render", action="store_true")
    p.add_argument("--views", nargs="+", default=["front", "rear", "side", "top", "3q", "rear3q"], choices=["front", "rear", "side", "top", "3q", "rear3q"])
    return p.parse_args(argv)


def main():
    args = parse_args()
    base.reset_scene()
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    CHECK_DIR.mkdir(parents=True, exist_ok=True)
    col = {n: base.make_collection(n) for n in COLLECTION_NAMES}
    mat = make_materials()
    body = build_body(col, mat)
    build_arch_liners(col, mat, body)
    build_hood_and_nose(col, mat)
    build_side_details(col, mat, body)
    build_greenhouse(col, mat, body)
    build_rear_details(col, mat)
    for side in (-1, 1):
        build_wheel(f"NSX_V2_Wheel_Front_{side:+d}", FRONT_AXLE_X, side, FRONT_TRACK, FRONT_TYRE_R, FRONT_TYRE_W, col, mat)
        build_wheel(f"NSX_V2_Wheel_Rear_{side:+d}", REAR_AXLE_X, side, REAR_TRACK, REAR_TYRE_R, REAR_TYRE_W, col, mat)
    build_interior(col, mat)
    build_cabin_tub(col, mat)
    seal_open_surfaces()
    scene, _ = base.build_studio()
    cameras = make_cameras()
    base.set_render_settings(scene)
    scene.camera = cameras["3q"]
    scene.unit_settings.system = "METRIC"
    scene.unit_settings.scale_length = 1.0
    scene["vehicle"] = "Honda NSX NA1, 1990 - procedural v2"
    scene["coordinate_convention"] = "X front +, Y lateral, Z up, ground Z=0"
    scene["reference_file"] = "NSX/REFERENCES.md"
    scene["dimension_targets_json"] = json.dumps(TARGET, sort_keys=True)
    bpy.context.view_layer.update()
    report = measure(body)
    report["blender_version"] = bpy.app.version_string
    bpy.ops.wm.save_as_mainfile(filepath=str(BLEND_PATH))
    JSON_REPORT_PATH.write_text(json.dumps(report, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    lines = ["Honda NSX NA1 v2 - real-scale procedural model", "=" * 52, f"Saved: {BLEND_PATH}", ""]
    lines.append(f"{'Dimension':<28}{'Target':>12}{'Measured':>12}{'Delta':>12}")
    for k in TARGET:
        lines.append(f"{k:<28}{TARGET[k]:>12.6f}{report['measured'][k]:>12.6f}{report['delta'][k]:>+12.6f}")
    lines += ["", f"Body min: {report['body_envelope_min']}", f"Body max: {report['body_envelope_max']}", f"Full model dimensions: {report['full_model_dimensions']}", "", "Wheel-arch centre rays clear:"]
    lines += [f"  {k}: {v}" for k, v in report["wheel_arch_center_rays_clear"].items()]
    lines += ["", "This is a reference-driven procedural approximation, not as-built CAD."]
    TXT_REPORT_PATH.write_text("\n".join(lines) + "\n", encoding="utf-8")
    if not args.no_render:
        render_views(scene, cameras, args.views)
    print("\n".join(lines))


if __name__ == "__main__":
    main()
