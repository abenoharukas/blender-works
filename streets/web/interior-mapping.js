// Procedural 3D Parallax Interior Mapping for Japanese residential (一戸建て) & commercial windows.
// Implemented with Three.js Shading Language (TSL) so it runs natively on WebGPURenderer
// (and its WebGL 2 fallback) with zero extra geometry, while preserving PBR Fresnel sky
// reflections, dynamic PMREM env maps, and atmosphere.js day/night emissiveIntensity updates.
import {
  Fn,
  If,
  abs,
  cameraPosition,
  clamp,
  cross,
  dot,
  exp,
  float,
  floor,
  fract,
  length,
  materialEmissive,
  max,
  min,
  mix,
  normalWorld,
  normalize,
  positionWorld,
  pow,
  sin,
  smoothstep,
  step,
  texture,
  uv as uvAttr,
  vec2,
  vec3,
} from 'three/tsl';

const VARIANT_MODES = {
  living_warm: 0,
  modern_led: 1,
  office_cool: 2,
  amber_shoji: 3,
  unlit_curtain: 4,
  unlit_blinds: 5,
};

// Beyond 175 m each residential/commercial window is only a few pixels wide;
// smoothly cross-fade from full 3D furniture/curtain raymarch to a matched per-cell glow.
const NEAR_PARALLAX_END = 175.0;
const NEAR_PARALLAX_START = 135.0;
const NEAR_PARALLAX_MAX_SQ = NEAR_PARALLAX_END * NEAR_PARALLAX_END;

const imHash12 = Fn(([p]) => {
  const p3 = fract(vec3(p.x, p.y, p.x).mul(0.1031)).toVar();
  p3.addAssign(dot(p3, vec3(p3.y, p3.z, p3.x).add(33.33)));
  return fract(p3.x.add(p3.y).mul(p3.z));
});

const imHash31 = Fn(([p]) => {
  const p3 = fract(vec3(p).mul(vec3(0.1031, 0.1030, 0.0973))).toVar();
  p3.addAssign(dot(p3, vec3(p3.y, p3.z, p3.x).add(33.33)));
  return fract(vec3(p3.x, p3.x, p3.y).add(vec3(p3.y, p3.z, p3.z)).mul(vec3(p3.z, p3.y, p3.x)));
});

const imBox = Fn(([p, lo, hi]) => {
  const s = step(lo, p).mul(step(p, hi));
  return s.x.mul(s.y);
});

function paletteForMode(modeId, r1, r2) {
  if (modeId === 0) {
    const backCol = mix(vec3(0.64, 0.46, 0.28), vec3(0.74, 0.56, 0.36), r2.x);
    return {
      backCol,
      sideCol: backCol.mul(vec3(0.52, 0.48, 0.44)),
      ceilCol: vec3(0.42, 0.36, 0.30),
      floorCol: mix(vec3(0.15, 0.08, 0.035), vec3(0.24, 0.14, 0.06), r2.y),
      lightCol: mix(vec3(1.00, 0.62, 0.24), vec3(1.00, 0.74, 0.38), r2.z),
    };
  }
  if (modeId === 1) {
    const backCol = mix(vec3(0.56, 0.54, 0.50), vec3(0.70, 0.65, 0.58), r2.x);
    return {
      backCol,
      sideCol: backCol.mul(vec3(0.50, 0.51, 0.54)),
      ceilCol: vec3(0.40, 0.40, 0.42),
      floorCol: mix(vec3(0.18, 0.12, 0.07), vec3(0.13, 0.12, 0.11), r2.y),
      lightCol: mix(vec3(1.00, 0.84, 0.62), vec3(0.94, 0.92, 0.86), r2.z),
    };
  }
  if (modeId === 2) {
    const backCol = mix(vec3(0.52, 0.58, 0.66), vec3(0.66, 0.70, 0.74), r2.x);
    return {
      backCol,
      sideCol: backCol.mul(vec3(0.50, 0.54, 0.60)),
      ceilCol: vec3(0.36, 0.40, 0.45),
      floorCol: vec3(0.10, 0.12, 0.15),
      lightCol: mix(vec3(0.70, 0.86, 1.00), vec3(0.85, 0.94, 1.00), r2.z),
    };
  }
  if (modeId === 3) {
    return {
      backCol: vec3(0.46, 0.39, 0.30),
      sideCol: vec3(0.24, 0.20, 0.15),
      ceilCol: vec3(0.32, 0.26, 0.20),
      floorCol: vec3(0.14, 0.10, 0.06),
      lightCol: mix(vec3(0.94, 0.46, 0.14), vec3(1.0, 0.60, 0.22), r1.z),
    };
  }
  const backCol = mix(vec3(0.14, 0.17, 0.21), vec3(0.20, 0.19, 0.17), r2.x);
  return {
    backCol,
    sideCol: backCol.mul(0.58),
    ceilCol: vec3(0.16, 0.19, 0.23),
    floorCol: vec3(0.07, 0.06, 0.055),
    lightCol: vec3(0.0),
  };
}

/**
 * Lightweight daytime/albedo glass interior node:
 * Avoids running a duplicate full furniture raycast in `colorNode` (cutting fragment cost by >50%)
 * while giving crisp recessed interior depth, blinds/drapes silhouette, and Fresnel glazing tint.
 */
function buildFastAlbedoFn(modeId) {
  const isOffice = modeId === 2 || modeId === 5;
  const isUnlit = modeId >= 4;

  return Fn(() => {
    const outCol = vec3(0.025).toVar();
    const N = normalize(normalWorld);

    If(abs(N.y).lessThanEqual(0.92), () => {
      const rawUv = uvAttr(0);
      const cell = floor(rawUv);
      const uv = fract(rawUv);
      const seed = cell.x.add(cell.y.mul(0.37)).add(imHash12(cell.add(vec2(17.3, 41.7))).mul(97.0));
      const r1 = imHash31(seed.add(1.13));
      const r2 = imHash31(seed.add(19.71));

      const toFrag = positionWorld.sub(cameraPosition);
      const distSq = dot(toFrag, toFrag);
      const rayWorld = normalize(toFrag);
      const ndotv = clamp(dot(N, rayWorld.negate()), 0.0, 1.0);
      const fresnel = pow(float(1.0).sub(ndotv), 4.0);
      const pal = paletteForMode(modeId, r1, r2);

      if (modeId === 3) {
        const aspect = cell.y.greaterThanEqual(2.0).select(clamp(cell.y.mul(0.1), 0.4, 3.6), float(1.2));
        const gx = abs(fract(uv.x.mul(max(3.0, floor(aspect.mul(3.5).add(0.5))))).sub(0.5));
        const gy = abs(fract(uv.y.mul(5.0)).sub(0.5));
        const woodGrid = clamp(float(1.0).sub(step(0.445, gx).add(step(0.445, gy))), 0.0, 1.0);
        const jambVig = smoothstep(0.0, 0.07, min(min(uv.x, float(1.0).sub(uv.x)), min(uv.y, float(1.0).sub(uv.y))));
        const shojiAlb = mix(vec3(0.04, 0.02, 0.01), pal.backCol.mul(float(0.72).add(jambVig.mul(0.28))), woodGrid);
        outCol.assign(shojiAlb.mul(float(1.0).sub(fresnel.mul(0.35))));
      } else {
        const jambVig = smoothstep(0.0, 0.055, min(min(uv.x, float(1.0).sub(uv.x)), min(uv.y, float(1.0).sub(uv.y))));
        const baseAlb = pal.backCol.mul(float(0.11).add(uv.y.mul(0.08))).toVar();

        If(distSq.lessThan(NEAR_PARALLAX_MAX_SQ), () => {
          const B = vec3(0.0, 1.0, 0.0);
          const T = normalize(cross(B, N));
          const dz = min(dot(rayWorld, N), -0.05);
          const pOff = uv.sub(0.5).add(vec2(dot(rayWorld, T), dot(rayWorld, B)).mul(float(-0.45).div(dz)));
          const wallGrad = smoothstep(-0.6, 0.55, pOff.y);
          baseAlb.assign(mix(pal.floorCol, pal.backCol, wallGrad).mul(0.20));

          if (isOffice) {
            const dropFrac = float(0.22).add(r2.x.mul(0.34));
            If(uv.y.greaterThan(float(1.0).sub(dropFrac)), () => {
              const slat = float(0.70).add(sin(uv.y.mul(140.0)).mul(0.30));
              baseAlb.assign(mix(baseAlb, vec3(0.26, 0.29, 0.33).mul(slat), 0.80));
            });
          } else {
            const drapeL = float(0.11).add(r2.x.mul(0.14));
            const drapeR = float(0.11).add(r2.y.mul(0.14));
            const edgeMask = float(1.0).sub(
              smoothstep(drapeL.sub(0.015), drapeL.add(0.01), uv.x).mul(
                smoothstep(drapeR.sub(0.015), drapeR.add(0.01), float(1.0).sub(uv.x)),
              ),
            );
            baseAlb.assign(mix(baseAlb, vec3(0.22, 0.20, 0.18), edgeMask.mul(0.82)));
          }
        });

        if (isUnlit) {
          baseAlb.addAssign(vec3(0.025, 0.038, 0.055).mul(float(0.35).add(fresnel.mul(0.65))));
        }
        outCol.assign(baseAlb.mul(float(0.58).add(jambVig.mul(0.42))).mul(float(1.0).sub(fresnel.mul(0.48))));
      }
    });

    return outCol;
  });
}

/**
 * Evaluates full 3D parallax lit room interior emission for lit modes (0..3),
 * with an instant daytime early-out (`materialEmissive <= 0.002`) and smooth 175 m distance LOD.
 */
function buildRoomEmissionFn(modeId) {
  const isOffice = modeId === 2;

  return Fn(() => {
    const outEmit = vec3(0.0).toVar();
    const emitStrength = max(materialEmissive.r, max(materialEmissive.g, materialEmissive.b));

    If(emitStrength.greaterThan(0.002), () => {
      const N = normalize(normalWorld);

      If(abs(N.y).lessThanEqual(0.92), () => {
        const rawUv = uvAttr(0);
        const cell = floor(rawUv);
        const uv = fract(rawUv);
        const seed = cell.x.add(cell.y.mul(0.37)).add(imHash12(cell.add(vec2(17.3, 41.7))).mul(97.0));
        const r1 = imHash31(seed.add(1.13));
        const r2 = imHash31(seed.add(19.71));

        const toFrag = positionWorld.sub(cameraPosition);
        const distSq = dot(toFrag, toFrag);
        const rayWorld = normalize(toFrag);
        const ndotv = clamp(dot(N, rayWorld.negate()), 0.0, 1.0);
        const fresnel = pow(float(1.0).sub(ndotv), 4.0);
        const glassTransmit = float(1.0).sub(fresnel.mul(0.46));
        const jambVig = smoothstep(0.0, 0.055, min(min(uv.x, float(1.0).sub(uv.x)), min(uv.y, float(1.0).sub(uv.y))));
        const vigFactor = float(0.58).add(jambVig.mul(0.42));
        const pal = paletteForMode(modeId, r1, r2);
        const roomBright = float(0.74).add(r1.z.mul(0.44));

        // Fast matched far-LOD glow (used directly beyond 175 m and cross-faded 135..175 m)
        const farGrad = float(0.30).add(smoothstep(0.05, 0.92, uv.y).mul(0.34));
        const farCol = pal.backCol.mul(pal.lightCol).mul(farGrad).mul(vigFactor).mul(glassTransmit).mul(roomBright);

        If(distSq.greaterThanEqual(NEAR_PARALLAX_MAX_SQ), () => {
          outEmit.assign(farCol);
        }).Else(() => {
          const aspect = cell.y.greaterThanEqual(2.0).select(clamp(cell.y.mul(0.1), 0.4, 3.6), float(1.2));
          const r3 = imHash31(seed.add(53.29));
          const B = vec3(0.0, 1.0, 0.0);
          const T = normalize(cross(B, N));
          const d = vec3(
            dot(rayWorld, T),
            dot(rayWorld, B),
            min(dot(rayWorld, N), -0.002),
          );
          const nearCol = vec3(0.0).toVar();

          if (modeId === 3) {
            const pShoji = vec2(uv.x.sub(0.5).mul(aspect), uv.y.sub(0.5));
            const innerOff = pShoji.add(d.xy.mul(float(-0.55).div(d.z)));
            const lampDelta = innerOff.sub(vec2(r1.x.sub(0.5).mul(0.35), 0.32)).mul(vec2(1.5, 1.9));
            const lampGlow = exp(dot(lampDelta, lampDelta).negate());
            const lowShadow = smoothstep(-0.52, 0.0, innerOff.y);
            const plantSil = float(1.0).sub(
              float(0.45)
                .mul(exp(pow(innerOff.x.sub(r1.y.sub(0.5).mul(0.65)).mul(4.5), 2.0).negate()))
                .mul(smoothstep(0.10, -0.35, innerOff.y)),
            );
            const gx = abs(fract(uv.x.mul(max(3.0, floor(aspect.mul(3.5).add(0.5))))).sub(0.5));
            const gy = abs(fract(uv.y.mul(5.0)).sub(0.5));
            const woodGrid = clamp(float(1.0).sub(step(0.445, gx).add(step(0.445, gy))), 0.0, 1.0);
            const warmLevel = float(0.24).add(lampGlow.mul(0.52)).add(lowShadow.mul(0.16)).mul(plantSil);
            const shojiEmit = mix(vec3(0.01, 0.005, 0.002), pal.lightCol.mul(warmLevel), woodGrid);
            nearCol.assign(shojiEmit.mul(vigFactor).mul(float(0.78).add(r2.x.mul(0.38))).mul(glassTransmit));
          } else {
            const hw = aspect.mul(0.5);
            const rx = hw.mul(float(1.05).add(r1.x.mul(0.16)));
            const ry = float(0.54).add(r1.y.mul(0.08));
            const rz = float(1.05).add(r1.z.mul(0.65));
            const p = vec3(uv.x.sub(0.5).mul(aspect), uv.y.sub(0.47), 0.0);

            const tx = abs(d.x).greaterThan(1e-4).select(
              d.x.greaterThan(0.0).select(rx, rx.negate()).sub(p.x).div(d.x),
              float(1e6),
            );
            const ty = abs(d.y).greaterThan(1e-4).select(
              d.y.greaterThan(0.0).select(ry, ry.negate()).sub(p.y).div(d.y),
              float(1e6),
            );
            const tz = rz.negate().sub(p.z).div(d.z);

            const t = min(tz, min(tx, ty));
            const hit = p.add(d.mul(t));

            const isSide = t.equal(tx);
            const isVert = t.equal(ty).and(isSide.not());
            const isCeil = isVert.and(d.y.greaterThan(0.0));
            const isFloor = isVert.and(d.y.greaterThan(0.0).not());

            const uBack = clamp(hit.x.div(rx).mul(0.5).add(0.5), 0.0, 1.0);
            const vVert = clamp(hit.y.div(ry).mul(0.5).add(0.5), 0.0, 1.0);
            const uDepth = clamp(hit.z.negate().div(rz), 0.0, 1.0);

            const aoX = smoothstep(0.0, 0.14, float(1.0).sub(abs(hit.x).div(rx)));
            const aoY = smoothstep(0.0, 0.14, float(1.0).sub(abs(hit.y).div(ry)));
            const aoZ = smoothstep(0.0, 0.16, float(1.0).sub(uDepth));
            const aoTerm = isSide.select(aoY.mul(aoZ), isVert.select(aoX.mul(aoZ), aoX.mul(aoY)));
            const cornerAo = float(0.28).add(aoTerm.mul(0.72));

            const lampPos = vec3(0.0, ry.mul(0.98), rz.mul(-0.42));
            const lampDist = length(hit.sub(lampPos).div(vec3(rx.mul(1.1), ry.mul(1.2), rz.mul(0.85))));
            const lampFalloff = float(1.0).div(float(0.65).add(lampDist.mul(lampDist).mul(1.45)));

            const surfCol = pal.backCol.toVar();
            const fixtureBoost = float(0.0).toVar();

            If(isSide, () => {
              const sideShade = hit.x.greaterThan(0.0).select(float(0.92), float(1.08));
              surfCol.assign(pal.sideCol.mul(sideShade).mul(float(1.08).sub(uDepth.mul(0.32))));
              If(r3.z.greaterThan(0.40), () => {
                const doorMask = imBox(vec2(uDepth, vVert), vec2(0.36, 0.10), vec2(0.82, 0.85));
                surfCol.assign(mix(surfCol, pal.floorCol.mul(0.52), doorMask.mul(0.72)));
              });
            }).ElseIf(isCeil, () => {
              surfCol.assign(pal.ceilCol.mul(float(0.82).sub(uDepth.mul(0.25))));
              if (isOffice) {
                const strip1 = imBox(vec2(uBack, uDepth), vec2(0.18, 0.18), vec2(0.36, 0.78));
                const strip2 = imBox(vec2(uBack, uDepth), vec2(0.64, 0.18), vec2(0.82, 0.78));
                fixtureBoost.assign(max(strip1, strip2).mul(2.4));
              } else {
                const cd = vec2(uBack.sub(0.5).mul(max(aspect, 0.85)), uDepth.sub(0.42).mul(1.15));
                const rad = length(cd);
                const disc = float(1.0).sub(smoothstep(0.15, 0.19, rad));
                const halo = float(1.0).sub(smoothstep(0.18, 0.52, rad));
                fixtureBoost.assign(disc.mul(2.6).add(halo.mul(0.28)));
              }
            }).ElseIf(isFloor, () => {
              surfCol.assign(pal.floorCol);
            }).Else(() => {
              if (!isOffice) {
                If(r3.x.lessThan(0.45), () => {
                  const artX = float(0.30).add(r3.y.mul(0.40));
                  const frame = imBox(vec2(uBack, vVert), vec2(artX.sub(0.15), 0.52), vec2(artX.add(0.15), 0.80));
                  surfCol.assign(mix(surfCol, vec3(0.24, 0.19, 0.14), frame.mul(0.75)));
                }).ElseIf(r3.x.lessThan(0.82), () => {
                  const side = r3.y.lessThan(0.5).select(float(0.06), float(0.60));
                  const cab = imBox(vec2(uBack, vVert), vec2(side, 0.10), vec2(side.add(0.34), 0.86));
                  const shelfLine = step(0.80, fract(vVert.mul(6.5)));
                  surfCol.assign(mix(surfCol, mix(vec3(0.12, 0.07, 0.04), vec3(0.34, 0.24, 0.16), shelfLine), cab));
                });
              } else {
                const board = imBox(vec2(uBack, vVert), vec2(0.18, 0.48), vec2(0.82, 0.82));
                const cabs = imBox(vec2(uBack, vVert), vec2(0.08, 0.10), vec2(0.92, 0.38));
                surfCol.assign(mix(surfCol, vec3(0.86, 0.90, 0.94), board.mul(0.85)));
                surfCol.assign(mix(surfCol, vec3(0.14, 0.17, 0.22), cabs.mul(0.85)));
              }
            });

            const faceGain = isSide.select(float(0.52), isCeil.select(float(0.36), isFloor.select(float(0.38), float(0.62))));
            const roomEmit = surfCol.mul(pal.lightCol).mul(faceGain.mul(lampFalloff).mul(cornerAo)).add(pal.lightCol.mul(fixtureBoost)).toVar();

            // Mid-plane furniture silhouette card
            const zMid = rz.negate().mul(float(0.34).add(r3.y.mul(0.22)));
            const tMid = zMid.sub(p.z).div(d.z);
            If(tMid.greaterThan(0.0).and(tMid.lessThan(t)), () => {
              const midPos = p.xy.add(d.xy.mul(tMid));
              If(abs(midPos.x).lessThan(rx).and(abs(midPos.y).lessThan(ry)), () => {
                const mx = midPos.x.div(rx).mul(0.5).add(0.5);
                const my = midPos.y.div(ry).mul(0.5).add(0.5);
                const furnMask = float(0.0).toVar();
                const furnEmit = vec3(0.0).toVar();
                const furnTint = isOffice ? vec3(0.03, 0.04, 0.055) : vec3(0.028, 0.022, 0.018);

                if (isOffice) {
                  const desk = imBox(vec2(mx, my), vec2(0.10, 0.0), vec2(0.90, 0.32));
                  const mon1 = imBox(vec2(mx, my), vec2(0.20, 0.32), vec2(0.44, 0.52));
                  const mon2 = imBox(vec2(mx, my), vec2(0.56, 0.32), vec2(0.78, 0.50));
                  furnMask.assign(max(desk, max(mon1, mon2)));
                  If(r3.x.greaterThan(0.40), () => {
                    const scr = imBox(vec2(mx, my), vec2(0.22, 0.34), vec2(0.42, 0.50));
                    furnEmit.addAssign(vec3(0.22, 0.48, 0.82).mul(scr).mul(0.65));
                  });
                } else {
                  const furnLayout = fract(r1.x.mul(3.17).add(r2.y.mul(2.41)));
                  If(furnLayout.lessThan(0.5), () => {
                    const table = imBox(vec2(mx, my), vec2(0.16, 0.0), vec2(0.70, 0.27));
                    const sofa = imBox(vec2(mx, my), vec2(0.22, 0.24), vec2(0.64, 0.42));
                    const lampStem = imBox(vec2(mx, my), vec2(0.785, 0.0), vec2(0.805, 0.56));
                    const lampShade = imBox(vec2(mx, my), vec2(0.73, 0.54), vec2(0.86, 0.67));
                    furnMask.assign(max(max(table, sofa), max(lampStem, lampShade)));
                    furnEmit.addAssign(pal.lightCol.mul(lampShade).mul(1.15));
                  }).Else(() => {
                    const cord = imBox(vec2(mx, my), vec2(0.490, 0.70), vec2(0.510, 1.0));
                    const shade = imBox(vec2(mx, my), vec2(0.39, 0.60), vec2(0.61, 0.71));
                    const table = imBox(vec2(mx, my), vec2(0.22, 0.0), vec2(0.78, 0.30));
                    furnMask.assign(max(cord, max(shade, table)));
                    const bulb = imBox(vec2(mx, my), vec2(0.42, 0.59), vec2(0.58, 0.65));
                    furnEmit.addAssign(pal.lightCol.mul(bulb).mul(1.65));
                  });
                }

                If(furnMask.greaterThan(0.01), () => {
                  const litFurn = furnTint.mul(pal.lightCol).mul(0.35).add(furnEmit);
                  roomEmit.assign(mix(roomEmit, litFurn, furnMask.mul(0.95)));
                });
              });
            });

            // Foreground window-plane dressing
            if (isOffice) {
              const dropFrac = float(0.22).add(r2.x.mul(0.34));
              If(uv.y.greaterThan(float(1.0).sub(dropFrac)), () => {
                const slat = float(0.65).add(sin(uv.y.mul(150.0)).mul(0.35));
                roomEmit.assign(mix(roomEmit, pal.lightCol.mul(0.22).mul(slat), 0.74));
              });
            } else {
              const pleat = float(0.70).add(sin(uv.x.mul(68.0).add(r1.y.mul(6.28))).mul(0.30));
              const drapeL = float(0.11).add(r2.x.mul(0.14));
              const drapeR = float(0.11).add(r2.y.mul(0.14));
              const edgeMask = float(1.0).sub(
                smoothstep(drapeL.sub(0.015), drapeL.add(0.01), uv.x).mul(
                  smoothstep(drapeR.sub(0.015), drapeR.add(0.01), float(1.0).sub(uv.x)),
                ),
              );
              If(edgeMask.greaterThan(0.01), () => {
                const fgEmit = pal.lightCol.mul(mix(vec3(0.14, 0.11, 0.08), vec3(0.26, 0.22, 0.18), r3.y)).mul(pleat);
                roomEmit.assign(mix(roomEmit, fgEmit, edgeMask.mul(0.82)));
              });
            }

            nearCol.assign(roomEmit.mul(vigFactor).mul(glassTransmit).mul(roomBright));
          }

          const lodFade = smoothstep(NEAR_PARALLAX_START * NEAR_PARALLAX_START, NEAR_PARALLAX_MAX_SQ, distSq);
          outEmit.assign(mix(nearCol, farCol, lodFade));
        });
      });
    });

    return outEmit.mul(materialEmissive);
  });
}

/**
 * Enhances a Three.js MeshStandardMaterial with single-quad 3D parallax Interior Mapping via TSL.
 * Preserves PBR specular/PMREM reflections and dynamic `emissiveIntensity` updates from atmosphere.js.
 *
 * @param {import('three').MeshStandardMaterial} material
 * @param {'living_warm'|'modern_led'|'office_cool'|'amber_shoji'|'unlit_curtain'|'unlit_blinds'} variant
 */
export function applyInteriorMapping(material, variant = 'living_warm') {
  const modeId = VARIANT_MODES[variant] ?? 0;
  const albedoFn = buildFastAlbedoFn(modeId);
  material.colorNode = albedoFn();
  if (modeId <= 3) {
    const emitFn = buildRoomEmissionFn(modeId);
    material.emissiveNode = emitFn();
  }
  material.needsUpdate = true;
  return material;
}

// ------------------------------------------------------------------ 1F COMMERCIAL STOREFRONTS

const SHOP_MODES = {
  kissaten: 0,
  bookstore: 1,
  konbini: 2,
  pharmacy: 3,
  izakaya: 4,
  ramen: 5,
};

/**
 * Enhances a ground-floor commercial storefront MeshStandardMaterial with masked 3D parallax Interior Mapping.
 *
 * @param {import('three').MeshStandardMaterial} material
 * @param {'kissaten'|'bookstore'|'konbini'|'pharmacy'|'izakaya'|'ramen'} variant
 */
export function applyShopInteriorMapping(material, variant = 'kissaten') {
  const shopMode = SHOP_MODES[variant] ?? 0;
  const roomMode = (shopMode === 2 || shopMode === 3) ? 2 : 0;
  const albedoFn = buildFastAlbedoFn(roomMode);
  const emitFn = buildRoomEmissionFn(roomMode);

  if (material.emissiveMap) {
    const maskNode = Fn(() => {
      const m = texture(material.emissiveMap, uvAttr(0)).rgb;
      return smoothstep(0.03, 0.11, max(m.r, max(m.g, m.b)));
    });
    const baseCol = material.map
      ? texture(material.map, uvAttr(0)).rgb
      : vec3(material.color.r, material.color.g, material.color.b);
    material.colorNode = mix(baseCol, albedoFn(), maskNode());
    material.emissiveNode = emitFn().mul(maskNode());
  } else {
    material.colorNode = albedoFn();
    material.emissiveNode = emitFn();
  }
  material.needsUpdate = true;
  return material;
}
