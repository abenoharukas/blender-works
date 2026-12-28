# Project verification

This repository contains independent procedural Blender scenes. Keep changes to one building isolated from the other generators. Blender 5.2.0 LTS is installed as `blender` in the current development environment.

## Layout

Each work lives in its own top-level directory: `highrise_house/`, `office_tower/`, `centre_pompidou/`, `abeno_harukas/`, `the_stack/`, `the_stack2/`, `the_stack3/`, `ship/`, `NSX/`, `porsche_993/`, `seibu30000/`, etc. A work directory holds its tracked build/verify/comparison scripts (or a `tools/` subdirectory), `PROGRESS.md`, reference `images/` or `refs/`, and a Git-ignored `out/` for **model build products only** (`.blend`, `.glb`, plus runtime build caches/bundles where applicable). Shared code (`materials.py`, `open_in_blender.py`, `check_stack_zfight.py`) lives in `shared/`; generators add it to `sys.path`. The web viewer stays in `model_viewer/`. Commands below are run from the repository root. Do not put new scripts, images or outputs at the top level.

### Output vs. Inspection Artifacts (`out/` vs. `/tmp/blender-works/`)

- **`<work>/out/` holds model files only** (`.blend`, `.glb`). Always set `bpy.context.preferences.filepaths.save_version = 0` before saving so `.blend1` backups do not accumulate in `out/`. Never write `.py` scripts, review renders (`.png`, `.jpg`, `.svg`, `.mp4`), comparison overlays, or diagnostic/verification reports (`.json`, `.csv`, `.txt`, `.html`, logs) into `<work>/out/`.
- **All inspection, review, comparison, and verification outputs go to `/tmp/blender-works/<work>/`** and must never be committed or placed inside `<work>/out/`.
- **Reusable comparison/verification/calibration scripts** belong in tracked repo directories (`<work>/` or `<work>/tools/`), never in `out/`. One-off scratch diagnostic scripts belong only in `/tmp/` and should not be left in the repo.
- **Record durable inspection findings in tracked Markdown documentation** (e.g., `README.md`, `REFERENCES.md`) when appropriate, rather than storing generated inspection images or raw dumps inside the repository.

## Abeno Harukas

- The canonical Abeno Harukas generator lives in `abeno_harukas/build.py` (with plan/elevation definitions in `abeno_harukas/geometry.py` and verification in `abeno_harukas/measure.py`). See `abeno_harukas/README.md` for drawing calibration, floor schedule, and photo-estimated scope.
- Build the editable scene and render review views: `blender --background --factory-startup --python-exit-code 1 --python abeno_harukas/build.py`.
- Build without rendering: append `-- --no-render` (or a trailing `--`).
- Render selected views: append `-- street axon plan24` (or any subset of camera names defined in `build.py`).
- Verify the saved scene and export the floor/suite measurement CSV: `blender --background --factory-startup --python-exit-code 1 --python abeno_harukas/measure.py`.
- Check syntax and whitespace: `python3 -m py_compile abeno_harukas/*.py` and `git diff --check`.
- Model output is `abeno_harukas/out/abeno_harukas.blend` (Git-ignored); all review renders and `dimensions.csv` go to `/tmp/blender-works/abeno_harukas/`. File existence does not depend on Git tracking.
- Coordinate system is metres with the north edge of the office brochure drawing at +Y, right at +X, Z up. The main street camera sits at 1.7 m eye height and must frame the entire building (all floor corners within NDC `(0.01, 0.99)`).
- Glazing reuses `shared/materials.py`'s `make_glass` (EEVEE preview mix + Cycles Principled BSDF with `Transmission Weight = 1`, `Roughness = 0`) and `make_frosted_glass_film` for solar blinds.
- `measure.py` reopens `abeno_harukas/out/abeno_harukas.blend` and checks footprint/slab/roof continuity at F16/F23/F38, office rental zone areas against the brochure, atrium openings, mast-to-belt-truss alignment, crown glazing, rear splay angles, monotonic elevations, and main camera framing.

## Street renders

- **No wide angle.** Street review images are shot at a 50 mm focal length on a 36 mm sensor (horizontal FOV ~39.6°). The scene's own 52° vertical FOV preset is a wide-angle lens: do not use it for stills; it visibly distorts the buildings. Pass the 50 mm camera explicitly to both Cycles and ThreeRT (or copy `--pos`, `--dir`, `--fov` from the Web camera HUD for matching walk views).
- Name review images `<engine>-<weather>-<time>-<view>.png` (`cycles-clear-day-street.png`, `threert-clear-night-street.png`). Side-by-side comparisons must be full resolution, never downscaled.
- **No automated browser/Playwright test suites.** Do not write or run Playwright or automated test suites on this repository.
- **No glTF glass/material mutation in web viewers.** Never mutate, replace, or override loaded glTF material PBR/glass properties in `streets/web/main.js`, `streets/web/atmosphere.js`, or `model_viewer/main.js`, and never modify Three.js library files.
- **ThreeRT vs. Cycles lighting units & shared GLB pipeline (`streets/ARCH.md`).**
  - Both engines share `streets/native/out/playground_street_rt.glb` (exported locally via `node streets/native/export_street_glb.mjs`, which bakes `streets/native/offline_emissive.json` in physical nits and invalidates `cycles-street*-base.blend`) and `streets/native/playground-scene.json` (30 Shotengai streetlamp point lights placed 20 cm below each opaque Suzuran globe at `y = terrainY + 0.20 + 3.88 m`).
  - ThreeRT uses physical SI units (`PointLight` in `cd`, emissives & `SkyAtmosphere.glowIntensity` in `nits`, manual `EV100 = 8.0` at blue hour / `7.5` at night) while Cycles stays at neutral `exposure = 0.0` with radiant flux (`W`) + `street_scale = 0.0062` (blue) / `0.0045` (night).
  - Convert point lights at `exposure = 0.0` via $P_{\text{Cycles}} \approx (I_{\text{ThreeRT}} / 256) \cdot 4\pi \approx 0.049 \cdot I$ (tuned to `260 W` blue / `185 W` night for rich pools). Always update `offline_emissive.json` and re-run `node streets/native/export_street_glb.mjs` whenever adding new night-emissive street materials (such as `terrace_lamp_glow`). See `streets/ARCH.md` for the full conversion table.

## Progress logs

- Each work has its own `PROGRESS.md` in its directory (there is no shared top-level `progress.md` any more). Record a work's special handling and non-obvious decisions there, never in another work's log.
- Do not write or update any `PROGRESS.md` unless the user explicitly asks for it in the current message. The global instruction to keep a progress log is overridden here; never write it proactively.
