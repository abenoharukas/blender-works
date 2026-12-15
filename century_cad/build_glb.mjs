import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import { fileURLToPath, pathToFileURL } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(__dirname, '..');
const require = createRequire(path.join(REPO, 'package.json'));

const { Document, NodeIO } = await import(pathToFileURL(require.resolve('@gltf-transform/core')).href);

// ============================================================================
// 1. Exact C^2 Smooth Analytic Signed Distance Field of 2nd-Gen Toyota Century (GZG50, 1997-2017)
//    1:1 Blueprint Primary Massing & Door-to-Window Proportions:
//      - Overall Length : 5,270 mm (z in [-2.635, +2.635])
//      - Overall Width  : 1,890 mm excluding mirrors (halfW = 0.945 m)
//      - Overall Height : 1,475 mm (centerline roof crown y = 1.475 m; side roof rail y ≈ 1.425 m)
//      - Wheelbase      : 3,025 mm (front axle +1.665 m, rear axle -1.360 m)
//      - Track          : 1,575 mm (WHEEL_X = +-0.7875 m)
//      - Tires          : 225/60R16 (outer diameter 0.676 m, TIRE_R = 0.338 m)
//      - Beltline / Sill: y = 0.962..0.978 m (~65.5% of total height, 2.05:1 Door-to-Glass height ratio!)
//      - Doors          : ~1:1 balanced front door 1.09 m (+1.035..-0.055 m) & rear door 1.09 m (-0.055..-1.145 m)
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

const WHEEL_Z_F = 1.665;
const WHEEL_Z_R = -1.360;
const WHEEL_X = 0.7875;
const TIRE_R = 0.338;
const WHEEL_Y = TIRE_R;
const ARCH_R = 0.374;

function yBeltAt(z) {
  // 1:1 Side-View Blueprint Beltline (~65.5% of total 1.475 m height!):
  // Tall, stately sedan lower body (0.962 m at cowl -> 0.978 m at C-pillar base),
  // gently sloping V12 front fenders (0.962 -> 0.848 m at nose, ~18 cm above front wheel arch!),
  // and formal 0.98 m rear trunk deck sloping gently to 0.902 m at tail (~17 cm above rear wheel arch!).
  const uHood = clamp((z - 1.06) / (2.56 - 1.06), 0, 1);
  const hoodDrop = 0.114 * Math.pow(uHood, 1.18);
  const rearRise = 0.016 * smoothstep(1.06, -1.62, z);
  const trunkDrop = 0.076 * Math.pow(clamp((-1.62 - z) / (2.56 - 1.62), 0, 1), 1.22);
  return 0.962 - hoodDrop + rearRise - trunkDrop;
}

function hullLowSDF(x, y, z) {
  const ax = Math.abs(x);

  const rockerTuck = 0.038 * Math.pow(clamp((0.36 - y) / 0.18, 0, 1), 2);
  const shoulderTuck = 0.018 * Math.pow(clamp((y - 0.80) / 0.20, 0, 1), 2);
  const archVertF = smoothstep(0.20, 0.36, y) * smoothstep(0.84, 0.68, y);
  const archVertR = smoothstep(0.20, 0.36, y) * smoothstep(0.84, 0.68, y);
  const flareF = 0.016 * Math.exp(-Math.pow((z - WHEEL_Z_F) / 0.44, 2)) * archVertF;
  const flareR = 0.016 * Math.exp(-Math.pow((z - WHEEL_Z_R) / 0.46, 2)) * archVertR;

  const noseTaper = 0.032 * Math.pow(clamp((z - 1.85) / 0.78, 0, 1), 1.85);
  const tailTaper = 0.030 * Math.pow(clamp((-1.85 - z) / 0.78, 0, 1), 1.85);
  const wLow = 0.929 - rockerTuck - shoulderTuck - noseTaper - tailTaper + flareF + flareR;

  // Front profile (1:1 Side & Top View Blueprint):
  const frontChinUndercut = 0.145 * Math.pow(clamp((0.45 - y) / 0.25, 0, 1), 1.35);
  const frontBumperStep = 0.068 * smoothstep(0.548, 0.586, y);
  const frontFasciaRake = 0.068 * clamp((y - 0.582) / 0.27, 0, 1);
  const grilleNoseProud = 0.030 * smoothstep(0.455, 0.395, ax) * smoothstep(0.556, 0.596, y);
  const zFrontLow = 2.635
    - 0.036 * Math.pow(ax / 0.90, 2)
    - frontChinUndercut
    - frontBumperStep
    - frontFasciaRake
    + grilleNoseProud;

  // Rear profile (1:1 Side & Top View Blueprint):
  const rearValanceUndercut = 0.165 * Math.pow(clamp((0.46 - y) / 0.26, 0, 1), 1.35);
  const rearBumperStep = 0.072 * smoothstep(0.572, 0.610, y);
  const rearTailRake = 0.076 * clamp((y - 0.608) / 0.30, 0, 1);
  const zRearLow = -2.635
    + 0.036 * Math.pow(ax / 0.90, 2)
    + rearValanceUndercut
    + rearBumperStep
    + rearTailRake;

  // Signature GZG50 raised center radiator/hood plateau (~50 mm taller than outer headlamp brow!)
  const hoodPlateauMask = smoothstep(0.465, 0.395, ax) * smoothstep(1.06, 1.62, z);
  const hoodPlateau = (0.012 + 0.034 * smoothstep(1.62, 2.48, z)) * hoodPlateauMask;
  const trunkCrown = 0.014 * smoothstep(0.72, 0.56, ax) * smoothstep(-1.62, -2.05, z);
  const fenderRoll = 0.020 * smoothstep(0.50, 0.89, ax) * smoothstep(2.45, 1.95, z);
  const yTopLow = yBeltAt(z) + hoodPlateau + trunkCrown - 0.014 * Math.pow(ax / 0.90, 2.2) - fenderRoll;

  const rPlanLow = 0.128;
  const qxLow = ax - (wLow - rPlanLow);
  const qzLow = Math.max(z - (zFrontLow - rPlanLow), (zRearLow + rPlanLow) - z);
  const dPlanLow = Math.hypot(Math.max(qxLow, 0), Math.max(qzLow, 0)) + Math.min(Math.max(qxLow, qzLow), 0) - rPlanLow;

  const rTopLow = 0.056 - 0.024 * smoothstep(2.00, 2.50, z) - 0.020 * smoothstep(-2.05, -2.52, z);
  const dyTopLow = y - (yTopLow - rTopLow);
  const dpTopLow = dPlanLow + rTopLow;
  let dLow = Math.hypot(Math.max(dpTopLow, 0), Math.max(dyTopLow, 0)) + Math.min(Math.max(dpTopLow, dyTopLow), 0) - rTopLow;
  dLow = smaxC2(dLow, y - yTopLow, 0.032);

  const frontFloorRise = 0.042 * smoothstep(1.95, 2.52, z);
  const rearFloorRise = 0.070 * smoothstep(-1.85, -2.52, z);
  const yFloor = 0.200 + frontFloorRise + rearFloorRise;
  dLow = smaxC2(dLow, yFloor - y, 0.026);

  return dLow;
}

function hullUpSDF(x, y, z) {
  const ax = Math.abs(x);
  // 1:1 Blueprint Formal Sedan Greenhouse (flush with beltline, crisp formal A/B/C pillars & 48 mm roof crown):
  // Cowl z = +1.065 m (~1.57 m V12 hood), raked windshield to +0.39 m,
  // formal VIP roof (+0.39..-1.00 m), matching formal rear backlight down to z = -1.665 m (~0.97 m trunk).
  const tUp = clamp((y - 0.940) / 0.535, 0, 1);
  const wUp = 0.892
    - 0.144 * Math.pow(tUp, 1.06)
    - 0.012 * tUp * Math.pow(clamp((z - 0.32) / 0.74, 0, 1), 2)
    - 0.014 * tUp * Math.pow(clamp((-0.92 - z) / 0.74, 0, 1), 2);

  const glassCamber = Math.sin(tUp * Math.PI);
  const zWindshield = 1.075 - (y - 0.962) * 1.28 - 0.082 * Math.pow(ax / 0.82, 2) + 0.012 * glassCamber;
  const zRearGlass = -1.675 + (y - 0.976) * 1.32 + 0.076 * Math.pow(ax / 0.80, 2) - 0.010 * glassCamber;

  const rPlanUp = 0.042;
  const qxUp = ax - (wUp - rPlanUp);
  const qzUp = Math.max(z - (zWindshield - rPlanUp), (zRearGlass + rPlanUp) - z);
  const dPlanUp = Math.hypot(Math.max(qxUp, 0), Math.max(qzUp, 0)) + Math.min(Math.max(qxUp, qzUp), 0) - rPlanUp;

  // Authentic 48 mm transverse roof crown so centerline = 1.475 m while side drip rail = 1.427 m!
  const yRoof = 1.475
    - 0.048 * Math.pow(ax / 0.74, 2.0)
    - 0.015 * Math.pow(clamp((-0.92 - z) / 0.42, 0, 1), 2)
    - 0.015 * Math.pow(clamp((z - 0.30) / 0.42, 0, 1), 2);

  const rRoof = 0.032;
  const dyRoof = y - (yRoof - rRoof);
  const dpRoof = dPlanUp + rRoof;
  let dUp = Math.hypot(Math.max(dpRoof, 0), Math.max(dyRoof, 0)) + Math.min(Math.max(dpRoof, dyRoof), 0) - rRoof;
  dUp = smaxC2(dUp, 0.88 - y, 0.032);

  return dUp;
}


function hullSDF(x, y, z) {
  // Smooth C2 fillet where A-pillar meets cowl and C-pillar meets rear deck, plus gentle beltline blend
  const kJunc = 0.022 + 0.030 * smoothstep(0.35, 0.95, z) + 0.032 * smoothstep(-0.85, -1.45, z);
  return sminC2(hullLowSDF(x, y, z), hullUpSDF(x, y, z), kJunc);
}

function makeGrad(sdfFn) {
  return (x, y, z) => {
    const e = 0.0007;
    const gx = sdfFn(x + e, y, z) - sdfFn(x - e, y, z);
    const gy = sdfFn(x, y + e, z) - sdfFn(x, y - e, z);
    const gz = sdfFn(x, y, z + e) - sdfFn(x, y, z - e);
    const l = Math.hypot(gx, gy, gz) || 1;
    return [gx / l, gy / l, gz / l, l / (2 * e)];
  };
}

function makeProjector(sdfFn, gradFn) {
  return (x, y, z, offset = 0, iters = 7) => {
    let px = x, py = y, pz = z;
    for (let i = 0; i < iters; i++) {
      const f = sdfFn(px, py, pz) - offset;
      if (Math.abs(f) < 1e-6) break;
      const [nx, ny, nz, gradMag] = gradFn(px, py, pz);
      const step = clamp(f / Math.max(0.25, gradMag), -0.06, 0.06);
      px -= nx * step;
      py -= ny * step;
      pz -= nz * step;
    }
    const [nx, ny, nz] = gradFn(px, py, pz);
    return [px, py, pz, nx, ny, nz];
  };
}

const lowGrad = makeGrad(hullLowSDF);
const upGrad = makeGrad(hullUpSDF);
const hullGrad = makeGrad(hullSDF);
const projectToLow = makeProjector(hullLowSDF, lowGrad);
const projectToUp = makeProjector(hullUpSDF, upGrad);
const projectToHull = makeProjector(hullSDF, hullGrad);

function solveHullZ(x, y, isFront) {
  let lo = isFront ? 2.10 : -2.68;
  let hi = isFront ? 2.68 : -2.10;
  for (let i = 0; i < 18; i++) {
    const mid = (lo + hi) * 0.5;
    const f = hullSDF(x, y, mid);
    if (isFront) {
      if (f < 0) lo = mid; else hi = mid;
    } else {
      if (f < 0) hi = mid; else lo = mid;
    }
  }
  return (lo + hi) * 0.5;
}

// ============================================================================
// 2. Exact Smooth Opening Contour SDFs (2.05:1 Door-to-Glass Ratio & VIP Door Widths!)
// ============================================================================
function phiWheelArch(x, y, z) {
  if (Math.abs(x) < 0.58) return 1.0;
  const dF = Math.hypot(z - WHEEL_Z_F, y - WHEEL_Y) - ARCH_R;
  const dR = Math.hypot(z - WHEEL_Z_R, y - WHEEL_Y) - ARCH_R;
  return Math.min(dF, dR);
}

function phiBottomUndertrayOpening(x, y, z) {
  if (y > 0.230 || z < -1.90 || z > 2.00) return 1.0;
  return sdRoundRect2(x, z, 0, 0.05, 0.68, 1.92, 0.12);
}

function phiWindshield(x, y, z) {
  if (z < 0.26 || z > 1.15 || y < 0.96 || y > 1.45) return 1.0;
  const tY = clamp((y - 0.972) / (1.418 - 0.972), 0, 1);
  const halfW = 0.828 - 0.148 * tY;
  const arch = 0.014 * (1 - Math.pow(clamp(Math.abs(x) / 0.78, 0, 1), 2));
  return sdRoundRect2(x, y - arch, 0, 1.195, halfW, 0.223, 0.026);
}

function phiRearWindow(x, y, z) {
  if (z > -0.88 || z < -1.75 || y < 0.97 || y > 1.45) return 1.0;
  const tY = clamp((y - 0.978) / (1.414 - 0.978), 0, 1);
  const halfW = 0.794 - 0.139 * tY;
  const arch = 0.014 * (1 - Math.pow(clamp(Math.abs(x) / 0.76, 0, 1), 2));
  return sdRoundRect2(x, y - arch, 0, 1.196, halfW, 0.218, 0.026);
}

// Side Windows: outer chrome frame y in [0.976, 1.390] (41.4 cm), parallel slim A-pillar & formal sweeping C-pillar
function phiSideWindows(x, y, z) {
  if (Math.abs(x) < 0.45 || y < 0.95 || y > 1.42 || z > 0.98 || z < -1.22) return 1.0;
  const tY = clamp((y - 0.976) / (1.390 - 0.976), 0, 1);
  const zFront = 0.922 - tY * 0.506;
  const zRear = -1.145 + tY * 0.305;
  const yBot = 0.976 + 0.012 * smoothstep(0.85, -1.15, z);
  const yTop = 1.390
    - 0.012 * Math.pow(clamp((z - 0.24) / 0.40, 0, 1), 2)
    - 0.014 * Math.pow(clamp((-0.78 - z) / 0.36, 0, 1), 2);
  return sdRoundRect2(
    z, y,
    (zRear + zFront) * 0.5, (yBot + yTop) * 0.5,
    Math.max(0.05, (zFront - zRear) * 0.5), Math.max(0.05, (yTop - yBot) * 0.5),
    0.020,
  );
}

function phiSideWindowPanes(x, y, z) {
  const outer = phiSideWindows(x, y, z) + 0.012;
  // Strictly vertical slim chrome B-pillar dead-aligned with center door seam z = -0.055
  // & crisp vertical rear-door quarter-window chrome divider at z = -0.885
  const zBPillar = -0.055;
  const dB = 0.020 - Math.abs(z - zBPillar);
  const dQ = 0.011 - Math.abs(z + 0.885);
  return smaxC2(outer, Math.max(dB, dQ), 0.005);
}

// A. Wide Tall Proud Center Radiator Grille (x in [-0.404, +0.404], y in [0.594, 0.846] -> 808 x 252 mm)
function phiFrontGrille(x, y, z) {
  if (z < 2.34 || y < 0.57 || y > 0.87) return 1.0;
  return sdRoundRect2(x, y, 0, 0.720, 0.404, 0.126, 0.016);
}

// B. Authentic Single-Unit Wraparound Rectangular Headlamp per Side (|x| >= 0.436, y in [0.594, 0.794], wrapping cleanly to z = 2.482..2.440)
function phiFrontHeadlampMain(x, y, z) {
  const ax = Math.abs(x);
  if (z < 2.34 || ax < 0.40 || y < 0.56 || y > 0.83) return 1.0;
  const zSideEdge = 2.482 - 0.042 * clamp((y - 0.594) / 0.200, 0, 1);
  return sdCornerWrapPocket(0.436 - ax, zSideEdge - z, y, 0.694, 0.100, 0.012);
}

// D. Wide Front Bumper Lower Lamp & Grille Band Flanking Center License Plate (|x| in [0.184, 0.808], y in [0.400, 0.474])
function phiFrontBumperBand(x, y, z) {
  if (z < 2.38 || y < 0.37 || y > 0.50) return 1.0;
  return sdRoundRect2(Math.abs(x), y, 0.496, 0.437, 0.312, 0.037, 0.009);
}

// E. Authentic GZG50 Low-Slung 4-Lamp-Per-Side Wraparound Rear Combination Lamp (|x| >= 0.296, y in [0.628, 0.744])
function phiRearTaillamps(x, y, z) {
  const ax = Math.abs(x);
  if (z > -2.30 || ax < 0.25 || y < 0.60 || y > 0.77) return 1.0;
  const zSideEdge = -2.415 + 0.048 * clamp((y - 0.628) / 0.116, 0, 1);
  return sdCornerWrapPocket(0.296 - ax, z - zSideEdge, y, 0.686, 0.058, 0.010);
}

// F. Center Brushed-Silver & White Reverse-Lamp Trunk Garnish (x in [-0.288, +0.288], y in [0.628, 0.744])
function phiRearCenterGarnish(x, y, z) {
  if (z > -2.34 || y < 0.60 || y > 0.77) return 1.0;
  return sdRoundRect2(x, y, 0, 0.686, 0.288, 0.058, 0.010);
}

// G. Rear Bumper Center License-Plate Alcove (x in [-0.192, +0.192], y in [0.350, 0.506])
function phiRearBumperPlateAlcove(x, y, z) {
  if (z > -2.36 || y < 0.32 || y > 0.53) return 1.0;
  return sdRoundRect2(x, y, 0, 0.428, 0.192, 0.078, 0.012);
}

// ============================================================================
// 3. Half-Integer Symmetric Dual Surface Nets (H = 22 mm) + 4-Pass Relaxation
// ============================================================================

function extractSDFMesh(sdfFn, projFn, H, NX, NY, NZ, y0, z0) {
  const outTris = [];
  const xOf = (ix) => (ix - 0.5) * H;
  const yOf = (iy) => y0 + iy * H;
  const zOf = (iz) => z0 + iz * H;

  const SX = NX + 1, SY = NY + 1, SZ = NZ + 1;
  const gIdx = (ix, iy, iz) => (ix * SY + iy) * SZ + iz;
  const sdfGrid = new Float32Array(SX * SY * SZ);

  for (let ix = 0; ix <= NX; ix++) {
    const x = xOf(ix);
    for (let iy = 0; iy <= NY; iy++) {
      const y = yOf(iy);
      for (let iz = 0; iz <= NZ; iz++) {
        sdfGrid[gIdx(ix, iy, iz)] = sdfFn(x, y, zOf(iz));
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
        for (const [x0, y0e, z0e, x1, y1e, z1e] of CUBE_EDGES) {
          const f0 = sdfGrid[gIdx(cx + x0, cy + y0e, cz + z0e)];
          const f1 = sdfGrid[gIdx(cx + x1, cy + y1e, cz + z1e)];
          if ((f0 < 0) !== (f1 < 0)) {
            const t = f0 / (f0 - f1);
            sx += xOf(cx + x0) + (x1 - x0) * H * t;
            sy += yOf(cy + y0e) + (y1e - y0e) * H * t;
            sz += zOf(cz + z0e) + (z1e - z0e) * H * t;
            cnt++;
          }
        }
        if (cnt === 0) continue;
        const px = cx === 0 ? 0.0 : sx / cnt;
        const py = sy / cnt;
        const pz = sz / cnt;
        const p = projFn(px, py, pz, 0, 7);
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
      const p = projFn(nextPos[i][0], nextPos[i][1], nextPos[i][2], 0, 6);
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
    if (cx * nx + cy * ny + cz * nz >= 0) outTris.push([va, vb, vc]);
    else outTris.push([va, vc, vb]);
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
  return outTris;
}

const seedHullRight = extractSDFMesh(hullSDF, projectToHull, 0.022, 45, 68, 248, 0.11, -2.728);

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

function clipTriByPhi(tri, phiFn, hullOffset = 0, projFn = projectToHull) {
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
      mid = projFn(mx, my, mz, hullOffset, 5);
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

function clipTriList(tris, phiFn, hullOffset = 0, projFn = projectToHull) {
  const outside = [], inside = [], edges = [];
  for (const t of tris) {
    const res = clipTriByPhi(t, phiFn, hullOffset, projFn);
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

function traceHullContour(phiFn, seedCx, seedCy, seedCz, N = 72, { rMax = 0.65, resampleArc = true } = {}) {
  const c0 = projectToHull(seedCx, seedCy, seedCz, 0, 10);
  if (phiFn(c0[0], c0[1], c0[2]) >= -1e-4) {
    throw new Error(`traceHullContour seed (${seedCx}, ${seedCy}, ${seedCz}) -> (${c0[0].toFixed(3)}, ${c0[1].toFixed(3)}, ${c0[2].toFixed(3)}) not strictly inside phi < 0`);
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

  const M_RAW = resampleArc ? Math.max(288, N * 4) : N;
  const rawPts = [];
  for (let k = 0; k < M_RAW; k++) {
    const th = (k / M_RAW) * Math.PI * 2;
    const dx = Math.cos(th) * e1x + Math.sin(th) * e2x;
    const dy = Math.cos(th) * e1y + Math.sin(th) * e2y;
    const dz = Math.cos(th) * e1z + Math.sin(th) * e2z;

    let rLo = 0.002, rHi = rMax;
    let prevP = c0;
    let found = false;
    const dr = 0.006;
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
      throw new Error(`traceHullContour ray ${k} from (${seedCx}, ${seedCy}, ${seedCz}) did not cross phi=0 within rMax=${rMax}`);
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
  wOut = 0.0038,
  wIn = 0.0034,
  crestH = 0.0016,
  lensDepth = 0.0011,
  tubDepth = 0.032,
  tubShrink = 0.003,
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
// 5. Clip Exact Openings & Assemble All 15 Material Parts
// ============================================================================
const parts = {
  body: new PartMesh('body'),
  lowerCladding: new PartMesh('lowerCladding'),
  glass: new PartMesh('glass'),
  trimBlack: new PartMesh('trimBlack'),
  undercarriage: new PartMesh('undercarriage'),
  wheelTire: new PartMesh('wheelTire'),
  wheelRim: new PartMesh('wheelRim'),
  headlamp: new PartMesh('headlamp'),
  taillamp: new PartMesh('taillamp'),
  amber: new PartMesh('amber'),
  silver: new PartMesh('silver'),
  gold: new PartMesh('gold'),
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


function emitPanelGapSeal() {
  // Clean parametric uniform-winding hood cowl seam (|x| <= 0.785) & trunk leading seam (|x| <= 0.76)
  // Solved directly along hullUpSDF = 0 on the lower deck so there are ZERO flipped tris or jagged shards!
  function solveDeckSeamZ(x, isFront) {
    let lo = isFront ? 0.85 : -1.85;
    let hi = isFront ? 1.25 : -1.45;
    const yRef = isFront ? 0.98 : 0.99;
    for (let it = 0; it < 18; it++) {
      const mid = (lo + hi) * 0.5;
      const p = projectToLow(x, yRef, mid, 0, 5);
      const dUp = hullUpSDF(p[0], p[1], p[2]);
      if (isFront) {
        if (dUp < 0) lo = mid; else hi = mid;
      } else {
        if (dUp < 0) hi = mid; else lo = mid;
      }
    }
    return (lo + hi) * 0.5;
  }

  function emitCleanDeckLine(xMax, isFront) {
    const N = 24;
    const wSeam = 0.0038;
    const lift = 0.0018;
    const yRef = isFront ? 0.98 : 0.99;
    const dir = isFront ? 1 : -1;
    const ptsA = [], ptsB = [];
    for (let i = 0; i <= N; i++) {
      const x = (i / N) * xMax;
      const z0 = solveDeckSeamZ(x, isFront);
      const p0 = projectToHull(x, yRef, z0 + dir * 0.002, lift, 6);
      const p1 = projectToHull(x, yRef, z0 + dir * (0.002 + wSeam), lift, 6);
      ptsA.push(p0);
      ptsB.push(p1);
    }
    const tris = [];
    for (let i = 0; i < N; i++) {
      if (isFront) {
        tris.push([ptsA[i], ptsB[i], ptsB[i + 1]], [ptsA[i], ptsB[i + 1], ptsA[i + 1]]);
      } else {
        tris.push([ptsA[i], ptsA[i + 1], ptsB[i + 1]], [ptsA[i], ptsB[i + 1], ptsB[i]]);
      }
    }
    addSymmetricTris(parts.trimBlack, tris);
  }

  emitCleanDeckLine(0.785, true);
  emitCleanDeckLine(0.76, false);
}

emitPanelGapSeal();

let bodyTris = seedHullRight;
bodyTris = clipTriList(bodyTris, phiBottomUndertrayOpening, 0, projectToHull).outside;
const archClip = clipTriList(bodyTris, phiWheelArch, 0, projectToHull);
bodyTris = archClip.outside;

const wsOuterClip = clipTriList(bodyTris, phiWindshield, 0, projectToHull);
bodyTris = wsOuterClip.outside;
const wsGlassClip = clipTriList(wsOuterClip.inside, (x, y, z) => phiWindshield(x, y, z) + 0.012, 0, projectToHull);

const rwOuterClip = clipTriList(bodyTris, phiRearWindow, 0, projectToHull);
bodyTris = rwOuterClip.outside;
const rwGlassClip = clipTriList(rwOuterClip.inside, (x, y, z) => phiRearWindow(x, y, z) + 0.012, 0, projectToHull);

const swOuterClip = clipTriList(bodyTris, phiSideWindows, 0, projectToHull);
bodyTris = swOuterClip.outside;
const swGlassClip = clipTriList(swOuterClip.inside, phiSideWindowPanes, 0, projectToHull);

bodyTris = clipTriList(bodyTris, (x, y, z) => phiFrontGrille(x, y, z) + 0.0012, 0, projectToHull).outside;
bodyTris = clipTriList(bodyTris, (x, y, z) => phiFrontHeadlampMain(x, y, z) + 0.0012, 0, projectToHull).outside;
bodyTris = clipTriList(bodyTris, (x, y, z) => phiFrontBumperBand(x, y, z) + 0.0012, 0, projectToHull).outside;
bodyTris = clipTriList(bodyTris, (x, y, z) => phiRearTaillamps(x, y, z) + 0.0012, 0, projectToHull).outside;
bodyTris = clipTriList(bodyTris, (x, y, z) => phiRearCenterGarnish(x, y, z) + 0.0012, 0, projectToHull).outside;
bodyTris = clipTriList(bodyTris, (x, y, z) => phiRearBumperPlateAlcove(x, y, z) + 0.0012, 0, projectToHull).outside;
// Lower two-tone satin-silver cladding split (y = 0.292 m along rocker below axle center 0.338 m!)
function phiUpperPaintSplit(x, y, z) {
  const ySplit = z > 1.85 ? 0.372 : (z < -1.60 ? 0.382 : 0.292);
  return y - ySplit;
}
const claddingSplit = clipTriList(bodyTris, phiUpperPaintSplit, 0);
addSymmetricTris(parts.body, claddingSplit.outside);
addSymmetricTris(parts.lowerCladding, claddingSplit.inside);

{
  const flangeRight = new PartMesh('flangeR');
  emitInwardFlange(flangeRight, archClip.edges, phiWheelArch, 0.028);
  emitInwardFlange(flangeRight, wsOuterClip.edges, phiWindshield, 0.010);
  emitInwardFlange(flangeRight, rwOuterClip.edges, phiRearWindow, 0.010);
  emitInwardFlange(flangeRight, swOuterClip.edges, phiSideWindows, 0.010);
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

// Chrome window surrounds + polished-chrome B-pillar & rear-door quarter divider
addSymmetricTris(parts.silver, insetTris(wsGlassClip.outside, 0.0014));
addSymmetricTris(parts.trimBlack, flipTrisInward(insetTris(wsGlassClip.outside, 0.018)));
addSymmetricTris(parts.glass, insetTris(wsGlassClip.inside, 0.0042));

addSymmetricTris(parts.silver, insetTris(rwGlassClip.outside, 0.0014));
addSymmetricTris(parts.trimBlack, flipTrisInward(insetTris(rwGlassClip.outside, 0.018)));
addSymmetricTris(parts.glass, insetTris(rwGlassClip.inside, 0.0042));

addSymmetricTris(parts.silver, insetTris(swGlassClip.outside, 0.0018));
addSymmetricTris(parts.trimBlack, flipTrisInward(insetTris(swGlassClip.outside, 0.018)));
addSymmetricTris(parts.glass, insetTris(swGlassClip.inside, 0.0042));

// Solid 16 mm double-walled 3D interior headliner & inner A/B/C-pillar structural trim
{
  const upperCabinBodyTris = claddingSplit.outside.filter(
    ([a, b, c]) => a[1] > 0.970 && b[1] > 0.970 && c[1] > 0.970 && a[2] < 1.15 && a[2] > -1.75,
  );
  addSymmetricTris(parts.trimBlack, flipTrisInward(insetTris(upperCabinBodyTris, 0.016)));
  const trimFlangeR = new PartMesh('trimFlangeR');
  emitInwardFlange(trimFlangeR, swGlassClip.edges, phiSideWindowPanes, 0.016);
  for (let i = 0; i < trimFlangeR.idx.length; i += 3) {
    const vOf = (vi) => [
      trimFlangeR.pos[vi * 3], trimFlangeR.pos[vi * 3 + 1], trimFlangeR.pos[vi * 3 + 2],
      trimFlangeR.norm[vi * 3], trimFlangeR.norm[vi * 3 + 1], trimFlangeR.norm[vi * 3 + 2],
    ];
    addSymmetricTris(parts.trimBlack, [[vOf(trimFlangeR.idx[i]), vOf(trimFlangeR.idx[i + 1]), vOf(trimFlangeR.idx[i + 2])]]);
  }
}

// Moulded CAD Chrome/Rubber Bezels & Watertight Lamp Tubs
emitMouldedBezelAndLens(traceHullContour(phiFrontGrille, 0.0, 0.720, 2.57, 80, { rMax: 0.52 }), {
  bezelPart: parts.silver,
  tubPart: parts.trimBlack,
  lensPart: null,
  symmetric: false,
  wOut: 0.0075,
  wIn: 0.0042,
  crestH: 0.0032,
  tubDepth: 0.036,
  tubShrink: 0.002,
  withBackplate: true,
});
emitMouldedBezelAndLens(traceHullContour(phiFrontHeadlampMain, 0.62, 0.694, 2.54, 88, { rMax: 0.60 }), {
  bezelPart: parts.silver,
  tubPart: parts.silver,
  lensPart: parts.clearLens,
  symmetric: true,
  wOut: 0.0046,
  wIn: 0.0034,
  crestH: 0.0018,
  lensDepth: 0.0011,
  tubDepth: 0.032,
  tubShrink: 0.002,
  withBackplate: true,
  lensRings: 4,
});
emitMouldedBezelAndLens(traceHullContour(phiFrontBumperBand, 0.52, 0.437, 2.61, 76, { rMax: 0.44 }), {
  bezelPart: parts.trimBlack,
  tubPart: parts.trimBlack,
  lensPart: null,
  symmetric: true,
  wOut: 0.0040,
  wIn: 0.0030,
  crestH: 0.0014,
  tubDepth: 0.028,
  tubShrink: 0.002,
  withBackplate: true,
});
emitMouldedBezelAndLens(traceHullContour(phiRearTaillamps, 0.83, 0.686, -2.50, 88, { rMax: 0.90 }), {
  bezelPart: parts.silver,
  tubPart: parts.trimBlack,
  lensPart: null,
  symmetric: true,
  wOut: 0.0042,
  wIn: 0.0032,
  crestH: 0.0018,
  lensDepth: 0.0010,
  tubDepth: 0.024,
  tubShrink: 0.002,
  withBackplate: true,
});
emitMouldedBezelAndLens(traceHullContour(phiRearCenterGarnish, 0.0, 0.686, -2.55, 72, { rMax: 0.40 }), {
  bezelPart: parts.silver,
  tubPart: parts.trimBlack,
  lensPart: null,
  symmetric: false,
  wOut: 0.0042,
  wIn: 0.0032,
  crestH: 0.0018,
  lensDepth: 0.0010,
  tubDepth: 0.022,
  tubShrink: 0.002,
  withBackplate: true,
});
emitMouldedBezelAndLens(traceHullContour(phiRearBumperPlateAlcove, 0.0, 0.428, -2.59, 68, { rMax: 0.32 }), {
  bezelPart: parts.trimBlack,
  tubPart: parts.trimBlack,
  lensPart: null,
  symmetric: false,
  wOut: 0.0040,
  wIn: 0.0032,
  crestH: 0.0012,
  tubDepth: 0.036,
  tubShrink: 0.002,
  withBackplate: true,
});

// ============================================================================
// 6. Chauffeur-Driven RHD Limousine Interior (Proportioned to Raised 0.97 m Beltline)
// ============================================================================
function addBox(part, cx, cy, cz, hx, hy, hz) {
  const c = [
    [cx - hx, cy - hy, cz - hz], [cx + hx, cy - hy, cz - hz], [cx + hx, cy + hy, cz - hz], [cx - hx, cy + hy, cz - hz],
    [cx - hx, cy - hy, cz + hz], [cx + hx, cy - hy, cz + hz], [cx + hx, cy + hy, cz + hz], [cx - hx, cy + hy, cz + hz],
  ];
  for (const [a, b, d, e] of [[4, 5, 6, 7], [1, 0, 3, 2], [5, 1, 2, 6], [0, 4, 7, 3], [7, 6, 2, 3], [0, 1, 5, 4]]) {
    part.addFlatQuad(c[a], c[b], c[d], c[e]);
  }
}

{
  const cab = parts.trimBlack;
  cab.addFlatQuad([-0.76, 0.46, -1.56], [0.76, 0.46, -1.56], [0.76, 0.46, 1.02], [-0.76, 0.46, 1.02]);
  cab.addFlatQuad([-0.66, 1.39, 0.40], [0.66, 1.39, 0.40], [0.66, 1.39, -1.00], [-0.66, 1.39, -1.00]);

  addBox(cab, 0, 0.85, 0.74, 0.72, 0.11, 0.22);
  addBox(cab, -0.38, 0.96, 0.64, 0.18, 0.05, 0.09);
  addBox(cab, 0, 0.60, 0.06, 0.13, 0.12, 0.76);
  addBox(cab, 0, 1.34, 0.40, 0.09, 0.022, 0.022);

  const swx = -0.38, swy = 0.93, swz = 0.48;
  const SW_SEGS = 16;
  for (let i = 0; i < SW_SEGS; i++) {
    const a0 = (i / SW_SEGS) * Math.PI * 2;
    const a1 = ((i + 1) / SW_SEGS) * Math.PI * 2;
    const r0 = 0.145, r1 = 0.165;
    cab.addFlatQuad(
      [swx + Math.cos(a0) * r0, swy + Math.sin(a0) * r0, swz],
      [swx + Math.cos(a0) * r1, swy + Math.sin(a0) * r1, swz],
      [swx + Math.cos(a1) * r1, swy + Math.sin(a1) * r1, swz],
      [swx + Math.cos(a1) * r0, swy + Math.sin(a1) * r0, swz],
    );
  }
  for (const sx of [-0.38, 0.38]) {
    addBox(cab, sx, 0.60, 0.26, 0.23, 0.09, 0.23);
    addBox(cab, sx, 0.85, 0.08, 0.23, 0.20, 0.065);
    addBox(cab, sx, 1.10, 0.06, 0.12, 0.068, 0.05);
    addBox(cab, sx, 0.60, -0.78, 0.25, 0.095, 0.25);
    addBox(cab, sx, 0.87, -1.02, 0.25, 0.21, 0.07);
    addBox(cab, sx, 1.12, -1.04, 0.13, 0.072, 0.055);
  }
  for (const s of [-1, 1]) {
    addBox(cab, s * 0.75, 0.70, -0.10, 0.04, 0.25, 1.12);
  }
  addBox(cab, 0, 0.92, -1.38, 0.68, 0.045, 0.20);
}

// ============================================================================
// 7. 1:1 Blueprint & Real GZG50 Front & Rear Lamp Assemblies
// ============================================================================
{
  function emitPhoenixShield(cx, cy, zSeed, hx, hy, isRear) {
    const pt = (dx, dy, off) => projectToHull(cx + dx, cy + dy, zSeed, off, 5);
    const quad = (part, x0, x1, y0, y1, off) => {
      const a = pt(x0, y0, off), b = pt(x1, y0, off), c = pt(x1, y1, off), d = pt(x0, y1, off);
      if (isRear) part.addQuadVerts(a, d, c, b);
      else part.addQuadVerts(a, b, c, d);
    };
    quad(parts.silver, -hx, hx, -hy, hy, 0.0026);
    quad(parts.trimBlack, -hx * 0.80, hx * 0.80, -hy * 0.82, hy * 0.82, 0.0035);
    const wingPts = [
      [0, -hy * 0.55], [hx * 0.58, hy * 0.16], [hx * 0.66, hy * 0.52], [hx * 0.22, hy * 0.24],
      [0, hy * 0.62], [-hx * 0.22, hy * 0.24], [-hx * 0.66, hy * 0.52], [-hx * 0.58, hy * 0.16],
    ];
    const cG = pt(0, 0.001, 0.0052);
    for (let i = 0; i < wingPts.length; i++) {
      const a = wingPts[i], b = wingPts[(i + 1) % wingPts.length];
      const pA = pt(a[0], a[1], 0.0044), pB = pt(b[0], b[1], 0.0044);
      if (isRear) parts.gold.addTriVerts(cG, pB, pA);
      else parts.gold.addTriVerts(cG, pA, pB);
    }
  }

  // 7A. Tall Proud Cross-Hatch Chrome Radiator Grille (y = 0.596..0.844) + Phoenix Shield + Hood Ornament
  {
    const gZ = (x, y) => solveHullZ(x, y, true);
    const fQuad = (part, x0, x1, y0, y1, depth) => {
      const a = [x0, y0, gZ(x0, y0) - depth, 0, 0, 1];
      const b = [x1, y0, gZ(x1, y0) - depth, 0, 0, 1];
      const c = [x1, y1, gZ(x1, y1) - depth, 0, 0, 1];
      const d = [x0, y1, gZ(x0, y1) - depth, 0, 0, 1];
      part.addQuadVerts(a, b, c, d);
    };

    for (let i = 0; i < 16; i++) {
      const x0 = -0.408 + (i / 16) * 0.816, x1 = x0 + 0.816 / 16;
      fQuad(parts.silver, x0, x1, 0.840, 0.860, -0.0036);
    }
    for (const hy of [0.636, 0.692, 0.748, 0.804]) {
      for (let i = 0; i < 14; i++) {
        const x0 = -0.394 + (i / 14) * 0.788, x1 = x0 + 0.788 / 14;
        fQuad(parts.silver, x0, x1, hy - 0.0022, hy + 0.0022, 0.0068);
      }
    }
    for (let k = -13; k <= 13; k++) {
      const sx = k * 0.0294;
      const hw = k === 0 ? 0.0034 : 0.0020;
      fQuad(parts.silver, sx - hw, sx + hw, 0.602, 0.838, 0.0044);
    }
    emitPhoenixShield(0.0, 0.722, 2.58, 0.028, 0.036, false);

    const hBase = projectToHull(0, 0.90, 2.42, 0.002, 5);
    addBox(parts.silver, 0, hBase[1] + 0.008, hBase[2], 0.004, 0.008, 0.006);
    addBox(parts.gold, 0, hBase[1] + 0.020, hBase[2], 0.011, 0.010, 0.003);
  }

  // 7B. Authentic GZG50 Full-Bleed Rectangular Crystal-Fluted Headlamp per Side (No Round Lamp, Bright Chrome Interior)
  {
    const fOptic = (x, y, depth, nx = 0, ny = 0, nz = 1) => [x, y, solveHullZ(x, y, true) - depth, nx, ny, nz];
    const reflTris = [], glowTris = [], fluteTris = [];

    // Full-bleed rectangular faceted reflector filling the entire headlamp opening (x: 0.440..0.788, y: 0.598..0.790)
    const NX = 14, NY = 8;
    const xMin = 0.440, xMax = 0.788, yMin = 0.598, yMax = 0.790;
    const grid = [];
    for (let ix = 0; ix <= NX; ix++) {
      const fx = ix / NX;
      const x = xMin + fx * (xMax - xMin);
      const col = [];
      for (let iy = 0; iy <= NY; iy++) {
        const fy = iy / NY;
        const y = yMin + fy * (yMax - yMin);
        // Dish gently inward as a rectangular multi-reflector (bright chrome border bevel + bright crystal center)
        const dx = Math.abs(fx - 0.5) * 2;
        const dy = Math.abs(fy - 0.5) * 2;
        const edge = Math.max(dx, dy);
        const depth = 0.0055 + 0.0110 * (1 - edge * edge);
        const nx = (fx - 0.5) * -0.22;
        const ny = (fy - 0.5) * -0.22;
        col.push(fOptic(x, y, depth, nx, ny, 0.96));
      }
      grid.push(col);
    }
    for (let ix = 0; ix < NX; ix++) {
      for (let iy = 0; iy < NY; iy++) {
        const a = grid[ix][iy], b = grid[ix + 1][iy], c = grid[ix + 1][iy + 1], d = grid[ix][iy + 1];
        // Outer 1-cell chrome reflector frame + bright shimmering rectangular crystal core
        const isBorder = ix === 0 || ix === NX - 1 || iy === 0 || iy === NY - 1;
        if (isBorder) reflTris.push([a, b, c], [a, c, d]);
        else glowTris.push([a, b, c], [a, c, d]);
      }
    }

    // Crisp horizontal centerline & subtle vertical glass fluting across the rectangular crystal lens
    for (let ix = 0; ix < 10; ix++) {
      const x0 = xMin + (ix / 10) * (xMax - xMin), x1 = x0 + (xMax - xMin) / 10;
      fluteTris.push(
        [fOptic(x0, 0.6928, 0.0028), fOptic(x1, 0.6928, 0.0028), fOptic(x1, 0.6952, 0.0028)],
        [fOptic(x0, 0.6928, 0.0028), fOptic(x1, 0.6952, 0.0028), fOptic(x0, 0.6952, 0.0028)],
      );
    }
    for (let k = 1; k < 10; k++) {
      const fx = xMin + (k / 10) * (xMax - xMin);
      const hw = 0.0008;
      const d = 0.0024;
      fluteTris.push(
        [fOptic(fx - hw, yMin + 0.003, d), fOptic(fx + hw, yMin + 0.003, d), fOptic(fx + hw, yMax - 0.003, d)],
        [fOptic(fx - hw, yMin + 0.003, d), fOptic(fx + hw, yMax - 0.003, d), fOptic(fx - hw, yMax - 0.003, d)],
      );
    }

    // Bright seamless wraparound corner crystal reflector
    const cornerGlowTris = [], cornerSilverTris = [];
    const U_C = 14, V_C = 6;
    const sampleCornerWrap = (u, y) => {
      const zEnd = 2.485 - 0.042 * clamp((y - yMin) / (yMax - yMin), 0, 1);
      let sx, sz;
      if (u < 0.50) {
        const t = u / 0.50;
        sx = 0.784 + t * (0.875 - 0.784);
        sz = 2.50 - t * 0.025;
      } else {
        const t = (u - 0.50) / 0.50;
        sx = 0.898;
        sz = 2.475 - t * (2.475 - zEnd);
      }
      const pMid = projectToHull(sx, y, sz, 0, 6);
      return [pMid[0], pMid[1], pMid[2]];
    };
    const cGrid = [];
    for (let iu = 0; iu <= U_C; iu++) {
      const col = [];
      for (let iv = 0; iv <= V_C; iv++) {
        const y = yMin + (iv / V_C) * (yMax - yMin);
        const [px, py, pz] = sampleCornerWrap(iu / U_C, y);
        col.push(projectToHull(px, py, pz, iv === 3 ? -0.0036 : -0.0062, 5));
      }
      cGrid.push(col);
    }
    for (let iu = 0; iu < U_C; iu++) {
      for (let iv = 0; iv < V_C; iv++) {
        const a = cGrid[iu][iv], b = cGrid[iu + 1][iv], c = cGrid[iu + 1][iv + 1], d = cGrid[iu][iv + 1];
        if (iv === 0 || iv === V_C - 1 || iu === U_C - 1) cornerSilverTris.push([a, b, c], [a, c, d]);
        else cornerGlowTris.push([a, b, c], [a, c, d]);
      }
    }

    addSymmetricTris(parts.silver, reflTris);
    addSymmetricTris(parts.headlamp, glowTris);
    addSymmetricTris(parts.silver, fluteTris);
    addSymmetricTris(parts.headlamp, cornerGlowTris);
    addSymmetricTris(parts.silver, cornerSilverTris);
  }

  // 7C. Wide Front Bumper Lower Band Flanking License Plate (Inner Cooling Grille + Middle Fog Lamp + Outer Turn Signal)
  {
    const fBumperPt = (x, y, depth) => projectToHull(x, y, 2.62, -depth, 5);
    const intakeTris = [], fogSilverTris = [], fogGlowTris = [], turnAmbTris = [], divTris = [];
    const COLS = 24, ROWS = 4;
    const grid = [];
    for (let ic = 0; ic <= COLS; ic++) {
      const x = 0.190 + (ic / COLS) * (0.802 - 0.190);
      const col = [];
      const isDiv = ic === 8 || ic === 16;
      for (let ir = 0; ir <= ROWS; ir++) {
        const y = 0.406 + (ir / ROWS) * (0.468 - 0.406);
        col.push(fBumperPt(x, y, isDiv ? 0.0018 : (ic < 8 ? 0.0085 : 0.0032)));
      }
      grid.push(col);
    }
    for (let ic = 0; ic < COLS; ic++) {
      for (let ir = 0; ir < ROWS; ir++) {
        const a = grid[ic][ir], b = grid[ic + 1][ir], c = grid[ic + 1][ir + 1], d = grid[ic][ir + 1];
        if (ic < 8) intakeTris.push([a, b, c], [a, c, d]);
        else if (ic === 8 || ic === 16) divTris.push([a, b, c], [a, c, d]);
        else if (ic < 16) {
          if (ic >= 10 && ic <= 14 && (ir === 1 || ir === 2)) fogGlowTris.push([a, b, c], [a, c, d]);
          else fogSilverTris.push([a, b, c], [a, c, d]);
        } else {
          turnAmbTris.push([a, b, c], [a, c, d]);
        }
      }
    }
    for (let ic = 0; ic < 7; ic++) {
      const x0 = 0.194 + ic * 0.028, x1 = x0 + 0.028;
      divTris.push(
        [fBumperPt(x0, 0.434, 0.0025), fBumperPt(x1, 0.434, 0.0025), fBumperPt(x1, 0.440, 0.0025)],
        [fBumperPt(x0, 0.434, 0.0025), fBumperPt(x1, 0.440, 0.0025), fBumperPt(x0, 0.440, 0.0025)],
      );
    }
    addSymmetricTris(parts.trimBlack, intakeTris);
    addSymmetricTris(parts.silver, divTris);
    addSymmetricTris(parts.silver, fogSilverTris);
    addSymmetricTris(parts.headlamp, fogGlowTris);
    addSymmetricTris(parts.amber, turnAmbTris);
  }

  // 7D. Authentic GZG50 Single-Row 4-Lamps-Per-Side Wraparound Rear Taillamps + Center Brushed-Silver Reverse Garnish!
  //     Left Side : [1: Wraparound AMBER] | [2: RUBY RED] | [3: RUBY RED] | [4: RUBY RED]
  //     Center    : [White Reverse | Silver Keyhole Crest | White Reverse]
  //     Right Side: [4: RUBY RED] | [3: RUBY RED] | [2: RUBY RED] | [1: Wraparound AMBER]
  {
    const rubyTris = [], ambTris = [], mullionTris = [], grooveTris = [];

    const sampleRear4Lamp = (u, y) => {
      const zSideEnd = -2.410 + 0.046 * clamp((y - 0.635) / 0.102, 0, 1);
      let sx, sz;
      if (u < 0.74) {
        const t = u / 0.74;
        sx = 0.302 + t * (0.838 - 0.302);
        sz = -2.55 + t * 0.05;
      } else {
        const t = (u - 0.74) / 0.26;
        sx = 0.905;
        sz = -2.50 + t * (2.50 + zSideEnd);
      }
      const p = projectToHull(sx, y, sz, 0, 6);
      return [p[0], p[1], p[2]];
    };

    const chambers = [
      { u0: 0.005, u1: 0.222, isAmber: false, cols: 8 },
      { u0: 0.246, u1: 0.464, isAmber: false, cols: 8 },
      { u0: 0.488, u1: 0.706, isAmber: false, cols: 8 },
      { u0: 0.730, u1: 0.994, isAmber: true,  cols: 12 },
    ];
    const ROWS_C = 5;
    for (const ch of chambers) {
      const grid = [];
      for (let ic = 0; ic <= ch.cols; ic++) {
        const fc = ic / ch.cols;
        const u = ch.u0 + fc * (ch.u1 - ch.u0);
        const col = [];
        for (let ir = 0; ir <= ROWS_C; ir++) {
          const fr = ir / ROWS_C;
          const y = 0.635 + fr * (0.737 - 0.635);
          const [px, py, pz] = sampleRear4Lamp(u, y);
          const edgeU = Math.sin(fc * Math.PI);
          const edgeV = Math.sin(fr * Math.PI);
          const flute = 0.0005 * Math.cos(fc * ch.cols * Math.PI * 2);
          const off = -0.0062 + 0.0050 * Math.pow(edgeU * edgeV, 0.38) + flute * edgeU * edgeV;
          col.push(projectToHull(px, py, pz, off, 5));
        }
        grid.push(col);
      }
      const target = ch.isAmber ? ambTris : rubyTris;
      for (let ic = 0; ic < ch.cols; ic++) {
        for (let ir = 0; ir < ROWS_C; ir++) {
          const a = grid[ic][ir], b = grid[ic + 1][ir], c = grid[ic + 1][ir + 1], d = grid[ic][ir + 1];
          target.push([a, b, c], [a, c, d]);
        }
      }
    }

    for (const uDiv of [0.234, 0.476, 0.718]) {
      for (let ir = 0; ir < 4; ir++) {
        const y0 = 0.633 + (ir / 4) * (0.739 - 0.633);
        const y1 = 0.633 + ((ir + 1) / 4) * (0.739 - 0.633);
        const [g0x, g0y, g0z] = sampleRear4Lamp(uDiv - 0.012, y0);
        const [g1x, g1y, g1z] = sampleRear4Lamp(uDiv + 0.012, y0);
        const [g2x, g2y, g2z] = sampleRear4Lamp(uDiv + 0.012, y1);
        const [g3x, g3y, g3z] = sampleRear4Lamp(uDiv - 0.012, y1);
        grooveTris.push(
          [projectToHull(g0x, g0y, g0z, -0.0068, 5), projectToHull(g1x, g1y, g1z, -0.0068, 5), projectToHull(g2x, g2y, g2z, -0.0068, 5)],
          [projectToHull(g0x, g0y, g0z, -0.0068, 5), projectToHull(g2x, g2y, g2z, -0.0068, 5), projectToHull(g3x, g3y, g3z, -0.0068, 5)],
        );
        const [m0x, m0y, m0z] = sampleRear4Lamp(uDiv - 0.0045, y0);
        const [m1x, m1y, m1z] = sampleRear4Lamp(uDiv + 0.0045, y0);
        const [m2x, m2y, m2z] = sampleRear4Lamp(uDiv + 0.0045, y1);
        const [m3x, m3y, m3z] = sampleRear4Lamp(uDiv - 0.0045, y1);
        mullionTris.push(
          [projectToHull(m0x, m0y, m0z, -0.0004, 5), projectToHull(m1x, m1y, m1z, -0.0004, 5), projectToHull(m2x, m2y, m2z, -0.0004, 5)],
          [projectToHull(m0x, m0y, m0z, -0.0004, 5), projectToHull(m2x, m2y, m2z, -0.0004, 5), projectToHull(m3x, m3y, m3z, -0.0004, 5)],
        );
      }
    }

    addSymmetricTris(parts.taillamp, rubyTris);
    addSymmetricTris(parts.amber, ambTris);
    addSymmetricTris(parts.trimBlack, grooveTris);
    addSymmetricTris(parts.silver, mullionTris);

    const revGlowTris = [], revSilverTris = [], revBridgeTris = [];
    const C_COLS = 12, C_ROWS = 4;
    const cGrid = [];
    for (let ic = 0; ic <= C_COLS; ic++) {
      const x = (ic / C_COLS) * 0.282;
      const col = [];
      for (let ir = 0; ir <= C_ROWS; ir++) {
        const y = 0.635 + (ir / C_ROWS) * (0.737 - 0.635);
        const isPlinth = ic <= 3;
        const isRev = ic >= 4 && ic <= 11 && ir >= 1 && ir <= 3;
        const depth = isPlinth ? -0.0014 : (isRev ? -0.0018 : -0.0048);
        col.push(projectToHull(x, y, -2.55, depth, 5));
      }
      cGrid.push(col);
    }
    for (let ic = 0; ic < C_COLS; ic++) {
      for (let ir = 0; ir < C_ROWS; ir++) {
        const a = cGrid[ic][ir], b = cGrid[ic + 1][ir], c = cGrid[ic + 1][ir + 1], d = cGrid[ic][ir + 1];
        if (ic >= 4 && ic < 11 && ir >= 1 && ir < 3) revGlowTris.push([a, b, c], [a, c, d]);
        else revSilverTris.push([a, b, c], [a, c, d]);
      }
    }
    for (let iy = 0; iy < 4; iy++) {
      const y0 = 0.628 + (iy / 4) * (0.744 - 0.628);
      const y1 = 0.628 + ((iy + 1) / 4) * (0.744 - 0.628);
      const a = projectToHull(0.286, y0, -2.55, 0.0016, 5);
      const b = projectToHull(0.298, y0, -2.55, 0.0016, 5);
      const c = projectToHull(0.298, y1, -2.55, 0.0016, 5);
      const d = projectToHull(0.286, y1, -2.55, 0.0016, 5);
      revBridgeTris.push([a, b, c], [a, c, d]);
    }
    addSymmetricTris(parts.headlamp, revGlowTris);
    addSymmetricTris(parts.silver, revSilverTris);
    addSymmetricTris(parts.silver, revBridgeTris);

    emitPhoenixShield(0.0, 0.686, -2.55, 0.012, 0.016, true);
    emitPhoenixShield(0.0, 0.802, -2.52, 0.015, 0.020, true);
    for (let k = -3; k <= 3; k++) {
      const lx = k * 0.064;
      const archY = 0.848 - 0.006 * (k * k) / 9;
      const a = projectToHull(lx - 0.010, archY - 0.005, -2.51, 0.0022, 5);
      const b = projectToHull(lx - 0.010, archY + 0.005, -2.51, 0.0022, 5);
      const c = projectToHull(lx + 0.010, archY + 0.005, -2.51, 0.0022, 5);
      const d = projectToHull(lx + 0.010, archY - 0.005, -2.51, 0.0022, 5);
      parts.silver.addQuadVerts(a, b, c, d);
    }
  }
}

// ============================================================================
// 8. Blueprint-Matched Fender Mirrors, Front Fender Amber Markers, Wraparound
//    Chrome Mouldings, 4 VIP Doors (0.94 m Front + 1.24 m Rear!), Fuel Door & Exhaust
// ============================================================================
{
  const X_SIDE_SEED = 0.92;

  // 8A. Fender-Mounted Chrome Wing Mirrors directly above front wheel axle (z = +1.68, on 0.92 m tall fender!)
  {
    const mcz = 1.680;
    for (const s of [-1, 1]) {
      const base = projectToHull(s * 0.815, 0.92, mcz, 0.001, 5);
      const bx = base[0], by = base[1];
      addBox(parts.trimBlack, bx, by + 0.005, mcz + 0.006, 0.013, 0.006, 0.022);
      addBox(parts.silver, bx + s * 0.012, by + 0.030, mcz - 0.005, 0.008, 0.022, 0.009);
      const hx = bx + s * 0.032, hy = by + 0.062, hz = mcz - 0.016;
      addBox(parts.silver, hx, hy, hz, 0.046, 0.030, 0.020);
      addBox(parts.trimBlack, hx, hy, hz - 0.019, 0.042, 0.026, 0.003);
      addBox(parts.silver, hx, hy, hz - 0.022, 0.039, 0.023, 0.002);
    }
  }

  // 8B. Front Fender Side Rectangular Amber Marker Lamp
  {
    const smSilver = [], smAmber = [];
    const z0 = 2.195, z1 = 2.295, y0 = 0.494, y1 = 0.526;
    const f0 = projectToHull(X_SIDE_SEED, y0, z0, 0.0022, 5);
    const f1 = projectToHull(X_SIDE_SEED, y0, z1, 0.0022, 5);
    const f2 = projectToHull(X_SIDE_SEED, y1, z1, 0.0022, 5);
    const f3 = projectToHull(X_SIDE_SEED, y1, z0, 0.0022, 5);
    smSilver.push([f0, f1, f2], [f0, f2, f3]);

    const a0 = projectToHull(X_SIDE_SEED, y0 + 0.004, z0 + 0.006, 0.0036, 5);
    const a1 = projectToHull(X_SIDE_SEED, y0 + 0.004, z1 - 0.006, 0.0036, 5);
    const a2 = projectToHull(X_SIDE_SEED, y1 - 0.004, z1 - 0.006, 0.0036, 5);
    const a3 = projectToHull(X_SIDE_SEED, y1 - 0.004, z0 + 0.006, 0.0036, 5);
    smAmber.push([a0, a1, a2], [a0, a2, a3]);

    addSymmetricTris(parts.silver, smSilver);
    addSymmetricTris(parts.amber, smAmber);
  }

  // 8C. Full-Width Wraparound Front & Rear Bumper Black + Chrome Rub-Strips
  {
    const N_FB = 46;
    const fbBlack = [], fbChrome = [];
    for (let i = 0; i < N_FB; i++) {
      const sampleFB = (t) => {
        if (t < 0.72) {
          const ang = (t / 0.72) * (Math.PI * 0.5);
          return [Math.sin(ang) * 0.92, 2.48 + Math.cos(ang) * 0.16];
        }
        const u = (t - 0.72) / 0.28;
        return [0.92, 2.48 - u * (2.48 - 2.065)];
      };
      const [sx0, sz0] = sampleFB(i / N_FB);
      const [sx1, sz1] = sampleFB((i + 1) / N_FB);
      const b0 = projectToHull(sx0, 0.522, sz0, 0.0024, 6);
      const b1 = projectToHull(sx0, 0.550, sz0, 0.0024, 6);
      const b2 = projectToHull(sx1, 0.550, sz1, 0.0024, 6);
      const b3 = projectToHull(sx1, 0.522, sz1, 0.0024, 6);
      fbBlack.push([b0, b3, b2], [b0, b2, b1]);

      const c0 = projectToHull(sx0, 0.530, sz0, 0.0042, 6);
      const c1 = projectToHull(sx0, 0.544, sz0, 0.0042, 6);
      const c2 = projectToHull(sx1, 0.544, sz1, 0.0042, 6);
      const c3 = projectToHull(sx1, 0.530, sz1, 0.0042, 6);
      fbChrome.push([c0, c3, c2], [c0, c2, c1]);
    }
    addSymmetricTris(parts.trimBlack, fbBlack);
    addSymmetricTris(parts.silver, fbChrome);
  }

  {
    const N_RB = 50;
    const rbBlack = [], rbChrome = [];
    for (let i = 0; i < N_RB; i++) {
      const sampleRB = (t) => {
        if (t < 0.64) {
          const ang = (t / 0.64) * (Math.PI * 0.5);
          return [Math.sin(ang) * 0.92, -2.47 - Math.cos(ang) * 0.17];
        }
        const u = (t - 0.64) / 0.36;
        return [0.92, -2.47 + u * (2.47 - 1.765)];
      };
      const [sx0, sz0] = sampleRB(i / N_RB);
      const [sx1, sz1] = sampleRB((i + 1) / N_RB);
      const b0 = projectToHull(sx0, 0.542, sz0, 0.0024, 6);
      const b1 = projectToHull(sx0, 0.570, sz0, 0.0024, 6);
      const b2 = projectToHull(sx1, 0.570, sz1, 0.0024, 6);
      const b3 = projectToHull(sx1, 0.542, sz1, 0.0024, 6);
      rbBlack.push([b0, b1, b2], [b0, b2, b3]);

      const c0 = projectToHull(sx0, 0.550, sz0, 0.0042, 6);
      const c1 = projectToHull(sx0, 0.564, sz0, 0.0042, 6);
      const c2 = projectToHull(sx1, 0.564, sz1, 0.0042, 6);
      const c3 = projectToHull(sx1, 0.550, sz1, 0.0042, 6);
      rbChrome.push([c0, c1, c2], [c0, c2, c3]);
    }
    addSymmetricTris(parts.trimBlack, rbBlack);
    addSymmetricTris(parts.silver, rbChrome);
  }

  // 8D. Hood & Trunk Lid Top Parting Seams
  {
    const hoodTris = [], trunkTris = [];
    for (let i = 0; i < 16; i++) {
      const t0 = i / 16, t1 = (i + 1) / 16;
      const hz0 = 1.06 + t0 * (2.52 - 1.06), hz1 = 1.06 + t1 * (2.52 - 1.06);
      const hx0 = 0.785 - 0.035 * t0, hx1 = 0.785 - 0.035 * t1;
      const ha = projectToHull(hx0 - 0.0016, 0.96, hz0, 0.0018, 5);
      const hb = projectToHull(hx0 + 0.0016, 0.96, hz0, 0.0018, 5);
      const hc = projectToHull(hx1 + 0.0016, 0.96, hz1, 0.0018, 5);
      const hd = projectToHull(hx1 - 0.0016, 0.96, hz1, 0.0018, 5);
      hoodTris.push([ha, hd, hc], [ha, hc, hb]);

      const tz0 = -1.64 - t0 * (2.52 - 1.64), tz1 = -1.64 - t1 * (2.52 - 1.64);
      const tx0 = 0.760 - 0.030 * t0, tx1 = 0.760 - 0.030 * t1;
      const ta = projectToHull(tx0 - 0.0016, 0.97, tz0, 0.0018, 5);
      const tb = projectToHull(tx0 + 0.0016, 0.97, tz0, 0.0018, 5);
      const tc = projectToHull(tx1 + 0.0016, 0.97, tz1, 0.0018, 5);
      const td = projectToHull(tx1 - 0.0016, 0.97, tz1, 0.0018, 5);
      trunkTris.push([ta, tb, tc], [ta, tc, td]);
    }
    addSymmetricTris(parts.trimBlack, hoodTris);
    addSymmetricTris(parts.trimBlack, trunkTris);
  }

  // 8E. Tall 77 cm 4-Door Shut-Lines (y = 0.205..0.974 m), Chrome Rocker & Wheel-Arch Mouldings,
  //     4 Chrome Door Handles Above Wheel Arch Level (y = 0.858..0.898 m), Fuel Door & C-Pillar Gold Crest!
  function emitSideRibbon(zPts, yPts, halfThick, isVertical, off = 0.0022) {
    const tris = [];
    for (let i = 0; i < zPts.length - 1; i++) {
      const z0 = zPts[i], y0 = yPts[i], z1 = zPts[i + 1], y1 = yPts[i + 1];
      const a = projectToHull(X_SIDE_SEED, isVertical ? y0 : y0 - halfThick, isVertical ? z0 - halfThick : z0, off, 5);
      const b = projectToHull(X_SIDE_SEED, isVertical ? y0 : y0 + halfThick, isVertical ? z0 + halfThick : z0, off, 5);
      const c = projectToHull(X_SIDE_SEED, isVertical ? y1 : y1 + halfThick, isVertical ? z1 + halfThick : z1, off, 5);
      const d = projectToHull(X_SIDE_SEED, isVertical ? y1 : y1 - halfThick, isVertical ? z1 - halfThick : z1, off, 5);
      tris.push([a, b, c], [a, c, d]);
    }
    return tris;
  }

  const yDoor = Array.from({ length: 18 }, (_, i) => 0.206 + (i / 17) * (0.974 - 0.206));
  // Front door leading shut-line: curves slightly from A-pillar cowl (+0.985) forward to +1.035 and straight down!
  addSymmetricTris(
    parts.trimBlack,
    emitSideRibbon(yDoor.map((y) => 1.035 - 0.048 * Math.pow(clamp((y - 0.84) / 0.134, 0, 1), 1.4)), yDoor, 0.0016, true),
  );
  // Center B-pillar door shut-line at z = -0.055 m (~1:1 front 1.09 m & rear 1.09 m doors!)
  addSymmetricTris(parts.trimBlack, emitSideRibbon(yDoor.map(() => -0.055), yDoor, 0.0017, true));
  // Rear VIP door trailing shut-line: z = -1.145 at beltline (y=0.974) curving smoothly forward around rear wheel arch to z = -0.925!
  addSymmetricTris(
    parts.trimBlack,
    emitSideRibbon(yDoor.map((y) => -0.925 - 0.220 * Math.pow(clamp((y - 0.460) / 0.514, 0, 1), 0.92)), yDoor, 0.0016, true),
  );

  // Chrome rocker strip below axle center (y = 0.294 m) + conformal chrome wheel-arch fender lips!
  const zSill = Array.from({ length: 18 }, (_, i) => -0.96 + (i / 17) * (1.28 - (-0.96)));
  addSymmetricTris(parts.silver, emitSideRibbon(zSill, zSill.map(() => 0.294), 0.0085, false, 0.0032));
  for (const wz of [WHEEL_Z_F, WHEEL_Z_R]) {
    const archLipTris = [];
    const A_SEGS = 28;
    const rIn = ARCH_R + 0.003, rOut = ARCH_R + 0.017;
    for (let i = 0; i < A_SEGS; i++) {
      const a0 = -0.10 + (i / A_SEGS) * (Math.PI + 0.20);
      const a1 = -0.10 + ((i + 1) / A_SEGS) * (Math.PI + 0.20);
      const pI0 = projectToHull(X_SIDE_SEED, WHEEL_Y + Math.sin(a0) * rIn, wz + Math.cos(a0) * rIn, 0.0028, 5);
      const pO0 = projectToHull(X_SIDE_SEED, WHEEL_Y + Math.sin(a0) * rOut, wz + Math.cos(a0) * rOut, 0.0028, 5);
      const pO1 = projectToHull(X_SIDE_SEED, WHEEL_Y + Math.sin(a1) * rOut, wz + Math.cos(a1) * rOut, 0.0028, 5);
      const pI1 = projectToHull(X_SIDE_SEED, WHEEL_Y + Math.sin(a1) * rIn, wz + Math.cos(a1) * rIn, 0.0028, 5);
      archLipTris.push([pI0, pO1, pO0], [pI0, pI1, pO1]);
    }
    addSymmetricTris(parts.silver, archLipTris);
  }

  // 4 chrome door handles clearly above wheel-arch crest (y = 0.858..0.898, right ahead of B & C shut-lines!)
  for (const [z0, z1] of [[-0.005, 0.155], [-1.075, -0.915]]) {
    const y0 = 0.858, y1 = 0.898;
    const bezel = [
      projectToHull(X_SIDE_SEED, y0, z0, 0.0018, 5),
      projectToHull(X_SIDE_SEED, y0, z1, 0.0018, 5),
      projectToHull(X_SIDE_SEED, y1, z1, 0.0018, 5),
      projectToHull(X_SIDE_SEED, y1, z0, 0.0018, 5),
    ];
    addSymmetricTris(parts.trimBlack, [[bezel[0], bezel[1], bezel[2]], [bezel[0], bezel[2], bezel[3]]]);
    const bar = [
      projectToHull(X_SIDE_SEED, y0 + 0.008, z0 + 0.012, 0.0050, 5),
      projectToHull(X_SIDE_SEED, y0 + 0.008, z1 - 0.012, 0.0050, 5),
      projectToHull(X_SIDE_SEED, y1 - 0.008, z1 - 0.012, 0.0050, 5),
      projectToHull(X_SIDE_SEED, y1 - 0.008, z0 + 0.012, 0.0050, 5),
    ];
    addSymmetricTris(parts.silver, [[bar[0], bar[1], bar[2]], [bar[0], bar[2], bar[3]]]);
  }

  // Left-side (+X) square fuel filler door cleanly above rear wheel arch level (y = 0.748..0.846)!
  {
    const fz0 = -1.96, fz1 = -1.80, fy0 = 0.748, fy1 = 0.846, t = 0.0022;
    const emitLeftQuad = (zA, zB, yA, yB) => {
      const a = projectToHull(X_SIDE_SEED, yA, zA, 0.0018, 5);
      const b = projectToHull(X_SIDE_SEED, yA, zB, 0.0018, 5);
      const c = projectToHull(X_SIDE_SEED, yB, zB, 0.0018, 5);
      const d = projectToHull(X_SIDE_SEED, yB, zA, 0.0018, 5);
      parts.trimBlack.addQuadVerts(a, b, c, d);
    };
    emitLeftQuad(fz0, fz1, fy0, fy0 + t);
    emitLeftQuad(fz0, fz1, fy1 - t, fy1);
    emitLeftQuad(fz0, fz0 + t, fy0, fy1);
    emitLeftQuad(fz1 - t, fz1, fy0, fy1);
  }

  // Signature Formal VIP C-Pillar Gold Phoenix Crest Badge (centered in C-pillar sail panel)
  {
    const cSilver = [], cGold = [];
    const cz = -1.21, cy = 1.145;
    const cCenterS = projectToHull(X_SIDE_SEED, cy, cz, 0.0024, 5);
    const cCenterG = projectToHull(X_SIDE_SEED, cy, cz, 0.0036, 5);
    for (let i = 0; i < 12; i++) {
      const a0 = (i / 12) * Math.PI * 2, a1 = ((i + 1) / 12) * Math.PI * 2;
      const s0 = projectToHull(X_SIDE_SEED, cy + Math.sin(a0) * 0.024, cz + Math.cos(a0) * 0.018, 0.0020, 5);
      const s1 = projectToHull(X_SIDE_SEED, cy + Math.sin(a1) * 0.024, cz + Math.cos(a1) * 0.018, 0.0020, 5);
      cSilver.push([cCenterS, s0, s1]);
      const g0 = projectToHull(X_SIDE_SEED, cy + Math.sin(a0) * 0.016, cz + Math.cos(a0) * 0.012, 0.0032, 5);
      const g1 = projectToHull(X_SIDE_SEED, cy + Math.sin(a1) * 0.016, cz + Math.cos(a1) * 0.012, 0.0032, 5);
      cGold.push([cCenterG, g0, g1]);
    }
    addSymmetricTris(parts.silver, cSilver);
    addSymmetricTris(parts.gold, cGold);
  }

  // Single Right-Side (-X = car's right side) Round Chrome Exhaust Tip
  {
    const ex = -0.505, ey = 0.250;
    const segs = 18;
    const rOut = 0.032, rIn = 0.026, z0 = -2.42, z1 = -2.535;
    for (let i = 0; i < segs; i++) {
      const a0 = (i / segs) * Math.PI * 2;
      const a1 = ((i + 1) / segs) * Math.PI * 2;
      const p0 = [ex + Math.cos(a0) * rOut, ey + Math.sin(a0) * rOut, z0];
      const p1 = [ex + Math.cos(a1) * rOut, ey + Math.sin(a1) * rOut, z0];
      const p2 = [ex + Math.cos(a1) * rOut, ey + Math.sin(a1) * rOut, z1];
      const p3 = [ex + Math.cos(a0) * rOut, ey + Math.sin(a0) * rOut, z1];
      parts.silver.addFlatQuad(p0, p3, p2, p1);
      const q0 = [ex + Math.cos(a0) * rIn, ey + Math.sin(a0) * rIn, z1];
      const q1 = [ex + Math.cos(a1) * rIn, ey + Math.sin(a1) * rIn, z1];
      parts.silver.addFlatQuad(q0, q1, p2, p3);
      parts.undercarriage.addFlatQuad([ex, ey, z0 + 0.02], q1, q0, [ex, ey, z0 + 0.02]);
    }
  }
}

// ============================================================================
// 9. Undercarriage & 4 Closed Wheel-Well Liners
// ============================================================================
{
  const u = parts.undercarriage;
  u.addFlatQuad([-0.67, 0.210, -1.92], [0.67, 0.210, -1.92], [0.67, 0.210, 2.02], [-0.67, 0.210, 2.02]);
  const wellTrisR = [];
  for (const wz of [WHEEL_Z_R, WHEEL_Z_F]) {
    const SEGS = 36;
    const xIn = 0.62, xOut = 0.90;
    for (let i = 0; i < SEGS; i++) {
      const a0 = -0.62 + (i / SEGS) * (Math.PI + 1.24);
      const a1 = -0.62 + ((i + 1) / SEGS) * (Math.PI + 1.24);
      const z0 = wz + Math.cos(a0) * (ARCH_R + 0.004);
      const y0w = Math.max(0.180, WHEEL_Y + Math.sin(a0) * (ARCH_R + 0.004));
      const z1 = wz + Math.cos(a1) * (ARCH_R + 0.004);
      const y1w = Math.max(0.180, WHEEL_Y + Math.sin(a1) * (ARCH_R + 0.004));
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
// 10. 225/60R16 Authentic GZG50 26-Fin Turbine Alloy Wheels + Gold Phoenix Center Cap
// ============================================================================
{
  function addLatheX(part, cx, cy, cz, profile, segs = 36) {
    const tris = [];
    for (let k = 0; k < profile.length - 1; k++) {
      const [x0, r0] = profile[k];
      const [x1, r1] = profile[k + 1];
      const dx = x1 - x0, dr = r1 - r0;
      const len = Math.hypot(dx, dr) || 1;
      const nx = -dr / len, nr = dx / len;
      for (let i = 0; i < segs; i++) {
        const a0 = (i / segs) * Math.PI * 2;
        const a1 = ((i + 1) / segs) * Math.PI * 2;
        const c0 = Math.cos(a0), s0 = Math.sin(a0);
        const c1 = Math.cos(a1), s1 = Math.sin(a1);
        const v00 = [cx + x0, cy + s0 * r0, cz + c0 * r0, nx, s0 * nr, c0 * nr];
        const v10 = [cx + x1, cy + s0 * r1, cz + c0 * r1, nx, s0 * nr, c0 * nr];
        const v11 = [cx + x1, cy + s1 * r1, cz + c1 * r1, nx, s1 * nr, c1 * nr];
        const v01 = [cx + x0, cy + s1 * r0, cz + c1 * r0, nx, s1 * nr, c1 * nr];
        tris.push([v00, v10, v11], [v00, v11, v01]);
      }
    }
    addSymmetricTris(part, tris);
  }

  const xRimFace = WHEEL_X + 0.098;
  for (const wz of [WHEEL_Z_F, WHEEL_Z_R]) {
    addLatheX(parts.wheelTire, WHEEL_X, WHEEL_Y, wz, [
      [-0.112, 0.212],
      [-0.116, 0.308],
      [-0.092, TIRE_R],
      [0.092, TIRE_R],
      [0.116, 0.308],
      [0.112, 0.212],
    ]);
    addLatheX(parts.wheelRim, WHEEL_X, WHEEL_Y, wz, [
      [0.092, 0.212],
      [0.108, 0.214],
      [0.110, 0.198],
      [0.093, 0.188],
    ]);
    addLatheX(parts.trimBlack, WHEEL_X, WHEEL_Y, wz, [
      [0.093, 0.190],
      [0.092, 0.088],
    ], 32);
    addLatheX(parts.wheelRim, WHEEL_X, WHEEL_Y, wz, [
      [0.094, 0.092],
      [0.104, 0.084],
      [0.105, 0.052],
    ], 28);
    addLatheX(parts.trimBlack, xRimFace - 0.026, WHEEL_Y, wz, [
      [0.0, 0.200],
      [0.0, 0.001],
    ], 24);

    const finTris = [];
    const N_FINS = 26;
    for (let f = 0; f < N_FINS; f++) {
      const baseA = (f / N_FINS) * Math.PI * 2;
      const da = 0.044;
      const rIn = 0.088, rOut = 0.192;
      const xCr = WHEEL_X + 0.105, xEd = WHEEL_X + 0.094;
      const pInL = [xEd, WHEEL_Y + Math.sin(baseA - da) * rIn, wz + Math.cos(baseA - da) * rIn, 0.8, Math.sin(baseA - 1.2), Math.cos(baseA - 1.2)];
      const pInC = [xCr, WHEEL_Y + Math.sin(baseA) * rIn, wz + Math.cos(baseA) * rIn, 1, 0, 0];
      const pInR = [xEd, WHEEL_Y + Math.sin(baseA + da) * rIn, wz + Math.cos(baseA + da) * rIn, 0.8, Math.sin(baseA + 1.2), Math.cos(baseA + 1.2)];
      const pOutL = [xEd, WHEEL_Y + Math.sin(baseA - da * 0.78) * rOut, wz + Math.cos(baseA - da * 0.78) * rOut, 0.8, Math.sin(baseA - 1.2), Math.cos(baseA - 1.2)];
      const pOutC = [xCr, WHEEL_Y + Math.sin(baseA) * rOut, wz + Math.cos(baseA) * rOut, 1, 0, 0];
      const pOutR = [xEd, WHEEL_Y + Math.sin(baseA + da * 0.78) * rOut, wz + Math.cos(baseA + da * 0.78) * rOut, 0.8, Math.sin(baseA + 1.2), Math.cos(baseA + 1.2)];
      finTris.push(
        [pInL, pOutL, pOutC], [pInL, pOutC, pInC],
        [pInC, pOutC, pOutR], [pInC, pOutR, pInR],
      );
    }
    addSymmetricTris(parts.wheelRim, finTris);

    addLatheX(parts.silver, WHEEL_X, WHEEL_Y, wz, [
      [0.105, 0.054],
      [0.108, 0.046],
    ], 24);
    addLatheX(parts.trimBlack, WHEEL_X, WHEEL_Y, wz, [
      [0.108, 0.046],
      [0.109, 0.022],
    ], 24);
    addLatheX(parts.gold, WHEEL_X, WHEEL_Y, wz, [
      [0.109, 0.022],
      [0.111, 0.0005],
    ], 18);
  }
}

// ============================================================================
// 11. JDM Front & Rear Bumper-Mounted 3-Number License Plates
// ============================================================================
{
  function emitPlate(cx, cy, zBack, zFace, isRear) {
    const hw = 0.165, hh = 0.0825;
    const bw = 0.171, bh = 0.087;
    const xL = isRear ? cx + bw : cx - bw;
    const xR = isRear ? cx - bw : cx + bw;
    parts.plateBacking.addFlatQuad(
      [xL, cy - bh, zFace - (isRear ? -0.002 : 0.002)],
      [xR, cy - bh, zFace - (isRear ? -0.002 : 0.002)],
      [xR, cy + bh, zFace - (isRear ? -0.002 : 0.002)],
      [xL, cy + bh, zFace - (isRear ? -0.002 : 0.002)],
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
  emitPlate(0.0, 0.414, 2.610, 2.640, false);
  emitPlate(0.0, 0.426, -2.575, -2.596, true);
}

// ============================================================================
// 12. Write Multi-Material Clean GLB
// ============================================================================
const doc = new Document();
const buffer = doc.createBuffer();
const scene = doc.createScene('ToyotaCenturyGZG50CAD');

const matConfigs = {
  body:          { color: [0.05, 0.06, 0.08, 1], roughness: 0.16, metallic: 0.35 },
  lowerCladding: { color: [0.46, 0.48, 0.51, 1], roughness: 0.28, metallic: 0.58 },
  glass:         { color: [0.09, 0.12, 0.16, 0.52], roughness: 0.06, metallic: 0.10, alphaMode: 'BLEND' },
  trimBlack:     { color: [0.08, 0.09, 0.10, 1], roughness: 0.42, metallic: 0.06 },
  undercarriage: { color: [0.05, 0.05, 0.06, 1], roughness: 0.88, metallic: 0.00 },
  wheelTire:     { color: [0.10, 0.10, 0.11, 1], roughness: 0.86, metallic: 0.00 },
  wheelRim:      { color: [0.78, 0.80, 0.83, 1], roughness: 0.18, metallic: 0.86 },
  headlamp:      { color: [0.99, 0.97, 0.90, 1], roughness: 0.10, metallic: 0.15 },
  taillamp:      { color: [0.86, 0.06, 0.07, 1], roughness: 0.14, metallic: 0.12 },
  amber:         { color: [0.94, 0.52, 0.06, 1], roughness: 0.18, metallic: 0.10 },
  silver:        { color: [0.90, 0.92, 0.94, 1], roughness: 0.14, metallic: 0.90 },
  gold:          { color: [0.86, 0.68, 0.24, 1], roughness: 0.20, metallic: 0.88 },
  clearLens:     { color: [0.90, 0.95, 0.99, 0.15], roughness: 0.04, metallic: 0.05, alphaMode: 'BLEND' },
  plateBacking:  { color: [0.08, 0.09, 0.10, 1], roughness: 0.45, metallic: 0.08 },
  plateFace:     { color: [0.96, 0.96, 0.94, 1], roughness: 0.36, metallic: 0.10 },
};

let totalVerts = 0, totalTris = 0;
for (const [name, pm] of Object.entries(parts)) {
  if (pm.idx.length === 0) continue;
  const vCnt = pm.pos.length / 3;
  const tCnt = pm.idx.length / 3;
  totalVerts += vCnt;
  totalTris += tCnt;
  const cfg = matConfigs[name];
  const mat = doc.createMaterial(name)
    .setBaseColorFactor(cfg.color)
    .setRoughnessFactor(cfg.roughness)
    .setMetallicFactor(cfg.metallic);
  if (cfg.alphaMode) mat.setAlphaMode(cfg.alphaMode);

  const pAcc = doc.createAccessor(`${name}_pos`).setType('VEC3').setArray(new Float32Array(pm.pos)).setBuffer(buffer);
  const nAcc = doc.createAccessor(`${name}_norm`).setType('VEC3').setArray(new Float32Array(pm.norm)).setBuffer(buffer);
  const uvAcc = doc.createAccessor(`${name}_uv`).setType('VEC2').setArray(new Float32Array(pm.uv)).setBuffer(buffer);
  const iAcc = doc.createAccessor(`${name}_idx`).setType('SCALAR').setArray(vCnt > 65535 ? new Uint32Array(pm.idx) : new Uint16Array(pm.idx)).setBuffer(buffer);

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

const outGlb = path.join(REPO, 'model_viewer/assets/vehicles/toyota_century_clean.glb');
const glbBytes = await io.writeBinary(doc);
fs.writeFileSync(outGlb, glbBytes);
console.log(`Wrote ${outGlb}: ${(glbBytes.byteLength / 1024).toFixed(1)} KB (${totalVerts} verts, ${totalTris} tris)`);
