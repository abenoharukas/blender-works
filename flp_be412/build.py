"""Ferrovia Lugano-Ponte Tresa (FLP) Be 4/12 'Mandarinli' (No. 21 'Lema').
High-realism procedural model. Metres, +Y from Lugano end to Ponte Tresa end,
rail top Z = 0, metre gauge (1.000 m), 58.020 m over GFV couplers, 2.650 m wide.
"""
from pathlib import Path
from math import atan2, sin, cos, pi, sqrt
import sys
import bpy
from mathutils import Vector

ROOT = Path(__file__).resolve().parent
OUT = ROOT / 'out'
REVIEW = Path('/tmp/blender-works/flp_be412')
OUT.mkdir(exist_ok=True)
REVIEW.mkdir(parents=True, exist_ok=True)

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.context.preferences.filepaths.save_version = 0
scene = bpy.context.scene
scene.unit_settings.system = 'METRIC'


def material(name, rgb, metal=0.0, rough=0.32, glow=0.0, coat=None,
             noise_scale=0.0, rough_var=0.0, bump=0.0):
    """Principled BSDF with optional subtle procedural roughness & micro-bump for realism."""
    m = bpy.data.materials.new(name)
    m.diffuse_color = (*rgb, 1.0)
    nodes, links = m.node_tree.nodes, m.node_tree.links
    bsdf = nodes.get('Principled BSDF')
    p = bsdf.inputs
    p['Base Color'].default_value = m.diffuse_color
    p['Metallic'].default_value = metal
    p['Roughness'].default_value = rough
    p['Coat Weight'].default_value = (0.55 if rough < 0.3 else 0.0) if coat is None else coat
    if coat and coat > 0.1:
        p['Coat Roughness'].default_value = 0.08
    p['Emission Color'].default_value = m.diffuse_color
    p['Emission Strength'].default_value = glow

    if noise_scale > 0.0 and (rough_var > 0.0 or bump > 0.0):
        tex = nodes.new('ShaderNodeTexCoord')
        noise = nodes.new('ShaderNodeTexNoise')
        noise.inputs['Scale'].default_value = noise_scale
        noise.inputs['Detail'].default_value = 6.0
        noise.inputs['Roughness'].default_value = 0.55
        links.new(tex.outputs['Object'], noise.inputs['Vector'])
        if rough_var > 0.0:
            mr = nodes.new('ShaderNodeMapRange')
            mr.inputs['From Min'].default_value = 0.25
            mr.inputs['From Max'].default_value = 0.75
            mr.inputs['To Min'].default_value = max(0.02, rough - rough_var)
            mr.inputs['To Max'].default_value = min(0.98, rough + rough_var)
            links.new(noise.outputs['Fac'], mr.inputs['Value'])
            links.new(mr.outputs['Result'], p['Roughness'])
        if bump > 0.0:
            bn = nodes.new('ShaderNodeBump')
            bn.inputs['Strength'].default_value = bump
            bn.inputs['Distance'].default_value = 0.004
            links.new(noise.outputs['Fac'], bn.inputs['Height'])
            links.new(bn.outputs['Normal'], bsdf.inputs['Normal'])
    return m


def thin_glass(name, tint, ior=1.50, rough=0.015):
    """Single-surface automotive/railway laminated glass with realistic green-grey tint."""
    m = material(name, tint)
    nodes, links = m.node_tree.nodes, m.node_tree.links
    trans = nodes.new('ShaderNodeBsdfTransparent')
    trans.inputs[0].default_value = (*tint, 1.0)
    reflection = nodes.new('ShaderNodeBsdfAnisotropic')
    reflection.inputs['Roughness'].default_value = rough
    fresnel = nodes.new('ShaderNodeFresnel')
    fresnel.inputs['IOR'].default_value = ior
    mix = nodes.new('ShaderNodeMixShader')
    for j, node in enumerate((fresnel, trans, reflection)):
        links.new(node.outputs[0], mix.inputs[j])
    links.new(mix.outputs[0], nodes.get('Material Output').inputs[0])
    m.surface_render_method = 'BLENDED'
    m.diffuse_color = (0.16, 0.26, 0.27, 0.24)
    return m


# Realistic Swiss FLP livery & weathered railway materials
orange = material('FLP orange', (0.64, 0.078, 0.015), 0.06, 0.24, coat=0.65,
                  noise_scale=3.5, rough_var=0.045, bump=0.012)
cream = material('FLP stone cream', (0.56, 0.52, 0.44), 0.04, 0.28, coat=0.45,
                 noise_scale=4.0, rough_var=0.04, bump=0.010)
roof_grey = material('Weathered roof grey', (0.20, 0.21, 0.22), 0.46, 0.44, coat=0.0,
                     noise_scale=5.0, rough_var=0.08, bump=0.025)
silver = material('Brushed aluminium', (0.60, 0.63, 0.66), 0.82, 0.26, coat=0.0,
                  noise_scale=12.0, rough_var=0.05, bump=0.012)
chrome = material('Polished chrome', (0.86, 0.88, 0.90), 0.96, 0.08, coat=0.0)
reflector = material('Headlight reflector', (0.78, 0.79, 0.80), 0.94, 0.14, coat=0.0)
seal = material('EPDM window rubber', (0.012, 0.013, 0.015), 0.0, 0.74, coat=0.0,
                noise_scale=20.0, rough_var=0.06, bump=0.02)
smile_black = material('Smile vinyl', (0.010, 0.011, 0.013), 0.04, 0.30, coat=0.25)
dark = material('Underframe grime', (0.026, 0.028, 0.032), 0.32, 0.58, coat=0.0,
                noise_scale=6.0, rough_var=0.10, bump=0.035)
steel = material('Forged steel', (0.085, 0.092, 0.105), 0.72, 0.38, coat=0.0,
                 noise_scale=8.0, rough_var=0.08, bump=0.025)
alloy = material('Machined wheel steel', (0.38, 0.40, 0.43), 0.82, 0.24, coat=0.0)
casting = material('Bogie cast iron', (0.10, 0.108, 0.118), 0.56, 0.48, coat=0.0,
                   noise_scale=10.0, rough_var=0.10, bump=0.04)
carbon = material('Contact carbon', (0.028, 0.025, 0.022), 0.20, 0.62, coat=0.0)
ceramic = material('Porcelain insulator', (0.36, 0.13, 0.07), 0.04, 0.16, coat=0.6)
lamp_bulb = material('Headlight filament', (1.0, 0.90, 0.68), 0.10, 0.12, glow=1.6, coat=0.0)
lamp_glass = thin_glass('Headlight cover glass', (0.94, 0.95, 0.94), ior=1.52, rough=0.02)
sign_bg = material('Destination blind', (0.78, 0.77, 0.72), 0.0, 0.35, glow=0.35, coat=0.0)
badge_yellow = material('Route badge yellow', (0.86, 0.64, 0.04), 0.04, 0.30, glow=0.15, coat=0.0)
sign_ink = material('Destination ink', (0.015, 0.016, 0.020), 0.0, 0.45, coat=0.0)
hose_rubber = material('Brake hose rubber', (0.016, 0.017, 0.019), 0.0, 0.66, coat=0.0)
rust_rail = material('Rail web patina', (0.14, 0.075, 0.045), 0.55, 0.62, coat=0.0,
                     noise_scale=8.0, rough_var=0.12, bump=0.04)

# Glass & interior materials
glass = thin_glass('Saloon glass', (0.58, 0.68, 0.67), ior=1.50, rough=0.016)
screen = thin_glass('Cab windshield', (0.62, 0.74, 0.71), ior=1.52, rough=0.012)
wall_int = material('Interior cream', (0.60, 0.58, 0.52), 0.0, 0.62, coat=0.0)
floor_mat = material('Saloon floor', (0.13, 0.14, 0.15), 0.0, 0.68, coat=0.0)
seat_orange = material('Seat fabric orange', (0.48, 0.14, 0.05), 0.0, 0.88, coat=0.0)
seat_grey = material('Seat trim grey', (0.18, 0.19, 0.21), 0.0, 0.78, coat=0.0)
strip = material('Ceiling diffuser', (1.0, 0.90, 0.74), 0.0, 0.35, glow=1.6, coat=0.0)


def steps(a, b, n):
    return [a + (b - a) * i / n for i in range(n + 1)]


def mesh(name, v, faces, mat, smooth=False, bevel=0.0):
    data = bpy.data.meshes.new(name)
    data.from_pydata(v, [], faces)
    data.update()
    ob = bpy.data.objects.new(name, data)
    group.objects.link(ob)
    ob.parent = parent
    data.materials.append(mat)
    if smooth:
        data.polygons.foreach_set('use_smooth', [True] * len(faces))
    if bevel:
        mod = ob.modifiers.new('Rolled edges', 'BEVEL')
        mod.width, mod.segments, mod.harden_normals = bevel, 3, True
    return ob


def grid(name, rows, mat, flip=False, smooth=True):
    n = len(rows[0])
    faces = [(i, i + 1, i + n + 1, i + n)
             for i in range(n * (len(rows) - 1)) if (i + 1) % n]
    return mesh(name, sum(rows, []), [f[::-1] for f in faces] if flip else faces, mat, smooth)


def box(name, pos, dims, mat, bevel=0.0):
    v = [(a * dims[0] / 2, b * dims[1] / 2, c * dims[2] / 2)
         for c in (-1, 1) for a, b in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
    ob = mesh(name, v, [(0, 3, 2, 1), (4, 5, 6, 7)] +
              [(i, (i + 1) % 4, (i + 1) % 4 + 4, i + 4) for i in range(4)],
              mat, bevel=bevel)
    ob.location = pos
    return ob


def rod(name, a, b, r, mat, n=20):
    axis = Vector(b) - Vector(a)
    if axis.length < 1e-7:
        return None
    v = [(r * cos(2 * pi * i / n), r * sin(2 * pi * i / n), z)
         for z in (0.0, axis.length) for i in range(n)]
    ob = mesh(name, v, [(i, (i + 1) % n, (i + 1) % n + n, i + n) for i in range(n)]
              + [tuple(reversed(range(n))), tuple(range(n, 2 * n))], mat, True)
    for p in ob.data.polygons[-2:]:
        p.use_smooth = False
    ob.location = a
    ob.rotation_euler = axis.to_track_quat('Z', 'Y').to_euler()
    return ob


def tube(name, pts, r, mat, segs=12):
    """Sweep a smooth circular tube along a 3D polyline (for brake hoses, grab rails, etc.)."""
    rows = []
    for i, p in enumerate(pts):
        p = Vector(p)
        if i == 0:
            t = (Vector(pts[1]) - p).normalized()
        elif i == len(pts) - 1:
            t = (p - Vector(pts[-2])).normalized()
        else:
            t = (Vector(pts[i + 1]) - Vector(pts[i - 1])).normalized()
        ref = Vector((0, 0, 1)) if abs(t.z) < 0.9 else Vector((1, 0, 0))
        u = t.cross(ref).normalized()
        v = t.cross(u).normalized()
        rows.append([tuple(p + r * (cos(a) * u + sin(a) * v)) for a in steps(0, 2 * pi, segs)])
    return grid(name, rows, mat)


def label(s, y, z, text, height, mat=sign_ink, x_off=1.331, rot=None):
    data = bpy.data.curves.new('Lettering', 'FONT')
    data.body, data.size = text, height
    data.align_x = data.align_y = 'CENTER'
    ob = bpy.data.objects.new(text, data)
    group.objects.link(ob)
    ob.parent = parent
    if rot is None:
        ob.location = (s * x_off, y, z)
        ob.rotation_euler = (pi / 2, 0.0, s * pi / 2)
    else:
        ob.location = (s, y, z)
        ob.rotation_euler = rot
    data.materials.append(mat)
    return ob


def downlight(y, z, length, power):
    data = bpy.data.lights.new('Interior light', 'AREA')
    data.shape, data.size, data.size_y = 'RECTANGLE', 0.50, length
    data.energy, data.color = power, (1.0, 0.91, 0.78)
    ob = bpy.data.objects.new('Interior light', data)
    group.objects.link(ob)
    ob.parent, ob.location = parent, (0.0, y, z)


def rounded_rect_pts(yc, zc, w, h, r, n_corner=5):
    """CCW 2D points (y, z) around a rounded rectangle with edge midpoints for watertight bays."""
    hw, hh = w / 2.0, h / 2.0
    r = min(r, hw * 0.45, hh * 0.45)
    corners = [
        (yc + hw - r, zc - hh + r, -pi / 2, 0.0, (yc + hw, zc)),
        (yc + hw - r, zc + hh - r, 0.0, pi / 2, (yc, zc + hh)),
        (yc - hw + r, zc + hh - r, pi / 2, pi, (yc - hw, zc)),
        (yc - hw + r, zc - hh + r, pi, 1.5 * pi, (yc, zc - hh)),
    ]
    pts = []
    for cy, cz, a0, a1, mid in corners:
        for a in steps(a0, a1, n_corner):
            pts.append((cy + r * cos(a), cz + r * sin(a)))
        pts.append(mid)
    return pts


# Cross-section profile of the 2.650 m wide FLP Be 4/12 body (half-width = 1.325 m).
HALF_W = 1.325
ROOF_Z = 3.550

PROFILE_HIGH = [
    (0.74, 1.240),
    (0.84, 1.318),
    (1.16, 1.325),
    (1.72, 1.325),
    (2.86, 1.325),
    (3.14, 1.285),
    (3.26, 1.210),
    (3.37, 1.060),
    (3.46, 0.800),
    (3.52, 0.450),
    (3.55, 0.000),
]


def half_width_at(z, prof=PROFILE_HIGH):
    if z <= prof[0][0]:
        return prof[0][1]
    for (z0, w0), (z1, w1) in zip(prof, prof[1:]):
        if z <= z1 + 1e-7:
            t = (z - z0) / max(z1 - z0, 1e-7)
            return w0 + t * (w1 - w0)
    return 0.0


def nose_point(u, z, offset=0.0):
    """Parametric front cab skin for u in [-1, 1] (left to right), z in [0.74, 3.55].
    Classic 1978 rectangular Swiss steel cab: flat rectangular front plan with crisp 1.5 cm
    linear corner chamfers (zero bow, zero circular rounding) and a distinct horizontal bend
    (crease) at the windshield sill (z = 1.70 m) between the vertical lower face and raked
    upper windshield/header plane.
    """
    w = half_width_at(z, PROFILE_HIGH)
    if z <= 1.70:
        # Upright vertical lower front face (skirt, bumper, headlights & smile)
        y_face = 0.360
    elif z <= 3.04:
        # Distinct horizontal bend at z = 1.70 m: cleanly raked upper windshield/header plane
        y_face = 0.360 + 0.125 * (z - 1.70) / 1.34
    else:
        # Crisp angled orange roof brow transitioning back to roof crown
        t = (z - 3.04) / (ROOF_Z - 3.04)
        y_face = 0.485 + 0.365 * (t ** 1.25)

    s = 1.0 if u >= 0 else -1.0
    au = abs(u)
    corner_u = 0.985
    corner_r = min(0.015, w * 0.10)
    flat_w = max(0.0, w - corner_r)
    if au <= corner_u:
        f = au / corner_u
        x = s * flat_w * f
        y = y_face
        nx, ny = 0.0, -1.0
    else:
        t = (au - corner_u) / (1.0 - corner_u)
        x = s * (flat_w + corner_r * t)
        y = y_face + corner_r * t
        nx, ny = s * 0.70710678, -0.70710678
    return (x + offset * nx, y + offset * ny, z)


def build_recessed_headlight(name, center_pt, r_outer=0.118):
    """Realistic multi-part recessed railway headlight: hollow EPDM rubber ring, hollow chrome
    bezel, concave parabolic silver reflector bowl, warm halogen bulb, and clear cover glass."""
    cx, cy, cz = center_pt
    angs = steps(0, 2 * pi, 36)
    # Hollow outer black EPDM rubber bezel ring (embeds cleanly even on angled roof brow)
    rub_prof = [(r_outer, 0.055), (r_outer, -0.036), (r_outer * 0.86, -0.040), (r_outer * 0.86, -0.030)]
    grid(name, [[(cx + r * cos(a), cy + dy, cz + r * sin(a)) for a in angs] for r, dy in rub_prof], seal)
    # Hollow inner polished chrome bezel trim ring
    chr_prof = [(r_outer * 0.86, -0.032), (r_outer * 0.86, -0.042), (r_outer * 0.78, -0.042), (r_outer * 0.78, -0.032)]
    grid('Headlight bezel', [[(cx + r * cos(a), cy + dy, cz + r * sin(a)) for a in angs] for r, dy in chr_prof], chrome)
    # Concave parabolic silver reflector dish (fully in front of cab skin, facing -Y)
    dish = []
    for k in range(8):
        t = k / 7.0
        r = r_outer * 0.78 * (1.0 - 0.85 * t)
        dy = -0.036 + 0.031 * (t ** 1.4)
        dish.append([(cx + r * cos(a), cy + dy, cz + r * sin(a)) for a in angs])
    grid('Headlight reflector', dish, reflector, flip=False)
    # Central warm halogen bulb cap nestled inside the reflector bowl
    rod('Headlight bulb', (cx, cy - 0.004, cz), (cx, cy - 0.022, cz), r_outer * 0.25, lamp_bulb, 20)
    # Flush clear glass lens cover
    v_gl = [(cx + r_outer * 0.79 * cos(a), cy - 0.039, cz + r_outer * 0.79 * sin(a))
            for a in steps(0, 2 * pi, 36)[:-1]]
    mesh('Headlight lens', v_gl, [tuple(range(len(v_gl)))], lamp_glass)


def build_cab(car_num, dest_text):
    """Build crisp, rectangular 1978 FLP Be 4/12 cab front (y = 0.36..0.98) + detailed GFV coupler."""
    # Explicit corner breakpoints at u = ±0.985 so rectangular front & crisp 1.5 cm chamfers stay sharp
    us = ([-1.0, -0.985] + steps(-0.985, 0.985, 32)[1:-1] + [0.985, 1.0])

    # 1. Lower orange bumper / apron (z = 0.74..1.14) — flat-shaded with crisp beltline fold
    z_bumper = [0.74, 0.84, 1.14]
    u_cut = 0.26  # Central coupler cutout spans u in [-0.26, +0.26]
    for s in (-1, 1):
        u_side = ([s * u_cut] + steps(s * u_cut, s * 0.985, 10)[1:] + [s * 1.0])
        if s < 0:
            u_side.reverse()
        grid('Cab bumper', [[nose_point(u, z) for u in u_side] for z in z_bumper], orange, smooth=False)
    # Narrow orange bridge strip above the coupler recess (z = 1.05..1.14)
    u_mid_b = steps(-u_cut, u_cut, 8)
    grid('Cab bumper', [[nose_point(u, z) for u in u_mid_b] for z in [1.05, 1.14]], orange, smooth=False)
    # Deep recessed dark coupler pocket behind the cutout
    box('Coupler recess back', (0.0, 0.56, 0.88), (0.68, 0.06, 0.34), dark)
    for s in (-1, 1):
        p_edge = nose_point(s * u_cut, 0.90)
        box('Coupler recess wall', (p_edge[0] - s * 0.015, 0.46, 0.89), (0.03, 0.22, 0.32), dark)
    box('Coupler recess top', (0.0, 0.46, 1.045), (0.68, 0.22, 0.025), dark)

    # 2. Warm stone-cream lower front face (z = 1.14..1.70) — upright vertical planar steel sheet
    grid('Cab face', [[nose_point(u, z) for u in us] for z in [1.14, 1.70]], cream, smooth=False)
    # Crisp metallic beltline seam moulding at Z = 1.14
    grid('Front beltline trim', [[nose_point(u, z, d) for u in us]
                                 for z, d in [(1.135, 0.002), (1.140, 0.009), (1.146, 0.002)]],
         silver, smooth=False)

    # 3. Wide panoramic twin front windshields (z = 1.70..2.62) on the raked upper plane
    #    set into a crisp, flat-shaded rectangular steel front wall (u in [-0.985, 0.985]), plus
    #    watertight 1.5 cm chamfered corner strips (|u| in [0.985, 1.0]) matching Cab face & header
    for s in (-1, 1):
        u_bevel = [s * 0.985, s * 1.0]
        if s < 0:
            u_bevel.reverse()
        grid('Cab corner bevel', [[nose_point(u, z) for u in u_bevel] for z in [1.70, 2.62]],
             cream, smooth=False)

        u_min, u_max = (0.0, 0.985) if s > 0 else (-0.985, 0.0)
        uc, wu = s * 0.48, 0.82  # spans u in [0.07, 0.89] — slim centre mullion & crisp rectangular pillars
        zc, hz = 2.16, 0.84      # spans z in [1.74, 2.58]
        ring_uz = rounded_rect_pts(uc, zc, wu, hz, 0.065, 5)
        ring_uz.append(ring_uz[0])
        in_uz = rounded_rect_pts(uc, zc, wu - 0.056, hz - 0.064, 0.045, 5)
        in_uz.append(in_uz[0])

        def proj_edge(pu, pz):
            du, dz = pu - uc, pz - zc
            tu = (u_max - uc if du > 0 else uc - u_min) / max(abs(du), 1e-9)
            tz = (2.62 - zc if dz > 0 else zc - 1.70) / max(abs(dz), 1e-9)
            sc = min(tu, tz)
            ep = (uc + sc * du, zc + sc * dz)
            side = (0 if du > 0 else 2) if tu < tz else (1 if dz > 0 else 3)
            return ep, side

        # Insert exact rectangle corner vertices whenever projected ray crosses from one edge to the next
        outer_w, ring_w = [], []
        prev_ep, prev_side = proj_edge(*ring_uz[0])
        outer_w.append(prev_ep)
        ring_w.append(ring_uz[0])
        corner_map = {
            (3, 0): (u_max, 1.70), (0, 1): (u_max, 2.62),
            (1, 2): (u_min, 2.62), (2, 3): (u_min, 1.70),
        }
        for pu, pz in ring_uz[1:]:
            ep, side = proj_edge(pu, pz)
            if side != prev_side and (prev_side, side) in corner_map:
                outer_w.append(corner_map[(prev_side, side)])
                ring_w.append((pu, pz))
            outer_w.append(ep)
            ring_w.append((pu, pz))
            prev_ep, prev_side = ep, side

        # Watertight flat-shaded cream front steel surround
        grid('Cab corner pillar',
             [[nose_point(pu, pz) for pu, pz in outer_w],
              [nose_point(pu, pz) for pu, pz in ring_w]],
             cream, flip=False, smooth=False)
        # Molded black EPDM rubber weatherstrip frame around the rounded cutout
        grid('Windshield gasket',
             [[nose_point(pu, pz, 0.002) for pu, pz in ring_uz],
              [nose_point((pu + iu) * 0.5, (pz + iz) * 0.5, 0.011)
               for (pu, pz), (iu, iz) in zip(ring_uz, in_uz)],
              [nose_point(iu, iz, -0.012) for iu, iz in in_uz]],
             seal, flip=False)
        # Recessed green-tinted laminated windshield pane
        gl_pts = [nose_point(iu, iz, -0.016) for iu, iz in in_uz[:-1]]
        mesh('Windshield', gl_pts, [tuple(reversed(range(len(gl_pts))))], screen)
        # Realistic wipers: pivot mounted below glass near inner-lower side, sweeping outward-upward
        p_boss = Vector(nose_point(s * 0.24, 1.66, 0.014))
        rod('Wiper pivot', p_boss + Vector((0, 0.02, 0)), p_boss + Vector((0, -0.025, 0)), 0.016, seal, 12)
        p_arm_end = Vector(nose_point(s * 0.48, 2.18, 0.022))
        rod('Wiper arm', p_boss + Vector((0, -0.022, 0)), p_arm_end, 0.007, silver, 10)
        b0 = Vector(nose_point(s * 0.43, 1.92, 0.015))
        b1 = Vector(nose_point(s * 0.53, 2.44, 0.015))
        rod('Wiper blade', b0, b1, 0.007, seal, 10)

    # 4. Upper stone-cream header around destination box (z = 2.62..3.04) — includes z = 2.86
    #    cantrail bend vertex so it is 100% watertight with Cab side transition
    grid('Cab header', [[nose_point(u, z) for u in us] for z in [2.62, 2.86, 3.04]], cream, smooth=False)

    # 5. Crisp signal-orange roof brow (z = 3.04..3.55) + sharp protruding rain gutter drip rail
    #    Shared Z stops with Cab side transition so the brow-to-roof corner is 100% watertight
    z_brow = [3.04, 3.14, 3.26, 3.37, 3.46, 3.52, 3.55]
    grid('Cab roof brow', [[nose_point(u, z) for u in us] for z in z_brow], orange, smooth=False)
    grid('Front rain gutter', [[nose_point(u, z, d) for u in us]
                               for z, d in [(3.030, 0.003), (3.040, 0.024), (3.052, 0.024), (3.060, 0.003)]],
         silver, smooth=False)

    # Seamless watertight transition from crisp nose corner back to straight side at y = 0.98 m
    y_join = 0.980
    for s in (-1, 1):
        bands = [
            ([0.74, 0.84, 1.14, 1.70, 1.72], orange, False),
            ([1.72, 2.62, 2.86], cream, False),
            ([2.86, 3.04, 3.14], orange, False),
            ([3.14, 3.26, 3.37, 3.46, 3.52, 3.55], roof_grey, True),
        ]
        for zb, mat, sm in bands:
            r0 = [nose_point(s * 1.0, z) for z in zb]
            r1 = [(s * half_width_at(z), y_join, z) for z in zb]
            grid('Cab side transition', [r0, r1], mat, flip=(s > 0), smooth=sm)

    # Under-cab floor closure
    floor_pts = [nose_point(u, 0.74) for u in us] + [(1.24, y_join, 0.74), (-1.24, y_join, 0.74)]
    mesh('Cab underfloor', floor_pts, [tuple(reversed(range(len(floor_pts))))], dark)

    # 6. Recessed Destination Box (LUGANO / PONTE TRESA) tilted flush with raked upper face
    tilt = atan2(0.125, 1.34)
    y_dest = nose_point(0.0, 2.84)[1]
    box('Destination bezel', (0.0, y_dest + 0.004, 2.84), (1.38, 0.044, 0.25), seal, 0.008).rotation_euler.x = -tilt
    box('Destination glass', (0.0, y_dest - 0.018, 2.84), (1.30, 0.008, 0.19), sign_bg).rotation_euler.x = -tilt
    box('Route badge', (0.48, y_dest - 0.024, 2.84), (0.14, 0.004, 0.13), badge_yellow).rotation_euler.x = -tilt
    label(-0.08, y_dest - 0.027, 2.84, dest_text, 0.135, sign_ink, rot=(pi / 2 - tilt, 0.0, 0.0))
    # Clear cover glass over destination blind (matching raked upper plane)
    y_dg_lo = nose_point(0.0, 2.745, 0.030)[1]
    y_dg_hi = nose_point(0.0, 2.935, 0.030)[1]
    v_dg = [(-0.65, y_dg_lo, 2.745), (0.65, y_dg_lo, 2.745),
            (0.65, y_dg_hi, 2.935), (-0.65, y_dg_hi, 2.935)]
    mesh('Destination cover', v_dg, [(0, 1, 2, 3)], lamp_glass)

    # 7. Recessed top centre circular headlight in orange roof brow
    build_recessed_headlight('Top headlight', nose_point(0.0, 3.28), r_outer=0.102)

    # 8. Twin recessed lower headlights ("eyes")
    for s in (-1, 1):
        build_recessed_headlight('Lower headlight', nose_point(s * 0.56, 1.43), r_outer=0.118)

    # 9. ICONIC ASYMMETRIC FLP SMILE (matching real Caslano Be 4/12 21 photo!):
    # Viewer's left (-X) starts slightly lower & closer; belly dips deepest slightly left of centre
    # with bold calligraphic thickness; viewer's right (+X) sweeps noticeably HIGHER toward the
    # right headlight, tapering gracefully to a fine upturned cheeky smirk!
    smile_rows = []
    for t in steps(0.0, 1.0, 56):
        # Asymmetric horizontal span: u from -0.37 (viewer's left) to +0.43 (viewer's right)
        u_s = -0.37 + 0.80 * t
        # Asymmetric vertical curve: left tip z=1.39, lowest belly at t=0.41 (z=1.21), right tip z=1.54!
        s_rel = (t - 0.41)
        if s_rel < 0.0:
            # Left side: steeper, shorter rise to z=1.39
            f = abs(s_rel) / 0.41
            z_mid = 1.210 + 0.180 * (f ** 2.1)
        else:
            # Right side: longer, higher cheeky sweep up to z=1.54
            f = s_rel / 0.59
            z_mid = 1.210 + 0.330 * (f ** 2.05)
        # Calligraphic stroke width: thickest near lower-left belly (0.044 half-width),
        # tapering smoothly to thin pointed tips (0.004 at left, 0.003 at high right tip)
        env = sin(pi * t) ** 0.85
        belly_bias = 1.0 + 0.25 * (1.0 - t)
        half_thick = 0.003 + 0.036 * env * belly_bias
        p_lo = nose_point(u_s, z_mid - half_thick, 0.006)
        p_hi = nose_point(u_s, z_mid + half_thick, 0.006)
        smile_rows.append([p_lo, p_hi])
    grid('FLP smile', smile_rows, smile_black, flip=True)

    # 10. Detailed GFV Automatic Coupler + Pneumatic Brake Hoses + Shunter Footsteps
    # Heavy forged drawbar & spring housing extending out of the deep recess
    box('Coupler shank', (0.0, 0.36, 0.64), (0.15, 0.44, 0.13), steel, 0.015)
    box('GFV coupler head', (0.0, 0.095, 0.64), (0.34, 0.19, 0.24), casting, 0.022)
    # Alignment cone (left) & funnel pocket (right) — exact tip at Y = 0.000
    rod('Coupler horn', (-0.095, 0.16, 0.66), (-0.095, 0.000, 0.66), 0.046, steel, 18)
    rod('Coupler tip', (-0.095, 0.025, 0.66), (-0.095, 0.000, 0.66), 0.026, alloy, 16)
    rod('Coupler socket', (0.095, 0.16, 0.66), (0.095, 0.015, 0.66), 0.052, dark, 18)
    # Side manual uncoupling lever & spring pin
    rod('Coupler lever', (0.17, 0.14, 0.68), (0.28, 0.18, 0.56), 0.010, steel, 10)
    # Lower multi-pin electric contact head
    box('Electric coupler', (0.0, 0.11, 0.465), (0.29, 0.14, 0.11), dark, 0.014)
    box('Contact cover', (0.0, 0.038, 0.465), (0.24, 0.018, 0.085), casting, 0.006)
    # Realistic curved pneumatic air brake hoses hanging on both sides of coupler
    for s in (-1, 1):
        hose_pts = [
            (s * 0.26, 0.44, 0.72),
            (s * 0.28, 0.32, 0.54),
            (s * 0.24, 0.22, 0.40),
            (s * 0.18, 0.15, 0.46),
        ]
        tube('Air brake hose', hose_pts, 0.018, hose_rubber, 10)
        # Shunter footstep stirrup & steel rail guard beneath front skirt
        tube('Shunter step', [
            (s * 0.78, 0.56, 0.74),
            (s * 0.78, 0.56, 0.44),
            (s * 0.54, 0.56, 0.44),
            (s * 0.54, 0.56, 0.74),
        ], 0.014, steel, 10)
        box('Rail guard', (s * 0.54, 0.74, 0.32), (0.18, 0.04, 0.28), dark, 0.008)

    # 11. Folding side rear-view mirrors + cab corner grab rails
    for s in (-1, 1):
        tube('Mirror frame', [
            (s * 1.29, 0.80, 2.48),
            (s * 1.46, 0.66, 2.48),
            (s * 1.46, 0.66, 2.08),
            (s * 1.29, 0.80, 2.08),
        ], 0.009, seal, 10)
        box('Mirror housing', (s * 1.46, 0.67, 2.28), (0.042, 0.13, 0.29), dark, 0.012)
        box('Mirror glass', (s * 1.46, 0.735, 2.28), (0.032, 0.008, 0.26), chrome)

    # 12. Cab interior (dark non-glare dashboard, partition, driver seat, overhead light)
    box('Cab partition', (0.0, 1.94, 2.08), (2.46, 0.06, 2.20), wall_int)
    box('Cab door', (0.0, 1.90, 1.96), (0.72, 0.04, 1.94), seat_grey, 0.015)
    box('Cab floor', (0.0, 1.32, 0.94), (2.26, 1.24, 0.08), floor_mat)
    box('Driver console', (0.0, 0.80, 1.56), (2.18, 0.52, 0.40), dark, 0.04)
    box('Instrument hood', (-0.42, 0.74, 1.80), (0.68, 0.34, 0.18), steel, 0.025)
    box('Master controller', (-0.64, 0.86, 1.82), (0.14, 0.16, 0.14), casting, 0.02)
    box('Driver seat base', (-0.42, 1.38, 1.20), (0.34, 0.34, 0.48), dark, 0.02)
    box('Driver backrest', (-0.42, 1.56, 1.72), (0.46, 0.14, 0.72), seat_grey, 0.05)
    downlight(1.22, 3.05, 0.95, 22)


def window_band_rounded(s, openings, y_start, y_end, z_lo, z_hi, outer_mat=cream, transom_z=2.52):
    """Build side wall with authentic 1970s Swiss rounded-corner window cutouts, thick EPDM
    rubber gaskets, silver hopper-vent upper frames, interior reveals, and thin Fresnel glass.
    openings: list of (y_center, width, z_bottom, z_top, has_transom)
    """
    openings = sorted(openings, key=lambda o: o[0])
    x_out = s * HALF_W
    x_in = s * (HALF_W - 0.085)
    x_glass = s * (HALF_W - 0.014)

    def quad_wall(ya, yb, za, zb, x, mat, flip_n=False):
        if yb - ya < 1e-4 or zb - za < 1e-4:
            return
        v = [(x, ya, za), (x, yb, za), (x, yb, zb), (x, ya, zb)]
        f = (0, 1, 2, 3) if ((s > 0) ^ flip_n) else (0, 3, 2, 1)
        mesh('Side panel', v, [f], mat)

    for j, (yc, w, zb, zt, has_tr) in enumerate(openings):
        ya = y_start if j == 0 else (openings[j - 1][0] + openings[j - 1][1] / 2.0 + yc - w / 2.0) / 2.0
        yb = y_end if j == len(openings) - 1 else (yc + w / 2.0 + openings[j + 1][0] - openings[j + 1][1] / 2.0) / 2.0
        zc = (zb + zt) / 2.0
        h = zt - zb
        r_corner = 0.075

        ring_pts = rounded_rect_pts(yc, zc, w, h, r_corner, 5)
        ring_pts.append(ring_pts[0])
        inner_pts = rounded_rect_pts(yc, zc, w - 0.060, h - 0.060, r_corner * 0.7, 5)
        inner_pts.append(inner_pts[0])

        # Project each ring point radially out to [ya, yb] x [z_lo, z_hi] AND insert the 4 exact
        # rectangular corner vertices whenever rays cross edges so adjacent bays are 100% watertight
        def proj_bay(py, pz):
            dy, dz = py - yc, pz - zc
            ty = (yb - yc if dy > 0 else yc - ya) / max(abs(dy), 1e-9)
            tz = (z_hi - zc if dz > 0 else zc - z_lo) / max(abs(dz), 1e-9)
            sc = min(ty, tz)
            ep = (yc + sc * dy, zc + sc * dz)
            side = (0 if dy > 0 else 2) if ty < tz else (1 if dz > 0 else 3)
            return ep, side

        outer_w, ring_w, inner_w = [], [], []
        prev_ep, prev_side = proj_bay(*ring_pts[0])
        outer_w.append(prev_ep)
        ring_w.append(ring_pts[0])
        inner_w.append(inner_pts[0])
        corner_map = {
            (3, 0): (yb, z_lo), (0, 1): (yb, z_hi),
            (1, 2): (ya, z_hi), (2, 3): (ya, z_lo),
        }
        for (py, pz), (iy, iz) in zip(ring_pts[1:], inner_pts[1:]):
            ep, side = proj_bay(py, pz)
            cur = prev_side
            while cur != side:
                nxt = (cur + 1) % 4
                outer_w.append(corner_map[(cur, nxt)])
                ring_w.append((py, pz))
                inner_w.append((iy, iz))
                cur = nxt
            outer_w.append(ep)
            ring_w.append((py, pz))
            inner_w.append((iy, iz))
            prev_ep, prev_side = ep, side

        # Exterior cream wall panel with watertight rectangular boundary & smooth rounded cutout
        grid('Side panel',
             [[(x_out, py, pz) for py, pz in outer_w],
              [(x_out, py, pz) for py, pz in ring_w]],
             outer_mat, flip=(s < 0), smooth=False)
        # Interior cream wall + depth reveal
        grid('Window reveal',
             [[(x_in, py, pz) for py, pz in outer_w],
              [(x_in, py, pz) for py, pz in ring_w],
              [(x_out - s * 0.010, py, pz) for py, pz in inner_w]],
             wall_int, flip=(s > 0), smooth=False)
        # Molded black EPDM rubber gasket wrapping around the rounded cutout
        grid('Window gasket',
             [[(x_out + s * 0.002, py, pz) for py, pz in ring_pts],
              [(x_out + s * 0.009, (py + ip[0]) * 0.5, (pz + ip[1]) * 0.5)
               for (py, pz), ip in zip(ring_pts, inner_pts)],
              [(x_out - s * 0.006, ip[0], ip[1]) for ip in inner_pts]],
             seal, flip=(s < 0))
        # Swiss upper hopper-vent aluminium frame & horizontal transom bar
        if has_tr and zb < transom_z < zt - 0.14:
            box('Window transom', (s * (HALF_W - 0.006), yc, transom_z),
                (0.024, w - 0.064, 0.036), silver, 0.004)
            # Subtle hopper vent side stiles & top bar above transom
            vh = (zt - 0.036) - transom_z
            for ds in (-1, 1):
                box('Hopper stile', (s * (HALF_W - 0.008), yc + ds * (w / 2.0 - 0.044),
                                     transom_z + vh / 2.0),
                    (0.016, 0.022, vh), silver, 0.003)
        # Single-surface Fresnel glass pane
        gl_pts = [(x_glass, py, pz) for py, pz in inner_pts[:-1]]
        mesh('Glazing', gl_pts, [tuple(range(len(gl_pts))) if s > 0 else tuple(reversed(range(len(gl_pts))))], glass)

    if not openings:
        quad_wall(y_start, y_end, z_lo, z_hi, x_out, outer_mat)
        quad_wall(y_start, y_end, z_lo, z_hi, x_in, wall_int, True)


def build_double_door(s, yc, w, z_bot, z_top):
    """Build FLP double-leaf brushed-aluminium sliding plug door with rounded twin windows,
    upper door track hood, grab handles, illuminated push button, and lower boarding step."""
    leaf_w = w / 2.0 - 0.012
    z_win_lo = max(z_bot + 0.84, 1.54 if z_bot > 0.6 else 1.24)
    z_win_hi = z_top - 0.14
    for side in (-1, 1):
        ly = yc + side * (w / 4.0)
        # Lower & upper brushed-aluminium door skin
        box('Door leaf', (s * (HALF_W + 0.007), ly, (z_bot + z_win_lo) / 2),
            (0.024, leaf_w, z_win_lo - z_bot), silver, 0.006)
        box('Door header', (s * (HALF_W + 0.007), ly, (z_win_hi + z_top) / 2),
            (0.024, leaf_w, z_top - z_win_hi), silver, 0.006)
        # Subtle horizontal stiffening rib across lower door leaf
        box('Door rib', (s * (HALF_W + 0.018), ly, z_bot + 0.42), (0.006, leaf_w - 0.04, 0.024), steel)
        dw = leaf_w - 0.18
        stile_w = 0.09
        for ds in (-1, 1):
            box('Door stile', (s * (HALF_W + 0.007), ly + ds * (leaf_w - stile_w) / 2,
                               (z_win_lo + z_win_hi) / 2),
                (0.024, stile_w, z_win_hi - z_win_lo), silver, 0.005)
        # Rounded door window rubber gasket & Fresnel glass
        dp = rounded_rect_pts(ly, (z_win_lo + z_win_hi) / 2, dw, z_win_hi - z_win_lo, 0.055, 4)
        dp.append(dp[0])
        dp_in = rounded_rect_pts(ly, (z_win_lo + z_win_hi) / 2, dw - 0.044, z_win_hi - z_win_lo - 0.044, 0.04, 4)
        dp_in.append(dp_in[0])
        grid('Door gasket',
             [[(s * (HALF_W + 0.014), py, pz) for py, pz in dp],
              [(s * (HALF_W + 0.020), (py + ip[0]) * 0.5, (pz + ip[1]) * 0.5) for (py, pz), ip in zip(dp, dp_in)],
              [(s * (HALF_W + 0.004), ip[0], ip[1]) for ip in dp_in]],
             seal, flip=(s < 0))
        v_gl = [(s * (HALF_W + 0.004), py, pz) for py, pz in dp_in[:-1]]
        mesh('Door glazing', v_gl, [tuple(range(len(v_gl))) if s > 0 else tuple(reversed(range(len(v_gl))))], glass)

    # Centre finger-guard rubber seam, jamb seals & upper sliding track hood
    box('Door centre seal', (s * (HALF_W + 0.012), yc, (z_bot + z_top) / 2),
        (0.026, 0.028, z_top - z_bot), seal, 0.004)
    box('Door track hood', (s * (HALF_W + 0.016), yc, z_top + 0.022),
        (0.042, w + 0.24, 0.040), steel, 0.008)
    for side in (-1, 1):
        jy = yc + side * (w / 2.0 + 0.008)
        box('Door jamb', (s * (HALF_W + 0.007), jy, (z_bot + z_top) / 2),
            (0.024, 0.020, z_top - z_bot), seal, 0.004)
        # Exterior vertical grab handle beside each doorway
        hy = yc + side * (w / 2.0 + 0.075)
        tube('Door grab rail', [
            (s * HALF_W, hy, z_bot + 0.30),
            (s * (HALF_W + 0.045), hy, z_bot + 0.30),
            (s * (HALF_W + 0.045), hy, z_bot + 1.05),
            (s * HALF_W, hy, z_bot + 1.05),
        ], 0.012, silver, 10)
    # Illuminated door push button & metallic boarding step
    box('Door button bezel', (s * (HALF_W + 0.020), yc, z_bot + 0.88), (0.010, 0.068, 0.068), dark, 0.004)
    box('Door button', (s * (HALF_W + 0.024), yc, z_bot + 0.88), (0.008, 0.046, 0.046), badge_yellow, 0.004)
    box('Door threshold', (s * (HALF_W - 0.025), yc, z_bot - 0.016), (0.16, w + 0.06, 0.032), steel, 0.006)
    if z_bot > 0.6:
        # Lower folding step box under high-floor doors
        box('Boarding step', (s * (HALF_W - 0.04), yc, 0.54), (0.20, w - 0.10, 0.035), casting, 0.006)


def build_saloon(y_a, y_b, seat_ys, floor_z=0.95):
    """Build passenger saloon interior (2+2 commuter seats, grab poles, luggage racks, lighting)."""
    mid = (y_a + y_b) / 2.0
    length = y_b - y_a
    box('Saloon floor', (0.0, mid, floor_z - 0.04), (2.46, length, 0.08), floor_mat)
    box('Headliner', (0.0, mid, 3.22), (2.28, length, 0.06), wall_int)
    box('Ceiling light', (0.0, mid, 3.175), (0.24, length - 0.8, 0.045), strip, 0.015)
    downlight(mid, 3.10, max(1.0, length - 1.2), 14.0 * length)
    for s in (-1, 1):
        box('Interior waist', (s * 1.24, mid, floor_z + 0.36), (0.06, length, 0.72), wall_int)
        box('Luggage rack', (s * 0.96, mid, 2.86), (0.44, length - 0.4, 0.05), silver, 0.01)
    for y in seat_ys:
        for s in (-1, 1):
            for x_off in (0.50, 0.98):
                x = s * x_off
                box('Seat base', (x, y, floor_z + 0.22), (0.34, 0.34, 0.34), seat_grey, 0.02)
                box('Seat cushion', (x, y, floor_z + 0.44), (0.44, 0.46, 0.11), seat_orange, 0.04)
                box('Seat back', (x, y + 0.20, floor_z + 0.80), (0.44, 0.11, 0.66),
                    seat_orange, 0.04).rotation_euler.x = -0.10
                box('Seat headrest', (x, y + 0.22, floor_z + 1.12), (0.42, 0.08, 0.12),
                    seat_grey, 0.03)
            # Vertical stainless grab pole on aisle seat
            rod('Grab pole', (s * 0.30, y + 0.22, floor_z + 0.40),
                (s * 0.30, y + 0.22, 3.20), 0.015, silver, 10)


def build_extruded_band(y_a, y_b, pts_zx, mat, name='Car shell'):
    sm = (name == 'Car roof')
    for s in (-1, 1):
        r0 = [(s * x, y_a, z) for z, x in pts_zx]
        r1 = [(s * x, y_b, z) for z, x in pts_zx]
        grid(name, [r0, r1], mat, flip=(s > 0), smooth=sm)


def build_end_car(car_num, dest_text):
    """High-floor end car (Car 1 Be motor car or Car 3 Bt driving trailer).
    Local Y: GFV coupler tip at 0.000, nose face at 0.360, straight body 0.980..19.660 m.
    """
    L = 19.660
    y0 = 0.980
    build_cab(car_num, dest_text)

    doors = [(6.72, 1.40), (14.02, 1.40)]
    for ya, yb in [(y0, 6.02), (7.42, 13.32), (14.72, L)]:
        build_extruded_band(ya, yb, [(0.74, 1.240), (0.84, 1.318), (1.16, 1.325), (1.72, 1.325)],
                            orange, 'Car shell')
    build_extruded_band(y0, L, [(2.86, 1.325), (3.14, 1.285)], orange, 'Cantrail')
    # Side rain gutter rail along roof cantrail
    for s in (-1, 1):
        box('Side rain gutter', (s * 1.298, (y0 + L) / 2, 3.135), (0.032, L - y0, 0.022), silver, 0.004)
    roof_pts = [(3.14, 1.285), (3.26, 1.210), (3.37, 1.060),
                (3.46, 0.800), (3.52, 0.450), (3.55, 0.000)]
    build_extruded_band(y0, L, roof_pts, roof_grey, 'Car roof')

    half_end = [(x, L, z) for z, x in PROFILE_HIGH]
    end_pts = half_end + [(-x, L, z) for z, x in reversed(PROFILE_HIGH[:-1])]
    mesh('End wall', end_pts, [tuple(reversed(range(len(end_pts))))], orange)

    box('Underframe', (0.0, (y0 + L) / 2.0, 0.78), (2.42, L - y0, 0.14), dark, 0.03)

    win_centers = [3.08, 4.92, 8.54, 10.38, 12.22, 15.84, 17.68]
    openings = [(1.46, 0.86, 1.76, 2.74, False)]
    for yc in win_centers:
        openings.append((yc, 1.52, 1.76, 2.80, True))
    for s in (-1, 1):
        window_band_rounded(s, [o for o in openings if o[0] < 6.02], y0, 6.02, 1.72, 2.86, cream)
        window_band_rounded(s, [o for o in openings if 7.42 < o[0] < 13.32], 7.42, 13.32, 1.72, 2.86, cream)
        window_band_rounded(s, [o for o in openings if o[0] > 14.72], 14.72, L, 1.72, 2.86, cream)
        for dy, dw in doors:
            build_double_door(s, dy, dw, 0.84, 2.86)
            label(s, dy - 0.88, 2.58, '2', 0.22, sign_ink)
        label(s, 9.46, 1.34, 'FLP', 0.34, cream)
        num_str = 'Be 4/12 21' if car_num == 1 else 'Bt 21'
        label(s, 2.28, 1.18, num_str, 0.13, cream)

    build_saloon(1.98, L - 0.15, win_centers, floor_z=0.95)

    # Roof equipment
    if car_num == 1:
        # Realistic pitched Swiss roof braking resistor banks with cooling slats & mounting ribs
        for ry in (4.60, 9.40):
            box('Resistor base', (0.0, ry, 3.56), (1.36, 4.00, 0.10), dark, 0.02)
            box('Resistor bank', (0.0, ry, 3.68), (1.26, 3.84, 0.22), roof_grey, 0.05)
            # Roof walkway anti-slip strips beside resistor banks
            for s in (-1, 1):
                box('Roof walkway', (s * 0.82, ry, 3.47), (0.24, 3.80, 0.025), dark)
                for k in range(20):
                    box('Resistor louvre', (s * 0.64, ry - 1.76 + k * 0.185, 3.68),
                        (0.025, 0.045, 0.14), dark)
            for ky in steps(ry - 1.6, ry + 1.6, 4):
                box('Resistor rib', (0.0, ky, 3.795), (1.22, 0.045, 0.022), steel)
        build_single_arm_pantograph(16.40)
        # Roof HV busbar, circuit breaker & porcelain stand-off insulators
        rod('HV busbar', (0.38, 15.20, 3.76), (0.38, 4.60, 3.76), 0.015, alloy, 12)
        box('HV breaker', (-0.36, 13.60, 3.66), (0.42, 0.72, 0.22), casting, 0.03)
        for iy in (5.6, 7.6, 11.4, 13.4, 14.8):
            rod('Roof insulator', (0.38, iy, 3.48), (0.38, iy, 3.75), 0.032, ceramic, 16)
            for sz in (3.54, 3.61, 3.68):
                rod('Insulator shed', (0.38, iy, sz), (0.38, iy, sz + 0.014), 0.055, ceramic, 20)
    else:
        for ry in (5.2, 10.4, 15.4):
            box('Roof vent', (0.0, ry, 3.62), (0.76, 1.40, 0.14), roof_grey, 0.03)

    # Detailed underfloor equipment (traction inverter, air reservoirs with straps, battery box)
    for k, ey in enumerate((6.8, 9.1, 11.4, 13.5)):
        if k == 1:
            for x in (-0.64, -0.22, 0.22, 0.64):
                rod('Air reservoir', (x, ey - 0.74, 0.56), (x, ey + 0.74, 0.56), 0.165, dark, 28)
                for sy in (-0.45, 0.45):
                    rod('Tank strap', (x, ey + sy - 0.03, 0.56), (x, ey + sy + 0.03, 0.56), 0.175, steel, 24)
        else:
            box('Equipment case', (0.0, ey, 0.55), (1.92, 1.65, 0.44),
                steel if k % 2 == 0 else dark, 0.03)
            for s in (-1, 1):
                box('Access hatch', (s * 0.968, ey, 0.55), (0.02, 1.48, 0.36), casting, 0.01)
                for j in range(5):
                    box('Case vent', (s * 0.982, ey, 0.44 + j * 0.05), (0.01, 1.15, 0.018), dark)

    powered = (car_num == 1)
    wb = 2.00 if powered else 1.80
    for by in (3.50, 16.40):
        build_bogie(by, powered=powered, wheelbase=wb)


def build_middle_car():
    """2002 Stadler low-floor intermediate car B (length 17.800 m)."""
    L = 17.800
    y_lo_a, y_lo_b = 4.300, 13.500

    for ya, yb in [(0.0, y_lo_a), (y_lo_b, L)]:
        build_extruded_band(ya, yb, [(0.74, 1.240), (0.84, 1.318), (1.16, 1.325), (1.72, 1.325)],
                            orange, 'Car shell')

    low_doors = [(5.45, 1.42), (12.35, 1.42)]
    for ya, yb in [(y_lo_a, 4.74), (6.16, 11.64), (13.06, y_lo_b)]:
        build_extruded_band(ya, yb, [(0.34, 1.260), (0.44, 1.318), (1.32, 1.325)],
                            orange, 'Car shell')
    for ys_step in (y_lo_a, y_lo_b):
        box('Low-floor step bulkhead', (0.0, ys_step, 0.54), (2.63, 0.04, 0.42), orange)

    build_extruded_band(0.0, L, [(2.86, 1.325), (3.14, 1.285)], orange, 'Cantrail')
    for s in (-1, 1):
        box('Side rain gutter', (s * 1.298, L / 2, 3.135), (0.032, L, 0.022), silver, 0.004)
    roof_pts = [(3.14, 1.285), (3.26, 1.210), (3.37, 1.060),
                (3.46, 0.800), (3.52, 0.450), (3.55, 0.000)]
    build_extruded_band(0.0, L, roof_pts, roof_grey, 'Car roof')

    for j, ye in enumerate((0.0, L)):
        half_end = [(x, ye, z) for z, x in PROFILE_HIGH]
        end_pts = half_end + [(-x, ye, z) for z, x in reversed(PROFILE_HIGH[:-1])]
        mesh('End wall', end_pts,
             [tuple(reversed(range(len(end_pts)))) if j else tuple(range(len(end_pts)))], orange)

    box('Underframe', (0.0, y_lo_a / 2.0, 0.78), (2.42, y_lo_a, 0.14), dark, 0.03)
    box('Underframe', (0.0, (y_lo_b + L) / 2.0, 0.78), (2.42, L - y_lo_b, 0.14), dark, 0.03)
    box('Low-floor deck', (0.0, (y_lo_a + y_lo_b) / 2.0, 0.37), (2.46, y_lo_b - y_lo_a, 0.10), dark, 0.02)

    hi_wins = [(1.25, 1.40, 1.76, 2.80, True),
               (2.95, 1.40, 1.76, 2.80, True),
               (14.85, 1.40, 1.76, 2.80, True),
               (16.55, 1.40, 1.76, 2.80, True)]
    lo_wins = [(7.20, 1.44, 1.38, 2.80, True),
               (8.90, 1.44, 1.38, 2.80, True),
               (10.60, 1.44, 1.38, 2.80, True)]
    for s in (-1, 1):
        window_band_rounded(s, hi_wins[:2], 0.0, y_lo_a, 1.72, 2.86, cream)
        window_band_rounded(s, [], y_lo_a, 4.74, 1.32, 2.86, cream)
        window_band_rounded(s, lo_wins, 6.16, 11.64, 1.32, 2.86, cream)
        window_band_rounded(s, [], 13.06, y_lo_b, 1.32, 2.86, cream)
        window_band_rounded(s, hi_wins[2:], y_lo_b, L, 1.72, 2.86, cream)
        for dy, dw in low_doors:
            build_double_door(s, dy, dw, 0.42, 2.82)
            label(s, dy - 0.88, 2.58, '2', 0.22, sign_ink)
        label(s, 8.90, 0.92, 'FLP', 0.34, cream)

    build_saloon(0.15, y_lo_a, [1.25, 2.95], floor_z=0.95)
    build_saloon(y_lo_a, y_lo_b, [7.20, 8.90, 10.60], floor_z=0.42)
    build_saloon(y_lo_b, L - 0.15, [14.85, 16.55], floor_z=0.95)

    # Stadler roof HVAC pod (top at Z = 3.820 m)
    box('Air conditioning', (0.0, 8.90, 3.68), (1.56, 4.60, 0.28), roof_grey, 0.06)
    for yy in (7.40, 10.40):
        rod('Fan grille', (0.0, yy, 3.81), (0.0, yy, 3.825), 0.44, dark, 36)
        for k in range(-6, 7):
            box('Fan slat', (k * 0.065, yy, 3.821),
                (0.018, 2 * sqrt(max(0.01, 0.43 ** 2 - (k * 0.065) ** 2)), 0.010), steel)
    for s in (-1, 1):
        for k in range(14):
            box('HVAC louvre', (s * 0.79, 6.85 + k * 0.31, 3.69), (0.02, 0.08, 0.14), dark)

    for by in (2.15, 15.65):
        build_bogie(by, powered=False, wheelbase=1.80)


def build_bogie(y, powered=False, wheelbase=1.80):
    """Realistic metre-gauge (1.000 m) SIG bogie: 720 mm wheels (Z=0..0.72), H-frame,
    hex-bolted axle boxes, primary coils, secondary air bags, hydraulic dampers & brake rigging."""
    half_wb = wheelbase / 2.0
    wheel_r = 0.360
    for t in (-1, 1):
        rod('Cross member', (-0.82, y + t * 0.20, 0.44), (0.82, y + t * 0.20, 0.44), 0.085, dark, 24)
        a = y + t * half_wb
        rod('Axle', (-0.96, a, wheel_r), (0.96, a, wheel_r), 0.068, steel, 24)
        if powered:
            rod('Traction motor', (-0.30, a - t * 0.34, 0.40), (0.30, a - t * 0.34, 0.40),
                0.185, steel, 28)
            box('Reduction gear', (t * 0.32, a - t * 0.14, 0.38), (0.15, 0.52, 0.30), dark, 0.05)
        for s in (-1, 1):
            for r, x0, x1, m in [
                (wheel_r, 0.500, 0.610, alloy),
                (wheel_r + 0.022, 0.478, 0.500, steel),
                (wheel_r - 0.032, 0.610, 0.618, steel),
                (wheel_r - 0.075, 0.618, 0.628, dark),
                (0.145, 0.628, 0.670, casting),
            ]:
                rod('Wheelset', (s * x0, a, wheel_r), (s * x1, a, wheel_r), r, m, 44)
            box('Brake unit', (s * 0.555, a - t * 0.48, 0.40), (0.15, 0.18, 0.25), steel, 0.025)
            box('Brake shoe', (s * 0.555, a - t * 0.38, 0.38), (0.08, 0.04, 0.17), carbon, 0.01)

    for s in (-1, 1):
        outline = [(-half_wb - 0.26, 0.62), (-0.70, 0.62), (-0.32, 0.46), (0.32, 0.46),
                   (0.70, 0.62), (half_wb + 0.26, 0.62), (half_wb + 0.26, 0.72),
                   (0.66, 0.72), (0.28, 0.54), (-0.28, 0.54), (-0.66, 0.72), (-half_wb - 0.26, 0.72)]
        n = len(outline)
        v = [(s * 0.86 + dx, y + dy, z) for dx in (-0.09, 0.09) for dy, z in outline]
        mesh('Side frame', v, [tuple(reversed(range(n))), tuple(range(n, 2 * n))] +
             [(j, (j + 1) % n, n + (j + 1) % n, n + j) for j in range(n)], casting, bevel=0.016)
        rod('Spring seat', (s * 0.86, y, 0.54), (s * 0.86, y, 0.58), 0.21, casting, 32)
        grid('Air spring', [[(s * 0.86 + r * cos(u), y + r * sin(u), z) for u in steps(0, 2 * pi, 40)]
                            for z, r in [(0.58, 0.17), (0.61, 0.22), (0.66, 0.23),
                                         (0.71, 0.21), (0.75, 0.17)]], seal)
        for t in (-1, 1):
            a = y + t * half_wb
            box('Axle box', (s * 0.86, a, 0.37), (0.24, 0.28, 0.28), casting, 0.04)
            rod('Bearing cover', (s * 0.98, a, wheel_r), (s * 1.03, a, wheel_r), 0.13, steel, 32)
            # 6 hex hub bolts on bearing cover
            for u in steps(0, 2 * pi, 6)[:-1]:
                rod('Hub bolt', (s * 1.028, a + 0.09 * cos(u), wheel_r + 0.09 * sin(u)),
                    (s * 1.044, a + 0.09 * cos(u), wheel_r + 0.09 * sin(u)), 0.013, alloy, 6)
            grid('Primary coil', [[(s * 0.86 + (0.08 + 0.015 * cos(v)) * cos(u),
                                    a + (0.08 + 0.015 * cos(v)) * sin(u),
                                    0.49 + 0.13 * u / (6 * pi) + 0.015 * sin(v))
                                   for v in steps(0, 2 * pi, 8)] for u in steps(0, 6 * pi, 60)],
                 steel, True)
            p = Vector((s * 0.99, y + t * 0.26, 0.40))
            q = Vector((s * 0.99, y + t * 0.58, 0.65))
            rod('Damper', p.lerp(q, 0.3), q, 0.036, casting, 16)
            rod('Piston', p, q, 0.018, silver, 12)


def build_single_arm_pantograph(y):
    """Swiss single-arm pantograph on Car 1 roof, collector top at Z = 5.050 m."""
    for s in (-1, 1):
        x = s * 0.44
        box('Pantograph base', (x, y, 3.74), (0.07, 1.56, 0.07), steel, 0.01)
        for t in (-1, 1):
            a = y + t * 0.66
            rod('Roof foot', (x, a, 3.51), (x, a, 3.58), 0.08, casting, 16)
            rod('Insulator', (x, a, 3.58), (x, a, 3.71), 0.042, ceramic, 16)
            for z in (3.60, 3.64, 3.68):
                rod('Porcelain shed', (x, a, z), (x, a, z + 0.015), 0.072, ceramic, 24)
    for t in (-1, 1):
        rod('Base cross', (-0.44, y + t * 0.56, 3.74), (0.44, y + t * 0.56, 3.74), 0.025, steel, 14)

    p_pivot = (0.0, y - 0.52, 3.80)
    p_knee = (0.0, y + 0.72, 4.44)
    p_head = (0.0, y - 0.06, 4.97)
    rod('Pivot shaft', (-0.46, p_pivot[1], p_pivot[2]), (0.46, p_pivot[1], p_pivot[2]), 0.032, steel, 16)
    rod('Lower arm', p_pivot, p_knee, 0.034, orange, 16)
    rod('Lower brace', (-0.28, p_pivot[1], p_pivot[2]), p_knee, 0.016, steel, 12)
    rod('Lower brace', (0.28, p_pivot[1], p_pivot[2]), p_knee, 0.016, steel, 12)
    rod('Knee joint', (-0.24, p_knee[1], p_knee[2]), (0.24, p_knee[1], p_knee[2]), 0.030, casting, 16)
    for s in (-1, 1):
        rod('Upper arm', (s * 0.20, p_knee[1], p_knee[2]), (s * 0.34, p_head[1], p_head[2]),
            0.020, alloy, 14)
    rod('Stabilizer rod', (0.14, p_pivot[1] + 0.08, p_pivot[2] - 0.04),
        (0.14, p_knee[1] + 0.06, p_knee[2] - 0.04), 0.011, steel, 10)
    rod('Lift actuator', (0.0, y + 0.36, 3.76), (0.0, y - 0.36, 3.76), 0.042, casting, 18)

    rod('Head crossbar', (-0.52, p_head[1], p_head[2]), (0.52, p_head[1], p_head[2]), 0.018, steel, 14)
    for dy in (-0.11, 0.11):
        hy = p_head[1] + dy
        box('Shoe carrier', (0.0, hy, 5.022), (1.36, 0.055, 0.036), alloy, 0.008)
        box('Collector', (0.0, hy, 5.044), (1.34, 0.048, 0.012), carbon, 0.003)
        for s in (-1, 1):
            box('Shoe support', (s * 0.44, hy, 4.992), (0.05, 0.05, 0.055), steel, 0.006)
            horn = []
            for u in steps(0.0, 1.0, 20):
                slope = 0.85 * 6 * u * (1 - u)
                angle = atan2(slope, 1.0)
                r = 0.66 + 0.26 * u
                z = 5.026 - 0.20 * u * u * (3 - 2 * u)
                horn.append([(s * (r + 0.013 * sin(v) * sin(angle)), hy + 0.013 * cos(v),
                              z + 0.013 * sin(v) * cos(angle)) for v in steps(0, 2 * pi, 12)])
            grid('Horn', horn, alloy, flip=(s < 0))


# =============================================================================
# Assemble 3-car FLP Be 4/12 (58.020 m over GFV couplers)
# =============================================================================
CAR_DEFS = [
    (1, '01 • Be Motor', 0.000, 0.0, 'end', 'LUGANO'),
    (2, '02 • B Low-Floor', 20.110, 0.0, 'mid', None),
    (3, '03 • Bt Trailer', 58.020, pi, 'end', 'PONTE TRESA'),
]

for car_num, col_name, y_pos, rot_z, kind, dest in CAR_DEFS:
    group = bpy.data.collections.new(col_name)
    scene.collection.children.link(group)
    parent = bpy.data.objects.new(f'Car {car_num}', None)
    group.objects.link(parent)
    parent.location.y = y_pos
    parent.rotation_euler.z = rot_z
    if kind == 'end':
        build_end_car(car_num, dest)
    else:
        build_middle_car()
    if car_num in (1, 2):
        gy = 19.660 if car_num == 1 else 17.800
        box('Gangway', (0.0, gy + 0.225, 2.08), (2.10, 0.46, 2.30), seal, 0.05)
        for k in range(5):
            box('Bellow', (0.0, gy + 0.045 + k * 0.09, 2.08), (2.18, 0.036, 2.38), dark, 0.015)

# =============================================================================
# Studio, Realistic Vignoles Metre-Gauge Track, Lighting & Cameras
# =============================================================================
group = bpy.data.collections.new('Studio')
scene.collection.children.link(group)
parent = None

box('Studio floor', (0.0, 29.0, -0.22), (320.0, 320.0, 0.10),
    material('Floor', (0.44, 0.48, 0.54), 0.0, 0.55))
# Contoured gravel ballast shoulder
ballast_mat = material('Gravel ballast', (0.22, 0.21, 0.20), 0.0, 0.92,
                       noise_scale=28.0, rough_var=0.06, bump=0.15)
ballast_prof = [(-1.55, -0.17), (-1.10, -0.08), (1.10, -0.08), (1.55, -0.17)]
n_b = len(ballast_prof)
v_b = [(x, y, z) for y in (-12.0, 70.0) for x, z in ballast_prof]
mesh('Ballast', v_b, [(0, 1, 2, 3), (7, 6, 5, 4)] +
     [(j, (j + 1) % n_b, n_b + (j + 1) % n_b, n_b + j) for j in range(n_b)], ballast_mat)

sleeper_mat = material('Weathered sleeper', (0.14, 0.12, 0.10), 0.0, 0.86,
                       noise_scale=14.0, rough_var=0.08, bump=0.06)
for sy in steps(-10.0, 68.0, 128):
    box('Sleeper', (0.0, sy, -0.11), (1.85, 0.20, 0.09), sleeper_mat, 0.01)
    for s in (-1, 1):
        box('Rail tieplate', (s * 0.530, sy, -0.062), (0.16, 0.14, 0.014), rust_rail)

# Vignoles I-profile metre-gauge rails: inner gauge = 1.000 m, railhead top Z = 0.000 m
for s in (-1, 1):
    rx = s * 0.530
    box('Rail foot', (rx, 29.0, -0.056), (0.105, 86.0, 0.012), rust_rail)
    box('Rail web', (rx, 29.0, -0.034), (0.018, 86.0, 0.034), rust_rail)
    box('Rail', (rx, 29.0, -0.010), (0.060, 86.0, 0.020), alloy, 0.005)

# Realistic studio lighting with glossy dark surround for metallic/glass contrast
scene.world = bpy.data.worlds.new('Overcast')
world = scene.world.node_tree
bg = world.nodes.get('Background')
mix = world.nodes.new('ShaderNodeMixRGB')
mix.inputs[1].default_value = (0.58, 0.65, 0.76, 1.0)
mix.inputs[2].default_value = (0.075, 0.090, 0.125, 1.0)
world.links.new(world.nodes.new('ShaderNodeLightPath').outputs['Is Glossy Ray'], mix.inputs[0])
world.links.new(mix.outputs[0], bg.inputs[0])


def aim(ob, loc, target):
    ob.location = loc
    ob.rotation_euler = (Vector(target) - Vector(loc)).to_track_quat('-Z', 'Y').to_euler()


for x, y, z, w, h, energy in [
    (-7.5, 8.0, 7.8, 22.0, 3.2, 2100),
    (-7.5, 29.0, 7.8, 24.0, 3.2, 2200),
    (-7.5, 50.0, 7.8, 22.0, 3.2, 2100),
    (6.5, -4.5, 5.5, 9.5, 4.0, 1250),
    (-4.5, -8.0, 2.8, 3.2, 4.8, 360),
]:
    light = bpy.data.lights.new('Strip', 'AREA')
    light.shape, light.size, light.size_y, light.energy = 'RECTANGLE', w, h, energy
    ob = bpy.data.objects.new('Softbox', light)
    group.objects.link(ob)
    aim(ob, (x, y, z), (0.0, max(0.0, y), 1.9))

# Specular platform reflection strips (like nankai50000) for glossy car-body highlights
for side in (-1, 1):
    for z, height in [(2.45, 0.09), (2.25, 0.04)]:
        data = bpy.data.lights.new('Platform strip', 'AREA')
        data.shape, data.size, data.size_y = 'RECTANGLE', 62.0, height
        data.energy = 8.5 * 62.0 * height
        data.diffuse_factor = 0.0
        ob = bpy.data.objects.new('Platform strip', data)
        group.objects.link(ob)
        aim(ob, (side * 5.2, 29.0, z), (0.0, 29.0, z))

scene.render.engine = 'CYCLES'
scene.cycles.samples = 24
scene.cycles.use_denoising = True
scene.cycles.max_bounces = 6
scene.cycles.transparent_max_bounces = 12
scene.render.resolution_percentage = 100
scene.render.resolution_x, scene.render.resolution_y = 1200, 800
scene.view_settings.look = 'AgX - Medium High Contrast'

cams = {}
for name, loc, target, lens in [
    ('cab', (-5.6, -5.0, 1.72), (0.0, 1.35, 1.85), 55),
    ('front', (0.0, -11.2, 1.88), (0.0, 0.36, 1.88), 80),
    ('profile', (9.5, 2.2, 1.95), (0.0, 2.2, 1.90), 55),
    ('hero', (-9.5, -18.5, 2.40), (0.0, 10.0, 1.80), 95),
    ('side', (-29.0, 10.0, 2.4), (0.0, 10.0, 1.85), 55),
    ('middle', (-24.0, 29.0, 2.1), (0.0, 29.0, 1.80), 55),
    ('bogie', (5.4, 2.4, 0.65), (0.7, 3.5, 0.45), 58),
    ('pan', (5.8, 13.8, 5.10), (0.0, 16.4, 4.35), 62),
    ('windows', (-6.5, 7.2, 2.20), (0.0, 10.0, 2.05), 68),
    ('aisle', (0.0, 5.5, 2.10), (0.0, 15.5, 1.85), 24),
    ('train', (-48.0, -30.0, 12.0), (0.0, 29.0, 1.75), 48),
]:
    cam = bpy.data.cameras.new(name)
    cam.lens, cam.clip_end = lens, 500
    cams[name] = ob = bpy.data.objects.new(name, cam)
    group.objects.link(ob)
    aim(ob, loc, target)

scene.camera = cams['cab']
for area in bpy.context.screen.areas:
    if area.type == 'VIEW_3D':
        area.spaces.active.region_3d.view_perspective = 'CAMERA'
        area.spaces.active.shading.color_type = 'MATERIAL'
        area.spaces.active.overlay.show_overlays = False

bpy.ops.wm.save_as_mainfile(filepath=str(OUT / 'flp_be412.blend'))

selected = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else list(cams)
for name in selected:
    scene.camera = cams[name]
    scene.render.filepath = str(REVIEW / f'{name}.png')
    bpy.ops.render.render(write_still=True)
