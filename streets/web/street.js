// Japanese hillside streetscape & town generator for Playground:
// Pairs a winding ~50 m hillside Shotengai promenade & neighborhood commercial hubs (坂道商店街・小商圈)
// descending gently toward The Stack on the flat lowland plain with terraced residential blocks of
// authentic Japanese detached houses (山手の一戸建て住宅街: ひな壇擁壁).
// All static geometry is merged per material (~65 draw calls total) for fast rendering.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import {
  PLOTS,
  HILL,
  getActiveTownSpec,
  setActiveTownSpec,
  promenadeCenterX,
  promenadeYaw,
  promenadeCurvature,
  secondaryAvenueX,
  secondaryAvenueYaw,
  ewAvenueZ,
  ewAvenueAngle,
  terrainHeightAt,
  terrainPitchZAt,
  insidePcgExclusionZone,
  nearPromenadeOverpass,
} from './models.js';
import {
  createWallCladdingPBR,
  createBlockWallPBR,
  createRoofPBR,
  createUnlitWindowTexture,
  createLitWindowTextureSet,
  createShopFasciaSignSet,
  createKonbiniFasciaSet,
  createKonbiniPylonSet,
  createPolePlaqueTexture,
  createPoleReflectorTexture,
  createStreetFlagTexture,
  createSleeveSignTextureSet,
  createArchSignTextureSet,
  createNorenPanelTexture,
  createAcUnitTexture,
  createDrainGrateTexture,
  createBarkPBR,
  createHedgePBR,
  createFoliageClusterTextureSet,
  createChochinTextureSet,
  createPromenadePaverPBR,
  createCoveGlowTextureSet,
  createDotonboriFasciaSet,
  createTowerSignTextureSet,
  createRooftopBillboardSet,
  createPodiumPosterSet,
  createOhshoLanternStackSet,
  createFestivalLanternSet,
  createKeiLicensePlateTexture,
  createRoadTomareTexture,
  createTrafficStopSignTexture,
  createParkingLotSignTexture,
  createPostboxFrontTexture,
  createBusStopDiscTexture,
  createBusTimetableTexture,
  createNoticeboardPosterTexture,
  createVendingDisplayTextureSet,
  createStandSignTextureSet,
  createSideDitchSlabPBR,
  createManholeCoverPBR,
  createStationClockTextureSet,
  createElectricMeterTexture,
} from './japanese-textures.js';
import {
  box,
  LotContext,
  buildRandomIkkodate,
  buildKonbini,
  buildMachiyaShop,
  buildShotengaiBuilding,
  buildKissatenCorner,
  buildNeighborhoodSuper,
  buildDotonboriFlagship,
  addDotonboriLanternGarland,
  addHillsideRetainingBase,
  addSleeveSign,
  addChochinRow,
  addGardenTree,
  addKeiCar,
  buildKeiCarInstances,
  addUtilityPole,
  addShotengaiLamp,
  addShotengaiArch,
  addDetailedVendingCluster,
  addJapanesePostbox,
  addJapaneseBusStop,
  addCommunityNoticeboard,
  addTrafficStopSign,
  addConvexCurveMirror,
  addPedestrianGuardrail,
  buildJapaneseMansion,
  buildMonthlyParkingLot,
  buildHilltopRadioTower,
  classifyPieceTier,
} from './japanese-buildings.js';
import { applyInteriorMapping } from './interior-mapping.js';
import { buildPcgLayers } from './pcg-layers.js';
import { createWalkSurfaceIndex, registerWorldSurface } from './walk-surfaces.js';

export const STREET = { road: 4.8, walk: 2.3, from: 136, to: 596 };

// ------------------------------------------------------------------ deterministic PRNG
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ------------------------------------------------------------------ spatial chunked geometry bucket
const _matrix = new THREE.Matrix4();
const _quaternion = new THREE.Quaternion();
const _euler = new THREE.Euler();
const _position = new THREE.Vector3();
const _scale = new THREE.Vector3(1, 1, 1);

export const DEFAULT_WEB_CHUNK_SIZE = 240;
export const TIER1_MAX_DIST = 220;
export const TIER2_MAX_DIST = 95;
let _activeBucketChunkSize = 0;
let _activeBucketMaxTier = 2;
let _activeGlobalTier0 = false;

function normalizeForMerge(geomList) {
  return geomList.map((geom) => {
    if (!geom.attributes.normal) geom.computeVertexNormals();
    if (!geom.attributes.uv) {
      const count = geom.attributes.position.count;
      geom.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(count * 2), 2));
    }
    if (!geom.index) {
      const count = geom.attributes.position.count;
      const idx = count > 65535 ? new Uint32Array(count) : new Uint16Array(count);
      for (let i = 0; i < count; i++) idx[i] = i;
      geom.setIndex(new THREE.BufferAttribute(idx, 1));
    }
    return geom;
  });
}

class Bucket {
  constructor(material) {
    this.material = material;
    this.chunkSize = _activeBucketChunkSize;
    this.maxTier = _activeBucketMaxTier;
    this.globalTier0 = _activeGlobalTier0;
    this.geometries = [];
    this.wideTiers = [[], [], []];
    this.chunks = new Map();
  }

  pushWorld(geometry, wx, wz, tier = null) {
    if (!geometry) return this;
    let resolvedTier = tier;
    let cx = wx;
    let cz = wz;
    let isWide = false;

    if (cx === undefined || cz === undefined || resolvedTier === null || resolvedTier === undefined) {
      const pos = geometry.attributes?.position;
      if (pos && pos.count > 0) {
        let minX = Infinity;
        let maxX = -Infinity;
        let minY = Infinity;
        let maxY = -Infinity;
        let minZ = Infinity;
        let maxZ = -Infinity;
        const step = pos.count > 96 ? Math.max(1, Math.floor(pos.count / 48)) : 1;
        for (let i = 0; i < pos.count; i += step) {
          const px = pos.getX(i);
          const py = pos.getY(i);
          const pz = pos.getZ(i);
          if (px < minX) minX = px;
          if (px > maxX) maxX = px;
          if (py < minY) minY = py;
          if (py > maxY) maxY = py;
          if (pz < minZ) minZ = pz;
          if (pz > maxZ) maxZ = pz;
        }
        const dx = maxX - minX;
        const dy = maxY - minY;
        const dz = maxZ - minZ;
        if (resolvedTier === null || resolvedTier === undefined) {
          resolvedTier = classifyPieceTier(this, Math.max(dx, dy, dz), Math.min(dx, dy, dz), null);
        }
        if (this.chunkSize > 0 && (dx > this.chunkSize * 1.25 || dz > this.chunkSize * 1.25)) {
          isWide = true;
        }
        if (cx === undefined || cz === undefined) {
          cx = (minX + maxX) * 0.5;
          cz = (minZ + maxZ) * 0.5;
        }
      } else {
        resolvedTier = resolvedTier ?? 0;
        cx = cx ?? 0;
        cz = cz ?? 0;
      }
    }

    const tIdx = Math.max(0, Math.min(2, resolvedTier | 0));
    if (tIdx > this.maxTier) {
      geometry.dispose();
      return this;
    }
    if (this.chunkSize <= 0) {
      this.geometries.push(geometry);
      return this;
    }
    if (isWide || (this.globalTier0 && tIdx === 0)) {
      this.wideTiers[tIdx].push(geometry);
      return this;
    }
    const key = `${Math.floor(cx / this.chunkSize)},${Math.floor(cz / this.chunkSize)}`;
    let tiers = this.chunks.get(key);
    if (!tiers) {
      tiers = [[], [], []];
      this.chunks.set(key, tiers);
    }
    tiers[tIdx].push(geometry);
    return this;
  }

  add(geometry, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, tier = null) {
    _euler.set(rx, ry, rz, 'YXZ');
    _quaternion.setFromEuler(_euler);
    _position.set(x, y, z);
    _matrix.compose(_position, _quaternion, _scale);
    geometry.applyMatrix4(_matrix);
    this.pushWorld(geometry, undefined, undefined, tier);
    return this;
  }

  _buildMeshFromList(geomList, targetParent, meshName, castShadow, receiveShadow, expandBox = null) {
    if (!geomList || !geomList.length) return null;
    const normalized = normalizeForMerge(geomList);
    geomList.length = 0;
    const merged = mergeGeometries(normalized, false);
    normalized.forEach((g) => g.dispose());
    if (!merged) return null;
    merged.computeBoundingBox();
    merged.computeBoundingSphere();
    if (expandBox && merged.boundingBox) {
      expandBox.union(merged.boundingBox);
    }
    const mesh = new THREE.Mesh(merged, this.material);
    mesh.name = meshName;
    mesh.castShadow = castShadow;
    mesh.receiveShadow = receiveShadow;
    mesh.frustumCulled = true;
    targetParent.add(mesh);
    return mesh;
  }

  build(parent, { name, castShadow = true, receiveShadow = true, getChunkTierGroup = null, getWideTierGroup = null } = {}) {
    const baseName = name ?? this.material.name;
    if (this.chunkSize <= 0 || typeof getChunkTierGroup !== 'function') {
      for (let t = 0; t <= 2; t++) {
        if (this.wideTiers[t].length) {
          this.geometries.push(...this.wideTiers[t]);
          this.wideTiers[t].length = 0;
        }
      }
      for (const tiers of this.chunks.values()) {
        for (let t = 0; t <= 2; t++) {
          if (tiers[t].length) this.geometries.push(...tiers[t]);
        }
      }
      this.chunks.clear();
      return this._buildMeshFromList(this.geometries, parent, baseName, castShadow, receiveShadow);
    }

    // Drain any direct `.geometries.push(...)` stragglers through spatial + tier chunker
    if (this.geometries.length) {
      const stragglers = this.geometries.splice(0, this.geometries.length);
      for (let i = 0; i < stragglers.length; i++) {
        this.pushWorld(stragglers[i]);
      }
    }

    let builtCount = 0;
    for (let t = 0; t <= 2; t++) {
      if (this.wideTiers[t].length) {
        const wideTarget = typeof getWideTierGroup === 'function' ? getWideTierGroup(t) : parent;
        const m = this._buildMeshFromList(
          this.wideTiers[t],
          wideTarget,
          `${baseName}_wide__t${t}`,
          castShadow && t <= 1,
          receiveShadow,
        );
        if (m) builtCount += 1;
      }
    }

    for (const [chunkKey, tiers] of this.chunks.entries()) {
      for (let t = 0; t <= 2; t++) {
        const list = tiers[t];
        if (!list.length) continue;
        const tGroup = getChunkTierGroup(chunkKey, t);
        const chunkBox = tGroup?.parent?.userData?.boundingBox ?? null;
        const m = this._buildMeshFromList(
          list,
          tGroup,
          `${baseName}_${chunkKey}__t${t}`,
          castShadow && t <= 1,
          receiveShadow,
          chunkBox,
        );
        if (m) builtCount += 1;
      }
    }
    this.chunks.clear();
    return builtCount > 0 ? true : null;
  }
}

/** Catenary overhead power/telecom cable between two 3D points (supports sloped spans). */
function wireGeometry(a, b, sag, radius = 0.024) {
  const SEGMENTS = 16;
  const SIDES = 4;
  const [ax, ay, az] = a;
  const [bx, by, bz] = b;
  const dx = bx - ax;
  const dz = bz - az;
  const flat = Math.hypot(dx, dz) || 1;
  const k = 4 * Math.atanh(Math.min((2 * sag) / flat, 0.9));
  const amp = sag / (Math.cosh(k / 2) - 1);
  const drop = (t) => amp * (Math.cosh(k * (t - 0.5)) - Math.cosh(k / 2));
  const sx = dz / flat;
  const sz = -dx / flat;
  const position = [];
  const normal = [];
  const uv = [];
  const index = [];
  for (let i = 0; i <= SEGMENTS; i++) {
    const t = i / SEGMENTS;
    const cx = ax + dx * t;
    const cy = ay + (by - ay) * t + drop(t);
    const cz = az + dz * t;
    for (let s = 0; s < SIDES; s++) {
      const angle = (s / SIDES) * Math.PI * 2;
      const nx = Math.cos(angle) * sx;
      const ny = Math.sin(angle);
      const nz = Math.cos(angle) * sz;
      position.push(cx + nx * radius, cy + ny * radius, cz + nz * radius);
      normal.push(nx, ny, nz);
      uv.push(t, s / SIDES);
    }
  }
  for (let i = 0; i < SEGMENTS; i++) {
    for (let s = 0; s < SIDES; s++) {
      const a0 = i * SIDES + s;
      const a1 = i * SIDES + ((s + 1) % SIDES);
      const b0 = a0 + SIDES;
      const b1 = a1 + SIDES;
      index.push(a0, a1, b0, a1, b1, b0);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geometry.setIndex(index);
  return geometry;
}

/**
 * Adaptive 3D terrain mesh covering the flat lowland Stack basin (z <= 136) and the sculpted
 * ~50 m hillside across the commercial & residential districts (z > 136) out to ±12,000 m.
 */
function buildHillsideTerrainGeometry() {
  const xs = [-12000, -4800, -2100, -1420, -1080, -820];
  for (let x = -680; x <= 680; x += 8) xs.push(x);
  xs.push(820, 1080, 1420, 2100, 4800, 12000);

  const zs = [-12000, -4800, -1800, -820, -360, 0, 124, 132];
  for (let z = 136; z <= 688; z += 6) zs.push(z);
  zs.push(730, 790, 890, 1040, 1320, 1750, 2300, 5200, 12000);

  const nx = xs.length;
  const nz = zs.length;
  const pos = new Float32Array(nx * nz * 3);
  const uv = new Float32Array(nx * nz * 2);

  let ptr = 0;
  let uvPtr = 0;
  for (let iz = 0; iz < nz; iz++) {
    const z = zs[iz];
    for (let ix = 0; ix < nx; ix++) {
      const x = xs[ix];
      const y = terrainHeightAt(x, z) - 0.12;
      pos[ptr++] = x;
      pos[ptr++] = y;
      pos[ptr++] = z;
      uv[uvPtr++] = x * 0.05;
      uv[uvPtr++] = z * 0.05;
    }
  }

  const indices = new Uint32Array((nx - 1) * (nz - 1) * 6);
  let ip = 0;
  for (let iz = 0; iz < nz - 1; iz++) {
    for (let ix = 0; ix < nx - 1; ix++) {
      const a = iz * nx + ix;
      const b = a + 1;
      const c = a + nx;
      const d = c + 1;
      indices[ip++] = a;
      indices[ip++] = c;
      indices[ip++] = b;
      indices[ip++] = b;
      indices[ip++] = c;
      indices[ip++] = d;
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geom.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geom.setIndex(new THREE.BufferAttribute(indices, 1));
  geom.computeVertexNormals();
  return geom;
}

/** Procedural simulated green lawn turf texture (mottled grass patches + fine blades). */
function createSimulatedGrassTexture(seed = 0x2a9f41, repeat = 1) {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = '#4e7738';
  g.fillRect(0, 0, 256, 256);
  const prng = mulberry32(seed);
  for (let i = 0; i < 90; i++) {
    const x = prng() * 256;
    const y = prng() * 256;
    const r = 10 + prng() * 28;
    g.fillStyle = prng() < 0.5 ? 'rgba(98, 146, 66, 0.24)' : 'rgba(54, 92, 38, 0.22)';
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.fill();
  }
  for (let i = 0; i < 2400; i++) {
    const x = prng() * 256;
    const y = prng() * 256;
    g.fillStyle = prng() < 0.45 ? 'rgba(122, 168, 78, 0.35)' : 'rgba(42, 74, 30, 0.32)';
    g.fillRect(x, y, 1.5, 3 + prng() * 3.5);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  if (repeat !== 1) tex.repeat.set(repeat, repeat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/**
 * Extrudes a watertight curved & sloped rectangular ribbon (carriageway, sidewalk, curb, stripe)
 * along `sampleCenter(t) -> { x, y, z, tx, tz }` with seamless arc-length UV tiling.
 */
function ribbonBoxGeometry(sampleCenter, t0, t1, stepLen, {
  offset = 0,
  width = 1.0,
  yBottom = -0.15,
  yTop = 0.10,
  tileW = 0,
  tileL = 0,
  followCrossTerrain = false,
}) {
  const span = Math.abs(t1 - t0);
  if (span < 0.25) return null;
  const steps = Math.max(2, Math.ceil(span / stepLen));
  const uL = offset - width * 0.5;
  const uR = offset + width * 0.5;
  const h = yTop - yBottom;

  const rings = [];
  let arc = 0;
  let prev = null;
  for (let i = 0; i <= steps; i++) {
    const t = t0 + ((t1 - t0) * i) / steps;
    const c = sampleCenter(t);
    if (prev) {
      arc += Math.hypot(c.x - prev.x, c.y - prev.y, c.z - prev.z);
    }
    prev = c;
    // Right-hand horizontal normal to tangent (tx, tz) in Y-up coords: (tz, -tx)
    //Wait: for +Z road (tx=0, tz=1), +X is East -> normal = (tz, -tx) = (1, 0)!
    //For +X road (tx=1, tz=0), +Z is South -> let's use normal = (tz, -tx) which is (0, -1), or consistent right-hand (tz, -tx).
    const nx = c.tz;
    const nz = -c.tx;
    const xL = c.x + nx * uL;
    const zL = c.z + nz * uL;
    const xR = c.x + nx * uR;
    const zR = c.z + nz * uR;
    const baseYL = followCrossTerrain ? terrainHeightAt(xL, zL) : c.y;
    const baseYR = followCrossTerrain ? terrainHeightAt(xR, zR) : c.y;
    rings.push({
      xL, zL, yLt: baseYL + yTop, yLb: baseYL + yBottom,
      xR, zR, yRt: baseYR + yTop, yRb: baseYR + yBottom,
      arc,
    });
  }

  const pos = [];
  const uv = [];
  const idx = [];
  const uScale = tileW > 0 ? width / tileW : 1;
  const vAt = (a) => (tileL > 0 ? a / tileL : a / Math.max(span, 1));
  const hScale = tileW > 0 ? h / tileW : 1;

  const pushQuad = (p0, p1, p2, p3, u0, v0, u1, v1) => {
    const base = pos.length / 3;
    pos.push(...p0, ...p1, ...p2, ...p3);
    uv.push(u0, v0, u1, v0, u1, v1, u0, v1);
    idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  };

  for (let i = 0; i < steps; i++) {
    const A = rings[i];
    const B = rings[i + 1];
    const v0 = vAt(A.arc);
    const v1 = vAt(B.arc);

    // Top face (upward normal: A.L -> A.R -> B.R -> B.L? Let's verify winding in right-handed Y-up!)
    // For +Z road: A=(z=0), B=(z=1), L=(x=-1), R=(x=+1).
    // Vector1 = A.R - A.L = (+2, 0, 0). Vector2 = B.R - A.L = (+2, 0, +1).
    // (+2,0,0) x (+2,0,+1) = (0, -2, 0) -> DOWNWARD!
    // Whereas A.L -> B.L -> B.R -> A.R:
    // Vector1 = B.L - A.L = (0, 0, +1). Vector2 = B.R - A.L = (+2, 0, +1).
    // (0,0,1) x (2,0,1) = (0, +2, 0) -> UPWARD (+Y)!!
    pushQuad(
      [A.xL, A.yLt, A.zL],
      [B.xL, B.yLt, B.zL],
      [B.xR, B.yRt, B.zR],
      [A.xR, A.yRt, A.zR],
      0, v0, uScale, v1,
    );

    // Left outer wall (-normal): A.Lb -> B.Lb -> B.Lt -> A.Lt
    // (0,0,1) x (0,1,1) = (-1, 0, 0) (-X outward)!
    pushQuad(
      [A.xL, A.yLb, A.zL],
      [B.xL, B.yLb, B.zL],
      [B.xL, B.yLt, B.zL],
      [A.xL, A.yLt, A.zL],
      0, v0, hScale, v1,
    );

    // Right outer wall (+normal): B.Rb -> A.Rb -> A.Rt -> B.Rt
    // (0,0,-1) x (0,1,-1) = (+1, 0, 0) (+X outward)!
    pushQuad(
      [B.xR, B.yRb, B.zR],
      [A.xR, A.yRb, A.zR],
      [A.xR, A.yRt, A.zR],
      [B.xR, B.yRt, B.zR],
      0, v1, hScale, v0,
    );
  }

  // Start & end end-caps
  const F = rings[0];
  pushQuad(
    [F.xR, F.yRb, F.zR],
    [F.xL, F.yLb, F.zL],
    [F.xL, F.yLt, F.zL],
    [F.xR, F.yRt, F.zR],
    0, 0, uScale, hScale,
  );
  const L = rings[steps];
  pushQuad(
    [L.xL, L.yLb, L.zL],
    [L.xR, L.yRb, L.zR],
    [L.xR, L.yRt, L.zR],
    [L.xL, L.yLt, L.zL],
    0, 0, uScale, hScale,
  );

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

// 95.2 m = 28 * 3.4 m, an exact multiple of promenade stone paver repeat so 96 m chunk joints stay seamless
function subdivideSpans(intervals, maxSpan = 95.2) {
  if (!maxSpan || maxSpan <= 0) return intervals;
  const out = [];
  for (const [a, b] of intervals) {
    const len = b - a;
    if (len <= maxSpan * 1.12) {
      out.push([a, b]);
    } else {
      const parts = Math.max(2, Math.ceil(len / maxSpan));
      const step = len / parts;
      for (let i = 0; i < parts; i++) {
        out.push([a + i * step, i === parts - 1 ? b : a + (i + 1) * step]);
      }
    }
  }
  return out;
}

function subtractSpans(t0, t1, cuts, maxSpan = 95.2) {
  let intervals = [[t0, t1]];
  for (const [c0, c1] of cuts) {
    const next = [];
    for (const [a, b] of intervals) {
      if (c1 <= a || c0 >= b) {
        next.push([a, b]);
      } else {
        if (c0 > a + 0.5) next.push([a, c0]);
        if (c1 < b - 0.5) next.push([c1, b]);
      }
    }
    intervals = next;
  }
  return subdivideSpans(intervals, maxSpan);
}

// ------------------------------------------------------------------ plot clearances
function insideAnyPlotPlaza(x, z, pad = 6) {
  if (Math.abs(x) < 150 + pad && z > -115 - pad && z < 135 + pad) return true;
  for (let i = 1; i < PLOTS.length; i++) {
    const p = PLOTS[i];
    const halfW = (i === 1 || i === 2) ? 130 : 120;
    const halfD = (i === 1 || i === 2) ? 83 : 77;
    if (Math.abs(x - p.x) < halfW + pad && Math.abs(z - p.z) < halfD + pad) return true;
  }
  if (insidePcgExclusionZone(x, z, pad)) return true;
  return false;
}

function createMaterialLibrary({ webMode = false } = {}) {
  const std = (name, props) => new Bucket(new THREE.MeshStandardMaterial({ name, ...props }));
  const stdPbr = (name, pbr, extra = {}) => std(name, {
    map: pbr.map,
    normalMap: pbr.normalMap,
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughnessMap: pbr.roughnessMap,
    roughness: 1.0,
    ...extra,
  });

  // 1. Pure Residential Claddings (512x512 PBR normalMap + roughnessMap, zero 2D painted fake windows!)
  const lightDefs = [
    { hex: 0xede8de, style: 'plaster' },
    { hex: 0xe3dcd0, style: 'siding' },
    { hex: 0xd5ccc0, style: 'siding' },
    { hex: 0xdfd4c3, style: 'plaster' },
  ];
  const houseLightWalls = lightDefs.map((d, i) =>
    stdPbr(`house_light_${i}`, createWallCladdingPBR({ baseHex: d.hex, style: d.style, seed: 11 + i * 37 })),
  );

  const houseSlitWalls = [0xf0ece4, 0xd8d2c7].map((hex, i) =>
    stdPbr(`house_slit_${i}`, createWallCladdingPBR({ baseHex: hex, style: 'plaster', seed: 211 + i * 53 })),
  );

  const darkDefs = [
    { hex: 0x363a40, style: 'siding' },
    { hex: 0x2c3848, style: 'siding' },
    { hex: 0x4b4843, style: 'siding' },
  ];
  const houseDarkWalls = darkDefs.map((d, i) =>
    stdPbr(`house_dark_${i}`, createWallCladdingPBR({ baseHex: d.hex, style: 'siding', seed: 401 + i * 71 }), { metalness: 0.08 }),
  );

  const houseTileWalls = [0xb59b84, 0x9c826e].map((hex, i) =>
    stdPbr(`house_tile_${i}`, createWallCladdingPBR({ baseHex: hex, style: 'tile', seed: 607 + i * 43 })),
  );
  const woodAccentWall = stdPbr(
    'wood_accent_wall',
    createWallCladdingPBR({ baseHex: 0x8f5e3b, style: 'wood_warm', seed: 733 }),
  );
  const washikiLower = stdPbr(
    'washiki_lower',
    createWallCladdingPBR({ baseHex: 0x563924, style: 'yakisugi', seed: 829 }),
  );
  const shikkuiWall = stdPbr(
    'shikkui_wall',
    createWallCladdingPBR({ baseHex: 0xf1ece1, style: 'plaster', seed: 941 }),
  );

  // 2. Commercial Upper-Storey Porcelain Tile Claddings
  const commPalette = [
    { baseHex: 0xe4ddd0, accentHex: 0xc5bcb0 },
    { baseHex: 0xc7b198, accentHex: 0x9b8269 },
    { baseHex: 0xab684f, accentHex: 0x854b36 },
    { baseHex: 0xbac2c7, accentHex: 0x87929a },
    { baseHex: 0x969088, accentHex: 0x6d6861 },
  ];
  const commUppers = commPalette.map((p, i) =>
    stdPbr(
      `comm_upper_${i}`,
      createWallCladdingPBR({ baseHex: p.baseHex, style: 'comm_tile', accentHex: p.accentHex, seed: 1009 + i * 97 }),
    ),
  );

  // 3. True 3D Recessed Window Panes (Single-quad 3D Parallax Interior Mapping)
  const windowUnlit = std('window_unlit', {
    map: createUnlitWindowTexture({ style: 'curtain' }),
    roughness: 0.06,
    metalness: 0.14,
  });
  applyInteriorMapping(windowUnlit.material, 'unlit_curtain');

  const windowUnlitBlinds = std('window_unlit_blinds', {
    map: createUnlitWindowTexture({ style: 'blinds' }),
    roughness: 0.06,
    metalness: 0.14,
  });
  applyInteriorMapping(windowUnlitBlinds.material, 'unlit_blinds');

  const makeLitWin = (name, variant) => {
    const set = createLitWindowTextureSet(variant);
    const b = std(name, {
      map: set.map,
      emissive: 0xffffff,
      emissiveMap: set.emissiveMap,
      emissiveIntensity: 0,
      roughness: 0.08,
      metalness: 0.08,
    });
    applyInteriorMapping(b.material, variant);
    return b;
  };
  const windowLitWarm = makeLitWin('window_lit_warm', 'living_warm');
  const windowLitAmber = makeLitWin('window_lit_amber', 'amber_shoji');
  const windowLitOffice = makeLitWin('window_lit_office', 'office_cool');
  const windowLitModern = makeLitWin('window_lit_modern', 'modern_led');

  // 4. Shared 3D Ground-Floor Shop Interior Palette + Clear Physical Storefront Glass
  const shopGlass = webMode
    ? std('shop_glass', {
        color: 0xd8e8f2,
        roughness: 0.05,
        metalness: 0.18,
        transparent: true,
        opacity: 0.28,
        depthWrite: false,
      })
    : new Bucket(new THREE.MeshPhysicalMaterial({
        name: 'shop_glass',
        color: 0xeaf2f7,
        roughness: 0.015,
        metalness: 0.0,
        transmission: 0.96,
        ior: 1.50,
      }));
  const shop3dPlasterWarm = std('shop3d_plaster_warm', { color: 0x9e8165, roughness: 0.84 });
  const shop3dPlasterCream = std('shop3d_plaster_cream', { color: 0xb7ac9c, roughness: 0.82 });
  const shop3dPlasterCool = std('shop3d_plaster_cool', { color: 0xc8ced4, roughness: 0.76 });
  const shop3dWoodDark = std('shop3d_wood_dark', { color: 0x473526, roughness: 0.52 });
  const shop3dWoodWarm = std('shop3d_wood_warm', { color: 0x7c593e, roughness: 0.56 });
  const shop3dFloorDark = std('shop3d_floor_dark', { color: 0x514437, roughness: 0.32 });
  const shop3dFloorLight = std('shop3d_floor_light', { color: 0xb4b2ac, roughness: 0.20 });
  const shop3dCeilWood = std('shop3d_ceil_wood', { color: 0x5e4934, roughness: 0.78 });
  const shop3dCeilWhite = std('shop3d_ceil_white', { color: 0xd1d4d7, roughness: 0.75 });
  const shop3dMetalDark = std('shop3d_metal_dark', { color: 0x333337, roughness: 0.30, metalness: 0.85 });
  const shop3dGoodsRed = std('shop3d_goods_red', { color: 0xc8554c, roughness: 0.48 });
  const shop3dGoodsBlue = std('shop3d_goods_blue', { color: 0x598ac8, roughness: 0.48 });
  const shop3dGoodsOchre = std('shop3d_goods_ochre', { color: 0xd4a955, roughness: 0.48 });
  const shop3dGoodsGreen = std('shop3d_goods_green', { color: 0x55a574, roughness: 0.48 });
  const shop3dMenuPlaque = std('shop3d_menu_plaque', { color: 0xeadab7, roughness: 0.82 });
  const shop3dLampWarm = std('shop3d_lamp_warm', {
    color: 0xfff3de, emissive: 0xffd792, emissiveIntensity: 0, roughness: 0.15,
  });
  const shop3dLampAmber = std('shop3d_lamp_amber', {
    color: 0xffe7bd, emissive: 0xffbf67, emissiveIntensity: 0, roughness: 0.25,
  });
  const shop3dLampCool = std('shop3d_lamp_cool', {
    color: 0xf7fdff, emissive: 0xedf8ff, emissiveIntensity: 0, roughness: 0.20,
  });
  const shop3dCoolerGlow = std('shop3d_cooler_glow', {
    color: 0xd7eeff, emissive: 0xbfe7ff, emissiveIntensity: 0, roughness: 0.25,
  });

  // Clamped 3D Shop Fascia Signboards
  let fasciaCounter = 0;
  const makeFascia = (cfg) => {
    const set = createShopFasciaSignSet(cfg);
    return std(`shop_fascia_${fasciaCounter++}`, {
      map: set.map,
      emissive: 0xffffff,
      emissiveMap: set.emissiveMap,
      emissiveIntensity: cfg.backlit === false ? 0 : 0.18,
      roughness: cfg.backlit === false ? 0.72 : 0.42,
    });
  };
  const fasciasIzakaya = [
    makeFascia({ bg: '#261b14', fg: '#f5ebd6', text: '居酒屋 八重', sub: '炭火焼・地酒・肴', border: '#5c4128', backlit: false }),
    makeFascia({ bg: '#8c251e', fg: '#fff6e4', text: '旬菜酒場 まる屋', sub: 'おでん・串焼き', border: '#2b221c' }),
    makeFascia({ bg: '#1e2c42', fg: '#f4efe2', text: '炭火焼鳥 とり源', sub: '備長炭使用', border: '#383028' }),
    makeFascia({ bg: '#34261c', fg: '#f7e6bf', text: '炉端焼 磯舟', sub: '直送鮮魚・日本酒', border: '#6b4f35', backlit: false }),
    makeFascia({ bg: '#5a1e1b', fg: '#fff5df', text: '鉄板お好み 鶴橋亭', sub: 'ねぎ焼・焼きそば', border: '#2c1f1a' }),
    makeFascia({ bg: '#1d3830', fg: '#f2ead8', text: 'おばんざい 小春', sub: '季節料理・銘酒', border: '#4d3b28' }),
    makeFascia({ bg: '#2b2638', fg: '#f5e8c8', text: '串揚げ・酒処 瓢箪', sub: '揚げたて創作串', border: '#5c4c38' }),
  ];
  const fasciasRamen = [
    makeFascia({ bg: '#a32820', fg: '#fff6e0', text: '中華そば 一番軒', sub: '自家製麺・支那そば', border: '#241e1a' }),
    makeFascia({ bg: '#302319', fg: '#f5ecd8', text: '手打蕎麦 薮久', sub: '石臼挽き二八蕎麦', border: '#5e442b', backlit: false }),
    makeFascia({ bg: '#d49a2a', fg: '#1c1814', text: '濃厚鶏白湯 麺屋湊', sub: '特製つけ麺・餃子', border: '#2b2219' }),
    makeFascia({ bg: '#1c2636', fg: '#f6efe0', text: '讃岐うどん 瀬戸内庵', sub: '揚げたて天ぷら', border: '#4f3f2c' }),
    makeFascia({ bg: '#7a221c', fg: '#fff8ec', text: '担々麺・点心 紅蘭', sub: '本格四川料理', border: '#2e211b' }),
    makeFascia({ bg: '#f2ece0', fg: '#241e1a', text: '更科蕎麦 満月庵', sub: '鴨南蛮・天ざる', border: '#59422c', backlit: false }),
  ];
  const fasciasKissaten = [
    makeFascia({ bg: '#1e362d', fg: '#e8d29c', text: '自家焙煎 珈琲琥珀', sub: 'COFFEE & TOAST', border: '#3b2c20' }),
    makeFascia({ bg: '#b85c28', fg: '#fffaf0', text: '焼きたて 麦の穂パン', sub: 'BAKERY & CAFE', border: '#3d281c' }),
    makeFascia({ bg: '#2c221e', fg: '#f2e4c6', text: '純喫茶 すずらん', sub: 'SINCE 1978', border: '#6e5536' }),
    makeFascia({ bg: '#243447', fg: '#f5ebd6', text: '洋菓子 パティスリー栞', sub: 'CAKE & TARTE', border: '#6b5842' }),
    makeFascia({ bg: '#4a3525', fg: '#fff6e5', text: '紅茶専門店 カムパネルラ', sub: 'TEA SALON & SCONE', border: '#7d6245' }),
    makeFascia({ bg: '#f3ede0', fg: '#2b4236', text: '甘味茶房 みどりや', sub: '抹茶パフェ・あんみつ', border: '#486152' }),
    makeFascia({ bg: '#6e2b26', fg: '#f7ead2', text: 'ジャズ喫茶 木馬館', sub: 'VINYL & ESPRESSO', border: '#33241e' }),
  ];
  const fasciasPharmacy = [
    makeFascia({ bg: '#186e50', fg: '#ffffff', text: '処方箋 あおば薬局', sub: 'くすり・日用品・調剤', border: '#cfd6d2' }),
    makeFascia({ bg: '#1c568c', fg: '#ffffff', text: 'くらしの店 毎日屋', sub: '青果・精肉・日配品', border: '#d4dadf' }),
    makeFascia({ bg: '#2e5e36', fg: '#fff8eb', text: '漢方・自然薬 仁生堂', sub: '健康相談・処方調剤', border: '#594a36' }),
    makeFascia({ bg: '#b84830', fg: '#ffffff', text: 'フラワーショップ 花音', sub: '生花・鉢物・ブーケ', border: '#ded8ce' }),
    makeFascia({ bg: '#1f446e', fg: '#f7f4ec', text: '白百合クリーニング', sub: 'しみ抜き・当日仕上', border: '#c8d2dc' }),
    makeFascia({ bg: '#4a3f35', fg: '#f7efe0', text: '鮮魚・惣菜 魚辰商店', sub: '朝獲れ地魚・刺身', border: '#75624e' }),
  ];
  const fasciasBookstore = [
    makeFascia({ bg: '#233042', fg: '#efe6d2', text: '古書・文具 松栄堂', sub: 'BOOKS & STATIONERY', border: '#4a3d2e' }),
    makeFascia({ bg: '#384534', fg: '#f5efe0', text: '本と雑貨 すずらん堂', sub: '新刊・文庫・万年筆', border: '#2b2824' }),
    makeFascia({ bg: '#4f2822', fg: '#f6ecda', text: '画材・額縁 彩雲堂', sub: 'ART SUPPLY & GALLERY', border: '#38251e' }),
    makeFascia({ bg: '#1e242b', fg: '#e8d39e', text: '時計・眼鏡 精工舎', sub: 'WATCH & OPTICAL', border: '#5c503e' }),
    makeFascia({ bg: '#2d4440', fg: '#f5efe2', text: 'レコード＆古本 風待舎', sub: 'USED RECORDS & BOOKS', border: '#4d4132' }),
    makeFascia({ bg: '#eae2d3', fg: '#24201c', text: '生活器・陶器 暮らしの器', sub: 'CERAMICS & CRAFT', border: '#5c4b3b', backlit: false }),
  ];
  const _fasciaPoolSeq = new WeakMap();
  const pickFascia = (pool) => {
    const cur = _fasciaPoolSeq.get(pool) ?? 0;
    _fasciaPoolSeq.set(pool, cur + 1);
    return pool[cur % pool.length];
  };
  const fasciasAll = [
    ...fasciasIzakaya,
    ...fasciasRamen,
    ...fasciasKissaten,
    ...fasciasPharmacy,
    ...fasciasBookstore,
  ];

  const makeKonbiniMat = (name, set, roughness = 0.38) => std(name, {
    map: set.map,
    emissive: 0xffffff,
    emissiveMap: set.emissiveMap,
    emissiveIntensity: 0.25,
    roughness,
  });
  const konbiniFasciaLawson = makeKonbiniMat('konbini_fascia_lawson', createKonbiniFasciaSet('lawson'));
  const konbiniFasciaFamima = makeKonbiniMat('konbini_fascia_famima', createKonbiniFasciaSet('famima'));
  const konbiniPylonLawson = makeKonbiniMat('konbini_pylon_lawson', createKonbiniPylonSet('lawson'));
  const konbiniPylonFamima = makeKonbiniMat('konbini_pylon_famima', createKonbiniPylonSet('famima'));

  const polePlaqueDefs = [
    { ward: 'すずらん坂一丁目', num: '12', sub: '山手地区' },
    { ward: 'すずらん坂一丁目', num: '15', sub: '山手地区' },
    { ward: 'すずらん坂二丁目', num: '4', sub: '丘の上地区' },
    { ward: '本町三丁目', num: '9', sub: '中央地区' },
  ];
  const polePlaques = polePlaqueDefs.map((cfg, i) => std(`pole_plaque_${i}`, {
    map: createPolePlaqueTexture(cfg),
    roughness: 0.34,
    metalness: 0.16,
  }));
  const poleReflector = std('pole_reflector', {
    map: createPoleReflectorTexture(),
    roughness: 0.42,
    metalness: 0.12,
  });

  const flagDefs = [
    { bg: '#f5f0e3', accent: '#1d5c42', fg: '#183b2c', title: 'すずらん坂', subtitle: 'SUZURAN HILL' },
    { bg: '#f7f2e7', accent: '#a82c24', fg: '#821e18', title: '歓迎・商店街', subtitle: 'WELCOME' },
    { bg: '#1e3554', accent: '#c9a14a', fg: '#f7f2e6', title: 'すずらん街', subtitle: 'SHOPPING AVE' },
    { bg: '#f6efe0', accent: '#b87624', fg: '#2b2520', title: '山手大感謝祭', subtitle: '本町振興組合' },
  ];
  const streetFlags = flagDefs.map((cfg, i) => std(`street_flag_${i}`, {
    map: createStreetFlagTexture(cfg),
    roughness: 0.84,
  }));

  const signConfigs = [
    { bg: '#b83227', fg: '#fff8eb', text: '居酒屋', sub: '炭火・地酒' },
    { bg: '#f4ede0', fg: '#1e2b3c', text: '珈琲館', sub: '自家焙煎' },
    { bg: '#1b6e50', fg: '#ffffff', text: '処方箋', sub: '調剤薬局' },
    { bg: '#e0ad2f', fg: '#1d1c1a', text: '中華そば', sub: '手打麺' },
    { bg: '#22385e', fg: '#f5f2e9', text: '古書堂', sub: '新刊・古本' },
    { bg: '#d45c28', fg: '#ffffff', text: '焼きたて', sub: 'ベーカリー' },
    { bg: '#f2efe8', fg: '#9e2620', text: '手打蕎麦', sub: 'うどん' },
    { bg: '#296885', fg: '#ffffff', text: '歯科医院', sub: '小児・矯正' },
    { bg: '#2b1f1a', fg: '#f5d996', text: '炭火焼肉', sub: 'ホルモン' },
    { bg: '#ebe5d8', fg: '#2e4a3e', text: '美容室', sub: 'HAIR SALON' },
    { bg: '#1f5482', fg: '#ffffff', text: '白洋舎', sub: 'クリーニング' },
    { bg: '#2e5e36', fg: '#fff8e8', text: '青果鮮魚', sub: '八百屋' },
    { bg: '#9e2c22', fg: '#fff6e2', text: 'お好み焼', sub: '鉄板焼' },
    { bg: '#f0ece4', fg: '#1d324a', text: '理容室', sub: 'BARBER' },
    { bg: '#3b4a38', fg: '#f5efe2', text: '和菓子司', sub: '茶房・甘味' },
    { bg: '#283340', fg: '#f2e8cf', text: '不動産', sub: '賃貸・売買' },
    { bg: '#5e2338', fg: '#fff5e6', text: '洋菓子店', sub: 'PATISSERIE' },
    { bg: '#1a3b34', fg: '#e8d39a', text: '宇治銘茶', sub: '日本茶専門' },
    { bg: '#f5efe2', fg: '#263829', text: '生花・鉢物', sub: 'FLOWER' },
    { bg: '#30261e', fg: '#f5e4c3', text: '写真館', sub: 'STUDIO' },
    { bg: '#85291e', fg: '#fff6e0', text: '鰻・蒲焼', sub: '炭火活鰻' },
    { bg: '#1f2b3d', fg: '#f2dfad', text: '時計宝石', sub: 'WATCHES' },
    { bg: '#c96a24', fg: '#fffaf0', text: '洋食グリル', sub: 'オムライス' },
    { bg: '#254d6b', fg: '#ffffff', text: '眼科医院', sub: 'コンタクト' },
    { bg: '#3a2d44', fg: '#f6ebd8', text: '呉服・着物', sub: '染織工芸' },
    { bg: '#ece4d4', fg: '#5a281e', text: '落花生・豆', sub: '煎りたて' },
    { bg: '#1c3f2b', fg: '#fff7e6', text: '漢方薬局', sub: '煎じ薬・鍼灸' },
    { bg: '#731e22', fg: '#f7e5be', text: 'ワイン酒場', sub: 'BISTRO' },
    { bg: '#23272e', fg: '#f0c76e', text: 'ジャズ茶房', sub: 'COFFEE&BAR' },
    { bg: '#d99b26', fg: '#1e1915', text: 'とんかつ', sub: '黒豚ロース' },
    { bg: '#2d4059', fg: '#f5f2eb', text: '文具・万年筆', sub: '画材・紙' },
    { bg: '#4d3627', fg: '#fff4de', text: '陶器・漆器', sub: '和の暮らし' },
  ];
  const sleeveSigns = signConfigs.map((cfg, i) => {
    const set = createSleeveSignTextureSet(cfg);
    return std(`sleeve_sign_${i}`, {
      map: set.map,
      emissive: 0xffffff,
      emissiveMap: set.emissiveMap,
      emissiveIntensity: 0.22,
      roughness: 0.42,
    });
  });

  const norenDefs = [
    { bg: '#213254', fg: '#f4f0e6', chars: ['酒', '処', '八', '重'] },
    { bg: '#942820', fg: '#fff6e5', chars: ['中', '華', 'そ', 'ば'] },
    { bg: '#eae3d4', fg: '#262320', chars: ['手', '打', '蕎', '麦'] },
    { bg: '#324f3a', fg: '#f5f0e4', chars: ['茶', '房', '甘', '味'] },
  ];
  const norenAll = [];
  const norenSets = norenDefs.map((cfg, sIdx) =>
    cfg.chars.map((kanji, pIdx) => {
      const b = std(`noren_${sIdx}_${pIdx}`, {
        map: createNorenPanelTexture({ bg: cfg.bg, fg: cfg.fg, kanji, isFirst: pIdx === 0 }),
        roughness: 0.92,
      });
      norenAll.push(b);
      return b;
    }),
  );

  const makeArchBanner = (name, cfg) => {
    const set = createArchSignTextureSet(cfg);
    return std(name, {
      map: set.map,
      normalMap: set.normalMap,
      normalScale: new THREE.Vector2(0.65, 0.65),
      roughnessMap: set.roughnessMap,
      emissive: 0xffffff,
      emissiveMap: set.emissiveMap,
      emissiveIntensity: 0.2,
      roughness: 1.0,
      metalness: 0.12,
    });
  };
  const shotengaiBanner = makeArchBanner('shotengai_banner', {
    bg: '#8c1d18', fg: '#fff8e8', text: 'すずらん坂本通り', sub: 'SUZURAN HILLSIDE PROMENADE', accent: '#e6c167',
  });
  const sideArchBanners = [
    makeArchBanner('arch_banner_ichibangai', {
      bg: '#1c3b5e', fg: '#fff8e8', text: '一番街通り', sub: 'ICHIBANGAI AVENUE', accent: '#d4af5a',
    }),
    makeArchBanner('arch_banner_yokocho', {
      bg: '#781d18', fg: '#ffeec8', text: 'ほろ酔い横丁', sub: 'LANTERN BAR ALLEY', accent: '#d9b05b',
    }),
    makeArchBanner('arch_banner_yanagi', {
      bg: '#1e4a38', fg: '#f7f3e6', text: '柳小路商店街', sub: 'YANAGI-KOJI STREET', accent: '#d4af5a',
    }),
    makeArchBanner('arch_banner_stack_mae', {
      bg: '#132a4a', fg: '#fff8ec', text: 'スタック前駅', sub: 'STACK-MAE STATION · すずらん坂口', accent: '#60a5fa',
    }),
  ];

  const kawaraDark = stdPbr('roof_kawara_dark', createRoofPBR({ baseHex: 0x35393e, style: 'kawara' }), { metalness: 0.14 });
  const kawaraBrown = stdPbr('roof_kawara_brown', createRoofPBR({ baseHex: 0x614233, style: 'kawara' }), { metalness: 0.08 });
  const galvaCharcoal = stdPbr('roof_galva_charcoal', createRoofPBR({ baseHex: 0x2b2f35, style: 'galvalume' }), { metalness: 0.42 });
  const galvaNavy = stdPbr('roof_galva_navy', createRoofPBR({ baseHex: 0x253344, style: 'galvalume' }), { metalness: 0.38 });
  const slateRoof = stdPbr('roof_slate', createRoofPBR({ baseHex: 0x484b50, style: 'slate' }));
  const solarRoof = stdPbr('roof_solar', createRoofPBR({ baseHex: 0x162842, style: 'solar' }), { metalness: 0.52 });

  const awningBurgundy = std('awning_burgundy', { color: 0x7d2622, roughness: 0.86 });
  const awningGreen = std('awning_green', { color: 0x1d4736, roughness: 0.86 });
  const awningNavy = std('awning_navy', { color: 0x213452, roughness: 0.86 });
  const awningOchre = std('awning_ochre', { color: 0xad7224, roughness: 0.86 });

  const blockWall = stdPbr('block_wall', createBlockWallPBR(0x9c988e));
  const phys = (name, props) => new Bucket(new THREE.MeshPhysicalMaterial({ name, ...props }));
  const acBody = std('ac_body', { map: createAcUnitTexture(), roughness: 0.62, metalness: 0.14 });
  const drainGrate = std('drain_grate', { map: createDrainGrateTexture(), roughness: 0.48, metalness: 0.62 });

  const trunk = stdPbr('tree_trunk', createBarkPBR(), { normalScale: new THREE.Vector2(1.0, 1.0) });
  const hedge = stdPbr('hedge_green', createHedgePBR(), { normalScale: new THREE.Vector2(1.15, 1.15) });
  const makeFoliage = (name, variant, roughness = 0.70) => {
    const set = createFoliageClusterTextureSet(variant);
    return std(name, {
      map: set.map,
      normalMap: set.normalMap,
      normalScale: new THREE.Vector2(0.75, 0.75),
      roughness,
      alphaTest: 0.46,
      side: THREE.DoubleSide,
    });
  };
  const foliageFresh = makeFoliage('foliage_fresh', 'zelkova', 0.68);
  const foliageWarm = makeFoliage('foliage_warm', 'maple', 0.70);
  const foliagePine = makeFoliage('foliage_pine', 'pine', 0.74);
  const foliageShrub = makeFoliage('foliage_shrub', 'shrub', 0.62);

  const chochinCore = std('chochin_core', {
    color: 0xfff6de,
    emissive: 0xffe29a,
    emissiveIntensity: 2.2,
    roughness: 0.22,
  });
  const makeChochin = (name, cfg) => {
    const set = createChochinTextureSet(cfg);
    if (webMode) {
      return std(name, {
        map: set.map,
        normalMap: set.normalMap,
        normalScale: new THREE.Vector2(0.85, 0.85),
        emissive: 0xffffff,
        emissiveMap: set.emissiveMap,
        emissiveIntensity: 0.30,
        roughness: 0.52,
      });
    }
    return phys(name, {
      map: set.map,
      normalMap: set.normalMap,
      normalScale: new THREE.Vector2(0.85, 0.85),
      emissive: 0xffffff,
      emissiveMap: set.emissiveMap,
      emissiveIntensity: 0.22,
      transmission: 0.74,
      roughness: 0.44,
      ior: 1.28,
    });
  };
  const lanternReds = [
    makeChochin('lantern_red_0', { style: 'red', text: '居酒屋', sideText: '炭火焼' }),
    makeChochin('lantern_red_1', { style: 'red', text: '中華そば', sideText: '自家製麺' }),
    makeChochin('lantern_red_2', { style: 'red', text: 'やきとり', sideText: '地酒・肴' }),
  ];
  const lanternWarms = [
    makeChochin('lantern_warm_0', { style: 'warm', text: 'おでん', sideText: '旬菜酒場' }),
    makeChochin('lantern_warm_1', { style: 'warm', text: '手打蕎麦', sideText: '二八蕎麦' }),
  ];

  const carColors = [0xf2f0eb, 0xd8dde2, 0xe8c448, 0x5c8ab5, 0x282c32, 0xc94a3e, 0x86a68a];
  const carPalette = carColors.map((color, i) => phys(`kei_car_${i}`, {
    color,
    roughness: 0.18,
    metalness: 0.34,
    clearcoat: 1.0,
    clearcoatRoughness: 0.035,
  }));
  const carGlass = webMode
    ? std('car_glass', {
        color: 0x9ab4c4,
        roughness: 0.06,
        metalness: 0.22,
        transparent: true,
        opacity: 0.36,
        depthWrite: false,
      })
    : phys('car_glass', {
        color: 0xb8ccd8,
        roughness: 0.015,
        metalness: 0.0,
        transmission: 0.86,
        ior: 1.50,
      });
  const carClearLens = webMode
    ? std('car_clear_lens', {
        color: 0xeef5fc,
        roughness: 0.05,
        metalness: 0.16,
        transparent: true,
        opacity: 0.32,
        depthWrite: false,
      })
    : phys('car_clear_lens', {
        color: 0xeef5fc,
        roughness: 0.012,
        metalness: 0.0,
        transmission: 0.94,
        ior: 1.50,
      });
  const carTrimBlack = std('car_trim_black', {
    color: 0x14171b,
    roughness: 0.38,
    metalness: 0.10,
  });
  const carHeadlampOff = phys('car_headlamp_off', {
    color: 0xe2ebf2,
    roughness: 0.10,
    metalness: 0.85,
    clearcoat: 1.0,
    clearcoatRoughness: 0.03,
  });
  const carHeadlampOn = std('car_headlamp_on', {
    color: 0xfff8e8,
    emissive: 0xffe8ba,
    emissiveIntensity: 1.6,
    roughness: 0.14,
  });
  const carTaillampOff = phys('car_taillamp_off', {
    color: 0x9c1616,
    roughness: 0.14,
    metalness: 0.22,
    clearcoat: 0.95,
    clearcoatRoughness: 0.04,
  });
  const carTaillampOn = std('car_taillamp_on', {
    color: 0xe62922,
    emissive: 0xff2b1f,
    emissiveIntensity: 1.2,
    roughness: 0.18,
  });
  const carAmber = phys('car_amber', {
    color: 0xd95b08,
    roughness: 0.18,
    metalness: 0.15,
    clearcoat: 0.90,
    clearcoatRoughness: 0.04,
  });
  const keiPlateYellow = std('kei_plate_yellow', {
    map: createKeiLicensePlateTexture({ commercial: false }),
    roughness: 0.36,
    metalness: 0.12,
  });
  const keiPlateBlack = std('kei_plate_black', {
    map: createKeiLicensePlateTexture({ commercial: true }),
    roughness: 0.36,
    metalness: 0.12,
  });
  const carPlateWhite = std('car_plate_white', {
    map: createKeiLicensePlateTexture({ passengerWhite: true }),
    roughness: 0.36,
    metalness: 0.12,
  });

  // Shitamachi civic furniture, road markings, gutters, manholes, vending displays & tower materials
  const roadTomare = new Bucket(new THREE.MeshStandardMaterial({
    name: 'road_tomare',
    map: createRoadTomareTexture(),
    alphaTest: 0.35,
    roughness: 0.82,
    metalness: 0.02,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  }));
  const ditchSlab = stdPbr('ditch_slab', createSideDitchSlabPBR(), { roughness: 0.88, metalness: 0.03 });
  const manholeCover = stdPbr('manhole_cover', createManholeCoverPBR(), { roughness: 0.54, metalness: 0.58 });
  const stopSignFace = std('stop_sign_face', {
    map: createTrafficStopSignTexture(),
    roughness: 0.32,
    metalness: 0.12,
  });
  const parkingSignFace = std('parking_sign_face', {
    map: createParkingLotSignTexture(),
    roughness: 0.36,
    metalness: 0.10,
  });
  const postboxFront = std('postbox_front', {
    map: createPostboxFrontTexture(),
    roughness: 0.28,
    metalness: 0.16,
  });
  const busStopDisc = std('bus_stop_disc', {
    map: createBusStopDiscTexture(),
    roughness: 0.32,
    metalness: 0.14,
  });
  const busTimetable = std('bus_timetable', {
    map: createBusTimetableTexture(),
    roughness: 0.38,
    metalness: 0.08,
  });
  const noticePoster = std('notice_poster', {
    map: createNoticeboardPosterTexture(),
    roughness: 0.72,
    metalness: 0.02,
  });
  const electricMeter = std('electric_meter', {
    map: createElectricMeterTexture(),
    roughness: 0.42,
    metalness: 0.18,
  });

  const vendSetRed = createVendingDisplayTextureSet({ theme: 'red', seed: 1 });
  const vendSetBlue = createVendingDisplayTextureSet({ theme: 'blue', seed: 2 });
  const vendSetWhite = createVendingDisplayTextureSet({ theme: 'white', seed: 3 });
  const vendDispRed = std('vend_display_red', {
    map: vendSetRed.map,
    emissive: 0xffffff,
    emissiveMap: vendSetRed.emissiveMap,
    emissiveIntensity: 0.55,
    roughness: 0.24,
  });
  const vendDispBlue = std('vend_display_blue', {
    map: vendSetBlue.map,
    emissive: 0xffffff,
    emissiveMap: vendSetBlue.emissiveMap,
    emissiveIntensity: 0.55,
    roughness: 0.24,
  });
  const vendDispWhite = std('vend_display_white', {
    map: vendSetWhite.map,
    emissive: 0xffffff,
    emissiveMap: vendSetWhite.emissiveMap,
    emissiveIntensity: 0.55,
    roughness: 0.24,
  });
  const vendDisplays = { red: vendDispRed, blue: vendDispBlue, white: vendDispWhite };
  const vendDisplaysList = [vendDispRed, vendDispBlue, vendDispWhite];

  const standSigns = [0, 1, 2, 3].map((i) => {
    const set = createStandSignTextureSet(i);
    return std(`stand_sign_${i}`, {
      map: set.map,
      emissive: 0xffffff,
      emissiveMap: set.emissiveMap,
      emissiveIntensity: 0.50,
      roughness: 0.30,
    });
  });

  const clockSet = createStationClockTextureSet();
  const stationClock = std('station_clock', {
    map: clockSet.map,
    emissive: 0xffffff,
    emissiveMap: clockSet.emissiveMap,
    emissiveIntensity: 0.45,
    roughness: 0.26,
  });
  const towerBeacon = std('tower_beacon', {
    color: 0xff2b2b,
    emissive: 0xff1e1e,
    emissiveIntensity: 0.85,
    roughness: 0.22,
  });
  const safetyOrange = std('safety_orange', {
    color: 0xea580c,
    roughness: 0.28,
    metalness: 0.14,
  });
  const mirrorChrome = std('mirror_chrome', {
    color: 0xeef2f6,
    roughness: 0.06,
    metalness: 0.94,
  });
  const benchBlue = std('bench_blue', {
    color: 0x1e64b4,
    roughness: 0.44,
    metalness: 0.08,
  });
  const futonFabrics = [
    std('futon_crimson', { color: 0xb83238, roughness: 0.88 }),
    std('futon_indigo', { color: 0x284b7a, roughness: 0.88 }),
    std('futon_ochre', { color: 0xc98a2c, roughness: 0.88 }),
    std('futon_sage', { color: 0x3b7a57, roughness: 0.88 }),
  ];

  const promenadePaver = stdPbr('promenade_paver', createPromenadePaverPBR());
  const ivoryStone = stdPbr(
    'ivory_stone',
    createWallCladdingPBR({ baseHex: 0xf4efe4, style: 'plaster', seed: 1301 }),
    { roughness: 0.58 },
  );
  const warmTravertine = stdPbr(
    'warm_travertine',
    createWallCladdingPBR({ baseHex: 0xded3c1, style: 'comm_tile', accentHex: 0xbfb29e, seed: 1327 }),
    { roughness: 0.52 },
  );
  const charcoalGranite = stdPbr(
    'charcoal_granite',
    createWallCladdingPBR({ baseHex: 0x262930, style: 'comm_tile', accentHex: 0x1a1c21, seed: 1361 }),
    { metalness: 0.20, roughness: 0.40 },
  );
  const kaniRed = phys('kani_red', {
    color: 0xd11d15,
    roughness: 0.16,
    metalness: 0.05,
    clearcoat: 0.96,
    clearcoatRoughness: 0.05,
  });
  const dragonJade = phys('dragon_jade', {
    color: 0x168a52,
    roughness: 0.18,
    metalness: 0.08,
    clearcoat: 0.92,
    clearcoatRoughness: 0.06,
  });
  const gyozaCrust = std('gyoza_crust', { color: 0xba6a26, roughness: 0.54 });
  const kaniCream = std('kani_cream', { color: 0xf6efe0, roughness: 0.32, metalness: 0.04 });
  const kaniGold = std('kani_gold', { color: 0xe0b34c, roughness: 0.24, metalness: 0.74 });
  const canopyCrimson = std('canopy_crimson', { color: 0xa61c16, roughness: 0.68 });
  const fuguGlow = webMode
    ? std('fugu_glow', {
        color: 0xfff0cc,
        emissive: 0xffc86b,
        emissiveIntensity: 0.42,
        roughness: 0.46,
      })
    : phys('fugu_glow', {
        color: 0xfff0cc,
        emissive: 0xffc86b,
        emissiveIntensity: 0.32,
        transmission: 0.72,
        roughness: 0.38,
        ior: 1.28,
      });
  const marqueeBulb = std('marquee_bulb', {
    color: 0xfff6e0,
    emissive: 0xffd280,
    emissiveIntensity: 1.8,
    roughness: 0.18,
  });
  const coveGlowSet = createCoveGlowTextureSet();
  const coveWarm = std('cove_warm', {
    map: coveGlowSet.map,
    emissive: 0xffffff,
    emissiveMap: coveGlowSet.emissiveMap,
    emissiveIntensity: 0.35,
    roughness: 0.55,
  });

  const ohshoSet = createOhshoLanternStackSet();
  const ohshoLantern = webMode
    ? std('ohsho_lantern', {
        map: ohshoSet.map,
        emissive: 0xffffff,
        emissiveMap: ohshoSet.emissiveMap,
        emissiveIntensity: 0.38,
        roughness: 0.50,
      })
    : phys('ohsho_lantern', {
        map: ohshoSet.map,
        emissive: 0xffffff,
        emissiveMap: ohshoSet.emissiveMap,
        emissiveIntensity: 0.30,
        transmission: 0.70,
        roughness: 0.42,
        ior: 1.28,
      });

  const dotonboriFasciaDefs = [
    { style: 'ivory_sumi', text: 'かに道楽', badge: '本店', sub: 'KANI DORAKU · 活かに会席', seal: '道楽' },
    { style: 'lacquer_gold', text: '鉄板神社 総本店', sub: 'TEPPAN JINJYA · 黒毛和牛串焼', seal: '神社' },
    { style: 'crimson_gold', text: '本家 大たこ', sub: 'HONKE ŌTAKO · 名物たこ焼', seal: '本家' },
    { style: 'chibo_neon', text: 'お好み焼 千房', sub: 'OKONOMIYAKI CHIBO · 鉄板焼', seal: '千房' },
    { style: 'ivory_sumi', text: '名代 ふぐ料理 玄品', badge: '本店', sub: 'TORA-FUGU KAISEKI · てっちり', seal: '玄品' },
    { style: 'crimson_gold', text: '元祖串かつ だるま', sub: 'KUSHIKATSU DARUMA · 二度漬け禁止', seal: '元祖' },
    { style: 'lacquer_gold', text: '鮨・割烹 橘本陣', sub: 'OMAKASE SUSHI & KAPPŌ · 天然本鮪', seal: '本陣' },
    { style: 'crimson_gold', text: '中央 マルチビジョン館', sub: 'SUZURAN GRAND VISION · PLAZA', seal: '中央' },
    { style: 'crimson_gold', text: '金龍ラーメン 本店', sub: 'KINRYU RAMEN · 秘伝豚骨スープ', seal: '金龍' },
    { style: 'ivory_sumi', text: '餃子専門 元祖王将', badge: '本店', sub: 'GYOZA OHSHO · 元祖焼餃子', seal: '王将' },
    { style: 'lacquer_gold', text: '元祖 廻る元禄寿司', sub: 'GENROKU SUSHI · 創業昭和三十三年', seal: '元禄' },
    { style: 'modern_minimal', bgHex: '#13161c', accent: '#e0ba67', text: 'LUMIÈRE MODE', sub: 'LUXURY BOUTIQUE & ATELIER' },
    { style: 'lacquer_gold', text: 'すき焼・和牛 はり重', sub: 'SUKIYAKI HARIJU · 創業大正八年', seal: 'はり' },
    { style: 'modern_minimal', bgHex: '#1b2b21', accent: '#d8be78', text: '宇治茶 辻利兵衛本店', sub: 'UJI MATCHA & WAGASHI SALON' },
    { style: 'modern_minimal', bgHex: '#f5f2eb', accent: '#c92218', text: '中央 免税コスメ館', sub: 'COSMETICS · WATCHES · TAX FREE' },
    { style: 'ivory_sumi', text: '北極星 洋食本店', badge: '老舗', sub: 'HOKKYOKUSEI · 大正オムライス', seal: '洋食' },
    { style: 'kabuki_theatre', text: 'すずらん松竹座', sub: 'SUZURAN SHOCHIKUZA · 歌舞伎・演劇殿堂' },
    { style: 'modern_minimal', bgHex: '#f6f0e2', accent: '#6b4e2e', text: 'うどん 粋家 今井', sub: 'UDON SUKIYA IMAI · 創業昭和二十一年' },
    // Additional unique hillside Shotengai flagship fascias (indices 18..39 — zero duplicates!)
    { style: 'modern_minimal', bgHex: '#182430', accent: '#d8b46a', text: '銀座 時計サロン 天賞堂', sub: 'FINE WATCHES & HOROLOGY' },
    { style: 'ivory_sumi', text: '炭火鰻 菊川総本店', badge: '老舗', sub: 'UNAGI KIKUKAWA · 備長炭活鰻', seal: '菊川' },
    { style: 'modern_minimal', bgHex: '#2b1d24', accent: '#e6c28b', text: 'PÂTISSERIE CÔTE COLLINE', sub: 'SALON DE THÉ & CHOCOLATIER' },
    { style: 'lacquer_gold', text: '黒豚とんかつ かつ源', sub: 'KATSUGEN · 薩摩黒豚ロース膳', seal: 'かつ' },
    { style: 'modern_minimal', bgHex: '#f3efe6', accent: '#234a3c', text: '山手書林 ＆ ギャラリー', sub: 'ART BOOKS · PRINTS · STATIONERY' },
    { style: 'crimson_gold', text: '和牛焼肉 叙々苑 別館', sub: 'SUMIBI YAKINIKU · 特選黒毛和牛', seal: '叙々' },
    { style: 'modern_minimal', bgHex: '#1d2d27', accent: '#c9a968', text: '京呉服・染織 千總庵', sub: 'KIMONO & KYOTO TEXTILE ATELIER' },
    { style: 'ivory_sumi', text: '天ぷら・旬彩 天政', badge: '名代', sub: 'TEMPURA TENMASA · 揚げたて江戸前', seal: '天政' },
    { style: 'modern_minimal', bgHex: '#141923', accent: '#8cb4e8', text: 'HILLSIDE CAMERA & OPTICS', sub: 'CLASSIC LEICA · FILM · LENSES' },
    { style: 'lacquer_gold', text: '京懐石・湯豆腐 南禅茶寮', sub: 'KYOTO KAISEKI · 四季の懐石料理', seal: '南禅' },
    { style: 'modern_minimal', bgHex: '#f6f1e7', accent: '#9e2e24', text: '神戸ベーカリー 風見鶏', sub: 'ARTISAN BOULANGERIE & CAFE' },
    { style: 'chibo_neon', text: '鉄板ビストロ 琥珀亭', sub: 'TEPPAN STEAK & NATURAL WINE', seal: '琥珀' },
    { style: 'ivory_sumi', text: '御菓子司 鶴屋吉信', badge: '菓匠', sub: 'KYOTO WAGASHI · 季節の上生菓子', seal: '鶴屋' },
    { style: 'modern_minimal', bgHex: '#231c18', accent: '#d9a85b', text: 'ROASTERY & JAZZ 坂の上珈琲', sub: 'SINGLE ORIGIN · LISTENING ROOM' },
    { style: 'crimson_gold', text: '海鮮炉端 漁火丸', sub: 'ISARIBI-MARU · 活貝・浜焼き', seal: '漁火' },
    { style: 'modern_minimal', bgHex: '#e9eef2', accent: '#1e3c68', text: 'SUZURAN PHARMACY & HERBS', sub: 'DISPENSING · SKINCARE · KAMPO' },
    { style: 'lacquer_gold', text: '老舗 すき焼 しゃぶ禅', sub: 'SHABU-ZEN · 霜降り和牛鍋', seal: '禅' },
    { style: 'modern_minimal', bgHex: '#1e241e', accent: '#c5d19b', text: 'BOTANICA 花と器の店', sub: 'FLORIST · BONSAI · CERAMICS' },
    { style: 'ivory_sumi', text: '手打十割蕎麦 霧下庵', badge: '石臼', sub: 'JŪWARI SOBA · 鴨せいろ・地酒', seal: '霧下' },
    { style: 'modern_minimal', bgHex: '#282030', accent: '#e0b870', text: 'MAISON DU PARFUM 薫風', sub: 'FRAGRANCE · INCENSE · APOTHECARY' },
    { style: 'crimson_gold', text: '博多水炊き・もつ鍋 華味鳥', sub: 'HAKATA MIZUTAKI · 九州郷土料理', seal: '華味' },
    { style: 'modern_minimal', bgHex: '#f4ece0', accent: '#3d2b1f', text: '老舗鞄・革工芸 土屋工房', sub: 'HANDCRAFTED LEATHER & TRAVEL' },
  ];
  const dotonboriFascias = dotonboriFasciaDefs.map((cfg, i) => {
    const set = createDotonboriFasciaSet(cfg);
    return std(`dotonbori_fascia_${i}`, {
      map: set.map,
      emissive: 0xffffff,
      emissiveMap: set.emissiveMap,
      emissiveIntensity: 0.28,
      roughness: 0.36,
    });
  });
  const kabukiFascia = dotonboriFascias[16];
  const imaiFascia = dotonboriFascias[17];

  const towerSignDefs = [
    [
      { bg: '#1e362d', fg: '#f5e8c8', accent: '#d8b25c', text: '宇治銘茶', sub: '茶寮' },
      { bg: '#f6f0e2', fg: '#23382c', accent: '#9e2820', text: '抹茶甘味', sub: '和菓子' },
      { bg: '#2c221c', fg: '#f2dfb0', accent: '#d8b25c', text: '2F 茶房席', sub: '静寂' },
    ],
    [
      { bg: '#182436', fg: '#f5e2a8', accent: '#d4ac54', text: '時計・眼鏡', sub: '天賞堂' },
      { bg: '#f4efe4', fg: '#182436', accent: '#b8281e', text: '精密修理工房', sub: '3F' },
      { bg: '#2b3a4a', fg: '#ffffff', accent: '#8cb4e8', text: '光学カメラ', sub: '2F' },
    ],
    [
      { bg: '#6e1e1a', fg: '#fff6e4', accent: '#f0c456', text: '炭火活鰻', sub: '菊川' },
      { bg: '#f7f1e3', fg: '#241c18', accent: '#6e1e1a', text: 'ひつまぶし', sub: '名代' },
      { bg: '#231d1a', fg: '#f5dca0', accent: '#d9a84e', text: 'お座敷個室', sub: '予約可' },
    ],
    [
      { bg: '#26384a', fg: '#f6efe0', accent: '#e0b868', text: '山手書林', sub: 'BOOKS' },
      { bg: '#efe8d8', fg: '#222830', accent: '#2e5c48', text: '万年筆・画材', sub: '2F' },
      { bg: '#382a22', fg: '#f5e6cc', accent: '#c99b4e', text: 'ギャラリー喫茶', sub: '3F' },
    ],
    [
      { bg: '#2e1d26', fg: '#fff4e6', accent: '#e8be7b', text: '洋菓子館', sub: 'CAKE' },
      { bg: '#f5ede2', fg: '#3b232c', accent: '#b83b48', text: '焼きたてタルト', sub: '1F' },
      { bg: '#1e2d29', fg: '#f2e4c6', accent: '#d4af62', text: 'サロン・ド・テ', sub: '2F' },
    ],
    [
      { bg: '#241b17', fg: '#f5d88c', accent: '#d44820', text: '黒豚とんかつ', sub: 'かつ源' },
      { bg: '#b83c1c', fg: '#fff8ec', accent: '#f5d88c', text: '厚切ロース膳', sub: '名物' },
      { bg: '#f3ebd9', fg: '#241b17', accent: '#241b17', text: 'お持ち帰り弁当', sub: '1F' },
    ],
    [
      { bg: '#1c3b30', fg: '#fff8ec', accent: '#d8be74', text: '漢方・調剤', sub: '薬局' },
      { bg: '#f2f5f3', fg: '#184a38', accent: '#267858', text: '処方箋受付', sub: '全科' },
      { bg: '#2a4a68', fg: '#ffffff', accent: '#a8d4f0', text: '自然派コスメ', sub: '2F' },
    ],
    [
      { bg: '#1c1f28', fg: '#f0c874', accent: '#c95238', text: 'JAZZ & BAR', sub: '坂の上' },
      { bg: '#8a2b22', fg: '#fff5e2', accent: '#f0c874', text: '自家焙煎珈琲', sub: '昼営業' },
      { bg: '#eae2d2', fg: '#1c1f28', accent: '#8a2b22', text: 'クラフトジン', sub: '夜営業' },
    ],
    [
      { bg: '#186b42', fg: '#fff8e8', accent: '#f2c955', text: '元祖串かつ', sub: '名代' },
      { bg: '#f0be37', fg: '#181410', accent: '#9e1c14', text: '24時間\n営業', sub: '年中無休', horizontal: true },
      { bg: '#b82018', fg: '#fff8eb', accent: '#f2c955', text: 'だるま本店', sub: '串かつ' },
    ],
    [
      { bg: '#faf4e6', fg: '#171311', accent: '#c42218', text: 'かに道楽', sub: '活かに' },
      { bg: '#c42218', fg: '#fff8eb', accent: '#f2cf70', text: '炭火かにすき', sub: '会席' },
      { bg: '#1e2c44', fg: '#f5dfb0', accent: '#d9b256', text: '個室予約承り', sub: '2F〜4F' },
    ],
    [
      { bg: '#181311', fg: '#f5d27a', accent: '#cf261d', text: '鉄板神社', sub: '総本店' },
      { bg: '#b82218', fg: '#fff8eb', accent: '#f5d27a', text: '黒毛和牛', sub: 'A5等級' },
      { bg: '#f5ecd8', fg: '#181311', accent: '#181311', text: 'お好み焼', sub: '鉄板焼' },
    ],
    [
      { bg: '#cc1f16', fg: '#ffffff', accent: '#ffe078', text: '免税\nTAX FREE', sub: 'DUTY FREE', horizontal: true },
      { bg: '#193561', fg: '#fff6e0', accent: '#ebbf57', text: '時計・宝飾品', sub: 'LUXURY' },
      { bg: '#187050', fg: '#ffffff', accent: '#cbe8d8', text: '医薬品・化粧品', sub: 'COSME' },
    ],
    [
      { bg: '#14241b', fg: '#52f290', accent: '#ff4838', text: '千房本店', sub: 'お好み焼' },
      { bg: '#d94c1e', fg: '#fffaf0', accent: '#ffe078', text: '特製ねぎ焼', sub: '名物' },
      { bg: '#f2c23d', fg: '#171411', accent: '#171411', text: '鉄板ステーキ', sub: '和牛' },
    ],
    [
      { bg: '#1b3054', fg: '#fff8eb', accent: '#e6be58', text: 'とらふぐ亭', sub: '活ふぐ' },
      { bg: '#faf5ea', fg: '#181412', accent: '#1b3054', text: 'てっちり鍋', sub: '名代' },
      { bg: '#9e2219', fg: '#fff6e2', accent: '#e6be58', text: '白子・てっさ', sub: '季節味覚' },
    ],
    [
      { bg: '#c9281d', fg: '#fff8eb', accent: '#ffd86b', text: '金龍ラーメン', sub: '24H営業' },
      { bg: '#f2be38', fg: '#181410', accent: '#b81f17', text: '豚骨・焼豚', sub: '秘伝' },
      { bg: '#212e42', fg: '#fff5df', accent: '#f2be38', text: '生ビール・酒', sub: '酒処' },
    ],
    [
      { bg: '#1c2433', fg: '#f5d482', accent: '#d4ab4e', text: '元禄寿司', sub: '回転寿司' },
      { bg: '#f7f2e6', fg: '#192230', accent: '#b8241a', text: '天然本鮪', sub: '大トロ' },
      { bg: '#1e5c45', fg: '#fff8ec', accent: '#e8c468', text: '活魚にぎり', sub: 'SUSHI' },
    ],
  ];
  const towerSigns = towerSignDefs.map((tiers, i) => {
    const set = createTowerSignTextureSet(tiers);
    return std(`tower_sign_${i}`, {
      map: set.map,
      emissive: 0xffffff,
      emissiveMap: set.emissiveMap,
      emissiveIntensity: 0.30,
      roughness: 0.38,
    });
  });

  const rooftopSigns = ['taxfree', 'kanidoraku', 'chibo', 'ebisu', 'asahi_gold'].map((v, i) => {
    const set = createRooftopBillboardSet(v);
    return std(`rooftop_sign_${i}`, {
      map: set.map,
      emissive: 0xffffff,
      emissiveMap: set.emissiveMap,
      emissiveIntensity: 0.34,
      roughness: 0.35,
    });
  });

  const podiumPosters = [
    'wagyu', 'crab_feast', 'gourmet_fest', 'glico_sprinter', 'neon_ring', 'cosme_luxury', 'kabuki_bill',
  ].map((v, i) => {
    const set = createPodiumPosterSet(v);
    return std(`podium_poster_${i}`, {
      map: set.map,
      emissive: 0xffffff,
      emissiveMap: set.emissiveMap,
      emissiveIntensity: 0.30,
      roughness: 0.34,
    });
  });

  const festivalLanterns = [
    { text: 'すずらん', sub: '山手本通り' },
    { text: '本町筋', sub: '歓迎・商店街' },
  ].map((cfg, i) => {
    const set = createFestivalLanternSet(cfg);
    if (webMode) {
      return std(`festival_lantern_${i}`, {
        map: set.map,
        normalMap: set.normalMap,
        normalScale: new THREE.Vector2(0.80, 0.80),
        emissive: 0xffffff,
        emissiveMap: set.emissiveMap,
        emissiveIntensity: 0.36,
        roughness: 0.50,
      });
    }
    return phys(`festival_lantern_${i}`, {
      map: set.map,
      normalMap: set.normalMap,
      normalScale: new THREE.Vector2(0.80, 0.80),
      emissive: 0xffffff,
      emissiveMap: set.emissiveMap,
      emissiveIntensity: 0.28,
      transmission: 0.72,
      roughness: 0.42,
      ior: 1.28,
    });
  });

  return {
    promenadePaver,
    ivoryStone,
    warmTravertine,
    charcoalGranite,
    kaniRed,
    dragonJade,
    gyozaCrust,
    kaniCream,
    kaniGold,
    canopyCrimson,
    fuguGlow,
    marqueeBulb,
    coveWarm,
    ohshoLantern,
    dotonboriFascias,
    kabukiFascia,
    imaiFascia,
    towerSigns,
    rooftopSigns,
    podiumPosters,
    sprinterPoster: podiumPosters[3],
    neonRingPoster: podiumPosters[4],
    cosmePoster: podiumPosters[5],
    kabukiPoster: podiumPosters[6],
    festivalLanterns,
    houseLightWalls,
    houseLightBlanks: houseLightWalls,
    houseSlitWalls,
    houseDarkWalls,
    houseDarkBlanks: houseDarkWalls,
    houseTileWalls,
    woodAccentWall,
    washikiLower,
    shikkuiWall,
    shikkuiBlank: shikkuiWall,
    commUppers,
    commUpperLight: commUppers[0],
    windowUnlit,
    windowUnlitBlinds,
    windowLitWarm,
    windowLitAmber,
    windowLitOffice,
    windowLitModern,
    windowLitList: [windowLitWarm, windowLitAmber, windowLitOffice, windowLitModern],
    shopGlass,
    shop3dPlasterWarm,
    shop3dPlasterCream,
    shop3dPlasterCool,
    shop3dWoodDark,
    shop3dWoodWarm,
    shop3dFloorDark,
    shop3dFloorLight,
    shop3dCeilWood,
    shop3dCeilWhite,
    shop3dMetalDark,
    shop3dGoodsRed,
    shop3dGoodsBlue,
    shop3dGoodsOchre,
    shop3dGoodsGreen,
    shop3dMenuPlaque,
    shop3dLampWarm,
    shop3dLampAmber,
    shop3dLampCool,
    shop3dCoolerGlow,
    fasciasIzakaya,
    fasciasRamen,
    fasciasKissaten,
    fasciasPharmacy,
    fasciasBookstore,
    fasciasAll,
    konbiniFasciaLawson,
    konbiniFasciaFamima,
    konbiniPylonLawson,
    konbiniPylonFamima,
    konbiniLitList: [konbiniFasciaLawson, konbiniFasciaFamima, konbiniPylonLawson, konbiniPylonFamima],
    shopRetails: [
      { kind: 'kissaten', fascias: fasciasKissaten },
      { kind: 'pharmacy', fascias: fasciasPharmacy },
      { kind: 'bookstore', fascias: fasciasBookstore },
      { kind: 'izakaya', fascias: fasciasIzakaya },
      { kind: 'ramen', fascias: fasciasRamen },
    ],
    polePlaques,
    poleReflector,
    streetFlags,
    sleeveSigns,
    norenSets,
    norenAll,
    shotengaiBanner,
    sideArchBanners,
    tramStationSign: sideArchBanners[3],
    archGoldTrim: std('arch_gold_trim', { color: 0xc9a354, roughness: 0.30, metalness: 0.74 }),
    kawaraDark,
    kawaraBrown,
    galvaCharcoal,
    galvaNavy,
    slateRoof,
    solarRoof,
    awningBurgundy,
    awningGreen,
    awningNavy,
    awningOchre,
    awnings: [awningBurgundy, awningGreen, awningNavy, awningOchre],
    blockWall,
    acBody,
    drainGrate,
    road: std('road_asphalt', { color: 0x3b3e43, roughness: 0.82 }),
    lane: std('lane_asphalt', { color: 0x484b50, roughness: 0.85 }),
    asphaltApron: std('asphalt_apron', { color: 0x56585c, roughness: 0.86 }),
    sidewalk: std('sidewalk', { color: 0x9e9a92, roughness: 0.86 }),
    plaza: std('plaza_lawn', { map: createSimulatedGrassTexture(0x3b71a2, 18), roughness: 0.92 }),
    plazaBorder: std('plaza_border', { color: 0x7e7971, roughness: 0.82 }),
    lotPad: std('lot_pad', { map: createSimulatedGrassTexture(0x61c327, 2), roughness: 0.92 }),
    parkGrass: std('park_grass', { map: createSimulatedGrassTexture(0x52a91b, 2), roughness: 0.90 }),
    roadPaint: std('road_paint', { color: 0xeae4d7, roughness: 0.68 }),
    tactileYellow: std('tactile_yellow', { color: 0xd9a826, roughness: 0.72 }),
    concrete: std('concrete', { color: 0xb2ada3, roughness: 0.88 }),
    roofConcrete: std('roof_concrete', { color: 0x6e7073, roughness: 0.9 }),
    balconyWall: std('balcony_wall', { color: 0xdad5ca, roughness: 0.82 }),
    frostedPanel: std('frosted_panel', { color: 0x9ab4c2, roughness: 0.24, metalness: 0.15 }),
    carportRoof: std('carport_roof', { color: 0x526472, roughness: 0.32, metalness: 0.25 }),
    poleConcrete: std('pole_concrete', { color: 0x8d8a82, roughness: 0.88 }),
    woodWarm: std('wood_warm', { color: 0x8c5b36, roughness: 0.78 }),
    woodDark: std('wood_dark', { color: 0x3b2a1e, roughness: 0.84 }),
    darkMetal: std('dark_metal', { color: 0x2a2e33, roughness: 0.42, metalness: 0.62 }),
    gutterMetal: std('gutter_metal', { color: 0x3b3f45, roughness: 0.40, metalness: 0.54 }),
    silverMetal: std('silver_metal', { color: 0xa6acb2, roughness: 0.34, metalness: 0.72 }),
    acUnit: std('ac_unit', { color: 0xdcd9d0, roughness: 0.65, metalness: 0.15 }),
    glassDark: std('glass_dark', { color: 0x202b33, roughness: 0.08, metalness: 0.18 }),
    accentRed: std('accent_red', { color: 0xa82820, roughness: 0.44, metalness: 0.18 }),
    warmLamp: std('warm_lamp', { color: 0xfff0d4, emissive: 0xffc675, emissiveIntensity: 1.5, roughness: 0.32 }),
    chochinCore,
    lanternReds,
    lanternWarms,
    lanternRed: lanternReds[0],
    lanternWarm: lanternWarms[0],
    lanternAll: [...lanternReds, ...lanternWarms],
    vendRed: std('vend_red', { color: 0xa82622, roughness: 0.42, metalness: 0.16 }),
    vendBlue: std('vend_blue', { color: 0x1f5694, roughness: 0.42, metalness: 0.16 }),
    vendWhite: std('vend_white', { color: 0xe6e3dc, roughness: 0.42, metalness: 0.16 }),
    vendFace: std('vend_face', { color: 0xdff2ff, emissive: 0xd4ecff, emissiveIntensity: 1.2, roughness: 0.28 }),
    ceramicPot: std('ceramic_pot', { color: 0x6e402b, roughness: 0.52, metalness: 0.08 }),
    ceramicGlaze: std('ceramic_glaze', { color: 0x28495c, roughness: 0.26, metalness: 0.14 }),
    flowerSakuraPink: std('flower_sakura_pink', { color: 0xe86b7e, roughness: 0.72 }),
    flowerMarigold: std('flower_marigold', { color: 0xf0ad32, roughness: 0.72 }),
    flowerHydrangea: std('flower_hydrangea', { color: 0x7b86de, roughness: 0.72 }),
    flowerWhite: std('flower_white', { color: 0xf6f2e8, roughness: 0.70 }),
    flowers: null,
    terraceLampGlow: std('terrace_lamp_glow', {
      color: 0xfff3dc,
      emissive: 0xffbe66,
      emissiveIntensity: 0.22,
      roughness: 0.28,
    }),
    terraceHalo: new Bucket((() => {
      const c = document.createElement('canvas');
      c.width = 64;
      c.height = 64;
      const g = c.getContext('2d');
      const grad = g.createRadialGradient(32, 32, 2, 32, 32, 31);
      grad.addColorStop(0.0, 'rgba(255, 204, 122, 0.95)');
      grad.addColorStop(0.42, 'rgba(255, 178, 84, 0.42)');
      grad.addColorStop(1.0, 'rgba(255, 156, 60, 0.0)');
      g.fillStyle = grad;
      g.fillRect(0, 0, 64, 64);
      const tex = new THREE.CanvasTexture(c);
      tex.colorSpace = THREE.SRGBColorSpace;
      return new THREE.MeshBasicMaterial({
        name: 'terrace_halo',
        map: tex,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -3,
      });
    })()),
    pickFascia,
    trunk,
    hedge,
    foliageFresh,
    foliagePine,
    foliageWarm,
    foliageShrub,
    wire: std('overhead_wire', { color: 0x1d1e21, roughness: 0.7 }),
    carGlass,
    carClearLens,
    carTrimBlack,
    carTire: std('car_tire', { color: 0x1e2023, roughness: 0.84, metalness: 0.06 }),
    carUndercarriage: std('car_undercarriage', { color: 0x16181b, roughness: 0.88, metalness: 0.18 }),
    carHeadlampOff,
    carHeadlampOn,
    carTaillampOff,
    carTaillampOn,
    carAmber,
    keiPlateYellow,
    keiPlateBlack,
    carPlateWhite,
    carWhite: carPalette[0],
    carPalette,
    carPlacements: [],
    walkSurfaces: [],
    roadTomare,
    ditchSlab,
    manholeCover,
    stopSignFace,
    parkingSignFace,
    postboxFront,
    busStopDisc,
    busTimetable,
    noticePoster,
    electricMeter,
    vendDisplays,
    vendDisplaysList,
    standSigns,
    stationClock,
    towerBeacon,
    safetyOrange,
    mirrorChrome,
    benchBlue,
    futonFabrics,
  };
}

// ------------------------------------------------------------------ curved & sloped road helpers

function samplePromenadeCenter(z) {
  const x = promenadeCenterX(z);
  const yaw = promenadeYaw(z);
  return {
    x,
    y: terrainHeightAt(x, z),
    z,
    yaw,
    tx: Math.sin(yaw),
    tz: Math.cos(yaw),
  };
}

function sampleSecondaryAvenueCenter(baseX, z) {
  const x = secondaryAvenueX(baseX, z);
  const yaw = secondaryAvenueYaw(baseX, z);
  return {
    x,
    y: terrainHeightAt(x, z),
    z,
    yaw,
    tx: Math.sin(yaw),
    tz: Math.cos(yaw),
  };
}

function sampleEWAvenueCenter(baseZ, x) {
  const z = ewAvenueZ(baseZ, x);
  const ang = ewAvenueAngle(baseZ, x);
  return {
    x,
    y: terrainHeightAt(x, z),
    z,
    angle: ang,
    yaw: Math.PI * 0.5 - ang,
    tx: Math.cos(ang),
    tz: Math.sin(ang),
  };
}

function sampleCurveEW(zFn, x) {
  const z = zFn(x);
  const eps = 0.5;
  const dzDx = (zFn(x + eps) - zFn(x - eps)) / (2 * eps);
  const ang = Math.atan2(dzDx, 1);
  return {
    x,
    y: terrainHeightAt(x, z),
    z,
    angle: ang,
    yaw: Math.PI * 0.5 - ang,
    tx: Math.cos(ang),
    tz: Math.sin(ang),
  };
}

/** Solve exact intersection Z between a curved N-S avenue and a curved E-W avenue. */
function intersectNSWithEW(sampleNS, baseZ) {
  let z = baseZ;
  for (let i = 0; i < 2; i++) {
    const x = sampleNS(z).x;
    z = ewAvenueZ(baseZ, x);
  }
  return z;
}

/** Solve exact intersection X between a curved E-W avenue and a curved N-S avenue. */
function intersectEWWithNS(baseZ, nsXFn, guessX) {
  let x = guessX;
  for (let i = 0; i < 2; i++) {
    const z = ewAvenueZ(baseZ, x);
    x = nsXFn(z);
  }
  return x;
}

const PROTO_MANHOLE_DISC = (() => {
  const g = new THREE.CylinderGeometry(0.39, 0.39, 0.022, 16);
  const pos = g.attributes.position;
  const uv = g.attributes.uv;
  for (let i = 0; i < pos.count; i++) {
    if (pos.getY(i) > 0) {
      uv.setXY(i, pos.getX(i) / 0.78 + 0.5, -pos.getZ(i) / 0.78 + 0.5);
    } else {
      uv.setXY(i, 0.02, 0.02);
    }
  }
  uv.needsUpdate = true;
  return g;
})();

function addManholeOnCurve(mats, sampleFn, t, offset = 0, yRoad = 0.10, followCrossTerrain = true) {
  if (!mats.manholeCover) return;
  const c0 = sampleFn(t - 0.4);
  const c1 = sampleFn(t + 0.4);
  const c = sampleFn(t);
  const nx = c.tz;
  const nz = -c.tx;
  const wx = c.x + nx * offset;
  const wz = c.z + nz * offset;
  const wy = (followCrossTerrain ? terrainHeightAt(wx, wz) : c.y) + yRoad + 0.004;
  const slopePitch = -Math.atan2(c1.y - c0.y, Math.hypot(c1.x - c0.x, c1.z - c0.z));
  const yaw = Math.atan2(c.tx, c.tz);
  mats.manholeCover.add(PROTO_MANHOLE_DISC.clone(), wx, wy, wz, slopePitch, yaw, 0);
}

/**
 * Builds a curved/sloped surface decal ribbon where `v=0` is at `tBack` (approaching driver)
 * and `v=1` is at `tFront` (stop line), with `u=0..1` running left-to-right from the driver's POV.
 */
function roadSurfaceDecalGeometry(sampleCenter, tBack, tFront, {
  offset = 0,
  width = 1.48,
  yTop = 0.114,
  followCrossTerrain = true,
} = {}) {
  const steps = 4;
  const dir = tFront >= tBack ? 1 : -1;
  const rings = [];
  for (let i = 0; i <= steps; i++) {
    const f = i / steps;
    const t = tBack + (tFront - tBack) * f;
    const c = sampleCenter(t);
    const baseNx = c.tz;
    const baseNz = -c.tx;
    const cx = c.x + baseNx * offset;
    const cz = c.z + baseNz * offset;
    const fx = dir * c.tx;
    const fz = dir * c.tz;
    const rx = -fz;
    const rz = fx;
    const hw = width * 0.5;
    const xL = cx - rx * hw;
    const zL = cz - rz * hw;
    const xR = cx + rx * hw;
    const zR = cz + rz * hw;
    const yL = (followCrossTerrain ? terrainHeightAt(xL, zL) : c.y) + yTop;
    const yR = (followCrossTerrain ? terrainHeightAt(xR, zR) : c.y) + yTop;
    rings.push({ xL, yL, zL, xR, yR, zR, v: f });
  }
  const pos = [];
  const uv = [];
  const idx = [];
  for (let i = 0; i < steps; i++) {
    const A = rings[i];
    const B = rings[i + 1];
    const base = pos.length / 3;
    pos.push(A.xL, A.yL, A.zL, A.xR, A.yR, A.zR, B.xR, B.yR, B.zR, B.xL, B.yL, B.zL);
    uv.push(0, A.v, 1, A.v, 1, B.v, 0, B.v);
    idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/**
 * Extrudes every zebra crosswalk stripe (and optional approaching left-lane stop line + `止まれ` stencil)
 * directly on the road's 3D curve & slope function `sampleFn` so stripes stay 100% parallel
 * to the sloped/curved pavement without stair-stepping or floating ends.
 */
function addRibbonCrosswalk(mats, sampleFn, centerT, roadWidth, {
  stripeLen = 3.4,
  yRoad = 0.10,
  followCrossTerrain = true,
  stopSide = 0,
} = {}) {
  const pitch = 0.92;
  const stripeCount = Math.max(3, Math.floor((roadWidth - 1.1) / pitch));
  const start = -((stripeCount - 1) * pitch) * 0.5;
  const t0 = centerT - stripeLen * 0.5;
  const t1 = centerT + stripeLen * 0.5;

  for (let i = 0; i < stripeCount; i++) {
    const u = start + i * pitch;
    const g = ribbonBoxGeometry(sampleFn, t0, t1, 0.85, {
      offset: u,
      width: 0.44,
      yBottom: yRoad - 0.012,
      yTop: yRoad + 0.013,
      followCrossTerrain,
    });
    if (g) mats.roadPaint.add(g);
  }

  if (stopSide !== 0) {
    const stopT = centerT + stopSide * (stripeLen * 0.5 + 1.35);
    const laneW = Math.max(1.8, roadWidth * 0.5 - 0.75);
    const laneOffset = stopSide * (roadWidth * 0.25);
    const stopGeo = ribbonBoxGeometry(sampleFn, stopT - 0.18, stopT + 0.18, 0.18, {
      offset: laneOffset,
      width: laneW,
      yBottom: yRoad - 0.012,
      yTop: yRoad + 0.013,
      followCrossTerrain,
    });
    if (stopGeo) mats.roadPaint.add(stopGeo);
    if (mats.roadTomare && laneW >= 2.2) {
      const tFront = stopT + stopSide * 0.62;
      const tBack = stopT + stopSide * 3.72;
      const tomareGeo = roadSurfaceDecalGeometry(sampleFn, tBack, tFront, {
        offset: laneOffset,
        width: Math.min(1.52, laneW * 0.62),
        yTop: yRoad + 0.015,
        followCrossTerrain,
      });
      mats.roadTomare.add(tomareGeo);
    }
  }
}

function addCurvedNorthSouthAvenue(mats, sampleFn, z0, z1, {
  roadHalf = 4.6,
  walkW = 2.1,
  tactile = false,
  withDrainGrates = false,
  promenade = false,
  crossZs = [],
} = {}) {
  if (z1 - z0 <= 2) return;
  const stepLen = promenade ? 3.5 : 5.0;

  // Chunk-subdivided carriageway ribbons (outer edges tucked 4 cm inside the solid
  // concrete curb so carriageway & curb vertical walls are never coplanar at roadHalf).
  for (const [rz0, rz1] of subdivideSpans([[z0, z1]], 95.2)) {
    if (promenade && mats.promenadePaver) {
      const g = ribbonBoxGeometry(sampleFn, rz0, rz1, stepLen, {
        offset: 0, width: roadHalf * 2 + 0.08, yBottom: -0.22, yTop: 0.105, tileW: 3.4, tileL: 3.4,
      });
      if (g) mats.promenadePaver.add(g);
    } else {
      const g = ribbonBoxGeometry(sampleFn, rz0, rz1, stepLen, {
        offset: 0, width: roadHalf * 2 + 0.08, yBottom: -0.22, yTop: 0.10, followCrossTerrain: !promenade,
      });
      if (g) mats.road.add(g);
    }
  }

  // Split sidewalks, curbs & tactile strips cleanly at curved cross-street intersections!
  const actualCrossZs = crossZs.map((cz) => intersectNSWithEW(sampleFn, cz));
  const crossCuts = actualCrossZs.map((cz) => [cz - 4.6, cz + 4.6]);
  const walkSpans = subtractSpans(z0, z1, crossCuts);
  // Sidewalk inner edge starts at roadHalf + 0.16 (tucked 2 cm inside the back of the
  // 0.18 m curb, strictly behind the curb's front face at roadHalf -> zero Z-fighting).
  const walkInner = 0.16;
  const walkEffW = Math.max(0.5, walkW - walkInner);

  for (const s of [-1, 1]) {
    for (const [sz0, sz1] of walkSpans) {
      if (promenade && mats.promenadePaver) {
        const sw = ribbonBoxGeometry(sampleFn, sz0, sz1, stepLen, {
          offset: s * (roadHalf + walkInner + walkEffW * 0.5), width: walkEffW, yBottom: -0.35, yTop: 0.20, tileW: 2.6, tileL: 2.6,
        });
        if (sw) mats.promenadePaver.add(sw);
        const trim = ribbonBoxGeometry(sampleFn, sz0 + 0.5, sz1 - 0.5, stepLen, {
          offset: s * (roadHalf + 0.23), width: 0.05, yBottom: 0.195, yTop: 0.214,
        });
        if (trim) mats.archGoldTrim.add(trim);
      } else {
        const sw = ribbonBoxGeometry(sampleFn, sz0, sz1, stepLen, {
          offset: s * (roadHalf + walkInner + walkEffW * 0.5), width: walkEffW, yBottom: -0.35, yTop: 0.20, followCrossTerrain: true,
        });
        if (sw) mats.sidewalk.add(sw);
      }

      const curb = ribbonBoxGeometry(sampleFn, sz0, sz1, stepLen, {
        offset: s * (roadHalf + 0.09), width: 0.18, yBottom: -0.20, yTop: 0.22, followCrossTerrain: !promenade,
      });
      if (curb) mats.concrete.add(curb);

      // Gutter outer edge tucks 2 cm inside the curb (never coplanar at roadHalf)
      // and sits 17 mm proud of the carriageway so it stays crisp at grazing angles.
      const gutter = ribbonBoxGeometry(sampleFn, sz0 + 0.4, sz1 - 0.4, stepLen, {
        offset: s * (roadHalf - 0.15), width: 0.34, yBottom: 0.07, yTop: 0.122, followCrossTerrain: !promenade,
      });
      if (gutter) mats.concrete.add(gutter);

      if (!promenade) {
        const edgeLine = ribbonBoxGeometry(sampleFn, sz0 + 1.0, sz1 - 1.0, stepLen, {
          offset: s * (roadHalf - 0.55), width: 0.14, yBottom: 0.095, yTop: 0.118, followCrossTerrain: true,
        });
        if (edgeLine) mats.roadPaint.add(edgeLine);
      }

      if (tactile) {
        const tac = ribbonBoxGeometry(sampleFn, sz0 + 0.5, sz1 - 0.5, stepLen, {
          offset: s * (roadHalf + 0.82), width: 0.28, yBottom: 0.195, yTop: 0.218, followCrossTerrain: !promenade,
        });
        if (tac) mats.tactileYellow.add(tac);
      }
    }

    if (withDrainGrates) {
      if (!promenade && mats.ditchSlab) {
        for (const [sz0, sz1] of walkSpans) {
          const ditch = ribbonBoxGeometry(sampleFn, sz0 + 0.6, sz1 - 0.6, stepLen, {
            offset: s * (roadHalf - 0.155),
            width: 0.33,
            yBottom: 0.09,
            yTop: 0.126,
            tileW: 0.33,
            tileL: 1.15,
            followCrossTerrain: true,
          });
          if (ditch) mats.ditchSlab.add(ditch);
        }
      }
      for (let gz = z0 + 12; gz < z1 - 12; gz += 15) {
        if (actualCrossZs.some((cz) => Math.abs(gz - cz) < 6.2)) continue;
        const u = s * (roadHalf - 0.16);
        const grateGeo = ribbonBoxGeometry(sampleFn, gz - 0.43, gz + 0.43, 0.43, {
          offset: u,
          width: 0.28,
          yBottom: 0.105,
          yTop: 0.132,
          tileW: 0.28,
          tileL: 0.86,
          followCrossTerrain: !promenade,
        });
        if (grateGeo) mats.drainGrate.add(grateGeo);
      }
    }
  }

  // Cast-iron municipal manhole covers (`マンホール蓋`) spaced along N-S carriageway
  for (let mz = z0 + 22; mz < z1 - 18; mz += 36) {
    if (actualCrossZs.some((cz) => Math.abs(mz - cz) < 7.5)) continue;
    const off = ((Math.round(mz) % 2 === 0) ? 1 : -1) * (roadHalf * 0.34);
    addManholeOnCurve(mats, sampleFn, mz, off, promenade ? 0.105 : 0.10, !promenade);
  }

  if (!promenade) {
    for (let z = z0 + 9; z < z1 - 9; z += 9.5) {
      if (actualCrossZs.some((cz) => Math.abs(z - cz) < 6.8)) continue;
      const dashGeo = ribbonBoxGeometry(sampleFn, z - 1.9, z + 1.9, 0.95, {
        offset: 0,
        width: 0.14,
        yBottom: 0.092,
        yTop: 0.113,
        followCrossTerrain: true,
      });
      if (dashGeo) mats.roadPaint.add(dashGeo);
    }
  }
}

function addEastWestAvenue(mats, baseZ, x0, x1, roadHalf = 4.2, walkW = 1.9, nsAvenueXs = []) {
  if (x1 - x0 <= 2) return;
  const sampleEW = (x) => sampleEWAvenueCenter(baseZ, x);
  const stepLen = 5.5;

  const promRoadCuts = [];
  const cuts = [];
  if (baseZ >= STREET.from - 6 && baseZ <= STREET.to + 8) {
    const px = intersectEWWithNS(baseZ, promenadeCenterX, promenadeCenterX(baseZ));
    promRoadCuts.push([px - (STREET.road - 0.15), px + (STREET.road - 0.15)]);
    cuts.push([px - (STREET.road + 0.5), px + (STREET.road + 0.5)]);
  }
  for (const ax of nsAvenueXs) {
    const sx = intersectEWWithNS(baseZ, (z) => secondaryAvenueX(ax, z), secondaryAvenueX(ax, baseZ));
    cuts.push([sx - 4.8, sx + 4.8]);
  }

  for (const [rx0, rx1] of subtractSpans(x0, x1, promRoadCuts)) {
    const roadGeo = ribbonBoxGeometry(sampleEW, rx0, rx1, stepLen, {
      offset: 0, width: roadHalf * 2 + 0.08, yBottom: -0.22, yTop: 0.095, followCrossTerrain: true,
    });
    if (roadGeo) mats.road.add(roadGeo);
  }

  const walkSpans = subtractSpans(x0, x1, cuts);
  const ewWalkInner = 0.13;
  const ewWalkEffW = Math.max(0.5, walkW - ewWalkInner);

  for (const s of [-1, 1]) {
    for (const [sx0, sx1] of walkSpans) {
      const sw = ribbonBoxGeometry(sampleEW, sx0, sx1, stepLen, {
        offset: s * (roadHalf + ewWalkInner + ewWalkEffW * 0.5), width: ewWalkEffW, yBottom: -0.35, yTop: 0.19, followCrossTerrain: true,
      });
      if (sw) mats.sidewalk.add(sw);
      const curb = ribbonBoxGeometry(sampleEW, sx0, sx1, stepLen, {
        offset: s * (roadHalf + 0.075), width: 0.15, yBottom: -0.20, yTop: 0.21, followCrossTerrain: true,
      });
      if (curb) mats.concrete.add(curb);
      const edge = ribbonBoxGeometry(sampleEW, sx0 + 1.0, sx1 - 1.0, stepLen, {
        offset: s * (roadHalf - 0.5), width: 0.14, yBottom: 0.085, yTop: 0.112, followCrossTerrain: true,
      });
      if (edge) mats.roadPaint.add(edge);
    }
  }

  for (let x = x0 + 9; x < x1 - 9; x += 9.5) {
    if (cuts.some(([c0, c1]) => x > c0 - 5.8 && x < c1 + 5.8)) continue;
    const dashGeo = ribbonBoxGeometry(sampleEW, x - 1.9, x + 1.9, 0.95, {
      offset: 0,
      width: 0.14,
      yBottom: 0.088,
      yTop: 0.108,
      followCrossTerrain: true,
    });
    if (dashGeo) mats.roadPaint.add(dashGeo);
  }
}

/** Narrow 4.6 m Japanese local residential street (生活道路) with precast concrete `U字溝` side ditches, manholes & curb weeds. */
function addResidentialLaneEW(mats, laneZFn, x0, x1) {
  if (x1 - x0 <= 4) return;
  const sampleEW = (x) => sampleCurveEW(laneZFn, x);
  const stepLen = 5.5;
  for (const [lx0, lx1] of subdivideSpans([[x0, x1]], 95.2)) {
    const laneGeo = ribbonBoxGeometry(sampleEW, lx0, lx1, stepLen, {
      offset: 0, width: 4.6, yBottom: -0.20, yTop: 0.07, followCrossTerrain: true,
    });
    if (laneGeo) mats.lane.add(laneGeo);
  }

  const edgeSpans = subdivideSpans([[x0 + 0.8, x1 - 0.8]], 95.2);
  for (const s of [-1, 1]) {
    for (const [ex0, ex1] of edgeSpans) {
      const stripe = ribbonBoxGeometry(sampleEW, ex0 + 0.2, ex1 - 0.2, stepLen, {
        offset: s * 1.85, width: 0.11, yBottom: 0.068, yTop: 0.082, followCrossTerrain: true,
      });
      if (stripe) mats.roadPaint.add(stripe);

      if (mats.ditchSlab) {
        const ditch = ribbonBoxGeometry(sampleEW, ex0, ex1, stepLen, {
          offset: s * 2.12,
          width: 0.36,
          yBottom: -0.12,
          yTop: 0.076,
          tileW: 0.36,
          tileL: 1.16,
          followCrossTerrain: true,
        });
        if (ditch) mats.ditchSlab.add(ditch);
      }
    }
  }

  for (let mx = x0 + 16; mx < x1 - 14; mx += 34) {
    addManholeOnCurve(mats, sampleEW, mx, ((Math.round(mx) % 2 === 0) ? 0.55 : -0.55), 0.07, true);
    const c = sampleEW(mx + 6.5);
    if (c.x < x1 - 4) {
      const side = (Math.round(mx) % 3 === 0) ? 1 : -1;
      const wx = c.x + c.tz * side * 2.30;
      const wz = c.z - c.tx * side * 2.30;
      const wy = terrainHeightAt(wx, wz) + 0.08;
      mats.foliageShrub.add(box(0.28, 0.16, 0.22), wx, wy + 0.06, wz, 0, c.yaw + 0.3, 0);
    }
  }
}

// ------------------------------------------------------------------ urban block fillers

let _globalSignSeq = 0;
let _promExtraFasciaCursor = 0;
let _promTowerSignCursor = 0;

function resolvePromenadeSlot(sideKey, blockIdx, lotInBlock, atCorner) {
  const key = `${sideKey}:${blockIdx}:${lotInBlock}`;
  // Every flagship building on the entire Shotengai receives its own unique fasciaIdx,
  // at most ONE occurrence of each wall posterIdx, and non-repeating vertical towerSigns!
  const UNIQUE_SLOTS = {
    // Block 4 (z = 534..590): Hilltop Promenade Approach & `street` camera foreground
    'west:4:0': { kind: 'kissaten', w: 9.6 },
    'west:4:1': { kind: 'flagship', archStyle: 1, storeys: 4, w: 10.6, fasciaIdx: 12 },
    'west:4:2': { kind: 'shotengai', storeys: 3, w: 8.4 },
    'west:4:3': { kind: 'flagship', archStyle: 5, storeys: 4, w: 10.2, fasciaIdx: 19 },
    'east:4:0': { kind: 'flagship', archStyle: 0, storeys: 4, w: 10.8, fasciaIdx: 18 },
    'east:4:1': { kind: 'machiya', w: 7.8 },
    'east:4:2': { kind: 'shotengai', storeys: 3, w: 8.6 },
    'east:4:3': { kind: 'flagship', archStyle: 2, storeys: 4, w: 10.2, fasciaIdx: 13 },

    // Block 3 (z = 444..518): Upper Hillside Curve framed inside z = 514 Grand Arch!
    'west:3:0': { kind: 'flagship', archStyle: 3, storeys: 4, w: 10.4, fasciaIdx: 14, posterIdx: 5 },
    'west:3:1': { kind: 'machiya', w: 7.6 },
    'west:3:2': { kind: 'flagship', landmark: 'teppan_shrine', storeys: 4, w: 10.2 },
    'west:3:3': { kind: 'shotengai', storeys: 3, w: 8.4 },
    'west:3:4': { kind: 'flagship', archStyle: 2, storeys: 4, w: 9.6, fasciaIdx: 20 },
    'west:3:5': { kind: 'flagship', landmark: 'ebisu_media', storeys: 5, w: 12.2, crown: 3 },
    'east:3:0': { kind: 'kissaten', w: 9.4 },
    'east:3:1': { kind: 'flagship', archStyle: 4, storeys: 4, w: 10.2, fasciaIdx: 5 },
    'east:3:2': { kind: 'shotengai', storeys: 4, w: 8.6 },
    'east:3:3': { kind: 'machiya', w: 7.6 },
    'east:3:4': { kind: 'flagship', archStyle: 1, storeys: 4, w: 9.8, fasciaIdx: 15 },
    'east:3:5': { kind: 'flagship', landmark: 'shochikuza', storeys: 5, w: 13.2 },

    // Block 2 (z = 332..428): Mid-Hillside S-Bend Culinary & Lantern Colonnade Heart
    'west:2:0': { kind: 'kissaten', w: 9.4 },
    'west:2:1': { kind: 'flagship', archStyle: 2, storeys: 4, w: 9.8, fasciaIdx: 27 },
    'west:2:2': { kind: 'flagship', landmark: 'genroku_sushi', storeys: 3, w: 9.8 },
    'west:2:3': { kind: 'shotengai', storeys: 3, w: 8.2 },
    'west:2:4': { kind: 'flagship', landmark: 'osaka_ohsho', storeys: 4, w: 10.6 },
    'west:2:5': { kind: 'flagship', archStyle: 1, storeys: 4, w: 10.0, fasciaIdx: 30 },
    'west:2:6': { kind: 'machiya', w: 7.6 },
    'west:2:7': { kind: 'flagship', archStyle: 5, storeys: 5, w: 10.4, fasciaIdx: 6, crown: 0 },
    'east:2:0': { kind: 'flagship', archStyle: 4, storeys: 5, w: 10.6, fasciaIdx: 3, crown: 2 },
    'east:2:1': { kind: 'machiya', w: 7.8 },
    'east:2:2': { kind: 'flagship', landmark: 'kinryu_dragon', storeys: 3, w: 10.6 },
    'east:2:3': { kind: 'flagship', archStyle: 0, storeys: 4, w: 10.2, fasciaIdx: 11, posterIdx: 4 },
    'east:2:4': { kind: 'flagship', landmark: 'imai', storeys: 3, w: 9.8 },
    'east:2:5': { kind: 'flagship', landmark: 'kani_doraku', storeys: 4, w: 10.8 },
    'east:2:6': { kind: 'flagship', archStyle: 3, storeys: 4, w: 10.4, fasciaIdx: 33 },
    'east:2:7': { kind: 'shotengai', storeys: 3, w: 8.6 },

    // Block 1 (z = 240..316): Lower-Hill Curve Sweeping Toward The Stack
    'west:1:5': { kind: 'flagship', landmark: 'otako_octopus', storeys: 4, w: 10.4 },
    'east:1:3': { kind: 'flagship', landmark: 'zuboraya_fugu', storeys: 4, w: 10.2 },
  };
  if (UNIQUE_SLOTS[key]) return UNIQUE_SLOTS[key];

  const mixHash = (blockIdx * 7 + lotInBlock * 3 + (sideKey === 'east' ? 5 : 0)) % 9;
  if (atCorner && mixHash % 3 === 0) return { kind: 'kissaten', w: 9.4 };
  if (mixHash === 1) return { kind: 'machiya', w: 7.6 };
  if (mixHash === 3 || mixHash === 7) return { kind: 'shotengai', storeys: mixHash === 3 ? 3 : 4, w: 8.6 };

  // Pool of 18 unused flagship fascia indices for lower/outer blocks — walked sequentially without repeats!
  const extraPool = [21, 22, 23, 24, 25, 26, 28, 29, 31, 32, 34, 35, 36, 37, 38, 39];
  const pickedFascia = extraPool[_promExtraFasciaCursor % extraPool.length];
  _promExtraFasciaCursor += 1;
  const archStyle = (blockIdx * 2 + lotInBlock + (sideKey === 'east' ? 3 : 0)) % 6;
  const storeys = [4, 3, 4, 4, 4, 4][archStyle];
  return {
    kind: 'flagship',
    archStyle,
    storeys,
    w: 9.8 + (lotInBlock % 3) * 0.6,
    fasciaIdx: pickedFascia,
    crown: null,
  };
}

/**
 * Populates a commercial frontage strip along curved hillside or lowland avenues.
 */
function populateCommercialStrip(mats, rnd, {
  axis = 'z',
  fixedCoord,
  from,
  to,
  yaw,
  crossCoords = [],
  detail = true,
  allowSuper = false,
  mode = 'retail',
  sideKey = 'west',
  baseAvenueX = null,
  baseAvenueZ = null,
  storeyOffset = 0,
}) {
  let cursor = from;
  const depth = mode === 'dotonbori' ? 12.2 : 11.4;
  let stripSeq = sideKey === 'east' ? 17 : 0;
  let currentBlock = -1;
  let lotInBlock = 0;
  const resolvedCross = axis === 'z'
    ? crossCoords.map((c) => {
      const sampleNS = mode === 'dotonbori'
        ? samplePromenadeCenter
        : (baseAvenueX !== null ? (z) => sampleSecondaryAvenueCenter(baseAvenueX, z) : (z) => ({ x: fixedCoord, z }));
      return intersectNSWithEW(sampleNS, c);
    })
    : crossCoords;

  while (cursor < to - 5.5) {
    const nearCross = resolvedCross.find((c) => cursor + 8 > c - 8.2 && cursor < c + 8.2);
    if (nearCross !== undefined) {
      cursor = nearCross + 8.6;
      continue;
    }

    const distToNextCross = resolvedCross
      .filter((c) => c > cursor)
      .reduce((min, c) => Math.min(min, c - 8.2 - cursor), to - cursor);

    if (distToNextCross < 6.0) {
      cursor += distToNextCross + 16.8;
      continue;
    }

    const blockIdx = resolvedCross.filter((c) => c < cursor).length - 1;
    if (blockIdx !== currentBlock) {
      currentBlock = blockIdx;
      lotInBlock = 0;
    }

    const atCorner = resolvedCross.some((c) => Math.abs(cursor - (c + 8.6)) < 2.2 || Math.abs((cursor + 12) - (c - 8.2)) < 3.5);
    let lotW;
    let builderType;
    let slotSpec = null;

    if (mode === 'dotonbori') {
      slotSpec = resolvePromenadeSlot(sideKey, Math.max(0, blockIdx), lotInBlock, atCorner);
      lotW = Math.min(slotSpec.w ?? 10.0, distToNextCross);
      builderType = slotSpec.kind;
      lotInBlock += 1;
    } else if (mode === 'yokocho') {
      if (atCorner && distToNextCross >= 9.2 && rnd() < 0.55) {
        lotW = Math.min(9.4, distToNextCross);
        builderType = 'kissaten';
      } else if (rnd() < 0.54) {
        lotW = Math.min(6.4 + rnd() * 2.0, distToNextCross);
        builderType = 'machiya';
      } else {
        lotW = Math.min(6.8 + rnd() * 2.4, distToNextCross);
        builderType = 'shotengai';
      }
    } else if (allowSuper && distToNextCross >= 17.5 && rnd() < 0.18) {
      lotW = 16.8;
      builderType = 'super';
    } else if (atCorner && distToNextCross >= 13.0 && rnd() < 0.55) {
      lotW = Math.min(13.6, distToNextCross);
      builderType = rnd() < 0.62 ? 'konbini' : 'kissaten';
    } else if (atCorner && distToNextCross >= 9.2 && rnd() < 0.6) {
      lotW = Math.min(9.6, distToNextCross);
      builderType = 'kissaten';
    } else {
      const roll = rnd();
      if (roll < 0.38) {
        lotW = Math.min(6.8 + rnd() * 2.2, distToNextCross);
        builderType = 'machiya';
      } else {
        lotW = Math.min(7.2 + rnd() * 2.8, distToNextCross);
        builderType = 'shotengai';
      }
    }

    const mid = cursor + lotW * 0.5;
    let cx;
    let cz;
    let lotYaw = yaw;
    let lotBaseY = 0;
    let curveStepAdvance = 0;
    let walkYL;
    let walkYR;
    let rampDepth = 0;
    let plinthStyle = 'commercial';
    const hw = (lotW - 0.22) * 0.5;

    if (mode === 'dotonbori') {
      const sideSign = sideKey === 'east' ? 1 : -1;
      const roadX = promenadeCenterX(mid);
      const roadYaw = promenadeYaw(mid);
      const curv = promenadeCurvature(mid);
      const cosR = Math.cos(roadYaw);
      const sinR = Math.sin(roadYaw);
      const offsetAbs = Math.abs(fixedCoord);
      cx = roadX + sideSign * offsetAbs * cosR;
      cz = mid - sideSign * offsetAbs * sinR;
      lotYaw = (sideSign < 0 ? Math.PI * 0.5 : -Math.PI * 0.5) + roadYaw;
      walkYL = samplePromenadeCenter(mid - sideSign * hw).y + 0.20;
      walkYR = samplePromenadeCenter(mid + sideSign * hw).y + 0.20;
      lotBaseY = Math.max(walkYL, walkYR) + 0.26;
      rampDepth = 1.18;
      plinthStyle = 'promenade';
      if (sideSign * curv > 0) {
        curveStepAdvance = lotW * Math.min(0.10, Math.abs(curv) * (offsetAbs + 3.0));
      }
    } else if (axis === 'z' && baseAvenueX !== null) {
      const sideSign = fixedCoord > baseAvenueX ? 1 : -1;
      const roadX = secondaryAvenueX(baseAvenueX, mid);
      const roadYaw = secondaryAvenueYaw(baseAvenueX, mid);
      const offsetAbs = Math.abs(fixedCoord - baseAvenueX);
      cx = roadX + sideSign * offsetAbs * Math.cos(roadYaw);
      cz = mid - sideSign * offsetAbs * Math.sin(roadYaw);
      lotYaw = (sideSign < 0 ? Math.PI * 0.5 : -Math.PI * 0.5) + roadYaw;
      if (cz > HILL.toeZ) {
        const cosL = Math.cos(lotYaw);
        const sinL = Math.sin(lotYaw);
        const zToe = depth * 0.5 + 0.20 + 1.12;
        walkYL = terrainHeightAt(cx - hw * cosL + zToe * sinL, cz + hw * sinL + zToe * cosL) + 0.20;
        walkYR = terrainHeightAt(cx + hw * cosL + zToe * sinL, cz - hw * sinL + zToe * cosL) + 0.20;
        lotBaseY = Math.max(walkYL, walkYR) + 0.24;
        rampDepth = 1.12;
      }
    } else if (axis === 'x' && baseAvenueZ !== null) {
      const sideSign = fixedCoord > baseAvenueZ ? 1 : -1;
      const roadZ = ewAvenueZ(baseAvenueZ, mid);
      const roadAng = ewAvenueAngle(baseAvenueZ, mid);
      const offsetAbs = Math.abs(fixedCoord - baseAvenueZ);
      cx = mid - sideSign * offsetAbs * Math.sin(roadAng);
      cz = roadZ + sideSign * offsetAbs * Math.cos(roadAng);
      lotYaw = (sideSign < 0 ? 0 : Math.PI) - roadAng;
      if (cz > HILL.toeZ && Math.abs(cx - promenadeCenterX(cz)) < 23.6) {
        cursor += lotW + 0.4;
        continue;
      }
      if ([-600, -460, -182, 182, 460, 600].some((ax) => Math.abs(cx - secondaryAvenueX(ax, cz)) < 21.2)) {
        cursor += lotW + 0.4;
        continue;
      }
      if (cz > HILL.toeZ) {
        const cosL = Math.cos(lotYaw);
        const sinL = Math.sin(lotYaw);
        const zToe = depth * 0.5 + 0.20 + 1.12;
        walkYL = terrainHeightAt(cx - hw * cosL + zToe * sinL, cz + hw * sinL + zToe * cosL) + 0.19;
        walkYR = terrainHeightAt(cx + hw * cosL + zToe * sinL, cz - hw * sinL + zToe * cosL) + 0.19;
        const backX = cx - sinL * (depth * 0.5);
        const backZ = cz - cosL * (depth * 0.5);
        const backY = Math.max(terrainHeightAt(backX - hw * cosL, backZ + hw * sinL), terrainHeightAt(backX + hw * cosL, backZ - hw * sinL));
        lotBaseY = Math.max(walkYL, walkYR, backY - 0.55) + 0.24;
        rampDepth = 1.12;
      }
    } else {
      cx = axis === 'z' ? fixedCoord : mid;
      cz = axis === 'z' ? mid : fixedCoord;
      if (cz > HILL.toeZ) {
        if (Math.abs(cx - promenadeCenterX(cz)) < 23.2) {
          cursor += lotW + 0.4;
          continue;
        }
        if ([182, -182, 460, -460].some((ax) => Math.abs(cx - secondaryAvenueX(ax, cz)) < 20.8)) {
          cursor += lotW + 0.4;
          continue;
        }
        const cosL = Math.cos(lotYaw);
        const sinL = Math.sin(lotYaw);
        const zToe = depth * 0.5 + 0.20 + 1.12;
        walkYL = terrainHeightAt(cx - hw * cosL + zToe * sinL, cz + hw * sinL + zToe * cosL) + 0.19;
        walkYR = terrainHeightAt(cx + hw * cosL + zToe * sinL, cz - hw * sinL + zToe * cosL) + 0.19;
        const backZ = cz - cosL * (depth * 0.5);
        const backY = Math.max(terrainHeightAt(cx - hw, backZ), terrainHeightAt(cx + hw, backZ));
        lotBaseY = Math.max(walkYL, walkYR, backY - 0.55) + 0.24;
        rampDepth = 1.12;
      }
    }

    if (!insideAnyPlotPlaza(cx, cz, 5)) {
      const lot = new LotContext(cx, cz, lotYaw, lotBaseY);
      if (cz > HILL.toeZ - 4) {
        addHillsideRetainingBase(lot, mats, {
          w: lotW - 0.22,
          d: depth,
          depthDown: 4.2,
          style: plinthStyle,
          bz: -0.10,
          walkYL,
          walkYR,
          rampDepth,
        });
      }
      _globalSignSeq = (_globalSignSeq + 1) % mats.sleeveSigns.length;
      const signSeed = _globalSignSeq;

      if (builderType === 'flagship') {
        const crownIdx = slotSpec?.crown ?? null;
        const baseStoreys = slotSpec?.storeys ?? 4;
        const stCount = storeyOffset !== 0 ? Math.max(2, Math.min(6, baseStoreys + storeyOffset)) : baseStoreys;
        const aStyle = slotSpec?.archStyle ?? 0;
        const hasTower = (slotSpec?.landmark && slotSpec.landmark !== 'osaka_ohsho' && stCount >= 4)
          || ((aStyle === 3 || aStyle === 4) && (stripSeq % 3 === 0));
        const assignedTowerIdx = hasTower ? (_promTowerSignCursor++) : null;
        const assignedSleeveIdx = (!hasTower && (slotSpec?.landmark || aStyle >= 3) && (stripSeq % 2 === 1))
          ? ((_globalSignSeq = (_globalSignSeq + 1) % mats.sleeveSigns.length)) : null;
        buildDotonboriFlagship(lot, mats, rnd, {
          w: lotW - 0.18,
          d: depth,
          storeys: stCount,
          seq: crownIdx !== null ? crownIdx : stripSeq,
          landmark: slotSpec?.landmark ?? null,
          archStyle: aStyle,
          fasciaIdx: slotSpec?.fasciaIdx ?? null,
          withRooftopCrown: crownIdx !== null,
          posterIdx: slotSpec?.posterIdx ?? null,
          towerIdx: assignedTowerIdx,
          sleeveIdx: assignedSleeveIdx,
        });
        stripSeq += 1;
      } else if (builderType === 'konbini') {
        buildKonbini(lot, mats, rnd, { w: lotW - 0.3, d: depth, twoStorey: rnd() < 0.42, detail });
      } else if (builderType === 'super') {
        buildNeighborhoodSuper(lot, mats, rnd, { w: lotW - 0.4, d: depth + 1.5, detail });
      } else if (builderType === 'kissaten') {
        buildKissatenCorner(lot, mats, rnd, { w: lotW - 0.3, d: depth - 0.6, detail });
      } else if (builderType === 'machiya') {
        buildMachiyaShop(lot, mats, rnd, { w: lotW - 0.25, d: depth - 0.5, detail, signSeed });
      } else {
        const rawStoreys = rnd() < 0.28 ? 2 : (rnd() < 0.72 ? 3 : 4);
        const storeys = storeyOffset !== 0 ? Math.max(2, Math.min(6, rawStoreys + storeyOffset)) : rawStoreys;
        buildShotengaiBuilding(lot, mats, rnd, { w: lotW - 0.25, d: depth, storeys, detail, signSeed });
      }
      if (mode === 'yokocho') {
        const frontZ = depth * 0.5 + 0.32;
        addChochinRow(lot, mats, {
          x0: -lotW * 0.34,
          x1: lotW * 0.34,
          y: 2.96,
          z: frontZ,
          count: Math.max(2, Math.round(lotW / 2.6)),
          red: rnd() < 0.58,
          rich: detail,
          seed: signSeed + 1,
          tall: true,
        });
        if (rnd() < 0.68) {
          _globalSignSeq = (_globalSignSeq + 1) % mats.sleeveSigns.length;
          addSleeveSign(lot, mats, _globalSignSeq, { x: lotW * 0.38, y: 4.45, z: frontZ - 0.1 });
        }
      }
    }

    cursor += lotW + curveStepAdvance + (mode === 'dotonbori' ? 0.18 : 0.3 + rnd() * 0.35);
  }
}

/**
 * Dynamically clamps an E-W residential strip `[x0, x1]` at `z` so terraced house lots
 * stay cleanly outside the winding Shotengai & curving secondary N-S avenues!
 */
function clampResidentialSpanAtZ(x0, x1, z, nsAvenueXs = [-600, -460, -182, 182, 460, 600]) {
  let a = x0;
  let b = x1;
  const mid = (x0 + x1) * 0.5;
  if (z > HILL.toeZ) {
    const promX = promenadeCenterX(z);
    const promClear = Math.max(23.2, STREET.road + STREET.walk + 16.1);
    if (mid < promX) {
      b = Math.min(b, promX - promClear);
    } else {
      a = Math.max(a, promX + promClear);
    }
  }

  for (const baseAx of nsAvenueXs) {
    const sx = secondaryAvenueX(baseAx, z);
    const hasComm = (Math.abs(baseAx) === 182 && z > -355 && z < 590)
      || (Math.abs(baseAx) === 460 && z > 145 && z < 525);
    const clear = hasComm ? 21.0 : 8.2;
    if (mid < sx) {
      b = Math.min(b, sx - clear);
    } else {
      a = Math.max(a, sx + clear);
    }
  }
  return [a, b];
}

function placeTerracedIkkodate(mats, rnd, cx, cz, yaw, lotW, lotD, laneZ) {
  let baseY = 0;
  let retainDepth = 0;
  let walkYL;
  let walkYR;
  if (cz > HILL.toeZ) {
    const hw = (lotW - 0.18) * 0.5;
    const hd = lotD * 0.5;
    const cosL = Math.cos(yaw);
    const sinL = Math.sin(yaw);
    const zToe = hd - 0.06 + 0.80;
    walkYL = terrainHeightAt(cx - hw * cosL + zToe * sinL, cz + hw * sinL + zToe * cosL) + 0.07;
    walkYR = terrainHeightAt(cx + hw * cosL + zToe * sinL, cz - hw * sinL + zToe * cosL) + 0.07;
    const yCorners = [
      terrainHeightAt(cx - hw, cz - hd),
      terrainHeightAt(cx + hw, cz - hd),
      terrainHeightAt(cx - hw, cz + hd),
      terrainHeightAt(cx + hw, cz + hd),
    ];
    const minY = Math.min(...yCorners);
    const maxY = Math.max(...yCorners);
    baseY = Math.max(walkYL + 0.28, walkYR + 0.28, maxY - 0.22);
    retainDepth = Math.max(1.45, baseY - minY + 1.05);
  }

  const dist = Math.hypot(cx, cz - 310);
  const tier = dist < 260 ? 2 : (dist < 460 ? 1 : 0);
  const lot = new LotContext(cx, cz, yaw, baseY);
  if (retainDepth > 0) {
    addHillsideRetainingBase(lot, mats, {
      w: lotW,
      d: lotD,
      depthDown: retainDepth,
      style: 'residential',
      walkYL,
      walkYR,
      rampDepth: Math.abs(cz - laneZ) > 1.0 ? 0.80 : 0,
    });
  }
  buildRandomIkkodate(lot, mats, rnd, { lotW, lotD, tier });
}

/**
 * Builds a Japanese neighborhood pocket green space (小绿地 / 児童公園) on a
 * hillside-terraced or lowland residential lot or leftover curved-road wedge.
 */
function placePocketGreenSpace(mats, rnd, cx, cz, yaw, lotW, lotD, laneZ, lampSpots = null) {
  if (lotW < 3.2 || lotD < 3.5) return;
  let baseY = 0;
  let retainDepth = 0;
  let walkYL;
  let walkYR;
  if (cz > HILL.toeZ) {
    const hw = (lotW - 0.18) * 0.5;
    const hd = lotD * 0.5;
    const cosL = Math.cos(yaw);
    const sinL = Math.sin(yaw);
    const zToe = hd - 0.06 + 0.80;
    walkYL = terrainHeightAt(cx - hw * cosL + zToe * sinL, cz + hw * sinL + zToe * cosL) + 0.07;
    walkYR = terrainHeightAt(cx + hw * cosL + zToe * sinL, cz - hw * sinL + zToe * cosL) + 0.07;
    const yCorners = [
      terrainHeightAt(cx - hw, cz - hd),
      terrainHeightAt(cx + hw, cz - hd),
      terrainHeightAt(cx - hw, cz + hd),
      terrainHeightAt(cx + hw, cz + hd),
    ];
    const minY = Math.min(...yCorners);
    const maxY = Math.max(...yCorners);
    baseY = Math.max(walkYL + 0.24, walkYR + 0.24, maxY - 0.22);
    retainDepth = Math.max(1.35, baseY - minY + 0.95);
  }

  const lot = new LotContext(cx, cz, yaw, baseY);
  if (retainDepth > 0) {
    addHillsideRetainingBase(lot, mats, {
      w: lotW,
      d: lotD,
      depthDown: retainDepth,
      style: 'residential',
      walkYL,
      walkYR,
      rampDepth: Math.abs(cz - laneZ) > 1.0 ? 0.80 : 0,
    });
  }

  const w = lotW - 0.28;
  const d = lotD - 0.28;
  // Low stone curb + non-overlapping lush green lawn bed
  lot.addBox(mats.concrete, w, 0.16, d, 0, 0.08, 0);
  lot.addBox(mats.parkGrass, w - 0.36, 0.08, d - 0.36, 0, 0.21, 0);

  // Clipped perimeter hedges along back & sides (street-facing +Z side stays open)
  lot.addBox(mats.hedge, w - 0.55, 0.72, 0.46, 0, 0.52, -d * 0.5 + 0.38);
  if (w >= 4.4) {
    lot.addBox(mats.hedge, 0.42, 0.68, d * 0.62, -w * 0.5 + 0.34, 0.50, -d * 0.12);
    lot.addBox(mats.hedge, 0.42, 0.68, d * 0.62, w * 0.5 - 0.34, 0.50, -d * 0.12);
  }

  // Seasonal flowerbed strips along the sunny front edge
  const flowerMat = mats.flowers[Math.floor(rnd() * mats.flowers.length)];
  const bedW = Math.min(w * 0.34, 2.8);
  if (w >= 5.2) {
    lot.addBox(mats.hedge, bedW, 0.30, 0.62, -w * 0.27, 0.34, d * 0.5 - 0.58);
    lot.addBox(flowerMat, bedW - 0.22, 0.14, 0.46, -w * 0.27, 0.52, d * 0.5 - 0.58);
    lot.addBox(mats.hedge, bedW, 0.30, 0.62, w * 0.27, 0.34, d * 0.5 - 0.58);
    lot.addBox(flowerMat, bedW - 0.22, 0.14, 0.46, w * 0.27, 0.52, d * 0.5 - 0.58);
  } else {
    lot.addBox(flowerMat, w - 0.85, 0.18, 0.48, 0, 0.28, d * 0.5 - 0.52);
  }

  // Pocket park footpath, wooden bench & warm bollard lamp on fuller lots
  if (w >= 6.8 && d >= 6.5) {
    lot.addBox(mats.sidewalk, 1.55, 0.05, d * 0.66, 0, 0.21, d * 0.14);
    // Park bench
    lot.addBox(mats.woodWarm, 1.65, 0.07, 0.46, 1.45, 0.58, 0.35);
    lot.addBox(mats.woodWarm, 1.65, 0.38, 0.06, 1.45, 0.82, 0.14);
    lot.addBox(mats.darkMetal, 0.08, 0.42, 0.42, 0.78, 0.36, 0.35);
    lot.addBox(mats.darkMetal, 0.08, 0.42, 0.42, 2.12, 0.36, 0.35);
    // Low warm garden bollard lamp
    lot.addBox(mats.darkMetal, 0.12, 0.92, 0.12, -1.15, 0.64, d * 0.22);
    lot.addBox(mats.terraceLampGlow, 0.14, 0.20, 0.14, -1.15, 1.06, d * 0.22);
    if (lampSpots) {
      const cosL = Math.cos(yaw);
      const sinL = Math.sin(yaw);
      const lx = -1.15;
      const lz = d * 0.22;
      const wx = cx + lx * cosL + lz * sinL;
      const wz = cz - lx * sinL + lz * cosL;
      lampSpots.push({ x: wx, y: baseY + 1.75, z: wz, groundY: baseY + 0.20, radius: 11 });
    }
  }

  // 1–3 neighborhood trees (zelkova leafy, maple autumn, or pine)
  const treeCount = w >= 8.5 ? 3 : (w >= 5.2 ? 2 : 1);
  const styles = ['leafy', 'autumn', 'pine'];
  for (let ti = 0; ti < treeCount; ti++) {
    const tx = treeCount === 1 ? 0 : (-w * 0.28 + (w * 0.56 * ti) / (treeCount - 1));
    const tz = -d * 0.16 + ((ti % 2) * 0.16 - 0.08) * d;
    const scale = (w < 5.0 ? 0.72 : 0.88) + rnd() * 0.28;
    const style = styles[Math.floor(rnd() * styles.length)];
    addGardenTree(lot, mats, tx, tz, scale, style, true);
  }
}

function buildTerracedResidentialLot(mats, cx, cz, yaw, lotW, lotD, laneZ) {
  let baseY = terrainHeightAt(cx, cz) + 0.04;
  let retainDepth = 0;
  let walkYL = null;
  let walkYR = null;
  if (cz > HILL.toeZ) {
    const hw = (lotW - 0.18) * 0.5;
    const hd = lotD * 0.5;
    const cosL = Math.cos(yaw);
    const sinL = Math.sin(yaw);
    const zToe = hd - 0.06 + 0.80;
    walkYL = terrainHeightAt(cx - hw * cosL + zToe * sinL, cz + hw * sinL + zToe * cosL) + 0.07;
    walkYR = terrainHeightAt(cx + hw * cosL + zToe * sinL, cz - hw * sinL + zToe * cosL) + 0.07;
    const yCorners = [
      terrainHeightAt(cx - hw, cz - hd),
      terrainHeightAt(cx + hw, cz - hd),
      terrainHeightAt(cx - hw, cz + hd),
      terrainHeightAt(cx + hw, cz + hd),
    ];
    const minY = Math.min(...yCorners);
    const maxY = Math.max(...yCorners);
    baseY = Math.max(walkYL + 0.24, walkYR + 0.24, maxY - 0.22);
    retainDepth = Math.max(1.35, baseY - minY + 0.95);
  }
  const lot = new LotContext(cx, cz, yaw, baseY);
  if (retainDepth > 0) {
    addHillsideRetainingBase(lot, mats, {
      w: lotW,
      d: lotD,
      depthDown: retainDepth,
      style: 'residential',
      walkYL,
      walkYR,
      rampDepth: Math.abs(cz - laneZ) > 1.0 ? 0.80 : 0,
    });
  }
  lot.addBox(mats.lotPad, lotW - 0.22, 0.12, lotD - 0.22, 0, 0.06, 0);
  return lot;
}

function placeTerracedMansion(mats, rnd, cx, cz, yaw, lotW, lotD, laneZ, storeys = 6, signSeed = 0) {
  if (insidePcgExclusionZone(cx, cz, Math.max(lotW, lotD) * 0.5 + 1.5)) return;
  const lot = buildTerracedResidentialLot(mats, cx, cz, yaw, lotW, lotD, laneZ);
  buildJapaneseMansion(lot, mats, rnd, { w: lotW - 0.3, d: lotD - 0.3, storeys, signSeed });
}

function placeTerracedParkingLot(mats, rnd, cx, cz, yaw, lotW, lotD, laneZ, signSeed = 0) {
  if (insidePcgExclusionZone(cx, cz, Math.max(lotW, lotD) * 0.5 + 1.5)) return;
  const lot = buildTerracedResidentialLot(mats, cx, cz, yaw, lotW, lotD, laneZ);
  buildMonthlyParkingLot(lot, mats, rnd, { w: lotW - 0.3, d: lotD - 0.3, signSeed, surfaceY: 0.12 });
}

let _resSpecialSeed = 1;

/**
 * Subdivides a superblock `[x0..x1] x [z0..z1]` into bold S-curving East-West
 * residential lanes, stepped Japanese *hinadan* detached-house terraces,
 * 5–7F Japanese mid-rise mansions (`中層マンション`), monthly asphalt parking lots (`月極駐車場`),
 * and neighborhood pocket green spaces (小绿地) filling gaps and green corners.
 */
function populateIkkodateBlock(mats, rnd, {
  x0,
  x1,
  z0,
  z1,
  baseZ0 = null,
  baseZ1 = null,
  lampSpots = null,
  resCfg = null,
  nsAvenueXs = [-600, -460, -182, 182, 460, 600],
}) {
  if (x1 - x0 < 10 || z1 - z0 < 12) return;

  const lanePitch = resCfg?.lanePitch ?? 28.5;
  const parkProbDouble = resCfg?.pocketParkProb ?? 0.14;
  const parkProbSingle = parkProbDouble === 0.14 ? 0.22 : Math.min(0.85, parkProbDouble * (0.22 / 0.14));
  const lotWMin = resCfg?.lotWidthMin ?? 9.6;
  const lotWSpan = resCfg?.lotWidthSpan ?? 3.0;
  const lotWMinSingle = lotWMin === 9.6 ? 9.8 : lotWMin + 0.2;
  const lotWSpanSingle = lotWSpan === 3.0 ? 2.8 : Math.max(0.5, lotWSpan - 0.2);
  const isInnerShotengaiFrame = Math.abs(x0) < 180 && Math.abs(x1) < 180;

  const strips = Math.max(1, Math.round((z1 - z0) / lanePitch));
  const stripDepth = (z1 - z0) / strips;

  // Expand raw search bounds so curved N-S avenues (+/-26 m swing) clamp cleanly
  // to the actual curved road edge instead of leaving bare grey gaps.
  const searchX0 = x0 - 30;
  const searchX1 = x1 + 30;
  for (let s = 0; s < strips; s++) {
    const sz0 = z0 + s * stripDepth;
    const sz1 = sz0 + stripDepth;
    const laneBaseZ = (sz0 + sz1) * 0.5;
    const frac = (s + 0.5) / strips;
    const [sx0, sx1] = clampResidentialSpanAtZ(searchX0, searchX1, laneBaseZ, nsAvenueXs);
    if (sx1 - sx0 < 10) continue;

    // Inherit the sweeping S-curve of bounding E-W avenues + crisp local S-bend inside the block
    const spanX = Math.max(1, sx1 - sx0);
    const sSign = ((s + Math.round((x0 + x1) * 0.01)) % 2 === 0) ? 1 : -1;
    const localAmp = Math.min(4.6, Math.max(1.8, (stripDepth - 18) * 0.42));
    const laneZFn = (x) => {
      let off = 0;
      if (baseZ0 !== null && baseZ1 !== null) {
        const d0 = ewAvenueZ(baseZ0, x) - baseZ0;
        const d1 = ewAvenueZ(baseZ1, x) - baseZ1;
        off = d0 * (1 - frac) + d1 * frac;
      }
      const u = Math.max(0, Math.min(1, (x - sx0) / spanX));
      const env = Math.sin(u * Math.PI);
      return laneBaseZ + off + sSign * env * localAmp * Math.sin(u * Math.PI * 2.0);
    };

    if (stripDepth >= 22) {
      if (!insideAnyPlotPlaza((sx0 + sx1) * 0.5, laneZFn((sx0 + sx1) * 0.5), 2)) {
        addResidentialLaneEW(mats, laneZFn, sx0 + 0.5, sx1 - 0.5);
        // Orange convex traffic mirrors (`カーブミラー`) where local residential lanes meet avenues
        for (const [endX, dirSign] of [[sx0 + 1.8, 1], [sx1 - 1.8, -1]]) {
          const mc = sampleCurveEW(laneZFn, endX);
          const mx = mc.x - mc.tz * 2.35;
          const mz = mc.z + mc.tx * 2.35;
          if (Math.hypot(mx, mz - 300) < 380 && !insideAnyPlotPlaza(mx, mz, 5)) {
            addConvexCurveMirror(mats, mx, mz, terrainHeightAt(mx, mz) + 0.06, (dirSign > 0 ? Math.PI * 0.5 : -Math.PI * 0.5) - mc.angle, 0.38 * dirSign);
          }
        }

        let lampIdx = 0;
        for (let lx = sx0 + 14; lx < sx1 - 12; lx += 28) {
          const c = sampleCurveEW(laneZFn, lx);
          if (insideAnyPlotPlaza(c.x, c.z, 4)) continue;
          const side = (lampIdx++ % 2 === 0) ? 1 : -1;
          const nx = -c.tz;
          const nz = c.tx;
          const px = c.x + side * 2.22 * nx;
          const pz = c.z + side * 2.22 * nz;
          const gy = terrainHeightAt(px, pz);
          const lampLot = new LotContext(px, pz, -c.angle, gy);
          lampLot.addBox(mats.darkMetal, 0.09, 4.4, 0.09, 0, 1.90, 0);
          lampLot.addBox(mats.darkMetal, 0.08, 0.08, 0.65, 0, 4.05, -side * 0.32);
          lampLot.addBox(mats.warmLamp, 0.24, 0.14, 0.36, 0, 3.98, -side * 0.58);
          const poolX = px - side * 0.5 * nx;
          const poolZ = pz - side * 0.5 * nz;
          const poolGround = terrainHeightAt(poolX, poolZ);
          if (lampSpots) {
            lampSpots.push({ x: poolX, y: gy + 4.0, z: poolZ, groundY: poolGround, radius: 17 });
          }
        }
      }

      const lotD = Math.min(12.0, (stripDepth - 6.2) * 0.5);
      const rowDefs = [
        { sideSign: -1, baseYaw: 0 },
        { sideSign: 1, baseYaw: Math.PI },
      ];

      let innerPoleIdx = 0;
      const lanePoles = [];
      for (let px = sx0 + 12; px < sx1 - 10; px += 48) {
        const c = sampleCurveEW(laneZFn, px);
        const pz = c.z + 2.25 * c.tx;
        const ppx = c.x - 2.25 * c.tz;
        if (Math.hypot(ppx, pz - 300) < 340 && !insideAnyPlotPlaza(ppx, pz, 4)) {
          const py = terrainHeightAt(ppx, pz);
          const pYaw = Math.PI * 0.5 - c.angle;
          addUtilityPole(mats, ppx, pz, rnd() < 0.32, 0, 1, innerPoleIdx, py, pYaw, innerPoleIdx % 2 === 0);
          lanePoles.push({ x: ppx, y: py, z: pz, yaw: pYaw });
          innerPoleIdx++;
        }
      }
      for (let i = 0; i < lanePoles.length - 1; i++) {
        const A = lanePoles[i];
        const B = lanePoles[i + 1];
        const span = Math.hypot(B.x - A.x, B.z - A.z);
        if (span < 62) {
          mats.wire.add(wireGeometry([A.x, A.y + 8.95, A.z], [B.x, B.y + 8.95, B.z], span * 0.018, 0.018));
          mats.wire.add(wireGeometry([A.x, A.y + 6.88, A.z], [B.x, B.y + 6.88, B.z], span * 0.022, 0.016));
        }
      }

      for (const row of rowDefs) {
        const offAbs = 2.75 + lotD * 0.5;
        let lx = sx0 + 0.8;
        let lastWasSpecial = false;
        while (lx < sx1 - 3.6) {
          const rem = sx1 - 0.8 - lx;
          if (rem < 8.0) {
            // Turn leftover curved-road end wedge into a pocket green space (小绿地)
            if (rem >= 3.6) {
              const midX = lx + rem * 0.5;
              const c = sampleCurveEW(laneZFn, midX);
              const cx = c.x - row.sideSign * offAbs * c.tz;
              const cz = c.z + row.sideSign * offAbs * c.tx;
              const [rx0, rx1] = clampResidentialSpanAtZ(searchX0, searchX1, cz, nsAvenueXs);
              const availW = Math.min(rem, (rx1 - 0.4) - (rx0 + 0.4));
              if (availW >= 3.4 && cx - availW * 0.5 >= rx0 + 0.3 && cx + availW * 0.5 <= rx1 - 0.3 && !insideAnyPlotPlaza(cx, cz, 5)) {
                placePocketGreenSpace(mats, rnd, cx, cz, row.baseYaw - c.angle, availW, lotD, c.z, lampSpots);
              }
            }
            break;
          }

          // Mix 5–7F mid-rise Mansions (`中層マンション`), `月極駐車場`, pocket parks, and terraced Ikkodate
          const mansionProb = isInnerShotengaiFrame ? 0.16 : 0.08;
          const wantMansion = !lastWasSpecial && rem >= 16.5 && lotD >= 10.2 && rnd() < mansionProb;
          const wantParking = !wantMansion && !lastWasSpecial && rem >= 14.2 && lotD >= 9.6 && rnd() < 0.09;
          const lotW = wantMansion
            ? Math.min(16.0 + rnd() * 2.8, rem)
            : wantParking
              ? Math.min(13.8 + rnd() * 2.2, rem)
              : Math.min(lotWMin + rnd() * lotWSpan, rem);

          const midX = lx + lotW * 0.5;
          const c = sampleCurveEW(laneZFn, midX);
          const cx = c.x - row.sideSign * offAbs * c.tz;
          const cz = c.z + row.sideSign * offAbs * c.tx;
          const [rx0, rx1] = clampResidentialSpanAtZ(searchX0, searchX1, cz, nsAvenueXs);
          if (cx - lotW * 0.5 >= rx0 + 0.4 && cx + lotW * 0.5 <= rx1 - 0.4 && !insideAnyPlotPlaza(cx, cz, wantMansion ? 12 : 5)) {
            if (wantMansion) {
              const storeys = 5 + Math.floor(rnd() * 3);
              placeTerracedMansion(mats, rnd, cx, cz, row.baseYaw - c.angle, lotW, lotD, c.z, storeys, _resSpecialSeed++);
              lastWasSpecial = true;
            } else if (wantParking) {
              placeTerracedParkingLot(mats, rnd, cx, cz, row.baseYaw - c.angle, lotW, lotD, c.z, _resSpecialSeed++);
              lastWasSpecial = true;
            } else if (!lastWasSpecial && rnd() < parkProbDouble) {
              placePocketGreenSpace(mats, rnd, cx, cz, row.baseYaw - c.angle, lotW, lotD, c.z, lampSpots);
              lastWasSpecial = true;
            } else {
              placeTerracedIkkodate(mats, rnd, cx, cz, row.baseYaw - c.angle, lotW, lotD, c.z);
              lastWasSpecial = false;
            }
          } else {
            // Leftover triangle next to curving N-S avenue -> pocket green wedge!
            const clipL = Math.max(lx, rx0 + 0.4);
            const clipR = Math.min(lx + lotW, rx1 - 0.4);
            const wedgeW = clipR - clipL;
            if (wedgeW >= 3.4) {
              const wx = (clipL + clipR) * 0.5;
              const wc = sampleCurveEW(laneZFn, wx);
              const wcx = wc.x - row.sideSign * offAbs * wc.tz;
              const wcz = wc.z + row.sideSign * offAbs * wc.tx;
              if (!insideAnyPlotPlaza(wcx, wcz, 5)) {
                placePocketGreenSpace(mats, rnd, wcx, wcz, row.baseYaw - wc.angle, wedgeW, lotD, wc.z, lampSpots);
              }
            }
          }
          lx += lotW + 0.35;
        }
      }
    } else {
      const lotD = Math.min(12.6, stripDepth - 1.4);
      let lx = sx0 + 0.8;
      let lastWasPark = false;
      while (lx < sx1 - 3.6) {
        const rem = sx1 - 0.8 - lx;
        if (rem < 8.0) {
          if (rem >= 3.6) {
            const midX = lx + rem * 0.5;
            const c = sampleCurveEW(laneZFn, midX);
            const [rx0, rx1] = clampResidentialSpanAtZ(searchX0, searchX1, c.z, nsAvenueXs);
            if (midX - rem * 0.5 >= rx0 + 0.3 && midX + rem * 0.5 <= rx1 - 0.3 && !insideAnyPlotPlaza(midX, c.z, 5)) {
              placePocketGreenSpace(mats, rnd, midX, c.z, -c.angle, rem, lotD, c.z, lampSpots);
            }
          }
          break;
        }
        const lotW = Math.min(lotWMinSingle + rnd() * lotWSpanSingle, rem);
        const midX = lx + lotW * 0.5;
        const c = sampleCurveEW(laneZFn, midX);
        const [rx0, rx1] = clampResidentialSpanAtZ(searchX0, searchX1, c.z, nsAvenueXs);
        if (midX - lotW * 0.5 >= rx0 + 0.4 && midX + lotW * 0.5 <= rx1 - 0.4 && !insideAnyPlotPlaza(midX, c.z, 5)) {
          if (!lastWasPark && rnd() < parkProbSingle) {
            placePocketGreenSpace(mats, rnd, midX, c.z, -c.angle, lotW, lotD, c.z, lampSpots);
            lastWasPark = true;
          } else {
            placeTerracedIkkodate(mats, rnd, midX, c.z, -c.angle, lotW, lotD, c.z);
            lastWasPark = false;
          }
        }
        lx += lotW + 0.35;
      }
    }
  }
}

// ------------------------------------------------------------------ cleanup helper

const _DISPOSE_TEX_KEYS = ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'alphaMap'];

function disposeMaterial(mat, disposedMats, disposedTexs) {
  if (!mat || disposedMats.has(mat)) return;
  disposedMats.add(mat);
  for (const key of _DISPOSE_TEX_KEYS) {
    const tex = mat[key];
    if (tex && !disposedTexs.has(tex)) {
      disposedTexs.add(tex);
      tex.dispose();
    }
  }
  mat.dispose();
}

export function disposeStreet(scene, streetGroup) {
  if (!streetGroup) return;
  const disposedMats = new Set();
  const disposedTexs = new Set();

  const ground = streetGroup.userData?.ground;
  if (ground) {
    scene.remove(ground);
    ground.geometry?.dispose();
    disposeMaterial(ground.material, disposedMats, disposedTexs);
  }

  const mats = streetGroup.userData?.mats;
  if (mats) {
    for (const val of Object.values(mats)) {
      if (Array.isArray(val)) {
        val.forEach((b) => disposeMaterial(b?.material, disposedMats, disposedTexs));
      } else if (val?.material) {
        disposeMaterial(val.material, disposedMats, disposedTexs);
      }
    }
  }

  streetGroup.traverse((obj) => {
    if (obj.geometry) obj.geometry.dispose();
    if (obj.material) {
      const list = Array.isArray(obj.material) ? obj.material : [obj.material];
      list.forEach((m) => disposeMaterial(m, disposedMats, disposedTexs));
    }
  });
  scene.remove(streetGroup);
}

// ------------------------------------------------------------------ spatial frustum, occlusion & 3-tier LOD culling

const _cullProjMat = new THREE.Matrix4();
const _cullFrustum = new THREE.Frustum();
const _RIDGE_FRACS = [0.22, 0.36, 0.50, 0.64, 0.78];

function pointToBoxDistSq(px, py, pz, box3) {
  const dx = px < box3.min.x ? box3.min.x - px : (px > box3.max.x ? px - box3.max.x : 0);
  const dy = py < box3.min.y ? box3.min.y - py : (py > box3.max.y ? py - box3.max.y : 0);
  const dz = pz < box3.min.z ? box3.min.z - pz : (pz > box3.max.z ? pz - box3.max.z : 0);
  return dx * dx + dy * dy + dz * dz;
}

function segmentHitsAABB(ax, ay, az, bx, by, bz, occ) {
  let tMin = 0.0;
  let tMax = 0.985; // strictly before target point
  const dx = bx - ax;
  const dy = by - ay;
  const dz = bz - az;

  if (Math.abs(dx) < 1e-6) {
    if (ax < occ.min.x || ax > occ.max.x) return false;
  } else {
    const inv = 1.0 / dx;
    let t1 = (occ.min.x - ax) * inv;
    let t2 = (occ.max.x - ax) * inv;
    if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
    if (t1 > tMin) tMin = t1;
    if (t2 < tMax) tMax = t2;
    if (tMin > tMax) return false;
  }
  if (Math.abs(dy) < 1e-6) {
    if (ay < occ.min.y || ay > occ.max.y) return false;
  } else {
    const inv = 1.0 / dy;
    let t1 = (occ.min.y - ay) * inv;
    let t2 = (occ.max.y - ay) * inv;
    if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
    if (t1 > tMin) tMin = t1;
    if (t2 < tMax) tMax = t2;
    if (tMin > tMax) return false;
  }
  if (Math.abs(dz) < 1e-6) {
    if (az < occ.min.z || az > occ.max.z) return false;
  } else {
    const inv = 1.0 / dz;
    let t1 = (occ.min.z - az) * inv;
    let t2 = (occ.max.z - az) * inv;
    if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
    if (t1 > tMin) tMin = t1;
    if (t2 < tMax) tMax = t2;
    if (tMin > tMax) return false;
  }
  return tMax > 0.015 && tMin <= tMax;
}

/**
 * Conservative hillside terrain ridge occlusion:
 * Returns true ONLY if all 5 upper envelope points of `box3` lie strictly below an intervening hillside ridge.
 */
function isOccludedByTerrainRidge(ex, ey, ez, box3) {
  if (ey > HILL.peakY + 22) return false;
  const topY = box3.max.y + 1.0;
  const mx = (box3.min.x + box3.max.x) * 0.5;
  const mz = (box3.min.z + box3.max.z) * 0.5;
  const targets = [
    [box3.min.x, box3.min.z],
    [box3.max.x, box3.min.z],
    [box3.min.x, box3.max.z],
    [box3.max.x, box3.max.z],
    [mx, mz],
  ];
  for (let i = 0; i < 5; i++) {
    const tx = targets[i][0];
    const tz = targets[i][1];
    let rayBlocked = false;
    for (let k = 0; k < _RIDGE_FRACS.length; k++) {
      const u = _RIDGE_FRACS[k];
      const sx = ex + (tx - ex) * u;
      const sz = ez + (tz - ez) * u;
      // Only sample strictly outside the target chunk's XZ footprint
      if (sx >= box3.min.x - 2 && sx <= box3.max.x + 2 && sz >= box3.min.z - 2 && sz <= box3.max.z + 2) continue;
      if (sz <= HILL.toeZ + 4) continue;
      const rayY = ey + (topY - ey) * u;
      if (terrainHeightAt(sx, sz) - 0.95 > rayY) {
        rayBlocked = true;
        break;
      }
    }
    if (!rayBlocked) return false;
  }
  return true;
}

/**
 * Conservative convex AABB occlusion against solid opaque Hero-Tower cores:
 * By convexity, if all 8 corners of `box3` are intercepted by the SAME solid convex occluder box `occ`,
 * then 100% of `box3` lies inside `occ`'s occlusion shadow cone.
 */
function isOccludedByHeroBoxes(ex, ey, ez, box3, chunkDistSq, occluderBoxes) {
  if (!occluderBoxes || !occluderBoxes.length) return false;
  for (let o = 0; o < occluderBoxes.length; o++) {
    const occ = occluderBoxes[o];
    // Camera inside or too close to occluder, or chunk not strictly behind occluder
    const occDistSq = pointToBoxDistSq(ex, ey, ez, occ);
    if (occDistSq < 4.0 || occDistSq >= chunkDistSq) continue;

    let allHit = true;
    for (let ix = 0; ix < 2 && allHit; ix++) {
      const cx = ix === 0 ? box3.min.x : box3.max.x;
      for (let iy = 0; iy < 2 && allHit; iy++) {
        const cy = iy === 0 ? box3.min.y : box3.max.y;
        for (let iz = 0; iz < 2; iz++) {
          const cz = iz === 0 ? box3.min.z : box3.max.z;
          if (!segmentHitsAABB(ex, ey, ez, cx, cy, cz, occ)) {
            allHit = false;
            break;
          }
        }
      }
    }
    if (allHit) return true;
  }
  return false;
}

/**
 * Hierarchical O(chunks) frustum + hillside/hero-building occlusion + 3-tier additive LOD culler:
 * - Tier 0 (`__t0`, Core Hulls + Roofs + Lit Windows + Fascias + Radio Towers): always visible in frustum.
 * - Tier 1 (`__t1`, Mid Architecture + Balconies + Cars + Tree Crowns): visible within `tier1Dist` (220 m).
 * - Tier 2 (`__t2`, Micro Props + Window Jambs + Gutters + AC + Wires + Car Wheels): visible within `tier2Dist` (95 m).
 */
export function updateStreetCulling(streetGroup, camera, opts = false) {
  const chunks = streetGroup?.userData?.chunks;
  if (!chunks || !chunks.length || !camera) return null;

  const isObj = typeof opts === 'object' && opts !== null;
  const keepAllVisible = isObj ? Boolean(opts.keepAllVisible) : Boolean(opts);
  const shadowBakeTier0 = isObj ? Boolean(opts.shadowBakeTier0) : false;
  const occluderBoxes = isObj ? (opts.occluderBoxes ?? null) : null;
  const tier1Dist = isObj && opts.tier1Dist !== undefined ? opts.tier1Dist : TIER1_MAX_DIST;
  const tier2Dist = isObj && opts.tier2Dist !== undefined ? opts.tier2Dist : TIER2_MAX_DIST;
  const wideTiers = streetGroup.userData?.wideTierGroups;

  if (keepAllVisible) {
    for (let i = 0; i < chunks.length; i++) {
      const cg = chunks[i];
      cg.visible = true;
      const tg = cg.userData.tierGroups;
      if (tg) {
        if (tg[0]) tg[0].visible = true;
        if (tg[1]) tg[1].visible = true;
        if (tg[2]) tg[2].visible = true;
      }
    }
    if (wideTiers) {
      for (let t = 0; t <= 2; t++) if (wideTiers[t]) wideTiers[t].visible = true;
    }
    const stats = {
      totalChunks: chunks.length,
      visibleChunks: chunks.length,
      occludedChunks: 0,
      tier1Active: chunks.length,
      tier2Active: chunks.length,
    };
    streetGroup.userData.cullStats = stats;
    return stats;
  }

  if (wideTiers && wideTiers[0]) wideTiers[0].visible = true;

  camera.updateMatrixWorld();
  _cullProjMat.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
  _cullFrustum.setFromProjectionMatrix(_cullProjMat);
  const ex = camera.position.x;
  const ey = camera.position.y;
  const ez = camera.position.z;
  const t1Sq = tier1Dist * tier1Dist;
  const t2Sq = tier2Dist * tier2Dist;

  let visibleChunks = 0;
  let occludedChunks = 0;
  let tier1Active = 0;
  let tier2Active = 0;

  for (let i = 0; i < chunks.length; i++) {
    const chunk = chunks[i];
    const box3 = chunk.userData.boundingBox;
    const tg = chunk.userData.tierGroups;
    if (!box3 || box3.isEmpty()) {
      chunk.visible = true;
      visibleChunks += 1;
      continue;
    }
    const keepChunkT0 = shadowBakeTier0 && Boolean(tg && tg[0] && tg[0].children.length > 0);
    if (!_cullFrustum.intersectsBox(box3)) {
      if (keepChunkT0) {
        chunk.visible = true;
        tg[0].visible = true;
        if (tg[1]) tg[1].visible = false;
        if (tg[2]) tg[2].visible = false;
      } else {
        chunk.visible = false;
      }
      continue;
    }

    const distSq = pointToBoxDistSq(ex, ey, ez, box3);
    // Conservative terrain ridge + solid hero-tower occlusion test for chunks beyond 75 m
    if (distSq > 75.0 * 75.0) {
      if (isOccludedByTerrainRidge(ex, ey, ez, box3) || isOccludedByHeroBoxes(ex, ey, ez, box3, distSq, occluderBoxes)) {
        if (keepChunkT0) {
          chunk.visible = true;
          tg[0].visible = true;
          if (tg[1]) tg[1].visible = false;
          if (tg[2]) tg[2].visible = false;
        } else {
          chunk.visible = false;
        }
        occludedChunks += 1;
        continue;
      }
    }

    chunk.visible = true;
    visibleChunks += 1;
    if (tg) {
      if (tg[0]) tg[0].visible = true;
      const showT1 = distSq <= t1Sq;
      const showT2 = distSq <= t2Sq;
      if (tg[1]) tg[1].visible = showT1;
      if (tg[2]) tg[2].visible = showT2;
      if (showT1) tier1Active += 1;
      if (showT2) tier2Active += 1;
    }
  }

  const stats = { totalChunks: chunks.length, visibleChunks, occludedChunks, tier1Active, tier2Active };
  streetGroup.userData.cullStats = stats;
  return stats;
}

// ------------------------------------------------------------------ main town builder

export function buildStreet(scene, {
  carMode = 'instanced',
  spec = null,
  chunkSize = DEFAULT_WEB_CHUNK_SIZE,
  maxTier = 2,
} = {}) {
  const activeSpec = spec ? setActiveTownSpec(spec) : getActiveTownSpec();
  STREET.road = activeSpec.roads.promenadeWidth;
  STREET.walk = activeSpec.roads.sidewalkWidth;
  STREET.from = activeSpec.roads.promenadeFrom;
  STREET.to = activeSpec.roads.promenadeTo;
  const front = STREET.road + STREET.walk;

  const rnd = mulberry32(activeSpec.seed);
  _globalSignSeq = 0;
  _promExtraFasciaCursor = 0;
  _promTowerSignCursor = 0;
  _resSpecialSeed = 1;
  const isWebMode = carMode !== 'gltfNodes';
  _activeBucketChunkSize = chunkSize > 0 ? chunkSize : 0;
  _activeBucketMaxTier = Math.max(0, Math.min(2, maxTier | 0));
  _activeGlobalTier0 = isWebMode && chunkSize > 0;
  const mats = createMaterialLibrary({ webMode: isWebMode });
  _activeBucketChunkSize = 0;
  _activeBucketMaxTier = 2;
  _activeGlobalTier0 = false;
  mats.flowers = [mats.flowerSakuraPink, mats.flowerMarigold, mats.flowerHydrangea, mats.flowerWhite];
  const lampSpots = [
    { x: 0, y: 6.5, z: 134, groundY: 0.12, radius: 28 },
    { x: -42, y: 6.0, z: 72, groundY: 0.12, radius: 28 },
    { x: 42, y: 6.0, z: 72, groundY: 0.12, radius: 28 },
  ];

  // 1. Sculpted 3D hillside & flat lowland basin terrain mesh (simulated green grass turf)
  const grassTex = createSimulatedGrassTexture(0x2a9f41, 1);
  const ground = new THREE.Mesh(
    buildHillsideTerrainGeometry(),
    new THREE.MeshStandardMaterial({ name: 'ground', map: grassTex, roughness: 0.94 }),
  );
  ground.name = 'ground';
  ground.receiveShadow = true;
  scene.add(ground);

  // 2. Flat Lowland Civic Plazas for all 9 Large Architectural Plots (non-overlapping borders to prevent z-fighting)
  mats.plaza.add(box(300, 0.14, 250), 0, 0.05, 10);
  mats.plazaBorder.add(box(304, 0.10, 4.0), 0, 0.03, 137);
  mats.plazaBorder.add(box(304, 0.10, 4.0), 0, 0.03, -117);

  for (let i = 1; i < PLOTS.length; i++) {
    const p = PLOTS[i];
    const pw = (i === 1 || i === 2) ? 256 : 236;
    const pd = (i === 1 || i === 2) ? 162 : 150;
    const halfW = pw * 0.5;
    const halfD = pd * 0.5;
    mats.plaza.add(box(pw, 0.12, pd), p.x, 0.04, p.z);
    // Four non-overlapping perimeter border strips (never a coplanar slab underneath!)
    mats.plazaBorder.add(box(pw + 6, 0.10, 3.0), p.x, 0.01, p.z + halfD + 1.5);
    mats.plazaBorder.add(box(pw + 6, 0.10, 3.0), p.x, 0.01, p.z - halfD - 1.5);
    mats.plazaBorder.add(box(3.0, 0.10, pd), p.x + halfW + 1.5, 0.01, p.z);
    mats.plazaBorder.add(box(3.0, 0.10, pd), p.x - halfW - 1.5, 0.01, p.z);
    const treeSpanX = halfW - 10;
    const treeZOff = halfD - 2;
    for (let tx = p.x - treeSpanX; tx <= p.x + treeSpanX + 0.1; tx += 27) {
      for (const tz of [p.z - treeZOff, p.z + treeZOff]) {
        if (insidePcgExclusionZone(tx, tz, 4)) continue;
        const treeLot = new LotContext(tx, tz, 0, 0);
        addGardenTree(treeLot, mats, 0, 0, 1.25, 'leafy');
      }
    }
  }
  for (const tx of [-144, 144]) {
    for (let tz = -105; tz <= 125; tz += 26) {
      if (insidePcgExclusionZone(tx, tz, 4)) continue;
      const treeLot = new LotContext(tx, tz, 0, 0.12);
      addGardenTree(treeLot, mats, 0, 0, 1.35, 'leafy');
    }
  }
  for (const tx of [-126, -98, -70, -42, 42, 70, 98, 126]) {
    if (insidePcgExclusionZone(tx, 131, 4)) continue;
    const treeLot = new LotContext(tx, 131, 0, 0.12);
    addGardenTree(treeLot, mats, 0, 0, 1.3, rnd() < 0.25 ? 'autumn' : 'leafy');
  }

  // Wooded Japanese hilltop ridge & shoulder groves framing the town crest (裏山緑地)
  if (activeSpec.terrain.ridgeGroves) {
    for (let gx = -560; gx <= 560; gx += 34) {
      if (activeSpec.baseMode !== 'terrain_only' && Math.abs(gx - promenadeCenterX(602)) < 26) continue;
      for (const gz of [608, 636, 668]) {
        const jx = gx + (rnd() - 0.5) * 14;
        const jz = gz + (rnd() - 0.5) * 12;
        if (insidePcgExclusionZone(jx, jz, 4)) continue;
        const gy = terrainHeightAt(jx, jz);
        const tLot = new LotContext(jx, jz, 0, gy - 0.08);
        const style = rnd() < 0.28 ? 'pine' : (rnd() < 0.35 ? 'autumn' : 'leafy');
        addGardenTree(tLot, mats, 0, 0, 1.35 + rnd() * 0.45, style, false);
      }
    }
  }

  if (activeSpec.baseMode !== 'terrain_only') {
  // 3. Japanese Hillside & Lowland Road Network
  const ewCrossZs = activeSpec.roads.ewCrossZs;
  const northEwZs = activeSpec.roads.northEwZs;
  const nsAvenueXs = activeSpec.roads.nsAvenueXs;
  const allCrossZs = [...northEwZs, ...ewCrossZs].sort((a, b) => a - b);

  // Main Winding Hillside Shotengai Promenade (curved herringbone granite stone pavers & undergrounded utilities!)
  addCurvedNorthSouthAvenue(mats, samplePromenadeCenter, STREET.from, STREET.to + 6, {
    roadHalf: STREET.road,
    walkW: activeSpec.roads.promenadeWalkRenderWidth,
    tactile: true,
    withDrainGrates: true,
    promenade: true,
    crossZs: ewCrossZs,
  });

  // Secondary N-S Avenues (flat in Stack basin, climbing & gently curving up the 50 m hillside),
  // trimmed to meet the exact curved North/South perimeter E-W avenues with zero corner gaps or stubs.
  const perimZMin = allCrossZs[0] ?? -714;
  const perimZMax = allCrossZs[allCrossZs.length - 1] ?? 594;
  const sortedNsXs = [...nsAvenueXs].sort((a, b) => a - b);
  const perimXMin = sortedNsXs[0] ?? -600;
  const perimXMax = sortedNsXs[sortedNsXs.length - 1] ?? 600;
  for (const ax of nsAvenueXs) {
    const zStart = ewAvenueZ(perimZMin, secondaryAvenueX(ax, perimZMin));
    const zEnd = ewAvenueZ(perimZMax, secondaryAvenueX(ax, perimZMax));
    addCurvedNorthSouthAvenue(
      mats,
      (z) => sampleSecondaryAvenueCenter(ax, z),
      zStart,
      zEnd,
      {
        roadHalf: 4.4,
        walkW: 2.05,
        tactile: Math.abs(ax) === 182,
        withDrainGrates: false,
        promenade: false,
        crossZs: allCrossZs,
      },
    );
  }

  for (const az of [...ewCrossZs, ...northEwZs]) {
    const xStart = secondaryAvenueX(perimXMin, ewAvenueZ(az, perimXMin));
    const xEnd = secondaryAvenueX(perimXMax, ewAvenueZ(az, perimXMax));
    addEastWestAvenue(mats, az, xStart, xEnd, 4.2, 2.05, nsAvenueXs);
  }

  for (let cIdx = 0; cIdx < ewCrossZs.length; cIdx++) {
    const cz = ewCrossZs[cIdx];
    const sampleCrossEW = (x) => sampleEWAvenueCenter(cz, x);
    const zPromInt = intersectNSWithEW(samplePromenadeCenter, cz);
    for (const dz of [-7.2, 7.2]) {
      addRibbonCrosswalk(mats, samplePromenadeCenter, zPromInt + dz, STREET.road * 2, {
        yRoad: 0.105,
        followCrossTerrain: false,
        stopSide: dz < 0 ? -1 : 1,
      });
    }
    const cProm = promenadeCenterX(zPromInt);
    addRibbonCrosswalk(mats, sampleCrossEW, cProm - 8.6, 8.4, {
      yRoad: 0.095,
      followCrossTerrain: true,
      stopSide: -1,
    });
    addRibbonCrosswalk(mats, sampleCrossEW, cProm + 8.6, 8.4, {
      yRoad: 0.095,
      followCrossTerrain: true,
      stopSide: 1,
    });

    // Intersection civic furniture around Shotengai corners: `止まれ` signs, curve mirrors, postboxes, guardrails & vending alcoves!
    const ewAngP = ewAvenueAngle(cz, cProm);
    for (const dirX of [-1, 1]) {
      const sxStop = cProm + dirX * 11.2;
      const szStop = ewAvenueZ(cz, sxStop) + dirX * 4.55;
      addTrafficStopSign(mats, sxStop, szStop, terrainHeightAt(sxStop, szStop) + 0.14, (dirX > 0 ? Math.PI * 0.5 : -Math.PI * 0.5) - ewAngP);

      const gx0 = cProm + dirX * 12.6;
      const gx1 = cProm + dirX * 19.8;
      for (const sideZ of [-1, 1]) {
        const gz0 = ewAvenueZ(cz, gx0) + sideZ * 4.45;
        const gz1 = ewAvenueZ(cz, gx1) + sideZ * 4.45;
        addPedestrianGuardrail(mats, gx0, gz0, gx1, gz1, terrainHeightAt(gx0, gz0) + 0.16, terrainHeightAt(gx1, gz1) + 0.16);
      }
    }

    const postSide = cIdx % 2 === 0 ? -1 : 1;
    const pxPost = cProm + postSide * (STREET.road + 1.85);
    const pzPost = zPromInt + 10.6;
    if (pzPost < STREET.to - 4 && !nearPromenadeOverpass(pzPost, 5.0)) {
      addJapanesePostbox(mats, pxPost, pzPost, terrainHeightAt(cProm, pzPost) + 0.20, promenadeYaw(pzPost) - postSide * Math.PI * 0.5);
    }
    const bxBoard = cProm - postSide * 13.8;
    const bzBoard = ewAvenueZ(cz, bxBoard) - 5.65;
    addCommunityNoticeboard(mats, bxBoard, bzBoard, terrainHeightAt(bxBoard, bzBoard) + 0.16, -ewAvenueAngle(cz, bxBoard));
    if (cIdx % 2 === 1) {
      const vx = cProm + postSide * 14.6;
      const vz = ewAvenueZ(cz, vx) + 5.75;
      const vLot = new LotContext(vx, vz, Math.PI - ewAvenueAngle(cz, vx), terrainHeightAt(vx, vz) + 0.16);
      addDetailedVendingCluster(vLot, mats, { x: 0, y: 0, z: 0, yaw: 0, count: 2, withBin: true, seed: cIdx * 5 + 3 });
    }

    for (const cxBase of [-182, 182].filter((ax) => nsAvenueXs.includes(ax))) {
      const sampleSec = (z) => sampleSecondaryAvenueCenter(cxBase, z);
      const zSecInt = intersectNSWithEW(sampleSec, cz);
      for (const dz of [-6.8, 6.8]) {
        addRibbonCrosswalk(mats, sampleSec, zSecInt + dz, 8.8, {
          yRoad: 0.10,
          followCrossTerrain: true,
          stopSide: dz < 0 ? -1 : 1,
        });
      }
      const secX = secondaryAvenueX(cxBase, zSecInt);
      addRibbonCrosswalk(mats, sampleCrossEW, secX - 8.2, 8.4, {
        yRoad: 0.095,
        followCrossTerrain: true,
        stopSide: -1,
      });
      addRibbonCrosswalk(mats, sampleCrossEW, secX + 8.2, 8.4, {
        yRoad: 0.095,
        followCrossTerrain: true,
        stopSide: 1,
      });
      const ewAngS = ewAvenueAngle(cz, secX);
      const mx = secX + 5.6;
      const mz = ewAvenueZ(cz, mx) - 5.4;
      addConvexCurveMirror(mats, mx, mz, terrainHeightAt(mx, mz) + 0.16, Math.PI * 0.75 - ewAngS, 0.25);
      const sxS = secX - 10.6;
      const szS = ewAvenueZ(cz, sxS) - 4.45;
      addTrafficStopSign(mats, sxS, szS, terrainHeightAt(sxS, szS) + 0.15, -Math.PI * 0.5 - ewAngS);
    }
  }

  // Municipal neighborhood bus stops (`すずらん市営バス停` with blue slat bench & round sign) along Shotengai
  for (const [bz, side] of [[196, -1], [386, 1]]) {
    if (bz > STREET.from + 14 && bz < STREET.to - 14 && !nearPromenadeOverpass(bz, 8.0)) {
      const cB = samplePromenadeCenter(bz);
      const bx = cB.x + side * (STREET.road + 1.55) * cB.tz;
      const bzz = cB.z - side * (STREET.road + 1.55) * cB.tx;
      addJapaneseBusStop(mats, bx, bzz, cB.y + 0.20, cB.yaw - side * Math.PI * 0.5, lampSpots);
    }
  }

  // Main Hillside Shotengai Grand Entrance Archways + Side-Street Arches (aligned to curve & slope!)
  for (const archZ of activeSpec.roads.archZs) {
    if (archZ < STREET.from + 12 || archZ > STREET.to - 6) continue;
    if (nearPromenadeOverpass(archZ, 11.0)) continue;
    const ax = promenadeCenterX(archZ);
    const ayaw = promenadeYaw(archZ);
    const ay = terrainHeightAt(ax, archZ) + 0.18;
    addShotengaiArch(mats, archZ, STREET.road + 1.15, mats.shotengaiBanner, ax, ayaw, ay);
  }
  if (ewCrossZs.includes(324)) {
    for (const side of [-1, 1]) {
      const z324Int = intersectNSWithEW(samplePromenadeCenter, 324);
      const sx = promenadeCenterX(z324Int) + side * (STREET.road + 8.7);
      const sz = ewAvenueZ(324, sx);
      const sAng = ewAvenueAngle(324, sx);
      addShotengaiArch(mats, sz, 4.85, mats.sideArchBanners[0], sx, Math.PI * 0.5 - sAng, terrainHeightAt(sx, sz) + 0.16);
    }
  }

  // 4. HILLSIDE SHOTENGAI FLAGSHIP PROMENADE & COMMERCIAL DISTRICTS
  const commCfg = activeSpec.commercial;
  const storeyOffset = commCfg.storeyOffset ?? 0;
  const mainFrontX = front + 7.38;
  const promShopFrom = Math.max(STREET.from + 16, 152);
  const promShopTo = Math.max(promShopFrom + 20, STREET.to - 8);

  if (commCfg.enabled && commCfg.promenadeMode !== 'none') {
    populateCommercialStrip(mats, rnd, {
      axis: 'z', fixedCoord: -mainFrontX, from: promShopFrom, to: promShopTo, yaw: Math.PI * 0.5,
      crossCoords: ewCrossZs, detail: true, allowSuper: false, mode: commCfg.promenadeMode, sideKey: 'west', storeyOffset,
    });
    populateCommercialStrip(mats, rnd, {
      axis: 'z', fixedCoord: mainFrontX, from: promShopFrom, to: promShopTo, yaw: -Math.PI * 0.5,
      crossCoords: ewCrossZs, detail: true, allowSuper: false, mode: commCfg.promenadeMode, sideKey: 'east', storeyOffset,
    });
  }

  if (commCfg.enabled && commCfg.sideCommercial) {
    if (ewCrossZs.includes(232) && nsAvenueXs.includes(-182) && nsAvenueXs.includes(182)) {
      for (const dir of [-1, 1]) {
        const p232 = intersectEWWithNS(232, promenadeCenterX, promenadeCenterX(232));
        const sW = intersectEWWithNS(232, (z) => secondaryAvenueX(-182, z), -182);
        const sE = intersectEWWithNS(232, (z) => secondaryAvenueX(182, z), 182);
        const xStart = dir > 0 ? p232 + 23.5 : sW + 20.5;
        const xEnd = dir > 0 ? sE - 20.5 : p232 - 23.5;
        populateCommercialStrip(mats, rnd, {
          axis: 'x', fixedCoord: 232 - 12.85, from: xStart, to: xEnd, yaw: 0,
          crossCoords: [], detail: true, allowSuper: true, baseAvenueZ: 232, storeyOffset,
        });
        populateCommercialStrip(mats, rnd, {
          axis: 'x', fixedCoord: 232 + 12.85, from: xStart, to: xEnd, yaw: Math.PI,
          crossCoords: [], detail: true, allowSuper: true, baseAvenueZ: 232, storeyOffset,
        });
      }
    }

    for (const [cz, mode] of [[324, 'retail'], [436, 'yokocho']]) {
      if (!ewCrossZs.includes(cz)) continue;
      const pc = intersectEWWithNS(cz, promenadeCenterX, promenadeCenterX(cz));
      const sW1 = intersectEWWithNS(cz, (z) => secondaryAvenueX(-182, z), -182);
      const sE1 = intersectEWWithNS(cz, (z) => secondaryAvenueX(182, z), 182);
      const sW2 = intersectEWWithNS(cz, (z) => secondaryAvenueX(-460, z), -460);
      const sE2 = intersectEWWithNS(cz, (z) => secondaryAvenueX(460, z), 460);
      const spans = [
        [sW2 + 20.5, sW1 - 20.5],
        [sW1 + 20.5, pc - 23.5],
        [pc + 23.5, sE1 - 20.5],
        [sE1 + 20.5, sE2 - 20.5],
      ];
      for (const [xStart, xEnd] of spans) {
        populateCommercialStrip(mats, rnd, {
          axis: 'x', fixedCoord: cz - 12.85, from: xStart, to: xEnd, yaw: 0,
          crossCoords: [], detail: true, allowSuper: mode === 'retail', mode, baseAvenueZ: cz, storeyOffset,
        });
        populateCommercialStrip(mats, rnd, {
          axis: 'x', fixedCoord: cz + 12.85, from: xStart, to: xEnd, yaw: Math.PI,
          crossCoords: [], detail: true, allowSuper: mode === 'retail', mode, baseAvenueZ: cz, storeyOffset,
        });
      }
    }

    if (ewCrossZs.includes(526) && nsAvenueXs.includes(-182) && nsAvenueXs.includes(182)) {
      for (const dir of [-1, 1]) {
        const p526 = intersectEWWithNS(526, promenadeCenterX, promenadeCenterX(526));
        const sW = intersectEWWithNS(526, (z) => secondaryAvenueX(-182, z), -182);
        const sE = intersectEWWithNS(526, (z) => secondaryAvenueX(182, z), 182);
        const xStart = dir > 0 ? p526 + 23.5 : sW + 20.5;
        const xEnd = dir > 0 ? sE - 20.5 : p526 - 23.5;
        populateCommercialStrip(mats, rnd, {
          axis: 'x', fixedCoord: 526 - 12.85, from: xStart, to: xEnd, yaw: 0,
          crossCoords: [], detail: true, mode: 'yokocho', baseAvenueZ: 526, storeyOffset,
        });
        populateCommercialStrip(mats, rnd, {
          axis: 'x', fixedCoord: 526 + 12.85, from: xStart, to: xEnd, yaw: Math.PI,
          crossCoords: [], detail: true, mode: 'yokocho', baseAvenueZ: 526, storeyOffset,
        });
      }
    }

    for (const [ax, mode] of [[-182, 'yokocho'], [182, 'retail']]) {
      if (!nsAvenueXs.includes(ax)) continue;
      populateCommercialStrip(mats, rnd, {
        axis: 'z', fixedCoord: ax - 13.05, from: -350, to: 586, yaw: Math.PI * 0.5,
        crossCoords: allCrossZs, detail: true, allowSuper: mode === 'retail', mode, baseAvenueX: ax, storeyOffset,
      });
      populateCommercialStrip(mats, rnd, {
        axis: 'z', fixedCoord: ax + 13.05, from: -350, to: 586, yaw: -Math.PI * 0.5,
        crossCoords: allCrossZs, detail: true, allowSuper: mode === 'retail', mode, baseAvenueX: ax, storeyOffset,
      });
    }

    for (const ax of [-460, 460]) {
      if (!nsAvenueXs.includes(ax)) continue;
      populateCommercialStrip(mats, rnd, {
        axis: 'z', fixedCoord: ax - 13.05, from: 150, to: 520, yaw: Math.PI * 0.5,
        crossCoords: ewCrossZs, detail: false, allowSuper: true, mode: ax < 0 ? 'yokocho' : 'retail', baseAvenueX: ax, storeyOffset,
      });
      populateCommercialStrip(mats, rnd, {
        axis: 'z', fixedCoord: ax + 13.05, from: 150, to: 520, yaw: -Math.PI * 0.5,
        crossCoords: ewCrossZs, detail: false, allowSuper: true, mode: ax < 0 ? 'yokocho' : 'retail', baseAvenueX: ax, storeyOffset,
      });
    }

    for (const [nz, mode] of [[-122, 'retail'], [-198, 'yokocho'], [-362, 'retail']]) {
      if (!northEwZs.includes(nz)) continue;
      for (const [xStart, xEnd] of [[-448, -196], [-168, 168], [196, 448]]) {
        populateCommercialStrip(mats, rnd, {
          axis: 'x', fixedCoord: nz - 11.8, from: xStart, to: xEnd, yaw: 0,
          crossCoords: [], detail: false, allowSuper: mode === 'retail', mode, baseAvenueZ: nz, storeyOffset,
        });
      }
    }

    // Extra Bar & Yokocho entrance truss arches on the hillside!
    for (const [baseAx, az, rot, bIdx, isPromSide] of [
      [-182, 420, 0, 1, false],
      [-182, 248, 0, 2, false],
      [-(STREET.road + 8.7), 436, Math.PI * 0.5, 1, true],
      [STREET.road + 8.7, 436, Math.PI * 0.5, 1, true],
    ]) {
      if (isPromSide) {
        if (!ewCrossZs.includes(az)) continue;
        const zInt = intersectNSWithEW(samplePromenadeCenter, az);
        const ax = promenadeCenterX(zInt) + baseAx;
        const azActual = ewAvenueZ(az, ax);
        const archRot = rot - ewAvenueAngle(az, ax);
        const ay = terrainHeightAt(ax, azActual) + 0.16;
        addShotengaiArch(mats, azActual, 4.85, mats.sideArchBanners[bIdx], ax, archRot, ay);
      } else if (nsAvenueXs.includes(baseAx)) {
        const ax = secondaryAvenueX(baseAx, az);
        const archRot = secondaryAvenueYaw(baseAx, az);
        const ay = terrainHeightAt(ax, az) + 0.16;
        addShotengaiArch(mats, az, 4.85, mats.sideArchBanners[bIdx], ax, archRot, ay);
      }
    }
  }

  // Streetlamps & 3D light spots along major hillside & lowland avenues
  for (const ax of nsAvenueXs) {
    const sampleSec = (z) => sampleSecondaryAvenueCenter(ax, z);
    const secCrossZs = allCrossZs.map((cz) => intersectNSWithEW(sampleSec, cz));
    for (let z = -690; z <= 580; z += 34) {
      if (secCrossZs.some((cz) => Math.abs(z - cz) < 8.5)) continue;
      const c = sampleSec(z);
      if (insideAnyPlotPlaza(c.x, z, 6)) continue;
      const side = (Math.floor(z / 34) % 2 === 0) ? 1 : -1;
      const lx = c.x + side * 4.8 * c.tz;
      const lz = c.z - side * 4.8 * c.tx;
      const gy = terrainHeightAt(lx, lz);
      const lLot = new LotContext(lx, lz, c.yaw, gy);
      lLot.addBox(mats.darkMetal, 0.11, 5.4, 0.11, 0, 2.30, 0);
      lLot.addBox(mats.warmLamp, 0.32, 0.18, 0.46, -side * 0.4, 4.95, 0);
      const poolX = lx - side * 0.3 * c.tz;
      const poolZ = lz + side * 0.3 * c.tx;
      lampSpots.push({ x: poolX, y: gy + 4.9, z: poolZ, groundY: terrainHeightAt(poolX, poolZ) + 0.12, radius: 24 });
    }
  }
  for (const az of [...ewCrossZs, ...northEwZs]) {
    for (let x = -580; x <= 580; x += 36) {
      const c = sampleEWAvenueCenter(az, x);
      const promX = c.z > HILL.toeZ ? promenadeCenterX(c.z) : 0;
      if (nsAvenueXs.some((ax) => Math.abs(x - secondaryAvenueX(ax, c.z)) < 9.5) || Math.abs(x - promX) < 11.5 || insideAnyPlotPlaza(x, c.z, 6)) continue;
      const side = (Math.floor(x / 36) % 2 === 0) ? 1 : -1;
      const nx = -c.tz;
      const nz = c.tx;
      const lx = c.x + side * 4.6 * nx;
      const lz = c.z + side * 4.6 * nz;
      const gy = terrainHeightAt(lx, lz);
      const lLot = new LotContext(lx, lz, -c.angle, gy);
      lLot.addBox(mats.darkMetal, 0.11, 5.4, 0.11, 0, 2.30, 0);
      lLot.addBox(mats.warmLamp, 0.46, 0.18, 0.32, 0, 4.95, -side * 0.4);
      const poolX = lx - side * 0.3 * nx;
      const poolZ = lz - side * 0.3 * nz;
      lampSpots.push({ x: poolX, y: gy + 4.9, z: poolZ, groundY: terrainHeightAt(poolX, poolZ) + 0.10, radius: 24 });
    }
  }

  // 5. JAPANESE HILLSIDE & LOWLAND DETACHED HOUSE NEIGHBORHOODS (一戸建て住宅街)
  const resCfg = activeSpec.residential;
  const xBands = [
    [-595, -468],
    [-452, -190],
    [-174, -20],
    [20, 174],
    [190, 452],
    [468, 595],
  ];

  if (resCfg.enabled) {
    for (let zi = 0; zi < ewCrossZs.length - 1; zi++) {
      const bz0 = ewCrossZs[zi] + 6.5;
      const bz1 = ewCrossZs[zi + 1] - 6.5;

      for (const [bx0, bx1] of xBands) {
        let rz0 = bz0;
        let rz1 = bz1;
        if (commCfg.enabled && commCfg.sideCommercial) {
          const innerX = Math.abs(bx0) < 176 && Math.abs(bx1) < 176;
          const midX = Math.abs(bx0) < 455 && Math.abs(bx1) < 455;
          if ((innerX && (ewCrossZs[zi] === 232 || ewCrossZs[zi] === 526)) || (midX && (ewCrossZs[zi] === 324 || ewCrossZs[zi] === 436))) {
            rz0 += 13.8;
          }
          if ((innerX && (ewCrossZs[zi + 1] === 232 || ewCrossZs[zi + 1] === 526)) || (midX && (ewCrossZs[zi + 1] === 324 || ewCrossZs[zi + 1] === 436))) {
            rz1 -= 13.8;
          }
        }

        populateIkkodateBlock(mats, rnd, {
          x0: bx0, x1: bx1, z0: rz0, z1: rz1,
          baseZ0: ewCrossZs[zi], baseZ1: ewCrossZs[zi + 1], lampSpots, resCfg, nsAvenueXs,
        });
      }
    }
  }

  const northZBands = [
    [-715, -546, -714, -538],
    [-530, -459, -538, -452],
    [-445, -380, -452, -362],
    [-354, -205, -362, -198],
    [-191, -140, -198, -122],
    [-114, Math.min(92, HILL.toeZ - 42), -122, ewCrossZs[0] ?? 144],
  ];
  const northXBands = [
    [-595, -468],
    [-452, -190],
    [-174, 174],
    [190, 452],
    [468, 595],
  ];
  if (resCfg.enabled && resCfg.lowlandEnabled) {
    for (const [bz0, bz1, refZ0, refZ1] of northZBands) {
      for (const [bx0, bx1] of northXBands) {
        let rx0 = bx0;
        let rx1 = bx1;
        if (commCfg.enabled && commCfg.sideCommercial) {
          if (Math.abs(bx1 - (-190)) < 2) rx1 -= 12.5;
          if (Math.abs(bx0 - (-174)) < 2) rx0 += 12.5;
          if (Math.abs(bx1 - 174) < 2) rx1 -= 12.5;
          if (Math.abs(bx0 - 190) < 2) rx0 += 12.5;
        }
        populateIkkodateBlock(mats, rnd, {
          x0: rx0, x1: rx1, z0: bz0, z1: rz1ForNorth(bz0, bz1),
          baseZ0: refZ0, baseZ1: refZ1, lampSpots, resCfg, nsAvenueXs,
        });
      }
    }
  }

  function rz1ForNorth(bz0, bz1) {
    return (commCfg.enabled && commCfg.sideCommercial && bz0 < -370 && bz1 > -385) ? bz1 - 6 : bz1;
  }

  // 6. CURVED HILLSIDE PROMENADE RHYTHM: GOLDEN LANTERN COLONNADE + STREET TREES + SUZURAN LAMPS!
  const garlandSegments = commCfg.lanternGarland && commCfg.garlandTo > commCfg.garlandFrom + 12
    ? [[Math.max(STREET.from + 12, commCfg.garlandFrom), Math.min(STREET.to - 8, commCfg.garlandTo)]]
    : [];
  const treePlanterZs = [168, 198, 258, 294, 458, 488, 574].filter(
    (z) => z >= STREET.from + 8 && z <= STREET.to - 8 && !nearPromenadeOverpass(z, 6.5),
  );
  const lampZs = [152, 184, 218, 244, 276, 312, 332, 379, 428, 444, 474, 506, 534, 562, 586].filter(
    (z) => z >= STREET.from + 8 && z <= STREET.to - 4 && !nearPromenadeOverpass(z, 6.5),
  );
  for (const side of [-1, 1]) {
    const curbOff = side * (STREET.road + 0.48);
    for (const [gz0, gz1] of garlandSegments) {
      addDotonboriLanternGarland(mats, {
        z0: gz0,
        z1: gz1,
        side,
        samplePoint: (z) => {
          const c = samplePromenadeCenter(z);
          const x = c.x + c.tz * curbOff;
          const pz = c.z - c.tx * curbOff;
          return { x, y: c.y, z: pz, yaw: c.yaw };
        },
      });
    }

    for (let ti = 0; ti < treePlanterZs.length; ti++) {
      const tz = treePlanterZs[ti];
      const c = samplePromenadeCenter(tz);
      const u = side * (STREET.road + 0.62);
      const tx = c.x + c.tz * u;
      const pz = c.z - c.tx * u;
      const gy = c.y;
      const planterLot = new LotContext(tx, pz, c.yaw, gy);
      planterLot.addBox(mats.concrete, 0.96, 0.78, 1.32, 0, -0.02, 0);
      planterLot.addBox(mats.archGoldTrim, 1.02, 0.04, 1.38, 0, 0.38, 0);
      const tLot = new LotContext(tx, pz, c.yaw, gy + 0.20);
      addGardenTree(tLot, mats, 0, 0, 0.92, (ti + (side > 0 ? 1 : 0)) % 4 === 0 ? 'autumn' : 'leafy', true);
    }

    let lampSeq = 0;
    for (const lz of lampZs) {
      const c = samplePromenadeCenter(lz);
      const u = side * (STREET.road + 0.52);
      const lx = c.x + c.tz * u;
      const pz = c.z - c.tx * u;
      const gy = c.y + 0.20;
      const flagBucket = mats.streetFlags[(lampSeq + (side > 0 ? 0 : 2)) % mats.streetFlags.length];
      const breeze = Math.sin(lampSeq * 1.9 + side) * 0.04;
      addShotengaiLamp(mats, lx, pz, side, flagBucket, breeze, gy, c.yaw);
      lampSpots.push({ x: lx, y: gy + 4.35, z: pz, groundY: c.y + 0.11, radius: 25 });
      lampSeq += 1;
    }
  }
  for (const [gz0, gz1] of garlandSegments) {
    for (const side of [-1, 1]) {
      for (let z = gz0 + 12; z <= gz1 - 8; z += 28) {
        const c = samplePromenadeCenter(z);
        const u = side * (STREET.road + 0.5);
        const lx = c.x + c.tz * u;
        const pz = c.z - c.tx * u;
        const gy = c.y + 0.20;
        lampSpots.push({ x: lx, y: gy + 2.9, z: pz, groundY: c.y + 0.11, radius: 22 });
      }
    }
  }

  // Secondary hillside commercial avenues (baseX = ±182): concrete utility poles, pole streetlamps, catenary + service drop wires (`引込線`), bus stops & 3D vending corners
  const polePin = (pole, localX, localY, localZ = 0.18) => {
    const cos = Math.cos(pole.yaw);
    const sin = Math.sin(pole.yaw);
    return [
      pole.x + localX * cos + localZ * sin,
      pole.y + localY,
      pole.z - localX * sin + localZ * cos,
    ];
  };

  for (const secAvenueX of [-182, 182]) {
    if (commCfg.utilityPoles && nsAvenueXs.includes(secAvenueX)) {
      const rightOff = 4.4 + 1.45;
      const leftOff = -(4.4 + 1.45);
      const rightPoles = [];
      const leftPoles = [];

      for (let z = STREET.from + 18; z < STREET.to - 12; z += 44) {
        const snappedZ = ewCrossZs.some((cz) => Math.abs(z - cz) < 8) ? z + 10 : z;
        const c = sampleSecondaryAvenueCenter(secAvenueX, snappedZ);
        const px = c.x + rightOff;
        const py = terrainHeightAt(px, snappedZ) + 0.16;
        const idxP = rightPoles.length;
        rightPoles.push({ x: px, y: py, z: snappedZ, yaw: c.yaw });
        addUtilityPole(mats, px, snappedZ, idxP % 2 === 1, idxP === 5 ? 1 : 0, 1, idxP + (secAvenueX < 0 ? 4 : 0), py, c.yaw, idxP % 2 === 0);
        if (idxP % 2 === 0) {
          const eaveX = px + 4.8;
          const eaveZ = snappedZ + 2.6;
          const eaveY = terrainHeightAt(eaveX, eaveZ) + 5.65;
          mats.wire.add(wireGeometry(polePin(rightPoles[idxP], 0.35, 6.92), [eaveX, eaveY, eaveZ], 0.18, 0.014));
        }
      }
      for (let z = STREET.from + 36; z < STREET.to - 12; z += 66) {
        const snappedZ = ewCrossZs.some((cz) => Math.abs(z - cz) < 8) ? z - 10 : z;
        const c = sampleSecondaryAvenueCenter(secAvenueX, snappedZ);
        const px = c.x + leftOff;
        const py = terrainHeightAt(px, snappedZ) + 0.16;
        const idxL = leftPoles.length;
        leftPoles.push({ x: px, y: py, z: snappedZ, yaw: c.yaw });
        addUtilityPole(mats, px, snappedZ, idxL % 2 === 0, 0, -1, idxL + 2 + (secAvenueX < 0 ? 3 : 0), py, c.yaw, idxL % 2 === 1);
        if (idxL % 2 === 0) {
          const eaveX = px - 4.8;
          const eaveZ = snappedZ - 2.4;
          const eaveY = terrainHeightAt(eaveX, eaveZ) + 5.55;
          mats.wire.add(wireGeometry(polePin(leftPoles[idxL], -0.35, 6.92), [eaveX, eaveY, eaveZ], 0.18, 0.014));
        }
      }

      for (let i = 0; i < rightPoles.length - 1; i++) {
        const A = rightPoles[i];
        const B = rightPoles[i + 1];
        const span = Math.hypot(B.x - A.x, B.z - A.z);
        for (const [dx, y, sagScale] of [[-0.75, 9.04, 0.016], [0, 9.04, 0.016], [0.75, 9.04, 0.016], [-0.52, 8.24, 0.02], [0.35, 6.94, 0.024]]) {
          mats.wire.add(wireGeometry(polePin(A, dx, y), polePin(B, dx, y), span * sagScale, 0.022));
        }
      }
      for (let i = 0; i < leftPoles.length - 1; i++) {
        const A = leftPoles[i];
        const B = leftPoles[i + 1];
        const span = Math.hypot(B.x - A.x, B.z - A.z);
        for (const [dx, y] of [[-0.75, 9.04], [0.75, 9.04], [0.35, 6.94]]) {
          mats.wire.add(wireGeometry(polePin(A, dx, y), polePin(B, dx, y), span * 0.019, 0.02));
        }
      }
    }

    if (commCfg.vendingCorners && nsAvenueXs.includes(secAvenueX)) {
      for (const [side, z] of [[-1, 376], [1, 344], [-1, 276], [1, 194]]) {
        if (z < STREET.from + 12 || z > STREET.to - 12) continue;
        const c = sampleSecondaryAvenueCenter(secAvenueX, z);
        const vx = c.x + side * (4.4 + 1.58);
        const vy = terrainHeightAt(vx, z) + 0.18;
        const vLot = new LotContext(vx, z, c.yaw - side * Math.PI * 0.5, vy);
        vLot.addBox(mats.concrete, 2.75, 0.46, 0.88, 0.25, -0.22, 0);
        addDetailedVendingCluster(vLot, mats, {
          x: 0,
          y: 0,
          z: 0,
          yaw: 0,
          count: 2,
          withBin: true,
          seed: Math.round(Math.abs(secAvenueX) + z),
        });
      }
      const busZ = secAvenueX < 0 ? 286 : 264;
      if (busZ > STREET.from + 14 && busZ < STREET.to - 14) {
        const cBus = sampleSecondaryAvenueCenter(secAvenueX, busZ);
        const bSide = secAvenueX < 0 ? -1 : 1;
        const bx = cBus.x + bSide * (4.4 + 1.45);
        addJapaneseBusStop(mats, bx, busZ, terrainHeightAt(bx, busZ) + 0.16, cBus.yaw - bSide * Math.PI * 0.5, lampSpots);
      }
    }
  }

  // Iconic Japanese red-and-white steel lattice communication/observation towers (`電波塔・鉄塔`) framing both uphill & downhill skylines!
  if (commCfg.enabled) {
    if (!insidePcgExclusionZone(-114, 614, 14) && !insideAnyPlotPlaza(-114, 614, 14)) {
      buildHilltopRadioTower(mats, -114, 614, terrainHeightAt(-114, 614), 48.0, 0.28);
    }
    if (!insidePcgExclusionZone(-152, 166, 12) && !insideAnyPlotPlaza(-152, 166, 12)) {
      buildHilltopRadioTower(mats, -152, 166, terrainHeightAt(-152, 166), 42.0, -0.18);
    }
  }

  // Japanese Kei-cars & delivery vans cruising up and down the winding hillside roads!
  if (activeSpec.roads.roadCars && !isWebMode) {
    const promCarDownZ = Math.min(STREET.to - 24, 486);
    const promCarUpZ = Math.max(STREET.from + 24, 212);
    const cDown = samplePromenadeCenter(promCarDownZ);
    const cUp = samplePromenadeCenter(promCarUpZ);
    const promSlopeAt = (z) => {
      const p0 = samplePromenadeCenter(z - 1.2);
      const p1 = samplePromenadeCenter(z + 1.2);
      return Math.atan2(p1.y - p0.y, Math.hypot(p1.x - p0.x, p1.z - p0.z));
    };
    const ewCarAngles = (x, z, yaw) => {
      const fx = Math.sin(yaw);
      const fz = Math.cos(yaw);
      const rx = Math.cos(yaw);
      const rz = -Math.sin(yaw);
      const d = 1.1;
      const dhF = terrainHeightAt(x + fx * d, z + fz * d) - terrainHeightAt(x - fx * d, z - fz * d);
      const dhR = terrainHeightAt(x + rx * d, z + rz * d) - terrainHeightAt(x - rx * d, z - rz * d);
      return { pitch: -Math.atan2(dhF, 2 * d), roll: Math.atan2(dhR, 2 * d) };
    };
    const ewRef1 = ewCrossZs.find((z) => Math.abs(z - 324) < 30) ?? ewCrossZs[Math.floor(ewCrossZs.length / 2)] ?? 324;
    const ewRef2 = ewCrossZs.find((z) => Math.abs(z - 232) < 30) ?? ewCrossZs[0] ?? 232;
    const cEw1 = sampleEWAvenueCenter(ewRef1, -52);
    const ew1X = cEw1.x + 1.9 * cEw1.tz;
    const ew1Z = cEw1.z - 1.9 * cEw1.tx;
    const ew1Yaw = Math.PI * 0.5 - cEw1.angle;
    const ewCar1 = ewCarAngles(ew1X, ew1Z, ew1Yaw);
    const cEw2 = sampleEWAvenueCenter(ewRef2, 64);
    const ew2X = cEw2.x - 1.9 * cEw2.tz;
    const ew2Z = cEw2.z + 1.9 * cEw2.tx;
    const ew2Yaw = -Math.PI * 0.5 - cEw2.angle;
    const ewCar2 = ewCarAngles(ew2X, ew2Z, ew2Yaw);
    const roadCars = [
      {
        x: cDown.x - 2.15 * cDown.tz,
        y: cDown.y + 0.105,
        z: cDown.z + 2.15 * cDown.tx,
        yaw: cDown.yaw + Math.PI,
        pitch: promSlopeAt(promCarDownZ),
        roll: 0,
        color: 0,
        van: false,
      },
      {
        x: cUp.x + 2.15 * cUp.tz,
        y: cUp.y + 0.105,
        z: cUp.z - 2.15 * cUp.tx,
        yaw: cUp.yaw,
        pitch: -promSlopeAt(promCarUpZ),
        roll: 0,
        color: 2,
        van: false,
      },
      {
        x: ew1X,
        y: terrainHeightAt(ew1X, ew1Z) + 0.096,
        z: ew1Z,
        yaw: ew1Yaw,
        pitch: ewCar1.pitch,
        roll: ewCar1.roll,
        color: 1,
        van: true,
      },
      {
        x: ew2X,
        y: terrainHeightAt(ew2X, ew2Z) + 0.096,
        z: ew2Z,
        yaw: ew2Yaw,
        pitch: ewCar2.pitch,
        roll: ewCar2.roll,
        color: 6,
        van: false,
      },
    ];
    for (const c of roadCars) {
      const carLot = new LotContext(c.x, c.z, 0, c.y);
      addKeiCar(carLot, mats, 0, 0, c.yaw, mats.carPalette[c.color], c.van, true, true, c.pitch, c.roll);
    }
  }
  } // end if (activeSpec.baseMode !== 'terrain_only')

  // 6b. Modular Unreal-PCG-style Spatial Layers (`shrine`, `overpass`, etc.)
  buildPcgLayers(mats, rnd, activeSpec, lampSpots);

  // 7. Build spatial neighborhood chunks (`chunk_${ix}_${iz}`) -> 3 additive detail tier nodes (`__t0`, `__t1`, `__t2`)
  const group = new THREE.Group();
  group.name = 'street';
  scene.add(group);

  const tierMetaFor = (t) => (
    t === 0
      ? { lodTier: 0 }
      : t === 1
        ? { lodTier: 1, maxDist: TIER1_MAX_DIST }
        : { lodTier: 2, maxDist: TIER2_MAX_DIST }
  );

  const wideTierGroups = [null, null, null];
  const getWideTierGroup = chunkSize > 0
    ? (tier) => {
      const t = Math.max(0, Math.min(2, tier | 0));
      if (!wideTierGroups[t]) {
        const wg = new THREE.Group();
        wg.name = `street_wide__t${t}`;
        wg.userData = tierMetaFor(t);
        wideTierGroups[t] = wg;
        group.add(wg);
      }
      return wideTierGroups[t];
    }
    : null;

  const chunkGroupMap = new Map();
  const getChunkTierGroup = chunkSize > 0
    ? (chunkKey, tier = 0) => {
      let cg = chunkGroupMap.get(chunkKey);
      if (!cg) {
        cg = new THREE.Group();
        cg.name = `chunk_${chunkKey}`;
        cg.userData.chunkKey = chunkKey;
        cg.userData.boundingBox = new THREE.Box3();
        cg.userData.tierGroups = [null, null, null];
        chunkGroupMap.set(chunkKey, cg);
        group.add(cg);
      }
      const t = Math.max(0, Math.min(2, tier | 0));
      let tg = cg.userData.tierGroups[t];
      if (!tg) {
        tg = new THREE.Group();
        tg.name = `chunk_${chunkKey}__t${t}`;
        tg.userData = tierMetaFor(t);
        cg.userData.tierGroups[t] = tg;
        cg.add(tg);
      }
      return tg;
    }
    : null;

  const buildAll = (bucketOrArray, shadowOpts = {}) => {
    const opts = getChunkTierGroup
      ? { ...shadowOpts, getChunkTierGroup, getWideTierGroup }
      : shadowOpts;
    if (Array.isArray(bucketOrArray)) {
      bucketOrArray.forEach((b) => {
        if (b instanceof Bucket) b.build(group, opts);
      });
    } else if (bucketOrArray instanceof Bucket) {
      bucketOrArray.build(group, opts);
    }
  };

  for (const key of [
    'road', 'lane', 'asphaltApron', 'sidewalk', 'promenadePaver', 'plaza', 'plazaBorder',
    'lotPad', 'parkGrass', 'roadPaint', 'roadTomare', 'tactileYellow', 'drainGrate', 'ditchSlab', 'manholeCover',
  ]) {
    buildAll(mats[key], { castShadow: false, receiveShadow: true });
  }
  buildAll(mats.shopGlass, { castShadow: false, receiveShadow: false });
  buildAll(mats.carGlass, { castShadow: false, receiveShadow: false });
  buildAll(mats.carClearLens, { castShadow: false, receiveShadow: false });
  buildAll(mats.terraceHalo, { castShadow: false, receiveShadow: false });

  const skipKeys = new Set([
    'road', 'lane', 'asphaltApron', 'sidewalk', 'promenadePaver', 'plaza', 'plazaBorder', 'lotPad', 'parkGrass',
    'roadPaint', 'roadTomare', 'tactileYellow', 'drainGrate', 'ditchSlab', 'manholeCover',
    'shopGlass', 'carGlass', 'carClearLens', 'terraceHalo',
    'houseLightBlanks', 'houseDarkBlanks', 'shikkuiBlank',
    'commUpperLight', 'windowLitList', 'konbiniLitList',
    'fasciasIzakaya', 'fasciasRamen', 'fasciasKissaten', 'fasciasPharmacy', 'fasciasBookstore',
    'shopRetails', 'norenSets', 'awnings', 'carWhite', 'carPlacements', 'walkSurfaces', 'flowers', 'pickFascia',
    'lanternRed', 'lanternWarm', 'lanternAll', 'tramStationSign',
    'kabukiFascia', 'imaiFascia', 'sprinterPoster', 'neonRingPoster', 'cosmePoster', 'kabukiPoster',
    'vendDisplays',
  ]);
  for (const [key, val] of Object.entries(mats)) {
    if (skipKeys.has(key)) continue;
    buildAll(val, { castShadow: true, receiveShadow: true });
  }

  buildKeiCarInstances(group, mats, {
    mode: carMode,
    chunkSize,
    maxTier,
    getChunkTierGroup,
  });

  for (let t = 0; t <= 2; t++) {
    if (wideTierGroups[t] && wideTierGroups[t].children.length === 0) {
      group.remove(wideTierGroups[t]);
      wideTierGroups[t] = null;
    }
  }

  const chunks = [];
  for (const cg of chunkGroupMap.values()) {
    const tg = cg.userData.tierGroups;
    for (let t = 0; t <= 2; t++) {
      if (tg[t] && tg[t].children.length === 0) {
        cg.remove(tg[t]);
        tg[t] = null;
      }
    }
    if (cg.children.length > 0) {
      // Ensure car-only chunks in gltfNodes export also have a valid boundingBox
      if (cg.userData.boundingBox.isEmpty()) {
        cg.userData.boundingBox.setFromObject(cg);
      }
      chunks.push(cg);
    } else {
      group.remove(cg);
    }
  }

  // 8. Low-poly town expansion: dynamic fillers for empty plots (PLOTS[1..8]) + massive distant urban sprawl with connected grey road network & full-map railway extension
  let plotFillers = null;
  if (isWebMode && activeSpec.baseMode !== 'terrain_only') {
    plotFillers = buildLowPolyTownExpansion(group, mats, rnd, activeSpec.roads, activeSpec.pcgLayers);
  }

  group.userData.ground = ground;
  group.userData.mats = mats;
  group.userData.lampSpots = lampSpots;
  group.userData.spec = activeSpec;
  group.userData.chunkSize = chunkSize;
  group.userData.maxTier = maxTier;
  group.userData.chunks = chunks;
  group.userData.wideTierGroups = wideTierGroups;
  group.userData.plotFillers = plotFillers;
  group.userData.surfaceIndex = createWalkSurfaceIndex(mats.walkSurfaces);
  return group;
}

// ------------------------------------------------------------------ ultra-low-poly town expansion & empty-plot fillers

function buildLowPolyTownExpansion(parentGroup, mats, rnd, roadsCfg = null, pcgLayers = null) {
  const unitBox = new THREE.BoxGeometry(1, 1, 1);
  const unitWindowQuad = new THREE.PlaneGeometry(1, 1);
  const makeSlopedRoofGeo = (verts, tris) => {
    const pos = new Float32Array(tris.length * 9);
    for (let i = 0; i < tris.length; i++) {
      const [a, b, c] = tris[i];
      pos.set(verts[a], i * 9);
      pos.set(verts[b], i * 9 + 3);
      pos.set(verts[c], i * 9 + 6);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.computeVertexNormals();
    return geo;
  };
  const unitGableRoof = makeSlopedRoofGeo(
    [[-0.5, 0, -0.5], [0.5, 0, -0.5], [0.5, 0, 0.5], [-0.5, 0, 0.5], [-0.5, 1, 0], [0.5, 1, 0]],
    [[0, 4, 5], [0, 5, 1], [3, 2, 5], [3, 5, 4], [0, 3, 4], [1, 5, 2], [0, 1, 2], [0, 2, 3]],
  );
  const unitHipRoof = makeSlopedRoofGeo(
    [[-0.5, 0, -0.5], [0.5, 0, -0.5], [0.5, 0, 0.5], [-0.5, 0, 0.5], [-0.25, 1, 0], [0.25, 1, 0]],
    [[0, 4, 5], [0, 5, 1], [3, 2, 5], [3, 5, 4], [0, 3, 4], [1, 5, 2], [0, 1, 2], [0, 2, 3]],
  );
  const unitShedRoof = makeSlopedRoofGeo(
    [[-0.5, 0, -0.5], [0.5, 0, -0.5], [0.5, 0, 0.5], [-0.5, 0, 0.5], [-0.5, 1, -0.5], [0.5, 1, -0.5]],
    [[3, 2, 5], [3, 5, 4], [0, 4, 5], [0, 5, 1], [0, 3, 4], [1, 5, 2], [0, 1, 2], [0, 2, 3]],
  );
  const unitPyramidRoof = makeSlopedRoofGeo(
    [[-0.5, 0, -0.5], [0.5, 0, -0.5], [0.5, 0, 0.5], [-0.5, 0, 0.5], [0, 1, 0]],
    [[0, 4, 1], [1, 4, 2], [2, 4, 3], [3, 4, 0], [0, 1, 2], [0, 2, 3]],
  );
  const sharedMats = {
    body: new THREE.MeshStandardMaterial({
      name: 'distant_proxy_body',
      color: 0xffffff,
      roughness: 0.88,
      metalness: 0.04,
    }),
    roof: new THREE.MeshStandardMaterial({
      name: 'distant_proxy_roof',
      color: 0xffffff,
      roughness: 0.84,
      metalness: 0.12,
    }),
    ground: new THREE.MeshStandardMaterial({
      name: 'distant_urban_ground',
      color: 0x6b6f74,
      roughness: 0.92,
      metalness: 0.02,
    }),
    road: new THREE.MeshStandardMaterial({
      name: 'distant_road_asphalt',
      color: 0x4b4f56,
      roughness: 0.86,
      metalness: 0.02,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    }),
    winDark: new THREE.MeshStandardMaterial({
      name: 'distant_win_dark',
      color: 0x1d2530,
      roughness: 0.18,
      metalness: 0.28,
    }),
    winWarm: new THREE.MeshStandardMaterial({
      name: 'distant_win_warm',
      color: 0x262e3a,
      emissive: 0xffc66d,
      emissiveIntensity: 0,
      roughness: 0.24,
    }),
    winCool: new THREE.MeshStandardMaterial({
      name: 'distant_win_cool',
      color: 0x262e3a,
      emissive: 0xd8ecff,
      emissiveIntensity: 0,
      roughness: 0.24,
    }),
    lamp: new THREE.MeshStandardMaterial({
      name: 'distant_street_lamp',
      color: 0x2a2d33,
      emissive: 0xffb354,
      emissiveIntensity: 0,
      roughness: 0.30,
    }),
  };

  // Expose to atmosphere.js so distant windows & streetlamps glow at dusk/night and stay dark in daytime
  mats.distantWinLitList = [{ material: sharedMats.winWarm }, { material: sharedMats.winCool }];
  mats.distantLampList = [{ material: sharedMats.lamp }];

  // Terrain-conforming flat grey asphalt road ribbon builder (single draw call for entire outer road network)
  const roadPos = [];
  const roadIdx = [];
  const pushRoadStrip = (x0, z0, x1, z1, width, yOff = 0.24) => {
    const dx = x1 - x0;
    const dz = z1 - z0;
    const len = Math.hypot(dx, dz);
    if (len < 1.0) return;
    const steps = Math.max(2, Math.ceil(len / 18));
    const nx = (-dz / len) * (width * 0.5);
    const nz = (dx / len) * (width * 0.5);
    const baseVert = roadPos.length / 3;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const cx = x0 + dx * t;
      const cz = z0 + dz * t;
      const lx = cx - nx;
      const lz = cz - nz;
      const rx = cx + nx;
      const rz = cz + nz;
      // Slightly higher clearance on curved hillside slopes so coarse outer terrain triangles never clip the ribbon
      const hL = terrainHeightAt(lx, lz);
      const hR = terrainHeightAt(rx, rz);
      const slopeBoost = (hL > 0.4 || hR > 0.4) ? 0.16 : 0.0;
      const ly = hL + yOff + slopeBoost;
      const ry = hR + yOff + slopeBoost;
      roadPos.push(lx, ly, lz, rx, ry, rz);
      if (i < steps) {
        const a = baseVert + i * 2;
        const b = a + 1;
        const c = a + 2;
        const d = a + 3;
        roadIdx.push(a, b, c, b, d, c);
      }
    }
  };
  const pushRoadPolyline = (pts, width, yOff = 0.24) => {
    if (!pts || pts.length < 2) return;
    const baseVert = roadPos.length / 3;
    for (let i = 0; i < pts.length; i++) {
      const prev = pts[Math.max(0, i - 1)];
      const next = pts[Math.min(pts.length - 1, i + 1)];
      const dx = next[0] - prev[0];
      const dz = next[1] - prev[1];
      const len = Math.hypot(dx, dz) || 1.0;
      const nx = (-dz / len) * (width * 0.5);
      const nz = (dx / len) * (width * 0.5);
      const lx = pts[i][0] - nx;
      const lz = pts[i][1] - nz;
      const rx = pts[i][0] + nx;
      const rz = pts[i][1] + nz;
      const hL = terrainHeightAt(lx, lz);
      const hR = terrainHeightAt(rx, rz);
      const slopeBoost = (hL > 0.4 || hR > 0.4) ? 0.16 : 0.0;
      roadPos.push(lx, hL + yOff + slopeBoost, lz, rx, hR + yOff + slopeBoost, rz);
      if (i < pts.length - 1) {
        const a = baseVert + i * 2;
        const b = a + 1;
        const c = a + 2;
        const d = a + 3;
        roadIdx.push(a, b, c, b, d, c);
      }
    }
  };

  // Curated contemporary Japanese architectural color palette:
  // washi paper, pale bamboo, pure white, charred cedar black, raw concrete, warm hinoki wood, muted indigo & clay
  const bodyPalette = [
    new THREE.Color(0xf3f2ee), // pure gallery white (`漆喰白`)
    new THREE.Color(0xefe8d8), // washi paper cream (`和紙`)
    new THREE.Color(0xdce0cf), // pale bamboo paper (`竹紙`)
    new THREE.Color(0xc5ccb8), // muted bamboo celadon (`若竹灰`)
    new THREE.Color(0xd9d4c7), // warm unbleached linen (`生成り`)
    new THREE.Color(0xa6abb0), // raw architectural concrete (`打放し`)
    new THREE.Color(0x2c3036), // charred cedar black (`焼杉黒`)
    new THREE.Color(0x1f2329), // deep ink black (`墨黒`)
    new THREE.Color(0xc6ab89), // natural hinoki cedar (`檜木`)
    new THREE.Color(0xa17762), // muted terracotta clay (`弁柄土`)
    new THREE.Color(0x3a4a5e), // Japanese indigo slate (`紺青`)
    new THREE.Color(0x6e757e), // cool medium charcoal (`鈍色`)
  ];
  const roofPalette = [
    new THREE.Color(0x24272d), // deep sumi black tile
    new THREE.Color(0x3b4048), // charcoal kawara
    new THREE.Color(0x7c838c), // matte galvalume silver-grey
    new THREE.Color(0x5d473a), // warm umber tile
    new THREE.Color(0x2a3b4e), // deep indigo metal
    new THREE.Color(0x6e4334), // muted terracotta tile
    new THREE.Color(0x3a4c44), // moss-bamboo dark green
    new THREE.Color(0xdcd8ce), // minimalist pale stone/white roof
  ];

  const dummy = new THREE.Object3D();
  const makeRecords = () => ({
    bodies: [],
    roofs: [],
    gableRoofs: [],
    hipRoofs: [],
    shedRoofs: [],
    pyramidRoofs: [],
    darkWins: [],
    warmWins: [],
    coolWins: [],
    lamps: [],
    pads: [],
    roads: [],
  });

  const pushBuilding = (rec, cx, cz, w, d, h, rotY, isMidRise, farRing = false, plotIdx = -1) => {
    const baseY = terrainHeightAt(cx, cz);
    const skirt = baseY > 0.25 ? 2.8 : 0.4;
    const totalH = h + skirt;
    const bodyCol = bodyPalette[Math.floor(rnd() * bodyPalette.length)];
    rec.bodies.push({
      x: cx, y: baseY + (h - skirt) * 0.5, z: cz,
      sx: w, sy: totalH, sz: d, ry: rotY, color: bodyCol,
    });
    const roofCol = roofPalette[Math.floor(rnd() * roofPalette.length)];
    const cos = Math.cos(rotY);
    const sin = Math.sin(rotY);

    // 1. Expressive Japanese architectural roof variety:
    //    gable triangles (gentle & steep), pointed pyramids, hip roofs, single-slope sheds, and flat cubes
    if (isMidRise) {
      const mPick = rnd();
      if (mPick < 0.80) {
        rec.roofs.push({
          x: cx, y: baseY + h + 0.28, z: cz,
          sx: w + 0.35, sy: 0.56, sz: d + 0.35, ry: rotY, color: roofCol,
        });
        if (rnd() < 0.55 && w > 10 && d > 9) {
          const phW = w * (0.26 + rnd() * 0.16);
          const phD = d * (0.26 + rnd() * 0.16);
          const phH = 2.2 + rnd() * 1.5;
          const plx = (rnd() - 0.5) * (w - phW - 2.2);
          const plz = (rnd() - 0.5) * (d - phD - 2.2);
          const pwx = cx + plx * cos + plz * sin;
          const pwz = cz - plx * sin + plz * cos;
          rec.bodies.push({
            x: pwx, y: baseY + h + 0.56 + phH * 0.5, z: pwz,
            sx: phW, sy: phH, sz: phD, ry: rotY, color: bodyCol,
          });
          rec.roofs.push({
            x: pwx, y: baseY + h + 0.56 + phH + 0.16, z: pwz,
            sx: phW + 0.24, sy: 0.32, sz: phD + 0.24, ry: rotY, color: roofCol,
          });
        }
      } else if (mPick < 0.92) {
        // Modern slanted shed crown on boutique mid-rise
        rec.shedRoofs.push({
          x: cx, y: baseY + h - 0.04, z: cz,
          sx: w + 0.35, sy: 2.0 + rnd() * 1.6, sz: d + 0.35,
          ry: rotY + (rnd() < 0.5 ? 0 : Math.PI), color: roofCol,
        });
      } else {
        // Sculptural pyramidal crown
        rec.pyramidRoofs.push({
          x: cx, y: baseY + h - 0.04, z: cz,
          sx: w + 0.40, sy: 2.6 + rnd() * 1.8, sz: d + 0.40, ry: rotY, color: roofCol,
        });
      }
    } else {
      const rPick = rnd();
      const swapRidge = d > w * 1.08 || (Math.abs(w - d) <= w * 0.12 && rnd() < 0.5);
      const roofRy = swapRidge ? (rotY + Math.PI * 0.5) : rotY;
      const rw = swapRidge ? d : w;
      const rd = swapRidge ? w : d;
      if (rPick < 0.30) {
        // Triangular gable roof (`切妻`): mix of calm slopes and artistic steep A-frame triangles
        const steep = rnd() < 0.32;
        const rh = steep
          ? Math.min(4.2, Math.max(2.4, rd * (0.36 + rnd() * 0.12)))
          : Math.min(2.8, Math.max(1.4, rd * (0.20 + rnd() * 0.08)));
        rec.gableRoofs.push({
          x: cx, y: baseY + h - 0.04, z: cz,
          sx: rw + 0.60, sy: rh, sz: rd + 0.75, ry: roofRy, color: roofCol,
        });
      } else if (rPick < 0.48) {
        // Pointed 4-sided pyramid roof (`宝形屋根`)
        const rh = Math.min(3.8, Math.max(1.7, Math.min(w, d) * (0.26 + rnd() * 0.14)));
        rec.pyramidRoofs.push({
          x: cx, y: baseY + h - 0.04, z: cz,
          sx: w + 0.65, sy: rh, sz: d + 0.65, ry: rotY, color: roofCol,
        });
      } else if (rPick < 0.64) {
        // Classic Japanese hipped roof (`寄棟屋根`)
        const rh = Math.min(2.6, Math.max(1.4, Math.min(rw, rd) * (0.20 + rnd() * 0.07)));
        rec.hipRoofs.push({
          x: cx, y: baseY + h - 0.04, z: cz,
          sx: rw + 0.72, sy: rh, sz: rd + 0.72, ry: roofRy, color: roofCol,
        });
      } else if (rPick < 0.84) {
        // Contemporary single-slope shed roof (`片流れ屋根`)
        const rh = Math.min(2.6, Math.max(1.1, rd * (0.16 + rnd() * 0.10)));
        const shedRy = roofRy + (rnd() < 0.5 ? 0 : Math.PI);
        rec.shedRoofs.push({
          x: cx, y: baseY + h - 0.04, z: cz,
          sx: rw + 0.48, sy: rh, sz: rd + 0.52, ry: shedRy, color: roofCol,
        });
      } else {
        // Minimalist flat cube house (`キューブ住宅`)
        rec.roofs.push({
          x: cx, y: baseY + h + 0.20, z: cz,
          sx: w + 0.22, sy: 0.40, sz: d + 0.22, ry: rotY, color: roofCol,
        });
      }
    }

    // 2. Artistic, asymmetrical Japanese window composition:
    //    deliberate blank storeys for architectural negative space, mixing sleek narrow horizontal
    //    ribbons, large picture windows, and small off-center square/vertical accent windows.
    const floors = isMidRise
      ? Math.min(farRing ? 5 : 8, Math.max(3, Math.floor((h - 1.2) / 3.4)))
      : (h >= 8.2 ? 3 : (h >= 5.0 ? 2 : 1));
    const floorH = (h - 0.65) / floors;

    const pushWin = (faceDepth, faceYaw, lx, wy, winW, winH, litChance) => {
      if (wy + winH * 0.5 > baseY + h - 0.30 || wy - winH * 0.5 < baseY + 0.35) return;
      const fCos = Math.cos(faceYaw);
      const fSin = Math.sin(faceYaw);
      const lz = faceDepth * 0.5 + 0.06;
      const wx = cx + lx * fCos + lz * fSin;
      const wz = cz - lx * fSin + lz * fCos;
      const target = rnd() < litChance
        ? (rnd() < 0.72 ? rec.warmWins : rec.coolWins)
        : rec.darkWins;
      target.push({ x: wx, y: wy, z: wz, sx: winW, sy: winH, sz: 1, ry: faceYaw });
    };

    const addArtisticFace = (faceSpan, faceDepth, faceYaw, isSide) => {
      if (faceSpan < 4.2) return;
      // Pick an architectural window motif per facade so each building has personality
      const motif = rnd();
      let placedAny = false;
      for (let f = 0; f < floors; f++) {
        // Intentional blank storeys (especially on side walls & modern houses) for crisp negative space
        const skipProb = isSide ? 0.52 : (isMidRise ? 0.22 : (floors > 1 ? 0.32 : 0.12));
        if (placedAny && rnd() < skipProb) continue;
        const wy = baseY + 0.50 + (f + 0.54) * floorH;
        const litChance = isMidRise ? 0.46 : 0.40;
        const styleRoll = (motif * 0.5 + rnd() * 0.5);

        if (styleRoll < 0.50) {
          // Sleek narrow horizontal ribbon window (`横長スリット窓`)
          const winH = isMidRise ? (0.85 + rnd() * 0.25) : (0.72 + rnd() * 0.24);
          const winW = Math.max(1.8, Math.min(faceSpan - 1.2, faceSpan * (0.40 + rnd() * 0.36)));
          const maxShift = Math.max(0, (faceSpan - winW - 1.2) * 0.5);
          const lx = (rnd() - 0.5) * 2 * maxShift;
          pushWin(faceDepth, faceYaw, lx, wy, winW, winH, litChance);
          placedAny = true;
        } else if (styleRoll < 0.74) {
          // Large expressive picture / living-room window (`大開口`) — offset asymmetrically
          const winH = Math.min(floorH * 0.68, isMidRise ? (1.45 + rnd() * 0.35) : (1.50 + rnd() * 0.45));
          const winW = Math.max(1.8, Math.min(faceSpan - 1.6, faceSpan * (0.28 + rnd() * 0.24)));
          const maxShift = Math.max(0, (faceSpan - winW - 1.4) * 0.5);
          const lx = (rnd() < 0.5 ? -1 : 1) * (0.35 + rnd() * 0.65) * maxShift;
          pushWin(faceDepth, faceYaw, lx, wy, winW, winH, litChance + 0.08);
          // Optionally pair with one tiny accent window on the opposite side for asymmetry
          if (faceSpan > 7.5 && rnd() < 0.45) {
            const smallW = 0.85 + rnd() * 0.45;
            const smallH = 0.85 + rnd() * 0.45;
            const oppX = -Math.sign(lx || 1) * (faceSpan * 0.5 - smallW * 0.5 - 1.0);
            if (Math.abs(oppX - lx) > (winW + smallW) * 0.5 + 0.8) {
              pushWin(faceDepth, faceYaw, oppX, wy + (rnd() - 0.5) * 0.25, smallW, smallH, litChance);
            }
          }
          placedAny = true;
        } else {
          // Small poetic accent window(s): 1-2 off-center small square or narrow vertical slit windows
          const count = (faceSpan > 8.5 && rnd() < 0.55) ? 2 : 1;
          const isSlit = rnd() < 0.42;
          for (let k = 0; k < count; k++) {
            const winW = isSlit ? (0.65 + rnd() * 0.25) : (0.95 + rnd() * 0.55);
            const winH = isSlit ? Math.min(floorH * 0.72, 1.45 + rnd() * 0.45) : (0.90 + rnd() * 0.45);
            const anchor = count === 2
              ? ((k === 0 ? -0.26 : 0.26) + (rnd() - 0.5) * 0.14) * faceSpan
              : ((rnd() - 0.5) * 0.62) * Math.max(0, faceSpan - winW - 1.4);
            pushWin(faceDepth, faceYaw, anchor, wy, winW, winH, litChance);
          }
          placedAny = true;
        }
      }
    };

    // Compose front, back, and side facades so every wall has windows
    addArtisticFace(w, d, rotY, false);
    addArtisticFace(w, d, rotY + Math.PI, false);
    addArtisticFace(d, w, rotY + Math.PI * 0.5, true);
    addArtisticFace(d, w, rotY - Math.PI * 0.5, true);

    if (!farRing) {
      for (let f = 0; f < floors; f++) {
        registerWorldSurface(mats, {
          cx, cz, yaw: rotY, halfW: w * 0.5, halfD: d * 0.5,
          topY: baseY + 0.14 + f * floorH, plotIdx,
        });
      }
    }
    registerWorldSurface(mats, {
      cx, cz, yaw: rotY, halfW: w * 0.5, halfD: d * 0.5,
      topY: baseY + h + (isMidRise ? 0.56 : 0.45), plotIdx,
    });
  };

  const buildInstancedLayer = (name, list, mat, { useColor = false, receiveShadow = false, geo = unitBox } = {}) => {
    if (!list.length) return null;
    const mesh = new THREE.InstancedMesh(geo, mat, list.length);
    mesh.name = name;
    mesh.castShadow = false;
    mesh.receiveShadow = receiveShadow;
    mesh.frustumCulled = false;
    for (let i = 0; i < list.length; i++) {
      const it = list[i];
      dummy.position.set(it.x, it.y, it.z);
      dummy.rotation.set(0, it.ry || 0, 0);
      dummy.scale.set(it.sx, it.sy, it.sz);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
      if (useColor && it.color) mesh.setColorAt(i, it.color);
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (useColor && mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    return mesh;
  };

  const assembleGroup = (name, rec, { receiveShadow = false } = {}) => {
    const g = new THREE.Group();
    g.name = name;
    const layers = [
      buildInstancedLayer(`${name}_pads`, rec.pads, sharedMats.ground, { receiveShadow }),
      buildInstancedLayer(`${name}_roads`, rec.roads, sharedMats.road, { receiveShadow }),
      buildInstancedLayer(`${name}_bodies`, rec.bodies, sharedMats.body, { useColor: true, receiveShadow }),
      buildInstancedLayer(`${name}_roofs`, rec.roofs, sharedMats.roof, { useColor: true, receiveShadow }),
      buildInstancedLayer(`${name}_roofs_gable`, rec.gableRoofs, sharedMats.roof, { useColor: true, receiveShadow, geo: unitGableRoof }),
      buildInstancedLayer(`${name}_roofs_hip`, rec.hipRoofs, sharedMats.roof, { useColor: true, receiveShadow, geo: unitHipRoof }),
      buildInstancedLayer(`${name}_roofs_shed`, rec.shedRoofs, sharedMats.roof, { useColor: true, receiveShadow, geo: unitShedRoof }),
      buildInstancedLayer(`${name}_roofs_pyramid`, rec.pyramidRoofs, sharedMats.roof, { useColor: true, receiveShadow, geo: unitPyramidRoof }),
      buildInstancedLayer(`${name}_win_dark`, rec.darkWins, sharedMats.winDark, { geo: unitWindowQuad }),
      buildInstancedLayer(`${name}_win_warm`, rec.warmWins, sharedMats.winWarm, { geo: unitWindowQuad }),
      buildInstancedLayer(`${name}_win_cool`, rec.coolWins, sharedMats.winCool, { geo: unitWindowQuad }),
      buildInstancedLayer(`${name}_lamps`, rec.lamps, sharedMats.lamp),
    ];
    for (const m of layers) if (m) g.add(m);
    return g;
  };

  // A. Dynamic fillers for empty hero plots (PLOTS[1..8]) — auto-hidden when a model is placed on that plot.
  // Every internal cross-road extends all the way to the exact curved centerlines of the surrounding
  // core avenues (zero dead-end islands), while A2/A3 stop cleanly north of the z = 112 railway viaduct.
  const PLOT_BOUNDS = {
    1: { westAx: -460, eastAx: -182, northZ: -122, southZ: null, nsOff: 38 },
    2: { westAx: 182, eastAx: 460, northZ: -122, southZ: null, nsOff: 38 },
    3: { westAx: -460, eastAx: -182, northZ: -362, southZ: -198, nsOff: 38 },
    4: { westAx: -182, eastAx: 182, northZ: -362, southZ: -198, nsOff: 52 },
    5: { westAx: 182, eastAx: 460, northZ: -362, southZ: -198, nsOff: 38 },
    6: { westAx: -460, eastAx: -182, northZ: -714, southZ: -538, nsOff: 38 },
    7: { westAx: -182, eastAx: 182, northZ: -714, southZ: -538, nsOff: 52 },
    8: { westAx: 182, eastAx: 460, northZ: -714, southZ: -538, nsOff: 38 },
  };
  const plotFillers = new Map();
  for (let pIdx = 1; pIdx < PLOTS.length; pIdx++) {
    const plot = PLOTS[pIdx];
    const pb = PLOT_BOUNDS[pIdx];
    const rec = makeRecords();
    const padW = (pIdx === 1 || pIdx === 2) ? 234 : 212;
    const padD = (pIdx === 1 || pIdx === 2) ? 148 : 138;
    rec.pads.push({ x: plot.x, y: 0.11, z: plot.z, sx: padW, sy: 0.06, sz: padD, ry: 0 });

    // Primary E-W street through plot center connecting seamlessly to both West and East core N-S avenues
    const xW = secondaryAvenueX(pb.westAx, plot.z);
    const xE = secondaryAvenueX(pb.eastAx, plot.z);
    rec.roads.push({ x: (xW + xE) * 0.5, y: 0.15, z: plot.z, sx: Math.max(10, xE - xW + 2.0), sy: 0.05, sz: 8.4, ry: 0 });

    // For A2/A3 (south side bordered by z = 112 railway viaduct), add a southern collector road at z = plot.z + 68 (z = 90)
    // linking west & east avenues so both N-S filler lanes terminate cleanly at T-junctions instead of dead-ending.
    const southEdgeZ = pb.southZ === null ? (plot.z + 68) : null;
    if (southEdgeZ !== null) {
      const sxW = secondaryAvenueX(pb.westAx, southEdgeZ);
      const sxE = secondaryAvenueX(pb.eastAx, southEdgeZ);
      rec.roads.push({ x: (sxW + sxE) * 0.5, y: 0.15, z: southEdgeZ, sx: Math.max(10, sxE - sxW + 2.0), sy: 0.05, sz: 7.4, ry: 0 });
    }

    // Two N-S streets connecting cleanly from the North core E-W avenue to the South core E-W avenue (or collector)
    const nsOff = pb.nsOff;
    for (const s of [-1, 1]) {
      const rx = plot.x + s * nsOff;
      const zN = ewAvenueZ(pb.northZ, rx);
      const zS = pb.southZ !== null ? ewAvenueZ(pb.southZ, rx) : southEdgeZ;
      rec.roads.push({ x: rx, y: 0.135, z: (zN + zS) * 0.5, sx: 7.4, sy: 0.05, sz: Math.max(10, zS - zN + 2.0), ry: 0 });
    }

    // 3x2 neighborhood sub-blocks framed strictly inside the internal asphalt cross-roads
    const subBandsX = [
      [plot.x - padW * 0.5 + 4, plot.x - nsOff - 5.5],
      [plot.x - nsOff + 5.5, plot.x + nsOff - 5.5],
      [plot.x + nsOff + 5.5, plot.x + padW * 0.5 - 4],
    ];
    const subBandsZ = [
      [plot.z - padD * 0.5 + 4, plot.z - 6.0],
      [plot.z + 6.0, (southEdgeZ !== null ? southEdgeZ - 5.5 : plot.z + padD * 0.5 - 4)],
    ];
    for (const [subX0, subX1] of subBandsX) {
      if (subX1 - subX0 < 12) continue;
      for (const [subZ0, subZ1] of subBandsZ) {
        if (subZ1 - subZ0 < 12) continue;
        const rows = Math.max(1, Math.floor((subZ1 - subZ0) / 16));
        const rowStep = (subZ1 - subZ0) / rows;
        for (let row = 0; row < rows; row++) {
          const cz = subZ0 + (row + 0.5) * rowStep;
          let cx = subX0 + 2;
          while (cx < subX1 - 8) {
            const isMidRise = rnd() < 0.13;
            const w = isMidRise ? 12 + rnd() * 5.5 : 7.5 + rnd() * 3.8;
            const d = Math.min(rowStep - 2.6, isMidRise ? 9.5 + rnd() * 3.0 : 7.2 + rnd() * 3.2);
            const hPick = rnd();
            const h = isMidRise
              ? (12.5 + rnd() * 8.5)
              : (hPick < 0.22 ? (3.5 + rnd() * 1.2) : (hPick < 0.80 ? (5.4 + rnd() * 2.0) : (8.2 + rnd() * 2.2)));
            if (cx + w > subX1 - 1.5) break;
            if (rnd() > 0.08) {
              pushBuilding(rec, cx + w * 0.5, cz, w - 0.8, Math.max(5.2, d - 0.8), h, (rnd() - 0.5) * 0.06, isMidRise, false, pIdx);
            }
            cx += w + 1.6 + rnd() * 1.4;
          }
        }
      }
    }
    // Streetlamp glow dots along the plot's internal cross-lanes
    for (let lx = xW + 24; lx <= xE - 24; lx += 30) {
      rec.lamps.push({ x: lx, y: 4.8, z: plot.z, sx: 0.55, sy: 0.55, sz: 0.55, ry: 0 });
    }
    for (const s of [-1, 1]) {
      const rx = plot.x + s * nsOff;
      for (let lz = plot.z - 54; lz <= plot.z + 54; lz += 27) {
        rec.lamps.push({ x: rx, y: 4.8, z: lz, sx: 0.55, sy: 0.55, sz: 0.55, ry: 0 });
      }
    }
    const fillerGroup = assembleGroup(`plot_filler_${pIdx}`, rec, { receiveShadow: true });
    parentGroup.add(fillerGroup);
    plotFillers.set(pIdx, fillerGroup);
  }

  // B. Massive distant ultra-low-poly urban sprawl ring (~4.5 km x 4.0 km) with a unified,
  // topologically connected arterial road grid that continues every core avenue cleanly out
  // to a closed perimeter ring road — zero gaps, zero dead-end stubs, zero buildings on roads.
  const sprawlRec = makeRecords();
  const STEP = 120;
  const coreNsXs = [...(roadsCfg?.nsAvenueXs ?? [-600, -460, -182, 182, 460, 600])].sort((a, b) => a - b);
  const coreEwZs = [...(roadsCfg?.northEwZs ?? [-714, -538, -452, -362, -198, -122]), ...(roadsCfg?.ewCrossZs ?? [144, 232, 324, 436, 526, 594])].sort((a, b) => a - b);
  const coreNsSet = new Set(coreNsXs);
  const coreEwSet = new Set(coreEwZs);
  const coreXMin = coreNsXs[0] ?? -600;
  const coreXMax = coreNsXs[coreNsXs.length - 1] ?? 600;
  const coreZMin = coreEwZs[0] ?? -714;
  const coreZMax = coreEwZs[coreEwZs.length - 1] ?? 594;

  // Build unified sorted arterial X and Z coordinate lines:
  // - Inside the core span: use every actual core avenue + clean bisectors (0, ±321 on X; -626, -280, +22 on Z)
  // - Outside the core span: step outward cleanly every 120 m to the distant city perimeter
  const dedupeSorted = (arr, minGap = 28) => {
    const s = [...arr].sort((a, b) => a - b);
    const out = [];
    for (const v of s) {
      if (!out.length || v - out[out.length - 1] >= minGap) out.push(v);
    }
    return out;
  };
  const rawXs = [...coreNsXs, -321, 0, 321];
  for (let x = coreXMin - STEP; x >= -2280; x -= STEP) rawXs.push(x);
  for (let x = coreXMax + STEP; x <= 2280; x += STEP) rawXs.push(x);
  const allXs = dedupeSorted(rawXs, 36);

  const rawZs = [...coreEwZs, -626, -280, 22];
  for (let z = coreZMin - STEP; z >= -2274; z -= STEP) rawZs.push(z);
  for (let z = coreZMax + STEP; z <= 1674; z += STEP) rawZs.push(z);
  const allZs = dedupeSorted(rawZs, 36);

  const coreIxMin = allXs.indexOf(coreXMin);
  const coreIxMax = allXs.indexOf(coreXMax);
  const coreIzMin = allZs.indexOf(coreZMin);
  const coreIzMax = allZs.indexOf(coreZMax);

  // Continuous 2D node mapping (ix, iz) -> [worldX, worldZ]:
  // Snaps every boundary intersection directly onto the core town's exact curved perimeter avenues
  // and smoothly eases each continuing core arterial out into the straight outer grid over 180 m.
  const EASE_SPAN = 180;
  const smoothDecay = (d) => {
    if (d <= 0) return 1.0;
    if (d >= EASE_SPAN) return 0.0;
    const t = d / EASE_SPAN;
    return 1.0 - t * t * (3 - 2 * t);
  };

  const nodeCoords = Array.from({ length: allXs.length }, () => new Array(allZs.length));
  for (let ix = 0; ix < allXs.length; ix++) {
    const xb = allXs[ix];
    for (let iz = 0; iz < allZs.length; iz++) {
      const zb = allZs[iz];
      let px = xb;
      let pz = zb;

      // 1. X alignment to curved core N-S avenues & perimeter roads
      if (ix >= coreIxMin && ix <= coreIxMax) {
        if (ix === coreIxMin || ix === coreIxMax) {
          // West / East core perimeter roads (±600)
          const zClamped = Math.max(coreZMin, Math.min(coreZMax, zb));
          const xEdge = secondaryAvenueX(xb, zClamped);
          const distOutsideZ = zb < coreZMin ? (coreZMin - zb) : (zb > coreZMax ? (zb - coreZMax) : 0);
          px = xb + (xEdge - xb) * smoothDecay(distOutsideZ);
        } else if (coreNsSet.has(xb)) {
          // Continuing interior core N-S avenues (±460, ±182)
          if (zb <= coreZMin) {
            const xEdge = secondaryAvenueX(xb, coreZMin);
            px = xb + (xEdge - xb) * smoothDecay(coreZMin - zb);
          } else if (zb >= coreZMax) {
            const xEdge = secondaryAvenueX(xb, coreZMax);
            px = xb + (xEdge - xb) * smoothDecay(zb - coreZMax);
          }
        } else if (xb === 0 && zb >= coreZMax) {
          // Shotengai Promenade central axis continuing smoothly southward from z = 596
          const xEdge = promenadeCenterX(Math.min(596, coreZMax));
          px = xb + (xEdge - xb) * smoothDecay(zb - coreZMax);
        }
      } else {
        // First outer ring columns gently echo the ±600 perimeter curve so inner edge blocks keep uniform width
        const distOutsideX = xb < coreXMin ? (coreXMin - xb) : (xb - coreXMax);
        if (distOutsideX < EASE_SPAN && zb >= coreZMin && zb <= coreZMax) {
          const perimX = xb < coreXMin ? coreXMin : coreXMax;
          const xShift = secondaryAvenueX(perimX, zb) - perimX;
          px = xb + xShift * smoothDecay(distOutsideX) * 0.55;
        }
      }

      // 2. Z alignment to curved core E-W avenues & perimeter roads
      if (iz >= coreIzMin && iz <= coreIzMax) {
        if (iz === coreIzMin || iz === coreIzMax) {
          // North / South core perimeter roads (-714, +594)
          const xClamped = Math.max(coreXMin, Math.min(coreXMax, px));
          const zEdge = ewAvenueZ(zb, xClamped);
          const distOutsideX = xb < coreXMin ? (coreXMin - xb) : (xb > coreXMax ? (xb - coreXMax) : 0);
          pz = zb + (zEdge - zb) * smoothDecay(distOutsideX);
        } else if (coreEwSet.has(zb)) {
          // Continuing interior core E-W avenues (-538..-122, 144..526)
          if (xb <= coreXMin) {
            const xEdge = secondaryAvenueX(coreXMin, zb);
            const zEdge = ewAvenueZ(zb, xEdge);
            pz = zb + (zEdge - zb) * smoothDecay(coreXMin - xb);
          } else if (xb >= coreXMax) {
            const xEdge = secondaryAvenueX(coreXMax, zb);
            const zEdge = ewAvenueZ(zb, xEdge);
            pz = zb + (zEdge - zb) * smoothDecay(xb - coreXMax);
          }
        }
      } else {
        const distOutsideZ = zb < coreZMin ? (coreZMin - zb) : (zb - coreZMax);
        if (distOutsideZ < EASE_SPAN && xb >= coreXMin && xb <= coreXMax) {
          const perimZ = zb < coreZMin ? coreZMin : coreZMax;
          const zShift = ewAvenueZ(perimZ, Math.max(coreXMin, Math.min(coreXMax, px))) - perimZ;
          pz = zb + zShift * smoothDecay(distOutsideZ) * 0.55;
        }
      }

      nodeCoords[ix][iz] = [px, pz];
    }
  }

  // Classify every grid cell [ix..ix+1] x [iz..iz+1]:
  // Active cells form one solid, contiguous urban footprint around the core town (no random holes that break roads).
  const nCellsX = allXs.length - 1;
  const nCellsZ = allZs.length - 1;
  const cellActive = Array.from({ length: nCellsX }, () => new Uint8Array(nCellsZ));
  const cellDist = Array.from({ length: nCellsX }, () => new Float32Array(nCellsZ));
  const isCoreCell = (ix, iz) => (
    ix >= coreIxMin && ix < coreIxMax && iz >= coreIzMin && iz < coreIzMax
  );

  for (let ix = 0; ix < nCellsX; ix++) {
    for (let iz = 0; iz < nCellsZ; iz++) {
      if (isCoreCell(ix, iz)) continue;
      const p00 = nodeCoords[ix][iz];
      const p10 = nodeCoords[ix + 1][iz];
      const p11 = nodeCoords[ix + 1][iz + 1];
      const p01 = nodeCoords[ix][iz + 1];
      const cx = (p00[0] + p10[0] + p11[0] + p01[0]) * 0.25;
      const cz = (p00[1] + p10[1] + p11[1] + p01[1]) * 0.25;
      // Gentle organic city boundary around the lowland basin & hillside flanks
      const ang = Math.atan2(cz + 240, cx);
      const wave = 1.0 + 0.055 * Math.sin(ang * 3.0 + 0.7) + 0.035 * Math.cos(ang * 5.0 - 0.4);
      const dNorm = Math.hypot(cx / (2180 * wave), (cz + 260) / (1960 * wave));
      cellDist[ix][iz] = dNorm;
      if (dNorm <= 1.0) {
        cellActive[ix][iz] = 1;
      }
    }
  }

  // 1. Draw every arterial road segment bordering at least one active outer block.
  //    Every intersection joins exact nodeCoords, creating a 100% closed, connected graph
  //    that seamlessly meets the core town's curved perimeter avenues on all 4 sides.
  //    E-W roads sit +0.02 m above N-S roads so crossings never z-fight.
  const isCoreInteriorH = (ix, iz) => (
    ix >= coreIxMin && ix < coreIxMax && iz >= coreIzMin && iz <= coreIzMax
  );
  const isCoreInteriorV = (ix, iz) => (
    ix >= coreIxMin && ix <= coreIxMax && iz >= coreIzMin && iz < coreIzMax
  );

  for (let iz = 0; iz < allZs.length; iz++) {
    const isMajorEw = coreEwSet.has(allZs[iz]) || Math.abs(allZs[iz] - 22) < 1 || Math.abs(allZs[iz] + 280) < 1;
    const roadW = isMajorEw ? 12.2 : 10.6;
    for (let ix = 0; ix < nCellsX; ix++) {
      if (isCoreInteriorH(ix, iz)) continue;
      const hasS = iz < nCellsZ && cellActive[ix][iz] === 1;
      const hasN = iz > 0 && cellActive[ix][iz - 1] === 1;
      if (!hasS && !hasN) continue;
      const a = nodeCoords[ix][iz];
      const b = nodeCoords[ix + 1][iz];
      // Sample curved bridge on the immediate core-to-outer transition edge so it meets the core road cleanly
      if ((ix === coreIxMin - 1 || ix === coreIxMax) && iz >= coreIzMin && iz <= coreIzMax) {
        const pts = [];
        const segs = 6;
        for (let k = 0; k <= segs; k++) {
          const t = k / segs;
          const s = t * t * (3 - 2 * t);
          pts.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * s]);
        }
        pushRoadPolyline(pts, roadW, 0.24);
      } else {
        pushRoadStrip(a[0], a[1], b[0], b[1], roadW, 0.24);
      }
    }
  }

  for (let ix = 0; ix < allXs.length; ix++) {
    const isMajorNs = coreNsSet.has(allXs[ix]) || allXs[ix] === 0;
    const roadW = isMajorNs ? 12.2 : 10.6;
    for (let iz = 0; iz < nCellsZ; iz++) {
      if (isCoreInteriorV(ix, iz)) continue;
      const hasE = ix < nCellsX && cellActive[ix][iz] === 1;
      const hasW = ix > 0 && cellActive[ix - 1][iz] === 1;
      if (!hasE && !hasW) continue;
      const a = nodeCoords[ix][iz];
      const b = nodeCoords[ix][iz + 1];
      if ((iz === coreIzMin - 1 || iz === coreIzMax) && ix >= coreIxMin && ix <= coreIxMax) {
        const pts = [];
        const segs = 6;
        for (let k = 0; k <= segs; k++) {
          const t = k / segs;
          const s = t * t * (3 - 2 * t);
          pts.push([a[0] + (b[0] - a[0]) * s, a[1] + (b[1] - a[1]) * t]);
        }
        pushRoadPolyline(pts, roadW, 0.215);
      } else {
        pushRoadStrip(a[0], a[1], b[0], b[1], roadW, 0.215);
      }
    }
  }

  // Identify active horizontal railway/tram corridors so distant blocks never place buildings
  // on the right-of-way and the elevated/ground track extends seamlessly across the entire map.
  const activeTrams = (Array.isArray(pcgLayers) ? pcgLayers : []).filter(
    (layer) => layer && layer.kind === 'tram' && layer.enabled !== false && layer.anchor !== 'spline',
  );
  const railCorridors = activeTrams.map((layer) => {
    const isElevated = layer.mode !== 'ground_tram' && (layer.deckHeight ?? 8.2) >= 4.2;
    const isFull4 = layer.trackLayout === 'full_4track';
    const outerAbs = isFull4 ? 6.10 : 2.05;
    return {
      layer,
      z: layer.alongZ ?? 124,
      fromX: Math.min(layer.fromX ?? -604, layer.toX ?? 604),
      toX: Math.max(layer.fromX ?? -604, layer.toX ?? 604),
      deckH: isElevated ? (layer.deckHeight ?? 8.2) : 0.14,
      isElevated,
      isFull4,
      outerAbs,
      halfClear: outerAbs + 5.8,
    };
  });
  const hitsRailCorridor = (z, halfDepth = 0) => {
    for (let i = 0; i < railCorridors.length; i++) {
      if (Math.abs(z - railCorridors[i].z) < halfDepth + railCorridors[i].halfClear + 2.2) return true;
    }
    return false;
  };

  // 2. Populate low-poly urban blocks & connected internal cross-lanes strictly inside each active quad
  const bilerp = (p00, p10, p11, p01, u, v) => [
    (1 - u) * (1 - v) * p00[0] + u * (1 - v) * p10[0] + u * v * p11[0] + (1 - u) * v * p01[0],
    (1 - u) * (1 - v) * p00[1] + u * (1 - v) * p10[1] + u * v * p11[1] + (1 - u) * v * p01[1],
  ];

  for (let ix = 0; ix < nCellsX; ix++) {
    for (let iz = 0; iz < nCellsZ; iz++) {
      if (!cellActive[ix][iz]) continue;
      const distNorm = cellDist[ix][iz];
      const p00 = nodeCoords[ix][iz];
      const p10 = nodeCoords[ix + 1][iz];
      const p11 = nodeCoords[ix + 1][iz + 1];
      const p01 = nodeCoords[ix][iz + 1];
      const spanX = Math.hypot((p10[0] - p00[0] + p11[0] - p01[0]) * 0.5, (p10[1] - p00[1] + p11[1] - p01[1]) * 0.5);
      const spanZ = Math.hypot((p01[0] - p00[0] + p11[0] - p10[0]) * 0.5, (p01[1] - p00[1] + p11[1] - p10[1]) * 0.5);
      if (spanX < 28 || spanZ < 28) continue;

      const blockCenter = bilerp(p00, p10, p11, p01, 0.5, 0.5);
      const bx = blockCenter[0];
      const bz = blockCenter[1];
      const quadYaw = Math.atan2(p10[1] - p00[1], p10[0] - p00[0]);

      // Internal cross-lanes connect edge-to-edge right into the four bounding arterial roads
      const mW = bilerp(p00, p10, p11, p01, 0.0, 0.5);
      const mE = bilerp(p00, p10, p11, p01, 1.0, 0.5);
      const hasLaneX = distNorm < 0.78 && spanZ >= 72 && !hitsRailCorridor((mW[1] + mE[1]) * 0.5, 3.0);
      const hasLaneZ = distNorm < 0.78 && spanX >= 72;
      if (hasLaneX) {
        pushRoadStrip(mW[0], mW[1], mE[0], mE[1], 5.2, 0.20);
      }
      if (hasLaneZ) {
        const mN = bilerp(p00, p10, p11, p01, 0.5, 0.0);
        const mS = bilerp(p00, p10, p11, p01, 0.5, 1.0);
        pushRoadStrip(mN[0], mN[1], mS[0], mS[1], 5.2, 0.19);
      }

      // Arterial streetlamp dots spaced along the north & west edges of each active block
      if (distNorm < 0.90) {
        const lampsPerEdge = distNorm < 0.62 ? 2 : 1;
        for (let li = 0; li < lampsPerEdge; li++) {
          const t = (li + 0.5) / lampsPerEdge;
          const lp = bilerp(p00, p10, p11, p01, t, 0.0);
          if (hitsRailCorridor(lp[1], 1.0)) continue;
          sprawlRec.lamps.push({
            x: lp[0], y: terrainHeightAt(lp[0], lp[1]) + 5.2, z: lp[1],
            sx: 0.95, sy: 0.95, sz: 0.95, ry: 0,
          });
        }
      }

      // Soft outskirts density taper (buildings thin out near city edge while arterial ring stays intact)
      const fillDensity = distNorm < 0.68 ? 0.86 : Math.max(0.28, 0.86 - (distNorm - 0.68) * 1.65);
      const nearArterial =
        Math.abs(bx) < 220 ||
        Math.abs(Math.abs(bx) - 660) < 130 ||
        Math.abs(bz) < 180 ||
        Math.abs(bz + 740) < 140;

      // Subdivide each quadrant (or full block when no internal cross-lane) with clean road setbacks
      const uRanges = hasLaneZ
        ? [[9.5 / spanX, 0.5 - 4.8 / spanX], [0.5 + 4.8 / spanX, 1.0 - 9.5 / spanX]]
        : [[9.5 / spanX, 1.0 - 9.5 / spanX]];
      const vRanges = hasLaneX
        ? [[9.5 / spanZ, 0.5 - 4.8 / spanZ], [0.5 + 4.8 / spanZ, 1.0 - 9.5 / spanZ]]
        : [[9.5 / spanZ, 1.0 - 9.5 / spanZ]];

      for (const [u0, u1] of uRanges) {
        const subW = (u1 - u0) * spanX;
        if (subW < 10) continue;
        const cols = Math.max(1, Math.min(3, Math.round(subW / (distNorm < 0.65 ? 24 : 32))));
        const cellW = subW / cols;
        for (const [v0, v1] of vRanges) {
          const subD = (v1 - v0) * spanZ;
          if (subD < 10) continue;
          const rows = Math.max(1, Math.min(3, Math.round(subD / (distNorm < 0.65 ? 24 : 32))));
          const cellD = subD / rows;

          for (let ic = 0; ic < cols; ic++) {
            for (let ir = 0; ir < rows; ir++) {
              if (rnd() > fillDensity) continue;
              const u = u0 + ((ic + 0.5 + (rnd() - 0.5) * 0.16) / cols) * (u1 - u0);
              const v = v0 + ((ir + 0.5 + (rnd() - 0.5) * 0.16) / rows) * (v1 - v0);
              const pt = bilerp(p00, p10, p11, p01, u, v);

              // Height & typology mix matching the core Japanese town:
              // mostly 1-2F low-rise Ikkodate (3.4-7.4 m), some 3F walk-ups (8.2-10.6 m),
              // and occasional 4-8F mid-rise mansions/offices (13-22 m, rare 22-30 m accents along arterials).
              const midProb = nearArterial
                ? (distNorm < 0.58 ? 0.14 : 0.07)
                : (distNorm < 0.58 ? 0.06 : 0.03);
              const isMidRise = rnd() < midProb;
              const rawW = isMidRise ? 12 + rnd() * 7.0 : 7.8 + rnd() * 4.8;
              const rawD = isMidRise ? 10.5 + rnd() * 6.0 : 7.2 + rnd() * 4.2;
              const w = Math.max(5.8, Math.min(rawW, cellW - 2.8));
              const d = Math.max(5.6, Math.min(rawD, cellD - 2.8));
              if (hitsRailCorridor(pt[1], Math.max(w, d) * 0.5)) continue;
              const hPick = rnd();
              const h = isMidRise
                ? (hPick < 0.82 ? (13.0 + rnd() * 8.5) : (22.0 + rnd() * 8.5))
                : (hPick < 0.22 ? (3.4 + rnd() * 1.2) : (hPick < 0.78 ? (5.4 + rnd() * 2.0) : (8.2 + rnd() * 2.4)));
              const yaw = -quadYaw + (Math.floor(rnd() * 4) * Math.PI) * 0.5 + (rnd() - 0.5) * 0.05;
              pushBuilding(sprawlRec, pt[0], pt[1], w, d, h, yaw, isMidRise, distNorm > 0.65);
            }
          }
        }
      }
    }
  }

  const sprawlGroup = assembleGroup('distant_town_sprawl', sprawlRec, { receiveShadow: false });
  if (roadPos.length > 0) {
    const roadGeo = new THREE.BufferGeometry();
    roadGeo.setAttribute('position', new THREE.Float32BufferAttribute(roadPos, 3));
    roadGeo.setIndex(roadIdx);
    roadGeo.computeVertexNormals();
    const roadMesh = new THREE.Mesh(roadGeo, sharedMats.road);
    roadMesh.name = 'distant_road_network';
    roadMesh.castShadow = false;
    roadMesh.receiveShadow = false;
    roadMesh.frustumCulled = false;
    sprawlGroup.add(roadMesh);
  }

  // 3. Full-map railway viaduct / ground-tram extension spanning the entire terrain (x = -11800..+11800).
  // Butt-joints seamlessly into the detailed core viaduct at fromX/toX with identical cross-section & materials,
  // and keeps frustumCulled=false so the entire track across the whole map always renders without cutoffs.
  if (railCorridors.length > 0) {
    const MAP_RAIL_LIMIT_X = 11800;
    const railConcrete = [];
    const railRoofConcrete = [];
    const railParapet = [];
    const railDarkMetal = [];
    const railSilver = [];
    const railBallast = [];
    const railGold = [];
    const railGrass = [];
    const addBoxItem = (list, x, y, z, sx, sy, sz) => {
      list.push({ x, y, z, sx, sy, sz, ry: 0 });
    };
    const roadClearForPier = (px) => {
      for (let i = 0; i < allXs.length; i++) {
        if (Math.abs(px - allXs[i]) < 9.5) return false;
      }
      return true;
    };

    for (const rc of railCorridors) {
      const { z: tz, fromX, toX, deckH, isElevated, isFull4, outerAbs } = rc;
      const trackCenters = isFull4 ? [-6.10, -2.05, 2.05, 6.10] : [-2.05, 2.05];
      const halfGauge = 1.435 * 0.5;
      const wings = [];
      if (fromX > -MAP_RAIL_LIMIT_X + 20) wings.push([-MAP_RAIL_LIMIT_X, fromX + 0.6]);
      if (toX < MAP_RAIL_LIMIT_X - 20) wings.push([toX - 0.6, MAP_RAIL_LIMIT_X]);

      for (const [x0, x1] of wings) {
        const spanLen = x1 - x0;
        const cx = (x0 + x1) * 0.5;
        const groundY = terrainHeightAt(cx, tz);
        const yDeck = groundY + deckH;

        if (isElevated) {
          registerWorldSurface(mats, {
            cx, cz: tz, yaw: 0,
            halfW: spanLen * 0.5,
            halfD: outerAbs + 2.42,
            topY: yDeck + 0.12,
          });
          // Exact 3-tier concrete box-girder cross-section matching pcg-layers.js
          addBoxItem(railRoofConcrete, cx, yDeck - 1.52, tz, spanLen, 0.48, (outerAbs + 0.20) * 2);
          addBoxItem(railConcrete, cx, yDeck - 0.83, tz, spanLen, 0.94, (outerAbs + 1.60) * 2);
          addBoxItem(railConcrete, cx, yDeck - 0.19, tz, spanLen, 0.38, (outerAbs + 2.42) * 2);
          for (const side of [-1, 1]) {
            const pz = tz + side * (outerAbs + 2.29);
            addBoxItem(railParapet, cx, yDeck + 0.36, pz, spanLen, 1.44, 0.26);
            addBoxItem(railDarkMetal, cx, yDeck + 1.115, pz, spanLen, 0.07, 0.32);
            addBoxItem(railGold, cx, yDeck - 0.11, tz + side * (outerAbs + 2.43), spanLen, 0.10, 0.04);
          }
        } else {
          addBoxItem(railGrass, cx, groundY - 0.055, tz, spanLen, 0.33, (outerAbs + 1.90) * 2);
          for (const side of [-1, 1]) {
            addBoxItem(railBallast, cx, groundY - 0.01, tz + side * (outerAbs + 2.03), spanLen, 0.38, 0.26);
          }
        }

        // Ballast, steel rails, and overhead contact/messenger wires across the full map wing
        for (const tc of trackCenters) {
          addBoxItem(railBallast, cx, yDeck + 0.05, tz + tc, spanLen, 0.14, 2.48);
          for (const rs of [-1, 1]) {
            addBoxItem(railSilver, cx, yDeck + 0.18, tz + tc + rs * halfGauge, spanLen, 0.14, 0.09);
          }
          addBoxItem(railDarkMetal, cx, yDeck + 4.88, tz + tc, spanLen, 0.05, 0.05);
          addBoxItem(railDarkMetal, cx, yDeck + 5.42, tz + tc, spanLen, 0.05, 0.05);
        }

        // Hammerhead T-piers (or 4-track twin-column portal piers) & overhead catenary H-portals
        const isWest = x1 <= fromX + 1.0;
        const stepDir = isWest ? -1 : 1;
        const startX = isWest ? (fromX - 28) : (toX + 28);
        const endX = isWest ? -MAP_RAIL_LIMIT_X : MAP_RAIL_LIMIT_X;

        if (isElevated) {
          let px = startX;
          while (isWest ? (px >= endX + 24) : (px <= endX - 24)) {
            if (roadClearForPier(px)) {
              const py = terrainHeightAt(px, tz);
              const colTop = py + deckH - 1.72;
              const colBot = py - 2.0;
              const colH = colTop - colBot;
              if (isFull4) {
                const colSpanZ = outerAbs - 1.65;
                for (const sz of [-1, 1]) {
                  addBoxItem(railConcrete, px, (colBot + colTop) * 0.5, tz + sz * colSpanZ, 1.24, colH, 1.18);
                }
                addBoxItem(railConcrete, px, py + deckH - 1.88, tz, 1.48, 0.62, (outerAbs + 1.15) * 2);
                addBoxItem(railConcrete, px, py + deckH - 1.48, tz, 1.42, 0.44, (outerAbs + 1.85) * 2);
              } else {
                addBoxItem(railConcrete, px, (colBot + colTop) * 0.5, tz, 1.24, colH, 1.85);
                addBoxItem(railConcrete, px, py + deckH - 1.96, tz, 1.48, 0.52, 4.45);
                addBoxItem(railConcrete, px, py + deckH - 1.52, tz, 1.42, 0.46, 6.95);
              }
            }
            const pierPitch = Math.abs(px) < 2600 ? 32 : (Math.abs(px) < 5600 ? 52 : 120);
            px += stepDir * pierPitch;
          }
        }

        // Overhead catenary H-portals across the urban & suburban sprawl
        let mx = isWest ? (fromX - 30) : (toX + 30);
        const mastLimit = 5600;
        const mastHalfZ = outerAbs + 2.15;
        while (isWest ? (mx >= -mastLimit) : (mx <= mastLimit)) {
          const py = terrainHeightAt(mx, tz) + deckH;
          for (const sz of [-1, 1]) {
            addBoxItem(railDarkMetal, mx, py + 2.86, tz + sz * mastHalfZ, 0.24, 5.72, 0.24);
          }
          addBoxItem(railDarkMetal, mx, py + 5.44, tz, 0.22, 0.24, mastHalfZ * 2 + 0.36);
          const mastPitch = Math.abs(mx) < 2600 ? 40 : 80;
          mx += stepDir * mastPitch;
        }
      }
    }

    const railGroup = new THREE.Group();
    railGroup.name = 'distant_railway_viaduct';
    const railLayers = [
      buildInstancedLayer('distant_rail_concrete', railConcrete, mats.concrete.material),
      buildInstancedLayer('distant_rail_spine', railRoofConcrete, mats.roofConcrete.material),
      buildInstancedLayer('distant_rail_parapet', railParapet, (mats.ivoryStone ?? mats.concrete).material),
      buildInstancedLayer('distant_rail_metal', railDarkMetal, mats.darkMetal.material),
      buildInstancedLayer('distant_rail_silver', railSilver, mats.silverMetal.material),
      buildInstancedLayer('distant_rail_ballast', railBallast, mats.plazaBorder.material),
      buildInstancedLayer('distant_rail_gold', railGold, (mats.archGoldTrim ?? mats.darkMetal).material),
      buildInstancedLayer('distant_rail_grass', railGrass, mats.parkGrass.material),
    ];
    for (const m of railLayers) if (m) railGroup.add(m);
    sprawlGroup.add(railGroup);
  }
  parentGroup.add(sprawlGroup);

  return plotFillers;
}
