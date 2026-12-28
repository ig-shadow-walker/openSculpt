# The engine

The sculpting core in C++20, built with Emscripten into one WebAssembly module for Node. It has no window, no graphics card and no network. It is a modified part of [SculptForge](https://github.com/islandmed/SculptForge); see [NOTICE.md](../NOTICE.md).

| Folder | What is in it |
| --- | --- |
| `src/core` | Meshes, parts, brushes, remeshing, cuts, UVs, textures, undo, and the list of commands |
| `src/io` | GLB, FBX, OBJ, STL, PLY and USD |
| `src/headless` | What openSculpt adds: requests in JSON, pictures without a graphics card, painting from pictures, merging, jobs on files |
| `assets` | Starter meshes, materials, insert sets, light |
| `third_party` | Vendored libraries, each with its licence |

You only need to build it when you change it. That takes [Emscripten](https://emscripten.org) 7 or newer (`emcmake` on your path), CMake 3.24 or newer, Ninja, and about a minute on a recent laptop:

```bash
npm run engine
```

It writes the module and the files beside it to `wasm/`. `emcmake` settings can follow after `--`, for example `npm run engine -- -DCMAKE_BUILD_TYPE=Debug`.

What to ask the engine for is in [docs/engine.md](../docs/engine.md). A new sculpting command is registered in one of the `*Commands.cpp` files with typed settings and a description; `find_tool`, the checks and the skill's tools all read it from there.
