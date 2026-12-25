"""Continuous seals in projected cabin coordinates, in metres."""
import numpy as np
from details_993 import data


def frames(body):
    import bpy
    import bmesh
    bpy.context.view_layer.objects.active=body
    bpy.ops.object.modifier_apply(modifier='Join atlas seams')
    m=body.data
    bm=bmesh.new()
    bm.from_mesh(m)
    edges=[e for e in bm.edges if e.is_boundary and min(v.co.z for v in e.verts)>.895]
    print('Boundaries',len(edges))
    patches=bmesh.ops.holes_fill(bm,edges=edges,sides=96)['faces']
    for face in patches:
        face.smooth=True
    print('Patches',len(patches))
    remaining=[e for e in bm.edges if e.is_boundary and min(v.co.z for v in e.verts)>.895]
    # Some small holes touch at a vertex or already have a diagonal.
    # Split those into simple loops and fan each to a new centre.
    pending=set(remaining)
    while pending:
        start=min(pending,key=lambda e:e.index)
        walk=[start.verts[0]]
        edges_in_walk=[]
        while True:
            v=walk[-1]
            choices=[e for e in v.link_edges if e in pending and e not in edges_in_walk]
            if not choices:
                pending.difference_update(edges_in_walk)
                pending.discard(start)
                break
            edge=min(choices,key=lambda e:e.index)
            edges_in_walk.append(edge)
            w=edge.other_vert(v)
            if w not in walk:
                walk.append(w)
                continue
            loop=edges_in_walk[walk.index(w):]
            pending.difference_update(loop)
            if len(loop)<=32:
                center=bm.verts.new(sum((e.verts[0].co+e.verts[1].co for e in loop),
                                        v.co*0)/(2*len(loop)))
                for e in loop:
                    src=e.link_loops[0]
                    face=bm.faces.new((src.link_loop_next.vert,src.vert,center))
                    face.material_index=src.face.material_index
                    face.smooth=True
            break
    print('Window boundary edges left',sum(e.is_boundary for e in remaining))
    bmesh.ops.triangulate(bm,faces=[f for f in bm.faces if len(f.verts)>3])
    bm.to_mesh(m)
    bm.free()
    m.update()
    xyz=data(m.vertices,'co',3)
    tri=data(m.loops,'vertex_index',1,'i').reshape(-1,3)
    idx=data(m.polygons,'material_index',1,'i').ravel()
    paint=m.attributes['Trim coverage'].data
    glass=m.attributes['Window border'].data
    t=data(paint,'value',1).ravel()
    d=data(glass,'value',1).ravel()
    region=(xyz[:,2]>.88)&(xyz[:,0]>-1.68)&(xyz[:,0]<.69)
    # Evaluate margins on the polished contour. The weld joins UV duplicates
    # and the subsequent smoothing moves the old jagged scan ridges.
    faces=tri[region[tri].any(1)]
    pts,link=np.unique(xyz[faces.ravel()],axis=0,return_inverse=True)
    link=link.ravel()
    counts=np.bincount(link)
    for step in range(18+body.modifiers['Polish'].iterations):
        if step==18:
            # Relax the folded rain gutter without softening mirrors or wipers.
            a,c,h=xyz.T
            weight=np.clip((h-.944)/.11,0,1)*np.clip((.725-abs(c))/.05,0,1)
            weight*=np.clip((.55-a-.32*c*c)/.085,0,1)*np.clip((a+1.68)/.09,0,1)
            weight*=np.clip((abs(c)-.38)/.14+np.maximum(a+.15,-a-.79)*5,0,1)
            ids=faces.ravel()
            xyz[ids]+=(pts[link]-xyz[ids])*weight[ids,None]
            pts[link]=xyz[ids]
            m.vertices.foreach_set('co',xyz.ravel())
        means=pts[link].reshape(-1,3,3).mean(1)
        targets=np.stack([np.bincount(link,np.repeat(v,3))/counts for v in means.T],1)
        pts+=.69*(targets-pts)
    polished=xyz.copy()
    polished[faces.ravel()]=pts[link]
    x,y,z=polished[region].T
    y=abs(y)

    def corner(a,b,r):
        # Positive inside each opening. Round the intersection of two margins.
        return np.minimum(a,b)-np.maximum(r-abs(a-b),0)**2/(4*r)

    u=.6*(y-.55)+.8*(1.3-z)
    arch=.013+.31*(x+.255)**2
    top=corner(u-arch,(u-.081-.985*x)*.72,.084)
    sill=.407-.034*(x+.19)**2-.18*np.maximum(-x-.86,0)**2
    side=corner(corner(top,x+1.176,.098),sill-u,.083)
    side=np.minimum(side,np.minimum(y-.515,.735-y))
    front=corner(np.minimum(x+.009+.106*y*y,.606-.321*y*y-x),
                 .438+.72*x-.75*y-.65*(1.3-z),.069)
    back=corner(np.minimum(-x-.956+.039*y*y,x+1.632-.31*y*y),
                .489-y,.083)
    gap=np.maximum.reduce([front,side,back])
    # Keep the scanned wipers, mirror bases and lower body outside the seals.
    keep=(x>.575-.32*y*y)&(x<.676-.32*y*y)&(y<.56)&(z<1.064)
    zone=(z>.887)&(y<.74)&~keep
    mask=t[region]
    mask[zone]=np.clip(.335+gap[zone]*31,0,1)
    t[region]=mask
    # Inner edges and both dividers are independent of old face colours.
    quarter=abs(x+.121-.373*u)-.016
    pillar=abs(x+.694-.328*u)-.029
    border=d[region]
    opening=np.maximum.reduce([front-.037-np.clip((x-.26)*.09,0,.022),back-.033,
                                np.minimum.reduce([side-.037,quarter,pillar])])
    border[keep]=1
    border[zone]=np.clip(.245-opening[zone]*30,0,1)
    d[region]=border
    # Change material only inside the opaque overlap of both shaders.
    dist=np.full(len(t),-.1,'f')
    dist[region]=np.where(keep,.05,gap)
    ids=np.flatnonzero(idx==2)
    idx[ids[dist[tri[ids]].mean(1)<.012]]=0
    inner=np.full(len(t),-.1,'f')
    inner[region]=np.where(zone,opening,-.1)
    ids=np.flatnonzero(inner[tri].max(1)>-.003)
    idx[ids]=2
    # Supply fitted reflection normals also on faces formerly marked paint.
    normal=m.attributes['Pane normal'].data
    v=data(normal,'vector',3)
    sign=np.sign(xyz[region,1])
    side_n=np.stack([.13*(x+.24),sign,.375+1.04*(z-.93)],1)
    front_n=np.stack([.64+.1*x,.48*y*sign,np.ones_like(x)],1)
    rear_n=np.stack([-.50+.18*(x+1.3),.32*y*sign,np.ones_like(x)],1)
    v[region]=np.where((side==gap)[:,None],side_n,
                       np.where((front==gap)[:,None],front_n,rear_n))
    normal.foreach_set('vector',v.ravel())
    m.polygons.foreach_set('material_index',idx)
    paint.foreach_set('value',t)
    glass.foreach_set('value',d)
    for mat in (m.materials[0],m.materials[2]):
        for node in mat.node_tree.nodes:
            if node.type=='BSDF_PRINCIPLED' and node.inputs['Base Color'].default_value[0]<.02:
                node.inputs['Roughness'].default_value=.54
                node.inputs['Specular IOR Level'].default_value=.22
    m.update()

