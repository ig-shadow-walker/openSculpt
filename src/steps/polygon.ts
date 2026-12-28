import type { Setting } from './catalog.ts'

/**
 * EDGES AND FACES. One command of the program, `poly_op`, does ten things (bevel, extrude, inset …), each with
 * settings of its own that are not in the list of what the command takes. The agent's steps are held against
 * that list, so every size it gave was refused. `poly_op op=list` tells them, and is read here.
 */

export const POLY_OP = 'poly_op'
export const POLY_SELECT = 'poly_select'

export type Operation = { name: string; /** points, edges or faces. */ works: string; settings: ReadonlyArray<Setting> }

/** What a setting means. The program's list has only its range. */
const MEANS: Readonly<Record<string, string>> = {
  distance: 'How far out, as a share of the part’s size; below 0 goes in.',
  inset: 'Narrows the far end by this much, so the walls slant.',
  individual: 'Each face on its own, instead of all of them as one.',
  flat: 'Moves all of it in one direction, so it keeps its shape.',
  thickness: 'How far the border moves in: 0 not at all, 1 as far as it can.',
  depth: 'How far the inner faces move out, as a share of the part’s size; below 0 goes in.',
  width: 'How far it is cut back from the edge, as a share of the part’s size.',
  segments: 'Faces across: for a bevel 1 is a flat chamfer, 3 or more is round.',
  profile: 'The shape across: 0.25 flat, 0.5 round, 1 nearly square.',
  count: 'How many.',
  position: 'Where across the faces: 0.5 is the middle.',
  twist: 'Turns one side against the other, by this many points.',
  reverse: 'Joins the second border the other way round.',
}

/** Reads "extrude (faces, distance=0.1 [-0.5..0.5], flat=false); merge (points)". */
export function operationsOf(list: string): ReadonlyMap<string, Operation> {
  const found = new Map<string, Operation>()
  for (const [, name, works, rest] of list.matchAll(/(\w+) \((points|edges|faces)((?:, \w+=[^,)]+)*)\)/g)) {
    const settings = [...rest!.matchAll(/, (\w+)=(true|false|(\S+) \[(\S+)\.\.(\S+)\])/g)].map(([, key, value, usual, least, most]): Setting => {
      const about = MEANS[key!] ?? ''
      return usual === undefined
        ? { name: key!, type: 'bool', description: `${about} Default ${value}.`.trim() }
        : { name: key!, type: 'number', description: `${about} ${least} to ${most}, default ${usual}.`.trim(), range: [Number(least), Number(most)] }
    })
    found.set(name!, { name: name!, works: works!, settings })
  }
  return found
}

/**
 * Picking what to change. A camera's place in numbers is nothing an agent can write, and without one a rectangle
 * drawn over the front also takes the faces at the back: so it takes what faces the side it is drawn from.
 */
export const THROUGH: Setting = { name: 'through', type: 'bool', description: 'rect: also what faces away from that side. Default false.' }

export const ABOUT: Readonly<Record<string, string>> = {
  [POLY_OP]:
    'Change the edges, faces or points picked with poly_select, on a part with few and clean faces: bevel or chamfer edges, extrude or inset faces, add an edge loop, bridge a gap (span), delete, flip, merge and more. Each op has settings of its own. After "poly_select op=all", bevel rounds every sharp edge of a closed part. Do this before decimate: on a mesh that was lightened, bevel can leave holes.',
  [POLY_SELECT]:
    'Pick points, edges or faces of the part for poly_op; what is picked is told. poly_mode element=edges (faces, points) says which kind, faces at first. op: all, none, invert, grow, shrink, rect (x0 y0 x1 y1 seen from `view`), group (a face group), info, or by number: point, edge, face, loop, ring (`index`). It takes the place of what was picked, unless `add` or `remove`. Stays picked until another part is chosen.',
}

/** What it says when nothing is picked is about a mouse. */
export const forTheAgent = (why: string) => why.replace(/: click one, Shift\+click adds.*$/s, ', and nothing is picked: use poly_select first (op=all, or op=rect with a view).')
