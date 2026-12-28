# The engine's tools

These are the ones most sculpts are made of (`!` = must be given). `find_tool` has several hundred more: cloth and clothes, hair, poses, layers, paint layers, materials, UVs, curves, lights. Look there before saying something cannot be done, and for a setting you are not sure of.

**Start** (these take the place of the whole scene, so only as the first step of a call)
- `new_sphere` subdivisions(0-8)
- `new_starter_mesh` name!(human-head, bust, full-body, human-male, hand, foot, ear, eye, stylised-head, creature-head, torso, rounded-box, cylinder, capsule, ring) levels
- `new_parametric_head` feminine(-1..1) preset seed

Ready meshes are in centimetres and stand on the floor.

**Add a part**
- `build` code! shared name color: see build.md
- `part_append` type!(sphere cube cylinder cone torus capsule pipe quadsphere roundedbox roundedcylinder taperedbox dome bowl egg prism star gear arch stairs coil link) name at_origin=true size axis(x y z) radius radius2 height segments rings caps count amount low_poly (see finish.md for light settings), then `deform_size` x y z for its exact size and `transform` to place it
- `tube_new` points! radius name symmetry profile(round square ribbon rope braid) taper_start taper_end straight caps: horns, limbs, cables, handles. A radius may follow each point.
- `blockout` spheres!("x,y,z,r,parent | …", parent = index of the ball it grows from, -1 for the first) symmetry name resolution: one skin over a chain of balls, for bodies and creatures. It leaves two parts, the balls (name) and the skin ("name Mesh"): sculpt the skin, and delete the balls once the proportions are right.

**From a picture file**
- `image_inflate` path! thickness(0.1-3): a rounded body from the outline of a thing
- `image_relief` path! depth: a flat relief (logos, coins)

Each takes the place of the active part's shape, so `part_append` a part for it first.

**Place**: `transform` translate rotate(degrees) scale pivot(center, origin or x,y,z) · `part_duplicate` · `part_mirror_copy` axis · `part_array` rule(radial linear) count axis radius(radial: how far out) offset(linear: x,y,z from one to the next) · `drop_to_floor` all · `center_on_origin` all

**Parts**: `part_select` · `part_rename` to! · `part_delete` · `part_visibility` visible

**Shape**: `deform_size` x y z · `deform_taper` amount axes · `deform_bend` amount axes direction(degrees about the axis) · `deform_twist` amount axes · `deform_flatten` amount axes · `deform_smooth` amount

**Sculpt**
- `stroke` points! brush(Standard Clay ClayBlock Crease SharpCrease Inflate Flatten Trim Pinch Smooth Move) radius strength(0-1) invert symmetry view(direction the path is pressed along, default 0,0,-1 = onto the front). The first point must be over the part.
- `insert_primitive` type! x! y! z! nx ny nz size symmetry: a piece set into the surface (eyes, knobs, rivets)

**Cut**: `boolean_parts` op!(union subtract intersect) a! b! blend · `cut` points! shape(line lasso rect polyline) mode(away in add clip split) depth view, as "x y x y …"

**Edges and faces**, on a light part, all in one call
- `poly_mode` element(faces edges points; faces at first)
- `poly_select` op!(all none invert rect) x0 y0 x1 y1 view: what faces that side. It answers how many it picked.
- `poly_op` op!, on what is picked: bevel width(share of the part's size, 0.02) segments(3 = round, 1 = flat) · extrude distance(-0.5..0.5, below 0 = into the part) · inset thickness(0-1)

`poly_select` op=all, then bevel, rounds every sharp edge of a part, also after a cut or a boolean; do it before `decimate`, never after. A window or a panel: rect, inset, extrude below 0.

**Surface**: `noise_apply` type(Bumps Ridges Cells; Alpha with alpha=path of a picture) scale strength detail · `detail_pass` kind!(pores skin wrinkles scales scars) center radius density size strength direction symmetry · `extract` thickness(part of its size, 0.015) accept=true, from a mask: a shell such as clothing · `panel_strips` depth gap bevel, from a mask: a raised or sunk panel

**Mask** (protects what is masked): `mask_rect` x0 y0 x1 y1 view · `mask_lasso` points! view · `mask_by_facing` x! y! z! angle · `mask_by_cavity` · `mask_invert` · `mask_blur` · `mask_clear`, when you are done

**Mesh**: `remesh` resolution(200 for forms, 300-500 for detail; joins overlapping pieces of a part into one skin) · `subdivide` levels · `decimate` tolerance(0.0005 hard edges, 0.001 round forms: as light as the shape allows), or triangles for an exact number · `retopologize` polygons(8000) quads=true all keep_original: a clean, light mesh for games · `mirror_and_weld` axis side. Fine detail needs a fine mesh while you sculpt it: remesh or subdivide that part first, and lighten it when it stands.

**Colour**: `paint_fill` color area(unmasked masked all) strength · `paint_gradient` x0 y0 x1 y1 color to view · `paint_from_cavity` color strength: dirt in the creases

**Read**: `measure` part compare from to · `mesh_check`
