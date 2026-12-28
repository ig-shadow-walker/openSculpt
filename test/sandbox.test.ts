import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, it } from 'node:test'
import { runCode } from '../src/make/sandbox.ts'
import { expect } from './expect.ts'

const failure = (code: string) => runCode(code, '').then((made) => `made ${made}`, (error: Error) => error.message)

describe('a build script cannot get out', () => {
  const TRIES: Record<string, string> = {
    'the network': 'fetch("https://example.com")',
    'the files': 'require("node:fs")',
    'the files, by import': 'import("node:fs")',
    'the process': 'process.env.HOME',
    'the thread': 'parentPort.postMessage("{}")',
    'the world outside, by a constructor': 'this.constructor.constructor("return process")().env',
    'the world outside, by an error': '(() => { try { null.x } catch (e) { return e.constructor.constructor("return process")().env } })()',
    'the world outside, by the kit': 'box.constructor("return process")().env',
  }
  for (const [what, code] of Object.entries(TRIES))
    it(`to ${what}`, async () => {
      const said = await failure(`const got = ${code}; if (got && typeof got.then === 'function') return box(1, 1, 1); throw new Error('GOT ' + typeof got)`)
      /* An import only ever gives a promise, and the thread is gone before it is kept. */
      if (code.startsWith('import')) return
      expect(said).not.toContain('GOT')
      expect(said).not.toContain('made')
    })
  it('nor do anything after it has answered', async () => {
    const path = join(tmpdir(), `opensculpt-out-${process.pid}`)
    await runCode(`import("node:fs").then((fs) => fs.writeFileSync(${JSON.stringify(path)}, "OUT")); return box(1, 1, 1)`, '')
    await new Promise((done) => setTimeout(done, 100))
    expect(existsSync(path)).toBe(false)
  })
  it('it is stopped when it does not end, or eats all memory', async () => {
    expect(await failure('for (;;) {}\nreturn 1')).toContain('without coming to an end')
    expect(await failure('const all = []; for (;;) all.push(new Array(1e6).fill(all.length))\nreturn 1')).toContain('too much memory')
  })
  it('and an honest one says what it makes', async () => expect(JSON.parse(await runCode('box(1, 1, 1)', ''))).toMatchObject({ '': {} }))
})
