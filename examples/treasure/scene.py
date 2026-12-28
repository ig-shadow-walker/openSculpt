"""Lights the treasure cave and renders it with Cycles. The models in it were made by openSculpt (make.ts); the pearls,
the flame and the water are plain spheres and a plane:
blender -b --factory-startup -P examples/treasure/scene.py -- build/treasure treasure.png [width] [samples]
With a folder instead of treasure.png it films: the camera goes round once, low over the water and up again, as 240 pictures."""
import json
import math
import os
import random
import sys

import bpy
from mathutils import Matrix, Quaternion, Vector, noise

ASKED = sys.argv[sys.argv.index("--") + 1 :]
FOLDER, OUT = os.path.abspath(ASKED[0]), os.path.abspath(ASKED[1])
WIDTH, SAMPLES = int(ASKED[2]) if len(ASKED) > 2 else 1280, int(ASKED[3]) if len(ASKED) > 3 else 64
FILM = not os.path.splitext(OUT)[1]
FRAMES, RATE = 240, 30
PICTURES = os.path.join(os.path.dirname(os.path.abspath(__file__)), "pictures")
random.seed(3)
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene


def load(name):
    """The parts of a GLB, by name."""
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=os.path.join(FOLDER, name + ".glb"))
    parts = {}
    for one in [one for one in bpy.data.objects if one not in before and one.type == "MESH"]:
        one.data.transform(one.matrix_world)
        one.parent, one.matrix_world = None, Matrix()
        parts[one.name.split(".")[0]] = one
    return parts


def only(name):
    return next(iter(load(name).values()))


def smooth(thing, on=True):
    thing.data.polygons.foreach_set("use_smooth", [on] * len(thing.data.polygons))
    thing.data.update()


def wear(thing, material):
    thing.data.materials.clear()
    thing.data.materials.append(material)


# ---- Materials ----------------------------------------------------------------------------------------------------------------


class Material:
    """A Principled material, and short words for what is put in front of it."""

    def __init__(self, name, **values):
        self.made = bpy.data.materials.new(name)
        self.made.use_nodes = True
        self.nodes = self.made.node_tree.nodes
        self.surface = self.nodes["Principled BSDF"]
        for key, value in values.items():
            self.surface.inputs[key.replace("_", " ")].default_value = value

    def node(self, kind, inputs=None, **settings):
        made = self.nodes.new("ShaderNode" + kind)
        for key, value in settings.items():
            setattr(made, key, value)
        for key, value in (inputs or {}).items():
            if isinstance(value, bpy.types.NodeSocket):
                self.made.node_tree.links.new(value, made.inputs[key])
            else:
                made.inputs[key].default_value = value
        return made

    def give(self, name, socket):
        self.made.node_tree.links.new(socket, self.surface.inputs[name])

    def picture(self, name, scale, blend=0.3, turn=(0, 0, 0), move=(0, 0, 0)):
        """A picture laid on from six sides, so it needs no UVs."""
        where = self.node("Mapping", {"Vector": self.node("TexCoord").outputs["Object"], "Scale": [scale] * 3, "Rotation": turn, "Location": move})
        file = bpy.data.images.load(os.path.join(PICTURES, name + ".jpg"), check_existing=True)
        return self.node("TexImage", {"Vector": where.outputs[0]}, projection="BOX", projection_blend=blend, image=file).outputs[0]

    def noise(self, scale, detail=6):
        return self.node("TexNoise", {"Vector": self.node("TexCoord").outputs["Object"], "Scale": scale, "Detail": detail}).outputs[0]

    def range(self, value, low, high, to_low, to_high):
        return self.node("MapRange", {0: value, 1: low, 2: high, 3: to_low, 4: to_high}).outputs[0]

    def grey(self, color):
        return self.node("RGBToBW", {0: color}).outputs[0]

    def mix(self, a, b, how=1.0, mode="MIX"):
        return self.node("Mix", {0: how, 6: a, 7: b}, data_type="RGBA", blend_type=mode).outputs[2]

    def tint(self, color, by):
        return self.mix(color, (*by, 1), mode="MULTIPLY")

    def bump(self, height, strength, depth, over=None):
        made = self.node("Bump", {"Height": height, "Strength": strength, "Distance": depth, **({"Normal": over} if over else {})}).outputs[0]
        self.give("Normal", made)
        return made


def painted(part, metal, rough, tint, depth=0.006):
    """What openSculpt painted on a part. Its dark places are the deep and the rough ones."""
    texture = next(node.image for node in part.data.materials[0].node_tree.nodes if node.type == "TEX_IMAGE" and node.image)
    made = Material(part.name, Metallic=metal)
    color = made.node("TexImage", image=texture).outputs[0]
    made.give("Base Color", made.tint(color, tint))
    made.give("Roughness", made.range(made.grey(color), 0.02, 0.5, *rough))
    made.bump(made.grey(color), 0.55, depth)
    wear(part, made.made)


def stone(name, scale, tint, wet, depth):
    made = Material(name)
    color = made.mix(made.picture("rock", scale, 0.35), made.picture("rock", scale * 0.37, 0.4, turn=(0.5, 0.3, 1.1)), made.range(made.noise(0.7), 0.42, 0.58, 0, 1))
    made.give("Base Color", made.tint(color, tint))
    made.give("Roughness", made.range(made.noise(1.6), 0.4, 0.65, wet, 0.75))
    made.bump(made.grey(color), 0.8, depth, made.bump(made.noise(38, 8), 0.25, 0.02))
    return made.made


def gold(name, bright, rough):
    """Every piece a little different, with dirt in what lies deep."""
    made = Material(name, Metallic=1)
    picture, chance = made.picture("gold", 5), made.node("ObjectInfo").outputs["Random"]
    color = made.node("HueSaturation", {"Color": made.tint(picture, (1.5 * bright, 1.31 * bright, 0.58 * bright)), "Value": made.range(chance, 0, 1, 0.62, 1.12), "Hue": made.range(chance, 0, 1, 0.492, 0.51)}).outputs[0]
    deep = made.range(made.node("NewGeometry").outputs["Pointiness"], 0.455, 0.5, 0.8, 0)
    made.give("Base Color", made.mix(color, (0.22, 0.1, 0.03, 1), deep, "MULTIPLY"))
    made.give("Roughness", made.range(made.grey(picture), 0.15, 0.6, rough[1], rough[0]))
    made.bump(made.grey(picture), 0.12, 0.002)
    return made.made


def gem(name, color):
    return Material(name, Base_Color=(*color, 1), Roughness=0.015, IOR=1.76, Transmission_Weight=1).made


# ---- The chest, open ----------------------------------------------------------------------------------------------------------

TURN = Matrix.Rotation(math.radians(24), 4, "Z")
BACK = TURN.inverted()
HINGE = Vector((0, 0.594, 0.2335))
OPEN = Matrix.Translation(HINGE) @ Matrix.Rotation(math.radians(-104), 4, "X") @ Matrix.Translation(-HINGE)

wood = Material("Inside", Roughness=0.62)
planks = wood.picture("planks", 0.64, 0.05, move=(0.5, 0.5, 0.37))
wood.give("Base Color", wood.tint(planks, (0.5, 0.45, 0.39)))
wood.bump(wood.grey(planks), 0.6, 0.012)
for name, part in {**load("chest"), **load("lining")}.items():
    if "lining" in name:
        wear(part, wood.made)
    elif name in ("Box", "Lid"):
        painted(part, 0, (0.72, 0.42), (0.95, 0.9, 0.86), 0.012)
    elif name in ("Lock", "Hasp"):
        painted(part, 0.85, (0.5, 0.22), (1.6, 1.45, 1.1))
    else:
        painted(part, 0.55, (0.58, 0.3), (1.05, 1.05, 1.08), 0.008)
    part.matrix_world = TURN @ OPEN if name in ("Lid", "Lid straps", "Hasp", "Lid lining") else TURN

# ---- The sand, dry behind and wet where the water comes -----------------------------------------------------------------------

WATER = -0.733
ground = only("sand")
smooth(ground)
sand = Material("Sand")
grains = sand.mix(sand.picture("sand", 0.42, 0.2), sand.picture("sand", 0.31, 0.2, turn=(0, 0, 2.1)), sand.range(sand.noise(0.9), 0.45, 0.55, 0, 1))
height = sand.node("SeparateXYZ", {0: sand.node("NewGeometry").outputs["Position"]}).outputs[2]
sand.give("Base Color", sand.mix(grains, (0.4, 0.36, 0.33, 1), sand.range(height, -0.735, -0.66, 0.8, 0), "MULTIPLY"))
sand.give("Roughness", sand.range(height, -0.735, -0.66, 0.24, 0.8))
sand.bump(sand.grey(grains), 0.7, 0.03, sand.bump(sand.noise(60, 8), 0.35, 0.012))
wear(ground, sand.made)
bpy.context.view_layer.update()

# ---- The treasure -------------------------------------------------------------------------------------------------------------


def put(source, at, material=None):
    one = source.copy()
    if material:
        one.data = source.data.copy()
        wear(one, material)
    scene.collection.objects.link(one)
    one.hide_render, one.matrix_world = False, at
    return one


def to_sand(at):
    """The coins were dropped on a flat floor; what landed there goes down to the sand."""
    if at.z > -0.6:
        return at
    here = TURN @ at
    hit, place, *_ = ground.ray_cast(Vector((here.x, here.y, 0)), Vector((0, 0, -1)))
    return BACK @ Vector((here.x, here.y, place.z + at.z + 0.685)) if hit else at


coin = only("coin")
smooth(coin)
wear(coin, gold("Coins", 1, (0.2, 0.42)))
goldwork = gold("Goldwork", 1.05, (0.13, 0.3))
gems = [gem("Ruby", (0.85, 0.02, 0.06)), gem("Emerald", (0.03, 0.62, 0.22)), gem("Sapphire", (0.04, 0.13, 0.85)), gem("Amethyst", (0.5, 0.1, 0.75))]
treasure = load("treasure")
middle = {name: sum((point.co for point in one.data.vertices), Vector()) / len(one.data.vertices) for name, one in treasure.items()}
for name, one in treasure.items():
    one.data.transform(Matrix.Translation(-middle["Crown" if name == "Crown gems" else name]))
    wear(one, gems[0] if name in ("Round", "Square", "Crown gems") else goldwork)
    if name in ("Round", "Square"):
        smooth(one, False)  # cut stones have flat faces
    one.hide_render = True

with open(os.path.join(FOLDER, "rest.json")) as file:
    for i, (kind, x, y, z, *turn, size) in enumerate(json.load(file)):
        at = TURN @ Matrix.LocRotScale(to_sand(Vector((x, y, z))), Quaternion(turn), Vector((size, size, size)))
        put(coin if kind == "coin" else treasure[kind], at, gems[i % 4] if kind in ("Round", "Square") else None)
        if kind == "Crown":
            put(treasure["Crown gems"], at)

# Under what was dropped lie two heaps, their coins laid like the seeds of a sunflower.
for middle_at, size, count in ((Vector((0.06, 0.05, 0.09)), (0.8, 0.5, 0.36), 620), (Vector((0.16, -0.62, -0.7)), (0.72, 0.52, 0.24), 420)):
    for i in range(count):
        up, around = 1 - (i + 0.5) / count, i * 2.399963 + random.uniform(-0.1, 0.1)
        out = math.sqrt(1 - up * up)
        way = Vector((out * math.cos(around), out * math.sin(around), up))
        at = middle_at + Vector(a * b for a, b in zip(way, size))
        if middle_at.z > 0 and (abs(at.x) > 0.72 or abs(at.y) > 0.42 or at.z < 0.1):
            continue  # that would be in the wood
        off = Vector(a / b for a, b in zip(way, size)).normalized()
        lean = Quaternion((0, 0, 1), random.uniform(0, 6.3)) @ Quaternion((1, 0, 0), random.gauss(0, 0.16) + i % 2 * math.pi)
        at += off * (0.075 * (noise.noise(at * 4.5) - 0.1) - random.uniform(0, 0.012))
        put(coin, TURN @ Matrix.LocRotScale(at, off.to_track_quat("Z", "Y") @ lean, None))
coin.hide_render = True

# A string of pearls: from the heap over the edge, down the front in a loop, and in again.
bpy.context.view_layer.update()
seen = bpy.context.evaluated_depsgraph_get()
R = 0.0165


def lies(x, y, reach=1.6):
    """Where a pearl or a stone lies: on the highest thing it touches."""
    heights = []
    for dx in (-R, 0, R):
        for dy in (-R, 0, R):
            hit, at, *_ = scene.ray_cast(seen, TURN @ Vector((x + dx, y + dy, 1.15)), Vector((0, 0, -1)), distance=reach)
            heights.append((BACK @ at).z if hit else 0.23)
    return Vector((x, y, max(heights) + R * 0.8))


on_heap = [lies(-0.25 - 0.14 * u + 0.06 * math.sin(u * 8), -0.6 + 0.72 * u) for u in (i / 45 for i in range(46))]
loop = [Vector((-0.25 - 0.31 * u, -0.628 - 0.012 * math.sin(math.pi * u), on_heap[0].z - 1.32 * u * (1 - u))) for u in (i / 30 for i in range(31))]
way_in = [lies(loop[-1].x - 0.08 * u, -0.6 + 0.3 * u) for u in (i / 14 for i in range(1, 15))]
line = on_heap[::-1] + loop + way_in
pearls = [line[0]]
for at in line[1:]:
    while (at - pearls[-1]).length >= 2 * R:
        pearls.append(pearls[-1] + (at - pearls[-1]).normalized() * 2 * R)
# A few stones where the light finds them.
for x, y, which, size, turn in (
    (-0.12, -0.86, 0, 1.5, 0.4), (0.02, -0.98, 1, 1.35, 1.3), (0.3, -1.0, 2, 1.45, 2.2), (0.52, -0.92, 0, 1.25, 0.2), (0.62, -1.06, 3, 1.35, 1.1), (-0.3, -1.0, 2, 1.2, 0.9),
    (-0.42, -0.24, 1, 1.4, 0.7), (0.18, -0.33, 0, 1.35, 1.9), (0.3, -0.36, 2, 1.25, 0.1), (-0.12, -0.36, 3, 1.3, 2.6), (0.8, -0.84, 1, 1.3, 0.5),
):
    at = lies(x, y, 3) + Vector((0, 0, 0.004))
    put(treasure["Round" if which % 2 else "Square"], TURN @ Matrix.LocRotScale(at, Quaternion((1, 0, 0), 0.5) @ Quaternion((0, 0, 1), turn), Vector((size, size, size))), gems[which])

bpy.ops.mesh.primitive_uv_sphere_add(radius=R, segments=28, ring_count=18)
pearl = bpy.context.object
smooth(pearl)
wear(pearl, Material("Pearl", Base_Color=(0.78, 0.69, 0.6, 1), Roughness=0.2, Coat_Weight=0.7, Coat_Roughness=0.06, Subsurface_Weight=0.15).made)
pearl.hide_render = True
for at in pearls:
    put(pearl, TURN @ Matrix.Translation(at))

# ---- The cave and its rocks ---------------------------------------------------------------------------------------------------

cave = only("cave")
smooth(cave)
wear(cave, stone("Cave", 0.46, (0.8, 0.82, 0.86), 0.35, 0.12))
rocks = [only(f"rock{number}") for number in (2, 3, 4, 5)]
grey = stone("Rocks", 0.62, (0.72, 0.74, 0.78), 0.22, 0.05)
for one in rocks:
    smooth(one)
    wear(one, grey)
    one.hide_render = True


def rock(which, at, size, spin, tilt=0.0, tall=1.0):
    put(rocks[which], Matrix.Translation(at) @ Matrix.Rotation(spin, 4, "Z") @ Matrix.Rotation(tilt, 4, "X") @ Matrix.Diagonal((size, size, size * tall, 1)))


for which, at, size, *rest in (
    (0, (1.72, -0.12, -0.62), 0.62, 0.7, 0.1, 0.85),  # the one with the lantern on it
    (3, (2.55, 0.3, -0.5), 0.75, 2.2, 0.3, 0.9), (1, (-1.75, 0.75, -0.45), 0.72, 1.1, 0.2), (2, (-2.5, 0.1, -0.55), 0.62, 3.0, 0.4),
    (3, (-1.6, 1.6, -0.2), 0.95, 0.4, 0.2), (2, (1.35, -1.12, -0.74), 0.2, 1.4, 0.3), (0, (1.72, -1.0, -0.76), 0.13, 2.4),
    (1, (-1.35, -0.9, -0.72), 0.17, 0.4, 0.5), (3, (-1.62, -1.15, -0.76), 0.24, 2.7, 0.2, 0.7), (2, (4.2, 2.6, -0.3), 1.0, 1.0), (1, (1.55, 3.4, -0.5), 0.8, 2.0, 0.3),
    (1, (9.6, 26, -0.6), 1.15, 1, 0, 1.9), (0, (11.9, 27, -0.6), 1.0, 2, 0, 0.8), (3, (19, 46, -0.6), 2.6, 3, 0, 1.2),  # out at sea
):
    rock(which, at, size, *rest)
for i in range(130):  # pebbles
    x, y = random.uniform(-2.8, 3.2), random.uniform(-2.1, 1)
    if abs(x) > 1.2 or y < -1.05:
        rock(i % 4, (x, y, -0.7 - 0.05 * max(0, -y - 0.8)), random.uniform(0.012, 0.042), random.uniform(0, 6), random.uniform(0, 6), 0.7)

# ---- The lantern --------------------------------------------------------------------------------------------------------------

STANDS = Matrix.Translation((1.66, -0.18, -0.14)) @ Matrix.Rotation(0.5, 4, "Z") @ Matrix.Scale(0.42, 4)
iron = Material("Lantern iron", Base_Color=(0.035, 0.034, 0.036, 1), Metallic=0.8, Roughness=0.42)
iron.bump(iron.noise(9, 8), 0.3, 0.02)
glass = Material("Glass", Base_Color=(1, 0.93, 0.8, 1), Roughness=0.03, Transmission_Weight=1, IOR=1.05)
wax = Material("Wax", Base_Color=(0.9, 0.75, 0.5, 1), Subsurface_Weight=0.4, Emission_Color=(1, 0.5, 0.16, 1), Emission_Strength=1.3)
for name, part in load("lantern").items():
    smooth(part)
    wear(part, {"Glass": glass, "Candle": wax}.get(name, iron).made)
    part.matrix_world, part.visible_shadow = STANDS, name != "Glass"
bpy.ops.mesh.primitive_uv_sphere_add(radius=0.05, segments=24, ring_count=16)
flame = bpy.context.object
flame.matrix_world, flame.visible_shadow = STANDS @ Matrix.Translation((0, 0, 0.74)) @ Matrix.Diagonal((0.8, 0.8, 2.1, 1)), False
wear(flame, Material("Flame", Base_Color=(0, 0, 0, 1), Emission_Color=(1, 0.55, 0.17, 1), Emission_Strength=60).made)

# ---- Water, sky and light -----------------------------------------------------------------------------------------------------

bpy.ops.mesh.primitive_plane_add(size=240, location=(0, 100, WATER))
water = bpy.context.object
ripples = Material("Water", Base_Color=(0.75, 0.93, 0.95, 1), Roughness=0.02, IOR=1.33, Transmission_Weight=1)
ripples.bump(ripples.noise(3.2, 3), 0.1, 0.03, ripples.bump(ripples.noise(0.8, 3), 0.12, 0.12))
wear(water, ripples.made)
water.visible_shadow = False
bpy.ops.mesh.primitive_plane_add(size=400, location=(0, 150, -2.4))
wear(bpy.context.object, Material("Seabed", Base_Color=(0.05, 0.3, 0.36, 1), Roughness=1).made)

scene.world = bpy.data.worlds.new("Sky")
scene.world.use_nodes = True
nodes, link = scene.world.node_tree.nodes, scene.world.node_tree.links.new
split, ramp, dim, ray = (nodes.new("ShaderNode" + kind) for kind in ("SeparateXYZ", "ValToRGB", "MapRange", "LightPath"))
link(nodes.new("ShaderNodeTexCoord").outputs["Generated"], split.inputs[0])
link(split.outputs[2], ramp.inputs[0])
link(ramp.outputs[0], nodes["Background"].inputs[0])
ramp.color_ramp.elements[0].color, ramp.color_ramp.elements[1].color = (0.62, 0.8, 0.95, 1), (0.1, 0.3, 0.7, 1)
ramp.color_ramp.elements[1].position = 0.45
dim.inputs[3].default_value, dim.inputs[4].default_value = 1, 0.62  # the sky itself is seen a little darker than it lights
link(ray.outputs["Is Camera Ray"], dim.inputs[0])
link(dim.outputs[0], nodes["Background"].inputs[1])


def light(kind, at, power, color, size, to=None):
    made = bpy.data.lights.new(kind, kind)
    made.energy, made.color = power, color
    setattr(made, {"AREA": "size", "SUN": "angle"}.get(kind, "shadow_soft_size"), size)
    one = bpy.data.objects.new(kind, made)
    scene.collection.objects.link(one)
    one.location, one.visible_camera = at, False
    if to:
        one.rotation_euler = (Vector(to) - Vector(at)).to_track_quat("-Z", "Y").to_euler()
    return one


candle = light("POINT", STANDS @ Vector((0, 0, 0.78)), 120, (1, 0.6, 0.27), 0.035)
light("SUN", (3, 6, 4), 9, (1, 0.93, 0.82), 0.012, to=(-1.6, -1.6, 0.7))
light("AREA", (3.4, 6.2, 1.2), 420, (0.5, 0.76, 1), 3.2, to=(0, 0, -0.2))  # the sky in the mouth of the cave
light("AREA", (-2.6, -3.4, 2.6), 125, (1, 0.82, 0.6), 1.4, to=(0, 0, 0))
light("AREA", (2.2, -4.2, 1.8), 16, (0.7, 0.82, 1), 2.4, to=(0, 0, 0))

bpy.ops.mesh.primitive_cube_add(size=1, location=(0.5, 1.2, 1.2), scale=(15, 11.5, 7))
air = Material("Haze")
air.nodes.remove(air.surface)
haze = air.node("VolumeScatter", {"Density": 0.009, "Anisotropy": 0.55, "Color": (0.85, 0.93, 1, 1)})
air.made.node_tree.links.new(haze.outputs[0], air.nodes["Material Output"].inputs["Volume"])
wear(bpy.context.object, air.made)

# ---- The camera, and the picture ----------------------------------------------------------------------------------------------

camera = bpy.data.objects.new("Camera", bpy.data.cameras.new("Camera"))
scene.collection.objects.link(camera)
scene.camera = camera
camera.data.lens, camera.data.dof.use_dof, camera.data.dof.aperture_fstop = 38, True, 1.1


def look(at, to):
    camera.location = at
    camera.rotation_euler = (Vector(to) - camera.location).to_track_quat("-Z", "Y").to_euler()
    camera.data.dof.focus_distance = (Vector((-0.05, -0.62, 0.1)) - camera.location).length


look((-0.2, -5.25, 0.74), (0.4, 0, -0.06))

# ---- The film: everything ends where it began, so it can go round for ever ----------------------------------------------------

if FILM:
    # Ripples: the noise is walked through in a circle, in the two directions that the flat water does not use.
    waves = [node for node in ripples.nodes if node.bl_idname == "ShaderNodeTexNoise"]
    place = ripples.node("Mapping", {"Vector": ripples.node("TexCoord").outputs["Object"]})
    for wave in waves:
        wave.noise_dimensions = "4D"
        ripples.made.node_tree.links.new(place.outputs[0], wave.inputs["Vector"])

    # Two drops from the roof, each with rings that run out and fade.
    def count(how, a, b=0.0, c=0.0):
        return ripples.node("Math", {0: a, 1: b, 2: c}, operation=how).outputs[0]

    drops = []
    for x, y, begins in ((-0.35, -2.05, 0.04), (0.75, -2.5, 0.46)):
        position = ripples.node("NewGeometry").outputs["Position"]
        away = ripples.node("VectorMath", {0: position, 1: (x, y, WATER)}, operation="DISTANCE").outputs["Value"]
        front, height = ripples.node("Value"), ripples.node("Value")
        behind = count("SUBTRACT", away, front.outputs[0])
        rings = count("MULTIPLY", count("SINE", count("MULTIPLY", behind, 58)), count("EXPONENT", count("MULTIPLY", count("POWER", count("ABSOLUTE", behind), 2), -55)))
        drops.append((begins, front.outputs[0], height.outputs[0], count("MULTIPLY", rings, height.outputs[0])))
    calm = ripples.surface.inputs["Normal"].links[0].from_socket
    ripples.bump(count("ADD", drops[0][3], drops[1][3]), 1, 0.009, calm)

    ripples.surface.inputs["Base Color"].default_value = (0.3, 0.44, 0.47, 1)  # darker water is a better mirror
    camera.data.lens = 34
    strength = candle.data.energy
    for frame in range(FRAMES + 2):
        turn = 2 * math.pi * frame / FRAMES
        up = ((1 - math.cos(turn)) / 2) ** 1.4  # it stays longer below than above
        look((0.1 + 1.15 * math.sin(turn), -4.8 - 0.35 * up, -0.585 + 0.95 * up), (0.42, 0, -0.29 + 0.05 * up))
        camera.keyframe_insert("location", frame=frame)
        camera.keyframe_insert("rotation_euler", frame=frame)
        camera.data.dof.keyframe_insert("focus_distance", frame=frame)
        place.inputs["Location"].default_value[2] = 0.5 * math.sin(turn)
        place.inputs["Location"].keyframe_insert("default_value", frame=frame)
        for wave in waves:
            wave.inputs["W"].default_value = 0.5 * math.cos(turn)
            wave.inputs["W"].keyframe_insert("default_value", frame=frame)
        for begins, front, height, _ in drops:
            since = (frame / FRAMES - begins) % 1 * FRAMES / RATE
            front.default_value, height.default_value = 0.42 * since, min(1, since * 8) * max(0, 1 - since / 4.2) ** 1.5
            front.keyframe_insert("default_value", frame=frame)
            height.keyframe_insert("default_value", frame=frame)
        candle.data.energy = strength * (1 + 0.1 * math.sin(5 * turn) + 0.07 * math.sin(11 * turn + 1) + 0.05 * math.sin(23 * turn + 2))
        candle.data.keyframe_insert("energy", frame=frame)

render, cycles = scene.render, scene.cycles
render.engine = "CYCLES"
settings = bpy.context.preferences.addons["cycles"].preferences
chips = [kind[0] for kind in settings.get_device_types(bpy.context) if kind[0] != "NONE"]
if chips:
    settings.compute_device_type, cycles.device = chips[0], "GPU"
    settings.get_devices()
    for one in settings.devices:
        one.use = one.type != "CPU"
cycles.samples, cycles.adaptive_threshold, cycles.use_denoising, cycles.denoiser = SAMPLES, 0.02, True, "OPENIMAGEDENOISE"
cycles.max_bounces = cycles.transmission_bounces = 10
cycles.volume_bounces, cycles.sample_clamp_indirect = 1, 6
cycles.caustics_reflective = cycles.caustics_refractive = False
scene.view_settings.view_transform, scene.view_settings.look, scene.view_settings.exposure = "AgX", "AgX - Medium High Contrast", 0.3
render.resolution_x, render.resolution_y = WIDTH, WIDTH * 9 // 16
render.image_settings.file_format = "JPEG" if OUT.lower().endswith((".jpg", ".jpeg")) else "PNG"
render.image_settings.quality = 92
render.filepath = os.path.join(OUT, "####") if FILM else OUT
if FILM:
    scene.frame_start, scene.frame_end, render.fps = 0, FRAMES - 1, RATE
    render.use_persistent_data = render.use_motion_blur = True
    render.motion_blur_shutter = 0.4
    cycles.max_bounces = cycles.transmission_bounces = 7  # looks the same here, and is a fifth faster
bpy.ops.render.render(animation=FILM, write_still=not FILM)
print("Rendered", OUT)
