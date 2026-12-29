"""NA1 in mm. X aft of front axle, Z above pavement.
Implicit envelopes and uniform surface-net sampling independent of Blender.
"""
import numpy as np

def blend(a,b,r):
    return r*np.logaddexp(a/r,b/r)

def lid_plan(u,v,side):
    # Drawing coordinates calibrated on factory_top.png. Front corners
    # sweep aft, while the rear edge follows the hinge axis.
    fillet=np.maximum(0,1-5*np.minimum(u,1-u))**3*np.maximum(0,1-8*np.minimum(v,1-v))**3
    u=u+np.sign(.5-u)*fillet/30
    v=v+np.sign(.5-v)*fillet/48
    x=(-705+50*u*u)*(1-v)+(-299+18*u)*v
    y=450+(232+42*v)*u
    return np.stack((x,side*y),axis=-1)


def hood_swage(x,y):
    # Raised wing rails leave the longitudinal bonnet centre convex.
    guide=376+.105*(x+630)
    return 19*ramp((x+845)/458)*ramp((420-x)/612)*ramp((abs(y)-guide+30)/82)

def integrated(t):
    u=np.clip(t,0.,1.)
    return u**5*(7+u*(-14+u*(10-2.5*u)))+np.maximum(0.,t-1)


def waist_lift(x):
    # Two integrated changes of slope. A short final rise seats the wing
    # after the near-horizontal rear haunch in the supplied profile.
    # Start the rise before the mirror so the painted sill already climbs
    # at the A-pillar. Keep the original plateau over the rear axle.
    door=.054*(400*integrated((x-112)/400)-680*integrated((x-1342)/680))
    pedestal=47*ramp((x-2680)/630)
    return door+pedestal


def deck(x,y,lift=None):
    # The front crown reaches a horizontal tangent over the wheel.
    # Wash out the centre recess as the pressed wing rails run out.
    if lift is None:
        lift=waist_lift(x)
    # Reduce bonnet drop progressively towards the tip. The cubic term
    # keeps the fore/aft section convex while lifting the fascia shoulder.
    run=blend(0,97-x,87)
    return (770+lift-.000033*y*y-run**2*(.000304-.000000058*run)
            +hood_swage(x,y)-19*ramp((420-x)/612))


def ramp(t):
    t=np.clip(t,0.,1.)
    return t**4*(35+t*(-84+t*(70-20*t)))

def scoop(x,z):
    # Swept upper lip grows aft, the lower return rolls into the sill.
    lead=600+.036*(x-495)
    upper=ramp((lead+17-z)/56)
    depth=15*ramp((x-357)/650)+46*ramp((x-690)/1315)
    return depth*upper*ramp((z-353)/122)*ramp((2012+.34*(z-564)-x)/136)


def bumper_step(z):
    # Set the rear lamp shelf back from the protruding bumper ledge.
    return 1.64*(blend(0,z-536,12)-blend(0,z-599,11))


def tail_facet(y,z):
    # Lower face leans out, then the upper reflector falls back.
    # Above that fold, roll the trailing edge upright into the wing.
    # Finish the roll at 768 mm before the hatch jamb, with zero residual
    # curvature on the upright section. Both faces share the uncut shell.
    ridge=709-.000026*y*y
    return -.32*blend(0,z-599,11)+.38*blend(0,z-ridge,7)-.34*44*integrated((z-724)/44)


def hatch_height(x,y):
    # Transverse crown, rolling down to the light bar at the trailing edge.
    return 805+28*ramp((x-2390)/400)-(35+.000019*y*y)*ramp((x-2795)/580)


def hatch_recess(x,y,z):
    # Rounded lower corners and a narrower throat under the spoiler.
    wall=np.hypot(y,1.)-583+.108*(z-795)
    return -blend(blend(wall,1750-x,16),hatch_height(x,y)-z,14)


def hull(x,y,z,pressed=True,lift=None,recess=None):
    # Convex main supports with local press lines for the hood and intake.
    if lift is None:
        lift=waist_lift(x)
    if recess is None:
        recess=hatch_recess(x,y,z)
    a = np.hypot(y,1.)
    side = a-905 + .00019*(z-525)**2 + .135*blend(0,363-z,12) + .000000000003*(x-1400)**4
    # Front corner taper and rear plan return
    side += .00023*blend(0,-x-130,90)**2 + .000057*blend(0,x-2570,140)**2
    # Carry the facet forward on the quarter until it meets the shoulder
    # over the wheel. The side support and end support meet at the lamp tip.
    # A single inclined upper flank from the intake lip to the lamp.
    # Tie the shoulder height to half the deck rise.
    belt=614+.50*lift
    side += scoop(x,z) + .347*blend(0,z-belt,10)
    # A convex diagonal support rolls the red shoulder inwards around
    # the lamp cap. It fades into the quarter ahead of the tail.
    side=blend(side,a-831+.99*(z-720)+.190*(x-3350),23)
    nose = -930-x + .000126*y*y + .000215*(z-403)**2 + .24*blend(0,362-z,8) + .25*blend(0,z-493,9)
    tail = x-3500 + .000061*y*y + (bumper_step(z)+tail_facet(y,z) if pressed else 0) + .19*blend(0,z-524,13) + .89*blend(0,383-z,10)+.0013*blend(0,366-z,12)**2
    ends = blend(nose,tail,55)
    top = z-deck(x,y,lift)
    floor = 169-z + .000196*blend(0,x-2590,70)**2
    # A narrow diagonal support plane separates the horizontal deck from
    # the vertical flank. Log-sum-exp intersections keep the joins smooth.
    shoulder = .56*side+.44*top+10.8
    crown = blend(blend(side,shoulder,3.9),top,4.2)
    # The bumper wraps around both corners on a wider radius in plan.
    # Broaden the rear plan radius while keeping a tight deck edge.
    aft=ramp((x-2450)/500)
    upper=blend(blend(crown,ends,11+aft),
                .52*side+.48*ends+22-7*aft,7+7*aft)
    return blend(blend(upper,recess,6),floor,9)

def canopy(x,y,z):
    roof = z-1171.3 + .000067*(x-1470)**2 + .000055*y*y
    screen = z-724-.533*(x-80)+.000223*y*y+.000058*(x-480)**2
    # Shallower glass run-out over the rear axle in the museum profile.
    back = z-855+.321*(x-2680)+.000108*y*y+.000064*(x-2090)**2
    flank = np.hypot(y,1.)-777+.542*(z-763)+.000056*(x-1330)**2
    return blend(blend(roof,blend(screen,back,35),21),flank,15)

def gradient(f,p,h=.1):
    return np.stack([(f(*(p+d).T)-f(*(p-d).T))/(2*h) for d in np.eye(3)*h],1)

def project(f,p,n=3):
    for _ in range(n):
        g=gradient(f,p)
        p=p-g*(f(*p.T)/(g*g).sum(1))[:,None]
    return p

def surface(f, bounds, step):
    # One vertex per intersected voxel, quads surrounding crossing edges.
    axes=[np.arange(a,b,step,dtype=float) for a,b in bounds]
    field=np.stack([f(x,axes[1][:,None],axes[2][None,:]) for x in axes[0]])
    neg=field<0
    quads=[]
    for i in range(3):
        low=np.moveaxis(neg,i,0)
        j,k=(i+1)%3,(i+2)%3
        idx=np.argwhere(low[:-1]!=low[1:])
        idx=idx[:,np.argsort([i]+sorted([j,k]))]
        idx=idx[(idx[:,j]>0)&(idx[:,k]>0)]
        u,v=np.eye(3,dtype=int)[[j,k]]
        q=idx[:,None,:]+np.array([-u-v,-v,u*0,-u])
        flip=~neg[tuple(idx.T)]
        q[flip]=q[flip,::-1]
        quads.append(np.ravel_multi_index(q.transpose(2,0,1),field.shape))
    ids,q=np.unique(np.concatenate(quads).ravel(),return_inverse=True)
    p=np.array(np.unravel_index(ids,field.shape)).T*step+np.array(bounds)[:,0]+step/2
    q=q.reshape(-1,4)
    a,b=q.ravel(),np.roll(q,1,axis=1).ravel()
    val=np.bincount(a)[:,None]
    p=project(f,p)
    for _ in range(4):
        mean=np.stack([np.bincount(a,c[b]) for c in p.T],1)/val
        p=project(f,.45*p+.55*mean,1)
    return project(f,p,2),q

def trim(p,q,dist,keep_both=False):
    # Clip only boundary quads. Shared edge crossings are indexed once.
    inside=dist[q]>=0
    faces=q[inside.all(1)].tolist()
    other=q[~inside.any(1)].tolist() if keep_both else []
    cross={}
    new=[]
    for poly in q[inside.any(1)&~inside.all(1)].tolist():
        parts=[[],[]]
        for a,b in zip(poly,poly[1:]+poly[:1]):
            pos=int(dist[a]>=0)
            parts[pos].append(a)
            if pos != int(dist[b]>=0):
                key=min(a,b),max(a,b)
                if key not in cross:
                    cross[key]=len(p)+len(new)
                    new.append(p[a]+(p[b]-p[a])*(dist[a]/(dist[a]-dist[b])))
                for part in parts:
                    part.append(cross[key])
        faces.append(parts[1])
        if keep_both:
            other.append(parts[0])
    return np.vstack([p,np.asarray(new).reshape(-1,p.shape[1])]),faces,other

def arch(x,y,z):
    return np.maximum(500-abs(y),np.minimum(np.hypot(x,np.maximum(0,z-300))-373,
                      np.hypot(x-2530,np.maximum(0,z-314))-383))

def arch_edge(rear,z,direction):
    x,base,r=(2530,314,383) if rear else (0,300,373)
    return x+direction*np.sqrt(r*r-max(z-base,0)**2)


def glass(x,y,z):
    a=abs(y)
    # Apertures defined in projection on the same continuous greenhouse.
    pillar=1760-.47*(z-835)
    # Soft intersections of aperture constraints round the corners on the
    # common shell. The rake opens out toward the header to keep pillar width.
    def aperture(radius,*planes):
        return -radius*np.logaddexp.reduce(-np.stack(planes)/radius)
    h=z-770
    side=aperture(15,(x-409-1.68*h-.00045*h*h)*.53,
                  (pillar-x)*.91, (a-543)*1.6,
                  z-deck(x,a)-12,1124-z)
    wind=aperture(19,645-.333*(z-765)-a,1020-x-.00029*y*y,z-749)
    # One wraparound hatch. Its leading edge turns from the roof header
    # down the sides, following the trailing edge of the door pillar.
    base=850+.000107*y*y
    rear=aperture(11,x-1740-.00016*y*y,
                  (x-2075+1.02*(z-860))*.78,z-base)
    return np.maximum.reduce([wind,side,rear])


def rail(controls,samples=48):
    """Uniform cubic B-spline with clamped ends. C2 at each interior knot."""
    p=np.asarray(controls,float)
    p=np.vstack([p[0],p[0],p,p[-1],p[-1]])
    t=np.arange(samples)/samples
    weights=np.stack(((1-t)**3,4-6*t*t+3*t**3,
                      1+3*t+3*t*t-3*t**3,t**3),1)/6
    return np.vstack([weights@p[i:i+4] for i in range(len(p)-3)]+[p[-1:]])


def lamp_plane(y,z):
    # Solve on the *uncut* rear skin, including its plan-view corner roll.
    # Depth 17 is the exterior lens. All inner layers share its projection.
    y,z=np.broadcast_arrays(y,z)
    lo=np.full(y.shape,3100.)
    hi=np.full(y.shape,3500.)
    for _ in range(23):
        x=(lo+hi)/2
        inside=hull(x,y,z)<0
        lo,hi=np.where(inside,x,lo),np.where(inside,hi,x)
    return (lo+hi)/2-17.


def rear_lamp(y,z):
    # One arched outer perimeter. The top climbs around both corners
    # of the trunk lid, then rolls into the sloping inner jamb.
    a=abs(y)
    # The long diagonal follows the quarter taper. Only the last portion
    # turns across the top to tuck under the wing.
    v=z-642
    outer=a-797+.31*v+.00232*v*v
    arch=blend(outer,z-852+.055*(a-605),9)
    floor=632+.000005*y*y
    inner=blend(773-.000008*y*y-z,a-602+.225*(z-747),5)
    return blend(blend(arch,floor-z,6),-inner,6)


def duct(x,y,z):
    # Tapered throat, with a tight top edge and a broad lower radius.
    v=z-539
    return rounded(x-1924+.08*v,v,86+.41*v,112,19)


def rounded(u,v,w,h,r):
    a,b=abs(u)-w+r,abs(v)-h+r
    return np.hypot(np.maximum(a,0),np.maximum(b,0))+np.minimum(np.maximum(a,b),0)-r

# Shared centre, half height and rise of the front combination lamp cut.
INDICATOR_Z=423.
INDICATOR_RISE=.020
INDICATOR_HALF_HEIGHT=29.

def fascia(y,z):
    a=abs(y)
    return (rounded(y,z-290,426+.16*(z-290),88,27),
            rounded(a-610,z-291-.045*(a-610),142,57,14),
            rounded(a-638,z-INDICATOR_Z-INDICATOR_RISE*(a-638),148,INDICATOR_HALF_HEIGHT,11))

def openings(x,y,z):
    nose=np.maximum(x+555,np.minimum.reduce(fascia(y,z)))
    rear=np.maximum(3140-x,rear_lamp(y,z))
    exhaust=np.maximum(2990-x, blend(abs(y)-662+.22*(z-347),z-349,12))
    return np.minimum.reduce([arch(x,y,z),duct(x,y,z),nose,rear,exhaust])
