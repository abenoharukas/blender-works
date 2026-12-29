"""Fixed inspection cameras corresponding to the four user references."""
from pathlib import Path
import sys
import bpy
from mathutils import Vector

root=Path(__file__).resolve().parent
out=Path('/tmp/blender-works/NSX')/sys.argv[-1]
out.mkdir(exist_ok=True,parents=True)
bpy.ops.wm.open_mainfile(filepath=str(root/'out/na1.blend'))
scene=bpy.context.scene
bpy.data.collections['Raised lamps'].hide_render=True
scene.render.engine='BLENDER_WORKBENCH'
sh=scene.display.shading
sh.light='MATCAP'
sh.studio_light='basic_side.exr'
sh.color_type='MATERIAL'
scene.render.resolution_percentage=100
scene.render.resolution_x=1344
scene.render.resolution_y=624
cam=scene.camera
for name,eye,target,width in [
        ('museum',(5.55,-1.67,.72),(3.29,-.77,.635),1.56),
        ('side',(1.27,-15,.68),(1.27,0,.62),4.73),
        ('quarter',(6.98,4.43,1.19),(1.83,0,.59),4.07),
        ('low',(7.42,3.21,.83),(1.82,0,.52),3.99),
        ('rear',(17,0,.64),(2.4,0,.58),2.98)]:
    cam.data.type='PERSP'
    cam.location=eye
    direction=Vector(target)-cam.location
    cam.rotation_euler=direction.to_track_quat('-Z','Y').to_euler()
    cam.data.lens=36*direction.length/width
    scene.render.filepath=str(out/(name+'.png'))
    bpy.ops.render.render(write_still=True)
