"""blender -b --factory-startup out/993_clean.blend --python-exit-code 1 -P compare_993.py

Every run gets a new folder with projections, overlays, perspective checks
and a JSON report. Pass -- --label NAME to identify a particular revision.
"""
from datetime import datetime
from html import escape
from urllib.parse import quote
import hashlib
import json
from pathlib import Path
import sys

import bpy
import numpy as np
from mathutils import Vector

root = Path(__file__).resolve().parent
if '--blend' in sys.argv:
    bpy.ops.wm.open_mainfile(filepath=sys.argv[sys.argv.index('--blend')+1])
source = Path(bpy.data.filepath)
label = sys.argv[sys.argv.index('--label')+1] if '--label' in sys.argv else source.stem
out = Path('/tmp/blender-works/porsche_993/comparisons') / (datetime.now().strftime('%Y%m%d-%H%M%S-%f') + '-' + Path(label).name)
out.mkdir(parents=True)
scene = bpy.context.scene
if '--cycles' in sys.argv:
    scene.render.engine = 'CYCLES'
    scene.cycles.device = 'CPU'
    scene.cycles.samples = 12
    scene.cycles.use_denoising = False
    scene.cycles.max_bounces = 2
    if not scene.world:
        scene.world = bpy.data.worlds.new('World')
    scene.world.use_nodes = True
    bg = scene.world.node_tree.nodes.get('Background')
    if bg:
        bg.inputs[0].default_value = (0.72, 0.74, 0.78, 1.0)
        bg.inputs[1].default_value = 1.15
    if not any(o.type == 'LIGHT' for o in scene.objects):
        ld = bpy.data.lights.new('CompareSun', type='SUN')
        ld.energy = 2.5
        lo = bpy.data.objects.new('CompareSun', ld)
        lo.rotation_euler = (0.65, 0.35, -0.8)
        scene.collection.objects.link(lo)
else:
    scene.render.engine = 'BLENDER_WORKBENCH'
camera = scene.camera
if camera is None:
    cam_data = bpy.data.cameras.new('CompareCam')
    camera = bpy.data.objects.new('CompareCam', cam_data)
    scene.collection.objects.link(camera)
    scene.camera = camera
scene.render.resolution_percentage = 100
scene.render.film_transparent = True
scene.display.shading.color_type = 'MATERIAL'
scene.display.shading.show_object_outline = True
camera.data.type = 'ORTHO'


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
    img.filepath_raw = str(out / (name + '.png'))
    img.save()
    bpy.data.images.remove(img)


def eval_mesh(name):
    obj = scene.objects[name]
    if obj.modifiers:
        deps = bpy.context.evaluated_depsgraph_get()
        eo = obj.evaluated_get(deps)
        me = eo.to_mesh()
        pts = np.array([obj.matrix_world @ v.co for v in me.vertices])
        polys = [(f.use_smooth, f.material_index, tuple(f.vertices), tuple(f.edge_keys), f.normal.copy()) for f in me.polygons]
        eo.to_mesh_clear()
        return pts, polys
    pts = np.array([obj.matrix_world @ v.co for v in obj.data.vertices])
    polys = [(f.use_smooth, f.material_index, tuple(f.vertices), tuple(f.edge_keys), f.normal.copy()) for f in obj.data.polygons]
    return pts, polys


def points(name):
    return eval_mesh(name)[0]


def render(name, width, height):
    scene.render.resolution_x, scene.render.resolution_y = width, height
    path = out / (name + '.png')
    scene.render.filepath = str(path)
    bpy.ops.render.render(write_still=True)
    return pixels(path)


registration = {}


def compare(sheet_name, scale, views, zoom=2):
    ref = pixels(root / 'refs' / (sheet_name+'.png'))
    sheet = ref.repeat(zoom, 0).repeat(zoom, 1)
    for name, (l, t, r, b), (ox, oy), direction in views:
        if sheet_name == '993_1996':
            registration[name] = (l, t, zoom)
        eye = Vector(direction)
        plan_up = 1 if sheet_name == '993_1996' else -1
        up = Vector((0, plan_up, 0) if name == 'plan' else (0, 0, 1))
        center = up.cross(eye)*(((l+r)/2-ox)/scale) + up*((oy-(t+b)/2)/scale)
        camera.location = center + 8*eye
        camera.rotation_euler = (-eye).to_track_quat('-Z', 'Y').to_euler()
        if name == 'plan':
            camera.rotation_euler.z = 0 if plan_up == 1 else np.pi
        camera.data.ortho_scale = (r-l)/scale
        model = render(sheet_name+'-'+name, (r-l)*zoom, (b-t)*zoom)
        crop = sheet[t*zoom:b*zoom, l*zoom:r*zoom]
        alpha = model[:, :, 3:]
        if sheet_name == 'blueprint':
            ink = np.clip(crop[:, :, :1]-crop[:, :, 1:2], 0, 1)*.85
            crop[:, :, :3] = (model[:, :, :3]*alpha+1-alpha)*(1-ink)+ink*[1, .01, .48]
        else:
            # Cyan highlights edges in the model projection over the grey reference.
            lum = model[:, :, :3].mean(axis=2)*alpha[:, :, 0]
            dy, dx = np.gradient(lum)
            edge = np.clip(8*np.hypot(dx, dy), 0, .88)[:, :, None]
            crop[:, :, :3] = crop[:, :, :3]*(1-edge)+edge*[.0, .52, .92]
        crop[:, :, 3] = 1
        save_plot(sheet_name+'-'+name+'-overlay', crop)
    save_plot(sheet_name+'-overlay', sheet)


# Register the drawing against the ground and axle centres. Do not fit
# individual panels or stretch one dimension to hide shape differences.
scale = 299.5/2.270
compare('blueprint', scale, [
    ('side', (30, 50, 650, 258), (341.3, 244), (0, 1, 0)),
    ('plan', (30, 318, 650, 590), (341.3, 453), (0, 0, 1)),
    ('front', (662, 50, 958, 258), (810, 244), (-1, 0, 0)),
    ('rear', (662, 335, 958, 543), (810, 529), (1, 0, 0))])
compare('993_four_views', 137, [
    ('left', (90, 421, 735, 635), (413.5, 626), (0, -1, 0)),
    ('right', (90, 747, 735, 963), (413.5, 947), (0, 1, 0)),
    ('front', (860, 420, 1170, 634), (1014.5, 626), (-1, 0, 0)),
    ('rear', (860, 742, 1170, 963), (1014.5, 947), (1, 0, 0))])

# Carrera front elevations, aligned to each drawing's ground and centreline.
compare('993_1994', 64.3, [('front', (323, 21, 464, 116), (394, 112), (-1, 0, 0))], zoom=5)
compare('993_1996', 80, [
    ('side', (55, 34, 426, 156), (240.5, 150.5), (0, -1, 0)),
    ('front', (57, 178, 227, 297), (143.5, 290), (-1, 0, 0)),
    ('rear', (248, 178, 425, 297), (336, 290), (1, 0, 0)),
    ('plan', (55, 306, 426, 472), (240.5, 389), (0, 0, 1))], zoom=5)

camera.location = (-1.72, -8, .55)
camera.rotation_euler = Vector((0, 1, 0)).to_track_quat('-Z', 'Y').to_euler()
camera.data.ortho_scale = 1.1
scene.render.film_transparent = False
render('side-detail', 1100, 670)

camera.data.type = 'PERSP'
scene.render.film_transparent = False
for name, eye, aim, lens in [('high', (-4.32, -.51, 2.16), (-1.56, 0, .66), 53),
                             ('front', (-5.55, 0, 1.12), (-1.83, 0, .61), 58),
                             ('oblique', (-5.42, -0.91, 1.18), (-1.78, 0, .615), 53),
                             ('wing', (-4.15, -1.19, 1.11), (-1.76, -.60, .68), 100),
                             ('rear', (5.15, 0, 2.25), (1.91, 0, .67), 63)]:
    camera.location = eye
    camera.rotation_euler = (Vector(aim)-Vector(eye)).to_track_quat('-Z', 'Y').to_euler()
    camera.data.lens = lens
    render('perspective-'+name, 1500, 930)
    if name == 'high':
        studio = scene.display.shading.studio_light
        scene.display.shading.studio_light = 'studio.sl'
        render('high-studio', 1800, 1116)
        scene.display.shading.studio_light = studio
    if name == 'front':
        front_inverse = np.array(camera.matrix_world.inverted(), dtype=float)

report = dict(source=source.name, sha256=hashlib.sha256(source.read_bytes()).hexdigest(),
              pixels_per_metre={'blueprint': scale, '993_four_views': 137, '993_1994': 64.3, '993_1996': 80},
              reference='Approximate front lamp centres from blueprint x=728/892, y=158 px. Ground y=244.',
              lamps={})
for side in ('L', 'R'):
    rim = points('Headlamp.'+side).reshape(-1, 11, 3)[:, 7]
    y, z = rim[:, 1:].T
    cam = rim @ front_inverse[:3, :3].T + front_inverse[:3, 3]
    screen = -cam[:, :2] / cam[:, 2:]
    # A circle projects to equal principal axes. Report foreshortening
    # and shear as seen in the perspective view, alongside true elevation.
    axes = np.linalg.svd(screen-screen.mean(axis=0), compute_uv=False)
    ratio = axes[-1]/axes[0]
    report['lamps'][side] = dict(perspective_axis_ratio=ratio, front_width_mm=np.ptp(y)*1000, front_height_mm=np.ptp(z)*1000,
        front_height_width_ratio=np.ptp(z)/np.ptp(y),
        outward_error_mm=1000*(abs((max(y)+min(y))/2)-82/scale),
        height_error_mm=1000*((max(z)+min(z))/2-86/scale),
        upper_lower_offset_mm=1000*abs(y[z.argmax()]-y[z.argmin()]))



def circle_fit(xyz):
    # Best-fit plane followed by an algebraic circle fit in that plane.
    xyz = np.asarray(xyz, dtype=float)*1000
    origin = xyz.mean(axis=0)
    local = xyz-origin
    axes = np.linalg.svd(local, full_matrices=False)[2]
    xy = local @ axes[:2].T
    design = np.column_stack((2*xy, np.ones(len(xy))))
    fit = np.linalg.lstsq(design, (xy*xy).sum(axis=1), rcond=None)[0]
    radii = np.linalg.norm(xy-fit[:2], axis=1)
    normal = axes[2] if axes[2, 0] < 0 else -axes[2]
    return dict(radius_mm=radii.mean(), radial_error_mm=max(abs(radii-radii.mean())),
                plane_error_mm=max(abs(local @ normal)),
                center_mm=(origin+fit[:2] @ axes[:2]).tolist(), normal=normal.tolist())


for side in ('L', 'R'):
    circles = {}
    for part, stride, column in [('Headlamp', 11, 7), ('Lens rubber', 8, 1), ('Chrome bezel', 8, 0)]:
        circles[part] = circle_fit(points(part+'.'+side).reshape(-1, stride, 3)[:, column])
    # The painted lip is a boundary of the smooth outer shell. Exclude
    # flange walls and use the closest boundary sample at each lamp.
    shell_xyz, shell_polys = eval_mesh('Shell')
    from collections import Counter
    counts = Counter(e for use_s, mi, verts, ekeys, nrm in shell_polys if use_s and mi == 0
                     for e in ekeys)
    # Use the complete connected loop, including any outliers.
    adjacency = {}
    for (a, b), count in counts.items():
        if count == 1:
            adjacency.setdefault(a, set()).add(b)
            adjacency.setdefault(b, set()).add(a)
    rim = points('Lens rubber.'+side).reshape(-1, 8, 3)[:, 1]
    start = min(adjacency, key=lambda v: np.linalg.norm(shell_xyz[v]-rim[0]))
    pending = [start]
    loop = set()
    while pending:
        v = pending.pop()
        if v not in loop:
            loop.add(v)
            pending.extend(adjacency[v]-loop)
    circles['Painted lip'] = circle_fit(shell_xyz[sorted(loop)])
    # Check for paint folding back inside the opening, even if the rim
    # itself passes the circularity test. Project neighbouring vertices
    # onto the fitted ring plane and keep the signed clearance.
    adjacent = {i for use_s, mi, verts, ekeys, nrm in shell_polys if use_s and mi == 0
                and not loop.isdisjoint(verts) for i in verts} - loop
    fit = circles['Painted lip']
    relative = shell_xyz[sorted(adjacent)]*1000 - np.asarray(fit['center_mm'])
    plane = relative - np.outer(relative @ fit['normal'], fit['normal'])
    clearance = np.linalg.norm(plane, axis=1) - fit['radius_mm']
    report['lamps'][side]['min_adjacent_clearance_mm'] = float(clearance.min())
    report['lamps'][side]['adjacent_inside_count'] = int((clearance < -.01).sum())
    # Measure shading breaks in the painted sheet alone, excluding the
    # deliberate seal edge and panel flanges. Keep the same 60 mm band
    # in projection across revisions, independent of fitted depth.
    local = shell_xyz*1000 - np.asarray(fit['center_mm'])
    gap = np.linalg.norm(local - np.outer(local @ fit['normal'], fit['normal']), axis=1) - fit['radius_mm']
    nearby = set(np.flatnonzero((gap >= -.01) & (gap <= 60) & (np.abs(local @ fit['normal']) < 160)))
    previous_normal = {}
    turns = []
    for use_s, mi, verts, ekeys, nrm in shell_polys:
        if not use_s or mi != 0 or nearby.isdisjoint(verts):
            continue
        for edge in ekeys:
            if edge[0] in nearby and edge[1] in nearby:
                if edge in previous_normal:
                    turns.append(np.degrees(nrm.angle(previous_normal[edge])))
                previous_normal[edge] = nrm
    report['lamps'][side]['paint_bend_60mm'] = dict(edges=len(turns),
        median_deg=np.median(turns), p95_deg=np.percentile(turns, 95), max_deg=max(turns))
    report['lamps'][side]['rim_geometry'] = circles
    rim_fit = circles['Lens rubber']
    normal = Vector(rim_fit['normal'])
    report['lamps'][side]['rim_pitch_from_ground_deg'] = np.degrees(np.arccos(abs(normal.z)))
    camera.data.type = 'ORTHO'
    camera.data.ortho_scale = .48
    camera.location = Vector(rim_fit['center_mm'])/1000 + normal*3
    camera.rotation_euler = (-normal).to_track_quat('-Z', 'Y').to_euler()
    render('axial-'+side, 820, 820)


def wing_sections():
    """Measure the outer shape across the opening, including the lens."""
    from mathutils.bvhtree import BVHTree
    import csv
    vertices, faces = [], []
    for name in ('Shell', 'Bonnet', 'Headlamp.L', 'Headlamp.R', 'Lens rubber.L', 'Lens rubber.R'):
        pts, polys = eval_mesh(name)
        start = len(vertices)
        vertices.extend((pts*1000).tolist())
        faces.extend([start+i for i in verts] for use_s, mi, verts, ekeys, nrm in polys
                     if use_s and mi == 0)
    tree = BVHTree.FromPolygons(vertices, faces)
    xs = np.arange(-1840, -1369, 10)
    peaks = {}
    with (out/'wing-sections.csv').open('w', newline='') as stream:
        rows = csv.writer(stream)
        rows.writerow(['y_mm', *xs])
        for y in (-720, -660, -600, -540, -480, 480, 540, 600, 660, 720):
            heights = []
            for x in xs:
                hit = tree.ray_cast((int(x), y, 1200), (0, 0, -1))[0]
                heights.append(hit.z if hit else np.nan)
            rows.writerow([y, *np.round(heights, 3)])
            # Compare consecutive 40 mm chords. Skip gaps in the panel seams.
            pitch = np.degrees(np.arctan2(np.array(heights[4:])-heights[:-4], 40))
            peaks[str(y)] = float(np.nanmax(abs(pitch[4:]-pitch[:-4])))
    return peaks


def check_1996():
    # Manually sampled upper silhouette in refs/993_1996.png. One source
    # pixel is 12.5 mm. Avoid grid lines and mirrors as landmarks.
    samples = {
        'side': [(77,107), (85,102), (90,100), (97,91), (105,89), (115,87)],
        'front': [(120,186), (143,185), (166,186)],
        'rear': [(313,186), (336,184), (359,186)],
        'plan': [(95,329), (130,319), (170,320), (255,322), (325,315), (370,319)]
    }
    results = {}
    for view, coords in samples.items():
        left, top, zoom = registration[view]
        mask = pixels(out/f'993_1996-{view}.png')[:, :, 3] > .5
        rows = []
        for x, y in coords:
            hits = np.flatnonzero(mask[:, int((x-left)*zoom)])
            if not hits.size:
                raise ValueError(f'Missing silhouette at {view} x={x}')
            observed = top + hits[0]/zoom
            rows.append(dict(x_px=x, reference_y_px=y, model_y_px=observed,
                             delta_px=round(observed-y, 2)))
        results[view] = rows
    return results


report['upper_contour_samples_1996'] = check_1996()
report['wing_peak_turn_deg_40mm'] = wing_sections()
(out/'report.json').write_text(json.dumps(report, indent=2, default=float)+'\n')
print('COMPARISON', out)

# Rebuild the navigation page from complete reports, preserving every run.
index = ['''<!doctype html><html lang="zh"><meta charset="utf-8">
<title>993 造型复核</title><style>
body{font:16px/1.6 system-ui;color:#22313d;max-width:1240px;margin:auto;padding:2em}
a{color:#036596}img{width:49%;vertical-align:middle}section{border-top:1px solid #aaa;padding:1em 0}
</style><h1>993 造型复核</h1>
<p>按复核时间倒序。pre_fair、second、before_comparison 是本次补跑的旧文件。
蓝图用粉线标出参考轮廓，四视图用蓝线标出模型边缘。两张图采用各自的比例。
灯心位置按蓝图像素估算，正值表示偏外或偏高。透视机位根据截图近似设置。</p>''']
for path in sorted(out.parent.glob('*/report.json'), reverse=True):
    data = json.loads(path.read_text())
    folder = quote(path.parent.name)
    index.append(f'<section><h2>{escape(path.parent.name)}</h2>')
    if (path.parent/'993_1996-plan-overlay.png').exists():
        index.append(f'<p>1996 Carrera 993　<a href="{folder}/993_1996-overlay.png">四视图总图</a>　')
        for view, label in [('front','前'), ('rear','后'), ('plan','顶'), ('side','侧')]:
            index.append(f'<a href="{folder}/993_1996-{view}-overlay.png">{label}</a>　')
        if path.parent == out or (path.parent/'four-views.html').exists():
            index.append(f'<a href="{folder}/four-views.html">修改前后并排对照</a>　')
        pitch = data['lamps']['L']['rim_pitch_from_ground_deg']
        index.append(f'<a href="{folder}/side-detail.png">灯圈与地面夹角 {pitch:.1f}°</a></p>')
    for side, lamp in data['lamps'].items():
        index.append(f"<p>{side} 灯　正视高宽比 {lamp['front_height_width_ratio']:.3f}　"
                     f"横向偏差 {lamp['outward_error_mm']:+.1f} mm　"
                     f"高度偏差 {lamp['height_error_mm']:+.1f} mm</p>")
    for title, filename in [('蓝图叠图', 'blueprint-overlay.png'), ('四视图叠图', '993_four_views-overlay.png'),
                            ('测量数据', 'report.json')]:
        index.append(f'<a href="{folder}/{filename}">{title}</a>　')
    if 'perspective_axis_ratio' in data['lamps']['L']:
        ratio = data['lamps']['L']['perspective_axis_ratio']
        index.append(f'<p>正面透视图中左灯轮廓短长轴比 {ratio:.3f}，越接近 1 越圆。</p>')
    for year in ('1994', '1996'):
        image_name = f'993_{year}-front-overlay.png'
        if (path.parent/image_name).exists():
            index.append(f'<a href="{folder}/{image_name}">993 {year} 正视叠图</a>　')
    if 'rim_geometry' in data['lamps']['L']:
        for side in ('L', 'R'):
            rim = data['lamps'][side]['rim_geometry']['Lens rubber']
            index.append(f'<p><a href="{folder}/axial-{side}.png">{side} 灯轴向图</a>　'
                         f"半径 {rim['radius_mm']:.2f} mm　最大半径偏差 {rim['radial_error_mm']:.4f} mm　"
                         f"最大离面距离 {rim['plane_error_mm']:.4f} mm</p>")
    if 'wing_peak_turn_deg_40mm' in data:
        peak = max(data['wing_peak_turn_deg_40mm'].values())
        index.append(f'<p>翼子板与灯罩纵向截面最大转折 {peak:.1f}°　<a href="{folder}/wing-sections.csv">截面数据</a></p>')
    if (path.parent/'perspective-wing.png').exists():
        if (path.parent/'wing-comparison.html').exists() or (path.parent == out and
                not out.name.endswith('-wing_before') and any(out.parent.glob('*-wing_before/wing-sections.csv'))):
            index.append(f'<a href="{folder}/wing-comparison.html">翼子板滑动对比</a>　')
        for item, title in [('oblique', '斜前方'), ('wing', '翼子板近景')]:
            index.append(f'<a href="{folder}/perspective-{item}.png">{title}</a>　')
    index.append('<p>')
    for view in ('front', 'rear'):
        url = f'{folder}/perspective-{view}.png'
        index.append(f'<a href="{url}"><img loading="lazy" src="{url}" alt="{view}"></a>')
    index.append('</p></section>')
(out.parent/'index.html').write_text('\n'.join(index)+'</html>', encoding='utf-8')

# Compare matching camera renders without stretching or resampling either file.
runs = sorted(p for p in out.parent.iterdir() if (p/'wing-sections.csv').exists()
              and (p/'report.json').exists())
baseline = next((p for p in reversed(runs) if p.name.endswith('-wing_before')), None)
if baseline and baseline < out:
    stages = [p for p in runs if baseline <= p <= out]
    wing_page = ['''<!doctype html><html lang="zh"><meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>993 前翼子板对比</title><style>
    body{font:16px/1.6 system-ui;color:#192a33;max-width:1250px;margin:auto;padding:1em}
    a{color:#075764}button{padding:.4em 1em;margin:.2em}figure{position:relative;margin:0}
    img{width:100%;display:block}#old{position:absolute;inset:0;clip-path:inset(0 50% 0 0)}
    input{width:100%;accent-color:#075764}td,th{padding:.25em .7em;text-align:left}
    </style><h1>993 前翼子板对比</h1>
    <p>左边为修改前，右边为本轮。拖动滑块或点击按钮切换视角。所有版本均使用同一组相机和灯光。</p>
    <button onclick="view('wing')">灯孔近景</button>
    <button onclick="view('oblique')">斜前方</button>
    <button onclick="view('front')">正前方</button>
    <figure><img id="current" alt="本轮"><img id="old" alt="修改前"></figure>
    <input type="range" value="50" aria-label="分界线" oninput="split(this.value)">
    <p>在车身中线两侧各取五条纵向截面，横向距离为 480、540、600、660、720 毫米。
    每 10 毫米采样一次。表中角度为相邻两段 40 毫米弦的最大夹角，包含灯罩和密封条。
    用于比较各轮局部起伏，原车照片没有提供曲率测量值。</p>
    <table><tr><th>版本</th><th>最大转折</th><th>灯圈正视高宽比（左）</th><th>文件</th></tr>''']
    for stage in stages:
        info = json.loads((stage/'report.json').read_text())
        peak = max(info['wing_peak_turn_deg_40mm'].values())
        ratio = info['lamps']['L']['front_height_width_ratio']
        link = '../' + quote(stage.name)
        wing_page.append(f'<tr><td>{escape(stage.name)}</td><td>{peak:.2f}°</td><td>{ratio:.3f}</td>'
                         f'<td><a href="{link}/perspective-wing.png">近景</a>　'
                         f'<a href="{link}/wing-sections.csv">截面</a>　'
                         f'<a href="{link}/report.json">测量</a></td></tr>')
    wing_page.append('''</table><script>
    function split(value){document.getElementById('old').style.clipPath='inset(0 '+(100-value)+'% 0 0)'}
    function view(name){
      const file='perspective-'+name+'.png'
      document.getElementById('current').src=file
      document.getElementById('old').src='../BASELINE/'+file
    }
    view('wing')
    </script></html>'''.replace('BASELINE', quote(baseline.name)))
    (out/'wing-comparison.html').write_text('\n'.join(wing_page), encoding='utf-8')

previous = next((p for p in reversed(runs) if p.name.endswith('-before_round')), None)
if previous and previous < out:
    page = ['''<!doctype html><html lang="zh"><meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1">
    <title>993 大灯圆度复核</title><style>
    body{font:16px/1.6 system-ui;color:#192a33;max-width:1200px;margin:auto;padding:1em}
    a{color:#075764}img{width:100%;display:block}div{display:grid;grid-template-columns:1fr 1fr;gap:1em}
    td,th{text-align:left;padding:.3em .8em;border-bottom:1px solid #ccc}
    </style><h1>993 大灯圆度复核</h1>
    <p>左侧为改动前，右侧为本轮。轴向图沿各自的灯圈拟合平面法线拍摄，取景宽度均为 480 毫米。
    车头图使用相同的透视相机。点击图片查看原图。</p>''']
    for label, file in [('沿左灯轴线', 'axial-L'), ('沿右灯轴线', 'axial-R'),
                        ('正面透视', 'perspective-front'), ('斜前方', 'perspective-oblique')]:
        page.append(f'<h2>{label}</h2><div>')
        for folder in (previous, out):
            url = '../'+quote(folder.name)+'/'+file+'.png'
            page.append(f'<a href="{url}"><img src="{url}" alt="{label}"></a>')
        page.append('</div>')
    page.append('<h2>本轮圆周顶点测量（毫米）</h2><table><tr><th>位置</th><th>半径</th><th>最大半径偏差</th><th>最大离面距离</th></tr>')
    for side in ('L', 'R'):
        for part, fit in report['lamps'][side]['rim_geometry'].items():
            page.append(f"<tr><td>{side} {part}</td><td>{fit['radius_mm']:.3f}</td>"
                        f"<td>{fit['radial_error_mm']:.5f}</td><td>{fit['plane_error_mm']:.5f}</td></tr>")
    page.append('</table><h2>993 参考图叠加</h2><div>')
    for year in ('1994', '1996'):
        url = f'993_{year}-front-overlay.png'
        page.append(f'<a href="{url}">{year}<img src="{url}" alt="{year}"></a>')
    (out/'lamps.html').write_text('\n'.join(page)+'</div></html>', encoding='utf-8')

# Freeze links to the baseline used at the time this review was created.
previous = sorted(p for p in out.parent.glob('*-before_fair/report.json') if (p.parent/'high-studio.png').exists())
baseline = previous[-1].parent if previous else None
review = ['''<!doctype html><html lang="zh"><meta charset="utf-8">
<title>993 Carrera · 1996 四视图</title>
<style>body{font:16px/1.6 system-ui;background:#161c23;color:#eee;margin:3vw}
a{color:#79d8ff} img{display:block;width:100%;background:#454d55}
section{display:grid;grid-template-columns:1fr 1fr;gap:1em}
figure{margin:0}h2{margin-top:2em}small{color:#abc}</style>
<h1>993 Carrera · 1996 四视图</h1>
<p>黑色为原图，蓝色为模型。按轴距 2.27 m 统一缩放，车头朝左。点击图片查看原尺寸。</p>
<a href="../../../refs/993_1996.png">参考原图</a> · <a href="report.json">测量数据</a> ·
<a href="../index.html">全部轮次</a> · <a href="993_1996-overlay.png">四视图总图</a>''']
for title, view in [('前灯俯斜视角', 'perspective-high'), ('俯斜视角 · 换光复查', 'high-studio'), ('前灯侧面', 'side-detail'), ('侧面', 'side'), ('前面', 'front'),
                    ('顶面', 'plan'), ('后面', 'rear'), ('沿左灯轴线', 'axial-L'),
                    ('沿右灯轴线', 'axial-R'), ('前翼子板', 'perspective-wing')]:
    review.append(f'<h2>{title}</h2><section>')
    for folder, caption in [(baseline, '修改前'), (out, '本轮')]:
        if folder is None or (folder == out and caption == '修改前'):
            continue
        info = json.loads((folder/'report.json').read_text())
        lamp = info['lamps']['L']
        file = f'993_1996-{view}-overlay' if view in registration else view
        href = '../'+quote(folder.name)+'/'+file+'.png'
        review.append(f'<figure>{caption} · {escape(folder.name)}<a href="{href}"><img src="{href}"></a>')
        if view == 'perspective-high' and 'paint_bend_60mm' in lamp:
            for side in ('L','R'):
                bend = info['lamps'][side]['paint_bend_60mm']
                review.append(f"<p>{side} 灯外 60 mm 内钣金相邻面夹角 · 第 95 百分位 {bend['p95_deg']:.2f}° · 最大 {bend['max_deg']:.2f}°</p>")
        if view == 'side-detail':
            review.append(f"灯圈与地面夹角 {lamp['rim_pitch_from_ground_deg']:.1f}°，正视灯圈高宽比 {lamp['front_height_width_ratio']:.3f}")
        rows = info.get('upper_contour_samples_1996', {}).get(view)
        if rows:
            errors = ' / '.join(f"{r['delta_px']:+.1f}" for r in rows)
            review.append(f'<small>上轮廓采样偏差（原图像素，向下为正） {errors}</small>')
        review.append('</figure>')
    review.append('</section>')
review.append('<p>侧面取车鼻至翼子板，前后取车顶，顶面取车身外缘。手工读图约有 1–2 像素误差，采样只覆盖所列位置。</p></html>')
(out/'four-views.html').write_text('\n'.join(review), encoding='utf-8')
