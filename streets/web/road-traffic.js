import * as THREE from 'three/webgpu';
import { loadCleanVehicles } from './japanese-buildings.js';
import { createClosedLoopTrafficSim } from './town-sim.js';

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

  const availableModels = [];
  if (vehiclesProto.nbox) availableModels.push('nbox');
  if (vehiclesProto.r32) availableModels.push('r32');
  if (vehiclesProto.fc3s) availableModels.push('fc3s');
  if (vehiclesProto.century) availableModels.push('century');
  if (!availableModels.length) return empty;

  const sim = createClosedLoopTrafficSim({
    seed: spec.seed ?? 1337,
    availableModels,
  });

  const cars = [];
  for (const simCar of sim.cars) {
    const proto = vehiclesProto[simCar.modelKey];
    if (!proto) continue;

    const colorIdx = Math.floor(simCar.colorSeed * palette.length);
    const bodyMat = simCar.modelKey === 'century'
      ? (mats.darkMetal?.material ?? palette[colorIdx]?.material ?? palette[0].material)
      : (palette[colorIdx]?.material ?? palette[0].material);
    const meshGroup = buildCleanCarMesh(proto, simCar.modelKey, bodyMat, mats);
    group.add(meshGroup);
    meshGroup.position.set(simCar.x, simCar.y, simCar.z);
    meshGroup.rotation.set(simCar.pitch, simCar.yaw, simCar.roll, 'YXZ');
    cars.push({ simCar, meshGroup });
  }

  return {
    group,
    get hasCars() {
      return cars.length > 0;
    },
    update(dt) {
      if (!cars.length) return;
      sim.step(dt);
      for (const car of cars) {
        const { simCar, meshGroup } = car;
        meshGroup.position.set(simCar.x, simCar.y, simCar.z);
        meshGroup.rotation.set(simCar.pitch, simCar.yaw, simCar.roll, 'YXZ');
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
