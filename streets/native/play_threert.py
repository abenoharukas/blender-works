"""Launch the ThreeRT real-time interactive viewport (`threert-render play`).

Exports the street GLB (`--max-tier` 2 by default: the shop interiors and their lamps are tier 1/2;
`THREERT_LIVE_TIER=0|1` trades them away for load time), bundles `playground-street-live.ts`, stages
dequantized + nit-patched towers into a temporary `--assets` directory, and opens `threert-render play`.

    npm run street:rt:play
"""

import os
import shutil
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)

from render_threert import (
    GLTF_TRANSFORM,
    HOUSE_GLB,
    OUT,
    ROOT,
    THREERT_BIN,
    THREERT_ROOT,
    TOWER_GLB,
    _house_emissive_nits,
    _stack_emissive_nits,
    patch_emissives_to_nits,
)
from web_atmosphere import evaluate_atmosphere

LIVE_STREET_GLB = os.path.join(OUT, "playground_street_rt_live.glb")
LIVE_TS = os.path.join(HERE, "playground-street-live.ts")
LIVE_BUNDLE_JS = os.path.join(OUT, "playground-street-live.js")
EXPORT_SCRIPT = os.path.join(HERE, "export_street_glb.mjs")
BUNDLE_TOOL = os.path.join(THREERT_ROOT, "tools", "bundle-game.ts")


def _js_runtime():
    for candidate in ("bun", "/opt/homebrew/bin/bun", "node", "/opt/homebrew/bin/node"):
        if os.path.isabs(candidate) and os.path.exists(candidate):
            return candidate
        found = shutil.which(candidate)
        if found:
            return found
    raise RuntimeError("Neither bun nor node was found on PATH.")


def main():
    os.makedirs(OUT, exist_ok=True)
    runtime = _js_runtime()

    if not os.path.exists(LIVE_STREET_GLB):
        tier = os.environ.get("THREERT_LIVE_TIER", "2")
        print(f"[threert-live] exporting live street GLB (--max-tier {tier}) -> {LIVE_STREET_GLB}", flush=True)
        subprocess.run(
            [runtime, EXPORT_SCRIPT, "--max-tier", tier, "--out", LIVE_STREET_GLB],
            cwd=ROOT,
            check=True,
        )

    print(f"[threert-live] bundling {LIVE_TS} -> {LIVE_BUNDLE_JS}", flush=True)
    subprocess.run(
        [runtime, BUNDLE_TOOL, LIVE_TS, "-o", LIVE_BUNDLE_JS],
        cwd=ROOT,
        check=True,
    )

    atmo = evaluate_atmosphere(18.75, weather="clear", intensity=0.75)

    with tempfile.TemporaryDirectory(prefix="threert_live_") as tmpdir:
        assets_dir = os.path.join(tmpdir, "assets")
        os.makedirs(assets_dir, exist_ok=True)
        os.symlink(LIVE_STREET_GLB, os.path.join(assets_dir, "playground_street_rt_live.glb"))

        staged_tower = os.path.join(assets_dir, "the_stack_final.glb")
        subprocess.run([GLTF_TRANSFORM, "dequantize", TOWER_GLB, staged_tower], cwd=ROOT, check=True)
        patch_emissives_to_nits(staged_tower, atmo["occupancy"], _stack_emissive_nits)

        staged_house = os.path.join(assets_dir, "highrise_house_final.glb")
        subprocess.run([GLTF_TRANSFORM, "dequantize", HOUSE_GLB, staged_house], cwd=ROOT, check=True)
        patch_emissives_to_nits(staged_house, atmo["occupancy"], _house_emissive_nits)
        # Convert highrise_house refractive glass to fast alpha-blend for real-time 1-spp so interior lights pass straight through.
        import json as _json, struct as _struct
        with open(staged_house, "rb") as _fh:
            _d = _fh.read()
        _jlen = _struct.unpack_from("<I", _d, 12)[0]
        _gltf = _json.loads(_d[20:20 + _jlen].decode("utf-8"))
        _bin = _d[20 + _jlen + 8:]
        for _mat in _gltf.get("materials", []):
            if _mat.get("name") == "Glass_Web":
                _mat["alphaMode"] = "BLEND"
                _mat.setdefault("pbrMetallicRoughness", {})["baseColorFactor"] = [0.70, 0.82, 0.90, 0.16]
                _exts = dict(_mat.get("extensions") or {})
                _exts.pop("KHR_materials_transmission", None)
                if _exts:
                    _mat["extensions"] = _exts
                else:
                    _mat.pop("extensions", None)
        _jb = _json.dumps(_gltf, separators=(",", ":")).encode("utf-8")
        _pad = (4 - (len(_jb) % 4)) % 4
        if _pad:
            _jb += b" " * _pad
        _tot = 12 + 8 + len(_jb) + 8 + len(_bin)
        with open(staged_house, "wb") as _fh:
            _fh.write(
                _struct.pack("<III", 0x46546C67, 2, _tot)
                + _struct.pack("<II", len(_jb), 0x4E4F534A)
                + _jb
                + _struct.pack("<II", len(_bin), 0x004E4942)
                + _bin
            )

        print(f"[threert-live] launching {THREERT_BIN} play ...", flush=True)
        subprocess.run(
            [THREERT_BIN, "play", LIVE_BUNDLE_JS, "--assets", tmpdir],
            cwd=ROOT,
            check=True,
        )


if __name__ == "__main__":
    main()
