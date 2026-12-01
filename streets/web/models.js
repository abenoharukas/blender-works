// The models the street viewer can load, plus the shared 3D hillside topography
// and winding Shotengai centerline used by `street.js`, `main.js`, and `walk.js`.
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
// All nine plots sit on the flat lowland plain (z <= 60, y = 0).
export const PLOTS = [
  { x: 0, z: 60 },
  { x: -330, z: 60 },
  { x: 330, z: 60 },
  { x: -330, z: -280 },
  { x: 0, z: -280 },
  { x: 330, z: -280 },
  { x: -330, z: -620 },
  { x: 0, z: -620 },
  { x: 330, z: -620 },
];
export const PLOT_CLEAR = 158;

// Hillside parameters: flat basin around The Stack (z <= 136), rising gently
// southward (~50 m hill) across the commercial & residential districts.
export const HILL = {
  toeZ: DEFAULT_TOWN_SPEC.terrain.toeZ,
  crestZ: DEFAULT_TOWN_SPEC.terrain.crestZ,
  peakY: DEFAULT_TOWN_SPEC.terrain.peakY,
};

let _activeSpec = normalizeTownSpec(DEFAULT_TOWN_SPEC);

export function getActiveTownSpec() {
  return _activeSpec;
}

export function setActiveTownSpec(spec) {
  _activeSpec = normalizeTownSpec(spec ?? DEFAULT_TOWN_SPEC);
  HILL.toeZ = _activeSpec.terrain.toeZ;
  HILL.crestZ = _activeSpec.terrain.crestZ;
  HILL.peakY = _activeSpec.terrain.peakY;
  return _activeSpec;
}

function clamp01(v) {
  return v < 0 ? 0 : (v > 1 ? 1 : v);
}

function smoothstep(edge0, edge1, x) {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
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
 * (both hillside `ewCrossZs` and lowland `northEwZs`). Hillside avenues share a
 * sympathetic sweeping S-bend (~38–42 m peak-to-peak) with subtle per-avenue
 * phase drift so neighboring blocks stay harmonious without pinching.
 */
export function ewAvenueZ(baseZ, x) {
  const scale = _activeSpec.roads.ewCurveScale;
  const u = clamp01((x + 604) / 1208);
  const drift = (baseZ % 197) * 0.0022;
  // Primary sweeping S-curve across the full town width + subtle secondary bend
  const sCurve = (-Math.sin(u * Math.PI * 2.05 + drift) * 0.82
    + Math.sin(u * Math.PI * 3.6 - drift * 1.4) * 0.18) * scale;

  if (baseZ > 180) {
    // Hillside E-W avenues (232, 324, 436, 526, 594): bold Shotengai-scale S-curve!
    const amp = baseZ >= 580 ? 15.5 : 19.5;
    return baseZ + amp * sCurve;
  }
  if (baseZ >= HILL.toeZ) {
    // Hillside toe avenue (144): curve clearly southward clear of the z = 135 plaza border
    return baseZ + 4.0 + 5.2 * sCurve;
  }
  // Lowland E-W avenues (-122, -198, -362, -452, -538, -714)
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

/**
 * Continuous 3D terrain elevation (metres) across the entire scene:
 * - Flat lowland (y = 0) across z <= 136 so The Stack and all 9 architectural plots sit on level ground.
 * - Broad ~50 m hill across the commercial & Ikkodate residential districts (z > 136),
 *   with a cross-level roadbed bench along the winding Shotengai and natural sculpted flanks.
 */
export function terrainHeightAt(x, z) {
  if (z <= HILL.toeZ) return 0;
  const hz = hillBaseProfileZ(z);
  if (hz <= 1e-5) return 0;

  const absX = Math.abs(x);
  const envX = 1.0 - smoothstep(575, 1380, absX);
  if (envX <= 1e-5) return 0;

  // Keep a level roadbed bench across the main winding Shotengai corridor (±20 m)
  // so left/right sidewalks, crosswalks, and entrance arches stand plumb without cross-tilt.
  const dProm = Math.abs(x - promenadeCenterX(z));
  const bench = smoothstep(20, 48, dProm);
  const flankFade = 1.0 - smoothstep(610, 960, absX);
  const zRamp = smoothstep(HILL.toeZ, HILL.toeZ + 92, z);
  const undul = _activeSpec.terrain.undulationScale * bench * flankFade * zRamp * (
    2.2 * Math.cos(x * 0.0052) + 1.25 * Math.sin(x * 0.0125 + z * 0.0075)
  );

  return Math.max(0, (hz + undul) * envX);
}

/** Slope pitch angle (radians) along Z at (x, z) for aligning vehicles and road markings. */
export function terrainPitchZAt(x, z) {
  const eps = 0.75;
  const dy = terrainHeightAt(x, z + eps) - terrainHeightAt(x, z - eps);
  return Math.atan2(dy, 2 * eps);
}

// The plaza slab the front row stands on: its top face is 0.12 m above the
// lowland ground, and a model grounded at 0 would z-fight with it.
const PLAZA = { x0: -150, x1: 150, z0: -115, z1: 135, top: 0.12 };

export function groundHeightAt(x, z) {
  if (z <= HILL.toeZ) {
    const onPlaza = x > PLAZA.x0 && x < PLAZA.x1 && z > PLAZA.z0 && z < PLAZA.z1;
    return (onPlaza ? PLAZA.top : 0) + 0.02;
  }
  const base = terrainHeightAt(x, z);
  const dProm = Math.abs(x - promenadeCenterX(z));
  const roadHalf = _activeSpec.roads.promenadeWidth;
  const walkLimit = roadHalf + _activeSpec.roads.promenadeWalkRenderWidth + 0.05;
  if (z <= _activeSpec.roads.promenadeTo + 6 && dProm < walkLimit) {
    return base + (dProm > roadHalf ? 0.20 : 0.11) + 0.02;
  }
  return base + 0.08;
}
