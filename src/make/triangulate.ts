import type { P2 } from './recipe.ts'

/**
 * A FLAT SHAPE WITH HOLES, IN TRIANGLES. Each hole is joined to the outline by the shortest cut that crosses nothing, and then
 * ear after ear is taken off. EVERY POINT IS USED, also one in the middle of a straight edge: the walls of the solid meet the
 * face there, and leaving one out would leave a crack.
 *
 * The outline goes round to the left, the holes to the right. The numbers count through all loops, one after the other.
 */
export function triangulate(outline: ReadonlyArray<P2>, holes: ReadonlyArray<ReadonlyArray<P2>> = []): Array<[number, number, number]> {
  const points = [outline, ...holes].flat()
  const starts = holes.map((_, i) => [outline, ...holes.slice(0, i)].reduce((sum, loop) => sum + loop.length, 0))
  let ring = outline.map((_, i) => i)
  const left = holes.map((hole, i) => hole.map((_, k) => starts[i]! + k))
  while (left.length) {
    const { hole, from, to } = shortestCut(points, ring, left)
    const [loop] = left.splice(hole, 1) as [number[]]
    ring = [...ring.slice(0, to + 1), ...loop.slice(from), ...loop.slice(0, from + 1), ...ring.slice(to)]
  }
  return ears(points, ring)
}

/** Above 0: c lies to the left of the line from a to b. */
const side = (a: P2, b: P2, c: P2) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
const far = (a: P2, b: P2) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2
const same = (a: P2, b: P2) => a[0] === b[0] && a[1] === b[1]

/** Whether c to d touches a to b anywhere but at their ends. */
function meets(a: P2, b: P2, c: P2, d: P2): boolean {
  const [one, two, three, four] = [side(a, b, c), side(a, b, d), side(c, d, a), side(c, d, b)]
  if (one * two < 0 && three * four < 0) return true
  return [c, d].some((p) => !same(p, a) && !same(p, b) && side(a, b, p) === 0 && (p[0] - a[0]) * (p[0] - b[0]) + (p[1] - a[1]) * (p[1] - b[1]) < 0)
}

/** Whether the line to `aim` starts off into the shape, from the ring's point at `i`. */
function opens(points: ReadonlyArray<P2>, ring: ReadonlyArray<number>, i: number, aim: P2): boolean {
  const [a, b, c] = [points[ring[(i + ring.length - 1) % ring.length]!]!, points[ring[i]!]!, points[ring[(i + 1) % ring.length]!]!]
  const [before, after] = [side(a, b, aim) > 0, side(b, c, aim) > 0]
  return side(a, b, c) > 0 ? before && after : before || after
}

function shortestCut(points: ReadonlyArray<P2>, ring: ReadonlyArray<number>, holes: ReadonlyArray<ReadonlyArray<number>>) {
  const cuts = holes.flatMap((hole, h) => hole.flatMap((p, from) => ring.map((q, to) => ({ hole: h, from, to, long: far(points[p]!, points[q]!) })))).sort((a, b) => a.long - b.long)
  const edges = [ring, ...holes].flatMap((loop) => loop.map((p, i) => [points[p]!, points[loop[(i + 1) % loop.length]!]!] as const))
  const free = cuts.find(({ hole, from, to }) => {
    const [p, q] = [points[holes[hole]![from]!]!, points[ring[to]!]!]
    return opens(points, ring, to, p) && !edges.some(([a, b]) => meets(p, q, a, b))
  })
  return free ?? cuts[0]!
}

function ears(points: ReadonlyArray<P2>, whole: ReadonlyArray<number>): Array<[number, number, number]> {
  const ring = [...whole]
  const out: Array<[number, number, number]> = []
  let i = 0
  let tried = 0
  while (ring.length > 3) {
    const n = ring.length
    const [p, q, r] = [ring[(i + n - 1) % n]!, ring[i % n]!, ring[(i + 1) % n]!]
    const [a, b, c] = [points[p]!, points[q]!, points[r]!]
    /* First only true ears; then, where rounding leaves none, what is at least not turned over; and then whatever is left. */
    const good = tried < n ? side(a, b, c) > 0 && !ring.some((k) => isIn(points[k]!, a, b, c)) : tried < 2 * n ? side(a, b, c) > 0 : true
    if (!good) {
      i = (i + 1) % n
      tried += 1
      continue
    }
    out.push([p, q, r])
    ring.splice(i % n, 1)
    /* On to the next but one, or every ear would hang on the same point. */
    i = (i + 1) % ring.length
    tried = 0
  }
  if (ring.length === 3) out.push([ring[0]!, ring[1]!, ring[2]!])
  return out
}

const isIn = (p: P2, a: P2, b: P2, c: P2) => !same(p, a) && !same(p, b) && !same(p, c) && side(a, b, p) >= 0 && side(b, c, p) >= 0 && side(c, a, p) >= 0
