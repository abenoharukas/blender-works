"""ComfyUI Custom Nodes for Procedural Japanese Town Authoring (`blender-works`).

Provides modular urban-design nodes that assemble a canonical `TownSpec` dictionary
shared identically with `streets/web/town-spec.js`, `streets/web/street.js`,
`streets/native/export_street_glb.mjs`, `render_threert.py`, and `render_cycles.py`.
"""

from __future__ import annotations

import copy
import json
import math
import subprocess
import sys
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

COMFY_DIR = Path(__file__).resolve().parent
STREETS_DIR = COMFY_DIR.parent
REPO_ROOT = STREETS_DIR.parent
NATIVE_DIR = STREETS_DIR / "native"
NATIVE_OUT_DIR = NATIVE_DIR / "out"

CATEGORY_MAIN = "BlenderWorks/Town"
CATEGORY_IO = "BlenderWorks/Town/Output"

PLOT_CHOICES = [
    "0: A1 (Main Plaza 0, 60)",
    "1: A2 (West -330, 60)",
    "2: A3 (East 330, 60)",
    "3: B1 (-330, -280)",
    "4: B2 (0, -280)",
    "5: B3 (330, -280)",
    "6: C1 (-330, -620)",
    "7: C2 (0, -620)",
    "8: C3 (330, -620)",
]

MODEL_CHOICES = ["stack", "abeno", "pompidou", "house", "office", "none"]
PROMENADE_MODES = ["dotonbori", "retail", "yokocho", "none"]
WEATHER_CHOICES = ["clear", "cloudy", "rain", "snow", "fog"]
PRESET_CHOICES = ["street", "shotengai", "mall", "overview", "custom"]

DEFAULT_TOWN_SPEC: Dict[str, Any] = {
    "version": 1,
    "name": "Suzuran Hillside Town",
    "seed": 0x5A7C19,  # 5930009
    "terrain": {
        "toeZ": 136.0,
        "crestZ": 588.0,
        "peakY": 54.0,
        "undulationScale": 1.0,
        "ridgeGroves": True,
    },
    "roads": {
        "promenadeWidth": 4.8,
        "sidewalkWidth": 2.3,
        "promenadeWalkRenderWidth": 2.75,
        "promenadeFrom": 136.0,
        "promenadeTo": 596.0,
        "promenadeAmp": 17.0,
        "promenadeFreq": 1.84,
        "secondaryCurveScale": 1.0,
        "ewCurveScale": 1.0,
        "ewCrossZs": [144.0, 232.0, 324.0, 436.0, 526.0, 594.0],
        "northEwZs": [-122.0, -198.0, -362.0, -452.0, -538.0, -714.0],
        "nsAvenueXs": [-600.0, -460.0, -182.0, 182.0, 460.0, 600.0],
        "archZs": [514.0, 240.0],
        "roadCars": True,
    },
    "commercial": {
        "enabled": True,
        "promenadeMode": "dotonbori",
        "sideCommercial": True,
        "storeyOffset": 0,
        "lanternGarland": True,
        "garlandFrom": 336.0,
        "garlandTo": 424.0,
        "utilityPoles": True,
        "vendingCorners": True,
    },
    "residential": {
        "enabled": True,
        "lowlandEnabled": True,
        "lanePitch": 28.5,
        "pocketParkProb": 0.14,
        "lotWidthMin": 9.6,
        "lotWidthSpan": 3.0,
    },
    "plots": {
        "placements": [
            {"plot": 0, "model": "stack", "yawDeg": 180.0},
        ],
    },
    "atmosphere": {
        "hour": 22.5,
        "weather": "clear",
        "intensity": 0.75,
        "playing": False,
        "speed": 1.0,
    },
    "camera": {
        "preset": "street",
        "focalMm": 50.0,
        "usePhysicalLens": False,
        "position": None,
        "target": None,
    },
}

_LATEST_TOWN_SPEC: Dict[str, Any] = copy.deepcopy(DEFAULT_TOWN_SPEC)


def get_latest_town_spec() -> Dict[str, Any]:
    return copy.deepcopy(_LATEST_TOWN_SPEC)


def set_latest_town_spec(spec: Dict[str, Any]) -> Dict[str, Any]:
    global _LATEST_TOWN_SPEC
    _LATEST_TOWN_SPEC = copy.deepcopy(spec)
    return _LATEST_TOWN_SPEC


def _parse_float_list(raw: str, fallback: List[float]) -> List[float]:
    if not isinstance(raw, str) or not raw.strip():
        return list(fallback)
    out: List[float] = []
    for part in raw.split(","):
        part = part.strip()
        if not part:
            continue
        try:
            val = float(part)
            if math.isfinite(val):
                out.append(val)
        except ValueError:
            continue
    return out if out else list(fallback)


def _parse_vec3(raw: str) -> Optional[List[float]]:
    vals = _parse_float_list(raw, [])
    if len(vals) >= 3:
        return [round(vals[0], 3), round(vals[1], 3), round(vals[2], 3)]
    return None


def _parse_plot_index(choice: str) -> int:
    if isinstance(choice, int):
        return max(0, min(8, choice))
    prefix = str(choice).split(":", 1)[0].strip()
    try:
        return max(0, min(8, int(prefix)))
    except ValueError:
        return 0


class BW_TerrainField:
    """Sculpts the ~50 m southern hillside & northern flat basin topography."""

    @classmethod
    def INPUT_TYPES(cls) -> Dict[str, Any]:
        return {
            "required": {
                "toe_z": ("FLOAT", {"default": 136.0, "min": 40.0, "max": 320.0, "step": 2.0}),
                "crest_z": ("FLOAT", {"default": 588.0, "min": 260.0, "max": 900.0, "step": 4.0}),
                "peak_y": ("FLOAT", {"default": 54.0, "min": 0.0, "max": 140.0, "step": 1.0}),
                "undulation_scale": ("FLOAT", {"default": 1.0, "min": 0.0, "max": 3.0, "step": 0.05}),
                "ridge_groves": ("BOOLEAN", {"default": True}),
            }
        }

    RETURN_TYPES = ("BW_TERRAIN",)
    RETURN_NAMES = ("terrain",)
    FUNCTION = "build"
    CATEGORY = CATEGORY_MAIN

    def build(
        self,
        toe_z: float,
        crest_z: float,
        peak_y: float,
        undulation_scale: float,
        ridge_groves: bool,
    ) -> Tuple[Dict[str, Any]]:
        safe_crest = max(toe_z + 120.0, crest_z)
        return (
            {
                "toeZ": round(float(toe_z), 2),
                "crestZ": round(float(safe_crest), 2),
                "peakY": round(float(peak_y), 2),
                "undulationScale": round(float(undulation_scale), 3),
                "ridgeGroves": bool(ridge_groves),
            },
        )


class BW_RoadNetwork:
    """Configures the winding S-curve Shotengai boulevard, secondary avenues & arches."""

    @classmethod
    def INPUT_TYPES(cls) -> Dict[str, Any]:
        return {
            "required": {
                "promenade_width": ("FLOAT", {"default": 4.8, "min": 3.2, "max": 8.0, "step": 0.1}),
                "sidewalk_width": ("FLOAT", {"default": 2.3, "min": 1.5, "max": 4.5, "step": 0.1}),
                "promenade_from": ("FLOAT", {"default": 136.0, "min": 60.0, "max": 360.0, "step": 2.0}),
                "promenade_to": ("FLOAT", {"default": 596.0, "min": 240.0, "max": 820.0, "step": 2.0}),
                "promenade_amp": ("FLOAT", {"default": 17.0, "min": 0.0, "max": 42.0, "step": 0.5}),
                "promenade_freq": ("FLOAT", {"default": 1.84, "min": 0.4, "max": 3.6, "step": 0.04}),
                "secondary_curve_scale": ("FLOAT", {"default": 1.0, "min": 0.0, "max": 2.2, "step": 0.05}),
                "ew_curve_scale": ("FLOAT", {"default": 1.0, "min": 0.0, "max": 2.2, "step": 0.05}),
                "arch_zs": ("STRING", {"default": "514, 240", "multiline": False}),
                "road_cars": ("BOOLEAN", {"default": True}),
            }
        }

    RETURN_TYPES = ("BW_ROADS",)
    RETURN_NAMES = ("roads",)
    FUNCTION = "build"
    CATEGORY = CATEGORY_MAIN

    def build(
        self,
        promenade_width: float,
        sidewalk_width: float,
        promenade_from: float,
        promenade_to: float,
        promenade_amp: float,
        promenade_freq: float,
        secondary_curve_scale: float,
        ew_curve_scale: float,
        arch_zs: str,
        road_cars: bool,
    ) -> Tuple[Dict[str, Any]]:
        safe_to = max(promenade_from + 80.0, promenade_to)
        return (
            {
                "promenadeWidth": round(float(promenade_width), 2),
                "sidewalkWidth": round(float(sidewalk_width), 2),
                "promenadeWalkRenderWidth": round(max(1.6, float(sidewalk_width) + 0.45), 2),
                "promenadeFrom": round(float(promenade_from), 2),
                "promenadeTo": round(float(safe_to), 2),
                "promenadeAmp": round(float(promenade_amp), 2),
                "promenadeFreq": round(float(promenade_freq), 3),
                "secondaryCurveScale": round(float(secondary_curve_scale), 3),
                "ewCurveScale": round(float(ew_curve_scale), 3),
                "ewCrossZs": list(DEFAULT_TOWN_SPEC["roads"]["ewCrossZs"]),
                "northEwZs": list(DEFAULT_TOWN_SPEC["roads"]["northEwZs"]),
                "nsAvenueXs": list(DEFAULT_TOWN_SPEC["roads"]["nsAvenueXs"]),
                "archZs": _parse_float_list(arch_zs, [514.0, 240.0]),
                "roadCars": bool(road_cars),
            },
        )


class BW_CommercialDistrict:
    """Configures Shotengai Dotonbori flagships, Yokocho bar alleys, lanterns & poles."""

    @classmethod
    def INPUT_TYPES(cls) -> Dict[str, Any]:
        return {
            "required": {
                "enabled": ("BOOLEAN", {"default": True}),
                "promenade_mode": (PROMENADE_MODES, {"default": "dotonbori"}),
                "side_commercial": ("BOOLEAN", {"default": True}),
                "storey_offset": ("INT", {"default": 0, "min": -2, "max": 2, "step": 1}),
                "lantern_garland": ("BOOLEAN", {"default": True}),
                "garland_from": ("FLOAT", {"default": 336.0, "min": 150.0, "max": 580.0, "step": 4.0}),
                "garland_to": ("FLOAT", {"default": 424.0, "min": 160.0, "max": 590.0, "step": 4.0}),
                "utility_poles": ("BOOLEAN", {"default": True}),
                "vending_corners": ("BOOLEAN", {"default": True}),
            }
        }

    RETURN_TYPES = ("BW_COMMERCIAL",)
    RETURN_NAMES = ("commercial",)
    FUNCTION = "build"
    CATEGORY = CATEGORY_MAIN

    def build(
        self,
        enabled: bool,
        promenade_mode: str,
        side_commercial: bool,
        storey_offset: int,
        lantern_garland: bool,
        garland_from: float,
        garland_to: float,
        utility_poles: bool,
        vending_corners: bool,
    ) -> Tuple[Dict[str, Any]]:
        return (
            {
                "enabled": bool(enabled),
                "promenadeMode": str(promenade_mode),
                "sideCommercial": bool(side_commercial),
                "storeyOffset": int(storey_offset),
                "lanternGarland": bool(lantern_garland),
                "garlandFrom": round(float(garland_from), 1),
                "garlandTo": round(float(garland_to), 1),
                "utilityPoles": bool(utility_poles),
                "vendingCorners": bool(vending_corners),
            },
        )


class BW_ResidentialDistrict:
    """Configures terraced Japanese Ikkodate detached-house blocks & pocket green parks."""

    @classmethod
    def INPUT_TYPES(cls) -> Dict[str, Any]:
        return {
            "required": {
                "enabled": ("BOOLEAN", {"default": True}),
                "lowland_enabled": ("BOOLEAN", {"default": True}),
                "lane_pitch": ("FLOAT", {"default": 28.5, "min": 18.0, "max": 48.0, "step": 0.5}),
                "pocket_park_prob": ("FLOAT", {"default": 0.14, "min": 0.0, "max": 0.75, "step": 0.02}),
                "lot_width_min": ("FLOAT", {"default": 9.6, "min": 6.8, "max": 15.0, "step": 0.2}),
                "lot_width_span": ("FLOAT", {"default": 3.0, "min": 0.5, "max": 6.0, "step": 0.2}),
            }
        }

    RETURN_TYPES = ("BW_RESIDENTIAL",)
    RETURN_NAMES = ("residential",)
    FUNCTION = "build"
    CATEGORY = CATEGORY_MAIN

    def build(
        self,
        enabled: bool,
        lowland_enabled: bool,
        lane_pitch: float,
        pocket_park_prob: float,
        lot_width_min: float,
        lot_width_span: float,
    ) -> Tuple[Dict[str, Any]]:
        return (
            {
                "enabled": bool(enabled),
                "lowlandEnabled": bool(lowland_enabled),
                "lanePitch": round(float(lane_pitch), 2),
                "pocketParkProb": round(float(pocket_park_prob), 3),
                "lotWidthMin": round(float(lot_width_min), 2),
                "lotWidthSpan": round(float(lot_width_span), 2),
            },
        )


class BW_HeroPlotPlacement:
    """Places one of the 5 architectural studies onto lowland civic plots A1..C3 (chainable)."""

    @classmethod
    def INPUT_TYPES(cls) -> Dict[str, Any]:
        return {
            "required": {
                "plot": (PLOT_CHOICES, {"default": PLOT_CHOICES[0]}),
                "model": (MODEL_CHOICES, {"default": "stack"}),
                "yaw_deg": ("FLOAT", {"default": 180.0, "min": -360.0, "max": 360.0, "step": 5.0}),
            },
            "optional": {
                "prev_plots": ("BW_PLOTS",),
            },
        }

    RETURN_TYPES = ("BW_PLOTS",)
    RETURN_NAMES = ("plots",)
    FUNCTION = "build"
    CATEGORY = CATEGORY_MAIN

    def build(
        self,
        plot: str,
        model: str,
        yaw_deg: float,
        prev_plots: Optional[Dict[str, Any]] = None,
    ) -> Tuple[Dict[str, Any]]:
        placements: List[Dict[str, Any]] = []
        if isinstance(prev_plots, dict) and isinstance(prev_plots.get("placements"), list):
            placements = [dict(item) for item in prev_plots["placements"]]

        plot_idx = _parse_plot_index(plot)
        placements = [p for p in placements if p.get("plot") != plot_idx]
        if model != "none":
            placements.append(
                {
                    "plot": plot_idx,
                    "model": str(model),
                    "yawDeg": round(float(yaw_deg), 2),
                }
            )
        placements.sort(key=lambda item: int(item.get("plot", 0)))
        return ({"placements": placements},)


class BW_AtmosphereCamera:
    """Controls 24h solar/urban lighting, weather simulation & 50mm street camera framing."""

    @classmethod
    def INPUT_TYPES(cls) -> Dict[str, Any]:
        return {
            "required": {
                "hour": ("FLOAT", {"default": 22.5, "min": 0.0, "max": 24.0, "step": 0.15}),
                "weather": (WEATHER_CHOICES, {"default": "clear"}),
                "intensity": ("FLOAT", {"default": 0.75, "min": 0.15, "max": 1.0, "step": 0.05}),
                "preset": (PRESET_CHOICES, {"default": "street"}),
                "focal_mm": ("FLOAT", {"default": 50.0, "min": 18.0, "max": 135.0, "step": 1.0}),
                "use_physical_lens": ("BOOLEAN", {"default": False}),
                "custom_pos": ("STRING", {"default": "14.2, 51.15, 556.0", "multiline": False}),
                "custom_target": ("STRING", {"default": "0.0, 112.0, 60.0", "multiline": False}),
            }
        }

    RETURN_TYPES = ("BW_ATMOS_CAM",)
    RETURN_NAMES = ("atmosphere_camera",)
    FUNCTION = "build"
    CATEGORY = CATEGORY_MAIN

    def build(
        self,
        hour: float,
        weather: str,
        intensity: float,
        preset: str,
        focal_mm: float,
        use_physical_lens: bool,
        custom_pos: str,
        custom_target: str,
    ) -> Tuple[Dict[str, Any]]:
        pos = _parse_vec3(custom_pos) if preset == "custom" else None
        target = _parse_vec3(custom_target) if preset == "custom" else None
        return (
            {
                "atmosphere": {
                    "hour": round(float(hour) % 24.0, 2),
                    "weather": str(weather),
                    "intensity": round(float(intensity), 3),
                    "playing": False,
                    "speed": 1.0,
                },
                "camera": {
                    "preset": str(preset),
                    "focalMm": round(float(focal_mm), 1),
                    "usePhysicalLens": bool(use_physical_lens),
                    "position": pos,
                    "target": target,
                },
            },
        )


class BW_TownAssembler:
    """Combines terrain, roads, districts, hero plots & atmosphere into a `TownSpec`."""

    @classmethod
    def INPUT_TYPES(cls) -> Dict[str, Any]:
        return {
            "required": {
                "name": ("STRING", {"default": "Suzuran Hillside Town", "multiline": False}),
                "town_seed": ("INT", {"default": 5930009, "min": 0, "max": 4294967295}),
            },
            "optional": {
                "terrain": ("BW_TERRAIN",),
                "roads": ("BW_ROADS",),
                "commercial": ("BW_COMMERCIAL",),
                "residential": ("BW_RESIDENTIAL",),
                "plots": ("BW_PLOTS",),
                "atmosphere_camera": ("BW_ATMOS_CAM",),
            },
        }

    RETURN_TYPES = ("BW_TOWN_SPEC", "STRING")
    RETURN_NAMES = ("town_spec", "spec_json")
    FUNCTION = "assemble"
    OUTPUT_NODE = True
    CATEGORY = CATEGORY_MAIN

    def assemble(
        self,
        name: str,
        town_seed: int,
        terrain: Optional[Dict[str, Any]] = None,
        roads: Optional[Dict[str, Any]] = None,
        commercial: Optional[Dict[str, Any]] = None,
        residential: Optional[Dict[str, Any]] = None,
        plots: Optional[Dict[str, Any]] = None,
        atmosphere_camera: Optional[Dict[str, Any]] = None,
    ) -> Dict[str, Any]:
        spec = copy.deepcopy(DEFAULT_TOWN_SPEC)
        spec["name"] = (name or "Suzuran Hillside Town").strip()
        spec["seed"] = int(town_seed) & 0xFFFFFFFF

        if isinstance(terrain, dict):
            spec["terrain"].update(terrain)
        if isinstance(roads, dict):
            spec["roads"].update(roads)
        if isinstance(commercial, dict):
            spec["commercial"].update(commercial)
        if isinstance(residential, dict):
            spec["residential"].update(residential)
        if isinstance(plots, dict) and "placements" in plots:
            spec["plots"]["placements"] = copy.deepcopy(plots["placements"])
        if isinstance(atmosphere_camera, dict):
            if isinstance(atmosphere_camera.get("atmosphere"), dict):
                spec["atmosphere"].update(atmosphere_camera["atmosphere"])
            if isinstance(atmosphere_camera.get("camera"), dict):
                spec["camera"].update(atmosphere_camera["camera"])

        # Keep toe/crest & promenade bounds self-consistent
        spec["terrain"]["crestZ"] = max(
            spec["terrain"]["toeZ"] + 120.0,
            spec["terrain"]["crestZ"],
        )
        spec["roads"]["promenadeTo"] = max(
            spec["roads"]["promenadeFrom"] + 80.0,
            spec["roads"]["promenadeTo"],
        )

        set_latest_town_spec(spec)
        spec_json = json.dumps(spec, ensure_ascii=False, indent=2)
        return {
            "ui": {"town_spec": [spec]},
            "result": (spec, spec_json),
        }


class BW_TownViewport3D:
    """Publishes the assembled `TownSpec` for preview in a separate 3D browser tab."""

    @classmethod
    def INPUT_TYPES(cls) -> Dict[str, Any]:
        return {
            "required": {
                "town_spec": ("BW_TOWN_SPEC",),
            }
        }

    RETURN_TYPES = ()
    FUNCTION = "preview"
    OUTPUT_NODE = True
    CATEGORY = CATEGORY_IO

    def preview(self, town_spec: Dict[str, Any]) -> Dict[str, Any]:
        set_latest_town_spec(town_spec)
        return {"ui": {"town_spec": [town_spec]}}


class BW_ExportStreetGLB:
    """Exports a `TownSpec` to a standalone glTF binary (`.glb`) via `export_street_glb.mjs`."""

    @classmethod
    def INPUT_TYPES(cls) -> Dict[str, Any]:
        return {
            "required": {
                "town_spec": ("BW_TOWN_SPEC",),
                "output_name": ("STRING", {"default": "playground_street_rt.glb", "multiline": False}),
            }
        }

    RETURN_TYPES = ("STRING",)
    RETURN_NAMES = ("glb_path",)
    FUNCTION = "export_glb"
    OUTPUT_NODE = True
    CATEGORY = CATEGORY_IO

    def export_glb(self, town_spec: Dict[str, Any], output_name: str) -> Dict[str, Any]:
        NATIVE_OUT_DIR.mkdir(parents=True, exist_ok=True)
        safe_name = Path(output_name.strip() or "playground_street_rt.glb").name
        if not safe_name.endswith(".glb"):
            safe_name += ".glb"
        out_glb = NATIVE_OUT_DIR / safe_name
        spec_file = NATIVE_OUT_DIR / f"{out_glb.stem}.spec.json"
        spec_file.write_text(json.dumps(town_spec, ensure_ascii=False, indent=2), encoding="utf-8")

        cmd = [
            "node",
            str(NATIVE_DIR / "export_street_glb.mjs"),
            "--spec",
            str(spec_file),
            "--out",
            str(out_glb),
        ]
        subprocess.run(cmd, cwd=str(REPO_ROOT), check=True)
        return {
            "ui": {"glb_path": [str(out_glb)]},
            "result": (str(out_glb),),
        }


def _hour_to_sky_mode(hour: float) -> str:
    h = hour % 24.0
    if 7.0 <= h < 17.5:
        return "day"
    if (5.5 <= h < 7.0) or (17.5 <= h < 19.8):
        return "blue"
    return "night"


def _focal_mm_to_vfov_deg(focal_mm: float, width: int, height: int) -> float:
    aspect = max(0.05, float(width) / max(1.0, float(height)))
    sensor_h = 36.0 / aspect if aspect >= 1.0 else 36.0
    return math.degrees(2.0 * math.atan((sensor_h * 0.5) / max(10.0, float(focal_mm))))


class BW_OfflineRender:
    """Runs offline path-tracing (`ThreeRT` or `Blender Cycles`) and outputs a ComfyUI `IMAGE`."""

    @classmethod
    def INPUT_TYPES(cls) -> Dict[str, Any]:
        return {
            "required": {
                "town_spec": ("BW_TOWN_SPEC",),
                "engine": (["threert", "cycles"], {"default": "threert"}),
                "samples": ("INT", {"default": 64, "min": 4, "max": 2048, "step": 4}),
                "width": ("INT", {"default": 1600, "min": 320, "max": 3840, "step": 16}),
                "height": ("INT", {"default": 900, "min": 240, "max": 2160, "step": 16}),
                "export_street_first": ("BOOLEAN", {"default": True}),
                "tag": ("STRING", {"default": "comfy", "multiline": False}),
            }
        }

    RETURN_TYPES = ("IMAGE", "STRING")
    RETURN_NAMES = ("image", "png_path")
    FUNCTION = "render"
    OUTPUT_NODE = True
    CATEGORY = CATEGORY_IO

    def render(
        self,
        town_spec: Dict[str, Any],
        engine: str,
        samples: int,
        width: int,
        height: int,
        export_street_first: bool,
        tag: str,
    ) -> Tuple[Any, str]:
        NATIVE_OUT_DIR.mkdir(parents=True, exist_ok=True)
        if export_street_first:
            spec_file = NATIVE_OUT_DIR / "playground_street_rt.spec.json"
            spec_file.write_text(json.dumps(town_spec, ensure_ascii=False, indent=2), encoding="utf-8")
            subprocess.run(
                [
                    "node",
                    str(NATIVE_DIR / "export_street_glb.mjs"),
                    "--spec",
                    str(spec_file),
                ],
                cwd=str(REPO_ROOT),
                check=True,
            )

        atmos = town_spec.get("atmosphere", {})
        cam = town_spec.get("camera", {})
        sky = _hour_to_sky_mode(float(atmos.get("hour", 22.5)))
        focal_mm = float(cam.get("focalMm", 50.0))
        vfov = _focal_mm_to_vfov_deg(focal_mm, width, height)
        safe_tag = "".join(ch for ch in (tag or "comfy") if ch.isalnum() or ch in "-_") or "comfy"

        preset = str(cam.get("preset", "street"))
        view_map = {
            "street": "street",
            "shotengai": "shotengai",
            "mall": "shotengai_walk",
            "overview": "stack_full",
        }
        cli_view = view_map.get(preset, "street")

        venv_py = REPO_ROOT / ".venv" / "bin" / "python"
        py_bin = str(venv_py) if venv_py.exists() else sys.executable
        script = NATIVE_DIR / ("render_cycles.py" if engine == "cycles" else "render_threert.py")

        cmd: List[str] = [
            py_bin,
            str(script),
            "--sky",
            sky,
            "--view",
            cli_view,
            "--samples",
            str(int(samples)),
            "--width",
            str(int(width)),
            "--height",
            str(int(height)),
            "--fov",
            f"{vfov:.2f}",
            "--tag",
            safe_tag,
        ]

        if engine == "cycles":
            placements = town_spec.get("plots", {}).get("placements", [])
            hero_model = "stack"
            if placements and placements[0].get("model") in {"stack", "abeno", "pompidou", "house", "office"}:
                hero_model = placements[0]["model"]
            cmd.extend(["--model", hero_model])

        custom_cam = preset == "custom" and cam.get("position") and cam.get("target")
        if custom_cam:
            pos = cam["position"]
            tgt = cam["target"]
            cmd.extend(
                [
                    "--pos",
                    f"{pos[0]},{pos[1]},{pos[2]}",
                    "--target",
                    f"{tgt[0]},{tgt[1]},{tgt[2]}",
                ]
            )

        subprocess.run(cmd, cwd=str(REPO_ROOT), check=True)

        view_label = "custom" if (custom_cam and cli_view == "street") else cli_view
        prefix = "cycles" if engine == "cycles" else "threert"
        png_path = NATIVE_OUT_DIR / f"{prefix}-{safe_tag}-{view_label}.png"
        if not png_path.exists():
            raise FileNotFoundError(f"Expected rendered PNG not found: {png_path}")

        image_tensor = _load_png_as_comfy_tensor(png_path)
        return (image_tensor, str(png_path))


def _load_png_as_comfy_tensor(png_path: Path) -> Any:
    import numpy as np
    from PIL import Image

    with Image.open(png_path) as img:
        rgb = img.convert("RGB")
        arr = np.asarray(rgb, dtype=np.float32) / 255.0
    batch = arr[None, ...]  # [1, H, W, 3]
    try:
        import torch

        return torch.from_numpy(batch)
    except ImportError:
        return batch


NODE_CLASS_MAPPINGS = {
    "BW_TerrainField": BW_TerrainField,
    "BW_RoadNetwork": BW_RoadNetwork,
    "BW_CommercialDistrict": BW_CommercialDistrict,
    "BW_ResidentialDistrict": BW_ResidentialDistrict,
    "BW_HeroPlotPlacement": BW_HeroPlotPlacement,
    "BW_AtmosphereCamera": BW_AtmosphereCamera,
    "BW_TownAssembler": BW_TownAssembler,
    "BW_TownViewport3D": BW_TownViewport3D,
    "BW_ExportStreetGLB": BW_ExportStreetGLB,
    "BW_OfflineRender": BW_OfflineRender,
}

NODE_DISPLAY_NAME_MAPPINGS = {
    "BW_TerrainField": "🏞️ BW Terrain Field (坂道地形)",
    "BW_RoadNetwork": "🛣️ BW Road Network (S弯路网)",
    "BW_CommercialDistrict": "🏮 BW Shotengai & Commercial (商店街)",
    "BW_ResidentialDistrict": "🏡 BW Ikkodate Residential (住宅街)",
    "BW_HeroPlotPlacement": "🏢 BW Hero Plot Placement (地标地块)",
    "BW_AtmosphereCamera": "🌅 BW Atmosphere & Camera (天光镜头)",
    "BW_TownAssembler": "🏙️ BW Town Assembler (城镇总装)",
    "BW_TownViewport3D": "🌐 BW Town Preview (新标签预览)",
    "BW_ExportStreetGLB": "📦 BW Export Town GLB (导出GLB)",
    "BW_OfflineRender": "🎬 BW Offline Path-Trace Render (离线光追)",
}
