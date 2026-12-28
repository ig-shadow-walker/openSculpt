/**
 * OUTLINES: a thing cut out of a picture by its background, measured, and held against the model's own
 * outline. Plain sums over pixels: the agent gets numbers it can sculpt by instead of another
 * picture to look at, which would cost it more and tell it less.
 */

export type Pixels = { width: number; height: number; data: Uint8ClampedArray }
/** 1 where the thing is. */
export type Mask = { width: number; height: number; data: Uint8Array }
export type Box = { x0: number; y0: number; x1: number; y1: number }

const apart = (data: Uint8ClampedArray, a: number, r: number, g: number, b: number) =>
  Math.max(Math.abs(data[a]! - r), Math.abs(data[a + 1]! - g), Math.abs(data[a + 2]! - b))
const median = (values: number[]) => values.sort((a, b) => a - b)[values.length >> 1] ?? 0

/** Everything joined to a start pixel over pixels that `goes`. */
function flood(width: number, height: number, starts: Iterable<number>, goes: (to: number, from: number) => boolean): Uint8Array {
  const seen = new Uint8Array(width * height)
  const queue: number[] = []
  for (const at of starts)
    if (!seen[at]) {
      seen[at] = 1
      queue.push(at)
    }
  while (queue.length) {
    const at = queue.pop()!
    const x = at % width
    for (const to of [x > 0 ? at - 1 : -1, x < width - 1 ? at + 1 : -1, at - width, at + width]) {
      if (to < 0 || to >= seen.length || seen[to] || !goes(to, at)) continue
      seen[to] = 1
      queue.push(to)
    }
  }
  return seen
}

/** The pieces of a mask, the largest first. */
export function pieces({ width, height, data }: Mask): Array<{ size: number; box: Box; cx: number; cy: number; at: number[] }> {
  const left = data.slice()
  const out: ReturnType<typeof pieces> = []
  for (let start = 0; start < left.length; start += 1) {
    if (!left[start]) continue
    const at: number[] = [start]
    left[start] = 0
    const box = { x0: width, y0: height, x1: 0, y1: 0 }
    let [sx, sy] = [0, 0]
    for (let i = 0; i < at.length; i += 1) {
      const here = at[i]!
      const x = here % width
      const y = (here - x) / width
      sx += x
      sy += y
      box.x0 = Math.min(box.x0, x)
      box.x1 = Math.max(box.x1, x + 1)
      box.y0 = Math.min(box.y0, y)
      box.y1 = Math.max(box.y1, y + 1)
      for (const to of [x > 0 ? here - 1 : -1, x < width - 1 ? here + 1 : -1, here - width, here + width])
        if (to >= 0 && to < left.length && left[to]) {
          left[to] = 0
          at.push(to)
        }
    }
    out.push({ size: at.length, box, cx: sx / at.length + 0.5, cy: sy / at.length + 0.5, at })
  }
  return out.sort((a, b) => b.size - a.size)
}

export function boxOf({ width, height, data }: Mask): Box | null {
  const box = { x0: width, y0: height, x1: 0, y1: 0 }
  for (let at = 0; at < data.length; at += 1) {
    if (!data[at]) continue
    const x = at % width
    const y = (at - x) / width
    box.x0 = Math.min(box.x0, x)
    box.x1 = Math.max(box.x1, x + 1)
    box.y0 = Math.min(box.y0, y)
    box.y1 = Math.max(box.y1, y + 1)
  }
  return box.x1 > box.x0 ? box : null
}

/**
 * The thing without its background, or `null` when the background is not plain enough to tell them apart. A
 * plain one may still be darker towards a corner, or hold a soft shadow, so the cut follows slow changes of
 * colour in from the edge and stops at quick ones.
 */
export function cutOut({ width, height, data }: Pixels): Mask | null {
  const size = width * height
  const mask = new Uint8Array(size)
  let clear = 0
  for (let at = 0; at < size; at += 1) if (data[at * 4 + 3]! < 40) clear += 1
  if (clear > size * 0.02) {
    for (let at = 0; at < size; at += 1) mask[at] = data[at * 4 + 3]! >= 128 ? 1 : 0
  } else {
    const edge: number[] = []
    for (let x = 0; x < width; x += 1) edge.push(x, (height - 1) * width + x)
    for (let y = 1; y < height - 1; y += 1) edge.push(y * width, y * width + width - 1)
    const [r, g, b] = [0, 1, 2].map((c) => median(edge.map((at) => data[at * 4 + c]!))) as [number, number, number]
    const near = edge.filter((at) => apart(data, at * 4, r, g, b) < 60)
    if (near.length < edge.length * 0.55) return null
    const background = flood(width, height, near, (to, from) => {
      const away = apart(data, to * 4, r, g, b)
      return away < 20 || (away < 90 && apart(data, to * 4, data[from * 4]!, data[from * 4 + 1]!, data[from * 4 + 2]!) < 7)
    })
    for (let at = 0; at < size; at += 1) mask[at] = background[at] ? 0 : 1
    /* The hole in a handle: background the flood could not reach. */
    const inside = new Uint8Array(size)
    for (let at = 0; at < size; at += 1) inside[at] = mask[at] && apart(data, at * 4, r, g, b) < 9 ? 1 : 0
    for (const hole of pieces({ width, height, data: inside })) {
      if (hole.size < size * 0.0015) break
      for (const at of hole.at) mask[at] = 0
    }
  }
  /* Dust and compression dirt are not the thing. */
  const [main, ...rest] = pieces({ width, height, data: mask })
  for (const piece of rest) if (piece.size < main!.size * 0.03) for (const at of piece.at) mask[at] = 0
  const share = mask.reduce((sum, one) => sum + one, 0) / size
  return share < 0.004 || share > 0.94 ? null : { width, height, data: mask }
}

/** The model against the background no model has (`key` in `sculpt.picture`). */
export function cutKey({ width, height, data }: Pixels): Mask {
  const mask = new Uint8Array(width * height)
  for (let at = 0; at < mask.length; at += 1) mask[at] = data[at * 4]! > 150 && data[at * 4 + 1]! < 90 && data[at * 4 + 2]! > 150 ? 0 : 1
  return { width, height, data: mask }
}

export const short = (value: number) => {
  const text = value.toFixed(2)
  return text === '-0.00' ? '0' : text.replace(/\.?0+$/, '')
}

const ROWS = 14
const MOST_COLUMNS = 28
/**
 * Two units tall with the middle at 0,0 is how the agent is asked to work: these numbers go in as they are.
 * With `depth` (`depth/depth.ts`: 1 nearest, 0 farthest, below 0 unknown) every row also has how near the thing
 * is along it, a digit a place: a form in twenty characters that would take a picture to show.
 */
export function describeOutline(mask: Mask, box = boxOf(mask)!, depth?: { data: Float32Array } | null): string {
  const tall = box.y1 - box.y0
  const wide = box.x1 - box.x0
  const columns = Math.min(MOST_COLUMNS, Math.max(6, Math.round((ROWS * wide) / tall)))
  const digits = (row: number) => {
    const [top, bottom] = [row, row + 1].map((edge) => Math.floor(box.y0 + (edge / ROWS) * tall)) as [number, number]
    let out = ''
    for (let column = 0; column < columns; column += 1) {
      const [left, right] = [column, column + 1].map((edge) => Math.floor(box.x0 + (edge / columns) * wide)) as [number, number]
      let [sum, n, all] = [0, 0, 0]
      for (let y = top; y < Math.max(bottom, top + 1); y += 1)
        for (let x = left; x < Math.max(right, left + 1); x += 1) {
          const value = depth!.data[y * mask.width + x]!
          all += 1
          if (value < 0) continue
          sum += value
          n += 1
        }
      out += n * 4 < all ? '.' : String(Math.min(9, Math.floor((sum / n) * 10)))
    }
    return out
  }
  const unit = 2 / tall
  const middle = (box.x0 + box.x1) / 2
  const lines: string[] = []
  for (let row = 0; row < ROWS; row += 1) {
    const y = Math.min(box.y1 - 1, Math.floor(box.y0 + ((row + 0.5) / ROWS) * tall))
    const runs: string[] = []
    let start = -1
    for (let x = box.x0; x <= box.x1; x += 1) {
      const on = x < box.x1 && mask.data[y * mask.width + x]
      if (on && start < 0) start = x
      if (!on && start >= 0) {
        if (x - start > wide * 0.012) runs.push(`${short((start - middle) * unit)}..${short((x - middle) * unit)}`)
        start = -1
      }
    }
    lines.push(`${short(1 - ((row + 0.5) / ROWS) * 2)}: ${runs.slice(0, 5).join(', ') || 'nothing'}${depth ? ` | ${digits(row)}` : ''}`)
  }
  let same = 0
  let all = 0
  for (let y = box.y0; y < box.y1; y += 1)
    for (let x = box.x0; x < box.x1; x += 1) {
      const here = mask.data[y * mask.width + x]!
      const there = mask.data[y * mask.width + (box.x0 + box.x1 - 1 - x)]!
      same += here && there ? 1 : 0
      all += here || there ? 1 : 0
    }
  return [
    `Made 2 units tall with its middle at 0,0 it is ${short(wide * unit)} wide.`,
    `Outline as y: from x..to x${depth ? ` | how near it is, from its left edge to its right (9 nearest, 0 farthest, estimated)` : ''}`,
    ...lines,
    `Left and right halves are ${Math.round((100 * same) / Math.max(1, all))}% the same.`,
  ].join('\n')
}

/** The few colours the thing is made of, and where each is. */
export function describeColours({ width, data }: Pixels, mask: Mask, box = boxOf(mask)!): string {
  const bins = new Map<number, { n: number; r: number; g: number; b: number; x: number; y: number }>()
  let all = 0
  for (let at = 0; at < mask.data.length; at += 1) {
    if (!mask.data[at]) continue
    const [r, g, b] = [data[at * 4]!, data[at * 4 + 1]!, data[at * 4 + 2]!]
    const key = ((r >> 5) << 10) | ((g >> 5) << 5) | (b >> 5)
    const bin = bins.get(key) ?? { n: 0, r: 0, g: 0, b: 0, x: 0, y: 0 }
    bin.n += 1
    bin.r += r
    bin.g += g
    bin.b += b
    bin.x += at % width
    bin.y += Math.floor(at / width)
    bins.set(key, bin)
    all += 1
  }
  const found: Array<{ n: number; r: number; g: number; b: number; x: number; y: number }> = []
  for (const bin of [...bins.values()].sort((a, b) => b.n - a.n)) {
    const like = found.find((one) => Math.hypot(one.r / one.n - bin.r / bin.n, one.g / one.n - bin.g / bin.n, one.b / one.n - bin.b / bin.n) < 60)
    if (like) for (const key of ['n', 'r', 'g', 'b', 'x', 'y'] as const) like[key] += bin[key]
    else if (found.length < 6) found.push({ ...bin })
  }
  const hex = (sum: number, n: number) => Math.round(sum / n).toString(16).padStart(2, '0')
  const place = (share: number, low: string, high: string) => (share < 0.36 ? low : share > 0.64 ? high : '')
  return `Colours: ${found
    .filter((one) => one.n > all * 0.03)
    .map((one) => {
      const where = [place((one.y / one.n - box.y0) / (box.y1 - box.y0), 'top', 'bottom'), place((one.x / one.n - box.x0) / (box.x1 - box.x0), 'left', 'right')].filter(Boolean).join(' ')
      return `#${hex(one.r, one.n)}${hex(one.g, one.n)}${hex(one.b, one.n)} ${Math.round((100 * one.n) / all)}%${where ? ` (mostly ${where})` : ''}`
    })
    .join(', ')}`
}

/** Picture pixel = (model pixel - d) / s. */
export type Fit = { s: number; dx: number; dy: number; match: number }

/** Lays the picture's outline over the model's, size and place free, and says how much of the two is shared. */
export function fit(picture: Mask, model: Mask): Fit | null {
  const from = boxOf(picture)
  const to = boxOf(model)
  if (!from || !to) return null
  const step = Math.max(1, Math.floor(Math.max(model.width, model.height) / 110))
  const mine: number[] = []
  let area = 0
  for (let y = 0; y < model.height; y += step) for (let x = 0; x < model.width; x += step) if (model.data[y * model.width + x]) mine.push(x, y)
  area = mine.length / 2
  const theirs = picture.data.reduce((sum, one) => sum + one, 0)
  const score = (s: number, dx: number, dy: number) => {
    let both = 0
    for (let i = 0; i < mine.length; i += 2) {
      const x = Math.floor((mine[i]! + 0.5 - dx) / s)
      const y = Math.floor((mine[i + 1]! + 0.5 - dy) / s)
      if (x >= 0 && y >= 0 && x < picture.width && y < picture.height && picture.data[y * picture.width + x]) both += 1
    }
    return both / Math.max(1, area + (theirs * s * s) / (step * step) - both)
  }
  const [mx, my] = [(from.x0 + from.x1) / 2, (from.y0 + from.y1) / 2]
  const [tx, ty] = [(to.x0 + to.x1) / 2, (to.y0 + to.y1) / 2]
  const byHeight = (to.y1 - to.y0) / (from.y1 - from.y0)
  const byWidth = (to.x1 - to.x0) / (from.x1 - from.x0)
  const best = { s: byHeight, dx: tx - mx * byHeight, dy: ty - my * byHeight, match: -1 }
  const attempt = (s: number, cx: number, cy: number) => {
    const [dx, dy] = [cx - mx * s, cy - my * s]
    const match = score(s, dx, dy)
    if (match > best.match) Object.assign(best, { s, dx, dy, match })
  }
  const reach = Math.max(to.x1 - to.x0, to.y1 - to.y0)
  for (const start of [byHeight, byWidth, Math.sqrt(byHeight * byWidth)]) attempt(start, tx, ty)
  for (const width of [0.1, 0.045, 0.02, 0.009]) {
    const { s, dx, dy } = best
    const [cx, cy] = [dx + mx * s, dy + my * s]
    for (const a of [-1, 0, 1]) for (const b of [-1, 0, 1]) for (const c of [-1, 0, 1]) if (a || b || c) attempt(s * (1 + a * width), cx + b * width * reach, cy + c * width * reach)
  }
  return best
}

/** Keeps only what is thicker than `by` pixels: two outlines never run exactly over each other. */
function thicker(mask: Mask, by: number): Mask {
  let { data } = mask
  const { width, height } = mask
  for (let i = 0; i < by; i += 1) {
    const next = new Uint8Array(data.length)
    for (let y = 1; y < height - 1; y += 1)
      for (let x = 1; x < width - 1; x += 1) {
        const at = y * width + x
        next[at] = data[at]! & data[at - 1]! & data[at + 1]! & data[at - width]! & data[at + width]!
      }
    data = next
  }
  return { width, height, data }
}

export type Difference = { kind: 'missing' | 'extra'; /** Pixels of the model's picture. */ cx: number; cy: number; w: number; h: number; size: number }

/** The picture's outline over the model's own pixels. */
export function laidOver(picture: Mask, { width, height }: { width: number; height: number }, { s, dx, dy }: Omit<Fit, 'match'>): Uint8Array {
  const seen = new Uint8Array(width * height)
  for (let at = 0; at < seen.length; at += 1) {
    const x = Math.floor(((at % width) + 0.5 - dx) / s)
    const y = Math.floor((Math.floor(at / width) + 0.5 - dy) / s)
    seen[at] = x >= 0 && y >= 0 && x < picture.width && y < picture.height ? picture.data[y * picture.width + x]! : 0
  }
  return seen
}

/** Where the two differ, the largest place first. */
export function differences(picture: Mask, model: Mask, at: Fit): Difference[] {
  const { width, height } = model
  const seen = laidOver(picture, model, at)
  const box = boxOf(model)!
  const by = Math.max(1, Math.round((box.y1 - box.y0) * 0.012))
  const area = seen.reduce((sum, one) => sum + one, 0)
  const of = (kind: Difference['kind'], a: Uint8Array, b: Uint8Array) =>
    pieces(thicker({ width, height, data: a.map((one, at) => (one && !b[at] ? 1 : 0)) }, by))
      .filter((one) => one.size > area * 0.0025)
      .map((one): Difference => ({ kind, cx: one.cx, cy: one.cy, w: one.box.x1 - one.box.x0 + by * 2, h: one.box.y1 - one.box.y0 + by * 2, size: one.size }))
  return [...of('missing', seen, model.data), ...of('extra', model.data, seen)].sort((a, b) => b.size - a.size)
}

export type Camera = { target: ReadonlyArray<number>; right: ReadonlyArray<number>; up: ReadonlyArray<number>; half: number }

/** The comparison in words, with every place as a point in the scene. */
export function describeMatch(picture: Mask, model: Mask, camera: Camera): { text: string; match: number; at: Fit } | null {
  const at = fit(picture, model)
  if (!at) return null
  const unit = (camera.half * 2) / model.height
  const world = (x: number, y: number) => {
    const u = (x - model.width / 2) * unit
    const v = (model.height / 2 - y) * unit
    return camera.target.map((t, i) => short(t + camera.right[i]! * u + camera.up[i]! * v)).join(',')
  }
  const from = boxOf(picture)!
  const to = boxOf(model)!
  const match = Math.round(at.match * 100)
  const lines = [
    `Match: ${match}%.`,
    `Seen from here the model is ${short((to.x1 - to.x0) * unit)} wide and ${short((to.y1 - to.y0) * unit)} high; at that scale the picture is ${short((from.x1 - from.x0) * at.s * unit)} wide and ${short((from.y1 - from.y0) * at.s * unit)} high.`,
  ]
  const places = differences(picture, model, at).slice(0, 7)
  for (const one of places)
    lines.push(`${one.kind === 'missing' ? 'Missing' : 'Too much'} at ${world(one.cx, one.cy)}: ${short(one.w * unit)} wide, ${short(one.h * unit)} high.`)
  if (!places.length) lines.push('No difference worth changing.')
  return { text: lines.join('\n'), match, at }
}
