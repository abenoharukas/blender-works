# Tokyo Subway Simulator (13r) — 1000 series train

Source: <https://tokyo-subway-sim-13r.virtualreality602693.chatgpt.site/>
(a browser "Tokyo subway simulator" built through ChatGPT Sites / Astra; the site
labels itself 非公式・個人制作 = unofficial, personal project).

**There is no model file to download.** The whole simulator is three.js r187
with the rolling stock generated procedurally in JS at load time — no `.glb`,
`.gltf`, `.fbx` or `.obj` is ever fetched (the only binary payloads are
`data/*.bin` map data). The paint, glass behaviour and interior lighting are
custom GLSL (`vertexShader`/`fragmentShader` patched per material), so even the
"model" in the app is geometry + shader, not a textured asset.

What we *can* do — and did — is pull the live `BufferGeometry` out of the
running WebGL scene and rebuild it as a real glTF.

## Pipeline

1. **Hook three.js.** `navigate_page` with this `initScript`, before the app
   module runs:

   ```js
   window.__CAP__ = { scenes: [], renderers: [] };
   window.__THREE_DEVTOOLS__ = new EventTarget();
   window.__THREE_DEVTOOLS__.addEventListener('observe', (e) => {
     const d = e.detail;
     if (!d) return;
     if (d.isScene) window.__CAP__.scenes.push(d);
     if (d.isWebGLRenderer) window.__CAP__.renderers.push(d);
   });
   ```

   three's `Scene` / `WebGLRenderer` constructors dispatch `observe` events to
   `__THREE_DEVTOOLS__`, which is how DevTools extensions attach. Nothing in
   the app is exposed on `window` otherwise. Enter a train (運転する) so the
   scene exists.

2. **Dump geometry.** `extract_page.js` (page-side function, run through the
   DevTools MCP `evaluate_script` with `format: "function"`) writes
   `raw_cars.json`: for the three car prototypes `lead / 1000`, `coach / 1000`,
   `rear / 1000`, every mesh's `position` / `normal` / `color` / `uv` /
   index as raw base64 typed arrays plus the mesh matrix relative to the car.

3. **Dump the sign atlas.** `extract_textures_page.js` reads the `map.image`
   off the live materials. The simulator paints signage into `<canvas>`
   textures at runtime, so the atlas is never downloaded — this is the only
   way to get it. `out/tex/atlas.png` (2048×3328) holds destination rolls, car
   numbers, line emblems, the line map and the advertising sheet;
   `out/tex/screen.png` holds the cab displays.
   (`atlas_web.jpg` is a 1024 px JPEG of the same for web use, 0.28 MB vs 4.9 MB.)

4. **Build the glb.** `node streets/vehicles_raw/train13r/build_glb.mjs`
   → `out/train1000_ginza.glb` (3.1 MB), three car nodes laid at the origin:
   `lead_1000` (cab car), `coach_1000` (intermediate), `rear_1000` (cab car,
   opposite end). Each holds `body` / `glass` / `atlas` / `screen` meshes.

5. **Check it.** `blender --background --factory-startup --python-exit-code 1
   --python streets/vehicles_raw/train13r/preview_train.py`
   → `out/train1000_consist.png`, `out/train1000_cab_end_{a,b}.png`.
   The preview script also wires `out/tex/*.png` onto the `atlas` / `screen`
   meshes, because the glb itself carries no textures.

## What the extraction keeps

- Exact geometry: 2.68 m wide, 3.46 m tall, 16.5 m long per car; doors, window
  cut-outs, seat rows (visible through the glass), bogie frames and wheels,
  couplers. ~16 k verts (lead) / 20 k (coach) / 28 k (rear).
- The livery, as per-vertex colours: the paint is baked into `COLOR_0`
  (`#ff8502` body yellow, `#700505` band, roof greys, black underframe), so the
  paint survives even though the shader that produced it does not.
- Signed UVs for the `atlas` / `screen` quads, which map 1:1 onto the dumped
  canvas textures.

## What is lost

- Custom GLSL: procedural window reflections, interior light bloom, the
  per-fragment seat/floor detailing, and the door-slide animation
  (`railSlide` attribute, dropped).
- The `lead / 1000 / saloon` variant (227 k verts) — that is the furnished
  interior model the app swaps in when you ride inside. Not extracted; add it
  to `roots` in `extract_page.js` if a walk-through interior is ever needed.
- Roof equipment: the source model has none above the 3.46 m roofline.
- The cab-end sign quads face inward, so the destination roll reads mirrored
  when seen from outside. That is how the simulator's own exterior view looks —
  left as-is rather than "fixed".

## Using it in `streets`

Not wired into the street scene yet. Two options:

- **Web viewer:** drop the glb next to `streets/web/vehicles/*.glb` and load it
  the way the kei vehicles are loaded (`streets/web/kei-vehicles.js`). The
  street already has a procedural tram (`streets/web/tram-models.js`), which is
  the same role — so this is an either/or, not an addition.
- **Native/Cycles + ThreeRT pipeline:** import the glb in the Blender street
  build, or port the geometry into the `Bucket` builder style used by
  `tram-models.js`, so it goes through the shared `playground_street_rt.glb`
  export and the one lighting setup.

Either way the train needs a running line (rails + viaduct or cutting) in the
street scene, which does not exist yet — that is a scene-design decision.

Car pitch in the simulator's consist is 16.5 m body + a small gangway gap;
~16.8 m pitch reads correctly. Cars sit with `y = 0` at rail top.

## Copyright

The geometry and the signage atlas are somebody else's work, extracted for a
private experiment. Nothing here may be redistributed or shipped; if the train
goes into a published scene it should be rebuilt from these measurements (that
is what the kept numbers above are for), not used as the asset itself.
