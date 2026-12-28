#!/usr/bin/env python3
"""Audit saved NSX v2 mesh topology and report open/non-manifold surfaces."""
from pathlib import Path
import json

import bmesh
import bpy

ROOT = Path(__file__).resolve().parent
CHECK_DIR = Path("/tmp/blender-works/NSX")
CHECK_DIR.mkdir(parents=True, exist_ok=True)
BLEND = ROOT / "out" / "nsx_na1_v2.blend"
REPORT = CHECK_DIR / "nsx_v2_topology_audit.json"


def audit_object(obj):
    if obj.type != "MESH":
        return None
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bm.verts.ensure_lookup_table()
    bm.edges.ensure_lookup_table()
    bm.faces.ensure_lookup_table()
    boundary = []
    nonmanifold = []
    wire = []
    loose = []
    zero_area = []
    for edge in bm.edges:
        if edge.is_boundary:
            boundary.append(tuple(sorted((edge.verts[0].index, edge.verts[1].index))))
        elif not edge.is_manifold:
            nonmanifold.append(tuple(sorted((edge.verts[0].index, edge.verts[1].index))))
        if edge.is_wire:
            wire.append(tuple(sorted((edge.verts[0].index, edge.verts[1].index))))
    for vert in bm.verts:
        if not vert.link_faces:
            loose.append(vert.index)
    for face in bm.faces:
        if face.calc_area() < 1e-12:
            zero_area.append(face.index)
    # Connected components are useful for finding accidentally detached patches.
    unseen = {v.index for v in bm.verts}
    components = 0
    while unseen:
        components += 1
        stack = [unseen.pop()]
        while stack:
            vi = stack.pop()
            vert = bm.verts[vi]
            for edge in vert.link_edges:
                other = edge.other_vert(vert)
                if other.index in unseen:
                    unseen.remove(other.index)
                    stack.append(other.index)
    result = {
        "vertices": len(bm.verts),
        "edges": len(bm.edges),
        "faces": len(bm.faces),
        "boundary_edges": len(boundary),
        "nonmanifold_edges": len(nonmanifold),
        "wire_edges": len(wire),
        "loose_vertices": len(loose),
        "zero_area_faces": len(zero_area),
        "connected_components": components,
    }
    if not boundary and not nonmanifold and not loose:
        result["signed_volume_m3"] = bm.calc_volume(signed=True)
    bm.free()
    return result


bpy.ops.wm.open_mainfile(filepath=str(BLEND))
objects = {}
for obj in sorted(bpy.context.scene.objects, key=lambda o: o.name):
    result = audit_object(obj)
    if result is not None:
        objects[obj.name] = result

body = objects.get("NSX_V2_Body_Shell", {})
open_surfaces = {
    name: data for name, data in objects.items()
    if data["boundary_edges"] or data["nonmanifold_edges"] or data["loose_vertices"]
}
closed_meshes = {
    name: data for name, data in objects.items()
    if not data["boundary_edges"] and not data["nonmanifold_edges"] and not data["loose_vertices"]
}
report = {
    "blend": str(BLEND),
    "body_shell": body,
    "body_shell_closed": bool(body) and not any(body[k] for k in ("boundary_edges", "nonmanifold_edges", "loose_vertices")),
    "mesh_object_count": len(objects),
    "closed_mesh_count": len(closed_meshes),
    "open_or_nonmanifold_count": len(open_surfaces),
    "open_or_nonmanifold_objects": open_surfaces,
    "closed_meshes": closed_meshes,
}
REPORT.write_text(json.dumps(report, indent=2, sort_keys=True) + "\n", encoding="utf-8")
print(json.dumps({
    "body_shell": body,
    "body_shell_closed": report["body_shell_closed"],
    "mesh_object_count": report["mesh_object_count"],
    "closed_mesh_count": report["closed_mesh_count"],
    "open_or_nonmanifold_count": report["open_or_nonmanifold_count"],
    "open_or_nonmanifold_objects": {
        name: {k: data[k] for k in ("boundary_edges", "nonmanifold_edges", "loose_vertices", "connected_components")}
        for name, data in open_surfaces.items()
    },
}, indent=2, sort_keys=True))
print("wrote", REPORT)
