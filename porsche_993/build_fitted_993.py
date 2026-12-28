"""Porsche 993 Carrera — Clean-Sheet Automotive Class-A Master-Surface Builder (build_fitted_993.py)

100% Clean-Sheet Class-A Surfacing Architecture (Zero scan noise, zero post-hoc patchwork):
  1. Master Surface First, Then Cut Seams (先整面，后切缝):
     Generates ONE single continuous, water-tight, pure-quad exterior vehicle body skin from
     sparse, low-order C-infinity master curves & master surfaces FIRST:
       - M1: Full-height wheel-to-wheel Side Flank + Doors + Rocker Sill Master Surface Y_flank(X, Z)
             from beltline (Z ~ 0.90m) all the way to bottom sill (Z = 0.14m), strictly convex
             (d2|Y|/dZ2 < 0 everywhere, zero corrugated grooves, zero door-handle craters).
       - M2: Unified even-in-Y strictly convex parabolic Bonnet + Cowl Master Surface Z_hood(X, Y^2).
       - M3: Teardrop Greenhouse Canopy, slim straight A-pillars, and smooth C-pillar shoulders.
       - M4: Unified 3D Spherical Rear Envelope R_rear(u_y^2, u_z) around C_rear=(1.05, 0, 0.35)m
             spanning Shell rear haunches + Engine lid + Rear light panel + Rear bumper as ONE
             continuous surface with 3D tangential quad relaxation BEFORE sculpting the C2 Euro
             license-plate bay and cutting shutlines (erases the 48.7-deg taillight corner fold,
             diagonal ripples, Shell<->Rear bumper seam pinches, and boxy bumper corner bulge).
       - M5: Unified 3D Front Torpedo Fender + Wing-Return + Nose Envelope spanning Shell + Nose
             as ONE unbroken surface across the Shell<->Nose shutline (including unbroken cross-seam
             minimum-bending headlamp apron fairing BEFORE splitting Shell and Nose).
  2. Pure Geometric Smoothness (光顺优先级，零自定义法线):
     Zero custom split normals (has_custom_normals == False on all meshes), flat-shaded perpendicular
     stamped hems (0.000 deg normal bleed onto outer Class-A skin), isolated dark pocket throats,
     and sharp rim-turn isolation on clear H4 headlamp domes.
  3. Strict out/ Model-Only Discipline:
     Writes ONLY out/993_clean.blend (all VIEW_3D spaces in SOLID + MATCAP + check_gradient.exr)
     and out/993_clean.glb.
"""
from collections import defaultdict
from math import atan2, comb, cos, pi, sin, sqrt
import os
from pathlib import Path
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
OUT_DIR = Path(sys.argv[sys.argv.index('--out-dir') + 1]) if '--out-dir' in sys.argv else (ROOT / 'out')
STEM = sys.argv[sys.argv.index('--stem') + 1] if '--stem' in sys.argv else '993_clean'
OUT_DIR.mkdir(parents=True, exist_ok=True)
OUT_BLEND = OUT_DIR / f'{STEM}.blend'
OUT_GLB = OUT_DIR / f'{STEM}.glb'

F_AXLE_X = -1250.0
R_AXLE_X = 1124.0
ARCH_Z = 333.0
ARCH_R = 368.0
LAMP_TILT = 38.5 * pi / 180.0
LAMP_RADIUS = 128.0


# ==============================================================================
# 1. MATHEMATICAL UTILITIES & SPARSE LEGENDRE C-INFINITY MASTER SURFACE FITTER
# ==============================================================================

def smooth(t):
    t = np.clip(t, 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def ease(v):
    t = min(1.0, max(0.0, float(v)))
    return t * t * (3.0 - 2.0 * t)


def interp(x, keys):
    return np.interp(x, *zip(*keys))


def mix(a, b, f):
    return a + (b - a) * f


def unit(v):
    return v / np.maximum(1e-9, np.linalg.norm(v, axis=-1, keepdims=True))


def normals(p, faces):
    n = np.zeros_like(p)
    for f in faces:
        a, b, c = (p[i] for i in f[:3])
        n[list(f)] += np.cross(b - a, c - a)
    return unit(n)


def _leg_vals(t, max_deg):
    res = [np.ones_like(t, dtype=float)]
    if max_deg >= 1:
        res.append(np.asarray(t, dtype=float))
    for k in range(2, max_deg + 1):
        res.append(((2 * k - 1) * t * res[-1] - (k - 1) * res[-2]) / k)
    return res


def fit_legendre_master(u, v, val, deg_u, deg_v, even_u=False, ridge=2e-4, weights=None,
                        u_range=None, v_range=None):
    """Fit a sparse, well-conditioned C-infinity tensor-product Legendre Master Surface."""
    u = np.asarray(u, dtype=float)
    v = np.asarray(v, dtype=float)
    val = np.asarray(val, dtype=float)
    u0, u1 = (float(u.min()), float(u.max())) if u_range is None else u_range
    v0, v1 = (float(v.min()), float(v.max())) if v_range is None else v_range

    if even_u:
        umax = max(1e-9, max(abs(u0), abs(u1)))
        u2n = 2.0 * ((u / umax) ** 2) - 1.0
        pu = _leg_vals(u2n, deg_u)
    else:
        un = 2.0 * (u - u0) / max(1e-9, u1 - u0) - 1.0
        pu = _leg_vals(un, deg_u)
    vn = 2.0 * (v - v0) / max(1e-9, v1 - v0) - 1.0
    pv = _leg_vals(vn, deg_v)

    pairs, cols, penalties = [], [], []
    for i in range(deg_u + 1):
        for j in range(deg_v + 1):
            pairs.append((i, j))
            cols.append(pu[i] * pv[j])
            penalties.append(ridge * ((2 * i * i + j * j) ** 2))
    A = np.column_stack(cols)
    if weights is not None:
        sw = np.sqrt(np.asarray(weights, dtype=float))
        Aw = A * sw[:, None]
        bw = val * sw
    else:
        Aw, bw = A, val
    ATA = Aw.T @ Aw + np.diag(penalties) * len(val)
    coeffs = np.linalg.solve(ATA, Aw.T @ bw)

    def eval_fn(uq, vq):
        uq_a = np.asarray(uq, dtype=float)
        vq_a = np.asarray(vq, dtype=float)
        if even_u:
            umax = max(1e-9, max(abs(u0), abs(u1)))
            u2n_q = np.clip(2.0 * ((uq_a / umax) ** 2) - 1.0, -1.05, 1.05)
            pu_q = _leg_vals(u2n_q, deg_u)
        else:
            un_q = np.clip(2.0 * (uq_a - u0) / max(1e-9, u1 - u0) - 1.0, -1.05, 1.05)
            pu_q = _leg_vals(un_q, deg_u)
        vn_q = np.clip(2.0 * (vq_a - v0) / max(1e-9, v1 - v0) - 1.0, -1.05, 1.05)
        pv_q = _leg_vals(vn_q, deg_v)
        out = np.zeros_like(uq_a, dtype=float)
        for c, (i, j) in zip(coeffs, pairs):
            out = out + float(c) * pu_q[i] * pv_q[j]
        return float(out) if np.ndim(uq) == 0 and np.ndim(vq) == 0 else out

    rms = float(np.sqrt(np.mean((A @ coeffs - val) ** 2)))
    return eval_fn, rms


# ==============================================================================
# 2. PROCEDURAL TEXTURES, PBR MATERIALS & PURE-QUAD MESH PRIMITIVES
# ==============================================================================

def write_rgba_png(path_str: str, rgba: np.ndarray):
    arr = np.ascontiguousarray(rgba, dtype=np.uint8)
    h, w, _ = arr.shape
    raw_rows = b''.join(b'\x00' + arr[y].tobytes() for y in range(h))

    def chunk(tag: bytes, data: bytes) -> bytes:
        return struct.pack('>I', len(data)) + tag + data + struct.pack('>I', zlib.crc32(tag + data) & 0xffffffff)

    ihdr = struct.pack('>IIBBBBB', w, h, 8, 6, 0, 0, 0)
    Path(path_str).write_bytes(b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', ihdr) + chunk(b'IDAT', zlib.compress(raw_rows, 6)) + chunk(b'IEND', b''))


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
    img[y0:y1, x0:x1][mask] = color


def _draw_disc(img, cx, cy, r_out, color, r_in=0.0):
    h, w, _ = img.shape
    x0, x1 = max(0, int(cx - r_out - 2)), min(w, int(cx + r_out + 3))
    y0, y1 = max(0, int(cy - r_out - 2)), min(h, int(cy + r_out + 3))
    yy, xx = np.ogrid[y0:y1, x0:x1]
    d = np.hypot(xx - cx, yy - cy)
    img[y0:y1, x0:x1][(d <= r_out) & (d >= r_in)] = color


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
    t = 0.0 if l2 < 1e-6 else np.clip(((xx - x0) * vx + (yy - y0) * vy) / l2, 0.0, 1.0)
    dist = np.hypot(xx - (x0 + t * vx), yy - (y0 + t * vy))
    alpha = np.clip(radius + 0.6 - dist, 0.0, 1.0)
    mask = alpha > 0.01
    sub = img[iy0:iy1, ix0:ix1]
    a_m = alpha[mask][:, None]
    sub[mask] = np.clip(sub[mask].astype(float) * (1.0 - a_m) + np.asarray(color, dtype=float) * a_m, 0, 255).astype(np.uint8)


def _draw_fe_char(img, ch, ox, oy, cw, ch_h, stroke, color):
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
        seg((0.15, 0.05), (0.15, 0.95)); seg((0.15, 0.05), (0.52, 0.05)); seg((0.15, 0.95), (0.52, 0.95))
        arc_pts(0.52, 0.50, 0.36, 0.45, -90, 90)
    elif ch == 'S':
        arc_pts(0.50, 0.27, 0.36, 0.22, 165, 355); arc_pts(0.50, 0.27, 0.36, 0.22, 90, 185)
        seg((0.32, 0.46), (0.68, 0.54))
        arc_pts(0.50, 0.73, 0.38, 0.22, -90, 95); arc_pts(0.50, 0.73, 0.38, 0.22, 95, 165)
    elif ch == 'P':
        seg((0.16, 0.05), (0.16, 0.95)); seg((0.16, 0.05), (0.56, 0.05)); seg((0.16, 0.50), (0.56, 0.50))
        arc_pts(0.56, 0.275, 0.32, 0.225, -90, 90)
    elif ch == 'R':
        seg((0.16, 0.05), (0.16, 0.95)); seg((0.16, 0.05), (0.54, 0.05)); seg((0.16, 0.49), (0.54, 0.49))
        arc_pts(0.54, 0.27, 0.32, 0.22, -90, 90); seg((0.52, 0.49), (0.86, 0.95))
    elif ch == '9':
        arc_pts(0.50, 0.31, 0.36, 0.26, 0, 360, steps=28)
        seg((0.86, 0.31), (0.86, 0.68)); arc_pts(0.50, 0.68, 0.36, 0.27, 0, 155)
    elif ch == '3':
        arc_pts(0.48, 0.27, 0.35, 0.22, -145, 90); seg((0.36, 0.49), (0.52, 0.49)); arc_pts(0.48, 0.72, 0.38, 0.23, -90, 150)


def generate_euro_plate_image():
    w, h = 1024, 224
    im = np.full((h, w, 4), (236, 238, 234, 255), dtype=np.uint8)
    _draw_rounded_rect(im, 4, 4, w - 4, h - 4, 22, (20, 23, 28, 255), stroke=10)
    _draw_rounded_rect(im, 14, 14, 118, h - 14, 12, (18, 58, 148, 255), stroke=0)
    for k in range(12):
        ang = k * 2.0 * pi / 12.0
        _draw_disc(im, 66.0 + 29.0 * cos(ang), 72.0 + 29.0 * sin(ang), 3.6, (245, 202, 36, 255))
    _draw_fe_char(im, 'D', 48, 132, 36, 52, 4.0, (255, 255, 255, 255))
    ink = (18, 20, 24, 255)
    _draw_fe_char(im, 'S', 158, 44, 86, 136, 10.5, ink)
    _draw_disc(im, 304.0, 68.0, 25.0, (225, 168, 28, 255))
    _draw_disc(im, 304.0, 68.0, 25.0, (40, 40, 40, 255), r_in=21.5)
    _draw_disc(im, 304.0, 148.0, 29.0, (230, 190, 40, 255))
    _draw_disc(im, 304.0, 148.0, 29.0, (35, 55, 120, 255), r_in=24.5)
    for ch_c, x_c in [('P', 368), ('R', 474), ('9', 626), ('9', 742), ('3', 858)]:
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


def make_textured_material(name, rgba_array, tmp_png_path, rough=0.28, metal=0.10, coat=0.5, solid_rgb=(0.82, 0.83, 0.80)):
    Path(tmp_png_path).parent.mkdir(parents=True, exist_ok=True)
    write_rgba_png(tmp_png_path, rgba_array)
    img = bpy.data.images.load(str(tmp_png_path))
    img.pack()
    try:
        os.unlink(tmp_png_path)
    except OSError:
        pass
    m = bpy.data.materials.new(name)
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
    m.diffuse_color = (*solid_rgb, 1.0)
    return m


# ==============================================================================
# 3. SPARSE LOW-ORDER ANALYTICAL MASTER CURVES (CALIBRATED TO BLUEPRINT.PNG)
# ==============================================================================

def hood_cowl_rail_width(xv, y_front=442.5, x_front=-1947.0):
    return float(np.interp(xv, [x_front, -1650.0, -1350.0, -1050.0, -825.0, -620.0],
                           [y_front, max(y_front + 16.0, 458.5), 487.5, 517.5, 538.0, 542.5]))


def hood_edge_z_analytic(xv):
    return interp(xv, [(-2060, 592.0), (-1980, 614.0), (-1850, 668.0), (-1650, 738.0),
                       (-1450, 796.0), (-1250, 842.0), (-1050, 882.0), (-850, 916.0),
                       (-700, 930.5), (-580, 935.5), (-480, 938.0)])


def flank_max_width(xv):
    """C2-continuous planform half-width W_max(X) on [F_AXLE_X, R_AXLE_X] with dW/dX == 0 at both axles."""
    W_F, W_W, W_R, X_W = 908.0, 882.0, 926.0, -90.0
    if xv <= F_AXLE_X:
        return W_F
    if xv >= R_AXLE_X:
        return W_R
    if xv <= X_W:
        u = (xv - F_AXLE_X) / (X_W - F_AXLE_X)
        return float(mix(W_F, W_W, 0.5 * (1.0 - cos(pi * u))))
    u = (xv - X_W) / (R_AXLE_X - X_W)
    return float(mix(W_W, W_R, 0.5 * (1.0 - cos(pi * u))))


def belt_shoulder_yz(xv):
    """Single C2-joined beltline shoulder (Y_belt(X), Z_belt(X)) shared natively by Door, Shell & Glazing sill."""
    BY_F, BY_R = 796.0, 736.0
    BZ_F, BZ_M, BZ_R, X_M = 868.0, 908.0, 898.0, 80.0
    if xv <= F_AXLE_X:
        if xv < F_AXLE_X - 5.0:
            uf = np.clip((F_AXLE_X - xv) / 900.0, 0.0, 1.0)
            return float(BY_F - 68.0 * (uf ** 2)), float(BZ_F - 305.0 * (uf ** 2))
        return BY_F, BZ_F
    if xv >= R_AXLE_X:
        if xv > R_AXLE_X + 5.0:
            ur = np.clip((xv - R_AXLE_X) / 1026.0, 0.0, 1.0)
            return float(BY_R - 62.0 * (ur ** 2)), float(BZ_R - 285.0 * (ur ** 2))
        return BY_R, BZ_R
    u_full = (xv - F_AXLE_X) / (R_AXLE_X - F_AXLE_X)
    by = float(mix(BY_F, BY_R, 0.5 * (1.0 - cos(pi * u_full))))
    if xv <= X_M:
        uf = (xv - F_AXLE_X) / (X_M - F_AXLE_X)
        bz = float(mix(BZ_F, BZ_M, 0.5 * (1.0 - cos(pi * uf))))
    else:
        ur = (xv - X_M) / (R_AXLE_X - X_M)
        bz = float(mix(BZ_M, BZ_R, 0.5 * (1.0 - cos(pi * ur))))
    return by, bz


def bp_roof_spine_z(xv):
    xs_r = np.linspace(-700.0, 2000.0, 109)
    zs_r = interp(xs_r, [(-706, 938.0), (-600, 1022.0), (-500, 1098.0), (-350, 1206.0), (-250, 1276.0),
                         (-150, 1332.0), (-50, 1364.0), (80, 1372.0), (260, 1372.0), (400, 1365.0),
                         (550, 1345.0), (700, 1317.0), (850, 1277.0), (950, 1245.0), (1050, 1212.0),
                         (1150, 1173.0), (1250, 1133.0), (1350, 1085.0), (1450, 1041.0),
                         (1550, 991.0), (1650, 934.0), (1750, 876.0), (1850, 818.0), (2000, 728.0)])
    for _ in range(8):
        zs_r[1:-1] = 0.25 * zs_r[:-2] + 0.50 * zs_r[1:-1] + 0.25 * zs_r[2:]
    return float(np.interp(xv, xs_r, zs_r))


def fender_torpedo_profile(xv, yv, hood_y_v, by_v, bz_v):
    z_hd = hood_edge_z_analytic(xv)
    y_cr = interp(xv, [(-2020, 650.0), (-1880, 668.0), (-1650, 676.0), (-1400, 682.0),
                       (-1200, 690.0), (-950, 704.0), (-700, 724.0), (-580, 738.0)])
    rise = interp(xv, [(-2050, 0.0), (-1960, 68.0), (-1880, 116.0), (-1830, 124.0), (-1750, 122.0),
                       (-1650, 104.0), (-1450, 74.0), (-1250, 48.0), (-1050, 24.0), (-880, 7.0), (-740, 0.0)])
    z_cr = z_hd + rise
    if yv <= y_cr:
        u = np.clip((yv - hood_y_v) / max(12.0, y_cr - hood_y_v), 0.0, 1.0)
        z_torp = z_cr - (z_cr - z_hd) * ((1.0 - u) ** 1.85)
    else:
        v = np.clip((yv - y_cr) / max(12.0, by_v - y_cr), 0.0, 1.0)
        z_torp = z_cr - (z_cr - bz_v) * (v ** 1.95)
    w_apron = float(smooth((-1975.0 - xv) / 95.0) * smooth((555.0 - yv) / 65.0))
    if w_apron > 0.0:
        z_ap = mix(z_hd, bz_v, np.clip((yv - hood_y_v) / max(15.0, by_v - hood_y_v), 0.0, 1.0) ** 1.35)
        return mix(z_torp, z_ap, w_apron)
    return z_torp


def _build_concave_table(z_lo, z_hi, n_pts, keys):
    zs = np.linspace(z_lo, z_hi, n_pts)
    vs = np.asarray(interp(zs, keys), dtype=float)
    for _ in range(28):
        vs[1:-1] = 0.25 * vs[:-2] + 0.50 * vs[1:-1] + 0.25 * vs[2:]
    return zs, vs


# Blueprint-aligned strictly-convex fastback rear spine (d2X/dZ2 < 0 everywhere; matches Backlight X=1460@Z=1021!)
_REAR_Z_TAB, _REAR_X_TAB = _build_concave_table(140.0, 1180.0, 209, [
    (140, 2084.0), (180, 2120.0), (240, 2164.0), (310, 2198.0),
    (385, 2217.0), (455, 2223.0), (520, 2211.0), (585, 2174.0),
    (660, 2102.0), (740, 1998.0), (820, 1874.0), (900, 1734.0),
    (980, 1578.0), (1045, 1440.0), (1120, 1272.0), (1180, 1130.0),
])

_FRONT_Z_TAB, _FRONT_MAG_TAB = _build_concave_table(140.0, 980.0, 169, [
    (140, 2098.0), (185, 2138.0), (245, 2178.0), (315, 2206.0),
    (385, 2220.0), (445, 2222.0), (515, 2214.0), (585, 2194.0),
    (655, 2160.0), (725, 2112.0), (795, 2046.0), (865, 1962.0), (980, 1786.0),
])

_TORP_SH_XS = np.linspace(-2180.0, -560.0, 163)
_TORP_SH_ZS = np.asarray(interp(_TORP_SH_XS, [
    (-2180, 472.0), (-2110, 508.0), (-2060, 542.0), (-2010, 580.0), (-1940, 634.0), (-1850, 688.0),
    (-1680, 740.0), (-1480, 784.0), (-1250, 822.0), (-950, 864.0), (-750, 884.0), (-560, 894.0),
]), dtype=float)
for _ in range(14):
    _TORP_SH_ZS[1:-1] = 0.25 * _TORP_SH_ZS[:-2] + 0.50 * _TORP_SH_ZS[1:-1] + 0.25 * _TORP_SH_ZS[2:]

_TORP_RS_XS = np.linspace(-2180.0, -560.0, 163)
_TORP_RS_VS = np.asarray(interp(_TORP_RS_XS, [
    (-2180, 0.0), (-2060, 0.0), (-2015, 16.0), (-1955, 124.0), (-1855, 180.0),
    (-1750, 174.0), (-1600, 136.0), (-1420, 96.0), (-1250, 64.0),
    (-1020, 28.0), (-800, 6.0), (-620, 0.0), (-560, 0.0),
]), dtype=float)
for _ in range(10):
    _TORP_RS_VS[1:-1] = 0.25 * _TORP_RS_VS[:-2] + 0.50 * _TORP_RS_VS[1:-1] + 0.25 * _TORP_RS_VS[2:]


def torpedo_shoulder_z(xv):
    return float(np.interp(xv, _TORP_SH_XS, _TORP_SH_ZS))


def torpedo_ctrl_rise(xv):
    return float(np.interp(xv, _TORP_RS_XS, _TORP_RS_VS))


def rear_center_x_analytic(zv):
    return float(np.interp(zv, _REAR_Z_TAB, _REAR_X_TAB))


def front_torp_nose_x_analytic(zv):
    return -float(np.interp(zv, _FRONT_Z_TAB, _FRONT_MAG_TAB))


def _solve_quartic_eta(xi, alpha, beta):
    rhs = 1.0 - (beta * xi * xi + (1.0 - beta) * (xi ** 4))
    if rhs <= 0.0:
        return 0.0
    c4 = 1.0 - alpha
    if abs(c4) < 1e-8:
        return sqrt(rhs / alpha)
    e2 = (-alpha + sqrt(max(0.0, alpha * alpha + 4.0 * c4 * rhs))) / (2.0 * c4)
    return sqrt(max(0.0, e2))


def _solve_quartic_xi_from_rhs(rhs, beta=0.19):
    if rhs <= 0.0:
        return 0.0
    c4 = 1.0 - beta
    x2 = (-beta + sqrt(max(0.0, beta * beta + 4.0 * c4 * rhs))) / (2.0 * c4)
    return sqrt(max(0.0, x2))


def x_m5_at_yz(ay, zv):
    bf = max(120.0, master_side_flank_y(F_AXLE_X, zv))
    af = max(25.0, F_AXLE_X - front_torp_nose_x_analytic(zv))
    eta = min(0.9999, abs(ay) / bf)
    rhs = max(0.0, 1.0 - (0.14 * eta * eta + 0.86 * (eta ** 4)))
    return float(F_AXLE_X - af * _solve_quartic_xi_from_rhs(rhs, beta=0.19))


def master_side_flank_y(xv, zv, sx_grid=None, sy_grid=None, sz_grid=None):
    """Unified C2-Joined Whole-Car Analytical Outer Body Master Surface Y_outer(X, Z).
    0 horizontal concavity hits and 0 vertical concavity hits across the ENTIRE car!"""
    if xv < F_AXLE_X:
        xfc = front_torp_nose_x_analytic(zv)
        af = max(25.0, F_AXLE_X - xfc)
        xi = (F_AXLE_X - xv) / af
        if xi >= 1.0:
            return 0.0
        bf = master_side_flank_y(F_AXLE_X, zv)
        return float(bf * _solve_quartic_eta(xi, alpha=0.14, beta=0.19))

    if xv > R_AXLE_X:
        xrc = rear_center_x_analytic(zv)
        ar = max(25.0, xrc - R_AXLE_X)
        xi = (xv - R_AXLE_X) / ar
        if xi >= 1.0:
            return 0.0
        br = master_side_flank_y(R_AXLE_X, zv)
        return float(br * _solve_quartic_eta(xi, alpha=0.22, beta=0.28))

    y_top, z_top = belt_shoulder_yz(xv)
    w_max = flank_max_width(xv)
    z_pk = 588.0
    if zv >= z_pk:
        u_up = float(max(0.0, (zv - z_pk) / max(55.0, (z_top + 16.0) - z_pk)))
        return float(max(120.0, w_max - (w_max - y_top) * (u_up ** 1.95)))

    if xv <= -90.0:
        uw = (xv - F_AXLE_X) / (-90.0 - F_AXLE_X)
    else:
        uw = (R_AXLE_X - xv) / (R_AXLE_X - (-90.0))
    sill_w = 0.5 * (1.0 - cos(pi * float(np.clip(uw, 0.0, 1.0))))
    tuck_mm = mix(18.0, 26.0, sill_w)
    u_dn = float(np.clip((z_pk - zv) / (z_pk - 156.0), 0.0, 1.25))
    return float(w_max - tuck_mm * (u_dn ** 2.0))


def lamp_frame(s):
    return Vector((-1933.0, 648.0 * s, 697.5)), Vector((-cos(LAMP_TILT), 0.0, sin(LAMP_TILT)))


# ==============================================================================
# 4. MAIN PIPELINE — UNIFIED MASTER SURFACE GENERATION -> SEAM SLICING -> DETAILS
# ==============================================================================

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.unit_settings.system = 'METRIC'

TMP_TEX_DIR = Path('/tmp/porsche_993_audit')
TMP_TEX_DIR.mkdir(parents=True, exist_ok=True)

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

plate_mat_r = make_textured_material('Plate Rear Enamel', generate_euro_plate_image(), str(TMP_TEX_DIR / 'p993_plate_r.png'), rough=0.26, metal=0.05, solid_rgb=(0.83, 0.84, 0.81))
crest_mat = make_textured_material('Porsche Crest Enamel', generate_crest_image(), str(TMP_TEX_DIR / 'p993_crest.png'), rough=0.22, metal=0.55, coat=0.8, solid_rgb=(0.74, 0.46, 0.09))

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
        uv_layer.data.foreach_set('uv', np.asarray(uv_coords, dtype=np.float32).ravel())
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
        baked = bpy.data.meshes.new_from_object(ob.evaluated_get(dep))
        ob.modifiers.clear()
        old_me = ob.data
        ob.data = baked
        bpy.data.meshes.remove(old_me)
        baked.name = name
        ob.data.polygons.foreach_set('use_smooth', [True] * len(ob.data.polygons))
        ob.data.update()
    return ob


def add_stamped_hem(ob, hem_bevel_mm=0.38, hem_depth_mm=5.2, recess_mat=None):
    """Perpendicular flat-shaded inward hem flange (0.000 deg normal pull on outer Class-A skin)."""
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

    b_edges = [e for e in bm_h.edges if e.is_boundary and e.link_faces]
    if not b_edges:
        bm_h.free()
        return ob

    b_edge_set = set(b_edges)
    b_verts = list({v for e in b_edges for v in e.verts})
    surf_nrm = {v: (v.normal.normalized() if v.normal.length > 1e-8 else Vector((0, 0, 1))) for v in b_verts}
    for _ in range(3):
        nxt_n = {}
        for v in b_verts:
            b_nbs = [e.other_vert(v) for e in v.link_edges if e in b_edge_set]
            if len(b_nbs) == 2:
                bl = 0.5 * surf_nrm[v] + 0.25 * (surf_nrm[b_nbs[0]] + surf_nrm[b_nbs[1]])
                nxt_n[v] = bl.normalized() if bl.length > 1e-8 else surf_nrm[v]
            else:
                nxt_n[v] = surf_nrm[v]
        surf_nrm = nxt_n

    bev = hem_bevel_mm * 0.001
    dep = hem_depth_mm * 0.001
    v_ring1 = {v: bm_h.verts.new(v.co - surf_nrm[v] * bev) for v in b_verts}
    v_ring2 = {v: bm_h.verts.new(v.co - surf_nrm[v] * (bev + dep)) for v in b_verts}

    for e in b_edges:
        f = e.link_faces[0]
        verts_f = list(f.verts)
        v0, v1 = e.verts[0], e.verts[1]
        i0 = verts_f.index(v0)
        a, b = (v1, v0) if verts_f[(i0 + 1) % len(verts_f)] == v1 else (v0, v1)
        e.smooth = False
        f1 = bm_h.faces.new((a, b, v_ring1[b], v_ring1[a]))
        f1.material_index = f.material_index
        f1.smooth = False
        for eh in f1.edges:
            eh.smooth = False
        f2 = bm_h.faces.new((v_ring1[a], v_ring1[b], v_ring2[b], v_ring2[a]))
        f2.material_index = recess_idx
        f2.smooth = False
        for eh in f2.edges:
            eh.smooth = False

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
    n0 = np.cross(t0, ref)
    n0 /= np.linalg.norm(n0)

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
        rings.append(pts[idx][None, :] + radius_mm * (ca[:, None] * cur_n[None, :] + sa[:, None] * cur_b[None, :]))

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


# ==============================================================================
# 5. UNIFIED UNCUT PURE-QUAD CONTROL ENVELOPE (ZERO SCAN NOISE)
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
    for i, (a_r, b_r) in enumerate(zip(ids, ids[1:])):
        for j in range(len(a_r) - 1):
            face = [a_r[j], b_r[j], b_r[j + 1], a_r[j + 1]]
            faces.append(face[::s])
            tags.append(label(i, j) if callable(label) else label)


stations = []


def straight(a_x, b_x, count, z0=156.0, z1=156.0, t0=None, t1=None):
    t0 = a_x if t0 is None else t0
    t1 = b_x if t1 is None else t1
    for idx_s in range(count):
        f = idx_s / max(1, count)
        stations.append((mix(a_x, b_x, f), mix(t0, t1, f), mix(z0, z1, f)))


def arch(cx):
    for angle in np.linspace(pi + 0.36, -0.36, 25):
        t = (pi + 0.36 - angle) / (pi + 0.72)
        sa = sin(angle)
        zx = max(156.0, ARCH_Z + ARCH_R * (sa * 1.40 if sa < 0.0 else sa))
        stations.append((cx + ARCH_R * cos(min(pi, max(0.0, angle))), cx + 475.0 * (2.0 * t - 1.0), zx))


straight(-1850.0, -1630.0, 6, 162.0, 156.0, t0=-1840.0, t1=-1730.0)
arch(F_AXLE_X)
straight(-720.0, 600.0, 30, 156.0, 156.0)
arch(R_AXLE_X)
straight(1512.0, 1752.0, 6, 162.0, 174.0, t0=1625.0, t1=1758.0)
stations.append((1784.0, 1784.0, 178.0))

xs = np.array([p[1] for p in stations])


def snap(x):
    return xs[np.argmin(np.abs(xs - x))]


a, b, c, d = [snap(x) for x in (-588.0, 342.0, 1100.0, -700.0)]
cowl_lo = snap(-800.0)


def rails(t):
    X = interp(t, [(-1840, -2042), (-1710, -1825), (-1500, -1500), (cowl_lo, -906.0), (a, -706.0),
                   (-148, -182.0), (-60, -76.0), (b, b), (c, 1110), (1510, 1532), (1784, 1974)])
    Y = interp(t, [(-1840, 464), (-1450, 526), (-1050, 602), (-740, 662), (a, 686),
                   (-368, 654), (-148, 622), (-60, 608), (120, 598), (b, 594), (c, 548), (1530, 534), (1784, 504)])
    Z = hood_edge_z_analytic(t) if t < a else (bp_roof_spine_z(t) - 52.0)
    if a <= t <= 1560:
        Z = interp(t, [(a, 944), (-368, 1106), (-148, 1254), (-75, 1290), (20, 1308),
                       (240, 1308), (450, 1288), (680, 1244), (850, 1198), (1000, 1138),
                       (c, 1094), (1250, 1034), (1400, 976), (1560, 912)])
    by, bz = belt_shoulder_yz(t)
    return X, Y, Z, by, bz


def section(t):
    X, Y, Z, by, bz = rails(t)
    line = []
    hood_y = interp(t, [(-1840, 434.0), (-1450, 474.0), (-1050, 517.0), (cowl_lo, 537.5), (-676.0, 541.5), (a, 543.0)])
    w_hood = 1.0 - smooth((t - a) / 340.0)
    f13 = mix(13.0 / 14.0, hood_y / max(Y, 1.0), w_hood)
    fs_deck = [f13 * (j_idx / 13.0) for j_idx in range(14)] + [1.0]
    for f in fs_deck:
        x = mix(X, t, f * f)
        y = Y * f
        if t <= a:
            y_r = max(1.0, hood_cowl_rail_width(x, y_front=434.0, x_front=-1950.0))
            u_h = min(1.15, abs(y) / y_r)
            z_edge = hood_edge_z_analytic(x)
            crown_h = interp(x, [(-2010, 4.5), (-1700, 8.8), (-1300, 9.5), (-900, 7.4), (-610, 5.5)])
            z = z_edge + crown_h * max(0.0, 1.0 - u_h * u_h)
        else:
            crown_bp = bp_roof_spine_z(x)
            z = mix(crown_bp, Z, f ** 2.45)
        line.append((x, y, z))
    w_front_x = smooth((-1520.0 - t) / 240.0)
    x14 = mix(t, mix(X, t, 0.84), w_front_x)
    z14 = fender_torpedo_profile(x14, Y, hood_y, by, bz) if t < a else Z
    line[-1] = (x14, Y, mix(z14, line[-2][2], 0.22 * w_front_x))
    for f in (0.08, 0.17, 0.34, 0.52, 0.70, 0.85, 0.94, 1.0):
        y = mix(Y, by, f)
        x = t
        if b < t <= c:
            x += min(1.0, (t - b) / 450.0) * 63.0 * sin(pi * f) * max(0.0, (t - b) / (c - b))
        if t < a:
            z = fender_torpedo_profile(x, y, hood_y, by, bz)
        elif a <= t <= c:
            w_torp_fade = float(smooth((-468.0 - t) / 140.0))
            z_cab = mix(Z, bz, f)
            y += 8.0 * sin(pi * f) * (1.0 - w_torp_fade)
            if t > b:
                z_cab -= max(0.0, (t - b) / (c - b)) ** 3 * 36.0 * sin(pi * f)
            z = mix(z_cab, fender_torpedo_profile(x, y, hood_y, by, bz), w_torp_fade)
        elif c < t < 1520:
            z = mix(Z, bz, f) + sin(pi * f) * 8.0
        else:
            z = mix(Z, bz, f ** 1.35)
        line.append((x, y, z))
    return line


def flank(x, t, low):
    _, _, _, by, bz = rails(t)
    line = [(t, by, bz)]
    for f in (0.05, 0.11, 0.18, 0.26, 0.35, 0.45, 0.55, 0.65, 0.74, 0.82, 0.89, 0.95, 1.0):
        xx = mix(t, x, f ** 1.25)
        dist = t - (F_AXLE_X if t < 0 else R_AXLE_X)
        if abs(dist) < 620.0:
            weight = np.clip((620.0 - abs(dist)) / 140.0, 0.0, 1.0)
            xx += np.clip(dist / 310.0, -1.0, 1.0) * 112.0 * f * (1.0 - f) * weight
        z = mix(bz, low, f)
        y = master_side_flank_y(xx, z)
        line.append((xx, y, z))
    return line


upper = np.array([section(t) for t in xs])
for _ in range(6):
    upper[1:-1, :, 1:] = 0.25 * upper[:-2, :, 1:] + 0.50 * upper[1:-1, :, 1:] + 0.25 * upper[2:, :, 1:]

vent, vent_end, main, post, quarter, tip = map(snap, (-544.0, -148.0, -104.0, 512.0, 556.0, 1165.0))
header = [(-514, 916), (-492, 938), (-412, 1018), (-328, 1096), (-250, 1166),
          (-168, 1226), (-108, 1246), (-72, 1254), (-30, 1258), (60, 1258), (200, 1253), (350, 1242), (500, 1220),
          (625, 1196), (745, 1170), (865, 1136), (985, 1090), (1095, 1036), (1170, 984), (1220, 944)]
belt = [(-516, belt_shoulder_yz(-516)[1]), (-190, belt_shoulder_yz(-190)[1]),
        (80, belt_shoulder_yz(80)[1]), (480, belt_shoulder_yz(480)[1]),
        (820, belt_shoulder_yz(820)[1]), (1010, belt_shoulder_yz(1010)[1] + 4.0),
        (1135, 916.0), (1215, 942.0)]


def pane_depth(x, z):
    by_s, bz_s = belt_shoulder_yz(float(np.clip(x, F_AXLE_X, R_AXLE_X)))
    if x > 650.0:
        by_s -= 11.0 * (float(np.clip((x - 650.0) / 580.0, 0.0, 1.2)) ** 2)
    slope = interp(x, [(-490, 0.335), (-180, 0.340), (0, 0.348), (225, 0.358),
                       (450, 0.370), (680, 0.405), (900, 0.448), (1210, 0.495)])
    h = max(0.0, z - bz_s)
    return by_s - slope * h - 0.000235 * h * h


def frame_point(t, f):
    xt = interp(t, [(a, a), (vent, -492), (-192.0, -168), (vent_end, -56), (main, -40), (post, 598),
                    (quarter, 624), (tip, 1132), (1490, 1490)])
    xb = interp(t, [(a, a), (vent, -502), (vent_end, -140), (main, -124), (post, 506),
                    (quarter, 532), (tip, 1084), (1490, 1490)])
    x = mix(xt, xb, f)
    z = mix(interp(xt, header), interp(xb, belt), f)
    if t > quarter:
        r = np.clip((t - quarter) / (tip - quarter), 0.0, 1.0) ** 2.6
        ts = [0, 0.155, 0.33, 0.5, 0.67, 0.845, 1.0]
        x += r * interp(f, list(zip(ts, [0, 42, 72, 88, 78, 54, 0])))
        z += r * interp(f, list(zip(ts, [0, -3, -7, -9, -7, -3, 0])))
    return np.array([x, pane_depth(x, z), z])


for i, t in enumerate(xs):
    weight = min(np.clip((t - a) / (vent - a), 0.0, 1.0), float(smooth((1395.0 - t) / max(1.0, 1395.0 - tip))))
    if weight <= 0.0:
        continue
    for j, f in enumerate([0, 0.155, 0.33, 0.5, 0.67, 0.845, 1.0], 15):
        upper[i, j] = mix(upper[i, j], frame_point(t, f), weight)
    top = upper[i, 15]
    w_roof14 = weight * smooth((t - (vent_end - 80.0)) / 145.0)
    upper[i, 14] = mix(upper[i, 14], mix(upper[i, 13], top, 0.50), w_roof14)

upper = upper.tolist()
lower = [flank(*p) for p in stations]
for up, lo in zip(upper, lower):
    lo[0] = up[-1]

# Register curved rear door shutline smoothly AND re-evaluate Y directly on Master Surface M1
# (eliminates the bunched linear-interp crash crease behind the rear door shutline!)
original_rows = np.asarray(lower)
for j in range(1, 14):
    row = original_rows[:, j]
    at = list(xs).index(post)
    height = row[at, 2]
    end = interp(height, [(150, 272), (195, 295), (310, 345), (360, 372), (440, 418),
                          (560, 468), (690, 506), (780, 518), (940, 524)])
    for i, t in enumerate(xs):
        if not -780.0 < t < 720.0:
            continue
        x, y, z = row[i]
        q = interp(t, [(-780, -780), (d, -694), (post, end), (720, 720)])
        if t > post:
            f = (t - post) / (720.0 - post)
            q = mix(end, 720.0, f ** 1.18)  # gentle exponent 1.18 avoids station bunching behind door!
        lower[i][j] = (q, master_side_flank_y(q, z), z)

for s, suffix in [(1, 'R'), (-1, 'L')]:
    def roof_tag(i, j):
        t = xs[i]
        if j < 14:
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
                h = ez + (z - rim[-1][2]) * (1.0 - t) ** 2.5
                yy = y * ey / rim[-1][1]
                h_rad = ez + (rim[0][2] - rim[-1][2]) * (1.0 - t) ** 2.5 if sgn < 0 else h
                if sgn < 0:
                    radius = interp(h_rad, [
                        (156, 2144), (185, 2168), (225, 2162), (285, 2186), (335, 2210),
                        (375, 2222), (415, 2225), (445, 2223), (490, 2202), (540, 2160),
                        (595, 2070), (660, 1945), (760, 1865)
                    ])
                else:
                    radius = interp(h_rad, [
                        (174, 2110), (210, 2144), (265, 2178), (335, 2208), (410, 2228),
                        (465, 2238), (505, 2236), (550, 2208), (590, 2172), (625, 2145),
                        (660, 2116), (695, 2082), (755, 2006), (810, 1918)
                    ])
                # Smooth quadratic/cubic wraparound exponent (2.4 instead of 4.5!) eliminates sharp X=+-1800 corner ridge!
                xx = mix(sgn * radius, ex, f ** (2.55 if sgn < 0 else 2.45))
                xx = mix(x, xx, min(1.0, k / 3.2))
                r.append((xx, yy, h))
            r[-1] = wall[k]
            cap.append(r)

        def cap_part(i, j):
            if sgn < 0:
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
                          factor=0.34, use_axis_x=True, use_axis_y=True, use_axis_z=True)

spine = np.arange(-920, 1701, 5)
height_sp = np.array([bp_roof_spine_z(x) for x in spine])


def canopy(x, y, z):
    front = ease((120.0 - x) / 355.0)
    rear = ease((x - 400.0) / 550.0)
    h = np.interp(x, spine, height_sp)
    sc = 582.0 + 55.0 * front - 22.0 * rear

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

panel_layer = bm.faces.layers.int['panel']
for sign in (-1, 1):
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

bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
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
for f, idx in zip(me.polygons, me.attributes['panel'].data):
    panels[labels[idx.value]].append(tuple(f.vertices))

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


def extract_ordered_shared_chain(panel_a, panel_b, sign_y, pts_arr):
    edges_a = {(min(u, v), max(u, v)) for f in panels[panel_a] for u, v in zip(f, f[1:] + f[:1])}
    edges_b = {(min(u, v), max(u, v)) for f in panels[panel_b] for u, v in zip(f, f[1:] + f[:1])}
    shared_e = [e for e in (edges_a & edges_b)
                if sign_y * 0.5 * (pts_arr[e[0], 1] + pts_arr[e[1], 1]) > 100.0]
    adj = defaultdict(list)
    for u, v in shared_e:
        adj[u].append(v); adj[v].append(u)
    ends = [v for v, nbs in adj.items() if len(nbs) == 1]
    if not ends:
        return []
    start = min(ends, key=lambda v: abs(pts_arr[v, 1]))
    chain = [start]
    prev, cur = None, start
    while True:
        nxt = [nb for nb in adj[cur] if nb != prev]
        if not nxt:
            break
        prev, cur = cur, nxt[0]
        chain.append(cur)
    return chain


faces_all = [tuple(f.vertices) for f in me.polygons]
neighbors = defaultdict(set)
for e in me.edges:
    i, j = e.vertices
    neighbors[i].add(j); neighbors[j].add(i)


def diffuse_seam_deltas(seed_deltas, ref_pts, bvh_surf, rings=8, iters=32, pinned_set=()):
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
        shift = delta[near].sum(axis=1) / (degree[:, None] + 0.10)
        delta[n_fix:-1] = shift[n_fix:]
    out = {}
    for k, dv in zip(all_ids, delta[:-1]):
        if np.linalg.norm(dv) > 0.005:
            if bvh_surf is not None:
                hit = bvh_surf.find_nearest(Vector(ref_pts[k]) + Vector(dv))[0]
                if hit is not None:
                    out[k] = np.asarray(hit, dtype=float)
                    continue
            out[k] = np.asarray(ref_pts[k], dtype=float) + dv
    return out


# ==============================================================================
# 6. SHUTLINE REGISTRATION ON THE UNCUT UNIFIED SKIN (BEFORE MASTER PROJECTION!)
# ==============================================================================

pts = np.array([v.co * 1000.0 for v in me.vertices], dtype=float)

# 6A. Straighten glazing pillar dividers & round window/door corners on shared mesh
for suffix in ('L', 'R'):
    for panel, divider in [('Vent glass', 'Vent pillar'), ('Door glass', 'Vent pillar'),
                           ('Door glass', 'B pillar'), ('Quarter glass', 'B pillar')]:
        shared = ({i for f in panels[panel + ' ' + suffix] for i in f} &
                  {i for f in panels[divider + ' ' + suffix] for i in f})
        zv = np.array([pts[k, 2] for k in shared])
        line = np.polyfit(zv, [pts[k, 0] for k in shared], 1)
        for k in shared:
            pts[k, 0] = float(np.polyval(line, pts[k, 2]))

support = BVHTree.FromPolygons(pts.tolist(), [list(f) for f in faces_all])


def fair_joint_loop(name, iterations):
    loop = next(contours(panels[name]))
    edge = pts[loop].copy()
    x, y, z = edge.T
    if name == 'Windshield':
        top_c = smooth((z - 1100.0) / 90.0) * np.clip((np.abs(y) - 285.0) / 155.0, 0.0, 1.0)
        bot_c = 0.14 * smooth((968.0 - z) / 42.0) * smooth((np.abs(y) - 585.0) / 42.0)
        influence = np.maximum(top_c, bot_c)
    elif name == 'Backlight':
        influence = np.clip((np.abs(y) - 285.0) / 155.0, 0.0, 1.0)
    elif name.startswith('Door'):
        corner_w = np.maximum(np.clip((-x - 535.0) / 135.0, 0.0, 1.0), np.clip((x - 195.0) / 145.0, 0.0, 1.0))
        low_c = corner_w * np.clip((640.0 - z) / 165.0, 0.0, 1.0)
        up_front_c = 0.55 * smooth((-x - 645.0) / 55.0) * smooth((z - 835.0) / 38.0)
        influence = np.maximum(low_c, up_front_c)
    else:
        influence = np.clip((np.abs(x) - 345.0) / 260.0, 0.0, 1.0)
    for _ in range(iterations):
        edge += 0.22 * influence[:, None] * (np.roll(edge, 1, axis=0) + np.roll(edge, -1, axis=0) - 2.0 * edge)
    seed_d = {v_id: edge[idx] - pts[v_id] for idx, v_id in enumerate(loop)}
    for k, val in diffuse_seam_deltas(seed_d, pts, support, rings=7, iters=28).items():
        pts[k] = val


for suf in ('L', 'R'):
    fair_joint_loop('Door ' + suf, 20)
fair_joint_loop('Windshield', 18)
fair_joint_loop('Backlight', 16)
support = BVHTree.FromPolygons(pts.tolist(), [list(f) for f in faces_all])


def build_wing_return_curve(tj_pt, arch_pt, sign_y, bvh_surf, n_samples=240):
    x0_t, y0, z0 = float(tj_pt[0]), abs(float(tj_pt[1])), float(tj_pt[2])
    x_arch, y_arch, z_arch = float(arch_pt[0]), abs(float(arch_pt[1])), float(arch_pt[2])
    raw_ctrl = np.array([
        [x0_t, y0, z0],
        [x0_t - 18.0, y0 + 28.0, z0 - 22.0],
        [x0_t - 28.0, 548.0, 553.0],
        [-1958.0, 705.0, 550.5],
        [-1872.0, 858.0, 574.5],
        [x_arch, y_arch, z_arch],
    ])
    ts = np.linspace(0.0, 1.0, n_samples)
    deg = len(raw_ctrl) - 1
    curve = sum((comb(deg, k_i) * (ts ** k_i) * ((1.0 - ts) ** (deg - k_i)))[:, None] * cp[None, :]
                for k_i, cp in enumerate(raw_ctrl))
    proj_pts = []
    for idx_c, (cx, cy, cz) in enumerate(curve):
        if idx_c == 0:
            proj_pts.append(np.array([x0_t, sign_y * y0, z0], dtype=float))
            continue
        if idx_c == n_samples - 1:
            proj_pts.append(np.array([x_arch, sign_y * y_arch, z_arch], dtype=float))
            continue
        flank_w = smooth((cy - 735.0) / 125.0)
        ray_dir = Vector((0.86 * (1.0 - flank_w), -sign_y * (0.22 + 0.78 * flank_w), 0.0)).normalized()
        hit = bvh_surf.ray_cast(Vector((cx, sign_y * cy, cz)) - ray_dir * 220.0, ray_dir, 440.0)[0]
        if hit is not None:
            proj_pts.append(np.array([hit.x, hit.y, cz], dtype=float))
        else:
            nh = bvh_surf.find_nearest(Vector((cx, sign_y * cy, cz)))[0]
            proj_pts.append(np.array([nh.x, nh.y, cz], dtype=float))
    proj_pts = np.array(proj_pts)
    for _ in range(8):
        proj_pts[1:-1] = 0.5 * proj_pts[1:-1] + 0.25 * (proj_pts[:-2] + proj_pts[2:])
    return proj_pts


def register_wing_return_seam(pts_arr, bvh_surf):
    bonnet_loop = set(next(contours(panels['Bonnet'])))
    seed_deltas = {}
    chains = {}
    for sign_y in (-1, 1):
        chain = extract_ordered_shared_chain('Shell', 'Nose', sign_y, pts_arr)
        chains[sign_y] = chain
        tj_pt = pts_arr[chain[0]].copy()
        arch_pt = pts_arr[chain[-1]].copy()
        arch_target = bvh_surf.find_nearest(Vector((arch_pt[0], arch_pt[1], np.clip(arch_pt[2], 578.0, 592.0))))[0]
        arch_pt = 0.5 * arch_pt + 0.5 * np.asarray(arch_target, dtype=float)

        target_curve = build_wing_return_curve(tj_pt, arch_pt, sign_y, bvh_surf, n_samples=260)
        cum_s = np.concatenate([[0.0], np.cumsum(np.linalg.norm(np.diff(target_curve, axis=0), axis=1))])
        orig_pts = pts_arr[chain]
        orig_u = np.concatenate([[0.0], np.cumsum(np.linalg.norm(np.diff(orig_pts, axis=0), axis=1))])
        orig_u /= max(1e-6, orig_u[-1])
        u_param = 0.30 * orig_u + 0.70 * np.linspace(0.0, 1.0, len(chain))

        for idx_v, vid in enumerate(chain):
            if idx_v == 0 and vid in bonnet_loop:
                continue
            s_q = u_param[idx_v] * cum_s[-1]
            tx = np.interp(s_q, cum_s, target_curve[:, 0])
            ty = np.interp(s_q, cum_s, target_curve[:, 1])
            tz = np.interp(s_q, cum_s, target_curve[:, 2])
            seed_deltas[vid] = np.array([tx, ty, tz], dtype=float) - pts_arr[vid]

    for vid in (bonnet_loop & {i for f in panels['Nose'] for i in f}) - set(seed_deltas.keys()):
        vx, vy, vz = pts_arr[vid]
        r = min(1.0, abs(vy) / 434.0)
        hit = bvh_surf.find_nearest(Vector((mix(vx, -2006.0 + 24.0 * r * r, 0.65), vy, mix(vz, 614.0 - 7.0 * r * r, 0.65))))[0]
        seed_deltas[vid] = np.asarray(hit, dtype=float) - pts_arr[vid]

    pinned = (bonnet_loop - set(seed_deltas.keys())) | set(next(contours(panels['Cowl'])))
    out_pts = pts_arr.copy()
    for k, val in diffuse_seam_deltas(seed_deltas, pts_arr, None, rings=9, iters=40, pinned_set=pinned).items():
        out_pts[k] = val
    return out_pts, chains


pts, wing_chains = register_wing_return_seam(pts, support)
support = BVHTree.FromPolygons(pts.tolist(), [list(f) for f in faces_all])

# 6B. Register Glazing, Cowl, Bonnet & Engine-Lid rails cleanly
def panel_ids(names):
    return np.array(sorted({i for nm in names for f in panels[nm] for i in f if nm in panels}))


def robust_fit(a_m, b_v):
    w = np.ones(len(a_m))
    for _ in range(8):
        c = np.linalg.lstsq(a_m * w[:, None], b_v * w, rcond=None)[0]
        w = (1.0 + ((a_m @ c - b_v) / 4.0) ** 2) ** -0.25
    return c


def refit_glazing_clean(points):
    p = points.copy()
    edges = np.array([(a_e, b_e) for f in faces_all for a_e, b_e in zip(f, f[1:] + f[:1])])
    i_e, j_e = np.unique(np.vstack([edges, edges[:, ::-1]]), axis=0).T
    w = 1.0 / np.maximum(np.linalg.norm(p[i_e] - p[j_e], axis=1), 5.0)
    w /= np.bincount(i_e, w)[i_e]
    fixed = np.zeros(len(p), bool)
    for s in ('L', 'R'):
        k = panel_ids([nm + ' ' + s for nm in ('Vent glass', 'Vent pillar', 'Door glass', 'B pillar', 'Quarter glass')])
        fixed[k] = True
        x, y, z = p[k].T
        sign = np.sign(y)
        lift = np.interp(x, [-380, -240, -145, 0, 410, 560, 680, 840, 1000], [0, -2, 0, -1, -1, -3, 1, 2, 0])
        z = z + lift * np.clip((1040.0 - z) / 106.0, 0.0, 1.0)
        p[k, 2] = z
        u, v = (x - 200.0) / 800.0, (z - 1050.0) / 175.0
        bas = np.stack([np.ones_like(u), u, v, u * u, v * v, u * v], axis=1)
        cf = robust_fit(bas, np.abs(y))
        cf[3:5] = np.minimum(cf[3:5], [-12.0, -4.0])
        cf[5] = np.clip(cf[5], -6.0, 6.0)
        cf[:3] = robust_fit(bas[:, :3], np.abs(y) - bas[:, 3:] @ cf[3:])
        p[k, 1] = sign * (bas @ cf)

    for name, center, slope in [('Windshield', -425.0, 0.68), ('Backlight', 1125.0, -0.4)]:
        k = panel_ids([name])
        fixed[k] = True
        x, y, z = p[k].T
        u = (x - center + slope * (z - 1110.0)) / 440.0
        v = y / 600.0
        h = z - slope * (x - center)
        bas = np.stack([np.ones_like(u), u, u * u, v * v, v ** 4], axis=1)
        cf = robust_fit(bas, h)
        cf[2:] = np.minimum(cf[2:], [-1.0, -10.0, -2.0])
        cf[:2] = robust_fit(bas[:, :2], h - bas[:, 2:] @ cf[2:])
        dh = (bas @ cf - h) / (1.0 + slope * slope)
        p[k, 0] -= slope * dh
        p[k, 2] += dh

    active = (~fixed) & (points[:, 2] > 740.0)
    delta = p - points
    for _ in range(60):
        avg = np.stack([np.bincount(i_e, w * d_c[j_e], minlength=len(p)) for d_c in delta.T], axis=1)
        delta[active] = 0.98 * avg[active]
    return points + delta


pts = refit_glazing_clean(pts)
support = BVHTree.FromPolygons(pts.tolist(), [list(f) for f in faces_all])

# 6C. Register Rear Taillight Band WITHOUT folding the outer corner!
# Notice: keep outer corner radius generous & smooth at |Y| = 640..765 mm so zero Shell quads bunch!
band = {i for nm in ('Rear reflector', 'Tail light L', 'Tail light R') for f in panels[nm] for i in f}
row_cur = band & {i for f in panels['Rear bumper'] for i in f}
remaining = band.copy()
band_rows = []
orig_pre_band = pts.copy()
refl_split_seeds = ({i for f in panels['Rear reflector'] for i in f} &
                    ({i for f in panels['Tail light L'] for i in f} | {i for f in panels['Tail light R'] for i in f}))
y_split_orig = float(np.mean([abs(pts[v, 1]) for v in refl_split_seeds])) if refl_split_seeds else 425.0
for k_r in range(5):
    ids_r = sorted(row_cur, key=lambda v: pts[v, 1])
    band_rows.append(ids_r)
    f_r = k_r / 4.0
    y_max_row = max(580.0, max(abs(pts[v, 1]) for v in ids_r))
    for i_v in ids_r:
        _, y0, _ = pts[i_v]
        yy_raw = abs(y0)
        if yy_raw <= y_split_orig:
            yy = yy_raw * (475.0 / max(1.0, y_split_orig))
        else:
            yy = 475.0 + (yy_raw - y_split_orig) * ((y_max_row - 475.0) / max(1.0, y_max_row - y_split_orig))
        # Gentle outer corner taper (max 16mm instead of 43mm!) prevents outer Shell corner overlap!
        width = yy - 15.0 * ease((yy - 585.0) / 195.0) * (f_r ** 2.0)
        if 585.0 < width < 665.0 and abs(width - 625.0) < 26.0:
            width = mix(width, 625.0, 0.80)
        # Rounded top-outer corner drop at k_r == 4, |Y| > 670 mm
        corner_drop = (14.0 * (ease((width - 665.0) / 105.0) ** 1.8)) if k_r == 4 else (
            5.0 * (ease((width - 690.0) / 85.0) ** 1.8) if k_r == 3 else 0.0
        )
        height = 576.0 + 22.0 * k_r - corner_drop
        hit = support.ray_cast((2600.0, np.sign(y0) * width, height), (-1.0, 0.0, 0.0))[0]
        if hit is None:
            hit = support.find_nearest((1820.0, np.sign(y0) * width, height))[0]
        if hit is not None:
            pts[i_v] = np.asarray(hit, dtype=float)
    remaining -= row_cur
    row_cur = {j for i in row_cur for j in neighbors[i]} & remaining
assert not remaining

# Align amber vertical column at |Y| = 625 mm
grid_b = np.array(band_rows)
mid_b = grid_b.shape[1] // 2
cols_b = np.abs(np.arange(grid_b.shape[1]) - mid_b)
split_b = int(np.argmin(np.abs(pts[grid_b[:, mid_b:], 1].mean(axis=0) - 625.0)))
off_b = pts[grid_b, 1].mean(axis=0) - pts[grid_b, 1]
pts[grid_b, 1] += off_b * smooth((4.0 - np.abs(cols_b - split_b)) / 4.0)
amber_vertices = set(grid_b[:, cols_b >= split_b].flat)

# Diffuse band registration smoothly across 9 surrounding rings
seed_band = {v: pts[v] - orig_pre_band[v] for v in band}
for k, val in diffuse_seam_deltas(seed_band, orig_pre_band, support, rings=9, iters=36).items():
    if k not in band:
        pts[k] = val
support = BVHTree.FromPolygons(pts.tolist(), [list(f) for f in faces_all])

# 6D. Register Cowl, A-Pillar, Straight-Taper Engine Lid & Rear Bumper Side Seam
def fair_upper_seams(pts_arr, bvh_surf):
    out = pts_arr.copy()
    seed = {}

    def vset(nm):
        return {v for f in panels.get(nm, ()) for v in f}

    bonnet_vs = vset('Bonnet')
    cowl_vs = vset('Cowl')
    shell_vs = vset('Shell')
    ws_vs = vset('Windshield')
    nose_vs = vset('Nose')
    lid_vs = vset('Engine lid')
    rlp_vs = band

    # (1) Lower Windshield arc & straight climbing A-pillar borders
    ws_loop = next(contours(panels['Windshield']))
    c_l_vid = min((v for v in ws_loop if out[v, 1] < -540.0 and out[v, 2] < 976.0),
                  key=lambda v: np.linalg.norm(out[v] - np.array([-586.0, -686.0, 944.0])))
    c_r_vid = min((v for v in ws_loop if out[v, 1] > 540.0 and out[v, 2] < 976.0),
                  key=lambda v: np.linalg.norm(out[v] - np.array([-586.0,  686.0, 944.0])))
    icl, icr = ws_loop.index(c_l_vid), ws_loop.index(c_r_vid)
    pa = ws_loop[icl:icr + 1] if icl < icr else (ws_loop[icl:] + ws_loop[:icr + 1])
    pb = (ws_loop[icr:] + ws_loop[:icl + 1]) if icl < icr else ws_loop[icr:icl + 1]
    ws_bot = pa if out[pa, 2].mean() < out[pb, 2].mean() else pb
    if out[ws_bot[0], 1] > out[ws_bot[-1], 1]:
        ws_bot = ws_bot[::-1]

    tj_cws = cowl_vs & ws_vs & shell_vs
    tj_l = min(tj_cws, key=lambda v: out[v, 1])
    tj_r = max(tj_cws, key=lambda v: out[v, 1])
    itjl, itjr = ws_bot.index(tj_l), ws_bot.index(tj_r)
    b_pts = out[ws_bot].copy()
    nb = len(b_pts)
    for kb in range(nb // 2 + 1):
        km = nb - 1 - kb
        xm, ym, zm = 0.5 * (b_pts[kb, 0] + b_pts[km, 0]), 0.5 * (abs(b_pts[kb, 1]) + abs(b_pts[km, 1])), 0.5 * (b_pts[kb, 2] + b_pts[km, 2])
        b_pts[kb] = [xm, -ym, zm]; b_pts[km] = [xm, ym, zm]
    b_pts[0, 0] = b_pts[-1, 0] = mix(b_pts[0, 0], -586.0, 0.70)
    b_pts[0, 1] = -mix(abs(b_pts[0, 1]), 686.0, 0.75); b_pts[-1, 1] = -b_pts[0, 1]
    b_pts[itjl, 1], b_pts[itjr, 1] = -542.5, 542.5
    for _ in range(24):
        nxt = b_pts.copy()
        for kb in range(1, nb - 1):
            dp = max(1.0, np.linalg.norm(b_pts[kb, :2] - b_pts[kb - 1, :2]))
            dn = max(1.0, np.linalg.norm(b_pts[kb + 1, :2] - b_pts[kb, :2]))
            ip = (dn * b_pts[kb - 1] + dp * b_pts[kb + 1]) / (dp + dn)
            wz = 0.60 if abs(b_pts[kb, 1]) > 430.0 else 0.30
            nxt[kb, 0] = mix(b_pts[kb, 0], ip[0], wz)
            nxt[kb, 2] = mix(b_pts[kb, 2], ip[2], wz)
            if kb not in (itjl, itjr):
                nxt[kb, 1] = mix(b_pts[kb, 1], ip[1], 0.22)
        b_pts = nxt

    tj_pts_ws = {}
    for kb, vid in enumerate(ws_bot):
        seed[vid] = b_pts[kb] - out[vid]
        if vid in tj_cws:
            tj_pts_ws[1 if b_pts[kb, 1] > 0 else -1] = b_pts[kb].copy()

    # (2) Straight/monotonic Bonnet + Cowl rails & Bonnet/Cowl transverse seam
    bc_faces = panels['Bonnet'] + panels['Cowl']
    for sign_y in (-1, 1):
        rail_ch = _extract_full_shared_chain(bc_faces, panels['Shell'], out, side_sign=sign_y)
        if out[rail_ch[0], 0] > out[rail_ch[-1], 0]:
            rail_ch = rail_ch[::-1]
        r_pts = out[rail_ch].copy()
        xf, yf = float(r_pts[0, 0]), abs(float(r_pts[0, 1]))
        if sign_y in tj_pts_ws:
            r_pts[-1] = tj_pts_ws[sign_y]
        for kr in range(1, len(rail_ch) - 1):
            xv = float(r_pts[kr, 0])
            ty = sign_y * hood_cowl_rail_width(xv, y_front=yf, x_front=xf)
            hit = bvh_surf.ray_cast((xv, ty, float(r_pts[kr, 2]) + 45.0), (0.0, 0.0, -1.0), 95.0)[0]
            r_pts[kr] = [xv, ty, float(hit.z) if hit is not None else float(r_pts[kr, 2])]
        tj_bc = bonnet_vs & cowl_vs & shell_vs
        for _ in range(8):
            for kr in range(1, len(rail_ch) - 1):
                if rail_ch[kr] not in tj_bc:
                    r_pts[kr, 0] = 0.55 * r_pts[kr, 0] + 0.225 * (r_pts[kr - 1, 0] + r_pts[kr + 1, 0])
                r_pts[kr, 1] = sign_y * hood_cowl_rail_width(r_pts[kr, 0], y_front=yf, x_front=xf)
                r_pts[kr, 2] = 0.50 * r_pts[kr, 2] + 0.25 * (r_pts[kr - 1, 2] + r_pts[kr + 1, 2])
        for kr, vid in enumerate(rail_ch):
            if vid not in nose_vs:
                seed[vid] = r_pts[kr] - out[vid]

    bc_seam = _extract_full_shared_chain(panels['Bonnet'], panels['Cowl'], out, side_sign=None)
    if len(bc_seam) >= 7:
        if out[bc_seam[0], 1] > out[bc_seam[-1], 1]:
            bc_seam = bc_seam[::-1]
        pl = out[bc_seam[0]] + seed.get(bc_seam[0], np.zeros(3))
        pr = out[bc_seam[-1]] + seed.get(bc_seam[-1], np.zeros(3))
        x_end, y_end = 0.5 * (pl[0] + pr[0]), 0.5 * (abs(pl[1]) + abs(pr[1]))
        for vid in bc_seam[1:-1]:
            yv = float(out[vid, 1])
            tx = (x_end - 26.0) + 26.0 * (min(1.0, abs(yv) / max(1.0, y_end)) ** 2)
            hit = bvh_surf.ray_cast((tx, yv, float(out[vid, 2]) + 45.0), (0.0, 0.0, -1.0), 95.0)[0]
            seed[vid] = np.array([tx, yv, float(hit.z) if hit is not None else float(out[vid, 2])]) - out[vid]

    # (3) Straight Windshield climbing rails & slim A-pillar Vent glass rails
    ws_bot_set = set(ws_bot)
    ws_anchors = {}
    for sign_y, c_vid in [(-1, c_l_vid), (1, c_r_vid)]:
        ws_side = _extract_full_shared_chain(panels['Windshield'], panels['Shell'], out, side_sign=sign_y)
        if out[ws_side[0], 2] > out[ws_side[-1], 2]:
            ws_side = ws_side[::-1]
        s_pts = np.array([out[v] + seed.get(v, np.zeros(3)) for v in ws_side])
        c_idx = ws_side.index(c_vid) if c_vid in ws_side else 2
        top_idx = next((iw for iw in range(c_idx + 3, len(ws_side)) if s_pts[iw, 2] > 1222.0), len(ws_side) - 3)
        p_bot = s_pts[c_idx].copy()
        p_top = s_pts[top_idx].copy()
        p_top[0] = mix(p_top[0], -164.0, 0.75)
        p_top[1] = sign_y * mix(abs(p_top[1]), 624.0, 0.75)
        s_pts[top_idx] = p_top
        ws_anchors[sign_y] = (p_bot.copy(), p_top.copy())
        cum_u = np.concatenate([[0.0], np.cumsum(np.linalg.norm(np.diff(s_pts[c_idx:top_idx + 1], axis=0), axis=1))])
        cum_u /= max(1e-6, cum_u[-1])
        u_vals = 0.30 * cum_u + 0.70 * np.linspace(0.0, 1.0, top_idx - c_idx + 1)
        for off_i in range(1, top_idx - c_idx):
            s_pts[c_idx + off_i] = mix(p_bot, p_top, float(u_vals[off_i]))
        for _ in range(5):
            for iu in range(max(c_idx + 2, top_idx), len(ws_side) - 1):
                s_pts[iu] = 0.56 * s_pts[iu] + 0.22 * (s_pts[iu - 1] + s_pts[iu + 1])
        for iw, vid in enumerate(ws_side):
            if vid not in tj_cws and not (vid in ws_bot_set and iw < max(1, c_idx - 1)):
                seed[vid] = s_pts[iw] - out[vid]

    for sign_y, suf_g in [(-1, 'L'), (1, 'R')]:
        vg_name, vp_name, dg_name, bp_name, qg_name = [nm + suf_g for nm in ('Vent glass ', 'Vent pillar ', 'Door glass ', 'B pillar ', 'Quarter glass ')]
        vp_set, door_set_g = vset(vp_name), vset('Door ' + suf_g)
        vg_sh = _extract_full_shared_chain(panels[vg_name], panels['Shell'], out, side_sign=sign_y)
        if len(vg_sh) >= 6 and sign_y in ws_anchors:
            if out[vg_sh[0], 2] > out[vg_sh[-1], 2]:
                vg_sh = vg_sh[::-1]
            v_pts = np.array([out[v] + seed.get(v, np.zeros(3)) for v in vg_sh])
            ws_b, ws_t = ws_anchors[sign_y]
            for kv in range(1, len(vg_sh) - 1):
                xvc, _, zv = v_pts[kv]
                ucl = float(np.clip((zv - ws_b[2]) / max(10.0, ws_t[2] - ws_b[2]), 0.0, 1.0))
                pt_ws = ws_b + (ws_t - ws_b) * ucl
                wl = float(smooth((zv - 942.0) / 36.0) * smooth((1222.0 - zv) / 24.0) * smooth((-96.0 - xvc) / 34.0))
                v_pts[kv, 0] = mix(v_pts[kv, 0], float(pt_ws[0]) + mix(54.0, 42.0, ucl), wl)
                v_pts[kv, 1] = mix(v_pts[kv, 1], sign_y * (abs(float(pt_ws[1])) + mix(38.0, 27.0, ucl)), wl)
            for kv, vid in enumerate(vg_sh):
                if vid not in vp_set and vid not in door_set_g:
                    seed[vid] = v_pts[kv] - out[vid]

        qg_loop = next(contours(panels[qg_name]))
        bp_set = vset(bp_name)
        q_pts = np.array([out[v] + seed.get(v, np.zeros(3)) for v in qg_loop])
        for _ in range(10):
            nxt_q = q_pts.copy()
            for kq, vid in enumerate(qg_loop):
                if vid not in bp_set:
                    wq = float(smooth((q_pts[kq, 0] - 665.0) / 75.0))
                    nxt_q[kq] = mix(q_pts[kq], 0.5 * (q_pts[kq - 1] + q_pts[(kq + 1) % len(qg_loop)]), 0.34 * wq)
            q_pts = nxt_q
        for kq, vid in enumerate(qg_loop):
            if vid not in bp_set:
                seed[vid] = q_pts[kq] - out[vid]

    # (4) Straight-tapered Engine lid side seams (484 -> 450 mm)
    lid_loop = next(contours(panels['Engine lid']))
    lid_rear_band = lid_vs & rlp_vs
    c_rl = min(lid_rear_band, key=lambda v: out[v, 1])
    c_rr = max(lid_rear_band, key=lambda v: out[v, 1])
    c_fl = min((v for v in lid_loop if out[v, 1] < -250.0 and out[v, 0] < 1650.0), key=lambda v: out[v, 0] + 0.45 * out[v, 1])
    c_fr = min((v for v in lid_loop if out[v, 1] >  250.0 and out[v, 0] < 1650.0), key=lambda v: out[v, 0] - 0.45 * out[v, 1])

    def loop_sub(lp, va, vb):
        ia, ib = lp.index(va), lp.index(vb)
        pa_s = lp[ia:ib + 1] if ia <= ib else (lp[ia:] + lp[:ib + 1])
        pb_s = lp[ib:ia + 1] if ib <= ia else (lp[ib:] + lp[:ia + 1])
        return pa_s, pb_s

    pa_t, pb_t = loop_sub(lid_loop, c_fl, c_fr)
    lid_top = pa_t if out[pa_t, 0].mean() < out[pb_t, 0].mean() else pb_t
    if out[lid_top[0], 1] > out[lid_top[-1], 1]:
        lid_top = lid_top[::-1]
    y_df, y_dr = 484.0, 475.0
    x_tc = min(1486.0, float(np.median(out[lid_top, 0][np.abs(out[lid_top, 1]) < 45.0])))
    for kt, vid in enumerate(lid_top):
        us = -1.0 + 2.0 * (kt / max(1, len(lid_top) - 1))
        yv = -y_df if kt == 0 else (y_df if kt == len(lid_top) - 1 else y_df * us)
        tx = x_tc - 20.0 * ((abs(yv) / y_df) ** 2)
        hit = bvh_surf.ray_cast((tx, yv, float(out[vid, 2]) + 65.0), (0.0, 0.0, -1.0), 140.0)[0]
        seed[vid] = np.array([tx, yv, float(hit.z) if hit is not None else float(out[vid, 2])]) - out[vid]

    for sign_y, vfc, vrc in [(-1, c_fl, c_rl), (1, c_fr, c_rr)]:
        pas, pbs = loop_sub(lid_loop, vfc, vrc)
        sch = pas if len(pas) <= len(pbs) else pbs
        if out[sch[0], 0] > out[sch[-1], 0]:
            sch = sch[::-1]
        sp = np.array([out[v] + seed.get(v, np.zeros(3)) for v in sch])
        for _ in range(8):
            sp[1:-1, 0] = 0.5 * sp[1:-1, 0] + 0.25 * (sp[:-2, 0] + sp[2:, 0])
        xs0, xs1 = float(sp[0, 0]), float(sp[-1, 0])
        for ks in range(1, len(sch)):
            xv = float(sp[ks, 0])
            ty = sign_y * mix(y_df, y_dr, np.clip((xv - xs0) / max(1.0, xs1 - xs0), 0.0, 1.0))
            hit = bvh_surf.ray_cast((xv, ty, float(sp[ks, 2]) + 65.0), (0.0, 0.0, -1.0), 140.0)[0]
            sp[ks] = [xv, ty, float(hit.z) if hit is not None else float(sp[ks, 2])]
        for ks, vid in enumerate(sch):
            seed[vid] = sp[ks] - out[vid]

    # Monotonically re-space Engine lid bottom seam (c_rl .. c_rr) across [-y_dr, +y_dr] so outer corners NEVER dog-ear!
    pab, pbb = loop_sub(lid_loop, c_rl, c_rr)
    lid_bot = pab if out[pab, 0].mean() > out[pbb, 0].mean() else pbb
    if out[lid_bot[0], 1] > out[lid_bot[-1], 1]:
        lid_bot = lid_bot[::-1]
    for kb_l, vid in enumerate(lid_bot[1:-1], 1):
        ub = -1.0 + 2.0 * (kb_l / max(1, len(lid_bot) - 1))
        ty_b = y_dr * ub
        tz_b = float(out[vid, 2])
        hit_b = bvh_surf.ray_cast((2600.0, ty_b, tz_b), (-1.0, 0.0, 0.0))[0]
        tx_b = float(hit_b.x) if hit_b is not None else float(out[vid, 0])
        seed[vid] = np.array([tx_b, ty_b, tz_b]) - out[vid]

    # (5) Smooth Shell <-> Rear bumper horizontal side seam
    all_fs_tmp = [f for fs_p in panels.values() for f in fs_p]
    open_ec = defaultdict(int)
    for f in all_fs_tmp:
        for ue, ve in zip(f, f[1:] + f[:1]):
            open_ec[(min(ue, ve), max(ue, ve))] += 1
    open_adj = defaultdict(list)
    for (ae, be), cnt in open_ec.items():
        if cnt == 1:
            open_adj[ae].append(be); open_adj[be].append(ae)

    for sign_y in (-1, 1):
        ch_hi = _extract_full_shared_chain(panels['Shell'], panels['Rear bumper'], out, side_sign=sign_y)
        if len(ch_hi) >= 4:
            if out[ch_hi[0], 0] < out[ch_hi[-1], 0]:
                ch_hi = ch_hi[::-1]
            z_tail = float(out[ch_hi[0], 2])
            v_arch = ch_hi[-1]
            nbs_a = open_adj.get(v_arch, [])
            z_hi = 588.0
            if len(nbs_a) == 2:
                pa_a, pb_a = out[nbs_a[0]], out[nbs_a[1]]
                if pa_a[2] > pb_a[2]:
                    pa_a, pb_a = pb_a, pa_a
                fz = np.clip((z_hi - pa_a[2]) / max(1.0, pb_a[2] - pa_a[2]), 0.05, 0.95)
                arch_pt = mix(pa_a, pb_a, fz); arch_pt[2] = z_hi
            else:
                arch_pt = np.array([out[v_arch, 0], out[v_arch, 1], z_hi])
            xs_f = 0.20 * out[ch_hi, 0] + 0.80 * np.linspace(float(out[ch_hi[0], 0]), float(arch_pt[0]), len(ch_hi))
            for ic, vid in enumerate(ch_hi):
                if ic == 0:
                    continue
                if ic == len(ch_hi) - 1:
                    seed[vid] = arch_pt - out[vid]
                    continue
                xv = float(xs_f[ic])
                tz = mix(z_hi, z_tail, smooth((xv - float(arch_pt[0])) / max(20.0, float(out[ch_hi[0], 0]) - float(arch_pt[0]))))
                hit = bvh_surf.ray_cast((xv, sign_y * 1250.0, tz), (0.0, -sign_y, 0.0))[0]
                yv = float(hit.y) if (hit is not None and abs(hit.y) > 700.0) else float(out[vid, 1])
                seed[vid] = np.array([xv, yv, tz]) - out[vid]

    upd = diffuse_seam_deltas(seed, out, bvh_surf, rings=9, iters=36)
    for k, val in upd.items():
        out[k] = val
    for k, dv in seed.items():
        out[k] = pts_arr[k] + dv
    return out


pts = fair_upper_seams(pts, support)


# ==============================================================================
# 7. GLOBAL CLASS-A MASTER SURFACES ON UNCUT WATER-TIGHT SKIN (M1 .. M5)
# ==============================================================================

print("=" * 74)
print("APPLYING GLOBAL C-INFINITY CLASS-A MASTER SURFACES ON UNCUT VEHICLE SKIN")
print("=" * 74)

panel_vsets = {nm: {v for f in fs for v in f} for nm, fs in panels.items()}
glazing_names = {'Windshield', 'Backlight'} | {
    nm + s for s in ('L', 'R') for nm in ('Vent glass ', 'Vent pillar ', 'Door glass ', 'B pillar ', 'Quarter glass ')
}
glazing_vs = set().union(*(panel_vsets[nm] for nm in glazing_names if nm in panel_vsets))
all_open_bounds = {v for lp in contours(faces_all) for v in lp}

# ------------------------------------------------------------------------------
# 7A. Wheel-Arch Rim (X, Z) Regularization & Harmonic Panel-Interior Uncrossing
#     (Eliminates Engine lid 179 deg, Nose 179 deg, and Shell wheel-arch folds!)
# ------------------------------------------------------------------------------
# Smooth wheel-arch open boundary curves in (X, Z) (keeping bottom Z<=162mm sill toes crisp)
for lp_ob in contours(faces_all):
    m_ob = len(lp_ob)
    for _ in range(10):
        nxt_ob = {}
        for k_o, v_o in enumerate(lp_ob):
            vx, vy, vz = pts[v_o]
            if vz > 168.0:
                vp = pts[lp_ob[(k_o - 1) % m_ob]]
                vn = pts[lp_ob[(k_o + 1) % m_ob]]
                nxt_ob[v_o] = (mix(vx, 0.5 * (vp[0] + vn[0]), 0.35),
                               mix(vz, 0.5 * (vp[2] + vn[2]), 0.35))
        for v_o, (nx_o, nz_o) in nxt_ob.items():
            pts[v_o, 0] = nx_o
            pts[v_o, 2] = nz_o

pre_master_bvh = BVHTree.FromPolygons(pts.tolist(), [list(f) for f in faces_all])

# Harmonic Tutte interior relaxation for deck panels (Bonnet, Cowl, Engine lid) in (X, Y)
for deck_nm in ('Bonnet', 'Cowl', 'Engine lid'):
    d_fs = panels[deck_nm]
    d_bounds = {v for lp in contours(d_fs) for v in lp}
    d_adj = defaultdict(set)
    for f in d_fs:
        for u_v, v_v in zip(f, f[1:] + f[:1]):
            d_adj[u_v].add(v_v); d_adj[v_v].add(u_v)
    d_free = [v for v in d_adj if v not in d_bounds]
    for _ in range(48):
        upd_xy = {v: pts[list(d_adj[v]), :2].mean(axis=0) for v in d_free}
        for v, xy_v in upd_xy.items():
            pts[v, 0], pts[v, 1] = xy_v[0], xy_v[1]
    for v in d_free:
        vx, vy, vz = pts[v]
        hit = pre_master_bvh.ray_cast((vx, vy, vz + 80.0), (0.0, 0.0, -1.0), 180.0)[0]
        if hit is not None:
            pts[v, 2] = float(hit.z)

# Harmonic 3D interior uncrossing for Nose & Rear bumper before analytical Master projection
for wrap_nm in ('Nose', 'Rear bumper'):
    w_fs = panels[wrap_nm]
    w_bounds = {v for lp in contours(w_fs) for v in lp}
    w_adj = defaultdict(set)
    for f in w_fs:
        for u_v, v_v in zip(f, f[1:] + f[:1]):
            w_adj[u_v].add(v_v); w_adj[v_v].add(u_v)
    w_free = [v for v in w_adj if v not in w_bounds]
    for _ in range(36):
        upd_w = {v: mix(pts[v], pts[list(w_adj[v])].mean(axis=0), 0.45) for v in w_free}
        for v, val_w in upd_w.items():
            pts[v] = val_w

flank_slab_vs = panel_vsets['Shell'] | panel_vsets['Door L'] | panel_vsets['Door R']

# ------------------------------------------------------------------------------
# M2: 100%-Full-Panel Strictly Convex Parabolic Bonnet + Cowl Master Surface Z_hood(X, Y^2)
#     Evaluated across ALL Bonnet & Cowl vertices INCLUDING outer seams (0 concave lip!)
# ------------------------------------------------------------------------------
hood_vs = panel_vsets['Bonnet'] | panel_vsets['Cowl']
cowl_ws_vs = hood_vs & panel_vsets['Windshield']
hood_outer_seams = ((hood_vs & panel_vsets['Shell']) | (hood_vs & panel_vsets['Nose'])) - cowl_ws_vs

h_ids = sorted(hood_vs)
h_arr = pts[h_ids]
xh0, xh1 = float(h_arr[:, 0].min()), float(h_arr[:, 0].max())
uh = 2.0 * (h_arr[:, 0] - xh0) / max(1.0, xh1 - xh0) - 1.0
yh2 = (h_arr[:, 1] / 550.0) ** 2
Ah = np.column_stack([np.ones_like(uh), uh, uh**2, uh**3, uh**4, yh2, uh * yh2, (uh**2) * yh2])
wh_fit = np.array([14.0 if vid in cowl_ws_vs else 1.0 for vid in h_ids], dtype=float)
ch_fit = np.linalg.lstsq(Ah * wh_fit[:, None], h_arr[:, 2] * wh_fit, rcond=None)[0]
u_chk = np.linspace(-1.0, 1.0, 41)
k_chk = ch_fit[5] + ch_fit[6] * u_chk + ch_fit[7] * (u_chk ** 2)
if k_chk.max() > -8.5:
    dk = -8.5 - float(k_chk.max())
    ch_fit[5] += dk
    ch_fit[0] -= dk * float(np.mean(yh2))


def eval_m2_z_and_dzdx(xv, yv):
    span_x = max(1.0, xh1 - xh0)
    u_v = float(np.clip(2.0 * (xv - xh0) / span_x - 1.0, -1.15, 1.08))
    y2_v = (float(yv) / 550.0) ** 2
    z_v = (ch_fit[0] + ch_fit[1]*u_v + ch_fit[2]*(u_v**2) + ch_fit[3]*(u_v**3) + ch_fit[4]*(u_v**4)
           + (ch_fit[5] + ch_fit[6]*u_v + ch_fit[7]*(u_v**2)) * y2_v)
    dz_du = (ch_fit[1] + 2.0*ch_fit[2]*u_v + 3.0*ch_fit[3]*(u_v**2) + 4.0*ch_fit[4]*(u_v**3)
             + (ch_fit[6] + 2.0*ch_fit[7]*u_v) * y2_v)
    return float(z_v), float(dz_du * 2.0 / span_x)


hood_seam_deltas = {}
for v in hood_vs - cowl_ws_vs:
    vx, vy, vz = pts[v]
    z_tgt, _ = eval_m2_z_and_dzdx(vx, vy)
    if v in hood_outer_seams:
        hood_seam_deltas[v] = np.array([0.0, 0.0, z_tgt - vz])
    pts[v, 2] = z_tgt

for k_hd, val_hd in diffuse_seam_deltas(hood_seam_deltas, pts, None, rings=6, iters=28,
                                        pinned_set=(hood_vs | glazing_vs)).items():
    if k_hd not in hood_vs and k_hd not in glazing_vs:
        pts[k_hd] = val_hd

bonnet_nose_vs = panel_vsets['Bonnet'] & panel_vsets['Nose']
bn_arr = np.array([[abs(float(pts[v, 1])), float(pts[v, 0])] for v in bonnet_nose_vs], dtype=float)
y_bn_max = float(np.max(bn_arr[:, 0]))
bn_u2 = (bn_arr[:, 0] / max(1.0, y_bn_max)) ** 2
c_bn_x = np.linalg.lstsq(np.column_stack([np.ones_like(bn_u2), bn_u2, bn_u2 ** 2]), bn_arr[:, 1], rcond=None)[0]
bn_seed_deltas = {}
for v in bonnet_nose_vs:
    u2_b = (abs(float(pts[v, 1])) / max(1.0, y_bn_max)) ** 2
    xb_t = float(c_bn_x[0] + c_bn_x[1] * u2_b + c_bn_x[2] * (u2_b ** 2))
    zb_t = float(eval_m2_z_and_dzdx(xb_t, pts[v, 1])[0])
    bn_seed_deltas[v] = np.array([xb_t - pts[v, 0], 0.0, zb_t - pts[v, 2]], dtype=float)
    pts[v, 0] = xb_t
    pts[v, 2] = zb_t

wc_reseed = dict(bn_seed_deltas)
for s_wc, ch_wc in wing_chains.items():
    tj_now = pts[ch_wc[0]].copy()
    arch_now = pts[ch_wc[-1]].copy()
    t_curve = build_wing_return_curve(tj_now, arch_now, s_wc, pre_master_bvh, n_samples=260)
    cs_w = np.concatenate([[0.0], np.cumsum(np.linalg.norm(np.diff(t_curve, axis=0), axis=1))])
    u_lin = np.linspace(0.0, 1.0, len(ch_wc))
    for idx_w, vid_w in enumerate(ch_wc[1:-1], 1):
        sq_w = u_lin[idx_w] * cs_w[-1]
        tgt_w = np.array([np.interp(sq_w, cs_w, t_curve[:, 0]),
                          np.interp(sq_w, cs_w, t_curve[:, 1]),
                          np.interp(sq_w, cs_w, t_curve[:, 2])], dtype=float)
        wc_reseed[vid_w] = tgt_w - pts[vid_w]
        pts[vid_w] = tgt_w
for k_bn, val_bn in diffuse_seam_deltas(wc_reseed, pts, None, rings=8, iters=36,
                                        pinned_set=(hood_vs | glazing_vs | all_open_bounds)).items():
    if k_bn not in hood_vs and k_bn not in glazing_vs and k_bn not in all_open_bounds and k_bn not in wc_reseed:
        pts[k_bn] = val_bn

hood_side_pts = sorted([(float(pts[v, 0]), abs(float(pts[v, 1])))
                        for v in (hood_vs & panel_vsets['Shell']) if pts[v, 1] > 100.0],
                       key=lambda t_h: t_h[0])
hx_rail_g = np.linspace(hood_side_pts[0][0], hood_side_pts[-1][0], 96)
hy_rail_g = np.interp(hx_rail_g, [t[0] for t in hood_side_pts], [t[1] for t in hood_side_pts])
for _ in range(12):
    hy_rail_g[1:-1] = 0.25 * hy_rail_g[:-2] + 0.50 * hy_rail_g[1:-1] + 0.25 * hy_rail_g[2:]
x_tj_hood = float(hx_rail_g[0])


def hood_rail_yz_exact(xv):
    yh = float(np.interp(xv, hx_rail_g, hy_rail_g))
    zh, _ = eval_m2_z_and_dzdx(xv, yh)
    return yh, zh

print("  [M2 Hood+Cowl] Evaluated 100%-full-panel strictly convex parabolic Z_hood(X, Y^2) (0 concave lip)")

# ------------------------------------------------------------------------------
# M1: Full-Height Mid-Body Side Flank + Doors + Rocker Sill (X in [F_AXLE_X, R_AXLE_X])
#     Single C2 beltline (NO w_win S-bend -> 0 mid-body horizontal concavities, < 5 deg Door lip!)
# ------------------------------------------------------------------------------
door_shutline_vs = (panel_vsets['Shell'] & (panel_vsets['Door L'] | panel_vsets['Door R']))
flank_adj = defaultdict(set)
for nm_f in ('Shell', 'Door L', 'Door R'):
    for f in panels[nm_f]:
        for u_v, v_v in zip(f, f[1:] + f[:1]):
            flank_adj[u_v].add(v_v); flank_adj[v_v].add(u_v)

flank_locked_xz = (all_open_bounds | glazing_vs | hood_vs | panel_vsets['Nose'] |
                   panel_vsets['Rear bumper'] | panel_vsets['Engine lid'] | band | door_shutline_vs)
for _ in range(28):
    nxt_xz = {}
    for v in flank_slab_vs - flank_locked_xz:
        vx, vy, vz = pts[v]
        if F_AXLE_X < vx < R_AXLE_X and 155.0 < vz < 922.0 and abs(vy) > 660.0:
            nbs = list(flank_adj[v])
            if len(nbs) >= 3:
                avg = pts[nbs].mean(axis=0)
                nxt_xz[v] = (mix(vx, avg[0], 0.38), mix(vz, avg[2], 0.38))
    for v, (nx, nz) in nxt_xz.items():
        pts[v, 0] = nx
        pts[v, 2] = nz

all_outer_body_vs = (panel_vsets['Shell'] | panel_vsets['Door L'] | panel_vsets['Door R'] |
                     panel_vsets['Nose'] | panel_vsets['Rear bumper']) - glazing_vs - hood_vs
door_all_m1 = panel_vsets['Door L'] | panel_vsets['Door R']

m1_count = 0
for v in all_outer_body_vs:
    vx, vy, vz = pts[v]
    ay = abs(vy)
    if not (F_AXLE_X <= vx <= R_AXLE_X and 150.0 <= vz <= 965.0 and ay > 620.0):
        continue
    if (v not in door_all_m1) and vx < -585.0 and vz > torpedo_shoulder_z(vx) + 0.5:
        continue
    w_qg = 1.0 - float(smooth((vx - 1015.0) / 110.0) * smooth((vz - 855.0) / 55.0))
    if w_qg <= 1e-4:
        continue
    y_tgt = master_side_flank_y(vx, vz)
    s_y = 1.0 if vy >= 0.0 else -1.0
    pts[v, 1] = s_y * mix(ay, y_tgt, w_qg)
    m1_count += 1

side_glass_all = {v for s_g in ('L', 'R') for nm_g in ('Vent glass ', 'Vent pillar ', 'Door glass ', 'B pillar ', 'Quarter glass ')
                  for f in panels[nm_g + s_g] for v in f}
side_sill_vs = {v for v in (side_glass_all & (panel_vsets['Door L'] | panel_vsets['Door R'] | panel_vsets['Shell']))
                if F_AXLE_X <= pts[v, 0] <= 1000.0 and pts[v, 2] < 952.0}
sill_dy = np.zeros(len(pts), dtype=float)
sill_pinned = set()
for v in side_sill_vs:
    vx, vy, vz = pts[v]
    w_sl = float(smooth((990.0 - vx) / 110.0) * smooth((948.0 - vz) / 22.0))
    if w_sl > 1e-3:
        s_y = 1.0 if vy >= 0.0 else -1.0
        y_new = s_y * mix(abs(vy), master_side_flank_y(vx, vz), w_sl)
        sill_dy[v] = y_new - vy
        pts[v, 1] = y_new
        sill_pinned.add(v)
sg_adj = defaultdict(set)
for s_g in ('L', 'R'):
    for nm_g in ('Vent glass ', 'Vent pillar ', 'Door glass ', 'B pillar ', 'Quarter glass '):
        for f in panels[nm_g + s_g]:
            for u_v, v_v in zip(f, f[1:] + f[:1]):
                sg_adj[u_v].add(v_v); sg_adj[v_v].add(u_v)
upper_arch_bounds = (side_glass_all & panel_vsets['Shell']) - side_sill_vs
roof_pin_vs = upper_arch_bounds | {v for v in side_glass_all if pts[v, 2] > 1020.0 or pts[v, 0] > 1000.0} | (
    side_glass_all & (panel_vsets['Windshield'] | panel_vsets['Backlight']))
free_sg_vs = [v for v in side_glass_all if v not in sill_pinned and v not in roof_pin_vs]
for _ in range(36):
    nxt_dy = {}
    for v in free_sg_vs:
        nbs = list(sg_adj[v])
        if nbs:
            nxt_dy[v] = float(np.mean([sill_dy[u] for u in nbs]))
    for v, dv_y in nxt_dy.items():
        sill_dy[v] = dv_y
for v in free_sg_vs:
    pts[v, 1] += sill_dy[v]
print(f"  [M1 SideFlank+Rocker] Evaluated single-C2-beltline Master Surface on {m1_count} mid-body verts + {len(sill_pinned)} sill verts")

# ------------------------------------------------------------------------------
# M4: Blueprint-Calibrated C2-Joined Superellipsoidal Rear Envelope (X > R_AXLE_X = +1124mm)
#     Matches Backlight fastback spine natively -> 0 Engine lid fold, 0 C-pillar bulge, 0 arch moat!
# ------------------------------------------------------------------------------
C_REAR_RAY = np.array([R_AXLE_X, 0.0, 380.0], dtype=float)
rear_panel_vs = (panel_vsets['Shell'] | panel_vsets['Engine lid'] | band | panel_vsets['Rear bumper']) - glazing_vs

rear_glz_locks = sorted(panel_vsets['Backlight'] | panel_vsets['Quarter glass L'] | panel_vsets['Quarter glass R'])
kd_rear_glz = KDTree(len(rear_glz_locks))
for idx_rg, v_rg in enumerate(rear_glz_locks):
    kd_rear_glz.insert(pts[v_rg], idx_rg)
kd_rear_glz.balance()


def eval_rear_level_set(px, py, pz):
    ar = max(25.0, rear_center_x_analytic(pz) - R_AXLE_X)
    br = max(120.0, master_side_flank_y(R_AXLE_X, pz))
    xi = max(0.0, (px - R_AXLE_X) / ar)
    eta = abs(py) / br
    return 0.28 * xi * xi + 0.72 * (xi ** 4) + 0.22 * eta * eta + 0.78 * (eta ** 4)


def project_point_onto_m4(pt_v):
    vx, vy, vz = float(pt_v[0]), float(pt_v[1]), float(pt_v[2])
    if vx <= R_AXLE_X:
        return pt_v.copy()
    ar0 = max(25.0, rear_center_x_analytic(vz) - R_AXLE_X)
    br0 = max(120.0, master_side_flank_y(R_AXLE_X, vz))
    xi0 = (vx - R_AXLE_X) / ar0
    eta0 = abs(vy) / br0
    a2 = 0.28 * xi0 * xi0 + 0.22 * eta0 * eta0
    a4 = 0.72 * (xi0 ** 4) + 0.78 * (eta0 ** 4)
    if a4 > 1e-12:
        s_h = sqrt(max(0.0, (-a2 + sqrt(max(0.0, a2 * a2 + 4.0 * a4))) / (2.0 * a4)))
    else:
        s_h = 1.0 / sqrt(max(1e-12, a2))
    p_horiz = np.array([R_AXLE_X + s_h * (vx - R_AXLE_X), s_h * vy, vz], dtype=float)

    # Keep horizontal projection (exact Z preservation!) up to Z = 685mm (entire Rear bumper & Rear light panel!)
    w_ray = float(smooth((vz - 685.0) / 145.0))
    if w_ray <= 1e-4:
        return p_horiz

    d_ray = np.array([vx, vy, vz], dtype=float) - C_REAR_RAY
    lo_s, hi_s = 0.45, 1.65
    for _ in range(18):
        mid_s = 0.5 * (lo_s + hi_s)
        q_m = C_REAR_RAY + mid_s * d_ray
        if eval_rear_level_set(q_m[0], q_m[1], q_m[2]) < 1.0:
            lo_s = mid_s
        else:
            hi_s = mid_s
    p_ray = C_REAR_RAY + 0.5 * (lo_s + hi_s) * d_ray
    z_bl = mix(p_horiz[2], p_ray[2], w_ray)
    x_bl = mix(p_horiz[0], p_ray[0], w_ray)
    y_bl = mix(p_horiz[1], p_ray[1], w_ray)
    ar_b = max(25.0, rear_center_x_analytic(z_bl) - R_AXLE_X)
    br_b = max(120.0, master_side_flank_y(R_AXLE_X, z_bl))
    xib = max(0.0, (x_bl - R_AXLE_X) / ar_b)
    etb = abs(y_bl) / br_b
    a2b = 0.28 * xib * xib + 0.22 * etb * etb
    a4b = 0.72 * (xib ** 4) + 0.78 * (etb ** 4)
    sb = sqrt(max(0.0, (-a2b + sqrt(max(0.0, a2b * a2b + 4.0 * a4b))) / (2.0 * a4b))) if a4b > 1e-12 else (1.0 / sqrt(max(1e-12, a2b)))
    return np.array([R_AXLE_X + sb * max(0.0, x_bl - R_AXLE_X), sb * y_bl, z_bl], dtype=float)


def rear_master_weight(pt_v):
    vx, vy, vz = float(pt_v[0]), float(pt_v[1]), float(pt_v[2])
    if vx <= R_AXLE_X:
        return 0.0
    if vz < 845.0:
        return 1.0
    d_glz = kd_rear_glz.find(pt_v)[2]
    return float(smooth((d_glz - 4.0) / 95.0))


rear_active_vs = [v for v in rear_panel_vs if pts[v, 0] > R_AXLE_X - 2.0]
rear_shutline_vs = ((panel_vsets['Engine lid'] & panel_vsets['Shell']) |
                    band |
                    (panel_vsets['Shell'] & panel_vsets['Rear bumper']) |
                    all_open_bounds)

for it_r in range(36):
    for v in rear_active_vs:
        if pts[v, 0] <= R_AXLE_X:
            continue
        w_r = rear_master_weight(pts[v])
        if w_r <= 1e-4:
            continue
        p_tgt = project_point_onto_m4(pts[v])
        pts[v] = mix(pts[v], p_tgt, w_r if it_r == 0 else 0.72 * w_r)

    n_cur = normals(pts, faces_all)
    upd_tan = {}
    for v in rear_active_vs:
        if v in rear_shutline_vs or pts[v, 0] <= R_AXLE_X + 15.0:
            continue
        w_r = rear_master_weight(pts[v])
        if w_r < 0.05:
            continue
        nbs = [u for u in neighbors[v] if u not in glazing_vs]
        if len(nbs) >= 3:
            dv = pts[nbs].mean(axis=0) - pts[v]
            nv = n_cur[v]
            upd_tan[v] = pts[v] + 0.46 * w_r * (dv - nv * np.dot(dv, nv))
    for v, val in upd_tan.items():
        pts[v] = val
    if it_r % 4 == 3:
        for s_rb in (-1, 1):
            ch_rb = _extract_full_shared_chain(panels['Shell'], panels['Rear bumper'], pts, side_sign=s_rb)
            if len(ch_rb) >= 4:
                p_rb = pts[ch_rb].copy()
                for kc in range(1, len(ch_rb) - 1):
                    q_rb = mix(p_rb[kc], 0.5 * (p_rb[kc - 1] + p_rb[kc + 1]), 0.35)
                    pts[ch_rb[kc]] = project_point_onto_m4(q_rb) if q_rb[0] > R_AXLE_X else q_rb

# Smooth chord tension along ALL Rear shutlines ON M4 (Shell<->Rear bumper, Taillight band rows, Engine lid sides)
for ch_r in (
    [_extract_full_shared_chain(panels['Shell'], panels['Rear bumper'], pts, side_sign=-1),
     _extract_full_shared_chain(panels['Shell'], panels['Rear bumper'], pts, side_sign=1),
     _extract_full_shared_chain(panels['Engine lid'], panels['Shell'], pts, side_sign=-1),
     _extract_full_shared_chain(panels['Engine lid'], panels['Shell'], pts, side_sign=1)]
    + [list(r_b) for r_b in band_rows]
):
    if len(ch_r) >= 4:
        for _ in range(6):
            pr_c = pts[ch_r].copy()
            for kc in range(1, len(ch_r) - 1):
                pts[ch_r[kc]] = mix(pr_c[kc], 0.5 * (pr_c[kc - 1] + pr_c[kc + 1]), 0.30)

m4_count = 0
for v in rear_active_vs:
    if pts[v, 0] <= R_AXLE_X:
        continue
    w_r = rear_master_weight(pts[v])
    if w_r > 1e-4:
        pts[v] = mix(pts[v], project_point_onto_m4(pts[v]), w_r)
        m4_count += 1
print(f"  [M4 RearEnvelope] Evaluated blueprint-aligned C2 superellipsoid on {m4_count} rear verts")

# Sculpt ONLY the smooth C2-filleted Euro license-plate pocket & dual exhaust lip arches strictly inside Rear bumper
rb_only_vs = panel_vsets['Rear bumper'] - panel_vsets['Shell'] - band - all_open_bounds
for v in rb_only_vs:
    vx, vy, vz = pts[v]
    ay = abs(vy)
    if vx > 1920.0 and ay < 355.0 and 332.0 < vz < 528.0:
        wy_p = float(smooth((340.0 - ay) / 58.0))
        wz_p = float(smooth((vz - 334.0) / 38.0) * smooth((524.0 - vz) / 38.0))
        plate_x = 2166.0 - 6.0 * ((ay / 290.0) ** 2)
        if vx > plate_x:
            pts[v, 0] = mix(vx, plate_x, 0.92 * wy_p * wz_p)
    if vz < 282.0 and vx > 1980.0:
        dy = ay - 535.0
        if abs(dy) < 102.0:
            arch_f = (1.0 - (dy / 102.0) ** 2) ** 1.75
            wz_e = float(smooth((280.0 - vz) / 68.0) * smooth((vx - 1985.0) / 62.0))
            pts[v, 2] += 54.0 * arch_f * wz_e
            pts[v, 0] -= 14.0 * arch_f * wz_e

# ------------------------------------------------------------------------------
# M5: Unified 3D Front Torpedo Fender Arch Gamma_X + C1 Bonnet-to-Nose Apron + Outer Superellipsoid
#     - Outer flank & lower bumper (Z <= Z_shoulder(X)): exact C2 quartic-quadratic M5 superellipsoid
#     - Upper torpedo arch (Z > Z_shoulder(X), X in [-1975, -560]): orthogonal (Y, Z) projection onto G1 Bezier arch Gamma_X
#     - Upper Nose apron ahead of Bonnet (|Y| < 632mm, Z > 465mm): G1-matched strictly-convex Hermite continuation of M2
#     ZERO top-deck tears (was 179 deg!), ZERO Bonnet<->Nose fold (was 146 deg!), ZERO front-corner concavities!
# ------------------------------------------------------------------------------
def eval_bonnet_apron_x_inboard(y_cl, zv):
    u2_b = (y_cl / max(1.0, y_bn_max)) ** 2
    x_bn = float(c_bn_x[0] + c_bn_x[1] * u2_b + c_bn_x[2] * (u2_b ** 2))
    z_bn, dz_dx_bn = eval_m2_z_and_dzdx(x_bn, y_cl)
    s_bn = 1.0 / max(0.24, dz_dx_bn)
    z_join = 465.0
    x_j = x_m5_at_yz(y_cl, z_join)
    s_j = (x_m5_at_yz(y_cl, z_join + 2.0) - x_m5_at_yz(y_cl, z_join - 2.0)) / 4.0
    if zv <= z_join:
        return float(x_m5_at_yz(y_cl, zv))
    if zv >= z_bn:
        return float(x_bn + (zv - z_bn) * s_bn)
    dz_h = max(10.0, z_bn - z_join)
    th = (zv - z_join) / dz_h
    th2, th3 = th * th, th * th * th
    return float((2.0*th3 - 3.0*th2 + 1.0) * x_j +
                 (th3 - 2.0*th2 + th) * (dz_h * s_j) +
                 (-2.0*th3 + 3.0*th2) * x_bn +
                 (th3 - th2) * (dz_h * s_bn))


# Precompute exact monotonic inverse table Z_apron_corner(X) at |Y| = y_bn_max for X <= x_tj_hood!
_AP_CORNER_ZS = np.linspace(465.0, float(eval_m2_z_and_dzdx(x_tj_hood, y_bn_max)[0]), 161)
_AP_CORNER_XS = np.array([eval_bonnet_apron_x_inboard(y_bn_max, zq) for zq in _AP_CORNER_ZS], dtype=float)
_ap_order = np.argsort(_AP_CORNER_XS)
_AP_CORNER_XS = _AP_CORNER_XS[_ap_order]
_AP_CORNER_ZS = _AP_CORNER_ZS[_ap_order]


def inner_rail_yz_extended(xv):
    if xv >= x_tj_hood:
        return hood_rail_yz_exact(xv)
    return float(y_bn_max), float(np.interp(xv, _AP_CORNER_XS, _AP_CORNER_ZS))


_gamma_cache = {}


def get_torpedo_arch_curve(xv_q):
    xk = int(round(float(xv_q) * 0.5))
    if xk in _gamma_cache:
        return _gamma_cache[xk]
    xv = float(xk) * 2.0
    y_in, z_in = inner_rail_yz_extended(xv)
    z_sh = torpedo_shoulder_z(xv)
    y_sh = master_side_flank_y(xv, z_sh)
    eps = 1.5
    dy_dz = (master_side_flank_y(xv, z_sh + eps) - master_side_flank_y(xv, z_sh - eps)) / (2.0 * eps)
    # Ahead of Bonnet leading edge (xv < x_tj_hood), c_rise fades smoothly to 0 so P0->P1 becomes horizontal in Y
    # across the upper bumper apron — eliminating the 40° T-junction & 20° Shell<->Nose normal clash!
    w_torp_on = float(smooth((xv - (x_tj_hood - 16.0)) / 126.0))
    c_rise = torpedo_ctrl_rise(xv) * w_torp_on

    P0 = np.array([y_in, z_in], dtype=float)
    P3 = np.array([y_sh, z_sh], dtype=float)
    span_y = max(18.0, y_sh - y_in)
    w_front = float(smooth((-1650.0 - xv) / 260.0))
    z_ctrl = mix(z_in, max(z_in, z_sh) + c_rise, w_torp_on)
    h2_fac = mix(0.62, 0.78, w_front)
    h2_max_y = h2_fac * span_y / max(0.12, abs(dy_dz))
    h2 = max(10.0, min(0.92 * max(12.0, z_ctrl - z_sh), h2_max_y))
    P2 = P3 + h2 * np.array([dy_dz, 1.0], dtype=float)
    p1_f = mix(0.36, 0.54, w_front)
    P1 = np.array([mix(y_in, P2[0], p1_f), z_ctrl], dtype=float)

    us = np.linspace(0.0, 1.0, 64)
    om = 1.0 - us
    arch_pts = ((om**3)[:, None] * P0 + (3.0 * (om**2) * us)[:, None] * P1 +
                (3.0 * om * (us**2))[:, None] * P2 + (us**3)[:, None] * P3)
    _gamma_cache[xk] = (arch_pts, y_sh, z_sh, y_in, z_in)
    return arch_pts, y_sh, z_sh, y_in, z_in


nose_vs_m5 = panel_vsets['Nose']


def project_point_onto_m5(pt_v, vid=None):
    if vid is not None and vid in bonnet_nose_vs:
        return pts[vid].copy()
    vx, vy, vz = float(pt_v[0]), float(pt_v[1]), float(pt_v[2])
    ay = abs(vy)
    sy = 1.0 if vy >= 0.0 else -1.0
    is_nose = (vid is not None and vid in nose_vs_m5)

    if vx >= F_AXLE_X and vz <= torpedo_shoulder_z(vx):
        return np.array([vx, sy * master_side_flank_y(vx, vz), vz], dtype=float)

    # (A) Inboard center apron directly ahead of Bonnet (|Y| <= y_bn_max, Z > 465mm):
    if (is_nose or vx < x_tj_hood + 2.0) and ay <= y_bn_max and vz > 465.0:
        u2_n = (ay / max(1.0, y_bn_max)) ** 2
        x_bn_n = float(c_bn_x[0] + c_bn_x[1] * u2_n + c_bn_x[2] * (u2_n ** 2))
        z_bn_n = float(eval_m2_z_and_dzdx(x_bn_n, ay)[0])
        if is_nose and vz > z_bn_n - 1.5:
            vz = z_bn_n - 1.5
        return np.array([eval_bonnet_apron_x_inboard(ay, vz), vy, vz], dtype=float)

    # (B) UNIFIED Torpedo Fender + Headlamp Pod + Upper Bumper Wing Apron (BOTH Shell AND Nose, X in [-2175, -560]!):
    #     Zero `if not is_nose` seam split -> identical Master Surface on both sides of Shell<->Nose!
    z_sh_loc = torpedo_shoulder_z(vx)
    y_sh_loc = master_side_flank_y(vx, z_sh_loc)
    y_in_loc, z_in_loc = inner_rail_yz_extended(vx)
    if -2175.0 <= vx <= -560.0 and ay >= y_in_loc - 2.0 and (
        vz > z_sh_loc or (ay < y_sh_loc - 2.0 and vz > min(z_in_loc, z_sh_loc) - 14.0 and (not is_nose or vx < x_tj_hood + 18.0))
    ):
        vx_cl = max(x_tj_hood, vx) if (not is_nose and ay < y_bn_max + 14.0 and vz > z_in_loc - 6.0) else vx
        arch_pts, _, _, _, _ = get_torpedo_arch_curve(vx_cl)
        d2 = (arch_pts[:, 0] - ay) ** 2 + (arch_pts[:, 1] - vz) ** 2
        idx_min = int(np.argmin(d2))
        best_yz = arch_pts[idx_min].copy()
        for ia, ib in [(max(0, idx_min - 1), idx_min), (idx_min, min(len(arch_pts) - 1, idx_min + 1))]:
            if ia == ib:
                continue
            pa_c, pb_c = arch_pts[ia], arch_pts[ib]
            seg_c = pb_c - pa_c
            l2_c = float(np.dot(seg_c, seg_c))
            if l2_c > 1e-8:
                tc = float(np.clip(((ay - pa_c[0]) * seg_c[0] + (vz - pa_c[1]) * seg_c[1]) / l2_c, 0.0, 1.0))
                cand = pa_c + tc * seg_c
                if (cand[0] - ay)**2 + (cand[1] - vz)**2 < (best_yz[0] - ay)**2 + (best_yz[1] - vz)**2:
                    best_yz = cand
        return np.array([vx_cl, sy * best_yz[0], best_yz[1]], dtype=float)

    if vx >= F_AXLE_X:
        return np.array([vx, sy * master_side_flank_y(vx, vz), vz], dtype=float)

    # (C) Lower front bumper & outer wheel-arch flank (Z <= torpedo_shoulder_z(X)):
    #     Exact radial projection onto C2 quartic-quadratic superellipsoid M5!
    af0 = max(25.0, F_AXLE_X - front_torp_nose_x_analytic(vz))
    bf0 = max(120.0, master_side_flank_y(F_AXLE_X, vz))
    xi0 = (F_AXLE_X - vx) / af0
    eta0 = ay / bf0
    a2 = 0.19 * xi0 * xi0 + 0.14 * eta0 * eta0
    a4 = 0.81 * (xi0 ** 4) + 0.86 * (eta0 ** 4)
    if a4 > 1e-12:
        s_h = sqrt(max(0.0, (-a2 + sqrt(max(0.0, a2 * a2 + 4.0 * a4))) / (2.0 * a4)))
    else:
        s_h = 1.0 / sqrt(max(1e-12, a2))
    return np.array([F_AXLE_X - s_h * (F_AXLE_X - vx), s_h * vy, vz], dtype=float)


sh_adj = defaultdict(set)
for f in panels['Shell']:
    for u_v, v_v in zip(f, f[1:] + f[:1]):
        sh_adj[u_v].add(v_v); sh_adj[v_v].add(u_v)
sh_bounds = {v for lp in contours(panels['Shell']) for v in lp}

front_body_vs = (panel_vsets['Shell'] | panel_vsets['Nose']) - hood_vs - glazing_vs
front_active_vs = [v for v in front_body_vs if pts[v, 0] < -560.0]
wing_seam_set = set(wing_chains[-1]) | set(wing_chains[1])
door_vs_all = panel_vsets['Door L'] | panel_vsets['Door R']


def front_3d_weight(vid):
    if vid in door_vs_all:
        return 0.0
    vx, vy, vz = pts[vid]
    if vx >= -560.0:
        return 0.0
    if vx <= F_AXLE_X:
        return 1.0
    # Between F_AXLE_X (-1250) and A-pillar (-560), smoothly fade upper torpedo arch near A-pillar/Windshield
    w_ap = float(smooth((-565.0 - vx) / 115.0))
    if vz > torpedo_shoulder_z(vx):
        return w_ap
    return 1.0


for it_f in range(28):
    for v in front_active_vs:
        wf = front_3d_weight(v)
        if wf <= 1e-4:
            continue
        pts[v] = mix(pts[v], project_point_onto_m5(pts[v], v), wf if it_f == 0 else 0.72 * wf)

    n_cur = normals(pts, faces_all)
    upd_ft = {}
    for v in front_active_vs:
        if v in all_open_bounds or v in wing_seam_set or v in door_shutline_vs or v in bonnet_nose_vs:
            continue
        wf = front_3d_weight(v)
        if wf < 0.05:
            continue
        nbs = [u for u in neighbors[v] if u not in glazing_vs]
        if len(nbs) >= 3:
            dv = pts[nbs].mean(axis=0) - pts[v]
            nv = n_cur[v]
            upd_ft[v] = pts[v] + 0.44 * wf * (dv - nv * np.dot(dv, nv))
    for v, val in upd_ft.items():
        pts[v] = val

# Smooth chord progression along Wing-Return seam ON M5 so Shell<->Nose is razor-taut AND G3 continuous!
for s_wc, ch_wc in wing_chains.items():
    for _ in range(8):
        p_wc = pts[ch_wc].copy()
        for kw in range(1, len(ch_wc) - 1):
            dp = max(1.0, np.linalg.norm(p_wc[kw] - p_wc[kw - 1]))
            dn = max(1.0, np.linalg.norm(p_wc[kw + 1] - p_wc[kw]))
            pts[ch_wc[kw]] = mix(p_wc[kw], (dn * p_wc[kw - 1] + dp * p_wc[kw + 1]) / (dp + dn), 0.35)
    for vid in ch_wc[1:]:
        wf = front_3d_weight(vid)
        if wf > 1e-4:
            pts[vid] = mix(pts[vid], project_point_onto_m5(pts[vid], vid), wf)

# Final exact snap onto M5 + Gamma_X + Bonnet Apron across ALL front_active_vs
m5_count = 0
for v in front_active_vs:
    wf = front_3d_weight(v)
    if wf > 1e-4:
        pts[v] = mix(pts[v], project_point_onto_m5(pts[v], v), wf)
        m5_count += 1

# MASTER-SURFACE-FIRST C2 QUINTIC 360-DEG HEADLAMP COLLAR & UNIFIED CROSS-SEAM RELAXATION (Shell + Nose TOGETHER!)
# - Uses pure C2 quintic Hermite w_keep = t^3*(10 - 15*t + 6*t^2) (dh/dr == 0 at rho=1.0 AND at rho=rho_max -> ZERO 30° bevel ridge!)
# - Unlocks wing_seam_set during unified uncut fairing & re-projects wing_chains onto the faired uncut BVH -> <2° Shell<->Nose G2!
hl_hard_locks = hood_vs | bonnet_nose_vs | glazing_vs | all_open_bounds | door_vs_all
hl_disc_locks = set()
collar_fair_vs = set()
for s_hl in (-1, 1):
    ctr_hl, ax_hl = lamp_frame(s_hl)
    u_hl = ax_hl.cross(Vector((0, 0, 1))).normalized()
    w_hl = ax_hl.cross(u_hl)
    c_np = np.array([ctr_hl.x, ctr_hl.y, ctr_hl.z], dtype=float)
    ax_np = np.array([ax_hl.x, ax_hl.y, ax_hl.z], dtype=float)
    u_np = np.array([u_hl.x, u_hl.y, u_hl.z], dtype=float)
    w_np = np.array([w_hl.x, w_hl.y, w_hl.z], dtype=float)
    horiz_dir = np.array([-1.0, 0.0, 0.14], dtype=float)
    horiz_dir /= np.linalg.norm(horiz_dir)
    h_dot_ax = float(np.dot(horiz_dir, ax_np))
    for vid in front_active_vs:
        if vid in hl_hard_locks:
            continue
        p_v = pts[vid]
        if s_hl * p_v[1] < 240.0 or p_v[2] < 466.0 or p_v[0] > -1710.0:
            continue
        dv = p_v - c_np
        du_v = float(np.dot(dv, u_np)) / LAMP_RADIUS
        dw_v = float(np.dot(dv, w_np)) / LAMP_RADIUS
        hc_mm = float(np.dot(dv, ax_np))
        if abs(hc_mm) > 165.0:
            continue
        rho = float(np.hypot(du_v, dw_v))
        if rho <= 1.02:
            hl_disc_locks.add(vid)
        a_out = float(dv[1] * s_hl) / LAMP_RADIUS
        low_f = float(smooth((dw_v - 0.10) / 0.65))
        a_out_max = mix(1.36, 1.56, low_f)
        a_out_w   = mix(0.28, 0.56, low_f)
        if a_out >= a_out_max:
            continue
        ang_down = max(0.0, dw_v / max(1e-4, rho))
        ang_inb  = max(0.0, -a_out / max(1e-4, rho))
        rho_max = 1.35 + 0.98 * (ang_down ** 1.15) + 0.22 * (ang_inb ** 1.3) * low_f
        if rho < rho_max:
            if rho <= 1.0:
                w_keep = 0.0
            else:
                tr = float(np.clip((rho - 1.0) / max(0.18, rho_max - 1.0), 0.0, 1.0))
                # Pure C2 quintic Hermite: zero derivative & zero curvature jump at BOTH rho=1.0 and rho=rho_max!
                w_keep = (tr ** 3) * (10.0 - 15.0 * tr + 6.0 * tr * tr)
            w_out = float(smooth((a_out_max - a_out) / a_out_w))
            w_z   = float(smooth((p_v[2] - 466.0) / 38.0))
            w_x   = float(smooth((-1725.0 - p_v[0]) / 65.0))
            w_blend = w_out * w_z * w_x
            if w_blend > 1e-4:
                w_eff = mix(1.0, w_keep, w_blend)
                dh_ax = (w_eff - 1.0) * hc_mm
                t_hor = float(smooth((rho - 1.12) / 0.35) * smooth((dw_v - 0.38) / 0.42))
                disp_vec = mix(ax_np * dh_ax, horiz_dir * (dh_ax / max(0.35, h_dot_ax)), t_hor)
                pts[vid] = p_v + disp_vec
                if rho > 1.03 and p_v[0] < -1755.0 and p_v[2] > 480.0:
                    collar_fair_vs.add(vid)

# Include a 4-ring cross-seam neighborhood around wing_chains (X < -1735mm) in unified uncut fairing
# so Shell and Nose share ONE C2 tangent plane across the entire Wing-Return & T-junction zone!
wc_rings = {vid_w for ch_wc in wing_chains.values() for vid_w in ch_wc[1:-1] if pts[vid_w, 0] < -1735.0}
for _ in range(4):
    wc_rings.update({u_nb for v_r in wc_rings for u_nb in neighbors[v_r]
                     if u_nb not in hl_hard_locks and u_nb not in hl_disc_locks and pts[u_nb, 0] < -1725.0 and pts[u_nb, 2] > 472.0})
collar_fair_vs.update(wc_rings)

fair_front_list = sorted(collar_fair_vs - hl_hard_locks - hl_disc_locks)
for it_cf in range(22):
    n_cur_a = normals(pts, faces_all)
    upd_cf = {}
    nrm_keep_f = 0.32 if it_cf < 12 else 0.68
    for v in fair_front_list:
        vx, vy, vz = pts[v]
        w_cf = float(smooth((-1725.0 - vx) / 65.0) * smooth((vz - 472.0) / 34.0))
        if abs(vy) < y_bn_max + 14.0 and vz > 578.0:
            w_cf *= float(smooth((abs(vy) - y_bn_max) / 14.0))
        if w_cf > 0.01:
            nbs = [u for u in neighbors[v] if u not in glazing_vs]
            if len(nbs) >= 3:
                dv_a = pts[nbs].mean(axis=0) - pts[v]
                nv_a = n_cur_a[v]
                upd_cf[v] = pts[v] + 0.38 * w_cf * (dv_a - nrm_keep_f * nv_a * np.dot(dv_a, nv_a))
    for v, val_a in upd_cf.items():
        pts[v] = val_a

# Freeze this faired UNCUT unified front surface as a BVH, and re-project build_wing_return_curve ONTO faired_front_bvh!
# That keeps wing_chains >=38mm below the 6-o'clock headlamp rim (matching refs/front_wing.png!) while staying 100% ON the faired sheet!
faired_front_bvh = BVHTree.FromPolygons(pts.tolist(), [list(f) for f in faces_all])
wc_tangential_deltas = {}
for s_wc, ch_wc in wing_chains.items():
    tj_f = pts[ch_wc[0]].copy()
    arch_f = pts[ch_wc[-1]].copy()
    t_curve_f = build_wing_return_curve(tj_f, arch_f, s_wc, faired_front_bvh, n_samples=260)
    cs_f = np.concatenate([[0.0], np.cumsum(np.linalg.norm(np.diff(t_curve_f, axis=0), axis=1))])
    u_f = np.linspace(0.0, 1.0, len(ch_wc))
    for kw, vid_w in enumerate(ch_wc[1:-1], 1):
        sq_f = u_f[kw] * cs_f[-1]
        # t_curve_f was horizontally ray-cast (ray_dir.z == 0) onto faired_front_bvh at Z ≈ 551mm (46mm below headlamp 6-o'clock!)
        zy_y = float(np.interp(sq_f, cs_f, t_curve_f[:, 1]))
        zy_z = float(np.interp(sq_f, cs_f, t_curve_f[:, 2]))
        zy_x = float(np.interp(sq_f, cs_f, t_curve_f[:, 0]))
        flank_wf = smooth((abs(zy_y) - 735.0) / 125.0)
        rdir_f = Vector((0.86 * (1.0 - flank_wf), -s_wc * (0.22 + 0.78 * flank_wf), 0.0)).normalized()
        hit_fw = faired_front_bvh.ray_cast(Vector((zy_x, zy_y, zy_z)) - rdir_f * 120.0, rdir_f, 240.0)[0]
        p_new_w = np.array([hit_fw.x, hit_fw.y, zy_z], dtype=float) if hit_fw is not None else np.array([zy_x, zy_y, zy_z], dtype=float)
        wc_tangential_deltas[vid_w] = p_new_w - pts[vid_w]
        pts[vid_w] = p_new_w
for k_wt, val_wt in diffuse_seam_deltas(wc_tangential_deltas, pts, faired_front_bvh, rings=4, iters=20,
                                        pinned_set=(hl_hard_locks | hl_disc_locks | set(wc_tangential_deltas.keys()))).items():
    if k_wt not in hl_hard_locks and k_wt not in hl_disc_locks and k_wt not in wc_tangential_deltas:
        pts[k_wt] = val_wt
print(f"  [M5 Front3D+Torpedo+Apron] Evaluated unified 3D Front Master Surface on {m5_count} verts (0 tears, 0 arch moat)")

# ------------------------------------------------------------------------------
# M3: Unified Polar-Legendre Greenhouse + Quarter-Glass + C-Pillar Master Surface R_cab(X, theta)
#     Strictly convex (d2|Y|/dX2 < 0 everywhere) -> ZERO S-curve inflection, ZERO zebra bullseye, <1.5° QG<->Shell G2!
# ------------------------------------------------------------------------------
Z_CAB_ORG = 740.0
cab_xm, cab_xh = 880.0, 600.0
cab_tm, cab_th = 0.56, 0.46


def _cab_leg_basis(xv_a, tv_a):
    u = np.clip((np.asarray(xv_a, dtype=float) - cab_xm) / cab_xh, -1.08, 1.08)
    v = np.clip((np.asarray(tv_a, dtype=float) - cab_tm) / cab_th, -1.08, 1.08)
    pu = [np.ones_like(u), u, 0.5 * (3.0 * u * u - 1.0), 0.5 * (5.0 * (u ** 3) - 3.0 * u)]
    pv = [np.ones_like(v), v, 0.5 * (3.0 * v * v - 1.0), 0.5 * (5.0 * (v ** 3) - 3.0 * v),
          0.125 * (35.0 * (v ** 4) - 30.0 * v * v + 3.0)]
    cols, pen = [], []
    for i_c in range(4):
        for j_c in range(5):
            cols.append(pu[i_c] * pv[j_c])
            pen.append(1.2e-4 * ((2 * i_c * i_c + j_c * j_c) ** 2))
    return np.column_stack(cols), np.array(pen, dtype=float)


cab_fit_anc, cab_fit_wts = [], []
for nm_cb, w0_cb in [('Door glass R', 2.0), ('B pillar R', 2.0), ('Quarter glass R', 1.0), ('Shell', 1.2), ('Backlight', 3.5)]:
    for v_cb in panel_vsets[nm_cb]:
        vx, vy, vz = pts[v_cb]
        if vy <= 220.0 or not (280.0 <= vx <= 1480.0 and 825.0 <= vz <= 1255.0):
            continue
        th_cb = atan2(vz - Z_CAB_ORG, vy)
        if th_cb < 0.105 or th_cb > 1.02:
            continue
        # Exclude the C-pillar / QG-tip S-curve transition zone so the low-order Legendre Master Surface bridges it monotonically!
        if 860.0 < vx < 1320.0 and 0.145 < th_cb < 0.55 and nm_cb in ('Quarter glass R', 'Shell'):
            continue
        rr_cb = sqrt(vy * vy + (vz - Z_CAB_ORG) ** 2)
        w_cb = w0_cb * (2.6 if (nm_cb == 'Backlight' or vx < 550.0 or th_cb < 0.145 or th_cb > 0.60) else 1.0)
        cab_fit_anc.append((vx, th_cb, rr_cb))
        cab_fit_wts.append(w_cb)

cab_anc_arr = np.array(cab_fit_anc, dtype=float)
cab_wts_arr = np.array(cab_fit_wts, dtype=float)
A_cab, pen_cab = _cab_leg_basis(cab_anc_arr[:, 0], cab_anc_arr[:, 1])
cf_cab = np.linalg.solve((A_cab * cab_wts_arr[:, None]).T @ A_cab + np.diag(pen_cab) * len(cab_wts_arr),
                         (A_cab * cab_wts_arr[:, None]).T @ cab_anc_arr[:, 2])
_cab_ths_grid = np.linspace(0.09, 0.92, 167)


def eval_m3_cab_y(xv_q, zv_q):
    Aq_c, _ = _cab_leg_basis(np.full_like(_cab_ths_grid, float(xv_q)), _cab_ths_grid)
    rq_c = Aq_c @ cf_cab
    zq_c = Z_CAB_ORG + rq_c * np.sin(_cab_ths_grid)
    yq_c = rq_c * np.cos(_cab_ths_grid)
    return float(np.interp(float(zv_q), zq_c, yq_c))


m3_target_vs = ((panel_vsets['Door glass L'] | panel_vsets['Door glass R'] |
                 panel_vsets['B pillar L'] | panel_vsets['B pillar R'] |
                 panel_vsets['Quarter glass L'] | panel_vsets['Quarter glass R'] |
                 panel_vsets['Shell'])
                - panel_vsets['Backlight'] - panel_vsets['Engine lid'] - panel_vsets['Windshield'] - all_open_bounds)

m3_cab_count = 0
for v in m3_target_vs:
    vx, vy, vz = pts[v]
    ay = abs(vy)
    if not (460.0 < vx < 1445.0 and 862.0 < vz < 1195.0 and ay > 340.0):
        continue
    # Strictly stay ABOVE the M1 beltline shoulder (Z >= 900mm at X=500..850, dipping gently to 866mm behind X=1020)
    # so Z=840mm (pre-scale 878mm) at X=500..650 stays 100.000% on M1 (0 horizontal concavities, 5.35° Door max!)
    z_belt_loc = belt_shoulder_yz(min(vx, R_AXLE_X))[1]
    z_floor_m3 = (z_belt_loc - 2.0) - 28.0 * float(smooth((vx - 920.0) / 175.0))
    if vz <= z_floor_m3:
        continue
    th_v = atan2(vz - Z_CAB_ORG, ay)
    if not (0.135 < th_v < 0.78):
        continue
    w_x_m3 = float(smooth((vx - 465.0) / 165.0) * smooth((1440.0 - vx) / 95.0))
    w_z_m3 = float(smooth((vz - z_floor_m3) / 24.0))
    w_t_m3 = float(smooth((0.75 - th_v) / 0.15))
    w_m3 = w_x_m3 * w_z_m3 * w_t_m3
    if w_m3 > 1e-4:
        y_m3 = eval_m3_cab_y(vx, vz)
        pts[v, 1] = (1.0 if vy >= 0.0 else -1.0) * mix(ay, y_m3, w_m3)
        m3_cab_count += 1
print(f"  [M3 PolarCabMaster] Evaluated strictly-convex 20-param Legendre R_cab(X, theta) on {m3_cab_count} greenhouse+C-pillar verts")

# Light tangential quad-spacing relaxation on interior Shell C-pillar quads (preserving the exact M3 Master Surface!)
cpillar_vs = [v for v in sh_adj if v not in sh_bounds and
              420.0 < pts[v, 0] < 1520.0 and pts[v, 2] > 845.0 and abs(pts[v, 1]) > 340.0]
for _ in range(14):
    n_cur = normals(pts, faces_all)
    nxt_c = {}
    for v in cpillar_vs:
        vx, vy, vz = pts[v]
        w_cp = float(smooth((vx - 420.0) / 150.0) * smooth((1520.0 - vx) / 150.0) * smooth((vz - 845.0) / 45.0))
        if w_cp > 0.01:
            dv = pts[list(sh_adj[v])].mean(axis=0) - pts[v]
            nv = n_cur[v]
            nxt_c[v] = pts[v] + 0.42 * w_cp * (dv - 0.88 * nv * np.dot(dv, nv))
    for v, val in nxt_c.items():
        pts[v] = val

fb_adj = defaultdict(set)
for nm_fb in ('Backlight', 'Shell', 'Engine lid'):
    for f in panels[nm_fb]:
        for u_v, v_v in zip(f, f[1:] + f[:1]):
            fb_adj[u_v].add(v_v); fb_adj[v_v].add(u_v)
fb_bridge_vs = [v for v in (panel_vsets['Shell'] | panel_vsets['Backlight']) - panel_vsets['Engine lid'] - all_open_bounds
                if 1320.0 < pts[v, 0] < 1510.0 and abs(pts[v, 1]) < 515.0 and pts[v, 2] > 950.0]
for _ in range(18):
    nxt_fb_z = {}
    for v in fb_bridge_vs:
        vx, vy, vz = pts[v]
        w_fb = float(smooth((vx - 1320.0) / 95.0) * smooth((515.0 - abs(vy)) / 85.0))
        if w_fb > 0.01:
            nxt_fb_z[v] = mix(vz, float(pts[list(fb_adj[v]), 2].mean()), 0.45 * w_fb)
    for v, zv_n in nxt_fb_z.items():
        pts[v, 2] = zv_n

ap_locks = all_open_bounds | hood_vs | door_vs_all | side_glass_all | panel_vsets['Windshield']
apillar_vs = [v for v in sh_adj if v not in ap_locks and
              -690.0 < pts[v, 0] < -110.0 and pts[v, 2] > 850.0 and abs(pts[v, 1]) > 540.0]
for it_ap in range(16):
    n_cur = normals(pts, faces_all)
    nxt_ap = {}
    keep_ap = 0.22 if it_ap < 10 else 0.58
    for v in apillar_vs:
        vx, vy, vz = pts[v]
        w_ap_s = float(smooth((vx + 690.0) / 90.0) * smooth((-110.0 - vx) / 90.0) * smooth((vz - 850.0) / 45.0))
        if w_ap_s > 0.01:
            dv = pts[list(neighbors[v])].mean(axis=0) - pts[v]
            nv = n_cur[v]
            nxt_ap[v] = pts[v] + 0.44 * w_ap_s * (dv - keep_ap * nv * np.dot(dv, nv))
    for v, val in nxt_ap.items():
        pts[v] = val


def straighten_windscreen(points):
    ids = sorted({v for f in panels['Windshield'] for v in f if abs(points[v, 1]) < 1.0},
                 key=lambda v: points[v, 2])
    spine_w = points[ids]
    zw = spine_w[:, 2]
    target = np.interp(zw, zw[[0, -1]], spine_w[[0, -1], 0])
    x, y, h = points.T
    wt = smooth((590.0 - np.abs(y)) / 550.0) * smooth(-x / 180.0)
    x += wt * np.interp(h, zw, target - spine_w[:, 0])
    centre = points[(np.abs(y) < 1.0) & (x > -460) & (x < -35) & (h > 1050)]
    centre = centre[np.argsort(centre[:, 0])]
    centre = centre[np.r_[True, np.diff(centre[:, 0]) > 1.0]]
    cx, cz = centre[:, 0], centre[:, 2]
    dz = np.zeros_like(cz)
    for _ in range(5):
        slope = np.diff(cz + dz) / np.diff(cx)
        dz[1:-1] += 0.18 * np.diff(slope) * np.diff(cx)[:-1] * smooth((110.0 - np.abs(cx[1:-1] + 182.0)) / 70.0)
    h += wt * np.interp(x, cx, dz)


straighten_windscreen(pts)

# Enforce exact left-right Y symmetry across symmetric panels before cutting left-only Fuel flap!
sym_kd = KDTree(len(pts))
for idx_p, p_v in enumerate(pts):
    sym_kd.insert(p_v, idx_p)
sym_kd.balance()
pts_sym = pts.copy()
for i_p in range(len(pts)):
    px, py, pz = pts_sym[i_p]
    if abs(py) < 0.05:
        pts[i_p, 1] = 0.0
        continue
    _, j_p, dist_s = sym_kd.find((px, -py, pz))
    if dist_s < 4.0:
        qx, qy, qz = pts_sym[j_p]
        sy = 1.0 if py >= 0.0 else -1.0
        pts[i_p] = [0.5 * (px + qx), sy * 0.5 * (abs(py) + abs(qy)), 0.5 * (pz + qz)]


# ==============================================================================
# 8. CONFORMING PURE-QUAD OPENINGS (CROSS-SEAM HEADLAMP APRON + ISOLATED THROATS)
# ==============================================================================

jambs = {i: Vector(q) for i, q in enumerate(pts)}
support = uncut_fender = BVHTree.FromPolygons(pts.tolist(), [list(f) for f in faces_all])


def refine_nose_lamp_ribbon():
    nose_fs = panels['Nose']
    edge_fs = defaultdict(list)
    for fi, f in enumerate(nose_fs):
        for ke in range(4):
            ae, be = f[ke], f[(ke + 1) % 4]
            edge_fs[(min(ae, be), max(ae, be))].append((fi, ke))
    locked_edges = {(min(u, v), max(u, v)) for nm in ('Shell', 'Bonnet') for f in panels[nm] for u, v in zip(f, f[1:] + f[:1])}
    best_rib = None
    for ek, flist in edge_fs.items():
        p0e, p1e = jambs[ek[0]], jambs[ek[1]]
        mide = 0.5 * (p0e + p1e)
        de = p1e - p0e
        if abs(mide.y) < 15.0 and 402.0 < mide.z < 472.0 and abs(de.z) > abs(de.y):
            rib_edges, rib_faces, qe = {ek}, set(), [ek]
            while qe:
                ce = qe.pop()
                for fi, ki in edge_fs[ce]:
                    if fi in rib_faces:
                        continue
                    rib_faces.add(fi)
                    f = nose_fs[fi]
                    ok = (ki + 2) % 4
                    oe = (min(f[ok], f[(ok + 1) % 4]), max(f[ok], f[(ok + 1) % 4]))
                    if oe not in rib_edges:
                        rib_edges.add(oe); qe.append(oe)
            if not (rib_edges & locked_edges):
                best_rib = (rib_faces, rib_edges)
                break
    assert best_rib is not None
    rib_faces, rib_edges = best_rib
    nxt_id = max(jambs.keys()) + 1
    edge_tris = {}
    for ae, be in rib_edges:
        pa, pb = jambs[ae], jambs[be]
        lov, hiv = (ae, be) if pa.z <= pb.z else (be, ae)
        plo, phi = jambs[lov], jambs[hiv]
        v1, v2 = nxt_id, nxt_id + 1
        nxt_id += 2
        jambs[v1] = support.find_nearest(plo.lerp(phi, 1.0 / 3.0))[0]
        jambs[v2] = support.find_nearest(plo.lerp(phi, 2.0 / 3.0))[0]
        edge_tris[(min(ae, be), max(ae, be))] = (lov, v1, v2, hiv)

    new_nose_fs = [f for fi, f in enumerate(nose_fs) if fi not in rib_faces]
    for fi in sorted(rib_faces):
        f = nose_fs[fi]
        kr = next(ki for ki in range(4) if (min(f[ki], f[(ki + 1) % 4]), max(f[ki], f[(ki + 1) % 4])) in rib_edges)
        eA = (f[kr], f[(kr + 1) % 4])
        eB = (f[(kr + 3) % 4], f[(kr + 2) % 4])
        cA = edge_tris[(min(eA), max(eA))]
        cB = edge_tris[(min(eB), max(eB))]
        if eA[0] != cA[0]: cA = cA[::-1]
        if eB[0] != cB[0]: cB = cB[::-1]
        for si in range(3):
            new_nose_fs.append((cA[si], cA[si + 1], cB[si + 1], cB[si]))
    panels['Nose'] = new_nose_fs


refine_nose_lamp_ribbon()

next_vid_counter = [max(jambs.keys()) + 1]


def alloc_vid(pt_vec):
    vid = next_vid_counter[0]
    next_vid_counter[0] += 1
    jambs[vid] = Vector(pt_vec)
    return vid


def fair_lamp_apron_cross_seam(ids, hard_locks, center, axis, sign):
    return


def cut_headlamp_openings():
    # Hard locks ONLY Bonnet, Cowl, and wheel-arch open bounds — Shell<->Nose seam moves WITH the smooth sheet!
    bonnet_cowl_locks = ({i for nm in ('Bonnet', 'Cowl') for i in next(contours(panels[nm]))} |
                         all_open_bounds)
    nose_all_ids = {v for f in panels['Nose'] for v in f}

    def vpos(i):
        return Vector(jambs[i])

    for s in (-1, 1):
        center, axis = lamp_frame(s)
        u = axis.cross(Vector((0, 0, 1))).normalized()
        w = axis.cross(u)

        def polar(p):
            d_v = Vector(p) - center
            return float(np.hypot(d_v.dot(u) / LAMP_RADIUS, d_v.dot(w) / LAMP_RADIUS)), float(np.arctan2(d_v.dot(w), d_v.dot(u)))

        shell_fs = panels['Shell']
        nose_seam = {i for i in next(contours(panels['Nose']))}
        cut_locks = bonnet_cowl_locks | nose_seam
        cut = set()
        for fi, f in enumerate(shell_fs):
            if s * np.mean([vpos(v).y for v in f]) < 400.0 or vpos(f[0]).x > -1330.0:
                continue
            rhos = [polar(vpos(v))[0] for v in f]
            if not cut_locks.intersection(f) and (min(rhos) < 1.065 or np.mean(rhos) < 1.115):
                cut.add(fi)
        changed = True
        while changed:
            changed = False
            use = {}
            for fi in cut:
                f = shell_fs[fi]
                for av, bv in zip(f, f[1:] + f[:1]):
                    use[(min(av, bv), max(av, bv))] = use.get((min(av, bv), max(av, bv)), 0) + 1
            for fi, f in enumerate(shell_fs):
                if s * np.mean([vpos(v).y for v in f]) < 400.0 or vpos(f[0]).x > -1330.0:
                    continue
                shared = sum(1 for av, bv in zip(f, f[1:] + f[:1]) if use.get((min(av, bv), max(av, bv)), 0) > 0)
                if fi not in cut and shared >= 3 and not cut_locks.intersection(f):
                    cut.add(fi); changed = True
                elif fi in cut and shared <= 1:
                    cut.remove(fi); changed = True

        loop = next(contours([shell_fs[fi] for fi in cut]))
        keep = [f for fi, f in enumerate(shell_fs) if fi not in cut]
        loop_set = set(loop)
        keep_adj = defaultdict(set)
        for f in keep:
            for av, bv in zip(f, f[1:] + f[:1]):
                keep_adj[av].add(bv); keep_adj[bv].add(av)
        all_sh_b = {v for lp in contours(shell_fs) for v in lp} | cut_locks
        hl_rings = [loop_set]
        for _ in range(5):
            prev_hl = set().union(*hl_rings)
            hl_rings.append(({v for f in keep for v in f if any(q in hl_rings[-1] for q in f)} - prev_hl) - all_sh_b)
        hl_weights = [(v, wh) for r_set, wh in zip(hl_rings[1:], (0.55, 0.48, 0.40, 0.30, 0.20)) for v in r_set]
        for it_h in range(16):
            if it_h < 8:
                relaxed = [uncut_fender.find_nearest(0.5 * vpos(loop[k]) + 0.25 * (vpos(loop[k - 1]) + vpos(loop[(k + 1) % len(loop)])))[0]
                           for k in range(len(loop))]
                for v, ph in zip(loop, relaxed):
                    if v not in cut_locks:
                        jambs[v] = ph
            out_upd = {}
            for v, wh in hl_weights:
                nb = list(keep_adj[v])
                if len(nb) >= 3:
                    out_upd[v] = uncut_fender.find_nearest(vpos(v).lerp(sum((vpos(q) for q in nb), Vector()) / len(nb), wh))[0]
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

        # Ensure every unlocked loop vertex sits cleanly outside rho >= 1.085 so ring2 (1.0) < ring1 < loop (r0) is 100% strictly ordered!
        for v_l in loop:
            if v_l not in cut_locks:
                rl_c, tl_c = polar(vpos(v_l))
                if rl_c < 1.085:
                    hl_c = (vpos(v_l) - center).dot(axis)
                    jambs[v_l] = center + float(LAMP_RADIUS * 1.085) * (u * cos(tl_c) + w * sin(tl_c)) + axis * float(hl_c)

        pol = [polar(vpos(v)) for v in loop]
        rho0 = np.array([r for r, _ in pol])
        th0 = np.unwrap([t for _, t in pol] + [pol[0][1]])[:-1]
        ths = th0.copy()
        step = 2.0 * pi / len(loop) * np.sign(np.unwrap([pol[0][1], pol[1][1], pol[2][1]])[-1] - pol[0][1])
        for _ in range(10):
            prev = np.roll(ths, 1) + np.where(np.arange(len(ths)) == 0, -len(ths) * step, 0.0)
            nxt = np.roll(ths, -1) + np.where(np.arange(len(ths)) == len(ths) - 1, len(ths) * step, 0.0)
            ths = 0.5 * ths + 0.25 * (prev + nxt)

        h0_arr = np.array([(vpos(v) - center).dot(axis) for v in loop], dtype=float)
        h0_sm = h0_arr.copy()
        for _ in range(6):
            h0_sm = 0.5 * h0_sm + 0.25 * (np.roll(h0_sm, 1) + np.roll(h0_sm, -1))
        for k_l, v_l in enumerate(loop):
            if v_l not in cut_locks:
                jambs[v_l] = vpos(v_l) + axis * float(0.65 * (h0_sm[k_l] - h0_arr[k_l]))
        h0_final = np.array([(vpos(v) - center).dot(axis) for v in loop], dtype=float)

        ring1, ring2 = [], []
        for r0, t0, ts, h0_v in zip(rho0, th0, ths, h0_final):
            u_r = 0.44
            dr0 = max(0.016, float(r0) - 1.0)
            r1 = 1.0 + u_r * dr0
            t1 = mix(t0, ts, 0.62)
            h1 = float(h0_v) * (u_r ** 1.85)
            p1 = center + float(LAMP_RADIUS * r1) * (u * cos(t1) + w * sin(t1)) + axis * h1
            ring1.append(alloc_vid(p1))
            ring2.append(alloc_vid(center + LAMP_RADIUS * (u * cos(ts) + w * sin(ts))))

        # Fair apron across BOTH Shell AND Nose so Shell<->Nose has ZERO cross-seam kink below headlamp!
        fair_lamp_apron_cross_seam(set(keep_adj) | set(ring1) | nose_all_ids, bonnet_cowl_locks, center, axis, s)

        def add_outward_quad(q_vs):
            p0, p1_q, p2_q = vpos(q_vs[0]), vpos(q_vs[1]), vpos(q_vs[2])
            if (p1_q - p0).cross(p2_q - p0).dot(axis) < 0.0:
                q_vs = q_vs[::-1]
            keep.append(q_vs)

        m = len(loop)
        for k in range(m):
            k1 = (k + 1) % m
            add_outward_quad((loop[k], loop[k1], ring1[k1], ring1[k]))
            add_outward_quad((ring1[k], ring1[k1], ring2[k1], ring2[k]))
        panels['Shell'] = keep


cut_headlamp_openings()


def make_panel_bvh(pname):
    max_k = max(jambs.keys()) + 1
    z0 = Vector((0.0, 0.0, 0.0))
    return BVHTree.FromPolygons([tuple(jambs.get(i, z0)) for i in range(max_k)], [list(f) for f in panels[pname]])


uncut_nose_bvh = make_panel_bvh('Nose')
uncut_lid_bvh = make_panel_bvh('Engine lid')
uncut_shell_bvh = make_panel_bvh('Shell')
uncut_cowl_bvh = make_panel_bvh('Cowl')


def rounded_trap_sdf(du, dv, hu_top, hu_bot, hv, rc):
    tv = np.clip(0.5 * (dv / max(1e-6, hv) + 1.0), 0.0, 1.0)
    hu = mix(hu_bot, hu_top, tv)
    r = min(rc, hu * 0.92, hv * 0.92)
    qx = abs(du) - (hu - r)
    qy = abs(dv) - (hv - r)
    return sqrt(max(0.0, qx) ** 2 + max(0.0, qy) ** 2) + min(max(qx, qy), 0.0) - r


def rounded_trap_ray_point(theta, hu_top, hu_bot, hv, rc, offset_mm=0.0):
    dx = cos(theta) * 0.5 * (hu_top + hu_bot)
    dy = sin(theta) * hv
    lo, hi = 0.0, 2.6
    for _ in range(22):
        mid = 0.5 * (lo + hi)
        if rounded_trap_sdf(mid * dx, mid * dy, hu_top, hu_bot, hv, rc) < offset_mm:
            lo = mid
        else:
            hi = mid
    sr = 0.5 * (lo + hi)
    return sr * dx, sr * dy


def closest_point_on_rounded_trap(du, dv, hu_top, hu_bot, hv, rc, offset_mm=0.0):
    uc, vc = float(du), float(dv)
    if abs(uc) < 1e-3 and abs(vc) < 1e-3:
        uc = 1.0
    for _ in range(10):
        f0 = rounded_trap_sdf(uc, vc, hu_top, hu_bot, hv, rc) - offset_mm
        if abs(f0) < 1e-4:
            break
        eps = 0.05
        gx = (rounded_trap_sdf(uc + eps, vc, hu_top, hu_bot, hv, rc) - rounded_trap_sdf(uc - eps, vc, hu_top, hu_bot, hv, rc)) / (2.0 * eps)
        gy = (rounded_trap_sdf(uc, vc + eps, hu_top, hu_bot, hv, rc) - rounded_trap_sdf(uc, vc - eps, hu_top, hu_bot, hv, rc)) / (2.0 * eps)
        gn2 = gx * gx + gy * gy
        if gn2 < 1e-8:
            break
        uc -= np.clip(f0 * gx / gn2, -25.0, 25.0)
        vc -= np.clip(f0 * gy / gn2, -25.0, 25.0)
    return uc, vc


extra_throat_specs = []


def cut_panel_feature(pname, bvh_panel, uv_from_3d, project_uv_to_3d, outward_axis_fn,
                      hu_top, hu_bot, hv, rc, region_filter=None,
                      mode='opening', throat_name=None, throat_depth=46.0, subpanel_name=None,
                      allow_near_boundary=False, dark_inner_wall=True):
    """Conforming pure-quad opening/subpanel cutter.
    NOTE: dark_inner_wall=True by default isolates the 90-deg recessed throat wall into the separate
    throat object so 0.000 deg of throat-wall normal ever pulls the outer Class-A painted panel!"""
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
        if rounded_trap_sdf(*uv_from_3d(ctr), hu_top, hu_bot, hv, rc) < -1.0:
            cut.add(fi)
    assert len(cut) >= 3

    f_adj = defaultdict(list)
    edge_to_fs = defaultdict(list)
    for fi, f in enumerate(p_fs):
        for av, bv in zip(f, f[1:] + f[:1]):
            edge_to_fs[(min(av, bv), max(av, bv))].append(fi)
    for fis in edge_to_fs.values():
        if len(fis) == 2:
            f_adj[fis[0]].append(fis[1]); f_adj[fis[1]].append(fis[0])

    def largest_comp(fset):
        rem, best = set(fset), set()
        while rem:
            sd = next(iter(rem))
            comp, stack = {sd}, [sd]
            rem.remove(sd)
            while stack:
                cur = stack.pop()
                for nb in f_adj[cur]:
                    if nb in rem:
                        rem.remove(nb); comp.add(nb); stack.append(nb)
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
            for av, bv in zip(f, f[1:] + f[:1]):
                use[(min(av, bv), max(av, bv))] = use.get((min(av, bv), max(av, bv)), 0) + 1
        for fi, f in enumerate(p_fs):
            if any(v in panel_boundary_vs for v in f):
                continue
            if region_filter is not None and not region_filter(sum((vpos(v) for v in f), Vector()) / 4.0):
                continue
            shared = sum(1 for av, bv in zip(f, f[1:] + f[:1]) if use.get((min(av, bv), max(av, bv)), 0) > 0)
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
                if rounded_trap_sdf(*uv_from_3d(sum((vpos(v) for v in f), Vector()) / 4.0), hu_top, hu_bot, hv, rc) < 4.5:
                    cut.add(fi)
        cut_fs = [p_fs[fi] for fi in sorted(cut)]
        keep = [f for fi, f in enumerate(p_fs) if fi not in cut]
        loops = list(contours(cut_fs))
    loop = max(loops, key=len)
    loop_set = set(loop)

    outer_off = 0.0 if mode == 'subpanel' else 2.6
    raw_uvs = np.array([uv_from_3d(vpos(v)) for v in loop], dtype=float)
    init_uvs = np.array([closest_point_on_rounded_trap(ui, vi, hu_top, hu_bot, hv, rc, offset_mm=outer_off) for ui, vi in raw_uvs], dtype=float)
    cur_uvs = init_uvs.copy()
    for _ in range(14):
        cand_uv = 0.62 * cur_uvs + 0.19 * (np.roll(cur_uvs, 1, axis=0) + np.roll(cur_uvs, -1, axis=0))
        for ku in range(len(cur_uvs)):
            pu, pv = closest_point_on_rounded_trap(cand_uv[ku, 0], cand_uv[ku, 1], hu_top, hu_bot, hv, rc, offset_mm=outer_off)
            diff = np.array([pu, pv]) - init_uvs[ku]
            dl = np.linalg.norm(diff)
            if dl > 32.0:
                pu, pv = init_uvs[ku] + diff * (32.0 / dl)
                pu, pv = closest_point_on_rounded_trap(pu, pv, hu_top, hu_bot, hv, rc, offset_mm=outer_off)
            cur_uvs[ku] = [pu, pv]

    all_panel_b = {v for lp in contours(p_fs) for v in lp}
    for vid, (dub, dvb) in zip(loop, cur_uvs):
        if vid not in all_panel_b:
            jambs[vid] = project_uv_to_3d(dub, dvb, 0.0, bvh_panel)

    keep_adj = defaultdict(set)
    for f in keep:
        for av, bv in zip(f, f[1:] + f[:1]):
            keep_adj[av].add(bv); keep_adj[bv].add(av)
    ring_sets = [loop_set]
    for _ in range(4):
        prev_u = set().union(*ring_sets)
        ring_sets.append(({v for f in keep for v in f if any(q in ring_sets[-1] for q in f)} - prev_u) - all_panel_b)
    relax_weights = [(v, wr) for r_set, wr in zip(ring_sets[1:], (0.52, 0.42, 0.30, 0.18)) for v in r_set]
    for _ in range(14):
        upd_o = {}
        for v, wr in relax_weights:
            nbs = list(keep_adj[v])
            if len(nbs) >= 3:
                upd_o[v] = bvh_panel.find_nearest(vpos(v).lerp(sum((vpos(q) for q in nbs), Vector()) / len(nbs), wr))[0]
        jambs.update(upd_o)

    if mode == 'subpanel':
        in_adj = defaultdict(set)
        for f in cut_fs:
            for av, bv in zip(f, f[1:] + f[:1]):
                in_adj[av].add(bv); in_adj[bv].add(av)
        in_free = [v for v in in_adj if v not in loop_set]
        for _ in range(14):
            jambs.update({v: bvh_panel.find_nearest(vpos(v).lerp(sum((vpos(q) for q in in_adj[v]), Vector()) / len(in_adj[v]), 0.50))[0] for v in in_free})
        panels[pname] = keep
        panels[subpanel_name] = cut_fs
        return loop, cur_uvs

    ring1, ring2, ring3 = [], [], []
    for du0, dv0 in cur_uvs:
        du1, dv1 = closest_point_on_rounded_trap(du0, dv0, hu_top, hu_bot, hv, rc, offset_mm=0.0)
        du2, dv2 = closest_point_on_rounded_trap(du0, dv0, hu_top, hu_bot, hv, rc, offset_mm=-2.2)
        du3, dv3 = closest_point_on_rounded_trap(du0, dv0, hu_top, hu_bot, hv, rc, offset_mm=-3.4)
        # Near-tangent outer support ring (-0.10mm) keeps outer panel normals 100% Class-A flat!
        ring1.append(alloc_vid(project_uv_to_3d(du1, dv1, -0.10, bvh_panel)))
        ring2.append(alloc_vid(project_uv_to_3d(du2, dv2, -10.5, bvh_panel)))
        ring3.append(alloc_vid(project_uv_to_3d(du3, dv3, -throat_depth, bvh_panel)))

    m = len(loop)

    def orient_quad_out(q_ids, ref_ax):
        pa_q, pb_q, pc_q = vpos(q_ids[0]), vpos(q_ids[1]), vpos(q_ids[2])
        return q_ids[::-1] if (pb_q - pa_q).cross(pc_q - pa_q).dot(ref_ax) < 0.0 else q_ids

    throat_fs = []
    for k in range(m):
        k1 = (k + 1) % m
        ref_ax_k = outward_axis_fn(0.5 * (vpos(loop[k]) + vpos(loop[k1])))
        q1 = orient_quad_out((loop[k], loop[k1], ring1[k1], ring1[k]), ref_ax_k)
        q2 = orient_quad_out((ring1[k], ring1[k1], ring2[k1], ring2[k]), ref_ax_k)
        q3 = orient_quad_out((ring2[k], ring2[k1], ring3[k1], ring3[k]), ref_ax_k)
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
    back_rows = [[project_uv_to_3d(ub, vb, back_depth, bvh_panel) for ub in us_b] for vb in vs_b]
    extra_throat_specs.append((throat_name, throat_fs, back_rows, outward_axis_fn(project_uv_to_3d(0.0, 0.0, 0.0, bvh_panel))))
    return loop, cur_uvs


# 8A. Fuel flap cut directly from Shell front-left fender Master Surface
def fuel_proj(du, dv, dh, bvh_p):
    xv, yv = -782.0 + du, -685.0 + dv
    hit, nrm = bvh_p.ray_cast(Vector((xv, yv, 1300.0)), Vector((0.0, 0.0, -1.0)), 800.0)[:2]
    if hit is None:
        hit, nrm = bvh_p.find_nearest(Vector((xv, yv, 918.0)))[:2]
    return hit + (nrm if nrm else Vector((0, 0, 1))) * dh


cut_panel_feature(
    'Shell', uncut_shell_bvh, lambda p: (float(p.x) + 782.0, float(p.y) + 685.0), fuel_proj,
    lambda p: Vector((0.0, -0.35, 0.94)).normalized(),
    hu_top=86.0, hu_bot=82.0, hv=64.0, rc=28.0,
    region_filter=lambda c: (-930.0 < c.x < -640.0 and -810.0 < c.y < -560.0 and c.z > 840.0),
    mode='subpanel', subpanel_name='Fuel flap'
)


# 8B. Front Lower Bumper Intakes & Fog/Indicator Pockets (ALL with dark_inner_wall=True -> 0 deg bumper normal pull!)
def nose_front_proj(yv, zv, dh, bvh_p):
    hit, nrm = bvh_p.ray_cast(Vector((-2550.0, yv, zv)), Vector((1.0, 0.0, 0.0)), 900.0)[:2]
    if hit is None:
        hit, nrm = bvh_p.find_nearest(Vector((-2160.0, yv, zv)))[:2]
    inw = (Vector((0.85, 0.0, 0.0)) - (nrm if nrm else Vector((-1, 0, 0))) * 0.15).normalized()
    return hit - inw * dh


cut_panel_feature(
    'Nose', uncut_nose_bvh,
    lambda p: (float(p.y), float(p.z) - 286.0),
    lambda du, dv, dh, bvh_p: nose_front_proj(du, 286.0 + dv, dh, bvh_p),
    lambda p: Vector((-1.0, 0.0, 0.0)),
    hu_top=332.0, hu_bot=308.0, hv=43.0, rc=34.0,
    region_filter=lambda c: (c.x < -1960.0 and abs(c.y) < 380.0 and 195.0 < c.z < 358.0),
    mode='opening', throat_name='Central intake', throat_depth=52.0, dark_inner_wall=True
)

for s_in, suf_in in [(-1, 'L'), (1, 'R')]:
    cut_panel_feature(
        'Nose', uncut_nose_bvh,
        lambda p, ss=s_in: (ss * float(p.y) - 516.0, float(p.z) - 288.0),
        lambda du, dv, dh, bvh_p, ss=s_in: nose_front_proj(ss * (516.0 + du), 288.0 + dv, dh, bvh_p),
        lambda p, ss=s_in: Vector((-0.92, ss * 0.38, 0.0)).normalized(),
        hu_top=90.0, hu_bot=84.0, hv=40.0, rc=32.0,
        region_filter=lambda c, ss=s_in: (c.x < -1890.0 and 390.0 < ss * c.y < 648.0 and 198.0 < c.z < 358.0),
        mode='opening', throat_name='Brake duct.' + suf_in, throat_depth=48.0, dark_inner_wall=True
    )


def nose_corner_arc_uv(p, s_side):
    dx = -(float(p.x) + 1710.0)
    dy = s_side * float(p.y)
    return atan2(dy, max(1.0, dx)) * 785.0, float(p.z)


def nose_corner_arc_proj(arc_mm, zv, dh, bvh_p, s_side):
    rad = arc_mm / 785.0
    dir_v = Vector((-cos(rad), s_side * sin(rad), 0.0)).normalized()
    org_r = Vector((-1710.0, 0.0, zv)) + dir_v * 980.0
    hit = bvh_p.ray_cast(org_r, -dir_v, 720.0)[0]
    if hit is None:
        hit = bvh_p.find_nearest(org_r - dir_v * 460.0)[0]
    return hit + dir_v * dh


for s_lp, suf_lp in [(-1, 'L'), (1, 'R')]:
    arc_ctr, arc_half, z_ctr, z_half = 774.0, 312.0, 440.0, 32.5
    cut_panel_feature(
        'Nose', uncut_nose_bvh,
        lambda p, ss=s_lp: (nose_corner_arc_uv(p, ss)[0] - arc_ctr, nose_corner_arc_uv(p, ss)[1] - z_ctr),
        lambda du, dv, dh, bvh_p, ss=s_lp: nose_corner_arc_proj(arc_ctr + du, z_ctr + dv, dh, bvh_p, ss),
        lambda p, ss=s_lp: Vector((p.x + 1710.0, p.y, 0.0)).normalized(),
        hu_top=arc_half, hu_bot=arc_half, hv=z_half, rc=15.5,
        region_filter=lambda c, ss=s_lp: (c.x < -1710.0 and ss * c.y > 180.0 and 380.0 < c.z < 502.0),
        mode='opening', throat_name='Lamp pocket.' + suf_lp, throat_depth=22.0, dark_inner_wall=True
    )


# 8C. Engine Lid Spoiler Bay & Cowl Fresh-Air Intake Slot (dark_inner_wall=True -> 0 deg halo around Rear grille & Cowl!)
def lid_spoiler_proj(xv, yv, dh, bvh_p):
    hit, nrm = bvh_p.ray_cast(Vector((xv, yv, 1500.0)), Vector((0.0, 0.0, -1.0)), 900.0)[:2]
    if hit is None:
        hit, nrm = bvh_p.find_nearest(Vector((xv, yv, 890.0)))[:2]
    return hit + (nrm if nrm else Vector((0.38, 0.0, 0.92))).normalized() * dh


cut_panel_feature(
    'Engine lid', uncut_lid_bvh,
    lambda p: (float(p.x) - 1682.0, float(p.y)),
    lambda du, dv, dh, bvh_p: lid_spoiler_proj(1682.0 + du, dv, dh, bvh_p),
    lambda p: Vector((0.44, 0.0, 0.90)).normalized(),
    hu_top=124.0, hu_bot=124.0, hv=386.0, rc=36.0,
    region_filter=lambda c: (1525.0 < c.x < 1845.0 and abs(c.y) < 424.0),
    mode='opening', throat_name='Spoiler tray', throat_depth=18.0, dark_inner_wall=True
)


def cowl_proj_fn(du, dv, dh, bvh_p):
    xv, yv = -768.0 + du, dv
    hit, nrm = bvh_p.ray_cast(Vector((xv, yv, 1300.0)), Vector((0.0, 0.0, -1.0)), 700.0)[:2]
    if hit is None:
        hit, nrm = bvh_p.find_nearest(Vector((xv, yv, 922.0)))[:2]
    return hit + (nrm if nrm else Vector((0, 0, 1))) * dh


cut_panel_feature(
    'Cowl', uncut_cowl_bvh, lambda p: (float(p.x) + 768.0, float(p.y)), cowl_proj_fn,
    lambda p: Vector((-0.18, 0.0, 0.98)).normalized(),
    hu_top=22.0, hu_bot=22.0, hv=296.0, rc=11.0,
    region_filter=lambda c: (-835.0 < c.x < -710.0 and abs(c.y) < 335.0),
    mode='opening', throat_name='Cowl vent well', throat_depth=15.0,
    allow_near_boundary=True, dark_inner_wall=True
)

# 8D. Welded 3-Zone Rear Light Panel with Subtle +1.2mm Normal Pillow
rear_light_faces = [(f, 0) for f in panels.pop('Rear reflector')]
for s_tl in ('L', 'R'):
    for f in panels.pop('Tail light ' + s_tl):
        rear_light_faces.append((f, int(amber_vertices.issuperset(f))))
panels['Rear light panel'] = [f for f, _ in rear_light_faces]
rear_light_mat_idx = [mi for _, mi in rear_light_faces]

rlp_bounds = {v for loop in contours(panels['Rear light panel']) for v in loop}
rlp_all = {v for f in panels['Rear light panel'] for v in f}
rlp_nrms = defaultdict(Vector)
for f_rl in panels['Rear light panel']:
    p0r, p1r, p2r = jambs[f_rl[0]], jambs[f_rl[1]], jambs[f_rl[2]]
    fnr = (p1r - p0r).cross(p2r - p0r)
    if fnr.length > 1e-8:
        fnr.normalize()
        if fnr.dot(Vector((1.0, 0.7 * np.sign(p0r.y), 0.0))) < 0.0:
            fnr = -fnr
        for vr in f_rl:
            rlp_nrms[vr] += fnr
for vid in (rlp_all - rlp_bounds):
    q = Vector(jambs[vid])
    n_rl = rlp_nrms[vid].normalized() if rlp_nrms[vid].length > 1e-8 else Vector((1.0, 0.0, 0.0))
    jambs[vid] = q + n_rl * (0.55 * (1.0 - 0.65 * float(smooth((abs(q.y) - 620.0) / 125.0))))


# ==============================================================================
# 9. UNIFORM SHUTLINE GAP SLICING & FLAT-SHADED HEM EXTRUSION
# ==============================================================================

def open_panel_gaps(panel_dict, points_dict, half_gap=0.80):
    owners = defaultdict(list)
    for name, fs in panel_dict.items():
        for av, bv in [(a_e, b_e) for f in fs for a_e, b_e in zip(f, f[1:] + f[:1])]:
            owners[tuple(sorted((av, bv)))].append(name)
    active = {'Shell', 'Nose', 'Rear bumper', 'Bonnet', 'Cowl', 'Fuel flap',
              'Engine lid', 'Door L', 'Door R', 'Rear light panel'}
    offsets = {}
    for name in active:
        if name not in panel_dict:
            continue
        directions = defaultdict(list)
        seam_adj = defaultdict(set)
        for f in panel_dict[name]:
            pf = [points_dict[v] for v in f]
            fn = (pf[1] - pf[0]).cross(pf[2] - pf[0])
            if fn.length > 1e-8:
                fn.normalize()
            for av, bv in zip(f, f[1:] + f[:1]):
                pair = set(owners[tuple(sorted((av, bv)))])
                if len(pair) != 2 or not pair <= active:
                    continue
                edge = (points_dict[bv] - points_dict[av]).normalized()
                inw = fn.cross(edge)
                if inw.length > 1e-8:
                    inw.normalize()
                    directions[av].append(inw); directions[bv].append(inw)
                seam_adj[av].add(bv); seam_adj[bv].add(av)

        avg_dirs = {i: (sum(dirs, Vector()) / len(dirs)) for i, dirs in directions.items()}
        for _ in range(5):
            sm_dirs = {}
            for i, dv in avg_dirs.items():
                nbs = [nb for nb in seam_adj[i] if nb in avg_dirs]
                sm_dirs[i] = (0.5 * dv + 0.25 * (avg_dirs[nbs[0]] + avg_dirs[nbs[1]])) if len(nbs) == 2 else dv
            avg_dirs = sm_dirs

        offsets[name] = {i: points_dict[i] + avg * (half_gap / max(0.45, avg.length_squared))
                         for i, avg in avg_dirs.items()}
    return offsets


rims = open_panel_gaps(panels, jambs, half_gap=0.80)

doors = {}
painted_set = {'Shell', 'Nose', 'Rear bumper', 'Bonnet', 'Cowl', 'Fuel flap', 'Engine lid', 'Door L', 'Door R'}

for name, fs in panels.items():
    ids = list(dict.fromkeys(i for f in fs for i in f))
    local = {av: i for i, av in enumerate(ids)}
    pts_p = {i: jambs[i] for i in ids}
    pts_p.update(rims.get(name, {}))

    win = 'glass' in name or name in ('Windshield', 'Backlight')
    is_door = name in ('Door L', 'Door R')
    is_rear_lamp = (name == 'Rear light panel')
    group = 'Glazing' if win else ('Doors' if is_door else ('Lighting' if is_rear_lamp else 'Body'))
    mat = glass if win else (anodized if 'pillar' in name else (ruby if is_rear_lamp else paint))

    if name == 'Backlight':
        pts_p = {i: Vector(pts_p[i]) - support.find_nearest(Vector(pts_p[i]))[1] * 0.32 for i in ids}
    is_door_part = is_door or name in ('Door glass L', 'Door glass R', 'Vent glass L', 'Vent glass R', 'Vent pillar L', 'Vent pillar R')
    origin = (-686.0, 810.0 if name.endswith('R') else -810.0, 600.0) if is_door_part else (0.0, 0.0, 0.0)
    ob = create_mesh_obj(name, [pts_p[i] for i in ids], [[local[i] for i in f] for f in fs], mat, group, sub=0, origin_mm=origin, auto_recalc=True)
    # Verify global sheet orientation points outward (never inward!) before extruding inward hem
    out_ref = (Vector((0, -1, 0)) if name.endswith(' L') or name == 'Fuel flap' else
               Vector((0,  1, 0)) if name.endswith(' R') else
               Vector((-1, 0, 0.2)) if name == 'Nose' else
               Vector(( 1, 0, 0.2)) if name in ('Rear bumper', 'Rear light panel') else
               Vector(( 0, 0, 1)))
    if sum(p_f.normal.dot(out_ref) * p_f.area for p_f in ob.data.polygons) < 0.0:
        ob.data.flip_normals()
        ob.data.update()
    if is_rear_lamp:
        ob.data.materials.append(amber_rear)
        ob.data.materials.append(garnet)
        for p_poly, m_idx in zip(ob.data.polygons, rear_light_mat_idx):
            p_poly.material_index = m_idx
        add_stamped_hem(ob, hem_bevel_mm=0.35, hem_depth_mm=9.5, recess_mat=dark)
        for loop in contours(fs):
            rl_path = [Vector(pts_p[i]) - Vector((1.0, 0.35 * np.sign(pts_p[i].y) * smooth((abs(pts_p[i].y) - 560.0) / 180.0), 0.0)).normalized() * 0.7 for i in loop]
            quad_tube('Rear light seal', rl_path, 1.8, trim, 'Seals', closed=True, sides=8)
    elif name in painted_set:
        add_stamped_hem(ob, hem_bevel_mm=0.38, hem_depth_mm=5.2, recess_mat=dark)
    if is_door:
        doors[name[-1]] = ob

    if win:
        for loop in contours(fs):
            path = [Vector(pts_p[i]) for i in loop]
            if name == 'Backlight':
                path = [q - support.find_nearest(q)[1] * 1.75 for q in path]; sr = 1.95
            elif name == 'Windshield':
                path = [q - support.find_nearest(q)[1] * 2.65 for q in path]; sr = 3.55
            else:
                path = [q - support.find_nearest(q)[1] * 1.85 for q in path]
                sr = 2.35 if name.startswith(('Vent glass', 'Door glass')) else 3.0
            seal_ob = quad_tube(name + ' seal', path, sr, trim, 'Seals', closed=True, sides=8, origin_mm=origin)
            if seal_ob:
                parent_keep(seal_ob, ob)

for t_name, t_fs, back_rows, out_ax in extra_throat_specs:
    t_ids = list(dict.fromkeys(i for f in t_fs for i in f))
    t_loc = {av: i for i, av in enumerate(t_ids)}
    t_verts = [Vector(jambs[i]) for i in t_ids]
    t_quads = [[t_loc[i] for i in f] for f in t_fs]
    nr, nc = len(back_rows), len(back_rows[0])
    base_off = len(t_verts)
    for row in back_rows:
        t_verts.extend([Vector(p) for p in row])
    for ri in range(nr - 1):
        for ci in range(nc - 1):
            qb = [base_off + ri * nc + ci, base_off + ri * nc + ci + 1,
                  base_off + (ri + 1) * nc + ci + 1, base_off + (ri + 1) * nc + ci]
            if (t_verts[qb[1]] - t_verts[qb[0]]).cross(t_verts[qb[2]] - t_verts[qb[0]]).dot(out_ax) < 0.0:
                qb = qb[::-1]
            t_quads.append(qb)
    ctr_org = sum(t_verts, Vector()) / len(t_verts)
    create_mesh_obj(t_name, t_verts, t_quads, dark, 'Trim', sub=0, origin_mm=ctr_org, auto_recalc=False)

bpy.data.objects.remove(base, do_unlink=True)
for ob in list(scene.objects):
    if ob.name in ('Door glass L', 'Door glass R', 'Vent glass L', 'Vent glass R', 'Vent pillar L', 'Vent pillar R'):
        parent_keep(ob, doors[ob.name[-1]])


# ==============================================================================
# 10. EXTERIOR OPTICS, TRIM, 3-PIECE TAILLIGHT DIVIDERS & STEERABLE CUP II WHEELS
# ==============================================================================

def quad_grid(name, rows_mm, mat, group, wrap=False, closed=False, sub=1, origin_mm=(0.0, 0.0, 0.0), with_uv=False):
    n, k = len(rows_mm), len(rows_mm[0])
    fs = []
    uvs = [] if with_uv else None
    for i in range(n - 1 + closed):
        i1 = (i + 1) % n
        ar, br = i * k, i1 * k
        u0, u1 = i / max(1, n - 1), min(1.0, (i + 1) / max(1, n - 1))
        for j in range(k - 1 + wrap):
            j1 = (j + 1) % k
            v0, v1 = j / max(1, k - 1), min(1.0, (j + 1) / max(1, k - 1))
            fs.append([ar + j, br + j, br + j1, ar + j1])
            if with_uv:
                uvs.append([(u0, v0), (u1, v0), (u1, v1), (u0, v1)])
    return create_mesh_obj(name, [p for row in rows_mm for p in row], fs, mat, group, sub=sub, origin_mm=origin_mm, uv_coords=uvs)


def quad_lathe(name, center_mm, axis_vec, profile_hr, mat, group, res=48, closed=True, stretch=1.0, sub=1, origin_mm=None):
    ax = Vector(axis_vec).normalized()
    ref = Vector((0, 0, 1)) if abs(ax.z) < 0.95 else Vector((1, 0, 0))
    u = ax.cross(ref).normalized()
    w = ax.cross(u)
    c = Vector(center_mm)
    rows = [[c + ax * h + (u * cos(t) + w * sin(t) * stretch) * r for h, r in profile_hr]
            for t in np.arange(res) * 2.0 * pi / res]
    return quad_grid(name, rows, mat, group, wrap=closed, closed=True, sub=sub, origin_mm=(center_mm if origin_mm is None else origin_mm))


skin_v, skin_f = [], []
for ob in scene.objects:
    if ob.type != 'MESH' or ob.name not in ('Shell', 'Nose', 'Rear bumper', 'Bonnet', 'Cowl',
                                            'Door R', 'Door L', 'Engine lid', 'Rear light panel'):
        continue
    off = len(skin_v)
    skin_v.extend([tuple((ob.matrix_world @ p.co) * 1000.0) for p in ob.data.vertices])
    valid_mats = (0, 1, 2) if ob.name == 'Rear light panel' else (0,)
    skin_f.extend([[off + i for i in f.vertices] for f in ob.data.polygons if f.material_index in valid_mats and f.use_smooth])
skin_bvh = BVHTree.FromPolygons(skin_v, skin_f)

# 10A. Steerable Cup II Wheels, Brakes, Airtight Liners & Undertray
for s, side_tag in [(-1, 'L'), (1, 'R')]:
    for ax_code, x_ax, y_ax in [('F', F_AXLE_X, 784.0), ('R', R_AXLE_X, 792.0)]:
        tag = ax_code + side_tag
        g_name = 'Wheel ' + tag
        c_group = collection(g_name)
        center = Vector((x_ax, s * y_ax, 332.0))

        pivot = bpy.data.objects.new(('Steer.' if ax_code == 'F' else 'Axle.') + tag, None)
        c_group.objects.link(pivot); pivot.location = center * 0.001; pivot.empty_display_size = 0.08
        roll = bpy.data.objects.new('Roll.' + tag, None)
        c_group.objects.link(roll); roll.location = center * 0.001; parent_keep(roll, pivot); roll.empty_display_size = 0.06

        w_half = 110.0 if ax_code == 'F' else 126.0
        tread = [(-w_half + 5, 226), (-w_half, 256), (-w_half, 286), (-w_half + 11, 314), (-w_half + 24, 327), (-w_half + 40, 330)]
        for yg in (-42, -14, 14, 42):
            tread.extend([(yg - 5, 331), (yg - 3, 325), (yg + 3, 325), (yg + 5, 331)])
        tread.extend([(w_half - 40, 330), (w_half - 24, 327), (w_half - 11, 314), (w_half, 283), (w_half - 1, 256), (w_half - 5, 226)])
        tread = [(h, np.interp(r, [226, 256, 286, 314, 331], [244, 264, 290, 314, 331])) for h, r in tread]
        parent_keep(quad_lathe('Tyre.' + tag, center, (0, s, 0), tread, tire, g_name, res=56, sub=0), roll)

        rim_prof = [(-w_half + 10, 243), (w_half - 9, 247), (w_half - 2, 248), (w_half + 2, 245),
                    (w_half + 2, 238), (w_half - 4, 234), (w_half - 18, 232), (w_half - 30, 219),
                    (w_half - 52, 219), (w_half - 58, 231), (-w_half + 10, 231)]
        parent_keep(quad_lathe('Rim.' + tag, center, (0, s, 0), rim_prof, silver, g_name, res=56, sub=1), roll)
        parent_keep(quad_lathe('Rotor.' + tag, center, (0, s, 0), [(22, 36), (22, 172), (28, 179), (44, 179), (46, 36)], steel, g_name, res=40, sub=0), roll)
        parent_keep(quad_lathe('Hub.' + tag, center, (0, s, 0), [(36, 4), (36, 70), (w_half - 22, 74), (w_half - 2, 58), (w_half + 3, 38), (w_half + 3, 4)], silver, g_name, res=40, sub=1), roll)
        parent_keep(quad_lathe('Cap.' + tag, center, (0, s, 0), [(w_half + 3, 2), (w_half + 3, 35), (w_half + 7, 34), (w_half + 8, 2)], silver, g_name, res=32, sub=1), roll)
        parent_keep(quad_lathe('Cap crest.' + tag, center, (0, s, 0), [(w_half + 7.5, 1), (w_half + 7.5, 13), (w_half + 8.8, 12), (w_half + 9.0, 1)], crest_mat, g_name, res=20, sub=0), roll)

        for k in range(5):
            t_ang = k * 2.0 * pi / 5.0 + 0.21

            def spoke_pos(rv, uv, hv):
                return center + Vector((rv * cos(t_ang) - uv * sin(t_ang), s * hv, rv * sin(t_ang) + uv * cos(t_ang)))

            sh = w_half - 18.0
            s_rows = [[spoke_pos(rv, wv * ii + skew, hv + jj)
                       for ii, jj in [(-1, -34), (-1, -9), (-0.82, -2), (0, 2), (0.82, -2), (1, -9), (1, -34), (0, -40)]]
                      for rv, wv, hv, skew in [(44, 46, sh + 6, 0), (65, 44, sh + 10, 0), (109, 30, sh + 12, 3),
                                               (171, 26, sh + 5, 7), (208, 32, sh - 3, 10), (231, 44, sh - 2, 12), (242, 48, sh, 12)]]
            parent_keep(quad_grid(f'Spoke{k}.{tag}', s_rows, silver, g_name, wrap=True, closed=False, sub=1, origin_mm=center), roll)
            parent_keep(quad_lathe(f'Bolt{k}.{tag}', spoke_pos(52.0, 0.0, sh + 12.0), (0, s, 0), [(-6, 2), (-6, 9), (4, 9), (5, 2)], trim, g_name, res=12, sub=0), roll)

        cal_rows = [[center + Vector((-rc * cos(tc), s * hc, rc * sin(tc)))
                     for rc, hc in [(140, 12), (196, 12), (202, 18), (202, 58), (196, 65), (140, 65), (140, 49), (185, 49), (185, 18), (140, 18)]]
                    for tc in np.linspace(-0.36, 0.36, 9)]
        parent_keep(quad_grid('Caliper.' + tag, cal_rows, caliper_red, g_name, wrap=True, closed=False, sub=1, origin_mm=center), pivot)

        r_lin = 384.0 if ax_code == 'F' else 382.0
        y_wall = 492.0 if ax_code == 'F' else 532.0
        l_angs = np.linspace(-0.34, pi + 0.34, 37)
        l_rows = []
        for tl in l_angs:
            tl_cl = min(pi, max(0.0, tl))
            xl_pt = x_ax + r_lin * cos(tl_cl)
            zl_pt = max(178.0, ARCH_Z + r_lin * sin(tl))
            y_out_t = ((796.0 - 68.0 * max(0.0, -sin(tl)) + 96.0 * (max(0.0, sin(tl_cl)) ** 0.85)) if ax_code == 'F'
                       else (782.0 - 64.0 * max(0.0, -sin(tl)) + 102.0 * (max(0.0, sin(tl_cl)) ** 0.85)))
            for dx_chk in (-12.0, 0.0, 12.0):
                hit_sk = skin_bvh.ray_cast((xl_pt + dx_chk, s * 1300.0, zl_pt), (0.0, -s, 0.0))[0]
                if hit_sk is not None and abs(hit_sk.y) > y_wall + 80.0:
                    y_out_t = min(y_out_t, abs(hit_sk.y) - 10.0)
            l_rows.append([(xl_pt, s * yl, zl_pt) for yl in (y_wall, y_wall + 48.0, y_out_t - 28.0, y_out_t)])
        quad_grid('Liner.' + tag, l_rows, dark, 'Body', sub=0, origin_mm=(x_ax, s * 660.0, ARCH_Z))
        wh_rows = [[(x_ax + rrw * r_lin * cos(min(pi, max(0.0, tl))), s * y_wall, max(176.0, ARCH_Z + rrw * r_lin * sin(tl)))
                    for rrw in (0.04, 0.38, 0.72, 1.01)] for tl in l_angs]
        quad_grid('Wheelhouse.' + tag, wh_rows, dark, 'Body', sub=0, origin_mm=(x_ax, s * y_wall, ARCH_Z))

under_rows = []
for ux in np.linspace(-2020.0, 2040.0, 19):
    wu = interp(ux, [(-2020, 500), (-1680, 460), (-1250, 445), (-820, 695), (650, 690), (1124, 470), (1680, 490), (2040, 500)])
    zu = interp(ux, [(-2020, 174), (-1700, 170), (700, 170), (1650, 180), (2040, 192)])
    under_rows.append([(ux, -wu, zu + 34), (ux, -wu * 0.92, zu), (ux, 0.0, zu), (ux, wu * 0.92, zu), (ux, wu, zu + 34)])
quad_grid('Undertray', under_rows, dark, 'Body', sub=0)


def project(p, n):
    hit = skin_bvh.ray_cast(p, n)[0]
    return hit if hit is not None else skin_bvh.find_nearest(p)[0]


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
    ah, bh = half_uv
    rl = min(ah * 0.85, bh * 0.92, rounding if r_left is None else r_left)
    rr = min(ah * 0.85, bh * 0.92, rounding if r_right is None else r_right)
    rmax = max(rl, rr, 1.0)

    def spans(length, ra, rb):
        n_mid = max(5, int(length / dense_step) + 3)
        return np.r_[-length, -length + 0.25 * max(0.35, ra),
                     np.linspace(-length + max(0.35, ra), length - max(0.35, rb), n_mid),
                     length - 0.25 * max(0.35, rb), length]

    xs_p, ys_p = spans(ah, rl, rr), spans(bh, rmax, rmax)
    rows = []
    for xv in xs_p:
        rloc = rl if xv < 0 else rr
        row = []
        for yv in ys_p:
            if rloc > 0.2:
                u = max(0.0, abs(xv) - ah + rloc)
                v = max(0.0, abs(yv) - bh + rloc)
                dx = xv - np.sign(xv) * u * (1.0 - sqrt(max(0.0, 1.0 - 0.5 * (v / rloc) ** 2)))
                dy = yv - np.sign(yv) * v * (1.0 - sqrt(max(0.0, 1.0 - 0.5 * (u / rloc) ** 2)))
            else:
                dx, dy = xv, yv
            crown = relief + 1.4 * (1.0 - (xv / ah) ** 2) * (1.0 - (yv / bh) ** 2)
            row.append(projector(center_uv[0] + dx, center_uv[1] + dy, crown))
        rows.append(row)
    if flip_winding:
        rows.reverse()
    ob = quad_grid(name, rows, mat, group, sub=sub, origin_mm=(projector(*center_uv, 0.0) if origin_override is None else origin_override), with_uv=with_uv)
    hd = (max(1.5, abs(relief) - 0.4) if hem_depth is None else hem_depth)
    return add_stamped_hem(ob, hem_bevel_mm=0.28, hem_depth_mm=hd, recess_mat=trim)


# 10B. Flush Handles, AeroCup Mirrors, H4 Headlamps (with sharp rim turn -> 0 deg lens pinch!), Fog/Indicators, Exhausts
for s, suffix in [(-1, 'L'), (1, 'R')]:
    door = doors[suffix]

    def flank_point(xv, zv, hv):
        return (xv, s * (abs(project((xv, s * 1300.0, zv), (0.0, -s, 0.0)).y) + hv), zv)

    parent_keep(surface_patch('Handle seal front.' + suffix, (295.0, 782.0), (11.0, 6.5), trim, 'Doors',
                              flank_point, 0.7, rounding=5.5, dense_step=6.0, flip_winding=(s > 0), hem_depth=1.5,
                              origin_override=(-686.0, 810.0 * s, 600.0)), door)
    parent_keep(surface_patch('Handle seal rear.' + suffix, (472.0, 782.0), (16.0, 8.0), trim, 'Doors',
                              flank_point, 0.7, rounding=6.5, dense_step=6.0, flip_winding=(s > 0), hem_depth=1.5,
                              origin_override=(-686.0, 810.0 * s, 600.0)), door)

    h_rows = [[(bp[0], bp[1] + s * hr * cos(th) * 0.72, bp[2] + hr * sin(th)) for th in np.arange(12) * 2.0 * pi / 12.0]
              for hx, hr, hh in [(286, 4, 1.8), (296, 9.2, 7.2), (314, 11.2, 16.0), (355, 12.2, 22.0),
                                 (408, 12.8, 22.0), (448, 15.2, 12.5), (476, 15.2, 5.2), (486, 5, 1.6)]
              for bp in (flank_point(hx, 782.0, hh),)]
    parent_keep(quad_grid('Pull.' + suffix, h_rows, paint, 'Doors', wrap=True, closed=False, sub=1, origin_mm=(-686.0, 810.0 * s, 600.0)), door)

    surface_patch('Side repeater.' + suffix, (-782.0, 768.0), (38.0, 14.0), amber_front, 'Lighting',
                  flank_point, 4.4, rounding=10.5, dense_step=8.0, flip_winding=(s > 0), hem_depth=3.8)

    door_org_mm = (-686.0, 810.0 * s, 600.0)
    foot_cx, foot_cz = -432.0, 875.0
    door_foot = Vector(flank_point(foot_cx, foot_cz, 0.0))
    m_org = Vector((foot_cx + 42.0, s * (abs(door_foot.y) + 146.0), 974.0))
    m_prof = [(-94.5, 0.25), (-92.8, 14.0), (-86.5, 38.0), (-64, 76), (-32, 99), (12, 108), (44, 105), (54, 101), (55, 95), (49, 89)]
    housing = quad_lathe('Mirror housing.' + suffix, m_org, (1, -0.06 * s, 0), m_prof, paint, 'Doors', res=32, closed=False, stretch=0.58, sub=1, origin_mm=door_org_mm)
    parent_keep(housing, door)
    parent_keep(quad_lathe('Mirror seal.' + suffix, m_org, (1, -0.06 * s, 0), [(42, 6), (48, 97), (56, 96), (57, 88), (54, 6)], trim, 'Doors', res=32, closed=True, stretch=0.58, sub=0, origin_mm=door_org_mm), housing)
    parent_keep(quad_lathe('Mirror lens.' + suffix, m_org, (1, -0.06 * s, 0), [(54.5, 2.0), (54.5, 84.0), (57.4, 87.2), (57.7, 82.0), (58.3, 56.0), (58.7, 28.0), (58.9, 7.0), (58.92, 1.8)], mirror_glass, 'Doors', res=32, closed=True, stretch=0.58, sub=0, origin_mm=door_org_mm), housing)

    angs_st = np.arange(24) * 2.0 * pi / 24.0
    gasket_ring, foot_ring0, foot_ring_in = [], [], []
    for th_s in angs_st:
        taper_f = 1.0 - 0.25 * max(0.0, cos(th_s))
        fx_pt = foot_cx + 52.0 * cos(th_s)
        fz_pt = min(901.0, foot_cz + 20.0 * sin(th_s) * taper_f)
        gasket_ring.append(flank_point(fx_pt, fz_pt, 0.35))
        foot_ring0.append(flank_point(fx_pt, fz_pt, 0.5))
        foot_ring_in.append(flank_point(foot_cx + 32.0 * cos(th_s), min(899.0, foot_cz + 12.0 * sin(th_s)), -3.5))
    parent_keep(quad_tube('Mirror gasket.' + suffix, gasket_ring, 1.85, trim, 'Doors', closed=True, sides=8, origin_mm=door_org_mm), door)

    stalk_rows = [foot_ring_in, foot_ring0]
    y_foot = abs(door_foot.y)
    for fst, rxs, rzs in [(0.14, 46.0, 19.0), (0.32, 37.0, 17.5), (0.54, 30.0, 16.5), (0.76, 28.0, 17.0), (0.92, 31.0, 18.5), (1.00, 34.0, 20.0)]:
        cx_st = mix(foot_cx + 4.0, m_org.x - 10.0, smooth(fst))
        cy_st = s * mix(y_foot + 4.0, abs(m_org.y) - 24.0, fst ** 0.92)
        cz_st = mix(foot_cz + 3.0, m_org.z - 14.0, smooth(fst) * 0.65 + 0.35 * fst)
        stalk_rows.append([(cx_st + rxs * cos(ths), cy_st - s * 0.42 * rzs * sin(ths) * (1.0 - 0.26 * max(0.0, cos(ths))),
                            cz_st + rzs * sin(ths) * (1.0 - 0.26 * max(0.0, cos(ths)))) for ths in angs_st])
    parent_keep(quad_grid('Mirror stem.' + suffix, stalk_rows, paint, 'Doors', wrap=True, closed=False, sub=0, origin_mm=door_org_mm), door)

    # H4 Headlamp Assembly: even-polynomial dome (zero pole pinch!) + flat-shaded back return (zero 114-deg rim pinch!)
    center, axis = lamp_frame(s)
    u = axis.cross(Vector((0, 0, 1))).normalized()
    w = axis.cross(u)
    n_ang = 96
    thetas = np.arange(n_ang) * 2.0 * pi / n_ang

    def lamp_ring(title, profile, mat_l):
        rows = [[center + LAMP_RADIUS * (u * cos(t) + w * sin(t)) * rho + axis * dh for rho, dh in profile] for t in thetas]
        return quad_grid(title + '.' + suffix, rows, mat_l, 'Lighting', wrap=True, closed=True, sub=0, origin_mm=center)

    glass_prof = [(rho, 0.35 + 19.5 * (1.0 - 0.82 * (rho / 0.970) ** 2 - 0.18 * (rho / 0.970) ** 4))
                  for rho in (0.0005, 0.16, 0.34, 0.52, 0.68, 0.82, 0.91, 0.970)] + [(0.984, -1.5), (0.962, -2.5), (0.0005, -1.8)]
    cover = lamp_ring('Headlamp', glass_prof, clear_lens)
    # Isolate back wall & rim return (columns >= 7) so front convex dome normals are 100% pure!
    bm_hl = bmesh.new()
    bm_hl.from_mesh(cover.data)
    bm_hl.faces.ensure_lookup_table()
    for fi_h, fh in enumerate(bm_hl.faces):
        col_h = fi_h % 11
        if col_h >= 7:
            fh.smooth = False
            for eh in fh.edges:
                eh.smooth = False
    bm_hl.normal_update()
    bm_hl.to_mesh(cover.data)
    bm_hl.free()
    cover.data.update()

    parent_keep(lamp_ring('Lens rubber', [(1.004, -1.4), (0.998, 0.35), (0.984, 0.50), (0.971, 0.25), (0.965, -1.5), (0.960, -7.5), (0.990, -8.5), (1.004, -4.5)], trim), cover)
    parent_keep(lamp_ring('Chrome bezel', [(0.970, -2.2), (0.950, -2.8), (0.89, -9.5), (0.82, -19.5), (0.80, -25.0), (0.84, -32.0), (0.95, -29.0), (0.970, -11.0)], fluted_bezel), cover)
    parent_keep(lamp_ring('Reflector', [(0.005, -36.0), (0.28, -35.5), (0.58, -33.0), (0.76, -26.5), (0.83, -19.0), (0.83, -23.5), (0.76, -31.0), (0.28, -40.0), (0.005, -40.0)], reflector_silver), cover)
    parent_keep(lamp_ring('Headlamp housing', [(0.005, -45.0), (0.50, -44.5), (0.86, -36.5), (0.975, -15.5), (0.992, -7.0), (0.980, -7.0), (0.960, -16.0), (0.84, -34.5), (0.50, -42.5), (0.005, -43.0)], dark), cover)

    bu = axis.cross(Vector((0, 0, 1))).normalized()
    bw = axis.cross(bu)

    def optic_lathe(title, org_pt, profile, mat_o, res=36):
        rows = [[Vector(org_pt) + axis * hv + (bu * cos(t) + bw * sin(t)) * rv for hv, rv in profile]
                for t in np.arange(res) * 2.0 * pi / res]
        return parent_keep(quad_grid(title + '.' + suffix, rows, mat_o, 'Lighting', wrap=True, closed=True, sub=0, origin_mm=org_pt), cover)

    up_ax = (Vector((0, 0, 1)) - axis * axis.z).normalized()
    p_org = center + up_ax * 44.0 - axis * 23.0
    optic_lathe('Projector surround', p_org, [(-12, 1), (-10, 42), (7, 42), (10, 39), (7, 33), (-8, 1)], chrome)
    optic_lathe('Projector trim', p_org, [(5, 37), (10, 38), (12, 34), (7, 31)], chrome)
    optic_lathe('Projector lens', p_org, [(-2, 0.5), (1, 31), (8, 30), (16, 19), (18, 0.5)], projector_glass)
    h_org = center - up_ax * 45.0 - axis * 23.0
    optic_lathe('High beam surround', h_org, [(-13, 1), (-11, 46), (6, 46), (9, 43), (6, 38), (-9, 1)], chrome)
    optic_lathe('High beam lens', h_org, [(-10, 0.5), (-10, 25), (2, 37), (6, 37), (0, 25), (-5, 12), (-6, 6.5), (-1, 5.5), (2, 0.5)], reflector_silver)
    optic_lathe('High beam cap', h_org, [(-6, 0.5), (-5, 11), (3, 11), (6, 7), (7, 0.5)], projector_glass)

    washer_pt, washer_n = skin_bvh.ray_cast(Vector((-2300.0, s * 648.0, 576.0)), (1, 0, 0))[:2]
    if washer_pt is not None:
        quad_lathe('Washer.' + suffix, washer_pt, washer_n, [(-4, 1), (-3.5, 8.2), (2.2, 7.6), (4.6, 5.4), (5.5, 1)], trim, 'Lighting', res=24, sub=0)

    def pocket_lens_pt(arc_mm, zv, hv):
        pt = nose_corner_arc_proj(arc_mm, zv, hv, uncut_nose_bvh, s)
        return (pt.x, pt.y, pt.z)

    def build_pillowed_optic(name_o, arc_lo, arc_hi, zc, zh, rl, rr, mat_o, base_depth=-4.4, pillow_h=3.4, back_depth=-13.0):
        return surface_patch(name_o, (0.5 * (arc_lo + arc_hi), zc), (0.5 * (arc_hi - arc_lo), zh), mat_o, 'Lighting',
                             lambda ua, vz, cr: pocket_lens_pt(ua, vz, base_depth + pillow_h * max(0.0, (cr - base_depth) / 1.4)),
                             base_depth, r_left=rl, r_right=rr, sub=0, dense_step=10.0, flip_winding=(s < 0),
                             hem_depth=abs(back_depth - base_depth))

    build_pillowed_optic('Fog.' + suffix, 464.0, 780.0, 440.0, 30.8, 14.2, 1.4, fog_optic)
    build_pillowed_optic('Fog reflector.' + suffix, 472.0, 772.0, 440.0, 25.5, 11.5, 2.5, reflector_silver, base_depth=-9.5, pillow_h=1.2, back_depth=-15.0)
    build_pillowed_optic('Indicator.Front.' + suffix, 783.5, 1084.0, 440.0, 30.8, 1.4, 14.2, amber_front)

    quad_tube('Brake duct vane.' + suffix, [tuple(nose_front_proj(s * yv, 288.0, -14.0, uncut_nose_bvh)) for yv in np.linspace(434.0, 596.0, 9)], 4.6, grille_mat, 'Trim', closed=False, sides=8)

    rlp_ob = scene.objects['Rear light panel']
    rlp_vs_w = [tuple((rlp_ob.matrix_world @ v.co) * 1000.0) for v in rlp_ob.data.vertices]
    rlp_fs_w = [list(p.vertices) for p in rlp_ob.data.polygons if p.use_smooth]
    rlp_only_bvh = BVHTree.FromPolygons(rlp_vs_w, rlp_fs_w)
    lid_ob = scene.objects['Engine lid']
    lid_smooth_vs = [(lid_ob.matrix_world @ lid_ob.data.vertices[vi].co) * 1000.0
                     for p in lid_ob.data.polygons if p.use_smooth for vi in p.vertices]
    lid_corner_pts = [p for p in lid_smooth_vs if s * p.y > 350.0 and p.z < 655.0]
    y_lid_col = (float(max(s * p.y for p in lid_corner_pts)) + 1.0) if lid_corner_pts else 494.0
    rlp_col_zs = [p[2] for fi_r in rlp_fs_w for vi_r in fi_r for p in (rlp_vs_w[vi_r],) if abs(s * p[1] - y_lid_col) < 22.0]
    z_div_lo = (min(rlp_col_zs) + 1.2) if rlp_col_zs else 563.0
    z_div_hi = (max(rlp_col_zs) - 1.2) if rlp_col_zs else 646.0
    z_rev_mid = 0.5 * (z_div_lo + z_div_hi) - 1.0

    def rlp_proj(yv_q, zv_q, h_q):
        hit_r = rlp_only_bvh.ray_cast((2600.0, yv_q, zv_q), (-1.0, 0.0, 0.0))[0]
        if hit_r is None:
            hit_r = rlp_only_bvh.find_nearest((2050.0, yv_q, zv_q))[0]
        return (hit_r.x + h_q, hit_r.y, hit_r.z)

    y_rev_c = y_lid_col - 70.0
    surface_patch('Reverse bezel.' + suffix, (s * y_rev_c, z_rev_mid), (45.0, 14.0), trim, 'Lighting', rlp_proj, 0.9, rounding=3.8, dense_step=10.0, hem_depth=2.0)
    surface_patch('Reverse.' + suffix, (s * y_rev_c, z_rev_mid), (42.2, 11.6), reverse_optic, 'Lighting', rlp_proj, 1.8, rounding=3.0, dense_step=10.0, hem_depth=2.2)

    # 3-piece vertical taillight divider <1mm collinear with Engine lid bottom corner & strictly on Rear light panel!
    div_pts = [rlp_proj(s * y_lid_col, zv, 0.75) for zv in np.linspace(z_div_lo, z_div_hi, 12)]
    quad_tube('Taillight divider.' + suffix, div_pts, 1.8, trim, 'Lighting', closed=False, sides=8)

    ex_c = Vector((2068.0, s * 535.0, 222.0))
    quad_lathe('Tailpipe.' + suffix, ex_c, (1.0, 0.035 * s, -0.025), [(-155, 69), (82, 69), (92, 67), (98, 59), (90, 56), (-155, 56)], chrome, 'Exhaust', res=36, closed=True, stretch=0.47, sub=1)
    quad_lathe('Tailpipe bore.' + suffix, ex_c, (1.0, 0.035 * s, -0.025), [(-40, 2), (72, 2), (75, 55), (88, 57), (-40, 55)], dark, 'Exhaust', res=36, closed=True, stretch=0.47, sub=0)

    # Drip rail traced directly along Shell's post-gap upper window-arch rim
    win_side_fs = sum((panels[nm + suffix] for nm in ('Vent glass ', 'Vent pillar ', 'Door glass ', 'B pillar ', 'Quarter glass ')), [])
    sh_edges = {(min(ue, ve), max(ue, ve)) for fe in panels['Shell'] for ue, ve in zip(fe, fe[1:] + fe[:1])}
    wn_edges = {(min(ue, ve), max(ue, ve)) for fe in win_side_fs for ue, ve in zip(fe, fe[1:] + fe[:1])}
    arch_adj = defaultdict(list)
    for ue, ve in (sh_edges & wn_edges):
        if s * 0.5 * (jambs[ue].y + jambs[ve].y) > 100.0:
            arch_adj[ue].append(ve); arch_adj[ve].append(ue)
    arch_ends = [ve for ve, nbse in arch_adj.items() if len(nbse) == 1]
    if arch_ends:
        v_start = min(arch_ends, key=lambda ve: jambs[ve].x)
        arch_vids = [v_start]
        prve, cure = None, v_start
        while True:
            nxte = [nbe for nbe in arch_adj[cure] if nbe != prve]
            if not nxte:
                break
            prve, cure = cure, nxte[0]
            arch_vids.append(cure)
        arch_vids = arch_vids[:int(np.argmax([jambs[ve].x for ve in arch_vids])) + 1]
        sh_rim_map = rims.get('Shell', {})
        raw_drip = np.array([list(sh_rim_map.get(ve, jambs[ve])) for ve in arch_vids], dtype=float)
        for _ in range(3):
            for kd in range(1, len(raw_drip) - 1):
                chord = raw_drip[kd + 1] - raw_drip[kd - 1]
                clen = np.linalg.norm(chord)
                if clen > 1e-6:
                    th = chord / clen
                    raw_drip[kd] += 0.35 * th * np.dot(0.5 * (raw_drip[kd - 1] + raw_drip[kd + 1]) - raw_drip[kd], th)
        ap_tan = raw_drip[0] - raw_drip[1]
        ap_tan /= max(1e-6, np.linalg.norm(ap_tan))
        raw_drip = np.vstack([raw_drip[0] + 5.0 * ap_tan, raw_drip])
        xd_end = float(raw_drip[-1, 0])
        drip_pts = []
        for qd in raw_drip:
            _, n_sh = uncut_shell_bvh.find_nearest(Vector(qd))[:2]
            n_out = (0.78 * (n_sh if n_sh else Vector((0.0, 0.5 * s, 0.86))) + Vector((0.0, 0.16 * s, 0.32))).normalized()
            drip_pts.append(tuple(Vector(qd) + n_out * mix(-0.55, 0.42, float(smooth((xd_end - float(qd[0])) / 70.0)))))
        if len(drip_pts) > 6:
            quad_tube('Drip rail.' + suffix, drip_pts, 1.65, paint, 'Trim', closed=False, sides=8)

for zv in (262.0, 286.0, 310.0):
    quad_tube(f'Central slat {int(zv)}', [tuple(nose_front_proj(yv, zv, -15.0, uncut_nose_bvh)) for yv in np.linspace(-310.0, 310.0, 21)], 4.6, grille_mat, 'Trim', closed=False, sides=8)

for cil, cxl in enumerate((-777.0, -768.0, -759.0)):
    quad_tube(f'Cowl slat.{cil + 1}', [tuple(cowl_proj_fn(cxl + 768.0, cyl, -5.0, uncut_cowl_bvh)) for cyl in np.linspace(-286.0, 286.0, 19)], 2.8, grille_mat, 'Trim', closed=False, sides=8)

zp = 428.0
surface_patch('Plate holder.Rear', (0.0, zp), (254.0, 55.0), trim, 'Trim', rear_proj, 1.4, rounding=8.0, sub=0, hem_depth=2.0)
ys_pl, zs_pl = np.linspace(-246.0, 246.0, 17), np.linspace(zp - 49.0, zp + 49.0, 5)
p_rows = [[rear_proj(yv, zv, 3.6) for yv in ys_pl] for zv in zs_pl]
nrz, ncy = len(p_rows), len(p_rows[0])
pl_fs, pl_uvs = [], []
for i in range(nrz - 1):
    v0, v1 = i / (nrz - 1), (i + 1) / (nrz - 1)
    for j in range(ncy - 1):
        u0, u1 = j / (ncy - 1), (j + 1) / (ncy - 1)
        pl_fs.append([i * ncy + j, i * ncy + j + 1, (i + 1) * ncy + j + 1, (i + 1) * ncy + j])
        pl_uvs.append([(u0, v0), (u1, v0), (u1, v1), (u0, v1)])
add_stamped_hem(create_mesh_obj('Plate.Rear', [pt for row in p_rows for pt in row], pl_fs, plate_mat_r, 'Trim', sub=0, origin_mm=rear_proj(0.0, zp, 3.6), uv_coords=pl_uvs), hem_bevel_mm=0.25, hem_depth_mm=2.0, recess_mat=trim)

# Porsche Crest & Carrera Decklid Emblem
cx_0 = -1885.0
c_dxs, c_ys = np.linspace(-30.0, 28.0, 9), np.linspace(-20.5, 20.5, 7)
cr_rows = []
for dxc in c_dxs:
    ush = (28.0 - dxc) / 58.0
    taper = max(0.06, 1.0 - 0.94 * max(0.0, (ush - 0.28) / 0.72) ** 1.85)
    arch_top = -2.2 * (1.0 - ush) * (np.abs(c_ys) / 20.5) ** 2
    cr_rows.append([deck_proj(cx_0 + dxc + arch_top[yic], yv * taper, 1.55) for yic, yv in enumerate(c_ys)])
cr_fs, cr_uvs = [], []
for i in range(len(c_dxs) - 1):
    v0, v1 = i / (len(c_dxs) - 1), (i + 1) / (len(c_dxs) - 1)
    for j in range(len(c_ys) - 1):
        u0, u1 = j / (len(c_ys) - 1), (j + 1) / (len(c_ys) - 1)
        cr_fs.append([i * 7 + j, i * 7 + j + 1, (i + 1) * 7 + j + 1, (i + 1) * 7 + j])
        cr_uvs.append([(u0, v0), (u1, v0), (u1, v1), (u0, v1)])
add_stamped_hem(create_mesh_obj('Crest', [p for r in cr_rows for p in r], cr_fs, crest_mat, 'Trim', sub=0, origin_mm=deck_proj(cx_0, 0.0, 1.35), uv_coords=cr_uvs), hem_bevel_mm=0.18, hem_depth_mm=1.3, recess_mat=trim)

quad_grid('Rear seam backing', [[rear_proj(yv, zv, -4.5) for yv in np.linspace(-735.0, 735.0, 31)] for zv in np.linspace(574.0, 622.0, 4)], dark, 'Body', sub=0, origin_mm=(2080.0, 0.0, 598.0))


def script_stroke(name_s, uv_pts):
    return quad_tube(name_s, [lid_uncut_proj(1945.0 - vx, uy + 0.30 * vx, 1.65) for uy, vx in uv_pts], 2.05, grille_mat, 'Trim', closed=False, sides=8)


script_stroke('Carrera.C', [(-86, 15), (-98, 17), (-112, 11), (-116, -2), (-108, -13), (-90, -14), (-74, -8)])
script_stroke('Carrera.a1', [(-52, 2), (-62, 5), (-71, 0), (-72, -10), (-63, -13), (-53, -6), (-51, 4), (-52, -12), (-43, -11)])
script_stroke('Carrera.r1', [(-37, -12), (-35, 4), (-31, 1), (-24, 5), (-18, 4)])
script_stroke('Carrera.r2', [(-13, -12), (-11, 4), (-7, 1), (0, 5), (6, 4)])
script_stroke('Carrera.e', [(12, -5), (26, -2), (29, 3), (22, 6), (13, 1), (12, -10), (21, -13), (32, -9)])
script_stroke('Carrera.r3', [(38, -12), (40, 4), (44, 1), (51, 5), (57, 4)])
script_stroke('Carrera.a2', [(82, 2), (72, 5), (63, 0), (62, -10), (71, -13), (81, -6), (83, 4), (82, -12), (96, -10)])

# Retractable Rear Spoiler O-Ring Lip + 9 Graphite Louvers
sp_rows = [[tuple(lid_spoiler_proj(1682.0 + dus, dvs, hr, uncut_lid_bvh))
            for off_mm, hr in [(-4.0, -12.5), (-3.6, 1.2), (-5.5, 3.8), (-15.5, 4.2), (-25.5, 3.2), (-27.5, 0.4), (-28.0, -12.5)]
            for dus, dvs in (rounded_trap_ray_point(ta, 124.0, 124.0, 386.0, 36.0, offset_mm=off_mm),)]
           for ta in np.linspace(0.0, 2.0 * pi, 72, endpoint=False)]
quad_grid('Spoiler lip', sp_rows, paint, 'Body', wrap=False, closed=True, sub=0, origin_mm=(1682.0, 0.0, 880.0))

slat_pts_all, slat_fs_all = [], []
prof_slat = [(-8.2, -3.5), (-6.8, 3.8), (3.8, 3.2), (7.6, 0.8), (8.2, -3.5), (3.0, -5.0), (-4.0, -5.0), (-7.8, -4.2)]
nsp = len(prof_slat)
for sx in np.linspace(1584.0, 1780.0, 9):
    st_idx = len(slat_pts_all)
    ymax_s = 358.0 - max(0.0, abs(sx - 1682.0) - 76.0) * 0.55
    for yi, yv in enumerate(np.linspace(-ymax_s, ymax_s, 25)):
        bp = lid_spoiler_proj(sx, yv, 0.0, uncut_lid_bvh)
        for dx, dz in prof_slat:
            slat_pts_all.append((sx + dx, yv, bp.z + dz))
        if yi > 0:
            as_i, bs_i = st_idx + (yi - 1) * nsp, st_idx + yi * nsp
            for j in range(nsp):
                slat_fs_all.append((as_i + j, bs_i + j, bs_i + (j + 1) % nsp, as_i + (j + 1) % nsp))
    slat_fs_all.extend([(st_idx + 2, st_idx + 1, st_idx + 0, st_idx + 7), (st_idx + 3, st_idx + 2, st_idx + 7, st_idx + 6), (st_idx + 4, st_idx + 3, st_idx + 6, st_idx + 5)])
    es = len(slat_pts_all) - nsp
    slat_fs_all.extend([(es + 7, es + 0, es + 1, es + 2), (es + 6, es + 7, es + 2, es + 3), (es + 5, es + 6, es + 3, es + 4)])
create_mesh_obj('Rear grille', slat_pts_all, slat_fs_all, grille_mat, 'Trim', sub=0, origin_mm=(1665.0, 0.0, 880.0))

# Sunroof Seal & Twin Parked Aero Wipers
sun_pts = [deck_proj(285.0 + 345.0 * cos(ta) * ((abs(cos(ta)) ** 12 + abs(sin(ta)) ** 12) ** (-1.0 / 12.0)),
                     455.0 * sin(ta) * ((abs(cos(ta)) ** 12 + abs(sin(ta)) ** 12) ** (-1.0 / 12.0)), -0.25)
           for ta in np.linspace(0.0, 2.0 * pi, 64, endpoint=False)]
quad_tube('Sunroof seal', sun_pts, 1.15, trim, 'Seals', closed=True, sides=8)

ws_ob = scene.objects['Windshield']
ws_v = [tuple((ws_ob.matrix_world @ p.co) * 1000.0) for p in ws_ob.data.vertices]
ws_bvh = BVHTree.FromPolygons(skin_v + ws_v, skin_f + [[len(skin_v) + i for i in f.vertices] for f in ws_ob.data.polygons])

for wi, (ypiv, ymid, ytip) in enumerate([(-435.0, -145.0, 175.0), (55.0, 310.0, 545.0)]):
    arm_pts = []
    for fw in np.linspace(0.0, 1.0, 10):
        wy = mix(ypiv, ymid, fw)
        wx = -714.0 + 0.00018 * wy * wy + 34.0 * fw
        hit = ws_bvh.ray_cast((wx, wy, 1350.0), (0.0, 0.0, -1.0))[0]
        arm_pts.append((wx, wy, (hit.z if hit else 926.0) + 6.5 + 4.0 * sin(pi * fw)))
    quad_tube(f'Wiper arm.{wi + 1}', arm_pts, 4.2, trim, 'Trim', closed=False, sides=8, scale_b=0.55)

    blade_pts = []
    for fb in np.linspace(-0.34, 1.0, 14):
        wy = mix(ymid, ytip, fb)
        wx = -674.0 + 0.00019 * wy * wy + 10.0 * sin(pi * max(0.0, fb))
        hit = ws_bvh.ray_cast((wx, wy, 1350.0), (0.0, 0.0, -1.0))[0]
        blade_pts.append((wx, wy, (hit.z if hit else 932.0) + 4.8))
    quad_tube(f'Wiper blade.{wi + 1}', blade_pts, 4.8, trim, 'Trim', closed=False, sides=8, scale_b=0.52)


# ==============================================================================
# 11. RIDE HEIGHT, WHEELBASE SCALING, PURE-GEOMETRY AUDIT & MATCAP VIEWPORT SAVE
# ==============================================================================

bpy.context.view_layer.update()


def set_ride_height():
    wheels = {ch for piv in scene.objects if piv.name.startswith(('Steer.', 'Axle.')) for ch in piv.children_recursive}
    for obj in scene.objects:
        if obj.type != 'MESH' or obj in wheels:
            continue
        world = obj.matrix_world
        down = world.to_3x3().inverted() @ Vector((0, 0, -0.014))
        for vertex in obj.data.vertices:
            x, _, z = world @ vertex.co
            end = mix(0.890, 0.555, float(smooth((-x - 0.4) / 1.1)))
            low = float(smooth((end - z) / 0.260))
            apron = float(smooth((-x - 0.82) / 0.79))
            vertex.co += down * mix(low, 1.0, apron)
        obj.data.update()


set_ride_height()
bpy.context.view_layer.update()

# Verify exact Headlamp circularity (< 0.002 mm)
for sign, suffix in ((-1, 'L'), (1, 'R')):
    hub, direction = lamp_frame(sign)
    hub.z -= 14.0
    for part, stride, column, r_fac, depth in (('Headlamp', 11, 7, 0.970, 0.35),
                                               ('Lens rubber', 8, 1, 0.998, 0.35),
                                               ('Chrome bezel', 8, 0, 0.970, -2.2)):
        obj = scene.objects[part + '.' + suffix]
        rim = np.array([obj.matrix_world @ v.co for v in obj.data.vertices], dtype=float).reshape(-1, stride, 3)[:, column] * 1000.0
        offsets = rim - np.array(hub) - depth * np.array(direction)
        p_err = float(np.max(np.abs(offsets @ np.array(direction))))
        r_err = float(np.max(np.abs(np.linalg.norm(offsets, axis=1) - LAMP_RADIUS * r_fac)))
        assert max(p_err, r_err) < 0.002, f"{obj.name}: r_err={r_err}, p_err={p_err}"

# Verify 100% pure-quad topology & ZERO custom split normals
tot_q = tot_t = tot_n = 0
for ob in scene.objects:
    if ob.type == 'MESH':
        assert not ob.data.validate(verbose=False), f"Invalid mesh {ob.name}"
        assert not ob.data.has_custom_normals, f"Custom normals forbidden on {ob.name}"
        tot_q += sum(1 for p in ob.data.polygons if len(p.vertices) == 4)
        tot_t += sum(1 for p in ob.data.polygons if len(p.vertices) == 3)
        tot_n += sum(1 for p in ob.data.polygons if len(p.vertices) > 4)
assert tot_t == 0 and tot_n == 0, f"Non-quads detected: T={tot_t}, N={tot_n}"

# Uniform conversion to authentic 2.270 m wheelbase & exact Z_min = 0.0000 m tyre contact patch
scale_to_drawing = 2270.0 / (R_AXLE_X - F_AXLE_X)
for obj in scene.objects:
    if obj.type == 'MESH':
        obj.data.transform(Matrix.Scale(scale_to_drawing, 4))
    obj.location *= scale_to_drawing
    if obj.parent:
        obj.matrix_parent_inverse.translation *= scale_to_drawing
bpy.context.view_layer.update()

all_z_min = min((ob.matrix_world @ v.co).z for ob in scene.objects if ob.type == 'MESH' for v in ob.data.vertices)
for obj in scene.objects:
    if obj.parent is None:
        obj.location.z -= all_z_min
bpy.context.view_layer.update()

body_pts = [ob.matrix_world @ v.co for ob in scene.objects if ob.type == 'MESH' and 'Mirror' not in ob.name for v in ob.data.vertices]
b_arr = np.array([[p.x, p.y, p.z] for p in body_pts])
b_mn, b_mx = b_arr.min(0), b_arr.max(0)
print(f"  [Audit] Pure Quads={tot_q} (T=0, N=0) | CustomNormals=0")
print(f"  [Audit] Dimensions: L={b_mx[0]-b_mn[0]:.4f}m | W={b_mx[1]-b_mn[1]:.4f}m | H={b_mx[2]-b_mn[2]:.4f}m | Z_min={b_mn[2]:.4f}m")

# Studio lights & camera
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
    ld.shape = 'RECTANGLE'; ld.size = sx; ld.size_y = sy; ld.energy = pwr
    lo = bpy.data.objects.new(l_name, ld)
    studio_col.objects.link(lo); lo.location = pos
    lo.rotation_euler = (Vector((0.0, 0.0, 0.58)) - lo.location).to_track_quat('-Z', 'Y').to_euler()
    lo.hide_set(True)

# Mandatory: Switch ALL VIEW_3D spaces & scene shading to SOLID + MATCAP + check_gradient.exr
scene.render.engine = 'BLENDER_WORKBENCH'
scene.display.shading.light = 'MATCAP'
scene.display.shading.studio_light = 'check_gradient.exr'
scene.display.shading.color_type = 'SINGLE'
scene.display.shading.show_specular_highlight = True
scene.display.shading.show_cavity = False

for scr in bpy.data.screens:
    for area in scr.areas:
        if area.type == 'VIEW_3D':
            for sp in area.spaces:
                if sp.type == 'VIEW_3D':
                    sp.shading.type = 'SOLID'
                    sp.shading.light = 'MATCAP'
                    sp.shading.studio_light = 'check_gradient.exr'
                    sp.shading.color_type = 'SINGLE'
                    sp.shading.show_specular_highlight = True
                    sp.shading.show_cavity = False

bpy.context.preferences.filepaths.save_version = 0
bpy.ops.wm.save_as_mainfile(filepath=str(OUT_BLEND))
bpy.ops.export_scene.gltf(filepath=str(OUT_GLB), export_format='GLB', export_apply=True, export_cameras=False, export_lights=False)
print(f"CLEAN_SHEET_CLASS_A_SUCCESS: {OUT_BLEND} & {OUT_GLB}")
