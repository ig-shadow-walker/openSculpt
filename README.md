<div align="center">

# openSculpt

**Digital sculpting for AI agents.**<br>
A headless sculpting engine with a command line, an MCP server, a library, and a skill that teaches your agent to use it.

[![Licence: GPL 3.0 or later](https://img.shields.io/badge/licence-GPL_3.0--or--later-8a5cf6)](LICENSE)
[![Node 22+](https://img.shields.io/badge/Node-22+-333333?logo=nodedotjs)](#install)
[![Claude Code, Codex, Cursor](https://img.shields.io/badge/works_with-Claude_Code_%C2%B7_Codex_%C2%B7_Cursor-333333)](#teach-your-agent)

<a href="examples/treasure"><img src="docs/images/treasure.jpg" alt="An open treasure chest full of gold coins in a sea cave, with a crown, a goblet and a string of pearls on them, coins spilling into a shallow pool, and a lit lantern on a rock" width="900"></a>

*Built and used at [Zetta 3D](https://zetta3d.ai), and now open source.*

</div>

Ask your agent for a chest, a lantern or a bust, and it shapes a real mesh: it writes hard things as a short script, sculpts soft things with brushes, looks at its work, compares it with your picture, and hands you a GLB. Everything runs on your own computer, with no window, no account and no server.

**The chest, the coins, the crown, the goblet, the gems, the lantern, the rocks, the sand and the cave above were made with openSculpt.** Nano Banana made the pictures on them. The light, the water, the pearls and the render are Blender's. [How it was made](examples/treasure/README.md).

<div align="center">
<img src="docs/images/turntable.gif" alt="Six models turning: a wooden chest, a pumpkin, a red radio, a lantern, a sword and a chair" width="760">

*These are in [`examples/`](examples/README.md) too.*
</div>

<table>
<tr>
<td width="50%"><img src="docs/images/barrel.jpg" alt="An old wooden barrel with iron hoops, rivets and a brass tap, from the front, at an angle, from behind and from above"></td>
<td valign="top">

**From one sentence.** Claude Code had this skill and nothing else, and was asked:

> Sculpt an old wooden barrel with iron hoops and a tap with openSculpt, and export it as barrel.glb in this folder. Keep it light.

Three minutes later there was a GLB with three parts (wood, hoops, tap), each with its own texture, in 20,000 triangles. Its scripts are in [`examples/barrel`](examples/barrel).

</td>
</tr>
</table>

## See it work

**Sculpting.** A plain starter head becomes a dragon: fourteen brush strokes, scales, eyes and teeth from a script, and colour that settles in the grooves. All of it is [one file of steps](examples/dragon/steps.json), and runs in under a second.

<img src="docs/images/sculpting.gif" alt="A smooth creature head gets a brow, creases, scales, eyes, teeth and green skin, and turns around" width="720">

**Parts.** A model comes in the parts a person would name, each a closed object of its own: hide one, recolour it, animate it, or build it again.

<img src="docs/images/parts.gif" alt="A chest, a radio and a lantern come apart into their parts and go together again" width="840">

**Clean meshes.** A scan of 400,000 triangles becomes 5,000 even quads in three seconds. Next to it, what Blender's own tool makes of the same scan.

<img src="docs/images/retopology.gif" alt="A scanned head, the quad mesh openSculpt makes of it, and the one Blender's QuadriFlow makes" width="840">

**Ready for your renderer.** These are the examples as GLB files, opened in Blender and rendered with Cycles. The lights, the glow of the lantern and the room were added there.

<img src="docs/images/render.gif" alt="A barrel with a lit lantern on it, a chest, a sword, a pumpkin and a chair in a dim room, the camera moving slowly past" width="760">

## Install

You need [Node](https://nodejs.org) 22 or newer. Nothing has to be compiled: the engine is WebAssembly, and it is in this repository.

```bash
git clone https://github.com/ig-shadow-walker/openSculpt.git
cd openSculpt
npm install
npm link
opensculpt doctor
```

`npm install` builds the command line, `npm link` puts `opensculpt` on your path, and `doctor` tries every part of it once.

## Teach your agent

```bash
opensculpt setup
```

This gives the skill to the agents it finds on your computer. Then ask one of them: *"Sculpt a treasure chest with openSculpt and export it as a GLB."*

| Agent | Only this one | Where the skill goes |
| --- | --- | --- |
| Claude Code | `opensculpt setup claude` | `~/.claude/skills/opensculpt` |
| Codex | `opensculpt setup codex` | `~/.agents/skills/opensculpt` |
| Cursor | `opensculpt setup cursor` | `~/.agents/skills/opensculpt` |

With the skill, the agent uses the command line. Add `--mcp` to give it the MCP server as well, so it has the tools directly and sees the pictures without opening files. `--project` puts the skill in the folder you are in, for everybody who works there, and `--remove` takes the skill away again.

For any other agent that speaks MCP, the server is `opensculpt mcp`:

```json
{ "mcpServers": { "opensculpt": { "command": "opensculpt", "args": ["mcp"] } } }
```

## Use it yourself

```bash
opensculpt new chest
opensculpt build Chest examples/chest/parts.js --shared examples/chest/sizes.js --look front,three_quarter -o look.jpg
opensculpt do transform --part Lock translate=0,0.02,0
opensculpt undo
opensculpt merge Box=Base,Bands,Lock
opensculpt export chest.glb
```

A sculpt is a folder, here `chest.sculpt/`, with every version in it. So `undo` works tomorrow too, and a person and an agent can take turns. `opensculpt` alone lists all commands.

## What it can do

- **Parts from a script.** A few lines with `box`, `lathe`, `extrude`, `loft`, `tube`, `sweep`, `cut` and more give closed, bevelled, light parts. Sizes are kept apart from shapes, so one changed number builds everything again that hangs on it. Scripts run closed off, without files or network, and are stopped after three seconds.
- **Sculpting.** More than 300 engine tools: brushes with symmetry, masks, remeshing, subdivision levels, cuts, booleans, bevels, noise, pores and wrinkles, cloth, hair strands, and ready meshes for heads, bodies and hands. The agent finds them by words.
- **Working after a picture.** It cuts the thing out of its background and measures its outline, colours and depth. `compare` holds the model against it, says in numbers what is missing where, and `--fit` pulls the model into the outline.
- **A model from its sides.** Two to four pictures of a thing (front, sides, back) become one closed, coloured model.
- **Painting.** Fills, masks and layers; or save a view, have any picture tool paint over it, and lay it back on the model.
- **Finishing.** Merge parts into the few a person would name, with one unwrap and one texture each. Retopologize to quads, unwrap, or close the holes of any model file.
- **Files.** Reads and writes GLB, FBX, OBJ, STL, PLY and USD.

openSculpt has no AI model that makes shapes: the agent does the thinking, and this does the sculpting. It cannot generate pictures either; bring your own.

## As a library

```ts
import { Sculpt } from 'opensculpt'

const sculpt = await Sculpt.open('stool')
await sculpt.run([
  { do: 'build', with: { name: 'Seat', color: '#8a5a33', code: 'return cylinder(0.5, 0.1).move(0, 1, 0)' } },
  { do: 'build', with: { name: 'Legs', color: '#6f4526', code: 'return around(cylinder(0.04, 1).move(0.35, 0.5, 0), 3)' } },
])
await sculpt.export('stool.glb')
sculpt.close()
```

[`docs/library.md`](docs/library.md) has the rest, and [`docs/engine.md`](docs/engine.md) what lies below it.

## Next to Blender

The same jobs on the same files, both without a window, on an Apple M4 Pro. Bold is better by more than a fifth.

| Job | Time: openSculpt | Blender 5.2 | Memory: openSculpt | Blender 5.2 |
| --- | ---: | ---: | ---: | ---: |
| Start, make a ball, save it as GLB, quit | **0.16 s** | 0.57 s | 306 MB | **249 MB** |
| Cut one ball out of another, 500,000 triangles each | **0.10 s** | 0.27 s | **542 MB** | 1,077 MB |
| One brush stroke of 100 dabs, 1 million triangles | 0.01 s | 0.01 s | 479 MB | 475 MB |
| Carve a boulder: 34 cuts, then a voxel remesh | 0.81 s | 0.92 s | 1,363 MB | **628 MB** |
| 400,000 triangles to 5,000 quads | 2.9 s | 3.1 s | **767 MB** | 945 MB |
| 1 million triangles to 50,000 | 5.6 s | **4.4 s** | **853 MB** | 1,325 MB |
| That boulder, 1 million triangles, to a game asset | 9.4 s | **5.8 s** | **1,104 MB** | 2,252 MB |
| Voxel remesh, 400 cells long | 0.51 s | **0.27 s** | 981 MB | **586 MB** |
| Subdivide 4 times, to 3.4 million quads | 0.47 s | **0.08 s** | 1,405 MB | 1,208 MB |
| Unwrap 20,000 triangles | 1.6 s | **0.02 s** | 512 MB | **253 MB** |

A game asset here is 20,000 triangles with UVs and a normal map of 2048 pixels, baked from the full model.

| Size of the program | openSculpt | Blender 5.2 |
| --- | ---: | ---: |
| On disk | **57 MB** | 935 MB |
| With Node, where that is not there yet | **351 MB** | 935 MB |
| To download | 35 MB | |

Quality, measured by Blender for both: of the scan above, openSculpt's quads have 63 points where the flow of edges breaks, against 84, and no badly bent ones, against 7. Its unwrap takes longer and cuts the model into 103 pieces instead of 422, with less stretch. Blender stays closer to the original when it decimates and remeshes, and needs much less memory for voxels.

Blender does far more than this, and has a window to work in. openSculpt is small, and quick enough to start that an agent can start it for every command. [`bench/`](bench/README.md) has everything measured, how it is kept fair, and the scripts: `npm run bench` does it on your computer.

## How it works

| Layer | Where | What it does |
| --- | --- | --- |
| Skill | [`skills/`](skills/opensculpt/SKILL.md) | How to sculpt well: what to do first, which tool for what, when to look |
| Command line, MCP server | `src/cli`, `src/mcp` | The same 17 tools, defined once in `src/tools.ts` |
| Library | `src/` | Projects with undo, build scripts, measuring and comparing pictures, painting |
| Engine | [`engine/`](engine/README.md) | The C++ sculpting core, built into `wasm/` |

A list of steps is one change: when one of them fails, none are kept, and the answer says why. Every answer is short text, because an agent pays for each word it reads.

**How fast.** On an Apple M4 Pro, a command takes about 0.2 seconds from start to finish. The chest is built and pictured in about the same, and a model from three pictures takes about 1.3 seconds.

**Tested on** macOS with Node 24 and 26. It should run wherever Node does; if it does not on your system, `opensculpt doctor` says which part, and an issue is welcome.

## Change it

```bash
npm test
npm run typecheck
```

The tests need no build. `npm run engine` builds the engine again after a change in `engine/`; that needs Emscripten, see [its guide](engine/README.md). [CONTRIBUTING.md](CONTRIBUTING.md) has the few rules there are.

## Licence

GPL 3.0 or later, because the engine is a modified part of [SculptForge](https://github.com/islandmed/SculptForge) by the SculptForge contributors, which has that licence. Thank you for it. [NOTICE.md](NOTICE.md) says what was changed, and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) names everything else in here.

**What you make with it is yours**, under any terms you like. Running the command line or the MCP server from another program does not change that program's licence. Shipping the library inside a program of yours does: then the GPL applies to the whole.
