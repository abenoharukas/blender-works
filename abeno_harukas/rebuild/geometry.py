"""Local drawing axes. Metres, north edge of the office drawing at +Y."""
from math import radians, tan

# 144 dpi crop of the brochure. The 78 and 57 m dimension chains end at
# different points. Interpolate independently on either side of the core.
def office_xy(u, v):
    if v <= 227:
        y = 34 - (v-53)*19/174
    elif v <= 378:
        y = 15 - (v-227)*16.8/151
    else:
        y = -1.8 - (v-378)*17/155
    return (u-401)*78/692, y


def trace(*pts):
    return tuple(office_xy(*p) for p in pts)


OFFICE = trace((110,533), (726,533), (726,244), (747,53), (55,53), (110,340))
# The angled hotel front faces the station. Both kinks and the rear
# corners come from the office survey. Extensions below are photo estimates.
HOTEL = (*OFFICE[:3], OFFICE[-1])
SOUTH, NORTH = -26.8, 59.2
LIFT = ((-14,34),(-14,57),(-32,57),(-32,34))
LOBBY = (*OFFICE[:4], *LIFT, *OFFICE[4:])
# Plan angles inferred from refs/22. Keep the structural grid on OFFICE.
def rear_west(y):
    x0,y0 = OFFICE[5]
    return x0-(y0-y)*tan(radians(5))


def rear_east(y):
    x0,y0 = OFFICE[2]
    return x0+(y0-y)*tan(radians(2.5))


REAR = ((rear_west(SOUTH),SOUTH),(rear_east(SOUTH),SOUTH),*OFFICE[2:4])
STORE = (*REAR,(37,34),(37,NORTH),(-14,NORTH),*LIFT[1:],*OFFICE[4:])
BRIDGE = (*REAR,(49,34),(49,NORTH),(-14,NORTH),*LIFT[1:],*OFFICE[4:])
DECKS = {16: (LIFT[0],(49,34),(49,NORTH),(-14,NORTH)),
         38: (*OFFICE[2:5], OFFICE[-1])}
REAR_ROOF = (*REAR[:3], OFFICE[1], OFFICE[0], OFFICE[5])


def rear_wrap(depth,side):
    # Outer return parallels the splayed flank. The grille tapers in
    # depth along the back and terminates well before the east corner.
    y = SOUTH-depth
    return ((rear_west(y)-side,y),(5,SOUTH-depth*.45),(5,SOUTH),
            REAR[0], (rear_west(1),1),(rear_west(1)-side,1))


def hotel_front(x):
    (u,v),(r,s) = HOTEL[-1], HOTEL[2]
    return v + (s-v)*(x-u)/(r-u)


COURT = ((-21,-11),(18,-11),(18,3.7),(-21,-2))
ARCADE = ((-12,-12),(9,-12),(9,2),(-12,2))
VOID = [trace((125,339),(180,339),(180,267),(125,267)),
        trace((242,339),(326,339),(326,267),(242,267))]
# Piecewise floor schedule. 61 is the upper roof screen datum.
ANCHORS = {1:0, 2:6.6, 15:72, 16:80, 17:86, 19:97, 21:108,
           37:181.6, 38:190, 39:196, 56:269, 57:273.5, 58:278,
           59:282, 60:288, 61:300}
Z = {i:a+(b-a)*(i-f)/(g-f) for (f,a),(g,b) in
     zip(ANCHORS.items(),list(ANCHORS.items())[1:]) for i in range(f,g)}
Z[61] = 300


def plan(f):
    if f < 16:
        return STORE if f < 13 else BRIDGE
    return LOBBY if f < 23 else OFFICE if f < 38 else HOTEL


def edges(poly):
    return zip(poly, poly[1:]+poly[:1])


def area(poly):
    return sum(x*v-y*u for (x,y),(u,v) in edges(poly)) / 2


def zone_plans():
    for k,(a,b) in enumerate(zip([55,235,428,572],[235,428,572,747])):
        yield trace((a if k else 89,227),(b if k<3 else 728,227),(b,53),(a,53))
    for a,b in zip([110,235,428],[235,428,620]):
        yield trace((a,533),(b,533),(b,378),(a,378))
