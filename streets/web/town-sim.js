// Pure-JS town simulation shared by both Web (Three.js) and native street-nsgo (moejs).
// Contains:
// 1. Closed-loop road traffic circuits (continuous driving with smooth cornering & headway)
// 2. Cinematic observation-deck tour keyframe timeline (STACK_SUNSET_KEYFRAMES)

function simClamp01(t) {
  return t < 0 ? 0 : (t > 1 ? 1 : t);
}

function simSmoothstep(e0, e1, x) {
  const t = simClamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
}

function simSmootherstep(t) {
  const x = simClamp01(t);
  return x * x * x * (x * (x * 6 - 15) + 10);
}

function simLerp(a, b, t) {
  return a + (b - a) * t;
}

export function simPromenadeCenterX(z) {
  const toeZ = 136.0;
  const endZ = 598.0;
  if (z <= toeZ) return 0;
  const u = simClamp01((z - toeZ) / (endZ - toeZ));
  const env = simSmoothstep(0.0, 0.14, u) * (1.0 - 0.18 * simSmoothstep(0.86, 1.0, u));
  const sCurve = -17.0 * Math.sin(u * Math.PI * 1.84) * (1.0 - 0.22 * u) + 2.4 * Math.sin(u * Math.PI * 0.92);
  return env * sCurve;
}

export function simSecondaryAvenueX(baseX, z) {
  const toeZ = 136.0;
  const endZ = 598.0;
  const absX = Math.abs(baseX);
  const sign = baseX < 0 ? -1 : 1;
  const phase = baseX * 0.011 + (baseX < 0 ? 0.55 : -0.35);
  const hillBlend = simSmoothstep(toeZ - 28, toeZ + 88, z);

  const uLow = simClamp01((z - (-716)) / (toeZ - (-716)));
  const lowS = -Math.sin(uLow * Math.PI * 2.0 + phase * 0.5) * 0.78 + Math.sin(uLow * Math.PI * 1.0 + phase) * 0.22;
  let lowAmp = 22.0;
  let lowBias = 0;
  if (absX < 250) {
    lowAmp = 7.2;
  } else if (absX < 520) {
    lowAmp = 6.2;
    lowBias = sign * 3.0;
  }

  const u = simClamp01((z - toeZ) / (endZ - toeZ));
  const env = simSmoothstep(0.0, 0.12, u) * (1.0 - 0.12 * simSmoothstep(0.88, 1.0, u));
  const hillS = -Math.sin(u * Math.PI * 1.85 + phase * 0.45) * (1.0 - 0.16 * u) + 0.24 * Math.sin(u * Math.PI * 0.95 - phase * 0.4);
  const hillAmp = absX < 250 ? 21.0 : (absX < 520 ? 24.0 : 26.0);
  const promCoupling = absX < 250 ? 0.35 : (absX < 520 ? 0.22 : 0.12);

  const lowOff = lowBias + lowAmp * lowS;
  const hillOff = env * hillAmp * hillS + simPromenadeCenterX(z) * promCoupling;
  return baseX + lowOff * (1.0 - hillBlend) + hillOff * hillBlend;
}

export function simEwAvenueZ(baseZ, x) {
  const u = simClamp01((x + 604) / 1208);
  const drift = (baseZ % 197) * 0.0022;
  const sCurve = -Math.sin(u * Math.PI * 2.05 + drift) * 0.82 + Math.sin(u * Math.PI * 3.6 - drift * 1.4) * 0.18;
  if (baseZ > 180) {
    const amp = baseZ >= 580 ? 15.5 : 19.5;
    return baseZ + amp * sCurve;
  }
  if (baseZ >= 136) {
    return baseZ + 4.0 + 5.2 * sCurve;
  }
  return baseZ + 10.0 * sCurve;
}

export function simTerrainHeightAt(x, z) {
  const toeZ = 136.0;
  const crestZ = 588.0;
  const peakY = 54.0;
  if (z <= toeZ) return 0;
  let hz;
  if (z <= crestZ) {
    const u = simClamp01((z - toeZ) / (crestZ - toeZ));
    const s = u * u * (3 - 2 * u);
    const profile = 0.66 * Math.pow(u, 1.80) + 0.34 * s;
    const toe = simSmoothstep(0.0, 0.08, u);
    hz = peakY * profile * (0.20 + 0.80 * toe);
  } else {
    const crestSpan = Math.max(crestZ + 172.0, 760.0);
    const crest = 2.4 * simSmoothstep(crestZ, crestSpan, z);
    const southFade = 1.0 - simSmoothstep(Math.max(1020.0, crestSpan + 260.0), 2150.0, z);
    hz = (peakY + crest) * southFade;
  }
  const absX = Math.abs(x);
  const envX = 1.0 - simSmoothstep(575.0, 1380.0, absX);
  if (hz <= 1e-5 || envX <= 1e-5) return 0;
  const dProm = Math.abs(x - simPromenadeCenterX(z));
  const bench = simSmoothstep(20.0, 48.0, dProm);
  const flankFade = 1.0 - simSmoothstep(610.0, 960.0, absX);
  const zRamp = simSmoothstep(toeZ, toeZ + 92.0, z);
  const undul = bench * flankFade * zRamp * (2.2 * Math.cos(x * 0.0052) + 1.25 * Math.sin(x * 0.0125 + z * 0.0075));
  return Math.max(0, (hz + undul) * envX);
}

function buildClosedLoop(segments, cornerRadius = 6.5) {
  // Sample each road segment into polylines, trim cornerRadius at both ends, and join with quadratic arcs.
  const segPts = segments.map((seg) => {
    const pts = [];
    const n = seg.steps || 48;
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      pts.push(seg.sample(t));
    }
    return pts;
  });

  const trimStart = (pts, r) => {
    let acc = 0;
    for (let i = 0; i < pts.length - 1; i++) {
      const dx = pts[i + 1][0] - pts[i][0];
      const dz = pts[i + 1][1] - pts[i][1];
      const d = Math.hypot(dx, dz);
      if (acc + d >= r) {
        const u = (r - acc) / Math.max(1e-5, d);
        return [[pts[i][0] + dx * u, pts[i][1] + dz * u], ...pts.slice(i + 1)];
      }
      acc += d;
    }
    return pts;
  };

  const trimEnd = (pts, r) => {
    let acc = 0;
    for (let i = pts.length - 1; i > 0; i--) {
      const dx = pts[i][0] - pts[i - 1][0];
      const dz = pts[i][1] - pts[i - 1][1];
      const d = Math.hypot(dx, dz);
      if (acc + d >= r) {
        const u = (r - acc) / Math.max(1e-5, d);
        return [...pts.slice(0, i), [pts[i][0] - dx * u, pts[i][1] - dz * u]];
      }
      acc += d;
    }
    return pts;
  };

  const trimmed = segPts.map((pts) => {
    const a = trimStart(pts, cornerRadius);
    return trimEnd(a, cornerRadius);
  });

  const ring = [];
  for (let s = 0; s < trimmed.length; s++) {
    const cur = trimmed[s];
    const next = trimmed[(s + 1) % trimmed.length];
    const corner = segPts[s][segPts[s].length - 1];
    for (let i = 0; i < cur.length; i++) ring.push(cur[i]);
    const p0 = cur[cur.length - 1];
    const p2 = next[0];
    const arcSteps = 5;
    for (let k = 1; k < arcSteps; k++) {
      const u = k / arcSteps;
      const omt = 1 - u;
      ring.push([
        omt * omt * p0[0] + 2 * omt * u * corner[0] + u * u * p2[0],
        omt * omt * p0[1] + 2 * omt * u * corner[1] + u * u * p2[1],
      ]);
    }
  }

  const n = ring.length;
  const arc = new Array(n + 1);
  arc[0] = 0;
  for (let i = 0; i < n; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % n];
    arc[i + 1] = arc[i] + Math.hypot(b[0] - a[0], b[1] - a[1]);
  }
  const totalLen = arc[n];

  return {
    pts: ring,
    arc,
    totalLen,
    sample(s, laneOffset, yOffset) {
      let wrapped = s % totalLen;
      if (wrapped < 0) wrapped += totalLen;
      let lo = 0;
      let hi = n - 1;
      while (lo + 1 < hi) {
        const mid = (lo + hi) >> 1;
        if (arc[mid] <= wrapped) lo = mid;
        else hi = mid;
      }
      const a = ring[lo];
      const b = ring[(lo + 1) % n];
      const segLen = Math.max(1e-5, arc[lo + 1] - arc[lo]);
      const u = (wrapped - arc[lo]) / segLen;
      const px = a[0] + (b[0] - a[0]) * u;
      const pz = a[1] + (b[1] - a[1]) * u;

      // Smoothed tangent across +-2 m for cornering stability
      const sPrev = wrapped - 2.0;
      const sNext = wrapped + 2.0;
      const evalRaw = (ss) => {
        let w = ss % totalLen;
        if (w < 0) w += totalLen;
        let l = 0;
        let h = n - 1;
        while (l + 1 < h) {
          const m = (l + h) >> 1;
          if (arc[m] <= w) l = m;
          else h = m;
        }
        const pa = ring[l];
        const pb = ring[(l + 1) % n];
        const sl = Math.max(1e-5, arc[l + 1] - arc[l]);
        const uu = (w - arc[l]) / sl;
        return [pa[0] + (pb[0] - pa[0]) * uu, pa[1] + (pb[1] - pa[1]) * uu];
      };
      const q0 = evalRaw(sPrev);
      const q1 = evalRaw(sNext);
      let tx = q1[0] - q0[0];
      let tz = q1[1] - q0[1];
      const tLen = Math.hypot(tx, tz) || 1;
      tx /= tLen;
      tz /= tLen;

      const cx = px + laneOffset * tz;
      const cz = pz - laneOffset * tx;
      const cy = simTerrainHeightAt(cx, cz) + yOffset;
      const yaw = Math.atan2(tx, tz);

      const d = 1.1;
      const dhF = simTerrainHeightAt(cx + tx * d, cz + tz * d) - simTerrainHeightAt(cx - tx * d, cz - tz * d);
      const rx = tz;
      const rz = -tx;
      const dhR = simTerrainHeightAt(cx + rx * d, cz + rz * d) - simTerrainHeightAt(cx - rx * d, cz - rz * d);

      return {
        x: cx,
        y: cy,
        z: cz,
        yaw,
        pitch: -Math.atan2(dhF, 2 * d),
        roll: Math.atan2(dhR, 2 * d),
      };
    },
  };
}

function createSimRng(seed) {
  let s = (seed >>> 0) || 1;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

export function createClosedLoopTrafficSim({
  seed = 1337,
  availableModels = ['nbox', 'r32', 'fc3s', 'century'],
} = {}) {
  const loops = [
    // 1. East Hillside Loop (Promenade S -> EW 526 E -> NS +182 N -> EW 144 W)
    {
      laneOffset: 2.0,
      yOffset: 0.102,
      count: 8,
      baseSpeed: 7.4,
      loop: buildClosedLoop([
        { steps: 64, sample: (t) => { const z = simLerp(144, 526, t); return [simPromenadeCenterX(z), z]; } },
        { steps: 32, sample: (t) => { const x = simLerp(simPromenadeCenterX(526), simSecondaryAvenueX(182, 526), t); return [x, simEwAvenueZ(526, x)]; } },
        { steps: 64, sample: (t) => { const z = simLerp(526, 144, t); return [simSecondaryAvenueX(182, z), z]; } },
        { steps: 32, sample: (t) => { const x = simLerp(simSecondaryAvenueX(182, 144), simPromenadeCenterX(144), t); return [x, simEwAvenueZ(144, x)]; } },
      ]),
    },
    // 2. West Hillside Loop (Promenade N -> EW 144 W -> NS -182 S -> EW 526 E)
    {
      laneOffset: 2.0,
      yOffset: 0.102,
      count: 8,
      baseSpeed: 7.2,
      loop: buildClosedLoop([
        { steps: 64, sample: (t) => { const z = simLerp(526, 144, t); return [simPromenadeCenterX(z), z]; } },
        { steps: 32, sample: (t) => { const x = simLerp(simPromenadeCenterX(144), simSecondaryAvenueX(-182, 144), t); return [x, simEwAvenueZ(144, x)]; } },
        { steps: 64, sample: (t) => { const z = simLerp(144, 526, t); return [simSecondaryAvenueX(-182, z), z]; } },
        { steps: 32, sample: (t) => { const x = simLerp(simSecondaryAvenueX(-182, 526), simPromenadeCenterX(526), t); return [x, simEwAvenueZ(526, x)]; } },
      ]),
    },
    // 3. Mid-Hill Cross Loop (EW 232 E -> NS +182 S -> EW 436 W -> NS -182 N)
    {
      laneOffset: 1.9,
      yOffset: 0.098,
      count: 6,
      baseSpeed: 8.8,
      loop: buildClosedLoop([
        { steps: 48, sample: (t) => { const x = simLerp(simSecondaryAvenueX(-182, 232), simSecondaryAvenueX(182, 232), t); return [x, simEwAvenueZ(232, x)]; } },
        { steps: 40, sample: (t) => { const z = simLerp(232, 436, t); return [simSecondaryAvenueX(182, z), z]; } },
        { steps: 48, sample: (t) => { const x = simLerp(simSecondaryAvenueX(182, 436), simSecondaryAvenueX(-182, 436), t); return [x, simEwAvenueZ(436, x)]; } },
        { steps: 40, sample: (t) => { const z = simLerp(436, 232, t); return [simSecondaryAvenueX(-182, z), z]; } },
      ]),
    },
    // 4. Lowland Civic Loop (EW -122 E -> NS +182 S -> EW 144 W -> NS -182 N)
    {
      laneOffset: 1.9,
      yOffset: 0.098,
      count: 6,
      baseSpeed: 9.2,
      loop: buildClosedLoop([
        { steps: 48, sample: (t) => { const x = simLerp(simSecondaryAvenueX(-182, -122), simSecondaryAvenueX(182, -122), t); return [x, simEwAvenueZ(-122, x)]; } },
        { steps: 40, sample: (t) => { const z = simLerp(-122, 144, t); return [simSecondaryAvenueX(182, z), z]; } },
        { steps: 48, sample: (t) => { const x = simLerp(simSecondaryAvenueX(182, 144), simSecondaryAvenueX(-182, 144), t); return [x, simEwAvenueZ(144, x)]; } },
        { steps: 40, sample: (t) => { const z = simLerp(144, -122, t); return [simSecondaryAvenueX(-182, z), z]; } },
      ]),
    },
  ];

  const pool = [];
  if (availableModels.includes('nbox')) pool.push('nbox', 'nbox', 'nbox');
  if (availableModels.includes('r32')) pool.push('r32', 'r32');
  if (availableModels.includes('fc3s')) pool.push('fc3s', 'fc3s');
  if (availableModels.includes('century')) pool.push('century');

  const rnd = createSimRng((seed >>> 0) + 911);
  const cars = [];
  for (let li = 0; li < loops.length; li++) {
    const spec = loops[li];
    const loopCars = [];
    const totalLen = spec.loop.totalLen;
    for (let i = 0; i < spec.count; i++) {
      const modelKey = pool[Math.floor(rnd() * pool.length)];
      const colorSeed = rnd();
      const s = ((i + 0.15 + rnd() * 0.55) / spec.count) * totalLen;
      const speedMul = (modelKey === 'r32' || modelKey === 'fc3s') ? (1.06 + rnd() * 0.14) : (0.92 + rnd() * 0.14);
      const pose = spec.loop.sample(s, spec.laneOffset, spec.yOffset);
      const car = {
        loopSpec: spec,
        loopCars,
        modelKey,
        colorSeed,
        s,
        speed: spec.baseSpeed * speedMul,
        x: pose.x,
        y: pose.y,
        z: pose.z,
        yaw: pose.yaw,
        pitch: pose.pitch,
        roll: pose.roll,
      };
      loopCars.push(car);
      cars.push(car);
    }
  }

  const MIN_HEADWAY = 14.0;

  return {
    cars,
    step(dt) {
      const clampedDt = Math.min(Math.max(dt || 0, 0), 0.1);
      if (clampedDt <= 0) return cars;
      for (let i = 0; i < cars.length; i++) {
        const car = cars[i];
        const { loopSpec, loopCars } = car;
        const totalLen = loopSpec.loop.totalLen;
        let move = car.speed * clampedDt;
        if (loopCars.length > 1) {
          let minAhead = Infinity;
          for (let j = 0; j < loopCars.length; j++) {
            const other = loopCars[j];
            if (other === car) continue;
            let dist = (other.s - car.s) % totalLen;
            if (dist < 0) dist += totalLen;
            if (dist > 0 && dist < minAhead) minAhead = dist;
          }
          if (minAhead < MIN_HEADWAY) {
            move *= Math.max(0.15, (minAhead - 7.5) / (MIN_HEADWAY - 7.5));
          }
        }
        car.s = (car.s + move) % totalLen;
        const pose = loopSpec.loop.sample(car.s, loopSpec.laneOffset, loopSpec.yOffset);
        car.x = pose.x;
        car.y = pose.y;
        car.z = pose.z;
        car.yaw = pose.yaw;
        car.pitch = pose.pitch;
        car.roll = pose.roll;
      }
      return cars;
    },
  };
}

export const STACK_SUNSET_KEYFRAMES = [
  { t: 0.0,  pos: [51.50, 41.84, 48.0], yawDeg: 188.0, pitchDeg: 2.00, hour: 9.5 },
  { t: 2.8,  pos: [51.60, 41.84, 53.5], yawDeg: 194.0, pitchDeg: 1.50, hour: 10.6 },
  { t: 7.8,  pos: [51.75, 41.84, 76.8], yawDeg: 212.0, pitchDeg: 1.00, hour: 14.2 },
  { t: 11.8, pos: [51.75, 41.84, 77.2], yawDeg: 234.0, pitchDeg: 3.00, hour: 17.56 },
  { t: 13.8, pos: [51.75, 41.84, 77.2], yawDeg: 232.0, pitchDeg: 2.20, hour: 19.25 },
  { t: 15.8, pos: [51.75, 41.84, 77.2], yawDeg: 212.0, pitchDeg: 1.40, hour: 22.85 },
  { t: 18.0, pos: [51.75, 41.84, 77.2], yawDeg: 182.0, pitchDeg: 1.15, hour: 23.15 },
];

export function sampleTourTimeline(timeSec, keyframes = STACK_SUNSET_KEYFRAMES) {
  if (timeSec <= keyframes[0].t) {
    const k = keyframes[0];
    return { pos: k.pos.slice(), yawDeg: k.yawDeg, pitchDeg: k.pitchDeg, hour: k.hour, walking: false, moveWeight: 0 };
  }
  const last = keyframes[keyframes.length - 1];
  if (timeSec >= last.t) {
    return { pos: last.pos.slice(), yawDeg: last.yawDeg, pitchDeg: last.pitchDeg, hour: last.hour, walking: false, moveWeight: 0 };
  }
  let i = 0;
  while (i < keyframes.length - 2 && timeSec > keyframes[i + 1].t) i++;
  const a = keyframes[i];
  const b = keyframes[i + 1];
  const rawU = simClamp01((timeSec - a.t) / Math.max(1e-4, b.t - a.t));
  const u = simSmootherstep(rawU);
  const pos = [
    simLerp(a.pos[0], b.pos[0], u),
    simLerp(a.pos[1], b.pos[1], u),
    simLerp(a.pos[2], b.pos[2], u),
  ];
  const dYaw = ((b.yawDeg - a.yawDeg + 540) % 360) - 180;
  const yawDeg = a.yawDeg + dYaw * u;
  const pitchDeg = simLerp(a.pitchDeg, b.pitchDeg, u);
  const hour = simLerp(a.hour, b.hour, u);
  const moveDist = Math.hypot(b.pos[0] - a.pos[0], b.pos[2] - a.pos[2]);
  const walking = moveDist > 1.0 && rawU > 0.02 && rawU < 0.98;
  return { pos, yawDeg, pitchDeg, hour, walking, moveWeight: walking ? Math.sin(rawU * Math.PI) : 0 };
}
