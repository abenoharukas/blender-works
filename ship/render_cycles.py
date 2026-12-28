"""Render a Cycles blue-hour twilight ocean shot of the ship from elegant_ship.blend.

By default this renders the exact 3D Viewport angle saved inside
``works/ship/out/elegant_ship.blend`` (press Cmd+S in Blender at the angle you
like, then run this script).  You can also pass ``--cam CAM_Hero`` (or
``CAM_Bow``, ``CAM_Side``, ``CAM_Aerial``, ``CAM_Overview``).

Usage:
    /Applications/Blender.app/Contents/MacOS/Blender --background \
        --factory-startup --python-exit-code 1 \
        --python works/ship/render_cycles.py
    ... --python works/ship/render_cycles.py -- --samples 128 --cam viewport
    ... --python works/ship/render_cycles.py -- --samples 128 --cam CAM_Hero
"""

from __future__ import annotations

import argparse
import math
import os
import sys

import bpy
from mathutils import Vector

HERE = os.path.dirname(os.path.abspath(__file__))
DEFAULT_BLEND = os.path.join(HERE, "out", "elegant_ship.blend")
DEFAULT_OUT = "/tmp/blender-works/ship/ship_blue_hour_cycles.png"


def is_glass_material(name: str) -> bool:
    return name.startswith("Glass") or name == "Window_Glass"


def build_blue_hour_ocean_world() -> None:
    """Civil-twilight blue-hour ocean sky: deep sapphire zenith fading to
    luminous cobalt and a subtle warm sunset afterglow along the horizon."""
    world = bpy.data.worlds.new("Ship_BlueHour_Sky")
    bpy.context.scene.world = world
    world.use_nodes = True
    nt = world.node_tree
    nt.nodes.clear()

    out = nt.nodes.new("ShaderNodeOutputWorld")
    bg = nt.nodes.new("ShaderNodeBackground")
    tc = nt.nodes.new("ShaderNodeTexCoord")
    sep = nt.nodes.new("ShaderNodeSeparateXYZ")

    z_map = nt.nodes.new("ShaderNodeMapRange")
    z_map.clamp = True
    z_map.inputs["From Min"].default_value = -0.04
    z_map.inputs["From Max"].default_value = 0.78
    z_map.inputs["To Min"].default_value = 0.0
    z_map.inputs["To Max"].default_value = 1.0

    ramp = nt.nodes.new("ShaderNodeValToRGB")
    stops = [
        (0.00, (0.22, 0.17, 0.34, 1.0)),   # twilight violet-rose horizon
        (0.10, (0.10, 0.16, 0.38, 1.0)),   # rich dusk indigo
        (0.28, (0.042, 0.095, 0.28, 1.0)), # deep blue-hour cobalt
        (0.58, (0.016, 0.044, 0.17, 1.0)), # twilight sapphire
        (0.86, (0.007, 0.020, 0.095, 1.0)),
        (1.00, (0.004, 0.012, 0.060, 1.0)),
    ]
    els = ramp.color_ramp.elements
    while len(els) > 1:
        els.remove(els[-1])
    els[0].position, els[0].color = stops[0]
    for pos, col in stops[1:]:
        el = els.new(pos)
        el.color = col

    # Soft warm sunset afterglow low on the forward-port horizon.
    glow_dot = nt.nodes.new("ShaderNodeVectorMath")
    glow_dot.operation = "DOT_PRODUCT"
    sun_dir = Vector((-0.82, -0.55, 0.06)).normalized()
    glow_dot.inputs[1].default_value = (sun_dir.x, sun_dir.y, sun_dir.z)

    glow_az = nt.nodes.new("ShaderNodeMapRange")
    glow_az.clamp = True
    glow_az.inputs["From Min"].default_value = 0.20
    glow_az.inputs["From Max"].default_value = 1.0
    glow_az.inputs["To Min"].default_value = 0.0
    glow_az.inputs["To Max"].default_value = 1.0

    horizon_band = nt.nodes.new("ShaderNodeMapRange")
    horizon_band.clamp = True
    horizon_band.inputs["From Min"].default_value = 0.0
    horizon_band.inputs["From Max"].default_value = 0.22
    horizon_band.inputs["To Min"].default_value = 1.0
    horizon_band.inputs["To Max"].default_value = 0.0

    glow_fac = nt.nodes.new("ShaderNodeMath")
    glow_fac.operation = "MULTIPLY"
    glow_scale = nt.nodes.new("ShaderNodeMath")
    glow_scale.operation = "MULTIPLY"
    glow_scale.inputs[1].default_value = 0.52

    sky_mix = nt.nodes.new("ShaderNodeMix")
    sky_mix.data_type = "RGBA"
    sky_mix.blend_type = "MIX"
    sky_mix.inputs["B"].default_value = (0.64, 0.30, 0.22, 1.0)

    nt.links.new(tc.outputs["Generated"], sep.inputs["Vector"])
    nt.links.new(sep.outputs["Z"], z_map.inputs["Value"])
    nt.links.new(z_map.outputs["Result"], ramp.inputs["Fac"])

    nt.links.new(tc.outputs["Generated"], glow_dot.inputs[0])
    nt.links.new(glow_dot.outputs["Value"], glow_az.inputs["Value"])
    nt.links.new(sep.outputs["Z"], horizon_band.inputs["Value"])
    nt.links.new(glow_az.outputs["Result"], glow_fac.inputs[0])
    nt.links.new(horizon_band.outputs["Result"], glow_fac.inputs[1])
    nt.links.new(glow_fac.outputs["Value"], glow_scale.inputs[0])

    nt.links.new(glow_scale.outputs["Value"], sky_mix.inputs["Factor"])
    nt.links.new(ramp.outputs["Color"], sky_mix.inputs["A"])
    nt.links.new(sky_mix.outputs["Result"], bg.inputs["Color"])

    bg.inputs["Strength"].default_value = 1.25
    nt.links.new(bg.outputs["Background"], out.inputs["Surface"])


def setup_blue_hour_lights() -> None:
    """Replace midday sun and remove any legacy shadowless interior point lights
    so only the modelled starry ceiling downlights illuminate the ship interior."""
    for ob in list(bpy.data.objects):
        if ob.type != "LIGHT":
            continue
        if ob.name in ("Sun", "Sky_Fill") or ob.name.startswith("Ship_Interior_Light_"):
            bpy.data.objects.remove(ob, do_unlink=True)

    # Soft low-angle dusk rim light grazing the bow and superstructure.
    rim_data = bpy.data.lights.new("BlueHour_RimSun", type="SUN")
    rim_data.energy = 0.55
    rim_data.color = (1.0, 0.78, 0.62)
    rim_data.angle = math.radians(10.0)
    rim = bpy.data.objects.new("BlueHour_RimSun", rim_data)
    bpy.context.scene.collection.objects.link(rim)
    rim_dir = Vector((0.78, 0.56, -0.26)).normalized()
    rim.rotation_euler = rim_dir.to_track_quat("-Z", "Y").to_euler()


def upgrade_materials_for_cycles() -> None:
    """Convert EEVEE preview glass to noise-free Cycles Architectural Thin Glass,
    upgrade ocean waves, add subtle pool underwater glow, and tune downlights."""
    for mat in bpy.data.materials:
        if not mat or not mat.use_nodes:
            continue
        nt = mat.node_tree

        # 1) Single-sided SketchUp glazing -> Cycles Architectural Thin Glass:
        #    Fresnel (IOR 1.52) mixes Transparent + sharp Glossy, and shadow
        #    rays pass straight through cleanly with zero lens distortion.
        if is_glass_material(mat.name):
            nt.nodes.clear()
            out = nt.nodes.new("ShaderNodeOutputMaterial")
            trans = nt.nodes.new("ShaderNodeBsdfTransparent")
            trans.inputs["Color"].default_value = (0.94, 0.97, 1.0, 1.0)

            glossy = nt.nodes.new("ShaderNodeBsdfGlossy")
            glossy.inputs["Color"].default_value = (0.96, 0.98, 1.0, 1.0)
            glossy.inputs["Roughness"].default_value = 0.015

            fresnel = nt.nodes.new("ShaderNodeFresnel")
            fresnel.inputs["IOR"].default_value = 1.52

            # Cap reflection slightly at extreme grazing angles so cabins stay readable.
            clamp_f = nt.nodes.new("ShaderNodeMapRange")
            clamp_f.clamp = True
            clamp_f.inputs["From Min"].default_value = 0.0
            clamp_f.inputs["From Max"].default_value = 1.0
            clamp_f.inputs["To Min"].default_value = 0.06
            clamp_f.inputs["To Max"].default_value = 0.82

            glass_mix = nt.nodes.new("ShaderNodeMixShader")
            lp = nt.nodes.new("ShaderNodeLightPath")
            shadow_trans = nt.nodes.new("ShaderNodeBsdfTransparent")
            shadow_trans.inputs["Color"].default_value = (1.0, 1.0, 1.0, 1.0)
            shadow_mix = nt.nodes.new("ShaderNodeMixShader")

            nt.links.new(fresnel.outputs["Fac"], clamp_f.inputs["Value"])
            nt.links.new(clamp_f.outputs["Result"], glass_mix.inputs[0])
            nt.links.new(trans.outputs[0], glass_mix.inputs[1])
            nt.links.new(glossy.outputs[0], glass_mix.inputs[2])

            nt.links.new(lp.outputs["Is Shadow Ray"], shadow_mix.inputs[0])
            nt.links.new(glass_mix.outputs[0], shadow_mix.inputs[1])
            nt.links.new(shadow_trans.outputs[0], shadow_mix.inputs[2])
            nt.links.new(shadow_mix.outputs[0], out.inputs["Surface"])
            continue

        bsdf = nt.nodes.get("Principled BSDF")
        if not bsdf:
            continue

        # 2) Starry ceiling downlights: tuned for Cycles physical bounce under AgX.
        if mat.name == "Ship_Light_Warm":
            bsdf.inputs["Emission Color"].default_value = (1.0, 0.52, 0.20, 1.0)
            bsdf.inputs["Emission Strength"].default_value = 110.0
        elif mat.name == "Ship_Light_Daylight":
            bsdf.inputs["Emission Color"].default_value = (0.70, 0.84, 1.0, 1.0)
            bsdf.inputs["Emission Strength"].default_value = 80.0
        elif mat.name == "Pool_Water":
            # Subtle turquoise underwater pool illumination at blue hour.
            bsdf.inputs["Roughness"].default_value = 0.04
            bsdf.inputs["Emission Color"].default_value = (0.10, 0.76, 0.86, 1.0)
            bsdf.inputs["Emission Strength"].default_value = 1.6
        elif mat.name == "Sea_Water":
            # Multi-scale twilight ocean swells + wind ripples.
            nt.nodes.clear()
            out = nt.nodes.new("ShaderNodeOutputMaterial")
            bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
            bsdf.inputs["Base Color"].default_value = (0.004, 0.020, 0.038, 1.0)
            bsdf.inputs["Roughness"].default_value = 0.065
            bsdf.inputs["Metallic"].default_value = 0.0
            bsdf.inputs["IOR"].default_value = 1.333
            bsdf.inputs["Specular IOR Level"].default_value = 0.58

            tc = nt.nodes.new("ShaderNodeTexCoord")
            mapping = nt.nodes.new("ShaderNodeMapping")
            # Slightly elongate swells perpendicular to sailing direction (+X).
            mapping.inputs["Scale"].default_value = (1.0, 0.65, 1.0)

            swell = nt.nodes.new("ShaderNodeTexNoise")
            swell.inputs["Scale"].default_value = 0.038
            swell.inputs["Detail"].default_value = 5.0
            swell.inputs["Roughness"].default_value = 0.55

            ripple = nt.nodes.new("ShaderNodeTexNoise")
            ripple.inputs["Scale"].default_value = 0.42
            ripple.inputs["Detail"].default_value = 7.0
            ripple.inputs["Roughness"].default_value = 0.58

            mix_h = nt.nodes.new("ShaderNodeMath")
            mix_h.operation = "ADD"
            scale_r = nt.nodes.new("ShaderNodeMath")
            scale_r.operation = "MULTIPLY"
            scale_r.inputs[1].default_value = 0.28

            bump = nt.nodes.new("ShaderNodeBump")
            bump.inputs["Strength"].default_value = 0.34
            bump.inputs["Distance"].default_value = 1.2

            nt.links.new(tc.outputs["Object"], mapping.inputs["Vector"])
            nt.links.new(mapping.outputs["Vector"], swell.inputs["Vector"])
            nt.links.new(mapping.outputs["Vector"], ripple.inputs["Vector"])
            nt.links.new(ripple.outputs["Fac"], scale_r.inputs[0])
            nt.links.new(swell.outputs["Fac"], mix_h.inputs[0])
            nt.links.new(scale_r.outputs["Value"], mix_h.inputs[1])
            nt.links.new(mix_h.outputs["Value"], bump.inputs["Height"])
            nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])
            nt.links.new(bsdf.outputs[0], out.inputs["Surface"])


def add_sailing_wake() -> None:
    """Add a subtle procedural foam wake trailing aft from the vertical axe bow
    and stern so the ship reads as actively cruising through the sea."""
    me = bpy.data.meshes.new("Ship_Wake_mesh")
    # Plane covering from bow stem (-165 m) to 520 m aft, width +-120 m.
    verts = [(-166.0, -120.0, -0.14), (520.0, -120.0, -0.14),
             (520.0, 120.0, -0.14), (-166.0, 120.0, -0.14)]
    me.from_pydata(verts, [], [(0, 1, 2, 3)])
    uv_layer = me.uv_layers.new(name="UVMap")
    # UV.x: 0 at bow (-166) -> 1 at far aft (+520); UV.y: 0 (-120) -> 1 (+120)
    uv_layer.data.foreach_set("uv", [0.0, 0.0, 1.0, 0.0, 1.0, 1.0, 0.0, 1.0])
    me.update()

    mat = bpy.data.materials.new("Ship_Wake_Foam")
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    trans = nt.nodes.new("ShaderNodeBsdfTransparent")
    foam = nt.nodes.new("ShaderNodeBsdfPrincipled")
    foam.inputs["Base Color"].default_value = (0.76, 0.84, 0.92, 1.0)
    foam.inputs["Roughness"].default_value = 0.65
    foam.inputs["Specular IOR Level"].default_value = 0.25

    tc = nt.nodes.new("ShaderNodeTexCoord")
    sep_uv = nt.nodes.new("ShaderNodeSeparateXYZ")
    nt.links.new(tc.outputs["UV"], sep_uv.inputs["Vector"])

    # Distance from centreline |v - 0.5| * 2 in [0, 1]
    sub_y = nt.nodes.new("ShaderNodeMath")
    sub_y.operation = "SUBTRACT"
    sub_y.inputs[1].default_value = 0.5
    abs_y = nt.nodes.new("ShaderNodeMath")
    abs_y.operation = "ABSOLUTE"
    nt.links.new(sep_uv.outputs["Y"], sub_y.inputs[0])
    nt.links.new(sub_y.outputs["Value"], abs_y.inputs[0])

    # Kelvin V-wake arm width grows linearly with u (0.04 at bow -> 0.45 far aft)
    wake_w = nt.nodes.new("ShaderNodeMapRange")
    wake_w.clamp = True
    wake_w.inputs["From Min"].default_value = 0.0
    wake_w.inputs["From Max"].default_value = 1.0
    wake_w.inputs["To Min"].default_value = 0.05
    wake_w.inputs["To Max"].default_value = 0.44
    nt.links.new(sep_uv.outputs["X"], wake_w.inputs["Value"])

    # Distance from V-arm: |abs_y - wake_w|
    arm_diff = nt.nodes.new("ShaderNodeMath")
    arm_diff.operation = "SUBTRACT"
    arm_abs = nt.nodes.new("ShaderNodeMath")
    arm_abs.operation = "ABSOLUTE"
    nt.links.new(abs_y.outputs["Value"], arm_diff.inputs[0])
    nt.links.new(wake_w.outputs["Result"], arm_diff.inputs[1])
    nt.links.new(arm_diff.outputs["Value"], arm_abs.inputs[0])

    arm_mask = nt.nodes.new("ShaderNodeMapRange")
    arm_mask.clamp = True
    arm_mask.inputs["From Min"].default_value = 0.0
    arm_mask.inputs["From Max"].default_value = 0.065
    arm_mask.inputs["To Min"].default_value = 0.75
    arm_mask.inputs["To Max"].default_value = 0.0
    nt.links.new(arm_abs.outputs["Value"], arm_mask.inputs["Value"])

    # Stern turbulent foam wash (u > 0.46, |y| < 22 m => abs_y < 0.18)
    stern_u = nt.nodes.new("ShaderNodeMapRange")
    stern_u.clamp = True
    stern_u.inputs["From Min"].default_value = 0.44
    stern_u.inputs["From Max"].default_value = 0.50
    stern_u.inputs["To Min"].default_value = 0.0
    stern_u.inputs["To Max"].default_value = 1.0
    nt.links.new(sep_uv.outputs["X"], stern_u.inputs["Value"])

    stern_y = nt.nodes.new("ShaderNodeMapRange")
    stern_y.clamp = True
    stern_y.inputs["From Min"].default_value = 0.0
    stern_y.inputs["From Max"].default_value = 0.19
    stern_y.inputs["To Min"].default_value = 0.85
    stern_y.inputs["To Max"].default_value = 0.0
    nt.links.new(abs_y.outputs["Value"], stern_y.inputs["Value"])

    stern_mask = nt.nodes.new("ShaderNodeMath")
    stern_mask.operation = "MULTIPLY"
    nt.links.new(stern_u.outputs["Result"], stern_mask.inputs[0])
    nt.links.new(stern_y.outputs["Result"], stern_mask.inputs[1])

    # Combine V-arms + stern wash, fade smoothly toward far aft & bow tip
    comb = nt.nodes.new("ShaderNodeMath")
    comb.operation = "MAXIMUM"
    nt.links.new(arm_mask.outputs["Result"], comb.inputs[0])
    nt.links.new(stern_mask.outputs["Value"], comb.inputs[1])

    fade_aft = nt.nodes.new("ShaderNodeMapRange")
    fade_aft.clamp = True
    fade_aft.inputs["From Min"].default_value = 0.35
    fade_aft.inputs["From Max"].default_value = 1.0
    fade_aft.inputs["To Min"].default_value = 1.0
    fade_aft.inputs["To Max"].default_value = 0.0
    nt.links.new(sep_uv.outputs["X"], fade_aft.inputs["Value"])

    fade_bow = nt.nodes.new("ShaderNodeMapRange")
    fade_bow.clamp = True
    fade_bow.inputs["From Min"].default_value = 0.0
    fade_bow.inputs["From Max"].default_value = 0.03
    fade_bow.inputs["To Min"].default_value = 0.0
    fade_bow.inputs["To Max"].default_value = 1.0
    nt.links.new(sep_uv.outputs["X"], fade_bow.inputs["Value"])

    # Break up with turbulent ocean foam noise
    noise = nt.nodes.new("ShaderNodeTexNoise")
    noise.inputs["Scale"].default_value = 0.18
    noise.inputs["Detail"].default_value = 8.0
    noise.inputs["Roughness"].default_value = 0.68
    nt.links.new(tc.outputs["Object"], noise.inputs["Vector"])

    noise_ramp = nt.nodes.new("ShaderNodeMapRange")
    noise_ramp.clamp = True
    noise_ramp.inputs["From Min"].default_value = 0.42
    noise_ramp.inputs["From Max"].default_value = 0.72
    noise_ramp.inputs["To Min"].default_value = 0.0
    noise_ramp.inputs["To Max"].default_value = 0.55
    nt.links.new(noise.outputs["Fac"], noise_ramp.inputs["Value"])

    m1 = nt.nodes.new("ShaderNodeMath")
    m1.operation = "MULTIPLY"
    m2 = nt.nodes.new("ShaderNodeMath")
    m2.operation = "MULTIPLY"
    m3 = nt.nodes.new("ShaderNodeMath")
    m3.operation = "MULTIPLY"
    nt.links.new(comb.outputs["Value"], m1.inputs[0])
    nt.links.new(fade_aft.outputs["Result"], m1.inputs[1])
    nt.links.new(m1.outputs["Value"], m2.inputs[0])
    nt.links.new(fade_bow.outputs["Result"], m2.inputs[1])
    nt.links.new(m2.outputs["Value"], m3.inputs[0])
    nt.links.new(noise_ramp.outputs["Result"], m3.inputs[1])

    mix_s = nt.nodes.new("ShaderNodeMixShader")
    nt.links.new(m3.outputs["Value"], mix_s.inputs[0])
    nt.links.new(trans.outputs[0], mix_s.inputs[1])
    nt.links.new(foam.outputs[0], mix_s.inputs[2])
    nt.links.new(mix_s.outputs[0], out.inputs["Surface"])

    me.materials.append(mat)
    ob = bpy.data.objects.new("Ship_Wake", me)
    ob.visible_shadow = False
    bpy.context.scene.collection.objects.link(ob)


def camera_from_saved_viewport() -> bpy.types.Object | None:
    """Create a camera matching the saved 3D Viewport in the .blend file."""
    best = None
    best_area = -1
    for screen in bpy.data.screens:
        for area in screen.areas:
            if area.type != "VIEW_3D":
                continue
            size = area.width * area.height
            for space in area.spaces:
                if space.type == "VIEW_3D" and space.region_3d is not None:
                    if size > best_area:
                        best_area = size
                        best = (space, space.region_3d)
    if best is None:
        return None

    space, r3d = best
    if r3d.view_perspective == "CAMERA" and bpy.context.scene.camera is not None:
        print(f"[cycles] viewport is in CAMERA view: using {bpy.context.scene.camera.name}")
        return bpy.context.scene.camera

    cam_data = bpy.data.cameras.new("CAM_Viewport_Cycles")
    cam_data.lens = float(space.lens)
    cam_data.clip_start = 1.0
    cam_data.clip_end = 30000.0
    if r3d.view_perspective == "ORTHO":
        cam_data.type = "ORTHO"
        cam_data.ortho_scale = float(r3d.view_distance) * 32.0 / max(float(space.lens), 1.0)

    cam_obj = bpy.data.objects.new("CAM_Viewport_Cycles", cam_data)
    bpy.context.scene.collection.objects.link(cam_obj)
    # In background mode r3d.view_matrix may be identity; reconstruct directly
    # from view_location, view_distance, and view_rotation (always saved!).
    rot_m = r3d.view_rotation.to_matrix().to_4x4()
    cam_pos = Vector(r3d.view_location) + (r3d.view_rotation @ Vector((0.0, 0.0, float(r3d.view_distance))))
    cam_obj.matrix_world = rot_m
    cam_obj.location = cam_pos
    print(f"[cycles] matched saved viewport ({r3d.view_perspective}, lens={cam_data.lens:.1f} mm, "
          f"pos={tuple(round(v, 1) for v in cam_pos)}, "
          f"target={tuple(round(v, 1) for v in r3d.view_location)})")
    return cam_obj


def camera_bow_low() -> bpy.types.Object:
    """Dramatic low-angle waterline 3/4 starboard-bow hero camera framing the
    entire ship from vertical axe bow stem to stepped stern."""
    cam_data = bpy.data.cameras.new("CAM_Bow_Low_Cycles")
    cam_data.lens = 40.0
    cam_data.clip_start = 1.0
    cam_data.clip_end = 30000.0
    cam_obj = bpy.data.objects.new("CAM_Bow_Low_Cycles", cam_data)
    bpy.context.scene.collection.objects.link(cam_obj)
    cam_obj.location = Vector((-286.0, -135.0, 12.5))
    target = Vector((-46.0, 0.0, 21.0))
    cam_obj.rotation_euler = (target - cam_obj.location).to_track_quat("-Z", "Y").to_euler()
    print("[cycles] using preset bow_low: pos=(-286.0, -135.0, 12.5), target=(-46.0, 0.0, 21.0), lens=40mm")
    return cam_obj


def select_camera(cam_name: str) -> None:
    scene = bpy.context.scene
    key = cam_name.lower()
    if key == "bow_low":
        scene.camera = camera_bow_low()
        return
    if key == "viewport":
        cam = camera_from_saved_viewport()
        if cam is not None:
            scene.camera = cam
            return
        print("[cycles] no saved 3D viewport found, falling back to bow_low")
        scene.camera = camera_bow_low()
        return

    cam = bpy.data.objects.get(cam_name)
    if cam is None or cam.type != "CAMERA":
        raise ValueError(f"Camera not found: {cam_name}")
    scene.camera = cam
    print(f"[cycles] using camera: {cam.name}")


def _configure_cycles_device(scene: bpy.types.Scene) -> None:
    """Select the fastest available Cycles compute backend for the host OS/GPU."""
    prefs = bpy.context.preferences.addons.get("cycles")
    if not prefs:
        scene.cycles.device = "CPU"
        print("[cycles] Cycles addon preferences unavailable; using CPU")
        return

    candidates = ("METAL",) if sys.platform == "darwin" else ("OPTIX", "CUDA", "HIP", "ONEAPI")
    cprefs = prefs.preferences
    for backend in candidates:
        try:
            cprefs.compute_device_type = backend
            cprefs.get_devices()
            gpu_devs = [d for d in cprefs.devices if d.type != "CPU"]
            if not gpu_devs:
                continue
            for dev in cprefs.devices:
                dev.use = dev.type != "CPU"
            scene.cycles.device = "GPU"
            names = ", ".join(d.name for d in gpu_devs)
            print(f"[cycles] GPU enabled ({backend}): {names}")
            return
        except Exception:  # noqa: BLE001
            continue

    scene.cycles.device = "CPU"
    print("[cycles] No compatible GPU device found; falling back to CPU")


def configure_cycles(samples: int, width: int, height: int, output_path: str) -> None:
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    _configure_cycles_device(scene)
    scene.cycles.samples = samples
    scene.cycles.use_adaptive_sampling = True
    scene.cycles.adaptive_threshold = 0.015
    scene.cycles.use_denoising = True
    scene.cycles.denoiser = "OPENIMAGEDENOISE"
    scene.cycles.max_bounces = 8
    scene.cycles.diffuse_bounces = 3
    scene.cycles.glossy_bounces = 4
    scene.cycles.transmission_bounces = 6
    scene.cycles.transparent_max_bounces = 16
    scene.cycles.sample_clamp_indirect = 10.0
    scene.cycles.blur_glossy = 0.0

    scene.render.resolution_x = width
    scene.render.resolution_y = height
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGB"
    os.makedirs(os.path.dirname(os.path.abspath(output_path)), exist_ok=True)
    scene.render.filepath = output_path

    scene.view_settings.view_transform = "AgX"
    try:
        scene.view_settings.look = "AgX - Medium High Contrast"
    except TypeError:
        pass
    scene.view_settings.exposure = 0.15


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--blend", default=DEFAULT_BLEND)
    parser.add_argument("--output", default=DEFAULT_OUT)
    parser.add_argument("--cam", default="viewport",
                        help="Camera name or 'viewport' to match saved Blender 3D view")
    parser.add_argument("--samples", type=int, default=128)
    parser.add_argument("--width", type=int, default=1920)
    parser.add_argument("--height", type=int, default=1080)
    args = parser.parse_args(
        sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    )

    bpy.ops.wm.open_mainfile(filepath=os.path.abspath(args.blend))
    build_blue_hour_ocean_world()
    setup_blue_hour_lights()
    upgrade_materials_for_cycles()
    add_sailing_wake()
    select_camera(args.cam)

    out_path = os.path.abspath(args.output)
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    configure_cycles(args.samples, args.width, args.height, out_path)

    print(
        f"[cycles] Rendering blue-hour ship {args.width}x{args.height} "
        f"@ {args.samples} spp -> {out_path}",
        flush=True,
    )
    bpy.ops.render.render(write_still=True)
    print(f"[cycles] Saved: {out_path}", flush=True)


if __name__ == "__main__":
    main()
