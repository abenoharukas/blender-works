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


def _apply_snow_dusting(mat, bsdf, snow_cover, strength=0.62):
    """Blend a crisp snow dusting onto roofs, roads, and foliage matching Web `atmosphere.js`."""
    if snow_cover <= 0.01:
        return
    nt = mat.node_tree
    if any(n.label == "CyclesRealism_Snow" for n in nt.nodes):
        return
    bc_sock = bsdf.inputs["Base Color"]
    mix = nt.nodes.new("ShaderNodeMix")
    mix.label = "CyclesRealism_Snow"
    mix.data_type = "RGBA"
    mix.blend_type = "MIX"
    mix.inputs[0].default_value = min(0.85, snow_cover * strength)
    if bc_sock.is_linked:
        nt.links.new(bc_sock.links[0].from_socket, mix.inputs[6])
    else:
        mix.inputs[6].default_value = tuple(bc_sock.default_value)
    mix.inputs[7].default_value = (0.79, 0.85, 0.91, 1.0)
    nt.links.new(mix.outputs[2], bc_sock)


def enhance_cycles_materials(wetness=0.55, skip_materials=None, snow_cover=0.0):
    """Upgrade imported glTF street materials for photorealistic Cycles rendering."""
    skip_materials = set(skip_materials or ())
    counts = {"road": 0, "arch": 0, "car": 0, "foliage": 0}
    snow_roof_prefixes = ("kawara_", "galva_", "roof_galva_", "slate_roof", "roof_concrete")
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
            if wetness > 0.02:
                _enhance_wet_road(mat, bsdf, wetness)
                counts["road"] += 1
            if snow_cover > 0.01:
                _apply_snow_dusting(mat, bsdf, snow_cover, strength=0.42)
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
            if snow_cover > 0.01:
                _apply_snow_dusting(mat, bsdf, snow_cover, strength=0.62)
            counts["foliage"] += 1
        elif not name.startswith("Stack_") and name not in skip_materials:
            is_metal = name.startswith(METAL_PREFIXES)
            _enhance_architecture(mat, bsdf, is_metal=is_metal)
            if snow_cover > 0.01 and name.startswith(snow_roof_prefixes):
                _apply_snow_dusting(mat, bsdf, snow_cover, strength=0.62)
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


def set_world_web_atmosphere(atmo, scene_exposure=0.0):
    """Build a Cycles World shader faithfully matching `streets/web/atmosphere.js`'s
    24-hour sky dome (vertical zenith/mid/horizon gradient, three-stage sunset/blue-hour
    afterglow, sun/moon halo, wind-streaked clouds & fire-clouds, and weather overcast)."""
    world = bpy.data.worlds.new(f"WebAtmo_{atmo['weather']}_{atmo['hour']:.2f}")
    bpy.context.scene.world = world
    world.use_nodes = True
    nt = world.node_tree
    nt.nodes.clear()

    def _rgba(rgb):
        return (rgb[0], rgb[1], rgb[2], 1.0)

    def _math(op, a=None, b=None, clamp=False):
        n = nt.nodes.new("ShaderNodeMath")
        n.operation = op
        n.use_clamp = clamp
        if a is not None:
            if isinstance(a, (int, float)):
                n.inputs[0].default_value = float(a)
            else:
                nt.links.new(a, n.inputs[0])
        if b is not None:
            if isinstance(b, (int, float)):
                n.inputs[1].default_value = float(b)
            else:
                nt.links.new(b, n.inputs[1])
        return n.outputs[0]

    def _smooth(val, lo, hi):
        n = nt.nodes.new("ShaderNodeMapRange")
        n.interpolation_type = "SMOOTHSTEP"
        n.clamp = True
        n.inputs["From Min"].default_value = float(lo)
        n.inputs["From Max"].default_value = float(hi)
        n.inputs["To Min"].default_value = 0.0
        n.inputs["To Max"].default_value = 1.0
        nt.links.new(val, n.inputs["Value"])
        return n.outputs["Result"]

    def _mix_col(fac, col_a, col_b, blend="MIX"):
        n = nt.nodes.new("ShaderNodeMix")
        n.data_type = "RGBA"
        n.blend_type = blend
        n.clamp_factor = True
        if isinstance(fac, (int, float)):
            n.inputs[0].default_value = float(fac)
        else:
            nt.links.new(fac, n.inputs[0])
        if isinstance(col_a, tuple):
            n.inputs[6].default_value = _rgba(col_a)
        else:
            nt.links.new(col_a, n.inputs[6])
        if isinstance(col_b, tuple):
            n.inputs[7].default_value = _rgba(col_b)
        else:
            nt.links.new(col_b, n.inputs[7])
        return n.outputs[2]

    def _scale_col(col_rgb, scalar_sock):
        n = nt.nodes.new("ShaderNodeVectorMath")
        n.operation = "SCALE"
        if isinstance(col_rgb, tuple):
            n.inputs[0].default_value = col_rgb
        else:
            nt.links.new(col_rgb, n.inputs[0])
        nt.links.new(scalar_sock, n.inputs["Scale"])
        return n.outputs["Vector"]

    def _add_col(col_a, col_b):
        n = nt.nodes.new("ShaderNodeVectorMath")
        n.operation = "ADD"
        nt.links.new(col_a, n.inputs[0])
        nt.links.new(col_b, n.inputs[1])
        return n.outputs["Vector"]

    out = nt.nodes.new("ShaderNodeOutputWorld")
    tc = nt.nodes.new("ShaderNodeTexCoord")

    # Normalized ray direction in Blender Z-up space (Z = up, X = east, Y = north = -z_gltf)
    d_norm = nt.nodes.new("ShaderNodeVectorMath")
    d_norm.operation = "NORMALIZE"
    nt.links.new(tc.outputs["Generated"], d_norm.inputs[0])
    dir_sock = d_norm.outputs["Vector"]

    sep = nt.nodes.new("ShaderNodeSeparateXYZ")
    nt.links.new(dir_sock, sep.inputs["Vector"])
    dx_sock, dy_sock, dz_sock = sep.outputs["X"], sep.outputs["Y"], sep.outputs["Z"]

    # 1. Exact Web vertical sky gradient (`pow(up, 0.44)`, horizon -> midSky -> zenith)
    up_sock = _math("MAXIMUM", dz_sock, 0.0, clamp=True)
    h_curve = _math("POWER", up_sock, 0.44)
    low_mid = _mix_col(_smooth(h_curve, 0.0, 0.35), atmo["horizon"], atmo["mid_sky"])
    sky_col = _mix_col(_smooth(h_curve, 0.28, 0.94), low_mid, atmo["zenith"])

    # Horizontal azimuth alignment with Web's `skySunDir`
    sx, sy, sz = atmo["sky_sun_dir_blender"]
    sun_dot_node = nt.nodes.new("ShaderNodeVectorMath")
    sun_dot_node.operation = "DOT_PRODUCT"
    nt.links.new(dir_sock, sun_dot_node.inputs[0])
    sun_dot_node.inputs[1].default_value = (sx, sy, sz)
    sun_dot = _math("MAXIMUM", sun_dot_node.outputs["Value"], 0.0)

    sun_xy_len = math.hypot(sx, sy) or 1.0
    sun_xy = (sx / sun_xy_len, sy / sun_xy_len, 0.0)
    dir_xy_comb = nt.nodes.new("ShaderNodeCombineXYZ")
    nt.links.new(dx_sock, dir_xy_comb.inputs["X"])
    nt.links.new(dy_sock, dir_xy_comb.inputs["Y"])
    dir_xy_comb.inputs["Z"].default_value = 0.0
    dir_xy_norm = nt.nodes.new("ShaderNodeVectorMath")
    dir_xy_norm.operation = "NORMALIZE"
    nt.links.new(dir_xy_comb.outputs["Vector"], dir_xy_norm.inputs[0])
    azim_dot_node = nt.nodes.new("ShaderNodeVectorMath")
    azim_dot_node.operation = "DOT_PRODUCT"
    nt.links.new(dir_xy_norm.outputs["Vector"], azim_dot_node.inputs[0])
    azim_dot_node.inputs[1].default_value = sun_xy
    azim_raw = _math("MAXIMUM", azim_dot_node.outputs["Value"], 0.0)
    azim_glow = _math("POWER", azim_raw, 1.35)

    # 2. Exact Web three-stage sunset/dawn/blue-hour afterglow (晚霞 / 朝霞 / 蓝调西天余晖)
    afterglow = atmo["afterglow_strength"]
    if afterglow > 0.005:
        rose_exp = _math("EXPONENT", _math("MULTIPLY", up_sock, -4.2))
        rose_w = _math("MULTIPLY", rose_exp, _math("ADD", _math("MULTIPLY", azim_raw, 0.55), 0.45))
        rose_fac = _math("MINIMUM", _math("MULTIPLY", rose_w, afterglow * 0.62), 0.65, clamp=True)
        sky_col = _mix_col(rose_fac, sky_col, atmo["rose_color"])

        hor_exp = _math("EXPONENT", _math("MULTIPLY", up_sock, -9.5))
        hor_w = _math("MULTIPLY", hor_exp, _math("ADD", _math("MULTIPLY", azim_glow, 0.68), 0.32))
        hor_fac = _math("MINIMUM", _math("MULTIPLY", hor_w, afterglow), 0.92, clamp=True)
        sky_col = _mix_col(hor_fac, sky_col, atmo["glow_color"])

        gold_exp = _math("EXPONENT", _math("MULTIPLY", up_sock, -15.0))
        gold_w = _math("MULTIPLY", gold_exp, _math("POWER", azim_raw, 2.2))
        gold_fac = _math("MINIMUM", _math("MULTIPLY", gold_w, afterglow * 0.75), 0.72, clamp=True)
        sky_col = _mix_col(gold_fac, sky_col, atmo["fire_cloud_gold"])

    # 3. Sun halo & subtle solar disc glow (matching Web's sunTerm)
    sun_elev = max(0.0, min(1.0, sz * 4.5 + 0.38))
    cloud_cover = atmo["cloud_cover"]
    sun_clear = 1.0 - max(0.0, min(1.0, (cloud_cover - 0.72) / 0.26))
    if sun_elev > 0.01:
        disc_term = _math("MULTIPLY", _math("POWER", sun_dot, 900.0), 6.0 * sun_clear)
        halo_a = _math("MULTIPLY", _math("POWER", sun_dot, 14.0), 0.42)
        halo_b = _math("MULTIPLY", _math("POWER", sun_dot, 3.8), 0.12)
        sun_term = _math("MULTIPLY", _math("ADD", disc_term, _math("ADD", halo_a, halo_b)), sun_elev)
        sky_col = _add_col(sky_col, _scale_col(atmo["sun_color"], sun_term))

    # 4. Subtle lunar halo at night
    moon_vis = atmo["moon_visibility"]
    if moon_vis > 0.01 and cloud_cover < 0.92:
        mx, my, mz = atmo["moon_dir_blender"]
        moon_dot_node = nt.nodes.new("ShaderNodeVectorMath")
        moon_dot_node.operation = "DOT_PRODUCT"
        nt.links.new(dir_sock, moon_dot_node.inputs[0])
        moon_dot_node.inputs[1].default_value = (mx, my, mz)
        moon_dot = _math("MAXIMUM", moon_dot_node.outputs["Value"], 0.0)
        moon_clear = 1.0 - max(0.0, min(1.0, (cloud_cover - 0.55) / 0.41))
        moon_term = _math(
            "MULTIPLY",
            _math("ADD", _math("MULTIPLY", _math("POWER", moon_dot, 4000.0), 1.05),
                  _math("MULTIPLY", _math("POWER", moon_dot, 32.0), 0.05)),
            moon_vis * moon_clear,
        )
        sky_col = _add_col(sky_col, _scale_col((0.82, 0.88, 0.98), moon_term))

    # 5. Web-matched perspective wind-streaked clouds & fire-clouds (霞光云带)
    if cloud_cover > 0.02:
        denom = _math("ADD", up_sock, 0.18)
        u_proj = _math("ADD", _math("MULTIPLY", _math("DIVIDE", dx_sock, denom), 0.46), 7.3)
        v_proj = _math("ADD", _math("MULTIPLY", _math("DIVIDE", _math("MULTIPLY", dy_sock, -1.0), denom), 0.46), 2.1)

        uv_streak = nt.nodes.new("ShaderNodeCombineXYZ")
        nt.links.new(_math("MULTIPLY", u_proj, 0.55), uv_streak.inputs["X"])
        nt.links.new(_math("MULTIPLY", v_proj, 2.45), uv_streak.inputs["Y"])
        uv_streak.inputs["Z"].default_value = 0.0

        n_streak = nt.nodes.new("ShaderNodeTexNoise")
        n_streak.inputs["Scale"].default_value = 1.15
        n_streak.inputs["Detail"].default_value = 6.0
        n_streak.inputs["Roughness"].default_value = 0.54
        nt.links.new(uv_streak.outputs["Vector"], n_streak.inputs["Vector"])

        uv_wisp = nt.nodes.new("ShaderNodeCombineXYZ")
        nt.links.new(_math("ADD", _math("MULTIPLY", u_proj, 1.4), 3.1), uv_wisp.inputs["X"])
        nt.links.new(_math("ADD", _math("MULTIPLY", v_proj, 3.8), -1.7), uv_wisp.inputs["Y"])
        uv_wisp.inputs["Z"].default_value = 0.0

        n_wisp = nt.nodes.new("ShaderNodeTexNoise")
        n_wisp.inputs["Scale"].default_value = 1.2
        n_wisp.inputs["Detail"].default_value = 4.0
        n_wisp.inputs["Roughness"].default_value = 0.55
        nt.links.new(uv_wisp.outputs["Vector"], n_wisp.inputs["Vector"])

        pattern = _math(
            "ADD",
            _math("MULTIPLY", n_streak.outputs["Fac"], 0.68),
            _math("MULTIPLY", n_wisp.outputs["Fac"], 0.32),
        )
        thresh = 0.60 + (0.44 - 0.60) * cloud_cover
        cov_raw = _smooth(pattern, thresh, thresh + 0.16)
        coverage = _math("MULTIPLY", cov_raw, _smooth(up_sock, 0.012, 0.10))
        density = _math("DIVIDE", _math("SUBTRACT", pattern, thresh), 0.22, clamp=True)

        day_cloud = _mix_col(
            0.0,
            atmo["cloud_tint"],
            atmo["cloud_tint"],
        )
        fire_str = atmo["fire_cloud_strength"]
        if fire_str > 0.02:
            fire_t = _math(
                "ADD",
                _math("MULTIPLY", _math("SUBTRACT", 1.0, _math("MULTIPLY", density, 0.65)), 0.75),
                _math("MULTIPLY", _math("POWER", azim_raw, 1.8), 0.45),
                clamp=True,
            )
            fire_ribbon = _mix_col(fire_t, atmo["fire_cloud_color"], atmo["fire_cloud_gold"])
            lit_cloud = _mix_col(fire_str, day_cloud, fire_ribbon)
        else:
            lit_cloud = day_cloud

        dark_cloud = tuple(
            atmo["mid_sky"][k] * 0.58 * 0.42 + (0.022, 0.033, 0.064)[k] * 0.58
            for k in range(3)
        )
        cloud_col = _mix_col(atmo["cloud_darkness"], lit_cloud, dark_cloud)
        cloud_alpha = _math("MULTIPLY", coverage, 0.72 + (0.90 - 0.72) * cloud_cover)
        sky_col = _mix_col(cloud_alpha, sky_col, cloud_col)

        # Foreground silhouette clouds at golden sunset / dawn / blue hour
        if fire_str > 0.05:
            fg_den = _math("ADD", up_sock, 0.14)
            fg_u = _math("ADD", _math("MULTIPLY", _math("DIVIDE", dx_sock, fg_den), 0.34), -4.2)
            fg_v = _math("ADD", _math("MULTIPLY", _math("DIVIDE", _math("MULTIPLY", dy_sock, -1.0), fg_den), 0.34), 5.8)
            fg_uv = nt.nodes.new("ShaderNodeCombineXYZ")
            nt.links.new(_math("MULTIPLY", fg_u, 0.75), fg_uv.inputs["X"])
            nt.links.new(_math("MULTIPLY", fg_v, 1.65), fg_uv.inputs["Y"])
            fg_uv.inputs["Z"].default_value = 0.0
            n_fg = nt.nodes.new("ShaderNodeTexNoise")
            n_fg.inputs["Scale"].default_value = 1.1
            n_fg.inputs["Detail"].default_value = 5.0
            nt.links.new(fg_uv.outputs["Vector"], n_fg.inputs["Vector"])
            fg_mask = _math(
                "MULTIPLY",
                _smooth(n_fg.outputs["Fac"], 0.57, 0.69),
                _math("MULTIPLY", _smooth(up_sock, 0.015, 0.08), _math("SUBTRACT", 1.0, _smooth(up_sock, 0.32, 0.62))),
            )
            sky_col = _mix_col(_math("MULTIPLY", fg_mask, fire_str * 0.78), sky_col, atmo["cloud_shadow_color"])

    # 6. Split Camera-ray display strength (compensating for scene exposure so sky colors match Web 1:1)
    #    vs Indirect GI ambient strength (physically calibrated for Cycles lighting contrast).
    cam_strength = (2.0 ** (-scene_exposure)) * 0.96
    gi_strength = 0.45 + 1.05 * atmo["env_intensity"]
    if atmo["deep_night_factor"] > 0.5:
        cam_strength = 1.35
        gi_strength = 1.15
    elif atmo["blue_hour_factor"] > 0.3:
        cam_strength = 1.18
        gi_strength = 0.95

    bg_cam = nt.nodes.new("ShaderNodeBackground")
    bg_cam.inputs["Strength"].default_value = cam_strength
    nt.links.new(sky_col, bg_cam.inputs["Color"])

    bg_gi = nt.nodes.new("ShaderNodeBackground")
    bg_gi.inputs["Strength"].default_value = gi_strength
    nt.links.new(sky_col, bg_gi.inputs["Color"])

    lp = nt.nodes.new("ShaderNodeLightPath")
    mix_bg = nt.nodes.new("ShaderNodeMixShader")
    nt.links.new(lp.outputs["Is Camera Ray"], mix_bg.inputs[0])
    nt.links.new(bg_gi.outputs["Background"], mix_bg.inputs[1])
    nt.links.new(bg_cam.outputs["Background"], mix_bg.inputs[2])
    nt.links.new(mix_bg.outputs[0], out.inputs["Surface"])


def setup_compositor(scene, sky="blue", mist_strength=0.34, bloom_strength=0.15, atmo=None):
    """Configure Blender 5.0 compositor: aerial perspective Mist matching Web fog, Fog Glow bloom, lens optics."""
    view_layer = scene.view_layers[0]
    view_layer.use_pass_mist = True

    if atmo is not None:
        w = atmo["weather"]
        inten = atmo["intensity"]
        haze_color = (*atmo["fog_color"], 1.0)
        if w == "fog":
            mist_start = max(12.0, atmo["fog_near"])
            mist_depth = max(160.0, atmo["fog_far"] * 0.85)
            eff_mist = max(mist_strength, 0.65 + 0.25 * inten)
        elif w in ("rain", "snow"):
            mist_start = 24.0
            mist_depth = max(280.0, atmo["fog_far"] * 0.45)
            eff_mist = max(mist_strength, 0.42 + 0.20 * inten)
        elif w == "cloudy":
            mist_start = 28.0
            mist_depth = 620.0
            eff_mist = mist_strength
        else:
            mist_start = 32.0
            mist_depth = 720.0
            eff_mist = mist_strength * (0.72 if atmo["sun_up_factor"] > 0.5 else 0.90)
    else:
        mist_start = 24.0
        mist_depth = 560.0
        eff_mist = mist_strength
        haze_color = {
            "day": (0.48, 0.58, 0.76, 1.0),
            "blue": (0.055, 0.085, 0.19, 1.0),
            "night": (0.015, 0.024, 0.052, 1.0),
        }.get(sky, (0.055, 0.085, 0.19, 1.0))

    if scene.world:
        scene.world.mist_settings.use_mist = True
        scene.world.mist_settings.start = mist_start
        scene.world.mist_settings.depth = mist_depth
        scene.world.mist_settings.falloff = "QUADRATIC"

    ng = bpy.data.node_groups.new("CyclesRealismComp", "CompositorNodeTree")
    ng.interface.new_socket(name="Image", in_out="OUTPUT", socket_type="NodeSocketColor")
    scene.compositing_node_group = ng

    rl = ng.nodes.new("CompositorNodeRLayers")
    out = ng.nodes.new("NodeGroupOutput")

    # 1. Atmospheric aerial perspective (Mist pass)
    mist_mul = ng.nodes.new("ShaderNodeMath")
    mist_mul.operation = "MULTIPLY"
    mist_mul.use_clamp = True
    mist_mul.inputs[1].default_value = eff_mist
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
