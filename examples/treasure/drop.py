"""Drops coins, gems and rings over the open chest with Blender's physics, and writes down where they come to rest (rest.json):
blender -b --factory-startup -P examples/treasure/drop.py -- build/treasure"""
import json
import math
import os
import random
import sys

import bpy
from mathutils import Matrix, Vector

FOLDER = os.path.abspath(sys.argv[sys.argv.index("--") + 1])
K = 10  # everything is ten times as large here, because the physics is not made for coins
FLOOR = -0.685
random.seed(7)

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.gravity = (0, 0, -32)
bpy.ops.rigidbody.world_add()
scene.rigidbody_world.substeps_per_frame, scene.rigidbody_world.solver_iterations = 7, 12


def load(name):
    """The parts of a GLB by name, each about its own middle."""
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=os.path.join(FOLDER, name))
    parts = {}
    for one in [one for one in bpy.data.objects if one not in before and one.type == "MESH"]:
        one.data.transform(one.matrix_world)
        one.parent, one.matrix_world = None, Matrix()
        middle = sum((point.co for point in one.data.vertices), Vector()) / len(one.data.vertices)
        one.data.transform(Matrix.Translation(-middle))
        parts[one.name.split(".")[0]] = one
    return parts


def body(things, kind, shape, friction=0.85):
    bpy.ops.object.select_all(action="DESELECT")
    for thing in things:
        thing.select_set(True)
    bpy.context.view_layer.objects.active = things[0]
    bpy.ops.rigidbody.objects_add(type=kind)
    for thing in things:
        made = thing.rigid_body
        made.collision_shape, made.friction, made.restitution = shape, friction, 0.02
        made.use_margin, made.collision_margin = True, 0.004
        made.linear_damping, made.angular_damping = 0.12, 0.35


def block(size, at):
    bpy.ops.mesh.primitive_cube_add(size=1, location=[v * K for v in at], scale=[v * K for v in size])
    bpy.ops.object.transform_apply(location=False)
    return bpy.context.object


def heap(size, at):
    bpy.ops.mesh.primitive_uv_sphere_add(radius=1, segments=40, ring_count=20, location=[v * K for v in at], scale=[v * K for v in size])
    bpy.ops.object.transform_apply(location=False)
    return bpy.context.object


# What does not move: the walls of the chest, its lid, the ground, and the two heaps that scene.py lays coins on.
walls = [block((1.7, 0.1, 0.86), (0, side * 0.505, -0.2)) for side in (1, -1)] + [block((0.1, 1.1, 0.86), (side * 0.8, 0, -0.2)) for side in (1, -1)]
body(walls + [block((9, 9, 1), (0, 0, FLOOR - 0.5)), block((2.2, 0.3, 1.6), (0, 0.78, 0.95))], "PASSIVE", "BOX")
heaps = [heap((0.8, 0.5, 0.36), (0.06, 0.05, 0.09)), heap((0.72, 0.52, 0.24), (0.16, -0.62, -0.7)), block((1.5, 0.92, 0.5), (0, 0, -0.2))]
body(heaps, "PASSIVE", "CONVEX_HULL", 1)

treasure, coin = load("treasure.glb"), next(iter(load("coin-light.glb").values()))
moving = []


def add(kind, at, scale=1.0, lean=0.22):
    source = coin if kind == "coin" else treasure[kind]
    one = source.copy()
    one.rotation_mode = "XYZ"
    one.scale, one.location = [K * scale] * 3, [v * K for v in at]
    one.rotation_euler = (random.gauss(0, lean), random.gauss(0, lean) + (math.pi if random.random() < 0.5 else 0), random.uniform(0, 6.3))
    scene.collection.objects.link(one)
    moving.append((kind, one, scale))
    return one


def layers(count, x, y, z, step):
    """Loose layers of coins that do not touch: started inside each other, they would burst apart."""
    across, deep = int((x[1] - x[0]) / 0.104), int((y[1] - y[0]) / 0.104)
    for n in range(count):
        layer, i, j = n // (across * deep), n // deep % across, n % deep
        add("coin", (
            x[0] + (i + 0.5) * (x[1] - x[0]) / across + random.uniform(-0.004, 0.004) + layer % 2 * 0.03,
            y[0] + (j + 0.5) * (y[1] - y[0]) / deep + (layer % 3 - 1) * 0.02,
            z + layer * step + random.uniform(-0.004, 0.004),
        ))


layers(400, (-0.7, 0.7), (-0.41, 0.4), 0.47, 0.045)
layers(260, (-0.42, 0.82), (-1.16, -0.62), -0.4, 0.045)
for i in range(34):
    in_front = (random.gauss(0.15, 0.3), -0.72 - abs(random.gauss(0, 0.16)), 0.3 + i * 0.04)
    inside = (random.uniform(-0.55, 0.6), random.uniform(-0.36, 0.1), 0.95 + i * 0.02)
    add(random.choice(["Round", "Square", "Round"]), in_front if i % 3 == 0 else inside, random.uniform(0.8, 1.35))
for i in range(5):
    add("Ring", (random.uniform(-0.4, 0.6), random.uniform(-0.35, 0.1), 1.4 + i * 0.1))
bpy.context.view_layer.update()
body([one for _, one, _ in moving], "ACTIVE", "CONVEX_HULL")

# These two are put where they look best; the rest falls around them.
goblet, crown = add("Goblet", (0.45, -0.24, 0.485), 1.15), add("Crown", (0, -0.06, 0.53), 1.12)
goblet.rotation_euler, crown.rotation_euler = (0.06, 0.1, 0), (0.16, -0.05, 0)
body([goblet, crown], "PASSIVE", "MESH", 0.7)

END = 85
scene.frame_end = scene.rigidbody_world.point_cache.frame_end = END


def places():
    now = bpy.context.evaluated_depsgraph_get()
    return [one.evaluated_get(now).matrix_world.copy() for _, one, _ in moving]


for frame in range(1, END - 2):
    scene.frame_set(frame)
before = places()
for frame in range(END - 2, END + 1):
    scene.frame_set(frame)

rest = []
for (kind, _, scale), was, now in zip(moving, before, places()):
    at, turn = now.to_translation() / K, now.to_quaternion()
    still = (now.to_translation() - was.to_translation()).length < 0.25
    if still and at.z > FLOOR - 0.1 and abs(at.x) < 2.4 and -2.2 < at.y < 0.6:
        rest.append([kind, *(round(v, 5) for v in (*at, *turn)), round(scale, 3)])
with open(os.path.join(FOLDER, "rest.json"), "w") as file:
    json.dump(rest, file)
print(f"{len(rest)} of {len(moving)} came to rest")
