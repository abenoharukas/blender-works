"""Local topology edits for porsche_993_meshy_quad_20k.fbx, using its original vertex IDs."""
import bpy, bmesh
import numpy as np
from pathlib import Path
from mathutils.bvhtree import BVHTree
from collections import Counter

ROOT = Path(__file__).resolve().parent
OUT = ROOT / 'out'
OUT.mkdir(exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.fbx(filepath=str(ROOT/'refs'/'porsche_993_meshy_quad_20k.fbx'))
car = next(iter(bpy.context.scene.objects))
bpy.context.view_layer.objects.active=car
car.select_set(True)
mesh = car.data
assert (len(mesh.vertices),len(mesh.polygons)) == (19445,19538)
car.name = '993 | Meshy'
car.data.name = '993 | Repaired shell'
bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
v=np.array([p.co[:] for p in mesh.vertices])
bm=bmesh.new()
bm.from_mesh(mesh)
bm.verts.ensure_lookup_table()
original=list(bm.verts)
uv=bm.loops.layers.uv.active
# Clockwise source vertex loops viewed normal to the corresponding window.
FRONT=[8712,8710,8708,8706,8705,8704,8698,8696,8694,8692,8690,8688,8373,8371,8369,8368,8364,8362,8363,2596,2594,2595,2783,2782,2790,2789,7995,7996,7623,7624,7625,7631,8004,8007,8010,8013,17214,17216,17218,17442,17440,17438,17436,17434,17432,17430,17123,17121,17119,17117,17115,17113,17111,17109,8414,8409,8408,8407,8406,8714,8713]
REAR=[13529,13531,13533,15897,15896,15851,15852,15853,15782,15776,15775,15772,15771,15768,15767,15707,15706,15710,15704,15702,15699,15700,14066,14061,14060,14059,14058,14056,14451,14052,14448,14049,14047,14045,13520,13518,13516,13515,13514,13511,13512,1815,1816,1817,1818,13526,13525,13528]

def repair(front,indices,n,h):
    # Project into a local orthonormal window frame.
    basis=np.array([[0,-1,0],[-1,0,-1],[-1,0,1]] if front else
                   [[0,1,0],[3,0,-2],[2,0,3]],dtype=float)
    basis/=np.linalg.norm(basis,axis=1)[:,None]
    scale=960/(.84 if front else .72)
    center=np.array([-.25,0,.18] if front else [.49,0,.2])
    off=np.array([480,268.5,0])
    p=(v-center)@basis.T*scale+off
    points=p.copy()
    points[:,2]=0
    tris=[]; tex=[]
    for tri in mesh.loop_triangles:
        ids=list(tri.vertices)
        a,b,c=p[ids].mean(0)
        if c < -100 or not 100<b<550 or not (a<410 if front else a>470):continue
        tris.append(ids)
        tex.append([mesh.uv_layers.active.data[k].uv[:] for k in tri.loops])
    tree=BVHTree.FromPolygons(points.tolist(),tris,all_triangles=True)
    def sample(q):
        x,y=q[:2]
        if front:
            x=np.interp(x,[300,380,550,700,860],[401,385,355,260,100])
            y-=4*max(0,1-abs(q[0]-480)/130)
        else:
            x=np.interp(x,[90,320,460,600],[870,640,552,491])
        return np.array([x,y,1.])
    def lookup(t):
        k=tree.find_nearest((t[0],t[1],0))[2]
        a=points[tris[k]].copy()
        a[:,2]=1
        return np.linalg.inv(a),k

    rim=[original[i] for i in indices]
    edges={bm.edges.get((a,b)) for a,b in zip(rim,rim[1:]+rim[:1])}
    assert None not in edges
    seed=original[2466 if front else 1622]
    queue=[seed.link_faces[0]]
    cut=set(queue)
    for face in queue:
        for edge in face.edges:
            if edge not in edges:
                for other in edge.link_faces:
                    if other not in cut:
                        cut.add(other)
                        queue.append(other)
        assert len(cut)<1000
    assert all(sum(f in cut for f in e.link_faces)==1 for e in edges)
    bmesh.ops.delete(bm,geom=list(cut),context='FACES')
    # The front perimeter has an odd edge count. Keep one triangle at its corner.
    faces=[]
    if front:
        faces.append([rim[23],rim[24],rim[25]])
        rim.pop(24)
        rim=rim[-1:]+rim[:-1]
    assert len(rim)==2*(n+h)
    grid=np.empty((h+1,n+1),object)
    border=[(0,j) for j in range(n)]+[(i,n) for i in range(h)]+[(h,j) for j in range(n,0,-1)]+[(i,0) for i in range(h,0,-1)]
    coords=np.zeros((h+1,n+1,3))
    for ij,node in zip(border,rim):
        grid[ij]=node
        coords[ij]=(np.array(node.co)-center)@basis.T*scale+off
    # Harmonic interpolation distributes new edge loops over the opening.
    for _ in range(600):
        coords[1:-1,1:-1]=(coords[2:,1:-1]+coords[:-2,1:-1]+coords[1:-1,2:]+coords[1:-1,:-2])*.25
    for i in range(1,h):
        for j in range(1,n):
            q=coords[i,j]
            t=sample(q)
            t[0]=960-q[0]
            t[1]=q[1]
            if front: t[0]=min(393,t[0])
            else: t[0]=max(510,t[0])
            inv,k=lookup(t)
            depth=t@inv@p[tris[k],2]
            q[2]+=min(i,j,n-j,h-i,3)/3*np.clip(depth-q[2],-16,16)
            grid[i,j]=bm.verts.new((q-off)@basis/scale+center)
    for i in range(h):
        for j in range(n):
            faces.append([grid[i,j],grid[i,j+1],grid[i+1,j+1],grid[i+1,j]])
    # Relax irregular junctions, including the original rim, before UV transfer.
    created=[]
    for nodes in faces:
        face=bm.faces.new(nodes[::-1])
        face.smooth=True
        created.append(face)
    movable=list(grid[1:-1,1:-1].flatten()) + ([original[i] for i in (2782,2790,2789)] if front else [original[i] for i in (15771,15768,15772,15767,15707,15706,15710,15699,15700,1817,1818,13526,13525,13528)])
    for _ in range(3 if front else 6):
        bmesh.ops.smooth_vert(bm,verts=movable,factor=.48,use_axis_x=True,use_axis_y=True,use_axis_z=True)
    for face in created:
        ts=[sample((np.array(l.vert.co)-center)@basis.T*scale+off) for l in face.loops]
        inv,k=lookup(np.mean(ts,axis=0))
        for l,t in zip(face.loops,ts):
            l[uv].uv=t@inv@tex[k]
    print('front' if front else 'rear',len(cut),'->',len(created))
    return created

patches=[repair(True,FRONT,20,10),repair(False,REAR,15,9)]
# One loose fin in the original front wheel creates three non-manifold edges.
fin=next(f for f in original[352].link_faces if set(f.verts)=={original[i] for i in (352,19440,19444)})
bmesh.ops.delete(bm,geom=[fin],context='FACES')
bm.verts.index_update()
bm.normal_update()
for patch in patches:
    print('orientation',sum(f.normal.z<0 for f in patch))
print("inconsistent",sum(not e.is_contiguous for e in bm.edges))
bm.to_mesh(mesh)
for name,patch in zip(('Front glass repair','Rear glass repair'),patches):
    car.vertex_groups.new(name=name).add(list({a.index for f in patch for a in f.verts}),1,'REPLACE')
print(Counter(len(f.verts) for f in bm.faces),Counter(len(e.link_faces) for e in bm.edges))
bm.free()
for im in bpy.data.images:
    if not im.packed_file: im.pack()
scene=bpy.context.scene
scene.world=bpy.data.worlds.new('Neutral')
scene.world.color=(.19,.21,.24)
for area in bpy.context.screen.areas:
    if area.type=='VIEW_3D':
        sp=area.spaces.active
        sp.shading.color_type='TEXTURE'
        sp.overlay.show_overlays=False
        sp.region_3d.view_distance=2.8
        from mathutils import Vector
        sp.region_3d.view_rotation=Vector((2,2,-1)).to_track_quat('-Z','Y')
bpy.context.preferences.filepaths.save_version=0
bpy.ops.wm.save_as_mainfile(filepath=str(OUT/'993_meshy.blend'))
import bpy,os
from mathutils import Vector
scene=bpy.context.scene
scene.render.engine='BLENDER_WORKBENCH'
scene.display.shading.light='STUDIO'
scene.display.shading.show_cavity=True
scene.display.shading.cavity_type='BOTH'
scene.render.resolution_percentage=100
bpy.ops.object.camera_add()
cam=bpy.context.object
scene.camera=cam
def look(name,position,target,width,tex=True,ratio=.56):
    cam.location=position
    cam.rotation_euler=(Vector(target)-cam.location).to_track_quat('-Z','Y').to_euler()
    cam.data.type='ORTHO'
    cam.data.ortho_scale=width
    scene.render.resolution_x=960
    scene.render.resolution_y=int(960*ratio)
    scene.display.shading.color_type='TEXTURE' if tex else 'SINGLE'
    render_out=Path('/tmp/blender-works/porsche_993')
    render_out.mkdir(parents=True,exist_ok=True)
    scene.render.filepath=str(render_out/(name+'.png'))
    bpy.ops.render.render(write_still=True)
look('edited',(-2,-2,1),(0,0,0),2.35)
look('windshield',(-2,0,2),(-.25,0,.18),.84)
look('clay',(-2,0,2),(-.25,0,.18),.84,False)
look('tail',(2,-2,1),(0,0,0),2.35)
look('hatch',(2,0,3),(.49,0,.2),.72)
