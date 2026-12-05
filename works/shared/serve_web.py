"""Local web dev server with live reload and on-demand Blender -> meshopt GLB conversion.

Replaces plain `python3 -m http.server 8123` for `npm run web:dev:py`:
- Serves the repository root on http://localhost:8123/ (`model_viewer/`,
  `streets/web/`, and `plateau/web/`).
- Live-reloads open browser tabs via Server-Sent Events (`/__livereload`):
  - `.css` edits hot-swap stylesheets in place without reloading the 3D scene.
  - `.js` / `.html` / asset edits auto-refresh the page and restore camera +
    time/weather state in `streets/web` and `plateau/web`.
- Whenever a browser requests `*/assets/<name>.optimized.glb` for one of the
  procedural works (`the_stack`, `abeno_harukas`, `centre_pompidou`,
  `highrise_house`, `office_tower`), checks timestamps against the source
  `.blend` and generator `.py` scripts and rebuilds on demand if stale.
"""

import argparse
import io
import json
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

WATCH_DIRS = [
    os.path.join(REPO_ROOT, "model_viewer"),
    os.path.join(REPO_ROOT, "streets", "web"),
    os.path.join(REPO_ROOT, "plateau", "web"),
]
WATCH_EXTS = {".html", ".css", ".js", ".mjs", ".ts", ".json", ".svg", ".glb"}
IGNORE_DIRS = {"out", "__pycache__", "node_modules", ".git", ".wrangler"}

_LOCKS = {name: threading.Lock() for name in pipeline.TARGETS}

LIVERELOAD_SNIPPET = b"""<script type="module" data-bw-livereload>
(() => {
  if (window.__bwLiveReload) return;
  window.__bwLiveReload = true;
  const STORAGE_KEY = '__bw_hmr:' + location.pathname;

  function saveSceneState() {
    try {
      const app = window.__playground || window.__plateau;
      if (!app || !app.camera || !app.controls) return;
      const snap = {
        ts: Date.now(),
        pos: app.camera.position.toArray(),
        quat: app.camera.quaternion.toArray(),
        target: app.controls.target.toArray(),
        walkActive: Boolean(app.walk && app.walk.active),
        hour: app.atmosphere?.state?.hour,
        weather: app.atmosphere?.state?.weather,
        intensity: app.atmosphere?.state?.intensity,
      };
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify(snap));
    } catch {}
  }

  function restoreSceneState() {
    let raw = null;
    try {
      raw = sessionStorage.getItem(STORAGE_KEY);
      sessionStorage.removeItem(STORAGE_KEY);
    } catch {}
    if (!raw) return;
    let snap;
    try { snap = JSON.parse(raw); } catch { return; }
    if (!snap || Date.now() - snap.ts > 30000) return;

    let tries = 0;
    const apply = () => {
      const app = window.__playground || window.__plateau;
      if (!app || !app.camera || !app.controls) {
        if (++tries < 60) requestAnimationFrame(apply);
        return;
      }
      if (typeof snap.hour === 'number') {
        const slider = document.querySelector('#time-slider');
        if (slider) {
          slider.value = String(snap.hour);
          slider.dispatchEvent(new Event('change'));
        } else {
          app.atmosphere?.setTime?.(snap.hour, { forceEnv: true });
        }
      }
      if (snap.weather) {
        const wBtn = document.querySelector(`[data-weather="${snap.weather}"]`);
        if (wBtn) wBtn.click();
        else app.atmosphere?.setWeather?.(snap.weather, { forceEnv: true });
      }
      if (typeof snap.intensity === 'number') {
        const iSlider = document.querySelector('#weather-intensity');
        if (iSlider) {
          iSlider.value = String(snap.intensity);
          iSlider.dispatchEvent(new Event('input'));
        } else {
          app.atmosphere?.setIntensity?.(snap.intensity);
        }
      }
      app.camera.position.fromArray(snap.pos);
      app.camera.quaternion.fromArray(snap.quat);
      app.controls.target.fromArray(snap.target);
      if (app.walk) {
        if (snap.walkActive) {
          app.walk.enter({ lock: false, preserveHeight: true });
          app.walk.syncFromCamera?.({ preserveHeight: true });
        } else {
          app.walk.exit();
          app.camera.position.fromArray(snap.pos);
          app.controls.target.fromArray(snap.target);
          app.controls.update();
        }
      } else {
        app.controls.update();
      }
    };
    requestAnimationFrame(apply);
  }

  restoreSceneState();
  window.addEventListener('beforeunload', saveSceneState);

  const es = new EventSource('/__livereload');
  es.addEventListener('css', () => {
    const bust = Date.now();
    document.querySelectorAll('link[rel="stylesheet"]').forEach((link) => {
      const url = new URL(link.href, location.href);
      url.searchParams.set('v', String(bust));
      link.href = url.pathname + url.search;
    });
  });
  es.addEventListener('reload', () => {
    saveSceneState();
    location.reload();
  });
})();
</script>
"""


class LiveReloadHub:
    """Polls web asset directories and broadcasts SSE events on file changes."""

    def __init__(self, watch_dirs, interval=0.35):
        self.watch_dirs = [d for d in watch_dirs if os.path.isdir(d)]
        self.interval = interval
        self._cond = threading.Condition()
        self._seq = 0
        self._last_event = ("reload", "{}")
        self._snapshot = {}
        self._snapshot_lock = threading.Lock()
        self._stop = threading.Event()

    def _scan(self):
        state = {}
        for root_dir in self.watch_dirs:
            for dirpath, dirnames, filenames in os.walk(root_dir, followlinks=False):
                dirnames[:] = [
                    d for d in dirnames
                    if d not in IGNORE_DIRS and not d.startswith(".")
                ]
                for fname in filenames:
                    if fname.startswith("."):
                        continue
                    ext = os.path.splitext(fname)[1].lower()
                    if ext not in WATCH_EXTS:
                        continue
                    full = os.path.join(dirpath, fname)
                    if os.path.islink(full):
                        continue
                    try:
                        st = os.stat(full)
                    except OSError:
                        continue
                    state[full] = (st.st_mtime_ns, st.st_size)
        return state

    def mark_seen(self, path):
        full = os.path.abspath(path)
        with self._snapshot_lock:
            try:
                st = os.stat(full)
                self._snapshot[full] = (st.st_mtime_ns, st.st_size)
            except OSError:
                self._snapshot.pop(full, None)

    def start(self):
        with self._snapshot_lock:
            self._snapshot = self._scan()
        thread = threading.Thread(target=self._loop, name="live-reload-watcher", daemon=True)
        thread.start()

    def stop(self):
        self._stop.set()
        with self._cond:
            self._cond.notify_all()

    def _loop(self):
        while not self._stop.wait(self.interval):
            current = self._scan()
            with self._snapshot_lock:
                changed = [
                    p for p, sig in current.items() if self._snapshot.get(p) != sig
                ] + [
                    p for p in self._snapshot if p not in current
                ]
            if not changed:
                continue

            # Brief debounce so multi-file or atomic editor writes coalesce.
            if self._stop.wait(0.08):
                break
            current = self._scan()
            with self._snapshot_lock:
                changed = sorted({
                    *[p for p, sig in current.items() if self._snapshot.get(p) != sig],
                    *[p for p in self._snapshot if p not in current],
                })
                self._snapshot = current

            if not changed:
                continue

            rel_files = [os.path.relpath(p, REPO_ROOT) for p in changed]
            only_css = all(p.lower().endswith(".css") for p in rel_files)
            event_type = "css" if only_css else "reload"
            payload = json.dumps({"files": rel_files, "ts": int(time.time() * 1000)})
            print(f"[live-reload] {event_type}: {', '.join(rel_files[:4])}"
                  + (" ..." if len(rel_files) > 4 else ""), flush=True)
            with self._cond:
                self._seq += 1
                self._last_event = (event_type, payload)
                self._cond.notify_all()

    def wait_next(self, last_seq, timeout=15.0):
        with self._cond:
            if self._seq == last_seq and not self._stop.is_set():
                self._cond.wait(timeout=timeout)
            if self._stop.is_set():
                return None, last_seq
            if self._seq != last_seq:
                return self._last_event, self._seq
            return ("ping", ""), self._seq


_HUB = LiveReloadHub(WATCH_DIRS)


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
            _HUB.mark_seen(opt_glb)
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


def _inject_livereload(html_bytes):
    lower = html_bytes.lower()
    idx = lower.rfind(b"</body>")
    if idx >= 0:
        return html_bytes[:idx] + LIVERELOAD_SNIPPET + html_bytes[idx:]
    return html_bytes + LIVERELOAD_SNIPPET


class DaemonThreadingHTTPServer(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True


class OnDemandGLBHandler(SimpleHTTPRequestHandler):
    live_reload = True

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

    def _serve_sse(self):
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream; charset=utf-8")
        self.send_header("Cache-Control", "no-store, no-cache, must-revalidate")
        self.send_header("Connection", "keep-alive")
        self.end_headers()
        seq = _HUB._seq
        try:
            self.wfile.write(b": connected\n\n")
            self.wfile.flush()
            while True:
                evt, seq = _HUB.wait_next(seq, timeout=15.0)
                if evt is None:
                    break
                kind, data = evt
                if kind == "ping":
                    self.wfile.write(b": ping\n\n")
                else:
                    msg = f"event: {kind}\ndata: {data}\n\n".encode("utf-8")
                    self.wfile.write(msg)
                self.wfile.flush()
        except (BrokenPipeError, ConnectionResetError, OSError):
            return

    def send_head(self):
        if self.live_reload:
            fs_path = self.translate_path(self.path)
            if os.path.isdir(fs_path):
                parts = urlsplit(self.path)
                if parts.path.endswith("/"):
                    for index in ("index.html", "index.htm"):
                        candidate = os.path.join(fs_path, index)
                        if os.path.isfile(candidate):
                            fs_path = candidate
                            break
            if os.path.isfile(fs_path) and fs_path.lower().endswith((".html", ".htm")):
                try:
                    with open(fs_path, "rb") as fh:
                        raw = fh.read()
                except OSError:
                    self.send_error(404, "File not found")
                    return None
                body = _inject_livereload(raw)
                self.send_response(200)
                self.send_header("Content-Type", "text/html; charset=utf-8")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                return io.BytesIO(body)
        return super().send_head()

    def do_GET(self):
        if self.live_reload and urlsplit(self.path).path == "/__livereload":
            self._serve_sse()
            return
        if not self._maybe_prepare_glb():
            return
        super().do_GET()

    def do_HEAD(self):
        if not self._maybe_prepare_glb():
            return
        super().do_HEAD()

    def end_headers(self):
        path = urlsplit(self.path).path
        if path.endswith(("/", ".glb", ".js", ".mjs", ".html", ".css", ".json", ".svg")):
            self.send_header("Cache-Control", "no-store, no-cache, must-revalidate")
            self.send_header("Pragma", "no-cache")
            self.send_header("Expires", "0")
        super().end_headers()

    def log_message(self, fmt, *args):
        if urlsplit(self.path).path == "/__livereload":
            return
        super().log_message(fmt, *args)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8123)
    parser.add_argument("--no-reload", action="store_true", help="Disable SSE live reload")
    args = parser.parse_args()

    OnDemandGLBHandler.live_reload = not args.no_reload
    if OnDemandGLBHandler.live_reload:
        _HUB.start()

    server = DaemonThreadingHTTPServer((args.host, args.port), OnDemandGLBHandler)
    print(f"Serving {REPO_ROOT} at http://{args.host}:{args.port}/", flush=True)
    print(f"  model_viewer: http://localhost:{args.port}/model_viewer/", flush=True)
    print(f"  streets/web:  http://localhost:{args.port}/streets/web/", flush=True)
    print(f"  plateau/web:  http://localhost:{args.port}/plateau/web/", flush=True)
    if OnDemandGLBHandler.live_reload:
        print("  Live reload:  enabled (CSS hot-swap + JS/HTML auto-refresh)", flush=True)
    print("  GLB assets convert on demand from works/*/*.blend (not tracked in Git).",
          flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nServer stopped.")
    finally:
        _HUB.stop()
        server.server_close()


if __name__ == "__main__":
    main()
