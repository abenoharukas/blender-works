#!/usr/bin/env python3
"""
Convert Edward P.'s free 3D Warehouse Porsche 911 Turbo (993) GLB into a clean,
1:1 scale (4.245 m), Arctic Silver Metallic glTF 2.0 PBR master asset.

Source:
  "Porsche 911 turbo 993" by Edward P.
  https://3dwarehouse.sketchup.com/model/df9ffad6-3efa-44ff-a366-9fcdf237e12b
  Direct public GLB (no login required):
  https://download-warehouse.sketchup.com/warehouse/v1.0/content/public/79fef100-79ec-44f6-a40a-37c5e611f2c0

Usage (from repository root):
  blender --background --factory-startup --python-exit-code 1 \
    --python porsche_993/convert_993_turbo.py
"""
import math
import os
import bpy
import bmesh
import mathutils

REPO = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
SRC_GLB = os.path.join(REPO, "porsche_993", "out", "edward_p_993_turbo_src.glb")
OUT_CLEAN_GLB = os.path.join(REPO, "model_viewer", "assets", "vehicles", "porsche_993_clean.glb")
OUT_PREVIEW_DIR = "/tmp/blender-works/porsche_993"

TARGET_LENGTH_M = 4.245  # Authentic Porsche 911 (993) Turbo overall length (4,245 mm)
COPYRIGHT = (
    '"Porsche 911 turbo 993" by Edward P. '
    '(https://3dwarehouse.sketchup.com/model/df9ffad6-3efa-44ff-a366-9fcdf237e12b). '
    'Modified: welded SketchUp triangles, smooth-by-angle normals, rescaled to 1:1 993 Turbo '
    'dimensions (4.245 m, grounded at y=0), rebuilt glTF 2.0 PBR clearcoat paint/glass/lamps/wheels.'
)


def make_pbr(
    name,
    color,
    metallic=0.0,
    roughness=0.5,
    alpha=1.0,
    coat=0.0,
    coat_roughness=0.04,
    ior=1.5,
    emission=None,
    emission_strength=0.0,
):
    mat = bpy.data.materials.get(name) or bpy.data.materials.new(name)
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
    if emission is not None and "Emission Color" in bsdf.inputs:
        bsdf.inputs["Emission Color"].default_value = (emission[0], emission[1], emission[2], 1.0)
        bsdf.inputs["Emission Strength"].default_value = emission_strength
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
    return mat


def assign_single_mat(obj, mat):
    obj.data.materials.clear()
    obj.data.materials.append(mat)
    for p in obj.data.polygons:
        p.material_index = 0


def main():
    if not os.path.isfile(SRC_GLB):
        raise FileNotFoundError(f"Missing source GLB: {SRC_GLB}")

    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=SRC_GLB)
    bpy.context.view_layer.update()

    # 1. Remove any non-mesh objects except empties used in hierarchy (we'll bake transforms first)
    mesh_objs = [o for o in bpy.data.objects if o.type == "MESH"]
    for o in mesh_objs:
        mw = o.matrix_world.copy()
        o.parent = None
        o.matrix_world = mw
    for o in list(bpy.data.objects):
        if o.type != "MESH":
            bpy.data.objects.remove(o, do_unlink=True)
    bpy.context.view_layer.update()

    # 2. Compute raw bounds (before reorienting) to split front fog vs turn lamps cleanly
    # Raw orientation: front = -X (-3.68), rear = +X (+0.27), Y = width (-0.35..+1.41, mid ~0.53), Z = up (0.01..1.24)
    bmin = mathutils.Vector((1e9, 1e9, 1e9))
    bmax = mathutils.Vector((-1e9, -1e9, -1e9))
    for o in mesh_objs:
        for v in o.data.vertices:
            wc = o.matrix_world @ v.co
            for i in range(3):
                bmin[i] = min(bmin[i], wc[i])
                bmax[i] = max(bmax[i], wc[i])
    raw_len = bmax.x - bmin.x
    raw_cy = 0.5 * (bmin.y + bmax.y)
    raw_cx = 0.5 * (bmin.x + bmax.x)
    print(f"Raw bbox: min={tuple(round(v,4) for v in bmin)} max={tuple(round(v,4) for v in bmax)} len={raw_len:.4f}")

    # 3. Create clean glTF 2.0 PBR materials
    mats = {
        # Porsche 92U Arctic Silver Metallic — iconic 993 Turbo launch color with glossy clearcoat
        "body_paint":       make_pbr("body_paint",       (0.66, 0.69, 0.73), metallic=0.78, roughness=0.22, coat=1.0, coat_roughness=0.035),
        # Classic 18" 993 Turbo Hollow-Spoke Twist alloys in bright metallic silver
        "wheel_rim":        make_pbr("wheel_rim",        (0.76, 0.78, 0.81), metallic=0.88, roughness=0.22, coat=0.4, coat_roughness=0.08),
        "wheel_tire":       make_pbr("wheel_tire",       (0.038, 0.040, 0.043), metallic=0.0, roughness=0.86),
        "brake_disc":       make_pbr("brake_disc",       (0.54, 0.56, 0.59), metallic=0.92, roughness=0.30),
        "chrome":           make_pbr("chrome",           (0.86, 0.88, 0.90), metallic=1.00, roughness=0.07),
        "mirror_glass":     make_pbr("mirror_glass",     (0.92, 0.94, 0.96), metallic=1.00, roughness=0.03),
        "trim_black":       make_pbr("trim_black",       (0.032, 0.034, 0.038), metallic=0.04, roughness=0.48),
        "grille_black":     make_pbr("grille_black",     (0.024, 0.026, 0.030), metallic=0.10, roughness=0.52),
        "undercarriage":    make_pbr("undercarriage",    (0.022, 0.023, 0.026), metallic=0.00, roughness=0.88),
        "interior_dark":    make_pbr("interior_dark",    (0.055, 0.058, 0.064), metallic=0.00, roughness=0.76),
        "interior_leather": make_pbr("interior_leather", (0.095, 0.098, 0.105), metallic=0.00, roughness=0.62),
        "cabin_glass":      make_pbr("cabin_glass",      (0.045, 0.065, 0.085), metallic=0.08, roughness=0.04, alpha=0.46, coat=0.8, coat_roughness=0.02),
        # Crystalline 993 Litronic headlamp lens look (cool metallic-glass specular reflection)
        "headlamp_lens":    make_pbr("headlamp_lens",    (0.72, 0.78, 0.86), metallic=0.62, roughness=0.05, coat=1.0, coat_roughness=0.02),
        "fog_lens":         make_pbr("fog_lens",         (0.78, 0.83, 0.89), metallic=0.50, roughness=0.06, coat=1.0, coat_roughness=0.025),
        "turn_amber":       make_pbr("turn_amber",       (0.90, 0.30, 0.015), metallic=0.12, roughness=0.08, coat=1.0, coat_roughness=0.03),
        "taillamp_red":     make_pbr("taillamp_red",     (0.62, 0.012, 0.014), metallic=0.10, roughness=0.07, coat=1.0, coat_roughness=0.025),
        "reverse_clear":    make_pbr("reverse_clear",    (0.86, 0.88, 0.90), metallic=0.20, roughness=0.08, coat=1.0, coat_roughness=0.03),
    }

    # 4. Remap every polygon cleanly based on source material + semantic object role
    # Known semantic object overrides for `Material` and `[0133_Gray]`:
    # - Material:
    #   Geom3D.008, .025, .026, .027, .028 -> door handles (black trim)
    #   Geom3D.011 -> rear roof spoiler housing (body_paint)
    #   Geom3D.016 -> 3rd brake light lens (taillamp_red)
    #   Geom3D.013 -> lower sill / floor (undercarriage)
    #   Geom3D.039 -> rear 'turbo' badge (chrome)
    #   Geom3D.057 -> mirror stalk base (body_paint)
    #   Geom3D.068, .070 -> rear reverse light lenses (reverse_clear)
    #   Geom3D.073 -> interior B-pillar / cabin liner (interior_leather)
    # - [0133_Gray]:
    #   Geom3D.004, .034, .049 -> brake discs (brake_disc)
    #   Geom3D.024 -> door handle recess/bar (trim_black)
    #   Geom3D.038 -> 'turbo' badge face (chrome)
    #   Geom3D.042, .043 -> dual exhaust tips (chrome)
    mat_map = {
        "[0136_Charcoal]":        "body_paint",
        "[Color_H23]":            "body_paint",       # front & rear bumperettes painted body color
        "[0132_LightGray]":       "wheel_rim",
        "[0137_Black]":           "wheel_tire",
        "[Color_I02]":            "grille_black",     # front lower intake slats
        "[Color_I25]":            "trim_black",       # rubber seals, grilles, window frames, floor
        "[Color_F25]":            "interior_dark",    # interior dashboard/trim & louvers
        "[Color_H25]":            "undercarriage",    # inner wheel arch liners
        "[0135_DarkGray]":        "interior_dark",    # dark inner structure / hubs
        "[Translucent_Glass_Gray]": "cabin_glass",
        "[0010_Snow]":            "headlamp_lens",
        "[0021_DarkRed]":         "taillamp_red",
        "[Color_H15]":            "mirror_glass",
    }

    obj_overrides = {
        "Geom3D.008": "trim_black",
        "Geom3D.025": "trim_black",
        "Geom3D.026": "trim_black",
        "Geom3D.027": "trim_black",
        "Geom3D.028": "trim_black",
        "Geom3D.024": "trim_black",
        "Geom3D.011": "body_paint",
        "Geom3D.016": "taillamp_red",
        "Geom3D.013": "undercarriage",
        "Geom3D.039": "chrome",
        "Geom3D.038": "chrome",
        "Geom3D.057": "body_paint",
        "Geom3D.068": "reverse_clear",
        "Geom3D.070": "reverse_clear",
        "Geom3D.073": "interior_leather",
        "Geom3D.004": "brake_disc",
        "Geom3D.034": "brake_disc",
        "Geom3D.049": "brake_disc",
        "Geom3D.042": "chrome",
        "Geom3D.043": "chrome",
    }

    # Build a clean merged mesh per semantic material so SketchUp's 76 fragmented objects
    # become ~16 clean named parts with welded vertices and smooth-by-angle normals!
    buckets = {k: [] for k in mats}
    for o in mesh_objs:
        me = o.data
        mw = o.matrix_world
        # Determine target material for each polygon
        for p in me.polygons:
            src_mat = me.materials[p.material_index].name if p.material_index < len(me.materials) and me.materials[p.material_index] else ""
            if src_mat == "[Color_B05]":
                # Separate objects: Geom3D.061/062 = outer amber turn signals, Geom3D.069/071 = inner clear fog lamps
                dst = "turn_amber" if o.name in ("Geom3D.061", "Geom3D.062") else "fog_lens"
            elif src_mat in ("Material", "[0133_Gray]") and o.name in obj_overrides:
                dst = obj_overrides[o.name]
            elif src_mat in mat_map:
                dst = mat_map[src_mat]
            else:
                dst = "trim_black"

            verts_w = [mw @ me.vertices[vi].co for vi in p.vertices]
            buckets[dst].append(verts_w)

    # Clear all raw objects and rebuild cleanly per semantic part
    for o in list(bpy.data.objects):
        bpy.data.objects.remove(o, do_unlink=True)
    for m in list(bpy.data.meshes):
        bpy.data.meshes.remove(m)
    for mat in list(bpy.data.materials):
        if mat.name not in mats:
            bpy.data.materials.remove(mat)

    scale = TARGET_LENGTH_M / raw_len
    # Transform: center X/Y, ground Z at tire bottom (bmin.z), rotate +90° around Z so front = -Y (matching R32), scale to 4.245 m
    rot_z90 = mathutils.Matrix.Rotation(math.pi / 2.0, 4, "Z")
    trans = mathutils.Matrix.Translation((-raw_cx, -raw_cy, -bmin.z))
    sc_mat = mathutils.Matrix.Scale(scale, 4)
    xform = sc_mat @ rot_z90 @ trans

    total_tris = 0
    total_verts = 0
    for part_name, faces_w in buckets.items():
        if not faces_w:
            continue
        bm = bmesh.new()
        for fverts in faces_w:
            bverts = [bm.verts.new(xform @ v) for v in fverts]
            try:
                bm.faces.new(bverts)
            except ValueError:
                pass
        # Weld SketchUp's split vertices cleanly
        bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=0.0005)
        bmesh.ops.dissolve_degenerate(bm, edges=bm.edges, dist=0.0001)
        # Ensure consistent outward winding on closed/shell parts
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)

        me = bpy.data.meshes.new(part_name)
        bm.to_mesh(me)
        bm.free()

        me.materials.append(mats[part_name])
        # Mark all polygons smooth, then add EdgeSplit modifier for crisp creases
        me.polygons.foreach_set("use_smooth", [True] * len(me.polygons))

        obj = bpy.data.objects.new(part_name, me)
        bpy.context.scene.collection.objects.link(obj)

        # Crease angle: slightly smoother on bodywork/wheels/glass, sharper on trim/grilles
        split_deg = 42.0 if part_name in ("body_paint", "cabin_glass", "headlamp_lens") else 34.0
        mod = obj.modifiers.new("EdgeSplit", "EDGE_SPLIT")
        mod.use_edge_angle = True
        mod.split_angle = math.radians(split_deg)
        mod.use_edge_sharp = False

        # Apply EdgeSplit so normals & vertex counts are finalized cleanly
        deps = bpy.context.evaluated_depsgraph_get()
        eval_me = obj.evaluated_get(deps).to_mesh()
        new_me = eval_me.copy()
        obj.evaluated_get(deps).to_mesh_clear()
        obj.modifiers.clear()
        old_me = obj.data
        obj.data = new_me
        bpy.data.meshes.remove(old_me)

        ptris = sum(max(0, len(p.vertices) - 2) for p in obj.data.polygons)
        pverts = len(obj.data.vertices)
        total_tris += ptris
        total_verts += pverts
        print(f"  part {part_name:18s}: {ptris:6d} tris | {pverts:6d} verts")

    # Verify final world bounds
    fbmin = mathutils.Vector((1e9, 1e9, 1e9))
    fbmax = mathutils.Vector((-1e9, -1e9, -1e9))
    for o in bpy.data.objects:
        if o.type != "MESH":
            continue
        for v in o.data.vertices:
            wc = o.matrix_world @ v.co
            for i in range(3):
                fbmin[i] = min(fbmin[i], wc[i])
                fbmax[i] = max(fbmax[i], wc[i])
    fsz = fbmax - fbmin
    print(f"TOTAL: {total_tris:,} tris | {total_verts:,} verts")
    print(f"Final Blender bbox: min={tuple(round(v,4) for v in fbmin)} max={tuple(round(v,4) for v in fbmax)} size={tuple(round(v,4) for v in fsz)}")

    # 5. Export clean GLB master
    os.makedirs(os.path.dirname(OUT_CLEAN_GLB), exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=OUT_CLEAN_GLB,
        export_format="GLB",
        export_yup=True,
        export_apply=True,
        export_texcoords=False,
        export_normals=True,
        export_materials="EXPORT",
        export_copyright=COPYRIGHT,
        export_cameras=False,
        export_lights=False,
    )
    print(f"Exported clean GLB: {OUT_CLEAN_GLB} ({os.path.getsize(OUT_CLEAN_GLB)/1024:.1f} KB)")

    # 6. Render 4 studio inspection views (front 3/4, rear 3/4, side, front low)
    scene = bpy.context.scene
    scene.render.engine = "BLENDER_EEVEE"
    scene.render.resolution_x = 960
    scene.render.resolution_y = 600
    scene.view_settings.view_transform = "AgX"

    world = bpy.data.worlds.new("Studio")
    scene.world = world
    world.use_nodes = True
    nt = world.node_tree
    nt.nodes.clear()
    wout = nt.nodes.new("ShaderNodeOutputWorld")
    bg = nt.nodes.new("ShaderNodeBackground")
    bg.inputs["Strength"].default_value = 1.0
    # Soft studio gradient sky
    tex_coord = nt.nodes.new("ShaderNodeTexCoord")
    sep = nt.nodes.new("ShaderNodeSeparateXYZ")
    ramp = nt.nodes.new("ShaderNodeValToRGB")
    ramp.color_ramp.elements[0].position = 0.0
    ramp.color_ramp.elements[0].color = (0.18, 0.20, 0.24, 1.0)
    ramp.color_ramp.elements[1].position = 0.65
    ramp.color_ramp.elements[1].color = (0.78, 0.82, 0.88, 1.0)
    nt.links.new(tex_coord.outputs["Generated"], sep.inputs["Vector"])
    nt.links.new(sep.outputs["Z"], ramp.inputs["Fac"])
    nt.links.new(ramp.outputs["Color"], bg.inputs["Color"])
    nt.links.new(bg.outputs["Background"], wout.inputs["Surface"])

    # Studio floor plane (for preview renders only; already exported GLB above!)
    bpy.ops.mesh.primitive_plane_add(size=30.0, location=(0, 0, 0))
    floor = bpy.context.active_object
    floor.data.materials.append(make_pbr("_studio_floor", (0.28, 0.30, 0.33), metallic=0.0, roughness=0.65))

    for lname, loc, rot, energy, size in [
        ("Key",  (4.5, -5.0, 4.2), (55, 0, 40),   450.0, 3.5),
        ("Fill", (-4.8, -3.5, 3.0), (65, 0, -50), 220.0, 4.0),
        ("Rim",  (-2.5, 5.5, 3.2), (65, 0, 155),  300.0, 3.5),
    ]:
        ld = bpy.data.lights.new(lname, "AREA")
        ld.energy = energy
        ld.size = size
        lo = bpy.data.objects.new(lname, ld)
        scene.collection.objects.link(lo)
        lo.location = loc
        direction = mathutils.Vector((0, 0, 0.6)) - lo.location
        lo.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()

    cd = bpy.data.cameras.new("Cam")
    cd.lens = 55
    co = bpy.data.objects.new("Cam", cd)
    scene.collection.objects.link(co)
    scene.camera = co

    os.makedirs(OUT_PREVIEW_DIR, exist_ok=True)
    views = [
        ("preview_front34.png", (3.2, -4.3, 1.30), (0.0, 0.0, 0.58)),
        ("preview_rear34.png",  (-3.2, 4.3, 1.32), (0.0, 0.0, 0.58)),
        ("preview_side.png",    (5.2, 0.0, 0.95),  (0.0, 0.0, 0.58)),
        ("preview_front.png",   (0.0, -4.8, 0.92), (0.0, 0.0, 0.55)),
    ]
    for fname, loc, tgt in views:
        co.location = loc
        co.rotation_euler = (mathutils.Vector(tgt) - co.location).to_track_quat("-Z", "Y").to_euler()
        scene.render.filepath = os.path.join(OUT_PREVIEW_DIR, fname)
        bpy.ops.render.render(write_still=True)


if __name__ == "__main__":
    main()
