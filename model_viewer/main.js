import * as THREE from 'three/webgpu';
import { WebGPURenderer } from 'three/webgpu';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

const viewerShell = document.querySelector('.viewer-shell');
const viewer = document.querySelector('#viewer');
const status = document.querySelector('#load-status');
const loadingCard = document.querySelector('#loading-card');
const styleButtons = [...document.querySelectorAll('.style-button')];
const detailBlock = document.querySelector('#detail-block');
const detailReadout = document.querySelector('#detail-readout');
const detailButtons = [...document.querySelectorAll('.detail-button')];
const viewButtons = [...document.querySelectorAll('.view-button')];
const resetButton = document.querySelector('#reset-view');
const modelList = document.querySelector('#model-list');
const modelEyebrow = document.querySelector('#model-eyebrow');
const modelTitle = document.querySelector('#model-title');
const modelIntro = document.querySelector('#model-intro');
const metricHeight = document.querySelector('#metric-height');
const metricStoreys = document.querySelector('#metric-storeys');
const metricFootprint = document.querySelector('#metric-footprint');
const sectionToggle = document.querySelector('#section-toggle');
const sectionReadout = document.querySelector('#section-readout');
const sectionHint = document.querySelector('#section-hint');

const scene = new THREE.Scene();
scene.background = new THREE.Color('#8e9d93');

const perspCamera = new THREE.PerspectiveCamera(34, 1, 5, 2200);
const orthoCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, -800, 1400);
let activeCamera = perspCamera;
let activeViewName = 'overview';

const devicePixelRatio = window.devicePixelRatio || 1;
// Full device resolution at all times. Orbiting used to drop to one device
// pixel per CSS pixel and come back 120 ms after release, which blurred the
// facade exactly while it was being inspected; the scene is fast enough now.
const pixelRatio = Math.min(devicePixelRatio, 2);
const renderer = new WebGPURenderer({
  antialias: true,
  powerPreference: 'high-performance',
});
await renderer.init();
renderer.setPixelRatio(pixelRatio);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.sortObjects = true;
window.__stackDebug = {
  renderer,
  scene,
  camera: activeCamera,
  perspCamera,
  orthoCamera,
  renderFrames: 0,
};
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.82;
viewer.appendChild(renderer.domElement);

// Time-of-day sky. One equirectangular painting, rebuilt from the sun's
// elevation, feeds both the visible background and the reflection environment,
// so glass mirrors the sky of the hour instead of a fixed studio box.
const SKY_WIDTH = 512;
const SKY_HEIGHT = 256;
const skyCanvas = document.createElement('canvas');
skyCanvas.width = SKY_WIDTH;
skyCanvas.height = SKY_HEIGHT;
const skyContext = skyCanvas.getContext('2d');
// The WebGPU backend keeps the GPU copy of a CanvasTexture after the canvas is
// repainted, even when needsUpdate is set, so each repaint swaps in a fresh
// texture instead. 512x256 is above the detail of a smooth gradient.
let skyTexture = null;

function pushSkyTexture() {
  const previous = skyTexture;
  skyTexture = new THREE.CanvasTexture(skyCanvas);
  skyTexture.mapping = THREE.EquirectangularReflectionMapping;
  skyTexture.colorSpace = THREE.SRGBColorSpace;
  scene.background = skyTexture;
  if (previous) previous.dispose();
  window.__stackDebug.skyCanvas = skyCanvas;
  window.__stackDebug.skyTexture = skyTexture;
}
const skyPmrem = new THREE.PMREMGenerator(renderer);
let skyEnvironment = null;
let lastSkyUpdate = 0;

// Sky keyframes by clock hour. The dial is the thing the reader drags, so the
// mood is authored against it directly: a sun that climbs 70 degrees in six
// hours squeezes sunset into a few minutes of dial travel otherwise. The
// palette stays muted — the viewer is an editorial render, not a postcard.
const SKY_HOURS = [
  { hour: 0, zenith: '#0c1622', horizon: '#18232e', sun: '#22303c', glow: 0.03 },
  { hour: 4.2, zenith: '#0d1724', horizon: '#192530', sun: '#233240', glow: 0.04 },
  { hour: 5.2, zenith: '#2a3d52', horizon: '#55636b', sun: '#8a7a6a', glow: 0.18 },
  { hour: 6.0, zenith: '#46596b', horizon: '#9a8672', sun: '#d9a273', glow: 0.45 },
  { hour: 6.8, zenith: '#6e8494', horizon: '#c8b9a4', sun: '#ffcf9b', glow: 0.60 },
  { hour: 8.0, zenith: '#8ba2a3', horizon: '#d2d3c2', sun: '#ffe6b8', glow: 0.40 },
  { hour: 10.0, zenith: '#9cb3ad', horizon: '#d5dbca', sun: '#fff1d4', glow: 0.22 },
  { hour: 12.0, zenith: '#a8bdb7', horizon: '#d8decd', sun: '#fff6e3', glow: 0.15 },
  { hour: 15.0, zenith: '#a3b8b2', horizon: '#d6dcc9', sun: '#fff0cf', glow: 0.20 },
  { hour: 16.8, zenith: '#93a8a6', horizon: '#dcd2b8', sun: '#ffe0ae', glow: 0.35 },
  { hour: 17.6, zenith: '#7a8f99', horizon: '#dfc39f', sun: '#ffc98a', glow: 0.55 },
  { hour: 18.4, zenith: '#5b7186', horizon: '#cfa07c', sun: '#f0a26a', glow: 0.70 },
  { hour: 19.1, zenith: '#24384f', horizon: '#4d6480', sun: '#7a90a8', glow: 0.30 },
  { hour: 20.0, zenith: '#16222f', horizon: '#26343f', sun: '#33475a', glow: 0.10 },
  { hour: 21.5, zenith: '#0c1622', horizon: '#18232e', sun: '#22303c', glow: 0.03 },
  { hour: 24, zenith: '#0c1622', horizon: '#18232e', sun: '#22303c', glow: 0.03 },
].map((stop) => ({
  hour: stop.hour,
  glow: stop.glow,
  zenith: new THREE.Color(stop.zenith),
  horizon: new THREE.Color(stop.horizon),
  sun: new THREE.Color(stop.sun),
}));

const skyGround = new THREE.Color();
const SKY_GROUND_NEUTRAL = new THREE.Color('#3a444d');

function skyStopsAtHour(hour) {
  const stops = SKY_HOURS;
  let index = 0;
  while (index < stops.length - 2 && stops[index + 1].hour <= hour) index += 1;
  const low = stops[index];
  const high = stops[index + 1];
  const t = Math.min(1, Math.max(0, (hour - low.hour) / (high.hour - low.hour)));
  return {
    zenith: low.zenith.clone().lerp(high.zenith, t),
    horizon: low.horizon.clone().lerp(high.horizon, t),
    sun: low.sun.clone().lerp(high.sun, t),
    glow: low.glow + (high.glow - low.glow) * t,
  };
}

function cssColor(color, alpha) {
  const style = color.getStyle();
  if (alpha >= 1) return style;
  return style.replace('rgb(', 'rgba(').replace(')', `, ${alpha})`);
}

function paintSky(hour, azimuth) {
  const { zenith, horizon, sun, glow } = skyStopsAtHour(hour);
  // The lower half of the equirect sits behind the site, so it borrows the
  // ground plane's tone rather than turning the horizon into a brown band.
  skyGround.copy(horizon).lerp(SKY_GROUND_NEUTRAL, 0.45).multiplyScalar(0.85);
  const gradient = skyContext.createLinearGradient(0, 0, 0, SKY_HEIGHT);
  gradient.addColorStop(0, cssColor(zenith, 1));
  gradient.addColorStop(0.5, cssColor(horizon, 1));
  gradient.addColorStop(0.501, cssColor(skyGround, 1));
  gradient.addColorStop(1, cssColor(skyGround.clone().multiplyScalar(0.7), 1));
  skyContext.fillStyle = gradient;
  skyContext.fillRect(0, 0, SKY_WIDTH, SKY_HEIGHT);

  // Sun bearing in equirect u, and its height in v.
  const elevation = Math.sin((hour - 6) / 12 * Math.PI) * SUN_ELEVATION_MAX;
  const elevationDeg = (elevation * 180) / Math.PI;
  const cosEl = Math.cos(elevation);
  const sunX = Math.sin(azimuth) * cosEl;
  const sunZ = -Math.cos(azimuth) * cosEl;
  const u = ((Math.atan2(sunZ, sunX) / (Math.PI * 2)) + 0.5 + 1) % 1;
  const sunPx = u * SKY_WIDTH;
  const horizonY = SKY_HEIGHT * 0.5;

  // Horizon glow: broad and warm, strongest while the sun crosses the horizon.
  if (glow > 0.01) {
    const halo = skyContext.createRadialGradient(
      sunPx, horizonY, 0, sunPx, horizonY, SKY_WIDTH * 0.42);
    halo.addColorStop(0, cssColor(sun, Math.min(1, glow)));
    halo.addColorStop(0.35, cssColor(sun, glow * 0.45));
    halo.addColorStop(1, cssColor(sun, 0));
    skyContext.fillStyle = halo;
    skyContext.fillRect(0, 0, SKY_WIDTH, SKY_HEIGHT);
  }

  // The disc itself, while it is above the horizon.
  if (elevationDeg > -2) {
    const discY = SKY_HEIGHT * (0.5 - elevation / Math.PI);
    const disc = skyContext.createRadialGradient(
      sunPx, discY, 0, sunPx, discY, SKY_HEIGHT * 0.05);
    disc.addColorStop(0, cssColor(sun, Math.min(1, 0.4 + elevationDeg / 14)));
    disc.addColorStop(1, cssColor(sun, 0));
    skyContext.fillStyle = disc;
    skyContext.fillRect(0, 0, SKY_WIDTH, SKY_HEIGHT);
  }
  pushSkyTexture();
}

function refreshSkyEnvironment(force = false) {
  const now = performance.now();
  if (!force && now - lastSkyUpdate < 120) return;
  lastSkyUpdate = now;
  if (skyEnvironment) skyEnvironment.dispose();
  skyEnvironment = skyPmrem.fromEquirectangular(skyTexture);
  scene.environment = skyEnvironment.texture;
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

function stackLampIntensity(matName, hour, daylight) {
  if (!matName) return null;
  if (matName === 'Stack_Ceiling_Slab') return 0.32 * daylight;

  let m = matName.match(
    /^Emissive_(Baked|Realtime)_(Warm|Daylight|Cool)(?:_(Office|Apt|Mall|Podium|Garden|Arcade))?(?:_G(\d+))?/i,
  );
  if (m) {
    const mode = m[1].toLowerCase();
    const temp = m[2].toLowerCase();
    const role = m[3] ? m[3].toLowerCase() : null;
    const g = m[4] ? parseInt(m[4], 10) : null;
    if (g !== null) {
      const isWarm = temp === 'warm';
      const rank = isWarm ? ((g * 23 + 11) % 32) / 32 : ((g * 19 + 7) % 32) / 32;
      const bright = isWarm
        ? 0.70 + 0.60 * (((g * 17 + 5) % 32) / 31)
        : 0.72 + 0.56 * (((g * 13 + 3) % 32) / 31);
      const curve = role === 'office' || (!role && temp === 'daylight') ? STACK_OFFICE_CURVE : STACK_APARTMENT_CURVE;
      const occ = sampleStackCurve(curve, hour);
      if (occ <= 0.001) return 0;
      return smoothstep(rank - 0.015, rank + 0.015, occ) * (isWarm ? 2.7 : 2.5) * bright;
    }
    if (role === 'mall' || role === 'podium') {
      return sampleStackCurve(STACK_MALL_CURVE, hour) * 2.2;
    }
    return sampleStackCurve(STACK_GARDEN_CURVE, hour) * (mode === 'realtime' ? 3.2 : 2.6);
  }

  if (!matName.startsWith('Stack_')) return null;
  m = matName.match(/^Stack_Light_Daylight_G(\d+)/);
  if (m) {
    const g = parseInt(m[1], 10);
    const rank = ((g * 19 + 7) % 32) / 32;
    const bright = 0.72 + 0.56 * (((g * 13 + 3) % 32) / 31);
    const occ = sampleStackCurve(STACK_OFFICE_CURVE, hour);
    if (occ <= 0.001) return 0;
    return smoothstep(rank - 0.015, rank + 0.015, occ) * 2.4 * bright;
  }
  m = matName.match(/^Stack_Light_Warm_G(\d+)/);
  if (m) {
    const g = parseInt(m[1], 10);
    const rank = ((g * 23 + 11) % 32) / 32;
    const bright = 0.70 + 0.60 * (((g * 17 + 5) % 32) / 31);
    const occ = sampleStackCurve(STACK_APARTMENT_CURVE, hour);
    if (occ <= 0.001) return 0;
    return smoothstep(rank - 0.015, rank + 0.015, occ) * 2.7 * bright;
  }
  if (matName.startsWith('Stack_Mall_Glow')) {
    return sampleStackCurve(STACK_MALL_CURVE, hour) * 2.0;
  }
  if (matName.startsWith('Stack_Light_Warm')) {
    return sampleStackCurve(STACK_GARDEN_CURVE, hour) * 3.2;
  }
  return null;
}

// Modelled lamp panels: exported at a fixed emissive strength, brightened as
// the sky darkens so lit windows read at night the way they do at dusk.
const lampMaterials = new Set();

function collectLampMaterials() {
  scene.traverse((object) => {
    if (!object.isMesh) return;
    const materials = Array.isArray(object.material) ? object.material : [object.material];
    for (const material of materials) {
      if (!material) continue;
      const isStackFixture = /^(Emissive_(Baked|Realtime)_|Stack_(Light_|Mall_Glow|Ceiling_Slab))/i.test(material.name || '');
      if (!isStackFixture && material.userData.lampBase === undefined && (material.emissiveIntensity ?? 0) <= 0.5) {
        continue;
      }
      if (material.userData.lampBase === undefined) {
        material.userData.lampBase = material.emissiveIntensity || 1.0;
      }
      lampMaterials.add(material);
    }
  });
}

const controls = new OrbitControls(activeCamera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.06;
controls.minDistance = 95;
controls.maxDistance = 720;
controls.minZoom = 0.35;
controls.maxZoom = 8;
// glTF is Y-up: Blender Z becomes Three.js Y after export.
// Orbit around the building's ground-level footprint centre.
controls.target.set(0, 0, 0);

let renderQueued = false;
function requestRender() {
  if (renderQueued) return;
  renderQueued = true;
  requestAnimationFrame(renderFrame);
}
function renderFrame() {
  renderQueued = false;
  const dampingActive = controls.update();
  window.__stackDebug.renderFrames += 1;
  renderer.render(scene, activeCamera);
  if (dampingActive) requestRender();
}
controls.addEventListener('change', requestRender);

// 3D Section Frame: clips anything above sectionHeight (y > cutY) without mutating materials.
// Hollow colored perimeter frame tightly hugging the current building's cross-section so the floor plan stays 100% clear.
const sectionPlane = new THREE.Plane(new THREE.Vector3(0, -1, 0), 305);
const modelGroup = new THREE.ClippingGroup();
modelGroup.clippingPlanes = [sectionPlane];
modelGroup.enabled = false;
scene.add(modelGroup);

const sectionGuide = new THREE.Group();
const sectionRimMat = new THREE.MeshBasicMaterial({
  color: '#86bd56',
  transparent: true,
  opacity: 0.78,
  depthWrite: false,
  side: THREE.DoubleSide,
});
const sectionRim = new THREE.Mesh(new THREE.BufferGeometry(), sectionRimMat);
sectionRim.renderOrder = 10;

const sectionRimHit = new THREE.Mesh(
  new THREE.BufferGeometry(),
  new THREE.MeshBasicMaterial({ visible: false, side: THREE.DoubleSide })
);

const sectionBorderMat = new THREE.LineBasicMaterial({
  color: '#c8f36b',
  transparent: true,
  opacity: 0.95,
});
const sectionBorder = new THREE.LineLoop(new THREE.BufferGeometry(), sectionBorderMat);
sectionBorder.renderOrder = 11;

sectionGuide.add(sectionRim, sectionRimHit, sectionBorder);
sectionGuide.visible = false;
scene.add(sectionGuide);

let sectionEnabled = false;
let sectionHeight = 150;
let sectionMinY = 0;
let sectionMaxY = 305;
let isHoveringSection = false;
let isDraggingSection = false;

const SECTION_BUCKET_COUNT = 64;
let sectionTriCoords = [];
let sectionBuckets = [];

function buildSectionIndex(root, minY, maxY) {
  sectionTriCoords = [];
  sectionBuckets = Array.from({ length: SECTION_BUCKET_COUNT }, () => []);
  const span = Math.max(1e-3, maxY - minY);
  const v0 = new THREE.Vector3();
  const v1 = new THREE.Vector3();
  const v2 = new THREE.Vector3();
  root.updateMatrixWorld(true);
  root.traverse((obj) => {
    if (!obj.isMesh || !obj.geometry?.attributes?.position) return;
    if (/(ground|site|plaza|^plane$)/i.test(obj.name || '')) return;
    const pos = obj.geometry.attributes.position;
    const idx = obj.geometry.index;
    const mat = obj.matrixWorld;
    const triCount = idx ? Math.floor(idx.count / 3) : Math.floor(pos.count / 3);
    for (let t = 0; t < triCount; t++) {
      const i0 = idx ? idx.getX(t * 3) : t * 3;
      const i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
      const i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
      v0.fromBufferAttribute(pos, i0).applyMatrix4(mat);
      v1.fromBufferAttribute(pos, i1).applyMatrix4(mat);
      v2.fromBufferAttribute(pos, i2).applyMatrix4(mat);
      const tMinY = Math.min(v0.y, v1.y, v2.y);
      const tMaxY = Math.max(v0.y, v1.y, v2.y);
      if (tMaxY <= 0.5 || tMaxY - tMinY < 1e-4) continue;
      const base = sectionTriCoords.length;
      sectionTriCoords.push(v0.x, v0.y, v0.z, v1.x, v1.y, v1.z, v2.x, v2.y, v2.z);
      const b0 = Math.max(0, Math.min(SECTION_BUCKET_COUNT - 1, Math.floor(((tMinY - minY) / span) * SECTION_BUCKET_COUNT)));
      const b1 = Math.max(0, Math.min(SECTION_BUCKET_COUNT - 1, Math.floor(((tMaxY - minY) / span) * SECTION_BUCKET_COUNT)));
      for (let b = b0; b <= b1; b++) {
        sectionBuckets[b].push(base);
      }
    }
  });
}

function cross2D(o, a, b) {
  return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
}

function convexHull2D(points) {
  if (points.length < 3) return points;
  points.sort((a, b) => (a[0] !== b[0] ? a[0] - b[0] : a[1] - b[1]));
  const lower = [];
  for (const p of points) {
    while (lower.length >= 2 && cross2D(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) {
      lower.pop();
    }
    lower.push(p);
  }
  const upper = [];
  for (let i = points.length - 1; i >= 0; i--) {
    const p = points[i];
    while (upper.length >= 2 && cross2D(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) {
      upper.pop();
    }
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  return lower.concat(upper);
}

function slicePointsAtHeight(cutY) {
  if (!sectionBuckets.length) return [];
  const span = Math.max(1e-3, sectionMaxY - sectionMinY);
  const b = Math.max(0, Math.min(SECTION_BUCKET_COUNT - 1, Math.floor(((cutY - sectionMinY) / span) * SECTION_BUCKET_COUNT)));
  const bucket = sectionBuckets[b];
  const pts = [];
  const coords = sectionTriCoords;
  for (let i = 0; i < bucket.length; i++) {
    const base = bucket[i];
    const x0 = coords[base], y0 = coords[base + 1], z0 = coords[base + 2];
    const x1 = coords[base + 3], y1 = coords[base + 4], z1 = coords[base + 5];
    const x2 = coords[base + 6], y2 = coords[base + 7], z2 = coords[base + 8];
    const d0 = y0 - cutY;
    const d1 = y1 - cutY;
    const d2 = y2 - cutY;
    if ((d0 > 0 && d1 > 0 && d2 > 0) || (d0 < 0 && d1 < 0 && d2 < 0)) continue;
    if ((d0 <= 0 && d1 > 0) || (d0 > 0 && d1 <= 0)) {
      const t = d0 / (d0 - d1);
      pts.push([x0 + t * (x1 - x0), z0 + t * (z1 - z0)]);
    }
    if ((d1 <= 0 && d2 > 0) || (d1 > 0 && d2 <= 0)) {
      const t = d1 / (d1 - d2);
      pts.push([x1 + t * (x2 - x1), z1 + t * (z2 - z1)]);
    }
    if ((d2 <= 0 && d0 > 0) || (d2 > 0 && d0 <= 0)) {
      const t = d2 / (d2 - d0);
      pts.push([x2 + t * (x0 - x2), z2 + t * (z0 - z2)]);
    }
  }
  return pts;
}

function offsetHullOutward(hull, margin) {
  let cx = 0;
  let cz = 0;
  for (const [x, z] of hull) {
    cx += x;
    cz += z;
  }
  cx /= hull.length;
  cz /= hull.length;
  return hull.map(([x, z]) => {
    const dx = x - cx;
    const dz = z - cz;
    const len = Math.hypot(dx, dz) || 1;
    return [x + (dx / len) * margin, z + (dz / len) * margin];
  });
}

function buildHollowRibbonGeo(innerLoop, outerLoop, yOffset = 0) {
  const n = innerLoop.length;
  const positions = new Float32Array(n * 18);
  for (let i = 0; i < n; i++) {
    const next = (i + 1) % n;
    const [ix0, iz0] = innerLoop[i];
    const [ix1, iz1] = innerLoop[next];
    const [ox0, oz0] = outerLoop[i];
    const [ox1, oz1] = outerLoop[next];
    const o = i * 18;
    positions[o]      = ix0; positions[o + 1]  = yOffset; positions[o + 2]  = iz0;
    positions[o + 3]  = ox0; positions[o + 4]  = yOffset; positions[o + 5]  = oz0;
    positions[o + 6]  = ox1; positions[o + 7]  = yOffset; positions[o + 8]  = oz1;
    positions[o + 9]  = ix0; positions[o + 10] = yOffset; positions[o + 11] = iz0;
    positions[o + 12] = ox1; positions[o + 13] = yOffset; positions[o + 14] = oz1;
    positions[o + 15] = ix1; positions[o + 16] = yOffset; positions[o + 17] = iz1;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

function updateSectionCrossSection(cutY) {
  const probes = [0, -0.8, 0.8, -2.5, 2.5, -6, 6];
  let hull = [];
  for (const dy of probes) {
    hull = convexHull2D(slicePointsAtHeight(cutY + dy));
    if (hull.length >= 3) break;
  }
  if (hull.length < 3) return;

  const innerLoop = offsetHullOutward(hull, 0.4);
  const outerLoop = offsetHullOutward(hull, 1.8);
  const hitInnerLoop = offsetHullOutward(hull, -2.2);
  const hitOuterLoop = offsetHullOutward(hull, 5.5);

  const nextRimGeo = buildHollowRibbonGeo(innerLoop, outerLoop, 0.04);
  sectionRim.geometry.dispose();
  sectionRim.geometry = nextRimGeo;

  const nextHitGeo = buildHollowRibbonGeo(hitInnerLoop, hitOuterLoop, 0.04);
  sectionRimHit.geometry.dispose();
  sectionRimHit.geometry = nextHitGeo;

  const borderPositions = new Float32Array(outerLoop.length * 3);
  for (let i = 0; i < outerLoop.length; i++) {
    borderPositions[i * 3] = outerLoop[i][0];
    borderPositions[i * 3 + 1] = 0.08;
    borderPositions[i * 3 + 2] = outerLoop[i][1];
  }
  const nextBorderGeo = new THREE.BufferGeometry();
  nextBorderGeo.setAttribute('position', new THREE.BufferAttribute(borderPositions, 3));
  sectionBorder.geometry.dispose();
  sectionBorder.geometry = nextBorderGeo;
}

const sectionRaycaster = new THREE.Raycaster();
const sectionPointerNdc = new THREE.Vector2();
const sectionDragPlane = new THREE.Plane();
const sectionDragHit = new THREE.Vector3();
const sectionCamDir = new THREE.Vector3();
let sectionDragStartY = 0;
let sectionDragStartHitY = 0;

function updateSectionGlassVisuals() {
  const active = isDraggingSection || isHoveringSection;
  sectionRimMat.color.set(active ? '#c8f36b' : '#86bd56');
  sectionRimMat.opacity = isDraggingSection ? 0.96 : isHoveringSection ? 0.90 : 0.72;
  sectionBorderMat.color.set(active ? '#ffffff' : '#c8f36b');
  renderer.domElement.style.cursor = isDraggingSection
    ? 'grabbing'
    : (sectionEnabled && isHoveringSection ? 'ns-resize' : '');
}

function syncSectionCut() {
  sectionPlane.constant = sectionHeight;
  modelGroup.enabled = sectionEnabled;
  sectionGuide.visible = sectionEnabled;
  sectionGuide.position.set(0, sectionHeight, 0);
  if (sectionEnabled) {
    updateSectionCrossSection(sectionHeight);
  } else {
    isHoveringSection = false;
    isDraggingSection = false;
    controls.enabled = true;
  }
  updateSectionGlassVisuals();
  if (sectionToggle) {
    sectionToggle.textContent = sectionEnabled ? 'On' : 'Off';
    sectionToggle.classList.toggle('is-active', sectionEnabled);
    sectionToggle.setAttribute('aria-pressed', String(sectionEnabled));
  }
  if (sectionReadout) {
    sectionReadout.textContent = sectionEnabled ? `${sectionHeight.toFixed(1)} m` : 'Off';
  }
  if (sectionHint) {
    sectionHint.textContent = sectionEnabled ? 'Drag frame edge in 3D' : 'Press C or toggle';
  }
  requestRender();
}

function toggleSectionCut() {
  sectionEnabled = !sectionEnabled;
  if (sectionEnabled && (sectionHeight >= sectionMaxY - 1 || sectionHeight <= sectionMinY + 1)) {
    sectionHeight = Math.round((sectionMinY + sectionMaxY) * 0.5);
  }
  syncSectionCut();
}

const hemiLight = new THREE.HemisphereLight('#f4f7ed', '#7e8d83', 0.9);
scene.add(hemiLight);
const keyLight = new THREE.DirectionalLight('#fff8e5', 2.2);
scene.add(keyLight);
const fillLight = new THREE.DirectionalLight('#c3d9e5', 0.8);
scene.add(fillLight);
const SUN_DISTANCE = 420;
const SUN_ELEVATION_MAX = (70 * Math.PI) / 180;
const DAY_GROUND = new THREE.Color('#aeb9af');
const NIGHT_GROUND = new THREE.Color('#2f3833');
const FILL_COLOR_DAY = new THREE.Color('#c3d9e5');
const FILL_COLOR_NIGHT = new THREE.Color('#1c2836');
const SUN_HANDLE_R = 54;
const SUN_CENTER = 70;
let sunHour = 10;

const ground = new THREE.Mesh(
  new THREE.PlaneGeometry(900, 900),
  new THREE.MeshStandardMaterial({ color: '#aeb9af', roughness: 1 })
);
ground.rotation.x = -Math.PI / 2;
ground.position.y = -0.35;
scene.add(ground);
const grid = new THREE.GridHelper(600, 30, '#aebcaf', '#c6d0c3');
grid.position.y = -0.28;
grid.material.transparent = true;
grid.material.opacity = 0.22;
scene.add(grid);

const blueprintGrid = new THREE.GridHelper(900, 90, '#7290c7', '#455f91');
blueprintGrid.position.y = -0.26;
blueprintGrid.material.transparent = true;
blueprintGrid.material.opacity = 0.28;
blueprintGrid.visible = false;
scene.add(blueprintGrid);

// The Blender scene origin is the building footprint centre at ground level.
// Keep it visible in the viewer instead of relying on the text axis key alone.
const originAxes = new THREE.AxesHelper(24);
originAxes.position.set(0, 0.02, 0);
scene.add(originAxes);
const originMarker = new THREE.Mesh(
  new THREE.RingGeometry(1.3, 1.55, 40),
  new THREE.MeshBasicMaterial({ color: '#202421', side: THREE.DoubleSide })
);
originMarker.rotation.x = -Math.PI / 2;
originMarker.position.y = 0.04;
scene.add(originMarker);

const views = {
  overview: { position: new THREE.Vector3(310, 260, -390), target: new THREE.Vector3(0, 0, 0) },
  garden: { position: new THREE.Vector3(180, 128, -215), target: new THREE.Vector3(0, 118, 0) },
  base: { position: new THREE.Vector3(185, 42, -250), target: new THREE.Vector3(0, 30, 0) },
};
const models = {
  stack: {
    label: 'The Stack', meta: '01 / 301.8 m', asset: './assets/the_stack.optimized.glb',
    eyebrow: 'MVRDV competition proposal / web conversion',
    title: 'A vertical city,<br /><i>stacked in public.</i>',
    intro: 'A vertical sequence of retail, gardens, work and living bands, translated from the procedural Blender study.',
    metrics: ['301.8', '64', '115 × 40'],
  },
  abeno: {
    label: 'Abeno Harukas', meta: '02 / high-rise study', asset: './assets/abeno_harukas.optimized.glb',
    eyebrow: 'Structural facade study / web conversion',
    title: 'A tower of<br /><i>layered structure.</i>',
    intro: 'A procedural high-rise study with continuous curtain wall, truss bands and a linked core reconstruction.',
    metrics: ['300', '60+', '—'],
  },
  pompidou: {
    label: 'Centre Pompidou', meta: '03 / facade study', asset: './assets/centre_pompidou.optimized.glb',
    eyebrow: 'Centre Pompidou study / web conversion',
    title: 'Infrastructure<br /><i>on display.</i>',
    intro: 'A browser-ready study of exposed services, circulation and the building-scale facade language.',
    metrics: ['—', '—', '—'],
  },
  house: {
    label: 'Highrise House', meta: '04 / residential study', asset: './assets/highrise_house.optimized.glb',
    eyebrow: 'Residential tower study / web conversion',
    title: 'Domestic life<br /><i>in the vertical.</i>',
    intro: 'A residential high-rise with planted terraces, a continuous podium and a layered curtain wall.',
    metrics: ['—', '—', '—'],
  },
  office: {
    label: 'Office Tower', meta: '05 / office study', asset: './assets/office_tower.optimized.glb',
    eyebrow: 'Office tower study / web conversion',
    title: 'Workplace<br /><i>as a facade.</i>',
    intro: 'A compact office-tower study with modular glazing, floor plates and a readable interior rhythm.',
    metrics: ['—', '—', '—'],
  },
  nbox: {
    label: 'Honda N-BOX', meta: '06 / Kei car · 3.39 m',
    asset: './assets/vehicles/honda_nbox.optimized.glb',
    hiAsset: './assets/vehicles/honda_nbox_clean.glb',
    eyebrow: 'Procedural CAD vehicle / 1:1 scale',
    title: 'Honda N-BOX<br /><i>JF3 Kei tall wagon.</i>',
    intro: 'Analytic C² SDF hull with flush cutout glass, moulded LED headlamps, dual-tone wheels and JDM yellow Kei plates.',
    metrics: ['1.79', '—', '3.39 × 1.48'],
  },
  r32: {
    label: 'Nissan GT-R (R32)', meta: '07 / JDM coupe · 4.55 m',
    asset: './assets/vehicles/nissan_r32_gtr.optimized.glb',
    hiAsset: './assets/vehicles/nissan_r32_gtr_clean.glb',
    eyebrow: '326 Crystal White · CC BY 4.0 (Dan_man5000)',
    title: 'Skyline GT-R<br /><i>BNR32 Godzilla.</i>',
    intro: '1:1 BNR32 coupe with RHD interior, gunmetal forged 5-spokes, quad round taillamps and JDM Shinagawa 33 plates. Model by Dan_man5000 (CC BY 4.0).',
    metrics: ['1.29', '—', '4.55 × 1.91'],
  },
  fc3s: {
    label: 'Mazda RX-7 (FC3S)', meta: '08 / rotary coupe · 4.32 m',
    asset: './assets/vehicles/mazda_rx7_fc3s.optimized.glb',
    hiAsset: './assets/vehicles/mazda_rx7_fc3s_clean.glb',
    eyebrow: 'Procedural CAD vehicle / 1:1 scale',
    title: 'Savanna RX-7<br /><i>FC3S Series 5.</i>',
    intro: 'Crisp wedge-nose rotary coupe with pop-up headlamp seams, Turbo II hood scoop, fastback glasshouse and tri-cluster taillamps.',
    metrics: ['1.27', '—', '4.32 × 1.69'],
  },
  century: {
    label: 'Toyota Century', meta: '09 / V12 limousine · 5.27 m',
    asset: './assets/vehicles/toyota_century.optimized.glb',
    hiAsset: './assets/vehicles/toyota_century_clean.glb',
    eyebrow: 'Procedural CAD vehicle / 1:1 scale',
    title: 'Toyota Century<br /><i>GZG50 V12.</i>',
    intro: 'Formal 3-box executive limousine with vertical-slat chrome grille, fender-mounted wing mirrors and full chrome brightwork.',
    metrics: ['1.48', '—', '5.27 × 1.89'],
  },
  '993': {
    label: 'Porsche 911 (993)', meta: '10 / air-cooled coupe · 4.25 m',
    asset: './assets/vehicles/porsche_993.optimized.glb',
    hiAsset: './assets/vehicles/porsche_993_clean.glb',
    eyebrow: '92U Arctic Silver · 993 Turbo (Edward P.)',
    title: '911 Turbo<br /><i>993 air-cooled icon.</i>',
    intro: '1:1 Porsche 911 (993) Turbo coupe with integrated whale-tail wing, Turbo Twist 5-spoke alloys, Garnet rear light bar, tinted glasshouse and full interior. Model by Edward P. (3D Warehouse).',
    metrics: ['1.31', '—', '4.25 × 1.89'],
  },
};
function parseHashRoute() {
  const raw = window.location.hash.replace(/^#\/?/, '').trim();
  if (!raw) return { id: null, detail: null };
  const match = raw.match(/^(?:model=)?([a-z0-9_-]+)(?::(high|clean|optimized|low))?/i);
  if (!match) return { id: null, detail: null };
  const candidate = match[1].toLowerCase();
  const id = Object.prototype.hasOwnProperty.call(models, candidate) ? candidate : null;
  const rawDetail = match[2] ? match[2].toLowerCase() : null;
  const detail = rawDetail === 'high' || rawDetail === 'clean'
    ? 'high'
    : (rawDetail === 'optimized' || rawDetail === 'low' ? 'optimized' : null);
  return { id, detail };
}
function getModelIdFromHash() {
  return parseHashRoute().id;
}

let model;
const initialRoute = parseHashRoute();
let activeModelId = initialRoute.id || 'stack';
let activeDetail = initialRoute.detail || 'optimized';
let modelBounds;
let defaultView;

function updateOrthoFrustum() {
  const width = Math.max(1, viewer.clientWidth);
  const height = Math.max(1, viewer.clientHeight);
  const aspect = width / height;
  const halfHeight = modelBounds ? Math.max(1.2, modelBounds.maxSize * 0.58) : 185;
  orthoCamera.left = -halfHeight * aspect;
  orthoCamera.right = halfHeight * aspect;
  orthoCamera.top = halfHeight;
  orthoCamera.bottom = -halfHeight;
  orthoCamera.updateProjectionMatrix();
}

function getView(name) {
  if (name === 'axon') {
    const target = (activeModelId === 'stack' && views.overview)
      ? views.overview.target.clone()
      : (modelBounds ? modelBounds.baseCenter.clone() : new THREE.Vector3(0, 0, 0));
    const dist = modelBounds ? Math.max(modelBounds.maxSize * 1.6, 6) : 520;
    const isoDir = new THREE.Vector3(1, 0.78, -1).normalize();
    return {
      position: target.clone().addScaledVector(isoDir, dist),
      target,
      ortho: true,
      zoom: 1,
    };
  }
  if (activeModelId === 'stack' && views[name]) return views[name];
  if (!modelBounds || name === 'overview') return defaultView;
  const { center, size, distance } = modelBounds;
  const targetY = name === 'base'
    ? center.y - size.y * 0.28
    : center.y + size.y * 0.05;
  return {
    position: new THREE.Vector3(
      center.x + distance * 0.68,
      targetY + distance * 0.18,
      center.z - distance * 0.86
    ),
    target: new THREE.Vector3(center.x, targetY, center.z),
  };
}

let viewAnimId = 0;
function applyView(name, instant = false) {
  const view = getView(name);
  if (!view) return;
  activeViewName = name;
  viewButtons.forEach((button) => button.classList.toggle('is-active', button.dataset.view === name));

  const prevCamera = activeCamera;
  const prevPosition = activeCamera.position.clone();
  const prevTarget = controls.target.clone();
  if (!view.ortho) lastPerspViewName = name;
  activeCamera = view.ortho ? orthoCamera : perspCamera;
  controls.object = activeCamera;
  window.__stackDebug.camera = activeCamera;
  if (view.ortho) {
    orthoCamera.zoom = view.zoom ?? 1;
    updateOrthoFrustum();
  } else {
    perspCamera.updateProjectionMatrix();
  }

  if (viewAnimId) {
    cancelAnimationFrame(viewAnimId);
    viewAnimId = 0;
  }

  if (instant || prevCamera !== activeCamera) {
    activeCamera.position.copy(view.position);
    controls.target.copy(view.target);
    controls.update();
    requestRender();
    return;
  }

  const startPosition = prevPosition;
  const startTarget = prevTarget;
  const started = performance.now();
  const duration = 700;
  function animateView(now) {
    const progress = Math.min((now - started) / duration, 1);
    const eased = 1 - Math.pow(1 - progress, 3);
    activeCamera.position.lerpVectors(startPosition, view.position, eased);
    controls.target.lerpVectors(startTarget, view.target, eased);
    controls.update();
    requestRender();
    if (progress < 1) {
      viewAnimId = requestAnimationFrame(animateView);
    } else {
      viewAnimId = 0;
    }
  }
  viewAnimId = requestAnimationFrame(animateView);
}

function frameModel(object) {
  const box = new THREE.Box3().setFromObject(object);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  const maxSize = Math.max(size.x, size.y, size.z);
  // The origin ring is sized for ~300 m buildings; scale it down for vehicle-scale assets.
  originMarker.scale.setScalar(Math.max(0.04, Math.min(1, maxSize / 300)));
  const distance = maxSize / (2 * Math.tan(THREE.MathUtils.degToRad(perspCamera.fov / 2))) * 1.45;
  const baseCenter = new THREE.Vector3(center.x, Math.max(0, box.min.y), center.z);
  modelBounds = { center, baseCenter, size, maxSize, distance, minY: box.min.y, maxY: box.max.y };
  controls.target.copy(baseCenter);
  perspCamera.position.set(
    center.x + distance * 0.72,
    center.y + distance * 0.26,
    center.z - distance * 0.92
  );
  controls.maxDistance = maxSize * 2.4;
  controls.minDistance = maxSize * 0.24;
  perspCamera.near = Math.max(0.08, maxSize * 0.015);
  perspCamera.far = Math.max(1200, maxSize * 5.5);
  perspCamera.updateProjectionMatrix();
  orthoCamera.near = -maxSize * 2.2;
  orthoCamera.far = maxSize * 3.5;
  defaultView = { position: perspCamera.position.clone(), target: baseCenter.clone() };
  updateOrthoFrustum();

  sectionMinY = Math.floor(box.min.y);
  sectionMaxY = Math.ceil(box.max.y);
  buildSectionIndex(object, box.min.y, box.max.y);
  if (sectionHeight < sectionMinY || sectionHeight > sectionMaxY) {
    sectionHeight = Math.round((sectionMinY + sectionMaxY) * 0.5);
  }
  sectionGuide.scale.set(1, 1, 1);
  syncSectionCut();

  if (activeViewName === 'axon') {
    applyView('axon', true);
  } else {
    controls.update();
  }
}

const loader = new GLTFLoader();
loader.setMeshoptDecoder(MeshoptDecoder);
let loadToken = 0;

let activeStyle = 'realistic';
let lastPerspViewName = 'overview';

const blueprintSolidMat = new THREE.MeshStandardMaterial({
  color: '#f7f9fc',
  roughness: 0.96,
  metalness: 0.0,
  polygonOffset: true,
  polygonOffsetFactor: 1,
  polygonOffsetUnits: 1,
});
const blueprintGlassMat = new THREE.MeshStandardMaterial({
  color: '#9eb8e6',
  roughness: 0.4,
  metalness: 0.0,
  transparent: true,
  opacity: 0.2,
  depthWrite: false,
  side: THREE.DoubleSide,
  polygonOffset: true,
  polygonOffsetFactor: 1,
  polygonOffsetUnits: 1,
});
const blueprintSiteMat = new THREE.MeshStandardMaterial({
  color: '#25395e',
  roughness: 1.0,
  metalness: 0.0,
  polygonOffset: true,
  polygonOffsetFactor: 1,
  polygonOffsetUnits: 1,
});
const blueprintSolidLineMat = new THREE.LineBasicMaterial({
  color: '#88a0cc',
  transparent: true,
  opacity: 0.78,
});
const blueprintGlassLineMat = new THREE.LineBasicMaterial({
  color: '#e8f1ff',
  transparent: true,
  opacity: 0.42,
});
const blueprintSiteLineMat = new THREE.LineBasicMaterial({
  color: '#8aa7db',
  transparent: true,
  opacity: 0.28,
});

function paintBlueprintSky() {
  const gradient = skyContext.createLinearGradient(0, 0, 0, SKY_HEIGHT);
  gradient.addColorStop(0, '#1b2b4a');
  gradient.addColorStop(0.5, '#263a61');
  gradient.addColorStop(0.501, '#203152');
  gradient.addColorStop(1, '#182642');
  skyContext.fillStyle = gradient;
  skyContext.fillRect(0, 0, SKY_WIDTH, SKY_HEIGHT);
  pushSkyTexture();
}

function isGlassMaterial(material, meshName = '') {
  if (!material) return false;
  if (material.transparent && (material.opacity ?? 1) < 0.95) return true;
  if ((material.transmission ?? 0) > 0.05) return true;
  if (/(glass|glazing|window|curtain|pane|vitrine|translucent)/i.test(material.name || '')) return true;
  return /(glass|glazing|window|curtain|pane)/i.test(meshName);
}

function classifyBlueprintRole(mesh) {
  if (/(ground|site|plaza|^plane$)/i.test(mesh.name || '')) return 'site';
  const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
  if (mats.some((mat) => isGlassMaterial(mat, mesh.name || ''))) return 'glass';
  return 'solid';
}

function applyBlueprintToModel(root, enabled) {
  if (!root) return;
  const meshes = [];
  root.traverse((object) => {
    if (object.userData?.isBlueprintEdge) {
      object.visible = enabled;
      return;
    }
    if (object.isMesh) meshes.push(object);
  });
  for (const object of meshes) {
    if (object.userData.originalMaterial === undefined) {
      object.userData.originalMaterial = object.material;
    }
    if (enabled) {
      if (!object.userData.blueprintRole) {
        object.userData.blueprintRole = classifyBlueprintRole(object);
      }
      const role = object.userData.blueprintRole;
      if (!object.userData.blueprintEdges && object.geometry) {
        const edgesGeo = new THREE.EdgesGeometry(object.geometry, 18);
        const lineMat = role === 'site'
          ? blueprintSiteLineMat
          : role === 'glass'
            ? blueprintGlassLineMat
            : blueprintSolidLineMat;
        const edgeLines = new THREE.LineSegments(edgesGeo, lineMat);
        edgeLines.userData.isBlueprintEdge = true;
        edgeLines.raycast = () => {};
        edgeLines.renderOrder = role === 'glass' ? 2 : 1;
        object.add(edgeLines);
        object.userData.blueprintEdges = edgeLines;
      }
      if (object.userData.blueprintEdges) {
        object.userData.blueprintEdges.visible = true;
      }
      const targetMat = role === 'site'
        ? blueprintSiteMat
        : role === 'glass'
          ? blueprintGlassMat
          : blueprintSolidMat;
      object.material = Array.isArray(object.userData.originalMaterial)
        ? object.userData.originalMaterial.map(() => targetMat)
        : targetMat;
    } else {
      if (object.userData.blueprintEdges) {
        object.userData.blueprintEdges.visible = false;
      }
      if (object.userData.originalMaterial !== undefined) {
        object.material = object.userData.originalMaterial;
      }
    }
  }
}

function applyRenderStyle(style, { syncCamera = true } = {}) {
  const prevStyle = activeStyle;
  activeStyle = style === 'blueprint' ? 'blueprint' : 'realistic';
  const isBlueprint = activeStyle === 'blueprint';
  styleButtons.forEach((button) => {
    button.classList.toggle('is-active', button.dataset.style === activeStyle);
  });
  viewerShell?.classList.toggle('is-blueprint', isBlueprint);
  applyBlueprintToModel(model, isBlueprint);

  if (isBlueprint) {
    renderer.toneMapping = THREE.NoToneMapping;
    renderer.toneMappingExposure = 1.0;
    paintBlueprintSky();
    scene.environmentIntensity = 0;
    hemiLight.color.set('#ffffff');
    hemiLight.groundColor.set('#7a92bd');
    hemiLight.intensity = 1.2;
    keyLight.color.set('#ffffff');
    keyLight.intensity = 0.95;
    keyLight.position.set(280, 360, -220);
    fillLight.color.set('#b8ccf0');
    fillLight.intensity = 0.4;
    fillLight.position.set(-220, 140, 220);
    ground.material.color.set('#223458');
    grid.visible = false;
    blueprintGrid.visible = true;
    originMarker.material.color.set('#d8e6ff');
    if (syncCamera && prevStyle !== 'blueprint') {
      if (activeViewName !== 'axon') lastPerspViewName = activeViewName;
      applyView('axon', true);
    } else {
      requestRender();
    }
  } else {
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    grid.visible = true;
    blueprintGrid.visible = false;
    originMarker.material.color.set('#202421');
    setSunHour(sunHour, true);
    if (syncCamera && (activeViewName === 'axon' || activeCamera === orthoCamera)) {
      applyView(lastPerspViewName || 'overview', true);
    }
  }
}

function disposeModel(root) {
  root.traverse((object) => {
    if (object.userData?.isBlueprintEdge) {
      object.geometry?.dispose();
      return;
    }
    if (!object.isMesh) return;
    object.geometry?.dispose();
    const rawMat = object.userData.originalMaterial ?? object.material;
    const materials = Array.isArray(rawMat) ? rawMat : [rawMat];
    materials.forEach((material) => material?.dispose());
  });
  modelGroup.remove(root);
}

function updateModelMeta(config) {
  modelEyebrow.textContent = config.eyebrow;
  modelTitle.innerHTML = config.title;
  modelIntro.textContent = config.intro;
  metricHeight.textContent = config.metrics[0];
  metricStoreys.textContent = config.metrics[1];
  metricFootprint.textContent = config.metrics[2];
}

function renderModelList() {
  modelList.innerHTML = Object.entries(models).map(([id, config]) => (
    `<button class="model-button${id === activeModelId ? ' is-active' : ''}" data-model="${id}">
      <span>${config.label}</span><small>${config.meta}</small>
    </button>`
  )).join('');
  modelList.querySelectorAll('.model-button').forEach((button) => {
    button.addEventListener('click', () => loadModel(button.dataset.model));
  });
}

function countObjectTriangles(root) {
  let tris = 0;
  root.traverse((object) => {
    if (!object.isMesh || !object.geometry) return;
    const index = object.geometry.index;
    const pos = object.geometry.attributes?.position;
    if (index) tris += Math.floor(index.count / 3);
    else if (pos) tris += Math.floor(pos.count / 3);
  });
  return tris;
}

function syncDetailUI(config, triCount = null) {
  if (!detailBlock) return;
  const hasVariants = Boolean(config?.hiAsset);
  detailBlock.classList.toggle('is-hidden', !hasVariants);
  detailButtons.forEach((button) => {
    button.classList.toggle('is-active', button.dataset.detail === activeDetail);
  });
  if (detailReadout) {
    detailReadout.textContent = triCount !== null
      ? `${triCount.toLocaleString()} tris`
      : (activeDetail === 'high' ? 'cad master' : 'optimized');
  }
}

function formatModelHash(id, config) {
  return config?.hiAsset && activeDetail === 'high' ? `#${id}:high` : `#${id}`;
}

function loadModel(id, { updateHash = true, preserveCamera = false } = {}) {
  const config = models[id];
  if (!config) return;
  const savedCamera = preserveCamera && modelBounds ? {
    position: activeCamera.position.clone(),
    target: controls.target.clone(),
    orthoZoom: orthoCamera.zoom,
  } : null;
  activeModelId = id;
  const targetHash = formatModelHash(id, config);
  if (updateHash && window.location.hash !== targetHash) {
    window.location.hash = targetHash;
  }
  updateModelMeta(config);
  syncDetailUI(config);
  renderModelList();
  if (model) {
    disposeModel(model);
    model = null;
  }
  modelBounds = null;
  defaultView = null;
  const noun = config.hiAsset ? 'vehicle' : 'building';
  loadingCard.innerHTML = `<span class="spinner"></span><span>Preparing the ${noun}</span>`;
  loadingCard.classList.remove('is-hidden');
  const assetUrl = config.hiAsset && activeDetail === 'high' ? config.hiAsset : config.asset;
  const variantTag = config.hiAsset ? ` (${activeDetail === 'high' ? 'high-detail' : 'optimized'})` : '';
  status.textContent = `Loading ${config.label}${variantTag}`;
  const token = ++loadToken;
  loader.load(
    assetUrl,
    (gltf) => {
      if (token !== loadToken) {
        disposeModel(gltf.scene);
        return;
      }
      model = gltf.scene;
      modelGroup.add(model);
      frameModel(model);
      if (savedCamera) {
        activeCamera.position.copy(savedCamera.position);
        controls.target.copy(savedCamera.target);
        if (activeCamera === orthoCamera) {
          orthoCamera.zoom = savedCamera.orthoZoom;
          updateOrthoFrustum();
        }
        controls.update();
      }
      collectLampMaterials();
      applyRenderStyle(activeStyle, { syncCamera: false });
      const triCount = countObjectTriangles(model);
      syncDetailUI(config, triCount);
      requestRender();
      status.textContent = `Model ready · ${triCount.toLocaleString()} tris`;
      loadingCard.classList.add('is-hidden');
    },
    (progress) => {
      if (progress.total) {
        status.textContent = `${config.label} ${Math.round(progress.loaded / progress.total * 100)}%`;
      }
    },
    (error) => {
      if (token !== loadToken) return;
      console.error(`${config.label} failed to load`, error);
      status.textContent = 'Model unavailable';
      loadingCard.innerHTML = '<span>Could not load the GLB asset</span>';
    }
  );
}

viewButtons.forEach((button) => button.addEventListener('click', () => applyView(button.dataset.view)));
resetButton.addEventListener('click', () => {
  if (activeStyle === 'blueprint' && activeViewName === 'axon') {
    applyView('axon', true);
    return;
  }
  applyView('overview', true);
});

function updatePointerNdc(event) {
  const rect = renderer.domElement.getBoundingClientRect();
  sectionPointerNdc.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
  sectionPointerNdc.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
}

function raycastSectionGlass(event) {
  if (!sectionEnabled || !sectionGuide.visible) return null;
  updatePointerNdc(event);
  sectionRaycaster.setFromCamera(sectionPointerNdc, activeCamera);
  const hits = sectionRaycaster.intersectObject(sectionRimHit, false);
  return hits.length > 0 ? hits[0] : null;
}

renderer.domElement.addEventListener('pointerdown', (event) => {
  if (event.button !== 0) return;
  const hit = raycastSectionGlass(event);
  if (!hit) return;
  event.preventDefault();
  event.stopPropagation();
  isDraggingSection = true;
  isHoveringSection = true;
  controls.enabled = false;
  activeCamera.getWorldDirection(sectionCamDir);
  sectionCamDir.y = 0;
  if (sectionCamDir.lengthSq() < 1e-6) sectionCamDir.set(0, 0, 1);
  sectionCamDir.normalize();
  sectionDragPlane.setFromNormalAndCoplanarPoint(sectionCamDir, hit.point);
  sectionDragStartY = sectionHeight;
  sectionDragStartHitY = hit.point.y;
  renderer.domElement.setPointerCapture(event.pointerId);
  updateSectionGlassVisuals();
  requestRender();
}, { capture: true });

renderer.domElement.addEventListener('pointermove', (event) => {
  if (isDraggingSection) {
    event.preventDefault();
    updatePointerNdc(event);
    sectionRaycaster.setFromCamera(sectionPointerNdc, activeCamera);
    if (sectionRaycaster.ray.intersectPlane(sectionDragPlane, sectionDragHit)) {
      const nextHeight = sectionDragStartY + (sectionDragHit.y - sectionDragStartHitY);
      sectionHeight = THREE.MathUtils.clamp(nextHeight, sectionMinY, sectionMaxY);
      syncSectionCut();
    }
    return;
  }
  if (!sectionEnabled) return;
  const hit = raycastSectionGlass(event);
  const nextHover = Boolean(hit);
  if (nextHover !== isHoveringSection) {
    isHoveringSection = nextHover;
    updateSectionGlassVisuals();
    requestRender();
  }
});

function stopSectionDrag(event) {
  if (!isDraggingSection) return;
  isDraggingSection = false;
  controls.enabled = true;
  if (renderer.domElement.hasPointerCapture(event.pointerId)) {
    renderer.domElement.releasePointerCapture(event.pointerId);
  }
  isHoveringSection = Boolean(raycastSectionGlass(event));
  updateSectionGlassVisuals();
  requestRender();
}
renderer.domElement.addEventListener('pointerup', stopSectionDrag);
renderer.domElement.addEventListener('pointercancel', stopSectionDrag);

if (sectionToggle) {
  sectionToggle.addEventListener('click', toggleSectionCut);
}

const sunDial = document.querySelector('#sun-dial');
const sunHandle = document.querySelector('#sun-handle');
const sunTime = document.querySelector('#sun-time');
const sunPhase = document.querySelector('#sun-phase');
const sunTicks = document.querySelector('#sun-ticks');
const sunLabels = document.querySelector('#sun-labels');
const scratchColor = new THREE.Color();

function hourAngle(hour) {
  return ((hour - 12) / 24) * Math.PI * 2 - Math.PI / 2;
}

function padHour(hour) {
  const wrapped = ((hour % 24) + 24) % 24;
  const hours = Math.floor(wrapped);
  const minutes = Math.round((wrapped - hours) * 60);
  if (minutes === 60) return `${String((hours + 1) % 24).padStart(2, '0')}:00`;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

function sunPhaseName(hour) {
  if (hour < 5.2 || hour >= 20.4) return 'night';
  if (hour < 6.2) return 'dawn';
  if (hour < 7.4) return 'sunrise';
  if (hour < 11) return 'morning';
  if (hour < 14) return 'noon';
  if (hour < 17) return 'afternoon';
  if (hour < 18.6) return 'sunset';
  return 'blue hour';
}

function drawSunDial() {
  sunTicks.replaceChildren();
  sunLabels.replaceChildren();
  for (let hour = 0; hour < 24; hour += 1) {
    const angle = hourAngle(hour);
    const inner = hour % 6 === 0 ? 46 : 50;
    const tick = document.createElementNS('http://www.w3.org/2000/svg', 'line');
    tick.setAttribute('x1', String(SUN_CENTER + Math.cos(angle) * inner));
    tick.setAttribute('y1', String(SUN_CENTER + Math.sin(angle) * inner));
    tick.setAttribute('x2', String(SUN_CENTER + Math.cos(angle) * SUN_HANDLE_R));
    tick.setAttribute('y2', String(SUN_CENTER + Math.sin(angle) * SUN_HANDLE_R));
    tick.setAttribute('class', hour % 6 === 0 ? 'sun-tick is-major' : 'sun-tick');
    sunTicks.append(tick);
    if (hour % 6 !== 0) continue;
    const label = document.createElementNS('http://www.w3.org/2000/svg', 'text');
    label.setAttribute('class', 'sun-label');
    label.setAttribute('x', String(SUN_CENTER + Math.cos(angle) * 38));
    label.setAttribute('y', String(SUN_CENTER + Math.sin(angle) * 38));
    label.textContent = String(hour);
    sunLabels.append(label);
  }
}

function smoothstep(edge0, edge1, value) {
  const t = Math.min(1, Math.max(0, (value - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function setSunHour(hour, immediate = false) {
  sunHour = ((hour % 24) + 24) % 24;
  if (activeStyle === 'blueprint') {
    const angle = hourAngle(sunHour);
    sunHandle.setAttribute('cx', String(SUN_CENTER + Math.cos(angle) * SUN_HANDLE_R));
    sunHandle.setAttribute('cy', String(SUN_CENTER + Math.sin(angle) * SUN_HANDLE_R));
    sunTime.textContent = padHour(sunHour);
    sunPhase.textContent = sunPhaseName(sunHour);
    sunDial.setAttribute('aria-valuenow', sunHour.toFixed(2));
    sunDial.setAttribute('aria-valuetext', `${padHour(sunHour)} ${sunPhaseName(sunHour)}`);
    requestRender();
    return;
  }
  const azimuth = (sunHour / 24) * Math.PI * 2;
  // Latitude-free sun path: rises at 06:00, peaks at 70 degrees at noon, sets
  // at 18:00 and keeps falling to -70 degrees after dark.
  const elevation = Math.sin((sunHour - 6) / 12 * Math.PI) * SUN_ELEVATION_MAX;
  const elevationDeg = (elevation * 180) / Math.PI;
  const cosEl = Math.cos(elevation);
  const x = SUN_DISTANCE * Math.sin(azimuth) * cosEl;
  const y = SUN_DISTANCE * Math.sin(elevation);
  const z = -SUN_DISTANCE * Math.cos(azimuth) * cosEl;
  keyLight.position.set(x, Math.max(y, SUN_DISTANCE * 0.03), z);
  fillLight.position.set(-x * 0.7, Math.max(y * 0.35, 80), -z * 0.7);

  // daylight spans civil twilight to full day; golden peaks as the disc
  // touches the horizon.
  const daylight = smoothstep(-6, 14, elevationDeg);
  const golden = smoothstep(-2, 1, elevationDeg) * (1 - smoothstep(6, 22, elevationDeg));

  paintSky(sunHour, azimuth);
  refreshSkyEnvironment(immediate);

  const sky = skyStopsAtHour(sunHour);
  scratchColor.copy(sky.sun).lerp(sky.zenith, 0.25);
  keyLight.color.copy(scratchColor);
  keyLight.intensity = 2.2 * smoothstep(-1.5, 26, elevationDeg) + 0.35 * golden;
  fillLight.color.copy(FILL_COLOR_NIGHT).lerp(FILL_COLOR_DAY, daylight);
  fillLight.intensity = 0.10 + 0.70 * daylight;
  hemiLight.color.copy(sky.zenith);
  hemiLight.groundColor.copy(skyGround);
  hemiLight.intensity = 0.34 + 0.54 * daylight;
  scene.environmentIntensity = 0.16 + 0.84 * daylight;
  renderer.toneMappingExposure = 0.50 + 0.36 * daylight;
  ground.material.color.copy(NIGHT_GROUND).lerp(DAY_GROUND, daylight);

  // Exported lamp panels brighten as the sky darkens; The Stack switches its
  // 64 office/apartment circuits independently along the 24-hour schedule.
  const lampBoost = 1 + 3.2 * (1 - daylight);
  for (const material of lampMaterials) {
    const stackIntensity = stackLampIntensity(material.name, sunHour, daylight);
    if (stackIntensity !== null) {
      material.emissiveIntensity = stackIntensity;
    } else {
      material.emissiveIntensity = material.userData.lampBase * lampBoost;
    }
  }

  const angle = hourAngle(sunHour);
  sunHandle.setAttribute('cx', String(SUN_CENTER + Math.cos(angle) * SUN_HANDLE_R));
  sunHandle.setAttribute('cy', String(SUN_CENTER + Math.sin(angle) * SUN_HANDLE_R));
  sunTime.textContent = padHour(sunHour);
  sunPhase.textContent = sunPhaseName(sunHour);
  sunDial.setAttribute('aria-valuenow', sunHour.toFixed(2));
  sunDial.setAttribute('aria-valuetext', `${padHour(sunHour)} ${sunPhaseName(sunHour)}`);
  requestRender();
}

function hourFromPointer(event) {
  const bounds = sunDial.querySelector('svg').getBoundingClientRect();
  const dx = event.clientX - (bounds.left + bounds.width / 2);
  const dy = event.clientY - (bounds.top + bounds.height / 2);
  const svgAngle = Math.atan2(dy, dx);
  return (12 + (svgAngle + Math.PI / 2) / (Math.PI * 2) * 24 + 24) % 24;
}

function bindSunDial() {
  drawSunDial();
  let dragging = false;
  sunDial.addEventListener('pointerdown', (event) => {
    event.preventDefault();
    event.stopPropagation();
    dragging = true;
    sunDial.classList.add('is-dragging');
    sunDial.setPointerCapture(event.pointerId);
    setSunHour(hourFromPointer(event));
  });
  sunDial.addEventListener('pointermove', (event) => {
    if (!dragging) return;
    event.preventDefault();
    setSunHour(hourFromPointer(event));
  });
  const stopDrag = (event) => {
    if (!dragging) return;
    dragging = false;
    sunDial.classList.remove('is-dragging');
    if (sunDial.hasPointerCapture(event.pointerId)) {
      sunDial.releasePointerCapture(event.pointerId);
    }
    // The throttled rebuild may have skipped the final position.
    refreshSkyEnvironment(true);
  };
  sunDial.addEventListener('pointerup', stopDrag);
  sunDial.addEventListener('pointercancel', stopDrag);
  sunDial.addEventListener('keydown', (event) => {
    const step = event.shiftKey ? 1 : 0.25;
    if (event.key === 'ArrowRight' || event.key === 'ArrowUp') {
      event.preventDefault();
      setSunHour(sunHour + step);
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') {
      event.preventDefault();
      setSunHour(sunHour - step);
    } else if (event.key === 'Home') {
      event.preventDefault();
      setSunHour(12);
    } else if (event.key === 'End') {
      event.preventDefault();
      setSunHour(0);
    }
  });
  setSunHour(sunHour);
}

styleButtons.forEach((button) => {
  button.addEventListener('click', () => applyRenderStyle(button.dataset.style));
});
detailButtons.forEach((button) => {
  button.addEventListener('click', () => {
    const nextDetail = button.dataset.detail;
    if (!nextDetail || nextDetail === activeDetail) return;
    activeDetail = nextDetail;
    loadModel(activeModelId, { preserveCamera: true });
  });
});
bindSunDial();
window.addEventListener('keydown', (event) => {
  if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) return;
  const key = event.key.toLowerCase();
  if (key === 'r') resetButton.click();
  if (key === 'c') toggleSectionCut();
  if (key === 'b') applyRenderStyle(activeStyle === 'blueprint' ? 'realistic' : 'blueprint');
  if (key === '1') applyView('overview');
  if (key === '2') applyView('garden');
  if (key === '3') applyView('base');
  if (key === '4') applyView('axon');
});

if (!getModelIdFromHash()) {
  history.replaceState(null, '', formatModelHash(activeModelId, models[activeModelId]));
}
window.addEventListener('hashchange', () => {
  const route = parseHashRoute();
  if (!route.id) return;
  const nextDetail = route.detail || (models[route.id]?.hiAsset ? activeDetail : 'optimized');
  if (route.id !== activeModelId || nextDetail !== activeDetail) {
    const sameModel = route.id === activeModelId;
    activeDetail = nextDetail;
    loadModel(route.id, { updateHash: false, preserveCamera: sameModel });
  }
});

renderModelList();
updateModelMeta(models[activeModelId]);
loadModel(activeModelId, { updateHash: false });

function resize() {
  const width = Math.max(1, viewer.clientWidth);
  const height = Math.max(1, viewer.clientHeight);
  perspCamera.aspect = width / height;
  perspCamera.updateProjectionMatrix();
  updateOrthoFrustum();
  renderer.setSize(width, height, false);
}
window.addEventListener('resize', () => {
  resize();
  requestRender();
});
resize();
requestRender();
