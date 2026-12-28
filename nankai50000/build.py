"""Nankai airport express. Metres, +Y towards Namba, rail top Z=0."""
from pathlib import Path
from math import asin, atan2, sin, cos, pi, sqrt, exp
import sys
import bpy
from mathutils import Vector

ROOT = Path(__file__).resolve().parent
OUT = ROOT / 'out'
REVIEW = Path('/tmp/blender-works/nankai50000')
OUT.mkdir(exist_ok=True)
REVIEW.mkdir(parents=True, exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.context.preferences.filepaths.save_version = 0
scene = bpy.context.scene
scene.unit_settings.system = 'METRIC'


def material(name, rgb, metal=0, rough=.32, glow=0):
    m = bpy.data.materials.new(name)
    if not m.use_nodes:
        m.use_nodes = True
    m.diffuse_color = (*rgb, 1)
    p = m.node_tree.nodes.get('Principled BSDF').inputs
    p['Base Color'].default_value = m.diffuse_color
    p['Metallic'].default_value = metal
    p['Roughness'].default_value = rough
    p['Coat Weight'].default_value = .45 if rough < .3 else 0
    p['Emission Color'].default_value = m.diffuse_color
    p['Emission Strength'].default_value = glow
    return m


blue = material('Rapi:t blue • mica', (.014,.014,.098), .51,.235)
edge = material('Indigo trim', (.032,.033,.143), .56,.26)
seal = material('Rubber', (.008,.009,.016))
steel = material('Cast steel', (.093,.104,.127), .64)
silver = material('Satin aluminium', (.62,.69,.76), .73,.21)
white = material('Ivory', (.87,.91,.93), .24,.22)
dark = material('Graphite', (.028,.033,.042), .42)
lamp = material('Projector', (1,.88,.68), .28,.16,2)
amber = material('Marker', (.54,.125,.046), .3,.18,.24)


def mesh(name, v, faces, mat, smooth=False, bevel=0):
    data = bpy.data.meshes.new(name)
    data.from_pydata(v, [], faces)
    data.update()
    ob = bpy.data.objects.new(name, data)
    group.objects.link(ob)
    ob.parent = parent
    data.materials.append(mat)
    if smooth:
        data.polygons.foreach_set('use_smooth', [True]*len(faces))
    if bevel:
        mod = ob.modifiers.new('Rolled edges', 'BEVEL')
        mod.width, mod.segments, mod.harden_normals = bevel, 3, True
    return ob


def grid(name, rows, mat, flip=False):
    n = len(rows[0])
    faces = [(i,i+1,i+n+1,i+n) for i in range(n*(len(rows)-1)) if (i+1)%n]
    return mesh(name, sum(rows, []), [f[::-1] for f in faces] if flip else faces, mat, True)


def box(name, pos, dims, mat, bevel=0):
    v = [(a*dims[0]/2,b*dims[1]/2,c*dims[2]/2)
         for c in (-1,1) for a,b in ((-1,-1),(1,-1),(1,1),(-1,1))]
    ob = mesh(name, v, [(0,3,2,1),(4,5,6,7)] +
              [(i,(i+1)%4,(i+1)%4+4,i+4) for i in range(4)], mat, bevel=bevel)
    ob.location = pos
    return ob


def rod(name, a, b, r, mat, n=16):
    axis = Vector(b)-Vector(a)
    v = [(r*cos(2*pi*i/n),r*sin(2*pi*i/n),z) for z in (0,axis.length) for i in range(n)]
    ob = mesh(name, v, [(i,(i+1)%n,(i+1)%n+n,i+n) for i in range(n)]
              + [tuple(reversed(range(n))),tuple(range(n,2*n))], mat, True)
    for p in ob.data.polygons[-2:]:
        p.use_smooth = False
    ob.location = a
    ob.rotation_euler = axis.to_track_quat('Z','Y').to_euler()
    return ob


def steps(a,b,n):
    return [a+(b-a)*i/n for i in range(n+1)]


# Horizontal sections. The face blends into parallel sides at Y=3.7.
profile = [(.27,1.15,.13),(.4,1.2,.09),(.92,1.25,.025),(1.13,1.27,0),
           (1.24,1.31,.01),(1.48,1.38,.055),(1.75,1.407,.094),
           (2.52,1.411,.17),(3.24,1.38,.335),(3.44,1.335,.46),
           (3.61,1.245,.64),(3.74,1.10,.88),(3.83,.87,1.16),
           (3.89,.6,1.52),(3.92,.28,2.05),(3.925,.045,2.6)]


def section(z):
    for (h,w,d),(H,W,D) in zip(profile,profile[1:]):
        if z <= H+1e-7:
            t = (z-h)/(H-h)
            return w+t*(W-w),d+t*(D-d)
    raise ValueError(z)


# The shell under the cab rises behind the globe. The central plate keeps
# its own straight generators, with a hard crease at each side.
def prow(z):
    a = (z-.27)/2.16
    return .175-.105*a, .265*a**2.12


def lip_height(y,z):
    # The blue ledge slopes up from the leading edge to the windshield.
    if 1.94<z<=2.43:
        return z-.124*((z-1.94)/.49)**2*max(0,min(1,(.52-y)/.255))
    return z


def shoulder_width(z):
    # Match the actual vertices at the first side panel, including the
    # straight waist between sill and header.
    levels = [(h,1.425 if h in (1.65,3.16) else section(h)[0])
              for h in (1.28,1.65,3.16,3.35,3.44,3.61)]
    for (h,w),(H,W) in zip(levels,levels[1:]):
        if h<=z<=H:
            return w+(W-w)*(z-h)/(H-h)
    return section(z)[0]


def fairing(s,t,z):
    width,depth = section(z)
    k,d = prow(min(z,2.43))
    lift = max(0,min(1,(z-1.18)/1.2))
    lift = lift*lift*(3-2*lift)
    if z>2.43:
        d += 1.55*sqrt((z-2.43)/1.495)
        k = min(k,width*.5)
    u = sin(t)
    x = k+(width-k)*u
    y = d+(3.7-d)*(.46*u+.54*(1-cos(t))**2)
    y += 1.11*lift*(1-exp(-u*7))*(1-u**3)
    # Blend the lower apron into the same cubic section as the lamp strip.
    # Only recess the hidden portion, leaving the cheeks uninterrupted.
    def fade(v):
        v = max(0,min(1,v))
        return v*v*(3-2*v)

    if 2.43<=z<3.515:
        x -= .36*u**4
    elif 1.28<=z<2.43:
        w = shoulder_width(z)
        x += (w-width)*u
        v = max(0,(y-1.533)/2.167)
        target = w-(w-1.10)*(1-v)**3
        x += (target-x)*fade((y-1.51)/.46)*fade((z-1.28)/.185)
        x -= .32*fade((y-1.38)/.56)*fade((z-1.465)/.24)
    return s*x,y,lip_height(y,z)


def globe(t,z,o=0):
    # Front hemisphere continuing aft into the cab shoulders.
    r = sqrt(max(0,1-((z-2.57)/1.355)**2))
    return (1.183+o)*r*sin(t),2.09-(1.53+o)*r*cos(t),z


def cab():
    zs = sorted(set(steps(.27,2.43,108)+[z for z,w,d in profile if z<=2.43]))
    zs = sorted(set(zs+[1.465]))
    grid('Central keel', [[fairing(s,0,z) for s in (-1,1)] for z in zs],blue)
    ts = steps(0,pi/2,96)
    grid('Blade seat', [[fairing(s,t,2.43) for s in (-1,1)]
                        for t in ts if fairing(1,t,2.43)[1]<.84],blue)
    upper = [2.43]+[z for z,w,d in profile if z>2.43]
    upper = sorted(upper+[3.5149,3.515])
    grid('Keel shoulder', [[fairing(s,0,z) for s in (-1,1)] for z in upper[3:]],blue)
    grid('Roof closure', [[fairing(s,t,3.925) for s in (-1,1)] for t in ts],blue)
    for s in (-1,1):
        grid('Compound nose',[[fairing(s,t,z) for t in ts] for z in zs],blue,s<0)
        # Upper backing is recessed inside the dome.
        grid('Cab backing', [[fairing(s,t,z) for t in ts] for z in upper[3:]],blue,s<0)
        grid('Cab liner', [[fairing(s,t,z) for t in ts if t>1.06] for z in upper[:4]],blue,s<0)
        for t in (.21,.78):
            grid('Apron seam', [[(x,y-.005,z) for x,y,z in
                                [fairing(s,v,h) for v in (t,t+.005)]]
                                for h in steps(.27,1.13,24)],dark,s<0)
        for z in (.38,.74,1.06,1.43,1.86):
            k,d = prow(z)
            rod('Keel fastener',(s*k,d+.055,z),(s*(k+.026),d+.036,z),.023,steel,12)
        for t in steps(.23,1.1,8):
            x,y,z = fairing(s,t,1.13)
            rod('Hinge',(x-s*.023,y-.05,z),(x+s*.023,y+.028,z),.029,edge)
        grid('Skirt joint', [[(x+s*.004,y-.006,z) for x,y,z in [fairing(s,t,z) for t in ts]] for z in (1.12,1.14)],edge,s<0)
    floor = [fairing(-1,t,.27) for t in reversed(ts)]+[fairing(1,t,.27) for t in ts]
    mesh('Skirt floor',floor,[tuple(reversed(range(len(floor))))],blue)
    grid('Keel joint', [[(s*prow(z)[0],prow(z)[1]-.002,z) for s in (-1,1)]
                        for z in (1.26,1.27)],dark)

    # Radius at the equator is independent of the width of the train.
    cockpit()
    # Split the globe at the sill and header. The band between them is
    # tessellated into glass, gaskets and painted pillars with shared edges.
    for name,lo,hi in [('Cab globe',1.21501,2.521),('Cab dome',3.293,3.92499)]:
        rows = []
        for a in steps(asin((lo-2.57)/1.355),asin((hi-2.57)/1.355),64):
            z = 2.57+1.355*sin(a)
            arc = [globe(t,z) for t in steps(-pi/2,pi/2,128)]
            rows.append([(-.72*cos(a),3.32,z)]+arc+[(.72*cos(a),3.32,z)])
        grid(name,rows,blue)
    def side_span(h):
        u = max(-1,min(1,(h+.012)/.86))
        half = .025+(.077+.038*u)*sqrt(1-u*u)
        return 1.259+.062*u,half

    for s in (-1,1):
        bands = [[] for j in range(6)]
        for h in steps(-1,1,80):
            z = 2.907+h*.386
            rounding = 1-sqrt(max(0,1-max(0,(abs(h)-.76)/.24)**2))
            wind = .924+.064*h-.059*rounding
            # Narrow, swept teardrop beside the driver's windshield.
            center,half = side_span(h)
            bounds = (0,wind-.022,wind,center-half-.018,center-half,center+half,center+half+.018)
            for j,(a,b) in enumerate(zip(bounds,bounds[1:])):
                bands[j].append([globe(s*t,z) for t in steps(a,b,(42,2,9,2,16,2)[j])])
        for j,rows in enumerate(bands):
            ob = grid(('Windshield','Seal','Pillar','Seal','Quarter light','Seal')[j],
                      rows,(screen,seal,blue,seal,screen,seal)[j],s<0)
            if j in (0,3,4,5):
                ob.data.materials.append(seal)
                ob.data.materials.append(blue)
                for f in ob.data.polygons:
                    h = abs((f.center.z-2.907)/.386)
                    if j!=0 and h>.875:
                        f.material_index = 2
                    elif j in (0,4) and h>(.817 if j==4 else .945):
                        f.material_index = 1
        rows = []
        for h in steps(-1,1,80):
            z = 2.907+h*.386
            center,half = side_span(h)
            a = center+half+.018
            rows.append([globe(s*t,z) for t in steps(a,pi/2,15)]+[(s*.72*sqrt(1-((z-2.57)/1.355)**2),3.32,z)])
        grid('Cab surround',rows,blue,s<0)
        grid('Interior side lining', [[(x-s*.012,y,z) for x,y,z in row[-2:]]
                                     for row in rows],wool,s>0)
        for t0,t1,z0,z1 in [(.23,.45,2.545,2.65),(.33,.68,2.65,2.65)]:
            path = [globe(s*(t0+(t1-t0)*u),z0+(z1-z0)*u,.043) for u in steps(0,1,8)]
            for a,b in zip(path,path[1:]):
                rod('Wiper',a,b,.011,seal)

        def blade(t,z):
            f = (z-2.49)/1.03
            x = 1.304-.314*f*f
            return s*(x+.107*t),1.918+.434*f+.038*t+.009*t*t,z

        def flank(x,z,v):
            # Cubic runout with zero slope where the side becomes straight.
            return x+(shoulder_width(z)-x)*(1-(1-v)**3)

        heights = sorted(steps(1.465,3.515,96)+[1.65,3.16,3.35,3.44])
        rows = []
        for z in heights:
            row = [blade(t,z) for t in steps(-1,1,10)]
            x,y,_ = row[-1]
            # The outboard panel flows aft to the full car section.
            row.extend([(s*flank(abs(x),z,v),y+(3.7-y)*v,z)
                        for v in steps(0,1,24)[1:]])
            row.insert(0,(row[0][0]*.91,row[0][1]+.35,z))
            rows.append(row)
        grid('Lamp blade',rows,blue,s<0)
        for j in (0,-1):
            mesh('Fin return',rows[j]+[(s*.6,3.7,heights[j])],
                 [tuple(range(len(rows[j])+1))],blue)
        for z,m in [(2.065,lamp),(2.505,amber),(2.945,silver)]:
            x,y,_ = blade(0,z)
            for r,a,b,mat in [(.092,.09,-.024,seal),(.077,-.024,-.032,steel),(.06,-.032,-.037,m)]:
                rod('Lamp stack',(x,y+a,z),(x,y+b,z),r,mat,40)
            rows = []
            outer,base,_ = blade(1,z)
            for u in steps(0,.995,32):
                radius = .067*(1-u*u)
                surface = flank(abs(outer),z,(.015+u*1.06)/(3.7-base))
                rows.append([(s*(surface-.042+.028*sin(u*pi)+radius*cos(t)),
                              base+.015+u*1.06,z+radius*sin(t)) for t in steps(0,2*pi,24)])
            grid('Torpedo trim',rows,blue,s>0)

    centre_blade()


def centre_blade():
    # Front and trailing edges are independent. The web is broad in profile
    # but narrow head-on, and its ends are seated in the prow and dome.
    sections = []
    for z in steps(2.0,2.43,24)[:-1]:
        front = prow(z)[1]-.009
        sections.append((front,lip_height(front,z),front+.019,lip_height(front+.019,z)))
    for z in steps(2.43,3.33,90):
        t = (z-2.43)/.9
        skin = globe(0,z)[1]
        gap = .052-.013*t
        depth = .056+.204*(1-t)**2
        sections.append((skin-gap-depth,z-.124*(1-t)**5,skin-gap,z))
    for a in steps(asin(.76/1.355),1.51,72)[1:]:
        y = 2.09-1.53*cos(a)
        z = 2.57+1.355*sin(a)
        t = (a-asin(.76/1.355))/(1.51-asin(.76/1.355))
        blend = min(1,5*t)
        blend = blend*blend*(3-2*blend)
        dy,dz = 1-blend*(1-cos(a)),blend*sin(a)
        gap = .039-.047*blend
        reach = .095-.074*blend-.021*max(0,(t-.8)/.2)**2
        sections.append((y-reach*dy,z+reach*dz,y-gap*dy,z+gap*dz))

    verts = []
    for y,z,back,h in sections:
        verts.extend([(-.023,y,z),(.023,y,z),(.023,back,h),(-.023,back,h)])
    faces = [(0,3,2,1)]
    for i in range(0,len(verts)-4,4):
        for j in range(4):
            k = (j+1)%4
            faces.append((i+j,i+k,i+k+4,i+j+4))
    faces.append(tuple(range(len(verts)-4,len(verts))))
    mesh('Silver centre rib',verts,faces,white,bevel=.003)


def thin_glass(name,tint):
    # One surface per pane. The transmitted ray exits parallel to its entry.
    m = material(name,tint)
    nodes,links = m.node_tree.nodes,m.node_tree.links
    trans = nodes.new('ShaderNodeBsdfTransparent')
    trans.inputs[0].default_value = (*tint,1)
    reflection = nodes.new('ShaderNodeBsdfAnisotropic')
    reflection.inputs['Roughness'].default_value = .018
    fresnel = nodes.new('ShaderNodeFresnel')
    fresnel.inputs['IOR'].default_value = 1.47
    mix = nodes.new('ShaderNodeMixShader')
    for j,node in enumerate((fresnel,trans,reflection)):
        links.new(node.outputs[0],mix.inputs[j])
    links.new(mix.outputs[0],nodes.get('Material Output').inputs[0])
    m.surface_render_method = 'BLENDED'
    m.diffuse_color = (.23,.36,.43,.19)
    return m


glass = thin_glass('Saloon • grey glass',(.62,.735,.79))
screen = thin_glass('Cab • clear laminate',(.89,.95,.96))
cream = material('Warm ivory',(.76,.65,.51))
linen = material('Sand upholstery',(.42,.286,.17),0,.77)
rose = material('Rose upholstery',(.47,.24,.19),0,.78)
wool = material('Grey wool',(.295,.281,.26),0,.79)
walnut = material('Walnut',(.205,.071,.027),0,.36)
honey = material('Varnished armrest',(.45,.185,.043),0,.25)
strip = material('Ceiling diffuser',(1,.84,.61),0,.4,3)


def downlight(y,z,length,power):
    data = bpy.data.lights.new('Interior light','AREA')
    data.shape,data.size,data.size_y = 'RECTANGLE',.58,length
    data.energy,data.color = power,(1,.86,.7)
    ob = bpy.data.objects.new('Interior light',data)
    group.objects.link(ob)
    ob.parent,ob.location = parent,(0,y,z)


def cockpit():
    box('Cab partition',(0,3.56,2.47),(2.57,.065,1.85),steel)
    box('Cab access',(0,3.511,2.42),(.74,.048,1.88),dark,.02)
    box('Door insert',(0,3.48,2.77),(.51,.026,.62),wool,.012)
    box('Driver ceiling',(0,2.62,3.375),(1.36,1.68,.065),dark)
    box('Console',(0,1.39,2.39),(1.67,.64,.225),dark,.065)
    for x in (-.42,.42):
        box('Instrument hood',(x,1.49,2.564),(.53,.35,.196),steel,.032).rotation_euler.x = -.17
        box('Instrument bezel',(x,1.307,2.59),(.38,.026,.096),seal,.012)
    box('Driver backrest',(-.43,2.47,2.47),(.52,.168,.9),dark,.074)
    box('Driver headrest',(-.43,2.48,2.99),(.35,.15,.207),wool,.065)
    downlight(2.28,3.305,1.1,38)
    box('Cab lamp',(0,2.72,3.311),(.84,.108,.037),strip,.017)
    downlight(4.52,3.32,1.5,27)


def saloon(i,ys,pitch):
    a,b = min(ys)-pitch*.62,max(ys)+pitch*.62
    mid,length = (a+b)/2,b-a
    box('Parquet',(0,mid,1.116),(2.66,length,.09),walnut)
    box('Headliner',(0,mid,3.54),(2.48,length,.08),cream)
    for s in (-1,1):
        box('Wall base',(s*1.352,mid,1.41),(.077,length,.5),walnut)
        box('Rack',(s*1.059,mid,3.16),(.53,length,.137),cream,.045)
        box('Rack edge',(s*.797,mid,3.194),(.04,length,.135),silver,.018)
        box('Cove',(s*.625,mid,3.445),(.107,length,.024),strip)
        y = mid+s*length/2
        box('Bulkhead',(0,y,2.307),(2.66,.061,2.31),cream)
        box('Vestibule',(0,y-s*.043,2.225),(.85,.046,2.13),walnut,.023)
        box('Vestibule light',(0,y-s*.07,2.478),(.56,.017,.88),steel,.008)
    downlight(mid,3.34,length-1,18*length)
    for y in ys:
        box('Diffuser',(0,y,3.425),(.195,pitch-.03,.12),strip,.055)
        for x in ((-1.06,-.53,.53,1.06) if i<5 else (-.96,.36,.94)):
            w = .46 if i<5 else .49
            fabric = rose if i<5 else linen
            box('Seat base',(x,y,1.337),(.315,.33,.34),steel,.034)
            box('Cushion',(x,y,1.562),(w,.5,.145),fabric,.064)
            box('Seat back',(x,y+.246,1.993),(w,.155,.91),fabric,.074).rotation_euler.x = -.115
            box('Lumbar',(x,y+.172,2.003),(.196,.06,.736),wool,.029).rotation_euler.x = -.115
            box('Head cover',(x,y+.285,2.373),(.237,.19,.185),wool,.041)
            for side in (-1,1):
                xx = x+side*(w/2+.012)
                box('Arm support',(xx,y,1.598),(.035,.32,.37),walnut,.012)
                box('Armrest',(xx,y-.028,1.795),(.052,.469,.064),honey,.023)


def window_band(s,openings,start,L):
    # Bridge each ellipse to its surrounding rectangular wall panel.
    openings.sort()
    for j,(y,z,ry,rz) in enumerate(openings):
        a = start if j==0 else (openings[j-1][0]+y)/2
        b = L if j==len(openings)-1 else (openings[j+1][0]+y)/2
        angles = steps(0,2*pi,64)
        angles += [atan2(h-z,v-y)%(2*pi) for h in (1.65,3.16) for v in (a,b)]
        angles.sort()
        def ring(x,r):
            return [(s*x,y+ry*r*cos(t),z+rz*r*sin(t)) for t in angles]
        def panel(x):
            row = []
            for t in angles:
                dy,dz = cos(t),sin(t)
                scale = min((b-y if dy>0 else y-a)/max(abs(dy),1e-10),
                            (3.16-z if dz>0 else z-1.65)/max(abs(dz),1e-10))
                row.append((s*x,y+scale*dy,z+scale*dz))
            return row
        grid('Side panel',[panel(1.425),ring(1.425,1)],blue,s<0)
        grid('Reveal',[panel(1.336),ring(1.336,1.045),ring(1.414,.944)],cream,s>0)
        grid('Oval gasket',[ring(1.425,1),ring(1.436,.98),ring(1.428,.934),ring(1.412,.934)],seal,s<0)
        pts = ring(1.421,.94)[:-1]
        mesh('Glazing',pts,[tuple(range(len(pts)))[::s]],glass)


def label(s,y,z,string,height):
    data = bpy.data.curves.new('Lettering','FONT')
    data.body, data.size, data.shear = string,height,.13
    data.align_x = data.align_y = 'CENTER'
    ob = bpy.data.objects.new(string,data)
    group.objects.link(ob)
    ob.parent,ob.location = parent,(s*1.438,y,z)
    ob.rotation_euler = (pi/2,0,s*pi/2)
    data.materials.append(white)


def body(i,L,end):
    start = 3.7 if end else 0
    levels = [(1.01,1.338),(1.07,1.38),(1.28,1.412),(1.65,1.425),
              (3.16,1.425),(3.35,1.397)]+[(z,w) for z,w,d in profile if z>=3.44]
    def cross(y):
        half = [(w,y,z) for z,w in levels]
        return half+[(-x,y,z) for x,y,z in reversed(half)]
    sections = [cross(y) for y in ([start,4.6,L] if end else [0,L])]
    if end:
        sections[0] = [((1.425 if z in (1.65,3.16) else section(z)[0])*(1 if x>0 else -1),y,z) for x,y,z in sections[0]]
        cab()
        skirt = [(w,3.7,z) for z,w,d in profile if z<1.01]
        skirt.append((section(1.01)[0],3.7,1.01))
        mesh('Apron return',skirt+[(-x,y,z) for x,y,z in reversed(skirt)],
             [tuple(reversed(range(len(skirt)*2)))],blue)
    # The waist and roof stop at the edges of the open window band.
    for lo,hi in [(0,4),(4,-4),(-4,None)]:
        grid('Car shell',[row[lo:hi] for row in sections],blue,True)
    for j in ([1] if end else [0,1]):
        pts = sections[-1 if j else 0]
        mesh('End wall',pts,[tuple(reversed(range(len(pts)))) if j else tuple(range(len(pts)))],blue)
    box('Underframe',(0,(L+start)/2,1.025),(2.68,L-start,.16),dark,.04)
    door = L-1.55 if i%2 or i==6 else 1.55
    pitch = 1.2 if i>=5 else 1.03
    count = [11,15,12,12,11,8][i-1]
    ys = [door+(1.97+k*pitch)*(1 if door<3 else -1) for k in range(count)]
    saloon(i,ys,pitch)
    openings = [(y,2.365,.405 if i<5 else .477,.562) for y in ys]
    openings.append((door,2.38,.247,.445))
    if end:
        openings.append((4.28,2.56,.254,.433))
    for s in (-1,1):
        window_band(s,openings,start,L)
        for yy,w,h,zc in [(door,1,1.9,2.115)]+([(4.28,.76,2.022,2.127)] if end else []):
            for side in (-1,1):
                box('Door jamb',(s*1.424,yy+side*w/2,zc),(.018,.018,h),seal,.006)
                box('Door edge',(s*1.424,yy,zc+side*h/2),(.018,w,.018),seal,.006)
            box('Plug door' if yy==door else 'Crew door',(s*1.425,yy,zc-h/2+.17),(.01,w-.02,.31),blue)
        box('Threshold',(s*1.39,door,1.146),(.112,1.05,.034),silver)
        dy = 1 if door<3 else -1
        label(s,door+dy*.8,2.84,str(i),.205)
        box('Destination bezel',(s*1.416,door+dy*1.01,2.57),(.04,.73,.19),seal,.017)
        label(s,door+dy*1.01,2.57,'Rapi:t',.127)
        label(s,door-dy*.969,1.57,str([50701,50201,50601,50101,50001,50501][i-1]),.112)
        if end:
            label(s,5.49,2.42,'rapi:t',.37)
            rod('Handle',(s*1.45,4.56,1.86),(s*1.45,4.56,2.07),.018,silver)
        for y in (door, L-1 if door<3 else start+1.3):
            box('Indicator',(s*1.406,y,3.217),(.05,.13,.082),dark,.019)
    for y in ([7.25,12.75] if i in (2,5) else [start+4,L-4]):
        box('Air conditioning',(0,y,3.898),(1.68,5.32,.318),blue,.142)
        for s in (-1,1):
            for j in range(3):
                yy = y+(j-1)*1.57
                box('Intake',(s*.831,yy,3.949),(.02,1.23,.108),dark)
                for k in range(12):
                    box('Louvre',(s*.846,yy-.55+k*.10,3.949),(.015,.023,.109),edge)
        for yy in (y-1.45,y+1.45):
            rod('Fan grille',(0,yy,4.042),(0,yy,4.057),.545,dark,48)
            for k in range(-8,9):
                box('Fan slat',(k*.06,yy,4.051),(.022,2*sqrt(.54**2-(k*.06)**2),.012),steel)


alloy = material('Machined steel',(.33,.35,.38),.71,.28)
casting = material('Frame casting',(.149,.158,.169),.51,.41)
carbon = material('Contact carbon',(.032,.026,.023),.24,.56)
ceramic = material('Glazed porcelain',(.62,.69,.65),.13,.24)


def truck(y, powered):
    # Bolsterless H frame, with a dropped centre under each air bag.
    for t in (-1,1):
        rod('Cross member',(-1,y+t*.218,.496),(1,y+t*.218,.496),.113,dark,32)
        a = y+t*1.05
        rod('Axle',(-1.12,a,.43),(1.12,a,.43),.086,steel)
        if powered:
            rod('Traction motor',(-.34,a-t*.403,.48),(.34,a-t*.403,.48),.224,steel,32)
            box('Reduction gear',(t*.36,a-t*.154,.46),(.192,.65,.362),dark,.085)
        for s in (-1,1):
            for r,x,X,m in [(.43,.534,.665,alloy),(.452,.51,.534,steel),(.397,.665,.672,steel),
                            (.343,.672,.683,dark),(.171,.683,.734,casting)]:
                rod('Wheelset',(s*x,a,.43),(s*X,a,.43),r,m,48)
            box('Brake unit',(s*.607,a-t*.57,.48),(.19,.218,.32),steel,.034)
            box('Brake shoe',(s*.607,a-t*.46,.46),(.094,.044,.209),carbon,.014)
            rod('Brake cylinder',(s*.727,a-t*.55,.485),(s*.92,a-t*.55,.485),.102,dark,24)
    for s in (-1,1):
        outline = [(-1.364,.812),(-.863,.812),(-.38,.586),(.38,.586),
                   (.863,.812),(1.364,.812),(1.364,.94),(.804,.94),
                   (.337,.68),(-.337,.68),(-.804,.94),(-1.364,.94)]
        n = len(outline)
        v = [(s*1.016+dx,y+dy,z) for dx in (-.117,.117) for dy,z in outline]
        mesh('Side frame',v,[tuple(reversed(range(n))),tuple(range(n,2*n))]+
             [(j,(j+1)%n,n+(j+1)%n,n+j) for j in range(n)],casting,bevel=.021)
        box('Spring cradle',(s*1.016,y,.52),(.274,.76,.246),steel,.034)
        for z,r,h,m in [(.68,.264,.045,casting),(.725,.21,.24,dark),(.967,.262,.054,casting)]:
            rod('Spring seat',(s*1.016,y,z),(s*1.016,y,z+h),r,m,40)
        grid('Air spring',[[(s*1.016+r*cos(u),y+r*sin(u),z) for u in steps(0,2*pi,48)]
            for z,r in [(.725,.21),(.74,.26),(.764,.285),(.797,.29),(.834,.271),
                        (.841,.268),(.873,.289),(.917,.287),(.95,.265),(.967,.21)]],seal)
        for t in (-1,1):
            a = y+t*1.05
            def pin(name,dy,z,x,X,r,m,segments=20):
                rod(name,(s*x,y+t*dy,z),(s*X,y+t*dy,z),r,m,segments)
            box('Axle box',(s*1.015,a,.442),(.313,.354,.346),casting,.056)
            for x,X,r,m in [(1.16,1.207,.172,steel),(1.207,1.223,.145,alloy),
                            (1.223,1.245,.134,casting),(1.245,1.27,.084,dark)]:
                pin('Bearing cover',1.05,.43,x,X,r,m,36)
            for u in steps(0,2*pi,6)[:-1]:
                pin('Hub bolt',1.05+.113*cos(u),.43+.113*sin(u),1.244,1.263,.015,alloy,6)
            for z in (.606,.791):
                rod('Coil seat',(s*1.016,a,z),(s*1.016,a,z+.025),.146,dark,32)
            # Round spring wire swept about the vertical axlebox guide.
            grid('Primary coil',[[(s*1.016+(.102+.019*cos(v))*cos(u),
                  a+(.102+.019*cos(v))*sin(u),.63+.161*u/(7*pi)+.019*sin(v))
                  for v in steps(0,2*pi,10)] for u in steps(0,7*pi,84)],steel,True)
            rod('Spring guide',(s*1.016,a,.62),(s*1.016,a,.8),.059,dark)
            for z in (.331,.367):
                box('Axle guide leaf',(s*1.018,y+t*.711,z),(.188,.471,.024),steel,.006)
            box('Leaf clamp',(s*1.016,y+t*.523,.467),(.24,.15,.33),casting,.016)
            box('Damper bracket',(s*1.143,y+t*.713,.76),(.177,.117,.146),steel,.017)
            for d,z in [(.31,.46),(.713,.773)]:
                pin('Damper bush',d,z,1.124,1.265,.062,dark)
                pin('Damper nut',d,z,1.264,1.285,.032,alloy,6)
            p,q = Vector((s*1.209,y+t*.31,.46)),Vector((s*1.209,y+t*.713,.773))
            rod('Piston',p,q,.022,silver)
            rod('Damper',p.lerp(q,.33),q,.046,casting)
            rod('Dust seal',p.lerp(q,.32),p.lerp(q,.39),.051,dark)


def pan(y):
    # Crossed lower arms run in separate planes, with a common level head.
    for s in (-1,1):
        x = s*.51
        box('Pantograph base',(x,y,4.094),(.081,1.91,.088),steel,.012)
        for t in (-1,1):
            a = y+t*.825
            rod('Roof foot',(x,a,3.858),(x,a,3.935),.104,casting)
            rod('Insulator',(x,a,3.93),(x,a,4.061),.048,ceramic)
            for z in (3.949,3.986,4.023):
                rod('Porcelain shed',(x,a,z),(x,a,z+.018),.083,ceramic,32)
    for t in (-1,1):
        pivot,knee,head = y-t*.48,y+t*.944,y+t*.143
        x = .406+t*.055
        rod('Pivot shaft',(-.554,pivot,4.162),(.554,pivot,4.162),.036,steel)
        rod('Elbow shaft',(-x-.04,knee,4.577),(x+.04,knee,4.577),.023,casting)
        rod('Head crossbar',(-.557,head,5.051),(.557,head,5.051),.022,steel)
        box('Shoe carrier',(0,head,5.113),(1.65,.07,.046),casting,.011)
        box('Collector',(0,head,5.143),(1.64,.061,.014),carbon,.004)
        for s in (-1,1):
            a,b,c = (s*x,pivot,4.162),(s*x,knee,4.577),(s*.319,head,5.051)
            rod('Lower arm',a,b,.026,steel)
            rod('Upper arm',b,c,.022,casting)
            rod('Upper brace',(0,knee,4.577),c,.012,steel)
            for px,py,pz in (a,b,c):
                rod('Joint',(px-.041,py,pz),(px+.041,py,pz),.045,dark)
                rod('Pivot cap',(px-.047,py,pz),(px+.047,py,pz),.024,alloy,8)
            box('Shoe support',(s*.521,head,5.079),(.062,.062,.069),steel,.009)
            # Smooth, downturned ends of the collector.
            horn = []
            for u in steps(0,1,28):
                slope = 1.045*6*u*(1-u)
                angle = atan2(slope,1)
                r,z = .79+.34*u,5.119-.237*u*u*(3-2*u)
                horn.append([(s*(r+.016*sin(v)*sin(angle)),head+.016*cos(v),
                              z+.016*sin(v)*cos(angle)) for v in steps(0,2*pi,16)])
            grid('Horn',horn,alloy,s<0)
        # Opposing cranks tension the lift springs along the centre of the base.
        for side in (-1,1):
            px = side*.21
            rod('Lift crank',(px,pivot,4.162),(px,pivot+t*.095,4.065),.023,casting)
            rod('Spring hook',(px,pivot+t*.095,4.065),(px,y-t*.32,4.065),.011,steel)
        rod('Head tie',(t*.486,y-.143,5.051),(t*.486,y+.143,5.051),.017,steel)

    for px in (-.21,.21):
        grid('Lift spring',[[(px+(.039+.007*cos(v))*cos(u),y-.32+.64*u/(60*pi)+.007*sin(v),
                             4.065+(.039+.007*cos(v))*sin(u)) for v in steps(0,2*pi,8)]
                            for u in steps(0,60*pi,420)],steel)
        for t in (-1,1):
            rod('End loop',(px,y+t*.32,4.065),(px+.039,y+t*.32,4.065),.008,steel)


for i in range(1,7):
    group = bpy.data.collections.new(f'{i:02} • '+('Super' if i>4 else 'Regular'))
    scene.collection.children.link(group)
    parent = bpy.data.objects.new(f'Car {i}',None)
    group.objects.link(parent)
    parent.location.y = 0 if i==1 else (125.5 if i==6 else 22+20.5*(i-2))
    parent.rotation_euler.z = pi if i==6 else 0
    end = i in (1,6)
    L = 21.5 if end else 20
    body(i,L,end)
    for y in (5.25 if end else 3,L-3):
        truck(y,i in (2,4,5))
    if i in (2,5):
        pan(2.38)
        pan(L-2.38)
    for k in range(5):
        y = L-5.56-k*2.02
        if k==1 or (k==3 and i in (1,3,6)):
            for x in (-.88,-.32,.32,.88):
                rod('Reservoir',(x,y-.85,.658),(x,y+.85,.658),.235,dark,32)
                for t in (-.54,.54):
                    rod('Tank strap',(x,y+t-.035,.658),(x,y+t+.035,.658),.246,steel,32)
            continue
        box('Equipment case',(0,y,.657),(2.21,1.86,.59),steel if k%2 else dark,.044)
        for s in (-1,1):
            box('Access panel',(s*1.118,y,.657),(.036,1.698,.485),steel,.017)
            for j in range(7 if k!=2 else 0):
                box('Vent',(s*1.14,y,.513+j*.048),(.013,1.29,.022),dark)
    if i!=6:
        box('Gangway',(0,L+.25,2.21),(2.31,.506,2.47),seal,.06)
        for k in range(6):
            box('Bellow',(0,L+.05+.08*k,2.21),(2.394,.041,2.56),dark,.018)

group = bpy.data.collections.new('Studio')
scene.collection.children.link(group)
parent = None
box('Studio floor',(0,60,-.098),(500,500,.1),material('Floor',(.48,.53,.6)))
for s in (-1,1):
    box('Rail',(s*.567,62.75,-.024),(.067,150,.048),steel,.008)
scene.world = bpy.data.worlds.new('Overcast')
scene.world.use_nodes = True
world = scene.world.node_tree
background = world.nodes.get('Background')
background.inputs[0].default_value = (.57,.64,.76,1)
# A dark studio surround reflected in the glossy paint.
mix = world.nodes.new('ShaderNodeMixRGB')
mix.inputs[1].default_value = (.57,.64,.76,1)
mix.inputs[2].default_value = (.065,.078,.12,1)
world.links.new(world.nodes.new('ShaderNodeLightPath').outputs['Is Glossy Ray'],mix.inputs[0])
world.links.new(mix.outputs[0],background.inputs[0])


def aim(ob,loc,target):
    ob.location = loc
    ob.rotation_euler = (Vector(target)-Vector(loc)).to_track_quat('-Z','Y').to_euler()


for x,y,z,w,h,energy in [(-6,j,8,24,3,2150) for j in range(27,130,20)] + [(-6,7,8,24,3,2150),(5,-3,6,9,4,1100),(-4,-8,3,2,6,290)]:
    light = bpy.data.lights.new('Strip','AREA')
    light.shape,light.size,light.size_y,light.energy = 'RECTANGLE',w,h,energy
    ob = bpy.data.objects.new('Softbox',light)
    group.objects.link(ob)
    aim(ob,(x,y,z),(0,max(0,y),2))
# Narrow strip lights reflected at platform height.
for side in (-1,1):
    for z,height in [(2.76,.102),(2.58,.042)]:
        data = bpy.data.lights.new('Platform strip','AREA')
        data.shape,data.size,data.size_y = 'RECTANGLE',124,height
        data.energy = 9.5*124*height
        data.diffuse_factor = 0
        ob = bpy.data.objects.new('Platform strip',data)
        group.objects.link(ob)
        aim(ob,(side*5,62,z),(0,62,z))
scene.render.engine = 'CYCLES'
scene.cycles.samples = 12
scene.cycles.use_denoising = True
scene.cycles.max_bounces = 5
scene.cycles.transparent_max_bounces = 12
scene.render.resolution_percentage = 100
scene.render.resolution_x,scene.render.resolution_y = 1200,800
scene.view_settings.look = 'AgX - Medium High Contrast'
cams = {}
for name,loc,target,lens in [
        ('bogie',(6.8,3.72,.81),(1,5.25,.58),55),
        ('pan',(5.4,21.12,5.69),(0,24.38,4.51),61),
        ('blade',(8,.03,2.9),(0,1.22,2.53),78),
        ('flank',(7,1.42,2.74),(0,2.7,2.34),62),
        ('windows',(-7,8.4,2.78),(0,11.3,2.28),74),
        ('aisle',(0,7.18,2.47),(0,16,2.08),24),
        ('driver',(-5,-1.6,2.78),(0,1.48,2.76),72),
        ('cab',(-7,-6,1.55),(0,2.12,2.05),56),
        ('profile',(11,1.95,2.1),(0,1.95,2.07),57),
        ('hero',(-11,-37,2.86),(0,7.5,1.96),161),
        ('front',(0,-15,2.1),(0,0,2.05),79),
        ('side',(-38,10.75,4),(0,10.75,2),52),
        ('train',(-84,-64,19),(0,43,1.9),59)]:
    cam = bpy.data.cameras.new(name)
    cam.lens,cam.clip_end = lens,600
    cams[name] = ob = bpy.data.objects.new(name,cam)
    group.objects.link(ob)
    aim(ob,loc,target)
scene.camera = cams['cab']
for area in bpy.context.screen.areas:
    if area.type=='VIEW_3D':
        area.spaces.active.region_3d.view_perspective = 'CAMERA'
        area.spaces.active.shading.color_type = 'MATERIAL'
        area.spaces.active.overlay.show_overlays = False
bpy.ops.wm.save_as_mainfile(filepath=str(OUT/'nankai50000.blend'))
for name in (sys.argv[sys.argv.index('--')+1:] if '--' in sys.argv else cams):
    scene.camera = cams[name]
    scene.render.filepath = str(REVIEW/f'{name}.png')
    bpy.ops.render.render(write_still=True)
