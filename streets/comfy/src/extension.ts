/**
 * ComfyUI Frontend Extension for `blender-works` Town Studio.
 *
 * ComfyUI is strictly for authoring & generating town specs / GLB / offline renders.
 * Zero 3D preview, zero iframes, and zero DOM widgets are mounted inside ComfyUI;
 * previewing is done separately in your own browser tab (`/bw-town/web/index.html`).
 */

// @ts-expect-error Resolved at runtime by ComfyUI's web frontend (`/scripts/app.js`)
import { app } from '../../scripts/app.js';
import suzuranWorkflow from '../workflows/suzuran_hill_town.json';

interface LiteGraphNode {
  id: number;
  type?: string;
  comfyClass?: string;
}

interface LiteGraphCanvasGraph {
  _nodes?: LiteGraphNode[];
  nodes?: LiteGraphNode[];
}

const STYLE_ID = 'bw-town-comfy-styles';

function injectExtensionStyles(): void {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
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

function getGraph(): LiteGraphCanvasGraph | null {
  return (app?.graph as LiteGraphCanvasGraph | undefined) ?? null;
}

function mountTownLauncherButton(): void {
  injectExtensionStyles();
  if (document.getElementById('bw-quickload-pill')) return;

  const pill = document.createElement('button');
  pill.id = 'bw-quickload-pill';
  pill.type = 'button';
  pill.className = 'bw-quickload-pill';
  pill.textContent = '🏙️ 一键加载日式坡道小镇';
  pill.title = 'Load the Suzuran Hillside Town procedural generation workflow';

  pill.addEventListener('click', async () => {
    const orig = pill.textContent;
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
    } catch (err) {
      console.error('[BlenderWorks.TownViewport] Failed to load preset workflow:', err);
      pill.textContent = '⚠️ 加载失败，请查看控制台';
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
    const hasTownNode = list.some((n) => String(n.comfyClass || n.type || '').startsWith('BW_'));
    pill.classList.toggle('is-hidden', hasTownNode);
  };
  syncVisibility();
  window.setInterval(syncVisibility, 700);
}

app.registerExtension({
  name: 'BlenderWorks.TownViewport',
  async setup() {
    mountTownLauncherButton();
  },
});
