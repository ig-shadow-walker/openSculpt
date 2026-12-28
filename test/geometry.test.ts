import { describe, it } from 'node:test'
import { piecesOf } from '../src/make/pieces.ts'
import { readRecipe, type P2, type P3 } from '../src/make/recipe.ts'
import { runCode } from '../src/make/sandbox.ts'
import type { Shell } from '../src/make/shapes.ts'
import { Tree } from '../src/make/tree.ts'
import { triangulate } from '../src/make/triangulate.ts'
import { expect } from './expect.ts'

/** The same numbers every time. */
const dice = (seed: number) => () => ((seed = (seed * 16807) % 2147483647) % 1e6) / 1e6
const area = (loop: ReadonlyArray<P2>) => loop.reduce((sum, [x, y], i) => sum + x * loop[(i + 1) % loop.length]![1] - loop[(i + 1) % loop.length]![0] * y, 0) / 2
const round = (n: number, r: number, [cx, cy]: P2, wobble = () => 1): P2[] => Array.from({ length: n }, (_, i) => {
  const [a, by] = [(i / n) * 2 * Math.PI, r * wobble()]
  return [cx + by * Math.cos(a), cy + by * Math.sin(a)]
})

describe('a flat shape in triangles', () => {
  const check = (outline: P2[], holes: P2[][]) => {
    const all = [outline, ...holes].flat()
    const faces = triangulate(outline, holes)
    const areas = faces.map(([a, b, c]) => area([all[a]!, all[b]!, all[c]!]))
    expect(Math.min(...areas)).toBeGreaterThan(-1e-9)
    expect(areas.reduce((sum, one) => sum + one, 0)).toBeCloseTo(area(outline) + holes.reduce((sum, hole) => sum + area(hole), 0), 6)
    expect(faces).toHaveLength(all.length - 2 + holes.length * 2)
    expect(new Set(faces.flat()).size).toBe(all.length)
  }
  it('covers it once, with every point used, whatever its shape', () => {
    const random = dice(7)
    for (let i = 0; i < 60; i += 1) check(round(5 + (i % 40), 1, [0, 0], () => 0.35 + random() * 0.65), [])
  })
  it('leaves the holes open, one or many, beside and above each other', () => {
    check([[0, 0], [1, 0], [1, 1], [0, 1]], [[[0.4, 0.4], [0.4, 0.6], [0.6, 0.6], [0.6, 0.4]]])
    const grid = [-0.6, -0.2, 0.2, 0.6].flatMap((x) => [-0.6, -0.2, 0.2, 0.6].map((y) => round(12, 0.12, [x, y]).reverse()))
    check([[-1, -1], [1, -1], [1, 1], [-1, 1]], grid)
  })
  it('keeps a point in the middle of a straight edge', () => check([[0, 0], [0.5, 0], [1, 0], [1, 0.5], [1, 1], [0, 1], [0, 0.3]], []))
})

describe('a shape in boxes', () => {
  const shell = async (code: string): Promise<Shell> => piecesOf(readRecipe(await runCode(`return ${code}`, ''))[0]!.node)[0]!.solid
  it('knows what is inside, and how far off the rest is', async () => {
    const tree = new Tree(await shell('sphere(0.5, { sides: 48 })'))
    const random = dice(3)
    for (let i = 0; i < 400; i += 1) {
      const point = [random() * 2 - 1, random() * 2 - 1, random() * 2 - 1] as P3
      const off = Math.hypot(...point) - 0.5
      if (Math.abs(off) < 0.01) continue
      expect(tree.holds(point), String(point)).toBe(off < 0)
      expect(Math.abs(tree.far(point) - Math.abs(off))).toBeLessThan(0.01)
      expect(tree.far(point, 0.1) < 0.1, String(point)).toBe(tree.far(point) < 0.1)
    }
  })
  it('knows what cuts through it', async () => {
    const [box, bar, beside] = [new Tree(await shell('box(1, 1, 1)')), new Tree(await shell('cylinder(0.1, 3)')), new Tree(await shell('box(1, 1, 1).move(1.2, 0, 0)'))]
    expect([box.isCutBy(bar) || bar.isCutBy(box), box.isCutBy(beside) || beside.isCutBy(box)]).toEqual([true, false])
  })
})
