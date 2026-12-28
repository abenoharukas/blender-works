from pathlib import Path
import bpy as b
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from math import radians

out = Path(__file__).resolve().parents[1]/'out/wheels'
render_out = Path('/tmp/blender-works/porsche_993/wheels')
render_out.mkdir(parents=True, exist_ok=True)
b.ops.wm.read_factory_settings(use_empty=True)
b.ops.import_scene.gltf(filepath=str(out/'993_light.glb'))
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
s.objects['Steer.FL'].rotation_euler.z = radians(25)
s.objects['Steer.FR'].rotation_euler.z = radians(25)
render('steer')
s.objects['Steer.FL'].rotation_euler.z = s.objects['Steer.FR'].rotation_euler.z = 0
mat=body.data.materials[0]
nt=mat.node_tree
output=next(n for n in nt.nodes if n.type=='OUTPUT_MATERIAL')
wire=nt.nodes.new('ShaderNodeWireframe')
wire.use_pixel_size=True
wire.inputs[0].default_value=.66
mix=nt.nodes.new('ShaderNodeMixShader')
em=nt.nodes.new('ShaderNodeEmission')
em.inputs[0].default_value=(1,.62,.055,1)
clay=nt.nodes.new('ShaderNodeBsdfPrincipled')
clay.inputs['Base Color'].default_value=(.04,.055,.085,1)
clay.inputs['Roughness'].default_value=.33
nt.links.new(clay.outputs[0],mix.inputs[1])
nt.links.new(em.outputs[0],mix.inputs[2])
nt.links.new(wire.outputs[0],mix.inputs[0])
nt.links.new(mix.outputs[0],output.inputs[0])
s.cycles.samples=32
render('wire')
