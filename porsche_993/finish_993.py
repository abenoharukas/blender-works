import bpy as b
import numpy as np
from math import pi

def finish(name,color,r=.3,metal=0,coat=0):
    m=b.data.materials.new(name)
    m.diffuse_color=(*color,1)
    m.use_nodes=True
    p=m.node_tree.nodes['Principled BSDF'].inputs
    for key,val in [('Base Color',(*color,1)),('Roughness',r),('Metallic',metal),('Coat Weight',coat),('Coat Roughness',.105)]:
        p[key].default_value=val
    return m

def rebuild(body,root):
    paint=finish('Carrera | Alpine white',(.79,.795,.8),.21,.12,.85)
    rubber=finish('Window seals',(.008,.01,.014),.42)
    leather=finish('Graphite leather',(.025,.029,.035),.48)
    glass=finish('Solar glass',(.032,.062,.075),.065)
    # Thin sheet. Fresnel reflection and tinted through-rays, no solid refraction.
    nt=glass.node_tree
    nt.nodes.clear()
    output=nt.nodes.new('ShaderNodeOutputMaterial')
    mix=nt.nodes.new('ShaderNodeMixShader')
    fres=nt.nodes.new('ShaderNodeFresnel')
    fres.inputs['IOR'].default_value=1.52
    trans=nt.nodes.new('ShaderNodeBsdfTransparent')
    trans.inputs[0].default_value=(.57,.67,.7,1)
    gloss=nt.nodes.new('ShaderNodeBsdfAnisotropic')
    gloss.inputs['Roughness'].default_value=.045
    for n in (fres,trans,gloss):
        n.location=(-420,300-210*(fres,trans,gloss).index(n))
    mix.location=(-130,100)
    output.location=(120,100)
    for i,n in enumerate((fres,trans,gloss)):
        nt.links.new(n.outputs[0],mix.inputs[i])
    nt.links.new(mix.outputs[0],output.inputs[0])
    glass.surface_render_method='DITHERED'
    amber=finish('Amber lens',(.94,.22,.009),.2,.26,.7)
    alloy=finish('Satin alloy',(.65,.68,.71),.24,.82)
    tyre=finish('Tyre compound',(.013,.015,.018),.6)
    gold=finish('Enamel crest',(.7,.34,.047),.22,.65,.4)
    optic=finish('Headlamp reflector',(.56,.61,.65),.21,.56,.65)
    rim=finish('Bright trim',(.72,.76,.8),.175,.72)
    smoke=finish('Optical fluting',(.18,.20,.23),.22,.7)
    palette=[paint,rubber,glass,amber,alloy,tyre,gold,optic,rim,smoke]
    for obj in [body]+[o for o in root.children_recursive if o.name.startswith('Wheel.')]:
        assign(obj, palette, obj!=body)
    pane_normals(body)
    cabin(root,rubber,leather)
    deck(body,root,paint,rubber)
    b.data.orphans_purge(do_recursive=True)

def assign(body,palette,wheel):
    m=body.data
    def read(seq,field,size,dtype='f'):
        a=np.empty(len(seq)*size,dtype)
        seq.foreach_get(field,a)
        return a.reshape(-1,size)
    xyz=read(m.vertices,'co',3)
    tri=read(m.loops,'vertex_index',1,'i').reshape(-1,3)
    ids=np.arange(len(tri))
    x,y,z=xyz[tri[ids]].mean(1).T
    y=abs(y)
    im=next(n.image for n in m.materials[0].node_tree.nodes if n.type=='TEX_IMAGE' and n.image.colorspace_settings.name=='sRGB')
    w,h=im.size
    a=np.empty(w*h*4,'f')
    im.pixels.foreach_get(a)
    u,v=read(m.uv_layers.active.data,'uv',2).reshape(-1,3,2)[ids].mean(1).T
    mapping=m.materials[0].node_tree.nodes['Mapping'].inputs
    u,v=[q*mapping['Scale'].default_value[i]+mapping['Location'].default_value[i] for i,q in enumerate((u,v))]
    red,g,blue=a.reshape(h,w,4)[(v*h).astype(int)%h,(u*w).astype(int)%w,:3].T
    # Use the imported atlas only to locate part boundaries during construction.
    idx=np.zeros(len(tri),'i')
    if wheel:
        r=np.hypot(x,z)
        idx[:]=5
        idx[(r<.252)&(g>.29)]=4
        idx[(r<.221)&(g<.29)]=9
        idx[(r<.037)&(red>blue+.12)]=6
    else:
        idx[g<.24]=1
        side=(x> -1.18)&(x<.37)&(y>.549)&(y<.719)&(z>.929)&(z<1.27)&(z<1.205-.79*x)&(z<1.2-.15*(x+.15))
        side |= (x>-.63)&(x<-.05)&(z>1.16)&(z<1.27)&(y>.55)
        back=(x<-.95)&(x> -1.62)&(y<.48)&(z>.927)
        front=(x>-.05)&(x<.59-.26*y*y)&(y<.694)&(z>.95)&(z>1.278-.65*x-.32*y*y)
        window=(side|front|back)&(g>.116)&(g<.625)
        idx[window]=2
        idx[(red>blue+.19)&(x>.4)]=3
        idx[(x>1.63)&(x<1.87)&(y<.05)&(z>.55)&(g<.69)]=6
        light=(x>1.63)&(y>.47)&(z>.546)&(g<.716)&(abs(red-blue)<.13)
        idx[light]=7
        idx[light&(g<.37)]=9
        idx[light&(g>.59)]=8
        idx[light&(g<.155)]=1
        idx[(x>1.91)&(z<.37)&(y<.535)&(g<.62)]=1
        idx[(x>1.95)&(z>.37)&(z<.535)&(g<.704)&(abs(red-blue)<.14)]=7
        idx[(x< -1.55)&(z<.733)&(z>.604)]=0
        # Fit broad curved sheets to the scanned panes. Leave trim and wipers in place.
        for region,axis in [(back,2),(front,2),(side&~front&~back,1)]:
            points=np.unique(tri[region&window])
            a,c,d=xyz[points].astype(float).T
            if axis==1:
                a,d,target=a,d-1,abs(c)
                basis=np.stack([np.ones_like(a),a,d,a*d,a*a,d*d,a**3,a*a*d,d**3],1)
            else:
                target=d
                basis=np.stack([np.ones_like(a),a,c*c,a*c*c,a*a,c**4,a**3,a*a*c*c],1)
            valid=np.ones(len(points),bool)
            for _ in range(4):
                pred=basis@np.linalg.lstsq(basis[valid],target[valid],rcond=None)[0]
                delta=pred-target
                valid=abs(delta)<.0035
            xyz[points,axis]+=np.sign(xyz[points,axis])*delta*np.clip((.006-abs(delta))/.003,0,1)
        m.vertices.foreach_set('co',xyz.ravel())
    m.materials.clear()
    for mat in palette:
        m.materials.append(mat)
    m.polygons.foreach_set('material_index',idx)
    m.uv_layers.remove(m.uv_layers.active)
    weld=body.modifiers.new('Join atlas seams','WELD')
    weld.merge_threshold=.00004
    smooth=body.modifiers.new('Polish','SMOOTH')
    smooth.factor=.46
    smooth.iterations=3 if wheel else 5
    m.update()

def cabin(root,trim,leather):
    def pad(name,loc,dims,r,mat=leather,angle=0):
        b.ops.mesh.primitive_cube_add(size=1,location=loc)
        o=b.context.object
        o.name=name
        o.parent=root
        for v in o.data.vertices:
            for j in range(3):
                v.co[j]*=dims[j]
        o.rotation_euler.y=angle
        o.data.materials.append(mat)
        bevel=o.modifiers.new('Soft edge','BEVEL')
        bevel.width=r
        bevel.segments=5
        o.modifiers.new('Normals','WEIGHTED_NORMAL')
    pad('Dashboard',(.335,0,.828),(.42,1.26,.166),.066)
    pad('Rear shelf',(-1.13,0,.842),(.73,1.04,.11),.04)
    pad('Cabin floor',(-.4,0,.52),(1.8,1.31,.4),.06,trim)
    for side in [-1,1]:
        y=side*.327
        pad('Seat back',(-.493,y,.812),(.148,.455,.553),.073,leather,-.22)
        pad('Headrest',(-.569,y,1.124),(.139,.287,.19),.067,leather,-.18)
        for k in [-1,1]:
            pad('Side bolster',(-.43,y+k*.184,.86),(.17,.11,.387),.053,leather,-.23)
        pad('Door card',(-.32,side*.64,.775),(1.26,.084,.26),.035,trim)
    pad('Instruments',(.2,.327,.906),(.235,.465,.125),.06,trim)
    b.ops.mesh.primitive_torus_add(major_radius=.169,minor_radius=.017,location=(.047,.327,.88),rotation=(0,1.19,0))
    o=b.context.object
    o.name='Steering wheel'
    o.parent=root
    o.data.materials.append(trim)
    pad('Steering hub',(.057,.327,.88),(.075,.324,.085),.03,trim,-.35)
    pad('Rear view mirror',(.068,0,1.22),(.046,.217,.068),.02,trim)
    pad('Mirror mount',(.103,0,1.241),(.09,.025,.025),.009,trim)

def deck(body,root,paint,trim):
    b.context.view_layer.update()
    b.ops.object.empty_add(type='PLAIN_AXES',location=(-1.658,0,.926))
    hinge=b.context.object
    hinge.name='Spoiler | hinge'
    hinge.empty_display_size=.07
    hinge.parent=root
    root['Spoiler_deg']=0.
    root.id_properties_ui('Spoiler_deg').update(min=0,max=24)
    d=hinge.driver_add('rotation_euler',1).driver
    v=d.variables.new()
    v.name='lift'
    v.targets[0].id=root
    v.targets[0].data_path='["Spoiler_deg"]'
    d.expression='lift*0.017453292519943295'
    def surface(name,mat,lo,hi,width,h,edge,move=True,r=.016):
        verts=[]
        faces=[]
        for i in range(17):
            t=i/16
            a=lo+(hi-lo)*t
            q=max(0,r-min(a-lo,hi-a))
            w=width-r+(max(0,r*r-q*q))**.5
            for j in range(81):
                y=w*(j/40-1)
                x=-1.66-a+.22*y*y
                z=body.ray_cast((x,y,2),(0,0,-1))[1].z
                bevel=min(1,min(i,16-i,j,80-j)*.78)
                verts.append((x,y,z+edge+(h-edge)*bevel))
                n=len(verts)-1
                if i and j:
                    faces.append((n-82,n-81,n,n-1))
        m=b.data.meshes.new(name)
        m.from_pydata(verts,[],faces)
        m.materials.append(mat)
        for p in m.polygons:
            p.use_smooth=True
        o=b.data.objects.new(name,m)
        b.context.scene.collection.objects.link(o)
        o.parent=hinge if move else root
        if move:
            o.location=-hinge.location
        mod=o.modifiers.new('Return','SOLIDIFY')
        mod.thickness=.002 if r<.01 else .008
        return o
    surface('Spoiler | shadow tray',trim,-.006,.254,.456,.005,.002,False)
    surface('Spoiler | painted lip',paint,0,.249,.45,.016,.009)
    surface('Engine intake',trim,.025,.218,.423,.02,.019)
    blade=finish('Satin black vanes',(.019,.022,.025),.31,.48)
    for j in range(9):
        a=.034+j*.0205
        surface('Intake vane %02d'%j,blade,a,a+.011,.411,.029,.023,r=.004)
    # Retracting side links remain behind the lip when stowed.
    for side in [-1,1]:
        b.ops.mesh.primitive_cube_add(size=1,location=(-1.844,side*.332,.743))
        link=b.context.object
        link.name='Spoiler | lift link'
        link.parent=hinge
        link.location-=hinge.location
        for vtx in link.data.vertices:
            vtx.co.x*=.055
            vtx.co.y*=.019
            vtx.co.z*=.121
        link.rotation_euler.y=-.47
        link.data.materials.append(trim)
        mod=link.modifiers.new('Radius','BEVEL')
        mod.width=.005
        mod.segments=3


def pane_normals(body):
    # Continuous reflection normals independent of the scan tessellation.
    m=body.data
    xyz=np.empty(len(m.vertices)*3,'f')
    m.vertices.foreach_get('co',xyz)
    xyz=xyz.reshape(-1,3)
    f=np.empty(len(m.loops),'i')
    m.loops.foreach_get('vertex_index',f)
    idx=np.empty(len(m.polygons),'i')
    m.polygons.foreach_get('material_index',idx)
    points=np.unique(f.reshape(-1,3)[idx==2])
    x,y,z=xyz[points].T
    # Distinguish the two nearly vertical side windows from the steep screen.
    side=(abs(y)>.545)&(x<.41)&(x> -1.19)&(abs(abs(y)-(.705-.375*(z-.93)-.52*(z-.93)**2-.066*(x+.24)**2))<.039)
    normals=np.zeros_like(xyz)
    for mask,axis in [(side,1),(~side&(x<-.75),2),(~side&(x>=-.75),2)]:
        p=points[mask]
        a,c,d=xyz[p].astype(float).T
        if axis==1:
            a,beta,target=a,d-1,abs(c)
        else:
            beta,target=c,d
        powers=[(i,j) for i in range(4) for j in range(4-i) if axis==1 or j%2==0]
        def basis(u,v):
            return np.stack([u**i*v**j for i,j in powers],1)
        A=basis(a,beta)
        valid=np.ones(len(p),bool)
        for _ in range(4):
            coeff=np.linalg.lstsq(A[valid],target[valid],rcond=None)[0]
            valid=abs(A@coeff-target)<.005
        normals[p,0]=(A-basis(a+.0001,beta))@coeff*10000
        normals[p,3-axis]=(A-basis(a,beta+.0001))@coeff*10000
        normals[p,axis]=np.sign(c) if axis==1 else 1
    attr=m.attributes.new('Pane normal','FLOAT_VECTOR','POINT')
    attr.data.foreach_set('vector',normals.ravel())
    nt=b.data.materials['Solar glass'].node_tree
    value=nt.nodes.new('ShaderNodeAttribute')
    value.attribute_name=attr.name
    value.location=(-990,100)
    world=nt.nodes.new('ShaderNodeVectorTransform')
    world.vector_type='NORMAL'
    world.convert_from='OBJECT'
    world.convert_to='WORLD'
    world.location=(-740,100)
    nt.links.new(value.outputs['Vector'],world.inputs[0])
    for node in nt.nodes:
        if node.type in ('FRESNEL','BSDF_ANISOTROPIC','BSDF_GLOSSY'):
            nt.links.new(world.outputs[0],node.inputs['Normal'])

