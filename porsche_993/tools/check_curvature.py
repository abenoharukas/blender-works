"""Run with blender -b out/993_clean.blend -P tools/check_curvature.py [-- --views]."""
from collections import defaultdict
from pathlib import Path
import csv
import sys

import bpy
import numpy as np
from mathutils import Vector


scene = bpy.context.scene
out = Path('/tmp/blender-works/porsche_993')
out.mkdir(parents=True, exist_ok=True)
prefix = Path(bpy.data.filepath).stem
findings = []


def coords(obj):
    return np.array([obj.matrix_world @ v.co for v in obj.data.vertices], dtype=float) * 1000


def angle(a, b):
    return np.degrees(np.arctan2(np.linalg.norm(np.cross(a, b), axis=-1), (a*b).sum(axis=-1)))


def scan(name):
    obj = scene.objects[name]
    p = coords(obj)
    edges = defaultdict(list)
    normals = np.array([f.normal[:] for f in obj.data.polygons])
    for face in obj.data.polygons:
        if face.use_smooth and (face.material_index == 0 or name == 'Rear light panel'):
            for e in face.edge_keys:
                edges[e].append(face.index)
    border = defaultdict(list)
    inner = []
    for (a, b), faces in edges.items():
        if len(faces) == 1:
            border[a].append(b)
            border[b].append(a)
        elif len(faces) == 2:
            inner.append((a, b, *faces))
    if inner:
        a, b, i, j = np.array(inner).T
        mid = (p[a]+p[b])/2
        bend = angle(normals[i], normals[j])
        # Neighbouring face centres above the tangent plane indicate a valley.
        centres = np.array([f.center[:] for f in obj.data.polygons])
        concave = ((centres[j]-centres[i])*normals[i]).sum(axis=1) > 0
        for label, mask in [('concave', concave), ('convex', ~concave)]:
            ids = np.flatnonzero(mask & (bend > 12))
            for idx in ids:
                findings.append((name, label, round(float(bend[idx]), 3), *mid[idx].round(2), i[idx], j[idx]))
            if ids.size:
                k = ids[bend[ids].argmax()]
                print(name, label, 'over 12 deg', len(ids), 'peak', round(bend[k], 2), 'mm', mid[k].round(1))
    if name == 'Rear light panel':
        mats = np.array([face.material_index for face in obj.data.polygons])
        split = np.logical_xor(mats[i] == 1, mats[j] == 1)
        print('Amber seam lateral spread mm', round(np.ptp(abs(p[np.r_[a[split], b[split]], 1])), 3))
        q = p[list(border)]
        for high in (True, False):
            z = q[(abs(q[:, 1]) < 700) & ((q[:, 2] > 590) == high), 2]
            print('Tail', 'top' if high else 'bottom', 'height spread mm', round(np.ptp(z), 3))
    if name in ('Windshield', 'Vent glass R', 'Vent glass L'):
        turns = []
        for v, pair in border.items():
            x, y, z = p[v]
            if len(pair) == 2 and z > 1060 and abs(y) > 420 and x < -110:
                a, b = pair
                turns.append((angle(p[v]-p[a], p[b]-p[v]), v))
        if turns:
            peak, v = max(turns)
            print(name, 'upper corner max turn', round(peak, 2), 'mm', p[v].round(1))


for panel in ('Shell', 'Nose', 'Rear bumper', 'Bonnet', 'Engine lid', 'Cowl', 'Rear light panel',
              'Door L', 'Door R', 'Windshield', 'Vent glass L', 'Vent glass R',
              'Door glass L', 'Door glass R', 'Quarter glass L', 'Quarter glass R', 'Backlight'):
    scan(panel)

for side in ('L', 'R'):
    lamp = scene.objects['Headlamp.' + side]
    ring = coords(lamp).reshape(-1, 11, 3)[:, 7]
    # Measure the same frontal projection as the blueprint.
    width, height = np.ptp(ring[:, 1:], axis=0)
    print(lamp.name, 'front width/height mm', round(width, 2), round(height, 2))


# Recesses and folded edges also appear here. Inspect peaks in context.
with (out / f'{prefix}-curvature.csv').open('w', newline='') as stream:
    writer = csv.writer(stream)
    writer.writerow(('panel', 'bend', 'degrees', 'x_mm', 'y_mm', 'z_mm', 'face_a', 'face_b'))
    writer.writerows(sorted(findings, key=lambda row: -row[2]))

if '--views' in sys.argv:
    cam = scene.camera
    cam.data.type = 'ORTHO'
    scene.render.resolution_percentage = 100
    scene.display.shading.color_type = 'MATERIAL'
    for view, target, direction, width, height in (
            ('rear', (1.92, 0, .59), (1, 0, 0), 2.05, 520),
            ('straight-front', (-1.85, 0, .52), (-1, 0, 0), 2.05, 650),
            ('front', (-1.85, 0, .52), (-.94, 0, .342), 2.05, 650),
            ('corner', (-.18, .55, 1.13), (0, 1, 0), .55, 760),
            ('tail', (1.95, .32, .59), (1, .26, .48), 1.52, 700)):
        cam.location = Vector(target) + Vector(direction)*6
        cam.rotation_euler = (-Vector(direction)).to_track_quat('-Z', 'Y').to_euler()
        cam.data.ortho_scale = width
        scene.render.resolution_x, scene.render.resolution_y = 1360, height
        scene.render.filepath = str(out / f'{prefix}-{view}.png')
        bpy.ops.render.render(write_still=True)
