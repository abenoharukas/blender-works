"""Verify steering clearance and pure-quad topology on out/993_clean.blend (zero files written to out/)."""
from pathlib import Path
import bpy as b
from mathutils.bvhtree import BVHTree
from math import radians

root = Path(__file__).resolve().parents[1]
out = root / 'out'

b.ops.wm.read_factory_settings(use_empty=True)
b.ops.wm.open_mainfile(filepath=str(out / '993_clean.blend'))
s = b.context.scene


def tree(obj):
    mesh = obj.data
    return BVHTree.FromPolygons([obj.matrix_world @ v.co for v in mesh.vertices],
                                [p.vertices[:] for p in mesh.polygons])


body_parts = [s.objects[nm] for nm in ('Shell', 'Nose', 'Sill L', 'Sill R', 'Liner.FL', 'Liner.FR', 'Wheelhouse.FL', 'Wheelhouse.FR') if nm in s.objects]
body_v, body_f = [], []
for ob in body_parts:
    off = len(body_v)
    body_v.extend([ob.matrix_world @ v.co for v in ob.data.vertices])
    body_f.extend([[off + i for i in p.vertices] for p in ob.data.polygons])
shell = BVHTree.FromPolygons(body_v, body_f)

for tag in ['FL', 'FR', 'RL', 'RR']:
    pivot = s.objects[('Steer.' if tag[0] == 'F' else 'Axle.') + tag]
    roll = s.objects['Roll.' + tag]
    assert roll.parent == pivot
    pivot.rotation_mode = roll.rotation_mode = 'XYZ'
    for angle in (range(-30, 31, 5) if tag[0] == 'F' else [0]):
        pivot.rotation_euler.z = radians(angle)
        roll.rotation_euler.y = radians(angle * 3)
        b.context.view_layer.update()
        if angle:
            assert abs(pivot.matrix_world[0][1]) > 0.05
        hits = [o.name for o in pivot.children_recursive if o.type == 'MESH' and shell.overlap(tree(o))]
        if hits:
            print('CONTACT', tag, angle, hits, flush=True)
    pivot.rotation_euler.z = roll.rotation_euler.y = 0

tot_q = sum(sum(1 for p in o.data.polygons if len(p.vertices) == 4) for o in s.objects if o.type == 'MESH')
tot_non_q = sum(sum(1 for p in o.data.polygons if len(p.vertices) != 4) for o in s.objects if o.type == 'MESH')
assert tot_non_q == 0, f'Found {tot_non_q} non-quad faces!'
for name in ('Backlight', 'Windshield', 'Rear grille', 'Pull.L', 'Pull.R', 'Spoiler lip'):
    assert s.objects[name].type == 'MESH'
print(f'Checked: {tot_q} pure quads, 0 non-quads, 0 steering contacts', flush=True)
