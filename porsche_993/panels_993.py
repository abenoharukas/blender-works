"""Panel shut lines, rear fascia and optics for the white 993."""
import bpy as b
import numpy as np
from math import sin, cos, pi
from mathutils import Vector, Matrix
from details_993 import data
from finish_993 import finish


def panels(body, root):
    mesh=body.data
    xyz=data(mesh.vertices,'co',3)
    x,y,z=xyz.T
    a=abs(y)
    field=mesh.attributes['Trim coverage'].data
    value=data(field,'value',1).ravel()
    # Retain the rubber seal and wipers, clear the old fragmented scan lines.
    value[(x>.646-.325*a*a)&(z>.875)]=0
    value[(z>1.218)&(x<-.075)&(x>-.927)&(a<.52)]=0
    value[(x< -1.475)&(z>.25)&(z<.72)]=0
    value[(x>.633-.30*a*a)&(z>.906)&(z<1.0)]=0
    value[(x>.513)&(a>.56)&(z>.902)]=0
    field.foreach_set('value',value)
    # Rounded recess for the number plate, blending back into the bumper.
    def fall(d,w):
        t=np.clip(1-d/w,0,1)
        return t*t*(3-2*t)
    def rounded(u,v,w,h,r):
        p=abs(u)-w+r
        q=abs(v)-h+r
        return np.hypot(np.maximum(p,0),np.maximum(q,0))+np.minimum(0,np.maximum(p,q))-r
    # Recover the crown from the intact strips either side of the sunken scan patch.
    band=(abs(a-.38)<.007)&(x>.64)&(x<1.76)&(z>.66)
    crown=np.polynomial.Polynomial.fit(x[band],z[band],6)
    hood=(x>.65)&(x<1.757)&(z>.68)&(a<.421)
    u=x[hood]
    v=a[hood]
    w=fall(.727-u,.077)*fall(u-1.48,.277)*fall(v-.32,.101)
    lift=w*(crown(u)+.009-.009*(v/.38)**4-z[hood])
    # Spread the folded scan triangles in the direction of the old step.
    x[hood]+=.36*lift*fall(u-.79,.15)
    z[hood]+=lift
    fac=fall(rounded(y,z-.462,.277,.065,.013),.034)*(x< -2)
    x+=( -2.084-x)*fac
    # Give the two rolled metal outlets a little clearance.
    z+=.047*fall(np.hypot((a-.51)/1.25,z-.235)-.05,.047)*(x< -1.7)
    mesh.vertices.foreach_set('co',xyz.ravel())
    mesh.update()
    for key in ('Solar glass','Lamp | clear glass'):
        b.data.materials[key].surface_render_method='BLENDED'
    trim=b.data.materials['Window seals']
    satin=finish('Graphite | deck script',(.026,.031,.038),.23,.65)
    metal=finish('Exhaust | polished steel',(.58,.61,.64),.2,.94)
    black=finish('Exhaust | shadow',(.001,.001,.001),.78)
    white=finish('Plate | enamel',(.82,.83,.8),.33)
    b.context.view_layer.update()
    skin=body.evaluated_get(b.context.evaluated_depsgraph_get())

    def path(name,pts,r=.0017,mat=trim,loop=False,passes=2):
        a=np.array(pts)
        for i in range(passes):
            p=np.roll(a,-1,axis=0)
            q=np.stack((.75*a+.25*p,.25*a+.75*p),axis=1).reshape(-1,3)
            a=q if loop else np.vstack((a[0],q[:-2],a[-1]))
        c=b.data.curves.new(name,'CURVE')
        c.dimensions='3D'
        c.bevel_depth=r
        c.bevel_resolution=3
        c.use_fill_caps=True
        sp=c.splines.new('POLY')
        sp.points.add(len(a)-1)
        sp.points.foreach_set('co',np.c_[a,np.ones(len(a))].astype('f').ravel())
        sp.use_cyclic_u=loop
        c.materials.append(mat)
        o=b.data.objects.new(name,c)
        b.context.scene.collection.objects.link(o)
        o.parent=root

    def top(u,v,lift=.00035):
        ok,p,_,_=skin.ray_cast((u,v,2),(0,0,-1))
        assert ok
        return (u,v,p.z+lift)
    # Refit in plan first to avoid crossing the fuel flap. Project both
    # intersecting curves at the same stations on the polished shell.
    path('Cowl | lower edge',[top(.727-.062*(v/.536)**2,v) for v in np.linspace(-.536,.536,401)])
    for obj in (b.data.objects['Bonnet'],b.data.objects['Bonnet.001']):
        sp=obj.data.splines[0]
        s=np.sign(sp.points[0].co.y)
        for pt in sp.points:
            u,v=pt.co[:2]
            if u<1.40:
                t=np.clip((1.4-u)/.82,0,1)
                v-=s*.05*t*t*(3-2*t)
                if u<.665:
                    v=s*(.54-.004*(u-.58)/.085)
                elif u<.8:
                    v+=s*.002*(.8-u)/.135
                pt.co=(*top(u,v),1)

        path('Cowl | side',[top(u,s*(.540+.001*(.58-u)/.051)) for u in np.linspace(.58,.529,36)])
    path('Fuel flap',[top(.775+.098*np.sign(cos(t))*abs(cos(t))**.7,
                          .652+.068*np.sign(sin(t))*abs(sin(t))**.7)
                      for t in np.linspace(0,2*pi,160,endpoint=False)],.0016,loop=True)
    def roof(t):
        u,v=cos(t),sin(t)
        r=(u**16+v**16)**(-1/16)
        return top(-.49+.366*u*r,.474*v*r)
    path('Sunroof seal',[roof(t) for t in np.linspace(0,2*pi,750,endpoint=False)],.00125,loop=True)
    path('Deck | top',[top(-1.643+.29*v*v,v) for v in np.linspace(-.493,.493,290)])
    for s in (-1,1):
        path('Deck | side',[top(-1.643+.29*.493**2-t*.433,s*(.493-.043*t)) for t in np.linspace(0,1,201)])
        path('Bumper | corner',[(u,skin.ray_cast((u,1.3*s,.614),(0,-s,0))[1].y,.614)
                               for u in np.linspace(-1.68,-1.472,81)])
    def back(v,h):
        return skin.ray_cast((-3,v,h),(1,0,0))[1]
    path('Bumper | skirt',[back(v,.352) for v in np.linspace(-.72,.72,500)],.00135)
    for s in [-1,1]:
        start=back(.72*s,.352).x
        path('Bumper | skirt return',[skin.ray_cast((u,1.4*s,.352),(0,-s,0))[1]
                                       for u in np.linspace(start,-1.529,150)],.00135)

    def block(name,pos,dims,r,mat):
        b.ops.mesh.primitive_cube_add(size=1,location=pos)
        o=b.context.object
        o.name=name
        o.parent=root
        o.data.materials.append(mat)
        for v in o.data.vertices:
            for j in range(3):
                v.co[j]*=dims[j]
        bev=o.modifiers.new('Radius','BEVEL')
        bev.width=r
        bev.segments=5
        o.modifiers.new('Surface','WEIGHTED_NORMAL')
    block('Plate | backing',(-2.09,0,.462),(.017,.539,.123),.008,trim)
    block('Plate | ivory',(-2.100,0,.462),(.006,.523,.111),.003,white)
    def text(name,word,pos,width,height,mat):
        c=b.data.curves.new(name,'FONT')
        c.body=word
        c.align_x='CENTER'
        c.align_y='CENTER'
        c.extrude=.004
        c.bevel_depth=.002
        c.materials.append(mat)
        obj=b.data.objects.new(name,c)
        b.context.scene.collection.objects.link(obj)
        obj.parent=root
        obj.location=pos
        b.context.view_layer.update()
        obj.scale=(width/obj.dimensions.x,height/obj.dimensions.y,.10)
        obj.rotation_euler=Matrix(((0,0,-1),(-1,0,0),(0,1,0))).to_euler()
    text('Registration','S   PR   911',(-2.104,0,.461),.439,.072,trim)
    for h,mat in [(.444,b.data.materials['Enamel crest']),(.481,satin)]:
        b.ops.mesh.primitive_cylinder_add(vertices=48,radius=.013,depth=.002,
                rotation=(0,pi/2,0),location=(-2.105,.147,h))
        o=b.context.object
        o.parent=root
        o.name='Plate | seal'
        o.data.materials.append(mat)
    for s in [-1,1]:
        profile=[(-1.78,.065,.042),(-2.062,.065,.042),(-2.07,.064,.041),(-2.073,.061,.038),
                 (-2.07,.058,.035),(-2.054,.057,.034),(-2.024,.056,.033)]
        verts=[]
        faces=[]
        for j,(u,w,h) in enumerate(profile):
            for i in range(80):
                t=i*pi/40
                verts.append((u+.027-.008*sin(t),s*.51+w*cos(t),.253+h*sin(t)))
                if j:
                    k=80*j+i
                    l=80*j+(i+1)%80
                    faces.append((k-80,k,l,l-80))
        faces.append(tuple(range(len(verts)-1,len(verts)-81,-1)))
        m=b.data.meshes.new('Rolled steel')
        m.from_pydata(verts,[],faces)
        m.materials.append(metal)
        m.materials.append(black)
        for p in m.polygons:
            p.material_index=int(p.index>=320)
            p.use_smooth=p.index<len(faces)-1
        o=b.data.objects.new('Exhaust | oval',m)
        b.context.scene.collection.objects.link(o)
        o.parent=root

    # A small, raised, connected Carrera script following the deck crown.
    letters={
        'C':[(.8,.78),(.91,1),(.69,1.02),(.29,.85),(.02,.45),(-.02,.12),(.18,-.02),(.49,.03),(.8,.33)],
        'a':[(0,.32),(.17,.53),(.42,.56),(.51,.42),(.37,.19),(.12,.01),(-.02,.03),(.04,.29),(.3,.54),(.56,.52),(.28,.03),(.43,.01),(.68,.32)],
        'r':[(0,.32),(.3,.59),(-.04,-.02),(.23,.38),(.42,.56),(.56,.53),(.45,.34),(.56,.32)],
        'e':[(0,.32),(.22,.26),(.48,.49),(.39,.61),(.14,.48),(-.02,.17),(.07,.01),(.32,.04),(.58,.32)]}
    q=-2.07
    for char in 'Carrera':
        stroke=letters[char]
        path('Carrera | '+char,[top(-1.993+.044*v,-.054*(q+u),.002) for u,v in stroke],.0021,satin,passes=4)
        q+=stroke[-1][0]

    # Narrow amber tips wrap around the side. The red centre continues
    # across the stop lamp chambers on both sides of the deck opening.
    panel=b.data.objects['993 | Rear light panel'].data
    for face in panel.polygons:
        i,j=divmod(face.index,430)
        u=int(abs(j+.5-215))
        if face.material_index in (4,6) or (134<=u<136 and 4<i<35):
            face.material_index=4 if u>=165 else (2 if u>=163 else 3)
    for n in ['Ruby','Garnet','Reflector','Indicator','Reverse']:
        nt=b.data.materials['Rear | '+n].node_tree
        p=nt.nodes['Principled BSDF']
        p.inputs['Coat Weight'].default_value=.26
        p.inputs['Coat Roughness'].default_value=.11
        p.inputs['Specular IOR Level'].default_value=.145
        if n=='Reflector':
            p.inputs['Base Color'].default_value=(.42,.003,.006,1)
        tex=nt.nodes.new('ShaderNodeTexCoord')
        tex.location=(-1020,0)
        ripple=nt.nodes.new('ShaderNodeTexWave')
        ripple.location=(-780,0)
        ripple.bands_direction='Z'
        ripple.inputs['Scale'].default_value=180.
        nt.links.new(tex.outputs['Object'],ripple.inputs['Vector'])
        bump=nt.nodes.new('ShaderNodeBump')
        bump.location=(-280,-150)
        bump.inputs['Strength'].default_value=.08
        bump.inputs['Distance'].default_value=.00024
        nt.links.new(ripple.outputs['Fac'],bump.inputs['Height'])
        nt.links.new(bump.outputs['Normal'],p.inputs['Normal'])
        mix=nt.nodes.new('ShaderNodeMixRGB')
        mix.location=(-285,160)
        color=p.inputs['Base Color'].default_value[:]
        mix.inputs[1].default_value=tuple(c*.79 for c in color[:3])+(1,)
        mix.inputs[2].default_value=color
        nt.links.new(ripple.outputs['Fac'],mix.inputs[0])
        nt.links.new(mix.outputs[0],p.inputs['Base Color'])
    for j in range(9):
        vane=b.data.objects['Intake vane %02d'%j]
        vane.data.materials[0].node_tree.nodes['Principled BSDF'].inputs['Roughness'].default_value=.43
    # Tuck the brackets below the outer skin in the stowed position.
    for obj in root.children_recursive:
        if obj.name.startswith('Spoiler | lift link'):
            obj.location.x+=.027
            obj.location.z+=.007
    # Dark rubber around the wiper pivots, independent of the old texture.
    field=body.data.attributes['Trim coverage'].data
    x,y,z=data(body.data.vertices,'co',3).T
    value=data(field,'value',1).ravel()
    wipers=(x>.51)&(x<.667)&(abs(y)<.15)&(z>.987-.135*(x-.62)-.13*y*y)
    value[wipers]=1
    field.foreach_set('value',value)
    body.data.update()
    # Slide stations along the same row to form one continuous diagonal.
    panel=b.data.objects['993 | Rear light panel'].data
    cols=431
    assert len(panel.vertices)==cols*41
    grid=data(panel.vertices,'co',3).reshape(41,cols,3)
    u=np.arange(cols)-215
    weight=np.maximum(0,1-abs(abs(u)-165)/29)
    for i,row in enumerate(grid):
        knots=u+np.sign(u)*weight*(i-20)*.36
        grid[i]=np.stack([np.interp(knots,u,v) for v in row.T],axis=1)
    panel.vertices.foreach_set('co',grid.ravel())
    panel.update()

