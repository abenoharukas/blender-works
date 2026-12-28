"""Blender background script. Geometry-only proxy in the original GLB coordinates."""
from pathlib import Path
import json
import bpy
import numpy as np
from mathutils.bvhtree import BVHTree

ROOT = Path(__file__).resolve().parent
OUT = ROOT / 'out'
OUT.mkdir(exist_ok=True)
SOURCE = ROOT / 'refs/porsche_993_meshy.glb'
PROXY = OUT / '993_reference_100k.glb'


def load_mesh(path):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=str(path))
    obj, = [o for o in bpy.context.scene.objects if o.type == 'MESH']
    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    return obj


def snapshot(obj):
    mesh = obj.data
    xyz = np.empty(len(mesh.vertices)*3, np.float32)
    mesh.vertices.foreach_get('co', xyz)
    indices = np.empty(len(mesh.loop_triangles)*3, np.int32)
    mesh.loop_triangles.foreach_get('vertices', indices)
    return xyz.reshape(-1, 3), indices.reshape(-1, 3), BVHTree.FromObject(
        obj, bpy.context.evaluated_depsgraph_get())


def distances(src, dst, length):
    xyz, faces, _ = src
    rng = np.random.default_rng(993)
    a, b, c = xyz[faces].transpose(1, 0, 2)
    areas = np.linalg.norm(np.cross(b-a, c-a), axis=1).astype(float)
    ids = rng.choice(len(faces), 100000, p=areas/areas.sum())
    weights = rng.dirichlet([1, 1, 1], len(ids))
    pts = np.einsum('ij,ijk->ik', weights, xyz[faces[ids]])
    d = np.array([dst[2].find_nearest(p)[3] for p in pts])
    return dict(zip(['median', 'p95', 'p99', 'sample_max'],
                    np.percentile(d/length, [50, 95, 99, 100]).tolist()))


if __name__ == '__main__':
    obj = load_mesh(SOURCE)
    original = snapshot(obj)
    length = float(np.ptp(original[0][:, 0]))
    obj.data.materials.clear()
    while obj.data.uv_layers:
        obj.data.uv_layers.remove(obj.data.uv_layers[0])
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.mesh.remove_doubles(threshold=1e-7)
    bpy.ops.object.mode_set(mode='OBJECT')
    mod = obj.modifiers.new('Reference reduction', 'DECIMATE')
    mod.ratio = 100000 / len(obj.data.loop_triangles)
    mod.use_collapse_triangulate = True
    bpy.ops.object.modifier_apply(modifier=mod.name)
    bpy.ops.object.shade_smooth()
    obj.name = '993 reference 100k'
    bpy.ops.export_scene.gltf(filepath=str(PROXY), use_selection=True, export_materials='NONE',
                              export_normals=False, export_texcoords=False)
    reduced = snapshot(load_mesh(PROXY))
    report = dict(original_faces=len(original[1]), proxy_faces=len(reduced[1]),
                  length=length, units='fraction of original X length, 100000 area samples each',
                  source_to_proxy=distances(original, reduced, length),
                  proxy_to_source=distances(reduced, original, length))
    print(report)
    (OUT/'reference.json').write_text(json.dumps(report, indent=2))
    assert abs(len(reduced[1])-100000) < 1000
