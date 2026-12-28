import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, it } from 'node:test'
import { Sculpt } from '../src/sculpt.ts'
import { Engine } from '../src/engine.ts'
import { expect } from './expect.ts'
import { buildOf, example, folder, glb } from './helpers.ts'

const OUT = folder()
const at = (name: string) => join(OUT, name)
const CUBE = { do: 'part_append', with: { type: 'roundedbox', name: 'Crate', at_origin: true, rings: 1, count: 2, amount: 0.05 } }
const refused = (run: Promise<unknown>) => run.then(() => 'it was done', (error: Error) => error.message)

describe('the examples', async () => {
  const wanted: Record<string, string[]> = {
    chest: ['Base', 'Lid', 'Bands', 'Lock'],
    lantern: ['Base', 'Cage', 'Glass', 'Candle', 'Roof'],
    sword: ['Blade', 'Guard', 'Grip', 'Pommel'],
    chair: ['Frame', 'Seat', 'Slats'],
    radio: ['Case', 'Grille', 'Dial', 'Knobs', 'Handle', 'Feet'],
  }
  const engine = await Engine.open()
  for (const [name, parts] of Object.entries(wanted))
    it(`${name}: every part, light, with nothing in the air, and out as a GLB`, async () => {
      const sculpt = await Sculpt.open(undefined, engine)
      const { failed, unbuilt, said } = await sculpt.run([buildOf(name)])
      expect(failed ?? unbuilt ?? null, said?.[0]?.text).toBeNull()
      expect(said![0]!.text).not.toMatch(/hang|touch/i)
      await sculpt.export(at(`${name}.glb`))
      const file = glb(at(`${name}.glb`))
      expect(file.names).toEqual(parts)
      expect(file.triangles).toBeLessThan(40_000)
      sculpt.close()
    })
  it('barrel: three scripts that share their sizes, then a texture for each', async () => {
    const sculpt = await Sculpt.open(undefined, engine)
    const parts = [['Wood', 'wood.js'], ['Hoops', 'iron.js'], ['Tap', 'tap.js']].map(([name, file]) => ({ do: 'build', with: { name, code: example('barrel', file!), shared: example('barrel', 'sizes.js') } }))
    const { failed, unbuilt } = await sculpt.run([...parts, ...JSON.parse(example('barrel', 'age.json'))])
    expect(failed ?? unbuilt ?? null).toBeNull()
    await sculpt.export(at('barrel.glb'))
    const file = glb(at('barrel.glb'))
    expect(file.names).toEqual(['Wood', 'Hoops', 'Tap'])
    expect(file.pictures).toBeGreaterThan(2)
    sculpt.close()
  })
  it('treasure: a chest of four scripts, painted from its pictures', async () => {
    const sculpt = await Sculpt.open(undefined, engine)
    const shared = example('treasure', 'chest/sizes.js')
    const { failed, unbuilt } = await sculpt.run(['box', 'iron', 'lock', 'lid', 'lining'].map((name) => ({ do: 'build', with: { name, code: example('treasure', `chest/${name}.js`), shared } })))
    expect(failed ?? unbuilt ?? null).toBeNull()
    const camera = { target: [0, 0, 0.012], distance: 5.77, yaw: 0, pitch: 0, roll: 0, fov: Math.PI / 6, aspect: 1, ortho: false, shift: [0, 0] }
    const painted = engine.call({ op: 'project', name: 'Painted', all: true, texture: 256, path: join(import.meta.dirname, '../examples/treasure/pictures/front.jpg'), camera })
    expect(painted.ok, painted.message).toBe(true)
    await sculpt.export(at('treasure.glb'))
    const file = glb(at('treasure.glb'))
    expect(file.names).toEqual(['Box', 'Straps', 'Handles', 'Lock', 'Lid', 'Lid straps', 'Hasp', 'Box lining', 'Lid lining'])
    expect(file.triangles).toBeLessThan(45_000)
    expect(file.pictures).toBeGreaterThan(5)
    const treasure = await sculpt.run([{ do: 'build', with: { name: 'Treasure', code: example('treasure', 'treasure.js') } }])
    expect(treasure.failed ?? treasure.unbuilt ?? null).toBeNull()
    sculpt.close()
  })
  for (const [name, parts] of [['dragon', ['Skull', 'Jaw', 'Horn L', 'Horn R', 'Eyes', 'Teeth']], ['pumpkin', ['Pumpkin', 'Stem']]] as const)
    it(`${name}: every step of its sculpting`, async () => {
      const sculpt = await Sculpt.open(undefined, engine)
      const { failed, unbuilt } = await sculpt.run(JSON.parse(example(name, 'steps.json')))
      expect(failed ?? unbuilt ?? null).toBeNull()
      const said = await sculpt.describe()
      for (const part of parts) expect(said).toContain(`${part}: size`)
      sculpt.close()
    })
})

describe('a sculpt', () => {
  it('starts with nothing, and says so', async () => {
    const sculpt = await Sculpt.open()
    expect(await sculpt.describe()).toBe('There is nothing yet.')
    expect(await refused(sculpt.look())).toContain('nothing to look at')
    expect(await refused(sculpt.export(at('no.glb')))).toContain('nothing to export')
    sculpt.close()
    expect(existsSync(sculpt.project.folder)).toBe(false)
  })
  it('keeps all of a call or none of it', async () => {
    const sculpt = await Sculpt.open()
    await sculpt.run([CUBE])
    const before = await sculpt.describe()
    const unknown = await sculpt.run([{ do: 'deform_size', with: { x: 3 } }, { do: 'no_such_tool' }])
    expect(unknown).toMatchObject({ failed: { step: 2, do: 'no_such_tool' }, undone: true })
    const late = await sculpt.run([{ do: 'deform_size', with: { x: 3 } }, { do: 'part_delete', part: 'Nobody' }])
    expect(late).toMatchObject({ failed: { step: 2 }, undone: true })
    expect(await sculpt.describe()).toBe(before)
    expect(sculpt.project.versions).toHaveLength(1)
    /* One that fails after the whole scene was replaced: the engine alone could not take that back. */
    const replaced = await sculpt.run([{ do: 'new_sphere', with: { subdivisions: 2 } }, { do: 'part_delete', part: 'Nobody' }])
    expect(replaced).toMatchObject({ failed: { step: 2 }, undone: true })
    expect(await sculpt.describe()).toBe(before)
    sculpt.close()
  })
  it('goes back and forward, down to nothing, also after it was closed', async () => {
    const path = at('steps')
    let sculpt = await Sculpt.open(path)
    await sculpt.run([CUBE], { label: 'A crate' })
    await sculpt.run([{ do: 'part_duplicate' }], { label: 'Another' })
    await sculpt.run([{ do: 'new_starter_mesh', with: { name: 'hand' } }], { label: 'A hand' })
    sculpt.close()
    sculpt = await Sculpt.open(path)
    expect(await sculpt.describe()).toContain('Hand')
    expect((await sculpt.undo(2)).map((one) => one.label)).toEqual(['A hand', 'Another'])
    expect((await sculpt.describe()).match(/Crate/g)).toHaveLength(1)
    await sculpt.undo()
    expect(await sculpt.describe()).toBe('There is nothing yet.')
    expect(await sculpt.undo()).toEqual([])
    expect(await sculpt.redo(9)).toHaveLength(3)
    await sculpt.undo()
    await sculpt.run([{ do: 'part_delete' }])
    expect(sculpt.project.versions).toHaveLength(3)
    expect(await sculpt.redo()).toEqual([])
    expect(readdirSync(join(sculpt.project.folder, 'versions'))).toHaveLength(6)
    sculpt.close()
  })
  it('sees what somebody else did to it in the meantime', async () => {
    const [one, other] = [await Sculpt.open(at('shared')), await Sculpt.open(at('shared'))]
    await one.run([CUBE])
    expect(await other.describe()).toContain('Crate')
    await other.run([{ do: 'part_rename', part: 'Crate', with: { to: 'Box' } }])
    expect(await one.describe()).toContain('Box')
    one.close()
    other.close()
  })
  it('builds the parts of a script again when only its measures change, also the next day', async () => {
    const path = at('measures')
    const first = await Sculpt.open(path)
    await first.run([{ do: 'build', with: { shared: 'const H = 1', code: 'return { Post: box(0.2, H, 0.2).move(0, H / 2, 0), Foot: box(1, 0.1, 1) }' } }])
    first.close()
    const second = await Sculpt.open(path)
    const { said, state } = await second.run([{ do: 'build', with: { shared: 'const H = 2' } }])
    expect(said![0]!.text).toContain('Post: size 0.2,2,0.2')
    expect(said![0]!.text).not.toContain('Foot: size')
    expect(state).toContain('2 parts')
    second.close()
  })
  it('sculpts: a remesh, a stroke, a mask, a bevel on what is picked, and lighter again', async () => {
    const sculpt = await Sculpt.open()
    const { failed, state } = await sculpt.run([
      { ...CUBE },
      { do: 'poly_mode', with: { element: 'faces' } },
      { do: 'poly_select', with: { op: 'rect', x0: -0.6, y0: -0.6, x1: 0.6, y1: 0.6, view: 'front' } },
      { do: 'remesh', with: { resolution: 120 } },
      { do: 'stroke', with: { points: '-0.5,0,1 | 0.5,0,1', brush: 'Clay', radius: 0.2, strength: 0.7 } },
      { do: 'mask_by_cavity' },
      { do: 'mask_clear' },
      { do: 'decimate', with: { tolerance: 0.001 } },
      { do: 'paint_fill', with: { color: '#8a5a33' } },
    ])
    expect(failed ?? null, JSON.stringify(failed)).toBeNull()
    expect(state).toContain('Crate')
    sculpt.close()
  })
})
