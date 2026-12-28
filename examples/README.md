# Examples

Run these from this folder.

**Chest**: four parts from one script. Its sizes are in a file of their own: change `H` in `sizes.js`, build again, and lid, bands and lock follow.

```bash
opensculpt new chest
opensculpt build Chest chest/parts.js --shared chest/sizes.js -p chest --look front,three_quarter
opensculpt export chest.glb -p chest
```

**Treasure**: the cave at the top of the README, with everything in it: chest, coins, crown, goblet, gems, sand and rock. It has [a page of its own](treasure/README.md).

```bash
node treasure/make.ts
```

**Lantern, sword, chair, radio**: the same, with everything in one file.

```bash
opensculpt new radio
opensculpt build Radio radio/parts.js -p radio --look three_quarter
```

**Barrel**: made by Claude Code from one sentence. Three scripts that share their sizes, then a list of steps that ages it: stains, grime and rust, painted into a texture for each part.

```bash
opensculpt new barrel
opensculpt build Wood barrel/wood.js --shared barrel/sizes.js -p barrel
opensculpt build Hoops barrel/iron.js -p barrel
opensculpt build Tap barrel/tap.js -p barrel
opensculpt run barrel/age.json -p barrel --look front,three_quarter
```

**Dragon**: sculpted on a starter mesh, with a stroke for each form: eye sockets, brow, cheeks, lips, nostrils. It has 1.5 million triangles; `opensculpt export` it as it is, or lighten it first with `opensculpt do decimate --part Skull tolerance=0.001`.

```bash
opensculpt new dragon
opensculpt run dragon/steps.json -p dragon --look three_quarter,front
```

**Pumpkin**: sculpted too. A ball gets its ribs from one stroke that is repeated around it, then colour in the grooves, and a stem from a script.

```bash
opensculpt new pumpkin
opensculpt run pumpkin/steps.json -p pumpkin --look three_quarter,top
```
