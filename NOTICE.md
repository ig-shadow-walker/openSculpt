# Notice

openSculpt is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License, or (at your option) any later version. It comes without any warranty. See [LICENSE](LICENSE).

## What comes from SculptForge

`engine/` contains a modified version of part of **SculptForge** (https://github.com/islandmed/SculptForge), Copyright the SculptForge contributors, licensed under GPL-3.0-or-later. The compiled form of it is in `wasm/`; its complete source is in `engine/`, with the script that builds it.

openSculpt is not SculptForge, is not made or endorsed by its contributors, and does not use its name or logo as its own. SculptForge carries an additional permission, the "SculptForge Scripting Exception". It is about SculptForge's own interfaces and is not extended to openSculpt.

Changed in 2026:

- Only the sculpting core (`src/core`) and the file formats (`src/io`) were taken. The application, its interface, rendering by the graphics card, networking, the plugin host, and the Python module are left out, and so are about 90 files of the core that only served them.
- `engine/src/headless` is new: a JSON interface to one scene, a renderer that runs on the processor, painting from pictures, merging and cleaning of parts, and jobs on model files.
- It is built with Emscripten into one module for Node. Starter meshes and other data are read from files when they are wanted, instead of being inside the program.
- In the files that were taken, these were changed: `Commands.cpp` (a command that only made sense in the application is gone), `DataDir.cpp` (the user's folder is `~/.opensculpt`), `Face.cpp`, `GnmHead.cpp`, `StarterMeshes.cpp` and `EnvironmentMath.cpp` (data read from files), `MergeParts.cpp`, `MicroStore.cpp`, `Parallel.h`, `Parts.cpp`, `Undo.h` in `src/core`, and `GltfIO.cpp` in `src/io`.

## What is new here

Everything outside `engine/` and the licence files: the library, the command line, the MCP server, the skill, the build scripts' kit, and the tests.

The work of others in both is listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
