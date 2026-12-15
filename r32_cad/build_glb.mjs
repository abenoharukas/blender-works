import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import { fileURLToPath, pathToFileURL } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(__dirname, '..');
const require = createRequire(path.join(REPO, 'package.json'));

const { Document, NodeIO } = await import(pathToFileURL(require.resolve('@gltf-transform/core')).href);

// ============================================================================
// 1. Exact C^2 Smooth Analytic Signed Distance Field of Nissan Skyline GT-R (E-BNR32)
//    Authentic Factory Dimensions (1989-1994 BNR32, matched 1:1 to 4-view blueprint):
//      - Overall Length : 4,545 mm (z in [-2.2725, +2.2725])
//      - Overall Width  : 1,755 mm body excluding mirrors (halfW = 0.8775 m at box-flared fenders)
//      - Overall Height : 1,340 mm (roof peak y = 1.340 m)
//      - Wheelbase      : 2,615 mm (front axle +1.365 m, rear axle -1.250 m)
//      - Front/Rear Trk : 1,480 mm (WHEEL_X = +-0.740 m)
//      - Tires          : 225/50ZR16 (width 0.225 m, outer diameter 0.631 m, TIRE_R = 0.3155 m)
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

const WHEEL_Z_F = 1.365;
const WHEEL_Z_R = -1.250;
const TIRE_R = 0.3155;
const WHEEL_Y = TIRE_R;
const ARCH_R = 0.352;

function yBeltAt(z) {
  // C^2 smooth continuous BNR32 wedge beltline matched to real side profile:
  // Trunk deck ~0.908..0.896 -> clean door beltline (-0.020 m/m) through cowl (0.860 m)
  // -> sleek convex hood over front wheel arch (0.812 m) down to low nose (0.650 m)
  const zWedge = Math.max(z, -1.45);
  const wedgeLine = 0.860 - 0.020 * (zWedge - 0.94);
  const uNose = clamp((z - 0.82) / (2.21 - 0.82), 0, 1);
  const noseArc = 0.184 * Math.pow(uNose, 1.80);
  const trunkDrop = 0.012 * smoothstep(-1.45, -2.21, z);
  return wedgeLine - noseArc - trunkDrop;
}

function hullLowSDF(x, y, z) {
  const ax = Math.abs(x);

  // Rocker tuck, shoulder shelf, planform taper & signature BNR32 wide box-flared fenders (max halfW = 0.882 m)
  const rockerTuck = 0.034 * Math.pow(clamp((0.32 - y) / 0.17, 0, 1), 2);
  const shoulderTuck = 0.020 * Math.pow(clamp((y - 0.72) / 0.22, 0, 1), 2);
  const archVertF = smoothstep(0.18, 0.32, y) * smoothstep(0.82, 0.64, y);
  const archVertR = smoothstep(0.18, 0.33, y) * smoothstep(0.88, 0.70, y);
  const flareF = 0.050 * Math.exp(-Math.pow((z - WHEEL_Z_F) / 0.40, 2)) * archVertF;
  const flareR = 0.054 * Math.exp(-Math.pow((z - WHEEL_Z_R) / 0.44, 2)) * archVertR;

  const noseTaper = 0.044 * Math.pow(clamp((z - 1.58) / 0.69, 0, 1), 1.85);
  const tailTaper = 0.028 * Math.pow(clamp((-1.58 - z) / 0.69, 0, 1), 1.85);
  const wLow = 0.8335 - rockerTuck - shoulderTuck - noseTaper - tailTaper + flareF + flareR;

  // Front double-stepped GT-R shark nose (Side View blueprint):
  const frontMidRecess = 0.024 * smoothstep(0.45, 0.37, y) * smoothstep(0.18, 0.23, y);
  const frontLipTuck = 0.012 * smoothstep(0.22, 0.17, y);
  const frontHeadStep = 0.050 * smoothstep(0.518, 0.556, y) + 0.032 * smoothstep(0.556, 0.655, y);
  const zFrontLow = 2.2725
    - 0.050 * Math.pow(ax / 0.82, 2)
    - frontMidRecess
    - frontLipTuck
    - frontHeadStep;

  // Rear 3-box profile (Side View blueprint):
  const rearValanceTuck = 0.056 * Math.pow(clamp((0.46 - y) / 0.21, 0, 1), 1.65);
  const rearTailPanelStep = 0.058 * smoothstep(0.642, 0.686, y) + 0.016 * smoothstep(0.686, 0.895, y);
  const zRearLow = -2.2725
    + 0.042 * Math.pow(ax / 0.84, 2)
    + rearValanceTuck
    + rearTailPanelStep;

  const hoodCrown = 0.011 * Math.exp(-Math.pow(ax / 0.34, 2)) * smoothstep(0.86, 1.22, z) * smoothstep(2.20, 1.72, z);
  const yTopLow = yBeltAt(z) + hoodCrown - 0.014 * Math.pow(ax / 0.82, 2.2);

  const rPlanLow = z >= 0 ? 0.145 : 0.118;
  const qxLow = ax - (wLow - rPlanLow);
  const qzLow = Math.max(z - (zFrontLow - rPlanLow), (zRearLow + rPlanLow) - z);
  const dPlanLow = Math.hypot(Math.max(qxLow, 0), Math.max(qzLow, 0)) + Math.min(Math.max(qxLow, qzLow), 0) - rPlanLow;

  const rTopLow = 0.030 - 0.012 * smoothstep(1.40, 2.05, z);
  const dyTopLow = y - (yTopLow - rTopLow);
  const dpTopLow = dPlanLow + rTopLow;
  let dLow = Math.hypot(Math.max(dpTopLow, 0), Math.max(dyTopLow, 0)) + Math.min(Math.max(dpTopLow, dyTopLow), 0) - rTopLow;

  // Underbody floor profile:
  const frontLipDip = -0.014 * smoothstep(1.58, 1.92, z);
  const rearValanceRise = 0.098 * smoothstep(-1.54, -2.18, z);
  const rearCornerTireClear = 0.024 * smoothstep(0.56, 0.78, ax) * smoothstep(-2.02, -2.22, z);
  const yFloor = 0.164 + frontLipDip + rearValanceRise + rearCornerTireClear;
  dLow = smaxC2(dLow, yFloor - y, 0.026);

  return dLow;
}

function hullUpSDF(x, y, z) {
  const ax = Math.abs(x);
  // Upper 2-Door Coupe Greenhouse — flush at beltline with doors (zero step ledge!), smooth coupe tumblehome to roof
  const tUp = clamp((y - 0.880) / 0.460, 0, 1);
  const wUp = 0.818
    - 0.158 * Math.pow(tUp, 1.06)
    - (0.005 + 0.012 * tUp) * Math.pow(clamp((z - 0.35) / 0.72, 0, 1), 2)
    - (0.006 + 0.014 * tUp) * Math.pow(clamp((-0.75 - z) / 0.95, 0, 1), 2);

  const zWindshield = 0.955 - (y - 0.875) * 1.50 - 0.098 * Math.pow(ax / 0.76, 2);
  const zRearGlass = -1.585 + (y - 0.945) * 2.05 + 0.082 * Math.pow(ax / 0.74, 2);

  const rPlanUp = 0.058;
  const qxUp = ax - (wUp - rPlanUp);
  const qzUp = Math.max(z - (zWindshield - rPlanUp), (zRearGlass + rPlanUp) - z);
  const dPlanUp = Math.hypot(Math.max(qxUp, 0), Math.max(qzUp, 0)) + Math.min(Math.max(qxUp, qzUp), 0) - rPlanUp;

  const yRoof = 1.340
    - 0.040 * Math.pow(ax / 0.66, 2)
    - 0.014 * Math.pow(clamp((-0.78 - z) / 0.42, 0, 1), 2)
    - 0.015 * Math.pow(clamp((z - 0.28) / 0.42, 0, 1), 2);

  const rRoof = 0.032;
  const dyRoof = y - (yRoof - rRoof);
  const dpRoof = dPlanUp + rRoof;
  let dUp = Math.hypot(Math.max(dpRoof, 0), Math.max(dyRoof, 0)) + Math.min(Math.max(dpRoof, dyRoof), 0) - rRoof;
  dUp = smaxC2(dUp, 0.80 - y, 0.034);

  return dUp;
}


function hullSDF(x, y, z) {
  return Math.min(hullLowSDF(x, y, z), hullUpSDF(x, y, z));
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
  let lo = isFront ? 1.80 : -2.32;
  let hi = isFront ? 2.32 : -1.80;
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
// 2. Exact Smooth 2D/3D Opening Contour SDFs (Negative = Inside Cutout/Opening)
// ============================================================================
function phiWheelArch(x, y, z) {
  if (Math.abs(x) < 0.56) return 1.0;
  const dF = Math.hypot(z - WHEEL_Z_F, y - WHEEL_Y) - ARCH_R;
  const dR = Math.hypot(z - WHEEL_Z_R, y - WHEEL_Y) - ARCH_R;
  return Math.min(dF, dR);
}

function phiBottomUndertrayOpening(x, y, z) {
  if (y > 0.200 || z < -1.65 || z > 1.75) return 1.0;
  return sdRoundRect2(x, z, 0, 0.05, 0.62, 1.68, 0.10);
}

function phiWindshield(x, y, z) {
  if (z < 0.18 || z > 1.08 || y < 0.85 || y > 1.32) return 1.0;
  const tY = clamp((y - 0.888) / (1.278 - 0.888), 0, 1);
  const halfW = 0.740 - 0.136 * tY;
  const arch = 0.012 * (1 - Math.pow(clamp(Math.abs(x) / 0.72, 0, 1), 2));
  return sdRoundRect2(x, y - arch, 0, 1.083, halfW, 0.195, 0.024);
}

function phiRearWindow(x, y, z) {
  if (z > -0.72 || z < -1.72 || y < 0.89 || y > 1.32) return 1.0;
  const tY = clamp((y - 0.938) / (1.278 - 0.938), 0, 1);
  const halfW = 0.702 - 0.124 * tY;
  const arch = 0.010 * (1 - Math.pow(clamp(Math.abs(x) / 0.68, 0, 1), 2));
  return sdRoundRect2(x, y - arch, 0, 1.108, halfW, 0.170, 0.024);
}

function phiSideWindows(x, y, z) {
  if (Math.abs(x) < 0.42 || y < 0.88 || y > 1.29 || z > 0.88 || z < -1.08) return 1.0;
  const tY = clamp((y - 0.904) / (1.266 - 0.904), 0, 1);
  // Front edge parallel to sleek 55 deg A-pillar; rear edge compact above front half of rear wheel arch -> bold sweeping C-pillar!
  const zFront = 0.795 - tY * 0.515;
  const zRear = -0.990 + tY * 0.420;
  const yBot = 0.904 + 0.024 * smoothstep(0.55, -0.98, z);
  const yTop = 1.266
    - 0.010 * Math.pow(clamp((z - 0.18) / 0.45, 0, 1), 2)
    - 0.012 * Math.pow(clamp((-0.45 - z) / 0.42, 0, 1), 2);
  return sdRoundRect2(
    z, y,
    (zRear + zFront) * 0.5, (yBot + yTop) * 0.5,
    Math.max(0.05, (zFront - zRear) * 0.5), Math.max(0.05, (yTop - yBot) * 0.5),
    0.016,
  );
}

function phiSideWindowPanes(x, y, z) {
  const outer = phiSideWindows(x, y, z) + 0.014;
  const tY = clamp((y - 0.904) / (1.266 - 0.904), 0, 1);
  // Authentic BNR32 blacked-out B-pillar leans FORWARD as it rises (~64 mm base tapering to ~46 mm top)
  const zBPillar = -0.345 + tY * 0.105;
  const halfB = 0.032 - tY * 0.009;
  const dB = halfB - Math.abs(z - zBPillar);
  return smaxC2(outer, dB, 0.005);
}

// A. Sleek Trapezoidal Main Headlamp Pocket (x = 0.336..0.676, y = 0.548..0.644 -> 96 mm tall)
function phiHeadlampMain(x, y, z) {
  if (z < 2.02 || y < 0.52 || y > 0.68) return 1.0;
  const ax = Math.abs(x);
  const xIn = 0.336 + 0.30 * clamp(y - 0.548, 0, 0.11);
  const xOut = 0.676;
  const yBot = 0.548;
  const yTop = 0.638 + 0.008 * clamp((ax - 0.34) / 0.34, 0, 1);
  const r = 0.009;
  const qh = Math.max(xIn - ax + r, ax - xOut + r);
  const qv = Math.max(yBot - y + r, y - yTop + r);
  return Math.hypot(Math.max(qh, 0), Math.max(qv, 0)) + Math.min(Math.max(qh, qv), 0) - r;
}

// B. Authentic Compact BNR32 Wraparound Corner Lamp (clean sleek wedge ending at z = 2.015 on fender, matching real side view!)
function cornerLampYTopAtZ(z) {
  const s = clamp((2.14 - z) / (2.14 - 2.015), 0, 1);
  return 0.568 + 0.066 * Math.pow(Math.max(0, 1 - s * s), 0.72);
}

function phiCornerLamp(x, y, z) {
  const ax = Math.abs(x);
  if (z < 1.96 || ax < 0.65 || y < 0.52 || y > 0.67) return 1.0;
  const yBot = 0.548;
  const yTop = cornerLampYTopAtZ(z);
  const r = 0.008;
  const qInner = 0.684 - ax;
  const qRear = 2.015 - z;
  const qh = Math.max(qInner + r, qRear + r);
  const qv = Math.max(yBot - y + r, y - yTop + r);
  return Math.hypot(Math.max(qh, 0), Math.max(qv, 0)) + Math.min(Math.max(qh, qv), 0) - r;
}

// C. Crisp 2-Slat R32 Center Grille (y = 0.572..0.638)
function phiFrontGrille(x, y, z) {
  if (z < 2.05 || y < 0.54 || y > 0.67) return 1.0;
  const ax = Math.abs(x);
  const xMax = 0.314 + 0.30 * clamp(y - 0.548, 0, 0.11);
  const yBot = 0.572;
  const yTop = 0.638;
  const r = 0.008;
  const qh = ax - (xMax - r);
  const qv = Math.max(yBot - y + r, y - yTop + r);
  return Math.hypot(Math.max(qh, 0), Math.max(qv, 0)) + Math.min(Math.max(qh, qv), 0) - r;
}

// C2. Signature BNR32 N1 Bumper Upper Intercooler Slots (flanking center above intercooler mouth)
function phiN1BumperSlots(x, y, z) {
  if (z < 2.08 || y < 0.43 || y > 0.50) return 1.0;
  return sdRoundRect2(Math.abs(x), y, 0.235, 0.462, 0.095, 0.014, 0.005);
}

// D. Front Bumper Center Intercooler Opening + Twin-Slot Outer Ducts + Chin Lip Cooling Slots
function phiIntercoolerOpening(x, y, z) {
  if (z < 2.06 || y < 0.20 || y > 0.44) return 1.0;
  return sdRoundRect2(x, y, 0, 0.318, 0.348, 0.084, 0.018);
}

function phiSideBumperDucts(x, y, z) {
  if (z < 2.02 || y < 0.24 || y > 0.39) return 1.0;
  const ax = Math.abs(x);
  const taper = 0.018 * clamp((0.36 - y) / 0.09, 0, 1);
  return sdRoundRect2(ax, y, 0.574 - taper * 0.5, 0.316, 0.102 - taper * 0.5, 0.046, 0.014);
}

function phiChinLipDuctInner(x, y, z) {
  if (z < 2.02 || y < 0.155 || y > 0.208) return 1.0;
  return sdRoundRect2(Math.abs(x), y, 0.480, 0.181, 0.042, 0.012, 0.005);
}

function phiChinLipDuctOuter(x, y, z) {
  if (z < 2.02 || y < 0.155 || y > 0.208) return 1.0;
  return sdRoundRect2(Math.abs(x), y, 0.584, 0.181, 0.042, 0.012, 0.005);
}

// E. Four Bold Individual Circular Taillight Pockets in the Body-Colored Tail Panel (matched 1:1 to Rear View blueprint!)
const TAIL_OUTER_X = 0.646;
const TAIL_INNER_X = 0.468;
const TAIL_Y = 0.785;
const TAIL_OUTER_R = 0.072;
const TAIL_INNER_R = 0.062;

function phiRearTaillampCircles(x, y, z) {
  if (z > -2.06 || y < 0.68 || y > 0.89) return 1.0;
  const ax = Math.abs(x);
  const dOut = Math.hypot(ax - TAIL_OUTER_X, y - TAIL_Y) - TAIL_OUTER_R;
  const dIn = Math.hypot(ax - TAIL_INNER_X, y - TAIL_Y) - TAIL_INNER_R;
  return Math.min(dOut, dIn);
}

// F. Rear Bumper Center License-Plate & Reverse-Lamp Alcove
function phiRearPlateAlcove(x, y, z) {
  if (z > -2.10 || y < 0.40 || y > 0.60) return 1.0;
  return sdRoundRect2(x, y, 0, 0.498, 0.286, 0.068, 0.018);
}

// ============================================================================
// 3. Half-Integer Symmetric Dual Surface Nets + Tangential Relaxation + Clipper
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

const seedLowRight = extractSDFMesh(hullLowSDF, projectToLow, 0.02, 47, 65, 234, 0.1, -2.34);
const seedUpRight = extractSDFMesh(hullUpSDF, projectToUp, 0.02, 47, 32, 234, 0.76, -2.34);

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

// ----------------------------------------------------------------------------
// Precision Parametric Hull-Conformal Contour Tracer & Moulded Lamp Builder
// Replaces jagged clipped-grid seams with uniform 72-segment CAD rubber bezels,
// watertight inner lamp tubs, and smooth structured-grid outer clear lenses.
// ----------------------------------------------------------------------------
function traceHullContour(phiFn, seedCx, seedCy, seedCz, N = 72, { rMax = 0.65, resampleArc = true } = {}) {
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
  wOut = 0.0036,
  wIn = 0.0034,
  crestH = 0.0015,
  lensDepth = 0.0012,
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
// 5. Clip Exact Openings from Outer Body Shell & Assemble All Material Parts
// ============================================================================
const parts = {
  body: new PartMesh('body'),
  glass: new PartMesh('glass'),
  trimBlack: new PartMesh('trimBlack'),
  undercarriage: new PartMesh('undercarriage'),
  wheelTire: new PartMesh('wheelTire'),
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


function emitPanelGapSeal() {
  // Clean parametric uniform-winding hood cowl seam (|x| <= 0.695) & trunk leading seam (|x| <= 0.725)
  // Solved directly along hullUpSDF = 0 on the lower deck so there are ZERO flipped tris or jagged shards!
  function solveDeckSeamZ(x, isFront) {
    let lo = isFront ? 0.7 : -1.85;
    let hi = isFront ? 1.15 : -1.4;
    const yRef = isFront ? 0.88 : 0.92;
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
    const yRef = isFront ? 0.88 : 0.92;
    const dir = isFront ? 1 : -1;
    const ptsA = [], ptsB = [];
    for (let i = 0; i <= N; i++) {
      const x = (i / N) * xMax;
      const z0 = solveDeckSeamZ(x, isFront);
      const p0 = projectToLow(x, yRef, z0 + dir * 0.002, lift, 6);
      const p1 = projectToLow(x, yRef, z0 + dir * (0.002 + wSeam), lift, 6);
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

  emitCleanDeckLine(0.695, true);
  emitCleanDeckLine(0.725, false);
}

const lowSep = clipTriList(seedLowRight, hullUpSDF, 0, projectToLow);
const upSep = clipTriList(seedUpRight, hullLowSDF, 0, projectToUp);
emitPanelGapSeal();

let lowBodyTris = lowSep.outside;
lowBodyTris = clipTriList(lowBodyTris, phiBottomUndertrayOpening, 0, projectToLow).outside;
const archClip = clipTriList(lowBodyTris, phiWheelArch, 0, projectToLow);
lowBodyTris = archClip.outside;

let upBodyTris = upSep.outside;
const wsOuterClip = clipTriList(upBodyTris, phiWindshield, 0, projectToUp);
upBodyTris = wsOuterClip.outside;
const wsGlassClip = clipTriList(wsOuterClip.inside, (x, y, z) => phiWindshield(x, y, z) + 0.018, 0, projectToUp);

const rwOuterClip = clipTriList(upBodyTris, phiRearWindow, 0, projectToUp);
upBodyTris = rwOuterClip.outside;
const rwGlassClip = clipTriList(rwOuterClip.inside, (x, y, z) => phiRearWindow(x, y, z) + 0.018, 0, projectToUp);

const swOuterClip = clipTriList(upBodyTris, phiSideWindows, 0, projectToUp);
upBodyTris = swOuterClip.outside;
const swGlassClip = clipTriList(swOuterClip.inside, phiSideWindowPanes, 0, projectToUp);

// Clip all lamp, grille, duct & plate openings 1.2..1.5 mm inside phi=0 so moulded CAD bezels overlap 100% of the body cut!
lowBodyTris = clipTriList(lowBodyTris, (x, y, z) => phiHeadlampMain(x, y, z) + 0.0012, 0, projectToLow).outside;
lowBodyTris = clipTriList(lowBodyTris, (x, y, z) => phiCornerLamp(x, y, z) + 0.0012, 0, projectToLow).outside;
lowBodyTris = clipTriList(lowBodyTris, (x, y, z) => phiFrontGrille(x, y, z) + 0.0012, 0, projectToLow).outside;
lowBodyTris = clipTriList(lowBodyTris, (x, y, z) => phiN1BumperSlots(x, y, z) + 0.0010, 0, projectToLow).outside;
lowBodyTris = clipTriList(lowBodyTris, (x, y, z) => phiIntercoolerOpening(x, y, z) + 0.0012, 0, projectToLow).outside;
lowBodyTris = clipTriList(lowBodyTris, (x, y, z) => phiSideBumperDucts(x, y, z) + 0.0012, 0, projectToLow).outside;
lowBodyTris = clipTriList(lowBodyTris, (x, y, z) => phiChinLipDuctInner(x, y, z) + 0.0010, 0, projectToLow).outside;
lowBodyTris = clipTriList(lowBodyTris, (x, y, z) => phiChinLipDuctOuter(x, y, z) + 0.0010, 0, projectToLow).outside;
lowBodyTris = clipTriList(lowBodyTris, (x, y, z) => phiRearTaillampCircles(x, y, z) + 0.0015, 0, projectToLow).outside;
lowBodyTris = clipTriList(lowBodyTris, (x, y, z) => phiRearPlateAlcove(x, y, z) + 0.0012, 0, projectToLow).outside;

const bodyTris = [...lowBodyTris, ...upBodyTris];
addSymmetricTris(parts.body, bodyTris);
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

addSymmetricTris(parts.trimBlack, insetTris(wsGlassClip.outside, 0.0016));
addSymmetricTris(parts.trimBlack, flipTrisInward(insetTris(wsGlassClip.outside, 0.018)));
addSymmetricTris(parts.glass, insetTris(wsGlassClip.inside, 0.0042));

addSymmetricTris(parts.trimBlack, insetTris(rwGlassClip.outside, 0.0016));
addSymmetricTris(parts.trimBlack, flipTrisInward(insetTris(rwGlassClip.outside, 0.018)));
addSymmetricTris(parts.glass, insetTris(rwGlassClip.inside, 0.0042));

addSymmetricTris(parts.trimBlack, insetTris(swGlassClip.outside, 0.0024));
addSymmetricTris(parts.trimBlack, flipTrisInward(insetTris(swGlassClip.outside, 0.018)));
addSymmetricTris(parts.glass, insetTris(swGlassClip.inside, 0.0042));

// Solid 16 mm double-walled 3D interior headliner & inner A/B/C-pillar structural trim
{
  const upperCabinBodyTris = bodyTris.filter(
    ([a, b, c]) => a[1] > 0.895 && b[1] > 0.895 && c[1] > 0.895 && a[2] < 1.06 && a[2] > -1.72,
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

// Precision 72-segment moulded bezels, deep watertight tubs & structured clear lenses
const r32HeadMainContour = traceHullContour(phiHeadlampMain, 0.512, 0.596, 2.22, 72, { rMax: 0.36 });
emitMouldedBezelAndLens(r32HeadMainContour, {
  bezelPart: parts.trimBlack,
  tubPart: parts.trimBlack,
  lensPart: parts.clearLens,
  symmetric: true,
  wOut: 0.0044,
  wIn: 0.0032,
  crestH: 0.0015,
  lensDepth: 0.0012,
  tubDepth: 0.038,
  tubShrink: 0.003,
  withBackplate: true,
  lensRings: 4,
});

const r32CornerLampContour = traceHullContour(phiCornerLamp, 0.772, 0.590, 2.10, 72, { rMax: 0.36 });
emitMouldedBezelAndLens(r32CornerLampContour, {
  bezelPart: parts.trimBlack,
  tubPart: parts.silver,
  lensPart: parts.clearLens,
  symmetric: true,
  wOut: 0.0044,
  wIn: 0.0030,
  crestH: 0.0015,
  lensDepth: 0.0011,
  tubDepth: 0.022,
  tubShrink: 0.002,
  withBackplate: true,
  lensRings: 4,
});

const r32GrilleContour = traceHullContour(phiFrontGrille, 0.0, 0.605, 2.23, 72, { rMax: 0.45 });
emitMouldedBezelAndLens(r32GrilleContour, {
  bezelPart: parts.trimBlack,
  tubPart: parts.trimBlack,
  lensPart: null,
  symmetric: false,
  wOut: 0.0032,
  wIn: 0.0028,
  crestH: 0.0013,
  tubDepth: 0.028,
  tubShrink: 0.002,
  withBackplate: true,
});

const r32N1SlotContour = traceHullContour(phiN1BumperSlots, 0.235, 0.462, 2.26, 48, { rMax: 0.22 });
emitMouldedBezelAndLens(r32N1SlotContour, {
  bezelPart: parts.trimBlack,
  tubPart: parts.trimBlack,
  lensPart: null,
  symmetric: true,
  wOut: 0.0028,
  wIn: 0.0024,
  crestH: 0.0011,
  tubDepth: 0.022,
  tubShrink: 0.0015,
  withBackplate: true,
});

const r32IcContour = traceHullContour(phiIntercoolerOpening, 0.0, 0.318, 2.26, 80, { rMax: 0.48 });
emitMouldedBezelAndLens(r32IcContour, {
  bezelPart: parts.trimBlack,
  tubPart: parts.trimBlack,
  lensPart: null,
  symmetric: false,
  wOut: 0.0034,
  wIn: 0.0032,
  crestH: 0.0014,
  tubDepth: 0.036,
  tubShrink: 0.002,
  withBackplate: true,
});

const r32SideDuctContour = traceHullContour(phiSideBumperDucts, 0.570, 0.316, 2.25, 64, { rMax: 0.25 });
emitMouldedBezelAndLens(r32SideDuctContour, {
  bezelPart: parts.trimBlack,
  tubPart: parts.trimBlack,
  lensPart: null,
  symmetric: true,
  wOut: 0.0032,
  wIn: 0.0028,
  crestH: 0.0013,
  tubDepth: 0.028,
  tubShrink: 0.002,
  withBackplate: true,
});

for (const [fn, cx] of [[phiChinLipDuctInner, 0.480], [phiChinLipDuctOuter, 0.584]]) {
  const cContour = traceHullContour(fn, cx, 0.181, 2.25, 44, { rMax: 0.14 });
  emitMouldedBezelAndLens(cContour, {
    bezelPart: parts.trimBlack,
    tubPart: parts.trimBlack,
    lensPart: null,
    symmetric: true,
    wOut: 0.0025,
    wIn: 0.0022,
    crestH: 0.0010,
    tubDepth: 0.018,
    tubShrink: 0.001,
    withBackplate: true,
  });
}

const r32RearPlateContour = traceHullContour(phiRearPlateAlcove, 0.0, 0.498, -2.27, 72, { rMax: 0.42 });
emitMouldedBezelAndLens(r32RearPlateContour, {
  bezelPart: parts.body,
  tubPart: parts.body,
  lensPart: null,
  symmetric: false,
  wOut: 0.0036,
  wIn: 0.0034,
  crestH: 0.0010,
  tubDepth: 0.036,
  tubShrink: 0.002,
  withBackplate: true,
});

// ============================================================================
// 6. Dark RHD 2+2 Coupe Sports Interior (High-Back Monoform GT-R Bucket Seats!)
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

  cab.addFlatQuad([-0.68, 0.42, -1.52], [0.68, 0.42, -1.52], [0.68, 0.42, 0.94], [-0.68, 0.42, 0.94]);
  cab.addFlatQuad([-0.55, 1.26, 0.30], [0.55, 1.26, 0.30], [0.55, 1.26, -0.82], [-0.55, 1.26, -0.82]);

  addBox(cab, 0, 0.75, 0.68, 0.66, 0.10, 0.24);
  addBox(cab, -0.34, 0.87, 0.58, 0.16, 0.052, 0.09);
  addBox(cab, 0, 0.54, -0.04, 0.12, 0.12, 0.68);
  addBox(cab, 0, 1.21, 0.34, 0.085, 0.024, 0.022);

  const swx = -0.34, swy = 0.82, swz = 0.36;
  const SW_SEGS = 18;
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

  for (const sx of [-0.33, 0.33]) {
    addBox(cab, sx, 0.53, -0.02, 0.21, 0.08, 0.24);
    addBox(cab, sx, 0.74, -0.20, 0.21, 0.18, 0.065);
    addBox(cab, sx, 0.94, -0.22, 0.14, 0.08, 0.055);
    addBox(cab, sx, 1.05, -0.23, 0.095, 0.06, 0.048);
    addBox(cab, sx, 0.72, -0.90, 0.21, 0.17, 0.08);
  }

  for (const s of [-1, 1]) {
    addBox(cab, s * 0.64, 0.65, -0.22, 0.04, 0.26, 1.02);
    addBox(cab, s * 0.35, 0.95, -1.24, 0.11, 0.025, 0.075);
  }
  addBox(cab, 0, 0.89, -1.28, 0.60, 0.10, 0.18);
}

// ============================================================================
// 7. Ultra-Clean Realistic BNR32 Multi-Depth Lamp Assemblies:
//    - 7A: Twin True-Round Headlamp Optics (Parabolic High-Beam + Die-Cast Low-Beam Projector)
//    - 7B: Smooth Parametric Two-Chamber Corner Lamp (Inner White Clearance + Outer Amber Fresnel)
//    - 7C: 4 Moulded Circular Rubber-Bezel "Afterburner" Ruby Taillights + Domed Clear Lenses
//    - 7D: Moulded 3D Rectangular White Reverse Lamps Flanking Rear License Plate
// ============================================================================
{
  const frontLensZAt = (x) => solveHullZ(x, 0.575, true);
  const fOpticPt = (x, y, depth, nx = 0, ny = 0, nz = 1) => [x, y, frontLensZAt(x) - depth, nx, ny, nz];

  // 7A. Twin True-Circular R32 Headlamp Optics (clean 3.5 mm clearance inside moulded housing!)
  const H_SEGS = 44;
  {
    // Inner High-Beam Multi-Facet Parabolic Reflector Bowl + Central Chrome Bulb Cap (cx = 0.446, cy = 0.595)
    const cx = 0.446, cy = 0.595;
    const rRim = 0.0332, rDish = 0.0295, rBright = 0.0215, rCap = 0.0062;
    const bowlTris = [], glowTris = [], capTris = [];
    const capApex = fOpticPt(cx, cy, 0.0155, 0, 0, 1);
    for (let i = 0; i < H_SEGS; i++) {
      const a0 = (i / H_SEGS) * Math.PI * 2;
      const a1 = ((i + 1) / H_SEGS) * Math.PI * 2;
      const c0 = Math.cos(a0), s0 = Math.sin(a0);
      const c1 = Math.cos(a1), s1 = Math.sin(a1);

      const pRim0 = fOpticPt(cx + c0 * rRim, cy + s0 * rRim, 0.0110, c0 * 0.15, s0 * 0.15, 0.98);
      const pRim1 = fOpticPt(cx + c1 * rRim, cy + s1 * rRim, 0.0110, c1 * 0.15, s1 * 0.15, 0.98);
      const pDish0 = fOpticPt(cx + c0 * rDish, cy + s0 * rDish, 0.0142, -c0 * 0.34, -s0 * 0.34, 0.94);
      const pDish1 = fOpticPt(cx + c1 * rDish, cy + s1 * rDish, 0.0142, -c1 * 0.34, -s1 * 0.34, 0.94);
      const pBr0 = fOpticPt(cx + c0 * rBright, cy + s0 * rBright, 0.0195, -c0 * 0.22, -s0 * 0.22, 0.97);
      const pBr1 = fOpticPt(cx + c1 * rBright, cy + s1 * rBright, 0.0195, -c1 * 0.22, -s1 * 0.22, 0.97);
      const pIn0 = fOpticPt(cx + c0 * rCap, cy + s0 * rCap, 0.0230, -c0 * 0.10, -s0 * 0.10, 0.99);
      const pIn1 = fOpticPt(cx + c1 * rCap, cy + s1 * rCap, 0.0230, -c1 * 0.10, -s1 * 0.10, 0.99);

      bowlTris.push(
        [pDish0, pRim0, pRim1], [pDish0, pRim1, pDish1],
        [pBr0, pDish0, pDish1], [pBr0, pDish1, pBr1],
      );
      glowTris.push(
        [pIn0, pBr0, pBr1], [pIn0, pBr1, pIn1],
      );

      const m0 = fOpticPt(cx + c0 * rCap, cy + s0 * rCap, 0.0175, c0 * 0.28, s0 * 0.28, 0.96);
      const m1 = fOpticPt(cx + c1 * rCap, cy + s1 * rCap, 0.0175, c1 * 0.28, s1 * 0.28, 0.96);
      capTris.push([capApex, m0, m1]);
    }
    addSymmetricTris(parts.silver, bowlTris);
    addSymmetricTris(parts.headlamp, glowTris);
    addSymmetricTris(parts.silver, capTris);
  }

  {
    // Outer Low-Beam Ellipsoid Projector Shroud + Dark Cutoff Collar + Convex Glass Condenser Dome (cx = 0.562, cy = 0.597)
    const cx = 0.562, cy = 0.597;
    const rShroudBack = 0.0345, rShroudFront = 0.0315, rCutoff = 0.0270, rLens = 0.0242;
    const shroudTris = [], cutoffTris = [], lensTris = [];
    const lCenter = fOpticPt(cx, cy, 0.0095, 0, 0, 1);
    for (let i = 0; i < H_SEGS; i++) {
      const a0 = (i / H_SEGS) * Math.PI * 2;
      const a1 = ((i + 1) / H_SEGS) * Math.PI * 2;
      const c0 = Math.cos(a0), s0 = Math.sin(a0);
      const c1 = Math.cos(a1), s1 = Math.sin(a1);

      const bBack0 = fOpticPt(cx + c0 * rShroudBack, cy + s0 * rShroudBack, 0.031, c0 * 0.85, s0 * 0.85, 0.52);
      const bBack1 = fOpticPt(cx + c1 * rShroudBack, cy + s1 * rShroudBack, 0.031, c1 * 0.85, s1 * 0.85, 0.52);
      const bFront0 = fOpticPt(cx + c0 * rShroudFront, cy + s0 * rShroudFront, 0.0110, c0 * 0.25, s0 * 0.25, 0.96);
      const bFront1 = fOpticPt(cx + c1 * rShroudFront, cy + s1 * rShroudFront, 0.0110, c1 * 0.25, s1 * 0.25, 0.96);
      const cOut0 = fOpticPt(cx + c0 * rCutoff, cy + s0 * rCutoff, 0.0135, -c0 * 0.25, -s0 * 0.25, 0.96);
      const cOut1 = fOpticPt(cx + c1 * rCutoff, cy + s1 * rCutoff, 0.0135, -c1 * 0.25, -s1 * 0.25, 0.96);
      shroudTris.push(
        [bFront0, bBack0, bBack1], [bFront0, bBack1, bFront1],
        [cOut0, bFront0, bFront1], [cOut0, bFront1, cOut1],
      );

      const lRim0 = fOpticPt(cx + c0 * rLens, cy + s0 * rLens, 0.0155, 0, 0, 1);
      const lRim1 = fOpticPt(cx + c1 * rLens, cy + s1 * rLens, 0.0155, 0, 0, 1);
      cutoffTris.push([lRim0, cOut0, cOut1], [lRim0, cOut1, lRim1]);

      const lMid0 = fOpticPt(cx + c0 * (rLens * 0.55), cy + s0 * (rLens * 0.55), 0.0112, c0 * 0.24, s0 * 0.24, 0.96);
      const lMid1 = fOpticPt(cx + c1 * (rLens * 0.55), cy + s1 * (rLens * 0.55), 0.0112, c1 * 0.24, s1 * 0.24, 0.96);
      lensTris.push([lCenter, lMid0, lMid1], [lMid0, lRim0, lRim1], [lMid0, lRim1, lMid1]);
    }
    addSymmetricTris(parts.silver, shroudTris);
    addSymmetricTris(parts.trimBlack, cutoffTris);
    addSymmetricTris(parts.headlamp, lensTris);
  }

  // 7B. Authentic Two-Chamber BNR32 Wraparound Corner Lamp Internals (100% Parametric, ZERO Sawtooth Clipping!):
  //     - Inner Front Clearance / Position Chamber (x = 0.688..0.728): warm-white bulb reflector
  //     - Crisp Vertical Divider Rib at x = 0.731
  //     - Smooth Parametric Wraparound Amber Turn-Signal Reflector + Fresnel Flutes (x = 0.734 -> fender z = 1.854)
  {
    // Inner white position lamp cushion (x = 0.691..0.727, y = 0.562..0.631)
    const posTris = [];
    const NX_P = 4, NY_P = 4;
    for (let ix = 0; ix < NX_P; ix++) {
      const x0 = 0.691 + (ix / NX_P) * (0.727 - 0.691);
      const x1 = 0.691 + ((ix + 1) / NX_P) * (0.727 - 0.691);
      for (let iy = 0; iy < NY_P; iy++) {
        const y0 = 0.562 + (iy / NY_P) * (0.631 - 0.562);
        const y1 = 0.562 + ((iy + 1) / NY_P) * (0.631 - 0.562);
        const dOf = (x, y) => {
          const ux = (x - 0.709) / 0.018, uy = (y - 0.5965) / 0.0345;
          return -0.011 + 0.0035 * Math.max(0, 1 - 0.5 * (ux * ux + uy * uy));
        };
        const a = projectToHull(x0, y0, 2.20, dOf(x0, y0), 5);
        const b = projectToHull(x1, y0, 2.20, dOf(x1, y0), 5);
        const c = projectToHull(x1, y1, 2.20, dOf(x1, y1), 5);
        const d = projectToHull(x0, y1, 2.20, dOf(x0, y1), 5);
        posTris.push([a, b, c], [a, c, d]);
      }
    }
    addSymmetricTris(parts.headlamp, posTris);

    // Crisp vertical chamber divider rib at x = 0.7305
    const divTris = [];
    for (let iy = 0; iy < 5; iy++) {
      const y0 = 0.559 + (iy / 5) * (0.634 - 0.559);
      const y1 = 0.559 + ((iy + 1) / 5) * (0.634 - 0.559);
      const a = projectToHull(0.7290, y0, 2.20, -0.0045, 5);
      const b = projectToHull(0.7325, y0, 2.20, -0.0045, 5);
      const c = projectToHull(0.7325, y1, 2.20, -0.0045, 5);
      const d = projectToHull(0.7290, y1, 2.20, -0.0045, 5);
      divTris.push([a, b, c], [a, c, d]);
    }
    addSymmetricTris(parts.trimBlack, divTris);

    // Exact fixed-(x,y) flush vertical gasket uniting main headlamp bezel (x=0.675) & corner lamp bezel (x=0.683)
    // Uses solveHullZ(x, y, true) so vertices NEVER slide down onto the bumper step!
    const bridgeTris = [];
    for (let iy = 0; iy < 6; iy++) {
      const y0 = 0.5555 + (iy / 6) * (0.6385 - 0.5555);
      const y1 = 0.5555 + ((iy + 1) / 6) * (0.6385 - 0.5555);
      const bPt = (bx, by) => [bx, by, solveHullZ(bx, by, true) + 0.0013, 0.16, 0.05, 0.98];
      const a = bPt(0.6735, y0), b = bPt(0.6845, y0), c = bPt(0.6845, y1), d = bPt(0.6735, y1);
      bridgeTris.push([a, b, c], [a, c, d]);
    }
    addSymmetricTris(parts.trimBlack, bridgeTris);

    // Smooth 28x6 structured parametric wraparound Amber Turn-Signal Reflector (zero cel-ink normal chatter!)
    const ambTris = [];
    const ribTris = [];
    const U_STEPS = 28, V_STEPS = 6;
    const sampleCornerStation = (u) => {
      let sx, sz;
      if (u < 0.30) {
        const t = u / 0.30;
        sx = 0.735 + t * (0.815 - 0.735);
        sz = 2.18 - t * 0.06;
      } else {
        const t = (u - 0.30) / 0.70;
        sx = 0.845;
        sz = 2.14 - t * (2.14 - 2.024);
      }
      const pMid = projectToHull(sx, 0.572, sz, 0, 6);
      const zActual = pMid[2];
      const tipRound = Math.sin(Math.pow(clamp((1 - u) / 0.14, 0, 1), 0.7) * (Math.PI * 0.5));
      const yMid = 0.568;
      const yB = 0.560 + (1 - tipRound) * (yMid - 0.560);
      const yTFull = cornerLampYTopAtZ(zActual) - 0.006;
      const yT = yMid + tipRound * Math.max(0.003, yTFull - yMid);
      return { sx: pMid[0], sz: zActual, yB, yT };
    };

    const grid = [];
    for (let iu = 0; iu <= U_STEPS; iu++) {
      const u = iu / U_STEPS;
      const st = sampleCornerStation(u);
      const col = [];
      for (let iv = 0; iv <= V_STEPS; iv++) {
        const v = iv / V_STEPS;
        const y = st.yB + v * (st.yT - st.yB);
        col.push(projectToHull(st.sx, y, st.sz, -0.0068, 5));
      }
      grid.push(col);
    }
    for (let iu = 0; iu < U_STEPS; iu++) {
      for (let iv = 0; iv < V_STEPS; iv++) {
        const a = grid[iu][iv], b = grid[iu + 1][iv], c = grid[iu + 1][iv + 1], d = grid[iu][iv + 1];
        ambTris.push([a, b, c], [a, c, d]);
      }
    }
    addSymmetricTris(parts.amber, ambTris);

    // Subtle vertical silver optical prism ribs inside the corner lens
    for (const uRib of [0.22, 0.38, 0.54, 0.70, 0.84]) {
      const stA = sampleCornerStation(uRib - 0.009);
      const stB = sampleCornerStation(uRib + 0.009);
      const a = projectToHull(stA.sx, stA.yB + 0.001, stA.sz, -0.0042, 5);
      const b = projectToHull(stB.sx, stB.yB + 0.001, stB.sz, -0.0042, 5);
      const c = projectToHull(stB.sx, stB.yT - 0.001, stB.sz, -0.0042, 5);
      const d = projectToHull(stA.sx, stA.yT - 0.001, stA.sz, -0.0042, 5);
      ribTris.push([a, b, c], [a, c, d]);
    }
    addSymmetricTris(parts.silver, ribTris);
  }

  // 7C. Iconic BNR32 Quad Round "Afterburner" Ruby Taillights (56-Segment Moulded Circular Rubber Collars!)
  //     Note: on rear (-Z face), negative dz protrudes OUTWARD proud of the tail panel, positive dz recesses INWARD!
  {
    const rearPanelZAt = (x, y) => solveHullZ(x, clamp(y, 0.695, 0.865), false);
    const rPt = (x, y, dz, nx = 0, ny = 0, nz = -1) => [x, y, rearPanelZAt(x, y) + dz, nx, ny, nz];
    const T_SEGS = 56;

    for (const [tcx, tcy, rPocket] of [
      [TAIL_OUTER_X, TAIL_Y, TAIL_OUTER_R],
      [TAIL_INNER_X, TAIL_Y, TAIL_INNER_R],
    ]) {
      const rSkirtOut = rPocket + 0.0034; // overlaps clipped body opening completely (zero teeth!)
      const rCrest = rPocket + 0.0008;
      const rLipIn = rPocket - 0.0038;
      const rStep1 = rPocket * 0.72;
      const rStep2 = rPocket * 0.50;
      const rRingIn = 0.0270;
      const rCore = 0.0235;

      const bezelTris = [];
      const silverBaseTris = [];
      const rubyTris = [];
      const sepTris = [];
      const lensTris = [];

      const silverCenter = rPt(tcx, tcy, 0.0175, 0, 0, -1);
      const coreCenter = rPt(tcx, tcy, 0.0072, 0, 0, -1);
      const lensCenter = rPt(tcx, tcy, 0.0004, 0, 0, -1);

      for (let i = 0; i < T_SEGS; i++) {
        const a0 = (i / T_SEGS) * Math.PI * 2;
        const a1 = ((i + 1) / T_SEGS) * Math.PI * 2;
        const c0 = Math.cos(a0), s0 = Math.sin(a0);
        const c1 = Math.cos(a1), s1 = Math.sin(a1);

        // 1) Moulded circular rubber weatherstrip bezel + deep 22 mm cylindrical bucket
        const bOut0 = rPt(tcx + c0 * rSkirtOut, tcy + s0 * rSkirtOut, -0.0004, c0 * 0.40, s0 * 0.40, -0.91);
        const bOut1 = rPt(tcx + c1 * rSkirtOut, tcy + s1 * rSkirtOut, -0.0004, c1 * 0.40, s1 * 0.40, -0.91);
        const bCr0 = rPt(tcx + c0 * rCrest, tcy + s0 * rCrest, -0.0016, 0, 0, -1);
        const bCr1 = rPt(tcx + c1 * rCrest, tcy + s1 * rCrest, -0.0016, 0, 0, -1);
        const bIn0 = rPt(tcx + c0 * rLipIn, tcy + s0 * rLipIn, 0.0024, -c0 * 0.50, -s0 * 0.50, -0.86);
        const bIn1 = rPt(tcx + c1 * rLipIn, tcy + s1 * rLipIn, 0.0024, -c1 * 0.50, -s1 * 0.50, -0.86);
        const wTop0 = rPt(tcx + c0 * rLipIn, tcy + s0 * rLipIn, 0.0024, -c0, -s0, -0.1);
        const wTop1 = rPt(tcx + c1 * rLipIn, tcy + s1 * rLipIn, 0.0024, -c1, -s1, -0.1);
        const wBot0 = rPt(tcx + c0 * (rLipIn - 0.002), tcy + s0 * (rLipIn - 0.002), 0.020, -c0, -s0, -0.1);
        const wBot1 = rPt(tcx + c1 * (rLipIn - 0.002), tcy + s1 * (rLipIn - 0.002), 0.020, -c1, -s1, -0.1);

        bezelTris.push(
          [bCr0, bOut0, bOut1], [bCr0, bOut1, bCr1],
          [bIn0, bCr0, bCr1], [bIn0, bCr1, bIn1],
          [wBot0, wTop0, wTop1], [wBot0, wTop1, wBot1],
        );

        // 2) Internal bright silver parabolic reflector base behind ruby optics
        const sb0 = rPt(tcx + c0 * (rLipIn - 0.002), tcy + s0 * (rLipIn - 0.002), 0.0175, 0, 0, -1);
        const sb1 = rPt(tcx + c1 * (rLipIn - 0.002), tcy + s1 * (rLipIn - 0.002), 0.0175, 0, 0, -1);
        silverBaseTris.push([silverCenter, sb0, sb1]);

        // 3) Sculpted 2-step 3D Fresnel "Afterburner" Ruby Outer Ring
        const rO0 = rPt(tcx + c0 * rLipIn, tcy + s0 * rLipIn, 0.0045, -c0 * 0.18, -s0 * 0.18, -0.98);
        const rO1 = rPt(tcx + c1 * rLipIn, tcy + s1 * rLipIn, 0.0045, -c1 * 0.18, -s1 * 0.18, -0.98);
        const mA0 = rPt(tcx + c0 * rStep1, tcy + s0 * rStep1, 0.0072, c0 * 0.12, s0 * 0.12, -0.99);
        const mA1 = rPt(tcx + c1 * rStep1, tcy + s1 * rStep1, 0.0072, c1 * 0.12, s1 * 0.12, -0.99);
        const mB0 = rPt(tcx + c0 * rStep2, tcy + s0 * rStep2, 0.0095, -c0 * 0.16, -s0 * 0.16, -0.98);
        const mB1 = rPt(tcx + c1 * rStep2, tcy + s1 * rStep2, 0.0095, -c1 * 0.16, -s1 * 0.16, -0.98);
        const rI0 = rPt(tcx + c0 * rRingIn, tcy + s0 * rRingIn, 0.0118, 0, 0, -1);
        const rI1 = rPt(tcx + c1 * rRingIn, tcy + s1 * rRingIn, 0.0118, 0, 0, -1);

        rubyTris.push(
          [mA0, rO0, rO1], [mA0, rO1, mA1],
          [mB0, mA0, mA1], [mB0, mA1, mB1],
          [rI0, mB0, mB1], [rI0, mB1, rI1],
        );

        // 4) Recessed dark optical divider ring + convex inner ruby disc
        const cR0 = rPt(tcx + c0 * rCore, tcy + s0 * rCore, 0.0112, c0 * 0.22, s0 * 0.22, -0.97);
        const cR1 = rPt(tcx + c1 * rCore, tcy + s1 * rCore, 0.0112, c1 * 0.22, s1 * 0.22, -0.97);
        sepTris.push([cR0, rI0, rI1], [cR0, rI1, cR1]);

        const cM0 = rPt(tcx + c0 * (rCore * 0.55), tcy + s0 * (rCore * 0.55), 0.0084, c0 * 0.15, s0 * 0.15, -0.98);
        const cM1 = rPt(tcx + c1 * (rCore * 0.55), tcy + s1 * (rCore * 0.55), 0.0084, c1 * 0.15, s1 * 0.15, -0.98);
        rubyTris.push([coreCenter, cM0, cM1], [cM0, cR0, cR1], [cM0, cR1, cM1]);

        // 5) Smooth 2-ring slightly domed circular clear lens cover
        const lM0 = rPt(tcx + c0 * (rLipIn * 0.55), tcy + s0 * (rLipIn * 0.55), 0.0010, c0 * 0.08, s0 * 0.08, -0.99);
        const lM1 = rPt(tcx + c1 * (rLipIn * 0.55), tcy + s1 * (rLipIn * 0.55), 0.0010, c1 * 0.08, s1 * 0.08, -0.99);
        const lO0 = rPt(tcx + c0 * (rLipIn - 0.0005), tcy + s0 * (rLipIn - 0.0005), 0.0020, c0 * 0.14, s0 * 0.14, -0.99);
        const lO1 = rPt(tcx + c1 * (rLipIn - 0.0005), tcy + s1 * (rLipIn - 0.0005), 0.0020, c1 * 0.14, s1 * 0.14, -0.99);
        lensTris.push([lensCenter, lM0, lM1], [lM0, lO0, lO1], [lM0, lO1, lM1]);
      }

      addSymmetricTris(parts.trimBlack, bezelTris);
      addSymmetricTris(parts.silver, silverBaseTris);
      addSymmetricTris(parts.taillamp, rubyTris);
      addSymmetricTris(parts.trimBlack, sepTris);
      addSymmetricTris(parts.clearLens, lensTris);
    }
  }

  // 7D. Two Sculpted 3D Rectangular White Reverse Lamps Flanking Rear License Plate inside the Bumper Alcove
  {
    const zBase = -2.238;
    const x0 = 0.184, x1 = 0.268, y0 = 0.478, y1 = 0.546;
    const addSymFlatQuad = (part, p0, p1, p2, p3) => {
      const ax = p1[0] - p0[0], ay = p1[1] - p0[1], az = p1[2] - p0[2];
      const bx = p3[0] - p0[0], by = p3[1] - p0[1], bz = p3[2] - p0[2];
      let nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx;
      const l = Math.hypot(nx, ny, nz) || 1;
      nx /= l; ny /= l; nz /= l;
      const v0 = [...p0, nx, ny, nz], v1 = [...p1, nx, ny, nz], v2 = [...p2, nx, ny, nz], v3 = [...p3, nx, ny, nz];
      addSymmetricTris(part, [[v0, v1, v2], [v0, v2, v3]]);
    };

    // Chamfered 3D dark rubber housing frame
    const bx0 = x0 - 0.004, bx1 = x1 + 0.004, by0 = y0 - 0.004, by1 = y1 + 0.004;
    const zFront = zBase - 0.0055;
    addSymFlatQuad(parts.trimBlack, [bx0, by1, zBase], [bx0, by1, zFront], [bx1, by1, zFront], [bx1, by1, zBase]);
    addSymFlatQuad(parts.trimBlack, [bx1, by0, zBase], [bx1, by0, zFront], [bx0, by0, zFront], [bx0, by0, zBase]);
    addSymFlatQuad(parts.trimBlack, [bx0, by0, zBase], [bx0, by0, zFront], [bx0, by1, zFront], [bx0, by1, zBase]);
    addSymFlatQuad(parts.trimBlack, [bx1, by1, zBase], [bx1, by1, zFront], [bx1, by0, zFront], [bx1, by0, zBase]);
    // Front gasket lip
    addSymFlatQuad(parts.trimBlack, [bx0, by0, zFront], [x0, y0, zFront], [x0, y1, zFront], [bx0, by1, zFront]);
    addSymFlatQuad(parts.trimBlack, [x1, y0, zFront], [bx1, by0, zFront], [bx1, by1, zFront], [x1, y1, zFront]);
    addSymFlatQuad(parts.trimBlack, [bx0, by1, zFront], [x0, y1, zFront], [x1, y1, zFront], [bx1, by1, zFront]);
    addSymFlatQuad(parts.trimBlack, [x0, y0, zFront], [bx0, by0, zFront], [bx1, by0, zFront], [x1, y0, zFront]);

    // Recessed concave silver reflector bowl + bright warm-white reverse bulb core + flush clear lens
    const cx = (x0 + x1) * 0.5, cy = (y0 + y1) * 0.5;
    const ix0 = x0 + 0.010, ix1 = x1 - 0.010, iy0 = y0 + 0.010, iy1 = y1 - 0.010;
    const zDeep = zBase - 0.0012, zRim = zBase - 0.0042;
    addSymFlatQuad(parts.silver, [x0, y0, zRim], [ix0, iy0, zDeep], [ix0, iy1, zDeep], [x0, y1, zRim]);
    addSymFlatQuad(parts.silver, [ix1, iy0, zDeep], [x1, y0, zRim], [x1, y1, zRim], [ix1, iy1, zDeep]);
    addSymFlatQuad(parts.silver, [x0, y1, zRim], [ix0, iy1, zDeep], [ix1, iy1, zDeep], [x1, y1, zRim]);
    addSymFlatQuad(parts.silver, [ix0, iy0, zDeep], [x0, y0, zRim], [x1, y0, zRim], [ix1, iy0, zDeep]);
    addSymFlatQuad(parts.headlamp, [ix0, iy0, zDeep - 0.0008], [ix0, iy1, zDeep - 0.0008], [ix1, iy1, zDeep - 0.0008], [ix1, iy0, zDeep - 0.0008]);
    addSymFlatQuad(parts.clearLens, [x0, y0, zFront - 0.0006], [x0, y1, zFront - 0.0006], [x1, y1, zFront - 0.0006], [x1, y0, zFront - 0.0006]);
  }
}

// ============================================================================
// 8. 2-Slat R32 Grille, Hood 'S' Emblem, Twin-Slot Side Bumper Vanes, Intercooler,
//    Low-Slung Swept Bridge Rear Wing, Left Twin-Tip Exhaust, Badges & Shut-Lines
// ============================================================================
{
  // 8A. Two clean full-width horizontal body-colored grille slats
  for (const gy of [0.595, 0.614]) {
    const COLS = 10;
    for (let i = 0; i < COLS; i++) {
      const x0 = -0.325 + (i / COLS) * 0.650;
      const x1 = -0.325 + ((i + 1) / COLS) * 0.650;
      const p0 = projectToHull(x0, gy - 0.0042, 2.24, -0.004, 5);
      const p1 = projectToHull(x1, gy - 0.0042, 2.24, -0.004, 5);
      const p2 = projectToHull(x1, gy + 0.0042, 2.24, -0.004, 5);
      const p3 = projectToHull(x0, gy + 0.0042, 2.24, -0.004, 5);
      parts.body.addQuadVerts(p0, p1, p2, p3);
    }
  }

  // Small Skyline 'S' crest badge on the hood above the grille
  {
    const hc = projectToHull(0, 0.656, 2.20, 0.0022, 5);
    const rx = 0.013, ry = 0.011;
    const pT = projectToHull(0, 0.656 + ry, 2.20, 0.0026, 5);
    const pR = projectToHull(rx, 0.656, 2.20, 0.0026, 5);
    const pB = projectToHull(0, 0.656 - ry, 2.20, 0.0026, 5);
    const pL = projectToHull(-rx, 0.656, 2.20, 0.0026, 5);
    parts.silver.addTriVerts(hc, pR, pT);
    parts.silver.addTriVerts(hc, pT, pL);
    parts.silver.addTriVerts(hc, pL, pB);
    parts.silver.addTriVerts(hc, pB, pR);
  }

  // 8B. Body-colored horizontal splitter vanes inside outer front bumper brake ducts
  {
    const vaneTris = [];
    const STEPS = 5;
    for (let i = 0; i < STEPS; i++) {
      const x0 = 0.474 + (i / STEPS) * (0.670 - 0.474);
      const x1 = 0.474 + ((i + 1) / STEPS) * (0.670 - 0.474);
      const p0 = projectToHull(x0, 0.309, 2.26, -0.004, 5);
      const p1 = projectToHull(x1, 0.309, 2.26, -0.004, 5);
      const p2 = projectToHull(x1, 0.323, 2.26, -0.004, 5);
      const p3 = projectToHull(x0, 0.323, 2.26, -0.004, 5);
      vaneTris.push([p0, p1, p2], [p0, p2, p3]);
    }
    addSymmetricTris(parts.body, vaneTris);
  }

  // 8C. Front intercooler core & fine honeycomb mesh behind lower center bumper opening
  {
    const icZ = 2.195;
    parts.silver.addFlatQuad(
      [-0.342, 0.238, icZ], [0.342, 0.238, icZ],
      [0.342, 0.396, icZ], [-0.342, 0.396, icZ],
    );
    for (let r = 0; r < 5; r++) {
      const ry = 0.256 + r * 0.031;
      parts.trimBlack.addFlatQuad(
        [-0.338, ry - 0.003, icZ + 0.002], [0.338, ry - 0.003, icZ + 0.002],
        [0.338, ry + 0.003, icZ + 0.002], [-0.338, ry + 0.003, icZ + 0.002],
      );
    }
    for (let c = -6; c <= 6; c++) {
      const cx = c * 0.052;
      parts.trimBlack.addFlatQuad(
        [cx - 0.002, 0.240, icZ + 0.002], [cx + 0.002, 0.240, icZ + 0.002],
        [cx + 0.002, 0.394, icZ + 0.002], [cx - 0.002, 0.394, icZ + 0.002],
      );
    }
  }

  // 8D. Rear Trunk Shut-Lines (1.8 mm proud, zero dashed Z-fighting!), Keyhole, 'NISSAN' & 'GT-R' Badges
  {
    const ptR = (x, y, off) => projectToHull(x, y, -2.23, off, 5);
    const addRearQuad = (part, x0, x1, y0, y1, off) => {
      part.addQuadVerts(ptR(x0, y0, off), ptR(x0, y1, off), ptR(x1, y1, off), ptR(x1, y0, off));
    };

    for (let i = 0; i < 16; i++) {
      const x0 = 0.0 + (i / 16) * 0.725;
      const x1 = 0.0 + ((i + 1) / 16) * 0.725;
      const a = ptR(x0, 0.872, 0.0018);
      const b = ptR(x0, 0.875, 0.0018);
      const c = ptR(x1, 0.875, 0.0018);
      const d = ptR(x1, 0.872, 0.0018);
      addSymmetricTris(parts.trimBlack, [[a, b, c], [a, c, d]]);
    }

    for (let i = 0; i < 12; i++) {
      const a0 = (i / 12) * Math.PI * 2, a1 = ((i + 1) / 12) * Math.PI * 2;
      const c = ptR(0, 0.892, 0.0028);
      const p0 = ptR(Math.cos(a0) * 0.008, 0.892 + Math.sin(a0) * 0.008, 0.0024);
      const p1 = ptR(Math.cos(a1) * 0.008, 0.892 + Math.sin(a1) * 0.008, 0.0024);
      parts.silver.addTriVerts(c, p1, p0);
    }
    addRearQuad(parts.silver, 0.555, 0.665, 0.890, 0.904, 0.0024);
    addRearQuad(parts.trimBlack, -0.372, -0.322, 0.824, 0.860, 0.0020);
    addRearQuad(parts.silver, -0.369, -0.325, 0.842, 0.858, 0.0032);
    addRearQuad(parts.taillamp, -0.356, -0.328, 0.826, 0.841, 0.0036);

    for (let k = 0; k < 7; k++) {
      const lx = -0.195 + k * 0.065;
      addRearQuad(parts.body, lx - 0.018, lx + 0.018, 0.755, 0.771, 0.0024);
    }

    // Continuous high-density curved rear bumper horizontal molding seam wrapping smoothly around corner into side!
    const N_RB = 40;
    for (let i = 0; i < N_RB; i++) {
      const t0 = i / N_RB, t1 = (i + 1) / N_RB;
      const ang0 = t0 * (Math.PI * 0.49), ang1 = t1 * (Math.PI * 0.49);
      const sx0 = Math.sin(ang0) * 0.86, sz0 = -1.62 - Math.cos(ang0) * 0.66;
      const sx1 = Math.sin(ang1) * 0.86, sz1 = -1.62 - Math.cos(ang1) * 0.66;
      const yAt0 = 0.625 + 0.023 * Math.pow(Math.sin(ang0), 2.2);
      const yAt1 = 0.625 + 0.023 * Math.pow(Math.sin(ang1), 2.2);
      const a = projectToHull(sx0, yAt0 - 0.0014, sz0, 0.0024, 6);
      const b = projectToHull(sx0, yAt0 + 0.0014, sz0, 0.0024, 6);
      const c = projectToHull(sx1, yAt1 + 0.0014, sz1, 0.0024, 6);
      const d = projectToHull(sx1, yAt1 - 0.0014, sz1, 0.0024, 6);
      addSymmetricTris(parts.trimBlack, [[a, b, c], [a, c, d]]);
    }
    const plugTris = [];
    for (let i = 0; i < 12; i++) {
      const a0 = (i / 12) * Math.PI * 2, a1 = ((i + 1) / 12) * Math.PI * 2;
      const rIn = 0.009, rOut = 0.0115;
      const pI0 = projectToHull(0.375 + Math.cos(a0) * rIn, 0.405 + Math.sin(a0) * rIn * 1.4, -2.28, 0.0018, 5);
      const pO0 = projectToHull(0.375 + Math.cos(a0) * rOut, 0.405 + Math.sin(a0) * rOut * 1.4, -2.28, 0.0018, 5);
      const pO1 = projectToHull(0.375 + Math.cos(a1) * rOut, 0.405 + Math.sin(a1) * rOut * 1.4, -2.28, 0.0018, 5);
      const pI1 = projectToHull(0.375 + Math.cos(a1) * rIn, 0.405 + Math.sin(a1) * rIn * 1.4, -2.28, 0.0018, 5);
      plugTris.push([pI0, pO0, pO1], [pI0, pO1, pI1]);
    }
    addSymmetricTris(parts.trimBlack, plugTris);
  }

  // 8E-pre. Clean Flush BNR32 Matte-Black Lower Front Chin Spoiler Lip (terminates cleanly at z=1.79 ahead of front wheel arch)
  {
    const lipTris = [];
    const N_LIP = 32;
    for (let i = 0; i < N_LIP; i++) {
      const t0 = i / N_LIP, t1 = (i + 1) / N_LIP;
      const ang0 = t0 * (Math.PI * 0.45), ang1 = t1 * (Math.PI * 0.45);
      const sx0 = Math.sin(ang0) * 0.84, sz0 = 1.79 + Math.cos(ang0) * 0.49;
      const sx1 = Math.sin(ang1) * 0.84, sz1 = 1.79 + Math.cos(ang1) * 0.49;
      const pTop0 = projectToHull(sx0, 0.186, sz0, 0.002, 5);
      const pTop1 = projectToHull(sx1, 0.186, sz1, 0.002, 5);
      const pBot0 = projectToHull(sx0, 0.152, sz0, 0.006, 5);
      const pBot1 = projectToHull(sx1, 0.152, sz1, 0.006, 5);
      lipTris.push([pTop0, pBot0, pBot1], [pTop0, pBot1, pTop1]);
    }
    addSymmetricTris(parts.trimBlack, lipTris);
  }

  // 8E. Authentic Low-Slung OEM BNR32 Bridge Rear Wing (compact ~95 mm above trunk deck, flush within rear bumper)
  {
    const wingTrisR = [];

    const SLICES = 14;
    const PROF_N = 14;
    const xMax = 0.722;
    const bladeRings = [];
    for (let ix = 0; ix <= SLICES; ix++) {
      const u = ix / SLICES;
      const x = u * xMax;
      const tipDrop = 0.008 * Math.pow(u, 2.4);
      const sweepZ = -0.018 * Math.pow(u, 1.8);
      const zLead = -1.965 + sweepZ;
      const zTrail = -2.210 + sweepZ * 0.30;
      const yLead = 0.994 - tipDrop;
      const yTrail = 1.028 - tipDrop;
      const ring = [];
      for (let ip = 0; ip < PROF_N; ip++) {
        const th = (ip / PROF_N) * Math.PI * 2;
        const s = 0.5 * (1 - Math.cos(th));
        const isUpper = th <= Math.PI;
        const camber = 0.007 * Math.sin(s * Math.PI);
        const halfT = 0.012 * Math.sin(Math.pow(s, 0.72) * Math.PI) + 0.0022;
        const duckKick = (1 - s) * (1 - s) * 0.006;
        const z = zTrail + s * (zLead - zTrail);
        const yMid = yTrail + s * (yLead - yTrail) + camber + duckKick;
        const y = yMid + (isUpper ? halfT : -halfT);
        const ny = isUpper ? 0.94 : -0.94;
        const nz = s > 0.88 ? 0.75 : (s < 0.12 ? -0.75 : (isUpper ? 0.16 : -0.12));
        ring.push([x, y, z, u > 0.92 ? 0.25 : 0, ny, nz]);
      }
      bladeRings.push(ring);
    }
    for (let ix = 0; ix < SLICES; ix++) {
      for (let ip = 0; ip < PROF_N; ip++) {
        const inx = (ip + 1) % PROF_N;
        const a = bladeRings[ix][ip], b = bladeRings[ix][inx];
        const c = bladeRings[ix + 1][inx], d = bladeRings[ix + 1][ip];
        wingTrisR.push([a, d, c], [a, c, b]);
      }
    }

    const LEG_LAYERS = 10;
    const LEG_PROF = 14;
    const legRings = [];
    for (let il = 0; il <= LEG_LAYERS; il++) {
      const v = il / LEG_LAYERS;
      const sv = smoothstep(0, 1, v);
      const y = 0.892 + v * (1.016 - 0.892);
      const zFront = -1.850 - 0.135 * Math.pow(v, 1.15);
      const zBack = -2.160 - 0.052 * Math.pow(v, 0.85);
      const xCenter = 0.720 - 0.014 * sv;
      const halfW = 0.021 - 0.006 * sv;
      const ring = [];
      for (let ip = 0; ip < LEG_PROF; ip++) {
        const th = (ip / LEG_PROF) * Math.PI * 2;
        const ct = Math.cos(th), st = Math.sin(th);
        const zMid = (zFront + zBack) * 0.5;
        const zHalf = (zFront - zBack) * 0.5;
        const z = zMid + ct * zHalf;
        const taperEnd = Math.pow(Math.max(0.10, Math.abs(st)), 0.75) * Math.sign(st || 1);
        const x = xCenter + taperEnd * halfW;
        ring.push([x, y, z, st, v > 0.88 ? 0.45 : 0.10, ct * 0.30]);
      }
      legRings.push(ring);
    }
    for (let il = 0; il < LEG_LAYERS; il++) {
      for (let ip = 0; ip < LEG_PROF; ip++) {
        const inx = (ip + 1) % LEG_PROF;
        const a = legRings[il][ip], b = legRings[il][inx];
        const c = legRings[il + 1][inx], d = legRings[il + 1][ip];
        wingTrisR.push([a, b, c], [a, c, d]);
      }
    }
    const topRing = legRings[LEG_LAYERS];
    const topC = [0.706, 1.022, -2.09, 0.2, 1, 0];
    for (let ip = 0; ip < LEG_PROF; ip++) {
      const a = topRing[ip], b = topRing[(ip + 1) % LEG_PROF];
      wingTrisR.push([topC, b, a]);
    }
    addSymmetricTris(parts.body, wingTrisR);
  }

  // 8F. Left-Side (+X = Car Left = Screen-Left in Rear View!) Oval Muffler & Flush Twin Chrome Exhaust Tips
  {
    const mufX = 0.465, mufY = 0.228;
    const C_SEGS = 20;
    for (let i = 0; i < C_SEGS; i++) {
      const a0 = (i / C_SEGS) * Math.PI * 2;
      const a1 = ((i + 1) / C_SEGS) * Math.PI * 2;
      const rx = 0.090, ry = 0.046;
      const x0 = mufX + Math.cos(a0) * rx, y0 = mufY + Math.sin(a0) * ry;
      const x1 = mufX + Math.cos(a1) * rx, y1 = mufY + Math.sin(a1) * ry;
      parts.silver.addFlatQuad([x0, y0, -1.94], [x1, y1, -1.94], [x1, y1, -2.16], [x0, y0, -2.16]);
      parts.silver.addFlatQuad([mufX, mufY, -2.16], [x0, y0, -2.16], [x1, y1, -2.16], [mufX, mufY, -2.16]);
    }
    const E_SEGS = 20;
    for (const ex of [0.428, 0.502]) {
      const ey = 0.224, ez0 = -2.15, ez1 = -2.262;
      const rOut = 0.030, rIn = 0.024;
      for (let i = 0; i < E_SEGS; i++) {
        const a0 = (i / E_SEGS) * Math.PI * 2;
        const a1 = ((i + 1) / E_SEGS) * Math.PI * 2;
        const c0 = Math.cos(a0), s0 = Math.sin(a0);
        const c1 = Math.cos(a1), s1 = Math.sin(a1);
        parts.silver.addFlatQuad(
          [ex + c0 * rOut, ey + s0 * rOut, ez0],
          [ex + c1 * rOut, ey + s1 * rOut, ez0],
          [ex + c1 * rOut, ey + s1 * rOut, ez1],
          [ex + c0 * rOut, ey + s0 * rOut, ez1],
        );
        parts.silver.addFlatQuad(
          [ex + c0 * rIn, ey + s0 * rIn, ez1],
          [ex + c0 * rOut, ey + s0 * rOut, ez1],
          [ex + c1 * rOut, ey + s1 * rOut, ez1],
          [ex + c1 * rIn, ey + s1 * rIn, ez1],
        );
        parts.trimBlack.addFlatQuad(
          [ex, ey, ez0 + 0.02],
          [ex + c0 * rIn, ey + s0 * rIn, ez1],
          [ex + c1 * rIn, ey + s1 * rIn, ez1],
          [ex, ey, ez0 + 0.02],
        );
      }
    }
  }

  // 8G. 1.8 mm Proud Hood Lines, Bumper Seams, Coupe Door Shut-Lines, GT Fender Badge, Handles & Aero Mirrors
  const X_SIDE_SEED = 0.87;
  function emitSideRibbon(zPts, yPts, halfThick, isVertical) {
    const tris = [];
    for (let i = 0; i < zPts.length - 1; i++) {
      const z0 = zPts[i], y0 = yPts[i], z1 = zPts[i + 1], y1 = yPts[i + 1];
      const a = projectToHull(X_SIDE_SEED, isVertical ? y0 : y0 - halfThick, isVertical ? z0 - halfThick : z0, 0.0018, 5);
      const b = projectToHull(X_SIDE_SEED, isVertical ? y0 : y0 + halfThick, isVertical ? z0 + halfThick : z0, 0.0018, 5);
      const c = projectToHull(X_SIDE_SEED, isVertical ? y1 : y1 + halfThick, isVertical ? z1 + halfThick : z1, 0.0018, 5);
      const d = projectToHull(X_SIDE_SEED, isVertical ? y1 : y1 - halfThick, isVertical ? z1 - halfThick : z1, 0.0018, 5);
      tris.push([a, b, c], [a, c, d]);
    }
    return tris;
  }

  {
    const hoodSeamTris = [];
    const N = 16;
    for (let i = 0; i < N; i++) {
      const t0 = i / N, t1 = (i + 1) / N;
      const z0 = 0.905 + t0 * (2.185 - 0.905), z1 = 0.905 + t1 * (2.185 - 0.905);
      const x0 = 0.695 - 0.340 * Math.pow(t0, 0.92), x1 = 0.695 - 0.340 * Math.pow(t1, 0.92);
      const hw = 0.0015;
      const a = projectToLow(x0 - hw, 0.85, z0, 0.0018, 5);
      const b = projectToLow(x0 + hw, 0.85, z0, 0.0018, 5);
      const c = projectToLow(x1 + hw, 0.85, z1, 0.0018, 5);
      const d = projectToLow(x1 - hw, 0.85, z1, 0.0018, 5);
      hoodSeamTris.push([a, d, c], [a, c, b]);
    }
    addSymmetricTris(parts.trimBlack, hoodSeamTris);
    // Top trunk-lid left/right parting seams connecting rear window corners to tail panel
    const trunkTopTris = [];
    for (let i = 0; i < 12; i++) {
      const t0 = i / 12, t1 = (i + 1) / 12;
      const z0 = -1.595 - t0 * (2.21 - 1.595), z1 = -1.595 - t1 * (2.21 - 1.595);
      const x0 = 0.725 - 0.020 * t0, x1 = 0.725 - 0.020 * t1;
      const hw = 0.0018;
      const a = projectToLow(x0 - hw, 0.92, z0, 0.0018, 5);
      const b = projectToLow(x0 + hw, 0.92, z0, 0.0018, 5);
      const c = projectToLow(x1 + hw, 0.92, z1, 0.0018, 5);
      const d = projectToLow(x1 - hw, 0.92, z1, 0.0018, 5);
      trunkTopTris.push([a, b, c], [a, c, d]);
    }
    addSymmetricTris(parts.trimBlack, trunkTopTris);
  }

  const yDoorF = Array.from({ length: 12 }, (_, i) => 0.245 + (i / 11) * (0.888 - 0.245));
  const yDoorR = Array.from({ length: 12 }, (_, i) => 0.245 + (i / 11) * (0.904 - 0.245));
  addSymmetricTris(parts.trimBlack, emitSideRibbon(yDoorF.map((y) => 0.812 - 0.010 * Math.sin(((y - 0.245) / 0.643) * Math.PI)), yDoorF, 0.0015, true));
  addSymmetricTris(parts.trimBlack, emitSideRibbon(yDoorR.map((y) => -0.314 + 0.002 * ((y - 0.245) / 0.659)), yDoorR, 0.0016, true));

  const zSill = Array.from({ length: 14 }, (_, i) => -0.84 + (i / 13) * (0.94 - (-0.84)));
  addSymmetricTris(parts.trimBlack, emitSideRibbon(zSill, zSill.map(() => 0.242), 0.0016, false));

  // Continuous high-density front bumper upper parting seam (kept strictly at y=0.506..0.516 below the y=0.518 headlamp step!)
  {
    const fSeamTris = [];
    const N_FB = 42;
    for (let i = 0; i < N_FB; i++) {
      const t0 = i / N_FB, t1 = (i + 1) / N_FB;
      const ang0 = t0 * (Math.PI * 0.50), ang1 = t1 * (Math.PI * 0.50);
      const sx0 = Math.sin(ang0) * 0.86, sz0 = 1.73 + Math.cos(ang0) * 0.55;
      const sx1 = Math.sin(ang1) * 0.86, sz1 = 1.73 + Math.cos(ang1) * 0.55;
      const y0 = 0.505 + 0.014 * Math.pow(1 - Math.cos(ang0), 2.5);
      const y1 = 0.505 + 0.014 * Math.pow(1 - Math.cos(ang1), 2.5);
      const a = projectToHull(sx0, y0 - 0.0013, sz0, 0.0022, 6);
      const b = projectToHull(sx0, y0 + 0.0013, sz0, 0.0022, 6);
      const c = projectToHull(sx1, y1 + 0.0013, sz1, 0.0022, 6);
      const d = projectToHull(sx1, y1 - 0.0013, sz1, 0.0022, 6);
      fSeamTris.push([a, d, c], [a, c, b]);
    }
    addSymmetricTris(parts.trimBlack, fSeamTris);
  }

  {
    const gtTris = [];
    const a = projectToHull(X_SIDE_SEED, 0.435, 0.928, 0.0022, 5);
    const b = projectToHull(X_SIDE_SEED, 0.435, 0.962, 0.0022, 5);
    const c = projectToHull(X_SIDE_SEED, 0.456, 0.962, 0.0022, 5);
    const d = projectToHull(X_SIDE_SEED, 0.456, 0.928, 0.0022, 5);
    gtTris.push([a, b, c], [a, c, d]);
    addSymmetricTris(parts.silver, gtTris);
  }

  {
    const SEGS = 24;
    const fz = -1.58, fy = 0.830, rz = 0.068, ry = 0.056;
    for (let i = 0; i < SEGS; i++) {
      const a0 = (i / SEGS) * Math.PI * 2;
      const a1 = ((i + 1) / SEGS) * Math.PI * 2;
      const pIn0 = projectToHull(-X_SIDE_SEED, fy + Math.sin(a0) * (ry - 0.0024), fz + Math.cos(a0) * (rz - 0.0024), 0.0018, 5);
      const pOut0 = projectToHull(-X_SIDE_SEED, fy + Math.sin(a0) * ry, fz + Math.cos(a0) * rz, 0.0018, 5);
      const pOut1 = projectToHull(-X_SIDE_SEED, fy + Math.sin(a1) * ry, fz + Math.cos(a1) * rz, 0.0018, 5);
      const pIn1 = projectToHull(-X_SIDE_SEED, fy + Math.sin(a1) * (ry - 0.0024), fz + Math.cos(a1) * (rz - 0.0024), 0.0018, 5);
      parts.trimBlack.addQuadVerts(pIn0, pOut1, pOut0, pIn1);
    }
  }

  {
    const z0 = -0.285, z1 = -0.135, y0 = 0.796, y1 = 0.834;
    const bezel = [
      projectToHull(X_SIDE_SEED, y0, z0, 0.0018, 5),
      projectToHull(X_SIDE_SEED, y0, z1, 0.0018, 5),
      projectToHull(X_SIDE_SEED, y1, z1, 0.0018, 5),
      projectToHull(X_SIDE_SEED, y1, z0, 0.0018, 5),
    ];
    addSymmetricTris(parts.trimBlack, [[bezel[0], bezel[1], bezel[2]], [bezel[0], bezel[2], bezel[3]]]);
    const bar = [
      projectToHull(X_SIDE_SEED, y0 + 0.010, z0 + 0.014, 0.0048, 5),
      projectToHull(X_SIDE_SEED, y0 + 0.010, z1 - 0.014, 0.0048, 5),
      projectToHull(X_SIDE_SEED, y1 - 0.008, z1 - 0.014, 0.0048, 5),
      projectToHull(X_SIDE_SEED, y1 - 0.008, z0 + 0.014, 0.0048, 5),
    ];
    addSymmetricTris(parts.body, [[bar[0], bar[1], bar[2]], [bar[0], bar[2], bar[3]]]);
  }

  {
    const mcx = 0.896, mcy = 0.935, mcz = 0.705;
    const rx = 0.074, ry = 0.048, rz = 0.058;
    const LAT = 12, LON = 18;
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
      if (pz < -0.024) pz = -0.024;
      const rot = -0.22;
      const rx1 = px * Math.cos(rot) + pz * Math.sin(rot);
      const rz1 = -px * Math.sin(rot) + pz * Math.cos(rot);
      const nx = cp * ct * Math.cos(rot) + cp * st * Math.sin(rot);
      const ny = sp;
      const nz = pz <= -0.0239 ? -1.0 : (-cp * ct * Math.sin(rot) + cp * st * Math.cos(rot));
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
    const s0 = [[0.785, 0.902, 0.680], [0.772, 0.902, 0.790], [0.772, 0.940, 0.742], [0.785, 0.932, 0.680]];
    const s1 = [[0.846, 0.916, 0.682], [0.846, 0.916, 0.730], [0.846, 0.942, 0.730], [0.846, 0.942, 0.682]];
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
}

// ============================================================================
// 9. Undercarriage Chassis Pan, Rear Diffuser Subframe & 4 Wheel-Well Liners
// ============================================================================
{
  const u = parts.undercarriage;
  function addUnderBox(cx, cy, cz, hx, hy, hz) {
    const c = [
      [cx - hx, cy - hy, cz - hz], [cx + hx, cy - hy, cz - hz], [cx + hx, cy + hy, cz - hz], [cx - hx, cy + hy, cz - hz],
      [cx - hx, cy - hy, cz + hz], [cx + hx, cy - hy, cz + hz], [cx + hx, cy + hy, cz + hz], [cx - hx, cy + hy, cz + hz],
    ];
    for (const [a, b, d, e] of [[0, 1, 5, 4], [4, 5, 6, 7], [1, 0, 3, 2], [5, 1, 2, 6], [0, 4, 7, 3]]) {
      u.addFlatQuad(c[a], c[b], c[d], c[e]);
    }
  }
  addUnderBox(0, 0.195, 0.06, 0.625, 0.028, 1.72);
  addUnderBox(0, 0.156, 0.72, 0.34, 0.016, 0.32);
  addUnderBox(0, 0.232, -1.90, 0.48, 0.036, 0.26);
  addUnderBox(-0.04, 0.198, -1.94, 0.12, 0.028, 0.16);

  const wellTrisR = [];
  for (const wz of [WHEEL_Z_R, WHEEL_Z_F]) {
    const SEGS = 28;
    const xIn = 0.585, xOut = 0.865;
    for (let i = 0; i < SEGS; i++) {
      const a0 = -0.32 + (i / SEGS) * (Math.PI + 0.64);
      const a1 = -0.32 + ((i + 1) / SEGS) * (Math.PI + 0.64);
      const z0 = wz + Math.cos(a0) * (ARCH_R + 0.004);
      const y0w = Math.max(0.168, WHEEL_Y + Math.sin(a0) * (ARCH_R + 0.004));
      const z1 = wz + Math.cos(a1) * (ARCH_R + 0.004);
      const y1w = Math.max(0.168, WHEEL_Y + Math.sin(a1) * (ARCH_R + 0.004));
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
// 10. Authentic 225/50ZR16 5-Spoke BNR32 Forged Alloy Wheels + Brake Discs & Calipers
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

  const WHEEL_X = 0.740;
  const HW = 0.1125;
  for (const [wIdx, wz] of [[0, WHEEL_Z_R], [1, WHEEL_Z_F]]) {
    addLatheX(parts.wheelTire, WHEEL_X, WHEEL_Y, wz, [
      [-HW, 0.206],
      [-HW - 0.005, 0.256],
      [-HW + 0.010, 0.296],
      [-HW + 0.028, TIRE_R],
      [HW - 0.028, TIRE_R],
      [HW - 0.010, 0.296],
      [HW + 0.005, 0.256],
      [HW, 0.208],
    ], 36);

    const xRimFace = WHEEL_X + HW - 0.004;

    addLatheX(parts.wheelRim, xRimFace, WHEEL_Y, wz, [
      [-0.022, 0.206],
      [0.004, 0.208],
      [0.006, 0.198],
      [-0.006, 0.186],
      [-0.016, 0.182],
    ], 36);

    addLatheX(parts.trimBlack, xRimFace - 0.036, WHEEL_Y, wz, [
      [-0.010, 0.182],
      [0.002, 0.182],
      [0.003, 0.050],
    ], 28);

    addLatheX(parts.silver, xRimFace - 0.024, WHEEL_Y, wz, [
      [-0.002, 0.156],
      [0.003, 0.156],
      [0.003, 0.088],
    ], 28);
    {
      const calTris = [];
      const calCenterA = wIdx === 1 ? -0.25 : 0.25;
      const calSpan = wIdx === 1 ? 0.42 : 0.30;
      const xCal = xRimFace - 0.016;
      const SEGS = 6;
      for (let i = 0; i < SEGS; i++) {
        const a0 = calCenterA - calSpan + (i / SEGS) * (2 * calSpan);
        const a1 = calCenterA - calSpan + ((i + 1) / SEGS) * (2 * calSpan);
        const r0 = 0.105, r1 = 0.164;
        const p0 = [xCal, WHEEL_Y + Math.sin(a0) * r0, wz + Math.cos(a0) * r0, 1, 0, 0];
        const p1 = [xCal, WHEEL_Y + Math.sin(a0) * r1, wz + Math.cos(a0) * r1, 1, 0, 0];
        const p2 = [xCal, WHEEL_Y + Math.sin(a1) * r1, wz + Math.cos(a1) * r1, 1, 0, 0];
        const p3 = [xCal, WHEEL_Y + Math.sin(a1) * r0, wz + Math.cos(a1) * r0, 1, 0, 0];
        calTris.push([p0, p1, p2], [p0, p2, p3]);
      }
      addSymmetricTris(parts.trimBlack, calTris);
    }

    addLatheX(parts.wheelRim, xRimFace, WHEEL_Y, wz, [
      [-0.004, 0.086],
      [0.003, 0.072],
      [0.004, 0.040],
      [-0.002, 0.035],
      [0.002, 0.032],
      [0.003, 0.0005],
    ], 25);

    const spokeTris = [];
    const lugTris = [];
    for (let s = 0; s < 5; s++) {
      const baseA = (s / 5) * Math.PI * 2 - Math.PI * 0.5;
      const RAD_STEPS = 4;
      const ringPts = [];
      for (let ir = 0; ir <= RAD_STEPS; ir++) {
        const t = ir / RAD_STEPS;
        const r = 0.078 + t * (0.188 - 0.078);
        const flareRoot = 0.135 * Math.pow(1 - t, 2.2);
        const flareRim = 0.030 * Math.pow(t, 3.0);
        const da = 0.152 + flareRoot + flareRim;
        const crownX = xRimFace + 0.004 - 0.003 * t * t;
        const edgeX = xRimFace - 0.007;
        ringPts.push({
          L: [edgeX, WHEEL_Y + Math.sin(baseA - da) * r, wz + Math.cos(baseA - da) * r, 0.78, Math.sin(baseA - Math.PI * 0.4), Math.cos(baseA - Math.PI * 0.4)],
          C: [crownX, WHEEL_Y + Math.sin(baseA) * r, wz + Math.cos(baseA) * r, 1, 0, 0],
          R: [edgeX, WHEEL_Y + Math.sin(baseA + da) * r, wz + Math.cos(baseA + da) * r, 0.78, Math.sin(baseA + Math.PI * 0.4), Math.cos(baseA + Math.PI * 0.4)],
        });
      }
      for (let ir = 0; ir < RAD_STEPS; ir++) {
        const A = ringPts[ir], B = ringPts[ir + 1];
        spokeTris.push(
          [A.L, B.L, B.C], [A.L, B.C, A.C],
          [A.C, B.C, B.R], [A.C, B.R, A.R],
        );
      }

      const ly = WHEEL_Y + Math.sin(baseA) * 0.057;
      const lz = wz + Math.cos(baseA) * 0.057;
      const lx = xRimFace + 0.0042;
      const L_SEGS = 10;
      const lc = [lx, ly, lz, 1, 0, 0];
      for (let k = 0; k < L_SEGS; k++) {
        const a0 = (k / L_SEGS) * Math.PI * 2, a1 = ((k + 1) / L_SEGS) * Math.PI * 2;
        const p0 = [lx, ly + Math.sin(a0) * 0.0085, lz + Math.cos(a0) * 0.0085, 1, 0, 0];
        const p1 = [lx, ly + Math.sin(a1) * 0.0085, lz + Math.cos(a1) * 0.0085, 1, 0, 0];
        lugTris.push([lc, p1, p0]);
      }
    }
    addSymmetricTris(parts.wheelRim, spokeTris);
    addSymmetricTris(parts.trimBlack, lugTris);
  }
}

// ============================================================================
// 11. Front & Rear Japanese 3-Number Passenger Car License Plates (330 x 165 mm)
// ============================================================================
{
  function emitPlate(cx, cy, zFace, zBack, isRear) {
    const hw = 0.165, hh = 0.0825;
    const nz = isRear ? -1 : 1;

    const bw = 0.171, bh = 0.087;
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
  emitPlate(0.0, 0.372, 2.280, 2.266, false);
  emitPlate(0.0, 0.494, -2.248, -2.238, true);
}

// ============================================================================
// 12. Write Multi-Material Clean GLB (EXT_meshopt_compression + KHR_mesh_quantization)
// ============================================================================
const doc = new Document();
const buffer = doc.createBuffer();
const scene = doc.createScene('NissanR32GTRCAD');

const matConfigs = {
  body:          { color: [0.36, 0.39, 0.43, 1], roughness: 0.24, metallic: 0.34 },
  glass:         { color: [0.09, 0.12, 0.16, 0.52], roughness: 0.06, metallic: 0.10, alphaMode: 'BLEND' },
  trimBlack:     { color: [0.08, 0.09, 0.10, 1], roughness: 0.42, metallic: 0.06 },
  undercarriage: { color: [0.05, 0.05, 0.06, 1], roughness: 0.88, metallic: 0.00 },
  wheelTire:     { color: [0.10, 0.10, 0.11, 1], roughness: 0.86, metallic: 0.00 },
  wheelRim:      { color: [0.62, 0.65, 0.69, 1], roughness: 0.22, metallic: 0.82 },
  headlamp:      { color: [0.99, 0.97, 0.90, 1], roughness: 0.10, metallic: 0.15 },
  taillamp:      { color: [0.88, 0.07, 0.07, 1], roughness: 0.14, metallic: 0.12 },
  amber:         { color: [0.94, 0.52, 0.06, 1], roughness: 0.18, metallic: 0.10 },
  silver:        { color: [0.88, 0.90, 0.92, 1], roughness: 0.18, metallic: 0.85 },
  clearLens:     { color: [0.90, 0.95, 0.99, 0.16], roughness: 0.04, metallic: 0.05, alphaMode: 'BLEND' },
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

const outGlb = path.join(REPO, 'model_viewer/assets/vehicles/nissan_r32_gtr_clean.glb');
const glbBytes = await io.writeBinary(doc);
fs.writeFileSync(outGlb, glbBytes);
console.log(`Wrote ${outGlb}: ${(glbBytes.byteLength / 1024).toFixed(1)} KB (${totalVerts} verts, ${totalTris} tris)`);
