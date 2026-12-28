# Blender Works

Independent procedural Blender studies under `works/`, with the Three.js viewer in `model_viewer/`, the Japanese streetscape in `streets/`, and optical/material path-tracing studies in `optics/`; commands in each section run from the repository root.

## Japanese Streetscape (`streets/`)

A procedural Japanese district combining an Osaka Dotonbori & Shinsaibashi-inspired flagship *Shotengai* promenade (herringbone granite stone pavers, undergrounded utilities, one-of-a-kind 3D culinary & theatre landmarks including a snow crab, coiling emerald dragon, gyoza platter & 4-tier lantern rack, sushi nigiri, Neo-Renaissance arch theatre, and willow *sukiya* udon house, woven alongside luxury curtain-wall boutiques, Taisho heritage brick buildings, timber *machiya*, and corner *kissaten*) with six *ikkodate* detached-house archetypes across nine civic plots hosting any tower model in this repository at 1:1 scale.

Rendered offline in **Blender Cycles (Apple Metal GPU, 50 mm lens)** with a hybrid interior architecture — true 3D furnished rooms behind transparent reflective glass for 619 hollow ground-floor storefronts, paired with a native Metal GPU Interior Mapping shader node group for upper-storey and residential windows (see [`streets/INTERIOR_MAPPING.md`](streets/INTERIOR_MAPPING.md) for the Web GLSL, ThreeRT WGSL, and Cycles implementation details):

![Japanese Streetscape — Cycles Blue Hour 50 mm](streets/images/cycles-clear-blue-street.png)

| Shotengai 1.75 m Night Walk (3D 1F Storefronts + 2F GPU Interior Mapping) | Ikkodate Residential Lane at Night |
| --- | --- |
| ![Shotengai night walk closeup](streets/images/cycles-clear-night-shotengai_walk.png) | ![Ikkodate residential lane at night](streets/images/cycles-clear-night-ikkodate.png) |

```bash
# Interactive Three.js web sandbox (http://localhost:8123/streets/web/)
npm run web:dev

# Offline Blender Cycles renders (50 mm lens, day / blue / night)
blender --background --factory-startup --python-exit-code 1 \
  --python streets/native/render_cycles.py -- --sky blue --view street

# Choose the startup tower: stack / abeno / pompidou / house / office
blender --background --factory-startup --python-exit-code 1 \
  --python streets/native/render_cycles.py -- --model house --sky blue --view street

# Offline ThreeRT path-traced renders (50 mm lens, day / blue / night)
python3 streets/native/render_threert.py --sky blue --view street

# Custom camera view from the web camera HUD (POS / DIR / FOV; omit --fov for 50 mm)
python3 streets/native/render_threert.py \
  --sky blue --pos 14.3,45.6,519.5 --dir 0.07,0.12,-0.99 --fov 52 --tag clear-blue-walk

blender --background --factory-startup --python-exit-code 1 \
  --python streets/native/render_cycles.py -- \
  --sky blue --pos 14.3,45.6,519.5 --dir 0.07,0.12,-0.99 --fov 52 --tag clear-blue-walk
```

## Procedural JDM Vehicle CAD Pipeline (`*_cad/`, `model_viewer/`)

Pure Node.js parametric CAD generators (`fc3s_cad/`, `century_cad/`, `r32_cad/`, `nbox_cad/`) outputting ~20k-triangle browser-ready multi-material glTF assets (`model_viewer/assets/vehicles/*.optimized.glb`) at 1:1 physical scale without external `.blend` meshes or image files.

### Seven Class-A Structured CAD Principles

1. **Panel-by-panel structured quad surfaces over SDF voxelization + QEM decimation:** 2 cm Surface Nets / Marching Cubes extraction softens sharp body creases and then suffers surface crumpling under QEM simplification. Each stamped panel (hood, fenders, doors, bumpers, roof, A/B/C pillars) is built directly from five explicit parametric primitives — `buildStructuredPatch` (analytic-normal quad grids), `buildSuperellipsoidTris`, `buildSweptTubeTris`, `addLatheXSingle`, and `addBox` — targeting `~20k–24k` clean triangles that pass through `shared/optimize_vehicles.mjs` (`keepIfUnderTris`) with their edge loops intact.
2. **1:1 four-view orthographic master curves first:** Every panel samples a single shared set of blueprint-calibrated master curves before local detailing: side elevation lines (`yBeltAt(z)`, `yWaistAt(z)`), plan-view half-width and curved parting lines (`xBaseAt(z)`, `zHoodRearAt(x)`, `zHeaderAt(x)`), and the **front/rear cross-section `evalSideX(z, y)`** encoding rocker tuck, rub-strip relief, longitudinal waist/shoulder crease radius (`R ≈ 14–18 mm`), and upper-body inward tumblehome.
3. **Feature-aligned grid knots and world-`X/Y` pocket extrusion:** Character creases, two-tone cladding splits, rub-strips, and bumper openings sit directly on explicit `uKnots` / `vKnots` grid lines. Intake ducts, radiator grilles, and lamp housings use world-`X/Y`-aligned grid cells (`skipCellFn`) and extrude vertex-welded 3D rolled lips and dark inner cavities directly from the boundary vertices — never cross-grid dent deformations or post-mesh triangle clipping.
4. **Zero-tolerance $C^0$ vertex welding and $G^1$ shared analytic normals:** Adjacent coachwork panels (fender crown to upper bodyside shoulder, bumper flanks to wheel-arch fenders) evaluate to identical `0.0000 mm` seam coordinates and share explicit `evalSideNormal(z, y)` boundary normals. Greenhouse framing uses a twist-free one-piece $C^1$ Bézier A-pillar-to-cantrail arch stitched vertex-for-vertex to the roof drip seam.
5. **True 3D stamped shutline flanges (`emitRolledEdgeFlange`) with uniform outer skin AO (`ao = 1.0`):** Outer paint surfaces never darken vertex AO along panel borders and never use floating black gap ribbons, preventing gray shading drift between doors and fenders. Shutlines read naturally through `2.4 mm` physical gaps, inward-rolled 3D dark flanges (`ao: 0.72 -> 0.22`), and dark inner backing baffles; body-side mouldings share a single 3D bevel cross-section generator across doors and fenders.
6. **Manufacturing-true ruled/cylindrical glazing and watertight double-walled liners:** Automotive windows use cylindrical or multi-zone ruled surfaces (never doubly curved spherical domes). Roofs, pillars, cabin tubs, full-depth wheelhouse drums (`y >= 0.15 m`), and outward-facing matte-black wheel brake dust shields seal all interior sightlines against backface-culled see-through gaps.
7. **Build-time Clearcoat PBR, world-space `COLOR_0` AO, `@napi-rs/canvas` textures, and articulated nodes:** Generators embed `KHR_materials_clearcoat`, analytic world-space `COLOR_0` ambient occlusion, procedural PNG textures (JDM license plates, emblems, black ceramic glass frit + defroster wires, and tire tread normal/roughness maps), and articulated `Chassis`, `Wheel_FL/FR/RL/RR`, and `Headlight_L/R` scene nodes.

```bash
# Build clean CAD GLBs and run meshopt quantization/compression
node fc3s_cad/build_glb.mjs && node shared/optimize_vehicles.mjs fc3s
node century_cad/build_glb.mjs && node shared/optimize_vehicles.mjs century

# Launch interactive WebGPU viewer (model_viewer/#century or #fc3s)
npm run web:dev
```

## Highrise House

A procedural Blender model of a high-rise residential complex composed of two independently configured apartment towers, a continuous curved glass podium, open pilotis levels, sky gardens, and landscaped roofs. The project explores facade rhythm, public space, structure, and lighting at the scale of a dense vertical development.

![Current Blender view](highrise_house/images/highrise-current-view.png)

The image above captures the current Blender working view. The images below are rendered from the same saved `.blend` scene.

## Project Overview

| Item | Specification |
| --- | ---: |
| Towers | 2 |
| Existing tower | 76 × 40 m; approximately 193.94 m to the core top |
| Adjacent tower | 84 × 40 m; approximately 269.94 m to the core top |
| Clear gap between towers | 30 m |
| Typical floor-to-floor height | 4 m |
| Residential facade module | 4 × 1.5 m window module |
| Podium depth | 60 m |
| Render engine | Blender EEVEE |

## Design Features

- **Twin residential towers:** each tower keeps its own height, room-module count, and service-core configuration, producing an asymmetrical skyline.
- **Continuous curved podium:** the podium extends beneath both towers and across the connector, using a smooth 120-degree central arc rather than disconnected rectangular wings.
- **Open public base:** pilotis lift the towers above a permeable ground level, while elevated galleries, guardrails, and planted terraces form a continuous public edge.
- **Horizontal facade rhythm:** pale stone bands, dark metal mullions, and neutral clear glass create long ribbon elevations. Windows, ventilation bands, and wall surfaces remain flush on one facade plane.
- **Sky gardens and refuge floors:** double-height openings combine vertical screens, planting, balustrades, exposed cores, and perimeter structure.
- **Landscaped roofs:** low planting and perimeter screens terminate both tower and podium volumes.
- **Legible structure:** twin service cores continue through each tower, with exposed trusses and outrigger elements marking the taller tower's sky-garden levels.
- **Layered lighting:** deterministic warm and cool room lights create a scattered, star-like pattern behind the glazing, while dense circular fixtures illuminate the podium soffits and pilotis arcades.
- **Simulated interior fill:** an occupied tower of this size carries thousands of fixtures, so the whole shaft is lit by six large, shadowless area lights per tower instead of one real lamp per room. Each hangs just under a slab on a glazed storey, is sized to the clear floor plate, and is cut off at 46 m so it lights the storeys above and below without washing the roof garden or the podium beneath the base. The panel field still carries the per-room warm/cool pattern; the rig only lifts the interior so the rooms read through the glass.

## Main Views

| Ground-Up Twin-Tower View | Ground-Up Podium Corner |
| --- | --- |
| ![Ground-up view between the illuminated towers](highrise_house/out/view_ground_up.png) | ![Ground-up view across the illuminated podium](highrise_house/out/view_ground_up_wide.png) |
| The camera sits at ground level and looks steeply upward between both towers, emphasizing their height and scattered interior lights. | A second ground-level camera looks upward from the podium corner, placing the illuminated soffit, pilotis, and both towers in the same frame. |

| Podium and Pilotis | Sky Garden |
| --- | --- |
| ![Podium and pilotis](highrise_house/images/highrise-podium.png) | ![Sky garden](highrise_house/images/highrise-sky-garden.png) |
| A close view of the open base, columns, public galleries, guardrails, and illuminated podium underside. | The double-height planted refuge level, vertical screen, glazing, and structural frame. |

| Facade Detail |
| --- |
| ![Facade detail](highrise_house/images/highrise-facade-detail.png) |
| Clear glazing, ventilation strips, horizontal spandrels, mullions, and the varied interior-light modules seen at close range. |

## The Stack

A second, independent procedural study in this repository: an image-led approximation of MVRDV's *The Stack* competition proposal, built by `the_stack/build_the_stack.py`. It is a slender 115 × 40 m slab rising to 301.8 m — 10 mall floors at 5 m, 25 office floors at 5 m and 29 apartment floors at 4 m to a 291 m top plate, with the glass running on to the crown — read as a vertical stack of horizontal neighbourhood bands: a double-height retail hall, garden, diagrid, fin and masonry bands. Its identity is the public route up the middle: two service cores run the long axis and, between them, one continuous chain of escalators climbs from the ground hall to the planted roof, stopping at four sky-garden plazas. In the retail hall the chain is a rectangular helix — a run on each face of the ring at a real escalator pitch, so from above it reads as a 回 that spirals up — kept on the ring floor beside the atrium opening, never across the draughty void. Each plaza is the same three-storey volume — a planted garden deck at the bottom, the chevron belt truss in the storey above it, and a fully open storey carrying the ceiling — with the garden and truss storeys wrapped by the same curtain-wall style as the band below them (the base glazing, the diagrid, the fins or the masonry band), so the garden stands under two stacked tiers of glazing with the ceiling three storeys up and its trees grown tall toward it: a vertical mall wrapped in a vertical forest. The fourth plaza sits in the middle of the apartment band, in the three storeys between its two offset voids. Those two voids are ventilation openings either side of the centreline, each opening down onto the empty storey of a refuge below it; the public escalator runs up the middle along the building's depth, so it never passes through them. The apartment band is pierced by the two offset voids, each against a core, rather than by a bridge.

Generated and iterated procedurally with **DeepSeek 4.1**.

| Whole building | Apartment curtain wall |
| --- | --- |
| ![The Stack, whole building](the_stack/images/stack-preview.png) | ![The Stack, apartment curtain wall](the_stack/images/stack-facade.png) |

| Apartment void | Refuge sky garden |
| --- | --- |
| ![The Stack, apartment void](the_stack/images/stack-void.png) | ![The Stack, refuge sky garden](the_stack/images/stack-refuge-garden.png) |

| Retail base |
| --- |
| ![The Stack, retail base](the_stack/images/stack-base.png) |

### Reference

The generator is an image-led approximation of MVRDV's competition proposal; the
original design (© MVRDV, [mvrdv.com/projects/340/the-stack](https://mvrdv.com/projects/340/the-stack))
is kept here for comparison:

| MVRDV reference — aerial (photo 16064) | MVRDV reference — atrium escalators |
| --- | --- |
| ![The Stack reference, aerial](the_stack/images/stack-mvrdv-aerial.jpg) | ![The Stack reference, atrium escalators](the_stack/images/stack-mvrdv-atrium.jpg) |

Build, render the review views and validate it with:

```bash
blender --background --factory-startup --python-exit-code 1 --python the_stack/build_the_stack.py
blender --background --factory-startup --python-exit-code 1 --python the_stack/build_the_stack.py -- --views preview facade garden void base
blender --background --factory-startup --python-exit-code 1 --python the_stack/verify_the_stack.py -- the_stack/out/the_stack.blend
blender --background --factory-startup --python-exit-code 1 --python shared/check_stack_zfight.py -- the_stack/out/the_stack.blend
```

### Export The Stack for the Browser

The web viewer loads a binary glTF file (`.glb`), not the editable Blender file and not OBJ. The export script opens the source `.blend` in memory, merges static mesh objects that share one material, and writes a browser-ready GLB without saving changes back to the source scene:

```bash
blender --background --factory-startup --python-exit-code 1 \
  --python the_stack/export_the_stack.py -- \
  --profile architectural \
  --compression meshopt \
  --report /tmp/blender-works/the_stack/the_stack_web_report.json \
  --source the_stack/out/the_stack.blend \
  --output model_viewer/assets/the_stack.glb

npm run gltf:optimize -- \
  model_viewer/assets/the_stack.glb \
  model_viewer/assets/the_stack.optimized.glb \
  --compress meshopt --palette false
```

The browser loads `model_viewer/assets/the_stack.optimized.glb`. Material merging is enabled by default because browser performance is more sensitive to draw calls than to this model's triangle count. It preserves the geometry, floor slabs, and triangle count; it only reduces the number of independent mesh primitives. Blender EEVEE glass node graphs are translated on the in-memory export copy to glTF transmission/IOR/specular/clearcoat properties so the browser keeps the source glass's transparency and reflection semantics. The `.blend` file is never saved by the exporter. To export without this web optimization:

```bash
blender --background --factory-startup --python the_stack/export_the_stack.py -- \
  --no-merge-materials
```

To leave all Blender material node graphs untouched during export, add:

```bash
--preserve-materials
```

#### Glass and glTF

The glass problem is not that browsers cannot render glass — it is that glTF cannot
describe the Blender node graph. `materials.make_glass` (EEVEE branch) builds a pane
from `Transparent` + `Anisotropic`/`Glossy` + `Mix Shader`, wired straight into the
Material Output. glTF's material model only covers PBR metallic-roughness plus a
fixed set of extensions, and Blender's exporter maps only a subset of a `Principled
BSDF`. Exported as-is, that mixed node graph is dropped or approximated, and the
glass arrives in the browser opaque or wrong.

`translate_glass_materials()` therefore rewrites the glass on the in-memory export
copy only. It detects a glass-like shader by structure (`_is_glass_like`) and rebuilds
a single transmissive `Principled BSDF` (`_make_web_glass` with
`--transmissive-glass`): transmission 1.0 and IOR 1.52, written as
`KHR_materials_transmission` plus `KHR_materials_ior` with `alphaMode: OPAQUE`.
Blender only emits the IOR extension for a material that also carries transmission or
volume, so the two have to travel together. No thickness is written — the panes are
centimetre-scale sheet glass, not solid volumes — so viewers treat them as thin
glass. Frosted panes keep their own alpha and stay on the alpha-blended path. With
`--preserve-materials` the graph is left untouched and the browser loses the glass
semantics. The exporter never writes back to the source `.blend`.

#### Ceiling lights in the viewer

The ceiling fixtures travel in the GLB as emissive panels (`Stack_Room_Lights_Warm`,
`Stack_Room_Lights_Daylight`, and the mall strips), because they are modelled
geometry. glTF emissive only makes the panel itself glow; it does not light the floor
or the soffit. The works drive those panels at emissive strengths between 2 and 360,
and anything past a couple of units tone-maps to a flat white that transmission then
smears across the whole facade, so the exporter rewrites the panel materials with the
render's colour and a fixed strength of 2 (`WEB_FIXTURE_EMISSIVE`). Panels switched
off in the scene stay off.

The viewer does not add light sources of its own. An earlier revision scanned the
fixtures and injected up to twelve `RectAreaLight`s into the building; area lights are
evaluated per pixel in WebGPU, so twelve of them took a 5 ms frame to about 170 ms and
pinned the GPU. Only the AREA lamp rig from the Blender scene is dropped at export
time — it exists for the Blender render and has no geometry — while the modelled
panels stay, lit, in the asset.

#### Time of day

The dial in the top-left corner runs a full 24 hours. The sun rises at 06:00, peaks at
70 degrees at noon and sets at 18:00; its position drives the key light, the fill, the
hemisphere light, the exposure and the lamp panels, which brighten as the sky darkens.
The sky itself is an equirectangular gradient painted from an hour-keyed palette in
`paintSky`, and the same image feeds `scene.environment`, so glass reflects the sky of
the hour instead of a fixed studio box. Phases read dawn (05:12–06:12), sunrise,
morning, noon, afternoon, sunset (17:00–18:36), blue hour (18:36–20:24) and night.

The palette is keyed by clock hour rather than by sun elevation on purpose: the sun
climbs 70 degrees in six hours here, which would squeeze sunset into a few minutes of
dial travel. Each repaint swaps in a fresh `CanvasTexture`, because the WebGPU backend
keeps the old GPU copy of a repainted canvas even when `needsUpdate` is set.

The current The Stack web assets are approximately:

```text
Blender-export GLB:  2.80 MB / 20 meshes
Final optimized GLB: 1.64 MB / 11 meshes
Triangles:           198,860
Meshopt:             EXT_meshopt_compression
```

The original editable scene remains `the_stack/out/the_stack.blend`. The web asset is loaded by `model_viewer/index.html` through Three.js's `GLTFLoader` with `MeshoptDecoder`. The exporter supports `--profile static`, `--profile animated`, and `--profile architectural`; animated exports do not merge meshes. It also accepts `--compression draco`, `--compression meshopt`, `--compression none`, `--report`, `--no-merge-materials`, and `--preserve-materials`. Compression is feature-detected against the bundled glTF exporter: this Blender (5.1) ships no meshopt properties, so a `meshopt` request warns once and exports uncompressed, and the report records the compression actually used. LOD is intentionally not applied automatically because generic geometric decimation can damage glass, floors, instances, and animation semantics; runtime resolution and on-demand rendering are enabled in the viewer instead.

## The Stack 2

A second-generation rework of the same MVRDV *The Stack* study, built by
`build_stack2.py` and kept alongside the first generation above. It shares the
massing and the public escalator route but reworks the envelope and the program:

- **One continuous curtain wall.** Every storey is the same 4 m, so all four
  refuge belt trusses match, and the envelope reads floor by floor: a fine-mullion
  apartment skin above, and a dense 270 Park Avenue-style office band (0.95 m
  mullions, continuous glass with no blank spandrel, a slim transom 1 m above each
  floor) below.
- **Glazed void reveals.** The reveals of the two ventilation voids — both jambs
  and the soffit — are dressed in the same apartment curtain-wall skin, so each
  cut-out reads as a finished glazed recess and the exterior surface stays
  unbroken. The long faces and the void deck stay open.
- **Taller crown.** The two apartment groups run 15 storeys each, and the block
  above the upper void grows from two storeys to six, so the roof plate sits at
  288 m, the glass tops out at 298.8 m, and the 1.2 m frame cap brings the tower
  to 300 m over 72 floors. The refuge truss bands are the horizontal separators:
  they carry no facade frame, so every 4 m storey stays clear.

| Whole building | Apartment curtain wall |
| --- | --- |
| ![The Stack 2, whole building](the_stack2/images/stack2-preview.png) | ![The Stack 2, apartment curtain wall](the_stack2/images/stack2-facade.png) |

| Apartment void (glazed reveal) | Refuge sky garden |
| --- | --- |
| ![The Stack 2, apartment void](the_stack2/images/stack2-void.png) | ![The Stack 2, refuge sky garden](the_stack2/images/stack2-refuge-garden.png) |

| Retail base |
| --- |
| ![The Stack 2, retail base](the_stack2/images/stack2-base.png) |

Build and render the review views with:

```bash
blender --background --factory-startup --python-exit-code 1 --python the_stack2/build_stack2.py
blender --background --factory-startup --python-exit-code 1 --python the_stack2/build_stack2.py -- --views preview facade garden void base
blender --background --factory-startup --python-exit-code 1 --python shared/check_stack_zfight.py -- the_stack2/out/the_stack2.blend
```

## The Stack 3

A third-generation study of the same MVRDV *The Stack* proposal, built by
`build_stack3.py`. Where the second generation read the tower as a glass
slab in a chunky frame cage, and the first as a band stack of separate facade
languages, this one goes back to the published elevation and
section sheets and models what gives the building its identity: a vertical
stack of neighbourhoods, each with its own facade language.

The envelope follows the client direction for this generation: a little over
100 m wide and only 36 m deep, i.e. a very flat slab. The model uses a 108 x 36 m
plan; the crown was then dropped at the client's request, so the stack stops at
the apartment band and the roof is completely flat at 294 m (295.6 m to the
parapet). That is a 2.80 : 1 wide elevation, squatter than the published sheet
(3.09 : 1) because the lower block lost one lattice tier at the client's
direction, but it keeps the 36 m depth.

Bands, bottom to top, each a different facade system, with metal cornices as the
"stack" lines between them. Below the apartments the storey is 5 m; the
apartments keep their 4 m module and run 31 floors.

- **Mall, 0-43.3 m.** The two lowest tiers of the big external frame, six bays of
  very large bare glass per row (about 18 x 21 m), no window grid - the shopping
  floors.
- **Refuge, 43.3-48.3 m.** One empty 5 m floor between the mall and the office:
  the frame and its columns carry straight through, there is no glazing at all.
- **Office, 48.3-142 m.** The upper three tiers of the same frame, diagonal only -
  an X in every cell, no intermediate verticals and no horizontal bands - with
  Stack 2's office curtain wall behind it: 140 x 600 mm mullions on a 0.95 m
  module, a 100 mm transom on every floor and a second one a metre above, plus
  the dark sill. Every floor is lit with one cool-or-warm ceiling strip per room.
- **Refuge, 142-147 m.** A second empty floor, frame only.
- **Plaza, 147-177 m.** A planted arcade of branching tree columns, open through -
  no interior wall - with the same room strips on its floors.
- **Refuge, 177-182 m.** A third empty floor, frame only.
- **Apartments, 182-308 m.** A semi-transparent glazed skin drawn as a staggered
  block grid: every bay is one 4 m storey of glass, laid in a half-bond running
  course, and the external frame around the bays is the window pattern itself.
  The top three floors switch to the office curtain wall. A two-metre metal
  fascia closes the grid at the roof.
- **Flat roof, 308 m.** One deck slab and a 1.2 m parapet (309.6 m).
- **Night lighting.** Six studio area lights outside, plus 48 simulated interior
  point lights scattered at random plan positions and heights standing in for
  the thousands of fixtures, warm and cool. Floor plates neither take light nor cast shadow, so the interior
  glow carries up and down the shaft instead of pooling on one plate.
- **Flat roof, 294 m.** The tower stops at the apartment band: one deck slab and
  a 1.2 m parapet, nothing above it.

The shallow plan is what makes the strata legible: with only 36 m of depth the
long faces stay almost flat and the bands read as continuous horizontal ribbons,
while the short faces show the same sequence compressed into a narrow slice. Two
service cores stand on the long axis, so the glazed bands read as occupied floors
rather than a hollow box. The review renders use a dusk sky and a low sun: the
published model photography is shot on a dark ground, and a dark sky is also what
keeps the glazing reading as glass instead of as a mirror of a bright overcast
dome.

| Whole building | Elevation |
| --- | --- |
| ![The Stack 3, whole building](the_stack3/images/stack3-preview.png) | ![The Stack 3, elevation](the_stack3/images/stack3-elevation.png) |

| Retail base | Glazed apartment bays |
| --- | --- |
| ![The Stack 3, retail base](the_stack3/images/stack3-base.png) | ![The Stack 3, brick apartments](the_stack3/images/stack3-detail.png) |

| Narrow face |
| --- |
| ![The Stack 3, narrow face](the_stack3/images/stack3-side.png) |

Build, render and verify with:

```bash
blender --background --factory-startup --python-exit-code 1 --python the_stack3/build_stack3.py
blender --background --factory-startup --python-exit-code 1 --python the_stack3/build_stack3.py -- --views preview elevation base detail side
blender --background --factory-startup --python-exit-code 1 --python the_stack3/verify_stack3.py -- the_stack3/out/the_stack3.blend
```

The saved `.blend` opens with an exterior viewport view baked in: about 200 m
out from the slab, 3/4 angle, Material Preview, with the viewport lens left at
its normal 50 mm (no wide-angle distortion). From 200 m a 350 m tower does not
fit in frame; `Home` frames the whole model, and `Numpad 0` shows the separate
whole-building render camera.

## Repository Structure

Each work has its own directory with its scripts, `PROGRESS.md`, reference
`images/` and a Git-ignored `out/` for build products.

```text
works/
  highrise_house/   # Twin residential towers and podium (build_house.py, verify, render_views, update_*)
  office_tower/     # Separate procedural office-tower study
  centre_pompidou/  # Centre Pompidou model
  abeno_harukas/    # Approximate Abeno Harukas model and reference figures
  the_stack/        # The Stack, first generation, plus the web GLB exporter
  the_stack2/       # The Stack, second generation
  the_stack3/       # The Stack, third generation (stacked bands)
  ship/             # Purple liner imported from longtest 25.skp
  shared/           # materials.py, open_in_blender.py, check_stack_zfight.py, rebuild_web_assets.py, optimize_vehicles.mjs
fc3s_cad/           # 1:1 1989 Mazda Savanna RX-7 FC3S Series 5 structured parametric CAD generator
century_cad/        # 1:1 1997-2017 Toyota Century V12 (E-GZG50) structured parametric CAD generator
r32_cad/            # Nissan Skyline GT-R (E-BNR32) vehicle generator & converter
nbox_cad/           # Honda N-BOX (JF5) kei-car CAD generator
model_viewer/       # Three.js WebGPU standalone architecture & JDM vehicle showcase
streets/
  web/                # Three.js procedural Japanese streetscape, 24H atmosphere & GLSL Interior Mapping
  native/             # ThreeRT WGSL path-traced streetscape & Blender Cycles offline renderer
  images/             # Presentation renders for README
  ARCH.md             # Shared GLB pipeline & ThreeRT vs. Cycles lighting unit conversion
  INTERIOR_MAPPING.md # Analytic ray-box Interior Mapping design across Web / ThreeRT / Cycles
optics/             # ThreeRT optical dispersion & material verification (prism/, diamond/, the-stack-final.mts)
package.json        # Serve, glTF optimization, and ThreeRT scripts
```

## Usage

Blender 5.x is required. The project is currently developed with Blender 5.2.0 LTS.

### Build the Scene

```bash
blender --background --factory-startup --python highrise_house/build_house.py
```

The build writes model outputs to `highrise_house/out/`:

- `highrise_house.blend`: the complete editable scene
- `highrise_house.glb`: an uncompressed glTF export for web and other DCC viewers

And writes the overall preview render to `/tmp/blender-works/highrise_house/preview.png`.

The GLB carries no Draco or meshopt compression, so any importer can read its
buffers; that costs size (about 27 MB uncompressed against 1.8 MB compressed).
Glass is exported as a physically transmissive Principled stand-in —
`KHR_materials_transmission` at IOR 1.52, so PBR viewers refract and reflect the
facade — because glTF cannot describe the EEVEE transparent/glossy mix and the
panes would otherwise arrive opaque white. Blender's virtual lighting is left
out — the AREA lamp rig and the viewer's former client-side area-light grid —
while the modelled lamp panels stay and keep glowing at an export-safe
strength instead of the render's 100-360. The swap is in memory only: the saved
`.blend` and the preview render keep the original EEVEE glass, lights and
panels. Add `--draco` to compress the GLB for decoder-aware viewers.

Append `--no-render` to generate the model without rendering the preview.

### Open the Scene

```bash
./highrise_house/view.sh
```

This opens `highrise_house/out/highrise_house.blend` and switches the 3D viewport to Material Preview. Blender's default Solid mode ignores the project materials and otherwise displays the model as a flat grey mass.

### Render Presentation Views

```bash
blender --background --factory-startup --python highrise_house/render_views.py -- highrise_house/out/highrise_house.blend
```

The renderer writes all views to `/tmp/blender-works/highrise_house/`, including two reproducible ground-level upward views. The README images are repository snapshots stored in each work's `images/` directory, allowing GitHub to display the project without relying on external release assets.

### Run Validation

```bash
blender --background --factory-startup --python highrise_house/verify_house.py -- highrise_house/out/highrise_house.blend
```

The verifier checks tower dimensions, floor and window modules, glazing, service cores, sky gardens, podium continuity, pilotis clearance, and saved viewport settings. The current saved scene includes later three-level podium and truss-height adjustments, so several older assertions still report baseline mismatches and need to be synchronized with the latest design.

## Parametric Model

Key dimensions are derived from window count, floor height, and residential-group count instead of being assembled as fixed masses. Adding one 4 m module to a long facade increases the corresponding tower width by exactly 4 m. Changing the residential group count updates the floors, core tops, sky-garden positions, and camera framing together.

The two residential tower configurations are defined by the `configure_tower()` calls in `build_house.py`:

```python
configure_tower(2, 18, core_column_bays=2)  # Existing tower
configure_tower(3, 20, core_column_bays=3)  # Adjacent tower
```

Materials are centralized in `materials.py`. The default palette combines warm pale stone, neutral transparent glass, dark anodized metal, and subdued green planting. Interior depth comes from discrete ceiling fixtures with deterministic warm, cool, and off states rather than a uniformly emissive surface placed behind the glazing.

Because a real fit-out has thousands of fixtures, the scene also carries six `Interior_Lights_*` area lights per tower (`INTERIOR_LIGHT_COUNT`, `INTERIOR_LIGHT_ENERGY`, `INTERIOR_LIGHT_REACH`). They are shadowless on purpose: a shadowed area light is stopped by the floor plate and can only light its own storey, which is exactly why the same effect otherwise needs one light per room. `cutoff_distance` keeps that unshadowed reach inside the shaft. Each tower's rig is parented to one empty, so it moves with its tower and can be hidden in a single click; build with `-- --no-interior-lights` for an A/B without it. It is an approximation of brightness, not a lighting design: the interior of the real building would vary room by room.

## Current Status

The current scene is saved as `highrise_house/out/highrise_house.blend`. The README imagery has been captured and rendered from that scene, including the two ground-level upward views. Scene building and batch rendering are reproducible; validation runs successfully but still contains several podium and truss assertions based on an earlier scene baseline.
