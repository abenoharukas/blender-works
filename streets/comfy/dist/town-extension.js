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
const COL_GAP = 76;
const ROW_GAP = 34;
const SUBCOL_GAP = 40;
const MAX_COL_HEIGHT = 1040;
const GROUP_PAD_X = 28;
const GROUP_PAD_BOTTOM = 26;
const GROUP_HEADER_EXTRA = 24;
const TOP_LEVEL_COL_GAP = 84;
const TOP_LEVEL_ROW_GAP = 48;
function getTitleHeight() {
  const lg = window.LiteGraph;
  return typeof lg?.NODE_TITLE_HEIGHT === "number" ? lg.NODE_TITLE_HEIGHT : 30;
}
function getAllLinks(graph) {
  const links2 = graph.links;
  if (!links2) return [];
  const maybeMap = links2;
  if (links2 instanceof Map || typeof maybeMap.values === "function") {
    return Array.from(maybeMap.values()).filter(Boolean);
  }
  return Object.values(links2).filter((l) => Boolean(l));
}
function getNodeVisualRect(node, titleH) {
  const collapsed = Boolean(node.flags?.collapsed);
  const w = Math.max(120, Number(node.size?.[0] ?? 240));
  const bodyH = collapsed ? 0 : Math.max(40, Number(node.size?.[1] ?? 120));
  const x = Number(node.pos?.[0] ?? 0);
  const y = Number(node.pos?.[1] ?? 0) - titleH;
  return { x, y, w, h: bodyH + titleH };
}
function setNodeVisualPos(node, visualX, visualY, titleH) {
  node.pos[0] = Math.round(visualX);
  node.pos[1] = Math.round(visualY + titleH);
}
function groupContainsNode(group, node, titleH) {
  const r = getNodeVisualRect(node, titleH);
  const cx = r.x + r.w * 0.5;
  const cy = r.y + r.h * 0.5;
  const gx = Number(group.pos?.[0] ?? 0);
  const gy = Number(group.pos?.[1] ?? 0);
  const gw = Number(group.size?.[0] ?? 0);
  const gh = Number(group.size?.[1] ?? 0);
  return cx >= gx && cx <= gx + gw && cy >= gy && cy <= gy + gh;
}
function mapNodesToGroups(nodes2, groups2, titleH) {
  const nodeToGroup = /* @__PURE__ */ new Map();
  const groupToNodes = /* @__PURE__ */ new Map();
  for (const g of groups2) groupToNodes.set(g, []);
  const sortedGroups = [...groups2].sort(
    (a, b) => Number(a.size[0]) * Number(a.size[1]) - Number(b.size[0]) * Number(b.size[1])
  );
  for (const node of nodes2) {
    for (const g of sortedGroups) {
      if (groupContainsNode(g, node, titleH)) {
        nodeToGroup.set(node.id, g);
        groupToNodes.get(g).push(node);
        break;
      }
    }
  }
  return { nodeToGroup, groupToNodes };
}
function refitGroupToNodes(group, members, titleH) {
  if (!members.length) return;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const n of members) {
    const r = getNodeVisualRect(n, titleH);
    minX = Math.min(minX, r.x);
    minY = Math.min(minY, r.y);
    maxX = Math.max(maxX, r.x + r.w);
    maxY = Math.max(maxY, r.y + r.h);
  }
  const fontSize = Math.max(16, Number(group.font_size ?? 20));
  const topPad = fontSize + GROUP_HEADER_EXTRA;
  group.pos[0] = Math.round(minX - GROUP_PAD_X);
  group.pos[1] = Math.round(minY - topPad);
  group.size[0] = Math.round(maxX - minX + GROUP_PAD_X * 2);
  group.size[1] = Math.round(maxY - minY + topPad + GROUP_PAD_BOTTOM);
  group.recomputeInsideNodes?.();
}
function layoutBoxes(boxes, edges, colGap, rowGap, originX, originY) {
  const result = /* @__PURE__ */ new Map();
  if (!boxes.length) return result;
  const boxById = new Map(boxes.map((b) => [b.id, b]));
  const outgoing = /* @__PURE__ */ new Map();
  const incoming = /* @__PURE__ */ new Map();
  for (const b of boxes) {
    outgoing.set(b.id, []);
    incoming.set(b.id, []);
  }
  for (const e of edges) {
    if (e.from === e.to || !boxById.has(e.from) || !boxById.has(e.to)) continue;
    outgoing.get(e.from).push(e);
    incoming.get(e.to).push(e);
  }
  const rank = /* @__PURE__ */ new Map();
  const visiting = /* @__PURE__ */ new Set();
  function computeRank(id) {
    const cached = rank.get(id);
    if (cached !== void 0) return cached;
    if (visiting.has(id)) return 0;
    visiting.add(id);
    let best = 0;
    for (const e of incoming.get(id) ?? []) {
      best = Math.max(best, computeRank(e.from) + 1);
    }
    visiting.delete(id);
    rank.set(id, best);
    return best;
  }
  for (const b of boxes) computeRank(b.id);
  for (const b of boxes) {
    if ((incoming.get(b.id)?.length ?? 0) === 0) {
      const outs = outgoing.get(b.id) ?? [];
      if (outs.length > 0) {
        const minTargetRank = Math.min(...outs.map((e) => rank.get(e.to) ?? 1));
        rank.set(b.id, Math.max(0, minTargetRank - 1));
      }
    }
  }
  const maxRank = Math.max(0, ...rank.values());
  const columns = Array.from({ length: maxRank + 1 }, () => []);
  for (const b of boxes) {
    columns[rank.get(b.id) ?? 0].push(b);
  }
  for (const col of columns) {
    col.sort((a, b) => {
      const ha = a.extSlotHint ?? Infinity;
      const hb = b.extSlotHint ?? Infinity;
      if (ha !== hb) return ha - hb;
      return a.origY - b.origY || a.origX - b.origX;
    });
  }
  const posInCol = /* @__PURE__ */ new Map();
  const refreshPosIndex = () => {
    for (const col of columns) {
      col.forEach((b, idx) => posInCol.set(b.id, idx));
    }
  };
  refreshPosIndex();
  for (let pass = 0; pass < 4; pass++) {
    for (let c = 1; c < columns.length; c++) {
      const col = columns[c];
      const scores = /* @__PURE__ */ new Map();
      for (const b of col) {
        const ins = incoming.get(b.id) ?? [];
        if (ins.length === 0) {
          scores.set(b.id, posInCol.get(b.id) ?? 0);
        } else {
          let sum = 0;
          for (const e of ins) {
            sum += (posInCol.get(e.from) ?? 0) + e.fromSlot * 0.08;
          }
          scores.set(b.id, sum / ins.length);
        }
      }
      col.sort((a, b) => (scores.get(a.id) ?? 0) - (scores.get(b.id) ?? 0) || a.origY - b.origY);
      col.forEach((b, idx) => posInCol.set(b.id, idx));
    }
    for (let c = columns.length - 2; c >= 0; c--) {
      const col = columns[c];
      const scores = /* @__PURE__ */ new Map();
      for (const b of col) {
        const outs = outgoing.get(b.id) ?? [];
        if (outs.length === 0) {
          scores.set(b.id, posInCol.get(b.id) ?? 0);
        } else {
          let sum = 0;
          for (const e of outs) {
            const slotBias = e.toSlotCount > 1 ? e.toSlot / e.toSlotCount * 0.85 : 0;
            sum += (posInCol.get(e.to) ?? 0) + slotBias;
          }
          scores.set(b.id, sum / outs.length);
        }
      }
      col.sort((a, b) => (scores.get(a.id) ?? 0) - (scores.get(b.id) ?? 0) || a.origY - b.origY);
      col.forEach((b, idx) => posInCol.set(b.id, idx));
    }
  }
  const visualCols = [];
  for (let c = 0; c < columns.length; c++) {
    const col = columns[c];
    if (!col.length) continue;
    const totalH = col.reduce((acc, b) => acc + b.height, 0) + rowGap * (col.length - 1);
    if (col.length >= 4 && totalH > MAX_COL_HEIGHT) {
      const numSub = Math.min(3, Math.ceil(totalH / 920));
      const targetSubH = totalH / numSub;
      const subCols = [[]];
      let accH = 0;
      for (const b of col) {
        const cur = subCols[subCols.length - 1];
        if (cur.length > 0 && subCols.length < numSub && accH + b.height * 0.5 > targetSubH) {
          subCols.push([b]);
          accH = b.height;
        } else {
          cur.push(b);
          accH += (cur.length > 1 ? rowGap : 0) + b.height;
        }
      }
      subCols.forEach((sc, idx) => {
        visualCols.push({
          boxes: sc,
          gapAfter: idx < subCols.length - 1 ? SUBCOL_GAP : colGap
        });
      });
    } else {
      visualCols.push({ boxes: col, gapAfter: colGap });
    }
  }
  const colWidths = visualCols.map((vc) => Math.max(...vc.boxes.map((b) => b.width)));
  const colHeights = visualCols.map(
    (vc) => vc.boxes.reduce((acc, b) => acc + b.height, 0) + rowGap * (vc.boxes.length - 1)
  );
  const maxColHeight = Math.max(0, ...colHeights);
  let cursorX = originX;
  for (let c = 0; c < visualCols.length; c++) {
    const vc = visualCols[c];
    let cursorY = originY + Math.max(0, (maxColHeight - colHeights[c]) * 0.5);
    for (const b of vc.boxes) {
      result.set(b.id, { x: cursorX, y: cursorY });
      cursorY += b.height + rowGap;
    }
    cursorX += colWidths[c] + vc.gapAfter;
  }
  return result;
}
function buildNodeEdges(nodes2, links2) {
  const byId = new Map(nodes2.map((n) => [n.id, n]));
  const edges = [];
  for (const l of links2) {
    if (!byId.has(l.origin_id) || !byId.has(l.target_id) || l.origin_id === l.target_id) continue;
    const targetNode = byId.get(l.target_id);
    edges.push({
      from: String(l.origin_id),
      to: String(l.target_id),
      fromSlot: Number(l.origin_slot ?? 0),
      toSlot: Number(l.target_slot ?? 0),
      toSlotCount: Math.max(1, targetNode.inputs?.length ?? 1)
    });
  }
  return edges;
}
function computeExternalSlotHints(members, allLinks) {
  const memberIds = new Set(members.map((n) => n.id));
  const hints = /* @__PURE__ */ new Map();
  for (const l of allLinks) {
    if (memberIds.has(l.origin_id) && !memberIds.has(l.target_id)) {
      const prev = hints.get(l.origin_id);
      const slot = Number(l.target_slot ?? 0);
      if (prev === void 0 || slot < prev) {
        hints.set(l.origin_id, slot);
      }
    }
  }
  return hints;
}
function makeMemberBoxes(members, allLinks, titleH) {
  const extHints = computeExternalSlotHints(members, allLinks);
  return members.map((n) => {
    const r = getNodeVisualRect(n, titleH);
    return {
      id: String(n.id),
      width: r.w,
      height: r.h,
      origX: r.x,
      origY: r.y,
      extSlotHint: extHints.get(n.id)
    };
  });
}
function runComfyAutoLayout(graph, canvas) {
  if (!graph) return { movedCount: 0, scope: "empty" };
  const allNodes = graph._nodes ?? graph.nodes ?? [];
  if (!allNodes.length) return { movedCount: 0, scope: "empty" };
  const allGroups = graph._groups ?? graph.groups ?? [];
  const allLinks = getAllLinks(graph);
  const titleH = getTitleHeight();
  const selectedNodes = Object.values(canvas?.selected_nodes ?? {}).filter(
    (n) => Boolean(n && typeof n.id === "number")
  );
  const selectedGroup = canvas?.selected_group ?? null;
  const { nodeToGroup, groupToNodes } = mapNodesToGroups(allNodes, allGroups, titleH);
  canvas?.emitBeforeChange?.();
  graph.beforeChange?.();
  let movedCount = 0;
  let scope = "canvas";
  try {
    if (selectedGroup && selectedNodes.length === 0) {
      const members = groupToNodes.get(selectedGroup) ?? [];
      if (members.length > 0) {
        scope = "group";
        const boxes = makeMemberBoxes(members, allLinks, titleH);
        const minX = Math.min(...boxes.map((b) => b.origX));
        const minY = Math.min(...boxes.map((b) => b.origY));
        const placed = layoutBoxes(boxes, buildNodeEdges(members, allLinks), COL_GAP, ROW_GAP, minX, minY);
        for (const n of members) {
          const pos = placed.get(String(n.id));
          if (pos) {
            setNodeVisualPos(n, pos.x, pos.y, titleH);
            movedCount += 1;
          }
        }
        refitGroupToNodes(selectedGroup, members, titleH);
      }
    } else if (selectedNodes.length >= 2) {
      scope = "selection";
      const boxes = makeMemberBoxes(selectedNodes, allLinks, titleH);
      const minX = Math.min(...boxes.map((b) => b.origX));
      const minY = Math.min(...boxes.map((b) => b.origY));
      const placed = layoutBoxes(boxes, buildNodeEdges(selectedNodes, allLinks), COL_GAP, ROW_GAP, minX, minY);
      const touchedGroups = /* @__PURE__ */ new Set();
      for (const n of selectedNodes) {
        const pos = placed.get(String(n.id));
        if (pos) {
          setNodeVisualPos(n, pos.x, pos.y, titleH);
          movedCount += 1;
          const g = nodeToGroup.get(n.id);
          if (g) touchedGroups.add(g);
        }
      }
      for (const g of touchedGroups) {
        refitGroupToNodes(g, groupToNodes.get(g) ?? [], titleH);
      }
    } else {
      scope = "canvas";
      const nonEmptyGroups = [];
      for (const g of allGroups) {
        const members = groupToNodes.get(g) ?? [];
        if (!members.length) continue;
        nonEmptyGroups.push(g);
        const boxes = makeMemberBoxes(members, allLinks, titleH);
        const placed = layoutBoxes(boxes, buildNodeEdges(members, allLinks), COL_GAP, ROW_GAP, 0, 0);
        for (const n of members) {
          const pos = placed.get(String(n.id));
          if (pos) {
            setNodeVisualPos(n, pos.x, pos.y, titleH);
            movedCount += 1;
          }
        }
        refitGroupToNodes(g, members, titleH);
      }
      const entityKeyOfNode = /* @__PURE__ */ new Map();
      const topBoxes = [];
      const groupByKey = /* @__PURE__ */ new Map();
      const freeNodeByKey = /* @__PURE__ */ new Map();
      nonEmptyGroups.forEach((g, idx) => {
        const key = `group:${idx}`;
        groupByKey.set(key, g);
        const members = groupToNodes.get(g) ?? [];
        for (const n of members) entityKeyOfNode.set(n.id, key);
        topBoxes.push({
          id: key,
          width: Math.max(160, Number(g.size[0])),
          height: Math.max(120, Number(g.size[1])),
          origX: Number(g.pos[0]),
          origY: Number(g.pos[1])
        });
      });
      for (const n of allNodes) {
        if (nodeToGroup.has(n.id)) continue;
        const key = `node:${n.id}`;
        entityKeyOfNode.set(n.id, key);
        freeNodeByKey.set(key, n);
        const r = getNodeVisualRect(n, titleH);
        topBoxes.push({
          id: key,
          width: r.w,
          height: r.h,
          origX: r.x,
          origY: r.y
        });
      }
      const topEdges = [];
      const seenPair = /* @__PURE__ */ new Set();
      for (const l of allLinks) {
        const fromKey = entityKeyOfNode.get(l.origin_id);
        const toKey = entityKeyOfNode.get(l.target_id);
        if (!fromKey || !toKey || fromKey === toKey) continue;
        const sig = `${fromKey}->${toKey}`;
        if (seenPair.has(sig)) continue;
        seenPair.add(sig);
        topEdges.push({
          from: fromKey,
          to: toKey,
          fromSlot: Number(l.origin_slot ?? 0),
          toSlot: Number(l.target_slot ?? 0),
          toSlotCount: 1
        });
      }
      const topPlaced = layoutBoxes(topBoxes, topEdges, TOP_LEVEL_COL_GAP, TOP_LEVEL_ROW_GAP, 40, 40);
      for (const [key, pos] of topPlaced.entries()) {
        const g = groupByKey.get(key);
        if (g) {
          const dx = Math.round(pos.x - Number(g.pos[0]));
          const dy = Math.round(pos.y - Number(g.pos[1]));
          g.pos[0] = Math.round(Number(g.pos[0]) + dx);
          g.pos[1] = Math.round(Number(g.pos[1]) + dy);
          for (const n of groupToNodes.get(g) ?? []) {
            n.pos[0] = Math.round(Number(n.pos[0]) + dx);
            n.pos[1] = Math.round(Number(n.pos[1]) + dy);
          }
          g.recomputeInsideNodes?.();
          continue;
        }
        const freeNode = freeNodeByKey.get(key);
        if (freeNode) {
          setNodeVisualPos(freeNode, pos.x, pos.y, titleH);
          movedCount += 1;
        }
      }
    }
  } finally {
    graph.afterChange?.();
    canvas?.emitAfterChange?.();
    graph.setDirtyCanvas?.(true, true);
    canvas?.setDirty?.(true, true);
  }
  return { movedCount, scope };
}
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
    .bw-floating-bar {
      position: fixed;
      top: 50px;
      left: 196px;
      z-index: 9500;
      display: flex;
      align-items: center;
      gap: 6px;
    }
    .bw-quickload-pill {
      display: flex;
      align-items: center;
      gap: 6px;
      height: 32px;
      padding: 0 12px;
      border-radius: 8px;
      border: 1px solid var(--border-color, #d4d9d5);
      background: var(--comfy-menu-bg, #fafbfa);
      box-shadow: 0 2px 8px rgba(38, 48, 41, 0.10);
      color: var(--fg-color, #202522);
      font: 600 12px/1 -apple-system, BlinkMacSystemFont, 'DM Sans', sans-serif;
      cursor: pointer;
      transition: transform 0.14s, background 0.14s, border-color 0.14s, color 0.14s;
    }
    .bw-quickload-pill.is-compact {
      height: 30px;
      padding: 0 11px;
    }
    .bw-quickload-pill:hover {
      transform: translateY(-1px);
      background: #edf2df;
      border-color: #789800;
      color: #4d6100;
    }
    .bw-layout-pill.is-done {
      border-color: #789800;
      background: #edf2df;
      color: #4d6100;
    }
  `;
  document.head.appendChild(style);
}
function getGraph() {
  return app?.graph ?? null;
}
let layoutFeedbackTimer = null;
function triggerAutoLayout(layoutBtn) {
  const g = getGraph();
  const c = app?.canvas ?? null;
  const res = runComfyAutoLayout(g, c);
  const btn = layoutBtn ?? document.getElementById("bw-autolayout-pill");
  if (btn && res.movedCount > 0) {
    const scopeText = res.scope === "group" ? "分组" : res.scope === "selection" ? "选中" : "全图";
    btn.textContent = `✓ 已整理${scopeText} (${res.movedCount})`;
    btn.classList.add("is-done");
    if (layoutFeedbackTimer !== null) window.clearTimeout(layoutFeedbackTimer);
    layoutFeedbackTimer = window.setTimeout(() => {
      btn.textContent = "✨ 自动布局";
      btn.classList.remove("is-done");
    }, 1600);
  }
}
function patchCanvasContextMenuForAutoLayout() {
  const canvas = app?.canvas;
  const orig = canvas?.getCanvasMenuOptions;
  if (!canvas || !orig || orig.__bwLayoutPatched) return;
  const wrapped = function() {
    const items = orig.call(this);
    if (Array.isArray(items)) {
      items.push(null, {
        content: "✨ 自动布局 (Auto Layout · Shift+L)",
        callback: () => triggerAutoLayout()
      });
    }
    return items;
  };
  wrapped.__bwLayoutPatched = true;
  canvas.getCanvasMenuOptions = wrapped;
}
function bindAutoLayoutShortcut() {
  const win = window;
  win.__bwAutoLayout = () => triggerAutoLayout();
  if (win.__bwLayoutKeyBound) return;
  win.__bwLayoutKeyBound = true;
  window.addEventListener("keydown", (event) => {
    if (!event.shiftKey || event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.key !== "L" && event.key !== "l") return;
    const target = event.target;
    if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT" || target.isContentEditable)) {
      return;
    }
    event.preventDefault();
    triggerAutoLayout();
  });
}
function mountTownLauncherButton() {
  injectExtensionStyles();
  if (document.getElementById("bw-floating-bar")) return;
  const bar = document.createElement("div");
  bar.id = "bw-floating-bar";
  bar.className = "bw-floating-bar";
  const pill = document.createElement("button");
  pill.id = "bw-quickload-pill";
  pill.type = "button";
  pill.className = "bw-quickload-pill";
  pill.textContent = "🏙️ 一键加载日式坡道小镇";
  pill.title = "加载 / 重置默认日式坡道小镇 PCG 节点图 (Suzuran Hillside Town)";
  const layoutBtn = document.createElement("button");
  layoutBtn.id = "bw-autolayout-pill";
  layoutBtn.type = "button";
  layoutBtn.className = "bw-quickload-pill bw-layout-pill is-compact";
  layoutBtn.textContent = "✨ 自动布局";
  layoutBtn.title = "自动排列节点（未选排全图，选中节点/分组只排局部 · 快捷键 Shift+L，Cmd+Z 可撤销）";
  layoutBtn.addEventListener("click", () => triggerAutoLayout(layoutBtn));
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
  bar.append(pill, layoutBtn);
  document.body.appendChild(bar);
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
    patchCanvasContextMenuForAutoLayout();
  }
}
app.registerExtension({
  name: "BlenderWorks.TownViewport",
  async setup() {
    mountTownLauncherButton();
    bindAutoLayoutShortcut();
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
