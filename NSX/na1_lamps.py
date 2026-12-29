"""Trim and optics for the early Japanese-market NSX. All distances in mm."""
from math import pi
import numpy as np
from na1_surface import (fascia, arch_edge, rear_lamp, lamp_plane, trim,
                         INDICATOR_Z, INDICATOR_RISE, INDICATOR_HALF_HEIGHT)


def build(body, skin, mesh, material, line, box, seam, red, black, rubber, silver, ruby):
    import bmesh
    smoke=material('Smoked reflector',(.068,.005,.009),.45,.19)
    garnet=material('Stanley red',(.26,.004,.006),.38,.16)
    corner=material('Smoked amber',(.099,.019,.004),.47,.21)
    reverse=material('Reverse lens',(.115,.095,.085),.56,.21)
    chrome=material('Brightwork',(.38,.40,.43),.92,.15)
    lens=material('Clear prismatic lens',(.31,.33,.35),.81,.18)
    charcoal=material('Lamp housing',(.012,.009,.012),.1,.34)
    cavity=material('Intake shadow',(.002,.002,.003),0,.88)
    warm=material('Turn reflector',(.31,.23,.15),.57,.22)
    for m in (garnet,corner,reverse,lens,smoke):
        bs=m.node_tree.nodes.get('Principled BSDF')
        bs.inputs['Coat Weight'].default_value=.82
        bs.inputs['Coat Roughness'].default_value=.085

    # Clear molded covers with a silvered reflector visible behind each.
    tree=lens.node_tree
    coat=tree.nodes.get('Principled BSDF')
    mix=tree.nodes.new('ShaderNodeMixShader')
    clear=tree.nodes.new('ShaderNodeBsdfTransparent')
    mix.inputs[0].default_value=.57
    tree.links.new(coat.outputs[0],mix.inputs[1])
    tree.links.new(clear.outputs[0],mix.inputs[2])
    tree.links.new(mix.outputs[0],tree.nodes.get('Material Output').inputs[0])
    reflector=material('Reflector ribs',(.24,.26,.28),.78,.24)

    def optics(view,uv,depth):
        if view!='tail':
            return skin(view,uv,depth)
        y,z=np.asarray(uv).T
        return np.column_stack((lamp_plane(y,z)+depth,y,z))

    # Use the body's trimmed boundary
    # directly to form the painted returns and shadow boxes.
    bm=bmesh.new()
    bm.from_mesh(body.data)
    groups=[([],[]) for i in range(3)]
    lip,wall=[],[]
    for edge in bm.edges:
        if not edge.is_boundary:
            continue
        loop=edge.link_loops[0]
        a,b=[np.array(v.co)*1000 for v in (loop.link_loop_next.vert,loop.vert)]
        if a[0]>3140 and abs(rear_lamp(*a[1:]))<2 and 605<a[2]<864:
            j=len(lip)
            lip.extend([a,b,*[(lamp_plane(y,z),y,z) for x,y,z in (b,a)]])
            wall.append((j,j+1,j+2,j+3))
            continue
        if a[0]>-555:
            continue
        i=np.argmin(np.abs(fascia(*a[1:])))
        p,q=groups[i]
        j=len(p)
        d=np.array([(86,79,29)[i],0,0])
        p.extend([a,b,b+d,a+d])
        q.append((j,j+1,j+2,j+3))
    bm.free()
    mesh('Recessed rear lamp shelf',lip,wall,charcoal,False)
    for p,q in groups:
        mesh('Bumper return',p,q,red)

    def panel(view,name,y,z,w,h,r,m,depth,lean=0,taper=0,ribs=0):
        # Sample a rounded projected rectangle. Sections follow the bumper
        # rather than a flat decal; narrow prism ridges catch studio light.
        cols=max(25,int(w/3),ribs*6+1)
        u,v=np.meshgrid(np.linspace(-1,1,cols),np.linspace(-1,1,25))
        dz=v*h/2
        dy=u*(w/2-r+np.sqrt(np.maximum(0,r*r-np.maximum(0,abs(dz)-h/2+r)**2))+taper*v)
        uv=np.column_stack(((y+dy).ravel(),(z+dz+lean*dy).ravel()))
        p=(optics if z>560 else skin)(view,uv,depth)
        if ribs:
            p[:,0]+=(1 if view=='tail' else -1)*(.48*np.cos(pi*ribs*u.ravel())+.85*(1-v.ravel()**2))
        q=[(j,j+1,j+1+cols,j+cols) for j in range(len(p)-cols) if j%cols<cols-1]
        if view=='nose':
            q=[f[::-1] for f in q]
        mesh(name,p,q,m)

    panel('nose','Radiator core',0,290,870,185,22,cavity,-82,taper=14)
    for z in range(224,372,12):
        seam('nose',[(-400,z),(400,z)],1.7,rubber,-73)
    box('Plate stand',(-894,0,359),(68,275,89),black)
    panel('nose','Centre blade',0,304,862,14,6,red,-10)
    seam('nose',[(-425,310),(425,310)],3,red,-8)
    for s in (-1,1):
        def front(name,y,z,w,h,r,m,d,ribs=0):
            panel('nose',name,s*y,z,w,h,r,m,d,s*.041,ribs=ribs)
        front('Brake cooling tunnel',610,291,292,122,12,cavity,-76)
        front('Fog bezel',554,289,167,106,17,charcoal,-27)
        front('Koito reflector',554,289,150,85,16,chrome,-24)
        front('Fog optic',554,289,137,73,13,lens,-12,32)
        front('Fog focal window',554,289,106,57,9,reflector,-21,17)
        # The narrow band sits entirely below the bonnet roll. The trim,
        # reflector, cover and dividers follow the exact aperture rake.
        def indicator(name,y,w,h,r,m,d,ribs=0):
            z=INDICATOR_Z+INDICATOR_RISE*(y-638)
            panel('nose',name,s*y,z,w,h,r,m,d,s*INDICATOR_RISE,ribs=ribs)
        height=2*INDICATOR_HALF_HEIGHT
        indicator('Combination seal',638,304,height+6,11,charcoal,-26)
        indicator('Combination chrome',638,284,height-6,9,chrome,-19)
        indicator('Indicator backing',638,277,height-14,7,reflector,-16,26)
        indicator('Clear indicator',638,279,height-12,8,lens,-6,51)
        for k in (559,623,696,752):
            indicator('Lens divider',k,4,height-16,1,silver,-11)
        indicator('Amber bulb',647,45,34,6,warm,-12,6)

    # Intersect radial rays with the mother skin to keep the molding
    # continuous around the entire corner rather than projecting two strips.
    from na1_surface import hull
    def wrap(x0,z,direction):
        a=np.linspace(-np.pi/2,np.pi/2,441)
        lo,hi=np.zeros_like(a),np.full_like(a,1500.)
        for _ in range(25):
            d=(lo+hi)/2
            x=x0+direction*np.cos(a)*d
            y=np.sin(a)*d
            inside=hull(x,y,z)<0
            lo=np.where(inside,d,lo)
            hi=np.where(inside,hi,d)
        return np.column_stack((x,y,np.full_like(x,z)))
    line('Black chin',wrap(-373,189,-1),13,rubber)
    line('Bumper shut',wrap(arch_edge(False,366,-1),366,-1),2.2,black)
    line('Rear bumper molding',wrap(arch_edge(True,360,1),360,1),1.9,black)
    box('Rear plate carrier',(3467,0,398),(65,352,136),black,12)

    # Clip the optical backing to the same arched perimeter as the shell.
    y,z=np.meshgrid(np.linspace(-819,819,411),np.linspace(605,866,68))
    cols=y.shape[1]
    j=np.arange(y.size-cols)
    j=j[j%cols!=cols-1]
    quads=np.stack((j,j+1,j+cols+1,j+cols),axis=1)
    uv=np.c_[y.ravel(),z.ravel()]
    # One polished, translucent cover over the recessed cells and corners.
    acrylic=material('Tail acrylic',(.073,.008,.011),0,.12)
    acrylic.diffuse_color=(.095,.012,.018,.25)
    tree=acrylic.node_tree
    mix=tree.nodes.new('ShaderNodeMixShader')
    clear=tree.nodes.new('ShaderNodeBsdfTransparent')
    clear.inputs[0].default_value=(.96,.84,.83,1)
    mix.inputs[0].default_value=.76
    tree.links.new(tree.nodes.get('Principled BSDF').outputs[0],mix.inputs[1])
    tree.links.new(clear.outputs[0],mix.inputs[2])
    tree.links.new(mix.outputs[0],tree.nodes.get('Material Output').inputs[0])
    def clipped(name,m,margin,offset,region=None):
        dist=-rear_lamp(*uv.T)-margin
        if region is not None:
            dist=np.minimum(dist,region)
        coords,faces,_=trim(uv,quads,dist)
        # Discard unused grid samples outside the actual lamp aperture.
        used,indices=np.unique([i for face in faces for i in face],return_inverse=True)
        split=np.cumsum([len(face) for face in faces])
        polygons=[indices[a:b].tolist() for a,b in zip(np.r_[0,split[:-1]],split)]
        points=optics('tail',coords[used],offset)
        mesh(name,points,polygons,m)
        if m==acrylic:
            # Return the lens edge to the seal so grazing views cannot
            # see through the opening into the back of the reflectors.
            boundary=set()
            for face in polygons:
                for a,b in zip(face,face[1:]+face[:1]):
                    if (b,a) in boundary:
                        boundary.remove((b,a))
                    else:
                        boundary.add((a,b))
            rim,rim_faces=[],[]
            for a,b in sorted(boundary):
                j=len(rim)
                rim.extend([points[b],points[a],points[a]-[16,0,0],points[b]-[16,0,0]])
                rim_faces.append((j,j+1,j+2,j+3))
            mesh('Lens edge return',rim,rim_faces,charcoal,False)
    clipped('Garnish seal',charcoal,0,1)
    clipped('Tail garnish',smoke,5,4)
    clipped('Wraparound lens',acrylic,5,17)
    # The amber corners run out to the true edge of the arched opening.
    yy,zz=uv.T
    clipped('Corner indicators',corner,11,10,
            np.minimum(abs(yy)-590,745-zz))
    upper=material('Ruby corner reflector',(.47,.004,.007),.3,.14)
    upper_bsdf=upper.node_tree.nodes.get('Principled BSDF')
    upper_bsdf.inputs['Coat Weight'].default_value=.9
    clipped('Upper stop returns',upper,10,11,np.minimum(zz-748,abs(yy)-597+.19*(zz-747)))
    for s in (-1,1):
        for height in range(756,843,9):
            ys=np.arange(590,790,2.)
            ys=ys[rear_lamp(ys,height)<-12]
            if len(ys)>1:
                line('Corner prism',optics('tail',np.c_[s*ys,np.full_like(ys,height)],11.5),.72,ruby)

    panel('tail','Centre reflector',0,690,240,94,5,smoke,10,ribs=65)
    for s in (-1,1):
        def rear(name,y,z,w,h,r,m,d,ribs=0):
            panel('tail',name,s*y,z,w,h,r,m,d,taper=0,ribs=ribs)
        rear('Reverse gasket',176,690,109,96,4,charcoal,11)
        rear('Reverse prism',176,690,100,91,3,reverse,14,31)
        for center in (290,408,526):
            rear('Stop lens',center,690,117.7,90,3,garnet,12,26)
        for height in np.arange(653,731,8):
            line('Lens flute',optics('tail',[(s*y,height) for y in range(234,582,3)],14),.38,smoke)
        # Rolled oval stainless tips around a recessed black bore.
        n=64
        rings=[(3060,54,35),(3375,54,35),(3383,52,33),(3383,48,29),(3232,48,29)]
        p=[(x,s*570+a*np.cos(t),283+b*np.sin(t)) for x,a,b in rings
           for t in np.arange(n)*2*pi/n]
        q=[(i*n+j,i*n+(j+1)%n,(i+1)*n+(j+1)%n,(i+1)*n+j)
           for i in range(4) for j in range(n)]
        mesh('Oval finisher',p[:-n],q[:3*n],chrome)
        mesh('Exhaust lining',p[-2*n:],q[:n],cavity)
        mesh('Exhaust bore',p[-n:],[tuple(range(n))],cavity)
        surround=[(x,s*570+a*np.cos(t),283+b*np.sin(t)) for x,a,b in
                  [(2990,81,55),(3280,81,55),(3280,54,35)] for t in np.arange(n)*2*pi/n]
        mesh('Heat shield',surround,q[:2*n],cavity)
    box('Lower diffuser',(3130,0,295),(405,1055,144),rubber,13)
    for z in (272,308,344):
        box('Valance slot',(3334,0,z),(9,855,23),cavity,4)
    box('Undertray',(2800,0,237),(585,966,97),black,18)
    box('Valance recess',(3190,0,286),(31,1340,142),cavity,8)
    for y in (-463,463):
        box('Diffuser strake',(3317,y,332),(135,27,114),rubber,9)


    for view,x,z in [('nose',-935,344),('tail',3504,376)]:
        # A neutral display plate reproduces the museum car's proportions.
        box('Plate carrier',(x,0,z),(18,344,174),rubber,7)
        box('Display plate',(x+(-10 if view=='nose' else 10),0,z),(6,330,164),silver,4)
        import bpy
        for label,height,dz in [('HONDA',25,52),('NSX',76,-2),('1991',24,-55)]:
            data=bpy.data.curves.new('Exhibit lettering','FONT')
            data.body=label
            data.align_x='CENTER'
            data.align_y='CENTER'
            data.size=height*.001
            data.shear=.25 if label=='NSX' else 0
            data.materials.append(black)
            ob=bpy.data.objects.new('Museum plate',data)
            bpy.context.scene.collection.objects.link(ob)
            direction=-1 if view=='nose' else 1
            ob.rotation_euler=(pi/2,0,direction*pi/2)
            ob.location=((x+14*direction)*.001,0,(z+dz)*.001)
    # Key cylinder alongside the emblem in the smoked centre panel.
    key=optics('tail',[(93+10*np.cos(t),690+10*np.sin(t))
                       for t in np.linspace(0,2*pi,49)],20)
    line('Boot cylinder',key,2.4,chrome)
    mesh('Boot lock',key[:-1],[tuple(range(48))],black,False)
    for view,z,size in [('nose',498,1.),('tail',690,1.02)]:
        def badge(vertices,r):
            uv=[(u*size,z+v*size) for u,v in vertices]
            if view=='nose':
                # Project the emblem on the inclined bonnet above the roll.
                path=skin('top',[(-800+1.32*v,-u) for u,v in vertices],1.6)
            else:
                path=optics(view,uv,20)
            line('Honda emblem',path,r*size,chrome)
        badge([(-31,18),(-28,-14),(-25,-18),(25,-18),(28,-14),(31,18),
               (26,21),(-26,21),(-31,18)],2.5)
        for s in (-1,1):
            badge([(s*17,19),(s*11,0),(s*13,-17)],3.5)
        badge([(-12,0),(12,0)],3.3)
