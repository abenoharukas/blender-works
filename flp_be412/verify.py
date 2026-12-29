"""Measure saved FLP Be 4/12 geometry in world coordinates."""
from pathlib import Path
import bpy
from mathutils import Vector
from bpy_extras.object_utils import world_to_camera_view

bpy.ops.wm.open_mainfile(filepath=str(Path(__file__).parent / 'out' / 'flp_be412.blend'))
scene = bpy.context.scene
bpy.context.view_layer.update()

all_y_min = []
all_y_max = []

for i in range(1, 4):
    car = bpy.data.objects[f'Car {i}']
    objects = car.children

    def parts(name):
        return [obj for obj in objects if obj.name.split('.')[0] == name]

    assert len(parts('Side frame')) == len(parts('Air spring')) == 4
    assert len(parts('Primary coil')) == len(parts('Damper')) == len(parts('Brake shoe')) == 8
    assert len(parts('Traction motor')) == (4 if i == 1 else 0)

    axles = sorted(o.location.y for o in parts('Axle'))
    assert len(axles) == 4
    expected_wb = 2.00 if i == 1 else 1.80
    for k in (0, 2):
        assert abs(axles[k + 1] - axles[k] - expected_wb) < 0.001, (i, axles)

    treads = [o for o in parts('Wheelset') if o.active_material.name == 'Machined wheel steel']
    assert len(treads) == 8
    for tread in treads:
        zs = [(tread.matrix_world @ v.co).z for v in tread.data.vertices]
        assert abs(min(zs)) < 0.001 and abs(max(zs) - 0.720) < 0.001, (i, min(zs), max(zs))

    assert len(parts('Door centre seal')) == 4  # 2 double doors per side
    if i == 1:
        assert len(parts('Collector')) == 2
        assert len(parts('Insulator')) == 4
        for shoe in parts('Collector'):
            assert abs(shoe.location.z + shoe.dimensions.z / 2 - 5.050) < 0.002
    else:
        assert len(parts('Collector')) == 0

    if i == 2:
        hvac_top = max((o.matrix_world @ Vector(p)).z
                       for o in parts('Air conditioning') for p in o.bound_box)
        assert abs(hvac_top - 3.820) < 0.002, hvac_top
        low_z = min((o.matrix_world @ Vector(p)).z
                    for o in parts('Low-floor deck') for p in o.bound_box)
        assert 0.30 < low_z < 0.35, low_z

    if i in (1, 3):
        assert len(parts('FLP smile')) == 1
        smile_verts = [v.co for v in parts('FLP smile')[0].data.vertices]
        z_left = max(p.z for p in smile_verts if p.x < -0.35)
        z_right = max(p.z for p in smile_verts if p.x > 0.35)
        assert z_right - z_left > 0.10, (z_left, z_right)
        assert len(parts('Lower headlight')) == 2
        assert len(parts('Top headlight')) == 1
        assert len(parts('Headlight bezel')) == 3
        assert len(parts('Headlight reflector')) == 3
        assert len(parts('Headlight lens')) == 3
        assert len(parts('Destination glass')) == 1

    hull_objs = parts('Car shell') + parts('Cab bumper') + parts('Car roof')
    hull = [obj.matrix_world @ v.co for obj in hull_objs for v in obj.data.vertices]
    y_lo, y_hi = min(p.y for p in hull), max(p.y for p in hull)
    width = max(p.x for p in hull) - min(p.x for p in hull)
    assert abs(width - 2.650) < 0.002, (i, width)
    expected_span = [(0.360, 19.660), (20.110, 37.910), (38.360, 57.660)][i - 1]
    assert abs(y_lo - expected_span[0]) < 0.005, (i, y_lo, expected_span)
    assert abs(y_hi - expected_span[1]) < 0.005, (i, y_hi, expected_span)

    corners = [obj.matrix_world @ Vector(p) for obj in objects for p in obj.bound_box]
    all_y_min.append(min(p.y for p in corners))
    all_y_max.append(max(p.y for p in corners))
    for p in corners:
        q = world_to_camera_view(scene, bpy.data.objects['train'], p)
        assert q.z > 0 and 0.0 < q.x < 1.0 and 0.0 < q.y < 1.0, (i, p, q)
    print(f'Car {i}: body Y {y_lo:.3f} to {y_hi:.3f} m, width {width:.3f} m, OK')

total_len = max(all_y_max) - min(all_y_min)
assert abs(min(all_y_min)) < 0.002 and abs(max(all_y_max) - 58.020) < 0.005, (min(all_y_min), max(all_y_max))
print(f'Total length over GFV couplers: {total_len:.3f} m (target 58.020 m), OK')

# Clear sight lines through opposite passenger windows (above seat backs, Z = 2.30 m)
deps = bpy.context.evaluated_depsgraph_get()
for i in range(1, 4):
    car = bpy.data.objects[f'Car {i}']
    panes = [o for o in car.children if o.name.split('.')[0] == 'Glazing']
    expected_panes = 16 if i in (1, 3) else 14
    assert len(panes) == expected_panes, (i, len(panes))
    checked = 0
    for pane in panes:
        assert any(n.type == 'BSDF_TRANSPARENT' for n in pane.active_material.node_tree.nodes)
        center = sum((Vector(p) for p in pane.bound_box), Vector()) / 8
        if center.x < 0 or pane.dimensions.y < 1.1:
            continue
        y = (car.matrix_world @ center).y
        origin = Vector((-2.0, y, 2.30))
        for x in (-1.313, 1.313):
            hit, pt, _, _, ob, _ = scene.ray_cast(deps, origin, Vector((1, 0, 0)))
            assert hit and ob in panes and abs(pt.x - x) < 0.005, (i, y, ob, pt)
            origin = pt + Vector((0.002, 0, 0))
        checked += 1
    assert checked == 7, (i, checked)
    print(f'Car {i}: {checked} clear sight lines')
