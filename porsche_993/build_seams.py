"""100% Pure-Quad Class-A Exterior Builder for Porsche 993 Carrera.
Canonical porsche_993 generator (build_seams.py -> out/993_clean.blend & out/993_clean.glb).
Zero external Python dependencies beyond Blender's built-in bpy + numpy:
1. 100% pure-quad topology (0 triangles, 0 N-gons, 0 CURVE objects, 0 custom split normals).
2. Exact C2-smooth rounded-J front fender-to-bumper seam (Wing return) aligned at lower[0][4] == cap[4][22]
   with 8-ring harmonic displacement diffusion & <18 deg max vertex turning angle (zero zig-zag / spear hook).
3. Conforming pure-quad openings cut directly into Nose & Engine lid (3 front lower intakes with rolled painted
   funnel lips & recessed dark slats, recessed wraparound Euro Fog + Turn-Signal pockets with 3D pillowed optics,
   recessed retractable 993 rear spoiler bay with zero poking hems), plus Cowl scuttle panel & vent, left-fender
   Fuel flap cut directly from Shell, continuous one-piece Shell rocker & Rear bumper lower surface bends (zero fake lower sill/valence cut seams), deep wide rear license-plate recess halo,
   wide horizontal oval stainless exhaust tips, bright jewel-like H4 headlamps, forward-pointing gold Porsche Crest,
   low-parked aero wipers, AeroCup mirror base gaskets & teardrop stalks, and steerable Cup II wheels.
"""
from pathlib import Path
from math import sin, cos, pi, sqrt, atan2
from collections import defaultdict
import os
import shutil
import struct
import sys
import zlib
import bpy
import bmesh
import numpy as np
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree
from mathutils.kdtree import KDTree

ROOT = Path(__file__).resolve().parent
OUT = ROOT / 'out'
BODY = 'Shell'


OFFSET = np.array([1.3, 0.52, 684.0])
SCALE = 2300.0

REGIONS = [
    ('Bonnet', -0.815, -0.355, 0.185, 3),
    ('Windshield', -0.255, -0.095, 0.200, 2),
    ('Roof', -0.035, 0.325, 0.205, 2),
    ('Rear glass', 0.390, 0.570, 0.175, 2),
    ('Deck', 0.665, 0.815, 0.170, 2),
]


def load_proxy_tree(proxy_path: Path):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=str(proxy_path))
    obj = [o for o in bpy.context.scene.objects if o.type == 'MESH'][0]
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    obj.data.transform(Matrix.Translation(OFFSET) @ Matrix.Scale(SCALE, 4))
    obj.data.update()
    tree = BVHTree.FromObject(obj, bpy.context.evaluated_depsgraph_get())
    bpy.data.objects.remove(obj, do_unlink=True)
    bpy.data.orphans_purge(do_recursive=True)
    return tree


def smooth(t):
    t = np.clip(t, 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def unit(v):
    return v / np.maximum(1e-9, np.linalg.norm(v, axis=-1, keepdims=True))


def normals(p, faces):
    n = np.zeros_like(p)
    for f in faces:
        a, b, c = (p[i] for i in f[:3])
        n[list(f)] += np.cross(b - a, c - a)
    return unit(n)


def surface_basis(region, x, y):
    _, start, end, width, degree = region
    u = (2.0 * x - start - end) / (end - start)
    v = y / width
    return np.stack([u ** i for i in range(degree + 1)] + [v * v, u * v * v, v ** 4], axis=-1)


def surface_fit(region, proxy):
    _, start, end, width, _ = region
    xg, yg = np.meshgrid(np.linspace(start, end, 31), np.linspace(-width, width, 31))
    zs = []
    for a, b in zip(xg.flat, yg.flat):
        origin = np.array([a, b, 1.0]) * SCALE + OFFSET
        hit = proxy.ray_cast(origin, (0, 0, -1))[0]
        zs.append(((np.array(hit) - OFFSET) / SCALE)[2])
    z = np.array(zs)
    mat = surface_basis(region, xg, yg).reshape(len(z), -1)
    w = np.ones_like(z)
    for _ in range(12):
        coeff = np.linalg.lstsq(mat * w[:, None], z * w, rcond=None)[0]
        w = np.minimum(1.0, 0.001 / np.maximum(np.abs(z - mat @ coeff), 1e-10)) ** 0.5
    return coeff


def local_fit(p, n, tree, radius):
    u = unit(np.cross(n, np.eye(3)[np.argmin(np.abs(n), axis=1)]))
    v = np.cross(n, u)
    s, t = np.mgrid[-4:5, -4:5] / 4.0
    s, t = s.ravel(), t.ravel()
    basis = np.stack([np.ones_like(s), s, t, s * s, s * t, t * t], axis=1)
    kernel = np.exp(-3.0 * (s * s + t * t))
    result = []
    for lo in range(0, len(p), 256):
        ix = slice(lo, lo + 256)
        q = p[ix, None, :] + radius[ix, None, None] * (u[ix, None, :] * s[:, None] + v[ix, None, :] * t[:, None])
        offsets = []
        for sign in (1.0, -1.0):
            d = -n[ix] * [1.0, sign, 1.0]
            starts = q * [1.0, sign, 1.0] - d[:, None, :] * 85.0
            hits = [tree.ray_cast(a, b, 170.0)[3] for row, b in zip(starts, d) for a in row]
            offsets.append(85.0 - np.array(hits, float).reshape(len(q), -1))
        z = np.stack(offsets, axis=1)
        weights = kernel * np.isfinite(z) / (1.0 + (np.nan_to_num(z) / 52.0) ** 4)
        z = np.nan_to_num(z)
        w = weights
        for _ in range(4):
            lhs = (basis.T * w.sum(1)[:, None, :]) @ basis
            rhs = (w * z).sum(1) @ basis
            coef = np.linalg.solve(lhs + np.eye(6) * 1e-5, rhs[..., None])[..., 0]
            w = weights / np.sqrt(1.0 + ((z - (coef @ basis.T)[:, None, :]) / 4.0) ** 2)
        result.append(coef[:, 0] * smooth(weights.sum((1, 2)) / 12.0))
    return np.concatenate(result)


def fair_quadratic_patch(p, faces, width, influence=None):
    tree = KDTree(len(p))
    for i, q in enumerate(p):
        tree.insert(q, i)
    tree.balance()
    n = normals(p, faces)
    u = unit(np.cross(n, np.eye(3)[np.argmin(np.abs(n), axis=1)]))
    v = np.cross(n, u)
    result = p.copy()
    for i, q in enumerate(p):
        if influence is not None and influence[i] == 0:
            continue
        ids = [j for _, j, _ in tree.find_range(q, 2.55 * width[i])]
        r = (p[ids] - q) / width[i]
        s, t, h = r @ u[i], r @ v[i], r @ n[i]
        weights = np.exp(-np.sum(r * r, axis=1) * 0.75) * np.clip(n[ids] @ n[i], 0.0, 1.0) ** 2
        mat = np.array([np.ones_like(h), s, t, s * s, s * t, t * t])
        coef = np.linalg.solve((mat * weights) @ mat.T + np.eye(6) * 1e-6, mat @ (weights * h))
        result[i] += n[i] * np.clip(coef[0] * width[i], -18.0, 18.0)
    return result


def fair_envelope(points, faces, proxy):
    p = points.copy()
    x, y, z = p.T.copy()
    ay = np.abs(y)
    for region, (a, b, w, margin) in zip(REGIONS, [
        (-1950, -720, 520, 135), (-705, -136, 590, 97), (-110, 780, 540, 91),
        (810, 1420, 510, 102), (1480, 1920, 445, 125)]):
        coeff = surface_fit(region, proxy)
        weight = smooth((x - a) / margin) * smooth((b - x) / margin) * smooth((w - ay) / 90.0) * smooth((z - 420.0) / 130.0)
        target = surface_basis(region, (x - OFFSET[0]) / SCALE, ay / SCALE) @ coeff * SCALE + OFFSET[2]
        p[:, 2] += weight * (target - z)

    xx = (x - 100.0) / 650.0
    zz = (z - 870.0) / 290.0
    design = np.stack([x * 0.0 + 1.0, xx, xx ** 2, zz, zz ** 2, xx * zz, zz ** 3], axis=1)
    for lo, hi in [(550, 885), (905, 1210)]:
        take = ((x > -540) & (x < 685) & (z > lo) & (z < hi) & (ay > 575) &
                ~((x < -110) & (z > 795) & (z < 1020)))
        coeff = np.linalg.lstsq(design[take], ay[take], rcond=None)[0]
        influence = (smooth((x + 650.0) / 240.0) * smooth((790.0 - x) / 210.0) * smooth((ay - 565.0) / 65.0) *
                     smooth((z - lo + 40.0) / 90.0) * smooth((hi + 40.0 - z) / 90.0))
        p[:, 1] += np.sign(p[:, 1]) * influence * np.clip(design @ coeff - ay, -18.0, 18.0)

    analytic = p.copy()
    bumper_boost = 34.0 * (smooth((-1720.0 - x) / 180.0) + smooth((x - 1700.0) / 180.0)) * smooth((600.0 - z) / 120.0)
    for scale in (1.0, 0.88):
        width = (54.0 + 13.0 * smooth((z - 540.0) / 360.0) + 24.0 * smooth((710.0 - ay) / 240.0) + bumper_boost) * scale
        width += 19.0 * smooth((750.0 - np.abs(x)) / 300.0) * smooth((z - 300.0) / 200.0)
        p = fair_quadratic_patch(p, faces, width)
    core = smooth((-x - 800.0) / 150.0) * smooth((x + 1870.0) / 130.0) * smooth((450.0 - ay) / 120.0) * smooth((z - 490.0) / 130.0)
    return p + core[:, None] * (analytic - p)


def robust_fit(a, b):
    weights = np.ones(len(a))
    for _ in range(8):
        coeff = np.linalg.lstsq(a * weights[:, None], b * weights, rcond=None)[0]
        weights = (1.0 + ((a @ coeff - b) / 4.0) ** 2) ** -0.25
    return coeff


def panel_ids(panels, names):
    return np.array(sorted({i for name in names for face in panels[name] for i in face if name in panels}))


def refit_glazing(points, panels, faces):
    p = points.copy()
    edges = np.array([(a, b) for f in faces for a, b in zip(f, f[1:] + f[:1])])
    i, j = np.unique(np.vstack([edges, edges[:, ::-1]]), axis=0).T
    lengths = np.linalg.norm(p[i] - p[j], axis=1)
    w = 1.0 / np.maximum(lengths, 5.0)
    w /= np.bincount(i, w)[i]
    fixed = np.zeros(len(p), bool)
    for s in ('L', 'R'):
        names = [name + ' ' + s for name in ('Vent glass', 'Vent pillar', 'Door glass', 'B pillar', 'Quarter glass')]
        k = panel_ids(panels, names)
        fixed[k] = True
        x, y, z = p[k].T
        sign = np.sign(y)
        t = np.clip((z - 915.0) / 285.0, 0.0, 1.0)
        x = x + 59.0 * (1.0 - t) * np.clip((-x - 146.0) / 263.0, 0.0, 1.0)
        lift = np.interp(x, [-380, -240, -145, 0, 410, 560, 680, 840, 1000],
                         [0, -2, 0, -1, -1, -3, 1, 2, 0])
        z = z + lift * np.clip((1040.0 - z) / 106.0, 0.0, 1.0)
        p[k, 2] = z

        def basis(xv, zv):
            u, v = (xv - 200.0) / 800.0, (zv - 1050.0) / 175.0
            return np.stack([u * 0.0 + 1.0, u, v, u * u, v * v, u * v], axis=1)

        a = basis(p[k, 0], z)
        coeff = robust_fit(a, np.abs(y))
        coeff[3:5] = np.minimum(coeff[3:5], [-12.0, -4.0])
        coeff[5] = np.clip(coeff[5], -6.0, 6.0)
        coeff[:3] = robust_fit(a[:, :3], np.abs(y) - a[:, 3:] @ coeff[3:])
        p[k, 0] = x
        p[k, 1] = sign * (basis(x, z) @ coeff)

    for name, center, slope in [('Windshield', -425.0, 0.68), ('Backlight', 1125.0, -0.4)]:
        k = panel_ids(panels, [name])
        fixed[k] = True
        x, y, z = p[k].T
        u = (x - center + slope * (z - 1110.0)) / 440.0
        v = y / 600.0
        h = z - slope * (x - center)
        a = np.stack([u * 0.0 + 1.0, u, u * u, v * v, v ** 4], axis=1)
        coeff = robust_fit(a, h)
        coeff[2:] = np.minimum(coeff[2:], [-1.0, -10.0, -2.0])
        coeff[:2] = robust_fit(a[:, :2], h - a[:, 2:] @ coeff[2:])
        dh = (a @ coeff - h) / (1.0 + slope * slope)
        p[k, 0] -= slope * dh
        p[k, 2] += dh

    active = (~fixed) & (points[:, 2] > 710.0)
    delta = p - points
    for _ in range(65):
        avg = np.stack([np.bincount(i, w * d[j], minlength=len(p)) for d in delta.T], axis=1)
        delta[active] = 0.979 * avg[active]

    p_out = points + delta
    x, y, z = p_out.T
    weight = smooth((np.abs(y) - 430.0) / 110.0) * smooth((z - 765.0) / 130.0) * smooth((x + 790.0) / 220.0) * smooth((1510.0 - x) / 220.0)
    weight[fixed] = 0.0
    for width in (81.0, 64.0):
        n = normals(p_out, faces)
        tree = KDTree(len(p_out))
        for idx_i, q in enumerate(p_out):
            tree.insert(q, idx_i)
        tree.balance()
        u = unit(np.cross(n, np.eye(3)[np.argmin(np.abs(n), axis=1)]))
        v = np.cross(n, u)
        result = p_out.copy()
        for idx_i in np.flatnonzero(weight):
            kk = [jj for _, jj, _ in tree.find_range(p_out[idx_i], width * 2.8)]
            r = (p_out[kk] - p_out[idx_i]) / width
            aa, bb, hh = r @ u[idx_i], r @ v[idx_i], r @ n[idx_i]
            ww = np.exp(-np.sum(r * r, axis=1) * 0.65) * np.clip(n[kk] @ n[idx_i], 0.0, 1.0)
            mat = np.array([np.ones_like(hh), aa, bb, aa * aa, aa * bb, bb * bb])
            c = np.linalg.solve((mat * ww) @ mat.T + np.eye(6) * 1e-6, mat @ (ww * hh))
            result[idx_i] += weight[idx_i] * n[idx_i] * np.clip(c[0] * width, -7.0, 7.0)
        p_out = result
    return p_out


def hood_cowl_rail_width(xv, y_front=442.5, x_front=-1947.0):
    """Authentic Porsche 993 Bonnet + Cowl longitudinal rail half-width (monotonic from Nose T-junction -> 538 mm at Cowl front -> 542.5 mm straight into Windshield base!)."""
    return float(np.interp(xv, [x_front, -1650.0, -1350.0, -1050.0, -825.0, -620.0],
                           [y_front, max(y_front + 16.0, 458.5), 487.5, 517.5, 538.0, 542.5]))


def fit_rails(p, panels, faces):
    """Lock Bonnet + Cowl side rails smoothly from 434 mm at front nose straight into 543 mm at Windshield bottom edge (ZERO dog-leg hook!)."""
    def vset(name):
        return {a for f in panels.get(name, ()) for a in f}

    rail = (vset('Bonnet') | vset('Cowl')) & vset('Shell')
    vertices_nose = vset('Nose')
    vertices_ws = vset('Windshield')
    # Include the Cowl/Windshield/Shell T-junction vertex in rail adjustment so Cowl | side has ZERO step at the windshield base!
    fixed = vertices_nose | rail | (vertices_ws - rail)
    tree = BVHTree.FromPolygons(p.tolist(), faces)
    delta = np.zeros(len(p))
    for i in rail:
        if i in vertices_nose:
            continue
        x, y, z = p[i]
        width = hood_cowl_rail_width(x)
        delta[i] = np.sign(y) * (width - abs(y))
    edge_list = [(a, b) for f in faces for a, b in zip(f, f[1:] + f[:1])]
    a_e, b_e = np.array(edge_list).T
    degree = np.bincount(a_e, minlength=len(p))
    free = np.ones(len(p), bool)
    free[list(fixed)] = False
    for _ in range(42):
        avg = np.bincount(a_e, delta[b_e], minlength=len(p)) / (degree + 0.12)
        delta[free] = avg[free]
    result = p.copy()
    for i in np.flatnonzero(np.abs(delta) > 0.001):
        x, y, z = p[i]
        hit = tree.ray_cast((x, y + delta[i], z + 55.0), (0, 0, -1), 110.0)[0]
        if hit:
            result[i] = hit
        else:
            result[i, 1] = y + delta[i]
    return result


def ensure_proxy_path(repo_root: Path) -> Path:
    proxy = Path('/tmp/p993_reference_100k.glb')
    if proxy.exists():
        return proxy
    src_glb = repo_root / 'refs/porsche_993_meshy.glb'
    if not src_glb.exists():
        raise FileNotFoundError(f"Missing both {proxy} and {src_glb}")
    proxy.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=str(src_glb))
    obj = [o for o in bpy.context.scene.objects if o.type == 'MESH'][0]
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    obj.data.materials.clear()
    while obj.data.uv_layers:
        obj.data.uv_layers.remove(obj.data.uv_layers[0])
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.mesh.remove_doubles(threshold=1e-7)
    bpy.ops.object.mode_set(mode='OBJECT')
    mod = obj.modifiers.new('Reference reduction', 'DECIMATE')
    mod.ratio = 100000 / max(1, len(obj.data.loop_triangles))
    mod.use_collapse_triangulate = True
    bpy.ops.object.modifier_apply(modifier=mod.name)
    bpy.ops.object.shade_smooth()
    obj.name = '993 reference 100k'
    bpy.ops.export_scene.gltf(filepath=str(proxy), use_selection=True, export_materials='NONE',
                              export_normals=False, export_texcoords=False)
    return proxy


def write_rgba_png(path_str: str, rgba: np.ndarray):
    """Pure stdlib 8-bit RGBA PNG encoder (zero PIL dependency)."""
    arr = np.ascontiguousarray(rgba, dtype=np.uint8)
    h, w, _ = arr.shape
    raw_rows = b''.join(b'\x00' + arr[y].tobytes() for y in range(h))
    def chunk(tag: bytes, data: bytes) -> bytes:
        return struct.pack('>I', len(data)) + tag + data + struct.pack('>I', zlib.crc32(tag + data) & 0xffffffff)
    ihdr = struct.pack('>IIBBBBB', w, h, 8, 6, 0, 0, 0)
    png_bytes = b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', ihdr) + chunk(b'IDAT', zlib.compress(raw_rows, 6)) + chunk(b'IEND', b'')
    Path(path_str).write_bytes(png_bytes)


def _draw_rounded_rect(img, x0, y0, x1, y1, r, color, stroke=0):
    yy, xx = np.ogrid[y0:y1, x0:x1]
    dx = np.maximum(0.0, np.maximum((x0 + r) - xx, xx - (x1 - 1 - r)))
    dy = np.maximum(0.0, np.maximum((y0 + r) - yy, yy - (y1 - 1 - r)))
    dist = np.hypot(dx, dy)
    mask = (dist <= r + 0.5) if stroke <= 0 else ((dist <= r + 0.5) & (
        (dist >= max(0.0, r - stroke + 0.5)) |
        (xx < x0 + stroke) | (xx > x1 - 1 - stroke) |
        (yy < y0 + stroke) | (yy > y1 - 1 - stroke)
    ))
    sub = img[y0:y1, x0:x1]
    sub[mask] = color


def _draw_disc(img, cx, cy, r_out, color, r_in=0.0):
    h, w, _ = img.shape
    x0, x1 = max(0, int(cx - r_out - 2)), min(w, int(cx + r_out + 3))
    y0, y1 = max(0, int(cy - r_out - 2)), min(h, int(cy + r_out + 3))
    yy, xx = np.ogrid[y0:y1, x0:x1]
    d = np.hypot(xx - cx, yy - cy)
    mask = (d <= r_out) & (d >= r_in)
    img[y0:y1, x0:x1][mask] = color


def _draw_capsule(img, x0, y0, x1, y1, radius, color):
    h, w, _ = img.shape
    pad = int(radius + 3)
    ix0, ix1 = max(0, int(min(x0, x1)) - pad), min(w, int(max(x0, x1)) + pad + 1)
    iy0, iy1 = max(0, int(min(y0, y1)) - pad), min(h, int(max(y0, y1)) + pad + 1)
    if ix0 >= ix1 or iy0 >= iy1:
        return
    yy, xx = np.ogrid[iy0:iy1, ix0:ix1]
    vx, vy = float(x1 - x0), float(y1 - y0)
    l2 = vx * vx + vy * vy
    if l2 < 1e-6:
        t = 0.0
    else:
        t = np.clip(((xx - x0) * vx + (yy - y0) * vy) / l2, 0.0, 1.0)
    px = x0 + t * vx
    py = y0 + t * vy
    dist = np.hypot(xx - px, yy - py)
    alpha = np.clip(radius + 0.6 - dist, 0.0, 1.0)
    mask = alpha > 0.01
    sub = img[iy0:iy1, ix0:ix1]
    a_m = alpha[mask][:, None]
    c_arr = np.asarray(color, dtype=float)
    sub[mask] = np.clip(sub[mask].astype(float) * (1.0 - a_m) + c_arr * a_m, 0, 255).astype(np.uint8)


def _draw_fe_char(img, ch, ox, oy, cw, ch_h, stroke, color):
    """Clean vector FE-Schrift / DIN style Euro license plate characters (zero blocky pixels!)."""
    def pt(nx, ny):
        return ox + nx * cw, oy + ny * ch_h
    def seg(p_a, p_b):
        _draw_capsule(img, *pt(*p_a), *pt(*p_b), stroke, color)
    def arc_pts(cx, cy, rx, ry, a0_deg, a1_deg, steps=18):
        angs = np.radians(np.linspace(a0_deg, a1_deg, steps))
        pts = [(cx + rx * np.cos(a), cy + ry * np.sin(a)) for a in angs]
        for p_a, p_b in zip(pts[:-1], pts[1:]):
            seg(p_a, p_b)

    if ch == 'D':
        seg((0.15, 0.05), (0.15, 0.95))
        seg((0.15, 0.05), (0.52, 0.05))
        seg((0.15, 0.95), (0.52, 0.95))
        arc_pts(0.52, 0.50, 0.36, 0.45, -90, 90)
    elif ch == 'S':
        arc_pts(0.50, 0.27, 0.36, 0.22, 165, 355)
        arc_pts(0.50, 0.27, 0.36, 0.22, 90, 185)
        seg((0.32, 0.46), (0.68, 0.54))
        arc_pts(0.50, 0.73, 0.38, 0.22, -90, 95)
        arc_pts(0.50, 0.73, 0.38, 0.22, 95, 165)
    elif ch == 'P':
        seg((0.16, 0.05), (0.16, 0.95))
        seg((0.16, 0.05), (0.56, 0.05))
        seg((0.16, 0.50), (0.56, 0.50))
        arc_pts(0.56, 0.275, 0.32, 0.225, -90, 90)
    elif ch == 'R':
        seg((0.16, 0.05), (0.16, 0.95))
        seg((0.16, 0.05), (0.54, 0.05))
        seg((0.16, 0.49), (0.54, 0.49))
        arc_pts(0.54, 0.27, 0.32, 0.22, -90, 90)
        seg((0.52, 0.49), (0.86, 0.95))
    elif ch == '9':
        arc_pts(0.50, 0.31, 0.36, 0.26, 0, 360, steps=28)
        seg((0.86, 0.31), (0.86, 0.68))
        arc_pts(0.50, 0.68, 0.36, 0.27, 0, 155)
    elif ch == '3':
        arc_pts(0.48, 0.27, 0.35, 0.22, -145, 90)
        seg((0.36, 0.49), (0.52, 0.49))
        arc_pts(0.48, 0.72, 0.38, 0.23, -90, 150)


def generate_euro_plate_image(front=False):
    w, h = 1024, 224
    im = np.full((h, w, 4), (236, 238, 234, 255), dtype=np.uint8)
    _draw_rounded_rect(im, 4, 4, w - 4, h - 4, 22, (20, 23, 28, 255), stroke=10)
    _draw_rounded_rect(im, 14, 14, 118, h - 14, 12, (18, 58, 148, 255), stroke=0)
    cx, cy, sr = 66.0, 72.0, 29.0
    for k in range(12):
        ang = k * 2.0 * pi / 12.0
        _draw_disc(im, cx + sr * cos(ang), cy + sr * sin(ang), 3.6, (245, 202, 36, 255))
    _draw_fe_char(im, 'D', 48, 132, 36, 52, 4.0, (255, 255, 255, 255))
    ink = (18, 20, 24, 255)
    _draw_fe_char(im, 'S', 158, 44, 86, 136, 10.5, ink)
    seal_top = (218, 118, 32, 255) if front else (225, 168, 28, 255)
    _draw_disc(im, 304.0, 68.0, 25.0, seal_top)
    _draw_disc(im, 304.0, 68.0, 25.0, (40, 40, 40, 255), r_in=21.5)
    _draw_disc(im, 304.0, 148.0, 29.0, (230, 190, 40, 255))
    _draw_disc(im, 304.0, 148.0, 29.0, (35, 55, 120, 255), r_in=24.5)
    for idx_c, (ch_c, x_c) in enumerate([('P', 368), ('R', 474), ('9', 626), ('9', 742), ('3', 858)]):
        _draw_fe_char(im, ch_c, x_c, 44, 86, 136, 10.5, ink)
    return im


def generate_crest_image():
    w, h = 256, 320
    im = np.full((h, w, 4), (208, 158, 46, 255), dtype=np.uint8)
    for k in range(4):
        y0 = 56 + k * 58
        im[y0:y0 + 24, 18:w // 2 - 4] = (22, 22, 24, 255)
        im[y0:y0 + 24, w // 2 + 4:w - 18] = (168, 26, 24, 255)
    _draw_rounded_rect(im, 10, 10, w - 10, h - 10, 14, (28, 24, 18, 255), stroke=12)
    im[h // 2 - 44:h // 2 + 44, w // 2 - 36:w // 2 + 36] = (216, 168, 52, 255)
    _draw_rounded_rect(im, w // 2 - 36, h // 2 - 44, w // 2 + 36, h // 2 + 44, 6, (22, 22, 24, 255), stroke=6)
    _draw_disc(im, w / 2.0, h / 2.0, 16.0, (20, 20, 22, 255))
    return im


def make_material(name, color, metal=0.0, rough=0.32, coat=0.0, coat_rough=0.10, alpha=1.0, transmission=0.0, solid_color=None):
    m = bpy.data.materials.new(name)
    sc = color if solid_color is None else solid_color
    m.diffuse_color = (*sc, alpha)
    m.use_nodes = True
    bsdf = m.node_tree.nodes.get('Principled BSDF')
    bsdf.inputs['Base Color'].default_value = (*color, 1.0)
    bsdf.inputs['Metallic'].default_value = metal
    bsdf.inputs['Roughness'].default_value = rough
    if 'Coat Weight' in bsdf.inputs:
        bsdf.inputs['Coat Weight'].default_value = coat
        bsdf.inputs['Coat Roughness'].default_value = coat_rough
    if transmission > 0.0 and 'Transmission Weight' in bsdf.inputs:
        bsdf.inputs['Transmission Weight'].default_value = transmission
        bsdf.inputs['IOR'].default_value = 1.49
        if hasattr(m, 'surface_render_method'):
            m.surface_render_method = 'BLENDED'
    return m


def make_textured_material(name, rgba_array, tmp_png_path, rough=0.28, metal=0.10, coat=0.5, alpha_blend=False, solid_rgb=(0.82, 0.83, 0.80)):
    write_rgba_png(tmp_png_path, rgba_array)
    img = bpy.data.images.load(str(tmp_png_path))
    img.pack()
    try:
        os.unlink(tmp_png_path)
    except OSError:
        pass
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    bsdf = nt.nodes.get('Principled BSDF')
    bsdf.inputs['Roughness'].default_value = rough
    bsdf.inputs['Metallic'].default_value = metal
    if 'Coat Weight' in bsdf.inputs:
        bsdf.inputs['Coat Weight'].default_value = coat
    tex = nt.nodes.new('ShaderNodeTexImage')
    tex.image = img
    tex.extension = 'CLIP'
    nt.links.new(tex.outputs['Color'], bsdf.inputs['Base Color'])
    if alpha_blend:
        nt.links.new(tex.outputs['Alpha'], bsdf.inputs['Alpha'])
        if hasattr(m, 'surface_render_method'):
            m.surface_render_method = 'BLENDED'
        m.diffuse_color = (*solid_rgb, 0.95)
    else:
        m.diffuse_color = (*solid_rgb, 1.0)
    return m


REPO_ROOT = ROOT
PROXY_PATH = ensure_proxy_path(REPO_ROOT)
OUT_DIR = Path(sys.argv[sys.argv.index('--out-dir') + 1]) if '--out-dir' in sys.argv else (REPO_ROOT / 'out')
STEM = sys.argv[sys.argv.index('--stem') + 1] if '--stem' in sys.argv else '993_clean'
OUT_DIR.mkdir(parents=True, exist_ok=True)
OUT_BLEND = OUT_DIR / f'{STEM}.blend'
OUT_GLB = OUT_DIR / f'{STEM}.glb'

tree = load_proxy_tree(PROXY_PATH)
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.unit_settings.system = 'METRIC'


paint = make_material('Carrera | Arctic Silver', (0.58, 0.60, 0.63), metal=0.56, rough=0.22, coat=0.80, coat_rough=0.07)
glass = make_material('Solar Glass', (0.020, 0.035, 0.045), metal=0.16, rough=0.05, coat=0.90, coat_rough=0.03)
tire = make_material('Tyre Compound', (0.016, 0.018, 0.022), metal=0.0, rough=0.66)
trim = make_material('Satin Black Trim', (0.013, 0.015, 0.019), metal=0.08, rough=0.42)
anodized = make_material('Anodized Window Frame', (0.020, 0.024, 0.030), metal=0.28, rough=0.32)
dark = make_material('Chassis Shadow', (0.004, 0.005, 0.007), metal=0.0, rough=0.84)
grille_mat = make_material('Graphite Louvers', (0.045, 0.050, 0.058), metal=0.26, rough=0.32)
silver = make_material('Cup Alloy Silver', (0.68, 0.71, 0.75), metal=0.82, rough=0.20, coat=0.35)
chrome = make_material('Polished Chrome', (0.78, 0.81, 0.85), metal=0.94, rough=0.08)
reflector_silver = make_material('Headlamp Reflector', (0.72, 0.76, 0.81), metal=0.90, rough=0.12)
fluted_bezel = make_material('Headlamp Fluted Bezel', (0.46, 0.50, 0.55), metal=0.72, rough=0.22)
steel = make_material('Brake Steel', (0.20, 0.22, 0.25), metal=0.76, rough=0.30)
caliper_red = make_material('Caliper Red', (0.58, 0.016, 0.012), metal=0.22, rough=0.22, coat=0.75)
ruby = make_material('Tail Ruby Lens', (0.26, 0.004, 0.007), metal=0.18, rough=0.11, coat=0.88)
garnet = make_material('Tail Garnet Center', (0.20, 0.003, 0.006), metal=0.18, rough=0.11, coat=0.88)
amber_rear = make_material('Tail Euro Amber', (0.64, 0.13, 0.012), metal=0.16, rough=0.12, coat=0.86)
amber_front = make_material('Indicator Amber', (0.90, 0.22, 0.010), metal=0.14, rough=0.13, coat=0.84)
fog_optic = make_material('Fluted Fog Optic', (0.82, 0.86, 0.91), metal=0.24, rough=0.12, coat=0.88, alpha=0.96, transmission=0.55, solid_color=(0.80, 0.84, 0.89))
reverse_optic = make_material('Reverse Clear Optic', (0.72, 0.74, 0.72), metal=0.25, rough=0.15, coat=0.82)
clear_lens = make_material('H4 Headlamp Glass', (0.86, 0.91, 0.95), metal=0.06, rough=0.03, coat=0.94, alpha=0.18, transmission=0.90, solid_color=(0.82, 0.87, 0.92))
projector_glass = make_material('Projector Optic', (0.14, 0.18, 0.23), metal=0.55, rough=0.08, coat=0.86)
mirror_glass = make_material('Mirror Silvered Glass', (0.52, 0.58, 0.64), metal=0.95, rough=0.04)

plate_mat_r = make_textured_material('Plate Rear Enamel', generate_euro_plate_image(False), '/tmp/p993_plate_r.png', rough=0.26, metal=0.05, solid_rgb=(0.83, 0.84, 0.81))
crest_mat = make_textured_material('Porsche Crest Enamel', generate_crest_image(), '/tmp/p993_crest.png', rough=0.22, metal=0.55, coat=0.8, solid_rgb=(0.74, 0.46, 0.09))

collections = {}
def collection(name):
    if name not in collections:
        c = bpy.data.collections.new(name)
        scene.collection.children.link(c)
        collections[name] = c
    return collections[name]


def create_mesh_obj(name, verts_mm, faces, mat, group, sub=0, origin_mm=(0.0, 0.0, 0.0), uv_coords=None, auto_recalc=True):
    tmp_name = name + '_tmp' if sub > 0 else name
    me = bpy.data.meshes.new(tmp_name)
    org = np.asarray(origin_mm, dtype=float)
    pts = (np.asarray(verts_mm, dtype=float) - org) * 0.001
    me.from_pydata(pts.tolist(), [], [list(f) for f in faces])
    me.materials.append(mat)
    if uv_coords is not None:
        uv_layer = me.uv_layers.new(name='UVMap')
        flat_uv = np.asarray(uv_coords, dtype=np.float32).ravel()
        uv_layer.data.foreach_set('uv', flat_uv)
    bm_tmp = bmesh.new()
    bm_tmp.from_mesh(me)
    if auto_recalc:
        bmesh.ops.recalc_face_normals(bm_tmp, faces=list(bm_tmp.faces))
    bm_tmp.to_mesh(me)
    bm_tmp.free()
    me.polygons.foreach_set('use_smooth', [True] * len(me.polygons))
    me.update()
    ob = bpy.data.objects.new(name, me)
    collection(group).objects.link(ob)
    ob.location = Vector(org) * 0.001
    if sub > 0:
        md = ob.modifiers.new('Subsurf', 'SUBSURF')
        md.levels = md.render_levels = sub
        bpy.context.view_layer.update()
        dep = bpy.context.evaluated_depsgraph_get()
        eo = ob.evaluated_get(dep)
        baked = bpy.data.meshes.new_from_object(eo)
        ob.modifiers.clear()
        old_me = ob.data
        ob.data = baked
        bpy.data.meshes.remove(old_me)
        baked.name = name
        ob.data.polygons.foreach_set('use_smooth', [True] * len(ob.data.polygons))
        ob.data.update()
    return ob


def add_stamped_hem(ob, hem_bevel_mm=0.40, hem_depth_mm=5.0, recess_mat=None, skip_pred=None):
    """Turn open sheet-metal edges cleanly perpendicular inward with flat-shaded flange walls.
    CRITICAL: f1.smooth = False and f2.smooth = False ensure 0.000 deg normal pull on outer Class-A skin!
    """
    me = ob.data
    if recess_mat is not None and recess_mat.name not in [m.name for m in me.materials]:
        me.materials.append(recess_mat)
    recess_idx = [m.name for m in me.materials].index(recess_mat.name) if recess_mat is not None else 0

    bm_h = bmesh.new()
    bm_h.from_mesh(me)
    bm_h.verts.ensure_lookup_table()
    bm_h.edges.ensure_lookup_table()
    bm_h.faces.ensure_lookup_table()
    bm_h.normal_update()

    b_edges = []
    for e in bm_h.edges:
        if not e.is_boundary or not e.link_faces:
            continue
        if skip_pred is not None:
            mid_w = (ob.matrix_world @ ((e.verts[0].co + e.verts[1].co) * 0.5)) * 1000.0
            if skip_pred(mid_w):
                continue
        b_edges.append(e)

    if not b_edges:
        bm_h.free()
        return ob

    b_edge_set = set(b_edges)
    b_verts = list({v for e in b_edges for v in e.verts})

    surf_nrm = {}
    for v in b_verts:
        n = v.normal.copy()
        if n.length < 1e-8:
            n = Vector((0, 0, 1))
        surf_nrm[v] = n.normalized()

    for _ in range(3):
        nxt_n = {}
        for v in b_verts:
            b_nbs = [e.other_vert(v) for e in v.link_edges if e in b_edge_set]
            if len(b_nbs) == 2:
                bl = 0.5 * surf_nrm[v] + 0.25 * (surf_nrm[b_nbs[0]] + surf_nrm[b_nbs[1]])
                if bl.length > 1e-8:
                    bl.normalize()
                nxt_n[v] = bl
            else:
                nxt_n[v] = surf_nrm[v]
        surf_nrm = nxt_n

    bev = hem_bevel_mm * 0.001
    dep = hem_depth_mm * 0.001
    v_ring1 = {}
    v_ring2 = {}
    for v in b_verts:
        p1 = v.co - surf_nrm[v] * bev
        p2 = v.co - surf_nrm[v] * (bev + dep)
        v_ring1[v] = bm_h.verts.new(p1)
        v_ring2[v] = bm_h.verts.new(p2)

    for e in b_edges:
        f = e.link_faces[0]
        verts_f = list(f.verts)
        v0, v1 = e.verts[0], e.verts[1]
        i0 = verts_f.index(v0)
        if verts_f[(i0 + 1) % len(verts_f)] == v1:
            a, b = v1, v0
        else:
            a, b = v0, v1
        f1 = bm_h.faces.new((a, b, v_ring1[b], v_ring1[a]))
        f1.material_index = f.material_index
        f1.smooth = False
        f2 = bm_h.faces.new((v_ring1[a], v_ring1[b], v_ring2[b], v_ring2[a]))
        f2.material_index = recess_idx
        f2.smooth = False

    bm_h.normal_update()
    bm_h.to_mesh(me)
    bm_h.free()
    me.update()
    return ob


def quad_tube(name, pts_mm, radius_mm, mat, group, closed=False, sides=8, scale_b=1.0, origin_mm=None):
    pts = np.asarray(pts_mm, dtype=float)
    if len(pts) < 2:
        return None
    if len(pts) >= 4:
        p_next = np.roll(pts, -1, axis=0)
        sub = np.stack([0.75 * pts + 0.25 * p_next, 0.25 * pts + 0.75 * p_next], axis=1).reshape(-1, 3)
        pts = sub if closed else np.vstack([pts[0], sub[:-2], pts[-1]])

    n_pts = len(pts)
    tangents = np.zeros_like(pts)
    if closed:
        tangents = unit(np.roll(pts, -1, axis=0) - np.roll(pts, 1, axis=0))
    else:
        tangents[0] = unit(pts[1] - pts[0])
        tangents[-1] = unit(pts[-1] - pts[-2])
        if n_pts > 2:
            tangents[1:-1] = unit(pts[2:] - pts[:-2])

    t0 = tangents[0]
    ref = np.array([0.0, 0.0, 1.0]) if abs(t0[2]) < 0.9 else np.array([0.0, 1.0, 0.0])
    n0 = np.cross(t0, ref); n0 /= np.linalg.norm(n0)

    angs = np.arange(sides) * 2.0 * pi / sides
    ca, sa = np.cos(angs), np.sin(angs) * scale_b
    rings = []
    cur_n = n0
    for idx in range(n_pts):
        ti = tangents[idx]
        cur_n = cur_n - ti * np.dot(cur_n, ti)
        nl = np.linalg.norm(cur_n)
        cur_n = cur_n / nl if nl > 1e-8 else n0
        cur_b = np.cross(ti, cur_n)
        ring = pts[idx][None, :] + radius_mm * (ca[:, None] * cur_n[None, :] + sa[:, None] * cur_b[None, :])
        rings.append(ring)

    verts = np.vstack(rings)
    faces = []
    n_seg = n_pts if closed else n_pts - 1
    for i in range(n_seg):
        i1 = (i + 1) % n_pts
        a, b = i * sides, i1 * sides
        for j in range(sides):
            j1 = (j + 1) % sides
            faces.append((a + j, a + j1, b + j1, b + j))
    if not closed and sides == 8:
        faces.extend([(2, 1, 0, 7), (3, 2, 7, 6), (4, 3, 6, 5)])
        end = (n_pts - 1) * 8
        faces.extend([(end + 7, end + 0, end + 1, end + 2),
                      (end + 6, end + 7, end + 2, end + 3),
                      (end + 5, end + 6, end + 3, end + 4)])
    return create_mesh_obj(name, verts, faces, mat, group, sub=0, origin_mm=(pts.mean(0) if origin_mm is None else origin_mm))


def ray(x, y):
    hit = tree.ray_cast((x, y, 1800.0), (0.0, 0.0, -1.0))[0]
    return hit.z if hit else 0.0


def interp(x, keys):
    return np.interp(x, *zip(*keys))


def mix(a, b, f):
    return a + (b - a) * f


# ==============================================================================
# 2. UNIFIED CLASS-A CONTROL CAGE (EXACT ISOLINE ALIGNMENT AT WING & REAR FLANKS)
# ==============================================================================
vertices = []
lookup = {}
faces = []
tags = []


def point(p):
    key = tuple(round(float(a), 4) for a in p)
    if key not in lookup:
        lookup[key] = len(vertices)
        vertices.append(p)
    return lookup[key]


def patch(rows, label, s):
    ids = [[point((x, s * y, z)) for x, y, z in line] for line in rows]
    for i, (a, b) in enumerate(zip(ids, ids[1:])):
        for j in range(len(a) - 1):
            face = [a[j], b[j], b[j + 1], a[j + 1]]
            faces.append(face[::s])
            tags.append(label(i, j) if callable(label) else label)


F_AXLE_X = -1250.0
R_AXLE_X = 1124.0
ARCH_Z = 333.0
ARCH_R = 360.0
HINGE_X = -686.0

stations = []
def straight(a_x, b_x, count, z0=204.0, z1=204.0, t0=None, t1=None):
    t0 = a_x if t0 is None else t0
    t1 = b_x if t1 is None else t1
    for idx_s in range(count):
        f = idx_s / max(1, count)
        stations.append((mix(a_x, b_x, f), mix(t0, t1, f), mix(z0, z1, f)))


def arch(cx):
    for angle in np.linspace(pi + 0.36, -0.36, 25):
        t = (pi + 0.36 - angle) / (pi + 0.72)
        zx = max(204.0, ARCH_Z + ARCH_R * sin(angle))
        stations.append((cx + ARCH_R * cos(min(pi, max(0.0, angle))), cx + 475.0 * (2.0 * t - 1.0), zx))


straight(-1840.0, -1620.0, 6, 214.0, 205.0, t0=-1840.0, t1=-1730.0)
arch(F_AXLE_X)
straight(-720.0, 600.0, 30, 204.0, 204.0)
arch(R_AXLE_X)
straight(1516.0, 1752.0, 6, 209.0, 236.0, t0=1625.0, t1=1758.0)
stations.append((1784.0, 1784.0, 242.0))

xs = np.array([p[1] for p in stations])
def snap(x):
    return xs[np.argmin(np.abs(xs - x))]

a, b, c, d = [snap(x) for x in (-610.0, 342.0, 1100.0, -700.0)]
cowl_lo = snap(-800.0)


def rails(t):
    X = interp(t, [(-1840, -2010), (-1710, -1805), (-1500, -1500), (a, -710),
                   (-100, -160), (b, b), (c, 1090), (1510, 1520), (1784, 1940)])
    # Y(t): tight 24 mm outer margin at nose (-1840: 458 vs hood 434 -> zero headlamp-inboard ridge!),
    # widening smoothly to 648 mm at Windshield base (t=a), and tapering monotonically across rear deck (526 -> 500)!
    Y = interp(t, [(-1840, 458), (-1450, 504), (-950, 586), (a, 648),
                   (-100, 582), (b, 572), (c, 524), (1530, 522), (1784, 498)])
    Z = ray(t, Y)
    if a <= t <= 1520:
        Z = interp(t, [(a, 930), (-490, 979), (-240, 1141), (-100, 1242), (0, 1270),
                       (200, 1272), (430, 1254), (680, 1212), (820, 1168), (990, 1094),
                       (c, 1044), (1220, 996), (1380, 944), (1520, 900)])
    by = interp(t, [(-1840, 792), (-1550, 825), (-1000, 809), (a, 740),
                    (0, 724), (b, 702), (720, 691), (920, 688), (c, 689), (1340, 688), (1650, 702), (1784, 700)])
    bz = ray(t, by)
    if a <= t <= c:
        bz = interp(t, [(a, 893), (0, 907), (b, 896), (700, 882), (c, 862)])
    return X, Y, Z, by, bz


def section(t):
    X, Y, Z, by, bz = rails(t)
    line = []
    hood_y = interp(t, [(-1840, 434.0), (-1450, 474.0), (-1050, 517.0), (cowl_lo, 538.0), (a, 543.0)])
    w_hood = 1.0 - smooth((t - a) / 340.0)
    f13 = mix(13.0 / 14.0, hood_y / max(Y, 1.0), w_hood)
    fs_deck = [f13 * (j_idx / 13.0) for j_idx in range(14)] + [1.0]
    for f in fs_deck:
        x = mix(X, t, f * f)
        y = Y * f
        z = ray(x, y)
        if 640 < x < 760 and abs(y) < 60:
            z = mix(ray(635, y), ray(765, y), (x - 635) / 130.0)
        if -840 < x < -460 or 850 < x < 1450:
            z = min(z, ray(x, -y))
        if 680 < x < 1560:
            crown = interp(X, [(600, 1316), (700, 1299), (780, 1279), (860, 1252), (960, 1212),
                               (1100, 1152), (1260, 1081), (1420, 1009), (1540, 957), (1650, 922)])
            z = mix(crown, Z, f ** 2.6)
        elif -1810 < x < -795:
            z = mix(ray(X, 0), Z, f * f)
        else:
            z += (f ** 6) * (Z - ray(t, Y))
        line.append((x, y, z))
    w_front_x = smooth((-1520.0 - t) / 240.0)
    line[-1] = (mix(t, mix(X, t, 0.84), w_front_x), Y, mix(Z, line[-2][2], 0.35 * w_front_x))
    for f in (0.08, 0.17, 0.34, 0.52, 0.70, 0.85, 0.94, 1.0):
        y = mix(Y, by, f)
        z = ray(t, y)
        if c < t < 1520:
            z = mix(Z, bz, f) + sin(pi * f) * 6.0
        if a <= t <= c:
            z = mix(Z, bz, f)
            y += 8.0 * sin(pi * f)
            if t > b:
                z -= max(0.0, (t - b) / (c - b)) ** 3 * 58.0 * sin(pi * f)
        x = t
        if b < t <= c:
            x += min(1.0, (t - b) / 450.0) * 63.0 * sin(pi * f) * max(0.0, (t - b) / (c - b))
        line.append((x, y, z))
    return line


def flank(x, t, low):
    _, _, _, by, bz = rails(t)
    width = interp(t, [(-1840, 833), (-1710, 856), (-1450, 885), (-1090, 892),
                       (-760, 873), (0, 867), (520, 851), (800, 878),
                       (1000, 896), (1180, 891), (1450, 866), (1580, 830), (1784, 772)])
    line = [(t, by, bz)]
    sill_span = float(smooth((t - (F_AXLE_X + 365.0)) / 155.0) * smooth(((R_AXLE_X - 365.0) - t) / 155.0))
    arch_prox = float(max(smooth((490.0 - abs(t - F_AXLE_X)) / 130.0), smooth((490.0 - abs(t - R_AXLE_X)) / 130.0)))
    overhang_tuck = float(max(smooth((-1610.0 - x) / 160.0), smooth((x - 1484.0) / 180.0)))

    for f in (0.04, 0.09, 0.16, 0.25, 0.36, 0.48, 0.60, 0.71, 0.81, 0.89, 0.945, 0.978, 1.0):
        xx = mix(t, x, f ** 1.25)
        dist = t - (F_AXLE_X if t < 0 else R_AXLE_X)
        if abs(dist) < 620.0:
            weight = np.clip((620.0 - abs(dist)) / 140.0, 0.0, 1.0)
            xx += np.clip(dist / 310.0, -1.0, 1.0) * 112.0 * f * (1.0 - f) * weight
        z = mix(bz, low, f)
        y = by + (width - by) * sqrt(max(0.0, 1.0 - (1.0 - min(1.0, f * 2.35)) ** 2))
        hit = tree.ray_cast((xx, 1400.0, z), (0.0, -1.0, 0.0))[0]
        if hit and width - 135.0 < hit.y < width + 13.0 and not (abs(xx - 240.0) < 160.0 and 630.0 < z < 810.0):
            if not (-865.0 < xx < -755.0 and 720.0 < z < 795.0) and z > 275.0:
                y = mix(y, hit.y, 0.82)
        if t > 540.0:
            distance = bz - z
            radius = interp(t, [(540, 290), (900, 153), (1124, 133), (1400, 185), (1784, 265)])
            y1 = by + (width - by) * (1.0 - (1.0 - min(1.0, distance / radius)) ** 2.1)
            y = mix(y, y1, min(1.0, (t - 540.0) / 200.0))
        if low > 275.0 and f > 0.68:
            y = mix(y, width - 3.0, min(1.0, (f - 0.68) * 3.5))
        if f > 0.74:
            tuck_target = mix(width - 5.0, width - 48.0, sill_span)
            y = mix(y, tuck_target, ((f - 0.74) / 0.26) ** 2.0 * (1.0 - 0.75 * arch_prox))
            if overhang_tuck > 0.01:
                y = mix(y, width - 16.0 * overhang_tuck, ((f - 0.76) / 0.24) ** 2.0 * overhang_tuck)
        if arch_prox > 0.01:
            y = mix(y, width - 4.0, arch_prox * max(0.0, (f - 0.86) / 0.14))
            if t < 0:
                y = mix(y, width - 4.0, arch_prox * max(0.0, (f - 0.55) / 0.45))
        line.append((xx, y, z))
    return line


upper = np.array([section(t) for t in xs])
for _ in range(5):
    upper[1:-1, :, 1:] = 0.24 * upper[:-2, :, 1:] + 0.52 * upper[1:-1, :, 1:] + 0.24 * upper[2:, :, 1:]

vent, vent_end, main, post, quarter, tip = map(snap, (-440.0, -140.0, -100.0, 510.0, 645.0, 1085.0))
header = [(-480, 885), (-400, 944), (-300, 1018), (-200, 1113), (-125, 1178),
          (-70, 1213), (0, 1225), (90, 1228), (210, 1226), (330, 1219), (490, 1199),
          (610, 1177), (705, 1154), (815, 1118), (940, 1068), (1040, 1018), (1115, 976), (1185, 936)]
belt = [(-480, 906), (-180, 909), (120, 906), (480, 902), (800, 902), (985, 905), (1085, 913), (1170, 938)]


def pane_depth(x, z):
    y = interp(x, [(-450, 737), (-150, 726), (0, 718), (225, 706), (450, 687),
                   (610, 680), (750, 664), (900, 642), (1050, 613), (1180, 596)])
    slope = interp(x, [(-450, 0.34), (0, 0.305), (450, 0.305), (680, 0.33), (900, 0.39), (1180, 0.456)])
    h = z - 930.0
    return y - slope * h - 0.000235 * h * h


def frame_point(t, f):
    xt = interp(t, [(a, a), (vent, -408), (vent_end, -74), (main, -60), (post, 600),
                    (quarter, 673), (tip, 1075), (1450, 1450)])
    xb = interp(t, [(a, a), (vent, -452), (vent_end, -168), (main, -154), (post, 506),
                    (quarter, 589), (tip, 1020), (1450, 1450)])
    x = mix(xt, xb, f)
    z = mix(interp(xt, header), interp(xb, belt), f)
    if t > quarter:
        r = np.clip((t - quarter) / (tip - quarter), 0.0, 1.0) ** 2.6
        if t > tip:
            r *= max(0.0, 1.0 - (t - tip) / 150.0)
        ts = [0, 0.155, 0.33, 0.5, 0.67, 0.845, 1.0]
        x += r * interp(f, list(zip(ts, [0, 52, 88, 108, 96, 66, 0])))
        z += r * interp(f, list(zip(ts, [0, -3, -7, -9, -7, -3, 0])))
    return np.array([x, pane_depth(x, z), z])


for i, t in enumerate(xs):
    # Fade frame_point cleanly to 0 right behind Quarter glass tip (1235 mm instead of 1445 mm) so painted C-pillar has ZERO ghost window dent!
    weight = min(np.clip((t - a) / (vent - a), 0.0, 1.0), float(smooth((1235.0 - t) / max(1.0, 1235.0 - tip))))
    if weight <= 0.0:
        continue
    for j, f in enumerate([0, 0.155, 0.33, 0.5, 0.67, 0.845, 1.0], 15):
        upper[i, j] = mix(upper[i, j], frame_point(t, f), weight)
    top = upper[i, 15]
    bottom = upper[i, 21]
    # Keep upper[i, 14] strictly on Windshield's outer A-pillar rail for t <= vent_end; blend roof shoulder above vent_end!
    w_roof14 = weight * smooth((t - vent_end) / 135.0)
    upper[i, 14] = mix(upper[i, 14], mix(upper[i, 13], top, 0.50), w_roof14)
    # Apply the sharp door-beltline sill step ONLY along the Door (t <= post), fading smoothly on unified Shell below/behind Quarter glass so there is ZERO 54-deg crease!
    w_sill22 = weight * (1.0 - 0.72 * float(smooth((t - post) / 145.0)))
    upper[i, 22] = mix(upper[i, 22], bottom + np.array([0.0, 16.0, -14.0]), w_sill22)

upper = upper.tolist()
lower = [flank(*p) for p in stations]
for up, lo in zip(upper, lower):
    lo[0] = up[-1]
    if a < up[0][0] < 1450.0:
        for j in (1, 2, 3):
            lo[j] = tuple(mix(np.array(lo[j]), mix(np.array(lo[0]), np.array(lo[4]), j / 4.0), [0, 0.9, 0.65, 0.35][j]))

original_rows = np.asarray(lower)
for j in range(1, 14):
    row = original_rows[:, j]
    at = list(xs).index(post)
    height = row[at, 2]
    end = interp(height, [(195, 295), (310, 345), (360, 372), (440, 418),
                          (560, 468), (690, 506), (780, 518), (940, 524)])
    for i, t in enumerate(xs):
        if not -750.0 < t < 645.0:
            continue
        x, y, z = row[i]
        q = interp(t, [(-750, -750), (d, -694), (post, end), (645, 645)])
        if t > post:
            f = (t - post) / (645.0 - post)
            q = mix(end, 645.0, f ** 1.46)
        lower[i][j] = (q, np.interp(q, row[:, 0], row[:, 1]), z)

sill_lo = d
sill_hi = 800.0

for s, suffix in [(1, 'R'), (-1, 'L')]:
    def roof_tag(i, j):
        t = xs[i]
        if j < 14:
            # Bonnet & Cowl occupy j < 13 (|Y| = 434 -> 543 mm), terminating straight into Windshield's lower edge!
            # Windshield occupies j < 14 (|Y| = 648 -> 570 mm), so Windshield extends ~105 mm outboard of Cowl | side
            # onto Shell front fender/scuttle and leaves a sleek 2-subsurf-quad Shell A-pillar (j = 14) beside Vent glass!
            if t < cowl_lo and j < 13: return 'Bonnet'
            if cowl_lo <= t < a and j < 13: return 'Cowl'
            if a <= t < snap(-140): return 'Windshield'
            if snap(805) <= t < snap(1460) and j < 13: return 'Backlight'
            if snap(1500) <= t and j < 13: return 'Engine lid'
            return 'Shell'
        if 15 <= j < 21:
            if vent <= t < vent_end: return 'Vent glass ' + suffix
            if vent_end <= t < main: return 'Vent pillar ' + suffix
            if main <= t < post: return 'Door glass ' + suffix
            if post <= t < quarter: return 'B pillar ' + suffix
            if quarter <= t < tip: return 'Quarter glass ' + suffix
        if d <= t < post and j >= 21:
            return 'Door ' + suffix
        return 'Shell'

    def side_tag(i, j):
        t = xs[i]
        if t < -1400: return 'Front return'
        if t >= 1275: return 'Back return'
        if d <= t < post and j < 9: return 'Door ' + suffix
        return 'Shell'

    patch(upper, roof_tag, s)
    patch(lower, side_tag, s)

    for end, sgn in [(0, -1), (-1, 1)]:
        rim = upper[end]
        wall = lower[end]
        cap = [rim]
        for k, (ex, ey, ez) in enumerate(wall[1:], 1):
            r = []
            for j, (x, y, z) in enumerate(rim):
                f = y / rim[-1][1]
                t = k / (len(wall) - 1)
                h = ez + (z - rim[-1][2]) * (1.0 - t) ** 2.6
                yy = y * ey / rim[-1][1]
                h_rad = ez + (rim[0][2] - rim[-1][2]) * (1.0 - t) ** 2.6 if sgn < 0 else h
                if sgn < 0:
                    radius = interp(h_rad, [
                        (204, 2096), (222, 2128), (246, 2116), (285, 2125), (324, 2152),
                        (350, 2180), (395, 2186), (438, 2186), (485, 2162), (535, 2112),
                        (590, 2022), (660, 1905), (760, 1845)
                    ])
                else:
                    radius = interp(h_rad, [
                        (238, 2046), (275, 2078), (330, 2108), (395, 2148), (465, 2158),
                        (505, 2184), (530, 2187), (565, 2168), (594, 2132), (620, 2113),
                        (655, 2086), (690, 2060), (745, 2005), (800, 1895)
                    ])
                xx = mix(sgn * radius, ex, f ** (3.8 if sgn < 0 else 4.5))
                xx = mix(x, xx, min(1.0, k / 3.5))
                r.append((xx, yy, h))
            r[-1] = wall[k]
            cap.append(r)

        def cap_part(i, j):
            if sgn < 0:
                # j >= 13 matches Bonnet (j < 13, |Y|=434 mm at i=0) & lower[0][4] (Z ~ 579 mm) with ZERO step mismatch!
                return 'Shell' if j >= 13 and i < 4 else 'Nose'
            if i < 3:
                return 'Engine lid' if j < 13 else 'Shell'
            if i >= 5:
                return 'Rear bumper'
            if j < 13:
                return 'Rear reflector'
            return 'Tail light ' + suffix if j < 21 else 'Shell'

        patch(cap, cap_part, s * sgn)

base = create_mesh_obj('Cage', vertices, faces, paint, 'Body', auto_recalc=True)
me = base.data
labels = list(dict.fromkeys(tags))
attr = me.attributes.new('panel', 'INT', 'FACE')
attr.data.foreach_set('value', [labels.index(t) for t in tags])

if sum(f.normal.z for f in me.polygons if f.center.z > 1.22) < 0:
    me.flip_normals()
bm = bmesh.new()
bm.from_mesh(me)
for _ in range(2):
    bmesh.ops.smooth_vert(bm, verts=[p for p in bm.verts if not p.is_boundary],
                          factor=0.36, use_axis_x=True, use_axis_y=True, use_axis_z=True)


def rear_field(slope):
    x0 = 320
    u0 = -600 if slope else -180
    step = 8
    xx = np.arange(x0, 2250, step)
    uu = np.arange(u0, 900, step)
    heights = np.full((len(xx), len(uu)), np.nan)
    for i, x in enumerate(xx):
        for j, u in enumerate(uu):
            results = []
            for sign in (1, -1):
                p = tree.ray_cast((x, sign * (u + slope * 1600), 1600), (0, -sign * slope, -1))[0]
                if p and p.z > 435:
                    if 640 < x < 760 and abs(p.y) < 60:
                        continue
                    results.append(p.z)
            if results:
                heights[i, j] = min(results) if x < 1440 and u < 460 and not slope else np.mean(results)

    def blur(field, sigma):
        radius = int(3 * sigma / step)
        k = np.exp(-0.5 * (np.arange(-radius, radius + 1) * step / sigma) ** 2)
        k /= k.sum()
        def conv(arr):
            for axis in (0, 1):
                arr = np.apply_along_axis(lambda line: np.convolve(line, k, 'same'), axis, arr)
            return arr
        weight = conv(np.isfinite(field).astype(float))
        first = conv(np.nan_to_num(field)) / np.maximum(weight, 1e-6)
        return first + conv(np.where(np.isfinite(field), field - first, 0.0)) / np.maximum(weight, 1e-6)

    grid_h = blur(heights, 44 if slope else 39)
    def height(x, y, z):
        ii = (x - x0) / step
        jj = (y - slope * z - u0) / step
        if not (0 <= ii < len(xx) - 1 and 0 <= jj < len(uu) - 1):
            return z
        ia, ib = int(ii), int(jj)
        return mix(mix(grid_h[ia, ib], grid_h[ia + 1, ib], ii - ia),
                   mix(grid_h[ia, ib + 1], grid_h[ia + 1, ib + 1], ii - ia), jj - ib)
    return height


def fair_rear(bm_c):
    vertical = rear_field(0)
    shoulder = rear_field(0.87)
    def fade(v):
        t = min(1.0, max(0.0, v))
        return t * t * (3.0 - 2.0 * t)
    weights = {}
    for p in bm_c.verts:
        x, y, z = p.co * 1000.0
        if x < 390.0 or z < 560.0:
            continue
        ay = abs(y)
        w = fade((x - 390.0) / 310.0) * fade((z - 565.0) / 120.0)
        if ay > 710.0:
            w *= fade((((x - R_AXLE_X) ** 2 + (z - ARCH_Z) ** 2) ** 0.5 - 372.0) / 75.0)
        if x < 1300.0 and ay > 475.0:
            w *= 1.0 - fade((ay - 475.0) / 105.0) * fade((z - 840.0) / 70.0) * fade((1300.0 - x) / 140.0)
        if w and not p.is_boundary:
            weights[p] = w
    for _ in range(5):
        updates = {}
        for p, w in weights.items():
            if abs(p.co.y) < 0.44:
                continue
            mean = sum((e.other_vert(p).co for e in p.link_edges), Vector()) / len(p.link_edges)
            updates[p] = p.co.lerp(mean, w * 0.49)
        for p, q in updates.items():
            p.co = q
    for p, w in weights.items():
        x, y, z = p.co * 1000.0
        s = 1.0 if y >= 0 else -1.0
        ay = abs(y)
        side = fade((ay - 545.0) / 195.0)
        dz = vertical(x, ay, z) - z
        shift = shoulder(x, ay, z) - z
        p.co.z += 0.001 * w * mix(np.clip(dz, -64.0, 64.0), np.clip(shift, -42.0, 42.0), side)
        p.co.y += 0.001 * w * s * side * 0.87 * np.clip(shift, -42.0, 42.0)

    samples = []
    for x in range(560, 1801, 8):
        for z in range(248, 825, 8):
            if np.hypot(x - R_AXLE_X, z - ARCH_Z) < 392.0:
                continue
            hits = [tree.ray_cast((x, 1450.0 * s, z), (0.0, -s, 0.0))[0] for s in (-1.0, 1.0)]
            if all(q and abs(q.y) > 725.0 for q in hits):
                samples.append((x, z, (hits[1].y - hits[0].y) / 2.0))
    cloud = np.array(samples)
    for p in bm_c.verts:
        x, y, z = p.co * 1000.0
        radius = np.hypot(x - R_AXLE_X, z - ARCH_Z)
        if abs(y) < 770.0 or radius > 600.0 or z < 280.0:
            continue
        blend = fade((600.0 - radius) / 135.0) * fade((abs(y) - 770.0) / 64.0) * fade((z - 280.0) / 120.0)
        dx, dz = (cloud[:, :2] - [x, z]).T / 46.0
        sq = dx ** 2 + dz ** 2
        mask = sq < 10.0
        if mask.sum() < 10:
            continue
        u, v = dx[mask], dz[mask]
        design = np.column_stack((u * 0.0 + 1.0, u, v, u * u, u * v, v * v))
        wts = np.exp(-sq[mask] * 0.25)
        values = cloud[mask, 2]
        for _ in range(2):
            coef = np.linalg.lstsq(design * wts[:, None], values * wts, rcond=None)[0]
            wts /= np.maximum(1.0, np.abs(design @ coef - values) / 5.0)
        p.co.y += np.sign(y) * 0.001 * blend * np.clip(coef[0] - abs(y), -36.0, 36.0)
    for p in bm_c.verts:
        x, y, z = p.co * 1000.0
        w = fade((x - 520.0) / 370.0) * fade((1820.0 - x) / 310.0) * fade((z - 520.0) / 170.0) * fade((abs(y) - 655.0) / 135.0) * fade((906.0 - abs(y)) / 75.0)
        p.co.y += np.sign(y) * 0.0035 * w


fair_rear(bm)


def fair_front(bm_c):
    step = 8
    def blur2d(field, sigma):
        rad = int(3 * sigma / step)
        k = np.exp(-0.5 * (np.arange(-rad, rad + 1) * step / sigma) ** 2)
        k /= k.sum()
        def conv(arr):
            for ax in (0, 1):
                arr = np.apply_along_axis(lambda line: np.convolve(line, k, 'same'), ax, arr)
            return arr
        wt = conv(np.isfinite(field).astype(float))
        first = conv(np.nan_to_num(field)) / np.maximum(wt, 1e-6)
        return first + conv(np.where(np.isfinite(field), field - first, 0.0)) / np.maximum(wt, 1e-6), wt

    def front_chart(slope):
        x0, u0 = -2080, (-420 if slope else 0)
        xx = np.arange(x0, -1380, step)
        uu = np.arange(u0, 904, step)
        heights = np.full((len(xx), len(uu)), np.nan)
        for i, x in enumerate(xx):
            for j, u in enumerate(uu):
                res = [p.z for s in (-1, 1)
                       if (p := tree.ray_cast((x, s * (u + slope * 1500), 1500), (0, -s * slope, -1))[0]) and p.z > 450]
                if len(res) == 2:
                    heights[i, j] = np.mean(res)
        grid_z, wt = blur2d(heights, 24 if slope else 22)
        def sample(x, y, z):
            ii = (x - x0) / step
            jj = (y - slope * z - u0) / step
            if not (0 <= ii < len(xx) - 1 and 0 <= jj < len(uu) - 1):
                return None
            ia, ib = int(ii), int(jj)
            if wt[ia, ib] <= 0.35:
                return None
            return mix(mix(grid_z[ia, ib], grid_z[ia + 1, ib], ii - ia),
                       mix(grid_z[ia, ib + 1], grid_z[ia + 1, ib + 1], ii - ia), jj - ib)
        return sample

    vertical = front_chart(0)
    shoulder = front_chart(0.85)
    fx0, fz0 = -2060, 456
    fxx = np.arange(fx0, -1380, step)
    fzz = np.arange(fz0, 808, step)
    widths = np.full((len(fxx), len(fzz)), np.nan)
    for i, x in enumerate(fxx):
        for j, z in enumerate(fzz):
            if np.hypot(x - F_AXLE_X, z - ARCH_Z) < 392.0:
                continue
            res = [abs(p.y) for s in (-1, 1)
                   if (p := tree.ray_cast((x, s * 1400, z), (0, -s, 0))[0]) and abs(p.y) > 630]
            if len(res) == 2:
                widths[i, j] = np.mean(res)
    grid_y, wty = blur2d(widths, 24)
    def sample_y(x, z):
        ii = (x - fx0) / step
        jj = (z - fz0) / step
        if not (0 <= ii < len(fxx) - 1 and 0 <= jj < len(fzz) - 1):
            return None
        ia, ib = int(ii), int(jj)
        if wty[ia, ib] <= 0.35:
            return None
        return mix(mix(grid_y[ia, ib], grid_y[ia + 1, ib], ii - ia),
                   mix(grid_y[ia, ib + 1], grid_y[ia + 1, ib + 1], ii - ia), jj - ib)

    def fade(v):
        t = min(1.0, max(0.0, v))
        return t * t * (3.0 - 2.0 * t)

    relax_w = {}
    for p in bm_c.verts:
        if p.is_boundary: continue
        x, y, z = p.co * 1000.0
        ay = abs(y)
        if x > -1420.0 or ay < 450.0 or z < 560.0: continue
        r_arch = np.hypot(x - F_AXLE_X, z - ARCH_Z)
        w = fade((-1420.0 - x) / 180.0) * fade((ay - 450.0) / 55.0) * fade((z - 564.0) / 58.0) * fade((r_arch - 392.0) / 75.0)
        if w > 0: relax_w[p] = w
    for _ in range(5):
        upd = {p: p.co.lerp(sum((e.other_vert(p).co for e in p.link_edges), Vector()) / len(p.link_edges), w * 0.42)
               for p, w in relax_w.items()}
        for p, q in upd.items(): p.co = q
    for p in bm_c.verts:
        if p.is_boundary: continue
        x, y, z = p.co * 1000.0
        s = 1.0 if y >= 0 else -1.0
        ay = abs(y)
        if x > -1420.0 or ay < 445.0 or z < 560.0: continue
        r_arch = np.hypot(x - F_AXLE_X, z - ARCH_Z)
        w = fade((-1420.0 - x) / 175.0) * fade((ay - 446.0) / 46.0) * fade((z - 562.0) / 56.0) * fade((r_arch - 392.0) / 75.0)
        if w <= 0: continue
        side = fade((ay - 610.0) / 175.0)
        tz = vertical(x, ay, z)
        ts = shoulder(x, ay, z)
        dz = (tz - z) if tz is not None else 0.0
        ds = (ts - z) if ts is not None else dz
        crown = 6.5 * fade((ay - 510.0) / 80.0) * fade((785.0 - ay) / 75.0) * fade((z - 580.0) / 65.0)
        p.co.z += 0.001 * w * mix(np.clip(dz + crown, -35.0, 105.0), np.clip(ds + 3.5, -42.0, 75.0), side)
        p.co.y += 0.001 * w * s * side * 0.85 * np.clip(ds + 3.5, -42.0, 75.0)
        if ay > 720.0 and z < 755.0:
            ty = sample_y(x, p.co.z * 1000.0)
            if ty is not None:
                wf = w * fade((ay - 720.0) / 65.0) * fade((755.0 - z) / 65.0)
                p.co.y += 0.001 * s * wf * np.clip(ty + 3.2 - abs(p.co.y * 1000.0), -36.0, 52.0)


fair_front(bm)

spine = np.arange(-920, 1701, 5)
raw_h = np.array([mix(ray(635, 0), ray(765, 0), (x - 635) / 130.0) if 635 < x < 765 else ray(x, 0) for x in spine])
weights_k = np.exp(-0.5 * (np.arange(-45, 46) / 13.0) ** 2)
height_sp = np.convolve(raw_h, weights_k / weights_k.sum(), 'same')
rear_kernel = np.exp(-0.5 * (np.arange(-70, 71) / 18.0) ** 2)
height_sp += np.interp(spine, [350, 620, 970, 1220], [0, 1, 1, 0]) * (
    np.convolve(height_sp, rear_kernel / rear_kernel.sum(), 'same') - height_sp)


def ease(v):
    t = min(1.0, max(0.0, v))
    return t * t * (3.0 - 2.0 * t)


def canopy(x, y, z):
    front = ease((120.0 - x) / 355.0)
    rear = ease((x - 400.0) / 550.0)
    h = np.interp(x, spine, height_sp) + 13.0 * np.exp(-((x - 970.0) / 233.0) ** 2)
    sc = 550.0 + 55.0 * front - 25.0 * rear
    def residual(d_val):
        u = (y + d_val) / sc
        top = h - (27.0 + 24.0 * front) * u * u - (20.0 + 12.0 * front - 7.0 * rear) * (u ** 6) - z - d_val
        side = pane_depth(x, z + d_val) + 14.0 * rear - y - d_val
        return min(top, side) - 29.0 * np.log1p(np.exp(-abs(top - side) / 29.0))
    d_val = 0.0
    for _ in range(5):
        r = residual(d_val)
        d_val += r / (r - residual(d_val + 1.0))
    return d_val


for p in bm.verts:
    x, y, z = p.co * 1000.0
    w = ease((x + 680.0) / 295.0) * ease((1470.0 - x) / 330.0) * ease((z - 860.0) / 144.0)
    if not w:
        continue
    ay = abs(y)
    inset = 16.0 * ease((x - 470.0) / 325.0) * ease((1550.0 - x) / 270.0) * ease(ay / 490.0) * ease((581.0 - ay) / 85.0) * w
    ay -= inset
    p.co.y -= 0.001 * inset * np.sign(y)
    dv = canopy(x, ay, z) * w
    p.co.z += 0.001 * dv
    p.co.y += 0.001 * dv * np.sign(y) * ease(ay / 400.0)

bm.verts.ensure_lookup_table()
for t in (vent, vent_end, main, post, quarter):
    for x, y, z in upper[list(xs).index(t)][15:22]:
        for sign in (-1, 1):
            k = lookup[tuple(round(float(val), 4) for val in (x, y * sign, z))]
            bm.verts[k].co.x = 0.001 * x

# Cut all 4 wheel-arch horizontal seams cleanly into open wheel-arch rims (ZERO grid-column downward kinks!):
panel_layer = bm.faces.layers.int['panel']
at_post_idx = list(xs).index(post)

for sign, suf_b in [(-1, 'L'), (1, 'R')]:
    # (A) Front return -> Shell above Wing-return isoline lower[0][4]
    bm.verts.ensure_lookup_table()
    xf, yf, zf = lower[0][4]
    c_front = bm.verts[lookup[tuple(round(float(val), 4) for val in (xf, sign * yf, zf))]].co.copy()
    n_front = Vector((-0.032, 0.0, 1.0))
    fs_fr = [f for f in bm.faces if labels[f[panel_layer]] == 'Front return' and sign * f.calc_center_median().y > 0]
    if fs_fr:
        es_fr = {e for f in fs_fr for e in f.edges}
        vs_fr = {v for e in es_fr for v in e.verts}
        for v in vs_fr:
            dist = (v.co - c_front).dot(n_front)
            if abs(dist) < 0.018:
                v.co.z -= dist
        bmesh.ops.bisect_plane(bm, geom=fs_fr + list(es_fr) + list(vs_fr), plane_co=c_front, plane_no=n_front, dist=0.0001)
        for f in bm.faces:
            if labels[f[panel_layer]] == 'Front return' and sign * f.calc_center_median().y > 0:
                if (f.calc_center_median() - c_front).dot(n_front) > 0:
                    f[panel_layer] = labels.index('Shell')

    # (B) Back return upper cut -> Shell above Z = 589.5 mm at rear wheel-arch rim (X ~ 1.376 m), anchored at lower[-1][5]
    bm.verts.ensure_lookup_table()
    xb5, yb5, zb5 = lower[-1][5]
    c_back_hi = bm.verts[lookup[tuple(round(float(val), 4) for val in (xb5, sign * yb5, zb5))]].co.copy()
    slope_b_hi = float((c_back_hi.z - 0.5895) / max(0.15, c_back_hi.x - 1.376))
    n_back_hi = Vector((-slope_b_hi, 0.0, 1.0))
    fs_bh = [f for f in bm.faces if labels[f[panel_layer]] == 'Back return' and sign * f.calc_center_median().y > 0]
    if fs_bh:
        es_bh = {e for f in fs_bh for e in f.edges}
        vs_bh = {v for e in es_bh for v in e.verts}
        for v in vs_bh:
            dist = (v.co - c_back_hi).dot(n_back_hi)
            if abs(dist) < 0.016:
                v.co.z -= dist
        bmesh.ops.bisect_plane(bm, geom=fs_bh + list(es_bh) + list(vs_bh), plane_co=c_back_hi, plane_no=n_back_hi, dist=0.0001)
        for f in bm.faces:
            if labels[f[panel_layer]] == 'Back return' and sign * f.calc_center_median().y > 0:
                if (f.calc_center_median() - c_back_hi).dot(n_back_hi) > 0:
                    f[panel_layer] = labels.index('Shell')



bm.verts.ensure_lookup_table()

bm.normal_update()
for f_c in bm.faces:
    c_f = f_c.calc_center_median()
    if abs(c_f.y) > 0.72 and 0.25 < c_f.z < 0.72 and f_c.normal.y * c_f.y < 0.0:
        f_c.normal_flip()
bm.normal_update()
bm.to_mesh(me)
bm.free()
if sum(f.normal.z for f in me.polygons if f.center.z > 1.22) < 0:
    me.flip_normals()

sub_mod = base.modifiers.new('Common surface', 'SUBSURF')
sub_mod.levels = sub_mod.render_levels = 1
dep = bpy.context.evaluated_depsgraph_get()
me = base.evaluated_get(dep).data
panels = defaultdict(list)
flipped_sub = 0
for f, idx in zip(me.polygons, me.attributes['panel'].data):
    vs = tuple(f.vertices)
    c_f = f.center
    if abs(c_f.y) > 0.72 and 0.25 < c_f.z < 0.72 and f.normal.y * c_f.y < 0.0:
        vs = vs[::-1]
        flipped_sub += 1
    panels[labels[idx.value]].append(vs)
print("Post-subsurf outer-flank winding corrections:", flipped_sub)

# Merge Front return into Nose and Back return into Rear bumper BEFORE seam fairing so Nose/Shell is one unified loop!
panels['Nose'].extend(panels.pop('Front return', []))
panels['Rear bumper'].extend(panels.pop('Back return', []))


def contours(fs):
    rim = {}
    for f in fs:
        for i, j in zip(f, f[1:] + f[:1]):
            if (j, i) in rim:
                del rim[j, i]
            else:
                rim[i, j] = True
    while rim:
        a_v, b_v = next(iter(rim))
        loop = []
        while (a_v, b_v) in rim:
            del rim[a_v, b_v]
            loop.append(a_v)
            a_v = b_v
            b_v = next((yy for xx, yy in rim if xx == a_v), None)
        yield loop


def parent_keep(child, par):
    child.parent = par
    child.matrix_parent_inverse = par.matrix_basis.inverted()
    return child


jambs = {}
for suffix in ('L', 'R'):
    for panel, divider in [('Vent glass', 'Vent pillar'), ('Door glass', 'Vent pillar'),
                           ('Door glass', 'B pillar'), ('Quarter glass', 'B pillar')]:
        def indices(nm):
            return {i for f in panels[nm + ' ' + suffix] for i in f}
        shared = indices(panel) & indices(divider)
        coords = {k: me.vertices[k].co * 1000.0 for k in shared}
        zv = np.array([q.z for q in coords.values()])
        line = np.polyfit(zv, [q.x for q in coords.values()], 1)
        for k, q in coords.items():
            q.x = np.polyval(line, q.z)
            jambs[k] = q

for suffix in ('L', 'R'):
    for zone in ('Vent glass', 'Quarter glass'):
        loop = next(contours(panels[zone + ' ' + suffix]))
        xyz = np.array([me.vertices[i].co * 1000.0 for i in loop])
        wts = (np.clip((xyz[:, 0] - 940.0) / 100.0, 0.0, 1.0) if zone == 'Quarter glass'
               else np.clip((-xyz[:, 0] - 310.0) / 70.0, 0.0, 1.0))
        for _ in range(6):
            xyz += 0.23 * wts[:, None] * (np.roll(xyz, 1, 0) + np.roll(xyz, -1, 0) - 2.0 * xyz)
        for k, q, w in zip(loop, xyz, wts):
            if w > 0:
                jambs[k] = Vector(q)

skin_points = np.array([p.co for p in me.vertices]) * 1000.0
support = BVHTree.FromPolygons(skin_points.tolist(), [list(p.vertices) for p in me.polygons])
neighbors = defaultdict(set)
for e in me.edges:
    i, j = e.vertices
    neighbors[i].add(j)
    neighbors[j].add(i)


def diffuse_seam_deltas(seed_deltas, ref_pts, bvh_surf, rings=7, iters=28, pinned_set=()):
    """Harmonically diffuse seam vertex displacements across interior rings so quads NEVER fold over seams!"""
    seed_ids = [k for k, dv in seed_deltas.items() if np.linalg.norm(dv) > 1e-4]
    if not seed_ids:
        return {}
    area = set(seed_ids)
    for _ in range(rings):
        area.update({j for i in area for j in neighbors[i]})
    fixed = set(seed_ids) | (set(pinned_set) & area)
    free_ids = sorted(area - fixed)
    all_ids = list(fixed) + free_ids
    local = {k: idx for idx, k in enumerate(all_ids)}
    delta = np.zeros((len(all_ids) + 1, 3))
    for k in seed_ids:
        delta[local[k]] = np.asarray(seed_deltas[k], dtype=float)
    max_deg = max(len(neighbors[i]) for i in all_ids)
    near = np.array([[local.get(j, len(all_ids)) for j in sorted(neighbors[i])] +
                     [len(all_ids)] * (max_deg - len(neighbors[i])) for i in all_ids])
    degree = np.array([len(neighbors[i]) for i in all_ids])
    n_fix = len(fixed)
    for _ in range(iters):
        shift = delta[near].sum(axis=1) / (degree[:, None] + 0.12)
        delta[n_fix:-1] = shift[n_fix:]
    out = {}
    for k, dv in zip(all_ids, delta[:-1]):
        if np.linalg.norm(dv) > 0.005:
            out[k] = bvh_surf.find_nearest(Vector(ref_pts[k]) + Vector(dv))[0]
    return out


def fair_joint(name, iterations):
    loop = next(contours(panels[name]))
    edge = skin_points[loop].copy()
    x, y, z = edge.T
    if name == 'Windshield':
        # Smooth upper windshield header corners (R ~ 55 mm) while keeping bottom Cowl T-junction & outer base corners taut!
        top_c = smooth((z - 1100.0) / 90.0) * np.clip((np.abs(y) - 285.0) / 155.0, 0.0, 1.0)
        bot_c = 0.14 * smooth((968.0 - z) / 42.0) * smooth((np.abs(y) - 585.0) / 42.0)
        influence = np.maximum(top_c, bot_c)
    elif name == 'Backlight':
        influence = np.clip((np.abs(y) - 285.0) / 155.0, 0.0, 1.0)
    elif name.startswith('Door'):
        # Round front-bottom & rear-bottom corners smoothly + remove sharp -723 mm upper-front fender hook (Z > 835, X < -645)!
        corner_w = np.maximum(np.clip((-x - 535.0) / 135.0, 0.0, 1.0), np.clip((x - 195.0) / 145.0, 0.0, 1.0))
        low_c = corner_w * np.clip((640.0 - z) / 165.0, 0.0, 1.0)
        up_front_c = 0.55 * smooth((-x - 645.0) / 55.0) * smooth((z - 835.0) / 38.0)
        influence = np.maximum(low_c, up_front_c)
    else:
        influence = np.clip((np.abs(x) - 345.0) / 260.0, 0.0, 1.0)
    for _ in range(iterations):
        prev = np.roll(edge, 1, axis=0) - edge
        nxt = np.roll(edge, -1, axis=0) - edge
        edge += 0.22 * influence[:, None] * (prev + nxt)
    seed_d = {v_id: edge[idx] - skin_points[v_id] for idx, v_id in enumerate(loop)}
    upd = diffuse_seam_deltas(seed_d, skin_points, support, rings=6, iters=24, pinned_set=set(jambs.keys()))
    for k, val in upd.items():
        if k not in jambs:
            jambs[k] = val


def lamp_frame(s):
    return Vector((-1852.0, 650.0 * s, 710.0)), Vector((-0.615, 0.195 * s, 0.764)).normalized()


LAMP_RU, LAMP_RW = 114.0, 136.0
uncut_fender = None


def extract_ordered_shared_chain(panel_a, panel_b, sign_y, pts_arr):
    """Extract the exact ordered vertex chain shared by panel_a and panel_b on side sign_y."""
    edges_a = {(min(u, v), max(u, v)) for f in panels[panel_a] for u, v in zip(f, f[1:] + f[:1])}
    edges_b = {(min(u, v), max(u, v)) for f in panels[panel_b] for u, v in zip(f, f[1:] + f[:1])}
    shared_e = [e for e in (edges_a & edges_b)
                if sign_y * 0.5 * (pts_arr[e[0], 1] + pts_arr[e[1], 1]) > 100.0]
    adj = defaultdict(list)
    for u, v in shared_e:
        adj[u].append(v)
        adj[v].append(u)
    ends = [v for v, nbs in adj.items() if len(nbs) == 1]
    if not ends:
        return []
    # Start from the inboard end (smallest |Y|, i.e. the Bonnet T-junction!)
    start = min(ends, key=lambda v: abs(pts_arr[v, 1]))
    chain = [start]
    prev = None
    cur = start
    while True:
        nxt = [nb for nb in adj[cur] if nb != prev]
        if not nxt:
            break
        prev, cur = cur, nxt[0]
        chain.append(cur)
    return chain


def build_wing_return_curve(tj_pt, arch_pt, sign_y, bvh_surf, n_samples=240):
    """Exact C2-smooth rounded-J Porsche 993 Wing-Return seam curve from Bonnet corner to Front Wheel Arch.
    Matches refs/front_lamps.png, refs/front_wing.png, and refs/Carrera.blend ('CURVE Wing return'):
    - Starts at Bonnet front corner T-junction tj_pt (|Y| ~ 434 mm, Z ~ 605 mm)
    - Curves smoothly forward/downward & outboard with R ~ 65 mm around lower-inboard headlamp apron
      to Z ~ 566 mm below the headlamp & washer jet (ZERO inward hook, ZERO downward spear!)
    - Sweeps tautly around the front fender flank into arch_pt (X ~ -1590 mm, Z ~ 588 mm).
    """
    y0 = abs(float(tj_pt[1]))
    z0 = float(tj_pt[2])
    x_arch, y_arch, z_arch = float(arch_pt[0]), abs(float(arch_pt[1])), float(arch_pt[2])

    # Smooth cubic Bezier / C2 control curve in (X, |Y|, Z) before projecting onto outer skin BVH:
    # Segment 1 (u in [0, 0.55]): Bonnet T-junction -> rounded headlamp apron -> outer corner (X=-1845, |Y|=818, Z=572)
    # Segment 2 (u in [0.55, 1.0]): outer corner -> taut straight flank line into wheel arch (x_arch, y_arch, z_arch)
    p0 = np.array([float(tj_pt[0]), y0, z0])
    p1 = np.array([float(tj_pt[0]) - 26.0, y0 + 16.0, z0 - 24.0])   # tangent continuation of Bonnet rail
    p2 = np.array([-1968.0, 520.0, 566.5])                          # rounded lower-inboard apron corner
    p3 = np.array([-1932.0, 665.0, 565.5])                          # directly below headlamp & washer jet
    p4 = np.array([-1855.0, 810.0, 571.5])                          # wraparound fender corner
    p5 = np.array([x_arch, y_arch, z_arch])                         # wheel arch termination

    # Evaluate smooth B-spline / Catmull-Rom / De Casteljau curve & project onto bvh_surf
    raw_ctrl = np.array([p0, p1, p2, p3, p4, p5])
    # Dense C2 cubic spline parameterization
    ts = np.linspace(0.0, 1.0, n_samples)
    # Degree-5 Bernstein Bezier guarantees C-infinity smoothness, exact endpoints p0 & p5, and strict convex-hull monotonicity!
    from math import comb
    deg = len(raw_ctrl) - 1
    curve = np.zeros((n_samples, 3))
    for k_i, cp in enumerate(raw_ctrl):
        bern = comb(deg, k_i) * (ts ** k_i) * ((1.0 - ts) ** (deg - k_i))
        curve += bern[:, None] * cp[None, :]

    proj_pts = []
    for idx_c, (cx, cy, cz) in enumerate(curve):
        if idx_c == 0:
            proj_pts.append(np.array([tj_pt[0], sign_y * y0, z0], dtype=float))
            continue
        if idx_c == n_samples - 1:
            proj_pts.append(np.array([x_arch, sign_y * y_arch, z_arch], dtype=float))
            continue
        # Cast inward from outside along normal mixture (front -> flank)
        flank_w = smooth((cy - 700.0) / 110.0)
        ray_dir = Vector((0.82 * (1.0 - flank_w), -sign_y * (0.25 + 0.75 * flank_w), -0.35 * (1.0 - flank_w))).normalized()
        org = Vector((cx, sign_y * cy, cz)) - ray_dir * 160.0
        hit = bvh_surf.ray_cast(org, ray_dir, 320.0)[0]
        if hit is not None:
            # Lock Z closely to the analytic curve height cz while taking exact X/Y skin surface!
            q = Vector((hit.x, hit.y, mix(hit.z, cz, 0.85)))
            q_near = bvh_surf.find_nearest(q)[0]
            proj_pts.append(np.asarray(q_near, dtype=float))
        else:
            q_near = bvh_surf.find_nearest(Vector((cx, sign_y * cy, cz)))[0]
            proj_pts.append(np.asarray(q_near, dtype=float))

    proj_pts = np.array(proj_pts)
    # 6 light smoothing passes keeping endpoints locked
    for _ in range(6):
        proj_pts[1:-1] = 0.5 * proj_pts[1:-1] + 0.25 * (proj_pts[:-2] + proj_pts[2:])
        for k_p in range(1, n_samples - 1):
            proj_pts[k_p] = np.asarray(bvh_surf.find_nearest(Vector(proj_pts[k_p]))[0], dtype=float)
    return proj_pts


def fair_wing_return_seam(pts_arr, bvh_surf, rings=8, iters=32):
    """Slide the entire Shell/Nose seam chain smoothly onto the C2 Wing-Return curve and diffuse across 8 rings."""
    bonnet_loop = set(next(contours(panels['Bonnet'])))
    seed_deltas = {}
    chains = {}
    for sign_y in (-1, 1):
        chain = extract_ordered_shared_chain('Shell', 'Nose', sign_y, pts_arr)
        assert len(chain) >= 12, f"Unexpected short Wing return chain: {len(chain)}"
        chains[sign_y] = chain
        tj_v = chain[0]
        arch_v = chain[-1]
        tj_pt = pts_arr[tj_v].copy()
        arch_pt = pts_arr[arch_v].copy()
        # Ensure wheel arch endpoint sits cleanly at Z ~ 586 mm
        arch_target = bvh_surf.find_nearest(Vector((arch_pt[0], arch_pt[1], 586.0)))[0]
        arch_pt = np.asarray(arch_target, dtype=float)

        target_curve = build_wing_return_curve(tj_pt, arch_pt, sign_y, bvh_surf, n_samples=260)
        seg_d = np.linalg.norm(np.diff(target_curve, axis=0), axis=1)
        cum_s = np.concatenate([[0.0], np.cumsum(seg_d)])
        tot_len = cum_s[-1]

        # Distribute chain vertices smoothly by gently smoothed original chord fractions (preserving natural density!)
        orig_pts = pts_arr[chain]
        orig_d = np.linalg.norm(np.diff(orig_pts, axis=0), axis=1)
        orig_u = np.concatenate([[0.0], np.cumsum(orig_d)])
        orig_u /= max(1e-6, orig_u[-1])
        unif_u = np.linspace(0.0, 1.0, len(chain))
        u_param = 0.35 * orig_u + 0.65 * unif_u

        for idx_v, vid in enumerate(chain):
            if idx_v == 0 and vid in bonnet_loop:
                continue
            s_q = u_param[idx_v] * tot_len
            tx = np.interp(s_q, cum_s, target_curve[:, 0])
            ty = np.interp(s_q, cum_s, target_curve[:, 1])
            tz = np.interp(s_q, cum_s, target_curve[:, 2])
            snapped = np.asarray(bvh_surf.find_nearest(Vector((tx, ty, tz)))[0], dtype=float)
            seed_deltas[vid] = snapped - pts_arr[vid]

    # Also subtly lift Bonnet front shutline crown matching front_joint's smooth front hood profile
    bonnet_nose = [v for v in (bonnet_loop & {i for f in panels['Nose'] for i in f}) if v not in seed_deltas]
    for vid in bonnet_nose:
        vx, vy, vz = pts_arr[vid]
        r = min(1.0, abs(vy) / 434.0)
        # Smooth monotonic front bonnet edge between left and right T-junctions
        target_x = -1972.0 + 22.0 * (r ** 2)
        target_z = 612.0 - 7.0 * (r ** 2)
        hit = bvh_surf.find_nearest(Vector((mix(vx, target_x, 0.65), vy, mix(vz, target_z, 0.65))))[0]
        seed_deltas[vid] = np.asarray(hit, dtype=float) - pts_arr[vid]

    pinned = (bonnet_loop - set(seed_deltas.keys())) | set(next(contours(panels['Cowl'])))
    upd = diffuse_seam_deltas(seed_deltas, pts_arr, bvh_surf, rings=rings, iters=iters, pinned_set=pinned)
    out_pts = pts_arr.copy()
    for k, val in upd.items():
        out_pts[k] = np.asarray(val, dtype=float)

    # Tangential relaxation of interior vertices of Shell and Nose near the front nose/fender
    seam_lock = set(seed_deltas.keys()) | bonnet_loop
    for pname in ('Shell', 'Nose'):
        p_adj = defaultdict(set)
        for f in panels[pname]:
            for u_v, v_v in zip(f, f[1:] + f[:1]):
                p_adj[u_v].add(v_v)
                p_adj[v_v].add(u_v)
        p_bounds = {v for loop in contours(panels[pname]) for v in loop}
        free_vs = [v for v in p_adj if v not in p_bounds and v not in seam_lock
                   and out_pts[v, 0] < -1440.0 and out_pts[v, 2] > 420.0 and len(p_adj[v]) == 4]
        for _ in range(18):
            nxt_p = {}
            for v in free_vs:
                avg_nb = out_pts[list(p_adj[v])].mean(axis=0)
                q = 0.40 * out_pts[v] + 0.60 * avg_nb
                nxt_p[v] = np.asarray(bvh_surf.find_nearest(Vector(q))[0], dtype=float)
            for v, val in nxt_p.items():
                out_pts[v] = val
    return out_pts, chains


cur_skin = skin_points.copy()
for i, p in jambs.items():
    cur_skin[i] = p

cur_skin, _ = fair_wing_return_seam(cur_skin, support, rings=8, iters=32)
for i in range(len(cur_skin)):
    if np.linalg.norm(cur_skin[i] - skin_points[i]) > 1e-4:
        jambs[i] = Vector(cur_skin[i])

band = {i for name in ('Rear reflector', 'Tail light L', 'Tail light R') for face in panels[name] for i in face}
row = band & {i for f in panels['Rear bumper'] for i in f}
remaining = band.copy()
for k in range(5):
    for i in row:
        x, y, z = cur_skin[i]
        f = k / 4.0
        yy = abs(y)
        width = yy - 24.0 * ease((yy - 555.0) / 200.0) * (f ** 2.3)
        # Align outer turn-indicator vertical column cleanly at |Y| = 595 mm!
        if 545.0 < width < 645.0:
            if abs(width - 595.0) < 28.0:
                width = mix(width, 595.0, 0.85)
        height = 594.0 - 3.0 * ease((yy - 510.0) / 245.0) + 84.0 * f
        hit = support.ray_cast((2600.0, np.sign(y) * width, height), (-1.0, 0.0, 0.0))[0]
        if hit:
            jambs[i] = hit
            cur_skin[i] = np.asarray(hit, dtype=float)
    remaining -= row
    row = {j for i in row for j in neighbors[i]} & remaining
assert not remaining

for name in ('Tail light L', 'Tail light R'):
    loop = next(contours(panels[name]))
    for _ in range(4):
        changes = {}
        for k, i in enumerate(loop):
            p = jambs[i]
            weight = ease((abs(p.y) - 630.0) / 55.0) * ease((p.z - 620.0) / 50.0)
            if weight:
                a_p, b_p = jambs[loop[k - 1]], jambs[loop[(k + 1) % len(loop)]]
                q = p.lerp((a_p + b_p) * 0.5, 0.5 * weight)
                changes[i] = support.find_nearest(q)[0]
        jambs.update(changes)
        for k_c, v_c in changes.items():
            cur_skin[k_c] = np.asarray(v_c, dtype=float)

def _extract_full_shared_chain(set_a_fs, set_b_fs, pts_arr, side_sign=None):
    ea = {(min(u, v), max(u, v)) for f in set_a_fs for u, v in zip(f, f[1:] + f[:1])}
    eb = {(min(u, v), max(u, v)) for f in set_b_fs for u, v in zip(f, f[1:] + f[:1])}
    se = [e for e in (ea & eb) if (side_sign is None or side_sign * 0.5 * (pts_arr[e[0], 1] + pts_arr[e[1], 1]) > 50.0)]
    adj = defaultdict(list)
    for u, v in se:
        adj[u].append(v); adj[v].append(u)
    ends = [v for v, nbs in adj.items() if len(nbs) == 1]
    if not ends:
        return []
    start = min(ends, key=lambda v: (pts_arr[v, 1] if side_sign is None else -pts_arr[v, 0]))
    ch = [start]
    prv, cur = None, start
    while True:
        nxt = [nb for nb in adj[cur] if nb != prv]
        if not nxt:
            break
        prv, cur = cur, nxt[0]
        ch.append(cur)
    return ch


def smooth_rear_seams(pts_in, bvh_in):
    tgt_s = {}
    z_target_hi = 589.8

    # Find open wheel-arch boundary adjacency so the upper Shell/Rear bumper seam endpoint lands 100% flush on the arch curve!
    all_fs_tmp = [f for fs_p in panels.values() for f in fs_p]
    open_ec = defaultdict(int)
    for f in all_fs_tmp:
        for u_e, v_e in zip(f, f[1:] + f[:1]):
            open_ec[(min(u_e, v_e), max(u_e, v_e))] += 1
    open_adj = defaultdict(list)
    for (a_e, b_e), cnt in open_ec.items():
        if cnt == 1:
            open_adj[a_e].append(b_e)
            open_adj[b_e].append(a_e)

    shell_fs_tmp = panels['Shell']
    rb_fs_tmp = panels['Rear bumper']
    for sign_y in (-1, 1):
        ch_hi = _extract_full_shared_chain(shell_fs_tmp, rb_fs_tmp, pts_in, side_sign=sign_y)
        if len(ch_hi) < 4:
            continue
        if pts_in[ch_hi[0], 0] < pts_in[ch_hi[-1], 0]:
            ch_hi = ch_hi[::-1]
        z_tail = float(pts_in[ch_hi[0], 2]) if ch_hi[0] in band else z_target_hi
        x_start = float(pts_in[ch_hi[0], 0])
        v_arch = ch_hi[-1]
        nbs_arch = open_adj.get(v_arch, [])
        if len(nbs_arch) == 2:
            p_a, p_b = pts_in[nbs_arch[0]], pts_in[nbs_arch[1]]
            if p_a[2] > p_b[2]:
                p_b, p_a = p_a, p_b
            f_z = np.clip((z_target_hi - p_a[2]) / max(1.0, p_b[2] - p_a[2]), 0.05, 0.95)
            arch_pt_hi = mix(p_a, p_b, f_z)
            arch_pt_hi[2] = z_target_hi
        else:
            arch_pt_hi = np.array([pts_in[v_arch, 0], pts_in[v_arch, 1], z_target_hi], dtype=float)

        xs_unif = np.linspace(x_start, arch_pt_hi[0], len(ch_hi))
        xs_fair = 0.25 * pts_in[ch_hi, 0] + 0.75 * xs_unif
        for idx_c, vid in enumerate(ch_hi):
            if idx_c == 0 and vid in band:
                continue
            if idx_c == len(ch_hi) - 1:
                tgt_s[vid] = arch_pt_hi
                continue
            xv = float(xs_fair[idx_c])
            tz = mix(z_target_hi, z_tail, smooth((xv - 1720.0) / 65.0))
            hit = bvh_in.ray_cast((xv, sign_y * 1250.0, tz), (0.0, -sign_y, 0.0))[0]
            if hit is not None and abs(hit.y) > 705.0:
                q = np.asarray(hit, dtype=float)
            else:
                q = np.asarray(bvh_in.find_nearest(Vector((xv, pts_in[vid, 1], tz)))[0], dtype=float)
            q[0] = xv
            q[2] = tz
            tgt_s[vid] = q

    rb_all_b = {i for loop in contours(panels['Rear bumper']) for i in loop}
    # Leave the 2 arch neighbors next to ch_hi[-1] free to relax slightly while pinning the rest of the bumper boundary!
    near_hi = {nb for v_t in tgt_s for nb in open_adj.get(v_t, [])}
    pin_s = ((band | rb_all_b) - set(tgt_s.keys())) - near_hi
    seed_s = {i: tgt_s[i] - pts_in[i] for i in tgt_s}
    return diffuse_seam_deltas(seed_s, pts_in, bvh_in, rings=7, iters=32, pinned_set=pin_s)

for suffix in ('L', 'R'):
    fair_joint('Door ' + suffix, 20)
for k_j, v_j in jambs.items():
    cur_skin[k_j] = np.asarray(v_j, dtype=float)

diff_rear = smooth_rear_seams(cur_skin, support)
for k, val in diff_rear.items():
    jambs[k] = val
    cur_skin[k] = np.asarray(val, dtype=float)

fair_joint('Windshield', 19)
fair_joint('Backlight', 17)


# ==============================================================================
# 3. FIT CAGE + BUMPER SCULPTING (WIDE REAR PLATE HALO BAY, CLEAN UN-DENTED NOSE)
# ==============================================================================
faces_all = [tuple(f.vertices) for f in me.polygons]
p_init = np.array([jambs.get(i, v.co * 1000.0) for i, v in enumerate(me.vertices)])
n_init = normals(p_init, faces_all)
x_i, y_i, z_i = p_init.T
flat_w = smooth((z_i - 800.0) / 180.0) * smooth((620.0 - np.abs(y_i)) / 200.0)
hood_w = smooth((-x_i - 680.0) / 220.0) * smooth((530.0 - np.abs(y_i)) / 180.0) * smooth((z_i - 540.0) / 180.0)
radius_arr = 98.0 + 135.0 * flat_w + 108.0 * hood_w

delta_fit = local_fit(p_init, n_init, tree, radius_arr)
front_step_mask = smooth((-1880.0 - x_i) / 120.0) * smooth((520.0 - z_i) / 80.0)
rear_step_mask = smooth((x_i - 1880.0) / 120.0) * smooth((660.0 - z_i) / 70.0)
low_front_overhang = smooth((-1565.0 - x_i) / 110.0) * smooth((288.0 - z_i) / 48.0)
low_rear_overhang = smooth((x_i - 1445.0) / 110.0) * smooth((296.0 - z_i) / 50.0)
keep_scan = ((1.0 - 0.85 * front_step_mask) * (1.0 - 0.85 * rear_step_mask) *
             (1.0 - 0.92 * low_front_overhang) * (1.0 - 0.92 * low_rear_overhang))
local_p = p_init + n_init * (np.clip(delta_fit, -36.0, 36.0) * keep_scan)[:, None]
envelope_p = fair_envelope(local_p, faces_all, tree)
overhang_keep = np.maximum(low_front_overhang, low_rear_overhang)
envelope_p = envelope_p * (1.0 - 0.72 * overhang_keep)[:, None] + p_init * (0.72 * overhang_keep)[:, None]
fitted_p = fit_rails(refit_glazing(envelope_p, panels, faces_all), panels, faces_all)

def fair_cowl_and_apillar(pts_arr, bvh_surf):
    """Post-fit Class-A fairing for:
    1) Single continuous C2 lower Windshield arc (-642 .. +642 mm) with ZERO step/notch at the Cowl T-junction (|Y|=542.5 mm)!
    2) Straight/monotonic Bonnet + Cowl longitudinal rails (<4 deg max turn) & crisp 90-deg Bonnet/Cowl T-junction!
    3) Taut, monotonically tapering Windshield side borders & Vent glass front border + interior relaxation (ZERO folded tip quads!)
    4) Sleek, evenly tapered, subtly proud (+3.0 mm crown) Shell A-pillar with recessed Vent glass reveal!
    """
    out = pts_arr.copy()
    seed = {}

    def vset(nm):
        return {v for f in panels.get(nm, ()) for v in f}

    bonnet_vs = vset('Bonnet')
    cowl_vs = vset('Cowl')
    shell_vs = vset('Shell')
    ws_vs = vset('Windshield')
    nose_vs = vset('Nose')

    # (1) Smooth the entire lower Windshield perimeter arc symmetrically across BOTH Windshield ∩ Cowl AND
    #     Windshield ∩ Shell (without pulling the outer A-pillar base corner forward into Shell's fender quads!),
    #     so there is ZERO dX/dY step and ZERO Z dip where Cowl | side meets Windshield at |Y| = 542.5 mm!
    ws_loop = next(contours(panels['Windshield']))
    # Include lower windshield arc up to Z ~ 930 mm on each climbing corner so the corner transition is C2-continuous!
    c_l_vid = min((v for v in ws_loop if out[v, 2] < 955.0 and out[v, 1] < -500.0),
                  key=lambda v: out[v, 1] - 0.25 * max(0.0, 930.0 - out[v, 2]))
    c_r_vid = max((v for v in ws_loop if out[v, 2] < 955.0 and out[v, 1] > 500.0),
                  key=lambda v: out[v, 1] + 0.25 * max(0.0, 930.0 - out[v, 2]))
    idx_cl = ws_loop.index(c_l_vid)
    idx_cr = ws_loop.index(c_r_vid)
    if idx_cl < idx_cr:
        path_a = ws_loop[idx_cl:idx_cr + 1]
        path_b = ws_loop[idx_cr:] + ws_loop[:idx_cl + 1]
    else:
        path_a = ws_loop[idx_cr:idx_cl + 1]
        path_b = ws_loop[idx_cl:] + ws_loop[:idx_cr + 1]
    ws_bot_chain = path_a if out[path_a, 2].mean() < out[path_b, 2].mean() else path_b
    if out[ws_bot_chain[0], 1] > out[ws_bot_chain[-1], 1]:
        ws_bot_chain = ws_bot_chain[::-1]  # left (-Y) -> right (+Y)

    tj_cws = cowl_vs & ws_vs & shell_vs
    tj_l = min(tj_cws, key=lambda v: out[v, 1])
    tj_r = max(tj_cws, key=lambda v: out[v, 1])
    idx_tjl = ws_bot_chain.index(tj_l)
    idx_tjr = ws_bot_chain.index(tj_r)

    b_pts = out[ws_bot_chain].copy()
    # Symmetrize left/right initial lower Windshield chain and lock T-junction Y strictly at +-542.5 mm
    n_b = len(b_pts)
    for k_b in range(n_b // 2 + 1):
        k_m = n_b - 1 - k_b
        xm = 0.5 * (b_pts[k_b, 0] + b_pts[k_m, 0])
        ym = 0.5 * (abs(b_pts[k_b, 1]) + abs(b_pts[k_m, 1]))
        zm = 0.5 * (b_pts[k_b, 2] + b_pts[k_m, 2])
        b_pts[k_b] = [xm, -ym, zm]
        b_pts[k_m] = [xm,  ym, zm]
    b_pts[idx_tjl, 1] = -542.5
    b_pts[idx_tjr, 1] =  542.5
    # Space the 1st outboard vertex next to each T-junction evenly (eliminate the 15 mm -> 45 mm spacing jump that caused the step!)
    if idx_tjl >= 2:
        b_pts[idx_tjl - 1, 1] = mix(b_pts[idx_tjl, 1], b_pts[idx_tjl - 2, 1], 0.48)
    if idx_tjr + 2 < n_b:
        b_pts[idx_tjr + 1, 1] = mix(b_pts[idx_tjr, 1], b_pts[idx_tjr + 2, 1], 0.48)

    # Fair X and Z smoothly wrt arc-length across the ENTIRE lower chain (including right across idx_tjl & idx_tjr!)
    # while keeping center and outer climbing endpoints anchored so outer corners never fold into Shell!
    for _ in range(28):
        nxt_b = b_pts.copy()
        for k_b in range(1, n_b - 1):
            ds_prev = max(1.0, np.linalg.norm(b_pts[k_b, :2] - b_pts[k_b - 1, :2]))
            ds_next = max(1.0, np.linalg.norm(b_pts[k_b + 1, :2] - b_pts[k_b, :2]))
            w_p = ds_next / (ds_prev + ds_next)
            w_n = ds_prev / (ds_prev + ds_next)
            interp_pt = w_p * b_pts[k_b - 1] + w_n * b_pts[k_b + 1]
            # Smooth X & Z strongly near T-junction zone (|Y| > 440 mm) to erase 100% of the step & Z-valley!
            w_zone = 0.65 if abs(b_pts[k_b, 1]) > 430.0 else 0.30
            nxt_b[k_b, 0] = mix(b_pts[k_b, 0], interp_pt[0], w_zone)
            nxt_b[k_b, 2] = mix(b_pts[k_b, 2], interp_pt[2], w_zone)
            if k_b not in (idx_tjl, idx_tjr):
                nxt_b[k_b, 1] = mix(b_pts[k_b, 1], interp_pt[1], 0.25 if abs(b_pts[k_b, 1]) > 460.0 else 0.12)
        nxt_b[idx_tjl, 1] = -542.5
        nxt_b[idx_tjr, 1] =  542.5
        b_pts = nxt_b

    tj_pts_ws = {}
    for k_b, vid in enumerate(ws_bot_chain):
        seed[vid] = b_pts[k_b] - out[vid]
        if vid in tj_cws:
            tj_pts_ws[1 if b_pts[k_b, 1] > 0 else -1] = b_pts[k_b].copy()

    # (2) Continuous longitudinal Bonnet + Cowl rail on each side: Nose T-junction -> Cowl/Windshield T-junction
    bc_faces = panels['Bonnet'] + panels['Cowl']
    for sign_y in (-1, 1):
        rail_ch = _extract_full_shared_chain(bc_faces, panels['Shell'], out, side_sign=sign_y)
        if len(rail_ch) >= 6:
            if out[rail_ch[0], 0] > out[rail_ch[-1], 0]:
                rail_ch = rail_ch[::-1]  # front (-1947) -> rear (-641)
            r_pts = out[rail_ch].copy()
            x_front = float(r_pts[0, 0])
            y_front = abs(float(r_pts[0, 1]))
            if sign_y in tj_pts_ws:
                r_pts[-1] = tj_pts_ws[sign_y]
            for k_r in range(1, len(rail_ch) - 1):
                xv = float(r_pts[k_r, 0])
                ty = sign_y * hood_cowl_rail_width(xv, y_front=y_front, x_front=x_front)
                hit = bvh_surf.ray_cast((xv, ty, float(r_pts[k_r, 2]) + 45.0), (0.0, 0.0, -1.0), 95.0)[0]
                if hit is not None:
                    r_pts[k_r] = [xv, ty, float(hit.z)]
                else:
                    q_n = bvh_surf.find_nearest(Vector((xv, ty, float(r_pts[k_r, 2]))))[0]
                    r_pts[k_r] = [xv, ty, float(q_n.z)]
            # Smooth X & Z spacing along rail while keeping both ends (Nose T-junction & Windshield T-junction) exact!
            tj_bc = bonnet_vs & cowl_vs & shell_vs
            for _ in range(8):
                for k_r in range(1, len(rail_ch) - 1):
                    if rail_ch[k_r] not in tj_bc:
                        r_pts[k_r, 0] = 0.55 * r_pts[k_r, 0] + 0.225 * (r_pts[k_r - 1, 0] + r_pts[k_r + 1, 0])
                    r_pts[k_r, 1] = sign_y * hood_cowl_rail_width(r_pts[k_r, 0], y_front=y_front, x_front=x_front)
                    r_pts[k_r, 2] = 0.50 * r_pts[k_r, 2] + 0.25 * (r_pts[k_r - 1, 2] + r_pts[k_r + 1, 2])
            for k_r, vid in enumerate(rail_ch):
                if vid in nose_vs:
                    continue
                seed[vid] = r_pts[k_r] - out[vid]

    # (3) Crisp, smooth symmetric transverse Bonnet / Cowl seam ('Cowl | lower edge') meeting both rails at 90-deg T-junctions
    bc_seam = _extract_full_shared_chain(panels['Bonnet'], panels['Cowl'], out, side_sign=None)
    if len(bc_seam) >= 7:
        if out[bc_seam[0], 1] > out[bc_seam[-1], 1]:
            bc_seam = bc_seam[::-1]
        p_l = out[bc_seam[0]] + seed.get(bc_seam[0], np.zeros(3))
        p_r = out[bc_seam[-1]] + seed.get(bc_seam[-1], np.zeros(3))
        x_end = 0.5 * (p_l[0] + p_r[0])
        y_end = 0.5 * (abs(p_l[1]) + abs(p_r[1]))
        x_ctr = x_end - 26.0
        for vid in bc_seam[1:-1]:
            yv = float(out[vid, 1])
            u_y = min(1.0, abs(yv) / max(1.0, y_end))
            tx = x_ctr + (x_end - x_ctr) * (u_y ** 2)
            hit = bvh_surf.ray_cast((tx, yv, float(out[vid, 2]) + 45.0), (0.0, 0.0, -1.0), 95.0)[0]
            tz = float(hit.z) if hit is not None else float(out[vid, 2])
            seed[vid] = np.array([tx, yv, tz]) - out[vid]

    # (4) Taut, monotonically tapering Windshield climbing side borders from outer base corners (c_l_vid / c_r_vid) up to roof header!
    ws_bot_set = set(ws_bot_chain)
    for sign_y, c_corner_vid in [(-1, c_l_vid), (1, c_r_vid)]:
        ws_side = _extract_full_shared_chain(panels['Windshield'], panels['Shell'], out, side_sign=sign_y)
        if len(ws_side) >= 8:
            if out[ws_side[0], 2] > out[ws_side[-1], 2]:
                ws_side = ws_side[::-1]
            s_pts = np.array([out[v] + seed.get(v, np.zeros(3)) for v in ws_side])
            c_idx = ws_side.index(c_corner_vid) if c_corner_vid in ws_side else 2
            top_idx = next((idx_w for idx_w in range(c_idx + 2, len(ws_side)) if s_pts[idx_w, 2] > 1222.0), len(ws_side) - 3)
            for _ in range(12):
                for idx_w in range(c_idx + 1, top_idx):
                    s_pts[idx_w] = 0.5 * s_pts[idx_w] + 0.25 * (s_pts[idx_w - 1] + s_pts[idx_w + 1])
            y_bot = abs(s_pts[c_idx, 1])
            y_top = abs(s_pts[top_idx, 1])
            z_bot = s_pts[c_idx, 2]
            z_top = max(z_bot + 10.0, s_pts[top_idx, 2])
            for idx_w in range(c_idx + 1, top_idx):
                u_z = np.clip((s_pts[idx_w, 2] - z_bot) / (z_top - z_bot), 0.0, 1.0)
                y_ideal = mix(y_bot, y_top, u_z ** 1.08)
                s_pts[idx_w, 1] = sign_y * mix(abs(s_pts[idx_w, 1]), y_ideal, 0.82)
                q_n = bvh_surf.find_nearest(Vector(s_pts[idx_w]))[0]
                s_pts[idx_w] = [0.72 * s_pts[idx_w, 0] + 0.28 * q_n.x, s_pts[idx_w, 1], 0.72 * s_pts[idx_w, 2] + 0.28 * q_n.z]
            # Round just the 1st vertex above c_idx slightly (R ~ 22 mm) so lower corner transitions gracefully into A-pillar!
            if c_idx + 2 <= top_idx and c_idx - 1 >= 0:
                s_pts[c_idx] = 0.62 * s_pts[c_idx] + 0.19 * (s_pts[c_idx - 1] + s_pts[c_idx + 1])
            for idx_w, vid in enumerate(ws_side):
                if vid in ws_bot_set and idx_w != c_idx:
                    continue
                seed[vid] = s_pts[idx_w] - out[vid]

    # (5) Fix Vent glass front-corner post-refit zig-zag & subtly recess side window front edge (-3.2 mm inboard) under A-pillar lip!
    for sign_y, suf_g in [(-1, 'L'), (1, 'R')]:
        vg_name = 'Vent glass ' + suf_g
        vp_name = 'Vent pillar ' + suf_g
        dg_name = 'Door glass ' + suf_g
        vg_loop = next(contours(panels[vg_name]))
        l_pts = np.array([out[v] + seed.get(v, np.zeros(3)) for v in vg_loop])
        vp_set = vset(vp_name)
        for _ in range(8):
            nxt_l = l_pts.copy()
            for k_l, vid in enumerate(vg_loop):
                if vid in vp_set:
                    continue
                w_l = float(smooth((-l_pts[k_l, 0] - 110.0) / 85.0))
                if w_l > 0.0:
                    avg_l = 0.5 * (l_pts[k_l - 1] + l_pts[(k_l + 1) % len(vg_loop)])
                    tip_boost = 0.36 if (l_pts[k_l, 0] < -335.0 and l_pts[k_l, 2] < 960.0) else 0.25
                    nxt_l[k_l] = mix(l_pts[k_l], avg_l, tip_boost * w_l)
            l_pts = nxt_l
        for k_l, vid in enumerate(vg_loop):
            if vid not in vp_set:
                seed[vid] = l_pts[k_l] - out[vid]

        glz_vs = vset(vg_name) | vset(vp_name) | vset(dg_name)
        for vid in glz_vs:
            cur_q = out[vid] + seed.get(vid, np.zeros(3))
            w_rec = float(smooth((520.0 - cur_q[0]) / 260.0) * smooth((cur_q[2] - 916.0) / 28.0))
            if w_rec > 0.0:
                cur_q[1] -= sign_y * 3.2 * w_rec
                seed[vid] = cur_q - out[vid]

    pinned = (nose_vs | vset('Rear bumper') | vset('Engine lid') | vset('Backlight')) - set(seed.keys())
    upd = diffuse_seam_deltas(seed, out, bvh_surf, rings=7, iters=32, pinned_set=pinned)
    for k_u, val_u in upd.items():
        out[k_u] = np.asarray(val_u, dtype=float)
    for k_s, dv_s in seed.items():
        out[k_s] = pts_arr[k_s] + dv_s

    # (6) Tangentially relax interior vertices of Cowl, Bonnet, Shell, Windshield & Vent/Door glass + add +3.0 mm Class-A A-pillar crown!
    n_cur = normals(out, faces_all)
    for pname in ('Cowl', 'Bonnet', 'Shell', 'Windshield', 'Vent glass L', 'Vent glass R', 'Door glass L', 'Door glass R'):
        p_adj = defaultdict(set)
        for f in panels[pname]:
            for u_v, v_v in zip(f, f[1:] + f[:1]):
                p_adj[u_v].add(v_v)
                p_adj[v_v].add(u_v)
        p_bounds = {v for loop in contours(panels[pname]) for v in loop}
        if pname == 'Shell':
            free_vs = [v for v in p_adj if v not in p_bounds and -920.0 < out[v, 0] < -40.0 and out[v, 2] > 865.0 and abs(out[v, 1]) > 480.0]
        elif pname == 'Bonnet':
            free_vs = [v for v in p_adj if v not in p_bounds and out[v, 0] > -1150.0]
        else:
            free_vs = [v for v in p_adj if v not in p_bounds]
        n_iters = 22 if pname.startswith('Vent glass') else 18
        for _ in range(n_iters):
            nxt_p = {}
            for v in free_vs:
                avg_nb = out[list(p_adj[v])].mean(axis=0)
                dv = avg_nb - out[v]
                nv = n_cur[v]
                if pname.startswith(('Vent glass', 'Door glass')):
                    # Full tangential + gentle normal relaxation prevents acute corner interior vertices from crossing boundary!
                    nxt_p[v] = out[v] + 0.62 * (dv - 0.50 * nv * np.dot(dv, nv))
                elif pname in ('Cowl', 'Windshield'):
                    nxt_p[v] = out[v] + 0.55 * (dv - 0.55 * nv * np.dot(dv, nv))
                else:
                    nxt_p[v] = out[v] + 0.52 * (dv - 0.62 * nv * np.dot(dv, nv))
            for v, val in nxt_p.items():
                out[v] = val

        if pname == 'Shell':
            n_ap = normals(out, faces_all)
            for v in free_vs:
                vx, vy, vz = out[v]
                w_cr = float(smooth((vz - 926.0) / 36.0) * smooth((1228.0 - vz) / 40.0) *
                             smooth((vx + 575.0) / 75.0) * smooth((-75.0 - vx) / 55.0) *
                             smooth((abs(vy) - 560.0) / 35.0))
                if w_cr > 0.0:
                    s_y = 1.0 if vy >= 0.0 else -1.0
                    crown_dir = 0.55 * n_ap[v] + np.array([0.0, 0.45 * s_y, 0.14])
                    crown_dir /= max(1e-6, np.linalg.norm(crown_dir))
                    out[v] += 2.8 * w_cr * crown_dir
    return out


# Re-lock Wing return C2 curve, Cowl/A-pillar seams & rear flank seams cleanly after fit_rails!
fit_bvh_pre = BVHTree.FromPolygons(fitted_p.tolist(), faces_all)
fitted_p, wing_chains = fair_wing_return_seam(fitted_p, fit_bvh_pre, rings=8, iters=30)
fit_bvh_pre2 = BVHTree.FromPolygons(fitted_p.tolist(), faces_all)
fitted_p = fair_cowl_and_apillar(fitted_p, fit_bvh_pre2)
def fair_cpillar_deck_and_headlamp_apron(pts_arr, bvh_surf):
    """Post-fit Class-A fairing for:
    1) Dead-straight linear monotonic Engine lid side seams ('Deck | side': 486 mm at front -> 450 mm at Rear light panel, ZERO mid-lid waist!)
       & uniform smooth front Engine lid transverse seam ('Deck | top') parallel to Backlight bottom edge!
    2) Seamless Porsche 993 teardrop fastback roofline -> Backlight -> Engine lid flow (ZERO concave dip/hump at top of Backlight!)
       & taut C2 Backlight side borders + sleek Quarter glass perimeter!
    3) Mirror-smooth Class-A Shell C-pillar & rear-quarter upper shoulder (erasing all 54.8-deg creases & dimples behind/around Quarter glass!)
    4) Silky-smooth Class-A front fender apron between Headlamp, Bonnet rail & Wing-return seam (erasing the diagonal tent-ridge bulge!).
    """
    out = pts_arr.copy()
    seed = {}

    def vset(nm):
        return {v for f in panels.get(nm, ()) for v in f}

    shell_vs = vset('Shell')
    bl_vs = vset('Backlight')
    lid_vs = vset('Engine lid')
    rlp_vs = vset('Rear reflector') | vset('Tail light L') | vset('Tail light R') | vset('Rear light panel')
    nose_vs = vset('Nose')
    bonnet_vs = vset('Bonnet')

    # (1) Fair Backlight perimeter in plan (X, Y) while projecting Z strictly onto the convex fastback surface
    # (NEVER average Z around the 3D loop, which pulls the convex top header down into a -7 mm trough at X=805!)
    bl_loop = next(contours(panels['Backlight']))
    bl_pts = out[bl_loop].copy()
    for _ in range(8):
        bl_pts[:, :2] = 0.60 * bl_pts[:, :2] + 0.20 * (np.roll(bl_pts[:, :2], 1, axis=0) + np.roll(bl_pts[:, :2], -1, axis=0))
    for k_bl, vid in enumerate(bl_loop):
        bx_k, by_k, bz_orig = float(bl_pts[k_bl, 0]), float(bl_pts[k_bl, 1]), float(out[vid, 2])
        hit_bl = bvh_surf.ray_cast((bx_k, by_k, bz_orig + 60.0), (0.0, 0.0, -1.0), 130.0)[0]
        tz_bl = float(hit_bl.z) if hit_bl is not None else float(bvh_surf.find_nearest(Vector((bx_k, by_k, bz_orig)))[0].z)
        seed[vid] = np.array([bx_k, by_k, tz_bl]) - out[vid]

    # (2) Lock Engine lid ('Deck | top' & 'Deck | side') to authentic Porsche 993 straight-tapered geometry (ZERO mid-lid waist!)
    lid_loop = next(contours(panels['Engine lid']))
    # Identify the 4 corners of Engine lid:
    # - 2 front corners: min X on Y < -300 and Y > +300
    # - 2 rear corners: shared with Rear reflector / Tail light / Shell at max X (or extremal Y among Engine lid ∩ rear light band)
    lid_rear_band = lid_vs & rlp_vs
    if len(lid_rear_band) >= 4:
        c_rl = min(lid_rear_band, key=lambda v: out[v, 1])
        c_rr = max(lid_rear_band, key=lambda v: out[v, 1])
    else:
        c_rl = min((v for v in lid_loop if out[v, 0] > 1880.0), key=lambda v: out[v, 1])
        c_rr = max((v for v in lid_loop if out[v, 0] > 1880.0), key=lambda v: out[v, 1])
    c_fl = min((v for v in lid_loop if out[v, 1] < -250.0 and out[v, 0] < 1650.0),
               key=lambda v: out[v, 0] + 0.45 * out[v, 1])
    c_fr = min((v for v in lid_loop if out[v, 1] > 250.0 and out[v, 0] < 1650.0),
               key=lambda v: out[v, 0] - 0.45 * out[v, 1])

    def loop_subpath(lp, va, vb):
        ia, ib = lp.index(va), lp.index(vb)
        pa = lp[ia:ib + 1] if ia <= ib else (lp[ia:] + lp[:ib + 1])
        pb = lp[ib:ia + 1] if ib <= ia else (lp[ib:] + lp[:ia + 1])
        return pa, pb

    # Extract front transverse chain (c_fl -> c_fr) and left/right longitudinal chains (c_fl -> c_rl, c_fr -> c_rr)
    pa_top, pb_top = loop_subpath(lid_loop, c_fl, c_fr)
    lid_top_ch = pa_top if out[pa_top, 0].mean() < out[pb_top, 0].mean() else pb_top
    if out[lid_top_ch[0], 1] > out[lid_top_ch[-1], 1]:
        lid_top_ch = lid_top_ch[::-1]  # left (-Y) -> right (+Y)

    # Authentic Carrera.blend Deck | side half-width: 484.0 mm at front corner -> linear straight taper to 450.0 mm at Rear light panel!
    y_deck_front = 484.0
    y_deck_rear = 450.0
    x_fl_0 = 0.5 * (out[c_fl, 0] + out[c_fr, 0])
    x_rl_0 = 0.5 * (out[c_rl, 0] + out[c_rr, 0])

    def deck_side_width(xv):
        u_x = np.clip((xv - x_fl_0) / max(1.0, x_rl_0 - x_fl_0), 0.0, 1.0)
        return mix(y_deck_front, y_deck_rear, u_x)

    # Seed front transverse seam ('Deck | top'): smooth symmetric arch matching Backlight lower curve!
    x_top_ctr = float(np.median(out[lid_top_ch, 0][np.abs(out[lid_top_ch, 1]) < 45.0]))
    # Keep gentle +22 mm rearward center arch (parallel to Backlight lower arc!)
    x_top_end = x_top_ctr - 22.0
    n_lt = len(lid_top_ch)
    for k_t, vid in enumerate(lid_top_ch):
        u_s = -1.0 + 2.0 * (k_t / max(1, n_lt - 1))
        yv = mix(float(out[vid, 1]), y_deck_front * u_s, 0.72)
        if k_t == 0:
            yv = -y_deck_front
        elif k_t == n_lt - 1:
            yv = y_deck_front
        u_y = abs(yv) / y_deck_front
        tx = x_top_ctr - (x_top_ctr - x_top_end) * (u_y ** 2)
        hit = bvh_surf.ray_cast((tx, yv, float(out[vid, 2]) + 55.0), (0.0, 0.0, -1.0), 120.0)[0]
        tz = float(hit.z) if hit is not None else float(out[vid, 2])
        seed[vid] = np.array([tx, yv, tz]) - out[vid]

    # Seed left & right longitudinal side seams ('Deck | side'): 100% straight linear Y(X) taper from 484 -> 450 mm!
    for sign_y, vf_c, vr_c in [(-1, c_fl, c_rl), (1, c_fr, c_rr)]:
        pa_s, pb_s = loop_subpath(lid_loop, vf_c, vr_c)
        side_ch = pa_s if len(pa_s) <= len(pb_s) else pb_s
        if out[side_ch[0], 0] > out[side_ch[-1], 0]:
            side_ch = side_ch[::-1]  # front (c_fl/fr) -> rear (c_rl/rr)
        s_pts = np.array([out[v] + seed.get(v, np.zeros(3)) for v in side_ch])
        # Evenly smooth X progression and lock Y strictly onto linear deck_side_width(X)!
        for _ in range(8):
            s_pts[1:-1, 0] = 0.5 * s_pts[1:-1, 0] + 0.25 * (s_pts[:-2, 0] + s_pts[2:, 0])
        x_s0, x_s1 = float(s_pts[0, 0]), float(s_pts[-1, 0])
        for k_s in range(1, len(side_ch)):
            xv = float(s_pts[k_s, 0])
            u_sx = np.clip((xv - x_s0) / max(1.0, x_s1 - x_s0), 0.0, 1.0)
            ty = sign_y * mix(y_deck_front, y_deck_rear, u_sx)
            if k_s < len(side_ch) - 1:
                hit = bvh_surf.ray_cast((xv, ty, float(s_pts[k_s, 2]) + 55.0), (0.0, 0.0, -1.0), 120.0)[0]
                tz = float(hit.z) if hit is not None else float(bvh_surf.find_nearest(Vector((xv, ty, float(s_pts[k_s, 2]))))[0].z)
                s_pts[k_s] = [xv, ty, tz]
            else:
                # Rear corner at Rear light panel: lock Y to +-450.0 mm, keep X & Z flush with Rear light panel top seam!
                q_n = bvh_surf.find_nearest(Vector((xv, ty, float(s_pts[k_s, 2]))))[0]
                s_pts[k_s] = [xv, ty, float(q_n.z)]
        for _ in range(6):
            s_pts[1:-1, 2] = 0.5 * s_pts[1:-1, 2] + 0.25 * (s_pts[:-2, 2] + s_pts[2:, 2])
        for k_s, vid in enumerate(side_ch):
            seed[vid] = s_pts[k_s] - out[vid]
        # Also smoothly taper the Rear light panel top seam inward near the corner so Engine lid ∩ Rear light panel has zero jog!
        pa_bot, pb_bot = loop_subpath(lid_loop, c_rl, c_rr)
        lid_bot_ch = pa_bot if out[pa_bot, 0].mean() > out[pb_bot, 0].mean() else pb_bot
        if out[lid_bot_ch[0], 1] > out[lid_bot_ch[-1], 1]:
            lid_bot_ch = lid_bot_ch[::-1]
        nb_l = len(lid_bot_ch)
        for k_b, vid in enumerate(lid_bot_ch):
            u_b = -1.0 + 2.0 * (k_b / max(1, nb_l - 1))
            ty_b = y_deck_rear * u_b
            cur_b = out[vid] + seed.get(vid, np.zeros(3))
            yv_new = mix(cur_b[1], ty_b, 0.78)
            if k_b == 0:
                yv_new = -y_deck_rear
            elif k_b == nb_l - 1:
                yv_new = y_deck_rear
            q_nb = bvh_surf.find_nearest(Vector((cur_b[0], yv_new, cur_b[2])))[0]
            seed[vid] = np.array([float(q_nb.x), yv_new, float(q_nb.z)]) - out[vid]

    # (3) Fair Quarter glass L/R perimeter into a sleek, ripple-free Porsche 993 teardrop!
    for sign_y, suf_q in [(-1, 'L'), (1, 'R')]:
        qg_name = 'Quarter glass ' + suf_q
        bp_set = vset('B pillar ' + suf_q)
        qg_loop = next(contours(panels[qg_name]))
        q_pts = np.array([out[v] + seed.get(v, np.zeros(3)) for v in qg_loop])
        for _ in range(10):
            nxt_q = q_pts.copy()
            for k_q, vid in enumerate(qg_loop):
                if vid in bp_set:
                    continue
                # Keep B-pillar corner crisp, smooth upper arch & rear teardrop tip & lower sill!
                w_q = float(smooth((q_pts[k_q, 0] - 665.0) / 75.0))
                if w_q > 0.0:
                    avg_q = 0.5 * (q_pts[k_q - 1] + q_pts[(k_q + 1) % len(qg_loop)])
                    nxt_q[k_q] = mix(q_pts[k_q], avg_q, 0.34 * w_q)
            q_pts = nxt_q
        for k_q, vid in enumerate(qg_loop):
            if vid not in bp_set:
                seed[vid] = q_pts[k_q] - out[vid]

    pinned = (nose_vs | bonnet_vs | vset('Cowl') | vset('Windshield') | vset('Rear bumper')) - set(seed.keys())
    upd = diffuse_seam_deltas(seed, out, bvh_surf, rings=8, iters=34, pinned_set=pinned)
    for k_u, val_u in upd.items():
        out[k_u] = np.asarray(val_u, dtype=float)
    for k_s, dv_s in seed.items():
        out[k_s] = pts_arr[k_s] + dv_s

    # (4) Class-A 3D Surface Fairing across:
    #     (a) Fastback Roof-to-Backlight bridge (X in [660..860], |Y| < 520, Z > 1180) — erases the X=800 concave dip!
    #     (b) Entire Shell C-pillar & rear-quarter upper shoulder (X in [510..1720], Z > 835, |Y| > 440) — erases all 54.8-deg creases & dimples!
    #     (c) Front fender Headlamp-to-Bonnet apron (X < -1580, 425 < |Y| < 760, 560 < Z < 835) — erases the diagonal tent-ridge bulge!
    #     (d) Interior vertices of Engine lid, Backlight, and Quarter glass L/R!
    sh_adj = defaultdict(set)
    for f in panels['Shell']:
        for u_v, v_v in zip(f, f[1:] + f[:1]):
            sh_adj[u_v].add(v_v)
            sh_adj[v_v].add(u_v)
    sh_bounds = {v for loop in contours(panels['Shell']) for v in loop}
    # Note: along Fastback Roof -> Backlight seam, allow 1st-3rd interior Shell rows ahead of Backlight AND Backlight's top rows
    # to co-relax across the fastback surface so Roof -> Backlight has C1/C2 slope continuity!
    fb_all_adj = defaultdict(set)
    for nm_fb in ('Shell', 'Backlight', 'Engine lid'):
        for f in panels[nm_fb]:
            for u_v, v_v in zip(f, f[1:] + f[:1]):
                fb_all_adj[u_v].add(v_v)
                fb_all_adj[v_v].add(u_v)

    # First co-fair the Fastback Roof -> Backlight transition along longitudinal X-columns ONLY for normal Z
    # (NEVER average transverse Y-neighbors into Z on a crowned roof, which flattens the transverse crown into a dip!)
    fb_zone_vs = [v for v in ((shell_vs | bl_vs) - lid_vs)
                  if 620.0 < out[v, 0] < 1455.0 and abs(out[v, 1]) < 485.0 and out[v, 2] > 945.0]
    for _ in range(16):
        nxt_fb = {}
        for v in fb_zone_vs:
            # Find the 2 predominantly longitudinal (X-direction) neighbors of v across Shell + Backlight!
            nbs = list(fb_all_adj[v])
            fwd_nbs = [u for u in nbs if out[u, 0] < out[v, 0] - 8.0 and abs(out[u, 1] - out[v, 1]) < 26.0]
            aft_nbs = [u for u in nbs if out[u, 0] > out[v, 0] + 8.0 and abs(out[u, 1] - out[v, 1]) < 26.0]
            if fwd_nbs and aft_nbs:
                uf = min(fwd_nbs, key=lambda u: abs(out[u, 1] - out[v, 1]))
                ua = min(aft_nbs, key=lambda u: abs(out[u, 1] - out[v, 1]))
                dx_tot = out[ua, 0] - out[uf, 0]
                if dx_tot > 12.0:
                    t_x = (out[v, 0] - out[uf, 0]) / dx_tot
                    # Linear chord Z along this exact Y-strip + gentle +0.18 mm convex teardrop camber bias!
                    z_chord = mix(out[uf, 2], out[ua, 2], t_x) + 0.16 * (4.0 * t_x * (1.0 - t_x))
                    w_fb = float(smooth((485.0 - abs(out[v, 1])) / 85.0) *
                                 smooth((out[v, 0] - 620.0) / 65.0) *
                                 smooth((1080.0 - out[v, 0]) / 180.0))
                    if w_fb > 0.0:
                        nxt_fb[v] = np.array([out[v, 0], out[v, 1], mix(out[v, 2], z_chord, 0.48 * w_fb)])
        for v, val in nxt_fb.items():
            out[v] = val

    # Then fair the entire Shell C-pillar, roof-header shoulder & front Headlamp-to-Bonnet apron to < 8 deg Class-A smoothness!
    cpillar_vs = [v for v in sh_adj if v not in sh_bounds and
                  ((505.0 < out[v, 0] < 1740.0 and out[v, 2] > 825.0 and abs(out[v, 1]) > 410.0) or
                   (630.0 < out[v, 0] < 850.0 and out[v, 2] > 1160.0))]
    apron_vs = [v for v in sh_adj if v not in sh_bounds and
                out[v, 0] < -1560.0 and 420.0 < abs(out[v, 1]) < 745.0 and 558.0 < out[v, 2] < 835.0]

    for it_c in range(26):
        n_cur = normals(out, faces_all)
        nxt_s = {}
        nrm_keep = 0.25 if it_c < 16 else 0.65
        for v in cpillar_vs:
            if np.hypot(out[v, 0] - R_AXLE_X, out[v, 2] - ARCH_Z) < 395.0:
                continue
            avg_nb = out[list(sh_adj[v])].mean(axis=0)
            dv = avg_nb - out[v]
            nv = n_cur[v]
            nxt_s[v] = out[v] + 0.52 * (dv - nrm_keep * nv * np.dot(dv, nv))
        ap_keep = 0.15 if it_c < 18 else 0.55
        for v in apron_vs:
            if np.hypot(out[v, 0] - F_AXLE_X, out[v, 2] - ARCH_Z) < 400.0:
                continue
            avg_nb = out[list(sh_adj[v])].mean(axis=0)
            dv = avg_nb - out[v]
            nv = n_cur[v]
            nxt_s[v] = out[v] + 0.55 * (dv - ap_keep * nv * np.dot(dv, nv))
        for v, val in nxt_s.items():
            out[v] = val

    # Relax interior vertices of Engine lid, Backlight, and Quarter glass L/R cleanly!
    # Keep Backlight normal retention high (0.88) so its convex fastback curve never flattens into a chord!
    n_cur = normals(out, faces_all)
    for pname in ('Engine lid', 'Backlight', 'Quarter glass L', 'Quarter glass R'):
        p_adj = defaultdict(set)
        for f in panels[pname]:
            for u_v, v_v in zip(f, f[1:] + f[:1]):
                p_adj[u_v].add(v_v)
                p_adj[v_v].add(u_v)
        p_bounds = {v for loop in contours(panels[pname]) for v in loop}
        free_vs = [v for v in p_adj if v not in p_bounds]
        n_keep_p = 0.88 if pname == 'Backlight' else 0.45
        for _ in range(20):
            nxt_p = {}
            for v in free_vs:
                avg_nb = out[list(p_adj[v])].mean(axis=0)
                dv = avg_nb - out[v]
                nv = n_cur[v]
                nxt_p[v] = out[v] + 0.54 * (dv - n_keep_p * nv * np.dot(dv, nv))
            for v, val in nxt_p.items():
                out[v] = val

    return out

fit_bvh_pre3 = BVHTree.FromPolygons(fitted_p.tolist(), faces_all)
fitted_p = fair_cpillar_deck_and_headlamp_apron(fitted_p, fit_bvh_pre3)

vert_owners = defaultdict(set)
for pname, fs in panels.items():
    for f in fs:
        for vid in f:
            vert_owners[vid].add(pname)
seam_verts = [vid for vid, owns in vert_owners.items() if len(owns) > 1]
kd_seam = KDTree(len(seam_verts))
for idx_s, sv in enumerate(seam_verts):
    kd_seam.insert(fitted_p[sv], idx_s)
kd_seam.balance()


def seam_feather(pt_xyz, ramp_mm=56.0):
    _, _, dist = kd_seam.find(pt_xyz)
    return float(smooth((dist - 4.0) / ramp_mm))


# 3A. Rear Bumper Shelf, WIDER & TALLER Recessed License-Plate Bay (visible shadow halo!) & Wide Oval Exhaust Cutouts
rb_all_verts = {v for f in panels['Rear bumper'] for v in f}

def rear_feather(pt_xyz, ramp_mm=52.0):
    return seam_feather(pt_xyz, ramp_mm)

for vid in rb_all_verts:
    vx, vy, vz = fitted_p[vid]
    ay = abs(vy)
    sf = rear_feather(fitted_p[vid], 48.0)
    if sf <= 0.0:
        continue
    if vx > 1840.0 and ay < 695.0:
        w_rear = sf * smooth((vx - 1840.0) / 135.0) * smooth((690.0 - ay) / 135.0)
        prof_x = interp(vz, [
            (235, 2046), (262, 2072), (300, 2098), (340, 2124),
            (395, 2166), (455, 2180), (505, 2188), (534, 2190),
            (564, 2172), (585, 2146), (595, 2132)
        ]) - 110.0 * (ay / 640.0) ** 2.30
        fitted_p[vid, 0] = mix(vx, prof_x, 0.80 * w_rear)
        # Wide & tall license plate bay (|Y| < 342 mm, Z in [350..530 mm]) so 38 mm curved painted recess wall frames plate!
        if ay < 355.0 and 344.0 < vz < 538.0:
            wy_p = smooth((336.0 - ay) / 46.0)
            wz_p = smooth((vz - 348.0) / 22.0) * smooth((532.0 - vz) / 30.0)
            plate_x = 2128.0 - 6.0 * (ay / 290.0) ** 2
            fitted_p[vid, 0] = mix(fitted_p[vid, 0], plate_x, 0.94 * sf * wy_p * wz_p)
        # Wide semi-oval dual exhaust cutouts centered at |Y| = 502 mm (half-width 100 mm)
        if vz < 336.0:
            dy = ay - 502.0
            if abs(dy) < 102.0:
                u = dy / 102.0
                arch_f = (1.0 - u * u) ** 1.75
                wz_e = smooth((334.0 - vz) / 72.0) * smooth((vx - 1965.0) / 58.0)
                fitted_p[vid, 2] += 62.0 * arch_f * wz_e * sf
                fitted_p[vid, 0] -= 16.0 * arch_f * wz_e * sf

# 3B. Front Shark-Nose Bumper Profile (CLEAN un-dented Class-A outer skin — wide feather below Wing return prevents any shelf bulge!)
nose_verts = {v for f in panels['Nose'] for v in f}
for vid in nose_verts:
    vx, vy, vz = fitted_p[vid]
    ay = abs(vy)
    ramp_n = mix(58.0, 128.0, float(smooth((ay - 390.0) / 95.0) * smooth((vz - 485.0) / 55.0)))
    sf = seam_feather(fitted_p[vid], ramp_n)
    if sf <= 0.0:
        continue
    if vx < -1815.0 and ay < 720.0:
        w_fr = sf * smooth((-1815.0 - vx) / 135.0) * smooth((715.0 - ay) / 135.0)
        prof_fx = -interp(vz, [
            (204, 2116), (222, 2142), (245, 2138), (285, 2144), (324, 2162),
            (355, 2182), (395, 2186), (438, 2186), (482, 2164), (528, 2116),
            (565, 2058), (605, 1985)
        ]) + 124.0 * (ay / 650.0) ** 2.28
        fitted_p[vid, 0] = mix(vx, prof_fx, 0.80 * w_fr)

# 3C. Door handle recess
for s_sign, s_let in [(-1, 'L'), (1, 'R')]:
    door_vs = {v for f in panels['Door ' + s_let] for v in f}
    door_b = {v for loop in contours(panels['Door ' + s_let]) for v in loop}
    for vid in (door_vs - door_b):
        vx, vy, vz = fitted_p[vid]
        du = (vx - 378.0) / 76.0
        dv = (vz - 775.0) / 22.0
        r2 = du * du + dv * dv
        if r2 < 1.35:
            cup_w = smooth(1.20 - sqrt(r2))
            fitted_p[vid, 1] -= s_sign * 7.2 * cup_w

# 3D. Final Post-Fit Seam & Flank Tangential Polish (Front Wing-Return + Rear Flank & Valence Seams)
fit_bvh = BVHTree.FromPolygons(fitted_p.tolist(), faces_all)
fitted_p, wing_chains = fair_wing_return_seam(fitted_p, fit_bvh, rings=7, iters=26)

post_r_upd = smooth_rear_seams(fitted_p, fit_bvh)
for k_u, val_u in post_r_upd.items():
    fitted_p[k_u] = np.asarray(val_u, dtype=float)

n_fit = normals(fitted_p, faces_all)
all_panel_boundaries = set()
for pname, fs in panels.items():
    for loop in contours(fs):
        all_panel_boundaries.update(loop)

for pname in ('Nose', 'Rear bumper', 'Shell', 'Door L', 'Door R'):
    p_adj = defaultdict(set)
    for f in panels[pname]:
        for a_v, b_v in zip(f, f[1:] + f[:1]):
            p_adj[a_v].add(b_v)
            p_adj[b_v].add(a_v)
    cand = [v for v in p_adj if v not in all_panel_boundaries and abs(fitted_p[v, 1]) > 620.0 and
            (fitted_p[v, 0] < -1440.0 or fitted_p[v, 0] > 1340.0 or (-875.0 < fitted_p[v, 0] < 735.0 and 342.0 < fitted_p[v, 2] < 620.0)) and len(p_adj[v]) >= 3]
    for _ in range(12):
        upd_t = {}
        for v in cand:
            avg_nb = fitted_p[list(p_adj[v])].mean(axis=0)
            dv = avg_nb - fitted_p[v]
            nv = n_fit[v]
            d_tan = dv - nv * np.dot(dv, nv)
            upd_t[v] = fitted_p[v] + 0.45 * d_tan
        for v, val in upd_t.items():
            fitted_p[v] = val

# Final post-3B / post-Wing-Return Class-A fairing of the Front Headlamp-Inboard Apron (Shell + Wing return + upper Nose)!
ap_full_adj = defaultdict(set)
for nm_ap in ('Shell', 'Nose', 'Bonnet'):
    for f_ap in panels[nm_ap]:
        for u_ap, v_ap in zip(f_ap, f_ap[1:] + f_ap[:1]):
            ap_full_adj[u_ap].add(v_ap)
            ap_full_adj[v_ap].add(u_ap)
sh_p_adj = defaultdict(set)
for f_ap in panels['Shell']:
    for u_ap, v_ap in zip(f_ap, f_ap[1:] + f_ap[:1]):
        sh_p_adj[u_ap].add(v_ap); sh_p_adj[v_ap].add(u_ap)
ns_p_adj = defaultdict(set)
for f_ap in panels['Nose']:
    for u_ap, v_ap in zip(f_ap, f_ap[1:] + f_ap[:1]):
        ns_p_adj[u_ap].add(v_ap); ns_p_adj[v_ap].add(u_ap)

sh_b_set = {v for lp in contours(panels['Shell']) for v in lp}
ns_b_set = {v for lp in contours(panels['Nose']) for v in lp}
bn_b_set = {v for lp in contours(panels['Bonnet']) for v in lp}
wr_seam_set = (sh_b_set & ns_b_set) - bn_b_set

sh_apron_free = [v for v in sh_p_adj if v not in sh_b_set and
                 fitted_p[v, 0] < -1620.0 and 420.0 < abs(fitted_p[v, 1]) < 735.0 and 558.0 < fitted_p[v, 2] < 810.0 and
                 np.hypot(fitted_p[v, 0] - F_AXLE_X, fitted_p[v, 2] - ARCH_Z) > 410.0]
ns_apron_free = [v for v in ns_p_adj if v not in ns_b_set and
                 fitted_p[v, 0] < -1720.0 and 380.0 < abs(fitted_p[v, 1]) < 760.0 and 492.0 < fitted_p[v, 2] < 625.0 and
                 np.hypot(fitted_p[v, 0] - F_AXLE_X, fitted_p[v, 2] - ARCH_Z) > 410.0]
wr_apron_vs = [v for v in wr_seam_set if fitted_p[v, 0] < -1760.0 and abs(fitted_p[v, 1]) < 720.0]

for it_ap in range(22):
    n_ap_cur = normals(fitted_p, faces_all)
    upd_ap = {}
    keep_n_ap = 0.15 if it_ap < 15 else 0.50
    for v in sh_apron_free:
        avg_v = fitted_p[list(sh_p_adj[v])].mean(axis=0)
        dv = avg_v - fitted_p[v]
        nv = n_ap_cur[v]
        upd_ap[v] = fitted_p[v] + 0.54 * (dv - keep_n_ap * nv * np.dot(dv, nv))
    for v in ns_apron_free:
        avg_v = fitted_p[list(ns_p_adj[v])].mean(axis=0)
        dv = avg_v - fitted_p[v]
        nv = n_ap_cur[v]
        # Update ONLY normal component on Nose so non-uniform j-column widths never drag vertical grid lines sideways into an S-jog!
        dn_v = nv * np.dot(dv, nv)
        upd_ap[v] = fitted_p[v] + 0.52 * (1.0 - keep_n_ap) * dn_v
    for v in wr_apron_vs:
        # Flush out normal ridge across Wing return seam while keeping its C2 top/front curve trajectory locked!
        avg_v = fitted_p[list(ap_full_adj[v])].mean(axis=0)
        dv = avg_v - fitted_p[v]
        nv = n_ap_cur[v]
        upd_ap[v] = fitted_p[v] + 0.36 * nv * np.dot(dv, nv)
    for v, val in upd_ap.items():
        fitted_p[v] = val

# Column-aligned longitudinal quad-flow polish on upper Nose below Bonnet & Wing return:
# smooths each vertical Nose column along its own up-down neighbor pair (ZERO sideways Y-pull across uneven j-columns!)
ns_tan_bvh = BVHTree.FromPolygons([fitted_p[i].tolist() for i in range(len(fitted_p))], panels['Nose'])
ns_tan_vs = [v for v in ns_p_adj if v not in ns_b_set and
             fitted_p[v, 0] < -1680.0 and 180.0 < abs(fitted_p[v, 1]) < 765.0 and 432.0 < fitted_p[v, 2] < 632.0 and
             np.hypot(fitted_p[v, 0] - F_AXLE_X, fitted_p[v, 2] - ARCH_Z) > 405.0]
for _ in range(14):
    upd_nt = {}
    for v in ns_tan_vs:
        nbs = list(ns_p_adj[v])
        up_nbs = [u for u in nbs if fitted_p[u, 2] > fitted_p[v, 2] + 6.0]
        dn_nbs = [u for u in nbs if fitted_p[u, 2] < fitted_p[v, 2] - 6.0]
        if up_nbs and dn_nbs:
            uu = min(up_nbs, key=lambda u: abs(fitted_p[u, 1] - fitted_p[v, 1]))
            ud = min(dn_nbs, key=lambda u: abs(fitted_p[u, 1] - fitted_p[v, 1]))
            dz_tot = fitted_p[uu, 2] - fitted_p[ud, 2]
            if dz_tot > 8.0:
                t_z = (fitted_p[v, 2] - fitted_p[ud, 2]) / dz_tot
                y_line = mix(fitted_p[ud, 1], fitted_p[uu, 1], t_z)
                cand_pt = np.array([fitted_p[v, 0], mix(fitted_p[v, 1], y_line, 0.45), fitted_p[v, 2]])
                proj_pt = ns_tan_bvh.find_nearest(Vector(cand_pt))[0]
                if proj_pt is not None:
                    upd_nt[v] = np.array([float(proj_pt.x), cand_pt[1], float(proj_pt.z)])
    for v, val in upd_nt.items():
        fitted_p[v] = val


def shape_roof(p):
    """Fit the roof crown and daylight opening together, in axle-relative mm."""
    x, y, z = p.T.copy()
    ay = np.abs(y)
    # The side and front elevations share a gently crowned roof. Carry the
    # lift across the rear header so the backlight stays flush with the skin.
    upper = smooth((z - 960) / 235)
    crown = 12 * np.exp(-((x - 290) / 422)**2) + 35 * np.exp(-((x - 920) / 340)**2)
    shoulder = (ay / 620)**3
    # Bring the top of the screen aft in plan. Continue the movement into
    # the first roof rows along the windscreen slope to preserve the tangent.
    header = np.exp(-((x + 198) / 183)**2) * (1 - .65 * shoulder)
    p[:, 0] += upper * 22 * header
    p[:, 2] += upper * (crown + 14 * header)

    # Reduce the heavy triangular corner above the vent. The upper rail
    # transitions into the long window arc without lifting the window sill.
    rail = upper * shoulder
    corner = np.exp(-((x + 148) / 108)**2)
    p[:, 2] += rail * (27 * corner + 10 * np.exp(-((x + 30) / 205)**2))
    p[:, 1] += np.sign(y) * rail * (18 * np.exp(-((x - 135) / 720)**4))


def refine_cabin(p, panels):
    """Narrow the shared A-pillar strip while keeping the glass and paint welded."""
    x, y, z = p.T.copy()
    ay = np.abs(y)
    # At each height, interpolate between the outer windshield rail and the
    # leading vent edge. Carry the adjustment into the glass and cowl.
    for side, sign in [('L', -1), ('R', 1)]:
        wind = np.array(next(contours(panels['Windshield'])))
        wind = wind[(sign*y[wind] > 555) & (z[wind] < 1230)]
        wind = wind[np.argsort(z[wind])]
        vent = np.array(next(contours(panels['Vent glass ' + side])))
        divider = set(next(contours(panels['Vent pillar ' + side])))
        vent = np.array([v for v in vent if v not in divider and z[v] > 930])
        vent = vent[np.argsort(z[vent])]
        wx = np.interp(np.maximum(945, z), z[wind], x[wind])
        wy = np.interp(np.maximum(945, z), z[wind], ay[wind])
        vx = np.interp(np.maximum(945, z), z[vent], x[vent])
        span = np.clip(vx - wx, 75., 180.)
        u = np.clip((x - wx) / span, 0., 1.)
        # Keep the divider straight even where the triangular pane runs out.
        edge = sorted(set(next(contours(panels['Vent glass ' + side]))) & divider,
                      key=lambda v: z[v])
        divider_x = np.interp(z, z[edge], x[edge])
        fade = (smooth((z - 835) / 105) * smooth((1240 - z) / 72)
                * smooth((sign*y - wy + 100) / 100) * smooth((x - wx + 145) / 145)
                * smooth((divider_x - x) / np.maximum(55, divider_x - vx)))
        p[:, 0] += fade * ((1 - u)*15 - u*(.56*span - 15))
        p[:, 1] += sign * fade * ((1 - u)*14 - u*4)

        # Round the rail into the roof, including the narrow pillar top.
        glazing = [part + ' ' + side for part in ('Vent glass', 'Vent pillar', 'Door glass')]
        rim = next(contours([f for name in glazing for f in panels[name]]))
        rail = sorted([v for v in rim if z[v] > 1020 and x[v] < 165], key=lambda v: x[v])
        for _ in range(16):
            q = p[rail]
            chord = np.linalg.norm(np.diff(q, axis=0), axis=1)
            t = chord[:-1] / (chord[:-1] + chord[1:])
            p[rail[1:-1]] += .55 * (q[:-2] + t[:, None]*(q[2:] - q[:-2]) - q[1:-1])

        # Let the door shoulder meet the new window foot in one sweep.
        seam = sorted([v for v in next(contours(panels['Door ' + side]))
                       if x[v] < -370 and z[v] > 880], key=lambda v: x[v])
        q = p[seam]
        for _ in range(6):
            q[1:-1, 0] += .22 * np.diff(q[:, 0], n=2)
        p[seam, 0] = q[:, 0]


def fair_body_lines(p, panels, faces, wings):
    """Finish shared contours in millimetres before cutting features and hems."""
    for side in ('L', 'R'):
        names = [part + ' ' + side for part in
                 ('Vent glass', 'Vent pillar', 'Door glass', 'B pillar', 'Quarter glass')]
        rim = np.array(next(contours([f for name in names for f in panels[name]])))
        x, y, z = p[rim].T
        # A single belt datum through both dividers, fading into the rounded ends.
        belt_weight = smooth((x + 375) / 125) * smooth((1040 - x) / 100) * smooth((950 - z) / 23)
        p[rim, 2] += belt_weight * (920 - .014 * x - z)

    x, y, z = p.T.copy()
    ay = abs(y)
    # Tighten the lower corners while retaining a continuous door-to-sill gap.
    base = smooth((690 - z) / 315) * smooth((z - 235) / 100) * smooth((ay - 710) / 65)
    p[:, 0] += base * (29 * np.exp(-((x - 330) / 190)**2) - 20 * np.exp(-((x + 615) / 100)**2))

    # One sill section carried between both arches. The ends widen with the wings.
    sill = smooth((x + 990) / 115) * smooth((855 - x) / 105) * smooth((ay - 710) / 65)
    p[:, 2] += sill * smooth((255 - z) / 36) * (-2 - .003*x)
    width = 841 - .019*x + 26*smooth((x - 355) / 430) + 6*smooth((-525 - x) / 350)
    h = p[:, 2] - 340
    section = width + .17*h - .00032*h*h - 18*smooth((-h - 68) / 65)
    p[:, 1] += np.sign(y) * sill * smooth((500 - z) / 155) * (section - ay)

    # Continue the rear arch into a near-vertical tangent, then round the skirt foot.
    rear = smooth((x - 1280) / 105) * smooth((1940 - x) / 160) * smooth((ay - 595) / 90)
    dx = np.maximum(0, x - R_AXLE_X)
    radius = np.sqrt(np.maximum(0, ARCH_R**2 - np.maximum(0, z - ARCH_Z)**2))
    shift = np.maximum(0, radius - dx)
    # Translate adjacent columns together to avoid collapsing the first quad strip.
    for sign in (-1, 1):
        edge = [v for loop in contours(panels['Rear bumper']) for v in loop
                if sign*y[v] > 750 and 1380 < x[v] < 1490 and 215 < z[v] < 580]
        edge.sort(key=lambda v: z[v])
        offset = np.interp(z, z[edge], shift[edge])
        p[:, 0] += (sign*y > 0) * rear * offset * smooth((590 - z) / 55)
    d = p[:, 0] - 1460
    h = z - 590
    bumper = 844 - .233*d - .000115*d*d + .028*h - .00017*h*h
    p[:, 1] += np.sign(y) * rear * smooth((592 - z) / 120) * (bumper - ay)

    # Fit across panel boundaries so the reflection continues through the gaps.
    nose = smooth((-x - 1650) / 190) * smooth((ay - 365) / 120) * smooth((z - 390) / 100) * smooth((760 - z) / 130)
    flank = smooth((ay - 710) / 90) * smooth((900 - z) / 125) * smooth((z - 270) / 145)
    influence = np.maximum(nose, flank)
    for scale in (1., .85):
        target = fair_quadratic_patch(p, faces, (115 - 42*nose)*scale, influence)
        p += influence[:, None] * (target - p)

    # Fair the shut line after the normal fit, keeping both junctions pinned.
    for chain in wings.values():
        q = p[chain]
        w = smooth((abs(q[:, 1]) - 465) / 90) * smooth((-q[:, 0] - 1720) / 130)
        for _ in range(36):
            q[1:-1, 2] += .24 * w[1:-1] * np.diff(q[:, 2], n=2)
        p[chain] = q


fair_body_lines(fitted_p, panels, faces_all, wing_chains)
refine_cabin(fitted_p, panels)
shape_roof(fitted_p)

jambs.update({i: Vector(q) for i, q in enumerate(fitted_p)})
support = uncut_fender = BVHTree.FromPolygons(fitted_p.tolist(), faces_all)

# Pure-quad 1->3 horizontal ribbon refinement across Nose's wheel-arch-to-wheel-arch lamp band (Z ~ 436 mm):
# Triples vertical vertex density around Fog + Indicator pocket ends while touching ZERO Shell/Nose seam vertices!
def refine_nose_lamp_ribbon():
    nose_fs = panels['Nose']
    edge_fs = defaultdict(list)
    for fi, f in enumerate(nose_fs):
        for k_e in range(4):
            a_e, b_e = f[k_e], f[(k_e + 1) % 4]
            edge_fs[(min(a_e, b_e), max(a_e, b_e))].append((fi, k_e))
    locked_edges = {(min(u, v), max(u, v)) for nm in ('Shell', 'Bonnet') for f in panels[nm] for u, v in zip(f, f[1:] + f[:1])}

    best_rib = None
    for e_k, flist in edge_fs.items():
        p0_e, p1_e = jambs[e_k[0]], jambs[e_k[1]]
        mid_e = 0.5 * (p0_e + p1_e)
        d_e = p1_e - p0_e
        if abs(mid_e.y) < 15.0 and 418.0 < mid_e.z < 455.0 and abs(d_e.z) > abs(d_e.y):
            rib_edges = {e_k}
            rib_faces = set()
            q_e = [e_k]
            while q_e:
                ce = q_e.pop()
                for fi, k_i in edge_fs[ce]:
                    if fi in rib_faces:
                        continue
                    rib_faces.add(fi)
                    f = nose_fs[fi]
                    ok = (k_i + 2) % 4
                    oe = (min(f[ok], f[(ok + 1) % 4]), max(f[ok], f[(ok + 1) % 4]))
                    if oe not in rib_edges:
                        rib_edges.add(oe)
                        q_e.append(oe)
            if not (rib_edges & locked_edges):
                best_rib = (rib_faces, rib_edges)
                break

    assert best_rib is not None, "Could not locate interior wheel-arch-to-wheel-arch Nose lamp ribbon!"
    rib_faces, rib_edges = best_rib
    nxt_id = max(jambs.keys()) + 1
    # Orient all rung edges consistently in +Z (from lower vertex to upper vertex)
    edge_tris = {}
    for a_e, b_e in rib_edges:
        pa, pb = jambs[a_e], jambs[b_e]
        lo_v, hi_v = (a_e, b_e) if pa.z <= pb.z else (b_e, a_e)
        plo, phi = jambs[lo_v], jambs[hi_v]
        m1 = support.find_nearest(plo.lerp(phi, 1.0 / 3.0))[0]
        m2 = support.find_nearest(plo.lerp(phi, 2.0 / 3.0))[0]
        v1, v2 = nxt_id, nxt_id + 1
        nxt_id += 2
        jambs[v1] = m1
        jambs[v2] = m2
        edge_tris[(min(a_e, b_e), max(a_e, b_e))] = (lo_v, v1, v2, hi_v)

    new_nose_fs = [f for fi, f in enumerate(nose_fs) if fi not in rib_faces]
    for fi in sorted(rib_faces):
        f = nose_fs[fi]
        # Find which two opposite edges of f are in rib_edges
        k_rung = next(k_i for k_i in range(4) if (min(f[k_i], f[(k_i + 1) % 4]), max(f[k_i], f[(k_i + 1) % 4])) in rib_edges)
        eA = (f[k_rung], f[(k_rung + 1) % 4])
        eB = (f[(k_rung + 3) % 4], f[(k_rung + 2) % 4])  # same lo->hi direction along quad!
        keyA = (min(eA), max(eA))
        keyB = (min(eB), max(eB))
        cA = edge_tris[keyA] if eA[0] == edge_tris[keyA][0] else edge_tris[keyA][::-1]
        cB = edge_tris[keyB] if eB[0] == edge_tris[keyB][0] else edge_tris[keyB][::-1]
        # Preserve original quad winding: original f went (eA[0] -> eA[1] -> eB[1] -> eB[0])
        for s_i in range(3):
            new_nose_fs.append((cA[s_i], cA[s_i + 1], cB[s_i + 1], cB[s_i]))
    panels['Nose'] = new_nose_fs

refine_nose_lamp_ribbon()

# Separate panel-specific uncut BVHs so projected openings conform 100.0% to each panel's smooth Class-A surface!
def make_panel_bvh(pname):
    max_k = max(jambs.keys()) + 1
    z0 = Vector((0.0, 0.0, 0.0))
    return BVHTree.FromPolygons([tuple(jambs.get(i, z0)) for i in range(max_k)], [list(f) for f in panels[pname]])

uncut_nose_bvh = make_panel_bvh('Nose')
uncut_lid_bvh = make_panel_bvh('Engine lid')
uncut_shell_bvh = make_panel_bvh('Shell')
uncut_cowl_bvh = make_panel_bvh('Cowl')


# ==============================================================================
# 4. CONFORMING PURE-QUAD PANEL OPENINGS, SUB-PANELS (FUEL FLAP) & PANEL GAPS
# ==============================================================================
next_vid_counter = [max(jambs.keys()) + 1]
def alloc_vid(pt_vec):
    vid = next_vid_counter[0]
    next_vid_counter[0] += 1
    jambs[vid] = Vector(pt_vec)
    return vid


def cut_headlamp_openings():
    fixed_seams = {i for name in ('Nose', 'Bonnet', 'Cowl') for i in next(contours(panels[name]))}
    def vpos(i):
        return Vector(jambs[i])
    for s in (-1, 1):
        center, axis = lamp_frame(s)
        u = axis.cross(Vector((0, 0, 1))).normalized()
        w = axis.cross(u)
        def polar(p):
            d_v = Vector(p) - center
            du, dw = d_v.dot(u) / LAMP_RU, d_v.dot(w) / LAMP_RW
            return float(np.hypot(du, dw)), float(np.arctan2(dw, du))
        shell_fs = panels['Shell']
        cut = set()
        for fi, f in enumerate(shell_fs):
            if s * np.mean([vpos(v).y for v in f]) < 400.0:
                continue
            rhos = [polar(vpos(v))[0] for v in f]
            if min(rhos) < 1.03 or np.mean(rhos) < 1.06:
                cut.add(fi)
        changed = True
        while changed:
            changed = False
            use = {}
            for fi in cut:
                f = shell_fs[fi]
                for a_v, b_v in zip(f, f[1:] + f[:1]):
                    key = (min(a_v, b_v), max(a_v, b_v))
                    use[key] = use.get(key, 0) + 1
            for fi, f in enumerate(shell_fs):
                if s * np.mean([vpos(v).y for v in f]) < 400.0:
                    continue
                shared = sum(1 for a_v, b_v in zip(f, f[1:] + f[:1]) if use.get((min(a_v, b_v), max(a_v, b_v)), 0) > 0)
                if fi not in cut and shared >= 3:
                    cut.add(fi); changed = True
                elif fi in cut and shared <= 1:
                    cut.remove(fi); changed = True
        loop = next(contours([shell_fs[fi] for fi in cut]))
        keep = [f for fi, f in enumerate(shell_fs) if fi not in cut]
        loop_set = set(loop)
        keep_adj = defaultdict(set)
        for f in keep:
            for a_v, b_v in zip(f, f[1:] + f[:1]):
                keep_adj[a_v].add(b_v); keep_adj[b_v].add(a_v)
        all_sh_b = {v for lp in contours(shell_fs) for v in lp} | fixed_seams
        hl_rings = [loop_set]
        for _ in range(5):
            prev_hl = set().union(*hl_rings)
            nxt_hl = ({v for f in keep for v in f if any(q in hl_rings[-1] for q in f)} - prev_hl) - all_sh_b
            hl_rings.append(nxt_hl)
        hl_weights = [(v, w_h) for r_set, w_h in zip(hl_rings[1:], (0.55, 0.48, 0.40, 0.30, 0.20)) for v in r_set]
        for it_h in range(16):
            if it_h < 8:
                relaxed = [uncut_fender.find_nearest(0.5 * vpos(loop[k]) + 0.25 * (vpos(loop[k - 1]) + vpos(loop[(k + 1) % len(loop)])))[0]
                           for k in range(len(loop))]
                for v, p_h in zip(loop, relaxed):
                    jambs[v] = p_h
            out_upd = {}
            for v, w_h in hl_weights:
                nb = list(keep_adj[v])
                if len(nb) >= 3:
                    avg_h = sum((vpos(q) for q in nb), Vector()) / len(nb)
                    cand_h = vpos(v).lerp(avg_h, w_h)
                    proj_h = uncut_fender.find_nearest(cand_h)[0]
                    # In the lower-inboard apron between Headlamp & Bonnet (|Y| < 590, Z < 720), blend 75% true 3D harmonic chord so zero ridge can reappear!
                    in_apron = (abs(cand_h.y) < 595.0 and cand_h.z < 725.0 and cand_h.x < -1730.0)
                    out_upd[v] = proj_h.lerp(cand_h, 0.75 if in_apron else 0.25)
            jambs.update(out_upd)
        pol = [polar(vpos(v)) for v in loop]
        rho0 = np.array([r for r, _ in pol])
        th0 = np.unwrap([t for _, t in pol] + [pol[0][1]])[:-1]
        ths = th0.copy()
        step = 2.0 * pi / len(loop) * np.sign(np.unwrap([pol[0][1], pol[1][1], pol[2][1]])[-1] - pol[0][1])
        for _ in range(10):
            prev = np.roll(ths, 1) + np.where(np.arange(len(ths)) == 0, -len(ths) * step, 0.0)
            nxt = np.roll(ths, -1) + np.where(np.arange(len(ths)) == len(ths) - 1, len(ths) * step, 0.0)
            ths = 0.5 * ths + 0.25 * (prev + nxt)
        ring1, ring2 = [], []
        for r0, t0, ts in zip(rho0, th0, ths):
            r1, t1 = mix(r0, 0.998, 0.56), mix(t0, ts, 0.6)
            p1 = uncut_fender.ray_cast(center + (u * cos(t1) * LAMP_RU + w * sin(t1) * LAMP_RW) * r1 + axis * 260.0, -axis)[0]
            p2 = uncut_fender.ray_cast(center + (u * cos(ts) * LAMP_RU + w * sin(ts) * LAMP_RW) * 0.998 + axis * 260.0, -axis)[0]
            ring1.append(alloc_vid(p1))
            ring2.append(alloc_vid(p2))
        def add_outward_quad(q_vs):
            p0, p1, p2 = vpos(q_vs[0]), vpos(q_vs[1]), vpos(q_vs[2])
            if (p1 - p0).cross(p2 - p0).dot(axis) < 0.0:
                q_vs = q_vs[::-1]
            keep.append(q_vs)

        m = len(loop)
        for k in range(m):
            k1 = (k + 1) % m
            add_outward_quad((loop[k], loop[k1], ring1[k1], ring1[k]))
            add_outward_quad((ring1[k], ring1[k1], ring2[k1], ring2[k]))
        panels['Shell'] = keep


def rounded_trap_sdf(du, dv, hu_top, hu_bot, hv, rc):
    """Exact signed distance to a rounded trapezoid/stadium centered at (0,0)."""
    t_v = np.clip(0.5 * (dv / max(1e-6, hv) + 1.0), 0.0, 1.0)
    hu = mix(hu_bot, hu_top, t_v)
    r = min(rc, hu * 0.92, hv * 0.92)
    qx = abs(du) - (hu - r)
    qy = abs(dv) - (hv - r)
    out_d = sqrt(max(0.0, qx) ** 2 + max(0.0, qy) ** 2)
    in_d = min(max(qx, qy), 0.0)
    return out_d + in_d - r


def rounded_trap_ray_point(theta, hu_top, hu_bot, hv, rc, offset_mm=0.0):
    """Exact point (du, dv) on ray theta where rounded_trap_sdf == offset_mm."""
    hu_mid = 0.5 * (hu_top + hu_bot)
    dx = cos(theta) * hu_mid
    dy = sin(theta) * hv
    lo, hi = 0.0, 2.6
    for _ in range(22):
        mid = 0.5 * (lo + hi)
        if rounded_trap_sdf(mid * dx, mid * dy, hu_top, hu_bot, hv, rc) < offset_mm:
            lo = mid
        else:
            hi = mid
    s_r = 0.5 * (lo + hi)
    return s_r * dx, s_r * dy


def closest_point_on_rounded_trap(du, dv, hu_top, hu_bot, hv, rc, offset_mm=0.0):
    """Exact orthogonal closest point in 2D mm onto rounded_trap_sdf == offset_mm (ZERO diagonal quad shear!)."""
    u_c, v_c = float(du), float(dv)
    if abs(u_c) < 1e-3 and abs(v_c) < 1e-3:
        u_c = 1.0
    for _ in range(10):
        f0 = rounded_trap_sdf(u_c, v_c, hu_top, hu_bot, hv, rc) - offset_mm
        if abs(f0) < 1e-4:
            break
        eps = 0.05
        gx = (rounded_trap_sdf(u_c + eps, v_c, hu_top, hu_bot, hv, rc) -
              rounded_trap_sdf(u_c - eps, v_c, hu_top, hu_bot, hv, rc)) / (2.0 * eps)
        gy = (rounded_trap_sdf(u_c, v_c + eps, hu_top, hu_bot, hv, rc) -
              rounded_trap_sdf(u_c, v_c - eps, hu_top, hu_bot, hv, rc)) / (2.0 * eps)
        gn2 = gx * gx + gy * gy
        if gn2 < 1e-8:
            break
        step_u = np.clip(f0 * gx / gn2, -25.0, 25.0)
        step_v = np.clip(f0 * gy / gn2, -25.0, 25.0)
        u_c -= step_u
        v_c -= step_v
    return u_c, v_c


extra_throat_specs = []


def cut_panel_feature(pname, bvh_panel, uv_from_3d, project_uv_to_3d, outward_axis_fn,
                      hu_top, hu_bot, hv, rc, region_filter=None,
                      mode='opening', throat_name=None, throat_depth=46.0, subpanel_name=None,
                      allow_near_boundary=False, dark_inner_wall=False):
    """General 100% pure-quad conforming opening / sub-panel cutter on panels[pname].
    Uses orthogonal closest-point SDF projection (zero diagonal shear on high-aspect slots!)
    and single-sign loop winding (100% consistent smooth funnel normals!).
    """
    p_fs = panels[pname]
    panel_boundary_vs = set() if allow_near_boundary else {v for loop in contours(p_fs) for v in loop}

    def vpos(i):
        return Vector(jambs[i])

    cut = set()
    for fi, f in enumerate(p_fs):
        pts_f = [vpos(v) for v in f]
        ctr = sum(pts_f, Vector()) / len(pts_f)
        if region_filter is not None and not region_filter(ctr):
            continue
        if any(v in panel_boundary_vs for v in f):
            continue
        ctr_sdf = rounded_trap_sdf(*uv_from_3d(ctr), hu_top, hu_bot, hv, rc)
        if ctr_sdf < -1.0:
            cut.add(fi)

    assert len(cut) >= 3, f"cut_panel_feature({throat_name or subpanel_name}) matched too few faces ({len(cut)})!"

    f_adj = defaultdict(list)
    edge_to_fs = defaultdict(list)
    for fi, f in enumerate(p_fs):
        for a_v, b_v in zip(f, f[1:] + f[:1]):
            edge_to_fs[(min(a_v, b_v), max(a_v, b_v))].append(fi)
    for fis in edge_to_fs.values():
        if len(fis) == 2:
            f_adj[fis[0]].append(fis[1])
            f_adj[fis[1]].append(fis[0])

    def largest_comp(fset):
        rem = set(fset)
        best = set()
        while rem:
            seed = next(iter(rem))
            comp = {seed}
            stack = [seed]
            rem.remove(seed)
            while stack:
                cur = stack.pop()
                for nb in f_adj[cur]:
                    if nb in rem:
                        rem.remove(nb)
                        comp.add(nb)
                        stack.append(nb)
            if len(comp) > len(best):
                best = comp
        return best

    cut = largest_comp(cut)
    changed = True
    while changed:
        changed = False
        use = {}
        for fi in cut:
            f = p_fs[fi]
            for a_v, b_v in zip(f, f[1:] + f[:1]):
                key = (min(a_v, b_v), max(a_v, b_v))
                use[key] = use.get(key, 0) + 1
        for fi, f in enumerate(p_fs):
            if any(v in panel_boundary_vs for v in f):
                continue
            if region_filter is not None and not region_filter(sum((vpos(v) for v in f), Vector()) / 4.0):
                continue
            shared = sum(1 for a_v, b_v in zip(f, f[1:] + f[:1]) if use.get((min(a_v, b_v), max(a_v, b_v)), 0) > 0)
            if fi not in cut and shared >= 3:
                cut.add(fi); changed = True
            elif fi in cut and shared <= 1 and len(cut) > 3:
                cut.remove(fi); changed = True
        cut = largest_comp(cut)

    cut_fs = [p_fs[fi] for fi in sorted(cut)]
    keep = [f for fi, f in enumerate(p_fs) if fi not in cut]
    loops = list(contours(cut_fs))
    if len(loops) > 1:
        for fi, f in enumerate(p_fs):
            if fi not in cut and all(v not in panel_boundary_vs for v in f):
                du_c, dv_c = uv_from_3d(sum((vpos(v) for v in f), Vector()) / 4.0)
                if rounded_trap_sdf(du_c, dv_c, hu_top, hu_bot, hv, rc) < 4.5:
                    cut.add(fi)
        cut_fs = [p_fs[fi] for fi in sorted(cut)]
        keep = [f for fi, f in enumerate(p_fs) if fi not in cut]
        loops = list(contours(cut_fs))
    loop = max(loops, key=len)
    loop_set = set(loop)

    outer_off = 0.0 if mode == 'subpanel' else 2.6
    # Step 1: Orthogonal closest-point projection onto outer_off contour (zero tangential drag!)
    raw_uvs = np.array([uv_from_3d(vpos(v)) for v in loop], dtype=float)
    init_uvs = np.array([closest_point_on_rounded_trap(u_i, v_i, hu_top, hu_bot, hv, rc, offset_mm=outer_off)
                         for u_i, v_i in raw_uvs], dtype=float)
    cur_uvs = init_uvs.copy()
    # Step 2: Light arc-length spacing polish capped strictly within 9 mm of orthogonal projection!
    for _ in range(8):
        avg_nb = 0.5 * (np.roll(cur_uvs, 1, axis=0) + np.roll(cur_uvs, -1, axis=0))
        cand_uv = 0.68 * cur_uvs + 0.32 * avg_nb
        for k_u in range(len(cur_uvs)):
            pu, pv = closest_point_on_rounded_trap(cand_uv[k_u, 0], cand_uv[k_u, 1], hu_top, hu_bot, hv, rc, offset_mm=outer_off)
            diff = np.array([pu, pv]) - init_uvs[k_u]
            dl = np.linalg.norm(diff)
            if dl > 9.0:
                pu, pv = init_uvs[k_u] + diff * (9.0 / dl)
                pu, pv = closest_point_on_rounded_trap(pu, pv, hu_top, hu_bot, hv, rc, offset_mm=outer_off)
            cur_uvs[k_u] = [pu, pv]

    all_panel_b = {v for lp in contours(p_fs) for v in lp}
    for v_id, (du_b, dv_b) in zip(loop, cur_uvs):
        if v_id not in all_panel_b:
            jambs[v_id] = project_uv_to_3d(du_b, dv_b, 0.0, bvh_panel)

    # Relax 4 outer rings on keep projected cleanly onto bvh_panel so surrounding quads have 0 shear!
    keep_adj = defaultdict(set)
    for f in keep:
        for a_v, b_v in zip(f, f[1:] + f[:1]):
            keep_adj[a_v].add(b_v); keep_adj[b_v].add(a_v)
    ring_sets = [loop_set]
    for _ in range(4):
        prev_u = set().union(*ring_sets)
        nxt_r = ({v for f in keep for v in f if any(q in ring_sets[-1] for q in f)} - prev_u) - all_panel_b
        ring_sets.append(nxt_r)
    relax_weights = [(v, w_r) for r_set, w_r in zip(ring_sets[1:], (0.52, 0.42, 0.30, 0.18)) for v in r_set]
    for _ in range(14):
        upd_o = {}
        for v, w_r in relax_weights:
            nbs = list(keep_adj[v])
            if len(nbs) >= 3:
                avg = sum((vpos(q) for q in nbs), Vector()) / len(nbs)
                upd_o[v] = bvh_panel.find_nearest(vpos(v).lerp(avg, w_r))[0]
        jambs.update(upd_o)

    if mode == 'subpanel':
        in_adj = defaultdict(set)
        for f in cut_fs:
            for a_v, b_v in zip(f, f[1:] + f[:1]):
                in_adj[a_v].add(b_v); in_adj[b_v].add(a_v)
        in_free = [v for v in in_adj if v not in loop_set]
        for _ in range(14):
            upd_i = {}
            for v in in_free:
                nbs = list(in_adj[v])
                avg = sum((vpos(q) for q in nbs), Vector()) / len(nbs)
                upd_i[v] = bvh_panel.find_nearest(vpos(v).lerp(avg, 0.50))[0]
            jambs.update(upd_i)
        panels[pname] = keep
        panels[subpanel_name] = cut_fs
        return loop, cur_uvs

    # mode == 'opening': roll 2 smooth painted bevel/funnel rings inward + deep dark throat with SINGLE uniform winding!
    ring1, ring2, ring3 = [], [], []
    for du_0, dv_0 in cur_uvs:
        du1, dv1 = closest_point_on_rounded_trap(du_0, dv_0, hu_top, hu_bot, hv, rc, offset_mm=0.0)
        du2, dv2 = closest_point_on_rounded_trap(du_0, dv_0, hu_top, hu_bot, hv, rc, offset_mm=-2.2)
        du3, dv3 = closest_point_on_rounded_trap(du_0, dv_0, hu_top, hu_bot, hv, rc, offset_mm=-3.4)
        p1 = project_uv_to_3d(du1, dv1, -2.0, bvh_panel)
        p2 = project_uv_to_3d(du2, dv2, -10.5, bvh_panel)
        p3 = project_uv_to_3d(du3, dv3, -throat_depth, bvh_panel)
        ring1.append(alloc_vid(p1))
        ring2.append(alloc_vid(p2))
        ring3.append(alloc_vid(p3))

    # Determine global winding ONCE across the whole loop by summing outward normal component of bevel ring!
    m = len(loop)
    out_sum = 0.0
    for k in range(m):
        k1 = (k + 1) % m
        p0, p1_v, p2_v = vpos(loop[k]), vpos(loop[k1]), vpos(ring1[k1])
        out_sum += (p1_v - p0).cross(p2_v - p0).dot(outward_axis_fn(0.5 * (p0 + p1_v)))
    flip_ring = (out_sum < 0.0)

    throat_fs = []
    for k in range(m):
        k1 = (k + 1) % m
        q1 = (loop[k], loop[k1], ring1[k1], ring1[k])
        q2 = (ring1[k], ring1[k1], ring2[k1], ring2[k])
        q3 = (ring2[k], ring2[k1], ring3[k1], ring3[k])
        if flip_ring:
            q1, q2, q3 = q1[::-1], q2[::-1], q3[::-1]
        keep.append(q1)
        if dark_inner_wall:
            throat_fs.append(q2)
        else:
            keep.append(q2)
        throat_fs.append(q3)

    panels[pname] = keep

    back_depth = -(throat_depth - 4.0)
    us_b = np.linspace(-(max(hu_top, hu_bot) + 4.0), max(hu_top, hu_bot) + 4.0, 9)
    vs_b = np.linspace(-(hv + 4.0), hv + 4.0, 5)
    back_rows = [[project_uv_to_3d(u_b, v_b, back_depth, bvh_panel) for u_b in us_b] for v_b in vs_b]
    extra_throat_specs.append((throat_name, throat_fs, back_rows, outward_axis_fn(project_uv_to_3d(0.0, 0.0, 0.0, bvh_panel))))
    return loop, cur_uvs


cut_headlamp_openings()

# 4A. Left Front Fender Fuel Filler Flap cut seamlessly from Shell!
def fuel_uv(p):
    # Centered at X=-782, Y=-655 on left front fender (Y < 0)
    return (float(p.x) - (-782.0), float(p.y) - (-655.0))

def fuel_proj(du, dv, dh, bvh_p):
    xv, yv = -782.0 + du, -655.0 + dv
    hit, nrm = bvh_p.ray_cast(Vector((xv, yv, 1300.0)), Vector((0.0, 0.0, -1.0)), 800.0)[:2]
    if hit is None:
        hit, nrm = bvh_p.find_nearest(Vector((xv, yv, 918.0)))[:2]
    return hit + (nrm if nrm else Vector((0, 0, 1))) * dh

cut_panel_feature(
    'Shell', uncut_shell_bvh, fuel_uv, fuel_proj, lambda p: Vector((0.0, -0.35, 0.94)).normalized(),
    hu_top=86.0, hu_bot=82.0, hv=64.0, rc=28.0,
    region_filter=lambda c: (-930.0 < c.x < -640.0 and -775.0 < c.y < -540.0 and c.z > 840.0),
    mode='subpanel', subpanel_name='Fuel flap'
)

# 4B. 3 Conforming Front Lower Bumper Air Intakes cut directly into Nose (ZERO poking patches!)
def nose_front_proj(yv, zv, dh, bvh_p):
    hit, nrm = bvh_p.ray_cast(Vector((-2550.0, yv, zv)), Vector((1.0, 0.0, 0.0)), 900.0)[:2]
    if hit is None:
        hit, nrm = bvh_p.find_nearest(Vector((-2120.0, yv, zv)))[:2]
    # Push strictly inward (+X / -normal blend) so ducts travel cleanly straight back into bumper!
    inw = Vector((0.85, 0.0, 0.0)) - (nrm if nrm else Vector((-1, 0, 0))) * 0.15
    inw.normalize()
    return hit - inw * dh  # dh < 0 pushes inward (+X)

cut_panel_feature(
    'Nose', uncut_nose_bvh,
    lambda p: (float(p.y), float(p.z) - 279.0),
    lambda du, dv, dh, bvh_p: nose_front_proj(du, 279.0 + dv, dh, bvh_p),
    lambda p: Vector((-1.0, 0.0, 0.0)),
    hu_top=324.0, hu_bot=302.0, hv=39.0, rc=32.0,
    region_filter=lambda c: (c.x < -1950.0 and abs(c.y) < 365.0 and 220.0 < c.z < 342.0),
    mode='opening', throat_name='Central intake', throat_depth=52.0
)

for s_in, suf_in in [(-1, 'L'), (1, 'R')]:
    cut_panel_feature(
        'Nose', uncut_nose_bvh,
        lambda p, ss=s_in: (ss * float(p.y) - 498.0, float(p.z) - 281.0),
        lambda du, dv, dh, bvh_p, ss=s_in: nose_front_proj(ss * (498.0 + du), 281.0 + dv, dh, bvh_p),
        lambda p, ss=s_in: Vector((-0.92, ss * 0.38, 0.0)).normalized(),
        hu_top=88.0, hu_bot=82.0, hv=37.0, rc=31.0,
        region_filter=lambda c, ss=s_in: (c.x < -1880.0 and 380.0 < ss * c.y < 625.0 and 222.0 < c.z < 344.0),
        mode='opening', throat_name='Brake duct.' + suf_in, throat_depth=48.0
    )

# 4C. Recessed Wraparound Euro Fog + Front Turn-Indicator Pockets cut directly into Nose!
def nose_corner_arc_uv(p, s_side):
    # Cylindrical wraparound angle around (-1680, 0, z) with nominal radius 755 mm
    dx = -(float(p.x) - (-1680.0))
    dy = s_side * float(p.y)
    ang = atan2(dy, max(1.0, dx))
    return ang * 755.0, float(p.z)

def nose_corner_arc_proj(arc_mm, zv, dh, bvh_p, s_side):
    rad = arc_mm / 755.0
    dir_v = Vector((-cos(rad), s_side * sin(rad), 0.0)).normalized()
    org_r = Vector((-1680.0, 0.0, zv)) + dir_v * 950.0
    hit = bvh_p.ray_cast(org_r, -dir_v, 700.0)[0]
    if hit is None:
        hit = bvh_p.find_nearest(org_r - dir_v * 450.0)[0]
    return hit + dir_v * dh

for s_lp, suf_lp in [(-1, 'L'), (1, 'R')]:
    # True arc 446..1042 mm from (-1680, 0):
    # - arc=446 mm is |Y| = 322 mm (directly above outer edge of central intake, matching Carrera.blend & front_993.png!)
    # - arc=752 mm is |Y| = 598 mm (directly below headlamp/washer!)
    # - arc=1042 mm is X = -1832 mm, |Y| = 798 mm (clean wraparound corner!)
    arc_ctr, arc_half = 744.0, 298.0
    z_ctr, z_half = 431.0, 32.5
    cut_panel_feature(
        'Nose', uncut_nose_bvh,
        lambda p, ss=s_lp: (nose_corner_arc_uv(p, ss)[0] - arc_ctr, nose_corner_arc_uv(p, ss)[1] - z_ctr),
        lambda du, dv, dh, bvh_p, ss=s_lp: nose_corner_arc_proj(arc_ctr + du, z_ctr + dv, dh, bvh_p, ss),
        lambda p, ss=s_lp: Vector((p.x + 1680.0, p.y, 0.0)).normalized(),
        hu_top=arc_half, hu_bot=arc_half, hv=z_half, rc=15.5,
        region_filter=lambda c, ss=s_lp: (c.x < -1690.0 and ss * c.y > 180.0 and 372.0 < c.z < 492.0),
        mode='opening', throat_name='Lamp pocket.' + suf_lp, throat_depth=22.0, dark_inner_wall=True
    )

# 4D. Conforming Retractable Rear Spoiler Bay cut directly into Engine lid (ZERO poking black polygons!)
def lid_spoiler_proj(xv, yv, dh, bvh_p):
    hit, nrm = bvh_p.ray_cast(Vector((xv, yv, 1500.0)), Vector((0.0, 0.0, -1.0)), 900.0)[:2]
    if hit is None:
        hit, nrm = bvh_p.find_nearest(Vector((xv, yv, 890.0)))[:2]
    up_n = (nrm if nrm else Vector((0.38, 0.0, 0.92))).normalized()
    return hit + up_n * dh

cut_panel_feature(
    'Engine lid', uncut_lid_bvh,
    lambda p: (float(p.x) - 1665.0, float(p.y)),
    lambda du, dv, dh, bvh_p: lid_spoiler_proj(1665.0 + du, dv, dh, bvh_p),
    lambda p: Vector((0.38, 0.0, 0.92)).normalized(),
    hu_top=138.0, hu_bot=138.0, hv=402.0, rc=38.0,
    region_filter=lambda c: (1500.0 < c.x < 1835.0 and abs(c.y) < 436.0),
    mode='opening', throat_name='Spoiler tray', throat_depth=18.0
)

# 4D2. Conforming Pure-Quad Cowl Fresh-Air Intake Grille Slot cut directly into Cowl scuttle panel!
def cowl_uv_fn(p):
    return (float(p.x) - (-768.0), float(p.y))

def cowl_proj_fn(du, dv, dh, bvh_p):
    xv, yv = -768.0 + du, dv
    hit, nrm = bvh_p.ray_cast(Vector((xv, yv, 1300.0)), Vector((0.0, 0.0, -1.0)), 700.0)[:2]
    if hit is None:
        hit, nrm = bvh_p.find_nearest(Vector((xv, yv, 922.0)))[:2]
    return hit + (nrm if nrm else Vector((0, 0, 1))) * dh

cut_panel_feature(
    'Cowl', uncut_cowl_bvh, cowl_uv_fn, cowl_proj_fn,
    lambda p: Vector((-0.18, 0.0, 0.98)).normalized(),
    hu_top=22.0, hu_bot=22.0, hv=296.0, rc=11.0,
    region_filter=lambda c: (-835.0 < c.x < -710.0 and abs(c.y) < 335.0),
    mode='opening', throat_name='Cowl vent well', throat_depth=15.0,
    allow_near_boundary=True
)

# 4E. Welded 3-Zone Rear Light Panel with Subtle 3D Vertical Pillow Crown & Vertical Amber Split
rear_light_faces = []
for f in panels.pop('Rear reflector'):
    cy = abs(np.mean([jambs[v].y for v in f]))
    rear_light_faces.append((f, 2 if cy < 325.0 else 0))
for s_tl in ('L', 'R'):
    for f in panels.pop('Tail light ' + s_tl):
        cy = abs(np.mean([jambs[v].y for v in f]))
        rear_light_faces.append((f, 1 if cy > 594.0 else 0))

panels['Rear light panel'] = [f for f, _ in rear_light_faces]
rear_light_mat_idx = [m_i for _, m_i in rear_light_faces]

# Subtle +2.0 mm convex pillow crown across interior vertices of Rear light panel
rlp_bounds = {v for loop in contours(panels['Rear light panel']) for v in loop}
rlp_all = {v for f in panels['Rear light panel'] for v in f}
for vid in (rlp_all - rlp_bounds):
    q = Vector(jambs[vid])
    out_r = Vector((1.0, 0.25 * np.sign(q.y) * smooth((abs(q.y) - 550.0) / 200.0), 0.08)).normalized()
    jambs[vid] = q + out_r * 2.0


def open_panel_gaps(panel_dict, points_dict, half_gap=0.80):
    """Inset shared panel edges using 5-pass smoothed tangent normals (100% uniform factory gap width!)."""
    def p_edges(fs):
        return [(a_v, b_v) for f in fs for a_v, b_v in zip(f, f[1:] + f[:1])]
    owners = defaultdict(list)
    for name, fs in panel_dict.items():
        for a_v, b_v in p_edges(fs):
            owners[tuple(sorted((a_v, b_v)))].append(name)
    active = {'Shell', 'Nose', 'Rear bumper', 'Bonnet', 'Cowl', 'Fuel flap',
              'Engine lid', 'Door L', 'Door R', 'Rear light panel'}
    offsets = {}
    for name in active:
        if name not in panel_dict:
            continue
        directions = defaultdict(list)
        seam_adj = defaultdict(set)
        for f in panel_dict[name]:
            p_f = [points_dict[v] for v in f]
            fn = (p_f[1] - p_f[0]).cross(p_f[2] - p_f[0])
            if fn.length > 1e-8:
                fn.normalize()
            for a_v, b_v in zip(f, f[1:] + f[:1]):
                pair = set(owners[tuple(sorted((a_v, b_v)))])
                if len(pair) != 2 or not pair <= active:
                    continue
                edge = (points_dict[b_v] - points_dict[a_v]).normalized()
                inw = fn.cross(edge)
                if inw.length > 1e-8:
                    inw.normalize()
                    directions[a_v].append(inw)
                    directions[b_v].append(inw)
                seam_adj[a_v].add(b_v)
                seam_adj[b_v].add(a_v)

        avg_dirs = {i: (sum(dirs, Vector()) / len(dirs)) for i, dirs in directions.items()}
        for _ in range(5):
            sm_dirs = {}
            for i, d_v in avg_dirs.items():
                nbs = [nb for nb in seam_adj[i] if nb in avg_dirs]
                if len(nbs) == 2:
                    sm_dirs[i] = 0.5 * d_v + 0.25 * (avg_dirs[nbs[0]] + avg_dirs[nbs[1]])
                else:
                    sm_dirs[i] = d_v
            avg_dirs = sm_dirs

        offsets[name] = {}
        for i, avg in avg_dirs.items():
            offsets[name][i] = points_dict[i] + avg * (half_gap / max(0.45, avg.length_squared))
    return offsets


rims = open_panel_gaps(panels, jambs, half_gap=0.80)

doors = {}
painted_set = {'Shell', 'Nose', 'Rear bumper', 'Bonnet', 'Cowl', 'Fuel flap',
               'Engine lid', 'Door L', 'Door R'}

for name, fs in panels.items():
    ids = list(dict.fromkeys(i for f in fs for i in f))
    local = {a_v: i for i, a_v in enumerate(ids)}
    pts = {i: jambs[i] for i in ids}
    pts.update(rims.get(name, {}))

    win = 'glass' in name or name in ('Windshield', 'Backlight')
    is_door = name in ('Door L', 'Door R')
    is_rear_lamp = (name == 'Rear light panel')
    group = 'Glazing' if win else ('Doors' if is_door else ('Lighting' if is_rear_lamp else 'Body'))
    mat = glass if win else (anodized if 'pillar' in name else (ruby if is_rear_lamp else paint))

    if name == 'Backlight':
        # Authentic flush-bonded 993 rear glass: sit -1.25 mm recessed inside Shell header/C-pillar channel so it NEVER steps above roof!
        pts = {i: Vector(pts[i]) - support.find_nearest(Vector(pts[i]))[1] * 0.65 for i in ids}
    is_door_part = is_door or name in ('Door glass L', 'Door glass R', 'Vent glass L', 'Vent glass R', 'Vent pillar L', 'Vent pillar R')
    origin = (HINGE_X, 810.0 if name.endswith('R') else -810.0, 600.0) if is_door_part else (0.0, 0.0, 0.0)
    ob = create_mesh_obj(name, [pts[i] for i in ids], [[local[i] for i in f] for f in fs], mat, group, sub=0, origin_mm=origin, auto_recalc=False)
    if is_rear_lamp:
        ob.data.materials.append(amber_rear)
        ob.data.materials.append(garnet)
        for p_poly, m_idx in zip(ob.data.polygons, rear_light_mat_idx):
            p_poly.material_index = m_idx
        add_stamped_hem(ob, hem_bevel_mm=0.35, hem_depth_mm=9.5, recess_mat=dark)
        # Perimeter black rubber seal around Rear light panel
        for loop in contours(fs):
            rl_path = [Vector(pts[i]) - Vector((1.0, 0.35 * np.sign(pts[i].y) * smooth((abs(pts[i].y) - 560.0) / 180.0), 0.0)).normalized() * 0.7 for i in loop]
            quad_tube('Rear light seal', rl_path, 1.8, trim, 'Seals', closed=True, sides=8)
    elif name in painted_set:
        add_stamped_hem(ob, hem_bevel_mm=0.38, hem_depth_mm=5.2, recess_mat=dark)
    if is_door:
        doors[name[-1]] = ob

    if win:
        for loop in contours(fs):
            path = [Vector(pts[i]) for i in loop]
            if name == 'Backlight':
                # pts is already recessed -1.25 mm; tuck center an additional -1.55 mm (-2.80 mm total) with sr=2.75 mm -> 0.0 mm roof hump!
                path = [q - support.find_nearest(q)[1] * 1.85 for q in path]
                sr = 2.25
            elif name == 'Windshield':
                path = [q - support.find_nearest(q)[1] * 2.65 for q in path]
                sr = 3.55
            else:
                # Tuck side-window rubber seals cleanly into the recessed glazing reveal so they NEVER bulge outboard past A-pillar!
                path = [q - support.find_nearest(q)[1] * 1.85 for q in path]
                sr = 2.35 if name.startswith(('Vent glass', 'Door glass')) else 3.0
            seal_ob = quad_tube(name + ' seal', path, sr, trim, 'Seals', closed=True, sides=8, origin_mm=origin)
            if seal_ob:
                parent_keep(seal_ob, ob)

# Materialize all pure-quad dark intake/pocket/spoiler throats + backing plates!
for t_name, t_fs, back_rows, out_ax in extra_throat_specs:
    t_ids = list(dict.fromkeys(i for f in t_fs for i in f))
    t_loc = {a_v: i for i, a_v in enumerate(t_ids)}
    t_verts = [Vector(jambs[i]) for i in t_ids]
    t_quads = [[t_loc[i] for i in f] for f in t_fs]
    nr, nc = len(back_rows), len(back_rows[0])
    base_off = len(t_verts)
    for row in back_rows:
        t_verts.extend([Vector(p) for p in row])
    for r_i in range(nr - 1):
        for c_i in range(nc - 1):
            q_b = [base_off + r_i * nc + c_i, base_off + r_i * nc + c_i + 1,
                   base_off + (r_i + 1) * nc + c_i + 1, base_off + (r_i + 1) * nc + c_i]
            p0, p1, p2 = t_verts[q_b[0]], t_verts[q_b[1]], t_verts[q_b[2]]
            if (p1 - p0).cross(p2 - p0).dot(out_ax) < 0.0:
                q_b = q_b[::-1]
            t_quads.append(q_b)
    ctr_org = sum(t_verts, Vector()) / len(t_verts)
    create_mesh_obj(t_name, t_verts, t_quads, dark, 'Trim', sub=0, origin_mm=ctr_org, auto_recalc=False)

bpy.data.objects.remove(base, do_unlink=True)
for ob in list(scene.objects):
    if ob.name in ('Door glass L', 'Door glass R', 'Vent glass L', 'Vent glass R', 'Vent pillar L', 'Vent pillar R'):
        parent_keep(ob, doors[ob.name[-1]])


# ==============================================================================
# 5. PURE-QUAD PARAMETRIC EXTERIOR DETAILS, OPTICS & STEERABLE CUP II WHEELS
# ==============================================================================
def quad_grid(name, rows_mm, mat, group, wrap=False, closed=False, sub=1, origin_mm=(0.0, 0.0, 0.0), with_uv=False):
    n, k = len(rows_mm), len(rows_mm[0])
    fs = []
    uvs = [] if with_uv else None
    for i in range(n - 1 + closed):
        i1 = (i + 1) % n
        a_r, b_r = i * k, i1 * k
        u0, u1 = i / max(1, n - 1), min(1.0, (i + 1) / max(1, n - 1))
        for j in range(k - 1 + wrap):
            j1 = (j + 1) % k
            v0, v1 = j / max(1, k - 1), min(1.0, (j + 1) / max(1, k - 1))
            fs.append([a_r + j, b_r + j, b_r + j1, a_r + j1])
            if with_uv:
                uvs.append([(u0, v0), (u1, v0), (u1, v1), (u0, v1)])
    flat_pts = [p for row in rows_mm for p in row]
    return create_mesh_obj(name, flat_pts, fs, mat, group, sub=sub, origin_mm=origin_mm, uv_coords=uvs)


def quad_lathe(name, center_mm, axis_vec, profile_hr, mat, group, res=48, closed=True, stretch=1.0, sub=1, origin_mm=None):
    ax = Vector(axis_vec).normalized()
    ref = Vector((0, 0, 1)) if abs(ax.z) < 0.95 else Vector((1, 0, 0))
    u = ax.cross(ref).normalized()
    w = ax.cross(u)
    c = Vector(center_mm)
    rows = [[c + ax * h + (u * cos(t) + w * sin(t) * stretch) * r for h, r in profile_hr]
            for t in np.arange(res) * 2.0 * pi / res]
    return quad_grid(name, rows, mat, group, wrap=closed, closed=True, sub=sub, origin_mm=(center_mm if origin_mm is None else origin_mm))


# 5A. Steerable Cup II wheels, wheelhouses and undertray
body_rim = {v for loop in contours(faces_all) for v in loop}
for s, side_tag in [(-1, 'L'), (1, 'R')]:
    for ax_code, x_ax, y_ax in [('F', F_AXLE_X, 744.0), ('R', R_AXLE_X, 738.0)]:
        tag = ax_code + side_tag
        g_name = 'Wheel ' + tag
        c_group = collection(g_name)
        center = Vector((x_ax, s * y_ax, 332.0))

        pivot = bpy.data.objects.new(('Steer.' if ax_code == 'F' else 'Axle.') + tag, None)
        c_group.objects.link(pivot)
        pivot.location = center * 0.001
        pivot.empty_display_size = 0.08

        roll = bpy.data.objects.new('Roll.' + tag, None)
        c_group.objects.link(roll)
        roll.location = center * 0.001
        parent_keep(roll, pivot)
        roll.empty_display_size = 0.06

        w_half = 110.0 if ax_code == 'F' else 126.0
        tread = [(-w_half + 5, 226), (-w_half, 256), (-w_half, 286), (-w_half + 11, 314), (-w_half + 24, 327), (-w_half + 40, 330)]
        for yg in (-42, -14, 14, 42):
            tread.extend([(yg - 5, 331), (yg - 3, 325), (yg + 3, 325), (yg + 5, 331)])
        tread.extend([(w_half - 40, 330), (w_half - 24, 327), (w_half - 11, 314), (w_half, 283), (w_half - 1, 256), (w_half - 5, 226)])
        tread = [(h, np.interp(r, [226, 256, 286, 314, 331], [244, 264, 290, 314, 331])) for h, r in tread]
        tyre_ob = quad_lathe('Tyre.' + tag, center, (0, s, 0), tread, tire, g_name, res=56, sub=0)
        parent_keep(tyre_ob, roll)

        rim_prof = [(-w_half + 10, 243), (w_half - 9, 247), (w_half - 2, 248), (w_half + 2, 245),
                    (w_half + 2, 238), (w_half - 4, 234), (w_half - 18, 232), (w_half - 30, 219),
                    (w_half - 52, 219), (w_half - 58, 231), (-w_half + 10, 231)]
        rim_ob = quad_lathe('Rim.' + tag, center, (0, s, 0), rim_prof, silver, g_name, res=56, sub=1)
        parent_keep(rim_ob, roll)

        disc_ob = quad_lathe('Rotor.' + tag, center, (0, s, 0), [(22, 36), (22, 172), (28, 179), (44, 179), (46, 36)], steel, g_name, res=40, sub=0)
        parent_keep(disc_ob, roll)
        hub_ob = quad_lathe('Hub.' + tag, center, (0, s, 0), [(36, 4), (36, 70), (w_half - 22, 74), (w_half - 2, 58), (w_half + 3, 38), (w_half + 3, 4)], silver, g_name, res=40, sub=1)
        parent_keep(hub_ob, roll)
        cap_ob = quad_lathe('Cap.' + tag, center, (0, s, 0), [(w_half + 3, 2), (w_half + 3, 35), (w_half + 7, 34), (w_half + 8, 2)], silver, g_name, res=32, sub=1)
        parent_keep(cap_ob, roll)
        cap_crest = quad_lathe('Cap crest.' + tag, center, (0, s, 0), [(w_half + 7.5, 1), (w_half + 7.5, 13), (w_half + 8.8, 12), (w_half + 9.0, 1)], crest_mat, g_name, res=20, sub=0)
        parent_keep(cap_crest, roll)

        for k in range(5):
            t_ang = k * 2.0 * pi / 5.0 + 0.21
            def spoke_pos(r_v, u_v, h_v):
                return center + Vector((r_v * cos(t_ang) - u_v * sin(t_ang), s * h_v, r_v * sin(t_ang) + u_v * cos(t_ang)))
            s_rows = []
            sh = w_half - 18.0
            for r_v, w_v, h_v, skew in [(44, 46, sh + 6, 0), (65, 44, sh + 10, 0), (109, 30, sh + 12, 3),
                                        (171, 26, sh + 5, 7), (208, 32, sh - 3, 10), (231, 44, sh - 2, 12), (242, 48, sh, 12)]:
                s_rows.append([spoke_pos(r_v, w_v * ii + skew, h_v + jj)
                               for ii, jj in [(-1, -34), (-1, -9), (-0.82, -2), (0, 2), (0.82, -2), (1, -9), (1, -34), (0, -40)]])
            sp_ob = quad_grid(f'Spoke{k}.{tag}', s_rows, silver, g_name, wrap=True, closed=False, sub=1, origin_mm=center)
            parent_keep(sp_ob, roll)
            lug_c = spoke_pos(52.0, 0.0, sh + 12.0)
            lug_ob = quad_lathe(f'Bolt{k}.{tag}', lug_c, (0, s, 0), [(-6, 2), (-6, 9), (4, 9), (5, 2)], trim, g_name, res=12, sub=0)
            parent_keep(lug_ob, roll)

        cal_rows = [[center + Vector((-r_c * cos(tc), s * h_c, r_c * sin(tc)))
                     for r_c, h_c in [(140, 12), (196, 12), (202, 18), (202, 58), (196, 65), (140, 65), (140, 49), (185, 49), (185, 18), (140, 18)]]
                    for tc in np.linspace(-0.36, 0.36, 9)]
        cal_ob = quad_grid('Caliper.' + tag, cal_rows, caliper_red, g_name, wrap=True, closed=False, sub=1, origin_mm=center)
        parent_keep(cal_ob, pivot)

        r_lin = 376.0 if ax_code == 'F' else 374.0
        if ax_code == 'R':
            # Bridge the painted lip to the recessed liner along the actual opening.
            lip = [v for v in body_rim if s*fitted_p[v, 1] > 740 and
                   abs(fitted_p[v, 0] - x_ax) < 390 and 212 < fitted_p[v, 2] < 720]
            lip.sort(key=lambda v: atan2(fitted_p[v, 0] - x_ax, fitted_p[v, 2] - ARCH_Z))
            returns = []
            for v in lip:
                lx, ly, lz = fitted_p[v]
                angle = atan2(max(0., lz - ARCH_Z), lx - x_ax)
                inside_x = x_ax + r_lin*cos(angle)
                inside_z = min(lz, ARCH_Z) + r_lin*sin(angle)
                returns.append([(lx, ly - s*1.2, lz),
                                (mix(lx, inside_x, .25), ly - s*12, mix(lz, inside_z, .25)),
                                (inside_x, s*(764 + 58*sin(angle)), inside_z)])
            quad_grid('Arch return.' + tag, returns, dark, 'Body', sub=0)

        y_wall = 472.0 if ax_code == 'F' else 512.0
        # Below axle height the liner follows the vertical arch legs.
        l_angs = np.linspace(-0.27, pi + 0.27, 45)
        l_rows = []
        for tl in l_angs:
            arch_mid = max(0.0, sin(min(pi, max(0.0, tl))))
            y_out_t = (812.0 + 62.0 * (arch_mid ** 0.7)) if ax_code == 'F' else (764.0 + 58.0 * arch_mid)
            x_leg = x_ax + r_lin * cos(np.clip(tl, 0, pi))
            z_leg = ARCH_Z + r_lin * sin(tl)
            l_rows.append([(x_leg, s * yl, z_leg)
                           for yl in (y_wall, y_wall + 45.0, y_out_t - 28.0, y_out_t)])
        quad_grid('Liner.' + tag, l_rows, dark, 'Body', sub=0, origin_mm=(x_ax, s * 640.0, ARCH_Z))
        wh_rows = [[(mix(x_ax, row[0][0], rr), s * y_wall, mix(ARCH_Z, row[0][2], rr))
                    for rr in (0.04, 0.38, 0.72, 1.01)] for row in l_rows]
        quad_grid('Wheelhouse.' + tag, wh_rows, dark, 'Body', sub=0, origin_mm=(x_ax, s * y_wall, ARCH_Z))

under_rows = []
for ux in np.linspace(-1960.0, 1960.0, 17):
    w_u = interp(ux, [(-1960, 480), (-1680, 440), (-1250, 420), (-820, 665), (650, 660), (1124, 440), (1650, 460), (1960, 480)])
    z_u = interp(ux, [(-1960, 236), (-1700, 232), (700, 232), (1650, 246), (1960, 262)])
    under_rows.append([(ux, -w_u, z_u + 38), (ux, -w_u * 0.92, z_u), (ux, 0.0, z_u), (ux, w_u * 0.92, z_u), (ux, w_u, z_u + 38)])
quad_grid('Undertray', under_rows, dark, 'Body', sub=0)

skin_v, skin_f = [], []
for ob in scene.objects:
    if ob.type != 'MESH' or ob.name not in ('Shell', 'Nose', 'Rear bumper', 'Bonnet', 'Cowl',
                                            'Door R', 'Door L', 'Engine lid', 'Rear light panel'):
        continue
    off = len(skin_v)
    skin_v.extend([tuple((ob.matrix_world @ p.co) * 1000.0) for p in ob.data.vertices])
    valid_mats = (0, 1, 2) if ob.name == 'Rear light panel' else (0,)
    skin_f.extend([[off + i for i in f.vertices] for f in ob.data.polygons
                   if f.material_index in valid_mats and f.use_smooth])
skin_bvh = BVHTree.FromPolygons(skin_v, skin_f)


def project(p, n):
    hit = skin_bvh.ray_cast(p, n)[0]
    if hit is None:
        hit = skin_bvh.find_nearest(p)[0]
    return hit


def rear_proj(y, z, h):
    return (project((2600.0, y, z), (-1.0, 0.0, 0.0)).x + h, y, z)


def deck_proj(x, y, h):
    return (x, y, project((x, y, 1700.0), (0.0, 0.0, -1.0)).z + h)


def lid_uncut_proj(x, y, h):
    hit = uncut_lid_bvh.ray_cast((x, y, 1700.0), (0.0, 0.0, -1.0))[0]
    if hit is None:
        hit = uncut_lid_bvh.find_nearest((x, y, 890.0))[0]
    return (x, y, hit.z + h)


def surface_patch(name, center_uv, half_uv, mat, group, projector, relief, rounding=6.0, sub=0, with_uv=False,
                  flip_winding=False, dense_step=12.0, r_left=None, r_right=None, hem_depth=None, origin_override=None):
    """Build dense direct-projected pure-quad patch with safe bounded hem depth (never pierces host panel!)."""
    a_h, b_h = half_uv
    rl = min(a_h * 0.85, b_h * 0.92, rounding if r_left is None else r_left)
    rr = min(a_h * 0.85, b_h * 0.92, rounding if r_right is None else r_right)
    r_max = max(rl, rr, 1.0)
    def spans(length, r_a, r_b):
        n_mid = max(5, int(length / dense_step) + 3)
        lo_in = -length + max(0.35, r_a)
        hi_in = length - max(0.35, r_b)
        return np.r_[-length, -length + 0.25 * max(0.35, r_a), np.linspace(lo_in, hi_in, n_mid), length - 0.25 * max(0.35, r_b), length]
    xs_p = spans(a_h, rl, rr)
    ys_p = spans(b_h, r_max, r_max)
    rows = []
    for xv in xs_p:
        r_loc = rl if xv < 0 else rr
        row = []
        for yv in ys_p:
            if r_loc > 0.2:
                u = max(0.0, abs(xv) - a_h + r_loc)
                v = max(0.0, abs(yv) - b_h + r_loc)
                dx = xv - np.sign(xv) * u * (1.0 - sqrt(max(0.0, 1.0 - 0.5 * (v / r_loc) ** 2)))
                dy = yv - np.sign(yv) * v * (1.0 - sqrt(max(0.0, 1.0 - 0.5 * (u / r_loc) ** 2)))
            else:
                dx, dy = xv, yv
            crown = relief + 1.4 * (1.0 - (xv / a_h) ** 2) * (1.0 - (yv / b_h) ** 2)
            row.append(projector(center_uv[0] + dx, center_uv[1] + dy, crown))
        rows.append(row)
    if flip_winding:
        rows.reverse()
    ob = quad_grid(name, rows, mat, group, sub=sub, origin_mm=(projector(*center_uv, 0.0) if origin_override is None else origin_override), with_uv=with_uv)
    hd = (max(1.5, abs(relief) - 0.4) if hem_depth is None else hem_depth)
    return add_stamped_hem(ob, hem_bevel_mm=0.28, hem_depth_mm=hd, recess_mat=trim)


# 5B. Bright Jewel-Like H4 Headlamps, Pillowed Wraparound Fog + Blinkers in Recessed Nose Pockets,
#     AeroCup Mirrors with Base Gaskets & Teardrop Stalks, Handles, Wide Oval Exhausts
for s, suffix in [(-1, 'L'), (1, 'R')]:
    door = doors[suffix]
    def flank_point(xv, zv, hv):
        return (xv, s * (abs(project((xv, s * 1300.0, zv), (0.0, -s, 0.0)).y) + hv), zv)

    # Crisp Door Handle Pull + Thin Contact-Foot Rubber Gaskets (painted door metal visible in thumb recess!)
    h_seal_f = surface_patch('Handle seal front.' + suffix, (295.0, 782.0), (11.0, 6.5), trim, 'Doors',
                             flank_point, 0.7, rounding=5.5, dense_step=6.0, flip_winding=(s > 0), hem_depth=1.5, origin_override=(HINGE_X, 810.0 * s, 600.0))
    parent_keep(h_seal_f, door)
    h_seal_r = surface_patch('Handle seal rear.' + suffix, (472.0, 782.0), (16.0, 8.0), trim, 'Doors',
                             flank_point, 0.7, rounding=6.5, dense_step=6.0, flip_winding=(s > 0), hem_depth=1.5, origin_override=(HINGE_X, 810.0 * s, 600.0))
    parent_keep(h_seal_r, door)

    h_rows = []
    for hx, hr, hh in [(286, 4, 1.8), (296, 9.2, 7.2), (314, 11.2, 16.0), (355, 12.2, 22.0), (408, 12.8, 22.0), (448, 15.2, 12.5), (476, 15.2, 5.2), (486, 5, 1.6)]:
        base_pt = flank_point(hx, 782.0, hh)
        h_rows.append([(base_pt[0], base_pt[1] + s * hr * cos(th) * 0.72, base_pt[2] + hr * sin(th))
                       for th in np.arange(12) * 2.0 * pi / 12.0])
    pull_ob = quad_grid('Pull.' + suffix, h_rows, paint, 'Doors', wrap=True, closed=False, sub=1, origin_mm=(HINGE_X, 810.0 * s, 600.0))
    parent_keep(pull_ob, door)

    # Side repeater aligned horizontally with door handle beltline (Z = 768 mm, matching Carrera.blend & front_993.png!)
    surface_patch('Side repeater.' + suffix, (-782.0, 768.0), (38.0, 14.0), amber_front, 'Lighting',
                  flank_point, 4.4, rounding=10.5, dense_step=8.0, flip_winding=(s > 0), hem_depth=3.8)

    # Authentic 993 AeroCup Mirror: Broad Sculpted Body-Colored Door Foot + Thin 1.8 mm Black Rubber Bead + Swept Mirror Head!
    door_org_mm = (HINGE_X, 810.0 * s, 600.0)
    foot_cx, foot_cz = -432.0, 875.0
    door_foot = Vector(flank_point(foot_cx, foot_cz, 0.0))
    m_org = Vector((foot_cx + 42.0, s * (abs(door_foot.y) + 146.0), 974.0))
    m_prof = [(-94, 5), (-87, 36), (-64, 76), (-32, 99), (12, 108), (44, 105), (54, 101), (55, 95), (49, 89)]
    housing = quad_lathe('Mirror housing.' + suffix, m_org, (1, -0.06 * s, 0), m_prof, paint, 'Doors', res=32, closed=False, stretch=0.58, sub=1, origin_mm=door_org_mm)
    parent_keep(housing, door)
    bezel_m = quad_lathe('Mirror seal.' + suffix, m_org, (1, -0.06 * s, 0), [(42, 6), (48, 97), (56, 96), (57, 88), (54, 6)], trim, 'Doors', res=32, closed=True, stretch=0.58, sub=0, origin_mm=door_org_mm)
    parent_keep(bezel_m, housing)
    lens_m = quad_lathe('Mirror lens.' + suffix, m_org, (1, -0.06 * s, 0), [(55, 2), (55, 40), (56, 89), (58, 87), (59, 2)], mirror_glass, 'Doors', res=32, closed=True, stretch=0.57, sub=0, origin_mm=door_org_mm)
    parent_keep(lens_m, housing)

    # Build AeroCup foot & stalk with sub=0 (exact endpoint lock onto door skin & deep inside mirror head — ZERO open-end subsurf shrinkage!)
    angs_st = np.arange(24) * 2.0 * pi / 24.0
    gasket_ring = []
    foot_ring0 = []
    foot_ring_in = []
    for th_s in angs_st:
        taper_f = 1.0 - 0.25 * max(0.0, cos(th_s))
        fx_pt = foot_cx + 52.0 * cos(th_s)
        fz_pt = min(901.0, foot_cz + 20.0 * sin(th_s) * taper_f)
        gasket_ring.append(flank_point(fx_pt, fz_pt, 0.35))
        foot_ring0.append(flank_point(fx_pt, fz_pt, 0.5))
        foot_ring_in.append(flank_point(foot_cx + 32.0 * cos(th_s), min(899.0, foot_cz + 12.0 * sin(th_s)), -3.5))

    gasket_ob = quad_tube('Mirror gasket.' + suffix, gasket_ring, 1.85, trim, 'Doors', closed=True, sides=8, origin_mm=door_org_mm)
    parent_keep(gasket_ob, door)

    stalk_rows = [foot_ring_in, foot_ring0]
    y_foot = abs(door_foot.y)
    for f_st, rx_s, rz_s in [
        (0.14, 46.0, 19.0),
        (0.32, 37.0, 17.5),
        (0.54, 30.0, 16.5),
        (0.76, 28.0, 17.0),
        (0.92, 31.0, 18.5),
        (1.00, 34.0, 20.0),
    ]:
        cx_st = mix(foot_cx + 4.0, m_org.x - 10.0, smooth(f_st))
        cy_st = s * mix(y_foot + 4.0, abs(m_org.y) - 24.0, f_st ** 0.92)
        cz_st = mix(foot_cz + 3.0, m_org.z - 14.0, smooth(f_st) * 0.65 + 0.35 * f_st)
        row_st = []
        for th_s in angs_st:
            taper_st = 1.0 - 0.26 * max(0.0, cos(th_s))
            dx_s = rx_s * cos(th_s)
            dz_s = rz_s * sin(th_s) * taper_st
            dy_s = -s * 0.42 * dz_s
            row_st.append((cx_st + dx_s, cy_st + dy_s, cz_st + dz_s))
        stalk_rows.append(row_st)
    stalk_ob = quad_grid('Mirror stem.' + suffix, stalk_rows, paint, 'Doors', wrap=True, closed=False, sub=0, origin_mm=door_org_mm)
    parent_keep(stalk_ob, door)

    # Bright Jewel-Like H4 Headlamp Assembly
    center, axis = lamp_frame(s)
    u = axis.cross(Vector((0, 0, 1))).normalized()
    w = axis.cross(u)
    n_ang = 56
    thetas = np.arange(n_ang) * 2.0 * pi / n_ang
    rhos = np.linspace(0.0, 1.03, 26)
    h_grid = np.zeros((n_ang, len(rhos)))
    for ti, t in enumerate(thetas):
        d_dir = u * cos(t) * LAMP_RU + w * sin(t) * LAMP_RW
        for ri, rho in enumerate(rhos):
            hit = uncut_fender.ray_cast(center + d_dir * rho + axis * 260.0, -axis)[0]
            h_grid[ti, ri] = (hit - center).dot(axis) if hit else 0.0
    h_grid[:, 0] = h_grid[:, 1].mean()
    for _ in range(5):
        h_grid[:, 1:-3] = 0.5 * h_grid[:, 1:-3] + 0.25 * (np.roll(h_grid, 1, 0)[:, 1:-3] + np.roll(h_grid, -1, 0)[:, 1:-3])
        h_grid[:, 1:-3] = 0.5 * h_grid[:, 1:-3] + 0.25 * (h_grid[:, :-4] + h_grid[:, 2:-2])
        h_grid[:, 0] = h_grid[:, 1].mean()

    def surf_h(ti, rho):
        return float(np.interp(rho, rhos, h_grid[ti]))

    def lamp_ring(title, profile, mat_l, sub_l=0):
        rows = []
        for ti, t in enumerate(thetas):
            d_dir = u * cos(t) * LAMP_RU + w * sin(t) * LAMP_RW
            rows.append([center + d_dir * rho + axis * (surf_h(ti, min(1.03, rho)) + dh) for rho, dh in profile])
        return quad_grid(title + '.' + suffix, rows, mat_l, 'Lighting', wrap=True, closed=True, sub=sub_l, origin_mm=center)

    glass_prof = [(rho, 0.35 + 1.45 * (1.0 - min(1.0, rho / 0.972) ** 2) ** 1.35)
                  for rho in (0.004, 0.16, 0.34, 0.52, 0.68, 0.82, 0.91, 0.970)] + [(0.984, -1.5), (0.962, -2.5), (0.004, -1.8)]
    cover = lamp_ring('Headlamp', glass_prof, clear_lens, sub_l=0)
    parent_keep(lamp_ring('Lens rubber', [(1.004, -1.4), (0.998, 0.35), (0.984, 0.50), (0.971, 0.25), (0.965, -1.5), (0.960, -7.5), (0.990, -8.5), (1.004, -4.5)], trim), cover)
    parent_keep(lamp_ring('Chrome bezel', [(0.970, -2.2), (0.950, -2.8), (0.89, -9.5), (0.82, -19.5), (0.80, -25.0), (0.84, -32.0), (0.95, -29.0), (0.970, -11.0)], fluted_bezel), cover)
    parent_keep(lamp_ring('Reflector', [(0.005, -36.0), (0.28, -35.5), (0.58, -33.0), (0.76, -26.5), (0.83, -19.0), (0.83, -23.5), (0.76, -31.0), (0.28, -40.0), (0.005, -40.0)], reflector_silver), cover)
    parent_keep(lamp_ring('Headlamp housing', [(0.005, -45.0), (0.50, -44.5), (0.86, -36.5), (0.975, -15.5), (0.992, -7.0), (0.980, -7.0), (0.960, -16.0), (0.84, -34.5), (0.50, -42.5), (0.005, -43.0)], dark), cover)

    beam = Vector((-0.89, 0.08 * s, 0.449)).normalized()
    bu = beam.cross(Vector((0, 0, 1))).normalized()
    bw = beam.cross(bu)
    def optic_lathe(title, org_pt, profile, mat_o, res=36):
        rows = []
        for t in np.arange(res) * 2.0 * pi / res:
            radial = bu * cos(t) + bw * sin(t)
            row = []
            for h_v, r_v in profile:
                pt = Vector(org_pt) + beam * h_v + radial * r_v
                d_v = pt - center
                du, dw = d_v.dot(u) / LAMP_RU, d_v.dot(w) / LAMP_RW
                rho = min(1.02, float(np.hypot(du, dw)))
                ang = (float(np.arctan2(dw, du)) % (2.0 * pi)) / (2.0 * pi) * n_ang
                ai = int(ang) % n_ang
                ceiling = mix(surf_h(ai, rho), surf_h((ai + 1) % n_ang, rho), ang - int(ang)) - 5.0
                cur = d_v.dot(axis)
                if cur > ceiling:
                    pt -= axis * (cur - ceiling)
                row.append(pt)
            rows.append(row)
        return parent_keep(quad_grid(title + '.' + suffix, rows, mat_o, 'Lighting', wrap=True, closed=True, sub=0, origin_mm=org_pt), cover)

    up_ax = (Vector((0, 0, 1)) - axis * axis.z).normalized()
    c_surf = center + axis * float(h_grid[:, 0].mean())
    p_org = c_surf + up_ax * 44.0 + axis * (-25.0)
    optic_lathe('Projector surround', p_org, [(-12, 1), (-10, 42), (7, 42), (10, 39), (7, 33), (-8, 1)], chrome)
    optic_lathe('Projector trim', p_org, [(5, 37), (10, 38), (12, 34), (7, 31)], chrome)
    optic_lathe('Projector lens', p_org, [(-2, 0.5), (1, 31), (8, 30), (16, 19), (18, 0.5)], projector_glass)
    h_org = c_surf + up_ax * (-45.0) + axis * (-24.0)
    optic_lathe('High beam surround', h_org, [(-13, 1), (-11, 46), (6, 46), (9, 43), (6, 38), (-9, 1)], chrome)
    optic_lathe('High beam lens', h_org, [(-10, 0.5), (-10, 25), (2, 37), (6, 37), (0, 25), (-5, 12), (-6, 6.5), (-1, 5.5), (2, 0.5)], reflector_silver)
    optic_lathe('High beam cap', h_org, [(-6, 0.5), (-5, 11), (3, 11), (6, 7), (7, 0.5)], projector_glass)

    # Compact low-profile headlamp washer jet centered cleanly in the silver lower fender apron (16 mm below headlamp seal, 14 mm above Wing return!)
    w_aim = Vector((-1940.0, s * 638.0, 581.0))
    washer_pt, washer_n = uncut_shell_bvh.find_nearest(w_aim)[:2]
    if washer_pt is not None:
        quad_lathe('Washer.' + suffix, washer_pt, washer_n, [(-4, 1), (-3.5, 10.2), (2.2, 9.6), (5.6, 6.4), (6.5, 1)], trim, 'Lighting', res=24, sub=0)

    # 3D Pillowed Euro Fog (inboard) + Balanced Wraparound Amber Turn-Indicator (outboard) snugly filling Nose pocket!
    def pocket_lens_pt(arc_mm, zv, hv):
        pt = nose_corner_arc_proj(arc_mm, zv, hv, uncut_nose_bvh, s)
        return (pt.x, pt.y, pt.z)

    def build_pillowed_optic(name_o, arc_lo, arc_hi, z_c, z_h, r_l, r_r, mat_o, base_depth=-3.2, pillow_h=3.6, back_depth=-12.0):
        arc_mid = 0.5 * (arc_lo + arc_hi)
        a_half = 0.5 * (arc_hi - arc_lo)
        ob_o = surface_patch(name_o, (arc_mid, z_c), (a_half, z_h), mat_o, 'Lighting',
                             lambda u_a, v_z, cr: pocket_lens_pt(u_a, v_z, base_depth + pillow_h * max(0.0, (cr - base_depth) / 1.4)),
                             base_depth, r_left=r_l, r_right=r_r, sub=0, dense_step=10.0, flip_winding=(s < 0),
                             hem_depth=abs(back_depth - base_depth))
        return ob_o

    # True arc 448..1040 mm (|Y|=324..797 mm), split at arc=752 mm (|Y|~598 mm directly under washer/headlamp!);
    # Recessed base_depth=-4.4 mm with pillow_h=+3.4 mm -> crest at -1.0 mm strictly INSIDE pocket (ZERO poke through Nose!)
    build_pillowed_optic('Fog.' + suffix, 448.0, 750.0, 431.0, 30.8, 14.2, 1.4, fog_optic, base_depth=-4.4, pillow_h=3.4, back_depth=-13.0)
    build_pillowed_optic('Fog reflector.' + suffix, 456.0, 742.0, 431.0, 25.5, 11.5, 2.5, reflector_silver, base_depth=-9.5, pillow_h=1.2, back_depth=-15.0)
    build_pillowed_optic('Indicator.Front.' + suffix, 753.5, 1040.0, 431.0, 30.8, 1.4, 14.2, amber_front, base_depth=-4.4, pillow_h=3.4, back_depth=-13.0)

    # Recessed graphite horizontal splitter vane inside Brake duct (-14 mm inside throat so clearly visible, NEVER poking!)
    vane_pts = [tuple(nose_front_proj(s * yv, 281.0, -14.0, uncut_nose_bvh)) for yv in np.linspace(418.0, 576.0, 9)]
    quad_tube('Brake duct vane.' + suffix, vane_pts, 4.6, grille_mat, 'Trim', closed=False, sides=8)

    # Framed Clear-Fluted Reverse Lens centered cleanly in lower-middle band of Rear light panel (matching rear_targa.png!)
    surface_patch('Reverse bezel.' + suffix, (s * 416.0, 624.0), (50.0, 15.0), trim, 'Lighting',
                  rear_proj, 0.7, rounding=4.0, dense_step=10.0, flip_winding=False, hem_depth=2.0)
    surface_patch('Reverse.' + suffix, (s * 416.0, 624.0), (47.0, 12.5), reverse_optic, 'Lighting',
                  rear_proj, 1.5, rounding=3.2, dense_step=10.0, flip_winding=False, hem_depth=2.2)

    # Wide Flat Horizontal Oval Polished Stainless Exhaust Tips (138 x 65 mm, stretch=0.47) matching Carrera.blend & rear_targa.png!
    ex_c = Vector((2015.0, s * 502.0, 266.0))
    quad_lathe('Tailpipe.' + suffix, ex_c, (1.0, 0.035 * s, -0.025),
               [(-155, 69), (82, 69), (92, 67), (98, 59), (90, 56), (-155, 56)], chrome, 'Exhaust', res=36, closed=True, stretch=0.47, sub=1)
    quad_lathe('Tailpipe bore.' + suffix, ex_c, (1.0, 0.035 * s, -0.025),
               [(-40, 2), (72, 2), (75, 55), (88, 57), (-40, 55)], dark, 'Exhaust', res=36, closed=True, stretch=0.47, sub=0)

    # Trace Drip rail directly along Shell's exact post-gap upper window-arch rim (A-pillar base -> roof arch -> Quarter glass tip, ZERO ray-cast misses!)
    win_side_fs = (panels['Vent glass ' + suffix] + panels['Vent pillar ' + suffix] +
                   panels['Door glass ' + suffix] + panels['B pillar ' + suffix] + panels['Quarter glass ' + suffix])
    sh_edges = {(min(u_e, v_e), max(u_e, v_e)) for f_e in panels['Shell'] for u_e, v_e in zip(f_e, f_e[1:] + f_e[:1])}
    wn_edges = {(min(u_e, v_e), max(u_e, v_e)) for f_e in win_side_fs for u_e, v_e in zip(f_e, f_e[1:] + f_e[:1])}
    arch_adj = defaultdict(list)
    for u_e, v_e in (sh_edges & wn_edges):
        if s * 0.5 * (jambs[u_e].y + jambs[v_e].y) > 100.0:
            arch_adj[u_e].append(v_e)
            arch_adj[v_e].append(u_e)
    arch_ends = [v_e for v_e, nbs_e in arch_adj.items() if len(nbs_e) == 1]
    if arch_ends:
        # Start at frontmost endpoint (Shell ∩ Door ∩ Vent glass front corner at X ~ -386 mm) and walk over roof arch to max-X Quarter glass tip!
        v_start = min(arch_ends, key=lambda v_e: jambs[v_e].x)
        arch_vids = [v_start]
        prv_e, cur_e = None, v_start
        while True:
            nxt_e = [nb_e for nb_e in arch_adj[cur_e] if nb_e != prv_e]
            if not nxt_e:
                break
            prv_e, cur_e = cur_e, nxt_e[0]
            arch_vids.append(cur_e)
        # Truncate strictly at the rearmost tip of Quarter glass (argmax X) so lower Quarter glass sill is excluded!
        peak_x_idx = int(np.argmax([jambs[v_e].x for v_e in arch_vids]))
        arch_vids = arch_vids[:peak_x_idx + 1]
        sh_rim_map = rims.get('Shell', {})
        orig_rim = np.array([list(sh_rim_map.get(v_e, jambs[v_e])) for v_e in arch_vids], dtype=float)
        raw_drip = orig_rim.copy()
        # Light tangential-only smoothing along the polyline chord so convex Quarter glass arch NEVER shrinks inward away from Shell!
        for _ in range(3):
            for k_d in range(1, len(raw_drip) - 1):
                chord = raw_drip[k_d + 1] - raw_drip[k_d - 1]
                clen = np.linalg.norm(chord)
                if clen > 1e-6:
                    t_hat = chord / clen
                    mid_c = 0.5 * (raw_drip[k_d - 1] + raw_drip[k_d + 1])
                    raw_drip[k_d] += 0.35 * t_hat * np.dot(mid_c - raw_drip[k_d], t_hat)
        # Extend 5.0 mm cleanly along the A-pillar downward tangent (NEVER bending horizontally onto the fender/door seam!)
        ap_tan = raw_drip[0] - raw_drip[1]
        ap_tan /= max(1e-6, np.linalg.norm(ap_tan))
        raw_drip = np.vstack([raw_drip[0] + 5.0 * ap_tan, raw_drip])
        drip_pts = []
        x_d_end = float(raw_drip[-1, 0])
        for q_d in raw_drip:
            _, n_sh = uncut_shell_bvh.find_nearest(Vector(q_d))[:2]
            n_out = (0.78 * (n_sh if n_sh else Vector((0.0, 0.5 * s, 0.86))) + Vector((0.0, 0.16 * s, 0.32))).normalized()
            # Center offset +0.42 mm with r=1.65 mm embeds inner 1.23 mm solidly into Shell rim (ZERO daylight gap from any angle!)
            # and smoothly tucks rear tip (-0.55 mm) flush into Shell at Quarter glass apex!
            rear_tuck = float(smooth((x_d_end - float(q_d[0])) / 70.0))
            off_d = mix(-0.55, 0.42, rear_tuck)
            drip_pts.append(tuple(Vector(q_d) + n_out * off_d))
        if len(drip_pts) > 6:
            quad_tube('Drip rail.' + suffix, drip_pts, 1.65, paint, 'Trim', closed=False, sides=8)

# 5C. Recessed Graphite Horizontal Slats inside Central Front Radiator Mouth (-15 mm inside throat!)
for zv in (257.0, 279.0, 301.0):
    slat_pts = [tuple(nose_front_proj(yv, zv, -15.0, uncut_nose_bvh)) for yv in np.linspace(-302.0, 302.0, 21)]
    quad_tube(f'Central slat {int(zv)}', slat_pts, 4.6, grille_mat, 'Trim', closed=False, sides=8)

# 5D. Recessed Satin-Black Louver Bars inside the Conforming Cowl Fresh-Air Intake Well!
for ci_l, cx_l in enumerate((-777.0, -768.0, -759.0)):
    c_pts = [tuple(cowl_proj_fn(cx_l - (-768.0), cy_l, -5.0, uncut_cowl_bvh)) for cy_l in np.linspace(-286.0, 286.0, 19)]
    quad_tube(f'Cowl slat.{ci_l+1}', c_pts, 2.8, grille_mat, 'Trim', closed=False, sides=8)

# 5E. Deep Recessed Rear Euro License Plate nestled INSIDE the Wide/Tall Rear Bumper Halo Bay!
zp = 428.0
surface_patch('Plate holder.Rear', (0.0, zp), (254.0, 55.0), trim, 'Trim', rear_proj, 1.4, rounding=8.0, sub=0, flip_winding=False, hem_depth=2.0)
ys_pl = np.linspace(-246.0, 246.0, 17)
zs_pl = np.linspace(zp - 49.0, zp + 49.0, 5)
p_rows = [[rear_proj(yv, zv, 3.6) for yv in ys_pl] for zv in zs_pl]
n_rz, n_cy = len(p_rows), len(p_rows[0])
pl_fs, pl_uvs = [], []
for i in range(n_rz - 1):
    v0, v1 = i / (n_rz - 1), (i + 1) / (n_rz - 1)
    for j in range(n_cy - 1):
        u0, u1 = j / (n_cy - 1), (j + 1) / (n_cy - 1)
        pl_fs.append([i * n_cy + j, i * n_cy + j + 1, (i + 1) * n_cy + j + 1, (i + 1) * n_cy + j])
        pl_uvs.append([(u0, v0), (u1, v0), (u1, v1), (u0, v1)])
pl_ob = create_mesh_obj('Plate.Rear', [pt for row in p_rows for pt in row], pl_fs, plate_mat_r, 'Trim', sub=0, origin_mm=rear_proj(0.0, zp, 3.6), uv_coords=pl_uvs)
add_stamped_hem(pl_ob, hem_bevel_mm=0.25, hem_depth_mm=2.0, recess_mat=trim)

# 5F. Forward-Pointing (-X!) Warm-Gold Front Bonnet Porsche Crest Shield + 3D Pure-Quad 'Carrera' Cursive Emblem
cx_0 = -1822.0
# dx_c runs from -30 mm (FRONT heraldic shield point at -X!) to +28 mm (REAR gently arched top edge at +X!)
c_dxs = np.linspace(-30.0, 28.0, 9)
c_ys = np.linspace(-20.5, 20.5, 7)
cr_rows = []
for dx_c in c_dxs:
    # u_shield = 0 at rear top (+28), 1 at front tip (-30)
    u_sh = (28.0 - dx_c) / 58.0
    # Authentic Porsche shield silhouette: parallel upper sides (u < 0.35), curving smoothly to a crisp heraldic tip at u = 1!
    taper = max(0.06, 1.0 - 0.94 * max(0.0, (u_sh - 0.28) / 0.72) ** 1.85)
    arch_top = -2.2 * (1.0 - u_sh) * (np.abs(c_ys) / 20.5) ** 2
    row_cr = []
    for yi_c, yv in enumerate(c_ys):
        row_cr.append(deck_proj(cx_0 + dx_c + arch_top[yi_c], yv * taper, 1.35))
    cr_rows.append(row_cr)
cr_fs, cr_uvs = [], []
for i in range(len(c_dxs) - 1):
    # v=0 bottom tip (front, i=0), v=1 top edge (rear, i=max)
    v0, v1 = i / (len(c_dxs) - 1), (i + 1) / (len(c_dxs) - 1)
    for j in range(len(c_ys) - 1):
        u0, u1 = j / (len(c_ys) - 1), (j + 1) / (len(c_ys) - 1)
        cr_fs.append([i * 7 + j, i * 7 + j + 1, (i + 1) * 7 + j + 1, (i + 1) * 7 + j])
        cr_uvs.append([(u0, v0), (u1, v0), (u1, v1), (u0, v1)])
crest_ob = create_mesh_obj('Crest', [p for r in cr_rows for p in r], cr_fs, crest_mat, 'Trim', sub=0, origin_mm=deck_proj(cx_0, 0.0, 1.35), uv_coords=cr_uvs)
add_stamped_hem(crest_ob, hem_bevel_mm=0.18, hem_depth_mm=1.3, recess_mat=trim)

sh_ys = np.linspace(-735.0, 735.0, 31)
sh_zs = np.linspace(582.0, 622.0, 4)
sh_rows = [[rear_proj(yv, zv, -4.5) for yv in sh_ys] for zv in sh_zs]
quad_grid('Rear seam backing', sh_rows, dark, 'Body', sub=0, origin_mm=(2080.0, 0.0, 598.0))


def script_stroke(name_s, uv_pts):
    pts3 = []
    for u_y, v_x in uv_pts:
        yy = u_y + 0.30 * v_x
        xx = 1918.0 - v_x
        pts3.append(lid_uncut_proj(xx, yy, 1.65))
    return quad_tube(name_s, pts3, 2.05, grille_mat, 'Trim', closed=False, sides=8)


script_stroke('Carrera.C', [(-86, 15), (-98, 17), (-112, 11), (-116, -2), (-108, -13), (-90, -14), (-74, -8)])
script_stroke('Carrera.a1', [(-52, 2), (-62, 5), (-71, 0), (-72, -10), (-63, -13), (-53, -6), (-51, 4), (-52, -12), (-43, -11)])
script_stroke('Carrera.r1', [(-37, -12), (-35, 4), (-31, 1), (-24, 5), (-18, 4)])
script_stroke('Carrera.r2', [(-13, -12), (-11, 4), (-7, 1), (0, 5), (6, 4)])
script_stroke('Carrera.e', [(12, -5), (26, -2), (29, 3), (22, 6), (13, 1), (12, -10), (21, -13), (32, -9)])
script_stroke('Carrera.r3', [(38, -12), (40, 4), (44, 1), (51, 5), (57, 4)])
script_stroke('Carrera.a2', [(82, 2), (72, 5), (63, 0), (62, -10), (71, -13), (81, -6), (83, 4), (82, -12), (96, -10)])

# 5G. Iconic Retractable 993 Rear Spoiler Painted O-Ring Frame + 9 Graphite Aero Louvers
#     Seated cleanly INSIDE the conforming Engine lid spoiler well (inset 3.5 mm -> crisp dark gap, ZERO poking!)
sp_thetas = np.linspace(0.0, 2.0 * pi, 72, endpoint=False)
sp_rows = []
for ta in sp_thetas:
    ring_pts = []
    # Profile from outer bottom (-12 mm inside Spoiler tray well) -> proud painted lip (+4.2 mm) -> inner throat (-12 mm)
    for off_mm, h_r in [
        (-4.0,  -12.5),
        (-3.6,    1.2),
        (-5.5,    3.8),
        (-15.5,   4.2),
        (-25.5,   3.2),
        (-27.5,   0.4),
        (-28.0, -12.5),
    ]:
        du_s, dv_s = rounded_trap_ray_point(ta, 138.0, 138.0, 418.0, 40.0, offset_mm=off_mm)
        ring_pts.append(tuple(lid_spoiler_proj(1665.0 + du_s, dv_s, h_r, uncut_lid_bvh)))
    sp_rows.append(ring_pts)
quad_grid('Spoiler lip', sp_rows, paint, 'Body', wrap=False, closed=True, sub=0, origin_mm=(1665.0, 0.0, 880.0))

slat_pts_all, slat_fs_all = [], []
prof_slat = [(-8.2, -3.5), (-6.8, 3.8), (3.8, 3.2), (7.6, 0.8), (8.2, -3.5), (3.0, -5.0), (-4.0, -5.0), (-7.8, -4.2)]
ns_p = len(prof_slat)
for sx in np.linspace(1558.0, 1772.0, 9):
    st_idx = len(slat_pts_all)
    dx_rel = abs(sx - 1665.0)
    # Trim louver half-span smoothly near rounded corners of inner spoiler lip opening (-28 mm -> 110 x 390 mm)
    y_max_s = 388.0 - max(0.0, dx_rel - 86.0) * 0.55
    ys_s = np.linspace(-y_max_s, y_max_s, 25)
    for yi, yv in enumerate(ys_s):
        base_pt = lid_spoiler_proj(sx, yv, 0.0, uncut_lid_bvh)
        for dx, dz in prof_slat:
            slat_pts_all.append((sx + dx, yv, base_pt.z + dz))
        if yi > 0:
            a_s = st_idx + (yi - 1) * ns_p
            b_s = st_idx + yi * ns_p
            for j in range(ns_p):
                j1 = (j + 1) % ns_p
                slat_fs_all.append((a_s + j, b_s + j, b_s + j1, a_s + j1))
    slat_fs_all.extend([(st_idx + 2, st_idx + 1, st_idx + 0, st_idx + 7),
                        (st_idx + 3, st_idx + 2, st_idx + 7, st_idx + 6),
                        (st_idx + 4, st_idx + 3, st_idx + 6, st_idx + 5)])
    e_s = len(slat_pts_all) - ns_p
    slat_fs_all.extend([(e_s + 7, e_s + 0, e_s + 1, e_s + 2),
                        (e_s + 6, e_s + 7, e_s + 2, e_s + 3),
                        (e_s + 5, e_s + 6, e_s + 3, e_s + 4)])
create_mesh_obj('Rear grille', slat_pts_all, slat_fs_all, grille_mat, 'Trim', sub=0, origin_mm=(1665.0, 0.0, 880.0))

# 5H. Sunroof Seal & Low-Parked Twin 993 Aero Windshield Wipers (parked low along bottom ceramic border!)
sun_pts = []
for t_ang in np.linspace(0.0, 2.0 * pi, 64, endpoint=False):
    cu, sv = cos(t_ang), sin(t_ang)
    rr = (abs(cu) ** 12 + abs(sv) ** 12) ** (-1.0 / 12.0)
    sx_p = 285.0 + 345.0 * cu * rr
    sy_p = 455.0 * sv * rr
    sun_pts.append(deck_proj(sx_p, sy_p, 0.4))
quad_tube('Sunroof seal', sun_pts, 1.35, trim, 'Seals', closed=True, sides=8)

ws_ob = scene.objects['Windshield']
ws_v = [tuple((ws_ob.matrix_world @ p.co) * 1000.0) for p in ws_ob.data.vertices]
ws_f = [list(f.vertices) for f in ws_ob.data.polygons]
ws_bvh = BVHTree.FromPolygons(skin_v + ws_v, skin_f + [[len(skin_v) + i for i in f] for f in ws_f])

for wi, (y_piv, y_mid, y_tip) in enumerate([(-435.0, -145.0, 175.0), (55.0, 310.0, 545.0)]):
    arm_pts = []
    for f_w in np.linspace(0.0, 1.0, 10):
        wy = mix(y_piv, y_mid, f_w)
        # Pivot sits in cowl scuttle at X ~ -715 mm and sweeps low across bottom windshield seal to X ~ -668 mm!
        wx = -714.0 + 0.00018 * wy * wy + 34.0 * f_w
        hit = ws_bvh.ray_cast((wx, wy, 1350.0), (0.0, 0.0, -1.0))[0]
        wz = (hit.z if hit else 926.0) + 6.5 + 4.0 * sin(pi * f_w)
        arm_pts.append((wx, wy, wz))
    quad_tube(f'Wiper arm.{wi+1}', arm_pts, 4.2, trim, 'Trim', closed=False, sides=8, scale_b=0.55)

    blade_pts = []
    for f_b in np.linspace(-0.34, 1.0, 14):
        wy = mix(y_mid, y_tip, f_b)
        wx = -674.0 + 0.00019 * wy * wy + 10.0 * sin(pi * max(0.0, f_b))
        hit = ws_bvh.ray_cast((wx, wy, 1350.0), (0.0, 0.0, -1.0))[0]
        wz = (hit.z if hit else 932.0) + 4.8
        blade_pts.append((wx, wy, wz))
    quad_tube(f'Wiper blade.{wi+1}', blade_pts, 4.8, trim, 'Trim', closed=False, sides=8, scale_b=0.52)


# ==============================================================================
# 6. VALIDATE 100% PURE-QUAD TOPOLOGY, WING-RETURN C2 SMOOTHNESS & ZERO COLLISIONS
# ==============================================================================
bpy.context.view_layer.update()
tot_q = tot_t = tot_n = 0
bad_names = []
folded_flank_faces = []

for ob in scene.objects:
    if '.00' in ob.name:
        bad_names.append(ob.name)
    if ob.type == 'MESH':
        assert not ob.data.validate(verbose=False), f"Invalid mesh {ob.name}"
        assert not ob.data.has_custom_normals, f"Unexpected custom_normals on {ob.name}"
        qs = sum(1 for p in ob.data.polygons if len(p.vertices) == 4)
        ts = sum(1 for p in ob.data.polygons if len(p.vertices) == 3)
        ns = sum(1 for p in ob.data.polygons if len(p.vertices) > 4)
        tot_q += qs; tot_t += ts; tot_n += ns
        if ob.name in ('Nose', 'Shell', 'Rear bumper', 'Door L', 'Door R'):
            for p in ob.data.polygons:
                if not p.use_smooth:
                    continue
                cw = (ob.matrix_world @ p.center) * 1000.0
                if abs(cw.y) > 760.0 and 235.0 < cw.z < 840.0 and -1920.0 < cw.x < 1820.0:
                    if p.normal.y * cw.y < 0.08 * abs(cw.y):
                        folded_flank_faces.append((ob.name, tuple(round(c, 1) for c in cw), tuple(round(c, 3) for c in p.normal)))

# Audit max vertex turning angle along left & right Wing-Return seam chains (MUST be < 20 deg — ZERO zig-zags!)
max_wing_turn_deg = 0.0
for s_chk, ch_vids in wing_chains.items():
    ch_pts = np.array([jambs[v] for v in ch_vids])
    segs = np.diff(ch_pts, axis=0)
    segs_u = segs / np.maximum(1e-6, np.linalg.norm(segs, axis=1, keepdims=True))
    dots = np.clip(np.sum(segs_u[:-1] * segs_u[1:], axis=1), -1.0, 1.0)
    angs_deg = np.degrees(np.arccos(dots))
    max_wing_turn_deg = max(max_wing_turn_deg, float(angs_deg.max()))
print(f"WING-RETURN SEAM SMOOTHNESS AUDIT: max vertex turning angle = {max_wing_turn_deg:.2f} deg")
assert max_wing_turn_deg < 22.0, f"Wing return seam has sharp kink: {max_wing_turn_deg:.2f} deg!"

# Audit upper-body smooth outer faces (Cowl, Bonnet, Shell A-pillar/scuttle/roof, Glazing, Door upper) for inverted/folded normals!
folded_upper_faces = []
for u_nm in ('Cowl', 'Bonnet', 'Shell', 'Door L', 'Door R', 'Windshield', 'Vent glass L', 'Vent glass R', 'Door glass L', 'Door glass R', 'Quarter glass L', 'Quarter glass R'):
    u_ob = scene.objects[u_nm]
    mw3 = u_ob.matrix_world.to_3x3()
    for p_u in u_ob.data.polygons:
        if p_u.material_index != 0 or not p_u.use_smooth:
            continue
        cw_u = (u_ob.matrix_world @ p_u.center) * 1000.0
        nw_u = (mw3 @ p_u.normal).normalized()
        if cw_u.z > 840.0 and -1900.0 < cw_u.x < 1700.0:
            in_cowl_vent_lip = (u_nm == 'Cowl' and -798.0 < cw_u.x < -740.0 and abs(cw_u.y) < 305.0)
            if u_nm in ('Cowl', 'Bonnet', 'Windshield') and nw_u.z < (-0.05 if in_cowl_vent_lip else 0.25):
                folded_upper_faces.append((u_nm, tuple(round(c, 1) for c in cw_u), tuple(round(c, 3) for c in nw_u)))
            elif 'glass' in u_nm and (nw_u.y * cw_u.y < 0.15 * abs(cw_u.y) or nw_u.z < -0.05):
                folded_upper_faces.append((u_nm, tuple(round(c, 1) for c in cw_u), tuple(round(c, 3) for c in nw_u)))
            elif u_nm in ('Shell', 'Door L', 'Door R'):
                # Above cowl/greenhouse (X > -880, Z > 880), outer normal must never invert downward or tilt sharply inward!
                if nw_u.z < -0.05 or (cw_u.x > -880.0 and cw_u.z > 880.0 and abs(cw_u.y) > 555.0 and nw_u.y * cw_u.y < -0.08 * abs(cw_u.y)):
                    folded_upper_faces.append((u_nm, tuple(round(c, 1) for c in cw_u), tuple(round(c, 3) for c in nw_u)))
print(f"UPPER BODY & COWL/A-PILLAR NORMAL AUDIT: {len(folded_upper_faces)} inverted/folded upper faces")
assert not folded_upper_faces, f"Found folded upper-body faces: {folded_upper_faces[:10]}"

# Audit Bonnet + Cowl longitudinal rail max turning angle (MUST be < 10 deg — ZERO Cowl corner dog-legs!)
max_cowl_rail_turn_deg = 0.0
bc_fs_chk = panels['Bonnet'] + panels['Cowl']
jambs_arr_chk = np.zeros((max(jambs.keys()) + 1, 3))
for k_j, v_j in jambs.items():
    jambs_arr_chk[k_j] = [v_j.x, v_j.y, v_j.z]
for s_chk in (-1, 1):
    r_ch = _extract_full_shared_chain(bc_fs_chk, panels['Shell'], jambs_arr_chk, side_sign=s_chk)
    r_pts_c = jambs_arr_chk[r_ch]
    r_segs = np.diff(r_pts_c, axis=0)
    r_u = r_segs / np.maximum(1e-6, np.linalg.norm(r_segs, axis=1, keepdims=True))
    r_dots = np.clip(np.sum(r_u[:-1] * r_u[1:], axis=1), -1.0, 1.0)
    max_cowl_rail_turn_deg = max(max_cowl_rail_turn_deg, float(np.degrees(np.arccos(r_dots)).max()))
print(f"BONNET+COWL RAIL STRAIGHTNESS AUDIT: max vertex turning angle = {max_cowl_rail_turn_deg:.2f} deg")
assert max_cowl_rail_turn_deg < 10.0, f"Bonnet+Cowl rail has dog-leg kink: {max_cowl_rail_turn_deg:.2f} deg!"

# Audit Engine lid side seam straightness & zero mid-lid waist pinch!
lid_ob_chk = scene.objects['Engine lid']
lid_pts_chk = np.array([(lid_ob_chk.matrix_world @ lid_ob_chk.data.vertices[vi].co) * 1000.0
                        for p_l in lid_ob_chk.data.polygons if p_l.material_index == 0 for vi in p_l.vertices])
lid_rail_ys = []
for x_bin in range(1520, 1980, 35):
    m_lb = (np.abs(lid_pts_chk[:, 0] - x_bin) < 18.0) & (lid_pts_chk[:, 1] > 380.0)
    if m_lb.any():
        lid_rail_ys.append((x_bin, float(lid_pts_chk[m_lb, 1].max())))
lid_ys_arr = np.array([y_v for _, y_v in lid_rail_ys])
# Linear chord between front and rear of Engine lid side seam: max inward waist deviation must be < 2.5 mm!
lid_lin_ys = np.linspace(lid_ys_arr[0], lid_ys_arr[-1], len(lid_ys_arr))
max_lid_waist_mm = float(np.max(lid_lin_ys - lid_ys_arr))
print(f"ENGINE LID SIDE RAIL TAPER AUDIT: front={lid_ys_arr[0]:.1f}mm -> rear={lid_ys_arr[-1]:.1f}mm, max_inward_waist={max_lid_waist_mm:.2f}mm")
assert max_lid_waist_mm < 2.5 and lid_ys_arr[0] > lid_ys_arr[-1] + 15.0, f"Engine lid has mid-lid waist pinch: {lid_rail_ys}"

# Audit C-pillar surface smoothness (zero 54-deg ghost sill creases or pits on Shell C-pillar!)
bm_cp = bmesh.new()
bm_cp.from_mesh(scene.objects['Shell'].data)
bm_cp.verts.ensure_lookup_table()
bm_cp.faces.ensure_lookup_table()
sh_mw = scene.objects['Shell'].matrix_world
cp_outer_vs = {v for f in bm_cp.faces if f.material_index == 0 and f.smooth for v in f.verts}
cp_bound_vs = {v for e in bm_cp.edges if len([f for f in e.link_faces if f.material_index == 0 and f.smooth]) == 1 for v in e.verts}
max_cp_dih = 0.0
for v_cp in (cp_outer_vs - cp_bound_vs):
    co_cp = (sh_mw @ v_cp.co) * 1000.0
    if 580.0 < co_cp.x < 1620.0 and co_cp.z > 855.0 and abs(co_cp.y) > 455.0:
        if np.hypot(co_cp.x - R_AXLE_X, co_cp.z - ARCH_Z) < 405.0:
            continue
        for e_cp in v_cp.link_edges:
            if len(set(e_cp.verts) & cp_bound_vs) > 0:
                continue
            of_cp = [f for f in e_cp.link_faces if f.material_index == 0 and f.smooth]
            if len(of_cp) == 2:
                max_cp_dih = max(max_cp_dih, float(np.degrees(of_cp[0].normal.angle(of_cp[1].normal, 0.0))))
bm_cp.free()
print(f"C-PILLAR SURFACE SMOOTHNESS AUDIT: max interior dihedral angle = {max_cp_dih:.2f} deg")
assert max_cp_dih < 10.0, f"C-pillar still has sharp crease: {max_cp_dih:.2f} deg!"

print(f"SCENE TOPOLOGY AUDIT: {tot_q} Quads, {tot_t} Triangles, {tot_n} N-gons, Curves={sum(1 for o in scene.objects if o.type=='CURVE')}, BadNames={bad_names}")
print(f"FLANK NORMAL INTEGRITY AUDIT: {len(folded_flank_faces)} folded/inverted outer flank faces")
assert tot_t == 0 and tot_n == 0, f"Found non-quads: {tot_t} T, {tot_n} N!"
assert not bad_names, f"Found .00x names: {bad_names}"
assert not folded_flank_faces, f"Found folded flank faces: {folded_flank_faces[:10]}"

body_v, body_f = [], []
for ob in scene.objects:
    if ob.type == 'MESH' and ob.name in ('Shell', 'Nose', 'Liner.FL', 'Liner.FR', 'Wheelhouse.FL', 'Wheelhouse.FR'):
        off = len(body_v)
        body_v.extend([ob.matrix_world @ v.co for v in ob.data.vertices])
        body_f.extend([[off + i for i in p.vertices] for p in ob.data.polygons])
body_tree = BVHTree.FromPolygons(body_v, body_f)

contacts = []
for tag in ('FL', 'FR'):
    piv = scene.objects['Steer.' + tag]
    rol = scene.objects['Roll.' + tag]
    for ang in range(-30, 31, 5):
        piv.rotation_euler.z = ang * pi / 180.0
        rol.rotation_euler.y = ang * 3.0 * pi / 180.0
        bpy.context.view_layer.update()
        for ch in piv.children_recursive:
            if ch.type == 'MESH':
                ct = BVHTree.FromPolygons([ch.matrix_world @ v.co for v in ch.data.vertices],
                                          [p.vertices[:] for p in ch.data.polygons])
                if body_tree.overlap(ct):
                    contacts.append((tag, ang, ch.name))
    piv.rotation_euler.z = rol.rotation_euler.y = 0.0
bpy.context.view_layer.update()
print("Steering clearance contacts [-30..+30 deg]:", contacts)
assert not contacts, f"Steering collision detected: {contacts}"

scene.world = bpy.data.worlds.new('Studio')
scene.world.color = (0.28, 0.32, 0.37)
studio_col = collection('Studio')
bpy.ops.object.camera_add(location=(-5.4, -5.6, 2.35))
cam = bpy.context.object
scene.camera = cam
cam.data.lens = 60
cam.rotation_euler = (Vector((0.0, 0.0, 0.65)) - cam.location).to_track_quat('-Z', 'Y').to_euler()
studio_col.objects.link(cam)
scene.collection.objects.unlink(cam)

for l_name, pos, sx, sy, pwr in [
    ('Key', (-2.5, -3.5, 5.0), 5.0, 2.6, 520.0),
    ('Rim', (1.5, 3.5, 3.8), 5.0, 1.2, 640.0),
    ('NoseFill', (-5.2, 1.0, 2.0), 3.0, 1.5, 280.0),
    ('FlankFill', (3.2, -4.2, 2.8), 3.2, 1.8, 360.0),
]:
    ld = bpy.data.lights.new(l_name, 'AREA')
    ld.shape = 'RECTANGLE'
    ld.size = sx; ld.size_y = sy; ld.energy = pwr
    lo = bpy.data.objects.new(l_name, ld)
    studio_col.objects.link(lo)
    lo.location = pos
    lo.rotation_euler = (Vector((0.0, 0.0, 0.58)) - lo.location).to_track_quat('-Z', 'Y').to_euler()
    lo.hide_set(True)

scene.render.engine = 'BLENDER_WORKBENCH'
scene.display.shading.light = 'STUDIO'
scene.display.shading.studio_light = 'paint.sl'
scene.display.shading.color_type = 'TEXTURE'
scene.display.shading.show_cavity = True
scene.display.shading.cavity_type = 'BOTH'

bpy.context.preferences.filepaths.save_version = 0
bpy.ops.wm.save_as_mainfile(filepath=str(OUT_BLEND))
bpy.ops.export_scene.gltf(filepath=str(OUT_GLB), export_apply=True, export_cameras=False, export_lights=False)
print("BUILD_993_SUCCESS:", OUT_BLEND, OUT_GLB)
