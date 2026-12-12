// 1000 series metro sets for the street's elevated line.
//
// The cars are the model file extracted from the Tokyo Subway Simulator
// (`streets/vehicles_raw/train13r/out/train1000_ginza.glb`, copied to
// `vehicles/metro_1000_ginza.glb`). Nothing here generates geometry: the glb is
// loaded once and its three car nodes are cloned into each consist.
//
// Track conventions come from `pcg-layers.js` (`buildElevatedTramLayer`): the
// line runs along X at z = 124, deck at y = 8.2, rail head +0.25, the two centre
// express tracks at offset -+2.05, the two station sidings at -+6.10. Car bodies
// are 16.0 m on a 16.36 m pitch; `y = 0` in the glb is the rail head.

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import metroUrl from './vehicles/metro_5500_asakusa.glb?url';

export const METRO_TRACK = Object.freeze({
  z: 124,
  deckY: 8.2,
  railTopY: 0.25,
  pitch: 18.6, // 18.0 m car body + couplers and the gangway gap
});

// Sidings sit 6.10 m off the centre line, platform edge 1.55 m further out
// (`buildTramStation`): a 2.85 m car leaves a ~12 cm gap.
const SIDING = 6.10;
const EXPRESS = 2.05;

/**
 * Where the sets stand. `off` is the track's lateral offset from the line's
 * centre line (positive = the -Z side), `dir` is the direction of travel.
 */
export const METRO_CONSISTS = Object.freeze([
  // Stopped at the two side platforms, facing opposite ways.
  { x: 0, off: SIDING, dir: -1 },
  { x: 0, off: -SIDING, dir: 1 },
  // Running through on the centre express tracks.
  { x: 58, off: EXPRESS, dir: 1 },
  { x: -74, off: -EXPRESS, dir: -1 },
]);

/**
 * @param {object}   [o]
 * @param {number}   [o.count]     cars per set
 * @param {Array}    [o.consists]  see METRO_CONSISTS
 * @returns {Promise<THREE.Group>}
 */
export async function loadMetroConsists({ count = 3, consists = METRO_CONSISTS } = {}) {
  const gltf = await new GLTFLoader().loadAsync(metroUrl);
  const source = gltf.scene;

  const series = source.userData?.series ?? '5500';
  const protos = {
    head: source.getObjectByName(`lead_${series}`) ?? source.getObjectByName('lead_1000'),
    coach: source.getObjectByName(`coach_${series}`) ?? source.getObjectByName('coach_1000'),
    tail: source.getObjectByName(`rear_${series}`) ?? source.getObjectByName('rear_1000'),
  };
  if (!protos.head || !protos.coach || !protos.tail) {
    throw new Error('metro glb: could not find the lead / coach / rear car nodes');
  }

  const group = new THREE.Group();
  group.name = 'Metro_1000_Series';
  const y = METRO_TRACK.deckY + METRO_TRACK.railTopY;

  for (const spec of consists) {
    for (let i = 0; i < count; i++) {
      const isHead = i === 0;
      const isTail = i === count - 1;
      const car = (isHead ? protos.head : isTail ? protos.tail : protos.coach).clone(true);

      // The head car sits furthest along the direction of travel.
      const step = (count - 1) * 0.5 - i;
      car.position.set(spec.x + spec.dir * step * METRO_TRACK.pitch, y, METRO_TRACK.z - spec.off);
      // Car local +Z runs along the body; align it with the track's +-X.
      car.rotation.y = spec.dir > 0 ? -Math.PI * 0.5 : Math.PI * 0.5;
      // `lead_1000` carries its cab at local -Z, so the tail car faces back.
      if (isTail) car.rotation.y += Math.PI;

      car.traverse((o) => {
        if (o.isMesh) {
          o.castShadow = true;
          o.receiveShadow = true;
        }
      });
      group.add(car);
    }
  }

  return group;
}
