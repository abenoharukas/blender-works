// Canonical declarative Intermediate Representation (`TownSpec` v2) for authoring
// procedural Japanese hillside & lowland towns from ComfyUI PCG node graphs, Web UI,
// or headless CLI (`export_street_glb.mjs --spec <file.json>`).
//
// Backward-compatible with `TownSpec` v1: when `pcgLayers` is empty and `baseMode`
// is `'suzuran_full'`, every parameter matches the exact Suzuran Hillside Town baseline.

export const TOWN_SPEC_VERSION = 2;

export const DEFAULT_TOWN_SPEC = Object.freeze({
  version: TOWN_SPEC_VERSION,
  name: 'Suzuran Hillside Town',
  seed: 0x5a7c19, // 5930009
  baseMode: 'suzuran_full', // 'suzuran_full' | 'terrain_only'
  terrain: Object.freeze({
    toeZ: 136,
    crestZ: 588,
    peakY: 54.0,
    undulationScale: 1.0,
    ridgeGroves: true,
  }),
  terrainModifiers: Object.freeze([]),
  roads: Object.freeze({
    promenadeWidth: 4.8,
    sidewalkWidth: 2.3,
    promenadeWalkRenderWidth: 2.75,
    promenadeFrom: 136,
    promenadeTo: 596,
    promenadeAmp: 17.0,
    promenadeFreq: 1.84,
    secondaryCurveScale: 1.0,
    ewCurveScale: 1.0,
    ewCrossZs: Object.freeze([144, 232, 324, 436, 526, 594]),
    northEwZs: Object.freeze([-122, -198, -362, -452, -538, -714]),
    nsAvenueXs: Object.freeze([-600, -460, -182, 182, 460, 600]),
    archZs: Object.freeze([514, 240]),
    roadCars: true,
  }),
  commercial: Object.freeze({
    enabled: true,
    promenadeMode: 'dotonbori', // 'dotonbori' | 'retail' | 'yokocho' | 'none'
    sideCommercial: true,
    storeyOffset: 0,
    lanternGarland: true,
    garlandFrom: 336,
    garlandTo: 424,
    utilityPoles: true,
    vendingCorners: true,
  }),
  residential: Object.freeze({
    enabled: true,
    lowlandEnabled: true,
    lanePitch: 28.5,
    pocketParkProb: 0.14,
    lotWidthMin: 9.6,
    lotWidthSpan: 3.0,
  }),
  plots: Object.freeze({
    placements: Object.freeze([
      Object.freeze({ plot: 0, model: 'stack', yawDeg: 180 }),
      Object.freeze({ plot: 1, model: 'house', yawDeg: 180 }),
    ]),
  }),
  pcgLayers: Object.freeze([
    Object.freeze({
      id: 'tram_0',
      kind: 'tram',
      enabled: true,
      anchor: 'stack_forecourt',
      mode: 'elevated_viaduct',
      trackLayout: 'passing_4track',
      passingLoopLength: 264,
      alongZ: 112,
      fromX: -604,
      toX: 604,
      deckHeight: 8.2,
      withStation: true,
      stationX: 0,
      trainCount: 3,
      carScheme: 'retro_cream_green',
      points: Object.freeze([]),
    }),
  ]),
  atmosphere: Object.freeze({
    hour: 22.5,
    weather: 'clear',
    intensity: 0.75,
    playing: false,
    speed: 1,
  }),
  camera: Object.freeze({
    preset: 'street', // 'street' | 'shotengai' | 'mall' | 'overview' | 'custom'
    focalMm: 50,
    usePhysicalLens: false,
    position: null,
    target: null,
  }),
});

function num(val, fallback, min = -Infinity, max = Infinity) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function bool(val, fallback) {
  if (typeof val === 'boolean') return val;
  if (val === 'true' || val === 1) return true;
  if (val === 'false' || val === 0) return false;
  return fallback;
}

function numArray(val, fallback) {
  if (Array.isArray(val)) {
    const parsed = val.map((v) => Number(v)).filter((v) => Number.isFinite(v));
    return parsed.length ? parsed : [...fallback];
  }
  if (typeof val === 'string' && val.trim()) {
    const parsed = val
      .split(',')
      .map((s) => Number(s.trim()))
      .filter((v) => Number.isFinite(v));
    if (parsed.length) return parsed;
  }
  return [...fallback];
}

function vec3OrNull(val) {
  if (Array.isArray(val) && val.length >= 3) {
    const x = Number(val[0]);
    const y = Number(val[1]);
    const z = Number(val[2]);
    if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)) return [x, y, z];
  }
  return null;
}

export function parsePointList2D(raw, fallback = []) {
  const out = [];
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (Array.isArray(item) && item.length >= 2) {
        const x = Number(item[0]);
        const z = Number(item[1]);
        if (Number.isFinite(x) && Number.isFinite(z)) {
          out.push([Math.max(-1500, Math.min(1500, x)), Math.max(-1500, Math.min(1500, z))]);
        }
      } else if (item && typeof item === 'object') {
        const x = Number(item.x);
        const z = Number(item.z);
        if (Number.isFinite(x) && Number.isFinite(z)) {
          out.push([Math.max(-1500, Math.min(1500, x)), Math.max(-1500, Math.min(1500, z))]);
        }
      }
    }
  } else if (typeof raw === 'string' && raw.trim()) {
    const chunks = raw.split(/[;\n]+/);
    for (const chunk of chunks) {
      const parts = chunk.split(',').map((s) => Number(s.trim())).filter((n) => Number.isFinite(n));
      if (parts.length >= 2) {
        out.push([
          Math.max(-1500, Math.min(1500, parts[0])),
          Math.max(-1500, Math.min(1500, parts[1])),
        ]);
      }
    }
  }
  if (out.length >= 2) return out;
  return fallback.map((pt) => [pt[0], pt[1]]);
}

const VALID_MODELS = new Set(['stack', 'abeno', 'pompidou', 'house', 'office']);
const VALID_MODES = new Set(['dotonbori', 'retail', 'yokocho', 'none']);
const VALID_BASE_MODES = new Set(['suzuran_full', 'terrain_only']);
const VALID_WEATHER = new Set(['clear', 'cloudy', 'rain', 'snow', 'fog']);
const VALID_PRESETS = new Set(['street', 'shotengai', 'mall', 'overview', 'custom']);
const VALID_SHRINE_ANCHORS = new Set(['promenade_crest', 'custom']);
const VALID_BRIDGE_ANCHORS = new Set(['promenade_t', 'secondary_west_t', 'secondary_east_t', 'custom']);
const VALID_BRIDGE_STYLES = new Set(['steel_truss', 'covered_wood', 'glass_skywalk']);
const VALID_BRIDGE_STAIRS = new Set(['both', 'left', 'right', 'none']);
const VALID_TRAM_ANCHORS = new Set(['stack_forecourt', 'custom_ew', 'spline']);
const VALID_TRAM_MODES = new Set(['elevated_viaduct', 'ground_tram']);
const VALID_TRAM_LAYOUTS = new Set(['passing_4track', 'full_4track', 'double_2track']);
const VALID_TRAM_SCHEMES = new Set(['retro_cream_green', 'vermilion_express', 'modern_silver']);
const VALID_CORRIDOR_ZONES = new Set(['shotengai', 'yokocho', 'residential', 'tree_boulevard', 'road_only']);

function normalizeTerrainModifier(raw) {
  if (!raw || typeof raw !== 'object') return null;
  if (raw.kind === 'flattenDisc') {
    const innerRadius = num(raw.innerRadius, 18, 4, 180);
    const outerRadius = Math.max(innerRadius + 4, num(raw.outerRadius, innerRadius + 18, 8, 240));
    return {
      kind: 'flattenDisc',
      x: num(raw.x, 0, -1200, 1200),
      z: num(raw.z, 624, -1200, 1400),
      innerRadius,
      outerRadius,
      deltaY: num(raw.deltaY, 0, -30, 40),
    };
  }
  return null;
}

function normalizePcgLayer(raw, idx) {
  if (!raw || typeof raw !== 'object') return null;
  const kind = String(raw.kind || '').trim();
  const enabled = bool(raw.enabled, true);
  const id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : `${kind || 'layer'}_${idx}`;

  if (kind === 'shrine') {
    const anchor = VALID_SHRINE_ANCHORS.has(raw.anchor) ? raw.anchor : 'promenade_crest';
    return {
      id,
      kind: 'shrine',
      enabled,
      anchor,
      x: num(raw.x, 0, -900, 900),
      z: num(raw.z, 626, -900, 1100),
      yawDeg: num(raw.yawDeg, 180, -360, 360),
      scale: num(raw.scale, 1.0, 0.6, 1.8),
      toriiCount: Math.round(num(raw.toriiCount, 5, 1, 14)),
      stairLength: num(raw.stairLength, 28, 10, 80),
      elevationBoost: num(raw.elevationBoost, 3.2, 0, 18),
      withLanterns: bool(raw.withLanterns, true),
      sacredGroves: bool(raw.sacredGroves, true),
    };
  }

  if (kind === 'overpass') {
    const anchor = VALID_BRIDGE_ANCHORS.has(raw.anchor) ? raw.anchor : 'promenade_t';
    const style = VALID_BRIDGE_STYLES.has(raw.style) ? raw.style : 'steel_truss';
    const stairs = VALID_BRIDGE_STAIRS.has(raw.stairs) ? raw.stairs : 'both';
    return {
      id,
      kind: 'overpass',
      enabled,
      anchor,
      alongZ: num(raw.alongZ, 382, -700, 700),
      x: num(raw.x, 0, -900, 900),
      yawDeg: num(raw.yawDeg, 0, -360, 360),
      span: num(raw.span, 15.6, 9.0, 44.0),
      deckWidth: num(raw.deckWidth, 3.2, 1.8, 6.8),
      clearanceY: num(raw.clearanceY, 5.8, 4.4, 14.0),
      style,
      stairs,
    };
  }

  if (kind === 'tram') {
    const anchor = VALID_TRAM_ANCHORS.has(raw.anchor) ? raw.anchor : 'stack_forecourt';
    const mode = VALID_TRAM_MODES.has(raw.mode) ? raw.mode : 'elevated_viaduct';
    const trackLayout = VALID_TRAM_LAYOUTS.has(raw.trackLayout) ? raw.trackLayout : 'passing_4track';
    const carScheme = VALID_TRAM_SCHEMES.has(raw.carScheme) ? raw.carScheme : 'retro_cream_green';
    const fromX = num(raw.fromX, -604, -1200, 1200);
    const toX = num(raw.toX, 604, -1200, 1200);
    return {
      id,
      kind: 'tram',
      enabled,
      anchor,
      mode,
      trackLayout,
      passingLoopLength: num(raw.passingLoopLength, 264, 140, 800),
      alongZ: num(raw.alongZ, 112, -700, 700),
      fromX: Math.min(fromX, toX - 40),
      toX: Math.max(toX, fromX + 40),
      deckHeight: num(raw.deckHeight, 8.2, 0.0, 22.0),
      withStation: bool(raw.withStation, true),
      stationX: num(raw.stationX, 0, -600, 600),
      trainCount: Math.round(num(raw.trainCount, 3, 0, 8)),
      carScheme,
      points: parsePointList2D(raw.points, []),
    };
  }

  if (kind === 'corridor') {
    const zone = VALID_CORRIDOR_ZONES.has(raw.zone) ? raw.zone : 'yokocho';
    const points = parsePointList2D(raw.points, [
      [-156, 192],
      [-86, 206],
      [-28, 194],
    ]);
    return {
      id,
      kind: 'corridor',
      enabled,
      points,
      roadWidth: num(raw.roadWidth, 6.4, 3.6, 14.0),
      sidewalkWidth: num(raw.sidewalkWidth, 2.0, 0.0, 4.5),
      zone,
      lamps: bool(raw.lamps, true),
    };
  }

  return null;
}

/**
 * Deeply normalizes and clamps a partial or ComfyUI-assembled `TownSpec` object.
 */
export function normalizeTownSpec(input = {}) {
  const src = input && typeof input === 'object' ? input : {};
  const t = src.terrain && typeof src.terrain === 'object' ? src.terrain : {};
  const r = src.roads && typeof src.roads === 'object' ? src.roads : {};
  const c = src.commercial && typeof src.commercial === 'object' ? src.commercial : {};
  const res = src.residential && typeof src.residential === 'object' ? src.residential : {};
  const p = src.plots && typeof src.plots === 'object' ? src.plots : {};
  const a = src.atmosphere && typeof src.atmosphere === 'object' ? src.atmosphere : {};
  const cam = src.camera && typeof src.camera === 'object' ? src.camera : {};

  const baseMode = VALID_BASE_MODES.has(src.baseMode) ? src.baseMode : DEFAULT_TOWN_SPEC.baseMode;

  const toeZ = num(t.toeZ, DEFAULT_TOWN_SPEC.terrain.toeZ, 40, 320);
  const crestZ = Math.max(toeZ + 120, num(t.crestZ, DEFAULT_TOWN_SPEC.terrain.crestZ, 260, 900));

  const promenadeFrom = num(r.promenadeFrom, toeZ, 60, 360);
  const promenadeTo = Math.max(promenadeFrom + 80, num(r.promenadeTo, DEFAULT_TOWN_SPEC.roads.promenadeTo, 240, 820));

  let placements = DEFAULT_TOWN_SPEC.plots.placements.map((item) => ({ ...item }));
  if (Array.isArray(p.placements)) {
    const seenPlots = new Set();
    placements = [];
    for (const raw of p.placements) {
      if (!raw || typeof raw !== 'object') continue;
      const model = String(raw.model || '').toLowerCase();
      const plot = Math.round(num(raw.plot, -1, 0, 8));
      if (!VALID_MODELS.has(model) || plot < 0 || plot > 8 || seenPlots.has(plot)) continue;
      seenPlots.add(plot);
      placements.push({
        plot,
        model,
        yawDeg: num(raw.yawDeg, 180, -360, 360),
      });
    }
  }

  const rawPcgLayers = Array.isArray(src.pcgLayers)
    ? src.pcgLayers
    : DEFAULT_TOWN_SPEC.pcgLayers;
  const pcgLayers = [];
  for (let i = 0; i < rawPcgLayers.length; i++) {
    const layer = normalizePcgLayer(rawPcgLayers[i], i);
    if (layer) pcgLayers.push(layer);
  }

  const terrainModifiers = [];
  if (Array.isArray(src.terrainModifiers)) {
    for (const rawMod of src.terrainModifiers) {
      const mod = normalizeTerrainModifier(rawMod);
      if (mod) terrainModifiers.push(mod);
    }
  }

  const promenadeMode = VALID_MODES.has(c.promenadeMode)
    ? c.promenadeMode
    : DEFAULT_TOWN_SPEC.commercial.promenadeMode;

  const weather = VALID_WEATHER.has(a.weather)
    ? a.weather
    : DEFAULT_TOWN_SPEC.atmosphere.weather;

  const preset = VALID_PRESETS.has(cam.preset)
    ? cam.preset
    : DEFAULT_TOWN_SPEC.camera.preset;

  return {
    version: TOWN_SPEC_VERSION,
    name: typeof src.name === 'string' && src.name.trim() ? src.name.trim() : DEFAULT_TOWN_SPEC.name,
    seed: (Math.trunc(num(src.seed, DEFAULT_TOWN_SPEC.seed, 0, 0xffffffff)) >>> 0),
    baseMode,
    terrain: {
      toeZ,
      crestZ,
      peakY: num(t.peakY, DEFAULT_TOWN_SPEC.terrain.peakY, 0, 140),
      undulationScale: num(t.undulationScale, DEFAULT_TOWN_SPEC.terrain.undulationScale, 0, 3.0),
      ridgeGroves: bool(t.ridgeGroves, DEFAULT_TOWN_SPEC.terrain.ridgeGroves),
    },
    terrainModifiers,
    roads: {
      promenadeWidth: num(r.promenadeWidth, DEFAULT_TOWN_SPEC.roads.promenadeWidth, 3.2, 8.0),
      sidewalkWidth: num(r.sidewalkWidth, DEFAULT_TOWN_SPEC.roads.sidewalkWidth, 1.5, 4.5),
      promenadeWalkRenderWidth: num(
        r.promenadeWalkRenderWidth,
        DEFAULT_TOWN_SPEC.roads.promenadeWalkRenderWidth,
        1.6,
        5.0,
      ),
      promenadeFrom,
      promenadeTo,
      promenadeAmp: num(r.promenadeAmp, DEFAULT_TOWN_SPEC.roads.promenadeAmp, 0, 42.0),
      promenadeFreq: num(r.promenadeFreq, DEFAULT_TOWN_SPEC.roads.promenadeFreq, 0.4, 3.6),
      secondaryCurveScale: num(r.secondaryCurveScale, DEFAULT_TOWN_SPEC.roads.secondaryCurveScale, 0, 2.2),
      ewCurveScale: num(r.ewCurveScale, DEFAULT_TOWN_SPEC.roads.ewCurveScale, 0, 2.2),
      ewCrossZs: numArray(r.ewCrossZs, DEFAULT_TOWN_SPEC.roads.ewCrossZs).sort((x, y) => x - y),
      northEwZs: numArray(r.northEwZs, DEFAULT_TOWN_SPEC.roads.northEwZs),
      nsAvenueXs: numArray(r.nsAvenueXs, DEFAULT_TOWN_SPEC.roads.nsAvenueXs),
      archZs: numArray(r.archZs, DEFAULT_TOWN_SPEC.roads.archZs),
      roadCars: bool(r.roadCars, DEFAULT_TOWN_SPEC.roads.roadCars),
    },
    commercial: {
      enabled: bool(c.enabled, DEFAULT_TOWN_SPEC.commercial.enabled),
      promenadeMode,
      sideCommercial: bool(c.sideCommercial, DEFAULT_TOWN_SPEC.commercial.sideCommercial),
      storeyOffset: Math.round(num(c.storeyOffset, DEFAULT_TOWN_SPEC.commercial.storeyOffset, -2, 2)),
      lanternGarland: bool(c.lanternGarland, DEFAULT_TOWN_SPEC.commercial.lanternGarland),
      garlandFrom: num(c.garlandFrom, DEFAULT_TOWN_SPEC.commercial.garlandFrom, 150, 580),
      garlandTo: num(c.garlandTo, DEFAULT_TOWN_SPEC.commercial.garlandTo, 160, 590),
      utilityPoles: bool(c.utilityPoles, DEFAULT_TOWN_SPEC.commercial.utilityPoles),
      vendingCorners: bool(c.vendingCorners, DEFAULT_TOWN_SPEC.commercial.vendingCorners),
    },
    residential: {
      enabled: bool(res.enabled, DEFAULT_TOWN_SPEC.residential.enabled),
      lowlandEnabled: bool(res.lowlandEnabled, DEFAULT_TOWN_SPEC.residential.lowlandEnabled),
      lanePitch: num(res.lanePitch, DEFAULT_TOWN_SPEC.residential.lanePitch, 18.0, 48.0),
      pocketParkProb: num(res.pocketParkProb, DEFAULT_TOWN_SPEC.residential.pocketParkProb, 0.0, 0.75),
      lotWidthMin: num(res.lotWidthMin, DEFAULT_TOWN_SPEC.residential.lotWidthMin, 6.8, 15.0),
      lotWidthSpan: num(res.lotWidthSpan, DEFAULT_TOWN_SPEC.residential.lotWidthSpan, 0.5, 6.0),
    },
    plots: {
      placements,
    },
    pcgLayers,
    atmosphere: {
      hour: num(a.hour, DEFAULT_TOWN_SPEC.atmosphere.hour, 0, 24),
      weather,
      intensity: num(a.intensity, DEFAULT_TOWN_SPEC.atmosphere.intensity, 0.15, 1.0),
      playing: bool(a.playing, DEFAULT_TOWN_SPEC.atmosphere.playing),
      speed: num(a.speed, DEFAULT_TOWN_SPEC.atmosphere.speed, 0.25, 24),
    },
    camera: {
      preset,
      focalMm: num(cam.focalMm, DEFAULT_TOWN_SPEC.camera.focalMm, 18, 135),
      usePhysicalLens: bool(cam.usePhysicalLens, DEFAULT_TOWN_SPEC.camera.usePhysicalLens),
      position: vec3OrNull(cam.position),
      target: vec3OrNull(cam.target),
    },
  };
}

/**
 * Computes a fast structural fingerprint of geometry-affecting fields in `TownSpec`
 * so live updates to atmosphere/camera/plots apply without rebuilding static street meshes
 * unless terrain, roads, districts, baseMode, or PCG spatial layers changed.
 */
export function geometrySignature(spec) {
  const s = normalizeTownSpec(spec);
  return JSON.stringify({
    seed: s.seed,
    baseMode: s.baseMode,
    terrain: s.terrain,
    terrainModifiers: s.terrainModifiers,
    roads: s.roads,
    commercial: s.commercial,
    residential: s.residential,
    pcgLayers: s.pcgLayers,
  });
}

/**
 * Converts a 35mm full-frame focal length (`focalMm` on 36mm horizontal sensor)
 * into Three.js vertical FOV (degrees) for the given viewport aspect ratio.
 */
export function focalMmToVerticalFovDeg(focalMm, aspect = 16 / 9) {
  const safeAspect = aspect > 0.05 ? aspect : 16 / 9;
  const sensorHeightMm = safeAspect >= 1.0 ? 36.0 / safeAspect : 36.0;
  return (2 * Math.atan(sensorHeightMm / (2 * Math.max(10, focalMm))) * 180) / Math.PI;
}
