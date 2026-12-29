"""Check closed and raised lids on the saved model against factory_top.png."""
import sys
from pathlib import Path
import bpy
import numpy as np
from mathutils import Vector

root=Path(__file__).resolve().parent
sys.path.insert(0,str(root))
from na1_surface import hull
out=Path('/tmp/blender-works/NSX')/sys.argv[-1]
out.mkdir(parents=True,exist_ok=True)
bpy.ops.wm.open_mainfile(filepath=str(root/'out/na1.blend'))
s=bpy.context.scene
pods=bpy.data.collections['Raised lamps']
assert pods.hide_render and pods.hide_viewport
s.render.engine='BLENDER_WORKBENCH'
s.render.resolution_percentage=100
s.display.shading.light='MATCAP'
s.display.shading.studio_light='basic_side.exr'
s.display.shading.color_type='MATERIAL'
s.view_settings.view_transform='Standard'
cam=s.camera
cam.data.type='ORTHO'
# Envelope from the drawing, including the longitudinal centreline.
sx,sy=939/4430,382/1810
axle,centre=27+930*sx,236
s.render.resolution_x=280*3
s.render.resolution_y=400*3
s.render.pixel_aspect_x=sy/sx
s.render.pixel_aspect_y=1
cam.location=((140-axle)/sx/1000,0,6)
cam.rotation_euler=(0,0,0)
cam.data.ortho_scale=400/sy/1000
s.render.filepath=str(out/'closed.png')
bpy.ops.render.render(write_still=True)

def read(path):
    img=bpy.data.images.load(str(path))
    a=np.empty(img.size[0]*img.size[1]*4,dtype='f')
    img.pixels.foreach_get(a)
    return a.reshape(img.size[1],img.size[0],4)[::-1,:,:3]

source=read(root/'refs/factory_top.png')[36:436,:280]
source=np.repeat(np.repeat(source,3,axis=0),3,axis=1)
overlay=source.copy()
curves=[o for o in s.objects if o.name.startswith('Closed lamp perimeter')]
assert len(curves)==2
for o in curves:
    p=np.array([v.co[:3] for v in o.data.splines[0].points])*1000
    assert np.allclose(p[0],p[-1]) and abs(hull(*p.T)).max()<.002
    x,y,z=p.T
    col=axle+sx*x
    row=centre-sy*y
    print('Lid width, length (mm), drawing bounds',np.ptp(y),np.ptp(x),col.min(),col.max(),row.min(),row.max())
    assert np.allclose([col.min(),col.max()],[75,164],atol=2)
    assert np.allclose([min(abs(row-centre)),max(abs(row-centre))],[96,153],atol=2)
    xy=np.c_[col,row-36]*3
    for a,b in zip(xy,xy[1:]):
        for u,v in np.linspace(a,b,20).astype(int):
            overlay[v-1:v+2,u-1:u+2]=(.02,.55,.99)
panel=np.hstack((source,read(s.render.filepath),overlay))
panel=np.where(panel<.04045,panel/12.92,((panel+.055)/1.055)**2.4)
h,w=panel.shape[:2]
img=bpy.data.images.new('Lid comparison',width=w,height=h,float_buffer=True)
img.pixels.foreach_set(np.dstack((panel,np.ones((h,w))))[::-1].astype('f').ravel())
img.save_render(str(out/'factory-lids.png'),scene=s)
# Temporary visibility only. Never save this diagnostic state.
pods.hide_viewport=False
pods.hide_render=False
s.render.pixel_aspect_x=1
s.render.resolution_x,s.render.resolution_y=1200,600
cam.location=(-4,-1.45,1.63)
cam.rotation_euler=(Vector((-.44,0,.53))-cam.location).to_track_quat('-Z','Y').to_euler()
cam.data.ortho_scale=2.05
s.render.filepath=str(out/'raised.png')
bpy.ops.render.render(write_still=True)
