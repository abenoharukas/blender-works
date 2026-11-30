"""Local web dev server that converts Blender scenes to meshopt GLBs on demand.

Replaces plain `python3 -m http.server 8123` for `npm run serve`:
- Serves the repository root on http://localhost:8123/ (both `model_viewer/`
  and `streets/web/`).
- Whenever a browser requests `*/assets/<name>.optimized.glb` for one of the
  procedural works (`the_stack`, `abeno_harukas`, `centre_pompidou`,
  `highrise_house`, `office_tower`), checks timestamps against the source
  `.blend` and generator `.py` scripts.
- If the `.glb` is missing or stale, automatically rebuilds the `.blend` (if
  needed) and exports + meshopt-optimizes the `.glb` using `.venv/bin/python`
  before responding.
"""

import argparse
import os
import posixpath
import subprocess
import sys
import threading
import time
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, SCRIPT_DIR)
import rebuild_web_assets as pipeline

REPO_ROOT = pipeline.REPO_ROOT
WEB_ASSETS = pipeline.WEB_ASSETS
SHARED_DEPS = [
    os.path.join(REPO_ROOT, "works", "shared", "materials.py"),
    pipeline.EXPORTER,
]

_LOCKS = {name: threading.Lock() for name in pipeline.TARGETS}


def _bpy_python():
    venv_py = os.path.join(REPO_ROOT, ".venv", "bin", "python")
    if os.path.exists(venv_py):
        return venv_py
    return sys.executable


def _mtime(path):
    try:
        return os.path.getmtime(path)
    except OSError:
        return 0.0


def ensure_web_glb(name):
    """Ensure `model_viewer/assets/<name>.optimized.glb` exists and is newer
    than its `.blend` and generator script, converting on demand if needed."""
    spec = pipeline.TARGETS[name]
    blend_path = os.path.join(REPO_ROOT, spec["blend"])
    build_script = os.path.join(REPO_ROOT, spec["build"][0])
    opt_glb = os.path.join(WEB_ASSETS, f"{name}.optimized.glb")

    with _LOCKS[name]:
        build_mtime = max(_mtime(build_script), _mtime(SHARED_DEPS[0]))
        blend_mtime = _mtime(blend_path)
        glb_mtime = _mtime(opt_glb)
        export_mtime = max(blend_mtime, build_mtime, _mtime(pipeline.EXPORTER))

        if glb_mtime > 0.0 and glb_mtime >= export_mtime:
            return opt_glb

        t0 = time.monotonic()
        py = _bpy_python()
        gltf_transform = pipeline.resolve_gltf_transform()
        os.makedirs(WEB_ASSETS, exist_ok=True)

        if blend_mtime == 0.0 or blend_mtime < build_mtime:
            print(f"[web-glb] building {spec['blend']} from {spec['build'][0]}...",
                  flush=True)
            subprocess.run([py, *spec["build"]], cwd=REPO_ROOT, check=True)

        raw_glb = os.path.join(WEB_ASSETS, f".{name}.raw.{os.getpid()}.glb")
        tmp_glb = os.path.join(WEB_ASSETS, f".{name}.opt.{os.getpid()}.glb")
        try:
            print(f"[web-glb] converting {spec['blend']} -> {name}.optimized.glb...",
                  flush=True)
            subprocess.run(
                [
                    py,
                    pipeline.EXPORTER,
                    "--",
                    "--source",
                    spec["blend"],
                    "--output",
                    raw_glb,
                    *pipeline.EXPORT_ARGS,
                ],
                cwd=REPO_ROOT,
                check=True,
            )
            subprocess.run(
                [
                    *gltf_transform,
                    "optimize",
                    raw_glb,
                    tmp_glb,
                    "--compress",
                    "meshopt",
                    "--palette",
                    "false",
                ],
                cwd=REPO_ROOT,
                check=True,
            )
            os.replace(tmp_glb, opt_glb)
        finally:
            for p in (raw_glb, tmp_glb):
                if os.path.exists(p):
                    os.remove(p)

        elapsed = time.monotonic() - t0
        size_mb = os.path.getsize(opt_glb) / (1024 * 1024)
        print(f"[web-glb] ready: {name}.optimized.glb ({size_mb:.2f} MB in {elapsed:.1f}s)",
              flush=True)
        return opt_glb


def _extract_model_name(url_path):
    clean = posixpath.normpath(urlsplit(url_path).path)
    parts = clean.strip("/").split("/")
    if len(parts) >= 3 and parts[-2] == "assets" and parts[-1].endswith(".optimized.glb"):
        name = parts[-1][:-len(".optimized.glb")]
        if name in pipeline.TARGETS:
            return name
    return None


class OnDemandGLBHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=REPO_ROOT, **kwargs)

    def _maybe_prepare_glb(self):
        name = _extract_model_name(self.path)
        if not name:
            return True
        try:
            ensure_web_glb(name)
            return True
        except Exception as exc:
            self.send_error(500, f"Failed to convert {name} to GLB: {exc}")
            return False

    def do_GET(self):
        if not self._maybe_prepare_glb():
            return
        super().do_GET()

    def do_HEAD(self):
        if not self._maybe_prepare_glb():
            return
        super().do_HEAD()

    def end_headers(self):
        path = urlsplit(self.path).path
        if path.endswith(("/", ".glb", ".js", ".html", ".css")):
            self.send_header("Cache-Control", "no-store, no-cache, must-revalidate")
        super().end_headers()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8123)
    args = parser.parse_args()

    server = ThreadingHTTPServer((args.host, args.port), OnDemandGLBHandler)
    print(f"Serving {REPO_ROOT} at http://{args.host}:{args.port}/", flush=True)
    print("  model_viewer: http://localhost:{0}/model_viewer/".format(args.port), flush=True)
    print("  streets/web:  http://localhost:{0}/streets/web/".format(args.port), flush=True)
    print("  GLB assets convert on demand from works/*/*.blend (not tracked in Git).",
          flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nServer stopped.")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
