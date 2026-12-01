import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../..');
const WEB_ASSETS_DIR = path.join(REPO_ROOT, 'model_viewer/assets');
const OUT_CLOUDFLARE = path.join(REPO_ROOT, 'model_viewer/out/cloudflare');

const ASSET_SOURCES = {
  the_stack: [
    'works/the_stack/build_the_stack.py',
    'works/the_stack/export_the_stack.py',
    'works/the_stack/out/the_stack.blend',
  ],
  abeno_harukas: [
    'works/abeno_harukas/build_abeno_harukas.py',
    'works/the_stack/export_the_stack.py',
    'works/abeno_harukas/out/abeno_harukas.blend',
  ],
  centre_pompidou: [
    'works/centre_pompidou/build_pompidou.py',
    'works/the_stack/export_the_stack.py',
    'works/centre_pompidou/out/centre_pompidou.blend',
  ],
  highrise_house: [
    'works/highrise_house/build_house.py',
    'works/the_stack/export_the_stack.py',
    'works/highrise_house/out/highrise_house.blend',
  ],
  office_tower: [
    'works/office_tower/build_office.py',
    'works/the_stack/export_the_stack.py',
    'works/office_tower/out/office_tower.blend',
  ],
};

const rebuildLocks = new Set();

function ensureWebAssetFresh(modelKey) {
  const sources = ASSET_SOURCES[modelKey];
  if (!sources || rebuildLocks.has(modelKey)) return;
  const targetGlb = path.join(WEB_ASSETS_DIR, `${modelKey}.optimized.glb`);
  let needsBuild = !fs.existsSync(targetGlb);
  if (!needsBuild) {
    const targetMtime = fs.statSync(targetGlb).mtimeMs;
    for (const rel of sources) {
      const full = path.join(REPO_ROOT, rel);
      if (fs.existsSync(full) && fs.statSync(full).mtimeMs > targetMtime) {
        needsBuild = true;
        break;
      }
    }
  }
  if (!needsBuild) return;

  const venvPy = path.join(REPO_ROOT, '.venv/bin/python');
  const pythonBin = fs.existsSync(venvPy) ? venvPy : 'python3';
  const script = path.join(REPO_ROOT, 'works/shared/rebuild_web_assets.py');
  console.log(`\n[vite:glb] Rebuilding stale/missing ${modelKey}.optimized.glb ...`);
  rebuildLocks.add(modelKey);
  try {
    const res = spawnSync(pythonBin, [script, '--skip-verify', modelKey], {
      cwd: REPO_ROOT,
      stdio: 'inherit',
    });
    if (res.status !== 0) {
      console.error(`[vite:glb] Rebuild exited with status ${res.status}`);
    }
  } finally {
    rebuildLocks.delete(modelKey);
  }
}

function copyDirFiles(srcDir, dstDir, filterFn = () => true) {
  if (!fs.existsSync(srcDir)) return;
  fs.mkdirSync(dstDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    if (!filterFn(entry.name)) continue;
    const srcPath = path.join(srcDir, entry.name);
    const dstPath = path.join(dstDir, entry.name);
    if (entry.isDirectory()) {
      copyDirFiles(srcPath, dstPath, filterFn);
    } else if (entry.isFile()) {
      fs.copyFileSync(srcPath, dstPath);
    }
  }
}

function blenderWorksWebPlugin() {
  return {
    name: 'blender-works-web',
    transformIndexHtml(html) {
      // Strip browser CDN importmaps when served/built by Vite so Vite resolves
      // `three`, `three/webgpu`, `three/tsl`, and `three/addons/*` from local node_modules.
      return html.replace(/<script\s+type=["']importmap["']>[\s\S]*?<\/script>\s*/gi, '');
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (!req.url) return next();
        const [pathname, query] = req.url.split('?');
        const qs = query ? `?${query}` : '';

        if (pathname === '/' || pathname === '/index.html') {
          req.url = `/model_viewer/cloudflare-index.html${qs}`;
          return next();
        }

        if (pathname === '/model_viewer' || pathname === '/streets/web' || pathname === '/plateau/web') {
          res.statusCode = 302;
          res.setHeader('Location', `${pathname}/${qs}`);
          res.end();
          return;
        }

        const glbMatch = pathname.match(
          /^\/(?:model_viewer|streets\/web|plateau\/web)\/assets\/([a-z0-9_]+)\.optimized\.glb$/,
        );
        if (glbMatch) {
          ensureWebAssetFresh(glbMatch[1]);
        }
        return next();
      });
    },
    closeBundle() {
      // Stage root landing page, favicons, and runtime .optimized.glb assets for Cloudflare Workers.
      const landingSrc = path.join(REPO_ROOT, 'model_viewer/cloudflare-index.html');
      if (fs.existsSync(landingSrc)) {
        fs.mkdirSync(OUT_CLOUDFLARE, { recursive: true });
        fs.copyFileSync(landingSrc, path.join(OUT_CLOUDFLARE, 'index.html'));
      }
      const viewerFavicon = path.join(REPO_ROOT, 'model_viewer/favicon.svg');
      if (fs.existsSync(viewerFavicon)) {
        fs.copyFileSync(viewerFavicon, path.join(OUT_CLOUDFLARE, 'favicon.svg'));
        fs.mkdirSync(path.join(OUT_CLOUDFLARE, 'model_viewer'), { recursive: true });
        fs.copyFileSync(viewerFavicon, path.join(OUT_CLOUDFLARE, 'model_viewer/favicon.svg'));
      }
      const streetFavicon = path.join(REPO_ROOT, 'streets/web/favicon.svg');
      if (fs.existsSync(streetFavicon)) {
        fs.mkdirSync(path.join(OUT_CLOUDFLARE, 'streets/web'), { recursive: true });
        fs.copyFileSync(streetFavicon, path.join(OUT_CLOUDFLARE, 'streets/web/favicon.svg'));
      }
      copyDirFiles(
        WEB_ASSETS_DIR,
        path.join(OUT_CLOUDFLARE, 'model_viewer/assets'),
        (name) => name.endsWith('.glb'),
      );
      copyDirFiles(
        WEB_ASSETS_DIR,
        path.join(OUT_CLOUDFLARE, 'streets/web/assets'),
        (name) => name.endsWith('.glb'),
      );
    },
  };
}

export default defineConfig({
  root: REPO_ROOT,
  publicDir: false,
  appType: 'mpa',
  plugins: [blenderWorksWebPlugin()],
  server: {
    host: '127.0.0.1',
    port: 8123,
    strictPort: false,
  },
  optimizeDeps: {
    include: ['three'],
  },
  build: {
    target: 'es2022',
    outDir: OUT_CLOUDFLARE,
    emptyOutDir: true,
    assetsDir: '_chunks',
    rollupOptions: {
      input: {
        model_viewer: path.join(REPO_ROOT, 'model_viewer/index.html'),
        streets_web: path.join(REPO_ROOT, 'streets/web/index.html'),
      },
    },
  },
});
