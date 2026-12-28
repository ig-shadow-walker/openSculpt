# Contributing

Bug reports are most useful with the steps that show the problem: the JSON you gave to `opensculpt run`, or the script you gave to `build`, and what `opensculpt doctor` says.

For a change:

1. `npm install`, then `npm test` and `npm run typecheck` before and after.
2. Add a test in `test/` that fails without your change. The tests use Node's own test runner and need no build.
3. A tool is defined once, in `src/tools.ts`, and the command line and the MCP server both get it from there. When you add or change one, say so in `skills/opensculpt/`, or no agent will know. `test/tools.test.ts` checks the skill against the engine.
4. Answers are read by agents that pay for every word: keep them short, and say what to do next when something is wrong.
5. After a change in `engine/`, run `npm run engine` and include the new files in `wasm/`.
6. When you make something faster or better, `npm run bench` shows it next to Blender. Include the new `bench/results.json`.

The library has no dependencies, and should stay that way.

By contributing you agree that your work is licensed under GPL-3.0-or-later, like the rest.
