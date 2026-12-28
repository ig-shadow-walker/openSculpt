import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Reply } from '../engine.ts'
import { count, readOverview } from '../steps/scene-words.ts'
import { piecesOf, type Piece } from './pieces.ts'
import { HEX, readRecipe, type P3 } from './recipe.ts'
import { relaid } from './flats.ts'
import { bevelFor, boxOf, type Shell } from './shapes.ts'
import { describeLoose, looseOf, type Built, type Other } from './touching.ts'

/**
 * PARTS MADE BY CODE: a short script for what is hard and exact, beside sculpting for what is soft. What comes of the script are parts like any other: they can be
 * sculpted on, painted, merged and exported. A part of the same name is replaced, so one can be put right by itself.
 */
export type BuildArgs = { name?: string; code?: string; color?: string; shared?: string }
/** What this needs: the engine's commands, and somewhere to run a script (`sandbox.ts`). */
export type Bench = {
  command: (name: string, args?: Record<string, unknown>) => Reply
  runCode: (code: string, shared: string) => Promise<string>
}

const short = (value: number) => String(Number(value.toFixed(5)))

/** A file of a moment, for what goes to the engine and what comes back. */
function withFile<T>(use: (path: string) => T): T {
  const folder = mkdtempSync(join(tmpdir(), 'opensculpt-'))
  try {
    return use(join(folder, 'part.obj'))
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
}

/** OBJ, because it is the one kind that keeps four-sided faces, and a colour at every corner. */
export function objOf(shells: ReadonlyArray<Shell>, color?: string): string {
  const lines: string[] = []
  const coloured = Boolean(color) || shells.some((shell) => shell.color)
  let from = 1
  for (const shell of shells) {
    const hex = (shell.color ?? color ?? '#ffffff').slice(1)
    const wide = hex.length === 3 ? [...hex].map((one) => one + one).join('') : hex
    const paint = coloured ? ` ${[0, 2, 4].map((at) => short(parseInt(wide.slice(at, at + 2), 16) / 255)).join(' ')}` : ''
    for (const point of shell.points) lines.push(`v ${point.map(short).join(' ')}${paint}`)
    for (const face of shell.faces) lines.push(`f ${face.map((i) => i + from).join(' ')}`)
    from += shell.points.length
  }
  return `${lines.join('\n')}\n`
}

/** The other way: only the places and the faces, which is all that is asked of it. */
export function shellOf(obj: string): Shell {
  const out: Shell = { points: [], faces: [] }
  for (const line of obj.split('\n')) {
    const [kind, ...rest] = line.trim().split(/\s+/)
    if (kind === 'v') out.points.push([Number(rest[0]), Number(rest[1]), Number(rest[2])])
    if (kind === 'f') out.faces.push(rest.map((one) => parseInt(one, 10) - 1))
  }
  return out
}

type Recipe = ReturnType<typeof readRecipe>[number]
type Solids = Array<{ name: string; shells: Shell[] }>

const triangles = (shells: ReadonlyArray<Shell>) => shells.reduce((sum, { faces }) => sum + faces.reduce((all, face) => all + face.length - 2, 0), 0)
const three = (values: ReadonlyArray<number>) => values.map((value) => Number(value.toFixed(3))).join(',')

/** Names nobody gives a part. */
const CUTTING = ['Cutting: shape', 'Cutting: tool', 'Cutting: after'] as const

/** One script, and the parts that are still its own: a later one can have replaced some. */
type Script = { name: string; code: string; color?: string; parts: Map<string, string> }
type Made = { shells: Shell[]; box: ReturnType<typeof boxOf> }
type State = { shared: string; scripts: Script[]; made: Map<string, Made> }
const NOTHING = (): State => ({ shared: '', scripts: [], made: new Map() })

export class Maker {
  /** `shared`: what the scripts have in common. `made`: what was built and where, for the check on what hangs in the air. */
  private now = NOTHING()
  private before: State | null = null
  private bench: Bench
  constructor(bench: Bench) {
    this.bench = bench
  }

  /** What is known here, to be kept with the model it belongs to; and as it was kept, or nothing. */
  kept(): string {
    const { shared, scripts, made } = this.now
    return JSON.stringify({ shared, scripts: scripts.map((one) => ({ ...one, parts: [...one.parts] })), made: [...made] })
  }
  take(kept?: string) {
    this.now = NOTHING()
    this.before = null
    if (!kept) return
    const { shared, scripts, made } = JSON.parse(kept) as { shared: string; scripts: Array<Omit<Script, 'parts'> & { parts: Array<[string, string]> }>; made: Array<[string, Made]> }
    this.now = { shared, scripts: scripts.map((one) => ({ ...one, parts: new Map(one.parts) })), made: new Map(made) }
  }
  /** Steps begin, and steps that were taken back: what is known here goes back with the model. */
  mark() {
    const { shared, scripts, made } = this.now
    this.before = { shared, scripts: scripts.map((script) => ({ ...script, parts: new Map(script.parts) })), made: new Map(made) }
  }
  back() {
    if (this.before) this.now = this.before
    this.before = null
  }

  /**
   * It throws what went wrong before anything of the model is touched. Without `code` it is a change of
   * what the scripts share: each runs again, and the parts that come out otherwise take the place of those there are. So a
   * whole model follows one corrected measure, for the price of that line.
   */
  async build({ name = '', code, color, shared }: BuildArgs): Promise<string> {
    if (color !== undefined && !HEX.test(color)) throw new Error(`"color" is written as "#8a5a33", not "${color}".`)
    const common = shared ?? this.now.shared
    if (code === undefined) return this.again(common, shared !== undefined)
    const script: Script = { name: name.trim(), code, color, parts: new Map() }
    const wanted = await this.recipes(script, common)
    const told = this.place(this.solids(wanted), color)
    for (const one of wanted) {
      for (const other of this.now.scripts) other.parts.delete(one.name)
      script.parts.set(one.name, JSON.stringify(one.node))
    }
    this.now.shared = common
    this.now.scripts = [...this.now.scripts.filter(({ parts }) => parts.size), script]
    return told
  }

  private async again(common: string, changed: boolean): Promise<string> {
    if (!changed) throw new Error('Give the "code", or a new "shared" for the parts there are.')
    const there: Array<[Script, Recipe[], Solids]> = []
    for (const script of this.now.scripts) {
      const others: Recipe[] = []
      for (const one of await this.recipes(script, common)) {
        const was = script.parts.get(one.name)
        /* Deleted, merged into another or renamed since: not to come back. */
        if (was !== undefined && was !== JSON.stringify(one.node) && this.bench.command('part_select', { name: one.name }).ok) others.push(one)
      }
      if (others.length) there.push([script, others, this.solids(others)])
    }
    if (!there.length) throw new Error(this.now.scripts.length ? 'No part comes out any different with that "shared".' : 'Nothing was built yet: give the "code".')
    const told: string[] = []
    for (const [script, others, ready] of there) {
      told.push(this.place(ready, script.color))
      for (const one of others) script.parts.set(one.name, JSON.stringify(one.node))
    }
    this.now.shared = common
    return told.join(' ')
  }

  private async recipes({ name, code }: Script, common: string): Promise<Recipe[]> {
    const parts = readRecipe(await this.bench.runCode(code, common)).map((part) => ({ ...part, name: part.name || name }))
    if (parts.some((part) => !part.name)) throw new Error('Give the part a "name".')
    return parts
  }

  /** All that can still go wrong is done here, before the first part is put down or replaced. */
  private solids(parts: ReadonlyArray<Recipe>): Solids {
    const ready: Solids = []
    try {
      for (const { name, node } of parts) {
        const shells: Shell[] = []
        for (const piece of piecesOf(node)) shells.push(piece.tools.length ? this.cutOut(piece) : piece.solid)
        ready.push({ name, shells })
      }
      return ready
    } catch (error) {
      this.sweep()
      throw error
    }
  }
  private place(ready: Solids, color?: string): string {
    const told: string[] = []
    for (const { name, shells } of ready) {
      this.put(name, shells, color)
      const box = boxOf(shells.flatMap(({ points }) => points))
      this.now.made.set(name, { shells, box })
      told.push(`${name}: size ${three(box.high.map((v, k) => v - box.low[k]!))}, centre ${three(box.high.map((v, k) => (v + box.low[k]!) / 2))}, ${count(triangles(shells))} triangles`)
    }
    return `${told.join('; ')}.`
  }

  /** After the last step of a call. `overview`: the engine's own words on what there is now. */
  hanging(overview: string): string {
    const built: Built[] = []
    const others: Other[] = []
    for (const { name, place, more } of readOverview(overview).parts) {
      const at = /^size (\S+), centre (\S+)$/.exec(place)?.slice(1).map((one) => one.split(',').map(Number))
      if (!at || /\bhidden\b/.test(more)) continue
      const [size, centre] = at as [number[], number[]]
      const [low, high] = [centre.map((v, k) => v - size[k]! / 2), centre.map((v, k) => v + size[k]! / 2)] as unknown as [P3, P3]
      const known = this.now.made.get(name)
      /* Moved, sculpted or fitted since: where its pieces are now is not known here, only the whole. */
      const same = known && low.every((v, k) => Math.abs(v - known.box.low[k]!) < 0.004 && Math.abs(high[k]! - known.box.high[k]!) < 0.004)
      if (same) built.push({ part: name, shells: known.shells })
      else others.push({ part: name, box: { low, high } })
    }
    return built.length ? describeLoose(looseOf(built, others)) : ''
  }

  private run(name: string, args: Record<string, unknown> = {}): Reply {
    const reply = this.bench.command(name, args)
    if (!reply.ok) throw new Error(reply.message || 'It could not be added to the model.')
    return reply
  }
  private append(name: string, shells: ReadonlyArray<Shell>, color?: string) {
    withFile((path) => {
      writeFileSync(path, objOf(shells, color))
      this.run('part_append', { path, name, unit: 'm', keep_winding: true })
    })
  }
  private remove(name: string) {
    this.run('part_select', { name })
    this.run('part_delete')
  }
  /** The active part, as the engine has it. */
  private taken(): Shell {
    return withFile((path) => {
      this.run('save_obj', { path, only_active: true })
      return shellOf(readFileSync(path, 'utf8'))
    })
  }

  /** The engine does the cutting, on parts that are there for that long; its cuts are exact and leave a closed solid. */
  private cutOut({ solid, tools }: Piece): Shell {
    const [shape, tool, after] = CUTTING
    this.append(shape, [solid])
    /* It writes a file in the units the scene was opened in: how that compares is seen on what it was just given. */
    const [was, now] = [boxOf(solid.points), boxOf(this.taken().points)]
    const units = (now.high[0] - now.low[0]) / (was.high[0] - was.low[0])
    for (const [i, one] of tools.entries()) {
      this.append(tool, [one])
      const cut = this.bench.command('boolean_parts', { op: 'subtract', a: shape, b: tool, voxel_fallback: false })
      if (!cut.ok) throw new Error(`cut: tool ${i + 1} could not be cut away. ${cut.message}`)
      this.run('part_rename', { to: after })
      this.remove(shape)
      this.remove(tool)
      this.run('part_select', { name: after })
      this.run('part_rename', { to: shape })
    }
    const { points, faces } = this.taken()
    this.remove(shape)
    const cut: Shell = { points: points.map((p): P3 => [p[0] / units, p[1] / units, p[2] / units]), faces, ...(solid.color ? { color: solid.color } : {}) }
    const { low, high } = boxOf(solid.points)
    return relaid(cut, [solid, ...tools].flatMap(({ flats = [] }) => flats), bevelFor(Math.min(...high.map((v, k) => v - low[k]!))))
  }
  /** What a cut that failed left lying about. */
  private sweep() {
    for (const name of CUTTING) if (this.bench.command('part_select', { name }).ok) this.bench.command('part_delete')
  }

  private put(name: string, shells: ReadonlyArray<Shell>, color?: string) {
    /* The one it replaces steps aside first: it cannot go while it is the only part there is. */
    const old = `${name} (before)`
    const replaces = this.bench.command('part_select', { name }).ok
    if (replaces) this.run('part_rename', { to: old })
    this.append(name, shells, color)
    if (!replaces) return
    this.remove(old)
    this.run('part_select', { name })
  }
}
