import { shapeOf, boxOf, type Shell } from './shapes.ts'
import type { Move, Node, Op, P3 } from './recipe.ts'

/** ALL THE PIECES OF ONE PART, in their places: closed shells, and those something is still to be cut out of. */
export type Piece = { solid: Shell; tools: Shell[] }

/** More than this in one step is a slip, or a model nobody can use. */
const MOST_FACES = 80_000

const turning = ([x, y, z]: P3, axis: 0 | 1 | 2, degrees: number): P3 => {
  const [c, s] = [Math.cos((degrees * Math.PI) / 180), Math.sin((degrees * Math.PI) / 180)]
  return axis === 0 ? [x, y * c - z * s, y * s + z * c] : axis === 1 ? [x * c + z * s, y, z * c - x * s] : [x * c - y * s, x * s + y * c, z]
}
function moved(shell: Shell, [name, x, y, z]: Move): Shell {
  const to = (p: P3): P3 =>
    name === 'move' ? [p[0] + x, p[1] + y, p[2] + z] : name === 'scale' ? [p[0] * x, p[1] * y, p[2] * z] : turning(turning(turning(p, 0, x), 1, y), 2, z)
  return { ...shell, points: shell.points.map(to), ...(shell.flats ? { flats: shell.flats.map(([a, b, c]) => [to(a), to(b), to(c)] as const) } : {}), ...(name === 'scale' && x * y * z < 0 ? { faces: shell.faces.map((face) => [...face].reverse()) } : {}) }
}
const each = (piece: Piece, what: (shell: Shell) => Shell): Piece => ({ solid: what(piece.solid), tools: piece.tools.map(what) })

function done(pieces: Piece[], op: Op): Piece[] {
  if (op[0] === 'mirror') {
    const flip: Move = ['scale', op[1] === 'x' ? -1 : 1, op[1] === 'y' ? -1 : 1, op[1] === 'z' ? -1 : 1]
    return [...pieces, ...pieces.map((piece) => each(piece, (shell) => moved(shell, flip)))]
  }
  if (op[0] === 'copies') return op[1].flatMap((moves) => pieces.map((piece) => each(piece, (shell) => moves.reduce(moved, shell))))
  return pieces.map((piece) => each(piece, (shell) => moved(shell, op as Move)))
}

export const meet = (a: ReturnType<typeof boxOf>, b: ReturnType<typeof boxOf>, room = 0) => [0, 1, 2].every((k) => a.low[k]! <= b.high[k]! + room && b.low[k]! <= a.high[k]! + room)
export const facesOf = (pieces: ReadonlyArray<Piece>) => pieces.reduce((sum, { solid }) => sum + solid.faces.length, 0)

export function piecesOf(node: Node): Piece[] {
  let pieces: Piece[]
  if (node.is === 'group') {
    pieces = node.of.flatMap(piecesOf)
    for (const op of node.ops) {
      const copies = op[0] === 'copies' ? op[1].length : op[0] === 'mirror' ? 2 : 1
      if (facesOf(pieces) * copies > MOST_FACES) throw new Error(`That is more than ${MOST_FACES} faces. Fewer copies, or fewer sides on what is copied`)
      pieces = done(pieces, op)
    }
    if (node.color) pieces = pieces.map((piece) => each(piece, (shell) => ({ color: node.color!, ...shell })))
  } else if (node.is === 'cut') {
    const tools = node.by.flatMap(piecesOf).map((piece) => {
      if (piece.tools.length) throw new Error('cut: what is cut away cannot have a cut in it itself')
      return piece.solid
    })
    pieces = node.of.flatMap(piecesOf).map(({ solid, tools: before }) => ({ solid, tools: [...before, ...tools.filter((tool) => meet(boxOf(solid.points), boxOf(tool.points)))] }))
    if (!pieces.some((piece) => piece.tools.length)) throw new Error('cut: what is to be cut away does not reach the shape')
  } else pieces = [{ solid: shapeOf(node), tools: [] }]
  if (facesOf(pieces) > MOST_FACES) throw new Error(`That is more than ${MOST_FACES} faces. Fewer copies, or fewer sides on what is copied`)
  return pieces
}
