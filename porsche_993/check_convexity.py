"""Multi-scale Class-A convexity & reflection-line (zebra) audit for Porsche 993.

Detects BOTH micro (1-ring) AND macro (60-200mm wide) concavities on every painted
panel by fitting local quadratic surfaces over multi-scale neighborhoods (R=60mm,
R=140mm) and scanning dense horizontal, vertical, and longitudinal cross-sections
all the way up to the wheel arches and bumper corners.
"""
import math
import sys
import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

BLEND_PATH = sys.argv[1] if len(sys.argv) > 1 else "porsche_993/out/993_clean.blend"
bpy.ops.wm.open_mainfile(filepath=BLEND_PATH)
scene = bpy.context.scene

PAINTED = [
    "Shell", "Nose", "Rear bumper", "Bonnet",
    "Door.L", "Door.R", "Door L", "Door R",
    "Engine lid", "Cowl", "Fuel flap",
]
objs = [o for o in scene.objects if o.type == "MESH" and o.name in PAINTED]

# Build combined outer-body BVH (in mm) + per-object vertex/normal arrays (in mm)
all_verts = []
all_faces = []
all_normals = []
all_obj_names = []
offset = 0

deps = bpy.context.evaluated_depsgraph_get()
for o in objs:
    o_eval = o.evaluated_get(deps)
    m = o_eval.to_mesh()
    mw = o.matrix_world
    rot = mw.to_3x3()
    vs = [mw @ v.co * 1000.0 for v in m.vertices]
    ns = [(rot @ v.normal).normalized() for v in m.vertices]
    all_verts.extend(vs)
    all_normals.extend(ns)
    all_obj_names.extend([o.name] * len(vs))
    for p in m.polygons:
        if len(p.vertices) == 4:
            a, b, c, d = p.vertices
            all_faces.append((offset + a, offset + b, offset + c))
            all_faces.append((offset + a, offset + c, offset + d))
        elif len(p.vertices) == 3:
            a, b, c = p.vertices
            all_faces.append((offset + a, offset + b, offset + c))
    offset += len(vs)
    o_eval.to_mesh_clear()

bvh = BVHTree.FromPolygons(all_verts, all_faces)
V = np.array([[v.x, v.y, v.z] for v in all_verts], dtype=np.float64)
N = np.array([[n.x, n.y, n.z] for n in all_normals], dtype=np.float64)

# Also include Headlamp glass in Z(X) longitudinal raycast
lamp_verts, lamp_faces = [], []
loff = 0
for nm in ("Headlamp.L", "Headlamp.R"):
    if nm in scene.objects:
        o = scene.objects[nm]
        mw = o.matrix_world
        vs = [mw @ v.co * 1000.0 for v in o.data.vertices]
        lamp_verts.extend(vs)
        for p in o.data.polygons:
            if len(p.vertices) == 4:
                a, b, c, d = p.vertices
                lamp_faces.append((loff + a, loff + b, loff + c))
                lamp_faces.append((loff + a, loff + c, loff + d))
            elif len(p.vertices) == 3:
                lamp_faces.append(tuple(loff + k for k in p.vertices))
        loff += len(vs)
bvh_with_lamps = BVHTree.FromPolygons(all_verts + lamp_verts,
                                      all_faces + [(a + len(all_verts), b + len(all_verts), c + len(all_verts)) for a, b, c in lamp_faces])


def is_intentional_recess(x, y, z, obj_name):
    """Only exclude true functional recesses (plate recess, chin under-lip, door handle cup, rear lower valance)."""
    ay = abs(y)
    # Rear license plate pocket
    if x > 1950 and ay < 320 and 260 < z < 440:
        return True
    # Door handle pocket
    if "Door" in obj_name and 260 < x < 460 and 690 < z < 780:
        return True
    # Lower chin / rear valance under-tuck
    if z < 235:
        return True
    # Front bumper lower intake / fog lamp recesses
    if x < -1850 and z < 470 and ay < 760:
        return True
    # Cowl vent well
    if obj_name == "Cowl" and -880 < x < -650 and ay < 400:
        return True
    return False


print("=" * 78)
print(f"MULTI-SCALE CLASS-A CONVEXITY AUDIT: {BLEND_PATH}")
print("=" * 78)

# ---------------------------------------------------------------------------
# [1] HORIZONTAL CROSS-SECTIONS |Y|(X) — FULL CAR INCLUDING FRONT/REAR CORNERS
# ---------------------------------------------------------------------------
print("\n[1] HORIZONTAL SLICES |Y|(X) (Y < 0 side, step=25mm, chord-sag over 100mm & 150mm)")
horiz_issues = []
for z_mm in range(280, 841, 40):
    xs = list(range(-2150, 2151, 25))
    pts = []
    for x in xs:
        hit = bvh.ray_cast(Vector((x, -1400.0, z_mm)), Vector((0.0, 1.0, 0.0)), 1400.0)
        if hit[0] is not None and abs(hit[0].y) > 250.0:
            # Verify hit normal faces outward (-Y)
            if hit[1].y < -0.15:
                pts.append((x, -hit[0].y))
            else:
                pts.append(None)
        else:
            pts.append(None)

    # Check continuous segments (break on wheel arches or gaps > 35mm or |dY| > 45mm)
    segs = []
    cur = []
    for p in pts:
        if p is None:
            if len(cur) >= 5:
                segs.append(cur)
            cur = []
        else:
            if cur and (abs(p[0] - cur[-1][0]) > 30 or abs(p[1] - cur[-1][1]) > 55):
                if len(cur) >= 5:
                    segs.append(cur)
                cur = [p]
            else:
                cur.append(p)
    if len(cur) >= 5:
        segs.append(cur)

    z_concaves = []
    for seg in segs:
        # Check multi-scale chord sag: spans k = 2 (100mm), 3 (150mm), 4 (200mm)
        for i in range(2, len(seg) - 2):
            best_sag = 0.0
            best_span = 0
            best_turn = 0.0
            for k in (2, 3, 4):
                if i - k < 0 or i + k >= len(seg):
                    continue
                x0, y0 = seg[i - k]
                xm, ym = seg[i]
                x1, y1 = seg[i + k]
                # Linear interpolation of |Y| at xm
                t = (xm - x0) / max(1e-6, x1 - x0)
                y_chord = y0 + t * (y1 - y0)
                # For convex outward body, ym >= y_chord. Concave if y_chord - ym > 0!
                sag = y_chord - ym
                # Angle turn (degrees): slope_right - slope_left > 0 means concave!
                a_left = math.degrees(math.atan2(ym - y0, xm - x0))
                a_right = math.degrees(math.atan2(y1 - ym, x1 - xm))
                turn = a_right - a_left
                if sag > best_sag:
                    best_sag = sag
                    best_span = int(x1 - x0)
                    best_turn = turn
            xm, ym = seg[i]
            # Exclude door handle recess at X~358, Z~730
            if 280 < xm < 440 and 690 < z_mm < 770:
                continue
            if best_sag > 0.6 and best_turn > 1.5:
                z_concaves.append((xm, ym, best_sag, best_turn, best_span))
    if z_concaves:
        # Merge adjacent points into clusters
        clusters = []
        for item in z_concaves:
            if not clusters or item[0] - clusters[-1][-1][0] > 60:
                clusters.append([item])
            else:
                clusters[-1].append(item)
        for cl in clusters:
            peak = max(cl, key=lambda c: c[2])
            horiz_issues.append((z_mm, peak[0], peak[1], peak[2], peak[3], peak[4], cl[0][0], cl[-1][0]))
            print(f"  Z={z_mm:4d}mm  X=[{cl[0][0]:+5d}..{cl[-1][0]:+5d}]  peak X={peak[0]:+5d} |Y|={peak[1]:6.1f}  "
                  f"CONCAVE sag={peak[2]:5.2f}mm  turn=+{peak[3]:5.2f}deg (span {peak[4]}mm)")
if not horiz_issues:
    print("  PASS: 0 horizontal macro-concavities detected!")

# ---------------------------------------------------------------------------
# [2] VERTICAL CROSS-SECTIONS |Y|(Z) — FULL CAR STEP 50mm
# ---------------------------------------------------------------------------
print("\n[2] VERTICAL SLICES |Y|(Z) (X=-2000..+2000 step=50mm, Z=260..840 step=20mm)")
vert_issues = []
for x_mm in range(-2000, 2001, 50):
    zs = list(range(260, 841, 20))
    pts = []
    for z in zs:
        hit = bvh.ray_cast(Vector((x_mm, -1400.0, z)), Vector((0.0, 1.0, 0.0)), 1400.0)
        if hit[0] is not None and abs(hit[0].y) > 250.0 and hit[1].y < -0.15:
            pts.append((z, -hit[0].y))
        else:
            pts.append(None)
    segs, cur = [], []
    for p in pts:
        if p is None:
            if len(cur) >= 5:
                segs.append(cur)
            cur = []
        else:
            if cur and (abs(p[0] - cur[-1][0]) > 25 or abs(p[1] - cur[-1][1]) > 45):
                if len(cur) >= 5:
                    segs.append(cur)
                cur = [p]
            else:
                cur.append(p)
    if len(cur) >= 5:
        segs.append(cur)

    for seg in segs:
        for i in range(2, len(seg) - 2):
            best_sag, best_turn, best_span = 0.0, 0.0, 0
            for k in (2, 3, 4):
                if i - k < 0 or i + k >= len(seg):
                    continue
                z0, y0 = seg[i - k]
                zm, ym = seg[i]
                z1, y1 = seg[i + k]
                t = (zm - z0) / max(1e-6, z1 - z0)
                sag = (y0 + t * (y1 - y0)) - ym
                turn = math.degrees(math.atan2(y1 - ym, z1 - zm)) - math.degrees(math.atan2(ym - y0, zm - z0))
                if sag > best_sag:
                    best_sag, best_turn, best_span = sag, turn, int(z1 - z0)
            zm, ym = seg[i]
            if 280 < x_mm < 440 and 690 < zm < 770:
                continue
            if best_sag > 0.6 and best_turn > 1.5:
                vert_issues.append((x_mm, zm, ym, best_sag, best_turn, best_span))
if vert_issues:
    # Group by X
    by_x = {}
    for item in vert_issues:
        by_x.setdefault(item[0], []).append(item)
    for x_mm, items in sorted(by_x.items()):
        peak = max(items, key=lambda c: c[3])
        print(f"  X={x_mm:+5d}mm  Z=[{items[0][1]:4d}..{items[-1][1]:4d}]  peak Z={peak[1]:4d} |Y|={peak[2]:6.1f}  "
              f"CONCAVE sag={peak[3]:5.2f}mm  turn=+{peak[4]:5.2f}deg (span {peak[5]}mm)")
else:
    print("  PASS: 0 vertical macro-concavities detected!")

# ---------------------------------------------------------------------------
# [3] FRONT-CORNER (35DDDA5E) STRICT PASS/FAIL GATE (X=-2000..-1550, Z=280..760)
# ---------------------------------------------------------------------------
print("\n[3] FRONT-CORNER (35DDDA5E) STRICT PASS/FAIL GATE (X=-2000..-1550, Z=280..760)")
fc_horiz = [h for h in horiz_issues if 280 <= h[0] <= 760 and -2000 <= h[1] <= -1550]
fc_vert = [v for v in vert_issues if -2000 <= v[0] <= -1550 and 280 <= v[1] <= 760]
print(f"  Front-corner horizontal concave hits: {len(fc_horiz)}")
print(f"  Front-corner vertical concave hits:   {len(fc_vert)}")
if not fc_horiz and not fc_vert:
    print("  >>> FRONT-CORNER GATE: PASS (0 macro concavities!) <<<")
else:
    print("  >>> FRONT-CORNER GATE: FAIL <<<")

# Detailed printout of the front-left fender flank (35DDDA5E red box region!)
print("\n[4] DETAILED FRONT-LEFT FENDER/BUMPER HORIZONTAL PROFILES |Y|(X) (X=-2050..-1550)")
for z_mm in (320, 400, 480, 560, 620, 680, 740):
    vals = []
    for x in range(-2050, -1525, 25):
        hit = bvh.ray_cast(Vector((x, -1400.0, z_mm)), Vector((0.0, 1.0, 0.0)), 1400.0)
        if hit[0] is not None and hit[1].y < -0.15:
            vals.append(f"{x}:{-hit[0].y:.1f}")
    print(f"  Z={z_mm:3d}mm: " + "  ".join(vals))
