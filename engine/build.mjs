/* `npm run engine`: builds the engine into wasm/. Only needed after a change in engine/; the repository has it built. */
import { spawnSync } from 'node:child_process'
import { availableParallelism } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const run = (command, args) => {
  const { error, status } = spawnSync(command, args, { cwd: root, stdio: 'inherit' })
  if (error) {
    console.error(error.code === 'ENOENT' ? `"${command}" is not there. The engine needs Emscripten (7 or newer), CMake and Ninja; see engine/README.md.` : error.message)
    process.exit(1)
  }
  if (status) process.exit(status)
}
run('emcmake', ['cmake', '-S', 'engine', '-B', 'build/engine', '-G', 'Ninja', ...process.argv.slice(2)])
run('cmake', ['--build', 'build/engine', '-j', String(Math.max(1, availableParallelism() - 2))])

/* A scene with nothing in it, which every new sculpt opens. The engine writes it itself, so it always fits. */
const { Engine } = await import(pathToFileURL(join(root, 'src/engine.ts')).href)
const { ok, message } = (await Engine.open()).command('save_project', { path: join(root, 'wasm/empty.sfproj') })
if (!ok) throw new Error(message)
