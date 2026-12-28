import type { Args, Engine } from '../engine.ts'
import { ABOUT, POLY_OP, POLY_SELECT, THROUGH, operationsOf, type Operation } from './polygon.ts'
import { VIEWS, type View } from './side-view.ts'
import { FILLER, SAME, wordsFor, type Words } from './words.ts'

/**
 * WHAT CAN BE DONE, from the engine's own list of its commands, so a command it gains is here the same day. Steps are held
 * against that list before anything runs: the engine itself ignores a setting it does not know, and an agent would believe it
 * had been followed.
 */
export type Setting = { name: string; type: 'string' | 'number' | 'bool'; description: string; required?: boolean; range?: readonly [least: number, most: number] }
/** `operations`: what its `op` can be, where each has settings of its own. `words`: what people call it, for the search. */
export type Command = { name: string; description: string; settings: ReadonlyArray<Setting>; operations?: ReadonlyMap<string, Operation>; words?: Words }
export type Catalog = ReadonlyMap<string, Command>

type Raw = {
  commands: ReadonlyArray<{ name: string; description: string; params: ReadonlyArray<{ name: string; type: string; description: string; required?: boolean }> }>
  /** What `poly_op op=list` answers. */
  operations?: string
}

/**
 * WHAT HAS A BETTER WAY HERE (opening, exporting, undo, retopology, merging: tools of their own), what belongs to a screen or a
 * person's own brushes, and what needs a recorded face.
 */
const LEFT_OUT = new Set(
  `open open_obj open_project save_project save_visible_parts save_obj export_glb export_usd export_fbx export_ply export_stl undo redo qremesh
   part_merge_down part_merge_visible brush_library brush_list brush_delete brush_rename brush_install vdm_delete reference_add reference_set reference_remove
   reference_pair xray channel_view part_folder_collapse tube_edit_curve tube_edit_curve_done forgesphere_preview face_take_bake face_take_clear face_weights
   face_landmarks_detect`.split(/\s+/),
)

/** A camera in 16 numbers, which nobody can write: a side is named instead. See `side-view.ts`. */
const MATRIX = 'view_proj'
/** Where that camera stands: only picking faces takes it. */
const EYE = 'eye'
const FROM: Setting = { name: 'view', type: 'string', description: `The side it is drawn from: ${VIEWS.join(', ')}. -1..1 reaches from edge to edge of the part. Default front.` }

/** RETOPOLOGIZE: `run.ts` runs it. */
export const RETOPO: Command = {
  name: 'retopologize',
  description:
    'Retopology: rebuild the part as a clean, low poly model of few, even polygons, with its colours and fine detail kept as pictures on the surface. It takes the place of the original, unless `keep_original`.',
  settings: [
    { name: 'polygons', type: 'number', description: 'About how many, 100 to 200000. Default 8000.' },
    { name: 'quads', type: 'bool', description: 'Four-sided polygons (default), or triangles.' },
    { name: 'all', type: 'bool', description: 'Everything that is shown, as one. Default: only the part.' },
    { name: 'keep_original', type: 'bool', description: 'Stand the result beside the original instead. Default false.' },
  ],
}

/** BUILD: parts from a short script (`make/`). */
export const BUILD: Command = {
  name: 'build',
  description:
    'Make a part, or several, from a short script: exact, light and closed, with every edge bevelled. For what is hard and made: furniture, weapons, machines, props. The script returns a shape, or shapes by name. A part of the same name is replaced. Without code, a new `shared` alone rebuilds the parts it changes.',
  settings: [
    { name: 'name', type: 'string', description: 'What the part is called. Not needed when the script returns shapes by name.' },
    { name: 'code', type: 'string', description: 'The script. It returns a shape, or { Name: shape, … }.' },
    { name: 'color', type: 'string', description: '"#rrggbb", for all of it that has no .color() of its own.' },
    { name: 'shared', type: 'string', description: 'Constants and functions this script and the later ones use. Kept until it is sent again.' },
  ],
}

/** Said of the two that make a shape from a picture, and not so: they take the place of the active part. */
const truly = (description: string) => description.replace('Replaces the scene.', 'It takes the place of the active part’s shape.')

export function catalogOf(raw: Raw): Catalog {
  const commands = new Map<string, Command>([RETOPO, BUILD].map((own) => [own.name, { ...own, words: wordsFor(own.name) }]))
  const operations = operationsOf(raw.operations ?? '')
  for (const { name, description, params } of raw.commands) {
    if (LEFT_OUT.has(name)) continue
    commands.set(name, {
      name,
      description: ABOUT[name] ?? truly(description),
      settings: params.map((one) =>
        one.name === MATRIX ? FROM : one.name === EYE ? THROUGH : { ...one, type: one.type === 'number' || one.type === 'bool' ? one.type : 'string' },
      ),
      words: wordsFor(name),
      ...(name === POLY_OP && operations.size ? { operations } : {}),
    })
  }
  return commands
}

export type Step = { do: string; /** The part it is about; without it, the active one. */ part?: string; with?: Record<string, unknown> }
/** `from`: the side a flat shape is drawn from, when it is not the front. `facing`: only what faces this side is picked. */
export type Checked = { ok: true; args: Args; from?: View; facing?: View } | { ok: false; why: string }

const no = (why: string): Checked => ({ ok: false, why })

/** A value as the setting wants it, or `null`: 3 is written as "3" now and then, and yes as "true"; points can come as a list. */
function fitted(value: unknown, type: Setting['type']): string | number | boolean | null {
  if (type === 'string') {
    if (Array.isArray(value)) return value.some(Array.isArray) ? value.map((one) => (Array.isArray(one) ? one.join(',') : String(one))).join(' | ') : value.join(',')
    return typeof value === 'object' || value === undefined ? null : String(value)
  }
  if (type === 'number') {
    const number = typeof value === 'string' && value.trim() ? Number(value) : value
    return typeof number === 'number' && Number.isFinite(number) ? number : null
  }
  if (typeof value === 'boolean') return value
  return value === 'true' || value === 1 ? true : value === 'false' || value === 0 ? false : null
}

const KIND = { string: 'text', number: 'a number', bool: 'true or false' } as const

export function checkStep(commands: Catalog, step: Step): Checked {
  const given = step.with ?? {}
  const command = commands.get(step.do)
  if (!command) return no(unknown(step.do, commands))
  const args: Args = {}
  let from: View | undefined
  let through = false
  const operation = command.operations?.get(String(given.op))
  if (command.operations && given.op !== undefined && given.op !== 'list' && !operation) return no(`"op" is one of: ${[...command.operations.keys()].join(', ')}.`)
  const settings = operation ? [...command.settings, ...operation.settings] : command.settings
  for (const [key, value] of Object.entries(given)) {
    const setting = settings.find((one) => one.name === key)
    if (!setting) return no(`There is no setting "${key}"${operation ? ` for ${operation.name}` : ''}. It takes: ${settings.map(named).join(' ') || 'nothing'}.`)
    if (value === undefined) continue // from code: the same as leaving it out
    const fits = fitted(value, setting.type)
    if (fits === null) return no(`"${key}" is ${KIND[setting.type]}.`)
    /* The engine would quietly take the nearest it can. */
    if (setting.range && typeof fits === 'number' && (fits < setting.range[0] || fits > setting.range[1])) return no(`"${key}" is from ${setting.range.join(' to ')}.`)
    if (setting === THROUGH) {
      through = fits === true
      continue
    }
    if (setting === FROM) {
      from = VIEWS.find((view) => view === String(fits).toLowerCase())
      if (!from) return no(`"view" is one of: ${VIEWS.join(', ')}.`)
      continue
    }
    args[key] = fits
  }
  const missing = command.settings.filter((one) => one.required && args[one.name] === undefined).map((one) => one.name)
  if (missing.length) return no(`It also needs: ${missing.join(', ')}.`)
  /* Points on the screen are "x y x y" here and "x,y,z | x,y,z" everywhere else: both are understood. */
  if (command.settings.includes(FROM) && typeof args.points === 'string') args.points = args.points.replace(/[,;|\s]+/g, ' ').trim()
  const facing = command.name === POLY_SELECT && args.op === 'rect' && !through ? { facing: from ?? 'front' } : {}
  return { ok: true, args, ...(from && from !== 'front' ? { from } : {}), ...facing }
}

function unknown(name: string, commands: Catalog): string {
  const near = search(commands, name.replace(/[._]/g, ' ')).slice(0, 4)
  return `There is no tool "${name}".${near.length ? ` Close to it: ${near.join(', ')}.` : ''}`
}

/** `!`: must be given. The type only where it is not a number, as most are. */
const named = ({ name, type, required }: Setting) => `${name}${required ? '!' : ''}${type === 'number' ? '' : type === 'bool' ? '?' : ':text'}`

/** "edges", "edge" and "edged" are one word, as are "body" and "bodies"; "ring" and "red" stay what they are. */
const stem = (word: string) =>
  word
    .replace(/(?<=...)(es|s)$/, '')
    .replace(/(?<=...)(ing|er|ed)$/, '')
    .replace(/(.)\1$/, '$1')
    .replace(/(?<=..)e$/, '')
    .replace(/y$/, 'i')
const wordsOf = (text: string) => (text.toLowerCase().match(/[a-z]+/g) ?? []).map(stem).filter((word) => word.length > 1)
const EMPTY = new Set(wordsOf(FILLER))
/** For a word, the others that say the same. */
const ALIKE = new Map<string, ReadonlySet<string>>()
for (const line of SAME) {
  const group = wordsOf(line)
  for (const word of group) ALIKE.set(word, new Set([...(ALIKE.get(word) ?? []), ...group].filter((one) => one !== word)))
}

/** The words of every tool, by how much each says about it. Worked out once: the list does not change. */
type Page = { name: string; words: ReadonlyArray<readonly [counts: number, words: ReadonlySet<string>]> }
const pages = new WeakMap<Catalog, ReadonlyArray<Page>>()
function pagesOf(catalog: Catalog): ReadonlyArray<Page> {
  const known = pages.get(catalog)
  if (known) return known
  const all = [...catalog.values()].map((one): Page => {
    const each: Array<[number, string]> = [
      [5, one.name],
      [4, one.words?.names ?? ''],
      [2, `${one.description} ${one.words?.about ?? ''}`],
      [0.5, one.settings.map((setting) => `${setting.name} ${setting.description}`).join(' ')],
    ]
    return { name: one.name, words: each.map(([counts, text]) => [counts, new Set(wordsOf(text))]) }
  })
  pages.set(catalog, all)
  return all
}

/** Names of the tools that fit the words best, the best first. */
export function search(catalog: Catalog, text: string): string[] {
  const wanted = [...new Set(wordsOf(text))].filter((word) => !EMPTY.has(word))
  const all = pagesOf(catalog)
  const has = (words: ReadonlySet<string>, word: string) => words.has(word) || (word.length > 3 && [...words].some((one) => one.startsWith(word)))
  const score = new Map<string, number>()
  for (const word of wanted) {
    const best = new Map<string, number>()
    for (const [said, share] of [[word, 1], ...[...(ALIKE.get(word) ?? [])].map((one) => [one, 0.6])] as Array<[string, number]>) {
      const hits = all.flatMap((one) => {
        const counts = one.words.find(([, words]) => has(words, said))?.[0] ?? 0
        return counts ? [{ one, counts }] : []
      })
      /* A word that is in every description says little about any of them. */
      const rare = Math.log((1 + all.length) / (1 + hits.filter(({ counts }) => counts > 0.5).length))
      for (const { one, counts } of hits) best.set(one.name, Math.max(best.get(one.name) ?? 0, share * rare * counts))
    }
    for (const [name, points] of best) score.set(name, (score.get(name) ?? 0) + points)
  }
  /* Equally good: the plainer one, `part_rename` before `part_folder_rename`. */
  return [...score]
    .filter(([, points]) => points > 0)
    .sort(([one, a], [two, b]) => b - a || one.length - two.length)
    .map(([name]) => name)
}

const cut = (text: string, max: number) => (text.length <= max ? text : `${text.slice(0, max).replace(/\s+\S*$/, '')}…`)

/** What the engine can do, as it says so itself. */
export function catalogFrom(engine: Engine): Catalog {
  const { commands } = engine.call({ op: 'catalog' }) as unknown as { commands: Parameters<typeof catalogOf>[0]['commands'] }
  return catalogOf({ commands, operations: engine.command(POLY_OP, { op: 'list' }).message })
}

/** Tools by their names, in full; or a search in short, with the settings to use the first few at once. */
export function describeTools(catalog: Catalog, { search: text = '', names = [] }: { search?: string; names?: ReadonlyArray<string> }): string {
  const out: string[] = []
  const lines = (settings: ReadonlyArray<Setting>) => settings.map((one) => `- ${named(one)} ${cut(one.description, 220)}`).join('\n')
  for (const name of names) {
    const command = catalog.get(name)
    if (!command) {
      out.push(unknown(name, catalog))
      continue
    }
    const each = [...(command.operations?.values() ?? [])].map((one) => `op=${one.name} (${one.works})${one.settings.length ? `\n${lines(one.settings)}` : ''}`)
    out.push([`${name}: ${cut(command.description, 600)}`, lines(command.settings) || '- no settings', ...each].join('\n'))
  }
  if (text) {
    const found = search(catalog, text).slice(0, 10)
    if (!found.length) out.push(`Nothing found for "${text}". Try other words.`)
    found.forEach((name, i) => {
      const { description, settings, operations } = catalog.get(name)!
      out.push(`${name}: ${cut(description, i < 4 ? 260 : 110)}${i < 4 && settings.length ? `\n  ${settings.map(named).join(' ')}` : ''}${i < 4 && operations ? `\n  op: ${[...operations.keys()].join(' ')}` : ''}`)
    })
    if (found.length) out.push('! must be given, ? true or false, :text text, else a number. Read one in full with names.')
  }
  return ownName(out.join('\n'))
}

/** The engine's messages know it by the name of the program it comes from. */
export const ownName = (text: string) => text.replaceAll('SculptForge', 'openSculpt')
