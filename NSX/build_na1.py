"""blender -b --factory-startup --python-exit-code 1 -P NSX/build_na1.py -- review"""
import sys
from pathlib import Path
import bpy
from mathutils import Vector
from math import pi,sin,cos
ROOT=Path(__file__).resolve().parent
sys.path.insert(0,str(ROOT))
from na1_surface import *

bpy.ops.wm.read_factory_settings(use_empty=True)
scene=bpy.context.scene
bpy.context.preferences.filepaths.save_version=0
review=Path('/tmp/blender-works/NSX')
review.mkdir(exist_ok=True,parents=True)

def material(name,c,metal=0,rough=.3):
    m=bpy.data.materials.new(name)
    m.diffuse_color=(*c,1)
    m.use_nodes=True
    bs=m.node_tree.nodes.get('Principled BSDF')
    for k,v in [('Base Color',m.diffuse_color),('Metallic',metal),('Roughness',rough)]:
        bs.inputs[k].default_value=v
    return m

red=material('Formula Red',(.68,.012,.009),.26,.2)
paint=red.node_tree.nodes.get('Principled BSDF')
paint.inputs['Metallic'].default_value=0
paint.inputs['Coat Weight'].default_value=1
paint.inputs['Coat Roughness'].default_value=.072
black=material('Trim',(.009,.011,.015),.25)
tint=material('Smoked glazing',(.02,.032,.044),.58,.11)
rubber=material('Tyres',(.019,.019,.021),0,.63)
silver=material('Alloy',(.57,.6,.64),.7)
lamp=material('Lens',(.75,.8,.84),.44,.15)
ruby=material('Garnet',(.26,.001,.004),.45,.16)
amber=material('Amber',(.98,.23,.009),.2)

def mesh(name,p,faces,m,smooth=True):
    data=bpy.data.meshes.new(name)
    data.from_pydata((np.asarray(p)*.001).tolist(),[],faces)
    data.materials.append(m)
    data.update()
    if smooth:
        data.polygons.foreach_set('use_smooth',np.ones(len(faces),bool))
    ob=bpy.data.objects.new(name,data)
    scene.collection.objects.link(ob)
    return ob

def shell(name,f,bounds,cut,m,m2=None):
    p,q=surface(f,bounds,8 if 'draft' in sys.argv else 5)
    p,a,b=trim(p,q,cut(*p.T),m2 is not None)
    p=project(f,p,3)
    ob=mesh(name,p,a+b,m)
    if b:
        ob.data.materials.append(m2)
        ob.data.polygons.foreach_set('material_index',np.r_[np.zeros(len(a)),np.ones(len(b))].astype('i'))
    ob.data.validate(verbose=False)
    import bmesh
    bm=bmesh.new()
    bm.from_mesh(ob.data)
    bmesh.ops.delete(bm,geom=[v for v in bm.verts if not v.link_faces],context='VERTS')
    bm.to_mesh(ob.data)
    bm.free()
    return ob

body=shell('01 Monocoque',hull,[(-1000,3600),(-950,950),(105,950)],openings,red)
cab=shell('02 Greenhouse',canopy,[(-180,3090),(-900,900),(650,1240)],glass,tint,black)
# DETAILS
def line(name,p,r,m):
    data=bpy.data.curves.new(name,'CURVE')
    data.dimensions='3D'
    data.bevel_depth=r*.001
    data.bevel_resolution=2
    sp=data.splines.new('POLY')
    sp.points.add(len(p)-1)
    sp.points.foreach_set('co',np.column_stack((np.array(p)*.001,np.ones(len(p)))).astype('f').ravel())
    data.materials.append(m)
    ob=bpy.data.objects.new(name,data)
    scene.collection.objects.link(ob)

def ball(name,pos,size,m):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=48,ring_count=24,location=Vector(pos)*.001)
    ob=bpy.context.object
    ob.name=name
    ob.scale=Vector(size)*.001
    ob.data.materials.append(m)
    for poly in ob.data.polygons:
        poly.use_smooth=True
    return ob

def box(name,pos,dims,m,r=4):
    bpy.ops.mesh.primitive_cube_add(size=1,location=Vector(pos)*.001)
    ob=bpy.context.object
    ob.name=name
    ob.data.transform(__import__('mathutils').Matrix.Diagonal((*[d*.001 for d in dims],1)))
    ob.data.materials.append(m)
    mod=ob.modifiers.new('Edge roll','BEVEL')
    mod.width=r*.001
    mod.segments=8
    return ob

def lathe(name,x,s,y,z,profile,m,n=96):
    p=[(x+r*cos(t),s*(y+d),z+r*sin(t)) for d,r in profile for t in np.arange(n)*2*pi/n]
    faces=[]
    for i in range(len(profile)):
        for j in range(n):
            q=[a*n+b for a,b in [(i,j),(i,(j+1)%n),((i+1)%len(profile),(j+1)%n),((i+1)%len(profile),j)]]
            faces.append(q[::-s])
    return mesh(name,p,faces,m)

def wheel(x,s,y,r,w,h):
    # Profile ordered from the inner bead out over the tread.
    prof=[(-w+9,h),(-w,h+34),(-w,r-42),(-w+8,r-14),(-w+20,r-3)]
    prof+= [(d+u,R) for d in (-48,-16,16,48) for u,R in [(-4,r),(-3,r-5),(3,r-5),(4,r)]]
    prof += [(w-20,r-3),(w-8,r-14),(w,r-42),(w,h+34),(w-9,h)]
    lathe('Radial',x,s,y,r,prof,rubber)
    lathe('Bead',x,s,y,r,[(w-7,h),(w-4,h+10),(w-2,h+9),(w-3,h)],rubber)
    for radius in (h+20,h+26,r-46,r-40):
        lathe('Sidewall molding',x,s,y,r,[(w-6,radius-2),(w+.6,radius),(w-6,radius+2)],rubber)
    for k in range(40):
        t=k*2*pi/40
        a=t+.075
        line('Shoulder groove',[(x+(r-16)*cos(t),s*(y+w-10),r+(r-16)*sin(t)),
                                (x+(r-3)*cos(a),s*(y+w-21),r+(r-3)*sin(a))],1.3,black)
    lathe('Rim' ,x,s,y,r,[(-w,h-12),(-w,h+4),(w-4,h+4),(w,h),(w,h-9),(w-6,h-14),(w-12,h-12)],silver)
    lathe('Wheel barrel',x,s,y,r,[(-w,2),(-w,h-2),(-w+12,h-2),(-w+12,2)],rubber)
    lathe('Rotor',x,s,y,r,[(8,2),(8,h-34),(25,h-34),(25,2)],black)
    lathe('Hub',x,s,y,r,[(30,1),(30,84),(w-8,82),(w+1,72),(w+3,1)],silver)
    # Five flared cast spokes with rounded transitions into the rim.
    for i in range(5):
        t=2*pi*i/5+pi/2
        section=[(55,43),(70,54),(85,53),(106,45),(126,39),
                 (144,38),(157,41),(168,49),(178,60),(186,65)]
        verts=[]
        for u,b in section:
            d=(u-55)/131
            for a in np.arange(32)*pi/16:
                def rounded(f):
                    return np.sign(f)*abs(f)**.43
                v=b*rounded(cos(a))
                radial=u*h/196
                axial=w-20-6*d+21*rounded(sin(a))
                verts.append((x+radial*cos(t)-v*sin(t),s*(y+axial),r+radial*sin(t)+v*cos(t)))
        faces=[(i*32+j,i*32+(j+1)%32,(i+1)*32+(j+1)%32,(i+1)*32+j)[::-s]
               for i in range(len(section)-1) for j in range(32)]
        mesh('Cast spoke',verts,faces,silver)
        t+=pi/5
        for d,rad,mat in [(0,15,black),(2,9,silver)]:
            ball('Lug',(x+56*cos(t),s*(y+w+1+d),r+56*sin(t)),(rad,4,rad),mat)
    lathe('Hub seal',x,s,y,r,[(w,29),(w+5,34),(w+7,31)],black)
    ball('Cap',(x,s*(y+w+5),r),(32,4,32),silver)
    for start,text in [(.98,'S P O R T'),(4.24,'R A D I A L')]:
        for j,ch in enumerate(text):
            if ch==' ':
                continue
            a=start+j*.068
            data=bpy.data.curves.new('Sidewall type','FONT')
            data.body=ch
            data.align_x=data.align_y='CENTER'
            data.size=.022
            data.extrude=.00045
            data.materials.append(rubber)
            ob=bpy.data.objects.new('Raised lettering',data)
            scene.collection.objects.link(ob)
            radius=(r+h)/2
            ob.location=Vector((x+radius*cos(a),s*(y+w),r+radius*sin(a)))*.001
            from mathutils import Matrix
            ob.rotation_euler=Matrix(((-s*sin(a),cos(a),0),(0,0,s),(s*cos(a),sin(a),0))).to_euler()
    for x0 in [-11,11]:
        line('H',[(x+x0,s*(y+w+10),r+z) for z in (-14,14)],2,black)
    line('H',[(x-11,s*(y+w+10),r),(x+11,s*(y+w+10),r)],2,black)


# Return the actual trimmed lip into the wheel house.
def wells():
    import bmesh
    bm=bmesh.new()
    bm.from_mesh(body.data)
    for s in (-1,1):
        for axle,r in [(0,316),(2530,325)]:
            points=[]
            faces=[]
            for e in bm.edges:
                if not e.is_boundary:
                    continue
                loop=e.link_loops[0]
                a,b=[v.co*1000 for v in (loop.link_loop_next.vert,loop.vert)]
                if abs(a.x-axle)>400 or s*a.y<501 or s*b.y<501:
                    continue
                j=len(points)
                if max(a.z,b.z)<196:
                    continue
                points.extend([a,b,(b.x,s*500,b.z),(a.x,s*500,a.z)])
                faces.append((j,j+1,j+2,j+3))
            mesh('Arch return',points,faces,black,False)
        points=[]
        faces=[]
        lip_faces=[]
        def throat(v,t):
            # Turn the painted leading wall into the duct, ending behind
            # the quarter panel. Shared edge vertices come from the cut.
            lead=ramp((1980-v.x-.14*(v.z-539))/108)
            sweep=34+lead*(54+55*ramp((658-v.z)/138))
            return (v.x+sweep*t,s*(s*v.y-(s*v.y-760)*t*t),v.z)
        for e in bm.edges:
            if not e.is_boundary:
                continue
            loop=e.link_loops[0]
            a,b=[v.co*1000 for v in (loop.link_loop_next.vert,loop.vert)]
            if not (1710<a.x<2070 and s*a.y>796 and 417<a.z<668):
                continue
            j=len(points)
            for t in np.linspace(0,1,13):
                points.extend([throat(a,t),throat(b,t)])
            for i in range(12):
                k=j+2*i
                faces.append((k,k+1,k+3,k+2))
                lip_faces.append(i<6 and a.x+.08*(a.z-539)<1924)
        shadow=material('Duct lining',(.002,.001,.001),0,.95)
        lining=mesh('Duct return',points,faces,shadow,False)
        lining.data.materials.append(red)
        lining.data.polygons.foreach_set('material_index',np.array(lip_faces,dtype='i'))
        box('Side duct',(1980,s*749,539),(335,22,245),shadow)
    bm.free()
wells()
def arch_backs():
    # A circular inboard wall follows the arch instead of projecting a box
    # into the underside of the sloping headlamp lids.
    for x,z,r in [(0,300,374),(2530,314,384)]:
        for side in (-1,1):
            outline=[(x+r*cos(a),side*500,z+r*sin(a)) for a in np.linspace(0,pi,129)]
            outline.extend([(x-r,side*500,176),(x+r,side*500,176)])
            mesh('Wheel housing',outline,[tuple(range(len(outline)))[::-side]],black,False)
arch_backs()

# Project planar trim paths onto the unmodified skin along a specified axis.
def skin(view,uv,lift=0):
    i,start,sign={'top':(2,890,1),'nose':(0,-940,-1),'tail':(0,3500,1),
                  1:(1,910,1),-1:(1,-910,-1)}[view]
    p=np.insert(np.array(uv,float),i,start,axis=1)
    d=np.eye(3)[i]*.05
    for _ in range(10):
        p[:,i]-=hull(*p.T)*.1/(hull(*(p+d).T)-hull(*(p-d).T))
    if np.max(abs(hull(*p.T)))>.01:
        raise ValueError((view,uv[0],p[np.argmax(abs(hull(*p.T)))]))
    p[:,i]+=lift*sign
    return p

def seam(view,points,r=2,m=black,lift=0):
    uv=np.concatenate([np.linspace(a,b,max(3,int(np.linalg.norm(np.subtract(a,b))/4)),endpoint=False)
                       for a,b in zip(points,points[1:])]+[points[-1:]])
    line('Shut line',skin(view,uv,lift),r,m)

def door_line(s):
    # Intersect the upper ends with the actual canopy footprint.
    def sill(x):
        lo,hi=500.,815.
        for _ in range(24):
            y=(lo+hi)*.5
            if canopy(x,y,deck(x,y))<0:
                lo=y
            else:
                hi=y
        return (x,s*lo,deck(x,lo))
    guide=[sill(480),(477,s*830,746),(468,s*882,716)]
    guide.extend(skin(s,[(449,667),(419,565),(414,472),(434,351),(469,252),
                         (492,222),(526,220),(673,220),(1408,220),(1522,220),
                         (1576,233),(1638,310),(1710,425),(1761,537),
                         (1788,674),(1782,772)]))
    guide.extend([(1776,s*844,795),sill(1783)])
    path=rail(guide)
    # Restrict the correction to each transverse section. X stays a single
    # smooth spline even where the door crosses the scoop and shoulder.
    for _ in range(6):
        g=gradient(hull,path)
        g[:,0]=0
        path-=g*(hull(*path.T)/(g*g).sum(1))[:,None]
    length=np.r_[0,np.cumsum(np.linalg.norm(np.diff(path,axis=0),axis=1))]
    arc=np.linspace(0,length[-1],int(length[-1]/1.7))
    path=np.column_stack([np.interp(arc,length,c) for c in path.T])
    line('Door reveal',project(hull,path),1.85,black)


def bumper_joint(s):
    # Run from the bumper molding to the actual aperture, across the corner.
    a=skin(s,[(3260,360),(3264,469),(3270,553),(3277,621),(3288,643)])
    z=649
    lo,hi=760.,840.
    for _ in range(25):
        mid=(lo+hi)*.5
        if rear_lamp(mid,z)>0:
            hi=mid
        else:
            lo=mid
    y=s*lo
    b=skin('tail',[(y,z)])[0]
    path=rail([*a,(b[0]-29,y+s*18,649),(b[0]-12,y+s*9,649),b])
    line('Quarter to bumper',project(hull,path,5),1.85,black)


def side_repeater(s):
    # Small rectangular lens and gasket, projected onto the front fender.
    def housing(name,sections,finish):
        rings=[]
        for width,height,r,depth in sections:
            outline=[]
            for i,(u,v) in enumerate(((1,1),(-1,1),(-1,-1),(1,-1))):
                for t in np.linspace(i*pi/2,(i+1)*pi/2,9):
                    outline.append((338+u*(width/2-r)+r*cos(t),
                                    615+v*(height/2-r)+r*sin(t)))
            rings.append(skin(s,outline,depth))
        n=len(outline)
        faces=[]
        for j in range(len(rings)-1):
            for i in range(n):
                a,b=j*n+i,j*n+(i+1)%n
                faces.append((a,b,b+n,a+n)[::-s])
        start=(len(rings)-1)*n
        # A narrow rear rim remains visible around the amber centre.
        faces.append(tuple(range(start,start+n))[::-s])
        mesh(name,np.vstack(rings),faces,finish,False)
    housing('Repeater gasket',[(66,36,6,-2),(66,36,6,3),(63,33,5,5)],rubber)
    housing('Repeater lens',[(60,30,4,4),(60,30,4,9),(56,26,3,11)],amber)
    for x in range(314,363,4):
        line('Repeater prism',skin(s,[(x,605),(x,625)],11.1),.42,amber)


pods=bpy.data.collections.new('Raised lamps')
scene.collection.children.link(pods)
optic_glass=material('Headlamp glass',(.85,.91,.95),0,.08)
optic_glass.node_tree.nodes.get('Principled BSDF').inputs['Transmission Weight'].default_value=1
for s in [-1,1]:
    wheel(0,s,755,316,102,196)
    wheel(2530,s,765,325,112,208)
    door_line(s)
    bumper_joint(s)
    seam(s,[(arch_edge(False,341,1),341),(arch_edge(True,347,-1),347)],2.1)
    seam(s,[(373,196),(2147,196)],3)
    ball('Lock bezel',skin(s,[(1689,756)])[0],(14,6,14),silver)
    ball('Key slot',skin(s,[(1689,756)],6)[0],(6,1.4,2),black)

    # Flush pull at the foot of the door pillar, projected onto the shell.
    def post(x,z):
        return project(canopy,np.array([x,s*(777-.542*(z-763)-.000056*(x-1330)**2),z]).T)
    t=np.linspace(0,2*pi,81)
    z=870+36*np.sign(np.sin(t))*abs(np.sin(t))**.43
    x=1781-.47*(z-855)+42*np.sign(np.cos(t))*abs(np.cos(t))**.43
    rim=post(x,z)
    rim[:,1]+=s*3
    line('Pull surround',rim,4,rubber)
    mesh('Pull pocket',rim,[tuple(range(80))],black)
    z=np.linspace(839,901,30)
    grip=post(1811-.47*(z-855),z)
    grip[:,1]+=s*10
    line('Door pull',grip,9,rubber)
    side_repeater(s)
    foot=skin('top',[(555,s*775)])[0]
    ball('Mirror gasket',foot,(48,31,10),rubber)
    line('Mirror stalk',rail([foot,(555,s*777,790),(544,s*807,812),(528,s*871,818)]),21,red)
    housing=ball('Mirror',(528,s*878,832),(75,99,59),red)
    for vert in housing.data.vertices:
        a,b,c=vert.co
        profile=lambda u: np.sign(u)*abs(u)**.73
        vert.co=(min(.81,profile(a)),profile(b),profile(c)+.1*s*b)
    glass_ob=ball('Mirror glass',(589,s*879,833),(4,71,40),black)
    for vert in glass_ob.data.vertices:
        a,b,c=vert.co
        vert.co=(a,profile(b),profile(c)+.1*s*b)
    # Single continuous lower molding. No extra diagonal stroke at the sill.
    seam(s,[(arch_edge(False,349,1),349),(arch_edge(True,355,-1),355)],3.0,red,1)
    # Both states use the same projected perimeter on the bonnet.
    u,v=np.meshgrid(np.linspace(0,1,43),np.linspace(0,1,39))
    uv=lid_plan(u,v,s)
    outline=np.vstack([uv[0],uv[1:,-1],uv[-1,-2::-1],uv[-2::-1,0]])
    line('Closed lamp perimeter',skin('top',outline),2.0,black)
    before_lids=set(scene.objects)
    lid=skin('top',uv.reshape(-1,2),1)
    # Rotate about the actual rear edge, including its plan sweep and rake.
    pivot=lid[-33].copy()
    axis=s*(lid[-11]-pivot)
    axis/=np.linalg.norm(axis)
    theta=.420
    offset=lid-pivot
    lid=pivot+cos(theta)*offset+sin(theta)*np.cross(axis,offset)+(1-cos(theta))*np.outer(offset@axis,axis)
    faces=[(i,i+43,i+44,i+1)[::s] for i in range(len(lid)-43) if i%43!=42]
    cover=mesh('Raised headlight lid',lid,faces,red)
    cover.modifiers.new('Folded rim','SOLIDIFY').thickness=.005
    for row in [lid[::43],lid[42::43],lid[:43]]:
        foot=skin('top',row[:,:2],-4)
        skirt=np.vstack([row,foot])
        mesh('Retractor housing',skirt,[(i,i+1,i+1+len(row),i+len(row))
             for i in range(len(row)-1)],black)
    for cy in (518,626):
        # Concentric retaining ring, reflector, filament and ribbed cover.
        edge=lid[np.argmin(abs(lid[:43,1]-s*cy)),0]-16
        def optic(name,profile,finish):
            n=72
            p=[(edge+dx,s*cy+r*cos(a),681+r*sin(a)) for dx,r in profile
               for a in np.arange(n)*2*pi/n]
            mesh(name,p,[(i*n+j,(i+1)*n+j,(i+1)*n+(j+1)%n,i*n+(j+1)%n)
                         for i in range(len(profile)-1) for j in range(n)],finish)
        optic('Headlamp mount',[(55,53),(-5,53),(-8,51),(-7,46)],rubber)
        optic('Retainer',[(-7,51),(-9,50),(-10,48),(-9,46)],silver)
        optic('Parabola',[(-8,46),(1,39),(3,28),(4,15),(4,.4)],bpy.data.materials['Alloy'])
        optic('Fluted cover',[(-9,46),(-11,37),(-13,24),(-14,.3)],optic_glass)
        for dy in range(-40,41,5):
            h=(45**2-dy**2)**.5
            line('Glass rib',[(edge-14+.0024*(dy**2+dz**2),s*cy+dy,681+dz)
                              for dz in np.linspace(-h,h,12)],.66,optic_glass)
        ball('Halogen capsule',(edge-3,s*cy,681),(7,10,10),lamp)
    for part in set(scene.objects)-before_lids:
        pods.objects.link(part)
        scene.collection.objects.unlink(part)
    # Terminate bonnet at the windscreen footprint.
    lo,hi=0.,500.
    for _ in range(24):
        x=(lo+hi)/2
        if canopy(x,600,deck(x,600))<0:
            hi=x
        else:
            lo=x
    seam('top',[(uv[-1,6,0],uv[-1,6,1]),(hi,s*600)],2.3)
    wing=rail([*skin('top',[tuple(uv[7,-1]),(-548,s*776),(-505,s*813)]),
               *skin(s,[(-496,596),(-450,496),(-409,398),(-392,302),(-373,225)])])
    line('Front bumper return',project(hull,wing,6),2,black)

    if s==-1:
        uv=[(2140+94*np.sign(cos(a))*abs(cos(a))**.68,
             735+63*np.sign(sin(a))*abs(sin(a))**.68) for a in np.linspace(0,2*pi,73)]
        line('Fuel door',skin(s,uv),2,black)
pods.hide_viewport=True
pods.hide_render=True
seam('top',[(-622,-450),(-635,0),(-622,450)],2.3)
# Hatch, corner radii and shoulders now share the full implicit hull.
for s in (-1,1):
    rim=rail([(2810,s*561),(3170,s*561),(3214,s*552),(3227,s*520),(3227,0)])
    line('Hatch seal',project(hull,np.c_[rim,hatch_height(*rim.T)],5),2,black)
import na1_lamps
na1_lamps.build(body, skin, mesh, material, line, box, seam, red, black, rubber, silver, ruby)

def spoiler():
    # Continuous swept aerofoil rolls down into the rear deck.
    p=[]
    n=64
    for t in np.linspace(-1,1,181):
        y=721*t-54*t**11
        z=884-14*t*t-100*t**16
        slope=np.arctan2(-28*t-1600*t**15,721-594*t**10)
        for a in np.arange(n)*2*pi/n:
            h=(18+21*t**8)*sin(a)
            p.append((3273-18*t**4-106*t**10-70*t**16+(122+9*t**8-47*t**22)*cos(a),
                      y-h*sin(slope),z+h*cos(slope)))
    mesh('Integral wing',p,[(i*n+j,(i+1)*n+j,(i+1)*n+(j+1)%n,i*n+(j+1)%n)
                             for i in range(180) for j in range(n)],red)
spoiler()
line('Stop strip',[(3394-19*t**4,721*t-54*t**11,884-14*t*t)
                   for t in np.linspace(-.54,.54,99)],6,ruby)
def window_seals():
    import bmesh
    bm=bmesh.new()
    bm.from_mesh(cab.data)
    # Trace the exact shared edges between painted frame and glazing.
    graph={}
    for e in bm.edges:
        if len(e.link_faces)==2 and e.link_faces[0].material_index!=e.link_faces[1].material_index:
            a,b=e.verts
            graph.setdefault(a,set()).add(b)
            graph.setdefault(b,set()).add(a)
    while graph:
        v=next(iter(graph))
        path=[v.co*1000]
        while v in graph:
            w=graph[v].pop()
            if not graph[v]:
                del graph[v]
            graph[w].remove(v)
            if not graph[w]:
                del graph[w]
            path.append(w.co*1000)
            v=w
        line('Glass seal',path,2.6,black)
    bm.free()
window_seals()


def hatch_joint():
    # Intersect an inclined cutting plane with the full curved canopy.
    # Trim at the red shoulder, keeping a single seam across both pillars.
    def section(y):
        lo,hi=np.full_like(y,720.),np.full_like(y,1210.)
        for _ in range(28):
            z=(lo+hi)/2
            x=1940-.79*(z-835)
            inside=canopy(x,y,z)<0
            lo,hi=np.where(inside,z,lo),np.where(inside,hi,z)
        return np.stack((x,y,z),axis=-1)
    lo,hi=650.,760.
    for _ in range(24):
        y=(lo+hi)/2
        if hull(*section(np.array(y)))>0:
            lo=y
        else:
            hi=y
    path=section(np.linspace(-lo,lo,901))
    assert np.max(abs(canopy(*path.T)))<.001
    line('Rear hatch joint',path,2.4,rubber)


hatch_joint()
def cabin_detail():
    # Keep the structural skin under the canopy as a dark parcel shelf.
    data=body.data
    data.materials.append(black)
    centres=np.empty(len(data.polygons)*3,dtype='f')
    data.polygons.foreach_get('center',centres)
    x,y,z=centres.reshape(-1,3).T*1000
    data.polygons.foreach_set('material_index',((canopy(x,y,z)<-1)&(z>718)).astype('i'))
    leather=material('Charcoal leather',(.032,.032,.034),0,.56)
    for side in (-1,1):
        y=side*361
        seat=box('Seat back',(1390,y,820),(148,423,326),leather,64)
        seat.rotation_euler.y=.19
        box('Head restraint',(1447,y,1000),(136,240,163),leather,55)
        for a in (-1,1):
            ball('Bolster',(1349,y+a*168,887),(91,70,117),black)
    box('Dash pad',(659,0,793),(393,1260,81),rubber,38)
    ball('Instrument hood',(721,349,819),(175,215,73),rubber)
    box('Steering hub',(897,350,822),(83,186,98),leather,29)
    for side in (-1,1):
        line('Wheel spoke',[(898,350,829),(901,350+side*150,842)],20,rubber)
        box('Defroster vent',(504,side*327,834),(46,298,4),black,2)
    box('Rear bulkhead',(1772,0,845),(91,1190,111),black,24)
    line('Partition seal',[(1781,y,898-.000038*y*y) for y in np.linspace(-584,584,61)],7,rubber)
    # Keep the inclined partition inside the trimmed roof on every section.
    u=np.linspace(-1,1,101)
    lo,hi=np.full_like(u,890.),np.full_like(u,1175.)
    def partition(z):
        return np.c_[1781-.17*(z-887),u*(570-.23*(z-887)),z]
    for _ in range(24):
        z=(lo+hi)/2
        inside=canopy(*partition(z).T)<-6
        lo,hi=np.where(inside,z,lo),np.where(inside,hi,z)
    n=len(u)
    mesh('Cabin partition',np.vstack((partition(np.full_like(u,887.)),partition(lo))),
         [(i,i+1,n+i+1,n+i) for i in range(n-1)],tint,False)
    line('Steering rim',[(897+48*np.sin(t),350+155*np.cos(t),813+144*np.sin(t))
                         for t in np.linspace(0,2*pi,73)],16,rubber)
    for side in (-1,1):
        def windshield(u,z):
            y=side*(56+u*484)
            x=80+(z-724+.000223*y*y)/.533
            for _ in range(6):
                x+=canopy(x,y,z)/.54
            return np.column_stack((x-3,y,z))
        u=np.linspace(0,1,90)
        blade=windshield(u,794+11*u)
        line('Wiper blade',blade,4.2,rubber)
        u=np.linspace(0,1,30)
        line('Wiper arm',windshield(.81-.31*u,776+23.5*u),5,black)
    line('Mirror foot',[(879,0,1094),(889,0,1030)],13,black)
    box('Interior mirror',(900,0,1030),(39,249,63),rubber,16)
    # A thin sheet reflects from both faces while the transmitted ray
    # travels straight through. Avoid solid-volume refraction on open panes.
    tint.diffuse_color=(.19,.28,.31,.24)
    tint.surface_render_method='BLENDED'
    tree=tint.node_tree
    tree.nodes.clear()
    node=tree.nodes.new
    link=tree.links.new
    clear=node('ShaderNodeBsdfTransparent')
    clear.inputs[0].default_value=(.86,.95,.96,1)
    gloss=node('ShaderNodeBsdfAnisotropic')
    gloss.inputs['Roughness'].default_value=.046
    # Use the same air/glass reflectance from either side of a single sheet.
    geo=node('ShaderNodeNewGeometry')
    angle=node('ShaderNodeVectorMath')
    angle.operation='DOT_PRODUCT'
    link(geo.outputs['Incoming'],angle.inputs[0])
    link(geo.outputs['Normal'],angle.inputs[1])
    grazing=node('ShaderNodeMath')
    grazing.operation='SUBTRACT'
    grazing.inputs[0].default_value=1
    grazing.use_clamp=True
    link(angle.outputs['Value'],grazing.inputs[1])
    fresnel=node('ShaderNodeMath')
    fresnel.operation='POWER'
    link(grazing.outputs[0],fresnel.inputs[0])
    fresnel.inputs[1].default_value=5
    # Approximate the two interfaces of the laminated sheet at grazing angles.
    weight=node('ShaderNodeMath')
    weight.operation='MULTIPLY_ADD'
    weight.inputs[1].default_value=.946
    weight.inputs[2].default_value=.054
    link(fresnel.outputs[0],weight.inputs[0])
    mix=node('ShaderNodeMixShader')
    link(weight.outputs[0],mix.inputs[0])
    link(clear.outputs[0],mix.inputs[1])
    link(gloss.outputs[0],mix.inputs[2])
    link(mix.outputs[0],node('ShaderNodeOutputMaterial').inputs[0])
    box('Engine cover',(2150,0,810),(760,1010,30),rubber,14)
    for side in (-1,1):
        box('Hatch liner',(2120,side*515,817),(700,48,34),rubber,14)
    for x in range(1930,2500,35):
        box('Cover grille',(x,0,828),(15,710,7),black,3)

cabin_detail()

def camera(name,pos,scale,target=(1.27,0,.59)):
    data=bpy.data.cameras.new(name)
    data.type='ORTHO'
    data.ortho_scale=scale
    ob=bpy.data.objects.new(name,data)
    scene.collection.objects.link(ob)
    ob.location=pos
    ob.rotation_euler=(Vector(target)-ob.location).to_track_quat('-Z','Y').to_euler()
    return ob

cams=[camera('Front',(-5,-6.9,2.25),5.28),camera('Side',(1.28,-8,.88),5.18),
      camera('Rear',(7,-6,2.68),5.24),camera('Above',(-3,-4,8),6.95)]
scene.camera=cams[0]
scene.render.engine='CYCLES'
scene.render.resolution_x=1440
scene.render.resolution_y=720
scene.render.resolution_percentage=65 if 'draft' in sys.argv else 100
sh=scene.display.shading
sh.light='MATCAP'
sh.studio_light='basic_side.exr'
sh.color_type='MATERIAL'
sh.background_type='WORLD'
scene.world=bpy.data.worlds.new('Slate')
scene.world.color=(.13,.15,.18)
scene.cycles.samples=32
scene.cycles.use_denoising=True
scene.world.use_nodes=True
world=scene.world.node_tree
env=world.nodes.new('ShaderNodeTexEnvironment')
env.image=bpy.data.images.load(next(light.path for light in bpy.context.preferences.studio_lights if light.name=='studio.exr'))
env.image.pack()
world.links.new(env.outputs[0],world.nodes.get('Background').inputs[0])
scene.view_settings.view_transform='Standard'
for area in bpy.context.screen.areas:
    if area.type=='VIEW_3D':
        space=area.spaces.active
        space.overlay.show_overlays=False
        space.region_3d.view_rotation=cams[0].rotation_euler.to_quaternion()
        space.region_3d.view_location=(1.27,0,.59)
        space.region_3d.view_distance=6
        space.shading.light='MATCAP'
        space.shading.studio_light=sh.studio_light
        space.shading.color_type='MATERIAL'
        space.shading.type='MATERIAL'
        space.shading.studio_light='studio.exr'
(ROOT/'out').mkdir(exist_ok=True)
bpy.ops.wm.save_as_mainfile(filepath=str(ROOT/'out/na1.blend'),compress=True)
if 'review' in sys.argv:
    cams.append(camera('Sail',(3.2,-4.1,1.65),1.7,target=(2.04,-.48,.945)))
    cams.append(camera('UpperDoor',(1.01,-4,1.34),2.04,target=(1.08,-.76,.78)))
    cams.append(camera('FrontCorner',(-3.25,-2.2,1.19),1.48,target=(-.70,-.47,.48)))
    cams.append(camera('Lids',(-.50,0,4.5),2.04,target=(-.50,0,0)))
    cams.append(camera('QuarterSweep',(5.6,5.8,1.84),3.06,target=(2.24,.59,.68)))
    cams.append(camera('LampCorner',(5.12,2.09,1.02),1.22,target=(3.23,.60,.685)))
    scene.render.engine='BLENDER_WORKBENCH'
    for mode,studio in [('paint','basic_side'),('metal','fullmetal')]:
        sh.studio_light=studio+'.exr'
        sh.color_type='MATERIAL' if mode=='paint' else 'SINGLE'
        sh.single_color=(.85,)*3 if mode=='zebra' else (.29,)*3
        for cam in cams:
            scene.camera=cam
            scene.render.filepath=str(review/(mode+'-'+cam.name+'.png'))
            bpy.ops.render.render(write_still=True)

    # Actual reflected parallel bands. No normal map or environment texture.
    scene.render.engine='CYCLES'
    scene.cycles.samples=8 if 'draft' in sys.argv else 20
    scene.cycles.use_denoising=False
    scene.render.film_transparent=False
    scene.world=bpy.data.worlds.new("Inspection")
    scene.world.color=(.18,)*3
    stripes=material('Reflection test',(1,1,1))
    tree=stripes.node_tree
    def node(kind):
        return tree.nodes.new('ShaderNode'+kind)
    def connect(a,b):
        tree.links.new(a,b)
    dot=node('VectorMath')
    dot.operation='DOT_PRODUCT'
    dot.inputs[1].default_value=(.14,.18,1)
    connect(node('TexCoord').outputs['Reflection'],dot.inputs[0])
    out=dot.outputs['Value']
    for op,value in [('MULTIPLY',22),('SINE',0),('GREATER_THAN',0)]:
        n=node('Math')
        n.operation=op
        n.inputs[1].default_value=value
        connect(out,n.inputs[0])
        out=n.outputs[0]
    em=node('Emission')
    connect(out,em.inputs[0])
    connect(em.outputs[0],tree.nodes.get('Material Output').inputs[0])
    for ob in scene.objects:
        if ob.type in {'MESH','CURVE','FONT'}:
            if ob in (body,cab) or ob.name in ('Wraparound lens','Clear indicator','Clear indicator.001'):
                for slot in ob.material_slots:
                    slot.material=stripes
            elif ob.type!='CURVE' or not ob.name.startswith(('Shut line','Door reveal','Quarter to bumper','Front bumper return')):
                ob.hide_render=True
    for cam in cams:
        scene.camera=cam
        scene.render.filepath=str(review/('zebra-'+cam.name+'.png'))
        bpy.ops.render.render(write_still=True)
