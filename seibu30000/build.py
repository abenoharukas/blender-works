"""Seibu 30102. X across, +Y down the train, Z above rail, metres."""

import sys
import bmesh
import bpy as b
from pathlib import Path
from math import sin, cos, pi, sqrt
from mathutils import Vector

out = Path(__file__).resolve().parent / "out"
out.mkdir(exist_ok=True)
render_out = Path("/tmp/blender-works/seibu30000")
render_out.mkdir(parents=True, exist_ok=True)
b.ops.wm.read_factory_settings(use_empty=True)
scene = b.context.scene
scene.unit_settings.system = "METRIC"
root = scene.collection
PITCH, LENGTH, WIDTH, FLOOR, ROOF = 20.0, 19.5, 2.93, 1.135, 3.62
CAB_TOP = ROOF + 0.12  # Estimated from refs/front-side.png, 12 px rise over a 278 px body width.
GAUGE, CENTRES, AXLES = 1.067, 13.8, 2.1
START, END = (PITCH - LENGTH) / 2, (PITCH + LENGTH) / 2
scene["reference"] = "https://ja.wikipedia.org/wiki/西武30000系電車"
scene["scope"] = (
    "Exterior study. Cab curves, doors, interior, running gear and roof details estimated from photos."
)


def material(name, rgb, metal=0, rough=0.32, glow=0, transparency=0):
    m = b.data.materials.new(name)
    m.use_nodes = True
    m.diffuse_color = (*rgb, 1)
    n = m.node_tree
    p = n.nodes.get("Principled BSDF")
    for key, val in [
        ("Base Color", (*rgb, 1)),
        ("Metallic", metal),
        ("Roughness", rough),
        ("Emission Color", (*rgb, 1)),
        ("Emission Strength", glow),
    ]:
        p.inputs[key].default_value = val
    if transparency:
        mix = n.nodes.new("ShaderNodeMixShader")
        mix.inputs[0].default_value = transparency
        n.links.new(p.outputs[0], mix.inputs[1])
        n.links.new(n.nodes.new("ShaderNodeBsdfTransparent").outputs[0], mix.inputs[2])
        n.links.new(mix.outputs[0], n.nodes.get("Material Output").inputs[0])
    return m


white = material("Pearl enamel", (0.89, 0.92, 0.98), 0.16, 0.21)
alloy = material("Satin aluminium", (0.59, 0.626, 0.67), 0.64, 0.32)
door = material("Door enamel", (0.75, 0.785, 0.83), 0.32)
iron = material("Cast steel", (0.095, 0.112, 0.14), 0.62)
steel = material("Machined rims", (0.38, 0.425, 0.48), 0.78, 0.24)
black = material("Rubber", (0.009, 0.012, 0.017), 0.05, 0.44)
ebony = material("Gloss surround", (0.006, 0.01, 0.016), 0.29, 0.16)
glass = material("Solar glazing", (0.012, 0.058, 0.072), 0.3, 0.09, 0, 0.49)
smoke = material("Cab shade", (0.004, 0.016, 0.023), 0.28, 0.13)
red = material("Express", (0.88, 0.025, 0.006), 0, 0.33, 0.65)
led = material("Matrix white", (0.9, 0.97, 1), 0, 0.3, 1.8)
lamp = material("Headlight", (1, 0.78, 0.38), 0, 0.24, 6)
yellow = material("Door warning", (1, 0.52, 0.01))
seat = material("Moquette", (0.023, 0.19, 0.32))
blue = material("Seibu cyan", (0.005, 0.36, 0.74), 0.16)
green = material("Seibu green", (0.01, 0.68, 0.35))
stripe = material("Smile spectrum", (0.01, 0.42, 0.78), 0.06, 0.38)
n = stripe.node_tree
n.nodes.get("Principled BSDF").inputs["Specular IOR Level"].default_value = 0.12
r = n.nodes.new("ShaderNodeValToRGB")
coord = n.nodes.new("ShaderNodeTexCoord")
sep = n.nodes.new("ShaderNodeSeparateXYZ")
n.links.new(coord.outputs["Generated"], sep.inputs[0])
n.links.new(sep.outputs[0], r.inputs[0])
r.color_ramp.elements.remove(r.color_ramp.elements[1])
for i, (pos, rgb) in enumerate(
    [
        (0, (0.001, 0.053, 0.62)),
        (0.25, (0.002, 0.32, 0.79)),
        (0.5, (0.012, 0.68, 0.091)),
        (0.75, (0.002, 0.32, 0.79)),
        (1, (0.001, 0.053, 0.62)),
    ]
):
    (r.color_ramp.elements.new(pos) if i else r.color_ramp.elements[0]).color = (*rgb, 1)
n.links.new(r.outputs[0], n.nodes.get("Principled BSDF").inputs["Base Color"])


def obj(name, data, loc=(0, 0, 0)):
    o = b.data.objects.new(name, data)
    group.objects.link(o)
    o.location = loc
    return o


def mesh(name, v, f, m, smooth=False):
    d = b.data.meshes.new(name)
    d.from_pydata(v, [], f)
    d.materials.append(m)
    d.update()
    if smooth:
        for p in d.polygons:
            p.use_smooth = True
    return obj(name, d)


def grid(name, rows, m, cut=False):
    w = len(rows[0])
    return mesh(
        name,
        sum(rows, []),
        [
            (j, j + 1, j + w + 1, j + w)
            for i in range(len(rows) - 1)
            for j in range(i * w, i * w + w - 1)
            if not (
                cut
                and Z(654) <= rows[i][j % w][2] < Z(291)
                and abs((rows[i][j % w][0] + rows[i][j % w + 1][0]) / 2)
                < (1.05 if rows[i][0][2] < Z(415) else 0.71)
            )
        ],
        m,
        True,
    )


cache = {}


def part(name, pos, size, m, radius=0, sides=0):
    key = (size, m, radius, sides)
    if key not in cache:
        d = b.data.meshes.new(name)
        bm = bmesh.new()
        if sides:
            bmesh.ops.create_cone(
                bm, cap_ends=True, segments=sides, radius1=size[0], radius2=size[0], depth=size[2]
            )
        else:
            bmesh.ops.create_cube(bm, size=1)
            bmesh.ops.scale(bm, vec=size, verts=list(bm.verts))
        if radius:
            bmesh.ops.bevel(
                bm, geom=list(bm.edges), offset=min(radius, min(size) * 0.46), segments=3, affect="EDGES"
            )
        for f in bm.faces:
            f.smooth = f.calc_area() < 0.00001 or (sides and abs(f.normal.z) < 0.1)
        bm.to_mesh(d)
        bm.free()
        d.materials.append(m)
        cache[key] = d
    return obj(name, cache[key], pos)


def rod(a, c, r, m, name="Tube", sides=16):
    v = Vector(c) - Vector(a)
    o = part(name, Vector(a) + v / 2, (r, r, v.length), m, 0, sides)
    o.rotation_euler = v.to_track_quat("Z", "Y").to_euler()
    return o


font = next(Path("/System/Library/Fonts").glob("* W6.ttc"), None)
jp = b.data.fonts.load(str(font)) if font else None


def label(txt, pos, w, h, m, side=0):
    d = b.data.curves.new(txt, "FONT")
    d.body = txt
    d.align_x = d.align_y = "CENTER"
    if jp:
        d.font = jp
    o = obj(txt, d, pos)
    d.materials.append(m)
    b.context.view_layer.update()
    bounds = o.bound_box
    dx = max(p[0] for p in bounds) - min(p[0] for p in bounds)
    dz = max(p[1] for p in bounds) - min(p[1] for p in bounds)
    o.scale = (w / max(0.01, dx), h / max(0.01, dz), 1)
    o.rotation_euler = (pi / 2, 0, side * pi / 2)
    return o


def profile(z, points):
    for (a, x), (c, y) in zip(points, points[1:]):
        if z <= c:
            return x + (y - x) * max(0, (z - a) / (c - a))
    return points[-1][1]


def span(z):
    return profile(
        z,
        [
            (0.9, 1.355),
            (1.19, 1.398),
            (1.84, 1.461),
            (1.96, WIDTH / 2),
            (3.26, WIDTH / 2),
            (3.36, 1.453),
            (3.44, 1.41),
            (3.50, 1.326),
            (3.545, 1.19),
            (3.59, 0.8),
            (3.615, 0.39),
            (ROOF, 0.001),
        ],
    )


def wall(s, y0, y1, lo, hi, m=alloy, depth=0, name="Bodyside"):
    zs = (
        [lo]
        + [z for z in (0.99, 1.19, 1.84, 1.96, 3.26, 3.36, 3.44, 3.50, 3.545, 3.59, 3.615) if lo < z < hi]
        + [hi]
    )
    return grid(name, [[(s * (span(z) + depth), y, z) for y in (y0, y1)] for z in zs], m)


def rounded(y, z, w, h, r):
    return [
        (y + i * (w / 2 - r) + r * cos(t), z + j * (h / 2 - r) + r * sin(t))
        for k, (i, j) in enumerate([(1, 1), (-1, 1), (-1, -1), (1, -1)])
        for t in [(k + l / 8) * pi / 2 for l in range(9)]
    ]


def window(s, y, z, w, h, rad):
    loops = []
    for inset, depth in [(0, 0.002), (0.012, 0.009), (0.031, 0.003), (0.036, -0.014)]:
        pts = rounded(y, z, w - 2 * inset, h - 2 * inset, rad - inset)
        loops.append([(s * (span(v) + depth), u, v) for u, v in pts + [pts[0]]])
    grid("Window gasket", loops, black)
    mesh("Tinted pane", loops[-1][:-1], [tuple(range(36))], glass)
    for k in range(4):
        pts = loops[0][k * 9 : k * 9 + 9] + [
            (s * span(z), y + (1 if k in (0, 3) else -1) * w / 2, z + (1 if k < 2 else -1) * h / 2)
        ]
        mesh("Radius", pts, [tuple(range(10))], alloy)


def side(s, cab):
    start = 0.86 if cab else START
    wall(s, start, END, 0.91, 1.135)
    wall(s, start, END, 3.01, ROOF)
    bays = [(2.95 + 4.7 * i, 1.34, "Door") for i in range(4)]
    bays.extend((5.3 + 4.7 * i, 1.76, "Saloon") for i in range(3))
    bays.extend([(1.31, 0.75, "Crew") if cab else (0.87, 0.68, "End"), (19.13, 0.68, "End")])
    for y, w, kind in sorted(bays):
        a, c = y - w / 2, y + w / 2
        wall(s, start, a, FLOOR, 3.01)
        start = c
        if kind in ("Door", "Crew"):
            crew = kind == "Crew"
            for i in [0] if crew else [-1, 1]:
                u = y + i * w / 4
                width = w if crew else w / 2
                pane = 0.4 if crew else 0.445
                for lo, hi in [(FLOOR, 2.03), (2.87, 3.01)]:
                    wall(s, u - width / 2, u + width / 2, lo, hi, door, -0.013)
                for j in [-1, 1]:
                    wall(s, u + j * pane / 2, u + j * width / 2, 2.03, 2.87, door, -0.013)
                window(s, u, 2.45, pane, 0.84, 0.055 if crew else 0.10)
                if i:
                    wall(s, y + i * 0.027, y + i * 0.052, FLOOR, 3.01, yellow, 0.001)
            for u in [a, c] + ([] if crew else [y]):
                wall(s, u - 0.013, u + 0.013, FLOOR, 3.01, black, 0.002)
            for z in [FLOOR, 3.01]:
                wall(s, a, c, z - 0.011, z + 0.011, iron, 0.003)
            if crew:
                part("Latch", (s * 1.462, y + 0.17, 1.76), (0.049, 0.17, 0.028), steel, 0.009)
            else:
                rod((s * 1.465, y + 0.83, 3.129), (s * 1.4875, y + 0.83, 3.129), 0.034, iron)
                part("Sill", (s * 1.397, y, 1.117), (0.086, 1.36, 0.039), steel, 0.006)
        else:
            wall(s, a, c, FLOOR, 1.97)
            window(s, y, 2.49, w, 1.04, 0.092)
            if kind == "Saloon":
                part("Meeting stile", (s * 1.459, y, 2.49), (0.017, 0.042, 1.015), iron)
                for j in range(8):
                    z = 1.19 + j * 0.094
                    o = wall(s, a, c, z, z + 0.079, stripe, 0.004, "Eight ribbons")
                    # Map the spectrum across the window bay.
                    for v in o.data.vertices:
                        v.co.x, v.co.y = v.co.y, -v.co.x
                    o.rotation_euler.z = pi / 2
            part("Bench", (s * 0.994, y, 1.56), (0.49, w, 0.13), seat, 0.05)
            part("Seat back", (s * 1.228, y, 1.8), (0.122, w, 0.52), seat, 0.045)
            for j in [-1, 1]:
                rod((s * 0.74, y + j * w * 0.48, 1.19), (s * 0.74, y + j * w * 0.48, 3.18), 0.018, steel)
    wall(s, start, END, FLOOR, 3.01)
    part("Side display", (s * 1.467, 10, 3.172), (0.01, 0.98, 0.213), ebony)
    label("急行  西武新宿", (s * 1.476, 10, 3.17), 0.81, 0.118, led, s)
    if cab:
        for j in (-1, 1):
            for i in range(24):

                def logo(t):
                    return (s * 1.471, 1.976 + 0.048 * j + 0.091 * cos(t), 2.81 + 0.108 * sin(t))

                rod(logo(i * pi / 12), logo((i + 1) * pi / 12), 0.018, blue)
            rod((s * 1.47, 1.976, 2.952), (s * 1.47, 1.976 + j * 0.092, 2.987), 0.017, green)
        label("西武鉄道", (s * 1.475, 1.976, 2.612), 0.31, 0.061, blue, s)


# Front elevations use the supplied 1058 x 1328 drawing as a station grid.
def Z(p):
    # Register the illustration to the side sill and the crown in refs/30102.png.
    return 0.91 + (971 - p) * ((3.66 - 0.91) / (971 - 170) if p <= 971 else 0.74 / 197)


def front(x, z, d=0):
    y = 0.25 + 0.016 * (z - 1.28) ** 2 + 0.055 * x * x + 2.8 * max(0, z - (CAB_TOP - 0.20)) ** 2
    return (x, y - d, z)


def patch(name, rows, m, d):
    grid(
        name,
        [[front(x * w / 40, z, d) for x in range(-40, 41)] for z, w in rows],
        m,
        name == "Black ceramic band",
    )


def face():
    # Maintain the full shoulder width up to the rounded upper corners.
    levels = [
        (Z(971), span(0.91)),
        (1.15, 1.41),
        (1.38, 1.447),
        (1.63, 1.46),
        (Z(654), 1.465),
        (Z(415), 1.463),
        (3.02, 1.46),
        (3.18, 1.446),
        (Z(291), 1.43),
        (3.28, 1.426),
        (3.36, 1.410),
        (3.43, 1.387),
        (3.49, 1.353),
        (3.54, 1.307),
        (3.59, 1.239),
        (3.63, 1.148),
        (3.67, 1.012),
        (3.705, 0.806),
        (3.727, 0.534),
        (3.737, 0.271),
        (CAB_TOP, 0.001),
    ]
    brow = [(Z(p), w * 0.00325) for p, w in [(971, 230), (954, 220), (941, 195), (934, 154), (930, 0)]]
    levels += [(z, profile(z, levels)) for z, _ in brow[1:]]
    # Sample both profiles at every change of slope to close the shoulder seam.
    levels += [
        (z, profile(z, levels))
        for z in (0.91, 1.19, 1.84, 3.26, 3.36, 3.44, 3.50, 3.545, 3.59, 3.615, ROOF)
        if z not in dict(levels)
    ]
    levels.sort()
    rows = []
    for z, w in levels:
        u = min(0.17, w * 0.35)
        opening = profile(z, brow)
        line = [front(opening + (w - u - opening) * i / 32, z) for i in range(33)]
        for i in range(1, 13):
            t = i * pi / 24
            x = w - u + u * sin(t)
            line.append((x, front(x, z)[1] + 0.156 * (1 - cos(t)), z))
        line.append((w, 0.86, z))
        rows.append(line)
    for sign in (-1, 1):
        grid("Porcelain nose", [[(sign * x, y, z) for x, y, z in row] for row in rows], white, True)
        grid("Coupler reveal", [[front(sign * x, z), (sign * x, 0.86, z)] for z, x in brow], iron)
    for s in (-1, 1):
        grid(
            "Cap return",
            [[(s * w, 0.86, z), (s * span(min(z, ROOF)), 0.86, min(z, ROOF))] for z, w in levels],
            white,
        )
    mesh(
        "Roof closure",
        [(-0.001, 0.86, CAB_TOP), (0.001, 0.86, CAB_TOP), (0.001, 0.86, ROOF), (-0.001, 0.86, ROOF)],
        [(0, 1, 2, 3)],
        white,
    )

    def mask(name, pts, m, d):
        patch(name, [(Z(p), w * 0.00325) for p, w in pts], m, d)

    mask(
        "Smile",
        [(897, 0.1), (894, 50), (884, 102), (865, 158), (840, 205), (805, 251), (770, 287), (746, 309)],
        stripe,
        0.009,
    )
    outline = [
        (746, 309),
        (724, 325),
        (690, 346),
        (654, 362),
        (638, 369),
        (610, 376),
        (556, 383),
        (490, 384),
        (436, 381),
        (415, 380),
        (380, 372),
        (345, 356),
        (315, 331),
        (291, 296),
        (269, 244),
        (254, 193),
        (242, 124),
        (236, 61),
        (235, 0.1),
    ]
    mask("Black ceramic band", outline, ebony, 0.012)
    mask(
        "Sun visor",
        [
            (415, 350),
            (381, 343),
            (350, 328),
            (326, 304),
            (308, 275),
            (289, 224),
            (275, 162),
            (266, 92),
            (263, 0.1),
        ],
        material("Visor glass", (0.002, 0.01, 0.017), 0.21, 0.11, 0, 0.66),
        0.021,
    )
    mask(
        "Windscreen", [(654, 332), (618, 345), (575, 351), (510, 353), (465, 352), (415, 350)], glass, 0.021
    )
    # Reflected sky and the dash under the windscreen.
    mask("Dashboard", [(653, 332), (602, 323), (588, 312), (581, 289)], smoke, 0.018)
    for p, w in [(658, 330), (727, 308)]:
        for i in range(-12, 12):
            rod(
                front(i * w * 0.00325 / 12, Z(p), 0.024),
                front((i + 1) * w * 0.00325 / 12, Z(p), 0.024),
                0.007,
                iron,
            )
    for i in range(10):
        rod(front(0, Z(415 + i * 24), 0.026), front(0, Z(439 + i * 24), 0.026), 0.005, black)
    for x in [-0.007, 0.57]:

        def blade(u, p):
            return front(x + u, Z(p), 0.055)

        rod(blade(0, 704), blade(-0.25, 639), 0.019, black)
        rod(blade(-0.25, 639), blade(-0.428, 626), 0.017, black)
        rod(blade(-0.63, 613), blade(-0.226, 643), 0.012, black)
        rod(blade(0, 704), front(x, Z(704)), 0.042, iron)

    # Destination board tilted with the windscreen.
    def board(o, z):
        o.rotation_euler.x -= 0.06
        o.location.y += 0.06 * (z - Z(346))

    y = front(0, Z(346), -0.118)[1]
    for w, h, x, d, m in [
        (1.71, 0.56, 0, 0, black),
        (1.337, 0.284, 0, 0.017, smoke),
        (0.461, 0.226, -0.416, 0.03, red),
    ]:
        board(part("Destination", (x, y - d, Z(346)), (w, 0.028, h), m, 0.011), Z(346))
    for t, x, p, w, h in [
        ("急 行", -0.416, 345, 0.366, 0.155),
        ("西 武 新 宿", 0.226, 337, 0.709, 0.142),
        ("SEIBU-SHINJUKU", 0.226, 373, 0.64, 0.047),
    ]:
        board(label(t, (x, y - 0.049, Z(p)), w, h, led), Z(p))
    label("SEIBU", front(-0.615, Z(697), 0.039), 0.377, 0.079, white)
    for s in [-1, 1]:
        for i in range(24):

            def loop(t):
                return front(-0.889 + s * 0.023 + 0.037 * cos(t), Z(697) + 0.047 * sin(t), 0.041)

            rod(loop(i * pi / 12), loop((i + 1) * pi / 12), 0.008, white)
        rod(front(-0.889, Z(679), 0.041), front(-0.889 + s * 0.041, Z(668), 0.041), 0.008, white)
        x = s * 1.018
        for r, d, m in [
            (0.139, 0.023, black),
            (0.119, 0.028, steel),
            (0.104, 0.033, ebony),
            (0.088, 0.038, lamp),
        ]:
            rod(front(x, Z(879), -0.01), front(x, Z(879), d), r, m, "Projector", 64)
        for d, r, m in [(0.025, 0.039, black), (0.029, 0.021, iron)]:
            for j in range(10):
                x = s * (1.181 + 0.064 * j / 9)
                z = Z(826 - 47 * j / 9)
                rod(front(x, z, d - 0.029), front(x, z, d), r, m)
    # Split skirt around a recessed automatic coupler.
    for s in (-1, 1):
        skirt = []
        for p, inner, outer in [
            (971, 230, span(0.91) / 0.00325),
            (1015, 226, 396),
            (1056, 207, 368),
            (1090, 165, 352),
            (1108, 106, 338),
            (1116, 0, 326),
            (1130, 0, 289),
            (1150, 0, 198),
            (1166, 0, 85),
            (1168, 0, 0.1),
        ]:
            z = Z(p)
            line = []
            # Use the same samples on both sides of the horizontal joint.
            drop = (0.91 - z) / 0.74
            for x0, y0, _ in rows[0][:-1]:
                t = (x0 - brow[0][1]) / (span(0.91) - brow[0][1])
                x = (inner + (outer - inner) * t) * 0.00325
                y = front(x, z)[1] + 0.37 * (0.91 - z) ** 1.6 + (y0 - front(x0, 0.91)[1]) * (1 - drop)
                line.append((s * x, y, z - 0.019))
            back = 0.86 - 0.289 * drop**1.65
            skirt.append(line + [(s * outer * 0.00325, back, z - 0.019)])
        grid("Pilot", skirt, white)
        grid("Opening lip", [[row[0], (row[0][0], row[-1][1], row[0][2])] for row in skirt[:6]], iron)
        part("Buffer support", (s * 0.465, 0.606, 0.688), (0.156, 0.4, 0.265), steel, 0.023)
        rod((s * 0.465, 0.39, 0.69), (s * 0.465, 0.42, 0.69), 0.051, iron)
        # Bridge the profile of the pilot to the lower edge of the nose.
        grid(
            "Pilot joint",
            [
                [(s * x, y, z) for x, y, z in rows[0]],
                skirt[0],
            ],
            black,
        )
    part("Pilot shadow", (0, 0.87, 0.67), (1.61, 0.12, 0.66), black, 0.055)
    part("Draft gear", (0, 0.46, 0.742), (0.286, 0.69, 0.239), iron, 0.035)
    part("Coupler", (0, 0.089, 0.742), (0.324, 0.178, 0.286), steel, 0.021)
    part("Socket", (0, -0.003, 0.742), (0.248, 0.012, 0.176), black, 0.006)
    part("Knuckle", (-0.057, -0.018, 0.742), (0.121, 0.045, 0.144), steel, 0.015)
    for z in (0.63, 0.75, 0.857):
        rod((-0.06, -0.045, z), (-0.06, 0.016, z), 0.017, black)
    part("Air manifold", (0, 0.296, 0.538), (1.09, 0.18, 0.071), iron, 0.023)
    for s in (-1, 1):
        for y in (1.192, 1.428):
            part("Cab ladder", (s * 1.30, y, 0.678), (0.039, 0.031, 0.46), steel, 0.008)
        for z in (0.47, 0.684):
            part("Footstep", (s * 1.30, 1.31, z), (0.12, 0.265, 0.032), steel, 0.007)
    part("Radio base", (0, 1.32, 3.648), (0.36, 0.54, 0.096), iron, 0.03)
    part("Radio antenna", (0, 1.32, 3.793), (0.171, 0.33, 0.248), steel, 0.044)


def bogie():
    part("Bolster", (0, 0, 0.577), (1.94, 0.61, 0.3), iron, 0.05)
    for y in [-AXLES / 2, AXLES / 2]:
        rod((-1.05, y, 0.43), (1.05, y, 0.43), 0.105, iron)
        for s in [-1, 1]:
            for x, r, d, m in [
                (0.49, 0.449, 0.024, iron),
                (0.562, 0.43, 0.122, steel),
                (0.63, 0.369, 0.047, iron),
                (0.656, 0.275, 0.04, black),
                (0.71, 0.174, 0.116, steel),
                (0.974, 0.142, 0.19, iron),
                (1.08, 0.092, 0.046, steel),
            ]:
                rod((s * (x - d / 2), y, 0.43), (s * (x + d / 2), y, 0.43), r, m, "Wheelset", 48)
            part("Axle box", (s * 0.956, y, 0.45), (0.188, 0.325, 0.29), iron, 0.046)
            for i in range(4):
                t = i * pi / 2
                rod(
                    (s * 1.1, y + 0.066 * cos(t), 0.43 + 0.066 * sin(t)),
                    (s * 1.12, y + 0.066 * cos(t), 0.43 + 0.066 * sin(t)),
                    0.013,
                    iron,
                )
            rod((s * 0.93, y, 0.52), (s * 0.93, y * 0.4, 0.674), 0.076, iron)
            for j in range(5):
                z = 0.48 + j * 0.056
                rod((s * 0.922, y * 0.705, z), (s * 0.922, y * 0.705, z + 0.045), 0.115, black)
    for s in (-1, 1):
        part("Side frame", (s * 0.91, 0, 0.72), (0.22, 2.69, 0.166), iron, 0.04)
        for z in [0.79, 0.86, 0.93]:
            rod((s * 0.92, 0, z), (s * 0.92, 0, z + 0.065), 0.235, black)
        rod((s * 1.065, -0.59, 0.64), (s * 1.065, 0.49, 0.64), 0.05, steel)


def instance(name, col, y=0, flip=False):
    o = obj(name, None, (0, y, 0))
    o.instance_type = "COLLECTION"
    o.instance_collection = col
    o.empty_display_size = 0.32
    if flip:
        o.rotation_euler.z = pi
    return o


def car(cab):
    for s in (-1, 1):
        side(s, cab)
    if cab:
        face()
    for y in [END] if cab else [START, END]:
        sign = 1 if y == END else -1
        part("End bulkhead", (0, y - sign * 0.04, 2.215), (2.767, 0.08, 2.448), alloy, 0.024)
        for i in range(6):
            part(
                "Bellows",
                (0, y + sign * (0.022 + i * 0.041), 2.153),
                (1.27 - 0.072 * (i % 2), 0.042, 2.24),
                black,
                0.016,
            )
        part("Intercar link", (0, y + sign * 0.125, 0.754), (0.28, 0.25, 0.216), iron, 0.03)
    deck_start = 0.86 if cab else 0.26
    part("Deck", (0, (deck_start + 19.74) / 2, 1.022), (2.706, 19.74 - deck_start, 0.226), iron, 0.031)
    part("Ceiling", (0, (deck_start + 19.74) / 2, 3.313), (2.78, 19.74 - deck_start, 0.144), door, 0.058)
    for y in [10 - CENTRES / 2, 10 + CENTRES / 2]:
        instance("Truck", truck, y)
    for s in [-1, 1]:
        for i, w in enumerate([1.34, 1.81, 1.4, 1.7, 1.53, 1.42]):
            y = 5.56 + i * 1.765
            part("Equipment case", (s * 0.764, y, 0.621), (0.825, w, 0.57), iron, 0.029)
            part(
                "Access plate",
                (s * 1.185, y, 0.617),
                (0.03, w - 0.075, 0.494),
                steel if i % 3 == 1 else iron,
                0.009,
            )
            for j in range(10):
                part("Vent", (s * 1.204, y, 0.47 + j * 0.03), (0.015, w * 0.61, 0.013), black)
        rod((s * 1.24, 4.79, 0.882), (s * 1.24, 15.24, 0.882), 0.024, steel)
        # Keep the longitudinal conduit behind the white nose cap.
        rail_start = 0.86 if cab else 0.575
        part(
            "Roof conduit",
            (s * 0.861, (rail_start + 19.425) / 2, 3.609),
            (0.13, 19.425 - rail_start, 0.082),
            steel,
            0.02,
        )
    part("HVAC base", (0, 10, 3.698), (1.857, 5.29, 0.2), iron, 0.075)
    part("HVAC housing", (0, 10, 3.906), (1.728, 5.039, 0.308), alloy, 0.083)
    for s in [-1, 1]:
        for i in range(56):
            part("Intake", (s * 0.86, 7.79 + i * 0.08, 3.9), (0.024, 0.045, 0.144), iron, 0.008)
        for y in [9.37, 10.63]:
            x = s * 0.401
            rod((x, y, 4.041), (x, y, 4.061), 0.356, black, "Fan", 48)
            for i in range(-7, 8):
                part(
                    "Fan grille",
                    (x + i * 0.045, y, 4.064),
                    (0.012, 2 * sqrt(0.35**2 - (i * 0.045) ** 2), 0.008),
                    steel,
                )
    if cab:
        for s in (-1, 1):
            part("Cab lining", (s * 1.267, 1.365, 1.684), (0.105, 1.331, 0.847), iron)
            part("Cab pillar", (s * 1.24, 0.703, 2.457), (0.163, 0.174, 1.51), black, 0.06)
            part("Console", (s * 0.593, 0.931, 1.976), (0.919, 0.47, 0.253), black, 0.063)
            part("Seat", (s * 0.689, 1.742, 1.906), (0.481, 0.173, 0.725), seat, 0.058)
            rod((s * 0.454, 1.956, 1.181), (s * 0.454, 1.956, 3.025), 0.014, steel)
        part("Desk", (0, 1.03, 1.744), (2.29, 0.437, 0.54), iron, 0.077)
        part("Cab partition", (0, 2.068, 2.197), (2.70, 0.058, 2.19), iron)
        part("Cab door", (0, 2.028, 2.114), (0.81, 0.03, 1.983), steel)
        part("Door light", (0, 2, 2.44), (0.628, 0.026, 0.94), smoke, 0.008)


def pantograph():
    for s in [-1, 1]:
        for y in [-0.69, 0.69]:
            for i in range(4):
                z = 3.583 + i * 0.046
                rod((s * 0.546, y, z), (s * 0.546, y, z + 0.039), 0.078, door)
        part("Base", (s * 0.546, 0, 3.782), (0.096, 1.58, 0.086), iron)
        rod((s * 0.546, 0.65, 3.79), (0, -0.79, 3.975), 0.043, iron)
        rod((0, -0.79, 3.975), (s * 0.418, 0.36, 4.095), 0.029, iron)
        y = 0.36 + s * 0.103
        part("Contact strip", (0, y, 4.147), (1.39, 0.06, 0.05), iron, 0.014)
        for j in [-1, 1]:
            rod((j * 0.675, y, 4.144), (j * 0.946, y, 4.037), 0.02, iron)
    rod((-0.6, 0.65, 3.79), (0.6, 0.65, 3.79), 0.045, iron)
    part("Head", (0, 0.36, 4.099), (1.107, 0.319, 0.056), steel, 0.015)


def collection(name):
    c = b.data.collections.new(name)
    root.children.link(c)
    return c


truck = group = collection("Bogie • 2100")
bogie()
collector = group = collection("PS • folded")
pantograph()
lead = group = collection("Tc • cab")
car(True)
middle = group = collection("M • intermediate")
car(False)
scene.name = "01 • Seibu 30102F"
for index, c in enumerate((lead, middle, truck, collector), 2):
    library = b.data.scenes.new(f"{index:02d} • {c.name}")
    library.collection.children.link(c)
    library.unit_settings.system = "METRIC"
    library.world = scene.world
    root.children.unlink(c)
group = collection("30102F • 10 cars")
for i in range(10):
    num = str(30002 + 100 * ((i + 1) % 10))
    cab = i in (0, 9)
    unit = instance(num, lead if cab else middle, (i + (i == 9)) * PITCH, i == 9)
    if i in (1, 4, 7):
        instance("Collector " + num, collector, 3.25).parent = unit
    if cab:
        label(num, front(0.87, Z(694), 0.053), 0.326, 0.087, white).parent = unit
    for s in [-1, 1]:
        label(num, (s * 1.473, 16.004, 2.14), 0.323, 0.084, iron, s).parent = unit

group = collection("Studio • rail datum")
ground = material("Basalt", (0.142, 0.166, 0.199), 0, 0.83)
part("Floor", (0, 80, -0.384), (900, 900, 0.19), ground)
for s in (-1, 1):
    x = s * (GAUGE + 0.065) / 2
    for z, w, h in [(-0.022, 0.065, 0.044), (-0.086, 0.021, 0.09), (-0.145, 0.142, 0.028)]:
        part("Rail", (x, 100, z), (w, 242, h), steel, 0.006)
for i in range(-21, 323):
    part("Sleeper", (0, i * 0.65, -0.224), (2.202, 0.225, 0.13), iron, 0.014)

scene.world = b.data.worlds.new("Daylight")
scene.world.use_nodes = True
scene.world.node_tree.nodes["Background"].inputs[0].default_value = (0.69, 0.81, 1, 1)


def aim(o, target):
    o.rotation_euler = (Vector(target) - o.location).to_track_quat("-Z", "Y").to_euler()


for pos, power, size in [((5, -4, 9), 1600, 6), ((-5, 4, 7), 1200, 5), ((7, 11, 6), 1100, 7)]:
    d = b.data.lights.new("Softbox", "AREA")
    d.energy = power
    d.shape = "DISK"
    d.size = size
    aim(obj("Softbox", d, pos), (0, pos[1] * 0.72, 1.9))
sun = b.data.lights.new("Key", "SUN")
sun.energy = 2
sun.angle = 0.14
aim(obj("Key", sun, (7, -4, 10)), (0, 0, 0))
scene.render.engine = "CYCLES"
scene.cycles.samples = 18
scene.cycles.use_denoising = True
scene.cycles.max_bounces = 4
scene.render.resolution_percentage = 100
scene.view_settings.view_transform = "Khronos PBR Neutral"
scene.view_settings.exposure = -0.55
views = {}


def camera(name, pos, target, w, h, lens, scale=0):
    d = b.data.cameras.new(name)
    o = obj(name, d, pos)
    aim(o, target)
    d.lens = lens
    d.clip_end = 600
    if scale:
        d.type = "ORTHO"
        d.ortho_scale = scale
    views[name] = o, w, h


camera("front", (0, -13, 2.06), (0, 0, 2.06), 960, 1120, 70, 4.97)
camera("cab_side", (12, 1.74, 2.04), (0, 1.74, 2.04), 1100, 1024, 70, 4.77)
camera("cab_roof", (-6, -3.5, 4.18), (0, 1.05, 3.01), 1240, 820, 77)
camera("side", (55, 20, 2.05), (0, 20, 2.05), 3400, 460, 70, 42)
camera("hero", (6.8, -10.2, 2.55), (0, 4.2, 1.92), 1600, 1000, 52)
camera("formation", (37, -53, 12), (0, 40, 2), 2304, 768, 65)


def activate(name):
    scene.camera, scene.render.resolution_x, scene.render.resolution_y = views[name]


activate("hero")
for area in b.context.screen.areas:
    if area.type == "VIEW_3D":
        space = area.spaces.active
        space.overlay.show_overlays = False
        space.shading.color_type = "MATERIAL"
        space.region_3d.view_location = (0, 4.2, 1.92)
        space.region_3d.view_distance = 15
        space.region_3d.view_rotation = scene.camera.rotation_euler.to_quaternion()
        space.region_3d.view_perspective = "CAMERA"
b.context.preferences.filepaths.save_version = 0
b.ops.wm.save_as_mainfile(filepath=str(out / "30102F.blend"))
for name in sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else views:
    activate(name)
    # Isolate the first pair in the elevation without changing the saved consist.
    for o in b.data.collections["30102F • 10 cars"].objects:
        o.hide_render = name == "side" and o.matrix_world.translation.y >= 40
    scene.render.filepath = str(render_out / (name + ".png"))
    b.ops.render.render(write_still=True)
