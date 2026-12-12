// Turn streets/vehicles_raw/train13r/raw_cars.json (dumped from the live
// Tokyo Subway Simulator scene) into a real .glb we can import in Blender.
//
//   node streets/vehicles_raw/train13r/build_glb.mjs
//
// The simulator draws its rolling stock with custom GLSL, so the geometry is
// all we can lift: positions / normals / vertex colours (the base paint colours
// are baked into the colour attribute) / uvs. The per-vertex shader-only
// attributes (railFinish, railSlide) are dropped.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';

// GLTFExporter's binary path wraps the result in a Blob and reads it back with
// FileReader, which Node does not provide. Minimal shim:
if (typeof globalThis.FileReader === 'undefined') {
  globalThis.FileReader = class {
    readAsArrayBuffer(blob) {
      blob.arrayBuffer().then((b) => {
        this.result = b;
        if (this.onloadend) this.onloadend();
      });
    }
  };
}

const here = path.dirname(fileURLToPath(import.meta.url));
// node build_glb.mjs [input.json] [output.glb]
const IN = process.argv[2] || 'raw_cars.json';
const OUT_NAME = process.argv[3] || 'out/train1000_ginza.glb';
const raw = JSON.parse(fs.readFileSync(path.join(here, IN), 'utf8'));

const CTORS = {
  Float32Array, Float64Array, Int8Array, Uint8Array, Int16Array, Uint16Array, Int32Array, Uint32Array,
};

const decode = (b64, ctor, count, itemSize) => {
  const buf = Buffer.from(b64, 'base64');
  const T = CTORS[ctor];
  const arr = new T(buf.buffer, buf.byteOffset, count * itemSize);
  return new T(arr); // copy, aligned
};

// Normalise an attribute to non-normalised Float32 (safest for glTF export).
const toFloat = (a) => {
  if (a.ctor === 'Float32Array') return decode(a.array, a.ctor, a.count, a.itemSize);
  const src = decode(a.array, a.ctor, a.count, a.itemSize);
  const out = new Float32Array(src.length);
  const max = { Int8Array: 127, Uint8Array: 255, Int16Array: 32767, Uint16Array: 65535 }[a.ctor];
  for (let i = 0; i < src.length; i++) out[i] = a.normalized ? src[i] / max : src[i];
  return out;
};

const decodeIndex = (idx) => {
  const src = decode(idx.array, idx.ctor, idx.count, 1);
  if (idx.ctor === 'Uint32Array') return src;
  return new Uint32Array(src);
};

const materials = {
  'Rolling stock / body': () => new THREE.MeshStandardMaterial({
    name: 'Rolling stock / body',
    vertexColors: true,
    metalness: 0.15,
    roughness: 0.45,
    // The source materials are all `side: 2` and the shell winding is mixed.
    side: THREE.DoubleSide,
  }),
  'Rolling stock / glass': () => new THREE.MeshStandardMaterial({
    name: 'Rolling stock / glass',
    vertexColors: true,
    metalness: 0.0,
    roughness: 0.05,
    transparent: true,
    opacity: 0.28,
    depthWrite: false,
    side: THREE.DoubleSide,
  }),
  'Rolling stock / atlas': () => new THREE.MeshStandardMaterial({
    name: 'Rolling stock / atlas',
    vertexColors: true,
    metalness: 0.0,
    roughness: 0.6,
    side: THREE.DoubleSide,
  }),
  'Rolling stock / screen': () => new THREE.MeshStandardMaterial({
    name: 'Rolling stock / screen',
    vertexColors: true,
    metalness: 0.0,
    roughness: 0.4,
    emissive: new THREE.Color(0x223344),
    side: THREE.DoubleSide,
  }),
};

const root = new THREE.Group();
root.name = `Train_${raw.series?.[0] ?? raw.cars[0].series}_Series`;

const report = [];
for (const [carIndex, car] of raw.cars.entries()) {
  const carGroup = new THREE.Group();
  carGroup.name = car.name.replace(/\s*\/\s*/g, '_');
  // The pantograph is picked up per car on extraction; only the through car in
  // the middle of the set carries it, so drop the duplicates.
  const isMidCar = carIndex === 1;
  for (const mesh of car.meshes) {
    if (/current collector/.test(mesh.name) && !isMidCar) continue;
    const g = new THREE.BufferGeometry();
    const A = mesh.attrs;
    g.setAttribute('position', new THREE.BufferAttribute(toFloat(A.position), 3));
    if (A.normal) g.setAttribute('normal', new THREE.BufferAttribute(toFloat(A.normal), 3));
    if (A.uv) g.setAttribute('uv', new THREE.BufferAttribute(toFloat(A.uv), 2));
    if (A.color) g.setAttribute('color', new THREE.BufferAttribute(toFloat(A.color), 3));
    if (mesh.index) g.setIndex(new THREE.BufferAttribute(decodeIndex(mesh.index), 1));
    g.computeBoundingBox();

    const make = materials[mesh.material] || materials['Rolling stock / body'];
    const m = new THREE.Mesh(g, make());
    m.name = /current collector/.test(mesh.name) ? 'pantograph' : mesh.name.split(' / ').pop();
    m.applyMatrix4(new THREE.Matrix4().fromArray(mesh.matrix));
    m.matrixAutoUpdate = false;
    carGroup.add(m);

    const size = new THREE.Vector3();
    g.boundingBox.getSize(size);
    report.push(`${mesh.name.padEnd(28)} verts ${String(A.position.count).padStart(7)}  bbox ${size.toArray().map((n) => n.toFixed(2)).join(' x ')}`);
  }
  root.add(carGroup);
}

root.updateMatrixWorld(true);

const exporter = new GLTFExporter();
const out = path.join(here, OUT_NAME);
fs.mkdirSync(path.dirname(out), { recursive: true });

exporter.parse(
  root,
  (buf) => {
    fs.writeFileSync(out, Buffer.from(buf));
    console.log(report.join('\n'));
    console.log(`\nwrote ${out} (${(fs.statSync(out).size / 1048576).toFixed(2)} MB)`);
  },
  (err) => {
    console.error('export failed', err);
    process.exit(1);
  },
  { binary: true, onlyVisible: false },
);
