"""Sample the reimported upper shell against the unmodified source surface."""
from pathlib import Path
import sys
import bpy
import numpy as np
from mathutils import Matrix
from mathutils.bvhtree import BVHTree
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from build_cabin import BODY,OUT,SOURCE,load_mesh

obj=load_mesh(SOURCE)
obj.data.transform(Matrix.Translation((0,0,.684)) @ Matrix.Scale(2.3,4))
ref=BVHTree.FromObject(obj,bpy.context.evaluated_depsgraph_get())
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=str(OUT/'993_cabin.glb'))
objects=bpy.context.scene.objects
for o in objects:
    if o.name==BODY or o.name.startswith('Glass.'):
        p=np.array([o.matrix_world@f.center for f in o.data.polygons])
        if o.name==BODY:
            p=p[(p[:,2]>1.21)&(abs(p[:,1])<.52)&(p[:,0]>-.15)&(p[:,0]<.8)]
        d=[1000*ref.find_nearest(q)[3] for q in p]
        print(o.name,len(d),'median / p95 / maximum mm',np.round(np.percentile(d,[50,95,100]),2))
