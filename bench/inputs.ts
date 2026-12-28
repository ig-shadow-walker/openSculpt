import { join } from 'node:path'
import { Engine, Sculpt } from '../src/index.ts'
import { BOULDER } from './boulder.ts'

/** The models both programs work on, the same every time: `node bench/inputs.ts <folder>`. */
const folder = process.argv[2] ?? '.'
const engine = await Engine.open()
const command = (name: string, args: Record<string, unknown> = {}) => {
  const reply = engine.command(name, args)
  if (!reply.ok) throw new Error(`${name}: ${reply.message}`)
}
const save = (file: string) => command('save_obj', { path: join(folder, file) })

/** A bust as a scanner would give it: one closed surface of even triangles, with detail on it. */
const scan = (resolution: number, triangles: number) => {
  command('new_starter_mesh', { name: 'bust', levels: 3 })
  command('remesh', { resolution })
  command('deform_smooth', { amount: 30, keep_volume: true })
  command('noise_apply', { type: 'Bumps', scale: 70, strength: 0.12 })
  command('decimate', { triangles })
}
scan(420, 400_000)
save('scan.obj')
command('decimate', { triangles: 20_000 })
save('light.obj')
scan(700, 1_000_000)
save('dense.obj')

/* A boulder with a rough skin, for the job that makes a game asset of it. */
const sculpt = await Sculpt.open()
await sculpt.run([{ do: 'build', with: { name: 'Boulder', code: BOULDER } }])
for (const [name, args] of [
  ['remesh', { resolution: 120 }],
  ['deform_smooth', { amount: 60 }],
  ['noise_apply', { type: 'Bumps', scale: 4, strength: 4, detail: 3, seed: 4 }],
  ['remesh', { resolution: 380 }],
  ['noise_apply', { type: 'Ridges', scale: 9, strength: 0.9, detail: 4, seed: 7 }],
  ['noise_apply', { type: 'Bumps', scale: 60, strength: 0.15, detail: 2, seed: 5 }],
  ['save_obj', { path: join(folder, 'boulder.obj') }],
] as const) {
  const reply = sculpt.engine.command(name, args)
  if (!reply.ok) throw new Error(`${name}: ${reply.message}`)
}
sculpt.close()

command('new_starter_mesh', { name: 'full-body', levels: 0 })
save('cage.obj')

command('new_sphere', { triangles: 1_000_000 })
save('sphere.obj')

command('new_sphere', { triangles: 500_000 })
command('part_rename', { to: 'A' })
command('part_duplicate')
command('part_rename', { to: 'B' })
command('transform', { translate: '0.6,0.35,0.5' })
save('two.obj')
