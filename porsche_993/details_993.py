"""Continuous details on the Carrera shell. Coordinates are in metres."""
import bpy as b
import numpy as np
from math import sin, cos, pi, sqrt
from mathutils import Vector


def data(seq,key,size,dtype='f'):
    a=np.empty(len(seq)*size,dtype)
    seq.foreach_get(key,a)
    return a.reshape(-1,size)


def blend_edges(mesh,tri,xyz,mask,name,base,edge,low,high):
    # A continuous field crosses triangle boundaries, including duplicated UV seams.
    _,weld=np.unique(xyz,axis=0,return_inverse=True)
    f=weld.ravel()[tri]
    n=np.bincount(f.ravel())
    val=np.bincount(f[mask].ravel(),minlength=len(n))/np.maximum(1,n)
    for _ in range(3):
        val=np.bincount(f.ravel(),weights=np.repeat(val[f].mean(1),3))/np.maximum(n,1)
    attr=mesh.attributes.new(name,'FLOAT','POINT')
    attr.data.foreach_set('value',val[weld.ravel()].astype('f'))
    nt=base.node_tree
    if any(getattr(node,"attribute_name",None)==name for node in nt.nodes):
        return
    src=nt.nodes.new('ShaderNodeAttribute')
    src.attribute_name=name
    src.location=(-620,390)
    ramp=nt.nodes.new('ShaderNodeMapRange')
    ramp.location=(-370,410)
    ramp.inputs[1].default_value=low
    ramp.inputs[2].default_value=high
    nt.links.new(src.outputs['Fac'],ramp.inputs[0])
    out=next(o for o in nt.nodes if o.type=='OUTPUT_MATERIAL')
    out.location=(820,0)
    mix=nt.nodes.new('ShaderNodeMixShader')
    mix.location=(560,0)
    shader=nt.nodes.new('ShaderNodeBsdfPrincipled')
    shader.location=(100,-590)
    for key in ('Base Color','Roughness','Metallic'):
        shader.inputs[key].default_value=edge.node_tree.nodes['Principled BSDF'].inputs[key].default_value
    nt.links.new(ramp.outputs[0],mix.inputs[0])
    nt.links.new(out.inputs[0].links[0].from_socket,mix.inputs[1])
    nt.links.new(shader.outputs[0],mix.inputs[2])
    nt.links.new(mix.outputs[0],out.inputs[0])


def refine(body,root):
    m=body.data
    xyz=data(m.vertices,'co',3)
    tri=data(m.loops,'vertex_index',1,'i').reshape(-1,3)
    idx=data(m.polygons,'material_index',1,'i').ravel()
    x,y,z=xyz[tri].mean(1).T
    y=abs(y)
    # Remove old paint islands, including seams replaced by splines.
    trim=(idx==1)&((z>.911)|((x<-.365)&(x>-.555)&(z>.75)&(z<.83))|
                   ((x<-.7)&(z<.73))|((x<1.6)&(z<.31))|
                   ((x>1.88)&(y<.57)&(z<.356)&(z>.226))|
                   ((x>.794)&(x<1.477)&(z<.754)))
    trim &= ~((x>.41)&(z<.933)&(y>.43)&(x<.78))
    trim &= ~((x>.19)&(x<.41)&(y>.71)&(z<.92))
    trim |= (idx==2)
    trim |= (x>1.9)&(x<2.04-.23*y*y)&(z>.25)&(z<.35)&(y<.56)
    blend_edges(m,tri,xyz,trim,'Trim coverage',m.materials[0],m.materials[1],.29,.38)
    idx[idx!=2]=0
    m.polygons.foreach_set('material_index',idx)
    # Recess the scanned lamp faces under the reflectors. Use an elliptical feather.
    for s in (-1,1):
        p=xyz-np.array([1.742,s*(.642 if s>0 else .629),.714])
        u=p[:,1]
        v=p[:,2]*.733-p[:,0]*.68
        h=p[:,0]*.733+p[:,2]*.68
        r=np.hypot(u/.13,(v+.005)/.15)
        delta=np.clip((1.04-r)/.22,0,1)*np.clip(h+.002-.072*v,0,.05)
        xyz[:,0]-=.733*delta
        xyz[:,2]-=.68*delta
    m.vertices.foreach_set('co',xyz.ravel())
    m.update()
    body.modifiers['Polish'].iterations=8
    b.context.view_layer.update()
    shell=body.evaluated_get(b.context.evaluated_depsgraph_get())
    palette=list(m.materials)

    def part(name,verts,faces,materials):
        mesh=b.data.meshes.new(name)
        mesh.from_pydata(verts,[],faces)
        for mat in palette:
            mesh.materials.append(mat)
        for face,index in zip(mesh.polygons,materials):
            face.material_index=index
            face.use_smooth=True
        mesh.update()
        obj=b.data.objects.new(name,mesh)
        b.context.scene.collection.objects.link(obj)
        obj.parent=root
        return obj

    def lens(s):
        center=Vector((1.742,s*(.642 if s>0 else .629),.714))
        normal=Vector((.733,0,.68)).normalized()
        up=Vector((-.68,0,.733)).normalized()
        lateral=Vector((0,1,0))
        def rings(name,profile):
            verts=[]
            faces=[]
            mats=[]
            count=144
            for i,(r,h,mat) in enumerate(profile):
                for j in range(count):
                    t=2*pi*j/count
                    u=.131*r*cos(t)
                    v=.151*r*sin(t)-.005
                    verts.append(center+lateral*u+up*v+normal*(h+.079*v))
                    if i:
                        a=(i-1)*count+j
                        k=(i-1)*count+(j+1)%count
                        faces.append((a,a+count,k+count,k))
                        mats.append(mat)
            faces.append(tuple(range(count)))
            mats.append(profile[0][2])
            part(name,verts,faces,mats)
        rings('H4 | reflector',[(.06,.025,8),(.17,.023,7),(.24,.016,9),
              (.258,.014,8),(.27,.012,1),(.30,.011,8),(.31,.012,9),
              (.34,.012,8),(.44,.015,7),(.58,.022,7),(.68,.029,8),
              (.72,.032,9),(.74,.034,8),(.77,.036,7),(.81,.037,8),
              (.84,.034,9),(.875,.031,8),(.914,.024,7),(.946,.016,8),(.96,.011,9),
              (.98,.007,9),(1.01,-.001,1),(1.05,-.013,1)])
        rings('H4 | glass',[(r,.053-.019*r*r,10) for r in np.linspace(.025,.83,30)])
    clear=palette[2].copy()
    clear.name='Lamp | clear glass'
    nt=clear.node_tree
    for link in list(nt.links):
        if link.to_socket.name=='Normal':
            nt.links.remove(link)
    for node in nt.nodes:
        if node.type=='BSDF_TRANSPARENT':
            node.inputs[0].default_value=(.91,.953,.99,1)
    palette.append(clear)

    blend_edges(m,tri,xyz,idx!=2,'Window border',palette[2],palette[1],.19,.30)
    for wheel in [o for o in root.children_recursive if o.name.startswith('Wheel.')]:
        wm=wheel.data
        wxyz=data(wm.vertices,'co',3)
        wf=data(wm.loops,'vertex_index',1,'i').reshape(-1,3)
        wi=data(wm.polygons,'material_index',1,'i').ravel()
        blend_edges(wm,wf,wxyz,(wi==4)|(wi==6),'Alloy coverage',palette[5],palette[4],.4,.52)
        wi[:]=5
        wm.polygons.foreach_set('material_index',wi)
        side=1 if wheel.name.endswith('L') else -1
        hub=side*np.max(wxyz[np.hypot(wxyz[:,0],wxyz[:,2])<.024,1]*side)
        b.ops.mesh.primitive_cylinder_add(vertices=64,radius=.021,depth=.005)
        cap=b.context.object
        cap.name='Centre cap | '+wheel.name
        cap.parent=wheel
        cap.rotation_euler.x=pi/2
        cap.location=(0,hub,0)
        cap.data.materials.append(palette[6])
        bevel=cap.modifiers.new('Rolled edge','BEVEL')
        bevel.width=.0015
        bevel.segments=3

    b.context.view_layer.update()
    shell=body.evaluated_get(b.context.evaluated_depsgraph_get())
    def cast(p,d):
        hit,point,_,_=shell.ray_cast(p,d)
        if not hit:
            raise ValueError(p)
        return np.array(point)

    def strip(s,small):
        # Rounded lens with concentric gasket, mapped over the bumper's corner.
        width=.045 if small else .374
        height=.023 if small else .048
        rad=.009 if small else .026
        verts=[]
        faces=[]
        mats=[]
        count=201
        for i,t in enumerate(np.linspace(-1,1,65)):
            dz=t*height
            q=max(0,abs(dz)-height+rad)
            w=width-rad+sqrt(max(0,rad*rad-q*q))
            for j,a in enumerate(np.linspace(-w,w,count)):
                if small:
                    p=cast((.673+a,1.3*s,.785+dz),(0,-s,0))
                    n=np.array((0,s,0))
                else:
                    angle=.799+a
                    n=np.array((cos(angle),s*sin(angle),0))
                    p=cast(np.array((1.42,0,.446+dz+.009*a))+n*1.45,-n)
                edge=min(height-abs(dz),w-abs(a))
                verts.append(p+n*(.003+.003*min(1,edge/.009)))
                if i and j:
                    k=len(verts)-1
                    face=(k-count-1,k-count,k,k-1)
                    faces.append(face if (small and s<0) or (not small and s>0) else face[::-1])
                    border=i<=3 or i>=62 or j<=2 or j>=199
                    mats.append(1 if border else (3 if small or j>110 else (9 if j==110 else 7)))
        grid=np.array(verts).reshape(65,count,3)
        for _ in range(24):
            grid[:,1:-1]=(grid[:,:-2]+2*grid[:,1:-1]+grid[:,2:])/4
            grid[1:-1]=(grid[:-2]+2*grid[1:-1]+grid[2:])/4
        obj=part('Side repeater' if small else 'Bumper | indicator and fog',grid.reshape(-1,3).tolist(),faces,mats)
        wall=obj.modifiers.new('Lens returns','SOLIDIFY')
        wall.thickness=.013
        wall.material_offset_rim=0

    def line(name,points,project,r=.0021):
        # Quadratic corner cutting followed by dense projection onto the polished shell.
        a=np.array(points)
        for _ in range(4):
            a=np.vstack((a[0],np.stack((.75*a[:-1]+.25*a[1:],.25*a[:-1]+.75*a[1:]),1).reshape(-1,2),a[-1]))
        length=np.r_[0,np.cumsum(np.linalg.norm(np.diff(a,axis=0),axis=1))]
        t=np.linspace(0,length[-1],int(length[-1]/.0015)+2)
        path=np.array([project(u,v) for u,v in zip(*(np.interp(t,length,c) for c in a.T))])
        for _ in range(4):
            path[1:-1]=(path[:-2]+2*path[1:-1]+path[2:])/4
        curve=b.data.curves.new(name,'CURVE')
        curve.dimensions='3D'
        curve.bevel_depth=r
        curve.bevel_resolution=3
        curve.use_fill_caps=True
        spline=curve.splines.new('POLY')
        spline.points.add(len(path)-1)
        spline.points.foreach_set('co',np.c_[path,np.ones(len(path))].astype('f').ravel())
        curve.materials.append(palette[1])
        obj=b.data.objects.new(name,curve)
        b.context.scene.collection.objects.link(obj)
        obj.parent=root

    for s in [-1,1]:
        def flank(x,z):
            return cast((x,1.2*s,z),(0,-s,0))
        def top(x,y):
            return cast((x,y*s,1.6),(0,0,-1))
        lens(s)
        strip(s,True)
        strip(s,False)
        line('Door reveal',[(-.582,.921),(-.597,.86),(-.568,.71),(-.525,.56),
             (-.454,.403),(-.40,.352),(-.346,.343),(.51,.343),(.56,.345),(.566,.40),
             (.581,.594),(.581,.75),(.572,.84),(.54,.887),(.49,.901),(.374,.908)],flank)
        line('Door heel',[(.559,.352),(.55,.269),(.54,.205)],flank,.0016)
        line('Mirror gasket',[(.205,.917),(.252,.873),(.297,.859),(.35,.871),(.374,.908)],flank,.002)
        line('Bonnet',[(.58,.59),(.92,.56),(1.36,.49),(1.78,.431),(1.92,.409),
             (1.923,.406),(1.947,.16),(1.948,0)],top,.0019)
        def wrap(a,z):
            n=np.array([cos(a),s*sin(a),0])
            return cast(np.array([1.38,0,z])+1.4*n,-n)
        line('Wing return',[(.645,top(1.92,.406)[2]),(.67,.589),(.74,.573),(.9,.567),
             (1.17,.574),(1.444,.603)],wrap,.0018)
    # Small enamel bonnet badge.
    verts=[]
    for u,v in [(-.026,-.021),(-.029,0),(-.026,.021),(.006,.019),(.022,.013),(.035,0),(.022,-.013),(.006,-.019)]:
        verts.append(cast((1.807+u,v,1.3),(0,0,-1))+[.002,0,.002])
    part('Bonnet | shield',verts,[tuple(reversed(range(8)))],[6])

