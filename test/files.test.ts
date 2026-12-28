import { statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, it } from 'node:test'
import { convert } from '../src/convert.ts'
import { Engine } from '../src/engine.ts'
import { Sculpt } from '../src/sculpt.ts'
import { shot } from '../src/see/look.ts'
import { expect } from './expect.ts'
import { buildOf, folder, glb } from './helpers.ts'

const OUT = folder()
const at = (name: string) => join(OUT, name)
const refused = (run: Promise<unknown>) => run.then(() => 'it was done', (error: Error) => error.message)

describe('surface, merging and files', async () => {
  const sculpt = await Sculpt.open()
  await sculpt.run([buildOf('chest')])

  it('takes the colours of a picture painted over a view of it', async () => {
    const { path } = await sculpt.viewToPaint('front', { size: 512 })
    const picture = sculpt.engine.read(path)
    for (let i = 0; i < picture.data.length; i += 4) picture.data.set([20, 200, 40], i)
    sculpt.engine.write(picture, at('painted.png'))
    await sculpt.paint({ view: 'front', path: at('painted.png'), texture: 512, last: true })
    const seen = shot(sculpt.engine, { yaw: 0, pitch: 0, size: 128, flat: true }).picture
    const middle = [...seen.data.subarray((64 * 128 + 64) * 4, (64 * 128 + 64) * 4 + 3)]
    expect(middle[1]! > middle[0]! * 2 && middle[1]! > middle[2]! * 2, middle.join()).toBe(true)
    expect(await refused(sculpt.paint({ view: 'left', path: at('painted.png') }))).toContain('Take the view first')
    /* A second side fills only what the first left: the front stays green, the back turns blue. */
    const again = await Sculpt.open(undefined, await Engine.open())
    await again.run([buildOf('chest')])
    const both = [['front', [20, 200, 40], false], ['back', [20, 40, 200], true]] as const
    for (const [view, colour, under] of both) {
      const sheet = again.engine.read((await again.viewToPaint(view, { size: 512 })).path)
      for (let i = 0; i < sheet.data.length; i += 4) sheet.data.set(colour, i)
      again.engine.write(sheet, at(`${view}.png`))
      await again.paint({ view, path: at(`${view}.png`), texture: 512, under, last: under })
    }
    const colourFrom = (yaw: number) => [...shot(again.engine, { yaw, pitch: 0, size: 128, flat: true }).picture.data.subarray((64 * 128 + 64) * 4, (64 * 128 + 64) * 4 + 3)] as [number, number, number]
    const [front, back] = [colourFrom(0), colourFrom(180)]
    expect([front[1] > front[2] * 2, back[2] > back[1] * 2], `${front} and ${back}`).toEqual([true, true])
    again.close()
  })
  it('becomes the few parts a person would name, each with one texture', async () => {
    expect(await refused(sculpt.merge([{ name: 'Lid', parts: ['Lid', 'Handle'] }]))).toContain('no part called "Handle"')
    const text = await sculpt.merge([{ name: 'Box', parts: ['Base', 'Bands', 'Lock'] }])
    expect(text).toMatch(/one unwrap and one texture.*Box.*Left as they were: Lid/)
    await sculpt.export(at('merged.glb'))
    expect(glb(at('merged.glb'))).toMatchObject({ names: { length: 2 }, pictures: 2 })
  })
  for (const kind of ['glb', 'fbx', 'obj', 'stl', 'ply', 'usda', 'usdz', 'sfproj'])
    it(`goes out as ${kind} and comes in again`, async () => {
      await sculpt.export(at(`round.${kind}`))
      expect(statSync(at(`round.${kind}`)).size).toBeGreaterThan(1000)
      const again = await Sculpt.open(undefined, await Engine.open())
      const state = await again.import(at(`round.${kind}`))
      expect(state).toMatch(kind === 'stl' || kind === 'ply' ? /Now 1 part/ : /Now 2 parts/)
      again.close()
    })
  it('is one closed surface when it is fused, and one part when only that is asked for', async () => {
    await sculpt.export(at('fused.glb'), { mode: 'fuse' })
    expect(glb(at('fused.glb')).names).toHaveLength(1)
    await sculpt.export(at('lid.glb'), { part: 'lid' })
    expect(glb(at('lid.glb')).names).toEqual(['Lid'])
    expect(await refused(sculpt.export(at('x.glb'), { part: 'Door' }))).toContain('There are: ')
    expect(await refused(sculpt.export(at('x.blend')))).not.toBe('it was done')
  })
  it('model files get a clean mesh, UVs, and their holes closed', async () => {
    const engine = await Engine.open()
    expect(await convert(at('fused.glb'), at('clean.glb'), { job: 'retopologize', polygons: 3000 }, engine)).toMatch(/of them quads/)
    expect(glb(at('clean.glb')).triangles).toBeLessThan(9000)
    await convert(at('fused.glb'), at('unwrapped.glb'), { job: 'unwrap' }, engine)
    expect(glb(at('unwrapped.glb')).attributes).toContain('TEXCOORD_0')
    /* A box without its lid. */
    writeFileSync(at('open.obj'), 'v 0 0 0\nv 1 0 0\nv 1 1 0\nv 0 1 0\nv 0 0 1\nv 1 0 1\nv 1 1 1\nv 0 1 1\nf 1 4 3 2\nf 1 2 6 5\nf 2 3 7 6\nf 3 4 8 7\nf 4 1 5 8\n')
    expect(await convert(at('open.obj'), at('closed.glb'), { job: 'watertight' }, engine)).toContain('Closed')
    expect(await convert(at('closed.glb'), at('again.glb'), { job: 'watertight' }, engine)).toContain('closed already')
    expect(await refused(convert(at('nothing.glb'), at('x.glb'), { job: 'unwrap' }, engine))).toContain('There is no file')
  })
})
