import * as THREE from 'three/webgpu';
import { loadCleanVehicles } from './japanese-buildings.js';
import {
  terrainHeightAt,
  promenadeCenterX,
  promenadeYaw,
  secondaryAvenueX,
  secondaryAvenueYaw,
  ewAvenueZ,
  ewAvenueAngle,
} from './models.js';

function createRng(seed) {
  let s = (seed >>> 0) || 1;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function buildCleanCarMesh(proto, modelKey, bodyMat, mats) {
  const group = new THREE.Group();
  group.name = `road_car_${modelKey}`;

  const matOf = (bucket, fallback) => (bucket?.material ?? fallback?.material ?? null);
  const glassMat = matOf(mats.carGlass, mats.shopGlass);
  const clearLensMat = matOf(mats.carClearLens, mats.shopGlass);
  const trimBlackMat = matOf(mats.carTrimBlack, mats.darkMetal);
  const underMat = matOf(mats.carUndercarriage, mats.darkMetal);
  const tireMat = matOf(mats.carTire, mats.darkMetal);
  const wheelWhiteMat = matOf(mats.vendWhite, mats.carWhite);
  const silverMat = matOf(mats.silverMetal, mats.darkMetal);
  const amberMat = matOf(mats.carAmber, mats.tactileYellow);
  const headOnMat = matOf(mats.carHeadlampOn, mats.warmLamp);
  const tailOnMat = matOf(mats.carTaillampOn, mats.accentRed);
  const plateMat = (modelKey === 'r32' || modelKey === 'fc3s' || modelKey === 'century')
    ? matOf(mats.carPlateWhite, mats.vendWhite)
    : matOf(mats.keiPlateYellow, mats.vendWhite);

  const addPart = (geo, mat, castShadow = true, receiveShadow = true) => {
    if (!geo || !mat) return;
    const mesh = new THREE.Mesh(geo, mat);
    mesh.castShadow = castShadow;
    mesh.receiveShadow = receiveShadow;
    group.add(mesh);
  };

  addPart(proto.body, bodyMat, true, true);
  addPart(proto.glass, glassMat, false, false);
  addPart(proto.trimBlack, trimBlackMat, true, true);
  addPart(proto.undercarriage, underMat, true, true);
  addPart(proto.headlamp, headOnMat, true, true);
  addPart(proto.taillamp, tailOnMat, true, true);
  addPart(proto.wheelTire, tireMat, true, true);
  addPart(proto.wheelWhite, wheelWhiteMat, true, true);
  addPart(proto.clearLens, clearLensMat, false, false);
  addPart(proto.silver, silverMat, true, true);
  addPart(proto.amber, amberMat, true, true);
  addPart(proto.wheelRim, silverMat, true, true);
  addPart(proto.plateBacking, trimBlackMat, true, true);
  addPart(proto.plateFace, plateMat, true, true);

  return group;
}

function sampleLanePose(lane, s) {
  let x = 0;
  let z = 0;
  let tx = 0;
  let tz = 1;
  let yaw = 0;

  if (lane.kind === 'promenade') {
    z = s;
    x = promenadeCenterX(z);
    const roadYaw = promenadeYaw(z);
    tx = Math.sin(roadYaw);
    tz = Math.cos(roadYaw);
    yaw = lane.dir > 0 ? roadYaw : roadYaw + Math.PI;
  } else if (lane.kind === 'ns') {
    z = s;
    x = secondaryAvenueX(lane.baseCoord, z);
    const roadYaw = secondaryAvenueYaw(lane.baseCoord, z);
    tx = Math.sin(roadYaw);
    tz = Math.cos(roadYaw);
    yaw = lane.dir > 0 ? roadYaw : roadYaw + Math.PI;
  } else {
    x = s;
    z = ewAvenueZ(lane.baseCoord, x);
    const roadAngle = ewAvenueAngle(lane.baseCoord, x);
    tx = Math.cos(roadAngle);
    tz = Math.sin(roadAngle);
    yaw = lane.dir > 0 ? Math.PI * 0.5 - roadAngle : -Math.PI * 0.5 - roadAngle;
  }

  // Japanese left-hand traffic offset:
  // Moving forward along (dir * tx, dir * tz), left side of the road is (-dir * tz, +dir * tx)
  // Wait: in street.js:
  //   promenade +Z (dir=+1): x + 2.15*tz, z - 2.15*tx (which is right-hand in +X/+Z screen? No, +X is left when looking toward +Z from camera, or let's match street.js verbatim!)
  // Let's match street.js verbatim:
  //   promenade dir=+1 (+Z): +laneOffset * tz, -laneOffset * tx
  //   promenade dir=-1 (-Z): -laneOffset * tz, +laneOffset * tx
  //   ew dir=+1 (+X): +laneOffset * tz, -laneOffset * tx (where tx=cos(a), tz=sin(a), wait: in street.js ew1 is yaw=PI/2-a -> +X, x + 1.9*tz, z - 1.9*tx)
  const off = lane.dir * lane.laneOffset;
  const cx = x + off * tz;
  const cz = z - off * tx;
  const cy = terrainHeightAt(cx, cz) + lane.yOffset;

  const fx = Math.sin(yaw);
  const fz = Math.cos(yaw);
  const rx = Math.cos(yaw);
  const rz = -Math.sin(yaw);
  const d = 1.1;
  const dhF = terrainHeightAt(cx + fx * d, cz + fz * d) - terrainHeightAt(cx - fx * d, cz - fz * d);
  const dhR = terrainHeightAt(cx + rx * d, cz + rz * d) - terrainHeightAt(cx - rx * d, cz - rz * d);

  return {
    x: cx,
    y: cy,
    z: cz,
    yaw,
    pitch: -Math.atan2(dhF, 2 * d),
    roll: Math.atan2(dhR, 2 * d),
  };
}

export async function createRoadTraffic({ mats, spec }) {
  const group = new THREE.Group();
  group.name = 'road_traffic';

  const empty = {
    group,
    update() {},
    dispose() {},
    get hasCars() { return false; },
  };

  if (!mats || !spec?.roads?.roadCars || spec.baseMode === 'terrain_only') {
    return empty;
  }

  const vehiclesProto = await loadCleanVehicles();
  if (!vehiclesProto || (!vehiclesProto.nbox && !vehiclesProto.r32 && !vehiclesProto.fc3s && !vehiclesProto.century)) {
    return empty;
  }

  const palette = mats.carPalette ?? [];
  if (!palette.length) return empty;

  const rnd = createRng((spec.seed ?? 1337) + 911);
  const lanes = [];

  const promFrom = Math.max(0, (spec.roads.promenadeFrom ?? 80) + 14);
  const promTo = Math.max(promFrom + 40, (spec.roads.promenadeTo ?? 540) - 14);
  lanes.push(
    { kind: 'promenade', baseCoord: 0, dir: 1, sMin: promFrom, sMax: promTo, laneOffset: 2.15, yOffset: 0.105, count: 4, baseSpeed: 6.2 },
    { kind: 'promenade', baseCoord: 0, dir: -1, sMin: promFrom, sMax: promTo, laneOffset: 2.15, yOffset: 0.105, count: 4, baseSpeed: 6.4 },
  );

  const nsXs = Array.isArray(spec.roads.nsAvenueXs) ? spec.roads.nsAvenueXs : [-182, 182];
  for (const ax of nsXs) {
    lanes.push(
      { kind: 'ns', baseCoord: ax, dir: 1, sMin: 70, sMax: 530, laneOffset: 1.9, yOffset: 0.10, count: 2, baseSpeed: 9.2 },
      { kind: 'ns', baseCoord: ax, dir: -1, sMin: 70, sMax: 530, laneOffset: 1.9, yOffset: 0.10, count: 2, baseSpeed: 9.0 },
    );
  }

  const ewZs = Array.isArray(spec.roads.ewCrossZs) ? spec.roads.ewCrossZs : [232, 324, 436];
  for (const az of ewZs) {
    lanes.push(
      { kind: 'ew', baseCoord: az, dir: 1, sMin: -200, sMax: 200, laneOffset: 1.9, yOffset: 0.096, count: 2, baseSpeed: 8.6 },
      { kind: 'ew', baseCoord: az, dir: -1, sMin: -200, sMax: 200, laneOffset: 1.9, yOffset: 0.096, count: 2, baseSpeed: 8.8 },
    );
  }

  const cars = [];
  for (const lane of lanes) {
    const span = lane.sMax - lane.sMin;
    if (span < 30 || lane.count <= 0) continue;
    const laneCars = [];
    for (let i = 0; i < lane.count; i++) {
      const pool = [];
      if (vehiclesProto.nbox) pool.push('nbox', 'nbox', 'nbox');
      if (vehiclesProto.r32) pool.push('r32', 'r32');
      if (vehiclesProto.fc3s) pool.push('fc3s', 'fc3s');
      if (vehiclesProto.century) pool.push('century');
      const modelKey = pool[Math.floor(rnd() * pool.length)];
      const proto = vehiclesProto[modelKey];
      if (!proto) continue;

      const colorIdx = Math.floor(rnd() * palette.length);
      const bodyMat = modelKey === 'century'
        ? (mats.darkMetal?.material ?? palette[colorIdx]?.material ?? palette[0].material)
        : (palette[colorIdx]?.material ?? palette[0].material);
      const meshGroup = buildCleanCarMesh(proto, modelKey, bodyMat, mats);
      group.add(meshGroup);

      const s = lane.sMin + ((i + 0.18 + rnd() * 0.55) / lane.count) * span;
      const speedMul = (modelKey === 'r32' || modelKey === 'fc3s') ? (1.06 + rnd() * 0.14) : (0.92 + rnd() * 0.14);
      const car = {
        lane,
        laneCars,
        meshGroup,
        s: Math.min(lane.sMax - 1, Math.max(lane.sMin + 1, s)),
        speed: lane.baseSpeed * speedMul,
      };
      const pose = sampleLanePose(lane, car.s);
      meshGroup.position.set(pose.x, pose.y, pose.z);
      meshGroup.rotation.set(pose.pitch, pose.yaw, pose.roll, 'YXZ');
      laneCars.push(car);
      cars.push(car);
    }
  }

  const MIN_HEADWAY = 13.0;

  return {
    group,
    get hasCars() {
      return cars.length > 0;
    },
    update(dt) {
      if (!cars.length) return;
      const clampedDt = Math.min(Math.max(dt || 0, 0), 0.1);
      if (clampedDt <= 0) return;

      for (const car of cars) {
        const { lane, laneCars } = car;
        const span = lane.sMax - lane.sMin;
        let step = lane.dir * car.speed * clampedDt;

        // Simple per-lane headway check so cars never overlap each other
        if (laneCars.length > 1) {
          let minAhead = Infinity;
          for (const other of laneCars) {
            if (other === car) continue;
            let dist = (other.s - car.s) * lane.dir;
            if (dist < 0) dist += span;
            if (dist > 0 && dist < minAhead) minAhead = dist;
          }
          if (minAhead < MIN_HEADWAY) {
            step *= Math.max(0.15, (minAhead - 7.5) / (MIN_HEADWAY - 7.5));
          }
        }

        car.s += step;
        if (car.s > lane.sMax) {
          car.s = lane.sMin + ((car.s - lane.sMax) % span);
        } else if (car.s < lane.sMin) {
          car.s = lane.sMax - ((lane.sMin - car.s) % span);
        }

        const pose = sampleLanePose(lane, car.s);
        car.meshGroup.position.set(pose.x, pose.y, pose.z);
        car.meshGroup.rotation.set(pose.pitch, pose.yaw, pose.roll, 'YXZ');
      }
    },
    dispose() {
      for (const car of cars) {
        group.remove(car.meshGroup);
      }
      cars.length = 0;
    },
  };
}
