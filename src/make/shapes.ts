import { SHARP, areApart, crossesItself, facetsOf, filled, movedIn, roomFor, rounded, sharpOf, softened, turned } from './outline.ts'
import type { P2, P3, Solid } from './recipe.ts'

/**
 * SOLIDS FROM WHAT WAS ASKED, each one closed. Made for how the engine shades (round, from corner to corner) and
 * for how a game wants it: every sharp edge gets a small real bevel, which is what catches the light and tells wood
 * from cardboard; flat faces stay flat; and what is round has as many sides as can be seen at its size, no more.
 */

/** `faces`: three or four points each, seen from outside going round to the left. */
export type Shell = { points: P3[]; faces: number[][]; color?: string; flats?: Flat[] }
/** Three places on a face that was made flat: a cut needs to know (`flats.ts`). */
export type Flat = readonly [P3, P3, P3]

/** How far a round thing may lie from its true curve. Of a model 2 tall that is about a pixel on a full screen. */
const OFF = 0.002
const MOST_SIDES = 64
/** In fours, so a side always faces the front. */
export const sidesFor = (r: number, asked?: number, least = 8) =>
  asked ?? Math.min(MOST_SIDES, Math.max(least, Math.ceil(Math.PI / Math.acos(1 - OFF / Math.max(r, OFF * 2)) / 4) * 4))
/** For an edge nobody said anything about. `thin`: the thinnest the thing is. */
export const bevelFor = (thin: number, asked?: number) => (asked === undefined ? Math.min(0.016, thin * 0.12) : Math.min(asked, thin * 0.48))
const piecesFor = (bevel: number) => (bevel < 0.03 ? 1 : bevel < 0.09 ? 2 : bevel < 0.2 ? 3 : 5)

const add = (a: P3, b: P3, by = 1): P3 => [a[0] + b[0] * by, a[1] + b[1] * by, a[2] + b[2] * by]
const minus = (a: P3, b: P3) => add(a, b, -1)
const dot = (a: P3, b: P3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a: P3, b: P3): P3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const unit = (a: P3): P3 => {
  const long = Math.hypot(...a)
  return long > 1e-12 ? [a[0] / long, a[1] / long, a[2] / long] : [0, 0, 0]
}
const between = (a: P2, b: P2, t: number): P2 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]

export function volumeOf({ points, faces }: Pick<Shell, 'points' | 'faces'>): number {
  let sum = 0
  for (const face of faces) for (let i = 2; i < face.length; i += 1) sum += dot(points[face[0]!]!, cross(points[face[i - 1]!]!, points[face[i]!]!))
  return sum / 6
}
export function boxOf(points: ReadonlyArray<P3>): { low: P3; high: P3 } {
  const [low, high] = [[Infinity, Infinity, Infinity], [-Infinity, -Infinity, -Infinity]] as [[number, number, number], [number, number, number]]
  for (const point of points)
    for (const k of [0, 1, 2] as const) {
      low[k] = Math.min(low[k], point[k])
      high[k] = Math.max(high[k], point[k])
    }
  return { low, high }
}

/** Points in one place become one, faces that came to nothing go, and it is turned to face outwards. */
function finished({ points, faces, flats }: Skin, called: string): Shell {
  const { low, high } = boxOf(points)
  const step = Math.max(...minus(high, low)) * 4e-6 || 1
  const places = new Map<string, number>()
  const out: Shell = { points: [], faces: [], flats }
  const at = points.map((p) => {
    const key = p.map((v, k) => Math.round((v - low[k]!) / step)).join()
    const known = places.get(key)
    if (known !== undefined) return known
    places.set(key, out.points.length)
    return out.points.push(p) - 1
  })
  for (const face of faces) {
    const kept = face.map((i) => at[i]!).filter((one, i, all) => one !== all[(i + 1) % all.length])
    if (kept.length > 2 && new Set(kept).size === kept.length) out.faces.push(kept)
  }
  const volume = volumeOf(out)
  if (!(Math.abs(volume) > 1e-12)) throw new Error(`${called}: it has no volume with these numbers`)
  if (volume < 0) for (const face of out.faces) face.reverse()
  return out
}

/** Collects the rows of points a surface runs through, and what closes it. */
class Skin {
  points: P3[] = []
  faces: number[][] = []
  flats: Flat[] = []
  rows(rows: ReadonlyArray<ReadonlyArray<P3>>, closed = false) {
    const [from, wide] = [this.points.length, rows[0]!.length]
    for (const row of rows) this.points.push(...row)
    for (let r = 0; r < (closed ? rows.length : rows.length - 1); r += 1)
      for (let i = 0; i < wide; i += 1) {
        const [a, b] = [from + r * wide, from + ((r + 1) % rows.length) * wide]
        const j = (i + 1) % wide
        this.faces.push([a + i, a + j, b + j, b + i])
      }
  }
  /** The wall between two corners, over two rows: flat unless it is twisted. */
  wall(a: P3, b: P3, c: P3, d: P3) {
    const out = cross(minus(b, a), minus(c, a))
    if (Math.abs(dot(minus(d, a), unit(out))) < 1e-6 && dot(out, out) > 1e-14) this.flats.push([a, b, c])
  }
  /** `level`: three places on it. */
  flat(points: ReadonlyArray<P3>, faces: ReadonlyArray<ReadonlyArray<number>>, backwards: boolean, level: Flat) {
    const from = this.points.length
    this.points.push(...points)
    if (points.length) this.flats.push(level)
    for (const face of faces) this.faces.push((backwards ? [...face].reverse() : [...face]).map((i) => from + i))
  }
}

/** Where the surface bends sharply from one row to the next, the edge is taken off. The first and last row stay. */
function withBevels(rows: ReadonlyArray<ReadonlyArray<P3>>, bevel: number, pieces: number, closed = false): P3[][] {
  const n = rows.length
  return rows.flatMap((row, r) => {
    if (!bevel || (!closed && (r === 0 || r === n - 1))) return [[...row]]
    const [before, after] = [rows[(r + n - 1) % n]!, rows[(r + 1) % n]!]
    const bends = row.some((point, i) => {
      const [one, two] = [unit(minus(point, before[i]!)), unit(minus(after[i]!, point))]
      return dot(one, one) > 0 && dot(two, two) > 0 && dot(one, two) < Math.cos((SHARP * Math.PI) / 180)
    })
    if (!bends) return [[...row]]
    const made = row.map((point, i) => rounded(before[i]!, point, after[i]!, bevel, pieces))
    return Array.from({ length: pieces + 1 }, (_, k) => made.map((one) => one[k]!))
  })
}

/**
 * How a solid ends flat: the edge round its end taken off, and the face. `at`: its outlines (soft) so far before the
 * end; `raw`: the outline at the end with its corners. Rows run from the wall to the face.
 */
function ending(at: (before: number) => P2[][], raw: P2[][], owners: number[][], bevel: number, pieces: number, lay: (point: P2, before: number) => P3) {
  const loops = at(0)
  const room = bevel > 0 ? roomFor(loops, [bevel, bevel * 0.6, bevel * 0.3]) : 0
  const steps = room ? Array.from({ length: pieces + 1 }, (_, k) => (k / pieces) * (Math.PI / 2)) : [Math.PI / 2]
  const rows = loops.map((_, l) =>
    steps.map((angle) => {
      const before = room * (1 - Math.sin(angle))
      return movedIn(at(before)[l]!, room * (1 - Math.cos(angle))).map((point) => lay(point, before))
    }),
  )
  const face = filled(loops.map((loop) => movedIn(loop, room)), raw, owners, room)
  return { rows, points: face.points.map((point) => lay(point, 0)), faces: face.faces }
}

const refuseCrossing = (called: string, what: string, points: ReadonlyArray<P2>, open = false) => {
  const found = crossesItself(points, open)
  if (found) throw new Error(`${called}: ${what} crosses itself, between points ${found[0] + 1}-${found[0] + 2} and ${found[1] + 1}-${found[1] + 2}`)
}
const spread = (points: ReadonlyArray<P2>) => {
  const [xs, ys] = [points.map((p) => p[0]), points.map((p) => p[1])]
  return Math.min(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys))
}

type Section = { w: number; loops: P2[][] }
/** Outlines on top of each other, all with the same points: walls between them, a face at each end. */
function stacked(sections: Section[], lay: (point: P2, w: number) => P3, called: string, bevel: number): Shell {
  const pieces = piecesFor(bevel)
  const isTip = ({ loops }: Section) => loops[0]!.every(([x, y]) => x === loops[0]![0]![0] && y === loops[0]![0]![1])
  const whole = sections.filter((section) => !isTip(section))
  const sharp = whole[0]!.loops.map((loop, l) => loop.map((_, i) => whole.some((section) => facetsOf(section.loops[l]!)[i])))
  const soft = sections.map((section) => section.loops.map((loop, l) => softened(loop, sharp[l]!, bevel, pieces)))
  const owners = soft[0]!.map((one) => one.owner)
  const skin = new Skin()
  const end = (last: boolean) => {
    const [here, near] = last ? [sections.length - 1, sections.length - 2] : [0, 1]
    const [section, far] = [sections[here]!, sections[near]!.w - sections[here]!.w]
    if (isTip(section)) return null
    const at = (before: number) => soft[here]!.map(({ points }, l) => points.map((point, i) => between(point, soft[near]![l]!.points[i]!, far ? Math.min(1, before / Math.abs(far)) : 0)))
    return ending(at, section.loops, owners, Math.min(bevel, Math.abs(far) * 0.45), pieces, (point, before) => lay(point, section.w + Math.sign(far) * before))
  }
  const [first, last] = [end(false), end(true)]
  soft[0]!.forEach((_, l) => {
    const rows = withBevels(sections.map((section, s) => soft[s]![l]!.points.map((point) => lay(point, section.w))), bevel, pieces)
    skin.rows([...(first ? [...first.rows[l]!].reverse() : rows.slice(0, 1)), ...rows.slice(1, -1), ...(last ? last.rows[l]! : rows.slice(-1))])
  })
  const level = (w: number): Flat => [lay([0, 0], w), lay([1, 0], w), lay([0, 1], w)]
  if (first) skin.flat(first.points, first.faces, true, level(sections[0]!.w))
  if (last) skin.flat(last.points, last.faces, false, level(sections.at(-1)!.w))
  sections.slice(1).forEach((upper, s) =>
    sharp.forEach((loop, l) =>
      loop.forEach((is, i) => {
        const j = (i + 1) % loop.length
        const [low, high] = [sections[s]!, upper]
        /* Laid out from the row that is not a tip. */
        const [one, two] = isTip(low) ? [high, low] : [low, high]
        if (is && loop[j]) skin.wall(lay(one.loops[l]![i]!, one.w), lay(one.loops[l]![j]!, one.w), lay(two.loops[l]![i]!, two.w), lay(two.loops[l]![j]!, two.w))
      }),
    ),
  )
  return finished(skin, called)
}

/** Outlines with other numbers of points, made alike: all are looked at from their middle, along the same lines. */
function alike(outlines: P2[][]): P2[][] {
  const whole = outlines.filter((one) => one.length > 1)
  const many = whole[0]!.length
  if (whole.every((one) => one.length === many)) return outlines.map((one) => (one.length > 1 ? one : Array.from({ length: many }, () => one[0]!)))
  const looks = outlines.map((outline) => {
    const middle: P2 = [outline.reduce((sum, [x]) => sum + x, 0) / outline.length, outline.reduce((sum, [, y]) => sum + y, 0) / outline.length]
    return { outline, middle, angles: outline.map(([x, y]) => Math.atan2(y - middle[1], x - middle[0])) }
  })
  for (const { outline, angles } of looks) {
    const turns = angles.reduce((sum, angle, i) => sum + (((angles[(i + 1) % angles.length]! - angle + Math.PI * 3) % (Math.PI * 2)) - Math.PI), 0)
    const back = angles.some((angle, i) => ((angles[(i + 1) % angles.length]! - angle + Math.PI * 3) % (Math.PI * 2)) - Math.PI < -1e-6)
    if (outline.length > 1 && (back || Math.abs(turns - Math.PI * 2) > 0.01)) throw new Error('loft: these sections have different numbers of points, and one of them is hollow. Give every section the same number of points')
  }
  const wanted: Array<{ angle: number; sharp: boolean }> = looks.flatMap(({ outline, angles }) => (outline.length > 1 ? angles.map((angle, i) => ({ angle, sharp: facetsOf(outline)[i]! })) : []))
  const kept: number[] = []
  const near = (a: number, b: number) => Math.abs(((a - b + Math.PI * 3) % (Math.PI * 2)) - Math.PI) < 0.05
  for (const { angle } of wanted.sort((a, b) => Number(b.sharp) - Number(a.sharp))) if (!kept.some((one) => near(one, angle))) kept.push(angle)
  kept.sort((a, b) => a - b)
  return looks.map(({ outline, middle, angles }) =>
    kept.map((angle): P2 => {
      if (outline.length === 1) return outline[0]!
      const corner = angles.findIndex((one) => near(one, angle))
      if (corner >= 0) return outline[corner]!
      const [dx, dy] = [Math.cos(angle), Math.sin(angle)]
      for (let i = 0; i < outline.length; i += 1) {
        const [a, b] = [outline[i]!, outline[(i + 1) % outline.length]!]
        const [ex, ey, ax, ay] = [b[0] - a[0], b[1] - a[1], a[0] - middle[0], a[1] - middle[1]]
        const flat = dx * ey - dy * ex
        if (Math.abs(flat) < 1e-12) continue
        const [far, along] = [(ax * ey - ay * ex) / flat, (ax * dy - ay * dx) / flat]
        if (far > 0 && along >= -1e-9 && along <= 1 + 1e-9) return [middle[0] + dx * far, middle[1] + dy * far]
      }
      return outline[0]!
    }),
  )
}

type Row = ReadonlyArray<number>
/** Between four in a line, `t` of the way from the second to the third (centripetal Catmull-Rom). */
function eased(four: readonly [Row, Row, Row, Row], t: number, size: number): number[] {
  const knots = [0]
  for (let i = 1; i < 4; i += 1) knots.push(knots[i - 1]! + Math.max(1e-6, Math.sqrt(Math.hypot(...four[i]!.slice(0, size).map((v, k) => v - four[i - 1]![k]!)))))
  const u = knots[1]! + t * (knots[2]! - knots[1]!)
  const mix = (a: Row, b: Row, from: number, to: number) => a.map((v, k) => (v * (to - u) + b[k]! * (u - from)) / (to - from))
  const one = [0, 1, 2].map((i) => mix(four[i]!, four[i + 1]!, knots[i]!, knots[i + 1]!))
  const two = [0, 1].map((i) => mix(one[i]!, one[i + 1]!, knots[i]!, knots[i + 2]!))
  return mix(two[0]!, two[1]!, knots[1]!, knots[2]!)
}
/** `size`: how many of the numbers are a place; the rest come along. */
function smoothed(rows: ReadonlyArray<Row>, steps: number, size: number, closed = false): number[][] {
  const n = rows.length
  const beyond = (a: Row, b: Row) => a.map((v, k) => 2 * v - b[k]!)
  const at = (i: number): Row => (closed ? rows[(i + n) % n]! : i < 0 ? beyond(rows[0]!, rows[1]!) : i >= n ? beyond(rows[n - 1]!, rows[n - 2]!) : rows[i]!)
  const out: number[][] = []
  for (let i = 0; i < (closed ? n : n - 1); i += 1) for (let s = 0; s < steps; s += 1) out.push(s ? eased([at(i - 1), at(i), at(i + 1), at(i + 2)], s / steps, size) : [...at(i)])
  if (!closed) out.push([...rows[n - 1]!])
  return out
}
/** Without the points a line runs through anyway (Douglas-Peucker). */
function thinned(rows: number[][], off: number): number[][] {
  if (rows.length < 3) return rows
  const [a, b] = [rows[0]!, rows.at(-1)!]
  const long = a.reduce((sum, v, k) => sum + (b[k]! - v) ** 2, 0)
  let [worst, at] = [off, 0]
  rows.forEach((row, i) => {
    const t = long ? Math.min(1, Math.max(0, row.reduce((sum, v, k) => sum + (v - a[k]!) * (b[k]! - a[k]!), 0) / long)) : 0
    const far = Math.hypot(...row.map((v, k) => v - a[k]! - (b[k]! - a[k]!) * t))
    if (far > worst) [worst, at] = [far, i]
  })
  return at ? [...thinned(rows.slice(0, at + 1), off).slice(0, -1), ...thinned(rows.slice(at), off)] : [a, b]
}

/** Round the Y axis. */
function lathed(given: P2[], called: string, asked: { bevel?: number; sides?: number }): Shell {
  const onAxis = (point: P2) => point[0] < 1e-6
  const [start, stop] = [given[0]!, given.at(-1)!]
  const closed = !onAxis(start) && !onAxis(stop)
  const profile: P2[] = closed ? given : [...(onAxis(start) ? [] : [[0, start[1]] as const]), ...given, ...(onAxis(stop) ? [] : [[0, stop[1]] as const])]
  refuseCrossing(called, 'the profile', profile, !closed)
  const wide = Math.max(...profile.map(([r]) => r))
  const heights = profile.map(([, y]) => y)
  const tall = Math.max(...heights) - Math.min(...heights)
  if (!(wide > 0) || !(tall > 0)) throw new Error(`${called}: it is flat. Points are [radius, height]`)
  const bevel = bevelFor(Math.min(tall, wide * 2), asked.bevel)
  const sharp = sharpOf(profile).map((is, i) => is && (closed || (i > 0 && i < profile.length - 1)))
  const { points } = softened(profile, sharp, bevel, piecesFor(bevel))
  const sides = sidesFor(wide, asked.sides)
  const skin = new Skin()
  skin.rows(
    points.map(([r, y]) => Array.from({ length: sides }, (_, i): P3 => [r * Math.cos((i / sides) * Math.PI * 2), y, r * Math.sin((i / sides) * Math.PI * 2)])),
    closed,
  )
  profile.forEach(([r, y], i) => {
    const after = profile[(i + 1) % profile.length]!
    if ((closed || i < profile.length - 1) && r !== after[0] && Math.abs(y - after[1]) < 1e-9) skin.flats.push([[0, y, 0], [1, y, 0], [0, y, 1]])
  })
  return finished(skin, called)
}

const arcOf = (r: number, y: number, from: number, to: number, steps: number): P2[] =>
  Array.from({ length: steps + 1 }, (_, i) => {
    const angle = ((from + ((to - from) * i) / steps) * Math.PI) / 180
    /* On the axis exactly, or the pole would be a tiny hole. */
    return [Math.abs(Math.cos(angle)) < 1e-9 ? 0 : r * Math.cos(angle), y + r * Math.sin(angle)]
  })

/** An outline along a path. The outline's own up stays up as long as the path lets it. */
function swept(solid: Extract<Solid, { is: 'tube' | 'sweep' }>): Shell {
  const { is, closed, straight, twist } = solid
  const thickest = Math.max(...solid.radius)
  const turns = !straight && solid.points.length > 2
  /* Each point with its thickness and how far round it is turned: smoothed together, thinned together. */
  let rows: number[][] = solid.points.map((point, i) => [...point, solid.radius.length > 1 ? solid.radius[i]! : solid.radius[0]!])
  if (closed) rows.push([...rows[0]!])
  if (turns) {
    const smooth = closed ? smoothed(rows.slice(0, -1), 10, 3, true) : smoothed(rows, 10, 3)
    if (closed) smooth.push([...smooth[0]!])
    rows = thinned(smooth, Math.max(OFF, thickest * 0.02))
  }
  if (twist) {
    const most = Math.ceil(Math.abs(twist) / 14)
    const each = Math.max(1, Math.ceil(most / (rows.length - 1)))
    rows = rows.flatMap((row, i) => (i ? Array.from({ length: each }, (_, s) => row.map((v, k) => rows[i - 1]![k]! + ((v - rows[i - 1]![k]!) * (s + 1)) / each)) : [row]))
  }
  if (closed) rows.pop()
  const n = rows.length
  const places = rows.map(([x, y, z]): P3 => [x!, y!, z!])
  const wide = rows.map((row) => Math.max(0, row[3]!))
  const step = (i: number) => unit(minus(places[(i + 1) % n]!, places[(i + n) % n]!))
  const ways = places.map((_, i): P3 => (closed ? unit(add(step(i + n - 1), step(i))) : i === 0 ? step(0) : i === n - 1 ? step(n - 2) : unit(add(step(i - 1), step(i)))))
  /* A path that turns straight back on itself. */
  ways.forEach((way, i) => {
    if (!dot(way, way)) throw new Error(`${is}: the path turns back on itself at point ${i + 1}`)
  })
  const upright: P3 = Math.abs(ways[0]![1]) > 0.94 ? [0, 0, 1] : [0, 1, 0]
  const ups: P3[] = [unit(add(upright, ways[0]!, -dot(upright, ways[0]!)))]
  const carried = (up: P3, from: P3, to: P3): P3 => {
    const axis = cross(from, to)
    const once = cross(axis, up)
    return unit(add(add(up, once), cross(axis, once), 1 / Math.max(1e-6, 1 + dot(from, to))))
  }
  for (let i = 1; i < n; i += 1) ups.push(carried(ups[i - 1]!, ways[i - 1]!, ways[i]!))
  let slip = 0
  if (closed) {
    const back = carried(ups[n - 1]!, ways[n - 1]!, ways[0]!)
    slip = Math.atan2(dot(cross(back, ups[0]!), ways[0]!), dot(back, ups[0]!))
  }
  const spun = (i: number) => (slip * i) / n + ((twist * Math.PI) / 180) * (i / (closed ? n : n - 1))

  const raw: P2[] = is === 'tube' ? arcOf(1, 0, 0, 360, sidesFor(thickest, solid.sides, 6)).slice(0, -1) : turned(solid.outline!, true)
  if (is === 'tube') raw.forEach(([, y], i) => (raw[i] = [Math.cos((i / raw.length) * Math.PI * 2), y]))
  if (is === 'sweep') refuseCrossing(is, 'the outline', raw)
  const thin = spread(raw) * thickest
  const bevel = bevelFor(thin, solid.bevel)
  const pieces = piecesFor(bevel)
  /* The outline is drawn at its own size and `radius` scales it: so is what is taken off. */
  const soft = softened(raw, is === 'tube' ? raw.map(() => false) : facetsOf(raw), bevel / thickest, pieces)
  const lay = (i: number, [x, y]: P2, along = 0): P3 => {
    const [way, up, angle] = [ways[i]!, ups[i]!, spun(i)]
    const aside = cross(way, up)
    const [u, v] = [x * Math.cos(angle) - y * Math.sin(angle), x * Math.sin(angle) + y * Math.cos(angle)]
    let off = add([aside[0] * u, aside[1] * u, aside[2] * u], up, v)
    if (straight && (closed || (i > 0 && i < n - 1))) {
      /* At a corner the outline is cut slantwise, so the tube keeps its thickness on both sides of it. */
      const [one, two] = [step(i + n - 1), step(i)]
      const [half, bend] = [Math.sqrt(Math.max(0.12, (1 + dot(one, two)) / 2)), unit(minus(two, one))]
      off = add(off, bend, dot(off, bend) * (1 / half - 1))
    }
    return add(add(places[i]!, off), way, along)
  }
  const sized = (points: ReadonlyArray<P2>, by: number) => points.map(([x, y]): P2 => [x * by, y * by])
  let body = places.map((_, i) => sized(soft.points, wide[i]!).map((point) => lay(i, point)))
  const skin = new Skin()
  if (straight) body = withBevels(body, Math.max(bevel, thickest * 0.25), 1, closed)
  if (closed) {
    skin.rows(body, true)
    return finished(skin, is)
  }
  const end = (last: boolean) => {
    const [i, near, out] = last ? [n - 1, n - 2, 1] : [0, 1, -1]
    const by = wide[i]!
    if (by < 1e-6) return null
    if (solid.round) {
      const steps = Math.max(2, Math.round(raw.length / 5))
      const deep = by * (is === 'tube' ? 1 : spread(raw) / 2)
      return { rows: [Array.from({ length: steps + 1 }, (_, s) => sized(soft.points, by * Math.cos((s / steps) * (Math.PI / 2))).map((point) => lay(i, s === steps ? [0, 0] : point, out * deep * Math.sin((s / steps) * (Math.PI / 2)))))], points: [], faces: [] }
    }
    const far = Math.hypot(...minus(places[near]!, places[i]!))
    return ending(() => [sized(soft.points, by)], [sized(raw, by)], [soft.owner], Math.min(bevel, by * spread(raw) * 0.4, far * 0.45), pieces, (point, before) => lay(i, point, -out * before))
  }
  const [first, last] = [end(false), end(true)]
  skin.rows([...(first ? [...first.rows[0]!].reverse() : body.slice(0, 1)), ...body.slice(1, -1), ...(last ? last.rows[0]! : body.slice(-1))])
  const level = (i: number): Flat => [lay(i, [0, 0]), lay(i, [1, 0]), lay(i, [0, 1])]
  if (first) skin.flat(first.points, first.faces, true, level(0))
  if (last) skin.flat(last.points, last.faces, false, level(n - 1))
  if (is === 'sweep' && n === 2) {
    const facets = facetsOf(raw)
    const [low, high] = [sized(raw, wide[0]!).map((point) => lay(0, point)), sized(raw, wide[1]!).map((point) => lay(1, point))]
    raw.forEach((_, i) => {
      const j = (i + 1) % raw.length
      if (facets[i] && facets[j]) skin.wall(low[i]!, low[j]!, high[i]!, high[j]!)
    })
  }
  return finished(skin, is)
}

const upright = ([x, z]: P2, y: number): P3 => [x, y, z]
const facing = ([x, y]: P2, z: number): P3 => [x, y, z]

export function shapeOf(solid: Solid): Shell {
  switch (solid.is) {
    case 'box': {
      const [w, h, d] = solid.size
      const outline: P2[] = [[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]]
      return stacked([-d / 2, d / 2].map((at) => ({ w: at, loops: [outline] })), facing, solid.is, bevelFor(Math.min(w, h, d), solid.bevel))
    }
    case 'cylinder': {
      const { r, h, top, sides } = solid
      if (!(r > 0) && !(top > 0)) throw new Error('cylinder: it has no radius')
      if (sides !== undefined && sides < 8) {
        const ring = (by: number): P2[] => (by > 0 ? Array.from({ length: sides }, (_, i): P2 => [by * Math.sin((i / sides) * Math.PI * 2), -by * Math.cos((i / sides) * Math.PI * 2)]) : Array.from({ length: sides }, (): P2 => [0, 0]))
        return stacked([{ w: -h / 2, loops: [ring(r)] }, { w: h / 2, loops: [ring(top)] }], upright, solid.is, bevelFor(Math.min(h, Math.max(r, top)), solid.bevel))
      }
      return lathed([[0, -h / 2], ...(r > 0 ? [[r, -h / 2] as const] : []), ...(top > 0 ? [[top, h / 2] as const] : []), [0, h / 2]], solid.is, solid)
    }
    case 'sphere': {
      const most = Math.max(...solid.r)
      const sides = sidesFor(most * 0.7, solid.sides)
      const round = lathed(arcOf(1, 0, -90, 90, Math.max(3, Math.round(sides / 2))), solid.is, { sides, bevel: 0 })
      return { ...round, points: round.points.map((p): P3 => [p[0] * solid.r[0], p[1] * solid.r[1], p[2] * solid.r[2]]) }
    }
    case 'dome': {
      const { r, h } = solid
      const sides = sidesFor(r * 0.7, solid.sides)
      const curve = arcOf(1, 0, 0, 90, Math.max(2, Math.round(sides / 4))).slice(1)
      return lathed([[0, -h * 0.15], [r, -h * 0.15], ...curve.map(([x, y]): P2 => [x * r, y * h])], solid.is, { sides, bevel: solid.bevel ?? 0 })
    }
    case 'capsule': {
      const { r, h } = solid
      const sides = sidesFor(r, solid.sides)
      const [steps, flat] = [Math.max(2, Math.round(sides / 4)), Math.max(0, h / 2 - r)]
      const ends = Math.min(1, h / 2 / r)
      const half = arcOf(r, 0, 0, 90, steps).map(([x, y]): P2 => [x, y * ends + flat])
      return lathed([...half.map(([x, y]): P2 => [x, -y]).reverse(), ...(flat > 0 ? half : half.slice(1))], solid.is, { sides, bevel: 0 })
    }
    case 'ring':
      return lathed(arcOf(solid.r, 0, 0, 360, sidesFor(solid.r, undefined, 6)).slice(0, -1).map(([x, y]): P2 => [x + solid.R, y]), solid.is, { sides: sidesFor(solid.R + solid.r, solid.sides, 12), bevel: 0 })
    case 'lathe':
      return lathed(solid.profile, solid.is, solid)
    case 'extrude': {
      const [outline, holes] = [turned(solid.outline, true), solid.holes.map((hole) => turned(hole, false))]
      refuseCrossing(solid.is, 'the outline', outline)
      holes.forEach((hole, i) => refuseCrossing(solid.is, `hole ${i + 1}`, hole))
      if (!areApart(outline, holes)) throw new Error('extrude: a hole is not all inside the outline, or runs into another hole')
      const loops = [outline, ...holes]
      const top = loops.map((loop) => loop.map(([x, y]): P2 => [x * solid.top, y * solid.top]))
      return stacked([{ w: -solid.depth / 2, loops }, { w: solid.depth / 2, loops: top }], facing, solid.is, bevelFor(Math.min(solid.depth, spread(outline)), solid.bevel))
    }
    case 'loft': {
      solid.sections.forEach(({ outline }, i) => {
        if (outline.length > 1) refuseCrossing(solid.is, `section ${i + 1}`, outline)
      })
      const outlines = alike(solid.sections.map(({ outline }) => (outline.length > 1 ? turned(outline, true) : outline)))
      let sections: Section[] = solid.sections.map(({ y }, i) => ({ w: y, loops: [outlines[i]!] }))
      if (solid.smooth && sections.length > 2)
        /* Each row a section: its height and where its middle is come first, for the pace; then all of its points. */
        sections = smoothed(sections.map(({ w, loops }) => [w, ...loops[0]!.flat()]), 4, 1 + loopsWide(sections)).map(([w, ...flat]) => ({ w: w!, loops: [Array.from({ length: flat.length / 2 }, (_, i): P2 => [flat[i * 2]!, flat[i * 2 + 1]!])] }))
      const thick = solid.sections.filter(({ outline }) => outline.length > 1).map(({ outline }) => spread(outline))
      return stacked(sections, upright, solid.is, bevelFor(Math.max(Math.min(...thick), Math.max(...thick) * 0.25), solid.bevel))
    }
    default:
      return swept(solid)
  }
}
const loopsWide = (sections: Section[]) => sections[0]!.loops[0]!.length * 2

/** For the tests, and for nothing else: an edge that two faces do not share, or that three do. */
export function openEdges({ faces }: Pick<Shell, 'faces'>): number {
  const edges = new Map<string, number>()
  for (const face of faces) face.forEach((a, i) => edges.set(`${a}>${face[(i + 1) % face.length]!}`, (edges.get(`${a}>${face[(i + 1) % face.length]!}`) ?? 0) + 1))
  return [...edges].filter(([edge, count]) => count !== 1 || !edges.has(edge.split('>').reverse().join('>'))).length
}
