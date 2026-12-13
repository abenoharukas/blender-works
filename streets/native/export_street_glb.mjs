#!/usr/bin/env node
// Pure local Node.js CLI exporter (no browser, no HTTP server):
// Builds the exact Three.js street scene from `streets/web/street.js` (optionally
// parameterized by `--spec <town_spec.json>` and `--out <output.glb>`),
// bakes `offline_emissive.json`, strips unused dummy UVs, writes
// `streets/native/out/playground_street_rt.glb`, and invalidates stale
// Cycles `.blend` caches so Blender immediately picks up the new terrain.

import fs from 'node:fs';
import * as nodeModule from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createCanvas, Canvas, Image, ImageData } from '@napi-rs/canvas';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const WEB_DIR_URL = new URL('../web/', import.meta.url).href;

// Parse optional CLI flags: `--spec <file.json>`, `--out <file.glb>`, `--max-tier <0|1|2>`, `--chunk-size <meters>`
const argv = process.argv.slice(2);
let specPath = null;
let outGlbOverride = null;
let maxTier = 2;
let chunkSize = 96;
for (let i = 0; i < argv.length; i++) {
  const arg = argv[i];
  if (arg === '--spec' && argv[i + 1]) {
    specPath = path.resolve(argv[++i]);
  } else if (arg === '--out' && argv[i + 1]) {
    outGlbOverride = path.resolve(argv[++i]);
  } else if (arg === '--max-tier' && argv[i + 1]) {
    maxTier = Math.max(0, Math.min(2, Number.parseInt(argv[++i], 10) || 0));
  } else if (arg.startsWith('--max-tier=')) {
    maxTier = Math.max(0, Math.min(2, Number.parseInt(arg.split('=')[1], 10) || 0));
  } else if (arg === '--chunk-size' && argv[i + 1]) {
    chunkSize = Math.max(0, Number.parseFloat(argv[++i]) || 0);
  } else if (arg.startsWith('--chunk-size=')) {
    chunkSize = Math.max(0, Number.parseFloat(arg.split('=')[1]) || 0);
  }
}

// Root package.json uses "type": "commonjs"; tell Node to parse streets/web/*.js as ESM (Bun handles ESM natively).
if (typeof nodeModule.registerHooks === 'function') {
  nodeModule.registerHooks({
    load(url, context, nextLoad) {
      if (url.startsWith(WEB_DIR_URL) && /\.js(\?.*)?$/.test(url)) {
        const cleanUrl = url.split('?')[0];
        const source = fs.readFileSync(fileURLToPath(cleanUrl), 'utf8');
        return { format: 'module', source, shortCircuit: true };
      }
      return nextLoad(url, context);
    },
  });
}

const OUT_DIR = path.join(__dirname, 'out');
const OUT_GLB = outGlbOverride ?? path.join(OUT_DIR, 'playground_street_rt.glb');
const EMISSIVE_JSON = path.join(__dirname, 'offline_emissive.json');
const THREERT_ASSETS = '/Users/raku/repos/others/threert-assets';

// ------------------------------------------------------------------ Node shims for Three.js + GLTFExporter
// @napi-rs/canvas returns `CanvasElement` instances whose prototype exposes
// `.data()`, which tricks Three.js GLTFExporter (`if (image.data !== undefined)`)
// into treating every Canvas as a THREE.DataTexture and writing blank PNGs!
const CanvasProto = Object.getPrototypeOf(createCanvas(1, 1));
const CanvasCtor = CanvasProto.constructor;
if ('data' in CanvasProto) {
  delete CanvasProto.data;
}

if (!CanvasProto.toBlob) {
  CanvasProto.toBlob = function toBlob(callback, type = 'image/png', quality) {
    const mime = type === 'image/jpeg' ? 'image/jpeg' : 'image/png';
    const buf = mime === 'image/jpeg'
      ? this.toBuffer('image/jpeg', typeof quality === 'number' ? Math.round(quality * 100) : 92)
      : this.toBuffer('image/png');
    queueMicrotask(() => callback(new Blob([buf], { type: mime })));
  };
}

globalThis.window = globalThis;
globalThis.self = globalThis;
globalThis.HTMLCanvasElement = CanvasCtor;
globalThis.HTMLImageElement = Image;
globalThis.Image = Image;
globalThis.ImageData = ImageData;

globalThis.document = {
  createElement(tag) {
    if (String(tag).toLowerCase() === 'canvas') {
      const c = createCanvas(1, 1);
      if (c.data !== undefined) {
        Object.defineProperty(c, 'data', { value: undefined, configurable: true, writable: true });
      }
      return c;
    }
    return {};
  },
  createElementNS(_ns, tag) {
    return this.createElement(tag);
  },
};

if (typeof globalThis.FileReader === 'undefined') {
  globalThis.FileReader = class FileReader {
    constructor() {
      this.result = null;
      this.onload = null;
      this.onloadend = null;
      this.onerror = null;
    }
    readAsArrayBuffer(blob) {
      blob.arrayBuffer().then((buf) => {
        this.result = buf;
        this.onload?.({ target: this });
        this.onloadend?.({ target: this });
      }).catch((err) => {
        this.onerror?.(err);
      });
    }
    readAsDataURL(blob) {
      blob.arrayBuffer().then((buf) => {
        const mime = blob.type || 'application/octet-stream';
        this.result = `data:${mime};base64,${Buffer.from(buf).toString('base64')}`;
        this.onload?.({ target: this });
        this.onloadend?.({ target: this });
      }).catch((err) => {
        this.onerror?.(err);
      });
    }
  };
}

// ------------------------------------------------------------------ build & export
const t0 = performance.now();
const THREE = await import('three');
const { GLTFExporter } = await import('three/addons/exporters/GLTFExporter.js');
const { buildStreet } = await import('../web/street.js');

let customSpec = null;
if (specPath) {
  customSpec = JSON.parse(fs.readFileSync(specPath, 'utf8'));
  console.log(`[export] loaded TownSpec from ${specPath} (${customSpec.name || 'custom'})`);
}

console.log(`[export] building street scene from streets/web/street.js (chunkSize=${chunkSize}m, maxTier=${maxTier}) ...`);
const scene = new THREE.Scene();
const street = buildStreet(scene, {
  carMode: 'gltfNodes',
  spec: customSpec,
  chunkSize,
  maxTier,
});

// Strip runtime-only JS references (`mats`, `chunks`, `boundingBox`, `tierGroups`) while keeping
// lightweight glTF `extras` (`{ lodTier, maxDist }`) on `__t0 / __t1 / __t2` tier nodes for external engines!
const chunkCount = street.userData?.chunks?.length ?? 0;
street.userData = {};
street.traverse((obj) => {
  if (obj === street || !obj.userData) return;
  if (obj.userData.lodTier !== undefined) {
    const clean = { lodTier: obj.userData.lodTier };
    if (obj.userData.maxDist !== undefined) clean.maxDist = obj.userData.maxDist;
    obj.userData = clean;
  } else {
    obj.userData = {};
  }
});

// Bake night emissive strengths for offline Cycles / ThreeRT renders.
const emissiveTable = JSON.parse(fs.readFileSync(EMISSIVE_JSON, 'utf8'));
let applied = 0;
const appliedMats = new Set();
scene.traverse((object) => {
  const materials = Array.isArray(object.material) ? object.material : [object.material];
  for (const material of materials) {
    if (!material || appliedMats.has(material) || emissiveTable[material.name] === undefined) continue;
    material.emissiveIntensity = emissiveTable[material.name];
    material.needsUpdate = true;
    appliedMats.add(material);
    applied += 1;
  }
});

// Strip dummy all-zero UVs on untextured solid-color meshes to keep GLB compact.
let strippedUvs = 0;
const seenGeos = new Set();
scene.traverse((object) => {
  if (!object.isMesh || !object.geometry?.attributes?.uv || seenGeos.has(object.geometry)) return;
  seenGeos.add(object.geometry);
  const mats = Array.isArray(object.material) ? object.material : [object.material];
  const keepUv = mats.some((m) => m && (
    Boolean(m.map || m.normalMap || m.roughnessMap || m.metalnessMap || m.emissiveMap || m.alphaMap)
    || (m.name && m.name.startsWith('window_'))
  ));
  if (!keepUv) {
    object.geometry.deleteAttribute('uv');
    strippedUvs += 1;
  }
});

console.log(`[export] built ${street.children.length} top nodes (${chunkCount} spatial chunks, maxTier=${maxTier}), ${applied} emissive overrides, stripped ${strippedUvs} dummy UVs (${((performance.now() - t0) / 1000).toFixed(1)}s)`);
console.log('[export] serializing binary GLB ...');

const glb = await new GLTFExporter().parseAsync(scene, { binary: true });
fs.mkdirSync(path.dirname(OUT_GLB), { recursive: true });
fs.writeFileSync(OUT_GLB, Buffer.from(glb));
const mb = (glb.byteLength / (1024 * 1024)).toFixed(1);
console.log(`[export] saved ${OUT_GLB} (${mb} MB) in ${((performance.now() - t0) / 1000).toFixed(1)}s`);

// Invalidate cached Cycles base .blend files so render_cycles.py re-imports the fresh GLB.
if (!outGlbOverride && fs.existsSync(OUT_DIR)) {
  for (const file of fs.readdirSync(OUT_DIR)) {
    if (/^cycles-street(-[a-z0-9_]+)?-base\.blend1?$/.test(file)) {
      const p = path.join(OUT_DIR, file);
      fs.unlinkSync(p);
      console.log(`[export] invalidated ${p}`);
    }
  }
}

// Optionally sync to shared ThreeRT assets folder if writing default street GLB and accessible.
if (!outGlbOverride) {
  try {
    if (fs.existsSync(THREERT_ASSETS) && fs.statSync(THREERT_ASSETS).isDirectory()) {
      const dst = path.join(THREERT_ASSETS, 'playground_street_rt.glb');
      fs.copyFileSync(OUT_GLB, dst);
      console.log(`[export] synced ${dst}`);
    }
  } catch {
    // Ignore when running inside a restricted sandbox without access to THREERT_ASSETS.
  }
}
