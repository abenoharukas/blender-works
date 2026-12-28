"""Read back the saved Blender file, measure its splines and export a schedule."""
import bpy
from pathlib import Path
from math import atan2, degrees, dist, isclose
import csv
import sys
from mathutils import Vector
from bpy_extras.object_utils import world_to_camera_view

out = Path(__file__).resolve().parent/'out'
report_out = Path('/tmp/blender-works/abeno_harukas')
report_out.mkdir(parents=True, exist_ok=True)
argv = sys.argv[sys.argv.index('--')+1:] if '--' in sys.argv else []
blend_path = Path(argv[0]) if argv else (out/'abeno_harukas.blend')
bpy.ops.wm.open_mainfile(filepath=str(blend_path))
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
# Check the actual asymmetric outlines, their landings and the two
# independent roof patches on the department store.
ground = loop('F01 Slab')
cantilever = loop('F13 Slab')
lobby = loop('F16 Slab')
hotel = loop('F38 Slab')
assert loop('Footprint') == ground == loop('F12 Slab')
assert cantilever == loop('F15 Slab')
assert isclose(max(x for x,y in cantilever)-max(x for x,y in ground),10)
assert isclose(size(ground)[1],86,abs_tol=.001)
assert lobby == loop('F22 Slab') and loop('F23 Slab') == office
assert lobby[4:8] == loop('Lift head roof')
assert lobby[:4]+lobby[8:] == office
assert hotel == office[:3]+office[-1:]
assert loop('F38 Deck') == office[2:5]+office[-1:]
assert loop('F16 Deck') == [lobby[4],*cantilever[4:7]]
for f,lower,upper,roofs in (
        (16,cantilever,lobby,['F16 Deck','Rear plant deck']),
        (23,lobby,office,['Lift head roof']),
        (38,office,hotel,['F38 Deck'])):
    roof_area = sum(measure(loop(n)) for n in roofs)
    assert abs(measure(lower)-measure(upper)-roof_area)<.002
    for k,expected in ((f-1,lower),(f,upper)):
        walls = bpy.data.collections[f'{k:02} Envelope'].objects
        ring = {tuple(v.co.xy) for o in walls if o.name.startswith(
            ('Lobby and transfer glazing','Vision glazing','Crown leg','Mast glass'))
            for v in o.data.vertices}
        assert set(expected)<=ring, (k,set(expected)-ring)
    print(f'F{f} roof area {roof_area:.2f} m²')
for f in range(2,23):
    holes = objects[f'F{f:02} Slab'].data.splines
    assert measure([tuple(v.co.xy) for v in holes[-1].points])==108
for f in range(38,58):
    group = bpy.data.collections[f'{f:02} Envelope'].objects
    leg, = [o for o in group if o.name.startswith('Crown leg')]
    assert leg.active_material.name == 'Crown shaded glazing'
    if f>=56:
        arm, = [o for o in group if o.name.startswith('Crown crossbar')]
        assert arm.active_material == leg.active_material
        assert len({tuple(v.co) for v in leg.data.vertices} &
                   {tuple(v.co) for v in arm.data.vertices}) == 2
for f in range(16,37):
    group = bpy.data.collections[f'F{f:02} Interior'].objects
    for o in group:
        if o.name.startswith(('Lift and service','Lift cars')):
            assert max(v.co.x for v in o.data.vertices)<office[1][0]-2.7
# Each bar stores the four vertices of its start and end sections.
def axes(obj):
    vertices = obj.data.vertices
    def center(i):
        return sum((obj.matrix_world @ vertices[j].co for j in range(i,i+4)),Vector())/4
    return [(center(i),center(i+4)) for i in range(0,len(vertices),8)]


belts = {}
for f in (15,25,31,37):
    ob, = [o for o in objects if o.name.startswith(f'F{f} Posts')]
    belts[f] = axes(ob)
base_centers = []
errors = []
for e,lo,hi in ((1,16,31),(1,33,37),(4,16,25),(4,27,37),
                (1,1,15),(2,1,15),(10,1,15),(11,1,15)):
    prefix = f'Mast {e} F{lo} '
    posts, = [o for o in objects if o.name.startswith(prefix+'post')]
    diagonals, = [o for o in objects if o.name.startswith(prefix+'diagonal')]
    assert len(posts.data.vertices)==16
    assert len(diagonals.data.vertices)==16*((hi-lo+1)//2)
    columns = axes(posts)
    for bottom,top in columns:
        errors.append((bottom.xy-top.xy).length)
        errors.append(min((top-a).length for a,b in belts[hi]))
        if lo==1:
            base_centers.append(bottom)
        else:
            errors.append(min((bottom-b).length for a,b in belts[{16:15,27:25,33:31}[lo]]))
    for i,(foot,peak) in enumerate(axes(diagonals)):
        errors.append((foot.xy-columns[i%2][0].xy).length)
        errors.append((peak.xy-(columns[0][0]+columns[1][0]).xy/2).length)
        assert peak.z>foot.z
    for k,z in ((lo,min),(hi,max)):
        slab = objects[f'F{k:02} Slab']
        assert abs(z(v.co.z for v in posts.data.vertices)-slab.location.z-slab.data.extrude)<.001
assert len({tuple(p) for p in base_centers})==8
assert max(errors)<.001, max(errors)
print(f'Maximum mast and belt error {1000*max(errors):.4f} mm')
rear = loop('Rear coping')
assert rear==loop('Rear soffit')
assert isclose(ground[0][1]-min(y for x,y in rear),2.35,abs_tol=.001)
assert rear[3]==ground[0] and rear[1][1]>rear[0][1]
west = degrees(atan2(office[5][0]-ground[0][0],office[5][1]-ground[0][1]))
east = degrees(atan2(ground[1][0]-office[2][0],office[2][1]-ground[1][1]))
assert isclose(west,5,abs_tol=.001) and isclose(east,2.5,abs_tol=.001)
assert isclose(rear[4][0]-rear[5][0],1.55,abs_tol=.001)
assert loop('Rear plant deck')==ground[:3]+[office[1],office[0],office[5]]
for f in range(1,16):
    points = loop(f'F{f:02} Slab')
    assert points[:3]==ground[:3] and points[-1]==ground[-1]
for obj in bpy.data.collections['Rear'].objects:
    if obj.name.startswith('Screen uprights'):
        assert all(dist(a.xy,b.xy)<.001 for a,b in axes(obj))
print(f'Rear plan angles {west:.2f} / {east:.2f} degrees, rear width {dist(*ground[:2]):.2f} m')
print('Checked crown glazing, mast spans, lift clearance and rear projection.')
top = bpy.data.collections['60 Envelope'].objects
assert max(v.co.z for o in top if o.name.startswith('Lobby and transfer glazing')
           for v in o.data.vertices)==296
assert max(v.co.z for o in top for v in o.data.vertices)==300

assert len(objects['F45 Slab'].data.splines)==2
assert len(objects['F58 Slab'].data.splines)==1
assert len(objects['Observation roof'].data.splines)==2
assert 'Section ink' not in bpy.data.collections
elevations = []
with (report_out/'dimensions.csv').open('w',newline='') as fp:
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
