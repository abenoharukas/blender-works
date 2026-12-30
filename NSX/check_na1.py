"""Reopen the model, measure tessellation and sample sectional curvature in mm."""
import bpy
import sys
from pathlib import Path
ROOT=Path(__file__).resolve().parent
sys.path.insert(0,str(ROOT))
from na1_surface import *

bpy.ops.wm.open_mainfile(filepath=str(ROOT/'out/na1.blend'))

def check(name,fn):
    ob=bpy.data.objects[name]
    data=ob.data
    assert not data.has_custom_normals
    raw=np.empty(len(data.vertices)*3,dtype='f')
    data.vertices.foreach_get('co',raw)
    p=raw.astype(float).reshape(-1,3)*1000
    residual=np.max(abs(fn(*p.T)))
    print(name,len(p),'vertices, field residual',residual)
    assert residual<.002
    # Tangent to each plane section is perpendicular to projected gradient.
    # k = t^T Hessian(F) t / |gradient_in_section(F)|.
    g=gradient(fn,p)
    h=.6
    for axis,label in enumerate(['YZ','XZ','XY']):
        t=np.cross(g,np.eye(3)[axis])
        norm=np.linalg.norm(t,axis=1)
        mask=norm>.05
        d=h*t[mask]/norm[mask,None]
        a=p[mask]
        k=(fn(*(a+d).T)+fn(*(a-d).T)-2*fn(*a.T))/(h*h*norm[mask])
        print(label,len(k),'min/max curvature',k.min(),k.max(),'negative',sum(k < -1e-9))
        feature=np.zeros(len(k),bool)
        if fn is hull:
            # Count intentional duct curvature separately. Include the
            # endpoints of the finite-difference stencil at the fade.
            for sample in (a,a+d,a-d):
                feature |= scoop(sample[:,0],sample[:,2])>0
        crease=np.zeros(len(k),bool)
        if fn is hull:
            for sample in (a,a+d,a-d):
                x,y,z=sample.T
                relief=hood_swage(x,y)
                crease |= (relief>0)&(relief<19)&(z>470)
        # Separate only the rear ledge where its concavity actually
        # contributes to the section. The unpressed support must be convex.
        ledge=np.zeros(len(k),bool)
        if fn is hull:
            candidates=(k < -1e-9)&(a[:,0]>3150)&(a[:,2]>540)
            u=a[candidates]
            v=d[candidates]
            base=lambda p: hull(*p.T,pressed=False)
            nominal=base(u+v)+base(u-v)-2*base(u)
            ledge[candidates]=nominal>=-1e-10
        # Attribute a sign change to a guide only if replacing just its
        # second difference by zero restores convexity on this same stencil.
        # Preserve the guide's position and local slope at the test point.
        feature |= crease|ledge
        if fn is hull:
            # At the hatch jamb both rails bend together. Test each
            # independently before testing their combined contribution.
            for keys in [('lift',),('recess',),('lift','recess')]:
                ix=np.flatnonzero((k < -1e-9)&~feature)
                u,v=a[ix],d[ix]
                plus,minus={},{}
                for key in keys:
                    def evaluate(p):
                        return waist_lift(p[:,0]) if key=='lift' else hatch_recess(*p.T)
                    center=evaluate(u)
                    slope=(evaluate(u+v)-evaluate(u-v))/2
                    plus[key],minus[key]=center+slope,center-slope
                second=hull(*(u+v).T,**plus)+hull(*(u-v).T,**minus)-2*hull(*u.T)
                fixed=second>=-1e-9*h*h*norm[mask][ix]
                feature[ix[fixed]]=True
                print(keys,'guide reversals',sum(fixed))
        remaining=(k < -1e-9)&~feature
        print('Bumper ledge',sum(ledge),'unexplained reversals',sum(remaining))
        if remaining.any():
            print('Region',a[remaining].min(0),a[remaining].max(0))
        assert k[~feature].min()>-1e-9
    return p

p=check('01 Monocoque',hull)
c=check('02 Greenhouse',canopy)
dims=np.array([np.ptp(p[:,0]),np.ptp(p[:,1]),c[:,2].max()])
print('Shell L/W and roof Z',dims)
assert np.allclose(dims,[4430,1810,1170],atol=1)
wheels=[ob for ob in bpy.data.objects if ob.name.startswith('Radial')]
assert len(wheels)==4
centres=sorted(500*(min(v.co.x for v in ob.data.vertices)+max(v.co.x for v in ob.data.vertices)) for ob in wheels)
print('Axles',centres)
assert np.allclose(centres,[0,0,2530,2530],atol=.01)


def corner_length(field,x,base,angle_limit):
    """Arc length between two transverse tangent slopes, measured in mm."""
    t=np.linspace(0,np.pi/2,6001)
    u,v=np.sin(t),np.cos(t)
    lo,hi=np.zeros_like(t),np.full_like(t,800)
    for _ in range(32):
        r=(lo+hi)/2
        outside=field(x,410+r*u,base+r*v)>0
        lo=np.where(outside,lo,r)
        hi=np.where(outside,r,hi)
    points=np.c_[np.full_like(t,x),410+r*u,base+r*v]
    g=gradient(field,points)
    angle=np.degrees(np.arctan2(g[:,1],g[:,2]))
    # Use the outermost crossing so the inner fender rail isn't included.
    start,stop=[np.flatnonzero(
        (angle[:-1]<a)&(angle[1:]>=a))[-1] for a in (15,angle_limit)]
    return np.linalg.norm(np.diff(points[start:stop+1],axis=0),axis=1).sum()


for fn,x,base,limit in [(hull,0,555,65),(hull,1080,655,65),
                        (hull,2530,690,65),(canopy,1450,880,55)]:
    print(f'{fn.__name__} x={x} mm, 15 to {limit} degrees, {corner_length(fn,x,base,limit):.1f} mm')


# Validate both sides on the saved curves, in the same mm frame as the shell.
for prefix in ('Door reveal','Quarter to bumper','Front bumper return'):
    curves=[o for o in bpy.data.objects if o.name.startswith(prefix)]
    assert len(curves)==2
    for ob in curves:
        pts=np.array([v.co[:3] for v in ob.data.splines[0].points])*1000
        error=np.max(abs(hull(*pts.T)))
        print(ob.name,'max field residual',error)
        assert error<.01
        if prefix=='Door reveal':
            assert np.max(abs(canopy(*pts[[0,-1]].T)))<.01
            assert duct(*pts.T).min()>2
        elif prefix=='Quarter to bumper':
            x,y,z=pts[-1]
            assert abs(rear_lamp(y,z))<.01
            assert rear_lamp(*pts[:,1:].T).min()>-.01
            assert abs(pts[0,2]-360)<.01
        else:
            assert abs(arch(*pts[-1]))<.01

# Four apertures on the same shell. The rear seal must be a single loop
# spanning both flanks, including the area formerly split into quarter lights.
seals=[o for o in bpy.data.objects if o.name.startswith('Glass seal')]
print('Window boundaries',len(seals))
assert len(seals)==4
for seal in seals:
    points=np.array([v.co[:3] for v in seal.data.splines[0].points])*1000
    assert np.allclose(points[0],points[-1])
    if points[:,0].max()>2400:
        assert points[:,1].min() < -620 and points[:,1].max()>620
        assert points[:,0].min()<1900
assert sum(min(v.co.x for v in o.data.splines[0].points)>1.7 for o in seals)==1

# The wing feet must disappear behind the housing at the returned ends.
wing=bpy.data.objects['Integral wing'].data
points=np.array([v.co[:] for v in wing.vertices])*1000
points=np.vstack((points,np.array([f.center[:] for f in wing.polygons])*1000))
x,y,z=points.T
for side in (-1,1):
    near=(side*y>0)&(rear_lamp(y,z)<2)
    setback=lamp_plane(y[near],z[near])-x[near]
    print('Wing foot setback in X at lamp',side,setback.min(),'mm')
    assert setback.min()>4

# The outer optical cover must lie on the pre-trim body, across the bend.
cover=bpy.data.objects['Wraparound lens'].data
assert not cover.has_custom_normals
points=np.array([v.co[:] for v in cover.vertices])*1000
residual=np.max(abs(hull(*points.T)))
print('Lens to rear mother surface, max field residual',residual)
assert residual<.002
for station in (0,400,650,730):
    strip=points[abs(points[:,1]-station)<2.1]
    order=np.argsort(strip[:,2])
    h=709-.000026*station**2
    assert strip[:,2].min()<=h-32 and strip[:,2].max()>=h+32
    xs=np.interp(h+np.array([-32,-16,16,32]),strip[order,2],strip[order,0])
    lower,upper=(xs[1]-xs[0])/16,(xs[3]-xs[2])/16
    print('Lens section Y, lower and upper dx/dz',station,lower,upper)
    assert lower>.03 and upper<-.20

# Measure the cut edge itself on both sides, excluding the top radius.
for sign in (-1,1):
    x,y,z=points.T
    outer=[]
    for level in (651,688,725,762,799,836):
        rows=(abs(z-level)<2.1)&(y*sign>560)
        outer.append(np.max(sign*y[rows]))
    print('Lens outer edge half widths',sign,np.round(outer,1))
    assert np.all(np.diff(outer)<-9)

pods=bpy.data.collections['Raised lamps']
assert pods.hide_viewport and pods.hide_render and len(pods.objects)>0
assert not any(o.name.startswith('Interior sill') for o in bpy.data.objects)
markers=[o for o in bpy.data.objects if o.name.startswith('Repeater lens')]
assert len(markers)==2
for marker in markers:
    points=np.array([v.co[:] for v in marker.data.vertices])*1000
    assert np.allclose(np.ptp(points[:,[0,2]],axis=0),[60,30],atol=.01)
    assert np.min(hull(*points.T))>0
# Axle/ground registration on the 1000 px wide museum3 photograph.
# Compare the roof-to-road fraction at the painted sill, below the seal.
for x,row in [(480,415),(800,412),(1080,409),(1400,405),(1783,401)]:
    lo,hi=600.,810.
    for _ in range(24):
        y=(lo+hi)/2
        if canopy(x,y,deck(x,y))<0:
            lo=y
        else:
            hi=y
    height=deck(x,y)
    error=574-height*244/1170-row
    print('museum3 sill',x,'height',height,'row error',error)
    assert abs(error)<2

# The cabin divider must stay under the curved roof, including both ends.
divider=bpy.data.objects['Cabin partition'].data
pts=np.array([v.co[:] for v in divider.vertices])*1000
print('Partition maximum canopy field',canopy(*pts.T).max())
assert canopy(*pts.T).max()<-5.9
joint=bpy.data.objects['Rear hatch joint'].data.splines[0]
pts=np.array([v.co[:3] for v in joint.points])*1000
assert np.max(abs(canopy(*pts.T)))<.002
assert np.max(abs(hull(*pts[[0,-1]].T)))<.002
assert glass(*pts.T).max()<-2

# Locate the actual roof / deck meeting line in longitudinal sections.
# The centre sits below the visible shoulder. Check both off-axis rails too.
for y in (0.,-600.,600.):
    lo,hi=2250.,2800.
    for _ in range(30):
        x=(lo+hi)/2
        # Canopy field is strictly increasing in Z over this section.
        low,high=740.,1060.
        for _ in range(24):
            z=(low+high)/2
            if canopy(x,y,z)<0:
                low=z
            else:
                high=z
        if hull(x,y,z)>0:
            lo=x
        else:
            hi=x
    print('Hatch landing X, Y, Z and distance aft of axle',x,y,z,x-2530)
    assert abs(hull(x,y,z))<.001 and abs(canopy(x,y,z))<.001
    assert 2530<x<2730

# Plan-view turning angles of the upper quarter, from the rear axle
# to the start of the lamp corner. Track a moving shoulder rail as well.
x=np.arange(2529.,3252.)
for height in (690.,740.,780.,810.,'shoulder'):
    z=deck(x,800)-25 if height=='shoulder' else height
    lo,hi=np.full_like(x,601.),np.full_like(x,911.)
    for _ in range(30):
        y=(lo+hi)/2
        inside=hull(x,y,z)<0
        lo,hi=np.where(inside,y,lo),np.where(inside,hi,y)
    assert np.max(abs(hull(x,y,z)))<.001
    angle=np.degrees(np.arctan((y[2:]-y[:-2])/2))
    turn=np.abs(angle[100:]-angle[:-100])
    print('Quarter rail',height,'peak degrees per 100 mm',turn.max(),
          'at x',x[1+turn.argmax()])
    assert angle.max()<0, 'Rear shoulder widens again before the lamp'

# Check the orientation of the actual front lamp returns. Evaluate on the
# original mother surface, excluding lens flutes and inset backing layers.
shell=bpy.data.objects['01 Monocoque'].data
xyz=np.empty(len(shell.vertices)*3,dtype='f')
shell.vertices.foreach_get('co',xyz)
xyz=xyz.astype(float).reshape(-1,3)*1000
for sign in (-1,1):
    x,y,z=xyz.T
    rim=xyz[(x<-555)&(sign*y>0)&(abs(fascia(y,z)[2])<.25)]
    assert len(rim)>90 and np.ptp(rim[:,1])>294
    normals=gradient(hull,rim)
    tilt=np.degrees(np.arctan2(normals[:,2],np.hypot(*normals[:,:2].T)))
    print('Combination rim side, count, tilt range',sign,len(rim),tilt.min(),tilt.max())
    assert np.max(abs(tilt))<5
    # At the upper edge, require painted face before the roll reaches 15 deg.
    y=sign*np.arange(490.,787.,2)
    z=INDICATOR_Z+INDICATOR_RISE*(abs(y)-638)+INDICATOR_HALF_HEIGHT+15
    x=np.full_like(y,-940.)
    for _ in range(12):
        x-=.1*hull(x,y,z)/(hull(x+.05,y,z)-hull(x-.05,y,z))
    assert np.max(abs(hull(x,y,z)))<.002
    normals=gradient(hull,np.c_[x,y,z])
    tilt=np.degrees(np.arctan2(normals[:,2],np.hypot(*normals[:,:2].T)))
    print('Paint 15 mm above combination lamp, maximum tilt',np.max(abs(tilt)))
    assert np.max(abs(tilt))<15
