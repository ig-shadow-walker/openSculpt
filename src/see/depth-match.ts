import { short } from './outline.ts'
import { smooth } from './fit.ts'

/**
 * THE MODEL'S FRONT AGAINST THE DEPTH READ FROM A PICTURE. Depth from a picture has no scale: which numbers it
 * stands for is taken from the model itself, as the straight line that fits it best, so what is left over is
 * form alone: a nose that is too flat, a hand that is behind the belly instead of before it.
 */

/** Both over one square grid, first row at the top. `NaN`: not there. */
export type Pair = { size: number; /** 1 nearest. */ picture: Float32Array; /** How far toward the viewer, in scene units. */ model: Float32Array }
export type DepthMatch = {
  /** 0..100: how well the two go up and down together. */
  score: number
  /** How far each place of the model should come forward, in scene units; 0 where either is not there. */
  off: Float32Array
  /** From the farthest to the nearest the model has here. */
  range: number
}

/** What is read from a picture is off itself, by up to a third of the depth on models known to be right: less than this is not worth a word. */
const WORTH = 0.4
const LEAST = 60

export function matchDepth({ size, picture, model }: Pair): DepthMatch | null {
  const at: number[] = []
  for (let i = 0; i < picture.length; i += 1) if (Number.isFinite(picture[i]!) && Number.isFinite(model[i]!)) at.push(i)
  if (at.length < LEAST) return null
  const heights = at.map((i) => model[i]!).sort((a, b) => a - b)
  const range = heights[Math.floor(heights.length * 0.97)]! - heights[Math.floor(heights.length * 0.03)]!
  if (!(range > 1e-6)) return null

  /*
   * THE LEAN IS LEFT OUT OF BOTH. Read from a picture, whatever is low seems nearer than it is: people stand on
   * a floor that comes toward the camera, and the network has learnt that. How the whole thing leans is the
   * agent's to say; what is before what, once it stands straight, is what the picture is good at.
   */
  const [p, m] = [upright(at, picture, size), upright(at, model, size)]
  /* What fits worst is where the two really differ: it has no say in how the numbers go over into the model's. */
  let use = at
  let [slope, base] = [0, 0]
  const alike = correlation(at, p, m)
  for (let round = 0; round < 4; round += 1) {
    const [mp, mm] = [mean(use, p), mean(use, m)]
    slope = Math.sqrt(use.reduce((sum, i) => sum + (m[i]! - mm) ** 2, 0) / Math.max(1e-12, use.reduce((sum, i) => sum + (p[i]! - mp) ** 2, 0)))
    base = mm - slope * mp
    const far = at.map((i) => Math.abs(m[i]! - base - slope * p[i]!)).sort((a, b) => a - b)[Math.floor(at.length * 0.8)]!
    use = at.filter((i) => Math.abs(m[i]! - base - slope * p[i]!) <= far)
  }
  const off = new Float32Array(picture.length)
  /* Hardly alike, and there is no telling which of the two is wrong. */
  if (alike > 0.3) for (const i of at) off[i] = base + slope * p[i]! - m[i]!
  const there = picture.map((_, i) => (Number.isFinite(picture[i]!) && Number.isFinite(model[i]!) ? 1 : 0))
  return { score: Math.round(100 * Math.max(0, alike)), off: smooth(off, size, 1, there).map((value, i) => (there[i] ? value : 0)), range }
}

const mean = (at: number[], values: Float32Array) => at.reduce((sum, i) => sum + values[i]!, 0) / at.length

/** The values without the flat slope that goes through them best. */
function upright(at: number[], values: Float32Array, size: number): Float32Array {
  const [mv, mx, my] = [mean(at, values), at.reduce((sum, i) => sum + (i % size), 0) / at.length, at.reduce((sum, i) => sum + Math.floor(i / size), 0) / at.length]
  let [xx, yy, xy, xv, yv] = [1e-9, 1e-9, 0, 0, 0]
  for (const i of at) {
    const [x, y, v] = [(i % size) - mx, Math.floor(i / size) - my, values[i]! - mv]
    ;[xx, yy, xy, xv, yv] = [xx + x * x, yy + y * y, xy + x * y, xv + x * v, yv + y * v]
  }
  const all = xx * yy - xy * xy
  const [a, b] = all > 1e-9 ? [(xv * yy - yv * xy) / all, (yv * xx - xv * xy) / all] : [0, 0]
  return values.map((value, i) => value - a * ((i % size) - mx) - b * (Math.floor(i / size) - my))
}

function correlation(at: number[], a: Float32Array, b: Float32Array): number {
  const [ma, mb] = [mean(at, a), mean(at, b)]
  let [aa, bb, ab] = [0, 0, 0]
  for (const i of at) {
    aa += (a[i]! - ma) ** 2
    bb += (b[i]! - mb) ** 2
    ab += (a[i]! - ma) * (b[i]! - mb)
  }
  return aa > 0 && bb > 0 ? ab / Math.sqrt(aa * bb) : 0
}

/** The few places that are far off, as a question: the agent has eyes, and this is an estimate. `world`: a place of the grid as a point in the scene. */
export function describeDepth({ score, off, range }: DepthMatch, size: number, world: (column: number, row: number) => string, unit: number): string {
  const lines = [`Depth, estimated from the picture: the model follows it ${score}%.`]
  const left = off.slice()
  for (let found = 0; found < 4; found += 1) {
    let peak = 0
    for (let i = 0; i < left.length; i += 1) if (Math.abs(left[i]!) > Math.abs(left[peak]!)) peak = i
    const most = left[peak]!
    if (Math.abs(most) < range * WORTH) break
    /* Everything around the peak that is off the same way, by at least half as much. */
    const queue = [peak]
    const seen = new Set(queue)
    let [sx, sy, sum, x0, x1, y0, y1] = [0, 0, 0, size, 0, size, 0]
    for (const at of queue) {
      const [x, y] = [at % size, Math.floor(at / size)]
      ;[sx, sy, sum] = [sx + x, sy + y, sum + left[at]!]
      ;[x0, x1, y0, y1] = [Math.min(x0, x), Math.max(x1, x + 1), Math.min(y0, y), Math.max(y1, y + 1)]
      for (const to of [x ? at - 1 : -1, x < size - 1 ? at + 1 : -1, at - size, at + size])
        if (to >= 0 && to < left.length && !seen.has(to) && left[to]! / most > 0.5) {
          seen.add(to)
          queue.push(to)
        }
    }
    for (const at of queue) left[at] = 0
    if (queue.length < 6) {
      found -= 1
      continue
    }
    const n = queue.length
    lines.push(`Look whether it is too far ${most > 0 ? 'back' : 'forward'}, by about ${short(Math.abs(sum / n))}, at ${world(sx / n + 0.5, sy / n + 0.5)}: ${short((x1 - x0) * unit)} wide, ${short((y1 - y0) * unit)} high.`)
  }
  return lines.join('\n')
}
