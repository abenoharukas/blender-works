#!/usr/bin/env python3
"""Independently reopen and verify the saved NSX NA1 v3 scene."""

from __future__ import annotations

import json
import math
import sys
from pathlib import Path

import bpy
from mathutils import Vector

ROOT = Path(__file__).resolve().parent
CHECK_DIR = Path("/tmp/blender-works/NSX")
BLEND_PATH = ROOT / "out" / "nsx_na1_v3.blend"
REPORT_PATH = CHECK_DIR / "nsx_v3_verification_report.json"

TARGET = {
    "length": 4.430,
    "width_excluding_mirrors": 1.810,
    "height": 1.170,
    "wheelbase": 2.530,
    "front_track": 1.510,
    "rear_track": 1.530,
    "ground_clearance": 0.135,
}
TOLERANCE = 0.010
COLLECTIONS = ("Body", "Glass", "Wheels", "Trim", "Interior", "Lights")
ARCHES = (
    ("Front", 1.265, 0.355, 0.315),
    ("Rear", -1.265, 0.365, 0.325),
)
RENDERS = {
    "front": ("v3-ortho-front.png", (1200, 1200)),
    "rear": ("v3-ortho-rear.png", (1200, 1200)),
    "side": ("v3-ortho-side.png", (1200, 1200)),
    "top": ("v3-ortho-top.png", (1200, 1200)),
    "3q": ("v3-3q-front.png", (1400, 900)),
    "rear3q": ("v3-3q-rear.png", (1400, 900)),
}


def bounds(objects):
    points = []
    for obj in objects:
        if obj.type not in {"MESH", "CURVE", "FONT", "SURFACE"}:
            continue
        points.extend(obj.matrix_world @ Vector(corner) for corner in obj.bound_box)
    if not points:
        raise RuntimeError("No measurable objects")
    return (
        Vector((min(p.x for p in points), min(p.y for p in points), min(p.z for p in points))),
        Vector((max(p.x for p in points), max(p.y for p in points), max(p.z for p in points))),
    )


def boundary_edge_count(obj):
    import bmesh

    bm = bmesh.new()
    bm.from_mesh(obj.data)
    count = sum(edge.is_boundary for edge in bm.edges)
    bm.free()
    return count


def main():
    errors = []
    warnings = []
    if not BLEND_PATH.exists():
        raise SystemExit(f"Missing blend: {BLEND_PATH}")

    bpy.ops.wm.open_mainfile(filepath=str(BLEND_PATH))
    scene = bpy.context.scene
    bpy.context.view_layer.update()

    if scene.unit_settings.system != "METRIC" or abs(scene.unit_settings.scale_length - 1.0) > 1e-6:
        errors.append("Scene is not metric at unit scale 1.0")

    if scene.render.engine != "BLENDER_EEVEE":
        errors.append(f"Unexpected preview render engine: {scene.render.engine}")
    if hasattr(scene.eevee, "use_raytracing") and scene.eevee.use_raytracing:
        errors.append("EEVEE raytracing must stay disabled to avoid false occluders on the open shell")

    collection_counts = {}
    for name in COLLECTIONS:
        collection = bpy.data.collections.get(name)
        count = len(collection.objects) if collection else 0
        collection_counts[name] = count
        if count == 0:
            errors.append(f"Missing or empty collection: {name}")

    temp_objects = [obj.name for obj in scene.objects if obj.name.startswith("TEMP_")]
    if temp_objects:
        errors.append(f"Temporary objects remain: {temp_objects}")

    boolean_modifiers = [
        f"{obj.name}:{modifier.name}"
        for obj in scene.objects
        for modifier in obj.modifiers
        if modifier.type == "BOOLEAN"
    ]
    if boolean_modifiers:
        errors.append(f"Unapplied boolean modifiers: {boolean_modifiers}")

    body = bpy.data.objects.get("NSX_V3_Body_Shell")
    if body is None or body.type != "MESH":
        raise SystemExit("Missing NSX_V3_Body_Shell mesh")
    body_boundary_edges = boundary_edge_count(body)
    if not 120 < body_boundary_edges <= 180:
        errors.append(f"Unexpected open-shell boundary count: {body_boundary_edges}")

    non_finite = []
    for obj in scene.objects:
        if obj.type != "MESH":
            continue
        for vertex in obj.data.vertices:
            if not all(math.isfinite(value) for value in vertex.co):
                non_finite.append(obj.name)
                break
    if non_finite:
        errors.append(f"Meshes with non-finite vertices: {sorted(set(non_finite))}")

    invalid_loops = []
    for obj in scene.objects:
        if obj.type != "MESH":
            continue
        vertex_count = len(obj.data.vertices)
        if any(loop.vertex_index >= vertex_count for loop in obj.data.loops):
            invalid_loops.append(obj.name)
    if invalid_loops:
        errors.append(f"Meshes with invalid loop vertex indices: {sorted(set(invalid_loops))}")

    body_objects = [
        obj
        for obj in scene.objects
        if any(collection.name in {"Body", "Glass", "Trim", "Lights"} for collection in obj.users_collection)
        and not bool(obj.get("exclude_from_body_dimensions", False))
    ]
    model_objects = [
        obj for obj in scene.objects if any(collection.name in COLLECTIONS for collection in obj.users_collection)
    ]
    bmin, bmax = bounds(body_objects)
    amin, amax = bounds(model_objects)

    tyres = [
        obj
        for obj in model_objects
        if obj.name.startswith("NSX_V3_Wheel_") and obj.name.endswith("_Tyre")
    ]
    if len(tyres) != 4:
        errors.append(f"Expected four tyre meshes, found {len(tyres)}")
    tyre_geometry = {}
    tyre_centres = {}
    centres = {
        obj.name: (float(obj["axle_x"]), float(obj["track"]), float(obj["tyre_radius"]))
        for obj in tyres
    }
    for obj in tyres:
        tmin, tmax = bounds([obj])
        centre = (tmin + tmax) * 0.5
        radius = (tmax.z - tmin.z) * 0.5
        tyre_geometry[obj.name] = {
            "centre": [float(value) for value in centre],
            "radius": radius,
            "bounds_min": [float(value) for value in tmin],
            "bounds_max": [float(value) for value in tmax],
        }
        if abs(centre.z - radius) > 1e-5:
            errors.append(f"Tyre is not standing on Z=0: {obj.name}")
        tyre_centres[obj.name] = (
            float(centre.x),
            float(abs(centre.y) * 2.0),
            float(radius),
        )
    for name, (axle_x, track, radius) in centres.items():
        measured_axle, measured_track, measured_radius = tyre_centres[name]
        if (
            abs(measured_axle - axle_x) > 1e-5
            or abs(measured_track - track) > 1e-5
            or abs(measured_radius - radius) > 1e-5
        ):
            errors.append(f"Tyre geometry disagrees with its properties: {name}")

    front_x = sorted({round(values[0], 6) for name, values in tyre_centres.items() if "Front" in name})
    rear_x = sorted({round(values[0], 6) for name, values in tyre_centres.items() if "Rear" in name})
    front_track = sorted({round(values[1], 6) for name, values in tyre_centres.items() if "Front" in name})
    rear_track = sorted({round(values[1], 6) for name, values in tyre_centres.items() if "Rear" in name})

    measured = {
        "length": bmax.x - bmin.x,
        "width_excluding_mirrors": bmax.y - bmin.y,
        "height": bmax.z,
        "wheelbase": front_x[0] - rear_x[0],
        "front_track": front_track[0],
        "rear_track": rear_track[0],
        "ground_clearance": bmin.z,
    }
    delta = {key: measured[key] - TARGET[key] for key in TARGET}
    for key, value in delta.items():
        if abs(value) > TOLERANCE:
            errors.append(f"{key} delta {value:+.6f} m exceeds tolerance {TOLERANCE:.3f} m")

    arch_checks = {}
    for label, axle, arch_radius, tyre_radius in ARCHES:
        for side in (-1, 1):
            origin = Vector((axle, side * 1.5, tyre_radius))
            direction = Vector((0.0, -side, 0.0))
            centre_hit, _, _, _ = body.ray_cast(origin, direction, distance=3.0)
            lower_z = tyre_radius + arch_radius - 0.015
            upper_z = tyre_radius + arch_radius + 0.035
            lower_hit, _, _, _ = body.ray_cast(Vector((axle, side * 1.5, lower_z)), direction, distance=3.0)
            upper_hit, _, _, _ = body.ray_cast(Vector((axle, side * 1.5, upper_z)), direction, distance=3.0)
            key = f"{label}_{side:+d}"
            arch_checks[key] = {
                "center_clear": not centre_hit,
                "lower_crown_clear": not lower_hit,
                "upper_body_present": upper_hit,
                "radial_clearance": arch_radius - tyre_radius,
            }
            if centre_hit or lower_hit or not upper_hit:
                errors.append(f"Wheel-arch ray check failed: {key}")

    required_objects = (
        "NSX_V3_Front_Fascia",
        "NSX_V3_Rear_Fascia",
        "NSX_V3_Rear_Spoiler",
        "NSX_V3_Windshield",
        "NSX_V3_Rear_Glass",
        "NSX_V3_PopUp_Cover_-1",
        "NSX_V3_PopUp_Cover_+1",
        "NSX_V3_Headlight_Gasket_-1",
        "NSX_V3_Headlight_Gasket_+1",
        "NSX_V3_Headlight_Lens_-1",
        "NSX_V3_Headlight_Lens_+1",
    )
    for name in required_objects:
        if bpy.data.objects.get(name) is None:
            errors.append(f"Missing required object: {name}")

    component_bounds = {}
    for name in (
        "NSX_V3_Windshield",
        "NSX_V3_PopUp_Cover_-1",
        "NSX_V3_PopUp_Cover_+1",
        "NSX_V3_Rear_Spoiler",
        "NSX_V3_Headlight_Gasket_-1",
        "NSX_V3_Headlight_Gasket_+1",
        "NSX_V3_Headlight_Lens_-1",
        "NSX_V3_Headlight_Lens_+1",
    ):
        obj = bpy.data.objects.get(name)
        if obj is None:
            continue
        cmin, cmax = bounds([obj])
        component_bounds[name] = {
            "min": [float(value) for value in cmin],
            "max": [float(value) for value in cmax],
            "size": [float(value) for value in cmax - cmin],
        }

    # Off-centre fascia details must remain on their own side.  A fan built
    # from the vehicle centre instead of the opening centre creates huge,
    # false triangular skins that are obvious only in rendered views.
    for obj in scene.objects:
        if not any(token in obj.name for token in ("Fog_Lamp_", "Front_Indicator_", "Brake_Duct_", "Tail_Lens_", "Rear_Indicator_")):
            continue
        omin, omax = bounds([obj])
        if obj.name.endswith("_-1"):
            if omax.y >= (0.10 if "Tail_Lens_" in obj.name else -0.10):
                errors.append(f"Negative-side fascia detail crosses centre: {obj.name}")
        if obj.name.endswith("_+1"):
            if omin.y <= (-0.10 if "Tail_Lens_" in obj.name else 0.10):
                errors.append(f"Positive-side fascia detail crosses centre: {obj.name}")

    windshield = bpy.data.objects.get("NSX_V3_Windshield")
    if windshield is not None:
        wmin, wmax = bounds([windshield])
        # The side drawing gives a 520 mm windscreen projection.  The small
        # analytic bow contributes 15 mm to saved mesh bounds.
        if not 0.520 <= wmax.x - wmin.x <= 0.560:
            errors.append(f"Unexpected windshield length: {wmax.x - wmin.x:.4f} m")

    front_fascia = bpy.data.objects.get("NSX_V3_Front_Fascia")
    for side in (-1, 1):
        suffix = f"{side:+d}"
        gasket = bpy.data.objects.get(f"NSX_V3_Headlight_Gasket_{suffix}")
        lens = bpy.data.objects.get(f"NSX_V3_Headlight_Lens_{suffix}")
        if gasket is None or lens is None:
            continue
        gmin, gmax = bounds([gasket])
        lmin, lmax = bounds([lens])
        gcentre = (gmin + gmax) * 0.5
        lcentre = (lmin + lmax) * 0.5
        if abs(gcentre.y - lcentre.y) > 1e-4 or abs(gcentre.z - lcentre.z) > 1e-4:
            errors.append(f"Headlight cover is offset from its gasket: {suffix}")
        # Closed NA1 apertures are approximately 420 x 96 mm in the front
        # drawing; the lens sits inside that outline with a fine even reveal.
        if not (0.415 <= gmax.y - gmin.y <= 0.425 and 0.090 <= gmax.z - gmin.z <= 0.100):
            errors.append(f"Unexpected headlight gasket size: {suffix}")
        if not (0.405 <= lmax.y - lmin.y <= 0.415 and 0.085 <= lmax.z - lmin.z <= 0.095):
            errors.append(f"Unexpected headlight cover size: {suffix}")
        reveal_y = (gmax.y - gmin.y - (lmax.y - lmin.y)) * 0.5
        reveal_z = (gmax.z - gmin.z - (lmax.z - lmin.z)) * 0.5
        if not (0.0015 <= reveal_y <= 0.0040 and 0.0015 <= reveal_z <= 0.0040):
            errors.append(f"Headlight perimeter reveal is not fine: {suffix}")
        if front_fascia is not None:
            cy = side * 0.510
            for y, z in ((cy, 0.665), (cy, 0.700), (side * 0.690, 0.665)):
                hit, _, _, _ = front_fascia.ray_cast(Vector((3.0, y, z)), Vector((-1.0, 0.0, 0.0)), distance=2.0)
                if hit:
                    errors.append(f"Headlight opening is not aligned with its cover: {suffix}")
                    break

    plate = bpy.data.objects.get("NSX_V3_Front_Plate")
    intake = bpy.data.objects.get("NSX_V3_Front_Intake")
    if plate is not None and intake is not None:
        pmin, pmax = bounds([plate])
        imin, imax = bounds([intake])
        if not (imin.y <= pmin.y and pmax.y <= imax.y and imin.z <= pmin.z and pmax.z <= imax.z):
            errors.append("Front plate is not contained by the central intake opening")

    hood_profile = None
    hood = bpy.data.objects.get("NSX_V3_Hood_Center_Panel")
    if hood is None or hood.type != "MESH":
        errors.append("Missing NSX_V3_Hood_Center_Panel mesh")
    else:
        centerline = sorted(
            (hood.matrix_world @ vertex.co for vertex in hood.data.vertices if abs((hood.matrix_world @ vertex.co).y) < 0.025),
            key=lambda point: point.x,
        )
        heights = [float(point.z) for point in centerline]
        if len(heights) < 8:
            errors.append(f"Insufficient hood centerline samples: {len(heights)}")
        else:
            drop = heights[0] - heights[-1]
            monotonic = all(b <= a + 1e-5 for a, b in zip(heights, heights[1:]))
            hood_profile = {
                "rear_center_z": heights[0],
                "front_center_z": heights[-1],
                "drop_rear_to_front": drop,
                "monotonic_down_forward": monotonic,
                "samples": len(heights),
            }
            if drop < 0.040:
                errors.append(f"Hood does not descend toward the nose: {drop:.4f} m")
            if not monotonic:
                errors.append("Hood centerline has a reverse slope toward the nose")

    for name in ("NSX_V3_PopUp_Cover_-1", "NSX_V3_PopUp_Cover_+1"):
        obj = bpy.data.objects.get(name)
        if obj is None:
            continue
        pmin, pmax = bounds([obj])
        analytic_x = list(obj.get("analytic_x_bounds", []))
        if len(analytic_x) != 2 or abs(analytic_x[0] - 1.500) > 1e-5 or abs(analytic_x[1] - 1.960) > 1e-5:
            errors.append(f"Unexpected analytic pop-up cover X bounds: {name}")
        # body_point_x pulls the upper nose inward, so saved mesh bounds are
        # intentionally narrower than the analytic cover rectangle.
        if not (1.48 <= pmin.x <= 1.52 and 1.86 <= pmax.x <= 1.91):
            errors.append(f"Unexpected deformed pop-up cover X bounds: {name}")
        if not (0.22 <= min(abs(pmin.y), abs(pmax.y)) <= 0.30 and 0.72 <= max(abs(pmin.y), abs(pmax.y)) <= 0.80):
            errors.append(f"Unexpected pop-up cover Y bounds: {name}")
    spoiler = bpy.data.objects.get("NSX_V3_Rear_Spoiler")
    if spoiler is not None:
        smin, smax = bounds([spoiler])
        if not (-2.09 <= smin.x <= -2.03 and -1.99 <= smax.x <= -1.93):
            errors.append("Unexpected rear spoiler X bounds")
        if not 1.44 <= smax.y - smin.y <= 1.52:
            errors.append("Unexpected rear spoiler width")
        if not 0.030 <= smax.z - smin.z <= 0.075:
            errors.append("Unexpected rear spoiler airfoil height")

    cameras = [obj.name for obj in scene.objects if obj.type == "CAMERA"]
    for name in ("Camera_V3_Front", "Camera_V3_Rear", "Camera_V3_Side", "Camera_V3_Top", "Camera_V3_ThreeQuarter", "Camera_V3_RearThreeQuarter"):
        if name not in cameras:
            errors.append(f"Missing camera: {name}")

    render_checks = {}
    for view, (filename, expected_size) in RENDERS.items():
        path = CHECK_DIR / filename
        if not path.exists():
            errors.append(f"Missing render: {filename}")
            render_checks[view] = {"exists": False}
            continue
        image = bpy.data.images.load(str(path), check_existing=False)
        size = tuple(image.size)
        bpy.data.images.remove(image)
        render_checks[view] = {
            "exists": True,
            "size": size,
            "newer_than_blend": path.stat().st_mtime >= BLEND_PATH.stat().st_mtime,
        }
        if size != expected_size:
            errors.append(f"Unexpected render size for {filename}: {size}")
        if path.stat().st_mtime < BLEND_PATH.stat().st_mtime:
            warnings.append(f"Render predates saved blend: {filename}")

    report = {
        "blend": str(BLEND_PATH),
        "blender_version": bpy.app.version_string,
        "render_engine": scene.render.engine,
        "eevee_raytracing": bool(getattr(scene.eevee, "use_raytracing", False)),
        "passed": not errors,
        "errors": errors,
        "warnings": warnings,
        "target": TARGET,
        "tolerance": TOLERANCE,
        "measured": measured,
        "delta": delta,
        "body_envelope_min": list(bmin),
        "body_envelope_max": list(bmax),
        "full_model_dimensions": list(amax - amin),
        "body_boundary_edges": body_boundary_edges,
        "invalid_loop_meshes": sorted(set(invalid_loops)),
        "component_bounds": component_bounds,
        "collection_counts": collection_counts,
        "wheel_centers": tyre_centres,
        "wheel_geometry": tyre_geometry,
        "wheel_arch_checks": arch_checks,
        "hood_centerline": hood_profile,
        "cameras": cameras,
        "renders": render_checks,
    }
    CHECK_DIR.mkdir(parents=True, exist_ok=True)
    REPORT_PATH.write_text(json.dumps(report, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    print(json.dumps(report, indent=2, sort_keys=True))
    if errors:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
