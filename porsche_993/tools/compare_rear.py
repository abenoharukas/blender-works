"""Measure matched FBX and panel cross-sections in the saved file, in mm."""
import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from pathlib import Path

import tempfile
root=Path(__file__).resolve().parents[1]
out=Path('/tmp/blender-works/porsche_993/debug')
out.mkdir(parents=True,exist_ok=True)
tag='old' if 'before_rear' in bpy.data.filepath else 'new'
scene=bpy.context.scene
def surface(objects,source=False):
    pts=[]; faces=[]
    for o in objects:
        offset=len(pts)
        pts.extend(o.matrix_world@v.co for v in o.data.vertices)
        faces.extend([i+offset for i in f.vertices] for f in o.data.polygons)
    v=np.array(pts)
    if source:
        v=(v-(v.max(0)+v.min(0))/2)*2300
        v[:,2]+=672
        if 'plan_registration' in scene:
            import sys
            sys.path.insert(0,str(root))
            from plan_registration import remap
            v=remap(v/1000)*1000
    else:v*=1000
    return BVHTree.FromPolygons(v.tolist(),faces)
body=surface([scene.objects[n] for n in ['Shell','Backlight','Rear bumper','Engine lid','Quarter glass L','Quarter glass R','Door L','Door R']])
old=set(scene.objects)
bpy.ops.import_scene.fbx(filepath=str(root/'refs'/'porsche_993_meshy_quad_20k.fbx'))
src,=set(scene.objects)-old
ref=surface([src],True)
bpy.data.objects.remove(src,do_unlink=True)
def height(tree,x,y):
    hit=tree.ray_cast((x,y,1850),(0,0,-1))[0]
    return hit.z if hit else np.nan

sections=[]
for name,lo,hi,w1,w2 in [('Shoulder',650,1560,640,820),('Rear glass',820,1430,0,415),('Deck',1530,2000,0,490)]:
    delta=[]; peak=(0,0,0,0,0)
    for x in range(lo,hi,10):
        for y in range(w1,w2,10):
            for side in (-1,1):
                u=height(ref,x,side*y)
                h=height(body,x,side*y)
                if np.isfinite(u+h):
                    delta.append(abs(u-h))
                    peak=max(peak,(abs(u-h),x,side*y,u,h))
    print('peak',peak)
    print(tag,name,len(delta),'mean/p95/max',np.round([np.mean(delta),*np.percentile(delta,[95,100])],2))
for y,lo,hi,zmin,zmax,title in [(755,560,1620,670,950,'Rear fender'),(320,690,1490,900,1380,'Rear glass'),(350,1470,2060,590,1030,'Engine lid and tail')]:
    xx=list(range(lo,hi+1,5))
    sections.append((title,xx,zmin,zmax,[[height(t,x,-y) for x in xx] for t in (ref,body)],y))
with (out/(tag+'_rear_sections.svg')).open('w') as f:
    print('<svg xmlns="http://www.w3.org/2000/svg" width="1100" height="910" font-family="sans-serif" font-size="18"><rect width="100%" height="100%" fill="#fafafa"/><text x="65" y="32" fill="#147488">FBX</text><text x="155" y="32" fill="#d15b32">Blender / '+tag+'</text>',file=f)
    for k,(title,xx,zmin,zmax,profiles,y) in enumerate(sections):
        base=292+k*285
        print(f'<text x="65" y="{base-220}">{title}  ·  Y = −{y} mm</text>',file=f)
        for z in range(zmin,zmax+1,50):
            h=base-196*(z-zmin)/(zmax-zmin)
            print(f'<path d="M65 {h}h990" stroke="#ddd"/><text x="6" y="{h+5}" font-size="14">{z}</text>',file=f)
        for profile,color,stroke in zip(profiles,['#147488','#d15b32'],[5,2]):
            line=' '.join(f'{65+990*(x-xx[0])/(xx[-1]-xx[0]):.2f},{base-196*(z-zmin)/(zmax-zmin):.2f}' for x,z in zip(xx,profile) if np.isfinite(z))
            print(f'<polyline points="{line}" fill="none" stroke="{color}" stroke-width="{stroke}"/>',file=f)
        for i in range(6):
            print(f'<text x="{65+198*i}" y="{base+21}" font-size="14">{round(xx[0]+(xx[-1]-xx[0])*i/5)}</text>',file=f)
    print('</svg>',file=f)
cam=scene.camera
cam.location=(4.45,-5.6,3.62)
cam.rotation_euler=(Vector((1.16,0,.83))-cam.location).to_track_quat('-Z','Y').to_euler()
cam.data.type='ORTHO'
cam.data.ortho_scale=3.22
scene.render.engine='BLENDER_WORKBENCH'
scene.display.shading.light='STUDIO'
scene.display.shading.studio_light='paint.sl'
scene.display.shading.show_cavity=False
scene.render.resolution_x=1000
scene.render.resolution_y=620
scene.render.resolution_percentage=100
scene.render.filepath=str(out/(tag+'_rear_check.png'))
bpy.ops.render.render(write_still=True)
errors=[]; worst=(0,)
for x in range(720,1581,10):
    for z in range(420,781,10):
        radius=np.hypot(x-1060,z-320) if 'plan_registration' in scene else np.hypot(x-1125,z-335)
        if not 398<=radius<=480:continue
        for s in (-1,1):
            a,b=[t.ray_cast((x,s*1400,z),(0,-s,0))[0] for t in (ref,body)]
            if a and b and min(abs(a.y),abs(b.y))>745:
                errors.append(abs(a.y-b.y))
                worst=max(worst,(errors[-1],x,z,a.y,b.y))
print(worst,"Arch lateral",len(errors),np.round([np.mean(errors),*np.percentile(errors,[95,100])],2))
