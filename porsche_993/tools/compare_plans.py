"""Orthographic registration of saved geometry on both user drawings.
Run blender -b out/993_panels.blend -P compare_plans.py then python3 draw_plans.py.
"""
import bpy,numpy as np
from pathlib import Path
from collections import defaultdict
import json,tempfile
root=Path(__file__).resolve().parents[1]
temp_out=Path('/tmp/blender-works/porsche_993/debug')
temp_out.mkdir(parents=True,exist_ok=True)
scene=bpy.context.scene
dep=bpy.context.evaluated_depsgraph_get()
tag='before' if any(n in bpy.data.filepath for n in ('before_plan','before_corners','before_posts','before_seams')) else 'after'
lines=defaultdict(list)
skin=['Rear reflector','Tail light L','Tail light R','Shell','Nose','Rear bumper','Door R','Door L','Bonnet','Engine lid','Backlight','Windshield','Sill L','Sill R']
def points(o):
    return np.asarray([o.matrix_world@p.co for p in o.data.vertices])
vs=[];fs=[]
for o in scene.objects:
    if o.name not in skin and 'glass ' not in o.name and 'pillar ' not in o.name:continue
    if o.type!='MESH':continue
    fs.extend([[i+len(vs) for i in f.vertices] for f in o.data.polygons])
    vs.extend(points(o).tolist())
# Exact extrema of projected edges at 4 mm intervals. Include the fender
# peaks and the sill in each side silhouette, even off the centre plane.
edges=set()
for face in fs:
    for u,v in zip(face,face[1:]+face[:1]):
        edges.add((min(u,v),max(u,v)))
def profile(view,i,j,sign):
    p=np.array(vs)
    a,b=p[np.array(list(edges))].transpose(1,0,2)
    reverse=a[:,i]>b[:,i]
    a[reverse],b[reverse]=b[reverse].copy(),a[reverse].copy()
    result=[]
    for t in np.arange(p[:,i].min()+.0001,p[:,i].max(),.004):
        ix=(a[:,i]<=t)&(b[:,i]>t)
        start,end=a[ix],b[ix]
        if not len(start):continue
        val=start[:,j]+(t-start[:,i])*(end[:,j]-start[:,j])/(end[:,i]-start[:,i])
        q=[0,0,0]
        q[i]=t
        q[j]=sign*max(sign*val)
        result.append(q)
    lines[view].append(result)
for s in (-1,1):
    profile('side',0,2,s)
    profile('top',0,1,s)
    for view in ('front','rear'):
        profile(view,2,1,s)
        profile(view,1,2,s)
for view in ('front','rear'):
    for ysign in (-1,1):
        wheel='Front' if view=='front' else 'Rear'
        tyre=points(scene.objects['Tyre '+wheel+(' R' if ysign==1 else ' L')].evaluated_get(dep))
        lines[view].append([[0,y,z] for y,z in [(tyre[:,1].min(),.34),(tyre[:,1].min(),.0),(tyre[:,1].max(),.0),(tyre[:,1].max(),.34)]])
for name in ['Door L','Vent glass L','Quarter glass L','Door glass L','Bonnet','Windshield','Engine lid','Backlight']:
    o=scene.objects[name]
    v=points(o)
    edges={}
    for f in o.data.polygons:
        for a,b in f.edge_keys:edges[a,b]=edges.get((a,b),0)+1
    for (a,b),count in edges.items():
        if count!=1:continue
        pair=v[[a,b]]
        if name=='Engine lid':lines['rear'].append(pair.tolist())
        if name=='Bonnet':lines['front'].append(pair.tolist())
        if name in ('Windshield','Backlight'):
            lines['front' if name=='Windshield' else 'rear'].append(pair.tolist())
        lines['top' if name in ['Bonnet','Windshield','Engine lid','Backlight'] else 'side'].append(pair.tolist())
for name in ['Tyre Front L','Tyre Rear L','Alloy rim Front L','Alloy rim Rear L']:
    p=points(scene.objects[name].evaluated_get(dep))
    center=(p.max(0)+p.min(0))/2
    r=np.ptp(p[:,2])/2
    print(name,center.round(4),'diameter',round(2*r,4),'width',np.ptp(p[:,1]).round(4))
    lines['side'].append([(center+[r*np.cos(t),0,r*np.sin(t)]).tolist() for t in np.linspace(0,2*np.pi,129)])
for name in ('Headlamp glass L','Headlamp glass R','Handle cup L'):
    v=points(scene.objects[name].evaluated_get(dep))
    for view,i,j in ([('side',0,2)] if name=='Handle cup L' else [('front',1,2),('top',0,1),('side',0,2)]):
        q=[]
        for t in np.linspace(0,2*np.pi,96):
            q.append(v[np.argmax(v[:,i]*np.cos(t)+v[:,j]*np.sin(t))].tolist())
        lines[view].append(q)
# Project actual panel joints, clipping the far side in profile.
for ob in scene.objects:
    if not ob.name.startswith(('Wing joint','Tail light ','Rear reflector seal','Lower reveal')) or ob.type!='CURVE':continue
    view='front' if 'Nose' in ob.name else 'rear'
    spline=ob.data.splines[0]
    xyz=[list(ob.matrix_world@p.co.xyz) for p in spline.points]
    if spline.use_cyclic_u:xyz.append(xyz[0])
    lines[view].append(xyz)
    for p,q in zip(xyz,xyz[1:]):
        if max(p[1],q[1])<-.49:lines['side'].append([p,q])
print('body',np.array(vs).min(0),np.array(vs).max(0))
(temp_out/('plan_'+tag+'.json')).write_text(json.dumps(lines,default=float))
geometry=np.vstack([points(o.evaluated_get(dep)) for o in scene.objects if o.type=='MESH' and not o.hide_get()])
print('Overall mesh length incl plates, mm',round(1000*np.ptp(geometry[:,0])))
