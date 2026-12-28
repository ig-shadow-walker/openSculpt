import { readFileSync } from 'node:fs'
import { Worker } from 'node:worker_threads'

/**
 * WHERE A BUILD SCRIPT RUNS. A model wrote it, and may have read all kinds of things before it did: so it runs on a thread of its
 * own, in a world that has nothing of Node's in it (no files, no network, no `process`), and is ended when it takes too long or
 * too much memory. All that comes out is text.
 */

/** An honest script is done in a few milliseconds. */
const RUN_MS = 3000
/* The answer is text made inside that world, and the thread ends before anything the script left waiting could run. */
const THREAD = `'use strict'
const { parentPort, workerData } = require('node:worker_threads')
const vm = require('node:vm')
const say = (text) => { parentPort.postMessage(text); process.exit() }
try {
  say(String(vm.runInContext(workerData.script, vm.createContext(Object.create(null), { codeGeneration: { strings: true, wasm: false } }), { timeout: ${RUN_MS}, filename: 'kit' })))
} catch (error) {
  say(JSON.stringify({ failed: error && error.code === 'ERR_SCRIPT_EXECUTION_TIMEOUT' ? 'It ran for ${RUN_MS / 1000} seconds without coming to an end. Look for a loop that never stops' : 'It could not be run' }))
}`

let kit = ''

/** What the code asks to be made, as the text of a recipe. It throws what went wrong, in words for whoever wrote it. */
export function runCode(code: string, shared: string): Promise<string> {
  kit ||= readFileSync(new URL('./kit.js', import.meta.url), 'utf8').trim()
  const script = `(() => {
    const [text, cut] = [JSON.stringify, String.prototype.slice]
    try { return text({ recipe: (${kit})(${JSON.stringify(code)}, ${JSON.stringify(shared)}) }) }
    catch (error) { return text({ failed: cut.call(String(error && error.message || error), 0, 400) }) }
  })()`
  return new Promise((yes, no) => {
    const worker = new Worker(THREAD, { eval: true, workerData: { script }, env: {}, execArgv: [], resourceLimits: { maxOldGenerationSizeMb: 256, stackSizeMb: 4 } })
    worker.on('message', (text: string) => {
      const { recipe, failed } = JSON.parse(text) as { recipe?: unknown; failed?: string }
      if (typeof recipe === 'string') yes(recipe)
      else no(new Error(failed ?? 'It could not be run'))
    })
    worker.on('error', (error: Error & { code?: string }) => no(new Error(error.code === 'ERR_WORKER_OUT_OF_MEMORY' ? 'It used too much memory. Make less, or simpler' : 'It could not be run')))
    worker.on('exit', () => no(new Error('It could not be run')))
  })
}
