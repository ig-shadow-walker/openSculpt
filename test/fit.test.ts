import { describe, it } from 'node:test'
import { describeDepth, matchDepth } from '../src/see/depth-match.ts'
import { distances, fieldTo, read, tightest, type Field } from '../src/see/fit.ts'
import { describeOutline, type Mask } from '../src/see/outline.ts'
import { expect } from './expect.ts'

const SIZE = 360
const drawn = (inside: (x: number, y: number) => boolean): Mask => {
  const data = new Uint8Array(SIZE * SIZE)
  for (let at = 0; at < data.length; at += 1) data[at] = inside((at % SIZE) - SIZE / 2 + 0.5, Math.floor(at / SIZE) - SIZE / 2 + 0.5) ? 1 : 0
  return { width: SIZE, height: SIZE, data }
}
const alike = (a: Mask, b: Mask) => {
  let [same, all] = [0, 0]
  for (let at = 0; at < a.data.length; at += 1) {
    same += a.data[at]! & b.data[at]!
    all += a.data[at]! | b.data[at]!
  }
  return same / all
}
const at = ({ size, x, y }: Field, px: number, py: number): [number, number] => {
  const [u, v] = [((px + SIZE / 2) / SIZE) * size - 0.5, ((py + SIZE / 2) / SIZE) * size - 0.5]
  return [px + read(x, size, u, v), py + read(y, size, u, v)]
}
/** The model's outline after the field, by carrying its pixels over. */
const carried = (mask: Mask, field: Field): Mask => {
  const data = new Uint8Array(SIZE * SIZE)
  for (let py = 0; py < SIZE; py += 0.5)
    for (let px = 0; px < SIZE; px += 0.5) {
      if (!mask.data[Math.floor(py) * SIZE + Math.floor(px)]) continue
      const [x, y] = at(field, px - SIZE / 2, py - SIZE / 2)
      const [c, r] = [Math.floor(x + SIZE / 2), Math.floor(y + SIZE / 2)]
      if (c >= 0 && r >= 0 && c < SIZE && r < SIZE) data[r * SIZE + c] = 1
    }
  return { width: SIZE, height: SIZE, data }
}
const box = (w: number, h: number) => drawn((x, y) => Math.abs(x) < w && Math.abs(y) < h)

describe('pulling the model into the picture', () => {
  it('makes a box another size without bending it', () => {
    const field = fieldTo(box(40, 120), box(70, 100))!
    const edge = [-110, -60, 0, 60, 110].map((y) => at(field, 40, y)[0])
    expect(Math.max(...edge) - Math.min(...edge)).toBeLessThan(0.5)
    expect(edge[0]).toBeCloseTo(70, -0.5)
    expect(alike(carried(box(40, 120), field), box(70, 100))).toBeGreaterThan(0.96)
  })
  it('gives a plain figure the waist and the shoulders of the one in the picture', () => {
    const plain = drawn((x, y) => (x / 60) ** 2 + (y / 130) ** 2 < 1)
    const figure = drawn((x, y) => Math.abs(y) < 130 && Math.abs(x) < 50 + 22 * Math.cos((y + 60) / 32) * (1 - Math.abs(y) / 200) && (x / 90) ** 2 + (y / 130) ** 2 < 1)
    const field = fieldTo(plain, figure)!
    expect(alike(plain, figure)).toBeLessThan(0.85)
    expect(alike(carried(plain, field), figure)).toBeGreaterThan(0.94)
  })
  it('folds nothing over where the two sides are pulled towards each other', () => {
    const barrel = drawn((x, y) => Math.abs(y) < 125 && Math.abs(x) < 82 - 32 * (y / 125) ** 2)
    const cylinder = box(84, 120)
    const field = fieldTo(cylinder, barrel)!
    expect(alike(carried(cylinder, field), barrel)).toBeGreaterThan(0.95)
    const by = field.size / SIZE
    const small: Mask = { width: field.size, height: field.size, data: Uint8Array.from({ length: field.size ** 2 }, (_, i) => cylinder.data[Math.floor((Math.floor(i / field.size) + 0.5) / by) * SIZE + Math.floor(((i % field.size) + 0.5) / by)]!) }
    expect(tightest({ size: field.size, x: field.x.map((v) => v * by), y: field.y.map((v) => v * by) }, distances(small))).toBeGreaterThan(0.12)
  })
  it('keeps what is the same left and right the same', () => {
    const lopsided = drawn((x, y) => (x / (x > 0 ? 84 : 78)) ** 2 + (y / 120) ** 2 < 1)
    const field = fieldTo(drawn((x, y) => (x / 50) ** 2 + (y / 130) ** 2 < 1), lopsided)!
    for (const [x, y] of [[20, 0], [40, 60], [48, -20]] as const) {
      const [right, left] = [at(field, x, y), at(field, -x, y)]
      expect(right[0]).toBeCloseTo(-left[0], 0)
      expect(right[1]).toBeCloseTo(left[1], 0)
    }
  })
})

describe('depth from a picture', () => {
  const size = 40
  const over = (height: (x: number, y: number) => number) => Float32Array.from({ length: size * size }, (_, i) => {
    const [x, y] = [(i % size) / (size / 2) - 1, Math.floor(i / size) / (size / 2) - 1]
    return x * x + y * y < 0.9 ? height(x, y) : NaN
  })
  const ball = (x: number, y: number) => Math.sqrt(Math.max(0, 1 - x * x - y * y))
  const nose = (x: number, y: number) => Math.exp(-((x * x + y * y) / 0.03))
  const world = (column: number, row: number) => `${Math.round(column)},${Math.round(row)}`

  it('takes no notice of its scale, nor of low things looking nearer than they are', () => {
    const matched = matchDepth({ size, model: over(ball), picture: over((x, y) => 0.2 + 0.4 * ball(x, y) + 0.3 * y) })!
    expect(matched.score).toBeGreaterThan(98)
    expect(describeDepth(matched, size, world, 0.05).split('\n')).toHaveLength(1)
  })
  it('says where something has to come forward, and about how far', () => {
    const matched = matchDepth({ size, model: over(ball), picture: over((x, y) => ball(x, y) + 0.5 * nose(x, y)) })!
    const words = describeDepth(matched, size, world, 0.05)
    expect(words).toMatch(/Look whether it is too far back, by about 0\.[2-5]\d*, at (19|20|21),(19|20|21)/)
    expect(words).not.toContain('too far forward')
  })
  it('moves nothing when the two have little to do with each other', () => {
    const matched = matchDepth({ size, model: over(ball), picture: over((x, y) => Math.sin(9 * x) * Math.cos(7 * y)) })!
    expect(matched.off.every((value) => value === 0)).toBe(true)
  })
})

describe('what is said of a picture', () => {
  it('has a digit for how near each part is, and a dot beside the thing', () => {
    const disc = drawn((x, y) => x * x + y * y < 100 ** 2)
    const data = Float32Array.from(disc.data, (inside, i) => (inside ? 1 - Math.hypot((i % SIZE) - SIZE / 2, Math.floor(i / SIZE) - SIZE / 2) / 100 : -1))
    const rows = describeOutline(disc, undefined, { data }).split('\n').filter((line) => line.includes(' | ') && /\d$|\.$/.test(line)).map((line) => line.split(' | ')[1]!)
    expect(rows).toHaveLength(14)
    expect(rows[7]).toMatch(/^[01]+\d*9?8*9*\d*[01]+$/)
    expect(Math.max(...rows[7]!.split('').map(Number))).toBeGreaterThanOrEqual(8)
    expect(rows[0]).toMatch(/^\.+[0-3]+\.+$/)
    expect(describeOutline(disc)).not.toContain(' | ')
  })
})
