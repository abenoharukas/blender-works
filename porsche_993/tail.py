"""Fit one wraparound 993 lens to the imported shell, in metres."""
import bpy
from math import sin, cos, atan2
import numpy as np


def fit_tail(body, root):
    bpy.context.view_layer.update()
    mesh = bpy.data.meshes.new('993 rear optics')
    lamp = bpy.data.objects.new('993 | Rear light panel', mesh)
    bpy.context.scene.collection.objects.link(lamp)
    lamp.parent = root
    for name, color, rough in [
        ('Seal', (.008,.004,.005), .44),
        ('Ruby', (.22,.002,.004), .22),
        ('Garnet', (.17,.002,.004), .24),
        ('Reflector', (.32,.003,.005), .24),
        ('Indicator', (.89,.21,.027), .26),
        ('Reverse', (.67,.66,.58), .22),
        ('Smoked corner', (.105,.004,.009), .23),
    ]:
        mat = bpy.data.materials.new('Rear | '+name)
        mat.diffuse_color = (*color,1)
        mat.use_nodes = True
        shader = mat.node_tree.nodes['Principled BSDF']
        shader.inputs['Base Color'].default_value = (*color,1)
        shader.inputs['Roughness'].default_value = rough
        if name != 'Seal':
            shader.inputs['Coat Weight'].default_value = .14
            shader.inputs['Specular IOR Level'].default_value = .21
            shader.inputs['Coat Roughness'].default_value = .16
        mesh.materials.append(mat)

    # Rays fan around the rear corners. Use fixed lateral stations for
    # the inset reverse lights and the diagonal joint at each end.
    def row(t):
        z = .614 + .108*t
        seam = .497 - .051*t
        marks = [0,.301,.306,.398,.403,seam,seam+.008,.64,.647]
        angles = []
        for y in marks:
            hit, p, _, _ = body.ray_cast((-3,y,z),(1,0,0))
            assert hit
            angles.append(atan2(y,-p.x-1.35))
        angles += [1.006, 1.224-.066*t-.032*t**9-.008*(1-t)**10]
        a = np.concatenate([np.linspace(u,v,n,endpoint=False)
                            for u,v,n in zip(angles,angles[1:],[62,1,20,1,16,2,32,2,35,44])]
                           + [np.array(angles[-1:])])
        a = np.r_[-a[:0:-1],a]
        pts = []
        for angle in a:
            d = (-cos(angle),sin(angle),0)
            h = z - .009*t*min(1,abs(angle)/.84)**2
            hit, p, _, _ = body.ray_cast((-1.35,0,h),d)
            assert hit
            pts.append(tuple(p))
        return pts

    grid = np.array([row(i/40) for i in range(41)])
    # Filter small scan irregularities without flattening the corners.
    smooth = grid.copy()
    for _ in range(8):
        smooth[:,1:-1] = (smooth[:,:-2]+2*smooth[:,1:-1]+smooth[:,2:])/4
        smooth[1:-1] = (smooth[:-2]+2*smooth[1:-1]+smooth[2:])/4
    # Bridge the old triangular turn-signal recesses with a continuous lens.
    x,y,z = smooth.transpose(2,0,1)
    mask = (abs(y)<.295) | ((abs(y)>.49)&(abs(y)<.60))
    h = z-.66
    basis = np.stack([np.ones_like(y), y*y, y**4, h, h*y*y, h*h],axis=-1)
    fit = basis @ np.linalg.lstsq(basis[mask],x[mask],rcond=None)[0]
    w = np.clip((.60-abs(y))/.11,0,1)
    x += (fit-x)*w*w*(3-2*w)
    normal = np.cross(np.gradient(smooth,axis=0),np.gradient(smooth,axis=1))
    normal /= np.linalg.norm(normal,axis=2,keepdims=True)
    rows, cols = grid.shape[:2]
    mid = cols//2
    faces, indices = [], []
    for i in range(rows):
        for j in range(cols):
            k = abs(j-mid)
            border = min(i,40-i,mid-k)
            depth = .0045+.002*sin(i/40*np.pi)
            if border == 0:
                depth = -.004
            elif border == 1:
                depth = .002
            elif i%2 and 4<i<36:
                depth += .000055
            smooth[i,j] += normal[i,j]*depth
            if i == 40 or j == cols-1:
                continue
            u = int(abs(j+.5-mid))
            idx = 1
            if i<2 or i>=38 or u>=mid-2 or 100<=u<102:
                idx = 0
            elif i<5 or i>=35 or 134<=u<136:
                idx = 2
            elif 62<=u<84 and 13<=i<27:
                idx = 5 if 63<=u<83 and 15<=i<25 else 2
            elif 102<=u<134:
                idx = 4
            elif u>=136:
                idx = 6
            elif 9<=i<31:
                idx = 3
            n = i*cols+j
            faces.append((n,n+cols,n+cols+1,n+1))
            indices.append(idx)
    mesh.from_pydata(smooth.reshape(-1,3).tolist(),[],faces)
    for poly, idx in zip(mesh.polygons,indices):
        poly.material_index = idx
        poly.use_smooth = True
    mesh.update()
