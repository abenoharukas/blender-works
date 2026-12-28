"""Shared Blender construction helpers for the procedural NSX scene."""

from __future__ import annotations

import math
from typing import Iterable, Sequence

import bmesh
import bpy
from mathutils import Matrix, Vector

RIM_RADIUS = 0.1905


def clamp(value: float, low: float, high: float) -> float:
    return max(low, min(high, value))


def smoothstep(edge0: float, edge1: float, value: float) -> float:
    t = clamp((value - edge0) / (edge1 - edge0), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def pchip(keys: Sequence[Sequence[float]], x: float) -> float:
    """Smooth monotone-limited cubic Hermite interpolation through 2D keys."""
    n = len(keys)
    if x <= keys[0][0]:
        return keys[0][1]
    if x >= keys[-1][0]:
        return keys[-1][1]
    i = 0
    for j in range(n - 1):
        if keys[j][0] <= x <= keys[j + 1][0]:
            i = j
            break
    x0, y0 = keys[i]
    x1, y1 = keys[i + 1]
    h = x1 - x0
    t = (x - x0) / h

    def slope(j: int) -> float:
        if j == 0:
            return (keys[1][1] - keys[0][1]) / (keys[1][0] - keys[0][0])
        if j == n - 1:
            return (keys[-1][1] - keys[-2][1]) / (keys[-1][0] - keys[-2][0])
        return (keys[j + 1][1] - keys[j - 1][1]) / (keys[j + 1][0] - keys[j - 1][0])

    d = (y1 - y0) / h
    m0 = slope(i) * h
    m1 = slope(i + 1) * h
    if d == 0.0:
        m0 = m1 = 0.0
    else:
        lim = 3.0 * abs(d)
        m0 = math.copysign(min(abs(m0), lim), d)
        m1 = math.copysign(min(abs(m1), lim), d)
    t2 = t * t
    t3 = t2 * t
    return (2 * t3 - 3 * t2 + 1) * y0 + (t3 - 2 * t2 + t) * m0 + (-2 * t3 + 3 * t2) * y1 + (t3 - t2) * m1


def reset_scene() -> None:
    bpy.context.preferences.filepaths.save_version = 0
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete(use_global=False)
    for datablocks in (
        bpy.data.meshes,
        bpy.data.curves,
        bpy.data.materials,
        bpy.data.cameras,
        bpy.data.lights,
        bpy.data.images,
        bpy.data.texts,
    ):
        for block in list(datablocks):
            if block.users == 0:
                datablocks.remove(block)
    for collection in list(bpy.data.collections):
        bpy.data.collections.remove(collection)


def make_collection(name: str) -> bpy.types.Collection:
    collection = bpy.data.collections.new(name)
    bpy.context.scene.collection.children.link(collection)
    return collection


def set_input(node: bpy.types.Node, name: str, value) -> None:
    if name in node.inputs:
        node.inputs[name].default_value = value


def make_material(
    name: str,
    color: Sequence[float],
    *,
    metallic: float = 0.0,
    roughness: float = 0.4,
    coat: float = 0.0,
    transmission: float = 0.0,
    alpha: float = 1.0,
    specular: float = 0.5,
    emission: Sequence[float] | None = None,
    emission_strength: float = 0.0,
) -> bpy.types.Material:
    material = bpy.data.materials.new(name)
    nodes = material.node_tree.nodes
    links = material.node_tree.links
    nodes.clear()
    output = nodes.new("ShaderNodeOutputMaterial")
    output.location = (320, 0)
    bsdf = nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.location = (0, 0)
    set_input(bsdf, "Base Color", (*color[:3], 1.0))
    set_input(bsdf, "Metallic", metallic)
    set_input(bsdf, "Roughness", roughness)
    set_input(bsdf, "Coat Weight", coat)
    set_input(bsdf, "Coat Roughness", 0.08)
    set_input(bsdf, "Transmission Weight", transmission)
    set_input(bsdf, "Alpha", alpha)
    set_input(bsdf, "Specular IOR Level", specular)
    set_input(bsdf, "IOR", 1.46)
    if emission is not None:
        set_input(bsdf, "Emission Color", (*emission[:3], 1.0))
        set_input(bsdf, "Emission Strength", emission_strength)
    links.new(bsdf.outputs["BSDF"], output.inputs["Surface"])
    material.diffuse_color = (*color[:3], alpha)
    if alpha < 1.0 or transmission > 0.0:
        try:
            material.surface_render_method = "BLENDED"
        except AttributeError:
            try:
                material.blend_method = "BLEND"
            except AttributeError:
                pass
        try:
            material.use_transparent_shadow = False
        except AttributeError:
            pass
    return material


def mesh_object(
    name: str,
    verts: Sequence[Sequence[float]],
    faces: Sequence[Sequence[int]],
    collection: bpy.types.Collection,
    material: bpy.types.Material | None = None,
    *,
    smooth: bool = True,
    recalc: bool = False,
) -> bpy.types.Object:
    mesh = bpy.data.meshes.new(name + "_Mesh")
    mesh.from_pydata(verts, [], faces)
    mesh.update()
    if recalc:
        bm = bmesh.new()
        bm.from_mesh(mesh)
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        bm.to_mesh(mesh)
        bm.free()
    obj = bpy.data.objects.new(name, mesh)
    collection.objects.link(obj)
    if material:
        mesh.materials.append(material)
    for polygon in mesh.polygons:
        polygon.use_smooth = smooth
    return obj


def solidify_object(obj: bpy.types.Object, thickness: float, *, offset: float = 0.0) -> bpy.types.Object:
    modifier = obj.modifiers.new("Surface_Thickness", "SOLIDIFY")
    modifier.thickness = thickness
    modifier.offset = offset
    modifier.use_even_offset = True
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.modifier_apply(modifier=modifier.name)
    return obj


def cube_object(
    name: str,
    center: Sequence[float],
    size: Sequence[float],
    collection: bpy.types.Collection,
    material: bpy.types.Material,
    *,
    bevel: float = 0.0,
    rotation: Sequence[float] = (0.0, 0.0, 0.0),
) -> bpy.types.Object:
    cx, cy, cz = center
    sx, sy, sz = (s * 0.5 for s in size)
    verts = [
        (-sx, -sy, -sz), (sx, -sy, -sz), (sx, sy, -sz), (-sx, sy, -sz),
        (-sx, -sy, sz), (sx, -sy, sz), (sx, sy, sz), (-sx, sy, sz),
    ]
    faces = [
        (0, 1, 2, 3), (4, 7, 6, 5),
        (0, 4, 5, 1), (1, 5, 6, 2), (2, 6, 7, 3), (3, 7, 4, 0),
    ]
    obj = mesh_object(name, verts, faces, collection, material, smooth=False, recalc=True)
    obj.location = (cx, cy, cz)
    obj.rotation_euler = rotation
    if bevel > 0.0:
        modifier = obj.modifiers.new("Bevel", "BEVEL")
        modifier.width = bevel
        modifier.segments = 2
        modifier.limit_method = "ANGLE"
    return obj


def cylinder_object(
    name: str,
    center: Sequence[float],
    radius: float,
    depth: float,
    axis: str,
    collection: bpy.types.Collection,
    material: bpy.types.Material,
    *,
    vertices: int = 32,
    cap: bool = True,
) -> bpy.types.Object:
    cx, cy, cz = center
    ring_a: list[tuple[float, float, float]] = []
    ring_b: list[tuple[float, float, float]] = []
    for i in range(vertices):
        ang = math.tau * i / vertices
        u = radius * math.cos(ang)
        v = radius * math.sin(ang)
        if axis == "X":
            ring_a.append((cx - depth * 0.5, cy + u, cz + v))
            ring_b.append((cx + depth * 0.5, cy + u, cz + v))
        elif axis == "Y":
            ring_a.append((cx + u, cy - depth * 0.5, cz + v))
            ring_b.append((cx + u, cy + depth * 0.5, cz + v))
        else:
            ring_a.append((cx + u, cy + v, cz - depth * 0.5))
            ring_b.append((cx + u, cy + v, cz + depth * 0.5))
    verts = ring_a + ring_b
    faces: list[tuple[int, ...]] = []
    for i in range(vertices):
        j = (i + 1) % vertices
        faces.append((i, j, vertices + j, vertices + i))
    if cap:
        faces.append(tuple(reversed(range(vertices))))
        faces.append(tuple(vertices + i for i in range(vertices)))
    return mesh_object(name, verts, faces, collection, material, smooth=True, recalc=True)


def torus_object(
    name: str,
    center: Sequence[float],
    major_radius: float,
    minor_radius: float,
    axis: str,
    collection: bpy.types.Collection,
    material: bpy.types.Material,
    *,
    major_segments: int = 48,
    minor_segments: int = 10,
) -> bpy.types.Object:
    cx, cy, cz = center
    verts: list[tuple[float, float, float]] = []
    for i in range(major_segments):
        a = math.tau * i / major_segments
        ca, sa = math.cos(a), math.sin(a)
        for j in range(minor_segments):
            b = math.tau * j / minor_segments
            cb, sb = math.cos(b), math.sin(b)
            r = major_radius + minor_radius * cb
            if axis == "X":
                verts.append((cx + minor_radius * sb, cy + r * ca, cz + r * sa))
            elif axis == "Y":
                verts.append((cx + r * ca, cy + minor_radius * sb, cz + r * sa))
            else:
                verts.append((cx + r * ca, cy + r * sa, cz + minor_radius * sb))
    faces: list[tuple[int, ...]] = []
    for i in range(major_segments):
        ni = (i + 1) % major_segments
        for j in range(minor_segments):
            nj = (j + 1) % minor_segments
            faces.append((i * minor_segments + j, ni * minor_segments + j, ni * minor_segments + nj, i * minor_segments + nj))
    return mesh_object(name, verts, faces, collection, material, smooth=True, recalc=True)


def uv_sphere_object(
    name: str,
    center: Sequence[float],
    radii: Sequence[float],
    collection: bpy.types.Collection,
    material: bpy.types.Material,
    *,
    segments: int = 24,
    rings: int = 14,
) -> bpy.types.Object:
    cx, cy, cz = center
    rx, ry, rz = radii
    verts: list[tuple[float, float, float]] = [(cx, cy, cz + rz)]
    for r in range(1, rings):
        phi = math.pi * r / rings
        zr = math.cos(phi)
        sr = math.sin(phi)
        for s in range(segments):
            th = math.tau * s / segments
            verts.append((cx + rx * sr * math.cos(th), cy + ry * sr * math.sin(th), cz + rz * zr))
    bottom = len(verts)
    verts.append((cx, cy, cz - rz))
    faces: list[tuple[int, ...]] = []
    for s in range(segments):
        ns = (s + 1) % segments
        faces.append((0, 1 + s, 1 + ns))
    for r in range(rings - 2):
        for s in range(segments):
            ns = (s + 1) % segments
            a = 1 + r * segments + s
            b = 1 + r * segments + ns
            c = 1 + (r + 1) * segments + ns
            d = 1 + (r + 1) * segments + s
            faces.append((a, b, c, d))
    last_ring = 1 + (rings - 2) * segments
    for s in range(segments):
        ns = (s + 1) % segments
        faces.append((last_ring + s, bottom, last_ring + ns))
    return mesh_object(name, verts, faces, collection, material, smooth=True, recalc=True)


def curve_object(
    name: str,
    points: Sequence[Sequence[float]],
    radius: float,
    collection: bpy.types.Collection,
    material: bpy.types.Material,
    *,
    cyclic: bool = False,
    resolution: int = 2,
) -> bpy.types.Object:
    data = bpy.data.curves.new(name + "_Curve", "CURVE")
    data.dimensions = "3D"
    data.resolution_u = resolution
    data.bevel_depth = radius
    data.bevel_resolution = 2
    spline = data.splines.new("POLY")
    spline.points.add(len(points) - 1)
    for point, co in zip(spline.points, points):
        point.co = (co[0], co[1], co[2], 1.0)
    spline.use_cyclic_u = cyclic
    obj = bpy.data.objects.new(name, data)
    collection.objects.link(obj)
    data.materials.append(material)
    return obj


def text_object(
    name: str,
    body: str,
    location: Sequence[float],
    size: float,
    rotation: Sequence[float],
    collection: bpy.types.Collection,
    material: bpy.types.Material,
    *,
    align: str = "CENTER",
    extrude: float = 0.0005,
) -> bpy.types.Object:
    data = bpy.data.curves.new(name + "_Text", "FONT")
    data.body = body
    data.size = size
    data.align_x = align
    data.align_y = "CENTER"
    data.extrude = extrude
    obj = bpy.data.objects.new(name, data)
    collection.objects.link(obj)
    obj.location = location
    obj.rotation_euler = rotation
    data.materials.append(material)
    return obj


def build_studio() -> tuple[bpy.types.Scene, bpy.types.Collection]:
    scene = bpy.context.scene
    studio = make_collection("Studio")
    ground_mat = make_material("Studio_Ground", (0.30, 0.32, 0.35), roughness=0.82, specular=0.2)
    cube_object("Studio_Ground", (0.0, 0.0, -0.020), (200.0, 200.0, 0.040), studio, ground_mat)
    world = bpy.data.worlds.new("Studio_World")
    world.node_tree.nodes["Background"].inputs["Color"].default_value = (0.30, 0.34, 0.40, 1.0)
    world.node_tree.nodes["Background"].inputs["Strength"].default_value = 0.45
    scene.world = world
    lights = [
        ("Key", (5.0, -5.0, 6.5), 1150.0, 5.0, (1.0, 0.98, 0.94)),
        ("Fill", (1.5, 6.0, 4.0), 550.0, 5.0, (0.80, 0.88, 1.0)),
        ("Rim", (-5.5, 4.0, 5.0), 850.0, 4.0, (1.0, 0.98, 0.94)),
        ("Front", (6.5, 0.0, 2.2), 850.0, 5.0, (1.0, 1.0, 1.0)),
    ]
    for name, location, energy, size, color in lights:
        data = bpy.data.lights.new(f"Studio_{name}", "AREA")
        data.energy = energy
        data.shape = "DISK"
        data.size = size
        data.color = color
        obj = bpy.data.objects.new(f"Studio_{name}", data)
        obj.location = location
        obj.rotation_euler = (Vector((0.0, 0.0, 0.55)) - obj.location).to_track_quat("-Z", "Y").to_euler()
        studio.objects.link(obj)
    return scene, studio


def make_camera(
    name: str,
    location: Sequence[float],
    target: Sequence[float],
    *,
    ortho_scale: float | None = None,
    lens: float = 55.0,
    up_hint: Sequence[float] = (0.0, 0.0, 1.0),
) -> bpy.types.Object:
    data = bpy.data.cameras.new(name)
    data.lens = lens
    data.sensor_width = 36.0
    data.clip_start = 0.01
    data.clip_end = 500.0
    if ortho_scale is not None:
        data.type = "ORTHO"
        data.ortho_scale = ortho_scale
    obj = bpy.data.objects.new(name, data)
    bpy.context.scene.collection.objects.link(obj)
    obj.location = location
    forward = (Vector(target) - obj.location).normalized()
    z_axis = -forward
    x_axis = Vector(up_hint).cross(z_axis).normalized()
    y_axis = z_axis.cross(x_axis).normalized()
    obj.rotation_euler = Matrix((x_axis, y_axis, z_axis)).transposed().to_quaternion().to_euler()
    return obj


def set_render_settings(scene: bpy.types.Scene) -> None:
    engine_items = set(bpy.types.RenderSettings.bl_rna.properties["engine"].enum_items.keys())
    scene.render.engine = "BLENDER_EEVEE_NEXT" if "BLENDER_EEVEE_NEXT" in engine_items else "BLENDER_EEVEE"
    scene.render.resolution_x = 1200
    scene.render.resolution_y = 1200
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGB"
    scene.render.film_transparent = False
    scene.render.image_settings.compression = 25
    scene.eevee.taa_render_samples = 64
    # Blender 5.1 EEVEE raytracing produces large false occluders on this
    # intentionally open shell.  Keep the stable non-raytraced preview path.
    for attr, value in (("use_gtao", True), ("use_shadows", True), ("use_raytracing", False)):
        if hasattr(scene.eevee, attr):
            setattr(scene.eevee, attr, value)
    scene.view_settings.view_transform = "AgX"
    try:
        scene.view_settings.look = "AgX - Medium High Contrast"
    except TypeError:
        pass
    scene.view_settings.exposure = 0.0
    scene.view_settings.gamma = 1.0


def world_bounds(objects: Iterable[bpy.types.Object]) -> tuple[Vector, Vector]:
    points: list[Vector] = []
    for obj in objects:
        if obj.type not in {"MESH", "CURVE", "FONT", "SURFACE"}:
            continue
        for corner in obj.bound_box:
            points.append(obj.matrix_world @ Vector(corner))
    if not points:
        return Vector((0.0, 0.0, 0.0)), Vector((0.0, 0.0, 0.0))
    return (
        Vector((min(p.x for p in points), min(p.y for p in points), min(p.z for p in points))),
        Vector((max(p.x for p in points), max(p.y for p in points), max(p.z for p in points))),
    )
