import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, extname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Engine, type Reply } from './engine.ts'
import { Maker } from './make/put.ts'
import { runCode } from './make/sandbox.ts'
import { scaled, type Picture } from './picture.ts'
import { Project, pathOf, type Version } from './project.ts'
import { compareWith, fitTo, type Compared, type From } from './see/compare.ts'
import { besideItsPictures, lookAt, shot, type LookAt } from './see/look.ts'
import { describeReading, readPicture, type Reading } from './see/reading.ts'
import { APART, fits } from './sides/agree.ts'
import { SIDES, WORDS, buildFrom, enough, missingSides, promptForSide, sideOf, type Side } from './sides/build.ts'
import type { Yaw } from './sides/solid.ts'
import { catalogFrom, describeTools, type Catalog, type Step } from './steps/catalog.ts'
import { groupsOf, leftOver, type Group } from './steps/merge.ts'
import { choosePart, overviewOf, runSteps, type StepsResult } from './steps/run.ts'
import { count, describeScene, stateLine } from './steps/scene-words.ts'

export type Against = Partial<From> & { /** Its number. */ picture: number; /** First pulls the whole model onto the picture's outline. */ fit?: boolean; /** Also a picture of the two over each other. */ overlay?: boolean }
export type Ran = StepsResult & { compared?: Compared; picture?: Picture }
export type Told = { text: string; picture?: Picture }
/** `angled`: anything not straight from one side. It says what the thing looks like, and cannot be built from. */
export type PictureSide = Side | 'angled'
export type FromPictures = { name: string; symmetric?: boolean; pictures: ReadonlyArray<{ picture: number; side: PictureSide }> }
export type ExportMode = 'parts' | 'merge' | 'fuse'
export type Paint = {
  /** The view the picture was painted over, by the name `viewToPaint` gave it. */
  view: string
  path: string
  /** Only this part. Without it, everything the picture shows. */
  part?: string
  /** Only fills what earlier pictures left: for the second side and on. */
  under?: boolean
  /** This is the last side: what no picture showed gets the colour around it. */
  last?: boolean
  /** Pixels a side of the texture it is painted into. 0 colours the points instead. */
  texture?: number
}

const EMPTY = fileURLToPath(new URL('../wasm/empty.sfproj', import.meta.url))
const READS = new Set(['.png', '.jpg', '.jpeg', '.bmp', '.tga', '.gif', '.psd'])
const MODELS = new Set(['.glb', '.gltf', '.fbx', '.obj', '.stl', '.ply', '.usd', '.usda', '.usdz'])
/** The part everything starts from. It has nothing in it. */
const FIRST = 'Sculpt'
/** Above this a surface takes too long to lay out flat, and has points enough to be painted on them. */
const MOST_TO_LAY_OUT = 300_000

type Scene = { parts: Array<{ id: number; name: string; triangles: number; visible: boolean; uvs?: boolean }>; active: number; triangles: number }

/**
 * ONE SCULPT, open. Everything it does to the model is kept as a version in its folder, so all of it can be undone, now or by
 * whoever opens the folder next. Calls wait for each other.
 *
 *   const chest = await Sculpt.open('chest')
 *   await chest.run([{ do: 'build', with: { name: 'Box', code: 'return box(1.2, 0.6, 0.8)' } }])
 *   await chest.export('chest.glb')
 *   chest.close()
 */
export class Sculpt {
  readonly engine: Engine
  readonly project: Project
  private maker: Maker
  private catalog: Catalog
  private readings = new Map<number, Reading | null>()
  private last: Promise<unknown> = Promise.resolve()

  private constructor(engine: Engine, project: Project) {
    this.engine = engine
    this.project = project
    this.maker = new Maker({ command: (name, args) => engine.command(name, args), runCode })
    this.catalog = catalogFrom(engine)
    this.load()
  }

  /** The folder `path` (`.sculpt` is added), made when it is not there. Without one, a sculpt that is gone when it is closed. */
  static async open(path?: string, /** One that is open already, of a sculpt that is closed. */ engine?: Engine): Promise<Sculpt> {
    const project = Project.open(path && pathOf(path))
    return new Sculpt(engine ?? (await Engine.open()), project)
  }

  close() {
    this.project.close()
  }

  private load() {
    const current = this.project.current
    okay(this.engine.command('open_project', { path: current?.scene ?? EMPTY }))
    this.maker.take(current?.made)
  }

  /** One thing after the other; and what somebody else did to the folder in between is taken over first. */
  private turn<T>(work: () => T | Promise<T>): Promise<T> {
    const mine = this.last.then(() => {
      if (this.project.reload()) this.load()
      return work()
    })
    this.last = mine.catch(() => {})
    return mine
  }
  private keep(label: string) {
    this.project.add(label, (path) => okay(this.engine.command('save_project', { path })), this.maker.kept())
  }
  /** Back to what is on disk, after something went wrong half way. */
  private async whole<T>(label: string, work: () => T | Promise<T>): Promise<T> {
    try {
      const made = await work()
      this.keep(label)
      return made
    } catch (error) {
      this.load()
      throw error
    }
  }

  private get scene(): Scene {
    return this.engine.call({ op: 'scene' }) as unknown as Scene
  }
  private get isEmpty(): boolean {
    return this.scene.parts.every((part) => !part.triangles)
  }
  /** Once there is something else, the empty part it all started from is only in the way. */
  private tidy() {
    const { parts, active } = this.scene
    const at = parts.findIndex((part) => part.name === FIRST && !part.triangles)
    if (at < 0 || parts.length < 2) return
    this.engine.command('part_select', { index: at })
    this.engine.command('part_delete')
    const now = this.scene.parts.findIndex((part) => part.id === parts[active === at ? parts.length - 1 : active]!.id)
    if (now >= 0) this.engine.command('part_select', { index: now })
  }

  /** What there is, a line for each part. */
  describe(): Promise<string> {
    return this.turn(() => (this.isEmpty ? 'There is nothing yet.' : describeScene(overviewOf(this.engine))))
  }

  /** Tools for `run`, by words or by their exact names. */
  findTool(what: { search?: string; names?: ReadonlyArray<string> }): string {
    return describeTools(this.catalog, what)
  }

  /** Steps in order, as one change: when one fails, all of them are taken back. Then, if asked, held against a picture and looked at. */
  run(steps: ReadonlyArray<Step>, { label = '', compare, look }: { label?: string; compare?: Against; look?: ReadonlyArray<string> } = {}): Promise<Ran> {
    return this.turn(async () => {
      if (!steps.length) throw new Error('Give at least one step.')
      const result = await runSteps(this.engine, this.maker, this.catalog, steps)
      if (result.failed) {
        /* A new scene cannot be taken back in the engine: the version on disk can. */
        if (!result.undone) {
          this.load()
          result.undone = true
        }
        if (this.isEmpty) delete result.state
        return result
      }
      if (result.unbuilt?.length === steps.length) return result
      this.tidy()
      result.state = stateLine(overviewOf(this.engine))
      this.keep(label || [...new Set(steps.map((step) => (step.do === 'build' ? `build ${String(step.with?.name ?? '')}`.trim() : step.do)))].slice(0, 4).join(', '))
      if (result.unbuilt) return result
      const out: Ran = result
      if (compare) {
        out.compared = await this.against(compare)
        /* Fitting changes every size: the ones from before it would mislead. */
        if (compare.fit) out.state = stateLine(overviewOf(this.engine))
      }
      if (look?.length) out.picture = lookAt(this.engine, { views: look })
      return out
    })
  }

  look(at: LookAt = {}): Promise<Picture> {
    return this.turn(() => {
      if (this.isEmpty) throw new Error('There is nothing to look at yet.')
      return lookAt(this.engine, at)
    })
  }

  /** Takes a picture in, and says what can be measured in it. */
  addPicture(path: string, { drawn }: { drawn?: boolean } = {}): Promise<Told & { number: number; path: string }> {
    return this.turn(async () => {
      const from = pathOf(path)
      if (!existsSync(from)) throw new Error(`There is no file ${from}.`)
      if (!READS.has(extname(from).toLowerCase())) throw new Error(`It reads png, jpg, bmp, tga, gif and psd pictures: turn ${basename(from)} into a png first.`)
      this.engine.read(from, 16)
      const { number } = this.project.addPicture(from, drawn)
      return { number, path: this.project.picture(number), text: await describeReading(this.reading(number)) }
    })
  }
  /** The measures of a picture once more; or a piece of it (left, top, right, bottom as shares of 0 to 1), enlarged. */
  measurePicture(number: number, region?: ReadonlyArray<number>): Promise<Told> {
    return this.turn(async () => {
      if (!region) return { text: await describeReading(this.reading(number)) }
      const [left, top, right, bottom] = region
      if (region.length !== 4 || region.some((one) => one < 0 || one > 1) || right! - left! < 0.02 || bottom! - top! < 0.02) throw new Error('"region" is left, top, right, bottom, from 0 to 1.')
      return { text: '', picture: scaled(this.picture(number), 768, [255, 255, 255], region) }
    })
  }
  private picture = (number: number) => this.engine.read(this.project.picture(number))
  private reading(number: number): Reading | null {
    if (!this.readings.has(number)) this.readings.set(number, readPicture(this.picture(number)))
    return this.readings.get(number)!
  }

  /** The model held against a picture, seen from the same side. */
  compare(to: Against): Promise<Compared> {
    return this.turn(() => this.against(to))
  }
  private async against({ picture, yaw = 0, pitch = 0, fit = false, overlay = false }: Against): Promise<Compared> {
    const reading = this.reading(picture)
    const from = { yaw, pitch }
    const fitted = fit ? await fitTo(this.engine, reading, from) : null
    if (fitted?.changed) this.keep(`Fitted to picture ${picture}`)
    if (fitted && !overlay) return fitted
    const seen = await compareWith(this.engine, { picture: this.picture(picture), reading }, { ...from, overlay })
    return fitted ? { ...seen, text: fitted.text } : seen
  }

  /** One closed, coloured model from pictures of its sides, 2 tall around 0,0,0. A part of the same name is replaced. */
  buildFromPictures({ name, symmetric = false, pictures }: FromPictures): Promise<Told> {
    return this.turn(async () => {
      const yaws: Readonly<Record<PictureSide, Yaw | null>> = { ...SIDES, angled: null }
      const views = pictures.map(({ picture, side }) => {
        if (!(side in yaws)) throw new Error(`"side" is one of: ${Object.keys(yaws).join(', ')}.`)
        return { number: picture, yaw: yaws[side], reading: this.reading(picture), drawn: Boolean(this.project.pictures.find((one) => one.number === picture)?.drawn) }
      })
      const used = views.filter((one): one is typeof one & { yaw: Yaw; reading: Reading } => one.yaw !== null && one.reading !== null)
      const have = used.map((one) => one.yaw)
      const twice = have.find((yaw, i) => have.indexOf(yaw) !== i)
      if (twice !== undefined) throw new Error(`Two pictures are said to show the ${WORDS[twice]}. Name one picture for each side.`)
      const busy = views.filter((one) => !one.reading).map((one) => one.number)
      const missing = missingSides(have, symmetric)
      const wanted = missing.map((yaw) => `The ${WORDS[yaw]} (side: ${sideOf(yaw)}): ${promptForSide(yaw, views.map((one) => one.yaw))}`)
      if (!enough(have))
        throw new Error(
          [
            'Not enough to build from: it needs the front or the back, and one side.',
            busy.length ? `Not usable, because the background is not plain: picture ${busy.join(', ')}.` : '',
            'Get these, one after the other, each from all pictures there are so far, and add them:',
            ...wanted,
          ]
            .filter(Boolean)
            .join('\n'),
        )
      const built = await buildFrom(used, symmetric)
      return this.whole(`${name} from pictures`, () => {
        const folder = mkdtempSync(join(tmpdir(), 'opensculpt-'))
        try {
          const path = join(folder, 'model.glb')
          writeFileSync(path, built.glb)
          const there = this.scene.parts.some((part) => part.name === name)
          const old = `${name} (before)`
          if (there) okay(this.engine.command('part_select', { name })), okay(this.engine.command('part_rename', { to: old }))
          okay(this.engine.command('part_append', { path, name }))
          if (there) okay(this.engine.command('part_select', { name: old })), okay(this.engine.command('part_delete'))
          this.tidy()
          okay(this.engine.command('part_select', { name }))
        } finally {
          rmSync(folder, { recursive: true, force: true })
        }
        return {
          text: [
            `Built "${name}" from ${used.length} sides: ${count(built.triangles)} triangles, 2 tall, its middle at 0,0,0, coloured from the pictures.`,
            ...used.map(({ yaw, number }) => `Picture ${number}: its ${WORDS[yaw]}, yaw ${yaw}, outline ${Math.round(built.like.get(yaw) ?? 0)}% the same.`),
            ...(missing.length ? [`Nobody gave a picture of the ${missing.map((yaw) => WORDS[yaw]).join(' and the ')}: that is a guess.`] : []),
            ...used.flatMap(({ yaw, number, drawn, reading }) => {
              const across = drawn && used.find((one) => one.yaw === (yaw + 180) % 360)
              const fit = across && fits(reading.mask, across.reading.mask, yaw === 90 || yaw === 270)
              if (!fit || (!fit.turned && fit.share >= APART)) return []
              return [fit.turned ? `Picture ${number} looks the other way: it fits as ${sideOf(((yaw + 180) % 360) as Yaw)}.` : `Picture ${number} does not fit the one from across: their outlines should be mirror images. Have it drawn again.`]
            }),
            'Above are the pictures, below the model from the same places.',
          ].join('\n'),
          picture: besideItsPictures(this.engine, used.map(({ number, yaw }) => ({ picture: this.picture(number), yaw, label: `${number}: ${WORDS[yaw]}` }))),
        }
      })
    })
  }

  /** A clean picture of the model from one side, for something that paints pictures to paint over. */
  viewToPaint(view: string, { size = 1024, clay = false }: { size?: number; clay?: boolean } = {}): Promise<{ path: string; view: string }> {
    return this.turn(() => {
      const from = { front: { yaw: 0 }, back: { yaw: 180 }, left: { yaw: -90 }, right: { yaw: 90 }, top: { pitch: -90 }, bottom: { pitch: 90 }, three_quarter: { yaw: 35, pitch: -20 }, three_quarter_back: { yaw: 215, pitch: -20 } }[view]
      if (!from) throw new Error(`There is no view "${view}".`)
      const { picture, camera } = shot(this.engine, { yaw: 0, pitch: 0, ...from, size, clay })
      const path = this.project.addView(view, camera)
      for (let at = 3; at < picture.data.length; at += 4) picture.data[at] = 255
      this.engine.write(picture, path)
      return { path, view }
    })
  }
  /** Colours the model from a picture painted over one of its views. Each goes into a paint layer. */
  paint({ view, path, part, under = false, last = false, texture = 2048 }: Paint): Promise<string> {
    return this.turn(() => {
      const camera = this.project.view(view)
      const from = pathOf(path)
      if (!camera) throw new Error(`Take the view first (view_to_paint), and paint over that picture: there is none of "${view}".`)
      if (!existsSync(from)) throw new Error(`There is no file ${from}.`)
      return this.whole(`Painted the ${view}`, () => {
        if (part) wrong(choosePart(this.engine, part))
        const { parts, active, triangles } = this.scene
        const light = triangles <= MOST_TO_LAY_OUT
        const size = light ? texture : 0
        if (size) {
          for (const [index, one] of parts.entries()) {
            if (one.uvs || !one.triangles || (part ? index !== active : !one.visible)) continue
            okay(this.engine.command('part_select', { index }))
            okay(this.engine.command('uv_auto', { resolution: Math.min(size, 1024) }))
          }
          this.engine.command('part_select', { index: active })
        }
        const into = { op: 'project', name: 'Painted', all: !part, texture: size }
        okay(this.engine.call({ ...into, path: from, camera, under }))
        if (last) okay(this.engine.call({ ...into, finish: true }))
        return `Painted from the ${view.replaceAll('_', ' ')}, into ${size ? 'a texture' : 'the colour of its points'}.`
      })
    })
  }

  /** Parts that belong together made one each: one mesh, one unwrap and one texture with all their colours. */
  merge(groups: ReadonlyArray<Group>): Promise<string> {
    return this.turn(() => {
      const { parts } = this.scene
      const wanted = groupsOf(groups, parts)
      if (typeof wanted === 'string') throw new Error(wanted)
      return this.whole(`Merged into ${groups.map((group) => group.name).join(', ')}`, () => {
        const reply = okay(this.engine.call({ op: 'merge', groups: wanted }))
        const made = reply.made as Array<{ name: string; triangles: number; texture: number }>
        const rest = leftOver(groups, parts)
        return [
          `Merged. Each has one unwrap${made.some((one) => one.texture) ? ' and one texture with its colours' : ''}: ${made.map((one) => `${one.name} (${count(one.triangles)} triangles)`).join(', ')}.`,
          rest.length ? `Left as they were: ${rest.join(', ').slice(0, 1500)}.` : '',
        ]
          .filter(Boolean)
          .join(' ')
      })
    })
  }

  /** Puts a model file in place of everything there is, or beside it as parts. */
  import(path: string, { beside = false }: { beside?: boolean } = {}): Promise<string> {
    return this.turn(() => {
      const from = pathOf(path)
      if (!existsSync(from)) throw new Error(`There is no file ${from}.`)
      const kind = extname(from).toLowerCase()
      if (!MODELS.has(kind) && kind !== '.sfproj') throw new Error('It opens glb, gltf, fbx, obj, stl, ply, usd and sfproj files.')
      return this.whole(`Opened ${basename(from)}`, () => {
        const before = beside && !this.isEmpty
        if (before && kind === '.sfproj') throw new Error('An sfproj file is a whole sculpt: it can only take the place of this one.')
        okay(kind === '.sfproj' ? this.engine.command('open_project', { path: from }) : this.engine.command(before ? 'part_append' : 'open', { path: from }))
        if (!before) this.maker.take()
        this.tidy()
        return stateLine(overviewOf(this.engine))
      })
    })
  }

  /** Writes the model: glb, fbx, obj, stl, ply, usda, usdz, or sfproj with everything. The sculpt itself stays as it is. */
  export(path: string, { mode = 'parts', part }: { /** An object for each part, one object, or one closed surface. */ mode?: ExportMode; part?: string } = {}): Promise<string> {
    return this.turn(() => {
      if (this.isEmpty) throw new Error('There is nothing to export yet.')
      const to = pathOf(path)
      mkdirSync(dirname(to), { recursive: true })
      if (extname(to).toLowerCase() === '.sfproj') {
        okay(this.engine.command('save_project', { path: to }))
        return `Saved ${to}`
      }
      const one = part && this.scene.parts.find(({ name }) => name.toLowerCase() === part.toLowerCase())
      if (part && !one) throw new Error(`There is no part "${part}". There are: ${this.scene.parts.map(({ name }) => name).join(', ')}.`)
      const { message } = okay(this.engine.call({ op: 'save', path: to, mode, name: one ? one.name : this.project.name, ...(one ? { part: one.id } : {}) }))
      return `${message}: ${to}`
    })
  }

  /** Back to how it was that many changes ago. */
  undo(steps = 1): Promise<ReadonlyArray<Version>> {
    return this.go(-Math.max(1, steps))
  }
  redo(steps = 1): Promise<ReadonlyArray<Version>> {
    return this.go(Math.max(1, steps))
  }
  private go(by: number) {
    return this.turn(() => {
      const gone = this.project.step(by)
      if (gone.length) this.load()
      return gone
    })
  }
}

const wrong = (why: string | null) => {
  if (why) throw new Error(why)
}
/** The answer, or what went wrong as an error. */
function okay(reply: Reply): Reply {
  if (!reply.ok) throw new Error(reply.message.replaceAll('SculptForge', 'openSculpt') || 'The engine gave no reason.')
  return reply
}
