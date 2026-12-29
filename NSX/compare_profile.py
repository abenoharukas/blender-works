"""Check the painted silhouette against the right-facing side drawing."""
from pathlib import Path
import sys
import bpy
import numpy as np
from mathutils import Vector

root=Path(__file__).resolve().parent
folder=Path('/tmp/blender-works/NSX')/sys.argv[-1]
folder.mkdir(exist_ok=True,parents=True)
bpy.ops.wm.open_mainfile(filepath=str(root/'out/na1.blend'))
s=bpy.context.scene
s.render.engine='BLENDER_WORKBENCH'
s.display.shading.light='FLAT'
s.display.shading.color_type='MATERIAL'
s.render.film_transparent=True
s.view_settings.view_transform='Standard'
s.render.resolution_percentage=100
s.render.resolution_x=554*4
s.render.resolution_y=160*4
# Align the two wheel centres horizontally, roof and road vertically.
px=283/2.53
pz=125/1.17
s.render.pixel_aspect_x=pz/px
s.render.pixel_aspect_y=1
cam=s.camera
cam.data.type='ORTHO'
cam.data.ortho_scale=554/px
cam.location=((410-277)/px,9,(341-275)/pz)
cam.rotation_euler=Vector((0,-1,0)).to_track_quat('-Z','Y').to_euler()
bpy.data.collections['Raised lamps'].hide_render=True
for o in s.objects:
    if o.name.startswith(('Mirror','Wiper','Stop strip')):
        o.hide_render=True
s.render.filepath=str(folder/'right-facing.png')
bpy.ops.render.render(write_still=True)

def read(path):
    img=bpy.data.images.load(str(path))
    p=np.empty(4*img.size[0]*img.size[1],'f')
    img.pixels.foreach_get(p)
    return p.reshape(img.size[1],img.size[0],4)[::-1]

ref=read(root/'refs/na1_profile_sketch.png')[195:355,:,:3]
canvas=np.repeat(np.repeat(ref,4,axis=0),4,axis=1)*.9+.08
image=read(s.render.filepath)
r,g,b,a=image.transpose(2,0,1)
mask=(r>g*3)&(r>.15)&(a>.5)
edge=mask.argmax(axis=0)
for x in range(4*46,4*513):
    y=edge[x]
    if y:
        canvas[y-2:y+3,x]=(.008,.29,.91)
img=bpy.data.images.new('Side check',width=554*4,height=160*4,float_buffer=True)
img.pixels.foreach_set(np.dstack([canvas,np.ones_like(a)])[::-1].astype('f').ravel())
img.save_render(str(folder/'profile-overlay.png'),scene=s)
# Hand-read stations in the original drawing, excluding mirrors and spoiler.
data=[]
for x,y in [(505,288),(475,274),(445,264),(415,260),(385,260),(355,260),
            (325,260),(295,260),(265,258),(235,257),(205,255),(175,253),
            (145,252),(115,251),(95,251)]:
    measured=np.median(edge[4*x-2:4*x+3])/4+195
    data.append((x,y,measured,measured-y))
print('Profile stations',data)
np.savetxt(folder/'profile.csv',data,fmt='%.2f',delimiter=',',header='x,reference,render,delta')
