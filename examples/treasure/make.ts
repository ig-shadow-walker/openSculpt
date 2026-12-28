import { execFile } from 'node:child_process'
import { mkdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { Sculpt } from '../../src/index.ts'

/**
 * Everything in the treasure cave, as GLB files: `node examples/treasure/make.ts`, or with a folder, and a name to make one of them.
 * They are made side by side. `drop.py` and `scene.py` then light and render them in Blender.
 */
const HERE = import.meta.dirname
const [folder = join(HERE, '../../build/treasure'), only] = process.argv.slice(2)
const read = (file: string) => readFileSync(join(HERE, file), 'utf8')
const picture = (name: string) => join(HERE, 'pictures', `${name}.jpg`)

/** Numbers that look random and are the same every time, for the scripts that chip rock. */
const CHANCE = (seed: number) => `let q = ${seed}\nconst rnd = (a, b) => { q = (q * 16807) % 2147483647; return a + (b - a) * (q / 2147483647) }\n`

const work = async (thing: string) => {
  const sculpt = await Sculpt.open()
  const { engine } = sculpt
  const must = (reply: { ok: boolean; message: string }) => {
    if (!reply.ok) throw new Error(`${thing}: ${reply.message}`)
    return reply
  }
  const command = (name: string, args: Record<string, unknown> = {}) => must(engine.command(name, args))
  const build = async (name: string, code: string, shared = '') => {
    const { failed, unbuilt, said } = await sculpt.run([{ do: 'build', with: { name, code, shared } }])
    if (failed ?? unbuilt) throw new Error(`${thing}: ${JSON.stringify(failed ?? said)}`)
  }

  const chest = async () => {
    for (const part of ['box', 'iron', 'lock', 'lid']) await build(part, read(`chest/${part}.js`), read('chest/sizes.js'))
    const { parts } = engine.call({ op: 'scene' }) as unknown as { parts: Array<{ triangles: number }> }
    parts.forEach(({ triangles }, index) => {
      if (!triangles) return
      command('part_select', { index })
      command('uv_auto', { resolution: 2048 })
    })
    /* The pictures were painted over views of the chest: all from the same distance, each looking at its middle. */
    const from = (yaw: number, pitch: number) => ({ target: [0, 0, 0.012], distance: 5.77, yaw, pitch, roll: 0, fov: Math.PI / 6, aspect: 1, ortho: false, shift: [0, 0] })
    const into = { op: 'project', name: 'Painted', all: true, texture: 2048 }
    const quarter = Math.PI / 2
    for (const [side, yaw, pitch] of [['front', 0, 0], ['back', 2 * quarter, 0], ['right', quarter, 0], ['left', -quarter, 0], ['top', 0, -quarter], ['bottom', 0, quarter]] as const)
      must(engine.call({ ...into, path: picture(side), camera: from(yaw, pitch), under: side !== 'front' }))
    must(engine.call({ ...into, finish: true }))
  }

  /* A blank, with the relief of the picture pressed into both faces, and a clean rim cut around it. */
  const coin = async () => {
    await build('Coin', `return { Coin: lathe([[0, 0.0035], [0.0494, 0.0035], [0.05, 0.0028], [0.05, -0.0028], [0.0494, -0.0035], [0, -0.0035]], { sides: 128 }).color('#d9a53a') }`)
    command('remesh', { resolution: 560 })
    command('noise_apply', { type: 'Alpha', alpha: picture('coin-relief'), scale: Math.hypot(0.1, 0.1, 0.007) / 0.1, strength: 2.6 })
    await build('Rim', 'return { Rim: lathe([[0, 0.02], [0.05, 0.02], [0.05, -0.02], [0, -0.02]], { sides: 160 }).color("#d9a53a") }')
    command('boolean_parts', { op: 'intersect', a: 'Coin', b: 'Rim' })
    command('decimate', { triangles: 50_000 })
  }

  /* A ball with 34 pieces chipped off, then waves, ridges and the relief of the rock picture. */
  const rock = async (seed: number) => {
    await build('Rock', `${CHANCE(seed * 7919)}let rock = sphere([1.25, 0.95, 1.05], { sides: 48 })
for (const i of range(34)) rock = cut(rock, box(4, 4, 4, { bevel: 0 }).move(0, 2 + (i < 12 ? rnd(0.62, 0.85) : rnd(0.86, 1)), 0).turn(rnd(-180, 180), rnd(0, 360), rnd(-180, 180)))
return { Rock: rock }`)
    command('remesh', { resolution: 420 })
    command('deform_smooth', { amount: 40 })
    command('noise_apply', { type: 'Bumps', scale: 4, strength: 4, detail: 3, seed })
    command('noise_apply', { type: 'Ridges', scale: 7, strength: 2, detail: 4, seed: seed + 3 })
    command('noise_apply', { type: 'Alpha', alpha: picture('rock-relief'), scale: 1, strength: 0.9 })
    command('noise_apply', { type: 'Bumps', scale: 140, strength: 0.1, detail: 3, seed })
    command('remesh', { resolution: 380 })
    command('deform_smooth', { amount: 6 })
    command('decimate', { ratio: 0.2 })
  }

  /* A block of stone, and what the sea took out of it. */
  const cave = async () => {
    await build('Hollow', `${CHANCE(99)}const hole = (r) => { let h = sphere([1.1, 1.1, 1.1], { sides: 24 }); for (const i of range(12)) h = cut(h, box(4, 4, 4).move(0, 2 + rnd(0.72, 0.95), 0).turn(rnd(-180, 180), rnd(0, 360), rnd(-180, 180))); return h.scale(...r) }
return { Hollow: join(hole([5, 3.9, 5]).move(0, 0, 0.6), hole([4.4, 3.1, 4]).move(-2.6, 0.2, 1.5), hole([4, 3.4, 3.4]).move(2.6, 0.2, 0.4), hole([2.9, 3, 5]).turn(0, -22, 0).move(3.2, 0.1, -5.4), hole([8, 8, 4]).move(0, 1, 5), box(15, 2.2, 9).move(0.5, -2, 0)) }`)
    command('remesh', { resolution: 200 })
    await build('Block', 'return { Block: box(17, 9, 12).move(0.5, 1.6, -1.5) }')
    command('boolean_parts', { op: 'subtract', a: 'Block', b: 'Hollow' })
    command('remesh', { resolution: 330 })
    command('deform_smooth', { amount: 45 })
    command('noise_apply', { type: 'Bumps', scale: 6, strength: 2.6, detail: 3, seed: 5 })
    command('noise_apply', { type: 'Ridges', scale: 13, strength: 1.1, detail: 4, seed: 8 })
    command('noise_apply', { type: 'Alpha', alpha: picture('rock-relief'), scale: 3, strength: 0.55 })
  }

  const sand = async () => {
    await build('Sand', 'return { Sand: extrude([[-9, -1.2], [5, -1.2], [5, -0.86], [1.75, -0.83], [1.15, -0.74], [0.75, -0.69], [-2.2, -0.66], [-4.2, -0.86], [-9, -1]], 17).turn(0, -90, 0) }')
    command('remesh', { resolution: 620 })
    command('noise_apply', { type: 'Bumps', scale: 9, strength: 0.32, detail: 3, seed: 3 })
    command('noise_apply', { type: 'Ridges', scale: 46, strength: 0.05, detail: 2, seed: 6 })
  }

  const make: Record<string, () => Promise<void>> = {
    chest,
    lining: () => build('Lining', read('chest/lining.js'), read('chest/sizes.js')),
    treasure: () => build('Treasure', read('treasure.js')),
    lantern: () => build('Lantern', read('../lantern/parts.js')),
    coin,
    cave,
    sand,
  }
  await (make[thing] ?? (() => rock(Number(thing.slice(4)))))()
  const path = join(resolve(folder), `${thing}.glb`)
  command('export_glb', { path })
  if (thing === 'coin') {
    /* A light one, to drop. */
    command('decimate', { triangles: 5000 })
    command('export_glb', { path: join(resolve(folder), 'coin-light.glb') })
  }
  sculpt.close()
  console.log(path)
}

const THINGS = ['chest', 'lining', 'treasure', 'lantern', 'coin', 'cave', 'sand', 'rock2', 'rock3', 'rock4', 'rock5']
if (only && !THINGS.includes(only)) throw new Error(`"${only}" is not one of: ${THINGS.join(', ')}.`)
mkdirSync(folder, { recursive: true })
if (only) await work(only)
else {
  const run = promisify(execFile)
  await Promise.all(THINGS.map(async (thing) => process.stdout.write((await run(process.execPath, [import.meta.filename, folder, thing])).stdout)))
}
