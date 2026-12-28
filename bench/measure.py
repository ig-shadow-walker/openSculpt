"""Measures a result against the model it was made from. Blender does the measuring, for both programs alike:
blender -b --factory-startup --python bench/measure.py -- <job> <result.obj> <input.obj>"""
import json
import sys

import bpy
import numpy as np
from mathutils.bvhtree import BVHTree

job, result, source = sys.argv[sys.argv.index("--") + 1 :][:3]
POINTS = 40_000


class Mesh:
    def __init__(self, path, name=None):
        bpy.ops.wm.obj_import(filepath=path, forward_axis="Y", up_axis="Z")
        made = list(bpy.context.selected_objects)
        self.thing = next((one for one in made if one.name.split(".")[0] == name), made[0])
        mesh = self.mesh = self.thing.data
        mesh.calc_loop_triangles()
        self.points = self.read(mesh.vertices, "co", 3)
        self.triangles = self.read(mesh.loop_triangles, "vertices", 3, np.int32)
        self.corners = self.read(mesh.loop_triangles, "loops", 3, np.int32)
        self.sides = self.read(mesh.polygons, "loop_total", 1, np.int32).ravel()
        self.edges = self.read(mesh.edges, "vertices", 2, np.int32)
        loops = self.read(mesh.loops, "edge_index", 1, np.int32).ravel()
        self.faces_at = np.bincount(loops, minlength=len(self.edges))
        self.used = np.bincount(self.edges.ravel(), minlength=len(self.points))

    @staticmethod
    def read(things, name, width, kind=np.float32):
        out = np.empty(len(things) * width, kind)
        things.foreach_get(name, out)
        return out.reshape(-1, width)

    def tree(self):
        return BVHTree.FromObject(self.thing, bpy.context.evaluated_depsgraph_get())

    def areas(self, points=None):
        a, b, c = (self.points[self.triangles[:, i]] for i in range(3))
        return np.linalg.norm(np.cross(b - a, c - a), axis=1) / 2

    def spread(self):
        """Points spread evenly over the surface, the same ones every time."""
        chance = np.random.default_rng(1)
        areas = self.areas().astype(np.float64)
        which = chance.choice(len(areas), POINTS, p=areas / areas.sum())
        u, v = chance.random((2, POINTS))
        over = u + v > 1
        u[over], v[over] = 1 - u[over], 1 - v[over]
        a, b, c = (self.points[self.triangles[which, i]] for i in range(3))
        return a + (b - a) * u[:, None] + (c - a) * v[:, None]

    def volume(self):
        a, b, c = (self.points[self.triangles[:, i]].astype(np.float64) for i in range(3))
        return float(np.einsum("ij,ij->i", a, np.cross(b, c)).sum() / 6)


def away(one, other):
    """How far the two surfaces lie apart, both ways, in percent of the model's height."""
    height = np.ptp(other.points[:, 1])
    far = [np.array([tree.find_nearest(p)[3] for p in points]) for tree, points in ((other.tree(), one.spread()), (one.tree(), other.spread()))]
    both = np.concatenate(far) / height * 100
    return {"off": round(float(both.mean()), 4), "off_most": round(float(both.max()), 3)}


def flow(mesh):
    """Of a quad mesh: how many corners have four edges, and how square the quads are."""
    quads = np.array([list(p.vertices) for p in mesh.mesh.polygons if p.loop_total == 4])
    at = mesh.points[quads]
    turned = []
    for i in range(4):
        a, b = at[:, i - 1] - at[:, i], at[:, (i + 1) % 4] - at[:, i]
        cos = (a * b).sum(1) / np.maximum(np.linalg.norm(a, axis=1) * np.linalg.norm(b, axis=1), 1e-12)
        turned.append(np.abs(np.degrees(np.arccos(np.clip(cos, -1, 1))) - 90))
    turned = np.array(turned)
    used = mesh.used[mesh.used > 0]
    return {"quads": round(float((mesh.sides == 4).mean() * 100), 1), "even": round(float((used == 4).mean() * 100), 1), "poles": int((used != 4).sum()), "corner": round(float(turned.mean()), 1), "bad_quads": int((turned.max(0) > 60).sum())}


def flat(mesh):
    """Of an unwrap: islands, how much of the square they fill, how evenly, and what lies on top of each other."""
    uv = Mesh.read(mesh.mesh.uv_layers.active.uv, "vector", 2).astype(np.float64)[mesh.corners]
    at = mesh.points[mesh.triangles].astype(np.float64)
    e1, e2 = at[:, 1] - at[:, 0], at[:, 2] - at[:, 0]
    x = e1 / np.maximum(np.linalg.norm(e1, axis=1), 1e-12)[:, None]
    n = np.cross(e1, e2)
    y = np.cross(n / np.maximum(np.linalg.norm(n, axis=1), 1e-12)[:, None], x)
    here = np.stack([np.stack([np.linalg.norm(e1, axis=1), (e2 * x).sum(1)], 1), np.stack([np.zeros(len(e1)), (e2 * y).sum(1)], 1)], 1)
    there = np.stack([uv[:, 1] - uv[:, 0], uv[:, 2] - uv[:, 0]], 2)
    area, area_uv = np.abs(np.linalg.det(here)) / 2, np.abs(np.linalg.det(there)) / 2
    good = area > area.mean() * 1e-6
    s = np.linalg.svd(there[good] @ np.linalg.inv(here[good]), compute_uv=False)
    weight = area[good] / area[good].sum()
    size = np.sqrt(np.maximum(area_uv[good] / area[good], 1e-18))
    size /= (size * weight).sum()
    # Islands: triangles that share a corner in the square and on the model.
    name = {}
    root = list(range(len(uv)))

    def top(i):
        while root[i] != i:
            root[i] = root[root[i]]
            i = root[i]
        return i

    for t in range(len(uv)):
        for c in range(3):
            key = (int(mesh.triangles[t, c]), *np.round(uv[t, c], 5))
            other = name.setdefault(key, t)
            root[top(t)] = top(other)
    side = 1024
    count = np.zeros((side, side), np.int16)
    for tri in uv * side:
        low, high = np.floor(tri.min(0)).astype(int), np.ceil(tri.max(0)).astype(int)
        low, high = np.maximum(low, 0), np.minimum(high, side)
        if (high <= low).any():
            continue
        gx, gy = np.meshgrid(np.arange(low[0], high[0]) + 0.5, np.arange(low[1], high[1]) + 0.5)
        d = (tri[1, 0] - tri[0, 0]) * (tri[2, 1] - tri[0, 1]) - (tri[2, 0] - tri[0, 0]) * (tri[1, 1] - tri[0, 1])
        if abs(d) < 1e-12:
            continue
        a = ((gx - tri[0, 0]) * (tri[2, 1] - tri[0, 1]) - (tri[2, 0] - tri[0, 0]) * (gy - tri[0, 1])) / d
        b = ((tri[1, 0] - tri[0, 0]) * (gy - tri[0, 1]) - (gx - tri[0, 0]) * (tri[1, 1] - tri[0, 1])) / d
        count[low[1] : high[1], low[0] : high[0]] += (a > 0) & (b > 0) & (a + b < 1)
    return {
        "islands": len({top(t) for t in range(len(uv))}),
        "filled": round(float((count > 0).mean() * 100), 1),
        "on_top": round(float((count > 1).sum() / max((count > 0).sum(), 1) * 100), 2),
        "stretch": round(float((s[:, 0] / np.maximum(s[:, 1], 1e-12)).clip(max=100) @ weight), 3),
        "uneven": round(float((np.abs(size - 1) * weight).sum() * 100), 1),
    }


made = Mesh(result)
out = {"polygons": len(made.sides), "triangles": len(made.triangles), "open_edges": int((made.faces_at != 2).sum())}
if job == "unwrap":
    out |= flat(made)
elif job == "boolean":
    out["volume"] = round(made.volume(), 6)
elif job == "stroke":
    before = Mesh(source)
    moved = np.linalg.norm(made.points - before.points, axis=1)
    out |= {"moved": int((moved > 1e-6).sum()), "furthest": round(float(moved.max()), 4)}
else:
    if job == "quads":
        out |= flow(made)
    out |= away(made, Mesh(source))
print("RESULT " + json.dumps(out), flush=True)
