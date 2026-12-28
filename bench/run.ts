import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { cpus, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'

/**
 * THE BENCHMARK: `npm run bench`, or `npm run bench -- quads unwrap` for some of it. It needs Blender; `BLENDER` says where that is
 * when it is not found. What is timed runs alone, one program after the other, on the same files. The results are measured
 * afterwards, by Blender for both, and go into `results.json`, with the
 * most memory each program had in use and how large both are. The files take 1 GB while it runs; `KEEP=1` leaves them there.
 */
const ROUNDS = 3
const HERE = import.meta.dirname
const FOLDER = join(tmpdir(), 'opensculpt-bench')
const BLENDER = process.env.BLENDER ?? ['/Applications/Blender.app/Contents/MacOS/Blender', 'C:\\Program Files\\Blender Foundation\\Blender 5.2\\blender.exe'].find(existsSync) ?? 'blender'
const run = promisify(execFile)

type Job = { what: string; /** The model it starts from. */ from?: string; /** Other ways Blender has of doing it. */ also?: string[]; blender?: string }
const JOBS: Record<string, Job> = {
  start: { what: 'Start, make a ball, save it as GLB, quit' },
  stroke: { what: 'One brush stroke of 100 dabs, 1 million triangles', from: 'sphere' },
  boolean: { what: 'Cut one ball out of another, 500,000 triangles each', from: 'two', blender: 'Manifold', also: ['boolean-exact'] },
  subdivide: { what: 'Subdivide 4 times, to 3.4 million quads', from: 'cage' },
  voxel: { what: 'Voxel remesh, 400 cells long', from: 'scan' },
  decimate: { what: 'Decimate 1 million triangles to 50,000', from: 'dense' },
  quads: { what: 'Retopologize 400,000 triangles to 5,000 quads', from: 'scan', blender: 'QuadriFlow' },
  unwrap: { what: 'Unwrap 20,000 triangles', from: 'light', blender: 'Smart UV Project' },
  carve: { what: 'Carve a boulder: 34 cuts, then a voxel remesh, 400 cells long', blender: 'Manifold' },
  asset: { what: 'That boulder, 1 million triangles, to a game asset: 20,000 triangles, UVs, a normal map of 2048 pixels', from: 'boulder', blender: 'Cycles, processor', also: ['asset-gpu'] },
  picture: { what: 'A picture of 1024 pixels, 400,000 triangles', blender: 'Workbench', also: ['picture-eevee'] },
}

const python = (script: string, args: string[]) => run(BLENDER, ['-b', '--factory-startup', '--python-exit-code', '1', '--python', join(HERE, script), '--', ...args], { maxBuffer: 1e8 })
const answer = <T>({ stdout }: { stdout: string }): T => {
  const line = stdout.split('\n').find((one) => one.startsWith('RESULT '))
  if (!line) throw new Error(`No result:\n${stdout.slice(-2000)}`)
  return JSON.parse(line.slice(7)) as T
}
const middle = (times: number[]) => Number(times.toSorted((a, b) => a - b)[times.length >> 1]!.toFixed(1))
/** In milliseconds: the middle one of the rounds; for `start` the whole life of the program. */
const timed = async (job: string, go: (rounds: number) => Promise<{ stdout: string }>) => {
  if (job !== 'start') return middle(answer<number[]>(await go(ROUNDS)))
  const times: number[] = []
  for (let round = 0; round < ROUNDS; round += 1) {
    const start = performance.now()
    await go(1)
    times.push(performance.now() - start)
  }
  return middle(times)
}

const OTHER: Record<string, string> = { 'boolean-exact': 'Exact', 'picture-eevee': 'EEVEE', 'asset-gpu': 'Cycles, graphics chip' }
/** In MB, over a life of the program in which it does the job once, opening the model included. */
const memory = ({ stdout }: { stdout: string }) => Math.round(Number(/^MEMORY (.+)$/m.exec(stdout)?.[1]))
const size = (path: string): number => (statSync(path).isDirectory() ? readdirSync(path, { withFileTypes: true }).reduce((sum, one) => sum + (one.isSymbolicLink() ? 0 : size(join(path, one.name))), 0) : statSync(path).size)
const mb = (bytes: number) => Math.round(bytes / 1e6)
/** What has to be on the disk to run each of them. */
const sizes = async () => {
  const [pack] = JSON.parse((await run('npm', ['pack', '--dry-run', '--json', '--ignore-scripts'], { cwd: join(HERE, '..'), maxBuffer: 1e8 })).stdout) as [{ size: number; unpackedSize: number }]
  const program = realpathSync(existsSync(BLENDER) ? BLENDER : (await run('which', [BLENDER])).stdout.trim())
  const all = program.includes('.app/') ? `${program.split('.app/')[0]}.app` : dirname(program)
  return { openSculpt: mb(pack.unpackedSize), 'openSculpt, to download': mb(pack.size), 'Node, which runs it': mb(size(realpathSync(process.execPath))), Blender: mb(size(all)) }
}

const asked = process.argv.slice(2)
const wrong = asked.find((name) => !JOBS[name])
if (wrong) throw new Error(`"${wrong}" is not one of: ${Object.keys(JOBS).join(', ')}.`)
const names = asked.length ? asked : Object.keys(JOBS)

type Measured = Record<string, number>
type Result = { what: string; ms: Record<string, number>; memory?: Record<string, number>; measured?: Record<string, Measured> }
const RESULTS = join(HERE, 'results.json')
const old = existsSync(RESULTS) ? (JSON.parse(readFileSync(RESULTS, 'utf8')) as { jobs: Record<string, Result> }).jobs : {}
const jobs: Record<string, Result> = {}

mkdirSync(FOLDER, { recursive: true })
if (!existsSync(join(FOLDER, 'two.obj'))) {
  console.log('Making the models...')
  await run(process.execPath, [join(HERE, 'inputs.ts'), FOLDER])
}
for (const name of names) {
  const { what, blender, also = [] } = JOBS[name]!
  const ms: Record<string, number> = { openSculpt: await timed(name, (rounds) => run(process.execPath, [join(HERE, 'opensculpt.ts'), name, String(rounds), FOLDER])) }
  ms[blender ? `Blender ${blender}` : 'Blender'] = await timed(name, (rounds) => python('blender.py', [name, String(rounds), FOLDER]))
  for (const other of also) ms[`Blender ${OTHER[other]}`] = await timed(other, (rounds) => python('blender.py', [other, String(rounds), FOLDER]))
  jobs[name] = { what, ms }
  console.log(what, Object.entries(ms).map(([who, time]) => `${who} ${time.toFixed(0)} ms`).join(', '))
}
await Promise.all(
  names.filter((name) => JOBS[name]!.from).map(async (name) => {
    const of = async (who: string) => answer<Measured>(await python('measure.py', [name, join(FOLDER, `${name}.${who}.obj`), join(FOLDER, `${JOBS[name]!.from}.obj`)]))
    const [openSculpt, Blender] = await Promise.all([of('opensculpt'), of('blender')])
    jobs[name]!.measured = { openSculpt, Blender }
    console.log(name, JSON.stringify(jobs[name]!.measured))
  }),
)
/* What a program holds in memory does not change when others run beside it, so these go four at a time. */
const left = [...names]
await Promise.all(
  [1, 2, 3, 4].map(async () => {
    for (let name = left.shift(); name; name = left.shift()) {
      const [ours, blenders] = [await run(process.execPath, [join(HERE, 'opensculpt.ts'), name, '1', FOLDER]), await python('blender.py', [name, '1', FOLDER])]
      jobs[name]!.memory = { openSculpt: memory(ours), Blender: memory(blenders) }
      console.log(name, JSON.stringify(jobs[name]!.memory), 'MB')
    }
  }),
)

const { stdout } = await run(BLENDER, ['--version'])
writeFileSync(RESULTS, `${JSON.stringify({ on: cpus()[0]?.model, node: process.version, blender: stdout.split('\n')[0], megabytes: await sizes(), jobs: Object.fromEntries(Object.keys(JOBS).flatMap((name) => jobs[name] ?? old[name] ? [[name, jobs[name] ?? old[name]]] : [])) }, null, 2)}\n`)
if (process.env.KEEP) console.log(`The files are in ${FOLDER}`)
else rmSync(FOLDER, { recursive: true })
