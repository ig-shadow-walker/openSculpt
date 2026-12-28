# The engine

`Engine.open()` starts one, with a scene of its own. It takes requests as objects with an `op`, and has done everything when it answers. Every answer has `ok` and `message`. You need this only for what [the library](library.md) does not do.

```ts
import { Engine } from 'opensculpt'

const engine = await Engine.open()
engine.command('new_sphere')
engine.call({ op: 'view', side: 'front', size: 1024, path: 'sphere.png' })
engine.command('save_project', { path: 'sphere.sfproj' })
```

An engine takes about 130 MB of memory and a tenth of a second to start. It uses up to 12 of the computer's cores, and `call` keeps Node waiting until it is done.

| `op` | Settings | What it does |
| --- | --- | --- |
| `command` | `name`, `args` | One sculpting command. `catalog` lists them. |
| `catalog` | | All commands, with their settings and descriptions |
| `library` | | Names of brushes, starter meshes, materials, shapes and insert sets |
| `scene` | | Parts, triangles, what is painted, textured or unwrapped |
| `stats` | `id` | One part's polygons and size; without `id`, all together |
| `begin`, `end` | `undo` | What comes between them is one step of the engine's own undo. `end` with `undo: true` takes it back. |
| `view` | `side`, or `yaw` and `pitch`; `size`, `aspect`, `ortho`, `focus`, `radius`, `marks`, `clay`, `flat`, `wire`, `clear`, `path` | A picture. A `pitch` below 0 looks from above. With `path` it is written to a file, and `clear` keeps the background see-through. |
| `probe` | `points`, `view` | Where lines along `view` through these points meet the surface |
| `warp` | `cols`, `rows`, `x`, `y`, `centre`, `right`, `up`, `half` | Moves everything by a grid of shifts laid over a view |
| `project` | `path`, `camera`, `name`, `under`, `all`, `texture`; or `finish` | Colours the model from a picture, seen by the `camera` a `view` answered |
| `merge` | `groups` of `name` and `parts` (ids), `check` | Makes each group one part with one texture |
| `clean` | `quads`, `polygons`, `bake`, `part` | A retopologized copy beside the original |
| `keep` | `which`: copy, original or both | Which of those two stays |
| `save` | `path`, `mode`, `part`, `name` | Writes a model file |
| `job` | `job`, `path`, `to`, and the job's own | A model file in, a changed one out, without touching the scene |
| `picture` | `path`, `size`, `cut` | Reads a picture file |
| `write` | `pixels`, `width`, `height`, `path`, `quality` | Writes one |

`pixels` and `bytes` are places in the module's memory. `engine.pixels(reply)`, `engine.read(path)`, `engine.write(picture, path)` and `engine.jpeg(picture)` take care of those.
