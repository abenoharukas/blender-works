"""Render the Playground street with Cycles on NVIDIA GPUs (OPTIX / CUDA).

Companion to `render_cycles.py` (which targets macOS Metal). Designed for
Linux / Google Colab NVIDIA GPUs (T4 / L4 / A100), with:
- Automatic OPTIX -> CUDA GPU backend selection
- Cached base `.blend` fallback when source GLBs are not uploaded
- Frame-range (`--start-frame`, `--end-frame`) and resume (`--skip-existing`) support
"""

import os
import shutil
import subprocess
import sys

try:
    import bpy
except ModuleNotFoundError:
    _script = os.path.abspath(__file__)
    _blender = shutil.which("blender") or "/content/blender-5.1.2-linux-x64/blender"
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
    raise

HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)

import render_cycles  # noqa: E402


def _parse_nvidia_args():
    raw = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else sys.argv[1:]
    extra = {
        "start_frame": 1,
        "end_frame": None,
        "skip_existing": True,
        "use_cached_base": False,
    }
    i = 0
    while i < len(raw):
        if raw[i] == "--start-frame":
            extra["start_frame"] = int(raw[i + 1])
            i += 2
        elif raw[i] == "--end-frame":
            extra["end_frame"] = int(raw[i + 1])
            i += 2
        elif raw[i] == "--skip-existing":
            extra["skip_existing"] = True
            i += 1
        elif raw[i] == "--no-skip-existing":
            extra["skip_existing"] = False
            i += 1
        elif raw[i] == "--use-cached-base":
            extra["use_cached_base"] = True
            i += 1
        else:
            i += 1
    return extra


def configure_nvidia_gpu():
    """Select OPTIX first, then CUDA, enabling all NVIDIA GPU devices."""
    scene = bpy.context.scene
    prefs = bpy.context.preferences.addons.get("cycles")
    if not prefs:
        scene.cycles.device = "CPU"
        print("[cycles-nvidia] Cycles addon preferences unavailable; using CPU", flush=True)
        return

    cprefs = prefs.preferences
    for backend in ("OPTIX", "CUDA"):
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
            print(f"[cycles-nvidia] GPU enabled ({backend}): {names}", flush=True)
            return
        except Exception as exc:  # noqa: BLE001
            print(f"[cycles-nvidia] {backend} unavailable: {exc}", flush=True)

    scene.cycles.device = "CPU"
    print("[cycles-nvidia] No NVIDIA GPU found; falling back to CPU", flush=True)


def main():
    extra = _parse_nvidia_args()
    orig_configure_render = render_cycles.configure_render
    orig_base_is_fresh = render_cycles.base_is_fresh
    orig_render_animation = render_cycles.render_animation

    def _configure_render_nvidia(samples, width, height):
        orig_configure_render(samples, width, height)
        configure_nvidia_gpu()

    def _base_is_fresh_nvidia(model_id):
        base_blend = render_cycles.base_blend_path(model_id)
        if os.path.exists(base_blend) and (extra["use_cached_base"] or not os.path.exists(render_cycles.STREET_GLB)):
            return True
        return orig_base_is_fresh(model_id)

    def _render_animation_nvidia(scene, frames_dir, opts):
        total_frames = opts["frames"]
        start_f = max(1, extra["start_frame"])
        end_f = min(total_frames, extra["end_frame"] or total_frames)
        os.makedirs(frames_dir, exist_ok=True)

        for frame in range(start_f, end_f + 1):
            frame_path = os.path.join(frames_dir, f"frame_{frame:04d}.png")
            if extra["skip_existing"] and os.path.exists(frame_path) and os.path.getsize(frame_path) > 0:
                print(f"[cycles-nvidia] skip existing frame {frame}/{total_frames}", flush=True)
                continue
            scene.frame_set(frame)
            scene.render.filepath = frame_path
            print(f"[cycles-nvidia] rendering frame {frame}/{total_frames} -> {frame_path}", flush=True)
            bpy.ops.render.render(write_still=True)

    render_cycles.configure_render = _configure_render_nvidia
    render_cycles.base_is_fresh = _base_is_fresh_nvidia
    render_cycles.render_animation = _render_animation_nvidia

    try:
        render_cycles.main()
    finally:
        render_cycles.render_animation = orig_render_animation
        render_cycles.configure_render = orig_configure_render
        render_cycles.base_is_fresh = orig_base_is_fresh


if __name__ == "__main__":
    main()
