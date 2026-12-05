// High-detail procedural Japanese Electric Tram (`江ノ電 300形` / `1000形` inspired) coachwork,
// hollow furnished interior, curved front cab, bogies, underbody equipment, and diamond pantograph.
// All geometry pushes directly into `street.js` shared PBR `Bucket`s for Web, ThreeRT, and Cycles.

import * as THREE from 'three';

function ensureClean(geom) {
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

// Shared unit primitives
const CYL12 = ensureClean(new THREE.CylinderGeometry(1, 1, 1, 12));
const CYL8 = ensureClean(new THREE.CylinderGeometry(1, 1, 1, 8));
const WHEEL_AXLE = (() => {
  const g = new THREE.CylinderGeometry(1, 1, 1, 16);
  g.rotateZ(Math.PI * 0.5);
  return ensureClean(g);
})();
const WHEEL_FLANGE = (() => {
  const g = new THREE.CylinderGeometry(1.12, 1.12, 1, 16);
  g.rotateZ(Math.PI * 0.5);
  return ensureClean(g);
})();
const SPHERE10 = ensureClean(new THREE.SphereGeometry(1, 10, 8));

/**
 * Builds a single extruded shell geometry (in XY plane, extruded along Z, then rotated to sit along +Z)
 * for one side wall with real rectangular window & door cutouts!
 */
function buildSideWallWithHoles({
  zStart,
  zEnd,
  yBottom,
  yTop,
  thickness = 0.08,
  windowRects = [], // [{ z0, z1, y0, y1 }] strictly inside [zStart, zEnd] x [yBottom, yTop]
}) {
  const shape = new THREE.Shape();
  shape.moveTo(zStart, yBottom);
  shape.lineTo(zEnd, yBottom);
  shape.lineTo(zEnd, yTop);
  shape.lineTo(zStart, yTop);
  shape.closePath();

  const addHole = (z0, z1, y0, y1, r = 0.06) => {
    const hole = new THREE.Path();
    const rr = Math.min(r, (z1 - z0) * 0.25, (y1 - y0) * 0.25);
    hole.moveTo(z0 + rr, y0);
    hole.lineTo(z1 - rr, y0);
    if (rr > 0.005) hole.quadraticCurveTo(z1, y0, z1, y0 + rr);
    hole.lineTo(z1, y1 - rr);
    if (rr > 0.005) hole.quadraticCurveTo(z1, y1, z1 - rr, y1);
    hole.lineTo(z0 + rr, y1);
    if (rr > 0.005) hole.quadraticCurveTo(z0, y1, z0, y1 - rr);
    hole.lineTo(z0, y0 + rr);
    if (rr > 0.005) hole.quadraticCurveTo(z0, y0, z0 + rr, y0);
    hole.closePath();
    shape.holes.push(hole);
  };

  for (const w of windowRects) addHole(w.z0, w.z1, w.y0, w.y1, 0.065);

  const geom = new THREE.ExtrudeGeometry(shape, {
    depth: thickness,
    bevelEnabled: false,
    curveSegments: 4,
  });
  // ExtrudeGeometry is in XY with Z=[0, thickness].
  // Rotate -90 deg around Y so local X becomes +Z (along car), local Z becomes -X (wall thickness), local Y stays Y!
  geom.translate(0, 0, -thickness * 0.5);
  geom.rotateY(-Math.PI * 0.5);
  return ensureClean(geom);
}

/**
 * Builds a smooth arched domed roof shell (`carW` wide, `carL` long) with rounded eaves.
 */
function buildDomedRoofGeometry(carW, carL, domeH = 0.28, eaveDrop = 0.06) {
  const halfW = carW * 0.5;
  const shape = new THREE.Shape();
  shape.moveTo(-halfW, 0);
  shape.lineTo(-halfW, eaveDrop);
  shape.bezierCurveTo(
    -halfW * 0.96, domeH * 0.86,
    -halfW * 0.45, domeH,
    0, domeH,
  );
  shape.bezierCurveTo(
    halfW * 0.45, domeH,
    halfW * 0.96, domeH * 0.86,
    halfW, eaveDrop,
  );
  shape.lineTo(halfW, 0);
  shape.closePath();

  const geom = new THREE.ExtrudeGeometry(shape, {
    depth: carL,
    bevelEnabled: true,
    bevelThickness: 0.08,
    bevelSize: 0.04,
    bevelSegments: 3,
    curveSegments: 10,
  });
  geom.translate(0, 0, -carL * 0.5);
  return ensureClean(geom);
}

/**
 * Builds a curved front/rear Enoden-style rounded cab nose apron (below the windshield).
 */
function buildCurvedNoseGeometry(carW, height, bowDepth = 0.24) {
  const halfW = carW * 0.5;
  const shape = new THREE.Shape();
  shape.moveTo(-halfW, 0);
  shape.lineTo(halfW, 0);
  shape.quadraticCurveTo(halfW, bowDepth, halfW * 0.62, bowDepth);
  shape.quadraticCurveTo(0, bowDepth * 1.25, -halfW * 0.62, bowDepth);
  shape.quadraticCurveTo(-halfW, bowDepth, -halfW, 0);
  shape.closePath();

  const geom = new THREE.ExtrudeGeometry(shape, {
    depth: height,
    bevelEnabled: true,
    bevelThickness: 0.035,
    bevelSize: 0.03,
    bevelSegments: 2,
    curveSegments: 8,
  });
  // Extrude is along Z=[0, height]; rotate -90 deg around X so height becomes +Y, bow points toward +Z
  geom.rotateX(-Math.PI * 0.5);
  return ensureClean(geom);
}

/**
 * Builds a curved HVAC roof unit shroud.
 */
function buildHvacShroudGeometry(w = 1.56, h = 0.30, l = 2.65) {
  const hw = w * 0.5;
  const shape = new THREE.Shape();
  shape.moveTo(-hw, 0);
  shape.lineTo(-hw + 0.06, h * 0.78);
  shape.quadraticCurveTo(-hw + 0.14, h, -hw * 0.65, h);
  shape.lineTo(hw * 0.65, h);
  shape.quadraticCurveTo(hw - 0.14, h, hw - 0.06, h * 0.78);
  shape.lineTo(hw, 0);
  shape.closePath();

  const geom = new THREE.ExtrudeGeometry(shape, {
    depth: l,
    bevelEnabled: true,
    bevelThickness: 0.05,
    bevelSize: 0.03,
    bevelSegments: 2,
    curveSegments: 6,
  });
  geom.translate(0, 0, -l * 0.5);
  return ensureClean(geom);
}

/**
 * Builds one detailed car of an articulated 2-car Enoden-style Japanese electric tram.
 * Oriented along `+lz` (front cab nose at `+halfL`).
 */
export function addRealisticTramCarBody(lot, mats, {
  carLen = 12.1,
  carW = 2.48,
  railTopY = 0.25,
  liveryLower,
  liveryUpper,
  stripeMat,
  hasCabFront = true,
  isHead = true,
  withPantograph = false,
  contactWireRelY = 4.88,
}) {
  const yFloor = railTopY + 0.72;
  const yWaist = yFloor + 0.90;
  const yWinTop = yWaist + 1.04;
  const yRoof = yWinTop + 0.34;
  const halfW = carW * 0.5;
  const halfL = carLen * 0.5;

  const darkSteel = mats.carUndercarriage ?? mats.darkMetal;
  const trimBlack = mats.carTrimBlack ?? mats.darkMetal;
  const silver = mats.silverMetal;
  const glass = mats.carGlass ?? mats.shopGlass;
  const clearLens = mats.carClearLens ?? glass;

  // ------------------------------------------------------------------ 1. Bogies & Underbody
  const bogieCenters = [-halfL + 2.35, halfL - 2.35];
  for (const bz of bogieCenters) {
    // Bogie bolster & sideframes
    lot.addBox(darkSteel, carW - 0.42, 0.20, 2.08, 0, railTopY + 0.42, bz);
    for (const sx of [-1, 1]) {
      // Sideframe beam
      lot.addBox(darkSteel, 0.14, 0.22, 2.18, sx * 0.92, railTopY + 0.36, bz);
      // Central helical coil spring pair
      for (const sz of [-0.14, 0.14]) {
        lot.addProto(silver, CYL8, sx * 0.92, railTopY + 0.52, bz + sz, 0.065, 0.20, 0.065);
      }
    }
    // Twin flanged steel wheelsets (1.435 m gauge -> ±0.7175 m)
    for (const wz of [-0.72, 0.72]) {
      // Steel axle
      lot.addProto(darkSteel, WHEEL_AXLE, 0, railTopY + 0.34, bz + wz, 0.055, 1.62, 0.055);
      for (const sx of [-1, 1]) {
        // Wheel tread + inner flange
        lot.addProto(silver, WHEEL_AXLE, sx * 0.72, railTopY + 0.34, bz + wz, 0.095, 0.34, 0.34);
        lot.addProto(darkSteel, WHEEL_FLANGE, sx * 0.67, railTopY + 0.34, bz + wz, 0.025, 0.34, 0.34);
        // Outer axlebox bearing housing
        lot.addBox(darkSteel, 0.14, 0.18, 0.22, sx * 0.92, railTopY + 0.34, bz + wz);
      }
    }
  }

  // Underframe chassis sill + resistor grid banks + cylindrical air reservoirs
  lot.addBox(darkSteel, carW - 0.14, 0.14, carLen - 0.36, 0, yFloor - 0.06, 0);
  lot.addBox(darkSteel, carW - 0.52, 0.34, 3.6, 0, railTopY + 0.44, 0);
  for (const sx of [-1, 1]) {
    // Cylindrical brake air reservoirs
    lot.addProto(darkSteel, CYL12, sx * 0.62, railTopY + 0.42, -1.25, 0.16, 1.35, 0.16, Math.PI * 0.5, 0, 0);
    // Louvered resistor / inverter box
    lot.addBox(trimBlack, 0.38, 0.32, 1.45, sx * 0.72, railTopY + 0.42, 1.05);
  }

  // ------------------------------------------------------------------ 2. Furnished Hollow Interior
  const floorMat = mats.shop3dWoodWarm ?? mats.woodWarm;
  const seatMat = mats.shop3dGoodsGreen ?? liveryLower;
  const ceilGlow = mats.shop3dLampWarm ?? mats.warmLamp;

  // Wooden floor & warm ceiling panel
  lot.addBox(floorMat, carW - 0.22, 0.06, carLen - 0.50, 0, yFloor + 0.02, 0);
  lot.addBox(mats.shop3dPlasterCream ?? liveryUpper, carW - 0.28, 0.05, carLen - 0.70, 0, yRoof - 0.06, 0);
  // Warm LED/fluorescent ceiling light strip visible from street & platform!
  lot.addBox(ceilGlow, 0.34, 0.03, carLen - 1.8, 0, yRoof - 0.11, 0);
  lot.addBox(mats.windowLitWarm, carW - 0.85, 0.08, carLen - 2.2, 0, yRoof - 0.17, 0);

  // Longitudinal cushioned bench seats along both sides (avoiding door openings at ±3.35)
  const seatSpans = [
    [-4.85, -4.15],
    [-2.55, 2.55],
    [4.15, 4.75],
  ];
  for (const [sz0, sz1] of seatSpans) {
    const sLen = sz1 - sz0;
    const sMid = (sz0 + sz1) * 0.5;
    for (const sx of [-1, 1]) {
      // Seat cushion + backrest
      lot.addBox(seatMat, 0.42, 0.12, sLen, sx * (halfW - 0.34), yFloor + 0.42, sMid);
      lot.addBox(seatMat, 0.10, 0.46, sLen, sx * (halfW - 0.14), yFloor + 0.68, sMid);
      // Overhead hand-strap rail (`吊り革パイプ`)
      lot.addProto(silver, CYL8, sx * 0.52, yWinTop + 0.02, sMid, 0.014, sLen, 0.014, Math.PI * 0.5, 0, 0);
    }
  }
  // Driver cab bulkhead partition behind the front cab
  if (hasCabFront) {
    lot.addBox(mats.shop3dPlasterCream ?? liveryUpper, carW - 0.24, yWinTop - yFloor, 0.08, 0, (yFloor + yWinTop) * 0.5, halfL - 1.38);
    lot.addBox(glass, 0.85, 0.75, 0.04, 0, yWaist + 0.42, halfL - 1.38);
  }

  // ------------------------------------------------------------------ 3. Side Walls with Cutout Windows & Doors
  const wallHalfL = (carLen - 0.42) * 0.5;
  const wY0 = yWaist + 0.06;
  const wY1 = yWinTop - 0.02;
  const windowRects = [
    { z0: -5.35, z1: -4.25, y0: wY0, y1: wY1 },
    { z0: -2.42, z1: -1.32, y0: wY0, y1: wY1 },
    { z0: -1.10, z1: 0.00, y0: wY0, y1: wY1 },
    { z0: 0.22, z1: 1.32, y0: wY0, y1: wY1 },
    { z0: 1.54, z1: 2.46, y0: wY0, y1: wY1 },
    { z0: 4.25, z1: 5.25, y0: wY0, y1: wY1 },
  ];
  const doorRects = [
    { z0: -3.95, z1: -2.75, y0: yFloor + 0.04, y1: yWinTop + 0.04 },
    { z0: 2.75, z1: 3.95, y0: yFloor + 0.04, y1: yWinTop + 0.04 },
  ];
  const wallSegments = [
    { z0: -wallHalfL, z1: -3.95, wins: [windowRects[0]] },
    { z0: -2.75, z1: 2.75, wins: windowRects.slice(1, 5) },
    { z0: 3.95, z1: wallHalfL, wins: [windowRects[5]] },
  ];

  // Upper wall segments with strictly interior window holes (never crossing edges -> 100% clean triangulation)
  const upperWallGeos = wallSegments.map((seg) => buildSideWallWithHoles({
    zStart: seg.z0,
    zEnd: seg.z1,
    yBottom: yWaist + 0.002,
    yTop: yRoof,
    thickness: 0.08,
    windowRects: seg.wins,
  }));

  for (const sx of [-1, 1]) {
    const wx = sx * (halfW - 0.04);

    // Lower wall solid panels between doors + upper perforated panels
    const lowerH = yWaist - 0.002 - yFloor;
    const lowerMidY = (yFloor + yWaist - 0.002) * 0.5;
    for (let i = 0; i < wallSegments.length; i++) {
      const seg = wallSegments[i];
      const segLen = seg.z1 - seg.z0;
      const segMid = (seg.z0 + seg.z1) * 0.5;
      lot.addBox(liveryLower, 0.08, lowerH, segLen, wx, lowerMidY, segMid);
      lot.add(liveryUpper, upperWallGeos[i].clone(), wx, 0, 0);

      // Beltline livery accent stripe (proud of side wall, zero overlap)
      lot.addBox(stripeMat, 0.020, 0.11, segLen, sx * (halfW + 0.012), yWaist + 0.02, segMid);
    }

    // Door lintels (above door top to yRoof) & silver door sills
    for (const d of doorRects) {
      const dLen = d.z1 - d.z0;
      const dMid = (d.z0 + d.z1) * 0.5;
      const lintelH = yRoof - d.y1;
      lot.addBox(liveryUpper, 0.08, lintelH, dLen, wx, d.y1 + lintelH * 0.5, dMid);
      lot.addBox(silver, 0.08, 0.04, dLen, wx, yFloor + 0.02, dMid);
    }

    // Window sashes (`二段窓` aluminum frames + clear transmissive glass)
    for (const w of windowRects) {
      const wLen = w.z1 - w.z0;
      const wMid = (w.z0 + w.z1) * 0.5;
      const wH = w.y1 - w.y0;
      const wY = (w.y0 + w.y1) * 0.5;
      // Clear transmissive glass pane recessed cleanly inside opening
      lot.addBox(glass, 0.018, wH - 0.02, wLen - 0.02, wx, wY, wMid);
      // Outer rubber seal + horizontal two-tier aluminum sash bar (proud of wall)
      lot.addBox(trimBlack, 0.092, 0.035, wLen, wx, w.y0 + 0.01, wMid);
      lot.addBox(trimBlack, 0.092, 0.035, wLen, wx, w.y1 - 0.01, wMid);
      lot.addBox(silver, 0.096, 0.042, wLen - 0.02, wx, wY + 0.08, wMid);
    }

    // Recessed double-leaf sliding passenger doors (strictly behind inner wall face -> zero Z-fighting)
    for (const d of doorRects) {
      const dLen = d.z1 - d.z0;
      const dMid = (d.z0 + d.z1) * 0.5;
      const dH = d.y1 - d.y0;
      const dY = (d.y0 + d.y1) * 0.5;
      const doorX = sx * (halfW - 0.115);
      // Lower door leaf
      lot.addBox(liveryLower, 0.040, yWaist - d.y0, dLen - 0.02, doorX, (d.y0 + yWaist) * 0.5, dMid);
      // Upper door leaf header & outer stiles (no overlap with glass)
      lot.addBox(liveryUpper, 0.040, 0.18, dLen - 0.02, doorX, d.y1 - 0.09, dMid);
      lot.addBox(liveryUpper, 0.040, d.y1 - 0.18 - yWaist, 0.09, doorX, (yWaist + d.y1 - 0.18) * 0.5, d.z0 + 0.055);
      lot.addBox(liveryUpper, 0.040, d.y1 - 0.18 - yWaist, 0.09, doorX, (yWaist + d.y1 - 0.18) * 0.5, d.z1 - 0.055);
      for (const leaf of [-1, 1]) {
        const lz = dMid + leaf * (dLen * 0.22);
        lot.addBox(glass, 0.018, 0.90, 0.42, doorX, yWaist + 0.45, lz);
      }
      // Center rubber door seal & proud rain header rail
      lot.addBox(trimBlack, 0.048, dH, 0.04, doorX, dY, dMid);
      lot.addBox(silver, 0.035, 0.055, dLen + 0.08, sx * (halfW + 0.012), d.y1 + 0.02, dMid);
    }

    // Rain gutter along roof eave
    lot.addBox(silver, 0.045, 0.045, carLen - 0.28, sx * (halfW + 0.012), yRoof + 0.01, 0);
  }

  // Rear gangway end wall (with rubber bellows diaphragm interface)
  lot.addBox(liveryLower, carW - 0.16, yWaist - yFloor, 0.10, 0, (yFloor + yWaist) * 0.5, -halfL + 0.20);
  lot.addBox(liveryUpper, carW - 0.16, yRoof - yWaist, 0.10, 0, (yWaist + yRoof) * 0.5, -halfL + 0.20);

  // ------------------------------------------------------------------ 4. Domed Roof, HVAC, Ventilators & Pantograph
  const roofGeo = buildDomedRoofGeometry(carW, carLen - 0.34, 0.29, 0.07);
  lot.add(mats.roofConcrete ?? silver, roofGeo, 0, yRoof + 0.005, 0);

  // Curved HVAC cooling unit shroud + dark louver grilles
  const hvacZ = isHead ? -0.9 : 0.9;
  const hvacGeo = buildHvacShroudGeometry(1.52, 0.28, 2.55);
  lot.add(mats.acUnit, hvacGeo, 0, yRoof + 0.285, hvacZ);
  for (const sx of [-1, 1]) {
    lot.addBox(trimBlack, 0.03, 0.16, 1.95, sx * 0.72, yRoof + 0.425, hvacZ);
  }
  // Roof catwalk running boards
  for (const sx of [-1, 1]) {
    lot.addBox(mats.woodDark ?? trimBlack, 0.22, 0.04, carLen - 1.4, sx * 0.92, yRoof + 0.22, 0);
  }
  // Globe/torpedo ventilators
  for (const vz of [-3.9, 3.8]) {
    lot.addProto(mats.acUnit, CYL12, 0, yRoof + 0.31, vz, 0.20, 0.14, 0.20);
    lot.addProto(silver, SPHERE10, 0, yRoof + 0.38, vz, 0.22, 0.08, 0.22);
  }

  // Porcelain-insulated Diamond Pantograph (`菱形パンタグラフ`)
  if (withPantograph) {
    const pz = 2.45;
    const pBaseY = yRoof + 0.31;
    const pTopY = Math.max(pBaseY + 0.85, contactWireRelY - 0.03);
    const pMidY = (pBaseY + pTopY) * 0.5;
    // 4 white porcelain standoff insulators + base frame
    for (const sx of [-0.48, 0.48]) {
      for (const sz of [-0.36, 0.36]) {
        lot.addProto(mats.acUnit, CYL8, sx, pBaseY - 0.02, pz + sz, 0.045, 0.14, 0.045);
      }
    }
    lot.addBox(darkSteel, 1.08, 0.06, 0.84, 0, pBaseY + 0.05, pz);
    // Main spring cylinder
    lot.addProto(silver, CYL8, 0, pBaseY + 0.10, pz, 0.045, 0.65, 0.045, 0, 0, Math.PI * 0.5);
    // Articulated diamond arms
    for (const sx of [-0.42, 0.42]) {
      lot.addStrut(silver, [sx, pBaseY + 0.08, pz], [sx, pMidY, pz - 0.66], 0.028);
      lot.addStrut(silver, [sx, pBaseY + 0.08, pz], [sx, pMidY, pz + 0.66], 0.028);
      lot.addStrut(silver, [sx, pMidY, pz - 0.66], [sx, pTopY, pz], 0.024);
      lot.addStrut(silver, [sx, pMidY, pz + 0.66], [sx, pTopY, pz], 0.024);
    }
    // Dual collector shoes + curved contact horns
    lot.addBox(silver, 1.46, 0.03, 0.07, 0, pTopY, pz - 0.08);
    lot.addBox(silver, 1.46, 0.03, 0.07, 0, pTopY, pz + 0.08);
    lot.addBox(mats.archGoldTrim, 1.54, 0.022, 0.20, 0, pTopY + 0.02, pz);
  }

  // ------------------------------------------------------------------ 5. Curved Enoden Front Cab Nose & Lights
  if (hasCabFront) {
    const noseBaseZ = halfL - 0.21;
    // Curved lower apron
    const noseLowerGeo = buildCurvedNoseGeometry(carW - 0.02, yWaist - yFloor - 0.005, 0.25);
    lot.add(liveryLower, noseLowerGeo, 0, yFloor, noseBaseZ);
    // Curved beltline stripe
    const noseStripeGeo = buildCurvedNoseGeometry(carW + 0.02, 0.11, 0.265);
    lot.add(stripeMat, noseStripeGeo, 0, yWaist - 0.005, noseBaseZ);

    // 3-pane Enoden windshield (`正面三枚窓` with slender corner & center mullions + wipers)
    const winMidY = (yWaist + yWinTop) * 0.5;
    const winH = yWinTop - yWaist;
    const frontZ = noseBaseZ + 0.23;
    // Center pane + flanking curved-corner panes
    lot.addBox(glass, 0.72, winH, 0.04, 0, winMidY + 0.02, frontZ + 0.03, -0.07, 0, 0);
    for (const sx of [-1, 1]) {
      lot.addBox(glass, 0.66, winH, 0.04, sx * 0.72, winMidY + 0.02, frontZ - 0.03, -0.07, sx * 0.18, 0);
      // Center mullions & outer corner posts
      lot.addBox(liveryUpper, 0.07, winH + 0.10, 0.08, sx * 0.38, winMidY + 0.02, frontZ + 0.02, -0.07, 0, 0);
      lot.addBox(liveryUpper, 0.10, winH + 0.10, 0.12, sx * (halfW - 0.10), winMidY + 0.02, noseBaseZ + 0.04);
      // Windshield wiper blade
      lot.addBox(trimBlack, 0.022, 0.48, 0.02, sx * 0.16, yWaist + 0.34, frontZ + 0.05, -0.07, 0, sx * 0.28);
    }

    // Curved upper cab brow + recessed illuminated destination rollsign (`方向幕`)
    const browGeo = buildCurvedNoseGeometry(carW - 0.02, yRoof - yWinTop, 0.20);
    lot.add(liveryUpper, browGeo, 0, yWinTop, noseBaseZ);
    lot.addBox(trimBlack, 1.04, 0.24, 0.06, 0, yWinTop + 0.15, noseBaseZ + 0.21);
    lot.addBox(mats.shop3dLampWarm ?? mats.warmLamp, 0.94, 0.17, 0.07, 0, yWinTop + 0.15, noseBaseZ + 0.22);

    // Classic Enoden central roof-mounted round headlight (`おでこの丸型前照灯`)
    const lampMat = isHead ? (mats.carHeadlampOn ?? mats.warmLamp) : (mats.carTaillampOn ?? mats.accentRed);
    lot.addProto(silver, CYL12, 0, yRoof + 0.14, noseBaseZ + 0.14, 0.145, 0.24, 0.145, Math.PI * 0.5, 0, 0);
    lot.addProto(lampMat, CYL12, 0, yRoof + 0.14, noseBaseZ + 0.24, 0.115, 0.05, 0.115, Math.PI * 0.5, 0, 0);
    lot.addProto(clearLens, SPHERE10, 0, yRoof + 0.14, noseBaseZ + 0.25, 0.115, 0.115, 0.04);

    // Lower front marker / tail lamps in chrome bezels
    for (const sx of [-1, 1]) {
      const lx = sx * (halfW - 0.34);
      const ly = yFloor + 0.40;
      const lz = noseBaseZ + 0.23;
      lot.addProto(silver, CYL12, lx, ly, lz, 0.095, 0.09, 0.095, Math.PI * 0.5, 0, 0);
      lot.addProto(lampMat, CYL12, lx, ly, lz + 0.03, 0.072, 0.04, 0.072, Math.PI * 0.5, 0, 0);
      lot.addProto(clearLens, SPHERE10, lx, ly, lz + 0.04, 0.072, 0.072, 0.03);
    }

    // Steel front bumper, cowcatcher skirt (`排障器`), & Shibata tightlock coupler (`密着連結器`)
    lot.addBox(darkSteel, carW - 0.12, 0.16, 0.22, 0, yFloor - 0.04, noseBaseZ + 0.26);
    lot.addBox(trimBlack, carW - 0.32, 0.26, 0.12, 0, railTopY + 0.28, noseBaseZ + 0.24);
    lot.addBox(darkSteel, 0.24, 0.16, 0.42, 0, yFloor - 0.14, noseBaseZ + 0.42);
    lot.addBox(darkSteel, 0.32, 0.22, 0.18, 0, yFloor - 0.14, noseBaseZ + 0.58);
  }
}
