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
| **The Stack Emissives** | Patched per render in `render_threert.py` (`STACK_EMISSIVE_NITS`: `1400 / 1200 / 220` nits) | `apply_emission` circuit multipliers (`3.0×` / `1.35×` blue, `3.0×` / `1.45×` night on GLB base) | Both share identical 64-circuit occupancy fractions (`STACK_OCCUPANCY`). |
