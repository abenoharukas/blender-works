"""Shape shared bonnet rails, then open real gaps between painted panels (mm)."""
from collections import defaultdict
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree


def edges(fs):
    return [(a,b) for f in fs for a,b in zip(f,f[1:]+f[:1])]


def rails(p, panels, faces):
    def vertices(name):
        return {a for f in panels[name] for a in f}
    rail = vertices('Bonnet') & vertices('Shell')
    vertices_nose = vertices('Nose')
    fixed = vertices_nose | rail
    tree = BVHTree.FromPolygons(p.tolist(), faces)
    delta = np.zeros(len(p))
    for i in rail:
        x,y,z = p[i]
        if x > -880 or i in vertices_nose:
            continue
        t = (x+1946.7)/1087.4
        width = 474.4 + 97.3*t*(.68+.32*t)
        delta[i] = np.sign(y)*(width-abs(y))
    # Distribute the change across the neighbouring rows and slide them
    # along the fitted skin so the fender crown retains its section.
    a,b = np.array(edges(faces)).T
    degree = np.bincount(a,minlength=len(p))
    free = np.ones(len(p),bool)
    free[list(fixed)] = False
    for _ in range(39):
        avg = np.bincount(a,delta[b],minlength=len(p))/(degree+.12)
        delta[free] = avg[free]
    result = p.copy()
    for i in np.flatnonzero(abs(delta)>.001):
        x,y,z = p[i]
        hit = tree.ray_cast((x,y+delta[i],z+50),(0,0,-1),100)[0]
        if hit:
            result[i] = hit
    return result


def open_gaps(panels, points, half_gap=.85):
    # Inset both sides of a shared edge in the local tangent plane.
    # Glass retains its own seals, wheel openings and sill bottoms stay free.
    owners = defaultdict(list)
    for name,fs in panels.items():
        for a,b in edges(fs):
            owners[tuple(sorted((a,b)))].append(name)
    active = {'Shell','Nose','Rear bumper','Bonnet','Engine lid','Door L','Door R',
              'Sill L','Sill R','Rear reflector','Tail light L','Tail light R'}
    offsets = {}
    for name in active:
        directions = defaultdict(list)
        for f in panels[name]:
            center = sum((points[i] for i in f),Vector())/len(f)
            for a,b in zip(f,f[1:]+f[:1]):
                pair = set(owners[tuple(sorted((a,b)))])
                if len(pair)!=2 or not pair <= active:
                    continue
                edge = (points[b]-points[a]).normalized()
                inward = center-points[a]
                normal = (inward-edge*edge.dot(inward)).normalized()
                directions[a].append(normal)
                directions[b].append(normal)
        offsets[name] = {}
        for i,dirs in directions.items():
            avg = sum(dirs,Vector())/len(dirs)
            offsets[name][i] = points[i]+avg*(half_gap/max(.45,avg.length_squared))
    return offsets
