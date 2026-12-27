"""Render the saved 993 in the four orthographic views of images/blueprint.png."""
from pathlib import Path
import bpy
import numpy as np
from mathutils import Vector

root = Path(__file__).resolve().parent
out = root / 'out'
scene = bpy.context.scene
camera = scene.camera
prefix = 'before-' if 'before_roof' in bpy.data.filepath else ''
scene.render.resolution_percentage = 100
scene.render.film_transparent = True
scene.display.shading.color_type = 'MATERIAL'
scene.display.shading.show_object_outline = True
camera.data.type = 'ORTHO'
# One uniform scale from axle centres (199.5 and 499 on the drawing).
scale = 299.5 / 2.374
origin = 199.5 + 1.124 * scale
zoom = 3
views = [
    # name, crop in drawing pixels, image origin of model, eye direction, screen up
    ('side', (30, 50, 650, 258), (origin, 244), (0, 1, 0), (0, 0, 1)),
    ('plan', (30, 318, 650, 590), (origin, 453), (0, 0, 1), (0, -1, 0)),
    ('front', (662, 50, 958, 258), (810, 244), (-1, 0, 0), (0, 0, 1)),
    ('back', (662, 335, 958, 543), (810, 529), (1, 0, 0), (0, 0, 1)),
]


def pixels(path):
    img = bpy.data.images.load(str(path), check_existing=False)
    data = np.empty(img.size[0] * img.size[1] * 4, np.float32)
    img.pixels.foreach_get(data)
    data = data.reshape(img.size[1], img.size[0], 4)[::-1]
    bpy.data.images.remove(img)
    return data


def save_plot(name, data):
    h, w = data.shape[:2]
    img = bpy.data.images.new(name, width=w, height=h, alpha=True, float_buffer=True)
    img.pixels.foreach_set(np.ascontiguousarray(data[::-1], dtype=np.float32).ravel())
    img.file_format = 'PNG'
    img.filepath_raw = str(out / (prefix + name + '.png'))
    img.save()
    bpy.data.images.remove(img)


ref = pixels(root / 'images/blueprint.png')
sheet = ref.repeat(zoom, 0).repeat(zoom, 1)
for name, (l, t, r, b), (ox, oy), eye, up in views:
    eye, up = Vector(eye), Vector(up)
    center = up.cross(eye) * (((l+r)/2 - ox)/scale) + up * ((oy - (t+b)/2)/scale)
    camera.location = center + 8*eye
    camera.rotation_euler = (-eye).to_track_quat('-Z', 'Y').to_euler()
    if name == 'plan':
        camera.rotation_euler.z = np.pi
    camera.data.ortho_scale = (r-l)/scale
    scene.render.resolution_x = (r-l)*zoom
    scene.render.resolution_y = (b-t)*zoom
    path = out / (prefix + 'ortho-' + name + '.png')
    scene.render.filepath = str(path)
    bpy.ops.render.render(write_still=True)
    model = pixels(path)
    model[:, :, :3] = model[:, :, :3]*model[:, :, 3:] + 1 - model[:, :, 3:]
    model[:, :, 3] = 1
    # The drawing is magenta on white. Plot its ink over the measured projection.
    ink = np.clip(ref[t:b, l:r, 0] - ref[t:b, l:r, 1], 0, 1)
    ink = ink.repeat(zoom, 0).repeat(zoom, 1)[:, :, None] * .88
    plot = model * (1 - ink) + ink * np.array([1, .012, .5, 1])
    sheet[t*zoom:b*zoom, l*zoom:r*zoom] = plot
    if name == 'side':
        save_plot('roof-check', plot[13*zoom:112*zoom, 180*zoom:450*zoom])
save_plot('four-views', sheet)
