"""Render a 10-second blue-hour drone-orbit aerial animation of the cruising ship.

The ship (``ELEGANT_SHIP``) and its procedural Kelvin foam wake (``Ship_Wake``)
cruise steadily forward along ``-X`` across a 4D-animated twilight ocean while
a cinema drone camera sweeps ~92 deg around the starboard side — from a
dramatic bow-quarter aerial view, rising over broadside, and gliding around
toward the stepped stern and glowing infinity pool.

Recommended workflow:
    # 1. Fast preview (~720p, EEVEE or low-SPP Cycles) to verify motion & framing
    /Applications/Blender.app/Contents/MacOS/Blender --background \
        --factory-startup --python-exit-code 1 \
        --python works/ship/render_aerial_anim.py -- --preview --engine eevee

    # 2. Full 1080p Blue-Hour Cycles PNG sequence (resumable, 64 SPP, Metal GPU)
    /Applications/Blender.app/Contents/MacOS/Blender --background \
        --factory-startup --python-exit-code 1 \
        --python works/ship/render_aerial_anim.py -- --samples 64

    # 3. Encode PNG frames to MP4 (auto-run if ffmpeg is in PATH)
    ffmpeg -y -framerate 24 -i works/ship/out/aerial_anim/frame_%04d.png \
        -c:v libx264 -pix_fmt yuv420p -crf 17 \
        works/ship/out/ship_aerial_blue_hour.mp4
"""

from __future__ import annotations

import argparse
import math
import os
import shutil
import subprocess
import sys

import bpy
from mathutils import Vector

HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)

import render_cycles as rc  # noqa: E402

DEFAULT_BLEND = os.path.join(HERE, "out", "elegant_ship.blend")
DEFAULT_FRAMES_DIR = os.path.join(HERE, "out", "aerial_anim")
DEFAULT_MP4 = os.path.join(HERE, "out", "ship_aerial_blue_hour.mp4")


def _set_linear_interpolation(id_block) -> None:
    """Force LINEAR interpolation on all keyframes of an ID's animation action."""
    ad = getattr(id_block, "animation_data", None)
    if ad is None or ad.action is None:
        return
    # Blender 4.x / 5.x compatible fcurve traversal
    fcurves = getattr(ad.action, "fcurves", None)
    if fcurves is None:
        return
    for fc in fcurves:
        for kp in fc.keyframe_points:
            kp.interpolation = "LINEAR"


def _smoothstep(edge0: float, edge1: float, x: float) -> float:
    t = max(0.0, min(1.0, (x - edge0) / max(1e-6, edge1 - edge0)))
    return t * t * (3.0 - 2.0 * t)


def add_dynamic_ocean_waves(frame_start: int, frame_end: int, cruise_dist: float) -> bpy.types.Object:
    """Create a high-res subdivided local ocean mesh with two layered 3D wave
    displacements so swells and wind chop visibly roll across the sea."""
    x_min, x_max = -cruise_dist - 800.0, 1100.0
    y_min, y_max = -650.0, 650.0
    nx, ny = 220, 150

    me = bpy.data.meshes.new("Sea_Waves_Grid_mesh")
    verts = []
    weights = []
    for iy in range(ny + 1):
        vy = y_min + (y_max - y_min) * (iy / ny)
        wy = 1.0 - _smoothstep(0.68, 1.0, abs(vy) / max(abs(y_min), abs(y_max)))
        for ix in range(nx + 1):
            vx = x_min + (x_max - x_min) * (ix / nx)
            ux = abs((vx - 0.5 * (x_min + x_max)) / (0.5 * (x_max - x_min)))
            wx = 1.0 - _smoothstep(0.68, 1.0, ux)
            verts.append((vx, vy, -0.17))
            weights.append(wx * wy)

    faces = []
    row = nx + 1
    for iy in range(ny):
        for ix in range(nx):
            i0 = iy * row + ix
            faces.append((i0, i0 + 1, i0 + 1 + row, i0 + row))

    me.from_pydata(verts, [], faces)
    for poly in me.polygons:
        poly.use_smooth = True
    me.update()

    sea_mat = bpy.data.materials.get("Sea_Water")
    if sea_mat is not None:
        me.materials.append(sea_mat)

    ocean_obj = bpy.data.objects.new("Sea_Waves_Grid", me)
    bpy.context.scene.collection.objects.link(ocean_obj)

    vg = ocean_obj.vertex_groups.new(name="Wave_Center")
    for idx, w in enumerate(weights):
        if w > 0.0:
            vg.add([idx], w, "REPLACE")

    # Primary long swells rolling diagonally across the bow
    driver_swell = bpy.data.objects.new("Ocean_Swell_Driver", None)
    bpy.context.scene.collection.objects.link(driver_swell)
    driver_swell.location = (0.0, 0.0, 0.0)
    driver_swell.keyframe_insert(data_path="location", frame=frame_start)
    driver_swell.location = (65.0, 28.0, 8.0)
    driver_swell.keyframe_insert(data_path="location", frame=frame_end)
    _set_linear_interpolation(driver_swell)

    tex_swell = bpy.data.textures.new("Ocean_Swell_Tex", type="CLOUDS")
    tex_swell.noise_scale = 42.0
    tex_swell.noise_depth = 3
    tex_swell.noise_type = "SOFT_NOISE"

    disp1 = ocean_obj.modifiers.new("Ocean_Primary_Swells", type="DISPLACE")
    disp1.texture = tex_swell
    disp1.texture_coords = "OBJECT"
    disp1.texture_coords_object = driver_swell
    disp1.direction = "Z"
    disp1.mid_level = 0.5
    disp1.strength = 3.2
    disp1.vertex_group = "Wave_Center"

    # Secondary shorter wind chop for crisp ocean texture
    driver_chop = bpy.data.objects.new("Ocean_Chop_Driver", None)
    bpy.context.scene.collection.objects.link(driver_chop)
    driver_chop.location = (0.0, 0.0, 0.0)
    driver_chop.keyframe_insert(data_path="location", frame=frame_start)
    driver_chop.location = (95.0, -35.0, 14.0)
    driver_chop.keyframe_insert(data_path="location", frame=frame_end)
    _set_linear_interpolation(driver_chop)

    tex_chop = bpy.data.textures.new("Ocean_Chop_Tex", type="CLOUDS")
    tex_chop.noise_scale = 13.0
    tex_chop.noise_depth = 4
    tex_chop.noise_type = "HARD_NOISE"

    disp2 = ocean_obj.modifiers.new("Ocean_Wind_Chop", type="DISPLACE")
    disp2.texture = tex_chop
    disp2.texture_coords = "OBJECT"
    disp2.texture_coords_object = driver_chop
    disp2.direction = "Z"
    disp2.mid_level = 0.5
    disp2.strength = 0.95
    disp2.vertex_group = "Wave_Center"

    print(f"[anim] 3D ocean wave grid created ({nx}x{ny} quads, dual-layer swells + chop)")
    return ocean_obj


def build_realistic_wake(frame_start: int, frame_end: int) -> bpy.types.Object:
    """Build a subdivided wake mesh strictly from the bow stem (-164 m) aft to
    +720 m behind the ship (never extending in front of the bow), with world-space
    churning foam that rides over the 3D ocean swells."""
    old_wake = bpy.data.objects.get("Ship_Wake")
    if old_wake is not None:
        bpy.data.objects.remove(old_wake, do_unlink=True)

    # X from -164 (bow stem) to +720 (far behind stern); Y from -130 to +130
    x_min, x_max = -164.0, 720.0
    y_min, y_max = -130.0, 130.0
    nx, ny = 80, 32

    me = bpy.data.meshes.new("Ship_Wake_mesh")
    verts = []
    uvs = []
    for iy in range(ny + 1):
        v = iy / ny
        vy = y_min + (y_max - y_min) * v
        for ix in range(nx + 1):
            u = ix / nx
            vx = x_min + (x_max - x_min) * u
            verts.append((vx, vy, 0.22))
            uvs.append((u, v))

    faces = []
    row = nx + 1
    for iy in range(ny):
        for ix in range(nx):
            i0 = iy * row + ix
            faces.append((i0, i0 + 1, i0 + 1 + row, i0 + row))

    me.from_pydata(verts, [], faces)
    for poly in me.polygons:
        poly.use_smooth = True
    uv_layer = me.uv_layers.new(name="UVMap")
    uv_flat = []
    for poly in me.polygons:
        for li in poly.loop_indices:
            vi = me.loops[li].vertex_index
            uv_flat.extend(uvs[vi])
    uv_layer.data.foreach_set("uv", uv_flat)
    me.update()

    mat = bpy.data.materials.new("Ship_Wake_Foam_Anim")
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    trans = nt.nodes.new("ShaderNodeBsdfTransparent")
    foam = nt.nodes.new("ShaderNodeBsdfPrincipled")
    foam.inputs["Base Color"].default_value = (0.90, 0.95, 1.0, 1.0)
    foam.inputs["Roughness"].default_value = 0.58
    foam.inputs["Specular IOR Level"].default_value = 0.30
    if "Emission Color" in foam.inputs:
        foam.inputs["Emission Color"].default_value = (0.50, 0.68, 0.88, 1.0)
        foam.inputs["Emission Strength"].default_value = 0.18

    tc = nt.nodes.new("ShaderNodeTexCoord")
    sep_uv = nt.nodes.new("ShaderNodeSeparateXYZ")
    nt.links.new(tc.outputs["UV"], sep_uv.inputs["Vector"])

    # |v - 0.5| in [0, 0.5]
    sub_y = nt.nodes.new("ShaderNodeMath")
    sub_y.operation = "SUBTRACT"
    sub_y.inputs[1].default_value = 0.5
    abs_y = nt.nodes.new("ShaderNodeMath")
    abs_y.operation = "ABSOLUTE"
    nt.links.new(sep_uv.outputs["Y"], sub_y.inputs[0])
    nt.links.new(sub_y.outputs["Value"], abs_y.inputs[0])

    # Kelvin V-arms start at bow (u=0 -> y_off=0.02) and fan out aft (u=1 -> 0.46)
    wake_w = nt.nodes.new("ShaderNodeMapRange")
    wake_w.clamp = True
    wake_w.inputs["From Min"].default_value = 0.0
    wake_w.inputs["From Max"].default_value = 1.0
    wake_w.inputs["To Min"].default_value = 0.02
    wake_w.inputs["To Max"].default_value = 0.46
    nt.links.new(sep_uv.outputs["X"], wake_w.inputs["Value"])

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
    arm_mask.inputs["From Max"].default_value = 0.045
    arm_mask.inputs["To Min"].default_value = 0.72
    arm_mask.inputs["To Max"].default_value = 0.0
    nt.links.new(arm_abs.outputs["Value"], arm_mask.inputs["Value"])

    # Strong stern propeller wash strictly behind stern (x > +162 m => u > 0.368)
    stern_u = nt.nodes.new("ShaderNodeMapRange")
    stern_u.clamp = True
    stern_u.inputs["From Min"].default_value = 0.365
    stern_u.inputs["From Max"].default_value = 0.41
    stern_u.inputs["To Min"].default_value = 0.0
    stern_u.inputs["To Max"].default_value = 1.0
    nt.links.new(sep_uv.outputs["X"], stern_u.inputs["Value"])

    stern_y = nt.nodes.new("ShaderNodeMapRange")
    stern_y.clamp = True
    stern_y.inputs["From Min"].default_value = 0.0
    stern_y.inputs["From Max"].default_value = 0.14
    stern_y.inputs["To Min"].default_value = 0.95
    stern_y.inputs["To Max"].default_value = 0.0
    nt.links.new(abs_y.outputs["Value"], stern_y.inputs["Value"])

    stern_mask = nt.nodes.new("ShaderNodeMath")
    stern_mask.operation = "MULTIPLY"
    nt.links.new(stern_u.outputs["Result"], stern_mask.inputs[0])
    nt.links.new(stern_y.outputs["Result"], stern_mask.inputs[1])

    comb = nt.nodes.new("ShaderNodeMath")
    comb.operation = "MAXIMUM"
    nt.links.new(arm_mask.outputs["Result"], comb.inputs[0])
    nt.links.new(stern_mask.outputs["Value"], comb.inputs[1])

    # Fade smoothly far aft and strictly zero at bow tip (u=0)
    fade_aft = nt.nodes.new("ShaderNodeMapRange")
    fade_aft.clamp = True
    fade_aft.inputs["From Min"].default_value = 0.42
    fade_aft.inputs["From Max"].default_value = 1.0
    fade_aft.inputs["To Min"].default_value = 1.0
    fade_aft.inputs["To Max"].default_value = 0.0
    nt.links.new(sep_uv.outputs["X"], fade_aft.inputs["Value"])

    fade_bow = nt.nodes.new("ShaderNodeMapRange")
    fade_bow.clamp = True
    fade_bow.inputs["From Min"].default_value = 0.0
    fade_bow.inputs["From Max"].default_value = 0.025
    fade_bow.inputs["To Min"].default_value = 0.0
    fade_bow.inputs["To Max"].default_value = 1.0
    nt.links.new(sep_uv.outputs["X"], fade_bow.inputs["Value"])

    # World-space 4D foam noise so water rushes aft as ship sails forward
    geom = nt.nodes.new("ShaderNodeNewGeometry")
    noise = nt.nodes.new("ShaderNodeTexNoise")
    noise.noise_dimensions = "4D"
    noise.inputs["Scale"].default_value = 0.16
    noise.inputs["Detail"].default_value = 8.0
    noise.inputs["Roughness"].default_value = 0.68
    nt.links.new(geom.outputs["Position"], noise.inputs["Vector"])

    w_in = noise.inputs.get("W")
    if w_in is not None:
        w_in.default_value = 0.0
        w_in.keyframe_insert("default_value", frame=frame_start)
        w_in.default_value = 4.5
        w_in.keyframe_insert("default_value", frame=frame_end)
    _set_linear_interpolation(nt)

    noise_ramp = nt.nodes.new("ShaderNodeMapRange")
    noise_ramp.clamp = True
    noise_ramp.inputs["From Min"].default_value = 0.36
    noise_ramp.inputs["From Max"].default_value = 0.68
    noise_ramp.inputs["To Min"].default_value = 0.0
    noise_ramp.inputs["To Max"].default_value = 0.88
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

    # Match primary ocean swell displacement so the wake rides over waves
    driver_swell = bpy.data.objects.get("Ocean_Swell_Driver")
    tex_swell = bpy.data.textures.get("Ocean_Swell_Tex")
    if driver_swell is not None and tex_swell is not None:
        disp = ob.modifiers.new("Wake_Follow_Swell", type="DISPLACE")
        disp.texture = tex_swell
        disp.texture_coords = "OBJECT"
        disp.texture_coords_object = driver_swell
        disp.direction = "Z"
        disp.mid_level = 0.5
        disp.strength = 3.2

    return ob


def animate_ship_and_ocean(frame_start: int, frame_end: int, cruise_dist: float) -> None:
    """Move ELEGANT_SHIP + Ship_Wake steadily forward (-X) with subtle sea
    heave/pitch/roll and animate 4D ocean swells & wake turbulence."""
    ship = bpy.data.objects.get("ELEGANT_SHIP")
    if ship is None:
        raise RuntimeError("Root object ELEGANT_SHIP not found in blend file")

    wake = build_realistic_wake(frame_start, frame_end)
    wake.parent = ship

    n_frames = max(1, frame_end - frame_start)
    for f in range(frame_start, frame_end + 1):
        u = (f - frame_start) / n_frames
        t_sec = u * (n_frames / 24.0)
        ship.location.x = -float(cruise_dist) * u
        ship.location.z = 0.22 * math.sin(2.0 * math.pi * t_sec / 4.8)
        ship.rotation_euler.x = math.radians(0.75 * math.sin(2.0 * math.pi * t_sec / 6.2 + 0.4))
        ship.rotation_euler.y = math.radians(0.42 * math.cos(2.0 * math.pi * t_sec / 4.8))
        ship.keyframe_insert(data_path="location", frame=f)
        ship.keyframe_insert(data_path="rotation_euler", frame=f)

    # Animate Sea_Water Noise textures in 4D + stronger bump + Mapping drift
    sea_mat = bpy.data.materials.get("Sea_Water")
    if sea_mat and sea_mat.use_nodes:
        nt = sea_mat.node_tree
        for node in nt.nodes:
            if node.type == "TEX_NOISE":
                node.noise_dimensions = "4D"
                w_in = node.inputs.get("W")
                if w_in is not None:
                    w_in.default_value = 0.0
                    w_in.keyframe_insert("default_value", frame=frame_start)
                    w_in.default_value = 3.2
                    w_in.keyframe_insert("default_value", frame=frame_end)
            elif node.type == "MAPPING":
                loc_in = node.inputs.get("Location")
                if loc_in is not None:
                    loc_in.default_value = (0.0, 0.0, 0.0)
                    loc_in.keyframe_insert("default_value", frame=frame_start)
                    loc_in.default_value = (36.0, 14.0, 0.0)
                    loc_in.keyframe_insert("default_value", frame=frame_end)
            elif node.type == "BUMP":
                node.inputs["Strength"].default_value = 0.58
        _set_linear_interpolation(nt)

    print(f"[anim] ship cruise: {cruise_dist:.1f} m along -X with heave/pitch/roll over frames {frame_start}..{frame_end}")


def _catmull_rom(values: list[float], t: float) -> float:
    """Evaluate a C1-smooth Catmull-Rom spline over uniformly spaced control points."""
    n = len(values)
    if n == 0:
        return 0.0
    if n == 1:
        return values[0]
    u = max(0.0, min(1.0, t)) * (n - 1)
    i = min(int(u), n - 2)
    f = u - i
    p0 = values[max(0, i - 1)]
    p1 = values[i]
    p2 = values[i + 1]
    p3 = values[min(n - 1, i + 2)]
    f2 = f * f
    f3 = f2 * f
    return 0.5 * (
        (2.0 * p1)
        + (-p0 + p2) * f
        + (2.0 * p0 - 5.0 * p1 + 4.0 * p2 - p3) * f2
        + (-p0 + 3.0 * p1 - 3.0 * p2 + p3) * f3
    )


def _pace_curve(u: float) -> float:
    """Non-uniform speed-ramping curve (有快有慢):
    fast wave-skim -> slower midship close-up -> fast stern climb -> smooth orbit."""
    # Blend linear time with two smooth sinusoidal speed modulations
    return max(
        0.0,
        min(
            1.0,
            u
            + 0.045 * math.sin(2.0 * math.pi * u)
            - 0.032 * math.sin(4.0 * math.pi * u),
        ),
    )


def _make_keyed_camera(
    name: str,
    frame_start: int,
    frame_end: int,
    total_frames: int,
    cruise_dist: float,
    rel_pos_start: tuple[float, float, float],
    rel_pos_end: tuple[float, float, float],
    rel_tgt_start: tuple[float, float, float],
    rel_tgt_end: tuple[float, float, float],
    lens_start: float,
    lens_end: float,
    ease: bool = True,
) -> bpy.types.Object:
    """Create a stabilized cinema gimbal camera keyed across [frame_start, frame_end]
    in ship-relative coordinates while the ship cruises along -X."""
    cam_data = bpy.data.cameras.new(name)
    cam_data.lens = lens_start
    cam_data.clip_start = 1.0
    cam_data.clip_end = 30000.0
    cam_obj = bpy.data.objects.new(name, cam_data)
    bpy.context.scene.collection.objects.link(cam_obj)

    span = max(1, frame_end - frame_start)
    p0 = Vector(rel_pos_start)
    p1 = Vector(rel_pos_end)
    t0 = Vector(rel_tgt_start)
    t1 = Vector(rel_tgt_end)

    for f in range(frame_start, frame_end + 1):
        u_global = (f - 1) / max(1, total_frames - 1)
        ship_x = -float(cruise_dist) * u_global
        s = (f - frame_start) / span
        if ease:
            s = s * s * (3.0 - 2.0 * s)

        loc = Vector((ship_x, 0.0, 0.0)) + p0.lerp(p1, s)
        tgt = Vector((ship_x, 0.0, 0.0)) + t0.lerp(t1, s)

        cam_obj.location = loc
        cam_obj.rotation_euler = (tgt - loc).to_track_quat("-Z", "Y").to_euler()
        cam_obj.keyframe_insert(data_path="location", frame=f)
        cam_obj.keyframe_insert(data_path="rotation_euler", frame=f)

        cam_data.lens = lens_start + (lens_end - lens_start) * s
        cam_data.keyframe_insert(data_path="lens", frame=f)

    return cam_obj


def setup_drone_orbit_camera(frame_start: int, frame_end: int, cruise_dist: float) -> bpy.types.Object:
    """Build a 5-cut commercial promo edit using Blender timeline camera markers:
    1) Sea-skim low-angle bow hero (fast)
    2) Bridge & forward glass superstructure close-up (slow push-in)
    3) Midship glowing pool & atrium glide (slow oblique)
    4) Stern stepped decks & infinity pool low sweep (fast)
    5) Rapid drone climb into high-altitude panoramic orbit (ease-out).
    """
    scene = bpy.context.scene
    scene.timeline_markers.clear()
    n_total = max(1, frame_end - frame_start + 1)

    def _f(frac: float) -> int:
        return frame_start + int(round(frac * (n_total - 1)))

    c1_end = _f(0.21)
    c2_end = _f(0.40)
    c3_end = _f(0.59)
    c4_end = _f(0.75)

    # Cut 1: Low sea-skim bow upward hero shot (35 mm wide, dynamic approach)
    cam1 = _make_keyed_camera(
        "CAM_01_Bow_Skim", frame_start, c1_end, n_total, cruise_dist,
        rel_pos_start=(-275.0, -145.0, 6.2), rel_pos_end=(-195.0, -98.0, 9.5),
        rel_tgt_start=(-125.0, 0.0, 21.0), rel_tgt_end=(-110.0, 0.0, 25.0),
        lens_start=34.0, lens_end=38.0, ease=False,
    )

    # Cut 2: Bridge & forward glass superstructure close-up (58 mm slow push-in)
    cam2 = _make_keyed_camera(
        "CAM_02_Bridge_CU", c1_end + 1, c2_end, n_total, cruise_dist,
        rel_pos_start=(-168.0, -62.0, 35.0), rel_pos_end=(-138.0, -48.0, 38.0),
        rel_tgt_start=(-95.0, 0.0, 31.0), rel_tgt_end=(-82.0, 0.0, 32.0),
        lens_start=56.0, lens_end=64.0, ease=True,
    )

    # Cut 3: Glowing midship atrium pool & upper deck glide (46 mm oblique)
    cam3 = _make_keyed_camera(
        "CAM_03_Pool_Glide", c2_end + 1, c3_end, n_total, cruise_dist,
        rel_pos_start=(-25.0, -54.0, 56.0), rel_pos_end=(52.0, -46.0, 48.0),
        rel_tgt_start=(14.0, 0.0, 27.0), rel_tgt_end=(55.0, 0.0, 26.0),
        lens_start=45.0, lens_end=48.0, ease=True,
    )

    # Cut 4: Stern stepped decks & infinity pool low-angle sweep (fast)
    cam4 = _make_keyed_camera(
        "CAM_04_Stern_Sweep", c3_end + 1, c4_end, n_total, cruise_dist,
        rel_pos_start=(135.0, -112.0, 8.5), rel_pos_end=(235.0, -76.0, 18.0),
        rel_tgt_start=(135.0, 0.0, 24.0), rel_tgt_end=(125.0, 0.0, 22.0),
        lens_start=36.0, lens_end=38.0, ease=False,
    )

    # Cut 5: Rapid climb into high-altitude panoramic orbit (with speed ease-out)
    cam5_data = bpy.data.cameras.new("CAM_05_High_Orbit")
    cam5_data.lens = 38.0
    cam5_data.clip_start = 1.0
    cam5_data.clip_end = 30000.0
    cam5 = bpy.data.objects.new("CAM_05_High_Orbit", cam5_data)
    scene.collection.objects.link(cam5)

    c5_start = c4_end + 1
    c5_span = max(1, frame_end - c5_start)
    for f in range(c5_start, frame_end + 1):
        u_global = (f - 1) / max(1, n_total - 1)
        ship_x = -float(cruise_dist) * u_global
        s = (f - c5_start) / c5_span
        # Fast climb at start, then decelerate smoothly into majestic orbit
        climb = 1.0 - (1.0 - s) ** 2.2
        orbit = s * (2.0 - s)

        ang = math.radians(-28.0 + 115.0 * orbit)
        radius = 250.0 + 170.0 * climb
        z_cam = 36.0 + 62.0 * climb - 10.0 * (s ** 2)

        loc = Vector((ship_x + radius * math.cos(ang),
                      radius * math.sin(ang),
                      z_cam))
        tgt = Vector((ship_x + 40.0 * (1.0 - orbit), 0.0, 17.0))
        cam5.location = loc
        cam5.rotation_euler = (tgt - loc).to_track_quat("-Z", "Y").to_euler()
        cam5.keyframe_insert(data_path="location", frame=f)
        cam5.keyframe_insert(data_path="rotation_euler", frame=f)

    cuts = [
        (frame_start, cam1),
        (c1_end + 1, cam2),
        (c2_end + 1, cam3),
        (c3_end + 1, cam4),
        (c5_start, cam5),
    ]
    for f_cut, cam_obj in cuts:
        m = scene.timeline_markers.new(name=cam_obj.name, frame=f_cut)
        m.camera = cam_obj

    scene.camera = cam1
    print(
        "[anim] 5-cut commercial edit keyed: "
        + ", ".join(f"{c.name}@{f}" for f, c in cuts)
    )
    return cam1


def configure_animation_render(
    engine: str,
    samples: int,
    width: int,
    height: int,
    fps: int,
    frame_start: int,
    frame_end: int,
    frames_dir: str,
    overwrite: bool,
) -> None:
    scene = bpy.context.scene
    scene.frame_start = frame_start
    scene.frame_end = frame_end
    scene.frame_step = 1
    scene.render.fps = fps
    scene.render.fps_base = 1.0
    scene.render.use_overwrite = overwrite
    scene.render.use_placeholder = False

    os.makedirs(frames_dir, exist_ok=True)
    out_pattern = os.path.join(frames_dir, "frame_")

    if engine == "cycles":
        rc.configure_cycles(samples, width, height, out_pattern)
        scene.cycles.adaptive_threshold = 0.02
        # Vary noise seed per frame so denoised video never shows static grain
        scene.cycles.use_animated_seed = True
    else:
        scene.render.engine = "BLENDER_EEVEE"
        scene.eevee.taa_render_samples = max(16, samples)
        scene.render.resolution_x = width
        scene.render.resolution_y = height
        scene.render.resolution_percentage = 100
        scene.render.image_settings.file_format = "PNG"
        scene.render.image_settings.color_mode = "RGB"
        scene.render.filepath = out_pattern
        scene.view_settings.view_transform = "AgX"
        try:
            scene.view_settings.look = "AgX - Medium High Contrast"
        except TypeError:
            pass
        scene.view_settings.exposure = 0.15


def encode_mp4(frames_dir: str, fps: int, mp4_path: str) -> None:
    ffmpeg = shutil.which("ffmpeg")
    pattern = os.path.join(frames_dir, "frame_%04d.png")
    cmd = [
        ffmpeg or "ffmpeg",
        "-y",
        "-framerate", str(fps),
        "-i", pattern,
        "-c:v", "libx264",
        "-pix_fmt", "yuv420p",
        "-crf", "17",
        mp4_path,
    ]
    if not ffmpeg:
        print("[anim] ffmpeg not found in PATH; encode manually with:")
        print("  " + " ".join(cmd))
        return
    print(f"[anim] encoding MP4 -> {mp4_path}", flush=True)
    subprocess.run(cmd, check=True)
    print(f"[anim] saved video: {mp4_path}", flush=True)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--blend", default=DEFAULT_BLEND)
    parser.add_argument("--frames-dir", default=DEFAULT_FRAMES_DIR)
    parser.add_argument("--mp4", default=DEFAULT_MP4)
    parser.add_argument("--engine", choices=("cycles", "eevee"), default="cycles")
    parser.add_argument("--preview", action="store_true",
                        help="Quick 720p low-sample preview into aerial_anim_preview/")
    parser.add_argument("--frames", type=int, default=336, help="Total frames (336 = 14s @ 24fps)")
    parser.add_argument("--fps", type=int, default=24)
    parser.add_argument("--cruise-dist", type=float, default=180.0,
                        help="Distance (m) the ship cruises forward during the clip")
    parser.add_argument("--samples", type=int, default=64)
    parser.add_argument("--width", type=int, default=1920)
    parser.add_argument("--height", type=int, default=1080)
    parser.add_argument("--start-frame", type=int, default=1)
    parser.add_argument("--end-frame", type=int, default=0,
                        help="Optional subset end frame (0 = --frames)")
    parser.add_argument("--overwrite", action="store_true",
                        help="Re-render existing PNG frames (default skips completed frames)")
    parser.add_argument("--save-blend", default="",
                        help="Optional path to save the animated .blend for interactive scrubbing")
    parser.add_argument("--no-render", action="store_true",
                        help="Only build and save --save-blend without rendering")
    args = parser.parse_args(
        sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    )

    if args.preview:
        if args.width == 1920:
            args.width, args.height = 1280, 720
        if args.samples == 64:
            args.samples = 16
        if args.frames_dir == DEFAULT_FRAMES_DIR:
            args.frames_dir = os.path.join(HERE, "out", "aerial_anim_preview")
        if args.mp4 == DEFAULT_MP4:
            args.mp4 = os.path.join(HERE, "out", "ship_aerial_preview.mp4")

    bpy.ops.wm.open_mainfile(filepath=os.path.abspath(args.blend))
    rc.build_blue_hour_ocean_world()
    rc.setup_blue_hour_lights()
    rc.upgrade_materials_for_cycles()

    total_end = args.frames
    add_dynamic_ocean_waves(1, total_end, args.cruise_dist)
    animate_ship_and_ocean(1, total_end, args.cruise_dist)
    setup_drone_orbit_camera(1, total_end, args.cruise_dist)

    render_start = max(1, args.start_frame)
    render_end = args.end_frame if args.end_frame > 0 else total_end
    frames_dir = os.path.abspath(args.frames_dir)
    configure_animation_render(
        engine=args.engine,
        samples=args.samples,
        width=args.width,
        height=args.height,
        fps=args.fps,
        frame_start=render_start,
        frame_end=render_end,
        frames_dir=frames_dir,
        overwrite=args.overwrite,
    )

    if args.save_blend:
        save_p = os.path.abspath(args.save_blend)
        os.makedirs(os.path.dirname(save_p), exist_ok=True)
        bpy.ops.wm.save_as_mainfile(filepath=save_p)
        print(f"[anim] saved animated blend: {save_p}", flush=True)

    if args.no_render:
        return

    print(
        f"[anim] Rendering {args.engine.upper()} frames {render_start}..{render_end} "
        f"({args.width}x{args.height} @ {args.samples} spp) -> {frames_dir}",
        flush=True,
    )
    bpy.ops.render.render(animation=True)

    if render_start == 1 and render_end == total_end:
        encode_mp4(frames_dir, args.fps, os.path.abspath(args.mp4))


if __name__ == "__main__":
    main()
