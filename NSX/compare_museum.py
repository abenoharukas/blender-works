"""Compare the saved coupe with the four museum photographs at native size."""
from pathlib import Path
import sys
import bpy
import numpy as np
from mathutils import Vector

root=Path(__file__).resolve().parent
out=Path('/tmp/blender-works/NSX')/sys.argv[-1]
out.mkdir(parents=True,exist_ok=True)
bpy.ops.wm.open_mainfile(filepath=str(root/'out/na1.blend'))
scene=bpy.context.scene
cam=scene.camera
cam.data.type='PERSP'
scene.render.engine='BLENDER_WORKBENCH'
sh=scene.display.shading
sh.light='MATCAP'
sh.studio_light='basic_side.exr'
sh.color_type='MATERIAL'
scene.render.resolution_percentage=100
scene.view_settings.view_transform='Standard'

def pixels(path):
    img=bpy.data.images.load(str(path))
    w,h=img.size
    a=np.empty(w*h*4,dtype='f')
    img.pixels.foreach_get(a)
    rgba=a.reshape(h,w,4)[::-1]
    # Blender returns encoded samples for these byte images.
    rgb=rgba[:,:,:3]
    rgb[:]=np.where(rgb<=.04045,rgb/12.92,((rgb+.055)/1.055)**2.4)
    return rgba

def save(name,rows):
    a=np.vstack(rows)[::-1].copy()
    h,w=a.shape[:2]
    img=bpy.data.images.new(name,width=w,height=h,float_buffer=True)
    img.colorspace_settings.name="Linear Rec.709"
    img.pixels.foreach_set(a.ravel())
    img.save_render(str(out/(name+'.png')),scene=scene)

rows=[]
# Fixed cameras for each pass. Aim at the optical centre of each source.
for i,(eye,target,width,top,bottom) in enumerate([
        ((-6.6,-10.65,1.17),(1.18,0,1.02),4.54,245,625),
        ((-16,0,.67),(0,0,.766),2.37,150,720),
        ((1.29,-24,.91),(1.29,0,1.15),4.94,287,640),
        ((20,0,.64),(3.36,0,.667),2.42,125,701)],1):
    source=pixels(root/'refs'/f'museum{i}.jpg')
    scene.render.resolution_y,scene.render.resolution_x=source.shape[:2]
    cam.location=eye
    direction=Vector(target)-cam.location
    cam.rotation_euler=direction.to_track_quat('-Z','Y').to_euler()
    cam.data.lens=36*direction.length/width
    scene.render.filepath=str(out/f'view{i}.png')
    bpy.ops.render.render(write_still=True)
    model=pixels(scene.render.filepath)
    rows.append(np.hstack([source[top:bottom],model[top:bottom]]))
    if i==3:
        save('sail',[a[300:460,415:835] for a in (source,model)])
        # Wheel centres read on the fixed 1024 px side view. Apply one
        # similarity transform to the whole render, with no local fitting.
        yy,xx=np.mgrid[314:600,528:1008]
        scale=(778-234)/(770-219)
        u=np.rint(234+(xx-219)*scale).astype(int)
        v=np.rint(516+(yy-526)*scale).astype(int)
        save('deck',[source[yy,xx],model[v,u]])
    if i==4:
        save('tail',[a[208:423,106:906] for a in (source,model)])
save('museum',rows)
