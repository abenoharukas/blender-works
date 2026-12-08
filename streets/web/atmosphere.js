// 24-hour Time-of-Day lighting, procedural sky/stars/moon, dynamic PMREM reflections,
// street/tower night illumination, and multi-state Weather Simulation for Playground.
import * as THREE from 'three/webgpu';
import {
  Fn,
  If,
  cameraPosition,
  clamp,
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
  mix,
  normalWorld,
  normalize,
  positionWorld,
  pow,
  sin,
  smoothstep,
  texture3D,
  uniform,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import { terrainHeightAt, terrainPitchZAt } from './models.js';

export const WEATHER_MODES = [
  { id: 'clear', label: 'Clear', zh: '晴朗' },
  { id: 'cloudy', label: 'Cloudy', zh: '多云' },
  { id: 'rain', label: 'Rain', zh: '下雨' },
  { id: 'snow', label: 'Snow', zh: '下雪' },
  { id: 'fog', label: 'Fog', zh: '大雾' },
];

// Five curated atmospheric presets: Morning Glow (朝霞), Angled Day (白天),
// Golden Sunset (傍晚), Deep Blue Hour (蓝调), and Luminous Night (夜晚).
export const TIME_PRESETS = [
  { id: 'dawn', label: 'Dawn', zh: '朝霞', hour: 6.15 },
  { id: 'day', label: 'Day', zh: '白天', hour: 13.5 },
  { id: 'dusk', label: 'Sunset', zh: '傍晚', hour: 17.5 },
  { id: 'blue', label: 'Blue Hr', zh: '蓝调', hour: 18.75 },
  { id: 'night', label: 'Night', zh: '夜晚', hour: 22.5 },
];

// Keyframes across a 24-hour cycle (hours 0..24)
const TIME_KEYFRAMES = [
  {
    hour: 0.0, // Realistic urban night sky (deep charcoal-navy with soft horizon skyglow)
    zenith: '#08101f',
    midSky: '#121f36',
    horizon: '#24334d',
    glowColor: '#33486b',
    sunColor: '#b2c4e0',
    hemiSky: '#485b7a',
    hemiGround: '#24262e',
    hemiIntensity: 0.70,
    fogColor: '#182336',
    exposure: 0.98,
    envIntensity: 0.56,
    tyndall: 0.04,
  },
  {
    hour: 4.75,
    zenith: '#0f1b36',
    midSky: '#243354',
    horizon: '#4f516b',
    glowColor: '#bf7974',
    sunColor: '#f2a982',
    hemiSky: '#526282',
    hemiGround: '#282930',
    hemiIntensity: 0.64,
    fogColor: '#30394f',
    exposure: 0.92,
    envIntensity: 0.54,
    tyndall: 0.18,
  },
  {
    hour: 6.15, // Natural Dawn (朝霞 — crisp clear morning blue + glowing salmon-gold horizon)
    zenith: '#224b88',
    midSky: '#5280ba',
    horizon: '#dbe0e6',
    glowColor: '#ff8447',
    sunColor: '#ffba6e',
    hemiSky: '#88b0e0',
    hemiGround: '#4a3628',
    hemiIntensity: 0.44,
    fogColor: '#bec8d6',
    exposure: 0.78,
    envIntensity: 0.50,
    tyndall: 0.95,
  },
  {
    hour: 8.25, // Crisp clear morning daylight (high key-to-fill contrast)
    zenith: '#2462ad',
    midSky: '#5d9ed8',
    horizon: '#cce4f4',
    glowColor: '#ffedd0',
    sunColor: '#ffeec9',
    hemiSky: '#84b8ed',
    hemiGround: '#322f2b',
    hemiIntensity: 0.38,
    fogColor: '#bed8eb',
    exposure: 0.74,
    envIntensity: 0.45,
    tyndall: 0.56,
  },
  {
    hour: 11.5,
    zenith: '#205ca6',
    midSky: '#5698d4',
    horizon: '#cbe3f4',
    glowColor: '#fff4de',
    sunColor: '#fff5e0',
    hemiSky: '#7fb5ec',
    hemiGround: '#2f2d2a',
    hemiIntensity: 0.36,
    fogColor: '#bdd7ea',
    exposure: 0.73,
    envIntensity: 0.44,
    tyndall: 0.44,
  },
  {
    hour: 13.5, // Clear Photographic Daylight (白天 — translucent cyan-azure sky + crisp deep shadows)
    zenith: '#215ea8',
    midSky: '#589ad6',
    horizon: '#cde5f5',
    glowColor: '#fff2d8',
    sunColor: '#fff4e0',
    hemiSky: '#80b6ed',
    hemiGround: '#2f2d2a',
    hemiIntensity: 0.36,
    fogColor: '#bfd9ec',
    exposure: 0.73,
    envIntensity: 0.44,
    tyndall: 0.48,
  },
  {
    hour: 16.0, // Crisp Warm Afternoon (午后斜阳 — warm honey sunlight + cool deep shadows)
    zenith: '#24589e',
    midSky: '#5d93cc',
    horizon: '#e4d8ca',
    glowColor: '#ffd08f',
    sunColor: '#ffd79a',
    hemiSky: '#86b2e3',
    hemiGround: '#3a3026',
    hemiIntensity: 0.38,
    fogColor: '#c9d4e0',
    exposure: 0.75,
    envIntensity: 0.46,
    tyndall: 0.72,
  },
  {
    hour: 16.85, // Golden Hour Afternoon (金色午后 — rich raking amber-gold sun across facades)
    zenith: '#214e91',
    midSky: '#5280bd',
    horizon: '#ecc8a8',
    glowColor: '#ff9645',
    sunColor: '#ffb560',
    hemiSky: '#7ea4db',
    hemiGround: '#634125',
    hemiIntensity: 0.42,
    fogColor: '#cbbeb8',
    exposure: 0.80,
    envIntensity: 0.50,
    tyndall: 0.96,
  },
  {
    hour: 17.5, // Photographic Coastal Sunset (傍晚 — dusk steel-blue aloft + fiery coral-gold horizon & golden city light)
    zenith: '#1e4480',
    midSky: '#446fa8',
    horizon: '#ebb99b',
    glowColor: '#ff5d2e',
    sunColor: '#ffa140',
    hemiSky: '#7d9fd1',
    hemiGround: '#874f24',
    hemiIntensity: 0.48,
    fogColor: '#bda9a6',
    exposure: 0.85,
    envIntensity: 0.54,
    tyndall: 1.08,
  },
  {
    hour: 18.75, // Natural Civil-Twilight Blue Hour (蓝调 — deep calm indigo-slate + glowing coral-amber horizon)
    zenith: '#0d1b38',
    midSky: '#1e3561',
    horizon: '#455c82',
    glowColor: '#e8683c',
    sunColor: '#f59a69',
    hemiSky: '#5d76a3',
    hemiGround: '#2b2d38',
    hemiIntensity: 0.70,
    fogColor: '#2c3d61',
    exposure: 0.90,
    envIntensity: 0.58,
    tyndall: 0.20,
  },
  {
    hour: 20.1, // Calm urban nightfall
    zenith: '#08101f',
    midSky: '#121f36',
    horizon: '#24334d',
    glowColor: '#33486b',
    sunColor: '#b2c4e0',
    hemiSky: '#485b7a',
    hemiGround: '#24262e',
    hemiIntensity: 0.70,
    fogColor: '#182336',
    exposure: 0.98,
    envIntensity: 0.56,
    tyndall: 0.05,
  },
  {
    hour: 24.0,
    zenith: '#08101f',
    midSky: '#121f36',
    horizon: '#24334d',
    glowColor: '#33486b',
    sunColor: '#b2c4e0',
    hemiSky: '#485b7a',
    hemiGround: '#24262e',
    hemiIntensity: 0.70,
    fogColor: '#182336',
    exposure: 0.98,
    envIntensity: 0.56,
    tyndall: 0.04,
  },
];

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
const STACK_OFFICE_CURVE = [
  [0.0, 0.16], [4.5, 0.12], [6.0, 0.0], [16.75, 0.0], [17.75, 0.48],
  [18.75, 0.63], [20.5, 0.48], [22.5, 0.36], [23.5, 0.20], [24.0, 0.16],
];
const STACK_APARTMENT_CURVE = [
  [0.0, 0.20], [2.0, 0.12], [5.25, 0.15], [6.25, 0.0], [17.0, 0.0],
  [18.0, 0.35], [18.75, 0.50], [21.0, 0.56], [22.5, 0.44], [23.5, 0.28], [24.0, 0.20],
];
const STACK_MALL_CURVE = [
  [0.0, 0.20], [5.25, 0.15], [6.25, 0.0], [16.75, 0.0], [18.0, 0.85],
  [18.75, 1.0], [22.0, 1.0], [22.5, 0.85], [23.5, 0.25], [24.0, 0.20],
];
const STACK_GARDEN_CURVE = [
  [0.0, 1.0], [5.25, 1.0], [6.0, 0.0], [17.0, 0.0], [18.0, 1.0], [24.0, 1.0],
];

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

function stackLampIntensity(matName, hour, sunUpFactor, weatherOfficeFloor = 0) {
  if (!matName) return null;
  if (matName.startsWith('Stack_')) {
    let m = matName.match(/^Stack_Light_Daylight_G(\d+)/);
    if (m) {
      const g = parseInt(m[1], 10);
      const rank = ((g * 19 + 7) % 32) / 32;
      const bright = 0.72 + 0.56 * (((g * 13 + 3) % 32) / 31);
      const occ = Math.max(sampleStackCurve(STACK_OFFICE_CURVE, hour), weatherOfficeFloor);
      if (occ <= 0.001) return 0;
      return THREE.MathUtils.smoothstep(occ, rank - 0.015, rank + 0.015) * 2.4 * bright;
    }
    m = matName.match(/^Stack_Light_Warm_G(\d+)/);
    if (m) {
      const g = parseInt(m[1], 10);
      const rank = ((g * 23 + 11) % 32) / 32;
      const bright = 0.70 + 0.60 * (((g * 17 + 5) % 32) / 31);
      const occ = sampleStackCurve(STACK_APARTMENT_CURVE, hour);
      if (occ <= 0.001) return 0;
      return THREE.MathUtils.smoothstep(occ, rank - 0.015, rank + 0.015) * 2.7 * bright;
    }
    if (matName.startsWith('Stack_Mall_Glow')) {
      return Math.max(sampleStackCurve(STACK_MALL_CURVE, hour), weatherOfficeFloor * 0.6) * 2.0;
    }
    if (matName.startsWith('Stack_Light_Warm')) {
      return sampleStackCurve(STACK_GARDEN_CURVE, hour) * 3.2;
    }
    if (matName === 'Stack_Ceiling_Slab') {
      // Keep cream ceiling bounce only in daylight; at night unlit floors and
      // open refuge slabs must stay dark so lit office/apartment suites pop.
      return 0.32 * sunUpFactor;
    }
    return null;
  }
  // Highrise House 64-circuit grouped apartment lighting (same curve as Stack apartments).
  let m = matName.match(/^CeilingLight_Daylight_G(\d+)/);
  if (m) {
    const g = parseInt(m[1], 10);
    const rank = ((g * 19 + 7) % 32) / 32;
    const bright = 0.70 + 0.60 * (((g * 13 + 3) % 32) / 31);
    const occ = sampleStackCurve(STACK_APARTMENT_CURVE, hour);
    if (occ <= 0.001) return 0;
    return THREE.MathUtils.smoothstep(occ, rank - 0.015, rank + 0.015) * 2.5 * bright;
  }
  m = matName.match(/^CeilingLight_Warm_G(\d+)/);
  if (m) {
    const g = parseInt(m[1], 10);
    const rank = ((g * 23 + 11) % 32) / 32;
    const bright = 0.70 + 0.60 * (((g * 17 + 5) % 32) / 31);
    const occ = sampleStackCurve(STACK_APARTMENT_CURVE, hour);
    if (occ <= 0.001) return 0;
    return THREE.MathUtils.smoothstep(occ, rank - 0.015, rank + 0.015) * 2.7 * bright;
  }
  if (matName.startsWith('PodiumCeilingLight_')) {
    return Math.max(sampleStackCurve(STACK_MALL_CURVE, hour), weatherOfficeFloor * 0.6) * 2.2;
  }
  return null;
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

export function createAtmosphereSystem({ scene, renderer, camera, controls, placed }) {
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
  });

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
  });

  const skyColorNode = Fn(() => {
    const direction = normalize(positionWorld.sub(cameraPosition));
    const up = clamp(direction.y, 0.0, 1.0);

    const hCurve = pow(up, 0.44);
    const lowMid = mix(skyUniforms.uHorizon, skyUniforms.uMidSky, smoothstep(0.0, 0.35, hCurve));
    const color = mix(lowMid, skyUniforms.uZenith, smoothstep(0.28, 0.94, hCurve)).toVar();

    const sunNorm = normalize(skyUniforms.uSunDirection);
    const sunDot = max(dot(direction, sunNorm), 0.0);

    const dirLen = length(direction.xz);
    const dirXZ = dirLen.greaterThan(1e-4).select(direction.xz.div(dirLen), vec2(0.0, -1.0));
    const sunLen = length(sunNorm.xz);
    const sunXZ = sunLen.greaterThan(1e-4).select(sunNorm.xz.div(sunLen), vec2(-0.8, -0.6));
    const azimRaw = max(dot(dirXZ, sunXZ), 0.0);
    const azimGlow = pow(azimRaw, 1.35);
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

    const sunElev = clamp(sunNorm.y.mul(4.5).add(0.38), 0.0, 1.0);
    const sunClear = float(1.0).sub(smoothstep(0.72, 0.98, skyUniforms.uCloudCover));
    const sunTerm = pow(sunDot, 1600.0).mul(14.0).mul(sunClear)
      .add(pow(sunDot, 14.0).mul(0.42))
      .add(pow(sunDot, 3.8).mul(0.12));
    color.addAssign(skyUniforms.uSunColor.mul(sunTerm).mul(sunElev));

    If(skyUniforms.uStarIntensity.greaterThan(0.01).and(up.greaterThan(0.03)), () => {
      const starCell = floor(direction.mul(340.0));
      const starSeed = tslHash3(starCell);
      If(starSeed.greaterThan(0.9915), () => {
        const twinkle = float(0.65).add(sin(skyUniforms.uTime.mul(2.2).add(starSeed.mul(80.0))).mul(0.35));
        const starMask = smoothstep(0.03, 0.32, up).mul(float(1.0).sub(smoothstep(0.25, 0.78, skyUniforms.uCloudCover)));
        const starBright = starSeed.sub(0.9915).div(0.0085).mul(twinkle).mul(starMask).mul(skyUniforms.uStarIntensity).mul(1.35);
        color.addAssign(vec3(0.88, 0.93, 1.0).mul(starBright));
      });
    });

    If(skyUniforms.uMoonVisibility.greaterThan(0.01).and(up.greaterThan(0.0)), () => {
      const moonDot = max(dot(direction, normalize(skyUniforms.uMoonDirection)), 0.0);
      const moonClear = float(1.0).sub(smoothstep(0.55, 0.96, skyUniforms.uCloudCover));
      const moonDisc = smoothstep(0.99942, 0.99968, moonDot);
      const moonHalo = pow(moonDot, 36.0).mul(0.24).add(pow(moonDot, 6.0).mul(0.06));
      color.addAssign(vec3(0.84, 0.91, 1.0).mul(moonDisc.mul(2.4).add(moonHalo)).mul(moonClear).mul(skyUniforms.uMoonVisibility));
    });

    const cloudCoverage = float(0.0).toVar();
    If(up.greaterThan(0.010).and(skyUniforms.uCloudCover.greaterThan(0.02)), () => {
      const windDrift = vec2(skyUniforms.uTime.mul(0.006), skyUniforms.uTime.mul(0.0024));
      const uv = direction.xz.div(up.add(0.18)).mul(0.46).add(vec2(7.3, 2.1)).add(windDrift);
      // Layer 1: Wide wind-streaked high-altitude sunset glow ribbons (霞光云带)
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

      // Layer 2: Dramatic dark cool slate-indigo foreground silhouette clouds (暗云剪影)
      // silhouetted against the glowing coral-gold horizon during sunset/dawn!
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

    // Radial Tyndall crepuscular sunbeams (丁达尔光束) streaming from the sun through cloud breaks
    If(skyUniforms.uTyndall.greaterThan(0.02).and(sunDot.greaterThan(0.12)), () => {
      const sunRight = vec3(sunXZ.y.negate(), 0.0, sunXZ.x);
      const sunUp = vec3(sunXZ.x.negate().mul(sunNorm.y), sunLen, sunXZ.y.negate().mul(sunNorm.y));
      const rel = direction.sub(sunNorm.mul(sunDot));
      const rel2 = vec2(dot(rel, sunRight), dot(rel, sunUp));
      const rayUnit = rel2.div(length(rel2).add(0.001));
      const rayN = tslNoise(rayUnit.mul(4.8).add(vec2(1.3, 2.7))).mul(0.55)
        .add(tslNoise(rayUnit.mul(11.5).add(vec2(5.1, -3.2))).mul(0.45));
      const shafts = pow(clamp(rayN, 0.0, 1.0), 2.1)
        .mul(pow(sunDot, 2.6))
        .mul(float(1.0).sub(cloudCoverage.mul(0.42)))
        .mul(smoothstep(0.0, 0.16, up.add(0.04)));
      color.addAssign(skyUniforms.uSunColor.mul(shafts).mul(skyUniforms.uTyndall).mul(0.58));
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
  const STACK_EMITTER_RE =
    /^Stack_(Light_(Daylight|Warm)_G\d+|Mall_Glow|Light_Warm)/;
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
        if (!mat || !STACK_EMITTER_RE.test(mat.name || '')) continue;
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

    entry.group.traverse((obj) => {
      if (!obj.isMesh) return;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const mat of mats) {
        if (mat && STACK_INTERIOR_SURFACE_RE.test(mat.name || '')) {
          mat.emissiveNode = roomEmissiveNode;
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

    const ranked = allLampSpots
      .map((spot) => {
        const dx = spot.x - _lampFocus.x;
        const dz = spot.z - _lampFocus.z;
        return { spot, d2: dx * dx + dz * dz };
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
      pt.intensity = currentGlowFactor * 26.0;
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
      sunLight.intensity = THREE.MathUtils.lerp(1.12 * moonUpFactor, 1.35, blueHourFactor) * sunDamp;
    } else {
      // Luminous silver-blue moonlight so roofs, hillside trees & stepped plinths model clearly at night
      sunLight.position.copy(moonDir).multiplyScalar(1800);
      sunLight.color.setHex(0x9bc0f5);
      sunLight.intensity = 1.15 * moonUpFactor * sunDamp;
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
        entry.group.traverse((obj) => {
          if (!obj.isMesh) return;
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          for (const mat of mats) {
            if (!mat) continue;
            const isGroupedFixture = /^(Stack_(Light_|Mall_Glow|Ceiling_Slab)|CeilingLight_(Warm|Daylight)_G|PodiumCeilingLight_)/.test(mat.name || '');
            if (!isGroupedFixture && mat.userData.lampBase === undefined && (mat.emissiveIntensity ?? 0) <= 1) {
              continue;
            }
            if (mat.userData.lampBase === undefined) {
              mat.userData.lampBase = mat.emissiveIntensity || 1.0;
            }
            if (!entry.lampMaterials.includes(mat)) {
              entry.lampMaterials.push(mat);
            }
          }
        });
      }
      for (const mat of entry.lampMaterials) {
        const stackIntensity = stackLampIntensity(mat.name, h, sunUpFactor, weatherOfficeFloor);
        if (stackIntensity !== null) {
          mat.emissiveIntensity = stackIntensity;
        } else {
          mat.emissiveIntensity = mat.userData.lampBase * lampBoost;
        }
      }
      if (entry.id === 'stack') {
        bakeStackLightVolume(entry);
      }
    }


    // Particle visibility & opacity
    rainMesh.visible = w === 'rain';
    rainMat.opacity = 0.22 + 0.36 * inten;
    snowMesh.visible = w === 'snow';
    snowMat.opacity = 0.45 + 0.45 * inten;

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

    skyMaterial.uniforms.uTime.value = now * 0.001;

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
