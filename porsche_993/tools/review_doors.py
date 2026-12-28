from pathlib import Path
import bpy as b
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from math import radians

out = Path(__file__).resolve().parents[1]/'out/doors'
render_out = Path('/tmp/blender-works/porsche_993/doors')
render_out.mkdir(parents=True, exist_ok=True)
b.ops.wm.read_factory_settings(use_empty=True)
b.ops.import_scene.gltf(filepath=str(out/'993_doors.glb'))
s = b.context.scene
body = s.objects['993 | Meshy body']
def tree(obj):
    mesh = obj.data
    return BVHTree.FromPolygons([obj.matrix_world @ v.co for v in mesh.vertices],
                                [p.vertices[:] for p in mesh.polygons])
shell = tree(body)
for tag in ['FL','FR','RL','RR']:
    pivot = s.objects[('Steer.' if tag[0]=='F' else 'Axle.')+tag]
    roll = s.objects['Roll.'+tag]
    assert roll.parent == pivot
    pivot.rotation_mode = roll.rotation_mode = "XYZ"
    for angle in (range(-30,31,5) if tag[0]=='F' else [0]):
        pivot.rotation_euler.z = radians(angle)
        roll.rotation_euler.y = radians(angle*3)
        b.context.view_layer.update()
        if angle:
            assert abs(pivot.matrix_world[0][1]) > .05
        hits = [o.name for o in pivot.children_recursive if o.type=='MESH' and shell.overlap(tree(o))]
        if hits:
            print('CONTACT',tag,angle,hits,flush=True)
    pivot.rotation_euler.z = roll.rotation_euler.y = 0
print('Checked',flush=True)
s.render.engine='CYCLES'
s.cycles.samples=12
s.cycles.use_denoising=True
s.render.resolution_x=1200
s.render.resolution_y=680
s.render.resolution_percentage=100
s.world=b.data.worlds.new('Studio')
s.world.color=(.44,.49,.57)
b.ops.mesh.primitive_plane_add(size=200)
floor=b.data.materials.new('Stage')
floor.use_nodes=True
floor.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value=(.028,.035,.05,1)
b.context.object.data.materials.append(floor)
target=Vector((0,0,.68))
for xyz,power,size in [((-3,-4,5),580,5),((2,3,4),950,4),((-4,2,2),350,3)]:
    b.ops.object.light_add(type='AREA',location=xyz)
    lamp=b.context.object
    lamp.rotation_euler=(target-lamp.location).to_track_quat('-Z','Y').to_euler()
    lamp.data.energy=power
    lamp.data.size=size
b.ops.object.camera_add(location=(-5.2,-7.8,2.55))
s.camera=b.context.object
s.camera.data.lens=70
s.camera.rotation_euler=(target-s.camera.location).to_track_quat('-Z','Y').to_euler()
def render(name):
    s.render.filepath=str(render_out/(name+'.png'))
    b.ops.render.render(write_still=True)
render('studio')
s.camera.location.x *= -1
s.camera.rotation_euler=(target-s.camera.location).to_track_quat('-Z','Y').to_euler()
render('back')
s.camera.location.x *= -1
s.camera.rotation_euler=(target-s.camera.location).to_track_quat('-Z','Y').to_euler()
s.camera.location=(0,-4.3,.78)
s.camera.rotation_euler=(Vector((0,0,.58))-s.camera.location).to_track_quat('-Z','Y').to_euler()
render('door')
s.render.engine='BLENDER_WORKBENCH'
s.display.shading.light='MATCAP'
s.display.shading.studio_light='metal_carpaint.exr'
s.display.shading.color_type='SINGLE'
s.display.shading.show_object_outline=False
render('reflection')
# Display the editable quads from the Blender file instead of GLB triangulation.
b.ops.wm.open_mainfile(filepath=str(out/'993_doors.blend'))
s=b.context.scene
s.render.engine='BLENDER_WORKBENCH'
s.display.shading.color_type='MATERIAL'
s.display.shading.light='STUDIO'
s.display.shading.studio_light='paint.sl'
s.display.shading.show_object_outline=False
s.render.resolution_x=1200
s.render.resolution_y=680
s.render.resolution_percentage=100
b.ops.object.camera_add(location=(0,-4.3,.78))
s.camera=b.context.object
s.camera.data.lens=70
s.camera.rotation_euler=(Vector((0,0,.58))-s.camera.location).to_track_quat('-Z','Y').to_euler()
o=s.objects['993 | Meshy body']
ink=b.data.materials.new('Edge overlay')
ink.diffuse_color=(.015,.036,.06,1)
o.data.materials.append(ink)
wire=o.modifiers.new('Editable panel flow','WIREFRAME')
wire.use_replace=False
wire.thickness=.0011
wire.use_even_offset=False
wire.offset=1
wire.material_offset=4
render('wire')
