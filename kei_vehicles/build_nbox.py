"""Clean, zero-clipping procedural Honda N-Box (JF3/JF5) 3D model generator.

Exact Japanese Kei-Car / Honda N-Box dimensions (Three.js Y-up, +Z front, +X right):
  - Length    : 3.395 m  (z in [-1.6975, +1.6975])
  - Width     : 1.475 m  (x in [-0.7375, +0.7375])
  - Height    : 1.790 m  (y in [0.0, 1.790])
  - Wheelbase : 2.520 m  (z_front = +1.260, z_rear = -1.260)
  - Track     : 1.280 m  (x = +-0.640, tire outer edge ~ +-0.722 < 0.7375)
"""

import math
from mathutils import Vector


def _add_tri(dst, p0, p1, p2, n0=None, n1=None, n2=None):
    if n0 is None:
        fn = (p1 - p0).cross(p2 - p0)
        fn = fn.normalized() if fn.length > 1e-9 else Vector((0, 1, 0))
        n0 = n1 = n2 = fn
    dst.append((p0, p1, p2, n0, n1, n2))


def _add_quad(dst, p0, p1, p2, p3, n0=None, n1=None, n2=None, n3=None):
    """Add outward CCW quad (p0, p1, p2, p3)."""
    if n0 is None:
        fn = (p1 - p0).cross(p2 - p0)
        fn = fn.normalized() if fn.length > 1e-9 else Vector((0, 1, 0))
        n0 = n1 = n2 = n3 = fn
    dst.append((p0, p1, p2, n0, n1, n2))
    dst.append((p0, p2, p3, n0, n2, n3))


def _add_box(dst, cx, cy, cz, sx, sy, sz):
    hx, hy, hz = sx * 0.5, sy * 0.5, sz * 0.5
    c = [
        Vector((cx - hx, cy - hy, cz - hz)),
        Vector((cx + hx, cy - hy, cz - hz)),
        Vector((cx + hx, cy + hy, cz - hz)),
        Vector((cx - hx, cy + hy, cz - hz)),
        Vector((cx - hx, cy - hy, cz + hz)),
        Vector((cx + hx, cy - hy, cz + hz)),
        Vector((cx + hx, cy + hy, cz + hz)),
        Vector((cx - hx, cy + hy, cz + hz)),
    ]
    faces = [
        (4, 5, 6, 7, Vector((0, 0, 1))),
        (1, 0, 3, 2, Vector((0, 0, -1))),
        (5, 1, 2, 6, Vector((1, 0, 0))),
        (0, 4, 7, 3, Vector((-1, 0, 0))),
        (7, 6, 2, 3, Vector((0, 1, 0))),
        (0, 1, 5, 4, Vector((0, -1, 0))),
    ]
    for a, b, cc, d, n in faces:
        _add_quad(dst, c[a], c[b], c[cc], c[d], n, n, n, n)


def _add_beam(dst, p0, p1, w, h):
    """Axis/slanted rectangular beam from p0 to p1 with width w (X) and thickness h."""
    d = p1 - p0
    length = d.length
    if length < 1e-6:
        return
    fwd = d / length
    side = Vector((1, 0, 0))
    if abs(fwd.dot(side)) > 0.95:
        side = Vector((0, 0, 1))
    up = fwd.cross(side).normalized()
    side = up.cross(fwd).normalized()
    hw, hh = w * 0.5, h * 0.5
    s0 = [
        p0 - side * hw - up * hh,
        p0 + side * hw - up * hh,
        p0 + side * hw + up * hh,
        p0 - side * hw + up * hh,
    ]
    s1 = [
        p1 - side * hw - up * hh,
        p1 + side * hw - up * hh,
        p1 + side * hw + up * hh,
        p1 - side * hw + up * hh,
    ]
    for k in range(4):
        kn = (k + 1) % 4
        _add_quad(dst, s0[k], s0[kn], s1[kn], s1[k])
    _add_quad(dst, s0[3], s0[2], s0[1], s0[0])
    _add_quad(dst, s1[0], s1[1], s1[2], s1[3])


def _add_loft_profiles(dst, profiles, smooth_u=False, cap_ends=True):
    """Loft a list of closed/open 2D-in-3D rings (each ring is list of Vectors).
    Rings must have equal vertex count. Outward normals point away from ring interior."""
    n_rings = len(profiles)
    n_pts = len(profiles[0])

    # Compute smooth normals per ring vertex if requested
    v_nrms = None
    if smooth_u:
        v_nrms = [[Vector((0, 0, 0)) for _ in range(n_pts)] for _ in range(n_rings)]
        for r in range(n_rings - 1):
            r0, r1 = profiles[r], profiles[r + 1]
            for i in range(n_pts):
                inext = (i + 1) % n_pts
                p00, p01 = r0[i], r0[inext]
                p10, p11 = r1[i], r1[inext]
                fn = (p01 - p00).cross(p10 - p00)
                if fn.length > 1e-9:
                    fn.normalize()
                    v_nrms[r][i] += fn
                    v_nrms[r][inext] += fn
                    v_nrms[r + 1][i] += fn
                    v_nrms[r + 1][inext] += fn
        for r in range(n_rings):
            for i in range(n_pts):
                if v_nrms[r][i].length > 1e-9:
                    v_nrms[r][i].normalize()
                else:
                    v_nrms[r][i] = Vector((0, 1, 0))

    for r in range(n_rings - 1):
        r0, r1 = profiles[r], profiles[r + 1]
        for i in range(n_pts):
            inext = (i + 1) % n_pts
            if smooth_u:
                _add_quad(
                    dst,
                    r0[i], r0[inext], r1[inext], r1[i],
                    v_nrms[r][i], v_nrms[r][inext], v_nrms[r + 1][inext], v_nrms[r + 1][i],
                )
            else:
                _add_quad(dst, r0[i], r0[inext], r1[inext], r1[i])

    if cap_ends and n_pts >= 3:
        # Start cap (reversed)
        c0 = sum(profiles[0], Vector((0, 0, 0))) / n_pts
        for i in range(n_pts):
            inext = (i + 1) % n_pts
            _add_tri(dst, c0, profiles[0][inext], profiles[0][i])
        # End cap
        c1 = sum(profiles[-1], Vector((0, 0, 0))) / n_pts
        for i in range(n_pts):
            inext = (i + 1) % n_pts
            _add_tri(dst, c1, profiles[-1][i], profiles[-1][inext])


def _add_wheel_arch_panel(dst, x_outer, x_inner, z_center, y_center, r_arch,
                          z_min, z_max, y_top, segs=20, side_sign=1.0):
    """Builds a clean flat-chamfered fender panel with a semicircular wheel-arch cutout
    and inner arch lip, zero clipping with tire."""
    # Sample angles from 0 (front, +z) to pi (rear, -z)
    outer_pts = []
    arch_pts = []
    inner_pts = []
    for i in range(segs + 1):
        ang = math.pi * i / segs
        ca, sa = math.cos(ang), math.sin(ang)
        az = z_center + r_arch * ca
        ay = y_center + r_arch * sa
        arch_pts.append(Vector((x_outer, ay, az)))
        inner_pts.append(Vector((x_inner, ay, az)))

        # Project ray from (z_center, y_center) to the bounding rectangle [z_min..z_max] x [y_center..y_top]
        # Note: at ang=0 -> (z_max, y_center); at ang=pi -> (z_min, y_center)
        dz_rect = (z_max - z_center) if ca >= 0 else (z_center - z_min)
        tx = (dz_rect / abs(ca)) if abs(ca) > 1e-6 else 1e9
        ty = ((y_top - y_center) / sa) if sa > 1e-6 else 1e9
        t = min(tx, ty)
        oz = max(z_min, min(z_max, z_center + t * ca))
        oy = max(y_center, min(y_top, y_center + t * sa))
        outer_pts.append(Vector((x_outer, oy, oz)))

    for i in range(segs):
        a0, a1 = arch_pts[i], arch_pts[i + 1]
        o0, o1 = outer_pts[i], outer_pts[i + 1]
        n0, n1 = inner_pts[i], inner_pts[i + 1]
        if side_sign > 0:
            _add_quad(dst, a0, o0, o1, a1)
            _add_quad(dst, n0, a0, a1, n1)
        else:
            _add_quad(dst, a0, a1, o1, o0)
            _add_quad(dst, n0, n1, a1, a0)


def _add_wheel_well_liner(dst, x_outer, x_inner, z_center, y_center, r_well, segs=20, side_sign=1.0):
    """Dark inner wheel well dome so no daylight leaks behind the tire."""
    for i in range(segs):
        a0 = math.pi * i / segs
        a1 = math.pi * (i + 1) / segs
        p0_out = Vector((x_outer, y_center + r_well * math.sin(a0), z_center + r_well * math.cos(a0)))
        p1_out = Vector((x_outer, y_center + r_well * math.sin(a1), z_center + r_well * math.cos(a1)))
        p0_in = Vector((x_inner, y_center + r_well * math.sin(a0), z_center + r_well * math.cos(a0)))
        p1_in = Vector((x_inner, y_center + r_well * math.sin(a1), z_center + r_well * math.cos(a1)))
        if side_sign > 0:
            _add_quad(dst, p0_out, p1_out, p1_in, p0_in)
        else:
            _add_quad(dst, p0_out, p0_in, p1_in, p1_out)


def _add_cylinder_y_or_axis(dst, center, axis_dir, radius, length, segs=16):
    d = axis_dir.normalized()
    ref = Vector((1, 0, 0)) if abs(d.x) < 0.9 else Vector((0, 1, 0))
    u = d.cross(ref).normalized()
    v = d.cross(u).normalized()
    h = length * 0.5
    c0 = center - d * h
    c1 = center + d * h
    ring0 = []
    ring1 = []
    for i in range(segs):
        a = (i / segs) * math.tau
        off = u * (radius * math.cos(a)) + v * (radius * math.sin(a))
        ring0.append(c0 + off)
        ring1.append(c1 + off)
    _add_loft_profiles(dst, [ring0, ring1], smooth_u=True, cap_ends=True)


def build_honda_nbox_channels(build_wheel_fn, custom=False):
    """Builds a clean, zero-clipping Honda N-Box (3.395 x 1.475 x 1.790 m, 2.520 m wheelbase).
    custom=False: Standard Honda N-Box.
    custom=True : Honda N-Box Custom (chrome twin-bar grille, fog lamps, front lip, rear spoiler)."""
    channels = {
        "body": [],
        "glass": [],
        "clearLens": [],
        "trimBlack": [],
        "undercarriage": [],
        "silver": [],
        "headlamp": [],
        "taillamp": [],
        "amber": [],
        "wheelTire": [],
        "wheelRim": [],
    }

    body = channels["body"]
    glass = channels["glass"]
    clear_lens = channels["clearLens"]
    trim = channels["trimBlack"]
    under = channels["undercarriage"]
    silver = channels["silver"]
    headlamp = channels["headlamp"]
    taillamp = channels["taillamp"]
    amber = channels["amber"]

    # Core N-Box dimensions
    half_w = 0.7375          # 1.475 m total width
    z_front_bumper = 1.6975  # 3.395 m total length
    z_rear_bumper = -1.6975
    z_fw = 1.260             # 2.520 m wheelbase
    z_rw = -1.260
    wheel_r = 0.285
    r_arch = 0.340           # 5.5 cm clearance around 0.285 m tire
    y_belt = 0.945           # beltline height
    y_sill = 0.200           # rocker sill bottom
    y_roof_edge = 1.755
    y_roof_crown = 1.790     # 1.790 m total height

    # ------------------------------------------------------------------
    # 1. Lower Body: Front Nose, Hood, Side Sills, Wheel Arches, Rear
    # ------------------------------------------------------------------
    # Front bumper & nose (z = 1.595 .. 1.6975, y = 0.21 .. 0.91)
    # Sculpted 4-station front nose loft for clean chamfered N-Box front
    def nose_ring(z, x_hw, y_bot, y_top, ch=0.06):
        return [
            Vector((-x_hw + ch, y_bot, z)),
            Vector((x_hw - ch, y_bot, z)),
            Vector((x_hw, y_bot + ch, z)),
            Vector((x_hw, y_top - ch, z)),
            Vector((x_hw - ch, y_top, z)),
            Vector((-x_hw + ch, y_top, z)),
            Vector((-x_hw, y_top - ch, z)),
            Vector((-x_hw, y_bot + ch, z)),
        ]

    _add_loft_profiles(body, [
        nose_ring(1.595, 0.725, 0.215, 0.925, 0.045),
        nose_ring(1.655, 0.700, 0.230, 0.895, 0.065),
        nose_ring(1.682, 0.655, 0.255, 0.845, 0.080),
    ], smooth_u=False, cap_ends=True)

    # Hood (sloped from cowl z=1.01, y=0.955 down to nose z=1.60, y=0.915)
    _add_loft_profiles(body, [
        [
            Vector((-0.715, 0.915, 1.598)),
            Vector((-0.660, 0.945, 1.598)),
            Vector((0.0, 0.955, 1.598)),
            Vector((0.660, 0.945, 1.598)),
            Vector((0.715, 0.915, 1.598)),
            Vector((0.715, 0.880, 1.598)),
            Vector((-0.715, 0.880, 1.598)),
        ],
        [
            Vector((-0.725, 0.945, 1.010)),
            Vector((-0.670, 0.970, 1.010)),
            Vector((0.0, 0.980, 1.010)),
            Vector((0.670, 0.970, 1.010)),
            Vector((0.725, 0.945, 1.010)),
            Vector((0.725, 0.900, 1.010)),
            Vector((-0.725, 0.900, 1.010)),
        ],
    ], smooth_u=False, cap_ends=True)

    # Side lower doors between front & rear wheel arches (z = -0.92 .. +0.92)
    # Gently sculpted lower sill & beltline tumblehome
    for sgn in (-1.0, 1.0):
        x_sill = sgn * 0.705
        x_mid = sgn * 0.7375
        x_belt = sgn * 0.722
        x_in = sgn * 0.680
        if sgn > 0:
            ring_fn = lambda zz: [
                Vector((x_in, y_sill, zz)),
                Vector((x_sill, y_sill, zz)),
                Vector((x_mid, 0.48, zz)),
                Vector((x_belt, y_belt, zz)),
                Vector((x_in, y_belt, zz)),
            ]
        else:
            ring_fn = lambda zz: [
                Vector((x_in, y_belt, zz)),
                Vector((x_belt, y_belt, zz)),
                Vector((x_mid, 0.48, zz)),
                Vector((x_sill, y_sill, zz)),
                Vector((x_in, y_sill, zz)),
            ]
        _add_loft_profiles(body, [ring_fn(-0.92), ring_fn(0.92)], smooth_u=False, cap_ends=True)

        # Front & rear wheel-arch fender panels (z_fw = +1.260, z_rw = -1.260)
        _add_wheel_arch_panel(
            body, x_outer=sgn * 0.728, x_inner=sgn * 0.675,
            z_center=z_fw, y_center=wheel_r, r_arch=r_arch,
            z_min=0.920, z_max=1.598, y_top=y_belt, segs=20, side_sign=sgn,
        )
        _add_wheel_arch_panel(
            body, x_outer=sgn * 0.728, x_inner=sgn * 0.675,
            z_center=z_rw, y_center=wheel_r, r_arch=r_arch,
            z_min=-1.598, z_max=-0.920, y_top=y_belt, segs=20, side_sign=sgn,
        )
        # Inner wheel-well domes
        _add_wheel_well_liner(under, sgn * 0.675, sgn * 0.480, z_fw, wheel_r, r_arch + 0.004, segs=20, side_sign=sgn)
        _add_wheel_well_liner(under, sgn * 0.675, sgn * 0.480, z_rw, wheel_r, r_arch + 0.004, segs=20, side_sign=sgn)

        # Rocker panel under arch corners (y = 0.20 .. 0.285)
        _add_box(body, sgn * 0.695, 0.242, 1.598 - 0.04, 0.06, 0.085, 0.08)
        _add_box(body, sgn * 0.695, 0.242, -1.598 + 0.04, 0.06, 0.085, 0.08)

    # Rear bumper & lower tailgate (z = -1.686 .. -1.595, clear of kei plate at -1.698)
    _add_loft_profiles(body, [
        nose_ring(-1.686, 0.680, 0.240, 0.915, 0.060),
        nose_ring(-1.650, 0.715, 0.225, 0.935, 0.050),
        nose_ring(-1.595, 0.728, 0.215, 0.945, 0.040),
    ], smooth_u=False, cap_ends=True)

    # ------------------------------------------------------------------
    # 2. Greenhouse Frame (Roof, A/B/C/D Pillars, Tailgate Frame)
    # ------------------------------------------------------------------
    # Roof panel (z = -1.58 .. +0.58, y = 1.725 .. 1.790)
    def roof_ring(z, x_edge, y_bot, y_edge, y_top):
        return [
            Vector((-x_edge + 0.03, y_bot, z)),
            Vector((x_edge - 0.03, y_bot, z)),
            Vector((x_edge, y_edge, z)),
            Vector((x_edge * 0.55, y_top - 0.008, z)),
            Vector((0.0, y_top, z)),
            Vector((-x_edge * 0.55, y_top - 0.008, z)),
            Vector((-x_edge, y_edge, z)),
        ]

    _add_loft_profiles(body, [
        roof_ring(-1.58, 0.640, 1.720, 1.745, 1.775),
        roof_ring(-1.35, 0.660, 1.728, 1.755, 1.788),
        roof_ring(0.40, 0.660, 1.728, 1.755, 1.790),
        roof_ring(0.60, 0.640, 1.720, 1.745, 1.772),
    ], smooth_u=False, cap_ends=True)

    # Side roof cant rails & A/D-pillars (painted body) + B/C-pillars (matte trimBlack)
    for sgn in (-1.0, 1.0):
        # A-pillar: cowl (z=1.01, y=0.945) -> roof front (z=0.58, y=1.745)
        _add_beam(body,
                  Vector((sgn * 0.695, 0.940, 1.015)),
                  Vector((sgn * 0.642, 1.742, 0.585)),
                  w=0.055, h=0.065)
        # D-pillar (upright N-Box rear corner): belt (z=-1.56, y=0.935) -> roof rear (z=-1.55, y=1.745)
        _add_beam(body,
                  Vector((sgn * 0.688, 0.935, -1.565)),
                  Vector((sgn * 0.635, 1.742, -1.545)),
                  w=0.095, h=0.090)
        # Upper side roof rail (A-top to D-top)
        _add_beam(body,
                  Vector((sgn * 0.642, 1.738, 0.585)),
                  Vector((sgn * 0.638, 1.738, -1.545)),
                  w=0.045, h=0.042)
        # B-pillar & C-pillar (matte black window dividers, 8 mm proud of glass)
        _add_beam(trim,
                  Vector((sgn * 0.682, 0.945, 0.060)),
                  Vector((sgn * 0.648, 1.730, 0.040)),
                  w=0.024, h=0.075)
        _add_beam(trim,
                  Vector((sgn * 0.682, 0.945, -0.940)),
                  Vector((sgn * 0.648, 1.730, -0.945)),
                  w=0.024, h=0.080)
        # Side beltline window weatherstrip (matte black)
        _add_beam(trim,
                  Vector((sgn * 0.696, 0.946, 0.960)),
                  Vector((sgn * 0.696, 0.946, -1.520)),
                  w=0.024, h=0.018)

    # ------------------------------------------------------------------
    # 3. Glass (Flush-inset inside pillars, zero clipping)
    # ------------------------------------------------------------------
    # Front windshield
    ws_tl = Vector((-0.625, 1.728, 0.580))
    ws_tr = Vector((0.625, 1.728, 0.580))
    ws_br = Vector((0.675, 0.955, 1.005))
    ws_bl = Vector((-0.675, 0.955, 1.005))
    _add_quad(glass, ws_bl, ws_br, ws_tr, ws_tl)

    # Rear tailgate glass
    rg_tl = Vector((-0.575, 1.690, -1.585))
    rg_tr = Vector((0.575, 1.690, -1.585))
    rg_br = Vector((0.605, 0.965, -1.615))
    rg_bl = Vector((-0.605, 0.965, -1.615))
    _add_quad(glass, rg_br, rg_bl, rg_tl, rg_tr)

    # Side greenhouse glass (inset 10 mm inside B/C pillars)
    for sgn in (-1.0, 1.0):
        sg_fb = Vector((sgn * 0.675, 0.950, 0.960))
        sg_ft = Vector((sgn * 0.635, 1.720, 0.575))
        sg_rt = Vector((sgn * 0.635, 1.720, -1.490))
        sg_rb = Vector((sgn * 0.675, 0.950, -1.500))
        if sgn > 0:
            _add_quad(glass, sg_fb, sg_rb, sg_rt, sg_ft)
        else:
            _add_quad(glass, sg_fb, sg_ft, sg_rt, sg_rb)

    # ------------------------------------------------------------------
    # 4. Front & Rear Details (N-Box Grille, Headlamps, Vertical Taillamps)
    # ------------------------------------------------------------------
    # Front upper grille (dark mesh + chrome bar; Custom adds twin-bar + lower aero lip + fogs)
    if custom:
        _add_box(trim, 0.0, 0.765, 1.676, 0.78, 0.145, 0.026)
        _add_box(silver, 0.0, 0.805, 1.688, 0.82, 0.028, 0.016)
        _add_box(silver, 0.0, 0.735, 1.688, 0.78, 0.024, 0.016)
        _add_box(trim, 0.0, 0.365, 1.678, 0.94, 0.140, 0.022)
        _add_box(body, 0.0, 0.225, 1.670, 1.32, 0.038, 0.065)  # lower aero lip
        # Rear roof spoiler (Custom)
        _add_box(body, 0.0, 1.755, -1.625, 1.24, 0.045, 0.120)
    else:
        _add_box(trim, 0.0, 0.775, 1.676, 0.74, 0.125, 0.026)
        _add_box(silver, 0.0, 0.790, 1.686, 0.76, 0.028, 0.016)
        _add_box(trim, 0.0, 0.370, 1.678, 0.86, 0.135, 0.022)

    # N-Box rectangular headlamps + amber turn + clear outer lens (clear of reflector)
    for sgn in (-1.0, 1.0):
        hx = sgn * 0.515
        _add_box(headlamp, hx, 0.775, 1.672, 0.22, 0.155, 0.032)
        _add_box(amber, hx + sgn * 0.085, 0.735, 1.678, 0.045, 0.055, 0.024)
        _add_box(clear_lens, hx, 0.775, 1.690, 0.23, 0.165, 0.010)
        if custom:
            fx = sgn * 0.545
            _add_box(trim, fx, 0.355, 1.678, 0.13, 0.085, 0.022)
            _add_box(headlamp, fx, 0.355, 1.684, 0.065, 0.055, 0.016)
            _add_box(clear_lens, fx, 0.355, 1.694, 0.072, 0.062, 0.008)

        # Side wing mirrors (mounted near A-pillar base)
        _add_box(trim, sgn * 0.735, 0.975, 0.835, 0.055, 0.032, 0.045)
        _add_box(body, sgn * 0.795, 1.005, 0.825, 0.115, 0.085, 0.068)

        # Door handles & sliding door rail
        _add_box(trim, sgn * 0.734, 0.855, 0.220, 0.016, 0.028, 0.125)
        _add_box(trim, sgn * 0.734, 0.855, -0.180, 0.016, 0.028, 0.125)
        _add_box(trim, sgn * 0.728, 0.905, -1.210, 0.008, 0.014, 0.560)

        # Signature N-Box vertical rear taillamps on D-pillars
        tx = sgn * 0.605
        _add_box(taillamp, tx, 0.920, -1.668, 0.095, 0.360, 0.032)
        _add_box(amber, tx, 0.795, -1.672, 0.085, 0.065, 0.026)
        _add_box(clear_lens, tx, 0.920, -1.688, 0.102, 0.370, 0.010)

    # Rear tailgate chrome garnish (kei plate is added by japanese-buildings.js at -1.698)
    _add_box(silver, 0.0, 0.835, -1.684, 0.62, 0.032, 0.016)
    # Front wipers & rear wiper
    _add_beam(trim, Vector((-0.05, 0.975, 0.990)), Vector((-0.45, 1.025, 0.960)), 0.018, 0.018)
    _add_beam(trim, Vector((0.35, 0.975, 0.990)), Vector((-0.05, 1.025, 0.960)), 0.018, 0.018)
    _add_beam(trim, Vector((0.0, 1.005, -1.630)), Vector((0.26, 1.060, -1.630)), 0.016, 0.016)

    # ------------------------------------------------------------------
    # 5. Walkable-safe RHD Cabin Interior (strictly inset, zero clipping)
    # ------------------------------------------------------------------
    # Dark interior floor & lower door cards
    _add_box(trim, 0.0, 0.270, -0.180, 1.18, 0.04, 2.25)
    # Dashboard
    _add_box(trim, 0.0, 0.760, 0.740, 1.20, 0.28, 0.34)
    # RHD Steering wheel (x = +0.32 m in Three.js? Note: +X is left or right depending on facing;
    # Suzuki Alto in build_kei_vehicles has RHD on +X or -X; we place at x = -0.32 (driver side looking +Z))
    sw_center = Vector((-0.32, 0.90, 0.50))
    sw_axis = Vector((0.0, 0.45, -0.89))
    _add_cylinder_y_or_axis(trim, sw_center + sw_axis * 0.10, sw_axis, 0.022, 0.22, segs=10)
    # Steering wheel rim (14 segments)
    sw_segs = 14
    sw_r = 0.155
    u = Vector((1, 0, 0))
    v = sw_axis.normalized().cross(u).normalized()
    for i in range(sw_segs):
        a0 = (i / sw_segs) * math.tau
        a1 = ((i + 1) / sw_segs) * math.tau
        p0 = sw_center + u * (sw_r * math.cos(a0)) + v * (sw_r * math.sin(a0))
        p1 = sw_center + u * (sw_r * math.cos(a1)) + v * (sw_r * math.sin(a1))
        _add_beam(trim, p0, p1, 0.024, 0.024)

    # Two front seats + rear bench seat
    for sx in (-0.31, 0.31):
        _add_box(trim, sx, 0.46, 0.15, 0.44, 0.12, 0.46)   # cushion
        _add_box(trim, sx, 0.78, -0.05, 0.42, 0.56, 0.11)  # backrest
        _add_box(trim, sx, 1.13, -0.05, 0.20, 0.16, 0.09)  # headrest
    _add_box(trim, 0.0, 0.47, -0.82, 1.12, 0.13, 0.48)     # rear cushion
    _add_box(trim, 0.0, 0.79, -1.04, 1.10, 0.56, 0.11)     # rear backrest
    for rx in (-0.32, 0.32):
        _add_box(trim, rx, 1.14, -1.04, 0.20, 0.15, 0.09)  # rear headrests

    # ------------------------------------------------------------------
    # 6. Undercarriage & 4 Round 14-inch Kei Wheels
    # ------------------------------------------------------------------
    _add_box(under, 0.0, 0.205, 0.0, 1.18, 0.07, 2.75)
    _add_cylinder_y_or_axis(silver, Vector((-0.42, 0.19, -1.66)), Vector((0, 0, 1)), 0.024, 0.12, segs=10)

    track_x = 0.640
    w_pos = [
        (-track_x, wheel_r, z_fw),
        (track_x, wheel_r, z_fw),
        (-track_x, wheel_r, z_rw),
        (track_x, wheel_r, z_rw),
    ]
    tires, rims = build_wheel_fn(w_pos, radius=wheel_r, width=0.165, spoke_count=7)
    channels["wheelTire"].extend(tires)
    channels["wheelRim"].extend(rims)

    return channels
