"""1980s Japanese Animation Dual-Track Pipeline for offline Blender 5.0 Cycles (Metal GPU).

Ports `street-nsgo/anime_style.go` + `street-nsgo/sky_atmosphere.go` into Cycles without OSL
(staying 100% native on Apple Silicon Metal GPU) and without mutating loaded glTF hero building
BSDFs (preserving The Stack & Highrise House staggered 64-circuit interior GI):

1. Dual-Track Material & AOV Layer (`enhance_cycles_anime_materials`):
   - Emits a per-sample 3D world-space `AnimeTrack` Color AOV:
       R = track mode (0.0 = sky / hero skyscrapers / glass / luminous preserve,
                       0.52 = Track 1 Gouache background, 1.00 = Track 2 Cel-Paint subject)
       G = 3D world-anchored 42-deg gouache brush jitter (0.5 neutral on Cel subjects)
       B = ink outline weight (0.0 hero/lamps/glass/decals, 0.32 foliage, 0.60 gouache, 1.0 cel)
   - Transitions the outer 24 km `ground` grass expanse (`r > 480..1020 m`) smoothly into muted
     dark coastal-urban horizon slate so overview cameras never see a flat green prairie slab.

2. Exact `street-nsgo` 3D Studio Ghibli / 80s OVA Sky Dome (`set_world_anime_atmosphere`):
   - Evaluates the verbatim `street-nsgo/sky_atmosphere.go` procedural sky shader (`sky_puffs2`,
     `sky_puffs3` 8-cell L4-smooth spherical domes, `sky_dome_macro` curl-warped continents,
     3 horizon `sky_eval_cumulus_ring` 入道雲 layers, 2 upper-sky `sky_eval_dome_cumulus` layers,
     high cirrus sweeps, 80s OVA cobalt-cerulean gradient, 3-stage sunset coral-gold afterglow,
     starfield, moon, and low-sun Tyndall beams) in vectorized float32 NumPy into an in-memory
     packed `2560x1280` HDR `ShaderNodeTexEnvironment` (giving Cycles native 2D importance sampling).

3. Blender 5.0 Compositor (`setup_anime_compositor`):
   - Chroma-preserving 3-band posterization of OIDN-denoised Cycles diffuse irradiance
     (keeping true warm sunset/streetlamp light hues on lit faces while shifting shadow bands
     cleanly toward 1980s cerulean-cobalt / twilight indigo, blended with multi-bounce GI depth)
     recombined with exact ray-traced `NonDiff` (preserving 100% of transmissive glass interiors,
     wet-road puddle reflections, metallic highlights, and emissive kanji signage).
   - Two-zone depth aerial perspective: crystal-clear foreground/midground (`<420 m`, zero milky
     veil over Ikkodate roofs) smoothly dissolving far terrain (`480..5200 m`) into the exact
     camera-azimuth horizon color of the baked sky dome.
   - Refined planar-invariant `1/Z` + foreground `<42 m` `Normal` Colored-Pencil (82% darkened
     local albedo, `<135 m`) & Cel Ink outlines, plus 80s Rostrum Stand amber-crimson Film
     Halation, tilted 4-point cross starburst, and bounded anime shoulder tonemapping.
"""

import math
import bpy
import numpy as np


ANIME_AOV_NAME = "AnimeTrack"

LUMINOUS_KEYWORDS = (
    "lantern",
    "chochin",
    "warm_lamp",
    "terrace_lamp",
    "street_lamp",
    "shop3d_lamp",
    "shop3d_cooler_glow",
    "marquee_bulb",
    "cove_warm",
    "fugu_glow",
    "tower_beacon",
    "headlamp_on",
    "taillamp_on",
    "neon",
    "bulb",
    "halo",
    "glow",
    "light_strip",
    "headlight",
    "taillight",
    "window_lit",
    "distant_win_lit",
    "distant_lamp",
)

FOLIAGE_KEYWORDS = (
    "foliage",
    "hedge",
    "flower",
    "leaf",
    "leaves",
    "grass",
    "lawn",
    "shrub",
    "bush",
    "planter_plant",
)

GROUND_KEYWORDS = (
    "paver",
    "asphalt",
    "sidewalk",
    "road",
    "lane",
    "curb",
    "tactile",
    "plaza",
    "ground",
    "terrain",
    "ditch_slab",
    "drain_grate",
    "manhole_cover",
)

CEL_SUBJECT_KEYWORDS = (
    "kei_car",
    "car_",
    "vehicle",
    "truck",
    "van",
    "bus",
    "train",
    "tram",
    "bicycle",
    "bike",
    "scooter",
    "vending",
    "vend_",
    "postbox",
    "mailbox",
    "bench",
    "bollard",
    "cone",
    "safety_orange",
    "sign",
    "fascia",
    "poster",
    "banner",
    "noren",
    "awning",
    "canopy",
    "umbrella",
    "ac_unit",
    "ac_body",
    "trash",
    "bin",
    "crate",
    "hydrant",
    "meter",
    "clock",
    "futon",
    "kani_",
    "dragon_",
    "gyoza_",
    "kei_plate",
    "mirror_chrome",
    "street_flag",
    "pole_plaque",
    "pole_reflector",
)

FLAT_OVERLAY_NAMES = {
    "road_paint",
    "road_tomare",
    "distant_road_asphalt",
    "distant_urban_ground",
    "lot_pad",
    "asphalt_apron",
}


def _find_principled(mat):
    if not mat or not mat.use_nodes:
        return None
    for node in mat.node_tree.nodes:
        if node.type == "BSDF_PRINCIPLED":
            return node
    return None


def _is_transmissive(bsdf):
    if not bsdf:
        return False
    t = bsdf.inputs.get("Transmission Weight")
    a = bsdf.inputs.get("Alpha")
    if t and (t.is_linked or t.default_value > 0.25):
        return True
    if a and (a.is_linked or a.default_value < 0.95):
        return True
    return False


def _is_emissive(bsdf, threshold=0.08):
    if not bsdf:
        return False
    sock = bsdf.inputs.get("Emission Strength")
    return bool(sock and (sock.is_linked or sock.default_value > threshold))


def _classify_street_material(name):
    nl = (name or "").lower()
    if any(k in nl for k in LUMINOUS_KEYWORDS):
        return "luminous"
    # Keep `ground` / `distant_urban_ground` in `ground`, while `park_grass` / `plaza_lawn` stay foliage/lawn
    if nl == "ground" or nl == "distant_urban_ground":
        return "ground"
    if any(k in nl for k in FOLIAGE_KEYWORDS):
        return "foliage"
    if any(k in nl for k in GROUND_KEYWORDS):
        return "ground"
    if any(k in nl for k in CEL_SUBJECT_KEYWORDS):
        return "cel"
    return "arch"


def _is_wet_ground_name(name):
    nl = (name or "").lower()
    if not nl or "grass" in nl or "lawn" in nl or nl == "ground":
        return False
    return any(k in nl for k in GROUND_KEYWORDS)


def ensure_anime_passes(scene):
    """Enable Cycles render passes & the 3D `AnimeTrack` Color AOV required by the compositor."""
    vl = scene.view_layers[0]
    vl.use_pass_z = True
    vl.use_pass_mist = True
    vl.use_pass_normal = True
    vl.use_pass_diffuse_direct = True
    vl.use_pass_diffuse_indirect = True
    vl.use_pass_diffuse_color = True
    vl.use_pass_emit = True
    vl.use_pass_environment = True

    if not any(aov.name == ANIME_AOV_NAME for aov in vl.aovs):
        aov = vl.aovs.add()
        aov.name = ANIME_AOV_NAME
        aov.type = "COLOR"


def configure_anime_render(scene, cam_obj=None):
    """Switch Cycles color management to pure linear->sRGB (`Standard`) so our anime
    shoulder tonemap preserves vibrant 1980s OVA cobalts, crimsons, and golds without AgX
    hue desaturation, and keep crisp cel focus across the street."""
    scene.view_settings.view_transform = "Standard"
    scene.view_settings.look = "None"
    scene.view_settings.exposure = 0.0
    if cam_obj is not None and getattr(cam_obj, "data", None) is not None:
        cam_obj.data.dof.use_dof = False


# ---------------------------------------------------------------------------
# Layer 1: 3D World-Space Dual-Track Cycles Material Nodes
# ---------------------------------------------------------------------------

def _attach_aov(nt, r_val, g_sock_or_val, b_val):
    for n in list(nt.nodes):
        if n.type == "OUTPUT_AOV" and getattr(n, "aov_name", "") == ANIME_AOV_NAME:
            nt.nodes.remove(n)
    aov = nt.nodes.new("ShaderNodeOutputAOV")
    aov.label = "CyclesAnime_AOV"
    aov.aov_name = ANIME_AOV_NAME
    if isinstance(g_sock_or_val, (int, float)):
        aov.inputs["Color"].default_value = (float(r_val), float(g_sock_or_val), float(b_val), 1.0)
    else:
        comb = nt.nodes.new("ShaderNodeCombineXYZ")
        comb.inputs["X"].default_value = float(r_val)
        nt.links.new(g_sock_or_val, comb.inputs["Y"])
        comb.inputs["Z"].default_value = float(b_val)
        nt.links.new(comb.outputs["Vector"], aov.inputs["Color"])


def _inject_pigment_curve(nt, bc_sock, sat_boost=1.18, val_scale=0.98, lift_rgb=(0.004, 0.005, 0.009)):
    """Enrich midtone poster-color saturation gently without washing out dark kawara roofs."""
    hsv = nt.nodes.new("ShaderNodeHueSaturation")
    hsv.label = "CyclesAnime_Pigment"
    hsv.inputs["Saturation"].default_value = sat_boost
    hsv.inputs["Value"].default_value = val_scale
    if bc_sock.is_linked:
        nt.links.new(bc_sock.links[0].from_socket, hsv.inputs["Color"])
    else:
        hsv.inputs["Color"].default_value = tuple(bc_sock.default_value)

    if max(lift_rgb) <= 0.0:
        return hsv.outputs["Color"]

    add_lift = nt.nodes.new("ShaderNodeMix")
    add_lift.data_type = "RGBA"
    add_lift.blend_type = "ADD"
    add_lift.clamp_result = True
    add_lift.inputs[0].default_value = 1.0
    nt.links.new(hsv.outputs["Color"], add_lift.inputs[6])
    add_lift.inputs[7].default_value = (*lift_rgb, 1.0)
    return add_lift.outputs[2]


def _build_gouache_brush_nodes(nt, geom_pos_sock):
    """Create 3D world-space 42-deg flat-brush streaks + medium gouache wash + paper tooth."""
    rot = nt.nodes.new("ShaderNodeMapping")
    rot.inputs["Rotation"].default_value = (
        math.radians(28.0),
        math.radians(18.0),
        math.radians(42.0),
    )
    rot.inputs["Scale"].default_value = (5.4, 0.72, 3.8)
    nt.links.new(geom_pos_sock, rot.inputs["Vector"])

    n_streak = nt.nodes.new("ShaderNodeTexNoise")
    n_streak.inputs["Scale"].default_value = 1.0
    n_streak.inputs["Detail"].default_value = 2.5
    n_streak.inputs["Roughness"].default_value = 0.55
    nt.links.new(rot.outputs["Vector"], n_streak.inputs["Vector"])

    n_med = nt.nodes.new("ShaderNodeTexNoise")
    n_med.inputs["Scale"].default_value = 0.42
    n_med.inputs["Detail"].default_value = 3.0
    n_med.inputs["Roughness"].default_value = 0.52
    nt.links.new(geom_pos_sock, n_med.inputs["Vector"])

    n_tooth = nt.nodes.new("ShaderNodeTexNoise")
    n_tooth.inputs["Scale"].default_value = 11.5
    n_tooth.inputs["Detail"].default_value = 1.5
    nt.links.new(geom_pos_sock, n_tooth.inputs["Vector"])

    w1 = nt.nodes.new("ShaderNodeMath")
    w1.operation = "MULTIPLY"
    nt.links.new(n_streak.outputs["Fac"], w1.inputs[0])
    w1.inputs[1].default_value = 0.62

    w2 = nt.nodes.new("ShaderNodeMath")
    w2.operation = "MULTIPLY"
    nt.links.new(n_med.outputs["Fac"], w2.inputs[0])
    w2.inputs[1].default_value = 0.38

    jitter = nt.nodes.new("ShaderNodeMath")
    jitter.operation = "ADD"
    jitter.use_clamp = True
    nt.links.new(w1.outputs[0], jitter.inputs[0])
    nt.links.new(w2.outputs[0], jitter.inputs[1])

    return n_streak.outputs["Fac"], n_med.outputs["Fac"], n_tooth.outputs["Fac"], jitter.outputs[0]


def _apply_brush_albedo_modulation(nt, base_col_sock, brush_sock, tooth_sock, strength=0.10):
    """Modulate Gouache albedo subtly with 42-deg brush stroke value & paper tooth."""
    b_map = nt.nodes.new("ShaderNodeMapRange")
    b_map.inputs["From Min"].default_value = 0.15
    b_map.inputs["From Max"].default_value = 0.85
    b_map.inputs["To Min"].default_value = 1.0 - strength
    b_map.inputs["To Max"].default_value = 1.0 + strength
    nt.links.new(brush_sock, b_map.inputs["Value"])

    t_map = nt.nodes.new("ShaderNodeMapRange")
    t_map.inputs["From Min"].default_value = 0.2
    t_map.inputs["From Max"].default_value = 0.8
    t_map.inputs["To Min"].default_value = 0.972
    t_map.inputs["To Max"].default_value = 1.028
    nt.links.new(tooth_sock, t_map.inputs["Value"])

    mul_val = nt.nodes.new("ShaderNodeMath")
    mul_val.operation = "MULTIPLY"
    nt.links.new(b_map.outputs["Result"], mul_val.inputs[0])
    nt.links.new(t_map.outputs["Result"], mul_val.inputs[1])

    comb = nt.nodes.new("ShaderNodeCombineXYZ")
    nt.links.new(mul_val.outputs[0], comb.inputs["X"])
    nt.links.new(mul_val.outputs[0], comb.inputs["Y"])
    nt.links.new(mul_val.outputs[0], comb.inputs["Z"])

    mix = nt.nodes.new("ShaderNodeMix")
    mix.data_type = "RGBA"
    mix.blend_type = "MULTIPLY"
    mix.inputs[0].default_value = 1.0
    nt.links.new(base_col_sock, mix.inputs[6])
    nt.links.new(comb.outputs["Vector"], mix.inputs[7])
    return mix.outputs[2]


def _apply_outer_horizon_ground_transition(nt, geom_pos_sock, col_sock, night_t):
    """Fade the outer 24 km x 24 km `ground` grass slab (`r_xy > 480..1080 m`) into a calm,
    muted urban/coastal horizon slate so elevated overview shots never show a bright green prairie."""
    sep = nt.nodes.new("ShaderNodeSeparateXYZ")
    nt.links.new(geom_pos_sock, sep.inputs["Vector"])
    xy = nt.nodes.new("ShaderNodeCombineXYZ")
    nt.links.new(sep.outputs["X"], xy.inputs["X"])
    nt.links.new(sep.outputs["Y"], xy.inputs["Y"])
    xy.inputs["Z"].default_value = 0.0

    dist_xy = nt.nodes.new("ShaderNodeVectorMath")
    dist_xy.operation = "LENGTH"
    nt.links.new(xy.outputs["Vector"], dist_xy.inputs[0])

    outer_fac = nt.nodes.new("ShaderNodeMapRange")
    outer_fac.interpolation_type = "SMOOTHSTEP"
    outer_fac.clamp = True
    outer_fac.inputs["From Min"].default_value = 480.0
    outer_fac.inputs["From Max"].default_value = 1080.0
    nt.links.new(dist_xy.outputs["Value"], outer_fac.inputs["Value"])

    slate_day = (0.062, 0.076, 0.105)
    slate_night = (0.022, 0.030, 0.052)
    slate = tuple(slate_day[k] + (slate_night[k] - slate_day[k]) * night_t for k in range(3))

    mix = nt.nodes.new("ShaderNodeMix")
    mix.data_type = "RGBA"
    mix.blend_type = "MIX"
    nt.links.new(outer_fac.outputs["Result"], mix.inputs[0])
    nt.links.new(col_sock, mix.inputs[6])
    mix.inputs[7].default_value = (*slate, 1.0)
    return mix.outputs[2], dist_xy.outputs["Value"]


def _attach_horizon_sky_dissolve(nt, geom_pos_sock, dist_xy_sock, atmo, cam_obj=None):
    """Cross-fade the outer `ground` shader (`r_xy = 980..2850 m`) on Camera Rays into an
    unlit `ShaderNodeEmission` evaluating `CyclesAnimeSkyHDR` along the exact 3D camera ray
    `normalize(P - cam_pos)`, so the 24 km ground edge is C1-continuous with the World sky."""
    sky_img = bpy.data.images.get("CyclesAnimeSkyHDR")
    out = next((n for n in nt.nodes if n.type == "OUTPUT_MATERIAL"), None)
    if sky_img is None or out is None or not out.inputs["Surface"].links:
        return

    prev_surf = out.inputs["Surface"].links[0].from_socket
    cam_loc = tuple(float(v) for v in cam_obj.location) if cam_obj is not None else (0.0, -520.0, 78.0)

    sub_cam = nt.nodes.new("ShaderNodeVectorMath")
    sub_cam.operation = "SUBTRACT"
    nt.links.new(geom_pos_sock, sub_cam.inputs[0])
    sub_cam.inputs[1].default_value = cam_loc

    ray_dir = nt.nodes.new("ShaderNodeVectorMath")
    ray_dir.operation = "NORMALIZE"
    nt.links.new(sub_cam.outputs["Vector"], ray_dir.inputs[0])

    env_tex = nt.nodes.new("ShaderNodeTexEnvironment")
    env_tex.image = sky_img
    env_tex.interpolation = "Linear"
    nt.links.new(ray_dir.outputs["Vector"], env_tex.inputs["Vector"])

    em_sky = nt.nodes.new("ShaderNodeEmission")
    nt.links.new(env_tex.outputs["Color"], em_sky.inputs["Color"])
    em_sky.inputs["Strength"].default_value = float(atmo.get("_anime_cam_strength", 0.80))

    dissolve = nt.nodes.new("ShaderNodeMapRange")
    dissolve.interpolation_type = "SMOOTHSTEP"
    dissolve.clamp = True
    dissolve.inputs["From Min"].default_value = 980.0
    dissolve.inputs["From Max"].default_value = 2850.0
    nt.links.new(dist_xy_sock, dissolve.inputs["Value"])

    lp = nt.nodes.new("ShaderNodeLightPath")
    cam_gate = nt.nodes.new("ShaderNodeMath")
    cam_gate.operation = "MULTIPLY"
    nt.links.new(lp.outputs["Is Camera Ray"], cam_gate.inputs[0])
    nt.links.new(dissolve.outputs["Result"], cam_gate.inputs[1])

    mix_sh = nt.nodes.new("ShaderNodeMixShader")
    nt.links.new(cam_gate.outputs[0], mix_sh.inputs[0])
    nt.links.new(prev_surf, mix_sh.inputs[1])
    nt.links.new(em_sky.outputs["Emission"], mix_sh.inputs[2])
    nt.links.new(mix_sh.outputs[0], out.inputs["Surface"])


def _add_camera_only_emission(nt, bsdf, add_col_sock, strength_sock_or_val):
    """Add view-dependent anime highlights strictly on Camera Rays so they never pollute GI."""
    lp = nt.nodes.new("ShaderNodeLightPath")
    em_col_in = bsdf.inputs.get("Emission Color")
    em_str_in = bsdf.inputs.get("Emission Strength")
    if not em_col_in or not em_str_in:
        return

    gate = nt.nodes.new("ShaderNodeMath")
    gate.operation = "MULTIPLY"
    nt.links.new(lp.outputs["Is Camera Ray"], gate.inputs[0])
    if isinstance(strength_sock_or_val, (int, float)):
        gate.inputs[1].default_value = float(strength_sock_or_val)
    else:
        nt.links.new(strength_sock_or_val, gate.inputs[1])

    prev_str = em_str_in.default_value
    if not em_str_in.is_linked and prev_str <= 0.001:
        nt.links.new(add_col_sock, em_col_in)
        nt.links.new(gate.outputs[0], em_str_in)
    else:
        out = next((n for n in nt.nodes if n.type == "OUTPUT_MATERIAL"), None)
        if not out or not out.inputs["Surface"].links:
            return
        prev_surf = out.inputs["Surface"].links[0].from_socket
        em_node = nt.nodes.new("ShaderNodeEmission")
        nt.links.new(add_col_sock, em_node.inputs["Color"])
        nt.links.new(gate.outputs[0], em_node.inputs["Strength"])
        add_sh = nt.nodes.new("ShaderNodeAddShader")
        nt.links.new(prev_surf, add_sh.inputs[0])
        nt.links.new(em_node.outputs["Emission"], add_sh.inputs[1])
        nt.links.new(add_sh.outputs["Shader"], out.inputs["Surface"])


def enhance_cycles_anime_materials(atmo, skip_materials=None, wetness=None, snow_cover=0.0, cam_obj=None):
    """Inject 1980s Dual-Track Gouache + Cel-Paint nodes & AOVs without mutating hero glTF BSDFs."""
    skip_materials = set(skip_materials or ())
    eff_wetness = atmo["wetness"] if wetness is None else float(wetness)
    afterglow = atmo["afterglow_strength"]
    night_t = atmo["night_factor"]
    glow_factor = atmo["glow_factor"]
    kx, ky, kz = atmo["key_dir_blender"]

    snow_roof_prefixes = ("kawara_", "galva_", "roof_galva_", "slate_roof", "roof_concrete")
    dark_roof_prefixes = ("kawara_dark", "galva_charcoal", "galva_navy", "slate_roof", "dark_metal")
    counts = {"gouache_arch": 0, "gouache_ground": 0, "gouache_foliage": 0, "cel": 0, "hero_preserve": 0, "luminous": 0}

    for mat in bpy.data.materials:
        if not mat or not mat.use_nodes:
            continue
        name = mat.name or ""
        nl = name.lower()
        nt = mat.node_tree
        if any(n.label == "CyclesAnime_AOV" for n in nt.nodes):
            continue

        bsdf = _find_principled(mat)
        is_hero = name.startswith("Stack_") or (name in skip_materials) or nl.startswith("emissive_")
        is_trans = _is_transmissive(bsdf)
        is_em = _is_emissive(bsdf, threshold=0.08)

        # 1. Hero Skyscrapers (The Stack, Highrise House, etc.):
        #    Keep 100% pure Cycles architectural rendering, mullions, glass reflections & staggered
        #    64-circuit interior GI with zero flat band wash and zero dark mullion moiré outlines!
        if is_hero:
            _attach_aov(nt, 0.0, 0.5, 0.0)
            counts["hero_preserve"] += 1
            continue

        # 2. Procedural 1F 3D Furnished Storefront Interiors (`Shop3D_*`)
        if name.startswith("Shop3D_"):
            if is_trans or is_em or "glass" in nl or "lamp" in nl or "glow" in nl:
                _attach_aov(nt, 0.0, 0.5, 0.0)
            else:
                _attach_aov(nt, 0.45, 0.5, 0.20)
            continue

        kind = _classify_street_material(name)
        is_flat_decal = nl in FLAT_OVERLAY_NAMES
        is_glass_like = (
            is_trans
            or "glass" in nl
            or "clear_lens" in nl
            or "frosted_panel" in nl
            or nl.startswith("window_unlit")
        )
        is_lantern = (
            ("lantern" in nl or "chochin" in nl or "fugu_glow" in nl)
            and "chochin_core" not in nl
        )

        # 3. Luminous Fixtures & Lit Windows
        if kind == "luminous" or is_em:
            if is_lantern and bsdf and glow_factor > 0.04:
                lw = nt.nodes.new("ShaderNodeLayerWeight")
                lw.inputs["Blend"].default_value = 0.45
                inv_f = nt.nodes.new("ShaderNodeMapRange")
                inv_f.interpolation_type = "SMOOTHSTEP"
                inv_f.clamp = True
                inv_f.inputs["From Min"].default_value = 0.42
                inv_f.inputs["From Max"].default_value = 0.16
                nt.links.new(lw.outputs["Facing"], inv_f.inputs["Value"])

                core_col = nt.nodes.new("ShaderNodeMix")
                core_col.data_type = "RGBA"
                core_col.inputs[6].default_value = (1.05, 0.72, 0.34, 1.0)
                core_col.inputs[7].default_value = (1.12, 0.94, 0.72, 1.0)
                nt.links.new(inv_f.outputs["Result"], core_col.inputs[0])
                _add_camera_only_emission(nt, bsdf, core_col.outputs[2], 1.75 * glow_factor)

            ink_w = 0.0 if (glow_factor > 0.14 or is_em) else 0.70
            _attach_aov(nt, 0.0, 0.5, ink_w)
            counts["luminous"] += 1
            continue

        # 4. Street / Car Glass Surfaces: preserve reflections + twin diagonal anime highlight bands
        if is_glass_like or not bsdf:
            if bsdf and is_glass_like:
                geom = nt.nodes.new("ShaderNodeNewGeometry")
                sep = nt.nodes.new("ShaderNodeSeparateXYZ")
                nt.links.new(geom.outputs["Position"], sep.inputs["Vector"])
                xy = nt.nodes.new("ShaderNodeMath")
                xy.operation = "SUBTRACT"
                nt.links.new(sep.outputs["X"], xy.inputs[0])
                nt.links.new(sep.outputs["Y"], xy.inputs[1])
                z_sc = nt.nodes.new("ShaderNodeMath")
                z_sc.operation = "MULTIPLY"
                nt.links.new(sep.outputs["Z"], z_sc.inputs[0])
                z_sc.inputs[1].default_value = 1.15
                g_sum = nt.nodes.new("ShaderNodeMath")
                g_sum.operation = "ADD"
                nt.links.new(xy.outputs[0], g_sum.inputs[0])
                nt.links.new(z_sc.outputs[0], g_sum.inputs[1])
                g_sc = nt.nodes.new("ShaderNodeMath")
                g_sc.operation = "MULTIPLY"
                nt.links.new(g_sum.outputs[0], g_sc.inputs[0])
                g_sc.inputs[1].default_value = 0.16
                g_fr = nt.nodes.new("ShaderNodeMath")
                g_fr.operation = "FRACT"
                nt.links.new(g_sc.outputs[0], g_fr.inputs[0])

                ramp = nt.nodes.new("ShaderNodeValToRGB")
                ramp.color_ramp.interpolation = "LINEAR"
                els = ramp.color_ramp.elements
                while len(els) > 1:
                    els.remove(els[-1])
                stops = [
                    (0.00, (0.0, 0.0, 0.0, 1.0)),
                    (0.16, (0.0, 0.0, 0.0, 1.0)),
                    (0.19, (0.68, 0.82, 1.0, 1.0)),
                    (0.37, (0.68, 0.82, 1.0, 1.0)),
                    (0.40, (0.0, 0.0, 0.0, 1.0)),
                    (0.48, (0.0, 0.0, 0.0, 1.0)),
                    (0.50, (0.72, 0.85, 1.0, 1.0)),
                    (0.55, (0.72, 0.85, 1.0, 1.0)),
                    (0.58, (0.0, 0.0, 0.0, 1.0)),
                ]
                els[0].position, els[0].color = stops[0]
                for pos, col in stops[1:]:
                    e = els.new(pos)
                    e.color = col
                nt.links.new(g_fr.outputs[0], ramp.inputs["Fac"])
                band_gain = 0.22 * (1.0 - 0.60 * night_t)
                _add_camera_only_emission(nt, bsdf, ramp.outputs["Color"], band_gain)

            _attach_aov(nt, 0.0, 0.5, 0.0)
            continue

        geom = nt.nodes.new("ShaderNodeNewGeometry")
        geom.label = "CyclesAnime_Geom"
        bc_sock = bsdf.inputs["Base Color"]

        # 5. Track 2 — 1980s Cel-Paint Foreground Subjects (Kei-cars, vending machines, signs, props)
        if kind == "cel":
            albedo_sock = _inject_pigment_curve(nt, bc_sock, sat_boost=1.26, val_scale=0.98, lift_rgb=(0.006, 0.007, 0.012))
            nt.links.new(albedo_sock, bc_sock)

            if nl.startswith("kei_car_") or "car_body" in nl:
                bsdf.inputs["Metallic"].default_value = 0.18
                bsdf.inputs["Roughness"].default_value = 0.14
                if "Coat Weight" in bsdf.inputs:
                    bsdf.inputs["Coat Weight"].default_value = 0.85
                if "Coat Roughness" in bsdf.inputs:
                    bsdf.inputs["Coat Roughness"].default_value = 0.025
            else:
                if not bsdf.inputs["Roughness"].is_linked:
                    bsdf.inputs["Roughness"].default_value = max(0.45, bsdf.inputs["Roughness"].default_value)

            lw = nt.nodes.new("ShaderNodeLayerWeight")
            lw.inputs["Blend"].default_value = 0.28
            back_dot = nt.nodes.new("ShaderNodeVectorMath")
            back_dot.operation = "DOT_PRODUCT"
            nt.links.new(geom.outputs["Normal"], back_dot.inputs[0])
            back_dot.inputs[1].default_value = (-kx, -ky, -kz)

            back_map = nt.nodes.new("ShaderNodeMapRange")
            back_map.inputs["From Min"].default_value = -0.35
            back_map.inputs["From Max"].default_value = 0.65
            back_map.inputs["To Min"].default_value = 0.52
            back_map.inputs["To Max"].default_value = 1.05
            nt.links.new(back_dot.outputs["Value"], back_map.inputs["Value"])

            rim_sig = nt.nodes.new("ShaderNodeMath")
            rim_sig.operation = "MULTIPLY"
            nt.links.new(lw.outputs["Facing"], rim_sig.inputs[0])
            nt.links.new(back_map.outputs["Result"], rim_sig.inputs[1])

            rim_step = nt.nodes.new("ShaderNodeMapRange")
            rim_step.interpolation_type = "SMOOTHSTEP"
            rim_step.clamp = True
            rim_step.inputs["From Min"].default_value = 0.57
            rim_step.inputs["From Max"].default_value = 0.62
            rim_step.inputs["To Min"].default_value = 0.0
            rim_step.inputs["To Max"].default_value = 0.22 * (1.0 - 0.40 * night_t)
            nt.links.new(rim_sig.outputs[0], rim_step.inputs["Value"])

            rim_rgb = (
                0.82 + (1.15 - 0.82) * afterglow,
                0.90 + (0.78 - 0.90) * afterglow,
                1.05 + (0.52 - 1.05) * afterglow,
                1.0,
            )
            rim_col = nt.nodes.new("ShaderNodeRGB")
            rim_col.outputs[0].default_value = rim_rgb
            _add_camera_only_emission(nt, bsdf, rim_col.outputs[0], rim_step.outputs["Result"])

            _attach_aov(nt, 1.0, 0.5, 0.0 if is_flat_decal else 1.0)
            counts["cel"] += 1
            continue

        # 6. Track 1 — Hand-Painted Gouache Background (Ground, Foliage, Architecture)
        is_dark_roof = name.startswith(dark_roof_prefixes)
        is_outer_ground = nl in ("ground", "distant_urban_ground", "plaza_lawn")
        is_lawn = "lawn" in nl or "grass" in nl
        sat_b = 0.92 if nl == "ground" else (0.96 if is_lawn else (1.12 if is_dark_roof else 1.20))
        lift = (0.0, 0.0, 0.0) if (is_dark_roof or is_outer_ground) else (0.004, 0.005, 0.010)
        albedo_sock = _inject_pigment_curve(nt, bc_sock, sat_boost=sat_b, val_scale=0.98, lift_rgb=lift)
        brush_str, _, tooth, jitter_sock = _build_gouache_brush_nodes(nt, geom.outputs["Position"])

        if kind == "ground":
            wash_n = nt.nodes.new("ShaderNodeTexNoise")
            wash_n.inputs["Scale"].default_value = 0.085
            wash_n.inputs["Detail"].default_value = 3.0
            nt.links.new(geom.outputs["Position"], wash_n.inputs["Vector"])

            cool_ramp = nt.nodes.new("ShaderNodeMapRange")
            cool_ramp.interpolation_type = "SMOOTHSTEP"
            cool_ramp.clamp = True
            cool_ramp.inputs["From Min"].default_value = 0.47
            cool_ramp.inputs["From Max"].default_value = 0.70
            cool_ramp.inputs["To Min"].default_value = 0.0
            cool_ramp.inputs["To Max"].default_value = 0.38
            nt.links.new(wash_n.outputs["Fac"], cool_ramp.inputs["Value"])

            cool_tint = nt.nodes.new("ShaderNodeMix")
            cool_tint.data_type = "RGBA"
            cool_tint.blend_type = "MULTIPLY"
            nt.links.new(cool_ramp.outputs["Result"], cool_tint.inputs[0])
            nt.links.new(albedo_sock, cool_tint.inputs[6])
            cool_tint.inputs[7].default_value = (0.74, 0.76, 0.92, 1.0)

            painted = _apply_brush_albedo_modulation(nt, cool_tint.outputs[2], brush_str, tooth, strength=0.065)
            ground_dist_sock = None

            if nl in ("ground", "distant_urban_ground"):
                painted, ground_dist_sock = _apply_outer_horizon_ground_transition(nt, geom.outputs["Position"], painted, night_t)

            if eff_wetness > 0.02 and _is_wet_ground_name(name):
                wet_dark = nt.nodes.new("ShaderNodeMix")
                wet_dark.data_type = "RGBA"
                wet_dark.blend_type = "MULTIPLY"
                wet_dark.inputs[0].default_value = min(0.75, eff_wetness * 0.56)
                nt.links.new(painted, wet_dark.inputs[6])
                wet_dark.inputs[7].default_value = (0.62, 0.66, 0.86, 1.0)
                painted = wet_dark.outputs[2]

                pud_n = nt.nodes.new("ShaderNodeTexNoise")
                pud_n.inputs["Scale"].default_value = 0.13
                pud_n.inputs["Detail"].default_value = 4.0
                nt.links.new(geom.outputs["Position"], pud_n.inputs["Vector"])

                pud_mask = nt.nodes.new("ShaderNodeMapRange")
                pud_mask.interpolation_type = "SMOOTHSTEP"
                pud_mask.clamp = True
                c_pos = max(0.28, min(0.70, 0.70 - eff_wetness * 0.40))
                pud_mask.inputs["From Min"].default_value = c_pos - 0.05
                pud_mask.inputs["From Max"].default_value = c_pos + 0.05
                nt.links.new(pud_n.outputs["Fac"], pud_mask.inputs["Value"])

                r_map = nt.nodes.new("ShaderNodeMapRange")
                r_map.inputs["To Min"].default_value = 0.72
                r_map.inputs["To Max"].default_value = 0.022
                nt.links.new(pud_mask.outputs["Result"], r_map.inputs["Value"])
                nt.links.new(r_map.outputs["Result"], bsdf.inputs["Roughness"])

                if "Coat Weight" in bsdf.inputs:
                    c_map = nt.nodes.new("ShaderNodeMapRange")
                    c_map.inputs["To Min"].default_value = 0.06 * eff_wetness
                    c_map.inputs["To Max"].default_value = 0.82 * eff_wetness
                    nt.links.new(pud_mask.outputs["Result"], c_map.inputs["Value"])
                    nt.links.new(c_map.outputs["Result"], bsdf.inputs["Coat Weight"])
                if "Coat Roughness" in bsdf.inputs:
                    bsdf.inputs["Coat Roughness"].default_value = 0.015
            else:
                if not bsdf.inputs["Roughness"].is_linked:
                    bsdf.inputs["Roughness"].default_value = 0.88

            if snow_cover > 0.01:
                s_mix = nt.nodes.new("ShaderNodeMix")
                s_mix.data_type = "RGBA"
                s_mix.inputs[0].default_value = min(0.85, snow_cover * 0.44)
                nt.links.new(painted, s_mix.inputs[6])
                s_mix.inputs[7].default_value = (0.78, 0.85, 0.94, 1.0)
                painted = s_mix.outputs[2]

            nt.links.new(painted, bc_sock)
            if nl == "ground" and ground_dist_sock is not None:
                _attach_horizon_sky_dissolve(nt, geom.outputs["Position"], ground_dist_sock, atmo, cam_obj=cam_obj)
            ink_g = 0.0 if (is_flat_decal or nl == "ground") else 0.48
            _attach_aov(nt, 0.52, jitter_sock, ink_g)
            counts["gouache_ground"] += 1

        elif kind == "foliage":
            dab_n = nt.nodes.new("ShaderNodeTexNoise")
            dab_n.inputs["Scale"].default_value = 1.65
            dab_n.inputs["Detail"].default_value = 3.0
            dab_n.inputs["Roughness"].default_value = 0.55
            nt.links.new(geom.outputs["Position"], dab_n.inputs["Vector"])

            hi_mask = nt.nodes.new("ShaderNodeMapRange")
            hi_mask.interpolation_type = "SMOOTHSTEP"
            hi_mask.clamp = True
            hi_mask.inputs["From Min"].default_value = 0.52
            hi_mask.inputs["From Max"].default_value = 0.62
            hi_mask.inputs["To Min"].default_value = 0.0
            hi_mask.inputs["To Max"].default_value = 0.48
            nt.links.new(dab_n.outputs["Fac"], hi_mask.inputs["Value"])

            hi_col = nt.nodes.new("ShaderNodeMix")
            hi_col.data_type = "RGBA"
            hi_col.blend_type = "MULTIPLY"
            nt.links.new(hi_mask.outputs["Result"], hi_col.inputs[0])
            nt.links.new(albedo_sock, hi_col.inputs[6])
            hi_col.inputs[7].default_value = (1.20, 1.24, 0.82, 1.0)

            lo_mask = nt.nodes.new("ShaderNodeMapRange")
            lo_mask.interpolation_type = "SMOOTHSTEP"
            lo_mask.clamp = True
            lo_mask.inputs["From Min"].default_value = 0.45
            lo_mask.inputs["From Max"].default_value = 0.35
            lo_mask.inputs["To Min"].default_value = 0.0
            lo_mask.inputs["To Max"].default_value = 0.46
            nt.links.new(dab_n.outputs["Fac"], lo_mask.inputs["Value"])

            lo_col = nt.nodes.new("ShaderNodeMix")
            lo_col.data_type = "RGBA"
            lo_col.blend_type = "MULTIPLY"
            nt.links.new(lo_mask.outputs["Result"], lo_col.inputs[0])
            nt.links.new(hi_col.outputs[2], lo_col.inputs[6])
            lo_col.inputs[7].default_value = (0.55, 0.74, 0.90, 1.0)

            painted = lo_col.outputs[2]
            if nl == "plaza_lawn":
                painted, _ = _apply_outer_horizon_ground_transition(nt, geom.outputs["Position"], painted, night_t)
            if snow_cover > 0.01:
                s_mix = nt.nodes.new("ShaderNodeMix")
                s_mix.data_type = "RGBA"
                s_mix.inputs[0].default_value = min(0.85, snow_cover * 0.62)
                nt.links.new(painted, s_mix.inputs[6])
                s_mix.inputs[7].default_value = (0.80, 0.87, 0.95, 1.0)
                painted = s_mix.outputs[2]

            nt.links.new(painted, bc_sock)
            if not bsdf.inputs["Roughness"].is_linked:
                bsdf.inputs["Roughness"].default_value = 0.88
            _attach_aov(nt, 0.52, jitter_sock, 0.0 if nl == "plaza_lawn" else 0.32)
            counts["gouache_foliage"] += 1

        else:
            sep_n = nt.nodes.new("ShaderNodeSeparateXYZ")
            nt.links.new(geom.outputs["Normal"], sep_n.inputs["Vector"])
            abs_nz = nt.nodes.new("ShaderNodeMath")
            abs_nz.operation = "ABSOLUTE"
            nt.links.new(sep_n.outputs["Z"], abs_nz.inputs[0])
            is_vert = nt.nodes.new("ShaderNodeMapRange")
            is_vert.interpolation_type = "SMOOTHSTEP"
            is_vert.clamp = True
            is_vert.inputs["From Min"].default_value = 0.62
            is_vert.inputs["From Max"].default_value = 0.42
            nt.links.new(abs_nz.outputs[0], is_vert.inputs["Value"])

            drip_map = nt.nodes.new("ShaderNodeMapping")
            drip_map.inputs["Scale"].default_value = (1.45, 1.45, 0.24)
            nt.links.new(geom.outputs["Position"], drip_map.inputs["Vector"])

            drip_n = nt.nodes.new("ShaderNodeTexNoise")
            drip_n.inputs["Scale"].default_value = 1.0
            drip_n.inputs["Detail"].default_value = 2.5
            nt.links.new(drip_map.outputs["Vector"], drip_n.inputs["Vector"])

            drip_m = nt.nodes.new("ShaderNodeMapRange")
            drip_m.interpolation_type = "SMOOTHSTEP"
            drip_m.clamp = True
            drip_m.inputs["From Min"].default_value = 0.54
            drip_m.inputs["From Max"].default_value = 0.76
            drip_m.inputs["To Min"].default_value = 0.0
            drip_m.inputs["To Max"].default_value = 0.28
            nt.links.new(drip_n.outputs["Fac"], drip_m.inputs["Value"])

            drip_fac = nt.nodes.new("ShaderNodeMath")
            drip_fac.operation = "MULTIPLY"
            nt.links.new(drip_m.outputs["Result"], drip_fac.inputs[0])
            nt.links.new(is_vert.outputs["Result"], drip_fac.inputs[1])

            stained = nt.nodes.new("ShaderNodeMix")
            stained.data_type = "RGBA"
            stained.blend_type = "MULTIPLY"
            nt.links.new(drip_fac.outputs[0], stained.inputs[0])
            nt.links.new(albedo_sock, stained.inputs[6])
            stained.inputs[7].default_value = (0.78, 0.78, 0.92, 1.0)

            painted = _apply_brush_albedo_modulation(nt, stained.outputs[2], brush_str, tooth, strength=0.08)
            if snow_cover > 0.01 and name.startswith(snow_roof_prefixes):
                s_mix = nt.nodes.new("ShaderNodeMix")
                s_mix.data_type = "RGBA"
                s_mix.inputs[0].default_value = min(0.85, snow_cover * 0.62)
                nt.links.new(painted, s_mix.inputs[6])
                s_mix.inputs[7].default_value = (0.80, 0.87, 0.95, 1.0)
                painted = s_mix.outputs[2]

            nt.links.new(painted, bc_sock)
            if not bsdf.inputs["Roughness"].is_linked and bsdf.inputs["Metallic"].default_value < 0.35:
                bsdf.inputs["Roughness"].default_value = max(0.80, bsdf.inputs["Roughness"].default_value)
            _attach_aov(nt, 0.52, jitter_sock, 0.0 if is_flat_decal else 0.58)
            counts["gouache_arch"] += 1

    print(f"[cycles_anime] dual-track materials tagged & painted: {counts}")


# ---------------------------------------------------------------------------
# Layer 2: Exact Vectorized `street-nsgo/sky_atmosphere.go` 3D HDR Sky Dome
# ---------------------------------------------------------------------------

def _np_smoothstep(e0, e1, x):
    t = np.clip((x - e0) / np.maximum(e1 - e0, 1e-6), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def _np_mix(a, b, t):
    return a + (b - a) * t


def _sky_val_hash2(px, py):
    p3x = np.mod(px * 0.1031, 1.0)
    p3y = np.mod(py * 0.1030, 1.0)
    p3z = np.mod(px * 0.0973, 1.0)
    d = p3x * (p3y + 33.33) + p3y * (p3z + 33.33) + p3z * (p3x + 33.33)
    p3x = p3x + d
    p3y = p3y + d
    p3z = p3z + d
    return np.mod((p3x + p3y) * p3z, 1.0)


def _sky_vnoise2(px, py):
    ix = np.floor(px)
    iy = np.floor(py)
    fx = px - ix
    fy = py - iy
    ux = fx * fx * (3.0 - 2.0 * fx)
    uy = fy * fy * (3.0 - 2.0 * fy)
    a = _sky_val_hash2(ix, iy)
    b = _sky_val_hash2(ix + 1.0, iy)
    c = _sky_val_hash2(ix, iy + 1.0)
    d = _sky_val_hash2(ix + 1.0, iy + 1.0)
    return _np_mix(_np_mix(a, b, ux), _np_mix(c, d, ux), uy)


def _sky_val_hash3(px, py, pz):
    p3x = np.mod(px * 0.1031, 1.0)
    p3y = np.mod(py * 0.1030, 1.0)
    p3z = np.mod(pz * 0.0973, 1.0)
    d = p3x * (p3y + 33.33) + p3y * (p3x + 33.33) + p3z * (p3z + 33.33)
    p3x = p3x + d
    p3y = p3y + d
    p3z = p3z + d
    return np.mod((p3x + p3y) * p3z, 1.0)


def _sky_hash43(px, py, pz):
    p4x = np.mod(px * 0.1031, 1.0)
    p4y = np.mod(py * 0.1030, 1.0)
    p4z = np.mod(pz * 0.0973, 1.0)
    p4w = np.mod((px + py) * 0.1099, 1.0)
    d = p4x * (p4w + 33.33) + p4y * (p4z + 33.33) + p4z * (p4x + 33.33) + p4w * (p4y + 33.33)
    p4x = p4x + d
    p4y = p4y + d
    p4z = p4z + d
    p4w = p4w + d
    return (
        np.mod((p4x + p4y) * p4z, 1.0),
        np.mod((p4x + p4z) * p4y, 1.0),
        np.mod((p4y + p4z) * p4w, 1.0),
        np.mod((p4z + p4w) * p4x, 1.0),
    )


def _sky_noise3(px, py, pz):
    ix = np.floor(px)
    iy = np.floor(py)
    iz = np.floor(pz)
    fx = px - ix
    fy = py - iy
    fz = pz - iz
    ux = fx * fx * (3.0 - 2.0 * fx)
    uy = fy * fy * (3.0 - 2.0 * fy)
    uz = fz * fz * (3.0 - 2.0 * fz)
    n000 = _sky_val_hash3(ix, iy, iz)
    n100 = _sky_val_hash3(ix + 1.0, iy, iz)
    n010 = _sky_val_hash3(ix, iy + 1.0, iz)
    n110 = _sky_val_hash3(ix + 1.0, iy + 1.0, iz)
    n001 = _sky_val_hash3(ix, iy, iz + 1.0)
    n101 = _sky_val_hash3(ix + 1.0, iy, iz + 1.0)
    n011 = _sky_val_hash3(ix, iy + 1.0, iz + 1.0)
    n111 = _sky_val_hash3(ix + 1.0, iy + 1.0, iz + 1.0)
    nx00 = _np_mix(n000, n100, ux)
    nx10 = _np_mix(n010, n110, ux)
    nx01 = _np_mix(n001, n101, ux)
    nx11 = _np_mix(n011, n111, ux)
    return _np_mix(_np_mix(nx00, nx10, uy), _np_mix(nx01, nx11, uy), uz)


def _sky_puffs2(px, py):
    vx = np.floor(px + 0.5)
    vy = np.floor(py + 0.5)
    sum4 = np.zeros_like(px, dtype=np.float32)
    for dy in (-1.0, 0.0):
        for dx in (-1.0, 0.0):
            cx = vx + dx
            cy = vy + dy
            hx, hy, hz, hw = _sky_hash43(cx, cy, cx * 0.37 - cy * 0.71)
            cent_x = cx + 0.22 + hx * 0.56
            cent_y = cy + 0.22 + hy * 0.56
            r = 0.50 + 0.22 * hz
            ddx = px - cent_x
            ddy = py - cent_y
            d2 = ddx * ddx + ddy * ddy
            r2 = r * r
            q = np.maximum(0.0, 1.0 - d2 / r2)
            amp = 0.70 + 0.30 * hw
            dome = np.sqrt(q + 0.01) * _np_smoothstep(0.0, 0.22, q) * amp
            dome = np.where(d2 < r2, dome, 0.0)
            dm2 = dome * dome
            sum4 = sum4 + dm2 * dm2
    return np.minimum(np.sqrt(np.sqrt(sum4)), 1.04)


def _sky_puffs3(px, py, pz):
    vx = np.floor(px + 0.5)
    vy = np.floor(py + 0.5)
    vz = np.floor(pz + 0.5)
    sum4 = np.zeros_like(px, dtype=np.float32)
    for dz in (-1.0, 0.0):
        for dy in (-1.0, 0.0):
            for dx in (-1.0, 0.0):
                cx = vx + dx
                cy = vy + dy
                cz = vz + dz
                hx, hy, hz, hw = _sky_hash43(cx, cy, cz)
                cent_x = cx + 0.22 + hx * 0.56
                cent_y = cy + 0.22 + hy * 0.56
                cent_z = cz + 0.22 + hz * 0.56
                r = 0.50 + 0.22 * hw
                ddx = px - cent_x
                ddy = py - cent_y
                ddz = pz - cent_z
                d2 = ddx * ddx + ddy * ddy + ddz * ddz
                r2 = r * r
                q = np.maximum(0.0, 1.0 - d2 / r2)
                amp = 0.72 + 0.28 * np.mod(hw * 13.7, 1.0)
                dome = np.sqrt(q + 0.01) * _np_smoothstep(0.0, 0.22, q) * amp
                dome = np.where(d2 < r2, dome, 0.0)
                dm2 = dome * dome
                sum4 = sum4 + dm2 * dm2
    return np.minimum(np.sqrt(np.sqrt(sum4)), 1.04)


def _sky_rot3(px, py, pz):
    return (
        0.80 * px - 0.48 * py + 0.36 * pz,
        0.48 * px + 0.86 * py + 0.17 * pz,
        -0.36 * px + 0.14 * py + 0.92 * pz,
    )


def _sky_dome_macro(qx, qy, qz):
    q1x, q1y, q1z = _sky_rot3(qx, qy, qz)
    q2x, q2y, q2z = _sky_rot3(q1x, q1y, q1z)
    q3x, q3y, q3z = _sky_rot3(q2x, q2y, q2z)
    wx = _sky_noise3(q1x * 0.82 + 1.7, q1y * 0.82 + 3.9, q1z * 0.82 - 2.3) - 0.5
    wy = _sky_noise3(q2x * 0.82 - 4.1, q2y * 0.82 + 1.2, q2z * 0.82 + 5.4) - 0.5
    wz = _sky_noise3(q3x * 0.82 + 2.8, q3y * 0.82 - 5.1, q3z * 0.82 + 1.9) - 0.5
    qw1x, qw1y, qw1z = q1x + wx * 0.46, q1y + wy * 0.46, q1z + wz * 0.46
    qw2x, qw2y, qw2z = _sky_rot3(qw1x, qw1y, qw1z)
    qw3x, qw3y, qw3z = _sky_rot3(qw2x, qw2y, qw2z)
    return (
        _sky_noise3(qw1x, qw1y, qw1z) * 0.52
        + _sky_noise3(qw2x * 1.63 + 4.3, qw2y * 1.63 - 2.7, qw2z * 1.63 + 6.1) * 0.31
        + _sky_noise3(qw3x * 2.67 - 3.5, qw3y * 2.67 + 5.8, qw3z * 2.67 - 1.9) * 0.17
    )


def _eval_cumulus_ring_np(rdx, rdy, rdz, up, sun_norm, sun_xz, base_up, max_height, freq, cover_thresh, wind_ang, seed):
    n = rdx.shape[0]
    out_illum = np.zeros(n, dtype=np.float32)
    out_rim = np.zeros(n, dtype=np.float32)
    out_hrel = np.zeros(n, dtype=np.float32)
    out_alpha = np.zeros(n, dtype=np.float32)

    h_len = np.hypot(rdx, rdz)
    m0 = (h_len >= 0.22) & (up >= base_up - 0.025) & (up <= base_up + max_height * 1.45)
    if not np.any(m0):
        return out_illum, out_rim, out_hrel, out_alpha

    idx0 = np.flatnonzero(m0)
    rx, ry, rz = rdx[idx0], rdy[idx0], rdz[idx0]
    up0 = up[idx0]
    hl0 = h_len[idx0]

    cs = float(math.cos(wind_ang))
    sn = float(math.sin(wind_ang))
    rd_wx = rx * cs - rz * sn
    rd_wy = ry
    rd_wz = rx * sn + rz * cs

    dir_hx = rd_wx / hl0
    dir_hz = rd_wz / hl0
    sh_x = dir_hx - 0.06 * np.maximum(up0 - base_up, 0.0)
    sh_z = dir_hz - 0.03 * np.maximum(up0 - base_up, 0.0)
    sh_l = np.maximum(np.hypot(sh_x, sh_z), 1e-6)
    sh_x = sh_x / sh_l
    sh_z = sh_z / sh_l

    c_px = sh_x * (freq * 0.46) + seed[0]
    c_py = sh_z * (freq * 0.46) + seed[1]
    cwx = _sky_vnoise2(c_px * 0.58 + 2.1, c_py * 0.58 + 5.7) - 0.5
    cwy = _sky_vnoise2(c_px * 0.58 - 4.3, c_py * 0.58 + 1.9) - 0.5

    macro_n = _sky_vnoise2(c_px * 0.52 + cwx * 0.55, c_py * 0.52 + cwy * 0.55) * 0.58 + _sky_puffs2(
        c_px * 0.92 + cwx * 0.35, c_py * 0.92 + cwy * 0.35
    ) * 0.42
    raw_mound = (macro_n - cover_thresh) / max(0.90 - cover_thresh, 0.16)
    tower_boost = _np_smoothstep(0.48, 0.84, _sky_vnoise2(c_px * 0.66 + 8.2, c_py * 0.66 - 3.4))
    mound_curve = np.where(raw_mound > 0.0, np.power(np.maximum(raw_mound, 0.0), 0.76), raw_mound * 1.18)
    env_h = mound_curve * max_height * (0.48 + 0.64 * tower_boost)

    m1 = (raw_mound >= -0.22) & (up0 <= base_up + env_h + max_height * 0.22)
    if not np.any(m1):
        return out_illum, out_rim, out_hrel, out_alpha

    idx1 = idx0[m1]
    rd_wx, rd_wy, rd_wz = rd_wx[m1], rd_wy[m1], rd_wz[m1]
    up1 = up0[m1]
    env_h1 = env_h[m1]
    sh_x1, sh_z1 = sh_x[m1], sh_z[m1]
    cwx1, cwy1 = cwx[m1], cwy[m1]
    macro_n1 = macro_n[m1]

    p3x = rd_wx * freq + seed[0]
    p3y = rd_wy * freq + seed[1]
    p3z = rd_wz * freq + seed[2]

    b1 = _sky_puffs3(p3x * 1.05, p3y * 1.05, p3z * 1.05)
    r1x, r1y, r1z = _sky_rot3(p3x, p3y, p3z)
    b2 = _sky_puffs3(r1x * 2.30 + 7.1, r1y * 2.30 - 3.4, r1z * 2.30 + 5.9)
    r2x, r2y, r2z = _sky_rot3(r1x, r1y, r1z)
    b3 = _sky_puffs3(r2x * 5.10 - 4.3, r2y * 5.10 + 8.7, r2z * 5.10 + 2.6)
    b4 = np.abs(_sky_noise3(p3x * 11.2 + 3.1, p3y * 11.2 - 6.7, p3z * 11.2 + 4.9) * 2.0 - 1.0)

    cauli = (b1 - 0.55) * 0.44 + (b2 - 0.55) * 0.25 + (b3 - 0.55) * 0.13 + (b4 - 0.42) * 0.055
    top_up = base_up + env_h1 + cauli * (max_height * 0.46)
    bot_wav = (_sky_noise3(p3x * 1.5 + 1.9, p3y * 1.5, p3z * 1.5 - 3.7) - 0.5) * (max_height * 0.05)
    bot_up = base_up + bot_wav - (b1 - 0.55) * (max_height * 0.035)
    thick = top_up - bot_up

    d_top = top_up - up1
    d_bot = up1 - bot_up
    alpha = _np_smoothstep(0.0, 0.0028, d_top) * _np_smoothstep(0.0, 0.0058, d_bot) * _np_smoothstep(0.0, 0.008, thick)
    m2 = (thick > 0.001) & (alpha > 0.002)
    if not np.any(m2):
        return out_illum, out_rim, out_hrel, out_alpha

    idx2 = idx1[m2]
    p3x, p3y, p3z = p3x[m2], p3y[m2], p3z[m2]
    b1, b2 = b1[m2], b2[m2]
    up2, bot_up2, thick2, d_top2, alpha2 = up1[m2], bot_up[m2], thick[m2], d_top[m2], alpha[m2]
    sh_x2, sh_z2, cwx2, cwy2, macro_n2 = sh_x1[m2], sh_z1[m2], cwx1[m2], cwy1[m2], macro_n1[m2]

    h_rel = np.clip((up2 - bot_up2) / np.maximum(thick2, 0.018), 0.0, 1.0)
    swx = sun_norm[0] * cs - sun_norm[2] * sn
    swy = max(float(sun_norm[1]), 0.20)
    swz = sun_norm[0] * sn + sun_norm[2] * cs
    sw_l = math.sqrt(swx * swx + swy * swy + swz * swz) or 1.0
    swx, swy, swz = swx / sw_l, swy / sw_l, swz / sw_l

    psx, psy, psz = p3x + swx * 0.32, p3y + swy * 0.32, p3z + swz * 0.32
    b1_s = _sky_puffs3(psx * 1.05, psy * 1.05, psz * 1.05)
    rs1x, rs1y, rs1z = _sky_rot3(psx, psy, psz)
    b2_s = _sky_puffs3(rs1x * 2.30 + 7.1, rs1y * 2.30 - 3.4, rs1z * 2.30 + 5.9)
    lobe_h = b1 * 0.76 + b2 * 0.24
    lobe_s = b1_s * 0.76 + b2_s * 0.24
    dome_lit = np.clip(0.54 + (lobe_h - lobe_s) * 1.65, 0.0, 1.0)

    sh_rx = sun_xz[0] * cs - sun_xz[1] * sn
    sh_rz = sun_xz[0] * sn + sun_xz[1] * cs
    step_k = 0.24 / max(freq * 0.46, 1.0)
    cps_x = (sh_x2 + sh_rx * step_k) * (freq * 0.46) + seed[0]
    cps_y = (sh_z2 + sh_rz * step_k) * (freq * 0.46) + seed[1]
    macro_s = _sky_vnoise2(cps_x * 0.52 + cwx2 * 0.55, cps_y * 0.52 + cwy2 * 0.55) * 0.58 + _sky_puffs2(
        cps_x * 0.92 + cwx2 * 0.35, cps_y * 0.92 + cwy2 * 0.35
    ) * 0.42
    bank_lit = np.clip(0.52 + (macro_n2 - macro_s) * 1.85, 0.0, 1.0)

    height_lit = _np_smoothstep(0.05, 0.56, h_rel)
    illum = height_lit * 0.46 + dome_lit * 0.34 + bank_lit * 0.20
    rim_glow = (1.0 - _np_smoothstep(0.001, 0.014, d_top2)) * _np_smoothstep(0.20, 0.60, h_rel) * (0.35 + 0.65 * dome_lit)

    out_illum[idx2] = illum
    out_rim[idx2] = rim_glow
    out_hrel[idx2] = h_rel
    out_alpha[idx2] = alpha2
    return out_illum, out_rim, out_hrel, out_alpha


def _eval_dome_cumulus_np(rdx, rdy, rdz, up, sun_xz, min_up, macro_freq, puff_freq, cover_thresh, wind_ang, seed):
    n = rdx.shape[0]
    out_illum = np.zeros(n, dtype=np.float32)
    out_rim = np.zeros(n, dtype=np.float32)
    out_crown = np.zeros(n, dtype=np.float32)
    out_alpha = np.zeros(n, dtype=np.float32)

    m0 = up > min_up
    if not np.any(m0):
        return out_illum, out_rim, out_crown, out_alpha

    idx0 = np.flatnonzero(m0)
    rx, ry, rz = rdx[idx0], rdy[idx0], rdz[idx0]
    up0 = up[idx0]

    cs = float(math.cos(wind_ang))
    sn = float(math.sin(wind_ang))
    rd_wx = rx * cs - rz * sn
    rd_wy = ry
    rd_wz = rx * sn + rz * cs

    qsx, qsy, qsz = macro_freq * 0.74, macro_freq * 2.25, macro_freq * 1.38
    qx, qy, qz = rd_wx * qsx + seed[0], rd_wy * qsy + seed[1], rd_wz * qsz + seed[2]
    macro_n = _sky_dome_macro(qx, qy, qz)

    elev_erode = (1.0 - _np_smoothstep(min_up, min_up + 0.16, up0)) * 0.42
    eff_thresh = cover_thresh + elev_erode
    raw_mound = (macro_n - eff_thresh) / max(0.88 - cover_thresh, 0.16)

    m1 = raw_mound >= -0.098
    if not np.any(m1):
        return out_illum, out_rim, out_crown, out_alpha

    idx1 = idx0[m1]
    rd_wx, rd_wy, rd_wz = rd_wx[m1], rd_wy[m1], rd_wz[m1]
    up1 = up0[m1]
    macro_n1 = macro_n[m1]
    raw_mound1 = raw_mound[m1]

    ab_x, ab_y, ab_z = rd_wx, rd_wy + 0.08, rd_wz
    ab_l = np.maximum(np.sqrt(ab_x * ab_x + ab_y * ab_y + ab_z * ab_z), 1e-6)
    macro_ab = _sky_dome_macro((ab_x / ab_l) * qsx + seed[0], (ab_y / ab_l) * qsy + seed[1], (ab_z / ab_l) * qsz + seed[2])
    side_crown = np.clip(0.50 + (macro_n1 - macro_ab) * 4.2, 0.0, 1.0)
    crown_factor = _np_mix(0.36 + 0.64 * side_crown, 1.0, _np_smoothstep(0.50, 0.84, up1))

    p3x = rd_wx * puff_freq + seed[0] * 1.7
    p3y = rd_wy * puff_freq + seed[1] * 1.7
    p3z = rd_wz * puff_freq + seed[2] * 1.7
    b1 = _sky_puffs3(p3x * 1.05, p3y * 1.05, p3z * 1.05)
    r1x, r1y, r1z = _sky_rot3(p3x, p3y, p3z)
    b2 = _sky_puffs3(r1x * 2.30 + 7.1, r1y * 2.30 - 3.4, r1z * 2.30 + 5.9)
    r2x, r2y, r2z = _sky_rot3(r1x, r1y, r1z)
    b3 = _sky_puffs3(r2x * 5.00 - 4.3, r2y * 5.00 + 8.7, r2z * 5.00 + 2.6)
    b4 = np.abs(_sky_noise3(p3x * 10.8 + 3.1, p3y * 10.8 - 6.7, p3z * 10.8 + 4.9) * 2.0 - 1.0)

    cauli = ((b1 - 0.55) * 0.46 + (b2 - 0.55) * 0.22 + (b3 - 0.55) * 0.09 + (b4 - 0.42) * 0.035) * 0.31 * crown_factor
    mound_core = np.where(raw_mound1 > 0.0, np.power(np.maximum(raw_mound1, 0.0), 0.70) * 0.40, raw_mound1 * 1.32)
    field = mound_core + cauli
    alpha = _np_smoothstep(0.0, 0.0085, field)

    m2 = alpha > 0.002
    if not np.any(m2):
        return out_illum, out_rim, out_crown, out_alpha

    idx2 = idx1[m2]
    rd_wx, rd_wy, rd_wz = rd_wx[m2], rd_wy[m2], rd_wz[m2]
    up2, macro_n2, side_crown2 = up1[m2], macro_n1[m2], side_crown[m2]
    p3x, p3y, p3z, b1, b2 = p3x[m2], p3y[m2], p3z[m2], b1[m2], b2[m2]
    field2, alpha2 = field[m2], alpha[m2]

    sw_x = sun_xz[0] * cs - sun_xz[1] * sn
    sw_z = sun_xz[0] * sn + sun_xz[1] * cs
    up_bias = 0.85 * (1.0 - up2 * 0.82)
    ld_l = np.maximum(np.sqrt(sw_x * sw_x + up_bias * up_bias + sw_z * sw_z), 1e-6)
    ld_x, ld_y, ld_z = sw_x / ld_l, up_bias / ld_l, sw_z / ld_l

    rl_x, rl_y, rl_z = rd_wx + ld_x * 0.14, rd_wy + ld_y * 0.14, rd_wz + ld_z * 0.14
    rl_l = np.maximum(np.sqrt(rl_x * rl_x + rl_y * rl_y + rl_z * rl_z), 1e-6)
    macro_sun = _sky_dome_macro((rl_x / rl_l) * qsx + seed[0], (rl_y / rl_l) * qsy + seed[1], (rl_z / rl_l) * qsz + seed[2])
    bank_lit = np.clip(0.53 + (macro_n2 - macro_sun) * 4.20, 0.0, 1.0)

    psx, psy, psz = p3x + ld_x * 0.36, p3y + ld_y * 0.36, p3z + ld_z * 0.36
    b1_s = _sky_puffs3(psx * 1.05, psy * 1.05, psz * 1.05)
    rs1x, rs1y, rs1z = _sky_rot3(psx, psy, psz)
    b2_s = _sky_puffs3(rs1x * 2.30 + 7.1, rs1y * 2.30 - 3.4, rs1z * 2.30 + 5.9)
    lobe_h = b1 * 0.78 + b2 * 0.22
    lobe_s = b1_s * 0.78 + b2_s * 0.22
    dome_lit = np.clip(0.53 + (lobe_h - lobe_s) * 1.65, 0.0, 1.0)

    crown_lit = _np_mix(side_crown2, bank_lit, _np_smoothstep(0.45, 0.82, up2))
    illum = bank_lit * 0.54 + crown_lit * 0.24 + dome_lit * 0.22
    rim_glow = (1.0 - _np_smoothstep(0.002, 0.030, field2)) * _np_smoothstep(0.42, 0.76, bank_lit) * (0.35 + 0.65 * dome_lit)

    out_illum[idx2] = illum
    out_rim[idx2] = rim_glow
    out_crown[idx2] = side_crown2
    out_alpha[idx2] = alpha2
    return out_illum, out_rim, out_crown, out_alpha


def _bake_nsgo_anime_sky_image(atmo, width=2560, height=1280):
    """Evaluate the exact `street-nsgo/sky_atmosphere.go` 3D procedural anime sky dome
    into a packed float32 Linear Rec.709 Equirectangular `bpy.types.Image`."""
    u = (np.arange(width, dtype=np.float32) + 0.5) / width
    v = (np.arange(height, dtype=np.float32) + 0.5) / height
    phi = (0.5 - u[None, :]) * (2.0 * math.pi)
    theta = (v[:, None] - 0.5) * math.pi
    cos_t = np.cos(theta)

    # Blender Z-up world direction -> glTF Y-up direction `rd = (xb, zb, -yb)`
    xb = cos_t * np.cos(phi)
    yb = cos_t * np.sin(phi)
    zb = np.broadcast_to(np.sin(theta), (height, width))
    rdx = xb.ravel()
    rdy = zb.ravel()
    rdz = (-yb).ravel()

    n_px = rdx.shape[0]
    up = np.clip(rdy, 0.0, 1.0)
    h_curve = np.power(up, 0.44)

    hor = np.array(atmo["horizon"], dtype=np.float32)
    mid = np.array(atmo["mid_sky"], dtype=np.float32)
    zen = np.array(atmo["zenith"], dtype=np.float32)
    glow_c = np.array(atmo["glow_color"], dtype=np.float32)
    rose_c = np.array(atmo["rose_color"], dtype=np.float32)
    fire_c = np.array(atmo["fire_cloud_color"], dtype=np.float32)
    fire_g = np.array(atmo["fire_cloud_gold"], dtype=np.float32)
    sun_c = np.array(atmo["sun_color"], dtype=np.float32)

    night_t = float(atmo["night_factor"])
    afterglow = float(atmo["afterglow_strength"])
    fire_str = float(atmo["fire_cloud_strength"])
    cloud_cover = float(atmo["cloud_cover"])
    cloud_dark = float(atmo["cloud_darkness"])

    t_low = _np_smoothstep(0.0, 0.35, h_curve)[:, None]
    t_zen = _np_smoothstep(0.28, 0.94, h_curve)[:, None]
    col = _np_mix(_np_mix(hor[None, :], mid[None, :], t_low), zen[None, :], t_zen)

    sun_norm = np.array(atmo["sky_sun_dir_gltf"], dtype=np.float32)
    sun_norm = sun_norm / max(float(np.linalg.norm(sun_norm)), 1e-6)
    sun_dot = np.maximum(rdx * sun_norm[0] + rdy * sun_norm[1] + rdz * sun_norm[2], 0.0)

    dir_len = np.hypot(rdx, rdz)
    dir_xz_x = np.where(dir_len > 1e-4, rdx / np.maximum(dir_len, 1e-6), 0.0)
    dir_xz_z = np.where(dir_len > 1e-4, rdz / np.maximum(dir_len, 1e-6), -1.0)
    sun_len = float(math.hypot(float(sun_norm[0]), float(sun_norm[2])))
    sun_xz = (
        (float(sun_norm[0]) / sun_len, float(sun_norm[2]) / sun_len)
        if sun_len > 1e-4
        else (-0.8, -0.6)
    )
    azim_raw = np.maximum(dir_xz_x * sun_xz[0] + dir_xz_z * sun_xz[1], 0.0)
    azim_glow = np.power(azim_raw, 1.35)

    # 80s OVA vibrant cobalt-cerulean sky wash & subtle gouache brush grain
    sky_mask = rdy >= 0.0
    day_sky_w = max(0.0, min(1.0, 1.0 - night_t - afterglow * 0.72)) * (1.0 - cloud_dark * 0.75) * 0.82
    if day_sky_w > 0.001:
        ova_hor = np.array([0.340, 0.680, 0.980], dtype=np.float32)
        ova_mid = np.array([0.075, 0.360, 0.880], dtype=np.float32)
        ova_zen = np.array([0.026, 0.155, 0.640], dtype=np.float32)
        ova_day = _np_mix(
            _np_mix(ova_hor[None, :], ova_mid[None, :], _np_smoothstep(0.0, 0.32, h_curve)[:, None]),
            ova_zen[None, :],
            _np_smoothstep(0.24, 0.90, h_curve)[:, None],
        )
        col = np.where(sky_mask[:, None], _np_mix(col, ova_day, day_sky_w), col)

    dusk_v = _np_mix(
        np.array([[0.18, 0.10, 0.42]], dtype=np.float32),
        np.array([[0.03, 0.06, 0.20]], dtype=np.float32),
        _np_smoothstep(0.15, 0.85, h_curve)[:, None],
    )
    col = np.where(sky_mask[:, None], col + dusk_v * (afterglow * 0.34 + night_t * 0.22), col)

    up_idx = np.flatnonzero(sky_mask)
    grain = np.zeros(n_px, dtype=np.float32)
    grain[up_idx] = _sky_noise3(rdx[up_idx] * 20.0 + up[up_idx] * 6.0, up[up_idx] * 18.0, rdz[up_idx] * 20.0 - up[up_idx] * 6.0) - 0.5
    col = col * (1.0 + grain[:, None] * 0.026)

    # Three-stage western sunset afterglow (晚霞)
    if afterglow > 0.002:
        rose_belt = np.exp(up * -4.2) * (azim_raw * 0.55 + 0.45)
        col = _np_mix(col, rose_c[None, :], np.clip(rose_belt * afterglow * 0.62, 0.0, 0.65)[:, None])
        hor_belt = np.exp(up * -9.5) * (azim_glow * 0.68 + 0.32)
        col = _np_mix(col, glow_c[None, :], np.clip(hor_belt * afterglow, 0.0, 0.92)[:, None])
        gold_core = np.exp(up * -15.0) * np.power(azim_raw, 2.2)
        col = _np_mix(col, fire_g[None, :], np.clip(gold_core * afterglow * 0.75, 0.0, 0.72)[:, None])

    # Seamless lower hemisphere below horizon (smoothly deepens from exact `up = 0` horizon glow
    # into calm twilight coastal/sea mist over `rdy = 0..-0.075` so distant ground dissolves with zero band)
    below = rdy < 0.0
    if np.any(below):
        t_near = _np_smoothstep(0.0, 0.075, -rdy[below])[:, None]
        t_deep = _np_smoothstep(0.04, 0.35, -rdy[below])[:, None]
        near_mist = _np_mix(col[below] * 0.68, (hor * 0.52 + mid * 0.34)[None, :], 0.48)
        col[below] = _np_mix(_np_mix(col[below], near_mist, t_near), (mid * 0.46)[None, :], t_deep)

    bg_sky = col.copy()

    # Solar disc & twilight sunset halo (matching `streets/web/atmosphere.js` 1:1)
    sun_elev = max(0.0, min(1.0, float(sun_norm[1]) * 4.5 + 0.38))
    sun_disc_gate = float(atmo["sun_up_factor"])
    sun_clear = 1.0 - float(_np_smoothstep(0.72, 0.98, cloud_cover))
    if sun_elev > 0.005:
        sun_term = (
            np.power(sun_dot, 1600.0) * (14.0 * sun_clear * sun_disc_gate)
            + np.power(sun_dot, 14.0) * 0.42
            + np.power(sun_dot, 3.8) * 0.12
        ) * sun_elev
        col = col + sun_c[None, :] * sun_term[:, None]

    # Crisp night stars
    star_int = float(atmo["star_intensity"])
    if star_int > 0.01:
        st_m = up > 0.03
        st_idx = np.flatnonzero(st_m)
        scx = np.floor(rdx[st_idx] * 260.0)
        scy = np.floor(rdy[st_idx] * 260.0)
        scz = np.floor(rdz[st_idx] * 260.0)
        s_seed = np.mod(np.sin(scx * 127.1 + scy * 311.7 + scz * 74.7) * 43758.5453, 1.0)
        keep = s_seed > 0.9885
        if np.any(keep):
            k_idx = st_idx[keep]
            ks = s_seed[keep]
            twinkle = 0.65 + np.sin(ks * 80.0) * 0.35
            s_mask = _np_smoothstep(0.03, 0.32, up[k_idx]) * (1.0 - float(_np_smoothstep(0.25, 0.78, cloud_cover)))
            s_bright = ((ks - 0.9885) / 0.0115) * twinkle * s_mask * star_int * 1.85
            col[k_idx] += np.array([[0.90, 0.94, 1.0]], dtype=np.float32) * s_bright[:, None]

    # Lunar disc & halo
    moon_vis = float(atmo["moon_visibility"])
    moon_norm = np.array(atmo["moon_dir_gltf"], dtype=np.float32)
    moon_norm = moon_norm / max(float(np.linalg.norm(moon_norm)), 1e-6)
    if moon_vis > 0.01:
        m_dist = np.sqrt((rdx - moon_norm[0]) ** 2 + (rdy - moon_norm[1]) ** 2 + (rdz - moon_norm[2]) ** 2)
        m_clear = 1.0 - float(_np_smoothstep(0.55, 0.96, cloud_cover))
        m_disc = 1.0 - _np_smoothstep(0.0040, 0.0052, m_dist)
        m_halo = np.exp(m_dist * -18.0) * 0.075 + np.exp(m_dist * -4.5) * 0.018
        m_add = ((m_disc * 1.05 + m_halo) * (m_clear * moon_vis)) * (up > 0.0)
        col = col + np.array([[0.88, 0.92, 0.98]], dtype=np.float32) * m_add[:, None]

    # Unified Horizon-to-Zenith 3D Studio Ghibli / 80s OVA 4-Tone Cumulus & Cirrus
    cloud_cov = np.zeros(n_px, dtype=np.float32)
    if cloud_cover > 0.02:
        moon_dot = np.maximum(rdx * moon_norm[0] + rdy * moon_norm[1] + rdz * moon_norm[2], 0.0)
        lunar_rim = np.power(moon_dot, 5.0) * moon_vis

        g_rim_day = _np_mix(np.array([1.14, 1.11, 1.05], dtype=np.float32), fire_g * 1.34 + np.array([0.22, 0.10, 0.03], dtype=np.float32), fire_str)
        g_lit_day = _np_mix(np.array([0.97, 0.98, 1.01], dtype=np.float32), _np_mix(fire_c * 1.10, fire_g * 1.15, 0.58), fire_str)
        g_mid_day = _np_mix(np.array([0.62, 0.77, 0.97], dtype=np.float32), _np_mix(rose_c * 0.94, np.array([0.44, 0.36, 0.66], dtype=np.float32), 0.44), fire_str)
        g_shd_day = _np_mix(np.array([0.38, 0.55, 0.85], dtype=np.float32), np.array([0.23, 0.23, 0.50], dtype=np.float32), min(1.0, fire_str + afterglow * 0.35))

        g_rim_base = _np_mix(g_rim_day, np.array([0.34, 0.44, 0.72], dtype=np.float32), night_t * 0.86)
        g_lit = _np_mix(g_lit_day, np.array([0.22, 0.30, 0.55], dtype=np.float32), night_t * 0.86)
        g_mid = _np_mix(g_mid_day, np.array([0.12, 0.18, 0.38], dtype=np.float32), night_t * 0.88)
        g_shd = _np_mix(g_shd_day, np.array([0.06, 0.10, 0.24], dtype=np.float32), night_t * 0.90)
        overcast_c = np.array([0.20, 0.25, 0.40], dtype=np.float32)

        def _shade_ghibli(c_illum, c_rim, idx_sel):
            lr = lunar_rim[idx_sel][:, None] * (night_t * 0.86)
            rim_here = g_rim_base[None, :] + np.array([[0.22, 0.26, 0.34]], dtype=np.float32) * lr
            c0 = _np_mix(g_shd[None, :], g_mid[None, :], _np_smoothstep(0.25, 0.36, c_illum)[:, None])
            c1 = _np_mix(c0, g_lit[None, :], _np_smoothstep(0.45, 0.56, c_illum)[:, None])
            c2 = _np_mix(c1, rim_here, _np_smoothstep(0.72, 0.84, c_illum + c_rim * 0.36)[:, None])
            return _np_mix(c2, overcast_c[None, :], cloud_dark * 0.74)

        # Layer 0: Sparse high-altitude translucent cirrus brush sweeps
        if cloud_dark < 0.60:
            cm = up > 0.10
            ci = np.flatnonzero(cm)
            st_x = (rdx[ci] / (1.0 + up[ci])) * 3.8
            st_z = (rdz[ci] / (1.0 + up[ci])) * 3.8
            cwx = _sky_vnoise2(st_x * 0.55 + 2.1, st_z * 0.55 - 3.7) - 0.5
            cwy = _sky_vnoise2(st_x * 0.55 - 4.8, st_z * 0.55 + 1.9) - 0.5
            qx = 0.80 * (st_x + cwx * 0.85) - 0.60 * (st_z + cwy * 0.85)
            qy = 0.60 * (st_x + cwx * 0.85) + 0.80 * (st_z + cwy * 0.85)
            cpatch = _np_smoothstep(0.66, 0.86, _sky_vnoise2(qx * 0.45 + 5.3, qy * 0.45 + 1.7))
            wisp = _np_smoothstep(0.56, 0.84, _sky_vnoise2(qx * 0.95, qy * 2.65)) * cpatch
            cfade = _np_smoothstep(0.10, 0.28, up[ci]) * (1.0 - cloud_dark)
            cir_dusk = _np_mix(rose_c[None, :] * 1.08, fire_g[None, :] * 1.18, np.clip(azim_raw[ci] * 0.65 + 0.35, 0.0, 1.0)[:, None])
            cir_col = _np_mix(
                _np_mix(np.array([[0.96, 0.98, 1.02]], dtype=np.float32), cir_dusk, min(1.0, fire_str * 1.15 + afterglow * 0.35)),
                np.array([[0.18, 0.25, 0.46]], dtype=np.float32),
                night_t * 0.85,
            )
            col[ci] = _np_mix(col[ci], cir_col, (wisp * cfade * 0.32)[:, None])

        hor_vis = _np_smoothstep(0.006, 0.024, up)
        sun_fwd4 = np.power(sun_dot, 4.0)

        # Layer 1: Far Horizon Cumulus Range
        fi, fr, _, fa = _eval_cumulus_ring_np(rdx, rdy, rdz, up, sun_norm, sun_xz, 0.018, 0.118, 14.2, _np_mix(0.47, 0.19, cloud_cover), 0.0, (3.7, 1.2, -5.4))
        ms = fa > 0.002
        if np.any(ms):
            ii = np.flatnonzero(ms)
            fcol = _np_mix(_shade_ghibli(fi[ii] + sun_fwd4[ii] * 0.20, fr[ii], ii), bg_sky[ii], 0.46 * (1.0 - cloud_dark * 0.5))
            a_eff = fa[ii] * hor_vis[ii] * 0.94
            col[ii] = _np_mix(col[ii], fcol, a_eff[:, None])
            cloud_cov[ii] = np.maximum(cloud_cov[ii], a_eff)

        # Layer 2: Mid-Distance Horizon Hero Cumulus & Congestus Towers (入道雲)
        mi, mr, mh, ma = _eval_cumulus_ring_np(rdx, rdy, rdz, up, sun_norm, sun_xz, 0.068, 0.255, 7.8, _np_mix(0.49, 0.21, cloud_cover), 0.4, (-6.3, 4.1, 8.7))
        ms = ma > 0.002
        if np.any(ms):
            ii = np.flatnonzero(ms)
            ub = (1.0 - _np_smoothstep(0.0, 0.26, mh[ii])) * (afterglow * 0.38) * (0.35 + 0.65 * azim_raw[ii])
            mcol = _shade_ghibli(mi[ii] + sun_fwd4[ii] * 0.22, mr[ii], ii) + glow_c[None, :] * ub[:, None]
            mcol = _np_mix(mcol, bg_sky[ii], 0.12 * (1.0 - cloud_dark * 0.5))
            a_eff = ma[ii] * hor_vis[ii] * 0.98
            col[ii] = _np_mix(col[ii], mcol, a_eff[:, None])
            cloud_cov[ii] = np.maximum(cloud_cov[ii], a_eff)

        # Layer 3: Lower-Mid Fair-Weather Cumulus Humilis
        ui, ur, uh, ua = _eval_cumulus_ring_np(rdx, rdy, rdz, up, sun_norm, sun_xz, 0.192, 0.205, 6.3, _np_mix(0.55, 0.24, cloud_cover), 1.9, (9.1, -5.7, 3.2))
        ms = ua > 0.002
        if np.any(ms):
            ii = np.flatnonzero(ms)
            ub = (1.0 - _np_smoothstep(0.0, 0.26, uh[ii])) * (afterglow * 0.28) * (0.35 + 0.65 * azim_raw[ii])
            ucol = _shade_ghibli(ui[ii] + sun_fwd4[ii] * 0.22, ur[ii], ii) + glow_c[None, :] * ub[:, None]
            a_eff = ua[ii] * 0.97
            col[ii] = _np_mix(col[ii], ucol, a_eff[:, None])
            cloud_cov[ii] = np.maximum(cloud_cov[ii], a_eff)

        # Layer 4: Secondary High-Sky 3D Dome Cumulus
        si, sr, _, sa = _eval_dome_cumulus_np(rdx, rdy, rdz, up, sun_xz, 0.26, 3.8, 11.8, _np_mix(0.64, 0.34, cloud_cover), 0.48, (5.7, -3.1, 8.4))
        ms = sa > 0.002
        if np.any(ms):
            ii = np.flatnonzero(ms)
            scol = _np_mix(_shade_ghibli(si[ii] + sun_fwd4[ii] * 0.16, sr[ii], ii), bg_sky[ii], 0.05 * (1.0 - cloud_dark * 0.5))
            a_eff = sa[ii] * 0.96
            col[ii] = _np_mix(col[ii], scol, a_eff[:, None])
            cloud_cov[ii] = np.maximum(cloud_cov[ii], a_eff)

        # Layer 5: Hero Upper-Sky & Overhead 3D Sculptural Ghibli Cumulus
        di, dr, dc, da = _eval_dome_cumulus_np(rdx, rdy, rdz, up, sun_xz, 0.28, 2.65, 9.0, _np_mix(0.60, 0.30, cloud_cover), -0.32, (-4.2, 6.8, -2.9))
        ms = da > 0.002
        if np.any(ms):
            ii = np.flatnonzero(ms)
            ub_sc = 0.22 * (1.0 - _np_smoothstep(0.45, 0.85, up[ii]) * 0.65)
            ub = (1.0 - _np_smoothstep(0.0, 0.26, dc[ii])) * afterglow * ub_sc * (0.35 + 0.65 * azim_raw[ii])
            dcol = _shade_ghibli(di[ii] + sun_fwd4[ii] * 0.16, dr[ii], ii) + glow_c[None, :] * ub[:, None]
            a_eff = da[ii] * 0.98
            col[ii] = _np_mix(col[ii], dcol, a_eff[:, None])
            cloud_cov[ii] = np.maximum(cloud_cov[ii], a_eff)

    # Low-sun radial Tyndall sunbeams
    low_sun_gate = 1.0 - float(_np_smoothstep(0.08, 0.30, float(sun_norm[1])))
    tyndall = float(atmo.get("glow_factor", 0.0) * 0.0 + atmo["afterglow_strength"] * 0.85) * low_sun_gate
    if tyndall > 0.02:
        tm = sun_dot > 0.12
        if np.any(tm):
            ti = np.flatnonzero(tm)
            sr_x, sr_y, sr_z = -sun_xz[1], 0.0, sun_xz[0]
            su_x, su_y, su_z = -sun_xz[0] * float(sun_norm[1]), sun_len, -sun_xz[1] * float(sun_norm[1])
            rx_rel = rdx[ti] - sun_norm[0] * sun_dot[ti]
            ry_rel = rdy[ti] - sun_norm[1] * sun_dot[ti]
            rz_rel = rdz[ti] - sun_norm[2] * sun_dot[ti]
            r2x = rx_rel * sr_x + ry_rel * sr_y + rz_rel * sr_z
            r2y = rx_rel * su_x + ry_rel * su_y + rz_rel * su_z
            rl = np.hypot(r2x, r2y) + 0.001
            rux, ruy = r2x / rl, r2y / rl
            ray_n = _sky_vnoise2(rux * 4.2 + 1.3, ruy * 4.2 + 2.7) * 0.60 + _sky_vnoise2(rux * 9.5 + 5.1, ruy * 9.5 - 3.2) * 0.40
            shafts = np.power(np.clip(ray_n, 0.0, 1.0), 2.2) * np.power(sun_dot[ti], 3.8) * (1.0 - cloud_cov[ti] * 0.48) * _np_smoothstep(0.0, 0.16, up[ti] + 0.04)
            col[ti] += sun_c[None, :] * (shafts * (tyndall * 0.36))[:, None]

    col_2d = np.maximum(col.reshape(height, width, 3), 0.0)
    # Save the clean pre-cloud background horizon row (`up ~ 0.008`) for seamless distant horizon fog matching!
    bg_2d = np.maximum(bg_sky.reshape(height, width, 3), 0.0)
    hor_row = min(height - 1, height // 2 + 3)
    atmo["_anime_horizon_ring"] = bg_2d[hor_row].copy()

    rgba = np.concatenate([col_2d, np.ones((height, width, 1), dtype=np.float32)], axis=-1)
    img_name = "CyclesAnimeSkyHDR"
    old = bpy.data.images.get(img_name)
    if old is not None:
        bpy.data.images.remove(old)
    img = bpy.data.images.new(img_name, width=width, height=height, alpha=True, float_buffer=True)
    img.colorspace_settings.name = "Linear Rec.709"
    img.pixels.foreach_set(rgba.ravel())
    img.pack()
    return img


def set_world_anime_atmosphere(atmo, scene_exposure=0.0):
    """Bind the exact `street-nsgo` 3D Studio Ghibli / 80s OVA HDR sky dome to Cycles World."""
    sky_img = _bake_nsgo_anime_sky_image(atmo, width=2560, height=1280)

    world = bpy.data.worlds.new(f"AnimeAtmo_{atmo['weather']}_{atmo['hour']:.2f}")
    bpy.context.scene.world = world
    world.use_nodes = True
    nt = world.node_tree
    nt.nodes.clear()

    out = nt.nodes.new("ShaderNodeOutputWorld")
    env = nt.nodes.new("ShaderNodeTexEnvironment")
    env.image = sky_img
    env.interpolation = "Linear"

    # Match camera-ray sky exposure 1:1 with `street-nsgo` (`atmo["exposure"]`, e.g. 0.73 day .. 0.88 night)
    # while compensating for `exp_gain = 2 ** scene_exposure` applied in `setup_anime_compositor`.
    target_sky_exp = float(atmo.get("exposure", 0.80))
    cam_strength = (2.0 ** (-scene_exposure)) * target_sky_exp
    atmo["_anime_cam_strength"] = cam_strength
    gi_strength = 0.55 + 1.05 * float(atmo["env_intensity"])
    if atmo["deep_night_factor"] > 0.5:
        gi_strength = 1.10
    elif atmo["blue_hour_factor"] > 0.3 or atmo["afterglow_strength"] > 0.35:
        gi_strength = 1.05

    bg_cam = nt.nodes.new("ShaderNodeBackground")
    bg_cam.inputs["Strength"].default_value = cam_strength
    nt.links.new(env.outputs["Color"], bg_cam.inputs["Color"])

    bg_gi = nt.nodes.new("ShaderNodeBackground")
    bg_gi.inputs["Strength"].default_value = gi_strength
    nt.links.new(env.outputs["Color"], bg_gi.inputs["Color"])

    lp = nt.nodes.new("ShaderNodeLightPath")
    mix_bg = nt.nodes.new("ShaderNodeMixShader")
    nt.links.new(lp.outputs["Is Camera Ray"], mix_bg.inputs[0])
    nt.links.new(bg_gi.outputs["Background"], mix_bg.inputs[1])
    nt.links.new(bg_cam.outputs["Background"], mix_bg.inputs[2])
    nt.links.new(mix_bg.outputs[0], out.inputs["Surface"])


# ---------------------------------------------------------------------------
# Layer 3: Blender 5.0 Compositor — Chroma-Preserving 3-Band Shading,
#          Seamless Horizon Fog, Refined Outlines & 80s Film Halation
# ---------------------------------------------------------------------------

def _resolve_camera_horizon_color(atmo, cam_obj):
    """Sample the baked sky dome's horizon ring (`up ~ 0.008`) along the camera's horizontal
    forward cone so distant horizon fog dissolves seamlessly into the sky behind the towers."""
    ring = atmo.get("_anime_horizon_ring")
    sky_exp = float(atmo.get("exposure", 0.80))
    if ring is None or len(ring) == 0:
        fc = atmo["fog_color"]
        return (fc[0] * sky_exp, fc[1] * sky_exp, fc[2] * sky_exp)

    w_ring = ring.shape[0]
    if cam_obj is not None:
        from mathutils import Vector

        fwd = (cam_obj.matrix_world.to_3x3() @ Vector((0.0, 0.0, -1.0))).normalized()
        if math.hypot(fwd.x, fwd.y) > 1e-4:
            u_center = (-math.atan2(fwd.y, fwd.x)) / (2.0 * math.pi) + 0.5
            # Average across a +/-22 deg horizontal window matching the camera FOV
            offsets = np.linspace(-22.0 / 360.0, 22.0 / 360.0, 17)
            cols = (np.round(((u_center + offsets) % 1.0) * (w_ring - 1))).astype(int)
            c_mean = ring[cols].mean(axis=0) * sky_exp
            return (float(c_mean[0]), float(c_mean[1]), float(c_mean[2]))

    c_mean = ring.mean(axis=0) * sky_exp
    return (float(c_mean[0]), float(c_mean[1]), float(c_mean[2]))


def setup_anime_compositor(scene, atmo, scene_exposure=0.0, mist_strength=0.36, bloom_strength=0.15, cam_obj=None):
    """Build the refined 1980s Gouache + Cel-Anime Blender 5.0 Compositor pipeline."""
    ensure_anime_passes(scene)

    night_t = float(atmo["night_factor"])
    afterglow = float(atmo["afterglow_strength"])
    w = atmo["weather"]
    inten = float(atmo["intensity"])

    ng = bpy.data.node_groups.new("CyclesAnimeComp", "CompositorNodeTree")
    ng.interface.new_socket(name="Image", in_out="OUTPUT", socket_type="NodeSocketColor")
    scene.compositing_node_group = ng

    rl = ng.nodes.new("CompositorNodeRLayers")
    out = ng.nodes.new("NodeGroupOutput")

    def _rgba(rgb):
        return (float(rgb[0]), float(rgb[1]), float(rgb[2]), 1.0)

    def _lerp_rgb(a, b, t):
        return (a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t)

    def _math(op, a=None, b=None, clamp=False):
        n = ng.nodes.new("ShaderNodeMath")
        n.operation = op
        n.use_clamp = clamp
        if a is not None:
            if isinstance(a, (int, float)):
                n.inputs[0].default_value = float(a)
            else:
                ng.links.new(a, n.inputs[0])
        if b is not None:
            if isinstance(b, (int, float)):
                n.inputs[1].default_value = float(b)
            else:
                ng.links.new(b, n.inputs[1])
        return n.outputs[0]

    def _smooth(val, lo, hi, to_min=0.0, to_max=1.0):
        n = ng.nodes.new("ShaderNodeMapRange")
        n.interpolation_type = "SMOOTHSTEP"
        n.clamp = True
        n.inputs["From Min"].default_value = float(lo)
        n.inputs["From Max"].default_value = float(hi)
        n.inputs["To Min"].default_value = float(to_min)
        n.inputs["To Max"].default_value = float(to_max)
        ng.links.new(val, n.inputs["Value"])
        return n.outputs["Result"]

    def _mix_col(fac, col_a, col_b, blend="MIX", clamp_result=False):
        n = ng.nodes.new("ShaderNodeMix")
        n.data_type = "RGBA"
        n.blend_type = blend
        n.clamp_factor = True
        n.clamp_result = clamp_result
        if isinstance(fac, (int, float)):
            n.inputs[0].default_value = float(fac)
        else:
            ng.links.new(fac, n.inputs[0])
        if isinstance(col_a, tuple):
            n.inputs[6].default_value = _rgba(col_a)
        else:
            ng.links.new(col_a, n.inputs[6])
        if isinstance(col_b, tuple):
            n.inputs[7].default_value = _rgba(col_b)
        else:
            ng.links.new(col_b, n.inputs[7])
        return n.outputs[2]

    def _sep_rgb(img_sock):
        n = ng.nodes.new("CompositorNodeSeparateColor")
        ng.links.new(img_sock, n.inputs["Image"])
        return n.outputs["Red"], n.outputs["Green"], n.outputs["Blue"], n.outputs["Alpha"]

    def _comb_rgb(r, g, b, a=1.0):
        n = ng.nodes.new("CompositorNodeCombineColor")
        for sock_name, val in (("Red", r), ("Green", g), ("Blue", b), ("Alpha", a)):
            if isinstance(val, (int, float)):
                n.inputs[sock_name].default_value = float(val)
            else:
                ng.links.new(val, n.inputs[sock_name])
        return n.outputs["Image"]

    def _luma(img_sock):
        r, g, b, _ = _sep_rgb(img_sock)
        return _math(
            "ADD",
            _math("MULTIPLY", r, 0.2126),
            _math("ADD", _math("MULTIPLY", g, 0.7152), _math("MULTIPLY", b, 0.0722)),
        )

    def _peak(img_sock):
        r, g, b, _ = _sep_rgb(img_sock)
        return _math("MAXIMUM", r, _math("MAXIMUM", g, b))

    def _scale_rgba(img_sock, scalar):
        if isinstance(scalar, (int, float)):
            return _mix_col(1.0, img_sock, (scalar, scalar, scalar), blend="MULTIPLY")
        c = _comb_rgb(scalar, scalar, scalar, 1.0)
        return _mix_col(1.0, img_sock, c, blend="MULTIPLY")

    def _translate(img_sock, dx, dy):
        n = ng.nodes.new("CompositorNodeTranslate")
        ng.links.new(img_sock, n.inputs["Image"])
        n.inputs["X"].default_value = float(dx)
        n.inputs["Y"].default_value = float(dy)
        n.inputs["Interpolation"].default_value = "Nearest"
        n.inputs["Extension X"].default_value = "Extend"
        n.inputs["Extension Y"].default_value = "Extend"
        return n.outputs["Image"]

    # ------------------------------------------------------------------
    # Stage 1: OIDN-Denoised Diffuse Irradiance & Exact Non-Diffuse Split
    # ------------------------------------------------------------------
    exp_gain = 2.0 ** scene_exposure
    aov_r, aov_g, aov_b, _ = _sep_rgb(rl.outputs[ANIME_AOV_NAME])

    diff_raw = _mix_col(1.0, rl.outputs["Diffuse Direct"], rl.outputs["Diffuse Indirect"], blend="ADD")
    dn = ng.nodes.new("CompositorNodeDenoise")
    ng.links.new(diff_raw, dn.inputs["Image"])
    dn.inputs["Albedo"].default_value = (1.0, 1.0, 1.0, 1.0)
    ng.links.new(rl.outputs["Normal"], dn.inputs["Normal"])
    dn.inputs["HDR"].default_value = True
    dn.inputs["Prefilter"].default_value = "Fast"
    diff_irrad = dn.outputs["Image"]

    orig_diff_lit = _mix_col(1.0, rl.outputs["Diffuse Color"], diff_irrad, blend="MULTIPLY")
    non_diff_raw = _mix_col(1.0, rl.outputs["Image"], orig_diff_lit, blend="SUBTRACT")
    nd_r, nd_g, nd_b, _ = _sep_rgb(non_diff_raw)
    non_diff = _comb_rgb(_math("MAXIMUM", nd_r, 0.0), _math("MAXIMUM", nd_g, 0.0), _math("MAXIMUM", nd_b, 0.0))

    # ------------------------------------------------------------------
    # Stage 2: Chroma-Preserving 3-Band Gouache / Cel Irradiance Posterization
    # ------------------------------------------------------------------
    # Keeps Cycles' true directional light color temperature (warm apricot sunset on west walls,
    # warm streetlamp pools in alleys, crisp daylight) instead of crushing twilight into muddy gray!
    irrad_exp = _scale_rgba(diff_irrad, exp_gain)
    irrad_lum = _luma(irrad_exp)
    safe_lum = _math("MAXIMUM", irrad_lum, 1e-4)

    # Adaptive scene key reference tracking actual solar/twilight/night irradiance
    sun_kw = float(atmo["key_web_intensity"]) * (1.22 if atmo["sun_elev_deg"] > -1.5 else 0.52)
    est_ref = max(0.14, (sun_kw * 0.22 + 0.24 * float(atmo["env_intensity"]) + 0.10) * exp_gain)
    sig_base = _math("DIVIDE", irrad_lum, est_ref)

    is_cel = _smooth(aov_r, 0.72, 0.82)
    gouache_j = _math("MULTIPLY", _math("SUBTRACT", aov_g, 0.5), 0.18)
    jitter = _math("MULTIPLY", gouache_j, _math("SUBTRACT", 1.0, is_cel))
    sig = _math("ADD", sig_base, jitter)

    g_b1 = _smooth(sig, 0.28, 0.38)
    g_b2 = _smooth(sig, 0.56, 0.68)
    c_b1 = _smooth(sig, 0.31, 0.34)
    c_b2 = _smooth(sig, 0.57, 0.60)

    b1 = _math("ADD", _math("MULTIPLY", g_b1, _math("SUBTRACT", 1.0, is_cel)), _math("MULTIPLY", c_b1, is_cel))
    b2 = _math("ADD", _math("MULTIPLY", g_b2, _math("SUBTRACT", 1.0, is_cel)), _math("MULTIPLY", c_b2, is_cel))

    # Quantized scalar irradiance ratios (preserving shadow AO variation 0.60..1.0)
    ao_keep = _smooth(sig_base, 0.03, 0.28, to_min=0.60, to_max=1.0)
    lvl_shd = _math("MULTIPLY", 0.34 * est_ref, ao_keep)
    lvl_mid_hi = _math("ADD", _math("MULTIPLY", _math("SUBTRACT", 1.0, b2), 0.72 * est_ref), _math("MULTIPLY", b2, 1.12 * est_ref))
    lvl_quant = _math("ADD", _math("MULTIPLY", _math("SUBTRACT", 1.0, b1), lvl_shd), _math("MULTIPLY", b1, lvl_mid_hi))

    # Blend 68% quantized 3-band posterization + 32% continuous Cycles GI (85% quantized on Cel subjects)
    q_weight = _math("ADD", _math("MULTIPLY", _math("SUBTRACT", 1.0, is_cel), 0.68), _math("MULTIPLY", is_cel, 0.85))
    lvl_eff = _math("ADD", _math("MULTIPLY", lvl_quant, q_weight), _math("MULTIPLY", irrad_lum, _math("SUBTRACT", 1.0, q_weight)))
    gain_ratio = _math("MINIMUM", _math("DIVIDE", lvl_eff, safe_lum), 2.4)

    irrad_poster = _scale_rgba(irrad_exp, gain_ratio)

    # 80s Anime Color Theory: blend ambient shadow band (`1 - b1`) toward true unit-luma
    # cerulean-cobalt / twilight violet-indigo (even when sunset sun has near-zero blue!),
    # while keeping warm sunlit faces & warm streetlamp pools (`b1 -> 1`) richly golden!
    shd_day_rgb = _lerp_rgb((0.64, 1.01, 1.96), (0.82, 0.92, 2.32), afterglow)
    shd_sky_rgb = _lerp_rgb(shd_day_rgb, (0.58, 0.98, 2.42), night_t)
    shd_target = _comb_rgb(
        _math("MULTIPLY", lvl_eff, shd_sky_rgb[0]),
        _math("MULTIPLY", lvl_eff, shd_sky_rgb[1]),
        _math("MULTIPLY", lvl_eff, shd_sky_rgb[2]),
    )
    in_shd = _math("MULTIPLY", _math("SUBTRACT", 1.0, b1), 0.58)
    irrad_styled = _mix_col(in_shd, irrad_poster, shd_target)

    sun_warm = _lerp_rgb((1.06, 1.02, 0.95), (1.18, 0.94, 0.78), afterglow * 0.85)
    hi_tinted = _mix_col(1.0, irrad_styled, sun_warm, blend="MULTIPLY")
    irrad_styled = _mix_col(_math("MULTIPLY", b2, 0.68 * (1.0 - night_t * 0.6)), irrad_styled, hi_tinted)

    band_rgb = _mix_col(1.0, rl.outputs["Diffuse Color"], irrad_styled, blend="MULTIPLY")
    non_diff_exp = _scale_rgba(non_diff, exp_gain)
    anime_full_exp = _mix_col(1.0, band_rgb, non_diff_exp, blend="ADD")
    orig_img_exp = _scale_rgba(rl.outputs["Image"], exp_gain)

    # AOV.R == 0.0 (Sky, Hero Skyscrapers, Glass, Luminous) -> 100% crisp Cycles Image
    # AOV.R >= 0.50 (Street Gouache & Cel tracks) -> Dual-track painted surface
    track_blend = _smooth(aov_r, 0.15, 0.45)
    shaded_exp = _mix_col(track_blend, orig_img_exp, anime_full_exp)

    # ------------------------------------------------------------------
    # Stage 3: Two-Zone Clean Near / Seamless Horizon Aerial Perspective
    # ------------------------------------------------------------------
    # IMPORTANT: Because `film_transparent = False`, `Image.Alpha` is 1.0 even on sky pixels!
    # Gate aerial haze strictly to geometry (`Depth < 24 km`; sky pixels have `Depth = 1e10`)
    # so 100% of the baked Studio Ghibli sky dome & clouds shine through untouched!
    depth_raw = rl.outputs["Depth"]
    geom_mask = _math("SUBTRACT", 1.0, _smooth(depth_raw, 24000.0, 28000.0))

    horizon_haze_lin = _resolve_camera_horizon_color(atmo, cam_obj)
    fc_fog = atmo["fog_color"]
    near_haze_lin = _lerp_rgb(
        (fc_fog[0] * 0.6 + 0.10, fc_fog[1] * 0.6 + 0.24, fc_fog[2] * 0.6 + 0.48),
        horizon_haze_lin,
        max(0.45, afterglow * 0.85 + night_t * 0.65),
    )

    if w == "fog":
        near_max, far_start, far_scale, far_cap = 0.48, 90.0, max(220.0, float(atmo["fog_far"]) * 0.65), 0.94
    elif w in ("rain", "snow"):
        near_max, far_start, far_scale, far_cap = 0.18, 220.0, max(520.0, float(atmo["fog_far"]) * 0.75), 0.88
    else:
        near_max = 0.048 * (mist_strength / 0.36)
        far_start = 460.0
        far_scale = 1150.0
        far_cap = 0.78

    near_fog = _smooth(depth_raw, 110.0, far_start, to_min=0.0, to_max=near_max)
    far_dist = _math("MAXIMUM", _math("SUBTRACT", depth_raw, far_start), 0.0)
    far_fog = _math("MULTIPLY", _math("SUBTRACT", 1.0, _math("EXPONENT", _math("DIVIDE", far_dist, -far_scale))), far_cap)
    city_fog = _math("MAXIMUM", near_fog, _math("ADD", near_max, _math("MULTIPLY", far_fog, 1.0 - near_max)), clamp=True)
    # Beyond 1150..2800 m, hand off smoothly to `ground`'s exact 3D camera-ray
    # `CyclesAnimeSkyHDR` horizon shader so wide-angle shots have zero horizon seam!
    outer_handoff = _math("SUBTRACT", 1.0, _smooth(depth_raw, 1150.0, 2800.0))
    total_fog = _math("MULTIPLY", city_fog, outer_handoff)

    haze_col = _mix_col(_smooth(depth_raw, 320.0, 1300.0), near_haze_lin, horizon_haze_lin)

    # Keep distant glowing skyscraper windows & neon sparkling through evening/night mist
    lit_peak = _peak(shaded_exp)
    keep_em = _math(
        "MULTIPLY",
        _smooth(lit_peak, 0.55, 1.35),
        _math("SUBTRACT", 1.0, _smooth(depth_raw, 1800.0, 4200.0)),
    )
    keep_em = _math("MULTIPLY", keep_em, max(0.25, night_t * 0.68 + afterglow * 0.35))
    fog_fac = _math("MULTIPLY", _math("MULTIPLY", total_fog, geom_mask), _math("SUBTRACT", 1.0, keep_em), clamp=True)
    hazed_exp = _mix_col(fog_fac, shaded_exp, haze_col)

    # ------------------------------------------------------------------
    # Stage 4: Refined Colored-Pencil & Cel-Ink Outlines (Zero Midground Soot!)
    # ------------------------------------------------------------------
    depth_c = _math("MINIMUM", _math("MAXIMUM", depth_raw, 1.0), 320.0)
    inv_zc = _math("DIVIDE", 1.0, depth_c)
    inv_zn = _translate(inv_zc, 0.0, 1.0)
    inv_zs = _translate(inv_zc, 0.0, -1.0)
    inv_zw = _translate(inv_zc, -1.0, 0.0)
    inv_ze = _translate(inv_zc, 1.0, 0.0)

    lap_h = _math("ABSOLUTE", _math("SUBTRACT", _math("ADD", inv_zw, inv_ze), _math("MULTIPLY", inv_zc, 2.0)))
    lap_v = _math("ABSOLUTE", _math("SUBTRACT", _math("ADD", inv_zn, inv_zs), _math("MULTIPLY", inv_zc, 2.0)))
    z_max = _math("MAXIMUM", inv_zc, _math("MAXIMUM", _math("MAXIMUM", inv_zn, inv_zs), _math("MAXIMUM", inv_zw, inv_ze)))
    z_min = _math("MINIMUM", inv_zc, _math("MINIMUM", _math("MINIMUM", inv_zn, inv_zs), _math("MINIMUM", inv_zw, inv_ze)))
    z_safe = _math("MAXIMUM", z_max, 1e-5)

    rel_lap = _math("DIVIDE", _math("MAXIMUM", lap_h, lap_v), z_safe)
    rel_span = _math("DIVIDE", _math("SUBTRACT", z_max, z_min), z_safe)
    # Cleaner silhouette thresholds eliminate 1px dark soot halos on dense midground house roofs
    sil_edge = _math("MULTIPLY", _smooth(rel_lap, 0.095, 0.24), _smooth(rel_span, 0.14, 0.34))

    # 3D Normal creases strictly in close foreground (<45 m)
    norm_c = rl.outputs["Normal"]
    nc_r, nc_g, nc_b, _ = _sep_rgb(norm_c)

    def _norm_diff(dx, dy):
        nn = _translate(norm_c, dx, dy)
        nr, ng_c, nb, _ = _sep_rgb(nn)
        dot_n = _math(
            "ADD",
            _math("MULTIPLY", nc_r, nr),
            _math("ADD", _math("MULTIPLY", nc_g, ng_c), _math("MULTIPLY", nc_b, nb)),
        )
        return _math("SUBTRACT", 1.0, dot_n)

    n_diff = _math(
        "MAXIMUM",
        _math("MAXIMUM", _norm_diff(1.0, 0.0), _norm_diff(-1.0, 0.0)),
        _math("MAXIMUM", _norm_diff(0.0, 1.0), _norm_diff(0.0, -1.0)),
    )
    crease_fade = _math("SUBTRACT", 1.0, _smooth(depth_c, 18.0, 46.0))
    crease = _math("MULTIPLY", _smooth(n_diff, 0.46, 0.78, to_min=0.0, to_max=0.32), crease_fade)
    raw_edge = _math("MAXIMUM", sil_edge, crease)

    ink_w_max = _math(
        "MAXIMUM",
        aov_b,
        _math(
            "MAXIMUM",
            _math("MAXIMUM", _translate(aov_b, 1.0, 0.0), _translate(aov_b, -1.0, 0.0)),
            _math("MAXIMUM", _translate(aov_b, 0.0, 1.0), _translate(aov_b, 0.0, -1.0)),
        ),
    )
    edge_cel = _smooth(ink_w_max, 0.82, 0.94)

    # Gouache architecture outlines fade cleanly over 38..138 m; Cel props over 55..155 m
    fade_gouache = _math("SUBTRACT", 1.0, _smooth(depth_c, 38.0, 138.0))
    fade_cel = _math("SUBTRACT", 1.0, _smooth(depth_c, 55.0, 155.0))
    far_fade = _math("ADD", _math("MULTIPLY", fade_gouache, _math("SUBTRACT", 1.0, edge_cel)), _math("MULTIPLY", fade_cel, edge_cel))

    lum_suppress = _math("SUBTRACT", 1.0, _smooth(_peak(hazed_exp), 0.75, 1.30))
    edge_strength = _math(
        "MULTIPLY",
        _math("MULTIPLY", raw_edge, ink_w_max),
        _math("MULTIPLY", far_fade, lum_suppress),
        clamp=True,
    )
    edge_cap = _math("ADD", _math("MULTIPLY", _math("SUBTRACT", 1.0, edge_cel), 0.42), _math("MULTIPLY", edge_cel, 0.78))
    edge_final = _math("MINIMUM", edge_strength, edge_cap, clamp=True)

    base_ink_lin = _lerp_rgb((0.018, 0.013, 0.028), (0.008, 0.010, 0.032), night_t)
    hr, hg, hb, _ = _sep_rgb(hazed_exp)
    clamped_local = _comb_rgb(_math("MINIMUM", hr, 1.0), _math("MINIMUM", hg, 1.0), _math("MINIMUM", hb, 1.0))
    colored_pencil_lin = _mix_col(1.0, clamped_local, (0.14, 0.15, 0.26), blend="MULTIPLY")
    pencil_mix = _math("ADD", _math("MULTIPLY", _math("SUBTRACT", 1.0, edge_cel), 0.82), _math("MULTIPLY", edge_cel, 0.24))
    ink_col = _mix_col(pencil_mix, base_ink_lin, colored_pencil_lin)
    ink_col = _mix_col(_smooth(depth_c, 45.0, 135.0, to_min=0.0, to_max=0.65), ink_col, haze_col)

    inked_exp = _mix_col(edge_final, hazed_exp, ink_col)

    # ------------------------------------------------------------------
    # Stage 5: 80s Rostrum Stand & 35mm Fujicolor Film Halation + Shoulder Tonemap
    # ------------------------------------------------------------------
    hal_scale = max(0.0, bloom_strength / 0.15) if bloom_strength > 0.0 else 0.0

    if hal_scale > 0.01:
        glare_amber = ng.nodes.new("CompositorNodeGlare")
        glare_amber.inputs["Type"].default_value = "Bloom"
        glare_amber.inputs["Quality"].default_value = "High"
        glare_amber.inputs["Threshold"].default_value = 0.98
        glare_amber.inputs["Smoothness"].default_value = 0.32
        glare_amber.inputs["Strength"].default_value = 1.0
        glare_amber.inputs["Size"].default_value = 0.40
        glare_amber.inputs["Tint"].default_value = (1.00, 0.62, 0.28, 1.0)
        ng.links.new(inked_exp, glare_amber.inputs["Image"])

        glare_crimson = ng.nodes.new("CompositorNodeGlare")
        glare_crimson.inputs["Type"].default_value = "Bloom"
        glare_crimson.inputs["Quality"].default_value = "High"
        glare_crimson.inputs["Threshold"].default_value = 1.15
        glare_crimson.inputs["Smoothness"].default_value = 0.36
        glare_crimson.inputs["Strength"].default_value = 1.0
        glare_crimson.inputs["Size"].default_value = 0.72
        glare_crimson.inputs["Tint"].default_value = (0.96, 0.20, 0.16, 1.0)
        ng.links.new(inked_exp, glare_crimson.inputs["Image"])

        glare_streaks = ng.nodes.new("CompositorNodeGlare")
        glare_streaks.inputs["Type"].default_value = "Streaks"
        glare_streaks.inputs["Quality"].default_value = "High"
        glare_streaks.inputs["Threshold"].default_value = 1.55
        glare_streaks.inputs["Strength"].default_value = 1.0
        glare_streaks.inputs["Streaks"].default_value = 4
        glare_streaks.inputs["Streaks Angle"].default_value = math.radians(11.0)
        glare_streaks.inputs["Iterations"].default_value = 3
        glare_streaks.inputs["Fade"].default_value = 0.86
        glare_streaks.inputs["Tint"].default_value = (1.00, 0.88, 0.72, 1.0)
        ng.links.new(inked_exp, glare_streaks.inputs["Image"])

        hal_add = _mix_col(
            1.0,
            _scale_rgba(glare_amber.outputs["Glare"], 0.15 * hal_scale),
            _scale_rgba(glare_crimson.outputs["Glare"], 0.16 * hal_scale),
            blend="ADD",
        )
        hal_add = _mix_col(1.0, hal_add, _scale_rgba(glare_streaks.outputs["Glare"], 0.13 * hal_scale), blend="ADD")
        post_hal = _mix_col(1.0, inked_exp, hal_add, blend="ADD")
    else:
        post_hal = inked_exp

    # Bounded 80s Anime Shoulder Tonemap per channel: `x * (1 + 0.10 * x) / (1 + 0.82 * x + 0.10 * x * x)`
    pr, pg, pb, _ = _sep_rgb(post_hal)

    def _shoulder_channel(ch):
        x = _math("MAXIMUM", ch, 0.0)
        x2 = _math("MULTIPLY", x, x)
        num = _math("MULTIPLY", x, _math("ADD", 1.0, _math("MULTIPLY", x, 0.10)))
        den = _math("ADD", 1.0, _math("ADD", _math("MULTIPLY", x, 0.82), _math("MULTIPLY", x2, 0.10)))
        return _math("DIVIDE", num, den, clamp=True)

    # Subtle Fujicolor shadow floor (~1% sRGB floor so dark roofs stay deep rich ink-navy, never milky!)
    lift_lin = _lerp_rgb((0.00045, 0.00060, 0.00160), (0.00060, 0.00075, 0.00220), night_t)

    def _lift_channel(mapped_ch, lift_v):
        return _math("ADD", mapped_ch, _math("MULTIPLY", lift_v, _math("SUBTRACT", 1.0, mapped_ch)), clamp=True)

    tonemapped = _comb_rgb(
        _lift_channel(_shoulder_channel(pr), lift_lin[0]),
        _lift_channel(_shoulder_channel(pg), lift_lin[1]),
        _lift_channel(_shoulder_channel(pb), lift_lin[2]),
        1.0,
    )

    lens = ng.nodes.new("CompositorNodeLensdist")
    lens.inputs["Distortion"].default_value = -0.004
    lens.inputs["Dispersion"].default_value = 0.0020
    lens.inputs["Fit"].default_value = True
    ng.links.new(tonemapped, lens.inputs["Image"])

    ng.links.new(lens.outputs["Image"], out.inputs[0])
