"""Repeatable close-ups of the A pillar, door and bumper from the right."""
from pathlib import Path
import sys
import bpy
from mathutils import Vector

root=Path(__file__).resolve().parent
folder=Path('/tmp/blender-works/NSX')/sys.argv[-1]
folder.mkdir(parents=True,exist_ok=True)
bpy.ops.wm.open_mainfile(filepath=str(root/'out/na1.blend'))
scene=bpy.context.scene
scene.render.engine='BLENDER_WORKBENCH'
scene.render.resolution_x=1200
scene.render.resolution_y=900
scene.render.resolution_percentage=100
scene.display.render_aa='16'
shade=scene.display.shading
shade.light='MATCAP'
shade.studio_light='basic_side.exr'
shade.color_type='MATERIAL'
shade.show_cavity=True
shade.cavity_type='WORLD'
scene.world.color=(.048,.048,.048)
camera=scene.camera
camera.data.type='ORTHO'
for label,at,eye,width in [
    ('wrap',(2.08,-.53,.906),(.23,-1,.21),1.92),
    ('pillar',(.716,.579,.991),(-.39,.48,1),1.36),
    ('door',(.548,.848,.555),(-.12,1,.16),1.19),
    ('corner',(3.198,.754,.591),(1,.88,-.2),1.15),
    ('doors',(1.2,.82,.571),(0,1,.035),2.46),
    ('overhead',(1.2,.70,.74),(-.11,.3,1),3.18),
]:
    camera.location=Vector(at)+Vector(eye)*4
    camera.rotation_euler=(-Vector(eye)).to_track_quat('-Z','Y').to_euler()
    camera.data.ortho_scale=width
    scene.render.filepath=str(folder/(label+'.png'))
    bpy.ops.render.render(write_still=True)
