"""Build directly from the textured Carrera GLB. Run with Blender in background."""
from pathlib import Path
from math import pi, radians
import bpy as b
import numpy as np
from mathutils import Vector

out=Path(__file__).resolve().parent/'out'
out.mkdir(parents=True,exist_ok=True)
source=out/'source.glb'
if not source.exists():
    source=Path.home()/'Downloads'/'Porsche_993_Carrera_3D_textured.glb'
b.ops.wm.read_factory_settings(use_empty=True)
s=b.context.scene
s.unit_settings.system='METRIC'
b.ops.import_scene.gltf(filepath=str(source))
original=next(o for o in s.objects if o.type=='MESH')
mesh=original.data
paint=mesh.materials[0]
paint.name='Carrera | original PBR'
p=np.empty(len(mesh.vertices)*3,'f')
mesh.vertices.foreach_get('co',p)
p=p.reshape(-1,3)
world=np.array(original.matrix_world)
p=p@world[:3,:3].T+world[:3,3]
p[:,:2]*=-1
p-= (p.max(0)+p.min(0))/2
p[:,2]-=p[:,2].min()
p*=4.27/np.ptp(p[:,0])
x,y,z=p.T
f=np.empty(len(mesh.loops),'i')
mesh.loops.foreach_get('vertex_index',f)
f=f.reshape(-1,3)
uv=np.empty(f.size*2,'f')
mesh.uv_layers.active.data.foreach_get('uv',uv)
uv=uv.reshape(-1,3,2)

# Join UV duplicates for connectivity only, leaving all texture coordinates intact.
def islands(points,faces):
    _,a=np.unique(points,axis=0,return_inverse=True)
    a=a.ravel()
    r=np.arange(a.max()+1)
    edges=a[faces]
    for _ in range(40):
        q=r[edges]
        prev=r.copy()
        np.minimum.at(r,q.ravel(),np.repeat(q.min(1),3))
        r=r[r[r]]
        if np.array_equal(prev,r):
            break
    return r[a]

labels=islands(p,f)
ids=np.argsort(np.bincount(labels))[-3:]
body_id=ids[-1]
rear={int(np.sign(y[labels==i].mean())):i for i in ids[:-1]}
assert len(rear)==2
for o in list(s.objects):
    b.data.objects.remove(o,do_unlink=True)

def empty(name,parent=None,loc=(0,0,0)):
    obj=b.data.objects.new(name,None)
    s.collection.objects.link(obj)
    obj.parent=parent
    obj.location=loc
    obj.empty_display_size=.1
    return obj

root=empty('993 | Controls')
root.empty_display_type='CIRCLE'
root.empty_display_size=.5
for key,limit in [('Steer_deg',25),('Roll_deg',36000)]:
    root[key]=0.0
    root.id_properties_ui(key).update(min=-limit,max=limit,soft_min=-min(limit,360),soft_max=min(limit,360))

def drive(obj,index,key):
    d=obj.driver_add('rotation_euler',index).driver
    v=d.variables.new()
    v.name='angle'
    v.targets[0].id=root
    v.targets[0].data_path='["'+key+'"]'
    d.expression='angle * 0.017453292519943295'

def part(name,mask,points,parent):
    idx,loop=np.unique(f[mask],return_inverse=True)
    loop=loop.ravel().astype('i')
    m=b.data.meshes.new(name)
    m.vertices.add(len(idx))
    m.vertices.foreach_set('co',points[idx].astype('f').ravel())
    m.loops.add(len(loop))
    m.loops.foreach_set('vertex_index',loop)
    m.polygons.add(len(loop)//3)
    m.polygons.foreach_set('loop_start',np.arange(0,len(loop),3,dtype='i'))
    m.polygons.foreach_set('use_smooth',np.ones(len(loop)//3,bool))
    m.update()
    m.uv_layers.new().data.foreach_set('uv',uv[mask].ravel())
    m.materials.append(paint)
    obj=b.data.objects.new(name,m)
    s.collection.objects.link(obj)
    obj.parent=parent
    return obj

# Only the fronts are fused. Cut inside the lip, keeping the original painted edge.
front=1.184
radius=.344
r=np.hypot(x-front,np.maximum(z-.338,0))
distance=np.maximum(r-.398,.443-abs(y))
cut=distance<0
keep=(labels[f[:,0]]==body_id)&~cut[f].any(1)
rem=islands(p,f[keep])
keep &= rem[f[:,0]]==np.argmax(np.bincount(rem))
# Intersect triangles at the housing boundary, interpolating texture UVs
# independently on both sides of seams. Do this after isolating the wheels.
def clip_arch():
    global f,uv
    crossing=(labels[f[:,0]]==body_id)&cut[f].any(1)&~cut[f].all(1)
    a=f[crossing]
    tex=uv[crossing]
    vertices=[p]
    triangles=[f[keep]]
    coords=[uv[keep]]
    main=rem[f[keep][0,0]]
    for face,texels in zip(a,tex):
        if not (rem[face]==main).any():
            continue
        ids=[]
        corners=[]
        for j,i in enumerate(face):
            prev=face[j-1]
            if cut[i]!=cut[prev]:
                t=distance[prev]/(distance[prev]-distance[i])
                ids.append(len(p)+len(vertices)-1)
                vertices.append([p[prev]+t*(p[i]-p[prev])])
                corners.append(texels[j-1]+t*(texels[j]-texels[j-1]))
            if not cut[i]:
                ids.append(i)
                corners.append(texels[j])
        for j in range(2,len(ids)):
            triangles.append([[ids[0],ids[j-1],ids[j]]])
            coords.append([[corners[0],corners[j-1],corners[j]]])
    old=f,uv
    f,uv=np.concatenate(triangles),np.concatenate(coords)
    body=part('Carrera | Shell and lights',slice(None),np.concatenate(vertices),root)
    f,uv=old
    return body
body=clip_arch()
import sys
sys.path.insert(0,str(Path(__file__).resolve().parent))
from tail import fit_tail
fit_tail(body,root)
dark=b.data.materials.new('Arch lining')
dark.use_nodes=True
dark.node_tree.nodes.get('Principled BSDF').inputs['Base Color'].default_value=(.006,.007,.009,1)
dark.diffuse_color=(.008,.009,.011,1)
dark.roughness=.88
for side,i in rear.items():
    pts=p[labels==i]
    center=(pts.max(0)+pts.min(0))/2
    half=np.ptp(pts,axis=0)/2
    print('Original wheel',side,center,half,flush=True)
    for is_front in [False,True]:
        tag=('F' if is_front else 'R')+('L' if side>0 else 'R')
        loc=(front if is_front else -1.126,side*(.709 if is_front else .724),radius)
        hub=empty('Steer.'+tag if is_front else 'Hub.'+tag,root,loc)
        if is_front:
            drive(hub,2,'Steer_deg')
        axle=empty('Roll.'+tag,hub)
        drive(axle,1,'Roll_deg')
        local=(p-center)*([radius,.119 if is_front else .15,radius]/half)
        wheel=part('Wheel.'+tag,labels[f[:,0]]==i,local,axle)
        wheel['source']='Same-side rear wheel from textured GLB'
        if is_front:
            b.ops.mesh.primitive_cylinder_add(vertices=128,radius=.427,depth=.045,
                location=(front,side*.455,.34),rotation=(pi/2,0,0))
            liner=b.context.object
            liner.name='Inner arch.'+tag
            liner.parent=root
            for vert in liner.data.vertices:
                vert.co.y=max(vert.co.y,-.19)
            liner.data.materials.append(dark)
            # Dark arch returns cover the inside of the cut down to the sills.
            from math import cos,sin
            arc=[(.388,-.153)]+[(.388*cos(j*pi/96),.388*sin(j*pi/96)) for j in range(97)]+[(-.388,-.153)]
            verts=[(front+dx,side*w,.338+dz) for dx,dz in arc for w in (.45,.808)]
            faces=[(j,j+1,j+3,j+2) for j in range(0,len(verts)-2,2)]
            m=b.data.meshes.new('Arch return')
            m.from_pydata(verts,[],faces)
            m.materials.append(dark)
            obj=b.data.objects.new('Arch return.'+tag,m)
            s.collection.objects.link(obj)
            obj.parent=root

from finish_993 import rebuild
rebuild(body,root)
from details_993 import refine
refine(body,root)
from panels_993 import panels
panels(body,root)
from frames_993 import frames
frames(body)
b.ops.mesh.primitive_plane_add(size=200)
floor=b.context.object
floor.name='Studio floor'
floor.data.materials.append(dark)
s.world=b.data.worlds.new('Studio')
s.world.color=(.29,.32,.4)
def aim(o,target):
    o.rotation_euler=(Vector(target)-o.location).to_track_quat('-Z','Y').to_euler()
for pos,power in [((2,-4,5),400),((-2,3,4),610),((5,1,2),210),((-4,-2,2),250)]:
    b.ops.object.light_add(type='AREA',location=pos)
    l=b.context.object
    l.data.shape='RECTANGLE'
    l.data.size=4
    l.data.size_y=1.4
    l.data.energy=power
    aim(l,(0,0,.65))
s.render.engine='CYCLES'
s.cycles.samples=12
s.cycles.use_denoising=True
s.render.resolution_x=1500
s.render.resolution_y=900
s.render.resolution_percentage=100
cams=[]
for name,pos,target,lens in [('cowl',(3.29,1.28,2.93),(.72,0,.95),58),('deck',(-3.95,2.38,2.73),(-1.38,0,.76),60),('bumper',(-5,.63,1.13),(-1.99,0,.55),53)]+[('nose',(3.35,1.06,.7),(1.87,.585,.555),59),('door',(.95,-2.25,.77),(.44,-.79,.61),53),('wing',(2.95,-1.85,1.38),(1.62,-.46,.60),54)]+ [('rear',(-5.8,5.5,2.0),(0,0,.62),57),('tail',(-5.3,0,1.02),(-2,0,.65),55),('front',(5.4,-6.5,2.43),(0,0,.64),59),('lights',(3.4,-3,2.48),(1.38,0,.61),53),('glass',(.9,4.55,1.63),(-.36,0,1.02),70),('spoiler',(-4.08,2.13,1.19),(-1.58,0,.85),62),('turn',(3.9,6.7,1.68),(0,0,.63),55)]:
    b.ops.object.camera_add(location=pos)
    c=b.context.object
    c.name=name
    c.data.lens=lens
    aim(c,target)
    cams.append(c)
s.camera=next(c for c in cams if c.name=='rear')
b.ops.object.select_all(action='DESELECT')
root.select_set(True)
b.context.view_layer.objects.active=root
for area in b.context.screen.areas:
    if area.type=='VIEW_3D':
        a=area.spaces.active
        a.region_3d.view_perspective='CAMERA'
        a.overlay.show_overlays=False
        a.shading.color_type='MATERIAL'
        a.shading.type='MATERIAL'
    elif area.type=='PROPERTIES':
        area.spaces.active.context='OBJECT'
b.ops.file.pack_all()
b.ops.wm.save_as_mainfile(filepath=str(out/'Carrera.blend'))
for c in cams:
    root['Spoiler_deg']=22. if c.name=='spoiler' else 0.
    root.update_tag()
    b.context.view_layer.update()
    if c.name=='turn':
        root['Steer_deg']=20.
        root['Roll_deg']=43.
        root.update_tag()
        b.context.view_layer.update()
        for tag in ('FL','FR','RL','RR'):
            obj=b.data.objects['Wheel.'+tag]
            assert abs(obj.parent.rotation_euler.y-radians(43))<1e-5
            assert abs(obj.parent.parent.rotation_euler.z-radians(20 if tag[0]=='F' else 0))<1e-5
    s.camera=c
    s.render.filepath=str(out/(c.name+'.png'))
    b.ops.render.render(write_still=True)
