import { distances } from '../see/fit.ts'
import { boxOf, type Box, type Mask } from '../see/outline.ts'

/**
 * A SOLID FROM ITS SIDES: the same thing seen from the front, the back and both sides, turned into
 * one closed shape. Plain sums.
 *
 * WHAT EACH PICTURE IS GOOD FOR. Its outline is exact, so the outlines decide how far the thing reaches. Its
 * depth (`see/depth.ts`) has the form but no size, and leans. The trick is that each says what the other
 * leaves open: the nose is the nearest thing in the front view AND the foremost edge of the side view, at the
 * same height. So the four depths are brought to size together, against each other's outlines (`calibrate`),
 * and only then laid over one another.
 *
 * Measured on twelve models whose shape is known.
 */

/** Where the camera stood: 0 the front, 90 the engine's right (the thing's front points left in the picture). */
export type Yaw = 0 | 90 | 180 | 270
export const YAWS: ReadonlyArray<Yaw> = [0, 90, 180, 270]
export type Seen = {
  yaw: Yaw
  mask: Mask
  /** Over the mask's pixels, as `Depth.data`. Without one, only the outline counts. */
  depth: Float32Array | null
  /** The picture's colours, at the mask's size. */
  pixels: Uint8ClampedArray
  /** Made for this, from another picture: where the two disagree the real one is right. */
  drawn: boolean
}
export type Order = { seen: ReadonlyArray<Seen>; /** Its left half is the mirror of its right. */ symmetric: boolean; /** How fine: cells along its longest side. */ cells?: number }

/** One side laid on the grid: rows from the ground up, and across it along the scene's own axis (x, or z for the sides). */
export type Sheet = {
  yaw: Yaw
  w: number
  /** To the outline, below 0 inside: of this side together with the one across from it. */
  edge: Float32Array
  /** ... and as this side's own picture has it. */
  own: Float32Array
  /** 0..1 as the picture has it, NaN where it does not know. */
  near: Float32Array | null
  /** How far out the surface is towards this side's camera; NaN beside the thing. */
  surface: Float32Array
  /** 0..1: how much this side knows about each place. */
  trust: Float32Array
  /** From across and up on the grid to the picture's own pixels; `null` for a side nobody has a picture of. */
  picture: { seen: Seen; at: (across: number, up: number) => [x: number, y: number] } | null
}
export type Solid = {
  nx: number
  ny: number
  nz: number
  /** The size of a cell. The thing is 2 tall, its middle at 0. */
  step: number
  /** Below 0 inside. */
  field: Float32Array
  sheets: Sheet[]
}

const CELLS = 128
/** Free cells around it. */
const ROOM = 5
/** How far from a surface a side still has a say. Beyond that, what is behind it is somebody else's to tell. */
const REACH = 0.05
/** Rounder than a box, fuller than an egg: what is assumed where nothing is known. */
const ROUND = 2.6
/** How much an outline counts that was drawn after another picture. */
const DRAWN = 0.35
/** Behind a surface by more than `REACH`: hardly a word, or hollows would fill up. */
const BEHIND = 0.005
/** Up to this wide (half of it), a thing is a limb: a finger, an arm, a strap. */
const LIMB = 0.15
/** How deep, in cells, a piece has to go to be more than a sliver. An ankle or a wrist is no more than this. */
const CORE = 0.4
/** Terms of a depth's own calibration: where it starts, its size, its lean. */
const TERMS = 3

const place = (i: number, n: number, step: number) => (i - (n - 1) / 2) * step
const signOf = (yaw: Yaw): 1 | -1 => (yaw < 180 ? 1 : -1)
const isSide = (yaw: Yaw) => yaw === 90 || yaw === 270
const facingYaw = (yaw: Yaw) => ((yaw + 180) % 360) as Yaw

export function solidFrom({ seen, symmetric, cells = CELLS }: Order): Solid {
  const boxes = new Map(seen.map((one) => [one.yaw, boxOf(one.mask)!]))
  const widthOf = (yaws: Yaw[]) => Math.max(0, ...yaws.map((yaw) => boxes.get(yaw)).map((box) => (box ? (2 * (box.x1 - box.x0)) / (box.y1 - box.y0) : 0)))
  const [wide, deep] = [widthOf([0, 180]), widthOf([90, 270])]
  if (!wide || !deep) throw new Error('A front or back view and a side view are both needed.')
  const step = Math.max(2, wide, deep) / cells
  const [nx, ny, nz] = [wide, 2, deep].map((size) => Math.ceil(size / step) + ROOM * 2) as [number, number, number]

  const sheets = YAWS.map((yaw) => layDown(yaw, seen, boxes, symmetric, isSide(yaw) ? nz : nx, ny, step))
  const [front, right, back, left] = sheets as [Sheet, Sheet, Sheet, Sheet]
  const across = mixed(front, back)
  const along = mixed(right, left)
  for (const sheet of sheets) sheet.edge = isSide(sheet.yaw) ? along : across

  const grid = { nx, ny, nz, step }
  let field = assumed(across, along, grid)
  for (let turn = 0; turn < 2; turn += 1) {
    const guesses = sheets.map((sheet) => surfaceOf(field, sheet.yaw, grid))
    calibrate(sheets, guesses, grid)
    if (symmetric) for (const sheet of [front, back]) sheet.surface = even(sheet.surface, sheet.w)
    for (const sheet of sheets) sheet.trust = trustIn(sheet, step)
    field = fused(sheets, across, along, grid)
    fillIn(field, front, back, along, grid)
    fillIn(field, right, left, across, grid)
    for (let i = 0; i <= turn; i += 1) field = softened(field, grid)
  }
  field = withoutDust(field, grid)
  return { ...grid, field, sheets }
}

/* ---------------------------------------------------------------- the pictures, on the grid */

type Grid = { nx: number; ny: number; nz: number; step: number }

function layDown(yaw: Yaw, seen: ReadonlyArray<Seen>, boxes: ReadonlyMap<Yaw, Box>, symmetric: boolean, w: number, h: number, step: number): Sheet {
  const own = seen.find((one) => one.yaw === yaw)
  /* The far side has the same outline, seen from behind. Of something with two equal halves, one side is the other as well. */
  const other = seen.find((one) => one.yaw === facingYaw(yaw))
  const same = own ?? (symmetric && isSide(yaw) ? other : undefined)
  const from = own ?? other!
  const box = boxes.get(from.yaw)!
  const by = 2 / (box.y1 - box.y0)
  const [cx, cy] = [(box.x0 + box.x1) / 2, (box.y0 + box.y1) / 2]
  /* Which way the scene's axis runs in the picture: x to the right from the front, z to the right from the left. */
  const flip = from.yaw === 0 || from.yaw === 270 ? 1 : -1
  const at = (across: number, up: number): [number, number] => [cx + (place(across, w, step) * flip) / by - 0.5, cy - place(up, h, step) / by - 0.5]
  const { width, height } = from.mask
  const fine = distances(from.mask)
  const depth = same?.depth ?? null
  const edge = new Float32Array(w * h)
  let near: Float32Array | null = depth && new Float32Array(w * h).fill(NaN)
  const reach = Math.max(1, Math.round(step / by / 2))
  for (let j = 0; j < h; j += 1)
    for (let i = 0; i < w; i += 1) {
      const [x, y] = at(i, j)
      /* Beyond the picture's own edge the thing cannot be. */
      const out = Math.max(0, -x, -y, x - width + 1, y - height + 1)
      edge[j * w + i] = (between(fine, width, height, x, y) + out) * by
      if (!near || !depth) continue
      let [sum, count] = [0, 0]
      for (let b = -reach; b <= reach; b += 1)
        for (let a = -reach; a <= reach; a += 1) {
          const [column, row] = [Math.round(x) + a, Math.round(y) + b]
          if (column < 0 || row < 0 || column >= width || row >= height) continue
          const value = depth[row * width + column]!
          if (value < 0) continue
          sum += value
          count += 1
        }
      if (count) near[j * w + i] = sum / count
    }
  if (symmetric && !isSide(yaw)) {
    edge.set(even(edge, w))
    if (near) near = even(near, w)
  }
  if (near) near = spreadOut(near, edge, w, step)
  return { yaw, w, edge, own: edge, near, surface: new Float32Array(w * h), trust: new Float32Array(w * h), picture: same ? { seen: same, at } : null }
}

function between(values: Float32Array, width: number, height: number, x: number, y: number): number {
  const [i, j] = [Math.max(0, Math.min(width - 2, Math.floor(x))), Math.max(0, Math.min(height - 2, Math.floor(y)))]
  const [u, v] = [Math.max(0, Math.min(1, x - i)), Math.max(0, Math.min(1, y - j))]
  const at = j * width + i
  return (values[at]! * (1 - u) + values[at + 1]! * u) * (1 - v) + (values[at + width]! * (1 - u) + values[at + width + 1]! * u) * v
}

/** The mean of a sheet and its mirror image; what only one of them knows stands. */
function even(values: Float32Array, w: number): Float32Array {
  return values.map((value, at) => {
    const other = values[at - (at % w) + (w - 1 - (at % w))]!
    return Number.isNaN(value) ? other : Number.isNaN(other) ? value : (value + other) / 2
  })
}

/** Out to the outline, where the depth was left out because it blends into the background there. */
function spreadOut(near: Float32Array, edge: Float32Array, w: number, step: number): Float32Array {
  let now = near
  const around = [-1, 1, -w, w, -w - 1, -w + 1, w - 1, w + 1]
  for (let round = 0; round < 7; round += 1) {
    const next = now.slice()
    for (let at = w + 1; at < now.length - w - 1; at += 1) {
      if (!Number.isNaN(now[at]!) || edge[at]! > step) continue
      let [sum, count] = [0, 0]
      for (const d of around) {
        const value = now[at + d]!
        if (Number.isNaN(value)) continue
        sum += value
        count += 1
      }
      if (count) next[at] = sum / count
    }
    now = next
  }
  return now
}

/** One outline from the two pictures of it. */
function mixed(a: Sheet, b: Sheet): Float32Array {
  const weigh = (sheet: Sheet) => (sheet.picture ? (sheet.picture.seen.drawn ? DRAWN : 1) : 0)
  const [wa, wb] = [weigh(a), weigh(b)]
  return a.edge.map((value, at) => (value * wa + b.edge[at]! * wb) / (wa + wb))
}

/* ---------------------------------------------------------------- the shape */

/** The radius of the largest disc inside the outline that covers each place: how thick the thing is there, if it is round. */
function thickness(edge: Float32Array, w: number, step: number): Float32Array {
  const h = edge.length / w
  const out = edge.map((value) => Math.max(0, -value))
  for (let at = w; at < edge.length - w; at += 1) {
    const radius = -edge[at]!
    if (radius <= 0 || [-1, 1, -w, w].some((d) => edge[at + d]! < edge[at]! - step * 0.7)) continue
    const [x, r] = [at % w, Math.ceil(radius / step)]
    const y = (at - x) / w
    for (let j = Math.max(0, y - r); j <= Math.min(h - 1, y + r); j += 1)
      for (let i = Math.max(0, x - r); i <= Math.min(w - 1, x + r); i += 1)
        if (Math.hypot(i - x, j - y) * step < radius + step / 2) out[j * w + i] = Math.max(out[j * w + i]!, radius)
  }
  return out
}

/** Before any depth: what both outlines allow, rounded off. */
function assumed(across: Float32Array, along: Float32Array, { nx, ny, nz, step }: Grid): Float32Array {
  const outward = (edge: Float32Array, w: number) => {
    const thick = thickness(edge, w, step)
    return edge.map((value, at) => Math.max(0, value >= 0 ? 1 + value / 0.05 : 1 + value / Math.max(step, thick[at]!)) ** ROUND)
  }
  const [a, b] = [outward(across, nx), outward(along, nz)]
  const field = new Float32Array(nx * ny * nz)
  for (let y = 0, at = 0; y < ny; y += 1)
    for (let z = 0; z < nz; z += 1) for (let x = 0; x < nx; x += 1, at += 1) field[at] = (a[y * nx + x]! + b[y * nz + z]!) ** (1 / ROUND) - 1
  return field
}

/** The first surface a camera on this side meets, as how far out it is towards that camera. */
function surfaceOf(field: Float32Array, yaw: Yaw, { nx, ny, nz, step }: Grid): Float32Array {
  const [side, sign] = [isSide(yaw), signOf(yaw)]
  const [w, deep] = side ? [nz, nx] : [nx, nz]
  const out = new Float32Array(w * ny).fill(NaN)
  for (let y = 0; y < ny; y += 1)
    for (let i = 0; i < w; i += 1) {
      let last = 1
      for (let q = 0; q < deep; q += 1) {
        const t = sign > 0 ? deep - 1 - q : q
        const value = field[side ? (y * nz + i) * nx + t : (y * nz + t) * nx + i]!
        if (value < 0) {
          out[y * w + i] = sign * place(t, deep, step) + step * (-value / Math.max(1e-6, last - value))
          break
        }
        last = value
      }
    }
  return out
}

/**
 * THE DEPTHS, BROUGHT TO SIZE TOGETHER. Each gets where it starts, a scale and a lean, so that
 *   - the nearest place of every row lies on the edge the side view has at that height,
 *   - at the outline, where front and back meet, they do meet,
 *   - nowhere is the front behind the back,
 *   - and, faintly, the whole stays near what the outlines alone would give (`guesses`).
 * Weighted least squares, a few times over, letting go of what does not fit: a depth is wrong in places.
 */
function calibrate(sheets: Sheet[], guesses: Float32Array[], { nx, ny, nz, step }: Grid): void {
  const count = sheets.length * TERMS
  let solved = new Array<number>(count).fill(0)
  const known = sheets.map(({ near, edge }) => (near ? [...near.keys()].filter((at) => !Number.isNaN(near[at]!) && edge[at]! < -step) : []))
  const basis = (sheet: Sheet, at: number, term: number) => (term === 0 ? 1 : term === 1 ? sheet.near![at]! : place(Math.floor(at / sheet.w), ny, step))
  const valueAt = (e: number, at: number) => {
    let sum = 0
    for (let term = 0; term < TERMS; term += 1) sum += basis(sheets[e]!, at, term) * solved[e * TERMS + term]!
    return sum
  }
  /* How far the other outline reaches towards each camera, row by row. */
  const reaches = sheets.map(({ yaw }, e) => {
    const [other, w, sign] = [sheets[(e + 1) % 4]!.edge, isSide(yaw) ? nx : nz, signOf(yaw)]
    return Float32Array.from({ length: ny }, (_, y) => {
      for (let q = 0; q < w; q += 1) {
        const t = sign > 0 ? w - 1 - q : q
        if (other[y * w + t]! < 0) return sign * place(t, w, step) + step / 2
      }
      return NaN
    })
  })
  const nearest = (e: number) => {
    const { w } = sheets[e]!
    const best = new Int32Array(ny).fill(-1)
    const value = new Float32Array(ny).fill(-Infinity)
    for (const at of known[e]!) {
      const [y, here] = [Math.floor(at / w), valueAt(e, at)]
      if (here > value[y]!) [value[y], best[y]] = [here, at]
    }
    return { best, value }
  }

  for (let round = 0; round < 8; round += 1) {
    const matrix = Array.from({ length: count }, () => new Float64Array(count))
    const vector = new Float64Array(count)
    const want = (which: ReadonlyArray<[e: number, at: number]>, target: number, weight: number) => {
      const off = which.reduce((sum, [e, at]) => sum + valueAt(e, at), 0) - target
      const w = round ? weight / (1 + (off / 0.07) ** 2) : weight
      for (const [e, at] of which)
        for (let i = 0; i < TERMS; i += 1) {
          const by = w * basis(sheets[e]!, at, i)
          vector[e * TERMS + i]! += by * target
          for (const [f, to] of which) for (let j = 0; j < TERMS; j += 1) matrix[e * TERMS + i]![f * TERMS + j]! += by * basis(sheets[f]!, to, j)
        }
    }
    sheets.forEach((_, e) => {
      const places = known[e]!
      for (const at of places) if (!Number.isNaN(guesses[e]![at]!)) want([[e, at]], guesses[e]![at]!, (round ? 0.15 : 1) / places.length)
      if (!round || !places.length) return
      nearest(e).best.forEach((at, y) => at >= 0 && !Number.isNaN(reaches[e]![y]!) && want([[e, at]], reaches[e]![y]!, 1 / ny))
    })
    if (round)
      for (const [a, b] of [[0, 2], [1, 3]] as const) {
        const [edge, far] = [sheets[a]!.edge, sheets[b]!.near]
        if (!far || !sheets[a]!.near) continue
        const both = known[a]!.filter((at) => !Number.isNaN(far[at]!))
        const rim = both.filter((at) => edge[at]! > -2.2 * step)
        const thick = thickness(edge, sheets[a]!.w, step)
        /* As thick as a round thing is this close to its edge. */
        for (const at of rim) want([[a, at], [b, at]], 2 * Math.sqrt(Math.max(0, -2 * thick[at]! * edge[at]! - edge[at]! ** 2)), 0.5 / rim.length)
        for (const at of both) if (valueAt(a, at) + valueAt(b, at) < step * 2) want([[a, at], [b, at]], step * 2, 1 / both.length)
      }
    for (let i = 0; i < count; i += 1) {
      matrix[i]![i]! += 1e-5
      /* A depth never runs backwards: with nothing to go by, it has some size. */
      if (i % TERMS === 1 && round) {
        matrix[i]![i]! += 0.002
        vector[i]! += 0.002 * 0.3
      }
    }
    solved = solve(matrix, vector)
  }

  sheets.forEach((sheet, e) => {
    const { near, w } = sheet
    if (!near) {
      sheet.surface = guesses[e]!
      return
    }
    /* What is still left over at each height, smoothed: the lean of a depth is not quite a straight line. */
    const { value, best } = nearest(e)
    const left = value.map((one, y) => (best[y]! < 0 || Number.isNaN(reaches[e]![y]!) ? NaN : Math.max(-0.25, Math.min(0.25, reaches[e]![y]! - one))))
    const spread = 0.06 / step
    const shift = left.map((_, y) => {
      let [sum, weights] = [0, 1e-6]
      left.forEach((one, q) => {
        if (Number.isNaN(one)) return
        const weight = Math.exp(-0.5 * ((q - y) / spread) ** 2)
        sum += weight * one
        weights += weight
      })
      return sum / weights
    })
    sheet.surface = near.map((one, at) => (Number.isNaN(one) ? NaN : valueAt(e, at) + shift[Math.floor(at / w)]!))
  })
}

/** Gauss's elimination, with the largest pivot. */
function solve(matrix: Float64Array[], vector: Float64Array): number[] {
  const n = vector.length
  const rows = matrix.map((row, i) => [...row, vector[i]!])
  for (let i = 0; i < n; i += 1) {
    let pivot = i
    for (let r = i + 1; r < n; r += 1) if (Math.abs(rows[r]![i]!) > Math.abs(rows[pivot]![i]!)) pivot = r
    ;[rows[i], rows[pivot]] = [rows[pivot]!, rows[i]!]
    for (let r = 0; r < n; r += 1) {
      if (r === i) continue
      const by = rows[r]![i]! / rows[i]![i]!
      if (by) for (let c = i; c <= n; c += 1) rows[r]![c]! -= by * rows[i]![c]!
    }
  }
  return rows.map((row, i) => row[n]! / row[i]!)
}

/** Little where the surface runs away from the camera, or close to the outline, where a depth is at its worst. */
function trustIn({ surface, edge, w, picture }: Sheet, step: number): Float32Array {
  const slope = (at: number, d: number) => {
    const [here, before, after] = [surface[at]!, surface[at - d]!, surface[at + d]!]
    if (Number.isNaN(before)) return Number.isNaN(after) ? 0 : (after - here) / step
    return Number.isNaN(after) ? (here - before) / step : (after - before) / step / 2
  }
  const least = picture ? 1 : 0.2
  let trust = surface.map((value, at) =>
    Number.isNaN(value) || at < w || at >= surface.length - w ? 0 : (least * Math.min(1, 0.1 + Math.max(0, -edge[at]!) / (4 * step))) / Math.hypot(1, slope(at, 1), slope(at, w)),
  )
  const around = [-w - 1, -w, -w + 1, -1, 0, 1, w - 1, w, w + 1]
  for (let round = 0; round < 3; round += 1) {
    const was = trust
    trust = was.map((value, at) => {
      if (!value) return 0
      let [sum, count] = [0, 0]
      for (const d of around) {
        const one = was[at + d]
        if (!one) continue
        sum += one
        count += 1
      }
      return sum / count
    })
  }
  return trust
}

/** Every side's surface laid over the others', inside what the outlines allow. */
function fused(sheets: Sheet[], across: Float32Array, along: Float32Array, { nx, ny, nz, step }: Grid): Float32Array {
  const field = new Float32Array(nx * ny * nz)
  const slant = sheets.map(({ surface, w }) =>
    surface.map((value, at) => {
      const d = (by: number) => {
        const [before, after] = [surface[at - by] ?? NaN, surface[at + by] ?? NaN]
        if (Number.isNaN(before)) return Number.isNaN(after) ? 0 : (after - value) / step
        return Number.isNaN(after) ? (value - before) / step : (after - before) / step / 2
      }
      return Number.isNaN(value) ? 0 : 1 / Math.hypot(1, d(1), d(w))
    }),
  )
  for (let y = 0, cell = 0; y < ny; y += 1)
    for (let z = 0; z < nz; z += 1)
      for (let x = 0; x < nx; x += 1, cell += 1) {
        const [i, j] = [y * nx + x, y * nz + z]
        const hull = Math.max(across[i]!, along[j]!)
        if (hull > step * 2) {
          field[cell] = Math.min(REACH, hull)
          continue
        }
        let [sum, weights] = [0, 0]
        for (let e = 0; e < 4; e += 1) {
          const { yaw, surface, trust } = sheets[e]!
          const side = isSide(yaw)
          const at = side ? j : i
          const out = surface[at]!
          if (Number.isNaN(out)) continue
          const off = (signOf(yaw) * (side ? place(x, nx, step) : place(z, nz, step)) - out) * slant[e]![at]!
          const weight = trust[at]! * (off < -REACH ? BEHIND : 1)
          sum += weight * Math.max(-REACH, Math.min(REACH, off))
          weights += weight
        }
        field[cell] = weights ? Math.max(hull, sum / weights) : Math.max(hull, step)
      }
  return field
}

/**
 * WHERE AN OUTLINE HAS SOMETHING, THERE IS SOMETHING. A side sees a stretched-out arm from its end, takes it for the
 * shoulder, and calls all the room beyond it empty. So where nothing is left, or next to nothing of a limb, there
 * goes what the two views that do see it make of it: a round thing as thick as it is wide, at the depth they say.
 */
function fillIn(field: Float32Array, near: Sheet, far: Sheet, other: Float32Array, { nx, nz, step }: Grid): void {
  const side = isSide(near.yaw)
  const [w, deep] = side ? [nz, nx] : [nx, nz]
  const thick = thickness(near.edge, w, step)
  near.edge.forEach((edge, at) => {
    if (edge > -step / 2) return
    const [y, i] = [Math.floor(at / w), at % w]
    const cell = (t: number) => (side ? (y * nz + i) * nx + t : (y * nz + t) * nx + i)
    const radius = Math.sqrt(Math.max(0, -2 * thick[at]! * edge - edge * edge))
    const [a, b] = [near.surface[at]!, far.surface[at]!]
    const middle = Number.isNaN(a) || Number.isNaN(b) ? 0 : (a - b) / 2
    let [there, best, from] = [0, Infinity, NaN]
    for (let t = 0; t < deep; t += 1) {
      const room = other[y * deep + t]!
      if (room >= 0) continue
      if (field[cell(t)]! < -step / 4) there += step
      /* As near to that depth as the other outline has room for it. */
      const off = Math.abs(place(t, deep, step) - middle) + 2 * Math.max(0, radius + room)
      if (off < best) [best, from] = [off, place(t, deep, step)]
    }
    if (Number.isNaN(from) || there > (thick[at]! < LIMB ? radius * 1.2 : 0)) return
    for (let t = 0; t < deep; t += 1) {
      const room = Math.max(edge, other[y * deep + t]!)
      if (room < 0) field[cell(t)] = Math.min(field[cell(t)]!, Math.max(room, Math.abs(place(t, deep, step) - from) - radius))
    }
  })
}

function softened(field: Float32Array, { nx, nz }: Grid): Float32Array {
  let now = field
  for (const d of [1, nx, nx * nz]) {
    const next = now.slice()
    for (let at = d; at < now.length - d; at += 1) next[at] = (now[at - d]! + 2 * now[at]! + now[at + d]!) / 4
    now = next
  }
  return now
}

/**
 * Crumbs and threads: where two pictures disagree by a hair, slivers are left hanging along the edge. What
 * has next to no core, or is loose and tiny, goes; the rest keeps its surface.
 */
function withoutDust(field: Float32Array, { nx, nz, step }: Grid): Float32Array {
  const core = new Int32Array(field.length)
  const around = [-1, 1, -nx, nx, -nx * nz, nx * nz]
  const groups: number[][] = []
  for (let start = 0; start < field.length; start += 1) {
    if (core[start] || field[start]! >= -CORE * step) continue
    const group = [start]
    core[start] = groups.length + 1
    for (let i = 0; i < group.length; i += 1)
      for (const d of around) {
        const to = group[i]! + d
        if (to < 0 || to >= field.length || core[to] || field[to]! >= -CORE * step) continue
        core[to] = groups.length + 1
        group.push(to)
      }
    groups.push(group)
  }
  const all = groups.reduce((sum, group) => sum + group.length, 0)
  const near = new Uint8Array(field.length)
  let wave = groups.filter((group) => group.length > Math.max(20, all * 0.004)).flat()
  for (const at of wave) near[at] = 1
  for (let round = 0; round < 3; round += 1) {
    const next: number[] = []
    for (const at of wave)
      for (const d of around) {
        const to = at + d
        if (to < 0 || to >= near.length || near[to]) continue
        near[to] = 1
        next.push(to)
      }
    wave = next
  }
  return field.map((value, at) => (near[at] ? value : Math.max(value, step / 2)))
}

/** How much of a side's own outline the solid fills, and nothing beside it: 100 is the same. */
export function likeness({ field, nx, ny, nz }: Solid, sheet: Sheet): number {
  const side = isSide(sheet.yaw)
  const w = side ? nz : nx
  const solid = new Uint8Array(w * ny)
  for (let y = 0, at = 0; y < ny; y += 1) for (let z = 0; z < nz; z += 1) for (let x = 0; x < nx; x += 1, at += 1) if (field[at]! < 0) solid[y * w + (side ? z : x)] = 1
  let [both, any] = [0, 0]
  solid.forEach((inside, at) => {
    const there = sheet.own[at]! < 0 ? 1 : 0
    both += inside & there
    any += inside | there
  })
  return any ? Math.round((100 * both) / any) : 0
}
