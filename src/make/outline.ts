import type { P2 } from './recipe.ts'
import { triangulate } from './triangulate.ts'

/**
 * FLAT OUTLINES: which corners are sharp, taking those off, moving an outline inwards, and filling it. Outlines go
 * round to the left (counter-clockwise), holes to the right, so "inwards" is always to the left of an edge.
 */

/** Sharper than this is a corner, and gets a bevel. Flatter belongs to a curve, and is shaded round. */
export const SHARP = 34

export const areaOf = (points: ReadonlyArray<P2>) => {
  let sum = 0
  for (let i = 0; i < points.length; i += 1) {
    const [a, b] = [points[i]!, points[(i + 1) % points.length]!]
    sum += a[0] * b[1] - b[0] * a[1]
  }
  return sum / 2
}
/** Going round to the left, or to the right; the first point stays the first. */
export const turned = (points: ReadonlyArray<P2>, left: boolean): P2[] => (areaOf(points) > 0 === left ? [...points] : [points[0]!, ...points.slice(1).reverse()])

const next = (i: number, n: number) => (i + 1) % n
const last = (i: number, n: number) => (i + n - 1) % n

/** Degrees the outline turns at a corner; to the left is above 0. */
export function turnAt(points: ReadonlyArray<P2>, i: number): number {
  const [a, b, c] = [points[last(i, points.length)]!, points[i]!, points[next(i, points.length)]!]
  const [ux, uy, vx, vy] = [b[0] - a[0], b[1] - a[1], c[0] - b[0], c[1] - b[1]]
  return (Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy) * 180) / Math.PI
}
export const sharpOf = (points: ReadonlyArray<P2>, over = SHARP): boolean[] => points.map((_, i) => Math.abs(turnAt(points, i)) > over)
/** An outline of a few points means each of them, as the shallow facets of a blade; one of many is a curve. */
export const facetsOf = (points: ReadonlyArray<P2>): boolean[] => sharpOf(points, points.length <= 10 ? 6 : SHARP)

const side = (a: P2, b: P2, c: P2) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
const cross = (a: P2, b: P2, c: P2, d: P2) => side(a, b, c) * side(a, b, d) < -1e-16 && side(c, d, a) * side(c, d, b) < -1e-16

/** The two edges where an outline crosses itself, as the numbers of their first points. */
export function crossesItself(points: ReadonlyArray<P2>, open = false): [number, number] | null {
  const n = points.length
  const edges = open ? n - 1 : n
  for (let i = 0; i < edges; i += 1)
    for (let j = i + 2; j < edges; j += 1) {
      if (!open && i === 0 && j === n - 1) continue
      if (cross(points[i]!, points[next(i, n)]!, points[j]!, points[next(j, n)]!)) return [i, j]
    }
  return null
}

export function isInside([x, y]: P2, points: ReadonlyArray<P2>): boolean {
  let inside = false
  for (let i = 0; i < points.length; i += 1) {
    const [a, b] = [points[i]!, points[last(i, points.length)]!]
    if (a[1] > y !== b[1] > y && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside
  }
  return inside
}

/** Whether these holes lie inside the outline, and clear of each other. */
export function areApart(outline: ReadonlyArray<P2>, holes: ReadonlyArray<ReadonlyArray<P2>>): boolean {
  const all = [outline, ...holes]
  for (let one = 0; one < all.length; one += 1)
    for (let two = one + 1; two < all.length; two += 1) {
      const [a, b] = [all[one]!, all[two]!]
      if (a.some((p, i) => b.some((q, j) => cross(p, a[next(i, a.length)]!, q, b[next(j, b.length)]!)))) return false
      if (one === 0 ? !isInside(b[0]!, a) : isInside(b[0]!, a) || isInside(a[0]!, b)) return false
    }
  return true
}

/** Every edge moved `by` to its left. */
export function movedIn(points: ReadonlyArray<P2>, by: number): P2[] {
  const n = points.length
  return points.map((b, i) => {
    const [a, c] = [points[last(i, n)]!, points[next(i, n)]!]
    const [one, two] = [Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, Math.hypot(c[0] - b[0], c[1] - b[1]) || 1]
    const [ux, uy, vx, vy] = [(b[0] - a[0]) / one, (b[1] - a[1]) / one, (c[0] - b[0]) / two, (c[1] - b[1]) / two]
    /* Along the middle of the two edges' normals, further out the sharper the corner, up to a point. */
    const [mx, my] = [-uy - vy, ux + vx]
    const long = Math.max(0.25, (mx * mx + my * my) / 2)
    return [b[0] + (mx * by) / long, b[1] + (my * by) / long] as const
  })
}

/** Moved in, and still the same outline: no edge turned round, nothing crossed. */
function holds(from: ReadonlyArray<P2>, to: ReadonlyArray<P2>): boolean {
  const n = from.length
  for (let i = 0; i < n; i += 1) {
    const j = next(i, n)
    if ((from[j]![0] - from[i]![0]) * (to[j]![0] - to[i]![0]) + (from[j]![1] - from[i]![1]) * (to[j]![1] - to[i]![1]) <= 0) return false
  }
  return areaOf(from) > 0 === areaOf(to) > 0 && !crossesItself(to)
}
/** The most of these it can be moved in by, all its loops at once. 0 when none will do. */
export function roomFor(loops: ReadonlyArray<ReadonlyArray<P2>>, wanted: ReadonlyArray<number>): number {
  for (const by of wanted) {
    const moved = loops.map((loop) => movedIn(loop, by))
    if (moved.every((loop, i) => holds(loops[i]!, loop)) && (loops.length === 1 || areApart(moved[0]!, moved.slice(1)))) return by
  }
  return 0
}

/** Points in place of a corner: `from` and `to` are how far along its two edges it is taken off. `pieces`: 1 is a flat bevel. */
export function rounded<P extends ReadonlyArray<number>>(before: P, at: P, after: P, off: number, pieces: number, most = 0.36): P[] {
  const far = (a: P, b: P) => Math.hypot(...a.map((v, k) => v - b[k]!))
  const mix = (a: ReadonlyArray<number>, b: ReadonlyArray<number>, t: number) => a.map((v, k) => v + (b[k]! - v) * t)
  const [one, two] = [far(before, at), far(at, after)]
  const by = Math.min(off, one * most, two * most)
  const [from, to] = [mix(at, before, by / (one || 1)), mix(at, after, by / (two || 1))]
  return Array.from({ length: pieces + 1 }, (_, i) => mix(mix(from, at, i / pieces), mix(at, to, i / pieces), i / pieces) as unknown as P)
}

/** The outline without its sharp corners. `owner`: which corner of the outline each point came from. */
export function softened(points: ReadonlyArray<P2>, sharp: ReadonlyArray<boolean>, off: number, pieces: number): { points: P2[]; owner: number[] } {
  const out: P2[] = []
  const owner: number[] = []
  points.forEach((point, i) => {
    const made = sharp[i] && off > 0 ? rounded(points[last(i, points.length)]!, point, points[next(i, points.length)]!, off, pieces) : [point]
    for (const one of made) {
      out.push(one)
      owner.push(i)
    }
  })
  return { points: out, owner }
}

export type Fill = { points: P2[]; faces: number[][] }

/**
 * A flat face over an outline and its holes. SHADING DECIDES HOW: the engine shades every surface round from corner
 * to corner, each face counting by its size, so a rim point with only a sliver of the flat face beside it would drag
 * the bevel's light far over it. A round outline is a fan to its middle; any other gets a band of its own along the
 * rim first, and what lies inside that is flat all through.
 * The first points are those of the loops, in their order.
 */
export function filled(loops: ReadonlyArray<ReadonlyArray<P2>>, corners: ReadonlyArray<ReadonlyArray<P2>>, owners: ReadonlyArray<ReadonlyArray<number>>, bevel: number, widths: ReadonlyArray<number> = [6, 4, 2.6, 1.8]): Fill {
  const points: P2[] = loops.flat()
  const faces: number[][] = []
  const starts = loops.map((_, i) => loops.slice(0, i).reduce((sum, loop) => sum + loop.length, 0))
  const rim = loops[0]!
  /* No sharp corner left out of it, and nowhere hollow: a curve. */
  const isRound = loops.length === 1 && rim.length >= 8 && rim.length === corners[0]!.length && rim.every((_, i) => turnAt(rim, i) > -1)
  if (isRound) {
    points.push([rim.reduce((sum, [x]) => sum + x, 0) / rim.length, rim.reduce((sum, [, y]) => sum + y, 0) / rim.length])
    return { points, faces: rim.map((_, i) => [i, next(i, rim.length), rim.length]) }
  }
  const width = bevel > 0 ? roomFor(corners, widths.map((times) => times * bevel)) : 0
  let inner: ReadonlyArray<ReadonlyArray<P2>> = loops
  let first = starts
  if (width) {
    inner = corners.map((loop) => movedIn(loop, width))
    let at = points.length
    first = inner.map((loop) => (at += loop.length) - loop.length)
    points.push(...inner.flat())
    loops.forEach((loop, l) =>
      loop.forEach((_, i) => {
        const j = next(i, loop.length)
        const [a, b] = [owners[l]![i]!, owners[l]![j]!]
        faces.push(a === b ? [starts[l]! + i, starts[l]! + j, first[l]! + a] : [starts[l]! + i, starts[l]! + j, first[l]! + b, first[l]! + a])
      }),
    )
  }
  if (inner.length === 1 && inner[0]!.length === 4 && [0, 1, 2, 3].every((i) => turnAt(inner[0]!, i) > 1)) faces.push([0, 1, 2, 3].map((i) => first[0]! + i))
  else {
    const places = inner.flatMap((loop, l) => loop.map((_, i) => first[l]! + i))
    for (const face of triangulate(inner[0]!, inner.slice(1))) faces.push(face.map((i) => places[i]!))
  }
  return { points, faces }
}
