// 1980s Japanese Animation Dual-Track Rendering Pipeline (TSL / WebGPURenderer)
// Ported from `street-nsgo/anime_style.go`:
//   1. Track 1 — Gouache / Poster-Color Background Art (architecture, ground, foliage):
//      Nyquist-band-limited diagonal flat-brush streaks, vertical concrete rain-drip stains,
//      Studio Ghibli leaf dabs, warm-dry/cool-damp ground washes, rain water-wave ribbons,
//      brushwork-feathered 3-tone terminators, and cerulean-cobalt / violet-indigo shadows.
//   2. Track 2 — 1980s Cel-Paint Foreground Subjects (Kei-cars, vending machines, signs, props):
//      1px derivative-AA 3-band flat cel shading, crisp specular band, and binary backlight rim.
//   3. 4-Stage Rostrum Photography Stand Post-Processing (`AnimePostNode`):
//      1x G-Buffer pre-pass (<=365 m) -> Planar-invariant 1/z Laplacian + 3D normal-crease
//      Colored-Pencil / Cel Ink pass -> Half-res 5-tap Gaussian + 8-tap tilted cross-starburst ->
//      Amber-to-Crimson 80s Film Halation, Pro-Mist diffusion, Fujicolor shadow lift & shoulder tonemap.
//
// NOTE: Loaded glTF hero building materials (The Stack, Highrise House, etc.) are NEVER mutated.
import * as THREE from 'three/webgpu';
import {
  DepthTexture,
  FloatType,
  HalfFloatType,
  LinearFilter,
  NearestFilter,
  NodeMaterial,
  NodeUpdateType,
  PerspectiveCamera,
  QuadMesh,
  RenderTarget,
  RendererUtils,
  TempNode,
  UnsignedByteType,
  Vector2,
} from 'three/webgpu';
import {
  Fn,
  If,
  abs,
  cameraPosition,
  clamp,
  dFdx,
  dFdy,
  diffuseColor,
  dot,
  emissive,
  exp,
  float,
  floor,
  fract,
  frontFacing,
  fwidth,
  length,
  max,
  metalness,
  min,
  mix,
  nodeObject,
  normalWorldGeometry,
  normalize,
  output,
  passTexture,
  perspectiveDepthToViewZ,
  positionWorld,
  pow,
  property,
  roughness,
  sRGBTransferOETF,
  smoothstep,
  specularColor,
  step,
  texture,
  uniform,
  uv,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import { classifyEmissiveMaterial } from './atmosphere.js';

export const ANIME_KIND_GOUACHE_ARCH = 0;    // Hand-painted poster-color / gouache buildings, concrete, wood, towers
export const ANIME_KIND_GOUACHE_GROUND = 1;  // Gouache roads, sidewalks, granite promenade, plazas
export const ANIME_KIND_GOUACHE_FOLIAGE = 2; // Studio Ghibli / Nizo Yamamoto poster-color leaf clusters, grass
export const ANIME_KIND_CEL_SUBJECT = 3;     // 80s cel-painted foreground vehicles, vending machines, signs, street props
export const ANIME_KIND_LUMINOUS = 4;        // Glowing lanterns, lamps, neon & light fixtures (suppresses ink, emits halation)

const ANIME_GBUF_FAR = 365.0;

const LUMINOUS_KEYWORDS = [
  'lantern', 'chochin', 'warm_lamp', 'terrace_lamp', 'street_lamp',
  'shop3d_lamp', 'shop3d_cooler_glow', 'marquee_bulb', 'cove_warm',
  'fugu_glow', 'tower_beacon', 'headlamp_on', 'taillamp_on',
  'neon', 'bulb', 'halo', 'glow', 'light_strip', 'headlight', 'taillight',
];

const FOLIAGE_KEYWORDS = [
  'foliage', 'hedge', 'flower', 'leaf', 'leaves', 'grass', 'lawn', 'shrub', 'bush', 'planter_plant',
];

const GROUND_KEYWORDS = [
  'paver', 'asphalt', 'sidewalk', 'road', 'lane', 'curb', 'tactile',
  'plaza', 'ground', 'terrain', 'ditch_slab', 'drain_grate', 'manhole_cover',
];

const CEL_SUBJECT_KEYWORDS = [
  'kei_car', 'car_', 'vehicle', 'truck', 'van', 'bus', 'train', 'tram',
  'bicycle', 'bike', 'scooter',
  'vending', 'vend_', 'postbox', 'mailbox', 'bench', 'bollard', 'cone', 'safety_orange',
  'sign', 'fascia', 'poster', 'banner', 'noren', 'awning', 'canopy', 'umbrella',
  'ac_unit', 'ac_body', 'trash', 'bin', 'crate', 'hydrant', 'meter', 'clock',
  'futon', 'kani_', 'dragon_', 'gyoza_', 'kei_plate', 'mirror_chrome', 'street_flag', 'pole_plaque', 'pole_reflector',
];

const FLAT_OVERLAY_NAMES = new Set([
  'road_paint',
  'road_tomare',
  'distant_road_asphalt',
  'distant_urban_ground',
  'lot_pad',
  'asphalt_apron',
]);

export function isWetGroundMaterialName(nameLower) {
  if (!nameLower || nameLower.includes('grass') || nameLower.includes('lawn')) return false;
  for (let i = 0; i < GROUND_KEYWORDS.length; i++) {
    if (nameLower.includes(GROUND_KEYWORDS[i])) return true;
  }
  return false;
}

export function isFlatOverlayMaterialName(nameLower) {
  return FLAT_OVERLAY_NAMES.has(nameLower);
}

export function classifyAnimeMaterialKind(matName, { isTower = false, isWetGround = false } = {}) {
  const nl = (matName || '').toLowerCase();

  if (classifyEmissiveMaterial(matName)) {
    return ANIME_KIND_LUMINOUS;
  }
  for (let i = 0; i < LUMINOUS_KEYWORDS.length; i++) {
    if (nl.includes(LUMINOUS_KEYWORDS[i])) return ANIME_KIND_LUMINOUS;
  }
  for (let i = 0; i < FOLIAGE_KEYWORDS.length; i++) {
    if (nl.includes(FOLIAGE_KEYWORDS[i])) return ANIME_KIND_GOUACHE_FOLIAGE;
  }
  if (isWetGround) {
    return ANIME_KIND_GOUACHE_GROUND;
  }
  for (let i = 0; i < GROUND_KEYWORDS.length; i++) {
    if (nl.includes(GROUND_KEYWORDS[i])) return ANIME_KIND_GOUACHE_GROUND;
  }
  if (!isTower) {
    for (let i = 0; i < CEL_SUBJECT_KEYWORDS.length; i++) {
      if (nl.includes(CEL_SUBJECT_KEYWORDS[i])) return ANIME_KIND_CEL_SUBJECT;
    }
  }
  return ANIME_KIND_GOUACHE_ARCH;
}

// ------------------------------------------------------------------ Shared TSL Noise & Surface Helpers

const animeHash21 = Fn(([p]) => {
  const p3 = fract(vec3(p.x, p.y, p.x).mul(0.1031)).toVar();
  p3.addAssign(dot(p3, vec3(p3.y, p3.z, p3.x).add(33.33)));
  return fract(p3.x.add(p3.y).mul(p3.z));
}, { p: 'vec2', return: 'float' });

const animeVNoise = Fn(([p]) => {
  const i = floor(p);
  const f = fract(p);
  const u = f.mul(f).mul(float(3.0).sub(f.mul(2.0)));
  const a = animeHash21(i);
  const b = animeHash21(i.add(vec2(1.0, 0.0)));
  const c = animeHash21(i.add(vec2(0.0, 1.0)));
  const d = animeHash21(i.add(vec2(1.0, 1.0)));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}, { p: 'vec2', return: 'float' });

const animeFbm3 = Fn(([pIn]) => {
  const v = float(0.0).toVar();
  const p = vec2(pIn).toVar();
  let amp = 0.52;
  for (let i = 0; i < 3; i++) {
    v.addAssign(animeVNoise(p).mul(amp));
    p.assign(p.mul(2.07).add(vec2(13.7, 7.9)));
    amp *= 0.5;
  }
  return v;
}, { pIn: 'vec2', return: 'float' });

// Triplanar 2D world coordinates so gouache brush strokes never stretch on merged meshes.
const animeWorldUV = Fn(([worldPos, geomN]) => {
  const an = abs(geomN);
  const isY = an.y.greaterThanEqual(an.x).and(an.y.greaterThanEqual(an.z));
  const isX = an.x.greaterThanEqual(an.z);
  return isY.select(
    worldPos.xz,
    isX.select(vec2(worldPos.z, worldPos.y), worldPos.xy),
  );
});

// Poster-color pigment curve: enriches midtone saturation & lifts muddy darks so colors read like opaque gouache.
const animeGouachePigment = Fn(([cIn, satBoost]) => {
  const luma = dot(cIn, vec3(0.2126, 0.7152, 0.0722));
  const sat = mix(vec3(luma), cIn, satBoost);
  return clamp(sat.mul(0.94).add(vec3(0.012, 0.013, 0.020)), vec3(0.0), vec3(1.2));
});

// Iconic 80s anime glass reflection: twin parallel diagonal highlight bands (one wide + one thin),
// automatically band-limited by screen-space derivative so distant facades never moiré-shimmer.
const animeGlassBands = Fn(([x, fw]) => {
  const fade = float(1.0).sub(smoothstep(0.14, 0.36, fw));
  const f = fract(x);
  const w = clamp(fw.mul(1.25), 0.006, 0.10);
  const b1 = smoothstep(float(0.18).sub(w), float(0.18).add(w), f)
    .mul(float(1.0).sub(smoothstep(float(0.40).sub(w), float(0.40).add(w), f)))
    .mul(float(1.0).sub(smoothstep(float(1.0).sub(w), 1.0, f)));
  const b2 = smoothstep(float(0.49).sub(w), float(0.49).add(w), f)
    .mul(float(1.0).sub(smoothstep(float(0.56).sub(w), float(0.56).add(w), f)));
  return max(b1, b2).mul(fade);
});

// Quantizes continuous 3D point/street light pools into 3 painted airbrush + gouache bands.
const animePosterizeLightPool = Fn(([localLit, brushJitter]) => {
  const lum = max(localLit.r, max(localLit.g, localLit.b));
  const safeLum = max(lum, 1e-4);
  const hue = localLit.div(safeLum);
  const j = lum.mul(float(1.0).add(brushJitter.sub(0.5).mul(0.18)));
  const b1 = smoothstep(0.025, 0.075, j).mul(0.16);
  const b2 = smoothstep(0.14, 0.24, j).mul(0.34);
  const b3 = smoothstep(0.42, 0.62, j).mul(0.58);
  const softCarry = lum.mul(0.32);
  return lum.greaterThan(0.0005).select(hue.mul(b1.add(b2).add(b3).add(softCarry)), vec3(0.0));
});

// Softer anime tonemap: preserves saturated poster-color blues/reds/yellows instead of ACES gray-desaturation.
const animeTonemapSRGBWithCarry = Fn(([hdrLinear, exposure]) => {
  const exposed = max(hdrLinear.mul(exposure), vec3(0.0));
  const mapped = exposed.mul(exposed.mul(0.18).add(1.0)).div(exposed.mul(0.88).add(1.0));
  const srgb = sRGBTransferOETF(clamp(mapped, vec3(0.0), vec3(1.0)));
  const hdrCarry = min(max(exposed.sub(1.05), vec3(0.0)).mul(0.36), vec3(0.85));
  return srgb.add(hdrCarry);
});

// ------------------------------------------------------------------ Shared Uniform Bundle

export function createAnimeSharedUniforms() {
  return {
    uAnimeMode: uniform(0.0),
    uKeyDir: uniform(new THREE.Vector3(0.5, 0.6, -0.5)),
    uKeyColor: uniform(new THREE.Color(1.0, 0.95, 0.88)),
    uKeyIntensity: uniform(1.2),
    uSkySunDir: uniform(new THREE.Vector3(0.5, 0.4, -0.6)),
    uAfterglow: uniform(0.0),
    uNightT: uniform(0.0),
    uGlowFactor: uniform(0.0),
    uHemiSky: uniform(new THREE.Color('#7fb5ec')),
    uHemiGround: uniform(new THREE.Color('#2f2d2a')),
    uHemiIntensity: uniform(0.36),
    uFogColor: uniform(new THREE.Color('#bdd7ea')),
    uFogFar: uniform(4800.0),
    uFogEnabled: uniform(1.0),
    uGlowColor: uniform(new THREE.Color('#fff4de')),
    uGlowStrength: uniform(0.44),
    uRoseColor: uniform(new THREE.Color('#e38578')),
    uWetness: uniform(0.0),
    uExposure: uniform(0.75),
    uHalationEnabled: uniform(1.0),
    uTime: uniform(0.0),
  };
}

// ------------------------------------------------------------------ Dual-Track 3D Procedural Street Surface Node

function buildAnimeAerialHazeFn(u) {
  return Fn(([lit, dist, viewDir]) => {
    const outCol = vec3(lit).toVar();
    If(u.uFogEnabled.greaterThan(0.5), () => {
      const nightT = clamp(u.uNightT, 0.0, 1.0);
      const afterglow = clamp(u.uAfterglow, 0.0, 1.0);
      const span = max(u.uFogFar.mul(0.58).sub(75.0), 120.0);
      const rawT = clamp(dist.sub(75.0).div(span), 0.0, 0.84);
      const layeredT = mix(rawT, floor(rawT.mul(6.0).add(0.35)).div(6.0), 0.14);

      const ray = viewDir.negate();
      const sunD = normalize(u.uSkySunDir);
      const scatter = pow(max(dot(ray, sunD), 0.0), 3.2).mul(0.62).mul(u.uGlowStrength);

      const dayHaze = mix(u.uFogColor, vec3(0.22, 0.50, 0.92), float(0.58).mul(float(1.0).sub(nightT)));
      const duskHaze = mix(
        dayHaze,
        u.uRoseColor.mul(0.78).add(vec3(0.10, 0.07, 0.24)),
        clamp(afterglow.mul(0.62), 0.0, 0.65),
      );
      const nightHaze = mix(
        duskHaze,
        vec3(0.024, 0.046, 0.145).add(u.uFogColor.mul(0.35)),
        nightT.mul(0.78),
      );
      const hazeCol = nightHaze.add(u.uGlowColor.mul(scatter));

      // Preserve warm distant window lights & neon even through atmospheric cobalt haze
      const litPeak = max(lit.r, max(lit.g, lit.b));
      const keepEm = smoothstep(0.45, 1.15, litPeak).mul(nightT).mul(0.55);
      outCol.assign(mix(lit, hazeCol, layeredT.mul(float(1.0).sub(keepEm))));
    });
    return outCol;
  });
}

function attachAnimeStreetMaterial(material, u, applyAerialHaze) {
  if (!material || material.userData?.animeHooked) return;
  if (!material.isMeshStandardMaterial && !material.isMeshPhysicalMaterial) return;
  if (material.blending === THREE.AdditiveBlending) return;

  const matName = material.name || '';
  const nl = matName.toLowerCase();
  const isWetGround = !material.transparent && isWetGroundMaterialName(nl);
  const kind = classifyAnimeMaterialKind(matName, { isTower: false, isWetGround });
  const isCel = kind === ANIME_KIND_CEL_SUBJECT;
  const isFoliage = kind === ANIME_KIND_GOUACHE_FOLIAGE;
  const isGround = kind === ANIME_KIND_GOUACHE_GROUND;
  const isLuminous = kind === ANIME_KIND_LUMINOUS;
  const isLantern =
    (nl.includes('lantern') || nl.includes('chochin') || nl.includes('fugu_glow')) &&
    !nl.includes('chochin_core');
  const isGlassSurface =
    nl.includes('glass') ||
    nl.includes('clear_lens') ||
    nl.includes('frosted_panel') ||
    nl.startsWith('window_') ||
    nl.startsWith('distant_win_');

  material.userData.animeHooked = true;
  material.userData.animeKind = kind;
  material.userData.animeWetGround = isWetGround;
  material.userData.animeFlatOverlay = isFlatOverlayMaterialName(nl);

  // Capture directional sun shadow occlusion (1.0 - shadow.r) without altering Realistic PBR shadows.
  // Because WGSL zero-initializes local properties, meshes with receiveShadow=false read 0.0 -> shadowVis = 1.0.
  const shadowOccProp = property('float', 'animeShadowOcc');
  const prevReceivedShadow = material.receivedShadowNode;
  material.receivedShadowNode = Fn(([shadowVal]) => {
    const resolved = prevReceivedShadow ? prevReceivedShadow(shadowVal) : shadowVal;
    shadowOccProp.assign(clamp(float(1.0).sub(resolved.r), 0.0, 1.0));
    return resolved;
  });

  const animeOutFn = Fn(() => {
    // 1. Compute all screen-space derivatives unconditionally in top-level uniform control flow
    //    so WGSL uniformity analysis succeeds across every WebGPU implementation.
    const rawGeomN = normalize(normalWorldGeometry);
    const geomN = frontFacing.select(rawGeomN, rawGeomN.negate());
    const wuv = animeWorldUV(positionWorld, geomN);
    const wuvFw = max(
      abs(dFdx(wuv.x)).add(abs(dFdy(wuv.x))),
      abs(dFdx(wuv.y)).add(abs(dFdy(wuv.y))),
    );
    const toKeyTop = normalize(u.uKeyDir);
    const ndlProbe = dot(geomN, toKeyTop);
    const fwHint = fwidth(ndlProbe);
    const gCoord = positionWorld.x.add(positionWorld.z).add(positionWorld.y.mul(1.15)).mul(0.16);
    const gFw = fwidth(gCoord);
    const uvCoord = isLantern ? uv() : vec2(0.0);

    const finalOut = vec4(output).toVar();

    If(u.uAnimeMode.greaterThan(0.5), () => {
      // Exact pre-metalness base color (preserves texture maps, vertex/instance colors, and interior-mapping colorNode)
      const rawBase = clamp(
        diffuseColor.rgb.add(specularColor).sub(float(0.04).mul(float(1.0).sub(metalness))),
        vec3(0.0),
        vec3(1.6),
      );

      const toEye = cameraPosition.sub(positionWorld);
      const dist = length(toEye);
      const viewDir = dist.greaterThan(1e-4).select(toEye.div(dist), vec3(0.0, 0.0, 1.0));

      const nightT = clamp(u.uNightT, 0.0, 1.0);
      const afterglow = clamp(u.uAfterglow, 0.0, 1.0);
      const shadowVis = float(1.0).sub(shadowOccProp);
      const effShadow = mix(shadowVis, 1.0, nightT.mul(0.85));
      const damp = isWetGround ? clamp(u.uWetness, 0.0, 1.0) : float(0.0);
      const detailFade = float(1.0).sub(smoothstep(42.0, 155.0, dist));

      const brushStr = float(0.5).toVar();
      const brushMed = float(0.5).toVar();
      const paperTooth = float(0.0).toVar();
      const albedo = animeGouachePigment(rawBase, float(isCel ? 1.32 : 1.24)).toVar();

      // Track 1: Hand-painted Gouache Background surface brushwork
      if (!isCel && !isLuminous) {
        If(detailFade.greaterThan(0.001), () => {
          const streakAa = float(1.0).sub(smoothstep(0.055, 0.160, wuvFw)).mul(detailFade);
          If(streakAa.greaterThan(0.001), () => {
            const rotUv = vec2(
              wuv.x.mul(0.74).add(wuv.y.mul(0.67)),
              wuv.y.mul(0.74).sub(wuv.x.mul(0.67)),
            );
            brushStr.assign(mix(0.5, animeVNoise(vec2(rotUv.x.mul(5.8), rotUv.y.mul(0.72))), streakAa));
          });
          const medAa = float(1.0).sub(smoothstep(0.35, 1.10, wuvFw)).mul(detailFade);
          If(medAa.greaterThan(0.001), () => {
            brushMed.assign(mix(0.5, animeFbm3(wuv.mul(0.42)), medAa));
          });
          const toothAa = float(1.0).sub(smoothstep(0.024, 0.070, wuvFw)).mul(detailFade);
          If(toothAa.greaterThan(0.001), () => {
            paperTooth.assign(animeVNoise(wuv.mul(11.5)).sub(0.5).mul(toothAa));
          });
        });

        if (isGround) {
          const washAa = float(1.0).sub(smoothstep(1.6, 3.8, wuvFw));
          const bigWash = float(0.48).toVar();
          If(washAa.greaterThan(0.001), () => {
            bigWash.assign(mix(0.48, animeFbm3(positionWorld.xz.mul(0.085).add(vec2(3.1, 7.4))), washAa));
          });
          const dampTint = albedo.mul(vec3(0.74, 0.74, 0.90));
          const sunWarmWash = albedo.mul(vec3(1.10, 1.04, 0.94)).add(vec3(0.018, 0.010, 0.0));
          albedo.assign(mix(albedo, dampTint, smoothstep(0.47, 0.70, bigWash).mul(0.52)));
          albedo.assign(
            mix(
              albedo,
              sunWarmWash,
              float(1.0).sub(smoothstep(0.28, 0.50, bigWash)).mul(0.42).mul(float(1.0).sub(damp.mul(0.6))),
            ),
          );
          albedo.mulAssign(float(1.0).add(brushStr.sub(0.5).mul(0.08)).add(paperTooth.mul(0.045)));
        } else if (isFoliage) {
          const leafAa = float(1.0).sub(smoothstep(0.14, 0.42, wuvFw));
          If(leafAa.greaterThan(0.001), () => {
            const leafDab = mix(
              0.48,
              animeFbm3(wuv.mul(1.65).add(vec2(positionWorld.y.mul(0.7), 2.3))),
              leafAa,
            );
            const dabHi = smoothstep(0.52, 0.60, leafDab);
            const dabLo = float(1.0).sub(smoothstep(0.36, 0.45, leafDab));
            albedo.assign(
              mix(albedo, albedo.mul(vec3(1.22, 1.26, 0.82)).add(vec3(0.02, 0.035, 0.0)), dabHi.mul(0.55)),
            );
            albedo.assign(mix(albedo, albedo.mul(vec3(0.55, 0.72, 0.88)), dabLo.mul(0.50)));
          });
        } else {
          If(detailFade.greaterThan(0.001), () => {
            const isVert = step(abs(geomN.y), 0.55);
            const dripAa = float(1.0).sub(smoothstep(0.16, 0.48, wuvFw)).mul(detailFade).mul(isVert);
            If(dripAa.greaterThan(0.001), () => {
              const rainDrip = animeVNoise(vec2(wuv.x.mul(1.45), positionWorld.y.mul(0.24)).add(vec2(4.2, 1.7)));
              const stainMask = smoothstep(0.54, 0.76, rainDrip).mul(dripAa);
              albedo.assign(mix(albedo, albedo.mul(vec3(0.78, 0.77, 0.90)), stainMask.mul(0.34)));
            });
            const stroke = brushStr.sub(0.5).mul(0.11).add(brushMed.sub(0.5).mul(0.08)).add(paperTooth.mul(0.04));
            albedo.mulAssign(float(1.0).add(stroke));
          });
        }
      }

      if (isWetGround) {
        If(damp.greaterThan(0.01), () => {
          albedo.assign(mix(albedo, albedo.mul(vec3(0.64, 0.68, 0.84)), damp.mul(0.52)));
        });
      }

      const keyCol = u.uKeyColor;
      const keyInt = clamp(max(keyCol.r, max(keyCol.g, keyCol.b)).mul(1.35), 0.35, 1.85);
      const ndlRaw = ndlProbe;
      const hemi = clamp(geomN.y.mul(0.5).add(0.5), 0.0, 1.0);

      // 80s Anime Color Theory: cool cerulean-cobalt / sunset violet shadows vs creamy sunlit / cobalt moonlight flats
      const dayShadowTint = mix(vec3(0.36, 0.49, 0.86), vec3(0.38, 0.31, 0.76), afterglow);
      const nightShadowTint = vec3(0.10, 0.17, 0.44);
      const shadowTint = mix(dayShadowTint, nightShadowTint, nightT);

      const dayLitTint = mix(vec3(1.10, 1.05, 0.95), vec3(1.24, 0.90, 0.68), afterglow.mul(0.82));
      const nightLitTint = vec3(0.24, 0.36, 0.76);
      const litTint = mix(dayLitTint, nightLitTint, nightT);

      const skyBounce = u.uHemiSky.mul(float(0.30).add(hemi.mul(0.55)))
        .add(vec3(0.020, 0.040, 0.105).mul(float(1.0).sub(nightT.mul(0.35))));
      const shadowRgb = albedo.mul(shadowTint.mul(float(0.68).add(hemi.mul(0.32))).add(skyBounce.mul(0.38)))
        .add(vec3(0.008, 0.016, 0.048).mul(float(1.0).sub(effShadow)).mul(float(0.4).add(nightT.mul(0.6))));
      const midRgb = mix(shadowRgb, albedo.mul(litTint), 0.46);
      const brightRgb = albedo.mul(
        litTint.mul(clamp(float(0.75).add(keyInt.mul(0.24)), 0.55, 1.32))
          .add(keyCol.mul(0.14).mul(float(1.0).sub(nightT.mul(0.6)))),
      );

      const surfaceRgb = vec3(shadowRgb).toVar();

      if (isCel) {
        // Track 2: 1980s Cel-Paint — hard-edged 3-band flat paint with 1px derivative antialiasing
        const celSignal = clamp(ndlRaw.mul(0.62).add(0.38), 0.0, 1.0).mul(mix(0.22, 1.0, effShadow));
        const fw = clamp(fwHint.mul(1.15), 0.010, 0.075);
        const band1 = smoothstep(float(0.32).sub(fw), float(0.32).add(fw), celSignal);
        const band2 = smoothstep(float(0.56).sub(fw), float(0.56).add(fw), celSignal);
        surfaceRgb.assign(mix(shadowRgb, midRgb, band1));
        surfaceRgb.assign(mix(surfaceRgb, brightRgb, band2));

        // Crisp Cel Specular Highlight Band (glossy Kei-car bodies, signs & street props)
        const halfV = normalize(toKeyTop.add(viewDir));
        const ndh = max(dot(geomN, halfV), 0.0);
        const specPow = mix(42.0, 14.0, roughness);
        const specVal = pow(ndh, specPow).mul(effShadow).mul(float(1.0).sub(roughness.mul(0.55)));
        const specBand = smoothstep(float(0.46).sub(fw), float(0.46).add(fw), specVal);
        const specCol = mix(vec3(1.0, 0.98, 0.92), keyCol.mul(0.6).add(vec3(0.55)), 0.35);
        surfaceRgb.addAssign(specCol.mul(specBand.mul(float(0.34).add(metalness.mul(0.30)))));

        // Binary 80s Backlight Rim Highlight (逆光の縁光)
        const fres = float(1.0).sub(clamp(dot(geomN, viewDir), 0.0, 1.0));
        const backlit = clamp(ndlRaw.negate().mul(0.5).add(0.55), 0.0, 1.0);
        const rimVal = fres.mul(fres).mul(float(0.55).add(backlit.mul(0.45))).mul(float(0.35).add(effShadow.mul(0.65)));
        const rimBand = smoothstep(float(0.56).sub(fw), float(0.56).add(fw), rimVal);
        const rimTint = mix(vec3(0.82, 0.90, 1.05), vec3(1.15, 0.78, 0.52), afterglow);
        surfaceRgb.addAssign(rimTint.mul(rimBand.mul(0.24)));
      } else {
        // Gouache Background: brushwork-modulated 3-tone poster-color wash
        const brushEdge = brushStr.sub(0.5).mul(0.15).add(brushMed.sub(0.5).mul(0.11));
        const gSignal = clamp(
          ndlRaw.mul(0.58).add(0.42).mul(mix(0.24, 1.0, effShadow)).add(brushEdge),
          0.0,
          1.0,
        );
        const b1 = smoothstep(0.28, 0.40, gSignal);
        const b2 = smoothstep(0.52, 0.66, gSignal);
        surfaceRgb.assign(mix(shadowRgb, midRgb, b1));
        surfaceRgb.assign(mix(surfaceRgb, brightRgb, b2));

        // Subtle painted highlight strip on architectural metal mullions / railings / wet stone
        If(metalness.greaterThan(0.35).or(roughness.lessThan(0.28)), () => {
          const halfV = normalize(toKeyTop.add(viewDir));
          const ndh = max(dot(geomN, halfV), 0.0);
          const glossBand = smoothstep(0.76, 0.83, ndh).mul(effShadow);
          surfaceRgb.addAssign(mix(vec3(0.85, 0.92, 1.0), keyCol, 0.4).mul(glossBand.mul(0.28)));
        });
      }

      // Extract 3D local PointLight pools (active within 36 m at dusk/night/rain) and posterize into painted bands
      const localGate = smoothstep(0.03, 0.14, u.uGlowFactor).mul(float(1.0).sub(smoothstep(46.0, 72.0, dist)));
      const pbrNoEm = max(output.rgb.sub(emissive), vec3(0.0));
      const hemiEst = mix(u.uHemiGround, u.uHemiSky, hemi).mul(u.uHemiIntensity);
      const sunEst = u.uKeyColor.mul(max(ndlRaw, 0.0).mul(shadowVis).mul(u.uKeyIntensity));
      const baseAmbientEst = rawBase.mul(hemiEst.add(sunEst).mul(0.45).add(vec3(0.05)));
      const local3dLights = max(pbrNoEm.sub(baseAmbientEst), vec3(0.0)).mul(localGate);

      const warmLocal = local3dLights.mul(mix(vec3(1.0), vec3(1.14, 0.94, 0.74), nightT.mul(0.65)));
      const paintedLocal = animePosterizeLightPool(warmLocal, brushStr);

      // Soft-compress high-intensity emissive textures so kanji signage stays legible while lamps emit halation
      const emLuma = dot(emissive, vec3(0.2126, 0.7152, 0.0722));
      const emSoft = emissive.div(float(1.0).add(emLuma.mul(0.38).mul(nightT)));
      const warmEm = emSoft.mul(mix(vec3(1.0), vec3(1.16, 0.92, 0.70), nightT.mul(0.55)));

      const lit = surfaceRgb.add(paintedLocal.mul(1.18)).add(warmEm.mul(1.18)).toVar();

      // Special Craft A: Cel-banded translucent chochin paper lanterns with hot center bulb core
      if (isLantern) {
        const facing = clamp(abs(dot(geomN, viewDir)), 0.0, 1.0);
        const uvDy = abs(fract(uvCoord.y).mul(2.0).sub(1.0));
        const vertOff = max(abs(geomN.y), uvDy.mul(0.65));
        const r2 = float(1.0).sub(facing).mul(2.2).add(vertOff.mul(vertOff).mul(2.0));
        const bulb = exp(r2.mul(-10.5));
        const scatter = float(1.0).div(float(1.0).add(r2.mul(3.4)));
        const celBulb = smoothstep(0.28, 0.46, bulb);
        const celBody = smoothstep(0.18, 0.34, scatter);
        const lanternGlow = rawBase.mul(vec3(1.04, 0.66, 0.36)).mul(float(0.24).add(celBody.mul(0.72)))
          .add(rawBase.mul(vec3(1.08, 0.96, 0.80)).mul(celBulb.mul(2.35)))
          .mul(u.uGlowFactor);
        lit.assign(surfaceRgb.mul(0.72).add(paintedLocal.mul(0.5)).add(lanternGlow).add(warmEm.mul(0.35)));
      }

      // Special Craft B: 80s Anime twin diagonal glass highlight bands on shopfronts, car glass & windows
      if (isGlassSurface) {
        const bands = animeGlassBands(gCoord, gFw);
        lit.addAssign(vec3(0.75, 0.86, 1.04).mul(bands.mul(mix(0.34, 0.14, nightT))));
      }

      // Special Craft C: 80s Anime world-anchored water-wave ribbon reflections on rain-drenched streets
      if (isWetGround) {
        If(damp.greaterThan(0.03).and(geomN.y.greaterThan(0.88)), () => {
          const waveFade = float(1.0).sub(smoothstep(28.0, 118.0, dist));
          const tWave = u.uTime.mul(0.45);
          const wp = positionWorld.xz;
          const warp = animeVNoise(vec2(wp.x.mul(0.30), wp.y.mul(0.30).add(tWave.mul(0.8)))).sub(0.5);
          const wf1 = animeVNoise(vec2(wp.x.mul(0.28).add(warp.mul(1.1)), wp.y.mul(0.55).sub(tWave.mul(1.1))));
          const wf2 = animeVNoise(vec2(wp.x.mul(0.58).sub(warp.mul(0.7)), wp.y.mul(1.12).sub(tWave.mul(1.6)))).mul(0.5);
          const waveField = wf1.mul(0.67).add(wf2.mul(0.66));
          const ribbon = mix(0.45, smoothstep(0.44, 0.50, waveField), waveFade);
          const crest = smoothstep(0.64, 0.70, waveField).mul(waveFade);

          const puddleField = animeFbm3(wp.mul(0.075).add(vec2(5.2, 1.9)));
          const puddle = smoothstep(0.44, 0.66, puddleField);
          const ndotv = clamp(dot(geomN, viewDir), 0.001, 1.0);
          const omv = float(1.0).sub(ndotv);
          const fres = mix(mix(0.06, 0.34, pow(omv, 4.0)), mix(0.18, 0.52, pow(omv, 3.0)), puddle)
            .mul(damp)
            .mul(float(1.0).sub(smoothstep(210.0, 330.0, dist)));

          const dayWater = mix(vec3(0.16, 0.38, 0.78), vec3(0.38, 0.68, 0.98), ribbon);
          const duskWater = mix(dayWater, u.uGlowColor.mul(0.85).add(vec3(0.12, 0.08, 0.24)), afterglow.mul(0.72));
          const nightPool = paintedLocal.mul(1.65).add(vec3(0.95, 0.52, 0.22).mul(u.uGlowFactor.mul(0.16)));
          const nightWater = vec3(0.022, 0.044, 0.130).add(
            nightPool.mul(float(0.18).add(ribbon.mul(0.88)).add(crest.mul(0.45))),
          );
          const waterCol = mix(duskWater, nightWater, nightT);
          lit.assign(mix(lit, waterCol, clamp(fres, 0.0, 0.62)));
        });
      }

      lit.assign(applyAerialHaze(lit, dist, viewDir));
      finalOut.assign(vec4(lit, diffuseColor.a));
    });

    return finalOut;
  });

  material.outputNode = animeOutFn();
  material.needsUpdate = true;
}

// ------------------------------------------------------------------ 4-Stage Screen-Space AnimePostNode

const _quadMesh = new QuadMesh();
const _drawSize = new Vector2();
let _savedRendererState;

export class AnimePostNode extends TempNode {
  static get type() {
    return 'AnimePostNode';
  }

  constructor(scene, camera, inputNode, sharedUniforms, placedList = []) {
    super('vec4');

    this.scene = scene;
    this.camera = camera;
    this.inputNode = inputNode;
    this.u = sharedUniforms;
    this.placed = placedList;
    this.enabled = false;
    this.updateBeforeType = NodeUpdateType.FRAME;

    // Lightweight 1x non-MSAA G-Buffer (rgb = world geometric normal * 0.5 + 0.5, a = material class) + Float32 depth
    this._gbufRT = new RenderTarget(1, 1, {
      type: UnsignedByteType,
      minFilter: NearestFilter,
      magFilter: NearestFilter,
      generateMipmaps: false,
      samples: 0,
    });
    this._gbufRT.texture.name = 'AnimePost.gbuf';
    this._gbufRT.depthTexture = new DepthTexture();
    this._gbufRT.depthTexture.type = FloatType;
    this._gbufRT.depthTexture.minFilter = NearestFilter;
    this._gbufRT.depthTexture.magFilter = NearestFilter;

    this._inkRT = new RenderTarget(1, 1, {
      type: HalfFloatType,
      depthBuffer: false,
      minFilter: LinearFilter,
      magFilter: LinearFilter,
      generateMipmaps: false,
      samples: 0,
    });
    this._inkRT.texture.name = 'AnimePost.ink';

    this._glowHRT = new RenderTarget(1, 1, {
      type: HalfFloatType,
      depthBuffer: false,
      minFilter: LinearFilter,
      magFilter: LinearFilter,
      generateMipmaps: false,
      samples: 0,
    });
    this._glowHRT.texture.name = 'AnimePost.glowH';

    this._glowVRT = new RenderTarget(1, 1, {
      type: HalfFloatType,
      depthBuffer: false,
      minFilter: LinearFilter,
      magFilter: LinearFilter,
      generateMipmaps: false,
      samples: 0,
    });
    this._glowVRT.texture.name = 'AnimePost.glowV';

    this._finalRT = new RenderTarget(1, 1, {
      type: HalfFloatType,
      depthBuffer: false,
      minFilter: LinearFilter,
      magFilter: LinearFilter,
      generateMipmaps: false,
      samples: 0,
    });
    this._finalRT.texture.name = 'AnimePost.final';

    this._gbufCamera = new PerspectiveCamera(52, 1, 1.5, ANIME_GBUF_FAR);
    this._heroRootSet = new Set();

    // Post-processing uniforms
    this._uTexel = uniform(new Vector2(1 / 1280, 1 / 800));
    this._uNear = uniform(1.5);
    this._uFar = uniform(ANIME_GBUF_FAR);

    this._gbufTexNode = texture(this._gbufRT.texture).setUpdateMatrix(false);
    this._depthTexNode = texture(this._gbufRT.depthTexture).setUpdateMatrix(false);
    this._inkTexNode = texture(this._inkRT.texture).setUpdateMatrix(false);
    this._glowHTexNode = texture(this._glowHRT.texture).setUpdateMatrix(false);
    this._glowVTexNode = texture(this._glowVRT.texture).setUpdateMatrix(false);
    this._outputTexNode = passTexture(this, this._finalRT.texture);

    // Pre-built static G-Buffer NodeMaterials (zero per-draw uniform buffer race conditions in WebGPU)
    this._opaqueGBufMats = new Map();
    this._cutoutGBufMats = new WeakMap();
    this._matKindCache = new WeakMap();

    this._inkMaterial = new NodeMaterial();
    this._inkMaterial.name = 'AnimePost.inkMat';
    this._glowHMaterial = new NodeMaterial();
    this._glowHMaterial.name = 'AnimePost.glowHMat';
    this._glowVMaterial = new NodeMaterial();
    this._glowVMaterial.name = 'AnimePost.glowVMat';
    this._standMaterial = new NodeMaterial();
    this._standMaterial.name = 'AnimePost.standMat';
  }

  _getOpaqueGBufMaterial(clsKey, clsValue, side) {
    const key = `${clsKey}|${side}`;
    let gMat = this._opaqueGBufMats.get(key);
    if (!gMat) {
      gMat = new NodeMaterial();
      gMat.name = `AnimeGBuf_${key}`;
      gMat.lights = false;
      gMat.fog = false;
      gMat.side = side;
      gMat.fragmentNode = Fn(() => {
        const rawN = normalize(normalWorldGeometry);
        const n = frontFacing.select(rawN, rawN.negate());
        return vec4(n.mul(0.5).add(0.5), float(clsValue));
      })();
      gMat.needsUpdate = true;
      this._opaqueGBufMats.set(key, gMat);
    }
    return gMat;
  }

  _getCutoutGBufMaterial(srcMat, clsKey, clsValue) {
    let byClass = this._cutoutGBufMats.get(srcMat);
    if (!byClass) {
      byClass = new Map();
      this._cutoutGBufMats.set(srcMat, byClass);
    }
    let gMat = byClass.get(clsKey);
    if (!gMat) {
      gMat = new NodeMaterial();
      gMat.name = `AnimeGBufCutout_${srcMat.name || 'mat'}_${clsKey}`;
      gMat.lights = false;
      gMat.fog = false;
      gMat.side = srcMat.side;
      const mapTex = srcMat.map;
      const cutoff = srcMat.alphaTest > 0 ? srcMat.alphaTest : 0.45;
      gMat.fragmentNode = Fn(() => {
        const a = texture(mapTex, uv()).a;
        a.lessThan(cutoff).discard();
        const rawN = normalize(normalWorldGeometry);
        const n = frontFacing.select(rawN, rawN.negate());
        return vec4(n.mul(0.5).add(0.5), float(clsValue));
      })();
      gMat.needsUpdate = true;
      byClass.set(clsKey, gMat);
    }
    return gMat;
  }

  _isInsideHeroBuilding(object) {
    let cur = object;
    while (cur) {
      if (this._heroRootSet.has(cur)) return true;
      cur = cur.parent;
    }
    return false;
  }

  _resolveGBufMaterial(object, material) {
    if (!object.isMesh || object.name === 'sky' || !material || !material.visible) return null;
    if (material.transparent || (material.transmission ?? 0) > 0) return null;
    if (material.blending === THREE.AdditiveBlending) return null;

    let meta = this._matKindCache.get(material);
    if (!meta) {
      const matName = material.name || '';
      const nl = matName.toLowerCase();
      const isHero = this._isInsideHeroBuilding(object);
      const isFlat = !isHero && (material.userData?.animeFlatOverlay ?? isFlatOverlayMaterialName(nl));
      const isWet = !isHero && (material.userData?.animeWetGround ?? isWetGroundMaterialName(nl));
      const kind = material.userData?.animeKind ?? classifyAnimeMaterialKind(matName, {
        isTower: isHero,
        isWetGround: isWet,
      });
      meta = { kind, isHero, isFlat };
      this._matKindCache.set(material, meta);
    }

    if (meta.isFlat) return null;

    // Dynamically suppress ink lines on active night/dusk emissive fixtures, lit tower suites & lit windows
    const activeGlow = this.u.uGlowFactor.value > 0.16;
    const emInt = material.emissiveIntensity ?? 0;
    const isLitNow =
      (meta.kind === ANIME_KIND_LUMINOUS && activeGlow && emInt > 0.15) ||
      (activeGlow && emInt > 1.05);

    let clsKey;
    let clsVal;
    if (isLitNow) {
      clsKey = 'lum';
      clsVal = 0.94;
    } else if (meta.kind === ANIME_KIND_LUMINOUS || meta.kind === ANIME_KIND_CEL_SUBJECT) {
      clsKey = 'cel';
      clsVal = 0.76;
    } else if (meta.kind === ANIME_KIND_GOUACHE_FOLIAGE) {
      clsKey = 'fol';
      clsVal = 0.32;
    } else if (meta.kind === ANIME_KIND_GOUACHE_GROUND) {
      clsKey = 'gnd';
      clsVal = 0.22;
    } else if (meta.isHero) {
      // 0.44 tags untouched glTF hero architecture for screen-space gouache color-theory unification
      clsKey = 'hero';
      clsVal = 0.44;
    } else {
      clsKey = 'arch';
      clsVal = 0.46;
    }

    if (material.alphaTest > 0 && material.map) {
      return this._getCutoutGBufMaterial(material, clsKey, clsVal);
    }
    return this._getOpaqueGBufMaterial(clsKey, clsVal, material.side ?? THREE.FrontSide);
  }

  setSize(width, height) {
    const w = Math.max(2, Math.floor(width));
    const h = Math.max(2, Math.floor(height));
    const hw = Math.max(1, w >> 1);
    const hh = Math.max(1, h >> 1);

    if (this._gbufRT.width !== w || this._gbufRT.height !== h) {
      this._gbufRT.setSize(w, h);
      this._inkRT.setSize(w, h);
      this._glowHRT.setSize(hw, hh);
      this._glowVRT.setSize(hw, hh);
      this._finalRT.setSize(w, h);
    }
    this._uTexel.value.set(1 / w, 1 / h);
  }

  updateBefore(frame) {
    if (!this.enabled) return;

    const { renderer } = frame;
    const { scene, camera } = this;

    const size = renderer.getDrawingBufferSize(_drawSize);
    if (size.width <= 0 || size.height <= 0) return;
    this.setSize(size.width, size.height);

    // Sync 365 m horizon G-Buffer camera directly from main camera
    const gCam = this._gbufCamera;
    gCam.matrixWorld.copy(camera.matrixWorld);
    gCam.matrixWorldInverse.copy(camera.matrixWorldInverse);
    gCam.position.copy(camera.position);
    gCam.quaternion.copy(camera.quaternion);
    gCam.scale.copy(camera.scale);
    gCam.fov = camera.fov;
    gCam.aspect = camera.aspect;
    gCam.near = camera.near;
    gCam.far = ANIME_GBUF_FAR;
    gCam.layers.mask = camera.layers.mask;
    gCam.updateProjectionMatrix();

    this._uNear.value = gCam.near;
    this._uFar.value = ANIME_GBUF_FAR;

    this._heroRootSet.clear();
    if (Array.isArray(this.placed)) {
      for (let i = 0; i < this.placed.length; i++) {
        const entry = this.placed[i];
        if (entry?.group && !entry.hidden) this._heroRootSet.add(entry.group);
      }
    }

    const prevTransparent = renderer.transparent;
    const prevAutoClear = renderer.autoClear;
    _savedRendererState = RendererUtils.resetRendererAndSceneState(renderer, scene, _savedRendererState);

    // 0. 1x Non-MSAA G-Buffer Pass (Normal + Material Class + Depth32Float, <=365 m)
    scene.overrideMaterial = null;
    renderer.transparent = false;
    renderer.autoClear = true;
    renderer.setClearColor(0x8080ff, 0.0);
    renderer.setRenderTarget(this._gbufRT);
    renderer.setRenderObjectFunction((object, scn, cam, geometry, material, group, ...rest) => {
      const gMat = this._resolveGBufMaterial(object, material);
      if (gMat !== null) {
        renderer.renderObject(object, scn, cam, geometry, gMat, group, ...rest);
      }
    });
    renderer.render(scene, gCam);

    renderer.setRenderObjectFunction(_savedRendererState.renderObjectFunction);
    renderer.transparent = prevTransparent;

    // 1. Colored-Pencil / Cel Ink & HDR Halation Extraction Pass (full-res)
    _quadMesh.material = this._inkMaterial;
    renderer.setRenderTarget(this._inkRT);
    _quadMesh.render(renderer);

    // 2. Half-Res 5-Tap Bilinear Gaussian Horizontal Blur Pass
    _quadMesh.material = this._glowHMaterial;
    renderer.setRenderTarget(this._glowHRT);
    _quadMesh.render(renderer);

    // 3. Half-Res 5-Tap Bilinear Gaussian Vertical Blur + 8-Tap Tilted Cross-Starburst Pass
    _quadMesh.material = this._glowVMaterial;
    renderer.setRenderTarget(this._glowVRT);
    _quadMesh.render(renderer);

    // 4. 1980s Rostrum Photography Stand & 35mm Fujicolor Film Halation Composite Pass (full-res)
    _quadMesh.material = this._standMaterial;
    renderer.setRenderTarget(this._finalRT);
    _quadMesh.render(renderer);

    renderer.autoClear = prevAutoClear;
    RendererUtils.restoreRendererAndSceneState(renderer, scene, _savedRendererState);
  }

  setup(builder) {
    const u = this.u;
    const uTexel = this._uTexel;
    const uNear = this._uNear;
    const uFar = this._uFar;

    const invViewZ = (depthSample) => {
      const vz = perspectiveDepthToViewZ(depthSample, uNear, uFar);
      return max(float(-1.0).div(min(vz, -1e-4)), 1e-6);
    };

    // Pass 1: Colored-Pencil / Cel Ink & Hero Tower Gouache Grade
    const inkPassFn = Fn(() => {
      const texel = uTexel;
      const uvMin = texel.mul(0.5);
      const uvMax = vec2(1.0).sub(uvMin);
      const uvC = clamp(uv(), uvMin, uvMax);

      // Exact 1-texel cross neighborhood (sampled unconditionally in uniform control flow for WebGPU WGSL compliance)
      const uvN = clamp(uvC.add(vec2(0.0, texel.y.negate())), uvMin, uvMax);
      const uvS = clamp(uvC.add(vec2(0.0, texel.y)), uvMin, uvMax);
      const uvW = clamp(uvC.add(vec2(texel.x.negate(), 0.0)), uvMin, uvMax);
      const uvE = clamp(uvC.add(vec2(texel.x, 0.0)), uvMin, uvMax);

      const gc = this._gbufTexNode.sample(uvC);
      const gn = this._gbufTexNode.sample(uvN);
      const gs = this._gbufTexNode.sample(uvS);
      const gw = this._gbufTexNode.sample(uvW);
      const ge = this._gbufTexNode.sample(uvE);

      const dc = this._depthTexNode.sample(uvC);
      const dn = this._depthTexNode.sample(uvN);
      const ds = this._depthTexNode.sample(uvS);
      const dw = this._depthTexNode.sample(uvW);
      const de = this._depthTexNode.sample(uvE);

      const rawLin = max(this.inputNode.sample(uvC).rgb, vec3(0.0)).toVar();
      const cls0 = gc.a;
      const nightT = clamp(u.uNightT, 0.0, 1.0);
      const afterglow = clamp(u.uAfterglow, 0.0, 1.0);

      // Unify untouched glTF hero buildings (cls ~ 0.44) into the 80s Gouache pigment & cerulean-cobalt shadow palette
      // purely in screen space without mutating any glTF material property.
      const isHeroPixel = abs(cls0.sub(0.44)).lessThan(0.012);
      If(isHeroPixel, () => {
        const ncHero = normalize(gc.rgb.mul(2.0).sub(1.0));
        const ndlHero = dot(ncHero, normalize(u.uKeyDir));
        const linLuma = dot(rawLin, vec3(0.2126, 0.7152, 0.0722));
        const linPeak = max(rawLin.r, max(rawLin.g, rawLin.b));
        // Preserve warm glowing interior suites (The Stack 64 circuits & Highrise House rooms) untouched
        const roomGlowKeep = smoothstep(0.32, 0.95, linPeak).mul(mix(0.25, 0.92, nightT));
        const gouacheLin = animeGouachePigment(rawLin, float(1.18));
        const shdWeight = float(1.0).sub(smoothstep(-0.08, 0.34, ndlHero)).mul(float(1.0).sub(roomGlowKeep));
        const heroShdTint = mix(
          mix(vec3(0.76, 0.88, 1.24), vec3(0.84, 0.76, 1.22), afterglow),
          vec3(0.68, 0.80, 1.26),
          nightT,
        );
        const tintedHero = mix(gouacheLin, gouacheLin.mul(heroShdTint).add(vec3(0.004, 0.008, 0.022).mul(float(1.0).sub(linLuma))), shdWeight.mul(0.62));
        rawLin.assign(mix(tintedHero, rawLin.mul(mix(vec3(1.0), vec3(1.10, 0.94, 0.78), nightT.mul(0.45))), roomGlowKeep));
      });

      const srcRgb = animeTonemapSRGBWithCarry(rawLin, u.uExposure);
      const luma = dot(srcRgb, vec3(0.2126, 0.7152, 0.0722));
      const peak = max(srcRgb.r, max(srcRgb.g, srcRgb.b));
      const isLum = cls0.greaterThanEqual(0.88);
      const lumBonus = isLum.and(peak.greaterThan(0.62)).select(float(0.45), float(0.0));
      const halEnergy = clamp(smoothstep(0.76, 1.28, peak).mul(0.85).add(lumBonus), 0.0, 1.5);

      const maxCls = max(cls0, max(max(gn.a, gs.a), max(gw.a, ge.a)));
      const zc = invViewZ(dc);
      const distM = float(1.0).div(max(zc, 1e-5));

      const outRgb = vec3(srcRgb).toVar();

      If(maxCls.greaterThanEqual(0.05).and(distM.lessThan(355.0)), () => {
        const zn = invViewZ(dn);
        const zs = invViewZ(ds);
        const zw = invViewZ(dw);
        const ze = invViewZ(de);

        // Planar-compensated second-difference depth jump (zero false contours on angled streets & walls)
        const lapH = abs(zw.add(ze).sub(zc.mul(2.0)));
        const lapV = abs(zn.add(zs).sub(zc.mul(2.0)));
        const zMax = max(zc, max(max(zn, zs), max(zw, ze)));
        const zMin = min(zc, min(min(zn, zs), min(zw, ze)));
        const relLap = max(lapH, lapV).div(max(zMax, 1e-5));
        const relSpan = zMax.sub(zMin).div(max(zMax, 1e-5));

        const silhouette = smoothstep(0.055, 0.17, relLap).mul(smoothstep(0.08, 0.24, relSpan));
        const bigSil = smoothstep(0.18, 0.48, relSpan);

        // 3D geometric normal crease detection within <135 m
        const crease = float(0.0).toVar();
        const creaseDistFade = float(1.0).sub(smoothstep(40.0, 135.0, distM));
        If(creaseDistFade.greaterThan(0.001).and(cls0.greaterThan(0.05)), () => {
          const nc = normalize(gc.rgb.mul(2.0).sub(1.0));
          const nDiff = float(0.0).toVar();
          If(gn.a.greaterThan(0.05), () => {
            nDiff.assign(max(nDiff, float(1.0).sub(dot(nc, normalize(gn.rgb.mul(2.0).sub(1.0))))));
          });
          If(gs.a.greaterThan(0.05), () => {
            nDiff.assign(max(nDiff, float(1.0).sub(dot(nc, normalize(gs.rgb.mul(2.0).sub(1.0))))));
          });
          If(gw.a.greaterThan(0.05), () => {
            nDiff.assign(max(nDiff, float(1.0).sub(dot(nc, normalize(gw.rgb.mul(2.0).sub(1.0))))));
          });
          If(ge.a.greaterThan(0.05), () => {
            nDiff.assign(max(nDiff, float(1.0).sub(dot(nc, normalize(ge.rgb.mul(2.0).sub(1.0))))));
          });
          crease.assign(smoothstep(0.34, 0.68, nDiff).mul(0.52).mul(creaseDistFade));
        });

        const edgeCel = maxCls.greaterThanEqual(0.62).and(maxCls.lessThan(0.88));
        const edgeThin = cls0.greaterThan(0.05).and(cls0.lessThan(0.36)).and(maxCls.lessThan(0.60));

        const edge = max(silhouette.mul(float(0.72).add(bigSil.mul(0.28))), crease).toVar();
        If(edgeThin, () => {
          edge.mulAssign(0.44);
        });
        edge.assign(
          edgeCel.select(
            clamp(edge.mul(1.08), 0.0, 1.0),
            edge.mul(mix(0.62, 0.82, bigSil)),
          ),
        );

        const farFade = float(1.0)
          .sub(smoothstep(90.0, 320.0, distM).mul(0.86))
          .mul(float(1.0).sub(smoothstep(310.0, 355.0, distM)));
        const lumSuppress = float(1.0)
          .sub(smoothstep(0.76, 1.16, max(luma, peak.mul(0.85))))
          .mul(isLum.select(float(0.06), float(1.0)));
        const maxEdge = edgeCel.select(float(0.90), float(0.66));
        edge.assign(clamp(edge.mul(farFade).mul(lumSuppress), 0.0, maxEdge));

        // Colored-pencil tinting on Gouache Background (70% local darkened paint) vs dark cel ink (20%)
        const baseInk = mix(vec3(0.13, 0.10, 0.17), vec3(0.07, 0.09, 0.20), nightT);
        const coloredPencil = min(srcRgb, vec3(1.0)).mul(vec3(0.36, 0.37, 0.52));
        const inkCol = mix(baseInk, coloredPencil, edgeCel.select(float(0.20), float(0.70))).toVar();

        // Distant outlines dissolve softly into atmospheric haze color
        const hazeSrgb = sRGBTransferOETF(clamp(u.uFogColor, vec3(0.0), vec3(1.0)));
        const hazeBlend = smoothstep(70.0, 280.0, distM).mul(0.72);
        inkCol.assign(mix(inkCol, hazeSrgb.mul(0.68).add(vec3(0.03, 0.05, 0.12)), hazeBlend));

        outRgb.assign(mix(srcRgb, inkCol, edge));
      });

      return vec4(outRgb, halEnergy);
    });

    // Pass 2: Half-Res 5-Tap Bilinear Gaussian Horizontal Blur
    const extractGlow = Fn(([sampleUv]) => {
      const s = this._inkTexNode.sample(sampleUv);
      const peak = max(s.r, max(s.g, s.b));
      const mistW = smoothstep(0.64, 1.15, peak);
      const halW = max(s.a, smoothstep(0.85, 1.35, peak));
      const rgb = min(s.rgb, vec3(1.8)).mul(mistW.mul(0.55).add(halW.mul(0.85)));
      return vec4(rgb, halW);
    });

    const glowHPassFn = Fn(() => {
      const dx = vec2(uTexel.x.mul(2.35), 0.0);
      const uvMin = uTexel.mul(0.5);
      const uvMax = vec2(1.0).sub(uvMin);
      const uvC = clamp(uv(), uvMin, uvMax);

      const acc = extractGlow(uvC).mul(0.227027).toVar();
      acc.addAssign(extractGlow(clamp(uvC.add(dx.mul(1.461538)), uvMin, uvMax)).mul(0.316217));
      acc.addAssign(extractGlow(clamp(uvC.sub(dx.mul(1.461538)), uvMin, uvMax)).mul(0.316217));
      acc.addAssign(extractGlow(clamp(uvC.add(dx.mul(3.969231)), uvMin, uvMax)).mul(0.070270));
      acc.addAssign(extractGlow(clamp(uvC.sub(dx.mul(3.969231)), uvMin, uvMax)).mul(0.070270));
      return acc;
    });

    // Pass 3: Half-Res 5-Tap Bilinear Gaussian Vertical Blur + 8-Tap Tilted Cross-Starburst
    const glowVPassFn = Fn(() => {
      const dy = vec2(0.0, uTexel.y.mul(2.35));
      const uvMin = uTexel.mul(0.5);
      const uvMax = vec2(1.0).sub(uvMin);
      const uvC = clamp(uv(), uvMin, uvMax);

      const acc = this._glowHTexNode.sample(uvC).mul(0.227027).toVar();
      acc.addAssign(this._glowHTexNode.sample(clamp(uvC.add(dy.mul(1.461538)), uvMin, uvMax)).mul(0.316217));
      acc.addAssign(this._glowHTexNode.sample(clamp(uvC.sub(dy.mul(1.461538)), uvMin, uvMax)).mul(0.316217));
      acc.addAssign(this._glowHTexNode.sample(clamp(uvC.add(dy.mul(3.969231)), uvMin, uvMax)).mul(0.070270));
      acc.addAssign(this._glowHTexNode.sample(clamp(uvC.sub(dy.mul(3.969231)), uvMin, uvMax)).mul(0.070270));

      const dir1 = vec2(uTexel.x.mul(0.24), uTexel.y.mul(2.85));
      const dir2 = vec2(uTexel.x.mul(2.85), uTexel.y.mul(-0.24));
      const s1NearA = this._inkTexNode.sample(clamp(uvC.add(dir1.mul(3.36)), uvMin, uvMax));
      const s1NearB = this._inkTexNode.sample(clamp(uvC.sub(dir1.mul(3.36)), uvMin, uvMax));
      const s1FarA = this._inkTexNode.sample(clamp(uvC.add(dir1.mul(7.92)), uvMin, uvMax));
      const s1FarB = this._inkTexNode.sample(clamp(uvC.sub(dir1.mul(7.92)), uvMin, uvMax));
      const s2NearA = this._inkTexNode.sample(clamp(uvC.add(dir2.mul(2.38)), uvMin, uvMax));
      const s2NearB = this._inkTexNode.sample(clamp(uvC.sub(dir2.mul(2.38)), uvMin, uvMax));
      const s2FarA = this._inkTexNode.sample(clamp(uvC.add(dir2.mul(5.61)), uvMin, uvMax));
      const s2FarB = this._inkTexNode.sample(clamp(uvC.sub(dir2.mul(5.61)), uvMin, uvMax));

      const star = s1NearA.rgb.mul(s1NearA.a).add(s1NearB.rgb.mul(s1NearB.a)).mul(0.154)
        .add(s1FarA.rgb.mul(s1FarA.a).add(s1FarB.rgb.mul(s1FarB.a)).mul(0.066))
        .add(s2NearA.rgb.mul(s2NearA.a).add(s2NearB.rgb.mul(s2NearB.a)).mul(0.0955))
        .add(s2FarA.rgb.mul(s2FarA.a).add(s2FarB.rgb.mul(s2FarB.a)).mul(0.0409));

      return vec4(acc.rgb.add(star), acc.a);
    });

    // Pass 4: 1980s Rostrum Stand & 35mm Fujicolor Film Halation Composite
    const standPassFn = Fn(() => {
      const texel = uTexel;
      const uvMin = texel.mul(0.5);
      const uvMax = vec2(1.0).sub(uvMin);
      const uvC = clamp(uv(), uvMin, uvMax);
      const nightT = clamp(u.uNightT, 0.0, 1.0);

      // 1. Subtle peripheral lens chromatic warmth (sampled in uniform control flow, gated to r2 > 0.06)
      const centered = uvC.sub(vec2(0.5));
      const r2 = dot(centered, centered);
      const c0 = this._inkTexNode.sample(uvC);
      const caOff = centered.mul(r2.mul(0.60)).mul(texel);
      const cr = this._inkTexNode.sample(clamp(uvC.add(caOff), uvMin, uvMax)).r;
      const cb = this._inkTexNode.sample(clamp(uvC.sub(caOff), uvMin, uvMax)).b;
      const caRgb = vec3(mix(c0.r, cr, 0.35), c0.g, mix(c0.b, cb, 0.35));
      const col = r2.greaterThan(0.06).select(caRgb, c0.rgb).toVar();

      // 2. Rostrum stand acrylic micro-softness via 2 diagonal bilinear taps
      const sOff = texel.mul(0.55);
      const n1 = this._inkTexNode.sample(clamp(uvC.add(sOff), uvMin, uvMax)).rgb;
      const n2 = this._inkTexNode.sample(clamp(uvC.sub(sOff), uvMin, uvMax)).rgb;
      col.assign(mix(col, n1.add(n2).mul(0.5), 0.10));

      // 3. 80s Film Halation (inner warm amber -> outer crimson-red film-base bounce) + Pro-Mist diffusion
      const gInner = this._glowVTexNode.sample(uvC);
      const hStep = texel.mul(4.6);
      const gWide = this._glowVTexNode.sample(clamp(uvC.add(hStep), uvMin, uvMax))
        .add(this._glowVTexNode.sample(clamp(uvC.sub(hStep), uvMin, uvMax)))
        .mul(0.5);

      const selfMask = clamp(c0.a.mul(0.85), 0.0, 0.82);
      const halAmber = gInner.a.mul(vec3(1.00, 0.56, 0.20)).mul(0.20);
      const halCrimson = gWide.a.mul(vec3(0.96, 0.20, 0.16)).mul(0.24);
      const proMist = gInner.rgb.mul(0.20).add(gWide.rgb.mul(0.14))
        .mul(mix(vec3(1.0, 0.97, 0.94), vec3(0.92, 0.95, 1.04), nightT));
      const opticalAdd = halAmber.add(halCrimson).mul(float(1.0).sub(selfMask))
        .add(proMist.mul(float(1.0).sub(selfMask.mul(0.45))))
        .mul(u.uHalationEnabled);

      col.addAssign(opticalAdd.mul(float(1.0).sub(clamp(col, vec3(0.0), vec3(1.0)).mul(0.58))));

      // 4. Vintage 80s Fujicolor cobalt-violet shadow floor lift + warm vignette
      const lift = mix(vec3(0.010, 0.012, 0.026), vec3(0.014, 0.015, 0.034), nightT);
      col.addAssign(lift.mul(float(1.0).sub(clamp(col, vec3(0.0), vec3(1.0)))));

      const vig = float(1.0).sub(smoothstep(0.18, 0.78, r2).mul(0.16));
      col.assign(clamp(col.mul(vig), vec3(0.0), vec3(1.0)));

      return vec4(col, 1.0);
    });

    const sharedCtx = builder.getSharedContext();
    this._inkMaterial.fragmentNode = inkPassFn().context(sharedCtx);
    this._inkMaterial.needsUpdate = true;

    this._glowHMaterial.fragmentNode = glowHPassFn().context(sharedCtx);
    this._glowHMaterial.needsUpdate = true;

    this._glowVMaterial.fragmentNode = glowVPassFn().context(sharedCtx);
    this._glowVMaterial.needsUpdate = true;

    this._standMaterial.fragmentNode = standPassFn().context(sharedCtx);
    this._standMaterial.needsUpdate = true;

    return this._outputTexNode;
  }

  dispose() {
    this._gbufRT.dispose();
    this._inkRT.dispose();
    this._glowHRT.dispose();
    this._glowVRT.dispose();
    this._finalRT.dispose();
    this._inkMaterial.dispose();
    this._glowHMaterial.dispose();
    this._glowVMaterial.dispose();
    this._standMaterial.dispose();
    for (const m of this._opaqueGBufMats.values()) m.dispose();
    this._opaqueGBufMats.clear();
  }
}

// ------------------------------------------------------------------ High-Level System Factory

export function createAnimeStyleSystem({ scene, camera, scenePassColor, placed, sharedUniforms }) {
  const u = sharedUniforms ?? createAnimeSharedUniforms();
  const applyAerialHaze = buildAnimeAerialHazeFn(u);
  const rawPostNode = new AnimePostNode(scene, camera, nodeObject(scenePassColor), u, placed);
  const postNode = nodeObject(rawPostNode);
  let enabled = false;

  function registerStreetGroup(streetGroup) {
    if (!streetGroup) return;
    const seen = new Set();
    const hookMat = (mat) => {
      if (!mat || seen.has(mat)) return;
      seen.add(mat);
      attachAnimeStreetMaterial(mat, u, applyAerialHaze);
    };

    const ground = streetGroup.userData?.ground;
    if (ground?.material) hookMat(ground.material);

    const mats = streetGroup.userData?.mats;
    if (mats) {
      for (const val of Object.values(mats)) {
        if (Array.isArray(val)) {
          for (const item of val) hookMat(item?.material ?? item);
        } else if (val?.material) {
          hookMat(val.material);
        }
      }
    }

    streetGroup.traverse((obj) => {
      if (!obj.isMesh || !obj.material) return;
      if (Array.isArray(obj.material)) {
        obj.material.forEach(hookMat);
      } else {
        hookMat(obj.material);
      }
    });
  }

  function setEnabled(next) {
    enabled = Boolean(next);
    u.uAnimeMode.value = enabled ? 1.0 : 0.0;
    rawPostNode.enabled = enabled;
    postNode.enabled = enabled;
    return enabled;
  }

  function setHalationEnabled(next) {
    u.uHalationEnabled.value = next ? 1.0 : 0.0;
  }

  function setFogEnabled(next) {
    u.uFogEnabled.value = next ? 1.0 : 0.0;
  }

  return {
    uniforms: u,
    postNode,
    registerStreetGroup,
    setEnabled,
    isEnabled: () => enabled,
    setHalationEnabled,
    setFogEnabled,
  };
}
