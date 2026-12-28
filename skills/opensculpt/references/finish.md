# Finishing

## Keep it light

As few triangles as the model can have without looking any different. Quality comes first, so never flatten a curve or lose a detail that is seen; but triangles nobody sees are a fault. About right, for the whole model:

| | Triangles |
| --- | --- |
| A simple prop | up to 10,000 |
| A prop of many pieces (a chest, a lantern, a weapon) | up to 40,000 |
| A creature, a character, a bust | up to 100,000 |

- What `build` makes is light. `part_append` makes dense shapes unless you give the settings, so always give them: roundedbox rings=1 count=2 amount=0.05 for every box (a plain cube of 12 triangles shades wrongly along its edges) · roundedcylinder segments=32 rings=1 caps=1 count=2 amount=0.05 · sphere segments=3 · torus segments=40 rings=12 · capsule segments=24 rings=6 · cone or pipe segments=32 rings=1 · dome segments=24 rings=6 caps=1 · egg segments=24 rings=12 · bowl segments=32 rings=6 · taperedbox, prism, gear, arch rings=1. More segments only for a large round thing seen close.
- Small things that come in dozens (rivets, nails, studs, links) least of all: `around` or `row` in a script, or `part_append` dome or sphere with low_poly=true, then `part_array`. An `insert_primitive` is 1,280 triangles each time.
- A clean primitive needs no remesh and no subdivide. Those are for a part you are going to sculpt on, bend smoothly or join into one skin, and only that part.
- Lighten each part you remeshed, subdivided, cut, carved, or got from `blockout`, `build_from_pictures` or a ready mesh, once its shape is finished and BEFORE any colour or texture: `decimate` tolerance=0.0005 where it has flat faces and hard edges, 0.001 where it is round or soft. Afterwards its seams are fixed and little can be taken away. To sculpt it again: remesh, sculpt, lighten.
- On a light part `paint_fill` holds one plain colour. For shading, dirt or a pattern give the part a texture, never more triangles: `uv_auto`, then `texture_create` size=1024 (2048 only for the largest part), then paint. One fill layer for a material, not several on top of each other.
- Results tell you the triangles. Look at them before you finish, and lighten what is heavier than it looks, in the same call as your other steps.
- A model the user brought keeps its triangles, unless they ask for a lighter one.

## Merge

Many small parts are good to sculpt with and a nuisance to use: in a game or a scene people want the few parts a person would name.

- With more than three parts, offer it when you finish; when the user asks for it, do it at once.
- By piece: each thing with all that sits on it (Lid with its bands, rivets and hinge halves; Base with its feet and handles). By material, when it has clearly different ones: Wood, Metal, Leather. Two to six bigger parts is about right.
- What moves by itself stays a part of its own (a lid, a door, a wheel, a drawer, a trigger), and so does glass.
- `merge_parts` {groups: [{name, parts}]}, or `opensculpt merge Lid="Lid,Band 1,Band 2" Base="Base,Feet"`. The unwrap and the texture come with it. Finish shape and colour first; one undo brings the pieces back.

## Write the file

`export_model` {path}, `opensculpt export chest.glb`. The ending decides: glb for the web and most engines, fbx for Unity, Unreal and DCC tools, usdz for AR, stl for printing, obj, ply, usda. `mode`: parts (an object each, the default), merge (one object), fuse (one closed surface, for printing).

## Model files, without a sculpt

`convert_model` {job, from, to}, or on the command line:

```bash
opensculpt retopologize scan.glb clean.glb --polygons 8000   # quads; --triangles for triangles
opensculpt unwrap model.glb unwrapped.glb                    # new UVs, the textures moved along
opensculpt watertight model.glb closed.glb                   # holes closed, for printing
```
