import { describe, it } from 'node:test'
import { boxOf, cutOut, describeColours, describeMatch, describeOutline, fit, type Mask, type Pixels } from '../src/see/outline.ts'
import { expect } from './expect.ts'

/** A picture drawn by a rule: what colour is at x, y. */
function picture(width: number, height: number, colour: (x: number, y: number) => [number, number, number, number?]): Pixels {
  const data = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < height; y += 1)
    for (let x = 0; x < width; x += 1) {
      const [r, g, b, a = 255] = colour(x, y)
      data.set([r, g, b, a], (y * width + x) * 4)
    }
  return { width, height, data }
}
const mask = (width: number, height: number, on: (x: number, y: number) => boolean): Mask => {
  const data = new Uint8Array(width * height)
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) data[y * width + x] = on(x + 0.5, y + 0.5) ? 1 : 0
  return { width, height, data }
}
const disc = (cx: number, cy: number, r: number) => (x: number, y: number) => Math.hypot(x - cx, y - cy) < r
const CAMERA = { target: [0, 0, 0], right: [1, 0, 0], up: [0, 1, 0], half: 2 }

describe('cutting a thing out of its background', () => {
  it('follows a background that gets darker towards a corner', () => {
    const ball = disc(100, 100, 50)
    const found = cutOut(picture(200, 200, (x, y) => (ball(x, y) ? [150, 40, 30] : [240 - (x + y) / 8, 240 - (x + y) / 8, 240 - (x + y) / 8])))!
    const box = boxOf(found)!
    expect(box.x1 - box.x0).toBeGreaterThan(95)
    expect(box.x1 - box.x0).toBeLessThan(105)
  })
  it('sees through the hole of a ring', () => {
    const found = cutOut(picture(200, 200, (x, y) => (disc(100, 100, 60)(x, y) && !disc(100, 100, 30)(x, y) ? [30, 60, 160] : [255, 255, 255])))!
    expect(found.data[100 * 200 + 100]).toBe(0)
    expect(found.data[100 * 200 + 145]).toBe(1)
  })
  it('uses what is see-through when the picture has it', () => {
    const found = cutOut(picture(100, 100, (x, y) => (disc(50, 50, 20)(x, y) ? [255, 255, 255, 255] : [255, 255, 255, 0])))!
    expect(boxOf(found)!.x0).toBeGreaterThan(28)
  })
  it('gives up on a photograph full of things', () => {
    expect(cutOut(picture(120, 120, (x, y) => [(x * 37) % 256, (y * 53) % 256, (x * y) % 256]))).toBeNull()
  })
})

describe('measuring it', () => {
  it('says how wide it is at every height, in the size the agent works in', () => {
    const text = describeOutline(mask(200, 200, (x, y) => x > 75 && x < 125 && y > 50 && y < 150))
    expect(text).toContain('1 wide')
    expect(text).toContain('-0.5..0.5')
    expect(text).toContain('100% the same')
  })
  it('names its colours and where they are', () => {
    const pixels = picture(100, 100, (_, y) => (y < 50 ? [200, 30, 30] : [30, 30, 200]))
    const text = describeColours(pixels, mask(100, 100, () => true))
    expect(text).toMatch(/#c81e1e 50% \(mostly top\)/)
    expect(text).toMatch(/#1e1ec8 50% \(mostly bottom\)/)
  })
})

describe('comparing two outlines', () => {
  it('matches the same shape at another size and place', () => {
    const found = fit(mask(300, 300, disc(200, 180, 80)), mask(200, 200, disc(90, 110, 40)))!
    expect(found.match).toBeGreaterThan(0.96)
    expect(found.s).toBeCloseTo(0.5, 1)
  })
  it('says what is missing and what is too much, as places in the scene', () => {
    /* The picture has an arm to the right that the model has on the left. */
    const body = (x: number, y: number) => x > 80 && x < 120 && y > 40 && y < 160
    const wanted = mask(200, 200, (x, y) => body(x, y) || (x >= 120 && x < 160 && y > 60 && y < 80))
    const model = mask(200, 200, (x, y) => body(x, y) || (x > 40 && x <= 80 && y > 60 && y < 80))
    const { text, match } = describeMatch(wanted, model, CAMERA)!
    expect(match).toBeLessThan(90)
    expect(text).toMatch(/Missing at 0\.\d+,0\.\d+,0/)
    expect(text).toMatch(/Too much at -0\.\d+,0\.\d+,0/)
  })
  it('has nothing to say about a good match', () => {
    const { text, match } = describeMatch(mask(200, 200, disc(100, 100, 60)), mask(200, 200, disc(100, 100, 60)), CAMERA)!
    expect(match).toBe(100)
    expect(text).toContain('No difference worth changing')
  })
})
