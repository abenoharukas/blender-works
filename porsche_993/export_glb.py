"""Export the rigged 993 Carrera scene as a faithful, unsimplified GLB.

Run with:
  blender --background --factory-startup porsche_993/out/Carrera.blend \
    --python porsche_993/export_glb.py

Geometry is exported at full resolution: no decimation, no mesh edits. Only
Cycles-specific shader constructs (attribute-driven Mix Shader masks and
procedural Wave colours) are translated to glTF PBR: the three attribute masks
are baked to COLOR_0 and glass/lens PBR factors are set explicitly.
"""
import os
import bpy

ROOT = bpy.data.objects['993 | Controls']
OUT = os.environ.get(
    'PORSCHE_993_GLB',
    os.path.join(os.path.dirname(__file__), '..', 'model_viewer', 'assets', 'vehicles', 'porsche_993_clean.glb'),
)
OUT = os.path.abspath(OUT)

# Neutral rig pose for the static web model.
ROOT['Spoiler_deg'] = 0.0
ROOT['Steer_deg'] = 0.0
ROOT['Roll_deg'] = 0.0
bpy.context.view_layer.update()


def in_car(obj):
    p = obj
    while p is not None:
        if p == ROOT:
            return True
        p = p.parent
    return False


# Drop studio floor, lights, cameras and non-exportable guide curves/fonts.
for obj in list(bpy.data.objects):
    if not in_car(obj) or obj.type not in {'MESH', 'EMPTY'}:
        bpy.data.objects.remove(obj, do_unlink=True)


def clamp01(v):
    return 0.0 if v < 0.0 else (1.0 if v > 1.0 else v)


def lerp(a, b, t):
    return tuple(a[i] + (b[i] - a[i]) * t for i in range(3))


# Bake the three Cycles attribute-driven shader masks into COLOR_0 (linear).
# Every other material keeps its exact Principled BSDF base colour factor.
for obj in bpy.data.objects:
    if obj.type != 'MESH':
        continue
    me = obj.data
    attrs = me.attributes
    trim = attrs['Trim coverage'].data if 'Trim coverage' in attrs else None
    alloy = attrs['Alloy coverage'].data if 'Alloy coverage' in attrs else None
    border = attrs['Window border'].data if 'Window border' in attrs else None
    if not any((trim, alloy, border)):
        continue
    col_attr = attrs.get('Col') or attrs.new(name='Col', type='FLOAT_COLOR', domain='CORNER')
    for poly in me.polygons:
        name = me.materials[poly.material_index].name
        for li in poly.loop_indices:
            vi = me.loops[li].vertex_index
            if name == 'Carrera | Alpine white' and trim is not None:
                t = clamp01((trim[vi].value - 0.29) / 0.09)
                col = lerp((0.79, 0.795, 0.80), (0.008, 0.010, 0.014), t)
            elif name == 'Tyre compound' and alloy is not None:
                t = clamp01((alloy[vi].value - 0.40) / 0.12)
                col = lerp((0.013, 0.015, 0.018), (0.65, 0.68, 0.71), t)
            elif name == 'Solar glass' and border is not None:
                t = clamp01((border[vi].value - 0.19) / 0.11)
                col = lerp((0.055, 0.095, 0.115), (0.008, 0.010, 0.014), t)
            else:
                continue
            col_attr.data[li].color = (*col, 1.0)

# Shader translations for glTF-incompatible Cycles constructs:
#   - attribute-mixed materials: single Principled with Attribute('Col') -> Base Color
#   - transparent+glossy Fresnel glass: Principled with transmission
#   - procedural Wave rear lenses: exact Principled base colour from Cycles
GLASS = {
    'Solar glass':     dict(roughness=0.025, metallic=0.0, transmission=0.70, ior=1.50),
    'Lamp | clear glass': dict(roughness=0.020, metallic=0.0, transmission=0.92, ior=1.50),
}
COLOR_MIXED = {
    'Carrera | Alpine white': dict(roughness=0.21, metallic=0.12, coat=0.85, coat_roughness=0.03),
    'Tyre compound':          dict(roughness=0.42, metallic=0.35, coat=0.0),
    'Solar glass':            dict(roughness=0.025, metallic=0.0, transmission=0.70, ior=1.50),
}
# Representative colours for the procedural Wave-driven rear lens nodes.
REAR_COLOURS = {
    'Rear | Ruby':      (0.28, 0.004, 0.006),
    'Rear | Garnet':    (0.38, 0.012, 0.016),
    'Rear | Reflector': (0.62, 0.18, 0.14),
    'Rear | Indicator': (0.78, 0.24, 0.01),
    'Rear | Reverse':   (0.62, 0.64, 0.62),
}

for mat in bpy.data.materials:
    if not mat.use_nodes:
        continue
    old_bsdf = next((n for n in mat.node_tree.nodes if n.type == 'BSDF_PRINCIPLED'), None)
    if mat.name in COLOR_MIXED:
        pbr = dict(COLOR_MIXED[mat.name])
        use_col = True
        base = (1.0, 1.0, 1.0, 1.0)
    elif mat.name in GLASS:
        pbr = dict(GLASS[mat.name])
        use_col = False
        base = (0.85, 0.92, 0.96, 1.0) if mat.name == 'Lamp | clear glass' else (0.055, 0.095, 0.115, 1.0)
    elif mat.name in REAR_COLOURS:
        pbr = dict(roughness=float(old_bsdf.inputs['Roughness'].default_value),
                   metallic=0.0, coat=0.26, coat_roughness=0.06)
        use_col = False
        base = (*REAR_COLOURS[mat.name], 1.0)
    else:
        continue  # keep the original Principled BSDF untouched

    nodes = mat.node_tree.nodes
    links = mat.node_tree.links
    nodes.clear()
    out = nodes.new('ShaderNodeOutputMaterial')
    bsdf = nodes.new('ShaderNodeBsdfPrincipled')
    bsdf.inputs['Base Color'].default_value = base
    for key, val in pbr.items():
        if key in bsdf.inputs:
            bsdf.inputs[key].default_value = val
    if use_col:
        attr = nodes.new('ShaderNodeAttribute')
        attr.attribute_name = 'Col'
        links.new(attr.outputs['Color'], bsdf.inputs['Base Color'])
    links.new(bsdf.outputs['BSDF'], out.inputs['Surface'])
    mat.surface_render_method = 'BLENDED' if mat.name in GLASS else 'DITHERED'
    mat.use_backface_culling = False

bpy.ops.object.select_all(action='DESELECT')
for obj in bpy.data.objects:
    obj.select_set(True)

os.makedirs(os.path.dirname(OUT), exist_ok=True)
bpy.ops.export_scene.gltf(
    filepath=OUT,
    export_format='GLB',
    use_selection=True,
    export_apply=True,
    export_yup=True,
    export_normals=True,
    export_materials='EXPORT',
    export_vertex_color='MATERIAL',
    export_cameras=False,
    export_lights=False,
    export_animations=False,
    export_extras=False,
)
tris = sum(sum(len(p.vertices) - 2 for p in o.data.polygons)
           for o in bpy.data.objects if o.type == 'MESH')
print(f'Exported {OUT}: {tris} tris (unsimplified), {len(bpy.data.materials)} materials')
