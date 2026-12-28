"""Run after build_wheels.py. Split the reduced shell at shared, UV-aware cuts."""
from pathlib import Path
from math import radians
import bpy
import bmesh
import numpy as np

ROOT = Path(__file__).resolve().parent
OUT = ROOT / 'out/parts'
OUT.mkdir(parents=True, exist_ok=True)
BODY = '993 | Meshy body'


def regions():
    # Signed distances in mm. Work in orthographic projections of the Meshy scan.
    yield 'Glass.Windshield', lambda x,y,z: np.minimum.reduce([
        x+714-.00029*y*y-.00000000055*y**4, -184+.00013*y*y-x,
        714-.36*(z-930)-y, z-915])
    yield 'Glass.Back', lambda x,y,z: np.minimum.reduce([
        x-805, 1449-.00012*y*y-x, 483-.093*(x-810)-y, z-945])
    for tag,sign in [('L',-1),('R',1)]:
        def side(x,y,z,lo,hi,top):
            a = (x+800)/2
            b = (1450-z)/2
            return np.minimum.reduce([sign*y-487, 738-.29*(z-925)-sign*y, (a-lo(b))*1.8,
                                      (hi(b)-a)*1.8, 2*(b-np.interp(a,*zip(*top))),
                                      2*(263+.013*(a-200)-b)])
        yield 'Glass.Vent.'+tag, lambda x,y,z: side(x,y,z,lambda b:367-1.05*(b-116),
            lambda b:391-.43*(b-116), [(252,225),(330,153),(367,125),(394,119)])
        yield 'Glass.Door.'+tag, lambda x,y,z: side(x,y,z,lambda b:413-.41*(b-116),
            lambda b:693-.35*(b-138), [(346,118),(470,117),(565,121),(630,130),(695,140)])
        def quarter(x,y,z):
            a = (x+800)/2
            base = 2*np.interp(a,[690,800,878,920,953,972,982],[272,273,271,268,263,256,246])
            return np.minimum(base+z-1450, side(x,y,z,lambda b:737-.30*(b-147),
                lambda b:978, [(695,140),(738,149),(810,168),(882,193),(936,219),(963,235),(979,249)]))
        yield 'Glass.Quarter.'+tag, quarter
        yield 'Headlamp.'+tag, lambda x,y,z: np.minimum(-x-1710, 125-125*np.hypot(
            (sign*y-638)/123, (z-684+.67*(x+1916))/139))
        yield 'Fog.'+tag, lambda x,y,z: np.minimum.reduce([-x-1960, sign*y-404,
            519-sign*y, 29-abs(z-414)])
        yield 'Indicator.Front.'+tag, lambda x,y,z: np.minimum.reduce([-x-1850,
            sign*y-639, 810-sign*y, 34-abs(z-417)])
        yield 'Indicator.Rear.'+tag, lambda x,y,z: np.minimum.reduce([x-1720,
            sign*y-601, 742-sign*y-.58*(z-593), 40-abs(z-636)])
        yield 'Brake.'+tag, lambda x,y,z: np.minimum.reduce([x-1890,
            sign*y-444+.11*(z-636), 599-sign*y, 40-abs(z-636)])
    yield 'Tail.Centre', lambda x,y,z: np.minimum.reduce([x-2020,
        426-abs(y)+.11*(z-636), 40-abs(z-636)])


def finish(src, name):
    mat = src.copy()
    mat.name = name
    nt = mat.node_tree
    inputs = next(n for n in nt.nodes if n.type=='BSDF_PRINCIPLED').inputs
    def set_input(key, value):
        sock = inputs[key]
        for link in list(sock.links):
            nt.links.remove(link)
        if value is not None:
            sock.default_value = value
    set_input('Normal', None)
    glass = name.startswith('Glass')
    body = name == 'Pearl'
    set_input('Metallic', .31 if body else .12)
    set_input('Roughness', .29 if body else .13)
    set_input('Coat Weight', .45)
    set_input('Coat Roughness', .17)
    if glass:
        set_input('Base Color', (.032,.05,.058,1))
    elif not body:
        nt.links.new(inputs['Base Color'].links[0].from_socket, inputs['Emission Color'])
        set_input('Emission Strength', .35 if name.startswith('Headlamp') else .08)
    mat.diffuse_color = ((.034,.06,.074,1) if glass else
                         (.46,.012,.012,1) if name.startswith(('Brake','Tail')) else
                         (.85,.22,.015,1) if name.startswith('Indicator') else
                         (.65,.68,.72,1) if body else (.82,.85,.9,1))
    return mat


def optimize(mesh):
    # Only pair nearly coplanar triangles across continuous UVs.
    bm = bmesh.new()
    bm.from_mesh(mesh)
    bm.normal_update()
    # Subdivide long edges near the masks so large triangles do not bridge the trim.
    bm.verts.ensure_lookup_table()
    x,y,z = np.array([v.co[:] for v in bm.verts]).T*1000
    near = np.zeros(len(x),bool)
    for name,field in regions():
        d = field(x,abs(y) if name in ('Glass.Windshield','Glass.Back') else y,z)
        near |= abs(d)<48
    edges = [e for e in bm.edges if e.calc_length()>.045 and any(near[v.index] for v in e.verts)]
    bmesh.ops.subdivide_edges(bm,edges=edges,cuts=1,use_grid_fill=True)
    bm.normal_update()
    bmesh.ops.join_triangles(bm, faces=list(bm.faces), cmp_uvs=True, cmp_materials=True,
        cmp_seam=True, angle_face_threshold=radians(2), angle_shape_threshold=radians(32))
    print('Paired quads',sum(len(f.verts)==4 for f in bm.faces))
    bm.to_mesh(mesh)
    bm.free()
    mesh.update()


def partition(obj):
    mesh = obj.data
    src, liner = mesh.materials
    optimize(mesh)
    mesh.calc_loop_triangles()
    xyz = np.array([v.co[:] for v in mesh.vertices])*1000
    # Keep quads away from the cuts. Each corner owns its UV, even on a shared edge.
    uv = np.empty(len(mesh.loops)*2,'f')
    mesh.uv_layers.active.data.foreach_get('uv',uv)
    uv = uv.reshape(-1,2)
    verts = list(xyz)
    faces = [(list(f.vertices),list(uv[f.loop_start:f.loop_start+f.loop_total]),f.material_index)
             for f in mesh.polygons]
    # Drop coincident triangles inherited from the wheelhouse decimation.
    faces = list({tuple(sorted(f[0])):f for f in faces}.values())
    group = bpy.data.collections.new('993 | Glazing and optics')
    bpy.context.scene.collection.children.link(group)

    def emit(name, batch):
        assert batch, name
        data = bpy.data.meshes.new(name)
        ids = sorted({i for face,_,_ in batch for i in face})
        local = {i:j for j,i in enumerate(ids)}
        points = np.array([verts[i] for i in ids])*.001
        origin = points.mean(0) if name != BODY else np.zeros(3)
        data.from_pydata(points-origin, [], [[local[i] for i in face] for face,_,_ in batch])
        data.materials.append(finish(src,'Pearl' if name==BODY else name))
        if name == BODY:
            data.materials.append(liner)
        data.uv_layers.new().data.foreach_set('uv', np.concatenate([u for _,u,_ in batch]).astype('f').ravel())
        for f,(_,_,idx) in zip(data.polygons,batch):
            f.material_index = idx
            f.use_smooth = True
        data.update()
        if data.validate(verbose=True):
            print("Repaired",name)
        if name.startswith('Glass'):
            # Smooth reflected lines without moving a cut vertex.
            p = points-origin
            axis = 1 if name.count('.')==2 else 2
            i,j = (0,2) if axis==1 else (0,1)
            a,b = p[:,i],p[:,j]
            design = np.column_stack((np.ones(len(p)),a,b,a*a,a*b,b*b))
            mask = np.ones(len(p),bool)
            for _ in range(4):
                c = np.linalg.lstsq(design[mask],p[mask,axis],rcond=None)[0]
                mask = abs(design@c-p[:,axis])<.016
            normals = np.zeros_like(p)
            normals[:,axis] = 1
            normals[:,i] = -c[1]-2*c[3]*a-c[4]*b
            normals[:,j] = -c[2]-c[4]*a-2*c[5]*b
            normals /= np.linalg.norm(normals,axis=1)[:,None]
            if name.endswith('.L'):
                normals *= -1
            data.normals_split_custom_set_from_vertices(normals.tolist())
        if name==BODY:
            obj.data = data
        else:
            part = bpy.data.objects.new(name,data)
            group.objects.link(part)
            part.location = origin
        print(name,len(batch))

    for name,field in regions():
        x,y,z = np.array(verts).T
        d = field(x,abs(y) if name in ('Glass.Windshield','Glass.Back') else y,z)
        inside = d>0
        edges = {}
        keep, take = [], []
        for face,tex,idx in faces:
            flags = [inside[i] for i in face]
            if not any(flags):
                keep.append((face,tex,idx))
            elif all(flags):
                take.append((face,tex,idx))
            else:
                halves = [([],[],idx),([],[],idx)]
                for k,j in enumerate(face):
                    i = face[k-1]
                    if inside[i]!=inside[j]:
                        edge = (min(i,j),max(i,j))
                        t = d[i]/(d[i]-d[j])
                        if edge not in edges:
                            edges[edge] = len(verts)
                            verts.append(verts[i]+t*(verts[j]-verts[i]))
                        for ids,uvs,_ in halves:
                            ids.append(edges[edge])
                            uvs.append(tex[k-1]+t*(tex[k]-tex[k-1]))
                    ids,uvs,_ = halves[int(inside[j])]
                    ids.append(j)
                    uvs.append(tex[k])
                keep.append(halves[0])
                take.append(halves[1])
        # Fused mirrors and wipers can enter a mask in projection.
        # Return disconnected islands to the original paint, retaining every face.
        owners = {}
        for n,(face,_,_) in enumerate(take):
            for i in face:
                owners.setdefault(i,[]).append(n)
        left = set(range(len(take)))
        islands = []
        while left:
            queue = [left.pop()]
            for n in queue:
                for i in take[n][0]:
                    for j in owners[i]:
                        if j in left:
                            queue.append(j)
                            left.remove(j)
            islands.append(queue)
        main = max(islands,key=len)
        for island in islands:
            if island is not main:
                keep.extend(take[n] for n in island)
        take = [take[n] for n in main]
        emit(name,take)
        faces = keep
    emit(BODY,faces)


def build():
    bpy.ops.wm.open_mainfile(filepath=str(ROOT/'out/wheels/993_light.blend'))
    partition(bpy.data.objects[BODY])
    for area in bpy.context.screen.areas:
        if area.type == 'VIEW_3D':
            area.spaces.active.shading.color_type = 'MATERIAL'
    bpy.context.preferences.filepaths.save_version=0
    bpy.ops.wm.save_as_mainfile(filepath=str(OUT/'993_parts.blend'))
    bpy.ops.export_scene.gltf(filepath=str(OUT/'993_parts.glb'),export_yup=True)


if __name__=='__main__':
    build()
