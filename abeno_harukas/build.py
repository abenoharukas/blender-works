"""Independent Harukas drawing study. Run with Blender in background mode."""
from pathlib import Path
import sys
import math
import random
from collections import defaultdict
import bpy
from mathutils import Vector
from bpy_extras.object_utils import world_to_camera_view
import bmesh

HERE = Path(__file__).resolve().parent
OUT = HERE / 'out'
OUT.mkdir(exist_ok=True, parents=True)
RENDER_OUT = Path('/tmp/blender-works/abeno_harukas')
RENDER_OUT.mkdir(exist_ok=True, parents=True)
sys.path[:0] = [str(HERE), str(HERE.parent/'shared')]
from geometry import (Z, plan, edges, trace, area, zone_plans, office_xy,
                      NORTH, LIFT, REAR_ROOF, STORE, OFFICE, HOTEL, COURT, VOID, ARCADE, DECKS, SOUTH, hotel_front,
                      rear_east, rear_west, rear_wrap)
from materials import make_glass, make_frosted_glass_film

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.unit_settings.system = 'METRIC'
rng = random.Random(410)
groups = {}
sections = defaultdict(list)
buffers = defaultdict(lambda: ([], []))


def group(key):
    if key not in groups:
        groups[key] = bpy.data.collections.new(key)
        scene.collection.children.link(groups[key])
    return groups[key]


def add(key, name, data):
    ob = bpy.data.objects.new(name, data)
    group(key).objects.link(ob)
    return ob


def finish(name, color, metal=0, glow=0):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    mat.diffuse_color = (*color,1)
    bs = mat.node_tree.nodes.get('Principled BSDF')
    bs.inputs['Base Color'].default_value = mat.diffuse_color
    bs.inputs['Metallic'].default_value = metal
    bs.inputs['Roughness'].default_value = .34 if metal else .65
    if glow:
        bs.inputs['Emission Color'].default_value = mat.diffuse_color
        bs.inputs['Emission Strength'].default_value = glow
    return mat


ice = make_glass('Clear low iron', engine='BLENDER_EEVEE', tint=(.82,.95,1))
ice.node_tree.nodes['Preview Glass Mix'].inputs[0].default_value = .49
ice.diffuse_color = (.15,.37,.49,1)
nt = ice.node_tree
bs = next(n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED')
bs.inputs['Transmission Weight'].default_value = 1
bs.inputs['Roughness'].default_value = 0
cycles = nt.nodes.new('ShaderNodeOutputMaterial')
cycles.target = 'CYCLES'
nt.links.new(bs.outputs[0],cycles.inputs['Surface'])
clear = ice.copy()
clear.name = 'Structure glazing'
clear.node_tree.nodes['Preview Glass Mix'].inputs[0].default_value = .19
clear.diffuse_color = (.072,.19,.245,1)
smoke = clear.copy()
smoke.name = 'Crown shaded glazing'
smoke.diffuse_color = (.05,.105,.155,1)
for shader in smoke.node_tree.nodes:
    if shader.type=='BSDF_TRANSPARENT':
        shader.inputs[0].default_value = (.52,.69,.79,1)
    elif shader.type=='BSDF_PRINCIPLED':
        shader.inputs['Base Color'].default_value = (.84,.94,1,1)
white = finish('Porcelain white',(.89,.92,.95),.18)
alloy = finish('Satin aluminium',(.68,.77,.82),.44)
blue = finish('Frit backing',(.115,.25,.34),.2)
deep = finish('Recessed graphite',(.045,.084,.11),.35)
slab = finish('Pale limestone',(.62,.61,.55))
core = finish('Concrete',(.37,.40,.41))
gold = finish('Champagne metal',(.63,.42,.21),.5)
wood = finish('Cedar',(.48,.24,.10))
leaf = [finish('Leaves '+str(i),c) for i,c in enumerate(
        [(.08,.22,.035),(.16,.31,.06),(.04,.135,.042)])]
grass = finish('Grass',(.14,.28,.055))
shade = make_frosted_glass_film('Solar blinds',color=(.30,.4,.46))
lights = [finish('Warm',(.98,.78,.52),glow=.65),
          finish('Daylight',(.8,.94,1),glow=.53),deep]
carpet = [finish('Suite '+str(i),c) for i,c in enumerate(
          [(.16,.36,.53),(.24,.46,.63)])]


def poly(key, name, mat, pts, faces):
    v,t = buffers[key,name,mat]
    n = len(v)
    v.extend(pts)
    t.extend(tuple(j+n for j in face) for face in faces)


def flush():
    for (key,name,mat),(v,t) in buffers.items():
        mesh = bpy.data.meshes.new(name)
        mesh.from_pydata(v,[],t)
        mesh.update()
        mesh.materials.append(mat)
        add(key, name+' · '+mat.name, mesh)
    buffers.clear()


def point(p,z):
    return Vector((*p,z))


def bar(key,name,mat,a,b,w,d=None):
    a,b = Vector(a),Vector(b)
    direction = (b-a).normalized()
    x = direction.cross(Vector((0,0,1)))
    if x.length < .001:
        x = Vector((1,0,0))
    x.normalize()
    y = direction.cross(x)*(w/2)
    x *= (d or w)/2
    vertices = [p+delta for p in (a,b) for delta in (-x-y,x-y,x+y,-x+y)]
    # A clipping plane normally hides both end caps. Intersect the twelve
    # actual box edges for the architectural cut drawings.
    if abs(a.z-b.z) > 1 or w > 1:
        for floor in (1,14,18,24,45,58):
            level = Z[floor]+1.96
            if min(a.z,b.z)-w/2 < level < max(a.z,b.z)+w/2:
                outline = []
                for i in range(4):
                    j = (i+1)%4
                    for l,r in ((i,j),(i+4,j+4),(i,i+4)):
                        u,v = vertices[l], vertices[r]
                        if min(u.z,v.z) <= level < max(u.z,v.z):
                            outline.append(u.lerp(v,(level-u.z)/(v.z-u.z)))
                if len(outline)>=3:
                    c = sum(outline,Vector())/len(outline)
                    outline.sort(key=lambda p: math.atan2(p.y-c.y,p.x-c.x))
                    sections[floor].append(outline)
    poly(key,name,mat,vertices,
         [(3,2,1,0),(4,5,6,7),(0,1,5,4),(1,2,6,5),(2,3,7,6),(3,0,4,7)])


def box(key,name,mat,x,y,z,w,d,h):
    bar(key,name,mat,(x,y,z),(x,y,z+h),d,w)


def face(key,name,mat,a,b,lo,hi):
    poly(key,name,mat,[point(a,lo),point(b,lo),point(b,hi),point(a,hi)],[(0,1,2,3)])


def plate(key,name,mat,outline,z,holes=(),thickness=.25):
    data = bpy.data.curves.new(name,'CURVE')
    data.dimensions = '2D'
    data.fill_mode = 'BOTH'
    # Keep the slab edge off the glazing. The source splines remain
    # on the facade datum used by the dimension schedule.
    if key == 'Floors' and not name.startswith('F57'):
        data.offset = -.14
    data.extrude = thickness/2
    for pts in (outline,*holes):
        sp = data.splines.new('POLY')
        sp.points.add(len(pts)-1)
        for v,p in zip(sp.points,pts):
            v.co = (*p,0,1)
        sp.use_cyclic_u = True
    data.materials.append(mat)
    ob = add(key,name,data)
    ob.location.z = z-thickness/2
    return ob


def belt(f,e):
    if f in (15,37,56):
        return (Z[f], Z[58 if f==56 else f+1], False)
    if f == 25 and e in (2,3,4):
        return Z[25],Z[27],True
    if f == 31 and e in (0,1,5):
        return Z[31],Z[33],True


def nodes(loop,e):
    def corner(i):
        p = Vector(loop[i%len(loop)])
        u = (p-Vector(loop[(i-1)%len(loop)])).normalized()
        v = (Vector(loop[(i+1)%len(loop)])-p).normalized()
        return p+Vector((-u.y-v.y,u.x+v.x))*1.35/(1+u.dot(v))
    count = max(1,round(math.dist(loop[e],loop[(e+1)%len(loop)])/11.6))
    a,b = corner(e),corner(e+1)
    return [a.lerp(b,j/count) for j in range(count+1)]


# Retail screens and their overhangs do not set the tower column lines.
# Map the four store side walls to end bays of the common transfer ring.
BASE_BAYS = {1:(1,0), 2:(2,-1), 10:(4,0), 11:(5,-1)}


def base_nodes(edge):
    side,index = BASE_BAYS[edge]
    grid = nodes(OFFICE,side)
    return grid[:2] if index==0 else grid[-2:]


def mast(edge,lo,hi):
    p,q = base_nodes(edge) if lo==1 else nodes(OFFICE,edge)[-2:]
    name = f'Mast {edge} F{lo}'
    for v in (p,q):
        bar('Steel',name+' post',white,point(v,Z[lo]),point(v,Z[hi]),1.8)
    if lo==1:
        bar('Steel',name+' base',white,point(p,.19),point(q,.19),.38)
    for f in range(lo,hi,2):
        z,t = Z[f],Z[min(f+2,hi)]
        for v in (p,q):
            bar('Steel',name+' diagonal',white,point(v,z),point((p+q)/2,t),.7)
        bar('Steel',name+' tie',white,point(p,t),point(q,t),.38)


def transfer_ring(f):
    loop = OFFICE if f==15 else plan(f)
    for e in range(len(loop)):
        tr = belt(f,e)
        if tr:
            lo,hi,exposed = tr
            grid = nodes(loop,e)
            count = len(grid)-1
            pa,pb = grid[0],grid[-1]
            for z in (lo+.22,hi-.22):
                bar('Steel',f'F{f} Chords',white,point(pa,z),point(pb,z),.44)
            if exposed and not belt(f,(e+1)%len(loop)):
                bar('Steel',f'F{f} Posts',white,point(pb,lo),point(pb,hi),1.8)
            for j in range(count):
                foot = pa.lerp(pb,j/count)
                bar('Steel',f'F{f} Posts',white,point(foot,lo),point(foot,hi),1.8)
                apex = pa.lerp(pb,(j+.5)/count)
                for k in (j,j+1):
                    bar('Steel',f'F{f} Chevron',white,point(pa.lerp(pb,k/count),lo+.2),
                        point(apex,hi-.2),.7)
                if math.dist(pa,pb)>45 and f in (25,31):
                    bar('Steel',f'F{f} Apex columns',white,point(apex,hi),
                        point(apex,Z[37]),1.04)


def facade(f):
    loop = plan(f)
    bottom,top = Z[f],Z[f+1]
    key = f'{f:02} Envelope'
    for e,(a,b) in enumerate(edges(loop)):
        a,b = Vector(a),Vector(b)
        axis = (b-a).normalized()
        inward = Vector((-axis.y,axis.x))
        span = (b-a).length
        n = round(span/1.35)
        tr = belt(f,e)
        through = tr or (f in (26,32,57) and belt(f-1,e))
        service = 38<=f<58 and e==2
        flank = (16<=f<37 and e in (1,len(loop)-2)) or (f<15 and e in BASE_BAYS)
        # Clear the full bay of blinds and frit in front of each mast.
        left,right = a,b
        if flank and not through:
            if f<15:
                # Project the bearing bay onto the glazing, retaining the
                # short return beyond the rear tower corners.
                p,q = base_nodes(e)
                u,v = (p-a).dot(axis), (q-a).dot(axis)
                u = 0 if u<2 else u-1
                v = span if span-v<2 else v+1
                face(key,'Mast glass',clear,a+axis*u,a+axis*v,bottom,top)
                if BASE_BAYS[e][1]==0:
                    if u>0:
                        face(key,'Rear return glass',ice,a,a+axis*u,bottom,top)
                    left = a+axis*v
                else:
                    if v<span:
                        face(key,'Rear return glass',ice,a+axis*v,b,bottom,top)
                    right = a+axis*u
            else:
                right = a.lerp(b,1-round(n/3)/n)
                face(key,'Mast glass',clear,right,b,bottom,top)
        # Opaque horizontal fascia and recessed ribbon windows on the
        # retail flank turn the corner, stopping short of the lift slot.
        if 2<=f<13 and e in (0,1,2,11):
            h = top-bottom
            face(key,'Retail fascia',alloy,left-inward*.14,right-inward*.14,bottom,bottom+h*.51)
            face(key,'Retail reveal',deep,left+inward*.38,right+inward*.38,bottom+h*.51,bottom+h*.57)
            bar(key,'Retail sill',white,point(left-inward*.23,bottom+h*.51),
                point(right-inward*.23,bottom+h*.51),.105,.49)
        if f in (25,26,31,32) and through:
            face(key,'Inner truss glazing',ice,a+inward*2.55,b+inward*2.55,bottom,top)
        if f==60:
            top = 296
        start = left
        if service:
            start = a.lerp(b,9/n)
            face(key,'Crown leg',smoke,a,start,bottom,top)
            if f<56:
                for j in range(3):
                    z = bottom+(top-bottom)*(j+.5)/3
                    bar(key,'Inner service rails',deep,point(a+axis*2+inward*3,z),
                        point(start+inward*3,z),.36,.48)
                p,q = a+axis*1.3+inward*1.45,start-axis*.8+inward*1.45
                for v in (p,q):
                    bar('Crown','End piers',alloy,point(v,bottom),point(v,top),.42)
                for i in range(4):
                    z = bottom+(top-bottom)*(.12+.25*i)
                    bar(key,'Service blades',deep,point(a+inward*.38,z),
                        point(start+inward*.38,z),.115,.36)
                if f%2==0:
                    for v in (p,q):
                        bar('Crown','End braces',alloy,point(v,bottom),point((p+q)/2,Z[f+2]),.36)
        if f in (56,57):
            for i in range(5):
                z = bottom+.45+.84*i
                bar(key,'Transfer grille',deep,point(a+inward*.46,z),point(b+inward*.46,z),.145,.38)
        if not through or not through[2]:
            if through or f>=58 or f in (1,16,38):
                if f in (56,57) and e==2:
                    face(key,'Crown crossbar',smoke,start,b,bottom,top)
                else:
                    face(key,'Lobby and transfer glazing',ice,start,right,bottom,top)
            else:
                split = bottom+(top-bottom)*.25
                face(key,'Lower glazing',ice,start,right,bottom,split)
                face(key,'Vision glazing',ice,start,right,split,top)
                face(key,'Shadow panel',blue if f>=15 or f%3 else deep,
                     start+inward*.08,right+inward*.08,bottom,split)
                bar(key,'Split rail',white,point(start,split),point(right,split),.075,.13)
                if f>=39 and e in (0,2):
                    face(key,'Hotel sill panels',alloy,start-inward*.06,b-inward*.06,bottom,split-.05)
                if 21<=f<=55:
                    states = [0,.5,1]*(n//3)+[0,.5,1][:n%3]
                    rng.shuffle(states)
                    for j,s in enumerate(states):
                        if s and (not service or j>=9) and (not flank or j<n-round(n/3)):
                            p = a.lerp(b,j/n)+axis*.066+inward*.10
                            q = a.lerp(b,(j+1)/n)-axis*.066+inward*.10
                            face(key,'Rollers',shade,q,p,top-(top-split)*s,top)
        for j in range(n):
            p = a.lerp(b,j/n)-inward*.035
            w = .092 if f<38 else .073
            if f in (16,17,38,58,59,60) and j%2 == 0:
                w = .145
            bar(key,'Vertical caps',white,point(p,bottom),point(p,Z[f+1]),w)
            if f==60 and j%3==0:
                bar('Crown','Open screen fins',alloy,point(p,296),point(p,300),.18,.42)
        bar(key,'Floor rail',alloy,point(a,bottom),point(b,bottom),.16,.25)
        if (f<15 and e in (0,1,2,11)) or f in (18,20,36,55,58,60):
            for z in (bottom+.12,bottom+.39):
                bar(key,'Sun shelf',alloy,point(left-inward*.21,z),
                    point(right-inward*.21,z),.075,.52)
        if f in (16,38) and span>45:
            end = (31 if e==0 else 25) if f==16 else 56
            for j in range(1,round(span/5.4)):
                p = a.lerp(b,j/round(span/5.4))+inward*1.45
                bar('Steel',f'F{f} Columns',white,point(p,bottom),point(p,Z[end]),.78)


def interiors(f):
    z,t = Z[f],Z[f+1]
    name = f'F{f:02}'
    key = name+' Interior'
    holes = ([ARCADE] if 1<f<15 else VOID if 16<=f<38 else
             [COURT] if 38<f<58 or f>58 else [])
    if 1<f<23:
        holes = [*holes, ((-30,46),(-18,46),(-18,55),(-30,55))]
    # The 57F dining gallery sits inside the outer truss ring.
    outline = ((-29,-16),(33,-16),(33,9.4),(-29,-.5)) if f==57 else plan(f)
    plate('Floors',name+' Slab',slab,outline,z,holes)
    if f<15:
        # Perimeter display bays leave an open aisle at the facade.
        for y in (-20,10,21,41,51):
            for x in range(-28,30,8):
                if (abs(x)>20 and y in (41,10,21)) or (y==51 and x< -14) or (y==-20 and abs(x)>20):
                    continue
                box(key,'Retail islands',deep if x%3 else blue,x,y,z,6.7,5.4,(t-z)*.72)
                box(key,'Display trim',gold,x,y,z+(t-z)*.72,6.82,5.52,.09)
        for y in (-23,-4,5,14):
            for x in (rear_west(min(y,OFFICE[5][1]))+1.35,
                      rear_east(min(y,OFFICE[2][1]))-1.35):
                box(key,'Department piers',white,x,y,z,1.12,1.12,t-z)
        for x in (-25,27):
            for y in (-17,14):
                box(key,'Service banks',core,x,y,z,7.8,9,t-z)
        if f<14:
            for side in (-1,1):
                p=(-9*side,-5+2*side,z)
                q=(9*side,-5+2*side,t)
                bar(key,'Escalator',deep,p,q,.65,2.6)
                for delta in (-1.25,1.25):
                    bar(key,'Balustrade',alloy,(p[0],p[1]+delta,z+.9),
                        (q[0],q[1]+delta,t+.9),.095)
                for j in range(36):
                    box(key,'Treads',alloy,p[0]+side*(j+.5)*.5,p[1],
                        z+(t-z)*j/36,.51,2.32,.13)
    if 16<=f<37:
        for pts in VOID:
            for p,q in edges(pts):
                bar(key,'Void rail',white,point(p,z+1.1),point(q,z+1.1),.09)
                bar(key,'Void piers',white,point(p,z),point(p,t),.52)
        for u,v,w,h in [(216,300,30,108),(346,300,33,108),(411,300,30,108),
                        (445,300,28,108),(507,300,28,108),(540,300,23,108),
                        (588,300,56,108),(683,299,88,108),(682,395,83,56),
                        (638,476,24,76),(707,476,24,76)]:
            x,y = office_xy(u,v)
            if u>=680:
                x -= 3.15
            box(key,'Lift and service',core,x,y,z,w*.111,h*.111,t-z)
        for u in (412,446,506,540,656,681,706):
            x,y = office_xy(u,300)
            if u>=656:
                x -= 3.15
            for j in (-1,0,1):
                box(key,'Lift cars',deep,x,y+j*2.85,z+.07,2.25,2.55,t-z-.08)
        if 21<=f<=36:
            for i,pts in enumerate(zone_plans()):
                plate(key,name+f' Suite {i+1}',carpet[i%2],pts,z+.03,(),.028)
                if i not in (3,6):
                    bar(key,'Partition',white,point(pts[1],(z+t)/2),
                        point(pts[2],(z+t)/2),t-z-.30,.10)
    if 38<=f<=60:
        for x in (-27,26):
            box(key,'Hotel service',core,x,-6,z,7,8,t-z)
        if f<56 and f>=39:
            for i in range(17):
                x = -31+i*3.85
                for y0,y1 in ((-18.25,-12.2),(-.9+(x+21)*5.7/39,hotel_front(x)-.65)):
                    if x>23 and y0>-10:
                        y1 -= 3.1
                    box(key,'Room walls',slab,x,(y0+y1)/2,z,.115,y1-y0,t-z-.26)
        if f>38 and f!=58:
            for a,b in edges(COURT):
                face(key,'Atrium inner glass',ice,b,a,z,t)
                bar(key,'Court frame',alloy,point(a,z),point(b,z),.14)
    if f in (15,37,56,57,60):
        return
    # Lights hang under the next plate. 58F is the open deck, without
    # ceiling strips spanning the sky court above it.
    if f == 58:
        holes = [COURT]
    if f == 1:
        holes = [ARCADE, ((-30,46),(-18,46),(-18,55),(-30,55))]
    y = min(p[1] for p in plan(f))+1
    while y<max(p[1] for p in plan(f))-.7:
        def cuts(poly):
            return sorted(a+(c-a)*(y-b)/(d-b) for (a,b),(c,d) in edges(poly)
                          if min(b,d)<=y<max(b,d))
        xs = sorted(x for loop in [plan(f),*holes] for x in cuts(loop))
        for a,b in zip(xs[::2],xs[1::2]):
            if b-a>2:
                box(key,'Ceiling strips',rng.choice(lights),(a+b)/2,y,t-.43,b-a-1.4,.16,.065)
        y+=3


def terrace(f):
    z = Z[f]
    if f==58:
        plate('Terraces','Sky court deck',wood,COURT,z+.08,(),.08)
        for x in range(-18,18,5):
            box('Terraces','Sky planter',slab,x,-7.4,z+.08,1.55,1.55,.56)
            box('Terraces','Sky trunks',wood,x,-7.4,z+.62,.14,.14,2.4)
            bm = bmesh.new()
            bmesh.ops.create_icosphere(bm,subdivisions=2,radius=1.05)
            bm.verts.index_update()
            poly('Terraces','Sky trees',rng.choice(leaf),
                 [(x+v.co.x,-7.4+v.co.y,z+3.14+1.36*v.co.z) for v in bm.verts],
                 [tuple(v.index for v in face.verts) for face in bm.faces])
            bm.free()
        for i in range(5):
            box('Terraces','Sky seating',wood,-1.5,-8.2-i*.46,z+.08,37,.45,.16*(5-i))
        return
    deck = DECKS[f]
    y = 46 if f == 16 else 22
    dx = 16 if f==16 else 0
    plate('Terraces',f'F{f} Deck',slab,deck,z)
    for index,(a,b) in enumerate(edges(deck)):
        if f==38 and index==3:
            continue
        if f==16:
            if index==0:
                a = OFFICE[3]
            if index==3:
                b = LIFT[1]
        height = 7.8 if f==38 else 3.5
        face('Terraces','Wind screens',ice,a,b,z,z+height*.68)
        bar('Terraces','Screen head',alloy,point(a,z+height),point(b,z+height),.18,.21)
        bar('Terraces','Handrails',alloy,point(a,z+2.1),point(b,z+2.1),.09)
        count = max(1,round(math.dist(a,b)/1.8))
        for j in range(count):
            p = Vector(a).lerp(Vector(b),j/count)
            bar('Terraces','Screen post',alloy,point(p,z),point(p,z+height),.145)
    box('Terraces','Lawn',grass,dx-4,y,z,31,8,.16)
    for j in range(150):
        box('Terraces','Boardwalk',wood,dx-29+j*.4,y-5.8,z,.388,3.3,.12)
    for x in (dx-25,dx+17,dx+25):
        box('Terraces','Raised beds',slab,x,y,z,5,8,.48)
        box('Terraces','Planting',grass,x,y,z+.48,4.8,7.8,.1)
    for x,dy in [(x,i) for x in (dx-25,dx+17,dx+25) for i in (-2,2)]+[(i,7) for i in range(dx-26,dx+30,5)]:
        h = rng.uniform(2.6,4.1)
        box('Terraces','Trunks',wood,x,y+dy,z,.18,.18,h)
        for i in range(5):
            bm = bmesh.new()
            bmesh.ops.create_icosphere(bm,subdivisions=2,radius=rng.uniform(1.12,1.62))
            bm.verts.index_update()
            center = Vector((x+math.cos(i*1.4),y+dy+math.sin(i*1.4),z+h+rng.random()))
            poly('Terraces','Tree canopy',rng.choice(leaf),
                 [v.co*rng.uniform(.84,1.16)+center for v in bm.verts],
                 [tuple(v.index for v in face.verts) for face in bm.faces])
            bm.free()


def station_front():
    # The lift return continues above the retail roof, independently of
    # the shorter grille. No floor plates beneath the projecting end.
    plate('Terraces','Rear plant deck',alloy,REAR_ROOF,Z[16])
    plate('Terraces','Lift head roof',alloy,LIFT,Z[23])
    for x in (-28,-24,-20):
        box('Lift','Shaft wall',core,x,46.6,0,3.6,.4,Z[23]-.3)
        for side in (-1,1):
            box('Lift','Guides',white,x+side*1.61,54,0,.14,.24,Z[23])
        box('Lift','Car',deep,x,53,12+(x+28)*8,3,2.5,3.6)
    for f in range(1,23):
        z,t = Z[f],Z[f+1]
        for x in (-31.8,-28,-24,-20,-16,-14.2):
            box('Lift','Vertical fins',alloy,x,57.18,z,.13,.47,t-z)
        for x in (-28,-24,-20):
            box('Lift','Apron',blue,x,56.7,z+.05,3.8,.14,(t-z)*.32)
    for lo,hi,end in ((1,13,37),(13,16,49)):
        z,t = Z[lo],Z[hi]
        for i in range(round((end+14)/2)+1):
            x = -14+(end+14)*i/round((end+14)/2)
            box('Retail screen','Stanchions',alloy,x,NORTH+.71,z,.13,.35,t-z)
        for f in range(lo,hi):
            for j in range(6):
                h = Z[f]+(Z[f+1]-Z[f])*(j+.5)/6
                box('Retail screen','Horizontal blades',alloy if lo==13 else deep,
                    (end-14)/2,NORTH+.43,h,end+14,.79,.135)
        if lo==13:
            box('Retail screen','Soffit',alloy,43,46.6,z-.48,12,25.2,.23)
            for i in range(6):
                for x in (-13+i*10, -3+i*10):
                    bar('Retail screen','Braces',white,(x,58,z),(i*10-8,58,t),.52)
    for j in range(6):
        box('Lift','Return fins',alloy,-32.18,36+j*3.9,0,.4,.15,Z[23])
    for x in (-31.6,-14.4):
        box('Lift','Corner pier',white,x,56.45,0,.52,.64,Z[23])
    for j in range(4):
        box('Lift','Recess lining',blue,-33-j*1.6,33.65,0,1.46,.3,Z[22])


plate('Site','Footprint',deep,STORE,-.012)
station_front()
for f in range(1,61):
    facade(f)
    if f in (15,25,31,37,56):
        transfer_ring(f)
    interiors(f)
for f in (16,38,58):
    terrace(f)
plate('Floors','Observation roof',alloy,HOTEL,296,[COURT])
for a,b in edges(HOTEL):
    for z in (296,299.8):
        bar('Crown','Roof frame',white,point(a,z),point(b,z),.36,.46)
for s in (-1,1):
    p,q = (COURT[0],COURT[3]) if s<0 else (COURT[1],COURT[2])
    for f in range(38,56,2):
        for a,b in ((p,q),(q,p)):
            bar('Steel','Hotel flank braces',white,point(a,Z[f]),point(b,Z[f+2]),.49)
for edge,band in ((1,31),(4,25)):
    mast(edge,16,band)
    mast(edge,band+2,37)
for edge in BASE_BAYS:
    mast(edge,1,15)
# A ventilated screen wraps the southwest corner above the shop windows.
rear = rear_wrap(2.35,1.55)
plate('Rear','Rear soffit',alloy,rear,Z[13],thickness=.44)
plate('Rear','Rear coping',alloy,rear,Z[16],thickness=.32)
for e,(a,b) in enumerate(edges(rear)):
    if e in (2,3):
        continue
    a,b = Vector(a),Vector(b)
    n = max(1,round((b-a).length/1.55))
    face('Rear','Inner screen',clear,a,b,Z[13],Z[16])
    for j in range(n+int(e==1)):
        p = a.lerp(b,j/n)
        bar('Rear','Screen uprights',white,point(p,Z[13]),point(p,Z[16]),.125)
    for j in range(22):
        z = Z[13]+(Z[16]-Z[13])*(j+.5)/22
        bar('Rear','Vent blades',deep,point(a,z),point(b,z),.18,.58)
for f in (11,12,13):
    plate('Rear',f'F{f} Wrap ledge',alloy,rear_wrap(1.62,1.1),
          Z[f]-(.46 if f==13 else 0),thickness=.38)
# Station entrance below the lift and grille.
for j in range(8):
    x = -32+j*8.5
    z0,z1 = (5.2,6.45) if j%2==0 else (6.45,5.2)
    for y in (60,64):
        bar('Street','Folded edge',white,(x,y,z0),(x+8.5,y,z1),.34,.23)
    for i in range(5):
        u = i/5
        z = z0+(z1-z0)*u
        bar('Street','Rafters',alloy,(x+8.5*u,60,z),(x+8.5*u,64,z),.14)
    poly('Street','Entry roof',white,[(x,60,z0),(x+8.5,60,z1),
        (x+8.5,64,z1),(x,64,z0)],[(0,1,2,3)])
    if j%2==0:
        for offset in (-2,2):
            bar('Street','Forked supports',white,(x,63,0),(x+offset,63,5.42),.22)
for x in (-20,5):
    box('Street','Canopy',ice,x,SOUTH-2,5.1,21,4,.16)
    box('Street','Edge trim',gold,x,SOUTH-4,5,21,.25,.36)
    for d in range(-10,11,2):
        box('Street','Underframe',alloy,x+d,SOUTH-2,4.9,.12,4,.18)
    for d in (-5,5):
        box('Street','Door jamb',gold,x+d,SOUTH-.18,0,.35,.34,5)
flush()

scene.world = bpy.data.worlds.new('Winter daylight')
scene.world.use_nodes = True
nt = scene.world.node_tree
mix = nt.nodes.new('ShaderNodeMixRGB')
mix.inputs[1].default_value = (.21,.31,.405,1)
mix.inputs[2].default_value = (1.65,1.85,2.15,1)
nt.links.new(nt.nodes.new('ShaderNodeLightPath').outputs['Is Camera Ray'],mix.inputs[0])
nt.links.new(mix.outputs[0],nt.nodes['Background'].inputs[0])
sun = add('Views','Sun',bpy.data.lights.new('Sun','SUN'))
sun.data.energy = 3.6
sun.data.angle = .15
sun.rotation_euler = (.87,0,3.96)
scene.render.engine = 'BLENDER_EEVEE'
scene.eevee.taa_render_samples = 16
scene.cycles.blur_glossy = 0
scene.render.resolution_percentage = 100
scene.render.image_settings.file_format = 'PNG'
views = {}


def camera(name,eye,target,scale=0,aspect=(1024,1360),lens=50):
    ob = add('Views',name,bpy.data.cameras.new(name))
    ob.location = eye
    ob.rotation_euler = (Vector(target)-Vector(eye)).to_track_quat('-Z','Y').to_euler()
    ob.data.clip_end = 1800
    ob.data.lens = lens
    if scale:
        ob.data.type = 'ORTHO'
        ob.data.ortho_scale = scale
    views[name] = ob,aspect
    return ob


aim = (0,17,138)
main = camera('street',(-242,436,1.7),aim)
camera('east',(510,16,150),(0,16,150),329,(750,1520))
camera('south',(0,-510,150),(0,0,150),329,(750,1520))
camera('north',(0,510,150),(0,0,150),329,(750,1520))
camera('axon',(-305,409,320),(0,17,151),355,(1120,1680))
camera('garden',(-37,104,112),(14,46,82),0,(1200,780),32)
camera('court',(0,-5,332),(0,-5,283),0,(1200,800),36)
camera('truss',(-17,124,133),(0,34,133),0,(1320,800),50)
# Corner views look along the wall runs through both garden levels.
for name,x,y in [('ne',1,1), ('nw',-1,1), ('se',1,-1), ('sw',-1,-1)]:
    camera('corner_'+name,(245*x,295*y,277),(0,16,149),354,(1100,1540))
camera('podium_ne',(156,143,136),(0,22,57),162,(1320,1200))
camera('terraces',(-218,227,440),(0,17,149),320,(1250,1550))
camera('lift',(-128,231,1.7),(0,34,67),0,(1130,1280))
camera('crown',(-83,161,209),(0,0,253),0,(1100,1280))
camera('rear_aerial',(-172,-180,133),(0,0,66),0,(1320,1120))
camera('rear_plan',(0,-10,350),(0,-10,0),86,(1500,860)).data.clip_start = 350-Z[16]-.08
camera('rear',(-147,-165,1.7),(0,-2,63),0,(1150,1280))
camera('west_brace',(-215,20,185),(-33,8,130),0,(1000,1320))
camera('east_brace',(198,-39,130),(36,4,130),0,(1000,1320))
camera('base_west',(-210,11,53),(0,11,53),119,(1220,1350))
camera('base_east',(210,11,53),(0,11,53),119,(1220,1350))
# Slice through the near side to avoid projecting the far steel onto it.
camera('steel_west',(-210,8,95),(0,8,95),203,(860,1700)).data.clip_end = 185
camera('steel_east',(210,8,95),(0,8,95),203,(860,1700)).data.clip_end = 185
camera('west',(-510,16,150),(0,16,150),329,(750,1520))
for f in (1,14,18,24,45,58):
    view = camera('plan'+str(f),(0,16,500),(0,16,0),108,(1120,1120))
    view.data.clip_start = 500-Z[f]-2
    view.data.clip_end = 500-Z[f]+.6
scene.camera = main
scene.render.resolution_x,scene.render.resolution_y = views['street'][1]
scene['drawing'] = 'See README.md for drawing calibration and estimates'
scene['source'] = 'https://www.abenoharukas-300.jp/office/images/abenoharukas_office.pdf#page=7'
scene['scope'] = 'Above-ground tower study. Podium, hotel and vertical datums partially inferred.'
for screen in bpy.data.screens:
    for ar in screen.areas:
        if ar.type=='VIEW_3D':
            sp = ar.spaces.active
            sp.clip_start = .5
            sp.clip_end = 2500
            sp.region_3d.view_rotation = main.rotation_euler.to_quaternion()
            sp.region_3d.view_location = aim
            sp.region_3d.view_distance = (main.location-Vector(aim)).length
            sp.region_3d.view_perspective = 'PERSP'
            sp.shading.type = 'MATERIAL'
            sp.shading.studio_light = 'forest.exr'
            sp.shading.type = 'SOLID'
            sp.shading.color_type = 'MATERIAL'
            sp.overlay.show_overlays = False
bpy.context.view_layer.update()
for f in range(1,61):
    for p in plan(f):
        for z in (Z[f],Z[f+1]):
            x,y,d = world_to_camera_view(scene,main,point(p,z))
            assert .01<x<.99 and .01<y<.99 and d>0,(x,y,d)
bpy.context.preferences.filepaths.save_version = 0
bpy.ops.wm.save_as_mainfile(filepath=str(OUT/'abeno_harukas.blend'))
cli_args = sys.argv[sys.argv.index('--')+1:] if '--' in sys.argv else None
selected_views = ([] if cli_args is not None and '--no-render' in cli_args
                  else (cli_args if cli_args is not None else views))
for name in selected_views:
    cam,(w,h) = views[name]
    scene.camera = cam
    scene.render.resolution_x,scene.render.resolution_y = w,h
    scene.render.engine = 'BLENDER_WORKBENCH' if name.startswith('plan') else 'BLENDER_EEVEE'
    scene.display.shading.color_type = 'MATERIAL'
    scene.display.shading.show_object_outline = True
    if name.startswith('plan'):
        for outline in sections[int(name[4:])]:
            poly('Section ink',name,deep,outline,[range(len(outline))])
        flush()
    for key,collection in groups.items():
        collection.hide_render = name.startswith('steel_') and key not in ('Steel','Views')
    scene.render.filepath = str(RENDER_OUT/(name+'.png'))
    bpy.ops.render.render(write_still=True)
    if name.startswith('plan'):
        for obj in list(groups['Section ink'].objects):
            bpy.data.objects.remove(obj,do_unlink=True)
