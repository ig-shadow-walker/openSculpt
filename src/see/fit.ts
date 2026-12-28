import { boxOf, type Mask } from './outline.ts'

/**
 * PULLING THE MODEL INTO THE PICTURE'S OUTLINE. The agent is good at what a thing is made of and slow at
 * getting twelve proportions right by correcting numbers a round at a time; this does that part by sums. It
 * finds one smooth field that carries the model's outline onto the picture's and hands it to the program,
 * which moves every part by it (`agent warp`), so nothing comes apart and nothing gets a dent.
 *
 * SMOOTH, NOT EXACT: the field cannot follow what is finer than about a twentieth of the height. A missing
 * ear stays missing (it would be pulled out of the head), which is the agent's to add.
 */

/** Over the model's picture, first row at the top; in its pixels, y downwards. */
export type Field = { size: number; x: Float32Array; y: Float32Array }

/** The outlines are matched at this size: finer than the field can follow anyway. */
const GRID = 96
/** How far the field is smoothed, as a part of the model's height: the whole first, then its pieces. */
const SMOOTHING = [0.16, 0.1, 0.07]
/** Half as wide as the widest gap that is closed, as a part of the model's height. */
const GAP = 0.025
const ROUNDS = 28

/** Pixels to the outline, below 0 inside. Two passes: near enough, and quick. */
export function distances({ width, height, data }: Mask): Float32Array {
  const measure = (inside: boolean) => {
    const out = new Float32Array(width * height)
    for (let at = 0; at < out.length; at += 1) out[at] = Boolean(data[at]) === inside ? 1e6 : 0
    const pass = (at: number, x: number, dx: number, dy: number, far: number) => {
      const to = at + dy * width + dx
      if (x + dx >= 0 && x + dx < width && to >= 0 && to < out.length) out[at] = Math.min(out[at]!, out[to]! + far)
    }
    for (let at = 0; at < out.length; at += 1) for (const [dx, dy, far] of [[-1, 0, 1], [0, -1, 1], [-1, -1, Math.SQRT2], [1, -1, Math.SQRT2]] as const) pass(at, at % width, dx, dy, far)
    for (let at = out.length - 1; at >= 0; at -= 1) for (const [dx, dy, far] of [[1, 0, 1], [0, 1, 1], [1, 1, Math.SQRT2], [-1, 1, Math.SQRT2]] as const) pass(at, at % width, dx, dy, far)
    return out
  }
  const [out, into] = [measure(false), measure(true)]
  return out.map((far, at) => (data[at] ? 0.5 - into[at]! : far - 0.5))
}

/** A running mean, three times over: as good as a Gaussian, whatever its width. `weight` leaves out what is not known. */
export function smooth(values: Float32Array, size: number, sigma: number, weight?: Float32Array): Float32Array {
  const reach = Math.max(1, Math.round(sigma * 0.95))
  const blur = (from: Float32Array) => {
    let now = from
    for (let i = 0; i < 3; i += 1)
      for (const [step, line] of [[1, size], [size, 1]] as const) {
        const next = new Float32Array(now.length)
        for (let l = 0; l < size; l += 1) {
          const start = l * line
          let sum = 0
          for (let k = -reach; k <= reach; k += 1) sum += now[start + Math.min(size - 1, Math.max(0, k)) * step]!
          for (let k = 0; k < size; k += 1) {
            next[start + k * step] = sum / (reach * 2 + 1)
            sum += now[start + Math.min(size - 1, k + reach + 1) * step]! - now[start + Math.max(0, k - reach) * step]!
          }
        }
        now = next
      }
    return now
  }
  if (!weight) return blur(values)
  const [sums, weights] = [blur(values.map((value, at) => value * weight[at]!)), blur(weight)]
  return sums.map((sum, at) => (weights[at]! > 1e-4 ? sum / weights[at]! : 0))
}

export function read(values: Float32Array, size: number, x: number, y: number): number {
  const [u, v] = [Math.min(size - 1, Math.max(0, x)), Math.min(size - 1, Math.max(0, y))]
  const [c, r] = [Math.min(size - 2, Math.floor(u)), Math.min(size - 2, Math.floor(v))]
  const [fu, fv] = [u - c, v - r]
  const at = r * size + c
  return (values[at]! * (1 - fu) + values[at + 1]! * fu) * (1 - fv) + (values[at + size]! * (1 - fu) + values[at + size + 1]! * fu) * fv
}

const shrink = (mask: Mask): Mask => {
  const data = new Uint8Array(GRID * GRID)
  for (let y = 0; y < GRID; y += 1)
    for (let x = 0; x < GRID; x += 1) {
      const at = Math.floor(((y + 0.5) / GRID) * mask.height) * mask.width + Math.floor(((x + 0.5) / GRID) * mask.width)
      data[y * GRID + x] = mask.data[at]!
    }
  return { width: GRID, height: GRID, data }
}

/** How alike the two halves of an outline are, about its own middle: 1 the same. */
export function evenness(mask: Mask): number {
  const box = boxOf(mask)
  if (!box) return 0
  let [same, all] = [0, 0]
  for (let y = box.y0; y < box.y1; y += 1)
    for (let x = box.x0; x < box.x1; x += 1) {
      const here = mask.data[y * mask.width + x]!
      const there = mask.data[y * mask.width + (box.x0 + box.x1 - 1 - x)]!
      same += here && there ? 1 : 0
      all += here || there ? 1 : 0
    }
  return same / Math.max(1, all)
}

/**
 * Without the gaps narrower than `gap`: air between two pieces of a blockout is not a part of its shape, and
 * pulling the pieces together over it would tear at both.
 */
function closed(mask: Mask, gap: number): Mask {
  const grown = distances(mask).map((far) => (far < gap ? 1 : 0))
  const back = distances({ ...mask, data: Uint8Array.from(grown) })
  return { ...mask, data: mask.data.map((inside, at) => (inside || back[at]! < -gap ? 1 : 0)) }
}

/** The distances to the outline on the grid of the field, measured at the picture's own size: a grid square is too coarse to round to. */
function coarse(mask: Mask, gap: number): Float32Array {
  const [fine, by] = [distances(closed(mask, gap)), mask.width / GRID]
  return Float32Array.from({ length: GRID * GRID }, (_, at) => read(fine, mask.width, ((at % GRID) + 0.5) * by - 0.5, (Math.floor(at / GRID) + 0.5) * by - 0.5) / by)
}

/** What a stretch of the model may be squeezed to, as a part of its area. At nothing it folds over itself. */
const LEAST_ROOM = 0.3

/**
 * Only the outline knows where it has to go. What lies between follows it like a sheet of rubber (Laplace's
 * equation): taken from the nearest edge instead, the pull of the left side and that of the right meet in one
 * line down the middle, and the surface folds there.
 */
function settle({ size, x, y }: Field, edge: Float32Array): void {
  for (const f of [x, y])
    for (let round = 0; round < 260; round += 1)
      for (let at = 0; at < f.length; at += 1) {
        if (Math.abs(edge[at]!) < 1) continue
        const [column, row] = [at % size, Math.floor(at / size)]
        const around = f[column ? at - 1 : at]! + f[column < size - 1 ? at + 1 : at]! + f[row ? at - size : at]! + f[row < size - 1 ? at + size : at]!
        f[at]! += (around / 4 - f[at]!) * 1.85
      }
}

/** How much room each place inside the model is left with, as a part of what it had; below zero, it is folded. */
function room({ size, x, y }: Field, edge: Float32Array): Float32Array {
  const left = new Float32Array(size * size).fill(1)
  for (let row = 1; row < size - 1; row += 1)
    for (let column = 1; column < size - 1; column += 1) {
      const at = row * size + column
      if (edge[at]! > 1) continue
      /* Of the four corners between it and its neighbours, the worst: a fold one square wide is one too. */
      left[at] = Math.min(
        ...([[1, 1], [1, -1], [-1, 1], [-1, -1]] as const).map(([i, j]) => {
          const [ax, ay] = [1 + (x[at + i]! - x[at]!) * i, (y[at + i]! - y[at]!) * i]
          const [bx, by] = [(x[at + j * size]! - x[at]!) * j, 1 + (y[at + j * size]! - y[at]!) * j]
          return ax * by - ay * bx
        }),
      )
    }
  return left
}
export const tightest = (field: Field, edge: Float32Array): number => room(field, edge).reduce((least, value) => Math.min(least, value), 1)

/** Lets go of the outline where following it would fold the model, and only there: between two fingers, under an arm. */
function untangle(field: Field, edge: Float32Array): void {
  const { size, x, y } = field
  for (let round = 0; round < 160; round += 1) {
    const tight = new Uint8Array(size * size)
    let any = false
    room(field, edge).forEach((value, at) => {
      if (value > LEAST_ROOM) return
      any = true
      for (let r = -2; r <= 2; r += 1) for (let c = -2; c <= 2; c += 1) tight[Math.max(0, Math.min(tight.length - 1, at + r * size + c))] = 1
    })
    if (!any) return
    for (const f of [x, y]) {
      const was = f.slice()
      for (let row = 1; row < size - 1; row += 1)
        for (let column = 1; column < size - 1; column += 1) {
          const at = row * size + column
          if (tight[at]) f[at] = (was[at]! * 2 + was[at - 1]! + was[at + 1]! + was[at - size]! + was[at + size]!) / 6
        }
    }
  }
}

type Whole = { sx: number; sy: number; dx: number; dy: number }
/** A match this good needs no bending: a box made the right size is still a box. */
const STRAIGHT = 0.965

/** How wide, how high and where the whole model has to be: found by trying, in ever smaller steps. */
function wholeTo(mine: Float32Array, theirs: Float32Array, [cx, cy]: readonly [number, number], tall: number): { whole: Whole; match: number } {
  const alike = ({ sx, sy, dx, dy }: Whole) => {
    let [same, all] = [0, 0]
    for (let y = 0; y < GRID; y += 1)
      for (let x = 0; x < GRID; x += 1) {
        /* A soft edge, so that a step of a fifth of a pixel still counts. */
        const here = Math.max(0, Math.min(1, 0.5 - read(mine, GRID, cx + (x - cx - dx) / sx, cy + (y - cy - dy) / sy)))
        const there = Math.max(0, Math.min(1, 0.5 - theirs[y * GRID + x]!))
        same += Math.min(here, there)
        all += Math.max(here, there)
      }
    return same / Math.max(1e-9, all)
  }
  let whole: Whole = { sx: 1, sy: 1, dx: 0, dy: 0 }
  let match = alike(whole)
  for (const step of [0.16, 0.05, 0.015, 0.004])
    for (let round = 0, better = true; better && round < 14; round += 1) {
      better = false
      for (const key of ['sx', 'sy', 'dx', 'dy'] as const)
        for (const way of [1, -1]) {
          const tried = { ...whole, [key]: whole[key] + way * step * (key === 'dx' || key === 'dy' ? tall : 1) }
          const got = alike(tried)
          if (got <= match + 1e-5) continue
          ;[whole, match, better] = [tried, got, true]
          break
        }
    }
  return { whole, match }
}

/**
 * The field that carries `model` onto `picture`, two outlines over the same square of pixels. `null` when they
 * have nothing in common. The whole is made the right size first, which keeps straight things straight; only
 * what is left after that is bent. A model that is the same left and right stays so.
 */
export function fieldTo(model: Mask, picture: Mask): Field | null {
  const [from, to] = [shrink(model), shrink(picture)]
  const box = boxOf(from)
  if (!box || !boxOf(to)) return null
  const tall = Math.max(box.y1 - box.y0, box.x1 - box.x0)
  const gap = (tall / GRID) * model.width * GAP
  const [mine, theirs] = [coarse(model, gap), coarse(picture, gap)]
  const both = evenness(from) > 0.96 && evenness(to) > 0.85
  const middle = box.x0 + box.x1 - 1
  const centre = [middle / 2, (box.y0 + box.y1 - 1) / 2] as const
  const { whole, match } = wholeTo(mine, theirs, centre, tall)
  if (both) whole.dx = 0
  /* Backwards, as everything here until `turnedRound`: which point of the model belongs at each place of the picture. */
  const [wx, wy] = [new Float32Array(GRID * GRID), new Float32Array(GRID * GRID)]
  for (let at = 0; at < wx.length; at += 1) {
    const [x, y] = [at % GRID, Math.floor(at / GRID)]
    wx[at] = x - (centre[0] + (x - centre[0] - whole.dx) / whole.sx)
    wy[at] = y - (centre[1] + (y - centre[1] - whole.dy) / whole.sy)
  }
  let x: Float32Array = new Float32Array(GRID * GRID)
  let y: Float32Array = new Float32Array(GRID * GRID)
  for (const share of match > STRAIGHT ? [] : SMOOTHING) {
    const sigma = Math.max(1.2, share * tall)
    for (let round = 0; round < ROUNDS; round += 1) {
      const moved = new Float32Array(GRID * GRID)
      for (let at = 0; at < moved.length; at += 1) moved[at] = read(mine, GRID, (at % GRID) - wx[at]! - x[at]!, Math.floor(at / GRID) - wy[at]! - y[at]!)
      const [nx, ny, near] = [new Float32Array(GRID * GRID), new Float32Array(GRID * GRID), new Float32Array(GRID * GRID)]
      for (let at = 0; at < moved.length; at += 1) {
        /* Only what is by one of the two outlines pulls: far from both, a distance says nothing about where to go. */
        const reach = Math.min(Math.abs(moved[at]!), Math.abs(theirs[at]!))
        near[at] = Math.exp(-((reach / (sigma * 0.6 + 1)) ** 2)) + 1e-3
        const [column, row] = [at % GRID, Math.floor(at / GRID)]
        if (!column || !row || column === GRID - 1 || row === GRID - 1) continue
        const gx = (moved[at + 1]! - moved[at - 1]!) / 2
        const gy = (moved[at + GRID]! - moved[at - GRID]!) / 2
        const off = Math.max(-6, Math.min(6, moved[at]! - theirs[at]!))
        const steep = gx * gx + gy * gy
        nx[at] = (off * gx) / (steep + 0.3)
        ny[at] = (off * gy) / (steep + 0.3)
      }
      const [px, py] = [smooth(nx, GRID, sigma, near), smooth(ny, GRID, sigma, near)]
      for (let at = 0; at < x.length; at += 1) {
        x[at]! += px[at]!
        y[at]! += py[at]!
      }
    }
    x = smooth(x, GRID, sigma * 0.4)
    y = smooth(y, GRID, sigma * 0.4)
  }
  const straight = turnedRound({ size: GRID, x: wx, y: wy })
  let field = straight
  if (match <= STRAIGHT) {
    const bent = turnedRound({ size: GRID, x: x.map((value, at) => value + wx[at]!), y: y.map((value, at) => value + wy[at]!) })
    settle(bent, mine)
    untangle(bent, mine)
    /* What still folds is taken only part of the way. */
    for (const share of [1, 0.75, 0.5, 0.25, 0]) {
      const mixed = (a: Float32Array, b: Float32Array) => a.map((value, at) => value + (b[at]! - value) * share)
      field = { size: GRID, x: mixed(straight.x, bent.x), y: mixed(straight.y, bent.y) }
      if (tightest(field, mine) > 0) break
    }
  }
  if (both) evenOut(field, middle)
  const by = model.width / GRID
  return { size: GRID, x: field.x.map((value) => value * by), y: field.y.map((value) => value * by) }
}

/** From "what belongs here" to "where does this go", which is what moves a point. */
function turnedRound({ size, x, y }: Field): Field {
  const out = { size, x: x.slice(), y: y.slice() }
  for (let round = 0; round < 12; round += 1)
    for (let at = 0; at < x.length; at += 1) {
      const [u, v] = [(at % size) + out.x[at]!, Math.floor(at / size) + out.y[at]!]
      out.x[at] = read(x, size, u, v)
      out.y[at] = read(y, size, u, v)
    }
  return out
}

function evenOut({ size, x, y }: Field, middle: number) {
  for (let row = 0; row < size; row += 1)
    for (let column = 0; column < size; column += 1) {
      const other = Math.round(middle - column)
      if (other < column || other >= size) continue
      const [a, b] = [row * size + column, row * size + other]
      const [dx, dy] = [(x[a]! - x[b]!) / 2, (y[a]! + y[b]!) / 2]
      ;[x[a], x[b], y[a], y[b]] = [dx, -dx, dy, dy]
    }
}
