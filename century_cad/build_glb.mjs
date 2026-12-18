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
//    100% Structured Parametric CAD (5 Primitives, Zero SDF Voxelization,
//    Smooth Circular-Arc Coachwork & Authentic 4-Lamp-Per-Side Rear Bar):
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

// Master longitudinal panel seam coordinates (calibrated 1:1 to GZG50 4-view blueprint & orthogonal side profile)
const Z_SEAM_FRONT_ARCH = 2.075;
const Z_DOOR_FRONT = 1.035;
const Z_DOOR_MID = -0.055;
const Z_DOOR_REAR_TOP = -1.232;
const Z_DOOR_REAR_BOT = -0.935;
const Z_SEAM_REAR_ARCH = -1.775;

const Y_CLAD_SPLIT = 0.288;
const Y_ROCKER_CHROME_TOP = 0.304;

// Curved plan-view parting lines matching GZG50 Top Blueprint & Sleek Parallel Untwisted A-Pillar (`WS_FOOT_X = 0.824`)
const WS_FOOT_X = 0.8240;
const HOOD_COWL_X = 0.8060;
const xHoodSideAt = (z) => lerp(HOOD_COWL_X, 0.738, clamp((z - 1.06) / (2.54 - 1.06), 0, 1));
const xTrunkSideAt = (z) => lerp(0.758, 0.724, clamp((-1.64 - z) / (2.54 - 1.64), 0, 1));
const zHoodRearAt = (x) => 1.148 - 0.056 * Math.pow(clamp(Math.abs(x) / HOOD_COWL_X, 0, 1), 2.0);
const FRONT_SC = 0.68;
const S_F_HL_WRAP = 0.704;
const S_F_TURN_WRAP = 0.722;
const Z_NOSE_CORNER = 2.466;
function zNoseHeaderAt(x) {
  const ax = Math.abs(x);
  const ySill = yFenderSeamAt(Z_NOSE_CORNER);
  if (ax <= 1e-6) return evalFrontPlan(0.0, ySill)[1];
  const xMax = xSillAt(Z_NOSE_CORNER);
  if (ax >= xMax - 1e-6) return Z_NOSE_CORNER;
  let lo = 0.0, hi = FRONT_SC;
  for (let it = 0; it < 20; it++) {
    const mid = 0.5 * (lo + hi);
    if (evalFrontPlan(mid, ySill)[0] < ax) lo = mid; else hi = mid;
  }
  return evalFrontPlan(0.5 * (lo + hi), ySill)[1];
}
const zWsBaseAt = (x) => 1.116 - 0.056 * Math.pow(clamp(Math.abs(x) / WS_FOOT_X, 0, 1), 2.0);
const yWsBaseEdgeAt = (x) => 0.965 + 0.013 * (1.0 - Math.pow(clamp(Math.abs(x) / WS_FOOT_X, 0, 1), 2.0));

// Panoramic wrap-around rear backlight footprint (`RW_FOOT_X = 0.822 m`, symmetrical with `WS_FOOT_X = 0.824 m`)
// bowing +88 mm forward into the rounded C-pillar turn so the rear glass & chrome emerge right at the C-pillar bend!
const RW_FOOT_X = 0.8220;
const Z_CPILLAR_OUT_FOOT = -1.568;
const zRearGlassBaseAt = (x) => -1.688 + 0.088 * Math.pow(clamp(Math.abs(x) / RW_FOOT_X, 0, 1), 2.0);
const REAR_SC = 0.68;
const S_R_WRAP = 0.704;
const Z_TAIL_CORNER = -2.468;
function zTailHeaderAt(x) {
  const ax = Math.abs(x);
  if (ax <= 1e-6) return -2.536;
  const ySill = yFenderSeamAt(Z_TAIL_CORNER);
  const xMax = xSillAt(Z_TAIL_CORNER);
  if (ax >= xMax - 1e-6) return Z_TAIL_CORNER;
  let lo = 0.0, hi = REAR_SC;
  for (let it = 0; it < 20; it++) {
    const mid = 0.5 * (lo + hi);
    if (evalRearPlan(mid, ySill)[0] < ax) lo = mid; else hi = mid;
  }
  return evalRearPlan(0.5 * (lo + hi), ySill)[1];
}

// Curved rear VIP door trailing shutline curving concentrically (~52 mm dogleg) around the circular rear wheel arch
function zRearDoorSeamAt(y) {
  const f = clamp((y - 0.340) / (0.976 - 0.340), 0, 1);
  return lerp(Z_DOOR_REAR_BOT, Z_DOOR_REAR_TOP, Math.pow(f, 1.32));
}

// Master 1:1 Side-View Beltline (~66% of 1.475 m overall height -> 2.04:1 Door-to-Glass ratio)
function yBeltAt(z) {
  if (z >= 1.055) {
    const t = clamp((z - 1.055) / (2.542 - 1.055), 0, 1);
    return 0.962 - 0.042 * t - 0.080 * Math.pow(t, 1.72);
  }
  if (z >= -1.655) {
    const t = (1.055 - z) / (1.055 - (-1.655));
    return 0.962 + 0.016 * smoothstep(0.0, 1.0, t);
  }
  const t = clamp((-1.655 - z) / (2.536 - 1.655), 0, 1);
  return 0.978 - 0.028 * t - 0.050 * Math.pow(t, 1.62);
}

// Smooth G^1 outer fender/quarter crown drop giving a true R~80 mm circular shoulder arc into hood & trunk!
function crownDropAt(z) {
  if (z > Z_DOOR_FRONT) {
    return 0.044 * smoothstep(Z_DOOR_FRONT, 1.520, z);
  }
  if (z < Z_CPILLAR_OUT_FOOT) {
    return 0.030 * smoothstep(Z_CPILLAR_OUT_FOOT, -1.990, z);
  }
  return 0.0;
}
function yFenderSeamAt(z) {
  return yBeltAt(z) - crownDropAt(z);
}

// Plan-view mid-body half-width (0.928 m cabin -> 0.939 m over wheel-arch swell + 0.006 m 3D chrome lip = 0.945 m = 1,890 mm)
function xBaseAt(z) {
  const noseTaper = 0.038 * Math.pow(clamp((z - WHEEL_Z_F) / 0.94, 0, 1), 1.75);
  const tailTaper = 0.036 * Math.pow(clamp((WHEEL_Z_R - z) / 1.20, 0, 1), 1.75);
  return 0.928 - noseTaper - tailTaper;
}

function shoulderInwardAt(z) {
  const fFront = smoothstep(1.15, 2.50, z);
  const fRear = smoothstep(-1.65, -2.50, z);
  return 0.048 - 0.010 * fFront - 0.008 * fRear;
}

function archFlareAt(z, y) {
  const yB = yBeltAt(z);
  const spanF = z <= WHEEL_Z_F
    ? Math.exp(-Math.pow((WHEEL_Z_F - z) / 0.52, 2.0))
    : Math.max(0.0, 1.0 - 0.84 * Math.pow(clamp((z - WHEEL_Z_F) / 0.90, 0, 1), 1.65));
  const spanR = z >= WHEEL_Z_R
    ? Math.exp(-Math.pow((z - WHEEL_Z_R) / 0.56, 2.0))
    : Math.max(0.0, 1.0 - 0.82 * Math.pow(clamp((WHEEL_Z_R - z) / 1.14, 0, 1), 1.65));
  const uUp = clamp((y - Y_ROCKER_CHROME_TOP) / Math.max(0.08, yB - Y_ROCKER_CHROME_TOP), 0, 1);
  const topBevel = 1.0 - Math.pow(clamp((uUp - 0.56) / 0.44, 0, 1), 1.85);
  const lowFade = smoothstep(0.18, 0.28, y);
  return (0.011 * spanF + 0.011 * spanR) * lowFade * topBevel;
}

// Plump, Smooth Circular-Arc Class-A GZG50 Bodyside Cross-Section xSide(z, y):
//   - Referenced to C^1-continuous `yBeltAt(z)` so fender-to-door seams match 100% in position & normal!
//   - Zero sharp `_waistRawFold` crease: gentle +6.5 mm mid-door barrel convexity flowing into a
//     wide, continuous R~85 mm circular-arc upper luxury shoulder roll!
function evalSideX(z, y) {
  const yB = yBeltAt(z);
  const base = xBaseAt(z);
  const flare = archFlareAt(z, y);

  const spanUp = Math.max(0.08, yB - Y_ROCKER_CHROME_TOP);
  const uUp = clamp((y - Y_ROCKER_CHROME_TOP) / spanUp, 0, 1);

  const barrel = 0.0065 * Math.sin(Math.PI * Math.pow(uUp, 0.82));
  const rt = clamp((uUp - 0.50) / 0.50, 0, 1);
  const rollNorm = 0.08 * uUp + 0.92 * Math.pow(rt, 2.15);
  const shoulderRoll = -shoulderInwardAt(z) * rollNorm;

  const tLow = clamp((Y_ROCKER_CHROME_TOP - y) / (Y_ROCKER_CHROME_TOP - 0.195), 0, 1);
  const lowTuck = -0.036 * Math.pow(tLow, 1.55);

  return base + flare + barrel + shoulderRoll + lowTuck;
}

// Exact outer X at the cabin beltline (`yBeltAt(z)`) and at the fender crown seam (`yFenderSeamAt(z)`)
function xBeltAt(z) {
  return evalSideX(z, yBeltAt(z));
}
function xSillAt(z) {
  return evalSideX(z, yFenderSeamAt(z));
}

function evalSideNormal(z, y) {
  const dz = 0.0024;
  const yB = yBeltAt(z);
  const yLo = Math.max(0.185, y - 0.0020);
  const yHi = Math.min(yB, y + 0.0020);
  const dxdz = (evalSideX(z + dz, y) - evalSideX(z - dz, y)) / (2 * dz);
  const dxdy = yHi > yLo + 1e-5 ? (evalSideX(z, yHi) - evalSideX(z, yLo)) / (yHi - yLo) : 0;
  const nl = Math.hypot(1.0, -dxdy, -dxdz) || 1;
  return [1.0 / nl, -dxdy / nl, -dxdz / nl];
}

// Convex 2D Cubic Bezier Quarter-Oval Shoulder Arch guaranteeing exact G^1 tangent continuity
// between horizontal hood/trunk (`u = 0`, slope `s0`) and curved bodyside (`u = 1`, normal `[nx1, ny1]`)!
// Uses exact ray-intersection handle lengths strictly along `T0` and `-T1` (never clamping off-tangent!).
function evalG1ShoulderArch2D(x0, y0, s0, x1, y1, nx1, ny1, u) {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const chord = Math.max(1e-4, Math.hypot(dx, dy));
  const l0 = Math.hypot(1.0, s0) || 1;
  const t0x = 1.0 / l0, t0y = s0 / l0;
  const l1 = Math.hypot(nx1, ny1) || 1;
  // Outward/downward tangent strictly orthogonal to bodyside normal `[nx1, ny1]`
  const t1x = ny1 / l1, t1y = -nx1 / l1;

  // Solve `P0 + d0 * T0 = P1 - d1 * T1` -> `d0 * T0 + d1 * T1 = P1 - P0`
  const det = t0x * t1y - t0y * t1x;
  let d0 = 0.45 * chord;
  let d1 = 0.30 * chord;
  if (Math.abs(det) > 1e-5) {
    const r0 = (dx * t1y - dy * t1x) / det;
    const r1 = (t0x * dy - t0y * dx) / det;
    d0 = clamp(r0, 0.14 * chord, 0.92 * chord);
    d1 = clamp(r1, 0.12 * chord, 0.76 * chord);
  }
  const k = 0.58; // circular/elliptical kappa
  const kd0 = k * d0;
  const maxKd1 = -t1y > 0.05 ? Math.max(0.004, (Math.max(0.0, y0 - y1) + 0.0020) / (-t1y)) : k * d1;
  const kd1 = Math.min(k * d1, maxKd1);
  const p1x = x0 + t0x * kd0, p1y = y0 + t0y * kd0;
  const p2x = x1 - t1x * kd1, p2y = y1 - t1y * kd1;
  const mu = 1.0 - u;
  const x = mu * mu * mu * x0 + 3 * mu * mu * u * p1x + 3 * mu * u * u * p2x + u * u * u * x1;
  const y = mu * mu * mu * y0 + 3 * mu * mu * u * p1y + 3 * mu * u * u * p2y + u * u * u * y1;
  return [x, y];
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

  return clamp(hFactor * downFactor * archAO * mult, 0.18, 1.0);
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

// Surface-Normal-Guided Conformal 3D Automotive Chrome Moulding Builder:
//   Sweeps a 5-vertex flat-crowned chamfered OEM chrome ribbon strictly oriented by the local
//   analytical surface normal `n`, completely eliminating 360-deg round-pipe dark shading, Frenet
//   corner twists, and step-shadows between window frames, B-pillar sashes, and opera bars.
function buildConformalChromeRibbonTris(
  stations,
  { halfW = 0.0065, proudH = 0.0024, sinkH = -0.0008, closed = false, capEnds = true, aoMult = 1.0 } = {},
) {
  const N = stations.length;
  if (N < 2) return [];
  const prof = [
    [-1.00, sinkH,          -0.58, 0.88],
    [-0.76, proudH * 0.91,  -0.17, 0.99],
    [ 0.00, proudH,          0.00, 1.00],
    [+0.76, proudH * 0.91,  +0.17, 0.99],
    [+1.00, sinkH,          +0.58, 0.88],
  ];
  const K = prof.length;
  const rings = [];
  const tangents = [];

  for (let i = 0; i < N; i++) {
    const cur = stations[i];
    let [nx, ny, nz] = cur.n;
    const nl = Math.hypot(nx, ny, nz) || 1;
    nx /= nl; ny /= nl; nz /= nl;

    const hasPrev = closed || i > 0;
    const hasNext = closed || i < N - 1;
    const pPrev = hasPrev ? stations[(i - 1 + N) % N].p : null;
    const pNext = hasNext ? stations[(i + 1) % N].p : null;

    const projUnitTan = (a, b) => {
      let tx = b[0] - a[0], ty = b[1] - a[1], tz = b[2] - a[2];
      const d = tx * nx + ty * ny + tz * nz;
      tx -= d * nx; ty -= d * ny; tz -= d * nz;
      const l = Math.hypot(tx, ty, tz) || 1;
      return [tx / l, ty / l, tz / l];
    };

    const tIn = pPrev ? projUnitTan(pPrev, cur.p) : null;
    const tOut = pNext ? projUnitTan(cur.p, pNext) : null;
    const tAvg = tIn && tOut
      ? [tIn[0] + tOut[0], tIn[1] + tOut[1], tIn[2] + tOut[2]]
      : (tOut || tIn);
    const tl = Math.hypot(tAvg[0], tAvg[1], tAvg[2]) || 1;
    const tx = tAvg[0] / tl, ty = tAvg[1] / tl, tz = tAvg[2] / tl;
    tangents.push([tx, ty, tz]);

    let bx, by, bz, mitreScale = 1.0;
    if (cur.bDir) {
      let [dx, dy, dz] = cur.bDir;
      const dN = dx * nx + dy * ny + dz * nz;
      dx -= dN * nx; dy -= dN * ny; dz -= dN * nz;
      const bl = Math.hypot(dx, dy, dz) || 1;
      bx = dx / bl; by = dy / bl; bz = dz / bl;
      const pxB = ny * tz - nz * ty, pyB = nz * tx - nx * tz, pzB = nx * ty - ny * tx;
      const cosSkew = Math.abs(bx * pxB + by * pyB + bz * pzB);
      mitreScale = 1.0 / clamp(cosSkew, 0.42, 1.0);
    } else {
      bx = ny * tz - nz * ty;
      by = nz * tx - nx * tz;
      bz = nx * ty - ny * tx;
      const bl = Math.hypot(bx, by, bz) || 1;
      bx /= bl; by /= bl; bz /= bl;
      if (tIn && tOut) {
        const bOutX = ny * tOut[2] - nz * tOut[1];
        const bOutY = nz * tOut[0] - nx * tOut[2];
        const bOutZ = nx * tOut[1] - ny * tOut[0];
        const bOutL = Math.hypot(bOutX, bOutY, bOutZ) || 1;
        const cosHalf = (bx * bOutX + by * bOutY + bz * bOutZ) / bOutL;
        mitreScale = 1.0 / clamp(Math.abs(cosHalf), 0.62, 1.0);
      }
    }

    const hw = (cur.halfW ?? halfW) * mitreScale;
    const ph = cur.proudH ?? proudH;
    const hScale = proudH > 1e-6 ? ph / proudH : 1.0;
    const ring = [];
    for (let k = 0; k < K; k++) {
      const [latF, rawH, tilt, aoW] = prof[k];
      const h = rawH > 0 ? rawH * hScale : rawH;
      const vx = cur.p[0] + bx * (latF * hw) + nx * h;
      const vy = cur.p[1] + by * (latF * hw) + ny * h;
      const vz = cur.p[2] + bz * (latF * hw) + nz * h;
      const cN = Math.sqrt(Math.max(0.1, 1.0 - tilt * tilt));
      const vnx = nx * cN + bx * tilt;
      const vny = ny * cN + by * tilt;
      const vnz = nz * cN + bz * tilt;
      const vnl = Math.hypot(vnx, vny, vnz) || 1;
      ring.push([vx, vy, vz, vnx / vnl, vny / vnl, vnz / vnl, i / Math.max(1, N - 1), k / (K - 1), aoMult * aoW]);
    }
    rings.push(ring);
  }

  const tris = [];
  const segCount = closed ? N : N - 1;
  for (let i = 0; i < segCount; i++) {
    const j = (i + 1) % N;
    for (let k = 0; k < K - 1; k++) {
      const a = rings[i][k], b = rings[j][k], c = rings[j][k + 1], d = rings[i][k + 1];
      tris.push([a, b, c], [a, c, d]);
    }
  }
  if (capEnds && !closed) {
    const tS = tangents[0], tE = tangents[N - 1];
    const n0 = stations[0].n, nE = stations[N - 1].n;
    const nl0 = Math.hypot(n0[0], n0[1], n0[2]) || 1;
    const nlE = Math.hypot(nE[0], nE[1], nE[2]) || 1;
    const p0 = stations[0].p, pE = stations[N - 1].p;
    const cS = [p0[0] + (n0[0] / nl0) * sinkH, p0[1] + (n0[1] / nl0) * sinkH, p0[2] + (n0[2] / nl0) * sinkH, -tS[0], -tS[1], -tS[2], 0, 0.5, aoMult * 0.90];
    const cE = [pE[0] + (nE[0] / nlE) * sinkH, pE[1] + (nE[1] / nlE) * sinkH, pE[2] + (nE[2] / nlE) * sinkH, tE[0], tE[1], tE[2], 1, 0.5, aoMult * 0.90];
    for (let k = 0; k < K - 1; k++) {
      tris.push([cS, rings[0][k], rings[0][k + 1]], [cE, rings[N - 1][k + 1], rings[N - 1][k]]);
    }
  }
  return tris;
}

// Smooth quadratic-Bezier 3D corner rounder for polyline loops (eliminates miter spikes on chrome window trims!)
function roundPolylineCorners3D(pts, cornerIndices, radius = 0.036, arcSegs = 5) {
  const cornerSet = new Set(cornerIndices);
  const out = [];
  for (let i = 0; i < pts.length; i++) {
    if (!cornerSet.has(i) || i === 0 || i === pts.length - 1) {
      out.push(pts[i]);
      continue;
    }
    const pPrev = pts[i - 1], pCur = pts[i], pNext = pts[i + 1];
    const vAx = pPrev[0] - pCur[0], vAy = pPrev[1] - pCur[1], vAz = pPrev[2] - pCur[2];
    const vBx = pNext[0] - pCur[0], vBy = pNext[1] - pCur[1], vBz = pNext[2] - pCur[2];
    const lA = Math.hypot(vAx, vAy, vAz) || 1;
    const lB = Math.hypot(vBx, vBy, vBz) || 1;
    const dA = Math.min(radius, 0.45 * lA);
    const dB = Math.min(radius, 0.45 * lB);
    const A = [pCur[0] + (vAx / lA) * dA, pCur[1] + (vAy / lA) * dA, pCur[2] + (vAz / lA) * dA];
    const B = [pCur[0] + (vBx / lB) * dB, pCur[1] + (vBy / lB) * dB, pCur[2] + (vBz / lB) * dB];
    for (let k = 0; k <= arcSegs; k++) {
      const w = k / arcSegs, mw = 1 - w;
      out.push([
        mw * mw * A[0] + 2 * mw * w * pCur[0] + w * w * B[0],
        mw * mw * A[1] + 2 * mw * w * pCur[1] + w * w * B[1],
        mw * mw * A[2] + 2 * mw * w * pCur[2] + w * w * B[2],
      ]);
    }
  }
  return out;
}

// Exact Circular-Arc Inset for Rounded-Rectangle / Rounded-Trapezoid Domains:
//   Maps any structured `[0, 1] x [0, 1]` quad grid onto a true circular-arc rounded contour!
function circularCornerInset(y, y0, y1, rBot, rTop) {
  if (rBot > 1e-5 && y < y0 + rBot) {
    const d = (y0 + rBot) - y;
    return rBot - Math.sqrt(Math.max(0, rBot * rBot - d * d));
  }
  if (rTop > 1e-5 && y > y1 - rTop) {
    const d = y - (y1 - rTop);
    return rTop - Math.sqrt(Math.max(0, rTop * rTop - d * d));
  }
  return 0.0;
}

const ROUND_V_KNOTS = [0.0, 0.022, 0.075, 0.16, 0.32, 0.50, 0.68, 0.84, 0.925, 0.978, 1.0];
const BACKPLATE_V_KNOTS = [0.0, 0.06, 0.20, 0.50, 0.80, 0.94, 1.0];

// Conformal O-Grid / Half-Symmetric U-Grid Collar & Smooth 6-Step-Per-Corner Rounded 3D Bezel Builder:
//   - Preserves EVERY original `grid[iu][iv]` boundary vertex verbatim on `outerChain` (`0.000 mm` T-junction error!).
//   - Allocates `3 + 3 = 6` dedicated `15 deg` circular-arc segments to EVERY `90 deg` corner (`0 -> 45 deg` before
//     the exact grid corner vertex, `45 -> 90 deg` after it) so wide grilles & tail-light bars never chamfer corners
//     and every `45 deg` arc midpoint connects radially to its exact outer grid corner!
function emitConformalRoundedOpening({
  grid, iu0, iu1, iv0, iv1,
  halfSym = false,
  collarPart,
  lipPart,
  cavPart,
  evalSurfByParam, // (param, y) => [x, y, z, nx, ny, nz]
  paramInAtY,      // (y) => inner X or S
  paramOutAtY,     // (y) => outer X or S
  y0, y1,
  rIn = 0.020,     // radius in parameter units (meters if param is X, or S-units if param is S)
  rOut = 0.020,
  rYIn = null,     // optional vertical radius override when param is S
  rYOut = null,
  lipProud = 0.0025,
  lipWidth = 0.006,
  lipDepth = 0.006,
  cavDepth = 0.032,
  emitBackplate = true,
  collarAo = 1.0,
}) {
  const ryI = rYIn ?? rIn;
  const ryO = rYOut ?? rOut;

  const lerpVert = (a, b, f) => {
    const nx = lerp(a[3], b[3], f), ny = lerp(a[4], b[4], f), nz = lerp(a[5], b[5], f);
    const nl = Math.hypot(nx, ny, nz) || 1;
    return [lerp(a[0], b[0], f), lerp(a[1], b[1], f), lerp(a[2], b[2], f), nx / nl, ny / nl, nz / nl];
  };

  // Exact C^1-tangent rounded trapezoid geometry helpers for any `insetScale >= 0`
  const geomParams = (insetScale) => {
    const yLo = y0 + insetScale, yHi = y1 - insetScale;
    const rO = Math.max(0.002, rOut - insetScale * 0.65);
    const ryOv = Math.max(0.002, ryO - insetScale * 0.65);
    const rI = halfSym ? 0.0 : Math.max(0.002, rIn - insetScale * 0.65);
    const ryIv = halfSym ? 0.0 : Math.max(0.002, ryI - insetScale * 0.65);
    return { yLo, yHi, rO, ryOv, rI, ryIv };
  };

  const evalCornerOB = (ang, ins) => {
    const { yLo, rO, ryOv } = geomParams(ins);
    const y = (yLo + ryOv) + Math.sin(ang) * ryOv;
    return [(paramOutAtY(y) - ins) - rO + Math.cos(ang) * rO, y];
  };
  const evalCornerOT = (ang, ins) => {
    const { yHi, rO, ryOv } = geomParams(ins);
    const y = (yHi - ryOv) + Math.sin(ang) * ryOv;
    return [(paramOutAtY(y) - ins) - rO + Math.cos(ang) * rO, y];
  };
  const evalCornerIT = (ang, ins) => {
    const { yHi, rI, ryIv } = geomParams(ins);
    const y = (yHi - ryIv) + Math.sin(ang) * ryIv;
    return [(paramInAtY(y) + ins) + rI + Math.cos(ang) * rI, y];
  };
  const evalCornerIB = (ang, ins) => {
    const { yLo, rI, ryIv } = geomParams(ins);
    const y = (yLo + ryIv) + Math.sin(ang) * ryIv;
    return [(paramInAtY(y) + ins) + rI + Math.cos(ang) * rI, y];
  };

  const strBot = (w, ins) => {
    const { yLo, rO, rI } = geomParams(ins);
    const pStart = halfSym ? 0.0 : (paramInAtY(yLo) + ins + rI);
    const pEnd = (paramOutAtY(yLo) - ins) - rO;
    return [lerp(pStart, pEnd, w), yLo];
  };
  const strRight = (w, ins) => {
    const { yLo, yHi, ryOv } = geomParams(ins);
    const y = lerp(yLo + ryOv, yHi - ryOv, w);
    return [paramOutAtY(y) - ins, y];
  };
  const strTop = (w, ins) => {
    const { yHi, rO, rI } = geomParams(ins);
    const pStart = (paramOutAtY(yHi) - ins) - rO;
    const pEnd = halfSym ? 0.0 : (paramInAtY(yHi) + ins + rI);
    return [lerp(pStart, pEnd, w), yHi];
  };
  const strLeft = (w, ins) => {
    const { yLo, yHi, ryIv } = geomParams(ins);
    const y = lerp(yHi - ryIv, yLo + ryIv, w);
    return [paramInAtY(y) + ins, y];
  };

  const outerChain = [];
  const innerEvalFns = [];
  const pushPair = (gA, gB, fEdge, fnIn) => {
    outerChain.push(lerpVert(gA, gB, fEdge));
    innerEvalFns.push(fnIn);
  };

  // Project a 3D point onto polyline `edgeVerts` (`cum[0..K]`) and return the arc-length `d` of its closest point
  const projectArcOnEdge = (edgeVerts, cum, pt) => {
    let bestD2 = Infinity, bestArc = 0;
    for (let m = 0; m < edgeVerts.length - 1; m++) {
      const a = edgeVerts[m], b = edgeVerts[m + 1];
      const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2];
      const len2 = dx * dx + dy * dy + dz * dz;
      const t = len2 > 1e-12 ? clamp(((pt[0] - a[0]) * dx + (pt[1] - a[1]) * dy + (pt[2] - a[2]) * dz) / len2, 0, 1) : 0;
      const px = a[0] + t * dx - pt[0], py = a[1] + t * dy - pt[1], pz = a[2] + t * dz - pt[2];
      const d2 = px * px + py * py + pz * pz;
      if (d2 < bestD2) {
        bestD2 = d2;
        bestArc = lerp(cum[m], cum[m + 1], t);
      }
    }
    return bestArc;
  };

  // Emit one boundary side (`edgeVerts = [G_0 .. G_K]`, `K >= 1`) preserving every `G_m` verbatim and aligning
  // inner rounded-opening stations by true 3D polyline arc-length so uneven grid spacing never shears the collar!
  const emitSide = (edgeVerts, hasStartArc, hasEndArc, arcStart2ndHalf, straightFn, arcEnd1stHalf, includeEnd) => {
    const K = edgeVerts.length - 1;
    const cum = new Float64Array(K + 1);
    for (let m = 0; m < K; m++) {
      const a = edgeVerts[m], b = edgeVerts[m + 1];
      cum[m + 1] = cum[m] + Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    }
    const totalLen = Math.max(1e-6, cum[K]);
    const pStr0 = evalSurfByParam(...straightFn(0.0, 0.0));
    const pStr1 = evalSurfByParam(...straightFn(1.0, 0.0));
    const d0 = hasStartArc ? clamp(projectArcOnEdge(edgeVerts, cum, pStr0), 0.04 * totalLen, 0.46 * totalLen) : 0.0;
    const d1 = hasEndArc
      ? clamp(projectArcOnEdge(edgeVerts, cum, pStr1), Math.max(d0 + 0.04 * totalLen, 0.54 * totalLen), 0.96 * totalLen)
      : totalLen;

    // Collect mandatory outer-grid knots `cum[0..K-1]` (exact `m, f=0`) plus 3-step corner arc stations & midpoints on wide spans
    const mandatory = [];
    for (let m = 0; m < K; m++) {
      mandatory.push({ d: cum[m], m, f: 0.0, isKnot: true });
      const segLen = cum[m + 1] - cum[m];
      if (segLen > 0.052) {
        const nMid = Math.min(3, Math.ceil(segLen / 0.052));
        for (let s = 1; s < nMid; s++) mandatory.push({ d: lerp(cum[m], cum[m + 1], s / nMid), m, f: s / nMid, isKnot: false });
      }
    }
    const extraArcDs = [];
    if (hasStartArc) extraArcDs.push(d0 / 3, (2 * d0) / 3, d0);
    if (hasEndArc) extraArcDs.push(d1, lerp(d1, totalLen, 1 / 3), lerp(d1, totalLen, 2 / 3));
    if (!hasStartArc && !hasEndArc) extraArcDs.push(totalLen * 0.5);

    for (const dTarget of extraArcDs) {
      if (dTarget <= 1e-5 || dTarget >= totalLen - 1e-5) continue;
      if (mandatory.some((s) => Math.abs(s.d - dTarget) < 0.0018)) continue;
      let m = 0;
      while (m < K - 1 && cum[m + 1] < dTarget) m++;
      const span = Math.max(1e-9, cum[m + 1] - cum[m]);
      mandatory.push({ d: dTarget, m, f: clamp((dTarget - cum[m]) / span, 0, 1), isKnot: false });
    }
    mandatory.sort((a, b) => a.d - b.d);

    const innerFnForArc = (d) => {
      if (hasStartArc && d < d0 - 1e-7) {
        const wA = clamp(d / Math.max(1e-6, d0), 0, 1);
        return (ins) => arcStart2ndHalf(wA, ins);
      }
      if (hasEndArc && d > d1 + 1e-7) {
        const wA = clamp((d - d1) / Math.max(1e-6, totalLen - d1), 0, 1);
        return (ins) => arcEnd1stHalf(wA, ins);
      }
      const wS = clamp((d - d0) / Math.max(1e-6, d1 - d0), 0, 1);
      return (ins) => straightFn(wS, ins);
    };

    for (const s of mandatory) {
      pushPair(edgeVerts[s.m], edgeVerts[s.m + 1], s.f, innerFnForArc(s.d));
    }
    if (includeEnd) {
      pushPair(edgeVerts[K - 1], edgeVerts[K], 1.0, hasEndArc ? (ins) => arcEnd1stHalf(1.0, ins) : (ins) => straightFn(1.0, ins));
    }
  };

  const botEdge = Array.from({ length: iu1 - iu0 + 1 }, (_, k) => grid[iu0 + k][iv0]);
  const rightEdge = Array.from({ length: iv1 - iv0 + 1 }, (_, k) => grid[iu1][iv0 + k]);
  const topEdge = Array.from({ length: iu1 - iu0 + 1 }, (_, k) => grid[iu1 - k][iv1]);

  // Segment A: Bottom (`iv = iv0`, `iu: iu0 -> iu1`)
  emitSide(
    botEdge,
    !halfSym,
    true,
    (w, ins) => evalCornerIB(lerp(1.25 * Math.PI, 1.50 * Math.PI, w), ins),
    strBot,
    (w, ins) => evalCornerOB(lerp(-0.50 * Math.PI, -0.25 * Math.PI, w), ins),
    false,
  );
  // Segment B: Outer Right (`iu = iu1`, `iv: iv0 -> iv1`)
  emitSide(
    rightEdge,
    true,
    true,
    (w, ins) => evalCornerOB(lerp(-0.25 * Math.PI, 0.0, w), ins),
    strRight,
    (w, ins) => evalCornerOT(lerp(0.0, 0.25 * Math.PI, w), ins),
    false,
  );
  // Segment C: Top (`iv = iv1`, `iu: iu1 -> iu0`)
  emitSide(
    topEdge,
    true,
    !halfSym,
    (w, ins) => evalCornerOT(lerp(0.25 * Math.PI, 0.50 * Math.PI, w), ins),
    strTop,
    (w, ins) => evalCornerIT(lerp(0.50 * Math.PI, 0.75 * Math.PI, w), ins),
    halfSym,
  );
  // Segment D: Inner Left (`iu = iu0`, `iv: iv1 -> iv0`) when closed 4-corner opening
  if (!halfSym) {
    const leftEdge = Array.from({ length: iv1 - iv0 + 1 }, (_, k) => grid[iu0][iv1 - k]);
    emitSide(
      leftEdge,
      true,
      true,
      (w, ins) => evalCornerIT(lerp(0.75 * Math.PI, Math.PI, w), ins),
      strLeft,
      (w, ins) => evalCornerIB(lerp(Math.PI, 1.25 * Math.PI, w), ins),
      false,
    );
    outerChain.push(outerChain[0].slice());
    innerEvalFns.push(innerEvalFns[0]);
  }

  const M = outerChain.length;
  const innerRing0 = [];
  const innerRingCrown = [];
  const innerRingLip = [];
  const innerRingCav = [];

  for (let i = 0; i < M; i++) {
    const [p0, py0] = innerEvalFns[i](0.0);
    const [p1, py1] = innerEvalFns[i](lipWidth * 0.45);
    const [p2, py2] = innerEvalFns[i](lipWidth);
    const s0 = evalSurfByParam(p0, py0);
    const s1 = evalSurfByParam(p1, py1);
    const s2 = evalSurfByParam(p2, py2);
    if (halfSym && Math.abs(p0) < 1e-6) s0[3] = 0;
    if (halfSym && Math.abs(p1) < 1e-6) s1[3] = 0;
    if (halfSym && Math.abs(p2) < 1e-6) s2[3] = 0;

    innerRing0.push(s0);
    innerRingCrown.push([
      s1[0] + s1[3] * lipProud,
      s1[1] + s1[4] * lipProud,
      s1[2] + s1[5] * lipProud,
      s1[3], s1[4], s1[5],
    ]);
    innerRingLip.push([
      s2[0] - s2[3] * lipDepth,
      s2[1] - s2[4] * lipDepth,
      s2[2] - s2[5] * lipDepth,
      s2[3], s2[4], s2[5],
    ]);
    innerRingCav.push([
      s2[0] - s2[3] * cavDepth,
      s2[1] - s2[4] * cavDepth,
      s2[2] - s2[5] * cavDepth,
      s2[3], s2[4], s2[5],
    ]);
  }

  // Emit 2-ring conformal fascia collar (`outerChain -> midRing -> innerRing0`), welding 1:1 to `grid`!
  if (collarPart) {
    const collarTris = [];
    for (let i = 0; i < M - 1; i++) {
      const aO = outerChain[i], bO = outerChain[i + 1];
      const aI = innerRing0[i], bI = innerRing0[i + 1];
      const mkV = (pt) => [pt[0], pt[1], pt[2], pt[3], pt[4], pt[5], 0, 0, collarAo];
      const mkM = (pA, pB) => {
        const nx = 0.5 * (pA[3] + pB[3]), ny = 0.5 * (pA[4] + pB[4]), nz = 0.5 * (pA[5] + pB[5]);
        const nl = Math.hypot(nx, ny, nz) || 1;
        return [0.5 * (pA[0] + pB[0]), 0.5 * (pA[1] + pB[1]), 0.5 * (pA[2] + pB[2]), nx / nl, ny / nl, nz / nl, 0, 0, collarAo];
      };
      const vAO = mkV(aO), vBO = mkV(bO);
      const vAM = mkM(aO, aI), vBM = mkM(bO, bI);
      const vAI = mkV(aI), vBI = mkV(bI);
      collarTris.push([vAO, vBO, vBM], [vAO, vBM, vAM]);
      collarTris.push([vAM, vBM, vBI], [vAM, vBI, vAI]);
    }
    addSymmetricTris(collarPart, collarTris);
  }

  // Emit smooth vertex-normal-averaged 3D rounded torus-lip bezel (`innerRing0 -> innerRingCrown -> innerRingLip`)!
  const emitRingStrip = (part, rA, rB, aoA, aoB) => {
    if (!part) return;
    const Nseg = M - 1;
    const segN = [];
    for (let i = 0; i < Nseg; i++) {
      const p0 = rA[i], p1 = rA[i + 1], p3 = rB[i];
      const e1x = p1[0] - p0[0], e1y = p1[1] - p0[1], e1z = p1[2] - p0[2];
      const e2x = p3[0] - p0[0], e2y = p3[1] - p0[1], e2z = p3[2] - p0[2];
      let fnx = e1y * e2z - e1z * e2y;
      let fny = e1z * e2x - e1x * e2z;
      let fnz = e1x * e2y - e1y * e2x;
      const fl = Math.hypot(fnx, fny, fnz) || 1;
      segN.push([fnx / fl, fny / fl, fnz / fl]);
    }
    const vtxFN = [];
    for (let i = 0; i < M; i++) {
      let nPrev, nNext;
      if (!halfSym) {
        const k = i % Nseg;
        nPrev = segN[(k - 1 + Nseg) % Nseg];
        nNext = segN[k];
      } else {
        nPrev = segN[Math.max(0, i - 1)];
        nNext = segN[Math.min(Nseg - 1, i)];
      }
      let ax = nPrev[0] + nNext[0], ay = nPrev[1] + nNext[1], az = nPrev[2] + nNext[2];
      if (halfSym && (i === 0 || i === M - 1)) ax = 0;
      const al = Math.hypot(ax, ay, az) || 1;
      vtxFN.push([ax / al, ay / al, az / al]);
    }

    const tris = [];
    for (let i = 0; i < Nseg; i++) {
      const p0 = rA[i], p1 = rA[i + 1], p2 = rB[i + 1], p3 = rB[i];
      const bN = (pt, fn, wSurf) => {
        let nx = lerp(fn[0], pt[3], wSurf), ny = lerp(fn[1], pt[4], wSurf), nz = lerp(fn[2], pt[5], wSurf);
        if (halfSym && Math.abs(pt[0]) < 1e-5) nx = 0;
        const nl = Math.hypot(nx, ny, nz) || 1;
        return [nx / nl, ny / nl, nz / nl];
      };
      const n0 = bN(p0, vtxFN[i], 0.45), n1 = bN(p1, vtxFN[i + 1], 0.45);
      const n2 = bN(p2, vtxFN[i + 1], 0.30), n3 = bN(p3, vtxFN[i], 0.30);
      const v0 = [p0[0], p0[1], p0[2], n0[0], n0[1], n0[2], 0, 0, aoA];
      const v1 = [p1[0], p1[1], p1[2], n1[0], n1[1], n1[2], 1, 0, aoA];
      const v2 = [p2[0], p2[1], p2[2], n2[0], n2[1], n2[2], 1, 1, aoB];
      const v3 = [p3[0], p3[1], p3[2], n3[0], n3[1], n3[2], 0, 1, aoB];
      tris.push([v0, v1, v2], [v0, v2, v3]);
    }
    addSymmetricTris(part, tris);
  };

  emitRingStrip(lipPart, innerRing0, innerRingCrown, 0.96, 1.00);
  emitRingStrip(lipPart, innerRingCrown, innerRingLip, 1.00, 0.78);
  emitRingStrip(cavPart, innerRingLip, innerRingCav, 0.45, 0.24);

  // Optional conformal rounded backplate sealing cavity depth
  if (emitBackplate && cavPart) {
    const { tris: backTris } = buildStructuredPatch(
      (u, v) => {
        const y = lerp(y0 + lipWidth, y1 - lipWidth, v);
        const insI = halfSym ? 0 : circularCornerInset(y, y0 + lipWidth, y1 - lipWidth, Math.max(0.002, ryI - lipWidth * 0.65), Math.max(0.002, ryI - lipWidth * 0.65)) * (rIn / Math.max(1e-5, ryI));
        const insO = circularCornerInset(y, y0 + lipWidth, y1 - lipWidth, Math.max(0.002, ryO - lipWidth * 0.65), Math.max(0.002, ryO - lipWidth * 0.65)) * (rOut / Math.max(1e-5, ryO));
        const pLo = halfSym ? 0 : paramInAtY(y) + lipWidth + insI;
        const pHi = paramOutAtY(y) - lipWidth - insO;
        const s = evalSurfByParam(lerp(pLo, pHi, u), y);
        return [s[0] - s[3] * cavDepth, s[1] - s[4] * cavDepth, s[2] - s[5] * cavDepth, s[3], s[4], s[5]];
      },
      5,
      BACKPLATE_V_KNOTS,
      { centerSymX: halfSym, aoFn: () => 0.22 },
    );
    addSymmetricTris(cavPart, backTris);
  }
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

// Shared wrap-around convex A-pillar / seamless roof-parabola cantrail cross-section
function evalArchCrossSection(Pin, Pout, u, wrapWeight = 1.0) {
  const uX = lerp(u, 1.0 - Math.pow(1.0 - u, 1.35), wrapWeight);
  const uZ = lerp(u, Math.pow(u, 1.35), wrapWeight);
  const x = lerp(Pin[0], Pout[0], uX);
  const z = lerp(Pin[2], Pout[2], uZ);
  // When `wrapWeight -> 0` (along roof cantrail), match the roof's smooth quadratic crown (`du = 0` kick at `u = 0`!)
  const yCantrail = lerp(Pin[1], Pout[1], 0.92 * u + 0.08 * u * u);
  const yPillar = lerp(Pin[1], Pout[1], u) + 0.0030 * Math.sin(u * Math.PI);
  const y = lerp(yCantrail, yPillar, wrapWeight);
  return [x, y, z];
}

// ============================================================================
// 5. Structured Coachwork Panel 1: Sculpted V12 Raised-Plateau Hood with
//    Smooth Circular-Arc Front Bullnose Roll (`R ~ 40 mm`), Hood Crest,
//    Recessed Wiper Cowl Trough & Twin RHD Wipers
// ============================================================================
function evalHoodYBase(x, z) {
  const ax = Math.abs(x);
  const xMax = xHoodSideAt(z);
  const yBase = yBeltAt(z) + 0.012 * (1.0 - Math.pow(clamp(ax / xMax, 0, 1), 2.0));
  // Subtle, dignified GZG50 central hood plateau (+15 mm mid-hood, softly rounded side edges!)
  const platHalfW = lerp(0.472, 0.432, clamp((z - 1.06) / (2.52 - 1.06), 0, 1));
  const platMaskX = 1.0 - smoothstep(platHalfW - 0.085, platHalfW + 0.035, ax);
  const noseDrop = 1.0 - 0.72 * smoothstep(2.18, 2.53, z);
  const platAmpZ = lerp(0.008, 0.016, smoothstep(1.06, 2.18, z)) * smoothstep(1.03, 1.18, z) * noseDrop;
  return yBase + platAmpZ * platMaskX;
}

// Constant-curvature circular-arc front bullnose drop (`1 - sqrt(1 - k*t^2)`, zero flat-chamfer stall!)
function evalFrontBullnoseDrop(z, zFront, amp = 0.025, span = 0.082) {
  const t = clamp(1.0 - (zFront - z) / span, 0, 1);
  const circ = (1.0 - Math.sqrt(Math.max(0.0, 1.0 - 0.84 * t * t))) / (1.0 - 0.4);
  return -amp * circ;
}

function evalHoodY(x, z) {
  return evalHoodYBase(x, z) + evalFrontBullnoseDrop(z, zNoseHeaderAt(x), 0.0245, 0.080);
}

{
  const hoodU = [0.0, 0.14, 0.28, 0.42, 0.50, 0.56, 0.62, 0.72, 0.86, 1.0];
  const hoodV = [0.0, 0.09, 0.20, 0.34, 0.50, 0.66, 0.80, 0.90, 0.955, 0.982, 1.0];

  const { tris: hoodTris, grid: hoodGrid } = buildStructuredPatch(
    (u, v) => {
      const zEst = lerp(1.05, 2.54, v);
      const xSide = xHoodSideAt(zEst) - 0.0018;
      const x = u * xSide;
      const zRear = zHoodRearAt(x);
      const zFront = zNoseHeaderAt(x);
      const z = lerp(zRear, zFront, v);
      const xActual = u * (xHoodSideAt(z) - 0.0018);
      return [xActual, evalHoodY(xActual, z), z];
    },
    hoodU,
    hoodV,
    {
      centerSymX: true,
      outwardHintFn: (_u, v) => [0.08, 1.0, v > 0.92 ? 0.65 : 0.12],
      aoFn: () => 1.0,
    },
  );
  addSymmetricTris(parts.body, hoodTris);

  const NU = hoodU.length - 1, NV = hoodV.length - 1;
  emitRolledEdgeFlange(parts.body, Array.from({ length: NU + 1 }, (_, iu) => hoodGrid[iu][0]), 0, -0.009, -0.002);
  emitRolledEdgeFlange(parts.body, Array.from({ length: NV + 1 }, (_, iv) => hoodGrid[NU][iv]), -0.002, -0.009, 0, { flip: true });
  emitRolledEdgeFlange(parts.body, Array.from({ length: NU + 1 }, (_, iu) => hoodGrid[iu][NV]), 0, -0.008, -0.004, { flip: true });

  // Authentic GZG50 Flush Flat-Mounted Hood-Nose Crest Medallion (`z = 2.482`, conformal to curved bullnose!)
  {
    const hz = 2.482;
    const hy = evalHoodY(0, hz);
    const dyDz = (evalHoodY(0, hz + 0.004) - evalHoodY(0, hz - 0.004)) / 0.008;
    const tiltX = -Math.atan(dyDz);
    addSingleTris(parts.silver, buildSuperellipsoidTris({
      cx: 0, cy: hy + 0.0018, cz: hz, rx: 0.015, ry: 0.0022, rz: 0.017,
      ex: 0.60, ey: 0.60, ez: 0.60, rotX: tiltX, latSegs: 5, lonSegs: 14,
    }));
    const dzH = 0.012 * Math.cos(tiltX), dyH = 0.012 * Math.sin(tiltX);
    parts.badgeDecal.addFlatQuad(
      [-0.011, hy + 0.0044 - dyH, hz + dzH],
      [0.011, hy + 0.0044 - dyH, hz + dzH],
      [0.011, hy + 0.0044 + dyH, hz - dzH],
      [-0.011, hy + 0.0044 + dyH, hz - dzH],
      [0.04, 0.46], [0.46, 0.46], [0.46, 0.04], [0.04, 0.04], 0.98,
    );
  }

  // Watertight Sculpted Matte-Black Wiper Cowl Plenum Deck + Twin RHD Wipers
  {
    const { tris: cowlTris } = buildStructuredPatch(
      (u, v) => {
        const x = lerp(-0.844, 0.844, u);
        const xCl = clamp(x, -WS_FOOT_X, WS_FOOT_X);
        const zBack = zWsBaseAt(xCl) - 0.016;
        const zFront = zHoodRearAt(clamp(x, -HOOD_COWL_X, HOOD_COWL_X)) + 0.014;
        const z = lerp(zBack, zFront, v);
        const troughDip = 0.009 * Math.sin(v * Math.PI);
        const y = yWsBaseEdgeAt(xCl) - lerp(0.0025, 0.0085, v) - troughDip;
        return [x, y, z];
      },
      18, [0.0, 0.28, 0.72, 1.0],
      { outwardHintFn: () => [0, 1, 0], aoFn: (_u, v) => lerp(0.42, 0.26, Math.sin(v * Math.PI)) },
    );
    addSingleTris(parts.trimBlack, cowlTris);

    for (const [bx, mx, tx] of [
      [-0.52, -0.16, 0.20],
      [0.10, 0.40, 0.68],
    ]) {
      const p0 = [bx, yWsBaseEdgeAt(bx) - 0.003, zWsBaseAt(bx) + 0.018];
      const p1 = [mx, yWsBaseEdgeAt(mx) + 0.012, zWsBaseAt(mx) + 0.003];
      const p2 = [tx, yWsBaseEdgeAt(tx) + 0.023, zWsBaseAt(tx) - 0.011];
      addSingleTris(
        parts.trimBlack,
        buildSweptTubeTris([p0, p1, p2], (s) => lerp(0.0068, 0.0038, s), { radialSegs: 6, capEnds: true, aoMult: 0.56 }),
      );
    }
  }
}

// ============================================================================
// 6. Structured Coachwork Panel 2: G^1 Circular-Arc Front Fender Crown,
//    Polar-Flared Front & Rear Fenders, 3D Chrome Wheel-Arch Lips,
//    3D Chrome Rocker Trim & JDM Chrome Fender Mirrors
// ============================================================================
const PILLAR_I_FOOT = [WS_FOOT_X, yWsBaseEdgeAt(WS_FOOT_X), zWsBaseAt(WS_FOOT_X)];
const PILLAR_O_FOOT = [xBeltAt(Z_DOOR_FRONT), yBeltAt(Z_DOOR_FRONT), Z_DOOR_FRONT];
const Z_HOOD_CORNER = zHoodRearAt(HOOD_COWL_X);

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

// Exact G^1 Front Fender Shoulder Cross-Section at station `z >= Z_HOOD_CORNER` with unified circular-arc front bullnose roll
function evalFrontCrownPointAtZ(z, u) {
  const xH = xHoodSideAt(z);
  const xIn = xH + 0.0004;
  const yInBase = evalHoodYBase(xH, z);
  const s0 = (evalHoodYBase(xH, z) - evalHoodYBase(xH - 0.008, z)) / 0.008;
  const xOut = xSillAt(z);
  const yOut = yFenderSeamAt(z);
  const [nxS, nyS, nzS] = evalSideNormal(z, yOut);
  const [x, yArch] = evalG1ShoulderArch2D(xIn, yInBase, s0, xOut, yOut, nxS, nyS, u);
  const y = yArch + (1.0 - u * u) * evalFrontBullnoseDrop(z, zNoseHeaderAt(x), 0.0245, 0.080);
  return { x, y, z, nxS, nyS, nzS };
}

// Set back the front fender crown seam (`v = 1.0`) by ~22 mm along the circular bullnose curve so both
// `fCrownGrid` and `fGrid` (`iv = 17..20`) share the exact same G^2 radius of curvature (`R ~ 58 mm`)!
function zFrontCrownEndAt(x, u) {
  const setback = (0.005 + 0.0185 * smoothstep(0.0, 0.16, u)) * (1.0 - u * u);
  return zNoseHeaderAt(x) - setback;
}

function evalFrontCrownPatchPos(u, v) {
  if (v < 0.09) {
    const f = v / 0.09;
    const sf = smoothstep(0.0, 1.0, f);
    const [x0, y0, z0] = evalArchCrossSection(PILLAR_I_FOOT, PILLAR_O_FOOT, u, 1.0);
    const c1 = evalFrontCrownPointAtZ(Z_HOOD_CORNER, u);
    // Strictly monotonic +Z transition (`z0 = 1.060..1.035 -> Z_HOOD_CORNER = 1.092`) with C^1 smooth outer seam weld!
    const z = lerp(z0, c1.z, f);
    const ySill = yFenderSeamAt(z);
    const [nxS, nyS, nzS] = evalSideNormal(z, ySill);
    if (u > 0.999) return [xSillAt(z), ySill, z, nxS, nyS, nzS];
    const cZ = evalFrontCrownPointAtZ(z, u);
    const x = lerp(x0, cZ.x, sf);
    const y = lerp(y0, cZ.y, sf);
    return [x, y, z, nxS, nyS, nzS];
  }
  const f = (v - 0.09) / 0.91;
  let z = lerp(Z_HOOD_CORNER, Z_NOSE_CORNER, f);
  let c = evalFrontCrownPointAtZ(z, u);
  z = lerp(Z_HOOD_CORNER, zFrontCrownEndAt(c.x, u), f);
  c = evalFrontCrownPointAtZ(z, u);
  z = lerp(Z_HOOD_CORNER, zFrontCrownEndAt(c.x, u), f);
  c = evalFrontCrownPointAtZ(z, u);
  return [c.x, c.y, z, c.nxS, c.nyS, c.nzS];
}

function evalFrontCrownPatchPtAndNormal(u, v) {
  const p = evalFrontCrownPatchPos(u, v);
  if (u >= 0.999 && v >= 0.05) {
    return [p[0], p[1], p[2], p[3], p[4], p[5]];
  }
  const u0 = Math.max(0.0, u - 0.0015), u1 = Math.min(1.0, u + 0.0015);
  const v0 = Math.max(0.0, v - 0.0006), v1 = Math.min(1.0, v + 0.0006);
  const pU0 = evalFrontCrownPatchPos(u0, v);
  const pU1 = evalFrontCrownPatchPos(u1, v);
  const pV0 = evalFrontCrownPatchPos(u, v0);
  const pV1 = evalFrontCrownPatchPos(u, v1);
  const ux = pU1[0] - pU0[0], uy = pU1[1] - pU0[1], uz = pU1[2] - pU0[2];
  const vx = pV1[0] - pV0[0], vy = pV1[1] - pV0[1], vz = pV1[2] - pV0[2];
  // Outward normal on +X front fender crown: dP/dv (+Z/-Y) x dP/du (+X/-Y) -> (+X, +Y, +Z)
  let nx = vy * uz - vz * uy;
  let ny = vz * ux - vx * uz;
  let nz = vx * uy - vy * ux;
  if (ny < 0) { nx = -nx; ny = -ny; nz = -nz; }
  const nl = Math.hypot(nx, ny, nz) || 1;
  nx /= nl; ny /= nl; nz /= nl;
  const wSide = smoothstep(0.86, 1.0, u) * smoothstep(0.03, 0.09, v);
  if (wSide > 0) {
    nx = lerp(nx, p[3], wSide);
    ny = lerp(ny, p[4], wSide);
    nz = lerp(nz, p[5], wSide);
    const nl2 = Math.hypot(nx, ny, nz) || 1;
    nx /= nl2; ny /= nl2; nz /= nl2;
  }
  return [p[0], p[1], p[2], nx, ny, nz];
}

{
  // 6A. One-Piece G^1 Circular-Arc Front Fender Top Crown Strip (co-vertex & co-normal welded to front nose & flank!)
  const crownU = [0.0, 0.20, 0.40, 0.58, 0.74, 0.86, 0.94, 1.0];
  const crownFlankVs = [1.00, 0.885, 0.795, S_F_TURN_WRAP, S_F_HL_WRAP].map((sF) => {
    const zF = lerp(Z_NOSE_CORNER, Z_SEAM_FRONT_ARCH, (sF - FRONT_SC) / (1.0 - FRONT_SC));
    return 0.09 + 0.91 * ((zF - Z_HOOD_CORNER) / (Z_NOSE_CORNER - Z_HOOD_CORNER));
  });
  const crownV = [
    0.0, 0.04, 0.09, 0.22, 0.38, 0.56,
    crownFlankVs[0], crownFlankVs[1], crownFlankVs[2], 0.950, crownFlankVs[3], crownFlankVs[4], 0.991, 1.0,
  ];
  const { tris: fCrownTris, grid: fCrownGrid } = buildStructuredPatch(
    (u, v) => evalFrontCrownPatchPtAndNormal(u, v),
    crownU,
    crownV,
    { aoFn: () => 1.0 },
  );
  addSymmetricTris(parts.body, fCrownTris);
  // Start hood-side rolled flange at `iv = 2` (`v = 0.09 = Z_HOOD_CORNER`), tucking -8 mm inward under the hood lip so zero grazing pinholes occur!
  emitRolledEdgeFlange(parts.body, Array.from({ length: crownV.length - 2 }, (_, k) => fCrownGrid[0][k + 2]), -0.008, -0.009, 0, { aoOuter: 0.68, aoInner: 0.16, flip: true });

  // 6B. Polar-Flared Front & Rear Wheel-Arch Fenders (dense upper vKnots for silky circular shoulder normals!)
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
    frontEdgeYs = null, rearEdgeYs = null,
  }) {
    const N_LIP = 30;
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

    const R_BODY_IN = ARCH_R + 0.013;
    const edgeF = [0.0, 0.22, 0.44, 0.64, 0.80, 0.91, 1.0];
    let zTopFront = zFrontAtY(0.976);
    for (let it = 0; it < 4; it++) zTopFront = zFrontAtY(yFenderSeamAt(zTopFront));
    let zTopRear = zRearAtY(0.965);
    for (let it = 0; it < 4; it++) zTopRear = zRearAtY(yFenderSeamAt(zTopRear));
    const yTopFront = yFenderSeamAt(zTopFront);
    const yTopRear = yFenderSeamAt(zTopRear);

    const fYs = frontEdgeYs ?? edgeF.map((f) => lerp(ySplitFront, yTopFront, f));
    const rYs = rearEdgeYs ?? Array.from({ length: 7 }, (_, k) => lerp(yTopRear, ySplitRear, 1.0 - edgeF[6 - k]));
    const NF = fYs.length - 1;
    const NT = 12;
    const NR = rYs.length - 1;
    const NU = NF + NT + NR;

    const outerBoundary = [];
    const archFracs = [];
    for (let iu = 0; iu <= NU; iu++) {
      let zB, yB, aFrac;
      if (iu <= NF) {
        yB = fYs[iu];
        zB = zFrontAtY(yB);
        aFrac = 0.25 * clamp((yB - ySplitFront) / Math.max(1e-4, yTopFront - ySplitFront), 0, 1);
      } else if (iu <= NF + NT) {
        const f = (iu - NF) / NT;
        zB = lerp(zTopFront, zTopRear, f);
        yB = yFenderSeamAt(zB);
        aFrac = lerp(0.25, 0.75, f);
      } else {
        yB = rYs[iu - (NF + NT)];
        zB = zRearAtY(yB);
        aFrac = lerp(0.75, 1.00, clamp((yTopRear - yB) / Math.max(1e-4, yTopRear - ySplitRear), 0, 1));
      }
      outerBoundary.push([zB, yB]);
      archFracs.push(aFrac);
    }

    const thStart = Math.asin(clamp((ySplitFront - WHEEL_Y) / R_BODY_IN, -0.55, 0.55));
    const thEnd = Math.PI - Math.asin(clamp((ySplitRear - WHEEL_Y) / R_BODY_IN, -0.55, 0.55));
    const innerArch = [];
    for (let iu = 0; iu <= NU; iu++) {
      const th = lerp(thStart, thEnd, archFracs[iu]);
      innerArch.push([wz + Math.cos(th) * R_BODY_IN, WHEEL_Y + Math.sin(th) * R_BODY_IN]);
    }

    const vKnots = [0.0, 0.15, 0.32, 0.48, 0.62, 0.74, 0.84, 0.92, 1.0];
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

    if (isRearQuarter) {
      // Full rear-door shutline flange (`iu 0..NF`), plus lower bumper-to-quarter split flange (`y <= 0.626`)!
      emitRolledEdgeFlange(parts.body, Array.from({ length: NF + 1 }, (_, k) => grid[k][vKnots.length - 1]), -0.013, 0, 0, { aoOuter: 0.76, aoInner: 0.22 });
      const lowVertsR = [];
      for (let k = NF + NT; k <= NU; k++) {
        if (outerBoundary[k][1] <= 0.627) lowVertsR.push(grid[k][vKnots.length - 1]);
      }
      if (lowVertsR.length >= 2) emitRolledEdgeFlange(parts.body, lowVertsR, -0.013, -0.006, 0, { aoOuter: 0.76, aoInner: 0.22 });
    } else {
      // Lower bumper-to-fender split flange (`y <= 0.577`), plus full front-door shutline flange (`iu NF+NT..NU`)!
      const lowVertsF = [];
      for (let k = 0; k <= NF; k++) {
        if (outerBoundary[k][1] <= 0.577) lowVertsF.push(grid[k][vKnots.length - 1]);
      }
      if (lowVertsF.length >= 2) emitRolledEdgeFlange(parts.body, lowVertsF, -0.013, -0.006, 0, { aoOuter: 0.76, aoInner: 0.22 });
      emitRolledEdgeFlange(parts.body, Array.from({ length: NR + 1 }, (_, k) => grid[NF + NT + k][vKnots.length - 1]), -0.013, -0.008, 0.0008, { aoOuter: 0.76, aoInner: 0.22 });
    }
    emitRolledEdgeFlange(parts.body, Array.from({ length: vKnots.length }, (_, iv) => grid[0][iv]), -0.010, -0.001, 0, { aoOuter: 0.74, aoInner: 0.24 });
    emitRolledEdgeFlange(parts.body, Array.from({ length: vKnots.length }, (_, iv) => grid[NU][iv]), -0.010, -0.001, 0, { aoOuter: 0.74, aoInner: 0.24, flip: true });
  }

  const R_SKIRT_IN = ARCH_R + 0.013;
  const zArchPlus = (wz, y) => wz + Math.sqrt(Math.max(1e-4, R_SKIRT_IN * R_SKIRT_IN - Math.pow(y - WHEEL_Y, 2)));
  const zArchMinus = (wz, y) => wz - Math.sqrt(Math.max(1e-4, R_SKIRT_IN * R_SKIRT_IN - Math.pow(y - WHEEL_Y, 2)));

  const yTopFrontSeam = yFenderSeamAt(Z_SEAM_FRONT_ARCH);
  buildCenturyFlaredFender({
    wz: WHEEL_Z_F,
    zFrontAtY: () => Z_SEAM_FRONT_ARCH,
    zRearAtY: () => Z_DOOR_FRONT + 0.0012,
    ySplitFront: 0.442,
    ySplitRear: 0.296,
    yLipFront: 0.202,
    yLipRear: 0.196,
    isRearQuarter: false,
    frontEdgeYs: [
      0.442, 0.468, 0.494, 0.522, 0.542, 0.560, 0.576,
      0.588, 0.690, 0.792, 0.814,
      lerp(0.814, yTopFrontSeam, 0.5), yTopFrontSeam,
    ],
  });
  // Unified Metallic Silver-Grey Lower Two-Tone Fender Skirt all the way down to bottom sill (`y in [0.202, 0.442]`)
  emitHorizontalCladdingSkirt({
    part: parts.lowerCladding,
    z0AtY: (y) => zArchPlus(WHEEL_Z_F, y),
    z1AtY: () => Z_SEAM_FRONT_ARCH,
    yKnots: [0.202, 0.252, 0.304, 0.346, 0.376, 0.408, 0.436, 0.442],
    flangeZ1: true,
    flangeTop: true,
    underReturn: true,
  });
  emitHorizontalCladdingSkirt({
    z0AtY: () => Z_DOOR_FRONT + 0.0012,
    z1AtY: (y) => zArchMinus(WHEEL_Z_F, y),
    yKnots: [0.196, 0.232, 0.264, Y_CLAD_SPLIT],
    flangeZ0: true,
  });

  const yTopRearSeam = yFenderSeamAt(Z_SEAM_REAR_ARCH);
  buildCenturyFlaredFender({
    wz: WHEEL_Z_R,
    zFrontAtY: (y) => zRearDoorSeamAt(y) - 0.0012,
    zRearAtY: () => Z_SEAM_REAR_ARCH,
    ySplitFront: 0.296,
    ySplitRear: 0.422,
    yLipFront: 0.196,
    yLipRear: 0.212,
    isRearQuarter: true,
    rearEdgeYs: [
      ...[0.866, 0.856, 0.840, 0.816, 0.786].map((yr) => lerp(0.754, yTopRearSeam, (yr - 0.754) / (0.866 - 0.754))),
      0.754, 0.690, 0.626, 0.608, 0.578, 0.540, 0.500, 0.460, 0.422,
    ],
  });
  emitHorizontalCladdingSkirt({
    z0AtY: (y) => zArchPlus(WHEEL_Z_R, y),
    z1AtY: (y) => zRearDoorSeamAt(y) - 0.0012,
    yKnots: [0.196, 0.232, 0.264, Y_CLAD_SPLIT],
    flangeZ1: true,
  });
  // Unified Metallic Silver-Grey Lower Two-Tone Rear Quarter Skirt all the way down to bottom sill (`y in [0.212, 0.422]`)
  emitHorizontalCladdingSkirt({
    part: parts.lowerCladding,
    z0AtY: () => Z_SEAM_REAR_ARCH,
    z1AtY: (y) => zArchMinus(WHEEL_Z_R, y),
    yKnots: [0.212, 0.248, 0.282, 0.312, 0.348, 0.382, 0.415, 0.422],
    flangeZ0: true,
    flangeTop: true,
    underReturn: true,
  });

  emitChromeRockerMoulding(Z_DOOR_FRONT + 0.0015, WHEEL_Z_F - ARCH_R - 0.006, { taperZ0: 0.003, taperZ1: 0.012, midSegs: 3 });
  emitChromeRockerMoulding(WHEEL_Z_R + ARCH_R + 0.006, Z_DOOR_REAR_BOT - 0.0015, { taperZ0: 0.010, taperZ1: 0.003, midSegs: 2 });

  // `V12` Fender Script Decal behind front wheel arch (`z in [+1.115, +1.205], y in [0.334, 0.362]`)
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

  // 6C. Signature JDM Fender-Mounted Chrome Wing Mirrors (`フェンダーミラー`, `z = +1.675, x = +-0.778`)
  {
    const mz = 1.675;
    const cMir = evalFrontCrownPointAtZ(mz, 0.34);
    const mxBase = cMir.x;
    const myBase = cMir.y;

    addSymmetricTris(parts.trimBlack, buildSuperellipsoidTris({
      cx: mxBase, cy: myBase + 0.002, cz: mz, rx: 0.016, ry: 0.005, rz: 0.028, ex: 0.65, ey: 0.55, ez: 0.65, latSegs: 5, lonSegs: 12, aoMult: 0.55,
    }));
    addSymmetricTris(parts.silver, buildSuperellipsoidTris({
      cx: mxBase + 0.002, cy: myBase + 0.008, cz: mz - 0.002, rx: 0.013, ry: 0.007, rz: 0.022, ex: 0.65, ey: 0.65, ez: 0.65, latSegs: 5, lonSegs: 12,
    }));

    addSymmetricTris(parts.silver, buildSweptTubeTris([
      [mxBase + 0.003, myBase + 0.011, mz - 0.002],
      [mxBase + 0.020, myBase + 0.045, mz - 0.010],
      [mxBase + 0.044, myBase + 0.075, mz - 0.018],
    ], (s) => lerp(0.0095, 0.0075, s), { radialSegs: 8, capEnds: true }));

    const hcx = mxBase + 0.066, hcy = myBase + 0.087, hcz = mz - 0.024, hRot = -0.16;
    addSymmetricTris(parts.silver, buildSuperellipsoidTris({
      cx: hcx, cy: hcy, cz: hcz, rx: 0.064, ry: 0.043, rz: 0.036,
      ex: 0.58, ey: 0.58, ez: 0.62, rotY: hRot, clipMinZ: -0.015, latSegs: 8, lonSegs: 16,
    }));
    const mrPts = [];
    for (let i = 0; i < 14; i++) {
      const a = (i / 14) * Math.PI * 2;
      const lx = Math.sign(Math.cos(a)) * Math.pow(Math.abs(Math.cos(a)), 0.70) * 0.054;
      const ly = Math.sign(Math.sin(a)) * Math.pow(Math.abs(Math.sin(a)), 0.70) * 0.035;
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
    for (let i = 0; i < 14; i++) mGlass.push([mrC, mrPts[i], mrPts[(i + 1) % 14]]);
    addSymmetricTris(parts.mirrorGlass, mGlass);
  }
}

// ============================================================================
// 7. Structured Coachwork Panel 3: Four Independent Smooth-Shoulder VIP Doors,
//    Satin-Silver Lower Cladding, 3D Chrome Rocker Trim & 4 Rounded Chrome Handles
// ============================================================================
{
  function buildStructuredVIPDoor({ zRearAtY, zFrontAtY, handleZ0, handleZ1 }) {
    const uKnots = [0.0, 0.18, 0.36, 0.54, 0.72, 0.88, 1.0];
    // Dense upper sampling across `[0.52..1.0]` so the R~85 mm circular shoulder roll is silky smooth!
    const tUpper = [0.0, 0.20, 0.40, 0.56, 0.68, 0.78, 0.86, 0.93, 1.0];

    const { tris: upTris, grid: upGrid } = buildStructuredPatch(
      (u, tY) => {
        const yApprox = lerp(Y_ROCKER_CHROME_TOP, 0.970, tY);
        const z0 = zRearAtY(yApprox), z1 = zFrontAtY(yApprox);
        const z = lerp(z0, z1, u);
        const y = lerp(Y_ROCKER_CHROME_TOP, yBeltAt(z), tY);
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
    emitRolledEdgeFlange(parts.body, Array.from({ length: NVU + 1 }, (_, iv) => upGrid[0][iv]), -0.012, -0.008, 0.0008, { aoOuter: 0.72, aoInner: 0.22 });
    emitRolledEdgeFlange(parts.body, Array.from({ length: NVU + 1 }, (_, iv) => upGrid[NU][iv]), -0.012, -0.008, -0.0008, { aoOuter: 0.72, aoInner: 0.22 });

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

    emitChromeRockerMoulding(zRearAtY(0.296) + 0.001, zFrontAtY(0.296) - 0.001, { taperZ0: 0.0038, taperZ1: 0.0038, midSegs: 5 });

    // Rounded-Corner Sculpted 3D Chrome VIP Door Handle (`y in [0.824, 0.864]`, `R = 8 mm` rounded escutcheon)
    {
      const y0 = 0.824, y1 = 0.864;
      const rH = 0.008;
      const { tris: hEscutcheon } = buildStructuredPatch(
        (u, v) => {
          const y = lerp(y0, y1, v);
          const ins = circularCornerInset(y, y0, y1, rH, rH);
          const z = lerp(handleZ0 + ins, handleZ1 - ins, u);
          const [nx, ny, nz] = evalSideNormal(z, y);
          const x = evalSideX(z, y);
          const dEdge = Math.min(u, 1 - u, v, 1 - v);
          const rim = dEdge < 0.18 ? lerp(0.0006, 0.0026, dEdge / 0.18) : lerp(0.0026, 0.0006, smoothstep(0.18, 0.34, dEdge));
          return [x + nx * rim, y + ny * rim, z + nz * rim];
        },
        [0, 0.14, 0.32, 0.5, 0.68, 0.86, 1],
        [0, 0.08, 0.24, 0.5, 0.76, 0.92, 1],
        { outwardHintFn: () => [0.95, 0.3, 0], aoFn: (u, v) => (Math.min(u, 1 - u, v, 1 - v) < 0.24 ? 0.98 : 0.42) },
      );
      addSymmetricTris(parts.silver, hEscutcheon);

      const gripPts = [];
      for (let k = 0; k <= 8; k++) {
        const f = k / 8;
        const z = lerp(handleZ0 + 0.016, handleZ1 - 0.020, f);
        const y = (y0 + y1) * 0.5 + 0.001;
        const [nx, ny, nz] = evalSideNormal(z, y);
        const x = evalSideX(z, y);
        const arch = 0.0018 + 0.0096 * Math.sin(f * Math.PI);
        gripPts.push([x + nx * arch, y + ny * arch, z + nz * arch]);
      }
      addSymmetricTris(parts.silver, buildSweptTubeTris(gripPts, 0.0052, { radialSegs: 7, capEnds: true }));
    }
  }

  buildStructuredVIPDoor({
    zRearAtY: () => Z_DOOR_MID + 0.0024,
    zFrontAtY: () => Z_DOOR_FRONT - 0.0024,
    handleZ0: 0.015,
    handleZ1: 0.168,
  });

  buildStructuredVIPDoor({
    zRearAtY: (y) => zRearDoorSeamAt(y) + 0.0024,
    zFrontAtY: () => Z_DOOR_MID - 0.0024,
    handleZ0: -1.115,
    handleZ1: -0.962,
  });
}

// ============================================================================
// 8. Structured Coachwork Panel 4: Formal Imperial Greenhouse, Rounded Window
//    Corners, 48 mm Crowned Roof, Flush C-Pillar Gold Phoenix Medallion,
//    G^1 Circular-Arc Rear Quarter Crown & Bullnose Trunk Decklid
// ============================================================================
function evalTrunkY(x, z) {
  const ax = Math.abs(x);
  const xMax = xTrunkSideAt(z);
  const u = clamp(ax / xMax, 0, 1);
  const yCenter = yBeltAt(z) + 0.018;
  const yEdge = yBeltAt(z) + 0.002;
  const yBase = lerp(yCenter, yEdge, Math.pow(u, 1.85));

  // Smooth circular-arc rear trunk bullnose roll (`R ~ 50 mm` over final 78 mm before `zTailHeaderAt(x)`)!
  const zRear = zTailHeaderAt(x);
  const tBull = clamp(1.0 - (z - zRear) / 0.078, 0, 1);
  const bullDrop = -0.036 * Math.pow(tBull, 2.15);
  return yBase + bullDrop;
}

function evalTrunkSurfNormal(x, z) {
  const ax = Math.abs(x);
  const sgn = x < 0 ? -1 : 1;
  const dx = 0.002;
  const xLo = Math.max(0, ax - dx), xHi = Math.min(xTrunkSideAt(z), ax + dx);
  const dydx = xHi > xLo + 1e-5 ? sgn * (evalTrunkY(xHi, z) - evalTrunkY(xLo, z)) / (xHi - xLo) : 0.0;
  const zRear = zTailHeaderAt(x);
  const zLo = Math.max(zRear, z - 0.002), zHi = z + 0.002;
  const dydz = (evalTrunkY(ax, zHi) - evalTrunkY(ax, zLo)) / Math.max(1e-5, zHi - zLo);
  const nx = ax < 1e-5 ? 0 : -dydx;
  const ny = 1.0;
  const nz = -dydz;
  const nl = Math.hypot(nx, ny, nz) || 1;
  return [nx / nl, ny / nl, nz / nl];
}

// Untwisted C-Pillar Rear-Wrap Foot (`CPILLAR_O_FOOT.z = -1.568 > CPILLAR_I_FOOT.z = -1.600`, symmetrical with A-pillar foot!)
const CPILLAR_I_FOOT = [RW_FOOT_X, yBeltAt(zRearGlassBaseAt(RW_FOOT_X)) + 0.0035, zRearGlassBaseAt(RW_FOOT_X)];
const CPILLAR_O_FOOT = [xBeltAt(Z_CPILLAR_OUT_FOOT), yBeltAt(Z_CPILLAR_OUT_FOOT), Z_CPILLAR_OUT_FOOT];
const Z_TRUNK_CORNER = zRearGlassBaseAt(0.758) - 0.004;

function evalRearCrownPointAtZ(z, u) {
  const xT = xTrunkSideAt(z);
  const xIn = xT + 0.0004;
  const yIn = evalTrunkY(xT, z);
  const s0 = clamp((evalTrunkY(xT, z) - evalTrunkY(xT - 0.008, z)) / 0.008, -0.18, -0.015);
  const xOut = xSillAt(z);
  const yOut = yFenderSeamAt(z);
  const [nxS, nyS, nzS] = evalSideNormal(z, yOut);
  const [x, y] = evalG1ShoulderArch2D(xIn, yIn, s0, xOut, yOut, nxS, nyS, u);
  return { x, y, z, nxS, nyS, nzS };
}

function evalRearCrownPatchPos(u, v) {
  if (v < 0.09) {
    const f = v / 0.09;
    const sf = smoothstep(0.0, 1.0, f);
    const [x0, y0, z0] = evalArchCrossSection(CPILLAR_I_FOOT, CPILLAR_O_FOOT, u, 1.0);
    const c1 = evalRearCrownPointAtZ(Z_TRUNK_CORNER, u);
    // Strictly monotonic -Z transition (`z0 = -1.600..-1.568 -> Z_TRUNK_CORNER = -1.617`) forming the deck shelf under the rounded glass corner!
    const z = lerp(z0, c1.z, f);
    const ySill = yFenderSeamAt(z);
    const [nxS, nyS, nzS] = evalSideNormal(z, ySill);
    if (u > 0.999) return [xSillAt(z), ySill, z, nxS, nyS, nzS];
    const cZ = evalRearCrownPointAtZ(z, u);
    return [lerp(x0, cZ.x, sf), lerp(y0, cZ.y, sf), z, nxS, nyS, nzS];
  }
  const f = (v - 0.09) / 0.91;
  let z = lerp(Z_TRUNK_CORNER, Z_TAIL_CORNER, f);
  let c = evalRearCrownPointAtZ(z, u);
  z = lerp(Z_TRUNK_CORNER, zTailHeaderAt(c.x), f);
  c = evalRearCrownPointAtZ(z, u);
  z = lerp(Z_TRUNK_CORNER, zTailHeaderAt(c.x), f);
  c = evalRearCrownPointAtZ(z, u);
  return [c.x, c.y, z, c.nxS, c.nyS, c.nzS];
}

function evalRearCrownPatchPtAndNormal(u, v) {
  const p = evalRearCrownPatchPos(u, v);
  if (u >= 0.999 && v >= 0.05) {
    return [p[0], p[1], p[2], p[3], p[4], p[5]];
  }
  const u0 = Math.max(0.0, u - 0.002), u1 = Math.min(1.0, u + 0.002);
  const v0 = Math.max(0.0, v - 0.001), v1 = Math.min(1.0, v + 0.001);
  const pU0 = evalRearCrownPatchPos(u0, v);
  const pU1 = evalRearCrownPatchPos(u1, v);
  const pV0 = evalRearCrownPatchPos(u, v0);
  const pV1 = evalRearCrownPatchPos(u, v1);
  const ux = pU1[0] - pU0[0], uy = pU1[1] - pU0[1], uz = pU1[2] - pU0[2];
  const vx = pV1[0] - pV0[0], vy = pV1[1] - pV0[1], vz = pV1[2] - pV0[2];
  let nx = uy * vz - uz * vy;
  let ny = uz * vx - ux * vz;
  let nz = ux * vy - uy * vx;
  if (ny < 0) { nx = -nx; ny = -ny; nz = -nz; }
  const nl = Math.hypot(nx, ny, nz) || 1;
  nx /= nl; ny /= nl; nz /= nl;
  const wSide = smoothstep(0.86, 1.0, u) * smoothstep(0.03, 0.09, v);
  if (wSide > 0) {
    nx = lerp(nx, p[3], wSide);
    ny = lerp(ny, p[4], wSide);
    nz = lerp(nz, p[5], wSide);
    const nl2 = Math.hypot(nx, ny, nz) || 1;
    nx /= nl2; ny /= nl2; nz /= nl2;
  }
  return [p[0], p[1], p[2], nx, ny, nz];
}

{
  const Z_ROOF_FRONT_SIDE = 0.365;
  const Z_ROOF_REAR = -1.168;
  const RAIL_W = 0.048;

  // Blueprint-calibrated C-pillar window corner tangent station (`Z_C_TAN = -0.932 m` -> `R ~ 58 mm` smooth upper corner)
  const Z_C_BOT = Z_DOOR_REAR_TOP + 0.008; // `-1.224 m`
  const Z_C_VIRT = -0.995;
  const Z_C_TAN = -0.932;
  const S_C_TAN = 0.62 + 0.38 * ((Z_ROOF_FRONT_SIDE - Z_C_TAN) / (Z_ROOF_FRONT_SIDE - Z_ROOF_REAR));

  function yRoofRailAt(z) {
    const frontDrop = 0.011 * Math.pow(clamp((z - 0.16) / 0.21, 0, 1), 1.8);
    const rearDrop = 0.013 * Math.pow(clamp((-0.92 - z) / 0.24, 0, 1), 1.8);
    return 1.427 - frontDrop - rearDrop;
  }
  function xRoofRailAt(z) {
    const frontTaper = 0.012 * Math.pow(clamp((z - 0.10) / 0.28, 0, 1), 1.6);
    const rearTaper = 0.014 * Math.pow(clamp((-0.88 - z) / 0.28, 0, 1), 1.6);
    return 0.736 - frontTaper - rearTaper;
  }
  function xRoofSeamAt(z) {
    return xRoofRailAt(z) - RAIL_W;
  }
  function evalRoofSurfaceY(ax, z) {
    const xR = xRoofRailAt(z);
    const xF = clamp(ax / xR, 0, 1);
    return yRoofRailAt(z) + 0.048 * (1.0 - Math.pow(xF, 2.0));
  }

  const tumbleT = (t) => 0.85 * t + 0.15 * t * t;
  function xCabinSideAt(z, tUp) {
    return lerp(xBeltAt(z), xRoofRailAt(clamp(z, Z_ROOF_REAR, Z_ROOF_FRONT_SIDE)), tumbleT(tUp));
  }
  function evalCabinSidePos(z, tH) {
    const zCl = clamp(z, -1.66, Z_DOOR_FRONT + 0.05);
    const yB = yBeltAt(zCl);
    const yR = yRoofRailAt(clamp(zCl, Z_ROOF_REAR, Z_ROOF_FRONT_SIDE));
    const y = lerp(yB, yR, tH);
    return [xCabinSideAt(zCl, tH), y, z];
  }
  function evalCabinSideNormal(z, tH) {
    const dz = 0.008, dt = 0.015;
    const t0 = Math.max(0.0, tH - dt), t1 = Math.min(1.0, tH + dt);
    const pZ0 = evalCabinSidePos(z - dz, tH), pZ1 = evalCabinSidePos(z + dz, tH);
    const pT0 = evalCabinSidePos(z, t0), pT1 = evalCabinSidePos(z, t1);
    const tx = pT1[0] - pT0[0], ty = pT1[1] - pT0[1], tz = pT1[2] - pT0[2];
    const zx = pZ1[0] - pZ0[0], zy = pZ1[1] - pZ0[1], zz = pZ1[2] - pZ0[2];
    let nx = ty * zz - tz * zy;
    let ny = tz * zx - tx * zz;
    let nz = tx * zy - ty * zx;
    if (nx < 0) { nx = -nx; ny = -ny; nz = -nz; }
    const nl = Math.hypot(nx, ny, nz) || 1;
    return [nx / nl, ny / nl, nz / nl];
  }

  // Straight, sleek, nearly-parallel A-pillar (`~60.5 mm -> 48.0 mm`, ZERO concave bottom scoop!)
  const O_FOOT = PILLAR_O_FOOT;
  const O_CTRL = [xRoofRailAt(Z_ROOF_FRONT_SIDE), yRoofRailAt(Z_ROOF_FRONT_SIDE), 0.460];
  const O_RAIL = [xRoofRailAt(Z_ROOF_FRONT_SIDE), yRoofRailAt(Z_ROOF_FRONT_SIDE), Z_ROOF_FRONT_SIDE];
  const pillarCurveX = (t) => t - 0.018 * t * (1.0 - t);
  const pillarCurveY = (t) => t + 0.014 * t * (1.0 - t);
  const evalAPillarOuterRay = (tP) => [
    lerp(O_FOOT[0], O_CTRL[0], pillarCurveX(tP)),
    lerp(O_FOOT[1], O_CTRL[1], pillarCurveY(tP)),
    lerp(O_FOOT[2], O_CTRL[2], tP),
  ];
  const O_ENTRY = evalAPillarOuterRay(0.85);

  const I_FOOT = PILLAR_I_FOOT;
  const I_SEAM_Y = evalRoofSurfaceY(xRoofSeamAt(0.390), 0.390);
  const I_CTRL = [xRoofSeamAt(0.390), I_SEAM_Y, 0.485];
  const I_RAIL = [xRoofSeamAt(0.390), I_SEAM_Y, 0.390];
  const evalAPillarInnerRay = (tP) => [
    lerp(I_FOOT[0], I_CTRL[0], pillarCurveX(tP)),
    lerp(I_FOOT[1], I_CTRL[1], pillarCurveY(tP)),
    lerp(I_FOOT[2], I_CTRL[2], tP),
  ];
  const I_ENTRY = evalAPillarInnerRay(0.85);

  const qBez3 = (A, C, R, w) => {
    const mw = 1.0 - w;
    return [
      mw * mw * A[0] + 2 * mw * w * C[0] + w * w * R[0],
      mw * mw * A[1] + 2 * mw * w * C[1] + w * w * R[1],
      mw * mw * A[2] + 2 * mw * w * C[2] + w * w * R[2],
    ];
  };

  // Behind the C-pillar window corner (`s > S_C_TAN`), the cantrail outer edge drops smoothly by up to 14 mm
  // along the cabin tumblehome line so `evalG1ShoulderArch2D` forms a seamless R~38 mm rounded roof-to-C-pillar shoulder!
  function cPillarShoulderBlendAtS(s) {
    return smoothstep(0.0, 0.25, (s - S_C_TAN) / Math.max(1e-5, 1.0 - S_C_TAN));
  }
  function evalArchOuter(s) {
    if (s <= 0.44) return evalAPillarOuterRay((s / 0.44) * 0.85);
    if (s <= 0.62) return qBez3(O_ENTRY, O_CTRL, O_RAIL, (s - 0.44) / 0.18);
    const zIn = lerp(Z_ROOF_FRONT_SIDE, Z_ROOF_REAR, (s - 0.62) / 0.38);
    // Set outer cantrail rear end +24 mm ahead of `Z_ROOF_REAR` so the C-pillar top wraps untwisted into the rear glass!
    const z = zIn + 0.024 * smoothstep(S_C_TAN, 1.0, s);
    const wC = cPillarShoulderBlendAtS(s);
    if (wC <= 1e-6) return [xRoofRailAt(z), yRoofRailAt(z), z];
    const tTop = 1.0 - 0.032 * wC;
    const y = lerp(yBeltAt(z), yRoofRailAt(z), tTop);
    return [xCabinSideAt(z, tTop), y, z];
  }
  function evalArchInner(s) {
    if (s <= 0.44) return evalAPillarInnerRay((s / 0.44) * 0.85);
    if (s <= 0.62) return qBez3(I_ENTRY, I_CTRL, I_RAIL, (s - 0.44) / 0.18);
    const z = lerp(0.390, Z_ROOF_REAR, (s - 0.62) / 0.38);
    const x = xRoofSeamAt(z);
    return [x, evalRoofSurfaceY(x, z), z];
  }

  const S_HDR = 0.54;
  const cTopSKnots = [0.25, 0.50, 0.75, 1.00].map((f) => lerp(S_C_TAN, 1.00, f));
  const archSKnots = [
    0.0, 0.03, 0.08, 0.18, 0.31, 0.44, 0.49, S_HDR, 0.58, 0.62,
    0.70, 0.78, 0.86, S_C_TAN, ...cTopSKnots,
  ];
  const roofSKnots = [1.00, cTopSKnots[1], S_C_TAN, 0.86, 0.78, 0.70, 0.62, 0.58, S_HDR];

  function evalRoofPoint(u, sRoof) {
    const [xSeam, ySeam, zSeam] = evalArchInner(sRoof);
    const bowZ = 0.042 * Math.pow(clamp((0.66 - sRoof) / (0.66 - S_HDR), 0, 1), 1.45);
    // Panoramic -76 mm rear roof header arch matching the wrap-around rear windshield planform!
    const rearBowZ = -0.076 * Math.pow(clamp((sRoof - 0.86) / 0.14, 0, 1), 1.45);
    const z = zSeam + (bowZ + rearBowZ) * (1.0 - u * u);
    const x = u * xSeam;
    const zCenter = zSeam + bowZ + rearBowZ;
    const frontDrop = -0.009 * Math.pow(clamp((zCenter - 0.390) / 0.10, 0, 1), 2.0);
    const rearDrop = -0.007 * Math.pow(clamp((Z_ROOF_REAR - zCenter) / 0.09, 0, 1), 2.0);
    const yCenter = evalRoofSurfaceY(0, clamp(zCenter, Z_ROOF_REAR, 0.390)) + frontDrop + rearDrop;
    const y = ySeam + (yCenter - ySeam) * (1.0 - Math.pow(u, 2.0));
    return [x, y, z];
  }

  function evalRoofSeamNormal(sRoof) {
    const pU0 = evalRoofPoint(0.985, sRoof);
    const pU1 = evalRoofPoint(1.000, sRoof);
    const s0 = clamp(sRoof - 0.004, S_HDR, 1.0), s1 = clamp(sRoof + 0.004, S_HDR, 1.0);
    const pS0 = evalRoofPoint(1.000, s0);
    const pS1 = evalRoofPoint(1.000, s1);
    const ux = pU1[0] - pU0[0], uy = pU1[1] - pU0[1], uz = pU1[2] - pU0[2];
    const sx = pS1[0] - pS0[0], sy = pS1[1] - pS0[1], sz = pS1[2] - pS0[2];
    let nx = uy * sz - uz * sy;
    let ny = uz * sx - ux * sz;
    let nz = ux * sy - uy * sx;
    if (ny < 0) { nx = -nx; ny = -ny; nz = -nz; }
    const nl = Math.hypot(nx, ny, nz) || 1;
    return [nx / nl, ny / nl, nz / nl];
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
    (u, sRoof) => {
      const p = evalRoofPoint(u, sRoof);
      if (u >= 0.999) {
        const [nx, ny, nz] = evalRoofSeamNormal(sRoof);
        return [p[0], p[1], p[2], nx, ny, nz];
      }
      return p;
    },
    NU_R,
    roofSKnots,
    { centerSymX: true, outwardHintFn: () => [0.12, 1.0, 0], aoFn: () => 1.0 },
  );
  addSymmetricTris(parts.body, roofTris);
  addInnerLining(roofTris, 0, -0.010, 0, 0.22);
  emitRolledEdgeFlange(parts.trimBlack, Array.from({ length: NU_R + 1 }, (_, iu) => roofGrid[iu][0]), 0, -0.010, 0.004, { aoOuter: 0.38, aoInner: 0.22 });
  emitRolledEdgeFlange(parts.trimBlack, Array.from({ length: 9 }, (_, iu) => roofGrid[iu][roofSKnots.length - 1]), 0, -0.009, -0.005, { aoOuter: 0.38, aoInner: 0.22, flip: true });

  // 8B. One-Piece Swept Kamui Black A-Pillar + C^1 Bezier Header + G^1-Rolled Roof Cantrail Arch
  const archUKnots = [0.0, 0.20, 0.40, 0.58, 0.74, 0.86, 0.94, 1.0];
  const evalArchSurfPos = (u, s) => {
    const Pin = evalArchInner(s);
    const Pout = evalArchOuter(s);
    const wrapW = 1.0 - smoothstep(0.38, 0.58, s);
    const basePt = evalArchCrossSection(Pin, Pout, u, wrapW);
    const wC = cPillarShoulderBlendAtS(s);
    if (wC <= 1e-6) return basePt;
    const z = lerp(Pin[2], Pout[2], u);
    const xR = xRoofRailAt(z);
    const s0 = clamp(-2.0 * 0.048 * (Pin[0] / (xR * xR)), -0.22, -0.06);
    const [nxC, nyC] = evalCabinSideNormal(Pout[2], 0.96);
    const [gx, gy] = evalG1ShoulderArch2D(Pin[0], Pin[1], s0, Pout[0], Pout[1], nxC, nyC, u);
    return [lerp(basePt[0], gx, wC), lerp(basePt[1], gy, wC), z];
  };
  const { tris: pillarArchTris, grid: archGrid } = buildStructuredPatch(
    (u, s) => {
      const p = evalArchSurfPos(u, s);
      if (u <= 0.001 && s >= S_HDR - 1e-6) {
        const [nx, ny, nz] = evalRoofSeamNormal(s);
        return [p[0], p[1], p[2], nx, ny, nz];
      }
      if (u >= 0.999 && s >= S_C_TAN + 1e-6) {
        const wC = cPillarShoulderBlendAtS(s);
        if (wC > 0.02) {
          const pIn = evalArchSurfPos(0.97, s);
          const tx = p[0] - pIn[0], ty = p[1] - pIn[1];
          const [nxS, nyS, nzS] = evalCabinSideNormal(p[2], 0.96);
          let nxA = -ty, nyA = tx;
          const lA = Math.hypot(nxA, nyA) || 1;
          nxA /= lA; nyA /= lA;
          const nx = lerp(nxA, nxS, wC), ny = lerp(nyA, nyS, wC), nz = nzS * wC;
          const nl = Math.hypot(nx, ny, nz) || 1;
          return [p[0], p[1], p[2], nx / nl, ny / nl, nz / nl];
        }
      }
      return p;
    },
    archUKnots,
    archSKnots,
    {
      outwardHintFn: (u, s) => (s < 0.50 ? [lerp(0.35, 0.88, u), 0.58, lerp(0.72, 0.12, u)] : [lerp(0.25, 0.90, u), lerp(0.95, 0.42, u), 0.02]),
      aoFn: () => 1.0,
    },
  );
  addSymmetricTris(parts.body, pillarArchTris);
  addInnerLining(pillarArchTris, -0.012, -0.008, -0.006, 0.24);

  const iCornerS0 = archSKnots.indexOf(0.44);
  const iHdr = archSKnots.indexOf(S_HDR);
  emitRolledEdgeFlange(parts.trimBlack, Array.from({ length: iCornerS0 + 1 }, (_, iv) => archGrid[0][iv]), -0.010, -0.006, -0.008, { aoOuter: 0.36, aoInner: 0.22 });

  // Painted Upper-Outer Windshield Corner Spandrel Fillet (`R ~ 58 mm`, 100% co-vertex & co-normal welded to `archGrid[0][5..7]` & `roofGrid[8..10][7]`!)
  const P_WS_C_SIDE = archGrid[0][iCornerS0].slice(0, 3);
  const P_WS_C_APEX = archGrid[0][iHdr].slice(0, 3);
  const P_WS_C_TOP = roofGrid[8][roofSKnots.length - 1].slice(0, 3);
  {
    const outerSpandrelVerts = [
      archGrid[0][iCornerS0],
      archGrid[0][iCornerS0 + 1],
      archGrid[0][iHdr],
      roofGrid[9][roofSKnots.length - 1],
      roofGrid[8][roofSKnots.length - 1],
    ];
    const innerSpandrelVerts = [0.0, 0.25, 0.50, 0.75, 1.0].map((w, k) => {
      if (k === 0) return outerSpandrelVerts[0].slice();
      if (k === 4) return outerSpandrelVerts[4].slice();
      const bp = qBez3(P_WS_C_SIDE, P_WS_C_APEX, P_WS_C_TOP, w);
      const ov = outerSpandrelVerts[k];
      return [bp[0], bp[1], bp[2], ov[3], ov[4], ov[5], w, 0, 1.0];
    });
    const spandrelTris = [];
    for (let k = 0; k < 4; k++) {
      const o0 = outerSpandrelVerts[k], o1 = outerSpandrelVerts[k + 1];
      const i0 = innerSpandrelVerts[k], i1 = innerSpandrelVerts[k + 1];
      if (k === 0) spandrelTris.push([o0, o1, i1]);
      else if (k === 3) spandrelTris.push([o0, o1, i0]);
      else spandrelTris.push([o0, o1, i1], [o0, i1, i0]);
    }
    addSymmetricTris(parts.body, spandrelTris);
    addInnerLining(spandrelTris, -0.010, -0.008, -0.006, 0.24);
    emitRolledEdgeFlange(parts.trimBlack, innerSpandrelVerts, -0.008, -0.008, -0.007, { aoOuter: 0.36, aoInner: 0.22 });
  }

  // 8C. Wide Formal Imperial C-Pillar Sail Panel (C^1-Tangent Rounded Upper Window Corner + Seamless Cantrail Weld!)
  //     + Conformal Flush Gold Phoenix C-Pillar Crest + G^1 Circular-Arc Rear Quarter Crown
  const Y_C_BOT = yBeltAt(Z_C_BOT);
  const Y_C_VIRT = yRoofRailAt(Z_C_VIRT);
  const Y_C_TAN = yRoofRailAt(Z_C_TAN);
  const Y_C_BEND = lerp(Y_C_BOT, Y_C_VIRT, 0.84);
  const Z_C_BEND = lerp(Z_C_BOT, Z_C_VIRT, 0.84);

  // Exact 2D C^1 window opening curve: straight ~63-deg C-pillar rising into an R~58 mm quadratic-Bezier
  // upper corner tangent horizontally (`dy/dz = 0`) to the roof cantrail at `z = Z_C_TAN = -0.932 m`!
  function evalCPillarWindowYZ(sC) {
    if (sC <= 0.78) {
      const f = sC / 0.78;
      return [lerp(Y_C_BOT, Y_C_BEND, f), lerp(Z_C_BOT, Z_C_BEND, f)];
    }
    const w = (sC - 0.78) / 0.22, mw = 1.0 - w;
    return [
      mw * mw * Y_C_BEND + 2 * mw * w * Y_C_VIRT + w * w * Y_C_TAN,
      mw * mw * Z_C_BEND + 2 * mw * w * Z_C_VIRT + w * w * Z_C_TAN,
    ];
  }
  // Inner & outer rails of the sleek ~52 mm Quarter-Round C-Pillar Rear Turn (symmetrical with the A-Pillar turn!)
  const C_WRAP_IN_TOP = evalArchInner(1.0);
  const C_WRAP_OUT_TOP = evalArchOuter(1.0);
  function evalCPillarWrapInner(sC) {
    return [
      lerp(CPILLAR_I_FOOT[0], C_WRAP_IN_TOP[0], Math.pow(sC, 0.96)),
      lerp(CPILLAR_I_FOOT[1], C_WRAP_IN_TOP[1], sC),
      lerp(CPILLAR_I_FOOT[2], C_WRAP_IN_TOP[2], Math.pow(sC, 0.95)),
    ];
  }
  function evalCPillarWrapOuter(sC) {
    const z = lerp(CPILLAR_O_FOOT[2], C_WRAP_OUT_TOP[2], Math.pow(sC, 0.95));
    const y = lerp(CPILLAR_O_FOOT[1], C_WRAP_OUT_TOP[1], sC);
    const yB = yBeltAt(z), yRr = yRoofRailAt(clamp(z, Z_ROOF_REAR, Z_ROOF_FRONT_SIDE));
    const tH = clamp((y - yB) / Math.max(0.05, yRr - yB), 0, 1);
    const x = lerp(xCabinSideAt(z, tH), C_WRAP_OUT_TOP[0], Math.pow(sC, 4.0));
    return [x, y, z];
  }
  function evalCPillarTurnSeamNormal(sC) {
    const p = evalCPillarWrapOuter(sC);
    const yB = yBeltAt(p[2]), yRr = yRoofRailAt(clamp(p[2], Z_ROOF_REAR, Z_ROOF_FRONT_SIDE));
    const tH = clamp((p[1] - yB) / Math.max(0.05, yRr - yB), 0, 1);
    const [nxS, nyS, nzS] = evalCabinSideNormal(p[2], tH);
    const nx = nxS, ny = nyS + 0.04, nz = nzS - 0.16;
    const nl = Math.hypot(nx, ny, nz) || 1;
    return [nx / nl, ny / nl, nz / nl];
  }

  function evalCPillarPt(u, sC) {
    const [yF, zF] = evalCPillarWindowYZ(sC);
    const sArchTop = lerp(S_C_TAN, 1.0, u);
    const Ptop = evalArchOuter(sArchTop);
    const Pr = evalCPillarWrapOuter(sC);
    const z = lerp(zF, Pr[2], u);
    const yBase = lerp(yF, Pr[1], u);
    const y = lerp(yBase, Ptop[1], Math.pow(sC, 6.0));
    const yB = yBeltAt(z), yRr = yRoofRailAt(clamp(z, Z_ROOF_REAR, Z_ROOF_FRONT_SIDE));
    const tH = clamp((y - yB) / Math.max(0.05, yRr - yB), 0, 1);
    const xBase = lerp(xCabinSideAt(z, tH), Pr[0], Math.pow(u, 3.0));
    const xOuter = lerp(xBase, Ptop[0], Math.pow(sC, 6.0));
    const crown = 0.0034 * Math.sin(u * Math.PI) * (1.0 - smoothstep(0.76, 0.98, sC));
    return [xOuter + crown, y + crown * 0.35, z];
  }

  const cUKnots = [0.0, 0.25, 0.50, 0.75, 1.0];
  const cTKnots = [0.0, 0.08, 0.18, 0.34, 0.52, 0.68, 0.78, 0.85, 0.91, 0.96, 1.0];
  const iArchCTan = archSKnots.indexOf(S_C_TAN);
  const NU_ARCH = archUKnots.length - 1;
  const { tris: cPillarTris, grid: cGrid } = buildStructuredPatch(
    (u, sC, iu) => {
      if (sC >= 0.9999) {
        const av = archGrid[NU_ARCH][iArchCTan + iu];
        return [av[0], av[1], av[2], av[3], av[4], av[5]];
      }
      const p = evalCPillarPt(u, sC);
      if (u >= 0.9999) {
        const [nx, ny, nz] = evalCPillarTurnSeamNormal(sC);
        return [p[0], p[1], p[2], nx, ny, nz];
      }
      return p;
    },
    cUKnots,
    cTKnots,
    { outwardHintFn: () => [0.95, 0.42, -0.08], aoFn: () => 1.0 },
  );
  addSymmetricTris(parts.body, cPillarTris);
  addInnerLining(cPillarTris, -0.018, -0.008, -0.014, 0.24);
  emitRolledEdgeFlange(parts.trimBlack, Array.from({ length: cTKnots.length }, (_, iv) => cGrid[0][iv]), -0.018, 0, -0.003, { aoOuter: 0.38, aoInner: 0.22 });

  // Sleek ~52 mm Quarter-Round C-Pillar Rear Turn (`cRearWrapGrid`): 8:8 co-vertex welded to `archGrid` at roof,
  // `cGrid` along side C-pillar, and `rCrownGrid` at rear quarter base — bringing the rear glass right to the C-pillar bend!
  const { tris: cRearWrapTris, grid: cRearWrapGrid } = buildStructuredPatch(
    (u, sC, iu) => {
      if (sC >= 0.9999) {
        const av = archGrid[iu][archSKnots.length - 1];
        return [av[0], av[1], av[2], av[3], av[4], av[5]];
      }
      const Pin = evalCPillarWrapInner(sC);
      const Pout = evalCPillarWrapOuter(sC);
      const baseWrap = evalArchCrossSection(Pin, Pout, u, 1.0);
      const topBlend = smoothstep(0.74, 1.0, sC);
      let p = baseWrap;
      if (topBlend > 1e-5) {
        const xR = xRoofRailAt(Z_ROOF_REAR);
        const s0 = clamp(-2.0 * 0.048 * (Pin[0] / (xR * xR)), -0.22, -0.06);
        const [nxC, nyC] = evalCabinSideNormal(Pout[2], 0.96);
        const [gx, gy] = evalG1ShoulderArch2D(Pin[0], Pin[1], s0, Pout[0], Pout[1], nxC, nyC, u);
        const gz = lerp(Pin[2], Pout[2], u);
        p = [lerp(baseWrap[0], gx, topBlend), lerp(baseWrap[1], gy, topBlend), lerp(baseWrap[2], gz, topBlend)];
      }
      if (u >= 0.9999) {
        const [nx, ny, nz] = evalCPillarTurnSeamNormal(sC);
        return [p[0], p[1], p[2], nx, ny, nz];
      }
      return p;
    },
    archUKnots,
    cTKnots,
    {
      outwardHintFn: (u) => [lerp(0.42, 0.94, u), 0.56, lerp(-0.72, -0.16, u)],
      aoFn: () => 1.0,
    },
  );
  addSymmetricTris(parts.body, cRearWrapTris);
  addInnerLining(cRearWrapTris, -0.012, -0.008, 0.008, 0.24);
  emitRolledEdgeFlange(parts.trimBlack, Array.from({ length: cTKnots.length - 2 }, (_, iv) => cRearWrapGrid[0][iv + 1]), -0.009, -0.005, 0.008, { aoOuter: 0.36, aoInner: 0.22, flip: true });

  {
    // Conformal Flush Circular Gold Phoenix C-Pillar Medallion (`u = 0.50, sC = 0.38`, centered directly over rear axle!)
    {
      const uC = 0.50, tC = 0.38;
      const Pc = evalCPillarPt(uC, tC);
      const Pu1 = evalCPillarPt(uC + 0.02, tC), Pu0 = evalCPillarPt(uC - 0.02, tC);
      const Pt1 = evalCPillarPt(uC, tC + 0.02), Pt0 = evalCPillarPt(uC, tC - 0.02);
      const dU = [Pu1[0] - Pu0[0], Pu1[1] - Pu0[1], Pu1[2] - Pu0[2]];
      const dT = [Pt1[0] - Pt0[0], Pt1[1] - Pt0[1], Pt1[2] - Pt0[2]];
      // Outward normal on +X C-pillar: dU points toward -Z, dT points toward +Y -> dT x dU points +X/+Y!
      let nxC = dT[1] * dU[2] - dT[2] * dU[1];
      let nyC = dT[2] * dU[0] - dT[0] * dU[2];
      let nzC = dT[0] * dU[1] - dT[1] * dU[0];
      if (nxC < 0) { nxC = -nxC; nyC = -nyC; nzC = -nzC; }
      const nlC = Math.hypot(nxC, nyC, nzC) || 1;
      nxC /= nlC; nyC /= nlC; nzC /= nlC;

      // Orthonormal tangent basis (T_horiz pointing +Z forward, T_up pointing up along C-pillar)
      let thx = -dU[0], thy = -dU[1], thz = -dU[2];
      const dotH = thx * nxC + thy * nyC + thz * nzC;
      thx -= dotH * nxC; thy -= dotH * nyC; thz -= dotH * nzC;
      const hl = Math.hypot(thx, thy, thz) || 1;
      thx /= hl; thy /= hl; thz /= hl;
      const tux = nyC * thz - nzC * thy;
      const tuy = nzC * thx - nxC * thz;
      const tuz = nxC * thy - nyC * thx;

      const N_MED = 16;
      const rOuter = 0.0245, rInner = 0.0205;
      const ringTris = [];
      const discTris = [];
      const cCenter = [Pc[0] + nxC * 0.0032, Pc[1] + nyC * 0.0032, Pc[2] + nzC * 0.0032, nxC, nyC, nzC, 0.25, 0.25, 1.0];
      for (let i = 0; i < N_MED; i++) {
        const a0 = (i / N_MED) * Math.PI * 2;
        const a1 = ((i + 1) / N_MED) * Math.PI * 2;
        const mkRim = (ang, r, h, nTilt) => {
          const ca = Math.cos(ang), sa = Math.sin(ang);
          const rx = ca * thx + sa * tux, ry = ca * thy + sa * tuy, rz = ca * thz + sa * tuz;
          const vx = Pc[0] + rx * r + nxC * h;
          const vy = Pc[1] + ry * r + nyC * h;
          const vz = Pc[2] + rz * r + nzC * h;
          const nnx = nxC + rx * nTilt, nny = nyC + ry * nTilt, nnz = nzC + rz * nTilt;
          const nl = Math.hypot(nnx, nny, nnz) || 1;
          return [vx, vy, vz, nnx / nl, nny / nl, nnz / nl, 0.25 + 0.21 * ca, 0.25 - 0.21 * sa, 1.0];
        };
        const o0 = mkRim(a0, rOuter, 0.0006, 0.65), o1 = mkRim(a1, rOuter, 0.0006, 0.65);
        const m0 = mkRim(a0, 0.5 * (rOuter + rInner), 0.0034, 0.0), m1 = mkRim(a1, 0.5 * (rOuter + rInner), 0.0034, 0.0);
        const i0 = mkRim(a0, rInner, 0.0028, -0.35), i1 = mkRim(a1, rInner, 0.0028, -0.35);
        ringTris.push([o0, o1, m1], [o0, m1, m0], [m0, m1, i1], [m0, i1, i0]);

        const d0 = mkRim(a0, rInner * 0.98, 0.0032, 0.0);
        const d1 = mkRim(a1, rInner * 0.98, 0.0032, 0.0);
        discTris.push([cCenter, d0, d1]);
      }
      addSymmetricTris(parts.silver, ringTris);
      addSymmetricTris(parts.badgeDecal, discTris);
    }

    // G^1 Circular-Arc Rear Quarter Top Crown Strip (8:8 co-vertex welded to `cRearWrapGrid` at `v = 0`!)
    const rCrownU = [0.0, 0.20, 0.40, 0.58, 0.74, 0.86, 0.94, 1.0];
    const rCrownV = [0.0, 0.04, 0.09, 0.22, 0.36, 0.52, 0.68, 0.83, 0.92, 0.97, 1.0];
    const { tris: rCrownTris, grid: rCrownGrid } = buildStructuredPatch(
      (u, v) => evalRearCrownPatchPtAndNormal(u, v),
      rCrownU,
      rCrownV,
      { aoFn: () => 1.0 },
    );
    addSymmetricTris(parts.body, rCrownTris);
    // Start trunk-side rolled flange at `iv = 2` (`v = 0.09 = Z_TRUNK_CORNER`), tucking -8 mm inward under the trunk lip so zero grazing pinholes occur!
    emitRolledEdgeFlange(parts.body, Array.from({ length: rCrownV.length - 2 }, (_, iv) => rCrownGrid[0][iv + 2]), -0.008, -0.009, 0, { aoOuter: 0.68, aoInner: 0.16 });

    // Left-Side (+X) Recessed Rounded-Corner Fuel Filler Door (`z in [-1.96, -1.805], y in [0.725, 0.812]`)
    {
      const rawFuel = [
        [-1.960, 0.725], [-1.805, 0.725], [-1.805, 0.812], [-1.960, 0.812], [-1.960, 0.725],
      ].map(([fz, fy]) => {
        const [nx, ny, nz] = evalSideNormal(fz, fy);
        const x = evalSideX(fz, fy);
        return [x + nx * 0.0009, fy + ny * 0.0009, fz + nz * 0.0009];
      });
      const fPts = roundPolylineCorners3D(rawFuel, [1, 2, 3], 0.014, 3);
      addSingleTris(parts.trimBlack, buildSweptTubeTris(fPts, 0.0011, { radialSegs: 4, aoMult: 0.36 }));
    }
  }

  // 8D. Formal Crowned Trunk Decklid with Seamless G^1 Circular-Arc Rear Bullnose Roll into `C E N T U R Y` Face!
  {
    const tUKnots = [0.0, 0.16, 0.34, 0.52, 0.70, 0.86, 1.0];
    const tVKnots = [0.0, 0.16, 0.34, 0.54, 0.72, 0.85, 0.925, 0.968, 0.988, 1.0];
    const { tris: trunkTris, grid: trunkGrid } = buildStructuredPatch(
      (u, v) => {
        const zEst = lerp(-1.655, -2.536, v);
        const xSide = xTrunkSideAt(zEst) - 0.0018;
        const x = u * xSide;
        const zFront = zRearGlassBaseAt(x) - 0.004;
        const zRear = zTailHeaderAt(x);
        const z = lerp(zFront, zRear, v);
        const xActual = u * (xTrunkSideAt(z) - 0.0018);
        const y = evalTrunkY(xActual, z);
        const [nx, ny, nz] = evalTrunkSurfNormal(xActual, z);
        return [xActual, y, z, nx, ny, nz];
      },
      tUKnots,
      tVKnots,
      { centerSymX: true, outwardHintFn: (_u, v) => [0.10, 1.0, v > 0.90 ? -0.72 : -0.18], aoFn: () => 1.0 },
    );
    addSymmetricTris(parts.body, trunkTris);
    addInnerLining(trunkTris, 0, -0.010, 0.004, 0.22);
    const NUT = tUKnots.length - 1, NVT = tVKnots.length - 1;
    emitRolledEdgeFlange(parts.body, Array.from({ length: NUT + 1 }, (_, iu) => trunkGrid[iu][0]), 0, -0.009, 0.002);
    emitRolledEdgeFlange(parts.body, Array.from({ length: NVT + 1 }, (_, iv) => trunkGrid[NUT][iv]), -0.002, -0.009, 0);
  }

  // 8E. Flush Glazing (`Windshield`, `4 Side Window Panes`, `Rear Backlight`)
  //     + Continuous Rounded-Corner 3D Chrome Window Surround Loops & Chrome B-Pillar!
  {
    // 1) Co-Curved Rounded-Corner Front Laminated Windshield + OEM 3-Sided (`Pi`-Shaped) Bright Chrome Reveal Moulding + Flush Black Cowl Seal
    const yRoofHdrC = evalRoofPoint(0, S_HDR)[1];
    const zRoofHdrC = evalRoofPoint(0, S_HDR)[2];
    const wsUKnots = [0.0, 0.12, 0.26, 0.40, 0.54, 0.68, 0.80, 0.86, 0.91, 0.96, 1.00];
    const wsSKnotsCo = [0.0, 0.03, 0.08, 0.16, 0.25, 0.35, 0.44, 0.468, 0.495, 0.520, S_HDR];
    const evalWsRawOpenPt = (u, sWs) => {
      const [xIn, yIn, zIn] = evalArchInner(sWs);
      const fUp = clamp((I_FOOT[2] - zIn) / (I_FOOT[2] - P_WS_C_APEX[2]), 0, 1);
      const zCenter = lerp(zWsBaseAt(0), zRoofHdrC, fUp) + 0.0025 * Math.sin(fUp * Math.PI);
      const yCenter = lerp(yWsBaseEdgeAt(0), yRoofHdrC, fUp) + 0.0018 * Math.sin(fUp * Math.PI);
      let px = u * xIn;
      let pz = lerp(zCenter, zIn, u * u);
      let py = lerp(yCenter, yIn, u * u);
      // Map upper-outer corner (`u > 0.80 && sWs > 0.44`) identically onto `qBez3(P_WS_C_SIDE, P_WS_C_APEX, P_WS_C_TOP, w)`!
      if (u > 0.80 && sWs > 0.44) {
        const fu = (u - 0.80) / 0.20;
        const fv = (sWs - 0.44) / (S_HDR - 0.44);
        const m = Math.max(fu, fv);
        if (m > 1e-6) {
          let w, lx, ly, lz;
          if (fu >= fv) {
            const fvb = fv / m;
            w = 0.5 * fvb;
            const pL = evalArchInner(lerp(0.44, S_HDR, fvb));
            lx = pL[0]; ly = pL[1]; lz = pL[2];
          } else {
            const fub = fu / m;
            w = 1.0 - 0.5 * fub;
            const pL = evalRoofPoint(lerp(0.80, 1.0, fub), S_HDR);
            lx = pL[0]; ly = pL[1]; lz = pL[2];
          }
          const bp = qBez3(P_WS_C_SIDE, P_WS_C_APEX, P_WS_C_TOP, w);
          const blend = smoothstep(0.0, 1.0, m);
          px += blend * (bp[0] - lx);
          py += blend * (bp[1] - ly);
          pz += blend * (bp[2] - lz);
        }
      }
      return [px, py, pz];
    };

    const { tris: wsTris, grid: wsGrid } = buildStructuredPatch(
      (u, sWs) => {
        const [px, py, pz] = evalWsRawOpenPt(u, sWs);
        return [px - 0.0018 * u, py - 0.0024, pz - 0.0026];
      },
      wsUKnots,
      wsSKnotsCo,
      {
        centerSymX: true,
        outwardHintFn: () => [0.12, 0.80, 0.58],
        uvFn: (u, sWs) => {
          const tN = sWs / S_HDR;
          let dCorner = 1.0;
          if (u > 0.80 && sWs > 0.44) {
            const fu = (u - 0.80) / 0.20;
            const fv = (sWs - 0.44) / (S_HDR - 0.44);
            dCorner = Math.max(0.0, 1.0 - Math.hypot(fu, fv) / 1.02) * 0.16;
          }
          const dEdge = Math.min((1 - u) * 0.62, tN * 0.44, (1 - tN) * 0.44, dCorner);
          return [clamp(dEdge / 0.052, 0.005, 0.995), 0.22];
        },
      },
    );
    addSymmetricTris(parts.glass, wsTris);

    // One-Piece 3-Sided (`Pi`-Shaped) Conformal Flat-Crowned Bright Chrome Windshield Reveal Moulding
    {
      const wsNormalAt = (x) => {
        const nx = 0.30 * (x / WS_FOOT_X);
        const ny = 0.75, nz = 0.60;
        const nl = Math.hypot(nx, ny, nz) || 1;
        return [nx / nl, ny / nl, nz / nl];
      };
      const halfWsReveal = [
        ...[0.0, 0.14, 0.28, 0.42, 0.56, 0.70, 0.80].map((u) => {
          const p = evalRoofPoint(u, S_HDR);
          return [p[0] - 0.0010 * u, p[1] - 0.0008, p[2] - 0.0006];
        }),
        ...[0.86, 0.72, 0.58, 0.44, 0.30, 0.15, 0.0].map((w) => {
          const p = qBez3(P_WS_C_SIDE, P_WS_C_APEX, P_WS_C_TOP, w);
          return [p[0] - 0.0010, p[1] - 0.0008, p[2] - 0.0006];
        }),
        ...[0.40, 0.34, 0.27, 0.20, 0.13, 0.07, 0.025, 0.0].map((s) => {
          const p = evalArchInner(s);
          return [p[0] - 0.0010, p[1] - 0.0008, p[2] - 0.0006];
        }),
      ];
      const fullPiStations = [
        ...halfWsReveal.slice(1).reverse().map((p) => ({ p: [-p[0], p[1], p[2]], n: wsNormalAt(-p[0]) })),
        ...halfWsReveal.map((p) => ({ p, n: wsNormalAt(p[0]) })),
      ];
      addSingleTris(parts.silver, buildConformalChromeRibbonTris(fullPiStations, { halfW: 0.0058, proudH: 0.0022, sinkH: -0.0010, capEnds: true }));

      // Flush Matte-Black Rubber Lower Windshield-to-Cowl Weatherstrip (`v = 0`, zero fake bottom chrome bar!)
      const halfBotSeal = wsUKnots.map((u) => {
        const p = wsGrid[wsUKnots.indexOf(u)][0];
        return [p[0], p[1] - 0.0004, p[2] + 0.0008];
      });
      const fullBotSeal = [
        ...halfBotSeal.slice(1).reverse().map((p) => [-p[0], p[1], p[2]]),
        ...halfBotSeal,
      ];
      addSingleTris(parts.trimBlack, buildSweptTubeTris(fullBotSeal, 0.0036, { radialSegs: 6, capEnds: true, aoMult: 0.48 }));
    }

    // 2) Panoramic Wrap-Around Rear Backlight Reaching the C-Pillar Bend (`RW_FOOT_X = 0.822 m`, symmetrical with Front Windshield!)
    //    + Welded Upper (`R ~ 56 mm`) & Lower (`R ~ 42 mm`) Painted Corner Spandrels + 4-Sided Conformal Chrome Reveal Moulding
    const rwUKnots = [0.0, 0.12, 0.26, 0.40, 0.54, 0.68, 0.80, 0.86, 0.91, 0.96, 1.00];
    const rwTKnots = [0.0, 0.06, 0.14, 0.28, 0.46, 0.64, 0.82, 0.88, 0.94, 1.00];
    const zRwBotCenter = zRearGlassBaseAt(0);
    const yRwBotCenter = evalTrunkY(0, zRwBotCenter) + 0.003;
    const zRwTopCenter = roofGrid[0][0][2];
    const yRwTopCenter = roofGrid[0][0][1];
    const evalRwBasePt = (u, tUp) => {
      const [xIn, yIn, zIn] = evalCPillarWrapInner(tUp);
      const camber = 0.007 * Math.sin(tUp * Math.PI);
      const zCenter = lerp(zRwBotCenter, zRwTopCenter, tUp) - camber;
      const yCenter = lerp(yRwBotCenter, yRwTopCenter, tUp) + camber * 0.45;
      const px = u * xIn;
      const pz = lerp(zCenter, zIn, u * u);
      const py = lerp(yCenter, yIn, u * u);
      return [px, py, pz];
    };
    const P_RW_C_TOP = evalRwBasePt(0.80, 1.0);
    const P_RW_C_APEX = evalRwBasePt(1.00, 1.0);
    const P_RW_C_SIDE = evalRwBasePt(1.00, 0.82);
    const P_RW_B_SIDE = evalRwBasePt(1.00, 0.14);
    const P_RW_B_APEX = evalRwBasePt(1.00, 0.00);
    const P_RW_B_IN = evalRwBasePt(0.86, 0.00);

    const evalRwCoCurvedPt = (u, tUp) => {
      let [px, py, pz] = evalRwBasePt(u, tUp);
      if (u > 0.80 && tUp > 0.82) {
        const fu = (u - 0.80) / 0.20;
        const fv = (tUp - 0.82) / 0.18;
        const m = Math.max(fu, fv);
        if (m > 1e-6) {
          let w, lx, ly, lz;
          if (fu >= fv) {
            const fvb = fv / m;
            w = 1.0 - 0.5 * fvb;
            const pL = evalRwBasePt(1.0, lerp(0.82, 1.0, fvb));
            lx = pL[0]; ly = pL[1]; lz = pL[2];
          } else {
            const fub = fu / m;
            w = 0.5 * fub;
            const pL = evalRwBasePt(lerp(0.80, 1.0, fub), 1.0);
            lx = pL[0]; ly = pL[1]; lz = pL[2];
          }
          const bp = qBez3(P_RW_C_TOP, P_RW_C_APEX, P_RW_C_SIDE, w);
          const blend = smoothstep(0.0, 1.0, m);
          px += blend * (bp[0] - lx);
          py += blend * (bp[1] - ly);
          pz += blend * (bp[2] - lz);
        }
      } else if (u > 0.86 && tUp < 0.14) {
        const fu = (u - 0.86) / 0.14;
        const fv = (0.14 - tUp) / 0.14;
        const m = Math.max(fu, fv);
        if (m > 1e-6) {
          let w, lx, ly, lz;
          if (fu >= fv) {
            const fvb = fv / m;
            w = 0.5 * fvb;
            const pL = evalRwBasePt(1.0, lerp(0.14, 0.0, fvb));
            lx = pL[0]; ly = pL[1]; lz = pL[2];
          } else {
            const fub = fu / m;
            w = 1.0 - 0.5 * fub;
            const pL = evalRwBasePt(lerp(0.86, 1.0, fub), 0.0);
            lx = pL[0]; ly = pL[1]; lz = pL[2];
          }
          const bp = qBez3(P_RW_B_SIDE, P_RW_B_APEX, P_RW_B_IN, w);
          const blend = smoothstep(0.0, 1.0, m);
          px += blend * (bp[0] - lx);
          py += blend * (bp[1] - ly);
          pz += blend * (bp[2] - lz);
        }
      }
      return [px, py, pz];
    };

    const { tris: rwTris, grid: rwGrid } = buildStructuredPatch(
      (u, tUp) => {
        const [px, py, pz] = evalRwCoCurvedPt(u, tUp);
        return [px - 0.0018 * u, py - 0.0022, pz + 0.0024];
      },
      rwUKnots,
      rwTKnots,
      {
        centerSymX: true,
        outwardHintFn: (u) => [0.46 * u, 0.68, -0.58],
        uvFn: (u, tUp) => {
          let dCorner = 1.0;
          if (u > 0.80 && tUp > 0.82) {
            dCorner = Math.max(0.0, 1.0 - Math.hypot((u - 0.80) / 0.20, (tUp - 0.82) / 0.18) / 1.02) * 0.16;
          } else if (u > 0.86 && tUp < 0.14) {
            dCorner = Math.max(0.0, 1.0 - Math.hypot((u - 0.86) / 0.14, (0.14 - tUp) / 0.14) / 1.02) * 0.15;
          }
          const dEdge = Math.min((1 - u) * 0.62, tUp * 0.46, (1 - tUp) * 0.46, dCorner);
          return [clamp(dEdge / 0.054, 0.005, 0.995), 0.54 + 0.44 * tUp];
        },
      },
    );
    addSymmetricTris(parts.glass, rwTris);

    // Painted Upper-Outer (`R ~ 56 mm`) & Lower-Outer (`R ~ 42 mm`) Rear Backlight Corner Spandrel Fillets
    {
      const mkSpV = (p, uFrac) => {
        const nx = 0.48 * uFrac, ny = 0.72, nz = -0.50;
        const nl = Math.hypot(nx, ny, nz) || 1;
        return [p[0], p[1], p[2], nx / nl, ny / nl, nz / nl, 0.5, 0.5, 1.0];
      };
      const oTop = [
        roofGrid[8][0],
        roofGrid[9][0],
        cRearWrapGrid[0][cTKnots.length - 1],
        cRearWrapGrid[0][cTKnots.length - 2],
        mkSpV(evalRwBasePt(1.0, 0.82), 1.0),
      ];
      const iTop = [0.0, 0.25, 0.50, 0.75, 1.0].map((w, k) => {
        if (k === 0) return oTop[0].slice();
        if (k === 4) return oTop[4].slice();
        const bp = qBez3(P_RW_C_TOP, P_RW_C_APEX, P_RW_C_SIDE, w);
        const ov = oTop[k];
        return [bp[0], bp[1], bp[2], ov[3], ov[4], ov[5], w, 0, 1.0];
      });
      const topSpTris = [
        [oTop[0], oTop[1], iTop[1]],
        [oTop[1], oTop[2], iTop[2]], [oTop[1], iTop[2], iTop[1]],
        [oTop[2], oTop[3], iTop[3]], [oTop[2], iTop[3], iTop[2]],
        [oTop[3], oTop[4], iTop[3]],
      ];
      addSymmetricTris(parts.body, topSpTris);
      addInnerLining(topSpTris, -0.008, -0.008, 0.006, 0.22);

      const oBot = [
        mkSpV(evalRwBasePt(1.0, 0.14), 1.0),
        mkSpV(evalRwBasePt(1.0, 0.06), 1.0),
        mkSpV(P_RW_B_APEX, 1.0),
        mkSpV(evalRwBasePt(0.93, 0.0), 0.93),
        mkSpV(P_RW_B_IN, 0.86),
      ];
      const iBot = [0.0, 0.25, 0.50, 0.75, 1.0].map((w, k) => (k === 0 ? oBot[0] : k === 4 ? oBot[4] : mkSpV(qBez3(P_RW_B_SIDE, P_RW_B_APEX, P_RW_B_IN, w), 0.95)));
      const botSpTris = [
        [oBot[0], oBot[1], iBot[1]],
        [oBot[1], oBot[2], iBot[2]], [oBot[1], iBot[2], iBot[1]],
        [oBot[2], oBot[3], iBot[3]], [oBot[2], iBot[3], iBot[2]],
        [oBot[3], oBot[4], iBot[3]],
      ];
      addSymmetricTris(parts.body, botSpTris);
      addInnerLining(botSpTris, -0.008, -0.008, 0.006, 0.22);

      // Watertight Matte-Black Rear Windshield-to-Decklid Channel Bed (`32` tris, seals the 4 mm trunk-front cowl gap!)
      const { tris: rwDeckSeal } = buildStructuredPatch(
        (u, v) => {
          const x = u * (RW_FOOT_X + 0.004);
          const zBase = zRearGlassBaseAt(x);
          const z = lerp(zBase + 0.008, zBase - 0.010, v);
          const y = evalTrunkY(Math.min(x, 0.758), zBase) - 0.0015;
          return [x, y, z];
        },
        8,
        1,
        { centerSymX: true, outwardHintFn: () => [0.08, 1.0, -0.25], aoFn: () => 0.24 },
      );
      addSymmetricTris(parts.trimBlack, rwDeckSeal);
    }

    // Continuous 4-Sided Conformal Chrome Rear Windshield Moulding wrapping right onto the C-Pillar Bend!
    {
      const halfTop = [0, 1, 2, 3, 4, 5, 6].map((i) => evalRwBasePt(rwUKnots[i], 1.0));
      const topCorner = [0.16, 0.34, 0.52, 0.70, 0.86, 1.00].map((w) => qBez3(P_RW_C_TOP, P_RW_C_APEX, P_RW_C_SIDE, w));
      const sideRight = [5, 4, 3, 2].map((j) => evalRwBasePt(1.0, rwTKnots[j]));
      const botCorner = [0.16, 0.34, 0.52, 0.70, 0.86, 1.00].map((w) => qBez3(P_RW_B_SIDE, P_RW_B_APEX, P_RW_B_IN, w));
      const halfBot = [6, 5, 4, 3, 2, 1, 0].map((i) => evalRwBasePt(rwUKnots[i], 0.0));
      const halfRwLoop = [...halfTop, ...topCorner, ...sideRight, ...botCorner, ...halfBot];
      const fullRwLoop = [
        ...halfRwLoop,
        ...halfRwLoop.slice(1, -1).reverse().map((p) => [-p[0], p[1], p[2]]),
      ];
      const rwNormalAt = (p) => {
        const nx = 0.50 * (p[0] / RW_FOOT_X);
        const ny = 0.68, nz = -0.54;
        const nl = Math.hypot(nx, ny, nz) || 1;
        return [nx / nl, ny / nl, nz / nl];
      };
      addSingleTris(
        parts.silver,
        buildConformalChromeRibbonTris(
          fullRwLoop.map((p) => ({
            p: [p[0] - 0.0008 * Math.sign(p[0]), p[1] - 0.0006, p[2] + 0.0006],
            n: rwNormalAt(p),
          })),
          { halfW: 0.0062, proudH: 0.0023, sinkH: -0.0012, closed: true },
        ),
      );
    }

    // 3) Side Windows (Front Door + Rear VIP Door + Trapezoidal Opera Quarter Pane),
    //    Split Twin Chrome B-Pillar Sashes w/ Crisp Center Door Shutline & Co-Planar Conformal Chrome Frame!
    const zBMidAt = (tH) => Z_DOOR_MID - 0.018 * tH;
    const B_SASH_GAP = 0.0016;
    const B_SASH_OUTER = 0.0268;
    const Z_OPERA_BAR = -0.875;

    const swSKnots = [0.0, 0.08, 0.19, 0.31, 0.44, 0.51, 0.57, 0.62];
    const { tris: fSwTris } = buildStructuredPatch(
      (u, sSide) => {
        const Pfront = evalArchOuter(sSide);
        const yBf = yBeltAt(Pfront[2]);
        const yRf = yRoofRailAt(clamp(Pfront[2], Z_ROOF_REAR, Z_ROOF_FRONT_SIDE));
        const tH = clamp((Pfront[1] - yBf) / Math.max(0.05, yRf - yBf), 0, 1);
        const zF = Pfront[2] - 0.003;
        const zR = zBMidAt(tH) + B_SASH_OUTER - 0.003;
        const z = lerp(zF, zR, u);
        const yTarget = lerp(yBeltAt(z) + 0.001, yRoofRailAt(clamp(z, Z_ROOF_REAR, Z_ROOF_FRONT_SIDE)) - 0.001, tH);
        const y = lerp(Pfront[1] - 0.0005, yTarget, smoothstep(0.0, 0.30, u));
        const x = lerp(Pfront[0] - 0.0045, xCabinSideAt(z, tH) - 0.0045, u);
        return [x, y, z];
      },
      8,
      swSKnots,
      {
        outwardHintFn: () => [1.0, 0.32, 0.0],
        uvFn: (u, sSide) => {
          const tN = sSide / 0.62;
          const dEdge = Math.min(u * 0.85, (1 - u) * 0.85, tN * 0.42, (1 - tN) * 0.42);
          return [clamp(dEdge / 0.046, 0.005, 0.995), 0.22];
        },
      },
    );
    addSymmetricTris(parts.glass, fSwTris);

    // Double-sided OEM Matte-Black Front Door Corner Trim Gusset tucked cleanly inside the acute front A-pillar/beltline apex
    {
      const pA = evalArchOuter(0.085);
      const g0 = [O_FOOT[0] - 0.0026, O_FOOT[1] + 0.002, O_FOOT[2] - 0.004, 0.95, 0.30, 0, 0, 0, 0.56];
      const g1 = [xBeltAt(0.968) - 0.0026, yBeltAt(0.968) + 0.002, 0.968, 0.95, 0.30, 0, 1, 0, 0.56];
      const g2 = [pA[0] - 0.0026, pA[1] - 0.001, pA[2] - 0.002, 0.95, 0.30, 0, 0, 1, 0.56];
      addSymmetricTris(parts.trimBlack, [[g0, g1, g2]]);
      addInnerLining([[g0, g1, g2]], -0.005, 0, 0, 0.24);
    }

    const rSwSKnots = [0.0, 0.08, 0.20, 0.36, 0.54, 0.70, 0.78, 0.85, 0.91, 0.96, 1.0];
    const { tris: rSwTris } = buildStructuredPatch(
      (u, sC) => {
        const [yRear, zRearRaw] = evalCPillarWindowYZ(sC);
        const yBr = yBeltAt(zRearRaw), yRr = yRoofRailAt(clamp(zRearRaw, Z_ROOF_REAR, Z_ROOF_FRONT_SIDE));
        const tRear = clamp((yRear - yBr) / Math.max(0.05, yRr - yBr), 0, 1);
        const tFront = sC;
        const zF = zBMidAt(tFront) - B_SASH_OUTER + 0.003;
        const yF = lerp(yBeltAt(zF) + 0.001, yRoofRailAt(zF) - 0.001, tFront);
        const z = lerp(zF, zRearRaw + 0.002, u);
        const tH = lerp(tFront, tRear, u);
        const yMid = lerp(yBeltAt(z) + 0.001, yRoofRailAt(clamp(z, Z_ROOF_REAR, Z_ROOF_FRONT_SIDE)) - 0.001, tH);
        const y = lerp(lerp(yF, yMid, smoothstep(0.0, 0.20, u)), yRear, smoothstep(0.75, 1.0, u));
        const x = xCabinSideAt(z, tH) - 0.0045;
        return [x, y, z];
      },
      10,
      rSwSKnots,
      {
        outwardHintFn: () => [1.0, 0.32, 0.0],
        uvFn: (u, sC) => {
          const [, zRearRaw] = evalCPillarWindowYZ(sC);
          const zCur = lerp(zBMidAt(sC) - B_SASH_OUTER, zRearRaw, u);
          const dOpera = Math.abs(zCur - Z_OPERA_BAR);
          const dEdge = Math.min(u * 0.95, (1 - u) * 0.95, sC * 0.42, (1 - sC) * 0.42, dOpera);
          return [clamp(dEdge / 0.044, 0.005, 0.995), 0.22];
        },
      },
    );
    addSymmetricTris(parts.glass, rSwTris);

    // Recessed Matte-Black Structural B-Pillar Post (creates the crisp 3.8 mm dark center door shutline!)
    {
      const { tris: bpPost } = buildStructuredPatch(
        (u, tH) => {
          const zM = zBMidAt(tH);
          const z = lerp(zM - B_SASH_OUTER, zM + B_SASH_OUTER, u);
          const [x, y] = evalCabinSidePos(z, tH);
          return [x - 0.0018, y, z];
        },
        1,
        6,
        { outwardHintFn: () => [1.0, 0.32, 0.0], aoFn: () => 0.18 },
      );
      addSymmetricTris(parts.trimBlack, bpPost);
      addInnerLining(bpPost, -0.018, 0, 0, 0.20);
    }

    // Split Twin Co-Planar Conformal Chrome B-Pillar Door Sashes (`2 x 25.2 mm` separated by 3.2 mm dark center door shutline!)
    const DRIP_HW = 0.0082;
    const BELT_HW = 0.0074;
    const PROUD_MAIN = 0.0026;
    const PROUD_SUB = 0.00246;
    for (const zOff of [+(B_SASH_GAP + B_SASH_OUTER) * 0.5, -(B_SASH_GAP + B_SASH_OUTER) * 0.5]) {
      const sashHW = (B_SASH_OUTER - B_SASH_GAP) * 0.5;
      const bStations = [0.011, 0.18, 0.38, 0.60, 0.80, 0.989].map((tH) => {
        const z = zBMidAt(tH) + zOff;
        return { p: evalCabinSidePos(z, tH), n: evalCabinSideNormal(z, tH) };
      });
      addSymmetricTris(
        parts.silver,
        buildConformalChromeRibbonTris(bStations, { halfW: sashHW, proudH: PROUD_SUB, sinkH: -0.0012, capEnds: false }),
      );
    }

    // Slender OEM Vertical Conformal Chrome Opera Quarter-Window Divider (`11.6 mm` wide at `z = -0.875 m`, nested cleanly into horizontal rail!)
    {
      const opStations = [0.011, 0.20, 0.42, 0.64, 0.82, 0.989].map((tH) => ({
        p: evalCabinSidePos(Z_OPERA_BAR, tH),
        n: evalCabinSideNormal(Z_OPERA_BAR, tH),
      }));
      addSymmetricTris(
        parts.silver,
        buildConformalChromeRibbonTris(opStations, { halfW: 0.0058, proudH: PROUD_SUB, sinkH: -0.0012, capEnds: false }),
      );
      const { tris: opBack } = buildStructuredPatch(
        (u, tH) => {
          const z = lerp(Z_OPERA_BAR - 0.0052, Z_OPERA_BAR + 0.0052, u);
          const [x, y] = evalCabinSidePos(z, tH);
          return [x - 0.004, y, z];
        },
        1,
        5,
        { outwardHintFn: () => [-1.0, -0.32, 0.0], aoFn: () => 0.22 },
      );
      addSymmetricTris(parts.trimBlack, opBack);
    }

    // Unbroken Co-Planar Outer Chrome Drip-Rail Arch (`A-Pillar -> Rounded Roof Header -> Cantrail -> Rounded C-Pillar -> Beltline`)
    // + Mitred Front & Rear Door Horizontal Beltline Chrome Mouldings (ZERO `rearDripTail` C-pillar stub, ZERO tube twist!)
    {
      const shiftInward = (p, n, tNext, prevP, dist) => {
        const refA = prevP || p;
        const refB = tNext || p;
        let tx = refB[0] - refA[0], ty = refB[1] - refA[1], tz = refB[2] - refA[2];
        const d = tx * n[0] + ty * n[1] + tz * n[2];
        tx -= d * n[0]; ty -= d * n[1]; tz -= d * n[2];
        const tl = Math.hypot(tx, ty, tz) || 1;
        tx /= tl; ty /= tl; tz /= tl;
        let bx = n[1] * tz - n[2] * ty;
        let by = n[2] * tx - n[0] * tz;
        let bz = n[0] * ty - n[1] * tx;
        const bl = Math.hypot(bx, by, bz) || 1;
        bx /= bl; by /= bl; bz /= bl;
        return [p[0] - bx * dist, p[1] - by * dist, p[2] - bz * dist];
      };

      const rawArch = [
        ...[0.0065, 0.055, 0.14, 0.23, 0.33, 0.44, 0.485, 0.53, 0.575, 0.62, 0.70, 0.78, 0.86, S_C_TAN].map((s) => evalArchOuter(s)),
        ...[0.95, 0.90, 0.84, 0.78, 0.64, 0.46, 0.28, 0.12, 0.011].map((sC) => {
          const [yC, zC] = evalCPillarWindowYZ(sC);
          const yB = yBeltAt(zC), yRr = yRoofRailAt(clamp(zC, Z_ROOF_REAR, Z_ROOF_FRONT_SIDE));
          const tH = clamp((yC - yB) / Math.max(0.05, yRr - yB), 0, 1);
          return [xCabinSideAt(zC, tH), yC, zC];
        }),
      ];
      const rawNormals = rawArch.map((p) => {
        const yB = yBeltAt(p[2]), yRr = yRoofRailAt(clamp(p[2], Z_ROOF_REAR, Z_ROOF_FRONT_SIDE));
        const tH = clamp((p[1] - yB) / Math.max(0.05, yRr - yB), 0, 1);
        return evalCabinSideNormal(p[2], tH);
      });
      const dripStations = rawArch.map((p, idx) => {
        const n = rawNormals[idx];
        const prevP = idx > 0 ? rawArch[idx - 1] : null;
        const nextP = idx < rawArch.length - 1 ? rawArch[idx + 1] : null;
        const pShifted = shiftInward(p, n, nextP, prevP, 0.0056);
        const isEnd = idx === 0 || idx === rawArch.length - 1;
        const st = { p: pShifted, n, proudH: isEnd ? PROUD_MAIN - 0.00010 : PROUD_MAIN };
        if (idx === 0) st.bDir = [0, 0, 1];
        if (idx === rawArch.length - 1) st.bDir = [0, 0, -1];
        return st;
      });
      addSymmetricTris(
        parts.silver,
        buildConformalChromeRibbonTris(dripStations, { halfW: DRIP_HW, proudH: PROUD_MAIN, sinkH: -0.0010, capEnds: false }),
      );

      const pA0 = evalArchOuter(0.0), pA1 = evalArchOuter(0.08);
      const bDirAPillar = [pA1[0] - pA0[0], pA1[1] - pA0[1], pA1[2] - pA0[2]];
      const [yC0, zC0] = evalCPillarWindowYZ(0.0), [yC1, zC1] = evalCPillarWindowYZ(0.12);
      const pC0 = [xCabinSideAt(zC0, 0.0), yC0, zC0];
      const pC1 = [xCabinSideAt(zC1, 0.12 * 0.84), yC1, zC1];
      const bDirCPillar = [pC1[0] - pC0[0], pC1[1] - pC0[1], pC1[2] - pC0[2]];

      const tBeltCenter = 0.0090;
      const zFrontBeltStart = Z_DOOR_FRONT - 0.0004;
      const zFrontBeltEnd = Z_DOOR_MID + B_SASH_GAP;
      const frontBeltStations = [0.0, 0.16, 0.36, 0.58, 0.80, 1.0].map((f, idx) => {
        const z = lerp(zFrontBeltStart, zFrontBeltEnd, f);
        const st = { p: evalCabinSidePos(z, tBeltCenter), n: evalCabinSideNormal(z, tBeltCenter) };
        if (idx === 0) st.bDir = bDirAPillar;
        return st;
      });
      addSymmetricTris(
        parts.silver,
        buildConformalChromeRibbonTris(frontBeltStations, { halfW: BELT_HW, proudH: PROUD_MAIN, sinkH: -0.0010, capEnds: true }),
      );

      const zRearBeltStart = Z_DOOR_MID - B_SASH_GAP;
      const zRearBeltEnd = Z_C_BOT - 0.0022;
      const rearBeltStations = [0.0, 0.18, 0.38, 0.60, 0.82, 1.0].map((f, idx, arr) => {
        const z = lerp(zRearBeltStart, zRearBeltEnd, f);
        const st = { p: evalCabinSidePos(z, tBeltCenter), n: evalCabinSideNormal(z, tBeltCenter) };
        if (idx === arr.length - 1) st.bDir = bDirCPillar;
        return st;
      });
      addSymmetricTris(
        parts.silver,
        buildConformalChromeRibbonTris(rearBeltStations, { halfW: BELT_HW, proudH: PROUD_MAIN, sinkH: -0.0010, capEnds: true }),
      );

      const { tris: sillLedge } = buildStructuredPatch(
        (u, v) => {
          const z = lerp(-1.60, Z_DOOR_FRONT - 0.016, v);
          const xOut = xBeltAt(z) - 0.005;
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
// 9. Structured Coachwork Panel 5: Smooth Circular-Arc Front Bumper,
//    Conformal Rounded-Corner V12 5-Bar Radiator Grille (`R = 32 mm`),
//    Rounded Crystal Headlamps (`R = 28 mm`) & Rounded Lower Bumper Lamps
// ============================================================================
function evalFrontPlan(s, y) {
  const sC = FRONT_SC;
  const zCorner = Z_NOSE_CORNER;
  const zSeam = Z_SEAM_FRONT_ARCH;
  const ySide = clamp(y, 0.202, yFenderSeamAt(zCorner));

  let zNose;
  if (y >= 0.576) {
    // Gently raked upper grille & headlamp fascia curving back toward hood bullnose
    const tU = clamp((y - 0.576) / (0.822 - 0.576), 0, 1);
    zNose = lerp(2.568, 2.542, Math.pow(tU, 1.12));
  } else if (y >= 0.442) {
    // Purely Convex C^2 Elliptical-Arc Upper Kamui Black Front Bumper (`y in [0.442, 0.576]`, zero inflection pinch bands!)
    const uB = clamp((0.576 - y) / (0.576 - 0.442), 0, 1);
    zNose = 2.568 + 0.066 * Math.sin(uB * 0.56 * Math.PI);
  } else if (y >= 0.346) {
    // Sleek 96 mm Bright Chrome middle front bumper blade (`y in [0.346, 0.442]`) with lush +5.0 mm vertical crown
    const tM = (0.442 - y) / (0.442 - 0.346);
    zNose = lerp(2.633, 2.612, Math.pow(tM, 1.28)) + 0.0050 * Math.sin(tM * Math.PI);
  } else {
    // Smooth circular-arc lower roll into tucked dark under-bumper chin spoiler (`y in [0.202, 0.346]`)
    const tL = clamp((0.346 - y) / (0.346 - 0.202), 0, 1);
    zNose = lerp(2.612, 2.512, Math.pow(tL, 1.42));
  }

  const shelfProud = y <= 0.576 ? 0.012 * Math.sin(clamp((0.576 - y) / 0.134, 0, 1) * 0.5 * Math.PI) * smoothstep(0.20, 0.30, y) : 0.0;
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

  // Wide, lush elliptic luxury corner sweep (`p1x = 0.50 * xCorner`, `maxDz2 = 0.85 * |zNose - p3z|`)!
  const p0x = 0.0, p0z = zNose;
  const p1x = 0.50 * xCorner, p1z = zNose;
  const p3x = xCorner, p3z = zCorner;
  const maxDz2 = Math.max(0.010, 0.85 * Math.abs(zNose - p3z));
  const L2 = Math.min((sC / 2.6) * Math.abs(dzFlank), maxDz2);
  const scale2 = Math.abs(dzFlank) > 1e-5 ? L2 / Math.abs(dzFlank) : (sC / 2.6);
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
    for (let it = 0; it < 20; it++) {
      const mid = (lo + hi) * 0.5;
      if (evalFrontPlan(mid, y)[0] < targetX) lo = mid; else hi = mid;
    }
    return (lo + hi) * 0.5;
  }

  function evalFrontSurfByX(x, y) {
    const s = findFrontSForX(Math.max(0, x), y);
    return evalFrontSurfByS(s, y);
  }

  function evalFrontSurfByS(s, y) {
    const [xp, zp, nxH, nzH] = evalFrontPlan(s, y);
    const yLo = Math.max(0.202, y - 0.002), yHi = Math.min(0.820, y + 0.002);
    const [xHi, zHi] = evalFrontPlan(s, yHi);
    const [xLo, zLo] = evalFrontPlan(s, yLo);
    const invDy = 1.0 / Math.max(1e-5, yHi - yLo);
    const dxdy = (xHi - xLo) * invDy;
    const dzdy = (zHi - zLo) * invDy;
    const ny = -(dxdy * nxH + dzdy * nzH);
    const nl = Math.hypot(nxH, ny, nzH) || 1;
    return [xp, y, zp, nxH / nl, ny / nl, nzH / nl];
  }

  // True 3D physical horizontal arc-length LUT `ell(s)` in meters along `y = 0.690` so wrapped headlamp corners
  // across `s = FRONT_SC = 0.68` remain exact isometric circular arcs with uniform bezel/lip width!
  const N_FRONT_ARC = 320;
  const FRONT_ARC_LUT = new Float64Array(N_FRONT_ARC + 1);
  {
    let [px, pz] = evalFrontPlan(0, 0.690);
    for (let i = 1; i <= N_FRONT_ARC; i++) {
      const [cx, cz] = evalFrontPlan(i / N_FRONT_ARC, 0.690);
      FRONT_ARC_LUT[i] = FRONT_ARC_LUT[i - 1] + Math.hypot(cx - px, cz - pz);
      px = cx; pz = cz;
    }
  }
  function frontArcFromS(s) {
    const sc = clamp(s, 0, 1) * N_FRONT_ARC;
    const idx = Math.min(N_FRONT_ARC - 1, Math.floor(sc));
    return lerp(FRONT_ARC_LUT[idx], FRONT_ARC_LUT[idx + 1], sc - idx);
  }
  function frontSFromArc(ell) {
    const target = clamp(ell, 0, FRONT_ARC_LUT[N_FRONT_ARC]);
    let lo = 0, hi = N_FRONT_ARC;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (FRONT_ARC_LUT[mid] <= target) lo = mid; else hi = mid;
    }
    const span = Math.max(1e-9, FRONT_ARC_LUT[hi] - FRONT_ARC_LUT[lo]);
    return (lo + (target - FRONT_ARC_LUT[lo]) / span) / N_FRONT_ARC;
  }
  const evalFrontPlanByArc = (ell, y) => evalFrontPlan(frontSFromArc(ell), y);
  const evalFrontSurfByArc = (ell, y) => evalFrontSurfByS(frontSFromArc(ell), y);

  const ySillNoseC = yFenderSeamAt(Z_NOSE_CORNER);

  function findCrownUForX(xC) {
    let loU = 0.0, hiU = 1.0;
    for (let it = 0; it < 16; it++) {
      const midU = 0.5 * (loU + hiU);
      if (evalFrontCrownPatchPos(midU, 1.0)[0] < xC) loU = midU; else hiU = midU;
    }
    return 0.5 * (loU + hiU);
  }

  function evalFrontTopSeam(s) {
    if (s >= FRONT_SC) {
      const u = (s - FRONT_SC) / (1.0 - FRONT_SC);
      const zT = lerp(Z_NOSE_CORNER, Z_SEAM_FRONT_ARCH, u);
      const yT = yFenderSeamAt(zT);
      const [nxS, nyS, nzS] = evalSideNormal(zT, yT);
      return [xSillAt(zT), yT, zT, nxS, nyS, nzS, -1.0];
    }
    const [xP] = evalFrontPlan(s, ySillNoseC);
    const xMaxC = xSillAt(Z_NOSE_CORNER);
    const xC = Math.min(xP, xMaxC);
    const xCrown0 = evalFrontCrownPatchPos(0.0, 1.0)[0];
    if (xC < xCrown0 - 1e-4) {
      const zT = zNoseHeaderAt(xC);
      const [nxF, nyF, nzF] = evalFrontSurfByS(s, 0.814).slice(3);
      return [xC, evalHoodY(xC, zT) - 0.0006, zT, nxF, nyF, nzF, -1.0];
    }
    // Exact binary-search inversion of `evalFrontCrownPatchPos(uCrown, 1.0)[0] === xC` so position & normal weld 1:1 to `fCrownGrid`!
    const uCr = xC <= xCrown0 + 1e-5 ? 0.0 : findCrownUForX(xC);
    const ptN = evalFrontCrownPatchPtAndNormal(uCr, 1.0);
    return [ptN[0], ptN[1], ptN[2], ptN[3], ptN[4], ptN[5], uCr];
  }

  // World-X aligned front grid columns (`u <= U_F_SPLIT` -> exact X in `[0..0.7362 m]`), co-sampling
  // every `fCrownGrid` front-edge vertex (`uc = 0.0..0.94`) across `(U_F_SPLIT..FRONT_SC)` and every flank crown knot across `[FRONT_SC..1.0]`!
  const U_F_SPLIT = 0.50;
  const X_F_MAX = 0.7362;
  const fXTargets = [0.000, 0.172, 0.428, 0.444, 0.552, 0.562, 0.700, X_F_MAX];
  const sMaxNoseC = findFrontSForX(X_F_MAX, ySillNoseC);
  const fCrownCoKnots = [0.0, 0.20, 0.40, 0.58, 0.74, 0.86, 0.94]
    .map((uc) => {
      const xCr = evalFrontCrownPatchPos(uc, 1.0)[0];
      const sCr = findFrontSForX(xCr, ySillNoseC);
      return lerp(U_F_SPLIT, FRONT_SC, (sCr - sMaxNoseC) / Math.max(1e-5, FRONT_SC - sMaxNoseC));
    })
    .filter((uk) => uk > U_F_SPLIT + 0.0003 && uk < FRONT_SC - 0.002);
  const uCrown0 = fCrownCoKnots[0];
  const uKnotsF = [
    ...fXTargets.map((xx) => (xx / X_F_MAX) * U_F_SPLIT),
    ...fCrownCoKnots,
    FRONT_SC, S_F_HL_WRAP, S_F_TURN_WRAP, 0.795, 0.885, 1.00,
  ];
  const iuCrown0 = uKnotsF.indexOf(uCrown0);
  const iuHLWrap = uKnotsF.indexOf(S_F_HL_WRAP);
  const iuTurnWrap = uKnotsF.indexOf(S_F_TURN_WRAP);
  const iuSideMarker = uKnotsF.indexOf(0.795);

  const yKnotsF = [
    0.202, 0.252, 0.304, 0.346,
    0.365, 0.395, 0.425,
    0.436, 0.442,
    0.468, 0.494,
    0.522, 0.542, 0.560, 0.576,
    0.588, 0.690, 0.792, 0.814,
    0.820, 0.826,
  ];

  function frontSFromU(u, y) {
    const yC = clamp(y, 0.202, 0.814);
    if (u <= U_F_SPLIT + 1e-6) return findFrontSForX((u / U_F_SPLIT) * X_F_MAX, yC);
    if (u < FRONT_SC) {
      const sMax = findFrontSForX(X_F_MAX, yC);
      return lerp(sMax, FRONT_SC, (u - U_F_SPLIT) / (FRONT_SC - U_F_SPLIT));
    }
    return u;
  }

  const evalFrontFasciaPt = (u, yRef) => {
    const sTop = frontSFromU(u, ySillNoseC);
    const [xTop, yTop, zTop, nxT, nyT, nzT, uCr] = evalFrontTopSeam(sTop);
    // Exact G^1 Cubic-Hermite Circular-Arc Bullnose (`iv = 17..20`) on the front fender nose (`u in [uCrown0..FRONT_SC)`),
    // matching both position & unit tangent of the vertical headlamp fascia at `iv = 17` and `fCrownGrid` at `iv = 20`!
    if (uCr >= 0.0 && u < FRONT_SC && yRef > 0.792) {
      let fN;
      if (yRef <= 0.814) fN = (1.0 / 3.0) * ((yRef - 0.792) / (0.814 - 0.792));
      else if (yRef <= 0.820) fN = lerp(1.0 / 3.0, 2.0 / 3.0, (yRef - 0.814) / (0.820 - 0.814));
      else fN = lerp(2.0 / 3.0, 1.0, (yRef - 0.820) / (0.826 - 0.820));

      const s17 = frontSFromU(u, 0.792);
      const p0 = evalFrontSurfByS(s17, 0.792);
      const p0Lo = evalFrontSurfByS(frontSFromU(u, 0.784), 0.784);
      let t0x = p0[0] - p0Lo[0], t0y = p0[1] - p0Lo[1], t0z = p0[2] - p0Lo[2];
      const l0 = Math.hypot(t0x, t0y, t0z) || 1;
      t0x /= l0; t0y /= l0; t0z /= l0;

      // Exact instantaneous upward-and-backward unit tangent `-dP/dv` entering `fCrownGrid` at `v = 1.0`
      const pCrIn = evalFrontCrownPatchPos(uCr, 0.9985);
      let t1x = pCrIn[0] - xTop, t1y = pCrIn[1] - yTop, t1z = pCrIn[2] - zTop;
      const l1 = Math.hypot(t1x, t1y, t1z) || 1;
      t1x /= l1; t1y /= l1; t1z /= l1;

      // Goldapp's exact circular-arc Hermite tangent magnitude `4 * R * tan(dTheta / 4)` for constant G^2 curvature!
      const chord = Math.hypot(xTop - p0[0], yTop - p0[1], zTop - p0[2]);
      const dTheta = Math.acos(clamp(t0x * t1x + t0y * t1y + t0z * t1z, -1.0, 1.0));
      const mScale = dTheta > 0.02
        ? (2.0 * chord / Math.sin(0.5 * dTheta)) * Math.tan(0.25 * dTheta)
        : chord;
      const f2 = fN * fN, f3 = f2 * fN;
      const h00 = 2 * f3 - 3 * f2 + 1;
      const h10 = f3 - 2 * f2 + fN;
      const h01 = -2 * f3 + 3 * f2;
      const h11 = f3 - f2;
      const xB = h00 * p0[0] + h10 * mScale * t0x + h01 * xTop + h11 * mScale * t1x;
      const yB = h00 * p0[1] + h10 * mScale * t0y + h01 * yTop + h11 * mScale * t1y;
      const zB = h00 * p0[2] + h10 * mScale * t0z + h01 * zTop + h11 * mScale * t1z;

      const dh00 = 6 * f2 - 6 * fN;
      const dh10 = 3 * f2 - 4 * fN + 1;
      const dh01 = -6 * f2 + 6 * fN;
      const dh11 = 3 * f2 - 2 * fN;
      const tx = dh00 * p0[0] + dh10 * mScale * t0x + dh01 * xTop + dh11 * mScale * t1x;
      const ty = dh00 * p0[1] + dh10 * mScale * t0y + dh01 * yTop + dh11 * mScale * t1y;
      const tz = dh00 * p0[2] + dh10 * mScale * t0z + dh01 * zTop + dh11 * mScale * t1z;

      // Spherical-linear normal rotation (`slerp`) projected orthogonal to `t` -> uniform angular rate across all 3 rows!
      const nOmega = Math.acos(clamp(p0[3] * nxT + p0[4] * nyT + p0[5] * nzT, -1.0, 1.0));
      let w0 = 1.0 - fN, w1 = fN;
      if (nOmega > 0.02) {
        const invSin = 1.0 / Math.sin(nOmega);
        w0 = Math.sin((1.0 - fN) * nOmega) * invSin;
        w1 = Math.sin(fN * nOmega) * invSin;
      }
      let nxB = w0 * p0[3] + w1 * nxT, nyB = w0 * p0[4] + w1 * nyT, nzB = w0 * p0[5] + w1 * nzT;
      const tLen2 = tx * tx + ty * ty + tz * tz;
      if (tLen2 > 1e-9 && fN > 1e-4 && fN < 0.9999) {
        const dotNT = (nxB * tx + nyB * ty + nzB * tz) / tLen2;
        nxB -= dotNT * tx; nyB -= dotNT * ty; nzB -= dotNT * tz;
      }
      const nlB = Math.hypot(nxB, nyB, nzB) || 1;
      return [xB, yB, zB, nxB / nlB, nyB / nlB, nzB / nlB];
    }
    const y18 = Math.min(0.814, 0.792 + 0.65 * Math.max(0.004, yTop - 0.792));
    if (yRef <= 0.814) {
      const y = yRef <= 0.792 ? yRef : lerp(0.792, y18, (yRef - 0.792) / (0.814 - 0.792));
      const s = frontSFromU(u, y);
      if (u >= 0.999) {
        const [x0, z0] = evalFrontPlan(s, y);
        const [nxS, nyS, nzS] = evalSideNormal(z0, y);
        return [x0, y, z0, nxS, nyS, nzS];
      }
      return evalFrontSurfByS(s, y);
    }
    const fU = (yRef - 0.814) / (0.826 - 0.814);
    const y = lerp(y18, yTop, fU);
    if (u >= 0.999) {
      const [x0, z0] = evalFrontPlan(1.0, y);
      const [nxS, nyS, nzS] = evalSideNormal(z0, y);
      return [x0, y, z0, nxS, nyS, nzS];
    }
    const [xPlan18, zPlan18] = evalFrontPlan(frontSFromU(u, y18), y18);
    const [xPlan, zPlan] = evalFrontPlan(sTop, y);
    const [xPlan18S, zPlan18S] = evalFrontPlan(sTop, y18);
    const [xPlanTop, zPlanTop] = evalFrontPlan(sTop, yTop);
    const x = xPlan + lerp(xPlan18 - xPlan18S, xTop - xPlanTop, smoothstep(0.0, 1.0, fU));
    const z = zPlan + lerp(zPlan18 - zPlan18S, zTop - zPlanTop, Math.pow(fU, 1.85));
    const [, , , nx0, ny0, nz0] = evalFrontSurfByS(sTop, Math.min(0.818, y));
    const wCrown = smoothstep(0.0, 1.0, fU) * smoothstep(U_F_SPLIT, U_F_SPLIT + 0.015, u);
    let nx = lerp(nx0, nxT, wCrown);
    let ny = lerp(ny0, nyT, wCrown);
    let nz = lerp(nz0, nzT, wCrown);
    if (u < 1e-5) nx = 0;
    const nl = Math.hypot(nx, ny, nz) || 1;
    return [x, y, z, nx / nl, ny / nl, nz / nl];
  };

  const isFrontOpeningCell = (iu, iv) => (
    (iu >= 1 && iu < 4 && iv >= 4 && iv < 6) ||
    (iu >= 5 && iu < iuTurnWrap && iv >= 4 && iv < 6) ||
    (iu >= 0 && iu < 2 && iv >= 14 && iv < 18) ||
    (iu >= 3 && iu < iuHLWrap && iv >= 15 && iv < 17)
  );

  // 1) Upper Kamui Black Front Bumper Bar & Fascia (`iv >= 8`, `y >= 0.442`)
  const { tris: fUpperTris, grid: fGrid } = buildStructuredPatch(
    evalFrontFasciaPt,
    uKnotsF,
    yKnotsF,
    {
      centerSymX: true,
      outwardHintFn: (u, yRef) => {
        const s = frontSFromU(u, Math.min(0.814, yRef));
        const [, , nxH, nzH] = evalFrontPlan(s, Math.min(0.814, yRef));
        const nyH = yRef >= 0.515 && yRef <= 0.576 ? 0.65 : yRef > 0.80 ? 0.35 : 0.0;
        return [nxH, nyH, nzH];
      },
      skipCellFn: (_u0, _u1, _y0, _y1, iu, iv) => (
        iv < 8 || isFrontOpeningCell(iu, iv) || (iu === iuSideMarker && iv === 9) || (iu === iuCrown0 - 1 && iv >= 18)
      ),
      aoFn: () => 1.0,
    },
  );
  addSymmetricTris(parts.body, fUpperTris);
  // Clean rolled shutline return along the front-fender side of the hood-to-fender bullnose parting gap (`iu === iuCrown0, iv 17..20`)
  if (iuCrown0 > 0) {
    emitRolledEdgeFlange(parts.body, [17, 18, 19, 20].map((iv) => fGrid[iuCrown0][iv]), -0.002, -0.004, -0.006, { flip: true });
  }

  // Rounded-Pill Amber Side-Marker on Black Upper Bumper Flank (`s in [0.804..0.876], iv 9..10`)
  emitConformalRoundedOpening({
    grid: fGrid, iu0: iuSideMarker, iu1: iuSideMarker + 1, iv0: 9, iv1: 10,
    halfSym: false,
    collarPart: parts.body, lipPart: parts.silver, cavPart: parts.amber,
    evalSurfByParam: evalFrontSurfByS,
    paramInAtY: () => 0.804,
    paramOutAtY: () => 0.876,
    y0: 0.471, y1: 0.491,
    rIn: 0.014, rOut: 0.014, rYIn: 0.008, rYOut: 0.008,
    lipProud: 0.0010, lipWidth: 0.0022, lipDepth: 0.0015, cavDepth: 0.0018,
    emitBackplate: true,
  });

  // 2) Bright Chrome Top Bumper Bead (`iv === 7`, `y in [0.436, 0.442]`)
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
      skipCellFn: (_u0, _u1, _y0, _y1, _iu, iv) => iv !== 7,
      aoFn: () => 1.0,
    },
  );
  addSymmetricTris(parts.silver, fChromeBead);

  // 3) Sleek 96 mm Bright Chrome Middle Front Bumper Blade (`iv in [3..7)`, `y in [0.346, 0.436]`)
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
      skipCellFn: (_u0, _u1, _y0, _y1, iu, iv) => iv < 3 || iv >= 7 || isFrontOpeningCell(iu, iv),
      aoFn: () => 1.0,
    },
  );
  addSymmetricTris(parts.lowerCladding, fChromeBand);

  // 4) Unified Metallic Silver-Grey Lower Front Bumper Valance (`iv < 3`, `y in [0.202, 0.346]` -> continuous grey lower two-tone!)
  const { tris: fLowerValance } = buildStructuredPatch(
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
      skipCellFn: (_u0, _u1, _y0, _y1, _iu, iv) => iv >= 3,
      aoFn: (_u, yRef) => lerp(0.84, 1.00, smoothstep(0.202, 0.346, yRef)),
    },
  );
  addSymmetricTris(parts.lowerCladding, fLowerValance);

  emitRolledEdgeFlange(parts.body, Array.from({ length: 7 }, (_, k) => fGrid[uKnotsF.length - 1][8 + k]), -0.014, 0, 0);
  emitRolledEdgeFlange(parts.lowerCladding, Array.from({ length: 8 }, (_, k) => fGrid[uKnotsF.length - 1][k]), -0.014, 0, 0);
  emitRolledEdgeFlange(parts.undercarriage, Array.from({ length: uKnotsF.length }, (_, iu) => fGrid[iu][0]), 0, 0.004, -0.032, { aoOuter: 0.32, aoInner: 0.18 });

  // 9A. Rounded-Corner Lower Chrome-Bumper Cooling Intake + Inboard Fog Lamp (`iu 1..4, iv 4..6`, `R = 15 mm`)
  emitConformalRoundedOpening({
    grid: fGrid, iu0: 1, iu1: 4, iv0: 4, iv1: 6,
    halfSym: false,
    collarPart: parts.lowerCladding, lipPart: parts.lowerCladding, cavPart: parts.trimBlack,
    evalSurfByParam: evalFrontSurfByX,
    paramInAtY: () => 0.180,
    paramOutAtY: () => 0.544,
    y0: 0.370, y1: 0.420,
    rIn: 0.015, rOut: 0.015,
    lipProud: 0.0012, lipWidth: 0.0038, lipDepth: 0.005, cavDepth: 0.038,
    emitBackplate: true,
  });
  for (const ry of [0.386, 0.404]) {
    const { tris: lSlat } = buildStructuredPatch(
      (u, v) => {
        const y = ry + lerp(-0.0020, 0.0020, v);
        const s = findFrontSForX(lerp(0.188, 0.456, u), y);
        const [x, z, nxH, nzH] = evalFrontPlan(s, y);
        const d = v === 0.5 ? 0.009 : 0.017;
        return [x - nxH * d, y, z - nzH * d];
      },
      3, [0.0, 0.5, 1.0],
      { outwardHintFn: () => [0.1, 0.1, 0.98], aoFn: (_u, v) => (v === 0.5 ? 0.68 : 0.28) },
    );
    addSymmetricTris(parts.trimBlack, lSlat);
  }
  {
    const fY0 = 0.374, fY1 = 0.416, fR = 0.011;
    const { tris: fogRefl } = buildStructuredPatch(
      (u, v) => {
        const y = lerp(fY0, fY1, v);
        const insO = circularCornerInset(y, fY0, fY1, fR, fR);
        const s = findFrontSForX(lerp(0.462, 0.540 - insO, u), y);
        const [x, z, nxH, nzH] = evalFrontPlan(s, y);
        const d = 0.008 + 0.008 * Math.sin(u * Math.PI) * Math.sin(v * Math.PI);
        return [x - nxH * d, y, z - nzH * d];
      },
      4, ROUND_V_KNOTS,
      { outwardHintFn: () => [0.22, 0, 0.97], aoFn: () => 0.96 },
    );
    const { tris: fogLens } = buildStructuredPatch(
      (u, v) => {
        const y = lerp(fY0, fY1, v);
        const insO = circularCornerInset(y, fY0, fY1, fR, fR);
        const s = findFrontSForX(lerp(0.461, 0.540 - insO, u), y);
        const [x, z, nxH, nzH] = evalFrontPlan(s, y);
        return [x - nxH * 0.0028, y, z - nzH * 0.0028];
      },
      4, ROUND_V_KNOTS,
      { outwardHintFn: () => [0.22, 0, 0.97] },
    );
    addSymmetricTris(parts.headlamp, fogRefl);
    addSymmetricTris(parts.clearLens, fogLens);
  }

  // 9B. Rounded-Corner Lower Chrome-Bumper Clear/Fluted Turn-Signal & Cornering Unit (`81511/81521`: `iu 5..iuTurnWrap, iv 4..6`, `R = 15 mm`)
  {
    const sTurnIn = findFrontSForX(0.568, 0.395);
    const sTurnOut = S_F_TURN_WRAP - 0.005;
    emitConformalRoundedOpening({
      grid: fGrid, iu0: 5, iu1: iuTurnWrap, iv0: 4, iv1: 6,
      halfSym: false,
      collarPart: parts.lowerCladding, lipPart: parts.silver, cavPart: parts.silver,
      evalSurfByParam: evalFrontSurfByS,
      paramInAtY: () => sTurnIn,
      paramOutAtY: () => sTurnOut,
      y0: 0.370, y1: 0.420,
      rIn: 0.022, rOut: 0.018, rYIn: 0.014, rYOut: 0.014,
      lipProud: 0.0014, lipWidth: 0.0032, lipDepth: 0.004, cavDepth: 0.022,
      emitBackplate: false,
    });

    const tY0 = 0.373, tY1 = 0.417;
    const { tris: lowTurnSilver } = buildStructuredPatch(
      (u, v) => {
        const y = lerp(tY0, tY1, v);
        const insI = circularCornerInset(y, tY0, tY1, 0.011, 0.011) * (0.018 / 0.011);
        const insO = circularCornerInset(y, tY0, tY1, 0.011, 0.011) * (0.015 / 0.011);
        const s = lerp(sTurnIn + 0.003 + insI, sTurnOut - 0.003 - insO, u);
        const [x, z, nxH, nzH] = evalFrontPlan(s, y);
        const dome = 0.006 * Math.sin(u * Math.PI) * Math.sin(v * Math.PI);
        const flute = 0.0008 * Math.cos(u * 14 * Math.PI);
        const d = 0.009 + dome + flute;
        return [x - nxH * d, y, z - nzH * d];
      },
      8, ROUND_V_KNOTS,
      {
        outwardHintFn: (u) => {
          const [, , nxH, nzH] = evalFrontPlan(lerp(sTurnIn, sTurnOut, u), 0.395);
          return [nxH, 0, nzH];
        },
        aoFn: () => 0.98,
      },
    );
    addSymmetricTris(parts.headlamp, lowTurnSilver);

    {
      const sA = findFrontSForX(0.655, 0.395);
      const [xA, zA, nxA, nzA] = evalFrontPlan(sA, 0.395);
      addSymmetricTris(parts.amber, buildSuperellipsoidTris({
        cx: xA - nxA * 0.011, cy: 0.395, cz: zA - nzA * 0.011, rx: 0.020, ry: 0.012, rz: 0.008, latSegs: 5, lonSegs: 10,
      }));
    }

    const { tris: lowTurnCover } = buildStructuredPatch(
      (u, v) => {
        const y = lerp(tY0, tY1, v);
        const insI = circularCornerInset(y, tY0, tY1, 0.011, 0.011) * (0.018 / 0.011);
        const insO = circularCornerInset(y, tY0, tY1, 0.011, 0.011) * (0.015 / 0.011);
        const s = lerp(sTurnIn + 0.002 + insI, sTurnOut - 0.002 - insO, u);
        const [x, z, nxH, nzH] = evalFrontPlan(s, y);
        const dome = 0.0018 * Math.sin(u * Math.PI) * Math.sin(v * Math.PI);
        return [x - nxH * (0.0022 - dome), y, z - nzH * (0.0022 - dome)];
      },
      8, ROUND_V_KNOTS,
      {
        outwardHintFn: (u) => {
          const [, , nxH, nzH] = evalFrontPlan(lerp(sTurnIn, sTurnOut, u), 0.395);
          return [nxH, 0, nzH];
        },
      },
    );
    addSymmetricTris(parts.clearLens, lowTurnCover);
  }

  // 9C. Conformal Rounded-Trapezoid V12 Radiator Grille (`iu 0..2, iv 14..18`: `y in [0.584, 0.808]`, `R = 34 mm` 6-segment circular-arc corners!)
  //     Continuous 3D Half-Round Chrome Hoop + 5 Bright Horizontal Chrome Bars + 37-Rib Dark Micro-Mesh + Rounded Gold Phoenix Shield!
  {
    const yG0 = 0.584, yG1 = 0.808;
    const rGrille = 0.034;
    const xGrilleOuterLineAt = (y) => lerp(0.386, 0.418, clamp((y - yG0) / (yG1 - yG0), 0, 1));

    emitConformalRoundedOpening({
      grid: fGrid, iu0: 0, iu1: 2, iv0: 14, iv1: 18,
      halfSym: true,
      collarPart: parts.body,
      lipPart: parts.silver,
      cavPart: parts.trimBlack,
      evalSurfByParam: evalFrontSurfByX,
      paramInAtY: () => 0.0,
      paramOutAtY: xGrilleOuterLineAt,
      y0: yG0, y1: yG1,
      rIn: 0.0, rOut: rGrille,
      lipProud: 0.0056,
      lipWidth: 0.0155,
      lipDepth: 0.005,
      cavDepth: 0.034,
      emitBackplate: true,
    });

    // Exact inner opening width inside the 15.5 mm chrome hoop at any height `y`
    const yGIn0 = yG0 + 0.0155, yGIn1 = yG1 - 0.0155, rGIn = Math.max(0.016, rGrille - 0.010);
    const xGrilleInnerSpanAt = (y) => {
      const ins = circularCornerInset(y, yGIn0, yGIn1, rGIn, rGIn);
      return Math.max(0.05, (xGrilleOuterLineAt(y) - 0.0155) - ins);
    };

    // Recessed Fine Dark-Gunmetal Vertical Micro-Mesh (`37` ultra-fine vertical ribs clipped cleanly inside the rounded hoop!)
    for (let k = 0; k <= 18; k++) {
      const bx = k * 0.0205;
      if (bx > 0.382) continue;
      let yLoM = yGIn0 + 0.002, yHiM = yGIn1 - 0.002;
      while (yLoM < 0.69 && xGrilleInnerSpanAt(yLoM) < bx) yLoM += 0.003;
      while (yHiM > 0.70 && xGrilleInnerSpanAt(yHiM) < bx) yHiM -= 0.003;
      if (yHiM - yLoM < 0.02) continue;
      const yMidM = 0.5 * (yLoM + yHiM), hHalfM = 0.5 * (yHiM - yLoM);
      const s = findFrontSForX(bx, yMidM);
      const [, zMid] = evalFrontPlan(s, yMidM);
      if (k === 0) {
        addBox(parts.trimBlack, 0, yMidM, zMid - 0.011, 0.0014, hHalfM, 0.004, 0.56);
      } else {
        for (const sgn of [1, -1]) {
          addBox(parts.trimBlack, sgn * bx, yMidM, zMid - 0.011, 0.0011, hHalfM, 0.004, 0.56);
        }
      }
    }

    // 5 Prominent Bright Horizontal Chrome Bars (`y = 0.624, 0.660, 0.696, 0.732, 0.768`), meeting the rounded chrome hoop cleanly!
    for (const hy of [0.624, 0.660, 0.696, 0.732, 0.768]) {
      const xMaxBar = xGrilleInnerSpanAt(hy) + 0.002;
      const { tris: hChromeBar } = buildStructuredPatch(
        (u, v) => {
          const y = hy + lerp(-0.0028, 0.0028, v);
          const x = u * xMaxBar;
          const s = findFrontSForX(x, y);
          const [, z] = evalFrontPlan(s, y);
          const profZ = Math.sin(v * Math.PI) * 0.0052;
          return [x, y, z - 0.0035 + profZ];
        },
        7, [0.0, 0.35, 0.65, 1.0],
        { centerSymX: true, outwardHintFn: () => [0, 0.08, 0.99], aoFn: () => 1.0 },
      );
      addSymmetricTris(parts.silver, hChromeBar);
    }

    // Central Rounded-Rect Chrome-Bezel Gold Phoenix (`鳳凰`) Grille Emblem (`x = 0, y = 0.696`)
    const [, zEmb] = evalFrontPlan(0, 0.696);
    addSingleTris(parts.silver, buildSuperellipsoidTris({
      cx: 0, cy: 0.696, cz: zEmb + 0.0045, rx: 0.025, ry: 0.032, rz: 0.0048, ex: 0.52, ey: 0.52, ez: 0.58, latSegs: 6, lonSegs: 16,
    }));
    addSingleTris(parts.trimBlack, buildSuperellipsoidTris({
      cx: 0, cy: 0.696, cz: zEmb + 0.0065, rx: 0.021, ry: 0.028, rz: 0.0042, ex: 0.52, ey: 0.52, ez: 0.58, latSegs: 5, lonSegs: 14,
    }));
    parts.badgeDecal.addFlatQuad(
      [-0.019, 0.671, zEmb + 0.0110],
      [0.019, 0.671, zEmb + 0.0110],
      [0.019, 0.721, zEmb + 0.0110],
      [-0.019, 0.721, zEmb + 0.0110],
      [0.04, 0.46], [0.46, 0.46], [0.46, 0.04], [0.04, 0.04], 1.0,
    );
  }

  // 9D. Conformal Isometric-Circular-Arc Multi-Reflector Crystal Headlamps (`OEM Koito 81110-40040`, `iu 3..iuHLWrap, iv 15..17`, `R = 28..29 mm` 6-segment circular-arc corners!)
  //     Parameterized by true physical horizontal arc-length `ell` (meters) so the outer rounded corner wraps smoothly around the front corner
  //     and extends gently onto the front fender side (`z = 2.442..2.452 m`) with exact isometric `R = 28 mm` circular arcs & uniform `2.8 mm` bezel!
  {
    const hlY0 = 0.594, hlY1 = 0.786;
    const rHLIn = 0.029, rHLOut = 0.028;
    const xHLInAt = (y) => lerp(0.450, 0.468, clamp((y - hlY0) / (hlY1 - hlY0), 0, 1));
    const ellHLInAt = (y) => frontArcFromS(findFrontSForX(xHLInAt(y), y));
    const ellOutBot = frontArcFromS(0.6995), ellOutTop = frontArcFromS(0.6915);
    const ellHLOutAt = (y) => lerp(ellOutBot, ellOutTop, clamp((y - hlY0) / (hlY1 - hlY0), 0, 1));
    const ellHLInMid = ellHLInAt(0.690), ellHLOutMid = ellHLOutAt(0.690);

    emitConformalRoundedOpening({
      grid: fGrid, iu0: 3, iu1: iuHLWrap, iv0: 15, iv1: 17,
      halfSym: false,
      collarPart: parts.body,
      lipPart: parts.trimBlack,
      cavPart: parts.silver,
      evalSurfByParam: evalFrontSurfByArc,
      paramInAtY: ellHLInAt,
      paramOutAtY: ellHLOutAt,
      y0: hlY0, y1: hlY1,
      rIn: rHLIn, rOut: rHLOut, rYIn: rHLIn, rYOut: rHLOut,
      lipProud: 0.0008,
      lipWidth: 0.0028,
      lipDepth: 0.0044,
      cavDepth: 0.024,
      emitBackplate: false,
    });

    const yR0 = hlY0 + 0.0032, yR1 = hlY1 - 0.0032;
    const rRI = rHLIn - 0.0022, rRO = rHLOut - 0.0022;
    const hlU = [
      0.0, 0.030, 0.115, 0.210, 0.304, 0.316, 0.328,
      0.440, 0.551, 0.662, 0.774, 0.786, 0.798,
      0.834, 0.870, 0.904, 0.938, 0.968, 0.986, 1.0,
    ];
    const hlV = [0.0, 0.055, 0.16, 0.28, 0.365, 0.38, 0.395, 0.54, 0.69, 0.84, 0.945, 1.0];

    // Stepped Mirror-Chrome Perimeter Frame + Dual Deep Parabolic Crystal Bowls + Wraparound Vertical-Fluted Corner Prism Chamber (`OEM 81110-40040`)
    const { tris: hlReflector } = buildStructuredPatch(
      (u, v) => {
        const y = lerp(yR0, yR1, v);
        const insI = circularCornerInset(y, yR0, yR1, rRI, rRI);
        const insO = circularCornerInset(y, yR0, yR1, rRO, rRO);
        const ellMin = ellHLInAt(y) + 0.0032 + insI;
        const ellMax = ellHLOutAt(y) - 0.0032 - insO;
        const ell = lerp(ellMin, ellMax, u);
        const [x, z, nxH, nzH] = evalFrontPlanByArc(ell, y);

        const uInb = clamp((u - 0.030) / (0.304 - 0.030), 0, 1);
        const uMain = clamp((u - 0.328) / (0.774 - 0.328), 0, 1);
        const uWrap = clamp((u - 0.798) / (0.968 - 0.798), 0, 1);
        const vLow = clamp((v - 0.055) / (0.365 - 0.055), 0, 1);
        const vHigh = clamp((v - 0.395) / (0.945 - 0.395), 0, 1);
        const vFull = clamp((v - 0.055) / (0.945 - 0.055), 0, 1);

        let bowlDepth = 0.0;
        if (u >= 0.030 && u <= 0.304) {
          if (v >= 0.395 && v <= 0.945) {
            // Inboard upper high-beam crystal bowl (`24 mm` deep)
            const b = Math.sin(uInb * Math.PI) * Math.sin(vHigh * Math.PI);
            bowlDepth = 0.024 * Math.pow(b, 0.80) + 0.0010 * Math.cos(uInb * 10 * Math.PI) * b;
          } else if (v >= 0.055 && v <= 0.365) {
            // Inboard lower clearance/position reflector bowl (`15 mm` deep)
            const b = Math.sin(uInb * Math.PI) * Math.sin(vLow * Math.PI);
            bowlDepth = 0.015 * Math.pow(b, 0.82) + 0.0007 * Math.cos(uInb * 8 * Math.PI) * b;
          }
        } else if (u >= 0.328 && u <= 0.774 && v >= 0.055 && v <= 0.945) {
          // Outboard main low-beam multi-facet parabolic bowl (`28.5 mm` deep)
          const b = Math.sin(uMain * Math.PI) * Math.sin(vFull * Math.PI);
          const facet = 0.0012 * Math.cos(uMain * 12 * Math.PI) * Math.cos(vFull * 4 * Math.PI) * b;
          bowlDepth = 0.0285 * Math.pow(b, 0.78) + facet;
        } else if (u >= 0.798 && u <= 0.968 && v >= 0.055 && v <= 0.945) {
          // Outer wraparound vertical-fluted crystal corner clearance/marker chamber (`13.5 mm` deep, wraps smoothly onto fender side!)
          const b = Math.sin(uWrap * Math.PI) * Math.sin(vFull * Math.PI);
          const vFlute = 0.00115 * Math.cos(uWrap * 10 * Math.PI) * b;
          bowlDepth = 0.0135 * Math.pow(b, 0.80) + vFlute;
        }
        const d = 0.0045 + bowlDepth;
        return [x - nxH * d, y, z - nzH * d];
      },
      hlU,
      hlV,
      {
        outwardHintFn: (u) => {
          const [, , nxH, nzH] = evalFrontPlanByArc(lerp(ellHLInMid, ellHLOutMid, u), 0.690);
          return [nxH, 0, nzH];
        },
        aoFn: (u, v) => {
          const isOuterFrame = u <= 0.031 || u >= 0.967 || v <= 0.056 || v >= 0.944;
          if (isOuterFrame) return 1.00;
          if (Math.abs(u - 0.316) <= 0.012) return Math.abs(u - 0.316) < 0.0035 ? 1.00 : 0.72;
          if (Math.abs(u - 0.786) <= 0.012) return Math.abs(u - 0.786) < 0.0035 ? 1.00 : 0.82;
          if (u < 0.308 && Math.abs(v - 0.38) <= 0.016) return Math.abs(v - 0.38) < 0.004 ? 0.98 : 0.72;
          const uLoc = u < 0.316 ? (u - 0.030) / 0.274 : (u < 0.786 ? (u - 0.328) / 0.446 : (u - 0.798) / 0.170);
          const vLoc = u < 0.316 ? (v > 0.38 ? (v - 0.395) / 0.55 : (v - 0.055) / 0.31) : (v - 0.055) / 0.89;
          const rNorm = Math.hypot((uLoc - 0.5) * 2, (vLoc - 0.5) * 2);
          const minAo = u > 0.786 ? 0.82 : 0.60;
          return clamp(lerp(minAo, 1.00, smoothstep(0.10, 0.92, rNorm)), minAo - 0.02, 1.00);
        },
      },
    );
    addSymmetricTris(parts.silver, hlReflector);

    // Compact OEM 3D Chrome Bulb Glare-Shield Hoods (`parts.silver`) + Slender Chrome Stalks + Warm Inner Filament Cores (`parts.headlamp`)
    for (const [bx, by, yBotStalk, rCap, rBulb, dCap] of [
      [0.726, 0.690, 0.612, 0.0165, 0.0110, 0.017], // Outboard main low-beam chrome glare shield
      [0.540, 0.718, 0.674, 0.0130, 0.0088, 0.016], // Inboard upper high-beam chrome bulb cap
    ]) {
      const sB = findFrontSForX(bx, by);
      const [xB, zB, nxB, nzB] = evalFrontPlan(sB, by);
      // Chrome umbrella glare-shield cap
      addSymmetricTris(parts.silver, buildSuperellipsoidTris({
        cx: xB - nxB * dCap, cy: by, cz: zB - nzB * dCap,
        rx: rCap, ry: rCap * 0.96, rz: 0.009, ex: 0.78, ey: 0.78, ez: 0.72, clipMinZ: -0.003, latSegs: 6, lonSegs: 14, aoMult: 1.0,
      }));
      // Warm glowing halogen/HID capsule tucked cleanly behind chrome glare shield
      addSymmetricTris(parts.headlamp, buildSuperellipsoidTris({
        cx: xB - nxB * (dCap + 0.0065), cy: by, cz: zB - nzB * (dCap + 0.0065),
        rx: rBulb, ry: rBulb, rz: 0.008, ex: 0.80, ey: 0.80, ez: 0.80, latSegs: 5, lonSegs: 10,
      }));
      // Slender chrome lower support stalk from bottom of reflector bowl up to glare-shield cap
      addSymmetricTris(parts.silver, buildSweptTubeTris([
        [xB - nxB * (dCap + 0.005), yBotStalk, zB - nzB * (dCap + 0.005)],
        [xB - nxB * (dCap + 0.001), by - rCap * 0.80, zB - nzB * (dCap + 0.001)],
      ], 0.0022, { radialSegs: 5, aoMult: 0.88 }));
    }
    // Compact inboard lower clearance/parking wedge bulb (`x = 0.540, y = 0.634`)
    {
      const sP = findFrontSForX(0.540, 0.634);
      const [xP, zP, nxP, nzP] = evalFrontPlan(sP, 0.634);
      addSymmetricTris(parts.headlamp, buildSuperellipsoidTris({
        cx: xP - nxP * 0.014, cy: 0.634, cz: zP - nzP * 0.014,
        rx: 0.0085, ry: 0.0070, rz: 0.006, ex: 0.82, ey: 0.82, ez: 0.82, latSegs: 5, lonSegs: 10,
      }));
    }

    // Gently Domed Conformal One-Piece Rounded-Corner (`R = 26..27 mm`) Crystal Clear Polycarbonate Outer Lens wrapping smoothly onto fender side!
    const yL0 = hlY0 + 0.0026, yL1 = hlY1 - 0.0026;
    const rLI = rHLIn - 0.0017, rLO = rHLOut - 0.0017;
    const { tris: hlLens } = buildStructuredPatch(
      (u, v) => {
        const y = lerp(yL0, yL1, v);
        const insI = circularCornerInset(y, yL0, yL1, rLI, rLI);
        const insO = circularCornerInset(y, yL0, yL1, rLO, rLO);
        const ell = lerp(ellHLInAt(y) + 0.0026 + insI, ellHLOutAt(y) - 0.0026 - insO, u);
        const [x, z, nxH, nzH] = evalFrontPlanByArc(ell, y);
        const dome = 0.0034 * Math.sin(u * Math.PI) * Math.sin(v * Math.PI);
        return [x - nxH * (0.0022 - dome), y, z - nzH * (0.0022 - dome)];
      },
      [0.0, 0.10, 0.22, 0.34, 0.47, 0.60, 0.73, 0.83, 0.91, 0.96, 1.0],
      ROUND_V_KNOTS,
      {
        outwardHintFn: (u) => {
          const [, , nxH, nzH] = evalFrontPlanByArc(lerp(ellHLInMid, ellHLOutMid, u), 0.690);
          return [nxH, 0, nzH];
        },
      },
    );
    addSymmetricTris(parts.clearLens, hlLens);
  }
}

// ============================================================================
// 10. Structured Coachwork Panel 6: Smooth Circular-Arc Rear Bumper,
//     Authentic GZG50 4-Lamp-Per-Side Full-Width Rear Tail Light Bar
//     (3 Domed Ruby-Red Chambers + 1 Rounded-Corner Wraparound Amber Chamber
//     + Brushed-Silver Center Garnish w/ Rounded Reverse Lamps & Phoenix Crest)
// ============================================================================
function evalRearPlan(s, y) {
  const sC = REAR_SC;
  const zCorner = Z_TAIL_CORNER;
  const zSeam = Z_SEAM_REAR_ARCH;
  const ySide = clamp(y, 0.212, yFenderSeamAt(zCorner));

  let zTail;
  if (y >= 0.754) {
    // Upright trunk lower face before rolling smoothly over the circular decklid bullnose
    const tD = clamp((y - 0.754) / (0.876 - 0.754), 0, 1);
    zTail = -2.550 + 0.014 * Math.pow(tD, 2.20);
  } else if (y >= 0.626) {
    // Tail light bar mounting plane
    zTail = -2.550;
  } else if (y >= 0.422) {
    // Purely Convex C^2 Elliptical-Arc Upper Kamui Black Rear Bumper (`y in [0.422, 0.626]`, zero inflection bands!)
    const uB = clamp((0.626 - y) / (0.626 - 0.422), 0, 1);
    zTail = -2.550 - 0.084 * Math.sin(uB * 0.56 * Math.PI);
  } else if (y >= 0.312) {
    // Sleek Metallic Silver-Grey Rear Bumper Middle Face (`y in [0.312, 0.422]`) with lush +5.2 mm vertical crown
    const tM = (0.422 - y) / (0.422 - 0.312);
    zTail = lerp(-2.633, -2.608, Math.pow(tM, 1.26)) - 0.0052 * Math.sin(tM * Math.PI);
  } else {
    // Smooth circular-arc lower roll into silver-grey lower rear valance (`y in [0.212, 0.312]`)
    const tL = clamp((0.312 - y) / (0.312 - 0.212), 0, 1);
    zTail = lerp(-2.608, -2.504, Math.pow(tL, 1.42));
  }

  const shelfProud = y <= 0.626 ? 0.012 * Math.sin(clamp((0.626 - y) / 0.160, 0, 1) * 0.5 * Math.PI) * smoothstep(0.21, 0.30, y) : 0.0;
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

  // Wide, lush elliptic luxury rear corner sweep (`p1x = 0.50 * xCorner`, `maxDz2 = 0.85 * |zTail - p3z|`)!
  const p0x = 0.0, p0z = zTail;
  const p1x = 0.50 * xCorner, p1z = zTail;
  const p3x = xCorner, p3z = zCorner;
  const maxDz2 = Math.max(0.010, 0.85 * Math.abs(zTail - p3z));
  const L2 = Math.min((sC / 2.6) * Math.abs(dzFlank), maxDz2);
  const scale2 = Math.abs(dzFlank) > 1e-5 ? L2 / Math.abs(dzFlank) : (sC / 2.6);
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

function findRearSForXGlobal(targetX, y = 0.690) {
  const ax = Math.max(0, Math.abs(targetX));
  if (ax <= 1e-6) return 0.0;
  let lo = 0, hi = REAR_SC;
  for (let it = 0; it < 20; it++) {
    const mid = (lo + hi) * 0.5;
    if (evalRearPlan(mid, y)[0] < ax) lo = mid; else hi = mid;
  }
  return (lo + hi) * 0.5;
}

// Shared G^1-continuous Upper Rear Trunk Face (`y in [0.754 .. yTop]`):
//   Upright lower trunk face (`C E N T U R Y` panel) rolling seamlessly via cubic Hermite bullnose
//   into `evalTrunkY` at `zTailHeaderAt(x)` with 0.0 deg normal jump!
function evalRearTopSeamGlobal(s) {
  if (s >= REAR_SC) {
    const u = (s - REAR_SC) / (1.0 - REAR_SC);
    const zT = lerp(Z_TAIL_CORNER, Z_SEAM_REAR_ARCH, u);
    const [nxS, nyS, nzS] = evalSideNormal(zT, yFenderSeamAt(zT));
    return [xSillAt(zT), yFenderSeamAt(zT), zT, nxS, nyS, nzS];
  }
  const [xP] = evalRearPlan(s, yFenderSeamAt(Z_TAIL_CORNER));
  const xMaxC = xSillAt(Z_TAIL_CORNER);
  const xC = Math.min(xP, xMaxC);
  const zT = zTailHeaderAt(xC);
  const xTrunk = xTrunkSideAt(zT) - 0.0018;
  if (xC <= xTrunk) {
    const [nxT, nyT, nzT] = evalTrunkSurfNormal(xC, zT);
    return [xC, evalTrunkY(xC, zT), zT, nxT, nyT, nzT];
  }
  // Exact binary-search inversion of `evalRearCrownPatchPos(uCrown, 1.0)[0] === xC` so position & normal match `rCrownGrid` at `v = 1.0` to 0.000 mm & 0.00 deg!
  let loU = 0.0, hiU = 1.0;
  for (let it = 0; it < 16; it++) {
    const midU = 0.5 * (loU + hiU);
    if (evalRearCrownPatchPos(midU, 1.0)[0] < xC) loU = midU; else hiU = midU;
  }
  const uCrown = 0.5 * (loU + hiU);
  return evalRearCrownPatchPtAndNormal(uCrown, 1.0);
}

function evalRearUpperBullnosePos(sTop, fU) {
  const [xTop, yTop, zTop, nxT, nyT, nzT] = evalRearTopSeamGlobal(sTop);
  const dyTotal = Math.max(0.02, yTop - 0.754);
  const bowW = 1.0 - smoothstep(0.48, REAR_SC, sTop);
  const yFrac = lerp(fU, 0.84 * fU + 0.16 * Math.sin(fU * 0.5 * Math.PI), bowW);
  const yf = 0.754 + dyTotal * yFrac;
  const [xPlan, zPlan] = evalRearPlan(sTop, yf);
  if (sTop >= REAR_SC) {
    return [xPlan, yf, zPlan, nxT, nyT, nzT];
  }
  const [xPlanTop, zPlanTop] = evalRearPlan(sTop, yTop);
  const xf = xPlan + (xTop - xPlanTop) * smoothstep(0.0, 1.0, fU);
  const zf = zPlan + (zTop - zPlanTop) * Math.pow(fU, 2.05);
  return [xf, yf, zf, nxT, nyT, nzT];
}

function evalRearUpperBullnoseByS(sTop, fU) {
  const p = evalRearUpperBullnosePos(sTop, fU);
  if (sTop >= REAR_SC + 0.025) {
    const [nxS, nyS, nzS] = evalSideNormal(p[2], clamp(p[1], 0.212, yFenderSeamAt(p[2])));
    return [p[0], p[1], p[2], nxS, nyS, nzS];
  }
  if (fU >= 0.999 && sTop <= REAR_SC) {
    return [p[0], p[1], p[2], p[3], p[4], p[5]];
  }
  const s0 = Math.max(0.0, sTop - 0.004), s1 = Math.min(1.0, sTop + 0.004);
  const f0 = Math.max(0.0, fU - 0.006), f1 = Math.min(1.0, fU + 0.006);
  const pS0 = evalRearUpperBullnosePos(s0, fU);
  const pS1 = evalRearUpperBullnosePos(s1, fU);
  const pF0 = evalRearUpperBullnosePos(sTop, f0);
  const pF1 = evalRearUpperBullnosePos(sTop, f1);
  const sx = pS1[0] - pS0[0], sy = pS1[1] - pS0[1], sz = pS1[2] - pS0[2];
  const fx = pF1[0] - pF0[0], fy = pF1[1] - pF0[1], fz = pF1[2] - pF0[2];
  // Outward normal: (dP/df) x (dP/ds) -> (+X, +Y, -Z)
  let nx = fy * sz - fz * sy;
  let ny = fz * sx - fx * sz;
  let nz = fx * sy - fy * sx;
  if (sTop < 1e-5) nx = 0;
  const nl0 = Math.hypot(nx, ny, nz) || 1;
  nx /= nl0; ny /= nl0; nz /= nl0;
  const wTop = smoothstep(0.82, 1.0, fU);
  if (wTop > 0) {
    nx = lerp(nx, p[3], wTop);
    ny = lerp(ny, p[4], wTop);
    nz = lerp(nz, p[5], wTop);
    const nl1 = Math.hypot(nx, ny, nz) || 1;
    nx /= nl1; ny /= nl1; nz /= nl1;
  }
  const wFlank = smoothstep(REAR_SC - 0.05, REAR_SC + 0.025, sTop);
  if (wFlank > 0) {
    const [nxS, nyS, nzS] = evalSideNormal(p[2], clamp(p[1], 0.212, yFenderSeamAt(p[2])));
    nx = lerp(nx, nxS, wFlank);
    ny = lerp(ny, nyS, wFlank);
    nz = lerp(nz, nzS, wFlank);
    const nl2 = Math.hypot(nx, ny, nz) || 1;
    nx /= nl2; ny /= nl2; nz /= nl2;
  }
  return [p[0], p[1], p[2], nx, ny, nz];
}

function evalRearTrunkUpperFace(xSigned, yTarget) {
  const sTop = findRearSForXGlobal(Math.abs(xSigned), 0.754);
  let lo = 0, hi = 1;
  for (let it = 0; it < 16; it++) {
    const mid = 0.5 * (lo + hi);
    if (evalRearUpperBullnoseByS(sTop, mid)[1] < yTarget) lo = mid; else hi = mid;
  }
  return evalRearUpperBullnoseByS(sTop, 0.5 * (lo + hi));
}

{
  const findRearSForX = findRearSForXGlobal;

  function evalRearSurfByX(x, y) {
    const s = findRearSForX(Math.max(0, x), y);
    return evalRearSurfByS(s, y);
  }

  function evalRearSurfByS(s, y) {
    const [xp, zp, nxH, nzH] = evalRearPlan(s, y);
    const yLo = Math.max(0.212, y - 0.002), yHi = Math.min(0.860, y + 0.002);
    const [xHi, zHi] = evalRearPlan(s, yHi);
    const [xLo, zLo] = evalRearPlan(s, yLo);
    const invDy = 1.0 / Math.max(1e-5, yHi - yLo);
    const dxdy = (xHi - xLo) * invDy;
    const dzdy = (zHi - zLo) * invDy;
    const ny = -(dxdy * nxH + dzdy * nzH);
    const nl = Math.hypot(nxH, ny, nzH) || 1;
    return [xp, y, zp, nxH / nl, ny / nl, nzH / nl];
  }

  const U_R_SPLIT = 0.46;
  const X_R_MAX = 0.716;
  const rXTargets = [0.000, 0.215, 0.260, 0.508, 0.706, X_R_MAX];
  const sMax754R = findRearSForX(X_R_MAX, 0.754);
  const ySillTailC = yFenderSeamAt(Z_TAIL_CORNER);
  const rCrownCoKnots = [0.0, 0.20, 0.40, 0.58, 0.74, 0.86, 0.94]
    .map((uc) => {
      const xCr = evalRearCrownPatchPos(uc, 1.0)[0];
      const sCr = findRearSForX(xCr, ySillTailC);
      return lerp(U_R_SPLIT, REAR_SC, (sCr - sMax754R) / Math.max(1e-5, REAR_SC - sMax754R));
    })
    .filter((uk) => uk > U_R_SPLIT + 0.002 && uk < REAR_SC - 0.002);
  const U_TAIL_WRAP_BOX = S_R_WRAP + 0.008;
  const uKnotsR = [
    ...rXTargets.map((xx) => (xx / X_R_MAX) * U_R_SPLIT),
    ...rCrownCoKnots,
    REAR_SC, U_TAIL_WRAP_BOX, 0.79, 0.89, 1.00,
  ];
  const iuTailWrap = uKnotsR.indexOf(U_TAIL_WRAP_BOX);
  // Dense vertical knots across purely convex C^2 rear bumper bullnose & seamless circular trunk bullnose:
  //   0..3:  [0.212, 0.262, 0.312, 0.354] dark tucked lower valence (`trimBlack`)
  //   3..6:  [0.354, 0.358, 0.408, 0.456, 0.460] sleek 112 mm bright chrome rear bumper blade (`lowerCladding`), plate alcove at iv 4..6
  //   7..8:  [0.460..0.466] bright chrome top bumper bead (`silver`)
  //   8..14: [0.466, 0.496, 0.528, 0.560, 0.592, 0.614, 0.626] purely convex C^2 upper Kamui Black bumper
  //   14..16: [0.626, 0.690, 0.754] full-width 4-lamp-per-side tail light opening
  //   16..21: [0.754, 0.786, 0.816, 0.840, 0.856, 0.866] upright `C E N T U R Y` panel rolling seamlessly into decklid bullnose!
  const yKnotsR = [
    0.212, 0.248, 0.282, 0.312,
    0.315, 0.363, 0.411,
    0.415, 0.422,
    0.460, 0.500, 0.540, 0.578, 0.608,
    0.626, 0.690, 0.754,
    0.786, 0.816, 0.840, 0.856, 0.866,
  ];

  function rearSFromU(u, y) {
    const yC = clamp(y, 0.212, 0.754);
    if (u <= U_R_SPLIT + 1e-6) return findRearSForX((u / U_R_SPLIT) * X_R_MAX, yC);
    if (u < REAR_SC) {
      const sMax = findRearSForX(X_R_MAX, yC);
      return lerp(sMax, REAR_SC, (u - U_R_SPLIT) / (REAR_SC - U_R_SPLIT));
    }
    return u;
  }

  const evalRearFasciaPt = (u, yRef) => {
    if (yRef <= 0.754) {
      const s = rearSFromU(u, yRef);
      if (u >= 0.999) {
        const [x0, z0] = evalRearPlan(s, yRef);
        const [nxS, nyS, nzS] = evalSideNormal(z0, yRef);
        return [x0, yRef, z0, nxS, nyS, nzS];
      }
      return evalRearSurfByS(s, yRef);
    }
    const sTop = rearSFromU(u, 0.754);
    const fU = (yRef - 0.754) / (0.866 - 0.754);
    const pt = evalRearUpperBullnoseByS(sTop, fU);
    if (u >= 0.999) {
      const [nxS, nyS, nzS] = evalSideNormal(pt[2], clamp(pt[1], 0.212, yFenderSeamAt(pt[2])));
      return [pt[0], pt[1], pt[2], nxS, nyS, nzS];
    }
    return pt;
  };

  const isRearOpeningCell = (iu, iv) => (
    (iu >= 0 && iu < 1 && iv >= 4 && iv < 6) ||
    (iu >= 0 && iu < iuTailWrap && iv >= 14 && iv < 16)
  );

  // 1) Upper Kamui Black Rear Bumper Bar & Seamless Bullnose Trunk Face (`iv >= 8`, `y >= 0.466`)
  const { tris: rUpperTris, grid: rGrid } = buildStructuredPatch(
    evalRearFasciaPt,
    uKnotsR,
    yKnotsR,
    {
      centerSymX: true,
      outwardHintFn: (u, yRef) => {
        const s = rearSFromU(u, Math.min(0.754, yRef));
        const [, , nxH, nzH] = evalRearPlan(s, Math.min(0.754, yRef));
        const nyH = yRef >= 0.520 && yRef <= 0.626 ? 0.55 : yRef > 0.82 ? 0.55 : 0.05;
        return [nxH, nyH, nzH];
      },
      skipCellFn: (_u0, _u1, _y0, _y1, iu, iv) => iv < 8 || isRearOpeningCell(iu, iv),
      aoFn: () => 1.0,
    },
  );
  addSymmetricTris(parts.body, rUpperTris);

  // 2) Bright Chrome Top Bumper Bead (`iv === 7`, `y in [0.460, 0.466]`)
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
      skipCellFn: (_u0, _u1, _y0, _y1, _iu, iv) => iv !== 7,
      aoFn: () => 1.0,
    },
  );
  addSymmetricTris(parts.silver, rChromeBead);

  // 3) Sleek 112 mm Bright Chrome Middle Rear Bumper Blade (`iv in [3..7)`, `y in [0.354, 0.460]`)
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
      skipCellFn: (_u0, _u1, _y0, _y1, iu, iv) => iv < 3 || iv >= 7 || isRearOpeningCell(iu, iv),
      aoFn: () => 1.0,
    },
  );
  addSymmetricTris(parts.lowerCladding, rChromeBand);

  // 4) Unified Metallic Silver-Grey Lower Rear Bumper Valance (`iv < 3`, `y in [0.212, 0.354]` -> continuous grey lower two-tone!)
  const { tris: rLowerValance } = buildStructuredPatch(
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
      skipCellFn: (_u0, _u1, _y0, _y1, _iu, iv) => iv >= 3,
      aoFn: (_u, yRef) => lerp(0.84, 1.00, smoothstep(0.212, 0.312, yRef)),
    },
  );
  addSymmetricTris(parts.lowerCladding, rLowerValance);

  emitRolledEdgeFlange(parts.body, Array.from({ length: 7 }, (_, k) => rGrid[uKnotsR.length - 1][8 + k]), -0.014, 0, 0);
  emitRolledEdgeFlange(parts.lowerCladding, Array.from({ length: 8 }, (_, k) => rGrid[uKnotsR.length - 1][k]), -0.014, 0, 0);
  emitRolledEdgeFlange(parts.undercarriage, Array.from({ length: uKnotsR.length }, (_, iu) => rGrid[iu][0]), 0, 0.004, 0.034, { aoOuter: 0.32, aoInner: 0.18, flip: true });

  // 10A. Rounded-Corner Silver-Grey Rear Bumper Center License-Plate Alcove (`iu 0..1, iv 4..6`, `R = 16 mm`)
  emitConformalRoundedOpening({
    grid: rGrid, iu0: 0, iu1: 1, iv0: 4, iv1: 6,
    halfSym: true,
    collarPart: parts.lowerCladding, lipPart: parts.lowerCladding, cavPart: parts.trimBlack,
    evalSurfByParam: evalRearSurfByX,
    paramInAtY: () => 0.0,
    paramOutAtY: () => 0.206,
    y0: 0.318, y1: 0.408,
    rIn: 0.0, rOut: 0.016,
    lipProud: 0.0012, lipWidth: 0.0045, lipDepth: 0.006, cavDepth: 0.038,
    emitBackplate: true,
  });

  // 10B. Authentic GZG50 4-Lamp-Per-Side Full-Width Rear Tail Light & Center Garnish Bar!
  //      Conformal U-Grid Rounded Outer Corner (`iu 0..9, iv 14..16`: `y in [0.632, 0.748]`, `R = 32 mm` circular-arc outer end!)
  //      Layout from center `x = 0` outward on each side (verified against OEM `146185530366` + `PA121622839` + 1998 GZG50):
  //        - Brushed-Silver/Pearl Center Garnish (`|x| in [0.000, 0.254]`):
  //            * Rounded-rect Gold Phoenix Crest (`x = 0`), right-side round keyhole (`x = -0.134`)
  //            * Inset rounded-rect Clear/White Crystal Fluted Reverse Lamp (`|x| in [0.178, 0.240], y in [0.654, 0.726]`)
  //        - 4 Distinct Domed Coloured Lamp Chambers Per Side (`|x| >= 0.260` out to `S_R_WRAP = 0.704`):
  //            * [LAMP 1: Inboard Trunk Ruby-Red]  `|x| in [0.260, 0.375]` (115 mm domed ruby chamber)
  //            * (3D dark-smoked housing divider rib `|x| in [0.375, 0.387]`)
  //            * [LAMP 2: Mid Trunk Ruby-Red]      `|x| in [0.387, 0.502]` (115 mm domed ruby chamber)
  //            * (Physical trunk-opening vertical shutline & dark gasket `|x| in [0.502, 0.515]`)
  //            * [LAMP 3: Outboard Quarter Red]    `|x| in [0.515, 0.688]` (173 mm domed ruby chamber w/ central Fresnel reflex pad)
  //            * (3D dark-smoked housing divider rib `|x| in [0.688, 0.700]`)
  //            * [LAMP 4: Rounded-Corner Amber]    `|x| = 0.700` wrapping smoothly around rear corner to `s = 0.701` (`R = 32 mm` plush circular-arc outer end!)
  {
    const yT0 = 0.632, yT1 = 0.748;
    const sBarOut = S_R_WRAP - 0.002; // 0.702
    const rYOuter = 0.032; // Plush 32 mm OEM circular-arc outer end!
    const rSOuter = 0.020; // Matching ~34 mm arc radius along rear quarter flank `s`

    emitConformalRoundedOpening({
      grid: rGrid, iu0: 0, iu1: iuTailWrap, iv0: 14, iv1: 16,
      halfSym: true,
      collarPart: parts.body,
      lipPart: parts.silver,
      cavPart: parts.trimBlack,
      evalSurfByParam: evalRearSurfByS,
      paramInAtY: () => 0.0,
      paramOutAtY: () => sBarOut,
      y0: yT0, y1: yT1,
      rIn: 0.0, rOut: rSOuter, rYIn: 0.0, rYOut: rYOuter,
      lipProud: 0.0020,
      lipWidth: 0.0040,
      lipDepth: 0.0045,
      cavDepth: 0.024,
      emitBackplate: true,
    });

    const yIn0 = yT0 + 0.0048, yIn1 = yT1 - 0.0048; // [0.6368, 0.7432]

    // 1) Brushed-Silver / Pearl-White Center Trunk Garnish (`|x| in [0.000, 0.252]`) with Rounded Reverse-Lamp Cutout (`[0.178..0.240]`)
    {
      const { tris: centerGarnish } = buildStructuredPatch(
        (u, v) => {
          const y = lerp(yIn0, yIn1, v);
          const xT = u * 0.252;
          const s = findRearSForX(xT, y);
          const [x, z, nxH, nzH] = evalRearPlan(s, y);
          return [x - nxH * 0.0038, y, z - nzH * 0.0038];
        },
        [0.0, 0.35, 0.706, 0.952, 1.0],
        [0.0, 0.175, 0.50, 0.825, 1.0],
        {
          centerSymX: true,
          outwardHintFn: () => [0.05, 0, -0.99],
          skipCellFn: (_u0, _u1, _v0, _v1, iu, iv) => (iu === 2 && iv >= 1 && iv < 3),
          aoFn: () => 0.95,
        },
      );
      addSymmetricTris(parts.silver, centerGarnish);

      // Sleek Chrome Vertical Frame Strip at `|x| = 0.255` separating Silver Center Garnish from Lamp 1
      const { tris: garnishEdge } = buildStructuredPatch(
        (u, v) => {
          const y = lerp(yIn0 - 0.001, yIn1 + 0.001, v);
          const s = findRearSForX(lerp(0.252, 0.259, u), y);
          const [x, z, nxH, nzH] = evalRearPlan(s, y);
          const d = 0.0022 - 0.0014 * Math.sin(u * Math.PI);
          return [x - nxH * d, y, z - nzH * d];
        },
        [0.0, 0.5, 1.0], 2,
        { outwardHintFn: () => [0.08, 0, -0.99], aoFn: () => 1.0 },
      );
      addSymmetricTris(parts.silver, garnishEdge);

      // Inset Rounded-Corner Crystal Clear/White Fluted Reverse Lamp (`|x| in [0.178, 0.240], y in [0.655, 0.725]`, `R = 7 mm`)
      const rvY0 = 0.655, rvY1 = 0.725, rvR = 0.007;
      const { tris: revRim } = buildStructuredPatch(
        (u, v) => {
          const y = lerp(rvY0, rvY1, v);
          const xT = lerp(0.178, 0.240, u);
          const s = findRearSForX(xT, y);
          const [x, z, nxH, nzH] = evalRearPlan(s, y);
          const ins = circularCornerInset(y, rvY0, rvY1, rvR, rvR);
          const isIn = xT >= 0.181 + ins && xT <= 0.237 - ins && y >= rvY0 + 0.003 && y <= rvY1 - 0.003;
          const dome = isIn ? 0.009 * Math.sin(((xT - 0.178) / 0.062) * Math.PI) * Math.sin(v * Math.PI) : 0.0;
          const flute = isIn ? 0.0007 * Math.cos(v * 14 * Math.PI) : 0.0;
          const d = 0.0036 + dome + flute;
          return [x - nxH * d, y, z - nzH * d];
        },
        [0.0, 0.08, 0.28, 0.50, 0.72, 0.92, 1.0],
        ROUND_V_KNOTS,
        {
          outwardHintFn: () => [0.08, 0, -0.99],
          aoFn: (u, v) => (Math.min(u, 1 - u, v, 1 - v) < 0.09 ? 0.70 : 1.00),
        },
      );
      addSymmetricTris(parts.headlamp, revRim);

      // Central Rounded-Rect Chrome-Framed Gold Phoenix Crest (`x = 0, y = 0.690`) + Right-Side Round Keyhole (`x = -0.134`)
      const [, zKey] = evalRearPlan(0, 0.690);
      addSingleTris(parts.silver, buildSuperellipsoidTris({
        cx: 0, cy: 0.690, cz: zKey - 0.0018, rx: 0.017, ry: 0.025, rz: 0.0035, ex: 0.52, ey: 0.52, ez: 0.58, latSegs: 6, lonSegs: 14,
      }));
      addSingleTris(parts.trimBlack, buildSuperellipsoidTris({
        cx: 0, cy: 0.690, cz: zKey - 0.0028, rx: 0.0135, ry: 0.0215, rz: 0.0032, ex: 0.52, ey: 0.52, ez: 0.58, latSegs: 5, lonSegs: 12,
      }));
      parts.badgeDecal.addFlatQuad(
        [0.0125, 0.671, zKey - 0.0063],
        [-0.0125, 0.671, zKey - 0.0063],
        [-0.0125, 0.709, zKey - 0.0063],
        [0.0125, 0.709, zKey - 0.0063],
        [0.04, 0.46], [0.46, 0.46], [0.46, 0.04], [0.04, 0.04], 1.0,
      );

      // Authentic OEM right-of-center round chrome trunk lock cylinder (`x = -0.134, y = 0.690`)
      const sLock = findRearSForX(0.134, 0.690);
      const [xLock, zLock] = evalRearPlan(sLock, 0.690);
      addSingleTris(parts.silver, buildLatheZTris(-xLock, 0.690, zLock, [
        [+0.001, 0.0085, 0.90],
        [-0.0035, 0.0085, 1.00],
        [-0.0045, 0.0040, 0.85],
      ], { segs: 14 }));
      addSingleTris(parts.trimBlack, buildLatheZTris(-xLock, 0.690, zLock, [
        [-0.0046, 0.0038, 0.35],
        [-0.0048, 0.0005, 0.20],
      ], { segs: 10 }));
    }

    // Helper: Emit one sculpted 3D domed Ruby-Red Jewel Chamber (`[x0..x1]`, rounded inner corners `rC = 9 mm`,
    // deeply domed reflector bowl + horizontal crystal flutes + optional central Fresnel pad + internal jewel bulb!)
    const emitRearRedChamber = (x0, x1, { hasFresnelPad = false } = {}) => {
      const rC = 0.009;
      const { tris: chTris } = buildStructuredPatch(
        (u, v) => {
          const y = lerp(yIn0, yIn1, v);
          const ins = circularCornerInset(y, yIn0, yIn1, rC, rC);
          const xT = lerp(x0 + ins, x1 - ins, u);
          const s = findRearSForX(xT, y);
          const [x, z, nxH, nzH] = evalRearPlan(s, y);
          const sinU = Math.sin(u * Math.PI);
          const sinV = Math.sin(v * Math.PI);
          const bulbGlow = Math.exp(-(Math.pow((u - 0.5) / 0.25, 2) + Math.pow((v - 0.5) / 0.28, 2)));
          let dome = 0.0112 * Math.pow(sinU * sinV, 0.80) - 0.0032 * bulbGlow;
          let flute = 0.00065 * Math.cos(v * 14 * Math.PI) * sinU;
          // Central rounded-rect Fresnel retro-reflector pad on Lamp 3 (`PA121622839`)
          if (hasFresnelPad && u > 0.26 && u < 0.74 && v > 0.24 && v < 0.76) {
            dome = lerp(dome, 0.0048, 0.74);
            flute = 0.0004 * Math.cos(u * 24 * Math.PI);
          }
          const d = 0.0038 + dome + flute;
          return [x - nxH * d, y, z - nzH * d];
        },
        hasFresnelPad
          ? [0.0, 0.09, 0.24, 0.28, 0.50, 0.72, 0.76, 0.91, 1.0]
          : [0.0, 0.10, 0.26, 0.38, 0.50, 0.62, 0.74, 0.90, 1.0],
        ROUND_V_KNOTS,
        {
          outwardHintFn: () => [0.18, 0, -0.98],
          aoFn: (u, v) => {
            const edgeFade = smoothstep(0.0, 0.16, Math.min(u, 1 - u)) * smoothstep(0.0, 0.16, Math.min(v, 1 - v));
            if (hasFresnelPad && Math.abs(Math.max(Math.abs(u - 0.5) / 0.24, Math.abs(v - 0.5) / 0.26) - 1.0) < 0.08) {
              return lerp(0.30, 0.80, edgeFade);
            }
            const centerBoost = 1.0 - 0.08 * Math.hypot((u - 0.5) * 1.4, (v - 0.5) * 1.4);
            return lerp(0.28, clamp(centerBoost, 0.86, 1.00), edgeFade);
          },
        },
      );
      addSymmetricTris(parts.taillamp, chTris);
    };

    // Helper: Emit 3D dark-smoked housing divider rib between adjacent rear lamp chambers (`[xA..xB]`)
    const emitRearDividerRib = (xA, xB, depthFront = 0.0026, aoVal = 0.22) => {
      const { tris: divTris } = buildStructuredPatch(
        (u, v) => {
          const y = lerp(yIn0 - 0.001, yIn1 + 0.001, v);
          const xT = lerp(xA, xB, u);
          const s = findRearSForX(xT, y);
          const [x, z, nxH, nzH] = evalRearPlan(s, y);
          const prof = depthFront + 0.0024 * (1.0 - Math.sin(u * Math.PI));
          return [x - nxH * prof, y, z - nzH * prof];
        },
        [0.0, 0.25, 0.50, 0.75, 1.0],
        3,
        { outwardHintFn: () => [0.15, 0, -0.98], aoFn: () => aoVal },
      );
      addSymmetricTris(parts.trimBlack, divTris);
    };

    // --- LAMP 1 (Inboard Trunk Ruby-Red Chamber: `|x| in [0.260, 0.375]`) ---
    emitRearRedChamber(0.260, 0.375, { hasFresnelPad: false });

    // --- 3D Divider Rib 1 (`|x| in [0.375, 0.387]`, 12 mm sculpted dark-smoked housing mullion) ---
    emitRearDividerRib(0.375, 0.387, 0.0026, 0.22);

    // --- LAMP 2 (Mid Trunk Ruby-Red Chamber: `|x| in [0.387, 0.502]`) ---
    emitRearRedChamber(0.387, 0.502, { hasFresnelPad: false });

    // --- Physical Trunk-Opening Vertical Shutline & Gasket (`|x| in [0.502, 0.515]`, 13 mm trunk-to-quarter shutline!) ---
    emitRearDividerRib(0.502, 0.515, 0.0020, 0.16);
    // Authentic GZG50 Outer Trunk Parting Groove: runs horizontally along the top edge of Lamp 3 (`y = 0.750`)
    // and turns smoothly upward via a rounded `R = 16 mm` corner at the outer trunk edge (`|x|: 0.706 -> 0.722`)!
    {
      const rawTrunkShut = [
        [0.686, 0.751],
        [0.708, 0.753],
        [0.716, 0.798],
        [0.722, 0.858],
      ].map(([xT, yT]) => {
        const [px, py, pz, nx, ny, nz] = evalRearTrunkUpperFace(xT, Math.max(0.754, yT));
        return [px + nx * 0.0006, yT + ny * 0.0006, pz + nz * 0.0006];
      });
      const smoothTrunkShut = roundPolylineCorners3D(rawTrunkShut, [1], 0.016, 4);
      addSymmetricTris(parts.trimBlack, buildSweptTubeTris(smoothTrunkShut, 0.0011, { radialSegs: 4, aoMult: 0.26 }));
    }

    // --- LAMP 3 (Outboard Quarter Ruby-Red Chamber w/ Fresnel Pad: `|x| in [0.515, 0.688]`) ---
    emitRearRedChamber(0.515, 0.688, { hasFresnelPad: true });

    // --- 3D Divider Rib 3 (`|x| in [0.688, 0.700]`, 12 mm dark-smoked housing mullion before Amber) ---
    emitRearDividerRib(0.688, 0.700, 0.0026, 0.22);

    // --- LAMP 4 (Outer Plush Rounded-Corner Wraparound Amber Turn Signal: `|x| = 0.700` -> `s = sBarOut - 0.0035`, `R = 27 mm` rounded outer arc!) ---
    {
      const sAmb0 = findRearSForX(0.700, 0.690);
      const sAmb1 = sBarOut - 0.0035;
      const rYAmbO = 0.0272, rSAmbO = 0.0170;
      const { tris: ambOuter } = buildStructuredPatch(
        (u, v) => {
          const y = lerp(yIn0, yIn1, v);
          const insI = circularCornerInset(y, yIn0, yIn1, 0.007, 0.007) * 0.005;
          const insO = circularCornerInset(y, yIn0, yIn1, rYAmbO, rYAmbO) * (rSAmbO / rYAmbO);
          const s = lerp(sAmb0 + insI, sAmb1 - insO, u);
          const [x, z, nxH, nzH] = evalRearPlan(s, y);
          const sinU = Math.sin(u * Math.PI), sinV = Math.sin(v * Math.PI);
          const bulbGlow = Math.exp(-(Math.pow((u - 0.36) / 0.24, 2) + Math.pow((v - 0.5) / 0.28, 2)));
          const dome = 0.0096 * Math.pow(sinU * sinV, 0.80) - 0.0024 * bulbGlow;
          const hFlute = 0.00055 * Math.cos(v * 14 * Math.PI) * sinU;
          const d = 0.0036 + dome + hFlute;
          return [x - nxH * d, y, z - nzH * d];
        },
        [0.0, 0.12, 0.26, 0.40, 0.56, 0.74, 0.88, 1.0],
        ROUND_V_KNOTS,
        {
          outwardHintFn: (u) => {
            const [, , nxH, nzH] = evalRearPlan(lerp(sAmb0, sAmb1, u), 0.690);
            return [nxH, 0, nzH];
          },
          aoFn: (u, v) => {
            const edgeFade = smoothstep(0.0, 0.15, Math.min(u, 1 - u)) * smoothstep(0.0, 0.15, Math.min(v, 1 - v));
            return lerp(0.36, 1.00, edgeFade);
          },
        },
      );
      addSymmetricTris(parts.amber, ambOuter);
    }

    // Gently Domed Conformal Rounded-Corner (`R = 29 mm`) Outer Clear Gloss Glazing over Full-Width Rear Bar!
    const yC0 = yT0 + 0.0038, yC1 = yT1 - 0.0038;
    const { tris: rClear } = buildStructuredPatch(
      (u, v) => {
        const y = lerp(yC0, yC1, v);
        const insO = circularCornerInset(y, yC0, yC1, 0.0285, 0.0285) * (0.018 / 0.0285);
        const s = lerp(0.0, (sBarOut - 0.0025) - insO, u);
        const [x, z, nxH, nzH] = evalRearPlan(s, y);
        const dome = 0.0018 * Math.sin(v * Math.PI);
        return [x - nxH * (0.0020 - dome), y, z - nzH * (0.0020 - dome)];
      },
      18,
      ROUND_V_KNOTS,
      {
        centerSymX: true,
        outwardHintFn: (u) => {
          const [, , nxH, nzH] = evalRearPlan(lerp(0.0, sBarOut, u), 0.690);
          return [nxH, 0, nzH];
        },
      },
    );
    addSymmetricTris(parts.clearLens, rClear);
  }

  // 10C. Discreet Right-Side (-X) Twin V12 Rolled-Lip Chrome Exhaust Tailpipes (`x = -0.534 & -0.466`)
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
        const z = lerp(-1.72, 1.10, v);
        const xMax = xBeltAt(z) - 0.032;
        return [u * xMax, 0.40, z];
      },
      2, 8,
      { centerSymX: true, outwardHintFn: () => [0, 1, 0], aoFn: () => 0.26 },
    );
    addSymmetricTris(cab, cabFloor);

    const wF = xBeltAt(1.10) - 0.032;
    const wR = xBeltAt(-1.72) - 0.032;
    cab.addFlatQuad([-wF, 0.39, 1.10], [wF, 0.39, 1.10], [wF, 0.96, 1.10], [-wF, 0.96, 1.10], [0, 0], [1, 0], [1, 1], [0, 1], 0.24);
    cab.addFlatQuad([wF, 0.39, 1.10], [-wF, 0.39, 1.10], [-wF, 0.96, 1.10], [wF, 0.96, 1.10], [0, 0], [1, 0], [1, 1], [0, 1], 0.24);
    cab.addFlatQuad([wR, 0.39, -1.72], [-wR, 0.39, -1.72], [-wR, 0.98, -1.72], [wR, 0.98, -1.72], [0, 0], [1, 0], [1, 1], [0, 1], 0.24);

    const { tris: doorCards } = buildStructuredPatch(
      (u, v) => {
        const z = lerp(-1.72, 1.09, u);
        const y = lerp(0.39, yBeltAt(z) - 0.008, v);
        const x = xBeltAt(z) - lerp(0.056, 0.038, v);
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

    const { tris: parcelDeck } = buildStructuredPatch(
      (u, v) => {
        const z = lerp(-1.72, -1.12, v);
        const xMax = xBeltAt(z) - 0.045;
        return [u * xMax, 0.962, z];
      },
      2, 4,
      { centerSymX: true, outwardHintFn: () => [0, 1, 0], aoFn: () => 0.42 },
    );
    addSymmetricTris(cab, parcelDeck);
    addBox(cab, 0, 0.985, -1.52, 0.12, 0.022, 0.045, 0.50);
    parts.taillamp.addFlatQuad([0.10, 0.972, -1.566], [-0.10, 0.972, -1.566], [-0.10, 0.996, -1.566], [0.10, 0.996, -1.566]);

    addBox(cab, 0, 0.56, -0.05, 0.125, 0.15, 0.88, 0.36);
    addSingleTris(cab, buildSuperellipsoidTris({ cx: 0, cy: 0.86, cz: 0.83, rx: 0.74, ry: 0.105, rz: 0.27, ex: 0.35, ey: 0.45, ez: 0.45, latSegs: 5, lonSegs: 8, aoMult: 0.50 }));
    addSingleTris(cab, buildSuperellipsoidTris({ cx: -0.38, cy: 0.97, cz: 0.68, rx: 0.175, ry: 0.055, rz: 0.10, ex: 0.42, ey: 0.52, ez: 0.45, latSegs: 5, lonSegs: 8, aoMult: 0.58 }));

    addBox(cab, 0, 1.35, 0.36, 0.012, 0.028, 0.012, 0.55);
    addBox(cab, 0, 1.325, 0.34, 0.088, 0.024, 0.014, 0.60);
    parts.mirrorGlass.addFlatQuad([-0.082, 1.305, 0.325], [-0.082, 1.344, 0.325], [0.082, 1.344, 0.325], [0.082, 1.305, 0.325], [0, 0], [1, 0], [1, 1], [0, 1], 0.80);

    const swX = -0.38, swY = 0.935, swZ = 0.46, swTilt = 0.38;
    const swRimPts = Array.from({ length: 12 }, (_, i) => {
      const a = (i / 12) * Math.PI * 2, dy = Math.sin(a) * 0.165;
      return [swX + Math.cos(a) * 0.165, swY + dy * Math.cos(swTilt), swZ - dy * Math.sin(swTilt)];
    });
    addSingleTris(cab, buildSweptTubeTris(swRimPts, 0.015, { radialSegs: 5, closed: true, aoMult: 0.64 }));
    addSingleTris(cab, buildSweptTubeTris([[swX, swY + 0.025, swZ + 0.19], [swX, swY, swZ + 0.01]], 0.036, { radialSegs: 5, capEnds: true, aoMult: 0.52 }));

    for (const sx of [-0.38, 0.38]) {
      addSingleTris(cab, buildSuperellipsoidTris({ cx: sx, cy: 0.56, cz: 0.24, rx: 0.225, ry: 0.068, rz: 0.23, latSegs: 4, lonSegs: 8, aoMult: 0.50 }));
      addSingleTris(cab, buildSuperellipsoidTris({ cx: sx, cy: 0.84, cz: 0.04, rx: 0.220, ry: 0.225, rz: 0.065, rotX: -0.18, latSegs: 5, lonSegs: 8, aoMult: 0.58 }));
      addSingleTris(cab, buildSuperellipsoidTris({ cx: sx, cy: 1.11, cz: 0.00, rx: 0.115, ry: 0.072, rz: 0.048, rotX: -0.12, latSegs: 4, lonSegs: 8, aoMult: 0.66 }));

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
  const HW = 0.1125;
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
    addLatheXSingle(wParts.silver, wx, wy, wz, orientProf([
      [dFace - 0.002, 0.210, 0.92],
      [dFace + 0.005, 0.206, 1.00],
      [dFace - 0.008, 0.192, 0.90],
      [dFace - 0.024, 0.186, 0.72],
    ]), { segs: 28 });

    addLatheXSingle(wParts.trimBlack, wx, wy, wz, orientProf([
      [dFace - 0.024, 0.186, 0.30],
      [-HW + 0.016, 0.187, 0.22],
      [dFace - 0.048, 0.187, 0.24],
      [dFace - 0.048, 0.002, 0.22],
    ]), { segs: 20 });

    const dRotor = dFace - 0.036;
    addLatheXSingle(wParts.silver, wx, wy, wz, orientProf([
      [dRotor, 0.168, 0.90],
      [dRotor, 0.096, 0.84],
    ]), { segs: 18 });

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

  emitPlate(0.0, 0.386, 2.608, 2.640, false, 1.0);
  emitPlate(0.0, 0.363, -2.623, -2.600, true, 0.96);

  // Widely Spaced Upright `C E N T U R Y` Chrome Serif Trunk Wordmark (`x in [+0.220, -0.220], y in [0.780, 0.806]`, true 1:1 letter aspect!)
  {
    const { tris: centuryWord } = buildStructuredPatch(
      (u, v) => {
        const x = lerp(0.220, -0.220, u);
        const y = lerp(0.780, 0.806, v);
        const [px, py, pz, nx, ny, nz] = evalRearTrunkUpperFace(x, y);
        const sgn = x >= 0 ? 1 : -1;
        return [sgn * px + sgn * nx * 0.0030, py + ny * 0.0030, pz + nz * 0.0030];
      },
      8, 2,
      {
        outwardHintFn: () => [0, 0.10, -0.99],
        uvFn: (u, v) => [lerp(0.52, 0.98, u), lerp(0.308, 0.192, v)],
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

  const goldGrad = ctx.createLinearGradient(cx - 40, cy - 36, cx + 40, cy + 36);
  goldGrad.addColorStop(0, '#ffe694');
  goldGrad.addColorStop(0.5, '#e6b43c');
  goldGrad.addColorStop(1, '#b88218');
  ctx.fillStyle = goldGrad;
  ctx.strokeStyle = '#fff0b8';
  ctx.lineWidth = 1.5;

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
  body:          { color: [0.022, 0.025, 0.032, 1], roughness: 0.11, metallic: 0.16, clearcoat: 1.0, clearcoatRoughness: 0.026 },
  lowerCladding: { color: [0.45, 0.47, 0.51, 1], roughness: 0.23, metallic: 0.58, clearcoat: 0.85, clearcoatRoughness: 0.05 },
  glass:         { color: [0.84, 0.90, 0.96, 1.0], roughness: 0.04, metallic: 0.12, alphaMode: 'BLEND', doubleSided: true, baseTex: fritTex, clearcoat: 1.0, clearcoatRoughness: 0.022 },
  trimBlack:     { color: [0.045, 0.048, 0.054, 1], roughness: 0.48, metallic: 0.05 },
  undercarriage: { color: [0.024, 0.026, 0.030, 1], roughness: 0.90, metallic: 0.00 },
  wheelTire:     { color: [0.048, 0.050, 0.055, 1], roughness: 1.00, metallic: 0.00, normalTex: tireNormTex, normalScale: 0.55, mrTex: tireMrTex },
  wheelRim:      { color: [0.82, 0.84, 0.88, 1], roughness: 0.18, metallic: 0.82, clearcoat: 0.75, clearcoatRoughness: 0.05 },
  headlamp:      { color: [0.98, 0.96, 0.90, 1], roughness: 0.07, metallic: 0.14, emissive: [0.16, 0.15, 0.12] },
  taillamp:      { color: [0.84, 0.018, 0.024, 1], roughness: 0.07, metallic: 0.14, clearcoat: 1.0, clearcoatRoughness: 0.03, emissive: [0.18, 0.006, 0.006] },
  amber:         { color: [0.93, 0.36, 0.016, 1], roughness: 0.09, metallic: 0.08, clearcoat: 0.95, clearcoatRoughness: 0.035, emissive: [0.13, 0.042, 0.004] },
  silver:        { color: [0.92, 0.94, 0.97, 1], roughness: 0.07, metallic: 0.96, clearcoat: 0.65, clearcoatRoughness: 0.025 },
  gold:          { color: [0.92, 0.73, 0.24, 1], roughness: 0.16, metallic: 0.92 },
  mirrorGlass:   { color: [0.93, 0.95, 0.98, 1], roughness: 0.025, metallic: 1.00 },
  clearLens:     { color: [0.92, 0.96, 1.00, 0.16], roughness: 0.03, metallic: 0.06, alphaMode: 'BLEND', clearcoat: 1.0, clearcoatRoughness: 0.02 },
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
const partStats = [];

function attachGroupMeshes(parentNode, groupName, grp) {
  for (const [matName, pm] of Object.entries(grp.meshes)) {
    if (pm.idx.length === 0) continue;
    const vCnt = pm.pos.length / 3, tCnt = pm.idx.length / 3;
    totalVerts += vCnt; totalTris += tCnt;
    const tag = groupName === 'Chassis' ? matName : `${groupName}_${matName}`;
    partStats.push(`${tag}:${tCnt}`);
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
console.log(`Parts: ${partStats.join(', ')}`);
