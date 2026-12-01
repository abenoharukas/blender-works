// Canonical declarative Intermediate Representation (`TownSpec`) for authoring
// procedural Japanese hillside & lowland towns from ComfyUI node graphs, Web UI,
// or headless CLI (`export_street_glb.mjs --spec <file.json>`).
//
// When no overrides are passed, every parameter matches the exact baseline of
// Suzuran Hillside Shotengai & Ikkodate Town (`streets/web/models.js` & `street.js`).

export const TOWN_SPEC_VERSION = 1;

export const DEFAULT_TOWN_SPEC = Object.freeze({
  version: TOWN_SPEC_VERSION,
  name: 'Suzuran Hillside Town',
  seed: 0x5a7c19, // 5930009
  terrain: Object.freeze({
    toeZ: 136,
    crestZ: 588,
    peakY: 54.0,
    undulationScale: 1.0,
    ridgeGroves: true,
  }),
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
    ]),
  }),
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

const VALID_MODELS = new Set(['stack', 'abeno', 'pompidou', 'house', 'office']);
const VALID_MODES = new Set(['dotonbori', 'retail', 'yokocho', 'none']);
const VALID_WEATHER = new Set(['clear', 'cloudy', 'rain', 'snow', 'fog']);
const VALID_PRESETS = new Set(['street', 'shotengai', 'mall', 'overview', 'custom']);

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
    terrain: {
      toeZ,
      crestZ,
      peakY: num(t.peakY, DEFAULT_TOWN_SPEC.terrain.peakY, 0, 140),
      undulationScale: num(t.undulationScale, DEFAULT_TOWN_SPEC.terrain.undulationScale, 0, 3.0),
      ridgeGroves: bool(t.ridgeGroves, DEFAULT_TOWN_SPEC.terrain.ridgeGroves),
    },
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
 * so live ComfyUI slider edits to atmosphere/camera/plots update instantaneously
 * without rebuilding static street meshes unless terrain/road/district params changed.
 */
export function geometrySignature(spec) {
  const s = normalizeTownSpec(spec);
  return JSON.stringify({
    seed: s.seed,
    terrain: s.terrain,
    roads: s.roads,
    commercial: s.commercial,
    residential: s.residential,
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
