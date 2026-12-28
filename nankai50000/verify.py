"""Measure saved geometry in world coordinates."""
from pathlib import Path
import bpy
from mathutils import Vector
from bpy_extras.object_utils import world_to_camera_view

bpy.ops.wm.open_mainfile(filepath=str(Path(__file__).parent/'out'/'nankai50000.blend'))
scene = bpy.context.scene
bpy.context.view_layer.update()
for i in range(1,7):
    objects = bpy.data.objects[f'Car {i}'].children
    def parts(name):
        return [obj for obj in objects if obj.name.split('.')[0]==name]

    assert len(parts('Side frame')) == len(parts('Air spring')) == 4
    assert len(parts('Primary coil')) == len(parts('Damper')) == len(parts('Brake shoe')) == 8
    assert len(parts('Traction motor')) == (4 if i in (2,4,5) else 0)
    axles = sorted(o.location.y for o in parts('Axle'))
    assert len(axles)==4
    for k in (0,2):
        assert abs(axles[k+1]-axles[k]-2.1)<.0001
    treads = [o for o in parts('Wheelset') if o.active_material.name=='Machined steel']
    assert len(treads)==8
    for tread in treads:
        heights = [(tread.matrix_world @ v.co).z for v in tread.data.vertices]
        assert abs(min(heights))<.0001 and abs(max(heights)-.86)<.0001
    assert len(parts('Plug door')) == 2
    pans = 2 if i in (2,5) else 0
    assert len(parts('Collector')) == 2*pans
    assert len(parts('Insulator')) == len(parts('Upper arm')) == len(parts('Lower arm')) == 4*pans
    for shoe in parts('Collector'):
        assert abs(shoe.location.z+shoe.dimensions.z/2-5.15)<.0001
    assert abs(max((o.matrix_world @ Vector(p)).z for o in parts('Air conditioning')
                   for p in o.bound_box)-4.057)<.0001
    assert len(parts('Lamp blade')) == (2 if i in (1,6) else 0)
    if i in (1,6):
        for wing in parts('Lamp blade'):
            assert wing.active_material == parts('Car shell')[0].active_material
            trailing = [v for v in wing.data.vertices if abs(v.co.y-3.7)<1e-5]
            assert len(trailing)>90
            for v in trailing:
                if 1.65<=v.co.z<=3.16:
                    assert abs(abs(v.co.x)-1.425)<1e-5
                previous = wing.data.vertices[v.index-1]
                assert abs(v.co.x-previous.co.x)<.00005
        globe, = parts('Cab globe')
        keel, = parts('Central keel')
        rib, = parts('Silver centre rib')
        assert .044 < rib.dimensions.x < .05
        assert max(v.co.y for v in rib.data.vertices if abs(v.co.z-2.43)<.001) > .50
        glass = [v.co for o in parts('Windshield') for v in o.data.vertices if abs(v.co.x)<.001]
        for z in (2.57,2.78,3.05,3.25):
            row = []
            for e in rib.data.edges:
                a,b = (rib.data.vertices[j].co for j in e.vertices)
                if min(a.z,b.z)<=z<max(a.z,b.z):
                    row.append(a.y+(b.y-a.y)*(z-a.z)/(b.z-a.z))
            gap = min(glass,key=lambda p: abs(p.z-z)).y-max(row)
            assert .028<gap<.065, (z,gap)
            depth = max(row)-min(row)
            print(f'Blade at {z:.2f} m: gap {1000*gap:.1f} mm, depth {1000*depth:.1f} mm')
            if z==2.57:
                assert .17 < depth < .21
        assert len(parts('Quarter light')) == 2
        # Local Y grows toward the car interior at either end.
        equator = min(v.co.y for v in globe.data.vertices)
        lower = min(v.co.y for v in globe.data.vertices if v.co.z < 1.65)
        assert lower-equator > .35
        assert min(v.co.y for v in keel.data.vertices) < equator-.45
        assert max(abs(v.co.x) for v in keel.data.vertices if v.co.z>2.29) < .08
        assert min(abs(v.co.x) for v in keel.data.vertices if v.co.z<.3) > .16
    hull = [obj.matrix_world @ v.co for obj in parts('Car shell')+parts('Compound nose')
            for v in obj.data.vertices]
    start = min(p.y for p in hull)
    end = max(p.y for p in hull)
    assert abs(start-([0,22,42.5,63,83.5,104][i-1])) < .0001
    assert abs(end-start-(21.5 if i in (1,6) else 20)) < .0001
    assert abs(max(p.x for p in hull)-min(p.x for p in hull)-2.85) < .0001
    corners = [obj.matrix_world @ Vector(p) for obj in objects for p in obj.bound_box]
    assert abs(max(p.z for p in corners)-(5.15 if pans else 4.057))<.0001
    for p in corners:
        q = world_to_camera_view(scene,bpy.data.objects['train'],p)
        assert q.z>0 and 0<q.x<1 and 0<q.y<1
    print(f'Car {i}: Y {start:.3f} to {end:.3f} m, OK')

# At eye level above the seat backs, the ray should meet only the two panes.
deps = bpy.context.evaluated_depsgraph_get()
for i in range(1,7):
    car = bpy.data.objects[f'Car {i}']
    panes = [o for o in car.children if o.name.split('.')[0]=='Glazing']
    count = [11,15,12,12,11,8][i-1]
    assert len(panes) == 2*(count+1+(i in (1,6)))
    assert sum(o.name.startswith('Seat back') for o in car.children)==count*(4 if i<5 else 3)
    checked = 0
    for pane in panes:
        assert any(n.type=='BSDF_TRANSPARENT' for n in pane.active_material.node_tree.nodes)
        center = sum((Vector(p) for p in pane.bound_box),Vector())/8
        if center.x<0 or pane.dimensions.y<.65:
            continue
        y = (car.matrix_world @ center).y
        origin = Vector((-2,y,2.71))
        for x in (-1.421,1.421):
            hit,pt,_,_,ob,_ = scene.ray_cast(deps,origin,Vector((1,0,0)))
            assert hit and ob in panes and abs(pt.x-x)<.001,(i,y,ob,pt)
            origin = pt+Vector((.001,0,0))
        checked += 1
    assert checked==count
    print(f'Car {i}: {checked} clear sight lines')
