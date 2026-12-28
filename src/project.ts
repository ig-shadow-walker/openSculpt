import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, extname, isAbsolute, join, resolve } from 'node:path'

/**
 * A SCULPT ON DISK: a folder, `chest.sculpt`, with the model as it was after each change, so any of them can be undone, by whoever
 * opens it next as well; and the pictures it is made after.
 *
 *   project.json             what there is, and which version is the current one
 *   versions/0007.sfproj     the model, whole: parts, masks, layers, textures
 *   versions/0007.json       the scripts its built parts came from
 *   pictures/1.png           numbered in the order they were given
 */
export type Version = { at: number; label: string }
export type Pictured = { number: number; file: string; /** Made for this from another picture. */ drawn?: boolean }
type Data = { format: 1; name: string; /** Another number after every change of the model, so that whoever else has it open knows. */ model: number; /** The current version; 0: nothing yet. */ at: number; versions: Version[]; pictures: Pictured[]; /** Cameras of the views that were taken to be painted over. */ views: Record<string, unknown> }

const ENDING = '.sculpt'
/** Kept to go back to: this many, and no more than this much altogether. */
const MOST = 30
const MOST_BYTES = 1.5e9

export class Project {
  readonly folder: string
  private data: Data
  private temporary: boolean
  private constructor(folder: string, data: Data, temporary: boolean) {
    this.folder = folder
    this.data = data
    this.temporary = temporary
  }

  /** The folder at `path`, made when it is not there. Without a path: one that goes when it is closed. */
  static open(path?: string): Project {
    if (!path) return new Project(mkdtempSync(join(tmpdir(), 'opensculpt-')), empty('Sculpt'), true)
    const folder = Project.folderOf(path)
    const isThere = existsSync(folder)
    const project = new Project(folder, empty(isThere ? '' : basename(folder, ENDING)), false)
    if (isThere) project.reload()
    else project.write()
    return project
  }
  static folderOf = (path: string): string => resolve(path.endsWith(ENDING) || existsSync(join(path, 'project.json')) ? path : `${path}${ENDING}`)
  static isOne = (path: string): boolean => existsSync(join(path, 'project.json'))

  get name(): string {
    return this.data.name
  }
  get at(): number {
    return this.data.at
  }
  get versions(): ReadonlyArray<Version> {
    return this.data.versions
  }
  get pictures(): ReadonlyArray<Pictured> {
    return this.data.pictures
  }

  private get list(): string {
    return join(this.folder, 'project.json')
  }
  /** True when somebody else changed it since. */
  reload(): boolean {
    if (!existsSync(this.list)) {
      if (this.data.name) return false
      throw new Error(`${this.folder} is there, and is not a sculpt: it has no project.json.`)
    }
    const text = readFileSync(this.list, 'utf8')
    if (text === JSON.stringify(this.data, null, 2)) return false
    let data: Partial<Data>
    try {
      data = JSON.parse(text) as Partial<Data>
    } catch {
      throw new Error(`${this.list} cannot be read.`)
    }
    if (data.format !== 1 || !Array.isArray(data.versions)) throw new Error(`${this.folder} was made by another version of openSculpt.`)
    const other = data.model !== this.data.model
    this.data = { ...empty(this.data.name), ...data }
    return other
  }
  private write() {
    mkdirSync(this.folder, { recursive: true })
    const next = `${this.list}.new`
    writeFileSync(next, JSON.stringify(this.data, null, 2))
    renameSync(next, this.list)
  }

  private file = (at: number, kind: 'sfproj' | 'json') => join(this.folder, 'versions', `${String(at).padStart(4, '0')}.${kind}`)
  /** The current version's two files, or `null` when there is nothing yet. */
  get current(): { scene: string; made?: string } | null {
    if (!this.data.at) return null
    const made = this.file(this.data.at, 'json')
    return { scene: this.file(this.data.at, 'sfproj'), ...(existsSync(made) ? { made: readFileSync(made, 'utf8') } : {}) }
  }

  /** A new version after the current one; those that were undone before go. `save` writes the model to the path it gets. */
  add(label: string, save: (path: string) => void, made: string) {
    mkdirSync(join(this.folder, 'versions'), { recursive: true })
    const { at, versions } = this.data
    for (const one of versions) if (one.at > at) this.drop(one.at)
    const next = at + 1
    save(this.file(next, 'sfproj'))
    writeFileSync(this.file(next, 'json'), made)
    this.data.versions = [...versions.filter((one) => one.at <= at), { at: next, label }]
    this.data.at = next
    this.data.model += 1
    let bytes = 0
    const keep = [...this.data.versions].reverse().filter((one, i) => {
      bytes += statSync(this.file(one.at, 'sfproj'), { throwIfNoEntry: false })?.size ?? 0
      return i === 0 || (i < MOST && bytes < MOST_BYTES)
    })
    for (const one of this.data.versions) if (!keep.includes(one)) this.drop(one.at)
    this.data.versions = keep.reverse()
    this.write()
  }
  private drop(at: number) {
    rmSync(this.file(at, 'sfproj'), { force: true })
    rmSync(this.file(at, 'json'), { force: true })
  }

  /** Goes `by` versions back, or forward when it is above 0. What was undone or done again; nothing when there is no such version. */
  step(by: number): Version[] {
    const { at, versions } = this.data
    const now = versions.findIndex((one) => one.at === at)
    /* As far as nothing at all, unless the first ones are gone by now. */
    const to = Math.max(versions[0]?.at === 1 ? -1 : 0, Math.min(versions.length - 1, now + by))
    if (to === now) return []
    this.data.at = versions[to]?.at ?? 0
    this.data.model += 1
    this.write()
    return by < 0 ? versions.slice(to + 1, now + 1).reverse() : versions.slice(now + 1, to + 1)
  }

  picture(number: number): string {
    const found = this.data.pictures.find((one) => one.number === number)
    const there = this.data.pictures.map((one) => one.number).join(', ')
    if (!found) throw new Error(there ? `There is no picture ${number}. There are: ${there}.` : 'There is no picture yet: add one first.')
    return join(this.folder, 'pictures', found.file)
  }
  addPicture(path: string, drawn = false): Pictured {
    const number = Math.max(0, ...this.data.pictures.map((one) => one.number)) + 1
    const file = `${number}${extname(path).toLowerCase()}`
    mkdirSync(join(this.folder, 'pictures'), { recursive: true })
    copyFileSync(path, join(this.folder, 'pictures', file))
    const one = { number, file, ...(drawn ? { drawn } : {}) }
    this.data.pictures = [...this.data.pictures, one]
    this.write()
    return one
  }

  /** Where a view goes that is to be painted over, and the camera it was taken with. */
  addView(name: string, camera: unknown): string {
    mkdirSync(join(this.folder, 'views'), { recursive: true })
    this.data.views = { ...this.data.views, [name]: camera }
    this.write()
    return join(this.folder, 'views', `${name}.png`)
  }
  view(name: string): unknown {
    return this.data.views[name]
  }

  close() {
    if (this.temporary) rmSync(this.folder, { recursive: true, force: true })
  }
}

const empty = (name: string): Data => ({ format: 1, name, model: 0, at: 0, versions: [], pictures: [], views: {} })

/** A path as somebody writes it, with `~` for their own folder. */
export const pathOf = (path: string, base = process.cwd()): string => {
  const whole = path.startsWith('~/') ? join(process.env.HOME ?? process.env.USERPROFILE ?? '~', path.slice(2)) : path
  return isAbsolute(whole) ? whole : resolve(base, whole)
}
