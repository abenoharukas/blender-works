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
OUT = HERE.parent / 'out' / 'rebuild'
OUT.mkdir(exist_ok=True, parents=True)
sys.path[:0] = [str(HERE), str(HERE.parents[1]/'shared')]
from geometry import (Z, plan, edges, trace, area, zone_plans, office_xy,
                      STORE, OFFICE, HOTEL, COURT, VOID, ARCADE, DECKS, SOUTH, hotel_front)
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
ice.node_tree.nodes['Preview Glass Mix'].inputs[0].default_value = .66
ice.diffuse_color = (.15,.37,.49,1)
nt = ice.node_tree
bs = next(n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED')
bs.inputs['Transmission Weight'].default_value = 1
bs.inputs['Roughness'].default_value = 0
cycles = nt.nodes.new('ShaderNodeOutputMaterial')
cycles.target = 'CYCLES'
nt.links.new(bs.outputs[0],cycles.inputs['Surface'])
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
        for floor in (1,24,45,58):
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
    if f == 25 and e in (0,1,5):
        return Z[25],Z[27],True
    if f == 31 and e in (2,3,4):
        return Z[31],Z[33],True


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
        if not through or not through[2]:
            if through or f>=58 or f in (1,16,38):
                face(key,'Lobby and transfer glazing',ice,a,b,bottom,top)
            else:
                split = bottom+(top-bottom)*.25
                face(key,'Lower glazing',ice,a,b,bottom,split)
                face(key,'Vision glazing',ice,a,b,split,top)
                face(key,'Shadow panel',blue if f>=15 or f%3 else deep,
                     a+inward*.08,b+inward*.08,bottom,split)
                bar(key,'Split rail',white,point(a,split),point(b,split),.075,.13)
                if 21<=f<=55:
                    states = [0,.5,1]*(n//3)+[0,.5,1][:n%3]
                    rng.shuffle(states)
                    for j,s in enumerate(states):
                        if s:
                            p = a.lerp(b,j/n)+axis*.066+inward*.10
                            q = a.lerp(b,(j+1)/n)-axis*.066+inward*.10
                            face(key,'Rollers',shade,q,p,top-(top-split)*s,top)
        for j in range(n):
            p = a.lerp(b,j/n)-inward*.035
            w = .092 if f<38 else .073
            if f in (16,17,38,58,59,60) and j%2 == 0:
                w = .145
            bar(key,'Vertical caps',white,point(p,bottom),point(p,top),w)
        bar(key,'Floor rail',alloy,point(a,bottom),point(b,bottom),.16,.25)
        if f<15 or f in (18,20,36,55,58,60):
            for z in (bottom+.12,bottom+.39):
                bar(key,'Sun shelf',alloy,point(a-inward*.21,z),
                    point(b-inward*.21,z),.075,.52)
        if tr:
            lo,hi,exposed = tr
            count = max(1,round(span/11.6))
            # Use the intersection of consecutive inset lines for a single
            # shared corner node, on both sides of a change in plan angle.
            def node(i):
                p = Vector(loop[i%len(loop)])
                u = (p-Vector(loop[(i-1)%len(loop)])).normalized()
                v = (Vector(loop[(i+1)%len(loop)])-p).normalized()
                return p+Vector((-u.y-v.y,u.x+v.x))*1.35/(1+u.dot(v))
            pa,pb = node(e),node(e+1)
            for z in (lo+.22,hi-.22):
                bar('Steel',f'F{f} Chords',white,point(pa,z),point(pb,z),.44)
            for j in range(count):
                foot = pa.lerp(pb,j/count)
                bar('Steel',f'F{f} Posts',white,point(foot,lo),point(foot,hi),1.8)
                apex = pa.lerp(pb,(j+.5)/count)
                for k in (j,j+1):
                    bar('Steel',f'F{f} Chevron',white,point(pa.lerp(pb,k/count),lo+.2),
                        point(apex,hi-.2),.7)
                if span>45 and f in (25,31):
                    bar('Steel',f'F{f} Apex columns',white,point(apex,hi),
                        point(apex,Z[37]),1.04)
        if f in (16,38) and span>45:
            end = (25 if e==0 else 31) if f==16 else 56
            for j in range(1,round(span/5.4)):
                p = a.lerp(b,j/round(span/5.4))+inward*1.45
                bar('Steel',f'F{f} Columns',white,point(p,bottom),point(p,Z[end]),.78)


def interiors(f):
    z,t = Z[f],Z[f+1]
    name = f'F{f:02}'
    key = name+' Interior'
    holes = ([ARCADE] if 1<f<15 else VOID if 16<=f<38 else
             [COURT] if 38<f<58 or f>58 else [])
    # The 57F dining gallery sits inside the outer truss ring.
    outline = ((-32,5),(32,14.3),(32,31.5),(-32,31.5)) if f==57 else plan(f)
    plate('Floors',name+' Slab',slab,outline,z,holes)
    if f<15:
        # Perimeter display bays leave an open aisle at the facade.
        for y in (-43,-34,-20,10,21):
            for x in range(-28,30,8):
                if abs(x)>20 and y in (-34,10,21):
                    continue
                box(key,'Retail islands',deep if x%3 else blue,x,y,z,6.7,5.4,(t-z)*.72)
                box(key,'Display trim',gold,x,y,z+(t-z)*.72,6.82,5.52,.09)
        for x in (STORE[0][0]+1.35,STORE[1][0]-1.35):
            for y in range(-47,22,9):
                box(key,'Department piers',white,x,y,z,1.12,1.12,t-z)
        for x in (-28,28):
            for y in (-29,14):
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
            box(key,'Lift and service',core,x,y,z,w*.111,h*.111,t-z)
        for u in (412,446,506,540,656,681,706):
            x,y = office_xy(u,300)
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
            box(key,'Hotel service',core,x,21,z,7,8,t-z)
        if f<56 and f>=39:
            for i in range(17):
                x = -31+i*3.85
                for y0,y1 in ((27.4,33.45),(hotel_front(x)+.65,10.4+(x+21)*5.7/39)):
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
        holes = [ARCADE]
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
            box('Terraces','Sky planter',slab,x,22.4,z+.08,1.55,1.55,.56)
            box('Terraces','Sky trunks',wood,x,22.4,z+.62,.14,.14,2.4)
            bm = bmesh.new()
            bmesh.ops.create_icosphere(bm,subdivisions=2,radius=1.05)
            bm.verts.index_update()
            poly('Terraces','Sky trees',rng.choice(leaf),
                 [(x+v.co.x,22.4+v.co.y,z+3.14+1.36*v.co.z) for v in bm.verts],
                 [tuple(v.index for v in face.verts) for face in bm.faces])
            bm.free()
        for i in range(5):
            box('Terraces','Sky seating',wood,-1.5,25.5-i*.46,z+.08,37,.45,.16*(5-i))
        return
    deck = DECKS[f]
    y = -34 if f == 16 else -8
    plate('Terraces',f'F{f} Deck',slab,deck,z)
    for index,(a,b) in enumerate(edges(deck)):
        if index == 2:
            continue
        face('Terraces','Wind screens',ice,a,b,z,z+2.1)
        bar('Terraces','Handrails',alloy,point(a,z+2.1),point(b,z+2.1),.09)
        count = max(1,round(math.dist(a,b)/1.8))
        for j in range(count):
            p = Vector(a).lerp(Vector(b),j/count)
            bar('Terraces','Screen post',alloy,point(p,z),point(p,z+2.1),.08)
    box('Terraces','Lawn',grass,-5,y,z,33,8,.16)
    for j in range(150):
        box('Terraces','Boardwalk',wood,-29+j*.4,y-5.8,z,.388,3.3,.12)
    for x in (-26,17,25):
        box('Terraces','Raised beds',slab,x,y,z,5,8,.48)
        box('Terraces','Planting',grass,x,y,z+.48,4.8,7.8,.1)
    for x,dy in [(x,i) for x in (-26,17,25) for i in (-2,2)]+[(i,7) for i in range(-28,31,5)]:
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


plate('Site','Footprint',deep,STORE,-.012)
for f in range(1,61):
    facade(f)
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
for start,end,edge in [(16,25,1),(27,37,1),(16,31,4),(33,37,4)]:
    a,b = list(edges(OFFICE))[edge]
    a,b = Vector(a),Vector(b)
    unit = (b-a).normalized()
    p = a+unit*2+Vector((-unit.y,unit.x))*1.4
    q = p+unit*11
    for v in (p,q):
        bar('Steel','Hanging posts',white,point(v,Z[start]),point(v,Z[end]),1.8)
    for f in range(start,end,2):
        for v in (p,q):
            bar('Steel','Hanging diagonals',white,point(v,Z[f]),
                point((p+q)/2,Z[min(f+2,end)]),.7)
entry_x = (STORE[0][0]+STORE[1][0])/2
for x in (entry_x-23,entry_x,entry_x+23):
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
mix.inputs[1].default_value = (.095,.20,.34,1)
mix.inputs[2].default_value = (1.65,1.85,2.15,1)
nt.links.new(nt.nodes.new('ShaderNodeLightPath').outputs['Is Camera Ray'],mix.inputs[0])
nt.links.new(mix.outputs[0],nt.nodes['Background'].inputs[0])
sun = add('Views','Sun',bpy.data.lights.new('Sun','SUN'))
sun.data.energy = 3.6
sun.data.angle = .15
sun.rotation_euler = (.77,0,.62)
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


aim = (0,0,138)
main = camera('street',(257,-403,1.7),aim)
camera('east',(510,0,150),(0,0,150),329,(750,1520))
camera('south',(0,-510,150),(0,0,150),329,(750,1520))
camera('north',(0,510,150),(0,0,150),329,(750,1520))
camera('axon',(305,-409,320),(0,0,151),355,(1120,1680))
camera('garden',(38,-86,111),(0,-29,82),0,(1200,780),32)
camera('court',(0,19,332),(0,19.5,283),0,(1200,800),36)
camera('truss',(17,-103,130),(0,-16,131),0,(1320,800),50)
# Corner views look along the wall runs through both garden levels.
for name,x,y in [('ne',1,1), ('nw',-1,1), ('se',1,-1), ('sw',-1,-1)]:
    camera('corner_'+name,(245*x,295*y,277),(0,-6,149),354,(1100,1540))
camera('podium_ne',(156,143,136),(0,5,57),162,(1320,1200))
camera('terraces',(218,-227,440),(0,-7,149),320,(1250,1550))
camera('west',(-510,-9,150),(0,-9,150),329,(750,1520))
for f in (1,24,45,58):
    view = camera('plan'+str(f),(0,-10,500),(0,-10,0),100,(1120,1120))
    view.data.clip_start = 500-Z[f]-2
    view.data.clip_end = 500-Z[f]+.6
scene.camera = main
scene.render.resolution_x,scene.render.resolution_y = views['street'][1]
scene['drawing'] = 'See ../../rebuild/README.md for drawing calibration and estimates'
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
bpy.ops.wm.save_as_mainfile(filepath=str(OUT/'Harukas.blend'))
for name in (sys.argv[sys.argv.index('--')+1:] if '--' in sys.argv else views):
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
    scene.render.filepath = str(OUT/(name+'.png'))
    bpy.ops.render.render(write_still=True)
    if name.startswith('plan'):
        for obj in list(groups['Section ink'].objects):
            bpy.data.objects.remove(obj,do_unlink=True)
