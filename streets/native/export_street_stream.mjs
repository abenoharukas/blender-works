#!/usr/bin/env node
// Pure local Node.js procedural street stream generator for street-nsgo.
// Runs streets/web/street.js (`buildStreet` with `carMode: 'instanced'`) and
// writes a compact binary stream (NSTR v1) directly to stdout (or `--out <file>`)
// without GLTFExporter / PNG encoding overhead.

import fs from 'node:fs';
import { registerHooks } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createCanvas, Image, ImageData } from '@napi-rs/canvas';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const WEB_DIR_URL = new URL('../web/', import.meta.url).href;

// Parse CLI flags: `--spec <file.json>`, `--out <file.nstr>`, `--max-tier <0|1|2>`, `--chunk-size <meters>`, `--hide-plots <1,2,...>`
const argv = process.argv.slice(2);
let specPath = null;
let outPath = null;
let maxTier = 2;
let chunkSize = 96;
const hidePlots = new Set();
for (let i = 0; i < argv.length; i++) {
  const arg = argv[i];
  if (arg === '--spec' && argv[i + 1]) {
    specPath = path.resolve(argv[++i]);
  } else if (arg === '--out' && argv[i + 1]) {
    outPath = path.resolve(argv[++i]);
  } else if (arg === '--max-tier' && argv[i + 1]) {
    maxTier = Math.max(0, Math.min(2, Number.parseInt(argv[++i], 10) || 0));
  } else if (arg.startsWith('--max-tier=')) {
    maxTier = Math.max(0, Math.min(2, Number.parseInt(arg.split('=')[1], 10) || 0));
  } else if (arg === '--chunk-size' && argv[i + 1]) {
    chunkSize = Math.max(0, Number.parseFloat(argv[++i]) || 0);
  } else if (arg.startsWith('--chunk-size=')) {
    chunkSize = Math.max(0, Number.parseFloat(arg.split('=')[1]) || 0);
  } else if (arg === '--hide-plots' && argv[i + 1]) {
    for (const part of argv[++i].split(',')) {
      const idx = Number.parseInt(part.trim(), 10);
      if (Number.isFinite(idx)) hidePlots.add(idx);
    }
  } else if (arg.startsWith('--hide-plots=')) {
    for (const part of arg.split('=')[1].split(',')) {
      const idx = Number.parseInt(part.trim(), 10);
      if (Number.isFinite(idx)) hidePlots.add(idx);
    }
  }
}

// Redirect console.log to stderr when writing binary stream to stdout.
const log = (...args) => console.error(...args);
if (!outPath) {
  console.log = (...args) => console.error(...args);
}

registerHooks({
  load(url, context, nextLoad) {
    if (url.startsWith(WEB_DIR_URL) && /\.js(\?.*)?$/.test(url)) {
      const cleanUrl = url.split('?')[0];
      const source = fs.readFileSync(fileURLToPath(cleanUrl), 'utf8');
      return { format: 'module', source, shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});

// Node shims for Three.js + @napi-rs/canvas
const CanvasProto = Object.getPrototypeOf(createCanvas(1, 1));
const CanvasCtor = CanvasProto.constructor;
if ('data' in CanvasProto) {
  delete CanvasProto.data;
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

const t0 = performance.now();
const THREE = await import('three');

// Enable GLTFLoader to fetch local file:// assets in Node.js so parked cars use the
// clean CAD vehicle GLBs (honda_nbox_clean, nissan_r32_gtr_clean, mazda_rx7_fc3s_clean, toyota_century_clean).
if (typeof globalThis.ProgressEvent === 'undefined') {
  globalThis.ProgressEvent = class ProgressEvent extends Event {
    constructor(type, init = {}) {
      super(type, init);
      this.lengthComputable = Boolean(init.lengthComputable);
      this.loaded = init.loaded ?? 0;
      this.total = init.total ?? 0;
    }
  };
}
const origFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const urlStr = typeof input === 'string' ? input : (input?.url ?? String(input));
  if (urlStr.startsWith('file://')) {
    const buf = fs.readFileSync(fileURLToPath(urlStr));
    return new Response(buf, { status: 200 });
  }
  return origFetch ? origFetch(input, init) : Promise.reject(new Error(`unsupported fetch: ${urlStr}`));
};

const { loadCleanVehicles } = await import('../web/japanese-buildings.js');
await loadCleanVehicles();
const { buildStreet } = await import('../web/street.js');

let customSpec = null;
if (specPath) {
  customSpec = JSON.parse(fs.readFileSync(specPath, 'utf8'));
}

const scene = new THREE.Scene();
const streetGroup = buildStreet(scene, {
  carMode: 'instanced',
  spec: customSpec,
  chunkSize,
  maxTier,
});
if (hidePlots.size > 0 && streetGroup?.userData?.plotFillers) {
  for (const plotIdx of hidePlots) {
    const filler = streetGroup.userData.plotFillers.get(plotIdx);
    if (filler) filler.visible = false;
  }
}

scene.updateMatrixWorld(true);

const EMISSIVE_JSON = path.join(__dirname, 'offline_emissive.json');
const emissiveTable = fs.existsSync(EMISSIVE_JSON)
  ? JSON.parse(fs.readFileSync(EMISSIVE_JSON, 'utf8'))
  : {};

// Collect unique textures, materials, meshes, and instances.
const texMap = new Map(); // THREE.Texture -> image index
const images = [];        // { width, height, rgba: Buffer }

function registerTexture(tex) {
  if (!tex || !tex.image) return -1;
  if (texMap.has(tex)) return texMap.get(tex);

  const img = tex.image;
  const width = img.width | 0;
  const height = img.height | 0;
  if (width <= 0 || height <= 0) return -1;

  let raw;
  if (img.data !== undefined) {
    // THREE.DataTexture
    raw = Buffer.from(img.data.buffer, img.data.byteOffset, img.data.byteLength);
  } else if (typeof img.getContext === 'function') {
    const ctx = img.getContext('2d');
    const imgData = ctx.getImageData(0, 0, width, height);
    raw = Buffer.from(imgData.data.buffer, imgData.data.byteOffset, imgData.data.byteLength);
  } else {
    return -1;
  }

  const expectedLen = width * height * 4;
  if (raw.length !== expectedLen) return -1;

  let rgba = raw;
  if (tex.flipY === true) {
    const flipped = Buffer.allocUnsafe(expectedLen);
    const rowBytes = width * 4;
    for (let y = 0; y < height; y++) {
      const srcOff = y * rowBytes;
      const dstOff = (height - 1 - y) * rowBytes;
      raw.copy(flipped, dstOff, srcOff, srcOff + rowBytes);
    }
    rgba = flipped;
  }

  const idx = images.length;
  images.push({ width, height, rgba });
  texMap.set(tex, idx);
  return idx;
}

const matMap = new Map(); // THREE.Material -> Map(tintKey -> mat index)
const materials = [];

function registerMaterial(mat, tintColor = null) {
  if (!mat) return -1;
  let tintKey = '';
  let mulR = 1.0;
  let mulG = 1.0;
  let mulB = 1.0;
  if (tintColor) {
    const qr = Math.max(0, Math.min(65535, Math.round(tintColor.r * 65535)));
    const qg = Math.max(0, Math.min(65535, Math.round(tintColor.g * 65535)));
    const qb = Math.max(0, Math.min(65535, Math.round(tintColor.b * 65535)));
    if (qr !== 65535 || qg !== 65535 || qb !== 65535) {
      tintKey = `${qr.toString(16).padStart(4, '0')}${qg.toString(16).padStart(4, '0')}${qb.toString(16).padStart(4, '0')}`;
      mulR = tintColor.r;
      mulG = tintColor.g;
      mulB = tintColor.b;
    }
  }
  let byTint = matMap.get(mat);
  if (byTint && byTint.has(tintKey)) {
    return byTint.get(tintKey);
  }
  if (!byTint) {
    byTint = new Map();
    matMap.set(mat, byTint);
  }

  const baseName = mat.name || '';
  const name = tintKey && baseName ? `${baseName}#${tintKey}` : baseName;
  const color = mat.color ?? new THREE.Color(1, 1, 1);
  const emissive = mat.emissive ?? new THREE.Color(0, 0, 0);

  let emissiveIntensity = mat.emissiveIntensity ?? 1.0;
  if (emissiveTable[baseName] !== undefined) {
    emissiveIntensity = emissiveTable[baseName];
  }

  let alphaMode = 0; // OPAQUE
  if (mat.alphaTest > 0) {
    alphaMode = 1; // MASK
  } else if (mat.transparent) {
    alphaMode = 2; // BLEND
  }

  const idx = materials.length;
  materials.push({
    name,
    baseColor: [color.r * mulR, color.g * mulG, color.b * mulB],
    alpha: mat.opacity ?? 1.0,
    metallic: mat.metalness ?? 0.0,
    roughness: mat.roughness ?? 1.0,
    emissive: [emissive.r, emissive.g, emissive.b],
    emissiveIntensity,
    normalScale: mat.normalScale ? mat.normalScale.x : 1.0,
    alphaCutoff: mat.alphaTest > 0 ? mat.alphaTest : 0.5,
    transmission: mat.transmission ?? 0.0,
    alphaMode,
    doubleSide: mat.side === THREE.DoubleSide ? 1 : 0,
    baseTexIdx: registerTexture(mat.map),
    emissiveTexIdx: registerTexture(mat.emissiveMap),
    normalTexIdx: registerTexture(mat.normalMap),
    mrTexIdx: registerTexture(mat.roughnessMap || mat.metalnessMap),
  });
  byTint.set(tintKey, idx);
  return idx;
}

// Key meshes by (geometry, materialSignature) so shared geometries with the same materials become 1 mesh prototype.
const meshMap = new Map();
const meshes = [];
const instances = [];

function getMeshID(geom, matOrArr, tintColor = null) {
  const mats = Array.isArray(matOrArr) ? matOrArr : [matOrArr];
  const matIDs = mats.map((m) => registerMaterial(m, tintColor));
  let geoEntry = meshMap.get(geom);
  const sig = matIDs.join(',');
  if (geoEntry && geoEntry.has(sig)) {
    return geoEntry.get(sig);
  }
  if (!geoEntry) {
    geoEntry = new Map();
    meshMap.set(geom, geoEntry);
  }

  const posAttr = geom.getAttribute('position');
  if (!posAttr || posAttr.count < 3) return -1;

  const nrmAttr = geom.getAttribute('normal');
  const uvAttr = geom.getAttribute('uv');
  const indexAttr = geom.getIndex();

  const groups = geom.groups && geom.groups.length > 0
    ? geom.groups
    : [{ start: 0, count: indexAttr ? indexAttr.count : posAttr.count, materialIndex: 0 }];

  const prims = [];
  for (const g of groups) {
    const matID = matIDs[g.materialIndex ?? 0] ?? matIDs[0] ?? -1;
    if (g.count < 3) continue;

    // Extract vertex slice or whole geometry if single group
    let positions, normals, uvs, indices;
    if (groups.length === 1) {
      positions = new Float32Array(posAttr.count * 3);
      for (let i = 0; i < posAttr.count; i++) {
        positions[i * 3] = posAttr.getX(i);
        positions[i * 3 + 1] = posAttr.getY(i);
        positions[i * 3 + 2] = posAttr.getZ(i);
      }
      if (nrmAttr) {
        normals = new Float32Array(posAttr.count * 3);
        for (let i = 0; i < posAttr.count; i++) {
          normals[i * 3] = nrmAttr.getX(i);
          normals[i * 3 + 1] = nrmAttr.getY(i);
          normals[i * 3 + 2] = nrmAttr.getZ(i);
        }
      }
      if (uvAttr) {
        uvs = new Float32Array(posAttr.count * 2);
        for (let i = 0; i < posAttr.count; i++) {
          uvs[i * 2] = uvAttr.getX(i);
          uvs[i * 2 + 1] = uvAttr.getY(i);
        }
      }
      if (indexAttr) {
        indices = new Uint32Array(indexAttr.count);
        for (let i = 0; i < indexAttr.count; i++) {
          indices[i] = indexAttr.getX(i);
        }
      }
    } else {
      // Multi-group geometry: remap indices for this group
      const vMap = new Map();
      const posList = [];
      const nrmList = nrmAttr ? [] : null;
      const uvList = uvAttr ? [] : null;
      const idxList = [];
      for (let k = 0; k < g.count; k++) {
        const srcIdx = indexAttr ? indexAttr.getX(g.start + k) : (g.start + k);
        let dstIdx = vMap.get(srcIdx);
        if (dstIdx === undefined) {
          dstIdx = posList.length / 3;
          vMap.set(srcIdx, dstIdx);
          posList.push(posAttr.getX(srcIdx), posAttr.getY(srcIdx), posAttr.getZ(srcIdx));
          if (nrmList) nrmList.push(nrmAttr.getX(srcIdx), nrmAttr.getY(srcIdx), nrmAttr.getZ(srcIdx));
          if (uvList) uvList.push(uvAttr.getX(srcIdx), uvAttr.getY(srcIdx));
        }
        idxList.push(dstIdx);
      }
      positions = new Float32Array(posList);
      normals = nrmList ? new Float32Array(nrmList) : null;
      uvs = uvList ? new Float32Array(uvList) : null;
      indices = new Uint32Array(idxList);
    }

    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    for (let i = 0; i < positions.length; i += 3) {
      const x = positions[i], y = positions[i + 1], z = positions[i + 2];
      if (x < minX) minX = x; if (y < minY) minY = y; if (z < minZ) minZ = z;
      if (x > maxX) maxX = x; if (y > maxY) maxY = y; if (z > maxZ) maxZ = z;
    }

    prims.push({
      matID,
      localMin: [minX, minY, minZ],
      localMax: [maxX, maxY, maxZ],
      numVerts: positions.length / 3,
      positions,
      normals,
      uvs,
      indices,
    });
  }

  if (prims.length === 0) return -1;
  const meshID = meshes.length;
  meshes.push(prims);
  geoEntry.set(sig, meshID);
  return meshID;
}

function parseTier(obj, inheritedTier) {
  if (obj.userData && obj.userData.lodTier !== undefined) {
    const t = obj.userData.lodTier | 0;
    return t >= 2 ? 2 : t === 1 ? 1 : 0;
  }
  const name = obj.name || '';
  if (name.endsWith('__t2') || name.includes('__t2_') || name.includes('__t2.')) return 2;
  if (name.endsWith('__t1') || name.includes('__t1_') || name.includes('__t1.')) return 1;
  if (name.endsWith('__t0') || name.includes('__t0_') || name.includes('__t0.')) return 0;
  return inheritedTier;
}

const _instMat = new THREE.Matrix4();
const _worldMat = new THREE.Matrix4();
const _instColor = new THREE.Color();

function walkScene(obj, inheritedTier) {
  if (!obj.visible) return;
  const tier = parseTier(obj, inheritedTier);

  if (obj.isInstancedMesh && obj.geometry) {
    if (obj.instanceColor) {
      for (let i = 0; i < obj.count; i++) {
        obj.getColorAt(i, _instColor);
        const meshID = getMeshID(obj.geometry, obj.material, _instColor);
        if (meshID >= 0) {
          obj.getMatrixAt(i, _instMat);
          _worldMat.multiplyMatrices(obj.matrixWorld, _instMat);
          instances.push({
            meshID,
            detailTier: tier,
            world: new Float32Array(_worldMat.elements),
          });
        }
      }
    } else {
      const meshID = getMeshID(obj.geometry, obj.material);
      if (meshID >= 0) {
        for (let i = 0; i < obj.count; i++) {
          obj.getMatrixAt(i, _instMat);
          _worldMat.multiplyMatrices(obj.matrixWorld, _instMat);
          instances.push({
            meshID,
            detailTier: tier,
            world: new Float32Array(_worldMat.elements),
          });
        }
      }
    }
  } else if (obj.isMesh && obj.geometry) {
    const meshID = getMeshID(obj.geometry, obj.material);
    if (meshID >= 0) {
      instances.push({
        meshID,
        detailTier: tier,
        world: new Float32Array(obj.matrixWorld.elements),
      });
    }
  }

  for (const child of obj.children) {
    walkScene(child, tier);
  }
}

walkScene(scene, 0);

// Serialize NSTR v1 binary stream
const writeTarget = outPath ? fs.createWriteStream(outPath) : process.stdout;
function writeChunk(buf) {
  return new Promise((resolve) => {
    if (!writeTarget.write(buf)) {
      writeTarget.once('drain', resolve);
    } else {
      resolve();
    }
  });
}

const header = Buffer.alloc(24);
header.write('NSTR', 0, 4, 'ascii');
header.writeUInt32LE(1, 4);
header.writeUInt32LE(images.length, 8);
header.writeUInt32LE(materials.length, 12);
header.writeUInt32LE(meshes.length, 16);
header.writeUInt32LE(instances.length, 20);
await writeChunk(header);

let totalBytes = header.length;

// 1. Images
for (const img of images) {
  const meta = Buffer.alloc(9);
  meta.writeUInt32LE(img.width, 0);
  meta.writeUInt32LE(img.height, 4);
  meta.writeUInt8(0, 8); // raw RGBA
  await writeChunk(meta);
  await writeChunk(img.rgba);
  totalBytes += meta.length + img.rgba.length;
}

// 2. Materials
for (const m of materials) {
  const nameBuf = Buffer.from(m.name, 'utf8');
  const buf = Buffer.alloc(2 + nameBuf.length + 70);
  let off = 0;
  buf.writeUInt16LE(nameBuf.length, off); off += 2;
  nameBuf.copy(buf, off); off += nameBuf.length;
  for (let i = 0; i < 3; i++) { buf.writeFloatLE(m.baseColor[i], off); off += 4; }
  buf.writeFloatLE(m.alpha, off); off += 4;
  buf.writeFloatLE(m.metallic, off); off += 4;
  buf.writeFloatLE(m.roughness, off); off += 4;
  for (let i = 0; i < 3; i++) { buf.writeFloatLE(m.emissive[i], off); off += 4; }
  buf.writeFloatLE(m.emissiveIntensity, off); off += 4;
  buf.writeFloatLE(m.normalScale, off); off += 4;
  buf.writeFloatLE(m.alphaCutoff, off); off += 4;
  buf.writeFloatLE(m.transmission, off); off += 4;
  buf.writeUInt8(m.alphaMode, off); off += 1;
  buf.writeUInt8(m.doubleSide, off); off += 1;
  buf.writeInt32LE(m.baseTexIdx, off); off += 4;
  buf.writeInt32LE(m.emissiveTexIdx, off); off += 4;
  buf.writeInt32LE(m.normalTexIdx, off); off += 4;
  buf.writeInt32LE(m.mrTexIdx, off); off += 4;
  await writeChunk(buf);
  totalBytes += buf.length;
}

// 3. Meshes
for (const prims of meshes) {
  const mHdr = Buffer.alloc(4);
  mHdr.writeUInt32LE(prims.length, 0);
  await writeChunk(mHdr);
  totalBytes += 4;

  for (const p of prims) {
    const pHdr = Buffer.alloc(4 + 24 + 10);
    let off = 0;
    pHdr.writeInt32LE(p.matID, off); off += 4;
    for (let i = 0; i < 3; i++) { pHdr.writeFloatLE(p.localMin[i], off); off += 4; }
    for (let i = 0; i < 3; i++) { pHdr.writeFloatLE(p.localMax[i], off); off += 4; }
    pHdr.writeUInt32LE(p.numVerts, off); off += 4;
    pHdr.writeUInt32LE(p.indices ? p.indices.length : 0, off); off += 4;
    pHdr.writeUInt8(p.normals ? 1 : 0, off); off += 1;
    pHdr.writeUInt8(p.uvs ? 1 : 0, off); off += 1;
    await writeChunk(pHdr);
    totalBytes += pHdr.length;

    const posBuf = Buffer.from(p.positions.buffer, p.positions.byteOffset, p.positions.byteLength);
    await writeChunk(posBuf);
    totalBytes += posBuf.length;

    if (p.normals) {
      const nrmBuf = Buffer.from(p.normals.buffer, p.normals.byteOffset, p.normals.byteLength);
      await writeChunk(nrmBuf);
      totalBytes += nrmBuf.length;
    }
    if (p.uvs) {
      const uvBuf = Buffer.from(p.uvs.buffer, p.uvs.byteOffset, p.uvs.byteLength);
      await writeChunk(uvBuf);
      totalBytes += uvBuf.length;
    }
    if (p.indices) {
      const idxBuf = Buffer.from(p.indices.buffer, p.indices.byteOffset, p.indices.byteLength);
      await writeChunk(idxBuf);
      totalBytes += idxBuf.length;
    }
  }
}

// 4. Instances
const instBatch = Buffer.alloc(instances.length * 69);
for (let i = 0; i < instances.length; i++) {
  const inst = instances[i];
  const base = i * 69;
  instBatch.writeUInt32LE(inst.meshID, base);
  instBatch.writeUInt8(inst.detailTier, base + 4);
  Buffer.from(inst.world.buffer, inst.world.byteOffset, 64).copy(instBatch, base + 5);
}
await writeChunk(instBatch);
totalBytes += instBatch.length;

if (outPath) {
  await new Promise((resolve) => writeTarget.end(resolve));
}

const elapsed = ((performance.now() - t0) / 1000).toFixed(2);
log(`[stream] generated ${images.length} images, ${materials.length} mats, ${meshes.length} meshes, ${instances.length} instances (${(totalBytes / (1024 * 1024)).toFixed(1)} MB) in ${elapsed}s`);
