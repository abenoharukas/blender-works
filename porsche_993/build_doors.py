"""Rebuild both door skins on 993_parts, sampled directly from the intact Meshy GLB."""
import sys
from pathlib import Path
from math import exp, sin, cos, pi
import bpy
import bmesh
import numpy as np
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree
from mathutils.geometry import delaunay_2d_cdt

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT))
from build_reference import SOURCE, load_mesh

OUT = ROOT/'out/doors'
OUT.mkdir(exist_ok=True)
BODY = '993 | Meshy body'


def scan():
    original = load_mesh(SOURCE)
    original.data.transform(Matrix.Translation((0, 0, .684)) @ Matrix.Scale(2.3, 4))
    tree = BVHTree.FromObject(original, bpy.context.evaluated_depsgraph_get())
    x,z = np.meshgrid(np.arange(-755,581,10),np.arange(305,846,5))
    samples = []
    for s in (-1,1):
        y = [tree.ray_cast((i*.001,s*1.2,k*.001),(0,-s,0))[0].y*s*1000
             for i,k in zip(x.flat,z.flat)]
        samples.append(np.array(y).reshape(x.shape))
    return x,z,samples


class Skin:
    """Robust fit of the low-frequency crown, in mm, excluding the handle and shut lines."""
    def __init__(self, x,z,y):
        keep = ~((x>260)&(x<530)&(z>711)&(z<816))
        a = self.basis(x[keep],z[keep])
        b = y[keep]
        weights = np.ones_like(b)
        for _ in range(6):
            self.c = np.linalg.lstsq(a*weights[:,None],b*weights,rcond=None)[0]
            weights = 1/np.sqrt(1+((a@self.c-b)/.65)**2)
        print('Crown residual mm',np.percentile(abs(a@self.c-b),[50,95,99]))

    @staticmethod
    def basis(x,z):
        return np.polynomial.chebyshev.chebvander2d((x+90)/680,(z-575)/275,[6,9])

    def __call__(self,x,z):
        return np.polynomial.chebyshev.chebval2d((x+90)/680,(z-575)/275,self.c.reshape(7,10))


def carve(bm,s):
    # Split long edges near the opening so no sliver crosses the lower sill or mirror.
    def margin(v):
        x,y,z = v.co*1000
        return min(x+740,555-x,z-315,840-z,s*y-730)
    edges = [e for e in bm.edges if e.calc_length()>.028 and
             max(margin(v) for v in e.verts)>-45 and min(margin(v) for v in e.verts)<35]
    bmesh.ops.subdivide_edges(bm,edges=edges,cuts=1,use_grid_fill=True)
    removed = {f for v in bm.verts if margin(v)>0 for f in v.link_faces}
    rim = {e for f in removed for e in f.edges if any(g not in removed for g in e.link_faces)}
    bmesh.ops.delete(bm,geom=list(removed),context='FACES')
    assert all(e.is_valid and e.is_boundary for e in rim)
    return rim


def bridge(bm,ring,rim,material,s):
    # Constrained triangulation only in the narrow collar outside the orderly grid.
    vs = list(dict.fromkeys(ring+[v for e in rim for v in e.verts]))
    ids = {v:i for i,v in enumerate(vs)}
    edges = [(i,(i+1)%len(ring)) for i in range(len(ring))]
    edges.extend(tuple(ids[v] for v in e.verts) for e in rim)
    pts = [Vector((v.co.x,v.co.z)) for v in vs]
    _,_,faces,sources,_,_ = delaunay_2d_cdt(pts,edges,[],0,1e-7)
    assert all(len(g)==1 for g in sources), 'Intersecting boundary'
    walls = {tuple(sorted(e)) for e in edges}
    adj = {}
    for f in faces:
        tri = tuple(sources[i][0] for i in f)
        for i in range(3):
            key = tuple(sorted((tri[i-1],tri[i])))
            adj.setdefault(key,[]).append(tri)
    # Flood from the outside of the CCW patch, stopping at the old body's boundary.
    a,b = pts[:2]
    seed = next(t for t in adj[(0,1)] if (b-a).cross(pts[max(t)]-a)<0)
    queue = [seed]
    seen = {seed}
    for t in queue:
        face = bm.faces.new([vs[i] for i in (t if s<0 else t[::-1])])
        face.material_index = material
        face.smooth = True
        for i in range(3):
            edge = tuple(sorted((t[i-1],t[i])))
            if edge not in walls:
                for other in adj[edge]:
                    if other not in seen:
                        seen.add(other)
                        queue.append(other)
    assert all(e.is_manifold for e in rim)
    print('Transition triangles',len(queue))


def panel(bm,s,skin,paint,gap):
    rim = carve(bm,s)
    # End stations straddle the narrow recessed panel joint. No raised trim.
    u = np.r_[ -16,-3,-1.1,1.1,3,np.linspace(15,985,38),997,998.9,1001.1,1003,1016]
    v = np.r_[-14,-3,-1.1,1.1,3,np.linspace(14,466,24),478,488]
    # Increase density only where the handle cup rolls into the outer skin.
    u = np.sort(np.r_[u, ((u[1:]+u[:-1])/2)[32:41]])
    v = np.sort(np.r_[v, ((v[1:]+v[:-1])/2)[22:28]])
    U,V = np.meshgrid(u,v)
    a = V/488
    left = -691-96*a+85*a*a+31*a**12
    right = 367+227*a-59*a*a-6*a**6
    X = left+(right-left)*U/1000
    Z = 339+13*U/1000+V*(1-13*U/488000)
    # Ease the trailing lower corner into the rising latch side.
    k = np.exp(-np.maximum(0,1000-U)/102-np.maximum(0,V)/96)
    X -= 42*k
    Z += 30*k
    Z += 7*np.exp(-np.maximum(0,U)/13-np.maximum(0,V)/13)
    dist = np.minimum(np.minimum(abs(U),abs(U-1000)),abs(V))
    depth = np.where((U>=-1.1)&(U<=1001.1)&(V>=-1.1)&(dist<1.2),1.25,0)
    # Shallow pressed pocket behind the pull, independent of the door crown.
    pocket = 28*np.exp(-1.15*(((X-379)/53)**2+((Z-766)/27)**2)**2)
    Y = skin(X,Z)-depth-pocket
    # Adjacent parameter directions must maintain positive area at all four corners.
    for i,j in [(0,0),(0,1),(1,0),(1,1)]:
        du = np.diff(X,axis=1)[j:j+len(v)-1]
        dv = np.diff(Z,axis=0)[:,i:i+len(u)-1]
        cross = np.diff(Z,axis=1)[j:j+len(v)-1]*np.diff(X,axis=0)[:,i:i+len(u)-1]
        assert (du*dv-cross).min()>0
    grid = [[bm.verts.new((x*.001,s*y*.001,z*.001)) for x,y,z in zip(xs,ys,zs)]
            for xs,ys,zs in zip(X,Y,Z)]
    for j in range(len(v)-1):
        for i in range(len(u)-1):
            loop = [grid[j][i],grid[j][i+1],grid[j+1][i+1],grid[j+1][i]]
            f = bm.faces.new(loop if s<0 else loop[::-1])
            seam = (i in (2,len(u)-4) and j>=2) or (j==2 and 2<=i<=len(u)-4)
            f.material_index = gap if seam else paint
            f.smooth = not seam
    ring = grid[0]+[row[-1] for row in grid[1:-1]]+grid[-1][::-1]+[row[0] for row in grid[-2:0:-1]]
    bridge(bm,ring,rim,paint,s)


def handle(s,skin,mat):
    tag = 'L' if s<0 else 'R'
    verts,faces = [],[]
    for x,r,h in [(281,3,0),(287,10,4),(300,13,8),(325,14,12),(395,15,17),
                  (431,16,17),(450,23,9),(477,23,3),(492,16,0),(497,4,-1)]:
        for t in np.arange(12)*pi/6:
            z = 768+r*sin(t)
            y = float(skin(x,768))+h+r*cos(t)
            verts.append((x*.001,s*y*.001,z*.001))
    for i in range(9):
        for j in range(12):
            a,b = 12*i+j,12*i+(j+1)%12
            faces.append((a,b,b+12,a+12))
    faces.extend([tuple(range(11,-1,-1)),tuple(range(108,120))])
    mesh = bpy.data.meshes.new('Pull.'+tag)
    mesh.from_pydata(verts,[],faces if s>0 else [f[::-1] for f in faces])
    mesh.materials.append(mat)
    for f in mesh.polygons:
        f.use_smooth=True
    ob=bpy.data.objects.new(mesh.name,mesh)
    bpy.context.scene.collection.objects.link(ob)
    sub=ob.modifiers.new('Soft edges','SUBSURF')
    sub.levels=sub.render_levels=1


def build():
    x,z,scans = scan()
    bpy.ops.wm.open_mainfile(filepath=str(ROOT/'out/parts/993_parts.blend'))
    obj = bpy.data.objects[BODY]
    mesh = obj.data
    for name,rgb in [('Door enamel',(.429,.423,.451)),('Panel recess',(.032,.035,.04))]:
        mat = mesh.materials[0].copy()
        mat.name = name
        nt = mat.node_tree
        base = next(n for n in nt.nodes if n.type=='BSDF_PRINCIPLED').inputs['Base Color']
        nt.links.remove(base.links[0])
        mat.diffuse_color = base.default_value = (*rgb,1)
        mesh.materials.append(mat)
    bm=bmesh.new()
    bm.from_mesh(mesh)
    for s,scan_y in zip((-1,1),scans):
        skin=Skin(x,z,scan_y)
        panel(bm,s,skin,2,3)
        handle(s,skin,mesh.materials[2])
    bm.normal_update()
    bm.to_mesh(mesh)
    bm.free()
    mesh.update()
    assert not mesh.validate(verbose=True)
    bpy.context.preferences.filepaths.save_version=0
    bpy.ops.wm.save_as_mainfile(filepath=str(OUT/'993_doors.blend'))
    bpy.ops.export_scene.gltf(filepath=str(OUT/'993_doors.glb'),export_apply=True)


if __name__=='__main__':
    build()
