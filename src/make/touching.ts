import { meet } from './pieces.ts'
import type { P3 } from './recipe.ts'
import { boxOf, type Shell } from './shapes.ts'
import { Tree } from './tree.ts'

/**
 * WHAT HANGS IN THE AIR. The slip that code makes most, and that a picture from the front does not show: a handle a
 * little in front of its door, a wheel beside its axle. Found by sums, so an agent hears of it without paying for a look.
 */

/** Nearer than this counts as touching: things that lie flat on each other are apart by a rounding error. */
const NEAR = 0.006

type Solid = { part: string; box: ReturnType<typeof boxOf>; corners: ReadonlyArray<P3>; tree: Tree }
export type Built = { part: string; shells: ReadonlyArray<Shell> }
/** Parts of the scene nothing more is known of than where they are. */
export type Other = { part: string; box: ReturnType<typeof boxOf> }

const solidOf = (part: string, shell: Shell): Solid => ({ part, box: boxOf(shell.points), corners: shell.points, tree: new Tree(shell) })

function touch(a: Solid, b: Solid): boolean {
  if (!meet(a.box, b.box, NEAR)) return false
  if (b.tree.holds(a.corners[0]!) || a.tree.holds(b.corners[0]!)) return true
  if (a.tree.isCutBy(b.tree) || b.tree.isCutBy(a.tree)) return true
  return a.corners.some((corner) => b.tree.far(corner, NEAR) < NEAR) || b.corners.some((corner) => a.tree.far(corner, NEAR) < NEAR)
}

export type Loose = { part: string; pieces: number; of: number; gap: number; from: string }

/** Built pieces that are not joined to the main body of the model, each part once, with how far off it is. */
export function looseOf(built: ReadonlyArray<Built>, others: ReadonlyArray<Other> = []): Loose[] {
  const solids = built.flatMap(({ part, shells }) => shells.map((shell) => solidOf(part, shell)))
  const count = solids.length + others.length
  if (count < 2) return []
  const boxes = [...solids.map(({ box }) => box), ...others.map(({ box }) => box)]
  const group = Array.from({ length: count }, (_, i) => i)
  const root = (i: number): number => (group[i] === i ? i : (group[i] = root(group[i]!)))
  for (let i = 0; i < count; i += 1)
    for (let j = i + 1; j < count; j += 1) {
      if (root(i) === root(j)) continue
      const joined = i < solids.length && j < solids.length ? touch(solids[i]!, solids[j]!) : meet(boxes[i]!, boxes[j]!, NEAR)
      if (joined) group[root(i)] = root(j)
    }
  const room = ({ low, high }: Solid['box']) => high.reduce((all, v, k) => all * (v - low[k]!), 1)
  const sizes = new Map<number, number>()
  boxes.forEach((box, i) => sizes.set(root(i), (sizes.get(root(i)) ?? 0) + room(box)))
  const main = [...sizes].reduce((best, one) => (one[1] > best[1] ? one : best))[0]
  const body = solids.filter((_, i) => root(i) === main)
  const loose = new Map<string, Loose>()
  solids.forEach((solid, i) => {
    if (root(i) === main) return
    const known = loose.get(solid.part)
    if (known) return void (known.pieces += 1)
    let [gap, from] = [Infinity, '']
    for (const one of body) for (const corner of solid.corners) {
      const far = one.tree.far(corner, gap)
      if (far < gap) [gap, from] = [far, one.part]
    }
    loose.set(solid.part, { part: solid.part, pieces: 1, of: solids.filter(({ part }) => part === solid.part).length, gap, from })
  })
  return [...loose.values()]
}

export function describeLoose(loose: ReadonlyArray<Loose>): string {
  if (!loose.length) return ''
  const each = loose.slice(0, 8).map(({ part, pieces, of, gap, from }) => `${part}${of > 1 ? ` (${pieces} of its ${of} pieces)` : ''}${Number.isFinite(gap) ? `, ${gap.toFixed(3)} from ${from === part ? 'the rest of it' : from}` : ''}`)
  return `Not touching the rest of the model: ${each.join('; ')}${loose.length > 8 ? `; and ${loose.length - 8} more` : ''}. Move it into what it belongs to, unless it is meant to stand apart.`
}
