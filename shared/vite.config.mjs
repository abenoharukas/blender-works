import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const WEB_ASSETS_DIR = path.join(REPO_ROOT, 'model_viewer/assets');
const OUT_CLOUDFLARE = path.join(REPO_ROOT, 'model_viewer/out/cloudflare');

const ASSET_SOURCES = {
  the_stack: [
    'shared/materials.py',
    'the_stack/build_the_stack.py',
    'the_stack/export_the_stack.py',
    'the_stack/out/the_stack.blend',
  ],
  abeno_harukas: [
    'shared/materials.py',
    'abeno_harukas/geometry.py',
    'abeno_harukas/build.py',
    'the_stack/export_the_stack.py',
    'abeno_harukas/out/abeno_harukas.blend',
  ],
  centre_pompidou: [
    'shared/materials.py',
    'centre_pompidou/build_pompidou.py',
    'the_stack/export_the_stack.py',
    'centre_pompidou/out/centre_pompidou.blend',
  ],
  highrise_house: [
    'shared/materials.py',
    'highrise_house/build_house.py',
    'the_stack/export_the_stack.py',
    'highrise_house/out/highrise_house.blend',
  ],
  office_tower: [
    'shared/materials.py',
    'office_tower/build_office.py',
    'the_stack/export_the_stack.py',
    'office_tower/out/office_tower.blend',
  ],
};

// ---------------------------------------------------------------------------
// Dev live reload + scene state restore (ported from works/shared/serve_web.py,
// which is retired). CSS edits hot-swap stylesheets; everything else reloads
// the page and restores camera / time / weather afterwards.
// ---------------------------------------------------------------------------

const LIVERELOAD_SNIPPET = `<script type="module" data-bw-livereload>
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
        anime: Boolean(app.animeStyle?.isEnabled?.()),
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
        const wBtn = document.querySelector('[data-weather="' + snap.weather + '"]');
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
      if (typeof snap.anime === 'boolean') {
        app.setAnimeMode?.(snap.anime);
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
</script>`;

const WEB_WATCH_DIRS = [
  path.join(REPO_ROOT, 'model_viewer'),
  path.join(REPO_ROOT, 'plateau', 'web'),
];
const WATCH_EXTS = new Set(['.html', '.css', '.js', '.mjs', '.ts', '.json', '.svg', '.glb']);
const IGNORE_DIRS = new Set(['out', '__pycache__', 'node_modules', '.git', '.wrangler']);

function isWatchedSource(file) {
  const rel = path.relative(REPO_ROOT, file);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return false;
  const parts = rel.split(path.sep);
  if (parts.some((part) => IGNORE_DIRS.has(part) || part.startsWith('.'))) return false;
  // Generated on demand: the page that asked for it is already fetching it, so
  // a rebuild must not bounce the tab (this replaces serve_web.py's mark_seen).
  if (rel.endsWith('.optimized.glb')) return false;
  const inWatchDir = WEB_WATCH_DIRS.some((dir) => {
    const inside = path.relative(dir, file);
    return inside && !inside.startsWith('..') && !path.isAbsolute(inside);
  });
  if (!inWatchDir) return false;
  return WATCH_EXTS.has(path.extname(rel).toLowerCase());
}

function liveReloadPlugin() {
  const clients = new Set();
  let pending = new Set();
  let timer = null;

  const broadcast = (kind, payload) => {
    for (const res of clients) {
      try {
        res.write(`event: ${kind}\ndata: ${payload}\n\n`);
      } catch {
        clients.delete(res);
      }
    }
  };

  const flush = () => {
    const files = [...pending];
    pending = new Set();
    timer = null;
    if (!files.length) return;
    const kind = files.every((file) => file.endsWith('.css')) ? 'css' : 'reload';
    const rels = files.map((file) => path.relative(REPO_ROOT, file));
    console.log(
      `[live-reload] ${kind}: ${rels.slice(0, 4).join(', ')}${rels.length > 4 ? ' ...' : ''}`,
    );
    broadcast(kind, JSON.stringify({ files: rels, ts: Date.now() }));
  };

  const queue = (file) => {
    if (!isWatchedSource(file)) return;
    pending.add(file);
    if (timer) clearTimeout(timer);
    timer = setTimeout(flush, 80);
  };

  return {
    name: 'blender-works-livereload',
    transformIndexHtml(html, ctx) {
      if (!ctx.server) return html; // never inject into production builds
      const idx = html.toLowerCase().lastIndexOf('</body>');
      return idx >= 0
        ? html.slice(0, idx) + LIVERELOAD_SNIPPET + html.slice(idx)
        : html + LIVERELOAD_SNIPPET;
    },
    configureServer(server) {
      server.middlewares.use('/__livereload', (req, res) => {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-store, no-cache, must-revalidate',
          Connection: 'keep-alive',
        });
        res.write(': connected\n\n');
        clients.add(res);
        const ping = setInterval(() => {
          try {
            res.write(': ping\n\n');
          } catch {
            /* socket already gone */
          }
        }, 15000);
        req.on('close', () => {
          clearInterval(ping);
          clients.delete(res);
        });
      });

      for (const event of ['change', 'add', 'unlink']) {
        server.watcher.on(event, queue);
      }

      server.httpServer?.once('listening', () => {
        const addr = server.httpServer.address();
        const port = typeof addr === 'object' && addr ? addr.port : 8123;
        console.log(`\n  model_viewer: http://localhost:${port}/model_viewer/`);
        console.log(`  plateau/web:  http://localhost:${port}/plateau/web/\n`);
      });
    },
  };
}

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
  const script = path.join(REPO_ROOT, 'shared/rebuild_web_assets.py');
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

function ensureVehicleAssetFresh(vehicleBase) {
  const lockKey = `vehicle:${vehicleBase}`;
  if (rebuildLocks.has(lockKey)) return;
  const vehiclesDir = path.join(WEB_ASSETS_DIR, 'vehicles');
  const cleanGlb = path.join(vehiclesDir, `${vehicleBase}_clean.glb`);
  const optGlb = path.join(vehiclesDir, `${vehicleBase}.optimized.glb`);
  const script = path.join(REPO_ROOT, 'shared/optimize_vehicles.mjs');
  if (!fs.existsSync(cleanGlb) || !fs.existsSync(script)) return;

  let needsBuild = !fs.existsSync(optGlb);
  if (!needsBuild) {
    const optMtime = fs.statSync(optGlb).mtimeMs;
    needsBuild =
      fs.statSync(cleanGlb).mtimeMs > optMtime ||
      fs.statSync(script).mtimeMs > optMtime;
  }
  if (!needsBuild) return;

  console.log(`\n[vite:glb] Optimizing stale/missing vehicles/${vehicleBase}.optimized.glb ...`);
  rebuildLocks.add(lockKey);
  try {
    const res = spawnSync(process.execPath, [script, `${vehicleBase}.optimized.glb`], {
      cwd: REPO_ROOT,
      stdio: 'inherit',
    });
    if (res.status !== 0) {
      console.error(`[vite:glb] Vehicle optimize exited with status ${res.status}`);
    }
  } finally {
    rebuildLocks.delete(lockKey);
  }
}

function copyDirFiles(srcDir, dstDir, filterFn = () => true) {
  if (!fs.existsSync(srcDir)) return;
  fs.mkdirSync(dstDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    const srcPath = path.join(srcDir, entry.name);
    const dstPath = path.join(dstDir, entry.name);
    if (entry.isDirectory()) {
      copyDirFiles(srcPath, dstPath, filterFn);
    } else if (entry.isFile() && filterFn(entry.name)) {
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

        if (pathname === '/model_viewer' || pathname === '/plateau/web') {
          res.statusCode = 302;
          res.setHeader('Location', `${pathname}/${qs}`);
          res.end();
          return;
        }

        if (pathname === '/__save_recording' && req.method === 'POST') {
          const chunks = [];
          req.on('data', (c) => chunks.push(c));
          req.on('end', () => {
            const outDir = path.join(REPO_ROOT, 'streets/out');
            fs.mkdirSync(outDir, { recursive: true });
            const outFile = path.join(outDir, 'stack_sunset_raw.webm');
            fs.writeFileSync(outFile, Buffer.concat(chunks));
            res.statusCode = 200;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ ok: true, bytes: fs.statSync(outFile).size }));
          });
          return;
        }

        if (pathname === '/__save_frame' && req.method === 'POST') {
          const params = new URLSearchParams(query || '');
          const idx = String(params.get('i') || '0').padStart(5, '0');
          const reset = params.get('reset') === '1';
          const framesDir = path.join(REPO_ROOT, 'streets/out/_frames');
          if (reset && fs.existsSync(framesDir)) {
            fs.rmSync(framesDir, { recursive: true, force: true });
          }
          fs.mkdirSync(framesDir, { recursive: true });
          const chunks = [];
          req.on('data', (c) => chunks.push(c));
          req.on('end', () => {
            const outFile = path.join(framesDir, `frame_${idx}.jpg`);
            fs.writeFileSync(outFile, Buffer.concat(chunks));
            res.statusCode = 200;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ ok: true, i: idx }));
          });
          return;
        }

        const glbMatch = pathname.match(
          /^\/(?:model_viewer|plateau\/web)\/assets\/([a-z0-9_]+)\.optimized\.glb$/,
        );
        if (glbMatch) {
          ensureWebAssetFresh(glbMatch[1]);
        }
        const vehMatch = pathname.match(
          /^\/(?:model_viewer|plateau\/web)\/assets\/vehicles\/([a-z0-9_]+)\.optimized\.glb$/,
        );
        if (vehMatch) {
          ensureVehicleAssetFresh(vehMatch[1]);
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
      copyDirFiles(
        WEB_ASSETS_DIR,
        path.join(OUT_CLOUDFLARE, 'model_viewer/assets'),
        (name) => name.endsWith('.glb'),
      );
    },
  };
}

export default defineConfig({
  root: REPO_ROOT,
  publicDir: false,
  appType: 'mpa',
  plugins: [blenderWorksWebPlugin(), liveReloadPlugin()],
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
      },
    },
  },
});
