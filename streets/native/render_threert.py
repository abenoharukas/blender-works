"""Render the Playground street with ThreeRT (clear day / blue / night).

Shares 50 mm full-frame camera presets (`VIEWS`) and output naming
(`threert-<tag>-<view>.png`) with `streets/native/render_cycles.py`. Decodes the
single canonical `model_viewer/assets/the_stack.optimized.glb` into a temporary
directory with physical ThreeRT emissive nits so no duplicate GLBs are left on
disk.

    python3 streets/native/render_threert.py --sky blue --view street
    python3 streets/native/render_threert.py --sky night --view shotengai --tag clear-night-ev72
"""

import argparse
import json
import math
import os
import struct
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)
from web_atmosphere import TIME_PRESETS, WEATHER_MODES, evaluate_atmosphere, resolve_hour
ROOT = os.path.dirname(os.path.dirname(HERE))
OUT = os.path.join(HERE, "out")
STREET_GLB = os.path.join(OUT, "playground_street_rt.glb")
TOWER_GLB = os.path.join(ROOT, "model_viewer", "assets", "the_stack.optimized.glb")
HOUSE_GLB = os.path.join(ROOT, "model_viewer", "assets", "highrise_house.optimized.glb")
BUNDLE_JS = os.path.join(OUT, "playground-street.js")
THREERT_ROOT = os.environ.get("THREERT_ROOT", "/Users/raku/repos/others/ThreeRT")
THREERT_BIN = os.path.join(THREERT_ROOT, "renderer", "target", "release", "threert-render")
GLTF_TRANSFORM = os.path.join(ROOT, "node_modules", ".bin", "gltf-transform")

# Identical camera presets to `streets/native/render_cycles.py` (glTF Y-up metres).
VIEWS = {
    "street": {"pos": (14.2, 51.15, 556.0), "target": (0.0, 72.0, 60.0)},
    "stack_full": {"pos": (12.4, 52.85, 576.0), "target": (0.0, 152.0, 60.0)},
    "shotengai": {"pos": (15.4, 38.6, 448.0), "target": (-3.2, 26.5, 340.0)},
    "shotengai_walk": {"pos": (5.2, 30.3, 422.0), "target": (-2.2, 23.2, 352.0)},
    "ikkodate": {"pos": (38.0, 26.6, 380.0), "target": (108.0, 24.8, 372.0)},
}

SKY_HOURS = dict(TIME_PRESETS)

# Physical ThreeRT luminance (nits) for the unified Stack GLB emissive materials
# (diffused LED ceiling panels & mall atrium seen through coated curtain-wall glass).
STACK_EMISSIVE_NITS = {
    "Stack_Light_Warm_Web": 2400.0,
    "Stack_Light_Daylight_Web": 2000.0,
    "Stack_Mall_Glow_Web": 260.0,
    "Stack_Ceiling_Slab": 14.0,
}


def vfov_50mm_deg(width, height):
    """Vertical FOV (degrees) for a 50 mm lens on a 36 mm full-frame sensor
    (long edge = 36 mm, matching Blender `sensor_fit = AUTO`)."""
    sensor_h = 36.0 * (height / width) if width >= height else 36.0
    return math.degrees(2.0 * math.atan((sensor_h / 2.0) / 50.0))


# Per-sky occupancy fractions matching the 24h web skyscraper schedule:
# blue (18:45): ~63% offices, ~50% apartments, 100% mall
# night (22:30): ~36% overtime offices, ~44% apartments, 85% mall
STACK_OCCUPANCY = {
    "day": {"office": 0.0, "apartment": 0.0, "mall": 0.0, "garden": 0.0, "slab": 0.0},
    "blue": {"office": 0.63, "apartment": 0.50, "mall": 1.0, "garden": 1.0, "slab": 0.0},
    "night": {"office": 0.36, "apartment": 0.44, "mall": 0.85, "garden": 1.0, "slab": 0.0},
}


def _stack_circuit_group(name, prefix):
    if not name.startswith(prefix):
        return None
    tail = name[len(prefix):].split("_", 1)[0]
    return int(tail) if tail.isdigit() else None


def _stack_emissive_nits(name, occ):
    g_day = _stack_circuit_group(name, "Stack_Light_Daylight_G")
    if g_day is not None:
        rank = ((g_day * 19 + 7) % 32) / 32.0
        bright = 0.72 + 0.56 * (((g_day * 13 + 3) % 32) / 31.0)
        return STACK_EMISSIVE_NITS["Stack_Light_Daylight_Web"] * bright if rank < occ["office"] else 0.0
    g_warm = _stack_circuit_group(name, "Stack_Light_Warm_G")
    if g_warm is not None:
        rank = ((g_warm * 23 + 11) % 32) / 32.0
        bright = 0.70 + 0.60 * (((g_warm * 17 + 5) % 32) / 31.0)
        return STACK_EMISSIVE_NITS["Stack_Light_Warm_Web"] * bright if rank < occ["apartment"] else 0.0
    if name.startswith("Stack_Light_Warm"):
        return STACK_EMISSIVE_NITS["Stack_Light_Warm_Web"] * occ["garden"]
    if name.startswith("Stack_Light_Daylight"):
        return STACK_EMISSIVE_NITS["Stack_Light_Daylight_Web"] * occ["office"]
    if name.startswith("Stack_Mall_Glow"):
        return STACK_EMISSIVE_NITS["Stack_Mall_Glow_Web"] * occ["mall"]
    if name == "Stack_Ceiling_Slab":
        return STACK_EMISSIVE_NITS["Stack_Ceiling_Slab"] * occ["slab"]
    return None


HOUSE_EMISSIVE_NITS = {
    "CeilingLight_Warm_Web": 2400.0,
    "CeilingLight_Daylight_Web": 2000.0,
    "PodiumCeilingLight_Web": 450.0,
}


def _house_emissive_nits(name, occ):
    for prefix, a, b, c, d, base in (
        ("CeilingLight_Daylight_G", 19, 7, 13, 3, HOUSE_EMISSIVE_NITS["CeilingLight_Daylight_Web"]),
        ("CeilingLight_Warm_G", 23, 11, 17, 5, HOUSE_EMISSIVE_NITS["CeilingLight_Warm_Web"]),
    ):
        g = _stack_circuit_group(name, prefix)
        if g is not None:
            rank = ((g * a + b) % 32) / 32.0
            bright = 0.70 + 0.60 * (((g * c + d) % 32) / 31.0)
            return base * bright if rank < occ["apartment"] else 0.0
    if name.startswith("PodiumCeilingLight_"):
        return HOUSE_EMISSIVE_NITS["PodiumCeilingLight_Web"] * occ["mall"]
    return None


def patch_emissives_to_nits(glb_path, occ, nits_resolver=_stack_emissive_nits):
    """Apply physical ThreeRT nit strengths and grouped occupancy to a decoded GLB."""
    with open(glb_path, "rb") as fh:
        data = fh.read()
    j_len = struct.unpack_from("<I", data, 12)[0]
    gltf = json.loads(data[20:20 + j_len].decode("utf-8"))
    bin_chunk = data[20 + j_len + 8:]

    for mat in gltf.get("materials", []):
        name = mat.get("name", "")
        nits = nits_resolver(name, occ)
        if nits is not None:
            exts = dict(mat.get("extensions") or {})
            exts["KHR_materials_emissive_strength"] = {"emissiveStrength": nits}
            mat["extensions"] = exts
            if nits <= 0.0:
                mat["emissiveFactor"] = [0.0, 0.0, 0.0]

    j_bytes = json.dumps(gltf, separators=(",", ":")).encode("utf-8")
    pad = (4 - (len(j_bytes) % 4)) % 4
    if pad:
        j_bytes += b" " * pad
    total = 12 + 8 + len(j_bytes) + 8 + len(bin_chunk)
    out = (
        struct.pack("<III", 0x46546C67, 2, total)
        + struct.pack("<II", len(j_bytes), 0x4E4F534A)
        + j_bytes
        + struct.pack("<II", len(bin_chunk), 0x004E4942)
        + bin_chunk
    )
    with open(glb_path, "wb") as fh:
        fh.write(out)


def _parse_vec3(raw):
    parts = [float(v.strip()) for v in raw.split(",")]
    if len(parts) != 3:
        raise argparse.ArgumentTypeError(f"Expected 3 comma-separated floats, got '{raw}'")
    return tuple(parts)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--sky", choices=tuple(TIME_PRESETS.keys()), default="blue")
    parser.add_argument("--hour", type=float, default=None)
    parser.add_argument("--weather", choices=WEATHER_MODES, default="clear")
    parser.add_argument("--intensity", type=float, default=0.75)
    parser.add_argument("--view", choices=tuple(VIEWS.keys()), default="street")
    parser.add_argument("--samples", "--spp", dest="samples", type=int, default=128)
    parser.add_argument("--width", type=int, default=1920)
    parser.add_argument("--height", type=int, default=1080)
    parser.add_argument("--tag", default=None)
    parser.add_argument("--pos", type=_parse_vec3, default=None)
    parser.add_argument("--target", type=_parse_vec3, default=None)
    parser.add_argument("--dir", dest="direction", type=_parse_vec3, default=None)
    parser.add_argument("--fov", type=float, default=None)
    parser.add_argument("--no-bundle", action="store_true")
    args = parser.parse_args()

    os.makedirs(OUT, exist_ok=True)
    if not args.no_bundle:
        subprocess.run(["npm", "run", "street:rt:bundle"], cwd=ROOT, check=True)

    has_custom_cam = any(v is not None for v in (args.pos, args.target, args.direction, args.fov))
    view = VIEWS[args.view]
    pos = list(args.pos if args.pos is not None else view["pos"])
    if args.direction is not None:
        dx, dy, dz = args.direction
        mag = math.sqrt(dx * dx + dy * dy + dz * dz) or 1.0
        target = [pos[0] + (dx / mag) * 100.0, pos[1] + (dy / mag) * 100.0, pos[2] + (dz / mag) * 100.0]
    elif args.target is not None:
        target = list(args.target)
    else:
        target = list(view["target"])
    fov = round(args.fov, 4) if args.fov is not None else round(vfov_50mm_deg(args.width, args.height), 4)
    view_label = "custom" if (has_custom_cam and args.view == "street") else args.view

    hour = resolve_hour(args.sky, args.hour)
    atmo = evaluate_atmosphere(hour, weather=args.weather, intensity=args.intensity)
    sky_label = f"h{int(hour):02d}{int(round((hour % 1) * 60)):02d}" if args.hour is not None else args.sky
    tag = args.tag or f"{args.weather}-{sky_label}"
    out_png = os.path.join(OUT, f"threert-{tag}-{view_label}.png")
    out_json = os.path.join(OUT, f"threert-{tag}-{view_label}.json")
    camera = {
        "position": pos,
        "target": target,
        "fov": fov,
    }
    state = {
        "hour": hour,
        "hourSeq": 1,
        "playing": False,
        "speed": 1,
        "weather": args.weather,
        "view": args.view if args.view in ("street", "shotengai", "ikkodate", "overview") else "street",
        "viewSeq": 0,
    }

    with tempfile.TemporaryDirectory(prefix="threert_stage_") as tmpdir:
        assets_dir = os.path.join(tmpdir, "assets")
        os.makedirs(assets_dir, exist_ok=True)
        os.symlink(STREET_GLB, os.path.join(assets_dir, "playground_street_rt.glb"))
        staged_tower = os.path.join(assets_dir, "the_stack_final.glb")
        subprocess.run(
            [GLTF_TRANSFORM, "dequantize", TOWER_GLB, staged_tower],
            cwd=ROOT,
            check=True,
        )
        patch_emissives_to_nits(staged_tower, atmo["occupancy"], _stack_emissive_nits)

        staged_house = os.path.join(assets_dir, "highrise_house_final.glb")
        subprocess.run(
            [GLTF_TRANSFORM, "dequantize", HOUSE_GLB, staged_house],
            cwd=ROOT,
            check=True,
        )
        patch_emissives_to_nits(staged_house, atmo["occupancy"], _house_emissive_nits)

        state_path = os.path.join(tmpdir, "state.json")
        with open(state_path, "w", encoding="utf-8") as fh:
            json.dump(state, fh)

        cmd = [
            THREERT_BIN,
            "render",
            BUNDLE_JS,
            "-o",
            out_png,
            "--assets",
            tmpdir,
            "--state",
            state_path,
            "--camera",
            json.dumps(camera),
            "--width",
            str(args.width),
            "--height",
            str(args.height),
            "--spp",
            str(args.samples),
            "--stats",
            out_json,
        ]
        print(
            f"[threert] {tag} {args.width}x{args.height} {args.samples}spp "
            f"fov={camera['fov']} -> {out_png}",
            flush=True,
        )
        subprocess.run(cmd, cwd=ROOT, check=True)


if __name__ == "__main__":
    main()
