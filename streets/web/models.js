// The models the street viewer can load, plus the shared 3D hillside topography,
// winding Shotengai centerline, and PCG spatial anchors / exclusion zones used by
// `street.js`, `pcg-layers.js`, `main.js`, and `walk.js`.
import { DEFAULT_TOWN_SPEC, normalizeTownSpec } from './town-spec.js';

export const MODELS = [
  {
    id: 'stack',
    label: 'The Stack',
    meta: '301.8 m',
    asset: './assets/the_stack.optimized.glb',
    yaw: Math.PI,
  },
  {
    id: 'abeno',
    label: 'Abeno Harukas',
    meta: '300 m',
    asset: './assets/abeno_harukas.optimized.glb',
    yaw: Math.PI,
  },
  {
    id: 'pompidou',
    label: 'Centre Pompidou',
    meta: 'facade study',
    asset: './assets/centre_pompidou.optimized.glb',
    yaw: Math.PI,
  },
  {
    id: 'house',
    label: 'Highrise House',
    meta: 'residential',
    asset: './assets/highrise_house.optimized.glb',
    yaw: Math.PI,
    // Footprint centroid in glTF Y-up metres (Tower 1 is at origin, Tower 2 extends +X/-Z).
    centerOffset: { x: 56.7, z: -23.5 },
  },
  {
    id: 'office',
    label: 'Office Tower',
    meta: 'office study',
    asset: './assets/office_tower.optimized.glb',
    yaw: Math.PI,
  },
];

// Where a loaded model stands, in scene metres, front row first so the first
// pick is the one seen at the foot of the hill down the Shotengai.
// All nine plots sit on the flat lowland plain. A2/A3 are centered between the
// ±182 / ±460 avenues (x = ±321) and set back to z = 22 so large buildings like
// Highrise House stay cleanly north of the z = 112 elevated railway viaduct.
export const PLOTS = [
  { x: 0, z: 60 },
  { x: -321, z: 22 },
  { x: 321, z: 22 },
  { x: -330, z: -280 },
  { x: 0, z: -280 },
  { x: 330, z: -280 },
  { x: -330, z: -620 },
  { x: 0, z: -620 },
  { x: 330, z: -620 },
];
export const PLOT_CLEAR = 158;

/**
 * Computes world `(x, z)` for a model group on `plot` so models whose glTF origin
 * is off-center (e.g. Highrise House's twin-tower podium) center on `(plot.x, plot.z)`.
 */
export function resolvePlotPosition(plot, config, yawRad = 0) {
  const co = config?.centerOffset;
  if (!co) return { x: plot.x, z: plot.z };
  const c = Math.cos(yawRad);
  const s = Math.sin(yawRad);
  const rotX = co.x * c + co.z * s;
  const rotZ = -co.x * s + co.z * c;
  return { x: plot.x - rotX, z: plot.z - rotZ };
}

// Hillside parameters: flat basin around The Stack (z <= 136), rising gently
// southward (~50 m hill) across the commercial & residential districts.
export const HILL = {
  toeZ: DEFAULT_TOWN_SPEC.terrain.toeZ,
  crestZ: DEFAULT_TOWN_SPEC.terrain.crestZ,
  peakY: DEFAULT_TOWN_SPEC.terrain.peakY,
};

let _activeSpec = normalizeTownSpec(DEFAULT_TOWN_SPEC);
let _activeExclusionZones = [];
let _activeShrineWalkZones = [];
let _activeTramWalkZones = [];

function clamp01(v) {
  return v < 0 ? 0 : (v > 1 ? 1 : v);
}

function smoothstep(edge0, edge1, x) {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

export function getActiveTownSpec() {
  return _activeSpec;
}

/**
 * Evaluates a centripetal/uniform Catmull-Rom 2D spline through `controlPts` (`[[x, z], ...]`)
 * and returns evenly arc-sampled stations `[{ x, z, tx, tz, yaw, arc }, ...]`.
 */
export function sampleCatmullRom2D(controlPts, stepLen = 4.0) {
  if (!Array.isArray(controlPts) || controlPts.length < 2) return [];
  const pts = [];
  for (const p of controlPts) {
    if (!Array.isArray(p) || p.length < 2) continue;
    if (!pts.length || Math.hypot(p[0] - pts[pts.length - 1][0], p[1] - pts[pts.length - 1][1]) > 0.25) {
      pts.push([Number(p[0]), Number(p[1])]);
    }
  }
  if (pts.length < 2) return [];

  const raw = [];
  if (pts.length === 2) {
    const [x0, z0] = pts[0];
    const [x1, z1] = pts[1];
    const dist = Math.hypot(x1 - x0, z1 - z0);
    const n = Math.max(2, Math.ceil(dist / Math.max(1.0, stepLen)));
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      raw.push([x0 + (x1 - x0) * t, z0 + (z1 - z0) * t]);
    }
  } else {
    const getPt = (idx) => {
      if (idx < 0) {
        return [2 * pts[0][0] - pts[1][0], 2 * pts[0][1] - pts[1][1]];
      }
      if (idx >= pts.length) {
        const last = pts[pts.length - 1];
        const prev = pts[pts.length - 2];
        return [2 * last[0] - prev[0], 2 * last[1] - prev[1]];
      }
      return pts[idx];
    };
    for (let seg = 0; seg < pts.length - 1; seg++) {
      const p0 = getPt(seg - 1);
      const p1 = getPt(seg);
      const p2 = getPt(seg + 1);
      const p3 = getPt(seg + 2);
      const segDist = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
      const subSteps = Math.max(4, Math.ceil(segDist / Math.max(1.0, stepLen * 0.8)));
      const startK = seg === 0 ? 0 : 1;
      for (let k = startK; k <= subSteps; k++) {
        const t = k / subSteps;
        const t2 = t * t;
        const t3 = t2 * t;
        const x = 0.5 * (
          (2 * p1[0])
          + (-p0[0] + p2[0]) * t
          + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2
          + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3
        );
        const z = 0.5 * (
          (2 * p1[1])
          + (-p0[1] + p2[1]) * t
          + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2
          + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3
        );
        raw.push([x, z]);
      }
    }
  }

  const out = [];
  let arc = 0;
  for (let i = 0; i < raw.length; i++) {
    const [x, z] = raw[i];
    if (i > 0) {
      arc += Math.hypot(x - raw[i - 1][0], z - raw[i - 1][1]);
    }
    const prev = raw[Math.max(0, i - 1)];
    const next = raw[Math.min(raw.length - 1, i + 1)];
    let dx = next[0] - prev[0];
    let dz = next[1] - prev[1];
    const len = Math.hypot(dx, dz) || 1;
    dx /= len;
    dz /= len;
    out.push({
      x,
      z,
      tx: dx,
      tz: dz,
      yaw: Math.atan2(dx, dz),
      arc,
    });
  }
  return out;
}

/**
 * Rolling-stock fit for the elevated line: the track offsets, the car width and
 * the gap left between a car and the platform edge. Single source of truth —
 * the track builder (`pcg-layers.js`) and the station are both derived from it,
 * so a wider car can never silently start clipping the platform again.
 */
export const TRAM_FIT = Object.freeze({
  expressAbs: 2.05, // centre express tracks, measured off the line's centre line
  sidingAbs: 6.10, // outer platform sidings (`待避線`, passing sidings)
  carHalfWidth: 1.425, // 5500 series metro car, 2.85 m wide
  platformGap: 0.18, // clear air between the car side and the platform edge
});

/**
 * Resolves the sampled 2D centerline & station anchor for a `tram` PCG layer.
 */
export function resolveTramPath(layer) {
  let controlPts;
  if (layer.anchor === 'spline' && Array.isArray(layer.points) && layer.points.length >= 2) {
    controlPts = layer.points;
  } else {
    const z = layer.anchor === 'stack_forecourt' ? (layer.alongZ ?? 124) : (layer.alongZ ?? 124);
    const x0 = Math.min(layer.fromX ?? -604, layer.toX ?? 604);
    const x1 = Math.max(layer.fromX ?? -604, layer.toX ?? 604);
    controlPts = [
      [x0, z],
      [x1, z],
    ];
  }

  const samples = sampleCatmullRom2D(controlPts, 4.0);
  if (samples.length < 2) {
    return { samples: [], totalLength: 0, centerArc: 0, trackLayout: 'full_4track', isQuad: true, passingHalfLen: 132, station: null };
  }
  const totalLength = samples[samples.length - 1].arc;
  const trackLayout = layer.trackLayout ?? 'full_4track';
  const isQuad = trackLayout !== 'double_2track';
  const passingHalfLen = Math.max(70, Math.min(totalLength * 0.46, (layer.passingLoopLength ?? 264) * 0.5));

  const targetX = layer.stationX ?? 0;
  let bestIdx = Math.floor(samples.length * 0.5);
  let bestDist = Infinity;
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    if (s.arc < 34 || s.arc > totalLength - 34) continue;
    const d = Math.abs(s.x - targetX);
    if (d < bestDist) {
      bestDist = d;
      bestIdx = i;
    }
  }
  const stSample = samples[bestIdx];
  const centerArc = stSample.arc;

  let station = null;
  if (layer.withStation && totalLength >= 64) {
    const groundY = terrainHeightAt(stSample.x, stSample.z);
    const isElevated = layer.mode !== 'ground_tram' && (layer.deckHeight ?? 8.2) >= 4.2;
    const railBaseY = isElevated
      ? groundY + (layer.deckHeight ?? 8.2)
      : groundY + 0.14;
    station = {
      cx: stSample.x,
      cz: stSample.z,
      yaw: stSample.yaw,
      tx: stSample.tx,
      tz: stSample.tz,
      arc: centerArc,
      groundY,
      railBaseY,
      platformY: railBaseY + 0.92,
      length: isQuad ? 56.0 : 50.0,
      isElevated,
      isQuad,
      trackLayout,
      passingHalfLen,
      // Platform edge to the car side, measured off the track centre: the 5500
      // series car is 2.85 m wide (half 1.425), and its side must clear the
      // platform edge instead of eating into it (`TRAM_FIT.platformGap`).
      platInner: (isQuad ? TRAM_FIT.sidingAbs : TRAM_FIT.expressAbs) + TRAM_FIT.carHalfWidth + TRAM_FIT.platformGap,
      platOuter: isQuad ? 10.95 : 6.82,
      stairCenter: isQuad ? 12.22 : 8.15,
    };
  }

  return { samples, totalLength, centerArc, trackLayout, isQuad, passingHalfLen, station };
}

/**
 * Resolves world center `(cx, cz)`, `yaw` (radians, local +Z = Sando downhill approach),
 * terrace dimensions, and stair toe coordinates for a `shrine` PCG layer.
 */
export function resolveShrineAnchor(layer, spec = _activeSpec) {
  const s = layer.scale ?? 1.0;
  const terraceW = 28.0 * s;
  const terraceD = 26.0 * s;
  const halfD = terraceD * 0.5;
  const stairLen = layer.stairLength ?? 28.0;

  let cx;
  let cz;
  let yaw;
  if (layer.anchor === 'promenade_crest') {
    const promEnd = spec.roads.promenadeTo;
    const roadYaw = promenadeYaw(promEnd);
    yaw = Math.PI + roadYaw; // Local +Z points northward down the Shotengai
    const toeX = promenadeCenterX(promEnd);
    const toeZ = promEnd + 5.5;
    const distFromToe = halfD + stairLen;
    cx = toeX - distFromToe * Math.sin(yaw);
    cz = toeZ - distFromToe * Math.cos(yaw);
  } else {
    cx = layer.x ?? 0;
    cz = layer.z ?? 626;
    yaw = ((layer.yawDeg ?? 180) * Math.PI) / 180;
  }

  const baseGroundY = rawTerrainHeightAt(cx, cz);
  const terraceY = baseGroundY + (layer.elevationBoost ?? 3.2);
  const sinY = Math.sin(yaw);
  const cosY = Math.cos(yaw);
  const toeLz = halfD + stairLen;
  const toeX = cx + toeLz * sinY;
  const toeZ = cz + toeLz * cosY;
  const toeGroundY = rawTerrainHeightAt(toeX, toeZ) + 0.16;

  return {
    cx,
    cz,
    yaw,
    scale: s,
    terraceW,
    terraceD,
    stairLen,
    terraceY,
    baseGroundY,
    toeX,
    toeZ,
    toeGroundY,
  };
}

/**
 * Resolves world center `(cx, cz)`, `yaw` (radians, local +X = bridge span across road,
 * local +Z = along road), and base road elevation for an `overpass` PCG layer.
 */
export function resolveOverpassAnchor(layer, spec = _activeSpec) {
  const z = layer.alongZ ?? 466;
  let cx;
  let cz = z;
  let yaw;
  let defaultSpan = layer.span ?? 14.2;

  if (layer.anchor === 'promenade_t') {
    const clampedZ = Math.max(spec.roads.promenadeFrom + 16, Math.min(spec.roads.promenadeTo - 14, z));
    cz = clampedZ;
    cx = promenadeCenterX(cz);
    yaw = promenadeYaw(cz);
    const minPromSpan = (spec.roads.promenadeWidth + spec.roads.promenadeWalkRenderWidth - 0.55) * 2;
    defaultSpan = Math.max(layer.span ?? minPromSpan, spec.roads.promenadeWidth * 2 + 1.8);
  } else if (layer.anchor === 'secondary_west_t') {
    cx = secondaryAvenueX(-182, cz);
    yaw = secondaryAvenueYaw(-182, cz);
  } else if (layer.anchor === 'secondary_east_t') {
    cx = secondaryAvenueX(182, cz);
    yaw = secondaryAvenueYaw(182, cz);
  } else {
    cx = layer.x ?? 0;
    yaw = ((layer.yawDeg ?? 0) * Math.PI) / 180;
  }

  const baseRoadY = terrainHeightAt(cx, cz) + 0.11;
  return {
    cx,
    cz,
    yaw,
    span: defaultSpan,
    deckWidth: layer.deckWidth ?? 3.2,
    clearanceY: layer.clearanceY ?? 5.8,
    baseRoadY,
  };
}

function pushSampledPathExclusionZones(samples, halfWidth, ownerId) {
  if (!samples || samples.length < 2) return;
  const stride = 4; // ~16 m chords
  for (let i = 0; i < samples.length - 1; i += stride) {
    const A = samples[i];
    const B = samples[Math.min(samples.length - 1, i + stride)];
    const dx = B.x - A.x;
    const dz = B.z - A.z;
    const len = Math.hypot(dx, dz);
    if (len < 0.2) continue;
    _activeExclusionZones.push({
      kind: 'path_seg',
      ownerId,
      cx: (A.x + B.x) * 0.5,
      cz: (A.z + B.z) * 0.5,
      yaw: Math.atan2(dx, dz),
      halfW: halfWidth,
      halfD: len * 0.5 + 1.5,
    });
  }
}

function rebuildSpatialCaches() {
  _activeExclusionZones = [];
  _activeShrineWalkZones = [];
  _activeTramWalkZones = [];

  for (const layer of _activeSpec.pcgLayers ?? []) {
    if (!layer || !layer.enabled) continue;
    if (layer.kind === 'shrine') {
      const a = resolveShrineAnchor(layer, _activeSpec);
      const sinY = Math.sin(a.yaw);
      const cosY = Math.cos(a.yaw);
      // Full OBB covering sanctuary terrace + Sando stairway + sacred grove buffer
      const totalD = a.terraceD + a.stairLen + 8.0;
      const midOffsetZ = (a.stairLen - 4.0) * 0.5;
      _activeExclusionZones.push({
        kind: 'shrine',
        ownerId: layer.id,
        cx: a.cx + midOffsetZ * sinY,
        cz: a.cz + midOffsetZ * cosY,
        yaw: a.yaw,
        halfW: a.terraceW * 0.5 + 7.5,
        halfD: totalD * 0.5,
      });
      _activeShrineWalkZones.push(a);
    } else if (layer.kind === 'overpass') {
      const a = resolveOverpassAnchor(layer, _activeSpec);
      if (a.span * 0.5 > 7.9) {
        const stairExtraZ = layer.stairs !== 'none' ? 9.5 : 1.5;
        _activeExclusionZones.push({
          kind: 'overpass',
          ownerId: layer.id,
          cx: a.cx,
          cz: a.cz,
          yaw: a.yaw,
          halfW: a.span * 0.5 + 2.2,
          halfD: a.deckWidth * 0.5 + stairExtraZ,
        });
      }
    } else if (layer.kind === 'tram') {
      const resolved = resolveTramPath(layer);
      const baseCorridorHalfW = resolved.trackLayout === 'full_4track' ? 10.8 : 6.8;
      pushSampledPathExclusionZones(resolved.samples, baseCorridorHalfW, layer.id);
      if (resolved.trackLayout === 'passing_4track' && resolved.samples.length >= 2) {
        const loopSamples = resolved.samples.filter(
          (s) => Math.abs(s.arc - resolved.centerArc) <= resolved.passingHalfLen + 8,
        );
        pushSampledPathExclusionZones(loopSamples, 11.2, layer.id);
      }
      if (resolved.station) {
        const st = resolved.station;
        _activeExclusionZones.push({
          kind: 'tram_station',
          ownerId: layer.id,
          cx: st.cx,
          cz: st.cz,
          yaw: st.yaw,
          halfW: st.isElevated ? st.platOuter + 5.8 : st.platOuter + 2.6,
          halfD: st.length * 0.5 + 4.5,
        });
        if (st.isElevated) {
          _activeTramWalkZones.push(st);
        }
      }
    } else if (layer.kind === 'corridor') {
      const samples = sampleCatmullRom2D(layer.points, 4.0);
      const hasBuildings = layer.zone === 'shotengai' || layer.zone === 'yokocho' || layer.zone === 'residential';
      const lotMargin = hasBuildings ? 14.5 : (layer.zone === 'tree_boulevard' ? 4.2 : 1.6);
      const halfW = (layer.roadWidth ?? 6.4) * 0.5 + (layer.sidewalkWidth ?? 2.0) + lotMargin;
      pushSampledPathExclusionZones(samples, halfW, layer.id);
    }
  }
}

export function setActiveTownSpec(spec) {
  _activeSpec = normalizeTownSpec(spec ?? DEFAULT_TOWN_SPEC);
  HILL.toeZ = _activeSpec.terrain.toeZ;
  HILL.crestZ = _activeSpec.terrain.crestZ;
  HILL.peakY = _activeSpec.terrain.peakY;
  rebuildSpatialCaches();
  return _activeSpec;
}

/**
 * Checks whether world `(x, z)` falls inside any active PCG exclusion OBB (with `pad` metres margin).
 * Pass `ignoreOwnerId` so a PCG corridor can check collisions against *other* layers without blocking itself.
 */
export function insidePcgExclusionZone(x, z, pad = 0, ignoreOwnerId = null) {
  for (let i = 0; i < _activeExclusionZones.length; i++) {
    const zBox = _activeExclusionZones[i];
    if (ignoreOwnerId && zBox.ownerId === ignoreOwnerId) continue;
    const dx = x - zBox.cx;
    const dz = z - zBox.cz;
    const cos = Math.cos(zBox.yaw);
    const sin = Math.sin(zBox.yaw);
    // Inverse of LotContext: world = center + (lx*cos + lz*sin, -lx*sin + lz*cos)
    const lx = dx * cos - dz * sin;
    const lz = dx * sin + dz * cos;
    if (Math.abs(lx) <= zBox.halfW + pad && Math.abs(lz) <= zBox.halfD + pad) {
      return true;
    }
  }
  return false;
}

/**
 * Checks whether an overpass pier or stair occupies `z` along the main Shotengai promenade
 * so streetlamps, trees, and Shotengai arches avoid colliding with the footbridge.
 */
export function nearPromenadeOverpass(z, padZ = 5.5) {
  for (const layer of _activeSpec.pcgLayers ?? []) {
    if (!layer?.enabled || layer.kind !== 'overpass') continue;
    if (layer.anchor === 'promenade_t') {
      const stairPad = layer.stairs !== 'none' ? 10.5 : 3.0;
      if (Math.abs(z - layer.alongZ) < Math.max(padZ, layer.deckWidth * 0.5 + stairPad)) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Winding S-curve X centerline (metres) for the main hillside Shotengai boulevard:
 * - Meets the flat civic plaza squarely at x = 0 (z <= 136) facing The Stack.
 * - Curves gracefully westward (-14.4 m around z = 255) on the lower slope,
 *   sweeps diagonally across center (z ~ 374) up to an eastern arc (+15.7 m
 *   around z = 510), and eases gently near the hilltop crest.
 */
export function promenadeCenterX(z) {
  if (z <= HILL.toeZ) return 0;
  const endZ = Math.max(HILL.toeZ + 80, _activeSpec.roads.promenadeTo + 2);
  const u = clamp01((z - HILL.toeZ) / (endZ - HILL.toeZ));
  const env = smoothstep(0.0, 0.14, u) * (1.0 - 0.18 * smoothstep(0.86, 1.0, u));
  const amp = _activeSpec.roads.promenadeAmp;
  const freq = _activeSpec.roads.promenadeFreq;
  const subAmp = 2.4 * (amp / 17.0);
  const sCurve = -amp * Math.sin(u * Math.PI * freq) * (1.0 - 0.22 * u)
    + subAmp * Math.sin(u * Math.PI * (freq * 0.5));
  return env * sCurve;
}

/** Derivative dx/dz of the main hillside Shotengai centerline at z. */
export function promenadeSlopeDxDz(z) {
  if (z <= HILL.toeZ + 0.25) return 0;
  const eps = 0.5;
  return (promenadeCenterX(z + eps) - promenadeCenterX(z - eps)) / (2 * eps);
}

/** Second derivative d²x/dz² (approximate curvature) of the Shotengai centerline. */
export function promenadeCurvature(z) {
  if (z <= HILL.toeZ + 0.5) return 0;
  const eps = 1.0;
  return promenadeCenterX(z + eps) - 2 * promenadeCenterX(z) + promenadeCenterX(z - eps);
}

/** Heading yaw (radians around Y) of the main Shotengai tangent at z. */
export function promenadeYaw(z) {
  return Math.atan2(promenadeSlopeDxDz(z), 1);
}

/**
 * Bold Shotengai-style S-curve for secondary North-South avenues (`baseX` = ±182, ±460, ±600)
 * across both the lowland plain and the ~50 m hillside, keeping safe clearance
 * from all nine lowland architectural plazas while sweeping organically across the town.
 */
export function secondaryAvenueX(baseX, z) {
  const curveScale = _activeSpec.roads.secondaryCurveScale;
  const absX = Math.abs(baseX);
  const sign = baseX < 0 ? -1 : 1;
  const phase = baseX * 0.011 + (baseX < 0 ? 0.55 : -0.35);
  const hillBlend = smoothstep(HILL.toeZ - 28, HILL.toeZ + 88, z);

  // Lowland S-curve (z <= 136): smooth S-bends sized inside each plaza-free corridor
  const uLow = clamp01((z - (-716)) / (HILL.toeZ - (-716)));
  const lowS = -Math.sin(uLow * Math.PI * 2.0 + phase * 0.5) * 0.78
    + Math.sin(uLow * Math.PI * 1.0 + phase) * 0.22;
  let lowAmp;
  let lowBias = 0;
  if (absX < 250) {
    lowAmp = 7.2;
  } else if (absX < 520) {
    lowAmp = 6.2;
    lowBias = sign * 3.0;
  } else {
    lowAmp = 22.0;
  }

  // Hillside S-curve (z > 136): bold Shotengai-scale S-bends sweeping up the 50 m hill
  const endZ = Math.max(HILL.toeZ + 80, _activeSpec.roads.promenadeTo + 2);
  const u = clamp01((z - HILL.toeZ) / (endZ - HILL.toeZ));
  const env = smoothstep(0.0, 0.12, u) * (1.0 - 0.12 * smoothstep(0.88, 1.0, u));
  const hillS = -Math.sin(u * Math.PI * 1.85 + phase * 0.45) * (1.0 - 0.16 * u)
    + 0.24 * Math.sin(u * Math.PI * 0.95 - phase * 0.4);
  const hillAmp = (absX < 250 ? 21.0 : (absX < 520 ? 24.0 : 26.0)) * curveScale;
  const promCoupling = absX < 250 ? 0.35 : (absX < 520 ? 0.22 : 0.12);

  const lowOff = lowBias + lowAmp * curveScale * lowS;
  const hillOff = env * hillAmp * hillS + promenadeCenterX(z) * promCoupling;
  return baseX + lowOff * (1.0 - hillBlend) + hillOff * hillBlend;
}

export function secondaryAvenueYaw(baseX, z) {
  const eps = 0.5;
  const dxDz = (secondaryAvenueX(baseX, z + eps) - secondaryAvenueX(baseX, z - eps)) / (2 * eps);
  return Math.atan2(dxDz, 1);
}

/**
 * Bold Shotengai-style S-curve Z centerline (metres) for all East-West avenues
 * (both hillside `ewCrossZs` and lowland `northEwZs`).
 */
export function ewAvenueZ(baseZ, x) {
  const scale = _activeSpec.roads.ewCurveScale;
  const u = clamp01((x + 604) / 1208);
  const drift = (baseZ % 197) * 0.0022;
  const sCurve = (-Math.sin(u * Math.PI * 2.05 + drift) * 0.82
    + Math.sin(u * Math.PI * 3.6 - drift * 1.4) * 0.18) * scale;

  if (baseZ > 180) {
    const amp = baseZ >= 580 ? 15.5 : 19.5;
    return baseZ + amp * sCurve;
  }
  if (baseZ >= HILL.toeZ) {
    return baseZ + 4.0 + 5.2 * sCurve;
  }
  if (Math.abs(baseZ - (-452)) < 12) {
    return baseZ + 17.5 * sCurve;
  }
  if (baseZ <= -700) {
    return baseZ - 4.0 + 14.5 * sCurve;
  }
  if (Math.abs(baseZ - (-122)) < 10 || Math.abs(baseZ - (-362)) < 10) {
    return baseZ - 3.2 + 3.6 * sCurve;
  }
  if (Math.abs(baseZ - (-198)) < 10 || Math.abs(baseZ - (-538)) < 10) {
    return baseZ + 3.2 + 3.6 * sCurve;
  }
  return baseZ + 10.0 * sCurve;
}

/** Derivative dz/dx of an East-West avenue centerline at x. */
export function ewAvenueSlopeDzDx(baseZ, x) {
  const eps = 0.5;
  return (ewAvenueZ(baseZ, x + eps) - ewAvenueZ(baseZ, x - eps)) / (2 * eps);
}

/** Angle (radians) of an East-West avenue tangent relative to +X at x. */
export function ewAvenueAngle(baseZ, x) {
  return Math.atan2(ewAvenueSlopeDzDx(baseZ, x), 1);
}

/** Longitudinal ~50 m hill elevation profile along Z (0 m in the northern Stack basin). */
export function hillBaseProfileZ(z) {
  if (z <= HILL.toeZ) return 0;
  if (z <= HILL.crestZ) {
    const u = clamp01((z - HILL.toeZ) / (HILL.crestZ - HILL.toeZ));
    const s = u * u * (3 - 2 * u);
    const profile = 0.66 * Math.pow(u, 1.80) + 0.34 * s;
    const toe = smoothstep(0.0, 0.08, u);
    return HILL.peakY * profile * (0.20 + 0.80 * toe);
  }
  const crestSpan = Math.max(HILL.crestZ + 172, 760);
  const crest = (2.4 * (HILL.peakY / 54.0)) * smoothstep(HILL.crestZ, crestSpan, z);
  const southFade = 1.0 - smoothstep(Math.max(1020, crestSpan + 260), 2150, z);
  return (HILL.peakY + crest) * southFade;
}

function rawTerrainHeightAt(x, z) {
  if (z <= HILL.toeZ) return 0;
  const hz = hillBaseProfileZ(z);
  if (hz <= 1e-5) return 0;

  const absX = Math.abs(x);
  const envX = 1.0 - smoothstep(575, 1380, absX);
  if (envX <= 1e-5) return 0;

  const dProm = Math.abs(x - promenadeCenterX(z));
  const bench = smoothstep(20, 48, dProm);
  const flankFade = 1.0 - smoothstep(610, 960, absX);
  const zRamp = smoothstep(HILL.toeZ, HILL.toeZ + 92, z);
  const undul = _activeSpec.terrain.undulationScale * bench * flankFade * zRamp * (
    2.2 * Math.cos(x * 0.0052) + 1.25 * Math.sin(x * 0.0125 + z * 0.0075)
  );

  return Math.max(0, (hz + undul) * envX);
}

/**
 * Continuous 3D terrain elevation (metres) across the entire scene, including PCG
 * `terrainModifiers` (such as hilltop plateau flattening discs).
 */
export function terrainHeightAt(x, z) {
  let h = rawTerrainHeightAt(x, z);
  const mods = _activeSpec.terrainModifiers;
  if (mods && mods.length > 0) {
    for (let i = 0; i < mods.length; i++) {
      const m = mods[i];
      if (m.kind === 'flattenDisc') {
        const dist = Math.hypot(x - m.x, z - m.z);
        if (dist < m.outerRadius) {
          const targetH = Math.max(0, rawTerrainHeightAt(m.x, m.z) + (m.deltaY ?? 0));
          const w = 1.0 - smoothstep(m.innerRadius, m.outerRadius, dist);
          h = h + (targetH - h) * w;
        }
      }
    }
  }
  return h;
}

/** Slope pitch angle (radians) along Z at (x, z) for aligning vehicles and road markings. */
export function terrainPitchZAt(x, z) {
  const eps = 0.75;
  const dy = terrainHeightAt(x, z + eps) - terrainHeightAt(x, z - eps);
  return Math.atan2(dy, 2 * eps);
}

const PLAZA = { x0: -150, x1: 150, z0: -115, z1: 135, top: 0.12 };

export function groundHeightAt(x, z, currentFeetY = null, stepUp = 1.25) {
  let baseY;
  if (z <= HILL.toeZ) {
    const onPlaza = x > PLAZA.x0 && x < PLAZA.x1 && z > PLAZA.z0 && z < PLAZA.z1;
    baseY = (onPlaza ? PLAZA.top : 0) + 0.02;
  } else {
    const base = terrainHeightAt(x, z);
    const dProm = Math.abs(x - promenadeCenterX(z));
    const roadHalf = _activeSpec.roads.promenadeWidth;
    const walkLimit = roadHalf + _activeSpec.roads.promenadeWalkRenderWidth + 0.05;
    if (z <= _activeSpec.roads.promenadeTo + 6 && dProm < walkLimit) {
      baseY = base + (dProm > roadHalf ? 0.20 : 0.11) + 0.02;
    } else {
      baseY = base + 0.08;
    }
  }

  let bestY = baseY;
  const considerSurface = (surfY) => {
    if (currentFeetY === null || surfY <= currentFeetY + stepUp) {
      if (surfY > bestY) bestY = surfY;
    }
  };

  // 1. Walkable PCG shrine plateaus & stone stairs
  for (let i = 0; i < _activeShrineWalkZones.length; i++) {
    const s = _activeShrineWalkZones[i];
    const dx = x - s.cx;
    const dz = z - s.cz;
    const cos = Math.cos(s.yaw);
    const sin = Math.sin(s.yaw);
    const lx = dx * cos - dz * sin;
    const lz = dx * sin + dz * cos;
    const halfW = s.terraceW * 0.5;
    const halfD = s.terraceD * 0.5;
    if (Math.abs(lx) <= halfW && Math.abs(lz) <= halfD) {
      considerSurface(s.terraceY + 0.08);
    } else if (Math.abs(lx) <= 3.6 * s.scale && lz > halfD && lz <= halfD + s.stairLen) {
      const t = clamp01((lz - halfD) / Math.max(1, s.stairLen));
      considerSurface(s.terraceY * (1 - t) + s.toeGroundY * t + 0.06);
    }
  }

  // 2. Walkable Elevated Tram Station side platforms & North/South access stairs
  for (let i = 0; i < _activeTramWalkZones.length; i++) {
    const st = _activeTramWalkZones[i];
    const dx = x - st.cx;
    const dz = z - st.cz;
    const cos = Math.cos(st.yaw);
    const sin = Math.sin(st.yaw);
    // In LotContext(cx, cz, yaw): lx = lateral across tracks, lz = along tracks!
    const lx = dx * cos - dz * sin;
    const lz = dx * sin + dz * cos;
    const absLx = Math.abs(lx);
    const halfLen = st.length * 0.5;
    const pIn = (st.platInner ?? TRAM_FIT.expressAbs + TRAM_FIT.carHalfWidth + TRAM_FIT.platformGap) - 0.08;
    const pOut = (st.platOuter ?? 6.82) + 0.06;
    const sOut = (st.stairCenter ?? 8.15) + 1.35;
    if (absLx >= pIn && absLx <= pOut && Math.abs(lz) <= halfLen) {
      considerSurface(st.platformY + 0.06);
    }
    if (absLx > pOut && absLx <= sOut && lz >= -3.6 && lz <= 15.2) {
      if (lz <= 0) {
        considerSurface(st.platformY + 0.06);
      } else {
        const t = clamp01(lz / 14.5);
        considerSurface(st.platformY * (1 - t) + (st.groundY + 0.14) * t + 0.06);
      }
    }
  }

  return bestY;
}

rebuildSpatialCaches();
