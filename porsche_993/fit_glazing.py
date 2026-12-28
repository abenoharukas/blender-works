"""Continuous glazing on the shared panel mesh, before seals and thickness."""
import numpy as np


def robust_fit(a, b):
    weights = np.ones(len(a))
    for _ in range(8):
        coeff = np.linalg.lstsq(a*weights[:,None], b*weights, rcond=None)[0]
        weights = (1 + ((a@coeff-b)/4)**2)**-.25
    return coeff


def ids(panels, names):
    return np.array(sorted({i for name in names for face in panels[name] for i in face}))


def refit(points, panels, faces):
    p = points.copy()
    edges = np.array([(a,b) for f in faces for a,b in zip(f,f[1:]+f[:1])])
    i,j = np.unique(np.vstack([edges,edges[:,::-1]]), axis=0).T
    lengths = np.linalg.norm(p[i]-p[j],axis=1)
    w = 1/np.maximum(lengths,5)
    w /= np.bincount(i,w)[i]
    fixed = np.zeros(len(p),bool)
    for s in ('L','R'):
        names = [name+' '+s for name in ('Vent glass','Vent pillar','Door glass','B pillar','Quarter glass')]
        k = ids(panels,names)
        fixed[k] = True
        x,y,z = p[k].T
        sign = np.sign(y)
        # Move the foot of the A pillar aft while keeping the vent divider
        # and roof rail in place. Preserve rounded ends of the seal.
        t = np.clip((z-915)/285,0,1)
        x = x + 59*(1-t)*np.clip((-x-146)/263,0,1)
        # Fair the belt edge across the vent and B post junctions.
        # Translate whole sections together to preserve spacing at the tip.
        lift = np.interp(x,[-380,-240,-145,0,410,560,680,840,1000],
                          [0,-2,0,-1,-1,-3,1,2,0])
        z = z + lift*np.clip((1040-z)/106,0,1)
        p[k,2] = z
        # One low-order convex section across the panes and their dividers.
        def basis(x,z):
            u,v = (x-200)/800,(z-1050)/175
            return np.stack([u*0+1,u,v,u*u,v*v,u*v],axis=1)
        a = basis(p[k,0],z)
        coeff = robust_fit(a,abs(y))
        coeff[3:5] = np.minimum(coeff[3:5],[-12,-4])
        coeff[5] = np.clip(coeff[5],-6,6)
        coeff[:3] = robust_fit(a[:,:3],abs(y)-a[:,3:]@coeff[3:])
        p[k,0] = x
        p[k,1] = sign*(basis(x,z)@coeff)

    for name, center, slope in [('Windshield',-425,.68), ('Backlight',1125,-.4)]:
        k = ids(panels,[name])
        fixed[k] = True
        x,y,z = p[k].T
        # Fit in an inclined frame. Moving normal to the screen keeps
        # the projected height and width of the rubber seal stable.
        u = (x-center+slope*(z-1110))/440
        v = y/600
        h = z-slope*(x-center)
        a = np.stack([u*0+1,u,u*u,v*v,v**4],axis=1)
        coeff = robust_fit(a,h)
        coeff[2:] = np.minimum(coeff[2:],[-1,-10,-2])
        coeff[:2] = robust_fit(a[:,:2],h-a[:,2:]@coeff[2:])
        dh = (a@coeff-h)/(1+slope*slope)
        p[k,0] -= slope*dh
        p[k,2] += dh

    # Diffuse boundary displacements into the surrounding painted returns.
    # Preserve common indices so glass, pillar and rubber meet exactly.
    active = (~fixed)&(points[:,2]>710)
    delta = p-points
    for _ in range(65):
        avg = np.stack([np.bincount(i,w*d[j],minlength=len(p)) for d in delta.T],axis=1)
        delta[active] = .979*avg[active]
    return pillar_fairing(points+delta, faces, fixed)


def pillar_fairing(p, faces, fixed):
    """Relax the painted rail with the new window rims held fixed."""
    from mathutils.kdtree import KDTree
    from fit_body import unit, normals, smooth
    x,y,z = p.T
    weight = smooth((abs(y)-430)/110)*smooth((z-765)/130)*smooth((x+790)/220)*smooth((1510-x)/220)
    weight[fixed] = 0
    for width in (81,64):
        n = normals(p,faces)
        tree = KDTree(len(p))
        for i,q in enumerate(p):
            tree.insert(q,i)
        tree.balance()
        u = unit(np.cross(n, np.eye(3)[np.argmin(abs(n), axis=1)]))
        v = np.cross(n,u)
        result = p.copy()
        for i in np.flatnonzero(weight):
            k = [j for _,j,_ in tree.find_range(p[i],width*2.8)]
            r = (p[k]-p[i])/width
            a,b,h = r@u[i],r@v[i],r@n[i]
            w = np.exp(-np.sum(r*r,axis=1)*.65)*np.clip(n[k]@n[i],0,1)
            mat = np.array([np.ones_like(h),a,b,a*a,a*b,b*b])
            c = np.linalg.solve((mat*w)@mat.T+np.eye(6)*1e-6,mat@(w*h))
            result[i] += weight[i]*n[i]*np.clip(c[0]*width,-7,7)
        p = result
    return p
