import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import { fileURLToPath, pathToFileURL } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(__dirname, '..');
const require = createRequire(path.join(REPO, 'package.json'));

const { Document, NodeIO } = await import(pathToFileURL(require.resolve('@gltf-transform/core')).href);

// ============================================================================
// 1. Exact C^2 Smooth Analytic Signed Distance Field of Honda N-BOX (JF5) Hull
//    Authentic Japanese Kei-Car Standard (軽自動車規格):
//      - Body Length : 3.395 m (limit <= 3.40 m)
//      - Body Width  : 1.480 m excluding mirrors (limit <= 1.48 m; ~1.69 m with mirrors)
//      - Total Height: 1.790 m (limit <= 2.00 m)
//      - Lowered planted clamshell front hood (cowl 1.084 m -> front nose 0.996 m)
// ============================================================================
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const smoothstep = (e0, e1, x) => {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};

function sminC2(a, b, k) {
  if (k <= 1e-6) return Math.min(a, b);
  const h = Math.max(k - Math.abs(a - b), 0.0) / k;
  return Math.min(a, b) - h * h * h * k * (1.0 / 6.0);
}
function smaxC2(a, b, k) {
  return -sminC2(-a, -b, k);
}

function sdRoundRect2(x, y, cx, cy, hx, hy, r) {
  const qx = Math.abs(x - cx) - (hx - r);
  const qy = Math.abs(y - cy) - (hy - r);
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
}

function sdCornerWrapPocket(qHorizA, qHorizB, y, cy, hy, r) {
  const qh = Math.max(qHorizA + r, qHorizB + r);
  const qv = Math.abs(y - cy) - (hy - r);
  return Math.hypot(Math.max(qh, 0), Math.max(qv, 0)) + Math.min(Math.max(qh, qv), 0) - r;
}

// Authentic Honda N-BOX JF5 Wheelbase = 2,520 mm (+1.230 to -1.290) & 155/65R14 tires (TIRE_R = 0.284 m)
const WHEEL_Z_F = 1.230;
const WHEEL_Z_R = -1.290;
const WHEEL_Y = 0.284;
const TIRE_R = 0.284;
const ARCH_R = 0.328;

function hullSDF(x, y, z) {
  const ax = Math.abs(x);

  const rockerTuck = 0.032 * Math.pow(clamp((0.36 - y) / 0.18, 0, 1), 2);
  const shoulderTuck = 0.010 * Math.pow(clamp((y - 0.92) / 0.20, 0, 1), 2);
  const dArchF = Math.hypot(z - WHEEL_Z_F, y - WHEEL_Y);
  const dArchR = Math.hypot(z - WHEEL_Z_R, y - WHEEL_Y);
  const flareF = 0.010 * Math.exp(-Math.pow((dArchF - 0.352) / 0.065, 2)) * smoothstep(0.18, 0.26, y);
  const flareR = 0.010 * Math.exp(-Math.pow((dArchR - 0.352) / 0.065, 2)) * smoothstep(0.18, 0.26, y);

  const noseTaper = 0.020 * Math.pow(clamp((z - 1.15) / 0.55, 0, 1), 2);
  const tailTaper = 0.012 * Math.pow(clamp((-1.20 - z) / 0.50, 0, 1), 2);
  const wLow = 0.736 - rockerTuck - shoulderTuck - noseTaper - tailTaper + flareF + flareR;

  const zFrontLow = 1.695
    - 0.026 * Math.pow(ax / 0.72, 2)
    - 0.018 * Math.pow(clamp((0.30 - y) / 0.12, 0, 1), 2)
    - 0.014 * Math.pow(clamp((y - 0.70) / 0.36, 0, 1), 2);

  const zRearLow = -1.696
    + 0.020 * Math.pow(ax / 0.72, 2)
    + 0.016 * Math.pow(clamp((0.30 - y) / 0.12, 0, 1), 2);

  const zHoodT = clamp((z - 1.00) / 0.695, 0, 1);
  const yHood = 1.084 - 0.088 * Math.pow(zHoodT, 1.22) - 0.022 * Math.pow(ax / 0.70, 2.2);

  const rPlanLow = z >= 0 ? 0.176 : 0.140;
  const qxLow = ax - (wLow - rPlanLow);
  const qzLow = Math.max(z - (zFrontLow - rPlanLow), (zRearLow + rPlanLow) - z);
  const dPlanLow = Math.hypot(Math.max(qxLow, 0), Math.max(qzLow, 0)) + Math.min(Math.max(qxLow, qzLow), 0) - rPlanLow;

  const rTopLow = 0.074;
  const dyTopLow = y - (yHood - rTopLow);
  const dpTopLow = dPlanLow + rTopLow;
  let dLow = Math.hypot(Math.max(dpTopLow, 0), Math.max(dyTopLow, 0)) + Math.min(Math.max(dpTopLow, dyTopLow), 0) - rTopLow;
  dLow = smaxC2(dLow, 0.186 - y, 0.048);

  const tUp = clamp((y - 1.08) / 0.708, 0, 1);
  const wUp = 0.722 - 0.064 * Math.pow(tUp, 1.15) - 0.009 * Math.pow(clamp((z - 0.50) / 0.60, 0, 1), 2);

  const zWindshield = 1.062 - (y - 1.085) * 0.480 - 0.042 * Math.pow(ax / 0.66, 2);
  const zTailgate = -1.694 + Math.max(0, y - 1.02) * 0.162 + 0.025 * Math.pow(ax / 0.68, 2);

  const rPlanUp = z >= 0 ? 0.144 : 0.132;
  const qxUp = ax - (wUp - rPlanUp);
  const qzUp = Math.max(z - (zWindshield - rPlanUp), (zTailgate + rPlanUp) - z);
  const dPlanUp = Math.hypot(Math.max(qxUp, 0), Math.max(qzUp, 0)) + Math.min(Math.max(qxUp, qzUp), 0) - rPlanUp;

  const yRoof = 1.788
    - 0.024 * Math.pow(ax / 0.64, 2)
    - 0.018 * Math.pow(clamp((-1.10 - z) / 0.52, 0, 1), 2)
    - 0.024 * Math.pow(clamp((z - 0.35) / 0.52, 0, 1), 2);

  const rRoof = 0.092;
  const dyRoof = y - (yRoof - rRoof);
  const dpRoof = dPlanUp + rRoof;
  let dUp = Math.hypot(Math.max(dpRoof, 0), Math.max(dyRoof, 0)) + Math.min(Math.max(dpRoof, dyRoof), 0) - rRoof;
  dUp = smaxC2(dUp, 0.82 - y, 0.040);

  return sminC2(dLow, dUp, 0.042);
}

function hullGrad(x, y, z) {
  const e = 0.0007;
  const gx = hullSDF(x + e, y, z) - hullSDF(x - e, y, z);
  const gy = hullSDF(x, y + e, z) - hullSDF(x, y - e, z);
  const gz = hullSDF(x, y, z + e) - hullSDF(x, y, z - e);
  const l = Math.hypot(gx, gy, gz) || 1;
  return [gx / l, gy / l, gz / l, l / (2 * e)];
}

function projectToHull(x, y, z, offset = 0, iters = 7) {
  let px = x, py = y, pz = z;
  for (let i = 0; i < iters; i++) {
    const f = hullSDF(px, py, pz) - offset;
    if (Math.abs(f) < 1e-6) break;
    const [nx, ny, nz, gradMag] = hullGrad(px, py, pz);
    const step = clamp(f / Math.max(0.25, gradMag), -0.06, 0.06);
    px -= nx * step;
    py -= ny * step;
    pz -= nz * step;
  }
  const [nx, ny, nz] = hullGrad(px, py, pz);
  return [px, py, pz, nx, ny, nz];
}

// ============================================================================
// 2. Exact Smooth 2D/3D Opening Contour SDFs (Negative = Inside Cutout/Opening)
// ============================================================================
function phiWheelArch(x, y, z) {
  if (Math.abs(x) < 0.52) return 1.0;
  const dF = Math.hypot(z - WHEEL_Z_F, y - WHEEL_Y) - ARCH_R;
  const dR = Math.hypot(z - WHEEL_Z_R, y - WHEEL_Y) - ARCH_R;
  return Math.min(dF, dR);
}

function phiBottomUndertrayOpening(x, y, z) {
  if (y > 0.215) return 1.0;
  return sdRoundRect2(x, z, 0, 0, 0.56, 1.54, 0.08);
}

function phiWraparoundVisor(x, y, z) {
  if (y < 1.03 || y > 1.71 || z < -1.43) return 1.0;
  const tY = clamp((y - 1.096) / (1.640 - 1.096), 0, 1);
  const zRear = -1.365 - tY * 0.020;
  const rearSweep = 0.145 * Math.pow(clamp((-1.05 - z) / 0.315, 0, 1), 2.05);
  const frontArch = z > 0.65 ? 0.012 * (1 - Math.pow(clamp(Math.abs(x) / 0.60, 0, 1), 2)) : 0;
  const yBot = 1.096 + rearSweep + frontArch * 0.4;
  const yTop = 1.640 + frontArch;
  const cy = (yBot + yTop) * 0.5;
  const hy = Math.max(0.06, (yTop - yBot) * 0.5);
  const r = 0.046;
  const qRear = (zRear + r) - z;
  const qVert = Math.abs(y - cy) - (hy - r);
  return Math.hypot(Math.max(qRear, 0), Math.max(qVert, 0)) + Math.min(Math.max(qRear, qVert), 0) - r;
}

function phiVisorGlassPanes(x, y, z) {
  const ax = Math.abs(x);
  const tY = clamp((y - 1.116) / (1.618 - 1.116), 0, 1);
  const wsHalfW = 0.582 - 0.034 * tY;
  const wsArch = 0.012 * (1 - Math.pow(clamp(ax / 0.58, 0, 1), 2));
  const dWindshield = z > 0.64
    ? Math.max(sdRoundRect2(x, y - wsArch, 0, 1.370, wsHalfW, 0.250, 0.038), 0.68 - z)
    : 1.0;

  let dSidePanes = 1.0;
  if (ax > 0.57) {
    const zFrontSide = 0.885 - tY * 0.245;
    const zRearSide = -1.345 - tY * 0.020;
    const rearSweep = 0.145 * Math.pow(clamp((-1.05 - z) / 0.300, 0, 1), 2.05);
    const yBot = 1.116 + rearSweep;
    const yTop = 1.618;
    const outerSide = sdRoundRect2(
      z, y,
      (zRearSide + zFrontSide) * 0.5, (yBot + yTop) * 0.5,
      (zFrontSide - zRearSide) * 0.5, Math.max(0.05, (yTop - yBot) * 0.5),
      0.036,
    );
    const dB = 0.078 - Math.abs(z - (-0.015));
    const dC = 0.058 - Math.abs(z - (-0.915));
    dSidePanes = smaxC2(outerSide, Math.max(dB, dC), 0.008);
  }
  return Math.min(dWindshield, dSidePanes);
}

function phiRearWindow(x, y, z) {
  if (z > -1.42 || y < 1.03) return 1.0;
  const t = clamp((y - 1.096) / (1.630 - 1.096), 0, 1);
  const halfW = 0.612 - 0.034 * t;
  const arch = 0.012 * (1 - Math.pow(x / 0.61, 2));
  return sdRoundRect2(x, y - arch, 0, 1.363, halfW, 0.266, 0.048);
}

function phiHeadlampHousing(x, y, z) {
  if (z < 1.44 || y < 0.64 || y > 0.98) return 1.0;
  const ax = Math.abs(x);
  return sdCornerWrapPocket(0.442 - ax, 1.545 - z, y, 0.806, 0.090, 0.032);
}

function phiTaillampHousing(x, y, z) {
  if (z > -1.46 || y < 0.64 || y > 1.14) return 1.0;
  const ax = Math.abs(x);
  return sdCornerWrapPocket(0.652 - ax, z - (-1.575), y, 0.880, 0.184, 0.026);
}

function phiTaillampRuby(x, y, z) {
  if (z > -1.48 || y < 0.65 || y > 1.12) return 1.0;
  const ax = Math.abs(x);
  return sdCornerWrapPocket(0.659 - ax, z - (-1.584), y, 0.880, 0.174, 0.021);
}

function phiTaillampReverse(x, y, z) {
  if (z > -1.52 || y < 0.70 || y > 0.90) return 1.0;
  const ax = Math.abs(x);
  return sdCornerWrapPocket(0.669 - ax, z - (-1.628), y, 0.785, 0.042, 0.011);
}

function phiLowerIntake(x, y, z) {
  if (z < 1.50) return 1.0;
  return sdRoundRect2(x, y, 0, 0.392, 0.632, 0.092, 0.042);
}

function phiMidSlot(x, y, z) {
  if (z < 1.56) return 1.0;
  return sdRoundRect2(x, y, 0, 0.612, 0.415, 0.022, 0.015);
}

// ============================================================================
// 3. Half-Integer Symmetric Dual Surface Nets + Tangential Relaxation + Clipper
// ============================================================================
const seedTrisRight = [];
{
  const H = 0.020;
  const NX = 41;
  const NY = 86;
  const NZ = 176;

  const xOf = (ix) => (ix - 0.5) * H;
  const yOf = (iy) => 0.130 + iy * H;
  const zOf = (iz) => -1.760 + iz * H;

  const SX = NX + 1, SY = NY + 1, SZ = NZ + 1;
  const gIdx = (ix, iy, iz) => (ix * SY + iy) * SZ + iz;
  const sdfGrid = new Float32Array(SX * SY * SZ);

  for (let ix = 0; ix <= NX; ix++) {
    const x = xOf(ix);
    for (let iy = 0; iy <= NY; iy++) {
      const y = yOf(iy);
      for (let iz = 0; iz <= NZ; iz++) {
        sdfGrid[gIdx(ix, iy, iz)] = hullSDF(x, y, zOf(iz));
      }
    }
  }

  const CUBE_EDGES = [
    [0,0,0, 1,0,0], [0,1,0, 1,1,0], [0,0,1, 1,0,1], [0,1,1, 1,1,1],
    [0,0,0, 0,1,0], [1,0,0, 1,1,0], [0,0,1, 0,1,1], [1,0,1, 1,1,1],
    [0,0,0, 0,0,1], [1,0,0, 1,0,1], [0,1,0, 0,1,1], [1,1,0, 1,1,1],
  ];

  const cKey = (cx, cy, cz) => (cx * NY + cy) * NZ + cz;
  const cellVertId = new Int32Array(NX * NY * NZ).fill(-1);
  const verts = [];

  for (let cx = 0; cx < NX; cx++) {
    for (let cy = 0; cy < NY; cy++) {
      for (let cz = 0; cz < NZ; cz++) {
        let mask = 0;
        for (let b = 0; b < 8; b++) {
          const dx = b & 1, dy = (b >> 1) & 1, dz = (b >> 2) & 1;
          if (sdfGrid[gIdx(cx + dx, cy + dy, cz + dz)] < 0) mask |= (1 << b);
        }
        if (mask === 0 || mask === 255) continue;

        let sx = 0, sy = 0, sz = 0, cnt = 0;
        for (const [x0, y0, z0, x1, y1, z1] of CUBE_EDGES) {
          const f0 = sdfGrid[gIdx(cx + x0, cy + y0, cz + z0)];
          const f1 = sdfGrid[gIdx(cx + x1, cy + y1, cz + z1)];
          if ((f0 < 0) !== (f1 < 0)) {
            const t = f0 / (f0 - f1);
            sx += xOf(cx + x0) + (x1 - x0) * H * t;
            sy += yOf(cy + y0) + (y1 - y0) * H * t;
            sz += zOf(cz + z0) + (z1 - z0) * H * t;
            cnt++;
          }
        }
        if (cnt === 0) continue;
        let px = cx === 0 ? 0.0 : sx / cnt;
        let py = sy / cnt;
        let pz = sz / cnt;
        const p = projectToHull(px, py, pz, 0, 7);
        if (cx === 0) {
          p[0] = 0; p[3] = 0;
          const nl = Math.hypot(p[4], p[5]) || 1;
          p[4] /= nl; p[5] /= nl;
        }
        cellVertId[cKey(cx, cy, cz)] = verts.length;
        verts.push([p[0], p[1], p[2], p[3], p[4], p[5], cx === 0 ? 1 : 0]);
      }
    }
  }

  const quads = [];
  const adj = Array.from({ length: verts.length }, () => []);
  const linkQuad = (a, b, c, d) => {
    if (a < 0 || b < 0 || c < 0 || d < 0) return;
    quads.push([a, b, c, d]);
    adj[a].push(b, d);
    adj[b].push(a, c);
    adj[c].push(b, d);
    adj[d].push(a, c);
  };

  for (let ix = 1; ix < NX; ix++) {
    for (let iy = 1; iy < NY; iy++) {
      for (let iz = 1; iz < NZ; iz++) {
        const f0 = sdfGrid[gIdx(ix, iy, iz)];
        const f1 = sdfGrid[gIdx(ix + 1, iy, iz)];
        if ((f0 < 0) !== (f1 < 0)) {
          linkQuad(
            cellVertId[cKey(ix, iy - 1, iz - 1)],
            cellVertId[cKey(ix, iy, iz - 1)],
            cellVertId[cKey(ix, iy, iz)],
            cellVertId[cKey(ix, iy - 1, iz)],
          );
        }
      }
    }
  }
  for (let ix = 1; ix < NX; ix++) {
    for (let iy = 0; iy < NY; iy++) {
      for (let iz = 1; iz < NZ; iz++) {
        const f0 = sdfGrid[gIdx(ix, iy, iz)];
        const f1 = sdfGrid[gIdx(ix, iy + 1, iz)];
        if ((f0 < 0) !== (f1 < 0)) {
          linkQuad(
            cellVertId[cKey(ix - 1, iy, iz - 1)],
            cellVertId[cKey(ix, iy, iz - 1)],
            cellVertId[cKey(ix, iy, iz)],
            cellVertId[cKey(ix - 1, iy, iz)],
          );
        }
      }
    }
  }
  for (let ix = 1; ix < NX; ix++) {
    for (let iy = 1; iy < NY; iy++) {
      for (let iz = 0; iz < NZ; iz++) {
        const f0 = sdfGrid[gIdx(ix, iy, iz)];
        const f1 = sdfGrid[gIdx(ix, iy, iz + 1)];
        if ((f0 < 0) !== (f1 < 0)) {
          linkQuad(
            cellVertId[cKey(ix - 1, iy - 1, iz)],
            cellVertId[cKey(ix, iy - 1, iz)],
            cellVertId[cKey(ix, iy, iz)],
            cellVertId[cKey(ix - 1, iy, iz)],
          );
        }
      }
    }
  }

  for (let pass = 0; pass < 4; pass++) {
    const nextPos = verts.map((v) => [v[0], v[1], v[2]]);
    for (let i = 0; i < verts.length; i++) {
      const nbrs = adj[i];
      if (!nbrs.length) continue;
      const v = verts[i];
      let ax = 0, ay = 0, az = 0;
      for (let k = 0; k < nbrs.length; k++) {
        const nb = verts[nbrs[k]];
        ax += nb[0]; ay += nb[1]; az += nb[2];
      }
      ax /= nbrs.length; ay /= nbrs.length; az /= nbrs.length;
      let dx = ax - v[0], dy = ay - v[1], dz = az - v[2];
      const dn = dx * v[3] + dy * v[4] + dz * v[5];
      dx -= dn * v[3]; dy -= dn * v[4]; dz -= dn * v[5];
      nextPos[i][0] = v[6] ? 0.0 : Math.max(0, v[0] + dx * 0.48);
      nextPos[i][1] = v[1] + dy * 0.48;
      nextPos[i][2] = v[2] + dz * 0.48;
    }
    for (let i = 0; i < verts.length; i++) {
      const isSym = verts[i][6];
      const p = projectToHull(nextPos[i][0], nextPos[i][1], nextPos[i][2], 0, 6);
      if (isSym) {
        p[0] = 0; p[3] = 0;
        const nl = Math.hypot(p[4], p[5]) || 1;
        p[4] /= nl; p[5] /= nl;
      }
      verts[i] = [p[0], p[1], p[2], p[3], p[4], p[5], isSym];
    }
  }

  const pushOrientedTri = (va, vb, vc) => {
    const ax = vb[0] - va[0], ay = vb[1] - va[1], az = vb[2] - va[2];
    const bx = vc[0] - va[0], by = vc[1] - va[1], bz = vc[2] - va[2];
    const cx = ay * bz - az * by, cy = az * bx - ax * bz, cz = ax * by - ay * bx;
    const nx = va[3] + vb[3] + vc[3], ny = va[4] + vb[4] + vc[4], nz = va[5] + vb[5] + vc[5];
    if (cx * nx + cy * ny + cz * nz >= 0) seedTrisRight.push([va, vb, vc]);
    else seedTrisRight.push([va, vc, vb]);
  };

  for (const [ia, ib, ic, id] of quads) {
    const a = verts[ia], b = verts[ib], c = verts[ic], d = verts[id];
    const dAC = Math.hypot(c[0] - a[0], c[1] - a[1], c[2] - a[2]);
    const dBD = Math.hypot(d[0] - b[0], d[1] - b[1], d[2] - b[2]);
    if (dAC <= dBD) {
      pushOrientedTri(a, b, c);
      pushOrientedTri(a, c, d);
    } else {
      pushOrientedTri(a, b, d);
      pushOrientedTri(b, c, d);
    }
  }
}

// ============================================================================
// 4. Clean Indexed Mesh Builder + Clipper + Precision Parametric Lamp Splines
// ============================================================================
class PartMesh {
  constructor(name) {
    this.name = name;
    this.pos = [];
    this.norm = [];
    this.uv = [];
    this.idx = [];
    this._map = new Map();
  }

  addVert(px, py, pz, nx, ny, nz, u = 0, v = 0) {
    const nl = Math.hypot(nx, ny, nz) || 1;
    const ux = nx / nl, uy = ny / nl, uz = nz / nl;
    const key = `${Math.round(px * 20000)},${Math.round(py * 20000)},${Math.round(pz * 20000)}|${Math.round(ux * 1000)},${Math.round(uy * 1000)},${Math.round(uz * 1000)}|${Math.round(u * 4000)},${Math.round(v * 4000)}`;
    let vi = this._map.get(key);
    if (vi === undefined) {
      vi = this.pos.length / 3;
      this._map.set(key, vi);
      this.pos.push(px, py, pz);
      this.norm.push(ux, uy, uz);
      this.uv.push(u, v);
    }
    return vi;
  }

  addTriVerts(v0, v1, v2) {
    const ax = v1[0] - v0[0], ay = v1[1] - v0[1], az = v1[2] - v0[2];
    const bx = v2[0] - v0[0], by = v2[1] - v0[1], bz = v2[2] - v0[2];
    const cx = ay * bz - az * by, cy = az * bx - ax * bz, cz = ax * by - ay * bx;
    if (cx * cx + cy * cy + cz * cz < 1e-13) return;
    const anx = v0[3] + v1[3] + v2[3];
    const any = v0[4] + v1[4] + v2[4];
    const anz = v0[5] + v1[5] + v2[5];
    const i0 = this.addVert(v0[0], v0[1], v0[2], v0[3], v0[4], v0[5], v0[6] || 0, v0[7] || 0);
    const i1 = this.addVert(v1[0], v1[1], v1[2], v1[3], v1[4], v1[5], v1[6] || 0, v1[7] || 0);
    const i2 = this.addVert(v2[0], v2[1], v2[2], v2[3], v2[4], v2[5], v2[6] || 0, v2[7] || 0);
    if (i0 === i1 || i1 === i2 || i2 === i0) return;
    if (cx * anx + cy * any + cz * anz >= 0) {
      this.idx.push(i0, i1, i2);
    } else {
      this.idx.push(i0, i2, i1);
    }
  }

  addQuadVerts(a, b, c, d) {
    this.addTriVerts(a, b, c);
    this.addTriVerts(a, c, d);
  }

  addFlatQuad(p0, p1, p2, p3, uv0 = [0, 0], uv1 = [1, 0], uv2 = [1, 1], uv3 = [0, 1]) {
    const ax = p1[0] - p0[0], ay = p1[1] - p0[1], az = p1[2] - p0[2];
    const bx = p3[0] - p0[0], by = p3[1] - p0[1], bz = p3[2] - p0[2];
    let nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx;
    const l = Math.hypot(nx, ny, nz) || 1;
    nx /= l; ny /= l; nz /= l;
    this.addQuadVerts(
      [p0[0], p0[1], p0[2], nx, ny, nz, uv0[0], uv0[1]],
      [p1[0], p1[1], p1[2], nx, ny, nz, uv1[0], uv1[1]],
      [p2[0], p2[1], p2[2], nx, ny, nz, uv2[0], uv2[1]],
      [p3[0], p3[1], p3[2], nx, ny, nz, uv3[0], uv3[1]],
    );
  }
}

function clipTriByPhi(tri, phiFn, hullOffset = 0) {
  const [v0, v1, v2] = tri;
  const d0 = phiFn(v0[0], v0[1], v0[2]);
  const d1 = phiFn(v1[0], v1[1], v1[2]);
  const d2 = phiFn(v2[0], v2[1], v2[2]);

  if (d0 >= 0 && d1 >= 0 && d2 >= 0) return { outside: [tri], inside: [], edges: [] };
  if (d0 <= 0 && d1 <= 0 && d2 <= 0) return { outside: [], inside: [tri], edges: [] };

  const interpZero = (a, b, da, db) => {
    let lo = a, hi = b, dLo = da, dHi = db;
    let mid = null;
    for (let it = 0; it < 7; it++) {
      const t = clamp(dLo / (dLo - dHi), 0.001, 0.999);
      const mx = lo[0] + (hi[0] - lo[0]) * t;
      const my = lo[1] + (hi[1] - lo[1]) * t;
      const mz = lo[2] + (hi[2] - lo[2]) * t;
      mid = projectToHull(mx, my, mz, hullOffset, 5);
      if (Math.abs(lo[0]) < 1e-6 && Math.abs(hi[0]) < 1e-6) {
        mid[0] = 0; mid[3] = 0;
        const nl = Math.hypot(mid[4], mid[5]) || 1;
        mid[4] /= nl; mid[5] /= nl;
      }
      const dm = phiFn(mid[0], mid[1], mid[2]);
      if (Math.abs(dm) < 1e-4) break;
      if ((dm > 0) === (dLo > 0)) { lo = mid; dLo = dm; } else { hi = mid; dHi = dm; }
    }
    return mid;
  };

  const verts = [v0, v1, v2];
  const dists = [d0, d1, d2];
  const clipSide = (keepPositive) => {
    const poly = [
      { v: verts[0], d: keepPositive ? dists[0] : -dists[0] },
      { v: verts[1], d: keepPositive ? dists[1] : -dists[1] },
      { v: verts[2], d: keepPositive ? dists[2] : -dists[2] },
    ];
    const out = [];
    for (let i = 0; i < 3; i++) {
      const cur = poly[i], nxt = poly[(i + 1) % 3];
      const curIn = cur.d >= 0, nxtIn = nxt.d >= 0;
      if (curIn && nxtIn) out.push(nxt.v);
      else if (curIn && !nxtIn) out.push(interpZero(cur.v, nxt.v, cur.d, nxt.d));
      else if (!curIn && nxtIn) {
        out.push(interpZero(cur.v, nxt.v, cur.d, nxt.d));
        out.push(nxt.v);
      }
    }
    const tris = [];
    for (let i = 1; i + 1 < out.length; i++) tris.push([out[0], out[i], out[i + 1]]);
    return tris;
  };

  const outside = clipSide(true);
  const inside = clipSide(false);

  const zeroPts = [];
  for (let i = 0; i < 3; i++) {
    const j = (i + 1) % 3;
    if ((dists[i] > 0) !== (dists[j] > 0)) {
      zeroPts.push(interpZero(verts[i], verts[j], dists[i], dists[j]));
    }
  }
  const edges = zeroPts.length === 2 ? [[zeroPts[0], zeroPts[1]]] : [];
  return { outside, inside, edges };
}

function clipTriList(tris, phiFn, hullOffset = 0) {
  const outside = [], inside = [], edges = [];
  for (const t of tris) {
    const res = clipTriByPhi(t, phiFn, hullOffset);
    for (const o of res.outside) outside.push(o);
    for (const ins of res.inside) inside.push(ins);
    for (const e of res.edges) edges.push(e);
  }
  return { outside, inside, edges };
}

function emitInwardFlange(part, edges, phiFn, depth) {
  const eps = 0.002;
  for (const [a, b] of edges) {
    const aIn = [a[0] - a[3] * depth, a[1] - a[4] * depth, a[2] - a[5] * depth];
    const bIn = [b[0] - b[3] * depth, b[1] - b[4] * depth, b[2] - b[5] * depth];
    const ex = b[0] - a[0], ey = b[1] - a[1], ez = b[2] - a[2];
    const hnx = (a[3] + b[3]) * 0.5, hny = (a[4] + b[4]) * 0.5, hnz = (a[5] + b[5]) * 0.5;
    let wnx = ey * hnz - ez * hny;
    let wny = ez * hnx - ex * hnz;
    let wnz = ex * hny - ey * hnx;
    const wl = Math.hypot(wnx, wny, wnz);
    if (wl < 1e-8) continue;
    wnx /= wl; wny /= wl; wnz /= wl;
    const mx = (a[0] + b[0]) * 0.5, my = (a[1] + b[1]) * 0.5, mz = (a[2] + b[2]) * 0.5;
    const dPlus = phiFn(mx + wnx * eps, my + wny * eps, mz + wnz * eps);
    const dMinus = phiFn(mx - wnx * eps, my - wny * eps, mz - wnz * eps);
    if (dPlus > dMinus) { wnx = -wnx; wny = -wny; wnz = -wnz; }
    part.addQuadVerts(
      [a[0], a[1], a[2], wnx, wny, wnz],
      [b[0], b[1], b[2], wnx, wny, wnz],
      [bIn[0], bIn[1], bIn[2], wnx, wny, wnz],
      [aIn[0], aIn[1], aIn[2], wnx, wny, wnz],
    );
  }
}

// ----------------------------------------------------------------------------
// Precision Parametric Hull-Conformal Contour Tracer & Moulded Lamp Builder
// Replaces jagged clipped-grid seams with uniform 72-segment CAD rubber bezels,
// watertight inner lamp tubs, and smooth structured-grid outer clear lenses.
// ----------------------------------------------------------------------------
function traceHullContour(phiFn, seedCx, seedCy, seedCz, N = 72, { rMax = 0.72, resampleArc = true } = {}) {
  const c0 = projectToHull(seedCx, seedCy, seedCz, 0, 10);
  if (phiFn(c0[0], c0[1], c0[2]) >= -1e-4) {
    throw new Error(`traceHullContour seed (${seedCx}, ${seedCy}, ${seedCz}) not strictly inside phi < 0`);
  }
  const h0 = [c0[3], c0[4], c0[5]];
  const upRef = Math.abs(h0[1]) > 0.9 ? [0, 0, 1] : [0, 1, 0];
  let e1x = upRef[1] * h0[2] - upRef[2] * h0[1];
  let e1y = upRef[2] * h0[0] - upRef[0] * h0[2];
  let e1z = upRef[0] * h0[1] - upRef[1] * h0[0];
  const e1l = Math.hypot(e1x, e1y, e1z) || 1;
  e1x /= e1l; e1y /= e1l; e1z /= e1l;
  const e2x = h0[1] * e1z - h0[2] * e1y;
  const e2y = h0[2] * e1x - h0[0] * e1z;
  const e2z = h0[0] * e1y - h0[1] * e1x;

  const M_RAW = resampleArc ? Math.max(256, N * 4) : N;
  const rawPts = [];
  for (let k = 0; k < M_RAW; k++) {
    const th = (k / M_RAW) * Math.PI * 2;
    const dx = Math.cos(th) * e1x + Math.sin(th) * e2x;
    const dy = Math.cos(th) * e1y + Math.sin(th) * e2y;
    const dz = Math.cos(th) * e1z + Math.sin(th) * e2z;

    let rLo = 0.002, rHi = rMax;
    let prevP = c0;
    let found = false;
    const dr = 0.008;
    for (let r = dr; r <= rMax; r += dr) {
      const p = projectToHull(c0[0] + dx * r, c0[1] + dy * r, c0[2] + dz * r, 0, 5);
      const val = phiFn(p[0], p[1], p[2]);
      if (val >= 0) {
        rLo = r - dr;
        rHi = r;
        found = true;
        break;
      }
      prevP = p;
    }
    if (!found) {
      throw new Error(`traceHullContour ray ${k} did not cross phi=0 within rMax=${rMax}`);
    }
    let mid = prevP;
    for (let it = 0; it < 16; it++) {
      const rm = (rLo + rHi) * 0.5;
      mid = projectToHull(c0[0] + dx * rm, c0[1] + dy * rm, c0[2] + dz * rm, 0, 6);
      if (phiFn(mid[0], mid[1], mid[2]) < 0) rLo = rm;
      else rHi = rm;
    }
    rawPts.push(mid);
  }

  let pts;
  if (!resampleArc) {
    pts = rawPts;
  } else {
    const cum = new Float64Array(M_RAW + 1);
    for (let k = 0; k < M_RAW; k++) {
      const a = rawPts[k], b = rawPts[(k + 1) % M_RAW];
      cum[k + 1] = cum[k] + Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    }
    const totalLen = cum[M_RAW];
    pts = [];
    let cur = 0;
    for (let i = 0; i < N; i++) {
      const target = (i / N) * totalLen;
      while (cur + 1 < M_RAW && cum[cur + 1] < target) cur++;
      const segLen = Math.max(1e-9, cum[cur + 1] - cum[cur]);
      const t = clamp((target - cum[cur]) / segLen, 0, 1);
      const a = rawPts[cur], b = rawPts[(cur + 1) % M_RAW];
      pts.push(projectToHull(
        a[0] + (b[0] - a[0]) * t,
        a[1] + (b[1] - a[1]) * t,
        a[2] + (b[2] - a[2]) * t,
        0, 7,
      ));
    }
  }

  // Compute outward surface-tangent vector U[i] at each contour vertex
  let outU = [];
  let avgOutDot = 0;
  for (let i = 0; i < N; i++) {
    const prev = pts[(i - 1 + N) % N], next = pts[(i + 1) % N], cur = pts[i];
    const tx = next[0] - prev[0], ty = next[1] - prev[1], tz = next[2] - prev[2];
    let ux = ty * cur[5] - tz * cur[4];
    let uy = tz * cur[3] - tx * cur[5];
    let uz = tx * cur[4] - ty * cur[3];
    const ul = Math.hypot(ux, uy, uz) || 1;
    ux /= ul; uy /= ul; uz /= ul;
    outU.push([ux, uy, uz]);
    avgOutDot += (cur[0] - c0[0]) * ux + (cur[1] - c0[1]) * uy + (cur[2] - c0[2]) * uz;
  }
  if (avgOutDot < 0) {
    outU = outU.map((u) => [-u[0], -u[1], -u[2]]);
  }
  // 2-pass tangent smoothing on U[i] for kink-free parallel offset rings around tight corners
  for (let pass = 0; pass < 2; pass++) {
    const nextU = [];
    for (let i = 0; i < N; i++) {
      const uP = outU[(i - 1 + N) % N], uC = outU[i], uN = outU[(i + 1) % N];
      let sx = uP[0] * 0.22 + uC[0] * 0.56 + uN[0] * 0.22;
      let sy = uP[1] * 0.22 + uC[1] * 0.56 + uN[1] * 0.22;
      let sz = uP[2] * 0.22 + uC[2] * 0.56 + uN[2] * 0.22;
      const h = pts[i];
      const dn = sx * h[3] + sy * h[4] + sz * h[5];
      sx -= dn * h[3]; sy -= dn * h[4]; sz -= dn * h[5];
      const sl = Math.hypot(sx, sy, sz) || 1;
      nextU.push([sx / sl, sy / sl, sz / sl]);
    }
    outU = nextU;
  }
  return { center: c0, pts, outU };
}

function emitMouldedBezelAndLens(contour, {
  bezelPart,
  tubPart = bezelPart,
  lensPart = null,
  symmetric = true,
  wOut = 0.0034,
  wIn = 0.0036,
  crestH = 0.0016,
  lensDepth = 0.0012,
  tubDepth = 0.032,
  tubShrink = 0.004,
  withBackplate = true,
  lensRings = 4,
}) {
  const { center: c0, pts, outU } = contour;
  const N = pts.length;
  const emit = (part, tris) => {
    if (!part || !tris.length) return;
    if (symmetric) addSymmetricTris(part, tris);
    else for (const t of tris) part.addTriVerts(t[0], t[1], t[2]);
  };

  const r0 = [], r1 = [], r2 = [], r3 = [], rLensEdge = [];
  for (let i = 0; i < N; i++) {
    const p = pts[i], u = outU[i];
    const p0 = projectToHull(p[0] + u[0] * wOut, p[1] + u[1] * wOut, p[2] + u[2] * wOut, 0.0004, 5);
    const p1 = projectToHull(p[0] + u[0] * (wOut * 0.30), p[1] + u[1] * (wOut * 0.30), p[2] + u[2] * (wOut * 0.30), crestH, 5);
    const p2 = projectToHull(p[0] - u[0] * wIn, p[1] - u[1] * wIn, p[2] - u[2] * wIn, -lensDepth - 0.0003, 5);

    const n01 = [p0[3] + u[0] * 0.45, p0[4] + u[1] * 0.45, p0[5] + u[2] * 0.45];
    const n1 = [p1[3], p1[4], p1[5]];
    const n12 = [p2[3] - u[0] * 0.55, p2[4] - u[1] * 0.55, p2[5] - u[2] * 0.55];
    const nWall = [-u[0] + p[3] * 0.15, -u[1] + p[4] * 0.15, -u[2] + p[5] * 0.15];

    r0.push([p0[0], p0[1], p0[2], ...n01]);
    r1.push([p1[0], p1[1], p1[2], ...n1]);
    r2.push([p2[0], p2[1], p2[2], ...n12]);
    r3.push({
      wallTop: [p2[0], p2[1], p2[2], ...nWall],
      wallBot: [
        p2[0] - p2[3] * tubDepth - u[0] * tubShrink,
        p2[1] - p2[4] * tubDepth - u[1] * tubShrink,
        p2[2] - p2[5] * tubDepth - u[2] * tubShrink,
        ...nWall,
      ],
      backPt: [
        p2[0] - p2[3] * tubDepth - u[0] * tubShrink,
        p2[1] - p2[4] * tubDepth - u[1] * tubShrink,
        p2[2] - p2[5] * tubDepth - u[2] * tubShrink,
        p2[3], p2[4], p2[5],
      ],
    });

    if (lensPart) {
      const wL = wIn - 0.0006;
      rLensEdge.push(projectToHull(p[0] - u[0] * wL, p[1] - u[1] * wL, p[2] - u[2] * wL, -lensDepth, 6));
    }
  }

  const bezelTris = [];
  const tubTris = [];
  const cBack = [c0[0] - c0[3] * (tubDepth + 0.002), c0[1] - c0[4] * (tubDepth + 0.002), c0[2] - c0[5] * (tubDepth + 0.002), c0[3], c0[4], c0[5]];
  for (let i = 0; i < N; i++) {
    const j = (i + 1) % N;
    bezelTris.push(
      [r0[i], r0[j], r1[j]], [r0[i], r1[j], r1[i]],
      [r1[i], r1[j], r2[j]], [r1[i], r2[j], r2[i]],
    );
    tubTris.push(
      [r3[i].wallTop, r3[j].wallTop, r3[j].wallBot],
      [r3[i].wallTop, r3[j].wallBot, r3[i].wallBot],
    );
    if (withBackplate) {
      tubTris.push([cBack, r3[i].backPt, r3[j].backPt]);
    }
  }
  emit(bezelPart, bezelTris);
  emit(tubPart, tubTris);

  if (lensPart) {
    const cLens = projectToHull(c0[0], c0[1], c0[2], -lensDepth + 0.0004, 6);
    const rings = [];
    for (let s = 1; s <= lensRings; s++) {
      const f = s / lensRings;
      const ring = [];
      for (let i = 0; i < N; i++) {
        const e = rLensEdge[i];
        ring.push(projectToHull(
          cLens[0] + (e[0] - cLens[0]) * f,
          cLens[1] + (e[1] - cLens[1]) * f,
          cLens[2] + (e[2] - cLens[2]) * f,
          -lensDepth + 0.0004 * (1 - f * f),
          5,
        ));
      }
      rings.push(ring);
    }
    const lensTris = [];
    for (let i = 0; i < N; i++) {
      const j = (i + 1) % N;
      lensTris.push([cLens, rings[0][i], rings[0][j]]);
      for (let s = 0; s < lensRings - 1; s++) {
        lensTris.push(
          [rings[s][i], rings[s + 1][i], rings[s + 1][j]],
          [rings[s][i], rings[s + 1][j], rings[s][j]],
        );
      }
    }
    emit(lensPart, lensTris);
  }
}

// ============================================================================
// 5. Clip Exact Openings from Outer Body Shell & Assemble All 14 Material Parts
// ============================================================================
const parts = {
  body: new PartMesh('body'),
  glass: new PartMesh('glass'),
  trimBlack: new PartMesh('trimBlack'),
  undercarriage: new PartMesh('undercarriage'),
  wheelTire: new PartMesh('wheelTire'),
  wheelWhite: new PartMesh('wheelWhite'),
  wheelRim: new PartMesh('wheelRim'),
  headlamp: new PartMesh('headlamp'),
  taillamp: new PartMesh('taillamp'),
  amber: new PartMesh('amber'),
  silver: new PartMesh('silver'),
  clearLens: new PartMesh('clearLens'),
  plateBacking: new PartMesh('plateBacking'),
  plateFace: new PartMesh('plateFace'),
};

function mirrorTri(t) {
  const m = (v) => [-v[0], v[1], v[2], -v[3], v[4], v[5], v[6] || 0, v[7] || 0];
  return [m(t[0]), m(t[2]), m(t[1])];
}
function addSymmetricTris(part, tris) {
  for (const t of tris) {
    part.addTriVerts(t[0], t[1], t[2]);
    const mt = mirrorTri(t);
    part.addTriVerts(mt[0], mt[1], mt[2]);
  }
}

let bodyTris = seedTrisRight;
bodyTris = clipTriList(bodyTris, phiBottomUndertrayOpening, 0).outside;
const archClip = clipTriList(bodyTris, phiWheelArch, 0);
bodyTris = archClip.outside;

const visorClip = clipTriList(bodyTris, phiWraparoundVisor, 0);
bodyTris = visorClip.outside;
const visorPanesClip = clipTriList(visorClip.inside, phiVisorGlassPanes, 0);

const rwOuterClip = clipTriList(bodyTris, phiRearWindow, 0);
bodyTris = rwOuterClip.outside;
const rwGlassClip = clipTriList(rwOuterClip.inside, (x, y, z) => phiRearWindow(x, y, z) + 0.022, 0);

// Clip body openings slightly (1.2 mm) inside phi=0 so the 3.4 mm moulded weatherstrip collar covers 100% of the cut!
bodyTris = clipTriList(bodyTris, (x, y, z) => phiHeadlampHousing(x, y, z) + 0.0012, 0).outside;
bodyTris = clipTriList(bodyTris, (x, y, z) => phiTaillampHousing(x, y, z) + 0.0012, 0).outside;
bodyTris = clipTriList(bodyTris, (x, y, z) => phiLowerIntake(x, y, z) + 0.0012, 0).outside;
bodyTris = clipTriList(bodyTris, (x, y, z) => phiMidSlot(x, y, z) + 0.0012, 0).outside;

addSymmetricTris(parts.body, bodyTris);
{
  const flangeRight = new PartMesh('flangeR');
  emitInwardFlange(flangeRight, archClip.edges, phiWheelArch, 0.026);
  emitInwardFlange(flangeRight, visorClip.edges, phiWraparoundVisor, 0.010);
  emitInwardFlange(flangeRight, rwOuterClip.edges, phiRearWindow, 0.010);
  for (let i = 0; i < flangeRight.idx.length; i += 3) {
    const vOf = (vi) => [
      flangeRight.pos[vi * 3], flangeRight.pos[vi * 3 + 1], flangeRight.pos[vi * 3 + 2],
      flangeRight.norm[vi * 3], flangeRight.norm[vi * 3 + 1], flangeRight.norm[vi * 3 + 2],
    ];
    addSymmetricTris(parts.body, [[vOf(flangeRight.idx[i]), vOf(flangeRight.idx[i + 1]), vOf(flangeRight.idx[i + 2])]]);
  }
}

function insetTris(tris, depth) {
  return tris.map((t) =>
    t.map((v) => [v[0] - v[3] * depth, v[1] - v[4] * depth, v[2] - v[5] * depth, v[3], v[4], v[5]]),
  );
}

function flipTrisInward(tris) {
  const inv = (v) => [v[0], v[1], v[2], -v[3], -v[4], -v[5], v[6] || 0, v[7] || 0];
  return tris.map((t) => [inv(t[0]), inv(t[2]), inv(t[1])]);
}

addSymmetricTris(parts.trimBlack, insetTris(visorPanesClip.outside, 0.0016));
addSymmetricTris(parts.trimBlack, flipTrisInward(insetTris(visorPanesClip.outside, 0.022)));
addSymmetricTris(parts.glass, insetTris(visorPanesClip.inside, 0.0045));

addSymmetricTris(parts.trimBlack, insetTris(rwGlassClip.outside, 0.0016));
addSymmetricTris(parts.trimBlack, flipTrisInward(insetTris(rwGlassClip.outside, 0.020)));
addSymmetricTris(parts.glass, insetTris(rwGlassClip.inside, 0.0045));

// Precision 72-segment moulded bezels & structured clear lenses for Headlamp, Taillamp, and Front Bumper Intakes
const nboxHeadContour = traceHullContour(phiHeadlampHousing, 0.565, 0.806, 1.66, 72);
emitMouldedBezelAndLens(nboxHeadContour, {
  bezelPart: parts.trimBlack,
  tubPart: parts.trimBlack,
  lensPart: parts.clearLens,
  symmetric: true,
  wOut: 0.0036,
  wIn: 0.0040,
  crestH: 0.0016,
  lensDepth: 0.0012,
  tubDepth: 0.034,
  tubShrink: 0.004,
  withBackplate: true,
  lensRings: 4,
});

const nboxTailContour = traceHullContour(phiTaillampHousing, 0.700, 0.880, -1.66, 72);
emitMouldedBezelAndLens(nboxTailContour, {
  bezelPart: parts.trimBlack,
  tubPart: parts.trimBlack,
  lensPart: parts.clearLens,
  symmetric: true,
  wOut: 0.0034,
  wIn: 0.0038,
  crestH: 0.0015,
  lensDepth: 0.0010,
  tubDepth: 0.022,
  tubShrink: 0.003,
  withBackplate: true,
  lensRings: 4,
});

const nboxLowerIntakeContour = traceHullContour(phiLowerIntake, 0.0, 0.392, 1.69, 80, { rMax: 0.75 });
emitMouldedBezelAndLens(nboxLowerIntakeContour, {
  bezelPart: parts.trimBlack,
  tubPart: parts.trimBlack,
  lensPart: null,
  symmetric: false,
  wOut: 0.0032,
  wIn: 0.0032,
  crestH: 0.0014,
  tubDepth: 0.022,
  tubShrink: 0.002,
  withBackplate: true,
});

const nboxMidSlotContour = traceHullContour(phiMidSlot, 0.0, 0.612, 1.69, 64, { rMax: 0.55 });
emitMouldedBezelAndLens(nboxMidSlotContour, {
  bezelPart: parts.trimBlack,
  tubPart: parts.trimBlack,
  lensPart: null,
  symmetric: false,
  wOut: 0.0028,
  wIn: 0.0028,
  crestH: 0.0012,
  tubDepth: 0.016,
  tubShrink: 0.001,
  withBackplate: true,
});

// ============================================================================
// 6. Dark Interior Cabin Liner (Scaled to Full 1.48m Kei Cabin Width & Lowered Cowl)
// ============================================================================
{
  const cab = parts.trimBlack;
  function addBox(part, cx, cy, cz, hx, hy, hz) {
    const c = [
      [cx - hx, cy - hy, cz - hz], [cx + hx, cy - hy, cz - hz], [cx + hx, cy + hy, cz - hz], [cx - hx, cy + hy, cz - hz],
      [cx - hx, cy - hy, cz + hz], [cx + hx, cy - hy, cz + hz], [cx + hx, cy + hy, cz + hz], [cx - hx, cy + hy, cz + hz],
    ];
    for (const [a, b, d, e] of [[4, 5, 6, 7], [1, 0, 3, 2], [5, 1, 2, 6], [0, 4, 7, 3], [7, 6, 2, 3], [0, 1, 5, 4]]) {
      part.addFlatQuad(c[a], c[b], c[d], c[e]);
    }
  }

  cab.addFlatQuad([-0.60, 0.86, -1.48], [0.60, 0.86, -1.48], [0.60, 0.86, 0.94], [-0.60, 0.86, 0.94]);
  cab.addFlatQuad([-0.53, 1.64, 0.56], [0.53, 1.64, 0.56], [0.53, 1.64, -1.40], [-0.53, 1.64, -1.40]);

  addBox(cab, 0, 0.97, 0.78, 0.57, 0.10, 0.20);
  addBox(cab, -0.29, 1.08, 0.70, 0.12, 0.036, 0.07);

  for (const sx of [-0.29, 0.29]) {
    addBox(cab, sx, 1.00, 0.12, 0.21, 0.19, 0.07);
    addBox(cab, sx, 1.25, 0.10, 0.102, 0.072, 0.042);
    addBox(cab, sx, 1.00, -0.78, 0.22, 0.19, 0.07);
    addBox(cab, sx, 1.24, -0.80, 0.102, 0.068, 0.042);
  }

  for (const s of [-1, 1]) {
    addBox(cab, s * 0.59, 1.35, -0.015, 0.028, 0.26, 0.065);
    addBox(cab, s * 0.59, 1.35, -0.915, 0.028, 0.26, 0.050);
    addBox(cab, s * 0.56, 1.34, -1.45, 0.042, 0.25, 0.085);
    addBox(cab, s * 0.59, 0.75, -0.22, 0.036, 0.33, 1.20);
  }
  addBox(cab, 0, 0.85, -1.55, 0.59, 0.25, 0.05);
}

// ============================================================================
// 7. Ultra-Clean Realistic JF5 N-BOX Circular LED DRL Halo + Projector Headlamps
//    & Smooth Parametric Vertical Ruby LED + Clear Reverse/Amber Taillamps
// ============================================================================
{
  // Solve exact front hull Z at (x, y) without vertical/lateral normal drift so circular optics stay 100% round!
  function solveFrontZ(x, y) {
    let lo = 1.45, hi = 1.72;
    for (let i = 0; i < 16; i++) {
      const mid = (lo + hi) * 0.5;
      if (hullSDF(x, y, mid) < 0) lo = mid;
      else hi = mid;
    }
    return (lo + hi) * 0.5;
  }
  const fOptic = (x, y, depth, nx = 0, ny = 0, nz = 1) => [x, y, solveFrontZ(x, 0.806) - depth, nx, ny, nz];

  const cx = 0.548, cy = 0.806;
  const SEGS = 44;

  const chromeTris = [];
  const haloTris = [];
  const darkSepTris = [];
  const pCenter = fOptic(cx, cy, 0.011, 0, 0, 1);

  for (let i = 0; i < SEGS; i++) {
    const a0 = (i / SEGS) * Math.PI * 2;
    const a1 = ((i + 1) / SEGS) * Math.PI * 2;
    const c0 = Math.cos(a0), s0 = Math.sin(a0);
    const c1 = Math.cos(a1), s1 = Math.sin(a1);

    // 1) Stepped outer chrome reflector ring (r = 0.063..0.075 m)
    const chIn0 = fOptic(cx + c0 * 0.063, cy + s0 * 0.063, 0.018, -c0 * 0.25, -s0 * 0.25, 0.96);
    const chOut0 = fOptic(cx + c0 * 0.075, cy + s0 * 0.075, 0.012, -c0 * 0.35, -s0 * 0.35, 0.93);
    const chOut1 = fOptic(cx + c1 * 0.075, cy + s1 * 0.075, 0.012, -c1 * 0.35, -s1 * 0.35, 0.93);
    const chIn1 = fOptic(cx + c1 * 0.063, cy + s1 * 0.063, 0.018, -c1 * 0.25, -s1 * 0.25, 0.96);
    chromeTris.push([chIn0, chOut0, chOut1], [chIn0, chOut1, chIn1]);

    // 2) Full-circle glowing LED DRL Halo Ring (r = 0.049..0.063 m, sculpted 3D crown)
    const hIn0 = fOptic(cx + c0 * 0.049, cy + s0 * 0.049, 0.015, 0, 0, 1);
    const hMid0 = fOptic(cx + c0 * 0.056, cy + s0 * 0.056, 0.012, 0, 0, 1);
    const hOut0 = fOptic(cx + c0 * 0.063, cy + s0 * 0.063, 0.015, 0, 0, 1);
    const hIn1 = fOptic(cx + c1 * 0.049, cy + s1 * 0.049, 0.015, 0, 0, 1);
    const hMid1 = fOptic(cx + c1 * 0.056, cy + s1 * 0.056, 0.012, 0, 0, 1);
    const hOut1 = fOptic(cx + c1 * 0.063, cy + s1 * 0.063, 0.015, 0, 0, 1);
    haloTris.push(
      [hIn0, hMid0, hMid1], [hIn0, hMid1, hIn1],
      [hMid0, hOut0, hOut1], [hMid0, hOut1, hMid1],
    );

    // 3) Dark inner projector barrel ring (r = 0.035..0.049 m) + thin chrome projector bezel (r = 0.031..0.035 m)
    const dIn0 = fOptic(cx + c0 * 0.035, cy + s0 * 0.035, 0.022, 0, 0, 1);
    const dIn1 = fOptic(cx + c1 * 0.035, cy + s1 * 0.035, 0.022, 0, 0, 1);
    darkSepTris.push([dIn0, hIn0, hIn1], [dIn0, hIn1, dIn1]);

    const pRim0 = fOptic(cx + c0 * 0.031, cy + s0 * 0.031, 0.017, 0, 0, 1);
    const pRim1 = fOptic(cx + c1 * 0.031, cy + s1 * 0.031, 0.017, 0, 0, 1);
    chromeTris.push([pRim0, dIn0, dIn1], [pRim0, dIn1, pRim1]);

    // 4) Convex Bi-LED central projector lens dome (r = 0..0.031 m)
    const m0 = fOptic(cx + c0 * 0.017, cy + s0 * 0.017, 0.013, c0 * 0.2, s0 * 0.2, 0.96);
    const m1 = fOptic(cx + c1 * 0.017, cy + s1 * 0.017, 0.013, c1 * 0.2, s1 * 0.2, 0.96);
    haloTris.push([pCenter, m0, m1], [m0, pRim0, pRim1], [m0, pRim1, m1]);
  }
  addSymmetricTris(parts.silver, chromeTris);
  addSymmetricTris(parts.headlamp, haloTris);
  addSymmetricTris(parts.trimBlack, darkSepTris);

  // 5) Crisp Corner-Wrap Amber LED Turn-Signal Reflector Pod (x = 0.642..0.676, y = 0.768..0.848)
  {
    const ambPodR = [], ambLedR = [];
    const STEPS = 18;
    const podCx = 0.656, podCy = 0.808;
    const pC = projectToHull(podCx, podCy, 1.60, -0.018, 6);
    const lC = projectToHull(podCx, podCy, 1.60, -0.014, 6);
    for (let i = 0; i < STEPS; i++) {
      const a0 = (i / STEPS) * Math.PI * 2;
      const a1 = ((i + 1) / STEPS) * Math.PI * 2;
      const rxP = 0.016, ryP = 0.038;
      const b0 = projectToHull(podCx + Math.cos(a0) * rxP, podCy + Math.sin(a0) * ryP, 1.60, -0.016, 6);
      const b1 = projectToHull(podCx + Math.cos(a1) * rxP, podCy + Math.sin(a1) * ryP, 1.60, -0.016, 6);
      ambPodR.push([pC, b0, b1]);

      const rxL = 0.011, ryL = 0.030;
      const l0 = projectToHull(podCx + Math.cos(a0) * rxL, podCy + Math.sin(a0) * ryL, 1.60, -0.013, 6);
      const l1 = projectToHull(podCx + Math.cos(a1) * rxL, podCy + Math.sin(a1) * ryL, 1.60, -0.013, 6);
      ambLedR.push([lC, l0, l1]);
    }
    addSymmetricTris(parts.silver, ambPodR);
    addSymmetricTris(parts.amber, ambLedR);
  }

  // 6) Smooth Parametric Vertical Ruby LED Taillamp + Crisp Clear/Silver/Amber Reverse Window
  //    Traced from a single shared interior origin inside phiTaillampReverse so outer Ruby contour
  //    and inner Reverse-Window contour connect with 72 twist-free, razor-sharp structured quads!
  {
    const revOrigin = [0.700, 0.785, -1.665];
    const rubyLoop = traceHullContour(phiTaillampRuby, revOrigin[0], revOrigin[1], revOrigin[2], 72, { resampleArc: false });
    const revLoop = traceHullContour(phiTaillampReverse, revOrigin[0], revOrigin[1], revOrigin[2], 72, { resampleArc: false });

    const rubyPts = rubyLoop.pts.map((p) => projectToHull(p[0], p[1], p[2], -0.0055, 5));
    const revOuterPts = revLoop.pts.map((p) => projectToHull(p[0], p[1], p[2], -0.0065, 5));
    const revInnerPts = revLoop.pts.map((p, idx) => {
      const u = revLoop.outU[idx];
      return projectToHull(p[0] - u[0] * 0.0025, p[1] - u[1] * 0.0025, p[2] - u[2] * 0.0025, -0.0105, 5);
    });
    const revCenter = projectToHull(revOrigin[0], revOrigin[1], revOrigin[2], -0.0115, 6);

    const rubyTris = [];
    const sepTris = [];
    const revSilverTris = [];
    const N = 72;
    for (let i = 0; i < N; i++) {
      const j = (i + 1) % N;
      const midA = projectToHull(
        (rubyPts[i][0] + revOuterPts[i][0]) * 0.5,
        (rubyPts[i][1] + revOuterPts[i][1]) * 0.5,
        (rubyPts[i][2] + revOuterPts[i][2]) * 0.5,
        -0.0045, 5,
      );
      const midB = projectToHull(
        (rubyPts[j][0] + revOuterPts[j][0]) * 0.5,
        (rubyPts[j][1] + revOuterPts[j][1]) * 0.5,
        (rubyPts[j][2] + revOuterPts[j][2]) * 0.5,
        -0.0045, 5,
      );
      rubyTris.push(
        [revOuterPts[i], midA, midB], [revOuterPts[i], midB, revOuterPts[j]],
        [midA, rubyPts[i], rubyPts[j]], [midA, rubyPts[j], midB],
      );
      sepTris.push(
        [revInnerPts[i], revOuterPts[i], revOuterPts[j]],
        [revInnerPts[i], revOuterPts[j], revInnerPts[j]],
      );
      revSilverTris.push([revCenter, revInnerPts[i], revInnerPts[j]]);
    }
    addSymmetricTris(parts.taillamp, rubyTris);
    addSymmetricTris(parts.trimBlack, sepTris);
    addSymmetricTris(parts.silver, revSilverTris);

    // Small internal amber turn-signal LED chip in the lower half of the clear reverse window
    const ambC = projectToHull(0.700, 0.764, -1.665, -0.0095, 5);
    const ambChip = [];
    for (let i = 0; i < 14; i++) {
      const a0 = (i / 14) * Math.PI * 2, a1 = ((i + 1) / 14) * Math.PI * 2;
      const p0 = projectToHull(0.700 + Math.cos(a0) * 0.007, 0.764 + Math.sin(a0) * 0.012, -1.665, -0.0095, 5);
      const p1 = projectToHull(0.700 + Math.cos(a1) * 0.007, 0.764 + Math.sin(a1) * 0.012, -1.665, -0.0095, 5);
      ambChip.push([ambC, p1, p0]);
    }
    addSymmetricTris(parts.amber, ambChip);
  }
}

// ============================================================================
// 8. Perforated Front Grille, 3D Chrome Honda 'H' Badges, Crisp Panel Shut-Lines,
//    Sliding-Door Track, Fuel Cap Oval, Paired Handles, Two-Tone Mirrors & Wipers
// ============================================================================
{
  function makeConformalDiscTris(cx, cy, zSeed, rx, ry, offset, segs = 10) {
    const c = projectToHull(cx, cy, zSeed, offset, 5);
    const tris = [];
    for (let i = 0; i < segs; i++) {
      const a0 = (i / segs) * Math.PI * 2;
      const a1 = ((i + 1) / segs) * Math.PI * 2;
      const p0 = projectToHull(cx + Math.cos(a0) * rx, cy + Math.sin(a0) * ry, zSeed, offset, 5);
      const p1 = projectToHull(cx + Math.cos(a1) * rx, cy + Math.sin(a1) * ry, zSeed, offset, 5);
      tris.push([c, p0, p1]);
    }
    return tris;
  }

  const grilleDotsR = [];
  for (let row = 0; row < 4; row++) {
    const y = 0.760 + row * 0.022;
    for (let col = 0; col < 15; col++) {
      const x = 0.074 + col * 0.0218;
      for (const t of makeConformalDiscTris(x, y, 1.69, 0.0056, 0.0045, 0.0016, 8)) {
        grilleDotsR.push(t);
      }
    }
  }
  addSymmetricTris(parts.trimBlack, grilleDotsR);

  for (const ly of [0.346, 0.392, 0.438]) {
    const p0 = projectToHull(-0.58, ly - 0.006, 1.69, -0.008, 4);
    const p1 = projectToHull(0.58, ly - 0.006, 1.69, -0.008, 4);
    const p2 = projectToHull(0.58, ly + 0.006, 1.69, -0.008, 4);
    const p3 = projectToHull(-0.58, ly + 0.006, 1.69, -0.008, 4);
    parts.trimBlack.addQuadVerts(p0, p1, p2, p3);
  }

  function emitHondaBadge(cy, zSeed, scale, isRear = false) {
    const s = isRear ? -1 : 1;
    const pt = (x, y, off) => projectToHull(x, y, zSeed, off, 5);
    const addPatch = (part, x0, x1, y0, y1, off) => {
      const a = pt(x0, y0, off), b = pt(x1, y0, off), c = pt(x1, y1, off), d = pt(x0, y1, off);
      if (s > 0) part.addQuadVerts(a, b, c, d);
      else part.addQuadVerts(a, d, c, b);
    };
    const hw = 0.042 * scale, hh = 0.036 * scale;
    addPatch(parts.trimBlack, -hw, hw, cy - hh, cy + hh, 0.0022);
    const t = 0.0046 * scale;
    addPatch(parts.silver, -hw, hw, cy + hh - t, cy + hh, 0.0044);
    addPatch(parts.silver, -hw, hw, cy - hh, cy - hh + t, 0.0044);
    addPatch(parts.silver, -hw, -hw + t, cy - hh, cy + hh, 0.0044);
    addPatch(parts.silver, hw - t, hw, cy - hh, cy + hh, 0.0044);
    const ux = 0.023 * scale, uw = 0.0068 * scale, uh = 0.025 * scale;
    addPatch(parts.silver, -ux - uw, -ux, cy - uh, cy + uh, 0.0054);
    addPatch(parts.silver, ux, ux + uw, cy - uh, cy + uh, 0.0054);
    addPatch(parts.silver, -ux, ux, cy - 0.005 * scale, cy + 0.004 * scale, 0.0054);
  }
  emitHondaBadge(0.794, 1.69, 1.05, false);
  emitHondaBadge(0.965, -1.69, 0.90, true);

  {
    const a = projectToHull(-0.095, 0.558, -1.69, 0.0018, 5);
    const b = projectToHull(0.095, 0.558, -1.69, 0.0018, 5);
    const c = projectToHull(0.095, 0.596, -1.69, 0.0018, 5);
    const d = projectToHull(-0.095, 0.596, -1.69, 0.0018, 5);
    parts.trimBlack.addQuadVerts(a, d, c, b);
  }

  // 1.8 mm proud side ribbons so KHR_mesh_quantization NEVER causes dashed Z-fighting!
  const X_SIDE_SEED = 0.75;
  function emitSideRibbon(zPts, yPts, halfThick, isVertical) {
    const tris = [];
    const steps = zPts.length - 1;
    for (let i = 0; i < steps; i++) {
      const z0 = zPts[i], y0 = yPts[i], z1 = zPts[i + 1], y1 = yPts[i + 1];
      const a = projectToHull(X_SIDE_SEED, isVertical ? y0 : y0 - halfThick, isVertical ? z0 - halfThick : z0, 0.0018, 5);
      const b = projectToHull(X_SIDE_SEED, isVertical ? y0 : y0 + halfThick, isVertical ? z0 + halfThick : z0, 0.0018, 5);
      const c = projectToHull(X_SIDE_SEED, isVertical ? y1 : y1 + halfThick, isVertical ? z1 + halfThick : z1, 0.0018, 5);
      const d = projectToHull(X_SIDE_SEED, isVertical ? y1 : y1 - halfThick, isVertical ? z1 - halfThick : z1, 0.0018, 5);
      tris.push([a, b, c], [a, c, d]);
    }
    return tris;
  }

  const yDoor = Array.from({ length: 18 }, (_, i) => 0.255 + (i / 17) * (1.090 - 0.255));
  addSymmetricTris(parts.trimBlack, emitSideRibbon(yDoor.map((y) => 0.855 - 0.018 * Math.sin(((y - 0.255) / 0.835) * Math.PI)), yDoor, 0.0016, true));
  addSymmetricTris(parts.trimBlack, emitSideRibbon(yDoor.map(() => -0.055), yDoor, 0.0018, true));
  const ySlideRear = Array.from({ length: 10 }, (_, i) => 0.625 + (i / 9) * (1.090 - 0.625));
  addSymmetricTris(parts.trimBlack, emitSideRibbon(ySlideRear.map(() => -0.965), ySlideRear, 0.0016, true));

  const zSill = Array.from({ length: 18 }, (_, i) => -0.87 + (i / 17) * (0.86 - (-0.87)));
  addSymmetricTris(parts.trimBlack, emitSideRibbon(zSill, zSill.map(() => 0.255), 0.0016, false));

  const yFenderSeam = Array.from({ length: 10 }, (_, i) => 0.595 + (i / 9) * (0.718 - 0.595));
  addSymmetricTris(parts.trimBlack, emitSideRibbon(yFenderSeam.map((y) => 1.385 + 0.155 * Math.pow((y - 0.595) / 0.123, 0.85)), yFenderSeam, 0.0015, true));

  const zTrack = Array.from({ length: 14 }, (_, i) => -1.568 + (i / 13) * (-0.965 - (-1.568)));
  addSymmetricTris(parts.trimBlack, emitSideRibbon(zTrack, zTrack.map(() => 0.704), 0.0075, false));

  {
    const SEGS = 28;
    const fz = -1.335, fy = 0.952, rz = 0.062, ry = 0.085;
    for (let i = 0; i < SEGS; i++) {
      const a0 = (i / SEGS) * Math.PI * 2;
      const a1 = ((i + 1) / SEGS) * Math.PI * 2;
      const pIn0 = projectToHull(X_SIDE_SEED, fy + Math.sin(a0) * (ry - 0.0028), fz + Math.cos(a0) * (rz - 0.0028), 0.0018, 5);
      const pOut0 = projectToHull(X_SIDE_SEED, fy + Math.sin(a0) * ry, fz + Math.cos(a0) * rz, 0.0018, 5);
      const pOut1 = projectToHull(X_SIDE_SEED, fy + Math.sin(a1) * ry, fz + Math.cos(a1) * rz, 0.0018, 5);
      const pIn1 = projectToHull(X_SIDE_SEED, fy + Math.sin(a1) * (ry - 0.0028), fz + Math.cos(a1) * (rz - 0.0028), 0.0018, 5);
      parts.trimBlack.addQuadVerts(pIn0, pOut0, pOut1, pIn1);
    }
  }

  function emitDoorHandle(z0, z1, yc) {
    const zMid = (z0 + z1) * 0.5;
    const cupTris = [];
    const cCenter = projectToHull(X_SIDE_SEED, yc, zMid, 0.0018, 5);
    for (let i = 0; i < 16; i++) {
      const a0 = (i / 16) * Math.PI * 2, a1 = ((i + 1) / 16) * Math.PI * 2;
      const p0 = projectToHull(X_SIDE_SEED, yc + Math.sin(a0) * 0.020, zMid + Math.cos(a0) * 0.062, 0.0018, 5);
      const p1 = projectToHull(X_SIDE_SEED, yc + Math.sin(a1) * 0.020, zMid + Math.cos(a1) * 0.062, 0.0018, 5);
      cupTris.push([cCenter, p0, p1]);
    }
    addSymmetricTris(parts.trimBlack, cupTris);

    const U_STEPS = 14, R_SEGS = 10;
    const rings = [];
    for (let iu = 0; iu <= U_STEPS; iu++) {
      const u = iu / U_STEPS;
      const z = z0 + u * (z1 - z0);
      const base = projectToHull(X_SIDE_SEED, yc, z, -0.002, 5);
      const arch = Math.sin(u * Math.PI);
      const lift = 0.018 * Math.pow(arch, 0.65);
      const radY = 0.0135 * (0.72 + 0.28 * arch);
      const radX = 0.0085 * (0.70 + 0.30 * arch);
      const cx = base[0] + base[3] * lift;
      const cy = base[1] + base[4] * lift;
      const ring = [];
      for (let ir = 0; ir < R_SEGS; ir++) {
        const ang = (ir / R_SEGS) * Math.PI * 2;
        const ca = Math.cos(ang), sa = Math.sin(ang);
        ring.push([cx + ca * radX, cy + sa * radY, z, ca, sa, (u - 0.5) * 0.25]);
      }
      rings.push(ring);
    }
    const barTris = [];
    for (let iu = 0; iu < U_STEPS; iu++) {
      for (let ir = 0; ir < R_SEGS; ir++) {
        const inx = (ir + 1) % R_SEGS;
        const a = rings[iu][ir], b = rings[iu][inx], c = rings[iu + 1][inx], d = rings[iu + 1][ir];
        barTris.push([a, b, c], [a, c, d]);
      }
    }
    addSymmetricTris(parts.body, barTris);
  }
  emitDoorHandle(-0.385, -0.150, 0.958);
  emitDoorHandle(0.025, 0.260, 0.958);

  {
    const mcx = 0.790, mcy = 1.152, mcz = 0.595;
    const rx = 0.056, ry = 0.056, rz = 0.068;
    const LAT = 12, LON = 20;
    const capTris = [], baseTris = [];
    const sphPt = (i, j) => {
      const phi = (i / LAT - 0.5) * Math.PI;
      const th = (j / LON) * Math.PI * 2;
      const cp = Math.cos(phi), sp = Math.sin(phi);
      const ct = Math.cos(th), st = Math.sin(th);
      const sgn = (v) => (v >= 0 ? 1 : -1);
      const px = sgn(cp * ct) * Math.pow(Math.abs(cp * ct), 0.78) * rx;
      const py = sgn(sp) * Math.pow(Math.abs(sp), 0.78) * ry;
      let pz = sgn(cp * st) * Math.pow(Math.abs(cp * st), 0.78) * rz;
      if (pz < -0.028) pz = -0.028;
      const rot = -0.22;
      const rx1 = px * Math.cos(rot) + pz * Math.sin(rot);
      const rz1 = -px * Math.sin(rot) + pz * Math.cos(rot);
      const nx = cp * ct * Math.cos(rot) + cp * st * Math.sin(rot);
      const ny = sp;
      const nz = pz <= -0.0279 ? -1.0 : (-cp * ct * Math.sin(rot) + cp * st * Math.cos(rot));
      return [mcx + rx1, mcy + py, mcz + rz1, nx, ny, nz];
    };
    for (let i = 0; i < LAT; i++) {
      for (let j = 0; j < LON; j++) {
        const a = sphPt(i, j), b = sphPt(i, (j + 1) % LON), c = sphPt(i + 1, (j + 1) % LON), d = sphPt(i + 1, j);
        const target = i < 3 ? baseTris : capTris;
        target.push([a, d, c], [a, c, b]);
      }
    }
    addSymmetricTris(parts.body, capTris);
    addSymmetricTris(parts.trimBlack, baseTris);

    const stalkTris = [];
    const s0 = [[0.690, 1.098, 0.585], [0.690, 1.098, 0.635], [0.690, 1.128, 0.635], [0.690, 1.128, 0.585]];
    const s1 = [[0.775, 1.104, 0.575], [0.775, 1.104, 0.615], [0.775, 1.132, 0.615], [0.775, 1.132, 0.575]];
    for (let k = 0; k < 4; k++) {
      const kn = (k + 1) % 4;
      const a = s0[k], b = s0[kn], c = s1[kn], d = s1[k];
      const ax = b[0] - a[0], ay = b[1] - a[1], az = b[2] - a[2];
      const bx = d[0] - a[0], by = d[1] - a[1], bz = d[2] - a[2];
      const nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx;
      stalkTris.push(
        [[...a, nx, ny, nz], [...d, nx, ny, nz], [...c, nx, ny, nz]],
        [[...a, nx, ny, nz], [...c, nx, ny, nz], [...b, nx, ny, nz]],
      );
    }
    addSymmetricTris(parts.trimBlack, stalkTris);
  }

  function addWiper(x0, x1, y0, y1) {
    const steps = 8;
    for (let i = 0; i < steps; i++) {
      const t0 = i / steps, t1 = (i + 1) / steps;
      const xa = x0 + (x1 - x0) * t0, xb = x0 + (x1 - x0) * t1;
      const ya = y0 + (y1 - y0) * t0, yb = y0 + (y1 - y0) * t1;
      const p0 = projectToHull(xa, ya, 1.06, 0.005, 5);
      const p1 = projectToHull(xb, yb, 1.06, 0.005, 5);
      const p2 = projectToHull(xb, yb + 0.014, 1.05, 0.005, 5);
      const p3 = projectToHull(xa, ya + 0.014, 1.05, 0.005, 5);
      parts.trimBlack.addQuadVerts(p0, p1, p2, p3);
    }
  }
  addWiper(-0.52, 0.02, 1.104, 1.122);
  addWiper(0.00, 0.54, 1.104, 1.124);
}

// ============================================================================
// 9. Undercarriage Chassis Pan + 4 Closed Cylindrical Wheel-Well Liners
// ============================================================================
{
  const u = parts.undercarriage;
  const hx = 0.565, y0 = 0.192, y1 = 0.245, hz = 1.55;
  const c = [
    [-hx, y0, -hz], [hx, y0, -hz], [hx, y1, -hz], [-hx, y1, -hz],
    [-hx, y0, hz], [hx, y0, hz], [hx, y1, hz], [-hx, y1, hz],
  ];
  for (const [a, b, d, e] of [[0, 1, 5, 4], [4, 5, 6, 7], [1, 0, 3, 2], [5, 1, 2, 6], [0, 4, 7, 3]]) {
    u.addFlatQuad(c[a], c[b], c[d], c[e]);
  }

  const wellTrisR = [];
  for (const wz of [WHEEL_Z_R, WHEEL_Z_F]) {
    const SEGS = 28;
    const xIn = 0.535, xOut = 0.728;
    for (let i = 0; i < SEGS; i++) {
      const a0 = -0.32 + (i / SEGS) * (Math.PI + 0.64);
      const a1 = -0.32 + ((i + 1) / SEGS) * (Math.PI + 0.64);
      const z0 = wz + Math.cos(a0) * (ARCH_R + 0.004);
      const y0w = Math.max(0.188, WHEEL_Y + Math.sin(a0) * (ARCH_R + 0.004));
      const z1 = wz + Math.cos(a1) * (ARCH_R + 0.004);
      const y1w = Math.max(0.188, WHEEL_Y + Math.sin(a1) * (ARCH_R + 0.004));
      const n0z = -Math.cos(a0), n0y = -Math.sin(a0);
      const n1z = -Math.cos(a1), n1y = -Math.sin(a1);
      wellTrisR.push(
        [[xOut, y0w, z0, 0, n0y, n0z], [xIn, y0w, z0, 0, n0y, n0z], [xIn, y1w, z1, 0, n1y, n1z]],
        [[xOut, y0w, z0, 0, n0y, n0z], [xIn, y1w, z1, 0, n1y, n1z], [xOut, y1w, z1, 0, n1y, n1z]],
      );
      wellTrisR.push([
        [xIn, WHEEL_Y, wz, 1, 0, 0],
        [xIn, y1w, z1, 1, 0, 0],
        [xIn, y0w, z0, 1, 0, 0],
      ]);
    }
  }
  addSymmetricTris(parts.undercarriage, wellTrisR);
}

// ============================================================================
// 10. Authentic Two-Tone White-Ring 4-Slot N-BOX Kei Wheels
// ============================================================================
{
  function addLatheX(part, cx, cy, cz, profile, segs = 36) {
    const tris = [];
    for (let k = 0; k < profile.length - 1; k++) {
      const [x0, r0] = profile[k];
      const [x1, r1] = profile[k + 1];
      const dx = x1 - x0, dr = r1 - r0;
      let nxM = -dr, nrM = dx;
      const nl = Math.hypot(nxM, nrM) || 1;
      nxM /= nl; nrM /= nl;

      for (let i = 0; i < segs; i++) {
        const a0 = (i / segs) * Math.PI * 2;
        const a1 = ((i + 1) / segs) * Math.PI * 2;
        const s0 = Math.sin(a0), c0 = Math.cos(a0);
        const s1 = Math.sin(a1), c1 = Math.cos(a1);
        const v00 = [cx + x0, cy + s0 * r0, cz + c0 * r0, nxM, nrM * s0, nrM * c0];
        const v10 = [cx + x1, cy + s0 * r1, cz + c0 * r1, nxM, nrM * s0, nrM * c0];
        const v11 = [cx + x1, cy + s1 * r1, cz + c1 * r1, nxM, nrM * s1, nrM * c1];
        const v01 = [cx + x0, cy + s1 * r0, cz + c1 * r0, nxM, nrM * s1, nrM * c1];
        tris.push([v00, v10, v11], [v00, v11, v01]);
      }
    }
    addSymmetricTris(part, tris);
  }

  const WHEEL_X = 0.638;
  const HW = 0.084;
  for (const wz of [WHEEL_Z_R, WHEEL_Z_F]) {
    addLatheX(parts.wheelTire, WHEEL_X, WHEEL_Y, wz, [
      [-HW, 0.188],
      [-HW - 0.005, 0.230],
      [-HW + 0.010, 0.268],
      [-HW + 0.030, TIRE_R],
      [HW - 0.030, TIRE_R],
      [HW - 0.010, 0.268],
      [HW + 0.005, 0.230],
      [HW, 0.194],
    ], 36);

    addLatheX(parts.wheelWhite, WHEEL_X + HW, WHEEL_Y, wz, [
      [-0.006, 0.194],
      [0.004, 0.194],
      [0.008, 0.174],
      [0.006, 0.148],
      [-0.004, 0.146],
    ], 36);

    addLatheX(parts.trimBlack, WHEEL_X + HW, WHEEL_Y, wz, [
      [-0.005, 0.148],
      [0.003, 0.148],
      [0.006, 0.116],
      [0.004, 0.086],
    ], 32);

    const spokeTris = [];
    for (let s = 0; s < 4; s++) {
      const baseA = (s / 4) * Math.PI * 2 + Math.PI * 0.25;
      const da = 0.26;
      const xFace = WHEEL_X + HW + 0.0075;
      const rIn = 0.084, rOut = 0.150;
      const p0 = [xFace, WHEEL_Y + Math.sin(baseA - da) * rIn, wz + Math.cos(baseA - da) * rIn, 1, 0, 0];
      const p1 = [xFace, WHEEL_Y + Math.sin(baseA - da * 0.82) * rOut, wz + Math.cos(baseA - da * 0.82) * rOut, 1, 0, 0];
      const p2 = [xFace, WHEEL_Y + Math.sin(baseA + da * 0.82) * rOut, wz + Math.cos(baseA + da * 0.82) * rOut, 1, 0, 0];
      const p3 = [xFace, WHEEL_Y + Math.sin(baseA + da) * rIn, wz + Math.cos(baseA + da) * rIn, 1, 0, 0];
      spokeTris.push([p0, p1, p2], [p0, p2, p3]);
    }
    addSymmetricTris(parts.wheelRim, spokeTris);

    addLatheX(parts.wheelRim, WHEEL_X + HW, WHEEL_Y, wz, [
      [0.004, 0.088],
      [0.011, 0.082],
      [0.014, 0.042],
      [0.011, 0.036],
      [0.015, 0.028],
      [0.016, 0.0005],
    ], 28);
  }
}

// ============================================================================
// 11. Flush Offset Front & Center Rear Japanese Kei License Plates
// ============================================================================
{
  function emitPlate(cx, cy, zSeed, isRear) {
    const hw = 0.165, hh = 0.0825;
    const c = projectToHull(cx, cy, zSeed, 0, 5);
    const zFace = c[2] + (isRear ? -0.012 : 0.012);
    const zBack = c[2] + (isRear ? -0.002 : 0.002);
    const nz = isRear ? -1 : 1;

    const bw = 0.172, bh = 0.088;
    const xL = isRear ? cx + bw : cx - bw;
    const xR = isRear ? cx - bw : cx + bw;
    parts.plateBacking.addFlatQuad(
      [xL, cy - bh, zFace - nz * 0.002],
      [xR, cy - bh, zFace - nz * 0.002],
      [xR, cy + bh, zFace - nz * 0.002],
      [xL, cy + bh, zFace - nz * 0.002],
    );
    parts.plateBacking.addFlatQuad([xL, cy + bh, zBack], [xL, cy + bh, zFace], [xR, cy + bh, zFace], [xR, cy + bh, zBack]);
    parts.plateBacking.addFlatQuad([xR, cy - bh, zBack], [xR, cy - bh, zFace], [xL, cy - bh, zFace], [xL, cy - bh, zBack]);

    const fxL = isRear ? cx + hw : cx - hw;
    const fxR = isRear ? cx - hw : cx + hw;
    parts.plateFace.addFlatQuad(
      [fxL, cy - hh, zFace],
      [fxR, cy - hh, zFace],
      [fxR, cy + hh, zFace],
      [fxL, cy + hh, zFace],
      [0, 0], [1, 0], [1, 1], [0, 1],
    );
  }
  emitPlate(-0.235, 0.388, 1.69, false);
  emitPlate(0.0, 0.405, -1.69, true);
}

// ============================================================================
// 12. Write Multi-Material Clean GLB (EXT_meshopt_compression + KHR_mesh_quantization)
// ============================================================================
const doc = new Document();
const buffer = doc.createBuffer();
const scene = doc.createScene('HondaNBoxCAD');

const matConfigs = {
  body:          { color: [0.82, 0.84, 0.86, 1], roughness: 0.30, metallic: 0.12 },
  glass:         { color: [0.09, 0.12, 0.16, 0.52], roughness: 0.06, metallic: 0.10, alphaMode: 'BLEND' },
  trimBlack:     { color: [0.08, 0.09, 0.10, 1], roughness: 0.42, metallic: 0.06 },
  undercarriage: { color: [0.05, 0.05, 0.06, 1], roughness: 0.88, metallic: 0.00 },
  wheelTire:     { color: [0.10, 0.10, 0.11, 1], roughness: 0.86, metallic: 0.00 },
  wheelWhite:    { color: [0.95, 0.96, 0.97, 1], roughness: 0.24, metallic: 0.08 },
  wheelRim:      { color: [0.80, 0.82, 0.85, 1], roughness: 0.24, metallic: 0.72 },
  headlamp:      { color: [0.98, 0.96, 0.88, 1], roughness: 0.12, metallic: 0.15 },
  taillamp:      { color: [0.84, 0.10, 0.10, 1], roughness: 0.16, metallic: 0.12 },
  amber:         { color: [0.92, 0.50, 0.06, 1], roughness: 0.20, metallic: 0.10 },
  silver:        { color: [0.88, 0.90, 0.92, 1], roughness: 0.18, metallic: 0.85 },
  clearLens:     { color: [0.90, 0.94, 0.98, 0.28], roughness: 0.05, metallic: 0.05, alphaMode: 'BLEND' },
  plateBacking:  { color: [0.08, 0.09, 0.10, 1], roughness: 0.45, metallic: 0.08 },
  plateFace:     { color: [0.95, 0.82, 0.16, 1], roughness: 0.36, metallic: 0.10 },
};

let totalVerts = 0, totalTris = 0;
for (const [name, pm] of Object.entries(parts)) {
  if (pm.idx.length === 0) continue;
  const vCnt = pm.pos.length / 3;
  const tCnt = pm.idx.length / 3;
  totalVerts += vCnt;
  totalTris += tCnt;
  if (vCnt > 65535) {
    throw new Error(`Part ${name} exceeds Uint16 vertex limit: ${vCnt}`);
  }

  const cfg = matConfigs[name];
  const mat = doc.createMaterial(name)
    .setBaseColorFactor(cfg.color)
    .setRoughnessFactor(cfg.roughness)
    .setMetallicFactor(cfg.metallic);
  if (cfg.alphaMode) mat.setAlphaMode(cfg.alphaMode);

  const pAcc = doc.createAccessor(`${name}_pos`).setType('VEC3').setArray(new Float32Array(pm.pos)).setBuffer(buffer);
  const nAcc = doc.createAccessor(`${name}_norm`).setType('VEC3').setArray(new Float32Array(pm.norm)).setBuffer(buffer);
  const uvAcc = doc.createAccessor(`${name}_uv`).setType('VEC2').setArray(new Float32Array(pm.uv)).setBuffer(buffer);
  const iAcc = doc.createAccessor(`${name}_idx`).setType('SCALAR').setArray(new Uint16Array(pm.idx)).setBuffer(buffer);

  const prim = doc.createPrimitive()
    .setAttribute('POSITION', pAcc)
    .setAttribute('NORMAL', nAcc)
    .setAttribute('TEXCOORD_0', uvAcc)
    .setIndices(iAcc)
    .setMaterial(mat);

  const mesh = doc.createMesh(name).addPrimitive(prim);
  scene.addChild(doc.createNode(name).setMesh(mesh));
}

const io = new NodeIO();
const { EXTMeshoptCompression, KHRMeshQuantization } = await import(pathToFileURL(require.resolve('@gltf-transform/extensions')).href);
const { meshopt } = await import(pathToFileURL(require.resolve('@gltf-transform/functions')).href);
const { MeshoptEncoder, MeshoptDecoder } = await import(pathToFileURL(require.resolve('meshoptimizer')).href);
await MeshoptEncoder.ready;
await MeshoptDecoder.ready;
io.registerExtensions([EXTMeshoptCompression, KHRMeshQuantization]);
io.registerDependencies({
  'meshopt.encoder': MeshoptEncoder,
  'meshopt.decoder': MeshoptDecoder,
});
await doc.transform(meshopt({ encoder: MeshoptEncoder, level: 'medium' }));

const outGlb = path.join(REPO, 'model_viewer/assets/vehicles/honda_nbox_clean.glb');
const glbBytes = await io.writeBinary(doc);
fs.writeFileSync(outGlb, glbBytes);
console.log(`Wrote ${outGlb}: ${(glbBytes.byteLength / 1024).toFixed(1)} KB (${totalVerts} verts, ${totalTris} tris)`);
