// 24-hour Time-of-Day lighting, procedural sky/stars/moon, dynamic PMREM reflections,
// street/tower night illumination, and multi-state Weather Simulation for Playground.
import * as THREE from 'three/webgpu';
import {
  Fn,
  If,
  abs,
  cameraPosition,
  clamp,
  cos,
  dot,
  exp,
  float,
  floor,
  fract,
  instancedBufferAttribute,
  length,
  materialColor,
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
  sqrt,
  texture,
  texture3D,
  uniform,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import { terrainHeightAt, terrainPitchZAt } from './models.js';
import ATMO_SPEC from '../atmosphere_spec.json';

export const WEATHER_MODES = ATMO_SPEC.weatherModes;

// Five curated atmospheric presets: Morning Glow (朝霞), Angled Day (白天),
// Golden Sunset (傍晚), Deep Blue Hour (蓝调), and Luminous Night (夜晚).
export const TIME_PRESETS = ATMO_SPEC.timePresets;

// Keyframes across a 24-hour cycle (hours 0..24), shared with Cycles & ThreeRT via `streets/atmosphere_spec.json`.
const TIME_KEYFRAMES = ATMO_SPEC.timeKeyframes;

const _cA = new THREE.Color();
const _cB = new THREE.Color();

function sampleTimeKeyframes(hour) {
  const h = ((hour % 24) + 24) % 24;
  let k0 = TIME_KEYFRAMES[0];
  let k1 = TIME_KEYFRAMES[TIME_KEYFRAMES.length - 1];
  for (let i = 0; i < TIME_KEYFRAMES.length - 1; i++) {
    if (h >= TIME_KEYFRAMES[i].hour && h <= TIME_KEYFRAMES[i + 1].hour) {
      k0 = TIME_KEYFRAMES[i];
      k1 = TIME_KEYFRAMES[i + 1];
      break;
    }
  }
  const span = Math.max(k1.hour - k0.hour, 0.0001);
  const t = THREE.MathUtils.smoothstep((h - k0.hour) / span, 0, 1);
  const lerpHex = (hexA, hexB, out = new THREE.Color()) => {
    _cA.set(hexA);
    _cB.set(hexB);
    return out.copy(_cA).lerp(_cB, t);
  };
  return {
    zenith: lerpHex(k0.zenith, k1.zenith),
    midSky: lerpHex(k0.midSky, k1.midSky),
    horizon: lerpHex(k0.horizon, k1.horizon),
    glowColor: lerpHex(k0.glowColor, k1.glowColor),
    sunColor: lerpHex(k0.sunColor, k1.sunColor),
    hemiSky: lerpHex(k0.hemiSky, k1.hemiSky),
    hemiGround: lerpHex(k0.hemiGround, k1.hemiGround),
    hemiIntensity: THREE.MathUtils.lerp(k0.hemiIntensity, k1.hemiIntensity, t),
    fogColor: lerpHex(k0.fogColor, k1.fogColor),
    exposure: THREE.MathUtils.lerp(k0.exposure, k1.exposure, t),
    envIntensity: THREE.MathUtils.lerp(k0.envIntensity, k1.envIntensity, t),
    tyndall: THREE.MathUtils.lerp(k0.tyndall, k1.tyndall, t),
  };
}

export function formatHour(hour) {
  const h = ((hour % 24) + 24) % 24;
  const hh = Math.floor(h);
  const mm = Math.floor((h - hh) * 60);
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

export function phaseLabel(hour) {
  const h = ((hour % 24) + 24) % 24;
  if (h >= 5.0 && h < 7.3) return 'Dawn · 朝霞';
  if (h >= 7.3 && h < 16.5) return 'Day · 白天';
  if (h >= 16.5 && h < 18.25) return 'Sunset · 傍晚';
  if (h >= 18.25 && h < 19.65) return 'Blue Hour · 蓝调';
  return 'Night · 夜晚';
}

// Realistic 24-hour grouped skyscraper lighting schedule for The Stack's 64 circuits.
const STACK_OFFICE_CURVE = ATMO_SPEC.occupancyCurves.office;
const STACK_APARTMENT_CURVE = ATMO_SPEC.occupancyCurves.apartment;
const STACK_MALL_CURVE = ATMO_SPEC.occupancyCurves.mall;
const STACK_GARDEN_CURVE = ATMO_SPEC.occupancyCurves.garden;

function sampleStackCurve(curve, hour) {
  const h = ((hour % 24) + 24) % 24;
  for (let i = 0; i < curve.length - 1; i++) {
    const [h0, v0] = curve[i];
    const [h1, v1] = curve[i + 1];
    if (h >= h0 && h <= h1) {
      const t = (h - h0) / Math.max(1e-6, h1 - h0);
      return v0 + (v1 - v0) * t;
    }
  }
  return curve[0][1];
}

const EMISSIVE_TEMP_COLORS = Object.freeze({
  warm: 0xffb969,
  daylight: 0xdbeafe,
  cool: 0xeef6ff,
});

/**
 * Unified building-agnostic emissive material classifier.
 * Canonical naming: `Emissive_<Baked|Realtime>_<Warm|Daylight|Cool>[_<Office|Apt|Mall|Podium|Garden>][_G<NN>]`
 * Also maps legacy `Stack_*`, `CeilingLight_*`, and `PodiumCeilingLight_*` names into the same schema.
 */
export function classifyEmissiveMaterial(matName) {
  if (!matName) return null;

  // 1. Canonical unified naming: Emissive_<Baked|Realtime>_<Warm|Daylight|Cool>[_<Role>][_G<NN>]
  let m = matName.match(
    /^Emissive_(Baked|Realtime)_(Warm|Daylight|Cool)(?:_(Office|Apt|Mall|Podium|Garden|Arcade))?(?:_G(\d+))?/i,
  );
  if (m) {
    const mode = m[1].toLowerCase();
    const temp = m[2].toLowerCase();
    const role = m[3] ? m[3].toLowerCase() : null;
    const group = m[4] ? parseInt(m[4], 10) : null;
    const isPodium = role === 'mall' || role === 'podium';
    let schedule = 'garden';
    if (isPodium) schedule = 'mall';
    else if (role === 'office') schedule = 'office';
    else if (role === 'apt') schedule = 'apartment';
    else if (group !== null) schedule = temp === 'daylight' ? 'office' : 'apartment';
    else if (mode === 'baked') schedule = 'mall';
    const peak = mode === 'realtime' ? 3.2 : (isPodium ? 2.2 : (temp === 'warm' ? 2.7 : 2.5));
    return {
      mode,
      temp,
      schedule,
      group,
      isPodium,
      peak,
      colorHex: EMISSIVE_TEMP_COLORS[temp] ?? 0xffb969,
    };
  }

  // 2. Legacy aliases (The Stack & Highrise House) mapped into the same two-mode schema
  if (matName.startsWith('Stack_')) {
    m = matName.match(/^Stack_Light_Daylight_G(\d+)/);
    if (m) {
      return { mode: 'baked', temp: 'daylight', schedule: 'office', group: parseInt(m[1], 10), isPodium: false, peak: 2.4, colorHex: EMISSIVE_TEMP_COLORS.daylight };
    }
    m = matName.match(/^Stack_Light_Warm_G(\d+)/);
    if (m) {
      return { mode: 'baked', temp: 'warm', schedule: 'apartment', group: parseInt(m[1], 10), isPodium: false, peak: 2.7, colorHex: EMISSIVE_TEMP_COLORS.warm };
    }
    if (matName.startsWith('Stack_Mall_Glow')) {
      return { mode: 'baked', temp: 'daylight', schedule: 'mall', group: null, isPodium: true, peak: 2.0, colorHex: EMISSIVE_TEMP_COLORS.daylight };
    }
    if (matName.startsWith('Stack_Light_Warm')) {
      return { mode: 'realtime', temp: 'warm', schedule: 'garden', group: null, isPodium: false, peak: 3.2, colorHex: EMISSIVE_TEMP_COLORS.warm };
    }
    return null;
  }

  m = matName.match(/^CeilingLight_Daylight_G(\d+)/);
  if (m) {
    return { mode: 'baked', temp: 'daylight', schedule: 'apartment', group: parseInt(m[1], 10), isPodium: false, peak: 2.5, colorHex: EMISSIVE_TEMP_COLORS.daylight };
  }
  m = matName.match(/^CeilingLight_Warm_G(\d+)/);
  if (m) {
    return { mode: 'baked', temp: 'warm', schedule: 'apartment', group: parseInt(m[1], 10), isPodium: false, peak: 2.7, colorHex: EMISSIVE_TEMP_COLORS.warm };
  }
  m = matName.match(/^PodiumCeilingLight_(Cool|Warm)/);
  if (m) {
    const temp = m[1].toLowerCase();
    return { mode: 'baked', temp, schedule: 'mall', group: null, isPodium: true, peak: 2.2, colorHex: EMISSIVE_TEMP_COLORS[temp] ?? EMISSIVE_TEMP_COLORS.warm };
  }
  return null;
}

function emissiveLampIntensity(matName, hour, sunUpFactor, weatherOfficeFloor = 0) {
  if (!matName) return null;
  if (matName === 'Stack_Ceiling_Slab') {
    // Keep cream ceiling bounce only in daylight; at night unlit floors and
    // open refuge slabs must stay dark so lit office/apartment suites pop.
    return 0.32 * sunUpFactor;
  }
  const info = classifyEmissiveMaterial(matName);
  if (!info) return null;

  if (info.group !== null) {
    const g = info.group;
    const isWarm = info.temp === 'warm';
    const rank = isWarm ? ((g * 23 + 11) % 32) / 32 : ((g * 19 + 7) % 32) / 32;
    const bright = isWarm
      ? 0.70 + 0.60 * (((g * 17 + 5) % 32) / 31)
      : 0.72 + 0.56 * (((g * 13 + 3) % 32) / 31);
    const curve = info.schedule === 'office' ? STACK_OFFICE_CURVE : STACK_APARTMENT_CURVE;
    const occ = info.schedule === 'office'
      ? Math.max(sampleStackCurve(curve, hour), weatherOfficeFloor)
      : sampleStackCurve(curve, hour);
    if (occ <= 0.001) return 0;
    return THREE.MathUtils.smoothstep(occ, rank - 0.015, rank + 0.015) * info.peak * bright;
  }
  if (info.schedule === 'mall') {
    return Math.max(sampleStackCurve(STACK_MALL_CURVE, hour), weatherOfficeFloor * 0.6) * info.peak;
  }
  return sampleStackCurve(STACK_GARDEN_CURVE, hour) * info.peak;
}

function createSnowflakeTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  const g = ctx.createRadialGradient(32, 32, 2, 32, 32, 30);
  g.addColorStop(0, 'rgba(255,255,255,1.0)');
  g.addColorStop(0.45, 'rgba(240,247,255,0.8)');
  g.addColorStop(1, 'rgba(240,247,255,0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createLampPoolTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 62);
  g.addColorStop(0.0, 'rgba(255, 214, 148, 0.95)');
  g.addColorStop(0.35, 'rgba(255, 186, 102, 0.45)');
  g.addColorStop(0.75, 'rgba(255, 168, 82, 0.10)');
  g.addColorStop(1.0, 'rgba(255, 160, 72, 0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createAtmosphereSystem({ scene, renderer, camera, controls, placed, animeUniforms = null }) {
  // ------------------------------------------------------------------ sky dome (TSL)
  const skyUniforms = {
    uZenith: uniform(new THREE.Color('#06348c')),
    uMidSky: uniform(new THREE.Color('#1562d6')),
    uHorizon: uniform(new THREE.Color('#74bcf7')),
    uGlowColor: uniform(new THREE.Color('#ffb56b')),
    uRoseColor: uniform(new THREE.Color('#e38578')),
    uFireCloudColor: uniform(new THREE.Color('#ff5d30')),
    uFireCloudGold: uniform(new THREE.Color('#ffd67a')),
    uCloudShadowColor: uniform(new THREE.Color('#2c354c')),
    uFireCloudStrength: uniform(0.0),
    uTyndall: uniform(0.0),
    uSunColor: uniform(new THREE.Color('#fff0d4')),
    uSunDirection: uniform(new THREE.Vector3(0.6, 0.55, -0.5)),
    uMoonDirection: uniform(new THREE.Vector3(-0.3, 0.55, -0.4)),
    uStarIntensity: uniform(0.0),
    uMoonVisibility: uniform(0.0),
    uCloudCover: uniform(0.30),
    uCloudDarkness: uniform(0.0),
    uCloudTint: uniform(new THREE.Color('#ffffff')),
    uAfterglowStrength: uniform(0.0),
    uTime: uniform(0.0),
    uAnimeMode: animeUniforms ? animeUniforms.uAnimeMode : uniform(0.0),
    uNightT: animeUniforms ? animeUniforms.uNightT : uniform(0.0),
  };

  const tslHash2 = (p) => fract(sin(dot(p, vec2(127.1, 311.7))).mul(43758.5453));
  const tslHash3 = (p) => fract(sin(dot(p, vec3(127.1, 311.7, 74.7))).mul(43758.5453));

  const tslNoise = Fn(([p]) => {
    const i = floor(p);
    const f = fract(p);
    const u = f.mul(f).mul(float(3.0).sub(f.mul(2.0)));
    const a = tslHash2(i);
    const b = tslHash2(i.add(vec2(1.0, 0.0)));
    const c = tslHash2(i.add(vec2(0.0, 1.0)));
    const d = tslHash2(i.add(vec2(1.0, 1.0)));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
  }, { p: 'vec2', return: 'float' });

  const tslFbm = Fn(([pIn]) => {
    let value = float(0.0);
    let p = pIn;
    let amplitude = 0.5;
    for (let i = 0; i < 5; i++) {
      value = value.add(tslNoise(p).mul(amplitude));
      p = p.mul(2.03);
      amplitude *= 0.5;
    }
    return value;
  }, { pIn: 'vec2', return: 'float' });

  // Studio Ghibli / 1980s OVA 3D L4-Smooth Cumulus & Cirrus Noise Helpers (ported from street-nsgo/sky_atmosphere.go)
  const skyValHash2 = Fn(([p]) => {
    const p3 = fract(vec3(p.x, p.y, p.x).mul(vec3(0.1031, 0.1030, 0.0973))).toVar();
    p3.addAssign(dot(p3, p3.yzx.add(33.33)));
    return fract(p3.x.add(p3.y).mul(p3.z));
  }, { p: 'vec2', return: 'float' });

  const skyVNoise2 = Fn(([p]) => {
    const i = floor(p);
    const f = fract(p);
    const u = f.mul(f).mul(float(3.0).sub(f.mul(2.0)));
    const a = skyValHash2(i);
    const b = skyValHash2(i.add(vec2(1.0, 0.0)));
    const c = skyValHash2(i.add(vec2(0.0, 1.0)));
    const d = skyValHash2(i.add(vec2(1.0, 1.0)));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
  }, { p: 'vec2', return: 'float' });

  const skyValHash3 = Fn(([p]) => {
    const p3 = fract(p.mul(vec3(0.1031, 0.1030, 0.0973))).toVar();
    p3.addAssign(dot(p3, p3.yxz.add(33.33)));
    return fract(p3.x.add(p3.y).mul(p3.z));
  }, { p: 'vec3', return: 'float' });

  const skyHash43 = Fn(([p]) => {
    const p4 = fract(vec4(p.x, p.y, p.z, p.x.add(p.y)).mul(vec4(0.1031, 0.1030, 0.0973, 0.1099))).toVar();
    p4.addAssign(dot(p4, p4.wzxy.add(33.33)));
    return fract(p4.xxyz.add(p4.yzzw).mul(p4.zywx));
  }, { p: 'vec3', return: 'vec4' });

  const skyNoise3 = Fn(([p]) => {
    const i = floor(p);
    const f = fract(p);
    const u = f.mul(f).mul(float(3.0).sub(f.mul(2.0)));
    const n000 = skyValHash3(i);
    const n100 = skyValHash3(i.add(vec3(1.0, 0.0, 0.0)));
    const n010 = skyValHash3(i.add(vec3(0.0, 1.0, 0.0)));
    const n110 = skyValHash3(i.add(vec3(1.0, 1.0, 0.0)));
    const n001 = skyValHash3(i.add(vec3(0.0, 0.0, 1.0)));
    const n101 = skyValHash3(i.add(vec3(1.0, 0.0, 1.0)));
    const n011 = skyValHash3(i.add(vec3(0.0, 1.0, 1.0)));
    const n111 = skyValHash3(i.add(vec3(1.0, 1.0, 1.0)));
    const nx00 = mix(n000, n100, u.x);
    const nx10 = mix(n010, n110, u.x);
    const nx01 = mix(n001, n101, u.x);
    const nx11 = mix(n011, n111, u.x);
    return mix(mix(nx00, nx10, u.y), mix(nx01, nx11, u.y), u.z);
  }, { p: 'vec3', return: 'float' });

  const skyPuffs2 = Fn(([p]) => {
    const v = floor(p.add(vec2(0.5, 0.5)));
    const sum4 = float(0.0).toVar();
    for (let dy = -1; dy <= 0; dy++) {
      for (let dx = -1; dx <= 0; dx++) {
        const c = v.add(vec2(dx, dy));
        const h = skyHash43(vec3(c.x, c.y, c.x.mul(0.37).sub(c.y.mul(0.71))));
        const center = c.add(vec2(0.22, 0.22)).add(h.xy.mul(0.56));
        const r = float(0.50).add(h.z.mul(0.22));
        const diff = p.sub(center);
        const d2 = dot(diff, diff);
        const r2 = r.mul(r);
        If(d2.lessThan(r2), () => {
          const q = float(1.0).sub(d2.div(r2));
          const amp = float(0.70).add(h.w.mul(0.30));
          const dome = sqrt(q.add(0.01)).mul(smoothstep(0.0, 0.22, q)).mul(amp);
          const dm2 = dome.mul(dome);
          sum4.addAssign(dm2.mul(dm2));
        });
      }
    }
    return min(sqrt(sqrt(sum4)), 1.04);
  }, { p: 'vec2', return: 'float' });

  const skyPuffs3 = Fn(([p]) => {
    const v = floor(p.add(vec3(0.5, 0.5, 0.5)));
    const sum4 = float(0.0).toVar();
    for (let dz = -1; dz <= 0; dz++) {
      for (let dy = -1; dy <= 0; dy++) {
        for (let dx = -1; dx <= 0; dx++) {
          const c = v.add(vec3(dx, dy, dz));
          const h = skyHash43(c);
          const center = c.add(vec3(0.22, 0.22, 0.22)).add(h.xyz.mul(0.56));
          const r = float(0.50).add(h.w.mul(0.22));
          const diff = p.sub(center);
          const d2 = dot(diff, diff);
          const r2 = r.mul(r);
          If(d2.lessThan(r2), () => {
            const q = float(1.0).sub(d2.div(r2));
            const amp = float(0.72).add(fract(h.w.mul(13.7)).mul(0.28));
            const dome = sqrt(q.add(0.01)).mul(smoothstep(0.0, 0.22, q)).mul(amp);
            const dm2 = dome.mul(dome);
            sum4.addAssign(dm2.mul(dm2));
          });
        }
      }
    }
    return min(sqrt(sqrt(sum4)), 1.04);
  }, { p: 'vec3', return: 'float' });

  const skyRot2 = Fn(([p]) => vec2(
    p.x.mul(0.80).sub(p.y.mul(0.60)),
    p.x.mul(0.60).add(p.y.mul(0.80)),
  ), { p: 'vec2', return: 'vec2' });

  const skyRot3 = Fn(([p]) => vec3(
    p.x.mul(0.80).sub(p.y.mul(0.48)).add(p.z.mul(0.36)),
    p.x.mul(0.48).add(p.y.mul(0.86)).add(p.z.mul(0.17)),
    p.x.mul(-0.36).add(p.y.mul(0.14)).add(p.z.mul(0.92)),
  ), { p: 'vec3', return: 'vec3' });

  const skyDomeMacro = Fn(([q]) => {
    const q1 = skyRot3(q);
    const q2 = skyRot3(q1);
    const q3 = skyRot3(q2);
    const w = vec3(
      skyNoise3(q1.mul(0.82).add(vec3(1.7, 3.9, -2.3))),
      skyNoise3(q2.mul(0.82).add(vec3(-4.1, 1.2, 5.4))),
      skyNoise3(q3.mul(0.82).add(vec3(2.8, -5.1, 1.9))),
    ).sub(vec3(0.5, 0.5, 0.5));
    const qw1 = q1.add(w.mul(0.46));
    const qw2 = skyRot3(qw1);
    const qw3 = skyRot3(qw2);
    return skyNoise3(qw1).mul(0.52)
      .add(skyNoise3(qw2.mul(1.63).add(vec3(4.3, -2.7, 6.1))).mul(0.31))
      .add(skyNoise3(qw3.mul(2.67).add(vec3(-3.5, 5.8, -1.9))).mul(0.17));
  }, { q: 'vec3', return: 'float' });

  const skyEvalCumulusRing = Fn(([
    rd, up, sunNorm, sunXZ, baseUp, maxHeight, freq, coverThresh, windAng, seed,
  ]) => {
    const out = vec4(0.0).toVar();
    const hLen = length(rd.xz);
    If(
      hLen.greaterThanEqual(0.22)
        .and(up.greaterThanEqual(baseUp.sub(0.025)))
        .and(up.lessThanEqual(baseUp.add(maxHeight.mul(1.45)))),
      () => {
        const cs = cos(windAng);
        const sn = sin(windAng);
        const rdW = vec3(rd.x.mul(cs).sub(rd.z.mul(sn)), rd.y, rd.x.mul(sn).add(rd.z.mul(cs)));
        const dirH = rdW.xz.div(hLen);
        const shearedH = normalize(dirH.sub(vec2(0.06, 0.03).mul(max(up.sub(baseUp), 0.0))));
        const cPos = shearedH.mul(freq.mul(0.46)).add(seed.xy);
        const cw = vec2(
          skyVNoise2(cPos.mul(0.58).add(vec2(2.1, 5.7))),
          skyVNoise2(cPos.mul(0.58).add(vec2(-4.3, 1.9))),
        ).sub(vec2(0.5, 0.5));

        const macroN = skyVNoise2(cPos.mul(0.52).add(cw.mul(0.55))).mul(0.58)
          .add(skyPuffs2(cPos.mul(0.92).add(cw.mul(0.35))).mul(0.42));
        const rawMound = macroN.sub(coverThresh).div(max(float(0.90).sub(coverThresh), 0.16));
        If(rawMound.greaterThanEqual(-0.22), () => {
          const towerBoost = smoothstep(0.48, 0.84, skyVNoise2(cPos.mul(0.66).add(vec2(8.2, -3.4))));
          const moundCurve = rawMound.greaterThan(0.0).select(pow(max(rawMound, 0.0), 0.76), rawMound.mul(1.18));
          const envH = moundCurve.mul(maxHeight).mul(float(0.48).add(towerBoost.mul(0.64)));
          If(up.lessThanEqual(baseUp.add(envH).add(maxHeight.mul(0.22))), () => {
            const p3 = rdW.mul(freq).add(seed);
            const b1 = skyPuffs3(p3.mul(1.05));
            const p3R1 = skyRot3(p3);
            const b2 = skyPuffs3(p3R1.mul(2.30).add(vec3(7.1, -3.4, 5.9)));
            const b3 = skyPuffs3(skyRot3(p3R1).mul(5.10).add(vec3(-4.3, 8.7, 2.6)));
            const b4 = abs(skyNoise3(p3.mul(11.2).add(vec3(3.1, -6.7, 4.9))).mul(2.0).sub(1.0));

            const cauliDisp = b1.sub(0.55).mul(0.44)
              .add(b2.sub(0.55).mul(0.25))
              .add(b3.sub(0.55).mul(0.13))
              .add(b4.sub(0.42).mul(0.055));
            const topUp = baseUp.add(envH).add(cauliDisp.mul(maxHeight.mul(0.46)));
            const botWav = skyNoise3(p3.mul(1.5).add(vec3(1.9, 0.0, -3.7))).sub(0.5).mul(maxHeight.mul(0.05));
            const botUp = baseUp.add(botWav).sub(b1.sub(0.55).mul(maxHeight.mul(0.035)));
            const thickHere = topUp.sub(botUp);

            If(
              thickHere.greaterThan(0.001)
                .and(up.greaterThanEqual(botUp.sub(0.012)))
                .and(up.lessThanEqual(topUp.add(0.010))),
              () => {
                const dFromTop = topUp.sub(up);
                const dFromBot = up.sub(botUp);
                const alpha = smoothstep(0.0, 0.0028, dFromTop)
                  .mul(smoothstep(0.0, 0.0058, dFromBot))
                  .mul(smoothstep(0.0, 0.008, thickHere));
                If(alpha.greaterThan(0.002), () => {
                  const hRel = clamp(up.sub(botUp).div(max(thickHere, 0.018)), 0.0, 1.0);
                  const sunW = normalize(vec3(
                    sunNorm.x.mul(cs).sub(sunNorm.z.mul(sn)),
                    max(sunNorm.y, 0.20),
                    sunNorm.x.mul(sn).add(sunNorm.z.mul(cs)),
                  ));
                  const p3Sun = p3.add(sunW.mul(0.32));
                  const b1Sun = skyPuffs3(p3Sun.mul(1.05));
                  const b2Sun = skyPuffs3(skyRot3(p3Sun).mul(2.30).add(vec3(7.1, -3.4, 5.9)));
                  const lobeHere = b1.mul(0.76).add(b2.mul(0.24));
                  const lobeSun = b1Sun.mul(0.76).add(b2Sun.mul(0.24));
                  const domeLit = clamp(float(0.54).add(lobeHere.sub(lobeSun).mul(1.65)), 0.0, 1.0);

                  const sunHRot = vec2(
                    sunXZ.x.mul(cs).sub(sunXZ.y.mul(sn)),
                    sunXZ.x.mul(sn).add(sunXZ.y.mul(cs)),
                  );
                  const cPosSun = shearedH.add(sunHRot.mul(float(0.24).div(max(freq.mul(0.46), 1.0))))
                    .mul(freq.mul(0.46))
                    .add(seed.xy);
                  const macroSun = skyVNoise2(cPosSun.mul(0.52).add(cw.mul(0.55))).mul(0.58)
                    .add(skyPuffs2(cPosSun.mul(0.92).add(cw.mul(0.35))).mul(0.42));
                  const bankLit = clamp(float(0.52).add(macroN.sub(macroSun).mul(1.85)), 0.0, 1.0);

                  const heightLit = smoothstep(0.05, 0.56, hRel);
                  const illum = heightLit.mul(0.46).add(domeLit.mul(0.34)).add(bankLit.mul(0.20));
                  const rimGlow = float(1.0).sub(smoothstep(0.001, 0.014, dFromTop))
                    .mul(smoothstep(0.20, 0.60, hRel))
                    .mul(float(0.35).add(domeLit.mul(0.65)));
                  out.assign(vec4(illum, rimGlow, hRel, alpha));
                });
              },
            );
          });
        });
      },
    );
    return out;
  }, {
    rd: 'vec3',
    up: 'float',
    sunNorm: 'vec3',
    sunXZ: 'vec2',
    baseUp: 'float',
    maxHeight: 'float',
    freq: 'float',
    coverThresh: 'float',
    windAng: 'float',
    seed: 'vec3',
    return: 'vec4',
  });

  const skyEvalDomeCumulus = Fn(([
    rd, up, sunXZ, minUp, macroFreq, puffFreq, coverThresh, windAng, drift, seed,
  ]) => {
    const out = vec4(0.0).toVar();
    const cs = cos(windAng);
    const sn = sin(windAng);
    const rdW = vec3(rd.x.mul(cs).sub(rd.z.mul(sn)), rd.y, rd.x.mul(sn).add(rd.z.mul(cs)));

    const qScale = vec3(macroFreq.mul(0.74), macroFreq.mul(2.25), macroFreq.mul(1.38));
    const q = rdW.mul(qScale).add(drift).add(seed);
    const macroN = skyDomeMacro(q);

    const elevErode = float(1.0).sub(smoothstep(minUp, minUp.add(0.16), up)).mul(0.42);
    const effThresh = coverThresh.add(elevErode);
    const rawMound = macroN.sub(effThresh).div(max(float(0.88).sub(coverThresh), 0.16));
    If(rawMound.greaterThanEqual(-0.098), () => {
      const rdAbove = normalize(rdW.add(vec3(0.0, 0.08, 0.0)));
      const macroAbove = skyDomeMacro(rdAbove.mul(qScale).add(drift).add(seed));
      const sideCrown = clamp(float(0.50).add(macroN.sub(macroAbove).mul(4.2)), 0.0, 1.0);
      const crownFactor = mix(float(0.36).add(sideCrown.mul(0.64)), 1.0, smoothstep(0.50, 0.84, up));

      const p3 = rdW.mul(puffFreq).add(drift.mul(2.3)).add(seed.mul(1.7));
      const b1 = skyPuffs3(p3.mul(1.05));
      const p3R1 = skyRot3(p3);
      const b2 = skyPuffs3(p3R1.mul(2.30).add(vec3(7.1, -3.4, 5.9)));
      const b3 = skyPuffs3(skyRot3(p3R1).mul(5.00).add(vec3(-4.3, 8.7, 2.6)));
      const b4 = abs(skyNoise3(p3.mul(10.8).add(vec3(3.1, -6.7, 4.9))).mul(2.0).sub(1.0));

      const cauliDisp = b1.sub(0.55).mul(0.46)
        .add(b2.sub(0.55).mul(0.22))
        .add(b3.sub(0.55).mul(0.09))
        .add(b4.sub(0.42).mul(0.035))
        .mul(0.31)
        .mul(crownFactor);
      const moundCore = rawMound.greaterThan(0.0).select(
        pow(max(rawMound, 0.0), 0.70).mul(0.40),
        rawMound.mul(1.32),
      );
      const field = moundCore.add(cauliDisp);
      const alpha = smoothstep(0.0, 0.0085, field);
      If(alpha.greaterThan(0.002), () => {
        const sunWXZ = vec2(
          sunXZ.x.mul(cs).sub(sunXZ.y.mul(sn)),
          sunXZ.x.mul(sn).add(sunXZ.y.mul(cs)),
        );
        const upBias = float(0.85).mul(float(1.0).sub(up.mul(0.82)));
        const lightDir = normalize(vec3(sunWXZ.x, upBias, sunWXZ.y));

        const rdLit = normalize(rdW.add(lightDir.mul(0.14)));
        const macroSun = skyDomeMacro(rdLit.mul(qScale).add(drift).add(seed));
        const bankLit = clamp(float(0.53).add(macroN.sub(macroSun).mul(4.20)), 0.0, 1.0);

        const p3Sun = p3.add(lightDir.mul(0.36));
        const b1Sun = skyPuffs3(p3Sun.mul(1.05));
        const b2Sun = skyPuffs3(skyRot3(p3Sun).mul(2.30).add(vec3(7.1, -3.4, 5.9)));
        const lobeHere = b1.mul(0.78).add(b2.mul(0.22));
        const lobeSun = b1Sun.mul(0.78).add(b2Sun.mul(0.22));
        const domeLit = clamp(float(0.53).add(lobeHere.sub(lobeSun).mul(1.65)), 0.0, 1.0);

        const crownLit = mix(sideCrown, bankLit, smoothstep(0.45, 0.82, up));
        const illum = bankLit.mul(0.54).add(crownLit.mul(0.24)).add(domeLit.mul(0.22));
        const rimGlow = float(1.0).sub(smoothstep(0.002, 0.030, field))
          .mul(smoothstep(0.42, 0.76, bankLit))
          .mul(float(0.35).add(domeLit.mul(0.65)));
        out.assign(vec4(illum, rimGlow, sideCrown, alpha));
      });
    });
    return out;
  }, {
    rd: 'vec3',
    up: 'float',
    sunXZ: 'vec2',
    minUp: 'float',
    macroFreq: 'float',
    puffFreq: 'float',
    coverThresh: 'float',
    windAng: 'float',
    drift: 'vec3',
    seed: 'vec3',
    return: 'vec4',
  });

  const skyColorNode = Fn(() => {
    const direction = normalize(positionWorld.sub(cameraPosition));
    const up = clamp(direction.y, 0.0, 1.0);
    const isAnime = skyUniforms.uAnimeMode.greaterThan(0.5);

    const hCurve = pow(up, 0.44);
    const lowMid = mix(skyUniforms.uHorizon, skyUniforms.uMidSky, smoothstep(0.0, 0.35, hCurve));
    const color = mix(lowMid, skyUniforms.uZenith, smoothstep(0.28, 0.94, hCurve)).toVar();

    If(isAnime.and(direction.y.lessThan(0.0)), () => {
      const tGnd = smoothstep(0.0, 0.35, direction.y.negate());
      color.assign(mix(skyUniforms.uHorizon, skyUniforms.uMidSky.mul(0.55), tGnd));
    });

    const sunNorm = normalize(skyUniforms.uSunDirection);
    const sunDot = max(dot(direction, sunNorm), 0.0);

    const dirLen = length(direction.xz);
    const dirXZ = dirLen.greaterThan(1e-4).select(direction.xz.div(dirLen), vec2(0.0, -1.0));
    const sunLen = length(sunNorm.xz);
    const sunXZ = sunLen.greaterThan(1e-4).select(sunNorm.xz.div(sunLen), vec2(-0.8, -0.6));
    const azimRaw = max(dot(dirXZ, sunXZ), 0.0);
    const azimGlow = pow(azimRaw, 1.35);

    // 80s OVA / Gouache Cobalt-Cerulean Sky Gradient & Brush Grain (before afterglow, sun, stars & clouds)
    If(isAnime.and(direction.y.greaterThanEqual(0.0)), () => {
      const brushGrain = skyNoise3(
        vec3(
          direction.x.mul(20.0).add(up.mul(6.0)),
          up.mul(18.0),
          direction.z.mul(20.0).sub(up.mul(6.0)),
        ),
      ).sub(0.5);
      const nightSkyT = clamp(skyUniforms.uNightT, 0.0, 1.0);
      const afterglow = skyUniforms.uAfterglowStrength;
      const daySkyW = clamp(float(1.0).sub(nightSkyT).sub(afterglow.mul(0.72)), 0.0, 1.0);
      const ovaDayZen = vec3(0.026, 0.155, 0.640);
      const ovaDayMid = vec3(0.075, 0.360, 0.880);
      const ovaDayHor = vec3(0.340, 0.680, 0.980);
      const ovaLow = mix(ovaDayHor, ovaDayMid, smoothstep(0.0, 0.32, hCurve));
      const ovaDay = mix(ovaLow, ovaDayZen, smoothstep(0.24, 0.90, hCurve));
      color.assign(
        mix(
          color,
          ovaDay,
          daySkyW.mul(float(1.0).sub(skyUniforms.uCloudDarkness.mul(0.75))).mul(0.82),
        ),
      );
      const duskViolet = mix(
        vec3(0.18, 0.10, 0.42),
        vec3(0.03, 0.06, 0.20),
        smoothstep(0.15, 0.85, hCurve),
      );
      color.addAssign(duskViolet.mul(afterglow.mul(0.34).add(nightSkyT.mul(0.22))));
      color.mulAssign(float(1.0).add(brushGrain.mul(0.026)));
    });

    // Three-stage photographic sunset afterglow (晚霞):
    // 1. Soft salmon-rose twilight arch fading cleanly into steel-blue upper sky
    const roseBelt = exp(up.mul(-4.2)).mul(azimRaw.mul(0.55).add(0.45));
    color.assign(mix(color, skyUniforms.uRoseColor, clamp(roseBelt.mul(skyUniforms.uAfterglowStrength).mul(0.62), 0.0, 0.65)));
    // 2. Luminous fiery coral-vermilion horizon glow
    const horizonBelt = exp(up.mul(-9.5)).mul(azimGlow.mul(0.68).add(0.32));
    color.assign(mix(color, skyUniforms.uGlowColor, clamp(horizonBelt.mul(skyUniforms.uAfterglowStrength), 0.0, 0.92)));
    // 3. Molten apricot-gold core right above the skyline toward the setting sun
    const goldCore = exp(up.mul(-15.0)).mul(pow(azimRaw, 2.2));
    color.assign(mix(color, skyUniforms.uFireCloudGold, clamp(goldCore.mul(skyUniforms.uAfterglowStrength).mul(0.75), 0.0, 0.72)));

    const bgSky = vec3(color).toVar();

    const sunElev = clamp(sunNorm.y.mul(4.5).add(0.38), 0.0, 1.0);
    const sunClear = float(1.0).sub(smoothstep(0.72, 0.98, skyUniforms.uCloudCover));
    const sunTerm = pow(sunDot, 1600.0).mul(14.0).mul(sunClear)
      .add(pow(sunDot, 14.0).mul(0.42))
      .add(pow(sunDot, 3.8).mul(0.12));
    color.addAssign(skyUniforms.uSunColor.mul(sunTerm).mul(sunElev));

    If(skyUniforms.uStarIntensity.greaterThan(0.01).and(up.greaterThan(0.03)), () => {
      const starGrid = isAnime.select(float(260.0), float(340.0));
      const starThresh = isAnime.select(float(0.9885), float(0.9915));
      const starSpan = isAnime.select(float(0.0115), float(0.0085));
      const starGain = isAnime.select(float(1.85), float(1.35));
      const twinkleFreq = isAnime.select(float(3.1), float(2.2));
      const starCell = floor(direction.mul(starGrid));
      const starSeed = tslHash3(starCell);
      If(starSeed.greaterThan(starThresh), () => {
        const twinkle = float(0.65).add(sin(skyUniforms.uTime.mul(twinkleFreq).add(starSeed.mul(80.0))).mul(0.35));
        const starMask = smoothstep(0.03, 0.32, up).mul(float(1.0).sub(smoothstep(0.25, 0.78, skyUniforms.uCloudCover)));
        const starBright = starSeed.sub(starThresh).div(starSpan).mul(twinkle).mul(starMask).mul(skyUniforms.uStarIntensity).mul(starGain);
        color.addAssign(vec3(0.88, 0.93, 1.0).mul(starBright));
      });
    });

    const moonNorm = normalize(skyUniforms.uMoonDirection);
    If(skyUniforms.uMoonVisibility.greaterThan(0.01).and(up.greaterThan(0.0)), () => {
      const moonDist = length(direction.sub(moonNorm));
      const moonClear = float(1.0).sub(smoothstep(0.55, 0.96, skyUniforms.uCloudCover));
      // Real lunar angular radius (~0.26 deg ≈ 0.0045 rad, ~1/8 of the old oversized disc)
      const moonDisc = float(1.0).sub(smoothstep(0.0040, 0.0052, moonDist));
      const moonHalo = exp(moonDist.mul(-18.0)).mul(0.075).add(exp(moonDist.mul(-4.5)).mul(0.018));
      color.addAssign(vec3(0.88, 0.92, 0.98).mul(moonDisc.mul(1.05).add(moonHalo)).mul(moonClear).mul(skyUniforms.uMoonVisibility));
    });

    const cloudCoverage = float(0.0).toVar();
    If(up.greaterThan(0.006).and(skyUniforms.uCloudCover.greaterThan(0.02)), () => {
      If(isAnime, () => {
        // Unified Horizon-to-Zenith 3D Studio Ghibli / 80s OVA 4-Tone Cel/Gouache Cumulus & Cirrus
        const nightSkyT = clamp(skyUniforms.uNightT, 0.0, 1.0);
        const afterglow = skyUniforms.uAfterglowStrength;
        const fireStrength = skyUniforms.uFireCloudStrength;
        const cloudCover = skyUniforms.uCloudCover;
        const cloudDarkness = skyUniforms.uCloudDarkness;
        const uTime = skyUniforms.uTime;

        const moonDot = max(dot(direction, moonNorm), 0.0);
        const lunarRim = pow(moonDot, 5.0).mul(skyUniforms.uMoonVisibility);

        const gRimDay = mix(
          vec3(1.14, 1.11, 1.05),
          skyUniforms.uFireCloudGold.mul(1.34).add(vec3(0.22, 0.10, 0.03)),
          fireStrength,
        );
        const gLitDay = mix(
          vec3(0.97, 0.98, 1.01),
          mix(skyUniforms.uFireCloudColor.mul(1.10), skyUniforms.uFireCloudGold.mul(1.15), 0.58),
          fireStrength,
        );
        const gMidDay = mix(
          vec3(0.62, 0.77, 0.97),
          mix(skyUniforms.uRoseColor.mul(0.94), vec3(0.44, 0.36, 0.66), 0.44),
          fireStrength,
        );
        const gShdDay = mix(
          vec3(0.38, 0.55, 0.85),
          vec3(0.23, 0.23, 0.50),
          clamp(fireStrength.add(afterglow.mul(0.35)), 0.0, 1.0),
        );

        const gRim = mix(gRimDay, vec3(0.34, 0.44, 0.72).add(vec3(0.22, 0.26, 0.34).mul(lunarRim)), nightSkyT.mul(0.86));
        const gLit = mix(gLitDay, vec3(0.22, 0.30, 0.55), nightSkyT.mul(0.86));
        const gMid = mix(gMidDay, vec3(0.12, 0.18, 0.38), nightSkyT.mul(0.88));
        const gShd = mix(gShdDay, vec3(0.06, 0.10, 0.24), nightSkyT.mul(0.90));

        const shadeGhibliCloud = (cIllum, cRim) => {
          const c0 = mix(gShd, gMid, smoothstep(0.25, 0.36, cIllum));
          const c1 = mix(c0, gLit, smoothstep(0.45, 0.56, cIllum));
          return mix(c1, gRim, smoothstep(0.72, 0.84, cIllum.add(cRim.mul(0.36))));
        };

        // Layer 0: Sparse high-altitude translucent cirrus brush sweeps (巻雲)
        If(up.greaterThan(0.10).and(cloudDarkness.lessThan(0.60)), () => {
          const stereo = direction.xz.div(up.add(1.0));
          const csP = stereo.mul(3.8).add(vec2(uTime.mul(0.0025), uTime.mul(0.0012)));
          const cw = vec2(
            skyVNoise2(csP.mul(0.55).add(vec2(2.1, -3.7))),
            skyVNoise2(csP.mul(0.55).add(vec2(-4.8, 1.9))),
          ).sub(vec2(0.5, 0.5));
          const qc = skyRot2(csP.add(cw.mul(0.85)));
          const cirPatch = smoothstep(0.66, 0.86, skyVNoise2(qc.mul(0.45).add(vec2(5.3, 1.7))));
          If(cirPatch.greaterThan(0.005), () => {
            const wisp = smoothstep(0.56, 0.84, skyVNoise2(qc.mul(vec2(0.95, 2.65)))).mul(cirPatch);
            const cirFade = smoothstep(0.10, 0.28, up).mul(float(1.0).sub(cloudDarkness));
            const cirDusk = mix(skyUniforms.uRoseColor.mul(1.08), skyUniforms.uFireCloudGold.mul(1.18), clamp(azimRaw.mul(0.65).add(0.35), 0.0, 1.0));
            const cirCol = mix(
              mix(vec3(0.96, 0.98, 1.02), cirDusk, clamp(fireStrength.mul(1.15).add(afterglow.mul(0.35)), 0.0, 1.0)),
              vec3(0.18, 0.25, 0.46),
              nightSkyT.mul(0.85),
            );
            color.assign(mix(color, cirCol, wisp.mul(cirFade).mul(0.32)));
          });
        });

        const horizonVis = smoothstep(0.006, 0.024, up);
        const sunForward = pow(sunDot, 4.0);

        // Layer 1: Far Horizon Cumulus Range
        const farThresh = mix(0.47, 0.19, cloudCover);
        const farC = skyEvalCumulusRing(direction, up, sunNorm, sunXZ, 0.018, 0.118, 14.2, farThresh, uTime.mul(0.0025), vec3(3.7, 1.2, -5.4));
        If(farC.w.greaterThan(0.002), () => {
          const fCol = mix(
            mix(shadeGhibliCloud(farC.x.add(sunForward.mul(0.20)), farC.y), vec3(0.20, 0.25, 0.40), cloudDarkness.mul(0.74)),
            bgSky,
            float(0.46).mul(float(1.0).sub(cloudDarkness.mul(0.5))),
          );
          const fA = farC.w.mul(horizonVis).mul(0.94);
          color.assign(mix(color, fCol, fA));
          cloudCoverage.assign(max(cloudCoverage, fA));
        });

        // Layer 2: Mid-Distance Horizon Hero Cumulus & Congestus Towers (入道雲)
        const midThresh = mix(0.49, 0.21, cloudCover);
        const midC = skyEvalCumulusRing(direction, up, sunNorm, sunXZ, 0.068, 0.255, 7.8, midThresh, uTime.mul(0.0045).add(0.4), vec3(-6.3, 4.1, 8.7));
        If(midC.w.greaterThan(0.002), () => {
          const underBounce = float(1.0).sub(smoothstep(0.0, 0.26, midC.z)).mul(afterglow.mul(0.38)).mul(float(0.35).add(azimRaw.mul(0.65)));
          const mLit = shadeGhibliCloud(midC.x.add(sunForward.mul(0.22)), midC.y).add(skyUniforms.uGlowColor.mul(underBounce));
          const mCol = mix(
            mix(mLit, vec3(0.20, 0.25, 0.40), cloudDarkness.mul(0.74)),
            bgSky,
            float(0.12).mul(float(1.0).sub(cloudDarkness.mul(0.5))),
          );
          const mA = midC.w.mul(horizonVis).mul(0.98);
          color.assign(mix(color, mCol, mA));
          cloudCoverage.assign(max(cloudCoverage, mA));
        });

        // Layer 3: Lower-Mid Fair-Weather Cumulus Humilis
        const upThresh = mix(0.55, 0.24, cloudCover);
        const upC = skyEvalCumulusRing(direction, up, sunNorm, sunXZ, 0.192, 0.205, 6.3, upThresh, uTime.mul(0.006).add(1.9), vec3(9.1, -5.7, 3.2));
        If(upC.w.greaterThan(0.002), () => {
          const underBounce = float(1.0).sub(smoothstep(0.0, 0.26, upC.z)).mul(afterglow.mul(0.28)).mul(float(0.35).add(azimRaw.mul(0.65)));
          const uCol = mix(
            shadeGhibliCloud(upC.x.add(sunForward.mul(0.22)), upC.y).add(skyUniforms.uGlowColor.mul(underBounce)),
            vec3(0.20, 0.25, 0.40),
            cloudDarkness.mul(0.74),
          );
          const uA = upC.w.mul(0.97);
          color.assign(mix(color, uCol, uA));
          cloudCoverage.assign(max(cloudCoverage, uA));
        });

        // Layer 4: Secondary High-Sky 3D Dome Cumulus
        If(up.greaterThan(0.26), () => {
          const secThresh = mix(0.64, 0.34, cloudCover);
          const secC = skyEvalDomeCumulus(
            direction, up, sunXZ, 0.26,
            3.8, 11.8, secThresh, 0.48,
            vec3(uTime.mul(0.0035), 0.0, uTime.mul(0.0018)), vec3(5.7, -3.1, 8.4),
          );
          If(secC.w.greaterThan(0.002), () => {
            const sCol = mix(
              mix(shadeGhibliCloud(secC.x.add(sunForward.mul(0.16)), secC.y), vec3(0.20, 0.25, 0.40), cloudDarkness.mul(0.74)),
              bgSky,
              float(0.05).mul(float(1.0).sub(cloudDarkness.mul(0.5))),
            );
            const sA = secC.w.mul(0.96);
            color.assign(mix(color, sCol, sA));
            cloudCoverage.assign(max(cloudCoverage, sA));
          });
        });

        // Layer 5: Hero Upper-Sky & Overhead 3D Sculptural Ghibli Cumulus
        If(up.greaterThan(0.28), () => {
          const domThresh = mix(0.60, 0.30, cloudCover);
          const domC = skyEvalDomeCumulus(
            direction, up, sunXZ, 0.28,
            2.65, 9.0, domThresh, -0.32,
            vec3(uTime.mul(0.0052), 0.0, uTime.mul(0.0024)), vec3(-4.2, 6.8, -2.9),
          );
          If(domC.w.greaterThan(0.002), () => {
            const ubScale = float(0.22).mul(float(1.0).sub(smoothstep(0.45, 0.85, up).mul(0.65)));
            const underBounce = float(1.0).sub(smoothstep(0.0, 0.26, domC.z)).mul(afterglow).mul(ubScale).mul(float(0.35).add(azimRaw.mul(0.65)));
            const dCol = mix(
              shadeGhibliCloud(domC.x.add(sunForward.mul(0.16)), domC.y).add(skyUniforms.uGlowColor.mul(underBounce)),
              vec3(0.20, 0.25, 0.40),
              cloudDarkness.mul(0.74),
            );
            const dA = domC.w.mul(0.98);
            color.assign(mix(color, dCol, dA));
            cloudCoverage.assign(max(cloudCoverage, dA));
          });
        });
      }).Else(() => {
        // Realistic PBR Sky Clouds (100% unchanged)
        If(up.greaterThan(0.010), () => {
          const windDrift = vec2(skyUniforms.uTime.mul(0.006), skyUniforms.uTime.mul(0.0024));
          const uv = direction.xz.div(up.add(0.18)).mul(0.46).add(vec2(7.3, 2.1)).add(windDrift);
          const streak = tslFbm(uv.mul(vec2(0.55, 2.45)));
          const wisps = tslFbm(uv.mul(vec2(1.4, 3.8)).add(vec2(3.1, -1.7)));
          const pattern = streak.mul(0.68).add(wisps.mul(0.32));
          const threshold = mix(0.60, 0.44, skyUniforms.uCloudCover);
          const coverage = smoothstep(threshold, threshold.add(0.16), pattern).mul(smoothstep(0.012, 0.10, up));
          cloudCoverage.assign(coverage);
          const density = clamp(pattern.sub(threshold).div(0.22), 0.0, 1.0);
          const rim = pow(sunDot, 3.5).mul(float(1.0).sub(density.mul(0.55))).mul(sunElev);
          const dayCloud = skyUniforms.uCloudTint.mul(density.mul(0.14).add(0.88)).add(skyUniforms.uGlowColor.mul(rim).mul(0.45));
          const fireRibbon = mix(skyUniforms.uFireCloudColor, skyUniforms.uFireCloudGold, clamp(float(1.0).sub(density.mul(0.65)).mul(0.75).add(pow(azimRaw, 1.8).mul(0.45)), 0.0, 1.0))
            .add(skyUniforms.uFireCloudGold.mul(rim).mul(0.85));
          const litCloud = mix(dayCloud, fireRibbon, skyUniforms.uFireCloudStrength);
          const darkCloud = mix(skyUniforms.uMidSky.mul(0.58), vec3(0.16, 0.20, 0.28), 0.58);
          const cloud = mix(litCloud, darkCloud, skyUniforms.uCloudDarkness);
          color.assign(mix(color, cloud, coverage.mul(mix(0.72, 0.90, skyUniforms.uCloudCover))));

          If(skyUniforms.uFireCloudStrength.greaterThan(0.05), () => {
            const fgUv = direction.xz.div(up.add(0.14)).mul(0.34).add(vec2(-4.2, 5.8)).add(windDrift.mul(1.35));
            const fgNoise = tslFbm(fgUv.mul(vec2(0.75, 1.65)));
            const fgMask = smoothstep(0.57, 0.69, fgNoise)
              .mul(smoothstep(0.015, 0.08, up))
              .mul(float(1.0).sub(smoothstep(0.32, 0.62, up)));
            const fgRim = smoothstep(0.56, 0.62, fgNoise).mul(float(1.0).sub(smoothstep(0.62, 0.70, fgNoise)));
            const fgCol = mix(skyUniforms.uCloudShadowColor, skyUniforms.uFireCloudColor, fgRim.mul(0.55));
            color.assign(mix(color, fgCol, fgMask.mul(skyUniforms.uFireCloudStrength).mul(0.82)));
          });
        });
      });
    });

    // Radial Tyndall crepuscular sunbeams (丁达尔光束; gated to low solar elevation in 80s anime mode)
    const lowSunGate = isAnime.select(float(1.0).sub(smoothstep(0.08, 0.30, sunNorm.y)), float(1.0));
    const effTyndall = skyUniforms.uTyndall.mul(lowSunGate);
    If(effTyndall.greaterThan(0.02).and(sunDot.greaterThan(0.12)), () => {
      const sunRight = vec3(sunXZ.y.negate(), 0.0, sunXZ.x);
      const sunUp = vec3(sunXZ.x.negate().mul(sunNorm.y), sunLen, sunXZ.y.negate().mul(sunNorm.y));
      const rel = direction.sub(sunNorm.mul(sunDot));
      const rel2 = vec2(dot(rel, sunRight), dot(rel, sunUp));
      const rayUnit = rel2.div(length(rel2).add(0.001));
      const rayN = tslNoise(rayUnit.mul(4.8).add(vec2(1.3, 2.7))).mul(0.55)
        .add(tslNoise(rayUnit.mul(11.5).add(vec2(5.1, -3.2))).mul(0.45));
      const shafts = pow(clamp(rayN, 0.0, 1.0), 2.1)
        .mul(pow(sunDot, isAnime.select(float(3.8), float(2.6))))
        .mul(float(1.0).sub(cloudCoverage.mul(0.42)))
        .mul(smoothstep(0.0, 0.16, up.add(0.04)));
      color.addAssign(skyUniforms.uSunColor.mul(shafts).mul(effTyndall).mul(isAnime.select(float(0.36), float(0.58))));
    });

    return vec4(color, 1.0);
  });

  const skyMaterial = new THREE.MeshBasicNodeMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    toneMapped: false,
    fog: false,
  });
  skyMaterial.colorNode = skyColorNode();
  skyMaterial.uniforms = skyUniforms;

  const sky = new THREE.Mesh(new THREE.SphereGeometry(12000, 48, 24), skyMaterial);
  sky.name = 'sky';
  sky.frustumCulled = false;
  scene.add(sky);

  // ------------------------------------------------------------------ primary lights
  const sunLight = new THREE.DirectionalLight(0xfff2de, 4.4);
  sunLight.castShadow = true;
  sunLight.shadow.autoUpdate = false;
  sunLight.shadow.needsUpdate = true;
  sunLight.shadow.mapSize.set(2048, 2048);
  sunLight.shadow.camera.left = -460;
  sunLight.shadow.camera.right = 460;
  sunLight.shadow.camera.top = 450;
  sunLight.shadow.camera.bottom = -450;
  sunLight.shadow.camera.near = 10;
  sunLight.shadow.camera.far = 4200;
  sunLight.shadow.bias = -0.00028;
  sunLight.shadow.normalBias = 0.14;
  sunLight.target.position.set(0, 32, 285);
  scene.add(sunLight);
  scene.add(sunLight.target);

  const hemisphere = new THREE.HemisphereLight(0xdcebff, 0x6b675f, 0.75);
  scene.add(hemisphere);

  // Dynamic 9-light PointLight pool: always snaps to the 9 nearest streetlamps
  // around the camera/target so every residential lane & bar street is lit.
  // Every lit fragment evaluates all of them, so this count is the night frame
  // cost: the old 28 left the street at 15-30 fps; 9 street + 3 interior holds
  // 60 fps, and the additive lamp pools below carry the light further out.
  // Keep PointLights permanently visible (intensity = 0 when inactive) so
  // WebGPURenderer LightsNode cache keys NEVER invalidate or trigger WGSL recompiles.
  const nightLights = [];
  for (let i = 0; i < 9; i++) {
    const pt = new THREE.PointLight(0xffb969, 0, 36, 2.0);
    pt.visible = true;
    scene.add(pt);
    nightLights.push(pt);
  }

  // Full-building wall-occluded 3D interior irradiance volume (Data3DTexture) for The Stack:
  // Illuminates EVERY lit room across all 64 storeys simultaneously and completely
  // independently of camera distance or angle, while respecting Stack_Interior_Wall,
  // Stack_Core, and floor slabs so light NEVER bleeds through partition walls into
  // unlit neighbouring rooms.
  const STACK_INTERIOR_SURFACE_RE =
    /^Stack_(Interior_Wall|Ceiling_Slab|Slabs|Core|Core_Steel|Desk_Wood|Desk_Metal|Desk_Partition)$/;
  const STACK_WALL_OCCLUDER_RE = /^Stack_(Interior_Wall|Core)$/;
  const STACK_SLAB_OCCLUDER_RE = /^Stack_(Slabs|Ceiling_Slab)$/;
  const isBakedInteriorEmitter = (name) => {
    const info = classifyEmissiveMaterial(name);
    return Boolean(info && info.mode === 'baked');
  };
  // Exact 1.25 m X/Z and 2.0 m Y voxel pitch aligned to The Stack's 1.25 m
  // curtain-wall mullions, mullion-aligned apartment walls (N/S & E/W), |z| = 12.5 m
  // corridor walls, and 4 m apartment slabs (y = 175 + 4f).
  const STACK_VOL_W = 94;
  const STACK_VOL_H = 152;
  const STACK_VOL_D = 34;
  const _stackWarmWhite = new THREE.Color(0xfff5e6);
  const _stackTmpColor = new THREE.Color();

  function ensureStackLightVolume(entry) {
    if (entry.stackLightVol) return entry.stackLightVol;
    entry.group.updateMatrixWorld(true);
    const invMat = new THREE.Matrix4().copy(entry.group.matrixWorld).invert();
    const boxMin = new THREE.Vector3(-58.75, -1.0, -21.25);
    const boxSize = new THREE.Vector3(117.5, 304.0, 42.5);
    const W = STACK_VOL_W;
    const H = STACK_VOL_H;
    const D = STACK_VOL_D;
    const W1 = W + 1;
    const H1 = H + 1;
    const _toLocal = new THREE.Matrix4();
    const _v0 = new THREE.Vector3();
    const _v1 = new THREE.Vector3();
    const _v2 = new THREE.Vector3();
    const _e1 = new THREE.Vector3();
    const _e2 = new THREE.Vector3();
    const _n = new THREE.Vector3();

    // 1. Rasterize opaque partition walls, cores, and floor slabs into face-barrier grids
    const wallX = new Uint8Array(W1 * H * D);
    const wallY = new Uint8Array(W * H1 * D);
    const wallZ = new Uint8Array(W * H * (D + 1));

    entry.group.traverse((obj) => {
      if (!obj.isMesh || !obj.geometry?.attributes?.position) return;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      const isWall = mats.some((m) => m && STACK_WALL_OCCLUDER_RE.test(m.name || ''));
      const isSlab = mats.some((m) => m && STACK_SLAB_OCCLUDER_RE.test(m.name || ''));
      if (!isWall && !isSlab) return;
      const pos = obj.geometry.attributes.position;
      const idx = obj.geometry.index;
      const triCount = idx ? Math.floor(idx.count / 3) : Math.floor(pos.count / 3);
      _toLocal.multiplyMatrices(invMat, obj.matrixWorld);

      for (let t = 0; t < triCount; t++) {
        const i0 = idx ? idx.getX(t * 3) : t * 3;
        const i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
        const i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
        _v0.fromBufferAttribute(pos, i0).applyMatrix4(_toLocal);
        _v1.fromBufferAttribute(pos, i1).applyMatrix4(_toLocal);
        _v2.fromBufferAttribute(pos, i2).applyMatrix4(_toLocal);
        _e1.subVectors(_v1, _v0);
        _e2.subVectors(_v2, _v0);
        _n.crossVectors(_e1, _e2);
        const nLen = _n.length();
        if (nLen < 1e-5) continue;
        _n.divideScalar(nLen);

        const minX = Math.min(_v0.x, _v1.x, _v2.x);
        const maxX = Math.max(_v0.x, _v1.x, _v2.x);
        const minY = Math.min(_v0.y, _v1.y, _v2.y);
        const maxY = Math.max(_v0.y, _v1.y, _v2.y);
        const minZ = Math.min(_v0.z, _v1.z, _v2.z);
        const maxZ = Math.max(_v0.z, _v1.z, _v2.z);

        if (isWall && Math.abs(_n.x) > 0.7) {
          const xPlane = (_v0.x + _v1.x + _v2.x) / 3;
          const ix = Math.max(0, Math.min(W, Math.round(((xPlane - boxMin.x) / boxSize.x) * W)));
          const y0 = Math.max(0, Math.min(H - 1, Math.floor(((minY + 0.08 - boxMin.y) / boxSize.y) * H)));
          const y1 = Math.max(0, Math.min(H - 1, Math.floor(((maxY - 0.08 - boxMin.y) / boxSize.y) * H)));
          const z0 = Math.max(0, Math.min(D - 1, Math.floor(((minZ + 0.08 - boxMin.z) / boxSize.z) * D)));
          const z1 = Math.max(0, Math.min(D - 1, Math.floor(((maxZ - 0.08 - boxMin.z) / boxSize.z) * D)));
          for (let z = z0; z <= z1; z++) {
            const zOff = z * H * W1;
            for (let y = y0; y <= y1; y++) wallX[zOff + y * W1 + ix] = 1;
          }
        } else if (isWall && Math.abs(_n.z) > 0.7) {
          const zPlane = (_v0.z + _v1.z + _v2.z) / 3;
          const iz = Math.max(0, Math.min(D, Math.round(((zPlane - boxMin.z) / boxSize.z) * D)));
          const x0 = Math.max(0, Math.min(W - 1, Math.floor(((minX + 0.08 - boxMin.x) / boxSize.x) * W)));
          const x1 = Math.max(0, Math.min(W - 1, Math.floor(((maxX - 0.08 - boxMin.x) / boxSize.x) * W)));
          const y0 = Math.max(0, Math.min(H - 1, Math.floor(((minY + 0.08 - boxMin.y) / boxSize.y) * H)));
          const y1 = Math.max(0, Math.min(H - 1, Math.floor(((maxY - 0.08 - boxMin.y) / boxSize.y) * H)));
          const zOff = iz * H * W;
          for (let y = y0; y <= y1; y++) {
            const yOff = zOff + y * W;
            for (let x = x0; x <= x1; x++) wallZ[yOff + x] = 1;
          }
        } else if (isSlab && Math.abs(_n.y) > 0.7) {
          const yPlane = (_v0.y + _v1.y + _v2.y) / 3;
          const iy = Math.max(0, Math.min(H, Math.round(((yPlane - boxMin.y) / boxSize.y) * H)));
          const x0 = Math.max(0, Math.min(W - 1, Math.floor(((minX + 0.08 - boxMin.x) / boxSize.x) * W)));
          const x1 = Math.max(0, Math.min(W - 1, Math.floor(((maxX - 0.08 - boxMin.x) / boxSize.x) * W)));
          const z0 = Math.max(0, Math.min(D - 1, Math.floor(((minZ + 0.08 - boxMin.z) / boxSize.z) * D)));
          const z1 = Math.max(0, Math.min(D - 1, Math.floor(((maxZ - 0.08 - boxMin.z) / boxSize.z) * D)));
          for (let z = z0; z <= z1; z++) {
            const yOff = z * H1 * W + iy * W;
            for (let x = x0; x <= x1; x++) wallY[yOff + x] = 1;
          }
        }
      }
    });

    // 2. Collect unique (vx, vy, vz, mat) emitter cells across all 64 storeys
    const cellSet = new Map();
    entry.group.traverse((obj) => {
      if (!obj.isMesh || !obj.geometry?.attributes?.position) return;
      const pos = obj.geometry.attributes.position;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      _toLocal.multiplyMatrices(invMat, obj.matrixWorld);
      for (const mat of mats) {
        if (!mat || !isBakedInteriorEmitter(mat.name || '')) continue;
        const step = Math.max(1, Math.floor(pos.count / 2400));
        for (let vi = 0; vi < pos.count; vi += step) {
          _v0.fromBufferAttribute(pos, vi).applyMatrix4(_toLocal);
          const vx = Math.max(0, Math.min(W - 1, Math.floor(((_v0.x - boxMin.x) / boxSize.x) * W)));
          const vy = Math.max(0, Math.min(H - 1, Math.floor(((_v0.y - boxMin.y) / boxSize.y) * H)));
          const vz = Math.max(0, Math.min(D - 1, Math.floor(((_v0.z - boxMin.z) / boxSize.z) * D)));
          const key = `${mat.uuid}|${vx}|${vy}|${vz}`;
          if (!cellSet.has(key)) cellSet.set(key, { mat, vx, vy, vz });
        }
      }
    });

    const data = new Uint8Array(W * H * D * 4);
    const tex = new THREE.Data3DTexture(data, W, H, D);
    tex.format = THREE.RGBAFormat;
    tex.type = THREE.UnsignedByteType;
    // NearestFilter prevents trilinear bleeding across partition wall boundaries
    tex.minFilter = THREE.NearestFilter;
    tex.magFilter = THREE.NearestFilter;
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.wrapR = THREE.ClampToEdgeWrapping;
    tex.generateMipmaps = false;
    tex.needsUpdate = true;

    const uInvMat = uniform(invMat);
    const uBoxMin = uniform(boxMin);
    const uBoxSize = uniform(boxSize);
    const uStrength = uniform(0.62);

    // Bias lookup 0.35 m inward along surface normal so each face of a shared
    // partition wall samples strictly inside its own room (lit side vs dark side).
    const sampleWorld = positionWorld.add(normalWorld.mul(0.35));
    const localPos = uInvMat.mul(vec4(sampleWorld, 1.0)).xyz;
    const uvw = clamp(localPos.sub(uBoxMin).div(uBoxSize), 0.0, 1.0);
    const roomLight = texture3D(tex, uvw).rgb.mul(uStrength);
    const roomEmissiveNode = materialColor.rgb.mul(roomLight).add(materialEmissive);

    const stackCacheKey = `stack-vol-${entry.ticket ?? 0}`;
    entry.group.traverse((obj) => {
      if (!obj.isMesh) return;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const mat of mats) {
        if (mat && STACK_INTERIOR_SURFACE_RE.test(mat.name || '')) {
          mat.emissiveNode = roomEmissiveNode;
          mat.customProgramCacheKey = () => stackCacheKey;
          mat.needsUpdate = true;
        }
      }
    });

    entry.stackLightVol = {
      data,
      tex,
      uInvMat,
      wallX,
      wallY,
      wallZ,
      cells: [...cellSet.values()],
      visited: new Int32Array(W * H * D),
      visitStamp: 0,
      queueX: new Int16Array(256),
      queueY: new Int16Array(256),
      queueZ: new Int16Array(256),
      queueD: new Uint8Array(256),
    };
    return entry.stackLightVol;
  }

  const STACK_FLOOD_WEIGHTS = [1.0, 0.95, 0.89, 0.82, 0.74, 0.65];

  function bakeStackLightVolume(entry) {
    const vol = ensureStackLightVolume(entry);
    // Skip CPU BFS flood-fill & 1.5 MB 3D texture upload when circuit intensities haven't changed.
    if (entry.lampMaterials && vol.lastSig !== undefined) {
      let sig = '';
      for (let i = 0; i < entry.lampMaterials.length; i++) {
        sig += `${Math.round((entry.lampMaterials[i].emissiveIntensity ?? 0) * 10)},`;
      }
      if (sig === vol.lastSig) return;
      vol.lastSig = sig;
    } else if (entry.lampMaterials) {
      let sig = '';
      for (let i = 0; i < entry.lampMaterials.length; i++) {
        sig += `${Math.round((entry.lampMaterials[i].emissiveIntensity ?? 0) * 10)},`;
      }
      vol.lastSig = sig;
    }
    entry.group.updateMatrixWorld(true);
    vol.uInvMat.value.copy(entry.group.matrixWorld).invert();

    const { data, tex, wallX, wallY, wallZ, cells, visited, queueX, queueY, queueZ, queueD } = vol;
    data.fill(0);
    const W = STACK_VOL_W;
    const H = STACK_VOL_H;
    const D = STACK_VOL_D;
    const W1 = W + 1;
    const H1 = H + 1;
    const WH = W * H;

    for (let i = 0; i < cells.length; i++) {
      const c = cells[i];
      const inten = c.mat.emissiveIntensity ?? 0;
      if (inten <= 0.04) continue;
      const scale = Math.min(1.25, inten / 2.1);
      if (c.mat.emissive) {
        _stackTmpColor.copy(c.mat.emissive).lerp(_stackWarmWhite, 0.35);
      } else {
        _stackTmpColor.setHex(0xfff1dc);
      }
      const baseR = _stackTmpColor.r * scale * 255;
      const baseG = _stackTmpColor.g * scale * 255;
      const baseB = _stackTmpColor.b * scale * 255;

      // Wall-occluded local flood-fill: fills the entire room down to its floor
      // slab and out to its partition/corridor walls, stopping dead at every wall.
      vol.visitStamp += 1;
      const stamp = vol.visitStamp;
      let head = 0;
      let tail = 0;
      const startIdx = c.vz * WH + c.vy * W + c.vx;
      visited[startIdx] = stamp;
      queueX[tail] = c.vx;
      queueY[tail] = c.vy;
      queueZ[tail] = c.vz;
      queueD[tail] = 0;
      tail += 1;
      const minY = Math.max(0, c.vy - 2);

      while (head < tail) {
        const x = queueX[head];
        const y = queueY[head];
        const z = queueZ[head];
        const dist = queueD[head];
        head += 1;

        const w = STACK_FLOOD_WEIGHTS[dist] ?? 0.55;
        const pIdx = (z * WH + y * W + x) * 4;
        const r = Math.min(255, Math.round(baseR * w));
        const g = Math.min(255, Math.round(baseG * w));
        const b = Math.min(255, Math.round(baseB * w));
        if (r > data[pIdx]) data[pIdx] = r;
        if (g > data[pIdx + 1]) data[pIdx + 1] = g;
        if (b > data[pIdx + 2]) data[pIdx + 2] = b;
        data[pIdx + 3] = 255;

        if (dist >= 5 || tail >= 240) continue;
        const nextD = dist + 1;

        // +X (blocked by wallX at x + 1)
        if (x + 1 < W && wallX[z * H * W1 + y * W1 + (x + 1)] === 0) {
          const nIdx = z * WH + y * W + (x + 1);
          if (visited[nIdx] !== stamp) {
            visited[nIdx] = stamp;
            queueX[tail] = x + 1; queueY[tail] = y; queueZ[tail] = z; queueD[tail] = nextD; tail += 1;
          }
        }
        // -X (blocked by wallX at x)
        if (x - 1 >= 0 && wallX[z * H * W1 + y * W1 + x] === 0) {
          const nIdx = z * WH + y * W + (x - 1);
          if (visited[nIdx] !== stamp) {
            visited[nIdx] = stamp;
            queueX[tail] = x - 1; queueY[tail] = y; queueZ[tail] = z; queueD[tail] = nextD; tail += 1;
          }
        }
        // +Z (blocked by wallZ at z + 1)
        if (z + 1 < D && wallZ[(z + 1) * WH + y * W + x] === 0) {
          const nIdx = (z + 1) * WH + y * W + x;
          if (visited[nIdx] !== stamp) {
            visited[nIdx] = stamp;
            queueX[tail] = x; queueY[tail] = y; queueZ[tail] = z + 1; queueD[tail] = nextD; tail += 1;
          }
        }
        // -Z (blocked by wallZ at z)
        if (z - 1 >= 0 && wallZ[z * WH + y * W + x] === 0) {
          const nIdx = (z - 1) * WH + y * W + x;
          if (visited[nIdx] !== stamp) {
            visited[nIdx] = stamp;
            queueX[tail] = x; queueY[tail] = y; queueZ[tail] = z - 1; queueD[tail] = nextD; tail += 1;
          }
        }
        // -Y downward to floor slab (blocked by wallY at y; never bleed upward)
        if (y - 1 >= minY && wallY[z * H1 * W + y * W + x] === 0) {
          const nIdx = z * WH + (y - 1) * W + x;
          if (visited[nIdx] !== stamp) {
            visited[nIdx] = stamp;
            queueX[tail] = x; queueY[tail] = y - 1; queueZ[tail] = z; queueD[tail] = nextD; tail += 1;
          }
        }
      }
    }
    tex.needsUpdate = true;
  }

  // Exact per-room 2D interior irradiance map (64x128 DataTexture) for Highrise House.
  // Uses a standard 2D DataTexture (avoiding WebGPU Data3DTexture cross-binding with
  // The Stack) where every texel (col, row) corresponds 1-to-1 to a real partitioned
  // 4 m room in works/highrise_house/build_house.py:
  //   col 0..19  : South perimeter rooms (z <= -10, x = -openHalfW + 4*ix)
  //   col 20..39 : North perimeter rooms (z >= +10, x = -openHalfW + 4*ix)
  //   col 40..46 : East end rooms  (x >= +endCorrX, |z| < 14, z = -14 + 4*iz)
  //   col 47..53 : West end rooms  (x <= -endCorrX, |z| < 14, z = -14 + 4*iz)
  //   row 0..63  : Tower 1 floor index f = floor((y - 34) / 4)
  //   row 64..127: Tower 2 floor index f + 64
  // Only CeilingLight_(Warm|Daylight)_G01..G32 fixtures illuminate the exact rooms
  // containing them, so each grouped circuit lights its own contiguous 1-3 room
  // suite with razor-sharp cutoffs at partition walls, zero horizontal striping,
  // zero bleed into dark neighbours, and zero glow on refuge floors or exteriors.
  const HOUSE_INTERIOR_WALL_RE = /^House_Interior_Wall$/;
  const HOUSE_CONCRETE_RE = /^Concrete$/;
  const HOUSE_SPANDREL_RE = /^Spandrel$/;
  const isHouseTowerEmitter = (name) => {
    const info = classifyEmissiveMaterial(name);
    return Boolean(info && info.mode === 'baked' && info.group !== null);
  };
  const isHousePodiumEmitter = (name) => {
    const info = classifyEmissiveMaterial(name);
    return Boolean(info && info.mode === 'baked' && info.isPodium);
  };
  const isHouseSkyGardenEmitter = (name) => {
    const info = classifyEmissiveMaterial(name);
    return Boolean(info && info.mode === 'baked' && !info.isPodium && info.group === null);
  };
  const HOUSE_TEX_W = 64;
  const HOUSE_TEX_H = 128;

  function housePointToRoomCell(x, y, z, windowsLong, openHalfW, halfW, endCorrX, maxGlazedFloor, rowOffset) {
    const ax = Math.abs(x);
    const az = Math.abs(z);
    if (ax >= halfW || az >= 20.0) return null;
    const f = Math.floor((y - 34.0) / 4.0);
    if (f < 2 || f > maxGlazedFloor || f === 19 || f === 20 || f === 38 || f === 39) return null;
    let col;
    if (ax >= endCorrX && az < 14.0) {
      const iz = Math.max(0, Math.min(6, Math.floor((z + 14.0) / 4.0)));
      col = x > 0 ? 40 + iz : 47 + iz;
    } else if (az >= 10.0) {
      const ix = Math.max(0, Math.min(windowsLong - 1, Math.floor((x + openHalfW) / 4.0)));
      col = z < 0 ? ix : 20 + ix;
    } else {
      return null;
    }
    return { col, row: rowOffset + f };
  }

  function ensureHouseLightVolume(entry) {
    if (entry.houseLightVol) return entry.houseLightVol;
    entry.group.updateMatrixWorld(true);
    const invGroupMat = new THREE.Matrix4().copy(entry.group.matrixWorld).invert();

    // Tower 2 placement in glTF Y-up space matching works/highrise_house/build_house.py:
    // first_w = 76, second_w = 84, BOOK_OPEN_ANGLE = 150 deg, BOOK_EDGE_CLEARANCE = 42 m.
    const spineX = 76.0 / 2.0 + 42.0 / 2.0;
    const secondRadius = 84.0 / 2.0 + 42.0 / 2.0;
    const secondOutwardRad = THREE.MathUtils.degToRad(30.0);
    const secondCenterX = spineX + secondRadius * Math.cos(secondOutwardRad);
    const secondCenterZ = -(secondRadius * Math.sin(secondOutwardRad));
    const tower2LocalMat = new THREE.Matrix4()
      .makeTranslation(secondCenterX, 0, secondCenterZ)
      .multiply(new THREE.Matrix4().makeRotationY(THREE.MathUtils.degToRad(210.0)));
    const invTower2Local = tower2LocalMat.clone().invert();
    const invT1 = invGroupMat.clone();
    const invT2 = new THREE.Matrix4().multiplyMatrices(invTower2Local, invGroupMat);

    // Collect unique (mat, col, row) room links directly from the modelled ceiling fixtures
    const roomMap = new Map();
    const _toT1 = new THREE.Matrix4();
    const _toT2 = new THREE.Matrix4();
    const _v = new THREE.Vector3();
    const _v2 = new THREE.Vector3();

    const registerVertex = (mat, posAttr, vi) => {
      _v.fromBufferAttribute(posAttr, vi).applyMatrix4(_toT1);
      let cell = housePointToRoomCell(_v.x, _v.y, _v.z, 18, 36.0, 38.0, 32.0, 37, 0);
      if (!cell) {
        _v2.fromBufferAttribute(posAttr, vi).applyMatrix4(_toT2);
        cell = housePointToRoomCell(_v2.x, _v2.y, _v2.z, 20, 40.0, 42.0, 36.0, 56, 64);
      }
      if (!cell) return;
      const key = `${mat.uuid}|${cell.col}|${cell.row}`;
      if (!roomMap.has(key)) roomMap.set(key, { mat, col: cell.col, row: cell.row });
    };

    entry.group.traverse((obj) => {
      if (!obj.isMesh || !obj.geometry?.attributes?.position) return;
      const pos = obj.geometry.attributes.position;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      const groups = obj.geometry.groups;
      const idx = obj.geometry.index;
      _toT1.multiplyMatrices(invT1, obj.matrixWorld);
      _toT2.multiplyMatrices(invT2, obj.matrixWorld);

      if (Array.isArray(obj.material) && groups && groups.length > 0) {
        for (const g of groups) {
          const mat = mats[g.materialIndex];
          if (!mat || !isHouseTowerEmitter(mat.name || '')) continue;
          const step = g.count > 8000 ? 4 : 1;
          if (idx) {
            const end = Math.min(idx.count, g.start + g.count);
            for (let k = g.start; k < end; k += step) registerVertex(mat, pos, idx.getX(k));
          } else {
            const end = Math.min(pos.count, g.start + g.count);
            for (let vi = g.start; vi < end; vi += step) registerVertex(mat, pos, vi);
          }
        }
      } else {
        for (const mat of mats) {
          if (!mat || !isHouseTowerEmitter(mat.name || '')) continue;
          const step = pos.count > 8000 ? 4 : 1;
          for (let vi = 0; vi < pos.count; vi += step) registerVertex(mat, pos, vi);
        }
      }
    });

    const data = new Uint8Array(HOUSE_TEX_W * HOUSE_TEX_H * 4);
    const tex = new THREE.DataTexture(data, HOUSE_TEX_W, HOUSE_TEX_H, THREE.RGBAFormat, THREE.UnsignedByteType);
    tex.minFilter = THREE.NearestFilter;
    tex.magFilter = THREE.NearestFilter;
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.flipY = false;
    tex.generateMipmaps = false;
    tex.needsUpdate = true;

    const uInvT1 = uniform(invT1);
    const uInvT2 = uniform(invT2);
    const uPodiumGlow = uniform(new THREE.Color(0x000000));
    const uSkyGardenGlow = uniform(new THREE.Color(0x000000));

    // build_house.py constructs boxes with inward-wound faces (_BOX_FACES), so
    // raw vertex normalWorld points INTO the wall/slab rather than into the room.
    // Flip along the view hemisphere so the 0.25 m offset ALWAYS steps out of the
    // visible surface into the room air facing the viewer.
    const toCam = normalize(cameraPosition.sub(positionWorld));
    const nW = normalize(normalWorld);
    const facingSign = dot(nW, toCam).greaterThanEqual(0.0).select(float(1.0), float(-1.0));
    const sampleWorld = positionWorld.add(nW.mul(facingSign).mul(0.25));

    const lp1 = uInvT1.mul(vec4(sampleWorld, 1.0)).xyz;
    const lp2 = uInvT2.mul(vec4(sampleWorld, 1.0)).xyz;

    const sampleTower = (lp, windowsLong, openHalfW, halfW, endCorrX, maxGlazedFloor, rowOffset) => {
      const ax = abs(lp.x);
      const az = abs(lp.z);
      const f = floor(lp.y.sub(34.0).div(4.0));
      const inFootprint = ax.lessThan(halfW).and(az.lessThan(20.0));
      const inFloors = f.greaterThanEqual(2.0).and(f.lessThanEqual(maxGlazedFloor));
      const isEW = ax.greaterThanEqual(endCorrX).and(az.lessThan(14.0));
      const isNS = isEW.not().and(az.greaterThanEqual(10.0));
      const inRoom = inFootprint.and(inFloors).and(isEW.or(isNS));

      const ix = clamp(floor(lp.x.add(openHalfW).div(4.0)), 0.0, windowsLong - 1);
      const iz = clamp(floor(lp.z.add(14.0).div(4.0)), 0.0, 6.0);
      const nsCol = lp.z.lessThan(0.0).select(ix, ix.add(20.0));
      const ewCol = lp.x.greaterThan(0.0).select(iz.add(40.0), iz.add(47.0));
      const col = isEW.select(ewCol, nsCol);
      const row = f.add(rowOffset);
      const uv = clamp(vec2(col.add(0.5).div(HOUSE_TEX_W), row.add(0.5).div(HOUSE_TEX_H)), 0.0, 1.0);
      // Sample unconditionally in uniform control flow (WGSL forbids textureSample inside if)
      const sampled = texture(tex, uv).rgb;
      return inRoom.select(sampled, vec3(0.0));
    };

    const towerLight = sampleTower(lp1, 18, 36.0, 38.0, 32.0, 37, 0)
      .add(sampleTower(lp2, 20, 40.0, 42.0, 36.0, 56, 64));
    // Podium illumination driven by PodiumCeilingLight_* star-field globe lamps:
    // 1. Pilotis undercroft (y = 0.1..7.9): brightest under y = 7.64 ceiling soffit
    // 2. 3-storey glazed shopping mall (y = 7.9..25.85): 6 m per-floor ceiling-to-floor gradient
    //    on interior floors/soffits, keeping outer vertical balcony fascias dark so the
    //    three lit mall levels read crisply behind the glass & diamond grid
    //    (keeps the open y = 26.0 podium sky-garden roof deck dark)
    // 3. Tower-base triumphal arch arcade (y = 26.5..37.9): warm glow on arch soffits
    //    and interior columns while keeping outer pier facades dark stone
    const facingN = nW.mul(facingSign);
    const isHorizSurf = abs(facingN.y).greaterThan(0.5);
    const isSoffit = facingN.y.lessThan(-0.2);

    const inPilotis = lp1.y.greaterThanEqual(0.1).and(lp1.y.lessThan(7.9));
    const pilotisGrad = mix(float(0.32), float(0.95), smoothstep(0.5, 7.6, lp1.y));
    const inMall = lp1.y.greaterThanEqual(7.9).and(lp1.y.lessThanEqual(25.85));
    const mallFloorFrac = fract(max(lp1.y.sub(8.0), 0.0).div(6.0));
    const mallSurfMult = isHorizSurf.select(float(1.0), float(0.18));
    const mallGrad = mix(float(0.70), float(1.25), mallFloorFrac).mul(mallSurfMult);
    const inT1Base = abs(lp1.x).lessThan(38.5).and(abs(lp1.z).lessThan(20.5));
    const inT2Base = abs(lp2.x).lessThan(42.5).and(abs(lp2.z).lessThan(20.5));
    const inArcade = lp1.y.greaterThanEqual(26.5).and(lp1.y.lessThanEqual(37.9)).and(inT1Base.or(inT2Base));
    const arcadeGrad = mix(float(0.28), float(0.85), smoothstep(26.5, 36.5, lp1.y));

    const podiumFactor = inMall.select(mallGrad, inPilotis.select(pilotisGrad, inArcade.select(arcadeGrad, float(0.0))));
    const podiumLight = uPodiumGlow.mul(podiumFactor);
    const arcadeSpandrelLight = inArcade.and(isSoffit).select(uPodiumGlow.mul(arcadeGrad).mul(0.85), vec3(0.0));

    // Pre-baked warm bounce for Tower 1 & Tower 2 open sky-garden refuge decks (f = 19..20, 38..39)
    const fT1 = floor(lp1.y.sub(34.0).div(4.0));
    const fT2 = floor(lp2.y.sub(34.0).div(4.0));
    const inT1Refuge = abs(lp1.x).lessThan(38.0).and(abs(lp1.z).lessThan(20.0)).and(
      fT1.equal(19.0).or(fT1.equal(20.0)),
    );
    const inT2Refuge = abs(lp2.x).lessThan(42.0).and(abs(lp2.z).lessThan(20.0)).and(
      fT2.equal(19.0).or(fT2.equal(20.0)).or(fT2.equal(38.0)).or(fT2.equal(39.0)),
    );
    const skyGardenLight = inT1Refuge.or(inT2Refuge).select(uSkyGardenGlow.mul(isHorizSurf.select(float(0.95), float(0.45))), vec3(0.0));

    // House_Interior_Wall has bright cream albedo (~0.88); Concrete slabs have
    // darker albedo (~0.43), so Concrete gets a compensating multiplier so lit
    // ceilings and walls read together as a crisp luminous room behind the glass.
    const uWallStrength = uniform(0.95);
    const uConcreteStrength = uniform(1.65);
    const wallEmissiveNode = materialColor.rgb.mul(towerLight.mul(uWallStrength)).add(materialEmissive);
    const concreteEmissiveNode = materialColor.rgb
      .mul(towerLight.mul(uConcreteStrength).add(podiumLight).add(skyGardenLight))
      .add(materialEmissive);
    const spandrelEmissiveNode = materialColor.rgb.mul(arcadeSpandrelLight).add(materialEmissive);

    const houseWallCacheKey = `house-wall-vol-${entry.ticket ?? 0}`;
    const houseConcreteCacheKey = `house-concrete-vol-${entry.ticket ?? 0}`;
    const houseSpandrelCacheKey = `house-spandrel-vol-${entry.ticket ?? 0}`;
    entry.group.traverse((obj) => {
      if (!obj.isMesh) return;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const mat of mats) {
        if (!mat) continue;
        const name = mat.name || '';
        if (HOUSE_INTERIOR_WALL_RE.test(name)) {
          mat.emissiveNode = wallEmissiveNode;
          mat.customProgramCacheKey = () => houseWallCacheKey;
          mat.needsUpdate = true;
        } else if (HOUSE_CONCRETE_RE.test(name)) {
          mat.emissiveNode = concreteEmissiveNode;
          mat.customProgramCacheKey = () => houseConcreteCacheKey;
          mat.needsUpdate = true;
        } else if (HOUSE_SPANDREL_RE.test(name)) {
          mat.emissiveNode = spandrelEmissiveNode;
          mat.customProgramCacheKey = () => houseSpandrelCacheKey;
          mat.needsUpdate = true;
        }
      }
    });

    entry.houseLightVol = {
      data,
      tex,
      invTower2Local,
      uInvT1,
      uInvT2,
      uPodiumGlow,
      uSkyGardenGlow,
      roomCells: [...roomMap.values()],
      lastSig: undefined,
    };
    return entry.houseLightVol;
  }

  function bakeHouseLightVolume(entry) {
    const vol = ensureHouseLightVolume(entry);
    if (entry.lampMaterials) {
      let sig = '';
      for (let i = 0; i < entry.lampMaterials.length; i++) {
        sig += `${Math.round((entry.lampMaterials[i].emissiveIntensity ?? 0) * 10)},`;
      }
      if (sig === vol.lastSig) return;
      vol.lastSig = sig;
    }
    entry.group.updateMatrixWorld(true);
    const invGroupMat = new THREE.Matrix4().copy(entry.group.matrixWorld).invert();
    vol.uInvT1.value.copy(invGroupMat);
    vol.uInvT2.value.multiplyMatrices(vol.invTower2Local, invGroupMat);

    const { data, tex, roomCells } = vol;
    data.fill(0);

    for (let i = 0; i < roomCells.length; i++) {
      const c = roomCells[i];
      const inten = c.mat.emissiveIntensity ?? 0;
      if (inten <= 0.04) continue;
      const scale = Math.min(1.3, inten / 2.0);
      if (c.mat.emissive) {
        _stackTmpColor.copy(c.mat.emissive).lerp(_stackWarmWhite, 0.28);
      } else {
        _stackTmpColor.setHex(0xfff1dc);
      }
      const pIdx = (c.row * HOUSE_TEX_W + c.col) * 4;
      const r = Math.min(255, Math.round(_stackTmpColor.r * scale * 255));
      const g = Math.min(255, Math.round(_stackTmpColor.g * scale * 255));
      const b = Math.min(255, Math.round(_stackTmpColor.b * scale * 255));
      if (r > data[pIdx]) data[pIdx] = r;
      if (g > data[pIdx + 1]) data[pIdx + 1] = g;
      if (b > data[pIdx + 2]) data[pIdx + 2] = b;
      data[pIdx + 3] = 255;
    }
    tex.needsUpdate = true;

    // Gentle warm soffit bounce for the continuous podium arcade & sky-garden refuge levels
    let podiumInten = 0;
    let skyGardenInten = 0;
    if (entry.lampMaterials) {
      for (let i = 0; i < entry.lampMaterials.length; i++) {
        const m = entry.lampMaterials[i];
        const mName = m.name || '';
        if (isHousePodiumEmitter(mName)) {
          podiumInten = Math.max(podiumInten, m.emissiveIntensity ?? 0);
        } else if (isHouseSkyGardenEmitter(mName)) {
          skyGardenInten = Math.max(skyGardenInten, m.emissiveIntensity ?? 0);
        }
      }
    }
    if (podiumInten > 0.04) {
      const ps = Math.min(1.15, (podiumInten / 2.2) * 0.98);
      vol.uPodiumGlow.value.setRGB(1.0 * ps, 0.93 * ps, 0.82 * ps);
    } else {
      vol.uPodiumGlow.value.setRGB(0, 0, 0);
    }
    if (skyGardenInten > 0.04) {
      const gs = Math.min(1.05, (skyGardenInten / 3.2) * 0.92);
      vol.uSkyGardenGlow.value.setRGB(1.0 * gs, 0.88 * gs, 0.72 * gs);
    } else {
      vol.uSkyGardenGlow.value.setRGB(0, 0, 0);
    }
  }

  let allLampSpots = [];
  let lampPoolMesh = null;
  let lastPoolSortPos = new THREE.Vector3(1e9, 1e9, 1e9);
  const _lampAim = new THREE.Vector3();
  const _lampFocus = new THREE.Vector3();
  let currentGlowFactor = 0;

  function registerLampSpots(spots) {
    allLampSpots = Array.isArray(spots) ? spots : [];
    if (lampPoolMesh) {
      scene.remove(lampPoolMesh);
      lampPoolMesh.geometry.dispose();
      lampPoolMesh.material.dispose();
      lampPoolMesh = null;
    }
    if (!allLampSpots.length) return;
    const geo = new THREE.PlaneGeometry(1, 1);
    geo.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({
      map: createLampPoolTexture(),
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    });
    lampPoolMesh = new THREE.InstancedMesh(geo, mat, allLampSpots.length);
    lampPoolMesh.frustumCulled = false;
    lampPoolMesh.visible = false;
    const dummy = new THREE.Object3D();
    allLampSpots.forEach((spot, idx) => {
      const gy = spot.groundY ?? terrainHeightAt(spot.x, spot.z);
      dummy.position.set(spot.x, gy + 0.28, spot.z);
      dummy.rotation.set(-terrainPitchZAt(spot.x, spot.z), 0, 0);
      dummy.scale.set((spot.radius ?? 18) * 0.75, 1, (spot.radius ?? 18) * 0.75);
      dummy.updateMatrix();
      lampPoolMesh.setMatrixAt(idx, dummy.matrix);
    });
    lampPoolMesh.instanceMatrix.needsUpdate = true;
    scene.add(lampPoolMesh);
    lastPoolSortPos.set(1e9, 1e9, 1e9);
  }

  function updateNearestLampLights(force = false) {
    if (!allLampSpots.length || currentGlowFactor <= 0.04) return;
    camera.getWorldDirection(_lampAim);
    _lampAim.y = 0;
    if (_lampAim.lengthSq() > 1e-6) _lampAim.normalize();
    const lookAhead = controls?.target
      ? Math.min(camera.position.distanceTo(controls.target) * 0.35, 28)
      : 20;
    _lampFocus.copy(camera.position).addScaledVector(_lampAim, lookAhead);
    if (!force && _lampFocus.distanceToSquared(lastPoolSortPos) < 64) return;
    lastPoolSortPos.copy(_lampFocus);

    const combined = [];
    for (let i = 0; i < allLampSpots.length; i++) combined.push(allLampSpots[i]);
    for (let e = 0; e < placed.length; e++) {
      const entry = placed[e];
      if (entry.hidden || !entry.realtimeLampSpots?.length) continue;
      for (let j = 0; j < entry.realtimeLampSpots.length; j++) {
        combined.push(entry.realtimeLampSpots[j]);
      }
    }
    const ranked = combined
      .map((spot) => {
        const dx = spot.x - _lampFocus.x;
        const dy = (spot.y - _lampFocus.y) * 0.5;
        const dz = spot.z - _lampFocus.z;
        return { spot, d2: dx * dx + dy * dy + dz * dz };
      })
      .sort((a, b) => a.d2 - b.d2);

    for (let i = 0; i < nightLights.length; i++) {
      const item = ranked[i];
      const pt = nightLights[i];
      if (!item) {
        pt.intensity = 0;
        continue;
      }
      pt.position.set(item.spot.x, item.spot.y, item.spot.z);
      pt.color.setHex(item.spot.colorHex ?? 0xffb969);
      pt.intensity = currentGlowFactor * (item.spot.intensityScale ?? 26.0);
    }
  }



  scene.fog = new THREE.Fog(0xb9cbe0, 900, 4200);

  // ------------------------------------------------------------------ weather particles (camera-centered)
  const BOX_W = 130;
  const BOX_H = 72;
  const BOX_D = 130;

  // Rain streaks
  const RAIN_COUNT = 2400;
  const rainSeeds = new Float32Array(RAIN_COUNT * 3);
  for (let i = 0; i < RAIN_COUNT; i++) {
    rainSeeds[i * 3] = (Math.random() - 0.5) * BOX_W;
    rainSeeds[i * 3 + 1] = Math.random() * BOX_H;
    rainSeeds[i * 3 + 2] = (Math.random() - 0.5) * BOX_D;
  }
  const rainPositions = new Float32Array(RAIN_COUNT * 6);
  const rainGeo = new THREE.BufferGeometry();
  rainGeo.setAttribute('position', new THREE.BufferAttribute(rainPositions, 3));
  const rainMat = new THREE.LineBasicMaterial({
    color: 0xcfe2f5,
    transparent: true,
    opacity: 0.42,
    depthWrite: false,
  });
  const rainMesh = new THREE.LineSegments(rainGeo, rainMat);
  rainMesh.frustumCulled = false;
  rainMesh.visible = false;
  scene.add(rainMesh);

  // Snowflakes
  const SNOW_COUNT = 1800;
  const snowSeeds = new Float32Array(SNOW_COUNT * 3);
  for (let i = 0; i < SNOW_COUNT; i++) {
    snowSeeds[i * 3] = (Math.random() - 0.5) * BOX_W;
    snowSeeds[i * 3 + 1] = Math.random() * BOX_H;
    snowSeeds[i * 3 + 2] = (Math.random() - 0.5) * BOX_D;
  }
  const snowPositions = new Float32Array(SNOW_COUNT * 3);
  const snowPosAttr = new THREE.InstancedBufferAttribute(snowPositions, 3);
  snowPosAttr.setUsage(THREE.DynamicDrawUsage);
  const snowMat = new THREE.PointsNodeMaterial({
    color: 0xf4f8ff,
    map: createSnowflakeTexture(),
    size: 0.42,
    transparent: true,
    opacity: 0.85,
    depthWrite: false,
    sizeAttenuation: true,
    positionNode: instancedBufferAttribute(snowPosAttr),
  });
  const snowMesh = new THREE.Sprite(snowMat);
  snowMesh.count = SNOW_COUNT;
  snowMesh.frustumCulled = false;
  snowMesh.visible = false;
  scene.add(snowMesh);

  // ------------------------------------------------------------------ street material registry
  const materialBaselines = new Map();
  let streetMats = null;

  function registerStreetMaterials(mats) {
    materialBaselines.clear();
    streetMats = mats;
    if (!mats) return;
    const record = (m) => {
      if (!m || materialBaselines.has(m)) return;
      materialBaselines.set(m, {
        color: m.color.clone(),
        roughness: m.roughness ?? 0.8,
        metalness: m.metalness ?? 0.0,
        envMapIntensity: m.envMapIntensity ?? 1.0,
        emissiveIntensity: m.emissiveIntensity ?? 0.0,
      });
    };
    for (const val of Object.values(mats)) {
      if (Array.isArray(val)) {
        val.forEach((b) => record(b?.material));
      } else if (val?.material) {
        record(val.material);
      }
    }
    const groundMesh = scene.getObjectByName('ground');
    if (groundMesh?.material) record(groundMesh.material);
  }

  // ------------------------------------------------------------------ Static PMREM environment (zero runtime stutter)
  // Bake a clean neutral sky reflection map ONCE at startup and never replace
  // scene.environment at runtime. In WebGPU, replacing scene.environment invalidates
  // PBR bind groups across hundreds of materials; scaling scene.environmentIntensity
  // + dynamic directional/hemisphere lights keeps time/weather scrubbing silky-smooth.
  const pmrem = new THREE.PMREMGenerator(renderer);
  let currentEnvTarget = null;

  function ensureStaticEnvironment() {
    if (currentEnvTarget) return;
    const envScene = new THREE.Scene();
    const envMat = new THREE.MeshBasicNodeMaterial({ side: THREE.BackSide, depthWrite: false, toneMapped: false });
    const envDir = normalize(positionWorld);
    const envUp = clamp(envDir.y, 0.0, 1.0);
    const envCol = mix(vec3(0.56, 0.60, 0.66), mix(vec3(0.38, 0.52, 0.70), vec3(0.18, 0.30, 0.50), smoothstep(0.25, 0.92, envUp)), smoothstep(0.0, 0.38, envUp));
    envMat.colorNode = vec4(envCol, 1.0);
    const envSphere = new THREE.Mesh(new THREE.SphereGeometry(500, 24, 16), envMat);
    envScene.add(envSphere);
    currentEnvTarget = pmrem.fromScene(envScene, 0, 1, 1000);
    scene.environment = currentEnvTarget.texture;
    envSphere.geometry.dispose();
    envMat.dispose();
  }

  // ------------------------------------------------------------------ state
  const state = {
    hour: 22.5,
    weather: 'clear',
    intensity: 0.75,
    playing: false,
    speed: 1, // 1x = 1 hour per 4s, 4x, 12x
  };

  let lastShadowHour = -99;


  function applyAtmosphere({ forceEnv = false, interactive = false } = {}) {
    const h = ((state.hour % 24) + 24) % 24;
    const kf = sampleTimeKeyframes(h);

    // Sculptural raking solar trajectory:
    // - 06:15 Dawn (朝霞): ~12.5 deg low East-Northeast (+112 deg) casting long golden-rose morning shadows
    // - 13:30 Day (白天): ~36 deg angled cross-street sun (-62 deg West-Southwest), NEVER flat 90-deg overhead!
    // - 17:30 Sunset (傍晚): ~12.5 deg low West-Northwest (-116 deg) casting dramatic pre-sunset shadows & Tyndall rays!
    const dayProgress = (h - 5.45) / 12.77; // 0 at 05:27 sunrise, 1 at 18:13 sunset
    const rawSin = Math.sin(dayProgress * Math.PI);
    const sunElevDeg = rawSin >= 0
      ? Math.pow(rawSin, 0.66) * 39.0
      : -Math.pow(-rawSin, 0.85) * 48.0;

    // Sweeps +116 deg (ENE morning) -> +64 deg (late morning) -> -62 deg (13:30 Day) -> -98 deg (17:30-18:15 West Sunset)
    // Keeping Sunset around -88..-98 deg puts the sun visibly in the western sky while raking golden light across the street & Stack facades!
    let sunAzimDeg;
    if (dayProgress <= 0.46) {
      sunAzimDeg = THREE.MathUtils.lerp(116, 58, THREE.MathUtils.clamp(dayProgress / 0.46, 0, 1));
    } else if (dayProgress <= 0.60) {
      const tMid = (dayProgress - 0.46) / 0.14;
      sunAzimDeg = THREE.MathUtils.lerp(58, -58, tMid * tMid * (3 - 2 * tMid));
    } else {
      sunAzimDeg = THREE.MathUtils.lerp(-58, -98, THREE.MathUtils.clamp((dayProgress - 0.60) / 0.40, 0, 1));
    }

    const sunDir = new THREE.Vector3().setFromSphericalCoords(
      1,
      THREE.MathUtils.degToRad(90 - sunElevDeg),
      THREE.MathUtils.degToRad(sunAzimDeg),
    );
    const moonDir = new THREE.Vector3().setFromSphericalCoords(
      1,
      THREE.MathUtils.degToRad(90 - 34),
      THREE.MathUtils.degToRad(-128),
    );

    const sunUpFactor = THREE.MathUtils.smoothstep(sunElevDeg, -2.5, 11.0);
    const nightFactor = 1.0 - THREE.MathUtils.smoothstep(sunElevDeg, -6, 8);
    const moonUpFactor = THREE.MathUtils.smoothstep(-sunElevDeg, 1, 12);
    // Civil-twilight Blue Hour (~18:15–19:35): electric cobalt sky + warm western afterglow
    const blueHourFactor =
      THREE.MathUtils.smoothstep(h, 18.0, 18.55) * (1.0 - THREE.MathUtils.smoothstep(h, 19.15, 20.05));
    const dawnDuskGlow =
      THREE.MathUtils.smoothstep(h, 5.1, 6.0) * (1.0 - THREE.MathUtils.smoothstep(h, 6.6, 8.2)) +
      THREE.MathUtils.smoothstep(h, 16.4, 17.35) * (1.0 - THREE.MathUtils.smoothstep(h, 18.85, 19.65));
    const deepNightFactor =
      (h < 5.2 ? 1.0 - THREE.MathUtils.smoothstep(h, 4.2, 5.1) : 0.0) +
      (h > 19.2 ? THREE.MathUtils.smoothstep(h, 19.3, 20.3) : 0.0);

    // Golden hour & dramatic sunset fire-cloud (火烧云) envelopes
    const goldenHourFactor =
      THREE.MathUtils.smoothstep(h, 5.5, 6.15) * (1.0 - THREE.MathUtils.smoothstep(h, 6.45, 7.6)) +
      THREE.MathUtils.smoothstep(h, 16.5, 17.35) * (1.0 - THREE.MathUtils.smoothstep(h, 17.85, 18.55));
    const fireCloudFactor = THREE.MathUtils.clamp(
      goldenHourFactor * 1.0 + blueHourFactor * 0.58,
      0,
      1,
    );

    // Weather modifiers — lift clear-sky cloud bands at dawn/sunset so fire clouds sweep across the sky
    const w = state.weather;
    const inten = state.intensity;
    let cloudCover = 0.24 + fireCloudFactor * 0.26;
    let cloudDarkness = 0.0;
    let sunDamp = 1.0;
    let fogNear = 1150;
    let fogFar = 4800;
    let wetness = 0.0;
    let snowCover = 0.0;
    let exposureBoost = 1.0;

    if (w === 'cloudy') {
      // Dramatic broken clouds with clear blue sky gaps — peak fire-cloud sky at Sunset!
      cloudCover = 0.46 + 0.18 * inten;
      cloudDarkness = 0.04 + 0.08 * inten;
      sunDamp = 1.0 - 0.16 * inten;
      fogNear = 760;
      fogFar = 3400;
    } else if (w === 'rain') {
      cloudCover = 0.88 + 0.1 * inten;
      cloudDarkness = 0.56 + 0.24 * inten;
      sunDamp = 1.0 - 0.74 * inten;
      fogNear = 240 - 90 * inten;
      fogFar = 1650 - 550 * inten;
      wetness = 0.65 + 0.35 * inten;
      exposureBoost = 1.08;
    } else if (w === 'snow') {
      cloudCover = 0.78 + 0.16 * inten;
      cloudDarkness = 0.22 + 0.12 * inten;
      sunDamp = 1.0 - 0.58 * inten;
      fogNear = 220 - 80 * inten;
      fogFar = 1400 - 450 * inten;
      snowCover = 0.45 + 0.55 * inten;
      exposureBoost = 0.98;
    } else if (w === 'fog') {
      cloudCover = 0.55 + 0.2 * inten;
      cloudDarkness = 0.15;
      sunDamp = 1.0 - 0.62 * inten;
      fogNear = 55 - 25 * inten;
      fogFar = 520 - 230 * inten;
    }

    // Sky uniforms
    skyMaterial.uniforms.uZenith.value.copy(kf.zenith);
    skyMaterial.uniforms.uMidSky.value.copy(kf.midSky);
    skyMaterial.uniforms.uHorizon.value.copy(kf.horizon);
    skyMaterial.uniforms.uGlowColor.value.copy(kf.glowColor);
    const clearWeatherWeight = (w === 'clear' || w === 'cloudy') ? 1.0 : 0.15;
    skyMaterial.uniforms.uFireCloudStrength.value = fireCloudFactor * clearWeatherWeight;
    skyMaterial.uniforms.uTyndall.value = kf.tyndall * clearWeatherWeight * sunDamp;
    skyMaterial.uniforms.uFireCloudColor.value
      .set('#ff5d30')
      .lerp(new THREE.Color('#d45a6e'), blueHourFactor * 0.65);
    skyMaterial.uniforms.uFireCloudGold.value
      .set('#ffd67a')
      .lerp(new THREE.Color('#f0925c'), blueHourFactor * 0.72);
    skyMaterial.uniforms.uCloudShadowColor.value
      .set('#2c354c')
      .lerp(new THREE.Color('#182138'), blueHourFactor * 0.75);
    if (w === 'rain') {
      skyMaterial.uniforms.uZenith.value.lerp(new THREE.Color('#1f2836'), 0.55 * inten);
      skyMaterial.uniforms.uMidSky.value.lerp(new THREE.Color('#344050'), 0.55 * inten);
      skyMaterial.uniforms.uHorizon.value.lerp(new THREE.Color('#4d5968'), 0.5 * inten);
    } else if (w === 'snow' || w === 'fog') {
      const overcastGray = new THREE.Color().lerpColors(
        new THREE.Color('#253042'),
        new THREE.Color('#cfd8e2'),
        1.0 - nightFactor,
      );
      skyMaterial.uniforms.uZenith.value.lerp(overcastGray, 0.55 * inten);
      skyMaterial.uniforms.uMidSky.value.lerp(overcastGray, 0.58 * inten);
      skyMaterial.uniforms.uHorizon.value.lerp(overcastGray, 0.62 * inten);
    }
    skyMaterial.uniforms.uSunColor.value.copy(kf.sunColor);
    // Keep Blue-Hour afterglow anchored to the western sunset azimuth (-102 deg)
    const skySunDir = sunElevDeg > -2.0
      ? sunDir
      : new THREE.Vector3().setFromSphericalCoords(1, THREE.MathUtils.degToRad(92), THREE.MathUtils.degToRad(-102));
    skyMaterial.uniforms.uSunDirection.value.copy(skySunDir);
    skyMaterial.uniforms.uMoonDirection.value.copy(moonDir);
    skyMaterial.uniforms.uStarIntensity.value =
      Math.min(1, deepNightFactor) * (1.0 - Math.min(1, cloudCover * 1.1));
    skyMaterial.uniforms.uMoonVisibility.value = moonUpFactor * (1.0 - blueHourFactor * 0.55);
    skyMaterial.uniforms.uCloudCover.value = cloudCover;
    skyMaterial.uniforms.uCloudDarkness.value = cloudDarkness;
    skyMaterial.uniforms.uAfterglowStrength.value = THREE.MathUtils.clamp(dawnDuskGlow * 0.92 + blueHourFactor * 0.62, 0, 0.94);

    // Cloud tint stays crisp white-gold in sunset, muted slate-blue in blue hour, and dark slate at night
    const warmFactor = THREE.MathUtils.clamp(1.0 - Math.abs(sunElevDeg - 8) / 18, 0, 1) * (1 - nightFactor * 0.7);
    skyMaterial.uniforms.uCloudTint.value
      .set('#f8fbff')
      .lerp(kf.glowColor, warmFactor * 0.45)
      .lerp(new THREE.Color('#344870'), Math.min(1, deepNightFactor) * 0.72)
      .lerp(new THREE.Color('#5a76ad'), blueHourFactor * 0.78);

    // Directional Sun / Blue-Hour Sky Key / Crisp Moonlight — punchy golden-hour bath at Sunset/Dawn
    if (sunElevDeg > -1.5) {
      sunLight.position.copy(sunDir).multiplyScalar(1800);
      sunLight.color.copy(kf.sunColor);
      const goldenBoost = 1.0 + goldenHourFactor * 0.65;
      sunLight.intensity = (1.25 + 3.85 * sunUpFactor) * goldenBoost * sunDamp;
    } else if (blueHourFactor > 0.05) {
      const twilightDir = new THREE.Vector3().setFromSphericalCoords(
        1,
        THREE.MathUtils.degToRad(90 - 25),
        THREE.MathUtils.degToRad(-112),
      );
      sunLight.position.copy(twilightDir).multiplyScalar(1800);
      sunLight.color.setHex(0x7aaeff);
      sunLight.intensity = THREE.MathUtils.lerp(0.48 * moonUpFactor, 0.78, blueHourFactor) * sunDamp;
    } else {
      // Subtle cool moonlight rim so roofs & hills stay readable without washing out night contrast
      sunLight.position.copy(moonDir).multiplyScalar(1800);
      sunLight.color.setHex(0x8eb4eb);
      sunLight.intensity = 0.48 * moonUpFactor * sunDamp;
    }
    sunLight.updateMatrixWorld();
    sunLight.target.updateMatrixWorld();

    // Hemisphere light
    hemisphere.color.copy(kf.hemiSky);
    hemisphere.groundColor.copy(kf.hemiGround);
    hemisphere.intensity = kf.hemiIntensity * (w === 'rain' ? 0.88 : 1.0);

    // Fog
    scene.fog.color.copy(kf.fogColor);
    if (w === 'rain') scene.fog.color.lerp(new THREE.Color('#4a5562'), 0.45 * (1 - nightFactor * 0.7));
    if (w === 'snow' || w === 'fog') {
      const fogTint = nightFactor > 0.5 ? new THREE.Color('#223048') : new THREE.Color('#cbd5df');
      scene.fog.color.lerp(fogTint, 0.55 * inten);
    }
    scene.fog.near = fogNear;
    scene.fog.far = fogFar;

    // Exposure & environment intensity
    renderer.toneMappingExposure = kf.exposure * exposureBoost;
    scene.environmentIntensity = kf.envIntensity * (w === 'rain' ? 1.15 : 1.0);

    // Realistic urban lighting schedule:
    // - Dawn (05:15 -> 06:20): lingering warm street/shop glow softly complements morning glow
    // - Sunset (17:00 -> 18:20): shops & lanterns begin glowing warmly (~0.55 at 17:30 Sunset, 1.0 at 18:45 Blue Hour)
    const morningFade = h < 6.6 ? 1.0 - THREE.MathUtils.smoothstep(h, 5.2, 6.35) : 0.0;
    const eveningRamp = h >= 16.6 ? THREE.MathUtils.smoothstep(h, 16.85, 18.25) : 0.0;
    const urbanSchedule = Math.max(morningFade, eveningRamp);
    const glowFactor = Math.max(urbanSchedule, (w === 'rain' || w === 'fog') ? 0.38 * inten : 0);
    currentGlowFactor = glowFactor;
    if (glowFactor <= 0.04) {
      for (const pt of nightLights) pt.intensity = 0;
    } else {
      updateNearestLampLights(true);
    }
    if (lampPoolMesh) {
      lampPoolMesh.visible = glowFactor > 0.04;
      lampPoolMesh.material.opacity = glowFactor * 0.26;
    }

    // Update street materials for night emissives, wet rain reflections, and snow dusting
    if (streetMats) {
      const boostEmissive = (bucketOrArr, baseMult, nightMult, requireBase = false) => {
        const list = Array.isArray(bucketOrArr) ? bucketOrArr : [bucketOrArr];
        for (const b of list) {
          const m = b?.material;
          const base = materialBaselines.get(m);
          if (!m || !base) continue;
          if (requireBase && base.emissiveIntensity <= 0) continue;
          m.emissiveIntensity = THREE.MathUtils.lerp(base.emissiveIntensity * baseMult, nightMult, glowFactor);
        }
      };
      boostEmissive(streetMats.warmLamp, 0.8, 6.0);
      boostEmissive(streetMats.terraceLampGlow, 0.08, 6.8);
      if (streetMats.terraceHalo?.material) {
        streetMats.terraceHalo.material.opacity = glowFactor * 0.42;
      }
      boostEmissive(streetMats.chochinCore, 0.2, 8.5);
      boostEmissive(streetMats.lanternAll, 0.0, 0.85);
      boostEmissive(streetMats.carHeadlampOn, 0.3, 4.8);
      boostEmissive(streetMats.carTaillampOn, 0.3, 2.6);
      boostEmissive(streetMats.vendFace, 0.7, 2.8);
      boostEmissive(streetMats.vendDisplaysList, 0.55, 2.35);
      boostEmissive(streetMats.standSigns, 0.50, 1.85);
      boostEmissive(streetMats.stationClock, 0.45, 1.95);
      boostEmissive(streetMats.towerBeacon, 0.85, 5.2);
      boostEmissive(streetMats.sleeveSigns, 0.7, 1.35);
      boostEmissive(streetMats.shotengaiBanner, 0.7, 1.3);
      boostEmissive(streetMats.sideArchBanners, 0.7, 1.3);
      boostEmissive(streetMats.fasciasAll, 0.7, 1.25, true);
      boostEmissive(streetMats.konbiniLitList, 0.75, 1.65);
      // Osaka Dotonbori flagship louvers, marquee bulbs, stacked sign towers, rooftop billboards & festival lanterns
      boostEmissive(streetMats.marqueeBulb, 0.6, 5.8);
      boostEmissive(streetMats.coveWarm, 0.35, 2.45);
      boostEmissive(streetMats.fuguGlow, 0.2, 1.45);
      boostEmissive(streetMats.ohshoLantern, 0.15, 1.25);
      boostEmissive(streetMats.dotonboriFascias, 0.65, 1.65);
      boostEmissive(streetMats.towerSigns, 0.65, 1.75);
      boostEmissive(streetMats.rooftopSigns, 0.65, 1.95);
      boostEmissive(streetMats.podiumPosters, 0.65, 1.65);
      boostEmissive(streetMats.festivalLanterns, 0.1, 1.15);
      // Randomly lit 3D recessed residential & commercial windows + real 3D 1F shop interior fixtures at night
      boostEmissive(streetMats.windowLitList, 0, 1.85);
      boostEmissive(streetMats.shop3dLampWarm, 0, 5.5);
      boostEmissive(streetMats.shop3dLampAmber, 0, 5.2);
      boostEmissive(streetMats.shop3dLampCool, 0, 6.5);
      boostEmissive(streetMats.shop3dCoolerGlow, 0, 3.0);
      // Distant ultra-low-poly urban sprawl & empty-plot filler night windows and streetlamps
      boostEmissive(streetMats.distantWinLitList, 0, 2.2);
      boostEmissive(streetMats.distantLampList, 0, 4.8);

      // Wet roads & plazas in rain
      for (const key of ['road', 'lane', 'asphaltApron', 'sidewalk', 'promenadePaver', 'plaza', 'plazaBorder']) {
        const m = streetMats[key]?.material;
        const base = materialBaselines.get(m);
        if (!m || !base) continue;
        m.roughness = THREE.MathUtils.lerp(base.roughness, 0.14, wetness);
        m.metalness = THREE.MathUtils.lerp(base.metalness, 0.28, wetness);
        m.envMapIntensity = THREE.MathUtils.lerp(base.envMapIntensity, 2.1, wetness);
        if (snowCover > 0) {
          m.color.copy(base.color).lerp(new THREE.Color('#dde5ee'), snowCover * 0.42);
        } else if (wetness > 0) {
          m.color.copy(base.color).multiplyScalar(1.0 - wetness * 0.28);
        } else {
          m.color.copy(base.color);
        }
      }

      // Snow dusting on roofs & trees
      const snowTargets = [
        streetMats.kawaraDark,
        streetMats.kawaraBrown,
        streetMats.galvaCharcoal,
        streetMats.galvaNavy,
        streetMats.slateRoof,
        streetMats.foliageFresh,
        streetMats.foliagePine,
        streetMats.foliageShrub,
        streetMats.hedge,
      ];
      for (const b of snowTargets) {
        const m = b?.material;
        const base = materialBaselines.get(m);
        if (!m || !base) continue;
        m.color.copy(base.color).lerp(new THREE.Color('#e6edf5'), snowCover * 0.62);
      }
    }

    // Lift interior lamp fixtures at night along the 24h cycle while keeping
    // all exported glTF glass and surface PBR properties untouched.
    // The Stack switches its 64 office/apartment circuits independently.
    const nightWeight = 1 - sunUpFactor;
    const lampBoost = 1 + 3.2 * nightWeight;
    const weatherOfficeFloor =
      (w === 'rain' || w === 'fog') && h >= 8.0 && h <= 17.5 ? 0.45 * inten : 0;
    for (const entry of placed) {
      if (!entry.lampMaterials) {
        entry.lampMaterials = [];
        entry.realtimeLampSpots = [];
        entry.group.updateMatrixWorld(true);
        const rtBuckets = new Map();
        const _rtV = new THREE.Vector3();
        entry.group.traverse((obj) => {
          if (!obj.isMesh) return;
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          const pos = obj.geometry?.attributes?.position;
          const groups = obj.geometry?.groups;
          const idx = obj.geometry?.index;
          const collectRealtimeVertices = (matInfo, start, count) => {
            if (!pos) return;
            const step = Math.max(1, Math.floor(count / 600));
            for (let k = start; k < start + count; k += step) {
              const vi = idx ? idx.getX(k) : k;
              if (vi >= pos.count) continue;
              _rtV.fromBufferAttribute(pos, vi).applyMatrix4(obj.matrixWorld);
              const cellKey = `${Math.round(_rtV.x / 4)}|${Math.round(_rtV.y / 4)}|${Math.round(_rtV.z / 4)}|${matInfo.colorHex}`;
              if (!rtBuckets.has(cellKey)) {
                rtBuckets.set(cellKey, {
                  x: _rtV.x,
                  y: _rtV.y,
                  z: _rtV.z,
                  colorHex: matInfo.colorHex,
                  intensityScale: 20.0,
                });
              }
            }
          };
          for (let mi = 0; mi < mats.length; mi++) {
            const mat = mats[mi];
            if (!mat) continue;
            const info = classifyEmissiveMaterial(mat.name || '');
            const isTracked = Boolean(info) || mat.name === 'Stack_Ceiling_Slab';
            if (!isTracked && mat.userData.lampBase === undefined && (mat.emissiveIntensity ?? 0) <= 1) {
              continue;
            }
            if (mat.userData.lampBase === undefined) {
              mat.userData.lampBase = mat.emissiveIntensity || 1.0;
            }
            if (!entry.lampMaterials.includes(mat)) {
              entry.lampMaterials.push(mat);
            }
            if (info && info.mode === 'realtime' && pos) {
              if (Array.isArray(obj.material) && groups && groups.length > 0) {
                for (const g of groups) {
                  if (g.materialIndex === mi) collectRealtimeVertices(info, g.start, g.count);
                }
              } else {
                collectRealtimeVertices(info, 0, idx ? idx.count : pos.count);
              }
            }
          }
        });
        entry.realtimeLampSpots = Array.from(rtBuckets.values());
        if (entry.realtimeLampSpots.length) lastPoolSortPos.set(1e9, 1e9, 1e9);
      }
      for (const mat of entry.lampMaterials) {
        const lampIntensity = emissiveLampIntensity(mat.name, h, sunUpFactor, weatherOfficeFloor);
        if (lampIntensity !== null) {
          mat.emissiveIntensity = lampIntensity;
        } else {
          mat.emissiveIntensity = mat.userData.lampBase * lampBoost;
        }
      }
      if (entry.id === 'stack') {
        bakeStackLightVolume(entry);
      } else if (entry.id === 'house') {
        bakeHouseLightVolume(entry);
      }
    }


    // Particle visibility & opacity
    rainMesh.visible = w === 'rain';
    rainMat.opacity = 0.22 + 0.36 * inten;
    snowMesh.visible = w === 'snow';
    snowMat.opacity = 0.45 + 0.45 * inten;

    skyMaterial.uniforms.uNightT.value = nightFactor;
    if (animeUniforms) {
      animeUniforms.uKeyDir.value.copy(sunLight.position).normalize();
      animeUniforms.uKeyColor.value.copy(sunLight.color);
      animeUniforms.uKeyIntensity.value = sunLight.intensity;
      animeUniforms.uSkySunDir.value.copy(skySunDir).normalize();
      animeUniforms.uAfterglow.value = skyMaterial.uniforms.uAfterglowStrength.value;
      animeUniforms.uNightT.value = nightFactor;
      animeUniforms.uGlowFactor.value = glowFactor;
      animeUniforms.uHemiSky.value.copy(hemisphere.color);
      animeUniforms.uHemiGround.value.copy(hemisphere.groundColor);
      animeUniforms.uHemiIntensity.value = hemisphere.intensity;
      animeUniforms.uFogColor.value.copy(scene.fog.color);
      animeUniforms.uFogFar.value = fogFar;
      animeUniforms.uGlowColor.value.copy(kf.glowColor);
      animeUniforms.uGlowStrength.value = kf.tyndall * clearWeatherWeight * sunDamp;
      animeUniforms.uRoseColor.value.copy(skyMaterial.uniforms.uRoseColor.value);
      animeUniforms.uWetness.value = wetness;
      animeUniforms.uExposure.value = renderer.toneMappingExposure;
    }

    // Throttle shadow-map re-bakes during fast interactive dragging
    const shadowStep = interactive ? 0.55 : 0.12;
    if (Math.abs(h - lastShadowHour) >= shadowStep || forceEnv) {
      sunLight.shadow.needsUpdate = true;
      lastShadowHour = h;
    }

    ensureStaticEnvironment();
  }

  // ------------------------------------------------------------------ per-frame tick
  let prevNow = performance.now();

  function update(now) {
    const dt = Math.min((now - prevNow) / 1000, 0.1);
    prevNow = now;

    const tSec = now * 0.001;
    skyMaterial.uniforms.uTime.value = tSec;
    if (animeUniforms) animeUniforms.uTime.value = tSec;

    if (state.playing) {
      state.hour = (state.hour + dt * 0.32 * state.speed) % 24;
      applyAtmosphere();
    }
    updateNearestLampLights(false);

    const cx = camera.position.x;
    const cy = camera.position.y;
    const cz = camera.position.z;

    if (rainMesh.visible) {
      const fallSpeed = 38 + 18 * state.intensity;
      const windX = 3.5 * state.intensity;
      const t = now * 0.001;
      const pos = rainPositions;
      for (let i = 0; i < RAIN_COUNT; i++) {
        const s3 = i * 3;
        const rx = (((rainSeeds[s3] + windX * t - cx) % BOX_W) + BOX_W * 1.5) % BOX_W - BOX_W * 0.5 + cx;
        const ry = (((rainSeeds[s3 + 1] - fallSpeed * t - cy) % BOX_H) + BOX_H * 1.5) % BOX_H - BOX_H * 0.5 + cy;
        const rz = (((rainSeeds[s3 + 2] - cz) % BOX_D) + BOX_D * 1.5) % BOX_D - BOX_D * 0.5 + cz;
        const p6 = i * 6;
        pos[p6] = rx;
        pos[p6 + 1] = ry;
        pos[p6 + 2] = rz;
        pos[p6 + 3] = rx - 0.18 * state.intensity;
        pos[p6 + 4] = ry + 1.55;
        pos[p6 + 5] = rz;
      }
      rainGeo.attributes.position.needsUpdate = true;
    }

    if (snowMesh.visible) {
      const fallSpeed = 3.2 + 2.8 * state.intensity;
      const t = now * 0.001;
      const pos = snowPositions;
      for (let i = 0; i < SNOW_COUNT; i++) {
        const s3 = i * 3;
        const driftX = Math.sin(t * 0.9 + i * 0.37) * 1.8 + t * 1.2 * state.intensity;
        const driftZ = Math.cos(t * 0.7 + i * 0.53) * 1.4;
        const sx = (((snowSeeds[s3] + driftX - cx) % BOX_W) + BOX_W * 1.5) % BOX_W - BOX_W * 0.5 + cx;
        const sy = (((snowSeeds[s3 + 1] - fallSpeed * t - cy) % BOX_H) + BOX_H * 1.5) % BOX_H - BOX_H * 0.5 + cy;
        const sz = (((snowSeeds[s3 + 2] + driftZ - cz) % BOX_D) + BOX_D * 1.5) % BOX_D - BOX_D * 0.5 + cz;
        pos[s3] = sx;
        pos[s3 + 1] = sy;
        pos[s3 + 2] = sz;
      }
      snowPosAttr.needsUpdate = true;
    }
  }

  return {
    state,
    registerStreetMaterials,
    registerLampSpots,
    applyAtmosphere,
    update,
    requestShadowUpdate() {
      sunLight.shadow.needsUpdate = true;
    },
    needsShadowUpdate() {
      return Boolean(sunLight.shadow.needsUpdate);
    },
    getGlowFactor() {
      return currentGlowFactor;
    },
    setTime(hour, { forceEnv = true, interactive = false } = {}) {
      state.hour = ((hour % 24) + 24) % 24;
      applyAtmosphere({ forceEnv, interactive });
    },
    setWeather(weather, { forceEnv = true, interactive = false } = {}) {
      state.weather = weather;
      applyAtmosphere({ forceEnv, interactive });
    },
    setIntensity(intensity, { forceEnv = false, interactive = false } = {}) {
      state.intensity = THREE.MathUtils.clamp(intensity, 0.15, 1.0);
      applyAtmosphere({ forceEnv, interactive });
    },
    setPlaying(playing) {
      state.playing = Boolean(playing);
    },
    setSpeed(speed) {
      state.speed = speed;
    },
  };
}
