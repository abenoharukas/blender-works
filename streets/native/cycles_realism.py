"""Photorealistic Cycles look-dev, material weathering, camera optics, and Blender 5.0 compositor.

Applied strictly at offline Cycles render time without modifying Web glTF assets.
"""

import math
import bpy


ROAD_MATERIALS = {
    "road_asphalt",
    "lane_asphalt",
    "asphalt_apron",
    "promenade_paver",
    "sidewalk",
    "lot_pad",
    "ground",
}

METAL_PREFIXES = (
    "dark_metal",
    "silver_metal",
    "gutter_metal",
    "drain_grate",
    "arch_gold_trim",
    "roof_galva_",
    "car_trim_black",
)

FOLIAGE_PREFIXES = (
    "foliage_",
    "hedge_",
    "flower_",
    "park_grass",
    "plaza_lawn",
    "Foliage_Web",
)

SKIP_WEATHERING_PREFIXES = (
    "Stack_Glass_",
    "Stack_Light_",
    "car_glass",
    "car_headlamp_",
    "car_taillamp_",
    "car_clear_lens",
    "car_amber",
    "window_lit_",
    "window_unlit",
    "lantern_",
    "festival_lantern_",
    "ohsho_lantern",
    "chochin_",
    "marquee_",
    "warm_lamp",
    "terrace_lamp_",
    "terrace_halo",
    "cove_warm",
    "fugu_glow",
    "frosted_panel",
    "overhead_wire",
    "Shop3D_",
)


def _find_principled(mat):
    if not mat or not mat.use_nodes:
        return None
    for node in mat.node_tree.nodes:
        if node.type == "BSDF_PRINCIPLED":
            return node
    return None


def _is_emissive(bsdf):
    sock = bsdf.inputs.get("Emission Strength")
    return bool(sock and sock.default_value > 0.05)


def _is_transmissive(bsdf):
    t = bsdf.inputs.get("Transmission Weight")
    a = bsdf.inputs.get("Alpha")
    if t and t.default_value > 0.25:
        return True
    if a and (a.is_linked or a.default_value < 0.95):
        return True
    return False


def _enhance_wet_road(mat, bsdf, wetness):
    """Add world-space patchy dampness, puddle coat reflections, and micro-grain bump."""
    nt = mat.node_tree
    if any(n.label == "CyclesRealism_Road" for n in nt.nodes):
        return

    geom = nt.nodes.new("ShaderNodeNewGeometry")
    geom.label = "CyclesRealism_Road"

    # Large-scale damp / puddle patches in world meters
    puddle_noise = nt.nodes.new("ShaderNodeTexNoise")
    puddle_noise.inputs["Scale"].default_value = 0.14 if "asphalt" in mat.name else 0.20
    puddle_noise.inputs["Detail"].default_value = 6.0
    puddle_noise.inputs["Roughness"].default_value = 0.58
    nt.links.new(geom.outputs["Position"], puddle_noise.inputs["Vector"])

    # Remap noise into crisp wet mask [0=dry, 1=puddle] controlled by wetness
    # Narrow transition avoids the noisy mid-roughness zone that causes OIDN blotch morphing.
    wet_ramp = nt.nodes.new("ShaderNodeValToRGB")
    wet_center = max(0.28, min(0.72, 0.72 - wetness * 0.42))
    wet_ramp.color_ramp.elements[0].position = max(0.05, wet_center - 0.05)
    wet_ramp.color_ramp.elements[0].color = (0.0, 0.0, 0.0, 1.0)
    wet_ramp.color_ramp.elements[1].position = min(0.95, wet_center + 0.05)
    wet_ramp.color_ramp.elements[1].color = (1.0, 1.0, 1.0, 1.0)
    nt.links.new(puddle_noise.outputs["Fac"], wet_ramp.inputs["Fac"])

    # Darken Base Color subtly where damp (real wet asphalt absorbs more light)
    bc_sock = bsdf.inputs["Base Color"]
    darken = nt.nodes.new("ShaderNodeMix")
    darken.data_type = "RGBA"
    darken.blend_type = "MULTIPLY"
    darken.inputs[0].default_value = 1.0
    if bc_sock.is_linked:
        nt.links.new(bc_sock.links[0].from_socket, darken.inputs[6])
    else:
        darken.inputs[6].default_value = tuple(bc_sock.default_value)

    dark_ramp = nt.nodes.new("ShaderNodeValToRGB")
    dark_ramp.color_ramp.elements[0].position = 0.0
    dark_ramp.color_ramp.elements[0].color = (0.92, 0.92, 0.92, 1.0)
    dark_ramp.color_ramp.elements[1].position = 1.0
    dark_ramp.color_ramp.elements[1].color = (0.48, 0.49, 0.52, 1.0)
    nt.links.new(wet_ramp.outputs["Color"], dark_ramp.inputs["Fac"])
    nt.links.new(dark_ramp.outputs["Color"], darken.inputs[7])
    nt.links.new(darken.outputs[2], bc_sock)

    # Roughness: dry ~0.72 (diffuse, low noise) -> puddle ~0.018 (crisp mirror, low noise)
    rough_map = nt.nodes.new("ShaderNodeMapRange")
    rough_map.inputs["From Min"].default_value = 0.0
    rough_map.inputs["From Max"].default_value = 1.0
    rough_map.inputs["To Min"].default_value = 0.72 if "asphalt" in mat.name else 0.65
    rough_map.inputs["To Max"].default_value = 0.018 if "asphalt" in mat.name else 0.035
    nt.links.new(wet_ramp.outputs["Color"], rough_map.inputs["Value"])
    nt.links.new(rough_map.outputs["Result"], bsdf.inputs["Roughness"])

    # Clearcoat sheen only in puddles so dry asphalt stays noise-free
    if "Coat Weight" in bsdf.inputs:
        coat_map = nt.nodes.new("ShaderNodeMapRange")
        coat_map.inputs["To Min"].default_value = 0.0
        coat_map.inputs["To Max"].default_value = 0.65 * wetness + 0.15
        nt.links.new(wet_ramp.outputs["Color"], coat_map.inputs["Value"])
        nt.links.new(coat_map.outputs["Result"], bsdf.inputs["Coat Weight"])
    if "Coat Roughness" in bsdf.inputs:
        bsdf.inputs["Coat Roughness"].default_value = 0.015

    # Fine asphalt aggregate grain bump (moderate scale to prevent sub-pixel shimmering in motion)
    grain = nt.nodes.new("ShaderNodeTexNoise")
    grain.inputs["Scale"].default_value = 8.0 if "asphalt" in mat.name else 6.0
    grain.inputs["Detail"].default_value = 2.0
    grain.inputs["Roughness"].default_value = 0.55
    nt.links.new(geom.outputs["Position"], grain.inputs["Vector"])

    # Keep wet puddles mirror-flat (zero bump) and dry asphalt subtle to avoid OIDN road morphing.
    bump_str = nt.nodes.new("ShaderNodeMapRange")
    bump_str.inputs["To Min"].default_value = 0.025
    bump_str.inputs["To Max"].default_value = 0.0
    nt.links.new(wet_ramp.outputs["Color"], bump_str.inputs["Value"])

    bump = nt.nodes.new("ShaderNodeBump")
    bump.inputs["Distance"].default_value = 0.008
    nt.links.new(bump_str.outputs["Result"], bump.inputs["Strength"])
    nt.links.new(grain.outputs["Fac"], bump.inputs["Height"])
    if bsdf.inputs["Normal"].is_linked:
        nt.links.new(bsdf.inputs["Normal"].links[0].from_socket, bump.inputs["Normal"])
    nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])


def _enhance_architecture(mat, bsdf, is_metal=False):
    """Inject zero-extra-ray procedural weathering, roughness variation, and micro-bump (Metal-fast)."""
    nt = mat.node_tree
    if any(n.label == "CyclesRealism_Arch" for n in nt.nodes):
        return

    geom = nt.nodes.new("ShaderNodeNewGeometry")
    geom.label = "CyclesRealism_Arch"

    # 1. Subtle world-space tonal weathering (grime/variation without extra raytrace cost)
    wn = nt.nodes.new("ShaderNodeTexNoise")
    wn.inputs["Scale"].default_value = 0.45
    wn.inputs["Detail"].default_value = 5.0
    wn.inputs["Roughness"].default_value = 0.60
    nt.links.new(geom.outputs["Position"], wn.inputs["Vector"])

    w_ramp = nt.nodes.new("ShaderNodeValToRGB")
    w_ramp.color_ramp.elements[0].position = 0.25
    w_ramp.color_ramp.elements[0].color = (0.76, 0.77, 0.80, 1.0)
    w_ramp.color_ramp.elements[1].position = 0.78
    w_ramp.color_ramp.elements[1].color = (1.0, 1.0, 1.0, 1.0)
    nt.links.new(wn.outputs["Fac"], w_ramp.inputs["Fac"])

    bc_sock = bsdf.inputs["Base Color"]
    w_mix = nt.nodes.new("ShaderNodeMix")
    w_mix.data_type = "RGBA"
    w_mix.blend_type = "MULTIPLY"
    w_mix.inputs[0].default_value = 0.42
    if bc_sock.is_linked:
        nt.links.new(bc_sock.links[0].from_socket, w_mix.inputs[6])
    else:
        w_mix.inputs[6].default_value = tuple(bc_sock.default_value)
    nt.links.new(w_ramp.outputs["Color"], w_mix.inputs[7])
    nt.links.new(w_mix.outputs[2], bc_sock)

    # 2. World-space roughness weathering + subtle micro-bump
    rnoise = nt.nodes.new("ShaderNodeTexNoise")
    rnoise.inputs["Scale"].default_value = 1.6 if not is_metal else 3.2
    rnoise.inputs["Detail"].default_value = 5.0
    nt.links.new(geom.outputs["Position"], rnoise.inputs["Vector"])

    rough_sock = bsdf.inputs["Roughness"]
    if not rough_sock.is_linked:
        base_r = float(rough_sock.default_value)
        rmap = nt.nodes.new("ShaderNodeMapRange")
        rmap.inputs["From Min"].default_value = 0.25
        rmap.inputs["From Max"].default_value = 0.75
        rmap.inputs["To Min"].default_value = max(0.08, base_r - 0.12)
        rmap.inputs["To Max"].default_value = min(0.95, base_r + 0.12)
        nt.links.new(rnoise.outputs["Fac"], rmap.inputs["Value"])
        nt.links.new(rmap.outputs["Result"], rough_sock)

    norm_sock = bsdf.inputs["Normal"]
    if not norm_sock.is_linked:
        bump = nt.nodes.new("ShaderNodeBump")
        bump.inputs["Distance"].default_value = 0.004
        bump.inputs["Strength"].default_value = 0.06 if is_metal else 0.10
        nt.links.new(rnoise.outputs["Fac"], bump.inputs["Height"])
        nt.links.new(bump.outputs["Normal"], norm_sock)


def enhance_cycles_materials(wetness=0.55, skip_materials=None):
    """Upgrade imported glTF street materials for photorealistic Cycles rendering."""
    skip_materials = set(skip_materials or ())
    counts = {"road": 0, "arch": 0, "car": 0, "foliage": 0}
    for mat in bpy.data.materials:
        name = mat.name
        if not name or name.startswith(SKIP_WEATHERING_PREFIXES):
            continue
        bsdf = _find_principled(mat)
        if not bsdf:
            continue
        if _is_emissive(bsdf) or _is_transmissive(bsdf):
            continue

        if name in ROAD_MATERIALS:
            _enhance_wet_road(mat, bsdf, wetness)
            counts["road"] += 1
        elif name.startswith("kei_car_"):
            bsdf.inputs["Metallic"].default_value = 0.30
            bsdf.inputs["Roughness"].default_value = 0.20
            if "Coat Weight" in bsdf.inputs:
                bsdf.inputs["Coat Weight"].default_value = 1.0
            if "Coat Roughness" in bsdf.inputs:
                bsdf.inputs["Coat Roughness"].default_value = 0.03
            counts["car"] += 1
        elif name.startswith(FOLIAGE_PREFIXES):
            if "Subsurface Weight" in bsdf.inputs:
                bsdf.inputs["Subsurface Weight"].default_value = 0.16
            if "Subsurface Scale" in bsdf.inputs:
                bsdf.inputs["Subsurface Scale"].default_value = 0.04
            counts["foliage"] += 1
        elif not name.startswith("Stack_") and name not in skip_materials:
            is_metal = name.startswith(METAL_PREFIXES)
            _enhance_architecture(mat, bsdf, is_metal=is_metal)
            counts["arch"] += 1
    print(f"[cycles_realism] enhanced materials: {counts}")


def set_world_blue_cinematic():
    """Photographic Japanese civil-twilight sky with warm horizon haze and soft evening clouds."""
    world = bpy.data.worlds.new("BlueHourCinematicSky")
    bpy.context.scene.world = world
    world.use_nodes = True
    nt = world.node_tree
    nt.nodes.clear()

    out = nt.nodes.new("ShaderNodeOutputWorld")
    bg = nt.nodes.new("ShaderNodeBackground")
    tc = nt.nodes.new("ShaderNodeTexCoord")
    sep = nt.nodes.new("ShaderNodeSeparateXYZ")

    # Elevation factor [0 at horizon -> 1 at zenith]
    elev = nt.nodes.new("ShaderNodeMapRange")
    elev.inputs["From Min"].default_value = -0.05
    elev.inputs["From Max"].default_value = 0.85
    elev.inputs["To Min"].default_value = 0.0
    elev.inputs["To Max"].default_value = 1.0
    nt.links.new(tc.outputs["Generated"], sep.inputs["Vector"])
    nt.links.new(sep.outputs["Z"], elev.inputs["Value"])

    # Rich civil twilight gradient: dusty warm mauve-slate horizon -> deep indigo zenith
    sky_ramp = nt.nodes.new("ShaderNodeValToRGB")
    stops = [
        (0.00, (0.28, 0.21, 0.34, 1.0)),   # warm violet-peach horizon glow
        (0.08, (0.18, 0.21, 0.38, 1.0)),   # dusty slate-blue twilight band
        (0.22, (0.075, 0.13, 0.31, 1.0)),  # cool dusk cobalt
        (0.50, (0.025, 0.055, 0.17, 1.0)), # deep twilight blue
        (1.00, (0.008, 0.018, 0.075, 1.0)),# dark zenith
    ]
    els = sky_ramp.color_ramp.elements
    while len(els) > 1:
        els.remove(els[-1])
    els[0].position, els[0].color = stops[0]
    for pos, col in stops[1:]:
        el = els.new(pos)
        el.color = col
    nt.links.new(elev.outputs["Result"], sky_ramp.inputs["Fac"])

    # Soft stretched high-altitude evening cloud wisps
    mapping = nt.nodes.new("ShaderNodeMapping")
    mapping.inputs["Scale"].default_value = (1.6, 1.6, 9.5)
    nt.links.new(tc.outputs["Generated"], mapping.inputs["Vector"])

    cloud_noise = nt.nodes.new("ShaderNodeTexNoise")
    cloud_noise.inputs["Scale"].default_value = 2.4
    cloud_noise.inputs["Detail"].default_value = 6.0
    cloud_noise.inputs["Roughness"].default_value = 0.55
    nt.links.new(mapping.outputs["Vector"], cloud_noise.inputs["Vector"])

    cloud_ramp = nt.nodes.new("ShaderNodeValToRGB")
    cloud_ramp.color_ramp.elements[0].position = 0.48
    cloud_ramp.color_ramp.elements[0].color = (0.0, 0.0, 0.0, 1.0)
    cloud_ramp.color_ramp.elements[1].position = 0.78
    cloud_ramp.color_ramp.elements[1].color = (0.42, 0.42, 0.42, 1.0)
    nt.links.new(cloud_noise.outputs["Fac"], cloud_ramp.inputs["Fac"])

    # Mask clouds so they appear gently above horizon
    cloud_mask = nt.nodes.new("ShaderNodeMapRange")
    cloud_mask.inputs["From Min"].default_value = 0.04
    cloud_mask.inputs["From Max"].default_value = 0.25
    cloud_mask.inputs["To Min"].default_value = 0.0
    cloud_mask.inputs["To Max"].default_value = 1.0
    nt.links.new(elev.outputs["Result"], cloud_mask.inputs["Value"])

    cloud_fac = nt.nodes.new("ShaderNodeMath")
    cloud_fac.operation = "MULTIPLY"
    nt.links.new(cloud_ramp.outputs["Color"], cloud_fac.inputs[0])
    nt.links.new(cloud_mask.outputs["Result"], cloud_fac.inputs[1])

    mix_sky = nt.nodes.new("ShaderNodeMix")
    mix_sky.data_type = "RGBA"
    mix_sky.blend_type = "MIX"
    nt.links.new(cloud_fac.outputs["Value"], mix_sky.inputs[0])
    nt.links.new(sky_ramp.outputs["Color"], mix_sky.inputs[6])
    mix_sky.inputs[7].default_value = (0.30, 0.26, 0.40, 1.0)  # muted dusk cloud tint

    bg.inputs["Strength"].default_value = 1.15
    nt.links.new(mix_sky.outputs[2], bg.inputs["Color"])
    nt.links.new(bg.outputs["Background"], out.inputs["Surface"])


def set_world_night_cinematic():
    """Metropolitan night sky with subtle urban horizon light-pollution glow and soft high clouds."""
    world = bpy.data.worlds.new("NightCinematicSky")
    bpy.context.scene.world = world
    world.use_nodes = True
    nt = world.node_tree
    nt.nodes.clear()

    out = nt.nodes.new("ShaderNodeOutputWorld")
    bg = nt.nodes.new("ShaderNodeBackground")
    tc = nt.nodes.new("ShaderNodeTexCoord")
    sep = nt.nodes.new("ShaderNodeSeparateXYZ")

    elev = nt.nodes.new("ShaderNodeMapRange")
    elev.inputs["From Min"].default_value = -0.05
    elev.inputs["From Max"].default_value = 0.85
    elev.inputs["To Min"].default_value = 0.0
    elev.inputs["To Max"].default_value = 1.0
    nt.links.new(tc.outputs["Generated"], sep.inputs["Vector"])
    nt.links.new(sep.outputs["Z"], elev.inputs["Value"])

    sky_ramp = nt.nodes.new("ShaderNodeValToRGB")
    stops = [
        (0.00, (0.052, 0.066, 0.118, 1.0)),  # soft urban horizon skyglow
        (0.12, (0.030, 0.044, 0.086, 1.0)),  # low metropolitan night band
        (0.35, (0.015, 0.024, 0.054, 1.0)),  # deep night indigo
        (0.70, (0.008, 0.014, 0.034, 1.0)),  # upper night sky
        (1.00, (0.005, 0.009, 0.024, 1.0)),  # near-black zenith
    ]
    els = sky_ramp.color_ramp.elements
    while len(els) > 1:
        els.remove(els[-1])
    els[0].position, els[0].color = stops[0]
    for pos, col in stops[1:]:
        el = els.new(pos)
        el.color = col
    nt.links.new(elev.outputs["Result"], sky_ramp.inputs["Fac"])

    mapping = nt.nodes.new("ShaderNodeMapping")
    mapping.inputs["Scale"].default_value = (1.6, 1.6, 9.5)
    nt.links.new(tc.outputs["Generated"], mapping.inputs["Vector"])

    cloud_noise = nt.nodes.new("ShaderNodeTexNoise")
    cloud_noise.inputs["Scale"].default_value = 2.4
    cloud_noise.inputs["Detail"].default_value = 5.0
    cloud_noise.inputs["Roughness"].default_value = 0.55
    nt.links.new(mapping.outputs["Vector"], cloud_noise.inputs["Vector"])

    cloud_ramp = nt.nodes.new("ShaderNodeValToRGB")
    cloud_ramp.color_ramp.elements[0].position = 0.50
    cloud_ramp.color_ramp.elements[0].color = (0.0, 0.0, 0.0, 1.0)
    cloud_ramp.color_ramp.elements[1].position = 0.82
    cloud_ramp.color_ramp.elements[1].color = (0.26, 0.26, 0.26, 1.0)
    nt.links.new(cloud_noise.outputs["Fac"], cloud_ramp.inputs["Fac"])

    cloud_mask = nt.nodes.new("ShaderNodeMapRange")
    cloud_mask.inputs["From Min"].default_value = 0.05
    cloud_mask.inputs["From Max"].default_value = 0.25
    cloud_mask.inputs["To Min"].default_value = 0.0
    cloud_mask.inputs["To Max"].default_value = 1.0
    nt.links.new(elev.outputs["Result"], cloud_mask.inputs["Value"])

    cloud_fac = nt.nodes.new("ShaderNodeMath")
    cloud_fac.operation = "MULTIPLY"
    nt.links.new(cloud_ramp.outputs["Color"], cloud_fac.inputs[0])
    nt.links.new(cloud_mask.outputs["Result"], cloud_fac.inputs[1])

    mix_sky = nt.nodes.new("ShaderNodeMix")
    mix_sky.data_type = "RGBA"
    mix_sky.blend_type = "MIX"
    nt.links.new(cloud_fac.outputs["Value"], mix_sky.inputs[0])
    nt.links.new(sky_ramp.outputs["Color"], mix_sky.inputs[6])
    mix_sky.inputs[7].default_value = (0.058, 0.072, 0.118, 1.0)

    bg.inputs["Strength"].default_value = 1.45
    nt.links.new(mix_sky.outputs[2], bg.inputs["Color"])
    nt.links.new(bg.outputs["Background"], out.inputs["Surface"])


def configure_camera_optics(cam_obj, focus_dist=32.0, fstop=5.6):
    """Enable physical camera depth of field for photographic optical depth."""
    cam = cam_obj.data
    cam.dof.use_dof = True
    cam.dof.focus_distance = focus_dist
    cam.dof.aperture_fstop = fstop
    cam.dof.aperture_blades = 7
    cam.dof.aperture_ratio = 1.0


def setup_compositor(scene, sky="blue", mist_strength=0.34, bloom_strength=0.15):
    """Configure Blender 5.0 compositor: aerial perspective Mist, Fog Glow bloom, subtle lens optics."""
    view_layer = scene.view_layers[0]
    view_layer.use_pass_mist = True

    if scene.world:
        scene.world.mist_settings.use_mist = True
        scene.world.mist_settings.start = 24.0
        scene.world.mist_settings.depth = 560.0
        scene.world.mist_settings.falloff = "QUADRATIC"

    ng = bpy.data.node_groups.new("CyclesRealismComp", "CompositorNodeTree")
    ng.interface.new_socket(name="Image", in_out="OUTPUT", socket_type="NodeSocketColor")
    scene.compositing_node_group = ng

    rl = ng.nodes.new("CompositorNodeRLayers")
    out = ng.nodes.new("NodeGroupOutput")

    # 1. Atmospheric aerial perspective (Mist pass)
    haze_color = {
        "day": (0.48, 0.58, 0.76, 1.0),
        "blue": (0.055, 0.085, 0.19, 1.0),
        "night": (0.015, 0.024, 0.052, 1.0),
    }.get(sky, (0.055, 0.085, 0.19, 1.0))

    mist_mul = ng.nodes.new("ShaderNodeMath")
    mist_mul.operation = "MULTIPLY"
    mist_mul.use_clamp = True
    mist_mul.inputs[1].default_value = mist_strength
    ng.links.new(rl.outputs["Mist"], mist_mul.inputs[0])

    mist_mix = ng.nodes.new("ShaderNodeMix")
    mist_mix.data_type = "RGBA"
    mist_mix.blend_type = "MIX"
    ng.links.new(mist_mul.outputs["Value"], mist_mix.inputs[0])
    ng.links.new(rl.outputs["Image"], mist_mix.inputs[6])
    mist_mix.inputs[7].default_value = haze_color

    # 2. Subtle high-threshold HDR Bloom matching the web scene's WebGPU BloomNode
    glare = ng.nodes.new("CompositorNodeGlare")
    glare.inputs["Type"].default_value = "Bloom"
    glare.inputs["Quality"].default_value = "High"
    glare.inputs["Threshold"].default_value = 1.25
    glare.inputs["Strength"].default_value = max(0.0, bloom_strength)
    glare.inputs["Size"].default_value = 0.55
    glare.inputs["Smoothness"].default_value = 0.25
    ng.links.new(mist_mix.outputs[2], glare.inputs["Image"])

    # 3. Subtle photographic lens distortion & micro chromatic dispersion
    lens = ng.nodes.new("CompositorNodeLensdist")
    lens.inputs["Distortion"].default_value = -0.008
    lens.inputs["Dispersion"].default_value = 0.0025
    lens.inputs["Fit"].default_value = True
    ng.links.new(glare.outputs["Image"], lens.inputs["Image"])

    ng.links.new(lens.outputs["Image"], out.inputs[0])


def animate_camera_walk(
    cam_obj,
    frames,
    fps=24,
    glide_dist=14.0,
    truck_dist=0.0,
    motion_blur=False,
    shutter=0.50,
):
    """Animate a rock-steady cinematic dolly/truck move down the street (no jitter)."""
    from mathutils import Vector

    scene = bpy.context.scene
    scene.frame_start = 1
    scene.frame_end = frames
    scene.render.fps = fps
    scene.render.use_motion_blur = motion_blur
    scene.render.motion_blur_shutter = shutter

    start_loc = cam_obj.location.copy()
    start_rot = cam_obj.rotation_euler.copy()
    rot_mat = start_rot.to_matrix()
    forward = (rot_mat @ Vector((0.0, 0.0, -1.0))).normalized()
    right = (rot_mat @ Vector((1.0, 0.0, 0.0))).normalized()

    for f in range(1, frames + 1):
        t = (f - 1) / max(1, frames - 1)
        # Smooth ease-in/out blended linear motion for clean, stable parallax
        s = 0.85 * t + 0.15 * (t * t * (3.0 - 2.0 * t))
        lateral = truck_dist * (s - 0.5)
        cam_obj.location = start_loc + forward * (glide_dist * s) + right * lateral
        cam_obj.rotation_euler = start_rot
        cam_obj.keyframe_insert(data_path="location", frame=f)
        cam_obj.keyframe_insert(data_path="rotation_euler", frame=f)
