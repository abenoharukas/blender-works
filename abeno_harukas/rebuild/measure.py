"""Read back the saved Blender file, measure its splines and export a schedule."""
import bpy
from pathlib import Path
from math import dist, isclose
import csv
from mathutils import Vector
from bpy_extras.object_utils import world_to_camera_view

out = Path(__file__).resolve().parents[1]/'out'/'rebuild'
bpy.ops.wm.open_mainfile(filepath=str(out/'Harukas.blend'))
scene = bpy.context.scene
objects = scene.objects


def loop(name):
    o = objects[name]
    return [tuple((o.matrix_world@p.co.xyz).xy) for p in o.data.splines[0].points]


def measure(points):
    return abs(sum(x*v-y*u for (x,y),(u,v) in
                   zip(points,points[1:]+points[:1])))/2


def size(points):
    return [max(col)-min(col) for col in zip(*points)]


assert isclose(scene.camera.location.z,1.7,abs_tol=.001)
assert abs(measure(loop('F01 Slab'))-6100)<100
office = loop('F24 Slab')
assert len(office)==6 and abs(dist(office[3],office[4])-78)<.01
assert abs(dist(office[0],office[1])-69.43)<.01
# Compare the saved glass vertices, not just the input plan constants.
# Both transfer levels must partition their parent into deck and upper plate.
for f in (16,38):
    lower, upper = (loop(f'F{k:02} Slab') for k in (f-1,f))
    deck = loop(f'F{f} Deck')
    assert len(deck)==4 and deck[:2]==lower[:2] and deck[2:]==upper[1::-1]
    assert abs(measure(lower)-measure(upper)-measure(deck)) < .001
    assert lower[2:] == (upper[2:] if f==16 else upper[1:]+upper[:1])
    if f==16:
        assert all(lower[i][0]==upper[i][0] for i in (0,1))
    z = objects[f'F{f:02} Slab'].location.z + objects[f'F{f:02} Slab'].data.extrude
    for k, expected in ((f-1,lower),(f,upper)):
        glass = bpy.data.collections[f'{k:02} Envelope'].objects
        ring = {tuple(v.co.xy) for o in glass if o.name.startswith('Lobby and transfer glazing')
                for v in o.data.vertices if abs(v.co.z-z)<.001}
        assert ring == set(expected), (k,ring,expected)
    print(f'F{f} aligned glazing and deck, area {measure(deck):.2f} m²')

assert len(objects['F45 Slab'].data.splines)==2
assert len(objects['F58 Slab'].data.splines)==1
assert len(objects['Observation roof'].data.splines)==2
assert 'Section ink' not in bpy.data.collections
elevations = []
with (out/'dimensions.csv').open('w',newline='') as fp:
    table = csv.writer(fp)
    table.writerow(['floor','z_m','max_width_m','max_depth_m','gross_outline_m2'])
    for floor in range(1,61):
        name = f'F{floor:02} Slab'
        ob = objects[name]
        z = ob.location.z+ob.data.extrude
        elevations.append(z)
        pts = loop(name)
        table.writerow([floor,round(z,3),*map(lambda a:round(a,2),size(pts)),round(measure(pts),2)])
        for x,y in pts:
            u,v,d = world_to_camera_view(scene,scene.camera,Vector((x,y,z)))
            assert .01<u<.99 and .01<v<.99 and d>0
    assert all(b>a for a,b in zip(elevations,elevations[1:]))
    table.writerow([])
    table.writerow(['suite','model_m2','brochure_m2','error_pct'])
    documented = [350.2,416.8,312.6,353.2,239.4,371.4,373.6]
    areas = []
    for i,target in enumerate(documented,1):
        zone = loop(f'F24 Suite {i}')
        actual = measure(zone)
        assert abs(size(zone)[1]-(19 if i<=4 else 17))<.005
        assert abs(actual/target-1)<.02
        table.writerow([i,round(actual,2),target,round(100*(actual/target-1),2)])
        areas.append(actual)
    table.writerow(['Total',round(sum(areas),2),sum(documented)])
    print('Office rental and source',sum(areas),sum(documented))
print('Checked floor outlines, suite areas, atrium, elevations and camera.')
