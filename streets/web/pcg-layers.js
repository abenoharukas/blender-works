// Modular Unreal-PCG-style Spatial Layer Generators (`TownSpec.pcgLayers`):
// - `shrine` (`BW_HilltopShrine`): Hilltop Shinto sanctuary with Ishigaki stone terrace,
//   stepped Sando granite stairs, rhythmic vermilion Myojin Torii gates, glowing Toro
//   stone lanterns, Chozuya pavilion, Haiden/Honden main hall (with Chigi & Katsuogi),
//   and sacred Chinju-no-Mori pine/maple groves.
// - `overpass` (`BW_OverpassBridge`): Pedestrian footbridge / skywalk spanning any avenue
//   (`steel_truss` urban footbridge, `covered_wood` cedar & kawara gallery bridge, or
//   `glass_skywalk` curtain-wall bridge) with sloped-sidewalk access staircases.
// - `tram` (`BW_ElevatedTram`): 4-Track Japanese Express + Passing-Siding Elevated Railway
//   (`2面4線：中央直線快線2線 ＋ 両側待避線2線`, plus `full_4track` & `double_2track` modes)
//   across The Stack's open forecourt (`z = 112 m`), complete with flaring concrete box-girder
//   viaduct, 1:11 S-curve railway turnouts (`分岐器・轍叉・転轍機`), express safety barriers,
//   4-track catenary portals, wide-span `スタック前駅` gull-wing station, and overtaking trains.
// - `corridor` (`BW_StreetCorridor`): Custom Catmull-Rom spline street generator that extrudes
//   curved asphalt/paver carriageways + sidewalks and populates flanking Shotengai, Yokocho,
//   Ikkodate residential, or tree-lined boulevard lots with automatic collision avoidance.
//
// All geometry feeds directly into `street.js` shared PBR `Bucket`s for zero extra draw calls
// and 100% compatibility with `export_street_glb.mjs`, ThreeRT, and Blender Cycles.

import * as THREE from 'three';
import {
  PLOTS,
  HILL,
  resolveShrineAnchor,
  resolveOverpassAnchor,
  resolveTramPath,
  sampleCatmullRom2D,
  promenadeCenterX,
  secondaryAvenueX,
  ewAvenueZ,
  terrainHeightAt,
  insidePcgExclusionZone,
} from './models.js';
import {
  box,
  signBox,
  hippedRoofGeometry,
  LotContext,
  buildRandomIkkodate,
  buildMachiyaShop,
  buildShotengaiBuilding,
  buildKissatenCorner,
  addHillsideRetainingBase,
  addSleeveSign,
  addChochinRow,
  addGardenTree,
  addShotengaiLamp,
  addDetailedVendingCluster,
  addJapanesePostbox,
  addJapaneseBusStop,
  addCommunityNoticeboard,
  buildMonthlyParkingLot,
} from './japanese-buildings.js';
import { addRealisticTramCarBody } from './tram-models.js';

function ensureCleanProto(geom) {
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
}

const PROTO_CYL8 = ensureCleanProto(new THREE.CylinderGeometry(1, 1, 1, 8));
const PROTO_CYL12 = ensureCleanProto(new THREE.CylinderGeometry(1, 1, 1, 12));
const PROTO_TAPER_PILLAR = ensureCleanProto(new THREE.CylinderGeometry(0.88, 1.0, 1, 12));
const PROTO_CONE8 = ensureCleanProto(new THREE.ConeGeometry(1, 1, 8));
const PROTO_SPHERE10 = ensureCleanProto(new THREE.SphereGeometry(1, 10, 8));
const PROTO_WHEEL_AXLE = (() => {
  const g = new THREE.CylinderGeometry(1, 1, 1, 12);
  g.rotateZ(Math.PI * 0.5);
  return ensureCleanProto(g);
})();

function smoothstep01(t) {
  const u = t < 0 ? 0 : (t > 1 ? 1 : t);
  return u * u * (3 - 2 * u);
}

function localToWorld(anchor, lx, lz) {
  const cos = Math.cos(anchor.yaw);
  const sin = Math.sin(anchor.yaw);
  return {
    x: anchor.cx + lx * cos + lz * sin,
    z: anchor.cz - lx * sin + lz * cos,
  };
}

function subtractArcSpans(s0, s1, cuts) {
  let intervals = [[s0, s1]];
  for (const [c0, c1] of cuts) {
    const next = [];
    for (const [a, b] of intervals) {
      if (c1 <= a || c0 >= b) {
        next.push([a, b]);
      } else {
        if (c0 > a + 0.4) next.push([a, c0]);
        if (c1 < b - 0.4) next.push([c1, b]);
      }
    }
    intervals = next;
  }
  return intervals;
}

/**
 * Evaluates a point, tangent, yaw, and terrain elevation at arc-length `s` along `samples`.
 */
function samplePathAtArc(samples, s) {
  if (!samples.length) return { x: 0, y: 0, z: 0, tx: 1, tz: 0, yaw: Math.PI * 0.5, arc: 0 };
  if (s <= 0 || samples.length === 1) {
    const first = samples[0];
    return { ...first, y: terrainHeightAt(first.x, first.z), arc: 0 };
  }
  const last = samples[samples.length - 1];
  if (s >= last.arc) {
    return { ...last, y: terrainHeightAt(last.x, last.z) };
  }
  let lo = 0;
  let hi = samples.length - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (samples[mid].arc <= s) lo = mid;
    else hi = mid;
  }
  const A = samples[lo];
  const B = samples[hi];
  const span = Math.max(1e-4, B.arc - A.arc);
  const t = (s - A.arc) / span;
  const x = A.x + (B.x - A.x) * t;
  const z = A.z + (B.z - A.z) * t;
  let tx = A.tx + (B.tx - A.tx) * t;
  let tz = A.tz + (B.tz - A.tz) * t;
  const tLen = Math.hypot(tx, tz) || 1;
  tx /= tLen;
  tz /= tLen;
  return {
    x,
    y: terrainHeightAt(x, z),
    z,
    tx,
    tz,
    yaw: Math.atan2(tx, tz),
    arc: s,
  };
}

/**
 * Extrudes a watertight 3D prism ribbon along `samples` from arc `s0` to `s1`.
 * Both `offset` and `width` may be numbers OR smooth functions `(s) => number`
 * so flaring 2-to-4-track viaduct decks and S-curve turnout tracks extrude seamlessly!
 */
function extrudePathRibbon(samples, s0, s1, {
  stepLen = 4.0,
  offset = 0,
  width = 1.0,
  yBottom = -0.20,
  yTop = 0.10,
  tileW = 0,
  tileL = 0,
  followCrossTerrain = false,
  withBottom = false,
} = {}) {
  const span = s1 - s0;
  if (span < 0.25 || samples.length < 2) return null;
  const steps = Math.max(2, Math.ceil(span / Math.max(0.4, stepLen)));
  const offFn = typeof offset === 'function' ? offset : () => offset;
  const widFn = typeof width === 'function' ? width : () => width;
  const h = yTop - yBottom;

  const rings = [];
  for (let i = 0; i <= steps; i++) {
    const s = s0 + (span * i) / steps;
    const c = samplePathAtArc(samples, s);
    const curOff = offFn(s);
    const curW = widFn(s);
    const uL = curOff - curW * 0.5;
    const uR = curOff + curW * 0.5;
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
      w: curW,
      arc: s - s0,
    });
  }

  const pos = [];
  const uv = [];
  const idx = [];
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
    const uScale = tileW > 0 ? ((A.w + B.w) * 0.5) / tileW : 1;

    // Top face (+Y normal)
    pushQuad(
      [A.xL, A.yLt, A.zL],
      [B.xL, B.yLt, B.zL],
      [B.xR, B.yRt, B.zR],
      [A.xR, A.yRt, A.zR],
      0, v0, uScale, v1,
    );

    if (withBottom) {
      // Bottom soffit face (-Y normal)
      pushQuad(
        [A.xL, A.yLb, A.zL],
        [A.xR, A.yRb, A.zR],
        [B.xR, B.yRb, B.zR],
        [B.xL, B.yLb, B.zL],
        0, v0, uScale, v1,
      );
    }

    // Left outer wall (-normal)
    pushQuad(
      [A.xL, A.yLb, A.zL],
      [B.xL, B.yLb, B.zL],
      [B.xL, B.yLt, B.zL],
      [A.xL, A.yLt, A.zL],
      0, v0, hScale, v1,
    );

    // Right outer wall (+normal)
    pushQuad(
      [B.xR, B.yRb, B.zR],
      [A.xR, A.yRb, A.zR],
      [A.xR, A.yRt, A.zR],
      [B.xR, B.yRt, B.zR],
      0, v1, hScale, v0,
    );
  }

  const F = rings[0];
  const uScaleF = tileW > 0 ? F.w / tileW : 1;
  pushQuad(
    [F.xR, F.yRb, F.zR],
    [F.xL, F.yLb, F.zL],
    [F.xL, F.yLt, F.zL],
    [F.xR, F.yRt, F.zR],
    0, 0, uScaleF, hScale,
  );
  const L = rings[steps];
  const uScaleL = tileW > 0 ? L.w / tileW : 1;
  pushQuad(
    [L.xL, L.yLb, L.zL],
    [L.xR, L.yRb, L.zR],
    [L.xR, L.yRt, L.zR],
    [L.xL, L.yLt, L.zL],
    0, 0, uScaleL, hScale,
  );

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/**
 * Overhead catenary / contact wire mesh between two 3D points `a` and `b`.
 */
function overheadWireGeometry(a, b, sag = 0.25, radius = 0.02) {
  const SEGMENTS = 12;
  const SIDES = 4;
  const [ax, ay, az] = a;
  const [bx, by, bz] = b;
  const dx = bx - ax;
  const dz = bz - az;
  const flat = Math.hypot(dx, dz) || 1;
  const sx = dz / flat;
  const sz = -dx / flat;
  const pos = [];
  const norm = [];
  const uv = [];
  const idx = [];

  for (let i = 0; i <= SEGMENTS; i++) {
    const t = i / SEGMENTS;
    const drop = -4 * sag * t * (1 - t);
    const cx = ax + dx * t;
    const cy = ay + (by - ay) * t + drop;
    const cz = az + dz * t;
    for (let s = 0; s < SIDES; s++) {
      const ang = (s / SIDES) * Math.PI * 2;
      const nx = Math.cos(ang) * sx;
      const ny = Math.sin(ang);
      const nz = Math.cos(ang) * sz;
      pos.push(cx + nx * radius, cy + ny * radius, cz + nz * radius);
      norm.push(nx, ny, nz);
      uv.push(t, s / SIDES);
    }
  }
  for (let i = 0; i < SEGMENTS; i++) {
    for (let s = 0; s < SIDES; s++) {
      const a0 = i * SIDES + s;
      const a1 = i * SIDES + ((s + 1) % SIDES);
      const b0 = a0 + SIDES;
      const b1 = a1 + SIDES;
      idx.push(a0, a1, b0, a1, b1, b0);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

// ============================================================================
// 1. HILLTOP SHINTO SHRINE (`BW_HilltopShrine`)
// ============================================================================

function addMyojinTorii(lot, mats, {
  x = 0,
  y = 0,
  z = 0,
  clearSpan = 4.2,
  height = 4.6,
  embedDown = 0.6,
  grand = false,
}) {
  const vermilion = mats.kaniRed ?? mats.accentRed;
  const blackCap = mats.darkMetal;
  const stoneBase = mats.charcoalGranite ?? mats.concrete;
  const gold = mats.archGoldTrim;
  const colR = grand ? 0.24 : 0.17;
  const halfSpan = clearSpan * 0.5;
  const colTotalH = height + embedDown;
  const nukiY = height * 0.77;

  for (const sx of [-1, 1]) {
    const px = sx * halfSpan;
    lot.addProto(
      stoneBase,
      PROTO_CYL12,
      x + px,
      y + (0.36 - embedDown) * 0.5,
      z,
      colR * 1.42,
      0.36 + embedDown,
      colR * 1.42,
    );
    lot.addProto(
      vermilion,
      PROTO_TAPER_PILLAR,
      x + px,
      y + (height - embedDown * 0.4) * 0.5,
      z,
      colR,
      colTotalH - embedDown * 0.4,
      colR,
    );
    lot.addProto(blackCap, PROTO_CYL12, x + px, y + 0.42, z, colR * 1.06, 0.28, colR * 1.06);
  }

  const nukiW = clearSpan + colR * 5.8;
  lot.addBox(vermilion, nukiW, colR * 0.95, colR * 0.72, x, y + nukiY, z);
  for (const sx of [-1, 1]) {
    lot.addBox(blackCap, colR * 2.5, colR * 1.12, colR * 0.86, x + sx * halfSpan, y + nukiY, z);
  }

  const kasagiW = clearSpan + colR * 8.2;
  const segW = kasagiW * 0.34;
  lot.addBox(vermilion, kasagiW * 0.52, colR * 0.88, colR * 1.05, x, y + height - colR * 0.45, z);
  lot.addBox(vermilion, kasagiW * 0.54, colR * 0.82, colR * 1.24, x, y + height + colR * 0.24, z);
  lot.addBox(blackCap, kasagiW * 0.56, colR * 0.36, colR * 1.32, x, y + height + colR * 0.72, z);

  for (const sx of [-1, 1]) {
    const wingX = x + sx * (kasagiW * 0.34);
    const tilt = sx * 0.085;
    const liftY = colR * 0.32;
    lot.addBox(vermilion, segW, colR * 0.84, colR * 1.02, wingX, y + height - colR * 0.42 + liftY * 0.7, z, 0, 0, tilt);
    lot.addBox(vermilion, segW * 1.03, colR * 0.80, colR * 1.22, wingX, y + height + colR * 0.26 + liftY, z, 0, 0, tilt);
    lot.addBox(blackCap, segW * 1.06, colR * 0.36, colR * 1.30, wingX, y + height + colR * 0.74 + liftY, z, 0, 0, tilt);
  }

  const strutH = height - nukiY - colR * 0.4;
  lot.addBox(vermilion, colR * 0.85, strutH, colR * 0.68, x, y + nukiY + strutH * 0.5, z);
  if (grand) {
    const tabW = colR * 3.1;
    const tabH = strutH * 0.88;
    const tabY = y + nukiY + strutH * 0.52;
    lot.addBox(gold, tabW + 0.08, tabH + 0.08, colR * 0.82, x, tabY, z);
    lot.addBox(mats.awningNavy ?? blackCap, tabW, tabH, colR * 0.88, x, tabY, z);
  }
}

function addStoneToroLantern(lot, mats, anchor, lx, ly, lz, lampSpots = null) {
  const stone = mats.ivoryStone ?? mats.concrete;
  const capStone = mats.charcoalGranite ?? mats.concrete;
  const glow = mats.terraceLampGlow ?? mats.warmLamp;

  lot.addBox(capStone, 0.76, 0.24, 0.76, lx, ly + 0.12, lz);
  lot.addProto(stone, PROTO_CYL8, lx, ly + 0.74, lz, 0.18, 1.0, 0.18);
  lot.addBox(stone, 0.64, 0.16, 0.64, lx, ly + 1.32, lz);

  lot.addBox(glow, 0.38, 0.38, 0.38, lx, ly + 1.58, lz);
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      lot.addBox(stone, 0.065, 0.40, 0.065, lx + sx * 0.19, ly + 1.58, lz + sz * 0.19);
    }
  }

  lot.addProto(capStone, PROTO_CONE8, lx, ly + 1.94, lz, 0.54, 0.34, 0.54, 0, Math.PI * 0.125, 0);
  lot.addProto(stone, PROTO_SPHERE10, lx, ly + 2.18, lz, 0.11, 0.14, 0.11);

  if (mats.terraceHalo) {
    const g = new THREE.PlaneGeometry(2.2, 2.2);
    g.rotateX(-Math.PI * 0.5);
    lot.add(mats.terraceHalo, g, lx, ly + 0.02, lz);
  }
  if (lampSpots) {
    const wp = localToWorld(anchor, lx, lz);
    lampSpots.push({
      x: wp.x,
      y: anchor.terraceY + ly + 1.65,
      z: wp.z,
      groundY: anchor.terraceY + ly + 0.05,
      radius: 14,
    });
  }
}

function buildHilltopShrineLayer(mats, rnd, layer, spec, lampSpots) {
  const a = resolveShrineAnchor(layer, spec);
  const s = a.scale;
  const lot = new LotContext(a.cx, a.cz, a.yaw, a.terraceY);

  const W = a.terraceW;
  const D = a.terraceD;
  const halfW = W * 0.5;
  const halfD = D * 0.5;

  const minCornerGround = Math.min(
    a.baseGroundY,
    a.toeGroundY,
    terrainHeightAt(a.cx - halfW, a.cz - halfD),
    terrainHeightAt(a.cx + halfW, a.cz - halfD),
    terrainHeightAt(a.cx - halfW, a.cz + halfD),
    terrainHeightAt(a.cx + halfW, a.cz + halfD),
  );
  const wallH = Math.max(4.8, a.terraceY - minCornerGround + 3.2);
  const stoneWall = mats.blockWall ?? mats.concrete;
  const darkStone = mats.charcoalGranite ?? mats.plazaBorder;
  const paleStone = mats.ivoryStone ?? mats.concrete;

  lot.add(stoneWall, box(W - 0.24, wallH, D - 0.24, 2.4, 1.2), 0, -wallH * 0.5 - 0.06, 0);
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      lot.addBox(darkStone, 0.68, wallH + 0.04, 0.68, sx * (halfW - 0.22), -wallH * 0.5 - 0.04, sz * (halfD - 0.22));
    }
  }
  lot.addBox(paleStone, W + 0.36, 0.22, D + 0.36, 0, -0.05, 0);
  lot.add(mats.promenadePaver ?? mats.sidewalk, box(W - 0.4, 0.12, D - 0.4, 3.2, 3.2), 0, 0.04, 0);
  lot.addBox(paleStone, 4.4 * s, 0.05, D * 0.68, 0, 0.11, halfD * 0.22);

  const gateHalfGap = 3.4 * s;
  const addTamagakiSpan = (x0, z0, x1, z1) => {
    const len = Math.hypot(x1 - x0, z1 - z0);
    if (len < 1.2) return;
    const mx = (x0 + x1) * 0.5;
    const mz = (z0 + z1) * 0.5;
    const ang = Math.atan2(x1 - x0, z1 - z0);
    lot.addBox(darkStone, 0.26, 0.36, len, mx, 0.24, mz, 0, ang, 0);
    lot.addBox(paleStone, 0.18, 0.62, len - 0.2, mx, 0.72, mz, 0, ang, 0);
    lot.addBox(darkStone, 0.30, 0.10, len + 0.08, mx, 1.08, mz, 0, ang, 0);
    const posts = Math.max(2, Math.round(len / 2.6));
    for (let i = 0; i <= posts; i++) {
      const t = i / posts;
      lot.addBox(paleStone, 0.32, 1.28, 0.32, x0 + (x1 - x0) * t, 0.68, z0 + (z1 - z0) * t);
    }
  };
  addTamagakiSpan(-halfW + 0.55, halfD - 0.55, -gateHalfGap, halfD - 0.55);
  addTamagakiSpan(gateHalfGap, halfD - 0.55, halfW - 0.55, halfD - 0.55);
  addTamagakiSpan(-halfW + 0.55, -halfD + 0.55, -halfW + 0.55, halfD - 0.55);
  addTamagakiSpan(halfW - 0.55, -halfD + 0.55, halfW - 0.55, halfD - 0.55);
  addTamagakiSpan(-halfW + 0.55, -halfD + 0.55, halfW - 0.55, -halfD + 0.55);

  const stairW = 5.8 * s;
  const toeRelY = a.toeGroundY - a.terraceY;
  const totalDrop = Math.max(0.8, -toeRelY);
  const stepCount = Math.max(12, Math.round(a.stairLen / 0.68));
  const treadD = a.stairLen / stepCount;

  for (let i = 0; i < stepCount; i++) {
    const t = (i + 0.5) / stepCount;
    const sy = -totalDrop * (i / stepCount);
    const sz = halfD + (i + 0.5) * treadD;
    const skirtH = Math.max(2.6, totalDrop * (1 - t) + 2.4);
    lot.addBox(paleStone, stairW, 0.22, treadD + 0.08, 0, sy - 0.06, sz);
    lot.addBox(stoneWall, stairW - 0.16, skirtH, treadD + 0.04, 0, sy - 0.16 - skirtH * 0.5, sz);
  }
  const stairPitch = Math.atan2(totalDrop, a.stairLen);
  const stairHyp = Math.hypot(a.stairLen, totalDrop);
  for (const sx of [-1, 1]) {
    const cxWall = sx * (stairW * 0.5 + 0.28);
    lot.addBox(
      darkStone,
      0.52,
      0.85,
      stairHyp + 0.4,
      cxWall,
      -totalDrop * 0.5 + 0.26,
      halfD + a.stairLen * 0.5,
      stairPitch,
      0,
      0,
    );
    lot.addBox(
      paleStone,
      0.58,
      0.12,
      stairHyp + 0.45,
      cxWall,
      -totalDrop * 0.5 + 0.72,
      halfD + a.stairLen * 0.5,
      stairPitch,
      0,
      0,
    );
  }
  lot.addBox(
    mats.archGoldTrim,
    0.055,
    0.055,
    stairHyp - 0.6,
    0,
    -totalDrop * 0.5 + 0.86,
    halfD + a.stairLen * 0.5,
    stairPitch,
    0,
    0,
  );
  for (const f of [0.06, 0.28, 0.50, 0.72, 0.94]) {
    lot.addBox(mats.darkMetal, 0.05, 0.92, 0.05, 0, -totalDrop * f + 0.40, halfD + a.stairLen * f);
  }

  lot.addBox(paleStone, stairW + 3.2, 0.36, 2.8, 0, toeRelY - 0.10, halfD + a.stairLen + 1.1);
  lot.addBox(darkStone, 0.78, 0.48, 0.78, stairW * 0.5 + 1.15, toeRelY + 0.24, halfD + a.stairLen + 0.85);
  lot.addBox(paleStone, 0.52, 2.85, 0.52, stairW * 0.5 + 1.15, toeRelY + 1.88, halfD + a.stairLen + 0.85);

  const toriiN = Math.max(1, layer.toriiCount ?? 5);
  for (let ti = 0; ti < toriiN; ti++) {
    const isFootGate = ti === toriiN - 1;
    const isTopGate = ti === 0;
    const frac = toriiN === 1 ? 0.92 : ti / (toriiN - 1);
    const tz = halfD - 0.35 + frac * (a.stairLen + 0.55);
    const ty = frac <= 0.02 ? 0.08 : -totalDrop * Math.min(1, Math.max(0, (tz - halfD) / a.stairLen));
    addMyojinTorii(lot, mats, {
      x: 0,
      y: ty,
      z: tz,
      clearSpan: (isFootGate ? 5.1 : (isTopGate ? 4.6 : 4.25)) * s,
      height: (isFootGate ? 5.6 : (isTopGate ? 5.1 : 4.55)) * s,
      embedDown: 0.95,
      grand: isFootGate || isTopGate,
    });
  }

  if (layer.withLanterns) {
    for (const sx of [-1, 1]) {
      addStoneToroLantern(lot, mats, a, sx * 3.2 * s, 0.10, halfD - 2.6 * s, lampSpots);
      addStoneToroLantern(lot, mats, a, sx * 4.6 * s, 0.10, 2.4 * s, lampSpots);
      addStoneToroLantern(
        lot,
        mats,
        a,
        sx * (stairW * 0.5 + 0.85),
        toeRelY + 0.06,
        halfD + a.stairLen + 0.15,
        lampSpots,
      );
    }
  }

  const czX = 7.4 * s;
  const czZ = 5.2 * s;
  lot.addBox(darkStone, 3.4 * s, 0.22, 2.8 * s, czX, 0.16, czZ);
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      lot.addProto(mats.woodWarm, PROTO_CYL8, czX + sx * 1.28 * s, 1.48 * s, czZ + sz * 0.98 * s, 0.095 * s, 2.65 * s, 0.095 * s);
    }
  }
  lot.add(
    mats.kawaraDark,
    hippedRoofGeometry(4.2 * s, 1.08 * s, 3.5 * s, 0.14 * s),
    czX,
    2.78 * s,
    czZ,
  );
  lot.addBox(paleStone, 1.55 * s, 0.68 * s, 1.05 * s, czX, 0.58 * s, czZ);
  lot.addBox(mats.shopGlass, 1.25 * s, 0.08 * s, 0.78 * s, czX, 0.90 * s, czZ);

  const hX = 0;
  const hZ = -3.8 * s;
  const hallW = 12.6 * s;
  const hallD = 8.4 * s;
  const podiumH = 1.15 * s;
  const wallBodyH = 3.85 * s;
  const yFloor = 0.10 + podiumH;
  const yEave = yFloor + wallBodyH;

  lot.addBox(darkStone, hallW + 1.6 * s, podiumH, hallD + 1.6 * s, hX, 0.10 + podiumH * 0.5, hZ);
  lot.addBox(mats.woodWarm, hallW + 2.1 * s, 0.14 * s, hallD + 2.1 * s, hX, yFloor, hZ);
  lot.addBox(mats.kaniRed ?? mats.accentRed, hallW + 2.1 * s, 0.08 * s, 0.08 * s, hX, yFloor + 0.62 * s, hZ + (hallD + 2.0 * s) * 0.5);

  const kohaiZ = hZ + hallD * 0.5 + 1.55 * s;
  for (let st = 0; st < 5; st++) {
    const stY = 0.12 + (st + 0.5) * (podiumH / 5);
    const stZ = kohaiZ + (4 - st) * 0.34 * s;
    lot.addBox(mats.woodWarm, 3.8 * s, podiumH / 5 + 0.04, 0.38 * s, hX, stY, stZ);
  }
  lot.addBox(mats.woodDark, 2.35 * s, 0.78 * s, 0.92 * s, hX, yFloor + 0.39 * s, hZ + hallD * 0.5 + 0.52 * s);
  lot.addBox(mats.archGoldTrim, 2.25 * s, 0.08 * s, 0.82 * s, hX, yFloor + 0.80 * s, hZ + hallD * 0.5 + 0.52 * s);

  lot.add(mats.shikkuiWall, box(hallW, wallBodyH, hallD, 3.2, 3.2), hX, yFloor + wallBodyH * 0.5, hZ);
  lot.addBox(mats.windowLitAmber, 4.4 * s, 2.45 * s, 0.12, hX, yFloor + 1.38 * s, hZ + hallD * 0.5 + 0.04);
  const colMat = mats.kaniRed ?? mats.woodWarm;
  for (let ci = -2; ci <= 2; ci++) {
    const cxCol = hX + ci * (hallW * 0.23);
    lot.addProto(colMat, PROTO_CYL12, cxCol, yFloor + wallBodyH * 0.5, hZ + hallD * 0.5 + 0.06, 0.14 * s, wallBodyH, 0.14 * s);
  }
  for (const sx of [-1, 1]) {
    lot.addProto(colMat, PROTO_CYL12, hX + sx * 2.1 * s, yFloor + wallBodyH * 0.46, kohaiZ + 0.35 * s, 0.135 * s, wallBodyH * 0.92, 0.135 * s);
  }
  const shimeY = yFloor + wallBodyH * 0.76;
  const shimeZ = kohaiZ + 0.35 * s;
  lot.addProto(mats.kaniGold ?? mats.woodWarm, PROTO_CYL8, hX, shimeY, shimeZ, 0.15 * s, 3.9 * s, 0.15 * s, 0, 0, Math.PI * 0.5);
  for (const sx of [-1.2, -0.4, 0.4, 1.2]) {
    lot.addBox(mats.vendWhite, 0.16 * s, 0.46 * s, 0.03, hX + sx * s, shimeY - 0.28 * s, shimeZ + 0.08 * s, 0, 0, 0.08);
  }

  const roofW = hallW + 3.4 * s;
  const roofD = hallD + 3.2 * s;
  const roofRise = 2.95 * s;
  lot.add(mats.kawaraDark, hippedRoofGeometry(roofW, roofRise, roofD, 0.22 * s), hX, yEave, hZ);
  lot.add(
    mats.kawaraDark,
    hippedRoofGeometry(5.4 * s, 1.15 * s, 3.6 * s, 0.16 * s),
    hX,
    yFloor + wallBodyH * 0.88,
    kohaiZ - 0.15 * s,
  );
  const ridgeY = yEave + roofRise + 0.08 * s;
  const ridgeSpan = Math.max(2.4 * s, (roofW - roofD) * 0.55);
  lot.addBox(mats.archGoldTrim, ridgeSpan + 1.4 * s, 0.22 * s, 0.28 * s, hX, ridgeY, hZ);
  for (let ki = -2; ki <= 2; ki++) {
    lot.addProto(
      mats.archGoldTrim,
      PROTO_CYL8,
      hX + ki * (ridgeSpan * 0.22),
      ridgeY + 0.20 * s,
      hZ,
      0.11 * s,
      0.92 * s,
      0.11 * s,
      Math.PI * 0.5,
      0,
      0,
    );
  }
  for (const sx of [-1, 1]) {
    const chigiX = hX + sx * (ridgeSpan * 0.5 + 0.35 * s);
    lot.addBox(mats.archGoldTrim, 0.10 * s, 1.45 * s, 0.16 * s, chigiX, ridgeY + 0.48 * s, hZ, 0.48, 0, 0);
    lot.addBox(mats.archGoldTrim, 0.10 * s, 1.45 * s, 0.16 * s, chigiX, ridgeY + 0.48 * s, hZ, -0.48, 0, 0);
  }

  for (const sx of [-1, 1]) {
    lot.addProto(mats.chochinCore ?? mats.warmLamp, PROTO_SPHERE10, hX + sx * 1.65 * s, yFloor + wallBodyH * 0.72, kohaiZ - 0.1 * s, 0.20 * s, 0.26 * s, 0.20 * s);
  }
  if (lampSpots) {
    const wp = localToWorld(a, hX, kohaiZ);
    lampSpots.push({
      x: wp.x,
      y: a.terraceY + yFloor + 2.6 * s,
      z: wp.z,
      groundY: a.terraceY + 0.12,
      radius: 22,
    });
  }

  if (layer.sacredGroves) {
    const grovePts = [
      [-halfW + 3.2 * s, halfD - 3.4 * s, 'pine', 1.32],
      [halfW - 3.2 * s, halfD - 3.4 * s, 'autumn', 1.24],
      [-halfW + 2.8 * s, -1.2 * s, 'leafy', 1.38],
      [halfW - 2.8 * s, -1.2 * s, 'pine', 1.35],
      [-halfW + 3.6 * s, -halfD + 2.8 * s, 'autumn', 1.28],
      [halfW - 3.6 * s, -halfD + 2.8 * s, 'leafy', 1.34],
      [0, -halfD + 2.2 * s, 'pine', 1.45],
    ];
    for (const [gx, gz, style, treeScale] of grovePts) {
      const tLot = lot.subContext(gx, gz, rnd() * Math.PI * 2, 0.08);
      addGardenTree(tLot, mats, 0, 0, treeScale * s, style, true);
    }
  }
}

// ============================================================================
// 2. PEDESTRIAN OVERPASS BRIDGE (`BW_OverpassBridge`)
// ============================================================================

function addOverpassStairFlight(lot, mats, anchor, {
  lx,
  yDeck,
  deckHalfW,
  style,
}) {
  const stairW = 1.32;
  const landingD = 1.65;
  const stairRun = Math.max(6.8, yDeck * 1.42);
  const zTop = deckHalfW + landingD;
  const zToe = zTop + stairRun;

  const toeWorld = localToWorld(anchor, lx, zToe);
  const footGroundY = terrainHeightAt(toeWorld.x, toeWorld.z) + 0.18;
  const relFootY = footGroundY - anchor.baseRoadY;
  const dropH = Math.max(2.0, yDeck - relFootY);

  const isWood = style === 'covered_wood';
  const structMat = isWood ? mats.woodDark : mats.darkMetal;
  const treadMat = isWood ? mats.woodWarm : mats.concrete;
  const railMat = style === 'glass_skywalk' ? mats.archGoldTrim : (isWood ? mats.woodWarm : mats.silverMetal);

  lot.addBox(structMat, stairW + 0.16, 0.24, landingD + deckHalfW * 2, lx, yDeck - 0.12, landingD * 0.5);
  lot.addBox(treadMat, stairW, 0.08, landingD, lx, yDeck + 0.02, deckHalfW + landingD * 0.5);
  lot.addBox(mats.tactileYellow, stairW - 0.24, 0.02, 0.32, lx, yDeck + 0.065, zTop - 0.22);

  const midZ = (zTop + zToe) * 0.5;
  const midY = (yDeck + relFootY) * 0.5;
  const pitch = Math.atan2(dropH, stairRun);
  const hyp = Math.hypot(stairRun, dropH);

  const midWorld = localToWorld(anchor, lx, midZ);
  const midGroundRel = terrainHeightAt(midWorld.x, midWorld.z) - anchor.baseRoadY;
  const midPostH = Math.max(1.2, midY - midGroundRel + 1.2);
  lot.addProto(structMat, PROTO_CYL12, lx, midY - midPostH * 0.5 - 0.15, midZ, 0.14, midPostH, 0.14);

  for (const sx of [-1, 1]) {
    const rx = lx + sx * (stairW * 0.5 + 0.05);
    lot.addBox(structMat, 0.10, 0.28, hyp + 0.2, rx, midY - 0.10, midZ, pitch, 0, 0);
    lot.addBox(railMat, 0.045, 0.045, hyp + 0.15, rx, midY + 0.96, midZ, pitch, 0, 0);
    lot.addBox(structMat, 0.03, 0.03, hyp + 0.15, rx, midY + 0.52, midZ, pitch, 0, 0);
    for (const f of [0.02, 0.26, 0.50, 0.74, 0.98]) {
      lot.addBox(
        structMat,
        0.04,
        1.02,
        0.04,
        rx,
        yDeck - dropH * f + 0.48,
        zTop + stairRun * f,
      );
    }
  }

  const steps = Math.max(14, Math.round(dropH / 0.19));
  const stepD = stairRun / steps;
  for (let i = 0; i < steps; i++) {
    const f = (i + 0.5) / steps;
    lot.addBox(
      treadMat,
      stairW,
      0.075,
      stepD + 0.05,
      lx,
      yDeck - dropH * f,
      zTop + stairRun * f,
    );
  }
  lot.addBox(mats.concrete, stairW + 0.24, 0.65, 1.35, lx, relFootY - 0.28, zToe + 0.55);
  lot.addBox(mats.tactileYellow, stairW - 0.22, 0.025, 0.34, lx, relFootY + 0.055, zToe + 0.35);
}

function buildOverpassBridgeLayer(mats, _rnd, layer, spec, lampSpots) {
  const a = resolveOverpassAnchor(layer, spec);
  const lot = new LotContext(a.cx, a.cz, a.yaw, a.baseRoadY);

  const span = a.span;
  const halfSpan = span * 0.5;
  const W = a.deckWidth;
  const halfW = W * 0.5;
  const yDeck = a.clearanceY;
  const style = layer.style ?? 'steel_truss';

  const isWood = style === 'covered_wood';
  const isGlass = style === 'glass_skywalk';
  const mainStructMat = isWood ? mats.woodDark : mats.darkMetal;
  const pierMat = isGlass ? (mats.charcoalGranite ?? mats.darkMetal) : (isWood ? mats.woodDark : mats.concrete);

  for (const sx of [-1, 1]) {
    const px = sx * halfSpan;
    const pWorld = localToWorld(a, px, 0);
    const groundRelY = terrainHeightAt(pWorld.x, pWorld.z) - a.baseRoadY;
    const pierBotY = Math.min(-2.2, groundRelY - 1.8);
    const pierTopY = yDeck - 0.18;
    const pierH = pierTopY - pierBotY;

    for (const sz of [-1, 1]) {
      const colZ = sz * Math.max(0.75, halfW - 0.32);
      lot.addProto(pierMat, PROTO_CYL12, px, (pierBotY + pierTopY) * 0.5, colZ, 0.26, pierH, 0.26);
      lot.addBox(mats.concrete, 0.72, 0.85, 0.72, px, groundRelY - 0.15, colZ);
    }
    lot.addBox(mainStructMat, 0.58, 0.42, W + 0.36, px, yDeck - 0.32, 0);
  }

  const totalDeckLen = span + 1.35;
  lot.addBox(mainStructMat, totalDeckLen, 0.38, W + 0.18, 0, yDeck - 0.20, 0);
  lot.addBox(isWood ? mats.woodWarm : mats.sidewalk, totalDeckLen - 0.12, 0.08, W - 0.14, 0, yDeck + 0.02, 0);
  if (!isWood) {
    lot.addBox(mats.tactileYellow, totalDeckLen - 0.6, 0.018, 0.28, 0, yDeck + 0.065, 0);
  }

  lot.addBox(mats.archGoldTrim, totalDeckLen, 0.055, W + 0.26, 0, yDeck - 0.39, 0);
  for (const lx of [-span * 0.22, span * 0.22]) {
    lot.addBox(mats.warmLamp, 0.65, 0.06, 0.22, lx, yDeck - 0.41, 0);
  }
  if (lampSpots) {
    lampSpots.push({
      x: a.cx,
      y: a.baseRoadY + yDeck - 0.4,
      z: a.cz,
      groundY: a.baseRoadY,
      radius: 20,
    });
  }

  if (style === 'steel_truss') {
    const railH = 1.24;
    const bays = Math.max(8, Math.round(totalDeckLen / 1.55));
    const bayW = totalDeckLen / bays;
    for (const sz of [-1, 1]) {
      const fz = sz * (halfW + 0.08);
      lot.addBox(mats.ivoryStone ?? mats.concrete, totalDeckLen, 0.34, 0.06, 0, yDeck - 0.18, fz);
      lot.addBox(mats.silverMetal, totalDeckLen, 0.065, 0.09, 0, yDeck + railH, fz);
      lot.addBox(mats.darkMetal, totalDeckLen, 0.05, 0.06, 0, yDeck + railH * 0.52, fz);
      for (let bi = 0; bi <= bays; bi++) {
        const bx = -totalDeckLen * 0.5 + bi * bayW;
        lot.addBox(mats.darkMetal, 0.065, railH, 0.065, bx, yDeck + railH * 0.5, fz);
        if (bi < bays) {
          const nx = bx + bayW;
          const up = bi % 2 === 0;
          lot.addStrut(
            mats.darkMetal,
            [bx, yDeck + (up ? 0.08 : railH - 0.04), fz],
            [nx, yDeck + (up ? railH - 0.04 : 0.08), fz],
            0.042,
          );
        }
      }
      for (const lx of [-span * 0.32, 0, span * 0.32]) {
        lot.addProto(mats.terraceLampGlow ?? mats.warmLamp, PROTO_SPHERE10, lx, yDeck + railH + 0.08, fz, 0.075, 0.075, 0.075);
      }
    }
  } else if (style === 'covered_wood') {
    const eaveH = 2.68;
    const posts = Math.max(5, Math.round(totalDeckLen / 2.6));
    for (const sz of [-1, 1]) {
      const fz = sz * (halfW - 0.06);
      lot.addBox(mats.woodWarm, totalDeckLen, 0.10, 0.12, 0, yDeck + 1.02, fz);
      lot.addBox(mats.woodDark, totalDeckLen, 0.22, 0.08, 0, yDeck + 0.16, fz);
      const slats = Math.round(totalDeckLen / 0.24);
      for (let si = 0; si <= slats; si++) {
        const sx = -totalDeckLen * 0.5 + (totalDeckLen * si) / slats;
        lot.addBox(mats.woodWarm, 0.032, 0.78, 0.04, sx, yDeck + 0.60, fz);
      }
      for (let pi = 0; pi <= posts; pi++) {
        const px = -totalDeckLen * 0.5 + 0.25 + ((totalDeckLen - 0.5) * pi) / posts;
        lot.addBox(mats.woodDark, 0.14, eaveH, 0.14, px, yDeck + eaveH * 0.5, fz);
      }
      lot.addBox(mats.woodDark, totalDeckLen + 0.4, 0.16, 0.16, 0, yDeck + eaveH, fz);
    }
    lot.add(
      mats.kawaraDark,
      hippedRoofGeometry(totalDeckLen + 1.4, 1.08, W + 1.15, 0.16),
      0,
      yDeck + eaveH + 0.06,
      0,
    );
    lot.addBox(
      mats.archGoldTrim,
      Math.max(2.0, totalDeckLen - W + 0.6),
      0.16,
      0.20,
      0,
      yDeck + eaveH + 1.18,
      0,
    );
    const lanternMat = mats.lanternWarms?.[0] ?? mats.warmLamp;
    for (const lx of [-span * 0.30, 0, span * 0.30]) {
      lot.addProto(mats.darkMetal, PROTO_CYL8, lx, yDeck + eaveH - 0.16, 0, 0.015, 0.28, 0.015);
      lot.addProto(lanternMat, PROTO_SPHERE10, lx, yDeck + eaveH - 0.42, 0, 0.18, 0.24, 0.18);
    }
  } else {
    const glassH = 2.85;
    const mullionN = Math.max(6, Math.round(totalDeckLen / 1.9));
    for (const sz of [-1, 1]) {
      const fz = sz * (halfW - 0.04);
      const glassPlane = new THREE.PlaneGeometry(totalDeckLen - 0.2, glassH - 0.24);
      if (sz < 0) glassPlane.rotateY(Math.PI);
      lot.add(mats.shopGlass, glassPlane, 0, yDeck + glassH * 0.5, fz);
      lot.addBox(mats.archGoldTrim, totalDeckLen, 0.06, 0.10, 0, yDeck + 1.08, fz);
      for (let mi = 0; mi <= mullionN; mi++) {
        const mx = -totalDeckLen * 0.5 + (totalDeckLen * mi) / mullionN;
        lot.addBox(mats.darkMetal, 0.07, glassH, 0.11, mx, yDeck + glassH * 0.5, fz);
      }
    }
    lot.addBox(mats.charcoalGranite ?? mats.darkMetal, totalDeckLen + 0.6, 0.22, W + 0.65, 0, yDeck + glassH + 0.10, 0);
    lot.addBox(mats.archGoldTrim, totalDeckLen + 0.66, 0.055, W + 0.72, 0, yDeck + glassH + 0.22, 0);
    lot.addBox(mats.shop3dLampWarm ?? mats.warmLamp, totalDeckLen - 0.8, 0.04, 0.26, 0, yDeck + glassH - 0.03, 0);
  }

  const stairCfg = layer.stairs ?? 'both';
  if (stairCfg === 'both' || stairCfg === 'left') {
    addOverpassStairFlight(lot, mats, a, {
      lx: -halfSpan,
      yDeck,
      deckHalfW: halfW,
      style,
    });
  }
  if (stairCfg === 'both' || stairCfg === 'right') {
    addOverpassStairFlight(lot, mats, a, {
      lx: halfSpan,
      yDeck,
      deckHalfW: halfW,
      style,
    });
  }
}

// ============================================================================
// 3. 4-TRACK EXPRESS + OUTER PASSING SIDINGS ELEVATED TRAMWAY (`BW_ElevatedTram`)
//    (`2面4線：中央直線通過快線2線 ＋ 両側待避線2線`)
// ============================================================================

function pierClearOfRoadways(wx, wz, spec) {
  if (spec.baseMode !== 'terrain_only') {
    if (wz >= 92 && Math.abs(wx - promenadeCenterX(Math.max(HILL.toeZ, wz))) < 11.5) return false;
    for (const ax of spec.roads.nsAvenueXs ?? []) {
      if (Math.abs(wx - secondaryAvenueX(ax, wz)) < 9.5) return false;
    }
    for (const az of [...(spec.roads.ewCrossZs ?? []), ...(spec.roads.northEwZs ?? [])]) {
      if (Math.abs(wz - ewAvenueZ(az, wx)) < 8.0) return false;
    }
  }
  if (Math.abs(wx) < 62 && wz > 36 && wz < 84) return false;
  return true;
}

const addTramCarBody = addRealisticTramCarBody;

function placeArticulatedTramTrain(mats, samples, totalLength, {
  centerArc,
  trackOffsetFn,
  dir = 1,
  deckHeightOffset,
  carScheme = 'retro_cream_green',
  contactWireOffset = 4.88,
}) {
  if (totalLength < 34) return;
  const clampedArc = Math.max(16, Math.min(totalLength - 16, centerArc));
  const offAt = typeof trackOffsetFn === 'function' ? trackOffsetFn : () => trackOffsetFn;

  let liveryLower = mats.dragonJade ?? mats.awningGreen;
  let liveryUpper = mats.kaniCream ?? mats.vendWhite;
  let stripeMat = mats.archGoldTrim;
  if (carScheme === 'vermilion_express') {
    liveryLower = mats.kaniRed ?? mats.accentRed;
    liveryUpper = mats.kaniCream ?? mats.vendWhite;
    stripeMat = mats.archGoldTrim;
  } else if (carScheme === 'modern_silver') {
    liveryLower = mats.silverMetal;
    liveryUpper = mats.vendWhite;
    stripeMat = mats.awningNavy ?? mats.darkMetal;
  }

  const halfSpacing = 6.62;
  const frontArc = clampedArc + dir * halfSpacing;
  const rearArc = clampedArc - dir * halfSpacing;

  const placeAtArc = (arc, extraYaw, fn) => {
    const p = samplePathAtArc(samples, arc);
    const lx = offAt(arc);
    const ds = 1.5;
    const dlxDs = (offAt(Math.min(totalLength, arc + ds)) - offAt(Math.max(0, arc - ds))) / (2 * ds);
    const localCurveYaw = -Math.atan2(dlxDs, 1);
    const nx = p.tz;
    const nz = -p.tx;
    const wx = p.x + nx * lx;
    const wz = p.z + nz * lx;
    const wy = p.y + deckHeightOffset;
    const lot = new LotContext(wx, wz, p.yaw + localCurveYaw + extraYaw, wy);
    fn(lot);
  };

  const headYaw = dir > 0 ? 0 : Math.PI;
  const tailYaw = dir > 0 ? Math.PI : 0;

  placeAtArc(frontArc, headYaw, (lot) => {
    addTramCarBody(lot, mats, {
      railTopY: 0.25,
      liveryLower,
      liveryUpper,
      stripeMat,
      hasCabFront: true,
      isHead: true,
      withPantograph: true,
      contactWireRelY: contactWireOffset,
    });
  });

  placeAtArc(clampedArc, headYaw, (lot) => {
    lot.addBox(mats.darkMetal, 2.24, 2.18, 1.24, 0, 0.25 + 1.78, 0);
    for (const gz of [-0.38, 0, 0.38]) {
      lot.addBox(mats.carTrimBlack ?? mats.darkMetal, 2.32, 2.24, 0.14, 0, 0.25 + 1.78, gz);
    }
    lot.addBox(mats.darkMetal, 2.32, 0.26, 1.95, 0, 0.25 + 0.34, 0);
  });

  placeAtArc(rearArc, tailYaw, (lot) => {
    addTramCarBody(lot, mats, {
      railTopY: 0.25,
      liveryLower,
      liveryUpper,
      stripeMat,
      hasCabFront: true,
      isHead: false,
      withPantograph: false,
      contactWireRelY: contactWireOffset,
    });
  });
}

/**
 * Adds 3D railway turnout switch hardware (`分岐器`: extended switch bearers, manganese-steel frog `轍叉`,
 * twin guard/check rails `護輪軌条`, and trackside electric point machine `電気転轍機`).
 */
function addRailwayTurnoutHardware(mats, samples, {
  toeArc,
  frogArc,
  side,
  deckH,
}) {
  const halfGauge = 1.435 * 0.5;
  // 1. Switch toe point machine (`電気転轍機`) + yellow/blue switch target indicator
  const pToe = samplePathAtArc(samples, toeArc);
  const toeLot = new LotContext(pToe.x, pToe.z, pToe.yaw, pToe.y + deckH);
  const machX = side * (2.05 + halfGauge + 0.72);
  toeLot.addBox(mats.darkMetal, 0.52, 0.28, 0.86, machX, 0.24, 0);
  toeLot.addBox(mats.silverMetal, 0.72, 0.06, 0.08, side * (2.05 + halfGauge + 0.28), 0.18, 0);
  toeLot.addProto(mats.darkMetal, PROTO_CYL8, machX + side * 0.26, 0.52, 0.25, 0.03, 0.58, 0.03);
  toeLot.addBox(mats.tactileYellow, 0.22, 0.22, 0.04, machX + side * 0.26, 0.78, 0.25);

  // 2. Manganese-steel crossing frog (`轍叉・クロッシング`) + guard rails (`護輪軌条`) + long switch timbers
  const pFrog = samplePathAtArc(samples, frogArc);
  const frogLot = new LotContext(pFrog.x, pFrog.z, pFrog.yaw, pFrog.y + deckH);
  const frogX = side * (2.05 + halfGauge);
  frogLot.addBox(mats.darkMetal, 0.28, 0.15, 2.45, frogX, 0.185, 0);
  // Check/guard rails flanking opposite rails across the frog throat
  frogLot.addBox(mats.silverMetal, 0.06, 0.14, 2.15, side * (2.05 - halfGauge + 0.12), 0.19, 0);
  frogLot.addBox(mats.silverMetal, 0.06, 0.14, 2.15, side * (2.05 + halfGauge * 3 - 0.12), 0.19, 0);
  for (const dz of [-1.6, -0.8, 0, 0.8, 1.6]) {
    frogLot.addBox(mats.woodDark, 4.15, 0.10, 0.26, side * 2.95, 0.135, dz);
  }
}

/**
 * Builds `スタック前駅 (Stack-Mae Station)` supporting both **4-Track Passing Station (`2面4線：中央快線＋両側待避線`)**
 * and 2-Track (`2面2線`) configurations!
 */
function buildTramStation(mats, st, lampSpots) {
  const lot = new LotContext(st.cx, st.cz, st.yaw, st.groundY);
  const ry = st.railBaseY - st.groundY;
  const py = st.platformY - st.groundY; // ry + 0.92
  const stLen = st.length; // 56.0 m for 4-track, 50.0 m for 2-track
  const halfLen = stLen * 0.5;
  const isQuad = Boolean(st.isQuad);
  const platInner = st.platInner ?? (isQuad ? 7.45 : 3.40);
  const platOuter = st.platOuter ?? (isQuad ? 10.95 : 6.82);
  const stairCenter = st.stairCenter ?? (isQuad ? 12.22 : 8.15);
  const platW = platOuter - platInner;
  const platCx = (platInner + platOuter) * 0.5;

  // 1. Elevated Station Rigid-Frame Portal Substructure (`高架駅ラーメン橋脚`)
  // Leaves `lz in [-7.6, +7.6]` (`15.2 m` central span) 100% clear on the Stack <-> Shotengai plaza axis!
  if (st.isElevated) {
    const portalZs = isQuad ? [-23.0, -7.8, 7.8, 23.0] : [-20.5, -7.2, 7.2, 20.5];
    const colXs = isQuad ? [4.06, 9.45] : [5.35];
    for (const pz of portalZs) {
      lot.addBox(mats.concrete, platOuter * 2 + 0.45, 0.78, 1.24, 0, ry - 0.64, pz);
      lot.addBox(mats.archGoldTrim, platOuter * 2 + 0.52, 0.06, 1.28, 0, ry - 0.25, pz);
      for (const sx of [-1, 1]) {
        for (const absColX of colXs) {
          const colX = sx * absColX;
          const colTop = absColX > 7.0 ? (py - 0.22) : (ry - 0.64);
          const colBot = -1.2;
          const colH = colTop - colBot;
          lot.addBox(mats.charcoalGranite ?? mats.darkMetal, 0.88, colH, 0.92, colX, (colBot + colTop) * 0.5, pz);
          lot.addBox(mats.ivoryStone ?? mats.concrete, 1.24, 0.50, 1.28, colX, 0.25, pz);
        }
        const outerCol = colXs[colXs.length - 1];
        lot.addStrut(mats.darkMetal, [sx * outerCol, ry - 1.35, pz], [sx * (platOuter - 0.25), py - 0.24, pz], 0.15);
      }
    }
    // Warm plaza soffit light strips under the wide station deck
    const soffitW = isQuad ? 11.8 : 6.2;
    for (const sz of [-15.4, 0, 15.4]) {
      lot.addBox(mats.shop3dLampWarm ?? mats.warmLamp, soffitW, 0.06, 0.36, 0, ry - 1.79, sz);
    }
    if (lampSpots) {
      lampSpots.push({
        x: st.cx,
        y: st.groundY + ry - 1.8,
        z: st.cz,
        groundY: st.groundY + 0.12,
        radius: isQuad ? 34 : 28,
      });
    }
  }

  // 2. Center Express Track Acoustic & High-Speed Safety Separation Barriers (`中央通過線防護柵`)
  // Separates the 2 straight center express tracks (`±2.05 m`) from the 2 outer passing sidings (`±6.10 m`)!
  if (isQuad) {
    const fenceX = 4.06;
    const fenceLen = stLen - 1.6;
    const fBaseY = ry + 0.12;
    for (const sx of [-1, 1]) {
      const fx = sx * fenceX;
      lot.addBox(mats.concrete, 0.24, 0.32, fenceLen, fx, fBaseY + 0.10, 0);
      lot.addBox(mats.silverMetal, 0.08, 0.06, fenceLen, fx, fBaseY + 1.08, 0);
      lot.addBox(mats.darkMetal, 0.06, 0.05, fenceLen, fx, fBaseY + 0.68, 0);
      // Yellow/black high-speed express warning stripe (`通過電車注意`)
      lot.addBox(mats.tactileYellow, 0.10, 0.06, fenceLen, fx, fBaseY + 0.92, 0);
      const postCount = Math.round(fenceLen / 2.8);
      for (let pi = 0; pi <= postCount; pi++) {
        const pz = -fenceLen * 0.5 + (fenceLen * pi) / postCount;
        lot.addBox(mats.darkMetal, 0.09, 1.04, 0.09, fx, fBaseY + 0.58, pz);
      }
    }
  }

  // 3. Twin Outer Side Platforms (`待避線ホーム`) serving the Outer Passing Sidings!
  for (const side of [-1, 1]) {
    const px = side * platCx;
    const deckSubH = st.isElevated ? 0.42 : (py + 0.35);
    lot.addBox(mats.concrete, platW, deckSubH, stLen, px, py - deckSubH * 0.5, 0);
    lot.add(mats.promenadePaver ?? mats.sidewalk, box(platW - 0.08, 0.08, stLen - 0.12, 2.8, 2.8), px, py + 0.04, 0);
    lot.addBox(mats.ivoryStone ?? mats.concrete, 0.34, 0.12, stLen, side * (platInner + 0.14), py + 0.03, 0);
    lot.addBox(mats.tactileYellow, 0.30, 0.022, stLen - 0.8, side * (platInner + 0.58), py + 0.085, 0);

    const wallSpans = st.isElevated
      ? [[-halfLen + 0.4, -3.65], [0.25, halfLen - 0.4]]
      : [[-halfLen + 0.4, -3.0], [3.0, halfLen - 0.4]];
    const wallX = side * (platOuter - 0.10);
    for (const [wz0, wz1] of wallSpans) {
      const wLen = wz1 - wz0;
      const wzMid = (wz0 + wz1) * 0.5;
      lot.addBox(mats.charcoalGranite ?? mats.darkMetal, 0.16, 0.48, wLen, wallX, py + 0.30, wzMid);
      lot.addBox(mats.silverMetal, 0.10, 0.06, wLen, wallX, py + 2.18, wzMid);
      const glassG = new THREE.PlaneGeometry(wLen - 0.16, 1.60);
      glassG.rotateY(side > 0 ? -Math.PI * 0.5 : Math.PI * 0.5);
      lot.add(mats.shopGlass, glassG, wallX, py + 1.35, wzMid);
      const mullions = Math.max(2, Math.round(wLen / 2.4));
      for (let mi = 0; mi <= mullions; mi++) {
        const mz = wz0 + (wLen * mi) / mullions;
        lot.addBox(mats.darkMetal, 0.12, 2.14, 0.08, wallX, py + 1.12, mz);
      }
    }
    for (const endSign of [-1, 1]) {
      lot.addBox(mats.darkMetal, platW - 0.16, 1.12, 0.08, px, py + 0.62, endSign * (halfLen - 0.12));
      lot.addBox(mats.silverMetal, platW - 0.12, 0.06, 0.11, px, py + 1.18, endSign * (halfLen - 0.12));
    }

    const signMat = mats.tramStationSign ?? mats.shotengaiBanner;
    for (const sz of [-14.0, 14.0]) {
      const sxSign = side * (platInner + 1.72);
      lot.addProto(mats.darkMetal, PROTO_CYL8, sxSign, py + 1.35, sz - 1.35, 0.055, 2.55, 0.055);
      lot.addProto(mats.darkMetal, PROTO_CYL8, sxSign, py + 1.35, sz + 1.35, 0.055, 2.55, 0.055);
      lot.addBox(mats.archGoldTrim, 0.18, 0.78, 3.36, sxSign, py + 2.34, sz);
      lot.add(signMat, signBox(3.22, 0.68, 0.20), sxSign, py + 2.34, sz, 0, Math.PI * 0.5, 0);

      lot.addBox(mats.woodWarm, 0.56, 0.07, 2.25, sxSign, py + 0.48, sz);
      lot.addBox(mats.woodWarm, 0.07, 0.42, 2.25, sxSign + side * 0.24, py + 0.72, sz);
      lot.addBox(mats.darkMetal, 0.48, 0.40, 0.08, sxSign, py + 0.28, sz - 0.92);
      lot.addBox(mats.darkMetal, 0.48, 0.40, 0.08, sxSign, py + 0.28, sz + 0.92);
    }

    for (const gz of [-2.85, -0.85]) {
      lot.addBox(mats.silverMetal, 0.24, 0.96, 0.78, side * (platOuter - 0.52), py + 0.54, gz);
      lot.addBox(mats.shop3dCoolerGlow ?? mats.vendFace, 0.25, 0.12, 0.26, side * (platOuter - 0.52), py + 1.03, gz + 0.18);
    }
    addDetailedVendingCluster(lot, mats, {
      x: side * (platOuter - 0.62),
      y: py + 0.04,
      z: -6.8,
      yaw: -side * Math.PI * 0.5,
      count: 2,
      withBin: true,
      seed: side > 0 ? 11 : 23,
    });
    // Overhead suspended illuminated station platform clock (`駅ホーム時計`)
    if (mats.stationClock) {
      lot.addBox(mats.darkMetal, 0.08, 0.75, 0.08, side * platCx, py + 3.48, -2.2);
      lot.add(mats.stationClock, signBox(0.56, 0.56, 0.14, 0.02, 0.02), side * platCx, py + 2.94, -2.2);
    }
  }

  // 4. Wide-Span Gull-Wing Steel, Cedar & Glass Station Canopy (`2面4線 大屋根キャノピー`)
  const canopyLen = stLen - 2.4;
  const canopyY = py + 3.96; // = railBaseY + 4.88 m
  const ribZs = isQuad ? [-24, -16, -8, 0, 8, 16, 24] : [-21, -14, -7, 0, 7, 14, 21];
  const skyHalfW = isQuad ? 4.25 : 2.25;
  const skyApexY = canopyY + (isQuad ? 0.96 : 0.68);

  for (const rz of ribZs) {
    for (const side of [-1, 1]) {
      lot.addProto(mats.darkMetal, PROTO_CYL12, side * (platOuter - 0.55), py + 2.0, rz, 0.14, 3.92, 0.14);
      if (isQuad) {
        // Slim inner steel column along express/siding divider (`lx = ±4.06 m`) supporting wide 22.8 m arch!
        lot.addProto(mats.darkMetal, PROTO_CYL12, side * 4.06, ry + (canopyY + 0.62 - ry) * 0.5, rz, 0.11, canopyY + 0.62 - ry, 0.11);
      }
      lot.addStrut(mats.darkMetal, [side * (platOuter + 0.48), canopyY - 0.24, rz], [side * skyHalfW, canopyY + 0.58, rz], 0.15);
      lot.addStrut(mats.darkMetal, [side * skyHalfW, canopyY + 0.58, rz], [0, skyApexY, rz], 0.14);
    }
  }

  for (const side of [-1, 1]) {
    const outerX = platOuter + 0.48;
    const innerX = skyHalfW;
    const wingSpan = outerX - innerX;
    const wingW = Math.hypot(wingSpan, 0.82);
    const wingCx = side * ((outerX + innerX) * 0.5);
    const tilt = -side * Math.atan2(0.82, wingSpan);
    lot.add(mats.galvaCharcoal ?? mats.darkMetal, box(wingW, 0.14, canopyLen, 2.4, 2.4), wingCx, canopyY + 0.18, 0, 0, 0, tilt);
    lot.add(mats.woodWarm, box(wingW - 0.25, 0.05, canopyLen - 0.3, 2.4, 2.4), wingCx, canopyY + 0.09, 0, 0, 0, tilt);
    lot.addBox(mats.archGoldTrim, 0.09, 0.20, canopyLen + 0.12, side * outerX, canopyY - 0.20, 0);
    lot.addBox(mats.shop3dLampWarm ?? mats.warmLamp, 0.24, 0.05, canopyLen - 1.6, side * platCx, canopyY + 0.02, 0);

    if (lampSpots) {
      for (const lzSpot of [-15, 0, 15]) {
        const wp = localToWorld(st, side * platCx, lzSpot);
        lampSpots.push({
          x: wp.x,
          y: st.groundY + canopyY,
          z: wp.z,
          groundY: st.platformY,
          radius: 19,
        });
      }
    }
  }

  // Central glazed skylight clerestory arching directly over the 2 straight center Express tracks!
  const skyGlass = new THREE.PlaneGeometry(skyHalfW * 2, canopyLen - 0.4);
  skyGlass.rotateX(-Math.PI * 0.5);
  lot.add(mats.shopGlass, skyGlass, 0, skyApexY - 0.08, 0);
  lot.addBox(mats.darkMetal, 0.20, 0.18, canopyLen, 0, skyApexY, 0);
  lot.addBox(mats.archGoldTrim, 0.24, 0.05, canopyLen + 0.1, 0, skyApexY + 0.11, 0);

  // 5. North (facing The Stack) & South (facing Shotengai) Monumental Forecourt Staircases
  if (st.isElevated) {
    const stairW = 2.16;
    const stairRun = 14.5;
    const dropH = py - 0.14;
    const pitch = Math.atan2(dropH, stairRun);
    const hyp = Math.hypot(stairRun, dropH);

    for (const side of [-1, 1]) {
      const sx = side * stairCenter;
      const bridgeW = (stairCenter + stairW * 0.5) - (platOuter - 0.05);
      const bridgeCx = side * ((platOuter - 0.05 + stairCenter + stairW * 0.5) * 0.5);
      lot.addBox(mats.darkMetal, bridgeW, 0.36, 3.65, bridgeCx, py - 0.18, -1.75);
      lot.add(mats.promenadePaver ?? mats.sidewalk, box(bridgeW - 0.08, 0.08, 3.55, 2.4, 2.4), bridgeCx, py + 0.04, -1.75);
      lot.addBox(mats.tactileYellow, stairW - 0.32, 0.022, 0.34, sx, py + 0.085, -0.22);

      lot.addBox(mats.darkMetal, bridgeW + 0.25, 0.12, 3.85, bridgeCx, py + 2.85, -1.75);
      lot.addBox(mats.archGoldTrim, bridgeW + 0.30, 0.05, 3.90, bridgeCx, py + 2.92, -1.75);
      for (const lzPost of [-3.45, 0.0]) {
        lot.addBox(mats.darkMetal, 0.10, 2.85, 0.10, side * (stairCenter + stairW * 0.5 - 0.06), py + 1.42, lzPost);
      }
      lot.addBox(mats.silverMetal, bridgeW, 1.10, 0.08, bridgeCx, py + 0.60, -3.52);

      lot.addProto(mats.charcoalGranite ?? mats.darkMetal, PROTO_CYL12, sx, (py - 0.3) * 0.5, -1.75, 0.28, py + 0.6, 0.28);
      lot.addProto(mats.charcoalGranite ?? mats.darkMetal, PROTO_CYL12, sx, (py * 0.52 - 0.2) * 0.5, stairRun * 0.48, 0.24, py * 0.52 + 0.6, 0.24);

      const midZ = stairRun * 0.5;
      const midY = (py + 0.14) * 0.5;
      for (const rs of [-1, 1]) {
        const rx = sx + rs * (stairW * 0.5 + 0.07);
        lot.addBox(mats.darkMetal, 0.14, 0.38, hyp + 0.25, rx, midY - 0.14, midZ, pitch, 0, 0);
        lot.addBox(mats.archGoldTrim, 0.055, 0.055, hyp + 0.20, rx, midY + 1.02, midZ, pitch, 0, 0);
        lot.addBox(mats.silverMetal, 0.035, 0.035, hyp + 0.20, rx, midY + 0.56, midZ, pitch, 0, 0);
        for (const f of [0.02, 0.22, 0.42, 0.62, 0.82, 0.98]) {
          lot.addBox(mats.darkMetal, 0.05, 1.06, 0.05, rx, py - dropH * f + 0.50, stairRun * f);
        }
      }

      const steps = Math.max(24, Math.round(dropH / 0.175));
      const treadD = stairRun / steps;
      for (let si = 0; si < steps; si++) {
        const f = (si + 0.5) / steps;
        lot.addBox(
          mats.ivoryStone ?? mats.concrete,
          stairW,
          0.09,
          treadD + 0.06,
          sx,
          py - dropH * f,
          stairRun * f,
        );
      }

      lot.addBox(mats.ivoryStone ?? mats.concrete, stairW + 0.56, 0.48, 2.25, sx, -0.06, stairRun + 1.05);
      lot.addBox(mats.tactileYellow, stairW - 0.28, 0.025, 0.36, sx, 0.19, stairRun + 0.45);
      if (mats.stationClock) {
        lot.add(mats.stationClock, signBox(0.52, 0.52, 0.12, 0.02, 0.02), sx, py + 2.52, -3.58);
      }
      for (const bs of [-1, 1]) {
        const bx = sx + bs * (stairW * 0.5 + 0.18);
        const bz = stairRun + 1.85;
        lot.addBox(mats.darkMetal, 0.14, 0.86, 0.14, bx, 0.56, bz);
        lot.addBox(mats.terraceLampGlow ?? mats.warmLamp, 0.16, 0.22, 0.16, bx, 0.96, bz);
      }
      // Station forecourt civic furniture (`駅前ポスト・掲示板・バス停`)
      const wpPost = localToWorld(st, sx + side * 2.35, stairRun + 1.45);
      addJapanesePostbox(mats, wpPost.x, wpPost.z, st.groundY + 0.02, st.yaw + (side > 0 ? Math.PI * 0.5 : -Math.PI * 0.5));
      const wpBoard = localToWorld(st, sx + side * 2.45, stairRun - 1.65);
      addCommunityNoticeboard(mats, wpBoard.x, wpBoard.z, st.groundY + 0.02, st.yaw + (side > 0 ? Math.PI * 0.5 : -Math.PI * 0.5));
      if (side < 0) {
        const wpBus = localToWorld(st, sx - 2.85, stairRun + 5.2);
        addJapaneseBusStop(mats, wpBus.x, wpBus.z, st.groundY + 0.02, st.yaw + Math.PI, lampSpots);
      }
    }
  }

  // 6. Compact 4-stall station-side parking lot (`駅前駐車場`) for vehicle scale & proportion comparison
  {
    const lotW = 13.2;
    const lotD = 9.4;
    const wpPark = localToWorld(st, -(platOuter + lotD * 0.5 + 1.0), -14.5);
    const parkLot = new LotContext(wpPark.x, wpPark.z, st.yaw - Math.PI * 0.5, st.groundY);
    const seq = [0.05, 0.25, 0.55, 0.85, 0.15, 0.45, 0.75, 0.95];
    let idx = 0;
    const detRnd = () => seq[(idx++) % seq.length];
    buildMonthlyParkingLot(parkLot, mats, detRnd, {
      w: lotW,
      d: lotD,
      signSeed: 7,
      surfaceY: 0.14,
      fillAll: true,
    });
  }
}

/**
 * Builds the entire `BW_ElevatedTram` PCG layer:
 * - Center 2 straight Express tracks (`lx = ±2.05 m`)
 * - Outer 2 Passing Siding tracks (`待避線`, `lx = ±6.10 m`, diverging smoothly via S-curve turnouts in
 *   `passing_4track` mode or running full-length with crossovers in `full_4track` mode)
 * - Flaring concrete viaduct box-girder + twin-column portal piers + 4-track catenary + `スタック前駅` + trains.
 */
function buildElevatedTramLayer(mats, _rnd, layer, spec, lampSpots) {
  const {
    samples,
    totalLength,
    centerArc,
    trackLayout,
    isQuad,
    passingHalfLen,
    station,
  } = resolveTramPath(layer);
  if (samples.length < 2 || totalLength < 20) return;

  const isElevated = layer.mode !== 'ground_tram' && (layer.deckHeight ?? 8.2) >= 4.2;
  const deckH = isElevated ? (layer.deckHeight ?? 8.2) : 0.14;
  const expressAbs = 2.05;
  const sidingMaxAbs = 6.10; // 4.05 m outward from straight center express tracks!
  const halfGauge = 1.435 * 0.5;

  // Turnout S-curve geometry for `passing_4track` (`±passingHalfLen` around `centerArc`)
  const turnoutLen = Math.min(64.0, passingHalfLen * 0.48);
  const parallelHalf = Math.max(32.0, passingHalfLen - turnoutLen);
  const loopStartArc = Math.max(4.0, centerArc - passingHalfLen);
  const loopEndArc = Math.min(totalLength - 4.0, centerArc + passingHalfLen);

  const loopBlendAt = (s) => {
    if (!isQuad) return 0;
    if (trackLayout === 'full_4track') return 1;
    const d = Math.abs(s - centerArc);
    if (d >= passingHalfLen) return 0;
    if (d <= parallelHalf) return 1;
    return smoothstep01((passingHalfLen - d) / Math.max(1.0, turnoutLen));
  };

  const sidingAbsAt = (s) => expressAbs + (sidingMaxAbs - expressAbs) * loopBlendAt(s);
  const outerTrackAbsAt = (s) => (isQuad ? sidingAbsAt(s) : expressAbs);

  // 1. Flaring Concrete Box-Girder Viaduct OR Ground Grass Reserve
  const deckStep = trackLayout === 'passing_4track' ? 3.5 : 6.0;
  if (isElevated) {
    const lowerSpine = extrudePathRibbon(samples, 0, totalLength, {
      stepLen: deckStep,
      offset: 0,
      width: (s) => (outerTrackAbsAt(s) + 0.20) * 2,
      yBottom: deckH - 1.76,
      yTop: deckH - 1.28,
      withBottom: true,
    });
    if (lowerSpine) mats.roofConcrete.add(lowerSpine);

    const upperSpine = extrudePathRibbon(samples, 0, totalLength, {
      stepLen: deckStep,
      offset: 0,
      width: (s) => (outerTrackAbsAt(s) + 1.60) * 2,
      yBottom: deckH - 1.30,
      yTop: deckH - 0.36,
      withBottom: true,
    });
    if (upperSpine) mats.concrete.add(upperSpine);

    const deckSlab = extrudePathRibbon(samples, 0, totalLength, {
      stepLen: deckStep,
      offset: 0,
      width: (s) => (outerTrackAbsAt(s) + 2.42) * 2,
      yBottom: deckH - 0.38,
      yTop: deckH,
      withBottom: true,
    });
    if (deckSlab) mats.concrete.add(deckSlab);

    const parapetCuts = station
      ? [[station.arc - station.length * 0.5 - 0.25, station.arc + station.length * 0.5 + 0.25]]
      : [];
    const parapetSpans = subtractArcSpans(0, totalLength, parapetCuts);

    for (const side of [-1, 1]) {
      for (const [ps0, ps1] of parapetSpans) {
        const wallGeo = extrudePathRibbon(samples, ps0, ps1, {
          stepLen: deckStep,
          offset: (s) => side * (outerTrackAbsAt(s) + 2.29),
          width: 0.26,
          yBottom: deckH - 0.36,
          yTop: deckH + 1.08,
        });
        if (wallGeo) (mats.ivoryStone ?? mats.concrete).add(wallGeo);

        const capGeo = extrudePathRibbon(samples, ps0, ps1, {
          stepLen: deckStep,
          offset: (s) => side * (outerTrackAbsAt(s) + 2.29),
          width: 0.32,
          yBottom: deckH + 1.08,
          yTop: deckH + 1.15,
        });
        if (capGeo) mats.darkMetal.add(capGeo);

        const stripeGeo = extrudePathRibbon(samples, ps0, ps1, {
          stepLen: deckStep,
          offset: (s) => side * (outerTrackAbsAt(s) + 2.43),
          width: 0.04,
          yBottom: deckH - 0.16,
          yTop: deckH - 0.06,
        });
        if (stripeGeo) mats.archGoldTrim.add(stripeGeo);
      }
    }

    // Viaduct Piers: Twin-column rigid-frame piers under 4-track zones, T-head hammerhead piers under 2-track zones!
    let pierIdx = 0;
    for (let s = 18; s <= totalLength - 18; s += 28) {
      if (station && Math.abs(s - station.arc) < station.length * 0.5 + 8.5) continue;
      const p = samplePathAtArc(samples, s);
      if (!pierClearOfRoadways(p.x, p.z, spec)) continue;

      const outAbs = outerTrackAbsAt(s);
      const pLot = new LotContext(p.x, p.z, p.yaw, p.y);
      const colTop = deckH - 1.72;
      const colBot = -2.2;
      const colH = colTop - colBot;

      if (outAbs > 3.6) {
        // Wide 4-track twin-column portal pier (`複柱ラーメン橋脚`)
        const colSpanX = outAbs - 1.65;
        for (const sx of [-1, 1]) {
          pLot.addBox(mats.concrete, 1.18, colH, 1.24, sx * colSpanX, (colBot + colTop) * 0.5, 0);
          pLot.addBox(mats.charcoalGranite ?? mats.plazaBorder, 1.52, 0.56, 1.58, sx * colSpanX, 0.24, 0);
        }
        pLot.addBox(mats.concrete, (outAbs + 1.15) * 2, 0.62, 1.48, 0, deckH - 1.88, 0);
        pLot.addBox(mats.concrete, (outAbs + 1.85) * 2, 0.44, 1.42, 0, deckH - 1.48, 0);
      } else {
        // Classic 2-track hammerhead T-pier
        pLot.addBox(mats.concrete, 1.85, colH, 1.24, 0, (colBot + colTop) * 0.5, 0);
        pLot.addBox(mats.charcoalGranite ?? mats.plazaBorder, 2.28, 0.58, 1.62, 0, 0.24, 0);
        pLot.addBox(mats.concrete, 4.45, 0.52, 1.48, 0, deckH - 1.96, 0);
        pLot.addBox(mats.concrete, 6.95, 0.46, 1.42, 0, deckH - 1.52, 0);
      }

      if (pierIdx % 2 === 0 && Math.abs(p.x) < 360) {
        pLot.addBox(mats.warmLamp, outAbs > 3.6 ? 1.8 : 0.95, 0.06, 0.28, 0, deckH - 1.78, 3.2);
        if (lampSpots) {
          lampSpots.push({
            x: p.x + p.tx * 3.2,
            y: p.y + deckH - 1.8,
            z: p.z + p.tz * 3.2,
            groundY: p.y + 0.10,
            radius: 25,
          });
        }
      }
      pierIdx += 1;
    }
  } else {
    const turfGeo = extrudePathRibbon(samples, 0, totalLength, {
      stepLen: deckStep,
      offset: 0,
      width: (s) => (outerTrackAbsAt(s) + 1.90) * 2,
      yBottom: -0.22,
      yTop: 0.11,
      tileW: 3.0,
      tileL: 3.0,
    });
    if (turfGeo) mats.parkGrass.add(turfGeo);
    for (const side of [-1, 1]) {
      const curbGeo = extrudePathRibbon(samples, 0, totalLength, {
        stepLen: deckStep,
        offset: (s) => side * (outerTrackAbsAt(s) + 2.03),
        width: 0.26,
        yBottom: -0.20,
        yTop: 0.18,
      });
      if (curbGeo) mats.plazaBorder.add(curbGeo);
    }
  }

  // 2A. Center 2 Straight Express Tracks (`中央直線快線`, `lx = ±2.05 m`, full length `0..totalLength`)
  for (const side of [-1, 1]) {
    const tc = side * expressAbs;
    const ballastGeo = extrudePathRibbon(samples, 0, totalLength, {
      stepLen: 6.0, offset: tc, width: 2.48, yBottom: deckH - 0.02, yTop: deckH + 0.12,
    });
    if (ballastGeo) mats.plazaBorder.add(ballastGeo);

    for (const rs of [-1, 1]) {
      const railGeo = extrudePathRibbon(samples, 0, totalLength, {
        stepLen: 5.0, offset: tc + rs * halfGauge, width: 0.085, yBottom: deckH + 0.11, yTop: deckH + 0.25,
      });
      if (railGeo) mats.silverMetal.add(railGeo);
    }
  }

  // 2B. Outer 2 Passing Siding Tracks (`両側待避線`, `lx = ±6.10 m` through station + S-curve turnouts!)
  if (isQuad) {
    const sStart = trackLayout === 'full_4track' ? 0 : loopStartArc;
    const sEnd = trackLayout === 'full_4track' ? totalLength : loopEndArc;
    const railStep = trackLayout === 'full_4track' ? 5.0 : 2.2;

    for (const side of [-1, 1]) {
      const ballastGeo = extrudePathRibbon(samples, sStart, sEnd, {
        stepLen: railStep,
        offset: (s) => side * sidingAbsAt(s),
        width: 2.48,
        yBottom: deckH - 0.02,
        yTop: deckH + 0.118,
      });
      if (ballastGeo) mats.plazaBorder.add(ballastGeo);

      for (const rs of [-1, 1]) {
        const railGeo = extrudePathRibbon(samples, sStart, sEnd, {
          stepLen: railStep,
          offset: (s) => side * sidingAbsAt(s) + rs * halfGauge,
          width: 0.085,
          yBottom: deckH + 0.11,
          yTop: deckH + 0.252,
        });
        if (railGeo) mats.silverMetal.add(railGeo);
      }

      if (trackLayout === 'passing_4track') {
        // West & East turnout switch hardware (`分岐器`: frog where `sidingAbs - 2.05 = 1.435` -> `blend ≈ 0.354`, `t ≈ 0.40`)
        const westFrogArc = loopStartArc + turnoutLen * 0.40;
        const eastFrogArc = loopEndArc - turnoutLen * 0.40;
        addRailwayTurnoutHardware(mats, samples, {
          toeArc: loopStartArc + 3.5,
          frogArc: westFrogArc,
          side,
          deckH,
        });
        addRailwayTurnoutHardware(mats, samples, {
          toeArc: loopEndArc - 3.5,
          frogArc: eastFrogArc,
          side,
          deckH,
        });
      } else if (trackLayout === 'full_4track' && totalLength >= 260) {
        // In `full_4track` mode, build double crossover turnouts (`渡り線`) between express & local tracks on both sides of station!
        for (const endDir of [-1, 1]) {
          const x0Arc = centerArc + endDir * 44;
          const x1Arc = centerArc + endDir * 98;
          const a0 = Math.min(x0Arc, x1Arc);
          const a1 = Math.max(x0Arc, x1Arc);
          if (a0 < 10 || a1 > totalLength - 10) continue;
          const crossOff = (s) => {
            const u = smoothstep01((s - a0) / (a1 - a0));
            const blend = endDir > 0 ? (1 - u) : u;
            return side * (expressAbs + (sidingMaxAbs - expressAbs) * blend);
          };
          const crossBallast = extrudePathRibbon(samples, a0, a1, {
            stepLen: 2.2, offset: crossOff, width: 2.2, yBottom: deckH - 0.01, yTop: deckH + 0.116,
          });
          if (crossBallast) mats.plazaBorder.add(crossBallast);
          for (const rs of [-1, 1]) {
            const crossRail = extrudePathRibbon(samples, a0, a1, {
              stepLen: 2.2, offset: (s) => crossOff(s) + rs * halfGauge, width: 0.082, yBottom: deckH + 0.11, yTop: deckH + 0.251,
            });
            if (crossRail) mats.silverMetal.add(crossRail);
          }
          addRailwayTurnoutHardware(mats, samples, {
            toeArc: endDir > 0 ? a1 - 3.0 : a0 + 3.0,
            frogArc: (a0 + a1) * 0.5 + endDir * 6.0,
            side,
            deckH,
          });
        }
      }
    }
  }

  // Precast concrete sleepers (`PC枕木`) across both Center Express tracks & Outer Passing Sidings
  for (let s = 1.0; s <= totalLength - 1.0; s += 1.6) {
    const p = samplePathAtArc(samples, s);
    const sLot = new LotContext(p.x, p.z, p.yaw, p.y + deckH);
    sLot.addBox(mats.concrete, 2.18, 0.09, 0.24, -expressAbs, 0.135, 0);
    sLot.addBox(mats.concrete, 2.18, 0.09, 0.24, expressAbs, 0.135, 0);
    if (isQuad) {
      const sAbs = sidingAbsAt(s);
      if (sAbs > expressAbs + 0.35) {
        sLot.addBox(mats.concrete, 2.18, 0.09, 0.24, -sAbs, 0.135, 0);
        sLot.addBox(mats.concrete, 2.18, 0.09, 0.24, sAbs, 0.135, 0);
      }
    }
  }

  // 3. 4-Track Overhead Catenary Portal Frames & Contact/Messenger Wires (`4線門型架線柱・架線`)
  const contactWireRelY = 4.88;
  const messengerWireRelY = 5.42;
  const mastArcs = [];
  for (let s = 12; s <= totalLength - 10; s += 30) {
    mastArcs.push(s);
  }
  if (mastArcs.length < 2 || totalLength - mastArcs[mastArcs.length - 1] > 14) {
    mastArcs.push(totalLength - 8);
  }

  const mastWorldPin = (arc, lx, relY) => {
    const p = samplePathAtArc(samples, arc);
    const nx = p.tz;
    const nz = -p.tx;
    return [
      p.x + nx * lx,
      p.y + deckH + relY,
      p.z + nz * lx,
    ];
  };

  for (const s of mastArcs) {
    const insideStation = station && Math.abs(s - station.arc) < station.length * 0.5 + 1.2;
    if (insideStation) continue;
    const p = samplePathAtArc(samples, s);
    const outAbs = outerTrackAbsAt(s);
    const mastX = outAbs + 2.08;
    const mLot = new LotContext(p.x, p.z, p.yaw, p.y + deckH);
    const mastH = 5.82;
    for (const side of [-1, 1]) {
      mLot.addBox(mats.darkMetal, 0.20, mastH, 0.20, side * mastX, mastH * 0.5 - 0.05, 0);
      mLot.addStrut(mats.darkMetal, [side * mastX, mastH - 0.92, 0], [side * (mastX - 1.05), mastH - 0.12, 0], 0.085);
    }
    // Wide steel portal crossbeam spanning 2 or 4 tracks + porcelain insulators per active track!
    mLot.addBox(mats.darkMetal, mastX * 2 + 0.28, 0.16, 0.16, 0, mastH - 0.12, 0);
    const activeOffsets = outAbs > expressAbs + 0.5
      ? [-outAbs, -expressAbs, expressAbs, outAbs]
      : [-expressAbs, expressAbs];
    for (const tc of activeOffsets) {
      mLot.addProto(mats.acUnit, PROTO_CYL8, tc, messengerWireRelY + 0.10, 0, 0.05, 0.22, 0.05);
      mLot.addBox(mats.silverMetal, 0.04, messengerWireRelY - contactWireRelY, 0.04, tc, (messengerWireRelY + contactWireRelY) * 0.5, 0);
    }
  }

  for (let i = 0; i < mastArcs.length - 1; i++) {
    const sA = mastArcs[i];
    const sB = mastArcs[i + 1];
    const bothInsideStation = station
      && Math.abs(sA - station.arc) < station.length * 0.5
      && Math.abs(sB - station.arc) < station.length * 0.5;

    // Continuous wires over the 2 straight center Express tracks
    for (const tc of [-expressAbs, expressAbs]) {
      mats.wire.add(overheadWireGeometry(mastWorldPin(sA, tc, contactWireRelY), mastWorldPin(sB, tc, contactWireRelY), 0.02, 0.018));
      if (!bothInsideStation) {
        mats.wire.add(overheadWireGeometry(mastWorldPin(sA, tc, messengerWireRelY), mastWorldPin(sB, tc, messengerWireRelY), 0.22, 0.015));
      }
    }
    // Wires over the 2 outer Passing Sidings whenever active on this span
    if (isQuad && (loopBlendAt(sA) > 0.01 || loopBlendAt(sB) > 0.01)) {
      for (const side of [-1, 1]) {
        const offA = side * sidingAbsAt(sA);
        const offB = side * sidingAbsAt(sB);
        mats.wire.add(overheadWireGeometry(mastWorldPin(sA, offA, contactWireRelY), mastWorldPin(sB, offB, contactWireRelY), 0.02, 0.018));
        if (!bothInsideStation) {
          mats.wire.add(overheadWireGeometry(mastWorldPin(sA, offA, messengerWireRelY), mastWorldPin(sB, offB, messengerWireRelY), 0.22, 0.015));
        }
      }
    }
  }

  // 4. `スタック前駅 (Stack-Mae Station)` + Trackside 3-Aspect Railway Signals + `踏切` Level Crossings
  if (station) {
    buildTramStation(mats, station, lampSpots);
    for (const [endSign, sigCol] of [[-1, mats.towerBeacon ?? mats.carTaillampOn ?? mats.accentRed], [1, mats.warmLamp]]) {
      const sigArc = station.arc + endSign * (station.length * 0.5 + 8.5);
      if (sigArc > 8 && sigArc < totalLength - 8) {
        const sp = samplePathAtArc(samples, sigArc);
        const sigLot = new LotContext(sp.x, sp.z, sp.yaw + (endSign > 0 ? 0 : Math.PI), sp.y + deckH);
        const sigX = outerTrackAbsAt(sigArc) + 1.25;
        sigLot.addProto(mats.darkMetal, PROTO_CYL8, sigX, 1.85, 0, 0.055, 3.65, 0.055);
        sigLot.addBox(mats.darkMetal, 0.34, 0.96, 0.22, sigX, 3.42, 0);
        sigLot.addProto(sigCol, PROTO_CYL8, sigX, 3.66, 0.12, 0.08, 0.04, 0.08, Math.PI * 0.5, 0, 0);
        sigLot.addProto(mats.tactileYellow, PROTO_CYL8, sigX, 3.42, 0.12, 0.08, 0.04, 0.08, Math.PI * 0.5, 0, 0);
      }
    }
  }

  // Automatic Japanese `踏切` (Fumikiri) yellow/black level-crossing gates when running at grade (`ground_tram`)
  if (!isElevated) {
    for (const crossX of [-182, 0, 182]) {
      let bestS = -1;
      let bestDist = 999;
      for (let s = 12; s <= totalLength - 12; s += 3.0) {
        const p = samplePathAtArc(samples, s);
        const d = Math.abs(p.x - crossX);
        if (d < bestDist) {
          bestDist = d;
          bestS = s;
        }
      }
      if (bestS > 0 && bestDist < 4.5 && (!station || Math.abs(bestS - station.arc) > station.length * 0.5 + 10)) {
        const cp = samplePathAtArc(samples, bestS);
        const fLot = new LotContext(cp.x, cp.z, cp.yaw, cp.y);
        const trackEdge = outerTrackAbsAt(bestS) + 1.75;
        // Timber/rubber level-crossing road deck across tracks
        fLot.addBox(mats.asphaltApron ?? mats.darkMetal, trackEdge * 2 - 0.6, 0.14, 7.6, 0, deckH + 0.16, 0);
        for (const side of [-1, 1]) {
          const gx = side * trackEdge;
          const gz = side * 4.4;
          // Yellow-and-black striped alarm mast (`踏切警報機`) + X crossbuck (`踏切警標`) + barrier boom (`遮断かん`)
          for (let b = 0; b < 7; b++) {
            fLot.addProto(b % 2 === 0 ? mats.tactileYellow : mats.darkMetal, PROTO_CYL8, gx, 0.28 + b * 0.44, gz, 0.055, 0.44, 0.055);
          }
          fLot.addBox(mats.tactileYellow, 0.92, 0.14, 0.04, gx, 2.86, gz, 0, 0, 0.72);
          fLot.addBox(mats.tactileYellow, 0.92, 0.14, 0.04, gx, 2.86, gz, 0, 0, -0.72);
          const redGlow = mats.towerBeacon ?? mats.carTaillampOn ?? mats.accentRed;
          fLot.addProto(redGlow, PROTO_CYL8, gx - 0.22, 2.24, gz + side * 0.10, 0.09, 0.05, 0.09, Math.PI * 0.5, 0, 0);
          fLot.addProto(redGlow, PROTO_CYL8, gx + 0.22, 2.24, gz + side * 0.10, 0.09, 0.05, 0.09, Math.PI * 0.5, 0, 0);
          // Raised safety barrier pole at 72 deg (road open to traffic)
          fLot.addBox(mats.tactileYellow, 0.06, 3.4, 0.06, gx, 2.45, gz - side * 0.55, side * 0.28, 0, 0);
        }
      }
    }
  }

  // 5. Overtaking Express & Waiting Siding Trains (`trainCount = 0..8`)
  const count = Math.max(0, Math.min(8, Math.round(layer.trainCount ?? 3)));
  const primaryScheme = layer.carScheme ?? 'retro_cream_green';
  const expressScheme = primaryScheme === 'vermilion_express' ? 'modern_silver' : 'vermilion_express';

  let trainSpecs;
  if (isQuad) {
    trainSpecs = [
      // Train 0: Local train (`待避列車`) stopped at North Siding Platform (`lx = +6.10 m`) facing Eastbound!
      { arc: centerArc, offFn: (s) => sidingAbsAt(s), dir: 1, scheme: primaryScheme },
      // Train 1: High-Speed Express (`快線通過列車`) roaring straight down Center Express Track (`lx = +2.05 m`), overtaking Train 0!
      { arc: centerArc - 7.0, offFn: expressAbs, dir: 1, scheme: expressScheme },
      // Train 2: Opposite Westbound Local (`待避列車`) stopped at South Siding Platform (`lx = -6.10 m`)!
      { arc: centerArc + 4.0, offFn: (s) => -sidingAbsAt(s), dir: -1, scheme: primaryScheme },
      // Train 3: Opposite Westbound Express (`快線通過列車`) approaching on Center Express Track (`lx = -2.05 m`)!
      { arc: Math.min(totalLength - 28, centerArc + 52.0), offFn: -expressAbs, dir: -1, scheme: 'modern_silver' },
      { arc: Math.max(28, centerArc - 210), offFn: expressAbs, dir: 1, scheme: primaryScheme },
      { arc: Math.min(totalLength - 28, centerArc + 240), offFn: -expressAbs, dir: -1, scheme: expressScheme },
      { arc: Math.max(28, centerArc - 390), offFn: -expressAbs, dir: -1, scheme: primaryScheme },
      { arc: Math.min(totalLength - 28, centerArc + 410), offFn: expressAbs, dir: 1, scheme: 'modern_silver' },
    ];
  } else {
    trainSpecs = [
      { arc: centerArc, offFn: expressAbs, dir: 1, scheme: primaryScheme },
      { arc: Math.min(totalLength - 28, centerArc + 66), offFn: -expressAbs, dir: -1, scheme: primaryScheme },
      { arc: Math.max(28, centerArc - 195), offFn: expressAbs, dir: 1, scheme: expressScheme },
      { arc: Math.min(totalLength - 28, centerArc + 235), offFn: -expressAbs, dir: -1, scheme: primaryScheme },
      { arc: Math.max(28, centerArc - 380), offFn: -expressAbs, dir: -1, scheme: 'modern_silver' },
      { arc: Math.min(totalLength - 28, centerArc + 410), offFn: expressAbs, dir: 1, scheme: primaryScheme },
    ];
  }

  for (let ti = 0; ti < Math.min(count, trainSpecs.length); ti++) {
    const ts = trainSpecs[ti];
    placeArticulatedTramTrain(mats, samples, totalLength, {
      centerArc: ts.arc,
      trackOffsetFn: ts.offFn,
      dir: ts.dir,
      deckHeightOffset: deckH,
      carScheme: ts.scheme,
      contactWireOffset: contactWireRelY,
    });
  }
}

// ============================================================================
// 4. CUSTOM SPLINE STREET CORRIDOR (`BW_StreetCorridor`)
// ============================================================================

function corridorLotClear(wx, wz, ownerId, spec) {
  if (Math.abs(wx) < 154 && wz > -119 && wz < 139) return false;
  for (let i = 1; i < PLOTS.length; i++) {
    const p = PLOTS[i];
    if (Math.abs(wx - p.x) < 124 && Math.abs(wz - p.z) < 81) return false;
  }
  if (insidePcgExclusionZone(wx, wz, 3.5, ownerId)) return false;

  if (spec.baseMode !== 'terrain_only') {
    if (wz > HILL.toeZ - 6 && Math.abs(wx - promenadeCenterX(wz)) < 22.5) return false;
    for (const ax of spec.roads.nsAvenueXs ?? []) {
      if (Math.abs(wx - secondaryAvenueX(ax, wz)) < 19.5) return false;
    }
    for (const az of [...(spec.roads.ewCrossZs ?? []), ...(spec.roads.northEwZs ?? [])]) {
      if (Math.abs(wz - ewAvenueZ(az, wx)) < 17.5) return false;
    }
  }
  return true;
}

function buildStreetCorridorLayer(mats, rnd, layer, spec, lampSpots) {
  const samples = sampleCatmullRom2D(layer.points, 3.5);
  if (samples.length < 2) return;
  const totalLength = samples[samples.length - 1].arc;
  if (totalLength < 10) return;

  const roadW = layer.roadWidth ?? 6.4;
  const roadHalf = roadW * 0.5;
  const walkW = layer.sidewalkWidth ?? 2.0;
  const zone = layer.zone ?? 'yokocho';
  const isPedestrianPaver = zone === 'shotengai' || zone === 'yokocho';

  const roadGeo = extrudePathRibbon(samples, 0, totalLength, {
    stepLen: 3.5,
    offset: 0,
    width: roadW,
    yBottom: -0.24,
    yTop: isPedestrianPaver ? 0.105 : 0.098,
    tileW: isPedestrianPaver ? 3.2 : 0,
    tileL: isPedestrianPaver ? 3.2 : 0,
    followCrossTerrain: !isPedestrianPaver,
  });
  if (roadGeo) (isPedestrianPaver ? (mats.promenadePaver ?? mats.road) : mats.road).add(roadGeo);

  if (walkW >= 0.6) {
    for (const side of [-1, 1]) {
      const swGeo = extrudePathRibbon(samples, 0, totalLength, {
        stepLen: 3.5,
        offset: side * (roadHalf + walkW * 0.5),
        width: walkW,
        yBottom: -0.35,
        yTop: 0.195,
        tileW: isPedestrianPaver ? 2.6 : 0,
        tileL: isPedestrianPaver ? 2.6 : 0,
        followCrossTerrain: true,
      });
      if (swGeo) (isPedestrianPaver ? (mats.promenadePaver ?? mats.sidewalk) : mats.sidewalk).add(swGeo);

      const curbGeo = extrudePathRibbon(samples, 0, totalLength, {
        stepLen: 3.5,
        offset: side * (roadHalf + 0.08),
        width: 0.16,
        yBottom: -0.20,
        yTop: 0.215,
        followCrossTerrain: true,
      });
      if (curbGeo) mats.concrete.add(curbGeo);

      if (zone === 'shotengai' && walkW >= 1.4) {
        const tacGeo = extrudePathRibbon(samples, 0.8, totalLength - 0.8, {
          stepLen: 3.5,
          offset: side * (roadHalf + 0.65),
          width: 0.26,
          yBottom: 0.19,
          yTop: 0.212,
          followCrossTerrain: true,
        });
        if (tacGeo) mats.tactileYellow.add(tacGeo);
      }
    }
  }

  if (!isPedestrianPaver && roadW >= 5.2) {
    for (let s = 5.0; s < totalLength - 5.0; s += 8.5) {
      const dashGeo = extrudePathRibbon(samples, s - 1.6, s + 1.6, {
        stepLen: 1.6,
        offset: 0,
        width: 0.14,
        yBottom: 0.092,
        yTop: 0.112,
        followCrossTerrain: true,
      });
      if (dashGeo) mats.roadPaint.add(dashGeo);
    }
  }

  if (layer.lamps) {
    let lampSeq = 0;
    const lampStep = isPedestrianPaver ? 22 : 28;
    for (let s = 10; s <= totalLength - 8; s += lampStep) {
      const p = samplePathAtArc(samples, s);
      const side = (lampSeq % 2 === 0) ? 1 : -1;
      const curbOff = side * (roadHalf + Math.min(0.55, Math.max(0.25, walkW * 0.35)));
      const lx = p.x + p.tz * curbOff;
      const lz = p.z - p.tx * curbOff;
      const gy = terrainHeightAt(lx, lz) + 0.19;

      if (isPedestrianPaver && mats.streetFlags?.length) {
        const flagB = mats.streetFlags[lampSeq % mats.streetFlags.length];
        addShotengaiLamp(mats, lx, lz, side, flagB, 0.03, gy, p.yaw);
        if (lampSpots) {
          lampSpots.push({ x: lx, y: gy + 4.35, z: lz, groundY: p.y + 0.10, radius: 22 });
        }
      } else {
        const lLot = new LotContext(lx, lz, p.yaw, gy);
        lLot.addBox(mats.darkMetal, 0.11, 5.2, 0.11, 0, 2.3, 0);
        lLot.addBox(mats.warmLamp, 0.32, 0.16, 0.44, -side * 0.38, 4.85, 0);
        if (lampSpots) {
          lampSpots.push({ x: lx, y: gy + 4.8, z: lz, groundY: p.y + 0.10, radius: 22 });
        }
      }
      lampSeq += 1;
    }
  }

  if (zone === 'road_only') return;

  if (zone === 'tree_boulevard') {
    let treeSeq = 0;
    for (let s = 7; s <= totalLength - 7; s += 13.5) {
      const p = samplePathAtArc(samples, s);
      for (const side of [-1, 1]) {
        const u = side * (roadHalf + walkW + 0.95);
        const tx = p.x + p.tz * u;
        const tz = p.z - p.tx * u;
        if (!corridorLotClear(tx, tz, layer.id, spec)) continue;
        const gy = terrainHeightAt(tx, tz);
        const pLot = new LotContext(tx, tz, p.yaw, gy);
        pLot.addBox(mats.concrete, 1.08, 0.48, 1.28, 0, 0.10, 0);
        addGardenTree(pLot, mats, 0, 0, 1.05 + rnd() * 0.25, (treeSeq++ % 4 === 0) ? 'autumn' : 'leafy', true);
      }
    }
    return;
  }

  let signCursor = 3;
  const lotD = zone === 'residential' ? 11.6 : 11.2;
  const setback = roadHalf + walkW + lotD * 0.5 + 0.36;

  for (const side of [-1, 1]) {
    let cursor = 6.5;
    while (cursor < totalLength - 7.5) {
      let lotW;
      if (zone === 'residential') {
        lotW = 9.4 + rnd() * 2.6;
      } else if (zone === 'yokocho') {
        lotW = 6.6 + rnd() * 2.2;
      } else {
        lotW = 7.8 + rnd() * 2.6;
      }
      if (cursor + lotW > totalLength - 5.5) break;

      const midS = cursor + lotW * 0.5;
      const p = samplePathAtArc(samples, midS);
      const cx = p.x + p.tz * (side * setback);
      const cz = p.z - p.tx * (side * setback);
      const lotYaw = p.yaw + (side > 0 ? -Math.PI * 0.5 : Math.PI * 0.5);

      if (corridorLotClear(cx, cz, layer.id, spec)) {
        const hw = (lotW - 0.24) * 0.5;
        const cosL = Math.cos(lotYaw);
        const sinL = Math.sin(lotYaw);
        const zToe = lotD * 0.5 + 0.95;
        const walkYL = terrainHeightAt(cx - hw * cosL + zToe * sinL, cz + hw * sinL + zToe * cosL) + 0.19;
        const walkYR = terrainHeightAt(cx + hw * cosL + zToe * sinL, cz - hw * sinL + zToe * cosL) + 0.19;
        const lotBaseY = cz > HILL.toeZ ? Math.max(walkYL, walkYR) + 0.24 : 0.04;
        const lot = new LotContext(cx, cz, lotYaw, lotBaseY);

        if (cz > HILL.toeZ - 2) {
          addHillsideRetainingBase(lot, mats, {
            w: lotW - 0.22,
            d: lotD,
            depthDown: 3.8,
            style: zone === 'residential' ? 'residential' : 'commercial',
            walkYL,
            walkYR,
            rampDepth: 0.98,
          });
        }

        signCursor = (signCursor + 1) % (mats.sleeveSigns?.length || 16);
        if (zone === 'residential') {
          buildRandomIkkodate(lot, mats, rnd, { lotW: lotW - 0.2, lotD, tier: 2 });
        } else if (zone === 'yokocho') {
          if (rnd() < 0.58) {
            buildMachiyaShop(lot, mats, rnd, { w: lotW - 0.25, d: lotD - 0.4, detail: true, signSeed: signCursor });
          } else {
            buildShotengaiBuilding(lot, mats, rnd, { w: lotW - 0.25, d: lotD, storeys: 2 + (rnd() < 0.4 ? 1 : 0), detail: true, signSeed: signCursor });
          }
          const frontZ = lotD * 0.5 + 0.30;
          addChochinRow(lot, mats, {
            x0: -lotW * 0.34,
            x1: lotW * 0.34,
            y: 2.94,
            z: frontZ,
            count: Math.max(2, Math.round(lotW / 2.5)),
            red: rnd() < 0.6,
            rich: true,
            seed: signCursor,
            tall: true,
          });
          if (rnd() < 0.65) {
            addSleeveSign(lot, mats, signCursor + 3, { x: lotW * 0.38, y: 4.4, z: frontZ - 0.1 });
          }
        } else {
          const roll = rnd();
          if (roll < 0.20 && lotW >= 8.6) {
            buildKissatenCorner(lot, mats, rnd, { w: lotW - 0.28, d: lotD - 0.5, detail: true });
          } else if (roll < 0.46) {
            buildMachiyaShop(lot, mats, rnd, { w: lotW - 0.25, d: lotD - 0.4, detail: true, signSeed: signCursor });
          } else {
            buildShotengaiBuilding(lot, mats, rnd, {
              w: lotW - 0.25,
              d: lotD,
              storeys: rnd() < 0.55 ? 3 : 4,
              detail: true,
              signSeed: signCursor,
            });
          }
        }
      }

      cursor += lotW + 0.38;
    }
  }
}

/**
 * Executes all enabled `spec.pcgLayers` in order, pushing geometry into shared `mats` buckets.
 */
export function buildPcgLayers(mats, rnd, spec, lampSpots = null) {
  const layers = spec?.pcgLayers;
  if (!Array.isArray(layers) || layers.length === 0) return;

  for (const layer of layers) {
    if (!layer || !layer.enabled) continue;
    if (layer.kind === 'shrine') {
      buildHilltopShrineLayer(mats, rnd, layer, spec, lampSpots);
    } else if (layer.kind === 'overpass') {
      buildOverpassBridgeLayer(mats, rnd, layer, spec, lampSpots);
    } else if (layer.kind === 'tram') {
      buildElevatedTramLayer(mats, rnd, layer, spec, lampSpots);
    } else if (layer.kind === 'corridor') {
      buildStreetCorridorLayer(mats, rnd, layer, spec, lampSpots);
    }
  }
}
