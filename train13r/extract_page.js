// Page-side extraction script for the Tokyo Subway Simulator (13r) train meshes.
//
// Usage: paste into the DevTools MCP `evaluate_script` call with format "function"
// (see streets/vehicles_raw/train13r/README.md). Requires the page to have been
// loaded with the __THREE_DEVTOOLS__ hook so window.__CAP__.scenes[0] exists.
//
// Everything the simulator renders is built procedurally by the bundled
// three.js r187 code; there is no glTF/FBX/OBJ payload to download. This dumps
// the live BufferGeometry attributes (base64 raw typed arrays) so build_glb.mjs
// can rebuild them into a real .glb.

() => {
  const scene = window.__CAP__ && window.__CAP__.scenes[0];
  if (!scene) return { error: 'no captured scene - reload with the __THREE_DEVTOOLS__ initScript' };

  const b64 = (ta) => {
    const u8 = new Uint8Array(ta.buffer, ta.byteOffset, ta.byteLength);
    let s = '';
    const CH = 0x8000;
    for (let i = 0; i < u8.length; i += CH) s += String.fromCharCode.apply(null, u8.subarray(i, i + CH));
    return btoa(s);
  };

  // Car prototype roots. Their world matrix is identity, so the geometry is
  // already in car-local metres (x = across, y = up, z = along the car).
  const roots = ['lead / 1000', 'coach / 1000', 'rear / 1000'];
  const out = { source: 'tokyo-subway-sim-13r.virtualreality602693.chatgpt.site', cars: [] };

  for (const rn of roots) {
    const root = scene.getObjectByName(rn);
    if (!root) continue;
    root.updateWorldMatrix(true, true);
    // column-major 4x4 helpers (same layout as THREE.Matrix4.elements)
    const mul = (a, b) => {
      const o = new Array(16);
      for (let c = 0; c < 4; c++) {
        for (let r = 0; r < 4; r++) {
          o[c * 4 + r] =
            a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
        }
      }
      return o;
    };
    const invert = (m) => {
      // Rigid + uniform scale inverse is enough here (cars are translated/rotated only),
      // but do the general 4x4 inverse to stay safe.
      const inv = new Array(16).fill(0);
      const a = m;
      const b00 = a[0] * a[5] - a[1] * a[4], b01 = a[0] * a[6] - a[2] * a[4];
      const b02 = a[0] * a[7] - a[3] * a[4], b03 = a[1] * a[6] - a[2] * a[5];
      const b04 = a[1] * a[7] - a[3] * a[5], b05 = a[2] * a[7] - a[3] * a[6];
      const b06 = a[8] * a[13] - a[9] * a[12], b07 = a[8] * a[14] - a[10] * a[12];
      const b08 = a[8] * a[15] - a[11] * a[12], b09 = a[9] * a[14] - a[10] * a[13];
      const b10 = a[9] * a[15] - a[11] * a[13], b11 = a[10] * a[15] - a[11] * a[14];
      let det = b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06;
      if (!det) return inv;
      det = 1 / det;
      inv[0] = (a[5] * b11 - a[6] * b10 + a[7] * b09) * det;
      inv[1] = (a[2] * b10 - a[1] * b11 - a[3] * b09) * det;
      inv[2] = (a[13] * b05 - a[14] * b04 + a[15] * b03) * det;
      inv[3] = (a[10] * b04 - a[9] * b05 - a[11] * b03) * det;
      inv[4] = (a[6] * b08 - a[4] * b11 - a[7] * b07) * det;
      inv[5] = (a[0] * b11 - a[2] * b08 + a[3] * b07) * det;
      inv[6] = (a[14] * b02 - a[12] * b05 - a[15] * b01) * det;
      inv[7] = (a[8] * b05 - a[10] * b02 + a[11] * b01) * det;
      inv[8] = (a[4] * b10 - a[5] * b08 + a[7] * b06) * det;
      inv[9] = (a[1] * b08 - a[0] * b10 - a[3] * b06) * det;
      inv[10] = (a[12] * b04 - a[13] * b02 + a[15] * b00) * det;
      inv[11] = (a[9] * b02 - a[8] * b04 - a[11] * b00) * det;
      inv[12] = (a[5] * b07 - a[4] * b09 - a[6] * b06) * det;
      inv[13] = (a[0] * b09 - a[1] * b07 + a[2] * b06) * det;
      inv[14] = (a[13] * b01 - a[12] * b03 - a[14] * b00) * det;
      inv[15] = (a[8] * b03 - a[9] * b01 + a[10] * b00) * det;
      return inv;
    };
    const rootInv = invert(root.matrixWorld.elements.slice());
    const car = { name: rn, meshes: [] };
    root.traverse((o) => {
      if (!o.isMesh || !o.geometry) return;
      const g = o.geometry;
      const m = {
        name: o.name,
        material: o.material && o.material.name,
        materialType: o.material && o.material.type,
        // matrix of the mesh relative to the car root
        matrix: mul(rootInv, o.matrixWorld.elements.slice()),
        attrs: {},
        index: null,
      };
      for (const [k, a] of Object.entries(g.attributes)) {
        m.attrs[k] = {
          array: b64(a.array),
          ctor: a.array.constructor.name,
          itemSize: a.itemSize,
          count: a.count,
          normalized: !!a.normalized,
        };
      }
      if (g.index) {
        m.index = {
          array: b64(g.index.array),
          ctor: g.index.array.constructor.name,
          count: g.index.count,
        };
      }
      car.meshes.push(m);
    });
    out.cars.push(car);
  }

  out.stats = out.cars.map((c) => ({
    name: c.name,
    meshes: c.meshes.length,
    verts: c.meshes.reduce((n, m) => n + (m.attrs.position ? m.attrs.position.count : 0), 0),
  }));
  return out;
}
