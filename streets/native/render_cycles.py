"""Render the Playground street with Cycles (clear day / blue / night).

The street is the GLB exported from the Three.js scene for ThreeRT. The GLB
carries geometry, merged PBR materials and the canvas textures; the lighting
rig is rebuilt here from `playground-scene.json` (sun, exposure, street lamps).

    blender --background --factory-startup --python-exit-code 1 \
        --python streets/native/render_cycles.py -- --sky day
    blender --background --factory-startup --python-exit-code 1 \
        --python streets/native/render_cycles.py -- --model house --sky blue --view street

`--model` accepts `stack`, `abeno`, `pompidou`, `house`, or `office`; `highrise`
is an alias for `house`. The default remains `stack`. Add `--samples N` /
`--width N` for quick tests. Each model has its own cached imported scene under
`streets/native/out/`, so switching models never reuses the wrong tower.
"""

import json
import math
import os
import shutil
import struct
import subprocess
import sys
import tempfile

try:
    import bpy
    from mathutils import Vector
except ModuleNotFoundError:
    _script = os.path.abspath(__file__)
    _blender = shutil.which("blender") or "/Applications/Blender.app/Contents/MacOS/Blender"
    if os.path.exists(_blender):
        _cmd = [
            _blender,
            "--background",
            "--factory-startup",
            "--python-exit-code",
            "1",
            "--python",
            _script,
            "--",
            *sys.argv[1:],
        ]
        raise SystemExit(subprocess.call(_cmd))
    _venv_py = os.path.join(
        os.path.dirname(os.path.dirname(os.path.dirname(_script))),
        ".venv",
        "bin",
        "python",
    )
    if os.path.exists(_venv_py) and os.path.realpath(sys.executable) != os.path.realpath(_venv_py):
        raise SystemExit(subprocess.call([_venv_py, _script, *sys.argv[1:]]))
    raise

HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)
from cycles_anime import (
    configure_anime_render,
    enhance_cycles_anime_materials,
    set_world_anime_atmosphere,
    setup_anime_compositor,
)
from cycles_interiors import upgrade_cycles_interiors
from cycles_realism import (
    animate_camera_walk,
    configure_camera_optics,
    enhance_cycles_materials,
    set_world_blue_cinematic,
    set_world_night_cinematic,
    set_world_web_atmosphere,
    setup_compositor,
)
from web_atmosphere import evaluate_atmosphere, lerp, resolve_hour, smoothstep
ROOT = os.path.dirname(os.path.dirname(HERE))
OUT = os.path.join(HERE, "out")
ASSETS = "/Users/raku/repos/others/threert-assets"
LOCAL_STREET_GLB = os.path.join(OUT, "playground_street_rt.glb")
MODEL_ASSETS = {
    "stack": "the_stack.optimized.glb",
    "abeno": "abeno_harukas.optimized.glb",
    "pompidou": "centre_pompidou.optimized.glb",
    "house": "highrise_house.optimized.glb",
    "office": "office_tower.optimized.glb",
}
MODEL_ALIASES = {"highrise": "house"}
DEFAULT_MODEL = "stack"


def _resolve_glb(local_path, shared_name):
    shared_path = os.path.join(ASSETS, shared_name)
    try:
        if os.path.exists(local_path):
            if not os.path.exists(shared_path) or os.path.getmtime(local_path) >= os.path.getmtime(shared_path):
                return local_path
        if os.path.exists(shared_path):
            return shared_path
    except PermissionError:
        pass
    return local_path


STREET_GLB = _resolve_glb(LOCAL_STREET_GLB, "playground_street_rt.glb")
SCENE_JSON = os.path.join(HERE, "playground-scene.json")

VIEWS = {
    # Hilltop street preset looking down the winding ~50 m Shotengai toward The Stack at the foot of the hill.
    "street": {"pos": (14.2, 51.15, 556.0), "target": (0.0, 72.0, 60.0), "fov": 52.0},
    # Full-height hilltop portrait view framing the entire 301.8 m Stack at 50 mm.
    "stack_full": {"pos": (12.4, 52.85, 576.0), "target": (0.0, 152.0, 60.0), "fov": 52.0},
    "shotengai": {"pos": (15.4, 38.6, 448.0), "target": (-3.2, 26.5, 340.0), "fov": 52.0},
    "shotengai_walk": {"pos": (5.2, 30.3, 422.0), "target": (-2.2, 23.2, 352.0), "fov": 52.0},
    "ikkodate": {"pos": (38.0, 26.6, 380.0), "target": (108.0, 24.8, 372.0), "fov": 52.0},
}


def normalize_model_id(model_id):
    model_id = MODEL_ALIASES.get(model_id, model_id)
    if model_id not in MODEL_ASSETS:
        choices = ", ".join(MODEL_ASSETS)
        raise ValueError(f"Unknown model '{model_id}'. Choose one of: {choices}")
    return model_id


def model_asset(model_id):
    if model_id == "house":
        uncompressed = os.path.join(ROOT, "works", "highrise_house", "out", "highrise_house.glb")
        if os.path.exists(uncompressed) and not _uses_meshopt(uncompressed):
            return uncompressed
    return os.path.join(ROOT, "model_viewer", "assets", MODEL_ASSETS[model_id])


PLOTS = {
    "A1": (0, 0.0, 60.0),
    "A2": (1, -321.0, 22.0),
    "A3": (2, 321.0, 22.0),
    "B1": (3, -330.0, -280.0),
    "B2": (4, 0.0, -280.0),
    "B3": (5, 330.0, -280.0),
    "C1": (6, -330.0, -620.0),
    "C2": (7, 0.0, -620.0),
    "C3": (8, 330.0, -620.0),
}

# Local glTF footprint centroids for off-center models so placement centers on the plot.
MODEL_CENTER_OFFSETS = {
    "house": (56.7, -23.5),
}
DEFAULT_PLACEMENTS = ["house@A2"]


def _resolve_plot_xz(model_id, px, pz, yaw_rad):
    co = MODEL_CENTER_OFFSETS.get(model_id)
    if not co:
        return px, pz
    c = math.cos(yaw_rad)
    s = math.sin(yaw_rad)
    rot_x = co[0] * c + co[1] * s
    rot_z = -co[0] * s + co[1] * c
    return px - rot_x, pz - rot_z


def model_root_name(model_id):
    # Keep the existing Stack cache/root name for backwards compatibility.
    return "the_stack" if model_id == DEFAULT_MODEL else f"building_{model_id}"


def base_blend_path(model_id):
    name = "cycles-street-base.blend" if model_id == DEFAULT_MODEL else f"cycles-street-{model_id}-base.blend"
    return os.path.join(OUT, name)


def _parse_vec3(raw):
    parts = [float(v.strip()) for v in raw.split(",")]
    if len(parts) != 3:
        raise ValueError(f"Expected 3 comma-separated floats, got '{raw}'")
    return tuple(parts)


def argv():
    args = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else sys.argv[1:]
    opts = {
        "sky": "day", "hour": None, "weather": "clear", "intensity": 0.75,
        "view": "street", "model": DEFAULT_MODEL, "samples": None, "width": 1920,
        "height": 1080, "tag": None, "pos": None, "target": None, "dir": None, "fov": None,
        "cinematic": True, "anime": False, "wetness": None, "focus_dist": 32.0, "fstop": 5.6,
        "mist": 0.36, "bloom": 0.15, "frames": 1, "fps": 24, "glide_dist": 14.0,
        "truck_dist": 0.0, "place": None,
    }
    i = 0
    while i < len(args):
        if args[i] == "--sky":
            opts["sky"] = args[i + 1]; i += 2
        elif args[i] == "--hour":
            opts["hour"] = float(args[i + 1]); i += 2
        elif args[i] == "--weather":
            opts["weather"] = args[i + 1]; i += 2
        elif args[i] == "--intensity":
            opts["intensity"] = float(args[i + 1]); i += 2
        elif args[i] == "--view":
            opts["view"] = args[i + 1]; i += 2
        elif args[i] == "--model":
            opts["model"] = args[i + 1]; i += 2
        elif args[i] == "--samples":
            opts["samples"] = int(args[i + 1]); i += 2
        elif args[i] == "--width":
            opts["width"] = int(args[i + 1]); i += 2
        elif args[i] == "--height":
            opts["height"] = int(args[i + 1]); i += 2
        elif args[i] == "--tag":
            opts["tag"] = args[i + 1]; i += 2
        elif args[i] == "--pos":
            opts["pos"] = _parse_vec3(args[i + 1]); i += 2
        elif args[i] == "--target":
            opts["target"] = _parse_vec3(args[i + 1]); i += 2
        elif args[i] == "--dir":
            opts["dir"] = _parse_vec3(args[i + 1]); i += 2
        elif args[i] == "--fov":
            opts["fov"] = float(args[i + 1]); i += 2
        elif args[i] == "--anime":
            opts["anime"] = True; i += 1
        elif args[i] in ("--no-anime", "--realistic"):
            opts["anime"] = False; i += 1
        elif args[i] == "--no-cinematic":
            opts["cinematic"] = False; i += 1
        elif args[i] == "--wetness":
            opts["wetness"] = float(args[i + 1]); i += 2
        elif args[i] == "--focus-dist":
            opts["focus_dist"] = float(args[i + 1]); i += 2
        elif args[i] == "--fstop":
            opts["fstop"] = float(args[i + 1]); i += 2
        elif args[i] == "--mist":
            opts["mist"] = float(args[i + 1]); i += 2
        elif args[i] == "--bloom":
            opts["bloom"] = float(args[i + 1]); i += 2
        elif args[i] == "--frames":
            opts["frames"] = int(args[i + 1]); i += 2
        elif args[i] == "--fps":
            opts["fps"] = int(args[i + 1]); i += 2
        elif args[i] == "--glide-dist":
            opts["glide_dist"] = float(args[i + 1]); i += 2
        elif args[i] == "--truck-dist":
            opts["truck_dist"] = float(args[i + 1]); i += 2
        elif args[i] == "--place":
            if opts["place"] is None:
                opts["place"] = []
            opts["place"].append(args[i + 1]); i += 2
        else:
            i += 1
    return opts


def to_blender(p):
    """glTF Y-up metres -> Blender Z-up metres."""
    return Vector((p[0], -p[2], p[1]))


def clear_scene():
    for obj in list(bpy.data.objects):
        bpy.data.objects.remove(obj, do_unlink=True)


def _uses_meshopt(filepath):
    with open(filepath, "rb") as fh:
        header = fh.read(20)
        if len(header) < 20 or header[:4] != b"glTF":
            return False
        chunk_len = struct.unpack_from("<I", header, 12)[0]
        meta = json.loads(fh.read(chunk_len))
    return "EXT_meshopt_compression" in meta.get("extensionsUsed", [])


def import_gltf_safe(filepath):
    """Import a GLB, transparently decoding EXT_meshopt_compression into a
    temporary file when Blender's built-in glTF addon lacks meshopt support."""
    if not _uses_meshopt(filepath):
        bpy.ops.import_scene.gltf(filepath=filepath)
        return
    cli = os.path.join(ROOT, "node_modules", ".bin", "gltf-transform")
    with tempfile.TemporaryDirectory(prefix="cycles_glb_") as tmpdir:
        decoded = os.path.join(tmpdir, "decoded.glb")
        subprocess.run([cli, "copy", filepath, decoded], cwd=ROOT, check=True)
        bpy.ops.import_scene.gltf(filepath=decoded)


def import_base(model_id):
    clear_scene()
    import_gltf_safe(STREET_GLB)
    before = set(bpy.data.objects)
    import_gltf_safe(model_asset(model_id))
    with open(SCENE_JSON) as fh:
        data = json.load(fh)
    root_name = model_root_name(model_id)
    tower = bpy.data.objects.get(root_name)
    if not tower:
        new_roots = [o for o in bpy.data.objects if o not in before and o.parent is None]
        tower = bpy.data.objects.new(root_name, None)
        bpy.context.collection.objects.link(tower)
        for o in new_roots:
            o.parent = tower
    tpos = data["tower"]["pos"]
    tyaw = data["tower"]["yaw"]
    rx, rz = _resolve_plot_xz(model_id, tpos[0], tpos[2], tyaw)
    tower.location = to_blender((rx, tpos[1], rz))
    tower.rotation_euler[2] = -tyaw
    bpy.ops.wm.save_as_mainfile(filepath=base_blend_path(model_id))


def tower_material_names(model_id):
    tower = bpy.data.objects.get(model_root_name(model_id))
    if not tower:
        return set()
    names = set()
    for obj in tower.children_recursive:
        for slot in obj.material_slots:
            if slot.material:
                names.add(slot.material.name)
    return names


def place_extra_models(placements):
    """Place additional buildings (e.g. 'house@A2') on secondary plots and hide plot fillers."""
    extra_materials = set()
    for spec in placements:
        if "@" not in spec:
            raise ValueError(f"Expected <model>@<plot>, got '{spec}'")
        raw_model, raw_plot = spec.split("@", 1)
        extra_id = normalize_model_id(raw_model.strip().lower())
        plot_key = raw_plot.strip().upper()
        if plot_key.isdigit():
            idx = int(plot_key)
            match = next(((k, v) for k, v in PLOTS.items() if v[0] == idx), None)
            if not match:
                raise ValueError(f"Unknown plot index '{raw_plot}'")
            plot_key, (plot_idx, px, pz) = match
        elif plot_key in PLOTS:
            plot_idx, px, pz = PLOTS[plot_key]
        else:
            raise ValueError(f"Unknown plot '{raw_plot}'. Choose A1..C3 or 0..8.")

        filler = bpy.data.objects.get(f"plot_filler_{plot_idx}")
        if filler:
            filler.hide_render = True
            filler.hide_viewport = True
            for ch in filler.children_recursive:
                ch.hide_render = True
                ch.hide_viewport = True

        before = set(bpy.data.objects)
        import_gltf_safe(model_asset(extra_id))
        new_objs = [o for o in bpy.data.objects if o not in before]
        new_roots = [o for o in new_objs if o.parent is None]
        root = bpy.data.objects.new(f"placed_{extra_id}_{plot_key}", None)
        bpy.context.collection.objects.link(root)
        for o in new_roots:
            o.parent = root
        rx, rz = _resolve_plot_xz(extra_id, px, pz, math.pi)
        root.location = to_blender((rx, 0.14, rz))
        root.rotation_euler[2] = -math.pi

        for obj in new_objs:
            for slot in obj.material_slots:
                if slot.material:
                    extra_materials.add(slot.material.name)
        if extra_id == "stack":
            upgrade_stack_glass_for_cycles()
        else:
            upgrade_tower_glass_for_cycles(extra_materials)
    return extra_materials


def emission_materials():
    """Materials that carry glTF emissive strength (lit windows, signs, lamps)."""
    found = []
    for mat in bpy.data.materials:
        if not mat.use_nodes or mat.name.startswith("Shop3D_"):
            continue
        for node in mat.node_tree.nodes:
            if node.type == "BSDF_PRINCIPLED" and node.inputs["Emission Strength"].default_value > 0.001:
                found.append((node, node.inputs["Emission Strength"].default_value, mat.name))
                break
    return found


STACK_OCCUPANCY = {
    "day": {"office": 0.0, "apartment": 0.0, "mall": 0.0, "garden": 0.0},
    "blue": {"office": 0.63, "apartment": 0.50, "mall": 1.0, "garden": 1.0},
    "night": {"office": 0.36, "apartment": 0.44, "mall": 0.85, "garden": 1.0},
}


def _parse_unified_emissive(mat_name):
    """Parse canonical `Emissive_<Baked|Realtime>_<Warm|Daylight|Cool>[_<Role>][_G<NN>]`
    (with optional `_Web`, `_glTF`, or `.001` suffixes) as well as legacy aliases."""
    import re

    clean = re.sub(r"\.\d+$", "", mat_name or "")
    clean = re.sub(r"_(?:Web|glTF)$", "", clean, flags=re.IGNORECASE)
    m = re.match(
        r"^Emissive_(Baked|Realtime)_(Warm|Daylight|Cool)(?:_(Office|Apt|Mall|Podium|Garden|Arcade))?(?:_G(\d+))?$",
        clean,
        flags=re.IGNORECASE,
    )
    if m:
        mode = m.group(1).lower()
        temp = m.group(2).lower()
        role = (m.group(3) or "").lower()
        grp = int(m.group(4)) if m.group(4) else None
        if role in ("mall", "podium"):
            sched = "mall"
        elif role == "office":
            sched = "office"
        elif role == "apt":
            sched = "apartment"
        elif grp is not None:
            sched = "office" if temp == "daylight" else "apartment"
        elif mode == "baked":
            sched = "mall"
        else:
            sched = "garden"
        return {"mode": mode, "temp": temp, "role": role, "schedule": sched, "group": grp}
    return None


def _circuit_group_factor(group_idx, schedule, temp, occ):
    is_warm = temp == "warm"
    a, b, c, d = (23, 11, 17, 5) if is_warm else (19, 7, 13, 3)
    rank = ((group_idx * a + b) % 32) / 32.0
    target_occ = occ.get(schedule, 0.0)
    if rank >= target_occ:
        return 0.0
    lo, span = (0.70, 0.60) if is_warm else (0.72, 0.56)
    return lo + span * (((group_idx * c + d) % 32) / 31.0)


def _stack_circuit_factor(mat_name, occ):
    info = _parse_unified_emissive(mat_name)
    if info is not None:
        if info["group"] is not None:
            return _circuit_group_factor(info["group"], info["schedule"], info["temp"], occ)
        return occ.get(info["schedule"], 1.0)
    for prefix, key, temp in (
        ("Stack_Light_Daylight_G", "office", "daylight"),
        ("Stack_Light_Warm_G", "apartment", "warm"),
    ):
        if mat_name.startswith(prefix):
            tail = mat_name[len(prefix):].split("_", 1)[0]
            if tail.isdigit():
                return _circuit_group_factor(int(tail), key, temp, occ)
    if "Mall_Glow" in mat_name:
        return occ["mall"]
    if mat_name.startswith("Stack_Light_Warm"):
        return occ["garden"]
    return 1.0


def _house_circuit_factor(mat_name, occ):
    info = _parse_unified_emissive(mat_name)
    if info is not None:
        if info["group"] is not None:
            return _circuit_group_factor(info["group"], info["schedule"], info["temp"], occ)
        return occ.get(info["schedule"], 1.0)
    for prefix, temp in (
        ("CeilingLight_Daylight_G", "daylight"),
        ("CeilingLight_Warm_G", "warm"),
    ):
        if mat_name.startswith(prefix):
            tail = mat_name[len(prefix):].split("_", 1)[0]
            if tail.isdigit():
                return _circuit_group_factor(int(tail), "apartment", temp, occ)
    if mat_name.startswith("PodiumCeilingLight_"):
        return occ["mall"]
    return 1.0


def _set_stack_gi_emission(mat_name, bsdf_node, direct_strength, gi_strength):
    """Drive direct camera/glass-transmission rays at `direct_strength` while
    feeding indirect GI rays `gi_strength` so Cycles fills each enclosed room
    wall-to-wall without blowing out the fixture or bleeding past partitions."""
    mat = bpy.data.materials.get(mat_name)
    if not mat or not mat.use_nodes:
        bsdf_node.inputs["Emission Strength"].default_value = direct_strength
        return
    nt = mat.node_tree
    em_in = bsdf_node.inputs["Emission Strength"]
    for link in list(em_in.links):
        nt.links.remove(link)
    if direct_strength <= 0.0 and gi_strength <= 0.0:
        em_in.default_value = 0.0
        return
    lp = nt.nodes.new("ShaderNodeLightPath")
    is_direct = nt.nodes.new("ShaderNodeMath")
    is_direct.operation = "MAXIMUM"
    nt.links.new(lp.outputs["Is Camera Ray"], is_direct.inputs[0])
    nt.links.new(lp.outputs["Is Transmission Ray"], is_direct.inputs[1])
    mix_str = nt.nodes.new("ShaderNodeMix")
    mix_str.data_type = "FLOAT"
    mix_str.inputs[2].default_value = gi_strength
    mix_str.inputs[3].default_value = direct_strength
    nt.links.new(is_direct.outputs[0], mix_str.inputs[0])
    nt.links.new(mix_str.outputs[0], em_in)


def apply_emission(emissions, street_scale, tower_scale, atmo=None, sky="blue", tower_materials=None):
    tower_materials = tower_materials or set()
    occ = atmo["occupancy"] if atmo is not None else STACK_OCCUPANCY.get(sky, STACK_OCCUPANCY["blue"])
    blue_w = atmo["blue_hour_factor"] if atmo is not None else (1.0 if sky == "blue" else 0.0)
    any_tower_on = max(occ["office"], occ["apartment"], occ["mall"], occ["garden"]) > 0.01
    for node, base, mat_name in emissions:
        uinfo = _parse_unified_emissive(mat_name)
        is_stack_mat = mat_name.startswith("Stack_") or (uinfo is not None and "_Web" in mat_name)
        if is_stack_mat:
            if base > 20.0:
                node.inputs["Emission Strength"].default_value = base * tower_scale
            elif not any_tower_on:
                node.inputs["Emission Strength"].default_value = 0.0
            elif "Ceiling_Slab" in mat_name:
                node.inputs["Emission Strength"].default_value = 0.0
            elif "Mall_Glow" in mat_name or (uinfo and uinfo["role"] == "mall"):
                factor = _stack_circuit_factor(mat_name, occ)
                node.inputs["Emission Strength"].default_value = base * lerp(1.35, 1.25, blue_w) * factor
            elif mat_name.startswith(("Stack_Light_Warm_G", "Stack_Light_Daylight_G")) or (uinfo and uinfo["group"] is not None):
                factor = _stack_circuit_factor(mat_name, occ)
                _set_stack_gi_emission(
                    mat_name,
                    node,
                    direct_strength=base * 3.4 * factor,
                    gi_strength=base * 18.0 * factor,
                )
            else:
                factor = _stack_circuit_factor(mat_name, occ)
                node.inputs["Emission Strength"].default_value = base * 3.0 * factor
        elif mat_name in tower_materials or uinfo is not None:
            if not any_tower_on:
                node.inputs["Emission Strength"].default_value = 0.0
            elif mat_name.startswith(("CeilingLight_Daylight_G", "CeilingLight_Warm_G")) or (uinfo and uinfo["group"] is not None):
                factor = _house_circuit_factor(mat_name, occ)
                _set_stack_gi_emission(
                    mat_name,
                    node,
                    direct_strength=base * 3.4 * factor,
                    gi_strength=base * 24.0 * factor,
                )
            elif mat_name.startswith("PodiumCeilingLight_") or (uinfo and uinfo["role"] in ("podium", "mall")):
                factor = _house_circuit_factor(mat_name, occ)
                _set_stack_gi_emission(
                    mat_name,
                    node,
                    direct_strength=base * 2.6 * factor,
                    gi_strength=base * 14.0 * factor,
                )
            elif uinfo and uinfo["mode"] == "realtime":
                factor = _house_circuit_factor(mat_name, occ)
                node.inputs["Emission Strength"].default_value = base * 3.2 * factor
            elif base <= 5.0:
                factor = _house_circuit_factor(mat_name, occ)
                podium_boost = 2.0 if "Podium" in mat_name else 1.0
                non_stack_scale = lerp(6.0, 7.2, blue_w)
                node.inputs["Emission Strength"].default_value = base * non_stack_scale * podium_boost * factor
            else:
                node.inputs["Emission Strength"].default_value = base
        else:
            node.inputs["Emission Strength"].default_value = base * street_scale


def upgrade_tower_glass_for_cycles(tower_materials):
    """Make transmissive architectural glass on non-Stack buildings backfacing- and shadow-transparent in Cycles."""
    for mat_name in tower_materials:
        mat = bpy.data.materials.get(mat_name)
        if not mat or not mat.use_nodes or mat.name.startswith("Stack_Glass_"):
            continue
        nt = mat.node_tree
        out = next((n for n in nt.nodes if n.type == "OUTPUT_MATERIAL"), None)
        bsdf = next((n for n in nt.nodes if n.type == "BSDF_PRINCIPLED"), None)
        if not out or not bsdf or not out.inputs["Surface"].links:
            continue
        trans_sock = bsdf.inputs.get("Transmission Weight")
        if not trans_sock or trans_sock.default_value < 0.5:
            continue
        if any(n.label == "Tower Cycles Glass Shadow" for n in nt.nodes):
            continue
        prev = out.inputs["Surface"].links[0].from_socket
        geom = nt.nodes.new("ShaderNodeNewGeometry")
        lp = nt.nodes.new("ShaderNodeLightPath")
        trans = nt.nodes.new("ShaderNodeBsdfTransparent")
        trans.inputs["Color"].default_value = (1.0, 1.0, 1.0, 1.0)
        mix_back = nt.nodes.new("ShaderNodeMixShader")
        nt.links.new(geom.outputs["Backfacing"], mix_back.inputs[0])
        nt.links.new(prev, mix_back.inputs[1])
        nt.links.new(trans.outputs[0], mix_back.inputs[2])
        mix_shadow = nt.nodes.new("ShaderNodeMixShader")
        mix_shadow.label = "Tower Cycles Glass Shadow"
        nt.links.new(lp.outputs["Is Shadow Ray"], mix_shadow.inputs[0])
        nt.links.new(mix_back.outputs[0], mix_shadow.inputs[1])
        nt.links.new(trans.outputs[0], mix_shadow.inputs[2])
        nt.links.new(mix_shadow.outputs[0], out.inputs["Surface"])


def upgrade_stack_glass_for_cycles():
    """Ensure imported one-way coated Stack glazing is backfacing- and shadow-transparent in Cycles."""
    for mat in bpy.data.materials:
        if not mat or not mat.use_nodes or not mat.name.startswith("Stack_Glass_"):
            continue
        nt = mat.node_tree
        out = next((n for n in nt.nodes if n.type == "OUTPUT_MATERIAL"), None)
        if not out or not out.inputs["Surface"].links:
            continue
        if "Inner" in mat.name:
            trans = nt.nodes.new("ShaderNodeBsdfTransparent")
            trans.inputs["Color"].default_value = (1.0, 1.0, 1.0, 1.0)
            nt.links.new(trans.outputs[0], out.inputs["Surface"])
            continue
        if any(n.label == "Stack Cycles One-Way Shadow" for n in nt.nodes):
            continue
        prev = out.inputs["Surface"].links[0].from_socket
        geom = nt.nodes.new("ShaderNodeNewGeometry")
        lp = nt.nodes.new("ShaderNodeLightPath")
        trans = nt.nodes.new("ShaderNodeBsdfTransparent")
        trans.inputs["Color"].default_value = (1.0, 1.0, 1.0, 1.0)
        mix_back = nt.nodes.new("ShaderNodeMixShader")
        nt.links.new(geom.outputs["Backfacing"], mix_back.inputs[0])
        nt.links.new(prev, mix_back.inputs[1])
        nt.links.new(trans.outputs[0], mix_back.inputs[2])
        mix_shadow = nt.nodes.new("ShaderNodeMixShader")
        mix_shadow.label = "Stack Cycles One-Way Shadow"
        nt.links.new(lp.outputs["Is Shadow Ray"], mix_shadow.inputs[0])
        nt.links.new(mix_back.outputs[0], mix_shadow.inputs[1])
        nt.links.new(trans.outputs[0], mix_shadow.inputs[2])
        nt.links.new(mix_shadow.outputs[0], out.inputs["Surface"])


def set_world_day(strength):
    world = bpy.data.worlds.new("CyclesSky")
    bpy.context.scene.world = world
    world.use_nodes = True
    nt = world.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputWorld")
    bg = nt.nodes.new("ShaderNodeBackground")
    sky = nt.nodes.new("ShaderNodeTexSky")
    sky.sky_type = "MULTIPLE_SCATTERING"
    sky.sun_elevation = math.radians(52.0)
    sky.sun_rotation = math.radians(200.0)
    sky.sun_disc = False
    for attr, value in (("altitude", 40.0), ("air_density", 1.0),
                        ("dust_density", 1.4), ("aerosol_density", 1.4)):
        if hasattr(sky, attr):
            setattr(sky, attr, value)
    bg.inputs["Strength"].default_value = strength
    nt.links.new(sky.outputs["Color"], bg.inputs["Color"])
    nt.links.new(bg.outputs["Background"], out.inputs["Surface"])


def set_world_blue():
    """Civil-twilight sky: sun 3.2 degrees below the horizon, purple horizon haze."""
    world = bpy.data.worlds.new("BlueHourSky")
    bpy.context.scene.world = world
    world.use_nodes = True
    nt = world.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputWorld")
    bg = nt.nodes.new("ShaderNodeBackground")
    tc = nt.nodes.new("ShaderNodeTexCoord")
    sep = nt.nodes.new("ShaderNodeSeparateXYZ")
    span = nt.nodes.new("ShaderNodeMapRange")
    span.inputs["From Min"].default_value = -1.0
    span.inputs["From Max"].default_value = 1.0
    span.inputs["To Min"].default_value = 0.0
    span.inputs["To Max"].default_value = 1.0
    ramp = nt.nodes.new("ShaderNodeValToRGB")
    stops = [
        (0.00, (0.20, 0.27, 0.56, 1.0)),
        (0.16, (0.12, 0.21, 0.48, 1.0)),
        (0.40, (0.045, 0.11, 0.34, 1.0)),
        (0.72, (0.018, 0.055, 0.22, 1.0)),
        (1.00, (0.010, 0.032, 0.15, 1.0)),
    ]
    els = ramp.color_ramp.elements
    while len(els) > 1:
        els.remove(els[-1])
    els[0].position, els[0].color = stops[0]
    for pos, color in stops[1:]:
        el = els.new(pos)
        el.color = color
    bg.inputs["Strength"].default_value = 2.2
    nt.links.new(tc.outputs["Generated"], sep.inputs["Vector"])
    nt.links.new(sep.outputs["Z"], span.inputs["Value"])
    nt.links.new(span.outputs["Result"], ramp.inputs["Fac"])
    nt.links.new(ramp.outputs["Color"], bg.inputs["Color"])
    nt.links.new(bg.outputs["Background"], out.inputs["Surface"])


def set_world_night():
    world = bpy.data.worlds.new("NightSky")
    bpy.context.scene.world = world
    world.use_nodes = True
    nt = world.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputWorld")
    bg = nt.nodes.new("ShaderNodeBackground")
    bg.inputs["Color"].default_value = (0.011, 0.016, 0.034, 1.0)
    bg.inputs["Strength"].default_value = 1.2
    nt.links.new(bg.outputs["Background"], out.inputs["Surface"])


def add_sun(direction, strength, color, angle_deg=0.6):
    sun = bpy.data.lights.new("Sun", type="SUN")
    sun.energy = strength
    sun.color = color
    sun.angle = math.radians(angle_deg)
    obj = bpy.data.objects.new("Sun", sun)
    bpy.context.collection.objects.link(obj)
    obj.rotation_euler = Vector(direction).normalized().to_track_quat("-Z", "Y").to_euler()
    return obj


def add_street_lights(data, watt, cam_pos=None):
    for i, light in enumerate(data["points"]):
        lamp = bpy.data.lights.new(f"StreetLight_{i}", type="POINT")
        lamp.energy = watt
        lamp.color = tuple(int(light["color"][k:k + 2], 16) / 255.0 for k in (0, 2, 4))
        lamp.shadow_soft_size = 0.18
        obj = bpy.data.objects.new(f"StreetLight_{i}", lamp)
        obj.location = to_blender(light["pos"])
        bpy.context.collection.objects.link(obj)

    # Also spawn warm Cycles lights under nearby residential lane streetlamps (`warm_lamp` meshes)
    # so Ikkodate lanes cast authentic warm night pools onto the asphalt, hedges, and houses!
    warm_objs = [
        o for o in bpy.data.objects
        if o.type == "MESH" and (o.name == "warm_lamp" or o.name.startswith("warm_lamp_"))
    ]
    if warm_objs and cam_pos is not None:
        existing = [to_blender(l["pos"]) for l in data["points"]]
        placed = []
        for warm_obj in warm_objs:
            me = warm_obj.data
            M = warm_obj.matrix_world
            for poly in me.polygons:
                c = M @ poly.center
                if c.z < 3.0 or c.z > 64.0:
                    continue
                if (c - cam_pos).length > 110.0:
                    continue
                if any((c - e).length < 4.0 for e in existing) or any((c - p).length < 4.0 for p in placed):
                    continue
                placed.append(c)
                lamp = bpy.data.lights.new(f"LaneLamp_{len(placed)}", type="POINT")
                lamp.energy = watt * 0.85
                lamp.color = (1.0, 0.78, 0.48)
                lamp.shadow_soft_size = 0.22
                obj = bpy.data.objects.new(f"LaneLamp_{len(placed)}", lamp)
                obj.location = Vector((c.x, c.y, c.z - 0.22))
                bpy.context.collection.objects.link(obj)


def add_house_podium_lights(mall_factor=1.0, blue_factor=0.0):
    """Restore physical Cycles area-light fill for every Highrise House podium,
    pilotis undercroft, and triumphal arch arcade (GLB exports omit Blender area lights).

    All lamps keep real Cycles shadows (`use_shadow = True`) so floor slabs block
    spill onto the sky-garden roof deck and outer stone pier faces, and disable
    camera/glossy/transmission visibility so only the starfield globes read directly.
    """
    if mall_factor <= 0.02:
        return
    house_roots = [
        o for o in bpy.data.objects
        if o.type == "EMPTY" and (o.name == "building_house" or o.name.startswith("placed_house_"))
    ]
    if not house_roots:
        return

    from mathutils import Matrix

    bpy.context.view_layer.update()
    sky_mult = lerp(1.0, 1.12, blue_factor) * mall_factor
    count = 0

    def spawn_area(parent_obj, name, local_mat, size_x, size_y, energy, color, spread_deg=155.0):
        nonlocal count
        data = bpy.data.lights.new(name, type="AREA")
        data.shape = "RECTANGLE"
        data.size = size_x
        data.size_y = size_y
        data.energy = energy * sky_mult
        data.color = color
        data.use_shadow = True
        if hasattr(data, "spread"):
            data.spread = math.radians(spread_deg)
        obj = bpy.data.objects.new(name, data)
        obj.parent = parent_obj
        obj.matrix_basis = local_mat
        obj.visible_camera = False
        obj.visible_glossy = False
        obj.visible_transmission = False
        bpy.context.collection.objects.link(obj)
        count += 1

    for r_idx, root in enumerate(house_roots):
        inv_root = root.matrix_world.inverted()
        # Locate Tower 1 (W=76 m) and Tower 2 (W=84 m) local frames from their Ceiling_Lights meshes.
        lobes = []
        for ch in root.children_recursive:
            if ch.type == "MESH" and ch.name.startswith("Ceiling_Lights"):
                local_m = inv_root @ ch.matrix_world
                xs = [v[0] for v in ch.bound_box]
                span_x = (max(xs) - min(xs)) if xs else 76.0
                lobes.append((span_x, local_m))
        if not lobes:
            lobes = [(76.0, Matrix.Identity(4))]
        lobes.sort(key=lambda item: item[0])

        # Build podium zones: each tower lobe + connecting bridge midpoint when two towers exist.
        podium_zones = []
        for idx, (span_x, local_m) in enumerate(lobes):
            mall_w = max(66.0, span_x - 2.0)
            podium_zones.append((f"lobe{idx}", local_m, mall_w, 36.0, 1.0))
        if len(lobes) >= 2:
            p0 = lobes[0][1].translation
            p1 = lobes[1][1].translation
            mid = (p0 + p1) * 0.5
            mid.z = 0.0
            bridge_yaw = math.atan2(p1.y - p0.y, p1.x - p0.x)
            bridge_m = Matrix.Translation(mid) @ Matrix.Rotation(bridge_yaw, 4, "Z")
            podium_zones.append(("bridge", bridge_m, 54.0, 36.0, 0.78))

        # 1. 3-storey glazed shopping mall (z = 8..14, 14..20, 20..26) + Pilotis undercroft (z = 0..8)
        for z_name, zone_m, sx, sy, w_scale in podium_zones:
            # Pilotis undercroft
            spawn_area(
                root, f"HousePodium_{r_idx}_{z_name}_pilotis_dn",
                zone_m @ Matrix.Translation((0.0, 0.0, 7.25)),
                sx, sy, 6200.0 * w_scale, (1.0, 0.85, 0.66), spread_deg=150.0,
            )
            spawn_area(
                root, f"HousePodium_{r_idx}_{z_name}_pilotis_up",
                zone_m @ Matrix.Translation((0.0, 0.0, 4.20)) @ Matrix.Rotation(math.pi, 4, "X"),
                sx, sy, 4200.0 * w_scale, (1.0, 0.87, 0.70), spread_deg=160.0,
            )
            # Three 6 m glazed shopping mall decks
            for fl, z0 in enumerate((8.0, 14.0, 20.0)):
                spawn_area(
                    root, f"HousePodium_{r_idx}_{z_name}_mall{fl}_dn",
                    zone_m @ Matrix.Translation((0.0, 0.0, z0 + 5.25)),
                    sx, sy, 9500.0 * w_scale, (1.0, 0.86, 0.68), spread_deg=150.0,
                )
                spawn_area(
                    root, f"HousePodium_{r_idx}_{z_name}_mall{fl}_up",
                    zone_m @ Matrix.Translation((0.0, 0.0, z0 + 3.20)) @ Matrix.Rotation(math.pi, 4, "X"),
                    sx, sy, 6800.0 * w_scale, (1.0, 0.88, 0.72), spread_deg=160.0,
                )

        # 2. Tower-base triumphal arch arcades (z = 26..38), inset cleanly inside outer stone piers
        for idx, (span_x, local_m) in enumerate(lobes):
            arc_w = max(62.0, span_x - 7.5)
            arc_d = 31.0
            spawn_area(
                root, f"HouseArcade_{r_idx}_t{idx}_up",
                local_m @ Matrix.Translation((0.0, 0.0, 31.8)) @ Matrix.Rotation(math.pi, 4, "X"),
                arc_w, arc_d, 7800.0, (1.0, 0.80, 0.56), spread_deg=160.0,
            )
            spawn_area(
                root, f"HouseArcade_{r_idx}_t{idx}_dn",
                local_m @ Matrix.Translation((0.0, 0.0, 35.4)),
                arc_w, arc_d, 5200.0, (1.0, 0.83, 0.62), spread_deg=145.0,
            )

    print(f"[cycles] spawned {count} Highrise House podium/arcade area lights")


def add_camera(view):
    cam = bpy.data.cameras.new("Camera")
    cam.sensor_width = 36.0
    if view.get("vertical_fov"):
        cam.sensor_fit = "VERTICAL"
        cam.angle = math.radians(view["fov"])
    else:
        cam.lens = 50.0
        cam.sensor_fit = "AUTO"
    cam.clip_start = 0.1
    cam.clip_end = 30000.0
    obj = bpy.data.objects.new("Camera", cam)
    bpy.context.collection.objects.link(obj)
    obj.location = to_blender(view["pos"])
    if view.get("dir") is not None:
        d = view["dir"]
        forward = Vector((d[0], -d[2], d[1])).normalized()
    else:
        forward = (to_blender(view["target"]) - obj.location).normalized()
    obj.rotation_euler = forward.to_track_quat("-Z", "Y").to_euler()
    bpy.context.scene.camera = obj
    return obj


def configure_render(samples, width, height):
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "GPU"
    scene.cycles.samples = samples
    scene.cycles.use_adaptive_sampling = True
    scene.cycles.adaptive_threshold = 0.02
    scene.cycles.use_denoising = True
    scene.cycles.denoiser = "OPENIMAGEDENOISE"
    if hasattr(scene.cycles, "denoising_input_passes"):
        scene.cycles.denoising_input_passes = "RGB_ALBEDO_NORMAL"
    scene.cycles.max_bounces = 10
    scene.cycles.diffuse_bounces = 4
    scene.cycles.glossy_bounces = 4
    scene.cycles.transmission_bounces = 10
    scene.cycles.transparent_max_bounces = 16
    scene.cycles.sample_clamp_indirect = 30.0
    scene.cycles.blur_glossy = 0.15
    scene.render.resolution_x = width
    scene.render.resolution_y = height
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGB"
    scene.render.film_transparent = False
    scene.view_settings.view_transform = "AgX"
    try:
        scene.view_settings.look = "AgX - Medium High Contrast"
    except TypeError:
        scene.view_settings.look = "None"

    # Metal GPU when available; otherwise Cycles falls back to CPU.
    prefs = bpy.context.preferences.addons.get("cycles")
    if prefs:
        try:
            prefs.preferences.compute_device_type = "METAL"
            prefs.preferences.get_devices()
            for dev in prefs.preferences.devices:
                dev.use = True
        except Exception as exc:  # noqa: BLE001 - optional backend
            print(f"[cycles] GPU setup skipped: {exc}")


def render_animation(scene, frames_dir, opts):
    scene.render.filepath = os.path.join(frames_dir, "frame_")
    print(f"[cycles] animating {opts['frames']} frames @ {opts['fps']}fps -> {frames_dir}", flush=True)
    bpy.ops.render.render(animation=True)


def base_is_fresh(model_id):
    base_blend = base_blend_path(model_id)
    if not os.path.exists(base_blend):
        return False
    base_mtime = os.path.getmtime(base_blend)
    for src in (STREET_GLB, model_asset(model_id), SCENE_JSON):
        if os.path.exists(src) and os.path.getmtime(src) > base_mtime:
            return False
    return True


def main():
    opts = argv()
    model_id = normalize_model_id(opts["model"])
    opts["model"] = model_id
    os.makedirs(OUT, exist_ok=True)
    if base_is_fresh(model_id):
        bpy.ops.wm.open_mainfile(filepath=base_blend_path(model_id))
    else:
        import_base(model_id)

    with open(SCENE_JSON) as fh:
        data = json.load(fh)
    scene = bpy.context.scene

    # Remove rig leftovers when re-running on the cached file.
    for obj in list(bpy.data.objects):
        if obj.type in {"LIGHT", "CAMERA"} and obj.name != "camera":
            bpy.data.objects.remove(obj, do_unlink=True)

    # Evaluate the canonical Web atmosphere (24h time-of-day + weather from `streets/atmosphere_spec.json`)
    hour = resolve_hour(opts["sky"], opts["hour"])
    atmo = evaluate_atmosphere(hour, weather=opts["weather"], intensity=opts["intensity"])
    interior_sky = "day" if atmo["glow_factor"] < 0.15 else ("blue" if atmo["blue_hour_factor"] > 0.3 else "night")

    # Upgrade 1F hollow storefronts to true 3D furnished rooms & upper/residential windows to GPU Interior Mapping
    upgrade_cycles_interiors(interior_sky)
    tower_materials = tower_material_names(model_id)
    if model_id == "stack":
        upgrade_stack_glass_for_cycles()
    else:
        upgrade_tower_glass_for_cycles(tower_materials)
    placements = opts["place"]
    if placements is None:
        placements = list(DEFAULT_PLACEMENTS) if model_id == DEFAULT_MODEL else []
    else:
        placements = [p for p in placements if p.strip().lower() not in {"", "none"}]
    if placements:
        tower_materials |= place_extra_models(placements)

    has_custom_cam = any(opts[k] is not None for k in ("pos", "target", "dir", "fov"))
    base_view = dict(VIEWS.get(opts["view"], VIEWS["street"]))
    if opts["pos"] is not None:
        base_view["pos"] = opts["pos"]
    if opts["target"] is not None:
        base_view["target"] = opts["target"]
        base_view.pop("dir", None)
    if opts["dir"] is not None:
        base_view["dir"] = opts["dir"]
    if opts["fov"] is not None:
        base_view["fov"] = opts["fov"]
        base_view["vertical_fov"] = True
    view_label = "custom" if (has_custom_cam and opts["view"] == "street") else opts["view"]

    cam_obj = add_camera(base_view)
    emissions = emission_materials()

    # Unified Web-matched exposure, sky dome, directional sun/moon, streetlamps, and emissives
    base_exposure = lerp(0.25 if (opts["cinematic"] or opts["anime"]) else 0.0, -1.0, smoothstep(atmo["sun_up_factor"], 0.15, 0.95))
    if atmo["weather"] in ("rain", "fog"):
        base_exposure += 0.15 * atmo["intensity"]
    scene.view_settings.exposure = base_exposure

    if opts["anime"]:
        set_world_anime_atmosphere(atmo, scene_exposure=base_exposure)
    else:
        set_world_web_atmosphere(atmo, scene_exposure=base_exposure)
    kd = atmo["key_dir_blender"]
    sun_energy = max(0.12, atmo["key_web_intensity"] * (1.22 if atmo["sun_elev_deg"] > -1.5 else 0.52))
    sun_angle = min(atmo["key_angle_deg"], 1.1) if (opts["anime"] and atmo["weather"] == "clear") else atmo["key_angle_deg"]
    add_sun((-kd[0], -kd[1], -kd[2]), sun_energy, atmo["key_color"], angle_deg=sun_angle)

    glow = atmo["glow_factor"]
    if glow > 0.04:
        lamp_watt = lerp(185.0, 260.0, atmo["blue_hour_factor"]) * glow
        add_street_lights(data, watt=lamp_watt, cam_pos=cam_obj.location)

    add_house_podium_lights(mall_factor=atmo["occupancy"]["mall"], blue_factor=atmo["blue_hour_factor"])
    street_scale = lerp(0.0045, 0.0062, atmo["blue_hour_factor"]) * glow
    tower_scale = (lerp(0.0016, 0.0018, atmo["blue_hour_factor"]) if model_id == "stack" else lerp(6.0, 7.2, atmo["blue_hour_factor"])) * max(glow, atmo["occupancy"]["office"])
    apply_emission(emissions, street_scale, tower_scale, atmo=atmo, sky=opts["sky"], tower_materials=tower_materials)

    default_samples = 48 if atmo["sun_up_factor"] > 0.7 and glow < 0.1 else (128 if atmo["blue_hour_factor"] > 0.3 else 96)
    samples = opts["samples"] or default_samples

    configure_render(samples, opts["width"], opts["height"])
    if opts["anime"]:
        eff_wetness = opts["wetness"] if opts["wetness"] is not None else atmo["wetness"]
        configure_anime_render(scene, cam_obj=cam_obj)
        enhance_cycles_anime_materials(
            atmo,
            skip_materials=tower_materials,
            wetness=eff_wetness,
            snow_cover=atmo["snow_cover"],
            cam_obj=cam_obj,
        )
        setup_anime_compositor(
            scene,
            atmo=atmo,
            scene_exposure=base_exposure,
            mist_strength=opts["mist"],
            bloom_strength=opts["bloom"],
            cam_obj=cam_obj,
        )
    elif opts["cinematic"]:
        eff_wetness = opts["wetness"] if opts["wetness"] is not None else atmo["wetness"]
        enhance_cycles_materials(wetness=eff_wetness, skip_materials=tower_materials, snow_cover=atmo["snow_cover"])
        configure_camera_optics(cam_obj, focus_dist=opts["focus_dist"], fstop=opts["fstop"])
        setup_compositor(scene, sky=opts["sky"], mist_strength=opts["mist"], bloom_strength=opts["bloom"], atmo=atmo)
    else:
        scene.view_settings.view_transform = "Khronos PBR Neutral"
        scene.view_settings.look = "None"

    sky_label = f"h{int(hour):02d}{int(round((hour % 1) * 60)):02d}" if opts["hour"] is not None else opts["sky"]
    default_tag = f"anime-{atmo['weather']}-{sky_label}" if opts["anime"] else f"{atmo['weather']}-{sky_label}"
    tag = opts["tag"] or default_tag
    if opts["tag"] is None and model_id != DEFAULT_MODEL:
        tag += f"-{model_id}"

    if opts["frames"] > 1:
        scene.render.use_persistent_data = True
        scene.cycles.use_animated_seed = False
        scene.cycles.use_adaptive_sampling = True
        scene.cycles.adaptive_threshold = 0.005
        scene.cycles.use_denoising = True
        scene.cycles.denoiser = "OPENIMAGEDENOISE"
        if hasattr(scene.cycles, "denoising_input_passes"):
            scene.cycles.denoising_input_passes = "RGB_ALBEDO_NORMAL"
        scene.cycles.pixel_filter_type = "BLACKMAN_HARRIS"
        scene.cycles.filter_width = 1.8
        scene.cycles.max_bounces = 8
        scene.cycles.diffuse_bounces = 3
        scene.cycles.glossy_bounces = 4
        scene.cycles.transmission_bounces = 8
        scene.cycles.sample_clamp_direct = 8.0
        scene.cycles.sample_clamp_indirect = 2.5
        scene.cycles.blur_glossy = 0.25
        frames_dir = os.path.join(OUT, f"frames-{tag}-{view_label}")
        os.makedirs(frames_dir, exist_ok=True)
        animate_camera_walk(
            cam_obj, frames=opts["frames"], fps=opts["fps"],
            glide_dist=opts["glide_dist"], truck_dist=opts["truck_dist"],
            motion_blur=True, shutter=0.50,
        )
        render_animation(scene, frames_dir, opts)
        ffmpeg = shutil.which("ffmpeg") or "/opt/homebrew/bin/ffmpeg"
        mp4_path = os.path.join(OUT, f"cycles-{tag}-{view_label}.mp4")
        if os.path.exists(ffmpeg) and os.path.exists(os.path.join(frames_dir, "frame_0001.png")):
            subprocess.run([
                ffmpeg, "-y", "-framerate", str(opts["fps"]),
                "-i", os.path.join(frames_dir, "frame_%04d.png"),
                "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "14", "-preset", "slow",
                "-movflags", "+faststart", mp4_path,
            ], check=True)
            print(f"[cycles] encoded video -> {mp4_path}", flush=True)
    else:
        scene.render.filepath = os.path.join(OUT, f"cycles-{tag}-{view_label}.png")
        print(f"[cycles] model={model_id} {tag} {opts['width']}x{opts['height']} {samples}spp -> {scene.render.filepath}")
        bpy.ops.render.render(write_still=True)


if __name__ == "__main__":
    main()
