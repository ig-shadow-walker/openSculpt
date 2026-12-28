# The treasure cave

![An open treasure chest full of gold coins in a sea cave, with a crown, a goblet and a string of pearls on them, coins spilling into a shallow pool, and a lit lantern on a rock](../../docs/images/treasure.jpg)

The chest, the coins, the crown, the goblet, the ring, the gems, the lantern, the rocks, the sand and the cave were made by openSculpt. The pictures on them were made by Nano Banana, through [Zetta 3D](https://zetta3d.ai). Blender dropped the coins and rendered it with Cycles: the light, the water, the haze, and the surfaces of gold, glass and wet stone are in [`scene.py`](scene.py), and so are the pearls and the flame, which are plain spheres.

```bash
node examples/treasure/make.ts     # the shapes, as GLB files in build/treasure: about half a minute
blender -b --factory-startup -P examples/treasure/drop.py -- build/treasure
blender -b --factory-startup -P examples/treasure/scene.py -- build/treasure treasure.png 2560 500
```

Without the last two numbers it makes a small, quick picture. With a folder in place of `treasure.png` it makes the film at the top of the README, one picture for each of its 240 frames, which takes much longer:

```bash
blender -b --factory-startup -P examples/treasure/scene.py -- build/treasure build/film 1280 72
ffmpeg -framerate 30 -i build/film/%04d.png -pix_fmt yuv420p -crf 16 build/film.mp4
```

The film ends where it begins, so it can go round for ever: the camera's path is a loop, the ripples walk in a circle through noise, and the rings of each drop have faded before the next one falls.

## How it was made

![The chest without colour, the same chest painted, the picture the coin was struck from, and the coin](../../docs/images/treasure-steps.jpg)

**The chest** is four scripts that share their sizes ([`chest/`](chest)): planks, iron, lock and lid, in 37,000 triangles. It was measured from six pictures of a chest, seen from the front, back, sides, top and bottom, until its edges lay on theirs. So the same pictures could be laid onto it as paint, one texture for each part. The usual way is the other way round: `view_to_paint` saves views of your model, any picture tool paints over them, and `paint` lays them back.

**The coins** are a plain blank with a picture pressed into both faces: light is high, dark is low. A cut with a clean ring makes the rim round again. One coin has 50,000 triangles.

**The rocks** are balls with 34 pieces chipped off, then waves, ridges and the relief of the rock picture, at more than a million triangles, made lighter at the end. **The cave** is a block of stone with six such hollows taken out of it.

**Crown, goblet, ring and gems** are one script, [`treasure.js`](treasure.js). **The lantern** is [the one next door](../lantern/parts.js).

## The pictures

[`pictures/`](pictures) has the ones that were used. `front` to `bottom` are the six of the chest, with the paint drawn out over the background, so that no grey gets on its edges. The others were asked for as flat textures: "seamless, seen straight from above, even light, no shadows". `coin-relief` was asked for as a height map.
