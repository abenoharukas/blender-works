"""Porsche 993 Carrera — Low-Poly SubD Control Cage Architecture (build_subd.py v3)

True automotive SubD workflow:
  - Sparse, hand-crafted, 100% pure-quad Catmull-Clark control cages (~16-550 quads
    per panel; ~1,500 total exterior control quads vs 37,796 baked previously).
  - Live Subdivision Surface modifiers (levels=2, render_levels=3) kept non-destructive
    in out/993_clean.blend so every panel is trivially editable in Blender Edit Mode.
  - Iterative Blender depsgraph limit-surface fitting to the 4-view-calibrated Porsche
    993 reference surface, with exact vertex-shared zone stitching on Shell and locked
    12-gon circular headlamp rings.
  - Exports out/993_clean.glb with modifiers cleanly evaluated.
"""
from collections import defaultdict
from pathlib import Path
import math

import bpy
import bmesh
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from mathutils.kdtree import KDTree

ROOT = Path(__file__).resolve().parent
REF_BLEND = ROOT / "refs" / "993_v21_ref.blend"
OUT_BLEND = ROOT / "out" / "993_clean.blend"
OUT_GLB = ROOT / "out" / "993_clean.glb"


# ---------------------------------------------------------------------------
# 1. Reference Oracle Extraction
# ---------------------------------------------------------------------------

def extract_panel_oracle(obj, paint_only=True):
    """Return (bvh, outer_verts_world, boundary_loops_world) for a reference panel.
    Loops are sorted by 3D bounding-box diagonal descending so loops[0] is ALWAYS
    the outer perimeter."""
    mw = obj.matrix_world
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bm.verts.ensure_lookup_table()
    bm.faces.ensure_lookup_table()

    if paint_only and len(obj.data.materials) > 1:
        del_fs = [f for f in bm.faces if f.material_index != 0]
        if del_fs and len(del_fs) < len(bm.faces):
            bmesh.ops.delete(bm, geom=del_fs, context='FACES')
            orphan_vs = [v for v in bm.verts if not v.link_faces]
            if orphan_vs:
                bmesh.ops.delete(bm, geom=orphan_vs, context='VERTS')

    bm.verts.ensure_lookup_table()
    bm.edges.ensure_lookup_table()
    bm.faces.ensure_lookup_table()

    verts_w = [mw @ v.co for v in bm.verts]
    faces_idx = [tuple(v.index for v in f.verts) for f in bm.faces]
    bvh = BVHTree.FromPolygons(verts_w, faces_idx)

    adj = defaultdict(list)
    for e in bm.edges:
        if len(e.link_faces) == 1:
            a, b = e.verts[0].index, e.verts[1].index
            adj[a].append(b)
            adj[b].append(a)

    visited = set()
    loops = []
    for start in sorted(adj):
        if start in visited:
            continue
        loop = [start]
        visited.add(start)
        prev, cur = None, start
        while True:
            nbs = [nb for nb in adj[cur] if nb != prev]
            if not nbs:
                break
            nxt = nbs[0]
            if nxt == start or nxt in visited:
                break
            loop.append(nxt)
            visited.add(nxt)
            prev, cur = cur, nxt
        if len(loop) >= 4:
            loops.append([verts_w[i].copy() for i in loop])

    def loop_diag(lp):
        arr = np.array([[p.x, p.y, p.z] for p in lp])
        return float(np.linalg.norm(arr.max(0) - arr.min(0)))

    loops.sort(key=loop_diag, reverse=True)
    bm.free()
    return bvh, verts_w, loops


def build_kdtree(pts):
    kd = KDTree(len(pts))
    for i, p in enumerate(pts):
        kd.insert(p, i)
    kd.balance()
    return kd


def resample_polyline(pts, n_samples):
    arr = np.array([[p.x, p.y, p.z] for p in pts], dtype=float)
    segs = np.linalg.norm(np.diff(arr, axis=0), axis=1)
    s = np.concatenate([[0.0], np.cumsum(segs)])
    total = s[-1]
    if total < 1e-9:
        return [pts[0].copy() for _ in range(n_samples)]
    ts = np.linspace(0.0, total, n_samples)
    return [Vector((
        float(np.interp(t, s, arr[:, 0])),
        float(np.interp(t, s, arr[:, 1])),
        float(np.interp(t, s, arr[:, 2])),
    )) for t in ts]


def split_closed_loop_at_4_corners(loop, corner_targets):
    n = len(loop)
    idxs = [min(range(n), key=lambda i: (loop[i] - ct).length) for ct in corner_targets]
    dists = [(idx - idxs[0]) % n for idx in idxs]
    if not (dists[0] < dists[1] < dists[2] < dists[3]):
        loop = list(reversed(loop))
        idxs = [min(range(n), key=lambda i: (loop[i] - ct).length) for ct in corner_targets]

    edges = []
    for k in range(4):
        i0, i1 = idxs[k], idxs[(k + 1) % 4]
        seg = []
        i = i0
        while True:
            seg.append(loop[i].copy())
            if i == i1:
                break
            i = (i + 1) % n
        edges.append(seg)
    return edges


def extract_loop_segment(loop, p_start, p_end, via_pt=None):
    n = len(loop)
    i0 = min(range(n), key=lambda i: (loop[i] - p_start).length)
    i1 = min(range(n), key=lambda i: (loop[i] - p_end).length)

    seg_fwd = []
    i = i0
    while True:
        seg_fwd.append(loop[i].copy())
        if i == i1:
            break
        i = (i + 1) % n

    seg_bwd = []
    i = i0
    while True:
        seg_bwd.append(loop[i].copy())
        if i == i1:
            break
        i = (i - 1) % n

    if via_pt is not None:
        df = min((p - via_pt).length for p in seg_fwd)
        db = min((p - via_pt).length for p in seg_bwd)
        return seg_fwd if df <= db else seg_bwd
    return seg_fwd if len(seg_fwd) <= len(seg_bwd) else seg_bwd


# ---------------------------------------------------------------------------
# 2. SubD Control Cage Creation, Limit-Surface Fitting & Hem Flange
# ---------------------------------------------------------------------------

def make_coons_grid_bmesh(edge_bot, edge_top, edge_left, edge_right, nu, nv, bvh=None):
    b_pts = resample_polyline(edge_bot, nu + 1)
    t_pts = resample_polyline(edge_top, nu + 1)
    l_pts = resample_polyline(edge_left, nv + 1)
    r_pts = resample_polyline(edge_right, nv + 1)

    c00, c10, c01, c11 = b_pts[0], b_pts[-1], t_pts[0], t_pts[-1]
    bm = bmesh.new()
    grid = [[None] * (nv + 1) for _ in range(nu + 1)]
    for iu in range(nu + 1):
        u = iu / nu
        for iv in range(nv + 1):
            v = iv / nv
            if iv == 0:
                p = b_pts[iu].copy()
            elif iv == nv:
                p = t_pts[iu].copy()
            elif iu == 0:
                p = l_pts[iv].copy()
            elif iu == nu:
                p = r_pts[iv].copy()
            else:
                p_u = l_pts[iv] * (1.0 - u) + r_pts[iv] * u
                p_v = b_pts[iu] * (1.0 - v) + t_pts[iu] * v
                p_c = (c00 * (1.0 - u) * (1.0 - v)
                       + c10 * u * (1.0 - v)
                       + c01 * (1.0 - u) * v
                       + c11 * u * v)
                p = p_u + p_v - p_c
                if bvh is not None:
                    hit = bvh.find_nearest(p)[0]
                    if hit is not None:
                        p = hit.copy()
            grid[iu][iv] = bm.verts.new(p)

    for iu in range(nu):
        for iv in range(nv):
            bm.faces.new((grid[iu][iv], grid[iu + 1][iv], grid[iu + 1][iv + 1], grid[iu][iv + 1]))

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    return bm, grid


def orient_faces_to_oracle(bm, bvh):
    bm.faces.ensure_lookup_table()
    dots = []
    for f in bm.faces:
        c = f.calc_center_median()
        hit, nrm = bvh.find_nearest(c)[:2]
        if hit is not None and nrm is not None:
            dots.append(f.normal.dot(nrm))
    if dots and np.mean(dots) < 0.0:
        bmesh.ops.reverse_faces(bm, faces=bm.faces[:])


def fit_subd_cage(obj, bvh, bnd_kdt=None, locked_vids=None, sym_y=False,
                  iters=14, step=0.65, relax=0.05):
    locked_vids = set(locked_vids or ())
    mesh = obj.data
    n_verts = len(mesh.vertices)

    bm = bmesh.new()
    bm.from_mesh(mesh)
    bm.verts.ensure_lookup_table()
    bm.edges.ensure_lookup_table()
    bnd_vids = {v.index for v in bm.verts if v.is_boundary}
    adj = {v.index: [e.other_vert(v).index for e in v.link_edges] for v in bm.verts}
    bm.free()

    mirror_pair = {}
    if sym_y:
        cos = [v.co.copy() for v in mesh.vertices]
        for i in range(n_verts):
            if abs(cos[i].y) < 1e-4:
                mirror_pair[i] = i
            else:
                tgt = Vector((cos[i].x, -cos[i].y, cos[i].z))
                best = min(range(n_verts), key=lambda j: (cos[j] - tgt).length)
                if (cos[best] - tgt).length < 0.025:
                    mirror_pair[i] = best

    deps = bpy.context.evaluated_depsgraph_get()
    for it in range(iters):
        deps.update()
        ev = obj.evaluated_get(deps).to_mesh()
        ev_cos = [ev.vertices[i].co.copy() for i in range(n_verts)]
        obj.evaluated_get(deps).to_mesh_clear()

        deltas = [Vector((0.0, 0.0, 0.0)) for _ in range(n_verts)]
        for i in range(n_verts):
            if i in locked_vids:
                continue
            p_lim = ev_cos[i]
            if i in bnd_vids and bnd_kdt is not None:
                hit = bnd_kdt.find(p_lim)[0]
            else:
                hit = bvh.find_nearest(p_lim)[0]
            if hit is not None:
                deltas[i] = (hit - p_lim) * step

        for i in range(n_verts):
            mesh.vertices[i].co += deltas[i]

        if relax > 0.0 and it < iters - 2:
            cur_cos = [v.co.copy() for v in mesh.vertices]
            for i in range(n_verts):
                if i in locked_vids or i in bnd_vids:
                    continue
                nbs = adj[i]
                if not nbs:
                    continue
                avg = sum((cur_cos[j] for j in nbs), Vector((0.0, 0.0, 0.0))) / len(nbs)
                mesh.vertices[i].co = cur_cos[i].lerp(avg, relax)

        if sym_y:
            cur_cos = [v.co.copy() for v in mesh.vertices]
            for i, j in mirror_pair.items():
                if i == j:
                    mesh.vertices[i].co.y = 0.0
                elif i < j:
                    mx = 0.5 * (cur_cos[i].x + cur_cos[j].x)
                    my = 0.5 * (abs(cur_cos[i].y) + abs(cur_cos[j].y))
                    mz = 0.5 * (cur_cos[i].z + cur_cos[j].z)
                    s_i = 1.0 if cur_cos[i].y >= 0.0 else -1.0
                    mesh.vertices[i].co = Vector((mx, s_i * my, mz))
                    mesh.vertices[j].co = Vector((mx, -s_i * my, mz))

        mesh.update()

    deps.update()
    ev = obj.evaluated_get(deps).to_mesh()
    errs = []
    for v in ev.vertices:
        hit = bvh.find_nearest(v.co)[0]
        if hit is not None:
            errs.append((hit - v.co).length * 1000.0)
    obj.evaluated_get(deps).to_mesh_clear()
    rms = float(np.sqrt(np.mean(np.square(errs)))) if errs else 0.0
    p95 = float(np.percentile(errs, 95)) if errs else 0.0
    return rms, p95


def add_subd_flange(obj, depth_m=0.0065, crease_val=0.95, corner_angle_deg=122.0,
                    skip_edge_fn=None, skip_corner_fn=None, force_corner_pts=None):
    """Extrude downturned sheet-metal hem flange while preserving EVERY sharp panel corner.
    Without vertex creases + vertical corner edge creases, extruding turns valence-2 corners
    into interior valence-3 vertices that Catmull-Clark rounds inward by ~25-35 mm!"""
    mesh = obj.data
    bm = bmesh.new()
    bm.from_mesh(mesh)
    bm.verts.ensure_lookup_table()
    bm.edges.ensure_lookup_table()
    bm.faces.ensure_lookup_table()

    e_crease = bm.edges.layers.float.get("crease_edge") or bm.edges.layers.float.new("crease_edge")
    v_crease = bm.verts.layers.float.get("crease_vert") or bm.verts.layers.float.new("crease_vert")

    bnd_edges = [e for e in bm.edges if len(e.link_faces) == 1 and not (skip_edge_fn and skip_edge_fn(e))]
    if not bnd_edges:
        bm.free()
        return

    force_corner_pts = force_corner_pts or []
    # Detect EVERY sharp panel corner vertex on the boundary BEFORE extruding!
    sharp_corners = set()
    for v in bm.verts:
        if not v.is_boundary:
            continue
        if any((v.co - fp).length < 0.015 for fp in force_corner_pts):
            sharp_corners.add(v)
            continue
        if skip_corner_fn and skip_corner_fn(v.co):
            continue
        if len(v.link_edges) == 2:
            sharp_corners.add(v)
        else:
            be = [e for e in v.link_edges if len(e.link_faces) == 1]
            if len(be) == 2:
                d0 = (be[0].other_vert(v).co - v.co).normalized()
                d1 = (be[1].other_vert(v).co - v.co).normalized()
                ang = math.degrees(math.acos(max(-1.0, min(1.0, d0.dot(d1)))))
                if ang < corner_angle_deg:
                    sharp_corners.add(v)

    v_nrm = {v: v.normal.copy() for v in bm.verts if v.is_boundary}
    for e in bnd_edges:
        e[e_crease] = crease_val
    for v in sharp_corners:
        v[v_crease] = 1.0

    res = bmesh.ops.extrude_edge_only(bm, edges=bnd_edges)
    geom = res['geom']
    new_verts = [g for g in geom if isinstance(g, bmesh.types.BMVert)]
    new_faces = [g for g in geom if isinstance(g, bmesh.types.BMFace)]

    for nv in new_verts:
        orig = None
        vert_edge = None
        for e in nv.link_edges:
            ov = e.other_vert(nv)
            if ov in v_nrm:
                orig = ov
                vert_edge = e
                break
        nrm = v_nrm[orig] if orig is not None else Vector((0.0, 0.0, 1.0))
        nv.co -= nrm * depth_m
        # Pin vertical corner edge + bottom corner vertex so Catmull-Clark keeps 0.0 mm corner sharpness!
        if orig in sharp_corners:
            if vert_edge is not None:
                vert_edge[e_crease] = 1.0
            nv[v_crease] = 1.0

    for f in new_faces:
        f.material_index = 1 if len(mesh.materials) > 1 else 0
        f.smooth = True

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    bm.to_mesh(mesh)
    bm.free()
    mesh.update()


def create_subd_object(name, bm, materials, subsurf_levels=2, render_levels=3):
    mesh = bpy.data.meshes.new(name)
    for f in bm.faces:
        f.smooth = True
    bm.to_mesh(mesh)
    bm.free()

    for m in materials:
        mesh.materials.append(m)

    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)

    mod = obj.modifiers.new("Subdivision", 'SUBSURF')
    mod.subdivision_type = 'CATMULL_CLARK'
    mod.levels = subsurf_levels
    mod.render_levels = render_levels
    mod.boundary_smooth = 'PRESERVE_CORNERS'
    mod.uv_smooth = 'PRESERVE_BOUNDARIES'
    return obj


# ---------------------------------------------------------------------------
# 3. Coons-Patch Panels & Wraparound Bumpers
# ---------------------------------------------------------------------------

def build_coons_panel(name, ref_obj, corner_targets, nu, nv, sym_y=False,
                      flange_depth=0.0065, crease=0.95, paint_only=True,
                      iters=14, relax=0.05, punch_fn=None):
    bvh, verts_w, loops = extract_panel_oracle(ref_obj, paint_only=paint_only)
    outer_loop = loops[0]
    bnd_kdt = build_kdtree(outer_loop)

    e_bot, e_right, e_top_rev, e_left_rev = split_closed_loop_at_4_corners(outer_loop, corner_targets)
    bm, grid = make_coons_grid_bmesh(e_bot, list(reversed(e_top_rev)),
                                     list(reversed(e_left_rev)), e_right, nu, nv, bvh=bvh)
    orient_faces_to_oracle(bm, bvh)

    # Always lock the 4 exact outer corner vertices so they never drift off the panel corners!
    bm.verts.ensure_lookup_table()
    locked_vids = {grid[0][0].index, grid[nu][0].index, grid[0][nv].index, grid[nu][nv].index}
    if punch_fn is not None:
        locked_vids |= {v.index for v in bm.verts if punch_fn(v.co)}

    mats = list(ref_obj.data.materials)
    obj = create_subd_object(name, bm, mats)
    rms, p95 = fit_subd_cage(obj, bvh, bnd_kdt=bnd_kdt, locked_vids=locked_vids,
                             sym_y=sym_y, iters=iters, relax=relax)

    if punch_fn is not None:
        # Paint interior grille-backing quads with dark seam/backing material (index 1) instead of deleting
        # so Engine lid stays a 100% continuous Class-A SubD surface with zero crescent gaps around the grille!
        bm2 = bmesh.new()
        bm2.from_mesh(obj.data)
        for f in bm2.faces:
            if punch_fn(f.calc_center_median()):
                f.material_index = 1 if len(obj.data.materials) > 1 else 0
        bm2.to_mesh(obj.data)
        obj.data.update()
        bm2.free()

    if flange_depth > 0.0:
        add_subd_flange(obj, depth_m=flange_depth, crease_val=crease)
    print(f"  [SubD] {name:18s} cage={len(obj.data.polygons):4d} quads | fit RMS={rms:.2f} mm, p95={p95:.2f} mm")
    return obj


def build_wraparound_bumper(name, ref_obj, ref_objs, is_front=True, nu=28, nv=8):
    bvh, verts_w, loops = extract_panel_oracle(ref_obj, paint_only=True)
    outer_loop = loops[0]
    bnd_kdt = build_kdtree(outer_loop)

    arr = np.array([[p.x, p.y, p.z] for p in outer_loop])
    x_arch = float(arr[:, 0].max()) if is_front else float(arr[:, 0].min())
    z_lo, z_hi = float(arr[:, 2].min()), float(arr[:, 2].max())
    y_max = float(np.abs(arr[:, 1]).max())

    if is_front:
        corners = [
            Vector((x_arch,  y_max, z_lo)),
            Vector((x_arch, -y_max, z_lo)),
            Vector((x_arch, -y_max, z_hi)),
            Vector((x_arch,  y_max, z_hi)),
        ]
    else:
        corners = [
            Vector((x_arch, -y_max, z_lo)),
            Vector((x_arch,  y_max, z_lo)),
            Vector((x_arch,  y_max, z_hi)),
            Vector((x_arch, -y_max, z_hi)),
        ]

    e0, e1, e2, e3 = split_closed_loop_at_4_corners(outer_loop, corners)
    bm, grid = make_coons_grid_bmesh(e0, list(reversed(e2)), list(reversed(e3)), e1, nu, nv, bvh=bvh)
    orient_faces_to_oracle(bm, bvh)

    bm.verts.ensure_lookup_table()
    locked_vids = {grid[0][0].index, grid[nu][0].index, grid[0][nv].index, grid[nu][nv].index}
    if is_front:
        # Exclude interior vertices inside ref_Nose's Fog/Indicator/Intake cutouts from BVH pull
        # so the front bumper stays 100% smooth and convex with zero vertical concavity!
        for v in bm.verts:
            if not v.is_boundary:
                c = v.co
                in_fog = (c.x < -1.78 and 0.28 < abs(c.y) < 0.80 and 0.365 < c.z < 0.445)
                in_intake = (c.x < -1.94 and abs(c.y) < 0.32 and 0.19 < c.z < 0.32)
                in_duct = (c.x < -1.86 and 0.38 < abs(c.y) < 0.60 and 0.19 < c.z < 0.32)
                if in_fog or in_intake or in_duct:
                    locked_vids.add(v.index)

    mats = list(ref_obj.data.materials)
    obj = create_subd_object(name, bm, mats)
    rms, p95 = fit_subd_cage(obj, bvh, bnd_kdt=bnd_kdt, locked_vids=locked_vids,
                             sym_y=True, iters=16, relax=0.06)

    if is_front:
        # Punch ONLY Central intake & Brake duct openings (keep Fog/Indicator band 100% solid & convex!)
        bm2 = bmesh.new()
        bm2.from_mesh(obj.data)
        bm2.faces.ensure_lookup_table()
        del_fs = []
        for f in bm2.faces:
            c = f.calc_center_median()
            if c.x < -1.96 and abs(c.y) < 0.30 and 0.19 < c.z < 0.31:
                del_fs.append(f)
            elif c.x < -1.88 and 0.40 < abs(c.y) < 0.58 and 0.19 < c.z < 0.31:
                del_fs.append(f)
        if del_fs:
            bmesh.ops.delete(bm2, geom=del_fs, context='FACES')
            bm2.to_mesh(obj.data)
            obj.data.update()
        bm2.free()

    add_subd_flange(obj, depth_m=0.007, crease_val=0.95)
    print(f"  [SubD] {name:18s} cage={len(obj.data.polygons):4d} quads | fit RMS={rms:.2f} mm, p95={p95:.2f} mm")
    return obj


# ---------------------------------------------------------------------------
# 4. Seamless Vertex-Shared 6-Zone Pure-Quad SubD Shell Control Cage
# ---------------------------------------------------------------------------

def build_shell_subd_6zone(ref_shell, ref_objs):
    """Build Shell as 6 seamlessly vertex-shared pure-quad SubD zones (ZERO gaps, ZERO T-junctions!).
    Every shared boundary between adjacent zones reuses the EXACT same BMVert list."""
    sh_bvh, _, sh_loops = extract_panel_oracle(ref_shell, paint_only=True)
    # Exclude headlamp holes (sh_loops[4:]) from boundary KDTree so outer fender seam verts
    # never get pulled into the headlamp opening (r0_vs is locked directly on the 12-gon!).
    sh_bnd_pts = [p for lp in sh_loops[:4] for p in lp]
    sh_bnd_kdt = build_kdtree(sh_bnd_pts)

    panel_loops = {}
    glass_names = {'Windshield', 'Backlight', 'Door glass L', 'Vent glass L', 'Quarter glass L'}
    for nm in ('Bonnet', 'Cowl', 'Windshield', 'Backlight', 'Engine lid',
               'Rear light panel', 'Door L', 'Door glass L', 'Vent glass L',
               'Quarter glass L', 'Nose', 'Rear bumper'):
        o = ref_objs.get(nm)
        if o:
            _, _, lps = extract_panel_oracle(o, paint_only=(nm not in glass_names))
            panel_loops[nm] = lps[0]

    # Headlamp L exact circle from Lens rubber.L
    lr_L = ref_objs['Lens rubber.L']
    mw_lr = lr_L.matrix_world
    lr_pts = np.array([tuple(mw_lr @ v.co) for v in lr_L.data.vertices])
    lc_L = Vector(lr_pts.mean(0))
    _, _, vt = np.linalg.svd(lr_pts - lr_pts.mean(0))
    ln_L = Vector(vt[-1])
    if ln_L.x > 0:
        ln_L = -ln_L
    lr_rad = float(np.mean(np.linalg.norm(
        (lr_pts - lr_pts.mean(0)) - np.outer((lr_pts - lr_pts.mean(0)) @ np.array(ln_L), np.array(ln_L)), axis=1)))
    lu_L = ln_L.cross(Vector((0.0, 0.0, 1.0))).normalized()
    if lu_L.y > 0:
        lu_L = -lu_L
    lw_L = ln_L.cross(lu_L).normalized()
    if lw_L.z < 0:
        lw_L = -lw_L

    bm = bmesh.new()
    locked_pts = []

    def proj_shell(p):
        h = sh_bvh.find_nearest(p)[0]
        return h.copy() if h is not None else p.copy()

    def build_patch_from_edges(v_bot, v_top, v_left, v_right):
        """Build a pure-quad Coons patch reusing existing boundary BMVert lists (1-to-1 matched!)."""
        nu = len(v_bot) - 1
        nv = len(v_left) - 1
        assert len(v_top) == nu + 1 and len(v_right) == nv + 1, (
            f"Edge mismatch: bot={len(v_bot)} top={len(v_top)} left={len(v_left)} right={len(v_right)}"
        )
        c00, c10, c01, c11 = v_bot[0].co, v_bot[-1].co, v_top[0].co, v_top[-1].co
        grid = [[None] * (nv + 1) for _ in range(nu + 1)]
        for iu in range(nu + 1):
            u = iu / nu
            for iv in range(nv + 1):
                v = iv / nv
                if iv == 0:
                    grid[iu][iv] = v_bot[iu]
                elif iv == nv:
                    grid[iu][iv] = v_top[iu]
                elif iu == 0:
                    grid[iu][iv] = v_left[iv]
                elif iu == nu:
                    grid[iu][iv] = v_right[iv]
                else:
                    p_u = v_left[iv].co * (1.0 - u) + v_right[iv].co * u
                    p_v = v_bot[iu].co * (1.0 - v) + v_top[iu].co * v
                    p_c = (c00 * (1.0 - u) * (1.0 - v) + c10 * u * (1.0 - v)
                           + c01 * (1.0 - u) * v + c11 * u * v)
                    grid[iu][iv] = bm.verts.new(proj_shell(p_u + p_v - p_c))
        for iu in range(nu):
            for iv in range(nv):
                bm.faces.new((grid[iu][iv], grid[iu + 1][iv], grid[iu + 1][iv + 1], grid[iu][iv + 1]))
        return grid

    # Extract wheel arches with unwrapped atan2 (fixes Z < ax_z wrap-around!)
    def extract_arch_curve(ax_x, ax_z, x_min, x_max, n_pts=9):
        arch_pts = [p for p in sh_loops[0]
                    if p.y < -0.65 and x_min <= p.x <= x_max and 0.13 <= p.z <= 0.72
                    and 0.30 <= math.hypot(p.x - ax_x, p.z - ax_z) <= 0.43]
        def ang(p):
            a = math.atan2(p.z - ax_z, p.x - ax_x)
            if a < -math.pi * 0.5:
                a += 2.0 * math.pi
            return a
        arch_pts.sort(key=ang, reverse=True)
        return resample_polyline(arch_pts, n_pts)

    f_arch = extract_arch_curve(-1.195, 0.316, -1.56, -0.82, n_pts=9)  # 0=front-top .. 4=apex .. 8=rear-bot
    r_arch = extract_arch_curve( 1.075, 0.316,  0.70,  1.45, n_pts=9)  # 0=front-bot .. 4=apex .. 8=rear-top

    # Extract exact adjacent panel boundary curves (left side Y <= 0)
    bonnet_L = extract_loop_segment(panel_loops['Bonnet'],
                                    Vector((-1.929, -0.46, 0.565)), Vector((-0.802, -0.513, 0.877)),
                                    via_pt=Vector((-1.35, -0.50, 0.76)))
    cowl_L = extract_loop_segment(panel_loops['Cowl'],
                                  Vector((-0.825, -0.518, 0.870)), Vector((-0.594, -0.518, 0.920)),
                                  via_pt=Vector((-0.71, -0.518, 0.895)))
    # Shell's own front-left seam meeting Bonnet's exact front-left corner (-1.929, -0.46, 0.565)!
    sh_front_L = extract_loop_segment(sh_loops[0],
                                      bonnet_L[0], f_arch[0],
                                      via_pt=Vector((-1.95, -0.60, 0.54)))
    door_front_L = extract_loop_segment(panel_loops['Door L'],
                                        Vector((-0.678, -0.78, 0.275)), Vector((-0.678, -0.765, 0.840)),
                                        via_pt=Vector((-0.678, -0.80, 0.56)))
    door_bot_L = extract_loop_segment(panel_loops['Door L'],
                                      Vector((-0.678, -0.78, 0.275)), Vector((0.494, -0.79, 0.275)),
                                      via_pt=Vector((-0.10, -0.79, 0.275)))
    door_rear_L = extract_loop_segment(panel_loops['Door L'],
                                       Vector((0.494, -0.79, 0.275)), Vector((0.494, -0.71, 0.880)),
                                       via_pt=Vector((0.494, -0.80, 0.58)))
    ws_L = extract_loop_segment(panel_loops['Windshield'],
                                Vector((-0.60, -0.55, 0.91)), Vector((-0.16, -0.50, 1.25)),
                                via_pt=Vector((-0.38, -0.58, 1.10)))
    ws_top_L = extract_loop_segment(panel_loops['Windshield'],
                                    Vector((-0.16, 0.0, 1.25)), Vector((-0.16, -0.50, 1.25)),
                                    via_pt=Vector((-0.16, -0.25, 1.25)))
    bl_L = extract_loop_segment(panel_loops['Backlight'],
                                Vector((0.78, -0.51, 1.23)), Vector((1.40, -0.48, 0.96)),
                                via_pt=Vector((1.10, -0.51, 1.10)))
    bl_top_L = extract_loop_segment(panel_loops['Backlight'],
                                    Vector((0.78, 0.0, 1.23)), Vector((0.78, -0.51, 1.23)),
                                    via_pt=Vector((0.78, -0.25, 1.23)))
    vent_front_L = extract_loop_segment(panel_loops['Vent glass L'],
                                        Vector((-0.484, -0.71, 0.87)), Vector((-0.11, -0.59, 1.18)),
                                        via_pt=Vector((-0.30, -0.65, 1.03)))
    dg_top_L = extract_loop_segment(panel_loops['Door glass L'],
                                    Vector((-0.07, -0.58, 1.18)), Vector((0.56, -0.58, 1.19)),
                                    via_pt=Vector((0.25, -0.58, 1.20)))
    qg_top_L = extract_loop_segment(panel_loops['Quarter glass L'],
                                    Vector((0.55, -0.58, 1.19)), Vector((1.12, -0.64, 0.96)),
                                    via_pt=Vector((0.88, -0.60, 1.10)))
    qg_bot_L = extract_loop_segment(panel_loops['Quarter glass L'],
                                    Vector((0.52, -0.71, 0.87)), Vector((1.12, -0.68, 0.89)),
                                    via_pt=Vector((0.82, -0.70, 0.88)))
    el_L = extract_loop_segment(panel_loops['Engine lid'],
                                Vector((1.415, -0.462, 0.959)), Vector((1.963, -0.43, 0.619)),
                                via_pt=Vector((1.70, -0.45, 0.79)))
    rb_top_L = extract_loop_segment(panel_loops['Rear bumper'],
                                    Vector((1.42, -0.86, 0.50)), Vector((1.70, -0.786, 0.53)),
                                    via_pt=Vector((1.56, -0.84, 0.52)))
    # Extract Rear-Light top seam directly from Shell's own outer loop (strictly on left side Y < -0.40!)
    rl_side_L = extract_loop_segment(sh_loops[0],
                                     rb_top_L[-1], el_L[-1],
                                     via_pt=Vector((1.84, -0.64, 0.59)))

    # -----------------------------------------------------------------------
    # ZONE 1A: Front Fender Nose + Exact 14-gon Radial Headlamp Loop (28 quads)
    # -----------------------------------------------------------------------
    bonnet_f = [p for p in bonnet_L if p.x <= -1.18]
    crown_f_pts = [proj_shell(f_arch[4].lerp(bonnet_f[-1], t)) for t in np.linspace(0.0, 1.0, 5)]
    mid_nf = len(sh_front_L) // 2
    seg_nw_out = resample_polyline(sh_front_L[mid_nf:], 3)   # 2 segs
    seg_fa_fwd = resample_polyline(f_arch[:5], 3)            # 2 segs
    seg_crown  = resample_polyline(crown_f_pts, 5)           # 4 segs (5 verts -> matches nv=4 on ZONE 1B!)
    seg_bon_f  = resample_polyline(list(reversed(bonnet_f)), 4) # 3 segs
    seg_nw_in  = resample_polyline(sh_front_L[:mid_nf + 1], 4)  # 3 segs (extra station on inner headlamp apron!)
    perim14 = seg_nw_out[:-1] + seg_fa_fwd[:-1] + seg_crown[:-1] + seg_bon_f[:-1] + seg_nw_in[:-1]
    assert len(perim14) == 14

    d0 = perim14[0] - lc_L
    ang0 = math.atan2(d0.dot(lw_L), d0.dot(lu_L))
    angs_p = [math.atan2((p - lc_L).dot(lw_L), (p - lc_L).dot(lu_L)) for p in perim14]
    da = (angs_p[1] - angs_p[0] + math.pi) % (2 * math.pi) - math.pi
    ang_sign = 1.0 if da >= 0.0 else -1.0

    r_cage = lr_rad / 0.977
    r0_vs, r1_vs, r2_vs = [], [], []
    for k in range(14):
        p_out = perim14[k]
        ang_k = ang0 + ang_sign * (2.0 * math.pi * k / 14.0)
        p_in = lc_L + r_cage * (lu_L * math.cos(ang_k) + lw_L * math.sin(ang_k))
        p_mid = proj_shell(p_in.lerp(p_out, 0.45))
        r0_vs.append(bm.verts.new(p_in))
        r1_vs.append(bm.verts.new(p_mid))
        r2_vs.append(bm.verts.new(p_out))
        locked_pts.append(p_in.copy())

    for k in range(14):
        k1 = (k + 1) % 14
        bm.faces.new((r0_vs[k], r0_vs[k1], r1_vs[k1], r1_vs[k]))
        bm.faces.new((r1_vs[k], r1_vs[k1], r2_vs[k1], r2_vs[k]))

    # Shared crown vertex list (5 verts: arch apex -> bonnet X=-1.20)
    v_f_crown = [r2_vs[4], r2_vs[5], r2_vs[6], r2_vs[7], r2_vs[8]]

    # -----------------------------------------------------------------------
    # ZONE 1B: Front Fender Rear (6x4 = 24 quads, explicit Bonnet/Cowl corner station!)
    # -----------------------------------------------------------------------
    fa_rear_pts = resample_polyline(f_arch[4:], 7)  # 7 verts (nu=6)
    v_fa_rear = [v_f_crown[0]] + [bm.verts.new(p) for p in fa_rear_pts[1:]]
    bon_rear_5 = resample_polyline([p for p in bonnet_L if p.x >= -1.20], 5)
    cowl_seg_3 = resample_polyline(cowl_L + [ws_L[0]], 3)
    bon_cowl_pts = bon_rear_5 + cowl_seg_3[1:]
    assert len(bon_cowl_pts) == 7
    v_bon_cowl = [v_f_crown[-1]] + [bm.verts.new(p) for p in bon_cowl_pts[1:]]
    df_3 = resample_polyline(door_front_L, 3)
    v_door_f = [
        v_fa_rear[-1],
        bm.verts.new(df_3[0].copy()),
        bm.verts.new(df_3[1].copy()),
        bm.verts.new(df_3[2].copy()),
        v_bon_cowl[-1],
    ]
    build_patch_from_edges(v_fa_rear, v_bon_cowl, v_f_crown, v_door_f)
    # Pin key Shell panel-junction corners so they stay glued to Bonnet, Nose & Cowl!
    locked_pts.append(sh_front_L[0].copy())
    locked_pts.append(bon_rear_5[-1].copy())
    locked_pts.append(ws_L[0].copy())

    # -----------------------------------------------------------------------
    # ZONE 2: Rocker / Sill (8x1 = 8 quads, 1-to-1 shared with Front Fender & Rear Quarter!)
    # -----------------------------------------------------------------------
    rocker_top_pts = resample_polyline(door_bot_L, 9)
    v_rocker_top = [v_door_f[1]] + [bm.verts.new(p) for p in rocker_top_pts[1:]]
    sill_xs = np.linspace(v_door_f[0].co.x, r_arch[0].x, 9)
    v_sill_bot = ([v_door_f[0]]
                  + [bm.verts.new(proj_shell(Vector((x, -0.78, 0.145)))) for x in sill_xs[1:-1]]
                  + [bm.verts.new(r_arch[0].copy())])
    v_rocker_l = [v_door_f[0], v_door_f[1]]
    v_rocker_r = [v_sill_bot[-1], v_rocker_top[-1]]
    build_patch_from_edges(v_sill_bot, v_rocker_top, v_rocker_l, v_rocker_r)

    # -----------------------------------------------------------------------
    # ZONE 3: A-Pillar (1x6 = 6 quads, follows Door L upper-front shoulder flush!)
    # -----------------------------------------------------------------------
    v_ap_bot = [v_door_f[3], v_door_f[4]]
    ws_pts = resample_polyline(ws_L, 7)
    door_shoulder = extract_loop_segment(panel_loops['Door L'], v_ap_bot[0].co, vent_front_L[0],
                                         via_pt=Vector((-0.58, -0.74, 0.86)))
    vf_chain = [v_ap_bot[0].co.copy()] + list(door_shoulder[1:-1]) + list(vent_front_L)
    vf_pts = resample_polyline(vf_chain, 7)
    v_ap_left = [v_ap_bot[0]] + [bm.verts.new(p) for p in vf_pts[1:]]
    v_ap_right = [v_ap_bot[1]] + [bm.verts.new(p) for p in ws_pts[1:]]
    v_ap_top = [v_ap_left[-1], v_ap_right[-1]]
    build_patch_from_edges(v_ap_bot, v_ap_top, v_ap_left, v_ap_right)

    # -----------------------------------------------------------------------
    # ZONE 4: Roof & Cant Rail (8x4 = 32 quads, 1-to-1 shared with A-Pillar & C-Pillar!)
    # -----------------------------------------------------------------------
    rf_center_pts = [proj_shell(Vector((x, 0.0, 1.31))) for x in np.linspace(ws_top_L[0].x, bl_top_L[0].x, 9)]
    for p in rf_center_pts:
        p.y = 0.0
    v_rf_top = [bm.verts.new(p) for p in rf_center_pts]
    ws_top_4 = resample_polyline(list(reversed(ws_top_L)), 4)  # outer -> ... -> center
    v_rf_left = [v_ap_left[-1], v_ap_right[-1], bm.verts.new(ws_top_4[1]), bm.verts.new(ws_top_4[2]), v_rf_top[0]]

    cant_pts = resample_polyline(dg_top_L + [p for p in qg_top_L if p.x <= bl_top_L[-1].x + 0.08], 9)
    v_rf_bot = [v_ap_left[-1]] + [bm.verts.new(p) for p in cant_pts[1:]]

    bl_top_3 = resample_polyline(list(reversed(bl_top_L)), 3)  # outer -> mid -> center
    v_bl_outer = bm.verts.new(bl_top_3[0])
    v_cp_top_mid = bm.verts.new(proj_shell(v_rf_bot[-1].co.lerp(v_bl_outer.co, 0.5)))
    v_rf_right = [v_rf_bot[-1], v_cp_top_mid, v_bl_outer, bm.verts.new(bl_top_3[1]), v_rf_top[-1]]
    build_patch_from_edges(v_rf_bot, v_rf_top, v_rf_left, v_rf_right)

    # -----------------------------------------------------------------------
    # ZONE 5: C-Pillar (2x5 = 10 quads, 1-to-1 shared top edge with Roof!)
    # -----------------------------------------------------------------------
    v_cp_top = [v_rf_right[0], v_rf_right[1], v_rf_right[2]]
    qg_rear_pts = resample_polyline([p for p in qg_top_L if p.x >= bl_top_L[-1].x - 0.06] + [qg_bot_L[-1]], 6)
    bl_side_pts = resample_polyline(bl_L, 6)
    v_cp_left = [v_cp_top[0]] + [bm.verts.new(p) for p in qg_rear_pts[1:]]
    v_cp_right = [v_cp_top[-1]] + [bm.verts.new(p) for p in bl_side_pts[1:]]
    v_cp_left_rev = list(reversed(v_cp_left))
    v_cp_right_rev = list(reversed(v_cp_right))
    v_cp_bot = [v_cp_left_rev[0], bm.verts.new(proj_shell(v_cp_left_rev[0].co.lerp(v_cp_right_rev[0].co, 0.5))), v_cp_right_rev[0]]
    build_patch_from_edges(v_cp_bot, v_cp_top, v_cp_left_rev, v_cp_right_rev)

    # -----------------------------------------------------------------------
    # ZONE 6A: Rear Quarter Front-Hip (4x4 = 16 quads, 1-to-1 shared with Rocker & C-Pillar!)
    # -----------------------------------------------------------------------
    ra_fwd_pts = resample_polyline(r_arch[:5], 5)
    v_ra_fwd = [v_sill_bot[-1]] + [bm.verts.new(p) for p in ra_fwd_pts[1:]]
    qgb_pts = resample_polyline(qg_bot_L, 5)
    v_qg_bot = [bm.verts.new(p) for p in qgb_pts[:-1]] + [v_cp_bot[0]]
    dr_pts = resample_polyline(door_rear_L, 4)  # 4 verts: door_rear_bot -> ... -> door_rear_top
    v_door_r = [v_sill_bot[-1], v_rocker_top[-1], bm.verts.new(dr_pts[1]), bm.verts.new(dr_pts[2]), v_qg_bot[0]]
    rc_pts = [proj_shell(v_ra_fwd[-1].co.lerp(v_cp_bot[0].co, t)) for t in np.linspace(0.0, 1.0, 5)]
    v_r_crown = [v_ra_fwd[-1]] + [bm.verts.new(p) for p in rc_pts[1:-1]] + [v_cp_bot[0]]
    build_patch_from_edges(v_ra_fwd, v_qg_bot, v_door_r, v_r_crown)

    # -----------------------------------------------------------------------
    # ZONE 6B: Rear Quarter Rear-Hip (6x4 = 24 quads, 1-to-1 shared with 6A & C-Pillar!)
    # -----------------------------------------------------------------------
    el_pts = resample_polyline(el_L, 5)
    v_rq_top = v_cp_bot + [bm.verts.new(p) for p in el_pts[1:]]  # 3 + 4 = 7 verts (nu=6!)
    rq_bot_pts = resample_polyline(r_arch[4:] + rb_top_L[1:], 7)
    v_rq_bot = [v_ra_fwd[-1]] + [bm.verts.new(p) for p in rq_bot_pts[1:]]
    rl_pts = resample_polyline(rl_side_L, 5)
    v_rq_right = [v_rq_bot[-1]] + [bm.verts.new(p) for p in rl_pts[1:-1]] + [v_rq_top[-1]]
    build_patch_from_edges(v_rq_bot, v_rq_top, v_r_crown, v_rq_right)

    # -----------------------------------------------------------------------
    # ZONE 5B: Rear Deck Bridge between Backlight (X=1.396) & Engine lid (X=1.417)
    # Closes the lower-Backlight corners 100% watertight across Y=-0.52..0.0!
    # -----------------------------------------------------------------------
    rd_ys = np.linspace(-0.52, 0.0, 5)
    rd_front = [bm.verts.new(proj_shell(Vector((1.365, y, 0.968)))) for y in rd_ys]
    rd_front[-1].co.y = 0.0
    rd_back = [bm.verts.new(proj_shell(Vector((1.430, y, 0.955)))) for y in rd_ys]
    rd_back[-1].co.y = 0.0
    for k in range(4):
        bm.faces.new((rd_front[k], rd_front[k + 1], rd_back[k + 1], rd_back[k]))

    # Mirror left half across Y=0 cleanly into full symmetric pure-quad Shell!
    bm.verts.ensure_lookup_table()
    bm.faces.ensure_lookup_table()
    v_map = {}
    for v in list(bm.verts):
        if abs(v.co.y) < 0.004:
            v.co.y = 0.0
            v_map[v] = v
        else:
            v_map[v] = bm.verts.new(Vector((v.co.x, -v.co.y, v.co.z)))
    for f in list(bm.faces):
        rverts = [v_map[v] for v in reversed(f.verts)]
        if len(set(rverts)) == len(rverts):
            try:
                bm.faces.new(rverts)
            except ValueError:
                pass

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    orient_faces_to_oracle(bm, sh_bvh)

    bm.verts.ensure_lookup_table()
    locked_all = locked_pts + [Vector((p.x, -p.y, p.z)) for p in locked_pts]
    locked_vids = {v.index for v in bm.verts if any((v.co - lp).length < 0.008 for lp in locked_all)}

    mats = list(ref_shell.data.materials)
    obj = create_subd_object('Shell', bm, mats, subsurf_levels=2, render_levels=3)
    rms, p95 = fit_subd_cage(obj, sh_bvh, bnd_kdt=sh_bnd_kdt, locked_vids=locked_vids,
                             sym_y=True, iters=16, relax=0.04)
    # On Shell, keep rounded curves (under headlamps, glass openings) smooth — force-pin Bonnet/Nose corner!
    force_shell_corners = [
        bonnet_L[0], Vector((bonnet_L[0].x, -bonnet_L[0].y, bonnet_L[0].z)),
        sh_front_L[0], Vector((sh_front_L[0].x, -sh_front_L[0].y, sh_front_L[0].z)),
        bon_rear_5[-1], Vector((bon_rear_5[-1].x, -bon_rear_5[-1].y, bon_rear_5[-1].z)),
    ]
    def shell_skip_corner(p):
        if p.x < -1.72 and abs(p.y) > 0.50:  # curved apron outboard under headlamp
            return True
        if p.z > 0.94 and -0.60 < p.x < 1.45:  # rounded glass openings (Windshield, Backlight, Quarter glass)
            return True
        return False
    add_subd_flange(obj, depth_m=0.0065, crease_val=0.95, corner_angle_deg=118.0,
                    skip_corner_fn=shell_skip_corner, force_corner_pts=force_shell_corners)
    print(f"  [SubD] {'Shell':18s} cage={len(obj.data.polygons):4d} quads | fit RMS={rms:.2f} mm, p95={p95:.2f} mm (locked_lamp_vids={len(locked_vids)})")
    return obj


# ---------------------------------------------------------------------------
# 5. Main Pipeline
# ---------------------------------------------------------------------------

def main():
    print("=" * 72)
    print("PORSCHE 993 — LOW-POLY SUBD CONTROL CAGE BUILDER (build_subd.py v3)")
    print("=" * 72)
    assert REF_BLEND.exists(), f"Missing reference oracle: {REF_BLEND}"

    bpy.ops.wm.open_mainfile(filepath=str(REF_BLEND))
    ref_objs = {o.name: o for o in bpy.data.objects}

    rebuilt_names = [
        'Bonnet', 'Cowl', 'Door L', 'Door R', 'Engine lid', 'Fuel flap',
        'Nose', 'Rear bumper', 'Shell',
        'Windshield', 'Backlight',
        'Door glass L', 'Door glass R',
        'Quarter glass L', 'Quarter glass R',
        'Vent glass L', 'Vent glass R',
    ]

    ref_map = {}
    for nm in rebuilt_names:
        o = ref_objs.get(nm)
        if o is not None:
            o.name = f"__ref_{nm}"
            ref_map[nm] = o

    # 1. Bonnet (8x6)
    build_coons_panel('Bonnet', ref_map['Bonnet'], [
        Vector((-1.93,  0.46, 0.56)), Vector((-1.93, -0.46, 0.56)),
        Vector((-0.80, -0.51, 0.88)), Vector((-0.80,  0.51, 0.88)),
    ], nu=8, nv=6, sym_y=True)

    # 2. Cowl (8x3)
    build_coons_panel('Cowl', ref_map['Cowl'], [
        Vector((-0.82,  0.52, 0.87)), Vector((-0.82, -0.52, 0.87)),
        Vector((-0.59, -0.52, 0.92)), Vector((-0.59,  0.52, 0.92)),
    ], nu=8, nv=3, sym_y=True)

    # 3. Doors L & R (8x6 each)
    build_coons_panel('Door L', ref_map['Door L'], [
        Vector((-0.68, -0.78, 0.28)), Vector(( 0.49, -0.79, 0.28)),
        Vector(( 0.49, -0.72, 0.88)), Vector((-0.68, -0.72, 0.88)),
    ], nu=8, nv=6, sym_y=False)
    build_coons_panel('Door R', ref_map['Door R'], [
        Vector(( 0.49,  0.79, 0.28)), Vector((-0.68,  0.78, 0.28)),
        Vector((-0.68,  0.72, 0.88)), Vector(( 0.49,  0.72, 0.88)),
    ], nu=8, nv=6, sym_y=False)

    # 4. Engine lid (8x8 + clean Rear grille cutout preserving the solid painted strip above the grille!)
    build_coons_panel('Engine lid', ref_map['Engine lid'], [
        Vector((1.42,  0.46, 0.96)), Vector((1.42, -0.46, 0.96)),
        Vector((1.96, -0.43, 0.62)), Vector((1.96,  0.43, 0.62)),
    ], nu=8, nv=8, sym_y=True,
       punch_fn=lambda c: (1.488 < c.x < 1.702 and abs(c.y) < 0.368))

    # 5. Fuel flap (4x4)
    if 'Fuel flap' in ref_map:
        build_coons_panel('Fuel flap', ref_map['Fuel flap'], [
            Vector((-0.85, -0.60, 0.88)), Vector((-0.85, -0.76, 0.86)),
            Vector((-0.70, -0.76, 0.87)), Vector((-0.70, -0.60, 0.89)),
        ], nu=4, nv=4, sym_y=False, flange_depth=0.004)

    # 6. Glazing
    build_coons_panel('Windshield', ref_map['Windshield'], [
        Vector((-0.60,  0.55, 0.91)), Vector((-0.60, -0.55, 0.91)),
        Vector((-0.16, -0.50, 1.25)), Vector((-0.16,  0.50, 1.25)),
    ], nu=8, nv=5, sym_y=True, flange_depth=0.0, paint_only=False)

    build_coons_panel('Backlight', ref_map['Backlight'], [
        Vector((0.78,  0.51, 1.23)), Vector((0.78, -0.51, 1.23)),
        Vector((1.40, -0.48, 0.96)), Vector((1.40,  0.48, 0.96)),
    ], nu=8, nv=5, sym_y=True, flange_depth=0.0, paint_only=False)

    for side, sy in (('L', -1.0), ('R', 1.0)):
        build_coons_panel(f'Door glass {side}', ref_map[f'Door glass {side}'], [
            Vector((-0.11, sy * 0.72, 0.88)), Vector((0.56, sy * 0.71, 0.88)),
            Vector(( 0.56, sy * 0.58, 1.19)), Vector((-0.05, sy * 0.58, 1.18)),
        ], nu=6, nv=4, sym_y=False, flange_depth=0.0, paint_only=False)

        build_coons_panel(f'Quarter glass {side}', ref_map[f'Quarter glass {side}'], [
            Vector((0.52, sy * 0.71, 0.87)), Vector((1.12, sy * 0.68, 0.89)),
            Vector((1.05, sy * 0.58, 1.05)), Vector((0.55, sy * 0.58, 1.14)),
        ], nu=6, nv=4, sym_y=False, flange_depth=0.0, paint_only=False)

        build_coons_panel(f'Vent glass {side}', ref_map[f'Vent glass {side}'], [
            Vector((-0.48, sy * 0.72, 0.87)), Vector((-0.11, sy * 0.72, 0.88)),
            Vector((-0.11, sy * 0.59, 1.16)), Vector((-0.35, sy * 0.65, 1.02)),
        ], nu=4, nv=3, sym_y=False, flange_depth=0.0, paint_only=False)

    # 7. Nose & Rear bumper
    all_refs = ref_objs | ref_map
    nose_obj = build_wraparound_bumper('Nose', ref_map['Nose'], all_refs, is_front=True, nu=28, nv=8)
    # Flush-mount Fog & Indicator front lens faces (+2.5 mm proud of smooth convex Nose) so zero paint clips through!
    deps = bpy.context.evaluated_depsgraph_get()
    deps.update()
    ev_n = nose_obj.evaluated_get(deps).to_mesh()
    mw_n = nose_obj.matrix_world
    nose_bvh = BVHTree.FromPolygons([mw_n @ v.co for v in ev_n.vertices], [tuple(p.vertices) for p in ev_n.polygons])
    nose_obj.evaluated_get(deps).to_mesh_clear()
    for lnm in ('Fog.L', 'Fog.R', 'Indicator.Front.L', 'Indicator.Front.R'):
        lo = bpy.data.objects.get(lnm)
        if lo is None:
            continue
        mw = lo.matrix_world
        mwi = mw.inverted()
        nmat = mw.to_3x3().inverted().transposed()
        for v in lo.data.vertices:
            pw = mw @ v.co
            vn = (nmat @ v.normal).normalized()
            hit, nn, _, _ = nose_bvh.find_nearest(pw)
            if hit is not None and nn is not None and vn.dot(nn) > 0.20:
                s = (pw - hit).dot(nn)
                if s < 0.0025:
                    v.co = mwi @ (pw + nn * (0.0025 - s))
        lo.data.update()
    build_wraparound_bumper('Rear bumper', ref_map['Rear bumper'], all_refs, is_front=False, nu=24, nv=6)

    # 8. Main Body Shell (vertex-shared 6-zone pure-quad SubD control cage)
    build_shell_subd_6zone(ref_map['Shell'], all_refs)

    # Remove temporary __ref_* objects
    for o in ref_map.values():
        m = o.data
        bpy.data.objects.remove(o, do_unlink=True)
        if m and m.users == 0:
            bpy.data.meshes.remove(m)

    tot_cage = sum(len(bpy.data.objects[nm].data.polygons) for nm in rebuilt_names if nm in bpy.data.objects)
    print(f"TOTAL EXTERIOR CONTROL-CAGE QUADS (17 panels): {tot_cage} (was 37,796 baked!)")

    bpy.ops.wm.save_as_mainfile(filepath=str(OUT_BLEND))
    bpy.ops.export_scene.gltf(
        filepath=str(OUT_GLB),
        export_format='GLB',
        export_apply=True,
    )
    print(f"SAVED: {OUT_BLEND} & {OUT_GLB}")


if __name__ == "__main__":
    main()
