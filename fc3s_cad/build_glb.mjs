import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import { fileURLToPath, pathToFileURL } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(__dirname, '..');
const require = createRequire(path.join(REPO, 'package.json'));

const { Document, NodeIO } = await import(pathToFileURL(require.resolve('@gltf-transform/core')).href);

// ============================================================================
// 1. Exact C^2 Smooth Analytic Signed Distance Field of Mazda Savanna RX-7 (FC3S Series 5)
//    Authentic Factory Dimensions (1989-1991 FC3S, matched to 3-view blueprint):
//      - Overall Length : 4,315 mm (z in [-2.1575, +2.1575])
//      - Overall Width  : 1,690 mm excluding mirrors (halfW = 0.845 m at box-flared fenders)
//      - Overall Height : 1,270 mm (roof peak y = 1.270 m)
//      - Wheelbase      : 2,430 mm (front axle +1.220 m, rear axle -1.210 m)
//      - Track          : 1,450 mm (WHEEL_X = +-0.725 m)
//      - Tires          : 205/55VR16 (width 0.205 m, outer diameter 0.632 m, TIRE_R = 0.316 m)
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

const WHEEL_Z_F = 1.220;
const WHEEL_Z_R = -1.210;
const WHEEL_X = 0.725;
const TIRE_R = 0.316;
const WHEEL_Y = TIRE_R;
const ARCH_R = 0.348;

function yBeltAt(z) {
  // C^2 smooth continuous FC3S wedge beltline (zero cowl kink!):
  // Rear deck ~0.876..0.864 -> sleek door beltline wedges down (-0.024 m/m) through cowl (0.822 m)
  // -> low, taut rotary wedge hood over front wheel arch (0.782 m) down to razor-low nose (0.562 m)
  const zWedge = Math.max(z, -1.32);
  const wedgeLine = 0.822 - 0.024 * (zWedge - 0.90);
  const uNose = clamp((z - 0.80) / (2.14 - 0.80), 0, 1);
  const noseArc = 0.230 * Math.pow(uNose, 1.65);
  const deckDrop = 0.014 * smoothstep(-1.38, -2.14, z);
  return wedgeLine - noseArc - deckDrop;
}

function hullLowSDF(x, y, z) {
  const ax = Math.abs(x);

  // Rocker tuck, crisp shoulder crease & signature FC3S box-flared fenders (max halfW = 0.845 m -> 1.690 m)
  const rockerTuck = 0.032 * Math.pow(clamp((0.30 - y) / 0.16, 0, 1), 2);
  const shoulderTuck = 0.020 * Math.pow(clamp((y - 0.68) / 0.20, 0, 1), 2);
  const archVertF = smoothstep(0.18, 0.32, y) * smoothstep(0.76, 0.60, y);
  const archVertR = smoothstep(0.18, 0.33, y) * smoothstep(0.84, 0.66, y);
  const flareF = 0.034 * Math.exp(-Math.pow((z - WHEEL_Z_F) / 0.40, 2)) * archVertF;
  const flareR = 0.036 * Math.exp(-Math.pow((z - WHEEL_Z_R) / 0.44, 2)) * archVertR;

  const noseTaper = 0.056 * Math.pow(clamp((z - 1.45) / 0.70, 0, 1), 1.65);
  const tailTaper = 0.036 * Math.pow(clamp((-1.45 - z) / 0.70, 0, 1), 1.75);
  const wLow = 0.809 - rockerTuck - shoulderTuck - noseTaper - tailTaper + flareF + flareR;

  // Crisp FC3S wedge front bumper & lower air dam
  const frontMidRecess = 0.020 * smoothstep(0.42, 0.34, y) * smoothstep(0.16, 0.22, y);
  const frontLipTuck = 0.014 * smoothstep(0.21, 0.15, y);
  const frontSlope = 0.072 * smoothstep(0.47, 0.59, y);
  const zFrontLow = 2.1575
    - 0.068 * Math.pow(ax / 0.80, 2)
    - frontMidRecess
    - frontLipTuck
    - frontSlope;

  // Crisp fastback rear fascia
  const rearValanceTuck = 0.052 * Math.pow(clamp((0.44 - y) / 0.20, 0, 1), 1.65);
  const rearTailStep = 0.038 * smoothstep(0.61, 0.67, y) + 0.020 * smoothstep(0.67, 0.84, y);
  const zRearLow = -2.1575
    + 0.052 * Math.pow(ax / 0.80, 2)
    + rearValanceTuck
    + rearTailStep;

  // Signature off-center FC3S Turbo II hood intercooler scoop (crisp angular blister, driver/right side)
  const scoopMask =
    smoothstep(-0.25, -0.215, x) * smoothstep(0.11, 0.075, x) *
    smoothstep(1.16, 1.24, z) * smoothstep(1.62, 1.56, z);
  const hoodScoop = 0.022 * scoopMask;
  const hoodCrown = 0.005 * Math.exp(-Math.pow(ax / 0.38, 2)) * smoothstep(0.84, 1.22, z) * smoothstep(2.10, 1.72, z);
  const fenderRoll = 0.026 * smoothstep(0.46, 0.82, ax) * smoothstep(0.92, 1.30, z) * smoothstep(2.05, 1.60, z);
  const yTopLow = yBeltAt(z) + hoodScoop + hoodCrown - 0.012 * Math.pow(ax / 0.80, 2.2) - fenderRoll;

  const rPlanLow = z >= 0 ? 0.122 : 0.112;
  const qxLow = ax - (wLow - rPlanLow);
  const qzLow = Math.max(z - (zFrontLow - rPlanLow), (zRearLow + rPlanLow) - z);
  const dPlanLow = Math.hypot(Math.max(qxLow, 0), Math.max(qzLow, 0)) + Math.min(Math.max(qxLow, qzLow), 0) - rPlanLow;

  // C2-smooth shoulder fillet along hood/fenders (tapered at nose/tail tips to keep lamps crisp)
  const rTopLow = 0.060 - 0.036 * smoothstep(1.65, 2.08, z) - 0.026 * smoothstep(-1.75, -2.12, z);
  const dyTopLow = y - (yTopLow - rTopLow);
  const dpTopLow = dPlanLow + rTopLow;
  let dLow = Math.hypot(Math.max(dpTopLow, 0), Math.max(dyTopLow, 0)) + Math.min(Math.max(dpTopLow, dyTopLow), 0) - rTopLow;
  dLow = smaxC2(dLow, y - yTopLow, 0.030);

  const frontLipDip = -0.014 * smoothstep(1.52, 1.88, z);
  const rearValanceRise = 0.088 * smoothstep(-1.45, -2.06, z);
  const rearCornerClear = 0.022 * smoothstep(0.54, 0.74, ax) * smoothstep(-1.90, -2.10, z);
  const yFloor = 0.152 + frontLipDip + rearValanceRise + rearCornerClear;
  dLow = smaxC2(dLow, yFloor - y, 0.024);

  return dLow;
}

function hullUpSDF(x, y, z) {
  const ax = Math.abs(x);
  // Blueprint-matched FC3S Fastback Coupe Greenhouse:
  // Flush beltline-to-pillar shoulder (wUp=0.790 vs wLow=0.804), 57° raked windshield from z=+0.955,
  // spacious ~0.86 m steel roof (+0.216..-0.647), and long sweeping panoramic fastback glass hatch to z=-1.865!
  const tUp = clamp((y - 0.815) / 0.450, 0, 1);
  const wUp = 0.774
    - 0.138 * Math.pow(tUp, 1.05)
    - (0.005 + 0.012 * tUp) * Math.pow(clamp((z - 0.28) / 0.68, 0, 1), 2)
    - (0.008 + 0.018 * tUp) * Math.pow(clamp((-0.70 - z) / 1.15, 0, 1), 2);

  const zWindshield = 0.935 - (y - 0.830) * 1.70 - 0.096 * Math.pow(ax / 0.74, 2);
  const zRearHatch = -1.865 + (y - 0.880) * 3.30 + 0.076 * Math.pow(ax / 0.72, 2);

  const rPlanUp = 0.056;
  const qxUp = ax - (wUp - rPlanUp);
  const qzUp = Math.max(z - (zWindshield - rPlanUp), (zRearHatch + rPlanUp) - z);
  const dPlanUp = Math.hypot(Math.max(qxUp, 0), Math.max(qzUp, 0)) + Math.min(Math.max(qxUp, qzUp), 0) - rPlanUp;

  const yRoof = 1.265
    - 0.036 * Math.pow(ax / 0.64, 2)
    - 0.014 * Math.pow(clamp((-0.60 - z) / 0.48, 0, 1), 2)
    - 0.014 * Math.pow(clamp((z - 0.12) / 0.42, 0, 1), 2);

  const rRoof = 0.028;
  const dyRoof = y - (yRoof - rRoof);
  const dpRoof = dPlanUp + rRoof;
  let dUp = Math.hypot(Math.max(dpRoof, 0), Math.max(dyRoof, 0)) + Math.min(Math.max(dpRoof, dyRoof), 0) - rRoof;
  dUp = smaxC2(dUp, 0.815 - y, 0.024);

  return dUp;
}


function hullSDF(x, y, z) {
  // Smooth C2 fillet where A-pillar meets cowl and fastback C-pillar meets rear deck, plus gentle beltline blend
  const kJunc = 0.022 + 0.028 * smoothstep(0.28, 0.88, z) + 0.030 * smoothstep(-0.75, -1.55, z);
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
  let lo = isFront ? 1.65 : -2.20;
  let hi = isFront ? 2.20 : -1.65;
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
// 2. Exact Smooth Opening Contour SDFs
// ============================================================================
function phiWheelArch(x, y, z) {
  if (Math.abs(x) < 0.54) return 1.0;
  const dF = Math.hypot(z - WHEEL_Z_F, y - WHEEL_Y) - ARCH_R;
  const dR = Math.hypot(z - WHEEL_Z_R, y - WHEEL_Y) - ARCH_R;
  return Math.min(dF, dR);
}

function phiBottomUndertrayOpening(x, y, z) {
  if (y > 0.190 || z < -1.55 || z > 1.65) return 1.0;
  return sdRoundRect2(x, z, 0, 0.06, 0.60, 1.58, 0.10);
}

function phiWindshield(x, y, z) {
  if (z < 0.05 || z > 1.04 || y < 0.80 || y > 1.25) return 1.0;
  const tY = clamp((y - 0.852) / (1.210 - 0.852), 0, 1);
  const halfW = 0.715 - 0.132 * tY;
  const arch = 0.012 * (1 - Math.pow(clamp(Math.abs(x) / 0.70, 0, 1), 2));
  return sdRoundRect2(x, y - arch, 0, 1.031, halfW, 0.179, 0.022);
}

// Continuous Panoramic Wraparound Rear Glass Hatch (ZERO metal C-pillar — wraps seamlessly from side into rear!)
function phiRearWindow(x, y, z) {
  if (z > -0.62 || z < -1.94 || y < 0.85 || y > 1.26) return 1.0;
  const tY = clamp((y - 0.892) / (1.206 - 0.892), 0, 1);
  // Diagonal rear edge of the thick body-colored B-pillar: z = -0.960 at beltline -> -0.710 at roof
  const zFrontEdge = -0.960 + tY * 0.250;
  const dFront = z - zFrontEdge;
  const yBot = 0.892 + 0.006 * smoothstep(-1.00, -1.78, z);
  const dBot = yBot - y;
  const dTop = y - 1.206;
  return smaxC2(smaxC2(dFront, dBot, 0.028), dTop, 0.024);
}

// Front Door Side Window ONLY (rear edge meets the massive forward-leaning body-colored FC3S B-pillar!)
function phiSideWindows(x, y, z) {
  if (Math.abs(x) < 0.40 || y < 0.83 || y > 1.23 || z > 0.86 || z < -0.52) return 1.0;
  const tY = clamp((y - 0.854) / (1.200 - 0.854), 0, 1);
  const zFront = 0.790 - tY * 0.565;
  // Authentic FC3S door window rear edge leans slightly forward as it rises into the thick B-pillar hoop
  const zRear = -0.445 + tY * 0.090;
  const yBot = 0.854 + 0.016 * smoothstep(0.45, -0.45, z);
  const yTop = 1.200
    - 0.010 * Math.pow(clamp((z - 0.08) / 0.45, 0, 1), 2);
  return sdRoundRect2(
    z, y,
    (zRear + zFront) * 0.5, (yBot + yTop) * 0.5,
    Math.max(0.05, (zFront - zRear) * 0.5), Math.max(0.05, (yTop - yBot) * 0.5),
    0.018,
  );
}

function phiSideWindowPanes(x, y, z) {
  return phiSideWindows(x, y, z) + 0.014;
}

function phiFrontBumperMouth(x, y, z) {
  if (z < 1.85) return 1.0;
  return sdRoundRect2(x, y, 0, 0.278, 0.365, 0.064, 0.018);
}

// Outer lower brake/oil-cooler air-dam ducts flanking center mouth
function phiFrontOuterDucts(x, y, z) {
  if (z < 1.82 || y < 0.20 || y > 0.36) return 1.0;
  return sdRoundRect2(Math.abs(x), y, 0.568, 0.278, 0.095, 0.044, 0.012);
}

// Upper Flash-To-Pass (FTP) clear/white passing lenses above bumper rub-strip
function phiFrontFtpLamps(x, y, z) {
  if (z < 1.80 || y < 0.44 || y > 0.53) return 1.0;
  return sdRoundRect2(Math.abs(x), y, 0.578, 0.484, 0.118, 0.018, 0.006);
}

// Lower amber turn-signal lamps below bumper rub-strip
function phiFrontBumperLamps(x, y, z) {
  if (z < 1.80 || y < 0.35 || y > 0.44) return 1.0;
  return sdRoundRect2(Math.abs(x), y, 0.580, 0.398, 0.122, 0.020, 0.007);
}

function phiRearTaillampBand(x, y, z) {
  if (z > -1.80) return 1.0;
  return sdRoundRect2(x, y, 0, 0.748, 0.695, 0.070, 0.014);
}

function phiRearPlateAlcove(x, y, z) {
  if (z > -1.80) return 1.0;
  return sdRoundRect2(x, y, 0, 0.455, 0.195, 0.095, 0.012);
}

// ============================================================================
// 3. Half-Integer Symmetric Dual Surface Nets (H = 20 mm) + 4-Pass Relaxation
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

const seedHullRight = extractSDFMesh(hullSDF, projectToHull, 0.02, 45, 62, 224, 0.09, -2.24);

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
// 5. Clip Exact Openings & Assemble All Material Parts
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
  // Clean parametric uniform-winding hood cowl seam (|x| <= 0.705) & trunk leading seam (|x| <= 0.68)
  // Solved directly along hullUpSDF = 0 on the lower deck so there are ZERO flipped tris or jagged shards!
  function solveDeckSeamZ(x, isFront) {
    let lo = isFront ? 0.65 : -2.05;
    let hi = isFront ? 1.15 : -1.55;
    const yRef = isFront ? 0.85 : 0.9;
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
    const yRef = isFront ? 0.85 : 0.9;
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

  emitCleanDeckLine(0.705, true);
  emitCleanDeckLine(0.68, false);
}

emitPanelGapSeal();

let bodyTris = seedHullRight;
bodyTris = clipTriList(bodyTris, phiBottomUndertrayOpening, 0, projectToHull).outside;
const archClip = clipTriList(bodyTris, phiWheelArch, 0, projectToHull);
bodyTris = archClip.outside;

const wsOuterClip = clipTriList(bodyTris, phiWindshield, 0, projectToHull);
bodyTris = wsOuterClip.outside;
const wsGlassClip = clipTriList(wsOuterClip.inside, (x, y, z) => phiWindshield(x, y, z) + 0.018, 0, projectToHull);

const rwOuterClip = clipTriList(bodyTris, phiRearWindow, 0, projectToHull);
bodyTris = rwOuterClip.outside;
const rwGlassClip = clipTriList(rwOuterClip.inside, (x, y, z) => phiRearWindow(x, y, z) + 0.018, 0, projectToHull);

const swOuterClip = clipTriList(bodyTris, phiSideWindows, 0, projectToHull);
bodyTris = swOuterClip.outside;
const swGlassClip = clipTriList(swOuterClip.inside, phiSideWindowPanes, 0, projectToHull);

bodyTris = clipTriList(bodyTris, (x, y, z) => phiFrontBumperMouth(x, y, z) + 0.0012, 0, projectToHull).outside;
bodyTris = clipTriList(bodyTris, (x, y, z) => phiFrontOuterDucts(x, y, z) + 0.0012, 0, projectToHull).outside;
bodyTris = clipTriList(bodyTris, (x, y, z) => phiFrontFtpLamps(x, y, z) + 0.0010, 0, projectToHull).outside;
bodyTris = clipTriList(bodyTris, (x, y, z) => phiFrontBumperLamps(x, y, z) + 0.0010, 0, projectToHull).outside;
bodyTris = clipTriList(bodyTris, (x, y, z) => phiRearTaillampBand(x, y, z) + 0.0012, 0, projectToHull).outside;
bodyTris = clipTriList(bodyTris, (x, y, z) => phiRearPlateAlcove(x, y, z) + 0.0012, 0, projectToHull).outside;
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
    ([a, b, c]) => a[1] > 0.845 && b[1] > 0.845 && c[1] > 0.845 && a[2] < 1.02 && a[2] > -1.90,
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

// Precision moulded bezels & watertight inner tubs for all front/rear cutouts
emitMouldedBezelAndLens(traceHullContour(phiFrontBumperMouth, 0.0, 0.285, 2.15, 72, { rMax: 0.48 }), {
  bezelPart: parts.trimBlack,
  tubPart: parts.trimBlack,
  lensPart: null,
  symmetric: false,
  wOut: 0.0036,
  wIn: 0.0032,
  crestH: 0.0014,
  tubDepth: 0.036,
  tubShrink: 0.002,
  withBackplate: true,
});
emitMouldedBezelAndLens(traceHullContour(phiFrontOuterDucts, 0.568, 0.278, 2.12, 52, { rMax: 0.24 }), {
  bezelPart: parts.trimBlack,
  tubPart: parts.trimBlack,
  lensPart: null,
  symmetric: true,
  wOut: 0.0030,
  wIn: 0.0026,
  crestH: 0.0012,
  tubDepth: 0.028,
  tubShrink: 0.002,
  withBackplate: true,
});
emitMouldedBezelAndLens(traceHullContour(phiFrontFtpLamps, 0.578, 0.484, 2.11, 52, { rMax: 0.24 }), {
  bezelPart: parts.trimBlack,
  tubPart: parts.silver,
  lensPart: parts.clearLens,
  symmetric: true,
  wOut: 0.0030,
  wIn: 0.0025,
  crestH: 0.0012,
  lensDepth: 0.0010,
  tubDepth: 0.022,
  tubShrink: 0.002,
  withBackplate: true,
  lensRings: 3,
});
emitMouldedBezelAndLens(traceHullContour(phiFrontBumperLamps, 0.580, 0.398, 2.12, 52, { rMax: 0.24 }), {
  bezelPart: parts.trimBlack,
  tubPart: parts.trimBlack,
  lensPart: parts.clearLens,
  symmetric: true,
  wOut: 0.0032,
  wIn: 0.0026,
  crestH: 0.0012,
  lensDepth: 0.0010,
  tubDepth: 0.024,
  tubShrink: 0.002,
  withBackplate: true,
  lensRings: 3,
});
emitMouldedBezelAndLens(traceHullContour(phiRearTaillampBand, 0.0, 0.748, -2.14, 88, { rMax: 0.85 }), {
  bezelPart: parts.trimBlack,
  tubPart: parts.trimBlack,
  lensPart: parts.clearLens,
  symmetric: false,
  wOut: 0.0036,
  wIn: 0.0032,
  crestH: 0.0014,
  lensDepth: 0.0010,
  tubDepth: 0.032,
  tubShrink: 0.002,
  withBackplate: true,
  lensRings: 4,
});
emitMouldedBezelAndLens(traceHullContour(phiRearPlateAlcove, 0.0, 0.455, -2.14, 64, { rMax: 0.34 }), {
  bezelPart: parts.body,
  tubPart: parts.body,
  lensPart: null,
  symmetric: false,
  wOut: 0.0036,
  wIn: 0.0032,
  crestH: 0.0010,
  tubDepth: 0.034,
  tubShrink: 0.002,
  withBackplate: true,
});

// ============================================================================
// 6. RHD Sports Coupe Interior (Scaled to Rebuilt FC3S Fastback Cabin)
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
  cab.addFlatQuad([-0.64, 0.39, -1.62], [0.64, 0.39, -1.62], [0.64, 0.39, 0.88], [-0.64, 0.39, 0.88]);
  cab.addFlatQuad([-0.52, 1.19, 0.16], [0.52, 1.19, 0.16], [0.52, 1.19, -0.60], [-0.52, 1.19, -0.60]);

  addBox(cab, 0, 0.72, 0.62, 0.62, 0.095, 0.22);
  addBox(cab, -0.32, 0.83, 0.52, 0.15, 0.048, 0.08);
  addBox(cab, 0, 0.50, -0.06, 0.11, 0.11, 0.64);
  addBox(cab, 0, 1.14, 0.22, 0.08, 0.022, 0.020);

  const swx = -0.32, swy = 0.79, swz = 0.32;
  const SW_SEGS = 16;
  for (let i = 0; i < SW_SEGS; i++) {
    const a0 = (i / SW_SEGS) * Math.PI * 2;
    const a1 = ((i + 1) / SW_SEGS) * Math.PI * 2;
    const r0 = 0.138, r1 = 0.158;
    cab.addFlatQuad(
      [swx + Math.cos(a0) * r0, swy + Math.sin(a0) * r0, swz],
      [swx + Math.cos(a0) * r1, swy + Math.sin(a0) * r1, swz],
      [swx + Math.cos(a1) * r1, swy + Math.sin(a1) * r1, swz],
      [swx + Math.cos(a1) * r0, swy + Math.sin(a1) * r0, swz],
    );
  }
  for (const sx of [-0.32, 0.32]) {
    addBox(cab, sx, 0.49, -0.02, 0.19, 0.075, 0.22);
    addBox(cab, sx, 0.69, -0.22, 0.19, 0.16, 0.06);
    addBox(cab, sx, 0.89, -0.24, 0.115, 0.075, 0.05);
  }
  for (const s of [-1, 1]) {
    addBox(cab, s * 0.62, 0.58, -0.18, 0.038, 0.21, 0.96);
  }
  addBox(cab, 0, 0.78, -1.36, 0.56, 0.065, 0.36);
}

// ============================================================================
// 7. Conformal Pop-up Headlamp Covers, Turbo II Hood Scoop Slot, Bumper Combo Lamps
//    & Authentic FC3S Series 5 Kouki 6-Ring Circular Rear Taillamp Cluster
// ============================================================================
{
  // 7A. Hull-conformal pop-up headlamp cover shut-lines + hood parting seams
  function emitTopRibbon(ptsXZ, hw = 0.0018, off = 0.0018) {
    const tris = [];
    for (let i = 0; i < ptsXZ.length - 1; i++) {
      const [x0, z0] = ptsXZ[i], [x1, z1] = ptsXZ[i + 1];
      const dx = x1 - x0, dz = z1 - z0;
      const l = Math.hypot(dx, dz) || 1;
      const ox = (-dz / l) * hw, oz = (dx / l) * hw;
      const a = projectToLow(x0 - ox, 0.84, z0 - oz, off, 5);
      const b = projectToLow(x1 - ox, 0.84, z1 - oz, off, 5);
      const c = projectToLow(x1 + ox, 0.84, z1 + oz, off, 5);
      const d = projectToLow(x0 + ox, 0.84, z0 + oz, off, 5);
      tris.push([a, b, c], [a, c, d]);
    }
    return tris;
  }

  const popLines = [
    Array.from({ length: 7 }, (_, i) => [0.360 + (i / 6) * 0.345, 1.980]),
    Array.from({ length: 7 }, (_, i) => [0.360 + (i / 6) * 0.345, 1.685]),
    Array.from({ length: 7 }, (_, i) => [0.360, 1.685 + (i / 6) * 0.295]),
    Array.from({ length: 7 }, (_, i) => [0.705, 1.685 + (i / 6) * 0.295]),
    Array.from({ length: 14 }, (_, i) => {
      const t = i / 13;
      return [0.705 - 0.345 * Math.pow(t, 0.92), 0.875 + t * (1.685 - 0.875)];
    }),
  ];
  for (const line of popLines) {
    addSymmetricTris(parts.trimBlack, emitTopRibbon(line, 0.0018, 0.0018));
  }

  // Turbo II off-center hood intercooler intake mouth slot (driver/right side, crisp leading-edge opening)
  {
    const COLS = 8;
    for (let i = 0; i < COLS; i++) {
      const x0 = -0.215 + (i / COLS) * 0.290;
      const x1 = -0.215 + ((i + 1) / COLS) * 0.290;
      const a = projectToHull(x0, 0.84, 1.565, 0.0022, 5);
      const b = projectToHull(x1, 0.84, 1.565, 0.0022, 5);
      const c = projectToHull(x1, 0.84, 1.605, 0.0012, 5);
      const d = projectToHull(x0, 0.84, 1.605, 0.0012, 5);
      parts.trimBlack.addQuadVerts(a, b, c, d);
    }
  }

  // 7B. Front Bumper Cooling Mouth Vanes + Crisp Wraparound Front Bumper Rub-Strip Seam (y = 0.440)
  {
    const zMouth = solveHullZ(0, 0.278, true) - 0.018;
    parts.trimBlack.addFlatQuad([-0.352, 0.274, zMouth], [0.352, 0.274, zMouth], [0.352, 0.283, zMouth], [-0.352, 0.283, zMouth]);
    for (const vx of [-0.19, 0.0, 0.19]) {
      parts.trimBlack.addFlatQuad([vx - 0.004, 0.218, zMouth], [vx + 0.004, 0.218, zMouth], [vx + 0.004, 0.336, zMouth], [vx - 0.004, 0.336, zMouth]);
    }
    const fRubTris = [];
    const N_RUB = 36;
    for (let i = 0; i < N_RUB; i++) {
      const t0 = i / N_RUB, t1 = (i + 1) / N_RUB;
      const ang0 = t0 * (Math.PI * 0.49), ang1 = t1 * (Math.PI * 0.49);
      const sx0 = Math.sin(ang0) * 0.83, sz0 = 1.64 + Math.cos(ang0) * 0.52;
      const sx1 = Math.sin(ang1) * 0.83, sz1 = 1.64 + Math.cos(ang1) * 0.52;
      const y0 = 0.440 + 0.045 * Math.pow(Math.sin(ang0), 3.0);
      const y1 = 0.440 + 0.045 * Math.pow(Math.sin(ang1), 3.0);
      const a = projectToHull(sx0, y0 - 0.0020, sz0, 0.0022, 5);
      const b = projectToHull(sx0, y0 + 0.0020, sz0, 0.0022, 5);
      const c = projectToHull(sx1, y1 + 0.0020, sz1, 0.0022, 5);
      const d = projectToHull(sx1, y1 - 0.0020, sz1, 0.0022, 5);
      fRubTris.push([a, d, c], [a, c, b]);
    }
    addSymmetricTris(parts.trimBlack, fRubTris);
  }

  // 7C. Authentic Two-Tier FC3S Front Bumper Lamps:
  //     Upper Tier = Clear/White Flash-To-Pass (FTP) Lenses | Lower Tier = Amber Turn Signals
  {
    const fPt = (x, y, depth) => [x, y, solveHullZ(x, y, true) - depth, 0, 0, 1];
    const ftpTris = [], ambTris = [];
    for (let ix = 0; ix < 6; ix++) {
      const fx0 = 0.468 + (ix / 6) * (0.688 - 0.468);
      const fx1 = 0.468 + ((ix + 1) / 6) * (0.688 - 0.468);
      ftpTris.push(
        [fPt(fx0, 0.471, 0.006), fPt(fx1, 0.471, 0.006), fPt(fx1, 0.497, 0.006)],
        [fPt(fx0, 0.471, 0.006), fPt(fx1, 0.497, 0.006), fPt(fx0, 0.497, 0.006)],
      );
      const ax0 = 0.466 + (ix / 6) * (0.694 - 0.466);
      const ax1 = 0.466 + ((ix + 1) / 6) * (0.694 - 0.466);
      ambTris.push(
        [fPt(ax0, 0.384, 0.007), fPt(ax1, 0.384, 0.007), fPt(ax1, 0.412, 0.007)],
        [fPt(ax0, 0.384, 0.007), fPt(ax1, 0.412, 0.007), fPt(ax0, 0.412, 0.007)],
      );
    }
    addSymmetricTris(parts.headlamp, ftpTris);
    addSymmetricTris(parts.amber, ambTris);
  }

  // 7D. Iconic FC3S Series 5 (Kouki) Smoked 6-Circle Taillamp Band (3 Round Optics per Side + Reverse + Center Garnish)
  {
    const rPt = (x, y, dz) => [x, y, solveHullZ(x, clamp(y, 0.685, 0.810), false) + dz, 0, 0, -1];
    const SEGS = 28;
    const rubyTris = [], ambTris = [], revTris = [];

    for (const [cx, isAmber] of [[0.355, true], [0.485, false], [0.612, false]]) {
      const cy = 0.752, rx = 0.052, ry = 0.044;
      const target = isAmber ? ambTris : rubyTris;
      const cPt = rPt(cx, cy, 0.007);
      for (let i = 0; i < SEGS; i++) {
        const a0 = (i / SEGS) * Math.PI * 2, a1 = ((i + 1) / SEGS) * Math.PI * 2;
        const pO0 = rPt(cx + Math.cos(a0) * rx, cy + Math.sin(a0) * ry, 0.009);
        const pO1 = rPt(cx + Math.cos(a1) * rx, cy + Math.sin(a1) * ry, 0.009);
        const pI0 = rPt(cx + Math.cos(a0) * (rx * 0.62), cy + Math.sin(a0) * (ry * 0.62), 0.0055);
        const pI1 = rPt(cx + Math.cos(a1) * (rx * 0.62), cy + Math.sin(a1) * (ry * 0.62), 0.0055);
        target.push([pI0, pO0, pO1], [pI0, pO1, pI1], [cPt, pI0, pI1]);
      }
    }
    // Inner rectangular white reverse lamps flanking center RX-7 garnish (x = 0.215..0.285)
    for (let ix = 0; ix < 2; ix++) {
      const x0 = 0.215 + ix * 0.035, x1 = x0 + 0.035;
      revTris.push(
        [rPt(x0, 0.768, 0.007), rPt(x0, 0.728, 0.007), rPt(x1, 0.728, 0.007)],
        [rPt(x0, 0.768, 0.007), rPt(x1, 0.728, 0.007), rPt(x1, 0.768, 0.007)],
      );
    }
    addSymmetricTris(parts.taillamp, rubyTris);
    addSymmetricTris(parts.amber, ambTris);
    addSymmetricTris(parts.silver, revTris);
  }
}

// ============================================================================
// 8. FC3S Rear Wing, Sculpted Aero Mirrors, Coupe Door Seams, Wipers & Dual Exhausts
// ============================================================================
{
  // Sculpted FC3S Series 5 Turbo II swept airfoil rear wing with wraparound endplates
  {
    const wingTrisR = [];
    const SLICES = 14, PROF_N = 14;
    const xMax = 0.722;
    const bladeRings = [];
    for (let ix = 0; ix <= SLICES; ix++) {
      const u = ix / SLICES;
      const x = u * xMax;
      const tipDrop = 0.012 * Math.pow(u, 2.2);
      const sweepZ = 0.024 * Math.pow(u, 1.7);
      const zLead = -1.915 + sweepZ;
      const zTrail = -2.125 + sweepZ * 0.35;
      const yLead = 0.922 - tipDrop;
      const yTrail = 0.946 - tipDrop;
      const ring = [];
      for (let ip = 0; ip < PROF_N; ip++) {
        const th = (ip / PROF_N) * Math.PI * 2;
        const s = 0.5 * (1 - Math.cos(th));
        const isUpper = th <= Math.PI;
        const camber = 0.005 * Math.sin(s * Math.PI);
        const halfT = 0.011 * Math.sin(Math.pow(s, 0.72) * Math.PI) + 0.0020;
        const z = zTrail + s * (zLead - zTrail);
        const yMid = yTrail + s * (yLead - yTrail) + camber;
        const y = yMid + (isUpper ? halfT : -halfT);
        const ny = isUpper ? 0.94 : -0.94;
        const nz = s > 0.88 ? 0.75 : (s < 0.12 ? -0.75 : (isUpper ? 0.15 : -0.10));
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
    // Swept outer endplate stanchion conforming down to rear deck
    const LEG_LAYERS = 8, LEG_PROF = 12;
    const legRings = [];
    for (let il = 0; il <= LEG_LAYERS; il++) {
      const v = il / LEG_LAYERS;
      const sv = smoothstep(0, 1, v);
      const y = 0.858 + v * (0.932 - 0.858);
      const zFront = -1.785 - 0.115 * Math.pow(v, 1.1);
      const zBack = -2.095 - 0.025 * Math.pow(v, 0.9);
      const xCenter = 0.718 - 0.010 * sv;
      const halfW = 0.020 - 0.005 * sv;
      const ring = [];
      for (let ip = 0; ip < LEG_PROF; ip++) {
        const th = (ip / LEG_PROF) * Math.PI * 2;
        const ct = Math.cos(th), st = Math.sin(th);
        const z = (zFront + zBack) * 0.5 + ct * (zFront - zBack) * 0.5;
        const x = xCenter + Math.pow(Math.max(0.10, Math.abs(st)), 0.75) * Math.sign(st || 1) * halfW;
        ring.push([x, y, z, st, v > 0.85 ? 0.45 : 0.10, ct * 0.30]);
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
    const topC = [0.708, 0.938, -2.01, 0.2, 1, 0];
    for (let ip = 0; ip < LEG_PROF; ip++) {
      wingTrisR.push([topC, topRing[(ip + 1) % LEG_PROF], topRing[ip]]);
    }
    addSymmetricTris(parts.body, wingTrisR);
    // Slim inner support posts
    for (const s of [-1, 1]) {
      addBox(parts.body, s * 0.285, 0.892, -2.005, 0.016, 0.032, 0.048);
    }
  }

  // Sculpted rounded aero side mirrors mounted at front door window corner
  {
    const mcx = 0.858, mcy = 0.888, mcz = 0.675;
    const rx = 0.068, ry = 0.044, rz = 0.054;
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
      if (pz < -0.022) pz = -0.022;
      const rot = -0.22;
      const rx1 = px * Math.cos(rot) + pz * Math.sin(rot);
      const rz1 = -px * Math.sin(rot) + pz * Math.cos(rot);
      const nx = cp * ct * Math.cos(rot) + cp * st * Math.sin(rot);
      const ny = sp;
      const nz = pz <= -0.0219 ? -1.0 : (-cp * ct * Math.sin(rot) + cp * st * Math.cos(rot));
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
    const s0 = [[0.762, 0.854, 0.655], [0.750, 0.854, 0.755], [0.750, 0.890, 0.712], [0.762, 0.882, 0.655]];
    const s1 = [[0.814, 0.868, 0.655], [0.814, 0.868, 0.700], [0.814, 0.892, 0.700], [0.814, 0.892, 0.655]];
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

  // Coupe door shut-lines (aligned with rebuilt A-pillar base z=0.79 & B-pillar z=-0.44), side molding & handles
  const X_SIDE_SEED = 0.83;
  function emitSideRibbon(zPts, yPts, halfThick, isVertical, off = 0.0018) {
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
  const yDoorF = Array.from({ length: 12 }, (_, i) => 0.222 + (i / 11) * (0.846 - 0.222));
  const yDoorR = Array.from({ length: 12 }, (_, i) => 0.222 + (i / 11) * (0.866 - 0.222));
  addSymmetricTris(parts.trimBlack, emitSideRibbon(yDoorF.map((y) => 0.795 - 0.012 * Math.sin(((y - 0.222) / 0.624) * Math.PI)), yDoorF, 0.0015, true));
  addSymmetricTris(parts.trimBlack, emitSideRibbon(yDoorR.map((y) => -0.452 + 0.004 * ((y - 0.222) / 0.644)), yDoorR, 0.0016, true));
  const zSill = Array.from({ length: 14 }, (_, i) => -0.82 + (i / 13) * (0.82 - (-0.82)));
  addSymmetricTris(parts.trimBlack, emitSideRibbon(zSill, zSill.map(() => 0.222), 0.0016, false));
  addSymmetricTris(parts.trimBlack, emitSideRibbon(zSill, zSill.map(() => 0.485), 0.0045, false, 0.0024));

  {
    const z0 = -0.415, z1 = -0.265, y0 = 0.768, y1 = 0.805;
    const bezel = [
      projectToHull(X_SIDE_SEED, y0, z0, 0.0018, 5),
      projectToHull(X_SIDE_SEED, y0, z1, 0.0018, 5),
      projectToHull(X_SIDE_SEED, y1, z1, 0.0018, 5),
      projectToHull(X_SIDE_SEED, y1, z0, 0.0018, 5),
    ];
    addSymmetricTris(parts.trimBlack, [[bezel[0], bezel[1], bezel[2]], [bezel[0], bezel[2], bezel[3]]]);
    const bar = [
      projectToHull(X_SIDE_SEED, y0 + 0.009, z0 + 0.014, 0.0046, 5),
      projectToHull(X_SIDE_SEED, y0 + 0.009, z1 - 0.014, 0.0046, 5),
      projectToHull(X_SIDE_SEED, y1 - 0.008, z1 - 0.014, 0.0046, 5),
      projectToHull(X_SIDE_SEED, y1 - 0.008, z0 + 0.014, 0.0046, 5),
    ];
    addSymmetricTris(parts.body, [[bar[0], bar[1], bar[2]], [bar[0], bar[2], bar[3]]]);
  }

  // Dual exhaust tips
  for (const ex of [-0.46, 0.46]) {
    const segs = 16;
    const rOut = 0.034, rIn = 0.028, z0 = -2.06, z1 = -2.145;
    for (let i = 0; i < segs; i++) {
      const a0 = (i / segs) * Math.PI * 2;
      const a1 = ((i + 1) / segs) * Math.PI * 2;
      const p0 = [ex + Math.cos(a0) * rOut, 0.20 + Math.sin(a0) * rOut, z0];
      const p1 = [ex + Math.cos(a1) * rOut, 0.20 + Math.sin(a1) * rOut, z0];
      const p2 = [ex + Math.cos(a1) * rOut, 0.20 + Math.sin(a1) * rOut, z1];
      const p3 = [ex + Math.cos(a0) * rOut, 0.20 + Math.sin(a0) * rOut, z1];
      parts.silver.addFlatQuad(p0, p1, p2, p3);
      const q0 = [ex + Math.cos(a0) * rIn, 0.20 + Math.sin(a0) * rIn, z1];
      const q1 = [ex + Math.cos(a1) * rIn, 0.20 + Math.sin(a1) * rIn, z1];
      parts.undercarriage.addFlatQuad(q0, q1, p2, p3);
    }
  }
}

// ============================================================================
// 9. Undercarriage & 4 Closed Wheel-Well Liners
// ============================================================================
{
  const u = parts.undercarriage;
  u.addFlatQuad([-0.59, 0.168, -1.58], [0.59, 0.168, -1.58], [0.59, 0.168, 1.68], [-0.59, 0.168, 1.68]);
  const wellTrisR = [];
  for (const wz of [WHEEL_Z_R, WHEEL_Z_F]) {
    const SEGS = 36;
    const xIn = 0.56, xOut = 0.805;
    for (let i = 0; i < SEGS; i++) {
      const a0 = -0.62 + (i / SEGS) * (Math.PI + 1.24);
      const a1 = -0.62 + ((i + 1) / SEGS) * (Math.PI + 1.24);
      const z0 = wz + Math.cos(a0) * (ARCH_R + 0.004);
      const y0w = Math.max(0.145, WHEEL_Y + Math.sin(a0) * (ARCH_R + 0.004));
      const z1 = wz + Math.cos(a1) * (ARCH_R + 0.004);
      const y1w = Math.max(0.145, WHEEL_Y + Math.sin(a1) * (ARCH_R + 0.004));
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
// 10. 205/55VR16 5-Spoke FC3S Alloy Wheels + Brake Discs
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

  const HW = 0.1025;
  for (const wz of [WHEEL_Z_R, WHEEL_Z_F]) {
    addLatheX(parts.wheelTire, WHEEL_X, WHEEL_Y, wz, [
      [-HW, 0.206],
      [-HW - 0.005, 0.256],
      [-HW + 0.010, 0.296],
      [-HW + 0.026, TIRE_R],
      [HW - 0.026, TIRE_R],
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
    addLatheX(parts.wheelRim, xRimFace, WHEEL_Y, wz, [
      [-0.004, 0.086],
      [0.003, 0.072],
      [0.004, 0.040],
      [-0.002, 0.035],
      [0.002, 0.032],
      [0.003, 0.0005],
    ], 25);

    const spokeTris = [];
    for (let s = 0; s < 5; s++) {
      const baseA = (s / 5) * Math.PI * 2 - Math.PI * 0.5;
      const RAD_STEPS = 4;
      const ringPts = [];
      for (let ir = 0; ir <= RAD_STEPS; ir++) {
        const t = ir / RAD_STEPS;
        const r = 0.076 + t * (0.188 - 0.076);
        const da = 0.145 + 0.12 * Math.pow(1 - t, 2.2) + 0.03 * Math.pow(t, 3.0);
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
        spokeTris.push([A.L, B.L, B.C], [A.L, B.C, A.C], [A.C, B.C, B.R], [A.C, B.R, A.R]);
      }
    }
    addSymmetricTris(parts.wheelRim, spokeTris);
  }
}

// ============================================================================
// 11. JDM Front & Rear License Plates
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
  emitPlate(0.0, 0.365, 2.130, 2.155, false);
  emitPlate(0.0, 0.455, -2.120, -2.134, true);
}

// ============================================================================
// 12. Write Multi-Material Clean GLB
// ============================================================================
const doc = new Document();
const buffer = doc.createBuffer();
const scene = doc.createScene('MazdaRX7FC3SCAD');

const matConfigs = {
  body:          { color: [0.88, 0.89, 0.90, 1], roughness: 0.22, metallic: 0.25 },
  glass:         { color: [0.09, 0.12, 0.16, 0.52], roughness: 0.06, metallic: 0.10, alphaMode: 'BLEND' },
  trimBlack:     { color: [0.08, 0.09, 0.10, 1], roughness: 0.42, metallic: 0.06 },
  undercarriage: { color: [0.05, 0.05, 0.06, 1], roughness: 0.88, metallic: 0.00 },
  wheelTire:     { color: [0.10, 0.10, 0.11, 1], roughness: 0.86, metallic: 0.00 },
  wheelRim:      { color: [0.68, 0.70, 0.73, 1], roughness: 0.22, metallic: 0.82 },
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

const outGlb = path.join(REPO, 'model_viewer/assets/vehicles/mazda_rx7_fc3s_clean.glb');
const glbBytes = await io.writeBinary(doc);
fs.writeFileSync(outGlb, glbBytes);
console.log(`Wrote ${outGlb}: ${(glbBytes.byteLength / 1024).toFixed(1)} KB (${totalVerts} verts, ${totalTris} tris)`);
