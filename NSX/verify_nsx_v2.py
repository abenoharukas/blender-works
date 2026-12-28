#!/usr/bin/env python3
"""Independently reopen and verify the current one-piece NSX v2 scene."""
from pathlib import Path
import json
import math

import bmesh
import bpy
from mathutils import Vector
from mathutils.bvhtree import BVHTree

ROOT = Path(__file__).resolve().parent
BLEND = ROOT / "out" / "nsx_na1_v2.blend"
TARGET = {
    "length": 4.430,
    "width_excluding_mirrors": 1.810,
    "height": 1.170,
    "wheelbase": 2.530,
    "front_track": 1.510,
    "rear_track": 1.530,
    "ground_clearance": 0.135,
}


def bounds(objects):
    points = [o.matrix_world @ Vector(corner) for o in objects for corner in o.bound_box]
    return (
        [min(p.x for p in points), min(p.y for p in points), min(p.z for p in points)],
        [max(p.x for p in points), max(p.y for p in points), max(p.z for p in points)],
    )


def topology(obj):
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    result = {
        "boundary_edges": sum(edge.is_boundary for edge in bm.edges),
        "nonmanifold_edges": sum((not edge.is_manifold) and (not edge.is_boundary) for edge in bm.edges),
        "loose_vertices": sum(not vert.link_faces for vert in bm.verts),
    }
    bm.free()
    return result


def curve_points(obj):
    return [obj.matrix_world @ Vector(point.co[:3]) for point in obj.data.splines[0].points]


bpy.ops.wm.open_mainfile(filepath=str(BLEND))
bpy.context.view_layer.update()
body = bpy.data.objects["NSX_V2_Body_Shell"]
envelope = [
    obj for obj in bpy.context.scene.objects
    if any(collection.name in {"Body", "Glass", "Trim", "Lights"} for collection in obj.users_collection)
    and not bool(obj.get("exclude_from_body_dimensions", False))
]
bmin, bmax = bounds(envelope)
wheels = [
    obj for obj in bpy.context.scene.objects
    if obj.name.startswith("NSX_V2_Wheel_") and obj.name.endswith("_Tyre")
]
front = [obj for obj in wheels if "Front" in obj.name]
rear = [obj for obj in wheels if "Rear" in obj.name]
measured = {
    "length": bmax[0] - bmin[0],
    "width_excluding_mirrors": bmax[1] - bmin[1],
    "height": bmax[2],
    "wheelbase": front[0]["axle_x"] - rear[0]["axle_x"],
    "front_track": front[0]["track"],
    "rear_track": rear[0]["track"],
    "ground_clearance": bmin[2],
}

depsgraph = bpy.context.evaluated_depsgraph_get()
body_tree = BVHTree.FromObject(body, depsgraph)
arch = {}
upper_arch = {}
arch_seam_gaps = {}
arch_lip_overlap = {}
for label, axle, cz, radius in (
    ("Front", 1.215, 0.315, 0.335),
    ("Rear", -1.315, 0.325, 0.345),
):
    for side in (-1, 1):
        hit, _, _, _ = body.ray_cast(Vector((axle, side * 1.5, cz)), Vector((0, -side, 0)), distance=3.0)
        arch[f"{label}_{side:+d}"] = not hit
        hit, _, _, _ = body.ray_cast(
            Vector((axle, side * 1.5, cz + radius - 0.020)), Vector((0, -side, 0)), distance=3.0,
        )
        upper_arch[f"{label}_{side:+d}"] = not hit

        lip = bpy.data.objects[f"NSX_V2_{label}_Arch_Lip_{side:+d}"]
        gaps, overlaps = [], []
        for point in curve_points(lip):
            hit, location, _, _ = body.ray_cast(
                Vector((point.x, side * 1.5, point.z)), Vector((0, -side, 0)), distance=3.0,
            )
            gaps.append(abs(point.y - location.y) if hit else 1.0)
            centre_radius = math.hypot(point.x - axle, point.z - cz)
            overlaps.append(radius - (centre_radius - lip.data.bevel_depth))
        arch_seam_gaps[f"{label}_{side:+d}"] = max(gaps)
        arch_lip_overlap[f"{label}_{side:+d}"] = min(overlaps)

side_glass_names = sorted(
    obj.name for obj in bpy.context.scene.objects if obj.name.startswith("NSX_V2_Side_Glass_")
)
side_glass_rays = {}
window_perimeter_rays = {}
window_shell_gaps = {}
for side in (-1, 1):
    glass_name = f"NSX_V2_Side_Glass_{side:+d}"
    hit, _, _, _, obj, _ = bpy.context.scene.ray_cast(
        depsgraph, Vector((-0.200, side * 1.5, 0.950)), Vector((0, -side, 0)), distance=3.0,
    )
    side_glass_rays[glass_name] = bool(hit and obj and obj.name == glass_name)

    surround = bpy.data.objects[f"NSX_V2_Window_Surround_{side:+d}"]
    points = curve_points(surround)
    allowed = {
        "NSX_V2_Body_Shell", glass_name, surround.name,
        "NSX_V2_Windshield", f"NSX_V2_Windshield_Side_Trim_{side:+d}",
        "NSX_V2_Windshield_Header", "NSX_V2_Rear_Glass", "NSX_V2_Rear_Glass_Surround",
    }
    perimeter = []
    for point in points[::4]:
        hit, _, _, _, obj, _ = bpy.context.scene.ray_cast(
            depsgraph, Vector((point.x, side * 1.5, point.z)), Vector((0, -side, 0)), distance=3.0,
        )
        perimeter.append(bool(hit and obj and obj.name in allowed))
    window_perimeter_rays[f"Window_{side:+d}"] = all(perimeter)

    gaps = []
    for point in points:
        local = body.matrix_world.inverted() @ point
        gaps.append(body_tree.find_nearest(local)[3])
    window_shell_gaps[f"Window_{side:+d}"] = max(gaps)

cover_rays = {}
for side in (-1, 1):
    hit, _, _, _, obj, _ = bpy.context.scene.ray_cast(
        depsgraph, Vector((-0.650, side * 1.5, 0.540)), Vector((0, -side, 0)), distance=3.0,
    )
    cover_rays[f"Side_Intake_{side:+d}"] = bool(hit and obj and obj.name == f"NSX_V2_Side_Intake_{side:+d}")
for label, origin, direction, expected in (
    ("Front_Intake", Vector((3.0, 0.0, 0.360)), Vector((-1, 0, 0)), "NSX_V2_Front_Intake"),
    ("Tail_Bar", Vector((-3.0, 0.0, 0.750)), Vector((1, 0, 0)), "NSX_V2_Tail_Bar"),
):
    hit, _, _, _, obj, _ = bpy.context.scene.ray_cast(depsgraph, origin, direction, distance=3.0)
    cover_rays[label] = bool(hit and obj and obj.name == expected)

glazing_body_clearance = {}
for label, x in (("Windshield", 0.55), ("Rear_Glass", -0.85)):
    hit, _, _, _ = body.ray_cast(Vector((x, 0.0, 1.4)), Vector((0, 0, -1)), distance=0.70)
    glazing_body_clearance[label] = not hit
roof_present = body.ray_cast(Vector((-0.20, 0.0, 1.4)), Vector((0, 0, -1)), distance=0.70)[0]

rear_surround = bpy.data.objects["NSX_V2_Rear_Glass_Surround"]
rear_glass_gap = max(
    body_tree.find_nearest(body.matrix_world.inverted() @ point)[3]
    for point in curve_points(rear_surround)
)

cabin_tub_rays = {}
for x, y in (
    (-0.85, 0.0), (-0.85, -0.55), (-0.85, 0.55),
    (0.55, -0.55), (0.55, 0.55), (0.20, -0.55), (0.20, 0.55),
    (-0.85, -0.66), (-0.85, 0.66), (0.20, -0.66), (0.20, 0.66),
    (0.55, -0.66), (0.55, 0.66),
):
    side = 1 if y > 0.0 else -1
    tub = bpy.data.objects[
        f"NSX_V2_Cabin_Tub_Side_{side:+d}" if abs(y) >= 0.60 else "NSX_V2_Cabin_Tub_Floor"
    ]
    hit, _, _, _ = tub.ray_cast(
        tub.matrix_world.inverted() @ Vector((x, y, 0.800)), Vector((0, 0, -1)), distance=0.55,
    )
    cabin_tub_rays[f"{x:+.2f}_{y:+.2f}"] = bool(hit)

open_or_nonmanifold = {
    obj.name: topology(obj) for obj in bpy.context.scene.objects
    if obj.type == "MESH" and any(topology(obj).values())
}
report = {
    "blend": str(BLEND),
    "blender_version": bpy.app.version_string,
    "target": TARGET,
    "measured": measured,
    "delta": {key: measured[key] - TARGET[key] for key in TARGET},
    "wheel_arch_center_rays_clear": arch,
    "wheel_arch_upper_rays_clear": upper_arch,
    "arch_seam_max_gap_m": arch_seam_gaps,
    "arch_lip_min_overlap_m": arch_lip_overlap,
    "side_glass_objects": side_glass_names,
    "side_glass_outermost_rays": side_glass_rays,
    "window_perimeter_coverage_rays": window_perimeter_rays,
    "window_shell_seam_max_gap_m": window_shell_gaps,
    "cover_surface_rays": cover_rays,
    "glazing_body_clearance": glazing_body_clearance,
    "painted_roof_present": roof_present,
    "rear_glass_shell_seam_max_gap_m": rear_glass_gap,
    "cabin_tub_cover_rays": cabin_tub_rays,
    "cabin_tub_objects": sorted(
        obj.name for obj in bpy.context.scene.objects if obj.name.startswith("NSX_V2_Cabin_Tub_")
    ),
    "temporary_cutters_remaining": [
        obj.name for obj in bpy.context.scene.objects if obj.name.startswith("TEMP_")
    ],
    "unwanted_greenhouse_objects": sorted(
        obj.name for obj in bpy.context.scene.objects
        if any(token in obj.name for token in ("Buttress", "B_Pillar", "Quarter_Glass", "Roof_Rail"))
    ),
    "body_shell_topology": topology(body),
    "open_or_nonmanifold_meshes": open_or_nonmanifold,
    "objects": len(bpy.context.scene.objects),
}
report["passed"] = (
    all(abs(report["delta"][key]) <= 0.003 for key in TARGET)
    and all(arch.values())
    and all(upper_arch.values())
    and all(gap <= 0.008 for gap in arch_seam_gaps.values())
    and all(overlap >= 0.002 for overlap in arch_lip_overlap.values())
    and side_glass_names == ["NSX_V2_Side_Glass_+1", "NSX_V2_Side_Glass_-1"]
    and all(side_glass_rays.values())
    and all(window_perimeter_rays.values())
    and all(gap <= 0.006 for gap in window_shell_gaps.values())
    and all(cover_rays.values())
    and all(glazing_body_clearance.values())
    and roof_present
    and rear_glass_gap <= 0.010
    and all(cabin_tub_rays.values())
    and len(report["cabin_tub_objects"]) == 5
    and not report["temporary_cutters_remaining"]
    and not report["unwanted_greenhouse_objects"]
    and not any(report["body_shell_topology"].values())
    and not open_or_nonmanifold
)
check_dir = Path("/tmp/blender-works/NSX")
check_dir.mkdir(parents=True, exist_ok=True)
(check_dir / "nsx_v2_reopen_verification.json").write_text(
    json.dumps(report, indent=2, sort_keys=True) + "\n", encoding="utf-8",
)
print(json.dumps(report, indent=2, sort_keys=True))
if not report["passed"]:
    raise SystemExit(1)
