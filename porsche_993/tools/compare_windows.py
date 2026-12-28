"""Project saved side glass borders onto the original FBX in two views."""
import bpy,bmesh
import numpy as np
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree
from pathlib import Path
import tempfile
root=Path(__file__).resolve().parents[1]
out=Path('/tmp/blender-works/porsche_993/debug')
out.mkdir(parents=True,exist_ok=True)
scene=bpy.context.scene
cam=scene.camera
for ob in list(scene.objects):
    ob.hide_render=ob!=cam
panes=[scene.objects[name+' '+s] for s in 'LR' for name in ['Door glass','Quarter glass','Vent glass'] if name+' '+s in scene.objects]
bpy.ops.import_scene.fbx(filepath=str(root/'refs'/'porsche_993_meshy_quad_20k.fbx'))
src=next(o for o in bpy.context.selected_objects if o.type=='MESH' and not o.hide_render)
v=np.array([src.matrix_world@p.co for p in src.data.vertices])
v=(v-(v.max(0)+v.min(0))/2)*2.3
v[:,2]+=.672
if 'plan_registration' in scene:
    import sys
    sys.path.insert(0,str(root))
    from plan_registration import remap
    v=remap(v/1)*1
src.matrix_world=Matrix.Identity(4)
src.data.vertices.foreach_set('co',v.astype('f').ravel())
src.data.update()
tree=BVHTree.FromPolygons(v.tolist(),[list(p.vertices) for p in src.data.polygons])
scene.render.engine='BLENDER_WORKBENCH'
scene.display.shading.color_type='TEXTURE'
scene.display.shading.light='FLAT'
scene.display.shading.show_cavity=False
scene.render.resolution_x=1200
scene.render.resolution_y=580
scene.render.resolution_percentage=100
scene.view_settings.view_transform='Standard'
cam.data.type='ORTHO'
cam.data.ortho_scale=2.4
def shot(name,ang=(0,-6,0)):
    target=Vector((.3,0,1.05))
    cam.location=target+Vector(ang)
    cam.rotation_euler=(-Vector(ang)).to_track_quat('-Z','Y').to_euler()
    scene.render.filepath=str(out/(name+'.png'))
    bpy.ops.render.render(write_still=True)
shot('source_side')
tag='before' if 'before' in bpy.data.filepath else 'after'
mat=bpy.data.materials.new('Contour')
mat.diffuse_color=(1,.05,.005,1)
contours=[]
for ob in panes:
    bm=bmesh.new()
    bm.from_mesh(ob.data)
    dist=[]
    for p in bm.verts:
        q=ob.matrix_world@p.co
        dist.append(tree.find_nearest(q)[3]*1000)
    print(ob.name,'mean,median,p95,max',np.round([np.mean(dist),*np.percentile(dist,[50,95,100])],2))
    if ob.name.endswith('R'):continue
    data=bpy.data.curves.new('Lines','CURVE')
    data.dimensions='3D'
    data.bevel_depth=.002
    data.materials.append(mat)
    obj=bpy.data.objects.new('Contour',data)
    scene.collection.objects.link(obj)
    for e in bm.edges:
        if e.is_boundary:
            path=data.splines.new('POLY');path.points.add(1)
            for j,p in enumerate(e.verts):
                q=ob.matrix_world@p.co
                contours.append((path.points[j],q))
for suffix,direction in [('outline',(0,-6,0)),('rear_outline',(3,-5,2.3))]:
    for pt,q in contours:
        pt.co=(*(q+Vector(direction).normalized()*.45),1)
    shot(tag+'_'+suffix,direction)
