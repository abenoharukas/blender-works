"""Local drawing axes. Metres, north edge of the office drawing at +Y."""
from math import dist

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
# Register all levels to the same office wall runs. The podium extends
# the two straight flanks south. The hotel starts at the two changes of
# direction, keeping both oblique flanks and the north wall continuous.
SOUTH = OFFICE[3][1] - 86
STORE = ((OFFICE[0][0], SOUTH), (OFFICE[1][0], SOUTH), *OFFICE[2:])
HOTEL = (OFFICE[-1], *OFFICE[2:5])
# CCW. The third edge is shared with the building, never a guardrail.
DECKS = {16: (*STORE[:2], OFFICE[1], OFFICE[0]),
         38: (*OFFICE[:2], HOTEL[1], HOTEL[0])}


def hotel_front(x):
    (u,v),(r,s) = HOTEL[:2]
    return v + (s-v)*(x-u)/(r-u)


COURT = ((-21,12), (18,17.7), (18,26), (-21,26))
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
    return STORE if f < 16 else OFFICE if f < 38 else HOTEL


def edges(poly):
    return zip(poly, poly[1:]+poly[:1])


def area(poly):
    return sum(x*v-y*u for (x,y),(u,v) in edges(poly)) / 2


def zone_plans():
    for k,(a,b) in enumerate(zip([55,235,428,572],[235,428,572,747])):
        yield trace((a if k else 89,227),(b if k<3 else 728,227),(b,53),(a,53))
    for a,b in zip([110,235,428],[235,428,620]):
        yield trace((a,533),(b,533),(b,378),(a,378))
