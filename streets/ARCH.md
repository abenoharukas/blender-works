# Streets Offline Rendering Architecture (`streets/`)

Both offline renderers—**ThreeRT** (`streets/native/render_threert.py` + `playground-street.ts`) and **Blender Cycles** (`streets/native/render_cycles.py`)—consume the exact same exported street geometry (`streets/native/out/playground_street_rt.glb`), lamp coordinates (`streets/native/playground-scene.json`), and night emissive table (`streets/native/offline_emissive.json`).

Because the two engines use different physical light units and camera exposure conventions, **identical scene parameters must be converted rather than copied numerically**.

## Shared Asset Pipeline

1. **Geometry & Emissive Baking**: `node streets/native/export_street_glb.mjs` builds the street from `streets/web/street.js`, bakes every matching material in `streets/native/offline_emissive.json` (in physical nits) into `streets/native/out/playground_street_rt.glb`, and invalidates cached `cycles-street*-base.blend` files.
   - Any new night-emissive street material (such as `terrace_lamp_glow` or newly added signage indices) **must** be added to `offline_emissive.json` and re-exported, otherwise it stays at its daytime default in offline renders.
2. **Streetlamp Coordinates (`playground-scene.json`)**: All 30 Shotengai Suzuran streetlamps (`z = 152..586`, both sides) are placed at the exact 3D position of each roadway-side globe, **20 cm below the opaque globe shell** (`y = terrainY + 0.20 + 3.88 m`) so the globe never self-shadows the point light.

## ThreeRT vs. Cycles Lighting & Exposure Conversion

| Parameter | ThreeRT (`playground-street.ts`) | Blender Cycles (`render_cycles.py`) | Conversion / Notes |
| --- | --- | --- | --- |
| **Camera Exposure** | Physical `EV100` (ISO 100): `8.0` (blue hour), `7.5` (night), `14.0` (noon) | `view_settings.exposure`: `0.0` (blue & night), `-1.0` (day) with `Khronos PBR Neutral` | At `EV100 = 8.0`, 18% middle gray ≈ `32 nits` and linear `1.0` ≈ `256 nits`. Cycles stays at neutral `exposure = 0.0` (no post-exposure lift). |
| **Point Lights (Streetlamps)** | Luminous intensity in **candela (`cd`)**: `l.intensity * 55` ≈ `7,340 cd` (distant Stack fill capped at `* 10`) | Radiant flux in **Watts (`W`)**: `260 W` (blue), `185 W` (night); `LaneLamp` = `watt * 0.85` | Equivalent Cycles wattage at `exposure = 0.0` for ThreeRT intensity $I$ (cd) at `EV100 = 8.0`: $P \approx (I / 256) \cdot 4\pi \approx 0.049 \cdot I$ (tuned to `260 W` for rich pools without clipping). |
| **Street Emissives (`offline_emissive.json`)** | Physical luminance in **nits** directly (1F `shop3d_lamp_*` / `shop3d_cooler_glow` scaled down to `0.22×` / `0.18×` via `GLTFModel.functions`) | Scaled by `street_scale = 0.0062` (blue) / `0.0045` (night); 1F storefronts replaced by `cycles_interiors.py` (`Shop3D_*`) | Converts physical nits directly into Cycles scene-linear radiance at `exposure = 0.0`. |
| **Blue Hour Sky** | `SkyAtmosphere` at sun elevation `-3.2°`, `mieScale = 1.5`, cobalt `glow` (`52 nits`) + `horizonGlow` (`28 nits`) + soft `moon` (`6 lux`, `8°`) | Custom cobalt gradient `BlueHourSky` (`Strength = 2.2`) + soft blue directional `Sun` (`0.35`, `8°`) | `SkyAtmosphere.glowIntensity` is in **nits**; values `< 1 nit` are invisible at `EV100 = 8.0`, leaving `-3.2°` sky dark purple. |
| **The Stack Emissives** | Patched per render in `render_threert.py` (`STACK_EMISSIVE_NITS`: `2400 / 2000 / 260` nits) | `apply_emission` + `_set_stack_gi_emission` Light Path split (`3.5×` direct/transmission, `18.0×` indirect GI; Mall `1.35× / 1.45×`) | Both share identical 64-circuit occupancy fractions (`STACK_OCCUPANCY`) and `the_stack.optimized.glb`. |

## Cycles Rainy / Wet-Street Look-Dev Pipeline (Must-Preserve)

The rainy/damp street atmosphere in Cycles (`--cinematic`, enabled by default in `streets/native/render_cycles.py` and implemented in `streets/native/cycles_realism.py`) is a core visual feature and **must be preserved** across future refactors without mutating the exported Web glTF assets.

### 1. Procedural World-Space Wet Road & Puddles (`_enhance_wet_road`)
Applied strictly at Cycles render time to `ROAD_MATERIALS` (`road_asphalt`, `lane_asphalt`, `asphalt_apron`, `promenade_paver`, `sidewalk`, `lot_pad`, `ground`), controlled by `--wetness` (default `0.65`):
- **World-Space Puddle Mask**: `ShaderNodeTexNoise` driven by world `Position` (`Scale = 0.14` asphalt / `0.20` pavers, `Detail = 6.0`, `Roughness = 0.58`), remapped through a tight `±0.05` `ColorRamp` centered at `clamp(0.72 - wetness * 0.42, 0.28, 0.72)`. The narrow transition avoids mid-roughness noise that causes OIDN blotch morphing in animation.
- **Wet Absorption Darkening**: Multiplies `Base Color` by `0.92` on dry patches down to `(0.48, 0.49, 0.52)` in wet puddles.
- **Bimodal Roughness**: Dry `0.72` (asphalt) / `0.65` (pavers) transitioning cleanly to mirror-flat `0.018` / `0.035` in puddles for crisp reflections of streetlamps, signage, and The Stack.
- **Puddle-Only Clearcoat**: `Coat Weight` ramps from `0.0` (dry) to `0.65 * wetness + 0.15` (puddles) with `Coat Roughness = 0.015`, keeping dry asphalt noise-free.
- **Flat Puddle Normals**: Fine aggregate grain bump (`Scale = 8.0` / `6.0`, `Distance = 0.008`) applies `Strength = 0.025` on dry areas and drops strictly to `0.0` inside puddles so wet reflections stay razor-sharp.

### 2. Humid Aerial Mist, Subtle Bloom & Material Weathering
- **Aerial Perspective Mist (`setup_compositor`)**: Enables Blender's `Mist` pass (`start = 24.0 m`, `depth = 560.0 m`, `QUADRATIC` falloff) blended via `--mist` (default `0.36`) into atmospheric haze (`(0.055, 0.085, 0.19)` blue hour, `(0.015, 0.024, 0.052)` night).
- **Restrained High-Threshold HDR Bloom**: Blender 5.0 `CompositorNodeGlare` (`Type = "Bloom"`, `Threshold = 1.25`, `Strength = 0.15` via `--bloom`, `Size = 0.55`, `Smoothness = 0.25`) aligned with the WebGPU viewer's subtle bloom.
- **Surface Weathering & Optics**: World-space tonal/roughness weathering on non-Stack architecture (`_enhance_architecture`), high-gloss clearcoat (`Coat Weight = 1.0`, `Coat Roughness = 0.03`) on `kei_car_*`, subtle foliage SSS, `AgX - Medium High Contrast`, physical DoF (`--focus-dist 32.0`, `--fstop 5.6`), and mild lens distortion/dispersion (`-0.008` / `0.0025`).

> **Note (Web vs. Cycles Rain)**: Cycles currently renders the rain-soaked wet road reflections and humid mist atmosphere (no 3D falling rain streak particles yet), whereas the Web viewer (`streets/web/atmosphere.js`) additionally renders `2400` animated `LineSegments` rain streaks when Weather is set to `Rain`.
