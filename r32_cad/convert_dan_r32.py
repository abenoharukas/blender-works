#!/usr/bin/env python3
"""
Convert Dan_man5000's free CC-BY 4.0 Nissan Skyline GT-R (R32) Blender scene
into a clean, 1:1 scale, Crystal White (326), glTF 2.0 PBR master asset.

Source:
  "Nissan skyline r32 gt-r (improved)" by Dan_man5000
  https://sketchfab.com/3d-models/nissan-skyline-r32-gt-r-improved-81b21ffb76854051923c5c6425c79d2d
  License: CC Attribution 4.0 (https://creativecommons.org/licenses/by/4.0/)

Usage (from repository root):
  blender --background --factory-startup --python-exit-code 1 \
    --python r32_cad/convert_dan_r32.py
"""
import os
import sys
import bpy
import mathutils

REPO = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
SRC_BLEND = os.path.join(REPO, "r32_cad", "out", "dan_man5000_r32.blend")
PLATE_PNG = os.path.join(REPO, "r32_cad", "out", "jp_plate_r32.png")
OUT_RAW_GLB = os.path.join(REPO, "r32_cad", "out", "dan_r32_white_raw.glb")

TARGET_LENGTH_M = 4.545  # Authentic BNR32 overall length (4,545 mm)
COPYRIGHT = (
    '"Nissan skyline r32 gt-r (improved)" by Dan_man5000 '
    '(https://sketchfab.com/3d-models/nissan-skyline-r32-gt-r-improved-81b21ffb76854051923c5c6425c79d2d), '
    'licensed under CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/). '
    'Modified: rescaled to 1:1 BNR32 dimensions (4.545 m), repainted 326 Crystal White, '
    'rebuilt glTF PBR glass/lamps and Japanese plate texture.'
)


def make_pbr(mat, color, metallic=0.0, roughness=0.5, alpha=1.0, coat=0.0, coat_roughness=0.04, ior=1.5):
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Base Color"].default_value = (color[0], color[1], color[2], 1.0)
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Alpha"].default_value = alpha
    if "IOR" in bsdf.inputs:
        bsdf.inputs["IOR"].default_value = ior
    if coat > 0.0 and "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = coat
        bsdf.inputs["Coat Roughness"].default_value = coat_roughness
        if "Coat IOR" in bsdf.inputs:
            bsdf.inputs["Coat IOR"].default_value = 1.5
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    if alpha < 0.999:
        if hasattr(mat, "blend_method"):
            mat.blend_method = "BLEND"
        if hasattr(mat, "surface_render_method"):
            mat.surface_render_method = "BLENDED"
    else:
        if hasattr(mat, "blend_method"):
            mat.blend_method = "OPAQUE"
        if hasattr(mat, "surface_render_method"):
            mat.surface_render_method = "DITHERED"
    return bsdf, nt


def make_plate_material(mat, img_path):
    bsdf, nt = make_pbr(mat, (0.95, 0.95, 0.93), metallic=0.10, roughness=0.34, alpha=1.0)
    img = bpy.data.images.load(img_path, check_existing=True)
    img.pack()
    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.image = img
    nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])


def main():
    if not os.path.isfile(SRC_BLEND):
        raise FileNotFoundError(f"Missing source blend: {SRC_BLEND}")
    if not os.path.isfile(PLATE_PNG):
        raise FileNotFoundError(f"Missing plate texture: {PLATE_PNG}")

    bpy.ops.wm.open_mainfile(filepath=SRC_BLEND)

    # 1. Remove any non-mesh objects (cameras, lights, empties)
    for obj in list(bpy.data.objects):
        if obj.type != "MESH":
            bpy.data.objects.remove(obj, do_unlink=True)

    # 2. Split `clear glass` on Cube.001 into `headlamp_lens` (front y < -3.5) and `cabin_glass`
    body_obj = bpy.data.objects["Cube.001"]
    clear_mat = bpy.data.materials["clear glass"]
    headlamp_mat = bpy.data.materials.new("headlamp_lens")
    cabin_mat = clear_mat
    cabin_mat.name = "cabin_glass"

    body_obj.data.materials.append(headlamp_mat)
    headlamp_slot = len(body_obj.data.materials) - 1
    cabin_slot = [i for i, m in enumerate(body_obj.data.materials) if m == cabin_mat][0]

    front_lamp_count = 0
    cabin_count = 0
    for poly in body_obj.data.polygons:
        if poly.material_index == cabin_slot:
            wc = body_obj.matrix_world @ poly.center
            if wc.y < -3.5:
                poly.material_index = headlamp_slot
                front_lamp_count += 1
            else:
                cabin_count += 1
    print(f"Split glass: headlamp_lens={front_lamp_count} polys, cabin_glass={cabin_count} polys")

    # 3. Clean & rebuild all active materials as standard glTF 2.0 PBR
    pbr_specs = {
        # Nissan 326 Crystal White — balanced luminance so sculpted fender flares & creases stay crisp
        "car paint":        dict(color=(0.84, 0.855, 0.87), metallic=0.04, roughness=0.14, coat=1.0, coat_roughness=0.04),
        "cabin_glass":      dict(color=(0.05, 0.075, 0.10), metallic=0.10, roughness=0.05, alpha=0.44),
        "headlamp_lens":    dict(color=(0.90, 0.95, 1.00),  metallic=0.06, roughness=0.03, alpha=0.16),
        "orange glass":     dict(color=(0.88, 0.24, 0.008), metallic=0.08, roughness=0.08, alpha=0.88),
        "dark red glass":   dict(color=(0.40, 0.008, 0.008), metallic=0.08, roughness=0.08, alpha=0.94),
        "red glass":        dict(color=(0.68, 0.012, 0.012), metallic=0.08, roughness=0.08, alpha=0.92),
        "backlight":        dict(color=(0.82, 0.84, 0.86),  metallic=0.10, roughness=0.14),
        "backlight chrome": dict(color=(0.78, 0.80, 0.83),  metallic=1.00, roughness=0.08),
        "chrome":           dict(color=(0.78, 0.80, 0.83),  metallic=1.00, roughness=0.09),
        "mirror":           dict(color=(0.92, 0.94, 0.96),  metallic=1.00, roughness=0.04),
        # Factory BNR32 16" forged 5-spoke alloys in classic gunmetal grey
        "wheel metal":      dict(color=(0.24, 0.26, 0.29),  metallic=0.84, roughness=0.26),
        "rubber.001":       dict(color=(0.045, 0.047, 0.05), metallic=0.00, roughness=0.86),
        "brake disc.001":   dict(color=(0.58, 0.60, 0.63),  metallic=0.92, roughness=0.30),
        "brake disc1.001":  dict(color=(0.08, 0.085, 0.095), metallic=0.45, roughness=0.38),
        "interior":         dict(color=(0.055, 0.058, 0.065), metallic=0.00, roughness=0.80),
        "plastic":          dict(color=(0.035, 0.038, 0.042), metallic=0.04, roughness=0.48),
        "plastic.003":      dict(color=(0.035, 0.038, 0.042), metallic=0.04, roughness=0.48),
        "misc":             dict(color=(0.02, 0.022, 0.025), metallic=0.06, roughness=0.16),
        "nothing.":         dict(color=(0.02, 0.02, 0.022), metallic=0.00, roughness=0.92),
        "metal":            dict(color=(0.74, 0.76, 0.78),  metallic=0.95, roughness=0.20),
        "logo1":            dict(color=(0.88, 0.90, 0.92),  metallic=0.96, roughness=0.14),
        "logo2":            dict(color=(0.82, 0.02, 0.025), metallic=0.65, roughness=0.16),
        "logo3":            dict(color=(0.26, 0.05, 0.045), metallic=0.15, roughness=0.38),
        "logo4":            dict(color=(0.86, 0.87, 0.89),  metallic=0.20, roughness=0.30),
    }
    for mname, spec in pbr_specs.items():
        mat = bpy.data.materials.get(mname)
        if mat is not None:
            make_pbr(mat, **spec)

    plate_mat = bpy.data.materials.get("numberplate.001")
    if plate_mat is not None:
        make_plate_material(plate_mat, PLATE_PNG)

    # 4. Purge orphan materials, node groups, and unused 4K images (drops ~45 MB of unused brake textures)
    for mat in list(bpy.data.materials):
        if mat.users == 0:
            bpy.data.materials.remove(mat)
    for img in list(bpy.data.images):
        if img.name != os.path.basename(PLATE_PNG):
            bpy.data.images.remove(img, do_unlink=True)
    for ng in list(bpy.data.node_groups):
        if ng.type == "SHADER" and ng.users == 0:
            bpy.data.node_groups.remove(ng)

    # Remove unused UV layers on untextured meshes (keep UVMap on license plates only)
    for obj in bpy.data.objects:
        if obj.type != "MESH":
            continue
        if "jpnumberplate" in obj.name:
            for uv in list(obj.data.uv_layers):
                if uv.name != "UVMap":
                    obj.data.uv_layers.remove(uv)
        else:
            for uv in list(obj.data.uv_layers):
                obj.data.uv_layers.remove(uv)

    # 5. Compute exact body length & wheel ground contact, then rescale to 1:1 BNR32 (4.545 m)
    depsgraph = bpy.context.evaluated_depsgraph_get()
    body_me = body_obj.evaluated_get(depsgraph).to_mesh()
    body_pts = [body_obj.matrix_world @ v.co for v in body_me.vertices]
    bx_min = min(p.x for p in body_pts)
    bx_max = max(p.x for p in body_pts)
    by_min = min(p.y for p in body_pts)
    by_max = max(p.y for p in body_pts)
    body_len = by_max - by_min
    body_obj.evaluated_get(depsgraph).to_mesh_clear()

    z_min = 1e9
    for obj in bpy.data.objects:
        if obj.type == "MESH" and obj.name.startswith("WHEEL"):
            me = obj.evaluated_get(depsgraph).to_mesh()
            for v in me.vertices:
                z_min = min(z_min, (obj.matrix_world @ v.co).z)
            obj.evaluated_get(depsgraph).to_mesh_clear()

    cx = 0.5 * (bx_min + bx_max)
    cy = 0.5 * (by_min + by_max)
    scale = TARGET_LENGTH_M / body_len
    print(f"Rescaling: body_len={body_len:.4f} -> {TARGET_LENGTH_M:.3f} m (scale={scale:.6f}), center=({cx:.4f},{cy:.4f}), wheel_z_min={z_min:.4f}")

    # Parent all objects to a root transform empty, center & scale, then bake transforms cleanly
    root = bpy.data.objects.new("R32_Root", None)
    bpy.context.scene.collection.objects.link(root)
    root.location = (cx, cy, z_min)
    bpy.context.view_layer.update()

    mesh_objs = [o for o in bpy.data.objects if o.type == "MESH"]
    for o in mesh_objs:
        mw = o.matrix_world.copy()
        o.parent = root
        o.matrix_parent_inverse = root.matrix_world.inverted()
        o.matrix_world = mw

    root.location = (0.0, 0.0, 0.0)
    root.scale = (scale, scale, scale)
    bpy.context.view_layer.update()

    # Detach keeping world transforms and remove helper empty
    for o in mesh_objs:
        mw = o.matrix_world.copy()
        o.parent = None
        o.matrix_world = mw
    bpy.data.objects.remove(root, do_unlink=True)
    bpy.context.view_layer.update()

    # Give objects clean semantic names
    rename_map = {
        "Cube": "interior_cockpit",
        "Cube.001": "body_shell",
        "Cube.002": "door_keyhole",
        "Cube.003": "trunk_keyhole",
        "Cylinder": "exhaust",
        "Plane": "emblems",
        "Plane.002": "skyline_letters",
        "WHEEL": "wheel_FL",
        "WHEEL.001": "wheel_RL",
        "WHEEL.002": "wheel_RR",
        "WHEEL.003": "wheel_FR",
        "brakes": "brake_FL",
        "brakes.001": "brake_RL",
        "brakes.002": "brake_RR",
        "brakes.003": "brake_FR",
        "jpnumberplate.001": "plate_rear",
        "jpnumberplate.002": "plate_front",
        "screen wipers.001": "wipers",
    }
    for old, new in rename_map.items():
        if old in bpy.data.objects:
            bpy.data.objects[old].name = new

    # Verify final world bounds
    depsgraph = bpy.context.evaluated_depsgraph_get()
    bmin = mathutils.Vector((1e9, 1e9, 1e9))
    bmax = mathutils.Vector((-1e9, -1e9, -1e9))
    for o in [o for o in bpy.data.objects if o.type == "MESH"]:
        me = o.evaluated_get(depsgraph).to_mesh()
        for v in me.vertices:
            wc = o.matrix_world @ v.co
            for i in range(3):
                bmin[i] = min(bmin[i], wc[i])
                bmax[i] = max(bmax[i], wc[i])
        o.evaluated_get(depsgraph).to_mesh_clear()
    sz = bmax - bmin
    print(f"Final Blender bbox: min={tuple(round(v,4) for v in bmin)} max={tuple(round(v,4) for v in bmax)} size={tuple(round(v,4) for v in sz)}")

    # 6. Export glTF 2.0 binary (.glb) with CC-BY 4.0 copyright embedded
    bpy.ops.export_scene.gltf(
        filepath=OUT_RAW_GLB,
        export_format="GLB",
        export_yup=True,
        export_apply=True,
        export_texcoords=True,
        export_normals=True,
        export_materials="EXPORT",
        export_copyright=COPYRIGHT,
        export_image_format="AUTO",
        export_cameras=False,
        export_lights=False,
    )
    print(f"Exported raw GLB: {OUT_RAW_GLB} ({os.path.getsize(OUT_RAW_GLB) / 1024:.1f} KB)")


if __name__ == "__main__":
    main()
