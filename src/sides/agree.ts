import { boxOf, type Mask } from '../see/outline.ts'

/**
 * DO THESE PICTURES SHOW ONE THING? Angles drawn one by one after a single picture come out a little
 * different each time, and one that is really off would make a model of two things at once. What can be told
 * without looking at them: the outline from behind is the mirror image of the one from the front, and that of
 * the left side the mirror image of the right.
 *
 * WHICH WAY A SIDE LOOKS cannot be told from numbers. Holding what stands out in the front view against the side
 * view's edges was tried on twelve known models and was wrong on people, whose bellies and feet stand out both
 * ways. The agent sees the drawn sides, and can say it was the other one.
 */

/**
 * Below this a side is drawn again; below `APART` even that did not help, and a person decides. True pictures of
 * one thing give 0.8 to 0.95: less for long things, which look larger at the near end.
 */
export const ALIKE = 0.75
export const APART = 0.65
const GRID = 128

/** How much of two outlines is the same, made equally tall and laid on their middles; `mirror`: one of them turned over. */
export function share(a: Mask, b: Mask, mirror = false): number {
  const [from, to] = [boxOf(a), boxOf(b)]
  if (!from || !to) return 0
  const inside = (mask: Mask, box: NonNullable<ReturnType<typeof boxOf>>, u: number, v: number) => {
    const by = box.y1 - box.y0
    const x = Math.floor((box.x0 + box.x1) / 2 + u * by)
    const y = Math.floor(box.y0 + v * by)
    return x >= 0 && y >= 0 && x < mask.width && y < mask.height && mask.data[y * mask.width + x] ? 1 : 0
  }
  const wide = Math.max((from.x1 - from.x0) / (from.y1 - from.y0), (to.x1 - to.x0) / (to.y1 - to.y0))
  let [both, any] = [0, 0]
  for (let row = 0; row < GRID; row += 1)
    for (let column = 0; column < GRID; column += 1) {
      const [u, v] = [((column + 0.5) / GRID - 0.5) * wide, (row + 0.5) / GRID]
      const [one, two] = [inside(a, from, u, v), inside(b, to, mirror ? -u : u, v)]
      both += one & two
      any += one | two
    }
  return any ? both / any : 0
}

/**
 * How well a drawn side fits the picture from across. `turned`: it was drawn looking the other way, which is
 * told by it being a copy of the opposite side instead of its mirror image, and put right by turning it over.
 */
export function fits(drawn: Mask, across: Mask, isSide: boolean): { share: number; turned: boolean } {
  const [mirrored, copied] = [share(drawn, across, true), isSide ? share(drawn, across) : 0]
  return copied > mirrored + 0.03 ? { share: copied, turned: true } : { share: mirrored, turned: false }
}
