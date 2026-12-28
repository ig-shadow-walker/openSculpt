import { availableParallelism, tmpdir } from 'node:os'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { Sculpt } from '../sculpt.ts'
import { shot } from '../see/look.ts'
import { VERSION } from '../version.ts'

/** Tries every part of it once, and says what works. */
export async function doctor(): Promise<string> {
  const out = [`openSculpt ${VERSION}, Node ${process.versions.node}, ${process.platform} ${process.arch}, ${availableParallelism()} cores`]
  const folder = mkdtempSync(join(tmpdir(), 'opensculpt-'))
  const check = async (what: string, run: () => Promise<string | void>) => {
    const from = performance.now()
    try {
      const said = await run()
      out.push(`ok    ${what} (${Math.round(performance.now() - from)} ms)${said ? `: ${said}` : ''}`)
    } catch (error) {
      out.push(`FAILS ${what}: ${error instanceof Error ? error.message : String(error)}`)
      process.exitCode = 1
    }
  }
  let sculpt: Sculpt | undefined
  await check('the engine', async () => {
    sculpt = await Sculpt.open()
  })
  if (sculpt) {
    const one = sculpt
    await check('a part from a script', async () => {
      const { unbuilt, said } = await one.run([{ do: 'build', with: { name: 'Box', code: 'return cut(box(1, 1, 1), sphere(0.6))' } }])
      if (unbuilt) throw new Error(said?.[0]?.text)
    })
    const path = join(folder, 'look.png')
    await check('a picture of it', async () => one.engine.write(shot(one.engine, { yaw: 35, pitch: -20, size: 512 }).picture, path))
    await check('a picture measured, with depth', async () => {
      const { text } = await one.addPicture(path)
      if (!text.includes('nearest')) throw new Error('outlines work, depth does not. OPENSCULPT_DEBUG=1 says why')
    })
    await check('a file written', async () => void (await one.export(join(folder, 'box.glb'))))
    one.close()
  }
  rmSync(folder, { recursive: true, force: true })
  return out.join('\n')
}
