import { areaOf, filled, roomFor, turnAt } from './outline.ts'
import type { P2, P3 } from './recipe.ts'
import type { Flat, Shell } from './shapes.ts'

/**
 * AFTER A CUT, FLAT FACES ARE LAID ANEW. What comes back from the engine is right in shape, but its flat faces are
 * long thin triangles from the new edge to the old ones, and the engine shades every surface round from corner to
 * corner: a box with a hole in it looked dented. So each face that was made flat, on the shape or on what cut it, gets
 * a narrow band along all of its edges, and inside that it is flat all through.
 */

const minus = (a: P3, b: P3): P3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const dot = (a: P3, b: P3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a: P3, b: P3): P3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const unit = (a: P3): P3 => {
  const long = Math.hypot(...a) || 1
  return [a[0] / long, a[1] / long, a[2] / long]
}

/** Faces that hang together by their edges. */
function pieces(faces: ReadonlyArray<ReadonlyArray<number>>, ids: ReadonlyArray<number>): number[][] {
  const at = new Map<string, number>()
  for (const id of ids) faces[id]!.forEach((a, i, face) => at.set(`${a}>${face[(i + 1) % face.length]!}`, id))
  const left = new Set(ids)
  const out: number[][] = []
  for (const start of ids) {
    if (!left.delete(start)) continue
    const piece = [start]
    for (const id of piece)
      faces[id]!.forEach((a, i, face) => {
        const beside = at.get(`${face[(i + 1) % face.length]!}>${a}`)
        if (beside !== undefined && left.delete(beside)) piece.push(beside)
      })
    out.push(piece)
  }
  return out
}

/** Round the edge of a piece, and round each hole in it. `null` where it touches itself at a corner. */
function loopsOf(faces: ReadonlyArray<ReadonlyArray<number>>, piece: ReadonlyArray<number>): number[][] | null {
  const edges = new Set<string>()
  for (const id of piece) faces[id]!.forEach((a, i, face) => edges.add(`${a}>${face[(i + 1) % face.length]!}`))
  const after = new Map<number, number>()
  for (const edge of edges) {
    const [a, b] = edge.split('>').map(Number) as [number, number]
    if (edges.has(`${b}>${a}`)) continue
    if (after.has(a)) return null
    after.set(a, b)
  }
  const loops: number[][] = []
  while (after.size) {
    const loop: number[] = []
    for (let one = after.keys().next().value!; after.has(one); ) {
      const to = after.get(one)!
      after.delete(one)
      loop.push(one)
      one = to
    }
    if (loop.length < 3) return null
    loops.push(loop)
  }
  return loops
}

export function relaid(shell: Shell, flats: ReadonlyArray<Flat>, bevel: number): Shell {
  const points = [...shell.points]
  let faces = shell.faces
  const wide = Math.max(...[0, 1, 2].map((k) => points.reduce((most, p) => Math.max(most, Math.abs(p[k]!)), 0)))
  for (const [origin, one, two] of flats) {
    const normal = unit(cross(minus(one, origin), minus(two, origin)))
    const lies = points.map((p) => Math.abs(dot(minus(p, origin), normal)) < wide * 2e-5)
    const ids = faces.flatMap((face, id) => (face.every((i) => lies[i]) ? [id] : []))
    const gone = new Set<number>()
    const added: number[][] = []
    for (const piece of pieces(faces, ids)) {
      const loops = loopsOf(faces, piece)
      if (!loops) continue
      /* It may face either way: what was cut out leaves its own faces inside out. */
      const faced = piece.reduce((sum, id) => {
        const face = faces[id]!
        return face.slice(2).reduce((all, c, i) => all + dot(cross(minus(points[face[i + 1]!]!, points[face[0]!]!), minus(points[c]!, points[face[0]!]!)), normal), sum)
      }, 0)
      const up = faced < 0 ? ([-normal[0], -normal[1], -normal[2]] as P3) : normal
      const u = unit(minus(one, origin))
      const v = cross(up, u)
      const flat = loops.map((loop) => loop.map((i): P2 => [dot(minus(points[i]!, origin), u), dot(minus(points[i]!, origin), v)]))
      const order = loops.map((_, i) => i).sort((a, b) => areaOf(flat[b]!) - areaOf(flat[a]!))
      if (order.slice(1).some((i) => areaOf(flat[i]!) >= 0)) continue
      const rims = order.map((i) => flat[i]!)
      /* Points on a straight edge are its neighbours' business: the band runs from corner to corner. */
      const turns = rims.map((rim) => rim.map((_, i) => Math.abs(turnAt(rim, i)) > 0.6))
      if (turns.some((rim) => rim.filter(Boolean).length < 3)) continue
      const corners = rims.map((rim, l) => rim.filter((_, i) => turns[l]![i]))
      const owners = turns.map((rim) => {
        let owner = rim.filter(Boolean).length - 1
        let next = 0
        return rim.map((is) => (is ? (owner = next++) : owner))
      })
      const width = roomFor(corners, [6, 4, 2.6, 1.8, 1, 0.6, 0.35, 0.2].map((times) => times * bevel))
      if (!width) continue
      const laid = filled(rims, corners, owners, width, [1])
      const known = order.flatMap((i) => loops[i]!)
      const from = points.length - known.length
      for (const [x, y] of laid.points.slice(known.length)) points.push([origin[0] + u[0] * x + v[0] * y, origin[1] + u[1] * x + v[1] * y, origin[2] + u[2] * x + v[2] * y])
      for (const id of piece) gone.add(id)
      for (const face of laid.faces) added.push(face.map((i) => (i < known.length ? known[i]! : from + i)))
    }
    if (gone.size) faces = [...faces.filter((_, id) => !gone.has(id)), ...added]
  }
  /* The points that were in the middle of the old ones. */
  const used = new Map<number, number>()
  const kept: P3[] = []
  const renamed = faces.map((face) => face.map((i) => used.get(i) ?? (used.set(i, kept.push(points[i]!) - 1), used.get(i)!)))
  return { ...shell, points: kept, faces: renamed }
}
