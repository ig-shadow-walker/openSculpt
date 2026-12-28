# The library

```ts
import { Sculpt, convert } from 'opensculpt'
```

Everything the command line and the MCP server do is here. Calls on one sculpt run one after the other, also when you do not wait for them. What goes wrong is thrown, as an `Error` whose message says what to do about it.

## A sculpt

```ts
const sculpt = await Sculpt.open('chest') // the folder chest.sculpt, made when it is not there
const scratch = await Sculpt.open()       // one that is gone when it is closed
sculpt.close()
```

The folder holds a file for each version, the pictures it was given, and the views that were taken. When another program changes the same sculpt, the next call here takes that over first.

### Changing it

```ts
const { failed, unbuilt, said, state } = await sculpt.run(
  [
    { do: 'part_append', with: { type: 'roundedbox', name: 'Crate', at_origin: true, rings: 1, count: 2, amount: 0.05 } },
    { do: 'deform_size', part: 'Crate', with: { x: 1, y: 0.8, z: 1 } },
  ],
  { label: 'A crate' },
)
```

`run` takes steps: a tool, the part it works on, its settings. All of them are one version, or none when one fails.

| In the answer | What it is |
| --- | --- |
| `failed` | `{ step, do, why }` when a step failed. Then nothing was kept. |
| `unbuilt` | What a `build` step could not build. The other steps stand. |
| `said` | What tools answered, where that is worth reading. |
| `state` | What there is now, in a line or two. |
| `compared`, `picture` | With `compare` and `look` in the second argument. |

`build` is a step as well. Its script is explained in [build.md](../skills/opensculpt/references/build.md), and the tools most used in [tools.md](../skills/opensculpt/references/tools.md). For all others:

```ts
sculpt.findTool({ search: 'hair strands' })
sculpt.findTool({ names: ['stroke'] }) // with every setting
```

`undo(steps)` and `redo(steps)` return the versions they went over. The last 30 are kept.

### Seeing it

```ts
await sculpt.describe()                              // the parts, with sizes and places
const picture = await sculpt.look({ views: ['front', 'three_quarter'], size: 512 })
sculpt.engine.write(picture, 'look.jpg')             // or .png
```

Views are `front`, `back`, `left`, `right`, `top`, `bottom`, `three_quarter` and `three_quarter_back`. `focus` with `radius` looks closely at one place; `wire`, `clay` and `marks` show edges, form alone, and masks. A `Picture` is `{ width, height, data }`, four bytes a pixel.

### Pictures to work after

```ts
const { number, text } = await sculpt.addPicture('reference.png') // outline, colours and depth, in numbers
const { match, text: how } = await sculpt.compare({ picture: number, yaw: 0, fit: true })
await sculpt.buildFromPictures({ name: 'Bust', symmetric: true, pictures: [{ picture: 1, side: 'front' }, { picture: 2, side: 'facing_left' }] })
```

PNG and JPEG are read. `yaw` is where the picture was taken from: 0 the front, 90 from +X, 180 behind.

### Painting from a picture

```ts
const { path, view } = await sculpt.viewToPaint('front')
// have something paint over the file at `path`, without moving anything in it
await sculpt.paint({ view, path: 'painted.png', texture: 2048 })
```

For more sides, go on with `under: true`, which only fills what earlier pictures left, and `last: true` on the last.

### Files

```ts
await sculpt.import('robot.glb')                      // in place of everything
await sculpt.import('hat.glb', { beside: true })      // as parts beside it
await sculpt.merge([{ name: 'Body', parts: ['Base', 'Bands'] }])
await sculpt.export('chest.glb')                      // an object for each part
await sculpt.export('chest.stl', { mode: 'fuse' })    // one closed surface
await sculpt.export('lid.fbx', { part: 'Lid' })
```

It writes glb, fbx, obj, stl, ply, usda and usdz; and `sfproj`, with everything in it.

## Model files, without a sculpt

```ts
await convert('scan.glb', 'clean.glb', { job: 'retopologize', polygons: 8000 })
await convert('scan.glb', 'unwrapped.glb', { job: 'unwrap' })
await convert('scan.glb', 'closed.glb', { job: 'watertight' })
```

## For tools of your own

`TOOLS` is the list the MCP server offers, each with its name, description and JSON schema, and `runTool(session, name, input)` runs one and answers with text and pictures. With these two you can give the tools to any model you call yourself:

```ts
import { Session, TOOLS, runTool } from 'opensculpt'

const session = new Session('chest')
const { text, picture, failed } = await runTool(session, 'sculpt', { steps: [{ do: 'part_append', with: { type: 'sphere' } }] })
```

`serve()` is the MCP server on standard input and output, and `Engine` is [the engine itself](engine.md).
