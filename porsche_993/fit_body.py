"""Joint surface fitting for build_panels.py -- --fit-glb. Coordinates in mm."""
from pathlib import Path
import json
import bpy
import numpy as np
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree
from build_reference import SOURCE, PROXY, snapshot, load_mesh

OFFSET = np.array([1.3, .52, 684.])
SCALE = 2300.


def references():
    def read(path):
        obj = load_mesh(path)
        obj.data.transform(Matrix.Translation(OFFSET) @
                           Matrix.Scale(SCALE, 4))
        obj.data.update()
        result = snapshot(obj)[2]
        bpy.data.objects.remove(obj, do_unlink=True)
        bpy.data.orphans_purge(do_recursive=True)
        return result
    return read(SOURCE), read(PROXY)


def smooth(t):
    t = np.clip(t, 0, 1)
    return t*t*(3-2*t)


def unit(v):
    return v / np.maximum(1e-9, np.linalg.norm(v, axis=-1, keepdims=True))


def normals(p, faces):
    n = np.zeros_like(p)
    for f in faces:
        a,b,c = (p[i] for i in f[:3])
        n[list(f)] += np.cross(b-a, c-a)
    return unit(n)


def local_fit(p, n, tree, radius):
    # Quadratic Monge patches in each vertex's tangent frame. Fit mirrored
    # samples together. A robust loss limits the influence of rims and seals.
    u = unit(np.cross(n, np.eye(3)[np.argmin(abs(n), axis=1)]))
    v = np.cross(n, u)
    s,t = np.mgrid[-4:5,-4:5]/4
    s,t = s.ravel(), t.ravel()
    basis = np.stack([np.ones_like(s), s,t,s*s,s*t,t*t], axis=1)
    kernel = np.exp(-3*(s*s+t*t))
    result = []
    for lo in range(0, len(p), 256):
        ix = slice(lo, lo+256)
        q = p[ix,None,:]+radius[ix,None,None]*(u[ix,None,:]*s[:,None]+v[ix,None,:]*t[:,None])
        offsets = []
        for sign in (1,-1):
            d = -n[ix]*[1, sign, 1]
            starts = q*[1, sign, 1]-d[:,None,:]*85
            hits = [tree.ray_cast(a, b, 170)[3] for row,b in zip(starts,d) for a in row]
            offsets.append(85-np.array(hits, float).reshape(len(q), -1))
        z = np.stack(offsets, axis=1)
        weights = kernel*np.isfinite(z)/(1+(np.nan_to_num(z)/52)**4)
        z = np.nan_to_num(z)
        w = weights
        for _ in range(4):
            lhs = (basis.T*w.sum(1)[:,None,:]) @ basis
            rhs = (w*z).sum(1) @ basis
            coef = np.linalg.solve(lhs+np.eye(6)*1e-5, rhs[...,None])[...,0]
            w = weights / np.sqrt(1+((z-(coef@basis.T)[:,None,:])/4)**2)
        result.append(coef[:,0]*smooth(weights.sum((1,2))/12))
    return np.concatenate(result)


def stats(points, trees):
    return {name:np.round(np.percentile([tree.find_nearest(q)[3] for q in points],
                                        [50,95,100]), 3).tolist() for name,tree in trees.items()}


def rebuild(mesh, jambs, panels, proxy, original, out):
    faces = [tuple(f.vertices) for f in mesh.polygons]
    p = np.array([jambs.get(i, v.co*1000) for i,v in enumerate(mesh.vertices)])
    n = normals(p, faces)
    x,y,z = p.T
    flat = smooth((z-800)/180)*smooth((620-abs(y))/200)
    hood = smooth((-x-680)/220)*smooth((530-abs(y))/180)*smooth((z-540)/180)
    radius = 98+135*flat+108*hood
    print('Fitting',len(p),'shared points', flush=True)
    delta = local_fit(p, n, proxy, radius)
    local = p+n*np.clip(delta,-39,39)[:,None]
    from fit_glazing import refit
    envelope = fair(local, faces, proxy)
    from fit_joints import rails
    fitted = rails(refit(envelope, panels, faces), panels, faces)
    trees = dict(original=original, proxy=proxy)
    report = {}
    for name,fs in panels.items():
        ids = sorted({i for f in fs for i in f})
        report[name] = dict(initial=stats(p[ids],trees), local=stats(local[ids],trees),
                            envelope=stats(envelope[ids],trees), fitted=stats(fitted[ids],trees))
    (out/'stages.json').write_text(json.dumps(report,indent=2))
    jambs.update({i:Vector(q) for i,q in enumerate(fitted)})
    return BVHTree.FromPolygons(fitted.tolist(), faces)


def review(scene, original, proxy, panels, out):
    bpy.context.view_layer.update()
    report = {'units':'mm, surface to reference, median / P95 / sampled maximum',
              'panels':{}}
    for name in panels:
        obj = scene.objects[name]
        pts = [(obj.matrix_world@f.center)*1000 for f in obj.data.polygons]
        report['panels'][name] = stats(pts,dict(original=original,proxy=proxy))
    vertices, faces = [], []
    for obj in scene.objects:
        if obj.type != 'MESH' or obj.hide_render:
            continue
        evaluated = obj.evaluated_get(bpy.context.evaluated_depsgraph_get())
        mesh = evaluated.to_mesh()
        start = len(vertices)
        vertices.extend([tuple((obj.matrix_world@v.co)*1000) for v in mesh.vertices])
        faces.extend([tuple(i+start for i in f.vertices) for f in mesh.polygons])
        evaluated.to_mesh_clear()
    model = BVHTree.FromPolygons(vertices,faces)
    report['silhouette'] = silhouettes(dict(original=original,proxy=proxy,model=model),out)
    print(report['silhouette'], flush=True)
    (out/'panels.json').write_text(json.dumps(report,indent=2))


def fair(points, faces, proxy):
    from mathutils.kdtree import KDTree
    from build_surfaces import REGIONS, fit, basis
    p = points.copy()
    x,y,z = p.T.copy()
    y = abs(y)
    # Blend analytic patches into the shared envelope before cutting seams.
    for region, (a,b,w,margin) in zip(REGIONS, [
        (-1950,-720,520,135), (-705,-136,590,97), (-110,780,540,91),
        (810,1420,510,102), (1480,1920,445,125)]):
        class Native:
            def ray_cast(self, origin, direction):
                q = proxy.ray_cast(np.array(origin)*SCALE + OFFSET, direction)[0]
                return (Vector((np.array(q)-OFFSET)/SCALE),)
        coeff = fit(region, Native())
        weight = smooth((x-a)/margin)*smooth((b-x)/margin)*smooth((w-y)/90)*smooth((z-420)/130)
        target = basis(region, (x-OFFSET[0])/SCALE, y/SCALE) @ coeff*SCALE+OFFSET[2]
        p[:,2] += weight*(target-z)
    # Smooth out the scanning artefact from the mirror base across the
    # door shoulder. Use both sides and omit the actual mirror footprint.
    xx = (x-100)/650
    zz = (z-870)/290
    design = np.stack([x*0+1, xx, xx**2, zz, zz**2, xx*zz, zz**3],axis=1)
    for lo,hi in [(550,885),(905,1210)]:
        take = ((x>-540)&(x<685)&(z>lo)&(z<hi)&(y>575)&
                ~((x<-110)&(z>795)&(z<1020)))
        coeff = np.linalg.lstsq(design[take],y[take],rcond=None)[0]
        influence = (smooth((x+650)/240)*smooth((790-x)/210)*smooth((y-565)/65)*
                     smooth((z-lo+40)/90)*smooth((hi+40-z)/90))
        p[:,1] += np.sign(p[:,1])*influence*np.clip(design@coeff-y,-18,18)
    analytic = p.copy()
    # Distance-weighted regression over the common surface. Re-estimate the
    # tangent plane after each pass, keeping the perimeter free to move.
    for scale in (1., .86):
        tree = KDTree(len(p))
        for i,q in enumerate(p):
            tree.insert(q,i)
        tree.balance()
        n = normals(p, faces)
        width = (54+13*smooth((z-540)/360)+24*smooth((710-y)/240))*scale
        width += 19*smooth((750-abs(x))/300)*smooth((z-300)/200)
        u = unit(np.cross(n, np.eye(3)[np.argmin(abs(n), axis=1)]))
        v = np.cross(n,u)
        result = p.copy()
        for i,q in enumerate(p):
            ids = [j for _,j,_ in tree.find_range(q, 2.55*width[i])]
            r = (p[ids]-q)/width[i]
            s,t,h = r@u[i], r@v[i], r@n[i]
            weights = np.exp(-np.sum(r*r,axis=1)*.75)*np.clip(n[ids]@n[i],0,1)**2
            mat = np.array([np.ones_like(h),s,t,s*s,s*t,t*t])
            coef = np.linalg.solve((mat*weights)@mat.T+np.eye(6)*1e-6,mat@(weights*h))
            result[i] += n[i]*np.clip(coef[0]*width[i], -16,16)
        p = result
    # Retain the polynomial crown clear of the fender and cowl transitions.
    core = smooth((-x-800)/150)*smooth((x+1870)/130)*smooth((450-y)/120)*smooth((z-490)/130)
    return p + core[:,None]*(analytic-p)


def silhouettes(trees, out=None):
    # Orthographic ray masks, 8 mm per pixel. Include tyres and mirrors.
    mask_out = Path('/tmp/blender-works/porsche_993')
    mask_out.mkdir(parents=True, exist_ok=True)
    views = {}
    for name, axis, u, v, w, h, base in [
            ('side',1,0,2,580,188,-48), ('plan',2,0,1,580,280,-1120),
            ('front',0,1,2,280,188,-48)]:
        origin = np.zeros(3)
        origin[axis] = -3000
        direction = np.eye(3)[axis]
        rays = []
        for j in range(h):
            origin[v] = base+8*j
            for i in range(w):
                origin[u] = (i-w//2)*8
                rays.append(tuple(origin))
        masks = {key:np.array([tree.ray_cast(r,direction)[0] is not None for r in rays])
                 .reshape(h,w) for key, tree in trees.items()}
        model = masks.pop('model')
        views[name] = {key:float((a & model).sum()/(a | model).sum()) for key,a in masks.items()}
        rgba = np.ones((h,w,4),np.float32)
        rgba[:,:,:3] = [.035,.046,.065]
        rgba[model,:3] = [.05,.82,.97]
        rgba[masks['original'],:3] = [1,.46,.16]
        rgba[masks['original'] & model,:3] = [.58,.63,.7]
        img = bpy.data.images.new(name,w,h)
        img.pixels.foreach_set(rgba.ravel())
        img.filepath_raw = str(mask_out/(name+'_mask.png'))
        img.file_format = 'PNG'
        img.save()
        bpy.data.images.remove(img)
    return views
