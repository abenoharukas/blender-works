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
// 1. Authentic 1:1 Mazda Savanna RX-7 Turbo II / GT-X (FC3S Series 5, 1989-1991)
//    Calibrated 1:1 to Official 1989 FC3S 4-View Orthographic Blueprint:
//      - Overall Length : 4,315 mm (z in [-2.1575, +2.1575])
//      - Overall Width  : 1,690 mm excluding mirrors (halfW = 0.845 m at box flares)
//      - Overall Height : 1,270 mm (roof crown y = 1.270 m)
//      - Wheelbase      : 2,430 mm (WHEEL_Z_F = +1.198 m [960 mm F-overhang],
//                                   WHEEL_Z_R = -1.232 m [925 mm R-overhang])
//      - Track          : 1,450 mm (WHEEL_X = +-0.725 m)
//      - Tires          : 205/55VR16 (TIRE_R = 0.316 m, ARCH_R = 0.338 m)
// ============================================================================
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const lerp = (a, b, t) => a + (b - a) * t;
const smoothstep = (e0, e1, x) => {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};

const WHEEL_Z_F = 1.198;
const WHEEL_Z_R = -1.232;
const WHEEL_X = 0.725;
const TIRE_R = 0.316;
const WHEEL_Y = TIRE_R;
const ARCH_R = 0.338;

// Pop-up headlight bay coordinates, curved nose-header parting line `zHeaderAt(x)`,
// and parallel curved hood-rear / windshield-base parting lines matching Official 1989 FC3S Top Blueprint!
const POP_X0 = 0.362, POP_X1 = 0.674;
const POP_Z0 = 1.665;
const zHeaderAt = (x) => 1.988 - 0.044 * Math.pow(clamp(Math.abs(x) / 0.75, 0, 1), 2.1);
const zHoodRearAt = (x) => 0.855 - 0.080 * Math.pow(clamp(Math.abs(x) / 0.674, 0, 1), 2.0);
const zWsBaseAt = (x) => 0.816 - 0.082 * Math.pow(clamp(Math.abs(x) / 0.678, 0, 1), 2.0);
const yWsBaseEdgeAt = (x) => 0.8125 + 0.0110 * (1.0 - Math.pow(clamp(Math.abs(x) / 0.678, 0, 1), 2.0));

// Shared wrap-around convex A-pillar / cantrail cross-section (zero propeller twist, exact match at fender-to-pillar foot!)
function evalArchCrossSection(Pin, Pout, u, wrapWeight = 1.0) {
  const uX = lerp(u, 1.0 - Math.pow(1.0 - u, 1.35), wrapWeight);
  const uZ = lerp(u, Math.pow(u, 1.35), wrapWeight);
  const x = lerp(Pin[0], Pout[0], uX);
  const z = lerp(Pin[2], Pout[2], uZ);
  const crownAmp = lerp(0.0004, 0.0024, wrapWeight);
  const y = lerp(Pin[1], Pout[1], u) + crownAmp * Math.sin(u * Math.PI);
  return [x, y, z];
}

// Master longitudinal beltline height yBelt(z) calibrated 1:1 to 1989 FC3S Side Blueprint:
function yBeltAt(z) {
  if (z >= 0.765) {
    const t = clamp((z - 0.765) / (1.988 - 0.765), 0, 1);
    return 0.810 - 0.082 * t - 0.166 * Math.pow(t, 1.95);
  }
  if (z >= -1.300) {
    const t = (0.765 - z) / (0.765 - (-1.300));
    return 0.810 + 0.056 * Math.pow(t, 0.90);
  }
  const t = clamp((-1.300 - z) / (-1.300 - (-2.080)), 0, 1);
  return 0.866 - 0.008 * Math.pow(t, 1.35);
}

// Plan-view mid-body half-width at rub-strip apex (0.826 m mid-door -> 0.846 m over box-flare arches + rub-strip = 1,692 mm!)
function xBaseAt(z) {
  const noseTaper = 0.054 * Math.pow(clamp((z - WHEEL_Z_F) / 0.82, 0, 1), 1.75);
  const tailTaper = 0.046 * Math.pow(clamp((WHEEL_Z_R - z) / 0.82, 0, 1), 1.75);
  return 0.826 - noseTaper - tailTaper;
}

// Smooth G^1 outer front-fender crown drop ahead of A-pillar foot (z > 0.695) so the fender top crown
// slopes continuously from the hood shutline directly into the inward-canted upper fender shoulder!
function crownDropAt(z) {
  if (z <= 0.695) return 0.0;
  const rampIn = smoothstep(0.695, 0.960, z);
  const noseTaper = 1.0 - 0.36 * smoothstep(1.480, 1.960, z);
  return 0.023 * rampIn * noseTaper;
}
function yFenderSeamAt(z) {
  return yBeltAt(z) - crownDropAt(z);
}

// Authentic 1:1 1989 Front & Rear Blueprint Longitudinal Waist / Shoulder Crease yWaist(z):
//   Below yWaist(z), the body flank rises almost vertically; at yWaist(z), a crisp R~14 mm longitudinal
//   character crease bends the upper shoulder strongly inward (~30-35 deg tumblehome chamfer) up to yFenderSeam(z)!
const WAIST_FRAC = 0.64;
function yWaistAt(z) {
  return lerp(0.462, yFenderSeamAt(z), WAIST_FRAC);
}

function shoulderInwardAt(z) {
  const frontFade = Math.pow(clamp((z - 0.82) / (1.98 - 0.82), 0, 1), 1.45);
  return lerp(0.068, 0.042, frontFade);
}

// Plan-view window-sill inner base half-width (exact beltline/fender-seam top edge of outer body panels)
function xSillAt(z) {
  return xBaseAt(z) - 0.008 - shoulderInwardAt(z);
}

// Authentic FC3S Porsche-944-style box-flare fender blister (+15 mm -> 0.826 + 0.015 + 0.0054 = 0.846 m):
// Full below the waist crease, tapering smoothly across the inward-canted upper shoulder to 0 at yFenderSeam(z)!
function boxFlareAt(z, y) {
  const yB = yFenderSeamAt(z);
  const spanF = z <= WHEEL_Z_F
    ? Math.exp(-Math.pow((WHEEL_Z_F - z) / 0.48, 2.0))
    : Math.max(0.0, 1.0 - 0.80 * Math.pow(clamp((z - WHEEL_Z_F) / 0.82, 0, 1), 1.75));
  const spanR = z >= WHEEL_Z_R
    ? Math.exp(-Math.pow((z - WHEEL_Z_R) / 0.52, 2.0))
    : Math.max(0.0, 1.0 - 0.78 * Math.pow(clamp((WHEEL_Z_R - z) / 0.82, 0, 1), 1.75));
  const uUp = clamp((y - 0.462) / Math.max(0.05, yB - 0.462), 0, 1);
  const topBevel = 1.0 - Math.pow(clamp((uUp - 0.58) / 0.42, 0, 1), 1.65);
  const lowFade = smoothstep(0.16, 0.26, y);
  return (0.015 * spanF + 0.015 * spanR) * lowFade * topBevel;
}

const _waistRawFold = (uu) => {
  const d = (uu - WAIST_FRAC) / 0.045;
  return 0.5 * (d + Math.hypot(d, 1.0));
};
const _WAIST_F0 = _waistRawFold(0.0);
const _WAIST_F1 = _waistRawFold(1.0);

// Strictly Convex Class-A Bodyside Cross-Section xSide(z, y) with 1989 Blueprint Inward-Canted Waist Crease:
//   - Rub-strip (y in [0.425, 0.461]) -> Waist Crease yWaist(z): taut, nearly vertical lower/mid flank (-8 mm).
//   - Waist Crease yWaist(z) -> Seam yFenderSeam(z): crisp R~14 mm shoulder crease + ~30-35 deg inward-canted plane!
//   - At y = yFenderSeamAt(z): evalSideX(z, yFenderSeamAt(z), false) === xSillAt(z) to 0.0000 mm identically!
function evalSideX(z, y, includeRubStrip = true) {
  const yB = yFenderSeamAt(z);
  const base = xBaseAt(z);
  const flare = boxFlareAt(z, y);

  const spanUp = Math.max(0.05, yB - 0.462);
  const uUp = clamp((y - 0.462) / spanUp, 0, 1);
  const lowerTaper = -0.008 * uUp;
  const foldNorm = (_waistRawFold(uUp) - _WAIST_F0) / (_WAIST_F1 - _WAIST_F0);
  const shoulderChamfer = -shoulderInwardAt(z) * foldNorm;

  const tLow = clamp((0.426 - y) / (0.426 - 0.220), 0, 1);
  const lowTuck = -0.028 * Math.pow(tLow, 1.45);

  let rub = 0;
  if (includeRubStrip && yB > 0.480) {
    rub = 0.0054 * smoothstep(0.4250, 0.4315, y) * (1.0 - smoothstep(0.4545, 0.4610, y));
  }

  return base + flare + lowerTaper + shoulderChamfer + lowTuck + rub;
}

function evalSideNormal(z, y, rubMask = 1.0) {
  const sampleX = (zz, yy) => {
    const x0 = evalSideX(zz, yy, false);
    const x1 = evalSideX(zz, yy, true);
    return lerp(x0, x1, rubMask);
  };
  const dz = 0.0020;
  const yB = yFenderSeamAt(z);
  const yLo = Math.max(0.160, y - 0.0016);
  const yHi = Math.min(yB, y + 0.0016);
  const dxdz = (sampleX(z + dz, y) - sampleX(z - dz, y)) / (2 * dz);
  const dxdy = yHi > yLo + 1e-5 ? (sampleX(z, yHi) - sampleX(z, yLo)) / (yHi - yLo) : 0;
  const nl = Math.hypot(1.0, -dxdy, -dxdz) || 1;
  return [1.0 / nl, -dxdy / nl, -dxdz / nl];
}

// ============================================================================
// 2. Analytic World-Space Static Ambient Occlusion (`COLOR_0`)
// ============================================================================
function computeWorldAO(x, y, z, nx, ny, nz, mult = 1.0) {
  const ax = Math.abs(x);
  const hFactor = lerp(0.56, 1.0, smoothstep(0.14, 0.36, y));
  const downFactor = lerp(1.0, 0.78, clamp(-ny, 0, 1) * smoothstep(0.48, 0.16, y));

  const dF = Math.hypot(z - WHEEL_Z_F, y - WHEEL_Y);
  const dR = Math.hypot(z - WHEEL_Z_R, y - WHEEL_Y);
  const dArch = Math.min(dF, dR);
  let archAO = 1.0;
  if (dArch < ARCH_R + 0.028 && ax > 0.50) {
    const inward = smoothstep(0.83, 0.58, ax);
    const radial = smoothstep(ARCH_R + 0.028, ARCH_R - 0.04, dArch);
    archAO = lerp(1.0, 0.36, inward * radial);
  }

  let wingAO = 1.0;
  if (z < -1.82 && z > -2.10 && y > 0.84 && y < 0.91 && ax < 0.72) {
    wingAO = lerp(1.0, 0.84, smoothstep(0.84, 0.875, y) * (1 - smoothstep(0.89, 0.915, y)));
  }

  return clamp(hFactor * downFactor * archAO * wingAO * mult, 0.20, 1.0);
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

function emitRolledEdgeFlange(part, edgeVerts, dx, dy, dz, { symmetric = true, aoOuter = 0.72, aoInner = 0.25, flip = false } = {}) {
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

function buildLatheZTris(cx, cy, cz, profile, { segs = 22, aoMult = 1.0 } = {}) {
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
// 4. Articulated Scene Graph Part Containers (`Chassis`, `Headlight_L/R`, `Wheel_FL/FR/RL/RR`)
// ============================================================================
function createPartGroup(origin = [0, 0, 0]) {
  return {
    origin,
    meshes: {
      body: new PartMesh('body', origin),
      glass: new PartMesh('glass', origin),
      trimBlack: new PartMesh('trimBlack', origin),
      undercarriage: new PartMesh('undercarriage', origin),
      wheelTire: new PartMesh('wheelTire', origin),
      wheelRim: new PartMesh('wheelRim', origin),
      headlamp: new PartMesh('headlamp', origin),
      taillamp: new PartMesh('taillamp', origin),
      amber: new PartMesh('amber', origin),
      silver: new PartMesh('silver', origin),
      mirrorGlass: new PartMesh('mirrorGlass', origin),
      caliperRed: new PartMesh('caliperRed', origin),
      clearLens: new PartMesh('clearLens', origin),
      smokedLens: new PartMesh('smokedLens', origin),
      plateBacking: new PartMesh('plateBacking', origin),
      plateFace: new PartMesh('plateFace', origin),
      badgeDecal: new PartMesh('badgeDecal', origin),
    },
  };
}

// Exact hood surface height yHood(x, z):
//   Authentic 13B-T Top-Mount Intercooler Hood Bulge offset to Vehicle RIGHT (-X, RHD Driver Side!)
//   per Official 1989 Mazda Savanna RX-7 Top & Front Blueprint (`x in [-0.236, +0.116]`, center `x = -0.060`)!
function evalHoodY(x, z, withTurboScoop = true) {
  const ax = Math.abs(x);
  const yBase = yBeltAt(z) + 0.015 * (1.0 - Math.pow(clamp(ax / 0.70, 0, 1), 2.0));
  if (!withTurboScoop) return yBase;

  const uX = (x - (-0.236)) / (0.116 - (-0.236));
  const uZ = (z - 0.975) / (1.515 - 0.975);
  if (uX <= 0 || uX >= 1 || uZ <= 0 || uZ >= 1.03) return yBase;
  const flankX = smoothstep(0.0, 0.14, uX) * (1.0 - smoothstep(0.86, 1.0, uX));
  const rampZ = smoothstep(0.0, 0.30, uZ) * (0.76 + 0.24 * smoothstep(0.30, 0.96, uZ)) * (1.0 - smoothstep(0.985, 1.028, uZ));
  return yBase + 0.034 * flankX * rampZ;
}

const POP_HINGE_X = (POP_X0 + POP_X1) * 0.5;
const POP_HINGE_Z = POP_Z0 + 0.004;
const POP_HINGE_Y = evalHoodY(POP_HINGE_X, POP_HINGE_Z, false);

const chassisGrp = createPartGroup([0, 0, 0]);
const parts = chassisGrp.meshes;

const headlightLGrp = createPartGroup([POP_HINGE_X, POP_HINGE_Y, POP_HINGE_Z]);
const headlightRGrp = createPartGroup([-POP_HINGE_X, POP_HINGE_Y, POP_HINGE_Z]);

const wheelGroups = {
  Wheel_FL: createPartGroup([WHEEL_X, WHEEL_Y, WHEEL_Z_F]),
  Wheel_FR: createPartGroup([-WHEEL_X, WHEEL_Y, WHEEL_Z_F]),
  Wheel_RL: createPartGroup([WHEEL_X, WHEEL_Y, WHEEL_Z_R]),
  Wheel_RR: createPartGroup([-WHEEL_X, WHEEL_Y, WHEEL_Z_R]),
};

// ============================================================================
// 5. Structured Coachwork Panel 1: Low-Slung Long Front-Midship Rotary Hood w/
//    -X Offset Turbo II Scoop + Double-Sided Cowl Wiper Trough + Twin RHD Wipers
// ============================================================================
{
  const hoodXKnots = [
    -0.674, -0.52, -0.362, -0.29, -0.240, -0.212, -0.184, -0.120,
    -0.060, 0.0, 0.064, 0.092, 0.120, 0.24, 0.362, 0.52, 0.674,
  ];
  const hoodVKnots = [
    0.0, 0.08, 0.16, 0.25, 0.36, 0.48, 0.57, 0.61, 0.64, 0.68,
    0.76, 0.84, 0.92, 1.0,
  ];
  const zHoodAt = (x, v) => {
    const zRear = zHoodRearAt(x);
    const zFront = zHeaderAt(x);
    if (v <= 0.76) return lerp(zRear, POP_Z0, v / 0.76);
    return lerp(POP_Z0, zFront, (v - 0.76) / 0.24);
  };

  const { tris: hoodTris, grid: hoodGrid } = buildStructuredPatch(
    (x, v) => {
      const z = zHoodAt(x, v);
      return [x, evalHoodY(x, z, true), z];
    },
    hoodXKnots,
    hoodVKnots,
    {
      outwardHintFn: () => [0, 1, 0],
      skipCellFn: (x0, x1, v0, v1) => {
        const xm = Math.abs((x0 + x1) * 0.5);
        const vm = (v0 + v1) * 0.5;
        return xm > 0.361 && vm > 0.76;
      },
      aoFn: () => 1.0,
    },
  );
  addSingleTris(parts.body, hoodTris);

  const NU = hoodXKnots.length - 1, NV = hoodVKnots.length - 1;
  emitRolledEdgeFlange(parts.body, Array.from({ length: NU + 1 }, (_, iu) => hoodGrid[iu][0]), 0, -0.008, -0.002, { symmetric: false });
  const izPop = hoodVKnots.indexOf(0.76);
  emitRolledEdgeFlange(parts.body, Array.from({ length: izPop + 1 }, (_, iz) => hoodGrid[NU][iz]), -0.002, -0.008, 0, { symmetric: false });
  emitRolledEdgeFlange(parts.body, Array.from({ length: izPop + 1 }, (_, iz) => hoodGrid[0][iz]), 0.002, -0.008, 0, { symmetric: false });
  const ixPopL = hoodXKnots.indexOf(-0.362), ixPopR = hoodXKnots.indexOf(0.362);
  emitRolledEdgeFlange(parts.body, Array.from({ length: ixPopR - ixPopL + 1 }, (_, k) => hoodGrid[ixPopL + k][NV]), 0, -0.010, -0.002, { symmetric: false });
  emitRolledEdgeFlange(parts.body, Array.from({ length: NV - izPop + 1 }, (_, k) => hoodGrid[ixPopR][izPop + k]), 0.001, -0.009, 0, { symmetric: false });
  emitRolledEdgeFlange(parts.body, Array.from({ length: NV - izPop + 1 }, (_, k) => hoodGrid[ixPopL][izPop + k]), -0.001, -0.009, 0, { symmetric: false });
  emitRolledEdgeFlange(parts.body, Array.from({ length: NU - ixPopR + 1 }, (_, k) => hoodGrid[ixPopR + k][izPop]), 0, -0.009, 0.001, { symmetric: false });
  emitRolledEdgeFlange(parts.body, Array.from({ length: ixPopL + 1 }, (_, k) => hoodGrid[k][izPop]), 0, -0.009, 0.001, { symmetric: false });

  // Recessed Turbo II Intercooler Hood Scoop Intake Mouth (`x in [-0.195..+0.075]`, `z = 1.504`)
  {
    const M = 10;
    const topL = [], botL = [], bkT = [], bkB = [];
    for (let i = 0; i <= M; i++) {
      const x = lerp(-0.194, 0.074, i / M);
      const yTop = evalHoodY(x, 1.480, true) - 0.002;
      const yBot = evalHoodY(x, 1.506, false) + 0.001;
      topL.push([x, yTop, 1.502]);
      botL.push([x, yBot, 1.510]);
      bkT.push([x, yTop - 0.006, 1.440]);
      bkB.push([x, yBot - 0.003, 1.440]);
    }
    for (let i = 0; i < M; i++) {
      parts.trimBlack.addFlatQuad(topL[i], topL[i + 1], bkT[i + 1], bkT[i], [0, 0], [1, 0], [1, 1], [0, 1], 0.25);
      parts.trimBlack.addFlatQuad(bkB[i], bkB[i + 1], botL[i + 1], botL[i], [0, 0], [1, 0], [1, 1], [0, 1], 0.24);
      parts.trimBlack.addFlatQuad(bkB[i], bkT[i], bkT[i + 1], bkB[i + 1], [0, 0], [1, 0], [1, 1], [0, 1], 0.18);
      const my0 = (topL[i][1] + botL[i][1]) * 0.5, my1 = (topL[i + 1][1] + botL[i + 1][1]) * 0.5;
      parts.trimBlack.addFlatQuad([topL[i][0], my0 - 0.0018, 1.496], [topL[i + 1][0], my1 - 0.0018, 1.496], [topL[i + 1][0], my1 + 0.0018, 1.496], [topL[i][0], my0 + 0.0018, 1.496], [0, 0], [1, 0], [1, 1], [0, 1], 0.35);
    }
  }

  // Uniform Curved Recessed Black Cowl Grille Trough (parallel to curved hood rear & windshield base) + Twin RHD Wipers
  {
    const { tris: cowlTris } = buildStructuredPatch(
      (u, v) => {
        const x = lerp(-0.684, 0.684, u);
        const ax = Math.abs(x);
        const zBack = zWsBaseAt(x) - 0.018;
        const zFront = ax <= 0.674
          ? zHoodRearAt(x) + 0.010
          : lerp(zHoodRearAt(0.674) + 0.010, 0.738, (ax - 0.674) / (0.684 - 0.674));
        const z = lerp(zBack, zFront, v);
        const y = yWsBaseEdgeAt(x) - 0.008;
        return [x, y, z];
      },
      16, 3,
      { outwardHintFn: () => [0, 1, 0], aoFn: () => 0.30 },
    );
    addSingleTris(parts.trimBlack, cowlTris);
    for (const [v0, v1, v2] of cowlTris) {
      parts.trimBlack.addTriVerts([v0[0], v0[1] - 0.004, v0[2], 0, -1, 0, 0, 0, 0.2], [v2[0], v2[1] - 0.004, v2[2], 0, -1, 0, 0, 0, 0.2], [v1[0], v1[1] - 0.004, v1[2], 0, -1, 0, 0, 0, 0.2]);
    }

    for (const [bx, mx, tx] of [
      [-0.46, -0.14, 0.18],
      [0.12, 0.38, 0.62],
    ]) {
      const p0 = [bx, yWsBaseEdgeAt(bx) - 0.002, zWsBaseAt(bx) + 0.018];
      const p1 = [mx, yWsBaseEdgeAt(mx) + 0.014, zWsBaseAt(mx) + 0.004];
      const p2 = [tx, yWsBaseEdgeAt(tx) + 0.025, zWsBaseAt(tx) - 0.008];
      addSingleTris(
        parts.trimBlack,
        buildSweptTubeTris([p0, p1, p2], (s) => lerp(0.0068, 0.0038, s), { radialSegs: 6, capEnds: true, aoMult: 0.56 }),
      );
    }
  }
}

// ============================================================================
// 6. Articulated Pop-up Headlights (`Headlight_L`, `Headlight_R`) & Sealed Wells
// ============================================================================
{
  const bayFloorY = 0.485;
  for (const s of [1, -1]) {
    addBox(
      parts.trimBlack,
      s * ((POP_X0 + POP_X1) * 0.5), bayFloorY, (POP_Z0 + 1.970) * 0.5,
      (POP_X1 - POP_X0) * 0.5 + 0.018, 0.006, (1.985 - POP_Z0) * 0.5 + 0.016, 0.20,
    );
    const per = [
      [POP_X0 - 0.004, POP_Z0 - 0.004],
      [POP_X1 + 0.004, POP_Z0 - 0.004],
      [POP_X1 + 0.004, zHeaderAt(POP_X1) + 0.004],
      [POP_X0 - 0.004, zHeaderAt(POP_X0) + 0.004],
    ];
    for (let i = 0; i < 4; i++) {
      const [xa, za] = per[i], [xb, zb] = per[(i + 1) % 4];
      for (let k = 0; k < 4; k++) {
        const x0 = s * lerp(xa, xb, k / 4), z0 = lerp(za, zb, k / 4);
        const x1 = s * lerp(xa, xb, (k + 1) / 4), z1 = lerp(za, zb, (k + 1) / 4);
        const y0 = evalHoodY(x0, clamp(z0, 0.665, 1.988), false) - 0.0014;
        const y1 = evalHoodY(x1, clamp(z1, 0.665, 1.988), false) - 0.0014;
        parts.trimBlack.addFlatQuad([x0, y0, z0], [x1, y1, z1], [x1, bayFloorY, z1], [x0, bayFloorY, z0], [0, 0], [1, 0], [1, 1], [0, 1], 0.20);
        parts.trimBlack.addFlatQuad([x1, y1, z1], [x0, y0, z0], [x0, bayFloorY, z0], [x1, bayFloorY, z1], [0, 0], [1, 0], [1, 1], [0, 1], 0.20);
      }
    }
  }
  {
    const { tris: baffleTris } = buildStructuredPatch(
      (u, v) => {
        const z = lerp(0.73, 1.94, v);
        const xMax = xSillAt(z) - 0.022;
        const x = lerp(-xMax, xMax, u);
        const y = Math.min(evalHoodY(x, z, false), yFenderSeamAt(z)) - 0.014;
        return [x, y, z];
      },
      6, 5,
      { outwardHintFn: () => [0, 1, 0], aoFn: () => 0.20 },
    );
    addSingleTris(parts.undercarriage, baffleTris);
  }

  for (const [sideSign, grp] of [[1, headlightLGrp], [-1, headlightRGrp]]) {
    const hParts = grp.meshes;
    const GAP = 0.0026;
    const xMin = POP_X0 + GAP, xMax = POP_X1 - GAP;
    const uK = [0, 0.06, 0.28, 0.5, 0.72, 0.94, 1];
    const vK = [0, 0.06, 0.28, 0.5, 0.72, 0.94, 1];

    const { tris: lidTris, grid: lidGrid } = buildStructuredPatch(
      (u, v) => {
        const ax = lerp(xMin, xMax, u);
        const wx = sideSign * ax;
        const zMin = POP_Z0 + GAP, zMax = zHeaderAt(ax) - GAP;
        const wz = lerp(zMin, zMax, v);
        const edge = Math.min(u, 1 - u, v, 1 - v);
        const roll = -0.0010 * Math.pow(1 - smoothstep(0, 0.07, edge), 2);
        return [wx, evalHoodY(wx, wz, false) + roll, wz];
      },
      uK, vK,
      {
        outwardHintFn: () => [0, 1, 0],
        aoFn: () => 1.0,
      },
    );
    addSingleTris(hParts.body, lidTris);

    const NU = uK.length - 1, NV = vK.length - 1;
    emitRolledEdgeFlange(hParts.body, Array.from({ length: NU + 1 }, (_, i) => lidGrid[i][0]), 0, -0.011, 0.001, { symmetric: false, aoOuter: 0.65 });
    emitRolledEdgeFlange(hParts.body, Array.from({ length: NU + 1 }, (_, i) => lidGrid[i][NV]), 0, -0.011, -0.001, { symmetric: false, aoOuter: 0.65 });
    emitRolledEdgeFlange(hParts.body, Array.from({ length: NV + 1 }, (_, i) => lidGrid[0][i]), sideSign * 0.001, -0.011, 0, { symmetric: false, aoOuter: 0.65 });
    emitRolledEdgeFlange(hParts.body, Array.from({ length: NV + 1 }, (_, i) => lidGrid[NU][i]), -sideSign * 0.001, -0.011, 0, { symmetric: false, aoOuter: 0.65 });

    const podCx = sideSign * ((xMin + xMax) * 0.5);
    const zMaxOuter = zHeaderAt(xMax) - GAP;
    const podTopY = evalHoodY(sideSign * xMax, zMaxOuter, false) - 0.012;
    const podBotY = podTopY - 0.078;
    const podZFront = zMaxOuter - 0.016, podZBack = POP_Z0 + 0.026;
    const podHX = (xMax - xMin) * 0.5 - 0.012;
    addBox(hParts.trimBlack, podCx, (podTopY + podBotY) * 0.5, (podZFront + podZBack) * 0.5, podHX, (podTopY - podBotY) * 0.5, (podZFront - podZBack) * 0.5, 0.38);
    const lx0 = podCx - podHX + 0.012, lx1 = podCx + podHX - 0.012;
    const ly0 = podBotY + 0.011, ly1 = podTopY - 0.011;
    const zR = podZFront + 0.001;
    hParts.mirrorGlass.addFlatQuad([lx0, ly0, zR], [lx1, ly0, zR], [lx1, ly1, zR], [lx0, ly1, zR], [0, 0], [1, 0], [1, 1], [0, 1], 0.90);
    hParts.headlamp.addFlatQuad([podCx - 0.024, (ly0 + ly1) * 0.5 - 0.014, zR + 0.0015], [podCx + 0.024, (ly0 + ly1) * 0.5 - 0.014, zR + 0.0015], [podCx + 0.024, (ly0 + ly1) * 0.5 + 0.014, zR + 0.0015], [podCx - 0.024, (ly0 + ly1) * 0.5 + 0.014, zR + 0.0015]);
    hParts.clearLens.addFlatQuad([lx0, ly0, zR + 0.003], [lx1, ly0, zR + 0.003], [lx1, ly1, zR + 0.003], [lx0, ly1, zR + 0.003]);
  }
}

// ============================================================================
// 7. Structured Coachwork Panel 2: Fender Top Crown + Polar-Flared Front & Rear
//    Box-Flared Fenders + Glass-Smooth Coupe Door + Turbo II Aero Rocker Skirts
// ============================================================================
const Z_SEAM_FRONT_ARCH = 1.585;
const Z_DOOR_FRONT = 0.695;
const Z_DOOR_REAR = -0.665;
const Z_SEAM_REAR_ARCH = -1.615;
const PILLAR_I_FOOT = [0.6780, yWsBaseEdgeAt(0.6780), zWsBaseAt(0.6780)];
const PILLAR_O_FOOT = [xSillAt(Z_DOOR_FRONT), yBeltAt(Z_DOOR_FRONT), Z_DOOR_FRONT];
let Z_HDR_END = 1.946;
for (let it = 0; it < 12; it++) Z_HDR_END = zHeaderAt(xSillAt(Z_HDR_END));
const X_HDR_END = xSillAt(Z_HDR_END);
const FRONT_SC = 0.68;

{
  // 7A. Front Fender Top Crown Strip + Cowl-Corner Apron meeting Wrap-Around A-Pillar Foot (`s = 0`) 1:1
  //     and sloping smoothly with G^1 normal continuity into the inward-canted upper fender shoulder!
  const Z_HOOD_CORNER = zHoodRearAt(0.674); // 0.674 m
  const crownV = [0.0, 0.026, 0.054, 0.08, 0.16, 0.28, 0.42, 0.56, 0.68, 0.74, 0.80, 0.90, 1.0];
  const crownU = [0.0, 0.34, 0.68, 1.0];
  const { tris: fCrownTris, grid: fCrownGrid } = buildStructuredPatch(
    (u, v) => {
      const archCrown = 0.0018 * Math.sin(u * Math.PI);
      let x, y, z;
      if (v < 0.08) {
        const f = v / 0.08;
        const [x0, y0, z0] = evalArchCrossSection(PILLAR_I_FOOT, PILLAR_O_FOOT, u, 1.0);
        const x1 = lerp(0.6766, xSillAt(Z_HOOD_CORNER), u);
        const z1 = Z_HOOD_CORNER;
        const y1 = lerp(evalHoodY(0.674, Z_HOOD_CORNER, false), yFenderSeamAt(Z_HOOD_CORNER), Math.pow(u, 1.42)) + archCrown;
        z = lerp(z0, z1, f);
        const fX = 0.40 * f + 0.60 * smoothstep(0.0, 1.0, f);
        x = u > 0.999 ? xSillAt(z) : lerp(x0, x1, fX);
        const ySill = yFenderSeamAt(z);
        const yBlend = lerp(y0, y1, f);
        y = u > 0.999 ? ySill : lerp(yBlend, ySill, u * u * (1.0 - Math.abs(2 * f - 1)));
      } else if (v <= 0.80) {
        const f = (v - 0.08) / (0.80 - 0.08);
        z = lerp(Z_HOOD_CORNER, POP_Z0, f);
        x = lerp(0.6766, xSillAt(z), u);
        y = lerp(evalHoodY(0.674, z, false), yFenderSeamAt(z), Math.pow(u, 1.42)) + archCrown;
      } else {
        const f = (v - 0.80) / 0.20;
        z = lerp(POP_Z0, Z_HDR_END, f);
        x = lerp(0.6766, xSillAt(z), u);
        z = lerp(POP_Z0, zHeaderAt(x), f);
        x = lerp(0.6766, xSillAt(z), u);
        y = lerp(evalHoodY(0.674, z, false), yFenderSeamAt(z), Math.pow(u, 1.42)) + archCrown;
      }
      if (u > 0.999 && v >= 0.08) {
        const [nxS, nyS, nzS] = evalSideNormal(z, y, 0.0);
        return [x, y, z, nxS, nyS, nzS];
      }
      return [x, y, z];
    },
    crownU, crownV,
    {
      outwardHintFn: () => [0.42, 1, 0],
      aoFn: () => 1.0,
    },
  );
  addSymmetricTris(parts.body, fCrownTris);
  emitRolledEdgeFlange(parts.body, Array.from({ length: crownV.length }, (_, iv) => fCrownGrid[0][iv]), -0.002, -0.011, 0);
  emitRolledEdgeFlange(parts.body, Array.from({ length: crownU.length }, (_, iu) => fCrownGrid[iu][crownV.length - 1]), 0, -0.010, -0.002);

  // 7B. Class-A Polar-to-Boundary Flared Wheel-Arch Fender Builder (with dense upper rows tracking yWaist(z)!)
  function buildPolarFlaredFender({
    wz, zFront, zRear, yMinFront, yMinRear, isRearQuarter = false,
  }) {
    const NU = 24;
    const edgeF = [0.0, 0.22, 0.44, 0.68, 0.78, 0.88, 1.0];
    const outerBoundary = [];
    for (let iu = 0; iu <= NU; iu++) {
      let zB, yB;
      if (iu <= 6) {
        const f = edgeF[iu];
        zB = zFront;
        yB = lerp(yMinFront, yFenderSeamAt(zFront), f);
      } else if (iu <= 18) {
        const f = (iu - 6) / 12;
        zB = lerp(zFront, zRear, f);
        yB = yFenderSeamAt(zB);
      } else {
        const f = 1.0 - edgeF[24 - iu];
        zB = zRear;
        yB = lerp(yFenderSeamAt(zRear), yMinRear, f);
      }
      outerBoundary.push([zB, yB]);
    }

    const thStart = Math.asin(clamp((yMinFront - WHEEL_Y) / ARCH_R, -0.65, 0.2));
    const thEnd = Math.PI - Math.asin(clamp((yMinRear - WHEEL_Y) / ARCH_R, -0.65, 0.2));
    const innerArch = [];
    for (let iu = 0; iu <= NU; iu++) {
      const f = iu / NU;
      const th = lerp(thStart, thEnd, f);
      innerArch.push([wz + Math.cos(th) * ARCH_R, WHEEL_Y + Math.sin(th) * ARCH_R, th]);
    }

    const vKnots = [0.0, 0.07, 0.17, 0.34, 0.52, 0.66, 0.77, 0.88, 1.0];
    const uKnots = Array.from({ length: NU + 1 }, (_, i) => i / NU);

    const { tris, grid } = buildStructuredPatch(
      (_u, v, iu) => {
        const [zA, yA, th] = innerArch[iu];
        const [zB, yB] = outerBoundary[iu];
        const z = lerp(zA, zB, v);
        const y = lerp(yA, yB, v);

        const xBody = evalSideX(z, y, false);
        const lipProfile = (1.0 - smoothstep(0.05, 0.22, v)) * (isRearQuarter ? 0.0095 : 0.0085);
        const x = xBody + lipProfile;

        const [nxB, nyB, nzB] = evalSideNormal(z, y, 0.0);
        const chamferSlope = smoothstep(0.04, 0.12, v) * (1.0 - smoothstep(0.14, 0.23, v));
        const nx = nxB + lipProfile * 7.5;
        const ny = nyB + Math.sin(th) * 0.24 * chamferSlope;
        const nz = nzB + Math.cos(th) * 0.24 * chamferSlope;
        const nl = Math.hypot(nx, ny, nz) || 1;
        return [x, y, z, nx / nl, ny / nl, nz / nl];
      },
      uKnots,
      vKnots,
      { aoFn: (_u, v) => lerp(0.92, 1.0, smoothstep(0, 0.06, v)) },
    );
    addSymmetricTris(parts.body, tris);

    emitRolledEdgeFlange(parts.body, Array.from({ length: NU + 1 }, (_, iu) => grid[iu][0]), -0.036, 0, 0, { aoOuter: 0.78, aoInner: 0.24 });
    emitRolledEdgeFlange(parts.body, Array.from({ length: 7 }, (_, k) => grid[k][vKnots.length - 1]), -0.012, 0, 0, { aoOuter: 0.82, aoInner: 0.24 });
    emitRolledEdgeFlange(parts.body, Array.from({ length: 7 }, (_, k) => grid[18 + k][vKnots.length - 1]), -0.012, 0, 0, { aoOuter: 0.82, aoInner: 0.24 });
  }

  buildPolarFlaredFender({ wz: WHEEL_Z_F, zFront: Z_SEAM_FRONT_ARCH, zRear: Z_DOOR_FRONT, yMinFront: 0.194, yMinRear: 0.226, isRearQuarter: false });
  buildPolarFlaredFender({ wz: WHEEL_Z_R, zFront: Z_DOOR_REAR, zRear: Z_SEAM_REAR_ARCH, yMinFront: 0.226, yMinRear: 0.210, isRearQuarter: true });

  // Unified 3D Sculpted Body-Colored Series 5 Protector Rub-Strip Builder (`y in [0.4250, 0.4610]`, `+5.4 mm` proud):
  // Identical 6-station 3D bevel cross-section & closed 3D end-chamfers across Fenders AND Coupe Door!
  function emitBodySideRubStrip(z0, z1, { taperZ0 = 0.004, taperZ1 = 0.004, midSegs = 4 } = {}) {
    const span = Math.abs(z1 - z0);
    const f0 = clamp(taperZ0 / Math.max(0.02, span), 0.01, 0.28);
    const f1 = 1.0 - clamp(taperZ1 / Math.max(0.02, span), 0.01, 0.28);
    const uKnots = [0.0, f0];
    for (let k = 1; k < midSegs; k++) uKnots.push(lerp(f0, f1, k / midSegs));
    uKnots.push(f1, 1.0);

    // [y, dhOutward, nyTilt, ao]
    const rubProf = [
      [0.4250, -0.0004, -0.78, 0.80],
      [0.4292, +0.0046, -0.58, 0.90],
      [0.4315, +0.0054, +0.03, 1.00],
      [0.4545, +0.0054, +0.05, 1.00],
      [0.4568, +0.0046, +0.62, 1.00],
      [0.4610, -0.0004, +0.78, 0.94],
    ];
    const vKnots = Array.from({ length: rubProf.length }, (_, i) => i / (rubProf.length - 1));
    const dirZ = Math.sign(z1 - z0) || 1;

    const { tris: mTris } = buildStructuredPatch(
      (u, _v, _iu, iv) => {
        const z = lerp(z0, z1, u);
        const [y, dh, nyT] = rubProf[iv];
        const d0 = Math.abs(z - z0);
        const d1 = Math.abs(z1 - z);
        const t0 = taperZ0 > 1e-4 ? smoothstep(0.0, taperZ0, d0) : 1.0;
        const t1 = taperZ1 > 1e-4 ? smoothstep(0.0, taperZ1, d1) : 1.0;
        const endTaper = Math.min(t0, t1);
        const xSkin = evalSideX(z, y, false);
        const x = xSkin + (dh > 0 ? dh * endTaper : dh);

        const [nxB, nyB, nzB] = evalSideNormal(z, y, 0.0);
        let nzCap = 0.0;
        if (d0 < taperZ0 && dh > 0) nzCap = -dirZ * (1.0 - t0) * 0.65;
        else if (d1 < taperZ1 && dh > 0) nzCap = dirZ * (1.0 - t1) * 0.65;
        const wBevel = endTaper;
        const ny = lerp(nyB, nyT, wBevel);
        const nx = nxB * Math.sqrt(Math.max(0.15, 1.0 - ny * ny - nzCap * nzCap));
        const nz = nzB + nzCap;
        const nl = Math.hypot(nx, ny, nz) || 1;
        return [x, y, z, nx / nl, ny / nl, nz / nl];
      },
      uKnots,
      vKnots,
      {
        aoFn: (_u, _v, _p, _iu, iv) => rubProf[iv][3],
      },
    );
    addSymmetricTris(parts.body, mTris);
  }

  // 4 Fender Flank 3D Rub-Strips + Matching Coupe Door 3D Rub-Strip:
  emitBodySideRubStrip(WHEEL_Z_F + ARCH_R - 0.008, Z_SEAM_FRONT_ARCH - 0.0012, { taperZ0: 0.022, taperZ1: 0.0030, midSegs: 2 });
  emitBodySideRubStrip(Z_DOOR_FRONT + 0.0024, WHEEL_Z_F - ARCH_R + 0.008, { taperZ0: 0.0035, taperZ1: 0.022, midSegs: 4 });
  emitBodySideRubStrip(Z_DOOR_REAR + 0.0032, Z_DOOR_FRONT - 0.0032, { taperZ0: 0.0038, taperZ1: 0.0038, midSegs: 7 });
  emitBodySideRubStrip(WHEEL_Z_R + ARCH_R - 0.008, Z_DOOR_REAR - 0.0024, { taperZ0: 0.022, taperZ1: 0.0035, midSegs: 3 });
  emitBodySideRubStrip(Z_SEAM_REAR_ARCH + 0.0012, WHEEL_Z_R - ARCH_R + 0.008, { taperZ0: 0.0030, taperZ1: 0.022, midSegs: 2 });

  // 7C. Pure Glass-Smooth Class-A Coupe Door Skin (`ao = 1.0` matching fenders 100%, `tY = 0.72` tracking yWaist(z)!)
  {
    const zD0 = Z_DOOR_REAR + 0.0024, zD1 = Z_DOOR_FRONT - 0.0024;
    const doorZKnots = [zD0, -0.44, -0.21, 0.02, 0.25, 0.48, zD1];
    const doorTKnots = [0.0, 0.18, 0.36, 0.54, 0.68, 0.72, 0.76, 0.88, 1.0];

    const evalDoorY = (z, tY) => {
      if (tY <= 0.36) return lerp(0.226, 0.462, tY / 0.36);
      if (tY <= 0.72) return lerp(0.462, yWaistAt(z), (tY - 0.36) / 0.36);
      return lerp(yWaistAt(z), yBeltAt(z), (tY - 0.72) / 0.28);
    };

    const { tris: doorTris, grid: doorGrid } = buildStructuredPatch(
      (z, tY) => {
        const y = evalDoorY(z, tY);
        const x = evalSideX(z, y, false);
        const [nx, ny, nz] = evalSideNormal(z, y, 0.0);
        return [x, y, z, nx, ny, nz];
      },
      doorZKnots,
      doorTKnots,
      { aoFn: () => 1.0 },
    );
    addSymmetricTris(parts.body, doorTris);

    const NUD = doorZKnots.length - 1, NVD = doorTKnots.length - 1;
    emitRolledEdgeFlange(parts.body, Array.from({ length: NVD + 1 }, (_, iv) => doorGrid[0][iv]), -0.011, 0, 0.0008, { aoOuter: 0.72, aoInner: 0.22 });
    emitRolledEdgeFlange(parts.body, Array.from({ length: NVD + 1 }, (_, iv) => doorGrid[NUD][iv]), -0.011, 0, -0.0008, { aoOuter: 0.72, aoInner: 0.22 });
    emitRolledEdgeFlange(parts.body, Array.from({ length: NUD + 1 }, (_, iu) => doorGrid[iu][0]), -0.011, -0.0008, 0, { aoOuter: 0.72, aoInner: 0.22 });

    // Conformal Flush Black Door Handle sitting parallel to the angled upper door shoulder
    {
      const { tris: hBezel } = buildStructuredPatch(
        (u, v) => {
          const z = lerp(-0.606, -0.494, u);
          const y = lerp(0.752, 0.786, v);
          const [nx, ny, nz] = evalSideNormal(z, y, 0.0);
          const x = evalSideX(z, y, false);
          return [x + nx * 0.0018, y + ny * 0.0018, z + nz * 0.0018];
        },
        2, 1,
        { outwardHintFn: () => [0.9, 0.45, 0], aoFn: () => 0.45 },
      );
      const { tris: hPull } = buildStructuredPatch(
        (u, v) => {
          const z = lerp(-0.593, -0.521, u);
          const y = lerp(0.761, 0.777, v);
          const [nx, ny, nz] = evalSideNormal(z, y, 0.0);
          const x = evalSideX(z, y, false);
          return [x + nx * 0.0046, y + ny * 0.0046, z + nz * 0.0046];
        },
        2, 1,
        { outwardHintFn: () => [0.9, 0.45, 0], aoFn: () => 0.74 },
      );
      addSymmetricTris(parts.trimBlack, hBezel);
      addSymmetricTris(parts.trimBlack, hPull);

      const [nxK, nyK] = evalSideNormal(-0.506, 0.769, 0.0);
      const xK0 = evalSideX(-0.506, 0.769, false);
      addSymmetricTris(parts.silver, buildSuperellipsoidTris({
        cx: xK0 + nxK * 0.0028, cy: 0.769 + nyK * 0.0028, cz: -0.506,
        rx: 0.0020, ry: 0.0044, rz: 0.0044,
        ex: 0.7, ey: 0.7, ez: 0.7, latSegs: 4, lonSegs: 6,
      }));
    }
  }

  // 7D. Continuous Turbo II / GT-X Body-Colored Aero Rocker Skirt (`z in [-0.902, +0.870]`, `y in [0.168, 0.225]`)
  {
    const skirtZ = [-0.902, -0.78, Z_DOOR_REAR, -0.34, 0.0, 0.36, Z_DOOR_FRONT, 0.870];
    const skirtProf = [
      [-0.044, 0.168],
      [-0.010, 0.170],
      [+0.016, 0.194],
      [+0.019, 0.216],
      [+0.012, 0.222],
      [-0.006, 0.2265],
    ];
    const { tris: skirtTris, grid: skirtGrid } = buildStructuredPatch(
      (z, _v, _iu, iv) => {
        const [dx, y] = skirtProf[iv];
        const xSillBase = evalSideX(z, 0.226, false);
        return [xSillBase + dx, y, z];
      },
      skirtZ,
      Array.from({ length: skirtProf.length }, (_, i) => i / (skirtProf.length - 1)),
      {
        outwardHintFn: (_z, _v, _p, _iu, iv) => (iv >= 4 ? [0.25, 1.0, 0] : iv <= 1 ? [0.25, -1.0, 0] : [1.0, 0.1, 0]),
        aoFn: (_z, _v, _p, _iu, iv) => (iv <= 1 ? 0.48 : iv === 5 ? 0.65 : 0.96),
      },
    );
    addSymmetricTris(parts.body, skirtTris);
    emitRolledEdgeFlange(parts.undercarriage, Array.from({ length: skirtProf.length }, (_, iv) => skirtGrid[0][iv]), -0.028, 0, 0.002, { aoOuter: 0.25, aoInner: 0.18 });
    emitRolledEdgeFlange(parts.undercarriage, Array.from({ length: skirtProf.length }, (_, iv) => skirtGrid[skirtZ.length - 1][iv]), -0.028, 0, -0.002, { aoOuter: 0.25, aoInner: 0.18, flip: true });
  }
}

// ============================================================================
// 8. Structured Coachwork Panel 3: Blueprint-Exact Shark-Nose Series 5 Front Bumper
// ============================================================================

function evalFrontPlan(s, y) {
  const sC = FRONT_SC;
  const zCorner = Z_HDR_END;
  const zSeam = Z_SEAM_FRONT_ARCH;
  const ySide = clamp(y, 0.194, yFenderSeamAt(zCorner));

  const yTopCenter = evalHoodY(0, zHeaderAt(0), false) - 0.0010;
  let zNose;
  if (y > 0.460) {
    const tU = clamp((y - 0.460) / Math.max(0.04, yTopCenter - 0.460), 0, 1);
    zNose = lerp(2.151, zHeaderAt(0), Math.pow(tU, 1.16));
  } else if (y >= 0.4250) {
    const rub = 0.0065 * smoothstep(0.4250, 0.4315, y) * (1.0 - smoothstep(0.4545, 0.4610, y));
    zNose = 2.151 + rub;
  } else if (y >= 0.352) {
    const tB = (0.426 - y) / (0.426 - 0.352);
    zNose = lerp(2.151, 2.126, Math.pow(tB, 1.3));
  } else if (y >= 0.228) {
    const tA = (0.352 - y) / (0.352 - 0.228);
    zNose = lerp(2.126, 2.032, smoothstep(0, 1, tA) * 0.65 + 0.35 * tA);
  } else {
    const lip = 0.015 * smoothstep(0.232, 0.214, y) * smoothstep(0.190, 0.200, y);
    const rollUnder = 0.022 * Math.pow(clamp((0.202 - y) / 0.014, 0, 1), 1.8);
    zNose = 2.032 + lip - rollUnder;
  }

  const cornerTuck = -0.026 * Math.pow(clamp((0.380 - y) / 0.186, 0, 1), 1.4);

  if (s >= sC) {
    const u = (s - sC) / (1.0 - sC);
    const z = lerp(zCorner, zSeam, u);
    const x = evalSideX(z, clamp(y, 0.194, yFenderSeamAt(z)), true) + cornerTuck * Math.pow(1.0 - u, 2.0);
    const dzds = (zSeam - zCorner) / (1.0 - sC);
    const dxdz = (evalSideX(z + 0.002, clamp(y, 0.194, yFenderSeamAt(z)), true) - evalSideX(z - 0.002, clamp(y, 0.194, yFenderSeamAt(z)), true)) / 0.004;
    const dxds = dxdz * dzds - 2.0 * cornerTuck * (1.0 - u) / (1.0 - sC);
    const nl = Math.hypot(dxds, dzds) || 1;
    return [x, z, -dzds / nl, dxds / nl];
  }

  const xCorner = evalSideX(zCorner, ySide, true) + cornerTuck;
  const dxdzC = (evalSideX(zCorner + 0.002, ySide, true) - evalSideX(zCorner - 0.002, ySide, true)) / 0.004;
  const dzFlank = (zSeam - zCorner) / (1.0 - sC);
  const dxFlank = dxdzC * dzFlank - 2.0 * cornerTuck / (1.0 - sC);

  const p0x = 0.0, p0z = zNose;
  const p1x = 0.68 * xCorner, p1z = zNose;
  const p3x = xCorner, p3z = zCorner;
  const p2x = p3x - (sC / 3.0) * dxFlank;
  const p2z = p3z - (sC / 3.0) * dzFlank;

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
  // C^1-continuous top seam matching hood/pop-up header (`s < 0.68`) and sloped fender crown seam (`s >= 0.68`) with ZERO branch jump!
  function evalFrontTopSeam(s) {
    if (s >= FRONT_SC) {
      const u = (s - FRONT_SC) / (1.0 - FRONT_SC);
      const zT = lerp(Z_HDR_END, Z_SEAM_FRONT_ARCH, u);
      return [xSillAt(zT), yFenderSeamAt(zT), zT];
    }
    const [xP] = evalFrontPlan(s, yFenderSeamAt(Z_HDR_END));
    const xClamped = Math.min(xP, X_HDR_END);
    const zT = zHeaderAt(xClamped);
    if (xClamped <= 0.677) {
      return [xClamped, evalHoodY(Math.min(xClamped, 0.674), zT, false) - 0.0010, zT];
    }
    const uCrown = clamp((xClamped - 0.677) / Math.max(1e-4, xSillAt(zT) - 0.677), 0, 1);
    const yIn = evalHoodY(0.674, zT, false) - 0.0005;
    const yOut = yFenderSeamAt(zT);
    const yT = lerp(yIn, yOut, Math.pow(uCrown, 1.42)) + 0.0018 * Math.sin(uCrown * Math.PI);
    return [xClamped, yT, zT];
  }

  function findFrontSForX(targetX, y) {
    if (targetX <= 1e-6) return 0.0;
    let lo = 0, hi = FRONT_SC;
    for (let it = 0; it < 18; it++) {
      const mid = (lo + hi) * 0.5;
      if (evalFrontPlan(mid, y)[0] < targetX) lo = mid; else hi = mid;
    }
    return (lo + hi) * 0.5;
  }

  // Exact X-aligned front grid columns (`u <= 0.52` -> exact world X in [0..0.638 m]) so every
  // intake & lamp opening has 100% plumb-vertical sides, level horizontal bars, and ZERO mesh distortion!
  const X_FRONT_OPEN_MAX = 0.638;
  const frontXTargets = [0.000, 0.115, 0.230, 0.334, 0.398, 0.428, 0.520, 0.588, 0.610, X_FRONT_OPEN_MAX];
  const uKnotsFront = [
    ...frontXTargets.map((xx) => (xx / X_FRONT_OPEN_MAX) * 0.52),
    0.575, 0.630, FRONT_SC, 0.750, 0.860, 1.000,
  ];
  const yBaseKnots = [
    0.194, 0.204, 0.220,
    0.238, 0.274, 0.310,
    0.346,
    0.382, 0.414,
    0.4250, 0.4282, 0.4315, 0.4545, 0.4578, 0.4610,
    0.490, 0.524,
    0.533, 0.541, 0.549, 0.556, 0.562,
  ];

  function frontSFromU(u, y) {
    const yClamped = clamp(y, 0.194, 0.524);
    if (u <= 0.520001) {
      const xT = (u / 0.52) * X_FRONT_OPEN_MAX;
      return findFrontSForX(xT, yClamped);
    }
    if (u < FRONT_SC) {
      const s638 = findFrontSForX(X_FRONT_OPEN_MAX, yClamped);
      return lerp(s638, FRONT_SC, (u - 0.52) / (FRONT_SC - 0.52));
    }
    return u;
  }

  const { tris: fBumpTris, grid: fBumpGrid } = buildStructuredPatch(
    (u, yRef) => {
      if (yRef <= 0.524) {
        const s = frontSFromU(u, yRef);
        const [x0, z0] = evalFrontPlan(s, yRef);
        if (s >= 0.74 && yRef >= 0.380) {
          const [nxS, nyS, nzS] = evalSideNormal(z0, yRef, 1.0);
          return [x0, yRef, z0, nxS, nyS, nzS];
        }
        return [x0, yRef, z0];
      }
      const sTop = frontSFromU(u, 0.524);
      const [xTop, yTop, zTop] = evalFrontTopSeam(sTop);
      const fU = (yRef - 0.524) / (0.562 - 0.524);
      const fNonLin = 1.0 - Math.pow(1.0 - fU, 1.30);
      const y = lerp(0.524, yTop, fNonLin);
      const [xPlan, zPlan] = evalFrontPlan(sTop, y);
      const wNoseHdr = smoothstep(0.65, 1.0, fNonLin) * (1.0 - smoothstep(0.62, FRONT_SC, sTop));
      const x = lerp(xPlan, xTop, wNoseHdr);
      const z = lerp(zPlan, zTop, wNoseHdr);
      if (sTop >= 0.74) {
        const [nxS, nyS, nzS] = evalSideNormal(z, y, 1.0);
        return [x, y, z, nxS, nyS, nzS];
      }
      return [x, y, z];
    },
    uKnotsFront,
    yBaseKnots,
    {
      centerSymX: true,
      outwardHintFn: (u, yRef) => {
        const s = frontSFromU(u, Math.min(0.524, yRef));
        const [, , nxH, nzH] = evalFrontPlan(s, Math.min(0.524, yRef));
        const nyH = yRef > 0.47 ? 0.55 : yRef < 0.202 ? -0.35 : -0.10;
        return [nxH, nyH, nzH];
      },
      skipCellFn: (_u0, _u1, _y0, _y1, iu, iv) => (
        (iu >= 0 && iu < 3 && iv >= 3 && iv < 5) || // Center Radiator Intake: x in [0, 0.334], y in [0.238, 0.310]
        (iu >= 5 && iu < 7 && iv >= 3 && iv < 5) || // Outer Brake Duct:       x in [0.428, 0.588], y in [0.238, 0.310]
        (iu >= 4 && iu < 9 && iv >= 7 && iv < 8) || // Turn-Signal/Fog Pocket: x in [0.398, 0.638], y in [0.382, 0.414]
        (iu >= 4 && iu < 8 && iv >= 15 && iv < 16)  // FTP Passing-Lamp Pocket:x in [0.398, 0.610], y in [0.490, 0.524]
      ),
      aoFn: () => 1.0,
    },
  );
  addSymmetricTris(parts.body, fBumpTris);
  emitRolledEdgeFlange(parts.body, Array.from({ length: yBaseKnots.length }, (_, iv) => fBumpGrid[uKnotsFront.length - 1][iv]), -0.014, 0, 0, { aoOuter: 0.82, aoInner: 0.24 });
  emitRolledEdgeFlange(parts.body, Array.from({ length: uKnotsFront.length }, (_, iu) => fBumpGrid[iu][yBaseKnots.length - 1]), 0, -0.010, -0.004, { aoOuter: 0.82, aoInner: 0.24, flip: true });

  // Extrude vertex-welded 3D rolled-lip intake ducts & lamp bezel pockets directly from `fBumpGrid`!
  function emitFrontGridPocket(iu0, iu1, iv0, iv1, {
    lipDepth = 0.0045,
    throatDepth = 0.018,
    totalDepth = 0.048,
    throatIsBody = true,
  } = {}) {
    const xMid = 0.5 * (fBumpGrid[iu0][iv0][0] + fBumpGrid[iu1][iv1][0]);
    const yMid = 0.5 * (fBumpGrid[iu0][iv0][1] + fBumpGrid[iu1][iv1][1]);
    const mkStages = (iu, iv) => {
      const g = fBumpGrid[iu][iv];
      const s = frontSFromU(uKnotsFront[iu], g[1]);
      const [, , nxH, nzH] = evalFrontPlan(s, g[1]);
      const inX = iu === 0 ? 0.0 : Math.sign(xMid - g[0]) * 0.0016;
      const inY = Math.sign(yMid - g[1]) * 0.0016;
      return [
        [g[0], g[1], g[2]],
        [g[0] + inX * 0.7 - nxH * lipDepth, g[1] + inY * 0.7, g[2] - nzH * lipDepth],
        [g[0] + inX * 1.4 - nxH * throatDepth, g[1] + inY * 1.4, g[2] - nzH * throatDepth],
        [g[0] + inX * 1.8 - nxH * totalDepth, g[1] + inY * 1.8, g[2] - nzH * totalDepth],
      ];
    };

    const emitSymmetricFlatQuad = (part, p0, p1, p2, p3, ao) => {
      part.addFlatQuad(p0, p1, p2, p3, [0, 0], [1, 0], [1, 1], [0, 1], ao);
      part.addFlatQuad([-p1[0], p1[1], p1[2]], [-p0[0], p0[1], p0[2]], [-p3[0], p3[1], p3[2]], [-p2[0], p2[1], p2[2]], [0, 0], [1, 0], [1, 1], [0, 1], ao);
    };

    const edges = [];
    for (let iu = iu0; iu < iu1; iu++) edges.push([mkStages(iu, iv0), mkStages(iu + 1, iv0)]);
    for (let iv = iv0; iv < iv1; iv++) edges.push([mkStages(iu1, iv), mkStages(iu1, iv + 1)]);
    for (let iu = iu1; iu > iu0; iu--) edges.push([mkStages(iu, iv1), mkStages(iu - 1, iv1)]);
    if (iu0 > 0) {
      for (let iv = iv1; iv > iv0; iv--) edges.push([mkStages(iu0, iv), mkStages(iu0, iv - 1)]);
    }

    for (const [A, B] of edges) {
      emitSymmetricFlatQuad(parts.body, A[0], B[0], B[1], A[1], 0.90);
      emitSymmetricFlatQuad(throatIsBody ? parts.body : parts.trimBlack, A[1], B[1], B[2], A[2], throatIsBody ? 0.62 : 0.30);
      if (totalDepth > throatDepth + 1e-4) {
        emitSymmetricFlatQuad(parts.trimBlack, A[2], B[2], B[3], A[3], 0.22);
      }
    }

    for (let iu = iu0; iu < iu1; iu++) {
      for (let iv = iv0; iv < iv1; iv++) {
        const b00 = mkStages(iu, iv)[3];
        const b10 = mkStages(iu + 1, iv)[3];
        const b11 = mkStages(iu + 1, iv + 1)[3];
        const b01 = mkStages(iu, iv + 1)[3];
        emitSymmetricFlatQuad(parts.trimBlack, b00, b10, b11, b01, 0.20);
      }
    }
  }

  // 1) Center Radiator / Intercooler Mouth (`x in [-0.334, +0.334]`, `y in [0.238, 0.310]`):
  //    Crisp 5.5 mm 3D white rolled lip -> deep matte-black duct throat & cavity behind sculpted Series 5 horizontal louvers!
  emitFrontGridPocket(0, 3, 3, 5, { lipDepth: 0.0055, throatDepth: 0.014, totalDepth: 0.056, throatIsBody: false });
  for (const ry of [0.256, 0.274, 0.292]) {
    const { tris: slatTris } = buildStructuredPatch(
      (u, v) => {
        const y = ry + lerp(-0.0028, 0.0028, v);
        const s = findFrontSForX(u * 0.331, y);
        const [x, z, nxH, nzH] = evalFrontPlan(s, y);
        const d = v === 0.5 ? 0.014 : 0.022;
        return [x - nxH * d, y, z - nzH * d];
      },
      4, [0.0, 0.5, 1.0],
      { centerSymX: true, outwardHintFn: () => [0, 0.1, 1.0], aoFn: (_u, v) => (v === 0.5 ? 0.58 : 0.28) },
    );
    addSymmetricTris(parts.trimBlack, slatTris);
  }
  for (const sSign of [1, -1]) {
    addBox(parts.trimBlack, sSign * 0.205, 0.274, 2.060, 0.0035, 0.032, 0.012, 0.32);
  }

  // 2) Outer Brake-Cooling Ducts (`x in [0.428, 0.588]`, `y in [0.238, 0.310]`)
  emitFrontGridPocket(5, 7, 3, 5, { lipDepth: 0.0055, throatDepth: 0.014, totalDepth: 0.048, throatIsBody: false });
  {
    const { tris: bSlatTris } = buildStructuredPatch(
      (u, v) => {
        const y = 0.274 + lerp(-0.0028, 0.0028, v);
        const s = findFrontSForX(lerp(0.431, 0.585, u), y);
        const [x, z, nxH, nzH] = evalFrontPlan(s, y);
        const d = v === 0.5 ? 0.013 : 0.020;
        return [x - nxH * d, y, z - nzH * d];
      },
      3, [0.0, 0.5, 1.0],
      { outwardHintFn: () => [0.25, 0.1, 0.96], aoFn: (_u, v) => (v === 0.5 ? 0.58 : 0.28) },
    );
    addSymmetricTris(parts.trimBlack, bSlatTris);
  }

  // Subtle OEM Matte-Black Lower Chin Air-Dam Edge (`y in [0.180, 0.195]`)
  const { tris: chinLipTris } = buildStructuredPatch(
    (s, v) => {
      const y = lerp(0.180, 0.195, v);
      const [x0, z0, nxH, nzH] = evalFrontPlan(s, 0.196);
      const inset = lerp(0.012, 0.001, v);
      return [x0 - nxH * inset, y, z0 - nzH * inset];
    },
    14, 2,
    {
      centerSymX: true,
      outwardHintFn: (s) => {
        const [, , nxH, nzH] = evalFrontPlan(s, 0.19);
        return [nxH, -0.35, nzH];
      },
      aoFn: (_s, v) => lerp(0.42, 0.76, v),
    },
  );
  addSymmetricTris(parts.trimBlack, chinLipTris);

  // 3) Authentic Series 5 Recessed FTP Passing Lamps (`x in [0.398..0.610]`, `y in [0.490..0.524]`, 100% full-width optic!)
  emitFrontGridPocket(4, 8, 15, 16, { lipDepth: 0.0035, throatDepth: 0.017, totalDepth: 0.017, throatIsBody: false });
  {
    const { tris: ftpRefl } = buildStructuredPatch(
      (u, v) => {
        const y = lerp(0.493, 0.521, v);
        const s = findFrontSForX(lerp(0.402, 0.606, u), y);
        const [x, z, nxH, nzH] = evalFrontPlan(s, y);
        return [x - nxH * 0.011, y, z - nzH * 0.011];
      },
      6, 2,
      { outwardHintFn: () => [0.25, 0.2, 0.95], aoFn: () => 0.96 },
    );
    const { tris: ftpLens } = buildStructuredPatch(
      (u, v) => {
        const y = lerp(0.4915, 0.5225, v);
        const s = findFrontSForX(lerp(0.400, 0.608, u), y);
        const [x, z, nxH, nzH] = evalFrontPlan(s, y);
        return [x - nxH * 0.0040, y, z - nzH * 0.0040];
      },
      6, 2,
      { outwardHintFn: () => [0.25, 0.2, 0.95] },
    );
    addSymmetricTris(parts.headlamp, ftpRefl);
    addSymmetricTris(parts.clearLens, ftpLens);
  }

  // 4) Authentic Series 5 Horizontal Front Turn-Signal + Fog Unit (`x in [0.398..0.638]`, `y in [0.382..0.414]`)
  emitFrontGridPocket(4, 9, 7, 8, { lipDepth: 0.0035, throatDepth: 0.014, totalDepth: 0.014, throatIsBody: false });
  {
    const { tris: fogWhite } = buildStructuredPatch(
      (u, v) => {
        const y = lerp(0.3845, 0.4115, v);
        const s = findFrontSForX(lerp(0.401, 0.520, u), y);
        const [x, z, nxH, nzH] = evalFrontPlan(s, y);
        return [x - nxH * 0.0075, y, z - nzH * 0.0075];
      },
      4, 2,
      { outwardHintFn: () => [0.25, 0, 0.95], aoFn: () => 0.96 },
    );
    const { tris: turnAmber } = buildStructuredPatch(
      (u, v) => {
        const y = lerp(0.3845, 0.4115, v);
        const s = findFrontSForX(lerp(0.520, 0.635, u), y);
        const [x, z, nxH, nzH] = evalFrontPlan(s, y);
        return [x - nxH * 0.0075, y, z - nzH * 0.0075];
      },
      4, 2,
      { outwardHintFn: () => [0.35, 0, 0.92], aoFn: () => 0.96 },
    );
    const { tris: turnCover } = buildStructuredPatch(
      (u, v) => {
        const y = lerp(0.3835, 0.4125, v);
        const s = findFrontSForX(lerp(0.400, 0.636, u), y);
        const [x, z, nxH, nzH] = evalFrontPlan(s, y);
        return [x - nxH * 0.0032, y, z - nzH * 0.0032];
      },
      8, 2,
      { outwardHintFn: () => [0.3, 0, 0.95] },
    );
    addSymmetricTris(parts.headlamp, fogWhite);
    addSymmetricTris(parts.amber, turnAmber);
    addSymmetricTris(parts.clearLens, turnCover);
  }

  // Crisp Rectangular Amber Side-Marker on Front Bumper Flank
  {
    const { tris: smTris } = buildStructuredPatch(
      (u, v) => {
        const y = lerp(0.433, 0.453, v);
        const s = lerp(0.95, 0.85, u);
        const [x, zP, nxH, nzH] = evalFrontPlan(s, y);
        return [x + nxH * 0.0015, y, zP + nzH * 0.0015];
      },
      3, 2,
      { outwardHintFn: () => [1, 0, 0] },
    );
    addSymmetricTris(parts.amber, smTris);
  }
}

// ============================================================================
// 9. Structured Coachwork Panel 4: Blueprint-Exact Tucked Rear Bumper &
//    Authentic Series 5 Kouki Taillight Visor
// ============================================================================
function evalRearPlan(s, y) {
  let zTail;
  if (y >= 0.808) {
    const tD = clamp((y - 0.808) / (0.860 - 0.808), 0, 1);
    zTail = lerp(-2.080, -2.058, tD);
  } else if (y >= 0.654) {
    zTail = -2.080;
  } else if (y >= 0.618) {
    const tS = smoothstep(0.654, 0.620, y);
    zTail = lerp(-2.080, -2.151, tS);
  } else if (y >= 0.460) {
    zTail = -2.151;
  } else if (y >= 0.4250) {
    const rub = 0.0065 * smoothstep(0.4250, 0.4315, y) * (1.0 - smoothstep(0.4545, 0.4610, y));
    zTail = -2.151 - rub;
  } else {
    const tL = clamp((0.4250 - y) / (0.4250 - 0.280), 0, 1);
    zTail = lerp(-2.151, -2.055, Math.pow(tL, 1.48));
  }

  const sC = 0.70;
  const zCorner = lerp(-1.885, -1.870, smoothstep(0.620, 0.654, y));
  const zSeam = Z_SEAM_REAR_ARCH;
  const ySide = clamp(y, 0.210, yBeltAt(zCorner));
  const stepProud = y < 0.652 ? 0.005 * smoothstep(0.652, 0.622, y) : 0.0;

  if (s >= sC) {
    const u = (s - sC) / (1.0 - sC);
    const z = lerp(zCorner, zSeam, u);
    const x = evalSideX(z, clamp(y, 0.210, yBeltAt(z)), true) + stepProud * Math.pow(1.0 - u, 1.8);
    const dzds = (zSeam - zCorner) / (1.0 - sC);
    const dxdz = (evalSideX(z + 0.002, clamp(y, 0.210, yBeltAt(z)), true) - evalSideX(z - 0.002, clamp(y, 0.210, yBeltAt(z)), true)) / 0.004;
    const dxds = dxdz * dzds - 1.8 * stepProud * Math.pow(Math.max(0, 1.0 - u), 0.8) / (1.0 - sC);
    const nl = Math.hypot(dxds, dzds) || 1;
    return [x, z, dzds / nl, -dxds / nl];
  }

  const xCorner = evalSideX(zCorner, ySide, true) + stepProud;
  const dxdzC = (evalSideX(zCorner + 0.002, ySide, true) - evalSideX(zCorner - 0.002, ySide, true)) / 0.004;
  const dzFlank = (zSeam - zCorner) / (1.0 - sC);
  const dxFlank = dxdzC * dzFlank - 1.8 * stepProud / (1.0 - sC);

  const p0x = 0.0, p0z = zTail;
  const p1x = 0.56 * xCorner, p1z = zTail;
  const p3x = xCorner, p3z = zCorner;
  const p2x = p3x - (sC / 3.0) * dxFlank;
  const p2z = p3z - (sC / 3.0) * dzFlank;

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
  function yRearBottomAt(s) {
    const baseBot = lerp(0.282, 0.210, smoothstep(0.56, 0.98, s));
    if (s < 0.60) {
      const [x0] = evalRearPlan(s, 0.30);
      return baseBot + 0.022 * Math.exp(-Math.pow((x0 - 0.465) / 0.058, 2));
    }
    return baseBot;
  }

  const rSKnots = [
    0.0, 0.08, 0.16, 0.24, 0.30, 0.36, 0.42, 0.48, 0.54, 0.60, 0.64, 0.68,
    0.70, 0.77, 0.88, 1.0,
  ];
  const rYRefKnots = [
    0.282, 0.310, 0.355, 0.400,
    0.4250, 0.4282, 0.4315, 0.4545, 0.4578, 0.4610,
    0.472, 0.545, 0.618, 0.636, 0.654,
    0.696, 0.718, 0.740, 0.774, 0.808, 0.834, 0.860,
  ];

  const { tris: rBumpTris } = buildStructuredPatch(
    (s, yRef) => {
      let yActual = yRef;
      if (yRef < 0.426) {
        const yBot = yRearBottomAt(s);
        yActual = lerp(yBot, 0.426, (yRef - 0.282) / (0.426 - 0.282));
      } else if (s > 0.64 && yRef > 0.808) {
        const [, zEst] = evalRearPlan(s, 0.82);
        const fT = (yRef - 0.808) / (0.860 - 0.808);
        yActual = lerp(0.808, yBeltAt(zEst), fT);
      }
      const [x, z] = evalRearPlan(s, yActual);
      if (s >= 0.96) {
        const [nxS, nyS, nzS] = evalSideNormal(z, yActual, 1.0);
        return [x, yActual, z, nxS, nyS, nzS];
      }
      return [x, yActual, z];
    },
    rSKnots,
    rYRefKnots,
    {
      centerSymX: true,
      outwardHintFn: (s, yRef) => {
        const [, , nxH, nzH] = evalRearPlan(s, yRef);
        const nyH = (yRef >= 0.618 && yRef <= 0.654) ? 0.85 : yRef > 0.808 ? 0.45 : yRef < 0.38 ? -0.40 : 0.0;
        return [nxH, nyH, nzH];
      },
      skipCellFn: (s0, s1, y0, y1) => {
        const sm = (s0 + s1) * 0.5, ym = (y0 + y1) * 0.5;
        return sm < 0.64 && ym > 0.654 && ym < 0.808;
      },
      aoFn: (_s, yRef) => {
        let ao = 1.0;
        if (Math.abs(yRef - 0.653) < 0.003) ao *= 0.86;
        if (yRef < 0.315) ao *= lerp(0.72, 1.0, (yRef - 0.282) / 0.033);
        return ao;
      },
    },
  );
  addSymmetricTris(parts.body, rBumpTris);

  {
    const seamEdge = rYRefKnots.map((yRef) => {
      let yA = yRef;
      if (yRef < 0.426) yA = lerp(yRearBottomAt(1.0), 0.426, (yRef - 0.282) / (0.426 - 0.282));
      else if (yRef > 0.808) yA = lerp(0.808, yBeltAt(Z_SEAM_REAR_ARCH), (yRef - 0.808) / (0.860 - 0.808));
      const [xx, zz] = evalRearPlan(1.0, yA);
      return [xx, yA, zz];
    });
    emitRolledEdgeFlange(parts.body, seamEdge, -0.014, 0, 0, { aoOuter: 0.82, aoInner: 0.24 });

    const jambYs = [0.654, 0.692, 0.731, 0.770, 0.808];
    const jambOuter = jambYs.map((yy) => { const [xx, zz] = evalRearPlan(0.64, yy); return [xx, yy, zz]; });
    emitRolledEdgeFlange(parts.body, jambOuter, -0.042, 0, 0.022, { aoOuter: 0.72, aoInner: 0.22, flip: true });
  }

  // Left-side (+X) Recessed Fuel Filler Door Groove on Rear Quarter (subdivided across waist crease!)
  {
    const fPts = [
      [-1.585, 0.676], [-1.460, 0.676],
      [-1.460, 0.700], [-1.460, 0.718], [-1.460, 0.736], [-1.460, 0.756],
      [-1.585, 0.756], [-1.585, 0.736], [-1.585, 0.718], [-1.585, 0.700], [-1.585, 0.676],
    ].map(([fz, fy]) => {
      const [nx, ny, nz] = evalSideNormal(fz, fy, 0.0);
      const x = evalSideX(fz, fy, false);
      return [x + nx * 0.0010, fy + ny * 0.0010, fz + nz * 0.0010];
    });
    addSingleTris(parts.trimBlack, buildSweptTubeTris(fPts, 0.0011, { radialSegs: 4, aoMult: 0.35 }));
  }

  // Tucked Dark Lower Under-Bumper Valence Return
  {
    const { tris: valTris } = buildStructuredPatch(
      (s, v) => {
        const yBot = yRearBottomAt(s);
        const y = lerp(yBot - 0.012, yBot + 0.002, v);
        const [x, z, nxH, nzH] = evalRearPlan(s, 0.285);
        const inset = lerp(0.036, 0.001, v);
        return [x - nxH * inset, y, z - nzH * inset];
      },
      16, 2,
      {
        centerSymX: true,
        outwardHintFn: (s) => {
          const [, , nxH, nzH] = evalRearPlan(s, 0.285);
          return [nxH, -0.6, nzH];
        },
        aoFn: () => 0.34,
      },
    );
    addSymmetricTris(parts.trimBlack, valTris);
  }

  function findRearSForX(targetX, y = 0.73) {
    let lo = 0, hi = 0.68;
    for (let it = 0; it < 14; it++) {
      const mid = (lo + hi) * 0.5;
      if (evalRearPlan(mid, y)[0] < targetX) lo = mid; else hi = mid;
    }
    return (lo + hi) * 0.5;
  }

  // 9C. Authentic 1989-1991 Series 5 Kouki Taillight Visor + Conformal Curved CHMSL Third Brake Light!
  {
    const { tris: tubTris } = buildStructuredPatch(
      (u, v) => {
        const s = u * 0.642;
        const y = lerp(0.653, 0.809, v);
        const [x, z, nxH, nzH] = evalRearPlan(Math.min(0.64, s), y);
        const edge = Math.min(v, 1 - v, 1 - u);
        const depth = lerp(0.0012, 0.036, smoothstep(0.0, 0.08, edge));
        return [x - nxH * depth, y, z - nzH * depth];
      },
      16, 5,
      {
        centerSymX: true,
        outwardHintFn: (u) => { const [, , nx, nz] = evalRearPlan(Math.min(0.64, u * 0.642), 0.73); return [nx, 0, nz]; },
        aoFn: () => 0.22,
      },
    );
    addSymmetricTris(parts.trimBlack, tubTris);

    for (const sSign of [1, -1]) {
      addBox(parts.trimBlack, sSign * 0.215, 0.731, -2.092, 0.006, 0.075, 0.018, 0.30);
    }

    {
      const { tris: chmslBezel } = buildStructuredPatch(
        (u, v) => {
          const s = u * 0.100;
          const y = lerp(0.832, 0.850, v);
          const [x, z, nxH, nzH] = evalRearPlan(s, y);
          return [x + nxH * 0.0014, y, z + nzH * 0.0014];
        },
        3, 1,
        { centerSymX: true, outwardHintFn: () => [0, 0.3, -0.95], aoFn: () => 0.32 },
      );
      const { tris: chmslLens } = buildStructuredPatch(
        (u, v) => {
          const s = u * 0.092;
          const y = lerp(0.835, 0.847, v);
          const [x, z, nxH, nzH] = evalRearPlan(s, y);
          return [x + nxH * 0.0024, y, z + nzH * 0.0024];
        },
        3, 1,
        { centerSymX: true, outwardHintFn: () => [0, 0.3, -0.95] },
      );
      addSymmetricTris(parts.trimBlack, chmslBezel);
      addSymmetricTris(parts.taillamp, chmslLens);
    }

    addSingleTris(parts.silver, buildLatheZTris(0.0, 0.818, -2.078, [[0.004, 0.0075], [-0.004, 0.0075], [-0.005, 0.001]], { segs: 12 }));

    const rOptPt = (x, y, depthInward, nx = 0, ny = 0, nz = -1, ao = 0.96) => {
      const s = findRearSForX(x, y);
      const [xP, zP, nxH, nzH] = evalRearPlan(s, y);
      return [xP - nxH * depthInward, y, zP - nzH * depthInward, nx, ny, nz, 0, 0, ao];
    };

    const rubyTris = [], reflTris = [], collarTris = [];
    const C_SEGS = 20;
    for (const cx of [0.418, 0.534]) {
      const cy = 0.738, rx = 0.044, ry = 0.042;
      const cApex = rOptPt(cx, cy, 0.009, 0, 0, -1, 1.0);
      const cRefl = rOptPt(cx, cy, 0.024, 0, 0, -1, 0.86);
      for (let i = 0; i < C_SEGS; i++) {
        const a0 = (i / C_SEGS) * Math.PI * 2, a1 = ((i + 1) / C_SEGS) * Math.PI * 2;
        const c0 = Math.cos(a0), s0 = Math.sin(a0), c1 = Math.cos(a1), s1 = Math.sin(a1);
        const kO0 = rOptPt(cx + c0 * (rx + 0.006), cy + s0 * (ry + 0.006), 0.006, c0 * 0.2, s0 * 0.2, -0.96, 0.28);
        const kO1 = rOptPt(cx + c1 * (rx + 0.006), cy + s1 * (ry + 0.006), 0.006, c1 * 0.2, s1 * 0.2, -0.96, 0.28);
        const kI0 = rOptPt(cx + c0 * rx, cy + s0 * ry, 0.014, -c0 * 0.5, -s0 * 0.5, -0.85, 0.34);
        const kI1 = rOptPt(cx + c1 * rx, cy + s1 * ry, 0.014, -c1 * 0.5, -s1 * 0.5, -0.85, 0.34);
        collarTris.push([kI0, kO0, kO1], [kI0, kO1, kI1]);

        const rf0 = rOptPt(cx + c0 * rx, cy + s0 * ry, 0.022, 0, 0, -1, 0.85);
        const rf1 = rOptPt(cx + c1 * rx, cy + s1 * ry, 0.022, 0, 0, -1, 0.85);
        reflTris.push([cRefl, rf0, rf1]);

        const rO0 = rOptPt(cx + c0 * rx, cy + s0 * ry, 0.008, -c0 * 0.22, -s0 * 0.22, -0.97, 0.94);
        const rO1 = rOptPt(cx + c1 * rx, cy + s1 * ry, 0.008, -c1 * 0.22, -s1 * 0.22, -0.97, 0.94);
        const rM0 = rOptPt(cx + c0 * rx * 0.56, cy + s0 * ry * 0.56, 0.013, c0 * 0.16, s0 * 0.16, -0.98, 0.99);
        const rM1 = rOptPt(cx + c1 * rx * 0.56, cy + s1 * ry * 0.56, 0.013, c1 * 0.16, s1 * 0.16, -0.98, 0.99);
        rubyTris.push([rM0, rO0, rO1], [rM0, rO1, rM1], [cApex, rM0, rM1]);
      }
    }

    const { tris: lowRedStrip } = buildStructuredPatch(
      (u, v) => {
        const y = lerp(0.665, 0.680, v);
        const s = findRearSForX(lerp(0.355, 0.595, u), y);
        const [x, z, nxH, nzH] = evalRearPlan(s, y);
        return [x - nxH * 0.007, y, z - nzH * 0.007];
      },
      6, 2,
      { outwardHintFn: () => [0.2, 0, -0.98] },
    );

    const { tris: revWhite } = buildStructuredPatch(
      (u, v) => {
        const y = lerp(0.686, 0.778, v);
        const s = findRearSForX(lerp(0.284, 0.334, u), y);
        const [x, z, nxH, nzH] = evalRearPlan(s, y);
        return [x - nxH * 0.007, y, z - nzH * 0.007];
      },
      3, 3,
      { outwardHintFn: () => [0.1, 0, -0.99] },
    );

    const { tris: cornerAmb } = buildStructuredPatch(
      (u, v) => {
        const s = lerp(0.505, 0.634, u);
        const y = lerp(0.682, 0.784, v);
        const [x, z, nxH, nzH] = evalRearPlan(s, y);
        const flute = 0.0008 * Math.sin(u * 12 * Math.PI);
        return [x - nxH * (0.007 - flute), y, z - nzH * (0.007 - flute)];
      },
      8, 3,
      { outwardHintFn: (u) => { const [, , nx, nz] = evalRearPlan(lerp(0.505, 0.634, u), 0.73); return [nx, 0, nz]; } },
    );

    const { tris: koukiLens } = buildStructuredPatch(
      (u, v) => {
        const s = lerp(0.185, 0.638, u);
        const y = lerp(0.657, 0.805, v);
        const [x, z, nxH, nzH] = evalRearPlan(s, y);
        return [x - nxH * 0.0014, y, z - nzH * 0.0014];
      },
      12, 3,
      { outwardHintFn: (u) => { const [, , nx, nz] = evalRearPlan(lerp(0.185, 0.638, u), 0.73); return [nx, 0, nz]; } },
    );

    addSymmetricTris(parts.trimBlack, collarTris);
    addSymmetricTris(parts.silver, reflTris);
    addSymmetricTris(parts.taillamp, rubyTris);
    addSymmetricTris(parts.taillamp, lowRedStrip);
    addSymmetricTris(parts.headlamp, revWhite);
    addSymmetricTris(parts.amber, cornerAmb);
    addSymmetricTris(parts.smokedLens, koukiLens);
  }

  // 9D. Twin Stainless-Steel Muffler Canisters & Rolled-Lip 84 mm Tailpipes
  for (const ex of [-0.465, 0.465]) {
    const ey = 0.242;
    addSingleTris(parts.silver, buildSuperellipsoidTris({
      cx: ex, cy: ey + 0.018, cz: -1.88, rx: 0.086, ry: 0.052, rz: 0.120, ex: 0.6, ey: 0.6, ez: 0.35, latSegs: 6, lonSegs: 10, aoMult: 0.66,
    }));
    addSingleTris(parts.silver, buildLatheZTris(ex, ey, 0, [
      [-1.98, 0.039, 0.62],
      [-2.126, 0.042, 0.95],
      [-2.133, 0.040, 1.00],
      [-2.133, 0.035, 0.88],
      [-2.124, 0.034, 0.35],
    ], { segs: 20 }));
    addSingleTris(parts.undercarriage, buildLatheZTris(ex, ey, 0, [
      [-2.124, 0.034, 0.20],
      [-1.990, 0.033, 0.20],
      [-1.990, 0.001, 0.20],
    ], { segs: 16 }));
  }
}

// ============================================================================
// 10. Structured Coachwork Panel 5: 1:1 1989 Blueprint Cab-Rearward Greenhouse,
//     Seamless One-Piece A-Pillar + Bezier Header Fillet + Roof Cantrail Arch,
//     & Full-Width 3-Zone Ruled Prismatic Rear Hatch Canopy (Zero Bulge!)
// ============================================================================
{
  const Z_ROOF_REAR = -0.640;
  const Z_BPILLAR_TOP_FRONT = -0.490;
  const Z_BPILLAR_BASE = -0.965;
  const Z_GLASS_TAIL_CENTER = -1.845;
  const Z_GLASS_TAIL_CORNER = -1.805;
  const RAIL_W = 0.040;

  function yRoofRailAt(z) {
    return 1.224 - 0.018 * Math.pow(clamp((-0.355 - z) / 0.285, 0, 1), 1.80);
  }
  function xRoofRailAt(z) {
    return 0.562 - 0.018 * Math.pow(clamp((-0.355 - z) / 0.285, 0, 1), 1.50);
  }
  function xRoofSeamAt(z) {
    return xRoofRailAt(z) - RAIL_W;
  }
  function evalRoofSurfaceY(ax, z) {
    const xR = xRoofRailAt(z);
    const xF = clamp(ax / xR, 0, 1);
    return yRoofRailAt(z) + 0.046 * (1.0 - Math.pow(xF, 2.05));
  }
  // Smooth finite-slope automotive greenhouse tumblehome (fixes infinite slope at beltline tUp = 0!)
  const tumbleT = (t) => 0.88 * t + 0.12 * t * t;
  function xCabinSideAt(z, tUp) {
    return lerp(xSillAt(z), xRoofRailAt(z), tumbleT(tUp));
  }
  function zBPillarRearAt(tUp) {
    return lerp(Z_BPILLAR_BASE, Z_ROOF_REAR, Math.pow(tUp, 0.82));
  }
  function zBPillarFrontAt(tUp) {
    return lerp(Z_DOOR_REAR + 0.003, Z_BPILLAR_TOP_FRONT, tUp);
  }

  // Continuous C^1 One-Piece A-Pillar + Quadratic-Bezier Header Corner + Roof Cantrail Spines:
  //   s in [0.00, 0.52]: A-Pillar from fender/beltline foot (+0.695 m) up to header fillet entry
  //   s in [0.52, 0.72]: C^1 Quadratic-Bezier corner fillet (s = 0.62 = exact windshield-to-roof triple point!)
  //   s in [0.72, 1.00]: Long 1:1 blueprint roof side cantrail (+0.042 m back to Z_ROOF_REAR = -0.640 m!)
  const O_FOOT = PILLAR_O_FOOT;
  const O_CTRL = [xRoofRailAt(0.042), yRoofRailAt(0.042), +0.135];
  const O_RAIL = [xRoofRailAt(0.042), yRoofRailAt(0.042), +0.042];
  const pillarCurveX = (t) => t - 0.06 * t * (1.0 - t) * (1.0 - t);
  // Smooth 40 mm stamped sheetmetal foot-fillet curve (`fY'(0)` eased at fender seam, linear along main A-pillar!)
  const pillarCurveY = (t) => (1.022 * t * t) / (t + 0.022);
  const evalAPillarOuterRay = (tP) => [
    lerp(O_FOOT[0], O_CTRL[0], pillarCurveX(tP)),
    lerp(O_FOOT[1], O_CTRL[1], pillarCurveY(tP)),
    lerp(O_FOOT[2], O_CTRL[2], tP),
  ];
  const O_ENTRY = evalAPillarOuterRay(0.86);

  const I_FOOT = PILLAR_I_FOOT;
  const I_SEAM_Y = evalRoofSurfaceY(xRoofSeamAt(0.072), 0.072);
  const I_CTRL = [xRoofSeamAt(0.072), I_SEAM_Y, +0.164];
  const I_RAIL = [xRoofSeamAt(0.072), I_SEAM_Y, +0.072];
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
    if (s <= 0.52) return evalAPillarOuterRay((s / 0.52) * 0.86);
    if (s <= 0.72) return qBez3(O_ENTRY, O_CTRL, O_RAIL, (s - 0.52) / 0.20);
    const z = lerp(0.042, Z_ROOF_REAR, (s - 0.72) / 0.28);
    return [xRoofRailAt(z), yRoofRailAt(z), z];
  }
  function evalArchInner(s) {
    if (s <= 0.52) return evalAPillarInnerRay((s / 0.52) * 0.86);
    if (s <= 0.72) return qBez3(I_ENTRY, I_CTRL, I_RAIL, (s - 0.52) / 0.20);
    const z = lerp(0.072, Z_ROOF_REAR, (s - 0.72) / 0.28);
    const x = xRoofSeamAt(z);
    return [x, evalRoofSurfaceY(x, z), z];
  }

  const S_HDR = 0.62;
  const S_BTOP = 0.72 + 0.28 * ((0.042 - Z_BPILLAR_TOP_FRONT) / (0.042 - Z_ROOF_REAR));
  const archSKnots = [0.0, 0.025, 0.06, 0.14, 0.26, 0.39, 0.52, 0.57, S_HDR, 0.67, 0.72, 0.78, 0.84, S_BTOP, 0.955, 1.00];
  const roofSKnots = [1.00, 0.955, S_BTOP, 0.84, 0.78, 0.72, 0.67, S_HDR];
  const wsSKnots = [0.0, 0.025, 0.06, 0.14, 0.26, 0.39, 0.52, 0.57, S_HDR];

  function evalRoofPoint(u, sRoof) {
    const [xSeam, ySeam, zSeam] = evalArchInner(sRoof);
    const bowZ = 0.0456 * Math.pow(clamp((0.76 - sRoof) / (0.76 - S_HDR), 0, 1), 1.45);
    const z = zSeam + bowZ * (1.0 - u * u);
    const x = u * xSeam;
    const zCenter = zSeam + bowZ;
    const frontDrop = -0.012 * Math.pow(clamp((zCenter - 0.072) / (0.208 - 0.072), 0, 1), 2.0);
    const yCenter = evalRoofSurfaceY(0, Math.min(0.072, zCenter)) + frontDrop;
    const y = ySeam + (yCenter - ySeam) * (1.0 - Math.pow(u, 2.05));
    return [x, y, z];
  }

  // True 1:1 1989 Blueprint Full-Width 3-Zone Ruled Prismatic Rear Hatch Canopy:
  //   1) Flat-crowned center pane (`|x| <= xCrease(z)`) with dead-straight longitudinal spine (1.252 -> 0.884 m, ZERO spherical bulge!)
  //   2) Two parallel longitudinal angular shoulder creases (`xCrease: 0.504 -> 0.456 m`, R = 16 mm, matching roof drip seams at z = -0.585!)
  //   3) Straight-ruled planar side quarter wings hitting exact 1989 Top-Blueprint outer planform (`xOuter: 0.690 m -> 0.592 m`)!
  function hatchCreaseXAt(z) {
    const sZ = clamp((Z_ROOF_REAR - z) / (Z_ROOF_REAR - Z_GLASS_TAIL_CENTER), 0, 1);
    return lerp(0.504, 0.448, sZ);
  }
  function xGlassOuterAt(z) {
    if (z <= Z_BPILLAR_BASE) {
      const vSill = clamp((Z_BPILLAR_BASE - z) / (Z_BPILLAR_BASE - Z_GLASS_TAIL_CORNER), 0, 1);
      return lerp(0.664, 0.570, Math.pow(vSill, 1.06));
    }
    const slope = (0.664 - 0.570) / (Z_BPILLAR_BASE - Z_GLASS_TAIL_CORNER);
    return 0.664 + slope * (z - Z_BPILLAR_BASE);
  }
  function yQuarterSillAtZ(z) {
    if (z <= Z_BPILLAR_BASE) {
      const vSill = clamp((Z_BPILLAR_BASE - z) / (Z_BPILLAR_BASE - Z_GLASS_TAIL_CORNER), 0, 1);
      return lerp(0.874, 0.864, vSill);
    }
    const fUp = clamp((z - Z_BPILLAR_BASE) / (Z_ROOF_REAR - Z_BPILLAR_BASE), 0, 1);
    return lerp(0.874, 0.882, fUp);
  }
  function yHatchCanopyAt(ax, z) {
    const sZ = clamp((Z_ROOF_REAR - z) / (Z_ROOF_REAR - Z_GLASS_TAIL_CENTER), 0, 1);
    const ySpine = lerp(1.252, 0.884, sZ);
    const xK = hatchCreaseXAt(z);
    const cDrop = lerp(0.0393, 0.0105, sZ);
    const yCrease = ySpine - cDrop;
    const m1 = (2.0 * cDrop) / xK;
    const xOutRef = xGlassOuterAt(z);
    const yOutRef = yQuarterSillAtZ(z);
    const m2 = Math.max(m1 + 0.05, (yCrease - yOutRef) / Math.max(0.05, xOutRef - xK));
    const wB = 0.016;
    const uC = Math.min(ax / xK, 1.0);
    const yCenterPlane = ySpine - cDrop * uC * uC - (ax > xK ? m1 * (ax - xK) : 0.0);
    const d = (ax - xK) / wB;
    const fold = 0.5 * (d + Math.hypot(d, 1.0)) - 0.5 * (-xK / wB + Math.hypot(xK / wB, 1.0));
    return yCenterPlane - (m2 - m1) * wB * fold;
  }
  function evalHatchCanopyNormal(x, z) {
    const ax = Math.abs(x);
    const eps = 0.0008;
    const dydx = ax < 1e-5 ? 0.0 : (yHatchCanopyAt(ax + eps, z) - yHatchCanopyAt(Math.max(0, ax - eps), z)) / (ax < eps ? ax + eps : 2 * eps);
    const dydz = (yHatchCanopyAt(ax, z + eps) - yHatchCanopyAt(ax, z - eps)) / (2 * eps);
    const nx = x >= 0 ? -dydx : dydx;
    const ny = 1.0;
    const nz = -dydz;
    const nl = Math.hypot(nx, ny, nz) || 1;
    return [nx / nl, ny / nl, nz / nl];
  }

  function addInnerLining(tris, dx, dy, dz, ao = 0.25) {
    const inner = tris.map(([v0, v1, v2]) => [
      [v0[0] + dx, v0[1] + dy, v0[2] + dz, -v0[3], -v0[4], -v0[5], 0, 0, ao],
      [v2[0] + dx, v2[1] + dy, v2[2] + dz, -v2[3], -v2[4], -v2[5], 0, 0, ao],
      [v1[0] + dx, v1[1] + dy, v1[2] + dz, -v1[3], -v1[4], -v1[5], 0, 0, ao],
    ]);
    addSymmetricTris(parts.trimBlack, inner);
  }

  // 10A. Crowned Coupe Roof Panel (`z in [-0.640, +0.208]`, 848 mm full coupe span, peak `1.270 m`!) + OEM Sunroof Seam
  {
    const NU_R = 10;
    const { tris: roofTris, grid: roofGrid } = buildStructuredPatch(
      (u, sRoof) => evalRoofPoint(u, sRoof),
      NU_R,
      roofSKnots,
      { centerSymX: true, outwardHintFn: () => [0.15, 1, 0] },
    );
    addSymmetricTris(parts.body, roofTris);
    addInnerLining(roofTris, 0, -0.008, 0, 0.24);
    emitRolledEdgeFlange(parts.body, Array.from({ length: NU_R + 1 }, (_, iu) => roofGrid[iu][0]), 0, -0.010, 0.002, { aoOuter: 0.76, aoInner: 0.24 });
    emitRolledEdgeFlange(parts.trimBlack, Array.from({ length: NU_R + 1 }, (_, iu) => roofGrid[iu][roofSKnots.length - 1]), 0, -0.008, -0.006, { aoOuter: 0.36, aoInner: 0.22, flip: true });

    // OEM Series 5 Turbo II / GT-X Rounded-Rectangular Sunroof Perimeter Seal (`z in [-0.455, +0.025]`, `x in [-0.385, +0.385]`)
    const srPts = [];
    const srCx = 0.0, srCz = -0.215, srHx = 0.385, srHz = 0.240, srR = 0.042;
    for (let i = 0; i <= 32; i++) {
      const a = (i / 32) * Math.PI * 2;
      const ca = Math.cos(a), sa = Math.sin(a);
      const sx = srCx + Math.sign(ca) * (srHx - srR) + ca * srR;
      const sz = srCz + Math.sign(sa) * (srHz - srR) + sa * srR;
      const xSeamSr = xRoofSeamAt(sz);
      const ySeamSr = evalRoofSurfaceY(xSeamSr, sz);
      const yCenterSr = evalRoofSurfaceY(0, sz);
      const yExactRoof = ySeamSr + (yCenterSr - ySeamSr) * (1.0 - Math.pow(clamp(Math.abs(sx) / xSeamSr, 0, 1), 2.05));
      srPts.push([sx, yExactRoof + 0.0018, sz]);
    }
    addSingleTris(parts.trimBlack, buildSweptTubeTris(srPts, 0.0014, { radialSegs: 4, closed: true, aoMult: 0.36 }));
  }

  // 10B. One-Piece Swept Body-Colored Wrap-Around A-Pillar + C^1 Bezier Header Corner + Roof Side Cantrail Arch
  {
    const archUKnots = [0.0, 0.34, 0.68, 1.0];
    const { tris: pillarArchTris, grid: archGrid } = buildStructuredPatch(
      (u, s) => {
        const Pin = evalArchInner(s);
        const Pout = evalArchOuter(s);
        const wrapW = 1.0 - smoothstep(0.48, 0.72, s);
        return evalArchCrossSection(Pin, Pout, u, wrapW);
      },
      archUKnots,
      archSKnots,
      {
        outwardHintFn: (u, s) => (s < 0.56 ? [lerp(0.35, 0.88, u), 0.58, lerp(0.72, 0.12, u)] : [0.45, 0.88, 0.04]),
        aoFn: (_u, s) => lerp(0.93, 1.0, smoothstep(0.0, 0.025, s)),
      },
    );
    addSymmetricTris(parts.body, pillarArchTris);
    addInnerLining(pillarArchTris, -0.010, -0.006, -0.006, 0.25);

    const iHdr = archSKnots.indexOf(S_HDR);
    const iBTop = archSKnots.indexOf(S_BTOP);
    emitRolledEdgeFlange(parts.trimBlack, Array.from({ length: iHdr + 1 }, (_, iv) => archGrid[0][iv]), -0.010, -0.006, -0.008, { aoOuter: 0.35, aoInner: 0.22 });
    emitRolledEdgeFlange(parts.trimBlack, Array.from({ length: iBTop + 1 }, (_, iv) => archGrid[3][iv]), -0.012, -0.004, 0.0, { aoOuter: 0.35, aoInner: 0.22, flip: true });
  }

  // 10C. Authentic Widening Triangular Body-Colored B-Pillar Sail Panel + Watertight Rear Return Jamb
  {
    const bUKnots = [0.0, 0.33, 0.67, 1.0];
    const { tris: bPillarTris, grid: bGrid } = buildStructuredPatch(
      (u, tUp) => {
        const zFront = zBPillarFrontAt(tUp);
        const zRear = zBPillarRearAt(tUp);
        const z = lerp(zFront, zRear, u);
        const y = lerp(yBeltAt(z), yRoofRailAt(z), tUp);
        const x = xCabinSideAt(z, tUp);
        const crown = 0.0022 * Math.sin(u * Math.PI) * (1.0 - 0.85 * Math.pow(tUp, 3.0));
        return [x + crown, y + crown * 0.35, z];
      },
      bUKnots,
      10,
      { outwardHintFn: () => [1.0, 0.45, 0.0] },
    );
    addSymmetricTris(parts.body, bPillarTris);
    addInnerLining(bPillarTris, -0.018, -0.004, 0, 0.25);
    emitRolledEdgeFlange(parts.trimBlack, Array.from({ length: 11 }, (_, iv) => bGrid[0][iv]), -0.020, 0, 0.002, { aoOuter: 0.36, aoInner: 0.22 });

    // Body-colored B-pillar rear return jamb bridging seamlessly from outer B-pillar/cantrail edge to prismatic glass channel:
    const { tris: bJambTris } = buildStructuredPatch(
      (u, tUp) => {
        const fW = 1.0 - tUp;
        const zRear = zBPillarRearAt(tUp);
        const xOuter = xCabinSideAt(zRear, tUp);
        const yOuter = lerp(yBeltAt(zRear), yRoofRailAt(zRear), tUp);
        const xGlass = lerp(hatchCreaseXAt(Z_ROOF_REAR), xGlassOuterAt(Z_BPILLAR_BASE), fW) - 0.006;
        const yGlass = yHatchCanopyAt(xGlass + 0.006, zRear) - 0.0025;
        return [lerp(xGlass, xOuter, u), lerp(yGlass, yOuter, u) + 0.0018 * Math.sin(u * Math.PI), zRear];
      },
      2, 10,
      { outwardHintFn: () => [0.45, 0.75, -0.45] },
    );
    addSymmetricTris(parts.body, bJambTris);
    addInnerLining(bJambTris, -0.012, -0.008, 0.004, 0.24);
  }

  // 10D. Body-Colored Rear-Quarter Upper Shoulder Deck & Hatch Decklid (1:1 1989 Top Blueprint!)
  {
    const { tris: sideDeckTris } = buildStructuredPatch(
      (u, v) => {
        const z = lerp(Z_BPILLAR_BASE, Z_GLASS_TAIL_CORNER, v);
        const xOut = xSillAt(z);
        const yOut = yBeltAt(z);
        const xGlass = xGlassOuterAt(z);
        const xIn = xGlass - 0.006;
        const yIn = yHatchCanopyAt(xGlass, z) - 0.0025;
        return [lerp(xIn, xOut, u), lerp(yIn, yOut, u) + 0.0022 * Math.sin(u * Math.PI), z];
      },
      4, 10,
      { outwardHintFn: () => [0.22, 1.0, 0] },
    );
    addSymmetricTris(parts.body, sideDeckTris);
    addInnerLining(sideDeckTris, 0, -0.010, 0, 0.24);

    const X_CORNER_END = xGlassOuterAt(Z_GLASS_TAIL_CORNER) - 0.006;
    const Y_CORNER_END = yHatchCanopyAt(xGlassOuterAt(Z_GLASS_TAIL_CORNER), Z_GLASS_TAIL_CORNER) - 0.0025;
    const { tris: deckTris } = buildStructuredPatch(
      (u, v) => {
        const xRearMax = xSillAt(-2.00);
        const xFrontMax = xSillAt(Z_GLASS_TAIL_CORNER);
        const xEst = u * lerp(xRearMax, xFrontMax, v);
        const zRear = -2.060 + 0.145 * Math.pow(u, 2.0);
        let zFront, yFront;
        if (xEst <= X_CORNER_END) {
          const fG = clamp(xEst / Math.max(1e-4, X_CORNER_END), 0, 1);
          zFront = lerp(Z_GLASS_TAIL_CENTER, Z_GLASS_TAIL_CORNER, fG * fG) + 0.005;
          yFront = yHatchCanopyAt(xEst, zFront - 0.005) - 0.0025;
        } else {
          const fS = clamp((xEst - X_CORNER_END) / Math.max(1e-4, xFrontMax - X_CORNER_END), 0, 1);
          zFront = Z_GLASS_TAIL_CORNER;
          yFront = lerp(Y_CORNER_END, yBeltAt(Z_GLASS_TAIL_CORNER), fS) + 0.0022 * Math.sin(fS * Math.PI);
        }
        const z = lerp(zRear, zFront, v);
        const xMax = xSillAt(z);
        const x = u * xMax;
        const yRear = lerp(0.858, yBeltAt(zRear), Math.pow(u, 1.85));
        const y = lerp(yRear, yFront, v);
        return [x, y, z];
      },
      12, 4,
      { centerSymX: true, outwardHintFn: () => [0.15, 1.0, -0.25] },
    );
    addSymmetricTris(parts.body, deckTris);
    addInnerLining(deckTris, 0, -0.012, 0.006, 0.24);

    // Tucked interior door/quarter window sill trim ledge (strictly inboard so it NEVER pokes through A-pillar foot!)
    const { tris: sillLedgeTris } = buildStructuredPatch(
      (u, v) => {
        const z = lerp(-1.88, Z_DOOR_FRONT - 0.012, v);
        const xOut = xSillAt(z) - 0.004;
        const xIn = xOut - 0.068;
        const x = lerp(xIn, xOut, u);
        const y = yBeltAt(z) - lerp(0.014, 0.0025, u);
        return [x, y, z];
      },
      2, 16,
      { outwardHintFn: () => [0.1, 1.0, 0], aoFn: () => 0.30 },
    );
    addSymmetricTris(parts.trimBlack, sillLedgeTris);
  }

  // 10E. Flush-Fitted Windshield, Rounded-Corner Door Glass & Full-Width 3-Zone Ruled Prismatic Rear Hatch Glass
  {
    const yRoofHdrCenter = evalRoofPoint(0, S_HDR)[1];
    const zRoofHdrCenter = evalRoofPoint(0, S_HDR)[2];
    const { tris: wsTris, grid: wsGrid } = buildStructuredPatch(
      (u, sWs) => {
        const [xIn, yIn, zIn] = evalArchInner(sWs);
        const fUp = clamp((I_FOOT[2] - zIn) / (I_FOOT[2] - evalArchInner(S_HDR)[2]), 0, 1);
        const zCenter = lerp(zWsBaseAt(0), zRoofHdrCenter, fUp);
        const yCenter = lerp(yWsBaseEdgeAt(0), yRoofHdrCenter, fUp);
        const x = u * xIn;
        const z = lerp(zCenter, zIn, u * u) - 0.0018;
        const y = lerp(yCenter, yIn, Math.pow(u, 2.05)) - 0.0016;
        return [x, y, z];
      },
      10,
      wsSKnots,
      {
        centerSymX: true,
        outwardHintFn: () => [0.12, 0.85, 0.52],
        uvFn: (u, sWs) => {
          const tN = sWs / S_HDR;
          const dEdge = Math.min((1 - u) * 0.58, tN * 0.42, (1 - tN) * 0.42);
          return [clamp(dEdge / 0.056, 0.005, 0.995), 0.22];
        },
      },
    );
    addSymmetricTris(parts.glass, wsTris);
    const wsTopIdx = wsSKnots.length - 1;
    addSymmetricTris(parts.trimBlack, buildSweptTubeTris(Array.from({ length: 11 }, (_, i) => wsGrid[i][wsTopIdx].slice(0, 3)), 0.0024, { radialSegs: 5, aoMult: 0.48 }));
    addSymmetricTris(parts.trimBlack, buildSweptTubeTris(Array.from({ length: wsTopIdx + 1 }, (_, j) => wsGrid[10][j].slice(0, 3)), 0.0024, { radialSegs: 5, aoMult: 0.48 }));

    // Door Side Window hugging the smooth C^1 Bezier A-pillar-to-cantrail rounded corner!
    const swSKnots = [0.0, 0.07, 0.17, 0.29, 0.41, 0.52, 0.58, 0.64, 0.71];
    const yTopSwRef = evalArchOuter(0.71)[1];
    const { tris: swTris, grid: swGrid } = buildStructuredPatch(
      (u, sSide) => {
        const Pfront = evalArchOuter(sSide);
        const tH = clamp((Pfront[1] - O_FOOT[1]) / (yTopSwRef - O_FOOT[1]), 0, 1);
        const zFront = Pfront[2] - 0.002;
        const zRear = zBPillarFrontAt(tH) + 0.001;
        const z = lerp(zFront, zRear, u);
        const yRear = lerp(yBeltAt(zRear) + 0.001, yRoofRailAt(zRear) - 0.0015, tH);
        const y = lerp(Pfront[1] - 0.0015, yRear, u);
        const x = lerp(Pfront[0] - 0.0035, xCabinSideAt(zRear, tH) - 0.0035, u);
        return [x, y, z];
      },
      10,
      swSKnots,
      {
        outwardHintFn: () => [1.0, 0.48, 0.0],
        uvFn: (u, sSide) => {
          const tN = sSide / 0.70;
          const dEdge = Math.min(u * 0.92, (1 - u) * 0.92, tN * 0.36, (1 - tN) * 0.36);
          return [clamp(dEdge / 0.050, 0.005, 0.995), 0.22];
        },
      },
    );
    addSymmetricTris(parts.glass, swTris);

    const NV_SW = swSKnots.length - 1;
    const swLoop = [
      ...Array.from({ length: 11 }, (_, i) => swGrid[i][0].slice(0, 3)),
      ...Array.from({ length: NV_SW }, (_, i) => swGrid[10][i + 1].slice(0, 3)),
      ...Array.from({ length: 10 }, (_, i) => swGrid[9 - i][NV_SW].slice(0, 3)),
      ...Array.from({ length: NV_SW }, (_, i) => swGrid[0][NV_SW - 1 - i].slice(0, 3)),
    ];
    addSymmetricTris(parts.trimBlack, buildSweptTubeTris(swLoop, 0.0034, { radialSegs: 5, aoMult: 0.48 }));

    // Full-Width 1:1 1989 Blueprint 3-Zone Ruled Prismatic FC3S Rear Hatch Glass (`uShoulder = 0.68` on parallel shoulder crease!)
    const uShoulder = 0.68;
    const rwUKnots = [0.0, 0.16, 0.32, 0.48, 0.60, 0.64, 0.68, 0.73, 0.81, 0.90, 1.0];
    const rwVKnots = [0.0, 0.11, 0.23, 0.36, 0.50, 0.64, 0.77, 0.89, 1.0];

    const { tris: rwTris, grid: rwGrid } = buildStructuredPatch(
      (u, v) => {
        let x, z;
        if (u <= uShoulder) {
          const fC = u / uShoulder;
          const zFront = Z_ROOF_REAR;
          const zBack = lerp(Z_GLASS_TAIL_CENTER, Z_GLASS_TAIL_CORNER, fC * fC);
          z = lerp(zFront, zBack, v);
          x = fC * hatchCreaseXAt(z);
        } else {
          const fW = (u - uShoulder) / (1.0 - uShoulder);
          const zIn = lerp(Z_ROOF_REAR, Z_GLASS_TAIL_CORNER, v);
          const xIn = hatchCreaseXAt(zIn);
          const zOut = lerp(Z_BPILLAR_BASE, Z_GLASS_TAIL_CORNER, v);
          const xOut = xGlassOuterAt(zOut);
          z = lerp(zIn, zOut, Math.pow(fW, 0.82));
          x = lerp(xIn, xOut, fW);
        }
        const y = yHatchCanopyAt(x, z);
        const [nx, ny, nz] = evalHatchCanopyNormal(x, z);
        return [x, y, z, nx, ny, nz];
      },
      rwUKnots,
      rwVKnots,
      {
        centerSymX: true,
        uvFn: (u, v, p) => {
          const zOut = lerp(Z_BPILLAR_BASE, Z_GLASS_TAIL_CORNER, v);
          const xOut = xGlassOuterAt(zOut);
          const yOut = yHatchCanopyAt(xOut, zOut);
          const dOuterSill = Math.hypot(xOut - p[0], yOut - p[1], zOut - p[2]);
          const dFront = v * (u <= uShoulder ? 1.24 : lerp(1.18, 0.86, (u - uShoulder) / (1 - uShoulder)));
          const dBack = (1 - v) * (u <= uShoulder ? 1.24 : lerp(1.18, 0.86, (u - uShoulder) / (1 - uShoulder)));
          const dMeters = Math.min(dOuterSill, dFront, dBack);
          const vTex = u <= uShoulder + 0.03 ? (0.54 + 0.44 * v) : 0.22;
          return [clamp(dMeters / 0.135, 0.005, 0.995), vTex];
        },
      },
    );
    addSymmetricTris(parts.glass, rwTris);

    const NU_RW = rwUKnots.length - 1, NV_RW = rwVKnots.length - 1;
    addSymmetricTris(parts.trimBlack, buildSweptTubeTris(Array.from({ length: NV_RW + 1 }, (_, iv) => rwGrid[NU_RW][iv].slice(0, 3)), 0.0038, { radialSegs: 5, aoMult: 0.46 }));
    addSymmetricTris(parts.trimBlack, buildSweptTubeTris(Array.from({ length: NU_RW + 1 }, (_, iu) => rwGrid[iu][NV_RW].slice(0, 3)), 0.0038, { radialSegs: 5, aoMult: 0.46 }));
    addSymmetricTris(parts.trimBlack, buildSweptTubeTris(Array.from({ length: NU_RW + 1 }, (_, iu) => rwGrid[iu][0].slice(0, 3)), 0.0034, { radialSegs: 5, aoMult: 0.46 }));

    // Conformal Rear Hatch Wiper resting flush on the flat prismatic center glass pane
    const rWiperPts = [[0.02, -1.820], [-0.14, -1.480], [-0.27, -1.160]].map(([wx, wz]) => [
      wx, yHatchCanopyAt(Math.abs(wx), wz) + 0.005, wz,
    ]);
    addSingleTris(
      parts.trimBlack,
      buildSweptTubeTris(rWiperPts, (s) => lerp(0.0066, 0.0038, s), { radialSegs: 6, capEnds: true, aoMult: 0.56 }),
    );
  }

  // 10F. Authentic Low-Slung Body-Colored OEM Series 5 Turbo II Wrap-Around Hoop Wing & Flush Mirror Sail
  {
    const { tris: wingBlade } = buildStructuredPatch(
      (u, v) => {
        const x = u * 0.690;
        const tipDrop = 0.018 * Math.pow(u, 2.2);
        const sweepZ = 0.056 * Math.pow(u, 1.75);
        const zLead = -1.870 + sweepZ, zTrail = -2.085 + sweepZ * 0.30;
        const yLead = 0.904 - tipDrop, yTrail = 0.928 - tipDrop;
        const th = v * Math.PI * 2;
        const s = 0.5 * (1 - Math.cos(th));
        const isUp = th <= Math.PI;
        const camber = 0.004 * Math.sin(s * Math.PI);
        const halfT = 0.0098 * Math.sin(Math.pow(s, 0.72) * Math.PI) + 0.0018;
        return [x, lerp(yTrail, yLead, s) + camber + (isUp ? halfT : -halfT), lerp(zTrail, zLead, s)];
      },
      12, 12,
      {
        centerSymX: true,
        outwardHintFn: (_u, v) => [0, v <= 0.5 ? 1 : -1, v < 0.1 || v > 0.9 ? -0.5 : 0.2],
        aoFn: (_u, v) => (v > 0.52 && v < 0.96 ? 0.80 : 1.0),
      },
    );
    addSymmetricTris(parts.body, wingBlade);

    const { tris: wingLegs } = buildStructuredPatch(
      (u, v) => {
        const y = lerp(0.858, 0.912, u);
        const zF = lerp(-1.725, -1.815, u), zB = lerp(-2.045, -2.068, u);
        const xC = lerp(0.680, 0.670, u), hW = lerp(0.024, 0.015, u);
        const th = v * Math.PI * 2;
        return [
          xC + Math.sign(Math.sin(th) || 1) * Math.pow(Math.max(0.08, Math.abs(Math.sin(th))), 0.72) * hW,
          y,
          (zF + zB) * 0.5 + Math.cos(th) * (zF - zB) * 0.5,
        ];
      },
      4, 12,
      { outwardHintFn: (_u, v) => [Math.sin(v * Math.PI * 2), 0.15, Math.cos(v * Math.PI * 2) * 0.3] },
    );
    addSymmetricTris(parts.body, wingLegs);
    addSymmetricTris(parts.body, buildSuperellipsoidTris({ cx: 0.28, cy: 0.884, cz: -1.97, rx: 0.011, ry: 0.026, rz: 0.044, ex: 0.45, ey: 0.45, ez: 0.55, latSegs: 5, lonSegs: 8, aoMult: 0.84 }));

    // 100% Sealed Flush 3D Matte-Black Door-Corner Mirror Sail Panel (tucked cleanly behind A-pillar front edge!)
    const mP0 = [O_FOOT[0] - 0.0015, O_FOOT[1] - 0.001, O_FOOT[2] - 0.002];
    const mP1 = [xSillAt(0.550) - 0.001, yBeltAt(0.550) + 0.001, 0.550];
    const mTop = evalArchOuter(0.18);
    const mP2 = [mTop[0] - 0.0015, mTop[1], mTop[2] - 0.002];
    const mIn0 = [mP0[0] - 0.010, mP0[1], mP0[2]];
    const mIn1 = [mP1[0] - 0.010, mP1[1], mP1[2]];
    const mIn2 = [mP2[0] - 0.010, mP2[1], mP2[2]];
    const mN = [0.90, 0.43, 0.0];
    const mNi = [-0.90, -0.43, 0.0];
    addSymmetricTris(parts.trimBlack, [
      [[...mP0, ...mN, 0, 0, 0.72], [...mP1, ...mN, 1, 0, 0.76], [...mP2, ...mN, 0.5, 1, 0.80]],
      [[...mIn0, ...mNi, 0, 0, 0.35], [...mIn2, ...mNi, 0.5, 1, 0.35], [...mIn1, ...mNi, 1, 0, 0.35]],
      [[...mP1, 0.2, 0.1, -0.97, 0, 0, 0.55], [...mIn1, 0.2, 0.1, -0.97, 1, 0, 0.40], [...mIn2, 0.2, 0.1, -0.97, 1, 1, 0.40]],
      [[...mP1, 0.2, 0.1, -0.97, 0, 0, 0.55], [...mIn2, 0.2, 0.1, -0.97, 1, 1, 0.40], [...mP2, 0.2, 0.1, -0.97, 0, 1, 0.55]],
    ]);

    const mBaseX = (mP0[0] + mP1[0] + mP2[0]) / 3 - 0.002;
    const mBaseY = (mP0[1] + mP1[1] + mP2[1]) / 3 + 0.002;
    const mBaseZ = (mP0[2] + mP1[2] + mP2[2]) / 3;
    addSymmetricTris(parts.body, buildSweptTubeTris([[mBaseX, mBaseY, mBaseZ], [mBaseX + 0.058, mBaseY + 0.018, mBaseZ - 0.014], [mBaseX + 0.098, mBaseY + 0.028, mBaseZ - 0.024]], (s) => lerp(0.018, 0.014, s), { radialSegs: 6 }));
    const mcx = mBaseX + 0.114, mcy = mBaseY + 0.034, mcz = mBaseZ - 0.030;
    addSymmetricTris(parts.body, buildSuperellipsoidTris({
      cx: mcx, cy: mcy, cz: mcz, rx: 0.070, ry: 0.044, rz: 0.048, ex: 0.62, ey: 0.62, ez: 0.62, rotY: -0.22, clipMinZ: -0.018, latSegs: 8, lonSegs: 14,
    }));
    const mrPts = [];
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      const lx = Math.cos(a) * 0.054, ly = Math.sin(a) * 0.033, lz = -0.020, rot = -0.22;
      mrPts.push([mcx + lx * Math.cos(rot) + lz * Math.sin(rot), mcy + ly, mcz - lx * Math.sin(rot) + lz * Math.cos(rot), Math.sin(rot), 0, -Math.cos(rot), 0.5, 0.5, 0.92]);
    }
    const mrC = [mcx - 0.020 * Math.sin(-0.22), mcy, mcz - 0.020 * Math.cos(-0.22), Math.sin(-0.22), 0, -Math.cos(-0.22), 0.5, 0.5, 0.96];
    const mGlass = [];
    for (let i = 0; i < 12; i++) mGlass.push([mrC, mrPts[i], mrPts[(i + 1) % 12]]);
    addSymmetricTris(parts.mirrorGlass, mGlass);
  }
}

// ============================================================================
// 11. 100% Conformal Watertight Interior, Underbody & Wheelhouse Drums
// ============================================================================
{
  const cab = parts.trimBlack;

  {
    const uZ = [-2.01, -1.86, -1.615, -1.232, -0.86, 0.0, 0.82, 1.198, 1.585, 1.86, 2.00];
    function underbodyHalfWidthAt(z) {
      if (Math.abs(z - WHEEL_Z_F) < 0.37 || Math.abs(z - WHEEL_Z_R) < 0.37) return 0.500;
      if (z > Z_SEAM_FRONT_ARCH) {
        const s = clamp(1.0 - (z - Z_SEAM_FRONT_ARCH) / 0.44, 0.16, 1.0);
        return Math.max(0.32, evalFrontPlan(s, 0.22)[0] - 0.036);
      }
      if (z < Z_SEAM_REAR_ARCH) {
        const s = clamp(1.0 - (Z_SEAM_REAR_ARCH - z) / 0.42, 0.16, 1.0);
        return Math.max(0.34, evalRearPlan(s, 0.30)[0] - 0.038);
      }
      return evalSideX(z, 0.225, false) - 0.032;
    }
    function underbodyYAt(z) {
      if (z < -1.58) return lerp(0.184, 0.302, smoothstep(-1.58, -1.98, z));
      if (z > 1.56) return lerp(0.184, 0.206, smoothstep(1.56, 1.98, z));
      return 0.184;
    }

    const { tris: panTris } = buildStructuredPatch(
      (u, z) => [u * underbodyHalfWidthAt(z), underbodyYAt(z), z],
      2, uZ,
      { centerSymX: true, outwardHintFn: () => [0, -1, 0], aoFn: () => 0.20 },
    );
    addSymmetricTris(parts.undercarriage, panTris);

    const { tris: panWall } = buildStructuredPatch(
      (v, z) => {
        const y0 = underbodyYAt(z);
        return [underbodyHalfWidthAt(z), lerp(y0, y0 + 0.11, v), z];
      },
      1, uZ,
      { outwardHintFn: () => [1, 0, 0], aoFn: () => 0.20 },
    );
    addSymmetricTris(parts.undercarriage, panWall);
  }
  addBox(parts.undercarriage, 0, 0.36, 1.38, 0.48, 0.14, 0.50, 0.20);

  for (const [zA, zB] of [[Z_DOOR_FRONT - 0.03, Z_DOOR_FRONT + 0.03], [Z_DOOR_REAR - 0.03, Z_DOOR_REAR + 0.03]]) {
    const { tris: jambSeal } = buildStructuredPatch(
      (u, v) => {
        const z = lerp(zA, zB, u);
        const y = lerp(0.210, yBeltAt(z) - 0.005, v);
        return [evalSideX(z, y, false) - 0.018, y, z];
      },
      1, 5,
      { outwardHintFn: () => [1, 0, 0], aoFn: () => 0.20 },
    );
    addSymmetricTris(parts.undercarriage, jambSeal);
  }

  // 11C. 100% Sealed Conformal Wheelhouse Drums (Extends down to y = 0.150 behind 36 mm Arch Lip — ZERO Lower-Arch Magenta Slivers!)
  {
    const wellTris = [];
    for (const [wz, yMinArch] of [[WHEEL_Z_R, 0.155], [WHEEL_Z_F, 0.155]]) {
      const SEGS = 18;
      const xIn = 0.500;
      const rWell = ARCH_R + 0.026;
      const yFloor = 0.150;
      const th0 = Math.asin(clamp((yMinArch - WHEEL_Y) / ARCH_R, -0.55, 0.1));
      const ptsIn = [], ptsOut = [];
      for (let i = 0; i <= SEGS; i++) {
        const a = lerp(th0, Math.PI - th0, i / SEGS);
        const zW = wz + Math.cos(a) * rWell;
        const yW = Math.max(yMinArch, WHEEL_Y + Math.sin(a) * rWell);
        const xOut = evalSideX(clamp(zW, -1.86, 1.86), clamp(yW, 0.22, 0.76), false) - 0.022;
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

  // 11D. Conformal Watertight Cabin & Fastback Cargo Tub (Upward-Facing Floor + Full Side/Firewall Overlap!)
  {
    const { tris: cabFloorTris } = buildStructuredPatch(
      (u, v) => {
        const z = lerp(-1.92, 0.78, v);
        const rearInset = 0.036 * smoothstep(-1.45, -1.92, z);
        const xMax = xSillAt(z) - 0.022 - rearInset;
        return [u * xMax, 0.358, z];
      },
      2, 10,
      { centerSymX: true, outwardHintFn: () => [0, 1, 0], aoFn: () => 0.26 },
    );
    addSymmetricTris(cab, cabFloorTris);

    const cabWFront = xSillAt(0.78) - 0.022;
    const cabWRear = xSillAt(-1.92) - 0.058;
    cab.addFlatQuad([-cabWFront, 0.355, 0.78], [cabWFront, 0.355, 0.78], [cabWFront, 0.822, 0.78], [-cabWFront, 0.822, 0.78], [0, 0], [1, 0], [1, 1], [0, 1], 0.24);
    cab.addFlatQuad([cabWFront, 0.355, 0.78], [-cabWFront, 0.355, 0.78], [-cabWFront, 0.822, 0.78], [cabWFront, 0.822, 0.78], [0, 0], [1, 0], [1, 1], [0, 1], 0.24);
    cab.addFlatQuad([cabWRear, 0.355, -1.92], [-cabWRear, 0.355, -1.92], [-cabWRear, 0.856, -1.92], [cabWRear, 0.856, -1.92], [0, 0], [1, 0], [1, 1], [0, 1], 0.24);

    const { tris: innerSideTris } = buildStructuredPatch(
      (u, v) => {
        const z = lerp(-1.92, 0.78, u);
        const yTop = yBeltAt(z) - 0.006;
        const y = lerp(0.352, yTop, v);
        const rearInset = 0.036 * smoothstep(-1.45, -1.92, z);
        const x = xSillAt(z) - lerp(0.050, 0.034, v) - rearInset;
        return [x, y, z];
      },
      12, 3,
      { outwardHintFn: () => [-1, 0.1, 0], aoFn: (_u, v) => lerp(0.26, 0.42, v) },
    );
    addSymmetricTris(cab, innerSideTris);
    const outerSideTris = innerSideTris.map(([v0, v1, v2]) => [
      [v0[0] + 0.002, v0[1], v0[2], -v0[3], -v0[4], -v0[5], 0, 0, 0.22],
      [v2[0] + 0.002, v2[1], v2[2], -v2[3], -v2[4], -v2[5], 0, 0, 0.22],
      [v1[0] + 0.002, v1[1], v1[2], -v1[3], -v1[4], -v1[5], 0, 0, 0.22],
    ]);
    addSymmetricTris(cab, outerSideTris);

    const { tris: cargoDeck } = buildStructuredPatch(
      (u, v) => {
        const z = lerp(-1.92, -0.90, v);
        const rearInset = 0.040 * smoothstep(-1.45, -1.92, z);
        const xMax = xSillAt(z) - 0.044 - rearInset;
        return [u * xMax, 0.68, z];
      },
      2, 6,
      { centerSymX: true, outwardHintFn: () => [0, 1, 0], aoFn: () => 0.36 },
    );
    addSymmetricTris(cab, cargoDeck);
    const bkW = xSillAt(-0.90) - 0.046;
    cab.addFlatQuad([-bkW, 0.36, -0.90], [bkW, 0.36, -0.90], [bkW, 0.68, -0.90], [-bkW, 0.68, -0.90], [0, 0], [1, 0], [1, 1], [0, 1], 0.30);
    addSingleTris(parts.silver, buildSweptTubeTris([[-0.52, 0.80, -1.23], [0.52, 0.80, -1.23]], 0.012, { radialSegs: 6, aoMult: 0.76 }));
  }

  addBox(cab, 0, 0.47, -0.16, 0.105, 0.11, 0.74, 0.34);

  addSingleTris(cab, buildSuperellipsoidTris({ cx: 0, cy: 0.71, cz: 0.53, rx: 0.61, ry: 0.092, rz: 0.20, ex: 0.35, ey: 0.45, ez: 0.45, latSegs: 5, lonSegs: 8, aoMult: 0.48 }));
  addSingleTris(cab, buildSuperellipsoidTris({ cx: -0.33, cy: 0.818, cz: 0.44, rx: 0.145, ry: 0.054, rz: 0.095, ex: 0.42, ey: 0.52, ez: 0.45, latSegs: 5, lonSegs: 8, aoMult: 0.56 }));
  addSingleTris(cab, buildSuperellipsoidTris({ cx: 0.0, cy: 0.806, cz: 0.48, rx: 0.088, ry: 0.025, rz: 0.072, ex: 0.4, ey: 0.5, ez: 0.4, latSegs: 4, lonSegs: 6, aoMult: 0.54 }));

  addBox(cab, 0, 1.155, 0.11, 0.010, 0.025, 0.010, 0.55);
  addBox(cab, 0, 1.132, 0.09, 0.078, 0.021, 0.012, 0.58);
  parts.mirrorGlass.addFlatQuad([-0.072, 1.114, 0.077], [-0.072, 1.148, 0.077], [0.072, 1.148, 0.077], [0.072, 1.114, 0.077], [0, 0], [1, 0], [1, 1], [0, 1], 0.78);

  const swX = -0.33, swY = 0.785, swZ = 0.24, swTilt = 0.34;
  const swRimPts = Array.from({ length: 12 }, (_, i) => {
    const a = (i / 12) * Math.PI * 2, dy = Math.sin(a) * 0.152;
    return [swX + Math.cos(a) * 0.152, swY + dy * Math.cos(swTilt), swZ - dy * Math.sin(swTilt)];
  });
  addSingleTris(cab, buildSweptTubeTris(swRimPts, 0.014, { radialSegs: 5, closed: true, aoMult: 0.62 }));
  addSingleTris(cab, buildSweptTubeTris([[swX, swY + 0.02, swZ + 0.17], [swX, swY, swZ + 0.01]], 0.032, { radialSegs: 5, capEnds: true, aoMult: 0.50 }));
  for (const a of [-Math.PI * 0.5, 0.10, Math.PI - 0.10]) {
    const dy = Math.sin(a) * 0.146;
    addSingleTris(cab, buildSweptTubeTris([[swX, swY, swZ + 0.008], [swX + Math.cos(a) * 0.146, swY + dy * Math.cos(swTilt), swZ - dy * Math.sin(swTilt)]], 0.011, { radialSegs: 4, aoMult: 0.58 }));
  }

  for (const sx of [-0.33, 0.33]) {
    addSingleTris(cab, buildSuperellipsoidTris({ cx: sx, cy: 0.450, cz: -0.18, rx: 0.195, ry: 0.050, rz: 0.22, latSegs: 4, lonSegs: 8, aoMult: 0.46 }));
    addSingleTris(cab, buildSuperellipsoidTris({ cx: sx, cy: 0.688, cz: -0.37, rx: 0.185, ry: 0.205, rz: 0.055, rotX: -0.24, latSegs: 5, lonSegs: 8, aoMult: 0.56 }));
    for (const bs of [-1, 1]) {
      addSingleTris(cab, buildSuperellipsoidTris({ cx: sx + bs * 0.170, cy: 0.675, cz: -0.335, rx: 0.042, ry: 0.160, rz: 0.058, rotX: -0.24, rotY: bs * 0.25, latSegs: 4, lonSegs: 6, aoMult: 0.54 }));
    }
    addSingleTris(cab, buildSuperellipsoidTris({ cx: sx, cy: 0.935, cz: -0.435, rx: 0.100, ry: 0.090, rz: 0.044, rotX: -0.18, latSegs: 4, lonSegs: 8, aoMult: 0.66 }));
  }

  for (const [isFront, wz] of [[true, WHEEL_Z_F], [false, WHEEL_Z_R]]) {
    const calAng = isFront ? 2.76 : 0.38;
    const calR = isFront ? 0.132 : 0.124;
    addSymmetricTris(parts.caliperRed, buildSuperellipsoidTris({
      cx: WHEEL_X + 0.054,
      cy: WHEEL_Y + Math.sin(calAng) * calR * 0.42 + 0.024,
      cz: wz + Math.cos(calAng) * calR,
      rx: 0.026, ry: isFront ? 0.058 : 0.046, rz: 0.032,
      rotX: isFront ? -0.35 : 0.35, latSegs: 5, lonSegs: 8, aoMult: 0.90,
    }));
  }
}

// ============================================================================
// 12. Articulated 16" OEM FC3S Turbo II / GT-X Satin-Silver 5-Spoke Alloy Wheels
// ============================================================================
{
  const HW = 0.1025;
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
      [-HW + 0.002, 0.205, 0.45],
      [-HW + 0.004, 0.296, 0.88],
      [-HW + 0.030, TIRE_R - 0.001, 0.98],
      [0.0, TIRE_R + 0.001, 1.00],
      [HW - 0.030, TIRE_R - 0.001, 0.98],
      [HW - 0.009, 0.305, 0.96],
      [HW + 0.007, 0.278, 0.94],
      [HW + 0.007, 0.242, 0.89],
      [HW - 0.003, 0.205, 0.76],
    ];
    const rawV = [0.06, 0.30, 0.41, 0.50, 0.59, 0.67, 0.76, 0.88, 0.98];
    addLatheXSingle(wParts.wheelTire, wx, wy, wz, orientProf(rawTire), {
      segs: 28, uRepeat: 18, vValues: s > 0 ? rawV : rawV.slice().reverse(), smoothProfile: true,
    });

    const dFace = HW - 0.004;
    addLatheXSingle(wParts.silver, wx, wy, wz, orientProf([
      [dFace - 0.002, 0.207, 0.90],
      [dFace + 0.005, 0.204, 1.00],
      [dFace - 0.010, 0.186, 0.88],
      [dFace - 0.028, 0.180, 0.70],
    ]), { segs: 28 });

    // Outward-facing matte-black brake dust shield (`r = 0.181 -> 0.002` so normal faces OUTWARD through wheel spokes!) + inner barrel!
    addLatheXSingle(wParts.trimBlack, wx, wy, wz, orientProf([
      [dFace - 0.028, 0.180, 0.32],
      [-HW + 0.014, 0.181, 0.22],
      [dFace - 0.054, 0.181, 0.24],
      [dFace - 0.054, 0.002, 0.22],
    ]), { segs: 18 });

    const dRotor = dFace - 0.042;
    addLatheXSingle(wParts.silver, wx, wy, wz, orientProf([
      [dRotor, 0.162, 0.92],
      [dRotor, 0.088, 0.85],
    ]), { segs: 18 });
    addLatheXSingle(wParts.trimBlack, wx, wy, wz, orientProf([
      [dRotor, 0.088, 0.45],
      [dRotor + 0.014, 0.078, 0.55],
      [dRotor + 0.014, 0.044, 0.55],
    ]), { segs: 12 });

    const dHub = dFace - 0.011;
    addLatheXSingle(wParts.wheelRim, wx, wy, wz, orientProf([
      [dHub - 0.012, 0.074, 0.76],
      [dHub - 0.003, 0.062, 0.88],
      [dHub + 0.004, 0.034, 0.98],
      [dHub + 0.006, 0.001, 1.00],
    ]), { segs: 15 });

    {
      const capX = wx + s * (dHub + 0.0066), cr = 0.026;
      if (s > 0) {
        wParts.badgeDecal.addFlatQuad([capX, wy - cr, wz + cr], [capX, wy - cr, wz - cr], [capX, wy + cr, wz - cr], [capX, wy + cr, wz + cr], [0.54, 0.96], [0.96, 0.96], [0.96, 0.54], [0.54, 0.54], 0.98);
      } else {
        wParts.badgeDecal.addFlatQuad([capX, wy - cr, wz - cr], [capX, wy - cr, wz + cr], [capX, wy + cr, wz + cr], [capX, wy + cr, wz - cr], [0.54, 0.96], [0.96, 0.96], [0.96, 0.54], [0.54, 0.54], 0.98);
      }
    }

    for (let sp = 0; sp < 5; sp++) {
      const baseA = (sp / 5) * Math.PI * 2 - Math.PI * 0.5;
      const R_STEPS = 3;
      const rings = [];
      for (let ir = 0; ir <= R_STEPS; ir++) {
        const t = ir / R_STEPS;
        const r = lerp(0.062, 0.186, t);
        const daOut = 0.205 + 0.125 * Math.pow(1 - t, 1.65) + 0.022 * Math.pow(t, 2.2);
        const daShoulder = daOut * 0.66;
        const dSpoke = lerp(dHub + 0.001, dFace - 0.003, Math.pow(t, 0.85)) + 0.003 * Math.sin(t * Math.PI);
        const xBack = wx + s * (dSpoke - 0.018);
        const xRidge = wx + s * dSpoke;
        const xFlute = wx + s * (dSpoke - 0.0024 * Math.sin(t * Math.PI));
        const mk = (xV, ang, nxO, tanTilt, ao) => [
          xV, wy + Math.sin(ang) * r, wz + Math.cos(ang) * r,
          s * nxO, Math.sin(ang + tanTilt) * 0.42, Math.cos(ang + tanTilt) * 0.42, 0, 0, ao,
        ];
        rings.push({
          BL: mk(xBack, baseA - daOut, 0.30, -Math.PI * 0.5, 0.62),
          SL: mk(xRidge, baseA - daShoulder, 0.92, -Math.PI * 0.5, 1.00),
          FL: mk(xFlute, baseA, 0.99, 0, 0.94),
          SR: mk(xRidge, baseA + daShoulder, 0.92, Math.PI * 0.5, 1.00),
          BR: mk(xBack, baseA + daOut, 0.30, Math.PI * 0.5, 0.62),
        });
      }
      for (let ir = 0; ir < R_STEPS; ir++) {
        const A = rings[ir], B = rings[ir + 1];
        const emitQ = (p0, p1, p2, p3) => {
          if (s > 0) wParts.wheelRim.addQuadVerts(p0, p1, p2, p3);
          else wParts.wheelRim.addQuadVerts(p0, p3, p2, p1);
        };
        emitQ(A.BL, B.BL, B.SL, A.SL);
        emitQ(A.SL, B.SL, B.FL, A.FL);
        emitQ(A.FL, B.FL, B.SR, A.SR);
        emitQ(A.SR, B.SR, B.BR, A.BR);
      }

      const lugA = baseA + Math.PI / 5;
      addLatheXSingle(wParts.silver, wx, wy + Math.sin(lugA) * 0.048, wz + Math.cos(lugA) * 0.048, orientProf([
        [dHub - 0.003, 0.0080, 0.78],
        [dHub + 0.005, 0.0005, 1.00],
      ]), { segs: 5 });
    }
  }
}

// ============================================================================
// 13. Authentic JDM License Plates (`群馬 58 / ろ 13-954`) & Conformal Emblems
// ============================================================================
{
  function emitPlate(cx, cy, zBack, zFace, isRear, scale = 1.0) {
    const hw = 0.165 * scale, hh = 0.0825 * scale;
    const bw = hw + 0.0045, bh = hh + 0.0038;
    const xL = isRear ? cx + bw : cx - bw, xR = isRear ? cx - bw : cx + bw;
    const nz = isRear ? -1 : 1;
    parts.plateBacking.addFlatQuad([xL, cy - bh, zFace - nz * 0.002], [xR, cy - bh, zFace - nz * 0.002], [xR, cy + bh, zFace - nz * 0.002], [xL, cy + bh, zFace - nz * 0.002], [0, 0], [1, 0], [1, 1], [0, 1], 0.55);
    parts.plateBacking.addFlatQuad([xL, cy + bh, zBack], [xL, cy + bh, zFace], [xR, cy + bh, zFace], [xR, cy + bh, zBack], [0, 0], [1, 0], [1, 1], [0, 1], 0.50);
    parts.plateBacking.addFlatQuad([xR, cy - bh, zBack], [xR, cy - bh, zFace], [xL, cy - bh, zFace], [xL, cy - bh, zBack], [0, 0], [1, 0], [1, 1], [0, 1], 0.45);
    parts.plateBacking.addFlatQuad([xL, cy - bh, zBack], [xL, cy - bh, zFace], [xL, cy + bh, zFace], [xL, cy + bh, zBack], [0, 0], [1, 0], [1, 1], [0, 1], 0.50);
    parts.plateBacking.addFlatQuad([xR, cy + bh, zBack], [xR, cy + bh, zFace], [xR, cy - bh, zFace], [xR, cy - bh, zBack], [0, 0], [1, 0], [1, 1], [0, 1], 0.50);
    const fxL = isRear ? cx + hw : cx - hw, fxR = isRear ? cx - hw : cx + hw;
    parts.plateFace.addFlatQuad([fxL, cy - hh, zFace], [fxR, cy - hh, zFace], [fxR, cy + hh, zFace], [fxL, cy + hh, zFace], [0, 1], [1, 1], [1, 0], [0, 0], 0.96);
  }

  emitPlate(0.0, 0.340, 2.138, 2.162, false, 0.95);
  emitPlate(0.0, 0.730, -2.104, -2.083, true, 0.92);

  {
    const findBadgeS = (xT, y) => {
      let lo = 0, hi = FRONT_SC;
      for (let it = 0; it < 14; it++) {
        const mid = (lo + hi) * 0.5;
        if (evalFrontPlan(mid, y)[0] < xT) lo = mid; else hi = mid;
      }
      return (lo + hi) * 0.5;
    };
    const { tris: fBadge } = buildStructuredPatch(
      (u, v) => {
        const y = lerp(0.488, 0.512, v);
        const s = findBadgeS(lerp(0.248, 0.378, u), y);
        const [x, z, nxH, nzH] = evalFrontPlan(s, y);
        return [x + nxH * 0.0018, y + 0.0008, z + nzH * 0.0018];
      },
      4, 1,
      {
        outwardHintFn: () => [0.2, 0.4, 0.9],
        uvFn: (u, v) => [lerp(0.02, 0.48, u), lerp(0.46, 0.04, v)],
      },
    );
    addSingleTris(parts.badgeDecal, fBadge);
  }

  {
    const { tris: rLeftRx7 } = buildStructuredPatch(
      (u, v) => {
        const s = lerp(0.46, 0.28, u);
        const y = lerp(0.816, 0.846, v);
        const [x, z, nxH, nzH] = evalRearPlan(s, y);
        return [x + nxH * 0.0018, y, z + nzH * 0.0018];
      },
      4, 1,
      {
        outwardHintFn: () => [0.2, 0.3, -0.9],
        uvFn: (u, v) => [lerp(0.51, 0.98, u), lerp(0.46, 0.04, v)],
      },
    );
    addSingleTris(parts.badgeDecal, rLeftRx7);

    const { tris: rRightMazda } = buildStructuredPatch(
      (u, v) => {
        const s = lerp(0.28, 0.45, u);
        const y = lerp(0.816, 0.844, v);
        const [x, z, nxH, nzH] = evalRearPlan(s, y);
        return [-(x + nxH * 0.0018), y, z + nzH * 0.0018];
      },
      4, 1,
      {
        outwardHintFn: () => [-0.2, 0.3, -0.9],
        uvFn: (u, v) => [lerp(0.02, 0.48, u), lerp(0.46, 0.04, v)],
      },
    );
    addSingleTris(parts.badgeDecal, rRightMazda);
  }

  for (const sSign of [1, -1]) {
    const zA = 0.716, zB = 0.846, yA = 0.433, yB = 0.453;
    const xD = sSign * (evalSideX(0.781, 0.443, false) + 0.0059);
    if (sSign > 0) {
      parts.badgeDecal.addFlatQuad([xD, yA, zA], [xD, yA, zB], [xD, yB, zB], [xD, yB, zA], [0.48, 0.94], [0.02, 0.94], [0.02, 0.54], [0.48, 0.54], 1.0);
    } else {
      parts.badgeDecal.addFlatQuad([xD, yA, zB], [xD, yA, zA], [xD, yB, zA], [xD, yB, zB], [0.48, 0.94], [0.02, 0.94], [0.02, 0.54], [0.48, 0.54], 1.0);
    }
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
  bg.addColorStop(0, '#f5f6f1');
  bg.addColorStop(0.5, '#eef0ea');
  bg.addColorStop(1, '#e4e7e0');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  ctx.strokeStyle = '#c5cbc2';
  ctx.lineWidth = 10;
  ctx.strokeRect(10, 10, W - 20, H - 20);
  ctx.strokeStyle = '#14552d';
  ctx.lineWidth = 3;
  ctx.strokeRect(15, 15, W - 30, H - 30);

  for (const [bx, r] of [[92, 11], [W - 92, 9]]) {
    ctx.beginPath();
    ctx.arc(bx, 42, r, 0, Math.PI * 2);
    ctx.fillStyle = bx < 200 ? '#b8c0c4' : '#9aa2a8';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#5e666c';
    ctx.stroke();
  }

  ctx.fillStyle = '#0c4d26';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = 'bold 54px "Hiragino Sans", "PingFang SC", "Noto Sans JP", sans-serif';
  ctx.fillText('群馬 58', W * 0.51, 56);
  ctx.font = 'bold 56px "Hiragino Sans", "PingFang SC", "Noto Sans JP", sans-serif';
  ctx.fillText('ろ', 66, 168);
  ctx.font = 'bold 116px "Helvetica Neue", "Arial", sans-serif';
  ctx.fillText('13-954', W * 0.56, 172);
  return canvas.toBuffer('image/png');
}

function buildBadgesPng() {
  const W = 512, H = 256;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, W, H);

  ctx.save();
  ctx.fillStyle = '#181c22';
  ctx.font = '900 48px "Arial Black", "Helvetica Neue", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('MAZDA', 128, 64);
  ctx.restore();

  ctx.save();
  ctx.fillStyle = '#181c22';
  ctx.textAlign = 'center';
  ctx.font = 'bold 20px "Helvetica Neue", "Arial", sans-serif';
  ctx.fillText('SAVANNA', 384, 42);
  ctx.font = 'italic 900 38px "Arial Black", "Helvetica Neue", sans-serif';
  ctx.fillText('RX-7', 384, 82);
  ctx.restore();

  ctx.save();
  ctx.fillStyle = 'rgba(20, 23, 28, 0.90)';
  ctx.fillRect(14, 154, 228, 72);
  ctx.fillStyle = '#e2e8f0';
  ctx.font = 'italic 900 32px "Helvetica Neue", "Arial", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('TURBO', 104, 191);
  ctx.fillStyle = '#e02828';
  ctx.font = 'italic 900 34px "Helvetica Neue", "Arial", sans-serif';
  ctx.fillText('II', 202, 191);
  ctx.restore();

  ctx.save();
  const cx = 384, cy = 192;
  ctx.beginPath();
  ctx.arc(cx, cy, 52, 0, Math.PI * 2);
  ctx.fillStyle = '#1e232a';
  ctx.fill();
  ctx.lineWidth = 4;
  ctx.strokeStyle = '#d0d7df';
  ctx.stroke();
  ctx.beginPath();
  for (let i = 0; i <= 60; i++) {
    const a = (i / 60) * Math.PI * 2 - Math.PI * 0.5;
    const r = 30 + 5.5 * Math.cos(3 * (a + Math.PI * 0.5));
    const px = cx + Math.cos(a) * r, py = cy + Math.sin(a) * r;
    if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.strokeStyle = '#e6b23c';
  ctx.lineWidth = 4.5;
  ctx.stroke();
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
    const wireWave = isRear ? Math.abs(Math.sin((v - 0.52) * 14 * Math.PI)) : 1.0;
    const onWire = isRear && wireWave < 0.060;
    for (let x = 0; x < W; x++) {
      const u = x / (W - 1);
      let frit = 1.0 - smoothstep(0.24, 0.40, u);
      if (u > 0.22 && u < 0.42) {
        const gx = (x % 4) - 1.5, gy = (y % 4) - 1.5;
        if (Math.hypot(gx, gy) < (1.0 - (u - 0.22) / 0.20) * 2.0) frit = Math.max(frit, 0.90);
      }
      let r = lerp(15, 10, frit);
      let g = lerp(21, 12, frit);
      let b = lerp(28, 14, frit);
      let a = lerp(0.48, 0.98, frit);
      if (onWire && frit < 0.5) {
        r = 46; g = 35; b = 27; a = Math.max(a, 0.62);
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
        const rain1 = Math.exp(-Math.pow((dc - 0.038) / 0.011, 2));
        const rain2 = Math.exp(-Math.pow((dc - 0.102) / 0.012, 2));
        const vG = Math.exp(-Math.pow((((u + dc * 2.1) % 1) - 0.5) / 0.075, 2)) * smoothstep(0.02, 0.06, dc);
        h = 1.0 - 0.80 * Math.max(rain1, rain2, vG * 0.75);
      } else if (dc < 0.23) {
        h = 1.0 - 0.45 * Math.exp(-Math.pow((u - 0.5) / 0.09, 2)) * smoothstep(0.23, 0.16, dc);
      } else {
        h = 0.92 + 0.03 * Math.sin(dc * 140);
      }
      hf[y * W + x] = h;
    }
  }
  for (let y = 0; y < H; y++) {
    const dc = Math.abs(y / (H - 1) - 0.5);
    for (let x = 0; x < W; x++) {
      const hL = hf[y * W + ((x - 1 + W) % W)], hR = hf[y * W + ((x + 1) % W)];
      const hD = hf[Math.max(0, y - 1) * W + x], hU = hf[Math.min(H - 1, y + 1) * W + x];
      const dx = (hL - hR) * 1.8, dy = (hD - hU) * 1.8, nz = 1.0;
      const nl = Math.hypot(dx, dy, nz) || 1;
      const idx = (y * W + x) * 4;
      imgN.data[idx] = Math.round(((dx / nl) * 0.5 + 0.5) * 255);
      imgN.data[idx + 1] = Math.round(((dy / nl) * 0.5 + 0.5) * 255);
      imgN.data[idx + 2] = Math.round(((nz / nl) * 0.5 + 0.5) * 255);
      imgN.data[idx + 3] = 255;
      const rough = dc < 0.18 ? lerp(0.94, 0.72, hf[y * W + x]) : 0.80;
      imgM.data[idx] = 255; imgM.data[idx + 1] = Math.round(rough * 255); imgM.data[idx + 2] = 0; imgM.data[idx + 3] = 255;
    }
  }
  ctxN.putImageData(imgN, 0, 0); ctxM.putImageData(imgM, 0, 0);
  return { normalPng: cNorm.toBuffer('image/png'), mrPng: cMR.toBuffer('image/png') };
}

// ============================================================================
// 15. Assemble Hierarchical Multi-Material GLB
// ============================================================================
const doc = new Document();
const buffer = doc.createBuffer();
const scene = doc.createScene('MazdaRX7FC3SCAD');
const clearcoatExt = doc.createExtension(KHRMaterialsClearcoat);

const plateTex = doc.createTexture('jp_plate_gunma').setMimeType('image/png').setImage(buildJdmPlatePng());
const badgeTex = doc.createTexture('fc3s_badges').setMimeType('image/png').setImage(buildBadgesPng());
const fritTex = doc.createTexture('glass_frit').setMimeType('image/png').setImage(buildGlassFritPng());
const { normalPng: tireNormBytes, mrPng: tireMrBytes } = buildTireTexturesPng();
const tireNormTex = doc.createTexture('tire_tread_normal').setMimeType('image/png').setImage(tireNormBytes);
const tireMrTex = doc.createTexture('tire_tread_mr').setMimeType('image/png').setImage(tireMrBytes);

const matConfigs = {
  body:          { color: [0.855, 0.868, 0.882, 1], roughness: 0.14, metallic: 0.04, clearcoat: 1.0, clearcoatRoughness: 0.038 },
  glass:         { color: [0.86, 0.92, 0.98, 1.0], roughness: 0.045, metallic: 0.10, alphaMode: 'BLEND', doubleSided: true, baseTex: fritTex, clearcoat: 1.0, clearcoatRoughness: 0.025 },
  trimBlack:     { color: [0.042, 0.045, 0.050, 1], roughness: 0.46, metallic: 0.05 },
  undercarriage: { color: [0.024, 0.026, 0.030, 1], roughness: 0.90, metallic: 0.00 },
  wheelTire:     { color: [0.046, 0.048, 0.052, 1], roughness: 1.00, metallic: 0.00, normalTex: tireNormTex, normalScale: 0.55, mrTex: tireMrTex },
  wheelRim:      { color: [0.80, 0.82, 0.86, 1], roughness: 0.26, metallic: 0.38, clearcoat: 0.55, clearcoatRoughness: 0.08 },
  headlamp:      { color: [0.98, 0.96, 0.90, 1], roughness: 0.08, metallic: 0.12, emissive: [0.15, 0.14, 0.11] },
  taillamp:      { color: [0.84, 0.016, 0.022, 1], roughness: 0.07, metallic: 0.14, clearcoat: 1.0, clearcoatRoughness: 0.03, emissive: [0.22, 0.008, 0.008] },
  amber:         { color: [0.92, 0.34, 0.014, 1], roughness: 0.09, metallic: 0.08, clearcoat: 0.95, clearcoatRoughness: 0.035, emissive: [0.12, 0.038, 0.003] },
  silver:        { color: [0.86, 0.88, 0.91, 1], roughness: 0.14, metallic: 0.92 },
  mirrorGlass:   { color: [0.92, 0.94, 0.97, 1], roughness: 0.03, metallic: 1.00 },
  caliperRed:    { color: [0.74, 0.055, 0.045, 1], roughness: 0.22, metallic: 0.38, clearcoat: 0.75, clearcoatRoughness: 0.07 },
  clearLens:     { color: [0.90, 0.95, 1.00, 0.18], roughness: 0.03, metallic: 0.06, alphaMode: 'BLEND', clearcoat: 1.0, clearcoatRoughness: 0.02 },
  smokedLens:    { color: [0.035, 0.040, 0.048, 0.26], roughness: 0.025, metallic: 0.08, alphaMode: 'BLEND', clearcoat: 1.0, clearcoatRoughness: 0.018 },
  plateBacking:  { color: [0.04, 0.044, 0.050, 1], roughness: 0.48, metallic: 0.08 },
  plateFace:     { color: [0.98, 0.98, 0.97, 1], roughness: 0.34, metallic: 0.08, baseTex: plateTex, clearcoat: 0.35, clearcoatRoughness: 0.12 },
  badgeDecal:    { color: [1.0, 1.0, 1.0, 1], roughness: 0.24, metallic: 0.25, alphaMode: 'BLEND', baseTex: badgeTex },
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

const hlLNode = doc.createNode('Headlight_L').setTranslation(headlightLGrp.origin);
attachGroupMeshes(hlLNode, 'Headlight_L', headlightLGrp);
chassisNode.addChild(hlLNode);

const hlRNode = doc.createNode('Headlight_R').setTranslation(headlightRGrp.origin);
attachGroupMeshes(hlRNode, 'Headlight_R', headlightRGrp);
chassisNode.addChild(hlRNode);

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

const outViewerGlb = path.join(REPO, 'model_viewer/assets/vehicles/mazda_rx7_fc3s_clean.glb');
const outLocalGlb = path.join(__dirname, 'out/mazda_rx7_fc3s_clean.glb');
fs.mkdirSync(path.dirname(outLocalGlb), { recursive: true });

const glbBytes = await io.writeBinary(doc);
fs.writeFileSync(outViewerGlb, glbBytes);
fs.writeFileSync(outLocalGlb, glbBytes);
console.log(`Wrote ${outViewerGlb}: ${(glbBytes.byteLength / 1024).toFixed(1)} KB (${totalVerts.toLocaleString()} verts, ${totalTris.toLocaleString()} tris)`);
