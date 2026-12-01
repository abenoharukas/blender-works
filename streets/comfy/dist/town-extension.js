import { app } from "../../scripts/app.js";
const last_node_id = 14;
const last_link_id = 13;
const nodes = [{ "id": 1, "type": "BW_TerrainField", "pos": [50, 60], "size": [320, 178], "flags": {}, "order": 0, "mode": 0, "inputs": [], "outputs": [{ "name": "terrain", "type": "BW_TERRAIN", "links": [1], "slot_index": 0 }], "properties": { "Node name for S&R": "BW_TerrainField" }, "widgets_values": [136, 588, 54, 1, true] }, { "id": 2, "type": "BW_RoadNetwork", "pos": [50, 280], "size": [320, 298], "flags": {}, "order": 1, "mode": 0, "inputs": [], "outputs": [{ "name": "roads", "type": "BW_ROADS", "links": [2], "slot_index": 0 }], "properties": { "Node name for S&R": "BW_RoadNetwork" }, "widgets_values": [4.8, 2.3, 136, 596, 17, 1.84, 1, 1, "514, 240", true] }, { "id": 3, "type": "BW_CommercialDistrict", "pos": [50, 620], "size": [320, 274], "flags": {}, "order": 2, "mode": 0, "inputs": [], "outputs": [{ "name": "commercial", "type": "BW_COMMERCIAL", "links": [3], "slot_index": 0 }], "properties": { "Node name for S&R": "BW_CommercialDistrict" }, "widgets_values": [true, "dotonbori", true, 0, true, 336, 424, true, true] }, { "id": 4, "type": "BW_ResidentialDistrict", "pos": [410, 60], "size": [320, 202], "flags": {}, "order": 3, "mode": 0, "inputs": [], "outputs": [{ "name": "residential", "type": "BW_RESIDENTIAL", "links": [4], "slot_index": 0 }], "properties": { "Node name for S&R": "BW_ResidentialDistrict" }, "widgets_values": [true, true, 28.5, 0.14, 9.6, 3] }, { "id": 5, "type": "BW_HeroPlotPlacement", "pos": [410, 305], "size": [320, 130], "flags": {}, "order": 4, "mode": 0, "inputs": [{ "name": "prev_plots", "type": "BW_PLOTS", "link": null }], "outputs": [{ "name": "plots", "type": "BW_PLOTS", "links": [5], "slot_index": 0 }], "properties": { "Node name for S&R": "BW_HeroPlotPlacement" }, "widgets_values": ["0: A1 (Main Plaza 0, 60)", "stack", 180] }, { "id": 6, "type": "BW_HeroPlotPlacement", "pos": [410, 475], "size": [320, 130], "flags": {}, "order": 5, "mode": 0, "inputs": [{ "name": "prev_plots", "type": "BW_PLOTS", "link": 5 }], "outputs": [{ "name": "plots", "type": "BW_PLOTS", "links": [6], "slot_index": 0 }], "properties": { "Node name for S&R": "BW_HeroPlotPlacement" }, "widgets_values": ["2: A3 (East 330, 60)", "none", 180] }, { "id": 7, "type": "BW_AtmosphereCamera", "pos": [410, 645], "size": [320, 250], "flags": {}, "order": 6, "mode": 0, "inputs": [], "outputs": [{ "name": "atmosphere_camera", "type": "BW_ATMOS_CAM", "links": [7], "slot_index": 0 }], "properties": { "Node name for S&R": "BW_AtmosphereCamera" }, "widgets_values": [22.5, "clear", 0.75, "street", 50, false, "14.2, 51.15, 556.0", "0.0, 112.0, 60.0"] }, { "id": 12, "type": "BW_HilltopShrine", "pos": [780, 60], "size": [330, 326], "flags": {}, "order": 7, "mode": 0, "inputs": [{ "name": "prev_pcg", "type": "BW_PCG_STACK", "link": null }], "outputs": [{ "name": "pcg_layers", "type": "BW_PCG_STACK", "links": [11], "slot_index": 0 }], "properties": { "Node name for S&R": "BW_HilltopShrine" }, "widgets_values": [true, "promenade_crest", 0, 626, 180, 1, 5, 28, 3.2, true, true] }, { "id": 13, "type": "BW_OverpassBridge", "pos": [780, 425], "size": [330, 302], "flags": {}, "order": 8, "mode": 0, "inputs": [{ "name": "prev_pcg", "type": "BW_PCG_STACK", "link": 11 }], "outputs": [{ "name": "pcg_layers", "type": "BW_PCG_STACK", "links": [12], "slot_index": 0 }], "properties": { "Node name for S&R": "BW_OverpassBridge" }, "widgets_values": [true, "promenade_t", 466, 0, 0, 14.2, 3.2, 5.8, "covered_wood", "both"] }, { "id": 14, "type": "BW_ElevatedTram", "pos": [780, 765], "size": [330, 398], "flags": {}, "order": 9, "mode": 0, "inputs": [{ "name": "spline", "type": "BW_SPLINE", "link": null }, { "name": "prev_pcg", "type": "BW_PCG_STACK", "link": 12 }], "outputs": [{ "name": "pcg_layers", "type": "BW_PCG_STACK", "links": [13], "slot_index": 0 }], "properties": { "Node name for S&R": "BW_ElevatedTram" }, "widgets_values": [true, "stack_forecourt", "elevated_viaduct", "passing_4track", 264, 112, -604, 604, 8.2, true, 0, 3, "retro_cream_green"] }, { "id": 8, "type": "BW_TownAssembler", "pos": [1170, 320], "size": [320, 266], "flags": {}, "order": 10, "mode": 0, "inputs": [{ "name": "terrain", "type": "BW_TERRAIN", "link": 1 }, { "name": "roads", "type": "BW_ROADS", "link": 2 }, { "name": "commercial", "type": "BW_COMMERCIAL", "link": 3 }, { "name": "residential", "type": "BW_RESIDENTIAL", "link": 4 }, { "name": "plots", "type": "BW_PLOTS", "link": 6 }, { "name": "pcg_layers", "type": "BW_PCG_STACK", "link": 13 }, { "name": "atmosphere_camera", "type": "BW_ATMOS_CAM", "link": 7 }], "outputs": [{ "name": "town_spec", "type": "BW_TOWN_SPEC", "links": [9, 10], "slot_index": 0 }, { "name": "spec_json", "type": "STRING", "links": null, "slot_index": 1 }], "properties": { "Node name for S&R": "BW_TownAssembler" }, "widgets_values": ["Suzuran Hillside Town", 5930009, "suzuran_full"] }, { "id": 10, "type": "BW_ExportStreetGLB", "pos": [1540, 320], "size": [360, 96], "flags": {}, "order": 11, "mode": 4, "inputs": [{ "name": "town_spec", "type": "BW_TOWN_SPEC", "link": 9 }], "outputs": [{ "name": "glb_path", "type": "STRING", "links": null, "slot_index": 0 }], "properties": { "Node name for S&R": "BW_ExportStreetGLB" }, "widgets_values": ["playground_street_rt.glb"] }, { "id": 11, "type": "BW_OfflineRender", "pos": [1540, 460], "size": [380, 224], "flags": {}, "order": 12, "mode": 4, "inputs": [{ "name": "town_spec", "type": "BW_TOWN_SPEC", "link": 10 }], "outputs": [{ "name": "image", "type": "IMAGE", "links": null, "slot_index": 0 }, { "name": "png_path", "type": "STRING", "links": null, "slot_index": 1 }], "properties": { "Node name for S&R": "BW_OfflineRender" }, "widgets_values": ["threert", 64, 1600, 900, true, "comfy"] }];
const links = [[1, 1, 0, 8, 0, "BW_TERRAIN"], [2, 2, 0, 8, 1, "BW_ROADS"], [3, 3, 0, 8, 2, "BW_COMMERCIAL"], [4, 4, 0, 8, 3, "BW_RESIDENTIAL"], [5, 5, 0, 6, 0, "BW_PLOTS"], [6, 6, 0, 8, 4, "BW_PLOTS"], [7, 7, 0, 8, 6, "BW_ATMOS_CAM"], [9, 8, 0, 10, 0, "BW_TOWN_SPEC"], [10, 8, 0, 11, 0, "BW_TOWN_SPEC"], [11, 12, 0, 13, 0, "BW_PCG_STACK"], [12, 13, 0, 14, 1, "BW_PCG_STACK"], [13, 14, 0, 8, 5, "BW_PCG_STACK"]];
const groups = [{ "title": "1. Base Town Parameters (基础地形与街区)", "bounding": [35, 10, 715, 910], "color": "#789800", "font_size": 20, "locked": false }, { "title": "2. Modular PCG Spatial Layers (可串联 PCG 神社 / 天桥 / Stack前2面4線高架电车 / 自定义街)", "bounding": [765, 10, 360, 1185], "color": "#a8523b", "font_size": 20, "locked": false }, { "title": "3. Town Assembly & Output (点 Run 同步独立 3D 标签页；Ctrl+B 解除导出 Bypass)", "bounding": [1155, 260, 785, 455], "color": "#789800", "font_size": 20, "locked": false }];
const config = {};
const extra = { "ds": { "scale": 0.72, "offset": [20, 20] } };
const version = 0.4;
const suzuranWorkflow = {
  last_node_id,
  last_link_id,
  nodes,
  links,
  groups,
  config,
  extra,
  version
};
const STYLE_ID = "bw-town-comfy-styles";
const townSyncChannel = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel("bw-town-sync") : null;
const VALID_TRAM_ANCHORS = /* @__PURE__ */ new Set(["stack_forecourt", "custom_ew", "spline"]);
const VALID_TRAM_MODES = /* @__PURE__ */ new Set(["elevated_viaduct", "ground_tram"]);
const VALID_TRAM_LAYOUTS = /* @__PURE__ */ new Set(["passing_4track", "full_4track", "double_2track"]);
const VALID_TRAM_SCHEMES = /* @__PURE__ */ new Set(["retro_cream_green", "vermilion_express", "modern_silver"]);
function broadcastTownSpec(spec) {
  if (!spec || typeof spec !== "object") return;
  townSyncChannel?.postMessage({ type: "bw:applyTownSpec", spec });
}
function finiteNum(val, fallback, min = -Infinity, max = Infinity) {
  const n = typeof val === "number" ? val : Number(val);
  if (!Number.isFinite(n) || typeof val === "boolean") return fallback;
  return Math.min(max, Math.max(min, n));
}
function migrateAndHealTramNode(node) {
  if (!node) return false;
  const cls = String(node.comfyClass || node.type || "");
  if (cls !== "BW_ElevatedTram" || !Array.isArray(node.widgets) || node.widgets.length === 0) {
    return false;
  }
  const byName = {};
  for (const w of node.widgets) {
    if (w && typeof w.name === "string") {
      byName[w.name] = w;
    }
  }
  const rawLayout = byName.track_layout?.value;
  const rawLoopLen = byName.passing_loop_len?.value;
  const rawToX = byName.to_x?.value;
  const rawWithStation = byName.with_station?.value;
  const rawStationX = byName.station_x?.value;
  const isLegacyShifted = !VALID_TRAM_LAYOUTS.has(String(rawLayout)) || typeof rawLoopLen !== "number" || !Number.isFinite(rawLoopLen) || rawLoopLen < 140 || rawLoopLen > 800 || typeof rawToX !== "number" || typeof rawWithStation !== "boolean" || typeof rawStationX !== "number" || !Number.isFinite(rawStationX);
  if (!isLegacyShifted) return false;
  const looksLike11To13Shift = typeof rawLayout === "number" && typeof rawLoopLen === "number" && typeof rawStationX === "string";
  const resolved = {
    enabled: typeof byName.enabled?.value === "boolean" ? byName.enabled.value : true,
    anchor: VALID_TRAM_ANCHORS.has(String(byName.anchor?.value)) ? String(byName.anchor.value) : "stack_forecourt",
    mode: VALID_TRAM_MODES.has(String(byName.mode?.value)) ? String(byName.mode.value) : "elevated_viaduct",
    track_layout: "passing_4track",
    passing_loop_len: 264,
    along_z: looksLike11To13Shift ? finiteNum(rawLayout, 112, -700, 700) : finiteNum(byName.along_z?.value, 112, -700, 700),
    from_x: looksLike11To13Shift ? finiteNum(rawLoopLen, -604, -1200, 1200) : finiteNum(byName.from_x?.value, -604, -1200, 1200),
    to_x: looksLike11To13Shift ? finiteNum(byName.along_z?.value, 604, -1200, 1200) : finiteNum(rawToX, 604, -1200, 1200),
    deck_height: looksLike11To13Shift ? finiteNum(byName.from_x?.value, 8.2, 0, 22) : finiteNum(byName.deck_height?.value, 8.2, 0, 22),
    with_station: looksLike11To13Shift ? typeof rawToX === "boolean" ? rawToX : true : typeof rawWithStation === "boolean" ? rawWithStation : true,
    station_x: looksLike11To13Shift ? finiteNum(byName.deck_height?.value, 0, -550, 550) : finiteNum(rawStationX, 0, -550, 550),
    train_count: 3,
    car_scheme: looksLike11To13Shift && VALID_TRAM_SCHEMES.has(String(rawStationX)) ? String(rawStationX) : VALID_TRAM_SCHEMES.has(String(byName.car_scheme?.value)) ? String(byName.car_scheme.value) : "retro_cream_green"
  };
  if (resolved.to_x <= resolved.from_x + 20) {
    resolved.from_x = -604;
    resolved.to_x = 604;
  }
  for (const [key, val] of Object.entries(resolved)) {
    const w = byName[key];
    if (w) {
      w.value = val;
      try {
        w.callback?.(val);
      } catch {
      }
    }
  }
  node.widgets_values = node.widgets.map((w) => w.value);
  if (Array.isArray(node.size) && (node.size[1] ?? 0) < 398) {
    node.size[1] = 398;
  }
  console.info("[BlenderWorks.TownViewport] Auto-migrated BW_ElevatedTram widgets to 4-track schema:", resolved);
  return true;
}
function healAllGraphNodes() {
  const g = getGraph();
  if (!g) return;
  let changed = false;
  for (const n of g._nodes ?? g.nodes ?? []) {
    if (migrateAndHealTramNode(n)) {
      changed = true;
    }
  }
  if (changed) {
    g.setDirtyCanvas?.(true, true);
  }
}
function injectExtensionStyles() {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement("style");
  style.id = STYLE_ID;
  style.textContent = `
    .bw-quickload-pill {
      position: fixed;
      top: 50px;
      left: 196px;
      z-index: 9500;
      display: flex;
      align-items: center;
      gap: 6px;
      height: 34px;
      padding: 0 14px;
      border-radius: 8px;
      border: 1px solid rgba(200, 243, 107, 0.65);
      background: rgba(18, 26, 21, 0.94);
      backdrop-filter: blur(8px);
      box-shadow: 0 6px 20px rgba(0, 0, 0, 0.45);
      color: #d8fc83;
      font: 600 12.5px/1 -apple-system, BlinkMacSystemFont, 'Space Grotesk', sans-serif;
      cursor: pointer;
      transition: transform 0.14s, background 0.14s, border-color 0.14s, opacity 0.14s;
    }
    .bw-quickload-pill.is-compact {
      height: 30px;
      padding: 0 11px;
      font-size: 12px;
      border-color: rgba(200, 243, 107, 0.38);
      background: rgba(18, 26, 21, 0.84);
    }
    .bw-quickload-pill:hover {
      transform: translateY(-1px);
      background: #c8f36b;
      border-color: #c8f36b;
      color: #10140f;
    }
  `;
  document.head.appendChild(style);
}
function getGraph() {
  return app?.graph ?? null;
}
function mountTownLauncherButton() {
  injectExtensionStyles();
  if (document.getElementById("bw-quickload-pill")) return;
  const pill = document.createElement("button");
  pill.id = "bw-quickload-pill";
  pill.type = "button";
  pill.className = "bw-quickload-pill";
  pill.textContent = "🏙️ 一键加载日式坡道小镇";
  pill.title = "加载 / 重置默认日式坡道小镇 PCG 节点图 (Suzuran Hillside Town)";
  let isLoading = false;
  const syncVisibility = () => {
    if (isLoading) return;
    const g = getGraph();
    const list = g?._nodes ?? g?.nodes ?? [];
    const hasTownNode = list.some((n) => String(n.comfyClass || n.type || "").startsWith("BW_"));
    pill.classList.toggle("is-compact", hasTownNode);
    pill.textContent = hasTownNode ? "🔄 重置默认小镇图" : "🏙️ 一键加载日式坡道小镇";
  };
  pill.addEventListener("click", async () => {
    isLoading = true;
    pill.textContent = "⏳ 正在加载小镇节点图...";
    try {
      const workflowCopy = JSON.parse(JSON.stringify(suzuranWorkflow));
      await app.loadGraphData?.(workflowCopy, true, true, "suzuran_hill_town");
      healAllGraphNodes();
    } catch (err) {
      console.error("[BlenderWorks.TownViewport] Failed to load preset workflow:", err);
      pill.textContent = "⚠️ 加载失败，请查看控制台";
      window.setTimeout(() => {
        isLoading = false;
        syncVisibility();
      }, 2800);
      return;
    }
    isLoading = false;
    syncVisibility();
  });
  document.body.appendChild(pill);
  syncVisibility();
  window.setInterval(() => {
    syncVisibility();
    healAllGraphNodes();
  }, 700);
}
function patchNodeSelectionStroke(node) {
  const orig = node?.strokeStyles?.selected;
  if (!orig || orig.__bwPatched) return;
  const wrapped = function(...args) {
    const res = orig.apply(this, args);
    if (!res) return res;
    const outlineColor = window.LiteGraph?.NODE_BOX_OUTLINE_COLOR || "#789800";
    return { ...res, color: outlineColor, lineWidth: 2.5 };
  };
  wrapped.__bwPatched = true;
  node.strokeStyles.selected = wrapped;
}
const BW_SLOT_COLORS = {
  BW_TERRAIN: "#6fa876",
  BW_ROADS: "#5ea8a2",
  BW_COMMERCIAL: "#cf9c4c",
  BW_RESIDENTIAL: "#cf7b87",
  BW_PLOTS: "#8f78cc",
  BW_SPLINE: "#5bc0be",
  BW_PCG_STACK: "#e07a5f",
  BW_ATMOS_CAM: "#6d96c4",
  BW_TOWN_SPEC: "#789800"
};
function applyForge3DCanvasStyle() {
  const canvas = app?.canvas;
  if (canvas) {
    canvas.render_connections_border = false;
    canvas.default_connection_color = {
      input_off: "#b6bfb9",
      input_on: "#789800",
      output_off: "#b6bfb9",
      output_on: "#789800"
    };
    if (canvas.default_connection_color_byType) {
      Object.assign(canvas.default_connection_color_byType, BW_SLOT_COLORS);
    }
    const g = getGraph();
    for (const n of g?._nodes ?? g?.nodes ?? []) {
      patchNodeSelectionStroke(n);
      migrateAndHealTramNode(n);
    }
    canvas.setDirty?.(true, true);
  }
}
app.registerExtension({
  name: "BlenderWorks.TownViewport",
  async setup() {
    mountTownLauncherButton();
    applyForge3DCanvasStyle();
    healAllGraphNodes();
    queueMicrotask(() => {
      applyForge3DCanvasStyle();
      healAllGraphNodes();
    });
    window.setTimeout(() => {
      applyForge3DCanvasStyle();
      healAllGraphNodes();
    }, 400);
    window.setTimeout(() => {
      applyForge3DCanvasStyle();
      healAllGraphNodes();
    }, 1500);
  },
  async afterConfigureGraph() {
    applyForge3DCanvasStyle();
    healAllGraphNodes();
  },
  async beforeRegisterNodeDef(nodeType, nodeData) {
    if (nodeData?.name === "BW_TownAssembler" || nodeData?.name === "BW_TownViewport3D") {
      const origOnExecuted = nodeType.prototype.onExecuted;
      nodeType.prototype.onExecuted = function(output) {
        origOnExecuted?.apply(this, [output]);
        const list = output?.town_spec;
        if (Array.isArray(list) && list[0]) {
          broadcastTownSpec(list[0]);
        }
      };
    }
  },
  async nodeCreated(node) {
    patchNodeSelectionStroke(node);
    migrateAndHealTramNode(node);
  },
  async loadedGraphNode(node) {
    patchNodeSelectionStroke(node);
    migrateAndHealTramNode(node);
  }
});
