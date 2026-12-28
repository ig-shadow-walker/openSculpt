import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { convert, type Convert } from './convert.ts'
import { Engine } from './engine.ts'
import type { Picture } from './picture.ts'
import { Project, pathOf } from './project.ts'
import { LOOKS } from './see/look.ts'
import { Sculpt, type Against, type ExportMode, type FromPictures, type Paint, type Ran } from './sculpt.ts'
import { catalogFrom, describeTools, type Step } from './steps/catalog.ts'
import type { Group } from './steps/merge.ts'

/**
 * THE TOOLS AN AGENT WORKS WITH, each said once, for the MCP server and the command line alike.
 *
 * The engine has some 350 tools of its own. Their descriptions would be a small book in front of every request, so there is one
 * tool that runs any of them (`sculpt`) and one that looks them up (`find_tool`).
 */
export type Schema = {
  type: 'object' | 'array' | 'string' | 'number' | 'integer' | 'boolean'
  description?: string
  enum?: ReadonlyArray<string>
  properties?: Readonly<Record<string, Schema>>
  required?: ReadonlyArray<string>
  items?: Schema
  minItems?: number
  maxItems?: number
  minimum?: number
  maximum?: number
  additionalProperties?: boolean
}
export type Answer = { text: string; picture?: Picture; /** It did not do what it was asked. */ failed?: boolean }
export type Tool = {
  name: string
  description: string
  schema: Schema & { type: 'object' }
  /** It changes nothing. */
  reads?: boolean
  run: (session: Session, input: never) => Promise<Answer>
}

const ENV = 'OPENSCULPT_PROJECT'

/** The sculpt the tools are about: one at a time. */
export class Session {
  private now: Sculpt | null = null
  private engine: Promise<Engine> | null = null
  private wanted: string | undefined
  constructor(path?: string) {
    this.wanted = path
  }

  /** The one that is open; otherwise the one that was named, or the only one in this folder. */
  async sculpt(): Promise<Sculpt> {
    return this.now ?? this.open(this.wanted ?? process.env[ENV] ?? onlyOne())
  }
  async open(path: string): Promise<Sculpt> {
    if (this.now?.project.folder === Project.folderOf(pathOf(path))) return this.now
    this.now?.close()
    this.now = null
    return (this.now = await Sculpt.open(path, await this.core()))
  }
  /** The engine itself. One is enough for everything: each has its own threads and its own memory. */
  core(): Promise<Engine> {
    return (this.engine ??= Engine.open())
  }
  close() {
    this.now?.close()
    this.now = null
  }
}

function onlyOne(): string {
  const there = readdirSync(process.cwd(), { withFileTypes: true }).filter((one) => one.isDirectory() && Project.isOne(join(process.cwd(), one.name)))
  if (there.length === 1) return join(process.cwd(), there[0]!.name)
  throw new Error(there.length ? `There are several sculpts here: ${there.map((one) => one.name).join(', ')}. Say which one to open.` : 'No sculpt is open. Open one first, by its path: it is made when it is not there yet.')
}

const text = (description: string): Schema => ({ type: 'string', description })
const yes = (description: string): Schema => ({ type: 'boolean', description })
const VIEW: Schema = { type: 'string', enum: LOOKS }
const NUMBERED: Schema = { type: 'integer', minimum: 1, description: 'Its number.' }

/** How a picture is held against the model: a tool of its own, and part of `sculpt`. */
const AGAINST: Readonly<Record<string, Schema>> = {
  picture: NUMBERED,
  yaw: { type: 'number', minimum: -180, maximum: 360, description: 'Where the picture was taken from, in degrees: 0 the front, 90 from +X (the `right` view), 180 behind. Default 0.' },
  pitch: { type: 'number', minimum: -90, maximum: 90, description: 'Above (+) or below (-) the model. Default 0.' },
  fit: yes('First pull the whole model onto the picture’s outline. A change of its own in the history. It moves what is there and cannot add what is missing.'),
  overlay: yes('Also return the picture and the model side by side, the outline drawn on the model.'),
}
const object = (properties: Readonly<Record<string, Schema>>, required: ReadonlyArray<string> = [], description?: string) =>
  ({ type: 'object', properties, required, additionalProperties: false, ...(description ? { description } : {}) }) as const

const tool = <Input>(one: Omit<Tool, 'run'> & { run: (session: Session, input: Input) => Promise<Answer> }): Tool => one as unknown as Tool

export const TOOLS: ReadonlyArray<Tool> = [
  tool<{ path: string }>({
    name: 'open_project',
    description:
      'Open a sculpt, or start one: a folder `<name>.sculpt` that keeps the model, its history and its pictures. Made when it is not there yet. Everything after this is about it. Says what is in it.',
    schema: object({ path: text('Where it is, or goes: an absolute path is safest.') }, ['path']),
    run: async (session, { path }) => ({ text: await state(await session.open(path)) }),
  }),
  tool<{ label?: string; steps: Step[]; compare?: Against; look?: string[] }>({
    name: 'sculpt',
    description:
      'Run steps on the model, in order. Together they are one change; if one fails, all of them are taken back and you are told why (a `build` that fails costs only itself). Put everything you already know into one call.',
    schema: object(
      {
        label: text('What this does, for the history: 2-5 plain words, such as "Shaping the barrel".'),
        steps: {
          type: 'array',
          minItems: 1,
          maxItems: 60,
          items: object(
            {
              do: text('A tool’s name (see find_tool), `build` for parts from a script, or `set` to change the brush and material sliders.'),
              part: text('The part it works on, by name. Leave out for the active part.'),
              with: { type: 'object', description: 'Its settings, by name.', additionalProperties: true },
            },
            ['do'],
          ),
        },
        compare: object(AGAINST, ['picture'], 'Then hold the result against a picture, as the compare tool does. Saves a round.'),
        look: { type: 'array', items: VIEW, minItems: 1, maxItems: 6, description: 'Also return one picture of the result from these sides.' },
      },
      ['steps'],
    ),
    run: async (session, { steps, ...options }) => describeRun(await (await session.sculpt()).run(steps, options)),
  }),
  tool<{ search?: string; names?: string[] }>({
    name: 'find_tool',
    description: 'Look up the engine’s tools for `sculpt` steps, with their settings: several hundred, for everything it can do. Give words to search for, or exact names to read in full.',
    schema: object({ search: text('For example "hair strands".'), names: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 12 } }),
    reads: true,
    run: async (session, what) => {
      if (!what.search && !what.names?.length) throw new Error('Give words to search for, or names to read.')
      return { text: describeTools(catalogFrom(await session.core()), what) }
    },
  }),
  tool<{ views?: string[]; focus?: number[]; radius?: number; marks?: boolean; wire?: boolean; clay?: boolean }>({
    name: 'look',
    description: 'See the model: one picture with up to six sides in it. Costs far more than reading numbers, so look when a stage is done.',
    schema: object({
      views: { type: 'array', items: VIEW, minItems: 1, maxItems: 6, description: 'Default three_quarter.' },
      focus: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3, description: 'A close-up around this point, x,y,z.' },
      radius: { type: 'number', minimum: 0.0001, description: 'How much around `focus` to show, in scene units.' },
      marks: yes('Show the mask and the face groups too.'),
      wire: yes('Show the edges of its polygons.'),
      clay: yes('Form alone, without colours.'),
    }),
    reads: true,
    run: async (session, at) => ({ text: '', picture: await (await session.sculpt()).look(at) }),
  }),
  tool<Record<string, never>>({
    name: 'state',
    description: 'What there is now: every part with its size, place and triangles, the pictures, and the last changes.',
    schema: object({}),
    reads: true,
    run: async (session) => ({ text: await state(await session.sculpt()) }),
  }),
  tool<{ path: string; drawn?: boolean }>({
    name: 'add_picture',
    description:
      'Give the sculpt a picture to work after (png, jpg, bmp, tga, gif, psd). It gets a number, and is measured: the outline in numbers, how near each part of it is, its colours. Best on a plain background.',
    schema: object({ path: text('The file.'), drawn: yes('It was made from another picture, by an image model. Where the two disagree, the real one counts.') }, ['path']),
    run: async (session, { path, drawn }) => {
      const picture = await (await session.sculpt()).addPicture(path, { drawn })
      return { text: `Picture ${picture.number} (${picture.path}):\n${picture.text}` }
    },
  }),
  tool<{ picture: number; region?: number[] }>({
    name: 'measure_picture',
    description: 'An enlarged piece of a picture (`region`), to see a detail. Without it, the numbers that came with the picture once more.',
    schema: object(
      { picture: NUMBERED, region: { type: 'array', items: { type: 'number', minimum: 0, maximum: 1 }, minItems: 4, maxItems: 4, description: 'left, top, right, bottom as shares of the picture.' } },
      ['picture'],
    ),
    reads: true,
    run: async (session, { picture, region }) => (await session.sculpt()).measurePicture(picture, region),
  }),
  tool<Against>({
    name: 'compare',
    description:
      'Hold the model against a picture, seen from the same side: how well the outlines match, where the model is too wide, too narrow or missing something, and what should come forward or go back, in scene units. With `fit` it changes the model.',
    schema: object(AGAINST, ['picture']),
    run: async (session, to) => {
      const { text: said, picture } = await (await session.sculpt()).compare(to)
      return { text: said, picture }
    },
  }),
  tool<FromPictures>({
    name: 'build_from_pictures',
    description:
      'Turn pictures of one thing into a closed, coloured model to sculpt on: 2 tall, around 0,0,0. It needs the front or the back, and one side. When something is missing it says which side, and gives a prompt for an image model to draw it with. Returns how close each side came. Call it again with other sides to put a mistake right: a part of the same name is replaced.',
    schema: object(
      {
        name: text('What to call the part.'),
        pictures: {
          type: 'array',
          minItems: 1,
          maxItems: 8,
          items: object(
            {
              picture: NUMBERED,
              side: {
                type: 'string',
                enum: ['front', 'back', 'facing_left', 'facing_right', 'angled'],
                description: 'facing_left: a side view, the front of the thing points to the left edge of the picture. angled: anything not straight from one side.',
              },
            },
            ['picture', 'side'],
          ),
        },
        symmetric: yes('Its left and right half mirror each other, pose included. One side is enough then.'),
      },
      ['name', 'pictures'],
    ),
    run: async (session, input) => (await session.sculpt()).buildFromPictures(input),
  }),
  tool<{ view: string; size?: number; clay?: boolean }>({
    name: 'view_to_paint',
    description:
      'Save a clean picture of the model from one side, for an image model (or anything else) to paint over: same outline, new surface. Then give the painted picture to paint_from_picture, with the same `view`. Do not change the shape in between.',
    schema: object({ view: VIEW, size: { type: 'integer', minimum: 256, maximum: 4096, description: 'Pixels a side. Default 1024.' }, clay: yes('Without the colours it has now.') }, ['view']),
    run: async (session, { view, ...options }) => ({ text: `Saved ${(await (await session.sculpt()).viewToPaint(view, options)).path}` }),
  }),
  tool<Paint>({
    name: 'paint_from_picture',
    description:
      'Colour the model with a picture that was painted over one of its views (view_to_paint). It goes into a texture, on a paint layer of its own. For all around: the front first, then the other sides with `under`, the last one with `last` too.',
    schema: object(
      {
        view: VIEW,
        path: text('The painted picture.'),
        part: text('Only this part. Without it, everything the picture shows.'),
        under: yes('Only fill what the pictures before left. For the second side and on.'),
        last: yes('No more sides follow: what no picture showed gets the colour around it.'),
        texture: { type: 'integer', minimum: 0, maximum: 4096, description: 'Pixels a side, for the largest part. Default 2048. 0 colours the points of the mesh instead.' },
      },
      ['view', 'path'],
    ),
    run: async (session, input) => ({ text: await (await session.sculpt()).paint(input) }),
  }),
  tool<{ groups: Group[] }>({
    name: 'merge_parts',
    description:
      'Merge the parts that belong together into a few bigger ones, such as everything on the lid into Lid. Each becomes one part: one mesh, a fresh unwrap and one texture with all the colours and materials of its pieces.',
    schema: object(
      {
        groups: {
          type: 'array',
          minItems: 1,
          maxItems: 24,
          items: object(
            {
              name: text('What the bigger part is called: Lid, Wood.'),
              parts: { type: 'array', items: { type: 'string' }, minItems: 1, description: 'The exact names of the parts it is made of. A part goes into one group; one you leave out stays as it is.' },
            },
            ['name', 'parts'],
          ),
        },
      },
      ['groups'],
    ),
    run: async (session, { groups }) => ({ text: await (await session.sculpt()).merge(groups) }),
  }),
  tool<{ path: string; beside?: boolean }>({
    name: 'import_model',
    description: 'Open a model file (glb, gltf, fbx, obj, stl, ply, usd, sfproj) in place of everything there is, or beside it.',
    schema: object({ path: text('The file.'), beside: yes('Keep what there is, and add this as parts.') }, ['path']),
    run: async (session, { path, beside }) => ({ text: await (await session.sculpt()).import(path, { beside }) }),
  }),
  tool<{ path: string; mode?: ExportMode; part?: string }>({
    name: 'export_model',
    description: 'Write the model to a file: glb, fbx, obj, stl, ply, usda or usdz by its ending, or sfproj with everything in it. The sculpt itself stays as it is.',
    schema: object(
      {
        path: text('Where it goes.'),
        mode: { type: 'string', enum: ['parts', 'merge', 'fuse'], description: 'parts: an object for each part (default). merge: one object. fuse: one closed surface, for 3D printing.' },
        part: text('Only this part.'),
      },
      ['path'],
    ),
    run: async (session, { path, ...options }) => ({ text: await (await session.sculpt()).export(path, options) }),
  }),
  tool<{ steps?: number }>({
    name: 'undo',
    description: 'Take back the last change, or the last few.',
    schema: object({ steps: { type: 'integer', minimum: 1, maximum: 50, description: 'How many. Default 1.' } }),
    run: (session, { steps }) => back(session, 'Took back', (sculpt) => sculpt.undo(steps)),
  }),
  tool<{ steps?: number }>({
    name: 'redo',
    description: 'Do again what was taken back.',
    schema: object({ steps: { type: 'integer', minimum: 1, maximum: 50, description: 'How many. Default 1.' } }),
    run: (session, { steps }) => back(session, 'Did again', (sculpt) => sculpt.redo(steps)),
  }),
  tool<{ job: Convert['job']; from: string; to: string }>({
    name: 'convert_model',
    description:
      'One job on a model file, no sculpt needed: retopologize (a clean, light mesh; colours kept as a texture), unwrap (new UVs, textures moved along) or watertight (closes holes, for printing and booleans). Reads glb, gltf, fbx, obj, stl, ply; writes glb, fbx, obj, stl.',
    schema: object(
      {
        job: { type: 'string', enum: ['retopologize', 'unwrap', 'watertight'] },
        from: text('The file.'),
        to: text('Where the result goes.'),
        polygons: { type: 'integer', minimum: 100, maximum: 200_000, description: 'retopologize: about how many. Default 8000.' },
        quads: yes('retopologize: quads, or triangles when false. Default true.'),
        bake: yes('retopologize, unwrap: keep the colours in a new texture. Default true.'),
        detail: { type: 'integer', minimum: 64, maximum: 512, description: 'watertight: how fine a surface that has to be made anew is.' },
        rebuild: yes('watertight: make the whole surface anew, also where closing the holes would do.'),
      },
      ['job', 'from', 'to'],
    ),
    run: async (session, { from, to, ...how }) => ({ text: await convert(from, to, how as Convert, await session.core()) }),
  }),
]

/** Runs a tool by its name. What goes wrong comes back as words, for whoever called it to put right. */
export async function runTool(session: Session, name: string, input: unknown): Promise<Answer> {
  const one = TOOLS.find((each) => each.name === name)
  if (!one) return { text: `There is no tool "${name}". There are: ${TOOLS.map((each) => each.name).join(', ')}.`, failed: true }
  const wrong = checkInput(one.schema, input ?? {})
  if (wrong) return { text: wrong, failed: true }
  try {
    return await one.run(session, (input ?? {}) as never)
  } catch (error) {
    return { text: error instanceof Error ? error.message : String(error), failed: true }
  }
}

/** What does not fit the schema, in words; or nothing. */
export function checkInput(schema: Schema, value: unknown, at = ''): string | null {
  const named = at || 'The input'
  const is = Array.isArray(value) ? 'array' : value === null ? 'null' : typeof value
  const fits = schema.type === 'integer' ? Number.isInteger(value) : schema.type === 'number' ? Number.isFinite(value) : is === schema.type
  if (!fits) return `${named} must be ${schema.type === 'array' ? 'a list' : schema.type === 'boolean' ? 'true or false' : schema.type === 'integer' ? 'a whole number' : `a${schema.type === 'object' ? 'n' : ''} ${schema.type}`}.`
  if (schema.enum && !schema.enum.includes(value as string)) return `${named} is one of: ${schema.enum.join(', ')}.`
  if (typeof value === 'number' && (value < (schema.minimum ?? -Infinity) || value > (schema.maximum ?? Infinity))) return `${named} is from ${schema.minimum ?? 'anything'} to ${schema.maximum ?? 'anything'}.`
  if (Array.isArray(value)) {
    if (value.length < (schema.minItems ?? 0) || value.length > (schema.maxItems ?? Infinity)) return `${named} takes ${schema.minItems === schema.maxItems ? schema.minItems : `${schema.minItems ?? 0} to ${schema.maxItems ?? 'any number of'}`} entries.`
    for (const [i, one] of value.entries()) {
      const wrong = schema.items && checkInput(schema.items, one, `${at || 'entry'}[${i + 1}]`)
      if (wrong) return wrong
    }
  }
  if (is === 'object' && schema.properties) {
    const given = value as Record<string, unknown>
    const missing = schema.required?.find((name) => given[name] === undefined)
    if (missing) return `${at ? `${at} needs` : 'It needs'} "${missing}".`
    for (const [name, one] of Object.entries(given)) {
      const known = schema.properties[name]
      if (!known && schema.additionalProperties === false) return `${at ? `${at} has` : 'There is'} no "${name}". It takes: ${Object.keys(schema.properties).join(', ') || 'nothing'}.`
      const wrong = known && one !== undefined && checkInput(known, one, at ? `${at}.${name}` : name)
      if (wrong) return wrong
    }
  }
  return null
}

/** What came of the steps. One that worked says nothing: whoever asked knows what they asked for. */
export function describeRun({ failed, undone, unbuilt, said, state: now, compared, picture }: Ran): Answer {
  const out = failed
    ? [`Step ${failed.step} (${failed.do}) failed: ${failed.why || 'no reason given'}`, undone ? 'None of these steps were kept.' : 'The steps before it could not be taken back and are still there.']
    : [unbuilt?.length ? 'Done, but for what could not be built.' : 'Done.']
  for (const one of said ?? []) out.push(`${one.do}: ${one.text}`)
  if (now) out.push(now)
  if (compared) out.push(compared.text)
  return { text: out.join('\n'), picture: picture ?? compared?.picture, ...(failed || unbuilt?.length ? { failed: true } : {}) }
}

async function state(sculpt: Sculpt): Promise<string> {
  const { project } = sculpt
  const last = project.versions.slice(-8).map(({ at, label }) => `${at}${at === project.at ? ' (now)' : ''}: ${label}`)
  return [
    `${project.name}: ${project.folder}`,
    await sculpt.describe(),
    ...(project.pictures.length ? [`Pictures: ${project.pictures.map(({ number, drawn }) => `${number}${drawn ? ' (drawn)' : ''}`).join(', ')}.`] : []),
    ...(last.length ? [`Changes: ${last.join(' | ')}`] : []),
  ].join('\n')
}

async function back(session: Session, words: string, go: (sculpt: Sculpt) => ReturnType<Sculpt['undo']>): Promise<Answer> {
  const sculpt = await session.sculpt()
  const gone = await go(sculpt)
  return { text: gone.length ? `${words}: ${gone.map((one) => one.label).join(', ')}.\n${await sculpt.describe()}` : 'There is nothing more to go to.' }
}
