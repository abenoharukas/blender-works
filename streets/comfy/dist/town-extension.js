import { app } from "../../scripts/app.js";
const last_node_id = 11;
const last_link_id = 10;
const nodes = [{ "id": 1, "type": "BW_TerrainField", "pos": [50, 60], "size": [320, 178], "flags": {}, "order": 0, "mode": 0, "inputs": [], "outputs": [{ "name": "terrain", "type": "BW_TERRAIN", "links": [1], "slot_index": 0 }], "properties": { "Node name for S&R": "BW_TerrainField" }, "widgets_values": [136, 588, 54, 1, true] }, { "id": 2, "type": "BW_RoadNetwork", "pos": [50, 280], "size": [320, 298], "flags": {}, "order": 1, "mode": 0, "inputs": [], "outputs": [{ "name": "roads", "type": "BW_ROADS", "links": [2], "slot_index": 0 }], "properties": { "Node name for S&R": "BW_RoadNetwork" }, "widgets_values": [4.8, 2.3, 136, 596, 17, 1.84, 1, 1, "514, 240", true] }, { "id": 3, "type": "BW_CommercialDistrict", "pos": [50, 620], "size": [320, 274], "flags": {}, "order": 2, "mode": 0, "inputs": [], "outputs": [{ "name": "commercial", "type": "BW_COMMERCIAL", "links": [3], "slot_index": 0 }], "properties": { "Node name for S&R": "BW_CommercialDistrict" }, "widgets_values": [true, "dotonbori", true, 0, true, 336, 424, true, true] }, { "id": 4, "type": "BW_ResidentialDistrict", "pos": [410, 60], "size": [320, 202], "flags": {}, "order": 3, "mode": 0, "inputs": [], "outputs": [{ "name": "residential", "type": "BW_RESIDENTIAL", "links": [4], "slot_index": 0 }], "properties": { "Node name for S&R": "BW_ResidentialDistrict" }, "widgets_values": [true, true, 28.5, 0.14, 9.6, 3] }, { "id": 5, "type": "BW_HeroPlotPlacement", "pos": [410, 305], "size": [320, 130], "flags": {}, "order": 4, "mode": 0, "inputs": [{ "name": "prev_plots", "type": "BW_PLOTS", "link": null }], "outputs": [{ "name": "plots", "type": "BW_PLOTS", "links": [5], "slot_index": 0 }], "properties": { "Node name for S&R": "BW_HeroPlotPlacement" }, "widgets_values": ["0: A1 (Main Plaza 0, 60)", "stack", 180] }, { "id": 6, "type": "BW_HeroPlotPlacement", "pos": [410, 475], "size": [320, 130], "flags": {}, "order": 5, "mode": 0, "inputs": [{ "name": "prev_plots", "type": "BW_PLOTS", "link": 5 }], "outputs": [{ "name": "plots", "type": "BW_PLOTS", "links": [6], "slot_index": 0 }], "properties": { "Node name for S&R": "BW_HeroPlotPlacement" }, "widgets_values": ["2: A3 (East 330, 60)", "none", 180] }, { "id": 7, "type": "BW_AtmosphereCamera", "pos": [410, 645], "size": [320, 250], "flags": {}, "order": 6, "mode": 0, "inputs": [], "outputs": [{ "name": "atmosphere_camera", "type": "BW_ATMOS_CAM", "links": [7], "slot_index": 0 }], "properties": { "Node name for S&R": "BW_AtmosphereCamera" }, "widgets_values": [22.5, "clear", 0.75, "street", 50, false, "14.2, 51.15, 556.0", "0.0, 112.0, 60.0"] }, { "id": 8, "type": "BW_TownAssembler", "pos": [780, 260], "size": [310, 224], "flags": {}, "order": 7, "mode": 0, "inputs": [{ "name": "terrain", "type": "BW_TERRAIN", "link": 1 }, { "name": "roads", "type": "BW_ROADS", "link": 2 }, { "name": "commercial", "type": "BW_COMMERCIAL", "link": 3 }, { "name": "residential", "type": "BW_RESIDENTIAL", "link": 4 }, { "name": "plots", "type": "BW_PLOTS", "link": 6 }, { "name": "atmosphere_camera", "type": "BW_ATMOS_CAM", "link": 7 }], "outputs": [{ "name": "town_spec", "type": "BW_TOWN_SPEC", "links": [9, 10], "slot_index": 0 }, { "name": "spec_json", "type": "STRING", "links": null, "slot_index": 1 }], "properties": { "Node name for S&R": "BW_TownAssembler" }, "widgets_values": ["Suzuran Hillside Town", 5930009] }, { "id": 10, "type": "BW_ExportStreetGLB", "pos": [1140, 260], "size": [360, 96], "flags": {}, "order": 8, "mode": 4, "inputs": [{ "name": "town_spec", "type": "BW_TOWN_SPEC", "link": 9 }], "outputs": [{ "name": "glb_path", "type": "STRING", "links": null, "slot_index": 0 }], "properties": { "Node name for S&R": "BW_ExportStreetGLB" }, "widgets_values": ["playground_street_rt.glb"] }, { "id": 11, "type": "BW_OfflineRender", "pos": [1140, 400], "size": [380, 224], "flags": {}, "order": 9, "mode": 4, "inputs": [{ "name": "town_spec", "type": "BW_TOWN_SPEC", "link": 10 }], "outputs": [{ "name": "image", "type": "IMAGE", "links": null, "slot_index": 0 }, { "name": "png_path", "type": "STRING", "links": null, "slot_index": 1 }], "properties": { "Node name for S&R": "BW_OfflineRender" }, "widgets_values": ["threert", 64, 1600, 900, true, "comfy"] }];
const links = [[1, 1, 0, 8, 0, "BW_TERRAIN"], [2, 2, 0, 8, 1, "BW_ROADS"], [3, 3, 0, 8, 2, "BW_COMMERCIAL"], [4, 4, 0, 8, 3, "BW_RESIDENTIAL"], [5, 5, 0, 6, 0, "BW_PLOTS"], [6, 6, 0, 8, 4, "BW_PLOTS"], [7, 7, 0, 8, 5, "BW_ATMOS_CAM"], [9, 8, 0, 10, 0, "BW_TOWN_SPEC"], [10, 8, 0, 11, 0, "BW_TOWN_SPEC"]];
const groups = [{ "title": "1. Procedural Urban Modules (城镇参数)", "bounding": [35, 10, 715, 910], "color": "#2b4238", "font_size": 20, "locked": false }, { "title": "2. Town Spec Assembly & Output (点 Run 生成配置；独立标签页预览)", "bounding": [765, 200, 780, 450], "color": "#3d4d26", "font_size": 20, "locked": false }];
const config = {};
const extra = { "ds": { "scale": 0.85, "offset": [20, 30] } };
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
      transition: transform 0.14s, background 0.14s, border-color 0.14s;
    }
    .bw-quickload-pill:hover {
      transform: translateY(-1px);
      background: #c8f36b;
      border-color: #c8f36b;
      color: #10140f;
    }
    .bw-quickload-pill.is-hidden {
      display: none;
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
  pill.title = "Load the Suzuran Hillside Town procedural generation workflow";
  pill.addEventListener("click", async () => {
    const orig = pill.textContent;
    pill.textContent = "⏳ 正在加载小镇节点图...";
    try {
      const workflowCopy = JSON.parse(JSON.stringify(suzuranWorkflow));
      await app.loadGraphData?.(workflowCopy, true, true, "suzuran_hill_town");
    } catch (err) {
      console.error("[BlenderWorks.TownViewport] Failed to load preset workflow:", err);
      pill.textContent = "⚠️ 加载失败，请查看控制台";
      window.setTimeout(() => {
        pill.textContent = orig;
      }, 2800);
      return;
    }
    pill.textContent = orig;
  });
  document.body.appendChild(pill);
  const syncVisibility = () => {
    const g = getGraph();
    const list = g?._nodes ?? g?.nodes ?? [];
    const hasTownNode = list.some((n) => String(n.comfyClass || n.type || "").startsWith("BW_"));
    pill.classList.toggle("is-hidden", hasTownNode);
  };
  syncVisibility();
  window.setInterval(syncVisibility, 700);
}
app.registerExtension({
  name: "BlenderWorks.TownViewport",
  async setup() {
    mountTownLauncherButton();
  }
});
