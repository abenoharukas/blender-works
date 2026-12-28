#!/usr/bin/env python3
"""Reference-driven procedural 1990 Honda NSX NA1 (v3).

The v3 body is rebuilt from the supplied four-view drawings: a long low hood,
rearward cabin, flat front/rear fascias, tightly drawn wheel arches and the
NA1 full-width tail-lamp bar.  All dimensions are metres.

Run from the repository root:
    blender --background --factory-startup --python-exit-code 1 --python NSX/build_nsx_v3.py
"""

from __future__ import annotations

import argparse
import json
import math
import subprocess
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
BLEND_PATH = OUT_DIR / "nsx_na1_v3.blend"
JSON_REPORT_PATH = CHECK_DIR / "nsx_v3_dimensions_report.json"
TXT_REPORT_PATH = CHECK_DIR / "nsx_v3_dimensions_report.txt"

TARGET = {
    "length": 4.430,
    "width_excluding_mirrors": 1.810,
    "height": 1.170,
    "wheelbase": 2.530,
    "front_track": 1.510,
    "rear_track": 1.530,
    "ground_clearance": 0.135,
}

FRONT_AXLE_X = 1.265
REAR_AXLE_X = -1.265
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
ROOF_APEX_X = 0.100
ROOF_FRONT_X = 0.620
ROOF_REAR_X = -0.400
COWL_X = 1.135
HOOD_FRONT_X = 2.160
HOOD_CENTER_HALF_W = 0.270
POPUP_REAR_X = 1.500
POPUP_FRONT_X = 1.960
HATCH_END_X = -0.950
ARCH_F_RADIUS = 0.355
ARCH_R_RADIUS = 0.365
SIDE_GLASS_FRONT_X = 0.980
SIDE_GLASS_REAR_X = -0.650
SIDE_GLASS_TOP_FRONT_X = 0.620
SIDE_GLASS_TOP_REAR_X = -0.400
RIM_RADIUS = 0.1905

COLLECTION_NAMES = ("Body", "Glass", "Wheels", "Trim", "Interior", "Lights")

# x, maximum half width, deck centre height, fender/shoulder height, underside
# The deck centre is deliberately lower than the fender crowns.  This is the
# main correction over v2, whose hood read as a rounded box.
STATION_KEYS = [
    (-2.215, 0.840, 0.780, 0.835, 0.220),
    (-2.110, 0.860, 0.805, 0.855, 0.180),
    (-1.940, 0.890, 0.820, 0.865, 0.145),
    (-1.700, 0.905, 0.835, 0.880, 0.135),
    (-1.265, 0.905, 0.825, 0.885, 0.135),
    (-0.950, 0.900, 0.810, 0.885, 0.135),
    (-0.620, 0.860, 0.780, 0.840, 0.135),
    (-0.250, 0.840, 0.755, 0.820, 0.135),
    (0.150, 0.835, 0.750, 0.815, 0.135),
    (0.450, 0.850, 0.785, 0.840, 0.135),
    (0.600, 0.880, 0.799, 0.860, 0.140),
    (0.720, 0.880, 0.798, 0.850, 0.140),
    (0.750, 0.895, 0.795, 0.840, 0.140),
    (1.050, 0.905, 0.780, 0.820, 0.140),
    (1.330, 0.905, 0.765, 0.810, 0.140),
    (1.620, 0.900, 0.750, 0.785, 0.145),
    (1.880, 0.865, 0.730, 0.755, 0.155),
    (2.000, 0.825, 0.716, 0.742, 0.170),
    (2.060, 0.795, 0.704, 0.734, 0.185),
    (2.130, 0.770, 0.697, 0.732, 0.205),
    (2.160, 0.755, 0.694, 0.730, 0.215),
    (2.215, 0.770, 0.690, 0.735, 0.250),
]


def clamp(v: float, lo: float, hi: float) -> float:
    return max(lo, min(hi, v))


def lerp(a: float, b: float, t: float) -> float:
    return a + (b - a) * t


def station_value(x: float, column: int) -> float:
    return base.pchip([(row[0], row[column]) for row in STATION_KEYS], x)


def half_width(x: float) -> float:
    return station_value(x, 1)


def deck_center_z(x: float) -> float:
    value = station_value(x, 2)
    if COWL_X <= x <= HOOD_FRONT_X:
        # PCHIP can overshoot closely spaced cowl stations.  The hood has a
        # strictly falling centreline, so use one shared monotonic deck profile
        # for both the shell and the separately measurable centre panel.
        u = clamp((x - COWL_X) / (HOOD_FRONT_X - COWL_X), 0.0, 1.0)
        rear = station_value(COWL_X, 2)
        front = station_value(HOOD_FRONT_X, 2)
        return lerp(front, rear, (1.0 - u) ** 1.12)
    return value


def shoulder_z(x: float) -> float:
    return station_value(x, 3)


def bottom_z(x: float) -> float:
    return station_value(x, 4)


def top_surface_z(x: float, y: float) -> float:
    hw = half_width(x)
    sh = shoulder_z(x)
    dc = deck_center_z(x)
    s = clamp(abs(y) / hw, 0.0, 1.0)
    # Smooth, broad fender crowns with a short shoulder break.  The hood deck
    # stays flat through its central portion; the hard-looking part is the
    # curvature transition, not a stack of separate raised panels.
    rise = base.smoothstep(0.46, 0.76, s)
    drop = base.smoothstep(0.78, 1.0, s)
    result = lerp(dc + 0.004, sh + 0.010, rise) - 0.040 * drop
    fender = math.exp(-((x - FRONT_AXLE_X) / 0.390) ** 2) + math.exp(-((x - REAR_AXLE_X) / 0.410) ** 2)
    crown = math.sin(math.pi * clamp((s - 0.38) / 0.62, 0.0, 1.0)) ** 2
    rear_weight = base.smoothstep(0.0, 1.0, clamp((-x - 0.850) / 0.750, 0.0, 1.0))
    rear_haunch = 0.028 * math.exp(-((s - 0.790) / 0.190) ** 2) * rear_weight
    tail_fade = 1.0 - base.smoothstep(0.0, 1.0, clamp((-x - 1.930) / 0.170, 0.0, 1.0))
    rear_dish = -0.006 * (1.0 - s * s) * rear_weight
    return result + 0.026 * fender * crown + rear_haunch * tail_fade + rear_dish


def front_face_x(y: float, z: float) -> float:
    # Broad, softly crowned bumper planes transition into a raked lamp/nose
    # surface.  Keeping the curvature analytic makes the cap and body seam
    # coincide instead of reading as a separate plate bolted onto the hood.
    lateral = clamp(abs(y) / 0.820, 0.0, 1.0)
    t = clamp((z - 0.250) / 0.530, 0.0, 1.0)
    bumper = FRONT_TIP_X - 0.055 * lateral ** 2 - 0.025 * lateral ** 4
    # The NA1 nose has a identifiable bumper shoulder below the lamps and a
    # raked upper plane above it.  Keep the break in the analytic fascia so the
    # cap, openings and bezels all follow the same hard-surface geometry.
    rake = 0.175 * clamp((t - 0.47) / 0.53, 0.0, 1.0)
    bumper_step = 0.018 * math.exp(-((z - 0.500) / 0.020) ** 2) * (1.0 - lateral ** 4)
    fender_ridge = 0.016 * math.exp(-((lateral - 0.62) / 0.090) ** 2) * base.smoothstep(0.35, 0.55, t) * (1.0 - base.smoothstep(0.86, 1.0, t))
    corner = 0.060 * lateral ** 6 * base.smoothstep(0.22, 1.0, t)
    fender_bulge = 0.064 * math.exp(-((lateral - 0.68) / 0.18) ** 2) * math.exp(-((z - 0.680) / 0.120) ** 2)
    centre_recess = 0.024 * (1.0 - lateral ** 2) * t ** 2
    return min(FRONT_TIP_X, bumper - rake + bumper_step - fender_ridge - corner + fender_bulge - centre_recess)


def rear_face_x(y: float, z: float) -> float:
    lateral = clamp(abs(y) / 0.840, 0.0, 1.0)
    t = clamp((z - 0.250) / 0.520, 0.0, 1.0)
    centre_recess = -0.012 * (1.0 - lateral ** 2) * t
    haunch = 0.032 * math.exp(-((lateral - 0.78) / 0.18) ** 2) * t
    upper_taper = 0.035 * lateral ** 2 * base.smoothstep(0.55, 1.0, t)
    belt_recess = 0.012 * math.exp(-((z - 0.680) / 0.050) ** 2) * (1.0 - lateral ** 2)
    lower_tuck = 0.014 * (1.0 - base.smoothstep(0.300, 0.500, z)) * (1.0 - lateral ** 2)
    return max(REAR_TIP_X, REAR_TIP_X + 0.100 * t ** 1.20 + 0.050 * lateral ** 2.4 + centre_recess + haunch + upper_taper - belt_recess - lower_tuck)


def roof_center_z(x: float) -> float:
    x = clamp(x, ROOF_REAR_X, ROOF_FRONT_X)
    if x >= ROOF_APEX_X:
        t = (x - ROOF_APEX_X) / (ROOF_FRONT_X - ROOF_APEX_X)
        return ROOF_APEX_Z - 0.055 * t * t
    t = (ROOF_APEX_X - x) / (ROOF_APEX_X - ROOF_REAR_X)
    return ROOF_APEX_Z - 0.055 * t * t


def roof_half_width(x: float) -> float:
    t = clamp((ROOF_FRONT_X - x) / (ROOF_FRONT_X - ROOF_REAR_X), 0.0, 1.0)
    return lerp(0.560, 0.535, t)


def roof_edge_z(x: float) -> float:
    return roof_center_z(x) - 0.060


def belt_z(x: float) -> float:
    return shoulder_z(x) - 0.045


def belt_y(x: float) -> float:
    return half_width(x) - 0.030


def greenhouse_side_y(x: float, z: float) -> float:
    by = belt_y(x)
    ry = roof_half_width(clamp(x, ROOF_REAR_X, ROOF_FRONT_X))
    bz = belt_z(x)
    tz = roof_edge_z(clamp(x, ROOF_REAR_X, ROOF_FRONT_X))
    t = clamp((z - bz) / max(tz - bz, 1e-4), 0.0, 1.0)
    return lerp(by, ry, t) + 0.022 * math.sin(math.pi * t)


def body_ring(x: float) -> list[tuple[float, float]]:
    hw = half_width(x)
    sh = shoulder_z(x)
    dc = deck_center_z(x)
    zb = bottom_z(x)
    zmid = max(0.500, zb + 0.245)
    end_taper = clamp((abs(x) - 1.750) / 0.465, 0.0, 1.0)
    door_weight = clamp(1.0 - abs(x + 0.020) / 0.560, 0.0, 1.0)
    front_fender = math.exp(-((x - FRONT_AXLE_X) / 0.390) ** 2)
    rear_haunch = math.exp(-((x + 1.200) / 0.520) ** 2)
    shoulder_y = hw * lerp(0.985, 0.975, end_taper) + 0.006 * front_fender + 0.010 * rear_haunch
    upper_y = hw * lerp(1.000, 0.990, end_taper)
    belt_y = hw * (0.985 - 0.010 * door_weight - 0.006 * rear_haunch)
    crease_y = min(hw, hw * (0.965 - 0.020 * door_weight) + 0.008 * front_fender + 0.018 * rear_haunch)
    character_y = min(hw, hw * (1.025 - 0.006 * door_weight) + 0.006 * front_fender + 0.008 * rear_haunch)
    side_mid_y = min(hw, hw * (1.010 + 0.001 * door_weight) + 0.006 * front_fender + 0.008 * rear_haunch)
    mid_y = hw * (0.960 - 0.010 * door_weight) + 0.012 * front_fender + 0.024 * rear_haunch
    top_fractions = (0.0, 0.04, 0.08, 0.12, 0.16, 0.20, 0.24, 0.28, 0.32, 0.36, 0.40, 0.44, 0.48, 0.52, 0.56, 0.60, 0.64, 0.68, 0.72, 0.76, 0.80, 0.84, 0.88, 0.91, 0.94, 0.96, 0.98)
    half = [
        (0.0, dc),
        *[(fraction * hw, top_surface_z(x, fraction * hw)) for fraction in top_fractions[1:]],
        (shoulder_y, top_surface_z(x, shoulder_y)),
        (upper_y, sh - 0.035),
        (belt_y, lerp(sh - 0.035, zmid, 0.28)),
        (crease_y, lerp(sh - 0.075, zmid, 0.64)),
        (character_y, lerp(sh - 0.075, zmid, 0.70)),
        (side_mid_y, lerp(sh - 0.075, zmid, 0.76)),
        (mid_y, zmid),
        (hw * 0.950, zb + 0.165),
        (hw * 0.930, zb + 0.070),
        (hw * 0.910, zb + 0.012),
        (0.0, zb),
    ]
    return half + [(-y, z) for y, z in reversed(half[1:-1])]


def make_materials() -> dict[str, bpy.types.Material]:
    return {
        "paint": base.make_material("NSX_V3_Sunscape_Yellow", (1.0, 0.58, 0.003), metallic=0.12, roughness=0.27, coat=0.45),
        "black": base.make_material("NSX_V3_Black_Trim", (0.003, 0.004, 0.005), roughness=0.48, specular=0.16),
        "seam": base.make_material("NSX_V3_Panel_Seam", (0.045, 0.032, 0.012), roughness=0.62, specular=0.10),
        "well": base.make_material("NSX_V3_Wheel_Well_Black", (0.0006, 0.0007, 0.0008), roughness=0.96, specular=0.04),
        "rubber": base.make_material("NSX_V3_Rubber", (0.008, 0.009, 0.010), roughness=0.84),
        "glass": base.make_material("NSX_V3_Smoked_Glass", (0.004, 0.008, 0.012), metallic=0.0, roughness=0.10, alpha=1.0, transmission=0.0, coat=0.40, specular=0.32),
        "rear_glass": base.make_material("NSX_V3_Rear_Glass", (0.004, 0.008, 0.012), metallic=0.0, roughness=0.16, alpha=1.0, transmission=0.0, coat=0.30, specular=0.32),
        "silver": base.make_material("NSX_V3_Wheel_Silver", (0.58, 0.61, 0.64), metallic=0.55, roughness=0.26, coat=0.20),
        "chrome": base.make_material("NSX_V3_Chrome", (0.76, 0.79, 0.82), metallic=1.0, roughness=0.16),
        "brake": base.make_material("NSX_V3_Brake_Disc", (0.18, 0.19, 0.20), metallic=0.92, roughness=0.38),
        "caliper": base.make_material("NSX_V3_Caliper_Red", (0.58, 0.012, 0.006), metallic=0.30, roughness=0.28),
        "tail": base.make_material("NSX_V3_Tail_Lens", (0.42, 0.0015, 0.002), roughness=0.12, coat=0.80, emission=(1.0, 0.003, 0.001), emission_strength=0.32),
        "amber": base.make_material("NSX_V3_Amber_Lens", (0.92, 0.17, 0.001), roughness=0.13, coat=0.72, emission=(1.0, 0.09, 0.001), emission_strength=0.22),
        "headlight": base.make_material("NSX_V3_Headlight_Lens", (0.055, 0.070, 0.085), metallic=0.32, roughness=0.10, coat=0.85, specular=0.55),
        "projector": base.make_material("NSX_V3_Headlight_Projector", (0.62, 0.70, 0.78), metallic=0.82, roughness=0.12, coat=0.55),
        "interior": base.make_material("NSX_V3_Interior", (0.010, 0.011, 0.013), roughness=0.58),
        "plate": base.make_material("NSX_V3_Plate", (0.82, 0.83, 0.80), roughness=0.40),
        "red": base.make_material("NSX_V3_Honda_Red", (0.52, 0.006, 0.003), roughness=0.28, coat=0.55),
    }


def grid_surface(name, rows, collection, material, smooth=True):
    verts = [co for row in rows for co in row]
    cols = len(rows[0])
    faces = []
    for r in range(len(rows) - 1):
        for c in range(cols - 1):
            a = r * cols + c
            faces.append((a, a + cols, a + cols + 1, a + 1))
    return base.mesh_object(name, verts, faces, collection, material, smooth=smooth, recalc=True)


def curve(name, points, radius, collection, material, cyclic=False):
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


SIDE_INTAKE_XZ = [
    (-0.805, 0.610), (-0.930, 0.610), (-0.955, 0.520),
    (-0.920, 0.470), (-0.820, 0.480),
]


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
    return prism_from_2d(name, rounded_rect_2d(center[0], center[1], half_size[0], half_size[1], radius), axis, start, end, collection, material)


def orient_outward(obj):
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    if bm.calc_volume(signed=True) < 0.0:
        bmesh.ops.reverse_faces(bm, faces=list(bm.faces))
        bm.to_mesh(obj.data)
        obj.data.update()
    bm.free()


def auto_smooth(obj, angle=30.0):
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.shade_auto_smooth(angle=math.radians(angle))


def subtract_from_body(body, cutter, solver="EXACT"):
    bpy.context.view_layer.update()
    bpy.context.view_layer.objects.active = body
    modifier = body.modifiers.new(cutter.name, "BOOLEAN")
    modifier.operation = "DIFFERENCE"
    modifier.solver = solver
    modifier.object = cutter
    bpy.ops.object.modifier_apply(modifier=modifier.name)
    orient_outward(body)
    bpy.data.objects.remove(cutter, do_unlink=True)


def remove_wire_geometry(obj):
    """Drop dangling boolean-cutter edges from a closed fascia solid."""
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    for edge in list(bm.edges):
        if not edge.link_faces:
            bm.edges.remove(edge)
    for vertex in list(bm.verts):
        if not vertex.link_faces:
            bm.verts.remove(vertex)
    bm.to_mesh(obj.data)
    obj.data.update()
    bm.free()


def keep_largest_component(obj):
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


def polygon_y_span(points, z):
    hits = []
    for (y0, z0), (y1, z1) in zip(points, points[1:] + points[:1]):
        if abs(z1 - z0) < 1e-9:
            continue
        if min(z0, z1) - 1e-9 <= z <= max(z0, z1) + 1e-9:
            t = (z - z0) / (z1 - z0)
            hits.append(lerp(y0, y1, t))
    if not hits:
        raise RuntimeError(f"No cap outline intersection at z={z:.4f}")
    return min(hits), max(hits)


def build_structured_cap(name, tip_x, front, col, mat):
    # Row/column caps keep the broad bumper planes legible.  A radial fan makes
    # every highlight converge on one point and reads as clay, especially at the
    # rear where the reference has a flat centre panel and distinct shoulders.
    outline = [(by, bz) for by, bz in body_ring(tip_x)]
    face_x = front_face_x if front else rear_face_x
    direction = 1.0 if front else -1.0
    zmin = min(z for _, z in outline)
    zmax = max(z for _, z in outline)
    verts = []
    rows = []
    z_steps, y_steps = 32, 40
    for iz in range(z_steps + 1):
        z = lerp(zmin, zmax, iz / z_steps)
        if iz in (0, z_steps):
            y0 = y1 = 0.0
        else:
            y0, y1 = polygon_y_span(outline, z)
        row = []
        for iy in range(y_steps + 1):
            y = lerp(y0, y1, iy / y_steps)
            row.append(len(verts))
            verts.append((face_x(y, z), y, z))
        rows.append(row)

    cap_faces = []
    for iy in range(y_steps):
        cap_faces.append((rows[0][0], rows[1][iy], rows[1][iy + 1]))
    for iz in range(1, z_steps - 1):
        for iy in range(y_steps):
            a = rows[iz][iy]
            b = rows[iz][iy + 1]
            c = rows[iz + 1][iy + 1]
            d = rows[iz + 1][iy]
            cap_faces.append((a, b, c, d))
    for iy in range(y_steps):
        cap_faces.append((rows[-2][iy], rows[-1][0], rows[-2][iy + 1]))

    boundary = [rows[0][0]]
    boundary += rows[1]
    boundary += [rows[iz][-1] for iz in range(2, z_steps)]
    boundary.append(rows[-1][0])
    boundary += [rows[iz][0] for iz in range(z_steps - 1, 1, -1)]

    back_offset = len(verts)
    verts += [(x - direction * 0.035, y, z) for x, y, z in verts]
    faces = list(cap_faces)
    faces += [tuple(back_offset + index for index in reversed(face)) for face in cap_faces]
    for i, a in enumerate(boundary):
        b = boundary[(i + 1) % len(boundary)]
        faces.append((a, back_offset + a, back_offset + b, b))
    cap = base.mesh_object(name, verts, faces, col["Body"], mat["paint"], smooth=True, recalc=True)
    orient_outward(cap)
    auto_smooth(cap, 24.0 if front else 34.0)
    return cap


def body_point_x(x: float, y: float, z: float) -> float:
    """Pull the upper nose and tail back from the bumper datum planes."""
    if x > 1.750:
        w = clamp((x - 1.750) / (FRONT_TIP_X - 1.750), 0.0, 1.0)
        return x - w * (FRONT_TIP_X - front_face_x(y, z))
    if x < -1.750:
        w = clamp((-x - 1.750) / (-REAR_TIP_X - 1.750), 0.0, 1.0)
        return x + w * (rear_face_x(y, z) - REAR_TIP_X)
    if -0.620 < x < 0.620:
        # A shallow door concavity breaks the extrusion-like side surface while
        # leaving the belt character ridge and wheel-arch shoulders intact.
        door_weight = clamp(1.0 - abs(x + 0.020) / 0.620, 0.0, 1.0)
        side_weight = base.smoothstep(0.760, 0.875, abs(y))
        height_weight = base.smoothstep(0.300, 0.430, z) * (1.0 - base.smoothstep(0.720, 0.810, z))
        return x * (1.0 - 0.022 * door_weight * side_weight * height_weight)
    return x


def build_body(col, mat):
    # Build the side shell without end caps.  The caps are made after the
    # booleans so Blender cannot delete the bumper faces while cutting arches.
    xs = [lerp(REAR_TIP_X, FRONT_TIP_X, i / 220) for i in range(221)]
    ring_size = len(body_ring(0.0))
    verts = [(body_point_x(x, y, z), y, z) for x in xs for y, z in body_ring(x)]
    faces = []
    for i in range(len(xs) - 1):
        a, b = i * ring_size, (i + 1) * ring_size
        for k in range(ring_size):
            k2 = (k + 1) % ring_size
            faces.append((a + k, a + k2, b + k2, b + k))

    body = base.mesh_object("NSX_V3_Body_Shell", verts, faces, col["Body"], mat["paint"], smooth=True, recalc=True)
    orient_outward(body)

    for label, axle, radius, cz in (
        ("Front", FRONT_AXLE_X, ARCH_F_RADIUS, FRONT_TYRE_R),
        ("Rear", REAR_AXLE_X, ARCH_R_RADIUS, REAR_TYRE_R),
    ):
        bpy.ops.mesh.primitive_cylinder_add(vertices=96, radius=radius, depth=3.0, location=(axle, 0.0, cz), rotation=(math.pi / 2, 0.0, 0.0))
        cutter = bpy.context.object
        cutter.name = f"TEMP_V3_{label}_Arch"
        subtract_from_body(body, cutter)

    for side in (-1, 1):
        cutter = prism_from_2d(f"TEMP_V3_Side_Intake_{side:+d}", SIDE_INTAKE_XZ, "Y", side * 0.560, side * 0.980, bpy.context.scene.collection)
        subtract_from_body(body, cutter)

    keep_largest_component(body)
    # Boolean cutters can leave an unused empty material slot on newly exposed
    # faces.  Keep the open shell uniformly painted instead of rendering those
    # underside triangles as default-black geometry.
    for polygon in body.data.polygons:
        polygon.material_index = 0
    auto_smooth(body, 38.0)
    return body


def build_end_cap(name, tip_x, front, col, mat):
    return build_structured_cap(name, tip_x, front, col, mat)


def body_side_y(body, x, z, side):
    hit, loc, _, _ = body.ray_cast(Vector((x, side * 1.5, z)), Vector((0, -side, 0)), distance=3.0)
    if not hit:
        raise RuntimeError(f"No body side surface at x={x:.4f}, z={z:.4f}, side={side:+d}")
    return loc.y


def side_surface_y(x: float, z: float) -> float:
    ring = body_ring(x)
    ys = sorted((abs(y), zz) for y, zz in ring if y >= 0.0)
    for (y0, z0), (y1, z1) in zip(ys, ys[1:]):
        if min(z0, z1) - 1e-6 <= z <= max(z0, z1) + 1e-6 and abs(z1 - z0) > 1e-8:
            return lerp(y0, y1, clamp((z - z0) / (z1 - z0), 0.0, 1.0))
    return half_width(x)


def build_arch_liners(col, mat, body):
    bpy.context.view_layer.update()
    for label, axle, radius, cz in (("Front", FRONT_AXLE_X, ARCH_F_RADIUS, FRONT_TYRE_R), ("Rear", REAR_AXLE_X, ARCH_R_RADIUS, REAR_TYRE_R)):
        for side in (-1, 1):
            rows, lip = [], []
            for i in range(65):
                a = math.pi * i / 64
                x = axle + (radius + 0.0015) * math.cos(a)
                z = cz + (radius + 0.0015) * math.sin(a)
                sy = side_surface_y(x, z)
                rows.append([(x, sy - side * 0.001, z), (x, side * 0.615, z - 0.012)])
                lip.append((x, sy - side * 0.004, z))
            liner = grid_surface(f"NSX_V3_{label}_Arch_Liner_{side:+d}", rows, col["Trim"], mat["well"])
            liner["skip_solidify"] = True
            curve(f"NSX_V3_{label}_Arch_Lip_{side:+d}", lip, 0.004, col["Body"], mat["paint"])
            well = [(axle + radius * math.cos(math.pi * i / 48), cz + radius * math.sin(math.pi * i / 48)) for i in range(49)]
            well += [(axle - radius, 0.135), (axle + radius, 0.135)]
            prism_from_2d(f"NSX_V3_{label}_Wheel_Well_{side:+d}", well, "Y", side * 0.600, side * 0.615, col["Trim"], mat["well"])


def hood_point(x, y, offset=0.0):
    z = top_surface_z(x, y) + offset
    return (body_point_x(x, y, z), y, z)


def fascia_patch(name, outline, front, collection, material, offset=0.002):
    cy = sum(y for y, _ in outline) / len(outline)
    cz = sum(z for _, z in outline) / len(outline)
    face_x = front_face_x if front else rear_face_x
    direction = 1.0 if front else -1.0
    count = len(outline)
    verts = [(face_x(cy, cz) + direction * offset, cy, cz)]
    rings = []
    # A single triangle fan bridges across the fascia curvature and can sink
    # behind the painted surface.  Concentric rings keep lenses, plates and
    # indicators seated on the same analytic face as their openings.
    ring_count = 6
    for ri in range(1, ring_count + 1):
        r = ri / ring_count
        ring = []
        for y, z in outline:
            py = lerp(cy, y, r)
            pz = lerp(cz, z, r)
            ring.append(len(verts))
            verts.append((face_x(py, pz) + direction * offset, py, pz))
        rings.append(ring)

    faces = []
    first = rings[0]
    for i in range(count):
        j = (i + 1) % count
        faces.append((0, first[i], first[j]) if front else (0, first[j], first[i]))
    for inner, outer in zip(rings[:-1], rings[1:]):
        for i in range(count):
            j = (i + 1) % count
            quad = (inner[i], outer[i], outer[j], inner[j])
            faces.append(quad if front else tuple(reversed(quad)))
    return base.mesh_object(name, verts, faces, collection, material, smooth=True, recalc=True)


def fascia_bezel(name, outline, front, radius, collection, material, offset=0.0025):
    face_x = front_face_x if front else rear_face_x
    direction = 1.0 if front else -1.0
    points = [(face_x(y, z) + direction * offset, y, z) for y, z in outline]
    return curve(name, points, radius, collection, material, cyclic=True)


def cut_fascia_opening(fascia, outline, front, label):
    start, end = (1.700, 2.400) if front else (-2.400, -1.700)
    cutter = prism_from_2d(f"TEMP_V3_{label}", outline, "X", start, end, bpy.context.scene.collection)
    # Blender 5.1's exact solver misclassifies the thin rear cap; the float
    # solver preserves both the cap and the opening in this localized case.
    subtract_from_body(fascia, cutter, solver="FLOAT")


def fascia_recess(name, outline, front, depth, collection, material):
    """Dark cavity back and return walls fitted to the analytic fascia."""
    cy = sum(y for y, _ in outline) / len(outline)
    cz = sum(z for _, z in outline) / len(outline)
    face_x = front_face_x if front else rear_face_x
    direction = 1.0 if front else -1.0
    count = len(outline)
    verts = [(face_x(cy, cz) - direction * depth, cy, cz)]
    verts += [(face_x(y, z) - direction * depth, y, z) for y, z in outline]
    verts += [(face_x(y, z) - direction * 0.0005, y, z) for y, z in outline]
    faces = [(0, i + 1, (i + 1) % count + 1) for i in range(count)]
    for i in range(count):
        j = (i + 1) % count
        faces.append((1 + i, count + i, count + j, 1 + j))
    recess = base.mesh_object(name, verts, faces, collection, material, smooth=False, recalc=False)
    recess["skip_solidify"] = True
    return recess


def hood_center_point(x, y, offset=0.0):
    half = lerp(HOOD_CENTER_HALF_W, 0.245, clamp((x - COWL_X) / (HOOD_FRONT_X - COWL_X), 0.0, 1.0))
    s = clamp(abs(y) / half, 0.0, 1.0)
    z = deck_center_z(x) + 0.004 - 0.003 * s * s + offset
    return (body_point_x(x, y, z), y, z)


def popup_cover_point(x, y, offset=0.0):
    # Closed NA1 covers are flush with the surrounding fender skin.  Their
    # identity comes from the fine perimeter seam, not a raised second surface.
    return hood_point(x, y, 0.00025 + offset)


def panel_with_skirt(name, rows, collection, material, skirt=0.006):
    cols = len(rows[0])
    count = len(rows) * cols
    boundary = [i for i in range(cols)]
    boundary += [i * cols + cols - 1 for i in range(1, len(rows))]
    boundary += [(len(rows) - 1) * cols + i for i in range(cols - 2, -1, -1)]
    boundary += [i * cols for i in range(len(rows) - 2, 0, -1)]
    verts = [co for row in rows for co in row]
    verts += [(x, y, z - skirt) for x, y, z in (rows[i // cols][i % cols] for i in boundary)]
    faces = []
    for r in range(len(rows) - 1):
        for c in range(cols - 1):
            a = r * cols + c
            faces.append((a, a + cols, a + cols + 1, a + 1))
    front_face_count = len(faces)
    for i, a in enumerate(boundary):
        b = boundary[(i + 1) % len(boundary)]
        faces.append((a, b, count + (i + 1) % len(boundary), count + i))
    obj = base.mesh_object(name, verts, faces, collection, material, smooth=True, recalc=True)
    for polygon in obj.data.polygons[front_face_count:]:
        polygon.use_smooth = False
    obj["skip_solidify"] = True
    return obj, [rows[i // cols][i % cols] for i in boundary]


def build_hood_and_nose(col, mat, front_fascia):
    # The centre hood is a separate, lightly crowned panel.  Besides giving the
    # NA1 its narrow central deck, it provides a measurable centerline for the
    # independent verifier so the slope cannot silently reverse again.
    center_rows = []
    for i in range(33):
        x = lerp(COWL_X, HOOD_FRONT_X, i / 32)
        half = lerp(HOOD_CENTER_HALF_W, 0.245, i / 32)
        center_rows.append([hood_center_point(x, lerp(-half, half, j / 16), -0.0005) for j in range(17)])
    grid_surface("NSX_V3_Hood_Center_Panel", center_rows, col["Body"], mat["paint"])

    for side in (-1, 1):
        panel_rows = []
        for i in range(25):
            t = i / 24
            row = []
            for j in range(13):
                v = lerp(-1.0, 1.0, j / 12)
                across = (v + 1.0) * 0.5
                inner = lerp(0.250, 0.260, t)
                outer = lerp(0.730, 0.700, t)
                y = side * lerp(inner, outer, across)
                corner_inset = 0.035 * abs(v) ** 8
                x_rear = POPUP_REAR_X + corner_inset + 0.008 * (1.0 - abs(v))
                x_front = POPUP_FRONT_X - corner_inset - 0.012 * across
                x = lerp(x_rear, x_front, t)
                row.append(popup_cover_point(x, y, 0.00035))
            panel_rows.append(row)
        panel, boundary = panel_with_skirt(f"NSX_V3_PopUp_Cover_{side:+d}", panel_rows, col["Body"], mat["paint"], skirt=0.0005)
        panel["analytic_x_bounds"] = [POPUP_REAR_X, POPUP_FRONT_X]
        panel["hood_rear_center_z"] = popup_cover_point(POPUP_REAR_X, side * 0.255)[2]
        panel["hood_front_center_z"] = popup_cover_point(POPUP_FRONT_X, side * 0.265)[2]
        curve(f"NSX_V3_PopUp_Seam_{side:+d}", [(x, y, z + 0.00025) for x, y, z in boundary], 0.00065, col["Trim"], mat["seam"], cyclic=True)

        lamp_outer = [
            (side * 0.305, 0.630), (side * 0.690, 0.620),
            (side * 0.720, 0.635), (side * 0.715, 0.700),
            (side * 0.695, 0.715), (side * 0.320, 0.705),
            (side * 0.300, 0.690), (side * 0.300, 0.645),
        ]
        lamp_cy = sum(y for y, _ in lamp_outer) / len(lamp_outer)
        lamp_cz = sum(z for _, z in lamp_outer) / len(lamp_outer)
        lamp_inner = [(lamp_cy + (y - lamp_cy) * 0.988, lamp_cz + (z - lamp_cz) * 0.94) for y, z in lamp_outer]
        fascia_recess(f"NSX_V3_Headlight_Cavity_{side:+d}", lamp_outer, True, 0.006, col["Trim"], mat["well"])
        fascia_bezel(f"NSX_V3_Headlight_Gasket_{side:+d}", lamp_outer, True, 0.00035, col["Trim"], mat["black"], 0.00035)
        # The NA1 lamp is closed in the reference views: the cover is body
        # colour, with only its fine dark perimeter identifying the pop-up.
        # No second painted rim or raised lens wall is used, so the opening
        # reads as part of the fascia instead of an add-on panel.
        lens = fascia_patch(f"NSX_V3_Headlight_Lens_{side:+d}", lamp_inner, True, col["Body"], mat["paint"], 0.00012)
        for polygon in lens.data.polygons:
            polygon.use_smooth = True

        # Outer hood/fender shut line remains outside the smaller cover.
        seam = [(0.620, 0.610), (0.900, 0.680), (1.300, 0.785), (1.600, 0.815), (1.900, 0.790), (2.080, 0.750)]
        curve(f"NSX_V3_Hood_Seam_{side:+d}", [hood_point(x, side * y, 0.0007) for x, y in seam], 0.00065, col["Trim"], mat["black"])

    hood_front = [(HOOD_FRONT_X, lerp(-0.730, 0.730, i / 48)) for i in range(49)]
    curve("NSX_V3_Hood_Front_Seam", [hood_point(x, y, 0.0007) for x, y in hood_front], 0.00065, col["Trim"], mat["black"])

    intake_outline = rounded_rect_2d(0.0, 0.295, 0.360, 0.065, 0.020)
    fascia_recess("NSX_V3_Front_Intake", intake_outline, True, 0.035, col["Trim"], mat["well"])
    fascia_bezel("NSX_V3_Front_Intake_Bezel", intake_outline, True, 0.0035, col["Body"], mat["paint"], 0.0028)
    for z in (0.270, 0.300, 0.330):
        curve(f"NSX_V3_Front_Intake_Slat_{z:.3f}", [(front_face_x(y, z) - 0.012, y, z) for y in [lerp(-0.280, 0.280, i / 32) for i in range(33)]], 0.003, col["Trim"], mat["black"])
    for side in (-1, 1):
        duct_outline = rounded_rect_2d(side * 0.625, 0.285, 0.140, 0.065, 0.018)
        fascia_recess(f"NSX_V3_Brake_Duct_{side:+d}", duct_outline, True, 0.028, col["Trim"], mat["well"])
        fascia_bezel(f"NSX_V3_Brake_Duct_Bezel_{side:+d}", duct_outline, True, 0.0025, col["Body"], mat["paint"], 0.0022)
        fog_outline = rounded_rect_2d(side * 0.625, 0.345, 0.0575, 0.018, 0.005)
        fascia_recess(f"NSX_V3_Fog_Lamp_{side:+d}", fog_outline, True, 0.010, col["Lights"], mat["headlight"])
        indicator_outline = rounded_rect_2d(side * 0.755, 0.555, 0.045, 0.012, 0.004)
        fascia_recess(f"NSX_V3_Front_Indicator_{side:+d}", indicator_outline, True, 0.006, col["Lights"], mat["amber"])

    plate_outline = rounded_rect_2d(0.0, 0.300, 0.170, 0.052, 0.006)
    fascia_patch("NSX_V3_Front_Plate", plate_outline, True, col["Trim"], mat["plate"], 0.001)
    base.text_object("NSX_V3_Front_Plate_Text", "NSX", (front_face_x(0.0, 0.300) + 0.0015, 0.0, 0.300), 0.032, (math.pi / 2, 0.0, math.pi / 2), col["Trim"], mat["black"], extrude=0.0001)

    for name, pts in (
        ("Left", [(0.0, -0.013, lerp(0.555, 0.585, i / 8)) for i in range(9)]),
        ("Right", [(0.0, 0.013, lerp(0.555, 0.585, i / 8)) for i in range(9)]),
        ("Cross", [(0.0, lerp(-0.013, 0.013, i / 8), 0.570) for i in range(9)]),
    ):
        curve(f"NSX_V3_Honda_Badge_{name}", [(front_face_x(y, z) + 0.0025, y, z) for _, y, z in pts], 0.0015, col["Trim"], mat["red"])

    # Close the open lower nose with a thin body-colour valance.  A closed
    # volume is intentional: an open strip left the underbody visible as a
    # black triangular void in the orthographic front view.
    valance_rows = []
    for i in range(49):
        y = lerp(-0.790, 0.790, i / 48)
        q = abs(y) / 0.790
        z_lower = 0.135
        z_upper = 0.265 + 0.008 * q * q
        valance_rows.append([(front_face_x(y, z), y, z) for z in (z_lower, z_upper)])
    cols = len(valance_rows[0])
    front_count = len(valance_rows) * cols
    boundary = [i for i in range(cols)]
    boundary += [i * cols + cols - 1 for i in range(1, len(valance_rows))]
    boundary += [(len(valance_rows) - 1) * cols + i for i in range(cols - 2, -1, -1)]
    boundary += [i * cols for i in range(len(valance_rows) - 2, 0, -1)]
    verts = [co for row in valance_rows for co in row]
    verts += [(x - 0.030, y, z) for x, y, z in (valance_rows[i // cols][i % cols] for i in boundary)]
    faces = []
    for r in range(len(valance_rows) - 1):
        for c in range(cols - 1):
            a = r * cols + c
            faces.append((a, a + 1, a + cols + 1, a + cols))
    for i, a in enumerate(boundary):
        b = boundary[(i + 1) % len(boundary)]
        faces.append((a, front_count + i, front_count + (i + 1) % len(boundary), b))
    valance = base.mesh_object("NSX_V3_Front_Lower_Lip", verts, faces, col["Body"], mat["paint"], smooth=False, recalc=True)
    orient_outward(valance)

    for label, z in (("Bumper_Break", 0.500), ("Lower_Valance", 0.220)):
        curve(f"NSX_V3_Front_{label}", [(front_face_x(y, z) + 0.0015, y, z) for y in [lerp(-0.800, 0.800, i / 48) for i in range(49)]], 0.0007 if label == "Bumper_Break" else 0.0006, col["Trim"], mat["black"])


def side_curve(name, xz, side, col, mat, radius=0.0014, body=None):
    if body is None:
        pts = [(x, side * greenhouse_side_y(x, z), z) for x, z in xz]
    else:
        pts = [(x, body_side_y(body, x, z, side) + side * 0.0015, z) for x, z in xz]
    return curve(name, pts, radius, col, mat)


def side_recess(name, xz, side, inset_y, collection, material):
    front = [(x, side * side_surface_y(x, z), z) for x, z in xz]
    back = [(x, side * inset_y, z) for x, z in xz]
    count = len(xz)
    verts = front + back
    faces = [tuple(reversed(range(count, 2 * count)))]
    for i in range(count):
        j = (i + 1) % count
        faces.append((i, count + i, count + j, j))
    obj = base.mesh_object(name, verts, faces, collection, material, smooth=False, recalc=True)
    obj["skip_solidify"] = True
    return obj


def build_side_details(col, mat, body):
    for side in (-1, 1):
        door = [(0.560, 0.775), (0.530, 0.620), (0.505, 0.460), (0.475, 0.270), (-0.505, 0.255), (-0.570, 0.300), (-0.580, 0.700), (-0.555, 0.765)]
        side_curve(f"NSX_V3_Door_Seam_{side:+d}", door, side, col["Trim"], mat["black"], 0.0007, body)
        hx, hz = -0.315, 0.680
        hy = body_side_y(body, hx, hz, side) - side * 0.001
        base.cube_object(f"NSX_V3_Door_Handle_{side:+d}", (hx, hy, hz), (0.150, 0.007, 0.022), col["Trim"], mat["paint"], bevel=0.003)

        intake_xz = SIDE_INTAKE_XZ
        side_recess(f"NSX_V3_Side_Intake_Back_{side:+d}", intake_xz, side, 0.805, col["Trim"], mat["well"])
        curve(f"NSX_V3_Side_Intake_Lip_{side:+d}", [(x, side * side_surface_y(x, z), z) for x, z in intake_xz], 0.0015, col["Body"], mat["paint"], cyclic=True)

        mx, mz = 0.820, 0.620
        my = body_side_y(body, mx, mz, side) - side * 0.002
        base.cube_object(f"NSX_V3_Side_Marker_{side:+d}", (mx, my, mz), (0.110, 0.006, 0.018), col["Lights"], mat["amber"], bevel=0.003)

        if side == -1:
            fx, fz = -1.545, 0.665
            fy = side * 0.893
            base.cylinder_object("NSX_V3_Fuel_Cap", (fx, fy, fz), 0.058, 0.005, "Y", col["Body"], mat["paint"], vertices=48)
            base.torus_object("NSX_V3_Fuel_Cap_Ring", (fx, fy - 0.001, fz), 0.059, 0.0014, "Y", col["Trim"], mat["black"], major_segments=48, minor_segments=6)


def build_greenhouse(col, mat):
    # Windscreen, roof and rear glass are separate curved surfaces meeting the
    # one-piece side glass at the painted pillar strips.
    rows = []
    for i in range(33):
        u = i / 32
        x = lerp(COWL_X, ROOF_FRONT_X, u)
        hw = lerp(0.635, roof_half_width(ROOF_FRONT_X), u)
        zc = lerp(0.795, roof_center_z(ROOF_FRONT_X), u) + 0.010 * math.sin(math.pi * u)
        row = []
        for j in range(25):
            v = lerp(-1.0, 1.0, j / 24)
            row.append((x + 0.015 * (1.0 - v * v), v * hw, zc - 0.035 * v * v))
        rows.append(row)
    grid_surface("NSX_V3_Windshield", rows, col["Glass"], mat["glass"])

    rows = []
    for i in range(33):
        x = lerp(ROOF_FRONT_X, ROOF_REAR_X, i / 32)
        hw = roof_half_width(x)
        row = []
        for j in range(25):
            v = lerp(-1.0, 1.0, j / 24)
            row.append((x, v * hw, roof_center_z(x) - 0.060 * v * v))
        rows.append(row)
    grid_surface("NSX_V3_Roof", rows, col["Body"], mat["paint"])

    rows = []
    for i in range(33):
        u = i / 32
        x = lerp(ROOF_REAR_X, HATCH_END_X, u)
        hw = lerp(roof_half_width(ROOF_REAR_X), 0.570, u)
        zc = lerp(roof_center_z(ROOF_REAR_X), 0.825, u) + 0.010 * math.sin(math.pi * u)
        row = []
        for j in range(25):
            v = lerp(-1.0, 1.0, j / 24)
            row.append((x - 0.012 * (1.0 - v * v), v * hw, zc - 0.030 * v * v))
        rows.append(row)
    grid_surface("NSX_V3_Rear_Glass", rows, col["Glass"], mat["rear_glass"])

    for side in (-1, 1):
        rows = []
        nu, nv = 49, 17
        for iv in range(nv):
            v = iv / (nv - 1)
            row = []
            for iu in range(nu):
                u = iu / (nu - 1)
                xb = lerp(SIDE_GLASS_FRONT_X, SIDE_GLASS_REAR_X, u)
                xt = lerp(SIDE_GLASS_TOP_FRONT_X, SIDE_GLASS_TOP_REAR_X, u)
                x = lerp(xb, xt, v)
                zb = belt_z(xb) + 0.012
                zt = roof_edge_z(xt) - 0.006
                z = lerp(zb, zt, v) + 0.006 * math.sin(math.pi * v)
                laydown = 0.018 * math.sin(math.pi * u) * math.sin(math.pi * v)
                y = greenhouse_side_y(x, z) + side * (0.0015 + laydown)
                row.append((x, y, z))
            rows.append(row)
        grid_surface(f"NSX_V3_Side_Glass_{side:+d}", rows, col["Glass"], mat["glass"])

        boundary = rows[0] + [r[-1] for r in rows[1:]] + [r[0] for r in reversed(rows[1:-1])]
        curve(f"NSX_V3_Side_Window_Gasket_{side:+d}", [(x, y + side * 0.001, z) for x, y, z in boundary], 0.0025, col["Trim"], mat["black"], cyclic=True)
        # A-pillar skin closes the gap between windscreen and side glass.
        pillar_rows = []
        for i in range(25):
            u = i / 24
            xw = lerp(COWL_X, ROOF_FRONT_X, u)
            hw = lerp(0.635, roof_half_width(ROOF_FRONT_X), u)
            zw = lerp(0.795, roof_center_z(ROOF_FRONT_X), u) + 0.010 * math.sin(math.pi * u) - 0.035
            xs = lerp(SIDE_GLASS_FRONT_X, SIDE_GLASS_TOP_FRONT_X, u)
            zs = lerp(belt_z(SIDE_GLASS_FRONT_X) + 0.012, roof_edge_z(SIDE_GLASS_TOP_FRONT_X) - 0.006, u) + 0.006 * math.sin(math.pi * u)
            ys = greenhouse_side_y(xs, zs) + side * 0.001
            pillar_rows.append([(xw, side * hw, zw), (xs, side * ys, zs)])
        grid_surface(f"NSX_V3_A_Pillar_{side:+d}", pillar_rows, col["Body"], mat["paint"])

        # Broad C-pillar / sail panel behind the side glass, crowned across
        # its width so the top view does not show a flat black-and-yellow slab.
        pillar_rows = []
        for i in range(25):
            v = i / 24
            xs = lerp(SIDE_GLASS_REAR_X, SIDE_GLASS_TOP_REAR_X, v)
            zs = lerp(belt_z(SIDE_GLASS_REAR_X) + 0.012, roof_edge_z(SIDE_GLASS_TOP_REAR_X) - 0.006, v) + 0.006 * math.sin(math.pi * v)
            ys = greenhouse_side_y(xs, zs) + 0.001
            xr = lerp(ROOF_REAR_X, HATCH_END_X, v)
            hr = lerp(roof_half_width(ROOF_REAR_X), 0.570, v)
            zr = lerp(roof_center_z(ROOF_REAR_X), 0.825, v) + 0.010 * math.sin(math.pi * v) - 0.016
            row = []
            for iw in range(9):
                w = iw / 8
                crown = 0.022 * math.sin(math.pi * w) * math.sin(math.pi * v)
                row.append((lerp(xs, xr, w), side * (lerp(ys, hr, w) + crown), lerp(zs, zr, w)))
            pillar_rows.append(row)
        pillar = grid_surface(f"NSX_V3_C_Pillar_{side:+d}", pillar_rows, col["Body"], mat["paint"])
        pillar["skip_solidify"] = True

        # The NA1 has a narrow black divider ahead of the small quarter glass.
        divider_u = 0.75
        divider = []
        for iv in range(17):
            v = iv / 16
            xb = lerp(SIDE_GLASS_FRONT_X, SIDE_GLASS_REAR_X, divider_u)
            xt = lerp(SIDE_GLASS_TOP_FRONT_X, SIDE_GLASS_TOP_REAR_X, divider_u)
            x = lerp(xb, xt, v)
            z = lerp(belt_z(xb) + 0.012, roof_edge_z(xt) - 0.006, v)
            divider.append((x, side * (greenhouse_side_y(x, z) + 0.004), z))
        curve(f"NSX_V3_Quarter_Glass_Divider_{side:+d}", divider, 0.0025, col["Trim"], mat["black"])

        curve(f"NSX_V3_Roof_Rail_{side:+d}", [(x, side * roof_half_width(x), roof_center_z(x) - 0.059) for x in [lerp(ROOF_FRONT_X, ROOF_REAR_X, i / 48) for i in range(49)]], 0.0025, col["Body"], mat["paint"])

        stalk = curve(f"NSX_V3_Mirror_Stalk_{side:+d}", [(0.900, side * 0.735, 0.800), (0.840, side * 0.855, 0.835)], 0.011, col["Trim"], mat["black"])
        stalk["exclude_from_body_dimensions"] = True
        shell = base.uv_sphere_object(f"NSX_V3_Mirror_{side:+d}", (0.815, side * 0.900, 0.850), (0.105, 0.038, 0.025), col["Body"], mat["paint"], segments=32, rings=16)
        shell["exclude_from_body_dimensions"] = True
        mirror = base.uv_sphere_object(f"NSX_V3_Mirror_Glass_{side:+d}", (0.575, side * 0.902, 0.850), (0.007, 0.032, 0.019), col["Glass"], mat["chrome"], segments=24, rings=12)
        mirror["exclude_from_body_dimensions"] = True

    for obj in col["Glass"].objects:
        # Opaque smoked glass is the stable EEVEE preview stand-in.  It must not
        # block the studio lights and paint a false black shadow over the doors.
        obj.visible_shadow = False

    # Glazing seals follow the same analytic crowns as the glass surfaces.
    def glazing_seal(name, x0, x1, hw0, hw1, z0, z1, crown, bow):
        pts = []
        for i in range(41):
            t = i / 40
            v = lerp(-1.0, 1.0, t)
            pts.append((lerp(x0, x1, t) + bow * (1.0 - v * v), v * lerp(hw0, hw1, t), lerp(z0, z1, t) - crown * v * v + 0.001))
        curve(f"NSX_V3_{name}", pts, 0.003, col["Trim"], mat["black"])

    glazing_seal("Windshield_Header", ROOF_FRONT_X, ROOF_FRONT_X, roof_half_width(ROOF_FRONT_X), roof_half_width(ROOF_FRONT_X), roof_center_z(ROOF_FRONT_X), roof_center_z(ROOF_FRONT_X), 0.060, 0.015)
    glazing_seal("Windshield_Base", COWL_X, COWL_X, 0.635, 0.635, 0.795, 0.795, 0.035, 0.015)
    glazing_seal("Rear_Glass_Header", ROOF_REAR_X, ROOF_REAR_X, roof_half_width(ROOF_REAR_X), roof_half_width(ROOF_REAR_X), roof_center_z(ROOF_REAR_X), roof_center_z(ROOF_REAR_X), 0.050, 0.0)
    glazing_seal("Rear_Glass_Base", HATCH_END_X, HATCH_END_X, 0.570, 0.570, 0.825, 0.825, 0.030, -0.012)

    wiper_z = 0.808
    curve("NSX_V3_Wiper", [(1.125, -0.480, wiper_z), (1.115, -0.080, wiper_z + 0.008), (1.110, 0.280, wiper_z + 0.004)], 0.0024, col["Trim"], mat["black"])


def rear_strip(name, y0, y1, z0, z1, collection, material, offset=0.003):
    rows = []
    for z in (z0, z1):
        rows.append([(rear_face_x(y, z) - offset, y, z) for y in [lerp(y0, y1, i / 48) for i in range(49)]])
    return grid_surface(name, rows, collection, material)


def build_rear_details(col, mat, rear_fascia):
    tail_outline = rounded_rect_2d(0.0, 0.750, 0.790, 0.030, 0.008)
    fascia_recess("NSX_V3_Tail_Bar_Recess", tail_outline, False, 0.012, col["Trim"], mat["well"])
    fascia_bezel("NSX_V3_Tail_Bar_Bezel", tail_outline, False, 0.0030, col["Body"], mat["paint"], 0.0022)
    for side in (-1, 1):
        lens_outline = rounded_rect_2d(side * 0.375, 0.750, 0.330, 0.022, 0.005)
        fascia_patch(f"NSX_V3_Tail_Lens_{side:+d}", lens_outline, False, col["Lights"], mat["tail"], -0.004)
        indicator_outline = rounded_rect_2d(side * 0.7425, 0.750, 0.0275, 0.022, 0.004)
        fascia_patch(f"NSX_V3_Rear_Indicator_{side:+d}", indicator_outline, False, col["Lights"], mat["amber"], -0.004)
        for z0, z1, name, material, lift in (
            (0.720, 0.780, f"NSX_V3_Tail_Wrap_Recess_{side:+d}", mat["black"], 0.001),
            (0.728, 0.772, f"NSX_V3_Tail_Wrap_{side:+d}", mat["tail"], 0.003),
        ):
            rows = []
            for z in (z0, z1):
                row = []
                for i in range(25):
                    x0 = lerp(-2.120, -1.905, i / 24)
                    y = side * (side_surface_y(x0, z) - lift)
                    row.append((body_point_x(x0, y, z), y, z))
                rows.append(row)
            grid_surface(name, rows, col["Trim"] if material == mat["black"] else col["Lights"], material)
    base.text_object("NSX_V3_Rear_Badge", "NSX", (rear_face_x(0.0, 0.778) - 0.0035, 0.0, 0.778), 0.036, (math.pi / 2, 0.0, -math.pi / 2), col["Trim"], mat["plate"], extrude=0.0001)

    panel_outline = rounded_rect_2d(0.0, 0.545, 0.220, 0.075, 0.015)
    fascia_patch("NSX_V3_Rear_Centre_Panel", panel_outline, False, col["Trim"], mat["black"], 0.0005)
    plate_outline = rounded_rect_2d(0.0, 0.535, 0.165, 0.045, 0.005)
    fascia_patch("NSX_V3_Rear_Plate", plate_outline, False, col["Trim"], mat["plate"], 0.0005)

    valance_outline = rounded_rect_2d(0.0, 0.320, 0.710, 0.075, 0.020)
    fascia_recess("NSX_V3_Rear_Valance", valance_outline, False, 0.018, col["Trim"], mat["well"])
    fascia_bezel("NSX_V3_Rear_Valance_Bezel", valance_outline, False, 0.0030, col["Body"], mat["paint"], 0.0025)
    curve("NSX_V3_Rear_Bumper_Shut_Line", [(rear_face_x(y, 0.425) - 0.001, y, 0.425) for y in [lerp(-0.780, 0.780, i / 48) for i in range(49)]], 0.0007, col["Trim"], mat["seam"])
    for side in (-1, 1):
        base.cylinder_object(f"NSX_V3_Exhaust_Tip_{side:+d}", (-2.200, side * 0.400, 0.300), 0.043, 0.024, "X", col["Trim"], mat["chrome"], vertices=48, cap=False)
        base.cylinder_object(f"NSX_V3_Exhaust_Inner_{side:+d}", (-2.213, side * 0.400, 0.300), 0.034, 0.002, "X", col["Trim"], mat["black"], vertices=40)

    # Integral NA1 rear spoiler: a real body-colour airfoil with a raised
    # trailing edge and a dark shadow gap, not a hairline painted on the deck.
    span_steps, chord_steps = 48, 10
    verts = []
    for surface in (0, 1):
        for ic in range(chord_steps + 1):
            u = ic / chord_steps
            for iy in range(span_steps + 1):
                t = iy / span_steps
                y = lerp(-0.740, 0.740, t)
                q = abs(y) / 0.740
                end_fade = 1.0 - 0.78 * base.smoothstep(0.72, 1.0, q)
                end_sweep = 0.006 * q
                x_leading = -2.055 + end_sweep
                x_trailing = -2.150 + 0.045 * q * q
                x = lerp(x_leading, x_trailing, u)
                deck_z = top_surface_z(x, y) + 0.002
                crown = 0.0090 * (u ** 1.55) * end_fade
                if surface == 0:
                    z = deck_z + crown
                else:
                    z = deck_z - 0.002 + 0.006 * u * u * max(0.25, end_fade)
                verts.append((body_point_x(x, y, z), y, z))
    layer = (chord_steps + 1) * (span_steps + 1)
    faces = []
    for surface in (0, 1):
        offset = surface * layer
        for ic in range(chord_steps):
            for iy in range(span_steps):
                a = offset + ic * (span_steps + 1) + iy
                b = a + 1
                c = a + (span_steps + 1) + 1
                d = a + (span_steps + 1)
                faces.append((a, b, c, d) if surface == 0 else (a, d, c, b))
    for ic in range(chord_steps):
        for iy in (0, span_steps):
            a = ic * (span_steps + 1) + iy
            b = (ic + 1) * (span_steps + 1) + iy
            faces.append((a, b, b + layer, a + layer))
    for iy in range(span_steps):
        for ic in (0, chord_steps):
            a = ic * (span_steps + 1) + iy
            b = a + 1
            faces.append((a, a + layer, b + layer, b))
    base.mesh_object("NSX_V3_Rear_Spoiler", verts, faces, col["Body"], mat["paint"], smooth=True, recalc=True)
    lip = []
    for i in range(49):
        y = lerp(-0.730, 0.730, i / 48)
        q = abs(y) / 0.740
        end_fade = 1.0 - 0.78 * base.smoothstep(0.72, 1.0, q)
        x = -2.150 + 0.045 * q * q
        z = top_surface_z(x, y) + 0.002 + 0.0090 * end_fade
        lip.append((body_point_x(x, y, z), y, z))
    curve("NSX_V3_Rear_Spoiler_Lip", lip, 0.0035, col["Body"], mat["paint"])
    shadow_gap = []
    for i in range(49):
        y = lerp(-0.730, 0.730, i / 48)
        q = abs(y) / 0.740
        x = -2.145 + 0.045 * q * q
        z = top_surface_z(x, y) + 0.006
        shadow_gap.append((body_point_x(x, y, z), y, z))
    curve("NSX_V3_Rear_Spoiler_Shadow_Gap", shadow_gap, 0.003, col["Trim"], mat["black"])

    # Low body-colour fairings blend both spoiler ends into the rear quarters.
    for side in (-1, 1):
        fairing_rows = []
        for iu in range(17):
            u = iu / 16
            row = []
            for iv in range(9):
                v = iv / 8
                y = side * lerp(0.715, 0.820, v)
                q = abs(y) / 0.740
                x_leading = -2.055 + 0.006 * min(q, 1.0)
                x_trailing = -2.150 + 0.045 * min(q, 1.0) ** 2
                x = lerp(x_leading, x_trailing, u)
                z = top_surface_z(x, y) + 0.003 + 0.006 * ((1.0 - v) ** 1.5) * math.sin(math.pi * u) ** 0.5
                row.append((body_point_x(x, y, z), y, z))
            fairing_rows.append(row)
        fairing = grid_surface(f"NSX_V3_Rear_Spoiler_Fairing_{side:+d}", fairing_rows, col["Body"], mat["paint"])
        fairing["skip_solidify"] = True

    cover_rows = []
    for x in [lerp(-1.220, -2.020, i / 24) for i in range(25)]:
        half = 0.500 - 0.035 * clamp((-x - 1.220) / 0.800, 0.0, 1.0)
        cover_rows.append([hood_point(x, lerp(-half, half, j / 32), 0.0015) for j in range(33)])
    grid_surface("NSX_V3_Engine_Cover", cover_rows, col["Body"], mat["paint"])
    border = []
    for x in [lerp(-1.220, -2.020, i / 24) for i in range(25)]:
        half = 0.500 - 0.035 * clamp((-x - 1.220) / 0.800, 0.0, 1.0)
        border.append(hood_point(x, -half, 0.0022))
    for x in [lerp(-2.020, -1.220, i / 24) for i in range(25)]:
        half = 0.500 - 0.035 * clamp((-x - 1.220) / 0.800, 0.0, 1.0)
        border.append(hood_point(x, half, 0.0022))
    curve("NSX_V3_Engine_Cover_Border", border, 0.0015, col["Trim"], mat["black"], cyclic=True)
    for i in range(7):
        x = -1.410 - i * 0.060
        half = 0.450 - 0.015 * i / 6
        rows = []
        for dx in (-0.0030, 0.0030):
            rows.append([hood_point(x + dx, lerp(-half, half, j / 32), 0.0015) for j in range(33)])
        grid_surface(f"NSX_V3_Engine_Louvre_{i+1}", rows, col["Trim"], mat["rubber"])


def apply_fascia_openings(front_fascia, rear_fascia):
    # Apply these after surface sealing.  Repeated boolean edits earlier in the
    # build destabilized later Blender 5.1 modifier operations.
    intake = rounded_rect_2d(0.0, 0.300, 0.360, 0.055, 0.020)
    cut_fascia_opening(front_fascia, intake, True, "Front_Intake")
    for side in (-1, 1):
        lamp = rounded_rect_2d(side * 0.520, 0.665, 0.215, 0.075, 0.022)
        cut_fascia_opening(front_fascia, lamp, True, f"Headlight_{side:+d}")
        duct = rounded_rect_2d(side * 0.625, 0.285, 0.110, 0.055, 0.014)
        cut_fascia_opening(front_fascia, duct, True, f"Brake_Duct_{side:+d}")
        fog = rounded_rect_2d(side * 0.625, 0.345, 0.052, 0.018, 0.005)
        cut_fascia_opening(front_fascia, fog, True, f"Fog_Lamp_{side:+d}")
        indicator = rounded_rect_2d(side * 0.755, 0.555, 0.045, 0.012, 0.004)
        cut_fascia_opening(front_fascia, indicator, True, f"Front_Indicator_{side:+d}")
    tail = rounded_rect_2d(0.0, 0.750, 0.790, 0.030, 0.008)
    cut_fascia_opening(rear_fascia, tail, False, "Tail_Bar")
    valance = rounded_rect_2d(0.0, 0.320, 0.710, 0.075, 0.020)
    cut_fascia_opening(rear_fascia, valance, False, "Rear_Valance")


def build_wheel(name, axle_x, side, track, tyre_radius, tyre_width, col, mat):
    coll = col["Wheels"]
    cy = side * track / 2
    cz = tyre_radius
    profile = [
        (-0.50, 0.190), (-0.52, 0.230), (-0.50, 0.270), (-0.40, 0.302),
        (-0.25, tyre_radius), (0.25, tyre_radius), (0.40, 0.302),
        (0.50, 0.270), (0.52, 0.230), (0.50, 0.190), (0.34, 0.184), (-0.34, 0.184),
    ]
    seg = 80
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

    face_y = cy + side * (tyre_width * 0.5 - 0.016)
    base.cylinder_object(name + "_Barrel", (axle_x, face_y - side * 0.034, cz), 0.188, 0.052, "Y", coll, mat["black"], vertices=64)
    base.torus_object(name + "_Rim_Lip", (axle_x, face_y, cz), 0.184, 0.0045, "Y", coll, mat["silver"], major_segments=64, minor_segments=10)
    base.cylinder_object(name + "_Brake_Disc", (axle_x, face_y - side * 0.026, cz), 0.145, 0.012, "Y", coll, mat["brake"], vertices=56)
    base.cube_object(name + "_Caliper", (axle_x - 0.103, face_y - side * 0.027, cz + 0.020), (0.062, 0.038, 0.112), coll, mat["caliper"], bevel=0.009)

    for k in range(5):
        a = math.pi / 2 + math.tau * k / 5
        ca, sa = math.cos(a), math.sin(a)
        r0, r1, w0, w1, thick = 0.040, 0.180, 0.012, 0.021, 0.022
        sv = []
        for yo in (-thick / 2, thick / 2):
            for r, w in ((r0, w0), (r1, w1)):
                for sgn in (-1, 1):
                    sv.append((axle_x + r * ca - sgn * w * sa, face_y + yo, cz + r * sa + sgn * w * ca))
        sf = [(0, 1, 5, 4), (2, 3, 7, 6), (1, 3, 7, 5), (0, 2, 6, 4), (0, 1, 3, 2), (4, 5, 7, 6)]
        base.mesh_object(f"{name}_Spoke_{k+1}", sv, sf, coll, mat["silver"], smooth=False, recalc=True)

    base.cylinder_object(name + "_Hub", (axle_x, face_y + side * 0.004, cz), 0.047, 0.028, "Y", coll, mat["silver"], vertices=36)
    base.cylinder_object(name + "_Center_Cap", (axle_x, face_y + side * 0.020, cz), 0.021, 0.007, "Y", coll, mat["red"], vertices=32)
    return tyre


def build_interior(col, mat):
    c = col["Interior"]
    base.cube_object("NSX_V3_Interior_Floor", (0.0, 0.0, 0.270), (2.05, 1.28, 0.040), c, mat["black"])
    base.cube_object("NSX_V3_Dashboard", (0.470, 0.0, 0.650), (0.270, 1.25, 0.145), c, mat["interior"], bevel=0.028)
    base.cube_object("NSX_V3_Console", (0.020, 0.0, 0.590), (0.620, 0.165, 0.120), c, mat["interior"], bevel=0.018)
    base.torus_object("NSX_V3_Steering_Wheel", (0.285, -0.350, 0.735), 0.155, 0.017, "X", c, mat["interior"], major_segments=48, minor_segments=10)
    base.cylinder_object("NSX_V3_Steering_Column", (0.370, -0.350, 0.735), 0.027, 0.160, "X", c, mat["black"], vertices=24)
    for side in (-1, 1):
        base.cube_object(f"NSX_V3_Seat_Cushion_{side:+d}", (-0.080, side * 0.345, 0.545), (0.490, 0.395, 0.100), c, mat["interior"], bevel=0.032)
        base.cube_object(f"NSX_V3_Seat_Back_{side:+d}", (-0.330, side * 0.345, 0.735), (0.115, 0.395, 0.420), c, mat["interior"], bevel=0.032, rotation=(0, -0.10, 0))
        base.cube_object(f"NSX_V3_Headrest_{side:+d}", (-0.345, side * 0.345, 0.935), (0.085, 0.230, 0.130), c, mat["interior"], bevel=0.025)


def collect_body_objects():
    return [o for o in bpy.context.scene.objects if any(c.name in {"Body", "Glass", "Trim", "Lights"} for c in o.users_collection) and not bool(o.get("exclude_from_body_dimensions", False))]


def collect_model_objects():
    return [o for o in bpy.context.scene.objects if any(c.name in COLLECTION_NAMES for c in o.users_collection)]


def measure(body):
    bpy.context.view_layer.update()
    bmin, bmax = base.world_bounds(collect_body_objects())
    amin, amax = base.world_bounds(collect_model_objects())
    wheels = [o for o in collect_model_objects() if o.name.startswith("NSX_V3_Wheel_") and o.name.endswith("_Tyre")]
    centres = {o.name: (float(o["axle_x"]), float(o["track"]), float(o["tyre_radius"])) for o in wheels}
    front_x = sorted({round(v[0], 6) for k, v in centres.items() if "Front" in k})
    rear_x = sorted({round(v[0], 6) for k, v in centres.items() if "Rear" in k})
    front_t = sorted({round(v[1], 6) for k, v in centres.items() if "Front" in k})
    rear_t = sorted({round(v[1], 6) for k, v in centres.items() if "Rear" in k})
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
            hit, _, _, _ = body.ray_cast(Vector((axle, side * 1.5, cz)), Vector((0, -side, 0)), distance=3.0)
            arch_checks[f"{label}_{side:+d}_center_clear"] = not hit
    hood_profile = None
    hood = bpy.data.objects.get("NSX_V3_Hood_Center_Panel")
    if hood is not None:
        centerline = sorted(
            (hood.matrix_world @ vertex.co for vertex in hood.data.vertices if abs((hood.matrix_world @ vertex.co).y) < 0.025),
            key=lambda point: point.x,
        )
        heights = [float(point.z) for point in centerline]
        hood_profile = {
            "rear_center_z": heights[0],
            "front_center_z": heights[-1],
            "drop_rear_to_front": heights[0] - heights[-1],
            "monotonic_down_forward": all(b <= a + 1e-5 for a, b in zip(heights, heights[1:])),
            "samples": len(heights),
        }
    return {
        "target": TARGET,
        "measured": measured,
        "delta": {k: measured[k] - TARGET[k] for k in TARGET},
        "body_envelope_min": list(bmin),
        "body_envelope_max": list(bmax),
        "full_model_min": list(amin),
        "full_model_max": list(amax),
        "full_model_dimensions": list(amax - amin),
        "wheel_centers": centres,
        "wheel_arch_center_rays_clear": arch_checks,
        "hood_centerline": hood_profile,
        "collection_counts": {n: len([o for o in bpy.context.scene.objects if any(c.name == n for c in o.users_collection)]) for n in COLLECTION_NAMES},
    }


def make_cameras():
    return {
        "front": base.make_camera("Camera_V3_Front", (7, 0, 0.62), (0, 0, 0.62), ortho_scale=2.55),
        "rear": base.make_camera("Camera_V3_Rear", (-7, 0, 0.62), (0, 0, 0.62), ortho_scale=2.55),
        "side": base.make_camera("Camera_V3_Side", (0, 7, 0.62), (0, 0, 0.62), ortho_scale=4.95),
        "top": base.make_camera("Camera_V3_Top", (0, 0, 7), (0, 0, 0), ortho_scale=4.95, up_hint=(1, 0, 0)),
        "3q": base.make_camera("Camera_V3_ThreeQuarter", (5.6, -6.5, 1.25), (0, 0, 0.58), lens=60),
        "rear3q": base.make_camera("Camera_V3_RearThreeQuarter", (-5.6, -6.2, 1.22), (0, 0, 0.58), lens=60),
    }


def tune_v3_studio(scene, studio):
    scene.world.node_tree.nodes["Background"].inputs["Strength"].default_value = 0.18
    ground = studio.objects.get("Studio_Ground")
    if ground is not None:
        # EEVEE in this build still rasterizes the oversized cube despite
        # visible_camera=False, so omit it from review renders entirely.
        ground.visible_camera = False
        ground.hide_render = True
    settings = {
        "Studio_Key": ((4.5, -6.0, 4.5), 1750.0, 1.5),
        "Studio_Fill": ((1.5, 6.0, 4.0), 140.0, 4.0),
        "Studio_Rim": ((-5.5, 4.0, 5.0), 950.0, 2.0),
        "Studio_Front": ((6.5, 0.0, 2.2), 100.0, 2.5),
    }
    for name, (location, energy, size) in settings.items():
        obj = studio.objects.get(name)
        if obj is None:
            continue
        obj.location = location
        obj.rotation_euler = (Vector((0.0, 0.0, 0.55)) - obj.location).to_track_quat("-Z", "Y").to_euler()
        # EEVEE 5.1 rasterizes these area-light cards even with
        # visible_camera=False.  Point emitters at the same positions/powers
        # preserve the studio setup without introducing black silhouettes.
        obj.data.type = "POINT"
        obj.data.energy = energy
        obj.data.shadow_soft_size = size
        obj.visible_camera = False


def render_saved_views(views):
    # EEVEE in this Blender build retains newly created light visibility in its
    # process cache even after open_mainfile().  A separate process renders the
    # exact saved scene the user loads, with the area lights camera-invisible.
    subprocess.run(
        [
            bpy.app.binary_path,
            "--background",
            str(BLEND_PATH),
            "--python-exit-code",
            "1",
            "--python",
            str(ROOT / "render_nsx_v3.py"),
            "--",
            "--views",
            *views,
        ],
        check=True,
    )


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
    front_fascia = build_end_cap("NSX_V3_Front_Fascia", FRONT_TIP_X, True, col, mat)
    rear_fascia = build_end_cap("NSX_V3_Rear_Fascia", REAR_TIP_X, False, col, mat)
    build_arch_liners(col, mat, body)
    build_hood_and_nose(col, mat, front_fascia)
    build_side_details(col, mat, body)
    build_greenhouse(col, mat)
    build_rear_details(col, mat, rear_fascia)
    for side in (-1, 1):
        build_wheel(f"NSX_V3_Wheel_Front_{side:+d}", FRONT_AXLE_X, side, FRONT_TRACK, FRONT_TYRE_R, FRONT_TYRE_W, col, mat)
        build_wheel(f"NSX_V3_Wheel_Rear_{side:+d}", REAR_AXLE_X, side, REAR_TRACK, REAR_TYRE_R, REAR_TYRE_W, col, mat)
    build_interior(col, mat)
    # Detail skins remain single-sided; the main body is deliberately an open
    # shell.  Avoid Blender 5.1's unstable repeated solidify-modifier path.
    apply_fascia_openings(front_fascia, rear_fascia)
    for fascia in (front_fascia, rear_fascia):
        remove_wire_geometry(fascia)
    scene, studio = base.build_studio()
    tune_v3_studio(scene, studio)
    cameras = make_cameras()
    base.set_render_settings(scene)
    scene.camera = cameras["3q"]
    scene.unit_settings.system = "METRIC"
    scene.unit_settings.scale_length = 1.0
    scene["vehicle"] = "Honda NSX NA1, 1990 - procedural v3"
    scene["coordinate_convention"] = "X front +, Y lateral, Z up, ground Z=0"
    scene["reference_file"] = "NSX/REFERENCES.md"
    scene["dimension_targets_json"] = json.dumps(TARGET, sort_keys=True)
    bpy.context.view_layer.update()
    report = measure(body)
    report["blender_version"] = bpy.app.version_string
    bpy.context.preferences.filepaths.save_version = 0
    bpy.ops.wm.save_as_mainfile(filepath=str(BLEND_PATH))
    JSON_REPORT_PATH.write_text(json.dumps(report, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    lines = ["Honda NSX NA1 v3 - reference-driven procedural model", "=" * 58, f"Saved: {BLEND_PATH}", ""]
    lines.append(f"{'Dimension':<28}{'Target':>12}{'Measured':>12}{'Delta':>12}")
    for k in TARGET:
        lines.append(f"{k:<28}{TARGET[k]:>12.6f}{report['measured'][k]:>12.6f}{report['delta'][k]:>+12.6f}")
    lines += ["", f"Body min: {report['body_envelope_min']}", f"Body max: {report['body_envelope_max']}", f"Full model dimensions: {report['full_model_dimensions']}", "", "Wheel-arch centre rays clear:"]
    lines += [f"  {k}: {v}" for k, v in report["wheel_arch_center_rays_clear"].items()]
    hood_profile = report.get("hood_centerline") or {}
    if hood_profile:
        lines += ["", "Hood centreline (rear -> front):"]
        lines += [
            f"  rear_z: {hood_profile['rear_center_z']:.6f} m",
            f"  front_z: {hood_profile['front_center_z']:.6f} m",
            f"  drop: {hood_profile['drop_rear_to_front']:.6f} m",
            f"  monotonic_down_forward: {hood_profile['monotonic_down_forward']}",
        ]
    lines += ["", "This is a reference-driven procedural approximation, not as-built CAD."]
    TXT_REPORT_PATH.write_text("\n".join(lines) + "\n", encoding="utf-8")
    if not args.no_render:
        render_saved_views(args.views)
    print("\n".join(lines))


if __name__ == "__main__":
    main()
