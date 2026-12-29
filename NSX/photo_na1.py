"""Render the saved NSX in a projected photographic courtyard."""
import sys
from pathlib import Path
from mathutils import Vector
import bpy

root=Path(__file__).resolve().parent
out=Path('/tmp/blender-works/NSX')
bpy.ops.wm.open_mainfile(filepath=str(root/'out/na1.blend'))
s=bpy.context.scene
pods=bpy.data.collections['Raised lamps']
pods.hide_render=True
pods.hide_viewport=True
s.render.engine='CYCLES'
s.cycles.samples=14 if 'draft' in sys.argv else 32
s.cycles.max_bounces=6
s.cycles.use_denoising=True
s.render.resolution_x=1680
s.render.resolution_y=990
s.render.resolution_percentage=55 if 'draft' in sys.argv else 100
s.view_settings.view_transform='AgX'
s.view_settings.look='AgX - Medium High Contrast'
s.view_settings.exposure=.1
s.view_settings.use_white_balance=True
s.view_settings.white_balance_temperature=7500
s.view_settings.white_balance_tint=2
s.world.use_nodes=True
world=s.world.node_tree
img=bpy.data.images.load(str(out/'yard.hdr'))
img.pack()
def environment(tree):
    env=tree.nodes.new('ShaderNodeTexEnvironment')
    env.image=img
    return env
world.links.new(environment(world).outputs[0],world.nodes.get('Background').inputs[0])
world.nodes.get('Background').inputs[1].default_value=1
bpy.ops.mesh.primitive_plane_add(size=36,location=(1.25,0,.002))
ground=bpy.context.object
ground.name='Courtyard projection'
m=bpy.data.materials.new('Concrete')
m.use_nodes=True
ground.data.materials.append(m)
tree=m.node_tree
bs=tree.nodes.get('Principled BSDF')
tex=environment(tree)
point=tree.nodes.new('ShaderNodeNewGeometry').outputs['Position']
delta=tree.nodes.new('ShaderNodeVectorMath')
delta.operation='ADD'
delta.inputs[1].default_value=(-1.25,0,-1.7)
tree.links.new(point,delta.inputs[0])
tree.links.new(delta.outputs[0],tex.inputs[0])
value=tree.nodes.new('ShaderNodeVectorMath')
value.operation='SCALE'
value.inputs['Scale'].default_value=.79
tree.links.new(tex.outputs[0],value.inputs[0])
tree.links.new(value.outputs[0],bs.inputs['Base Color'])
bs.inputs['Roughness'].default_value=.83
noise=tree.nodes.new('ShaderNodeTexNoise')
noise.inputs['Scale'].default_value=310
tree.links.new(point,noise.inputs[0])
bump=tree.nodes.new('ShaderNodeBump')
bump.inputs['Strength'].default_value=.38
bump.inputs['Distance'].default_value=.001
tree.links.new(noise.outputs[0],bump.inputs['Height'])
tree.links.new(bump.outputs[0],bs.inputs['Normal'])
# Blend the projection into the real panorama outside the parking bay.
distance=tree.nodes.new('ShaderNodeVectorMath')
distance.operation='LENGTH'
tree.links.new(delta.outputs[0],distance.inputs[0])
fade=tree.nodes.new('ShaderNodeMapRange')
fade.inputs['From Min'].default_value=6
fade.inputs['From Max'].default_value=15
fade.interpolation_type='SMOOTHERSTEP'
tree.links.new(distance.outputs['Value'],fade.inputs[0])
mix=tree.nodes.new('ShaderNodeMixShader')
tree.links.new(fade.outputs[0],mix.inputs[0])
tree.links.new(bs.outputs[0],mix.inputs[1])
tree.links.new(tree.nodes.new('ShaderNodeBsdfTransparent').outputs[0],mix.inputs[2])
tree.links.new(mix.outputs[0],tree.nodes.get('Material Output').inputs[0])
paint=bpy.data.materials['Formula Red'].node_tree.nodes.get('Principled BSDF')
paint.inputs['Base Color'].default_value=(.52,.004,.002,1)
paint.inputs['Metallic'].default_value=0
paint.inputs['Roughness'].default_value=.32
paint.inputs['Coat Weight'].default_value=1
paint.inputs['Coat Roughness'].default_value=.072
paint.inputs['Coat IOR'].default_value=1.52
# The two rows of three lit cells in the rear references. Each lens has
# its own generated coordinates. Leave the amber ends and upper returns off.
stops=bpy.data.materials['Stanley red'].copy()
stops.name='Rear position lamps'
for ob in s.objects:
    if ob.name.startswith('Stop lens'):
        ob.data.materials[0]=stops
corner=bpy.data.materials['Ruby corner reflector'].node_tree.nodes.get('Principled BSDF')
corner.inputs['Emission Color'].default_value=(1,.008,.003,1)
corner.inputs['Emission Strength'].default_value=.51
nodes=stops.node_tree.nodes
link=stops.node_tree.links.new
lamp=nodes.get('Principled BSDF')
lamp.inputs['Emission Color'].default_value=(1,.022,.006,1)
separate=nodes.new('ShaderNodeSeparateXYZ')
link(nodes.new('ShaderNodeTexCoord').outputs['Generated'],separate.inputs[0])
def math_node(op,left,right=0):
    n=nodes.new('ShaderNodeMath')
    n.operation=op
    for socket,value in zip(n.inputs,(left,right)):
        if isinstance(value,(int,float)):
            socket.default_value=value
        else:
            link(value,socket)
    return n.outputs[0]
def radial(axis):
    return math_node('POWER',math_node('SUBTRACT',separate.outputs[axis],.5),2)
radius=math_node('ADD',radial('Y'),radial('Z'))
glow=math_node('POWER',2.71828,math_node('MULTIPLY',radius,-6))
prism=math_node('SINE',math_node('MULTIPLY',separate.outputs['Y'],163.36))
link(math_node('MULTIPLY',glow,math_node('ADD',1.6,math_node('MULTIPLY',prism,.52))),
     lamp.inputs['Emission Strength'])
# Directional fill from the open side of the court.
bpy.ops.object.light_add(type='SUN',location=(-5,-6,10))
sun=bpy.context.object
sun.name='Late afternoon'
sun.rotation_euler=Vector((.63,.46,-1)).to_track_quat('-Z','Y').to_euler()
sun.data.energy=1.45
sun.data.angle=.095
sun.data.color=(1,.875,.76)
roof=bpy.data.materials['Trim'].copy()
roof.name='Black roof lacquer'
coat=roof.node_tree.nodes.get('Principled BSDF')
coat.inputs['Base Color'].default_value=(.004,.005,.007,1)
coat.inputs['Roughness'].default_value=.12
coat.inputs['Coat Weight'].default_value=.9
bpy.data.objects['02 Greenhouse'].data.materials[1]=roof
for name,loc,target,lens in [
    ('Combination',(-3.16,-2.53,1.21),(-.72,-.46,.458),69),
    ('Honda91',(-5.42,-5.28,1.48),(1.055,0,.59),55),
    ('ClosedLids',(-2.66,-1.36,2.78),(-.46,0,.61),48),
    ('Arrival',(-5.5,-8.15,1.16),(1.025,0,.59),76),
    ('Departure',(7.34,-6.85,1.62),(1.63,0,.555),66),
    ('Face',(-11,0,1.0),(0,0,.63),147),
    ('DoorGlass',(1.10,-3.53,1.92),(1.1,-.69,.79),48),
    ('SailDetail',(2.47,-5.0,1.28),(2.03,-.55,.939),113),
    ('Sweep',(6.46,5.5,1.85),(1.71,.09,.63),58),
    ('SweepClose',(5.18,4.28,1.43),(2.38,.63,.72),67),
    ('Profile',(1.28,-17,1.03),(1.28,0,.74),122),
    ('LowRear',(7.55,3.64,.865),(2.02,0,.57),51),
    ('Glazing',(3.98,-5.76,2.07),(1.74,-.35,.887),103),
    ('MuseumCorner',(5.55,-1.67,.72),(3.29,-.77,.602),57),
    ('LampReturn',(5.82,2.22,1.14),(3.27,.53,.671),89),
    ('RearDetail',(12.62,0,1.04),(3.29,0,.56),147),
    ('Tail',(14.4,0,1.05),(3.1,0,.61),157)]:
    camera=bpy.data.objects.new(name,bpy.data.cameras.new(name))
    s.collection.objects.link(camera)
    s.camera=camera
    camera.location=loc
    camera.rotation_euler=(Vector(target)-camera.location).to_track_quat('-Z','Y').to_euler()
    camera.data.lens=lens
    camera.data.dof.use_dof=True
    camera.data.dof.focus_distance=(Vector(target)-camera.location).length-(0 if name in ('MuseumCorner','LampReturn','DoorGlass','SailDetail','SweepClose','ClosedLids','Combination') else .85)
    camera.data.dof.aperture_fstop=4
    s.render.filepath=str(out/(name+'.png'))
    selected=sys.argv[sys.argv.index('--views')+1:] if '--views' in sys.argv else []
    if (not selected or name in selected) and ('profile-only' not in sys.argv or name=='Profile'):
        if 'preview' in sys.argv:
            s.cycles.samples=12
            s.render.resolution_percentage=80
        # Match the close rear photograph with the lower light bar unlit.
        strength=lamp.inputs['Emission Strength']
        if name in ('RearDetail','LampReturn','MuseumCorner','Sweep','SweepClose'):
            nodes_proxy=strength.links[0].from_socket
            stops.node_tree.links.remove(strength.links[0])
            strength.default_value=0
        bpy.ops.render.render(write_still=True)
        if name in ('RearDetail','LampReturn','MuseumCorner','Sweep','SweepClose'):
            link(nodes_proxy,strength)
if 'preview' in sys.argv:
    s.cycles.samples=32
    s.render.resolution_percentage=100
s.camera=bpy.data.objects['Arrival']
s.render.filepath=str(out/'Arrival.png')
for area in bpy.context.screen.areas:
    if area.type=='VIEW_3D':
        area.spaces.active.region_3d.view_perspective='CAMERA'
        area.spaces.active.overlay.show_overlays=False
bpy.context.preferences.filepaths.save_version=0
if 'draft' not in sys.argv:
    bpy.ops.wm.save_as_mainfile(filepath=str(root/'out/na1_photo.blend'),compress=True)
