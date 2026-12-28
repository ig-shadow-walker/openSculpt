"""Blender's half of the benchmark, run by run.ts:
blender -b --factory-startup --python bench/blender.py -- <job> <rounds> <folder>
Each job uses the tool Blender's own manual gives for it, set to the same size of result as the other half."""
import json
import math
import os
import sys
import time

try:
    import resource
except ImportError:
    resource = None

import bpy
from bpy_extras.view3d_utils import location_3d_to_region_2d
from mathutils import Matrix, Quaternion, Vector

job, rounds, folder = sys.argv[sys.argv.index("--") + 1 :][:3]


def at(name):
    return os.path.join(folder, name)


def load(name):
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete()
    bpy.ops.outliner.orphans_purge(do_recursive=True)
    bpy.ops.wm.obj_import(filepath=at(name), forward_axis="Y", up_axis="Z")
    return use(bpy.context.selected_objects[0])


def use(thing):
    bpy.ops.object.select_all(action="DESELECT")
    thing.select_set(True)
    bpy.context.view_layer.objects.active = thing
    return thing


def modifier(kind, **settings):
    made = bpy.context.object.modifiers.new("Job", kind)
    for name, value in settings.items():
        setattr(made, name, value)
    bpy.ops.object.modifier_apply(modifier=made.name)


# ---- brush strokes ----------------------------------------------------------------------------------------------------------


def view():
    window = bpy.context.window_manager.windows[0]
    area = next(one for one in window.screen.areas if one.type == "VIEW_3D")
    return window, area, next(one for one in area.regions if one.type == "WINDOW")


def sculpting():
    load("sphere.obj")
    region_3d = view()[1].spaces.active.region_3d
    region_3d.view_perspective, region_3d.view_rotation = "ORTHO", Quaternion((1, 0, 0, 0))
    bpy.ops.object.mode_set(mode="SCULPT")
    essentials = "brushes/essentials_brushes-mesh_sculpt.blend/Brush/Draw"
    bpy.ops.brush.asset_activate(asset_library_type="ESSENTIALS", relative_asset_identifier=essentials)
    sculpt = bpy.context.tool_settings.sculpt
    sculpt.unified_paint_settings.use_unified_size = False
    sculpt.brush.strength, sculpt.brush.use_locked_size = 0.5, "SCENE"
    sculpt.brush.unprojected_size = 0.16  # across; the other half gives the radius
    # Without a window there is no undo history until something is put in it, and strokes need one.
    bpy.ops.ed.undo_push(message="Start")
    stroke(-0.8)


def stroke(y):
    window, area, region = view()
    dabs = []
    for step in range(101):
        x = -0.4 + step * 0.008
        place = Vector((x, y, math.sqrt(max(0, 1 - x * x - y * y))))
        mouse = location_3d_to_region_2d(region, area.spaces.active.region_3d, place)
        dabs.append(dict(name="", location=place, mouse=mouse, mouse_event=mouse, pressure=1, size=50, is_start=step == 0, time=step * 0.01, x_tilt=0, y_tilt=0))
    start = time.perf_counter()
    with bpy.context.temp_override(window=window, area=area, region=region):
        bpy.ops.sculpt.brush_stroke(stroke=dabs)
    return time.perf_counter() - start


# ---- the other jobs ---------------------------------------------------------------------------------------------------------


def two():
    load("two.obj")
    use(bpy.data.objects["A"])


def cut(solver):
    modifier("BOOLEAN", operation="DIFFERENCE", solver=solver, object=bpy.data.objects["B"])


def voxel():
    mesh = bpy.context.object.data
    mesh.remesh_voxel_size = max(bpy.context.object.dimensions) / 400
    mesh.remesh_voxel_adaptivity = 0
    bpy.ops.object.voxel_remesh()


def unwrap():
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(island_margin=4 / 2048)
    bpy.ops.object.mode_set(mode="OBJECT")


def studio(engine):
    model = load("scan.obj")
    for polygon in model.data.polygons:
        polygon.use_smooth = True
    scene = bpy.context.scene
    middle = sum((Vector(corner) for corner in model.bound_box), Vector()) / 8
    camera = bpy.data.objects.new("Camera", bpy.data.cameras.new("Camera"))
    camera.location = middle + Vector((0, 0, max(model.dimensions) * 2.2))
    lamp = bpy.data.objects.new("Sun", bpy.data.lights.new("Sun", "SUN"))
    lamp.rotation_euler, lamp.data.energy = (-0.6, 0.5, 0), 3
    camera.data.clip_end = 10000
    for one in (camera, lamp):
        scene.collection.objects.link(one)
    scene.camera = camera
    scene.render.engine = engine
    scene.render.resolution_x = scene.render.resolution_y = 1024
    scene.render.filepath = at(f"picture.{engine.lower()}.png")


def carve():
    # The same ball and the same 34 cuts as boulder.ts.
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete()
    bpy.ops.mesh.primitive_uv_sphere_add(segments=48, ring_count=24, radius=1, scale=(1.25, 0.95, 1.05))
    bpy.ops.object.transform_apply()
    rock = bpy.context.object
    for i in range(34):
        far = (0.66 if i < 12 else 0.88) + (i * 37 % 17) / 100
        x, y = math.radians(i * 137.5 % 360), math.radians(i * 73.3 % 360)
        bpy.ops.mesh.primitive_cube_add(size=4)
        knife = bpy.context.object
        knife.matrix_world = Matrix.Rotation(y, 4, "Y") @ Matrix.Rotation(x, 4, "X") @ Matrix.Translation((0, 2 + far, 0))
        made = rock.modifiers.new("Cut", "BOOLEAN")
        made.operation, made.solver, made.object = "DIFFERENCE", "MANIFOLD", knife
    use(rock)
    bpy.ops.object.convert(target="MESH")
    voxel()


def asset(device="CPU"):
    high = bpy.context.object
    bpy.ops.object.duplicate()
    low = use(bpy.context.object)
    triangles = sum(polygon.loop_total - 2 for polygon in high.data.polygons)
    modifier("DECIMATE", ratio=20_000 / triangles, use_collapse_triangulate=True)
    unwrap()
    for thing in (high, low):
        thing.data.polygons.foreach_set("use_smooth", [True] * len(thing.data.polygons))
    picture = bpy.data.images.new("Normal", 2048, 2048)
    material = bpy.data.materials.new("Low")
    material.use_nodes = True
    node = material.node_tree.nodes.new("ShaderNodeTexImage")
    node.image = picture
    material.node_tree.nodes.active = node
    low.data.materials.clear()
    low.data.materials.append(material)
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.samples, scene.cycles.device = 4, device  # as many rays for each pixel as the other half
    if device == "GPU":
        settings = bpy.context.preferences.addons["cycles"].preferences
        settings.compute_device_type = next(kind[0] for kind in settings.get_device_types(bpy.context) if kind[0] != "NONE")
        settings.get_devices()
        for one in settings.devices:
            one.use = one.type != "CPU"
    high.select_set(True)
    bpy.ops.object.bake(type="NORMAL", use_selected_to_active=True, cage_extrusion=0.04, max_ray_distance=0.1, margin=8)
    picture.filepath_raw, picture.file_format = at("asset.blender_normal.png"), "PNG"
    picture.save()
    high.select_set(False)


def ball():
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete()
    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=5)
    bpy.ops.export_scene.gltf(filepath=at("start.blender.glb"))


JOBS = {
    "start": (lambda _: 0, lambda _: ball()),
    "stroke": (lambda round: round == 0 and sculpting(), lambda round: stroke(-0.5 + round * 0.25)),
    "subdivide": (lambda _: load("cage.obj"), lambda _: modifier("SUBSURF", levels=4)),
    "voxel": (lambda _: load("scan.obj"), lambda _: voxel()),
    "decimate": (lambda _: load("dense.obj"), lambda _: modifier("DECIMATE", ratio=50_000 / 1_000_000, use_collapse_triangulate=True)),
    "boolean": (lambda _: two(), lambda _: cut("MANIFOLD")),
    "boolean-exact": (lambda _: two(), lambda _: cut("EXACT")),
    "quads": (lambda _: load("scan.obj"), lambda _: bpy.ops.object.quadriflow_remesh(target_faces=5000)),
    "unwrap": (lambda _: load("light.obj"), lambda _: unwrap()),
    "carve": (lambda _: 0, lambda _: carve()),
    "asset": (lambda _: load("boulder.obj"), lambda _: asset()),
    "asset-gpu": (lambda _: load("boulder.obj"), lambda _: asset("GPU")),
    "picture": (lambda round: round == 0 and studio("BLENDER_WORKBENCH"), lambda _: bpy.ops.render.render()),
    "picture-eevee": (lambda round: round == 0 and studio("BLENDER_EEVEE"), lambda _: bpy.ops.render.render()),
}

ready, run = JOBS[job]
times = []
for number in range(int(rounds)):
    ready(number)
    start = time.perf_counter()
    took = run(number)
    times.append((took if isinstance(took, float) else time.perf_counter() - start) * 1000)

if job.startswith("picture"):
    bpy.ops.render.render(write_still=True)
elif job != "start":
    if bpy.context.object.mode != "OBJECT":
        bpy.ops.object.mode_set(mode="OBJECT")
    use(bpy.context.object)
    bpy.ops.wm.obj_export(filepath=at(f"{job}.blender.obj"), forward_axis="Y", up_axis="Z", export_selected_objects=True, export_materials=False)
if resource:
    # The most memory it had in use, in MB. macOS counts in bytes, Linux in kilobytes; Windows does not say.
    print("MEMORY", resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / (1024 * 1024 if sys.platform == "darwin" else 1024))
print("RESULT " + json.dumps(times), flush=True)
