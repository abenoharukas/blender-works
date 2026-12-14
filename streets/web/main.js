// Playground: the street from the ThreeRT `the-stack2-day` study, with any of
// the blender-works models standing in it. Models are added from the palette,
// keep their real scale, and stay in the scene together.
// Also serves as the live interactive 3D viewport inside ComfyUI (`?embed=comfy`),
// receiving declarative `TownSpec` updates via `postMessage` (`bw:applyTownSpec`).
import * as THREE from 'three/webgpu';
import { pass, renderOutput } from 'three/tsl';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { buildStreet, disposeStreet, updateStreetCulling } from './street.js';
import { loadMetroConsists } from './metro-train.js';
import { createRoadTraffic } from './road-traffic.js';
import { tramLines } from './pcg-layers.js';
import {
  MODELS,
  PLOTS,
  getActiveTownSpec,
  groundHeightAt,
  promenadeCenterX,
  resolvePlotPosition,
  terrainHeightAt,
} from './models.js';
import {
  DEFAULT_TOWN_SPEC,
  normalizeTownSpec,
  geometrySignature,
  focalMmToVerticalFovDeg,
} from './town-spec.js';
import { createWalkController } from './walk.js';
import { createMeshFloorIndex } from './walk-surfaces.js';
import { createCinematicTour } from './cinematic-tour.js';
import {
  createAtmosphereSystem,
  classifyEmissiveMaterial,
  TIME_PRESETS,
  WEATHER_MODES,
  formatHour,
  phaseLabel,
} from './atmosphere.js';
import { createAnimeSharedUniforms, createAnimeStyleSystem } from './anime-style.js';

const urlParams = new URLSearchParams(window.location.search);
const isComfyEmbed = urlParams.get('embed') === 'comfy';
const isComfySource =
  isComfyEmbed ||
  urlParams.get('source') === 'comfy' ||
  window.location.pathname.startsWith('/bw-town/web/');
if (isComfyEmbed) {
  document.body.classList.add('is-comfy-embed');
}

// Fetch the latest ComfyUI-authored TownSpec once BEFORE building meshes so opening
// the standalone preview tab builds the exact target town in a single pass.
let initialComfySpec = null;
if (isComfySource) {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1500);
    const resp = await fetch('/bw-town/spec/latest', {
      cache: 'no-store',
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (resp.ok) {
      const data = await resp.json();
      if (data && data.spec && typeof data.spec === 'object') {
        initialComfySpec = normalizeTownSpec(data.spec);
      }
    }
  } catch {
    // Fall back to DEFAULT_TOWN_SPEC when served outside ComfyUI
  }
}

const viewer = document.querySelector('#viewer');
const status = document.querySelector('#status');
const palette = document.querySelector('#palette');
const placedList = document.querySelector('#placed');
const placedCount = document.querySelector('#placed-count');
const toast = document.querySelector('#toast');
const loadingCard = document.querySelector('#loading');
const viewButtons = [...document.querySelectorAll('[data-view]')];
const timeDialWrap = document.querySelector('#time-dial-wrap');
const timeDialSvg = document.querySelector('#time-dial-svg');
const timePhase = document.querySelector('#time-phase');
const timePlayBtn = document.querySelector('#time-play');
const timeSpeedBtn = document.querySelector('#time-speed');
const weatherIntensityEl = document.querySelector('#weather-intensity');
const weatherIntensityVal = document.querySelector('#weather-intensity-val');
const intensityRow = document.querySelector('.intensity-row');
const toggleAnimeEl = document.querySelector('#toggle-anime');
const toggleBloomEl = document.querySelector('#toggle-bloom');
const toggleFogEl = document.querySelector('#toggle-fog');
const toggleRainEl = document.querySelector('#toggle-rain');
const camPosEl = document.querySelector('#cam-pos');
const camDirEl = document.querySelector('#cam-dir');
const camAnglesEl = document.querySelector('#cam-angles');
const camFovEl = document.querySelector('#cam-fov');
const camModeEl = document.querySelector('#cam-mode');
const copyPyCmdBtn = document.querySelector('#copy-py-cmd');
const mainPanelEl = document.querySelector('#main-panel');
const panelToggleBtn = document.querySelector('#panel-toggle');
const envPanelEl = document.querySelector('#env-panel');
const envToggleBtn = document.querySelector('#env-toggle');

// ------------------------------------------------------------------ renderer (WebGPU + WebGL 2 fallback)
const renderer = new THREE.WebGPURenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.55;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
await renderer.init();
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));

// Three.js r180 WebGPUBackend.copyFramebufferToTexture records copyTextureToTexture
// into the unsubmitted frame encoder and then immediately submits generateMipmaps
// on a separate command encoder, leaving Mip 1+ stuck on the previous frame.
// Transmissive glass (e.g. The Stack's curtain wall) samples bicubic mip levels
// (roughness clamped to >=0.0525 -> lod ~0.6), blending Frame N (Mip 0) with
// Frame N-1 (Mip 1) as camera-shake ghosting whenever the view changes.
// Flush the copy encoder BEFORE generating mipmaps so all mip levels match Frame N.
if (renderer.backend?.isWebGPUBackend && renderer.backend.textureUtils) {
  const backend = renderer.backend;
  const origCopy = backend.copyFramebufferToTexture.bind(backend);
  backend.copyFramebufferToTexture = function (texture, renderContext, rectangle) {
    const renderContextData = this.get(renderContext);
    if (!texture.generateMipmaps || !renderContextData?.currentPass) {
      return origCopy(texture, renderContext, rectangle);
    }

    let sourceGPU = null;
    if (renderContext.renderTarget) {
      sourceGPU = texture.isDepthTexture
        ? this.get(renderContext.depthTexture).texture
        : this.get(renderContext.textures[0]).texture;
    } else {
      sourceGPU = texture.isDepthTexture
        ? this.textureUtils.getDepthBuffer(renderContext.depth, renderContext.stencil)
        : this.context.getCurrentTexture();
    }
    const destinationGPU = this.get(texture).texture;
    if (!sourceGPU || !destinationGPU || sourceGPU.format !== destinationGPU.format) {
      return origCopy(texture, renderContext, rectangle);
    }

    renderContextData.currentPass.end();
    renderContextData.encoder.copyTextureToTexture(
      { texture: sourceGPU, origin: [rectangle.x, rectangle.y, 0] },
      { texture: destinationGPU },
      [rectangle.z, rectangle.w],
    );
    this.device.queue.submit([renderContextData.encoder.finish()]);
    this.textureUtils.generateMipmaps(texture);

    const newEncoder = this.device.createCommandEncoder({
      label: `renderContext_${renderContext.id}_postCopy`,
    });
    renderContextData.encoder = newEncoder;
    const { descriptor } = renderContextData;
    for (let i = 0; i < descriptor.colorAttachments.length; i++) {
      descriptor.colorAttachments[i].loadOp = 'load';
    }
    if (renderContext.depth && descriptor.depthStencilAttachment) {
      descriptor.depthStencilAttachment.depthLoadOp = 'load';
    }
    if (renderContext.stencil && descriptor.depthStencilAttachment) {
      descriptor.depthStencilAttachment.stencilLoadOp = 'load';
    }
    renderContextData.currentPass = newEncoder.beginRenderPass(descriptor);
    renderContextData.currentSets = { attributes: {}, bindingGroups: [], pipeline: null, index: null };
    if (renderContext.viewport) {
      this.updateViewport(renderContext);
    }
    if (renderContext.scissor) {
      const { x, y, width, height } = renderContext.scissorValue;
      renderContextData.currentPass.setScissorRect(x, y, width, height);
    }
  };
}

viewer.appendChild(renderer.domElement);

const scene = new THREE.Scene();

// Tighter near/far keeps ~5 cm facade-frame steps well above 24-bit depth
// quantization across street (350 m) and overview (900 m) viewing distances.
const DEFAULT_FOV_DEG = 52;
const camera = new THREE.PerspectiveCamera(DEFAULT_FOV_DEG, 1, 1.5, 24000);

// Subtle HDR light-only bloom (high threshold so only emissive lamps/fixtures glow softly).
// Manual outputColorTransform lets PostProcessing switch cleanly between Realistic ACES+Bloom
// and the 4-stage 80s Gouache + Cel-Anime Rostrum Stand & Film Halation pipeline.
const postProcessing = new THREE.PostProcessing(renderer);
postProcessing.outputColorTransform = false;
const scenePass = pass(scene, camera);
const scenePassColor = scenePass.getTextureNode('output');
const bloomPass = bloom(scenePassColor, 0.15, 0.35, 1.15);
bloomPass.smoothWidth.value = 0.25;
const realisticOutputNode = renderOutput(
  scenePassColor.add(bloomPass),
  THREE.ACESFilmicToneMapping,
  THREE.SRGBColorSpace,
);
postProcessing.outputNode = realisticOutputNode;

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.07;
controls.minDistance = 4;
controls.maxDistance = 2600;

// ------------------------------------------------------------------ walk mode
const walkToggleBtn = document.querySelector('#walk-toggle');
const walkHud = document.querySelector('#walk-hud');

function surfaceHeightAt(x, z, currentFeetY = null, stepUp = 1.25) {
  let y = groundHeightAt(x, z, currentFeetY, stepUp);
  const idx = streetGroup?.userData?.surfaceIndex;
  if (idx) {
    const sy = idx.sampleHeight(x, z, currentFeetY, reservedPlots, stepUp);
    if (sy > y) y = sy;
  }
  for (let i = 0; i < placed.length; i++) {
    const entry = placed[i];
    if (!entry || entry.hidden || !entry._floorIndex) continue;
    const hy = entry._floorIndex.sampleHeight(x, z, currentFeetY, stepUp);
    if (hy > y) y = hy;
  }
  return y;
}

const walk = createWalkController({
  camera,
  controls,
  domElement: renderer.domElement,
  groundHeightAt: surfaceHeightAt,
  onChange: (active) => {
    walkToggleBtn.classList.toggle('is-active', active);
    walkHud.classList.toggle('is-visible', active);
    if (active) {
      // Enter mid-flight and the half-finished camera tween would drag the eye
      // back out of the walk as soon as it ends.
      tween = null;
    }
  },
});

walkToggleBtn.addEventListener('click', () => walk.toggle());

// ------------------------------------------------------------------ the street
let streetGroup = buildStreet(scene, initialComfySpec ? { spec: initialComfySpec } : {});
let currentGeomSig = geometrySignature(getActiveTownSpec());
let currentCamSig = '';

// ------------------------------------------------------------------ views
function resolvePresetView(name) {
  if (name === 'street') {
    const z = Math.min(556, getActiveTownSpec().roads.promenadeTo - 24);
    const x = promenadeCenterX(z) + 3.2;
    const y = terrainHeightAt(x, z) + 2.45;
    // Preserve exact default street look when parameters match baseline
    if (Math.abs(z - 556) < 0.01 && Math.abs(terrainHeightAt(14.2, 556) - 48.7) < 0.5) {
      return {
        position: new THREE.Vector3(14.2, 51.15, 556),
        target: new THREE.Vector3(0, 112, 60),
      };
    }
    return {
      position: new THREE.Vector3(x, y, z),
      target: new THREE.Vector3(0, 112, 60),
    };
  }
  if (name === 'shotengai') {
    const z = Math.min(448, getActiveTownSpec().roads.promenadeTo - 48);
    if (Math.abs(z - 448) < 0.01 && Math.abs(terrainHeightAt(15.4, 448) - 34.4) < 1.5) {
      return {
        position: new THREE.Vector3(15.4, 38.6, 448),
        target: new THREE.Vector3(-3.2, 26.5, 340),
      };
    }
    const x = promenadeCenterX(z) + 2.2;
    const tz = Math.max(180, z - 108);
    const tx = promenadeCenterX(tz);
    return {
      position: new THREE.Vector3(x, terrainHeightAt(x, z) + 4.2, z),
      target: new THREE.Vector3(tx, terrainHeightAt(tx, tz) + 3.2, tz),
    };
  }
  if (name === 'mall') {
    return {
      position: new THREE.Vector3(2.0, 26.8, 76.5),
      target: new THREE.Vector3(-4.0, Math.max(12.0, terrainHeightAt(-4.0, 420.0) + 5.5), 420.0),
    };
  }
  return {
    position: new THREE.Vector3(580, 425, 820),
    target: new THREE.Vector3(0, 92, -140),
  };
}

let tween = null;
function flyTo(position, target, duration = 950) {
  // A library view or a framed model overrides the walk: hand control back.
  walk.exit();
  if (duration <= 0) {
    tween = null;
    camera.position.copy(position);
    controls.target.copy(target);
    controls.update();
    walk.enter({ lock: false, preserveHeight: true });
    return;
  }
  tween = {
    fromPosition: camera.position.clone(),
    fromTarget: controls.target.clone(),
    toPosition: position.clone(),
    toTarget: target.clone(),
    started: performance.now(),
    duration,
  };
}
function applyView(name, { duration = 950 } = {}) {
  if (!['street', 'shotengai', 'mall', 'overview'].includes(name)) return;
  const view = resolvePresetView(name);
  viewButtons.forEach((button) => button.classList.toggle('is-active', button.dataset.view === name));
  flyTo(view.position, view.target, duration);
}

// ------------------------------------------------------------------ models & atmosphere
const loader = new GLTFLoader();
loader.setMeshoptDecoder(MeshoptDecoder);
loader.setRequestHeader({ 'Cache-Control': 'no-cache', Pragma: 'no-cache' });

const assetCache = new Map();
const placed = [];
const reservedPlots = new Set();
function syncPlotFillers() {
  const fillers = streetGroup?.userData?.plotFillers;
  if (!fillers) return;
  for (const [plotIdx, fillerGroup] of fillers.entries()) {
    fillerGroup.visible = !reservedPlots.has(plotIdx);
  }
}
const animeUniforms = createAnimeSharedUniforms();
const atmosphere = createAtmosphereSystem({
  scene,
  renderer,
  camera,
  controls,
  placed,
  animeUniforms,
});
const animeStyle = createAnimeStyleSystem({
  scene,
  camera,
  scenePassColor,
  placed,
  sharedUniforms: animeUniforms,
});
atmosphere.registerStreetMaterials(streetGroup.userData.mats);
atmosphere.registerLampSpots(streetGroup.userData.lampSpots);
animeStyle.registerStreetGroup(streetGroup);
syncPlotFillers();
window.__playground = { THREE, scene, camera, controls, renderer, placed, atmosphere, animeStyle, metroTrain: null, roadTraffic: null };

// 5500 series metro sets for the elevated line, from the model file extracted in
// `streets/vehicles_raw/train13r/` (18.5 m cars, 3 cars = 55.9 m, fits the 56 m
// platform; they carry the pantograph the overhead wire needs). Placement comes
// from the line `pcg-layers.js` actually built (`tramLines`), one set per track,
// and is redone whenever the street is rebuilt — a spec that moves the viaduct
// takes the trains with it. Hide with `__playground.metroTrain.visible = false`.
let metroTrain = null;
let metroToken = 0;

async function syncMetroTrain() {
  const token = ++metroToken;
  const line = [...tramLines.values()][0];
  const previous = metroTrain;
  metroTrain = null;
  previous?.removeFromParent();
  window.__playground.metroTrain = null;
  if (!line) return; // this spec has no elevated line

  try {
    const group = await loadMetroConsists({ line, count: 3 });
    if (token !== metroToken) return; // a newer rebuild superseded this one
    scene.add(group);
    metroTrain = group;
    window.__playground.metroTrain = group;
  } catch (err) {
    console.warn('[metro] could not place the 5500 series sets', err);
  }
}

let roadTraffic = null;
let roadTrafficToken = 0;

async function syncRoadTraffic() {
  const token = ++roadTrafficToken;
  const previous = roadTraffic;
  roadTraffic = null;
  if (previous) {
    previous.group.removeFromParent();
    previous.dispose();
  }
  window.__playground.roadTraffic = null;

  try {
    const traffic = await createRoadTraffic({
      mats: streetGroup?.userData?.mats,
      spec: getActiveTownSpec(),
    });
    if (token !== roadTrafficToken) {
      traffic.dispose();
      return;
    }
    scene.add(traffic.group);
    roadTraffic = traffic;
    window.__playground.roadTraffic = traffic;
    markDirty(2);
  } catch (err) {
    console.warn('[road-traffic] could not initialize moving vehicles', err);
  }
}

syncMetroTrain();
syncRoadTraffic();
let nextTicket = 1;
let loadDepth = 0;

function setStatus(text) {
  status.textContent = text;
}

function showToast(text) {
  toast.textContent = text;
  toast.classList.add('is-visible');
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => toast.classList.remove('is-visible'), 2600);
}

function loadAsset(config) {
  if (!assetCache.has(config.id)) {
    const promise = new Promise((resolve, reject) => {
      loader.load(
        config.asset,
        (gltf) => resolve(gltf.scene),
        (event) => {
          if (!event.total) return;
          setStatus(`${config.label} ${Math.round((event.loaded / event.total) * 100)}%`);
        },
        reject,
      );
    });
    assetCache.set(config.id, promise);
  }
  return assetCache.get(config.id);
}

function firstFreePlot() {
  return PLOTS.findIndex((_, index) => !reservedPlots.has(index));
}

function plotName(index) {
  const row = 'ABC'[Math.floor(index / 3)] ?? 'A';
  return `${row}${(index % 3) + 1}`;
}

function frameEntry(entry) {
  // Precise bounds: the models' merged meshes carry rotated transforms, and a
  // non-precise Box3 inflates their axis-aligned box badly.
  const box = new THREE.Box3().setFromObject(entry.group, true);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  const maxSize = Math.max(size.x, size.y, size.z);
  const distance = (maxSize / 2 / Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))) * 1.42;
  // Frame from street/podium eye level rather than 220+ m up: ceiling light
  // fixtures sit underneath opaque floor slabs, so a low architectural angle
  // reads every lit storey from the retail podium to the crown (matching
  // model_viewer's facade elevation).
  const offset = new THREE.Vector3(0.32, 0, 1).normalize().multiplyScalar(distance);
  const position = new THREE.Vector3(
    center.x + offset.x,
    Math.max(box.min.y + Math.min(size.y * 0.03, 9), 6),
    center.z + offset.z,
  );
  flyTo(position, center);
}

async function addModel(id, { focus = true, plotIndex = null, yawRad = null } = {}) {
  const config = MODELS.find((model) => model.id === id);
  if (!config) return null;
  let targetPlot = plotIndex;
  if (targetPlot === null || targetPlot === undefined) {
    targetPlot = firstFreePlot();
  }
  if (targetPlot < 0 || targetPlot >= PLOTS.length) {
    showToast('All nine plots are taken — remove a model first.');
    return null;
  }
  if (reservedPlots.has(targetPlot)) {
    const existing = placed.find((e) => e.plot === targetPlot);
    if (existing) removeEntry(existing, { silent: true });
    else reservedPlots.delete(targetPlot);
  }
  reservedPlots.add(targetPlot);
  syncPlotFillers();

  loadDepth += 1;
  loadingCard.classList.remove('is-hidden');
  loadingCard.querySelector('span:last-child').textContent = `Loading ${config.label}`;
  setStatus(`Loading ${config.label}`);

  try {
    const source = await loadAsset(config);
    const root = source.clone(true);

    // Every study is authored with the ground at its own origin (the house
    // convention). Do not lift by the bounding box: two of the web exports
    // carry a merged mesh with stray geometry far below the origin, and
    // grounding on the lowest vertex sends the whole building into the air.
    root.position.set(0, 0, 0);

    const group = new THREE.Group();
    group.name = `${config.id}_${nextTicket}`;
    group.rotation.y = yawRad ?? config.yaw ?? 0;
    group.add(root);

    const plot = PLOTS[targetPlot];
    const pos = resolvePlotPosition(plot, config, group.rotation.y);
    group.position.set(pos.x, groundHeightAt(plot.x, plot.z), pos.z);
    group.updateMatrixWorld(true);

    root.traverse((object) => {
      if (!object.isMesh) return;
      const mats = Array.isArray(object.material) ? object.material : [object.material];
      const isGlassOrLamp = mats.some(
        (m) =>
          m &&
          ((m.transmission ?? 0) > 0 ||
            m.transparent ||
            (m.emissiveIntensity ?? 0) > 1 ||
            Boolean(classifyEmissiveMaterial(m.name || ''))),
      );
      const isInteriorSlab =
        /slab/i.test(object.name) ||
        mats.some((m) => m && /slab/i.test(m.name));
      const skipShadow = isGlassOrLamp || isInteriorSlab;
      object.castShadow = !skipShadow;
      object.receiveShadow = !skipShadow;
    });

    const entry = {
      ticket: nextTicket++,
      id: config.id,
      label: config.label,
      group,
      plot: targetPlot,
      hidden: false,
      _floorIndex: createMeshFloorIndex(group, { minWorldY: group.position.y - 1.0 }),
    };
    scene.add(group);
    placed.push(entry);
    atmosphere.applyAtmosphere();
    renderPlaced();
    renderPalette();
    atmosphere.requestShadowUpdate();
    setStatus(`${config.label} placed at ${plotName(targetPlot)}`);
    if (focus) frameEntry(entry);
    return entry;
  } catch (error) {
    console.error(`${config.label} failed to load`, error);
    reservedPlots.delete(targetPlot);
    syncPlotFillers();
    setStatus(`${config.label} could not be loaded`);
    showToast(`Could not load ${config.label}. Check the asset path.`);
    return null;
  } finally {
    loadDepth -= 1;
    if (loadDepth === 0) loadingCard.classList.add('is-hidden');
  }
}

function removeEntry(entry, { silent = false } = {}) {
  scene.remove(entry.group);
  const index = placed.indexOf(entry);
  if (index >= 0) placed.splice(index, 1);
  reservedPlots.delete(entry.plot);
  syncPlotFillers();
  renderPlaced();
  renderPalette();
  atmosphere.requestShadowUpdate();
  if (!silent) setStatus(`${entry.label} removed`);
}

function clearAll() {
  for (const entry of [...placed]) removeEntry(entry, { silent: true });
  setStatus('Scene cleared');
  showToast('Scene cleared.');
}

// ------------------------------------------------------------------ ComfyUI / Declarative TownSpec Hot-Swap
let _specBusy = false;
let _pendingSpecTask = null;

function updateCameraProjectionFromSpec(spec) {
  const aspect = Math.max(0.1, viewer.clientWidth / Math.max(1, viewer.clientHeight));
  const nextFov = spec.camera.usePhysicalLens
    ? focalMmToVerticalFovDeg(spec.camera.focalMm, aspect)
    : DEFAULT_FOV_DEG;
  if (Math.abs(camera.fov - nextFov) > 0.02 || Math.abs(camera.aspect - aspect) > 1e-4) {
    camera.aspect = aspect;
    camera.fov = nextFov;
    camera.updateProjectionMatrix();
  }
}

async function _runApplyTownSpec(rawSpec, { animateCamera = false, forceRebuild = false } = {}) {
  const spec = normalizeTownSpec(rawSpec);
  const nextGeomSig = geometrySignature(spec);
  let rebuiltGeometry = false;

  // 1. Rebuild procedural town meshes ONLY if terrain/roads/commercial/residential changed
  if (forceRebuild || nextGeomSig !== currentGeomSig) {
    const t0 = performance.now();
    disposeStreet(scene, streetGroup);
    streetGroup = buildStreet(scene, { spec });
    currentGeomSig = nextGeomSig;
    atmosphere.registerStreetMaterials(streetGroup.userData.mats);
    atmosphere.registerLampSpots(streetGroup.userData.lampSpots);
    animeStyle.registerStreetGroup(streetGroup);
    syncPlotFillers();
    syncMetroTrain();
    syncRoadTraffic();
    rebuiltGeometry = true;

    // Re-ground existing placed buildings cleanly
    for (const entry of placed) {
      const plot = PLOTS[entry.plot];
      const cfg = MODELS.find((m) => m.id === entry.id);
      if (plot) {
        const pos = resolvePlotPosition(plot, cfg, entry.group.rotation.y);
        entry.group.position.set(pos.x, groundHeightAt(plot.x, plot.z), pos.z);
        entry.group.updateMatrixWorld(true);
        entry._occluderBoxes = null;
        entry._floorIndex = createMeshFloorIndex(entry.group, { minWorldY: entry.group.position.y - 1.0 });
      }
    }
    setStatus(`${spec.name} rebuilt in ${Math.round(performance.now() - t0)} ms`);
  }

  // 2. Reconcile hero plot placements (diff without reloading unchanged models!)
  const desiredByPlot = new Map();
  for (const p of spec.plots.placements) {
    desiredByPlot.set(p.plot, p);
  }
  for (const entry of [...placed]) {
    const want = desiredByPlot.get(entry.plot);
    if (!want || want.model !== entry.id) {
      removeEntry(entry, { silent: true });
    } else {
      const yawRad = THREE.MathUtils.degToRad(want.yawDeg);
      if (Math.abs(entry.group.rotation.y - yawRad) > 1e-4) {
        entry.group.rotation.y = yawRad;
        const plot = PLOTS[entry.plot];
        const cfg = MODELS.find((m) => m.id === entry.id);
        if (plot) {
          const pos = resolvePlotPosition(plot, cfg, yawRad);
          entry.group.position.set(pos.x, groundHeightAt(plot.x, plot.z), pos.z);
        }
        entry.group.updateMatrixWorld(true);
        entry._floorIndex = createMeshFloorIndex(entry.group, { minWorldY: entry.group.position.y - 1.0 });
        atmosphere.requestShadowUpdate();
      }
    }
  }
  for (const [plotIdx, want] of desiredByPlot.entries()) {
    if (!placed.some((e) => e.plot === plotIdx && e.id === want.model)) {
      await addModel(want.model, {
        focus: false,
        plotIndex: plotIdx,
        yawRad: THREE.MathUtils.degToRad(want.yawDeg),
      });
    }
  }

  // 3. Synchronize Atmosphere & Weather
  atmosphere.state.hour = spec.atmosphere.hour;
  atmosphere.state.weather = spec.atmosphere.weather;
  atmosphere.state.intensity = spec.atmosphere.intensity;
  atmosphere.state.playing = spec.atmosphere.playing;
  atmosphere.state.speed = spec.atmosphere.speed;
  atmosphere.applyAtmosphere({ forceEnv: true });
  syncEnvUI();
  atmosphere.requestShadowUpdate();

  // 4. Synchronize Lens & Camera View (only snap camera when camera node params actually changed)
  updateCameraProjectionFromSpec(spec);
  const nextCamSig = JSON.stringify(spec.camera);
  if (nextCamSig !== currentCamSig) {
    currentCamSig = nextCamSig;
    if (spec.camera.preset === 'custom' && spec.camera.position && spec.camera.target) {
      viewButtons.forEach((btn) => btn.classList.remove('is-active'));
      flyTo(
        new THREE.Vector3(...spec.camera.position),
        new THREE.Vector3(...spec.camera.target),
        animateCamera ? 550 : 0,
      );
    } else if (spec.camera.preset !== 'custom') {
      applyView(spec.camera.preset, { duration: animateCamera ? 550 : 0 });
    }
  }

  if (!rebuiltGeometry) {
    setStatus(`Synced · ${spec.name}`);
  }
  return { rebuiltGeometry, spec };
}

export function applyTownSpec(rawSpec, options = {}) {
  return new Promise((resolve) => {
    // Coalesce rapid updates: supersede any waiting spec so rebuilds never pile up.
    if (_pendingSpecTask) {
      _pendingSpecTask.resolve({ skipped: true, rebuiltGeometry: false, spec: null });
    }
    _pendingSpecTask = { rawSpec, options, resolve };
    if (_specBusy) return;
    _specBusy = true;
    (async () => {
      while (_pendingSpecTask) {
        const task = _pendingSpecTask;
        _pendingSpecTask = null;
        try {
          const result = await _runApplyTownSpec(task.rawSpec, task.options);
          task.resolve(result);
        } catch (err) {
          console.error('[TownSpec] Failed to apply spec:', err);
          task.resolve({ error: String(err), rebuiltGeometry: false, spec: null });
        }
      }
      _specBusy = false;
    })();
  });
}

// ------------------------------------------------------------------ panel
function renderPalette() {
  const counts = new Map();
  for (const entry of placed) counts.set(entry.id, (counts.get(entry.id) ?? 0) + 1);
  palette.innerHTML = MODELS.map((model) => `
    <button class="palette-button" data-model="${model.id}">
      <span class="palette-index">${String(MODELS.indexOf(model) + 1).padStart(2, '0')}</span>
      <span class="palette-name">${model.label}<small>${model.meta}</small></span>
      <span class="palette-action">${counts.get(model.id) ? `+ again` : '+ add'}</span>
    </button>
  `).join('');
}

function renderPlaced() {
  placedCount.textContent = `${placed.length} / ${PLOTS.length}`;
  if (!placed.length) {
    placedList.innerHTML = '<p class="empty">No model yet. Add one from the palette — the street stays the same.</p>';
    return;
  }
  placedList.innerHTML = placed.map((entry) => `
    <div class="placed-row${entry.hidden ? ' is-hidden' : ''}" data-ticket="${entry.ticket}">
      <button class="placed-focus" data-act="focus">
        <span class="placed-ticket">${String(entry.ticket).padStart(2, '0')}</span>
        <span class="placed-name">${entry.label}<small>plot ${plotName(entry.plot)}</small></span>
      </button>
      <button class="placed-icon" data-act="hide" title="${entry.hidden ? 'Show' : 'Hide'}">${entry.hidden ? '○' : '●'}</button>
      <button class="placed-icon" data-act="remove" title="Remove">×</button>
    </div>
  `).join('');
}

palette.addEventListener('click', (event) => {
  const button = event.target.closest('[data-model]');
  if (button) addModel(button.dataset.model);
});

placedList.addEventListener('click', (event) => {
  const row = event.target.closest('[data-ticket]');
  if (!row) return;
  const entry = placed.find((item) => String(item.ticket) === row.dataset.ticket);
  if (!entry) return;
  const action = event.target.closest('[data-act]')?.dataset.act;
  if (action === 'remove') {
    removeEntry(entry);
  } else if (action === 'hide') {
    entry.hidden = !entry.hidden;
    entry.group.visible = !entry.hidden;
    renderPlaced();
    atmosphere.requestShadowUpdate();
  } else {
    frameEntry(entry);
  }
});

document.querySelector('#clear-scene').addEventListener('click', clearAll);
viewButtons.forEach((button) => button.addEventListener('click', () => applyView(button.dataset.view)));

window.addEventListener('keydown', (event) => {
  if (event.target instanceof HTMLInputElement) return;
  if (event.metaKey || event.ctrlKey || event.altKey) return;
  const key = event.key.toLowerCase();
  if (key === 'f') {
    walk.toggle();
    return;
  }
  const index = Number(event.key);
  if (index >= 1 && index <= MODELS.length) addModel(MODELS[index - 1].id);
  if (key === 'm') applyView('shotengai');
  if (key === 'h') applyView('mall');
  if (key === 'o') applyView('overview');
  if (key === 'p') togglePlay();
  if (key === 'c') setAnimeMode(!animeStyle.isEnabled(), { announce: true });
  if (event.key === '[') {
    atmosphere.setTime(atmosphere.state.hour - 1);
    syncEnvUI();
  }
  if (event.key === ']') {
    atmosphere.setTime(atmosphere.state.hour + 1);
    syncEnvUI();
  }
});

// ------------------------------------------------------------------ environment UI (24h Clock Dial)
const SPEEDS = [1, 4, 12];
let speedIdx = 0;
let bloomEnabled = true;
let fogEnabled = true;

const DIAL_CX = 120;
const DIAL_CY = 120;
const DIAL_RING_R = 104;
const DIAL_SEGMENTS = [
  { from: 20.0, to: 24.0, color: '#243c6e' }, // Night
  { from: 0.0, to: 5.0, color: '#243c6e' },   // Night
  { from: 5.0, to: 7.25, color: '#f08c4b' },  // Dawn / 朝霞
  { from: 7.25, to: 16.75, color: '#58aaf7' },// Day / 白天
  { from: 16.75, to: 18.25, color: '#f59638' },// Sunset / 傍晚
  { from: 18.25, to: 20.0, color: '#396bd8' },// Blue Hour / 蓝调
];

let dialHandGroup = null;
let dialKnobEl = null;
let dialCenterTimeEl = null;
let dialCenterPhaseEl = null;
let dialPresetDots = [];

function hourToDialRad(hour) {
  return (((hour % 24) + 24) % 24 / 24) * Math.PI * 2 - Math.PI / 2;
}

function dialArcPath(fromHour, toHour, radius) {
  const a0 = hourToDialRad(fromHour);
  const a1 = hourToDialRad(toHour);
  const x0 = DIAL_CX + Math.cos(a0) * radius;
  const y0 = DIAL_CY + Math.sin(a0) * radius;
  const x1 = DIAL_CX + Math.cos(a1) * radius;
  const y1 = DIAL_CY + Math.sin(a1) * radius;
  const span = ((toHour - fromHour) + 24) % 24;
  const largeArc = span > 12 ? 1 : 0;
  return `M ${x0.toFixed(2)} ${y0.toFixed(2)} A ${radius} ${radius} 0 ${largeArc} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`;
}

function shortPhaseZh(hour) {
  const full = phaseLabel(hour);
  const parts = full.split('·');
  return (parts[1] || full).trim();
}

function initTimeDial() {
  const ns = 'http://www.w3.org/2000/svg';
  const el = (tag, attrs = {}) => {
    const node = document.createElementNS(ns, tag);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
    return node;
  };
  timeDialSvg.innerHTML = '';

  // Outer dark glass bezel & dial face
  timeDialSvg.appendChild(el('circle', {
    cx: DIAL_CX, cy: DIAL_CY, r: 114,
    fill: 'rgba(10, 13, 14, 0.92)',
    stroke: 'rgba(233, 237, 226, 0.12)',
    'stroke-width': 1,
  }));
  timeDialSvg.appendChild(el('circle', {
    cx: DIAL_CX, cy: DIAL_CY, r: DIAL_RING_R,
    fill: 'none',
    stroke: 'rgba(255, 255, 255, 0.08)',
    'stroke-width': 8,
  }));

  // Colored 24-hour phase segments
  for (const seg of DIAL_SEGMENTS) {
    timeDialSvg.appendChild(el('path', {
      d: dialArcPath(seg.from, seg.to, DIAL_RING_R),
      fill: 'none',
      stroke: seg.color,
      'stroke-width': 8,
      'stroke-linecap': 'butt',
    }));
  }

  // Hourly ticks & minor dots
  for (let h = 0; h < 24; h++) {
    const a = hourToDialRad(h);
    const cos = Math.cos(a);
    const sin = Math.sin(a);
    if (h % 6 === 0) {
      timeDialSvg.appendChild(el('line', {
        x1: (DIAL_CX + cos * 88).toFixed(2),
        y1: (DIAL_CY + sin * 88).toFixed(2),
        x2: (DIAL_CX + cos * 96).toFixed(2),
        y2: (DIAL_CY + sin * 96).toFixed(2),
        stroke: 'rgba(240, 244, 238, 0.92)',
        'stroke-width': 2.2,
      }));
    } else if (h % 3 === 0) {
      timeDialSvg.appendChild(el('line', {
        x1: (DIAL_CX + cos * 90).toFixed(2),
        y1: (DIAL_CY + sin * 90).toFixed(2),
        x2: (DIAL_CX + cos * 96).toFixed(2),
        y2: (DIAL_CY + sin * 96).toFixed(2),
        stroke: 'rgba(233, 237, 226, 0.72)',
        'stroke-width': 1.8,
      }));
    } else {
      timeDialSvg.appendChild(el('circle', {
        cx: (DIAL_CX + cos * 93).toFixed(2),
        cy: (DIAL_CY + sin * 93).toFixed(2),
        r: 1.1,
        fill: 'rgba(233, 237, 226, 0.32)',
      }));
    }
  }

  // Cardinal 24h labels
  const cardinals = [
    { text: '00:00', x: DIAL_CX, y: 46 },
    { text: '06:00', x: 185, y: DIAL_CY },
    { text: '12:00', x: DIAL_CX, y: 194 },
    { text: '18:00', x: 55, y: DIAL_CY },
  ];
  for (const c of cardinals) {
    const t = el('text', { x: c.x, y: c.y, class: 'dial-label' });
    t.textContent = c.text;
    timeDialSvg.appendChild(t);
  }

  // Clickable preset dots on the outer ring
  dialPresetDots = TIME_PRESETS.map((p) => {
    const a = hourToDialRad(p.hour);
    const cx = DIAL_CX + Math.cos(a) * DIAL_RING_R;
    const cy = DIAL_CY + Math.sin(a) * DIAL_RING_R;
    const dot = el('circle', {
      cx: cx.toFixed(2),
      cy: cy.toFixed(2),
      r: 4.6,
      fill: '#89949c',
      class: 'dial-preset-dot',
      'data-hour': p.hour,
    });
    const title = el('title');
    title.textContent = `${p.zh} · ${formatHour(p.hour)}`;
    dot.appendChild(title);
    timeDialSvg.appendChild(dot);
    return { el: dot, hour: p.hour };
  });

  // Center digital readout
  dialCenterTimeEl = el('text', { x: DIAL_CX, y: DIAL_CY - 8, class: 'dial-center-time' });
  dialCenterTimeEl.textContent = '22:30';
  timeDialSvg.appendChild(dialCenterTimeEl);

  dialCenterPhaseEl = el('text', { x: DIAL_CX, y: DIAL_CY + 16, class: 'dial-center-phase' });
  dialCenterPhaseEl.textContent = '夜晚';
  timeDialSvg.appendChild(dialCenterPhaseEl);

  // Tapered acid-lime hand rotating around center (pointing up at 00:00)
  dialHandGroup = el('g', { transform: `rotate(0 ${DIAL_CX} ${DIAL_CY})` });
  dialHandGroup.appendChild(el('polygon', {
    points: `${DIAL_CX - 3},${DIAL_CY} ${DIAL_CX + 3},${DIAL_CY} ${DIAL_CX},${DIAL_CY - 88}`,
    fill: '#c8f36b',
    opacity: '0.94',
  }));
  dialHandGroup.appendChild(el('circle', {
    cx: DIAL_CX, cy: DIAL_CY, r: 5.5,
    fill: '#c8f36b',
  }));
  timeDialSvg.appendChild(dialHandGroup);

  // Active handle dot riding on the colored ring
  dialKnobEl = el('circle', {
    cx: DIAL_CX, cy: DIAL_CY - DIAL_RING_R, r: 5.2,
    fill: '#c8f36b',
    stroke: '#10140f',
    'stroke-width': 1.5,
    style: 'pointer-events:none',
  });
  timeDialSvg.appendChild(dialKnobEl);
}

function updateTimeDial(hour) {
  const h = ((hour % 24) + 24) % 24;
  const deg = (h / 24) * 360;
  const rad = hourToDialRad(h);
  const timeStr = formatHour(h);
  const zh = shortPhaseZh(h);

  timePhase.textContent = `${timeStr} · ${zh}`;
  timeDialWrap.setAttribute('aria-valuenow', h.toFixed(2));
  if (dialCenterTimeEl) dialCenterTimeEl.textContent = timeStr;
  if (dialCenterPhaseEl) dialCenterPhaseEl.textContent = zh;
  if (dialHandGroup) {
    dialHandGroup.setAttribute('transform', `rotate(${deg.toFixed(2)} ${DIAL_CX} ${DIAL_CY})`);
  }
  if (dialKnobEl) {
    dialKnobEl.setAttribute('cx', (DIAL_CX + Math.cos(rad) * DIAL_RING_R).toFixed(2));
    dialKnobEl.setAttribute('cy', (DIAL_CY + Math.sin(rad) * DIAL_RING_R).toFixed(2));
  }
  for (const item of dialPresetDots) {
    const diff = Math.min(Math.abs(h - item.hour), 24 - Math.abs(h - item.hour));
    const active = diff < 0.35;
    item.el.setAttribute('fill', active ? '#c8f36b' : '#89949c');
  }
}

function pointerToDialHour(event) {
  const rect = timeDialWrap.getBoundingClientRect();
  const dx = event.clientX - (rect.left + rect.width * 0.5);
  const dy = event.clientY - (rect.top + rect.height * 0.5);
  let angle = Math.atan2(dy, dx) + Math.PI / 2;
  if (angle < 0) angle += Math.PI * 2;
  const rawHour = (angle / (Math.PI * 2)) * 24;
  return Math.round(rawHour * 12) / 12; // 5-minute smooth increments
}

function renderEnvControls() {
  initTimeDial();
}

function syncEnvUI() {
  const { hour, weather, intensity, playing } = atmosphere.state;
  updateTimeDial(hour);
  timePlayBtn.textContent = playing ? '⏸' : '▶';
  timePlayBtn.classList.toggle('is-active', playing);

  weatherIntensityEl.value = String(intensity);
  const pct = ((intensity - 0.15) / (1 - 0.15)) * 100;
  weatherIntensityEl.style.setProperty('--pct', `${Math.max(0, Math.min(100, pct)).toFixed(1)}%`);
  weatherIntensityVal.textContent = `${Math.round(intensity * 100)}%`;
  intensityRow.classList.toggle('is-disabled', weather === 'clear');

  if (toggleAnimeEl) toggleAnimeEl.checked = animeStyle.isEnabled();
  if (toggleBloomEl) toggleBloomEl.checked = bloomEnabled;
  if (toggleFogEl) toggleFogEl.checked = fogEnabled;
  if (toggleRainEl) toggleRainEl.checked = weather === 'rain';
}

function setAnimeMode(next, { announce = false } = {}) {
  const active = animeStyle.setEnabled(next);
  postProcessing.outputNode = active ? animeStyle.postNode : realisticOutputNode;
  postProcessing.needsUpdate = true;
  if (toggleAnimeEl) toggleAnimeEl.checked = active;
  markDirty(3);
  if (announce) {
    showToast(active ? 'Cel-Anime style · 赛璐璐风格已开启' : 'Realistic PBR · 写实渲染已恢复');
  }
  return active;
}

function togglePlay() {
  atmosphere.setPlaying(!atmosphere.state.playing);
  syncEnvUI();
}

// Coalesce rapid pointer/slider UI events to at most one 3D atmosphere apply per
// animation frame so the SVG clock dial and sliders always respond at full refresh rate.
let pendingAtmosInteractive = false;
let pendingAtmosFinal = false;
function scheduleAtmosUpdate({ final = false } = {}) {
  if (final) pendingAtmosFinal = true;
  else pendingAtmosInteractive = true;
  markDirty(2);
}

let dialDragging = false;
timeDialWrap.addEventListener('pointerdown', (event) => {
  const presetDot = event.target.closest?.('.dial-preset-dot');
  if (presetDot) {
    atmosphere.setPlaying(false);
    atmosphere.state.hour = Number(presetDot.getAttribute('data-hour'));
    syncEnvUI();
    scheduleAtmosUpdate({ final: true });
    return;
  }
  dialDragging = true;
  timeDialWrap.classList.add('is-dragging');
  timeDialWrap.setPointerCapture(event.pointerId);
  atmosphere.setPlaying(false);
  atmosphere.state.hour = pointerToDialHour(event);
  updateTimeDial(atmosphere.state.hour);
  scheduleAtmosUpdate({ final: false });
});
timeDialWrap.addEventListener('pointermove', (event) => {
  if (!dialDragging) return;
  const nextHour = pointerToDialHour(event);
  if (Math.abs(nextHour - atmosphere.state.hour) < 1e-4) return;
  atmosphere.state.hour = nextHour;
  updateTimeDial(nextHour);
  scheduleAtmosUpdate({ final: false });
});
const endDialDrag = (event) => {
  if (!dialDragging) return;
  dialDragging = false;
  timeDialWrap.classList.remove('is-dragging');
  if (timeDialWrap.hasPointerCapture?.(event.pointerId)) {
    timeDialWrap.releasePointerCapture(event.pointerId);
  }
  scheduleAtmosUpdate({ final: true });
};
timeDialWrap.addEventListener('pointerup', endDialDrag);
timeDialWrap.addEventListener('pointercancel', endDialDrag);
timeDialWrap.addEventListener('keydown', (event) => {
  if (event.key === 'ArrowRight' || event.key === 'ArrowUp') {
    event.preventDefault();
    atmosphere.setPlaying(false);
    atmosphere.state.hour = (atmosphere.state.hour + 0.25) % 24;
    syncEnvUI();
    scheduleAtmosUpdate({ final: true });
  } else if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') {
    event.preventDefault();
    atmosphere.setPlaying(false);
    atmosphere.state.hour = (atmosphere.state.hour - 0.25 + 24) % 24;
    syncEnvUI();
    scheduleAtmosUpdate({ final: true });
  }
});

weatherIntensityEl.addEventListener('input', () => {
  atmosphere.state.intensity = Number(weatherIntensityEl.value);
  syncEnvUI();
  scheduleAtmosUpdate({ final: false });
});
weatherIntensityEl.addEventListener('change', () => {
  atmosphere.state.intensity = Number(weatherIntensityEl.value);
  syncEnvUI();
  scheduleAtmosUpdate({ final: true });
});
if (toggleAnimeEl) {
  toggleAnimeEl.addEventListener('change', () => {
    setAnimeMode(toggleAnimeEl.checked);
  });
}
if (toggleBloomEl) {
  toggleBloomEl.addEventListener('change', () => {
    bloomEnabled = toggleBloomEl.checked;
    animeStyle.setHalationEnabled(bloomEnabled);
    markDirty(2);
  });
}
if (toggleFogEl) {
  toggleFogEl.addEventListener('change', () => {
    fogEnabled = toggleFogEl.checked;
    animeStyle.setFogEnabled(fogEnabled);
    scheduleAtmosUpdate({ final: false });
  });
}
if (toggleRainEl) {
  toggleRainEl.addEventListener('change', () => {
    atmosphere.state.weather = toggleRainEl.checked ? 'rain' : 'clear';
    syncEnvUI();
    scheduleAtmosUpdate({ final: true });
  });
}
timePlayBtn.addEventListener('click', togglePlay);
timeSpeedBtn.addEventListener('click', () => {
  speedIdx = (speedIdx + 1) % SPEEDS.length;
  atmosphere.setSpeed(SPEEDS[speedIdx]);
  timeSpeedBtn.textContent = `${SPEEDS[speedIdx]}×`;
});

// ------------------------------------------------------------------ camera HUD & Telemetry
const _camDir = new THREE.Vector3();
const _camEuler = new THREE.Euler(0, 0, 0, 'YXZ');
const _camCache = { pos: '', dir: '', angles: '', fov: '', mode: '' };

function compassCardinal(deg) {
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  return dirs[Math.round((((deg % 360) + 360) % 360) / 45) % 8];
}

function updateCameraHud() {
  const { x, y, z } = camera.position;
  const posText = `${x.toFixed(1)}, ${y.toFixed(1)}, ${z.toFixed(1)}`;
  if (posText !== _camCache.pos) {
    _camCache.pos = posText;
    camPosEl.textContent = posText;
  }

  camera.getWorldDirection(_camDir);
  const dirText = `${_camDir.x.toFixed(2)}, ${_camDir.y.toFixed(2)}, ${_camDir.z.toFixed(2)}`;
  if (dirText !== _camCache.dir) {
    _camCache.dir = dirText;
    camDirEl.textContent = dirText;
  }

  _camEuler.setFromQuaternion(camera.quaternion, 'YXZ');
  const pitch = THREE.MathUtils.radToDeg(_camEuler.x);
  const heading = (THREE.MathUtils.radToDeg(Math.atan2(_camDir.x, -_camDir.z)) + 360) % 360;
  const anglesText = `${heading.toFixed(0)}° ${compassCardinal(heading)} · ${pitch >= 0 ? '+' : ''}${pitch.toFixed(1)}°`;
  if (anglesText !== _camCache.angles) {
    _camCache.angles = anglesText;
    camAnglesEl.textContent = anglesText;
  }

  const agl = Math.max(0, y - surfaceHeightAt(x, z, y - 1.7));
  const fovText = `${camera.fov.toFixed(0)}° · ${agl.toFixed(1)}m`;
  if (fovText !== _camCache.fov) {
    _camCache.fov = fovText;
    camFovEl.textContent = fovText;
  }

  const modeText = walk.active ? (walk.flying ? 'Fly' : 'Walk') : 'Orbit';
  if (modeText !== _camCache.mode) {
    _camCache.mode = modeText;
    camModeEl.textContent = modeText;
  }
}

function buildPythonRenderCmd() {
  const { x, y, z } = camera.position;
  camera.getWorldDirection(_camDir);
  const { hour, weather } = atmosphere.state;
  const sky = (hour >= 7.0 && hour < 17.5)
    ? 'day'
    : ((hour >= 5.5 && hour < 7.0) || (hour >= 17.5 && hour < 19.8) ? 'blue' : 'night');
  const pos = `${x.toFixed(1)},${y.toFixed(1)},${z.toFixed(1)}`;
  const dir = `${_camDir.x.toFixed(3)},${_camDir.y.toFixed(3)},${_camDir.z.toFixed(3)}`;
  const fov = camera.fov.toFixed(0);
  const tag = `${weather}-${sky}`;
  const args = `--sky ${sky} --pos ${pos} --dir ${dir} --fov ${fov} --tag ${tag}`;
  const cyclesArgs = animeStyle.isEnabled()
    ? `--anime --sky ${sky} --hour ${hour.toFixed(2)} --weather ${weather} --pos ${pos} --dir ${dir} --fov ${fov} --tag anime-${tag}`
    : args;
  return [
    `python3 streets/native/render_threert.py ${args}`,
    `python3 streets/native/render_cycles.py ${cyclesArgs}`,
  ].join('\n');
}

function getCameraTelemetry() {
  camera.getWorldDirection(_camDir);
  const target = walk.active
    ? camera.position.clone().addScaledVector(_camDir, 45)
    : controls.target.clone();
  return {
    position: [
      Number(camera.position.x.toFixed(2)),
      Number(camera.position.y.toFixed(2)),
      Number(camera.position.z.toFixed(2)),
    ],
    target: [
      Number(target.x.toFixed(2)),
      Number(target.y.toFixed(2)),
      Number(target.z.toFixed(2)),
    ],
    dir: [
      Number(_camDir.x.toFixed(4)),
      Number(_camDir.y.toFixed(4)),
      Number(_camDir.z.toFixed(4)),
    ],
    fov: Number(camera.fov.toFixed(2)),
    aspect: Number(camera.aspect.toFixed(4)),
    hour: Number(atmosphere.state.hour.toFixed(2)),
    weather: atmosphere.state.weather,
    intensity: Number(atmosphere.state.intensity.toFixed(2)),
    renderCmd: buildPythonRenderCmd(),
  };
}

async function copyTextToClipboard(text) {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  document.execCommand('copy');
  ta.remove();
}

if (copyPyCmdBtn) {
  let resetTimer = null;
  copyPyCmdBtn.addEventListener('click', async () => {
    const cmd = buildPythonRenderCmd();
    try {
      await copyTextToClipboard(cmd);
      copyPyCmdBtn.textContent = 'Copied ✓';
      copyPyCmdBtn.classList.add('is-copied');
      showToast('Copied ThreeRT & Cycles render commands');
      clearTimeout(resetTimer);
      resetTimer = setTimeout(() => {
        copyPyCmdBtn.textContent = 'Copy Python Render Cmd';
        copyPyCmdBtn.classList.remove('is-copied');
      }, 1800);
    } catch (err) {
      console.error('Failed to copy Python command', err);
      showToast('Clipboard copy failed');
    }
  });
}

function setPanelCollapsed(panelEl, toggleBtn, collapsed) {
  if (!panelEl || !toggleBtn) return;
  panelEl.classList.toggle('is-collapsed', collapsed);
  toggleBtn.textContent = collapsed ? '+' : '−';
  toggleBtn.setAttribute('aria-expanded', String(!collapsed));
  toggleBtn.title = collapsed ? 'Expand panel' : 'Collapse panel';
}

function bindPanelCollapse(panelEl, toggleBtn) {
  if (!panelEl || !toggleBtn) return;
  toggleBtn.addEventListener('click', () => {
    const next = !panelEl.classList.contains('is-collapsed');
    setPanelCollapsed(panelEl, toggleBtn, next);
  });
}
const isDevBuild = Boolean(import.meta.env?.DEV);
if (mainPanelEl && !isDevBuild) {
  mainPanelEl.hidden = true;
  mainPanelEl.style.display = 'none';
} else {
  bindPanelCollapse(mainPanelEl, panelToggleBtn);
}
bindPanelCollapse(envPanelEl, envToggleBtn);

// Start collapsed when embedded inside a ComfyUI node so the 3D canvas gets full breathing room
if (isComfyEmbed) {
  setPanelCollapsed(mainPanelEl, panelToggleBtn, true);
  setPanelCollapsed(envPanelEl, envToggleBtn, true);
}

// ------------------------------------------------------------------ ComfyUI postMessage & BroadcastChannel bridge
const townSyncChannel =
  typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('bw-town-sync') : null;

async function handleTownBridgeMessage(msg, reply) {
  if (!msg || typeof msg !== 'object' || typeof msg.type !== 'string') return;

  if (msg.type === 'bw:ping') {
    reply({ type: 'bw:pong', requestId: msg.requestId ?? null, name: getActiveTownSpec().name });
  } else if (msg.type === 'bw:applyTownSpec') {
    const res = await applyTownSpec(msg.spec, msg.options ?? {});
    if (res && !res.skipped) {
      reply({
        type: 'bw:specApplied',
        requestId: msg.requestId ?? null,
        rebuiltGeometry: Boolean(res?.rebuiltGeometry),
        name: res?.spec?.name ?? '',
      });
    }
  } else if (msg.type === 'bw:toggleWalk') {
    walk.toggle();
  } else if (msg.type === 'bw:applyView' && typeof msg.view === 'string') {
    applyView(msg.view);
  } else if (msg.type === 'bw:getCameraTelemetry') {
    const telemetry = getCameraTelemetry();
    reply({
      type: 'bw:cameraTelemetry',
      requestId: msg.requestId ?? null,
      telemetry,
    });
  } else if (msg.type === 'bw:copyRenderCmd') {
    const cmd = buildPythonRenderCmd();
    try {
      await copyTextToClipboard(cmd);
      showToast('Copied ThreeRT & Cycles render commands');
    } catch {
      // Caller also receives renderCmd directly
    }
    reply({
      type: 'bw:renderCmd',
      requestId: msg.requestId ?? null,
      renderCmd: cmd,
    });
  }
}

window.addEventListener('message', (event) => {
  handleTownBridgeMessage(event.data, (payload) => {
    if (window.parent && window.parent !== window) {
      window.parent.postMessage(payload, '*');
    }
  });
});

if (townSyncChannel) {
  townSyncChannel.addEventListener('message', (event) => {
    handleTownBridgeMessage(event.data, (payload) => {
      townSyncChannel.postMessage(payload);
    });
  });
  window.addEventListener('beforeunload', () => {
    townSyncChannel.postMessage({ type: 'bw:viewportClosed' });
  });
}

// ------------------------------------------------------------------ loop
let lastFrame = 0;
let dirtyFrames = 3;
let lastRenderedAt = 0;
const _lastCamPos = new THREE.Vector3(NaN, NaN, NaN);
const _lastCamQuat = new THREE.Quaternion(NaN, NaN, NaN, NaN);
let _lastCamFov = NaN;
let _lastCamAspect = NaN;
let _lastAtmosSig = '';
let _lastSceneVersion = '';

function markDirty(frames = 2) {
  dirtyFrames = Math.max(dirtyFrames, frames);
}

controls.addEventListener('change', () => markDirty(2));
window.addEventListener('focus', () => markDirty(1));
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) markDirty(2);
});

function updateTween(now) {
  if (!tween) return;
  const progress = Math.min((now - tween.started) / tween.duration, 1);
  const eased = 1 - Math.pow(1 - progress, 3);
  camera.position.lerpVectors(tween.fromPosition, tween.toPosition, eased);
  controls.target.lerpVectors(tween.fromTarget, tween.toTarget, eased);
  controls.update();
  markDirty(2);
  if (progress >= 1) {
    tween = null;
    walk.enter({ lock: false, preserveHeight: true });
  }
}

function resize() {
  const width = Math.max(1, viewer.clientWidth);
  const height = Math.max(1, viewer.clientHeight);
  camera.aspect = width / height;
  const activeSpec = getActiveTownSpec();
  if (activeSpec.camera?.usePhysicalLens) {
    camera.fov = focalMmToVerticalFovDeg(activeSpec.camera.focalMm, camera.aspect);
  }
  camera.updateProjectionMatrix();
  renderer.setSize(width, height, false);
  markDirty(2);
}

function animateFrame(now) {
  if (document.hidden || tour.stepping) {
    lastFrame = now;
    return;
  }

  const dt = lastFrame ? Math.min((now - lastFrame) / 1000, 0.1) : 0;
  lastFrame = now;
  if (tour.active) {
    tour.update(now);
  } else if (walk.active) {
    // OrbitControls.update() re-aims the camera at its stale target, so it
    // stays parked until the walk ends.
    walk.update(dt);
  } else {
    updateTween(now);
    controls.update();
  }
  // A tall target puts the orbit above the horizon on purpose; keep the eye
  // itself off the ground.
  const minOrbitY = surfaceHeightAt(camera.position.x, camera.position.z, camera.position.y - 0.8, 0.25) + 0.8;
  if (!walk.active && !tour.active && camera.position.y < minOrbitY) camera.position.y = minOrbitY;

  const camMoved =
    _lastCamPos.distanceToSquared(camera.position) > 1e-8 ||
    Math.abs(_lastCamQuat.dot(camera.quaternion)) < 0.9999999 ||
    Math.abs(_lastCamFov - camera.fov) > 1e-4 ||
    Math.abs(_lastCamAspect - camera.aspect) > 1e-4;

  const atmosSig = `${atmosphere.state.hour.toFixed(3)}|${atmosphere.state.weather}|${atmosphere.state.intensity.toFixed(3)}`;
  const sceneVersion = `${currentGeomSig}|${placed.length}`;
  const hasContinuousAnim =
    atmosphere.state.playing ||
    atmosphere.state.weather === 'rain' ||
    atmosphere.state.weather === 'snow' ||
    Boolean(roadTraffic?.hasCars && roadTraffic.group.visible);

  const shadowPending = atmosphere.needsShadowUpdate();
  let needsRender =
    tour.active ||
    dirtyFrames > 0 ||
    camMoved ||
    Boolean(tween) ||
    shadowPending ||
    atmosSig !== _lastAtmosSig ||
    sceneVersion !== _lastSceneVersion;

  if (!needsRender && hasContinuousAnim) {
    // Keep rain/snow/time-lapse smooth when focused, but throttle gently when unfocused
    // so side-by-side windows (e.g. ComfyUI) keep full GPU headroom.
    const minIntervalMs = document.hasFocus() ? 0 : 100;
    if (now - lastRenderedAt >= minIntervalMs) {
      needsRender = true;
    }
  }

  if (!needsRender && !pendingAtmosInteractive && !pendingAtmosFinal) return;

  if (pendingAtmosFinal) {
    pendingAtmosFinal = false;
    pendingAtmosInteractive = false;
    atmosphere.applyAtmosphere({ forceEnv: true, interactive: false });
  } else if (pendingAtmosInteractive) {
    pendingAtmosInteractive = false;
    atmosphere.applyAtmosphere({ forceEnv: false, interactive: true });
  }

  roadTraffic?.update(dt);
  atmosphere.update(now);
  if (atmosphere.state.playing) {
    updateTimeDial(atmosphere.state.hour);
  }
  if (!fogEnabled && scene.fog) {
    scene.fog.near = 1e8;
    scene.fog.far = 1e9;
  }
  updateCameraHud();
  const bakingShadows = shadowPending;
  updateStreetCulling(streetGroup, camera, {
    shadowBakeTier0: bakingShadows,
    occluderBoxes: getHeroOccluderBoxes(),
  });
  bloomPass.strength.value = bloomEnabled ? 0.15 * atmosphere.getGlowFactor() : 0.0;
  postProcessing.render();
  if (bakingShadows) {
    dirtyFrames = Math.max(dirtyFrames, 1);
  }

  _lastCamPos.copy(camera.position);
  _lastCamQuat.copy(camera.quaternion);
  _lastCamFov = camera.fov;
  _lastCamAspect = camera.aspect;
  _lastAtmosSig = `${atmosphere.state.hour.toFixed(3)}|${atmosphere.state.weather}|${atmosphere.state.intensity.toFixed(3)}`;
  _lastSceneVersion = sceneVersion;
  lastRenderedAt = now;
  if (dirtyFrames > 0) dirtyFrames -= 1;
}

function getHeroOccluderBoxes() {
  const out = [];
  for (const entry of placed) {
    if (!entry || entry.hidden || !entry.group || !entry.group.visible) continue;
    if (!entry._occluderBoxes) {
      entry.group.updateMatrixWorld(true);
      const baseY = entry.group.position.y;
      const candidates = [];
      entry.group.traverse((obj) => {
        if (!obj.isMesh || !obj.visible || !obj.castShadow || !obj.geometry) return;
        if (!obj.geometry.boundingBox) obj.geometry.computeBoundingBox();
        if (!obj.geometry.boundingBox) return;
        const box = obj.geometry.boundingBox.clone().applyMatrix4(obj.matrixWorld);
        const sx = box.max.x - box.min.x;
        const sy = box.max.y - box.min.y;
        const sz = box.max.z - box.min.z;
        // Keep tall opaque tower cores; ignore flat podium slabs (>165 m) or low canopies (<16 m).
        if (sy < 16 || sx < 10 || sz < 10 || sx > 165 || sz > 165) return;
        box.min.x += sx * 0.18;
        box.max.x -= sx * 0.18;
        box.min.z += sz * 0.18;
        box.max.z -= sz * 0.18;
        box.min.y = Math.max(box.min.y, baseY + 8.0);
        box.max.y -= sy * 0.08;
        const nx = box.max.x - box.min.x;
        const ny = box.max.y - box.min.y;
        const nz = box.max.z - box.min.z;
        if (nx > 4 && ny > 8 && nz > 4) {
          candidates.push({ box, vol: nx * ny * nz });
        }
      });
      candidates.sort((a, b) => b.vol - a.vol);
      entry._occluderBoxes = candidates.slice(0, 6).map((c) => c.box);
    }
    for (let i = 0; i < entry._occluderBoxes.length; i += 1) {
      out.push(entry._occluderBoxes[i]);
    }
  }
  return out;
}

window.addEventListener('resize', resize);

// ------------------------------------------------------------------ start
function renderTourFrame(simMs) {
  atmosphere.update(simMs);
  if (!fogEnabled && scene.fog) {
    scene.fog.near = 1e8;
    scene.fog.far = 1e9;
  }
  updateStreetCulling(streetGroup, camera, {
    shadowBakeTier0: false,
    occluderBoxes: getHeroOccluderBoxes(),
  });
  bloomPass.strength.value = bloomEnabled ? 0.15 * atmosphere.getGlowFactor() : 0.0;
  postProcessing.render();
}

const tour = createCinematicTour({
  camera,
  controls,
  walk,
  atmosphere,
  placed,
  renderer,
  canvas: renderer.domElement,
  renderNow: renderTourFrame,
  syncEnvUI,
  markDirty,
});
Object.assign(window.__playground, {
  addModel,
  removeEntry,
  applyView,
  applyTownSpec,
  getCameraTelemetry,
  setAnimeMode,
  walk,
  tour,
  playStackSunsetTour: (opts) => tour.playStackSunsetTour(opts),
});
renderEnvControls();
const wantRealistic =
  urlParams.get('anime') === '0' ||
  urlParams.get('style') === 'pbr' ||
  urlParams.get('style') === 'realistic';
setAnimeMode(!wantRealistic);
atmosphere.applyAtmosphere({ forceEnv: true });
syncEnvUI();
atmosphere.requestShadowUpdate();
renderPalette();
renderPlaced();
const startView = resolvePresetView('street');
camera.position.copy(startView.position);
controls.target.copy(startView.target);
controls.update();
currentCamSig = JSON.stringify(DEFAULT_TOWN_SPEC.camera);
viewButtons.forEach((button) => button.classList.toggle('is-active', button.dataset.view === 'street'));
walk.enter({ lock: false, preserveHeight: false });
resize();
updateCameraHud();
updateStreetCulling(streetGroup, camera, {
  shadowBakeTier0: true,
  occluderBoxes: getHeroOccluderBoxes(),
});
loadingCard.classList.add('is-hidden');
renderer.setAnimationLoop(animateFrame);
setStatus('Street ready — add a model');

// A first model so the playground never opens empty. Share a different starting
// building with `?model=stack|abeno|pompidou|house|office`; missing or unknown
// values keep the Stack as the default. The camera stays in the street for the
// first look instead of framing the tower.
if (initialComfySpec) {
  // Street geometry was already built once with `initialComfySpec`; apply plots/atmosphere/camera only.
  applyTownSpec(initialComfySpec);
} else {
  const requestedModelId = urlParams.get('model');
  if (requestedModelId) {
    const requested = MODELS.find((model) => model.id === requestedModelId) ?? MODELS[0];
    addModel(requested.id, { focus: false, plotIndex: 0 });
  } else {
    // Load both flagship buildings by default: The Stack (A1) + Highrise House (A2).
    addModel('stack', { focus: false, plotIndex: 0 });
    addModel('house', { focus: false, plotIndex: 1 });
  }
}

if (urlParams.get('tour') === 'stack_sunset') {
  tour.playStackSunsetTour({
    record: urlParams.get('record') === '1',
    frames: urlParams.get('frames') === '1',
    fps: Number(urlParams.get('fps') || 60),
    upload: urlParams.get('upload') || null,
    download: urlParams.get('download') === '1',
  });
}

if (window.parent && window.parent !== window) {
  window.parent.postMessage({ type: 'bw:viewportReady' }, '*');
}
if (townSyncChannel) {
  townSyncChannel.postMessage({ type: 'bw:viewportReady', name: getActiveTownSpec().name });
}
