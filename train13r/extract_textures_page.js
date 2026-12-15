// Page-side dump of the runtime-generated sign atlas for the train meshes.
//
// The simulator paints interior/exterior signage into canvas textures at load
// time (`Tf` / `Df` in the bundle). The textures are never downloaded, so the
// only way to keep the signs is to read them off the live materials:
//   - `Rolling stock / atlas`  -> destination roll, car number, line emblem, ads
//   - `Rolling stock / screen` -> cab dashboard displays
// Returns { name: dataURL } for each.

() => {
  const scene = window.__CAP__ && window.__CAP__.scenes[0];
  if (!scene) return { error: 'no captured scene' };

  const out = {};
  const seen = new Set();
  scene.traverse((o) => {
    if (!o.isMesh || !o.material) return;
    const m = o.material;
    const map = m.map;
    if (!map || !map.image || seen.has(m.name)) return;
    seen.add(m.name);
    const img = map.image;
    // canvas -> PNG data URL (keeps exactly what the shader samples)
    try {
      out[m.name] = {
        width: img.width,
        height: img.height,
        dataURL: img.toDataURL ? img.toDataURL('image/png') : null,
      };
    } catch (e) {
      out[m.name] = { error: String(e) };
    }
  });
  return out;
}
