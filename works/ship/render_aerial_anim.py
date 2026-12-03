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


def animate_ship_and_ocean(frame_start: int, frame_end: int, cruise_dist: float) -> None:
    """Move ELEGANT_SHIP + Ship_Wake steadily forward (-X) and animate 4D ocean
    swells and foam turbulence so the sea and wake flow naturally."""
    ship = bpy.data.objects.get("ELEGANT_SHIP")
    if ship is None:
        raise RuntimeError("Root object ELEGANT_SHIP not found in blend file")

    wake = bpy.data.objects.get("Ship_Wake")
    if wake is not None:
        wake.parent = ship

    # Constant-speed cruising along -X (bow direction)
    ship.location.x = 0.0
    ship.keyframe_insert(data_path="location", index=0, frame=frame_start)
    ship.location.x = -float(cruise_dist)
    ship.keyframe_insert(data_path="location", index=0, frame=frame_end)
    _set_linear_interpolation(ship)

    # Animate Sea_Water Noise textures in 4D so ocean swells gently roll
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
                    w_in.default_value = 1.6
                    w_in.keyframe_insert("default_value", frame=frame_end)
        _set_linear_interpolation(nt)

    # Animate Ship_Wake_Foam 4D noise so the wake visibly churns and streams aft
    wake_mat = bpy.data.materials.get("Ship_Wake_Foam")
    if wake_mat and wake_mat.use_nodes:
        nt = wake_mat.node_tree
        for node in nt.nodes:
            if node.type == "TEX_NOISE":
                node.noise_dimensions = "4D"
                w_in = node.inputs.get("W")
                if w_in is not None:
                    w_in.default_value = 0.0
                    w_in.keyframe_insert("default_value", frame=frame_start)
                    w_in.default_value = 2.6
                    w_in.keyframe_insert("default_value", frame=frame_end)
        _set_linear_interpolation(nt)

    print(f"[anim] ship cruise: {cruise_dist:.1f} m along -X over frames {frame_start}..{frame_end}")


def setup_drone_orbit_camera(frame_start: int, frame_end: int, cruise_dist: float) -> bpy.types.Object:
    """Create a cinema drone camera sweeping ~92 deg around the starboard side
    of the cruising ship (bow-quarter aerial -> high broadside -> stern-quarter)."""
    cam_data = bpy.data.cameras.new("CAM_Drone_Aerial")
    cam_data.lens = 40.0
    cam_data.clip_start = 1.0
    cam_data.clip_end = 30000.0
    cam_obj = bpy.data.objects.new("CAM_Drone_Aerial", cam_data)
    bpy.context.scene.collection.objects.link(cam_obj)

    n_frames = max(1, frame_end - frame_start)
    for f in range(frame_start, frame_end + 1):
        u = (f - frame_start) / n_frames
        # Gentle ease on orbit angle while pacing the linearly cruising ship
        t = u * u * (3.0 - 2.0 * u) * 0.25 + u * 0.75
        ship_x = -float(cruise_dist) * u

        # Orbit from -146 deg (starboard bow quarter) to -54 deg (starboard stern quarter)
        ang = math.radians(-146.0 + 92.0 * t)
        # Pull smoothly wider across broadside so the full 330 m hull stays comfortably framed
        radius = 375.0 + 70.0 * math.sin(math.pi * t)
        z_cam = 72.0 + 28.0 * math.sin(math.pi * t) + 10.0 * t

        loc = Vector((ship_x + radius * math.cos(ang),
                      radius * math.sin(ang),
                      z_cam))
        tgt = Vector((ship_x - 20.0 + 35.0 * t, 0.0, 19.0))

        cam_obj.location = loc
        cam_obj.rotation_euler = (tgt - loc).to_track_quat("-Z", "Y").to_euler()
        cam_obj.keyframe_insert(data_path="location", frame=f)
        cam_obj.keyframe_insert(data_path="rotation_euler", frame=f)

    bpy.context.scene.camera = cam_obj
    print(f"[anim] drone orbit camera keyed across {n_frames + 1} frames "
          f"(bow -146 deg -> stern -54 deg, z=72..105 m, lens=40 mm)")
    return cam_obj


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
    parser.add_argument("--frames", type=int, default=240, help="Total frames (240 = 10s @ 24fps)")
    parser.add_argument("--fps", type=int, default=24)
    parser.add_argument("--cruise-dist", type=float, default=90.0,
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
    if args.engine == "cycles":
        rc.upgrade_materials_for_cycles()
    rc.add_sailing_wake()

    total_end = args.frames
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
