import { describe, it } from 'node:test'
import type { Mask } from '../src/see/outline.ts'
import { ALIKE, APART, fits, share } from '../src/sides/agree.ts'
import { enough, missingSides, promptForSide } from '../src/sides/build.ts'
import { glbOf, meshOf } from '../src/sides/mesh.ts'
import { likeness, solidFrom, type Seen, type Yaw } from '../src/sides/solid.ts'
import { expect } from './expect.ts'

const SIZE = 160
type Inside = (x: number, y: number) => boolean
type Rgb = [number, number, number]
/** A picture of whatever `inside` says, in -1..1 with y up. */
const mask = (inside: Inside): Mask => ({
  width: SIZE,
  height: SIZE,
  data: Uint8Array.from({ length: SIZE * SIZE }, (_, at) => (inside(((at % SIZE) + 0.5) / (SIZE / 2) - 1, 1 - (Math.floor(at / SIZE) + 0.5) / (SIZE / 2)) ? 1 : 0)),
})
const GREY: Rgb = [128, 128, 128]
function seen(yaw: Yaw, inside: Inside, { colour = GREY, near = null as null | ((x: number, y: number) => number), drawn = false } = {}): Seen {
  const outline = mask(inside)
  const pixels = new Uint8ClampedArray(SIZE * SIZE * 4).fill(255)
  outline.data.forEach((there, at) => there && pixels.set(colour, at * 4))
  const depth = near && Float32Array.from({ length: SIZE * SIZE }, (_, at) => (outline.data[at] ? near(((at % SIZE) + 0.5) / (SIZE / 2) - 1, 1 - (Math.floor(at / SIZE) + 0.5) / (SIZE / 2)) : -1))
  return { yaw, mask: outline, pixels, depth, drawn }
}
const disc: Inside = (x, y) => Math.hypot(x, y) < 0.8
const dome = (x: number, y: number) => Math.sqrt(Math.max(0, 1 - (x * x + y * y) / 0.64))
/** A ball, seen from all sides. */
const ball = (colours: Partial<Record<Yaw, Rgb>> = {}) => ([0, 90, 180, 270] as Yaw[]).map((yaw) => seen(yaw, disc, { near: dome, colour: colours[yaw] ?? GREY }))

/** What faces enclose: above zero when they look outwards. */
function volume({ positions: p, indices }: { positions: Float32Array; indices: Uint32Array }): number {
  let sum = 0
  for (let i = 0; i < indices.length; i += 3) {
    const [a, b, c] = [indices[i]! * 3, indices[i + 1]! * 3, indices[i + 2]! * 3]
    sum += p[a]! * (p[b + 1]! * p[c + 2]! - p[b + 2]! * p[c + 1]!) + p[a + 1]! * (p[b + 2]! * p[c]! - p[b]! * p[c + 2]!) + p[a + 2]! * (p[b]! * p[c + 1]! - p[b + 1]! * p[c]!)
  }
  return sum / 6
}
const reach = (positions: Float32Array, axis: number) => {
  let [low, high] = [Infinity, -Infinity]
  for (let i = axis; i < positions.length; i += 3) [low, high] = [Math.min(low, positions[i]!), Math.max(high, positions[i]!)]
  return [low, high] as const
}

describe('a shape out of its sides', () => {
  it('is a ball when every side shows one: closed, looking outwards, 2 tall and in the middle', () => {
    const solid = solidFrom({ seen: ball(), symmetric: false, cells: 64 })
    const mesh = meshOf(solid)
    expect(volume(mesh) / ((4 / 3) * Math.PI)).toBeGreaterThan(0.92)
    expect(volume(mesh) / ((4 / 3) * Math.PI)).toBeLessThan(1.06)
    for (const axis of [0, 1, 2]) for (const end of reach(mesh.positions, axis)) expect(Math.abs(end)).toBeCloseTo(1, 1)
    /* Every edge is there once each way: no hole anywhere, no face turned over. */
    const edges = new Map<string, number>()
    for (let i = 0; i < mesh.indices.length; i += 3) for (const [a, b] of [[0, 1], [1, 2], [2, 0]] as const) edges.set(`${mesh.indices[i + a]}-${mesh.indices[i + b]}`, (edges.get(`${mesh.indices[i + a]}-${mesh.indices[i + b]}`) ?? 0) + 1)
    for (const edge of edges.keys()) expect(edges.has(edge.split('-').reverse().join('-'))).toBe(true)
    expect(solid.sheets.every((sheet) => likeness(solid, sheet) > 92)).toBe(true)
  })

  it('needs one side only of something with two equal halves', () => {
    const [front, side] = ball()
    const mesh = meshOf(solidFrom({ seen: [front!, side!], symmetric: true, cells: 48 }))
    expect(volume(mesh) / ((4 / 3) * Math.PI)).toBeGreaterThan(0.85)
  })

  it('keeps arms that are stretched out, though from the side they cannot be told from the shoulder', () => {
    const body: Inside = (x, y) => Math.abs(x) < 0.2 && Math.abs(y) < 0.8
    const arms: Inside = (x, y) => body(x, y) || (Math.abs(x) < 0.75 && Math.abs(y - 0.45) < 0.05)
    const flat = () => 0.5
    const solid = solidFrom({ seen: [seen(0, arms, { near: flat }), seen(90, body, { near: flat }), seen(180, arms, { near: flat }), seen(270, body, { near: flat })], symmetric: false, cells: 96 })
    const [left, right] = reach(meshOf(solid).positions, 0)
    expect(right - left).toBeGreaterThan(1.7)
  })

  it('has the colours of the side they were seen from, and none of the background', () => {
    const { positions, colours } = meshOf(solidFrom({ seen: ball({ 0: [200, 20, 20], 180: [20, 20, 200] }), symmetric: false, cells: 48 }))
    const at = (z: number) => {
      const best = Array.from({ length: positions.length / 3 }, (_, i) => i).reduce((a, b) => (positions[a * 3 + 2]! * z > positions[b * 3 + 2]! * z ? a : b))
      return [...colours.subarray(best * 3, best * 3 + 3)]
    }
    const [front, back] = [at(1), at(-1)]
    expect(front[0]!).toBeGreaterThan(front[2]! * 5)
    expect(back[2]!).toBeGreaterThan(back[0]! * 5)
    for (let i = 0; i < colours.length; i += 3) expect(Math.min(colours[i]!, colours[i + 1]!, colours[i + 2]!)).toBeLessThan(0.6)
  })

  it('says so when a side is missing instead of guessing one', () => {
    expect(() => solidFrom({ seen: [seen(0, disc)], symmetric: false })).toThrow('side view')
  })
})

it('goes to the engine as a file any reader can open', () => {
  const mesh = meshOf(solidFrom({ seen: ball(), symmetric: false, cells: 48 }))
  const file = glbOf(mesh)
  const view = new DataView(file.buffer)
  expect([view.getUint32(0, true), view.getUint32(4, true), view.getUint32(8, true)]).toEqual([0x46546c67, 2, file.length])
  const words = view.getUint32(12, true)
  const json = JSON.parse(new TextDecoder().decode(file.subarray(20, 20 + words)))
  expect(json.accessors[0].count).toBe(mesh.positions.length / 3)
  expect(json.accessors[2].count).toBe(mesh.indices.length)
  expect(20 + words + 8 + json.buffers[0].byteLength).toBe(file.length)
})

describe('whether drawn sides show the same thing', () => {
  /* A boot: a leg, and a foot that points to one side. */
  const boot: Inside = (x, y) => (Math.abs(x + 0.3) < 0.2 && Math.abs(y) < 0.8) || (x > -0.5 && x < 0.6 && y > -0.8 && y < -0.45)
  const turned: Inside = (x, y) => boot(-x, y)

  it('goes by the mirror image, whatever the size and place in the picture', () => {
    const small: Inside = (x, y) => turned(x * 1.6 + 0.2, y * 1.6 - 0.1)
    expect(share(mask(boot), mask(small), true)).toBeGreaterThan(0.9)
    expect(fits(mask(turned), mask(boot), true)).toMatchObject({ turned: false })
  })
  it('sees that a side was drawn looking the other way', () => {
    const fit = fits(mask(boot), mask(boot), true)
    expect(fit.turned).toBe(true)
    expect(fit.share).toBeGreaterThan(ALIKE)
  })
  it('never turns a back over: a copy of the front is a wrong back', () => {
    const fit = fits(mask(boot), mask(boot), false)
    expect(fit.turned).toBe(false)
    expect(fit.share).toBeLessThan(APART)
  })
})

describe('which sides are drawn', () => {
  it('is those nobody gave, the back last, from everything there is by then', () => {
    expect(missingSides([0], false)).toEqual([90, 270, 180])
    expect(missingSides([90], false)).toEqual([0, 270, 180])
    expect(missingSides([0, 90, 180, 270], false)).toEqual([])
  })
  it('is one side less for something with two equal halves', () => {
    expect(missingSides([0], true)).toEqual([90, 180])
    expect(missingSides([0, 270], true)).toEqual([180])
  })
  it('takes something from the front or behind and something from a side', () => {
    expect([enough([0, 180]), enough([90]), enough([180, 270]), enough([0, 90])]).toEqual([false, false, true, true])
  })
  it('says from where to draw it, and what has to mirror what', () => {
    expect(promptForSide(180, [0, 90, null])).toContain('mirror image of the one in picture 1')
    expect(promptForSide(90, [0])).not.toContain('mirror image')
    expect(promptForSide(90, [0])).toContain('FRONT of the object at the LEFT edge')
  })
})
