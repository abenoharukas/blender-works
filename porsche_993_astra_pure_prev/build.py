"""993 exterior study. Metres, nose +X, axle centres measured from blueprint."""
import bpy as b
import bmesh
from math import sin, cos, pi, exp
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from pathlib import Path

out = Path(__file__).resolve().parent / 'out'
out = out / 'fitted'
out.mkdir(parents=True,exist_ok=True)
b.ops.wm.read_factory_settings(use_empty=True)
sc = b.context.scene
sc.unit_settings.system = 'METRIC'

def mat(name, rgb, metal=0, rough=.3):
    m = b.data.materials.new(name)
    m.use_nodes = True
    p = m.node_tree.nodes.get('Principled BSDF').inputs
    m.diffuse_color = p['Base Color'].default_value = (*rgb,1)
    p['Metallic'].default_value = metal
    p['Roughness'].default_value = rough
    return m

blue = mat('Midnight blue',(.022,.094,.24),.55,.25)
blue.node_tree.nodes.get('Principled BSDF').inputs['Coat Weight'].default_value = .5
black = mat('Gaskets',(.006,.008,.011),0,.45)
glass = mat('Smoked glazing',(.009,.021,.032),.32,.12)
rubber = mat('Rubber',(.018,.019,.022),0,.62)
alloy = mat('Alloy',(.59,.62,.66),.78,.22)
steel = mat('Rotor',(.15,.16,.18),.7,.4)
red = mat('Ruby',(.6,.009,.012),.3,.17)
amber = mat('Amber',(1,.21,.008),.25,.2)
lens = mat('Optics',(.72,.8,.87),.35,.14)
gold = mat('Enamel',(.9,.47,.05),.6)

def finish(name,m,bevel=0):
    o = b.context.object
    o.name = 'GEO-'+name
    o.data.materials.append(m)
    if bevel:
        mod = o.modifiers.new('Edge radius','BEVEL')
        mod.width,mod.segments = bevel,5
        mod.harden_normals = True
    else:
        for f in o.data.polygons:
            f.use_smooth = True
    return o

def box(n,p,d,m,r=.01,rot=(0,0,0)):
    b.ops.mesh.primitive_cube_add(size=1,location=p)
    o=b.context.object
    o.dimensions=d
    b.ops.object.transform_apply(location=False,rotation=False,scale=True)
    o.rotation_euler=rot
    return finish(n,m,r)

def oval(n,p,d,m,a=0):
    b.ops.mesh.primitive_uv_sphere_add(segments=48,ring_count=24,location=p)
    o=finish(n,m)
    o.scale=d
    o.rotation_euler.y=a
    return o

def disc(n,p,r,w,m,bevel=.004):
    b.ops.mesh.primitive_cylinder_add(vertices=96,radius=r,depth=w,location=p,rotation=(pi/2,0,0))
    return finish(n,m,bevel)

def line(n,pts,m,r=.004,loop=False):
    c=b.data.curves.new(n,'CURVE')
    c.dimensions='3D'
    c.bevel_depth=r
    c.bevel_resolution=3
    s=c.splines.new('POLY')
    s.points.add(len(pts)-1)
    for v,p in zip(s.points,pts):
        v.co=(*p,1)
    s.use_cyclic_u=loop
    o=b.data.objects.new('GEO-'+n,c)
    sc.collection.objects.link(o)
    c.materials.append(m)

def loft(n,rows,m,closed=False,sub=2):
    w=len(rows[0])
    faces=[]
    for i in range(len(rows)-1):
        for j in range(w if closed else w-1):
            a=i*w+j
            k=i*w+(j+1)%w
            faces.append((a,a+w,k+w,k))
    if closed:
        faces.extend([tuple(range(w)),tuple(reversed(range((len(rows)-1)*w,len(rows)*w)))])
    mesh=b.data.meshes.new(n)
    mesh.from_pydata(sum(rows,[]),[],faces)
    o=b.data.objects.new('GEO-'+n,mesh)
    sc.collection.objects.link(o)
    b.context.view_layer.objects.active=o
    finish(n,m)
    if sub:
        mod=o.modifiers.new('Surface','SUBSURF')
        mod.levels=mod.render_levels=sub
    return o

# Longitudinal stations: x, half breadth, centre height, fender crown, sill.
stations=[
(-2.135,.48,.48,.47,.29),(-2.13,.63,.56,.54,.22),(-2.08,.77,.63,.61,.18),
(-1.96,.83,.709,.68,.16),(-1.77,.87,.79,.76,.16),(-1.4,.9,.85,.82,.15),
(-1.08,.9,.88,.86,.15),(-.78,.88,.88,.855,.15),(-.52,.849,.87,.84,.15),
(0,.824,.86,.832,.15),(.55,.83,.865,.83,.15),(.79,.856,.865,.845,.15),
(1.16,.875,.831,.852,.15),(1.46,.872,.774,.826,.15),
(1.62,.862,.726,.794,.15),(1.72,.85,.688,.759,.15),
(1.8,.836,.652,.671,.15),(1.88,.819,.617,.559,.15),
(1.96,.788,.58,.517,.15),(2.035,.72,.532,.483,.15),
(2.10,.565,.48,.453,.16),(2.135,.36,.448,.43,.17),(2.135,.23,.435,.423,.18)]
rows=[]
for x,w,h,f,z in stations:
    half=[(.32,h-.005),(.56,h-.03),(.66,h-.038),(.76,f-.009),(.83,f),
          (.91,f-.02),(.976,f-.092),(1,f-.17),(1,.46),(.99,.32),
          (.956,z+.045),(.94,z),(.82,z)]
    # Sampled Carrera sections, normalized to 4.27 m length and 1.31 m height.
    # Flatten the inboard slope into the apron below the lamp.
    if x>=1.16:
        crown=max(0,min(1,(1.88-x)/.18))
        edge=max(.405,f-.09)
        half[:9]=[(.32,h-.006),(.54,h-.022),(.60,h-.031),
                  (.675,h*.35+f*.65-.008),(.76,f),(.86,f-.013-.008*crown),
                  (.951,max(f-.06,.419)),(.992,edge), (1,min(.461,edge-.012))]
        # Round the bumper nose without carrying the two fender crests across it.
        if x>=1.96:
            half[:9]=[(u,h-drop*(h-.365)) for u,drop in
                      [(.22,.014),(.42,.052),(.56,.103),(.68,.169),(.78,.238),
                       (.865,.318),(.938,.422),(.984,.56),(1,.76)]]
    rows.append([(x,-w*y,t) for y,t in reversed(half)]+[(x,0,h)]+[(x,w*y,t) for y,t in half])
body=loft('Carrera shell',rows,blue,True,4)
# Keep the arch booleans live. Both headlamp seats share a reversible shape key.
b.ops.object.modifier_apply(modifier='Surface')
body.shape_key_add(name='Basis')
seats=body.shape_key_add(name='Recessed headlights')
frames={}
for side in (-1,1):
    axis=Vector((.795,side*.115,.596)).normalized()
    across=Vector((-side*.115,.795,0)).normalized()
    up=axis.cross(across)
    center=Vector((1.801,side*.626,.667))
    frames[side]=(center,axis,across,up)
# Build the fender crown independently of the circular lens. The uncut
# surface is also the guide for the perimeter of the lens and its seal.
for vertex in body.data.vertices:
    p=vertex.co
    if p.x<1.22 or p.z<.48 or abs(p.y)<.28:
        continue
    center,axis,across,up=frames[1 if p.y>0 else -1]
    delta=p-center
    u,v=delta.dot(across),delta.dot(up)
    height=.036*exp(-((u+.071)/.097)**2-((v-.089)/.118)**2)
    height*=exp(-(delta.dot(axis)/.198)**4)
    vertex.co+=axis*height
    body.data.shape_keys.key_blocks[0].data[vertex.index].co=vertex.co
    seats.data[vertex.index].co=vertex.co
body.data.update()
guide=BVHTree.FromPolygons([v.co for v in body.data.vertices],
                           [p.vertices[:] for p in body.data.polygons])
for vertex in seats.data:
    p=vertex.co
    if p.x<1.6 or p.z<.46 or abs(p.y)<.45:
        continue
    center,axis,across,up=frames[1 if p.y>0 else -1]
    delta=p-center
    r=(delta.dot(across)**2+(delta.dot(up)/1.08)**2)**.5
    if r<.103 and abs(delta.dot(axis))<.12:
        t=min(1,(.103-r)/.027)
        vertex.co-=axis*(.037*t*t*(3-2*t))
seats.value=1
body.data.update()
box('Undertray',(0,0,.237),(3.78,1.19,.16),black,.065)
for x in (-1.065,1.205):
    for s in (-1,1):
        cut=disc('Arch tool',(x,s*.85,.32),.364,.51,black,0)
        cut.display_type='WIRE'
        cut.hide_render=True
        cut.hide_set(True)
        mod=body.modifiers.new('Wheel housing','BOOLEAN')
        mod.object=cut
        mod.operation='DIFFERENCE'
        y=.765 if x<0 else .744
        def wheel(r,depth,offset,m,n,bevel=.004):
            disc(n,(x,s*(y+offset),.32),r,depth,m,bevel)
        wheel(.32,.23,0,rubber,'Tyre',.039)
        wheel(.233,.018,.111,black,'Barrel')
        wheel(.178,.012,.124,steel,'Brake')
        for radius,tube,offset,m in [(.222,.011,.126,alloy),(.252,.002,.114,rubber),(.281,.002,.114,rubber)]:
            b.ops.mesh.primitive_torus_add(major_radius=radius,minor_radius=tube,major_segments=80,location=(x,s*(y+offset),.32),rotation=(pi/2,0,0))
            finish('Rim detail',m)
        box('Caliper',(x-.137,s*(y+.13),.32),(.057,.024,.14),red,.012)
        for i in range(5):
            a=i*2*pi/5
            box('Cup spoke',(x+.132*sin(a),s*(y+.147),.32+.132*cos(a)),(.066,.035,.186),alloy,.017,(0,a,0))
            disc('Lug',(x+.048*sin(a+.628),s*(y+.17),.32+.048*cos(a+.628)),.011,.009,black)
        wheel(.08,.042,.145,alloy,'Hub',.014)
        wheel(.033,.008,.168,steel,'Cap')
        wheel(.017,.009,.17,gold,'Crest')
mod=body.modifiers.new('Rolled arches','BEVEL')
mod.width=.008
mod.segments=3

# Cubic interpolation of the roof silhouette.
profile=[(-1.98,.696),(-1.76,.818),(-1.41,.967),(-1.08,1.096),(-.7,1.235),(-.37,1.295),(-.12,1.31),(.1,1.301),(.208,1.273),(.42,1.14),(.68,.96),(.84,.874),(1,.805)]
def height(x):
    for i,((a,h),(d,k)) in enumerate(zip(profile,profile[1:])):
        if x<=d:
            t=(x-a)/(d-a)
            u,v=profile[max(0,i-1)]
            q,r=profile[min(len(profile)-1,i+2)]
            return h+(k-h)*t*t*(3-2*t)+(d-a)*t*(1-t)*((1-t)*(k-v)/(d-u)-t*(r-h)/(q-a))
    return .805

def width(z):
    return .759-.405*(z-.84)
def top(x,t,extra=0):
    z=height(x)-.037*t*t
    return (x,t*(width(height(x)-.037)-.039),z+extra)
def smooth(t):
    t = min(1,max(0,t))
    return t*t*(3-2*t)

# Fade the pillars into the actual shoulder, keeping a continuous crown
# across the lid. Sample the body before adding the greenhouse.
skin = BVHTree.FromObject(body, b.context.evaluated_depsgraph_get())
def surface(tree,x,y):
    hit = tree.ray_cast((x,y,1.6),(0,0,-1))[0]
    return hit.z if hit is not None else 0

rows=[]
for i in range(161):
    x=-1.98+2.98*i/160
    h=height(x)
    side=[(width(h-.05)-.012,h-.044),(width(h-.075),h-.075),(width(.83),.83),(.753,.755),(.62,.72)]
    row=[(x,-y,z) for y,z in reversed(side)]+[top(x,j/8) for j in range(-8,9)]+[(x,y,z) for y,z in side]
    rear=smooth((-x-.99)/.37)
    nose=min(1,(1-x)/.19)
    if rear:
        half=[]
        span=.565+.04*smooth((x+1.87)/.5)
        for j in range(14):
            y=span*j/8 if j<=8 else span+(.78-span)*(j-8)/5
            base=surface(skin,x,y)
            fade=(1-smooth((j-8)/4))*smooth((x+1.94)/.23)
            delta=h-.037*(y/span)**2-base
            z=base-.00025+fade*.5*(delta+(delta**2+.0004)**.5)
            half.append((x,y,z if j<13 else .52))
        target=[(x,-y,z) for x,y,z in half[:0:-1]]+half
        row=[tuple(Vector(a).lerp(Vector(b),rear)) for a,b in zip(row,target)]
    rows.append([(x,y*(.58+.42*nose),z-.1*(1-nose)**3) for x,y,z in row])
# Keep the end cap beneath the paint even after subdivision.
rows.insert(0,[(x-.024,y,z-.063) for x,y,z in rows[0]])
roof=loft('Fastback',rows,blue,True)
deck=BVHTree.FromObject(roof,b.context.evaluated_depsgraph_get())
def deck_point(x,y,dz=0):
    return (x,y,max(surface(deck,x,y),surface(skin,x,y))+dz)

for a,d,bow in [(.194,.798,.095),(-1.39,-.739,-.06)]:
    rows=[]
    for i in range(33):
        t=i/32
        row=[]
        for j in range(-20,21):
            u=j/20
            x=a+(d-a)*t-bow*u*u*(.38+.62*t)
            if a<0:
                y=u*(.548-.067*t)*(1-.045*abs(2*t-1)**12)
                row.append(deck_point(x,y,.004))
            else:
                row.append(top(x,u*.98,.006))
        rows.append(row)
    loft('Screen',rows,glass,False,1)
    line('Screen seal',rows[0]+[r[-1] for r in rows]+rows[-1][::-1]+[r[0] for r in reversed(rows)],black,.009,True)
shell=body.evaluated_get(b.context.evaluated_depsgraph_get())
# Snapshot before creating trim so subsequent object additions cannot invalidate it.
def on_skin(point, axis):
    hit, _, _, _ = skin.ray_cast(point + axis*.45, -axis, .9)
    if hit is None:
        raise ValueError(f'Lamp outside shell at {point}')
    return hit

def headlight(side):
    center,axis,across,up=frames[side]
    def ring(radius, depth):
        points = []
        for j in range(97):
            angle = -2*pi*j/96
            p = center + radius*(across*cos(angle) + up*1.08*sin(angle))
            hit=guide.ray_cast(p+axis*.25,-axis,.5)[0]
            points.append(tuple(hit+axis*depth))
        return points
    loft('Lamp seal', [ring(.113,-.006),ring(.111,.002),ring(.105,.002)], black, sub=1)
    loft('Lamp bezel', [ring(.106,.002),ring(.103,.005),ring(.098,.004)], alloy, sub=1)
    loft('Reflector bowl', [ring(.098,.004),ring(.089,-.003),ring(.067,-.018),
                            ring(.001,-.019)], alloy, sub=1)
    for z,r in [(.032,.036),(-.046,.042)]:
        pos,normal,_,_=guide.ray_cast(center+up*z+axis*.25,-axis,.5)
        pos-=axis*.009
        for radius,offset,m in [(r+.005,0,alloy),(r,.004,glass if z>0 else lens)]:
            o = oval('Projector',pos+axis*offset,(.009,radius,radius),m)
            o.rotation_euler = normal.to_track_quat('X','Z').to_euler()
    cover = loft('Lamp cover', [ring(.098*t,.005+.016*(1-t*t)) for t in
                         (1,.9,.75,.6,.45,.3,.15,.01)], clear, sub=1)
    # Weld the angular seam before thickening the transparent cap.
    mesh=bmesh.new()
    mesh.from_mesh(cover.data)
    bmesh.ops.remove_doubles(mesh,verts=list(mesh.verts),dist=.000015)
    bmesh.ops.holes_fill(mesh,edges=[e for e in mesh.edges if e.is_boundary and e.calc_length()<.0001])
    mesh.to_mesh(cover.data)
    mesh.free()
    cover.modifiers.new('Glass thickness','SOLIDIFY').thickness = .0015

clear = mat('Clear headlight cover',(.96,.98,1),0,.055)
optics = clear.node_tree.nodes.get('Principled BSDF').inputs
optics['Transmission Weight'].default_value = 1
optics['IOR'].default_value = 1.35

def panel(points,s):
    path=[]
    for (x,z),(u,v) in zip(points,points[1:]):
        for i in range(20):
            t=i/20
            hit,p,normal,_=shell.ray_cast((x+(u-x)*t,s*1.2,z+(v-z)*t),(0,-s,0))
            if hit:
                path.append(tuple(p+normal*.001))
    line('Door shut line',path,black,.003)
for s in (-1,1):
    panel([(-.487,.835),(-.475,.727),(-.369,.443),(-.31,.359),(-.259,.33),(-.2,.32),(.62,.32),(.664,.337),(.681,.38),(.681,.757),(.652,.824)],s)
    for a,d in [(-1.14,-.527),(-.49,.622)]:
        rows=[]
        for i in range(61):
            t=i/60
            x=a+t*(d-a)
            low=.877+.007*cos(t*pi)
            high=max(low+.008,height(x)-.099)
            if d>0:
                high=min(high,1.218-.674*(x-.115))
            edge=min(1,t*18,(1-t)*18)
            rows.append([(x-(z-.88)*.36*(t if d<0 else 1-t),s*(width(z)+.003),z)
                         for z in [low+.018*(1-edge)**2,high-.023*(1-edge)**2]])
        loft('Quarter glass' if d<0 else 'Door glass',rows,glass,False,1)
        line('Window seal',[r[0] for r in rows]+[r[1] for r in reversed(rows)],black,.011,True)
    box('Rocker',(0.065,s*.799,.19),(1.486,.072,.089),blue,.031)
    oval('Handle pocket',(-.344,s*.843,.731),(.106,.009,.034),black)
    oval('Handle',(-.344,s*.853,.737),(.11,.018,.02),blue)
    line('Mirror stem',[(.49,s*.756,.885),(.46,s*.917,.942)],blue,.033)
    oval('Mirror',(.456,s*.927,.951),(.084,.111,.065),blue)
    oval('Mirror glass',(.407,s*.927,.951),(.039,.097,.05),steel)
    seam=[]
    for j in range(81):
        t=j/80
        x=.822+1.083*t
        y=s*(.506-.092*t*t)
        seam.append((x,y,surface(skin,x,y)+.001))
    line('Bonnet gap',seam,black,.0025)
    headlight(s)
    # The outer amber section wraps around the bumper at constant clearance.
    def indicator(t,v):
        angle=.465+.565*t
        axis=Vector((cos(angle),s*sin(angle),0))
        radius=min(1,t/.06,(1-t)/.06)
        z=.366+.039*v*(1-(1-radius)**2)**.5
        return tuple(on_skin(Vector((1.36,0,z))+axis*.86,axis)+axis*.004)
    for start,end,m in [(0,37,lens),(37,64,amber)]:
        patch=[[indicator(i/64,j/4) for j in range(-4,5)] for i in range(start,end+1)]
        loft('Bumper lens',patch[::s],m,sub=1)
        line('Lens trim',[row[0] for row in patch]+patch[-1][1:]+
             [row[-1] for row in patch[-2::-1]]+patch[0][-2:0:-1],black,.003,True)
    oval('Side repeater',(1.66,s*.851,.539),(.05,.01,.017),amber)
    for x,m in [(-2.11,alloy),(-2.122,black)]:
        oval('Exhaust',(x,s*.515,.206),(.053,.072 if m==alloy else .062,.046 if m==alloy else .037),m)
line('Bonnet leading edge',[(1.905,y,surface(skin,1.905,y)+.001)
                              for y in (j*.414/40 for j in range(-40,41))],black,.003)
def inlet(u,v):
    z=.252+.051*v*(1-u**16)**.5
    p=on_skin(Vector((2.13,.514*u,z)),Vector((1,0,0)))
    return tuple(p+Vector((.004,0,0)))
loft('Lower intake',[[inlet(i/64,j/4) for j in range(-4,5)] for i in range(-64,65)],black,sub=1)
line('Intake divider',[inlet(i/64,0) for i in range(-64,65)],blue,.007)
oval('Bonnet badge',(1.793,0,surface(skin,1.793,0)+.003),(.039,.026,.005),gold,.39)
# Project one ribbon around both rear corners at constant clearance.
def tail_point(t,v):
    axis = Vector((-cos(t),sin(t),0))
    half = .050 - .009*abs(t)**6
    p = Vector((-1.33,0,.529 + v*half + .013*t*t)) + axis*1.02
    return tuple(on_skin(p,axis) + axis*(.004+.002*(1-v*v)))

ruby = mat('Tail lens',(.34,.004,.009),.32,.21)
strip = [[tail_point(i/120,j/8) for j in range(-8,9)] for i in range(-120,121)]
loft('Wraparound rear lens',strip,ruby,sub=1)
line('Rear seal',[row[0] for row in strip]+strip[-1][1:]+
     [row[-1] for row in strip[-2::-1]]+strip[0][-2:0:-1],black,.003,True)
for side in (-1,1):
    line('Tail divider',strip[120+side*76],black,.0016)
    for v in (-.54,-.38,.41,.57):
        line('Lens flute',[tail_point(side*i/120,v) for i in range(78,119)],red,.0014)
box('Registration',(-2.139,0,.367),(.026,.54,.142),black,.012)
# Rounded trapezoids follow the deck crown. u runs from glass to tail.
def lid(u,v,offset=0):
    x=-1.445-.61*u+.026*v*v
    y=v*(.568-.071*u)
    return deck_point(x,y,offset)

def perimeter(grid):
    return grid[0]+[r[-1] for r in grid[1:]]+grid[-1][-2::-1]+[r[0] for r in grid[-2:0:-1]]

def patch(start,end,w,depth,corner):
    grid=[]
    for i in range(49):
        t=i/48
        u=start+t*(end-start)
        edge=1-min(1,min(t,1-t)*.61*(end-start)/corner)
        inset=corner*(1-(1-edge*edge)**.5)
        grid.append([lid(u,(w-inset/.54)*j/40,depth(t,j/40)) for j in range(-40,41)])
    return grid

gap=patch(0,.7,1,lambda t,v:.001,.028)
line('Lid upper seam',gap[0],black,.0025)
for side in (-1,1):
    seam=[row[0 if side<0 else -1] for row in gap[:-4]]
    end=Vector(tail_point(side*76/120,1))
    start=Vector(seam[-1])
    for i in range(1,51):
        p=start.lerp(end,i/50)
        t=i/50
        y=start.y+(end.y-start.y)*t*t-side*.019*t*(1-t)
        seam.append(deck_point(p.x,y,.0015))
    seam.append(tuple(end))
    line('Lid side seam',seam,black,.0025)
intake=mat('Recess black',(.002,.003,.004),0,.85)
slat=mat('Satin black',(.012,.014,.017),0,.62)
for m,spec in [(intake,.025),(slat,.14)]:
    m.node_tree.nodes.get('Principled BSDF').inputs['Specular IOR Level'].default_value=spec
def lift(t,v):
    return .006+.008*t*t-.002*v*v
panel_grid=patch(.067,.626,.918,lift,.047)
line('Spoiler reveal',perimeter(panel_grid),black,.004,True)
spoiler=loft('Retractable spoiler - closed',panel_grid[::-1],blue,sub=1)
spoiler.modifiers.new('Return edge','SOLIDIFY').thickness=.022
def grille(t,v):
    return lift(.10+.796*t,v*.87)+.002
vent=patch(.123,.568,.799,grille,.025)
loft('Intake shadow',vent[::-1],intake,sub=1)
line('Intake gasket',perimeter(vent),rubber,.004,True)
for i in range(12):
    t=(i+.5)/12
    u=.123+.445*t
    rib=[[lid(u+du,j/40*.789,grille(t,j/40)+z) for j in range(-40,41)]
         for du,z in [(-.007,.001),(-.002,.005),(.007,.004),(.008,0)]]
    loft('Intake louver',rib[::-1],slat,sub=1)

floor=mat('Slate',(.19,.207,.234),0,.53)
b.ops.mesh.primitive_plane_add(size=200,location=(0,0,-.001))
finish('Studio',floor)
sc.world=b.data.worlds.new('Studio')
sc.world.color=(.38,.42,.52)
def aim(o):
    o.rotation_euler=(Vector((0,0,.61))-o.location).to_track_quat('-Z','Y').to_euler()
for p,power,w,h in [((1,-4,5),520,5,2),((-2,3,4),850,5,1),((5,1,2),350,3,2),((-4,-2,2),260,2,1)]:
    b.ops.object.light_add(type='AREA',location=p)
    light=b.context.object
    light.data.shape='RECTANGLE'
    light.data.energy=power
    light.data.size=w
    light.data.size_y=h
    aim(light)
sc.render.engine='CYCLES'
sc.cycles.samples=16
sc.cycles.use_denoising=True
sc.render.resolution_x=1500
sc.render.resolution_y=900
sc.render.resolution_percentage=100
sc.view_settings.look='AgX - Medium High Contrast'
cams=[]
for name,p in [('lamps',(3.65,-3.34,3.12)),('rear',(-5.4,-6,2.84)),('deck',(-3.95,-1.7,2.5)),('side',(0,-8,.83)),('front',(5.3,-6.4,2.55))]:
    b.ops.object.camera_add(location=p)
    c=b.context.object
    c.name=name
    c.data.lens=58
    aim(c)
    if name=='lamps':
        c.rotation_euler=(Vector((1.43,0,.635))-c.location).to_track_quat('-Z','Y').to_euler()
        c.data.lens=60
    if name=='deck':
        c.rotation_euler=(Vector((-1.45,0,.79))-c.location).to_track_quat('-Z','Y').to_euler()
        c.data.lens=51
    if name=='side':
        c.data.type='ORTHO'
        c.data.ortho_scale=5
    cams.append(c)
b.ops.object.camera_add(location=(4.55,1.29,5.65))
top_camera=b.context.object
top_camera.name='Headlight review'
top_camera.rotation_euler=(Vector((1.39,0,.64))-top_camera.location).to_track_quat('-Z','Y').to_euler()
top_camera.data.lens=79
sc.camera=cams[-1]
for area in b.context.screen.areas:
    if area.type=='VIEW_3D':
        area.spaces.active.region_3d.view_perspective='CAMERA'
        area.spaces.active.overlay.show_overlays=False
        area.spaces.active.shading.color_type='MATERIAL'
b.ops.object.select_all(action='DESELECT')
b.ops.wm.save_as_mainfile(filepath=str(out/'993.blend'))
sc.camera=top_camera
sc.render.engine='BLENDER_WORKBENCH'
sc.display.shading.color_type='MATERIAL'
sc.display.shading.show_cavity=True
sc.display.shading.show_object_outline=True
sc.render.filepath=str(out/'solid.png')
b.ops.render.render(write_still=True)
sc.render.engine='CYCLES'
for c in [top_camera,cams[-1],cams[0],cams[-2],cams[1],cams[2]]:
    sc.camera=c
    sc.render.filepath=str(out/(c.name+'.png'))
    b.ops.render.render(write_still=True)
