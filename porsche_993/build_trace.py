"""993, hand lofted from FBX stations. Dimensions in mm before mesh creation."""
import bpy, bmesh, math, os
from math import sin,cos,pi,sqrt
from mathutils import Vector
import numpy as np
bpy.ops.wm.read_factory_settings(use_empty=True)
scene=bpy.context.scene
out=os.path.join(os.path.dirname(os.path.abspath(__file__)),'out')
os.makedirs(out,exist_ok=True)
def finish(name,rgb,metal=0,rough=.3):
    m=bpy.data.materials.new(name)
    m.diffuse_color=(*rgb,1)
    m.use_nodes=True
    p=m.node_tree.nodes.get('Principled BSDF')
    p.inputs['Base Color'].default_value=m.diffuse_color
    p.inputs['Metallic'].default_value=metal
    p.inputs['Roughness'].default_value=rough
    return m
paint=finish('Guards red',(.65,.022,.012),.32,.23)
glass=finish('Smoke',(.022,.047,.068),.48,.12)
rubber=finish('Rubber',(.014,.016,.019),0,.65)
alloy=finish('Aluminium',(.56,.6,.65),.78,.24)
black=finish('Graphite',(.006,.008,.011))
light=finish('Lamp',(.78,.87,.94),.38,.16)
red=finish('Ruby',(.32,.004,.008),.22,.15)
amber=finish('Indicator',(1,.22,.012))
def group(name):
    global col
    col=bpy.data.collections.new(name)
    scene.collection.children.link(col)
def mesh(name,verts,faces,mats,sub=1):
    me=bpy.data.meshes.new(name)
    me.from_pydata(np.array(verts)*.001,[],faces)
    for m in dict.fromkeys(mats): me.materials.append(m)
    for f,m in zip(me.polygons,mats):
        f.material_index=me.materials.find(m.name)
        f.use_smooth=True
    bm=bmesh.new()
    bm.from_mesh(me)
    bmesh.ops.recalc_face_normals(bm,faces=bm.faces)
    bm.to_mesh(me)
    bm.free()
    o=bpy.data.objects.new(name,me)
    col.objects.link(o)
    if sub: o.modifiers.new('Surface','SUBSURF').levels=sub
    return o
def grid(name,rows,mat,loop=False,wrap=False,sub=1):
    n,k=len(rows),len(rows[0])
    faces=[]; mats=[]
    for i in range(n-1+loop):
        for j in range(k-1+wrap):
            a=i*k; b=(i+1)%n*k; h=(j+1)%k
            faces.append((a+j,b+j,b+h,a+h))
            mats.append(mat(i,j) if callable(mat) else mat)
    return mesh(name,sum(rows,[]),faces,mats,sub)
def pad(name,c,r,m,angle=0,sub=2):
    # rounded rectangular block with supporting loops
    rows=[]
    for z,s in [(-1,.8),(-.78,1),(.78,1),(1,.8)]:
        row=[]
        for a,b in [(-1,-1),(1,-1),(1,1),(-1,1)]:
            x,y,h=a*r[0]*s,b*r[1]*s,z*r[2]
            row.append((c[0]+x*cos(angle)+h*sin(angle),c[1]+y,c[2]+h*cos(angle)-x*sin(angle)))
        rows+=row
    faces=[(3,2,1,0),(12,13,14,15)]+[(i+j,i+(j+1)%4,i+4+(j+1)%4,i+4+j) for i in (0,4,8) for j in range(4)]
    return mesh(name,rows,faces,[m]*14,sub)
group('01   Coachwork')
# longitudinal station, crown, width, shoulder, roof edge height, roof half-width
table=np.array([
(-2185,475,655,442,455,500),(-2140,535,720,500,520,545),
(-2010,600,801,573,599,610),(-1880,655,840,689,697,635),
(-1740,709,861,782,774,640),(-1540,776,875,825,806,650),
(-1230,862,888,853,853,655),(-900,925,883,874,891,665),
(-785,951,877,882,900,678),(-650,997,872,887,930,680),
(-220,1288,869,890,1206,626),(-125,1325,868,890,1252,613),
(90,1344,865,880,1284,610),(410,1330,860,859,1264,602),
(680,1297,872,839,1210,591),(820,1262,886,828,1163,580),
(1100,1129,895,815,1030,565),(1450,991,865,783,920,560),
(1770,869,792,735,805,553),(2020,748,727,680,710,534),
(2100,690,700,637,665,520),(2185,525,664,498,515,493)]).T
centers=(-1230,1125)
def section(x):
    top,w,b,e,u=[np.interp(x,table[0],t) for t in table[1:]]
    d=min(abs(x-c) for c in centers)
    opening=d<=397
    base=165+max(0,x-750)*.065
    low=328+sqrt(max(0,397**2-d**2)) if opening else base
    bend=max(0,min(1,(-x-1628)/557,(1))) * 160 - max(0,(x-1523)/662)*181
    def p(y,z):
        return (x+bend*(y/w)**3,y,z)
    row=[p(u*f,top+(e-top)*f**(3 if x< -850 else 2.6)) for f in (0,.28,.57,.82,.94,1)]
    v=w-111 if -760<x<1500 else w-105
    row.extend(p(u+(v-u)*f,e+(b-e)*f) for f in (.09,.18,.52,.88,.96,1))
    row.extend([p(w-60,b-4),p(w-24,b-21),p(w-5,b-53)])
    for f,off in [(.24,0),(.52,2),(.82,7),(.92,6),(.98,0),(1,0)]:
        row.append(p(w-off-(0 if opening else 26*f*f),low+(b-54-low)*(1-f)))
    row.extend([p(w-43,low),p(w-225,low+3)])
    return row
xs=sorted(set([-2185,-2177,-2140,-2050,-1970,-1880,-1800,-1700,-800,-766,-727,-676,-577,-464,-354,-240,-197,-152,-70,50,190,300,340,369,415,545,650,690,1570,1660,1770,1850,1930,2010,2075,2100,2140,2176,2185]+[c+s*d for c in centers for s in (-1,1) for d in (0,90,180,262,323,365,388,397,400,411)]))
def color(i,j):
    x=(xs[i]+xs[i+1])/2
    if j<5 and (-727<x<-240 or 870<x<1580):
        return glass if j<4 else black
    if 6<=j<=10 and -577<x<850:
        return black if j in (6,10) or 300<x<369 or x<-464 or x>810 else glass
    return paint
rows=[section(x) for x in xs]
# Route the side glass boundary along the A and C pillars.
for x,row in zip(xs,rows):
    if not -800 < x < 1450: continue
    for j,t in enumerate((.09,.18,.52,.88,.96,1),6):
        left=-104-575*t
        right=590+566*t
        xx=np.interp(x,[-800,-577,-464,300,369,810,850,1450],
                       [-800,left,left+48,300,369,right-53,right,1450])
        row[j]=section(xx)[j]
body=grid("993 | Half shell",rows,color,sub=0)
mirror=body.modifiers.new('Symmetry','MIRROR')
mirror.use_axis=(False,True,False)
mirror.use_clip=True
body.modifiers.new('Limit surface','SUBSURF').levels=2
for s in (-1,1):
    r=rows[0 if s<0 else -1]
    cap=[]
    for j in [13,14,15,16,17,18,19,20]:
        f=(r[13][2]-r[j][2])/(r[13][2]-r[20][2])
        cap.append([(x+(r[j][0]-r[13][0])*(y/r[13][1])**2-s*46*f**3,
                     y*r[j][1]/r[13][1],r[j][2]+(z-r[13][2])*(1-f)) for x,y,z in r[:14]])
    o=grid('Bumper',cap[::s],paint,sub=2)
    o.modifiers.new('Symmetry','MIRROR').use_axis=(False,True,False)
pad('Undertray',(0,0,221),(2140,753,64),black)
group('02   Wheels')
def ring(name,center,axis,a,profile,m,closed=True):
    b=axis.cross(a)
    rows=[]
    for t in np.arange(48)*pi/24:
        rows.append([Vector(center)+axis*h+(a*cos(t)+b*sin(t))*r for h,r in profile])
    return grid(name,rows,m,True,closed)
for s in (-1,1):
    for x in centers:
        c=Vector((x,s*732,326))
        axis=Vector((0,s,0)); a=Vector((1,0,0))
        def turn(name,profile,m):
            ring(name,c,axis,a,profile,m)
        turn('Tyre',[(-122,220),(-135,260),(-124,319),(-91,328),(91,328),(124,319),(135,260),(122,220)],rubber)
        turn('Rim',[(-110,221),(122,230),(131,227),(131,210),(111,207),(-110,209)],alloy)
        turn('Rotor',[(55,2),(55,184),(72,184),(72,2)],black)
        turn('Hub',[(76,1),(77,64),(126,64),(139,46),(139,1)],alloy)
        for t in np.arange(5)*2*pi/5:
            rows=[]
            for r,w,h,offset in [(28,41,109,0),(65,42,103,0),(140,28,109,14),(210,36,113,18),(223,39,114,19)]:
                rows.append([c+Vector((r*cos(t)-(offset+w*i)*sin(t),s*(h+j*15),r*sin(t)+(offset+w*i)*cos(t))) for i,j in [(-1,-1),(1,-1),(1,1),(-1,1)]])
            grid('Spoke',rows,alloy,wrap=True,sub=2)
            pad('Lug',(x+43*cos(t),s*863,326+43*sin(t)),(10,9,10),black)
group('03   Trim')
for s in (-1,1):
    c=(-1880,s*645,682)
    axis=Vector((-.78,.13*s,.61)).normalized()
    a=Vector((.13*s,.78,0)).normalized()
    ring('Headlight surround',c,axis,a,[(-145,122),(-48,154),(6,145),(21,130),(16,121),(-90,111)],paint)
    ring('Seal',c,axis,a,[(7,128),(24,130),(26,118),(8,115)],black)
    ring('Lens',c,axis,a,[(10,119),(24,123),(46,84),(54,2)],light,False)
    pad('Mirror foot',(-340,s*810,946),(44,99,44),black)
    pad('Mirror',(-319,s*938,991),(90,117,69),paint)
    pad('Mirror glass',(-253,s*940,993),(20,97,52),glass)
    pad('Sill',(0,s*835,203),(775,41,48),paint)
    pad('Door pull',(414,s*861,766),(84,15,17),black)
    pad('Side repeater',(-705,s*872,729),(40,13,16),amber)
    pad('Intake',(-2169,s*262,286),(39,143,44),black)
    grid('Turn signal',[[(-2184+160*(y/655)**3+d,s*y,z) for d,z in [(35,336),(-12,336),(-12,399),(35,399)]]
                         for y in np.linspace(326,558,12)],amber,wrap=True)
    pad('Exhaust',(2070,s*485,230),(84,67,40),alloy)
    pad('Outlet',(2140,s*485,230),(17,55,31),black)
# Tail reflector follows the curvature of the rear panel.
grid('Reflector', [[(2189-181*abs(f)**3+d,659*f,z-23*f*f) for d,z in [(-38,437),(0,437),(7,449),(6,526),(-15,546),(-47,530)]] for f in np.linspace(-1,1,35)],red,wrap=True)
for i in range(10):
    def vent(x,y,d):
        top,e,u=[np.interp(x,table[0],table[k]) for k in (1,4,5)]
        return (x,y,top+(e-top)*abs(y/u)**2.6+d)
    grid('Deck vent',[[vent(1610+i*22+a,y,b) for a,b in [(-9,-10),(-8,6),(8,6),(9,-10)]]
                      for y in np.linspace(-407,407,19)],black,wrap=True)
scene.world=bpy.data.worlds.new('Studio')
scene.world.color=(.17,.19,.22)
scene.render.engine='BLENDER_WORKBENCH'
sh=scene.display.shading
sh.light='STUDIO'
sh.studio_light='paint.sl'
sh.color_type='MATERIAL'
sh.show_cavity=True
sh.cavity_type='BOTH'
scene.render.resolution_x=1000
scene.render.resolution_y=580
scene.render.resolution_percentage=100
group('04   Review')
bpy.ops.object.camera_add()
cam=bpy.context.object
scene.camera=cam
cam.data.lens=55
def aim(pos):
    cam.location=pos
    cam.rotation_euler=(Vector((0,0,.65))-cam.location).to_track_quat('-Z','Y').to_euler()
aim((-5.7,-5.8,3.05))
for area in bpy.context.screen.areas:
    if area.type=='VIEW_3D':
        sp=area.spaces.active
        sp.shading.color_type='MATERIAL'
        sp.shading.studio_light='paint.sl'
        sp.overlay.show_overlays=False
        sp.region_3d.view_rotation=cam.rotation_euler.to_quaternion()
        sp.region_3d.view_location=(0,0,.65)
        sp.region_3d.view_distance=6.4
bpy.ops.object.select_all(action='DESELECT')
bpy.context.view_layer.objects.active=body
bpy.context.preferences.filepaths.save_version=0
bpy.ops.wm.save_as_mainfile(filepath=os.path.join(out,'993.blend'))
render_out='/tmp/blender-works/porsche_993'
os.makedirs(render_out,exist_ok=True)
for name,pos in [('front',(-5.7,-5.8,3.05)),('rear',(5.6,-6,2.9))]:
    aim(pos)
    scene.render.filepath=os.path.join(render_out,name+'.png')
    bpy.ops.render.render(write_still=True)
