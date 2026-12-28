import { copyFileSync, existsSync, mkdirSync } from 'node:fs'
import { dirname, extname } from 'node:path'
import { Engine } from './engine.ts'
import { pathOf } from './project.ts'
import { count } from './steps/scene-words.ts'

/** ONE FILE IN, A BETTER ONE OUT, without a sculpt around it. */
export type Convert =
  | { job: 'retopologize'; /** About how many polygons. */ polygons?: number; /** Quads, or triangles. */ quads?: boolean; /** Keeps the colours, as a texture. */ bake?: boolean }
  | { job: 'unwrap'; /** Moves the texture along. */ bake?: boolean }
  | { job: 'watertight'; /** Cells along the longest side of the closed surface: 64 to 512. */ detail?: number; /** Makes the whole surface anew, also where it could be closed as it is. */ rebuild?: boolean }

type Counts = { polygons: number; quads: number }
const SAID = { retopologize: 'A clean mesh', unwrap: 'Laid out flat', watertight: 'Closed' }
const WRITES = ['.glb', '.fbx', '.obj', '.stl']

export async function convert(from: string, to: string, { job, ...options }: Convert, engine?: Engine): Promise<string> {
  const [path, out] = [pathOf(from), pathOf(to)]
  if (!SAID[job]) throw new Error(`"job" is one of: ${Object.keys(SAID).join(', ')}.`)
  if (!existsSync(path)) throw new Error(`There is no file ${path}.`)
  if (!WRITES.includes(extname(out).toLowerCase())) throw new Error('It writes glb, fbx, obj and stl files.')
  mkdirSync(dirname(out), { recursive: true })
  const reply = (engine ?? (await Engine.open())).call({ op: 'job', job, path, to: out, ...options })
  if (!reply.ok) throw new Error(reply.message || 'It did not work, and the engine gave no reason.')
  if (reply.already) {
    if (extname(out).toLowerCase() !== extname(path).toLowerCase()) return `${path} is closed already, so nothing was written.`
    if (out !== path) copyFileSync(path, out)
    return `It was closed already: ${out} is the same file.`
  }
  const [before, after] = [reply.before as Counts, reply.after as Counts]
  return `${SAID[job]}: ${count(before.polygons)} polygons before, ${count(after.polygons)} now${after.quads ? `, ${count(after.quads)} of them quads` : ''}. ${out}`
}
