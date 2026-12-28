"""blender -b --factory-startup -P build_wheels.py"""
from pathlib import Path
from math import pi, sin, cos, radians
import sys
import bpy
import numpy as np
from mathutils import Matrix, Vector

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT))
from build_reference import load_mesh, SOURCE

OUT = ROOT / 'out/wheels'
OUT.mkdir(parents=True, exist_ok=True)
# Meshy scan coordinates, metres. Front is -X. Cut inside the lip.
AXLES = [('F', -1.250, .746, .342), ('R', 1.124, .735, .339)]
SIDES = [('L', -1), ('R', 1)]


def material(name, rgb, metal=0, rough=.45):
    mat = bpy.data.materials.new(name)
    mat.diffuse_color = (*rgb, 1)
    mat.use_nodes = True
    shader = mat.node_tree.nodes.get('Principled BSDF')
    for key, value in [('Base Color', (*rgb, 1)), ('Metallic', metal), ('Roughness', rough)]:
        shader.inputs[key].default_value = value
    return mat


def carve():
    body = load_mesh(SOURCE)
    body.name = '993 | Meshy body'
    mesh = body.data
    mesh.transform(Matrix.Translation((0, 0, .684)) @ Matrix.Scale(2.3, 4))
    # Weld UV duplicates without losing per-corner texture coordinates.
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.mesh.remove_doubles(threshold=1e-7)
    bpy.ops.object.mode_set(mode='OBJECT')
    liner = material('Wheelhouse', (.009, .011, .014))
    mesh.materials.append(liner)
    cutters = []
    for axle, x, y, radius in AXLES:
        for side, sign in SIDES:
            bpy.ops.mesh.primitive_cylinder_add(vertices=128, radius=radius, depth=.70,
                location=(x, sign*.79, .333), rotation=(pi/2, 0, 0))
            cutter = bpy.context.object
            cutter.data.materials.append(mesh.materials[0])
            cutter.data.materials.append(liner)
            for face in cutter.data.polygons:
                face.material_index = 1
                face.use_smooth = len(face.vertices) == 4
            cutters.append(cutter)
    bpy.ops.object.select_all(action='DESELECT')
    for obj in cutters:
        obj.select_set(True)
    bpy.ops.object.join()
    tool = bpy.context.object
    bpy.context.view_layer.objects.active = body
    body.select_set(True)
    mod = body.modifiers.new('Wheel wells', 'BOOLEAN')
    mod.object = tool
    mod.operation = 'DIFFERENCE'
    mod.solver = 'MANIFOLD'
    bpy.ops.object.modifier_apply(modifier=mod.name)
    bpy.data.objects.remove(tool, do_unlink=True)
    print('Carved', len(mesh.polygons), sum(f.material_index for f in mesh.polygons), flush=True)
    assert 500000 < len(mesh.polygons) < 1800000
    bpy.ops.wm.save_as_mainfile(filepath=str(OUT/'shell.blend'))
    return body


def reduce_shell(body):
    bpy.context.view_layer.objects.active = body
    mod = body.modifiers.new('Body triangle budget', 'DECIMATE')
    mod.ratio = 62000 / len(body.data.loop_triangles)
    mod.use_collapse_triangulate = True
    bpy.ops.object.modifier_apply(modifier=mod.name)


def assembly(axle, x, y, side, sign, mats):
    import bmesh
    tag = axle + side
    group = bpy.data.collections.new('Wheel ' + tag)
    bpy.context.scene.collection.children.link(group)

    def link(name, data, parent):
        obj = bpy.data.objects.new(name + '.' + tag, data)
        group.objects.link(obj)
        obj.parent = parent
        obj.empty_display_size = .06
        return obj

    pivot = link('Steer' if axle == 'F' else 'Axle', None, None)
    pivot.location = (x, sign*y, .330)
    spin = link('Roll', None, pivot)

    def part(name, rows, mat, parent=spin, closed=True):
        n = len(rows[0])
        pts = [(u*.001, sign*v*.001, w*.001) for row in rows for u,v,w in row]
        faces = []
        for i in range(len(rows) if closed else len(rows)-1):
            a, b = i*n, (i+1) % len(rows)*n
            for j in range(n):
                k = (j+1) % n
                faces.append((a+j,a+k,b+k,b+j))
        if not closed:
            faces.extend([tuple(range(n)), tuple(range(len(pts)-n,len(pts)))])
        data = bpy.data.meshes.new(name)
        data.from_pydata(pts, [], faces)
        bm = bmesh.new()
        bm.from_mesh(data)
        bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
        bm.to_mesh(data)
        bm.free()
        data.materials.append(mats[mat])
        for face in data.polygons:
            face.use_smooth = True
        return link(name, data, parent)

    def turn(name, profile, mat, n=56, dx=0, dz=0):
        return part(name, [[(dx+r*cos(t), h, dz+r*sin(t))
                     for t in np.arange(n)*2*pi/n] for h,r in profile], mat)

    # Dimensions in mm, axial offset measured outward from the rolling centre.
    width = 108 if axle == 'F' else 126
    tread = [(-width+6,231),(-width,266),(-width,289),(-width+9,314),
             (-width+18,326),(-width+29,330)]
    shoulder = [(-h,r) for h,r in reversed(tread)]
    for h in (-.5*width, 0, .5*width):
        tread.extend([(h-5,330),(h-3,323),(h+3,323),(h+5,330)])
    turn('Tyre', tread+shoulder, 'rubber', 72)
    w = width
    turn('Rim', [(-w+7,234),(w-5,234),(w+1,237),(w+4,235),(w+4,228),
                 (w-3,224),(w-20,220),(-w+7,220)], 'silver', 72)
    turn('Rotor', [(5,35),(5,174),(7,178),(21,178),(23,174),(23,35)], 'steel')
    turn('Hub', [(18,1),(18,65),(w-16,77),(w,58),(w+3,34),(w+3,1)], 'silver')
    turn('Cap', [(w,1),(w,33),(w+5,32),(w+6,1)], 'graphite', 32)
    for i in range(5):
        t = 2*pi*i/5 + pi/2
        rows = []
        for r,b,h,u in [(46,47,0,0),(76,43,2,2),(128,28,3,7),
                        (189,30,-4,10),(219,42,-8,11),(232,46,-8,11)]:
            rows.append([(r*cos(t)-(u+j*b)*sin(t), w+h+d, r*sin(t)+(u+j*b)*cos(t))
                         for j,d in [(-1,-29),(-1,-8),(-.8,-2),(0,1),(.8,-2),(1,-8),(1,-29),(0,-33)]])
        part('Spoke%d'%i, rows, 'silver', closed=False)
        a = t+pi/5
        turn('Bolt%d'%i, [(w-6,1),(w-6,12),(w+3,11),(w+4,1)], 'graphite',
             12, 48*cos(a), 48*sin(a))
    # U-section clears the rotating disc and stays fixed to the steering knuckle.
    rows = [[(r*cos(t),h,r*sin(t)) for r,h in
             [(139,-6),(194,-6),(200,0),(200,36),(194,43),(139,43),
              (139,29),(183,29),(183,0),(139,0)]] for t in np.linspace(-.39,.39,9)]
    part('Caliper', rows, 'red', pivot, False)


def build():
    if '--reuse-shell' in sys.argv:
        bpy.ops.wm.open_mainfile(filepath=str(OUT/'shell.blend'))
        body = bpy.data.objects['993 | Meshy body']
    else:
        body = carve()
    mats = dict(rubber=material('Tyre',(.019,.021,.025),0,.64),
                silver=material('Alloy',(.63,.66,.71),.78,.25),
                steel=material('Brake steel',(.23,.25,.28),.68,.36),
                graphite=material('Graphite',(.06,.07,.08),.55,.33),
                red=material('Caliper lacquer',(.56,.014,.008),.24,.26))
    for axle,x,y,_ in AXLES:
        for side,sign in SIDES:
            assembly(axle,x,y,side,sign,mats)
    bpy.ops.object.select_all(action='DESELECT')
    for area in bpy.context.screen.areas:
        if area.type == 'VIEW_3D':
            space = area.spaces.active
            space.overlay.show_overlays = False
            space.shading.color_type = 'TEXTURE'
            view = space.region_3d
            view.view_location = (0,0,.65)
            view.view_distance = 6
            view.view_rotation = Vector((5,7,-2)).to_track_quat('-Z','Y')
    bpy.context.preferences.filepaths.save_version = 0
    bpy.ops.wm.save_as_mainfile(filepath=str(OUT/'993_full.blend'))
    reduce_shell(body)
    print('Triangles',sum(len(o.data.loop_triangles) for o in bpy.context.scene.objects if o.type=='MESH'))
    bpy.ops.wm.save_as_mainfile(filepath=str(OUT/'993_light.blend'))
    bpy.ops.export_scene.gltf(filepath=str(OUT/'993_light.glb'), export_yup=True)


if __name__ == '__main__':
    build()
