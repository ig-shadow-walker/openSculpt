#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { serve } from '../mcp/server.ts'
import { pathOf } from '../project.ts'
import { Session, TOOLS, runTool, type Answer } from '../tools.ts'
import { VERSION } from '../version.ts'
import { doctor } from './doctor.ts'
import { AGENTS, found, guide, installMcp, installSkills, removeSkills, type Agent } from './skills.ts'

const HELP = `openSculpt ${VERSION}: digital sculpting without a window, for agents and scripts.

  opensculpt new chest                      start a sculpt: the folder chest.sculpt
  opensculpt run steps.json --look front    run steps on it (a file, JSON, or - for standard input)
  opensculpt do stroke radius=0.2 points="0,0,1 | 0,0.2,1"   one step
  opensculpt build Lid lid.js --shared sizes.js              a part from a script
  opensculpt tools hair strands             find an engine tool; --name to read one in full
  opensculpt look front three_quarter -o look.jpg
  opensculpt state

  opensculpt picture reference.png          give it a picture, and measure it
  opensculpt zoom 1 0.2,0,0.6,0.4           an enlarged piece of picture 1
  opensculpt compare 1 --yaw 0 [--fit] [--overlay]
  opensculpt from-pictures Bust 1=front 2=facing_left --symmetric
  opensculpt paint-view front               save a view, to paint over it
  opensculpt paint front painted.png [--under] [--last]
  opensculpt merge Lid="Lid,Band 1,Band 2" Base="Base,Feet"

  opensculpt undo [n] | redo [n]
  opensculpt import model.glb [--beside]
  opensculpt export chest.glb [--mode parts|merge|fuse] [--part Lid]

  opensculpt retopologize in.glb out.glb --polygons 8000 [--triangles]
  opensculpt unwrap in.glb out.glb
  opensculpt watertight in.glb out.glb

  opensculpt setup [claude] [codex] [cursor] [--mcp] [--project]   teach your agents
  opensculpt mcp                            the MCP server, on standard input and output
  opensculpt call <tool> '<json>'           any tool of the MCP server
  opensculpt guide | doctor | --version

  -p, --sculpt <folder>   which sculpt. Without it: the only one in this folder, or $OPENSCULPT_PROJECT
  -o, --out <file>        where a picture goes. Without it: into the sculpt's folder
  --json                  answers as JSON
`

const parse = (args: string[]) => parseArgs({
  allowPositionals: true,
  strict: true,
  args,
  options: {
    help: { type: 'boolean', short: 'h' },
    version: { type: 'boolean', short: 'v' },
    sculpt: { type: 'string', short: 'p' },
    out: { type: 'string', short: 'o' },
    json: { type: 'boolean' },
    label: { type: 'string' },
    look: { type: 'string' },
    part: { type: 'string' },
    name: { type: 'boolean' },
    shared: { type: 'string' },
    color: { type: 'string' },
    focus: { type: 'string' },
    radius: { type: 'string' },
    marks: { type: 'boolean' },
    wire: { type: 'boolean' },
    clay: { type: 'boolean' },
    drawn: { type: 'boolean' },
    compare: { type: 'string' },
    yaw: { type: 'string' },
    pitch: { type: 'string' },
    fit: { type: 'boolean' },
    overlay: { type: 'boolean' },
    symmetric: { type: 'boolean' },
    size: { type: 'string' },
    under: { type: 'boolean' },
    last: { type: 'boolean' },
    texture: { type: 'string' },
    beside: { type: 'boolean' },
    mode: { type: 'string' },
    polygons: { type: 'string' },
    triangles: { type: 'boolean' },
    'no-bake': { type: 'boolean' },
    detail: { type: 'string' },
    rebuild: { type: 'boolean' },
    mcp: { type: 'boolean' },
    project: { type: 'boolean' },
    remove: { type: 'boolean' },
  },
})
/* "--yaw -90": what follows is a number, not another option. */
const typed = process.argv.slice(2).reduce<string[]>((all, one) => (/^-[\d.]/.test(one) && /^--[a-z-]+$/.test(all.at(-1) ?? '') ? [...all.slice(0, -1), `${all.at(-1)}=${one}`] : [...all, one]), [])
function options(): ReturnType<typeof parse> {
  try {
    return parse(typed)
  } catch (error) {
    console.error(`${(error as Error).message.split('\n')[0]!.replace(/\.?$/, '.')} "opensculpt --help" shows what there is.`)
    process.exit(1)
  }
}
const { values: flags, positionals } = options()
type Rec = Record<string, unknown>

const number = (text: string | undefined, what: string) => {
  if (text === undefined) return undefined
  if (text.trim() === '' || !Number.isFinite(Number(text))) throw new Error(`${what} must be a number, not "${text}".`)
  return Number(text)
}
const numbers = (text: string | undefined, what: string) => text?.split(/[\s,]+/).map((one) => number(one, what)!)
const words = (text: string | undefined) => text?.split(',').map((one) => one.trim()).filter(Boolean)
const need = (value: string | undefined, what: string) => {
  if (!value) throw new Error(`Say ${what}. "opensculpt --help" shows how.`)
  return value
}
/** Only what was given. */
const given = (all: Rec): Rec => Object.fromEntries(Object.entries(all).filter(([, value]) => value !== undefined))

function json(from: string): unknown {
  const text = from === '-' ? readFileSync(0, 'utf8') : /^\s*[[{]/.test(from) ? from : readFileSync(pathOf(from), 'utf8')
  try {
    return JSON.parse(text)
  } catch (error) {
    throw new Error(`That is not JSON: ${(error as Error).message}`)
  }
}
/** radius=0.2 symmetry=x low_poly=true */
function settings(pairs: ReadonlyArray<string>): Rec {
  return Object.fromEntries(
    pairs.map((pair) => {
      const at = pair.indexOf('=')
      if (at < 1) throw new Error(`"${pair}" is not a setting: write name=value.`)
      const value = pair.slice(at + 1)
      return [pair.slice(0, at), value === 'true' ? true : value === 'false' ? false : value.trim() !== '' && Number.isFinite(Number(value)) ? Number(value) : value]
    }),
  )
}
const against = (picture: string | undefined) =>
  picture === undefined ? undefined : given({ picture: number(picture, 'The picture'), yaw: number(flags.yaw, '--yaw'), pitch: number(flags.pitch, '--pitch'), fit: flags.fit, overlay: flags.overlay })
const after = () => given({ label: flags.label, look: words(flags.look), compare: against(flags.compare) })
const code = (from: string) => (existsSync(pathOf(from)) ? readFileSync(pathOf(from), 'utf8') : from === '-' ? readFileSync(0, 'utf8') : from)
const file = (kind: string, [from, to]: string[], more: Rec) => ['convert_model', given({ job: kind, from: pathOf(need(from, 'which file')), to: pathOf(need(to, 'where the result goes')), bake: flags['no-bake'] ? false : undefined, ...more })] as const

/** What each command calls. The tools do the work, so the command line and the MCP server can do the same. */
const COMMANDS: Readonly<Record<string, (args: string[]) => readonly [string, unknown]>> = {
  new: ([path]) => ['open_project', { path: pathOf(need(path, 'what to call it')) }],
  open: ([path]) => ['open_project', { path: pathOf(need(path, 'which one')) }],
  state: () => ['state', {}],
  run: ([from]) => {
    const what = json(need(from, 'which steps'))
    return ['sculpt', { ...(Array.isArray(what) ? { steps: what } : (what as Rec)), ...after() }]
  },
  do: ([tool, ...pairs]) => ['sculpt', { steps: [given({ do: need(tool, 'which tool'), part: flags.part, with: settings(pairs) })], ...after() }],
  build: ([name, from]) => [
    'sculpt',
    {
      steps: [{ do: 'build', with: given({ name, code: from && code(from), shared: flags.shared && code(flags.shared), color: flags.color }) }],
      ...after(),
    },
  ],
  tools: (args) => ['find_tool', flags.name ? { names: args } : { search: args.join(' ') }],
  look: (views) => ['look', given({ views: views.length ? views.flatMap((one) => words(one)!) : undefined, focus: numbers(flags.focus, '--focus'), radius: number(flags.radius, '--radius'), marks: flags.marks, wire: flags.wire, clay: flags.clay })],
  picture: ([path]) => (/^\d+$/.test(path ?? '') ? ['measure_picture', { picture: Number(path) }] : ['add_picture', given({ path: pathOf(need(path, 'which file')), drawn: flags.drawn })]),
  zoom: ([picture, region]) => ['measure_picture', { picture: number(need(picture, 'which picture'), 'The picture'), region: numbers(need(region, 'which piece: left,top,right,bottom from 0 to 1'), 'The piece') }],
  compare: ([picture]) => ['compare', against(need(picture, 'which picture'))],
  'from-pictures': ([name, ...pairs]) => [
    'build_from_pictures',
    given({ name: need(name, 'what to call it'), symmetric: flags.symmetric, pictures: Object.entries(settings(pairs)).map(([picture, side]) => ({ picture: Number(picture), side })) }),
  ],
  'paint-view': ([view]) => ['view_to_paint', given({ view: need(view, 'which side'), size: number(flags.size, '--size'), clay: flags.clay })],
  paint: ([view, path]) => [
    'paint_from_picture',
    given({ view: need(view, 'which side'), path: pathOf(need(path, 'which picture')), part: flags.part, under: flags.under, last: flags.last, texture: number(flags.texture, '--texture') }),
  ],
  merge: (pairs) => ['merge_parts', { groups: Object.entries(settings(pairs)).map(([name, parts]) => ({ name, parts: words(String(parts)) })) }],
  undo: ([steps]) => ['undo', given({ steps: number(steps, 'How many') })],
  redo: ([steps]) => ['redo', given({ steps: number(steps, 'How many') })],
  import: ([path]) => ['import_model', given({ path: pathOf(need(path, 'which file')), beside: flags.beside })],
  export: ([path]) => ['export_model', given({ path: pathOf(need(path, 'where to')), mode: flags.mode, part: flags.part })],
  retopologize: (args) => file('retopologize', args, { polygons: number(flags.polygons, '--polygons'), quads: flags.triangles ? false : undefined }),
  unwrap: (args) => file('unwrap', args, {}),
  watertight: (args) => file('watertight', args, { bake: undefined, detail: number(flags.detail, '--detail'), rebuild: flags.rebuild }),
  call: ([tool, input]) => [need(tool, `which tool: ${TOOLS.map((one) => one.name).join(', ')}`), input === undefined ? {} : json(input)],
}

function setup(names: string[]): string {
  const wrong = names.find((name) => !AGENTS.includes(name as Agent))
  if (wrong) throw new Error(`"${wrong}" is not one of: ${AGENTS.join(', ')}.`)
  const project = flags.project ? process.cwd() : undefined
  if (flags.remove) {
    const gone = removeSkills({ project })
    return gone.length ? `Removed ${gone.join(', ')}.` : 'There was nothing to remove.'
  }
  const agents = names.length ? (names as Agent[]) : found()
  if (!agents.length) return `None of ${AGENTS.join(', ')} was found on this computer. Name the one to set up: opensculpt setup claude`
  return ['The skills are in place:', ...installSkills(agents, { project }), ...(flags.mcp ? ['The MCP server:', ...agents.map((agent) => installMcp(agent))] : []), 'Start a new session of your agent, and ask it to sculpt something.'].join('\n')
}

async function print(session: Session, tool: string, { text, picture, failed }: Answer) {
  let shown: string | undefined
  if (picture) {
    const sculpt = await session.sculpt()
    shown = flags.out ? pathOf(flags.out) : join(sculpt.project.folder, `${tool === 'sculpt' ? 'look' : tool.split('_')[0]}.jpg`)
    sculpt.engine.write(picture, shown)
  }
  if (flags.json) console.log(JSON.stringify({ ok: !failed, text, ...(shown ? { picture: shown } : {}) }))
  else {
    if (text) (failed ? console.error : console.log)(text)
    if (shown) console.log(`Picture: ${shown}`)
  }
  if (failed) process.exitCode = 1
}

async function main() {
  const [command, ...args] = positionals
  if (flags.version) return console.log(VERSION)
  if (flags.help || !command || command === 'help') return console.log(HELP)
  if (command === 'guide') return console.log(guide())
  if (command === 'setup') return console.log(setup(args))
  if (command === 'doctor') return console.log(await doctor())
  const session = new Session(flags.sculpt)
  if (command === 'mcp') return serve(session, guide)
  const make = Object.hasOwn(COMMANDS, command) ? COMMANDS[command] : undefined
  if (!make) throw new Error(`There is no command "${command}". "opensculpt --help" shows them all.`)
  const [tool, input] = make(args)
  await print(session, tool, await runTool(session, tool, input))
  session.close()
}

main().catch((error: unknown) => {
  const text = error instanceof Error ? error.message : String(error)
  if (flags.json) console.log(JSON.stringify({ ok: false, text }))
  else console.error(text)
  process.exitCode = 1
})
