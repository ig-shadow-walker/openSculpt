import { describe, it } from 'node:test'
import { readFileSync } from 'node:fs'
import { relaid } from '../src/make/flats.ts'
import { piecesOf } from '../src/make/pieces.ts'
import { readRecipe } from '../src/make/recipe.ts'
import { boxOf, openEdges, volumeOf, type Shell } from '../src/make/shapes.ts'
import { expect } from './expect.ts'

const KIT = readFileSync(new URL('../src/make/kit.js', import.meta.url), 'utf8')
const SKILL = readFileSync(new URL('../skills/opensculpt/references/build.md', import.meta.url), 'utf8')
/** As the sandbox runs it, without the sandbox. */
const run = (code: string, shared = '') => readRecipe((0, eval)(KIT)(code, shared) as string).map(({ name, node }) => ({ name, pieces: piecesOf(node) }))
const shells = (code: string, shared = '') => run(code, shared).flatMap(({ pieces }) => pieces.map(({ solid }) => solid))
const one = (code: string): Shell => {
  const [shell, ...rest] = shells(code)
  expect(rest).toEqual([])
  return shell!
}
const triangles = ({ faces }: Shell) => faces.reduce((sum, face) => sum + face.length - 2, 0)
const size = (shell: Shell) => {
  const { low, high } = boxOf(shell.points)
  return high.map((v, k) => Number((v - low[k]!).toFixed(3)))
}

const EVERYTHING: Array<[code: string, size: number[], volume?: number]> = [
  ['box(1, 2, 0.5)', [1, 2, 0.5], 1],
  ['box(1, 0.02, 0.5)', [1, 0.02, 0.5], 0.01],
  ['box(1, 2, 0.5, { bevel: 0 })', [1, 2, 0.5], 1],
  ['box(1, 1, 1, { bevel: 0.2 })', [1, 1, 1]],
  ['cylinder(0.5, 1)', [1, 1, 1], Math.PI / 4],
  ['cylinder(0.5, 1, { top: 0.3 })', [1, 1, 1]],
  ['cylinder(0.5, 0.2, { sides: 6 })', [0.866, 0.2, 1]],
  ['cone(0.5, 1)', [1, 1, 1], Math.PI / 12],
  ['sphere(0.5)', [1, 1, 1], Math.PI / 6],
  ['sphere([0.5, 0.2, 0.3])', [1, 0.4, 0.6]],
  ['dome(0.03, 0.02)', [0.06, 0.023, 0.06]],
  ['capsule(0.2, 1)', [0.4, 1, 0.4]],
  ['capsule(0.5, 1)', [1, 1, 1]],
  ['ring(0.5, 0.05)', [1.1, 0.1, 1.1], 2 * Math.PI * Math.PI * 0.5 * 0.05 * 0.05],
  ['lathe([[0, 0], [0.5, 0], [0.6, 1], [0.55, 1], [0.45, 0.05], [0, 0.05]])', [1.2, 1, 1.2]],
  ['lathe([[0.4, 0], [0.5, 0], [0.5, 1], [0.4, 1]])', [1, 1, 1], Math.PI * 0.09],
  ['lathe([...arc(0.5, -90, 0), ...arc(0.5, 0, 60)])', [1, 0.933, 1]],
  ['extrude(rect(1, 2, 0.1), 0.2)', [1, 2, 0.2]],
  ['extrude(rect(1, 1), 0.2, { holes: [circle(0.3), rect(0.1, 0.1).map(([x, y]) => [x + 0.4, y + 0.4])] })', [1, 1, 0.2]],
  ['extrude(star(5, 0.5, 0.22), 0.1)', [0.951, 0.905, 0.1]],
  ['extrude(gear(12, 0.5), 0.1, { holes: [circle(0.1)] })', [1, 1, 0.1].map(Number)],
  ['extrude([[0, 0], [1, 0], [1, 0.3], [0.3, 0.3], [0.3, 1], [0, 1]], 0.1)', [1, 1, 0.1], 0.051],
  ['extrude(rect(1, 1), 0.5, { top: 0.5 })', [1, 1, 0.5]],
  ['extrude([[0, 0], [0, 1], [1, 1], [1, 0]], 1)', [1, 1, 1], 1],
  ['loft([[0, rect(0.4, 0.4)], [1, rect(0.2, 0.6)]])', [0.4, 1, 0.6]],
  ['loft([[0, rect(0.4, 0.4)], [0.5, rect(0.4, 0.4)], [0.5, rect(0.2, 0.2)], [1, rect(0.2, 0.2)]])', [0.4, 1, 0.4], 0.1],
  ['loft([[0, polygon(4, 0.1)], [1, polygon(4, 0.1)], [1.3, 0]])', [0.2, 1.3, 0.2], 0.022],
  ['loft([[0, 0], [0.5, circle(0.3, 24)], [1, [0.1, 0]]], { smooth: true })', [0.6, 1, 0.6]],
  ['loft([[0, rect(0.6, 0.4)], [1, circle(0.2)]])', [0.6, 1, 0.4]],
  ['tube([[0, 0, 0], [0, 1, 0]], 0.1)', [0.2, 1, 0.2]],
  ['tube([[0, 0, 0], [0.5, 1, 0], [1, 0, 0]], [0.1, 0.05, 0])', [1.08, 1.08, 0.2]],
  ['tube([[0, 0, 0], [0, 1, 0], [1, 1, 0]], 0.05, { straight: true })', [1.05, 1.05, 0.1]],
  ['tube([[0, 0, 0], [0, 1, 0]], 0.1, { round: true })', [0.2, 1.2, 0.2]],
  ['tube([[0.5, 0, 0], [0, 0, 0.5], [-0.5, 0, 0], [0, 0, -0.5]], 0.04, { closed: true })', [1.08, 0.08, 1.08]],
  ['tube([[1, 1, 0], [-1, 1, 0], [-1, -1, 0], [1, -1, 0]], 0.1, { closed: true, straight: true })', [2.2, 2.2, 0.2]],
  ['sweep([[-1, 0, 0], [1, 0, 0]], rect(0.1, 0.3))', [2, 0.3, 0.1], 0.06],
  ['sweep([[0, 0, 0], [0, 1, 0]], rect(0.1, 0.1), { twist: 360 })', [0.141, 1, 0.141].map(Number)],
  ['sweep(curve([[0, 0, 0], [0.5, 0.6, 0], [1, 0, 0]]), rect(0.2, 0.04), { scale: 1 })', [1, 0.6, 0.2]],
]

describe('what a script makes', () => {
  for (const [code, wanted, volume] of EVERYTHING) it(`${code} is one closed solid of its size, facing outwards`, () => {
    const shell = one(code)
    expect(openEdges(shell)).toBe(0)
    expect(volumeOf(shell)).toBeGreaterThan(0)
    size(shell).forEach((v, k) => expect(Math.abs(v - wanted[k]!), `${size(shell)} for ${wanted}`).toBeLessThan(Math.max(0.03, wanted[k]! * 0.06)))
    if (volume) expect(Math.abs(volumeOf(shell) / volume - 1)).toBeLessThan(0.05)
    expect(triangles(shell)).toBeLessThan(3000)
  })
  it('builds the example in the skill, and has every name the skill uses', () => {
    const [shared, code] = [...SKILL.matchAll(/```js\n\/\/ (?:shared|code)\n([\s\S]*?)```/g)].map((found) => found[1]!)
    const [seat, legs] = run(code!, shared)
    expect(seat).toMatchObject({ name: 'Seat', pieces: [{ solid: { color: '#8a5a33' } }] })
    expect(legs!.pieces.map(({ solid }) => solid.color)).toEqual(['#6f4526', '#6f4526', '#6f4526'])
    const every = 'box cylinder cone sphere capsule ring dome lathe extrude loft tube sweep rect circle ellipse polygon star gear arc curve mirrored range random join cut around row'
    expect(run(`if ([${every.split(' ').join(', ')}].some((one) => typeof one !== 'function')) throw new Error('one is missing')\nreturn box(1, 1, 1)`)).toHaveLength(1)
    for (const name of every.split(' ')) expect(SKILL).toContain(`\`${name}(`)
  })

  it('is not in the way of a name the script gives to something of its own', () => {
    expect(shells('const row = 2, arc = [0.5]\nreturn box(row, arc[0], ring)', 'const ring = 1')).toHaveLength(1)
  })

  it('says which line went wrong, of the script or of what is shared', () => {
    expect(() => run('const a = 1\nreturn box(a, b, 1)')).toThrow('b is not defined (line 2)')
    expect(() => run('const a = 1\nreturn box(a, b, 1)', 'const c = 1\nconst d = 2\nconst e = 3')).toThrow('b is not defined (line 2)')
    expect(() => run('box(1, 1, 1)', 'const c = 1\nconst d = f')).toThrow('f is not defined (line 2 of shared)')
    expect(() => run('const a = box(1, 1, 1)')).toThrow('must end with "return"')
    expect(() => run('return 5')).toThrow('must return a shape')
  })

  it('lays the flat faces of a cut shape anew, without opening it or changing its shape', () => {
    /* No bevel, so no band either: the long thin triangles a cut leaves. */
    const plate = one('extrude(rect(1, 1), 0.3, { bevel: 0, holes: [circle(0.2), rect(0.1, 0.1).map(([x, y]) => [x + 0.4, y + 0.4])] }).turn(20, 30, 0)')
    const laid = relaid(plate, plate.flats!, 0.01)
    expect(laid.points.length).toBeGreaterThan(plate.points.length)
    expect(openEdges(laid)).toBe(0)
    expect(volumeOf(laid)).toBeCloseTo(volumeOf(plate), 6)
    /* Shaded as the engine does it, each face by its size: every new point looks straight out of its flat face. */
    const shaded = laid.points.map(() => [0, 0, 0])
    for (const face of laid.faces)
      for (let i = 2; i < face.length; i += 1) {
        const [a, b, c] = [face[0]!, face[i - 1]!, face[i]!].map((at) => laid.points[at]!) as [Shell['points'][0], Shell['points'][0], Shell['points'][0]]
        const [u, v] = [b.map((x, k) => x - a[k]!), c.map((x, k) => x - a[k]!)] as [number[], number[]]
        const n = [u[1]! * v[2]! - u[2]! * v[1]!, u[2]! * v[0]! - u[0]! * v[2]!, u[0]! * v[1]! - u[1]! * v[0]!]
        for (const at of [face[0]!, face[i - 1]!, face[i]!]) n.forEach((x, k) => (shaded[at]![k]! += x))
      }
    const straight = shaded.filter((n) => plate.flats!.some(([a, b, c]) => {
      const [u, v] = [b.map((x, k) => x - a[k]!), c.map((x, k) => x - a[k]!)] as [number[], number[]]
      const out = [u[1]! * v[2]! - u[2]! * v[1]!, u[2]! * v[0]! - u[0]! * v[2]!, u[0]! * v[1]! - u[1]! * v[0]!]
      return Math.abs(n.reduce((sum, x, k) => sum + x * out[k]!, 0)) / Math.hypot(...n) / Math.hypot(...out) > 0.9999
    }))
    expect(straight.length).toBeGreaterThanOrEqual(laid.points.length - plate.points.length)
  })
})
