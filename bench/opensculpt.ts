import { join } from 'node:path'
import { Engine, Sculpt, type Reply } from '../src/index.ts'
import { BOULDER } from './boulder.ts'

/** openSculpt's half of the benchmark: `node bench/opensculpt.ts <job> <rounds> <folder>`. What each job is, is in README.md. */
const [job = '', rounds = '3', folder = '.'] = process.argv.slice(2)
const at = (file: string) => join(folder, file)

const engine = await Engine.open()
const must = (reply: Reply): Reply => {
  if (!reply.ok) throw new Error(reply.message)
  return reply
}
const command = (name: string, args: Record<string, unknown> = {}) => must(engine.command(name, args))
const open = (file: string) => command('open_obj', { path: at(file) })

type Job = { ready: (round: number) => unknown; run: (round: number) => unknown }
/** A build script needs a project around it. */
const sculpt = job === 'carve' ? await Sculpt.open() : undefined
const JOBS: Record<string, Job> = {
  start: { ready: () => 0, run: () => (command('new_sphere', { subdivisions: 4 }), command('export_glb', { path: at('start.opensculpt.glb') })) },
  stroke: {
    /* The first stroke on a mesh also sorts it for the brush, in both programs. It is not counted. */
    ready: (round) => round === 0 && (open('sphere.obj'), command('stroke', { ...line(-0.8) })),
    run: (round) => command('stroke', line(-0.5 + round * 0.25)),
  },
  subdivide: { ready: () => open('cage.obj'), run: () => [1, 2, 3, 4].forEach(() => command('subdiv_divide')) },
  voxel: { ready: () => open('scan.obj'), run: () => command('remesh', { resolution: 400 }) },
  decimate: { ready: () => open('dense.obj'), run: () => command('decimate', { triangles: 50_000 }) },
  boolean: { ready: () => open('two.obj'), run: () => command('boolean_parts', { op: 'subtract', a: 'A', b: 'B', voxel_fallback: false }) },
  quads: { ready: () => open('scan.obj'), run: () => command('qremesh', { target: 5000, quality: false }) },
  unwrap: { ready: () => open('light.obj'), run: () => command('uv_auto', { resolution: 2048 }) },
  carve: {
    ready: () => 0,
    run: async () => {
      const { failed } = await sculpt!.run([{ do: 'build', with: { name: 'Boulder', code: BOULDER } }])
      if (failed) throw new Error(JSON.stringify(failed))
      must(sculpt!.engine.command('remesh', { resolution: 400 }))
    },
  },
  asset: {
    ready: () => (open('boulder.obj'), command('part_rename', { to: 'High' })),
    run: () => {
      command('part_duplicate')
      command('part_rename', { to: 'Low' })
      command('decimate', { triangles: 20_000 })
      command('uv_auto', { resolution: 2048 })
      command('bake', { source: 'High', maps: 'normal', size: 2048, samples: 2, out: folder, name: 'asset.opensculpt' })
    },
  },
  picture: { ready: (round) => round === 0 && open('scan.obj'), run: () => must(engine.call({ op: 'view', side: 'front', size: 1024 })) },
}

/** A hundred dabs of a brush in a line over the front of the sphere. */
function line(y: number) {
  const points = Array.from({ length: 11 }, (_, i) => `${(-0.4 + i * 0.08).toFixed(3)},${y},1`).join(' ')
  return { brush: 'Standard', points, radius: 0.08, spacing: 0.1, strength: 0.5, curve: false }
}

const { ready, run } = JOBS[job]!
const times: number[] = []
for (let round = 0; round < Number(rounds); round += 1) {
  ready(round)
  const start = performance.now()
  await run(round)
  times.push(performance.now() - start)
}
if (job === 'picture') must(engine.call({ op: 'view', side: 'front', size: 1024, path: at('picture.opensculpt.png') }))
else if (job !== 'start') must((sculpt?.engine ?? engine).command('save_obj', { path: at(`${job}.opensculpt.obj`), ...(job === 'asset' && { only_active: true }) }))
sculpt?.close()
console.log(`MEMORY ${process.resourceUsage().maxRSS / 1024}`)
console.log(`RESULT ${JSON.stringify(times)}`)
