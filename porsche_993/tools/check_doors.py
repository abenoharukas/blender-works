"""Measure reimported surfaces on a common lateral grid against the intact 58MB reference."""
import sys
from pathlib import Path
import bpy
import numpy as np
from mathutils.bvhtree import BVHTree

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from build_doors import ROOT, OUT, BODY, scan

x,z,source = scan()
for p in [ROOT/'out/parts/993_parts.glb',OUT/'993_doors.glb']:
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=str(p))
    scene = bpy.context.scene
    body = scene.objects[BODY]
    print(p.name, sum(len(o.data.loop_triangles) for o in scene.objects if o.type=='MESH'))
    points,faces = [],[]
    for obj in scene.objects:
        if obj==body or obj.name.startswith('Pull.'):
            n = len(points)
            points.extend(obj.matrix_world@v.co for v in obj.data.vertices)
            faces.extend([n+i for i in f.vertices] for f in obj.data.polygons)
    tree = BVHTree.FromPolygons(points,faces)
    for s,ref in zip([-1,1],source):
        h = [tree.ray_cast((i*.001,s*1.2,k*.001),(0,-s,0))[0]
             for i,k in zip(x.flat,z.flat)]
        assert all(a is not None for a in h)
        y = np.array([a.y*s*1000 for a in h]).reshape(x.shape)
        skin = (x>=-660)&(x<=310)&(z>=385)&(z<=810)&((z<710)|(x<260))
        for name,mask in [('full rectangle',np.ones_like(skin)),('main skin',skin)]:
            print(s,name,'mm',np.percentile(abs(y[mask]-ref[mask]),[50,95,99,100]))
        points_ref = np.stack((x,s*ref,z),axis=-1).reshape(-1,3)*.001
        near = [1000*tree.find_nearest(q)[3] for q in points_ref]
        print('Source to nearest mm',np.percentile(near,[50,95,99,100]))
        index = np.unravel_index(abs(y-ref).argmax(),y.shape)
        print('Largest lateral jump at x,z', x[index],z[index])
