/**
 * Elevation-aware multi-layer walkable surface spatial index.
 *
 * Supports:
 * - Multi-storey building floors and rooftops (for procedural houses, shops, mid-rises)
 * - Elevated bridge / viaduct / station / overpass decks, canopies, and sloped stairs
 * - Zero horizontal wall push-back: players can walk freely through walls into any building
 *   and stand on whichever floor, roof, or bridge deck matches their current foot elevation.
 */

export function registerWorldSurface(mats, {
  cx,
  cz,
  yaw = 0,
  halfW,
  halfD,
  topY,
  plotIdx = -1,
}) {
  if (!mats || !Array.isArray(mats.walkSurfaces)) return;
  if (!(halfW > 0.05) || !(halfD > 0.05) || !Number.isFinite(topY)) return;
  mats.walkSurfaces.push({
    cx,
    cz,
    cos: Math.cos(yaw),
    sin: Math.sin(yaw),
    halfW,
    halfD,
    topY,
    isRamp: false,
    plotIdx,
  });
}

export function registerWorldRamp(mats, {
  cx,
  cz,
  yaw = 0,
  halfW,
  halfD,
  yAtNegZ,
  yAtPosZ,
  plotIdx = -1,
}) {
  if (!mats || !Array.isArray(mats.walkSurfaces)) return;
  if (!(halfW > 0.05) || !(halfD > 0.05)) return;
  if (!Number.isFinite(yAtNegZ) || !Number.isFinite(yAtPosZ)) return;
  mats.walkSurfaces.push({
    cx,
    cz,
    cos: Math.cos(yaw),
    sin: Math.sin(yaw),
    halfW,
    halfD,
    yAtNegZ,
    yAtPosZ,
    isRamp: true,
    plotIdx,
  });
}

export function registerLotSurface(lot, mats, {
  x = 0,
  z = 0,
  w,
  d,
  topY,
  plotIdx = -1,
}) {
  if (!lot || !mats || !Array.isArray(mats.walkSurfaces)) return;
  const c = Math.cos(lot.yaw);
  const s = Math.sin(lot.yaw);
  const cx = lot.cx + x * c + z * s;
  const cz = lot.cz - x * s + z * c;
  registerWorldSurface(mats, {
    cx,
    cz,
    yaw: lot.yaw,
    halfW: w * 0.5,
    halfD: d * 0.5,
    topY: lot.baseY + topY,
    plotIdx,
  });
}

export function registerLotRamp(lot, mats, {
  x = 0,
  z = 0,
  w,
  d,
  yAtNegZ,
  yAtPosZ,
  plotIdx = -1,
}) {
  if (!lot || !mats || !Array.isArray(mats.walkSurfaces)) return;
  const c = Math.cos(lot.yaw);
  const s = Math.sin(lot.yaw);
  const cx = lot.cx + x * c + z * s;
  const cz = lot.cz - x * s + z * c;
  registerWorldRamp(mats, {
    cx,
    cz,
    yaw: lot.yaw,
    halfW: w * 0.5,
    halfD: d * 0.5,
    yAtNegZ: lot.baseY + yAtNegZ,
    yAtPosZ: lot.baseY + yAtPosZ,
    plotIdx,
  });
}

export function registerLotFloors(lot, mats, {
  x = 0,
  z = 0,
  w,
  d,
  floorYs = [],
  roofY = null,
  plotIdx = -1,
}) {
  if (!lot || !mats || !Array.isArray(mats.walkSurfaces)) return;
  for (let i = 0; i < floorYs.length; i++) {
    const fy = floorYs[i];
    if (Number.isFinite(fy)) {
      registerLotSurface(lot, mats, { x, z, w, d, topY: fy, plotIdx });
    }
  }
  if (roofY !== null && Number.isFinite(roofY)) {
    registerLotSurface(lot, mats, { x, z, w, d, topY: roofY, plotIdx });
  }
}

export function createWalkSurfaceIndex(surfaces = [], cellSize = 32) {
  const cells = new Map();
  const wideSurfaces = [];

  for (let i = 0; i < surfaces.length; i++) {
    const s = surfaces[i];
    const extX = Math.abs(s.cos) * s.halfW + Math.abs(s.sin) * s.halfD;
    const extZ = Math.abs(s.sin) * s.halfW + Math.abs(s.cos) * s.halfD;
    if (extX > 128 || extZ > 128) {
      wideSurfaces.push(s);
      continue;
    }
    const minCx = Math.floor((s.cx - extX) / cellSize);
    const maxCx = Math.floor((s.cx + extX) / cellSize);
    const minCz = Math.floor((s.cz - extZ) / cellSize);
    const maxCz = Math.floor((s.cz + extZ) / cellSize);
    for (let gx = minCx; gx <= maxCx; gx++) {
      for (let gz = minCz; gz <= maxCz; gz++) {
        const key = `${gx},${gz}`;
        let bucket = cells.get(key);
        if (!bucket) {
          bucket = [];
          cells.set(key, bucket);
        }
        bucket.push(s);
      }
    }
  }

  function evalList(list, x, z, currentFeetY, reservedPlots, stepUp, bestY) {
    for (let i = 0; i < list.length; i++) {
      const s = list[i];
      if (s.plotIdx >= 0 && reservedPlots && reservedPlots.has(s.plotIdx)) {
        continue;
      }
      const dx = x - s.cx;
      const dz = z - s.cz;
      const lx = dx * s.cos - dz * s.sin;
      if (Math.abs(lx) > s.halfW) continue;
      const lz = dx * s.sin + dz * s.cos;
      if (Math.abs(lz) > s.halfD) continue;

      let y;
      if (s.isRamp) {
        const t = Math.max(0, Math.min(1, (lz + s.halfD) / (2 * s.halfD)));
        y = s.yAtNegZ + (s.yAtPosZ - s.yAtNegZ) * t;
      } else {
        y = s.topY;
      }
      if (currentFeetY === null || y <= currentFeetY + stepUp) {
        if (y > bestY) bestY = y;
      }
    }
    return bestY;
  }

  function sampleHeight(x, z, currentFeetY = null, reservedPlots = null, stepUp = 1.25) {
    let bestY = -Infinity;
    if (wideSurfaces.length > 0) {
      bestY = evalList(wideSurfaces, x, z, currentFeetY, reservedPlots, stepUp, bestY);
    }
    const gx = Math.floor(x / cellSize);
    const gz = Math.floor(z / cellSize);
    const bucket = cells.get(`${gx},${gz}`);
    if (bucket) {
      bestY = evalList(bucket, x, z, currentFeetY, reservedPlots, stepUp, bestY);
    }
    return bestY;
  }

  return {
    count: surfaces.length,
    wideCount: wideSurfaces.length,
    sampleHeight,
  };
}

/**
 * Extracts upward-facing walkable triangles (floors, slabs, terraces, roofs, stairs)
 * from a loaded hero GLB Object3D hierarchy into a 2D XZ spatial-hash index.
 *
 * Vertical walls/facades (|normal.y| < minNormalY) are excluded so the camera can
 * freely pass through walls, while floors act as one-way walkable surfaces:
 * passable from underneath when ascending, solid when landing or walking from above.
 */
export function createMeshFloorIndex(
  rootObject,
  {
    cellSize = 6,
    minNormalY = 0.65,
    minAreaXZ = 0.10,
    minWorldY = -Infinity,
  } = {},
) {
  rootObject.updateMatrixWorld(true);
  const rawTris = [];
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;

  const pushTri = (x0, y0, z0, x1, y1, z1, x2, y2, z2, flipWinding, isDoubleSide) => {
    if (y0 < minWorldY && y1 < minWorldY && y2 < minWorldY) return;
    const abx = x1 - x0;
    const aby = y1 - y0;
    const abz = z1 - z0;
    const acx = x2 - x0;
    const acy = y2 - y0;
    const acz = z2 - z0;
    const nx = aby * acz - abz * acy;
    const ny = abz * acx - abx * acz;
    const nz = abx * acy - aby * acx;
    const absNy = Math.abs(ny);
    if (absNy < minAreaXZ * 2) return;
    const nLenSq = nx * nx + ny * ny + nz * nz;
    if (nLenSq < 1e-8) return;
    const signedNy = flipWinding ? -ny : ny;
    const unitNy = signedNy / Math.sqrt(nLenSq);
    if (unitNy < minNormalY && !(isDoubleSide && Math.abs(unitNy) >= minNormalY)) return;

    rawTris.push(x0, y0, z0, x1, y1, z1, x2, y2, z2);
    if (x0 < minX) minX = x0;
    if (x1 < minX) minX = x1;
    if (x2 < minX) minX = x2;
    if (x0 > maxX) maxX = x0;
    if (x1 > maxX) maxX = x1;
    if (x2 > maxX) maxX = x2;
    if (z0 < minZ) minZ = z0;
    if (z1 < minZ) minZ = z1;
    if (z2 < minZ) minZ = z2;
    if (z0 > maxZ) maxZ = z0;
    if (z1 > maxZ) maxZ = z1;
    if (z2 > maxZ) maxZ = z2;
  };

  rootObject.traverse((obj) => {
    if (!obj.isMesh || !obj.visible || !obj.geometry) return;
    const pos = obj.geometry.attributes?.position;
    if (!pos || pos.count < 3) return;
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    const isDoubleSide = mats.some((m) => m && m.side === 2);
    const e = obj.matrixWorld.elements;
    const flipWinding = obj.matrixWorld.determinant() < 0;
    const index = obj.geometry.index;
    const triCount = index ? Math.floor(index.count / 3) : Math.floor(pos.count / 3);

    for (let t = 0; t < triCount; t++) {
      const i0 = index ? index.getX(t * 3) : t * 3;
      const i1 = index ? index.getX(t * 3 + 1) : t * 3 + 1;
      const i2 = index ? index.getX(t * 3 + 2) : t * 3 + 2;

      const ax = pos.getX(i0);
      const ay = pos.getY(i0);
      const az = pos.getZ(i0);
      const bx = pos.getX(i1);
      const by = pos.getY(i1);
      const bz = pos.getZ(i1);
      const cx = pos.getX(i2);
      const cy = pos.getY(i2);
      const cz = pos.getZ(i2);

      const x0 = e[0] * ax + e[4] * ay + e[8] * az + e[12];
      const y0 = e[1] * ax + e[5] * ay + e[9] * az + e[13];
      const z0 = e[2] * ax + e[6] * ay + e[10] * az + e[14];
      const x1 = e[0] * bx + e[4] * by + e[8] * bz + e[12];
      const y1 = e[1] * bx + e[5] * by + e[9] * bz + e[13];
      const z1 = e[2] * bx + e[6] * by + e[10] * bz + e[14];
      const x2 = e[0] * cx + e[4] * cy + e[8] * cz + e[12];
      const y2 = e[1] * cx + e[5] * cy + e[9] * cz + e[13];
      const z2 = e[2] * cx + e[6] * cy + e[10] * cz + e[14];

      pushTri(x0, y0, z0, x1, y1, z1, x2, y2, z2, flipWinding, isDoubleSide);
    }
  });

  const tris = new Float32Array(rawTris);
  const count = Math.floor(tris.length / 9);
  const cells = new Map();
  const wideTris = [];

  for (let i = 0; i < count; i++) {
    const o = i * 9;
    const tMinX = Math.min(tris[o], tris[o + 3], tris[o + 6]);
    const tMaxX = Math.max(tris[o], tris[o + 3], tris[o + 6]);
    const tMinZ = Math.min(tris[o + 2], tris[o + 5], tris[o + 8]);
    const tMaxZ = Math.max(tris[o + 2], tris[o + 5], tris[o + 8]);
    if (tMaxX - tMinX > 120 || tMaxZ - tMinZ > 120) {
      wideTris.push(i);
      continue;
    }
    const gx0 = Math.floor(tMinX / cellSize);
    const gx1 = Math.floor(tMaxX / cellSize);
    const gz0 = Math.floor(tMinZ / cellSize);
    const gz1 = Math.floor(tMaxZ / cellSize);
    for (let gx = gx0; gx <= gx1; gx++) {
      for (let gz = gz0; gz <= gz1; gz++) {
        const key = `${gx},${gz}`;
        let bucket = cells.get(key);
        if (!bucket) {
          bucket = [];
          cells.set(key, bucket);
        }
        bucket.push(i);
      }
    }
  }

  function evalTriList(list, x, z, currentFeetY, stepUp, bestY) {
    for (let i = 0; i < list.length; i++) {
      const o = list[i] * 9;
      const x0 = tris[o];
      const y0 = tris[o + 1];
      const z0 = tris[o + 2];
      const x1 = tris[o + 3];
      const y1 = tris[o + 4];
      const z1 = tris[o + 5];
      const x2 = tris[o + 6];
      const y2 = tris[o + 7];
      const z2 = tris[o + 8];

      const v0x = x2 - x0;
      const v0z = z2 - z0;
      const v1x = x1 - x0;
      const v1z = z1 - z0;
      const v2x = x - x0;
      const v2z = z - z0;
      const denom = v0x * v1z - v1x * v0z;
      if (Math.abs(denom) < 1e-8) continue;
      const inv = 1 / denom;
      const u = (v2x * v1z - v1x * v2z) * inv;
      if (u < -1e-4 || u > 1.0001) continue;
      const v = (v0x * v2z - v2x * v0z) * inv;
      if (v < -1e-4 || u + v > 1.0001) continue;

      const y = y0 + u * (y2 - y0) + v * (y1 - y0);
      if (currentFeetY === null || y <= currentFeetY + stepUp) {
        if (y > bestY) bestY = y;
      }
    }
    return bestY;
  }

  function sampleHeight(x, z, currentFeetY = null, stepUp = 1.25) {
    if (count === 0 || x < minX || x > maxX || z < minZ || z > maxZ) return -Infinity;
    let bestY = -Infinity;
    if (wideTris.length > 0) {
      bestY = evalTriList(wideTris, x, z, currentFeetY, stepUp, bestY);
    }
    const bucket = cells.get(`${Math.floor(x / cellSize)},${Math.floor(z / cellSize)}`);
    if (bucket) {
      bestY = evalTriList(bucket, x, z, currentFeetY, stepUp, bestY);
    }
    return bestY;
  }

  return {
    count,
    minX,
    maxX,
    minZ,
    maxZ,
    sampleHeight,
  };
}
