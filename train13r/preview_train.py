"""Quick look at the extracted train GLB.

    blender --background --factory-startup --python-exit-code 1 \
      --python streets/vehicles_raw/train13r/preview_train.py

Writes three review images next to the export:
    out/train1000_consist.png     three cars nose-to-tail, 3/4 view
    out/train1000_cab_end_a.png   cab end, 3/4 view from +Y
    out/train1000_cab_end_b.png   cab end, 3/4 view from -Y (whichever reads as
                                  the nose)

Nothing is saved into the street library; this only checks that the geometry,
vertex colours and normals survived the WebGL -> glTF round trip.
"""

import math
import os
import sys

import bpy
from mathutils import Vector

HERE = os.path.dirname(os.path.abspath(__file__))
GLB = os.path.join(HERE, "out", os.environ.get("TRAIN_GLB", "train1000_ginza.glb"))
OUT = os.path.join(HERE, "out")
RENDER_OUT = "/tmp/blender-works/train13r"

# The three prototypes all come out of the simulator at the origin; lay them out
# nose-to-tail the way the consist is assembled in the app (16.5 m cars).
CAR_Y = {"lead_1000": -17.2, "coach_1000": 0.0, "rear_1000": 17.2,
         "lead_5500": -19.0, "coach_5500": 0.0, "rear_5500": 19.0}


TEX = {
    "atlas": os.path.join(OUT, "tex", "atlas.png"),
    "screen": os.path.join(OUT, "tex", "screen.png"),
}


def wire_textures():
    """The `atlas` / `screen` meshes are plain textured quads in the simulator:
    their `map` is a canvas texture generated at runtime, which we dumped to
    out/tex/. Hook those images up so the signage survives."""
    for o in bpy.context.scene.objects:
        if o.type != "MESH":
            continue
        key = o.name.split(".")[0]
        if key not in TEX or not os.path.exists(TEX[key]):
            continue
        mat = bpy.data.materials.new(f"Train_{key}_atlas")
        mat.use_nodes = True
        nt = mat.node_tree
        bsdf = nt.nodes["Principled BSDF"]
        bsdf.inputs["Roughness"].default_value = 0.65
        bsdf.inputs["Metallic"].default_value = 0.0
        if key == "screen":
            bsdf.inputs["Emission Color"].default_value = (1, 1, 1, 1)
            bsdf.inputs["Emission Strength"].default_value = 1.4
        tex = nt.nodes.new("ShaderNodeTexImage")
        tex.image = bpy.data.images.load(TEX[key])
        tex.location = (-380, 220)
        # NOTE: the cab-end sign quads in the simulator face inward, so the
        # destination/side signs read mirrored when seen from outside - exactly
        # as they do in the simulator's own exterior view. Left untouched.
        nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
        o.data.materials.clear()
        o.data.materials.append(mat)


def import_and_layout():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=GLB)
    # The glTF importer keeps one empty per car, with the body/glass/atlas/screen
    # meshes parented to it - shift those, not the individual meshes.
    for o in bpy.context.scene.objects:
        if o.type == "EMPTY" and o.name in CAR_Y:
            o.location.y += CAR_Y[o.name]
    bpy.context.view_layer.update()
    wire_textures()
    return [o for o in bpy.context.scene.objects if o.type == "MESH"]


def bounds(objs):
    lo = Vector((1e9,) * 3)
    hi = Vector((-1e9,) * 3)
    for o in objs:
        for corner in o.bound_box:
            w = o.matrix_world @ Vector(corner)
            lo = Vector((min(lo[i], w[i]) for i in range(3)))
            hi = Vector((max(hi[i], w[i]) for i in range(3)))
    return lo, hi


def setup_scene():
    scene = bpy.context.scene
    for name in ("BLENDER_EEVEE_NEXT", "BLENDER_EEVEE"):
        try:
            scene.render.engine = name
            break
        except TypeError:
            continue
    scene.render.film_transparent = False
    scene.view_settings.view_transform = "Filmic" if "Filmic" in [
        v.name for v in scene.view_settings.bl_rna.properties["view_transform"].enum_items
    ] else scene.view_settings.view_transform

    world = bpy.data.worlds.new("W")
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes["Background"]
    bg.inputs[0].default_value = (0.30, 0.33, 0.38, 1.0)
    bg.inputs[1].default_value = 1.2

    for loc, energy, rot in (
        ((6, -14, 12), 26000, (math.radians(52), 0, math.radians(24))),
        ((-11, 12, 9), 14000, (math.radians(58), 0, math.radians(-28))),
    ):
        data = bpy.data.lights.new("L", type="AREA")
        data.energy = energy
        data.size = 9.0
        obj = bpy.data.objects.new("L", data)
        obj.location = loc
        obj.rotation_euler = rot
        bpy.context.collection.objects.link(obj)

    lo, hi = bounds([o for o in scene.objects if o.type == "MESH"])
    bpy.ops.mesh.primitive_plane_add(size=160, location=(0, 0, lo.z - 0.01))
    ground = bpy.context.object
    mat = bpy.data.materials.new("Ground")
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes["Principled BSDF"]
    bsdf.inputs["Base Color"].default_value = (0.34, 0.34, 0.36, 1)
    bsdf.inputs["Roughness"].default_value = 0.9
    ground.data.materials.append(mat)


def shoot(path, loc, target, lens=50.0, res=(1600, 900)):
    scene = bpy.context.scene
    cam_data = bpy.data.cameras.new("C")
    cam_data.lens = lens
    cam = bpy.data.objects.new("C", cam_data)
    cam.location = loc
    bpy.context.collection.objects.link(cam)
    cam.rotation_euler = (Vector(target) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()
    scene.camera = cam
    scene.render.resolution_x, scene.render.resolution_y = res
    scene.render.resolution_percentage = 100
    scene.render.filepath = path
    scene.render.image_settings.file_format = "PNG"
    bpy.ops.render.render(write_still=True)
    bpy.data.objects.remove(cam, do_unlink=True)


def main():
    objs = import_and_layout()
    if not objs:
        sys.exit("no meshes imported")
    lo, hi = bounds(objs)
    floor = lo.z
    print(f"[train] meshes={len(objs)} size={tuple(round(v, 2) for v in (hi - lo))}")

    setup_scene()

    os.makedirs(RENDER_OUT, exist_ok=True)

    # three-car consist, 3/4 from the track side
    shoot(
        os.path.join(RENDER_OUT, os.environ.get("TRAIN_GLB", "train1000_ginza.glb").replace(".glb", "") + "_consist.png"),
        (-26.0, -34.0, floor + 11.0),
        (0.0, 0.0, floor + 1.7),
        lens=45,
    )

    lead = [o for o in objs if (o.parent and o.parent.name.startswith("lead_"))]
    llo, lhi = bounds(lead)
    cy = (llo.y + lhi.y) * 0.5
    for tag, y_sign in (("a", 1), ("b", -1)):
        y_end = lhi.y + 1.5 if y_sign > 0 else llo.y - 1.5
        shoot(
            os.path.join(RENDER_OUT, os.environ.get("TRAIN_GLB", "train1000_ginza.glb").replace(".glb", "") + f"_cab_{tag}.png"),
            (-8.2, y_end + y_sign * 8.5, floor + 3.0),
            (0.0, cy, floor + 1.6),
            lens=50,
        )


main()
