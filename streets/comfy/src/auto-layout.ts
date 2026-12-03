/**
 * Selection-aware, Group-aware DAG Auto Layout for ComfyUI (LiteGraph).
 *
 * - Whole canvas (0 or 1 node selected): lays out nodes inside each Group first,
 *   refits each Group's bounding box, then arranges Groups and ungrouped nodes
 *   left-to-right by topological dependency with zero overlap.
 * - Single Group selected: lays out only the nodes inside that Group and refits it.
 * - Multiple nodes selected: lays out only those selected nodes in place and
 *   refits any Group containing them.
 * - Respects LiteGraph node title bars (`NODE_TITLE_HEIGHT = 30`), collapsed nodes,
 *   and port-slot ordering to minimize spline crossings.
 * - Wrapped in `graph.beforeChange()` / `graph.afterChange()` for Cmd/Ctrl+Z undo.
 */

export interface LGSlot {
  name?: string;
  link?: number | null;
  links?: number[] | null;
}

export interface LGLink {
  id: number;
  origin_id: number;
  origin_slot: number;
  target_id: number;
  target_slot: number;
}

export interface LGNode {
  id: number;
  pos: [number, number] | Float32Array | number[];
  size: [number, number] | Float32Array | number[];
  flags?: { collapsed?: boolean };
  inputs?: LGSlot[];
  outputs?: LGSlot[];
}

export interface LGGroup {
  id?: number;
  title?: string;
  font_size?: number;
  pos: [number, number] | Float32Array | number[];
  size: [number, number] | Float32Array | number[];
  recomputeInsideNodes?: () => void;
}

export interface LGGraph {
  _nodes?: LGNode[];
  nodes?: LGNode[];
  _groups?: LGGroup[];
  groups?: LGGroup[];
  links?: Map<number, LGLink> | Record<number, LGLink | undefined>;
  beforeChange?: () => void;
  afterChange?: () => void;
  setDirtyCanvas?: (fg?: boolean, bg?: boolean) => void;
}

export interface LGCanvas {
  selected_nodes?: Record<string | number, LGNode>;
  selected_group?: LGGroup | null;
  setDirty?: (fg?: boolean, bg?: boolean) => void;
  emitBeforeChange?: () => void;
  emitAfterChange?: () => void;
}

interface Box {
  id: string;
  width: number;
  height: number;
  origX: number;
  origY: number;
  /** Optional external target slot hint (for ordering group outputs top-to-bottom). */
  extSlotHint?: number;
}

interface DirectedEdge {
  from: string;
  to: string;
  fromSlot: number;
  toSlot: number;
  toSlotCount: number;
}

const COL_GAP = 76;
const ROW_GAP = 34;
const SUBCOL_GAP = 40;
const MAX_COL_HEIGHT = 1040;
const GROUP_PAD_X = 28;
const GROUP_PAD_BOTTOM = 26;
const GROUP_HEADER_EXTRA = 24;
const TOP_LEVEL_COL_GAP = 84;
const TOP_LEVEL_ROW_GAP = 48;

function getTitleHeight(): number {
  const lg = (window as { LiteGraph?: { NODE_TITLE_HEIGHT?: number } }).LiteGraph;
  return typeof lg?.NODE_TITLE_HEIGHT === 'number' ? lg.NODE_TITLE_HEIGHT : 30;
}

function getAllLinks(graph: LGGraph): LGLink[] {
  const links = graph.links;
  if (!links) return [];
  const maybeMap = links as unknown as { values?: () => IterableIterator<LGLink> };
  if (links instanceof Map || typeof maybeMap.values === 'function') {
    return Array.from(maybeMap.values!()).filter(Boolean);
  }
  return Object.values(links).filter((l): l is LGLink => Boolean(l));
}

function getNodeVisualRect(node: LGNode, titleH: number): {
  x: number;
  y: number;
  w: number;
  h: number;
} {
  const collapsed = Boolean(node.flags?.collapsed);
  const w = Math.max(120, Number(node.size?.[0] ?? 240));
  const bodyH = collapsed ? 0 : Math.max(40, Number(node.size?.[1] ?? 120));
  const x = Number(node.pos?.[0] ?? 0);
  const y = Number(node.pos?.[1] ?? 0) - titleH;
  return { x, y, w, h: bodyH + titleH };
}

function setNodeVisualPos(node: LGNode, visualX: number, visualY: number, titleH: number): void {
  node.pos[0] = Math.round(visualX);
  node.pos[1] = Math.round(visualY + titleH);
}

function groupContainsNode(group: LGGroup, node: LGNode, titleH: number): boolean {
  const r = getNodeVisualRect(node, titleH);
  const cx = r.x + r.w * 0.5;
  const cy = r.y + r.h * 0.5;
  const gx = Number(group.pos?.[0] ?? 0);
  const gy = Number(group.pos?.[1] ?? 0);
  const gw = Number(group.size?.[0] ?? 0);
  const gh = Number(group.size?.[1] ?? 0);
  return cx >= gx && cx <= gx + gw && cy >= gy && cy <= gy + gh;
}

function mapNodesToGroups(
  nodes: LGNode[],
  groups: LGGroup[],
  titleH: number,
): { nodeToGroup: Map<number, LGGroup>; groupToNodes: Map<LGGroup, LGNode[]> } {
  const nodeToGroup = new Map<number, LGGroup>();
  const groupToNodes = new Map<LGGroup, LGNode[]>();
  for (const g of groups) groupToNodes.set(g, []);

  // Prefer smallest enclosing group if groups overlap
  const sortedGroups = [...groups].sort(
    (a, b) => Number(a.size[0]) * Number(a.size[1]) - Number(b.size[0]) * Number(b.size[1]),
  );

  for (const node of nodes) {
    for (const g of sortedGroups) {
      if (groupContainsNode(g, node, titleH)) {
        nodeToGroup.set(node.id, g);
        groupToNodes.get(g)!.push(node);
        break;
      }
    }
  }
  return { nodeToGroup, groupToNodes };
}

function refitGroupToNodes(group: LGGroup, members: LGNode[], titleH: number): void {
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

/**
 * Layered left-to-right Sugiyama-style DAG layout with slot-aware barycenter ordering.
 */
function layoutBoxes(
  boxes: Box[],
  edges: DirectedEdge[],
  colGap: number,
  rowGap: number,
  originX: number,
  originY: number,
): Map<string, { x: number; y: number }> {
  const result = new Map<string, { x: number; y: number }>();
  if (!boxes.length) return result;

  const boxById = new Map(boxes.map((b) => [b.id, b]));
  const outgoing = new Map<string, DirectedEdge[]>();
  const incoming = new Map<string, DirectedEdge[]>();
  for (const b of boxes) {
    outgoing.set(b.id, []);
    incoming.set(b.id, []);
  }

  for (const e of edges) {
    if (e.from === e.to || !boxById.has(e.from) || !boxById.has(e.to)) continue;
    outgoing.get(e.from)!.push(e);
    incoming.get(e.to)!.push(e);
  }

  // 1. Assign topological layers (longest path from sources, cycle-safe)
  const rank = new Map<string, number>();
  const visiting = new Set<string>();

  function computeRank(id: string): number {
    const cached = rank.get(id);
    if (cached !== undefined) return cached;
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

  // Pull source nodes rightwards so they sit directly left of their earliest target
  for (const b of boxes) {
    if ((incoming.get(b.id)?.length ?? 0) === 0) {
      const outs = outgoing.get(b.id) ?? [];
      if (outs.length > 0) {
        const minTargetRank = Math.min(...outs.map((e) => rank.get(e.to) ?? 1));
        rank.set(b.id, Math.max(0, minTargetRank - 1));
      }
    }
  }

  // Group into columns
  const maxRank = Math.max(0, ...rank.values());
  const columns: Box[][] = Array.from({ length: maxRank + 1 }, () => []);
  for (const b of boxes) {
    columns[rank.get(b.id) ?? 0].push(b);
  }

  // Initial sort inside each column by external slot hint (if any) then original Y
  for (const col of columns) {
    col.sort((a, b) => {
      const ha = a.extSlotHint ?? Infinity;
      const hb = b.extSlotHint ?? Infinity;
      if (ha !== hb) return ha - hb;
      return a.origY - b.origY || a.origX - b.origX;
    });
  }

  // 2. Barycenter crossing-minimization sweeps (port-slot aware!)
  const posInCol = new Map<string, number>();
  const refreshPosIndex = () => {
    for (const col of columns) {
      col.forEach((b, idx) => posInCol.set(b.id, idx));
    }
  };
  refreshPosIndex();

  for (let pass = 0; pass < 4; pass++) {
    // Forward sweep: order each column by upstream neighbor positions
    for (let c = 1; c < columns.length; c++) {
      const col = columns[c];
      const scores = new Map<string, number>();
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

    // Backward sweep: order each column by downstream target position + input slot index
    for (let c = columns.length - 2; c >= 0; c--) {
      const col = columns[c];
      const scores = new Map<string, number>();
      for (const b of col) {
        const outs = outgoing.get(b.id) ?? [];
        if (outs.length === 0) {
          scores.set(b.id, posInCol.get(b.id) ?? 0);
        } else {
          let sum = 0;
          for (const e of outs) {
            const slotBias = e.toSlotCount > 1 ? (e.toSlot / e.toSlotCount) * 0.85 : 0;
            sum += (posInCol.get(e.to) ?? 0) + slotBias;
          }
          scores.set(b.id, sum / outs.length);
        }
      }
      col.sort((a, b) => (scores.get(a.id) ?? 0) - (scores.get(b.id) ?? 0) || a.origY - b.origY);
      col.forEach((b, idx) => posInCol.set(b.id, idx));
    }
  }

  // 3. Split overly tall columns (e.g. 6+ independent parameter nodes) into balanced sub-columns
  const visualCols: { boxes: Box[]; gapAfter: number }[] = [];
  for (let c = 0; c < columns.length; c++) {
    const col = columns[c];
    if (!col.length) continue;
    const totalH = col.reduce((acc, b) => acc + b.height, 0) + rowGap * (col.length - 1);
    if (col.length >= 4 && totalH > MAX_COL_HEIGHT) {
      const numSub = Math.min(3, Math.ceil(totalH / 920));
      const targetSubH = totalH / numSub;
      const subCols: Box[][] = [[]];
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
          gapAfter: idx < subCols.length - 1 ? SUBCOL_GAP : colGap,
        });
      });
    } else {
      visualCols.push({ boxes: col, gapAfter: colGap });
    }
  }

  // 4. Assign X and Y coordinates, vertically balancing columns around the tallest column
  const colWidths = visualCols.map((vc) => Math.max(...vc.boxes.map((b) => b.width)));
  const colHeights = visualCols.map(
    (vc) => vc.boxes.reduce((acc, b) => acc + b.height, 0) + rowGap * (vc.boxes.length - 1),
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

function buildNodeEdges(nodes: LGNode[], links: LGLink[]): DirectedEdge[] {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const edges: DirectedEdge[] = [];
  for (const l of links) {
    if (!byId.has(l.origin_id) || !byId.has(l.target_id) || l.origin_id === l.target_id) continue;
    const targetNode = byId.get(l.target_id)!;
    edges.push({
      from: String(l.origin_id),
      to: String(l.target_id),
      fromSlot: Number(l.origin_slot ?? 0),
      toSlot: Number(l.target_slot ?? 0),
      toSlotCount: Math.max(1, targetNode.inputs?.length ?? 1),
    });
  }
  return edges;
}

function computeExternalSlotHints(members: LGNode[], allLinks: LGLink[]): Map<number, number> {
  const memberIds = new Set(members.map((n) => n.id));
  const hints = new Map<number, number>();
  for (const l of allLinks) {
    if (memberIds.has(l.origin_id) && !memberIds.has(l.target_id)) {
      const prev = hints.get(l.origin_id);
      const slot = Number(l.target_slot ?? 0);
      if (prev === undefined || slot < prev) {
        hints.set(l.origin_id, slot);
      }
    }
  }
  return hints;
}

function makeMemberBoxes(members: LGNode[], allLinks: LGLink[], titleH: number): Box[] {
  const extHints = computeExternalSlotHints(members, allLinks);
  return members.map((n) => {
    const r = getNodeVisualRect(n, titleH);
    return {
      id: String(n.id),
      width: r.w,
      height: r.h,
      origX: r.x,
      origY: r.y,
      extSlotHint: extHints.get(n.id),
    };
  });
}

export interface AutoLayoutResult {
  movedCount: number;
  scope: 'group' | 'selection' | 'canvas' | 'empty';
}

export function runComfyAutoLayout(graph: LGGraph | null, canvas: LGCanvas | null): AutoLayoutResult {
  if (!graph) return { movedCount: 0, scope: 'empty' };
  const allNodes = graph._nodes ?? graph.nodes ?? [];
  if (!allNodes.length) return { movedCount: 0, scope: 'empty' };

  const allGroups = graph._groups ?? graph.groups ?? [];
  const allLinks = getAllLinks(graph);
  const titleH = getTitleHeight();

  const selectedNodes = Object.values(canvas?.selected_nodes ?? {}).filter((n): n is LGNode =>
    Boolean(n && typeof n.id === 'number'),
  );
  const selectedGroup = canvas?.selected_group ?? null;

  const { nodeToGroup, groupToNodes } = mapNodesToGroups(allNodes, allGroups, titleH);

  // Begin undo transaction
  canvas?.emitBeforeChange?.();
  graph.beforeChange?.();

  let movedCount = 0;
  let scope: AutoLayoutResult['scope'] = 'canvas';

  try {
    // Case A: Single Group selected (no multi-node selection outside it)
    if (selectedGroup && selectedNodes.length === 0) {
      const members = groupToNodes.get(selectedGroup) ?? [];
      if (members.length > 0) {
        scope = 'group';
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
    }
    // Case B: >= 2 specific nodes selected -> lay out selection in place
    else if (selectedNodes.length >= 2) {
      scope = 'selection';
      const boxes = makeMemberBoxes(selectedNodes, allLinks, titleH);
      const minX = Math.min(...boxes.map((b) => b.origX));
      const minY = Math.min(...boxes.map((b) => b.origY));
      const placed = layoutBoxes(boxes, buildNodeEdges(selectedNodes, allLinks), COL_GAP, ROW_GAP, minX, minY);
      const touchedGroups = new Set<LGGroup>();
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
    }
    // Case C: Whole-canvas hierarchical layout (layout each Group internally, then top-level Groups + free nodes)
    else {
      scope = 'canvas';
      const nonEmptyGroups: LGGroup[] = [];

      // Step 1: Lay out nodes inside each non-empty Group and fit the Group tightly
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

      // Step 2: Build top-level super-nodes (each non-empty Group + each ungrouped node)
      const entityKeyOfNode = new Map<number, string>();
      const topBoxes: Box[] = [];
      const groupByKey = new Map<string, LGGroup>();
      const freeNodeByKey = new Map<string, LGNode>();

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
          origY: Number(g.pos[1]),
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
          origY: r.y,
        });
      }

      const topEdges: DirectedEdge[] = [];
      const seenPair = new Set<string>();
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
          toSlotCount: 1,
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
