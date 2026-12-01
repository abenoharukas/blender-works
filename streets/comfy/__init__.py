"""ComfyUI Custom Node Pack entry point for `blender-works` Town Studio.

Exposes:
- `NODE_CLASS_MAPPINGS` & `NODE_DISPLAY_NAME_MAPPINGS` (10 `BW_*` procedural town nodes)
- `WEB_DIRECTORY = "./dist"` (serves `town-extension.js` inside ComfyUI's frontend)
- Local HTTP routes on `PromptServer.instance.routes` (`/bw-town/web/*`, `/bw-town/assets/*`,
  `/bw-town/vendor/three/*`, `/bw-town/workflows/*`, `/bw-town/spec/latest`) so the embedded
  Three.js 3D viewport runs 100% offline inside ComfyUI without needing a separate web server.
"""

from __future__ import annotations

import mimetypes
from pathlib import Path

from .nodes import (
    NODE_CLASS_MAPPINGS,
    NODE_DISPLAY_NAME_MAPPINGS,
    get_latest_town_spec,
    set_latest_town_spec,
)

WEB_DIRECTORY = "./dist"

__all__ = [
    "NODE_CLASS_MAPPINGS",
    "NODE_DISPLAY_NAME_MAPPINGS",
    "WEB_DIRECTORY",
]

COMFY_DIR = Path(__file__).resolve().parent
STREETS_DIR = COMFY_DIR.parent
REPO_ROOT = STREETS_DIR.parent
STREETS_WEB_DIR = STREETS_DIR / "web"
MODEL_ASSETS_DIR = REPO_ROOT / "model_viewer" / "assets"
THREE_PKG_DIR = REPO_ROOT / "node_modules" / "three"

mimetypes.add_type("application/javascript", ".js")
mimetypes.add_type("application/javascript", ".mjs")
mimetypes.add_type("model/gltf-binary", ".glb")
mimetypes.add_type("image/svg+xml", ".svg")


def _safe_resolve(base_dir: Path, subpath: str) -> Path | None:
    clean = subpath.lstrip("/").split("?", 1)[0]
    candidate = (base_dir / clean).resolve()
    base_resolved = base_dir.resolve()
    if candidate == base_resolved or base_resolved in candidate.parents:
        return candidate
    return None


def _rewrite_index_html_for_local_three(html: str) -> str:
    if not (THREE_PKG_DIR / "build" / "three.module.js").exists():
        return html
    return (
        html.replace(
            "https://cdn.jsdelivr.net/npm/three@0.180.0/build/three.module.js",
            "/bw-town/vendor/three/build/three.module.js",
        ).replace(
            "https://cdn.jsdelivr.net/npm/three@0.180.0/examples/jsm/",
            "/bw-town/vendor/three/examples/jsm/",
        )
    )


def _register_comfy_routes() -> None:
    try:
        from aiohttp import web
        from server import PromptServer  # type: ignore[import-not-found]
    except Exception:
        # Imported outside a running ComfyUI server (e.g. CLI verification or unit checks).
        return

    server_instance = getattr(PromptServer, "instance", None)
    if server_instance is None:
        return

    routes = server_instance.routes

    @routes.get("/bw-town/spec/latest")
    async def bw_get_latest_spec(_request: web.Request) -> web.Response:
        return web.json_response({"spec": get_latest_town_spec()})

    @routes.post("/bw-town/spec/latest")
    async def bw_post_latest_spec(request: web.Request) -> web.Response:
        payload = await request.json()
        spec = payload.get("spec", payload) if isinstance(payload, dict) else {}
        if isinstance(spec, dict):
            set_latest_town_spec(spec)
        return web.json_response({"ok": True, "spec": get_latest_town_spec()})

    @routes.get("/bw-town/workflows/{name}")
    async def bw_serve_workflow(request: web.Request) -> web.StreamResponse:
        name = request.match_info.get("name", "")
        target = _safe_resolve(COMFY_DIR / "workflows", name)
        if target is None or not target.is_file():
            raise web.HTTPNotFound()
        return web.FileResponse(path=target, headers={"Cache-Control": "no-cache"})

    @routes.get("/bw-town/assets/{name}")
    async def bw_serve_glb_asset(request: web.Request) -> web.StreamResponse:
        name = request.match_info.get("name", "")
        target = _safe_resolve(MODEL_ASSETS_DIR, name)
        if target is None or not target.is_file():
            raise web.HTTPNotFound()
        return web.FileResponse(path=target, headers={"Cache-Control": "no-cache"})

    @routes.get("/bw-town/vendor/three/{subpath:.*}")
    async def bw_serve_three_vendor(request: web.Request) -> web.StreamResponse:
        subpath = request.match_info.get("subpath", "")
        target = _safe_resolve(THREE_PKG_DIR, subpath)
        if target is None or not target.is_file():
            raise web.HTTPNotFound()
        return web.FileResponse(path=target, headers={"Cache-Control": "public, max-age=3600"})

    @routes.get("/bw-town/web/{subpath:.*}")
    async def bw_serve_street_web(request: web.Request) -> web.StreamResponse:
        subpath = request.match_info.get("subpath", "") or "index.html"
        if subpath.startswith("assets/"):
            asset_rel = subpath[len("assets/") :]
            asset_target = _safe_resolve(MODEL_ASSETS_DIR, asset_rel)
            if asset_target is not None and asset_target.is_file():
                return web.FileResponse(path=asset_target, headers={"Cache-Control": "no-cache"})

        target = _safe_resolve(STREETS_WEB_DIR, subpath)
        if target is None or not target.is_file():
            raise web.HTTPNotFound()

        if target.name == "index.html":
            raw_html = target.read_text(encoding="utf-8")
            patched_html = _rewrite_index_html_for_local_three(raw_html)
            return web.Response(
                text=patched_html,
                content_type="text/html",
                headers={"Cache-Control": "no-cache"},
            )

        return web.FileResponse(path=target, headers={"Cache-Control": "no-cache"})

    def _sanitize_legacy_tram_prompt(json_data: dict) -> dict:
        prompt = json_data.get("prompt")
        if not isinstance(prompt, dict):
            return json_data
        valid_layouts = {"passing_4track", "full_4track", "double_2track"}
        valid_schemes = {"retro_cream_green", "vermilion_express", "modern_silver"}
        for node_entry in prompt.values():
            if not isinstance(node_entry, dict) or node_entry.get("class_type") != "BW_ElevatedTram":
                continue
            inp = node_entry.get("inputs")
            if not isinstance(inp, dict):
                continue
            raw_layout = inp.get("track_layout")
            raw_loop = inp.get("passing_loop_len")
            raw_station_x = inp.get("station_x")
            if raw_layout not in valid_layouts or not isinstance(raw_loop, (int, float)) or raw_loop < 140:
                shifted = isinstance(raw_layout, (int, float)) and isinstance(raw_station_x, str)
                if shifted:
                    old_along_z = float(raw_layout)
                    old_from_x = float(raw_loop) if isinstance(raw_loop, (int, float)) else -604.0
                    old_to_x = float(inp.get("along_z", 604.0))
                    old_deck_h = float(inp.get("from_x", 8.2))
                    old_with_st = bool(inp.get("to_x", True))
                    old_st_x = float(inp.get("deck_height", 0.0))
                    old_scheme = raw_station_x if raw_station_x in valid_schemes else "retro_cream_green"
                    inp["track_layout"] = "passing_4track"
                    inp["passing_loop_len"] = 264.0
                    inp["along_z"] = old_along_z
                    inp["from_x"] = old_from_x
                    inp["to_x"] = old_to_x
                    inp["deck_height"] = old_deck_h
                    inp["with_station"] = old_with_st
                    inp["station_x"] = old_st_x
                    inp["train_count"] = 3
                    inp["car_scheme"] = old_scheme
                else:
                    if raw_layout not in valid_layouts:
                        inp["track_layout"] = "passing_4track"
                    if not isinstance(raw_loop, (int, float)) or raw_loop < 140 or raw_loop > 800:
                        inp["passing_loop_len"] = 264.0
        return json_data

    if hasattr(server_instance, "add_on_prompt_handler"):
        server_instance.add_on_prompt_handler(_sanitize_legacy_tram_prompt)


_register_comfy_routes()
