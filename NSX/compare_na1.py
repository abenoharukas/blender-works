"""Orthographic comparison against the supplied drawing, calibrated once by axle,
ground and roof, with no per-render fit. Run with Blender -- ... <iteration>."""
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
scene.render.engine='BLENDER_WORKBENCH'
scene.render.film_transparent=True
scene.render.image_settings.color_mode='RGBA'
scene.render.resolution_percentage=100
scene.view_settings.view_transform='Standard'
scene.display.shading.light='MATCAP'
scene.display.shading.studio_light='basic_side.exr'
scene.display.shading.color_type='MATERIAL'
def read(path):
    img=bpy.data.images.load(str(path))
    w,h=img.size
    a=np.empty(w*h*4,dtype='f')
    img.pixels.foreach_get(a)
    return a.reshape(h,w,4)[::-1]

def write(name,p):
    h,w=p.shape[:2]
    img=bpy.data.images.new(name,width=w,height=h,float_buffer=True)
    rgba=np.dstack((p,np.ones((h,w)))).astype('f')
    img.pixels.foreach_set(rgba[::-1].copy().ravel())
    img.save_render(str(out/(name+'.png')),scene=scene)

source=read(root/'refs/na1_user_4view.png')[:,:,:3]
source=source[122:612,:852].copy()
source=np.repeat(np.repeat(source,2,axis=1),2,axis=0)
result=np.full_like(source,.86)
overlay=source*.75+.22
stats=[]
errors={'belt':[], 'tail':[]}
# Four drawing regions. The illustration is slightly stretched vertically.
for name,sign,axle,base,left,top,width in [
        ('left',1,122,306,0,122,568),('right',-1,446,590,0,406,568),
        ('back',1,712,306,576,122,272),('front',-1,712,590,576,406,272)]:
    side=name in ('left','right')
    px=317/2.53 if side else 228/1.81
    pz=156/1.17
    height=202
    dx=sign*(left+width/2-axle)/px
    target=Vector((dx if side else 1.27,0 if side else dx,(base-top-height/2)/pz))
    camera=scene.camera
    camera.location=target+Vector((0,-10*sign,0) if side else (10*sign,0,0))
    camera.rotation_euler=(target-camera.location).to_track_quat('-Z','Y').to_euler()
    camera.data.type='ORTHO'
    camera.data.ortho_scale=width/px
    scene.render.resolution_x=width*2
    scene.render.resolution_y=height*2
    scene.render.pixel_aspect_x=pz/px
    scene.render.pixel_aspect_y=1
    scene.render.filepath=str(out/(name+'.png'))
    bpy.ops.render.render(write_still=True)
    a=read(scene.render.filepath)
    # The lamination is only 24% opaque in Workbench. Preserve the
    # half-coverage threshold on clear panes and composite over the board.
    alpha=a[:,:,3]
    mask=alpha>.5*bpy.data.materials['Smoked glazing'].diffuse_color[3]
    rgb=a[:,:,:3]
    row=slice((top-122)*2,(top-122+height)*2)
    col=slice(left*2,(left+width)*2)
    result[row,col]=rgb*alpha[:,:,None]+result[row,col]*(1-alpha[:,:,None])
    edge=mask&~(np.roll(mask,1,0)&np.roll(mask,-1,0)&np.roll(mask,1,1)&np.roll(mask,-1,1))
    for i in (0,1):
        overlay[row,col][np.roll(edge,i,axis=0) | np.roll(edge,i,axis=1)]=[.89,.025,.008]
    if side:
        # Mark the visible red/black transition below the glazing in cyan.
        for col_px in range(227*2,421*2):
            u=col_px if sign==1 else 1136-col_px
            red=mask[:,u]&(rgb[:,u,0]>rgb[:,u,1]*2)
            yy=np.flatnonzero(red)
            if len(yy):
                overlay[row,col][yy[0]:yy[0]+3,u]=[.003,.36,.58]
    if name=='left':
        for x,ref in [(122,203),(245,154),(300,149),(400,166),(470,188),(490,187),(510,182),(528,181),(540,182)]:
            y=np.flatnonzero(mask[:,2*x])
            if len(y):
                stats.append(f'top x{x} delta {top+y[0]/2-ref:+.1f}px')
        for y,ref in [(190,545),(210,546),(233,560),(245,560),(260,547),(271,540)]:
            x=np.flatnonzero(mask[(y-top)*2])
            if len(x):
                errors['tail'].append(abs(x[-1]/2-ref))
                stats.append(f'tail y{y} delta {x[-1]/2-ref:+.1f}px')
        for x,ref in [(245,202),(300,198),(350,196),(400,194)]:
            red=rgb[:,2*x,0]>rgb[:,2*x,1]*2
            y=np.flatnonzero(mask[:,2*x]&red)
            if len(y):
                errors['belt'].append(abs(top+y[0]/2-ref))
                stats.append(f'belt x{x} delta {top+y[0]/2-ref:+.1f}px')
write('orthos',result)
write('overlay',overlay)
write('comparison',np.vstack([source,result,overlay]))
for group,values in errors.items():
    stats.append(f'{group} mean absolute error {np.mean(values):.2f}px')
print(*stats,sep='\n')
(out/'errors.txt').write_text('\n'.join(stats))
