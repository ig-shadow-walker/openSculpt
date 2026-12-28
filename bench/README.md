# openSculpt next to Blender

The same jobs on the same files, in both programs, without a window. Blender is the measure here because everybody knows it and because it is very good. It also does far more than openSculpt does; this compares only what both can do from a script.

```bash
npm run bench                  # all of it, in about four minutes
npm run bench -- quads unwrap  # some of it
```

It needs [Blender](https://www.blender.org). Set `BLENDER` to its path if it is not found. The numbers below are in [`results.json`](results.json), which each run writes again. While it runs it takes 1 GB in the system's temporary folder; `KEEP=1` leaves the files there to look at.

## Time

Apple M4 Pro, Blender 5.2.2 LTS, Node 26.8. The middle one of three rounds. Opening and saving the files is not counted, except in the first row, which is the whole life of the program. Bold is better by more than a fifth: between runs these move by up to that much.

| Job | openSculpt | Blender | With, in Blender |
| --- | ---: | ---: | --- |
| Start, make a ball, save it as GLB, quit | **162 ms** | 568 ms | |
| Cut one ball out of another, 500,000 triangles each | **96 ms** | 272 ms | Boolean, Manifold (Exact: 2.0 s) |
| One brush stroke of 100 dabs, 1 million triangles | 11 ms | 13 ms | Draw brush |
| Carve a boulder: 34 cuts, then a voxel remesh | 810 ms | 920 ms | Boolean, Manifold, and Voxel Remesh |
| 400,000 triangles to 5,000 quads | 2.9 s | 3.1 s | QuadriFlow |
| 1 million triangles to 50,000 | 5.6 s | **4.4 s** | Decimate |
| That boulder, 1 million triangles, to a game asset | 9.4 s | **5.8 s** | Decimate, Smart UV Project, Cycles bake on the processor (graphics chip: 6.3 s) |
| A picture of 1024 pixels, 400,000 triangles | 41 ms | **23 ms** | Workbench (EEVEE: 303 ms) |
| Voxel remesh, 400 cells long | 509 ms | **266 ms** | Voxel Remesh |
| Subdivide 4 times, to 3.4 million quads | 466 ms | **78 ms** | Subdivision Surface |
| Unwrap 20,000 triangles | 1.6 s | **22 ms** | Smart UV Project |

The boulder is made in both by the same recipe, which is how the rocks of [the treasure cave](../examples/treasure/README.md) begin: a ball, 34 pieces cut off it, and a voxel remesh. For the game asset, both take it with waves and ridges sculpted on, at 1 million triangles, and make 20,000 triangles of it, with UVs and a normal map of 2048 pixels.

Blender is a native program; openSculpt is WebAssembly, so that nobody has to compile or install anything. That costs it something on the jobs that are plain counting, such as subdividing. It wins where a job is short, because it starts in a fraction of the time, and an agent starts it again for each command.

## Memory

The most the whole program had in use at any time, with the model opened and the result saved.

| Job | openSculpt | Blender |
| --- | ---: | ---: |
| That boulder, 1 million triangles, to a game asset | **1,104 MB** | 2,252 MB |
| Cut one ball out of another, 500,000 triangles each | **542 MB** | 1,077 MB |
| 1 million triangles to 50,000 | **853 MB** | 1,325 MB |
| 400,000 triangles to 5,000 quads | **767 MB** | 945 MB |
| A picture of 1024 pixels, 400,000 triangles | **447 MB** | 546 MB |
| One brush stroke of 100 dabs, 1 million triangles | 479 MB | 475 MB |
| Subdivide 4 times, to 3.4 million quads | 1,405 MB | 1,208 MB |
| Start, make a ball, save it as GLB, quit | 306 MB | **249 MB** |
| Voxel remesh, 400 cells long | 981 MB | **586 MB** |
| Unwrap 20,000 triangles | 512 MB | **253 MB** |
| Carve a boulder: 34 cuts, then a voxel remesh | 1,363 MB | **628 MB** |

Before there is any model, openSculpt takes 270 MB, of which Node is 50. It is the lighter one for cutting, decimating, retopology and baking. Blender is much the lighter one for voxels and for unwrapping.

## Size

| | openSculpt | Blender |
| --- | ---: | ---: |
| On disk | **57 MB** | 935 MB |
| With Node, where that is not there yet | **351 MB** | 935 MB |
| To download | 35 MB | |

openSculpt needs Node, which is 294 MB here and which most who write code have already. It needs no other package.

## Quality

Blender measured both results against the model they were made from ([`measure.py`](measure.py)). Distances are in percent of the model's height, over 80,000 points, both ways.

![A scanned head, and the quad meshes openSculpt and Blender's QuadriFlow make of it](../docs/images/retopology.gif)

| 400,000 triangles to quads | openSculpt | Blender QuadriFlow |
| --- | ---: | ---: |
| Quads, of 5,000 asked | **4,961** | 4,615 |
| Points where the flow of edges breaks | **63** | 84 |
| Badly bent quads (a corner more than 60° off) | **0** | 7 |
| Corners, on average off square | **5.5°** | 6.3° |
| Distance from the scan | **0.047 %** | 0.055 % |

The numbers are not all there is to it. On this head, openSculpt keeps more of the lips and nose, and Blender's lines run straighter over the forehead. Neither was told to be symmetrical; both can be.

| 20,000 triangles unwrapped | openSculpt | Blender Smart UV Project |
| --- | ---: | ---: |
| Pieces | **103** | 422 |
| Stretch (1 is none) | **1.03** | 1.14 |
| Of the texture used | 55 % | 52 % |
| Lying on top of each other | **0 %** | 0.15 % |

That is what the second and a half goes into: a quarter of the seams, and less stretch.

| | openSculpt | Blender |
| --- | ---: | ---: |
| 1 million triangles to 50,000: distance | 0.010 % | **0.007 %** |
| Voxel remesh: distance | 0.005 % | **0.002 %** |
| That boulder, to 20,000 triangles: distance | 0.038 % | **0.024 %** |
| One ball out of another: volume left | 2.524594 | 2.524594 |

After every job both surfaces are closed, but for the boulder at 20,000 triangles: 1 edge in openSculpt's does not join exactly two triangles, and 3 in Blender's.

## How it is kept fair

- Both get the same OBJ files, made by [`inputs.ts`](inputs.ts), and are set to the same size of result: the same number of triangles, the same voxels, the same brush over the same path. The stroke moves 19,406 points in one and 19,944 in the other.
- Blender runs with factory settings, on all cores, and with the faster of its Boolean solvers, because here that one is right too.
- Both bake with 4 rays for each pixel.
- For the times, jobs run one at a time, each in a new process, on a computer that does nothing else. Memory is read from the system in runs of its own, one round each. The first stroke and the first picture also prepare the mesh, in both, and are not what the middle round shows.
- What is not alike: openSculpt keeps the lower levels when it subdivides, and its picture is drawn by the processor, while Blender uses the graphics chip.

If you know a better way to do one of these in Blender, [`blender.py`](blender.py) is short, and a change is welcome.

One thing we found on the way, for anybody who scripts Blender: brush strokes do work there without a window, but only after something is put in the undo history (`bpy.ops.ed.undo_push()`). Without that, 5.2.2 crashes.

*openSculpt has no connection with the Blender project. Blender is a trademark of the Blender Foundation.*
