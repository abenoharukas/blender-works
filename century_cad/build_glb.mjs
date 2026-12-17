import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import { fileURLToPath, pathToFileURL } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(__dirname, '..');
const require = createRequire(path.join(REPO, 'package.json'));
const importPkg = (name) => import(pathToFileURL(require.resolve(name)).href);

const { Document, NodeIO } = await importPkg('@gltf-transform/core');
const {
  EXTMeshoptCompression,
  KHRMeshQuantization,
  KHRMaterialsClearcoat,
} = await importPkg('@gltf-transform/extensions');
const { meshopt } = await importPkg('@gltf-transform/functions');
const { MeshoptEncoder, MeshoptDecoder } = await importPkg('meshoptimizer');
const { createCanvas } = await importPkg('@napi-rs/canvas');

await Promise.all([MeshoptEncoder.ready, MeshoptDecoder.ready]);

// ============================================================================
// 1. Authentic 1:1 2nd-Gen Toyota Century V12 (E-GZG50 / DBA-GZG50, 1997-2017)
//    100% Structured Parametric CAD (5 Primitives, Zero SDF Voxelization):
//      - Overall Length : 5,270 mm (z in [-2.635, +2.635])
//      - Overall Width  : 1,890 mm excluding mirrors (halfW = 0.945 m at arch chrome lips)
//      - Overall Height : 1,475 mm (roof crown centerline y = 1.475 m; side drip rail y = 1.427 m)
//      - Wheelbase      : 3,025 mm (WHEEL_Z_F = +1.665 m [970 mm F-overhang],
//                                   WHEEL_Z_R = -1.360 m [1,275 mm formal R-overhang])
//      - Track F / R    : 1,575 mm (WHEEL_X = +-0.7875 m)
//      - Tires          : 225/60R16 98H (TIRE_R = 0.338 m, ARCH_R = 0.372 m)
//      - Finish         : Kamui Eternal Black (202) + Satin-Silver Lower Cladding + Bright Chrome
// ============================================================================
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const lerp = (a, b, t) => a + (b - a) * t;
const smoothstep = (e0, e1, x) => {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};

const WHEEL_Z_F = 1.665;
const WHEEL_Z_R = -1.360;
const WHEEL_X = 0.7875;
const TIRE_R = 0.338;
const WHEEL_Y = TIRE_R;
const ARCH_R = 0.372;

// Master longitudinal panel seam coordinates
const Z_SEAM_FRONT_ARCH = 2.075;
const Z_DOOR_FRONT = 1.035;
const Z_DOOR_MID = -0.055;
const Z_DOOR_REAR_TOP = -1.145;
const Z_DOOR_REAR_BOT = -0.935;
const Z_SEAM_REAR_ARCH = -1.775;

const Y_CLAD_SPLIT = 0.288;
const Y_ROCKER_CHROME_TOP = 0.304;

// Curved plan-view parting lines matching GZG50 Top Blueprint
const xHoodSideAt = (z) => lerp(0.778, 0.742, clamp((z - 1.02) / (2.54 - 1.02), 0, 1));
const xTrunkSideAt = (z) => lerp(0.760, 0.728, clamp((-1.64 - z) / (2.52 - 1.64), 0, 1));
const zNoseHeaderAt = (x) => 2.526 - 0.048 * Math.pow(clamp(Math.abs(x) / 0.80, 0, 1), 2.0);
const zHoodRearAt = (x) => 1.078 - 0.052 * Math.pow(clamp(Math.abs(x) / 0.778, 0, 1), 2.0);
const zWsBaseAt = (x) => 1.042 - 0.054 * Math.pow(clamp(Math.abs(x) / 0.784, 0, 1), 2.0);
const yWsBaseEdgeAt = (x) => 0.964 + 0.012 * (1.0 - Math.pow(clamp(Math.abs(x) / 0.784, 0, 1), 2.0));

const zRearGlassBaseAt = (x) => -1.655 + 0.056 * Math.pow(clamp(Math.abs(x) / 0.760, 0, 1), 2.0);
const zTailHeaderAt = (x) => -2.512 + 0.052 * Math.pow(clamp(Math.abs(x) / 0.78, 0, 1), 2.0);

// Curved rear VIP door trailing shutline curving smoothly around the rear wheel arch
function zRearDoorSeamAt(y) {
  const f = clamp((y - 0.340) / (0.976 - 0.340), 0, 1);
  return lerp(Z_DOOR_REAR_BOT, Z_DOOR_REAR_TOP, Math.pow(f, 0.86));
}

// Master 1:1 Side-View Beltline (~66% of 1.475 m overall height -> 2.04:1 Door-to-Glass ratio)
function yBeltAt(z) {
  if (z >= 1.055) {
    const t = clamp((z - 1.055) / (2.526 - 1.055), 0, 1);
    return 0.962 - 0.044 * t - 0.084 * Math.pow(t, 1.75);
  }
  if (z >= -1.655) {
    const t = (1.055 - z) / (1.055 - (-1.655));
    return 0.962 + 0.016 * smoothstep(0.0, 1.0, t);
  }
  const t = clamp((-1.655 - z) / (2.512 - 1.655), 0, 1);
  return 0.978 - 0.030 * t - 0.054 * Math.pow(t, 1.65);
}

// G^1 outer fender/quarter crown drop ahead of front door & behind rear backlight
function crownDropAt(z) {
  if (z > Z_DOOR_FRONT) {
    return 0.022 * smoothstep(Z_DOOR_FRONT, 1.380, z);
  }
  if (z < -1.655) {
    return 0.016 * smoothstep(-1.655, -1.960, z);
  }
  return 0.0;
}
function yFenderSeamAt(z) {
  return yBeltAt(z) - crownDropAt(z);
}

// Plan-view mid-body half-width (0.928 m cabin -> 0.939 m over wheel-arch swell + 0.006 m 3D chrome lip = 0.945 m = 1,890 mm!)
function xBaseAt(z) {
  const noseTaper = 0.034 * Math.pow(clamp((z - WHEEL_Z_F) / 0.92, 0, 1), 1.80);
  const tailTaper = 0.032 * Math.pow(clamp((WHEEL_Z_R - z) / 1.18, 0, 1), 1.80);
  return 0.928 - noseTaper - tailTaper;
}

// Signature GZG50 High Formal Imperial Shoulder Crease yWaist(z) (~0.856-0.870 m along doors,
// aligned with headlamp top brow, 4 chrome door handles, and trunk/taillamp shoulder!)
const WAIST_FRAC = 0.835;
function yWaistAt(z) {
  return lerp(Y_ROCKER_CHROME_TOP, yFenderSeamAt(z), WAIST_FRAC);
}

function shoulderInwardAt(z) {
  const fFront = smoothstep(1.15, 2.48, z);
  const fRear = smoothstep(-1.65, -2.48, z);
  return 0.046 - 0.014 * fFront - 0.012 * fRear;
}

function xSillAt(z) {
  return xBaseAt(z) - 0.006 - shoulderInwardAt(z);
}

function archFlareAt(z, y) {
  const yB = yFenderSeamAt(z);
  const spanF = z <= WHEEL_Z_F
    ? Math.exp(-Math.pow((WHEEL_Z_F - z) / 0.50, 2.0))
    : Math.max(0.0, 1.0 - 0.82 * Math.pow(clamp((z - WHEEL_Z_F) / 0.88, 0, 1), 1.7));
  const spanR = z >= WHEEL_Z_R
    ? Math.exp(-Math.pow((z - WHEEL_Z_R) / 0.54, 2.0))
    : Math.max(0.0, 1.0 - 0.80 * Math.pow(clamp((WHEEL_Z_R - z) / 1.12, 0, 1), 1.7));
  const uUp = clamp((y - Y_ROCKER_CHROME_TOP) / Math.max(0.06, yB - Y_ROCKER_CHROME_TOP), 0, 1);
  const topBevel = 1.0 - Math.pow(clamp((uUp - 0.65) / 0.35, 0, 1), 1.65);
  const lowFade = smoothstep(0.18, 0.28, y);
  return (0.011 * spanF + 0.011 * spanR) * lowFade * topBevel;
}

const _waistRawFold = (uu) => {
  const d = (uu - WAIST_FRAC) / 0.036;
  return 0.5 * (d + Math.hypot(d, 1.0));
};
const _WAIST_F0 = _waistRawFold(0.0);
const _WAIST_F1 = _waistRawFold(1.0);

// Strictly Convex Class-A GZG50 Bodyside Cross-Section xSide(z, y):
//   At y = yFenderSeamAt(z): evalSideX(z, yFenderSeamAt(z)) === xSillAt(z) to 0.0000 mm identically!
function evalSideX(z, y) {
  const yB = yFenderSeamAt(z);
  const base = xBaseAt(z);
  const flare = archFlareAt(z, y);

  const spanUp = Math.max(0.06, yB - Y_ROCKER_CHROME_TOP);
  const uUp = clamp((y - Y_ROCKER_CHROME_TOP) / spanUp, 0, 1);
  const lowerTaper = -0.006 * uUp;
  const foldNorm = (_waistRawFold(uUp) - _WAIST_F0) / (_WAIST_F1 - _WAIST_F0);
  const shoulderChamfer = -shoulderInwardAt(z) * foldNorm;

  const tLow = clamp((Y_ROCKER_CHROME_TOP - y) / (Y_ROCKER_CHROME_TOP - 0.195), 0, 1);
  const lowTuck = -0.036 * Math.pow(tLow, 1.48);

  return base + flare + lowerTaper + shoulderChamfer + lowTuck;
}

function evalSideNormal(z, y) {
  const dz = 0.0022;
  const yB = yFenderSeamAt(z);
  const yLo = Math.max(0.185, y - 0.0018);
  const yHi = Math.min(yB, y + 0.0018);
  const dxdz = (evalSideX(z + dz, y) - evalSideX(z - dz, y)) / (2 * dz);
  const dxdy = yHi > yLo + 1e-5 ? (evalSideX(z, yHi) - evalSideX(z, yLo)) / (yHi - yLo) : 0;
  const nl = Math.hypot(1.0, -dxdy, -dxdz) || 1;
  return [1.0 / nl, -dxdy / nl, -dxdz / nl];
}

// ============================================================================
// 2. Analytic World-Space Static Ambient Occlusion (`COLOR_0`)
// ============================================================================
function computeWorldAO(x, y, z, nx, ny, nz, mult = 1.0) {
  const ax = Math.abs(x);
  const hFactor = lerp(0.58, 1.0, smoothstep(0.16, 0.38, y));
  const downFactor = lerp(1.0, 0.78, clamp(-ny, 0, 1) * smoothstep(0.48, 0.18, y));

  const dF = Math.hypot(z - WHEEL_Z_F, y - WHEEL_Y);
  const dR = Math.hypot(z - WHEEL_Z_R, y - WHEEL_Y);
  const dArch = Math.min(dF, dR);
  let archAO = 1.0;
  if (dArch < ARCH_R + 0.026 && ax > 0.55) {
    const inward = smoothstep(0.92, 0.64, ax);
    const radial = smoothstep(ARCH_R + 0.026, ARCH_R - 0.04, dArch);
    archAO = lerp(1.0, 0.34, inward * radial);
  }

  return clamp(hFactor * downFactor * archAO * mult, 0.20, 1.0);
}

// ============================================================================
// 3. PartMesh (`COLOR_0` + Local Pivot) & 5 Explicit Parametric Primitives
// ============================================================================
class PartMesh {
  constructor(name, origin = [0, 0, 0]) {
    this.name = name;
    this.origin = origin;
    this.pos = [];
    this.norm = [];
    this.uv = [];
    this.col = [];
    this.idx = [];
    this._map = new Map();
  }

  addVert(wx, wy, wz, nx, ny, nz, u = 0, v = 0, aoMult = 1.0) {
    const nl = Math.hypot(nx, ny, nz) || 1;
    const ux = nx / nl, uy = ny / nl, uz = nz / nl;
    const ao = computeWorldAO(wx, wy, wz, ux, uy, uz, aoMult);
    const lx = wx - this.origin[0];
    const ly = wy - this.origin[1];
    const lz = wz - this.origin[2];
    const key = `${Math.round(lx * 20000)},${Math.round(ly * 20000)},${Math.round(lz * 20000)}|${Math.round(ux * 1000)},${Math.round(uy * 1000)},${Math.round(uz * 1000)}|${Math.round(u * 4000)},${Math.round(v * 4000)}|${Math.round(ao * 200)}`;
    let vi = this._map.get(key);
    if (vi === undefined) {
      vi = this.pos.length / 3;
      this._map.set(key, vi);
      this.pos.push(lx, ly, lz);
      this.norm.push(ux, uy, uz);
      this.uv.push(u, v);
      this.col.push(ao, ao, ao);
    }
    return vi;
  }

  addTriVerts(v0, v1, v2) {
    const ax = v1[0] - v0[0], ay = v1[1] - v0[1], az = v1[2] - v0[2];
    const bx = v2[0] - v0[0], by = v2[1] - v0[1], bz = v2[2] - v0[2];
    const cx = ay * bz - az * by, cy = az * bx - ax * bz, cz = ax * by - ay * bx;
    if (cx * cx + cy * cy + cz * cz < 1e-14) return;
    const anx = v0[3] + v1[3] + v2[3];
    const any = v0[4] + v1[4] + v2[4];
    const anz = v0[5] + v1[5] + v2[5];
    const i0 = this.addVert(v0[0], v0[1], v0[2], v0[3], v0[4], v0[5], v0[6] ?? 0, v0[7] ?? 0, v0[8] ?? 1);
    const i1 = this.addVert(v1[0], v1[1], v1[2], v1[3], v1[4], v1[5], v1[6] ?? 0, v1[7] ?? 0, v1[8] ?? 1);
    const i2 = this.addVert(v2[0], v2[1], v2[2], v2[3], v2[4], v2[5], v2[6] ?? 0, v2[7] ?? 0, v2[8] ?? 1);
    if (i0 === i1 || i1 === i2 || i2 === i0) return;
    if (cx * anx + cy * any + cz * anz >= 0) this.idx.push(i0, i1, i2);
    else this.idx.push(i0, i2, i1);
  }

  addQuadVerts(a, b, c, d) {
    const dAC = Math.hypot(c[0] - a[0], c[1] - a[1], c[2] - a[2]);
    const dBD = Math.hypot(d[0] - b[0], d[1] - b[1], d[2] - b[2]);
    if (dAC <= dBD) {
      this.addTriVerts(a, b, c);
      this.addTriVerts(a, c, d);
    } else {
      this.addTriVerts(a, b, d);
      this.addTriVerts(b, c, d);
    }
  }

  addFlatQuad(p0, p1, p2, p3, uv0 = [0, 0], uv1 = [1, 0], uv2 = [1, 1], uv3 = [0, 1], aoMult = 1.0) {
    const ax = p1[0] - p0[0], ay = p1[1] - p0[1], az = p1[2] - p0[2];
    const bx = p3[0] - p0[0], by = p3[1] - p0[1], bz = p3[2] - p0[2];
    let nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx;
    const l = Math.hypot(nx, ny, nz) || 1;
    nx /= l; ny /= l; nz /= l;
    this.addQuadVerts(
      [p0[0], p0[1], p0[2], nx, ny, nz, uv0[0], uv0[1], aoMult],
      [p1[0], p1[1], p1[2], nx, ny, nz, uv1[0], uv1[1], aoMult],
      [p2[0], p2[1], p2[2], nx, ny, nz, uv2[0], uv2[1], aoMult],
      [p3[0], p3[1], p3[2], nx, ny, nz, uv3[0], uv3[1], aoMult],
    );
  }
}

const mirrorVert = (v) => [-v[0], v[1], v[2], -v[3], v[4], v[5], v[6] ?? 0, v[7] ?? 0, v[8] ?? 1];
const mirrorTri = (t) => [mirrorVert(t[0]), mirrorVert(t[2]), mirrorVert(t[1])];
function addSymmetricTris(part, tris) {
  for (const t of tris) {
    part.addTriVerts(t[0], t[1], t[2]);
    const mt = mirrorTri(t);
    part.addTriVerts(mt[0], mt[1], mt[2]);
  }
}
function addSingleTris(part, tris) {
  for (const t of tris) part.addTriVerts(t[0], t[1], t[2]);
}

function addBox(part, cx, cy, cz, hx, hy, hz, aoMult = 1.0) {
  const c = [
    [cx - hx, cy - hy, cz - hz], [cx + hx, cy - hy, cz - hz], [cx + hx, cy + hy, cz - hz], [cx - hx, cy + hy, cz - hz],
    [cx - hx, cy - hy, cz + hz], [cx + hx, cy - hy, cz + hz], [cx + hx, cy + hy, cz + hz], [cx - hx, cy + hy, cz + hz],
  ];
  for (const [a, b, d, e] of [[4, 5, 6, 7], [1, 0, 3, 2], [5, 1, 2, 6], [0, 4, 7, 3], [7, 6, 2, 3], [0, 1, 5, 4]]) {
    part.addFlatQuad(c[a], c[b], c[d], c[e], [0, 0], [1, 0], [1, 1], [0, 1], aoMult);
  }
}

function buildSuperellipsoidTris({
  cx, cy, cz, rx, ry, rz,
  ex = 0.45, ey = 0.45, ez = 0.45,
  rotY = 0, rotX = 0, rotZ = 0,
  latSegs = 10, lonSegs = 16,
  clipMinZ = -Infinity, clipMaxZ = Infinity,
  aoMult = 1.0,
}) {
  const spow = (v, e) => (v >= 0 ? 1 : -1) * Math.pow(Math.abs(v), e);
  const cyR = Math.cos(rotY), syR = Math.sin(rotY);
  const cxR = Math.cos(rotX), sxR = Math.sin(rotX);
  const czR = Math.cos(rotZ), szR = Math.sin(rotZ);
  const xform = (lx, ly, lz) => {
    const x1 = lx * czR - ly * szR, y1 = lx * szR + ly * czR, z1 = lz;
    const x2 = x1, y2 = y1 * cxR - z1 * sxR, z2 = y1 * sxR + z1 * cxR;
    return [x2 * cyR + z2 * syR, y2, -x2 * syR + z2 * cyR];
  };
  const sample = (phi, th) => {
    const cp = Math.cos(phi), sp = Math.sin(phi);
    const ct = Math.cos(th), st = Math.sin(th);
    const lx = spow(cp * ct, ex) * rx;
    const ly = spow(sp, ey) * ry;
    const lz = clamp(spow(cp * st, ez) * rz, clipMinZ, clipMaxZ);
    const nxL = spow(cp * ct, 2 - ex) / Math.max(1e-4, rx);
    const nyL = spow(sp, 2 - ey) / Math.max(1e-4, ry);
    let nzL = spow(cp * st, 2 - ez) / Math.max(1e-4, rz);
    if (lz <= clipMinZ + 1e-5) nzL = -2.0;
    if (lz >= clipMaxZ - 1e-5) nzL = 2.0;
    const [wx, wy, wz] = xform(lx, ly, lz);
    const [wnx, wny, wnz] = xform(nxL, nyL, nzL);
    const nl = Math.hypot(wnx, wny, wnz) || 1;
    return [cx + wx, cy + wy, cz + wz, wnx / nl, wny / nl, wnz / nl, th / (Math.PI * 2), phi / Math.PI + 0.5, aoMult];
  };
  const grid = [];
  for (let i = 0; i <= latSegs; i++) {
    const phi = (i / latSegs - 0.5) * Math.PI * 0.9999;
    const row = [];
    for (let j = 0; j <= lonSegs; j++) row.push(sample(phi, (j / lonSegs) * Math.PI * 2));
    grid.push(row);
  }
  const tris = [];
  for (let i = 0; i < latSegs; i++) {
    for (let j = 0; j < lonSegs; j++) {
      const a = grid[i][j], b = grid[i][j + 1], c = grid[i + 1][j + 1], d = grid[i + 1][j];
      tris.push([a, d, c], [a, c, b]);
    }
  }
  return tris;
}

function buildStructuredPatch(evalFn, uKnots, vKnots, {
  outwardHintFn = null,
  uvFn = null,
  aoFn = null,
  skipCellFn = null,
  centerSymX = false,
} = {}) {
  const us = typeof uKnots === 'number' ? Array.from({ length: uKnots + 1 }, (_, i) => i / uKnots) : uKnots;
  const vs = typeof vKnots === 'number' ? Array.from({ length: vKnots + 1 }, (_, i) => i / vKnots) : vKnots;
  const NU = us.length - 1;
  const NV = vs.length - 1;

  const posGrid = [];
  for (let iu = 0; iu <= NU; iu++) {
    const col = [];
    for (let iv = 0; iv <= NV; iv++) {
      col.push(evalFn(us[iu], vs[iv], iu, iv));
    }
    posGrid.push(col);
  }

  const fullGrid = [];
  for (let iu = 0; iu <= NU; iu++) {
    const col = [];
    for (let iv = 0; iv <= NV; iv++) {
      const p = posGrid[iu][iv];
      let nx, ny, nz;
      if (p.length >= 6) {
        nx = p[3]; ny = p[4]; nz = p[5];
      } else if (evalFn.length <= 2) {
        const uLo = Math.min(us[0], us[NU]), uHi = Math.max(us[0], us[NU]);
        const vLo = Math.min(vs[0], vs[NV]), vHi = Math.max(vs[0], vs[NV]);
        const du = Math.max(1e-5, Math.abs(us[NU] - us[0]) * 0.00075) * Math.sign(us[NU] - us[0] || 1);
        const dv = Math.max(1e-5, Math.abs(vs[NV] - vs[0]) * 0.00075) * Math.sign(vs[NV] - vs[0] || 1);
        const u0 = clamp(us[iu] - du, uLo, uHi), u1 = clamp(us[iu] + du, uLo, uHi);
        const v0 = clamp(vs[iv] - dv, vLo, vHi), v1 = clamp(vs[iv] + dv, vLo, vHi);
        const pU0 = evalFn(u0, vs[iv]);
        const pU1 = evalFn(u1, vs[iv]);
        const pV0 = evalFn(us[iu], v0);
        const pV1 = evalFn(us[iu], v1);
        const ux = pU1[0] - pU0[0], uy = pU1[1] - pU0[1], uz = pU1[2] - pU0[2];
        const vx = pV1[0] - pV0[0], vy = pV1[1] - pV0[1], vz = pV1[2] - pV0[2];
        nx = uy * vz - uz * vy;
        ny = uz * vx - ux * vz;
        nz = ux * vy - uy * vx;
      } else {
        const pU0 = posGrid[Math.max(0, iu - 1)][iv];
        const pU1 = posGrid[Math.min(NU, iu + 1)][iv];
        const pV0 = posGrid[iu][Math.max(0, iv - 1)];
        const pV1 = posGrid[iu][Math.min(NV, iv + 1)];
        const ux = pU1[0] - pU0[0], uy = pU1[1] - pU0[1], uz = pU1[2] - pU0[2];
        const vx = pV1[0] - pV0[0], vy = pV1[1] - pV0[1], vz = pV1[2] - pV0[2];
        nx = uy * vz - uz * vy;
        ny = uz * vx - ux * vz;
        nz = ux * vy - uy * vx;
      }
      if (outwardHintFn) {
        const h = outwardHintFn(us[iu], vs[iv], p, iu, iv);
        if (nx * h[0] + ny * h[1] + nz * h[2] < 0) {
          nx = -nx; ny = -ny; nz = -nz;
        }
      }
      if (centerSymX && Math.abs(p[0]) < 1e-5) nx = 0;
      const nl = Math.hypot(nx, ny, nz) || 1;
      const [tu, tv] = uvFn ? uvFn(us[iu], vs[iv], p, iu, iv) : [us[iu], vs[iv]];
      const ao = aoFn ? aoFn(us[iu], vs[iv], p, iu, iv) : 1.0;
      col.push([p[0], p[1], p[2], nx / nl, ny / nl, nz / nl, tu, tv, ao]);
    }
    fullGrid.push(col);
  }

  const tris = [];
  for (let iu = 0; iu < NU; iu++) {
    for (let iv = 0; iv < NV; iv++) {
      if (skipCellFn && skipCellFn(us[iu], us[iu + 1], vs[iv], vs[iv + 1], iu, iv)) continue;
      const a = fullGrid[iu][iv];
      const b = fullGrid[iu + 1][iv];
      const c = fullGrid[iu + 1][iv + 1];
      const d = fullGrid[iu][iv + 1];
      const dAC = Math.hypot(c[0] - a[0], c[1] - a[1], c[2] - a[2]);
      const dBD = Math.hypot(d[0] - b[0], d[1] - b[1], d[2] - b[2]);
      if (dAC <= dBD) tris.push([a, b, c], [a, c, d]);
      else tris.push([a, b, d], [b, c, d]);
    }
  }
  return { tris, grid: fullGrid };
}

function emitRolledEdgeFlange(part, edgeVerts, dx, dy, dz, { symmetric = true, aoOuter = 0.72, aoInner = 0.24, flip = false } = {}) {
  const tris = [];
  const sgn = flip ? -1 : 1;
  for (let i = 0; i < edgeVerts.length - 1; i++) {
    const a = edgeVerts[i], b = edgeVerts[i + 1];
    const ex = b[0] - a[0], ey = b[1] - a[1], ez = b[2] - a[2];
    let nx = (ey * dz - ez * dy) * sgn;
    let ny = (ez * dx - ex * dz) * sgn;
    let nz = (ex * dy - ey * dx) * sgn;
    const nl = Math.hypot(nx, ny, nz) || 1;
    nx /= nl; ny /= nl; nz /= nl;
    const a0 = [a[0], a[1], a[2], nx, ny, nz, 0, 0, aoOuter];
    const b0 = [b[0], b[1], b[2], nx, ny, nz, 1, 0, aoOuter];
    const b1 = [b[0] + dx, b[1] + dy, b[2] + dz, nx, ny, nz, 1, 1, aoInner];
    const a1 = [a[0] + dx, a[1] + dy, a[2] + dz, nx, ny, nz, 0, 1, aoInner];
    tris.push([a0, b0, b1], [a0, b1, a1]);
  }
  if (symmetric) addSymmetricTris(part, tris);
  else addSingleTris(part, tris);
}

function buildSweptTubeTris(pts, radius, { radialSegs = 8, closed = false, aoMult = 1.0, capEnds = false } = {}) {
  const N = pts.length;
  if (N < 2) return [];
  const radAt = typeof radius === 'function' ? radius : () => radius;
  const tangents = [];
  for (let i = 0; i < N; i++) {
    const pPrev = closed ? pts[(i - 1 + N) % N] : pts[Math.max(0, i - 1)];
    const pNext = closed ? pts[(i + 1) % N] : pts[Math.min(N - 1, i + 1)];
    let tx = pNext[0] - pPrev[0], ty = pNext[1] - pPrev[1], tz = pNext[2] - pPrev[2];
    const tl = Math.hypot(tx, ty, tz) || 1;
    tangents.push([tx / tl, ty / tl, tz / tl]);
  }
  const t0 = tangents[0];
  const ref = Math.abs(t0[1]) < 0.85 ? [0, 1, 0] : [1, 0, 0];
  let nrm = [t0[1] * ref[2] - t0[2] * ref[1], t0[2] * ref[0] - t0[0] * ref[2], t0[0] * ref[1] - t0[1] * ref[0]];
  const nl0 = Math.hypot(...nrm) || 1;
  nrm = [nrm[0] / nl0, nrm[1] / nl0, nrm[2] / nl0];

  const rings = [];
  for (let i = 0; i < N; i++) {
    const t = tangents[i];
    const dot = nrm[0] * t[0] + nrm[1] * t[1] + nrm[2] * t[2];
    nrm = [nrm[0] - dot * t[0], nrm[1] - dot * t[1], nrm[2] - dot * t[2]];
    const nl = Math.hypot(...nrm) || 1;
    nrm = [nrm[0] / nl, nrm[1] / nl, nrm[2] / nl];
    const bin = [t[1] * nrm[2] - t[2] * nrm[1], t[2] * nrm[0] - t[0] * nrm[2], t[0] * nrm[1] - t[1] * nrm[0]];
    const r = radAt(i / Math.max(1, N - 1), i);
    const p = pts[i];
    const ring = [];
    for (let k = 0; k < radialSegs; k++) {
      const ang = (k / radialSegs) * Math.PI * 2;
      const ca = Math.cos(ang), sa = Math.sin(ang);
      const nx = ca * nrm[0] + sa * bin[0], ny = ca * nrm[1] + sa * bin[1], nz = ca * nrm[2] + sa * bin[2];
      ring.push([p[0] + nx * r, p[1] + ny * r, p[2] + nz * r, nx, ny, nz, i / N, k / radialSegs, aoMult]);
    }
    rings.push(ring);
  }
  const tris = [];
  const segCount = closed ? N : N - 1;
  for (let i = 0; i < segCount; i++) {
    const j = (i + 1) % N;
    for (let k = 0; k < radialSegs; k++) {
      const kn = (k + 1) % radialSegs;
      tris.push([rings[i][k], rings[j][k], rings[j][kn]], [rings[i][k], rings[j][kn], rings[i][kn]]);
    }
  }
  if (capEnds && !closed) {
    const tS = tangents[0], tE = tangents[N - 1];
    const cS = [...pts[0], -tS[0], -tS[1], -tS[2], 0, 0.5, aoMult];
    const cE = [...pts[N - 1], tE[0], tE[1], tE[2], 1, 0.5, aoMult];
    for (let k = 0; k < radialSegs; k++) {
      const kn = (k + 1) % radialSegs;
      tris.push([cS, rings[0][kn], rings[0][k]], [cE, rings[N - 1][k], rings[N - 1][kn]]);
    }
  }
  return tris;
}

function addLatheXSingle(part, cx, cy, cz, profile, { segs = 32, uRepeat = 1, vValues = null, aoMult = 1.0, smoothProfile = false } = {}) {
  const M = profile.length;
  const segNorms = [];
  for (let k = 0; k < M - 1; k++) {
    const dx = profile[k + 1][0] - profile[k][0];
    const dr = profile[k + 1][1] - profile[k][1];
    const l = Math.hypot(dx, dr) || 1;
    segNorms.push([-dr / l, dx / l]);
  }
  const vertNorms = [];
  for (let k = 0; k < M; k++) {
    if (!smoothProfile) {
      vertNorms.push(segNorms[Math.min(k, M - 2)]);
    } else {
      const nA = segNorms[Math.max(0, k - 1)];
      const nB = segNorms[Math.min(M - 2, k)];
      const nx = nA[0] + nB[0], nr = nA[1] + nB[1];
      const l = Math.hypot(nx, nr) || 1;
      vertNorms.push([nx / l, nr / l]);
    }
  }

  for (let k = 0; k < M - 1; k++) {
    const [x0, r0, ao0 = aoMult] = profile[k];
    const [x1, r1, ao1 = aoMult] = profile[k + 1];
    const [nx0, nr0] = smoothProfile ? vertNorms[k] : segNorms[k];
    const [nx1, nr1] = smoothProfile ? vertNorms[k + 1] : segNorms[k];
    const v0 = vValues ? vValues[k] : k / (M - 1);
    const v1 = vValues ? vValues[k + 1] : (k + 1) / (M - 1);

    for (let i = 0; i < segs; i++) {
      const f0 = i / segs, f1 = (i + 1) / segs;
      const a0 = f0 * Math.PI * 2, a1 = f1 * Math.PI * 2;
      const s0 = Math.sin(a0), c0 = Math.cos(a0);
      const s1 = Math.sin(a1), c1 = Math.cos(a1);
      const u0 = f0 * uRepeat, u1 = f1 * uRepeat;
      part.addQuadVerts(
        [cx + x0, cy + s0 * r0, cz + c0 * r0, nx0, nr0 * s0, nr0 * c0, u0, v0, ao0],
        [cx + x1, cy + s0 * r1, cz + c0 * r1, nx1, nr1 * s0, nr1 * c0, u0, v1, ao1],
        [cx + x1, cy + s1 * r1, cz + c1 * r1, nx1, nr1 * s1, nr1 * c1, u1, v1, ao1],
        [cx + x0, cy + s1 * r0, cz + c1 * r0, nx0, nr0 * s1, nr0 * c1, u1, v0, ao0],
      );
    }
  }
}

function buildLatheZTris(cx, cy, cz, profile, { segs = 20, aoMult = 1.0 } = {}) {
  const tris = [];
  for (let k = 0; k < profile.length - 1; k++) {
    const [z0, r0, ao0 = aoMult] = profile[k];
    const [z1, r1, ao1 = aoMult] = profile[k + 1];
    const dz = z1 - z0, dr = r1 - r0;
    let nzM = -dr, nrM = dz;
    const nl = Math.hypot(nzM, nrM) || 1;
    nzM /= nl; nrM /= nl;
    for (let i = 0; i < segs; i++) {
      const a0 = (i / segs) * Math.PI * 2, a1 = ((i + 1) / segs) * Math.PI * 2;
      const c0 = Math.cos(a0), s0 = Math.sin(a0);
      const c1 = Math.cos(a1), s1 = Math.sin(a1);
      const p00 = [cx + c0 * r0, cy + s0 * r0, cz + z0, nrM * c0, nrM * s0, nzM, i / segs, k / profile.length, ao0];
      const p10 = [cx + c0 * r1, cy + s0 * r1, cz + z1, nrM * c0, nrM * s0, nzM, i / segs, (k + 1) / profile.length, ao1];
      const p11 = [cx + c1 * r1, cy + s1 * r1, cz + z1, nrM * c1, nrM * s1, nzM, (i + 1) / segs, (k + 1) / profile.length, ao1];
      const p01 = [cx + c1 * r0, cy + s1 * r0, cz + z0, nrM * c1, nrM * s1, nzM, (i + 1) / segs, k / profile.length, ao0];
      tris.push([p00, p10, p11], [p00, p11, p01]);
    }
  }
  return tris;
}

// ============================================================================
// 4. Articulated Scene Graph Part Containers (`Chassis`, `Wheel_FL/FR/RL/RR`)
// ============================================================================
function createPartGroup(origin = [0, 0, 0]) {
  return {
    origin,
    meshes: {
      body: new PartMesh('body', origin),
      lowerCladding: new PartMesh('lowerCladding', origin),
      glass: new PartMesh('glass', origin),
      trimBlack: new PartMesh('trimBlack', origin),
      undercarriage: new PartMesh('undercarriage', origin),
      wheelTire: new PartMesh('wheelTire', origin),
      wheelRim: new PartMesh('wheelRim', origin),
      headlamp: new PartMesh('headlamp', origin),
      taillamp: new PartMesh('taillamp', origin),
      amber: new PartMesh('amber', origin),
      silver: new PartMesh('silver', origin),
      gold: new PartMesh('gold', origin),
      mirrorGlass: new PartMesh('mirrorGlass', origin),
      clearLens: new PartMesh('clearLens', origin),
      plateBacking: new PartMesh('plateBacking', origin),
      plateFace: new PartMesh('plateFace', origin),
      badgeDecal: new PartMesh('badgeDecal', origin),
    },
  };
}

const chassisGrp = createPartGroup([0, 0, 0]);
const parts = chassisGrp.meshes;

const wheelGroups = {
  Wheel_FL: createPartGroup([WHEEL_X, WHEEL_Y, WHEEL_Z_F]),
  Wheel_FR: createPartGroup([-WHEEL_X, WHEEL_Y, WHEEL_Z_F]),
  Wheel_RL: createPartGroup([WHEEL_X, WHEEL_Y, WHEEL_Z_R]),
  Wheel_RR: createPartGroup([-WHEEL_X, WHEEL_Y, WHEEL_Z_R]),
};

// Shared wrap-around convex A-pillar / cantrail cross-section
function evalArchCrossSection(Pin, Pout, u, wrapWeight = 1.0) {
  const uX = lerp(u, 1.0 - Math.pow(1.0 - u, 1.35), wrapWeight);
  const uZ = lerp(u, Math.pow(u, 1.35), wrapWeight);
  const x = lerp(Pin[0], Pout[0], uX);
  const z = lerp(Pin[2], Pout[2], uZ);
  const crownAmp = lerp(0.0006, 0.0026, wrapWeight);
  const y = lerp(Pin[1], Pout[1], u) + crownAmp * Math.sin(u * Math.PI);
  return [x, y, z];
}

// ============================================================================
// 5. Structured Coachwork Panel 1: Sculpted V12 Raised-Plateau Hood,
//    Hood Crest Medallion, Recessed Wiper Cowl Trough & Twin RHD Wipers
// ============================================================================
function evalHoodY(x, z) {
  const ax = Math.abs(x);
  const xMax = xHoodSideAt(z);
  const yBase = yBeltAt(z) + 0.010 * (1.0 - Math.pow(clamp(ax / xMax, 0, 1), 2.0));
  // Subtle, dignified GZG50 central hood plateau (+16 mm mid-hood tapering smoothly down to +6 mm at front grille lip!)
  const platHalfW = lerp(0.472, 0.438, clamp((z - 1.06) / (2.52 - 1.06), 0, 1));
  const platMaskX = 1.0 - smoothstep(platHalfW - 0.052, platHalfW + 0.022, ax);
  const noseDrop = 1.0 - 0.62 * smoothstep(2.26, 2.526, z);
  const platAmpZ = lerp(0.008, 0.017, smoothstep(1.06, 2.24, z)) * smoothstep(1.03, 1.18, z) * noseDrop;
  return yBase + platAmpZ * platMaskX;
}

{
  const hoodU = [0.0, 0.14, 0.28, 0.42, 0.50, 0.54, 0.58, 0.63, 0.74, 0.87, 1.0];
  const hoodV = [0.0, 0.09, 0.20, 0.34, 0.50, 0.66, 0.80, 0.91, 1.0];

  const { tris: hoodTris, grid: hoodGrid } = buildStructuredPatch(
    (u, v) => {
      const zEst = lerp(1.05, 2.52, v);
      const xSide = xHoodSideAt(zEst) - 0.0020;
      const x = u * xSide;
      const zRear = zHoodRearAt(x);
      const zFront = zNoseHeaderAt(x);
      const z = lerp(zRear, zFront, v);
      const xActual = u * (xHoodSideAt(z) - 0.0020);
      return [xActual, evalHoodY(xActual, z), z];
    },
    hoodU,
    hoodV,
    {
      centerSymX: true,
      outwardHintFn: () => [0.1, 1.0, 0.1],
      aoFn: () => 1.0,
    },
  );
  addSymmetricTris(parts.body, hoodTris);

  const NU = hoodU.length - 1, NV = hoodV.length - 1;
  emitRolledEdgeFlange(parts.body, Array.from({ length: NU + 1 }, (_, iu) => hoodGrid[iu][0]), 0, -0.009, -0.002);
  emitRolledEdgeFlange(parts.body, Array.from({ length: NV + 1 }, (_, iv) => hoodGrid[NU][iv]), -0.002, -0.009, 0, { flip: true });
  emitRolledEdgeFlange(parts.body, Array.from({ length: NU + 1 }, (_, iu) => hoodGrid[iu][NV]), 0, -0.011, -0.003, { flip: true });

  // Authentic GZG50 Flush Flat-Mounted Hood-Nose Crest Medallion (`z = 2.492`, flat on hood front slope, NOT a stand-up star!)
  {
    const hz = 2.492;
    const hy = evalHoodY(0, hz);
    addSingleTris(parts.silver, buildSuperellipsoidTris({
      cx: 0, cy: hy + 0.0018, cz: hz, rx: 0.015, ry: 0.0022, rz: 0.017, ex: 0.55, ey: 0.55, ez: 0.55, latSegs: 5, lonSegs: 12,
    }));
    parts.badgeDecal.addFlatQuad(
      [-0.011, hy + 0.0042, hz + 0.012],
      [0.011, hy + 0.0042, hz + 0.012],
      [0.011, hy + 0.0046, hz - 0.012],
      [-0.011, hy + 0.0046, hz - 0.012],
      [0.04, 0.46], [0.46, 0.46], [0.46, 0.04], [0.04, 0.04], 0.98,
    );
  }

  // Recessed Matte-Black Wiper Cowl Trough + Twin RHD Wipers
  {
    const { tris: cowlTris } = buildStructuredPatch(
      (u, v) => {
        const x = lerp(-0.790, 0.790, u);
        const zBack = zWsBaseAt(x) - 0.018;
        const zFront = zHoodRearAt(clamp(x, -0.778, 0.778)) + 0.010;
        const z = lerp(zBack, zFront, v);
        const y = yWsBaseEdgeAt(x) - 0.009;
        return [x, y, z];
      },
      16, 3,
      { outwardHintFn: () => [0, 1, 0], aoFn: () => 0.28 },
    );
    addSingleTris(parts.trimBlack, cowlTris);

    for (const [bx, mx, tx] of [
      [-0.52, -0.16, 0.20],
      [0.10, 0.40, 0.68],
    ]) {
      const p0 = [bx, yWsBaseEdgeAt(bx) - 0.002, zWsBaseAt(bx) + 0.018];
      const p1 = [mx, yWsBaseEdgeAt(mx) + 0.015, zWsBaseAt(mx) + 0.004];
      const p2 = [tx, yWsBaseEdgeAt(tx) + 0.027, zWsBaseAt(tx) - 0.010];
      addSingleTris(
        parts.trimBlack,
        buildSweptTubeTris([p0, p1, p2], (s) => lerp(0.0072, 0.0040, s), { radialSegs: 6, capEnds: true, aoMult: 0.56 }),
      );
    }
  }
}

// ============================================================================
// 6. Structured Coachwork Panel 2: Front Fender Crown, Polar-Flared Front & Rear
//    Fenders, 3D Chrome Wheel-Arch Lips, 3D Chrome Rocker Trim & JDM Fender Mirrors
// ============================================================================
const PILLAR_I_FOOT = [0.7840, yWsBaseEdgeAt(0.7840), zWsBaseAt(0.7840)];
const PILLAR_O_FOOT = [xSillAt(Z_DOOR_FRONT), yBeltAt(Z_DOOR_FRONT), Z_DOOR_FRONT];

let Z_NOSE_CORNER = 2.482;
for (let it = 0; it < 10; it++) Z_NOSE_CORNER = zNoseHeaderAt(xSillAt(Z_NOSE_CORNER));

let Z_TAIL_CORNER = -2.464;
for (let it = 0; it < 10; it++) Z_TAIL_CORNER = zTailHeaderAt(xSillAt(Z_TAIL_CORNER));

// Unified 3D Sculpted Bright Chrome Horizontal Rocker Moulding (`y in [0.288, 0.304]`, `+5.6 mm` proud)
function emitChromeRockerMoulding(z0, z1, { taperZ0 = 0.004, taperZ1 = 0.004, midSegs = 4 } = {}) {
  const span = Math.abs(z1 - z0);
  const f0 = clamp(taperZ0 / Math.max(0.02, span), 0.01, 0.28);
  const f1 = 1.0 - clamp(taperZ1 / Math.max(0.02, span), 0.01, 0.28);
  const uKnots = [0.0, f0];
  for (let k = 1; k < midSegs; k++) uKnots.push(lerp(f0, f1, k / midSegs));
  uKnots.push(f1, 1.0);

  const prof = [
    [0.2875, -0.0005, -0.80, 0.84],
    [0.2905, +0.0048, -0.55, 0.96],
    [0.2925, +0.0056, +0.02, 1.00],
    [0.3005, +0.0056, +0.04, 1.00],
    [0.3025, +0.0048, +0.58, 1.00],
    [0.3050, -0.0005, +0.80, 0.94],
  ];
  const vKnots = Array.from({ length: prof.length }, (_, i) => i / (prof.length - 1));
  const dirZ = Math.sign(z1 - z0) || 1;

  const { tris } = buildStructuredPatch(
    (u, _v, _iu, iv) => {
      const z = lerp(z0, z1, u);
      const [y, dh, nyT] = prof[iv];
      const d0 = Math.abs(z - z0);
      const d1 = Math.abs(z1 - z);
      const t0 = taperZ0 > 1e-4 ? smoothstep(0.0, taperZ0, d0) : 1.0;
      const t1 = taperZ1 > 1e-4 ? smoothstep(0.0, taperZ1, d1) : 1.0;
      const endTaper = Math.min(t0, t1);
      const x = evalSideX(z, y) + (dh > 0 ? dh * endTaper : dh);
      const [nxB, nyB, nzB] = evalSideNormal(z, y);
      let nzCap = 0.0;
      if (d0 < taperZ0 && dh > 0) nzCap = -dirZ * (1.0 - t0) * 0.65;
      else if (d1 < taperZ1 && dh > 0) nzCap = dirZ * (1.0 - t1) * 0.65;
      const ny = lerp(nyB, nyT, endTaper);
      const nx = nxB * Math.sqrt(Math.max(0.15, 1.0 - ny * ny - nzCap * nzCap));
      const nz = nzB + nzCap;
      const nl = Math.hypot(nx, ny, nz) || 1;
      return [x, y, z, nx / nl, ny / nl, nz / nl];
    },
    uKnots,
    vKnots,
    { aoFn: (_u, _v, _p, _iu, iv) => prof[iv][3] },
  );
  addSymmetricTris(parts.silver, tris);
}

{
  // 6A. Front Fender Top Crown Strip welding 1:1 to A-Pillar Foot (`s = 0`) and Hood Side Seam
  const Z_HOOD_CORNER = zHoodRearAt(0.778);
  const crownU = [0.0, 0.34, 0.68, 1.0];
  const crownV = [0.0, 0.04, 0.09, 0.22, 0.38, 0.56, 0.74, 0.88, 1.0];
  const { tris: fCrownTris, grid: fCrownGrid } = buildStructuredPatch(
    (u, v) => {
      const archCrown = 0.0020 * Math.sin(u * Math.PI);
      let x, y, z;
      if (v < 0.09) {
        const f = v / 0.09;
        const [x0, y0, z0] = evalArchCrossSection(PILLAR_I_FOOT, PILLAR_O_FOOT, u, 1.0);
        const xIn1 = xHoodSideAt(Z_HOOD_CORNER) + 0.0004;
        const x1 = lerp(xIn1, xSillAt(Z_HOOD_CORNER), u);
        const z1 = Z_HOOD_CORNER;
        const y1 = lerp(evalHoodY(xIn1, Z_HOOD_CORNER), yFenderSeamAt(Z_HOOD_CORNER), Math.pow(u, 1.38)) + archCrown;
        z = lerp(z0, z1, f);
        const fX = 0.40 * f + 0.60 * smoothstep(0.0, 1.0, f);
        x = u > 0.999 ? xSillAt(z) : lerp(x0, x1, fX);
        const ySill = yFenderSeamAt(z);
        const yBlend = lerp(y0, y1, f);
        y = u > 0.999 ? ySill : lerp(yBlend, ySill, u * u * (1.0 - Math.abs(2 * f - 1)));
      } else {
        const f = (v - 0.09) / 0.91;
        z = lerp(Z_HOOD_CORNER, Z_NOSE_CORNER, f);
        const xIn = xHoodSideAt(z) + 0.0004;
        x = lerp(xIn, xSillAt(z), u);
        z = lerp(Z_HOOD_CORNER, zNoseHeaderAt(x), f);
        x = lerp(xHoodSideAt(z) + 0.0004, xSillAt(z), u);
        y = lerp(evalHoodY(xHoodSideAt(z), z), yFenderSeamAt(z), Math.pow(u, 1.38)) + archCrown;
      }
      if (u > 0.999 && v >= 0.09) {
        const [nxS, nyS, nzS] = evalSideNormal(z, y);
        return [x, y, z, nxS, nyS, nzS];
      }
      return [x, y, z];
    },
    crownU,
    crownV,
    { outwardHintFn: () => [0.38, 1.0, 0.0], aoFn: () => 1.0 },
  );
  addSymmetricTris(parts.body, fCrownTris);
  emitRolledEdgeFlange(parts.body, Array.from({ length: crownV.length }, (_, iv) => fCrownGrid[0][iv]), -0.002, -0.010, 0);
  emitRolledEdgeFlange(parts.body, Array.from({ length: crownU.length }, (_, iu) => fCrownGrid[iu][crownV.length - 1]), 0, -0.010, -0.002);

  // 6B. Polar-Flared Front & Rear Wheel-Arch Fenders:
  //     - Full-arch 180-deg 3D bright chrome wheel-arch lip mouldings (`parts.silver`)
  //     - Razor-horizontal two-tone Kamui Black / Satin-Silver split lines (zero polar sawtooth!)
  //     - Continuous 3D chrome rocker mouldings bridging wheel arches and VIP doors
  function emitHorizontalCladdingSkirt({
    part = parts.lowerCladding, z0AtY, z1AtY, yKnots, flangeZ0 = false, flangeZ1 = false, flangeTop = false, underReturn = true, aoVal = 1.0,
  }) {
    const uKnots = [0.0, 0.25, 0.50, 0.75, 1.0];
    const { tris, grid } = buildStructuredPatch(
      (u, y) => {
        const z = lerp(z0AtY(y), z1AtY(y), u);
        const x = evalSideX(z, y);
        const [nx, ny, nz] = evalSideNormal(z, y);
        return [x, y, z, nx, ny, nz];
      },
      uKnots,
      yKnots,
      { aoFn: () => aoVal },
    );
    addSymmetricTris(part, tris);
    const NU = uKnots.length - 1, NV = yKnots.length - 1;
    if (flangeZ0) emitRolledEdgeFlange(part, Array.from({ length: NV + 1 }, (_, iv) => grid[0][iv]), -0.013, 0, 0, { aoOuter: 0.70, aoInner: 0.22 });
    if (flangeZ1) emitRolledEdgeFlange(part, Array.from({ length: NV + 1 }, (_, iv) => grid[NU][iv]), -0.013, 0, 0, { aoOuter: 0.70, aoInner: 0.22 });
    if (flangeTop) emitRolledEdgeFlange(part, Array.from({ length: NU + 1 }, (_, iu) => grid[iu][NV]), -0.010, -0.001, 0, { aoOuter: 0.74, aoInner: 0.24 });
    if (underReturn) emitRolledEdgeFlange(parts.undercarriage, Array.from({ length: NU + 1 }, (_, iu) => grid[iu][0]), -0.028, -0.004, 0, { aoOuter: 0.32, aoInner: 0.18 });
  }

  function buildCenturyFlaredFender({
    wz, zFrontAtY, zRearAtY, ySplitFront, ySplitRear, yLipFront, yLipRear, isRearQuarter = false,
  }) {
    // 1) Full-Arch 3D Bright Chrome Wheel-Arch Lip Moulding (`r in [ARCH_R, ARCH_R + 0.021]`, proud +5.5 mm)
    const N_LIP = 28;
    const thLip0 = Math.asin(clamp((yLipFront - WHEEL_Y) / ARCH_R, -0.55, 0.2));
    const thLip1 = Math.PI - Math.asin(clamp((yLipRear - WHEEL_Y) / ARCH_R, -0.55, 0.2));
    const lipU = Array.from({ length: N_LIP + 1 }, (_, i) => i / N_LIP);
    const lipR = [0.0, 0.006, 0.015, 0.021];
    const lipProf = [
      [+0.0048, -0.45, 0.90],
      [+0.0056, +0.05, 1.00],
      [+0.0046, +0.42, 1.00],
      [-0.0004, +0.70, 0.94],
    ];
    const { tris: chromeLipTris, grid: lipGrid } = buildStructuredPatch(
      (u, _dr, _iu, iv) => {
        const th = lerp(thLip0, thLip1, u);
        const r = ARCH_R + lipR[iv];
        const z = wz + Math.cos(th) * r;
        const y = WHEEL_Y + Math.sin(th) * r;
        const [dh, rTilt] = lipProf[iv];
        const x = evalSideX(z, y) + dh;
        const [nxB, nyB, nzB] = evalSideNormal(z, y);
        const nx = nxB + Math.max(0, dh) * 12.0;
        const ny = nyB + Math.sin(th) * 0.34 * rTilt;
        const nz = nzB + Math.cos(th) * 0.34 * rTilt;
        const nl = Math.hypot(nx, ny, nz) || 1;
        return [x, y, z, nx / nl, ny / nl, nz / nl];
      },
      lipU,
      lipR,
      { aoFn: (_u, _dr, _p, _iu, iv) => lipProf[iv][2] },
    );
    addSymmetricTris(parts.silver, chromeLipTris);
    emitRolledEdgeFlange(parts.trimBlack, Array.from({ length: N_LIP + 1 }, (_, iu) => lipGrid[iu][0]), -0.038, 0, 0, { aoOuter: 0.52, aoInner: 0.18 });

    // 2) Upper Kamui Black Coachwork (`parts.body`), starting cleanly on razor-horizontal `ySplitFront` & `ySplitRear`!
    const R_BODY_IN = ARCH_R + 0.013;
    const NU = 24;
    const edgeF = [0.0, 0.20, 0.42, 0.64, 0.78, 0.90, 1.0];
    const outerBoundary = [];
    const zTopFront = zFrontAtY(0.96);
    const zTopRear = zRearAtY(0.97);
    for (let iu = 0; iu <= NU; iu++) {
      let zB, yB;
      if (iu <= 6) {
        const f = edgeF[iu];
        const yEst = lerp(ySplitFront, yFenderSeamAt(zTopFront), f);
        zB = zFrontAtY(yEst);
        yB = lerp(ySplitFront, yFenderSeamAt(zB), f);
      } else if (iu <= 18) {
        const f = (iu - 6) / 12;
        zB = lerp(zTopFront, zTopRear, f);
        yB = yFenderSeamAt(zB);
      } else {
        const f = 1.0 - edgeF[24 - iu];
        const yEst = lerp(yFenderSeamAt(zTopRear), ySplitRear, f);
        zB = zRearAtY(yEst);
        yB = lerp(yFenderSeamAt(zB), ySplitRear, f);
      }
      outerBoundary.push([zB, yB]);
    }

    const thStart = Math.asin(clamp((ySplitFront - WHEEL_Y) / R_BODY_IN, -0.55, 0.55));
    const thEnd = Math.PI - Math.asin(clamp((ySplitRear - WHEEL_Y) / R_BODY_IN, -0.55, 0.55));
    const innerArch = [];
    for (let iu = 0; iu <= NU; iu++) {
      const th = lerp(thStart, thEnd, iu / NU);
      innerArch.push([wz + Math.cos(th) * R_BODY_IN, WHEEL_Y + Math.sin(th) * R_BODY_IN]);
    }

    const vKnots = [0.0, 0.14, 0.30, 0.46, 0.56, 0.64, 0.74, 0.86, 1.0];
    const uKnots = Array.from({ length: NU + 1 }, (_, i) => i / NU);

    const { tris: bodyTris, grid } = buildStructuredPatch(
      (_u, v, iu) => {
        const [zA, yA] = innerArch[iu];
        const [zB, yB] = outerBoundary[iu];
        const z = lerp(zA, zB, v);
        const y = lerp(yA, yB, v);
        const x = evalSideX(z, y);
        const [nx, ny, nz] = evalSideNormal(z, y);
        return [x, y, z, nx, ny, nz];
      },
      uKnots,
      vKnots,
      { aoFn: () => 1.0 },
    );
    addSymmetricTris(parts.body, bodyTris);

    emitRolledEdgeFlange(parts.body, Array.from({ length: 7 }, (_, k) => grid[k][vKnots.length - 1]), -0.013, 0, 0, { aoOuter: 0.76, aoInner: 0.22 });
    emitRolledEdgeFlange(parts.body, Array.from({ length: 7 }, (_, k) => grid[18 + k][vKnots.length - 1]), -0.013, 0, isRearQuarter ? 0 : 0.0008, { aoOuter: 0.76, aoInner: 0.22 });
    emitRolledEdgeFlange(parts.body, Array.from({ length: vKnots.length }, (_, iv) => grid[0][iv]), -0.010, -0.001, 0, { aoOuter: 0.74, aoInner: 0.24 });
    emitRolledEdgeFlange(parts.body, Array.from({ length: vKnots.length }, (_, iv) => grid[NU][iv]), -0.010, -0.001, 0, { aoOuter: 0.74, aoInner: 0.24, flip: true });
  }

  const R_SKIRT_IN = ARCH_R + 0.013;
  const zArchPlus = (wz, y) => wz + Math.sqrt(Math.max(1e-4, R_SKIRT_IN * R_SKIRT_IN - Math.pow(y - WHEEL_Y, 2)));
  const zArchMinus = (wz, y) => wz - Math.sqrt(Math.max(1e-4, R_SKIRT_IN * R_SKIRT_IN - Math.pow(y - WHEEL_Y, 2)));

  // Front Fender (`Z_SEAM_FRONT_ARCH = +2.075` back to `Z_DOOR_FRONT = +1.035`)
  buildCenturyFlaredFender({
    wz: WHEEL_Z_F,
    zFrontAtY: () => Z_SEAM_FRONT_ARCH,
    zRearAtY: () => Z_DOOR_FRONT + 0.0012,
    ySplitFront: 0.442,
    ySplitRear: 0.296,
    yLipFront: 0.202,
    yLipRear: 0.196,
    isRearQuarter: false,
  });
  // Front Fender ahead-of-arch continuation of Sleek 96 mm Bright Chrome Bumper Blade (`y in [0.346, 0.442]`) + Tucked Dark Chin (`y in [0.202, 0.346]`)
  emitHorizontalCladdingSkirt({
    part: parts.lowerCladding,
    z0AtY: (y) => zArchPlus(WHEEL_Z_F, y),
    z1AtY: () => Z_SEAM_FRONT_ARCH,
    yKnots: [0.346, 0.394, 0.436, 0.442],
    flangeZ1: true,
    flangeTop: true,
    underReturn: false,
  });
  emitHorizontalCladdingSkirt({
    part: parts.trimBlack,
    z0AtY: (y) => zArchPlus(WHEEL_Z_F, y),
    z1AtY: () => Z_SEAM_FRONT_ARCH,
    yKnots: [0.202, 0.274, 0.346],
    flangeZ1: true,
    underReturn: true,
    aoVal: 0.72,
  });
  // Front Fender behind-arch Polished Stainless Rocker Sill (`y in [0.196, Y_CLAD_SPLIT]`)
  emitHorizontalCladdingSkirt({
    z0AtY: () => Z_DOOR_FRONT + 0.0012,
    z1AtY: (y) => zArchMinus(WHEEL_Z_F, y),
    yKnots: [0.196, 0.232, 0.264, Y_CLAD_SPLIT],
    flangeZ0: true,
  });

  // Rear Quarter Fender (curved rear VIP door seam `zRearDoorSeamAt(y)` back to `Z_SEAM_REAR_ARCH = -1.775`)
  buildCenturyFlaredFender({
    wz: WHEEL_Z_R,
    zFrontAtY: (y) => zRearDoorSeamAt(y) - 0.0012,
    zRearAtY: () => Z_SEAM_REAR_ARCH,
    ySplitFront: 0.296,
    ySplitRear: 0.466,
    yLipFront: 0.196,
    yLipRear: 0.212,
    isRearQuarter: true,
  });
  // Rear Quarter ahead-of-arch Polished Stainless Rocker Sill (`y in [0.196, Y_CLAD_SPLIT]`)
  emitHorizontalCladdingSkirt({
    z0AtY: (y) => zArchPlus(WHEEL_Z_R, y),
    z1AtY: (y) => zRearDoorSeamAt(y) - 0.0012,
    yKnots: [0.196, 0.232, 0.264, Y_CLAD_SPLIT],
    flangeZ1: true,
  });
  // Rear Quarter behind-arch continuation of Sleek 112 mm Bright Chrome Bumper Blade (`y in [0.354, 0.466]`) + Tucked Dark Apron (`y in [0.212, 0.354]`)
  emitHorizontalCladdingSkirt({
    part: parts.lowerCladding,
    z0AtY: () => Z_SEAM_REAR_ARCH,
    z1AtY: (y) => zArchMinus(WHEEL_Z_R, y),
    yKnots: [0.354, 0.410, 0.460, 0.466],
    flangeZ0: true,
    flangeTop: true,
    underReturn: false,
  });
  emitHorizontalCladdingSkirt({
    part: parts.trimBlack,
    z0AtY: () => Z_SEAM_REAR_ARCH,
    z1AtY: (y) => zArchMinus(WHEEL_Z_R, y),
    yKnots: [0.212, 0.282, 0.354],
    flangeZ0: true,
    underReturn: true,
    aoVal: 0.72,
  });

  // Front-fender & rear-quarter chrome rocker moulding segments meeting wheel-arch chrome lips!
  emitChromeRockerMoulding(Z_DOOR_FRONT + 0.0015, WHEEL_Z_F - ARCH_R - 0.006, { taperZ0: 0.003, taperZ1: 0.012, midSegs: 3 });
  emitChromeRockerMoulding(WHEEL_Z_R + ARCH_R + 0.006, Z_DOOR_REAR_BOT - 0.0015, { taperZ0: 0.010, taperZ1: 0.003, midSegs: 2 });

  // `V12` Fender Script Decal behind front wheel arch (`z in [+1.115, +1.205], y in [0.334, 0.362]`), conformal to fender flare!
  for (const sSign of [1, -1]) {
    const { tris: v12Tris } = buildStructuredPatch(
      (u, v) => {
        const z = sSign > 0 ? lerp(1.115, 1.205, u) : lerp(1.205, 1.115, u);
        const y = lerp(0.334, 0.362, v);
        const [nx, ny, nz] = evalSideNormal(z, y);
        const x = evalSideX(z, y);
        return [sSign * (x + nx * 0.0024), y + ny * 0.0024, z + nz * 0.0024, sSign * nx, ny, nz];
      },
      3, 1,
      {
        uvFn: (u, v) => [lerp(0.96, 0.54, u), lerp(0.94, 0.56, v)],
        aoFn: () => 1.0,
      },
    );
    addSingleTris(parts.badgeDecal, v12Tris);
  }

  // 6C. Signature JDM Fender-Mounted Chrome Wing Mirrors (`フェンダーミラー`, `z = +1.675, x = +-0.768`)
  {
    const mz = 1.675;
    const mxBase = 0.768;
    const myBase = lerp(evalHoodY(0.755, mz), yFenderSeamAt(mz), 0.35);

    // Chrome base plinth + dark rubber gasket
    addSymmetricTris(parts.trimBlack, buildSuperellipsoidTris({
      cx: mxBase, cy: myBase + 0.003, cz: mz, rx: 0.016, ry: 0.005, rz: 0.028, ex: 0.6, ey: 0.5, ez: 0.6, latSegs: 5, lonSegs: 10, aoMult: 0.55,
    }));
    addSymmetricTris(parts.silver, buildSuperellipsoidTris({
      cx: mxBase + 0.002, cy: myBase + 0.009, cz: mz - 0.002, rx: 0.013, ry: 0.007, rz: 0.022, ex: 0.6, ey: 0.6, ez: 0.6, latSegs: 5, lonSegs: 10,
    }));

    // Graceful swept spring-loaded chrome stalk
    addSymmetricTris(parts.silver, buildSweptTubeTris([
      [mxBase + 0.003, myBase + 0.012, mz - 0.002],
      [mxBase + 0.022, myBase + 0.046, mz - 0.010],
      [mxBase + 0.046, myBase + 0.076, mz - 0.018],
    ], (s) => lerp(0.0095, 0.0075, s), { radialSegs: 7, capEnds: true }));

    // Sculpted formal trapezoidal/rounded-rectangular chrome mirror shell + dark visor rim + mirrorGlass
    const hcx = mxBase + 0.068, hcy = myBase + 0.088, hcz = mz - 0.024, hRot = -0.16;
    addSymmetricTris(parts.silver, buildSuperellipsoidTris({
      cx: hcx, cy: hcy, cz: hcz, rx: 0.064, ry: 0.043, rz: 0.036,
      ex: 0.52, ey: 0.52, ez: 0.58, rotY: hRot, clipMinZ: -0.015, latSegs: 8, lonSegs: 14,
    }));
    const mrPts = [];
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      const lx = Math.sign(Math.cos(a)) * Math.pow(Math.abs(Math.cos(a)), 0.65) * 0.054;
      const ly = Math.sign(Math.sin(a)) * Math.pow(Math.abs(Math.sin(a)), 0.65) * 0.035;
      const lz = -0.0165;
      mrPts.push([
        hcx + lx * Math.cos(hRot) + lz * Math.sin(hRot),
        hcy + ly,
        hcz - lx * Math.sin(hRot) + lz * Math.cos(hRot),
        Math.sin(hRot), 0, -Math.cos(hRot), 0.5, 0.5, 0.94,
      ]);
    }
    const mrC = [hcx - 0.0165 * Math.sin(hRot), hcy, hcz - 0.0165 * Math.cos(hRot), Math.sin(hRot), 0, -Math.cos(hRot), 0.5, 0.5, 0.98];
    const mGlass = [];
    for (let i = 0; i < 12; i++) mGlass.push([mrC, mrPts[i], mrPts[(i + 1) % 12]]);
    addSymmetricTris(parts.mirrorGlass, mGlass);
  }
}

// ============================================================================
// 7. Structured Coachwork Panel 3: Four Independent VIP Doors (`ao = 1.0`),
//    Satin-Silver Lower Door Cladding, 3D Chrome Rocker Trim & 4 Chrome Handles
// ============================================================================
{
  function buildStructuredVIPDoor({ zRearAtY, zFrontAtY, handleZ0, handleZ1 }) {
    const uKnots = [0.0, 0.18, 0.36, 0.54, 0.72, 0.88, 1.0];
    // Upper Kamui Black Door Skin (`y in [Y_ROCKER_CHROME_TOP, yBeltAt(z)]`, `tY = 0.78` dead on `yWaistAt(z)`!)
    const tUpper = [0.0, 0.24, 0.50, 0.72, 0.78, 0.83, 0.92, 1.0];
    const evalUpperY = (z, tY) => (
      tY <= 0.78
        ? lerp(Y_ROCKER_CHROME_TOP, yWaistAt(z), tY / 0.78)
        : lerp(yWaistAt(z), yBeltAt(z), (tY - 0.78) / 0.22)
    );

    const { tris: upTris, grid: upGrid } = buildStructuredPatch(
      (u, tY) => {
        const yApprox = lerp(Y_ROCKER_CHROME_TOP, 0.970, tY);
        const z0 = zRearAtY(yApprox), z1 = zFrontAtY(yApprox);
        const z = lerp(z0, z1, u);
        const y = evalUpperY(z, tY);
        const zExact = lerp(zRearAtY(y), zFrontAtY(y), u);
        const x = evalSideX(zExact, y);
        const [nx, ny, nz] = evalSideNormal(zExact, y);
        return [x, y, zExact, nx, ny, nz];
      },
      uKnots,
      tUpper,
      { aoFn: () => 1.0 },
    );
    addSymmetricTris(parts.body, upTris);

    const NU = uKnots.length - 1, NVU = tUpper.length - 1;
    emitRolledEdgeFlange(parts.body, Array.from({ length: NVU + 1 }, (_, iv) => upGrid[0][iv]), -0.012, 0, 0.0008, { aoOuter: 0.72, aoInner: 0.22 });
    emitRolledEdgeFlange(parts.body, Array.from({ length: NVU + 1 }, (_, iv) => upGrid[NU][iv]), -0.012, 0, -0.0008, { aoOuter: 0.72, aoInner: 0.22 });

    // Lower Satin-Silver Door Cladding (`y in [0.196, Y_CLAD_SPLIT]`)
    const tLower = [0.0, 0.35, 0.70, 1.0];
    const { tris: lowTris, grid: lowGrid } = buildStructuredPatch(
      (u, tL) => {
        const y = lerp(0.196, Y_CLAD_SPLIT, tL);
        const z = lerp(zRearAtY(y), zFrontAtY(y), u);
        const x = evalSideX(z, y);
        const [nx, ny, nz] = evalSideNormal(z, y);
        return [x, y, z, nx, ny, nz];
      },
      uKnots,
      tLower,
      { aoFn: () => 1.0 },
    );
    addSymmetricTris(parts.lowerCladding, lowTris);

    const NVL = tLower.length - 1;
    emitRolledEdgeFlange(parts.lowerCladding, Array.from({ length: NVL + 1 }, (_, iv) => lowGrid[0][iv]), -0.012, 0, 0.0008, { aoOuter: 0.70, aoInner: 0.22 });
    emitRolledEdgeFlange(parts.lowerCladding, Array.from({ length: NVL + 1 }, (_, iv) => lowGrid[NU][iv]), -0.012, 0, -0.0008, { aoOuter: 0.70, aoInner: 0.22 });
    emitRolledEdgeFlange(parts.undercarriage, Array.from({ length: NU + 1 }, (_, iu) => lowGrid[iu][0]), -0.026, -0.004, 0, { aoOuter: 0.32, aoInner: 0.18 });

    // 3D Bright Chrome Rocker Moulding segment belonging to this door (`y in [0.288, 0.304]`)
    emitChromeRockerMoulding(zRearAtY(0.296) + 0.001, zFrontAtY(0.296) - 0.001, { taperZ0: 0.0038, taperZ1: 0.0038, midSegs: 5 });

    // Sculpted 3D Chrome-Bezel VIP Door Handle (`y in [0.832, 0.870]`)
    {
      const y0 = 0.832, y1 = 0.870;
      const { tris: hEscutcheon } = buildStructuredPatch(
        (u, v) => {
          const z = lerp(handleZ0, handleZ1, u);
          const y = lerp(y0, y1, v);
          const [nx, ny, nz] = evalSideNormal(z, y);
          const x = evalSideX(z, y);
          const rim = Math.min(u, 1 - u, v, 1 - v) < 0.18 ? 0.0024 : 0.0008;
          return [x + nx * rim, y + ny * rim, z + nz * rim];
        },
        [0, 0.14, 0.5, 0.86, 1], [0, 0.22, 0.5, 0.78, 1],
        { outwardHintFn: () => [0.95, 0.3, 0], aoFn: (u, v) => (Math.min(u, 1 - u, v, 1 - v) < 0.18 ? 0.96 : 0.40) },
      );
      addSymmetricTris(parts.silver, hEscutcheon);

      // Arched 3D Chrome Pull Grip
      const gripPts = [];
      for (let k = 0; k <= 6; k++) {
        const f = k / 6;
        const z = lerp(handleZ0 + 0.016, handleZ1 - 0.022, f);
        const y = (y0 + y1) * 0.5 + 0.001;
        const [nx, ny, nz] = evalSideNormal(z, y);
        const x = evalSideX(z, y);
        const arch = 0.002 + 0.0095 * Math.sin(f * Math.PI);
        gripPts.push([x + nx * arch, y + ny * arch, z + nz * arch]);
      }
      addSymmetricTris(parts.silver, buildSweptTubeTris(gripPts, 0.0052, { radialSegs: 6, capEnds: true }));
    }
  }

  // Front VIP Doors (`z in [-0.0526, +1.0326]`)
  buildStructuredVIPDoor({
    zRearAtY: () => Z_DOOR_MID + 0.0024,
    zFrontAtY: () => Z_DOOR_FRONT - 0.0024,
    handleZ0: 0.015,
    handleZ1: 0.168,
  });

  // Rear Chauffeured VIP Doors (`z in [zRearDoorSeamAt(y) + 0.0024, -0.0574]`)
  buildStructuredVIPDoor({
    zRearAtY: (y) => zRearDoorSeamAt(y) + 0.0024,
    zFrontAtY: () => Z_DOOR_MID - 0.0024,
    handleZ0: -1.045,
    handleZ1: -0.892,
  });
}

// ============================================================================
// 8. Structured Coachwork Panel 4: Formal Imperial Greenhouse, One-Piece C^1
//    A-Pillar/Cantrail Arch, 48 mm Crowned Roof, Wide Chrome B-Pillar, Formal
//    C-Pillar Sail w/ Gold Phoenix Crest, 3D Chrome Window Frames & Trunk Lid
// ============================================================================
{
  const Z_ROOF_FRONT_SIDE = 0.370;
  const Z_ROOF_REAR = -1.015;
  const RAIL_W = 0.042;

  function yRoofRailAt(z) {
    const frontDrop = 0.012 * Math.pow(clamp((z - 0.18) / 0.22, 0, 1), 1.8);
    const rearDrop = 0.014 * Math.pow(clamp((-0.78 - z) / 0.26, 0, 1), 1.8);
    return 1.427 - frontDrop - rearDrop;
  }
  function xRoofRailAt(z) {
    const frontTaper = 0.012 * Math.pow(clamp((z - 0.10) / 0.30, 0, 1), 1.6);
    const rearTaper = 0.014 * Math.pow(clamp((-0.72 - z) / 0.32, 0, 1), 1.6);
    return 0.736 - frontTaper - rearTaper;
  }
  function xRoofSeamAt(z) {
    return xRoofRailAt(z) - RAIL_W;
  }
  // Authentic 48 mm Transverse Roof Crown (`1.427 m` at side drip rail -> `1.475 m` at centerline!)
  function evalRoofSurfaceY(ax, z) {
    const xR = xRoofRailAt(z);
    const xF = clamp(ax / xR, 0, 1);
    return yRoofRailAt(z) + 0.048 * (1.0 - Math.pow(xF, 2.0));
  }

  const tumbleT = (t) => 0.86 * t + 0.14 * t * t;
  function xCabinSideAt(z, tUp) {
    return lerp(xSillAt(z), xRoofRailAt(z), tumbleT(tUp));
  }

  // Continuous C^1 One-Piece A-Pillar + Quadratic-Bezier Header Corner + Long VIP Roof Cantrail
  const O_FOOT = PILLAR_O_FOOT;
  const O_CTRL = [xRoofRailAt(Z_ROOF_FRONT_SIDE), yRoofRailAt(Z_ROOF_FRONT_SIDE), 0.455];
  const O_RAIL = [xRoofRailAt(Z_ROOF_FRONT_SIDE), yRoofRailAt(Z_ROOF_FRONT_SIDE), Z_ROOF_FRONT_SIDE];
  const pillarCurveX = (t) => t - 0.05 * t * (1.0 - t) * (1.0 - t);
  const pillarCurveY = (t) => (1.020 * t * t) / (t + 0.020);
  const evalAPillarOuterRay = (tP) => [
    lerp(O_FOOT[0], O_CTRL[0], pillarCurveX(tP)),
    lerp(O_FOOT[1], O_CTRL[1], pillarCurveY(tP)),
    lerp(O_FOOT[2], O_CTRL[2], tP),
  ];
  const O_ENTRY = evalAPillarOuterRay(0.86);

  const I_FOOT = PILLAR_I_FOOT;
  const I_SEAM_Y = evalRoofSurfaceY(xRoofSeamAt(0.395), 0.395);
  const I_CTRL = [xRoofSeamAt(0.395), I_SEAM_Y, 0.480];
  const I_RAIL = [xRoofSeamAt(0.395), I_SEAM_Y, 0.395];
  const evalAPillarInnerRay = (tP) => [
    lerp(I_FOOT[0], I_CTRL[0], pillarCurveX(tP)),
    lerp(I_FOOT[1], I_CTRL[1], pillarCurveY(tP)),
    lerp(I_FOOT[2], I_CTRL[2], tP),
  ];
  const I_ENTRY = evalAPillarInnerRay(0.86);

  const qBez3 = (A, C, R, w) => {
    const mw = 1.0 - w;
    return [
      mw * mw * A[0] + 2 * mw * w * C[0] + w * w * R[0],
      mw * mw * A[1] + 2 * mw * w * C[1] + w * w * R[1],
      mw * mw * A[2] + 2 * mw * w * C[2] + w * w * R[2],
    ];
  };

  function evalArchOuter(s) {
    if (s <= 0.44) return evalAPillarOuterRay((s / 0.44) * 0.86);
    if (s <= 0.60) return qBez3(O_ENTRY, O_CTRL, O_RAIL, (s - 0.44) / 0.16);
    const z = lerp(Z_ROOF_FRONT_SIDE, Z_ROOF_REAR, (s - 0.60) / 0.40);
    return [xRoofRailAt(z), yRoofRailAt(z), z];
  }
  function evalArchInner(s) {
    if (s <= 0.44) return evalAPillarInnerRay((s / 0.44) * 0.86);
    if (s <= 0.60) return qBez3(I_ENTRY, I_CTRL, I_RAIL, (s - 0.44) / 0.16);
    const z = lerp(0.395, Z_ROOF_REAR, (s - 0.60) / 0.40);
    const x = xRoofSeamAt(z);
    return [x, evalRoofSurfaceY(x, z), z];
  }

  const S_HDR = 0.52;
  const archSKnots = [0.0, 0.03, 0.08, 0.18, 0.31, 0.44, 0.48, S_HDR, 0.56, 0.60, 0.68, 0.76, 0.84, 0.92, 1.00];
  const roofSKnots = [1.00, 0.92, 0.84, 0.76, 0.68, 0.60, 0.56, S_HDR];
  const wsSKnots = [0.0, 0.03, 0.08, 0.18, 0.31, 0.44, 0.48, S_HDR];

  function evalRoofPoint(u, sRoof) {
    const [xSeam, ySeam, zSeam] = evalArchInner(sRoof);
    const bowZ = 0.044 * Math.pow(clamp((0.64 - sRoof) / (0.64 - S_HDR), 0, 1), 1.45);
    const rearBowZ = -0.034 * Math.pow(clamp((sRoof - 0.90) / 0.10, 0, 1), 1.5);
    const z = zSeam + (bowZ + rearBowZ) * (1.0 - u * u);
    const x = u * xSeam;
    const zCenter = zSeam + bowZ + rearBowZ;
    const frontDrop = -0.010 * Math.pow(clamp((zCenter - 0.395) / 0.10, 0, 1), 2.0);
    const yCenter = evalRoofSurfaceY(0, clamp(zCenter, Z_ROOF_REAR, 0.395)) + frontDrop;
    const y = ySeam + (yCenter - ySeam) * (1.0 - Math.pow(u, 2.0));
    return [x, y, z];
  }

  function addInnerLining(tris, dx, dy, dz, ao = 0.24) {
    const inner = tris.map(([v0, v1, v2]) => [
      [v0[0] + dx, v0[1] + dy, v0[2] + dz, -v0[3], -v0[4], -v0[5], 0, 0, ao],
      [v2[0] + dx, v2[1] + dy, v2[2] + dz, -v2[3], -v2[4], -v2[5], 0, 0, ao],
      [v1[0] + dx, v1[1] + dy, v1[2] + dz, -v1[3], -v1[4], -v1[5], 0, 0, ao],
    ]);
    addSymmetricTris(parts.trimBlack, inner);
  }

  // 8A. Stately 48 mm Crowned VIP Roof Panel (`peak y = 1.475 m`)
  const NU_R = 10;
  const { tris: roofTris, grid: roofGrid } = buildStructuredPatch(
    (u, sRoof) => evalRoofPoint(u, sRoof),
    NU_R,
    roofSKnots,
    { centerSymX: true, outwardHintFn: () => [0.12, 1.0, 0], aoFn: () => 1.0 },
  );
  addSymmetricTris(parts.body, roofTris);
  addInnerLining(roofTris, 0, -0.010, 0, 0.22);
  emitRolledEdgeFlange(parts.trimBlack, Array.from({ length: NU_R + 1 }, (_, iu) => roofGrid[iu][0]), 0, -0.010, 0.004, { aoOuter: 0.38, aoInner: 0.22 });
  emitRolledEdgeFlange(parts.trimBlack, Array.from({ length: NU_R + 1 }, (_, iu) => roofGrid[iu][roofSKnots.length - 1]), 0, -0.009, -0.005, { aoOuter: 0.38, aoInner: 0.22, flip: true });

  // 8B. One-Piece Swept Kamui Black A-Pillar + C^1 Bezier Header + Roof Cantrail Arch
  {
    const archUKnots = [0.0, 0.34, 0.68, 1.0];
    const { tris: pillarArchTris, grid: archGrid } = buildStructuredPatch(
      (u, s) => {
        const Pin = evalArchInner(s);
        const Pout = evalArchOuter(s);
        const wrapW = 1.0 - smoothstep(0.40, 0.60, s);
        return evalArchCrossSection(Pin, Pout, u, wrapW);
      },
      archUKnots,
      archSKnots,
      {
        outwardHintFn: (u, s) => (s < 0.50 ? [lerp(0.35, 0.88, u), 0.58, lerp(0.72, 0.12, u)] : [0.45, 0.88, 0.04]),
        aoFn: () => 1.0,
      },
    );
    addSymmetricTris(parts.body, pillarArchTris);
    addInnerLining(pillarArchTris, -0.012, -0.008, -0.006, 0.24);

    // 3D Chrome Rain-Drip & Upper Window Frame Moulding running along A-pillar & Roof Cantrail!
    const dripPts = archSKnots.map((s) => {
      const p = evalArchOuter(s);
      return [p[0] + 0.0018, p[1] - 0.0015, p[2]];
    });
    addSymmetricTris(parts.silver, buildSweptTubeTris(dripPts, 0.0052, { radialSegs: 6, aoMult: 0.98 }));

    const iHdr = archSKnots.indexOf(S_HDR);
    emitRolledEdgeFlange(parts.trimBlack, Array.from({ length: iHdr + 1 }, (_, iv) => archGrid[0][iv]), -0.010, -0.006, -0.008, { aoOuter: 0.36, aoInner: 0.22 });
  }

  // 8C. Wide Formal Imperial C-Pillar Sail Panel + Gold Phoenix C-Pillar Crest + Rear Quarter Crown
  function zCPillarFrontAt(tUp) {
    return lerp(Z_DOOR_REAR_TOP + 0.002, -0.845, Math.pow(tUp, 0.94));
  }
  function zCPillarRearAt(tUp) {
    return lerp(-1.620, Z_ROOF_REAR, Math.pow(tUp, 0.92));
  }
  function xRearGlassEdgeAt(tUp) {
    const zR = zCPillarRearAt(tUp);
    return lerp(0.756, xRoofSeamAt(Z_ROOF_REAR), Math.pow(tUp, 0.95));
  }

  {
    const cUKnots = [0.0, 0.32, 0.66, 1.0];
    const cTKnots = [0.0, 0.12, 0.26, 0.42, 0.58, 0.74, 0.88, 1.0];
    const { tris: cPillarTris, grid: cGrid } = buildStructuredPatch(
      (u, tUp) => {
        const zF = zCPillarFrontAt(tUp);
        const zR = zCPillarRearAt(tUp);
        const z = lerp(zF, zR, u);
        const y = lerp(yBeltAt(z), yRoofRailAt(clamp(z, Z_ROOF_REAR, 0.37)), tUp);
        const xOuter = xCabinSideAt(z, tUp);
        const crown = 0.0028 * Math.sin(u * Math.PI);
        return [xOuter + crown, y + crown * 0.32, z];
      },
      cUKnots,
      cTKnots,
      { outwardHintFn: () => [0.95, 0.45, -0.10], aoFn: () => 1.0 },
    );
    addSymmetricTris(parts.body, cPillarTris);
    addInnerLining(cPillarTris, -0.018, -0.008, -0.016, 0.24);
    emitRolledEdgeFlange(parts.trimBlack, Array.from({ length: cTKnots.length }, (_, iv) => cGrid[0][iv]), -0.018, 0, -0.003, { aoOuter: 0.38, aoInner: 0.22 });

    // C-pillar rear return jamb bridging seamlessly into the formal rear backlight channel!
    const { tris: cRearJamb } = buildStructuredPatch(
      (u, tUp) => {
        const zOut = zCPillarRearAt(tUp);
        const yOut = lerp(yBeltAt(zOut), yRoofRailAt(Z_ROOF_REAR), tUp);
        const xOut = xCabinSideAt(zOut, tUp);
        const xIn = xRearGlassEdgeAt(tUp);
        const zIn = lerp(zRearGlassBaseAt(xIn), roofGrid[NU_R][0][2], tUp);
        const yIn = lerp(yBeltAt(zIn) + 0.004, roofGrid[NU_R][0][1], tUp);
        return [lerp(xIn, xOut, u), lerp(yIn, yOut, u) + 0.0022 * Math.sin(u * Math.PI), lerp(zIn, zOut, u)];
      },
      [0.0, 0.5, 1.0],
      cTKnots,
      { outwardHintFn: () => [0.45, 0.65, -0.60], aoFn: () => 1.0 },
    );
    addSymmetricTris(parts.body, cRearJamb);
    addInnerLining(cRearJamb, -0.012, -0.008, 0.006, 0.24);

    // Signature GZG50 Circular Gold Phoenix C-Pillar Medallion (`z = -1.195, y = 1.158`)
    {
      const tC = 0.41;
      const zC = lerp(zCPillarFrontAt(tC), zCPillarRearAt(tC), 0.52);
      const yC = lerp(yBeltAt(zC), yRoofRailAt(Z_ROOF_REAR), tC);
      const xC = xCabinSideAt(zC, tC) + 0.0036;
      addSymmetricTris(parts.silver, buildSuperellipsoidTris({
        cx: xC, cy: yC, cz: zC, rx: 0.0030, ry: 0.025, rz: 0.025, ex: 0.6, ey: 0.72, ez: 0.72, rotZ: -0.26, latSegs: 6, lonSegs: 14,
      }));
      const rB = 0.021;
      const dxTilt = 0.0056;
      parts.badgeDecal.addFlatQuad(
        [xC + 0.0038 + dxTilt, yC - rB, zC + rB],
        [xC + 0.0038 + dxTilt, yC - rB, zC - rB],
        [xC + 0.0038 - dxTilt, yC + rB, zC - rB],
        [xC + 0.0038 - dxTilt, yC + rB, zC + rB],
        [0.04, 0.46], [0.46, 0.46], [0.46, 0.04], [0.04, 0.04], 1.0,
      );
      parts.badgeDecal.addFlatQuad(
        [-(xC + 0.0038 + dxTilt), yC - rB, zC - rB],
        [-(xC + 0.0038 + dxTilt), yC - rB, zC + rB],
        [-(xC + 0.0038 - dxTilt), yC + rB, zC + rB],
        [-(xC + 0.0038 - dxTilt), yC + rB, zC - rB],
        [0.04, 0.46], [0.46, 0.46], [0.46, 0.04], [0.04, 0.04], 1.0,
      );
    }

    // Rear Quarter Top Crown Strip (`x in [xTrunkSideAt(z), xSillAt(z)]`, `z in [Z_TAIL_CORNER, -1.620]`)
    const { tris: rCrownTris, grid: rCrownGrid } = buildStructuredPatch(
      (u, v) => {
        const zEst = lerp(-1.620, Z_TAIL_CORNER, v);
        const xIn = xTrunkSideAt(zEst) + 0.0006;
        const x = lerp(xIn, xSillAt(zEst), u);
        const z = lerp(Math.min(-1.620, zRearGlassBaseAt(xIn)), zTailHeaderAt(x), v);
        const xExact = lerp(xTrunkSideAt(z) + 0.0006, xSillAt(z), u);
        const yIn = yBeltAt(z) + 0.004;
        const yOut = yFenderSeamAt(z);
        const y = lerp(yIn, yOut, Math.pow(u, 1.35)) + 0.0018 * Math.sin(u * Math.PI);
        if (u > 0.999) {
          const [nxS, nyS, nzS] = evalSideNormal(z, y);
          return [xExact, y, z, nxS, nyS, nzS];
        }
        return [xExact, y, z];
      },
      [0.0, 0.35, 0.70, 1.0],
      [0.0, 0.16, 0.35, 0.56, 0.78, 1.0],
      { outwardHintFn: () => [0.35, 1.0, -0.15], aoFn: () => 1.0 },
    );
    addSymmetricTris(parts.body, rCrownTris);
    emitRolledEdgeFlange(parts.body, Array.from({ length: 6 }, (_, iv) => rCrownGrid[0][iv]), -0.002, -0.010, 0, { flip: true });
    emitRolledEdgeFlange(parts.body, Array.from({ length: 4 }, (_, iu) => rCrownGrid[iu][5]), 0, -0.010, 0.002, { flip: true });

    // Left-Side (+X) Recessed Square Fuel Filler Door (`z in [-1.96, -1.80], y in [0.735, 0.825]`)
    {
      const fPts = [
        [-1.960, 0.735], [-1.805, 0.735], [-1.805, 0.780], [-1.805, 0.825],
        [-1.960, 0.825], [-1.960, 0.780], [-1.960, 0.735],
      ].map(([fz, fy]) => {
        const [nx, ny, nz] = evalSideNormal(fz, fy);
        const x = evalSideX(fz, fy);
        return [x + nx * 0.0010, fy + ny * 0.0010, fz + nz * 0.0010];
      });
      addSingleTris(parts.trimBlack, buildSweptTubeTris(fPts, 0.0012, { radialSegs: 4, aoMult: 0.36 }));
    }
  }

  // 8D. Formal Crowned Trunk Decklid (`z in [zTailHeaderAt(x), zRearGlassBaseAt(x)]`)
  {
    const tUKnots = [0.0, 0.16, 0.34, 0.52, 0.70, 0.86, 1.0];
    const tVKnots = [0.0, 0.18, 0.38, 0.60, 0.82, 1.0];
    const { tris: trunkTris, grid: trunkGrid } = buildStructuredPatch(
      (u, v) => {
        const zEst = lerp(-1.655, -2.512, v);
        const xSide = xTrunkSideAt(zEst) - 0.0020;
        const x = u * xSide;
        const zFront = zRearGlassBaseAt(x) - 0.004;
        const zRear = zTailHeaderAt(x);
        const z = lerp(zFront, zRear, v);
        const xActual = u * (xTrunkSideAt(z) - 0.0020);
        const yCenter = yBeltAt(z) + 0.016;
        const yEdge = yBeltAt(z) + 0.003;
        const y = lerp(yCenter, yEdge, Math.pow(u, 1.85));
        return [xActual, y, z];
      },
      tUKnots,
      tVKnots,
      { centerSymX: true, outwardHintFn: () => [0.12, 1.0, -0.20], aoFn: () => 1.0 },
    );
    addSymmetricTris(parts.body, trunkTris);
    addInnerLining(trunkTris, 0, -0.010, 0.004, 0.22);
    const NUT = tUKnots.length - 1, NVT = tVKnots.length - 1;
    emitRolledEdgeFlange(parts.body, Array.from({ length: NUT + 1 }, (_, iu) => trunkGrid[iu][0]), 0, -0.009, 0.002);
    emitRolledEdgeFlange(parts.body, Array.from({ length: NVT + 1 }, (_, iv) => trunkGrid[NUT][iv]), -0.002, -0.009, 0);
    emitRolledEdgeFlange(parts.body, Array.from({ length: NUT + 1 }, (_, iu) => trunkGrid[iu][NVT]), 0, -0.011, 0.003, { flip: true });
  }

  // 8E. Flush Cylindrical/Ruled Glazing (`Windshield`, `4 Side Window Panes`, `Rear Backlight`)
  //     + Wide Mirror-Polished Chrome B-Pillar, Rear-Quarter Chrome Divider & 3D Chrome Window Trim!
  {
    // 1) Front Laminated Windshield + Chrome Perimeter Moulding
    const yRoofHdrC = evalRoofPoint(0, S_HDR)[1];
    const zRoofHdrC = evalRoofPoint(0, S_HDR)[2];
    const { tris: wsTris, grid: wsGrid } = buildStructuredPatch(
      (u, sWs) => {
        const [xIn, yIn, zIn] = evalArchInner(sWs);
        const fUp = clamp((I_FOOT[2] - zIn) / (I_FOOT[2] - evalArchInner(S_HDR)[2]), 0, 1);
        const zCenter = lerp(zWsBaseAt(0), zRoofHdrC, fUp);
        const yCenter = lerp(yWsBaseEdgeAt(0), yRoofHdrC, fUp);
        const x = u * xIn;
        const z = lerp(zCenter, zIn, u * u) - 0.0020;
        const y = lerp(yCenter, yIn, Math.pow(u, 2.0)) - 0.0016;
        return [x, y, z];
      },
      10,
      wsSKnots,
      {
        centerSymX: true,
        outwardHintFn: () => [0.12, 0.80, 0.58],
        uvFn: (u, sWs) => {
          const tN = sWs / S_HDR;
          const dEdge = Math.min((1 - u) * 0.62, tN * 0.44, (1 - tN) * 0.44);
          return [clamp(dEdge / 0.056, 0.005, 0.995), 0.22];
        },
      },
    );
    addSymmetricTris(parts.glass, wsTris);
    const wsTopIdx = wsSKnots.length - 1;
    addSymmetricTris(parts.silver, buildSweptTubeTris(Array.from({ length: 11 }, (_, i) => wsGrid[i][wsTopIdx].slice(0, 3)), 0.0044, { radialSegs: 6 }));
    addSymmetricTris(parts.silver, buildSweptTubeTris(Array.from({ length: 11 }, (_, i) => wsGrid[i][0].slice(0, 3)), 0.0042, { radialSegs: 6 }));
    addSymmetricTris(parts.silver, buildSweptTubeTris(Array.from({ length: wsTopIdx + 1 }, (_, j) => wsGrid[10][j].slice(0, 3)), 0.0044, { radialSegs: 6 }));

    // 2) Formal Raked Rear Backlight (with Ceramic Frit + Horizontal Defroster Wires!) + Chrome Surround
    const rwTKnots = [0.0, 0.14, 0.30, 0.48, 0.66, 0.84, 1.0];
    const { tris: rwTris, grid: rwGrid } = buildStructuredPatch(
      (u, tUp) => {
        const xEdge = xRearGlassEdgeAt(tUp);
        const x = u * xEdge;
        const zBot = zRearGlassBaseAt(x);
        const zTop = lerp(roofGrid[0][0][2], roofGrid[NU_R][0][2], u * u);
        const yBot = yBeltAt(zBot) + 0.010 * (1.0 - u * u);
        const yTop = lerp(roofGrid[0][0][1], roofGrid[NU_R][0][1], Math.pow(u, 2.0));
        const camber = 0.010 * Math.sin(tUp * Math.PI);
        return [x, lerp(yBot, yTop, tUp) - 0.0018, lerp(zBot, zTop, tUp) - camber + 0.0020];
      },
      10,
      rwTKnots,
      {
        centerSymX: true,
        outwardHintFn: () => [0.12, 0.76, -0.64],
        uvFn: (u, tUp) => {
          const dEdge = Math.min((1 - u) * 0.65, tUp * 0.48, (1 - tUp) * 0.48);
          return [clamp(dEdge / 0.058, 0.005, 0.995), 0.54 + 0.44 * tUp];
        },
      },
    );
    addSymmetricTris(parts.glass, rwTris);
    const rwTopIdx = rwTKnots.length - 1;
    addSymmetricTris(parts.silver, buildSweptTubeTris(Array.from({ length: 11 }, (_, i) => rwGrid[i][rwTopIdx].slice(0, 3)), 0.0046, { radialSegs: 6 }));
    addSymmetricTris(parts.silver, buildSweptTubeTris(Array.from({ length: 11 }, (_, i) => rwGrid[i][0].slice(0, 3)), 0.0046, { radialSegs: 6 }));
    addSymmetricTris(parts.silver, buildSweptTubeTris(Array.from({ length: rwTopIdx + 1 }, (_, j) => rwGrid[10][j].slice(0, 3)), 0.0048, { radialSegs: 6 }));

    // 3) Side Windows (Front Door + Rear VIP Door + Rear Opera Quarter Pane), Wide Chrome B-Pillar & Chrome Beltline
    const Z_BP_FRONT = Z_DOOR_MID + 0.036; // -0.019
    const Z_BP_REAR = Z_DOOR_MID - 0.036;  // -0.091
    const Z_OPERA_BAR = -0.885;

    const swSKnots = [0.0, 0.08, 0.19, 0.31, 0.44, 0.50, 0.55, 0.60];
    const yTopSwRef = evalArchOuter(0.60)[1];

    // Front Door Window Glass (`evalArchOuter(s)` back to `Z_BP_FRONT`)
    const { tris: fSwTris } = buildStructuredPatch(
      (u, sSide) => {
        const Pfront = evalArchOuter(sSide);
        const tH = clamp((Pfront[1] - O_FOOT[1]) / (yTopSwRef - O_FOOT[1]), 0, 1);
        const zF = Pfront[2] - 0.003;
        const zR = Z_BP_FRONT;
        const z = lerp(zF, zR, u);
        const yR = lerp(yBeltAt(zR) + 0.002, yRoofRailAt(zR) - 0.002, tH);
        const y = lerp(Pfront[1] - 0.001, yR, u);
        const x = lerp(Pfront[0] - 0.005, xCabinSideAt(zR, tH) - 0.005, u);
        return [x, y, z];
      },
      8,
      swSKnots,
      {
        outwardHintFn: () => [1.0, 0.35, 0.0],
        uvFn: (u, sSide) => {
          const tN = sSide / 0.60;
          const dEdge = Math.min(u * 0.85, (1 - u) * 0.85, tN * 0.42, (1 - tN) * 0.42);
          return [clamp(dEdge / 0.048, 0.005, 0.995), 0.22];
        },
      },
    );
    addSymmetricTris(parts.glass, fSwTris);

    // Rear VIP Door Window + Rear Opera Quarter Glass (`Z_BP_REAR` back to `zCPillarFrontAt(tH)`)
    const rSwTKnots = [0.0, 0.16, 0.34, 0.52, 0.70, 0.86, 1.0];
    const { tris: rSwTris } = buildStructuredPatch(
      (u, tH) => {
        const zF = Z_BP_REAR;
        const zR = zCPillarFrontAt(tH) + 0.003;
        const z = lerp(zF, zR, u);
        const y = lerp(yBeltAt(z) + 0.002, yRoofRailAt(clamp(z, Z_ROOF_REAR, 0.37)) - 0.002, tH);
        const x = xCabinSideAt(z, tH) - 0.005;
        return [x, y, z];
      },
      10,
      rSwTKnots,
      {
        outwardHintFn: () => [1.0, 0.35, 0.0],
        uvFn: (u, tH) => {
          const dOpera = Math.abs(lerp(Z_BP_REAR, -0.99, u) - Z_OPERA_BAR);
          const dEdge = Math.min(u * 0.95, (1 - u) * 0.95, tH * 0.42, (1 - tH) * 0.42, dOpera);
          return [clamp(dEdge / 0.046, 0.005, 0.995), 0.22];
        },
      },
    );
    addSymmetricTris(parts.glass, rSwTris);

    // Wide Mirror-Polished Chrome B-Pillar Applique (`z in [-0.092, -0.018]`) + Inner Black B-Pillar Post
    {
      const { tris: bpChrome } = buildStructuredPatch(
        (u, tH) => {
          const z = lerp(Z_BP_REAR - 0.001, Z_BP_FRONT + 0.001, u);
          const y = lerp(yBeltAt(z) + 0.001, yRoofRailAt(z) - 0.003, tH);
          const x = xCabinSideAt(z, tH) - 0.0012 + 0.0014 * Math.sin(u * Math.PI);
          return [x, y, z];
        },
        3,
        8,
        { outwardHintFn: () => [1.0, 0.35, 0.0], aoFn: () => 1.0 },
      );
      addSymmetricTris(parts.silver, bpChrome);
      addInnerLining(bpChrome, -0.022, 0, 0, 0.22);
    }

    // Vertical Chrome Rear-Door Opera Quarter-Window Divider (`z = -0.885`)
    {
      const { tris: opChrome } = buildStructuredPatch(
        (u, tH) => {
          const z = lerp(Z_OPERA_BAR - 0.011, Z_OPERA_BAR + 0.011, u);
          const y = lerp(yBeltAt(z) + 0.001, yRoofRailAt(z) - 0.003, tH);
          const x = xCabinSideAt(z, tH) - 0.0018 + 0.0010 * Math.sin(u * Math.PI);
          return [x, y, z];
        },
        2,
        8,
        { outwardHintFn: () => [1.0, 0.35, 0.0], aoFn: () => 1.0 },
      );
      addSymmetricTris(parts.silver, opChrome);
      addInnerLining(opChrome, -0.016, 0, 0, 0.22);
    }

    // Continuous 3D Bright Chrome Window Beltline Sill Moulding + C-Pillar Window Moulding
    {
      const beltPts = [];
      for (let i = 0; i <= 18; i++) {
        const z = lerp(Z_DOOR_REAR_TOP, Z_DOOR_FRONT - 0.006, i / 18);
        beltPts.push([xSillAt(z) + 0.0015, yBeltAt(z) + 0.0035, z]);
      }
      addSymmetricTris(parts.silver, buildSweptTubeTris(beltPts, 0.0056, { radialSegs: 6 }));

      const cWinPts = [];
      for (let i = 0; i <= 10; i++) {
        const tH = i / 10;
        const z = zCPillarFrontAt(tH);
        const y = lerp(yBeltAt(z), yRoofRailAt(clamp(z, Z_ROOF_REAR, 0.37)), tH);
        cWinPts.push([xCabinSideAt(z, tH) + 0.0012, y, z]);
      }
      addSymmetricTris(parts.silver, buildSweptTubeTris(cWinPts, 0.0050, { radialSegs: 6 }));

      // Interior black door/window sill garnish ledge
      const { tris: sillLedge } = buildStructuredPatch(
        (u, v) => {
          const z = lerp(-1.60, Z_DOOR_FRONT - 0.016, v);
          const xOut = xSillAt(z) - 0.005;
          const x = lerp(xOut - 0.072, xOut, u);
          const y = yBeltAt(z) - lerp(0.014, 0.002, u);
          return [x, y, z];
        },
        2, 16,
        { outwardHintFn: () => [0.1, 1.0, 0], aoFn: () => 0.28 },
      );
      addSymmetricTris(parts.trimBlack, sillLedge);
    }
  }
}

// ============================================================================
// 9. Structured Coachwork Panel 5: Two-Tone Front Bumper, Proud Chrome V12
//    Radiator Grille, Multi-Reflector Crystal Headlamps & Lower Bumper Lamps
// ============================================================================
const FRONT_SC = 0.68;
const S_F_TURN_WRAP = 0.720;

function evalFrontPlan(s, y) {
  const sC = FRONT_SC;
  const zCorner = Z_NOSE_CORNER;
  const zSeam = Z_SEAM_FRONT_ARCH;
  const ySide = clamp(y, 0.202, yFenderSeamAt(zCorner));

  let zNose;
  if (y >= 0.556) {
    const tU = clamp((y - 0.556) / (0.855 - 0.556), 0, 1);
    zNose = lerp(2.570, 2.526, Math.pow(tU, 1.08));
  } else if (y >= 0.538) {
    zNose = lerp(2.628, 2.570, smoothstep(0.538, 0.556, y));
  } else if (y >= 0.442) {
    // Kamui Black upper front bumper bar (`y in [0.442, 0.538]`)
    zNose = 2.630;
  } else if (y >= 0.346) {
    // Sleek 96 mm Bright Chrome middle front bumper blade (`y in [0.346, 0.442]`)
    const tM = (0.442 - y) / (0.442 - 0.346);
    zNose = lerp(2.635, 2.612, Math.pow(tM, 1.15));
  } else {
    // Tucked dark under-bumper chin spoiler (`y in [0.202, 0.346]`)
    const tL = clamp((0.346 - y) / (0.346 - 0.202), 0, 1);
    zNose = lerp(2.606, 2.512, Math.pow(tL, 1.35));
  }

  const shelfProud = y <= 0.556 ? 0.012 * smoothstep(0.556, 0.536, y) * smoothstep(0.20, 0.30, y) : 0.0;
  const cornerTuck = -0.004 * Math.pow(clamp((0.346 - y) / 0.144, 0, 1), 1.4);

  if (s >= sC) {
    const u = (s - sC) / (1.0 - sC);
    const z = lerp(zCorner, zSeam, u);
    const x = evalSideX(z, clamp(y, 0.202, yFenderSeamAt(z))) + (shelfProud + cornerTuck) * Math.pow(1.0 - u, 1.9);
    const dzds = (zSeam - zCorner) / (1.0 - sC);
    const dxdz = (evalSideX(z + 0.002, clamp(y, 0.202, yFenderSeamAt(z))) - evalSideX(z - 0.002, clamp(y, 0.202, yFenderSeamAt(z)))) / 0.004;
    const dxds = dxdz * dzds - 1.9 * (shelfProud + cornerTuck) * Math.pow(Math.max(0, 1.0 - u), 0.9) / (1.0 - sC);
    const nl = Math.hypot(dxds, dzds) || 1;
    return [x, z, -dzds / nl, dxds / nl];
  }

  const xCorner = evalSideX(zCorner, ySide) + shelfProud + cornerTuck;
  const dxdzC = (evalSideX(zCorner + 0.002, ySide) - evalSideX(zCorner - 0.002, ySide)) / 0.004;
  const dzFlank = (zSeam - zCorner) / (1.0 - sC);
  const dxFlank = dxdzC * dzFlank - 1.9 * (shelfProud + cornerTuck) / (1.0 - sC);

  const p0x = 0.0, p0z = zNose;
  const p1x = 0.66 * xCorner, p1z = zNose;
  const p3x = xCorner, p3z = zCorner;
  const maxDz2 = Math.max(0.008, 0.72 * Math.abs(zNose - p3z));
  const L2 = Math.min((sC / 3.0) * Math.abs(dzFlank), maxDz2);
  const scale2 = Math.abs(dzFlank) > 1e-5 ? L2 / Math.abs(dzFlank) : (sC / 3.0);
  const p2x = p3x - scale2 * dxFlank;
  const p2z = p3z - scale2 * dzFlank;

  const t = s / sC;
  const mt = 1.0 - t;
  const x = mt * mt * mt * p0x + 3 * mt * mt * t * p1x + 3 * mt * t * t * p2x + t * t * t * p3x;
  const z = mt * mt * mt * p0z + 3 * mt * mt * t * p1z + 3 * mt * t * t * p2z + t * t * t * p3z;
  const dxdt = 3 * (mt * mt * (p1x - p0x) + 2 * mt * t * (p2x - p1x) + t * t * (p3x - p2x));
  const dzdt = 3 * (mt * mt * (p1z - p0z) + 2 * mt * t * (p2z - p1z) + t * t * (p3z - p2z));
  const nl = Math.hypot(dxdt, dzdt) || 1;
  return [x, z, -dzdt / nl, dxdt / nl];
}

{
  function findFrontSForX(targetX, y) {
    if (targetX <= 1e-6) return 0.0;
    let lo = 0, hi = FRONT_SC;
    for (let it = 0; it < 18; it++) {
      const mid = (lo + hi) * 0.5;
      if (evalFrontPlan(mid, y)[0] < targetX) lo = mid; else hi = mid;
    }
    return (lo + hi) * 0.5;
  }

  function evalFrontTopSeam(s) {
    if (s >= FRONT_SC) {
      const u = (s - FRONT_SC) / (1.0 - FRONT_SC);
      const zT = lerp(Z_NOSE_CORNER, Z_SEAM_FRONT_ARCH, u);
      return [xSillAt(zT), yFenderSeamAt(zT), zT];
    }
    const [xP] = evalFrontPlan(s, yFenderSeamAt(Z_NOSE_CORNER));
    const xMaxC = xSillAt(Z_NOSE_CORNER);
    const xC = Math.min(xP, xMaxC);
    const zT = zNoseHeaderAt(xC);
    const xHood = xHoodSideAt(zT);
    if (xC <= xHood) {
      return [xC, evalHoodY(xC, zT) - 0.0012, zT];
    }
    const uCrown = clamp((xC - xHood) / Math.max(1e-4, xSillAt(zT) - xHood), 0, 1);
    const yT = lerp(evalHoodY(xHood, zT), yFenderSeamAt(zT), Math.pow(uCrown, 1.38)) + 0.0020 * Math.sin(uCrown * Math.PI);
    return [xC, yT, zT];
  }

  // World-X aligned front grid columns (`u <= 0.56` -> exact X in `[0..0.816 m]`):
  //   iu=0: 0.000, iu=1: 0.176, iu=2: 0.422 (grille outer!), iu=3: 0.456 (headlamp inner! only 34 mm black pillar!),
  //   iu=4: 0.548 (lower intake/fog outer), iu=5: 0.564 (lower clear turn inner), iu=6: 0.808 (headlamp outer!),
  //   iu=7: 0.816, iu=8: 0.62, iu=9: FRONT_SC (0.68), iu=10: S_F_TURN_WRAP (0.720), iu=11: 0.80, iu=12: 0.88, iu=13: 1.00
  const X_F_MAX = 0.816;
  const fXTargets = [0.000, 0.176, 0.422, 0.456, 0.548, 0.564, 0.808, X_F_MAX];
  const uKnotsF = [
    ...fXTargets.map((xx) => (xx / X_F_MAX) * 0.56),
    0.62, FRONT_SC, S_F_TURN_WRAP, 0.80, 0.88, 1.00,
  ];
  // iv indices:
  //   0..2: [0.202..0.346] dark tucked lower chin spoiler (`trimBlack`)
  //   2..6: [0.346..0.436] sleek 96 mm bright chrome front bumper blade (`lowerCladding`), lower pockets at iv 3..5 (`[0.368..0.422]`)
  //   6..7: [0.436..0.442] crisp bright chrome top bumper bead (`silver`)
  //   7..18: [0.442..0.840] Kamui Black upper bumper bar + thin hood-lip grille header + solid black outer fender cheeks (`body`)!
  //     - Flank amber side-marker at iu 11..12 (`s in [0.80..0.88]`), iv 8..9 (`y in [0.468..0.490]`)
  //     - Full-proportion 228 mm tall tapered 5-bar V12 grille at iu 0..2 (`|x| <= 0.422`), iv 12..16 (`y in [0.586..0.814]`)
  //     - Generous 352 x 194 mm inset rounded-rect crystal headlamp at iu 3..6 (`x in [0.456..0.808]`), iv 13..15 (`y in [0.594..0.788]`)
  const yKnotsF = [
    0.202, 0.272, 0.346,
    0.368, 0.395, 0.422,
    0.436, 0.442,
    0.468, 0.490,
    0.538, 0.556,
    0.586, 0.594, 0.691, 0.788, 0.814,
    0.828, 0.840,
  ];

  function frontSFromU(u, y) {
    const yC = clamp(y, 0.202, 0.814);
    if (u <= 0.560001) return findFrontSForX((u / 0.56) * X_F_MAX, yC);
    if (u < FRONT_SC) {
      const sMax = findFrontSForX(X_F_MAX, yC);
      return lerp(sMax, FRONT_SC, (u - 0.56) / (FRONT_SC - 0.56));
    }
    return u;
  }

  const evalFrontFasciaPt = (u, yRef) => {
    if (yRef <= 0.814) {
      const s = frontSFromU(u, yRef);
      const [x0, z0] = evalFrontPlan(s, yRef);
      if (u >= 0.999) {
        const [nxS, nyS, nzS] = evalSideNormal(z0, yRef);
        return [x0, yRef, z0, nxS, nyS, nzS];
      }
      return [x0, yRef, z0];
    }
    const sTop = frontSFromU(u, 0.814);
    const [xTop, yTop, zTop] = evalFrontTopSeam(sTop);
    const fU = (yRef - 0.814) / (0.840 - 0.814);
    const y = lerp(0.814, yTop, fU);
    const [xPlan, zPlan] = evalFrontPlan(sTop, y);
    const flankMask = 1.0 - smoothstep(FRONT_SC - 0.10, FRONT_SC, sTop);
    const wHdr = smoothstep(0.25, 1.0, fU) * flankMask;
    const x = lerp(xPlan, xTop, wHdr);
    const z = lerp(zPlan, zTop, wHdr);
    if (u >= 0.999) {
      const [nxS, nyS, nzS] = evalSideNormal(z, y);
      return [x, y, z, nxS, nyS, nzS];
    }
    return [x, y, z];
  };

  const isFrontOpeningCell = (iu, iv) => (
    (iu >= 1 && iu < 4 && iv >= 3 && iv < 5) ||
    (iu >= 5 && iu < 10 && iv >= 3 && iv < 5) ||
    (iu >= 0 && iu < 2 && iv >= 12 && iv < 16) ||
    (iu >= 3 && iu < 6 && iv >= 13 && iv < 15)
  );

  // 1) Upper Kamui Black Front Bumper Bar, Outer Fender Cheeks & Thin Grille Lip (`iv >= 7`, `y >= 0.442`)
  const { tris: fUpperTris, grid: fGrid } = buildStructuredPatch(
    evalFrontFasciaPt,
    uKnotsF,
    yKnotsF,
    {
      centerSymX: true,
      outwardHintFn: (u, yRef) => {
        const s = frontSFromU(u, Math.min(0.814, yRef));
        const [, , nxH, nzH] = evalFrontPlan(s, Math.min(0.814, yRef));
        const nyH = yRef >= 0.538 && yRef <= 0.556 ? 0.82 : yRef > 0.80 ? 0.35 : 0.0;
        return [nxH, nyH, nzH];
      },
      skipCellFn: (_u0, _u1, _y0, _y1, iu, iv) => (
        iv < 7 || isFrontOpeningCell(iu, iv) || (iu === 11 && iv === 8)
      ),
      aoFn: () => 1.0,
    },
  );
  addSymmetricTris(parts.body, fUpperTris);

  // Authentic GZG50 Small Rectangular Amber Side-Marker on Black Upper Bumper Flank (`iu === 11, iv === 8`: `s in [0.80, 0.88], y in [0.468, 0.490]`)
  {
    const { tris: fSideAmb } = buildStructuredPatch(
      (u, v) => {
        const y = lerp(0.468, 0.490, v);
        const s = lerp(0.80, 0.88, u);
        const [x, z, nxH, nzH] = evalFrontPlan(s, y);
        return [x + nxH * 0.0010, y, z + nzH * 0.0010];
      },
      2, 1,
      { outwardHintFn: () => [1.0, 0, 0.12] },
    );
    addSymmetricTris(parts.amber, fSideAmb);
  }

  // 2) Bright Chrome Top Bumper Bead (`iv === 6`, `y in [0.436, 0.442]`)
  const { tris: fChromeBead } = buildStructuredPatch(
    evalFrontFasciaPt,
    uKnotsF,
    yKnotsF,
    {
      centerSymX: true,
      outwardHintFn: (u, yRef) => {
        const s = frontSFromU(u, yRef);
        const [, , nxH, nzH] = evalFrontPlan(s, yRef);
        return [nxH, 0.15, nzH];
      },
      skipCellFn: (_u0, _u1, _y0, _y1, _iu, iv) => iv !== 6,
      aoFn: () => 1.0,
    },
  );
  addSymmetricTris(parts.silver, fChromeBead);

  // 3) Sleek 96 mm Bright Chrome Middle Front Bumper Blade (`iv in [2..6)`, `y in [0.346, 0.436]`)
  const { tris: fChromeBand } = buildStructuredPatch(
    evalFrontFasciaPt,
    uKnotsF,
    yKnotsF,
    {
      centerSymX: true,
      outwardHintFn: (u, yRef) => {
        const s = frontSFromU(u, yRef);
        const [, , nxH, nzH] = evalFrontPlan(s, yRef);
        return [nxH, 0.0, nzH];
      },
      skipCellFn: (_u0, _u1, _y0, _y1, iu, iv) => iv < 2 || iv >= 6 || isFrontOpeningCell(iu, iv),
      aoFn: () => 1.0,
    },
  );
  addSymmetricTris(parts.lowerCladding, fChromeBand);

  // 4) Tucked Dark Under-Bumper Chin Spoiler (`iv < 2`, `y in [0.202, 0.346]`)
  const { tris: fDarkChin } = buildStructuredPatch(
    evalFrontFasciaPt,
    uKnotsF,
    yKnotsF,
    {
      centerSymX: true,
      outwardHintFn: (u, yRef) => {
        const s = frontSFromU(u, yRef);
        const [, , nxH, nzH] = evalFrontPlan(s, yRef);
        return [nxH, -0.35, nzH];
      },
      skipCellFn: (_u0, _u1, _y0, _y1, _iu, iv) => iv >= 2,
      aoFn: () => 0.72,
    },
  );
  addSymmetricTris(parts.trimBlack, fDarkChin);

  emitRolledEdgeFlange(parts.body, Array.from({ length: yKnotsF.length - 7 }, (_, k) => fGrid[uKnotsF.length - 1][7 + k]), -0.014, 0, 0);
  emitRolledEdgeFlange(parts.lowerCladding, Array.from({ length: 5 }, (_, k) => fGrid[uKnotsF.length - 1][2 + k]), -0.014, 0, 0);
  emitRolledEdgeFlange(parts.trimBlack, Array.from({ length: 3 }, (_, k) => fGrid[uKnotsF.length - 1][k]), -0.014, 0, 0);
  emitRolledEdgeFlange(parts.undercarriage, Array.from({ length: uKnotsF.length }, (_, iu) => fGrid[iu][0]), 0, 0.004, -0.032, { aoOuter: 0.32, aoInner: 0.18 });

  function emitFrontPocket(iu0, iu1, iv0, iv1, lipPart, cavPart, depth = 0.036, lipDepth = 0.006) {
    const emitSymQ = (part, p0, p1, p2, p3, ao) => {
      part.addFlatQuad(p0, p1, p2, p3, [0, 0], [1, 0], [1, 1], [0, 1], ao);
      part.addFlatQuad([-p1[0], p1[1], p1[2]], [-p0[0], p0[1], p0[2]], [-p3[0], p3[1], p3[2]], [-p2[0], p2[1], p2[2]], [0, 0], [1, 0], [1, 1], [0, 1], ao);
    };
    const stagePt = (iu, iv, d) => {
      const g = fGrid[iu][iv];
      const s = frontSFromU(uKnotsF[iu], Math.min(0.814, g[1]));
      const [, , nxH, nzH] = evalFrontPlan(s, Math.min(0.814, g[1]));
      return [g[0] - nxH * d, g[1], g[2] - nzH * d];
    };
    const edges = [];
    for (let iu = iu0; iu < iu1; iu++) edges.push([[iu, iv0], [iu + 1, iv0]]);
    for (let iv = iv0; iv < iv1; iv++) edges.push([[iu1, iv], [iu1, iv + 1]]);
    for (let iu = iu1; iu > iu0; iu--) edges.push([[iu, iv1], [iu - 1, iv1]]);
    if (iu0 > 0) {
      for (let iv = iv1; iv > iv0; iv--) edges.push([[iu0, iv], [iu0, iv - 1]]);
    }
    for (const [[aU, aV], [bU, bV]] of edges) {
      const a0 = stagePt(aU, aV, 0), b0 = stagePt(bU, bV, 0);
      const a1 = stagePt(aU, aV, lipDepth), b1 = stagePt(bU, bV, lipDepth);
      const a2 = stagePt(aU, aV, depth), b2 = stagePt(aU, aV, depth);
      emitSymQ(lipPart, a0, b0, b1, a1, 0.90);
      emitSymQ(cavPart, a1, b1, b2, a2, 0.30);
    }
    for (let iu = iu0; iu < iu1; iu++) {
      for (let iv = iv0; iv < iv1; iv++) {
        emitSymQ(cavPart, stagePt(iu, iv, depth), stagePt(iu + 1, iv, depth), stagePt(iu + 1, iv + 1, depth), stagePt(iu, iv + 1, depth), 0.22);
      }
    }
  }

  // 9A. Lower Chrome-Bumper Cooling Intake + Inboard Fog Lamp (`iu 1..4, iv 3..5`: `x in [0.176, 0.548], y in [0.368, 0.422]`)
  emitFrontPocket(1, 4, 3, 5, parts.lowerCladding, parts.trimBlack, 0.042, 0.005);
  for (const ry of [0.385, 0.405]) {
    const { tris: lSlat } = buildStructuredPatch(
      (u, v) => {
        const y = ry + lerp(-0.0022, 0.0022, v);
        const s = findFrontSForX(lerp(0.180, 0.465, u), y);
        const [x, z, nxH, nzH] = evalFrontPlan(s, y);
        const d = v === 0.5 ? 0.010 : 0.018;
        return [x - nxH * d, y, z - nzH * d];
      },
      3, [0.0, 0.5, 1.0],
      { outwardHintFn: () => [0.1, 0.1, 0.98], aoFn: (_u, v) => (v === 0.5 ? 0.68 : 0.28) },
    );
    addSymmetricTris(parts.trimBlack, lSlat);
  }
  {
    const { tris: fogRefl } = buildStructuredPatch(
      (u, v) => {
        const y = lerp(0.371, 0.419, v);
        const s = findFrontSForX(lerp(0.468, 0.544, u), y);
        const [x, z, nxH, nzH] = evalFrontPlan(s, y);
        const d = 0.009 + 0.007 * Math.sin(u * Math.PI) * Math.sin(v * Math.PI);
        return [x - nxH * d, y, z - nzH * d];
      },
      3, 2,
      { outwardHintFn: () => [0.22, 0, 0.97], aoFn: () => 0.96 },
    );
    const { tris: fogLens } = buildStructuredPatch(
      (u, v) => {
        const y = lerp(0.370, 0.420, v);
        const s = findFrontSForX(lerp(0.466, 0.546, u), y);
        const [x, z, nxH, nzH] = evalFrontPlan(s, y);
        return [x - nxH * 0.0032, y, z - nzH * 0.0032];
      },
      3, 2,
      { outwardHintFn: () => [0.22, 0, 0.97] },
    );
    addSymmetricTris(parts.headlamp, fogRefl);
    addSymmetricTris(parts.clearLens, fogLens);
  }

  // 9B. Authentic GZG50 Lower Chrome-Bumper Clear/Silver-Fluted Cornering & Turn-Signal Unit (`81511/81521`: `iu 5..10, iv 3..5`)
  emitFrontPocket(5, 10, 3, 5, parts.silver, parts.silver, 0.022, 0.004);
  {
    // Clear/Silver-White Fluted Reflector Housing (`x = 0.566` around corner to `S_F_TURN_WRAP`)
    const { tris: lowTurnSilver } = buildStructuredPatch(
      (u, v) => {
        const y = lerp(0.371, 0.419, v);
        const s0 = findFrontSForX(0.566, y);
        const s = lerp(s0, S_F_TURN_WRAP, u);
        const [x, z, nxH, nzH] = evalFrontPlan(s, y);
        const flute = 0.0008 * Math.cos(u * 14 * Math.PI);
        return [x - nxH * (0.011 + flute), y, z - nzH * (0.011 + flute)];
      },
      8, 2,
      {
        outwardHintFn: (u) => {
          const [, , nxH, nzH] = evalFrontPlan(lerp(0.40, S_F_TURN_WRAP, u), 0.395);
          return [nxH, 0, nzH];
        },
        aoFn: () => 0.98,
      },
    );
    addSymmetricTris(parts.headlamp, lowTurnSilver);

    // Discreet Internal Amber Turn-Signal Bulb Glint behind Clear Lens (`x = 0.65`)
    {
      const sA = findFrontSForX(0.655, 0.395);
      const [xA, zA, nxA, nzA] = evalFrontPlan(sA, 0.395);
      addSymmetricTris(parts.amber, buildSuperellipsoidTris({
        cx: xA - nxA * 0.010, cy: 0.395, cz: zA - nzA * 0.010, rx: 0.020, ry: 0.012, rz: 0.008, latSegs: 4, lonSegs: 8,
      }));
    }

    // Flush Outer Clear Fluted Cover Lens over `81511/81521` Lower Turn/Cornering Unit
    const { tris: lowTurnCover } = buildStructuredPatch(
      (u, v) => {
        const y = lerp(0.369, 0.421, v);
        const s0 = findFrontSForX(0.565, y);
        const s = lerp(s0, S_F_TURN_WRAP + 0.001, u);
        const [x, z, nxH, nzH] = evalFrontPlan(s, y);
        return [x - nxH * 0.0022, y, z - nzH * 0.0022];
      },
      8, 2,
      {
        outwardHintFn: (u) => {
          const [, , nxH, nzH] = evalFrontPlan(lerp(0.40, S_F_TURN_WRAP + 0.001, u), 0.395);
          return [nxH, 0, nzH];
        },
      },
    );
    addSymmetricTris(parts.clearLens, lowTurnCover);
  }

  // 9C. Full-Proportion Authentic GZG50 Tapered Rounded-Trapezoid V12 Radiator Grille (`iu 0..2, iv 12..16`: `y in [0.586, 0.814]`)
  //     5 Bright Horizontal Chrome Bars + Recessed Fine Dark Egg-Crate Micro-Mesh + Central Gold Phoenix Shield!
  emitFrontPocket(0, 2, 12, 16, parts.body, parts.trimBlack, 0.036, 0.004);
  {
    const yG0 = 0.588, yG1 = 0.812;
    const xGrilleOuterAt = (y) => {
      const tY = clamp((y - yG0) / (yG1 - yG0), 0, 1);
      const cornerRound = 0.018 * Math.pow(clamp((0.18 - tY) / 0.18, 0, 1), 2.0)
        + 0.008 * Math.pow(clamp((tY - 0.88) / 0.12, 0, 1), 2.0);
      return lerp(0.390, 0.420, tY) - cornerRound;
    };

    const { tris: gSpandrel } = buildStructuredPatch(
      (u, v) => {
        const y = lerp(0.586, 0.814, v);
        const xIn = xGrilleOuterAt(y) - 0.002;
        const x = lerp(xIn, 0.4225, u);
        const s = findFrontSForX(x, y);
        const [, z] = evalFrontPlan(s, y);
        return [x, y, z - 0.0004];
      },
      2, 8,
      { outwardHintFn: () => [0.15, 0, 0.98], aoFn: () => 1.0 },
    );
    addSymmetricTris(parts.body, gSpandrel);

    const { tris: gSideChrome } = buildStructuredPatch(
      (u, v) => {
        const y = lerp(yG0, yG1, v);
        const xOut = xGrilleOuterAt(y);
        const x = lerp(xOut - 0.015, xOut + 0.001, u);
        const s = findFrontSForX(x, y);
        const [, z] = evalFrontPlan(s, y);
        return [x, y, z + 0.0048 * Math.sin(u * Math.PI)];
      },
      [0.0, 0.35, 0.70, 1.0], 8,
      { outwardHintFn: () => [0.22, 0, 0.97], aoFn: () => 1.0 },
    );
    addSymmetricTris(parts.silver, gSideChrome);

    for (const [yBar0, yBar1] of [[yG0 - 0.001, yG0 + 0.012], [yG1 - 0.014, yG1 + 0.001]]) {
      const { tris: gHFrame } = buildStructuredPatch(
        (u, v) => {
          const y = lerp(yBar0, yBar1, v);
          const x = u * xGrilleOuterAt(clamp(y, yG0, yG1));
          const s = findFrontSForX(x, clamp(y, yG0, yG1));
          const [, z] = evalFrontPlan(s, clamp(y, yG0, yG1));
          return [x, y, z + 0.0050 * Math.sin(v * Math.PI)];
        },
        6, [0.0, 0.35, 0.70, 1.0],
        { centerSymX: true, outwardHintFn: () => [0, 0.1, 0.99], aoFn: () => 1.0 },
      );
      addSymmetricTris(parts.silver, gHFrame);
    }

    // Recessed Fine Dark-Gunmetal Vertical Micro-Mesh (`k = 0..18` mirrored -> 37 ultra-fine vertical mesh ribs behind the 5 horizontal chrome bars!)
    for (let k = 0; k <= 18; k++) {
      const bx = k * 0.0212;
      if (bx > 0.386) continue;
      const s = findFrontSForX(bx, 0.700);
      const [, zMid] = evalFrontPlan(s, 0.700);
      if (k === 0) {
        addBox(parts.trimBlack, 0, 0.700, zMid - 0.010, 0.0014, 0.100, 0.004, 0.56);
      } else {
        for (const sgn of [1, -1]) {
          addBox(parts.trimBlack, sgn * bx, 0.700, zMid - 0.010, 0.0011, 0.100, 0.004, 0.56);
        }
      }
    }

    // 5 Prominent Bright Horizontal Chrome Bars (`y = 0.625, 0.662, 0.700, 0.738, 0.775`)
    for (const hy of [0.625, 0.662, 0.700, 0.738, 0.775]) {
      const xMaxBar = xGrilleOuterAt(hy) - 0.012;
      const { tris: hChromeBar } = buildStructuredPatch(
        (u, v) => {
          const y = hy + lerp(-0.0026, 0.0026, v);
          const x = u * xMaxBar;
          const s = findFrontSForX(x, y);
          const [, z] = evalFrontPlan(s, y);
          return [x, y, z - 0.003 + (v === 0.5 ? 0.0048 : 0.0)];
        },
        6, [0.0, 0.5, 1.0],
        { centerSymX: true, outwardHintFn: () => [0, 0.08, 0.99], aoFn: () => 1.0 },
      );
      addSymmetricTris(parts.silver, hChromeBar);
    }

    // Central Rectangular Chrome-Bezel Gold Phoenix (`鳳凰`) Grille Emblem (`x = 0, y = 0.700`)
    const [, zEmb] = evalFrontPlan(0, 0.700);
    addSingleTris(parts.silver, buildSuperellipsoidTris({
      cx: 0, cy: 0.700, cz: zEmb + 0.004, rx: 0.025, ry: 0.032, rz: 0.0045, ex: 0.35, ey: 0.35, ez: 0.50, latSegs: 6, lonSegs: 14,
    }));
    addSingleTris(parts.trimBlack, buildSuperellipsoidTris({
      cx: 0, cy: 0.700, cz: zEmb + 0.006, rx: 0.021, ry: 0.028, rz: 0.0040, ex: 0.35, ey: 0.35, ez: 0.50, latSegs: 5, lonSegs: 12,
    }));
    parts.badgeDecal.addFlatQuad(
      [-0.019, 0.675, zEmb + 0.0105],
      [0.019, 0.675, zEmb + 0.0105],
      [0.019, 0.725, zEmb + 0.0105],
      [-0.019, 0.725, zEmb + 0.0105],
      [0.04, 0.46], [0.46, 0.46], [0.46, 0.04], [0.04, 0.04], 1.0,
    );
  }

  // 9D. Full-Proportion Inset Rounded-Rectangular Multi-Reflector Crystal Headlamps (`iu 3..6, iv 13..15`: `x in [0.456, 0.808], y in [0.594, 0.788]`)
  //     Taut 34 mm black pillar next to grille + clean black outer fender cheek (ZERO side wraparound marker next to headlamp!)
  emitFrontPocket(3, 6, 13, 15, parts.trimBlack, parts.silver, 0.030, 0.004);
  {
    const hlX0 = 0.459, hlX1 = 0.805, hlY0 = 0.597, hlY1 = 0.785;
    for (const [yb0, yb1] of [[hlY0 - 0.001, hlY0 + 0.008], [hlY1 - 0.008, hlY1 + 0.001]]) {
      const { tris: hBez } = buildStructuredPatch(
        (u, v) => {
          const y = lerp(yb0, yb1, v);
          const x = lerp(hlX0, hlX1, u);
          const s = findFrontSForX(x, y);
          const [, z, nxH, nzH] = evalFrontPlan(s, y);
          const d = 0.0028 - 0.0015 * Math.sin(v * Math.PI);
          return [x - nxH * d, y, z - nzH * d];
        },
        6, 1,
        { outwardHintFn: () => [0.22, 0, 0.97], aoFn: () => 1.0 },
      );
      addSymmetricTris(parts.silver, hBez);
    }
    for (const [xb0, xb1] of [[hlX0 - 0.001, hlX0 + 0.008], [hlX1 - 0.008, hlX1 + 0.001], [0.584, 0.590]]) {
      const { tris: vBez } = buildStructuredPatch(
        (u, v) => {
          const y = lerp(hlY0, hlY1, v);
          const x = lerp(xb0, xb1, u);
          const s = findFrontSForX(x, y);
          const [, z, nxH, nzH] = evalFrontPlan(s, y);
          return [x - nxH * 0.0032, y, z - nzH * 0.0032];
        },
        1, 4,
        { outwardHintFn: () => [0.22, 0, 0.97], aoFn: () => 1.0 },
      );
      addSymmetricTris(parts.silver, vBez);
    }

    const { tris: hlReflector } = buildStructuredPatch(
      (u, v) => {
        const y = lerp(hlY0 + 0.004, hlY1 - 0.004, v);
        const xT = lerp(hlX0 + 0.005, hlX1 - 0.005, u);
        const s = findFrontSForX(xT, y);
        const [x, z, nxH, nzH] = evalFrontPlan(s, y);
        const bowlIn = u < 0.37 ? Math.sin((u / 0.37) * Math.PI) * Math.sin(v * Math.PI) : 0.0;
        const bowlOut = u >= 0.37 ? Math.sin(((u - 0.37) / 0.63) * Math.PI) * Math.sin(v * Math.PI) : 0.0;
        const facet = 0.0009 * Math.cos(u * 14 * Math.PI);
        const d = 0.007 + 0.020 * (0.75 * bowlIn + 1.05 * bowlOut) + facet;
        return [x - nxH * d, y, z - nzH * d];
      },
      [0.0, 0.12, 0.25, 0.365, 0.375, 0.52, 0.68, 0.84, 1.0],
      5,
      { outwardHintFn: () => [0.22, 0, 0.97], aoFn: (_u, v) => lerp(0.90, 1.0, Math.sin(v * Math.PI)) },
    );
    addSymmetricTris(parts.silver, hlReflector);

    for (const [bx, by, rxB, ryB] of [
      [0.524, 0.706, 0.026, 0.030],
      [0.524, 0.634, 0.015, 0.013],
      [0.696, 0.692, 0.044, 0.040],
    ]) {
      const sB = findFrontSForX(bx, by);
      const [xB, zB, nxB, nzB] = evalFrontPlan(sB, by);
      addSymmetricTris(parts.headlamp, buildSuperellipsoidTris({
        cx: xB - nxB * 0.018, cy: by, cz: zB - nzB * 0.018,
        rx: rxB, ry: ryB, rz: 0.010, ex: 0.65, ey: 0.65, ez: 0.65, latSegs: 5, lonSegs: 10,
      }));
    }

    const { tris: hlLens } = buildStructuredPatch(
      (u, v) => {
        const y = lerp(0.595, 0.787, v);
        const s0 = findFrontSForX(0.457, y);
        const s1 = findFrontSForX(0.807, y);
        const s = lerp(s0, s1, u);
        const [x, z, nxH, nzH] = evalFrontPlan(s, y);
        return [x - nxH * 0.0018, y, z - nzH * 0.0018];
      },
      8, 3,
      { outwardHintFn: () => [0.22, 0, 0.97] },
    );
    addSymmetricTris(parts.clearLens, hlLens);
  }
}

// ============================================================================
// 10. Structured Coachwork Panel 6: Authentic GZG50 Sleek Chrome-Band Rear Bumper,
//     118 mm Full-Width Tail Light Bar (78% Wide 2-Section Ruby Red + 22% Outer
//     Amber + Pearl-White Center Garnish w/ Outer Reverse Windows) & V12 Exhaust
// ============================================================================
const REAR_SC = 0.68;
const S_R_WRAP = 0.692;

function evalRearPlan(s, y) {
  const sC = REAR_SC;
  const zCorner = Z_TAIL_CORNER;
  const zSeam = Z_SEAM_REAR_ARCH;
  const ySide = clamp(y, 0.212, yFenderSeamAt(zCorner));

  let zTail;
  if (y >= 0.750) {
    const tD = clamp((y - 0.750) / (0.892 - 0.750), 0, 1);
    zTail = lerp(-2.548, -2.512, Math.pow(tD, 1.05));
  } else if (y >= 0.606) {
    zTail = -2.550;
  } else if (y >= 0.576) {
    zTail = lerp(-2.628, -2.550, smoothstep(0.576, 0.606, y));
  } else if (y >= 0.466) {
    // Kamui Black upper rear bumper bar (`y in [0.466, 0.576]`)
    zTail = -2.630;
  } else if (y >= 0.354) {
    // Sleek 112 mm Bright Chrome middle rear bumper blade (`y in [0.354, 0.466]`)
    const tM = (0.466 - y) / (0.466 - 0.354);
    zTail = lerp(-2.635, -2.610, Math.pow(tM, 1.15));
  } else {
    // Tucked dark under-bumper apron (`y in [0.212, 0.354]`)
    const tL = clamp((0.354 - y) / (0.354 - 0.212), 0, 1);
    zTail = lerp(-2.604, -2.502, Math.pow(tL, 1.35));
  }

  const shelfProud = y <= 0.606 ? 0.012 * smoothstep(0.606, 0.576, y) * smoothstep(0.21, 0.30, y) : 0.0;
  const cornerTuck = -0.004 * Math.pow(clamp((0.354 - y) / 0.142, 0, 1), 1.4);

  if (s >= sC) {
    const u = (s - sC) / (1.0 - sC);
    const z = lerp(zCorner, zSeam, u);
    const x = evalSideX(z, clamp(y, 0.212, yFenderSeamAt(z))) + (shelfProud + cornerTuck) * Math.pow(1.0 - u, 1.85);
    const dzds = (zSeam - zCorner) / (1.0 - sC);
    const dxdz = (evalSideX(z + 0.002, clamp(y, 0.212, yFenderSeamAt(z))) - evalSideX(z - 0.002, clamp(y, 0.212, yFenderSeamAt(z)))) / 0.004;
    const dxds = dxdz * dzds - 1.85 * (shelfProud + cornerTuck) * Math.pow(Math.max(0, 1.0 - u), 0.85) / (1.0 - sC);
    const nl = Math.hypot(dxds, dzds) || 1;
    return [x, z, dzds / nl, -dxds / nl];
  }

  const xCorner = evalSideX(zCorner, ySide) + shelfProud + cornerTuck;
  const dxdzC = (evalSideX(zCorner + 0.002, ySide) - evalSideX(zCorner - 0.002, ySide)) / 0.004;
  const dzFlank = (zSeam - zCorner) / (1.0 - sC);
  const dxFlank = dxdzC * dzFlank - 1.85 * (shelfProud + cornerTuck) / (1.0 - sC);

  const p0x = 0.0, p0z = zTail;
  const p1x = 0.64 * xCorner, p1z = zTail;
  const p3x = xCorner, p3z = zCorner;
  const maxDz2 = Math.max(0.008, 0.72 * Math.abs(zTail - p3z));
  const L2 = Math.min((sC / 3.0) * Math.abs(dzFlank), maxDz2);
  const scale2 = Math.abs(dzFlank) > 1e-5 ? L2 / Math.abs(dzFlank) : (sC / 3.0);
  const p2x = p3x - scale2 * dxFlank;
  const p2z = p3z - scale2 * dzFlank;

  const t = s / sC;
  const mt = 1.0 - t;
  const x = mt * mt * mt * p0x + 3 * mt * mt * t * p1x + 3 * mt * t * t * p2x + t * t * t * p3x;
  const z = mt * mt * mt * p0z + 3 * mt * mt * t * p1z + 3 * mt * t * t * p2z + t * t * t * p3z;
  const dxdt = 3 * (mt * mt * (p1x - p0x) + 2 * mt * t * (p2x - p1x) + t * t * (p3x - p2x));
  const dzdt = 3 * (mt * mt * (p1z - p0z) + 2 * mt * t * (p2z - p1z) + t * t * (p3z - p2z));
  const nl = Math.hypot(dxdt, dzdt) || 1;
  return [x, z, dzdt / nl, -dxdt / nl];
}

{
  function findRearSForX(targetX, y = 0.691) {
    if (targetX <= 1e-6) return 0.0;
    let lo = 0, hi = REAR_SC;
    for (let it = 0; it < 18; it++) {
      const mid = (lo + hi) * 0.5;
      if (evalRearPlan(mid, y)[0] < targetX) lo = mid; else hi = mid;
    }
    return (lo + hi) * 0.5;
  }

  function evalRearTopSeam(s) {
    if (s >= REAR_SC) {
      const u = (s - REAR_SC) / (1.0 - REAR_SC);
      const zT = lerp(Z_TAIL_CORNER, Z_SEAM_REAR_ARCH, u);
      return [xSillAt(zT), yFenderSeamAt(zT), zT];
    }
    const [xP] = evalRearPlan(s, yFenderSeamAt(Z_TAIL_CORNER));
    const xMaxC = xSillAt(Z_TAIL_CORNER);
    const xC = Math.min(xP, xMaxC);
    const zT = zTailHeaderAt(xC);
    const xTrunk = xTrunkSideAt(zT);
    if (xC <= xTrunk) {
      const uT = clamp(xC / xTrunk, 0, 1);
      const yT = lerp(yBeltAt(zT) + 0.016, yBeltAt(zT) + 0.003, Math.pow(uT, 1.85)) - 0.0012;
      return [xC, yT, zT];
    }
    const uCrown = clamp((xC - xTrunk) / Math.max(1e-4, xSillAt(zT) - xTrunk), 0, 1);
    const yT = lerp(yBeltAt(zT) + 0.004, yFenderSeamAt(zT), Math.pow(uCrown, 1.35)) + 0.0018 * Math.sin(uCrown * Math.PI);
    return [xC, yT, zT];
  }

  const X_R_MAX = 0.805;
  const rXTargets = [0.000, 0.200, 0.266, 0.495, 0.720, X_R_MAX];
  const uKnotsR = [
    ...rXTargets.map((xx) => (xx / X_R_MAX) * 0.56),
    0.62, REAR_SC, S_R_WRAP, 0.78, 0.89, 1.00,
  ];
  const yKnotsR = [
    0.212, 0.282, 0.354,
    0.360, 0.410, 0.460,
    0.466,
    0.576, 0.606,
    0.632, 0.691, 0.750,
    0.808, 0.854, 0.888,
  ];

  function rearSFromU(u, y) {
    const yC = clamp(y, 0.212, 0.750);
    if (u <= 0.560001) return findRearSForX((u / 0.56) * X_R_MAX, yC);
    if (u < REAR_SC) {
      const sMax = findRearSForX(X_R_MAX, yC);
      return lerp(sMax, REAR_SC, (u - 0.56) / (REAR_SC - 0.56));
    }
    return u;
  }

  const evalRearFasciaPt = (u, yRef) => {
    if (yRef <= 0.750) {
      const s = rearSFromU(u, yRef);
      const [x0, z0] = evalRearPlan(s, yRef);
      if (u >= 0.999) {
        const [nxS, nyS, nzS] = evalSideNormal(z0, yRef);
        return [x0, yRef, z0, nxS, nyS, nzS];
      }
      return [x0, yRef, z0];
    }
    const sTop = rearSFromU(u, 0.750);
    const [xTop, yTop, zTop] = evalRearTopSeam(sTop);
    const fU = (yRef - 0.750) / (0.888 - 0.750);
    const y = lerp(0.750, yTop, fU);
    const [xPlan, zPlan] = evalRearPlan(sTop, y);
    const flankMask = 1.0 - smoothstep(REAR_SC - 0.10, REAR_SC, sTop);
    const wHdr = smoothstep(0.30, 1.0, fU) * flankMask;
    const x = lerp(xPlan, xTop, wHdr);
    const z = lerp(zPlan, zTop, wHdr);
    if (u >= 0.999) {
      const [nxS, nyS, nzS] = evalSideNormal(z, y);
      return [x, y, z, nxS, nyS, nzS];
    }
    return [x, y, z];
  };

  const isRearOpeningCell = (iu, iv) => (
    (iu >= 0 && iu < 1 && iv >= 3 && iv < 5) ||
    (iu >= 0 && iu < 8 && iv >= 9 && iv < 11)
  );

  // 1) Upper Kamui Black Rear Bumper Bar & Trunk Panel (`iv >= 6`, `y >= 0.466`)
  const { tris: rUpperTris, grid: rGrid } = buildStructuredPatch(
    evalRearFasciaPt,
    uKnotsR,
    yKnotsR,
    {
      centerSymX: true,
      outwardHintFn: (u, yRef) => {
        const s = rearSFromU(u, Math.min(0.750, yRef));
        const [, , nxH, nzH] = evalRearPlan(s, Math.min(0.750, yRef));
        const nyH = yRef >= 0.576 && yRef <= 0.606 ? 0.85 : yRef > 0.75 ? 0.25 : 0.0;
        return [nxH, nyH, nzH];
      },
      skipCellFn: (_u0, _u1, _y0, _y1, iu, iv) => iv < 6 || isRearOpeningCell(iu, iv),
      aoFn: () => 1.0,
    },
  );
  addSymmetricTris(parts.body, rUpperTris);

  // 2) Bright Chrome Top Bumper Bead (`iv === 5`, `y in [0.460, 0.466]`)
  const { tris: rChromeBead } = buildStructuredPatch(
    evalRearFasciaPt,
    uKnotsR,
    yKnotsR,
    {
      centerSymX: true,
      outwardHintFn: (u, yRef) => {
        const s = rearSFromU(u, yRef);
        const [, , nxH, nzH] = evalRearPlan(s, yRef);
        return [nxH, 0.15, nzH];
      },
      skipCellFn: (_u0, _u1, _y0, _y1, _iu, iv) => iv !== 5,
      aoFn: () => 1.0,
    },
  );
  addSymmetricTris(parts.silver, rChromeBead);

  // 3) Sleek 112 mm Bright Chrome Middle Rear Bumper Blade (`iv in [2..5)`, `y in [0.354, 0.460]`)
  const { tris: rChromeBand } = buildStructuredPatch(
    evalRearFasciaPt,
    uKnotsR,
    yKnotsR,
    {
      centerSymX: true,
      outwardHintFn: (u, yRef) => {
        const s = rearSFromU(u, yRef);
        const [, , nxH, nzH] = evalRearPlan(s, yRef);
        return [nxH, 0.0, nzH];
      },
      skipCellFn: (_u0, _u1, _y0, _y1, iu, iv) => iv < 2 || iv >= 5 || isRearOpeningCell(iu, iv),
      aoFn: () => 1.0,
    },
  );
  addSymmetricTris(parts.lowerCladding, rChromeBand);

  // 4) Tucked Dark Under-Bumper Valence (`iv < 2`, `y in [0.212, 0.354]`)
  const { tris: rDarkChin } = buildStructuredPatch(
    evalRearFasciaPt,
    uKnotsR,
    yKnotsR,
    {
      centerSymX: true,
      outwardHintFn: (u, yRef) => {
        const s = rearSFromU(u, yRef);
        const [, , nxH, nzH] = evalRearPlan(s, yRef);
        return [nxH, -0.35, nzH];
      },
      skipCellFn: (_u0, _u1, _y0, _y1, _iu, iv) => iv >= 2,
      aoFn: () => 0.72,
    },
  );
  addSymmetricTris(parts.trimBlack, rDarkChin);

  emitRolledEdgeFlange(parts.body, Array.from({ length: yKnotsR.length - 6 }, (_, k) => rGrid[uKnotsR.length - 1][6 + k]), -0.014, 0, 0);
  emitRolledEdgeFlange(parts.lowerCladding, Array.from({ length: 4 }, (_, k) => rGrid[uKnotsR.length - 1][2 + k]), -0.014, 0, 0);
  emitRolledEdgeFlange(parts.trimBlack, Array.from({ length: 3 }, (_, k) => rGrid[uKnotsR.length - 1][k]), -0.014, 0, 0);
  emitRolledEdgeFlange(parts.undercarriage, Array.from({ length: uKnotsR.length }, (_, iu) => rGrid[iu][0]), 0, 0.004, 0.034, { aoOuter: 0.32, aoInner: 0.18, flip: true });

  function emitRearPocket(iu0, iu1, iv0, iv1, lipPart, cavPart, depth = 0.032, lipDepth = 0.005) {
    const emitSymQ = (part, p0, p1, p2, p3, ao) => {
      part.addFlatQuad(p0, p1, p2, p3, [0, 0], [1, 0], [1, 1], [0, 1], ao);
      part.addFlatQuad([-p1[0], p1[1], p1[2]], [-p0[0], p0[1], p0[2]], [-p3[0], p3[1], p3[2]], [-p2[0], p2[1], p2[2]], [0, 0], [1, 0], [1, 1], [0, 1], ao);
    };
    const stagePt = (iu, iv, d) => {
      const g = rGrid[iu][iv];
      const s = rearSFromU(uKnotsR[iu], Math.min(0.750, g[1]));
      const [, , nxH, nzH] = evalRearPlan(s, Math.min(0.750, g[1]));
      return [g[0] - nxH * d, g[1], g[2] - nzH * d];
    };
    const edges = [];
    for (let iu = iu0; iu < iu1; iu++) edges.push([[iu, iv0], [iu + 1, iv0]]);
    for (let iv = iv0; iv < iv1; iv++) edges.push([[iu1, iv], [iu1, iv + 1]]);
    for (let iu = iu1; iu > iu0; iu--) edges.push([[iu, iv1], [iu - 1, iv1]]);
    if (iu0 > 0) {
      for (let iv = iv1; iv > iv0; iv--) edges.push([[iu0, iv], [iu0, iv - 1]]);
    }
    for (const [[aU, aV], [bU, bV]] of edges) {
      const a0 = stagePt(aU, aV, 0), b0 = stagePt(bU, bV, 0);
      const a1 = stagePt(aU, aV, lipDepth), b1 = stagePt(bU, bV, lipDepth);
      const a2 = stagePt(aU, aV, depth), b2 = stagePt(bU, bV, depth);
      emitSymQ(lipPart, a0, b0, b1, a1, 0.90);
      emitSymQ(cavPart, a1, b1, b2, a2, 0.32);
    }
    for (let iu = iu0; iu < iu1; iu++) {
      for (let iv = iv0; iv < iv1; iv++) {
        emitSymQ(cavPart, stagePt(iu, iv, depth), stagePt(iu + 1, iv, depth), stagePt(iu + 1, iv + 1, depth), stagePt(iu, iv + 1, depth), 0.24);
      }
    }
  }

  // 10A. Chrome Rear Bumper Center License-Plate Alcove (`iu 0..1, iv 3..5`)
  emitRearPocket(0, 1, 3, 5, parts.lowerCladding, parts.trimBlack, 0.040, 0.006);

  // 10B. Authentic GZG50 118 mm Full-Width Rear Lamp & Center Garnish Bar (`iu 0..8, iv 9..11`: `y in [0.632, 0.750]`)
  emitRearPocket(0, 8, 9, 11, parts.silver, parts.trimBlack, 0.024, 0.005);
  {
    for (const py of [0.6335, 0.7485]) {
      const { tris: pTrim } = buildStructuredPatch(
        (u, v) => {
          const y = py + lerp(-0.0022, 0.0022, v);
          const s = lerp(0.0, S_R_WRAP, u);
          const [x, z, nxH, nzH] = evalRearPlan(s, y);
          return [x + nxH * 0.0012, y, z + nzH * 0.0012];
        },
        12, 1,
        {
          centerSymX: true,
          outwardHintFn: (u) => {
            const [, , nxH, nzH] = evalRearPlan(lerp(0, S_R_WRAP, u), py);
            return [nxH, 0, nzH];
          },
          aoFn: () => 1.0,
        },
      );
      addSymmetricTris(parts.silver, pTrim);
    }

    // 1) Center Pearl-White / Brushed-Silver Acrylic Panel (`|x| in [0.000, 0.264]`, excluding outer reverse windows `[0.194, 0.246]`)
    const { tris: pearlCenter } = buildStructuredPatch(
      (u, v) => {
        const y = lerp(0.636, 0.746, v);
        const xT = u * 0.264;
        const s = findRearSForX(xT, y);
        const [x, z, nxH, nzH] = evalRearPlan(s, y);
        return [x - nxH * 0.0045, y, z - nzH * 0.0045];
      },
      [0.0, 0.36, 0.730, 0.735, 0.930, 0.935, 1.0],
      [0.0, 0.20, 0.22, 0.50, 0.78, 0.80, 1.0],
      {
        centerSymX: true,
        outwardHintFn: () => [0.05, 0, -0.99],
        skipCellFn: (_u0, _u1, _v0, _v1, iu, iv) => (iu === 3 && iv >= 2 && iv < 5),
        aoFn: () => 0.98,
      },
    );
    addSymmetricTris(parts.headlamp, pearlCenter);

    // Recessed Rectangular Smoked-Silver/Clear Reverse-Lamp Windows near Left/Right Ends of Center Panel (`|x| in [0.194, 0.246], y in [0.660, 0.722]`)
    {
      const { tris: revBowl } = buildStructuredPatch(
        (u, v) => {
          const y = lerp(0.660, 0.722, v);
          const xT = lerp(0.194, 0.246, u);
          const s = findRearSForX(xT, y);
          const [x, z, nxH, nzH] = evalRearPlan(s, y);
          const d = 0.006 + 0.009 * Math.sin(u * Math.PI) * Math.sin(v * Math.PI);
          return [x - nxH * d, y, z - nzH * d];
        },
        4, 3,
        { outwardHintFn: () => [0.08, 0, -0.99], aoFn: (_u, v) => lerp(0.42, 0.82, Math.sin(v * Math.PI)) },
      );
      addSymmetricTris(parts.silver, revBowl);
    }

    // Center Vertical Rectangular Chrome-Framed Trunk Keyhole Crest (`x = 0, y = 0.691`)
    {
      const [, zKey] = evalRearPlan(0, 0.691);
      addBox(parts.silver, 0, 0.691, zKey - 0.001, 0.015, 0.025, 0.0035, 1.0);
      parts.badgeDecal.addFlatQuad(
        [0.012, 0.671, zKey - 0.005],
        [-0.012, 0.671, zKey - 0.005],
        [-0.012, 0.711, zKey - 0.005],
        [0.012, 0.711, zKey - 0.005],
        [0.04, 0.46], [0.46, 0.46], [0.46, 0.04], [0.04, 0.04], 1.0,
      );
    }

    // Single Thin Vertical Chrome Divider at `|x| = 0.266` (between White Center Garnish and Wide Ruby-Red Tail Lamp)
    {
      const { tris: cDiv } = buildStructuredPatch(
        (u, v) => {
          const y = lerp(0.633, 0.749, v);
          const s = findRearSForX(0.266 + lerp(-0.0025, 0.0025, u), y);
          const [x, z, nxH, nzH] = evalRearPlan(s, y);
          return [x - nxH * 0.0020, y, z - nzH * 0.0020];
        },
        1, 2,
        { outwardHintFn: () => [0.10, 0, -0.99], aoFn: () => 1.0 },
      );
      addSymmetricTris(parts.silver, cDiv);
    }

    // 2) Wide Continuous Ruby-Red Tail / Stop Chamber (`|x| in [0.269, 0.718]`, ~78% of side lamp width!
    //    Divided only by a subtle hairline dark-red internal seam at `|x| = 0.495`, zero thick silver mullions!)
    {
      const { tris: rubyWide } = buildStructuredPatch(
        (u, v) => {
          const y = lerp(0.636, 0.746, v);
          const xT = lerp(0.269, 0.718, u);
          const s = findRearSForX(xT, y);
          const [x, z, nxH, nzH] = evalRearPlan(s, y);
          const c1 = Math.sin(clamp(u * 2.0, 0, 1) * Math.PI);
          const c2 = Math.sin(clamp(u * 2.0 - 1.0, 0, 1) * Math.PI);
          const pillow = 0.0042 * (c1 + c2) * Math.sin(v * Math.PI);
          const hFlute = 0.0005 * Math.cos(v * 12 * Math.PI);
          const d = 0.0078 - pillow - hFlute;
          return [x - nxH * d, y, z - nzH * d];
        },
        [0.0, 0.16, 0.33, 0.492, 0.500, 0.508, 0.67, 0.84, 1.0],
        4,
        {
          outwardHintFn: () => [0.18, 0, -0.98],
          aoFn: (_u, _v, _p, iu) => (iu === 4 ? 0.52 : 0.98),
        },
      );
      addSymmetricTris(parts.taillamp, rubyWide);
    }

    // 3) Proportionate Outer Amber Turn-Signal Chamber (`|x| = 0.720` out to corner & wrapping ~75 mm onto rear quarter `s <= S_R_WRAP` = ~22% outer width!)
    {
      const { tris: ambOuter } = buildStructuredPatch(
        (u, v) => {
          const y = lerp(0.636, 0.746, v);
          const s0 = findRearSForX(0.720, y);
          const s = lerp(s0, S_R_WRAP, u);
          const [x, z, nxH, nzH] = evalRearPlan(s, y);
          const pillow = 0.0036 * Math.sin(u * Math.PI) * Math.sin(v * Math.PI);
          const hFlute = 0.0005 * Math.cos(v * 12 * Math.PI);
          const d = 0.0072 - pillow - hFlute;
          return [x - nxH * d, y, z - nzH * d];
        },
        7, 4,
        {
          outwardHintFn: (u) => {
            const [, , nxH, nzH] = evalRearPlan(lerp(0.52, S_R_WRAP, u), 0.691);
            return [nxH, 0, nzH];
          },
          aoFn: () => 0.98,
        },
      );
      addSymmetricTris(parts.amber, ambOuter);
    }

    // Flush Outer Clear Gloss Glazing over Full-Width Rear Lamp & Center Garnish Bar
    const { tris: rClear } = buildStructuredPatch(
      (u, v) => {
        const y = lerp(0.634, 0.748, v);
        const s = lerp(0.0, S_R_WRAP + 0.001, u);
        const [x, z, nxH, nzH] = evalRearPlan(s, y);
        return [x - nxH * 0.0016, y, z - nzH * 0.0016];
      },
      16, 2,
      {
        centerSymX: true,
        outwardHintFn: (u) => {
          const [, , nxH, nzH] = evalRearPlan(lerp(0.0, S_R_WRAP + 0.001, u), 0.691);
          return [nxH, 0, nzH];
        },
      },
    );
    addSymmetricTris(parts.clearLens, rClear);
  }

  // 10C. Discreet Right-Side (-X) Twin V12 Rolled-Lip Chrome Exhaust Tailpipes (`x = -0.535 & -0.465`)
  addSingleTris(parts.silver, buildSuperellipsoidTris({
    cx: -0.500, cy: 0.242, cz: -2.30, rx: 0.095, ry: 0.052, rz: 0.140, ex: 0.6, ey: 0.6, ez: 0.4, latSegs: 5, lonSegs: 10, aoMult: 0.60,
  }));
  for (const ex of [-0.534, -0.466]) {
    const ey = 0.228;
    addSingleTris(parts.silver, buildLatheZTris(ex, ey, 0, [
      [-2.39, 0.028, 0.60],
      [-2.525, 0.030, 0.96],
      [-2.532, 0.028, 1.00],
      [-2.532, 0.024, 0.85],
      [-2.522, 0.023, 0.35],
    ], { segs: 16 }));
    addSingleTris(parts.undercarriage, buildLatheZTris(ex, ey, 0, [
      [-2.522, 0.023, 0.20],
      [-2.400, 0.022, 0.20],
      [-2.400, 0.001, 0.20],
    ], { segs: 12 }));
  }
}

// ============================================================================
// 11. Watertight RHD Chauffeur Limousine Interior, Underbody & Wheelhouses
// ============================================================================
{
  const cab = parts.trimBlack;

  // 11A. Full-Length Underbody Pan & Engine/Trunk Bottom Baffles
  {
    const uZ = [-2.44, -2.12, Z_SEAM_REAR_ARCH, WHEEL_Z_R, -0.88, 0.0, 0.96, WHEEL_Z_F, Z_SEAM_FRONT_ARCH, 2.30, 2.46];
    function underbodyHalfW(z) {
      if (Math.abs(z - WHEEL_Z_F) < 0.40 || Math.abs(z - WHEEL_Z_R) < 0.40) return 0.545;
      if (z > Z_SEAM_FRONT_ARCH) {
        const s = clamp(1.0 - (z - Z_SEAM_FRONT_ARCH) / 0.44, 0.16, 1.0);
        return Math.max(0.36, evalFrontPlan(s, 0.22)[0] - 0.036);
      }
      if (z < Z_SEAM_REAR_ARCH) {
        const s = clamp(1.0 - (Z_SEAM_REAR_ARCH - z) / 0.70, 0.16, 1.0);
        return Math.max(0.36, evalRearPlan(s, 0.23)[0] - 0.038);
      }
      return evalSideX(z, 0.210) - 0.032;
    }
    function underbodyY(z) {
      if (z < -1.78) return lerp(0.182, 0.224, smoothstep(-1.78, -2.44, z));
      if (z > 2.04) return lerp(0.182, 0.212, smoothstep(2.04, 2.46, z));
      return 0.182;
    }

    const { tris: panTris } = buildStructuredPatch(
      (u, z) => [u * underbodyHalfW(z), underbodyY(z), z],
      2, uZ,
      { centerSymX: true, outwardHintFn: () => [0, -1, 0], aoFn: () => 0.20 },
    );
    addSymmetricTris(parts.undercarriage, panTris);

    const { tris: panWall } = buildStructuredPatch(
      (v, z) => {
        const y0 = underbodyY(z);
        return [underbodyHalfW(z), lerp(y0, y0 + 0.12, v), z];
      },
      1, uZ,
      { outwardHintFn: () => [1, 0, 0], aoFn: () => 0.20 },
    );
    addSymmetricTris(parts.undercarriage, panWall);

    // Engine bay upper baffle so zero sky leaks under hood shutlines!
    const { tris: engBaffle } = buildStructuredPatch(
      (u, v) => {
        const z = lerp(1.00, 2.48, v);
        const xMax = xSillAt(z) - 0.024;
        const x = lerp(-xMax, xMax, u);
        return [x, yFenderSeamAt(z) - 0.022, z];
      },
      6, 5,
      { outwardHintFn: () => [0, 1, 0], aoFn: () => 0.20 },
    );
    addSingleTris(parts.undercarriage, engBaffle);
  }

  // Door-shutline inner black jamb baffles (zero see-through across all 3 door gaps per side!)
  for (const zFn of [
    () => Z_DOOR_FRONT,
    () => Z_DOOR_MID,
    (y) => zRearDoorSeamAt(y),
  ]) {
    const { tris: jambSeal } = buildStructuredPatch(
      (u, v) => {
        const y = lerp(0.200, 0.968, v);
        const zC = zFn(y);
        const z = zC + lerp(-0.028, 0.028, u);
        return [evalSideX(z, y) - 0.018, y, z];
      },
      1, 6,
      { outwardHintFn: () => [1, 0, 0], aoFn: () => 0.20 },
    );
    addSymmetricTris(parts.undercarriage, jambSeal);
  }

  // 11B. 100% Sealed Full-Depth Wheelhouse Drums (`yFloor = 0.150 m`)
  {
    const wellTris = [];
    for (const wz of [WHEEL_Z_R, WHEEL_Z_F]) {
      const SEGS = 18;
      const xIn = 0.545;
      const rWell = ARCH_R + 0.026;
      const yFloor = 0.150;
      const yMinArch = 0.155;
      const th0 = Math.asin(clamp((yMinArch - WHEEL_Y) / ARCH_R, -0.55, 0.1));
      const ptsIn = [], ptsOut = [];
      for (let i = 0; i <= SEGS; i++) {
        const a = lerp(th0, Math.PI - th0, i / SEGS);
        const zW = wz + Math.cos(a) * rWell;
        const yW = Math.max(yMinArch, WHEEL_Y + Math.sin(a) * rWell);
        const xOut = evalSideX(clamp(zW, -2.10, 2.15), clamp(yW, 0.22, 0.85)) - 0.022;
        ptsIn.push([xIn, yW, zW]);
        ptsOut.push([xOut, yW, zW]);
      }
      const cPivot = [xIn, yFloor, wz, 1, 0, 0, 0, 0, 0.18];
      const cPivotBack = [xIn, yFloor, wz, -1, 0, 0, 0, 0, 0.18];
      for (let i = 0; i < SEGS; i++) {
        const i0 = ptsIn[i], i1 = ptsIn[i + 1], o0 = ptsOut[i], o1 = ptsOut[i + 1];
        const aMid = lerp(th0, Math.PI - th0, (i + 0.5) / SEGS);
        const ny = -Math.sin(aMid), nz = -Math.cos(aMid);
        wellTris.push(
          [[o0[0], o0[1], o0[2], 0, ny, nz, 0, 0, 0.22], [i0[0], i0[1], i0[2], 0, ny, nz, 0, 0, 0.18], [i1[0], i1[1], i1[2], 0, ny, nz, 0, 0, 0.18]],
          [[o0[0], o0[1], o0[2], 0, ny, nz, 0, 0, 0.22], [i1[0], i1[1], i1[2], 0, ny, nz, 0, 0, 0.18], [o1[0], o1[1], o1[2], 0, ny, nz, 0, 0, 0.22]],
          [[o0[0], o0[1], o0[2], 0, -ny, -nz, 0, 0, 0.18], [i1[0], i1[1], i1[2], 0, -ny, -nz, 0, 0, 0.18], [i0[0], i0[1], i0[2], 0, -ny, -nz, 0, 0, 0.18]],
          [[o0[0], o0[1], o0[2], 0, -ny, -nz, 0, 0, 0.18], [o1[0], o1[1], o1[2], 0, -ny, -nz, 0, 0, 0.18], [i1[0], i1[1], i1[2], 0, -ny, -nz, 0, 0, 0.18]],
          [cPivot, [i1[0], i1[1], i1[2], 1, 0, 0, 0, 0, 0.18], [i0[0], i0[1], i0[2], 1, 0, 0, 0, 0, 0.18]],
          [cPivotBack, [i0[0], i0[1], i0[2], -1, 0, 0, 0, 0, 0.18], [i1[0], i1[1], i1[2], -1, 0, 0, 0, 0, 0.18]],
        );
      }
      for (const endIdx of [0, SEGS]) {
        const pi = ptsIn[endIdx], po = ptsOut[endIdx];
        parts.undercarriage.addFlatQuad([pi[0], yFloor, pi[2]], [po[0], yFloor, po[2]], [po[0], po[1], po[2]], [pi[0], pi[1], pi[2]], [0, 0], [1, 0], [1, 1], [0, 1], 0.18);
        parts.undercarriage.addFlatQuad([po[0], yFloor, po[2]], [pi[0], yFloor, pi[2]], [pi[0], pi[1], pi[2]], [po[0], po[1], po[2]], [0, 0], [1, 0], [1, 1], [0, 1], 0.18);
        parts.undercarriage.addFlatQuad([-po[0], yFloor, po[2]], [-pi[0], yFloor, pi[2]], [-pi[0], pi[1], pi[2]], [-po[0], po[1], po[2]], [0, 0], [1, 0], [1, 1], [0, 1], 0.18);
        parts.undercarriage.addFlatQuad([-pi[0], yFloor, pi[2]], [-po[0], yFloor, po[2]], [-po[0], po[1], po[2]], [-pi[0], pi[1], pi[2]], [0, 0], [1, 0], [1, 1], [0, 1], 0.18);
      }
    }
    addSymmetricTris(parts.undercarriage, wellTris);
  }

  // 11C. Watertight RHD Chauffeur Limousine Cabin Tub, Wool Seats, Dashboard & Rear Parcel Shelf
  {
    const { tris: cabFloor } = buildStructuredPatch(
      (u, v) => {
        const z = lerp(-1.72, 1.02, v);
        const xMax = xSillAt(z) - 0.032;
        return [u * xMax, 0.40, z];
      },
      2, 8,
      { centerSymX: true, outwardHintFn: () => [0, 1, 0], aoFn: () => 0.26 },
    );
    addSymmetricTris(cab, cabFloor);

    const wF = xSillAt(1.02) - 0.032;
    const wR = xSillAt(-1.72) - 0.032;
    cab.addFlatQuad([-wF, 0.39, 1.02], [wF, 0.39, 1.02], [wF, 0.96, 1.02], [-wF, 0.96, 1.02], [0, 0], [1, 0], [1, 1], [0, 1], 0.24);
    cab.addFlatQuad([wF, 0.39, 1.02], [-wF, 0.39, 1.02], [-wF, 0.96, 1.02], [wF, 0.96, 1.02], [0, 0], [1, 0], [1, 1], [0, 1], 0.24);
    cab.addFlatQuad([wR, 0.39, -1.72], [-wR, 0.39, -1.72], [-wR, 0.98, -1.72], [wR, 0.98, -1.72], [0, 0], [1, 0], [1, 1], [0, 1], 0.24);

    // Double-sided inner door panels
    const { tris: doorCards } = buildStructuredPatch(
      (u, v) => {
        const z = lerp(-1.72, 1.02, u);
        const y = lerp(0.39, yBeltAt(z) - 0.008, v);
        const x = xSillAt(z) - lerp(0.056, 0.038, v);
        return [x, y, z];
      },
      10, 3,
      { outwardHintFn: () => [-1, 0.1, 0], aoFn: (_u, v) => lerp(0.28, 0.44, v) },
    );
    addSymmetricTris(cab, doorCards);
    addSymmetricTris(cab, doorCards.map(([v0, v1, v2]) => [
      [v0[0] + 0.003, v0[1], v0[2], -v0[3], -v0[4], -v0[5], 0, 0, 0.22],
      [v2[0] + 0.003, v2[1], v2[2], -v2[3], -v2[4], -v2[5], 0, 0, 0.22],
      [v1[0] + 0.003, v1[1], v1[2], -v1[3], -v1[4], -v1[5], 0, 0, 0.22],
    ]));

    // Rear VIP Parcel Shelf + CHMSL Housing
    const { tris: parcelDeck } = buildStructuredPatch(
      (u, v) => {
        const z = lerp(-1.72, -1.12, v);
        const xMax = xSillAt(z) - 0.045;
        return [u * xMax, 0.962, z];
      },
      2, 4,
      { centerSymX: true, outwardHintFn: () => [0, 1, 0], aoFn: () => 0.42 },
    );
    addSymmetricTris(cab, parcelDeck);
    addBox(cab, 0, 0.985, -1.52, 0.12, 0.022, 0.045, 0.50);
    parts.taillamp.addFlatQuad([0.10, 0.972, -1.566], [-0.10, 0.972, -1.566], [-0.10, 0.996, -1.566], [0.10, 0.996, -1.566]);

    // Dashboard, RHD Binnacle, Center Console & Interior Mirror
    addBox(cab, 0, 0.56, -0.05, 0.125, 0.15, 0.88, 0.36);
    addSingleTris(cab, buildSuperellipsoidTris({ cx: 0, cy: 0.86, cz: 0.78, rx: 0.72, ry: 0.105, rz: 0.22, ex: 0.35, ey: 0.45, ez: 0.45, latSegs: 5, lonSegs: 8, aoMult: 0.50 }));
    addSingleTris(cab, buildSuperellipsoidTris({ cx: -0.38, cy: 0.97, cz: 0.68, rx: 0.175, ry: 0.055, rz: 0.10, ex: 0.42, ey: 0.52, ez: 0.45, latSegs: 5, lonSegs: 8, aoMult: 0.58 }));

    addBox(cab, 0, 1.35, 0.36, 0.012, 0.028, 0.012, 0.55);
    addBox(cab, 0, 1.325, 0.34, 0.088, 0.024, 0.014, 0.60);
    parts.mirrorGlass.addFlatQuad([-0.082, 1.305, 0.325], [-0.082, 1.344, 0.325], [0.082, 1.344, 0.325], [0.082, 1.305, 0.325], [0, 0], [1, 0], [1, 1], [0, 1], 0.80);

    // RHD (-X) 4-Spoke Steering Wheel
    const swX = -0.38, swY = 0.935, swZ = 0.46, swTilt = 0.38;
    const swRimPts = Array.from({ length: 12 }, (_, i) => {
      const a = (i / 12) * Math.PI * 2, dy = Math.sin(a) * 0.165;
      return [swX + Math.cos(a) * 0.165, swY + dy * Math.cos(swTilt), swZ - dy * Math.sin(swTilt)];
    });
    addSingleTris(cab, buildSweptTubeTris(swRimPts, 0.015, { radialSegs: 5, closed: true, aoMult: 0.64 }));
    addSingleTris(cab, buildSweptTubeTris([[swX, swY + 0.025, swZ + 0.19], [swX, swY, swZ + 0.01]], 0.036, { radialSegs: 5, capEnds: true, aoMult: 0.52 }));

    // Front Chauffeur/Assistant Seats (`z = +0.18`) & Plush Rear VIP Executive Seats (`z = -0.82`)
    for (const sx of [-0.38, 0.38]) {
      // Front row
      addSingleTris(cab, buildSuperellipsoidTris({ cx: sx, cy: 0.56, cz: 0.24, rx: 0.225, ry: 0.068, rz: 0.23, latSegs: 4, lonSegs: 8, aoMult: 0.50 }));
      addSingleTris(cab, buildSuperellipsoidTris({ cx: sx, cy: 0.84, cz: 0.04, rx: 0.220, ry: 0.225, rz: 0.065, rotX: -0.18, latSegs: 5, lonSegs: 8, aoMult: 0.58 }));
      addSingleTris(cab, buildSuperellipsoidTris({ cx: sx, cy: 1.11, cz: 0.00, rx: 0.115, ry: 0.072, rz: 0.048, rotX: -0.12, latSegs: 4, lonSegs: 8, aoMult: 0.66 }));

      // Rear VIP row + center VIP fold-down console
      addSingleTris(cab, buildSuperellipsoidTris({ cx: sx, cy: 0.57, cz: -0.82, rx: 0.245, ry: 0.074, rz: 0.25, latSegs: 4, lonSegs: 8, aoMult: 0.52 }));
      addSingleTris(cab, buildSuperellipsoidTris({ cx: sx, cy: 0.86, cz: -1.04, rx: 0.240, ry: 0.235, rz: 0.072, rotX: -0.20, latSegs: 5, lonSegs: 8, aoMult: 0.60 }));
      addSingleTris(cab, buildSuperellipsoidTris({ cx: sx, cy: 1.135, cz: -1.09, rx: 0.125, ry: 0.076, rz: 0.052, rotX: -0.14, latSegs: 4, lonSegs: 8, aoMult: 0.70 }));
    }
    addSingleTris(cab, buildSuperellipsoidTris({ cx: 0, cy: 0.72, cz: -0.92, rx: 0.115, ry: 0.085, rz: 0.20, latSegs: 4, lonSegs: 8, aoMult: 0.56 }));
  }
}

// ============================================================================
// 12. Articulated 16" OEM GZG50 26-Fin Turbine Alloy Wheels (`Wheel_FL/FR/RL/RR`)
// ============================================================================
{
  const HW = 0.1125; // 225/60R16
  for (const [wName, s, wz] of [
    ['Wheel_FL', 1, WHEEL_Z_F],
    ['Wheel_FR', -1, WHEEL_Z_F],
    ['Wheel_RL', 1, WHEEL_Z_R],
    ['Wheel_RR', -1, WHEEL_Z_R],
  ]) {
    const wParts = wheelGroups[wName].meshes;
    const wx = s * WHEEL_X, wy = WHEEL_Y;
    const orientProf = (prof) => {
      const m = prof.map(([dOut, r, ao]) => [s * dOut, r, ao]);
      return s > 0 ? m : m.slice().reverse();
    };

    // Smooth 28-segment 225/60R16 Touring Tire
    const rawTire = [
      [-HW + 0.002, 0.208, 0.45],
      [-HW + 0.004, 0.312, 0.88],
      [-HW + 0.032, TIRE_R - 0.001, 0.98],
      [0.0, TIRE_R + 0.001, 1.00],
      [HW - 0.032, TIRE_R - 0.001, 0.98],
      [HW - 0.009, 0.324, 0.96],
      [HW + 0.007, 0.292, 0.94],
      [HW + 0.007, 0.248, 0.89],
      [HW - 0.003, 0.208, 0.78],
    ];
    const rawV = [0.06, 0.30, 0.41, 0.50, 0.59, 0.67, 0.76, 0.88, 0.98];
    addLatheXSingle(wParts.wheelTire, wx, wy, wz, orientProf(rawTire), {
      segs: 28, uRepeat: 18, vValues: s > 0 ? rawV : rawV.slice().reverse(), smoothProfile: true,
    });

    const dFace = HW - 0.004;
    // Polished Stepped Outer Rim Flange
    addLatheXSingle(wParts.silver, wx, wy, wz, orientProf([
      [dFace - 0.002, 0.210, 0.92],
      [dFace + 0.005, 0.206, 1.00],
      [dFace - 0.008, 0.192, 0.90],
      [dFace - 0.024, 0.186, 0.72],
    ]), { segs: 28 });

    // Outward-facing Matte-Black Brake Dust Shield (`r: 0.186 -> 0.002` facing OUTWARD!)
    addLatheXSingle(wParts.trimBlack, wx, wy, wz, orientProf([
      [dFace - 0.024, 0.186, 0.30],
      [-HW + 0.016, 0.187, 0.22],
      [dFace - 0.048, 0.187, 0.24],
      [dFace - 0.048, 0.002, 0.22],
    ]), { segs: 20 });

    // Silver Brake Rotor Disc behind 26-Fin Turbine
    const dRotor = dFace - 0.036;
    addLatheXSingle(wParts.silver, wx, wy, wz, orientProf([
      [dRotor, 0.168, 0.90],
      [dRotor, 0.096, 0.84],
    ]), { segs: 18 });

    // Sculpted Polished Center Dish & Gold Phoenix Medallion Cap (`r = 0.088 -> 0`)
    const dDish = dFace - 0.004;
    addLatheXSingle(wParts.wheelRim, wx, wy, wz, orientProf([
      [dDish - 0.008, 0.092, 0.84],
      [dDish + 0.001, 0.084, 0.98],
      [dDish + 0.003, 0.052, 1.00],
    ]), { segs: 24 });
    addLatheXSingle(wParts.silver, wx, wy, wz, orientProf([
      [dDish + 0.003, 0.052, 1.00],
      [dDish + 0.006, 0.042, 1.00],
      [dDish + 0.005, 0.032, 0.94],
    ]), { segs: 20 });
    addLatheXSingle(wParts.trimBlack, wx, wy, wz, orientProf([
      [dDish + 0.005, 0.032, 0.80],
      [dDish + 0.006, 0.001, 0.90],
    ]), { segs: 16 });

    {
      const capX = wx + s * (dDish + 0.0068), cr = 0.028;
      if (s > 0) {
        wParts.badgeDecal.addFlatQuad([capX, wy - cr, wz + cr], [capX, wy - cr, wz - cr], [capX, wy + cr, wz - cr], [capX, wy + cr, wz + cr], [0.04, 0.46], [0.46, 0.46], [0.46, 0.04], [0.04, 0.04], 1.0);
      } else {
        wParts.badgeDecal.addFlatQuad([capX, wy - cr, wz - cr], [capX, wy - cr, wz + cr], [capX, wy + cr, wz + cr], [capX, wy + cr, wz - cr], [0.04, 0.46], [0.46, 0.46], [0.46, 0.04], [0.04, 0.04], 1.0);
      }
    }

    // 26 Sculpted Radial Turbine Alloy Fins (`r = 0.088..0.192`)
    const N_FINS = 26;
    for (let f = 0; f < N_FINS; f++) {
      const a0 = (f / N_FINS) * Math.PI * 2;
      const aTwist = a0 + 0.035 * s;
      const daIn = 0.046, daOut = 0.036;
      const rIn = 0.088, rOut = 0.192;
      const xCrestIn = wx + s * (dDish - 0.001);
      const xCrestOut = wx + s * (dFace - 0.004);
      const xEdgeIn = wx + s * (dDish - 0.014);
      const xEdgeOut = wx + s * (dFace - 0.017);

      const mk = (xV, ang, r, nxO, tanTilt, ao) => [
        xV, wy + Math.sin(ang) * r, wz + Math.cos(ang) * r,
        s * nxO, Math.sin(ang + tanTilt) * 0.45, Math.cos(ang + tanTilt) * 0.45, 0, 0, ao,
      ];
      const IL = mk(xEdgeIn, a0 - daIn, rIn, 0.40, -Math.PI * 0.5, 0.68);
      const IC = mk(xCrestIn, a0, rIn, 0.98, 0, 1.00);
      const IR = mk(xEdgeIn, a0 + daIn, rIn, 0.40, Math.PI * 0.5, 0.68);
      const OL = mk(xEdgeOut, aTwist - daOut, rOut, 0.40, -Math.PI * 0.5, 0.68);
      const OC = mk(xCrestOut, aTwist, rOut, 0.98, 0, 1.00);
      const OR = mk(xEdgeOut, aTwist + daOut, rOut, 0.40, Math.PI * 0.5, 0.68);

      const emitQ = (p0, p1, p2, p3) => {
        if (s > 0) wParts.wheelRim.addQuadVerts(p0, p1, p2, p3);
        else wParts.wheelRim.addQuadVerts(p0, p3, p2, p1);
      };
      emitQ(IL, OL, OC, IC);
      emitQ(IC, OC, OR, IR);
    }
  }
}

// ============================================================================
// 13. Authentic Tokyo Chauffeur 3-Number Plates (`品川 300 / ゆ 19-97`) & Trunk Emblems
// ============================================================================
{
  function emitPlate(cx, cy, zBack, zFace, isRear, scale = 1.0) {
    const hw = 0.165 * scale, hh = 0.0825 * scale;
    const bw = hw + 0.005, bh = hh + 0.004;
    const xL = isRear ? cx + bw : cx - bw, xR = isRear ? cx - bw : cx + bw;
    const nz = isRear ? -1 : 1;
    parts.plateBacking.addFlatQuad([xL, cy - bh, zFace - nz * 0.002], [xR, cy - bh, zFace - nz * 0.002], [xR, cy + bh, zFace - nz * 0.002], [xL, cy + bh, zFace - nz * 0.002], [0, 0], [1, 0], [1, 1], [0, 1], 0.55);
    parts.plateBacking.addFlatQuad([xL, cy + bh, zBack], [xL, cy + bh, zFace], [xR, cy + bh, zFace], [xR, cy + bh, zBack], [0, 0], [1, 0], [1, 1], [0, 1], 0.50);
    parts.plateBacking.addFlatQuad([xR, cy - bh, zBack], [xR, cy - bh, zFace], [xL, cy - bh, zFace], [xL, cy - bh, zBack], [0, 0], [1, 0], [1, 1], [0, 1], 0.45);
    parts.plateBacking.addFlatQuad([xL, cy - bh, zBack], [xL, cy - bh, zFace], [xL, cy + bh, zFace], [xL, cy + bh, zBack], [0, 0], [1, 0], [1, 1], [0, 1], 0.50);
    parts.plateBacking.addFlatQuad([xR, cy + bh, zBack], [xR, cy + bh, zFace], [xR, cy - bh, zFace], [xR, cy - bh, zBack], [0, 0], [1, 0], [1, 1], [0, 1], 0.50);
    const fxL = isRear ? cx + hw : cx - hw, fxR = isRear ? cx - hw : cx + hw;
    parts.plateFace.addFlatQuad([fxL, cy - hh, zFace], [fxR, cy - hh, zFace], [fxR, cy + hh, zFace], [fxL, cy + hh, zFace], [0, 1], [1, 1], [1, 0], [0, 0], 0.98);
  }

  emitPlate(0.0, 0.390, 2.605, 2.634, false, 1.0);
  emitPlate(0.0, 0.408, -2.625, -2.596, true, 1.0);

  // Widely Spaced `C E N T U R Y` Chrome Serif Trunk Wordmark (`y in [0.784, 0.814]`) directly above Rear Lamp Bar
  // (No duplicate round Phoenix badge above the garnish — the rectangular Phoenix keyhole crest sits inside the center white garnish!)
  {
    const { tris: centuryWord } = buildStructuredPatch(
      (u, v) => {
        const x = lerp(0.285, -0.285, u);
        const y = lerp(0.784, 0.814, v);
        const ax = Math.abs(x);
        const s = ax < 1e-5 ? 0 : (
          (() => {
            let lo = 0, hi = 0.40;
            for (let it = 0; it < 12; it++) {
              const mid = (lo + hi) * 0.5;
              if (evalRearPlan(mid, y)[0] < ax) lo = mid; else hi = mid;
            }
            return (lo + hi) * 0.5;
          })()
        );
        const [, zP, , nzH] = evalRearPlan(s, y);
        return [x, y, zP + nzH * 0.0022];
      },
      6, 1,
      {
        outwardHintFn: () => [0, 0.25, -0.96],
        uvFn: (u, v) => [lerp(0.51, 0.99, u), lerp(0.46, 0.04, v)],
      },
    );
    addSingleTris(parts.badgeDecal, centuryWord);
  }
}

// ============================================================================
// 14. Build-Time Procedural `@napi-rs/canvas` Textures
// ============================================================================
function buildJdmPlatePng() {
  const W = 512, H = 256;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');
  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, '#f7f8f4');
  bg.addColorStop(0.5, '#f0f2ec');
  bg.addColorStop(1, '#e6e9e2');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  ctx.strokeStyle = '#c5cbc2';
  ctx.lineWidth = 10;
  ctx.strokeRect(10, 10, W - 20, H - 20);
  ctx.strokeStyle = '#124e28';
  ctx.lineWidth = 3;
  ctx.strokeRect(15, 15, W - 30, H - 30);

  for (const [bx, r] of [[92, 11], [W - 92, 9]]) {
    ctx.beginPath();
    ctx.arc(bx, 42, r, 0, Math.PI * 2);
    ctx.fillStyle = bx < 200 ? '#c4ccd0' : '#9ca4aa';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#5e666c';
    ctx.stroke();
  }

  ctx.fillStyle = '#0b4a24';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = 'bold 52px "Hiragino Sans", "PingFang SC", "Noto Sans JP", sans-serif';
  ctx.fillText('品川 300', W * 0.51, 56);
  ctx.font = 'bold 54px "Hiragino Sans", "PingFang SC", "Noto Sans JP", sans-serif';
  ctx.fillText('ゆ', 66, 168);
  ctx.font = 'bold 116px "Helvetica Neue", "Arial", sans-serif';
  ctx.fillText('19-97', W * 0.56, 172);
  return canvas.toBuffer('image/png');
}

function buildCenturyBadgesPng() {
  const W = 512, H = 256;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, W, H);

  // Top-Left Quadrant [0..256, 0..128]: Intricate Imperial Gold Phoenix (`鳳凰`) Medallion
  ctx.save();
  const cx = 128, cy = 64;
  ctx.beginPath();
  ctx.arc(cx, cy, 54, 0, Math.PI * 2);
  ctx.fillStyle = '#0c0e13';
  ctx.fill();
  ctx.lineWidth = 5;
  ctx.strokeStyle = '#e5e9f0';
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(cx, cy, 46, 0, Math.PI * 2);
  ctx.lineWidth = 2;
  ctx.strokeStyle = '#d8a838';
  ctx.stroke();

  // Spread-wing Gold Phoenix (`鳳凰`) vector crest
  const goldGrad = ctx.createLinearGradient(cx - 40, cy - 36, cx + 40, cy + 36);
  goldGrad.addColorStop(0, '#ffe694');
  goldGrad.addColorStop(0.5, '#e6b43c');
  goldGrad.addColorStop(1, '#b88218');
  ctx.fillStyle = goldGrad;
  ctx.strokeStyle = '#fff0b8';
  ctx.lineWidth = 1.5;

  // Symmetric 7-feather spread wings
  for (const sgn of [-1, 1]) {
    for (let f = 0; f < 6; f++) {
      const a = (-0.25 + f * 0.24);
      const r1 = 38 - f * 2.5;
      ctx.beginPath();
      ctx.moveTo(cx + sgn * 5, cy + 4);
      ctx.quadraticCurveTo(cx + sgn * (18 + f * 3), cy - 16 + f * 5, cx + sgn * Math.cos(a) * r1, cy - Math.sin(a) * r1 - 6 + f * 5);
      ctx.quadraticCurveTo(cx + sgn * 16, cy + 2 + f * 3, cx + sgn * 5, cy + 8);
      ctx.fill();
    }
  }
  // Phoenix body, crown & 3 tail plumes
  ctx.beginPath();
  ctx.ellipse(cx, cy + 2, 7, 17, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(cx, cy - 19, 5.5, 0, Math.PI * 2);
  ctx.fill();
  for (const dx of [-10, 0, 10]) {
    ctx.beginPath();
    ctx.moveTo(cx + dx * 0.4, cy + 16);
    ctx.lineTo(cx + dx, cy + 38);
    ctx.lineTo(cx + dx * 0.2, cy + 34);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();

  // Top-Right Quadrant [256..512, 0..128]: Spaced Chrome Serif `C E N T U R Y` Trunk Wordmark
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = 'bold 28px "Times New Roman", "Georgia", serif';
  ctx.strokeStyle = 'rgba(10, 14, 20, 0.85)';
  ctx.lineWidth = 4;
  ctx.strokeText('C E N T U R Y', 384, 64);
  ctx.fillStyle = '#f2f6fc';
  ctx.fillText('C E N T U R Y', 384, 64);
  ctx.restore();

  // Bottom-Right Quadrant [256..512, 128..256]: Gold & Chrome `V 1 2` Fender Script
  ctx.save();
  ctx.fillStyle = 'rgba(14, 17, 22, 0.88)';
  ctx.fillRect(284, 158, 200, 68);
  ctx.strokeStyle = '#d8dee8';
  ctx.lineWidth = 3;
  ctx.strokeRect(284, 158, 200, 68);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = 'italic bold 42px "Times New Roman", "Georgia", serif';
  ctx.fillStyle = '#eab842';
  ctx.fillText('V 1 2', 384, 193);
  ctx.restore();

  return canvas.toBuffer('image/png');
}

function buildGlassFritPng() {
  const W = 256, H = 256;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(W, H);
  const d = img.data;
  for (let y = 0; y < H; y++) {
    const v = y / (H - 1);
    const isRear = v > 0.50;
    const wireWave = isRear ? Math.abs(Math.sin((v - 0.52) * 16 * Math.PI)) : 1.0;
    const onWire = isRear && wireWave < 0.055;
    for (let x = 0; x < W; x++) {
      const u = x / (W - 1);
      let frit = 1.0 - smoothstep(0.24, 0.40, u);
      if (u > 0.22 && u < 0.42) {
        const gx = (x % 4) - 1.5, gy = (y % 4) - 1.5;
        if (Math.hypot(gx, gy) < (1.0 - (u - 0.22) / 0.20) * 2.0) frit = Math.max(frit, 0.90);
      }
      // Subtle VIP privacy dark-bronze/neutral tint on Century glass
      let r = lerp(14, 9, frit);
      let g = lerp(19, 11, frit);
      let b = lerp(25, 13, frit);
      let a = lerp(0.54, 0.98, frit);
      if (onWire && frit < 0.5) {
        r = 52; g = 38; b = 28; a = Math.max(a, 0.64);
      }
      const idx = (y * W + x) * 4;
      d[idx] = Math.round(r); d[idx + 1] = Math.round(g); d[idx + 2] = Math.round(b); d[idx + 3] = Math.round(a * 255);
    }
  }
  ctx.putImageData(img, 0, 0);
  return canvas.toBuffer('image/png');
}

function buildTireTexturesPng() {
  const W = 256, H = 256;
  const cNorm = createCanvas(W, H), ctxN = cNorm.getContext('2d'), imgN = ctxN.createImageData(W, H);
  const cMR = createCanvas(W, H), ctxM = cMR.getContext('2d'), imgM = ctxM.createImageData(W, H);
  const hf = new Float32Array(W * H);
  for (let y = 0; y < H; y++) {
    const dc = Math.abs(y / (H - 1) - 0.5);
    for (let x = 0; x < W; x++) {
      const u = x / W;
      let h = 1.0;
      if (dc < 0.16) {
        const rain1 = Math.exp(-Math.pow((dc - 0.036) / 0.010, 2));
        const rain2 = Math.exp(-Math.pow((dc - 0.098) / 0.011, 2));
        const sipes = Math.exp(-Math.pow((((u * 2 + dc * 1.4) % 1) - 0.5) / 0.08, 2)) * smoothstep(0.02, 0.06, dc);
        h = 1.0 - 0.76 * Math.max(rain1, rain2, sipes * 0.65);
      } else if (dc < 0.23) {
        h = 1.0 - 0.40 * Math.exp(-Math.pow((u - 0.5) / 0.09, 2)) * smoothstep(0.23, 0.16, dc);
      } else {
        h = 0.93 + 0.025 * Math.sin(dc * 150);
      }
      hf[y * W + x] = h;
    }
  }
  for (let y = 0; y < H; y++) {
    const dc = Math.abs(y / (H - 1) - 0.5);
    for (let x = 0; x < W; x++) {
      const hL = hf[y * W + ((x - 1 + W) % W)], hR = hf[y * W + ((x + 1) % W)];
      const hD = hf[Math.max(0, y - 1) * W + x], hU = hf[Math.min(H - 1, y + 1) * W + x];
      const dx = (hL - hR) * 1.7, dy = (hD - hU) * 1.7, nz = 1.0;
      const nl = Math.hypot(dx, dy, nz) || 1;
      const idx = (y * W + x) * 4;
      imgN.data[idx] = Math.round(((dx / nl) * 0.5 + 0.5) * 255);
      imgN.data[idx + 1] = Math.round(((dy / nl) * 0.5 + 0.5) * 255);
      imgN.data[idx + 2] = Math.round(((nz / nl) * 0.5 + 0.5) * 255);
      imgN.data[idx + 3] = 255;
      const rough = dc < 0.18 ? lerp(0.92, 0.70, hf[y * W + x]) : 0.78;
      imgM.data[idx] = 255; imgM.data[idx + 1] = Math.round(rough * 255); imgM.data[idx + 2] = 0; imgM.data[idx + 3] = 255;
    }
  }
  ctxN.putImageData(imgN, 0, 0); ctxM.putImageData(imgM, 0, 0);
  return { normalPng: cNorm.toBuffer('image/png'), mrPng: cMR.toBuffer('image/png') };
}

// ============================================================================
// 15. Assemble Hierarchical Multi-Material GLB (`Kamui Eternal Black` Clearcoat)
// ============================================================================
const doc = new Document();
const buffer = doc.createBuffer();
const scene = doc.createScene('ToyotaCenturyGZG50CAD');
const clearcoatExt = doc.createExtension(KHRMaterialsClearcoat);

const plateTex = doc.createTexture('jp_plate_shinagawa').setMimeType('image/png').setImage(buildJdmPlatePng());
const badgeTex = doc.createTexture('century_badges').setMimeType('image/png').setImage(buildCenturyBadgesPng());
const fritTex = doc.createTexture('century_glass_frit').setMimeType('image/png').setImage(buildGlassFritPng());
const { normalPng: tireNormBytes, mrPng: tireMrBytes } = buildTireTexturesPng();
const tireNormTex = doc.createTexture('century_tire_normal').setMimeType('image/png').setImage(tireNormBytes);
const tireMrTex = doc.createTexture('century_tire_mr').setMimeType('image/png').setImage(tireMrBytes);

const matConfigs = {
  // Kamui Eternal Black (202): 7-coat hand-wet-sanded piano-black mirror lacquer!
  body:          { color: [0.022, 0.025, 0.032, 1], roughness: 0.11, metallic: 0.16, clearcoat: 1.0, clearcoatRoughness: 0.026 },
  // Polished Chrome & Brushed Stainless Bumper / Lower Rocker Brightwork
  lowerCladding: { color: [0.76, 0.79, 0.83, 1], roughness: 0.14, metallic: 0.88, clearcoat: 0.85, clearcoatRoughness: 0.04 },
  glass:         { color: [0.84, 0.90, 0.96, 1.0], roughness: 0.04, metallic: 0.12, alphaMode: 'BLEND', doubleSided: true, baseTex: fritTex, clearcoat: 1.0, clearcoatRoughness: 0.022 },
  trimBlack:     { color: [0.045, 0.048, 0.054, 1], roughness: 0.48, metallic: 0.05 },
  undercarriage: { color: [0.024, 0.026, 0.030, 1], roughness: 0.90, metallic: 0.00 },
  wheelTire:     { color: [0.048, 0.050, 0.055, 1], roughness: 1.00, metallic: 0.00, normalTex: tireNormTex, normalScale: 0.55, mrTex: tireMrTex },
  wheelRim:      { color: [0.82, 0.84, 0.88, 1], roughness: 0.18, metallic: 0.82, clearcoat: 0.75, clearcoatRoughness: 0.05 },
  headlamp:      { color: [0.98, 0.96, 0.90, 1], roughness: 0.07, metallic: 0.14, emissive: [0.16, 0.15, 0.12] },
  taillamp:      { color: [0.84, 0.018, 0.024, 1], roughness: 0.07, metallic: 0.14, clearcoat: 1.0, clearcoatRoughness: 0.03, emissive: [0.22, 0.008, 0.008] },
  amber:         { color: [0.93, 0.36, 0.016, 1], roughness: 0.09, metallic: 0.08, clearcoat: 0.95, clearcoatRoughness: 0.035, emissive: [0.13, 0.042, 0.004] },
  silver:        { color: [0.90, 0.92, 0.95, 1], roughness: 0.09, metallic: 0.95, clearcoat: 0.60, clearcoatRoughness: 0.03 },
  gold:          { color: [0.92, 0.73, 0.24, 1], roughness: 0.16, metallic: 0.92 },
  mirrorGlass:   { color: [0.93, 0.95, 0.98, 1], roughness: 0.025, metallic: 1.00 },
  clearLens:     { color: [0.92, 0.96, 1.00, 0.18], roughness: 0.03, metallic: 0.06, alphaMode: 'BLEND', clearcoat: 1.0, clearcoatRoughness: 0.02 },
  plateBacking:  { color: [0.04, 0.044, 0.050, 1], roughness: 0.48, metallic: 0.08 },
  plateFace:     { color: [0.98, 0.98, 0.97, 1], roughness: 0.32, metallic: 0.08, baseTex: plateTex, clearcoat: 0.35, clearcoatRoughness: 0.12 },
  badgeDecal:    { color: [1.0, 1.0, 1.0, 1], roughness: 0.20, metallic: 0.35, alphaMode: 'BLEND', baseTex: badgeTex },
};

const materials = {};
for (const [name, cfg] of Object.entries(matConfigs)) {
  const mat = doc.createMaterial(name)
    .setBaseColorFactor(cfg.color)
    .setRoughnessFactor(cfg.roughness)
    .setMetallicFactor(cfg.metallic);
  if (cfg.alphaMode) mat.setAlphaMode(cfg.alphaMode);
  if (cfg.doubleSided) mat.setDoubleSided(true);
  if (cfg.emissive) mat.setEmissiveFactor(cfg.emissive);
  if (cfg.baseTex) mat.setBaseColorTexture(cfg.baseTex);
  if (cfg.normalTex) {
    mat.setNormalTexture(cfg.normalTex);
    if (cfg.normalScale !== undefined) mat.setNormalScale(cfg.normalScale);
  }
  if (cfg.mrTex) mat.setMetallicRoughnessTexture(cfg.mrTex);
  if (cfg.clearcoat) {
    const cc = clearcoatExt.createClearcoat()
      .setClearcoatFactor(cfg.clearcoat)
      .setClearcoatRoughnessFactor(cfg.clearcoatRoughness ?? 0.04);
    mat.setExtension('KHR_materials_clearcoat', cc);
  }
  materials[name] = mat;
}

let totalVerts = 0, totalTris = 0;

function attachGroupMeshes(parentNode, groupName, grp) {
  for (const [matName, pm] of Object.entries(grp.meshes)) {
    if (pm.idx.length === 0) continue;
    const vCnt = pm.pos.length / 3, tCnt = pm.idx.length / 3;
    totalVerts += vCnt; totalTris += tCnt;
    const tag = groupName === 'Chassis' ? matName : `${groupName}_${matName}`;
    const pAcc = doc.createAccessor(`${tag}_pos`).setType('VEC3').setArray(new Float32Array(pm.pos)).setBuffer(buffer);
    const nAcc = doc.createAccessor(`${tag}_norm`).setType('VEC3').setArray(new Float32Array(pm.norm)).setBuffer(buffer);
    const uvAcc = doc.createAccessor(`${tag}_uv`).setType('VEC2').setArray(new Float32Array(pm.uv)).setBuffer(buffer);
    const cAcc = doc.createAccessor(`${tag}_col`).setType('VEC3').setArray(new Float32Array(pm.col)).setBuffer(buffer);
    const iAcc = doc.createAccessor(`${tag}_idx`).setType('SCALAR').setArray(vCnt > 65535 ? new Uint32Array(pm.idx) : new Uint16Array(pm.idx)).setBuffer(buffer);
    const prim = doc.createPrimitive()
      .setAttribute('POSITION', pAcc)
      .setAttribute('NORMAL', nAcc)
      .setAttribute('TEXCOORD_0', uvAcc)
      .setAttribute('COLOR_0', cAcc)
      .setIndices(iAcc)
      .setMaterial(materials[matName]);
    parentNode.addChild(doc.createNode(tag).setMesh(doc.createMesh(tag).addPrimitive(prim)));
  }
}

const chassisNode = doc.createNode('Chassis').setTranslation([0, 0, 0]);
attachGroupMeshes(chassisNode, 'Chassis', chassisGrp);
scene.addChild(chassisNode);

for (const [wName, wGrp] of Object.entries(wheelGroups)) {
  const wNode = doc.createNode(wName).setTranslation(wGrp.origin);
  attachGroupMeshes(wNode, wName, wGrp);
  scene.addChild(wNode);
}

const io = new NodeIO()
  .registerExtensions([EXTMeshoptCompression, KHRMeshQuantization, KHRMaterialsClearcoat])
  .registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });

await doc.transform(meshopt({ encoder: MeshoptEncoder, level: 'medium' }));

const outViewerGlb = path.join(REPO, 'model_viewer/assets/vehicles/toyota_century_clean.glb');
const outLocalGlb = path.join(__dirname, 'out/toyota_century_clean.glb');
fs.mkdirSync(path.dirname(outLocalGlb), { recursive: true });

const glbBytes = await io.writeBinary(doc);
fs.writeFileSync(outViewerGlb, glbBytes);
fs.writeFileSync(outLocalGlb, glbBytes);
console.log(`Wrote ${outViewerGlb}: ${(glbBytes.byteLength / 1024).toFixed(1)} KB (${totalVerts.toLocaleString()} verts, ${totalTris.toLocaleString()} tris)`);
