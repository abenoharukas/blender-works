#!/usr/bin/env node
/**
 * glTF-Transform + MeshoptSimplifier pipeline for generating lightweight,
 * low-poly `.optimized.glb` vehicle models under `model_viewer/assets/vehicles/`
 * alongside the high-detail CAD masters (`*_clean.glb`).
 *
 * Key optimizations:
 * 1. Dequantizes and welds colocated vertex streams (`dequantize()`, `weld()`).
 * 2. Strips redundant all-zero `TEXCOORD_0` accessors on untextured PBR parts
 *    (preserving `plateFace` UVs).
 * 3. Runs attribute-aware QEM decimation (`MeshoptSimplifier.simplifyWithAttributes`)
 *    with normal-crease weights so flat/gentle coachwork panels and moulded
 *    bezel ribbons collapse by ~93-94% (~8k-10k tris/car) without `lockBorder`
 *    ribbon bloat or crease-shading smudges.
 * 4. Deduplicates, prunes, quantizes, and compresses with `EXT_meshopt_compression`
 *    (`level: 'high'`).
 *
 * Usage (from repository root):
 *   npm run vehicles:optimize
 *   node shared/optimize_vehicles.mjs nbox r32
 */
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import { fileURLToPath, pathToFileURL } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(__dirname, '..');
const require = createRequire(path.join(REPO, 'package.json'));
const importPkg = (name) => import(pathToFileURL(require.resolve(name)).href);

const { Logger, NodeIO } = await importPkg('@gltf-transform/core');
const { EXTMeshoptCompression, KHRMeshQuantization, KHRMaterialsClearcoat } = await importPkg('@gltf-transform/extensions');
const {
  dequantize,
  weld,
  compactPrimitive,
  getPrimitiveVertexCount,
  VertexCountMethod,
  dedup,
  prune,
  meshopt,
} = await importPkg('@gltf-transform/functions');
const { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } = await importPkg('meshoptimizer');

await Promise.all([MeshoptDecoder.ready, MeshoptEncoder.ready, MeshoptSimplifier.ready]);

const io = new NodeIO()
  .registerExtensions([EXTMeshoptCompression, KHRMeshQuantization, KHRMaterialsClearcoat])
  .registerDependencies({
    'meshopt.decoder': MeshoptDecoder,
    'meshopt.encoder': MeshoptEncoder,
  });

export const VEHICLES = [
  { key: 'nbox', src: 'honda_nbox_clean.glb', out: 'honda_nbox.optimized.glb' },
  { key: 'r32', src: 'nissan_r32_gtr_clean.glb', out: 'nissan_r32_gtr.optimized.glb' },
  { key: 'fc3s', src: 'mazda_rx7_fc3s_clean.glb', out: 'mazda_rx7_fc3s.optimized.glb' },
  { key: 'century', src: 'toyota_century_clean.glb', out: 'toyota_century.optimized.glb' },
  { key: '993', src: 'porsche_993_clean.glb', out: 'porsche_993.optimized.glb', lossless: true },
];

// Per-part attribute-aware QEM simplification targets.
// Every primitive is decomposed into 3D connected components (snapped within 0.1 mm)
// before simplification so small detail features (`keepComponentUnder` tris: grille
// slats, pop-up headlamp shutlines, badges, wipers, door handles, wheel spokes)
// stay 100% intact instead of being pruned against the full-car bounding box, while
// large dense SDF shells, window panes, inward tubs, and 72-segment bezels decimate
// cleanly against each component's own local scale.
// Per-part sub-millimetre physical-tolerance QEM simplification rules.
// 1. Cylindrical/circular parametric parts (`wheelTire`, `wheelRim`, `wheelWhite`,
//    `headlamp`, `taillamp`, `amber`, `gold`, `plate*`) are already hand-authored
//    32-36 segment low-poly lathes (~4.8k-7.6k tris total across all 4 wheels + lamps)
//    and are kept 100% intact (`keep: true`) so circles NEVER degrade into polygons.
// 2. Dense 2 cm voxel/SDF surfaces (`body`, `lowerCladding`, `glass`, `trimBlack`,
//    `silver`, `clearLens`) are simplified by connected component using an absolute
//    physical geometric error tolerance `maxErrorM` in METRES (0.35-0.60 mm!).
//    At <= 0.5 mm chord sagitta, flat/straight regions collapse completely while
//    every curved wheel arch, rounded window corner, steering wheel, and lamp bezel
//    retains 30-55+ smooth circular segments.
const PART_RULES = {
  body:          { ratio: 0.090, maxErrorM: 0.00055, normalWeightM: 0.75000, borderTolM: 0.00038, keepComponentUnder: 72,  minComponentTris: 24, keepIfUnderTris: 16000 },
  lowerCladding: { ratio: 0.090, maxErrorM: 0.00045, normalWeightM: 0.90000, borderTolM: 0.00035, keepComponentUnder: 96,  minComponentTris: 32, keepIfUnderTris: 8000 },
  glass:         { ratio: 0.060, maxErrorM: 0.00075, normalWeightM: 0.01200, borderTolM: 0.00035, keepComponentUnder: 64,  minComponentTris: 24, keepIfUnderTris: 3200 },
  trimBlack:     { ratio: 0.085, maxErrorM: 0.00095, normalWeightM: 0.00600, borderTolM: 0.00045, keepComponentUnder: 96,  minComponentTris: 20, keepIfUnderTris: 7200 },
  silver:        { ratio: 0.120, maxErrorM: 0.00085, normalWeightM: 0.00600, borderTolM: 0.00040, keepComponentUnder: 96,  minComponentTris: 20, keepIfUnderTris: 12000 },
  clearLens:     { ratio: 0.250, maxErrorM: 0.00060, normalWeightM: 0.00600, borderTolM: 0.00030, keepComponentUnder: 100, minComponentTris: 28, keepIfUnderTris: 1800 },
  smokedLens:    { keep: true },
  undercarriage: { ratio: 0.320, maxErrorM: 0.00180, normalWeightM: 0.00400, borderTolM: 0.00140, keepComponentUnder: 96,  minComponentTris: 20, keepIfUnderTris: 1800 },
  wheelTire:     { keep: true },
  wheelRim:      { keep: true },
  wheelWhite:    { keep: true },
  headlamp:      { keep: true },
  taillamp:      { keep: true },
  amber:         { keep: true },
  gold:          { keep: true },
  mirrorGlass:   { keep: true },
  caliperRed:    { keep: true },
  plateBacking:  { keep: true },
  plateFace:     { keep: true },
  badgeDecal:    { keep: true },
};
const DEFAULT_RULE = { ratio: 0.30, maxErrorM: 0.00080, normalWeightM: 0.00800, borderTolM: 0.00035, keepComponentUnder: 100, minComponentTris: 28 };

function pointSegmentDistSq3D(p, a, b) {
  const abx = b[0] - a[0], aby = b[1] - a[1], abz = b[2] - a[2];
  const apx = p[0] - a[0], apy = p[1] - a[1], apz = p[2] - a[2];
  const abLenSq = abx * abx + aby * aby + abz * abz;
  let t = abLenSq > 1e-14 ? (apx * abx + apy * aby + apz * abz) / abLenSq : 0;
  if (t < 0) t = 0;
  else if (t > 1) t = 1;
  const dx = apx - abx * t, dy = apy - aby * t, dz = apz - abz * t;
  return dx * dx + dy * dy + dz * dz;
}

function rdpMarkChain(chain, coords, tolSq, keepSet) {
  const n = chain.length;
  if (n === 0) return;
  keepSet.add(chain[0]);
  keepSet.add(chain[n - 1]);
  if (n <= 2) return;

  const stack = [[0, n - 1]];
  while (stack.length > 0) {
    const [i0, i1] = stack.pop();
    if (i1 - i0 <= 1) continue;
    const a = coords[chain[i0]];
    const b = coords[chain[i1]];
    let maxD2 = -1;
    let split = -1;
    for (let i = i0 + 1; i < i1; i++) {
      const d2 = pointSegmentDistSq3D(coords[chain[i]], a, b);
      if (d2 > maxD2) {
        maxD2 = d2;
        split = i;
      }
    }
    if (maxD2 > tolSq && split !== -1) {
      keepSet.add(chain[split]);
      stack.push([i0, split], [split, i1]);
    }
  }
}

/**
 * Extracts all 3D topological boundary polylines/loops of a component and uses
 * 3D Ramer-Douglas-Peucker (`borderTolM` = 0.35 mm) to lock ONLY the minimal
 * curve-defining boundary keypoints. Straight 2 cm border runs collapse to 2
 * endpoints, while gentle arches, circular wheel arches, and rounded window
 * corners never bowstring or sawtooth (> 0.35 mm deviation is impossible).
 */
function buildCurvedBorderLock(localPos, localIdx, borderTolM) {
  const lvCnt = localPos.length / 3;
  if (!borderTolM || borderTolM <= 0) return null;

  // Use vertex indices directly (after glTF-Transform `weld()`, smooth shared
  // vertices share one index while sharp normal creases such as bezel inner lips
  // have distinct indices and form open attribute-seam loops). Running 3D RDP on
  // both topological borders and sharp crease loops prevents planar bezel ridges
  // from bowstringing across concave window openings while still collapsing
  // straight 2 cm runs down to 2 endpoints.
  const coords = new Array(lvCnt);
  for (let i = 0; i < lvCnt; i++) {
    coords[i] = [localPos[i * 3], localPos[i * 3 + 1], localPos[i * 3 + 2]];
  }

  const edgeCounts = new Map();
  const tCnt = localIdx.length / 3;
  for (let t = 0; t < tCnt; t++) {
    const p0 = localIdx[t * 3];
    const p1 = localIdx[t * 3 + 1];
    const p2 = localIdx[t * 3 + 2];
    const pairs = [[p0, p1], [p1, p2], [p2, p0]];
    for (let e = 0; e < 3; e++) {
      const a = pairs[e][0];
      const b = pairs[e][1];
      if (a === b) continue;
      const ek = a < b ? `${a}_${b}` : `${b}_${a}`;
      edgeCounts.set(ek, (edgeCounts.get(ek) || 0) + 1);
    }
  }

  const borderNbrs = new Map();
  const borderEdges = [];
  for (const [ek, cnt] of edgeCounts) {
    if (cnt !== 1) continue;
    const sep = ek.indexOf('_');
    const a = Number(ek.slice(0, sep));
    const b = Number(ek.slice(sep + 1));
    borderEdges.push([a, b]);
    let na = borderNbrs.get(a);
    if (!na) { na = []; borderNbrs.set(a, na); }
    na.push(b);
    let nb = borderNbrs.get(b);
    if (!nb) { nb = []; borderNbrs.set(b, nb); }
    nb.push(a);
  }

  if (borderEdges.length === 0) return null;

  const tolSq = borderTolM * borderTolM;
  const lockedPids = new Set();
  const visitedEdges = new Set();
  const eKey = (a, b) => (a < b ? `${a}_${b}` : `${b}_${a}`);

  const traceChain = (startNode, nextNode) => {
    const chain = [startNode, nextNode];
    visitedEdges.add(eKey(startNode, nextNode));
    let prev = startNode;
    let cur = nextNode;
    while (cur !== startNode) {
      const nbrs = borderNbrs.get(cur);
      if (!nbrs || nbrs.length !== 2) break;
      const nxt = nbrs[0] === prev ? nbrs[1] : nbrs[0];
      const ek = eKey(cur, nxt);
      if (visitedEdges.has(ek)) break;
      visitedEdges.add(ek);
      chain.push(nxt);
      prev = cur;
      cur = nxt;
    }
    return chain;
  };

  // 1. Open chains starting at endpoints / junctions (degree != 2)
  for (const [pid, nbrs] of borderNbrs) {
    if (nbrs.length !== 2) {
      lockedPids.add(pid);
      for (const nb of nbrs) {
        if (!visitedEdges.has(eKey(pid, nb))) {
          rdpMarkChain(traceChain(pid, nb), coords, tolSq, lockedPids);
        }
      }
    }
  }

  // 2. Pure closed loops (all vertices degree == 2): split into two halves at
  //    antipodal vertices so RDP preserves closed circular/rounded loops cleanly.
  for (const [a, b] of borderEdges) {
    if (visitedEdges.has(eKey(a, b))) continue;
    const loop = traceChain(a, b);
    if (loop.length <= 4) {
      for (const pid of loop) lockedPids.add(pid);
      continue;
    }
    const p0 = coords[loop[0]];
    let farIdx = 1;
    let farD2 = -1;
    for (let i = 1; i < loop.length - 1; i++) {
      const q = coords[loop[i]];
      const d2 = (q[0] - p0[0]) ** 2 + (q[1] - p0[1]) ** 2 + (q[2] - p0[2]) ** 2;
      if (d2 > farD2) {
        farD2 = d2;
        farIdx = i;
      }
    }
    rdpMarkChain(loop.slice(0, farIdx + 1), coords, tolSq, lockedPids);
    rdpMarkChain(loop.slice(farIdx), coords, tolSq, lockedPids);
  }

  if (lockedPids.size === 0) return null;
  const lockedPosKeys = new Set();
  for (const idx of lockedPids) {
    const c = coords[idx];
    lockedPosKeys.add(`${Math.round(c[0] * 20000)},${Math.round(c[1] * 20000)},${Math.round(c[2] * 20000)}`);
  }
  const lock = new Uint8Array(lvCnt);
  for (let i = 0; i < lvCnt; i++) {
    const c = coords[i];
    if (lockedPosKeys.has(`${Math.round(c[0] * 20000)},${Math.round(c[1] * 20000)},${Math.round(c[2] * 20000)}`)) {
      lock[i] = 1;
    }
  }
  return lock;
}

function simplifyByConnectedComponents(posArr, normArr, uvArr, colArr, colSize, idxArr, rule) {
  const vCnt = posArr.length / 3;
  const tCnt = idxArr.length / 3;

  // Group vertices sharing 3D position within 0.1 mm so split-normal creases
  // belong to the same connected component.
  const posMap = new Map();
  const vertPosId = new Int32Array(vCnt);
  let numPos = 0;
  for (let i = 0; i < vCnt; i++) {
    const key = `${Math.round(posArr[i * 3] * 10000)},${Math.round(posArr[i * 3 + 1] * 10000)},${Math.round(posArr[i * 3 + 2] * 10000)}`;
    let pid = posMap.get(key);
    if (pid === undefined) {
      pid = numPos++;
      posMap.set(key, pid);
    }
    vertPosId[i] = pid;
  }

  const parent = Int32Array.from({ length: numPos }, (_, i) => i);
  const find = (x) => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]];
      x = parent[x];
    }
    return x;
  };
  const unite = (a, b) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[ra] = rb;
  };

  for (let t = 0; t < tCnt; t++) {
    const p0 = vertPosId[idxArr[t * 3]];
    const p1 = vertPosId[idxArr[t * 3 + 1]];
    const p2 = vertPosId[idxArr[t * 3 + 2]];
    unite(p0, p1);
    unite(p1, p2);
  }

  const components = new Map();
  for (let t = 0; t < tCnt; t++) {
    const root = find(vertPosId[idxArr[t * 3]]);
    let list = components.get(root);
    if (!list) {
      list = [];
      components.set(root, list);
    }
    list.push(t);
  }

  const outIndices = [];
  const globalToLocal = new Int32Array(vCnt).fill(-1);

  for (const tris of components.values()) {
    if (tris.length <= rule.keepComponentUnder) {
      for (let i = 0; i < tris.length; i++) {
        const base = tris[i] * 3;
        outIndices.push(idxArr[base], idxArr[base + 1], idxArr[base + 2]);
      }
      continue;
    }

    // Extract compact local vertex + index buffers so MeshoptSimplifier scales
    // `rule.error` to this component's own bounding box rather than the whole car.
    const localToGlobal = [];
    const localIdx = new Uint32Array(tris.length * 3);
    for (let i = 0; i < tris.length; i++) {
      const base = tris[i] * 3;
      for (let k = 0; k < 3; k++) {
        const gv = idxArr[base + k];
        let lv = globalToLocal[gv];
        if (lv === -1) {
          lv = localToGlobal.length;
          globalToLocal[gv] = lv;
          localToGlobal.push(gv);
        }
        localIdx[i * 3 + k] = lv;
      }
    }

    const lvCnt = localToGlobal.length;
    const localPos = new Float32Array(lvCnt * 3);
    const attrStride = (normArr ? 3 : 0) + (uvArr ? 2 : 0) + (colArr ? 1 : 0);
    const localAttr = attrStride > 0 ? new Float32Array(lvCnt * attrStride) : null;
    for (let lv = 0; lv < lvCnt; lv++) {
      const gv = localToGlobal[lv];
      localPos[lv * 3] = posArr[gv * 3];
      localPos[lv * 3 + 1] = posArr[gv * 3 + 1];
      localPos[lv * 3 + 2] = posArr[gv * 3 + 2];
      if (localAttr) {
        let off = lv * attrStride;
        if (normArr) {
          localAttr[off++] = normArr[gv * 3];
          localAttr[off++] = normArr[gv * 3 + 1];
          localAttr[off++] = normArr[gv * 3 + 2];
        }
        if (uvArr) {
          localAttr[off++] = uvArr[gv * 2];
          localAttr[off++] = uvArr[gv * 2 + 1];
        }
        if (colArr) {
          localAttr[off++] = colArr[gv * colSize];
        }
      }
      globalToLocal[gv] = -1; // reset scratch map in O(lvCnt)
    }

    const compScale = Math.max(0.02, MeshoptSimplifier.getScale(localPos, 3));
    const localError = Math.min(0.05, rule.maxErrorM / compScale);
    const vertexLock = buildCurvedBorderLock(localPos, localIdx, rule.borderTolM);
    const targetTris = Math.max(rule.minComponentTris, Math.floor(tris.length * rule.ratio));
    const targetCount = targetTris * 3;
    let simpLocalIdx;
    if (localAttr) {
      const weights = [];
      if (normArr) {
        const wN = rule.normalWeightM / compScale;
        weights.push(wN, wN, wN);
      }
      if (uvArr) {
        const wUV = 0.015 / compScale;
        weights.push(wUV, wUV);
      }
      if (colArr) {
        const wAO = 0.003 / compScale;
        weights.push(wAO);
      }
      [simpLocalIdx] = MeshoptSimplifier.simplifyWithAttributes(
        localIdx,
        localPos,
        3,
        localAttr,
        attrStride,
        weights,
        vertexLock,
        targetCount,
        localError,
        [],
      );
    } else {
      [simpLocalIdx] = MeshoptSimplifier.simplify(
        localIdx,
        localPos,
        3,
        targetCount,
        localError,
        [],
      );
    }

    for (let i = 0; i < simpLocalIdx.length; i++) {
      outIndices.push(localToGlobal[simpLocalIdx[i]]);
    }
  }

  return new Uint32Array(outIndices);
}

function materialUsesTextures(mat) {
  if (!mat) return false;
  return Boolean(
    mat.getBaseColorTexture() ||
    mat.getNormalTexture() ||
    mat.getMetallicRoughnessTexture() ||
    mat.getEmissiveTexture() ||
    mat.getOcclusionTexture(),
  );
}

function stripUnusedZeroTexcoord(prim, partName) {
  if (partName === 'plateFace') return;
  const uv = prim.getAttribute('TEXCOORD_0');
  if (!uv || materialUsesTextures(prim.getMaterial())) return;
  const arr = uv.getArray();
  for (let i = 0; i < arr.length; i++) {
    if (arr[i] !== 0) return;
  }
  prim.setAttribute('TEXCOORD_0', null);
  if (uv.listParents().length === 1) uv.dispose();
}

const args = process.argv.slice(2);
const requested = new Set(args);
const selected = requested.size > 0
  ? VEHICLES.filter((v) => requested.has(v.key) || requested.has(v.src) || requested.has(v.out))
  : VEHICLES;

if (selected.length === 0) {
  console.error(
    `Unknown vehicle filter: ${args.join(', ')}. Choose from: ${VEHICLES.map((v) => v.key).join(', ')}`,
  );
  process.exit(1);
}

const vehiclesDir = path.join(REPO, 'model_viewer', 'assets', 'vehicles');

for (const { src, out, lossless } of selected) {
  const inPath = path.join(vehiclesDir, src);
  const outPath = path.join(vehiclesDir, out);

  const doc = await io.read(inPath);
  doc.setLogger(new Logger(Logger.Verbosity.WARN));
  await doc.transform(dequantize(), weld());

  let trisBefore = 0;
  let trisAfter = 0;
  let vertsBefore = 0;
  let vertsAfter = 0;

  for (const mesh of doc.getRoot().listMeshes()) {
    const partName = mesh.getName();

    for (const prim of mesh.listPrimitives()) {
      const mat = prim.getMaterial();
      const matName = mat ? mat.getName() : '';
      const rule = lossless ? { keep: true } : (PART_RULES[partName] ?? PART_RULES[matName] ?? DEFAULT_RULE);
      stripUnusedZeroTexcoord(prim, partName);

      const srcRenderVerts = getPrimitiveVertexCount(prim, VertexCountMethod.RENDER);
      const srcUploadVerts = getPrimitiveVertexCount(prim, VertexCountMethod.UPLOAD);
      const srcTris = Math.floor(srcRenderVerts / 3);
      trisBefore += srcTris;
      vertsBefore += srcUploadVerts;

      const skipStructuredLowPoly = Boolean(rule.keepIfUnderTris && srcTris <= rule.keepIfUnderTris);
      if (!rule.keep && !skipStructuredLowPoly && srcTris > rule.keepComponentUnder) {
        compactPrimitive(prim);
        const posAcc = prim.getAttribute('POSITION');
        const normAcc = prim.getAttribute('NORMAL');
        const uvAcc = materialUsesTextures(mat) ? prim.getAttribute('TEXCOORD_0') : null;
        const colAcc = prim.getAttribute('COLOR_0');
        const idxAcc = prim.getIndices();

        const posArr = posAcc.getArray() instanceof Float32Array
          ? posAcc.getArray()
          : new Float32Array(posAcc.getArray());
        const normArr = normAcc
          ? (normAcc.getArray() instanceof Float32Array
            ? normAcc.getArray()
            : new Float32Array(normAcc.getArray()))
          : null;
        const uvArr = uvAcc
          ? (uvAcc.getArray() instanceof Float32Array
            ? uvAcc.getArray()
            : new Float32Array(uvAcc.getArray()))
          : null;
        const colArr = colAcc
          ? (colAcc.getArray() instanceof Float32Array
            ? colAcc.getArray()
            : new Float32Array(colAcc.getArray()))
          : null;
        const colSize = colAcc ? colAcc.getElementSize() : 0;
        const idxArr = idxAcc.getArray() instanceof Uint32Array
          ? idxAcc.getArray()
          : new Uint32Array(idxAcc.getArray());

        const dstIdx = simplifyByConnectedComponents(posArr, normArr, uvArr, colArr, colSize, idxArr, rule);
        idxAcc.setArray(dstIdx);
        compactPrimitive(prim);
        if (getPrimitiveVertexCount(prim, VertexCountMethod.UPLOAD) <= 65534) {
          prim.getIndices().setArray(new Uint16Array(prim.getIndices().getArray()));
        }
      }

      trisAfter += Math.floor(getPrimitiveVertexCount(prim, VertexCountMethod.RENDER) / 3);
      vertsAfter += getPrimitiveVertexCount(prim, VertexCountMethod.UPLOAD);
    }
  }

  await doc.transform(
    dedup(),
    prune(),
    meshopt({ encoder: MeshoptEncoder, level: 'high' }),
  );

  const outBytes = await io.writeBinary(doc);
  fs.writeFileSync(outPath, outBytes);

  const inKB = (fs.statSync(inPath).size / 1024).toFixed(1);
  const outKB = (outBytes.byteLength / 1024).toFixed(1);
  const triPct = ((1 - trisAfter / Math.max(1, trisBefore)) * 100).toFixed(1);
  const vertPct = ((1 - vertsAfter / Math.max(1, vertsBefore)) * 100).toFixed(1);
  console.log(
    `✓ ${src} -> ${out}: ${trisBefore.toLocaleString()} -> ${trisAfter.toLocaleString()} tris (-${triPct}%), ` +
      `${vertsBefore.toLocaleString()} -> ${vertsAfter.toLocaleString()} verts (-${vertPct}%), ${inKB} KB -> ${outKB} KB`,
  );
}
