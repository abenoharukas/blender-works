"""993 panel cage in mm. The imported FBX is a projection target only."""
from pathlib import Path
from math import sin, cos, pi, sqrt
from collections import defaultdict, Counter
import sys
import bpy, bmesh
from mathutils import Vector
from mathutils.bvhtree import BVHTree
import numpy as np

root=Path(__file__).resolve().parent
out=root/'out'
out.mkdir(exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
scene=bpy.context.scene
fitted = '--fit-glb' in sys.argv
if fitted:
    sys.path.insert(0, str(root))
    import fit_body
    out = out / 'joints'
    out.mkdir(exist_ok=True)
    original, tree = fit_body.references()
    scene = bpy.context.scene
else:
    bpy.ops.import_scene.fbx(filepath=str(root/'refs'/'porsche_993_meshy_quad_20k.fbx'))
    src=next(iter(scene.objects))
    v=np.array([src.matrix_world@p.co for p in src.data.vertices])
    v=(v-(v.max(0)+v.min(0))/2)*2300
    v[:,2]+=672
    tree=BVHTree.FromPolygons(v.tolist(),[list(p.vertices) for p in src.data.polygons])
    bpy.data.objects.remove(src,do_unlink=True)
    bpy.data.orphans_purge(do_recursive=True)

def material(name,color,metal=0,rough=.32):
    m=bpy.data.materials.new(name)
    m.diffuse_color=(*color,1)
    m.use_nodes=True
    p=m.node_tree.nodes.get('Principled BSDF')
    p.inputs['Base Color'].default_value=m.diffuse_color
    p.inputs['Metallic'].default_value=metal
    p.inputs['Roughness'].default_value=rough
    return m

paint=material('Arctic silver',(.44,.49,.54),.67,.24)
glass=material('Solar glass',(.047,.098,.126),.48,.12)
tire=material('Tyre',(.018,.021,.025),0,.68)
trim=material('Gasket',(.009,.012,.016),0,.46)
dark=material('Recess',(.004,.005,.007))
silver=material('Machined alloy',(.65,.68,.72),.8,.21)
steel=material('Steel',(.14,.16,.19),.72)
ruby=material('Tail lens',(.42,.009,.013),.32,.17)
amber=material('Indicator',(.98,.24,.014),.2)
optic=material('Lens',(.69,.79,.86),.36,.16)
collections={}
def collection(name):
    if name not in collections:
        c=bpy.data.collections.new(name)
        scene.collection.children.link(c)
        collections[name]=c
    return collections[name]

def obj(name,verts,faces,mat,group,sub=0,origin=(0,0,0)):
    me=bpy.data.meshes.new(name)
    me.from_pydata((np.asarray(verts)-origin)*.001,[],faces)
    me.materials.append(mat)
    me.update()
    me.polygons.foreach_set('use_smooth',[True]*len(faces))
    ob=bpy.data.objects.new(name,me)
    collection(group).objects.link(ob)
    ob.location=Vector(origin)*.001
    if sub:
        md=ob.modifiers.new('Catmull-Clark','SUBSURF')
        md.levels=md.render_levels=sub
    return ob

def shell(o,thickness,bevel=0):
    md=o.modifiers.new('Panel thickness','SOLIDIFY')
    md.thickness=.001*thickness
    if bevel:
        md=o.modifiers.new('Edge roll','BEVEL')
        md.width=.001*bevel
        md.segments=3
        md.limit_method='ANGLE'
        md.angle_limit=1.05
    return o

def ray(x,y):
    hit=tree.ray_cast((x,y,1800),(0,0,-1))[0]
    return hit.z if hit else 0

def interp(x,keys):
    return np.interp(x,*zip(*keys))
def mix(a,b,f):
    return a+(b-a)*f

# The control net runs across the bonnet, roof, deck, side glass, then
# around each wheel opening. Each face carries its eventual panel name.
vertices=[]
lookup={}
faces=[]
tags=[]
def point(p):
    key=tuple(round(float(a),4) for a in p)
    if key not in lookup:
        lookup[key]=len(vertices)
        vertices.append(p)
    return lookup[key]
def patch(rows,label,s):
    ids=[[point((x,s*y,z)) for x,y,z in line] for line in rows]
    for i,(a,b) in enumerate(zip(ids,ids[1:])):
        for j in range(len(a)-1):
            face=[a[j],b[j],b[j+1],a[j+1]]
            faces.append(face[::s])
            tags.append(label(i,j) if callable(label) else label)

# wheel opening, upper station, bottom elevation
stations=[]
def straight(a,b,count):
    for x in np.linspace(a,b,count,endpoint=False):
        stations.append((x,x,180+max(0,x-700)*.061))
def arch(c):
    for angle in np.linspace(pi+.395,-.395,25):
        t=(pi+.395-angle)/(pi+.79)
        stations.append((c+374*cos(min(pi,max(0,angle))),c+480*(2*t-1),335+374*sin(angle)))
straight(-1840,-1710,4)
arch(-1230)
straight(-702,595,30)
arch(1125)
straight(1648,1750,4)
stations.append((1784,1784,258))
# key pillar edges snap to existing longitudinal loops
xs=np.array([p[1] for p in stations])
def snap(x):return xs[np.argmin(abs(xs-x))]
a,b,c,d=[snap(x) for x in (-610,342,1100,-700)]
# Rail offsets curve both windshield headers and keep the front fender peaks.
def rails(t):
    X=interp(t,[(-1840,-2010),(-1710,-1805),(-1500,-1500),(a,-710),(-100,-160),(b,b),(c,1090),(1510,1520),(1784,1940)])
    Y=interp(t,[(-1840,438),(-1450,482),(-900,568),(a,653),(-100,600),(b,574),(c,517),(1530,515),(1784,477)])
    Z=ray(t,Y)
    if 1080<t<1520:
        Z=interp(t,[(1080,1045),(1160,1014),(1350,964),(1520,902)])
    if a<=t<=c:
        Z=interp(t,[(a,930),(-490,979),(-240,1141),(-100,1242),(0,1270),(200,1272),(430,1254),(680,1210),(820,1168),(990,1090),(c,1034)])
    by=interp(t,[(-1840,792),(-1550,825),(-1000,809),(a,740),(0,724),(b,702),(700,670),(c,638),(1410,665),(1650,703),(1784,702)])
    bz=ray(t,by)
    if a<=t<=c:
        bz=interp(t,[(a,893),(0,907),(b,896),(700,878),(c,851)])
    return X,Y,Z,by,bz

def section(t):
    X,Y,Z,by,bz=rails(t)
    line=[]
    for f in np.linspace(0,1,15):
        x=mix(X,t,f*f)
        y=Y*f
        z=ray(x,y)
        # Average left/right samples to suppress the scanned wipers.
        if -840<x<-460 or 850<x<1450:
            z=min(z,ray(x,-y))
        if 720<x<1530:
            crown=interp(X,[(600,1316),(735,1291),(802,1266),(900,1217),(1080,1136),(1280,1061),(1530,963),(1650,931)])
            z=mix(crown,Z,f**3)
        elif -1810<x<-795:
            z=mix(ray(X,0),Z,f*f)
        else:
            z+=f**6*(Z-ray(t,Y))
        line.append((x,y,z))
    line[-1]=(t,Y,Z)
    for f in (.08,.17,.34,.52,.7,.85,.94,1):
        y=mix(Y,by,f)
        z=ray(t,y)
        if c<t<1520:
            z=mix(Z,bz,f)+sin(pi*f)*6
        if a<=t<=c:
            z=mix(Z,bz,f)
            y+=8*sin(pi*f)
            if t>b:
                # Flow the quarter window into the sloping roof.
                z-=max(0,(t-b)/(c-b))**3*58*sin(pi*f)
        x=t
        if b<t<=c:
            x+=min(1,(t-b)/450)*63*sin(pi*f)*max(0,(t-b)/(c-b))
        line.append((x,y,z))
    return line

def flank(x,t,low):
    _,_,_,by,bz=rails(t)
    width=interp(t,[(-1840,833),(-1710,856),(-1450,880),(-1070,889),(-760,873),(0,867),(520,851),(800,875),(1000,895),(1180,889),(1450,865),(1580,829),(1784,771)])
    # Radial spread away from the lip prevents collapsed cells at wheel tangents.
    line=[(t,by,bz)]
    for f in (.04,.09,.16,.25,.36,.48,.6,.71,.81,.89,.945,.978,1):
        xx=mix(t,x,f**1.25)
        dist=t-(-1230 if t<0 else 1125)
        if abs(dist)<620:
            # Flare the loops radially near the vertical arch tangencies.
            weight=np.clip((620-abs(dist))/140,0,1)
            xx+=np.clip(dist/310,-1,1)*115*f*(1-f)*weight
        z=mix(bz,low,f)
        y=by+(width-by)*sqrt(max(0,1-(1-min(1,f*2.35))**2))
        hit=tree.ray_cast((xx,1400,z),(0,-1,0))[0]
        if hit and width-135<hit.y<width+13 and not (abs(xx-240)<160 and 630<z<810):
            y=mix(y,hit.y,.82)
        if t>540:
            distance=bz-z
            radius=interp(t,[(540,290),(900,153),(1125,133),(1400,185),(1784,265)])
            y1=by+(width-by)*(1-(1-min(1,distance/radius))**2.1)
            y=mix(y,y1,min(1,(t-540)/200))
        if low>275 and f>.68:
            y=mix(y,width-3,min(1,(f-.68)*3.5))
        if low<260 and f>.72 and not (abs(t+1230)<=480 or abs(t-1125)<=480):
            y=mix(y,width-52,((f-.72)/.28)**2)
        if abs(t+1230)<=480 or abs(t-1125)<=480:
            y=mix(y,width-4,max(0,(f-.86)/.14))
            if t<0:
                y=mix(y,width-4,max(0,(f-.53)/.47))
        line.append((xx,y,z))
    return line

upper=np.array([section(t) for t in xs])
# Fair the reflected scan longitudinally, leaving panel stations fixed.
for _ in range(5):
    upper[1:-1,:,:][...,1:]=(.24*upper[:-2,:,1:]+.52*upper[1:-1,:,1:]+.24*upper[2:,:,1:])
# Side orthographic FBX registration, 2 mm/px, x=2u-900, z=1630-2v.
# Sample the gasket centreline, not the scan ridges over the mirror and pillar.
vent,vent_end,main,post,quarter,tip=map(snap,(-440,-140,-100,510,645,1085))
header=[(-480,885),(-400,944),(-300,1018),(-200,1113),(-125,1178),
        (-70,1213),(0,1225),(90,1228),(210,1226),(330,1219),(490,1202),
        (610,1182),(700,1164),(815,1130),(940,1084),(1040,1038),(1110,998),(1200,933)]
belt=[(-480,906),(-180,909),(120,906),(480,899),(800,892),(990,895),(1090,903),(1180,939)]
def pane_depth(x,z):
    # Smooth transverse profiles sampled at z=930, 1050 and 1170.
    y=interp(x,[(-450,737),(-150,726),(0,718),(225,706),(450,687),
                (610,680),(750,664),(900,642),(1050,613),(1180,596)])
    slope=interp(x,[(-450,.34),(0,.305),(450,.305),(680,.33),(900,.39),(1180,.456)])
    h=z-930
    return y-slope*h-.000235*h*h

def frame_point(t,f):
    # Each rail has its own longitudinal stations. The slim vent channel parallels the B-pillar.
    xt=interp(t,[(a,a),(vent,-408),(vent_end,-74),(main,-60),(post,600),
                 (quarter,673),(tip,1075),(1450,1450)])
    xb=interp(t,[(a,a),(vent,-452),(vent_end,-168),(main,-154),(post,506),
                 (quarter,589),(tip,1020),(1450,1450)])
    x=mix(xt,xb,f)
    z=mix(interp(xt,header),interp(xb,belt),f)
    if t>quarter:
        r=np.clip((t-quarter)/(tip-quarter),0,1)**3
        if t>tip:r*=max(0,1-(t-tip)/330)
        # Tangents run almost horizontally at the ends of the rear seal.
        ts=[0,.155,.33,.5,.67,.845,1]
        x+=r*interp(f,list(zip(ts,[0,66,111,136,120,87,0])))
        z+=r*interp(f,list(zip(ts,[0,-6,-14,-22,-21,-11,0])))
    return np.array([x,pane_depth(x,z),z])

for i,t in enumerate(xs):
    weight=min(np.clip((t-a)/(vent-a),0,1),np.clip((1445-t)/(1445-tip),0,1))
    if weight<=0:continue
    for j,f in enumerate([0,.155,.33,.5,.67,.845,1],15):
        upper[i,j]=mix(upper[i,j],frame_point(t,f),weight)
    top=upper[i,15]
    bottom=upper[i,21]
    # Carry the changes across the two painted returns into the roof and flank.
    upper[i,14]=mix(upper[i,14],mix(upper[i,13],top,.56),weight)
    upper[i,22]=mix(upper[i,22],bottom+np.array([0,17,-14]),weight)

upper=upper.tolist()
lower=[flank(*p) for p in stations]
for up,lo in zip(upper,lower):
    lo[0]=up[-1]
    if a<up[0][0]<1450:
        for j in (1,2,3):
            lo[j]=tuple(mix(np.array(lo[j]),mix(np.array(lo[0]),np.array(lo[4]),j/4),[0,.9,.65,.35][j]))
# Register the door boundary to the 1996 side drawing. Slide the intervening
# vertices on their existing transverse rows to retain the sampled curvature.
original_rows=np.asarray(lower)
for j in range(1,14):
    row=original_rows[:,j]
    at=list(xs).index(post)
    height=row[at,2]
    end=interp(height,[(150,243),(309,258),(360,359),(440,414),
                       (560,465),(690,505),(780,518),(940,524)])
    for i,t in enumerate(xs):
        if not -750<t<645:continue
        x,y,z=row[i]
        # Keep more stations around the curved return behind the handle.
        q=interp(t,[(-750,-750),(d,-694),(post,end),(645,645)])
        if t>post:
            f=(t-post)/(645-post)
            q=mix(end,645,f**1.46)
        lower[i][j]=(q,np.interp(q,row[:,0],row[:,1]),z)

for s,suffix in [(1,'R'),(-1,'L')]:
    def roof(i,j):
        t=xs[i]
        if j<14:
            if t<snap(-800):return 'Bonnet'
            if a<=t<snap(-140) and j<13:return 'Windshield'
            if snap(805)<=t<snap(1460) and j<13:return 'Backlight'
            if snap(1500)<=t and j<13:return 'Engine lid'
            return 'Shell'
        if 15<=j<21:
            if vent<=t<vent_end:return 'Vent glass '+suffix
            if vent_end<=t<main:return 'Vent pillar '+suffix
            if main<=t<post:return 'Door glass '+suffix
            if post<=t<quarter:return 'B pillar '+suffix
            if quarter<=t<tip:return 'Quarter glass '+suffix
        if d<=t<post and j>=21:return 'Door '+suffix
        return 'Shell'
    def side(i,j):
        t=xs[i]
        if t<-1420:return 'Front return'
        if t>=1365:return 'Back return'
        if d<=t<post and j<9:return 'Door '+suffix
        if -750<=t<645 and j>=11:return 'Sill '+suffix
        return 'Shell'
    patch(upper,roof,s)
    patch(lower,side,s)
    for end,sgn in [(0,-1),(-1,1)]:
        rim=upper[end]
        wall=lower[end]
        cap=[rim]
        for k,(ex,ey,ez) in enumerate(wall[1:],1):
            r=[]
            for j,(x,y,z) in enumerate(rim):
                f=y/rim[-1][1]
                t=k/(len(wall)-1)
                h=ez+(z-rim[-1][2])*(1-t)**3
                yy=y*ey/rim[-1][1]
                h_rad=ez+(rim[0][2]-rim[-1][2])*(1-t)**3 if sgn<0 else h
                radius=interp(h_rad,[(165,2050),(245,2110),(316,2160),(370,2183),(450,2177),(510,2135),(600,1995),(760,1850)] if sgn<0 else
                                  [(210,2040),(345,2120),(440,2150),(520,2175),(555,2168),(650,2090),(740,1990),(800,1885)])
                xx=mix(sgn*radius,ex,f**(4 if sgn<0 else 5))
                xx=mix(x,xx,min(1,k/4))
                r.append((xx,yy,h))
            r[-1]=wall[k]
            cap.append(r)
        def cap_part(i,j):
            if sgn<0:return 'Shell' if j>=14 and i<4 else 'Nose'
            if i<3:return 'Engine lid' if j<13 else 'Shell'
            if i>=5:return 'Rear bumper'
            if j<13:return 'Rear reflector'
            return 'Tail light '+suffix if j<21 else 'Shell'
        patch(cap,cap_part,s*sgn)

# Fair the common cage before panel separation. One shared subdivision pass
# gives coincident edges on adjacent panels and matching surface tangents.
base=obj('Cage',vertices,faces,paint,'Body')
me=base.data
labels=list(dict.fromkeys(tags))
attr=me.attributes.new('panel','INT','FACE')
attr.data.foreach_set('value',[labels.index(t) for t in tags])
bm=bmesh.new()
bm.from_mesh(me)
print('cage',len(bm.faces),Counter(len(e.link_faces) for e in bm.edges))
for _ in range(2):
    bmesh.ops.smooth_vert(bm,verts=[p for p in bm.verts if not p.is_boundary],factor=.38,use_axis_x=True,use_axis_y=True,use_axis_z=True)
# Use a continuous chart for the upper body and a tilted chart over the
# flanks, where a vertical ray alone would graze the wheel opening.
def rear_field(slope):
    x0=320
    u0=-600 if slope else -180
    step=8
    xx=np.arange(x0,2250,step)
    uu=np.arange(u0,900,step)
    heights=np.full((len(xx),len(uu)),np.nan)
    for i,x in enumerate(xx):
        for j,u in enumerate(uu):
            # Sample both sides. The rear wiper is on one half of the glass.
            results=[]
            for sign in (1,-1):
                p=tree.ray_cast((x,sign*(u+slope*1600),1600),(0,-sign*slope,-1))[0]
                if p and p.z>435:results.append(p.z)
            if results:
                heights[i,j]=min(results) if x<1440 and u<460 and not slope else np.mean(results)
    def blur(field,sigma):
        radius=int(3*sigma/step)
        k=np.exp(-.5*(np.arange(-radius,radius+1)*step/sigma)**2)
        k/=k.sum()
        def conv(a):
            for axis in (0,1):
                a=np.apply_along_axis(lambda line:np.convolve(line,k,'same'),axis,a)
            return a
        # Normalized convolution, with second-order bias compensation.
        weight=conv(np.isfinite(field).astype(float))
        first=conv(np.nan_to_num(field))/np.maximum(weight,1e-6)
        return first+conv(np.where(np.isfinite(field),field-first,0))/np.maximum(weight,1e-6)
    grid=blur(heights,44 if slope else 39)
    def height(x,y,z):
        i=(x-x0)/step
        j=(y-slope*z-u0)/step
        if not (0<=i<len(xx)-1 and 0<=j<len(uu)-1):return z
        a,b=int(i),int(j)
        return mix(mix(grid[a,b],grid[a+1,b],i-a),
                   mix(grid[a,b+1],grid[a+1,b+1],i-a),j-b)
    return height

def fair_rear(bm):
    vertical=rear_field(0)
    shoulder=rear_field(.87)
    def fade(x):
        t=min(1,max(0,x))
        return t*t*(3-2*t)
    weights={}
    for p in bm.verts:
        x,y,z=p.co*1000
        if x<390 or z<510:continue
        y=abs(y)
        w=fade((x-390)/310)*fade((z-515)/160)
        # Keep the wheel and the scan’s fused tyre out of the lip fit.
        if y>710:w*=fade((((x-1125)**2+(z-335)**2)**.5-376)/75)
        if x<1300 and y>475:
            w*=1-fade((y-475)/105)*fade((z-840)/70)*fade((1300-x)/140)
        if w and not p.is_boundary:weights[p]=w
    # Redistribute bunched control loops tangentially before projection.
    for _ in range(5):
        updates={}
        for p,w in weights.items():
            if abs(p.co.y)<.44:continue
            mean=sum((e.other_vert(p).co for e in p.link_edges),Vector())/len(p.link_edges)
            updates[p]=p.co.lerp(mean,w*.49)
        for p,q in updates.items():p.co=q
    for p,w in weights.items():
        x,y,z=p.co*1000
        s=1 if y>=0 else -1
        y=abs(y)
        side=fade((y-545)/195)
        dz=vertical(x,y,z)-z
        shift=shoulder(x,y,z)-z
        p.co.z+=.001*w*mix(np.clip(dz,-64,64),np.clip(shift,-42,42),side)
        p.co.y+=.001*w*s*side*.87*np.clip(shift,-42,42)
    # A horizontal scan controls the last rows beside the wheel. Do not
    # regress through the fused wheel, or into the inside of the wheel well.
    samples=[]
    for x in range(560,1801,8):
        for z in range(248,825,8):
            if np.hypot(x-1125,z-335)<397:continue
            hits=[tree.ray_cast((x,1450*s,z),(0,-s,0))[0] for s in (-1,1)]
            if all(q and abs(q.y)>725 for q in hits):
                samples.append((x,z,(hits[1].y-hits[0].y)/2))
    cloud=np.array(samples)
    for p in bm.verts:
        x,y,z=p.co*1000
        radius=np.hypot(x-1125,z-335)
        if abs(y)<770 or radius>600 or z<290:continue
        blend=fade((600-radius)/135)*fade((abs(y)-770)/64)*fade((z-290)/130)
        dx,dz=(cloud[:,:2]-[x,z]).T/46
        sq=dx**2+dz**2
        mask=sq<10
        if mask.sum()<10:continue
        u,v=dx[mask],dz[mask]
        design=np.column_stack((u*0+1,u,v,u*u,u*v,v*v))
        weights=np.exp(-sq[mask]*.25)
        values=cloud[mask,2]
        for _ in range(2):
            coef=np.linalg.lstsq(design*weights[:,None],values*weights,rcond=None)[0]
            weights/=np.maximum(1,np.abs(design@coef-values)/5)
        p.co.y+=np.sign(y)*.001*blend*np.clip(coef[0]-abs(y),-36,36)
    # Offset shrinkage from Catmull-Clark averaging at the crown.
    for p in bm.verts:
        x,y,z=p.co*1000
        w=fade((x-520)/370)*fade((1820-x)/310)*fade((z-520)/170)*fade((abs(y)-655)/135)*fade((906-abs(y))/75)
        p.co.y+=np.sign(y)*.0035*w

fair_rear(bm)

def fair_front(bm):
    # Restore the proud 993 front fender cannon and rounded outer flank barrel from the symmetrized scan.
    step=8
    def blur2d(field,sigma):
        rad=int(3*sigma/step)
        k=np.exp(-.5*(np.arange(-rad,rad+1)*step/sigma)**2)
        k/=k.sum()
        def conv(a):
            for ax in (0,1):
                a=np.apply_along_axis(lambda line:np.convolve(line,k,'same'),ax,a)
            return a
        wt=conv(np.isfinite(field).astype(float))
        first=conv(np.nan_to_num(field))/np.maximum(wt,1e-6)
        return first+conv(np.where(np.isfinite(field),field-first,0))/np.maximum(wt,1e-6),wt
    def front_chart(slope):
        x0,u0=-2080,(-420 if slope else 0)
        xx=np.arange(x0,-1380,step)
        uu=np.arange(u0,904,step)
        heights=np.full((len(xx),len(uu)),np.nan)
        for i,x in enumerate(xx):
            for j,u in enumerate(uu):
                res=[p.z for s in (-1,1)
                     if (p:=tree.ray_cast((x,s*(u+slope*1500),1500),(0,-s*slope,-1))[0]) and p.z>450]
                if len(res)==2:heights[i,j]=np.mean(res)
        grid_z,wt=blur2d(heights,24 if slope else 22)
        def sample(x,y,z):
            i=(x-x0)/step
            j=(y-slope*z-u0)/step
            if not (0<=i<len(xx)-1 and 0<=j<len(uu)-1):return None
            ia,ib=int(i),int(j)
            if wt[ia,ib]<=.35:return None
            return mix(mix(grid_z[ia,ib],grid_z[ia+1,ib],i-ia),
                       mix(grid_z[ia,ib+1],grid_z[ia+1,ib+1],i-ia),j-ib)
        return sample
    vertical=front_chart(0)
    shoulder=front_chart(.85)
    # Horizontal outer flank chart removes the front-cap chordal indent at x~-1840.
    fx0,fz0=-2060,456
    fxx=np.arange(fx0,-1380,step)
    fzz=np.arange(fz0,808,step)
    widths=np.full((len(fxx),len(fzz)),np.nan)
    for i,x in enumerate(fxx):
        for j,z in enumerate(fzz):
            if np.hypot(x+1230,z-335)<396:continue
            res=[abs(p.y) for s in (-1,1)
                 if (p:=tree.ray_cast((x,s*1400,z),(0,-s,0))[0]) and abs(p.y)>630]
            if len(res)==2:widths[i,j]=np.mean(res)
    grid_y,wty=blur2d(widths,24)
    def sample_y(x,z):
        i=(x-fx0)/step
        j=(z-fz0)/step
        if not (0<=i<len(fxx)-1 and 0<=j<len(fzz)-1):return None
        ia,ib=int(i),int(j)
        if wty[ia,ib]<=.35:return None
        return mix(mix(grid_y[ia,ib],grid_y[ia+1,ib],i-ia),
                   mix(grid_y[ia,ib+1],grid_y[ia+1,ib+1],i-ia),j-ib)
    def fade(t):
        t=min(1,max(0,t))
        return t*t*(3-2*t)
    # Relax bunched/sheared cap-to-flank loops above the bumper cutline before projecting onto the scan barrel.
    relax_w={}
    for p in bm.verts:
        if p.is_boundary:continue
        x,y,z=p.co*1000
        ay=abs(y)
        if x>-1420 or ay<485 or z<568:continue
        r_arch=np.hypot(x+1230,z-335)
        w=fade((-1420-x)/180)*fade((ay-485)/55)*fade((z-572)/58)*fade((r_arch-398)/75)
        if w>0:relax_w[p]=w
    for _ in range(5):
        upd={}
        for p,w in relax_w.items():
            mean=sum((e.other_vert(p).co for e in p.link_edges),Vector())/len(p.link_edges)
            upd[p]=p.co.lerp(mean,w*.42)
        for p,q in upd.items():p.co=q
    for p in bm.verts:
        if p.is_boundary:continue
        x,y,z=p.co*1000
        s=1 if y>=0 else -1
        ay=abs(y)
        if x>-1420 or ay<472 or z<564:continue
        r_arch=np.hypot(x+1230,z-335)
        w=fade((-1420-x)/175)*fade((ay-474)/46)*fade((z-566)/56)*fade((r_arch-396)/75)
        if w<=0:continue
        side=fade((ay-610)/175)
        tz=vertical(x,ay,z)
        ts=shoulder(x,ay,z)
        dz=(tz-z) if tz is not None else 0.
        ds=(ts-z) if ts is not None else dz
        crown=6.5*fade((ay-520)/80)*fade((785-ay)/75)*fade((z-580)/65)
        p.co.z+=.001*w*mix(np.clip(dz+crown,-35,105),np.clip(ds+3.5,-42,75),side)
        p.co.y+=.001*w*s*side*.85*np.clip(ds+3.5,-42,75)
        if ay>720 and z<755:
            ty=sample_y(x,p.co.z*1000)
            if ty is not None:
                wf=w*fade((ay-720)/65)*fade((755-z)/65)
                p.co.y+=.001*s*wf*np.clip(ty+3.2-abs(p.co.y*1000),-36,52)

fair_front(bm)

# Use one rounded envelope across roof, glass and painted pillars. Sample
# along the spine, away from the scan's wipers and raised rubber seals.
spine=np.arange(-920,1701,5)
height=np.array([ray(x,0) for x in spine])
weights=np.exp(-.5*(np.arange(-45,46)/13)**2)
height=np.convolve(height,weights/weights.sum(),'same')
# Broaden only the roof-to-backlight roll without softening the cowl.
rear_kernel=np.exp(-.5*(np.arange(-70,71)/18)**2)
height+=np.interp(spine,[350,620,970,1220],[0,1,1,0])*(
    np.convolve(height,rear_kernel/rear_kernel.sum(),'same')-height)
def ease(t):
    t=min(1,max(0,t))
    return t*t*(3-2*t)

def canopy(x,y,z):
    # Blend the shallow transverse crown into the steep side window using
    # distances along a diagonal. Moving both coordinates preserves spacing
    # where the side becomes nearly vertical.
    front=ease((120-x)/355)
    rear=ease((x-400)/550)
    h=np.interp(x,spine,height)
    # Fair the local dip just below the scanned rear screen header.
    h+=13*np.exp(-((x-970)/233)**2)
    scale=550+55*front-25*rear
    def residual(d):
        u=(y+d)/scale
        top=h-(27+24*front)*u*u-(20+12*front-7*rear)*u**6-z-d
        side=pane_depth(x,z+d)+14*rear-y-d
        return min(top,side)-29*np.log1p(np.exp(-abs(top-side)/29))
    d=0
    for _ in range(5):
        r=residual(d)
        d+=r/(r-residual(d+1))
    return d

for p in bm.verts:
    x,y,z=p.co*1000
    w=ease((x+680)/295)*ease((1470-x)/330)*ease((z-860)/144)
    if not w:continue
    ay=abs(y)
    # Move the rear seal inboard, tapering out toward the side glass.
    inset=16*ease((x-470)/325)*ease((1550-x)/270)*ease(ay/490)*ease((581-ay)/85)*w
    ay-=inset
    p.co.y-=.001*inset*np.sign(y)
    d=canopy(x,ay,z)*w
    p.co.z+=.001*d
    p.co.y+=.001*d*np.sign(y)*ease(ay/400)

# Keep divider lines straight after the common fairing pass.
bm.verts.ensure_lookup_table()
for t in (vent,vent_end,main,post,quarter):
    for x,y,z in upper[list(xs).index(t)][15:22]:
        for sign in (-1,1):
            k=lookup[tuple(round(float(a),4) for a in (x,y*sign,z))]
            bm.verts[k].co.x=.001*x
# Cut the lower flank at the top edge of each bumper, stopping at
# the open wheel arch. Subdivide across the cut before part separation.
panel_layer=bm.faces.layers.int['panel']
for end,tag,slope in [(0,'Front return',.035),(-1,'Back return',-.018)]:
    for sign in (-1,1):
        x,y,z=lower[end][4 if end==0 else 5]
        bm.verts.ensure_lookup_table()
        corner=bm.verts[lookup[tuple(round(float(a),4) for a in (x,sign*y,z))]].co.copy()
        normal=Vector((-slope,0,1))
        flank=[f for f in bm.faces if labels[f[panel_layer]]==tag and sign*f.calc_center_median().y>0]
        edges={e for f in flank for e in f.edges}
        verts={v for e in edges for v in e.verts}
        for v in verts:
            distance=(v.co-corner).dot(normal)
            if abs(distance)<.007:v.co.z-=distance
        bmesh.ops.bisect_plane(bm,geom=flank+list(edges)+list(verts),
                               plane_co=corner,plane_no=normal,dist=.00001)
        for f in bm.faces:
            if labels[f[panel_layer]]!=tag:continue
            q=f.calc_center_median()
            if sign*q.y>0 and (q-corner).dot(normal)>0:
                f[panel_layer]=labels.index('Shell')
    bm.verts.ensure_lookup_table()
bmesh.ops.recalc_face_normals(bm,faces=list(bm.faces))
bm.to_mesh(me)
bm.free()
if sum(f.normal.z for f in me.polygons if f.center.z>1.22)<0:
    me.flip_normals()
base.modifiers.new('Common surface','SUBSURF').levels=1
dep=bpy.context.evaluated_depsgraph_get()
me=base.evaluated_get(dep).data
panels=defaultdict(list)
for f,idx in zip(me.polygons,me.attributes['panel'].data):
    panels[labels[idx.value]].append(tuple(f.vertices))
def pipe(name,pts,radius,mat,group,closed=False):
    data=bpy.data.curves.new(name,'CURVE')
    data.dimensions='3D'
    data.bevel_depth=radius*.001
    data.bevel_resolution=2
    if name.startswith('Wing joint') or closed and name.startswith(('Door L ','Door R ','Bonnet ','Sill ','Windshield ','Backlight ')):
        # Interpolate the rubber strip through the reflowed boundary vertices.
        points=np.array(pts)
        tangents=(np.roll(points,-1,axis=0)-np.roll(points,1,axis=0))*.5
        if name.startswith('Bonnet '):
            # Keep the T intersections crisp without Hermite overshoot.
            tangents[(points[:,0]<-1800)&(abs(abs(points[:,1])-474)<1)]=0
        if not closed:
            tangents[0]=points[1]-points[0]
            tangents[-1]=points[-1]-points[-2]
        pts=[(2*t**3-3*t**2+1)*p+(t**3-2*t**2+t)*m+
             (3*t**2-2*t**3)*q+(t**3-t**2)*n
             for p,m,q,n in zip(points,tangents,np.roll(points,-1,axis=0),np.roll(tangents,-1,axis=0))
             for t in (0,.25,.5,.75)]
        if not closed:pts=pts[:-4]+[points[-1]]
    path=data.splines.new('POLY')
    path.points.add(len(pts)-1)
    for p,q in zip(path.points,pts):p.co=(*[a*.001 for a in q],1)
    path.use_cyclic_u=closed
    o=bpy.data.objects.new(name,data)
    collection(group).objects.link(o)
    data.materials.append(mat)
    return o

def contours(fs):
    rim={}
    for f in fs:
        for i,j in zip(f,f[1:]+f[:1]):
            if (j,i) in rim: del rim[j,i]
            else:rim[i,j]=True
    while rim:
        a,b=next(iter(rim))
        loop=[]
        while (a,b) in rim:
            del rim[a,b]
            loop.append(a)
            a=b
            b=next((y for x,y in rim if x==a),None)
        yield loop

def parent(o,p):
    o.parent=p
    o.matrix_parent_inverse=p.matrix_basis.inverted()
    return o

# Pin shared jambs on the final cage, before separating glass and metal.
# The common coordinates avoid any split between the pillar and window edges.
jambs={}
for suffix in ('L','R'):
    for panel,divider in [('Vent glass','Vent pillar'),('Door glass','Vent pillar'),
                          ('Door glass','B pillar'),('Quarter glass','B pillar')]:
        def indices(name):
            return {i for f in panels[name+' '+suffix] for i in f}
        shared=indices(panel)&indices(divider)
        coords={k:me.vertices[k].co*1000 for k in shared}
        z=np.array([q.z for q in coords.values()])
        line=np.polyfit(z,[q.x for q in coords.values()],1)
        for k,q in coords.items():
            q.x=np.polyval(line,q.z)
            jambs[k]=q

# Fair only the two free corners of the seals. Use the shared cage indices
# so the mating shell picks up the exact same edits.
for suffix in ('L','R'):
    for zone in ('Vent glass','Quarter glass'):
        loop=next(contours(panels[zone+' '+suffix]))
        xyz=np.array([me.vertices[i].co*1000 for i in loop])
        weights=(np.clip((xyz[:,0]-940)/100,0,1) if zone=='Quarter glass'
                 else np.clip((-xyz[:,0]-310)/70,0,1))
        for _ in range(6):
            xyz+=.23*weights[:,None]*(np.roll(xyz,1,0)+np.roll(xyz,-1,0)-2*xyz)
        for k,q,w in zip(loop,xyz,weights):
            if w>0:jambs[k]=Vector(q)

# Round the actual joint in the common mesh. Smooth displacements propagate
# onto both panels, then project them back to the uncut body to preserve crown.
skin_points=np.array([p.co for p in me.vertices])*1000
support=BVHTree.FromPolygons(skin_points.tolist(),[list(p.vertices) for p in me.polygons])
neighbors=defaultdict(set)
for e in me.edges:
    i,j=e.vertices
    neighbors[i].add(j)
    neighbors[j].add(i)

def fair_joint(name,iterations):
    loop=next(contours(panels[name]))
    edge=skin_points[loop].copy()
    x,y,z=edge.T
    if name=='Bonnet':
        # Round the cowl corners only.
        influence=np.clip((abs(y)-260)/130,0,1)*(x>-1200)
    elif name in ('Windshield','Backlight'):
        influence=np.clip((abs(y)-285)/155,0,1)
    elif name.startswith('Door'):
        # Keep the joint at the foot of the B-pillar attached to the glass.
        influence=np.maximum(np.clip((-x-405)/170,0,1),np.clip((650-z)/160,0,1))
    else:
        influence=np.clip((abs(x)-345)/260,0,1)
    area=set(loop)
    for _ in range(6):
        area.update({j for i in area for j in neighbors[i]})
    ids=loop+sorted(area-set(loop))
    local={k:i for i,k in enumerate(ids)}
    near=np.array([[local.get(j,len(ids)) for j in sorted(neighbors[i])]+[len(ids)]*(6-len(neighbors[i])) for i in ids])
    degree=np.array([len(neighbors[i]) for i in ids])
    delta=np.zeros((len(ids)+1,3))
    for _ in range(iterations):
        prev=np.roll(edge,1,axis=0)-edge
        nxt=np.roll(edge,-1,axis=0)-edge
        # Uniform diffusion also opens up extremely short corner edges.
        edge+=.215*influence[:,None]*(prev+nxt)
    delta[:len(loop)]=edge-skin_points[loop]
    for _ in range(24):
        shift=delta[near].sum(axis=1)/(degree[:,None]+.15)
        delta[len(loop):-1]=shift[len(loop):]
    for i,dv in zip(ids,delta):
        if np.linalg.norm(dv)>.005 and i not in jambs:
            jambs[i]=support.find_nearest(skin_points[i]+dv)[0]

fair_joint("Bonnet",23)
# Preserve the square three-panel junction at the front. Redistribute
# longitudinal rows in an elevated front view and cast back onto the skin.
def lamp_frame(s):
    return Vector((-1855,650*s,710)),Vector((-.615,.195*s,.764)).normalized()

LAMP_RU,LAMP_RW=114.,136.
uncut_fender=None

def front_joint():
    global uncut_fender
    bumper=next(contours(panels['Nose']))
    wing={i for f in panels['Shell'] for i in f}
    for i,(x,y,z) in enumerate(skin_points):
        a=abs(y)
        if x>-1290 or z<380 or a>823:continue
        h=.59*x+.81*z
        r=min(1,a/440)
        top=-694+141*r*r
        bottom=-757+.38*(a-457)
        fade=1-ease((a-465)/290)
        offset=(-665+17*r*r-top)*fade
        dh=offset*np.clip((h-bottom)/(top-bottom) if h<top else (-90-h)/(-90-top),0,1)
        dy=(34-17*ease((h+620)/400))*r*ease((h+900)/155)*fade*ease((-1290-x)/275)
        # Keep the side seam straight, then turn it out below the lens.
        if i in bumper and i in wing and z>540 and a<823:
            if a<458:
                dy=np.interp(a,[440,447,452,454,456,457],[474,475,477,483,495,515])-a
                dh=np.interp(a,[440,442,444,447,450,452,454,456,457],[-648,-658,-669,-682,-697,-714,-729,-741,-748])-h
            else:
                dy=58*(1-ease((a-457)/307))
                dh=-750+123*((a-457)/366)**3.1-h
        if abs(dh)+abs(dy)<.01:continue
        hit=support.ray_cast((x+.59*dh-405,y+np.sign(y)*dy,z+.81*dh+295),(.81,0,-.59))[0]
        if hit:jambs[i]=hit
    # Space the surrounding quads on the original surface with the new
    # three-way junction pinned. This also keeps the bumper rows ordered.
    fixed=set(bumper)|{i for c in contours(panels['Front return']) for i in c}|set(next(contours(panels['Bonnet'])))
    points=skin_points.copy()
    for i,p in jambs.items():points[i]=p
    free=[i for i,(x,y,z) in enumerate(points) if i not in fixed and
          x<-1480 and 320<abs(y)<(885 if i in wing else 808) and 435<z<835 and len(neighbors[i])==4]
    adjacent=np.array([sorted(neighbors[i]) for i in free])
    for _ in range(22):
        targets=.35*points[free]+.65*points[adjacent].mean(axis=1)
        for i,q in zip(free,targets):
            points[i]=support.find_nearest(q)[0]
    for i in free:jambs[i]=Vector(points[i])
    # Snapshot the uncut Class-A fender surface so the conforming fender opening,
    # rubber gasket, glass lens and inner bezel lie 100% flush on the 3D wing.
    uncut_fender=BVHTree.FromPolygons(points.tolist(),[list(p.vertices) for p in me.polygons])
front_joint()
# Split the light band on the exact same loops as the deck and bumper.
# The wraparound lenses taper into the lower joint at their outer ends.
band={i for name in ('Rear reflector','Tail light L','Tail light R') for face in panels[name] for i in face}
row=band & {i for f in panels['Rear bumper'] for i in f}
remaining=band.copy()
for k in range(5):
    for i in row:
        x,y,z=skin_points[i]
        f=k/4
        yy=abs(y)
        width=yy-43*ease((yy-535)/204)*f**2.4
        height=548-4*ease((yy-500)/246)+101*f
        hit=support.ray_cast((2600,np.sign(y)*width,height),(-1,0,0))[0]
        if hit:jambs[i]=hit
    remaining-=row
    row={j for i in row for j in neighbors[i]} & remaining
assert not remaining
# Radius the top outboard lens corners along the original rear surface.
for name in ('Tail light L','Tail light R'):
    loop=next(contours(panels[name]))
    for _ in range(4):
        changes={}
        for k,i in enumerate(loop):
            p=jambs[i]
            weight=ease((abs(p.y)-630)/55)*ease((p.z-582)/54)
            if weight:
                a,b=jambs[loop[k-1]],jambs[loop[(k+1)%len(loop)]]
                q=p.lerp((a+b)*.5,.5*weight)
                changes[i]=support.find_nearest(q)[0]
        jambs.update(changes)
# Shared edge loops are the seal paths, including the side returns.
for part,extra in [('Nose','Front return'),('Rear bumper','Back return')]:
    panels[part].extend(panels.pop(extra))
    body={i for name in ('Shell','Tail light L','Tail light R','Rear reflector') for f in panels[name] for i in f}
    for i in body & {i for f in panels[part] for i in f}:
        x,y,z=skin_points[i]
        if part=='Nose' and x>-1890 and abs(y)>790:
            target=563+.031*(x+1840)-.003*min(0,x+1830)**2
        elif part=='Rear bumper' and x<1800 and i not in band:
            target=545-.018*(x-1780)
        else:continue
        hit=support.ray_cast((x,np.sign(y)*1250,target),(0,-np.sign(y),0))[0]
        if hit and abs(hit.y)>730:jambs[i]=hit
    for loop in contours(panels[part]):
        # Relax the curve at the transition between cap and flank.
        for _ in range(5):
            moved={}
            for k,i in enumerate(loop):
                x,y,z=skin_points[i]
                if i not in body or not (-1920<x<-1720 or 1690<x<1900):continue
                a,b=loop[k-1],loop[(k+1)%len(loop)]
                q=Vector(jambs.get(i,skin_points[i]))
                u=Vector(jambs.get(a,skin_points[a]))
                v=Vector(jambs.get(b,skin_points[b]))
                q.z=.3*q.z+.7*u.lerp(v,(q-u).length/((q-u).length+(q-v).length)).z
                moved[i]=support.find_nearest(q)[0]
            jambs.update(moved)
        start=next(k for k,i in enumerate(loop) if i not in body)
        chain=[]
        for i in loop[start:]+loop[:start+1]:
            if i in body:
                chain.append(jambs.get(i,skin_points[i]))
            elif chain:
                if not fitted and len(chain)>1:pipe('Wing joint '+part,chain,2.65,trim,'Seals')
                chain=[]
for suffix in ('L','R'):
    fair_joint("Door "+suffix,12)
    # Distribute the lower door joint across adjacent rows, fading to zero
    # before reaching the separate rocker and wheel lips.
    for i in {i for f in panels["Door "+suffix] for i in f}:
        x,y,z=jambs.get(i,skin_points[i])
        if z<465:
            offset=22*np.clip((465-z)/140,0,1)
            hit=support.ray_cast((x,1450*np.sign(y),z-offset),(0,-np.sign(y),0))[0]
            if hit:jambs[i]=hit
# Round the glass corners on the same skin as the painted returns.
fair_joint('Windshield',19)
fair_joint('Backlight',17)

if fitted:
    support = uncut_fender = fit_body.rebuild(me, jambs, panels, tree, original, out)

# Cut pure-quad conforming headlamp openings directly in Shell on the uncut Class-A
# fender surface so every surrounding quad has zero normal dent or sawtooth crease.
def cut_headlamp_openings():
    fixed_seams={i for name in ('Nose','Bonnet') for i in next(contours(panels[name]))}
    next_vid=len(me.vertices)
    def vpos(i):
        return Vector(jambs[i]) if i in jambs else me.vertices[i].co*1000
    for s in (-1,1):
        center,axis=lamp_frame(s)
        u=axis.cross(Vector((0,0,1))).normalized()
        w=axis.cross(u)
        def polar(p):
            d=Vector(p)-center
            du,dw=d.dot(u)/LAMP_RU,d.dot(w)/LAMP_RW
            return float(np.hypot(du,dw)),float(np.arctan2(dw,du))
        shell_fs=panels['Shell']
        cut=set()
        for fi,f in enumerate(shell_fs):
            if s*np.mean([vpos(v).y for v in f])<400:continue
            rhos=[polar(vpos(v))[0] for v in f]
            if min(rhos)<1.03 or np.mean(rhos)<1.06:cut.add(fi)
        changed=True
        while changed:
            changed=False
            use={}
            for fi in cut:
                f=shell_fs[fi]
                for a,b in zip(f,f[1:]+f[:1]):
                    key=(min(a,b),max(a,b))
                    use[key]=use.get(key,0)+1
            for fi,f in enumerate(shell_fs):
                if s*np.mean([vpos(v).y for v in f])<400:continue
                shared=sum(1 for a,b in zip(f,f[1:]+f[:1]) if use.get((min(a,b),max(a,b)),0)>0)
                if fi not in cut and shared>=3:cut.add(fi);changed=True
                elif fi in cut and shared<=1:cut.remove(fi);changed=True
        loop=next(contours([shell_fs[fi] for fi in cut]))
        keep=[f for fi,f in enumerate(shell_fs) if fi not in cut]
        loop_set=set(loop)
        outer=({v for f in keep for v in f if any(q in loop_set for q in f)}-loop_set)-fixed_seams
        keep_adj=defaultdict(set)
        for f in keep:
            for a,b in zip(f,f[1:]+f[:1]):
                keep_adj[a].add(b);keep_adj[b].add(a)
        for _ in range(8):
            relaxed=[uncut_fender.find_nearest(.5*vpos(loop[k])+.25*(vpos(loop[k-1])+vpos(loop[(k+1)%len(loop)])))[0]
                     for k in range(len(loop))]
            for v,p in zip(loop,relaxed):jambs[v]=p
            out_upd={}
            for v in outer:
                nb=list(keep_adj[v])
                if nb:out_upd[v]=uncut_fender.find_nearest(vpos(v).lerp(sum((vpos(q) for q in nb),Vector())/len(nb),.35))[0]
            jambs.update(out_upd)
        pol=[polar(vpos(v)) for v in loop]
        rho0=np.array([r for r,_ in pol])
        th0=np.unwrap([t for _,t in pol]+[pol[0][1]])[:-1]
        ths=th0.copy()
        step=2*pi/len(loop)*np.sign(np.unwrap([pol[0][1],pol[1][1],pol[2][1]])[-1]-pol[0][1])
        for _ in range(10):
            prev=np.roll(ths,1)+np.where(np.arange(len(ths))==0,-len(ths)*step,0)
            nxt=np.roll(ths,-1)+np.where(np.arange(len(ths))==len(ths)-1,len(ths)*step,0)
            ths=.5*ths+.25*(prev+nxt)
        ring1,ring2=[],[]
        for r0,t0,ts in zip(rho0,th0,ths):
            r1,t1=mix(r0,.998,.56),mix(t0,ts,.6)
            p1=uncut_fender.ray_cast(center+(u*cos(t1)*LAMP_RU+w*sin(t1)*LAMP_RW)*r1+axis*260,-axis)[0]
            p2=uncut_fender.ray_cast(center+(u*cos(ts)*LAMP_RU+w*sin(ts)*LAMP_RW)*.998+axis*260,-axis)[0]
            jambs[next_vid]=p1;ring1.append(next_vid);next_vid+=1
            jambs[next_vid]=p2;ring2.append(next_vid);next_vid+=1
        m=len(loop)
        for k in range(m):
            k1=(k+1)%m
            keep.append((loop[k],loop[k1],ring1[k1],ring1[k]))
            keep.append((ring1[k],ring1[k1],ring2[k1],ring2[k]))
        panels['Shell']=keep
cut_headlamp_openings()
if fitted:
    from fit_joints import open_gaps
    rims = open_gaps(panels,jambs)

doors={}
for name,fs in panels.items():
    ids=list(dict.fromkeys(i for f in fs for i in f))
    local={a:i for i,a in enumerate(ids)}
    pts={i:jambs[i] if i in jambs else me.vertices[i].co*1000 for i in ids}
    if fitted:
        pts.update(rims.get(name,{}))
    win='glass' in name or name in ('Windshield','Backlight')
    door=name in ('Door L','Door R')
    group='Glazing' if win else 'Doors' if door else 'Body'
    mat=glass if win else trim if 'pillar' in name else paint
    if name.startswith(('Rear reflector','Tail light')):
        mat=ruby
        group='Lighting'
    contours_here=list(contours(fs))
    origin=(-686,810 if name.endswith('R') else -810,600) if door else (0,0,0)
    ob=obj(name,[pts[i] for i in ids],[[local[i] for i in f] for f in fs],mat,group,origin=origin)
    shell(ob,6,.24 if fitted and name in rims else 1.25)
    if door:doors[name[-1]]=ob
    if 'pillar' in name:
        ring=contours_here[0]
        rad=3.2 if name.startswith('Vent pillar') else 8
        for u,v in zip(ring,ring[1:]+ring[:1]):
            p,q=pts[u],pts[v]
            if abs(p.x-q.x)>abs(p.z-q.z):
                parent(pipe(name+' return',[p,q],rad,trim,'Seals'),ob)
    if fitted and name in rims:continue
    if name.startswith('Sill '):
        # Stop the seam at the arch returns; the lower edge is open below.
        edge_points=[pts[i] for i in contours_here[0] if pts[i].z>211 and -730<pts[i].x<575]
        edge_points.sort(key=lambda p:p.x)
        parent(pipe(name+' reveal',edge_points,1.9,trim,'Seals'),ob)
    elif name not in ('Shell','Nose','Rear bumper') and 'pillar' not in name:
        for loop in contours_here:
            path=[pts[i] for i in loop]
            if name in ('Windshield','Backlight'):
                # Seat the rubber in the opening so it clears the roof by 2 mm.
                path=[Vector(q)-support.find_nearest(q)[1]*6 for q in path]
            seal_r=3.2 if name.startswith(('Vent glass','Door glass')) else (5.5 if name.startswith('Quarter glass') else (8 if win else 2.7))
            parent(pipe(name+' seal',path,seal_r,trim,'Seals',True),ob)
bpy.data.objects.remove(base,do_unlink=True)
for ob in list(scene.objects):
    if ob.name.startswith(('Door glass ','Vent glass ','Vent pillar ')) and ob.type=='MESH':
        parent(ob,doors[ob.name[-1]])

# Parametric accessories. Sweep profiles use continuous rings of quads.
def grid(name,rows,mat,group,wrap=False,closed=False,sub=1,origin=(0,0,0)):
    n,k=len(rows),len(rows[0])
    fs=[]
    for i in range(n-1+closed):
        for j in range(k-1+wrap):
            a=i*k; b=(i+1)%n*k; h=(j+1)%k
            fs.append([a+j,b+j,b+h,a+h])
    ob=obj(name,[p for row in rows for p in row],fs,mat,group,sub,origin)
    bm=bmesh.new()
    bm.from_mesh(ob.data)
    bmesh.ops.recalc_face_normals(bm,faces=list(bm.faces))
    bm.to_mesh(ob.data)
    bm.free()
    return ob

def block(name,center,half,mat,group,r=4,angle=0):
    pts=[(x*half[0],y*half[1],z*half[2]) for z in (-1,1) for x,y in [(-1,-1),(1,-1),(1,1),(-1,1)]]
    fs=[[3,2,1,0],[4,5,6,7]]+[[i,(i+1)%4,(i+1)%4+4,i+4] for i in range(4)]
    o=obj(name,pts,fs,mat,group)
    o.location=Vector(center)*.001
    o.rotation_euler.y=angle
    md=o.modifiers.new('Fillet','BEVEL')
    md.segments=4
    md.width=min(*half,r)*.00097
    o.modifiers.new('Normals','WEIGHTED_NORMAL')
    return o

def lathe(name,center,axis,profile,mat,group,res=48,closed=True,stretch=1):
    ax=Vector(axis).normalized()
    u=ax.cross(Vector((0,0,1))).normalized()
    w=ax.cross(u)
    rows=[[Vector(center)+ax*h+(u*cos(t)+w*sin(t)*stretch)*r for h,r in profile]
          for t in np.arange(res)*2*pi/res]
    return grid(name,rows,mat,group,closed,True,1,center)

# Each tyre is the assembly root, with its pivot on the axle.
for s,side_name in [(1,'R'),(-1,'L')]:
    for x,axle in [(-1230,'Front'),(1125,'Rear')]:
        name=axle+' '+side_name
        g='Wheel | '+name
        center=Vector((x,s*742,332))
        def turn(title,profile,mat,segments=48):
            if title=='Alloy rim':
                profile=[(h,r*1.115) for h,r in profile]
            return lathe(title+' '+name,center,(0,s,0),profile,mat,g,segments)
        tread=[(-123,219),(-128,248),(-128,285),(-115,316),(-100,330),(-82,332)]
        for y in (-57,-19,19,57):
            tread.extend([(y-6,333),(y-4,333),(y-3,326),(y+3,326),(y+4,333),(y+6,333)])
        tread.extend([(82,332),(100,330),(115,316),(129,281),(128,248),(123,219)])
        # Outer lip radius measured at 76% of the tyre radius on both sheets.
        tread=[(h,np.interp(r,[219,248,285,316,333],[246,265,292,316,333])) for h,r in tread]
        wheel=turn('Tyre',tread,tire,64)
        turn('Bead',[(128,265),(131,266),(131,268),(128,270)],tire)
        turn('Alloy rim',[(-112,222),(119,226),(127,227),(131,224),(131,217),(126,213),(112,212),(100,199),(77,199),(72,211),(-112,211)],silver,64)
        turn('Brake disc',[(26,3),(26,169),(32,179),(48,179),(49,4)],steel)
        turn('Hub',[(40,2),(40,71),(100,75),(127,60),(132,42),(132,2)],silver)
        turn('Centre medallion',[(132,1),(132,35),(137,34),(138,1)],steel)
        block('Caliper '+name,(x-140,s*811,336),(32,30,77),ruby,g,17)
        for k in range(5):
            t=k*2*pi/5+.21
            def spoke_pos(r,u,h):
                return center+Vector((r*cos(t)-u*sin(t),s*h,r*sin(t)+u*cos(t)))
            rows=[]
            for r,w,h,skew in [(45,48,122,0),(65,46,126,0),(109,31,128,3),(171,27,121,7),(208,33,113,10),(231,45,114,12),(244,49,116,12)]:
                rows.append([spoke_pos(r,w*i+skew,h+j) for i,j in [(-1,-38),(-1,-10),(-.82,-2),(0,2),(.82,-2),(1,-10),(1,-38),(0,-45)]])
            grid('Spoke '+name,rows,silver,g,True,sub=2,origin=center)
            lathe('Lug bore',spoke_pos(52,0,128),(0,s,0),[(-8,2),(-7,13),(3,13),(4,2)],dark,g,16)
            lathe('Stud',spoke_pos(52,0,132),(0,s,0),[(-6,1),(-6,8),(4,8),(4,1)],silver,g,8)
        for child in list(collection(g).objects):
            if child!=wheel:parent(child,wheel)
        # Inner arch liners remain attached to the chassis.
        rows=[]
        for t in np.linspace(-.4,pi+.4,37):
            rows.append([(x+362*cos(t),s*y,333+362*sin(t)) for y in (490,540,792,834)])
        shell(grid('Liner '+name,rows,dark,'Body'),3)
        lathe('Wheelhouse '+name,(x,s*545,332),(0,s,0),
              [(-12,.2),(-12,350),(-10,369),(0,370),(3,360),(3,.2)],dark,'Body',48)
block('Floor pan',(0,0,210),(1530,545,28),dark,'Body',21)
block('Cabin tub',(0,0,407),(765,737,168),dark,'Body',60)
# Reproject fittings onto the finished panels, including the curved bumpers.
verts=[];polys=[]
for ob in scene.objects:
    if ob.type!='MESH' or ob.name not in ('Shell','Nose','Rear bumper','Bonnet','Door R','Engine lid','Tail light R','Tail light L','Rear reflector'):continue
    offset=len(verts)
    verts.extend([tuple((ob.matrix_basis@p.co)*1000) for p in ob.data.vertices])
    polys.extend([[offset+i for i in f.vertices] for f in ob.data.polygons])
skin=BVHTree.FromPolygons(verts,polys)
def project(p,n):
    hit=skin.ray_cast(p,n)[0]
    if hit is None or (abs(p[0])==2600 and hit.x*p[0]<0):raise ValueError(p)
    return hit
def badge(name,center,half,mat,group,projector,relief,rounding=5):
    # Individual quad patches follow the skin with a filleted perimeter.
    a,b=half
    r=min(a*.85,b*.85,rounding)
    def spans(length):
        return np.r_[-length,-length+.22*r,np.linspace(-length+r,length-r,max(3,int(length/17)+2)),length-.22*r,length]
    rows=[]
    for x in spans(a):
        row=[]
        for y in spans(b):
            u=max(0,abs(x)-a+r)
            v=max(0,abs(y)-b+r)
            dx=x-np.sign(x)*u*(1-sqrt(1-.5*(v/r)**2))
            dy=y-np.sign(y)*v*(1-sqrt(1-.5*(u/r)**2))
            row.append(projector(center[0]+dx,center[1]+dy,relief+1.5*(1-(x/a)**2)*(1-(y/b)**2)))
        rows.append(row)
    if projector==nose:
        rows.reverse()
    if projector.__name__=='flank_point' and s>0:
        rows.reverse()
    ob=grid(name,rows,mat,group,sub=1,origin=projector(*center,0))
    return shell(ob,relief+3,1.6)

def nose(y,z,h):
    return (project((-2600,y,z),(1,0,0)).x-h,y,z)
def rear(y,z,h):
    return (project((2600,y,z),(-1,0,0)).x+h,y,z)
def deck(x,y,h):
    return (x,y,project((x,y,1700),(0,0,-1)).z+h)

clear_lens=material('Headlight cover',(.68,.76,.82),.1,.09)
projector_glass=material('Projector lens',(.045,.068,.085),.52,.12)
for s,suffix in [(1,'R'),(-1,'L')]:
    door=doors[suffix]
    def flank_point(x,z,h):
        return (x,s*(project((x,1300,z),(0,-1,0)).y+h),z)
    recess=badge('Handle cup '+suffix,(379,775),(93,23),steel,'Doors',flank_point,3,27)
    parent(recess,door)
    handle=block('Pull '+suffix,flank_point(378,785,24),(81,16,11),paint,'Doors',13)
    parent(handle,door)
    for xx in (312,443):
        parent(block('Handle foot',flank_point(xx,785,9),(13,16,12),paint,'Doors',9),handle)
    badge('Side repeater '+suffix,(-754,711),(38,15),amber,'Lighting',flank_point,7,14)
    # Aerodynamic door mirror mounted forward at the front triangle corner.
    stem=pipe('Mirror foot '+suffix,[(-456,s*782,878),(-452,s*851,911),(-435,s*889,959)],31,trim,'Doors')
    parent(stem,door)
    profile=[(-100,4),(-96,36),(-72,79),(-38,106),(13,116),(47,113),(57,109),(58,102),(52,96)]
    housing=lathe('Mirror '+suffix,(-428,s*925,976),(1,0,0),profile,paint,'Doors',32,False,.614)
    parent(housing,door)
    parent(lathe('Mirror bezel',(-428,s*925,976),(1,0,0),[(42,4),(50,104),(60,103),(61,94),(58,2)],trim,'Doors',32,True,.61),housing)
    parent(lathe('Mirror plate',(-428,s*925,976),(1,0,0),[(60,.1),(60,25),(61,96),(64,94),(68,19),(68,.1)],silver,'Doors',32,True,.61),housing)
    if fitted:
        # The reference mirror sits further aft, close to the vent divider.
        for part in (stem,housing):
            part.location += Vector((.154,-s*.026,-.021))
    center,axis=lamp_frame(s)
    u=axis.cross(Vector((0,0,1))).normalized()
    w=axis.cross(u)
    n_ang=64
    thetas=np.arange(n_ang)*2*pi/n_ang
    rhos=np.linspace(0,1.02,25)
    h_grid=np.zeros((n_ang,len(rhos)))
    for ti,t in enumerate(thetas):
        d_dir=u*cos(t)*LAMP_RU+w*sin(t)*LAMP_RW
        for ri,rho in enumerate(rhos):
            hit=uncut_fender.ray_cast(center+d_dir*rho+axis*260,-axis)[0]
            h_grid[ti,ri]=(hit-center).dot(axis) if hit else 0.
    # Harmonically smooth interior samples while keeping the outer rim pinned
    # to the exact 3D fender surface so the lens cover is optically smooth and flush.
    h_grid[:,0]=h_grid[:,1].mean()
    for _ in range(5):
        h_grid[:,1:-3]=.5*h_grid[:,1:-3]+.25*(np.roll(h_grid,1,0)[:,1:-3]+np.roll(h_grid,-1,0)[:,1:-3])
        h_grid[:,1:-3]=.5*h_grid[:,1:-3]+.25*(h_grid[:,:-4]+h_grid[:,2:-2])
        h_grid[:,0]=h_grid[:,1].mean()
    def surf_h(ti,rho):
        return float(np.interp(rho,rhos,h_grid[ti]))
    def lamp_ring(title,profile,mat):
        rows=[]
        for ti,t in enumerate(thetas):
            d_dir=u*cos(t)*LAMP_RU+w*sin(t)*LAMP_RW
            rows.append([center+d_dir*rho+axis*(surf_h(ti,min(1.02,rho))+dh) for rho,dh in profile])
        return grid(title+' '+suffix,rows,mat,'Lighting',True,True,1,center)
    glass_outer=[(rho,.05+.75*(1-min(1,rho/.97)**2)**1.5) for rho in (.003,.16,.34,.52,.68,.82,.91,.965)]+[(.978,-1.3)]
    glass_inner=[(rho,dh-2.3) for rho,dh in reversed(glass_outer)]
    cover=lamp_ring('Headlamp glass',glass_outer+glass_inner,clear_lens)
    parent(lamp_ring('Lens rubber',[(1.004,-1.5),(.999,.22),(.987,.35),(.974,.2),(.968,-1.4),(.962,-8.0),(.990,-9.0),(1.004,-5.0)],trim),cover)
    parent(lamp_ring('Chrome bezel',[(.972,-2.4),(.955,-2.9),(.90,-8.5),(.83,-19.0),(.81,-25.0),(.85,-32.0),(.95,-30.0),(.972,-11.5)],silver),cover)
    parent(lamp_ring('Reflector',[(.004,-38.5),(.28,-38.0),(.58,-35.5),(.76,-28.5),(.835,-19.5),(.835,-24.0),(.76,-33.0),(.28,-42.5),(.004,-42.5)],silver),cover)
    parent(lamp_ring('Headlamp housing',[(.004,-46.0),(.50,-45.5),(.86,-37.5),(.975,-16.0),(.992,-7.0),(.980,-7.0),(.960,-16.5),(.84,-35.5),(.50,-43.5),(.004,-44.0)],dark),cover)
    # Forward-aimed upper low-beam projector and lower concave high-beam reflector recessed behind the flush glass.
    beam=Vector((-.89,.08*s,.449)).normalized()
    bu=beam.cross(Vector((0,0,1))).normalized()
    bw=beam.cross(bu)
    def optic_lathe(title,origin,profile,mat,res=48):
        rows=[]
        for t in np.arange(res)*2*pi/res:
            radial=bu*cos(t)+bw*sin(t)
            row=[]
            for h,r in profile:
                pt=Vector(origin)+beam*h+radial*r
                d=pt-center
                du,dw=d.dot(u)/LAMP_RU,d.dot(w)/LAMP_RW
                rho=min(1.02,float(np.hypot(du,dw)))
                ang=(float(np.arctan2(dw,du))%(2*pi))/(2*pi)*n_ang
                ai=int(ang)%n_ang
                ceiling=mix(surf_h(ai,rho),surf_h((ai+1)%n_ang,rho),ang-int(ang))-5.2
                cur=d.dot(axis)
                if cur>ceiling:pt-=axis*(cur-ceiling)
                row.append(pt)
            rows.append(row)
        return parent(grid(title+' '+suffix,rows,mat,'Lighting',True,True,1,origin),cover)
    up=(Vector((0,0,1))-axis*axis.z).normalized()
    c_surf=center+axis*float(h_grid[:,0].mean())
    p_org=c_surf+up*45+axis*(-27)
    optic_lathe('Projector surround',p_org,[(-12,1),(-10,41),(7,41),(10,38),(7,32),(-8,1)],steel)
    optic_lathe('Projector trim',p_org,[(5,36),(10,37),(12,33),(7,30)],silver)
    optic_lathe('Projector lens',p_org,[(-2,.2),(1,30),(8,29),(16,18),(18,.2)],projector_glass)
    h_org=c_surf+up*(-46)+axis*(-26)
    optic_lathe('High beam surround',h_org,[(-13,1),(-11,44),(6,44),(9,41),(6,36),(-9,1)],silver)
    optic_lathe('High beam trim',h_org,[(4,39),(9,40),(11,37),(6,35)],silver)
    optic_lathe('High beam lens',h_org,[(-10,.2),(-10,24),(2,35),(6,35),(0,24),(-5,12),(-6,6.5),(-1,5.5),(2,4),(2.5,.2)],silver)
    washer,washer_n=skin.ray_cast(Vector((-2300,s*646,818)),(.81,0,-.59))[:2]
    lathe('Washer '+suffix,washer,washer_n,[(-6,1),(-5,15),(5,15),(10,10),(11,1)],trim,'Lighting',32)
    badge('Buffer '+suffix,(s*562,399),(29,58),trim,'Trim',nose,38,9)
    for title,y,z,w,h,mat in [('Brake duct',311,279,145,44,dark),('Blinker',652,398,77,37,amber),('Driving lamp',431,398,95,37,optic)]:
        badge(title+' rim '+suffix,(s*y,z),(w+6,h+5),trim,'Lighting',nose,6,16)
        badge(title+' '+suffix,(s*y,z),(w,h),mat,'Lighting',nose,13,14)
    for z in (263,286):
        pipe('Duct vane',[nose(t*s,z,19) for t in range(189,440,10)],4,steel,'Lighting')
    badge('Reverse '+suffix,(s*389,598),(45,17),optic,'Lighting',rear,5,5)
    lathe('Tailpipe '+suffix,(2005,s*492,242),(1,0,0),[(-155,60),(96,60),(103,57),(111,51),(104,49),(-155,49)],silver,'Exhaust',32,True,.77)
    lathe('Tailpipe bore',(2005,s*492,242),(1,0,0),[(-35,.1),(85,.1),(86,18),(87,51),(87,55),(-35,54)],dark,'Exhaust',32,True,.77)


for proj,z in [(nose,386),(rear,388)]:
    badge('Plate holder',(0,z),(267,62),trim,'Trim',proj,9,12)
    badge('Plate',(0,z),(259,55),optic,'Trim',proj,15,9)
    lettering=bpy.data.curves.new('Registration','FONT')
    lettering.body='S  •  P 1993'
    lettering.align_x='CENTER'
    lettering.align_y='CENTER'
    lettering.size=.095
    lettering.extrude=.001
    lettering.materials.append(trim)
    plate=bpy.data.objects.new('Registration',lettering)
    collection('Trim').objects.link(plate)
    sign=-1 if proj==nose else 1
    plate.location=Vector(proj(0,z,20))*.001
    plate.rotation_euler=(pi/2,0,sign*pi/2)
    if fitted:
        bpy.context.view_layer.update()
        glyphs = bpy.data.meshes.new_from_object(plate.evaluated_get(bpy.context.evaluated_depsgraph_get()))
        world = plate.matrix_world.copy()
        for vertex in glyphs.vertices:
            q = (world@vertex.co)*1000
            q.x = proj(q.y,q.z,18+vertex.co.z*1000)[0]
            vertex.co = world.inverted()@(q*.001)
        glyphs.update()
        text_mesh = bpy.data.objects.new('Plate text',glyphs)
        collection('Trim').objects.link(text_mesh)
        text_mesh.matrix_world = world
        bpy.data.objects.remove(plate,do_unlink=True)
    for h in (z-55,z+55):
        pipe('Plate edge',[proj(y,h,16) for y in range(-245,246,10)],2,trim,'Trim')
# Trace the lower lip around the corner to the wheel opening. Cast
# radially to avoid the grazing angle of a front-only projection.
for part,sign,x0,z0 in [('Nose',-1,-1490,245),('Rear bumper',1,1400,319)]:
    border=[]
    for t in np.linspace(-1.456,1.456,181):
        direction=Vector((sign*cos(t),sin(t),0))
        p=Vector((x0,0,z0))+direction*1450
        q=skin.ray_cast(p,-direction,1000)[0]
        if q is None:continue
        border.append(q+direction*1.2)
    # End precisely on the open edge instead of stopping one sample short.
    for index,side in [(0,-1),(-1,1)]:
        q=border[index]
        lo,hi=0,40
        for _ in range(12):
            step=(lo+hi)/2
            hit=skin.ray_cast((q.x-sign*step,side*1250,z0),(0,-side,0),600)[0]
            if hit:
                lo=step
                border[index]=hit+Vector((0,side*1.2,0))
            else:hi=step
    pipe('Lower reveal '+part,border,1.85,steel,'Trim')

badge('Deck vent',(1652,0),(135,408),trim,'Trim',deck,6,46)
for x in range(1532,1774,22):
    pipe('Deck slat',[deck(x,y,12) for y in range(-384,385,16)],7,paint,'Trim')
badge('Crest',(-1784,0),(34,26),amber,'Trim',deck,3,16)
# Upholstery and cockpit visible through the separate smoked panes.
leather=material('Graphite leather',(.036,.044,.053),.02,.54)
insert=material('Stone perforated leather',(.195,.158,.124),0,.57)
def soft(name,c,half,m,r,angle=0):
    o=block(name,c,half,m,'Cabin',r,angle)
    o.modifiers.remove(o.modifiers[-1])
    o.modifiers.new('Cushion','SUBSURF').levels=1
    return o
for s in (-1,1):
    y=s*362
    soft('Bucket back',(228,y,822),(86,242,300),leather,82,.19)
    soft('Lumbar panel',(148,y,820),(46,166,221),insert,44,.19)
    soft('Head restraint',(295,y,1145),(84,159,106),leather,77,.22)
    for dy in (-178,178):
        soft('Side bolster',(146,y+dy,810),(103,56,255),leather,54,.18)
    for z in (814,865,916,967):
        pipe('Seat piping',[(100+.19*(z-822),y+dy,z) for dy in (-139,0,139)],3,leather,'Cabin')
    parent(soft('Door liner',(-148,s*688,623),(476,51,198),leather,54),doors['R' if s>0 else 'L'])
    soft('Rear headrest',(738,y,938),(90,145,94),leather,69,.32)
soft('Dashboard',(-526,0,793),(178,671,84),leather,78)
soft('Instrument binnacle',(-446,-348,897),(136,261,79),leather,73)
soft('Parcel shelf',(1055,0,797),(376,600,59),leather,48)
soft('Tunnel console',(-88,0,554),(440,125,90),leather,66)
soft('Interior mirror',(-170,0,1170),(25,116,39),trim,23)
pipe('Mirror mount',[(-170,0,1170),(-155,0,1240)],11,trim,'Cabin')
hub=Vector((-266,-345,873))
ax=Vector((.89,0,.46)).normalized()
lathe('Steering wheel',hub,ax,[(18*cos(t),169+18*sin(t)) for t in np.arange(12)*pi/6],leather,'Cabin')
soft('Horn',hub,(40,81,55),leather,37,-.48)
for t in (0,pi,pi*1.5):
    pipe('Wheel spoke',[hub,hub+Vector((-.46*sin(t),cos(t),.89*sin(t)))*164],17,leather,'Cabin')
for m,opacity,tint in [(clear_lens,.12,(.98,.99,1,1)),(glass,.29,(.78,.87,.91,1)),(optic,.45,(.96,.98,1,1))]:
    nt=m.node_tree
    p=nt.nodes.get('Principled BSDF')
    p.inputs['Metallic'].default_value=.18
    mixnode=nt.nodes.new('ShaderNodeMixShader')
    transparent=nt.nodes.new('ShaderNodeBsdfTransparent')
    transparent.inputs[0].default_value=tint
    mixnode.inputs[0].default_value=opacity
    nt.links.new(transparent.outputs[0],mixnode.inputs[1])
    nt.links.new(p.outputs[0],mixnode.inputs[2])
    nt.links.new(mixnode.outputs[0],nt.nodes.get('Material Output').inputs[0])

# The 1996 drawing defines wheelbase, length and height. The 1994 sheet
# agrees with the FBX rear flare and supplies the transverse dimension.
def register_model():
    bpy.context.view_layer.update()
    old={ob:ob.matrix_world.copy() for ob in scene.objects}
    import sys
    sys.path.insert(0,str(root))
    from plan_registration import remap
    scene['plan_registration']='1996 length, height and wheelbase / 1994 width'
    # Bake the same world-space transformation on shared borders and seals.
    # Keep each assembly origin (hinge or axle) in the corresponding new location.
    new={}
    for ob,m in old.items():
        center=np.array(m.translation)
        mapped=remap(center[None,:])[0]
        wheel=next((c.name for c in ob.users_collection if c.name.startswith('Wheel | ')),None)
        if wheel:
            front='Front' in wheel
            sign=1 if wheel.endswith('R') else -1
            axle=np.array([-1.23 if front else 1.125,.742*sign,.332])
            target=np.array([-1.21 if front else 1.06,(.724 if front else .732)*sign,.320])
            factor=np.array([.320/.332,(.235 if front else .265)/.2557,.320/.332])
            mapped=target+(center-axle)*factor
        mat=m.copy()
        mat.translation=Vector(mapped)
        new[ob]=mat
        def convert(P):
            world=P@np.array(m.to_3x3()).T+center
            dest=target+(world-axle)*factor if wheel else remap(world)
            return (dest-mapped)@np.array(mat.to_3x3().inverted()).T
        if ob.type=='MESH':
            verts=ob.data.vertices
            coords=np.empty(len(verts)*3,dtype='f')
            verts.foreach_get('co',coords)
            verts.foreach_set('co',convert(coords.reshape(-1,3)).astype('f').ravel())
            ob.data.update()
        elif ob.type=='CURVE':
            for spline in ob.data.splines:
                for pt,q in zip(spline.points,convert(np.array([p.co[:3] for p in spline.points]))):
                    pt.co=(*q,1)
    for ob,mat in new.items():
        if ob.parent:ob.matrix_parent_inverse=new[ob.parent].inverted()
        ob.matrix_basis=mat
    bpy.context.view_layer.update()
if fitted:
    fit_body.review(scene, original, tree, panels, out)
else:
    register_model()

scene.world=bpy.data.worlds.new('Studio')
scene.world.color=(.105,.12,.145)
scene.render.engine='BLENDER_WORKBENCH'
sh=scene.display.shading
sh.studio_light='paint.sl'
sh.color_type='MATERIAL'
sh.show_cavity=True
sh.cavity_type='BOTH'
scene.render.resolution_percentage=100
scene.render.resolution_x=1100
scene.render.resolution_y=650
bpy.ops.object.camera_add()
cam=bpy.context.object
scene.camera=cam
cam.data.lens=60
render_out=Path('/tmp/blender-works/porsche_993')
render_out.mkdir(parents=True,exist_ok=True)
def look(name,pos,aim=(0,0,.65),ortho=0):
    cam.location=pos
    cam.rotation_euler=(Vector(aim)-cam.location).to_track_quat('-Z','Y').to_euler()
    cam.data.type='ORTHO' if ortho else 'PERSP'
    if ortho:cam.data.ortho_scale=ortho
    scene.render.filepath=str(render_out/(name+'.png'))
    bpy.ops.render.render(write_still=True)
if fitted:
    sh.light='MATCAP'
    sh.studio_light='check_reflection_horizontal.exr'
    sh.color_type='SINGLE'
    sh.single_color=(.9,.9,.9)
    sh.show_cavity=False
    look('glass_stripes',(-.65,-3,1.18),(.25,0,1.06),2.35)
    sh.studio_light='metal_carpaint.exr'
    look('pillar_a',(-.06,-2.6,1.18),(-.26,-.65,1.06),1.27)
    look('pillar_c',(1.55,-2.7,1.39),(.98,-.57,1.06),1.37)
    sh.studio_light='check_reflection_horizontal.exr'
    look('reflections',(-6.25,-6.3,3.15))
    look('reflections_back',(6.3,6.5,3.1))
    sh.light='STUDIO'
    sh.studio_light='paint.sl'
    sh.color_type='MATERIAL'
    sh.show_cavity=True
if fitted:
    sh.show_cavity=False
    look('bonnet',(-5.5,-.48,3.1),(-1.12,0,.78),2.9)
    look('lamp_joint',(-4,-.52,.93),(-1.95,-.57,.57),.91)
    sh.show_cavity=True
look('panels_back',(6.3,6.5,3.1))
look('panels_side',(0,8,.65),ortho=4.8)
look('panels',(-6.25,-6.3,3.15))
# Store an uncluttered viewport and a separate lighting rig.
bpy.ops.object.select_all(action='DESELECT')
bpy.context.view_layer.objects.active=bpy.data.objects['Shell']
for area in bpy.context.screen.areas:
    if area.type=='VIEW_3D':
        sp=area.spaces.active
        sp.shading.color_type='MATERIAL'
        sp.shading.studio_light='paint.sl'
        sp.overlay.show_overlays=True
        sp.overlay.show_extras=False
        sp.overlay.show_floor=False
        sp.overlay.show_relationship_lines=False
        sp.overlay.show_axis_x=False
        sp.overlay.show_axis_y=False
        sp.overlay.show_cursor=False
        sp.region_3d.view_location=(0,0,.65)
        sp.region_3d.view_rotation=cam.rotation_euler.to_quaternion()
        sp.region_3d.view_distance=6.4
        sp.clip_start=.005
scene.render.engine='CYCLES'
scene.cycles.samples=20 if fitted else 32
scene.cycles.transparent_max_bounces=12
scene.cycles.use_denoising=True
scene.cycles.max_bounces=5
studio=collection('Studio')
studio.objects.link(cam)
scene.collection.objects.unlink(cam)
ground=material('Graphite floor',(.13,.143,.16),.03,.43)
floor=obj('Studio ground',[(-30000,-30000,-1),(30000,-30000,-1),(30000,30000,-1),(-30000,30000,-1)],[(0,1,2,3)],ground,'Studio')
floor.hide_set(True)
def softbox(name,pos,size,width,power):
    data=bpy.data.lights.new(name,'AREA')
    data.shape='RECTANGLE'
    data.size=size
    data.size_y=width
    data.energy=power
    light=bpy.data.objects.new(name,data)
    studio.objects.link(light)
    light.location=pos
    light.rotation_euler=(Vector((0,0,.55))-light.location).to_track_quat('-Z','Y').to_euler()
    light.hide_set(True)
softbox('Key',(-2,-3,5),5,2.6,460)
softbox('Rim',(1,3,3.5),5,1,600)
softbox('Nose',(-5,1,2),3,1.4,250)
softbox('Flank',(3,-4,2.8),3,1.8,330)
scene.world.color=(.32,.36,.41)
scene.render.resolution_x=1500
scene.render.resolution_y=880
scene.render.filepath=str(render_out/'studio.png')
bpy.context.preferences.filepaths.save_version=0
bpy.ops.wm.save_as_mainfile(filepath=str(out/('993_fitted.blend' if fitted else '993_panels.blend')))
bpy.ops.render.render(write_still=True)
if fitted:
    look('studio_back',(6.3,6.5,3.1))
    look('windows',(-.59,-3.75,1.37),(.26,-.55,1.03),2.36)
