# Pictures

## Working after a picture

Add it first (`add_picture`, `opensculpt picture ref.png`). It gets a number and is measured: with the thing made 2 units tall and its middle at 0,0, how wide it is at each height, how near each part is (9 nearest, 0 farthest), its colours. Take sizes, places and what lies before what from there, and open the picture yourself to see what it is. A plain background is needed for this.

The nearness is an estimate. Trust it for what stands out and what lies back (a nose, a belly, an arm before the body); not for how thick the whole thing is, and it takes what is low for nearer than it is. What you see and know goes first.

When someone asks for a new thing and has no picture, a picture that they agreed to first saves sculpting the wrong thing. Make one if you can (one object, three-quarter or front, plain light background), or describe what you will make.

## How to begin

- **One piece with soft or irregular form** (a character, a creature, a statue, a shoe, a plush, a rock): `build_from_pictures`. Then look at what came back beside the pictures, and sculpt on it: smooth and remesh what is lumpy or melted together, rebuild what is thin or was lost (fingers, horns, straps) as pieces of its own, sharpen the forms, and compare with every side by the yaw you were given.
- **A thing made of parts** (a barrel with bands, a car, a lamp): build every part cleanly. When its shape from the other sides is hard to tell, call `build_from_pictures` first with the name Guide, take sizes and places from it, and delete it when the parts stand.
- **Simple shapes and thin open things** (a box, a cup, a chair, a fence, a bicycle): never `build_from_pictures`. Go straight on with `build`.

`build_from_pictures` needs the front or the back, and one side (two when the thing is not symmetric). Say for each picture what can be seen in it: `facing_left` is a side view where the front of the thing points to the left edge. When sides are missing it answers with a prompt for each. If you have an image model, make them one after the other, each from all the pictures there are so far, and add them with `drawn`. Making pictures can cost the user money: ask first. Otherwise ask the user for the missing sides, or sculpt from what there is.

## Comparing

`compare` holds the model against a picture from the same side: `yaw` 0 is the front, 90 from +X, 180 behind; `pitch` above 0 looks from above. It names what is too wide, too narrow or missing, by place and size.

- What you sculpted: `fit: true` pulls every proportion into the picture's outline at once. Have every piece in first, down to ears and handles: it moves what is there and cannot add what is missing. Fit again after adding a piece.
- What you built with a script: no fit, it bends straight lines. Put its measures right in `shared` instead.
- `overlay` also returns the picture and the model side by side, with the outline drawn on the model.

## Painting from pictures

For a painted or realistic surface, when shape and lightness are finished:

1. `view_to_paint` {view: "front"} saves a clean picture of the model.
2. Have it painted over, by an image model or by hand: same outline, same camera, only the surface new, even light and no shadows. Ask the user first when that costs money.
3. `paint_from_picture` {view: "front", path} puts it on the model.
4. For all around: the same with back, left and right, each with `under`, so it only fills what the ones before left. Show the image model the sides that are done, so they agree. Give the final one `last` too.

Do not change the shape between 1 and 3. Models up to 300,000 triangles are painted into textures, so lighten first.
