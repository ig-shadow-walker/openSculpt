import type { P3 } from './recipe.ts'
import type { Shell } from './shapes.ts'

/** A SHAPE'S TRIANGLES IN BOXES WITHIN BOXES, for three questions: is a point inside, how far off is it, and does another shape cut through. */
type Box = { low: number[]; high: number[] }
type Branch = Box & ({ of: [Branch, Branch] } | { triangles: ReadonlyArray<Triangle> })
type Triangle = readonly [P3, P3, P3]

const minus = (a: P3, b: P3): P3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const dot = (a: P3, b: P3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a: P3, b: P3): P3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const along = (a: P3, by: P3, t: number): P3 => [a[0] + by[0] * t, a[1] + by[1] * t, a[2] + by[2] * t]
const FEW = 6

export class Tree {
  private root: Branch
  readonly triangles: ReadonlyArray<Triangle>
  constructor({ points, faces }: Pick<Shell, 'points' | 'faces'>) {
    this.triangles = faces.flatMap((face) => face.slice(2).map((_, i): Triangle => [points[face[0]!]!, points[face[i + 1]!]!, points[face[i + 2]!]!]))
    this.root = grown(this.triangles)
  }

  /** A line from the point to far away goes through the surface an odd number of times when it starts inside. */
  holds(point: P3): boolean {
    let hits = 0
    this.visit((box) => passes(box, point, SOMEWHERE, Infinity), (triangle) => void (hits += cuts(triangle, point, SOMEWHERE, Infinity) ? 1 : 0))
    return hits % 2 === 1
  }

  /** The distance to the surface, or `Infinity` when that is `most` or more. */
  far(point: P3, most = Infinity): number {
    let best = most * most
    const look = (branch: Branch) => {
      if (away(branch, point) >= best) return
      if ('triangles' in branch) for (const triangle of branch.triangles) best = Math.min(best, squared(triangle, point))
      else for (const one of away(branch.of[0], point) <= away(branch.of[1], point) ? branch.of : [branch.of[1], branch.of[0]]) look(one)
    }
    look(this.root)
    return best < most * most ? Math.sqrt(best) : Infinity
  }

  /** Whether an edge of the other goes through this surface. */
  isCutBy(other: Tree): boolean {
    return other.triangles.some(([a, b, c]) =>
      ([[a, b], [b, c], [c, a]] as const).some(([from, to]) => {
        const by = minus(to, from)
        let hit = false
        this.visit((box) => !hit && passes(box, from, by, 1), (triangle) => void (hit ||= cuts(triangle, from, by, 1)))
        return hit
      }),
    )
  }

  private visit(enter: (box: Box) => boolean, each: (triangle: Triangle) => void) {
    const left = [this.root]
    for (let branch = left.pop(); branch; branch = left.pop()) {
      if (!enter(branch)) continue
      if ('triangles' in branch) branch.triangles.forEach(each)
      else left.push(...branch.of)
    }
  }
}

function grown(triangles: ReadonlyArray<Triangle>): Branch {
  const box: Box = { low: [Infinity, Infinity, Infinity], high: [-Infinity, -Infinity, -Infinity] }
  for (const triangle of triangles)
    for (const point of triangle)
      for (let k = 0; k < 3; k += 1) {
        box.low[k] = Math.min(box.low[k]!, point[k]!)
        box.high[k] = Math.max(box.high[k]!, point[k]!)
      }
  if (triangles.length <= FEW) return { ...box, triangles }
  const size = box.high.map((v, k) => v - box.low[k]!)
  const k = size.indexOf(Math.max(...size))
  const middle = (one: Triangle) => one[0][k]! + one[1][k]! + one[2][k]!
  const sorted = [...triangles].sort((a, b) => middle(a) - middle(b))
  const half = sorted.length >> 1
  return { ...box, of: [grown(sorted.slice(0, half)), grown(sorted.slice(half))] }
}

/** Along no edge and no face of anything that was made on purpose. */
const SOMEWHERE: P3 = [0.3137, 0.8123, 0.4917]

function passes({ low, high }: Box, from: P3, by: P3, most: number): boolean {
  let [first, last] = [0, most]
  for (let k = 0; k < 3; k += 1) {
    if (Math.abs(by[k]!) < 1e-12) {
      if (from[k]! < low[k]! || from[k]! > high[k]!) return false
      continue
    }
    const [one, two] = [(low[k]! - from[k]!) / by[k]!, (high[k]! - from[k]!) / by[k]!]
    first = Math.max(first, Math.min(one, two))
    last = Math.min(last, Math.max(one, two))
    if (first > last) return false
  }
  return true
}

function cuts([a, b, c]: Triangle, from: P3, by: P3, most: number): boolean {
  const [ab, ac] = [minus(b, a), minus(c, a)]
  const p = cross(by, ac)
  const whole = dot(ab, p)
  if (Math.abs(whole) < 1e-14) return false
  const at = minus(from, a)
  const u = dot(at, p) / whole
  const q = cross(at, ab)
  const v = dot(by, q) / whole
  const t = dot(ac, q) / whole
  return u >= 0 && v >= 0 && u + v <= 1 && t > 0 && t <= most
}

const away = ({ low, high }: Box, point: P3) => point.reduce((sum, v, k) => sum + Math.max(low[k]! - v, 0, v - high[k]!) ** 2, 0)

function squared([a, b, c]: Triangle, point: P3): number {
  const [ab, ac] = [minus(b, a), minus(c, a)]
  const normal = cross(ab, ac)
  const area = dot(normal, normal)
  if (area > 1e-24) {
    const at = minus(point, a)
    const [v, w] = [dot(cross(at, ac), normal) / area, dot(cross(ab, at), normal) / area]
    if (v >= 0 && w >= 0 && v + w <= 1) return dot(at, normal) ** 2 / area
  }
  return Math.min(...([[a, b], [b, c], [c, a]] as const).map(([from, to]) => {
    const by = minus(to, from)
    const t = Math.min(1, Math.max(0, dot(minus(point, from), by) / (dot(by, by) || 1)))
    const off = minus(point, along(from, by, t))
    return dot(off, off)
  }))
}
