import bpy
from mathutils import Vector
from pathlib import Path
bpy.ops.wm.open_mainfile(filepath=str(Path(__file__).resolve().parent/"out/na1.blend"))
s=bpy.context.scene
s.render.engine='CYCLES'
s.cycles.samples=12
s.cycles.max_bounces=4
s.cycles.use_denoising=True
s.view_settings.view_transform='AgX'
s.view_settings.look='AgX - Medium High Contrast'
s.view_settings.exposure=-1.55
s.world.color=(.33,.36,.42)
bpy.ops.mesh.primitive_plane_add(size=120,location=(0,0,-.001))
m=bpy.data.materials.new('Cove')
m.diffuse_color=(.19,.205,.22,1)
bpy.context.object.data.materials.append(m)
for loc,power,l,w in [((1,1,5),680,6,2),((-2,2,2.8),380,3,1),((2,-5,2),260,6,1),((4,3,2),400,4,.7)]:
    bpy.ops.object.light_add(type='AREA',location=loc)
    ob=bpy.context.object
    ob.data.shape='RECTANGLE'
    ob.data.size=l
    ob.data.size_y=w
    ob.data.energy=power
    ob.rotation_euler=(Vector((1.3,0,.5))-ob.location).to_track_quat('-Z','Y').to_euler()
import sys
s.render.resolution_percentage=65 if 'draft' in sys.argv else 100
s.render.resolution_y=800
s.camera.data.type='PERSP'
for name,pos,target,lens in [
    ('front',(-5.45,-5.7,1.65),(1.02,0,.56),59),
    ('rear',(7.55,-5.7,1.41),(1.57,0,.55),59),
    ('nose',(-5.5,0,1.05),(-.43,0,.58),73),
    ('tail',(7.9,0,.78),(3.12,0,.58),70)]:
    s.camera.location=pos
    s.camera.rotation_euler=(Vector(target)-s.camera.location).to_track_quat('-Z','Y').to_euler()
    s.camera.data.lens=lens
    s.render.filepath='/tmp/blender-works/NSX/studio-'+name+'.png'
    bpy.ops.render.render(write_still=True)
