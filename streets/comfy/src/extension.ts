/**
 * ComfyUI Frontend Extension for `blender-works` Town Studio.
 *
 * ComfyUI is strictly for authoring & generating town specs / GLB / offline renders.
 * Zero 3D preview, zero iframes, and zero DOM widgets are mounted inside ComfyUI;
 * previewing is done separately in your own browser tab (`/bw-town/web/index.html`),
 * synchronized live via `BroadcastChannel('bw-town-sync')`.
 */

// @ts-expect-error Resolved at runtime by ComfyUI's web frontend (`/scripts/app.js`)
import { app } from '../../scripts/app.js';
import suzuranWorkflow from '../workflows/suzuran_hill_town.json';
import { runComfyAutoLayout, type LGCanvas, type LGGraph } from './auto-layout';

interface LiteGraphWidget {
  name: string;
  type?: string;
  value: unknown;
  callback?: (value: unknown) => void;
}

interface LiteGraphNode {
  id: number;
  type?: string;
  comfyClass?: string;
  size?: [number, number] | number[];
  widgets?: LiteGraphWidget[];
  widgets_values?: unknown[];
  strokeStyles?: Record<
    string,
    (((...args: unknown[]) => Record<string, unknown> | undefined) & { __bwPatched?: boolean }) | undefined
  >;
}

interface LiteGraphNodeType {
  prototype: {
    onExecuted?: (output: Record<string, unknown>) => void;
  };
}

interface LiteGraphCanvasGraph {
  _nodes?: LiteGraphNode[];
  nodes?: LiteGraphNode[];
  setDirtyCanvas?: (fg?: boolean, bg?: boolean) => void;
}

const STYLE_ID = 'bw-town-comfy-styles';
const townSyncChannel =
  typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('bw-town-sync') : null;

const VALID_TRAM_ANCHORS = new Set(['stack_forecourt', 'custom_ew', 'spline']);
const VALID_TRAM_MODES = new Set(['elevated_viaduct', 'ground_tram']);
const VALID_TRAM_LAYOUTS = new Set(['passing_4track', 'full_4track', 'double_2track']);
const VALID_TRAM_SCHEMES = new Set(['retro_cream_green', 'vermilion_express', 'modern_silver']);

function broadcastTownSpec(spec: unknown): void {
  if (!spec || typeof spec !== 'object') return;
  townSyncChannel?.postMessage({ type: 'bw:applyTownSpec', spec });
}

function finiteNum(val: unknown, fallback: number, min = -Infinity, max = Infinity): number {
  const n = typeof val === 'number' ? val : Number(val);
  if (!Number.isFinite(n) || typeof val === 'boolean') return fallback;
  return Math.min(max, Math.max(min, n));
}

/**
 * Automatically heals `BW_ElevatedTram` nodes restored from an older 11-widget
 * `localStorage` workflow where inserting `track_layout` & `passing_loop_len`
 * shifted positional `widgets_values` by +2 slots.
 */
function migrateAndHealTramNode(node: LiteGraphNode | null | undefined): boolean {
  if (!node) return false;
  const cls = String(node.comfyClass || node.type || '');
  if (cls !== 'BW_ElevatedTram' || !Array.isArray(node.widgets) || node.widgets.length === 0) {
    return false;
  }

  const byName: Record<string, LiteGraphWidget> = {};
  for (const w of node.widgets) {
    if (w && typeof w.name === 'string') {
      byName[w.name] = w;
    }
  }

  const rawLayout = byName.track_layout?.value;
  const rawLoopLen = byName.passing_loop_len?.value;
  const rawToX = byName.to_x?.value;
  const rawWithStation = byName.with_station?.value;
  const rawStationX = byName.station_x?.value;

  const isLegacyShifted =
    !VALID_TRAM_LAYOUTS.has(String(rawLayout)) ||
    typeof rawLoopLen !== 'number' ||
    !Number.isFinite(rawLoopLen) ||
    rawLoopLen < 140 ||
    rawLoopLen > 800 ||
    typeof rawToX !== 'number' ||
    typeof rawWithStation !== 'boolean' ||
    typeof rawStationX !== 'number' ||
    !Number.isFinite(rawStationX);

  if (!isLegacyShifted) return false;

  const looksLike11To13Shift =
    typeof rawLayout === 'number' &&
    typeof rawLoopLen === 'number' &&
    typeof rawStationX === 'string';

  const resolved = {
    enabled: typeof byName.enabled?.value === 'boolean' ? byName.enabled.value : true,
    anchor: VALID_TRAM_ANCHORS.has(String(byName.anchor?.value))
      ? String(byName.anchor.value)
      : 'stack_forecourt',
    mode: VALID_TRAM_MODES.has(String(byName.mode?.value))
      ? String(byName.mode.value)
      : 'elevated_viaduct',
    track_layout: 'passing_4track',
    passing_loop_len: 264.0,
    along_z: looksLike11To13Shift
      ? finiteNum(rawLayout, 112.0, -700, 700)
      : finiteNum(byName.along_z?.value, 112.0, -700, 700),
    from_x: looksLike11To13Shift
      ? finiteNum(rawLoopLen, -604.0, -1200, 1200)
      : finiteNum(byName.from_x?.value, -604.0, -1200, 1200),
    to_x: looksLike11To13Shift
      ? finiteNum(byName.along_z?.value, 604.0, -1200, 1200)
      : finiteNum(rawToX, 604.0, -1200, 1200),
    deck_height: looksLike11To13Shift
      ? finiteNum(byName.from_x?.value, 8.2, 0, 22)
      : finiteNum(byName.deck_height?.value, 8.2, 0, 22),
    with_station: looksLike11To13Shift
      ? typeof rawToX === 'boolean'
        ? rawToX
        : true
      : typeof rawWithStation === 'boolean'
        ? rawWithStation
        : true,
    station_x: looksLike11To13Shift
      ? finiteNum(byName.deck_height?.value, 0.0, -550, 550)
      : finiteNum(rawStationX, 0.0, -550, 550),
    train_count: 3,
    car_scheme:
      looksLike11To13Shift && VALID_TRAM_SCHEMES.has(String(rawStationX))
        ? String(rawStationX)
        : VALID_TRAM_SCHEMES.has(String(byName.car_scheme?.value))
          ? String(byName.car_scheme.value)
          : 'retro_cream_green',
  };

  if (resolved.to_x <= resolved.from_x + 20) {
    resolved.from_x = -604.0;
    resolved.to_x = 604.0;
  }

  for (const [key, val] of Object.entries(resolved)) {
    const w = byName[key];
    if (w) {
      w.value = val;
      try {
        w.callback?.(val);
      } catch {
        // Ignore callback side-effects during initial graph hydration
      }
    }
  }

  node.widgets_values = node.widgets.map((w) => w.value);
  if (Array.isArray(node.size) && (node.size[1] ?? 0) < 398) {
    node.size[1] = 398;
  }
  console.info('[BlenderWorks.TownViewport] Auto-migrated BW_ElevatedTram widgets to 4-track schema:', resolved);
  return true;
}

function healAllGraphNodes(): void {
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

function injectExtensionStyles(): void {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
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

function getGraph(): LiteGraphCanvasGraph | null {
  return (app?.graph as LiteGraphCanvasGraph | undefined) ?? null;
}

let layoutFeedbackTimer: number | null = null;

function triggerAutoLayout(layoutBtn?: HTMLButtonElement | null): void {
  const g = getGraph() as unknown as LGGraph | null;
  const c = (app as { canvas?: LGCanvas })?.canvas ?? null;
  const res = runComfyAutoLayout(g, c);
  const btn = layoutBtn ?? (document.getElementById('bw-autolayout-pill') as HTMLButtonElement | null);
  if (btn && res.movedCount > 0) {
    const scopeText =
      res.scope === 'group' ? '分组' : res.scope === 'selection' ? '选中' : '全图';
    btn.textContent = `✓ 已整理${scopeText} (${res.movedCount})`;
    btn.classList.add('is-done');
    if (layoutFeedbackTimer !== null) window.clearTimeout(layoutFeedbackTimer);
    layoutFeedbackTimer = window.setTimeout(() => {
      btn.textContent = '✨ 自动布局';
      btn.classList.remove('is-done');
    }, 1600);
  }
}

function patchCanvasContextMenuForAutoLayout(): void {
  const canvas = (
    app as {
      canvas?: {
        getCanvasMenuOptions?: (() => unknown[]) & { __bwLayoutPatched?: boolean };
      };
    }
  )?.canvas;
  const orig = canvas?.getCanvasMenuOptions;
  if (!canvas || !orig || orig.__bwLayoutPatched) return;

  const wrapped = function (this: unknown) {
    const items = orig.call(this);
    if (Array.isArray(items)) {
      items.push(null, {
        content: '✨ 自动布局 (Auto Layout · Shift+L)',
        callback: () => triggerAutoLayout(),
      });
    }
    return items;
  };
  wrapped.__bwLayoutPatched = true;
  canvas.getCanvasMenuOptions = wrapped;
}

function bindAutoLayoutShortcut(): void {
  const win = window as unknown as { __bwLayoutKeyBound?: boolean; __bwAutoLayout?: () => void };
  win.__bwAutoLayout = () => triggerAutoLayout();
  if (win.__bwLayoutKeyBound) return;
  win.__bwLayoutKeyBound = true;

  window.addEventListener('keydown', (event: KeyboardEvent) => {
    if (!event.shiftKey || event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.key !== 'L' && event.key !== 'l') return;
    const target = event.target as HTMLElement | null;
    if (
      target &&
      (target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.tagName === 'SELECT' ||
        target.isContentEditable)
    ) {
      return;
    }
    event.preventDefault();
    triggerAutoLayout();
  });
}

function mountTownLauncherButton(): void {
  injectExtensionStyles();
  if (document.getElementById('bw-floating-bar')) return;

  const bar = document.createElement('div');
  bar.id = 'bw-floating-bar';
  bar.className = 'bw-floating-bar';

  const pill = document.createElement('button');
  pill.id = 'bw-quickload-pill';
  pill.type = 'button';
  pill.className = 'bw-quickload-pill';
  pill.textContent = '🏙️ 一键加载日式坡道小镇';
  pill.title = '加载 / 重置默认日式坡道小镇 PCG 节点图 (Suzuran Hillside Town)';

  const layoutBtn = document.createElement('button');
  layoutBtn.id = 'bw-autolayout-pill';
  layoutBtn.type = 'button';
  layoutBtn.className = 'bw-quickload-pill bw-layout-pill is-compact';
  layoutBtn.textContent = '✨ 自动布局';
  layoutBtn.title = '自动排列节点（未选排全图，选中节点/分组只排局部 · 快捷键 Shift+L，Cmd+Z 可撤销）';
  layoutBtn.addEventListener('click', () => triggerAutoLayout(layoutBtn));

  let isLoading = false;
  const syncVisibility = () => {
    if (isLoading) return;
    const g = getGraph();
    const list = g?._nodes ?? g?.nodes ?? [];
    const hasTownNode = list.some((n) => String(n.comfyClass || n.type || '').startsWith('BW_'));
    pill.classList.toggle('is-compact', hasTownNode);
    pill.textContent = hasTownNode ? '🔄 重置默认小镇图' : '🏙️ 一键加载日式坡道小镇';
  };

  pill.addEventListener('click', async () => {
    isLoading = true;
    pill.textContent = '⏳ 正在加载小镇节点图...';
    try {
      const workflowCopy = JSON.parse(JSON.stringify(suzuranWorkflow));
      await (
        app as {
          loadGraphData?: (
            data: unknown,
            clean?: boolean,
            restore?: boolean,
            name?: string,
          ) => Promise<void>;
        }
      ).loadGraphData?.(workflowCopy, true, true, 'suzuran_hill_town');
      healAllGraphNodes();
    } catch (err) {
      console.error('[BlenderWorks.TownViewport] Failed to load preset workflow:', err);
      pill.textContent = '⚠️ 加载失败，请查看控制台';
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

function patchNodeSelectionStroke(node: LiteGraphNode | null | undefined): void {
  const orig = node?.strokeStyles?.selected;
  if (!orig || orig.__bwPatched) return;
  const wrapped = function (this: LiteGraphNode, ...args: unknown[]) {
    const res = orig.apply(this, args);
    if (!res) return res;
    const outlineColor =
      (window as { LiteGraph?: { NODE_BOX_OUTLINE_COLOR?: string } }).LiteGraph?.NODE_BOX_OUTLINE_COLOR ||
      '#789800';
    return { ...res, color: outlineColor, lineWidth: 2.5 };
  };
  wrapped.__bwPatched = true;
  node.strokeStyles!.selected = wrapped;
}

const BW_SLOT_COLORS: Record<string, string> = {
  BW_TERRAIN: '#6fa876',
  BW_ROADS: '#5ea8a2',
  BW_COMMERCIAL: '#cf9c4c',
  BW_RESIDENTIAL: '#cf7b87',
  BW_PLOTS: '#8f78cc',
  BW_SPLINE: '#5bc0be',
  BW_PCG_STACK: '#e07a5f',
  BW_ATMOS_CAM: '#6d96c4',
  BW_TOWN_SPEC: '#789800',
};

function applyForge3DCanvasStyle(): void {
  const canvas = (
    app as {
      canvas?: {
        render_connections_border?: boolean;
        default_connection_color?: Record<string, string>;
        default_connection_color_byType?: Record<string, string>;
        setDirty?: (fg?: boolean, bg?: boolean) => void;
      };
    }
  )?.canvas;
  if (canvas) {
    canvas.render_connections_border = false;
    canvas.default_connection_color = {
      input_off: '#b6bfb9',
      input_on: '#789800',
      output_off: '#b6bfb9',
      output_on: '#789800',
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
  name: 'BlenderWorks.TownViewport',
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
  async beforeRegisterNodeDef(nodeType: LiteGraphNodeType, nodeData: { name?: string }) {
    if (nodeData?.name === 'BW_TownAssembler' || nodeData?.name === 'BW_TownViewport3D') {
      const origOnExecuted = nodeType.prototype.onExecuted;
      nodeType.prototype.onExecuted = function (output: Record<string, unknown>) {
        origOnExecuted?.apply(this, [output]);
        const list = output?.town_spec;
        if (Array.isArray(list) && list[0]) {
          broadcastTownSpec(list[0]);
        }
      };
    }
  },
  async nodeCreated(node: LiteGraphNode) {
    patchNodeSelectionStroke(node);
    migrateAndHealTramNode(node);
  },
  async loadedGraphNode(node: LiteGraphNode) {
    patchNodeSelectionStroke(node);
    migrateAndHealTramNode(node);
  },
});
