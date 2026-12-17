# Attribution — Nissan Skyline GT-R (R32)

The web-viewer R32 assets ([`nissan_r32_gtr_clean.glb`](../model_viewer/assets/vehicles/nissan_r32_gtr_clean.glb) and [`nissan_r32_gtr.optimized.glb`](../model_viewer/assets/vehicles/nissan_r32_gtr.optimized.glb)) are derived from:

- **Title**: *Nissan skyline r32 gt-r (improved)*
- **Author**: `Dan_man5000`
- **Source**: <https://sketchfab.com/3d-models/nissan-skyline-r32-gt-r-improved-81b21ffb76854051923c5c6425c79d2d>
- **License**: [Creative Commons Attribution 4.0 International (CC BY 4.0)](https://creativecommons.org/licenses/by/4.0/)

## Modifications

Converted reproducibly via [`convert_dan_r32.py`](./convert_dan_r32.py) and [`../shared/optimize_vehicles.mjs`](../shared/optimize_vehicles.mjs):

- Rescaled uniformly from ~10.41 units to authentic 1:1 BNR32 dimensions (4.545 m body length, tires grounded at `y = 0`).
- Repainted body shell and embossed rear `SKYLINE` badge to **Nissan 326 Crystal White** with glTF `KHR_materials_clearcoat`.
- Rebuilt Cycles-only shader graphs as standard glTF 2.0 PBR materials, splitting `clear glass` into `headlamp_lens` and tinted `cabin_glass`, and fixing unlinked/missing texture nodes.
- Added a custom generated Japanese 3-number white license plate texture (`品川 33 / ぬ 32-90`) packed into the GLB.
- Purged unused 4K orphan textures and applied glTF-Transform deduplication, quantization, and `EXT_meshopt_compression` while preserving the CC BY 4.0 `asset.copyright` string inside both GLBs.
