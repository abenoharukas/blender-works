// Page-side dump of one car of each kind from whatever line is loaded, including
// the pantograph (`current collector`) that belongs to the middle car.
//
// Requires the __THREE_DEVTOOLS__ hook (see README.md). The 5500 / 6500 / 10-300
// lines build the whole consist as N sibling groups all called
// `coach / 5500`, so cars are matched by object identity, not by name.

() => {
  const scene = window.__CAP__ && window.__CAP__.scenes[0];
  if (!scene) return { error: 'no captured scene' };

  const b64 = (ta) => {
    const u8 = new Uint8Array(ta.buffer, ta.byteOffset, ta.byteLength);
    let s = '';
    const CH = 0x8000;
    for (let i = 0; i < u8.length; i += CH) s += String.fromCharCode.apply(null, u8.subarray(i, i + CH));
    return btoa(s);
  };
  const mul = (a, b) => {
    const o = new Array(16);
    for (let c = 0; c < 4; c++) {
      for (let r = 0; r < 4; r++) {
        o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
      }
    }
    return o;
  };
  const invert = (a) => {
    const inv = new Array(16).fill(0);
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

  // Car roots: the groups themselves (`lead / 5500`, `coach / 5500`, `rear / 5500`)
  const CAR_ROOT = /^(lead|coach|rear) \/ ([\w-]+)$/;
  const roots = [];
  scene.traverse((o) => {
    const m = CAR_ROOT.exec(o.name || '');
    if (m) roots.push({ obj: o, kind: m[1], series: m[2] });
  });
  if (!roots.length) return { error: 'no car roots found' };
  const series = roots[0].series;

  scene.updateMatrixWorld(true);
  const worldPos = (o) => {
    const e = o.matrixWorld.elements;
    return [e[12], e[13], e[14]];
  };

  const pantographs = [];
  scene.traverse((o) => {
    if (/^current collector/.test(o.name || '')) pantographs.push(o);
  });

  const pick = (kind) => roots.find((r) => r.kind === kind);
  const lead = pick('lead');
  const rear = pick('rear');
  // Prefer a through car that carries the pantograph, else the first one.
  let mid = roots.find((r) => r.kind === 'coach' && pantographs.some((p) => {
    const a = worldPos(r.obj), b = worldPos(p);
    return Math.hypot(a[0] - b[0], a[2] - b[2]) < 12;
  }));
  if (!mid) mid = pick('coach') || lead;

  const out = { source: 'tokyo-subway-sim-13r', series, cars: [] };

  for (const root of [lead, mid, rear]) {
    if (!root) continue;
    const inv = invert(root.obj.matrixWorld.elements.slice());
    const car = { name: `${root.kind} / ${root.series}`, series: root.series, meshes: [] };
    const pushed = new Set();

    const pushMesh = (o) => {
      if (!o.isMesh || !o.geometry || pushed.has(o.uuid)) return;
      pushed.add(o.uuid);
      const g = o.geometry;
      const attrs = {};
      for (const [k, a] of Object.entries(g.attributes)) {
        attrs[k] = {
          array: b64(a.array),
          ctor: a.array.constructor.name,
          itemSize: a.itemSize,
          count: a.count,
          normalized: !!a.normalized,
        };
      }
      car.meshes.push({
        name: o.name,
        material: o.material && o.material.name,
        matrix: mul(inv, o.matrixWorld.elements.slice()),
        attrs,
        index: g.index ? { array: b64(g.index.array), ctor: g.index.array.constructor.name, count: g.index.count } : null,
      });
    };

    root.obj.traverse(pushMesh);

    // Pantograph rides on its own object, not parented to the car: attach the one
    // closest to this car (same 16 m envelope), expressed in car space.
    for (const p of pantographs) {
      const a = worldPos(root.obj), b = worldPos(p);
      if (Math.hypot(a[0] - b[0], a[2] - b[2]) > 12) continue;
      p.traverse(pushMesh);
      break;
    }

    out.cars.push(car);
  }

  out.stats = out.cars.map((c) => ({
    name: c.name,
    meshes: c.meshes.length,
    verts: c.meshes.reduce((n, m) => n + (m.attrs.position ? m.attrs.position.count : 0), 0),
    pantograph: c.meshes.some((m) => /current collector/.test(m.name)),
  }));
  return out;
}
