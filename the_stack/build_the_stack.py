"""Build an editable, image-led approximation of MVRDV's The Stack proposal.

The competition entry has no as-built drawings. The massing follows the
orthographic elevation sheet in the MVRDV gallery: measured 321 px wide, 94 px
deep and 992 px tall against the published 356.8 m height, giving a slender
slab of about 115 x 34 m. The depth is deliberately widened to 40 m: the
drawing's 34 m slab is implausibly thin for a 301.8 m tower's gravity and wind
loads, and the client asked for a 40 m short side. The storey program sets the
height: 10 mall floors at 5 m, 25 office floors at 5 m and 29 apartment floors
at 4 m make a top plate at 291 m, with the glass running on to the 301.8 m top
over 64 floors.

The identity of the building is the public route up its middle: two service
cores run along the long axis and, between them, one continuous chain of
escalators climbs the full height from the ground hall to the planted roof,
stopping at four tall sky-garden plazas. The exterior is a vertical stack of
horizontal "neighbourhood" bands (glazed retail base around a crisscross
escalator atrium, a planted garden band, a diamond diagrid, planted sky gardens,
tall fins and the apartment band pierced by two offset voids), so the interior
reads as a vertical mall wrapped in a vertical forest rather than a
tower-and-podium.
"""

import argparse
import math
import os
import random
import sys

import bpy
import bmesh
from mathutils import Matrix, Vector, geometry

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "shared"))
import materials


OUT_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "out")
BLEND_PATH = os.path.join(OUT_DIR, "the_stack.blend")

# Image-scaled envelope (see module docstring). The elevation sheet gives a
# front width of 321 px and a side width of 94 px against a 992 px = 356.8 m
# height, i.e. 115.5 x 33.8 m, so the width is 115 m; the depth is widened from
# that reading to 40 m for load plausibility (client direction).
WIDTH, DEPTH = 115.0, 40.0

# Program and storey heights. Retail/mall at the base, offices through the
# middle, apartments at the top; the brief sets 5 m for mall and offices and
# 4 m as the apartment minimum. The floor counts alone set every zone boundary
# and the total height, so changing a count moves the whole stack with it.
MALL_H, OFFICE_H, APARTMENT_H = 5.0, 5.0, 4.0
MALL_FLOORS, OFFICE_FLOORS, APARTMENT_FLOORS = 10, 25, 29
LEVEL_BASE = MALL_FLOORS * MALL_H
LEVEL_APARTMENT = LEVEL_BASE + OFFICE_FLOORS * OFFICE_H
LEVEL_ROOF = LEVEL_APARTMENT + APARTMENT_FLOORS * APARTMENT_H
# The glazed crown runs on above the top plate; it is the one height that is not
# a storey count, so the deck sits two-and-a-bit apartment storeys below the top.
CROWN_H = 2.7 * APARTMENT_H
HEIGHT = LEVEL_ROOF + CROWN_H

# The fine vertical mullion module shared by the apartment band and the two
# apartment voids, so every frame line in the upper band lines up.
APARTMENT_MULLION_SPACING = 1.25

# The apartment band's vertical mullion grid; each void snaps to it. The bay is
# a whole number of mullion modules, so the void edges land on mullions and the
# windows beside each opening stay whole rather than being cut in half.
BAND_BAY = 12 * APARTMENT_MULLION_SPACING                    # 15.0 m

# The two service cores run along the long axis. Each core keeps its outer face
# where it is; only the two adjacent (inner) faces are thickened inward, stopped
# a clear margin back from the apartment voids so the public route keeps its
# full width.
CORE_VOID_CLEAR = 5.0
CORE_INNER = BAND_BAY + CORE_VOID_CLEAR
CORE_OUTER = 43.5
CORE_X = (CORE_INNER + CORE_OUTER) / 2
CORE_WIDTH = CORE_OUTER - CORE_INNER
CORE_DEPTH, CORE_Y = 20.0, 0.0
CORE_BRACE_W, CORE_BRACE_D = 3.0, 3.0              # chunky square steel members

# Every X is identical and its height equals the gap to the next X, including
# the gaps at the very bottom and top, so the points where the braces meet the
# cores are evenly spaced down the core: five braces and six gaps make eleven
# equal bands from the ground to the roof.
CORE_BRACE_COUNT = 5
CORE_BRACE_BAND = LEVEL_ROOF / (2 * CORE_BRACE_COUNT + 1)
CORE_BRACE_H = CORE_BRACE_BAND
CORE_BRACE_BAYS = tuple(
    (round((2 * i + 1) * CORE_BRACE_BAND, 3),
     round((2 * i + 2) * CORE_BRACE_BAND, 3))
    for i in range(CORE_BRACE_COUNT))

# The public route climbs a central shaft between the cores. The shaft sits
# inside the inter-core rectangle ([-CORE_INNER, +CORE_INNER] x
# [-CORE_DEPTH/2, +CORE_DEPTH/2]), inset 5 m from each core along X and 3 m
# from each side along Y so every floor keeps comfortable walkways. All zones
# (retail mall, offices, apartments) share this single central opening.
SPINE_INSET_X, SPINE_INSET_Y = 5.0, 3.0
SPINE_HALF_X = CORE_INNER - SPINE_INSET_X          # 15.0 m (30 m wide)
SPINE_HALF_Y = CORE_DEPTH / 2 - SPINE_INSET_Y      # 7.0 m (14 m deep)

# The apartment band carries two offset voids — one against the west core, one
# against the east core — so the tower reads as one prism punctured by two
# openings, not as two towers joined by a bridge. Each is (x0, x1, z0, z1). The
# width is a whole number of mullion modules and the height a whole number of
# apartment storeys, so the opening edges land on the band grid and on floor
# lines. Both were enlarged to more than twice the original 15 x 20 m opening,
# and their inner edges clear the escalator spine that runs up the centreline.
# Each vent opening sits directly on the open storey of a walking-garden refuge
# below it, so the two connect as one tall void: the low void on the apartment
# refuge's empty storey, the high void on the mid-apartment refuge's.
VOID_MODULES = 14
VOID_W = VOID_MODULES * APARTMENT_MULLION_SPACING               # 17.5 m
VOID_FLOORS = 9
REFUGE_MID_OPEN = (LEVEL_APARTMENT + 14 * APARTMENT_H,
                   LEVEL_APARTMENT + 15 * APARTMENT_H)          # 231-235
VOID_LOW_Z0 = LEVEL_APARTMENT                                   # 175
VOID_LOW_Z1 = VOID_LOW_Z0 + VOID_FLOORS * APARTMENT_H           # 211
VOID_HIGH_Z0 = REFUGE_MID_OPEN[1]                               # 235
VOID_HIGH_Z1 = VOID_HIGH_Z0 + VOID_FLOORS * APARTMENT_H         # 271
VOIDS = (
    (-CORE_INNER, -CORE_INNER + VOID_W, VOID_LOW_Z0, VOID_LOW_Z1),
    (CORE_INNER - VOID_W, CORE_INNER, VOID_HIGH_Z0, VOID_HIGH_Z1),
)

# Abeno Harukas-style perimeter chevron trusses, used for a belt band in the
# storey below each refuge deck: complete upward chevrons with both feet on the
# lower chord, boundary posts and top/bottom chords, at a fixed ~12 m group
# spacing.
CHEVRON_SPACING = 12.0
CHEVRON_POST_W = 1.40
CHEVRON_DIAG_W = 0.70
CHEVRON_CHORD_W = 0.80
TRUSS_INSET = 0.55              # wrapped belt recessed behind the facade

# The mall shares the exact same central opening as the upper shaft so the
# retail atrium never exceeds the inter-core rectangle.
MALL_VOID_X, MALL_VOID_Y = SPINE_HALF_X, SPINE_HALF_Y

# The storey-by-storey escalator chains. The retail runs form a rectangular
# helix around the void — a run on each face of the ring, one storey per run at
# a real escalator pitch — so from above the route reads as a "回" that spirals
# up. Every run stays on the ring plate beside the opening, never across it, and
# the spine runs up the middle of the shaft along the building's depth, so
# nothing reaches the two apartment vent voids.
FLIGHT_ANGLE = 30.0
MALL_HELIX_Y = MALL_VOID_Y + 2.4     # N/S lane, on the ring
MALL_HELIX_X = CORE_OUTER + 6.0      # E/W lane, clear of the cores

# The ground level is a single double-height hall: the first mall plate is
# lifted two storeys (10 m) so the base reads as a suspended floor rather than a
# 5 m ground storey, and the ground-to-first-floor trip is served by vertical
# lifts instead of a long escalator.
MALL_GROUND_STOREYS = 2
LEVEL_MALL_FIRST = MALL_GROUND_STOREYS * MALL_H

# Escalator entries from the ground hall up to the suspended first mall plate:
# each is a switchback of two one-storey flights at the real ~30-degree pitch
# (each run about 9 m, one storey's worth), placed in the end halls so the hall
# is reached from both sides without any run spanning the space.
ESCALATOR_ENTRIES = (
    ((46.0, -9.0), (0.0, 1.0)),
    ((50.0, 9.0), (0.0, -1.0)),
    ((-46.0, 9.0), (0.0, -1.0)),
    ((-50.0, -9.0), (0.0, 1.0)),
)

# The base commercial facade uses an interlocking fish-scale (fan/scallop)
# curtain wall from the suspended first mall plate up to the band top, with
# one scale row per mall storey (R = MALL_H = 5 m, tile width/height = 10 m)
# and frosted curtain-wall glass; the lowest double-height ground hall stays
# openwork.
BASE_SCALLOP_R = MALL_H
BASE_SCALLOP_FRAME_W = 0.24
BASE_SCALLOP_ARC_SEGS = 20

# Office and apartment ceiling lighting: a grid of small emissive panels on
# every storey ceiling, all lit by default in Blender (never black when off).
# Each floor is subdivided into multiple horizontal suites/units on both north
# and south sides and assigned across 32 office circuits (cool daylight) and
# 32 apartment circuits (warm), so downstream scenes can toggle realistic
# per-floor subsets while keeping switched-off diffusers white.
ROOM_LIGHT_W = 1.4
ROOM_LIGHT_H = 0.10
ROOM_LIGHT_PITCH = 3.5
ROOM_LIGHT_CLEAR = 0.6
OFFICE_LIGHT_GROUPS = 32
APARTMENT_LIGHT_GROUPS = 32
LIGHT_GROUP_SEED = 20260823
LIGHT_DIFFUSER_BASE = (0.90, 0.90, 0.88)
# The house strength (100) clips both colours to white under AgX; this lower
# value keeps the cool-white / warm-white difference readable while still lit.
ROOM_LIGHT_STRENGTH = 8.0

# Apartment hotel-style room layout: default 3 window bays (3 * 1.25 m = 3.75 m)
# per room, with every partition wall and corridor wall snapped strictly to a
# 1.25 m curtain-wall mullion (never cutting through a window pane). Spans not
# divisible by 3 distribute extra bays symmetrically into 3- or 4-bay rooms.
APARTMENT_ROOM_BAYS = 3
APARTMENT_ROOM_PITCH = APARTMENT_ROOM_BAYS * APARTMENT_MULLION_SPACING  # 3.75 m
APARTMENT_WALL_T = 0.20
APARTMENT_CORRIDOR_BAYS = 10                                            # +/-12.5 m (on E/W & void mullions)
APARTMENT_CORRIDOR_Y = APARTMENT_CORRIDOR_BAYS * APARTMENT_MULLION_SPACING
APARTMENT_END_CORRIDOR_BAYS = 40                                        # +/-50.0 m (aligned with N/S wall)
APARTMENT_END_CORRIDOR_X = APARTMENT_END_CORRIDOR_BAYS * APARTMENT_MULLION_SPACING

# The mall ceilings are continuous cool luminous rings that follow each ring
# slab around the escalator atrium, all lit and bright rather than fragmented.
MALL_GLOW_CLEAR = 0.3

# The open refuge plates and the top roof are planted decks: a lawn inside a
# perimeter running track, with a scatter of trees.
GARDEN_MARGIN = 0.8
TRACK_W = 1.6
TRACK_INSET = 0.5
# Street lamps line the inner edge of every garden's running track: a slim
# dark pole with a warm glowing head every few metres.
LAMP_H = 3.0
LAMP_POLE_R = 0.06
LAMP_HEAD_R = 0.18
LAMP_SPACING = 9.0
LAMP_INSET = 0.3

# Refuge garden trees grow up through the truss storey toward the ceiling a full
# three storeys above the deck, so a 10 m tree still clears the plate.
TREE_MAX_H = 10.0


def storey_levels():
    """Every floor level from the ground up, one entry per storey."""
    levels, z = [], 0.0
    for floors, height in ((MALL_FLOORS, MALL_H), (OFFICE_FLOORS, OFFICE_H),
                           (APARTMENT_FLOORS, APARTMENT_H)):
        for _ in range(floors):
            z += height
            levels.append(round(z, 3))
    return levels


# Every sky-garden plaza is one open three-storey volume: a planted garden deck
# at the bottom, the chevron belt truss in the storey above it, and the fully
# open, unwrapped storey on top. The band below the refuge carries its own
# curtain wall over the garden and truss storeys, so the garden reads with
# glazing stacked above it, the ceiling sits a full three storeys up, and the
# trees can grow tall toward it. The apartment zone carries a fourth refuge in
# the middle of its height, between the two voids.
#
# Office-zone band boundaries: the garden band takes office storeys 1-5, the
# diagrid 5-13, and the fins run 13-21 up to the apartment refuge.
LEVEL_RETAIL = LEVEL_BASE + OFFICE_H
LEVEL_OFFICE_LOW = LEVEL_BASE + 5 * OFFICE_H
LEVEL_OFFICE_HIGH = LEVEL_BASE + 13 * OFFICE_H

REFUGE_MALL = (LEVEL_BASE, LEVEL_BASE + OFFICE_H)                        # 50-55
REFUGE_OFFICE = (LEVEL_OFFICE_HIGH + OFFICE_H, LEVEL_OFFICE_HIGH + 2 * OFFICE_H)
REFUGE_APARTMENT = (LEVEL_APARTMENT - OFFICE_H, LEVEL_APARTMENT)         # 170-175
# The mid-apartment refuge occupies the three apartment storeys between the two
# voids, so the long apartment zone gains the same garden / truss / open plaza.
REFUGE_APARTMENT_MID = REFUGE_MID_OPEN
REFUGES = (REFUGE_MALL, REFUGE_OFFICE, REFUGE_APARTMENT,
           REFUGE_APARTMENT_MID)
# One storey height per refuge, so the garden, the truss and the open storey are
# each a single storey tall.
REFUGE_HEIGHTS = (MALL_H, OFFICE_H, OFFICE_H, APARTMENT_H)
REFUGE_OPEN_H = 2 * OFFICE_H
# The garden deck sits on the bottom plate; the belt truss spans the storey
# above it, its top being the open storey's floor; the ceiling is the component
# top. From the bottom up: deck, truss bottom, truss top, ceiling.
REFUGE_DECK_LEVELS = tuple(z0 - 2 * h
                           for (z0, _), h in zip(REFUGES, REFUGE_HEIGHTS))
REFUGE_TRUSS_BOTTOMS = tuple(z0 - h
                             for (z0, _), h in zip(REFUGES, REFUGE_HEIGHTS))
REFUGE_BELT_TOPS = tuple(z0 for z0, _ in REFUGES)
REFUGE_CEILING_LEVELS = tuple(z1 for _, z1 in REFUGES)
REFUGE_FLOOR_LEVELS = REFUGE_TRUSS_BOTTOMS
# The deck and the ceiling keep their plate; the two floors between them are
# omitted, so the garden, the truss and the open storey read as one tall volume
# with the ceiling a full three storeys above the planting.
REFUGE_DROP_LEVELS = tuple(sorted({z0 for z0, _ in REFUGES}
                                  | set(REFUGE_TRUSS_BOTTOMS)))
REFUGE_COMPONENT_SPANS = tuple(zip(REFUGE_DECK_LEVELS, REFUGE_CEILING_LEVELS))
# The top storey of each refuge, which is the only one with no facade.
REFUGE_OPEN_SPANS = REFUGES

# (z0, z1, band style) from the ground up, in the order read off the physical
# facade model. Each band's own facade runs on over the truss and deck storeys
# of the refuge it carries — the same curtain-wall style as the group — and
# stops at the top storey, which carries no facade at all.
BANDS = (
    (0.0, REFUGE_MALL[0], "base"),
    (REFUGE_MALL[0], REFUGE_MALL[1], "refuge"),
    (LEVEL_RETAIL, LEVEL_OFFICE_LOW, "garden"),
    (LEVEL_OFFICE_LOW, REFUGE_OFFICE[0], "diagrid"),
    (REFUGE_OFFICE[0], REFUGE_OFFICE[1], "refuge"),
    (REFUGE_OFFICE[1], REFUGE_APARTMENT[0], "fins"),
    (REFUGE_APARTMENT[0], REFUGE_APARTMENT[1], "refuge"),
    (LEVEL_APARTMENT, REFUGE_APARTMENT_MID[0], "brick"),
    (REFUGE_APARTMENT_MID[0], REFUGE_APARTMENT_MID[1], "refuge"),
    (REFUGE_APARTMENT_MID[1], HEIGHT, "brick"),
)

FACES = ("N", "S", "E", "W")
VIEW_NAMES = ("preview", "facade", "garden", "void", "base")


# ---------------------------------------------------------------------------
# Geometry helpers (data-level, so thousands of facade elements stay fast)
# ---------------------------------------------------------------------------

_CUBE_VERTS = ((-1, -1, -1), (1, -1, -1), (1, 1, -1), (-1, 1, -1),
               (-1, -1, 1), (1, -1, 1), (1, 1, 1), (-1, 1, 1))
_CUBE_FACES = ((0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4),
               (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7))


def _link(mesh, name):
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    return obj


def cube(name, loc, dims, mat, bevel=0.0, cast_shadow=True):
    mesh = bpy.data.meshes.new(name)
    hx, hy, hz = dims[0] / 2, dims[1] / 2, dims[2] / 2
    verts = [(vx * hx, vy * hy, vz * hz) for vx, vy, vz in _CUBE_VERTS]
    mesh.from_pydata(verts, [], _CUBE_FACES)
    mesh.update()
    mesh.materials.append(mat)
    obj = _link(mesh, name)
    obj.location = loc
    if not cast_shadow and hasattr(obj, "visible_shadow"):
        obj.visible_shadow = False
    if bevel:
        mod = obj.modifiers.new("Soft architectural edges", "BEVEL")
        mod.width, mod.segments = bevel, 2
    return obj


def assign_oneway_glass_faces(obj, outward_normal, inner_mat):
    """Assign exterior-facing polygons to slot 0 (outer frosted+reflective
    glass) and interior-facing + thin edge polygons to slot 1 (clear inner
    glass). With backface culling enabled on both materials, outside views see
    only slot 0 while inside-out views see only slot 1."""
    mesh = obj.data
    if not mesh.materials:
        return obj
    mesh.materials.append(inner_mat)
    out_vec = Vector(outward_normal).normalized()
    for poly in mesh.polygons:
        poly.material_index = 0 if poly.normal.dot(out_vec) > 0.5 else 1
    mesh.update()
    return obj


def assign_ceiling_underside(obj, ceiling_mat):
    """Assign downward-facing slab undersides (-Z) to the cream-white ceiling
    material so ceilings read warm cream-white instead of dark shadow-grey."""
    mesh = obj.data
    if not mesh.materials:
        return obj
    mesh.materials.append(ceiling_mat)
    for poly in mesh.polygons:
        if poly.normal.z < -0.5:
            poly.material_index = 1
    mesh.update()
    return obj


def merged_boxes(name, items, mat):
    """One mesh holding many boxes, so a dense field of light panels stays a
    single object instead of thousands. Each item is (location, dimensions)."""
    verts, faces = [], []
    for loc, dims in items:
        base = len(verts)
        hx, hy, hz = dims[0] / 2, dims[1] / 2, dims[2] / 2
        verts.extend((loc[0] + vx * hx, loc[1] + vy * hy, loc[2] + vz * hz)
                     for vx, vy, vz in _CUBE_VERTS)
        faces.extend(tuple(base + i for i in face) for face in _CUBE_FACES)
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(verts, [], faces)
    mesh.update()
    mesh.materials.append(mat)
    return _link(mesh, name)


def beam(name, start, end, radius, mat):
    start, end = Vector(start), Vector(end)
    delta = end - start
    mesh = bpy.data.meshes.new(name)
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, segments=8,
                          radius1=radius, radius2=radius, depth=delta.length)
    bm.to_mesh(mesh)
    bm.free()
    mesh.materials.append(mat)
    obj = _link(mesh, name)
    obj.location = (start + end) / 2
    obj.rotation_mode = "QUATERNION"
    obj.rotation_quaternion = delta.to_track_quat("Z", "Y")
    return obj


def brace(name, start, end, width, depth, mat):
    """A rectangular steel member from start to end: width runs in the brace
    plane, depth across it, so the X reads as flat structural members."""
    start, end = Vector(start), Vector(end)
    delta = end - start
    mesh = bpy.data.meshes.new(name)
    verts = [(vx * width / 2, vy * depth / 2, vz * delta.length / 2)
             for vx, vy, vz in _CUBE_VERTS]
    mesh.from_pydata(verts, [], _CUBE_FACES)
    mesh.update()
    mesh.materials.append(mat)
    obj = _link(mesh, name)
    obj.location = (start + end) / 2
    obj.rotation_mode = "QUATERNION"
    obj.rotation_quaternion = delta.to_track_quat("Z", "Y")
    return obj


def slab_band(name, start, end, width, thick, mat):
    """A flat rectangular band from start to end: `width` across the run and
    `thick` normal to it (roughly vertical), so an escalator run, its
    balustrades and its landings all read as flat slabs rather than tubes."""
    start, end = Vector(start), Vector(end)
    delta = end - start
    horiz = Vector((delta.x, delta.y, 0.0))
    side = Vector((-horiz.y, horiz.x, 0.0))
    if side.length < 1e-6:
        side = Vector((0.0, 1.0, 0.0))
    side.normalize()
    normal = delta.cross(side)
    if normal.length < 1e-6:
        normal = Vector((0.0, 0.0, 1.0))
    normal.normalize()
    if normal.z < 0:
        normal = -normal
    axis = delta.normalized()
    hw, ht, hl = width / 2, thick / 2, delta.length / 2
    mid = (start + end) / 2
    verts = []
    for i in (-1, 1):
        for j in (-1, 1):
            for k in (-1, 1):
                verts.append(tuple(mid + axis * (hl * i) + side * (hw * j)
                                   + normal * (ht * k)))

    def idx(i, j, k):
        return ((i + 1) // 2) * 4 + ((j + 1) // 2) * 2 + ((k + 1) // 2)

    faces = (
        (idx(-1, -1, -1), idx(-1, -1, 1), idx(-1, 1, 1), idx(-1, 1, -1)),
        (idx(1, -1, -1), idx(1, 1, -1), idx(1, 1, 1), idx(1, -1, 1)),
        (idx(-1, -1, -1), idx(1, -1, -1), idx(1, -1, 1), idx(-1, -1, 1)),
        (idx(-1, 1, -1), idx(-1, 1, 1), idx(1, 1, 1), idx(1, 1, -1)),
        (idx(-1, -1, -1), idx(-1, 1, -1), idx(1, 1, -1), idx(1, -1, -1)),
        (idx(-1, -1, 1), idx(1, -1, 1), idx(1, 1, 1), idx(-1, 1, 1)),
    )
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(verts, [], faces)
    mesh.update()
    mesh.materials.append(mat)
    return _link(mesh, name)


def sphere(name, loc, radius, mat):
    mesh = bpy.data.meshes.new(name)
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=1, radius=radius)
    bm.to_mesh(mesh)
    bm.free()
    mesh.materials.append(mat)
    obj = _link(mesh, name)
    obj.location = loc
    return obj


# ---------------------------------------------------------------------------
# Facade frame: local (u, normal) coordinates on each of the four faces
# ---------------------------------------------------------------------------

# One exterior plane shared by every band: glass, frame, louvre, lattice, fin
# and garden-tree outer faces are all coplanar, so nothing stands proud of the
# facade. The glass is set back a hair so the opaque frame still reads in front
# of it without the two surfaces z-fighting.
FACADE = 0.30
GLASS_BACK = 0.01
GLASS_T = 0.12

# Every frame member shares one section, matching the diagrid's square depth, so
# no band reads deeper than another.
FRAME_DEPTH = 0.44
FRAME_BLADE_W = 0.18

# Each facade family sits on its own depth plane, so two members of different
# families that cross — the diagrid lattice over its glazing, mullions over
# transoms — never share a face plane. Coplanar, overlapping faces are exactly
# what z-fights, and a 2-6 cm step is far above the depth resolution at the
# 60-600 m review distances, so the offsets remove the flicker without reading
# as depth.
MULLION_OUT = FACADE + 0.04
TRANSOM_OUT = FACADE + 0.02
GLASS_OUT = FACADE - 0.03
DIAGRID_OUT = FACADE + 0.03
FIN_OUT = FACADE + 0.04
MULLION_D = FRAME_DEPTH
TRANSOM_D = 0.40
GLASS_D = 0.10
# Band-edge transoms sit a hair inside the shared storey line, so their caps do
# not land on the same plane as the mullions they meet.
SEAM = 0.02

# Every face runs a little past the building corner so the bands of two adjacent
# faces overlap and read as one continuous sharp corner. The few centimetres
# kept back keep the overlapping faces from ever landing exactly coplanar.
CORNER_EXT = FACADE - 0.03


def face_geom(face):
    """Return (origin(x,y), u_dir, normal, face_length, outward_bias)."""
    if face == "N":
        return ((0.0, DEPTH / 2), (1.0, 0.0), (0.0, 1.0),
                WIDTH + 2 * CORNER_EXT, 0.0)
    if face == "S":
        return ((0.0, -DEPTH / 2), (1.0, 0.0), (0.0, -1.0),
                WIDTH + 2 * CORNER_EXT, 0.0)
    if face == "E":
        return ((WIDTH / 2, 0.0), (0.0, 1.0), (1.0, 0.0),
                DEPTH + 2 * CORNER_EXT, 0.0)
    return ((-WIDTH / 2, 0.0), (0.0, 1.0), (-1.0, 0.0),
            DEPTH + 2 * CORNER_EXT, 0.0)


def face_point(face, u, z, out=0.0):
    (ox, oy), (ux, uy), (nx, ny), _, bias = face_geom(face)
    out += bias
    return (ox + ux * u + nx * out, oy + uy * u + ny * out, z)


def panel(name, face, u0, u1, z0, z1, outer, thick, mat, pad_u=0.0, pad_z=0.0,
          shift_z=0.0, inner_mat=None):
    """A rectangular panel whose outer face sits on the given plane: every
    visible element uses the shared facade plane, so nothing stands proud. The
    optional pads pull the panel's own edges in a little, so two families that
    meet at a shared edge or storey line do not land on the same cap plane; the
    optional shift slides the whole panel in z by a per-face amount, so two
    faces of the same band do not share a cap plane at a building corner."""
    (ox, oy), (ux, uy), (nx, ny), _, bias = face_geom(face)
    z0, z1 = z0 + shift_z + pad_z, z1 + shift_z - pad_z
    if abs(u1 - u0) > 2 * pad_u:
        u0, u1 = u0 + pad_u, u1 - pad_u
    out = outer - thick + bias
    uc = (u0 + u1) / 2
    cx = ox + ux * uc + nx * (out + thick / 2)
    cy = oy + uy * uc + ny * (out + thick / 2)
    u_len, z_len = abs(u1 - u0), abs(z1 - z0)
    dims = (u_len, thick, z_len) if face in ("N", "S") else (thick, u_len, z_len)
    obj = cube(name, (cx, cy, (z0 + z1) / 2), dims, mat)
    if inner_mat is not None:
        assign_oneway_glass_faces(obj, (nx, ny, 0.0), inner_mat)
    return obj


def face_pad(face, base=0.0, step=0.008):
    """The per-face part of a pad: N, S, E and W each step a little further, so
    two bands of the same family meeting at a building corner do not share a cap
    plane either."""
    return base + FACES.index(face) * step


def bar_span(zc, z0, z1, w, pad):
    """A frame bar centred on zc with blade width w, clipped to [z0, z1] and
    pulled off an edge by pad when it lands on the band boundary, so a boundary
    bar and the mullions it meets do not share a cap plane."""
    if zc <= z0 + 1e-6:
        return z0 + pad, z0 + pad + w
    if zc >= z1 - 1e-6:
        return z1 - pad - w, z1 - pad
    return zc - w / 2, zc + w / 2


def beamf(name, face, u0, z0, u1, z1, radius, mat, outer=FACADE):
    """A facade member with a square section (never a round tube) whose outer
    face lies on the given plane and whose depth runs along the face normal, so
    the frame stays flat and flush with the glass."""
    (ox, oy), (ux, uy), (nx, ny), _, bias = face_geom(face)
    side = 2 * radius
    normal = Vector((nx, ny, 0.0)).normalized()
    start = Vector(face_point(face, u0, z0, outer - side / 2))
    end = Vector(face_point(face, u1, z1, outer - side / 2))
    delta = end - start
    length = delta.length
    if length < 1e-6:
        return None
    z_axis = delta / length
    x_axis = normal.cross(z_axis).normalized()
    y_axis = z_axis.cross(x_axis).normalized()
    mesh = bpy.data.meshes.new(name)
    verts = [(vx * side / 2, vy * side / 2, vz * length / 2)
             for vx, vy, vz in _CUBE_VERTS]
    mesh.from_pydata(verts, [], _CUBE_FACES)
    mesh.update()
    mesh.materials.append(mat)
    obj = _link(mesh, name)
    obj.matrix_world = Matrix.Translation((start + end) / 2) @ Matrix((
        (x_axis.x, y_axis.x, z_axis.x, 0.0),
        (x_axis.y, y_axis.y, z_axis.y, 0.0),
        (x_axis.z, y_axis.z, z_axis.z, 0.0),
        (0.0, 0.0, 0.0, 1.0),
    ))
    return obj


# ---------------------------------------------------------------------------
# Through-hole footprints in face-local (u, z) space
# ---------------------------------------------------------------------------

def void_holes(face):
    """(u0, u1, z0, z1) openings cut by the two apartment voids. Each void runs
    through the depth, so only the long N/S faces are pierced."""
    if face not in ("N", "S"):
        return []
    return list(VOIDS)


def x_panel(name, x, normal, u0, u1, z0, z1, thick, mat, inner_mat=None):
    """A panel on a vertical X-facing plane: its finished face sits at x, its
    thickness runs away from the void along -normal, and u is measured in y, so
    the void side walls can carry the same curtain wall as the exterior."""
    obj = cube(name, (x - normal * thick / 2, (u0 + u1) / 2, (z0 + z1) / 2),
               (thick, abs(u1 - u0), abs(z1 - z0)), mat)
    if inner_mat is not None:
        assign_oneway_glass_faces(obj, (-normal, 0.0, 0.0), inner_mat)
    return obj


def void_curtain_wall(mats):
    """Dress the X-facing sides of each apartment void in the same curtain wall
    as the exterior apartment band — dark vision glass over a light spandrel on
    the shared 1.25 m mullion module, with white mullions and transoms — so each
    void is closed by a matching finished facade. Both opposite (X-facing) walls
    run the full height of the opening, storey for storey; only the long N/S
    faces stay fully open, because those are the ventilation openings. The whole
    lining sits inside the opening, clear of the core face behind it, so no
    member ever intersects the concrete."""
    levels_all = storey_levels()
    for x0, x1, z0, z1 in VOIDS:
        cw0 = z0
        hy = DEPTH / 2
        for inner, s in ((x0, 1.0), (x1, -1.0)):
            # s = +1 on the west wall, -1 on the east one; d measures inward
            # from the core face. The skin steps back in the same depth ladder
            # as the exterior, so mullion, transom and glass never share a
            # plane, and even the deepest member stays in the void.
            def line(name, d, thick, u0, u1, za, zb, mat, inner_mat=None):
                x_panel(name, inner + s * d, -s, u0, u1, za, zb, thick, mat,
                        inner_mat=inner_mat)

            nu = max(1, round(DEPTH / APARTMENT_MULLION_SPACING))
            du = DEPTH / nu
            for m in range(nu + 1):
                u = -DEPTH / 2 + m * du
                line("Stack_Void_CW_Mullion", 0.06, MULLION_D,
                     u - FRAME_BLADE_W / 2, u + FRAME_BLADE_W / 2,
                     cw0 + 0.01, z1 - 0.01, mats["apartment_frame"])
            zs = [cw0] + [z for z in levels_all if cw0 < z < z1] + [z1]
            for a, b in zip(zs, zs[1:]):
                split = a + (b - a) * APARTMENT_SPLIT
                line("Stack_Void_CW_Spandrel", 0.31, GLASS_D,
                     -hy + 0.03, hy - 0.03, a, split, mats["spandrel"])
                line("Stack_Void_CW_Glass", 0.31, GLASS_D,
                     -hy + 0.03, hy - 0.03, split, b, mats["glass_dark"],
                     inner_mat=mats["glass_inner"])
            cuts = sorted({round(z, 3) for z in zs}
                          | {round(a + (b - a) * APARTMENT_SPLIT, 3)
                             for a, b in zip(zs, zs[1:])})
            for zc in cuts:
                za, zb = bar_span(zc, cw0, z1, FRAME_BLADE_W, SEAM)
                line("Stack_Void_CW_Transom", 0.04, TRANSOM_D,
                     -hy + 0.015, hy - 0.015, za, zb,
                     mats["apartment_frame"])


def u_intervals(u0, u1, holes):
    """The complementary u-intervals of [u0, u1] outside a set of (a, b)
    spans, used to cut horizontal members around the tunnel openings."""
    cur, out = u0, []
    for a, b in sorted(holes):
        if a > cur:
            out.append((cur, a))
        cur = max(cur, b)
    if cur < u1:
        out.append((cur, u1))
    return out


def rects_outside(u0, u1, z0, z1, holes):
    """Split a rectangle around non-overlapping holes (guillotine on z), so
    the masonry backing is built as pieces rather than one pierced panel. Holes
    are clipped to the rectangle first, so a hole beyond the band's own z-range
    cannot add a spurious slice."""
    clipped = []
    for p, q, c, d in holes:
        c2, d2 = max(c, z0), min(d, z1)
        if c2 < d2:
            clipped.append((p, q, c2, d2))
    if not clipped:
        return [(u0, u1, z0, z1)]
    zs = sorted({z0, z1} | {c for _, _, c, _ in clipped}
                | {d for _, _, _, d in clipped})
    out = []
    for a, b in zip(zs, zs[1:]):
        zc = (a + b) / 2
        band = [(p, q) for p, q, c, d in clipped if c < zc < d]
        for p, q in u_intervals(u0, u1, band):
            out.append((p, q, a, b))
    return out


# ---------------------------------------------------------------------------
# The band builders
# ---------------------------------------------------------------------------

def _clip_poly_rect(pts, umin, umax, zmin, zmax):
    """Clip a 2D (u, z) polygon against an axis-aligned rectangle."""
    def clip_edge(poly, inside_fn, intersect_fn):
        if not poly:
            return []
        out = []
        prev = poly[-1]
        prev_in = inside_fn(prev)
        for cur in poly:
            cur_in = inside_fn(cur)
            if cur_in:
                if not prev_in:
                    out.append(intersect_fn(prev, cur))
                out.append(cur)
            elif prev_in:
                out.append(intersect_fn(prev, cur))
            prev, prev_in = cur, cur_in
        return out

    def lerp_u(a, b, u_lim):
        du = b[0] - a[0]
        t = 0.0 if abs(du) < 1e-12 else (u_lim - a[0]) / du
        return (u_lim, a[1] + t * (b[1] - a[1]))

    def lerp_z(a, b, z_lim):
        dz = b[1] - a[1]
        t = 0.0 if abs(dz) < 1e-12 else (z_lim - a[1]) / dz
        return (a[0] + t * (b[0] - a[0]), z_lim)

    poly = list(pts)
    poly = clip_edge(poly, lambda p: p[0] >= umin, lambda a, b: lerp_u(a, b, umin))
    poly = clip_edge(poly, lambda p: p[0] <= umax, lambda a, b: lerp_u(a, b, umax))
    poly = clip_edge(poly, lambda p: p[1] >= zmin, lambda a, b: lerp_z(a, b, zmin))
    poly = clip_edge(poly, lambda p: p[1] <= zmax, lambda a, b: lerp_z(a, b, zmax))
    cleaned = []
    for p in poly:
        if not cleaned or (p[0] - cleaned[-1][0]) ** 2 + (p[1] - cleaned[-1][1]) ** 2 > 1e-8:
            cleaned.append(p)
    if len(cleaned) >= 2 and (cleaned[0][0] - cleaned[-1][0]) ** 2 + (cleaned[0][1] - cleaned[-1][1]) ** 2 <= 1e-8:
        cleaned.pop()
    return cleaned


def _poly_area_2d(pts):
    area = 0.0
    n = len(pts)
    for i in range(n):
        x0, y0 = pts[i]
        x1, y1 = pts[(i + 1) % n]
        area += x0 * y1 - x1 * y0
    return 0.5 * area


def _scallop_tile_2d(uc, zc, rx, rz, arc_segs):
    """CCW 2D polygon of one interlocking fish-scale/fan tile centred at
    (uc, zc) with half-width rx and row pitch rz (width 2*rx, height 2*rz)."""
    half_segs = max(4, arc_segs // 2)
    pts = []
    for k in range(arc_segs + 1):
        ang = math.pi * k / arc_segs
        pts.append((uc + rx * math.cos(ang), zc + rz * math.sin(ang)))
    for k in range(1, half_segs + 1):
        ang = (math.pi / 2.0) * (1.0 - k / half_segs)
        pts.append((uc - rx + rx * math.cos(ang),
                    zc - rz + rz * math.sin(ang)))
    for k in range(1, half_segs):
        ang = math.pi - (math.pi / 2.0) * (k / half_segs)
        pts.append((uc + rx + rx * math.cos(ang),
                    zc - rz + rz * math.sin(ang)))
    return pts


def _append_extruded_poly(bm, face, pts_2d, outer, thick, shift_z=0.0):
    """Extrude a 2D (u, z) polygon (possibly concave) along the face normal
    into `bm`, triangulating front/back caps with outward-facing normals."""
    if len(pts_2d) < 3 or abs(_poly_area_2d(pts_2d)) < 1e-5:
        return
    if _poly_area_2d(pts_2d) < 0.0:
        pts_2d = list(reversed(pts_2d))
    tris = geometry.tessellate_polygon([[Vector((p[0], p[1], 0.0)) for p in pts_2d]])
    if not tris:
        return
    (ox, oy), (ux, uy), (nx, ny), _, bias = face_geom(face)
    out_front = outer + bias
    out_back = outer - thick + bias
    flip_front = (uy * nx - ux * ny) < 0.0
    front_verts = [
        bm.verts.new((ox + ux * u + nx * out_front,
                      oy + uy * u + ny * out_front,
                      z + shift_z))
        for u, z in pts_2d
    ]
    back_verts = [
        bm.verts.new((ox + ux * u + nx * out_back,
                      oy + uy * u + ny * out_back,
                      z + shift_z))
        for u, z in pts_2d
    ]
    for i0, i1, i2 in tris:
        tri_f = (front_verts[i0], front_verts[i2], front_verts[i1]) if flip_front else (front_verts[i0], front_verts[i1], front_verts[i2])
        tri_b = (back_verts[i0], back_verts[i1], back_verts[i2]) if flip_front else (back_verts[i0], back_verts[i2], back_verts[i1])
        try:
            bm.faces.new(tri_f)
        except ValueError:
            pass
        try:
            bm.faces.new(tri_b)
        except ValueError:
            pass
    n = len(pts_2d)
    for i in range(n):
        j = (i + 1) % n
        quad = (front_verts[i], front_verts[j], back_verts[j], back_verts[i]) if flip_front else (front_verts[j], front_verts[i], back_verts[i], back_verts[j])
        try:
            bm.faces.new(quad)
        except ValueError:
            pass


def band_base(face, z0, z1, mats):
    """Horizontally symmetric scalloped (fish-scale / fan) curtain wall over
    the commercial mall floors (10 m -> 50 m), with one scale row per mall
    storey (rz = 5 m), an exact integer count of scales across each face
    (12 on N/S, 4 on E/W) and clean frosted curtain-wall glass."""
    _, _, (nx, ny), length, _ = face_geom(face)
    span = WIDTH if face in ("N", "S") else DEPTH
    glazed_bottom = LEVEL_MALL_FIRST
    rz = BASE_SCALLOP_R
    cols = max(2, int(round(span / (2.0 * rz))))
    if cols % 2 != 0:
        cols += 1
    pitch_u = span / cols
    rx = pitch_u / 2.0

    n_cols = 2 * cols
    col_step = span / n_cols
    for i in range(n_cols + 1):
        u = -span / 2.0 + i * col_step
        panel(f"{face}_Base_Mullion", face, u - FRAME_BLADE_W / 2,
              u + FRAME_BLADE_W / 2, z0, glazed_bottom, MULLION_OUT,
              MULLION_D, mats["apartment_frame"], pad_z=face_pad(face, 0.006))

    for edge_u in (-length / 2.0, length / 2.0):
        panel(f"{face}_Base_Mullion", face, edge_u - FRAME_BLADE_W / 2,
              edge_u + FRAME_BLADE_W / 2, glazed_bottom, z1, MULLION_OUT,
              MULLION_D, mats["apartment_frame"], pad_z=face_pad(face, 0.006))
    for zb in (glazed_bottom, z1):
        a, b = bar_span(zb, z0, z1, BASE_SCALLOP_FRAME_W, SEAM)
        panel(f"{face}_Base_Transom", face, -length / 2.0, length / 2.0,
              a, b, TRANSOM_OUT, TRANSOM_D, mats["apartment_frame"],
              pad_u=face_pad(face, 0.012, 0.004),
              pad_z=face_pad(face, 0.012, 0.004))

    rows = max(1, int(round((z1 - glazed_bottom) / rz)))
    c_lim = cols // 2 + 1
    u_min, u_max = -span / 2.0, span / 2.0

    # 1. Interlocking symmetric scalloped frosted glass panes
    bm_glass = bmesh.new()
    glass_shift = face_pad(face, 0.0, 0.006)
    for r in range(rows + 1):
        zc = glazed_bottom + r * rz
        u_off = 0.5 * pitch_u if (r % 2 == 0) else 0.0
        for c in range(-c_lim, c_lim + 1):
            uc = c * pitch_u + u_off
            if uc + rx <= u_min + 1e-4 or uc - rx >= u_max - 1e-4:
                continue
            raw_poly = _scallop_tile_2d(uc, zc, rx, rz, BASE_SCALLOP_ARC_SEGS)
            clipped = _clip_poly_rect(raw_poly, u_min + 0.02, u_max - 0.02,
                                      glazed_bottom + 0.02, z1 - 0.02)
            if len(clipped) < 3 or abs(_poly_area_2d(clipped)) < 1e-3:
                continue
            prev_faces = len(bm_glass.faces)
            _append_extruded_poly(bm_glass, face, clipped, GLASS_OUT, GLASS_D,
                                  shift_z=glass_shift)
            bm_glass.faces.ensure_lookup_table()
            for f in bm_glass.faces[prev_faces:]:
                f.material_index = 0

    bmesh.ops.recalc_face_normals(bm_glass, faces=bm_glass.faces)
    out_vec = Vector((nx, ny, 0.0)).normalized()
    for f in bm_glass.faces:
        if f.normal.dot(out_vec) <= 0.5:
            f.material_index = 1
    glass_mesh = bpy.data.meshes.new(f"{face}_Base_Glass")
    bm_glass.to_mesh(glass_mesh)
    bm_glass.free()
    glass_mesh.update()
    glass_mesh.materials.append(mats["glass_frost"])
    glass_mesh.materials.append(mats["glass_inner"])
    _link(glass_mesh, f"{face}_Base_Glass")

    # 2. Curved white scallop ribs on their own depth plane (DIAGRID_OUT)
    bm_frame = bmesh.new()
    half_w = BASE_SCALLOP_FRAME_W / 2.0
    frame_shift = face_pad(face, 0.0, 0.004)
    for r in range(rows):
        zc = glazed_bottom + r * rz
        u_off = 0.5 * pitch_u if (r % 2 == 0) else 0.0
        for c in range(-c_lim, c_lim + 1):
            uc = c * pitch_u + u_off
            if uc + rx + half_w <= u_min + 1e-4 or uc - rx - half_w >= u_max - 1e-4:
                continue
            inner_pts = []
            outer_pts = []
            for k in range(BASE_SCALLOP_ARC_SEGS + 1):
                ang = math.pi * k / BASE_SCALLOP_ARC_SEGS
                ca, sa = math.cos(ang), math.sin(ang)
                px, pz = uc + rx * ca, zc + rz * sa
                nx_e, nz_e = rz * ca, rx * sa
                nlen = math.hypot(nx_e, nz_e) or 1.0
                nx_e /= nlen
                nz_e /= nlen
                inner_pts.append((px - half_w * nx_e, pz - half_w * nz_e))
                outer_pts.append((px + half_w * nx_e, pz + half_w * nz_e))
            for k in range(BASE_SCALLOP_ARC_SEGS):
                seg_quad = [inner_pts[k], outer_pts[k],
                            outer_pts[k + 1], inner_pts[k + 1]]
                clipped = _clip_poly_rect(seg_quad, u_min + 0.035,
                                          u_max - 0.035,
                                          glazed_bottom + 0.035, z1 - 0.035)
                if len(clipped) >= 3 and abs(_poly_area_2d(clipped)) > 1e-4:
                    _append_extruded_poly(bm_frame, face, clipped,
                                          DIAGRID_OUT, 0.42,
                                          shift_z=frame_shift)
    bmesh.ops.recalc_face_normals(bm_frame, faces=bm_frame.faces)
    frame_mesh = bpy.data.meshes.new(f"{face}_Base_Scallop_Frame")
    bm_frame.to_mesh(frame_mesh)
    bm_frame.free()
    frame_mesh.update()
    frame_mesh.materials.append(mats["apartment_frame"])
    _link(frame_mesh, f"{face}_Base_Scallop_Frame")


def base_interior(mats):
    """Keep the ground hall open beneath the unified central void so the
    retail atrium opening reads cleanly through all floors."""
    return None


_ESCALATOR_SEQ = [0]


def _append_stair_steps(name, start, end, step_half_w, deck_t, mat):
    """Build horizontal treads and vertical risers along an escalator/stair
    run as one merged mesh, sitting cleanly on top of the inclined belt."""
    delta = end - start
    horiz = Vector((delta.x, delta.y, 0.0))
    run_len = horiz.length
    rise = delta.z
    if run_len < 1e-4 or abs(rise) < 1e-4:
        return None
    h_dir = horiz / run_len
    side = Vector((-h_dir.y, h_dir.x, 0.0)).normalized()
    up = Vector((0.0, 0.0, 1.0))
    n_steps = max(4, round(abs(rise) / 0.22))
    dz = rise / n_steps
    d_horiz = run_len / n_steps
    cos_a = max(0.3, run_len / max(1e-6, delta.length))
    belt_top_offset = (deck_t / 2.0) / cos_a
    step_h = abs(dz) + 0.08
    hl, hw, hh = d_horiz / 2.0, step_half_w, step_h / 2.0
    verts, faces = [], []
    for k in range(n_steps):
        t_mid = (k + 0.5) / n_steps
        t_top = (k + 1.0) / n_steps
        z_top = start.z + rise * t_top + belt_top_offset
        c = Vector((start.x + horiz.x * t_mid,
                    start.y + horiz.y * t_mid,
                    z_top - hh))
        base = len(verts)
        for vx, vy, vz in _CUBE_VERTS:
            p = c + h_dir * (vx * hl) + side * (vy * hw) + up * (vz * hh)
            verts.append((p.x, p.y, p.z))
        faces.extend(tuple(base + idx for idx in face) for face in _CUBE_FACES)
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(verts, [], faces)
    mesh.update()
    mesh.materials.append(mat)
    return _link(mesh, name)


def _extrude_profile_side(bm, origin, out_dir, side_dir, side_offset, half_thick,
                          pts_uz):
    """Extrude a 2D (u, z_rel) profile along `side_dir` by ±half_thick."""
    if len(pts_uz) < 3:
        return
    # Ensure CCW in (u, z)
    area = sum(pts_uz[i][0] * pts_uz[(i + 1) % len(pts_uz)][1]
               - pts_uz[(i + 1) % len(pts_uz)][0] * pts_uz[i][1]
               for i in range(len(pts_uz)))
    if area < 0:
        pts_uz = list(reversed(pts_uz))
    v_a, v_b = [], []
    for u, zr in pts_uz:
        p = origin + out_dir * u + Vector((0.0, 0.0, zr))
        v_a.append(bm.verts.new(p + side_dir * (side_offset - half_thick)))
        v_b.append(bm.verts.new(p + side_dir * (side_offset + half_thick)))
    try:
        bm.faces.new(v_a)
    except ValueError:
        pass
    try:
        bm.faces.new(list(reversed(v_b)))
    except ValueError:
        pass
    n = len(pts_uz)
    for i in range(n):
        j = (i + 1) % n
        try:
            bm.faces.new((v_a[i], v_a[j], v_b[j], v_b[i]))
        except ValueError:
            pass


def _append_escalator_newel(name, point, out_dir, side, normal, half_w, deck_t,
                            rail_h, trim, mats):
    """Add semicircular escalator newel ends (rounded balustrade + wraparound
    handrail loop) at the entry/exit of a run."""
    z_bot = (deck_t / 2.0) * normal.z
    z_top = (deck_t / 2.0 + rail_h) * normal.z
    r_arc = max(0.20, (z_top - z_bot) / 2.0)
    z_mid = (z_bot + z_top) / 2.0
    u_bot = (normal * (deck_t / 2.0)).dot(out_dir)
    u_top = (normal * (deck_t / 2.0 + rail_h)).dot(out_dir)
    u_arc = max(u_bot, u_top) + 0.55
    segs = 6

    # 1. Rounded balustrade newel (4 mm thinner & 5 mm inset to avoid coplanar z-fighting)
    u_bot_in = u_bot - 0.005
    u_top_in = u_top - 0.005
    bal_pts = [(u_bot_in, z_bot), (u_arc, z_bot)]
    for k in range(1, segs):
        ang = -math.pi / 2.0 + math.pi * k / segs
        bal_pts.append((u_arc + r_arc * math.cos(ang),
                        z_mid + r_arc * math.sin(ang)))
    bal_pts.extend([(u_arc, z_top), (u_top_in, z_top)])

    bm_bal = bmesh.new()
    for s in (-1, 1):
        _extrude_profile_side(bm_bal, point, out_dir, side,
                              s * (half_w - 0.12 - trim), 0.116, bal_pts)
    bmesh.ops.recalc_face_normals(bm_bal, faces=bm_bal.faces)
    bal_mesh = bpy.data.meshes.new(f"{name}_Balustrade_Newel")
    bm_bal.to_mesh(bal_mesh)
    bm_bal.free()
    bal_mesh.materials.append(mats["frame"])
    _link(bal_mesh, f"{name}_Balustrade_Newel")

    # 2. Wraparound semicircular handrail (4 mm clearance from balustrade newel)
    t_rail = 0.12
    gap = 0.004
    r_in = r_arc + gap
    r_out = r_in + t_rail
    u_ret = max(u_bot, u_arc - 0.35)
    hr_pts = [(u_top_in, z_top + gap), (u_arc, z_top + gap)]
    for k in range(1, segs + 1):
        ang = math.pi / 2.0 - math.pi * k / segs
        hr_pts.append((u_arc + r_in * math.cos(ang),
                       z_mid + r_in * math.sin(ang)))
    hr_pts.extend([
        (u_ret, z_bot - gap),
        (u_ret, z_bot - gap - t_rail),
        (u_arc, z_bot - gap - t_rail),
    ])
    for k in range(1, segs + 1):
        ang = -math.pi / 2.0 + math.pi * k / segs
        hr_pts.append((u_arc + r_out * math.cos(ang),
                       z_mid + r_out * math.sin(ang)))
    hr_pts.append((u_top_in, z_top + gap + t_rail))

    bm_hr = bmesh.new()
    for s in (-1, 1):
        _extrude_profile_side(bm_hr, point, out_dir, side,
                              s * (half_w - 0.12 - trim), 0.096, hr_pts)
    bmesh.ops.recalc_face_normals(bm_hr, faces=bm_hr.faces)
    hr_mesh = bpy.data.meshes.new(f"{name}_Handrail_Newel")
    bm_hr.to_mesh(hr_mesh)
    bm_hr.free()
    hr_mesh.materials.append(mats["core"])
    _link(hr_mesh, f"{name}_Handrail_Newel")


def base_escalator(name, start, end, mats, deck_t=0.30):
    """One escalator run, read as a flat inclined band rather than a tube: a
    thin belt deck with modelled horizontal steps/treads, two side balustrades
    with semicircular newel handrails, and a horizontal landing at each end so
    the run visibly meets the floor it serves. Shared by the hall escalators,
    the retail-atrium helix and the spine chain, so every run in the building
    is the same component. Each run's balustrades are nudged a hair inboard by
    a per-run step, so two flights meeting at a landing never share a side-face
    plane."""
    seq = _ESCALATOR_SEQ[0]
    _ESCALATOR_SEQ[0] += 1
    trim = (seq % 24) * 0.002
    lstep = (seq % 9) * 0.01
    start, end = Vector(start), Vector(end)
    delta = end - start
    horiz = Vector((delta.x, delta.y, 0.0))
    h_dir = horiz.normalized() if horiz.length > 1e-6 else Vector((1.0, 0.0, 0.0))
    side = Vector((-horiz.y, horiz.x, 0.0))
    if side.length < 1e-6:
        side = Vector((0.0, 1.0, 0.0))
    side.normalize()
    normal = delta.cross(side)
    normal.normalize()
    if normal.z < 0:
        normal = -normal
    half_w, rail_h = 0.80, 1.10
    slab_band(f"{name}_Belt", start, end, 2 * (half_w - trim - 0.02), deck_t,
              mats["core"])
    _append_stair_steps(f"{name}_Steps", start, end, half_w - 0.25 - trim,
                        deck_t, mats["slab"])
    for s in (-1, 1):
        edge = side * (s * (half_w - 0.12 - trim))
        base = edge + normal * (deck_t / 2 + rail_h / 2)
        slab_band(f"{name}_Balustrade", start + base, end + base, 0.24, rail_h,
                  mats["frame"])
        top = edge + normal * (deck_t / 2 + rail_h + 0.06)
        slab_band(f"{name}_Handrail", start + top, end + top, 0.20, 0.12,
                  mats["core"])
    for tag, point, step in (("Bottom", start, -1.0), ("Top", end, 1.0)):
        _append_escalator_newel(
            f"{name}_{tag}", point, h_dir * step, side, normal, half_w,
            deck_t, rail_h, trim, mats)
        far = Vector(point) + side * 0.0 + h_dir * ((1.4 + lstep) * step)
        # A run that starts between the cores must not bury its landing in the
        # concrete, so clamp the extension to the core-free central zone.
        if abs(point.x) <= CORE_INNER + 0.01:
            limit = CORE_INNER - 0.1
            far.x = max(-limit, min(limit, far.x))
        # Pull the landing's storey-line cap back by the same per-run step, so
        # the two flights that meet at a turn do not share a cap plane.
        p0 = Vector(point) + h_dir * trim
        lw = 2 * half_w - (0.02 if tag == "Bottom" else 0.005)
        slab_band(f"{name}_Landing_{tag}", p0, far, lw, 0.14,
                  mats["frame"])


def base_escalators(mats):
    """Escalator entries from the ground hall up to the suspended first mall
    plate. Each entry is a switchback of two one-storey flights at the real
    ~30-degree pitch, so every run is about one storey long and nothing spans
    the hall."""
    run = MALL_H / math.tan(math.radians(FLIGHT_ANGLE))
    step = 2 * 1.7 + 0.6
    for index, (start, (dx, dy)) in enumerate(ESCALATOR_ENTRIES):
        p0 = Vector((start[0], start[1], 0.5))
        d = Vector((dx, dy, 0.0)).normalized()
        side = Vector((-d.y, d.x, 0.0))
        if side.x * start[0] < 0.0:
            side = -side
        p1 = p0 + d * run + Vector((0.0, 0.0, MALL_H))
        base_escalator(f"Stack_Base_Escalator_Up_{index}_A", p0, p1, mats)
        p2 = p1 + side * step
        p3 = p2 - d * run + Vector((0.0, 0.0, MALL_H))
        base_escalator(f"Stack_Base_Escalator_Up_{index}_B", p2, p3, mats)


def mall_escalators(mats):
    """The retail atrium climbs as one rectangular helix: a run hugs each face
    of the ring, each rising one storey at a real ~30-degree escalator pitch, and
    the four runs of a loop carry the route round and up, so from above it reads
    as a "回" spiralling to the mall top. Every run stays on the ring plate
    beside the opening, never across it, so the route is always inside the room
    rather than over the draughty void."""
    levels = [z for z in storey_levels()
              if LEVEL_MALL_FIRST <= z <= LEVEL_BASE
              and z not in REFUGE_DROP_LEVELS]
    half = MALL_H / math.tan(math.radians(FLIGHT_ANGLE)) / 2.0
    legs = (
        ((-half, -MALL_HELIX_Y), (half, -MALL_HELIX_Y)),
        ((MALL_HELIX_X, -half), (MALL_HELIX_X, half)),
        ((half, MALL_HELIX_Y), (-half, MALL_HELIX_Y)),
        ((-MALL_HELIX_X, half), (-MALL_HELIX_X, -half)),
    )
    for i in range(len(levels) - 1):
        z0, z1 = levels[i], levels[i + 1]
        (x0, y0), (x1, y1) = legs[i % 4]
        base_escalator(f"Stack_Mall_Escalator_{i}",
                       (x0, y0, z0), (x1, y1, z1), mats)


def spine_escalators(mats):
    """The public route above the retail base: paired side-by-side up/down
    escalators spanning the 14 m short edge (Y in [-SPINE_HALF_Y, +SPINE_HALF_Y])
    of the central void on every storey. Both ends land squarely on the North
    and South floor slab edges (no floating runs), and each pair sits side by
    side so visitors on either edge can go up or down. Inside the two apartment
    void bands (VOIDS), the pair shifts into the enclosed half of the shaft."""
    levels = [REFUGE_DECK_LEVELS[0]] + [
        z for z in storey_levels()
        if z > LEVEL_BASE and z not in REFUGE_DROP_LEVELS
    ]
    y_edge = SPINE_HALF_Y
    pair_half_gap = 1.0  # 1.60 m outer width each -> 0.40 m clear gap between

    for i in range(len(levels) - 1):
        z0, z1 = levels[i], levels[i + 1]
        z_mid = (z0 + z1) / 2.0
        if VOID_LOW_Z0 <= z_mid <= VOID_LOW_Z1:
            x_pair = 6.0   # stay strictly in enclosed east half (x > -2.5)
        elif VOID_HIGH_Z0 <= z_mid <= VOID_HIGH_Z1:
            x_pair = -6.0  # stay strictly in enclosed west half (x < +2.5)
        else:
            x_pair = 0.0   # centered cleanly in the 30 m void

        is_refuge_gap = (z1 - z0) > 6.0
        deck_t = 0.42 if is_refuge_gap else 0.30
        tag = f"Stack_Spine_Escalator_{i}_Refuge" if is_refuge_gap else f"Stack_Spine_Escalator_{i}"

        # Side-by-side criss-cross pair:
        #   A (west): South slab edge -> North slab edge
        #   B (east): North slab edge -> South slab edge
        xa = x_pair - pair_half_gap
        xb = x_pair + pair_half_gap
        base_escalator(f"{tag}_A", (xa, -y_edge, z0), (xa, y_edge, z1),
                       mats, deck_t=deck_t)
        base_escalator(f"{tag}_B", (xb, y_edge, z0), (xb, -y_edge, z1),
                       mats, deck_t=deck_t)


def room_light_state(zc):
    """Zone colour temperature of one room ceiling panel: cool daylight in the
    office zone, warm light in both upper apartment zones."""
    return "warm" if zc > LEVEL_APARTMENT else "daylight"


def is_refuge(zc):
    """True for a storey inside one of the open refuge bands. Storey levels are
    storey tops, so the refuge storey's top sits on the band's upper edge."""
    return any(z0 < zc <= z1 for z0, z1 in REFUGES)


def _floor_suite_spans(x_min, x_max, min_w, max_w, snap, rng):
    """Partition a floor span into realistic contiguous suites/apartments."""
    cuts = [x_min]
    cur = x_min
    while x_max - cur > max_w:
        rem = x_max - cur
        if rem <= 2 * min_w:
            mid = cur + round((rem / 2) / snap) * snap
            if cur + snap <= mid <= x_max - snap:
                cuts.append(mid)
            break
        hi = min(max_w, rem - min_w)
        w = round(rng.uniform(min_w, hi) / snap) * snap
        w = max(min_w, min(hi, w))
        cur += w
        cuts.append(cur)
    cuts.append(x_max)
    return list(zip(cuts[:-1], cuts[1:]))


def _pick_floor_groups(count, total_groups, usage, rng):
    """Pick `count` distinct group indices for one floor, balanced across the
    full circuit pool so every group is used evenly and never repeats on the
    same floor."""
    order = list(range(total_groups))
    rng.shuffle(order)
    order.sort(key=lambda g: usage[g])
    chosen = order[:count]
    rng.shuffle(chosen)
    for g in chosen:
        usage[g] += 1
    return chosen


def room_ceiling_lights(mats):
    """A grid of lit panel lights on the ceiling of every office and apartment
    storey. Office ceilings take cool daylight (32 circuits) and both apartment
    zones take warm light (32 circuits); every floor is partitioned into
    multiple independent north/south suites or apartment units so real scenes
    can switch realistic subsets per floor while keeping unlit diffusers white.
    Panels are clipped around the cores, the central public shaft and the two
    apartment voids, and merged into one object per circuit. The open refuge
    storeys take no ceiling lights: their open-air gardens are lit by the track
    lamps instead."""
    slab_half = WIDTH / 2 + FACADE - GLASS_BACK - GLASS_T
    slab_half_y = DEPTH / 2 + FACADE - GLASS_BACK - GLASS_T
    half = ROOM_LIGHT_W / 2
    xs, x = [], -slab_half + ROOM_LIGHT_CLEAR + half
    while x <= slab_half - ROOM_LIGHT_CLEAR - half:
        xs.append(x)
        x += ROOM_LIGHT_PITCH
    ys, y = [], -slab_half_y + ROOM_LIGHT_CLEAR + half
    while y <= slab_half_y - ROOM_LIGHT_CLEAR - half:
        ys.append(y)
        y += ROOM_LIGHT_PITCH
    x_min, x_max = xs[0] - half, xs[-1] + half
    group_counts = {
        "daylight": OFFICE_LIGHT_GROUPS,
        "warm": APARTMENT_LIGHT_GROUPS,
    }
    boxes = {
        (state, g): []
        for state, n in group_counts.items()
        for g in range(1, n + 1)
    }
    usage = {state: [0] * n for state, n in group_counts.items()}
    rng = random.Random(LIGHT_GROUP_SEED)
    for zc in storey_levels():
        if zc <= LEVEL_BASE or is_refuge(zc):
            continue
        # A dropped refuge plate is no ceiling: the storey below it is part of
        # the open refuge, so it takes no panel grid (no floating fixtures).
        if zc in REFUGE_DROP_LEVELS:
            continue
        z = zc - 0.15 - ROOM_LIGHT_H / 2
        state = room_light_state(zc)
        if state == "daylight":
            min_w, max_w, snap = 15.0, 27.5, 2.5
            side_spans = {
                side: _floor_suite_spans(x_min, x_max, min_w, max_w, snap, rng)
                for side in (0, 1)
            }
            end_y_spans = None
        else:
            # Snap apartment suite boundaries to the exact mullion-aligned
            # partition walls so lighting circuits align cleanly with individual
            # enclosed apartment rooms.
            ns_bounds = [-WIDTH / 2.0] + _apartment_ns_wall_coords() + [WIDTH / 2.0]
            ew_bounds = [-APARTMENT_CORRIDOR_Y] + _apartment_ew_wall_coords() + [APARTMENT_CORRIDOR_Y]
            side_spans = {
                side: _apartment_suite_spans(ns_bounds, 2, 4, rng)
                for side in (0, 1)
            }
            end_y_spans = {
                side: _apartment_suite_spans(ew_bounds, 1, 2, rng)
                for side in (2, 3)
            }
        # Collect active panels per (side, span_index) so only occupied suites
        # consume circuit slots on this floor.
        suite_panels = {}
        for px in xs:
            for py in ys:
                in_core = (abs(px) - half < CORE_X + CORE_WIDTH / 2
                           and abs(py) - half < CORE_DEPTH / 2)
                # The central public shaft is open air between the cores, so no
                # panel sits over it either.
                in_shaft = (abs(px) < SPINE_HALF_X + half
                            and abs(py) < SPINE_HALF_Y + half)
                # A storey whose ceiling faces an apartment void takes no lights
                # in the opening; the void is open air the full depth, and its
                # top plate is the ceiling of an open storey too.
                in_void = any(
                    x0 - half < px < x1 + half and z0 <= zc <= z1
                    for x0, x1, z0, z1 in VOIDS)
                if in_core or in_shaft or in_void:
                    continue
                if end_y_spans is not None and abs(px) >= APARTMENT_END_CORRIDOR_X and abs(py) < APARTMENT_CORRIDOR_Y:
                    side = 2 if px > 0.0 else 3
                    spans = end_y_spans[side]
                    coord = py
                else:
                    side = 1 if py >= 0.0 else 0
                    spans = side_spans[side]
                    coord = px
                span_idx = len(spans) - 1
                for idx, (ca, cb) in enumerate(spans):
                    if ca <= coord <= cb:
                        span_idx = idx
                        break
                suite_panels.setdefault((side, span_idx), []).append((px, py))
        keys = sorted(suite_panels.keys())
        chosen = _pick_floor_groups(len(keys), group_counts[state],
                                    usage[state], rng)
        for suite_key, group_idx in zip(keys, chosen):
            bucket = boxes[(state, group_idx + 1)]
            for px, py in suite_panels[suite_key]:
                bucket.append(((px, py, z),
                               (ROOM_LIGHT_W, ROOM_LIGHT_W, ROOM_LIGHT_H)))
    for (state, g), items in boxes.items():
        if items:
            merged_boxes(
                f"Stack_Room_Lights_{state.capitalize()}_G{g:02d}",
                items,
                mats[f"light_{state}_g{g:02d}"],
            )


def mall_ceiling_lights(mats):
    """A continuous luminous ceiling ring on every mall storey, following the
    ring slab around the atrium: one bright, fully lit object per floor."""
    slab_half = WIDTH / 2 + FACADE - GLASS_BACK - GLASS_T
    slab_half_y = DEPTH / 2 + FACADE - GLASS_BACK - GLASS_T
    inner, inner_y = slab_half - MALL_GLOW_CLEAR, slab_half_y - MALL_GLOW_CLEAR
    depth = 2 * inner_y
    items = []
    for zc in storey_levels():
        if zc >= LEVEL_BASE:
            break
        if zc < LEVEL_MALL_FIRST:
            continue
        if zc in REFUGE_DROP_LEVELS:
            continue
        z = zc - 0.15 - ROOM_LIGHT_H / 2
        for sx in (-1, 1):
            items.append(((sx * (MALL_VOID_X + inner) / 2, 0, z),
                          (inner - MALL_VOID_X, depth, ROOM_LIGHT_H)))
        for sy in (-1, 1):
            items.append(((0, sy * (MALL_VOID_Y + inner_y) / 2, z),
                          (2 * MALL_VOID_X, inner_y - MALL_VOID_Y,
                           ROOM_LIGHT_H)))
    merged_boxes("Stack_Mall_Ceiling_Lights", items, mats["glow"])


def band_diagrid(face, z0, z1, mats):
    """Diamond diagrid lattice over glazing, one diamond row per storey so the
    diamond crossings land on the floor plates. The horizontal pitch matches the
    storey height to keep the diamonds square."""
    length = face_geom(face)[3]
    span = WIDTH if face in ("N", "S") else DEPTH
    panel(f"{face}_Diagrid_Glass", face, -span / 2, span / 2, z0, z1,
          GLASS_OUT, 0.12, mats["glass_cool"],
          shift_z=face_pad(face, 0.0, 0.006),
          inner_mat=mats["glass_inner"])
    nz = max(1, sum(1 for z in storey_levels() if z0 < z <= z1))
    dz = (z1 - z0) / nz
    nu = max(1, round(length / dz))
    du = length / nu
    m = FRAME_DEPTH / 2
    for i in range(nu):
        for j in range(nz):
            u0 = -length / 2 + i * du
            u1 = u0 + du
            za = z0 + j * dz
            zb = za + dz
            um, zm = (u0 + u1) / 2, (za + zb) / 2
            beamf(f"{face}_Diagrid", face, u0, zm, um, zb, m, mats["frame"],
                  DIAGRID_OUT)
            beamf(f"{face}_Diagrid", face, um, zb, u1, zm, m, mats["frame"],
                  DIAGRID_OUT)
            beamf(f"{face}_Diagrid", face, u1, zm, um, za, m, mats["frame"],
                  DIAGRID_OUT)
            beamf(f"{face}_Diagrid", face, um, za, u0, zm, m, mats["frame"],
                  DIAGRID_OUT)


def band_garden(face, z0, z1, mats):
    """D-zone office band: the same diamond diagrid lattice as the band above —
    the cross pattern runs on through the zone rather than a fork-column
    colonnade — with a sparse, recessed planting behind the glass so the band
    still reads as a garden."""
    band_diagrid(face, z0, z1, mats)
    length = face_geom(face)[3]
    rng = random.Random(4200 + FACES.index(face))
    m = max(1, round(length / 16))
    for i in range(m):
        u = -length / 2 + (i + 0.5) * length / m
        h = rng.uniform(2.5, (z1 - z0) * 0.4)
        beam(f"{face}_Garden_Trunk", face_point(face, u, z0, -1.6),
             face_point(face, u, z0 + 1.2 + h, -1.6), 0.16, mats["trunk"])
        sphere(f"{face}_Garden_Canopy",
               face_point(face, u, z0 + 2.0 + h, -1.6),
               rng.uniform(1.1, 1.8), mats["foliage"])


def band_fins(face, z0, z1, mats):
    """Tall vertical fins, flat in the shared facade plane."""
    length = face_geom(face)[3]
    span = WIDTH if face in ("N", "S") else DEPTH
    panel(f"{face}_Fins_Glass", face, -span / 2, span / 2, z0, z1,
          GLASS_OUT, 0.12, mats["glass_cool"],
          shift_z=face_pad(face, 0.0, 0.006),
          inner_mat=mats["glass_inner"])
    n = max(2, round(length / 1.1))
    for i in range(n + 1):
        u = -length / 2 + i * length / n
        panel(f"{face}_Fin", face, u - 0.09, u + 0.09, z0, z1,
              FIN_OUT, MULLION_D, mats["fin"], pad_z=face_pad(face, 0.022))



# Upper apartment band: a fine vertical-strip curtain wall after the Abeno
# Harukas reference. Narrow panes on the shared mullion module, a transom at
# every floor and at each storey's lower-quarter vision/spandrel split, over a
# dark glass skin so the band reads as vertical strips rather than long
# horizontal bands. Every frame line is a thin blade with real depth, matching
# the fins band, rather than a flat line on the facade plane.
APARTMENT_SPLIT = 0.25


def window_wall(face, u0, u1, z0, z1, mats, prefix, holes=()):
    """One run of the apartment-band curtain wall: narrow vertical panes on the
    shared mullion module, dark vision glass over a light blue spandrel in each
    storey's lower quarter, a transom at every floor line and spandrel split,
    and fine vertical mullions through all floors."""
    # A hole may belong to a void that lies above or below this band, so clip
    # every hole to the band's own height first; otherwise the mullion skip
    # would run a pane a whole storey past the band top and leave a stray frame
    # standing in the open refuge above it.
    holes = [(a, b, max(c, z0), min(d, z1)) for a, b, c, d in holes
             if max(c, z0) < min(d, z1)]
    levels = [z0] + [z for z in storey_levels() if z0 < z <= z1]
    if levels[-1] < z1:
        levels.append(z1)
    spans = list(zip(levels, levels[1:]))
    spandrel_spans = [(a, a + (b - a) * APARTMENT_SPLIT) for a, b in spans]
    cuts = sorted({round(z, 3) for z in levels}
                  | {round(s, 3) for _, s in spandrel_spans})
    # Curtain-wall skin, split at every floor and spandrel line: dark vision
    # glass above, a light blue spandrel panel in the lower quarter. No solid
    # masonry backing.
    for a, b, c, d in rects_outside(u0, u1, z0, z1, holes):
        zs = [c] + [z for z in cuts if c < z < d] + [d]
        for zc0, zc1 in zip(zs, zs[1:]):
            mid = (zc0 + zc1) / 2
            if any(s0 <= mid <= s1 for s0, s1 in spandrel_spans):
                panel(f"{face}_{prefix}_Spandrel", face, a, b, zc0, zc1,
                      GLASS_OUT, GLASS_D, mats["spandrel"],
                      shift_z=face_pad(face, 0.0, 0.006))
            else:
                panel(f"{face}_{prefix}_Glass", face, a, b, zc0, zc1,
                      GLASS_OUT, GLASS_D, mats["glass_dark"],
                      shift_z=face_pad(face, 0.0, 0.006),
                      inner_mat=mats["glass_inner"])
    nu = max(1, round((u1 - u0) / APARTMENT_MULLION_SPACING))
    du = (u1 - u0) / nu
    # Fine vertical mullions on the pane module, unbroken through all floors.
    for m in range(nu + 1):
        u = u0 + m * du
        skip = sorted((c, d) for a, b, c, d in holes if a < u < b)
        for za, zb in u_intervals(z0, z1, skip):
            panel(f"{face}_{prefix}_Mullion", face, u - FRAME_BLADE_W / 2,
                  u + FRAME_BLADE_W / 2, za, zb, MULLION_OUT, MULLION_D,
                  mats["apartment_frame"], pad_z=face_pad(face, 0.006))
    # A transom at every floor line and at each storey's lower-quarter
    # vision/spandrel split. The bars are cut where the void opening is, its
    # bottom edge included, so each tower half closes its own frame ring rather
    # than sharing one bar across the slot. Only the void's head stays unbroken,
    # where the two halves meet again above the opening.
    for zb in cuts:
        cut = [(a, b) for a, b, c, d in holes if c <= zb < d]
        for a, b in u_intervals(u0, u1, cut):
            za, zc = bar_span(zb, z0, z1, FRAME_BLADE_W, SEAM)
            panel(f"{face}_{prefix}_Transom", face, a, b, za, zc,
                  TRANSOM_OUT, TRANSOM_D, mats["apartment_frame"],
                  pad_u=face_pad(face, 0.012, 0.004),
                  pad_z=face_pad(face, 0.012, 0.004))


def band_brick(face, z0, z1, mats, holes=()):
    """Upper apartment band: one run of the shared curtain-wall component over
    the whole face, cut around the two apartment voids."""
    # The facade ends exactly on its last mullion, so the grid and the skin are
    # laid on the building dimension, not the corner-extended face length.
    span = WIDTH if face in ("N", "S") else DEPTH
    window_wall(face, -span / 2, span / 2, z0, z1, mats, "Brick", holes)


# The two apartment voids are open notches cut between each core and the public
# shaft: their outer edge is the core's concrete face and their inner edge opens
# straight into the shaft, so no lining wall is built. The core's X-braces read
# on the exposed face inside each void, and the escalator chain passes through.


def chevron_face(face, u0, u1, z0, z1, mats, prefix, outer, corner_start=False):
    """Abeno Harukas-style perimeter chevrons: complete upward chevrons with both
    feet on the lower chord and the apex on the upper chord, one boundary post
    per group, and a top and bottom chord. Group count follows the span at the
    fixed ~12 m spacing, so it changes with the face width. The first post is
    skipped when the band wraps a corner, where the previous face's last post
    already stands."""
    width = u1 - u0
    groups = max(1, int(width / CHEVRON_SPACING + 0.5))
    step = width / groups
    post_r, diag_r, chord_r = (CHEVRON_POST_W / 2, CHEVRON_DIAG_W / 2,
                               CHEVRON_CHORD_W / 2)

    def member(name, ua, za, ub, zb, radius):
        off = outer - radius
        start = face_point(face, ua, za, off)
        end = face_point(face, ub, zb, off)
        beam(f"{face}_{prefix}_{name}", start, end, radius, mats["steel"])

    # Round tubes, as in the Abeno band trusses: flat members all share the
    # facade plane and their coincident faces z-fight where they overlap at a
    # joint, which round sections avoid.
    # Post end caps are pulled a little off the storey lines, so they never share
    # a plane with the brick glass, mullions and transoms at the floor above and
    # below (which would z-fight); the depth-side posts are pulled a little more
    # than the front/back ones so the two posts that meet at a corner also do not
    # share a cap plane.
    inset = 0.10 if face in ("E", "W") else 0.05
    pz0, pz1 = z0 + inset, z1 - inset
    for k in range(0 if corner_start else 1, groups + 1):
        u = u0 + k * step
        member("Post", u, pz0, u, pz1, post_r)
    for k in range(groups):
        f0 = u0 + k * step
        f1 = f0 + step / 2
        f2 = f0 + step
        member("Diag", f0, z0, f1, z1, diag_r)
        member("Diag", f1, z1, f2, z0, diag_r)
    for z in (z0, z1):
        member("Chord", u0, z, u1, z, chord_r)


def refuge_belt_trusses(mats):
    """An Abeno Harukas-style chevron belt truss in the storey directly above
    each refuge garden deck, so the garden sits under a structural band.
    Wrapped on all four faces and recessed behind the curtain wall, so the truss
    reads through the glass of the band below, which runs on over it unbroken."""
    for z0, deck in zip(REFUGE_TRUSS_BOTTOMS, REFUGE_BELT_TOPS):
        for face in FACES:
            span = WIDTH if face in ("N", "S") else DEPTH
            chevron_face(face, -span / 2, span / 2, z0, deck, mats,
                         f"Refuge_Belt_{int(deck)}", FACADE - TRUSS_INSET)


def sky_garden(name, z, mats, plates, trees):
    """A planted deck on an open plate: a lawn inside a perimeter running track,
    with a scatter of trees, so the refuge storeys and the roof all read as
    gardens. `plates` are the (x0, x1, y0, y1) floor areas of the deck."""
    hx = WIDTH / 2 + FACADE - GLASS_BACK - GLASS_T - GARDEN_MARGIN
    hy = DEPTH / 2 + FACADE - GLASS_BACK - GLASS_T - GARDEN_MARGIN
    for x0, x1, y0, y1 in plates:
        cube(f"{name}_Lawn", ((x0 + x1) / 2, (y0 + y1) / 2, z),
             (x1 - x0, y1 - y0, 0.10), mats["lawn"])
    tx, ty = hx - TRACK_INSET, hy - TRACK_INSET
    for side, (px, py, dx, dy) in {
            "N": (0, ty - TRACK_W / 2, 2 * tx, TRACK_W),
            "S": (0, -(ty - TRACK_W / 2), 2 * tx, TRACK_W),
            "E": (tx - TRACK_W / 2, 0, TRACK_W, 2 * (ty - TRACK_W)),
            "W": (-(tx - TRACK_W / 2), 0, TRACK_W, 2 * (ty - TRACK_W)),
    }.items():
        cube(f"{name}_Track_{side}", (px, py, z + 0.06), (dx, dy, 0.10),
             mats["track"])
    # Street lamps along the inner edge of the running track, centred in each
    # spacing segment so the corner lamps of two sides never double up. Small
    # brown park benches sit at the midpoints between adjacent lamps (facing
    # inward toward the lawn), so benches and lamps never overlap.
    lamp_x = tx - TRACK_W - LAMP_INSET
    lamp_y = ty - TRACK_W - LAMP_INSET
    bench_wood_boxes = []
    bench_leg_boxes = []
    bench_l, bench_d = 1.8, 0.52
    seat_h, seat_t = 0.44, 0.06
    back_h, back_t = 0.42, 0.06
    bench_inset = 0.20
    z_lawn_top = z + 0.05
    for half, fixed, along_x in ((tx, lamp_y, True), (tx, -lamp_y, True),
                                 (ty, lamp_x, False), (ty, -lamp_x, False)):
        n = max(1, int(2 * half / LAMP_SPACING))
        seg = 2 * half / n
        for i in range(n):
            u = -half + (i + 0.5) * seg
            px, py = (u, fixed) if along_x else (fixed, u)
            beam(f"{name}_Lamp_Post", (px, py, z - 0.1),
                 (px, py, z + LAMP_H), LAMP_POLE_R, mats["dark"])
            sphere(f"{name}_Lamp_Head", (px, py, z + LAMP_H), LAMP_HEAD_R,
                   mats["light_warm"])
        inward = -1.0 if fixed > 0 else 1.0
        for i in range(1, n):
            u = -half + i * seg
            if along_x:
                bx, by = u, fixed + inward * bench_inset
            else:
                bx, by = fixed + inward * bench_inset, u
            if not any(x0 + 0.4 < bx < x1 - 0.4 and y0 + 0.4 < by < y1 - 0.4
                       for x0, x1, y0, y1 in plates):
                continue
            z_seat = z_lawn_top + seat_h - seat_t / 2.0
            z_back = z_lawn_top + seat_h + back_h / 2.0
            leg_h = seat_h - seat_t
            z_leg = z_lawn_top + leg_h / 2.0
            if along_x:
                bench_wood_boxes.append(((bx, by, z_seat),
                                         (bench_l, bench_d, seat_t)))
                bench_wood_boxes.append(
                    ((bx, by - inward * (bench_d / 2.0 - back_t / 2.0), z_back),
                     (bench_l, back_t, back_h)))
                for dx in (-(bench_l / 2.0 - 0.16), bench_l / 2.0 - 0.16):
                    bench_leg_boxes.append(((bx + dx, by, z_leg),
                                            (0.08, bench_d - 0.08, leg_h)))
            else:
                bench_wood_boxes.append(((bx, by, z_seat),
                                         (bench_d, bench_l, seat_t)))
                bench_wood_boxes.append(
                    ((bx - inward * (bench_d / 2.0 - back_t / 2.0), by, z_back),
                     (back_t, bench_l, back_h)))
                for dy in (-(bench_l / 2.0 - 0.16), bench_l / 2.0 - 0.16):
                    bench_leg_boxes.append(((bx, by + dy, z_leg),
                                            (bench_d - 0.08, 0.08, leg_h)))
    if bench_wood_boxes:
        merged_boxes(f"{name}_Benches", bench_wood_boxes, mats["bench_wood"])
    if bench_leg_boxes:
        merged_boxes(f"{name}_Bench_Legs", bench_leg_boxes, mats["desk_metal"])
    rng = random.Random(7100 + int(z))
    placed = 0
    for _ in range(trees * 8):
        if placed >= trees:
            break
        px = rng.uniform(-hx + 3, hx - 3)
        py = rng.uniform(-hy + 3, hy - 3)
        if abs(px) < CORE_X + CORE_WIDTH / 2 + 1 and abs(py) < CORE_DEPTH / 2 + 1:
            continue
        if abs(px) < SPINE_HALF_X + 1.5 and abs(py) < SPINE_HALF_Y + 1.5:
            continue
        if not any(x0 < px < x1 and y0 < py < y1 for x0, x1, y0, y1 in plates):
            continue
        # A tall tree: it grows up through the truss storey toward the ceiling
        # three storeys above, stopping under the 15 m ceiling.
        height = rng.uniform(6.0, TREE_MAX_H)
        r = rng.uniform(1.4, 1.8)
        trunk_top = z + height - 1.7 * r
        beam(f"{name}_Trunk", (px, py, z - 0.25), (px, py, trunk_top),
             0.14 + height * 0.012, mats["trunk"])
        sphere(f"{name}_Canopy", (px, py, trunk_top + r * 0.6), r,
               mats["foliage"])
        placed += 1


def refuge_gardens(mats):
    """All four refuge decks are planted sky gardens around the unified central
    escalator void, so the escalators pass cleanly through every lawn deck
    just as they do through the structural floor plates."""
    hx = WIDTH / 2 + FACADE - GLASS_BACK - GLASS_T - GARDEN_MARGIN
    hy = DEPTH / 2 + FACADE - GLASS_BACK - GLASS_T - GARDEN_MARGIN
    vx, vy = SPINE_HALF_X + 0.02, SPINE_HALF_Y + 0.02
    garden_ring = ((vx, hx, -hy, hy), (-hx, -vx, -hy, hy),
                   (-vx, vx, vy, hy), (-vx, vx, -hy, -vy))
    sky_garden("Stack_Refuge_Mall_Garden", REFUGE_DECK_LEVELS[0] + 0.14, mats,
               garden_ring, trees=12)
    sky_garden("Stack_Refuge_Office_Garden", REFUGE_DECK_LEVELS[1] + 0.14, mats,
               garden_ring, trees=14)
    sky_garden("Stack_Refuge_Apartment_Garden", REFUGE_DECK_LEVELS[2] + 0.14,
               mats, garden_ring, trees=16)
    sky_garden("Stack_Refuge_Apartment_Mid_Garden", REFUGE_DECK_LEVELS[3] + 0.14,
               mats, garden_ring, trees=16)


def band_roof(mats):
    """The top plate is the planted City Plaza roof, inside the glazed crown:
    the same deck as the refuges, so the building is crowned by a garden."""
    hx = WIDTH / 2 + FACADE - GLASS_BACK - GLASS_T - GARDEN_MARGIN
    hy = DEPTH / 2 + FACADE - GLASS_BACK - GLASS_T - GARDEN_MARGIN
    sky_garden("Stack_Roof", LEVEL_ROOF + 0.14, mats, ((-hx, hx, -hy, hy),),
               trees=14)


def band_refuge(face, z0, z1, mats, holes=()):
    """A fully open refuge storey: no facade at all, so the floor plates and the
    cores read straight through and the block above appears lifted off the block
    below. The plates themselves come from the storey program."""


BAND_BUILDERS = {
    "base": band_base,
    "refuge": band_refuge,
    "diagrid": band_diagrid,
    "garden": band_garden,
    "fins": band_fins,
    "brick": band_brick,
}


# ---------------------------------------------------------------------------
# Interior (the public route and its gardens) and site
# ---------------------------------------------------------------------------

# The perimeter columns engaged by the outriggers: chunky columns near the E/W
# facade, full height, aligned with the cores' depth; the outriggers connect the
# cores to them at the open refuge levels, so the frame shares the overturning.
OUTRIGGER_COL_W = 2.4
OUTRIGGER_COL_X = WIDTH / 2 - 3.0
OUTRIGGER_COL_Y = CORE_DEPTH / 2
OUTRIGGER_LEVELS = REFUGE_FLOOR_LEVELS


def core_bracing(mats):
    """Giant spatial X-braces between the two service cores: four diagonals per
    bay, each running from a corner of one core's face to the diagonally
    opposite corner of the other, so the bracing uses the cores' full depth and
    reads as an X in plan, in elevation and from the side alike. The ends run
    CORE_BRACE_W into each core, so the members meet the concrete in a solid
    connection rather than only touching the inner corner. The members are
    diagonals only — they need no floor plate — so the escalator chain climbs
    the public shaft between them, weaving past the X rather than being
    displaced by it."""
    x = CORE_INNER + CORE_BRACE_W
    y = CORE_DEPTH / 2 - CORE_BRACE_W
    pairs = (
        ("A", (-x, -y), (x, y)),
        ("B", (-x, y), (x, -y)),
        ("C", (x, -y), (-x, y)),
        ("D", (x, y), (-x, -y)),
    )
    for index, (z0, z1) in enumerate(CORE_BRACE_BAYS):
        for tag, (sx, sy), (ex, ey) in pairs:
            brace(f"Stack_Core_Brace_{index}_{tag}",
                  (sx, CORE_Y + sy, z0), (ex, CORE_Y + ey, z1),
                  CORE_BRACE_W, CORE_BRACE_D, mats["steel"])


def outrigger_columns(mats):
    """Perimeter columns engaged by the outriggers: four chunky columns near the
    E/W facade, full height, aligned with the cores' depth."""
    for sx in (-1, 1):
        for sy in (-1, 1):
            cube("Stack_Outrigger_Column",
                 (sx * OUTRIGGER_COL_X, sy * OUTRIGGER_COL_Y, LEVEL_ROOF / 2),
                 (OUTRIGGER_COL_W, OUTRIGGER_COL_W, LEVEL_ROOF), mats["steel"])


def outrigger_trusses(mats):
    """Horizontal trusses at the refuge levels connecting each core to its
    adjacent perimeter column, so the columns share the overturning: a top and
    bottom chord with an X of diagonals between them, one truss per side."""
    x0 = CORE_X + CORE_WIDTH / 2        # core outer face
    x1 = OUTRIGGER_COL_X                # column centre
    for level in OUTRIGGER_LEVELS:
        truss_h = APARTMENT_H if level >= LEVEL_APARTMENT else OFFICE_H
        for sx in (-1, 1):
            for sy in (-1, 1):
                y = sy * OUTRIGGER_COL_Y
                cube("Stack_Outrigger_Chord",
                     (sx * (x0 + x1) / 2, y, level),
                     (x1 - x0, 0.8, 0.8), mats["steel"])
                cube("Stack_Outrigger_Chord",
                     (sx * (x0 + x1) / 2, y, level + truss_h),
                     (x1 - x0, 0.8, 0.8), mats["steel"])
                brace("Stack_Outrigger_Diag",
                      (sx * x0, y, level), (sx * x1, y, level + truss_h),
                      0.5, 0.5, mats["steel"])
                brace("Stack_Outrigger_Diag",
                      (sx * x0, y, level + truss_h), (sx * x1, y, level),
                      0.5, 0.5, mats["steel"])


def merge_intervals(intervals):
    """Merge overlapping (a, b) spans into a sorted, disjoint list."""
    out = []
    for a, b in sorted(intervals):
        if out and a <= out[-1][1]:
            out[-1] = (out[-1][0], max(out[-1][1], b))
        else:
            out.append((a, b))
    return out


def plate_with_holes(name, x0, x1, y0, y1, z, holes, mat, thick=0.28,
                     cast_shadow=True, ceiling_mat=None):
    """Build one floor plate as the big rectangle minus rectangular holes. The
    plate is cut into x-strips, and each strip into the y-intervals left by the
    holes covering it, so the public shaft and the two apartment voids stay
    open."""
    xs = sorted({x0, x1} | {a for a, _, _, _ in holes}
                | {b for _, b, _, _ in holes})
    for a, b in zip(xs, xs[1:]):
        xc = (a + b) / 2
        spans = merge_intervals([(c, d) for hx0, hx1, c, d in holes
                                 if hx0 + 1e-6 < xc < hx1 - 1e-6])
        for c, d in u_intervals(y0, y1, spans):
            obj = cube(name, ((a + b) / 2, (c + d) / 2, z),
                       (b - a, d - c, thick), mat, cast_shadow=cast_shadow)
            if ceiling_mat is not None:
                assign_ceiling_underside(obj, ceiling_mat)


def add_interior(mats):
    """Two service cores on the long axis, braced on their inner faces, and one
    plate per storey. The public shaft between the cores and the two apartment
    voids are cut out of every plate above the mall, so the escalator chain has
    a continuous vertical street to climb."""
    for side in (-1, 1):
        cube("Stack_Core_West" if side < 0 else "Stack_Core_East",
             (side * CORE_X, CORE_Y, HEIGHT / 2),
             (CORE_WIDTH + 0.02, CORE_DEPTH + 0.02, HEIGHT), mats["core"])
    core_bracing(mats)
    slab_half = WIDTH / 2 + FACADE - GLASS_BACK - GLASS_T
    slab_half_y = DEPTH / 2 + FACADE - GLASS_BACK - GLASS_T

    def plate_holes(zc):
        holes = [(-SPINE_HALF_X, SPINE_HALF_X, -SPINE_HALF_Y, SPINE_HALF_Y)]
        for x0, x1, z0, z1 in VOIDS:
            if z0 - 1e-6 <= zc < z1 - 1e-6:
                holes.append((x0, x1, -slab_half_y, slab_half_y))
        return holes

    # Mall floors ring a central atrium so the escalators read through the
    # glazing. The ground level carries no plate: the first retail floor is
    # suspended two storeys up, leaving a double-height hall below it. The mall
    # top plate is the dropped refuge floor, so the garden deck sits on the
    # mall's last ring plate below it.
    for zc in storey_levels():
        if zc > LEVEL_BASE:
            break
        if zc < LEVEL_MALL_FIRST:
            continue
        if zc in REFUGE_DROP_LEVELS:
            continue
        for sx in (-1, 1):
            obj = cube("Stack_Mall_Slab",
                       (sx * (MALL_VOID_X + slab_half) / 2, 0, zc),
                       (slab_half - MALL_VOID_X, 2 * slab_half_y, 0.28),
                       mats["slab"], cast_shadow=False)
            assign_ceiling_underside(obj, mats["ceiling_slab"])
        for sy in (-1, 1):
            obj = cube("Stack_Mall_Slab",
                       (0, sy * (MALL_VOID_Y + slab_half_y) / 2, zc),
                       (2 * MALL_VOID_X, slab_half_y - MALL_VOID_Y, 0.28),
                       mats["slab"], cast_shadow=False)
            assign_ceiling_underside(obj, mats["ceiling_slab"])
    # Office and apartment plates, cut around the public shaft and the two
    # apartment voids. The plates at every dropped refuge level are omitted, so
    # each refuge deck, its open storeys and its ceiling read as one volume.
    for zc in storey_levels():
        if zc <= LEVEL_BASE:
            continue
        if zc in REFUGE_DROP_LEVELS:
            continue
        plate_with_holes("Stack_Floor_Slab", -slab_half, slab_half,
                         -slab_half_y, slab_half_y, zc, plate_holes(zc),
                         mats["slab"], cast_shadow=False,
                         ceiling_mat=mats["ceiling_slab"])


def _mullion_room_cuts(m0, m1, target_bays=APARTMENT_ROOM_BAYS):
    """Partition an integer mullion-bay interval [m0, m1] into rooms of
    `target_bays` bays (default 3) so every interior wall lands on an exact
    mullion index. When (m1 - m0) is not divisible by `target_bays`, the
    remainder is distributed symmetrically from the outside in (yielding 3- and
    4-bay rooms, never narrower than `target_bays` unless total < target_bays)."""
    total = m1 - m0
    rooms = max(1, total // target_bays)
    base, rem = divmod(total, rooms)
    widths = [base] * rooms
    for i in range(rem):
        idx = (i // 2) if (i % 2 == 0) else (rooms - 1 - i // 2)
        widths[idx] += 1
    cuts = []
    cur = m0
    for w in widths[:-1]:
        cur += w
        cuts.append(cur)
    return cuts


def _apartment_ns_wall_coords():
    """Global mullion-aligned X coordinates for all N/S apartment partition
    walls, segmented by the building outer edges and both apartment void
    boundaries so every wall aligns vertically from bottom to top and always
    lands on a 1.25 m curtain-wall mullion."""
    half_bays = round((WIDTH / 2.0) / APARTMENT_MULLION_SPACING)
    landmarks = sorted(
        {-half_bays, half_bays}
        | {round(vx / APARTMENT_MULLION_SPACING)
           for vx0, vx1, _, _ in VOIDS for vx in (vx0, vx1)}
    )
    wall_bays = set()
    for a, b in zip(landmarks, landmarks[1:]):
        wall_bays.update(_mullion_room_cuts(a, b, APARTMENT_ROOM_BAYS))
    for lm in landmarks[1:-1]:
        wall_bays.add(lm)
    return [m * APARTMENT_MULLION_SPACING for m in sorted(wall_bays)]


def _apartment_ew_wall_coords():
    """Mullion-aligned Y coordinates for East/West end apartment partition
    walls between -APARTMENT_CORRIDOR_Y and +APARTMENT_CORRIDOR_Y."""
    cuts = _mullion_room_cuts(
        -APARTMENT_CORRIDOR_BAYS, APARTMENT_CORRIDOR_BAYS, APARTMENT_ROOM_BAYS
    )
    return [m * APARTMENT_MULLION_SPACING for m in cuts]


def _apartment_suite_spans(bound_coords, min_rooms, max_rooms, rng):
    """Group consecutive apartment rooms (defined by exact partition-wall
    boundary coordinates) into lighting-circuit suites so circuit switches
    always fall on physical room walls."""
    n_rooms = len(bound_coords) - 1
    spans = []
    i = 0
    while i < n_rooms:
        rem = n_rooms - i
        if rem <= max_rooms:
            step = rem
        elif rem <= 2 * min_rooms:
            step = rem // 2
        else:
            hi = min(max_rooms, rem - min_rooms)
            step = rng.randint(min_rooms, hi)
        spans.append((bound_coords[i], bound_coords[i + step]))
        i += step
    return spans


def _void_split_spans_and_walls(x_min, x_max, void_holes_z):
    """Split [x_min, x_max] around any active apartment voids on this floor,
    and filter the single global mullion-aligned wall grid so every partition
    wall lands on a 1.25 m window mullion and aligns vertically across all
    apartment storeys."""
    global_walls = _apartment_ns_wall_coords()

    if not void_holes_z:
        return [(x_min, x_max, global_walls)]

    spans = u_intervals(x_min, x_max, sorted(void_holes_z))
    out = []
    for sx0, sx1 in spans:
        walls = [wx for wx in global_walls if sx0 + 0.5 < wx < sx1 - 0.5]
        out.append((sx0, sx1, walls))
    return out


def apartment_partitions(mats):
    """Hotel-style mullion-aligned rooms (default 3 window bays = 3.75 m,
    with 4-bay = 5.0 m rooms where a span is not divisible by 3) across every
    enclosed apartment storey, separated by longitudinal corridor walls at
    Y = +/-12.5 m (on E/W & void mullions) and split cleanly around the two
    offset apartment voids."""
    slab_half_x = WIDTH / 2 + FACADE - GLASS_BACK - GLASS_T
    slab_half_y = DEPTH / 2 + FACADE - GLASS_BACK - GLASS_T
    x_min, x_max = -slab_half_x + 0.05, slab_half_x - 0.05
    y_inner = APARTMENT_CORRIDOR_Y + APARTMENT_WALL_T / 2 + 0.02
    y_outer = slab_half_y - 0.05
    room_depth = y_outer - y_inner
    y_room_c = (y_inner + y_outer) / 2.0
    end_y_walls = _apartment_ew_wall_coords()

    boxes = []
    for zc in storey_levels():
        if zc <= LEVEL_APARTMENT or is_refuge(zc) or zc in REFUGE_DROP_LEVELS:
            continue
        z_bot = zc - APARTMENT_H
        if z_bot in REFUGE_DROP_LEVELS:
            continue
        z0 = z_bot + 0.145
        z1 = zc - 0.145
        wall_h = z1 - z0
        z_mid = (z0 + z1) / 2.0
        active_voids = [
            (vx0, vx1) for vx0, vx1, vz0, vz1 in VOIDS
            if vz0 - 1e-6 <= z_bot < vz1 - 1e-6
        ]
        for sx0, sx1, walls in _void_split_spans_and_walls(
                x_min, x_max, active_voids):
            span_len = sx1 - sx0
            span_cx = (sx0 + sx1) / 2.0
            for sy in (-1, 1):
                boxes.append((
                    (span_cx, sy * APARTMENT_CORRIDOR_Y, z_mid),
                    (span_len, APARTMENT_WALL_T, wall_h),
                ))
            for wx in walls:
                for sy in (-1, 1):
                    boxes.append((
                        (wx, sy * y_room_c, z_mid),
                        (APARTMENT_WALL_T, room_depth, wall_h),
                    ))
        # East & West end apartment rooms (|x| in [50.12, 57.62], |y| < 12.38),
        # matching the 7.5 m depth of the North/South rooms and landing every
        # partition wall strictly on a 1.25 m E/W window mullion.
        end_corr_span_y = 2.0 * (APARTMENT_CORRIDOR_Y - APARTMENT_WALL_T / 2 - 0.02)
        x_end_inner = APARTMENT_END_CORRIDOR_X + APARTMENT_WALL_T / 2 + 0.02
        end_room_depth = x_max - x_end_inner
        x_end_c = (x_end_inner + x_max) / 2.0
        for sx in (-1, 1):
            boxes.append((
                (sx * APARTMENT_END_CORRIDOR_X, 0.0, z_mid),
                (APARTMENT_WALL_T, end_corr_span_y, wall_h),
            ))
            for wy in end_y_walls:
                boxes.append((
                    (sx * x_end_c, wy, z_mid),
                    (end_room_depth, APARTMENT_WALL_T, wall_h),
                ))
    if boxes:
        merged_boxes("Stack_Apartment_Partitions", boxes,
                     mats["interior_wall"])


def _append_cylinder(verts, faces, center, radius, z0, z1, segs=16,
                     angle_offset=0.0):
    """Append a vertical closed cylinder to `verts`/`faces`."""
    cx, cy = center
    base = len(verts)
    for z in (z0, z1):
        for k in range(segs):
            ang = angle_offset + 2.0 * math.pi * k / segs
            verts.append((cx + radius * math.cos(ang),
                          cy + radius * math.sin(ang), z))
    faces.append(tuple(base + k for k in range(segs - 1, -1, -1)))
    faces.append(tuple(base + segs + k for k in range(segs)))
    for k in range(segs):
        kn = (k + 1) % segs
        faces.append((base + k, base + kn, base + segs + kn, base + segs + k))


def _append_oriented_box(verts, faces, center, axis_u, dims):
    """Append an XY-rotated box centered at `center` along unit `axis_u`."""
    ux, uy = axis_u
    vx, vy = -uy, ux
    hx, hy, hz = dims[0] / 2.0, dims[1] / 2.0, dims[2] / 2.0
    cx, cy, cz = center
    base = len(verts)
    for sx, sy, sz in _CUBE_VERTS:
        verts.append((
            cx + ux * (sx * hx) + vx * (sy * hy),
            cy + uy * (sx * hx) + vy * (sy * hy),
            cz + sz * hz,
        ))
    faces.extend(tuple(base + idx for idx in face) for face in _CUBE_FACES)


def office_furniture(mats):
    """Meeting rooms aligned strictly along the long X-axis on the outer
    flanks of both service cores (within Y in [-9.9, +9.9]), keeping the space
    between the two cores clear for the central void and circulation."""
    desk_verts, desk_faces = [], []
    part_verts, part_faces = [], []
    leg_boxes = []
    wall_boxes = []

    r_desk = 1.55
    desk_h = 0.74
    desk_t = 0.06
    part_h = 0.46
    part_t = 0.06
    dx = 5.4
    margin = 2.0

    for zc in storey_levels():
        if zc <= LEVEL_BASE or zc > LEVEL_APARTMENT:
            continue
        if is_refuge(zc) or zc in REFUGE_DROP_LEVELS:
            continue
        z_bot = zc - OFFICE_H
        if z_bot in REFUGE_DROP_LEVELS:
            continue
        z_floor = z_bot + 0.14
        z_ceil = zc - 0.14
        wall_h = z_ceil - z_floor - 0.01
        wall_zm = (z_floor + z_ceil) / 2.0

        # 1. Meeting rooms along the long axis on the outer X flanks of both
        #    cores only, flush with the core depth (Y in [-9.9, +9.9]), keeping
        #    the space between the two cores clear for the central void.
        for core_s in (-1, 1):
            for x_a, x_b, portal_at in (
                (43.6, 51.6, 51.6),   # Outer X flank (facing E/W window bay)
            ):
                rx0, rx1 = sorted((core_s * x_a, core_s * x_b))
                rcx = (rx0 + rx1) / 2.0
                rw = rx1 - rx0
                x_portal = core_s * portal_at
                # Top, bottom and central dividing walls along X
                for wy in (-9.9, 0.0, 9.9):
                    wall_boxes.append((
                        (rcx, wy, wall_zm),
                        (rw - 0.14, 0.14, wall_h),
                    ))
                # Two symmetric meeting rooms per flank (South & North halves)
                for sy in (-1, 1):
                    ry0, ry1 = sorted((sy * 0.07, sy * 9.83))
                    rcy = (ry0 + ry1) / 2.0
                    rd = ry1 - ry0
                    open_w = 3.6
                    pier_d = (rd - open_w) / 2.0
                    for s_end in (-1, 1):
                        wall_boxes.append((
                            (x_portal, rcy + s_end * (rd / 2.0 - pier_d / 2.0), wall_zm),
                            (0.14, pier_d, wall_h),
                        ))
                    wall_boxes.append((
                        (x_portal, rcy, z_ceil - 0.35),
                        (0.14, open_w, 0.68),
                    ))
                    # Conference table inside each meeting room
                    _append_oriented_box(
                        desk_verts, desk_faces,
                        (rcx, rcy, z_floor + desk_h + desk_t / 2.0),
                        (0.0, 1.0), (5.2, 1.7, desk_t),
                    )
                    for ly in (-1.7, 1.7):
                        leg_boxes.append((
                            (rcx, rcy + ly, z_floor + desk_h / 2.0),
                            (0.70, 0.22, desk_h),
                        ))

        # 2. Staggered alternating triangular 3-sector desks across the
        #    continuous N/S strips and the E/W end window bays.
        y_rows = (-17.2, -12.6, -4.6, 0.0, 4.6, 12.6, 17.2)
        for row, y in enumerate(y_rows):
            x_off = (dx / 2.0) if (row % 2 == 1) else 0.0
            x = -54.0 + x_off
            col = 0
            while x <= 54.0 + 1e-4:
                in_core_band = (12.8 - margin < abs(x) < 51.6 + margin
                                and abs(y) < 10.0 + margin)
                in_shaft_lobby = (abs(x) < 12.8 + margin
                                  and abs(y) < 10.0 + margin)
                in_outrigger = (abs(abs(x) - OUTRIGGER_COL_X) < 1.2 + margin
                                and abs(abs(y) - OUTRIGGER_COL_Y) < 1.2 + margin)
                if not (in_core_band or in_shaft_lobby or in_outrigger):
                    base_ang = (math.pi / 3.0) if ((row + col) % 2 == 1) else 0.0
                    _append_cylinder(
                        desk_verts, desk_faces, (x, y), r_desk,
                        z_floor + desk_h, z_floor + desk_h + desk_t,
                        segs=3, angle_offset=base_ang,
                    )
                    leg_boxes.append((
                        (x, y, z_floor + desk_h / 2.0),
                        (0.45, 0.45, desk_h),
                    ))
                    pz = z_floor + desk_h + desk_t + 0.005 + part_h / 2.0
                    for k in range(3):
                        ang = base_ang + k * (2.0 * math.pi / 3.0)
                        ux, uy = math.cos(ang), math.sin(ang)
                        pr = r_desk - 0.02
                        _append_oriented_box(
                            part_verts, part_faces,
                            (x + ux * (pr / 2.0), y + uy * (pr / 2.0), pz),
                            (ux, uy), (pr, part_t, part_h),
                        )
                x += dx
                col += 1

    for obj_name, verts, faces, mat in (
        ("Stack_Office_Desks", desk_verts, desk_faces, mats["desk_wood"]),
        ("Stack_Office_Partitions", part_verts, part_faces, mats["desk_partition"]),
    ):
        if verts:
            mesh = bpy.data.meshes.new(obj_name)
            mesh.from_pydata(verts, [], faces)
            mesh.update()
            mesh.materials.append(mat)
            _link(mesh, obj_name)
    if leg_boxes:
        merged_boxes("Stack_Office_Desk_Legs", leg_boxes, mats["desk_metal"])
    if wall_boxes:
        merged_boxes("Stack_Office_Meeting_Rooms", wall_boxes,
                     mats["interior_wall"])


def mall_tables(mats):
    """Apple Store-style long oak display tables arranged in crisp rows
    across the retail mall ring slabs."""
    top_boxes = []
    leg_boxes = []
    table_h = 0.85
    table_t = 0.08

    for zc in storey_levels():
        if zc >= LEVEL_BASE:
            break
        if (zc < LEVEL_MALL_FIRST or zc in REFUGE_DROP_LEVELS
                or zc in REFUGE_DECK_LEVELS):
            continue
        z_floor = zc + 0.14
        z_top = z_floor + table_h + table_t / 2.0
        z_leg = z_floor + table_h / 2.0

        # North & South atrium galleries (clear of MALL_HELIX_Y = +/-16.4 at |X| < 8)
        for sy in (-1, 1):
            for cx in (-22.0, -13.5, 13.5, 22.0):
                top_boxes.append(((cx, sy * 17.0, z_top), (5.2, 1.35, table_t)))
                for lx in (-2.1, 2.1):
                    leg_boxes.append(((cx + lx, sy * 17.0, z_leg),
                                      (0.10, 1.15, table_h)))

        # East & West retail wings (between core & helix, and outer window bay)
        for sx in (-1, 1):
            for cx in (sx * 45.8, sx * 54.0):
                for cy in (-12.5, -4.5, 4.5, 12.5):
                    if abs(abs(cx) - OUTRIGGER_COL_X) < 2.2 and abs(abs(cy) - OUTRIGGER_COL_Y) < 3.2:
                        continue
                    top_boxes.append(((cx, cy, z_top), (1.35, 5.0, table_t)))
                    for ly in (-2.0, 2.0):
                        leg_boxes.append(((cx, cy + ly, z_leg),
                                          (1.15, 0.10, table_h)))
            for sy in (-1, 1):
                top_boxes.append(((sx * 36.5, sy * 15.2, z_top),
                                  (6.0, 1.35, table_t)))
                for lx in (-2.4, 2.4):
                    leg_boxes.append(((sx * 36.5 + lx, sy * 15.2, z_leg),
                                      (0.10, 1.15, table_h)))

    if top_boxes:
        merged_boxes("Stack_Mall_Tables", top_boxes, mats["desk_wood"])
    if leg_boxes:
        merged_boxes("Stack_Mall_Table_Legs", leg_boxes, mats["desk_metal"])


def ground(mats):
    # Top face at z = +0.04 m: embeds column/core feet cleanly without z=0 coplanar
    # z-fighting and rises 6 cm proud above the y=0.12 m plaza lawn in streets/web.
    return cube("Ground_Site", (0, 0, -0.36), (WIDTH + 24, DEPTH + 24, 0.8),
                mats["ground"])


# ---------------------------------------------------------------------------
# Scene, cameras, lights
# ---------------------------------------------------------------------------

def frame_viewport(location, target, lens=55):
    """Point the saved 3D viewport at the whole building, matching the preview
    camera, so the file opens on an exterior orbit rather than inside the
    tower."""
    location, target = Vector(location), Vector(target)
    direction = target - location
    found = False
    for screen in bpy.data.screens:
        for area in screen.areas:
            if area.type != "VIEW_3D":
                continue
            space = area.spaces.active
            region = space.region_3d
            if region is None:
                continue
            region.view_location = target
            region.view_rotation = direction.to_track_quat("-Z", "Y")
            region.view_distance = direction.length
            region.view_perspective = "PERSP"
            space.lens = lens
            space.clip_start = 5.0
            space.clip_end = 6000
            found = True
    if not found:
        print("warning: no 3D viewport found to frame")


def setup_scene(args, mats):
    world = bpy.data.worlds.new("The_Stack_World")
    bpy.context.scene.world = world
    world.use_nodes = True
    nt = world.node_tree
    background = nt.nodes["Background"]
    # Match the Material Preview studio lighting the model is reviewed in: the
    # bundled interior.exr HDRI lights the scene and reflects in the glass,
    # while camera rays keep a clean, soft sky-blue backdrop.
    env = nt.nodes.new("ShaderNodeTexEnvironment")
    env.image = bpy.data.images.load(os.path.join(
        bpy.utils.system_resource("DATAFILES"), "studiolights", "world",
        "interior.exr"))
    background.inputs["Strength"].default_value = 1.0
    nt.links.new(env.outputs["Color"], background.inputs["Color"])
    sky = nt.nodes.new("ShaderNodeBackground")
    sky.inputs["Color"].default_value = (0.55, 0.66, 0.78, 1)
    sky.inputs["Strength"].default_value = 1.0
    light_path = nt.nodes.new("ShaderNodeLightPath")
    mix = nt.nodes.new("ShaderNodeMixShader")
    nt.links.new(light_path.outputs["Is Camera Ray"], mix.inputs[0])
    nt.links.new(background.outputs[0], mix.inputs[1])
    nt.links.new(sky.outputs[0], mix.inputs[2])
    nt.links.new(mix.outputs[0], nt.nodes["World Output"].inputs["Surface"])
    bpy.ops.object.light_add(type="SUN", location=(180, -220, 380))
    sun = bpy.context.object
    sun.data.energy = 4.5
    sun.data.angle = math.radians(6.0)
    sun.rotation_euler = (math.radians(52), math.radians(-18),
                          math.radians(-32))

    camera_data = []
    for name, loc, target, lens, clip_start in (
            ("preview", (340, -560, 200), (0, 0, 165), 55, 5.0),
            ("facade", (150, -230, 240), (0, 0, 240), 90, 5.0),
            ("garden", (70, -120, 125), (0, 0, 120), 45, 5.0),
            ("void", (30, -260, 205), (0, 0, 199), 55, 5.0),
            ("base", (190, -250, 80), (0, 0, 30), 55, 5.0),
            ("interior", (32, -14.5, 152.0), (32, -90, 150), 28, 0.2)):
        bpy.ops.object.camera_add(location=loc)
        cam = bpy.context.object
        cam.name = f"Stack_Camera_{name}"
        # A generous near plane keeps depth precision high across the 600 m
        # view distance, so thin facade offsets do not z-fight.
        cam.data.clip_start, cam.data.clip_end = clip_start, 3000.0
        cam.data.lens = lens
        cam.rotation_euler = (Vector(target) - cam.location).to_track_quat(
            "-Z", "Y").to_euler()
        camera_data.append((name, cam))

    scene = bpy.context.scene
    scene.camera = camera_data[0][1]
    # Save the 3D viewport framed on the whole building (matching the preview
    # camera) so opening the .blend does not start inside the tower.
    frame_viewport((340, -560, 200), (0, 0, 165), lens=55)
    scene.render.engine = "BLENDER_EEVEE"
    scene.render.resolution_x, scene.render.resolution_y = 900, 1200
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.view_settings.look = "AgX - Medium High Contrast"
    scene["reference_url"] = "https://mvrdv.com/projects/340/the-stack"
    scene["published_height_m"] = 356.8
    scene["model_height_m"] = HEIGHT
    scene["crown_height_m"] = CROWN_H
    scene["published_levels"] = 77
    scene["floor_count"] = MALL_FLOORS + OFFICE_FLOORS + APARTMENT_FLOORS
    scene["refuge_open_height_m"] = REFUGE_OPEN_H
    scene["mall_floors"] = MALL_FLOORS
    scene["mall_ground_height_m"] = LEVEL_MALL_FIRST
    scene["base_escalators"] = len(ESCALATOR_ENTRIES)
    scene["escalator_helix"] = "true"
    scene["mall_escalator_pitch_deg"] = FLIGHT_ANGLE
    scene["office_floors"] = OFFICE_FLOORS
    scene["apartment_floors"] = APARTMENT_FLOORS
    scene["storey_heights_m"] = (f"mall {MALL_H}, office {OFFICE_H}, "
                                 f"apartment {APARTMENT_H}")
    scene["estimated_width_m"] = WIDTH
    scene["estimated_depth_m"] = DEPTH
    scene["elevation_width_pixels"] = 321
    scene["elevation_depth_pixels"] = 94
    scene["elevation_height_pixels"] = 992
    scene["facade_bands"] = ",".join(band for _, _, band in BANDS)
    scene["refuge_floors"] = 3
    scene["refuges"] = len(REFUGES)
    scene["refuge_layers"] = "garden,truss,open"
    scene["refuge_levels_m"] = ", ".join(
        f"{z0:g}-{z1:g}" for z0, z1 in REFUGE_COMPONENT_SPANS)
    scene["refuge_open_levels_m"] = ", ".join(
        f"{a:g}-{b:g}" for a, b in REFUGE_OPEN_SPANS)
    scene["refuge_open_heights_m"] = ",".join(
        f"{2 * h:g}" for h in REFUGE_HEIGHTS)
    scene["depth_override_m"] = DEPTH
    scene["depth_override_note"] = (
        "Elevation sheet reads 34 m; depth widened to 40 m for load "
        "plausibility (client direction).")
    scene["voids"] = len(VOIDS)
    scene["void_width_m"] = VOID_W
    scene["void_height_m"] = VOID_FLOORS * APARTMENT_H
    scene["void_area_m2"] = VOID_W * VOID_FLOORS * APARTMENT_H
    scene["void_x_spans_m"] = ";".join(
        f"{x0:g}-{x1:g}" for x0, x1, _, _ in VOIDS)
    scene["void_z_spans_m"] = ";".join(
        f"{z0:g}-{z1:g}" for _, _, z0, z1 in VOIDS)
    scene["spine_shaft_m"] = f"{2 * SPINE_HALF_X:g}x{2 * SPINE_HALF_Y:g}"
    scene["public_route_runs"] = (
        sum(1 for z in storey_levels()
            if LEVEL_MALL_FIRST <= z <= LEVEL_BASE
            and z not in REFUGE_DROP_LEVELS) - 1
        + sum(1 for z in storey_levels()
              if z > LEVEL_BASE and z not in REFUGE_DROP_LEVELS))
    scene["structural_scheme"] = (
        "Two service cores on the long axis, X-braced on their inner faces, "
        "with one public escalator shaft and three planted refuge gardens "
        "between them.")
    scene["core_bracing"] = CORE_BRACE_COUNT
    scene["approximation_note"] = (
        "Competition proposal; dimensions and facade bands inferred from MVRDV "
        "elevation, section and model imagery.")
    return dict(camera_data)


def make_oneway_glass_outer(
    name,
    tint,
    reflect_tint,
    *,
    eevee_trans_tint=None,
    web_transmission=1.0,
    web_roughness=0.0,
    web_ior=1.85,
    coat_weight=0.9,
    coat_roughness=0.0,
    coat_ior=1.75,
    eevee_reflect_min=0.38,
    eevee_reflect_max=0.78,
    principled_alpha=1.0,
):
    """Exterior-face glass for Scheme 1 Option A (crisp coated curtain wall):
    optically sharp solar-control tint with strong glossy sky reflection on the
    outside, backface-culled (EEVEE / glTF) and transparent from behind
    (Cycles)."""
    mat = materials._new(name)
    nt = mat.node_tree
    bsdf = materials._bsdf(mat)
    materials._set(bsdf, "Base Color", (*tint, 1.0))
    materials._set(bsdf, "Metallic", 0.0)
    materials._set(bsdf, "Roughness", web_roughness)
    materials._set(bsdf, "IOR", web_ior)
    materials._set(bsdf, "Specular IOR Level", 0.5)
    materials._set(bsdf, "Transmission Weight", web_transmission)
    materials._set(bsdf, "Coat Weight", coat_weight)
    materials._set(bsdf, "Coat Roughness", coat_roughness)
    materials._set(bsdf, "Coat IOR", coat_ior)
    materials._set(bsdf, "Alpha", principled_alpha)

    out_eevee = nt.nodes.get("Material Output")
    out_eevee.target = "EEVEE"
    for link in list(out_eevee.inputs["Surface"].links):
        nt.links.remove(link)

    trans_color = eevee_trans_tint or tint
    transparent_tinted = nt.nodes.new("ShaderNodeBsdfTransparent")
    transparent_tinted.inputs["Color"].default_value = (*trans_color, 1.0)

    transparent_clear = nt.nodes.new("ShaderNodeBsdfTransparent")
    transparent_clear.inputs["Color"].default_value = (1.0, 1.0, 1.0, 1.0)

    reflect = nt.nodes.new("ShaderNodeBsdfAnisotropic")
    reflect.label = "Crisp Coated Curtain-Wall Reflection"
    materials._set(reflect, "Color", (*reflect_tint, 1.0))
    materials._set(reflect, "Roughness", 0.0)

    layer_weight = nt.nodes.new("ShaderNodeLayerWeight")
    layer_weight.inputs["Blend"].default_value = 0.35
    reflect_range = nt.nodes.new("ShaderNodeMapRange")
    reflect_range.clamp = True
    reflect_range.inputs["From Min"].default_value = 0.0
    reflect_range.inputs["From Max"].default_value = 1.0
    reflect_range.inputs["To Min"].default_value = eevee_reflect_min
    reflect_range.inputs["To Max"].default_value = eevee_reflect_max
    nt.links.new(layer_weight.outputs["Facing"], reflect_range.inputs["Value"])

    eevee_mix = nt.nodes.new("ShaderNodeMixShader")
    eevee_mix.label = "Outer Coated Glass Reflection Mix"
    nt.links.new(reflect_range.outputs["Result"], eevee_mix.inputs[0])
    nt.links.new(transparent_tinted.outputs[0], eevee_mix.inputs[1])
    nt.links.new(reflect.outputs[0], eevee_mix.inputs[2])
    nt.links.new(eevee_mix.outputs[0], out_eevee.inputs["Surface"])

    # Dedicated Cycles output: front face renders the sharp coated Principled
    # BSDF; back face passes interior-to-exterior rays cleanly.
    out_cycles = nt.nodes.new("ShaderNodeOutputMaterial")
    out_cycles.target = "CYCLES"
    geom = nt.nodes.new("ShaderNodeNewGeometry")
    cycles_mix = nt.nodes.new("ShaderNodeMixShader")
    cycles_mix.label = "Cycles One-Way Backfacing Mix"
    nt.links.new(geom.outputs["Backfacing"], cycles_mix.inputs[0])
    nt.links.new(bsdf.outputs[0], cycles_mix.inputs[1])
    nt.links.new(transparent_clear.outputs[0], cycles_mix.inputs[2])
    nt.links.new(cycles_mix.outputs[0], out_cycles.inputs["Surface"])

    mat.diffuse_color = (*tint, 0.45)
    mat.blend_method = "BLEND"
    if hasattr(mat, "surface_render_method"):
        mat.surface_render_method = "BLENDED"
    mat.use_backface_culling = True
    if hasattr(mat, "use_transparency_overlap"):
        mat.use_transparency_overlap = False
    if hasattr(mat, "show_transparent_back"):
        mat.show_transparent_back = False
    if hasattr(mat, "use_screen_refraction"):
        mat.use_screen_refraction = False
    if hasattr(mat, "use_raytrace_refraction"):
        mat.use_raytrace_refraction = False

    mat["web_glass_mode"] = "oneway_frosted_outer"
    mat["web_transmission"] = float(web_transmission)
    mat["web_roughness"] = float(web_roughness)
    mat["web_coat_weight"] = float(coat_weight)
    mat["web_coat_roughness"] = float(coat_roughness)
    mat["web_coat_ior"] = float(coat_ior)
    return mat


def make_oneway_glass_inner(name="Stack_Glass_Inner"):
    """Interior-face glass for Scheme 1 one-way glazing: crystal clear when
    looking out from inside, and backface-culled from outside."""
    mat = materials._new(name)
    nt = mat.node_tree
    bsdf = materials._bsdf(mat)
    materials._set(bsdf, "Base Color", (1.0, 1.0, 1.0, 1.0))
    materials._set(bsdf, "Metallic", 0.0)
    materials._set(bsdf, "Roughness", 0.0)
    materials._set(bsdf, "IOR", 1.05)
    materials._set(bsdf, "Specular IOR Level", 0.15)
    materials._set(bsdf, "Transmission Weight", 0.0)
    materials._set(bsdf, "Alpha", 0.02)

    out_eevee = nt.nodes.get("Material Output")
    out_eevee.target = "EEVEE"
    for link in list(out_eevee.inputs["Surface"].links):
        nt.links.remove(link)

    transparent = nt.nodes.new("ShaderNodeBsdfTransparent")
    transparent.inputs["Color"].default_value = (1.0, 1.0, 1.0, 1.0)
    nt.links.new(transparent.outputs[0], out_eevee.inputs["Surface"])

    out_cycles = nt.nodes.new("ShaderNodeOutputMaterial")
    out_cycles.target = "CYCLES"
    nt.links.new(transparent.outputs[0], out_cycles.inputs["Surface"])

    mat.diffuse_color = (1.0, 1.0, 1.0, 0.02)
    mat.blend_method = "BLEND"
    if hasattr(mat, "surface_render_method"):
        mat.surface_render_method = "BLENDED"
    mat.use_backface_culling = True
    if hasattr(mat, "use_transparency_overlap"):
        mat.use_transparency_overlap = False
    if hasattr(mat, "show_transparent_back"):
        mat.show_transparent_back = False

    mat["web_glass_mode"] = "oneway_clear_inner"
    return mat


def make_cream_ceiling(name="Stack_Ceiling_Slab", color=(0.94, 0.91, 0.84),
                       bounce=0.45):
    """Warm cream-white ceiling underside with soft interior bounce lift so
    downward-facing ceilings read cream-white in both Blender and WebGL."""
    mat = materials._new(name)
    bsdf = materials._bsdf(mat)
    materials._set(bsdf, "Base Color", (*color, 1.0))
    materials._set(bsdf, "Roughness", 0.88)
    materials._set(bsdf, "Specular IOR Level", 0.15)
    materials._set(bsdf, "Emission Color", (*color, 1.0))
    materials._set(bsdf, "Emission Strength", bounce)
    return mat


def make_stack_light(name, emission_color, strength, web_roughness=0.45):
    """Ceiling/fixture light with a matte white acrylic diffuser Base Color so
    unlit groups stay white in any scene and never render black. A per-group
    web_roughness keeps circuits distinct through glTF optimization."""
    mat = materials.make_ceiling_light(name, emission_color, strength)
    bsdf = materials._bsdf(mat)
    materials._set(bsdf, "Base Color", (*LIGHT_DIFFUSER_BASE, 1.0))
    mat.diffuse_color = (*LIGHT_DIFFUSER_BASE, 1.0)
    mat["web_roughness"] = round(web_roughness, 4)
    return mat


def build_materials():
    mall_glow = make_stack_light(
        "Emissive_Baked_Daylight_Mall", materials.CEILING_LIGHT_DAYLIGHT, strength=16.0,
        web_roughness=0.50)
    garden_lamp = make_stack_light(
        "Emissive_Realtime_Warm_Garden", materials.CEILING_LIGHT_WARM,
        strength=ROOM_LIGHT_STRENGTH, web_roughness=0.48)
    mats = {
        "glass_cool": make_oneway_glass_outer(
            "Stack_Glass_Cool",
            tint=(0.62, 0.78, 0.85),
            reflect_tint=(0.92, 0.97, 1.00),
            eevee_trans_tint=(0.74, 0.86, 0.91),
            web_transmission=1.0,
            web_roughness=0.0,
            web_ior=1.85,
            coat_weight=0.90,
            coat_roughness=0.0,
            coat_ior=1.75,
            eevee_reflect_min=0.38,
            eevee_reflect_max=0.78,
        ),
        "glass_frost": make_oneway_glass_outer(
            "Stack_Glass_Frost",
            tint=(0.68, 0.80, 0.86),
            reflect_tint=(0.92, 0.96, 1.00),
            eevee_trans_tint=(0.78, 0.86, 0.90),
            web_transmission=1.0,
            web_roughness=0.0,
            web_ior=1.80,
            coat_weight=0.85,
            coat_roughness=0.0,
            coat_ior=1.70,
            eevee_reflect_min=0.34,
            eevee_reflect_max=0.72,
            principled_alpha=0.5,
        ),
        "glass_dark": make_oneway_glass_outer(
            "Stack_Glass_Dark",
            tint=(0.44, 0.52, 0.60),
            reflect_tint=(0.88, 0.93, 0.98),
            eevee_trans_tint=(0.56, 0.63, 0.70),
            web_transmission=1.0,
            web_roughness=0.0,
            web_ior=1.95,
            coat_weight=0.95,
            coat_roughness=0.0,
            coat_ior=1.80,
            eevee_reflect_min=0.42,
            eevee_reflect_max=0.82,
        ),
        "glass_inner": make_oneway_glass_inner("Stack_Glass_Inner"),
        "frame": materials.make_metal("Stack_Frame", color=(0.95, 0.95, 0.94)),
        "fin": materials.make_metal("Stack_Fin", color=(0.95, 0.95, 0.94)),
        "dark": materials.make_dark("Stack_Dark_Panel", color=(0.06, 0.06, 0.07)),
        "brick": materials.make_wall("Stack_Masonry", color=(0.55, 0.44, 0.34)),
        "spandrel": materials.make_wall("Stack_Spandrel_Blue",
                                        color=(0.70, 0.79, 0.86)),
        "apartment_frame": materials.make_wall("Stack_Apartment_Frame",
                                               color=(0.95, 0.95, 0.94)),
        "slab": materials.make_concrete("Stack_Slabs", color=(0.92, 0.89, 0.82)),
        "interior_wall": materials.make_wall("Stack_Interior_Wall",
                                             color=(0.88, 0.87, 0.84)),
        "desk_wood": materials.make_wall("Stack_Desk_Wood",
                                         color=(0.76, 0.62, 0.44)),
        "bench_wood": materials.make_wall("Stack_Bench_Wood",
                                          color=(0.34, 0.20, 0.11)),
        "desk_partition": materials.make_wall("Stack_Desk_Partition",
                                              color=(0.42, 0.50, 0.48)),
        "desk_metal": materials.make_metal("Stack_Desk_Metal",
                                           color=(0.18, 0.19, 0.20)),
        "ceiling_slab": make_cream_ceiling("Stack_Ceiling_Slab"),
        "core": materials.make_concrete("Stack_Core", color=(0.20, 0.23, 0.25)),
        "steel": materials.make_metal("Stack_Core_Steel", color=(0.65, 0.68, 0.66)),
        "ground": materials.make_ground("Stack_Ground", color=(0.13, 0.14, 0.13)),
        "light_warm": garden_lamp,
        "glow": mall_glow,
        "trunk": materials.make_trunk("Stack_Trunk"),
        "foliage": materials.make_foliage("Stack_Foliage", color=(0.09, 0.30, 0.11)),
        "lawn": materials.make_wall("Stack_Lawn", color=(0.16, 0.36, 0.14)),
        "track": materials.make_wall("Stack_Track", color=(0.46, 0.14, 0.11)),
    }
    for g in range(1, OFFICE_LIGHT_GROUPS + 1):
        mats[f"light_daylight_g{g:02d}"] = make_stack_light(
            f"Emissive_Baked_Daylight_Office_G{g:02d}",
            materials.CEILING_LIGHT_DAYLIGHT,
            ROOM_LIGHT_STRENGTH,
            web_roughness=0.400 + 0.002 * g,
        )
    for g in range(1, APARTMENT_LIGHT_GROUPS + 1):
        mats[f"light_warm_g{g:02d}"] = make_stack_light(
            f"Emissive_Baked_Warm_Apt_G{g:02d}",
            materials.CEILING_LIGHT_WARM,
            ROOM_LIGHT_STRENGTH,
            web_roughness=0.400 + 0.002 * g,
        )
    return mats


def build(args):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    mats = build_materials()
    ground(mats)
    add_interior(mats)
    apartment_partitions(mats)
    office_furniture(mats)
    mall_tables(mats)
    outrigger_columns(mats)
    outrigger_trusses(mats)
    base_interior(mats)
    base_escalators(mats)
    mall_escalators(mats)
    spine_escalators(mats)
    mall_ceiling_lights(mats)
    room_ceiling_lights(mats)
    for z0, z1, band in BANDS:
        for face in FACES:
            builder = BAND_BUILDERS[band]
            if builder is band_brick:
                builder(face, z0, z1, mats, holes=void_holes(face))
            else:
                builder(face, z0, z1, mats)
    void_curtain_wall(mats)
    refuge_belt_trusses(mats)
    refuge_gardens(mats)
    band_roof(mats)
    cameras = setup_scene(args, mats)
    os.makedirs(OUT_DIR, exist_ok=True)
    bpy.context.preferences.filepaths.save_version = 0
    bpy.ops.wm.save_as_mainfile(filepath=BLEND_PATH)
    if not args.no_render:
        render_dir = "/tmp/blender-works/the_stack"
        os.makedirs(render_dir, exist_ok=True)
        for view in args.views:
            bpy.context.scene.camera = cameras[view]
            bpy.context.scene.render.filepath = os.path.join(
                render_dir, f"the_stack_{view}.png")
            bpy.ops.render.render(write_still=True)
    print(f"Built The Stack proposal: {len(bpy.data.objects)} objects")
    print(f"Saved editable model: {BLEND_PATH}")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--no-render", action="store_true")
    parser.add_argument("--views", nargs="+", default=list(VIEW_NAMES))
    args = parser.parse_args(
        sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else [])
    build(args)


if __name__ == "__main__":
    main()
