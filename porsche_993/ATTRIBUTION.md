# Attribution — Porsche 911 Turbo (993)

The web-viewer Porsche 911 (993) assets ([`porsche_993_clean.glb`](../model_viewer/assets/vehicles/porsche_993_clean.glb) and [`porsche_993.optimized.glb`](../model_viewer/assets/vehicles/porsche_993.optimized.glb)) are derived from:

- **Title**: *Porsche 911 turbo 993*
- **Author**: `Edward P.`
- **Source**: <https://3dwarehouse.sketchup.com/model/df9ffad6-3efa-44ff-a366-9fcdf237e12b>
- **Direct public GLB (no login)**: <https://download-warehouse.sketchup.com/warehouse/v1.0/content/public/79fef100-79ec-44f6-a40a-37c5e611f2c0>

## Modifications

Converted reproducibly via [`convert_993_turbo.py`](./convert_993_turbo.py) and [`../shared/optimize_vehicles.mjs`](../shared/optimize_vehicles.mjs):

- Welded SketchUp's split vertices (`remove_doubles`) and applied smooth-by-angle split normals (`EdgeSplit`) for crisp panel creases and smooth fender reflections (~38.4k triangles total).
- Rescaled uniformly to authentic 1:1 Porsche 993 Turbo dimensions (4.245 m length, tires grounded at `y = 0`, oriented forward `-Y` in Blender / `+Z` matching other viewer vehicles).
- Rebuilt all 16 flat SketchUp materials as standard glTF 2.0 PBR materials: **Porsche 92U Arctic Silver Metallic** with `KHR_materials_clearcoat`, bright metallic Turbo Twist 5-spoke alloys, brushed brake discs, chrome dual exhausts and `turbo` decklid badge, Garnet red full-width rear light bar, split amber turn signals / clear fog lamps, tinted cabin glass, and dark interior/trim.
- Compressed the web `.optimized.glb` with glTF-Transform deduplication, quantization, and `EXT_meshopt_compression` (lossless geometry).
