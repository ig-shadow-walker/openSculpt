/**
 * WHAT THE AGENT'S CODE ASKED FOR, CHECKED. The sandbox hands back text (`sandbox.ts`), and nothing of it is trusted:
 * every number is looked at here, and what is wrong is said in words that say how to put it right.
 */
export type P2 = readonly [number, number]
export type P3 = readonly [number, number, number]
export type Move = readonly ['move' | 'turn' | 'scale', number, number, number]
export type Op = Move | readonly ['mirror', 'x' | 'y' | 'z'] | readonly ['copies', ReadonlyArray<ReadonlyArray<Move>>]
/** `bevel`: how far a sharp edge is taken off; unset, a little. `sides`: of what is round; unset, by its size. */
type Look = { bevel?: number; sides?: number }
export type Solid = Look &
  (
    | { is: 'box'; size: P3 }
    | { is: 'cylinder'; r: number; h: number; top: number }
    | { is: 'sphere'; r: P3 }
    | { is: 'dome' | 'capsule'; r: number; h: number }
    | { is: 'ring'; R: number; r: number }
    | { is: 'lathe'; profile: P2[] }
    | { is: 'extrude'; outline: P2[]; holes: P2[][]; depth: number; top: number }
    | { is: 'loft'; sections: Array<{ y: number; outline: P2[] }>; smooth: boolean }
    | { is: 'tube' | 'sweep'; points: P3[]; radius: number[]; outline?: P2[]; closed: boolean; straight: boolean; round: boolean; twist: number }
  )
export type Node = Solid | { is: 'group'; of: Node[]; ops: Op[]; color?: string } | { is: 'cut'; of: Node[]; by: Node[] }

const MOST_POINTS = 600
const MOST_NODES = 6000
/** A model is about 2 units tall. What is a thousand times that is a slip. */
const FARTHEST = 2000

type Raw = Record<string, unknown>
const isRaw = (value: unknown): value is Raw => typeof value === 'object' && value !== null && !Array.isArray(value)

/** Reads one call: `called` is its name, so a complaint says where to look. */
class Reader {
  private called: string
  private raw: Raw
  constructor(called: string, raw: Raw) {
    this.called = called
    this.raw = raw
  }
  fail(why: string): never {
    throw new Error(`${this.called}: ${why}`)
  }
  number(value: unknown, what: string, least = -FARTHEST, most = FARTHEST): number {
    if (typeof value !== 'number' || !Number.isFinite(value)) this.fail(`${what} is not a number`)
    if (value < least) this.fail(`${what} is ${Number(value.toFixed(4))}, and must be ${least > 0 ? 'above 0' : `${least} or more`}`)
    if (value > most) this.fail(`${what} is ${Number(value.toFixed(4))}, and can be ${most} at most`)
    return value
  }
  size(key: string, what: string): number {
    return this.number(this.raw[key], what, 1e-5)
  }
  or(key: string, usual: number, least?: number, most?: number): number {
    return this.raw[key] === undefined ? usual : this.number(this.raw[key], key, least, most)
  }
  flag(key: string): boolean {
    return this.raw[key] === true
  }
  look(): Look {
    return {
      ...(this.raw.bevel === undefined ? {} : { bevel: this.or('bevel', 0, 0) }),
      ...(this.raw.sides === undefined ? {} : { sides: Math.round(this.or('sides', 0, 3, 256)) }),
    }
  }
  list(value: unknown, what: string, least: number, most = MOST_POINTS): unknown[] {
    if (!Array.isArray(value)) this.fail(`${what} is not a list`)
    if (value.length < least) this.fail(`${what} needs ${least} or more, and has ${value.length}`)
    if (value.length > most) this.fail(`${what} has ${value.length}, and can have ${most} at most`)
    return value
  }
  point<N extends 2 | 3>(value: unknown, what: string, size: N): N extends 2 ? P2 : P3 {
    if (!Array.isArray(value) || value.length !== size) this.fail(`${what} is not ${size === 2 ? '[x, y]' : '[x, y, z]'}`)
    return value.map((one) => this.number(one, what)) as unknown as N extends 2 ? P2 : P3
  }
  /** Points, without those that stand on the one before. */
  points<N extends 2 | 3>(value: unknown, what: string, size: N, least: number, closed: boolean): Array<N extends 2 ? P2 : P3> {
    const all = this.list(value, what, least).map((one, i) => this.point(one, `point ${i + 1} of ${what}`, size))
    const same = (a: ReadonlyArray<number>, b: ReadonlyArray<number>) => a.every((v, i) => Math.abs(v - b[i]!) < 1e-6)
    const out = all.filter((one, i) => i === 0 || !same(one, all[i - 1]!))
    if (closed && out.length > 1 && same(out[0]!, out.at(-1)!)) out.pop()
    if (out.length < least) this.fail(`${what} needs ${least} or more points that are not in the same place`)
    return out
  }
  outline(value: unknown, what = 'the outline'): P2[] {
    return this.points(value, what, 2, 3, true)
  }
}

const NAMES = new Set(['box', 'cylinder', 'sphere', 'dome', 'capsule', 'ring', 'lathe', 'extrude', 'loft', 'tube', 'sweep'])

function solid(is: string, raw: Raw): Solid {
  const read = new Reader(is, raw)
  const look = read.look()
  switch (is) {
    case 'box': {
      const [w, h, d] = read.list(raw.size, 'its size', 3, 3)
      return { is, size: [read.number(w, 'width', 1e-5), read.number(h, 'height', 1e-5), read.number(d, 'depth', 1e-5)], ...look }
    }
    case 'cylinder':
      return { is, r: read.number(raw.r, 'radius', 0), h: read.size('h', 'height'), top: read.or('top', 0, 0), ...look }
    case 'sphere': {
      const [x, y, z] = read.list(raw.r, 'its radius', 3, 3)
      return { is, r: [read.number(x, 'radius', 1e-5), read.number(y, 'radius', 1e-5), read.number(z, 'radius', 1e-5)], ...look }
    }
    case 'dome':
    case 'capsule':
      return { is, r: read.size('r', 'radius'), h: read.size('h', 'height'), ...look }
    case 'ring': {
      const [R, r] = [read.size('R', 'the radius to the middle of the band'), read.size('r', 'the radius of the band')]
      if (r >= R) read.fail('the band is thicker than the ring is wide: ring(radius to the middle of the band, radius of the band)')
      return { is, R, r, ...look }
    }
    case 'lathe': {
      const profile = read.points(raw.profile, 'the profile', 2, 2, false)
      const left = profile.findIndex(([r]) => r < -1e-6)
      if (left >= 0) read.fail(`point ${left + 1} of the profile is left of the axis: points are [radius, height]`)
      return { is, profile: profile.map(([r, y]) => [Math.max(0, r), y] as const), ...look }
    }
    case 'extrude': {
      const holes = raw.holes === undefined ? [] : read.list(raw.holes, 'holes', 0, 200)
      return { is, outline: read.outline(raw.outline), holes: holes.map((one, i) => read.outline(one, `hole ${i + 1}`)), depth: read.size('depth', 'depth'), top: read.or('top', 1, 0.001, 100), ...look }
    }
    case 'loft': {
      const sections = read.list(raw.sections, 'the sections', 2, 200).map((one, i) => {
        const what = `section ${i + 1}`
        const [height, given] = read.list(one, `${what}, [y, outline],`, 2, 2)
        /* A tip: nothing, or the one point it comes to. */
        const tip = given === 0 ? [0, 0] : given
        const isTip = Array.isArray(tip) && tip.length === 2 && tip.every((value) => typeof value === 'number')
        return { y: read.number(height, `the height of ${what}`), outline: isTip ? [read.point(tip, what, 2)] : read.outline(given, what) }
      })
      if (sections.slice(1, -1).some(({ outline }) => outline.length === 1)) read.fail('only the first and the last section can be a point')
      if (sections.every(({ outline }) => outline.length === 1)) read.fail('it needs a section with an outline')
      return { is, sections, smooth: read.flag('smooth'), ...look }
    }
    case 'tube':
    case 'sweep': {
      const closed = read.flag('closed')
      const points = read.points(raw.points, 'the path', 3, closed ? 3 : 2, closed)
      const wide = is === 'tube' ? raw.radius : (raw.scale ?? 1)
      const radius = (Array.isArray(wide) ? wide : [wide]).map((one) => read.number(one, is === 'tube' ? 'radius' : 'scale', 0))
      if (radius.length !== 1 && radius.length !== (raw.points as unknown[]).length) read.fail(`there are ${(raw.points as unknown[]).length} points and ${radius.length} ${is === 'tube' ? 'radii' : 'scales'}: give one, or one for each`)
      if (!radius.some((one) => one > 0)) read.fail('it has no thickness')
      if (radius.length !== 1 && points.length !== (raw.points as unknown[]).length) read.fail('two points after each other are in the same place')
      return { is, points, radius, ...(is === 'sweep' ? { outline: read.outline(raw.outline) } : {}), closed, straight: read.flag('straight'), round: read.flag('round'), twist: read.or('twist', 0, -36_000, 36_000), ...look }
    }
    default:
      throw new Error(`There is no shape "${is}"`)
  }
}

const AXES = ['x', 'y', 'z']
function opOf(read: Reader, op: unknown): Op {
  if (!Array.isArray(op)) read.fail('that cannot be done to a shape')
  const [name, ...rest] = op as [string, ...unknown[]]
  if (name === 'mirror') return AXES.includes(rest[0] as string) ? ['mirror', rest[0] as 'x'] : read.fail('it takes "x", "y" or "z"')
  if (name === 'copies') return ['copies', read.list(rest[0], 'the copies', 1, 4000).map((moves) => read.list(moves, 'a copy', 0, 8).map((move) => opOf(read, move) as Move))]
  if (name !== 'move' && name !== 'turn' && name !== 'scale') return read.fail('that cannot be done to a shape')
  const [x, y, z] = rest.map((value) => read.number(value, `.${name}()`, name === 'turn' ? -1e6 : undefined, name === 'turn' ? 1e6 : undefined)) as [number, number, number]
  if (name === 'scale' && !(x * y * z)) read.fail('.scale() by 0 leaves nothing')
  return [name, x, y, z]
}

export const HEX = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i

/** The parts by name; '' is the name of a lone one. */
export function readRecipe(text: string): Array<{ name: string; node: Node }> {
  let count = 0
  const node = (value: unknown): Node => {
    count += 1
    if (count > MOST_NODES) throw new Error(`That is more than ${MOST_NODES} pieces. Use around() and row() for what repeats, and fewer of them`)
    if (!isRaw(value)) throw new Error('One of the shapes is empty')
    const { is, of, by, ops, color } = value
    if (is === 'cut') {
      if (!Array.isArray(by) || !by.length) throw new Error('cut: it needs the shape, and one or more to cut away: cut(shape, tool, …)')
      return { is, of: (of as unknown[]).map(node), by: by.map(node) }
    }
    if (is !== 'group') {
      if (typeof is !== 'string' || !NAMES.has(is)) throw new Error(`There is no shape "${String(is)}"`)
      return solid(is, value)
    }
    const read = new Reader('shape', value)
    if (color !== undefined && !(typeof color === 'string' && HEX.test(color))) throw new Error(`.color(): "${String(color)}" is not a colour such as "#8a5a33"`)
    const inner = read.list(of, 'the shapes', 1, MOST_NODES).map(node)
    return { is, of: inner, ops: read.list(ops, 'what is done to it', 0, 20).map((op) => opOf(read, op)), ...(color ? { color: color as string } : {}) }
  }
  const all = JSON.parse(text) as unknown
  if (!isRaw(all)) throw new Error('The code returned nothing')
  const parts = Object.entries(all)
  if (parts.length > 60) throw new Error(`That is ${parts.length} parts: 60 at most in one step`)
  return parts.map(([name, one]) => ({ name: name.trim().slice(0, 60), node: node(one) }))
}
