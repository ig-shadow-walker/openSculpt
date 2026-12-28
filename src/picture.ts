/** PICTURES AS PLAIN PIXELS, and the few things done to them here: made smaller, laid on each other, and written on. */

export type Picture = { width: number; height: number; /** Red, green, blue and how solid, a byte each, row by row from the top. */ data: Uint8ClampedArray }
type Colour = readonly [red: number, green: number, blue: number]
type Frame = { x: number; y: number; width: number; height: number }

export function blank(width: number, height: number, [r, g, b]: Colour = [255, 255, 255]): Picture {
  const data = new Uint8ClampedArray(width * height * 4)
  for (let at = 0; at < data.length; at += 4) data.set([r, g, b, 255], at)
  return { width, height, data }
}

/** For one row or column of the result: which of the source's it is made of, and how much of each. */
function shares(from: number, to: number, start: number, length: number, first: number, last: number) {
  const step = length / to
  const reach = Math.max(1, step)
  const out: Array<{ at: number; weights: number[] }> = []
  for (let i = first; i < last; i += 1) {
    /* Between two when it is made larger, all it covers when it is made smaller. */
    const middle = start + (i + 0.5) * step - 0.5
    const [low, high] = [Math.ceil(middle - reach), Math.floor(middle + reach)]
    const at = Math.min(from - 1, Math.max(0, low))
    const weights: number[] = []
    let all = 0
    for (let k = low; k <= high; k += 1) {
      const weight = Math.max(0, 1 - Math.abs(k - middle) / reach)
      const slot = Math.min(from - 1, Math.max(0, k)) - at
      weights[slot] = (weights[slot] ?? 0) + weight
      all += weight
    }
    out.push({ at, weights: weights.map((weight) => weight / (all || 1)) })
  }
  return out
}

/** Lays a picture (or a `region` of it, in its own pixels) over another, sized to `to`. `within`: nothing is drawn beside this. */
export function lay(onto: Picture, picture: Picture, to: Frame, { region, within }: { region?: Frame; within?: Frame } = {}): void {
  const from = region ?? { x: 0, y: 0, width: picture.width, height: picture.height }
  const clip = within ?? { x: 0, y: 0, width: onto.width, height: onto.height }
  const [width, height] = [Math.round(to.width), Math.round(to.height)]
  const [left, top] = [Math.round(to.x), Math.round(to.y)]
  const [x0, x1] = [Math.max(0, clip.x - left, -left), Math.min(width, clip.x + clip.width - left, onto.width - left)]
  const [y0, y1] = [Math.max(0, clip.y - top, -top), Math.min(height, clip.y + clip.height - top, onto.height - top)]
  if (width < 1 || height < 1 || x1 <= x0 || y1 <= y0) return
  const columns = shares(picture.width, width, from.x, from.width, x0, x1)
  const rows = shares(picture.height, height, from.y, from.height, y0, y1)
  /* Across first, for the rows that are needed; colours count by how solid they are. */
  const [first, last] = [rows[0]!.at, Math.max(...rows.map(({ at, weights }) => at + weights.length))]
  const across = new Float32Array((last - first) * columns.length * 4)
  for (let y = first; y < last; y += 1)
    for (const [i, { at, weights }] of columns.entries()) {
      const slot = ((y - first) * columns.length + i) * 4
      for (let k = 0; k < weights.length; k += 1) {
        const pixel = (y * picture.width + at + k) * 4
        const solid = (weights[k] ?? 0) * picture.data[pixel + 3]!
        for (let c = 0; c < 3; c += 1) across[slot + c]! += picture.data[pixel + c]! * solid
        across[slot + 3]! += solid
      }
    }
  for (const [j, { at, weights }] of rows.entries())
    for (let i = 0; i < columns.length; i += 1) {
      let [r, g, b, a] = [0, 0, 0, 0]
      for (let k = 0; k < weights.length; k += 1) {
        const slot = ((at - first + k) * columns.length + i) * 4
        const weight = weights[k] ?? 0
        r += across[slot]! * weight
        g += across[slot + 1]! * weight
        b += across[slot + 2]! * weight
        a += across[slot + 3]! * weight
      }
      if (a <= 0) continue
      const pixel = ((y0 + top + j) * onto.width + x0 + left + i) * 4
      const under = (1 - a / 255) * (onto.data[pixel + 3]! / 255)
      const whole = a / 255 + under
      for (const [c, value] of [r, g, b].entries()) onto.data[pixel + c] = (value / 255 + onto.data[pixel + c]! * under) / whole
      onto.data[pixel + 3] = whole * 255
    }
}

/**
 * A copy no larger than `size` pixels. `region`: left, top, right and bottom as shares of 0 to 1; a piece is enlarged, so small
 * things in it can be seen, and a whole picture never is. `under`: a colour behind what can be seen through.
 */
export function scaled(picture: Picture, size: number, under?: Colour, region: ReadonlyArray<number> = [0, 0, 1, 1]): Picture {
  const [left, top, right, bottom] = region as [number, number, number, number]
  const from = { x: left * picture.width, y: top * picture.height, width: Math.max(1, (right - left) * picture.width), height: Math.max(1, (bottom - top) * picture.height) }
  const whole = left === 0 && top === 0 && right === 1 && bottom === 1
  const by = Math.min(whole ? 1 : 4, size / Math.max(from.width, from.height))
  const [width, height] = [Math.max(1, Math.round(from.width * by)), Math.max(1, Math.round(from.height * by))]
  if (whole && by === 1 && !under) return picture
  const out = under ? blank(width, height, under) : { width, height, data: new Uint8ClampedArray(width * height * 4) }
  lay(out, picture, { x: 0, y: 0, width, height }, { region: from })
  return out
}

/** Letters of 5 by 7 dots, a column at a time from the top: enough to say which side is which. */
const DOTS: ReadonlyMap<string, readonly number[]> = new Map(
  `a2054545478 b7f48444438 c3844444420 d384444487f e3854545418 f087e090102 g0c5252523e h7f08040478 i00447d4000 j2040443d00 k7f10284400 l00417f4000
   m7c04180478 n7c08040478 o3844444438 p7c14141408 q081414187c r7c08040408 s4854545420 t043f444020 u3c4040207c v1c2040201c w3c4030403c x4428102844
   y0c5050503c z4464544c44 03e5149453e 100427f4000 27249494946 32141454b31 41814127f10 52745454539 63c4a494930 70171090503 83649494936 9064949291e
   -0808080808 :0036360000 .0060600000 ,0050300000 %2313086462`
    .split(/\s+/)
    .map((one) => [one[0]!, one.slice(1).match(/../g)!.map((column) => parseInt(column, 16))]),
)
const DOT = 2

/** A short label, its top left at `x`, `y`. */
export function label(onto: Picture, x: number, y: number, words: string): void {
  let left = x
  for (const letter of words.toLowerCase()) {
    for (const [column, dots] of (DOTS.get(letter) ?? []).entries())
      for (let row = 0; row < 7; row += 1) {
        if (!((dots >> row) & 1)) continue
        for (let i = 0; i < DOT * DOT; i += 1) {
          const [px, py] = [left + column * DOT + (i % DOT), y + row * DOT + Math.floor(i / DOT)]
          if (px < onto.width && py < onto.height) onto.data.set([70, 70, 70, 255], (py * onto.width + px) * 4)
        }
      }
    left += 6 * DOT
  }
}
