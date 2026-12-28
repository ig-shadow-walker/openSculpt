# build: parts from a script

`build` makes parts from a short JavaScript: exact, light, closed, every edge with a small bevel that catches the light. Use it for whatever is hard and made: furniture, weapons, tools, machines, vehicles, buildings, containers, props, armour. Sculpt what is soft or grown: bodies, faces, cloth, hair, rock, bark. One model can have both; fit the soft parts first, then build the hard ones onto them.

Settings: `code` (must be given), `shared`, `name`, `color`.
- `code` returns shapes by name, one part each, or one shape for the part called `name`.
- `shared` holds the measures, colours and functions for this and every later script.

```js
// shared
const H = 1.1, R = 0.5, WOOD = "#8a5a33"
```
```js
// code
return {
  Seat: lathe([[0, H], [R, H], [R, H + 0.08], [0, H + 0.1]]).color(WOOD),
  Legs: around(loft([[0, rect(0.07, 0.07)], [H + 0.02, rect(0.1, 0.1)]]).turn(0, 0, 8).move(0.42, 0, 0), 3).color("#6f4526"),
}
```

## What there is

**Solids**, their middle at 0,0,0
`box(w, h, d)` · `cylinder(r, h, {top: radius})` · `cone(r, h)` · `sphere(r or [rx, ry, rz])` · `capsule(r, h)` · `ring(R, r)`, flat round Y · `dome(r, h)`, its flat side at y 0

**From outlines**, lists of `[x, y]`
- `lathe([[radius, y], …])`: turned round Y. For a wall, go up the outside and back down the inside.
- `extrude(outline, depth, {holes: [outline, …], top: size of the +Z face})`: drawn in XY, depth along Z.
- `loft([[y, outline], …], {smooth})`: from one outline to the next, `[x, z]` at each height. 0 for an outline is a point.

**Along a path**, `[[x, y, z], …]`
- `tube(path, r or [r, …], {closed, straight, round, twist})`
- `sweep(path, outline, {scale: [each point], closed, straight, round, twist})`: the outline's y stays up.
- A smooth line through the points; `straight` keeps the corners, `round` rounds the ends.

**Outlines and lists**
`rect(w, h, corner)` · `circle(r)` · `ellipse(rx, ry)` · `polygon(n, r)` · `star(n, R, r)` · `gear(teeth, r)` · `arc(r, from, to)` · `curve(points, n)` · `mirrored(right half, bottom to top)` · `range(n)` · `random(from, to)`

**Together**
`join(a, b, …)` · `cut(shape, tool, …)` · `around(shape, n)` about Y · `row(shape, n, dx, dy, dz)` centred

**On any shape**, done in the order you write them
`.move(x, y, z)` · `.turn(x, y, z)` in degrees · `.scale(…)` · `.mirror("x")`, itself and its image · `.color("#hex")`

Any solid takes `{bevel, sides}`. What it picks by itself is right for most.

## How to do it well

- Before you write, settle each part: what shows it, which of these makes it, what it meets and where. Then the whole thing in one call: a script for the pieces that make the outline first, one for the smaller things after it.
- Put the measures in `shared`, and place everything in the script by them, never with `transform` afterwards. After a compare or a look, send `build` with only a new `shared`: every part that changes with it is built again, and the others stay. What was sculpted or painted on a part that is built again is gone, so get the measures right before that.
- Think of the section, not only the outline: a blade is thick in the middle and thin at its edges, a leg tapers, a cup has a wall, a door a frame. The same thickness everywhere reads as cardboard. Openings go right through, with `holes`, a wall or `cut`; but a dark patch in a picture is not always a hole.
- Where two pieces meet, push one 0.02 to 0.05 into the other. You are told what hangs in the air.
- The detail makes it real, and is cheap here: planks with thin gaps, bands, rivets, handles, feet, trim. Write one and repeat it. Vary planks and stones a little, in colour and with `random`.
- Take the colours from the picture, several in one part where it has them.
- A mistake in a script costs only that build: the other steps stand, and you send that one again.
- Built parts need no `poly_op` bevel, remesh or decimate. For dents, cracks or carving on one: `remesh` it, sculpt, `decimate`.
- The script has no files, no network and no Node: only these names and plain JavaScript, and three seconds.
