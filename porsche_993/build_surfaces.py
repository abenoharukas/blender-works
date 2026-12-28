"""Fit central surface samples in unscaled GLB coordinates. Run with blender -b -P."""
import sys
from pathlib import Path
import json
import bpy
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from build_reference import SOURCE, PROXY, OUT, load_mesh, snapshot

# Central test regions only. Avoid lamps, seals, window frames and panel edges.
REGIONS = [
    ('Bonnet', -.815, -.355, .185, 3),
    ('Windshield', -.255, -.095, .200, 2),
    ('Roof', -.035, .325, .205, 2),
    ('Rear glass', .390, .570, .175, 2),
    ('Deck', .665, .815, .170, 2),
]


def grid(region, n):
    _, start, end, width, _ = region
    x = np.linspace(start, end, n)
    y = np.linspace(-width, width, n)
    return np.meshgrid(x, y)


def heights(tree, x, y):
    return np.array([tree.ray_cast((a, b, 1), (0, 0, -1))[0].z
                     for a, b in zip(x.flat, y.flat)]).reshape(x.shape)


def basis(region, x, y):
    _, start, end, width, degree = region
    u = (2*x - start - end)/(end - start)
    v = y/width
    return np.stack([u**i for i in range(degree+1)] + [v*v, u*v*v, v**4], axis=-1)


def fit(region, tree):
    x, y = grid(region, 31)
    z = heights(tree, x, y).ravel()
    a = basis(region, x, y).reshape(len(z), -1)
    # Robust regression suppresses local outliers such as the roof antenna.
    weights = np.ones_like(z)
    for _ in range(12):
        coeff = np.linalg.lstsq(a*weights[:, None], z*weights, rcond=None)[0]
        weights = np.minimum(1, .001/np.maximum(abs(z-a@coeff), 1e-10))**.5
    return coeff


def surface(region, coeff):
    x, y = grid(region, 65)
    z = basis(region, x, y) @ coeff
    mesh = bpy.data.meshes.new(region[0])
    mesh.from_pydata(list(zip(x.flat, y.flat, z.flat)), [],
                     [(i, i+1, i+66, i+65) for i in range(64*65) if i%65 != 64])
    mesh.update()
    mesh.polygons.foreach_set('use_smooth', np.ones(len(mesh.polygons), bool))
    obj = bpy.data.objects.new(region[0], mesh)
    bpy.context.scene.collection.objects.link(obj)
    obj['coefficients'] = coeff.tolist()
    obj.color = (.07, .42, .66, 1)
    bpy.context.view_layer.update()
    return snapshot(obj)[2]


def stripes(z, x, y):
    # Slope bands in two directions, using identical sampling for each surface.
    dy, dx = np.gradient(z, y[:, 0], x[0])
    phase = (dx + .45*dy)*65
    return .06 + .9/(1 + np.exp(-5*np.cos(phase)))


def measure(region, trees, model, length):
    x, y = grid(region, 129)
    x, y = x[1:-1, 1:-1], y[1:-1, 1:-1]
    fitted = heights(model, x, y)
    results, views = {}, []
    for label, tree in trees.items():
        z = heights(tree, x, y)
        err = abs(fitted-z)/length
        peak = np.unravel_index(err.argmax(), err.shape)
        results[label] = dict(p50=float(np.median(err)), p95=float(np.percentile(err, 95)),
                              maximum=float(err.max()), worst_xy=[float(x[peak]), float(y[peak])])
        views.append(stripes(z, x, y))
    views.append(stripes(fitted, x, y))
    return results, np.concatenate(views, axis=1)


def main():
    raw, _, original = snapshot(load_mesh(SOURCE))
    length = float(np.ptp(raw[:, 0]))
    reference = load_mesh(PROXY)
    proxy = snapshot(reference)[2]
    reference.hide_set(True)
    reference.hide_render = True
    reference.select_set(False)
    bpy.context.view_layer.objects.active = None
    report = {'units': 'absolute vertical deviation / source length, 127x127 per region',
              'columns': ['original', 'proxy', 'fit'], 'regions': {}}
    rows = []
    for region in REGIONS:
        coeff = fit(region, proxy)
        model = surface(region, coeff)
        stats, view = measure(region, dict(original=original, proxy=proxy), model, length)
        report['regions'][region[0]] = stats
        rows.append(view)
        print(region[0], stats)
    check_out = Path('/tmp/blender-works/porsche_993')
    check_out.mkdir(parents=True, exist_ok=True)
    (check_out/'surface_errors.json').write_text(json.dumps(report, indent=2))
    pixels = np.vstack(rows[::-1]).repeat(2, axis=0).repeat(2, axis=1)
    pixels[::254] = pixels[:, ::254] = 0
    img = bpy.data.images.new('Slope stripes', pixels.shape[1], pixels.shape[0])
    rgba = np.ones((*pixels.shape, 4), np.float32)
    rgba[:, :, :3] = pixels[:, :, None]
    img.pixels.foreach_set(rgba.ravel())
    img.filepath_raw = str(check_out/'slope_stripes.png')
    img.file_format = 'PNG'
    img.save()
    bpy.data.images.remove(img)
    for area in bpy.context.screen.areas:
        if area.type == 'VIEW_3D':
            space = area.spaces.active
            space.region_3d.view_distance = 2.4
            space.shading.color_type = 'OBJECT'
            space.overlay.show_overlays = False
    bpy.ops.wm.save_as_mainfile(filepath=str(OUT/'993_surface_study.blend'))


if __name__ == '__main__':
    main()
