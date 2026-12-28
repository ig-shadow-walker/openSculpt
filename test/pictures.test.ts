import { join } from 'node:path'
import { describe, it } from 'node:test'
import { Sculpt } from '../src/sculpt.ts'
import { shot } from '../src/see/look.ts'
import { expect } from './expect.ts'
import { folder } from './helpers.ts'

const OUT = folder()
const at = (name: string) => join(OUT, name)
const refused = (run: Promise<unknown>) => run.then(() => 'it was done', (error: Error) => error.message)

describe('after pictures', async () => {
  const sculpt = await Sculpt.open()
  await sculpt.run([{ do: 'new_starter_mesh', with: { name: 'head' } }])
  const SIDES = [['front', 0], ['facing_left', 90], ['back', 180]] as const
  for (const [side, yaw] of SIDES) sculpt.engine.write(shot(sculpt.engine, { yaw, pitch: 0, size: 512, ortho: true }).picture, at(`${side}.png`))

  it('measures them, depth and all', async () => {
    for (const [i, [side]] of SIDES.entries()) {
      const { number, text } = await sculpt.addPicture(at(`${side}.png`))
      expect(number).toBe(i + 1)
      expect(text).toMatch(/2 units tall/)
      expect(text).toContain('9 nearest')
    }
    expect((await sculpt.measurePicture(1, [0.3, 0.3, 0.7, 0.7])).picture!.width).toBeGreaterThan(200)
    expect(await refused(sculpt.measurePicture(9))).toContain('There are: 1, 2, 3')
  })
  it('compares, and pulls what is off into the outline', async () => {
    expect((await sculpt.compare({ picture: 1 })).match!).toBeGreaterThan(97)
    expect((await sculpt.compare({ picture: 2, yaw: 90 })).match!).toBeGreaterThan(97)
    const { compared } = await sculpt.run([{ do: 'transform', with: { scale: '1.2,1,1' } }], { compare: { picture: 1, fit: true, overlay: true } })
    expect(compared!.match!).toBeGreaterThan(94)
    expect(compared!.text).toContain('Fitted')
    expect(compared!.picture!.width).toBe(1120)
  })
  it('builds a model from them, and says what is missing', async () => {
    const { text, picture } = await sculpt.buildFromPictures({ name: 'Built', symmetric: true, pictures: SIDES.map(([side], i) => ({ picture: i + 1, side })) })
    for (const [, share] of text.matchAll(/outline (\d+)% the same/g)) expect(Number(share)).toBeGreaterThan(93)
    expect(picture!.width).toBe(960)
    const why = await refused(sculpt.buildFromPictures({ name: 'Built', pictures: [{ picture: 1, side: 'front' }] }))
    expect(why).toMatch(/needs the front or the back, and one side[\s\S]*facing_left/)
  })
})
