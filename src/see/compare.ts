import type { Engine } from '../engine.ts'
import { blank, lay, type Picture } from '../picture.ts'
import type { Depth } from './depth.ts'
import { describeDepth, matchDepth, type Pair } from './depth-match.ts'
import { fieldTo } from './fit.ts'
import { shot } from './look.ts'
import { boxOf, cutKey, describeMatch, laidOver, short, type Camera, type Fit, type Mask } from './outline.ts'
import { NOT_PLAIN, type Reading } from './reading.ts'

/**
 * HOW THE MODEL COMPARES WITH A PICTURE, in numbers: the outline of what is in the picture against the model's own, and where the
 * model reaches too far forward or back. Numbers say where to move what; two pictures beside each other do not.
 */
export type From = { yaw: number; /** Degrees; above 0 the picture was taken from above. */ pitch: number }
export type Compared = { text: string; /** How much the outlines are the same, in percent. */ match?: number; picture?: Picture }

const OUTLINE_PIXELS = 360
/** Places a side at which the depth is compared. */
const DEPTH_GRID = 40
const NO_MODEL = 'There is no model to compare: everything is hidden, or there is nothing yet.'
type Shape = { model: Mask; camera: Camera }

/* Up is above here and below in the engine. */
const side = ({ yaw, pitch }: From) => ({ yaw, pitch: -pitch, ortho: true, size: OUTLINE_PIXELS })

function shapeFrom(engine: Engine, from: From): Shape | null {
  try {
    const cut = shot(engine, { ...side(from), key: true })
    const model = cutKey(cut.picture)
    return boxOf(model) ? { model, camera: { target: cut.target, right: cut.right, up: cut.up, half: cut.half } } : null
  } catch {
    return null
  }
}

const towards = ({ right: r, up: u }: Camera) => [r[1]! * u[2]! - r[2]! * u[1]!, r[2]! * u[0]! - r[0]! * u[2]!, r[0]! * u[1]! - r[1]! * u[0]!]
/** A place of a grid over the picture as a point in the scene. */
const pointOf = ({ target, right, up, half }: Camera, size: number, column: number, row: number) =>
  target.map((t, i) => t + right[i]! * ((column / size) * 2 - 1) * half + up[i]! * (1 - (row / size) * 2) * half)

/** How far the model reaches toward the viewer, or away from them, over a grid; `NaN` beside it. */
function reach(engine: Engine, camera: Camera, size: number, wanted: (at: number) => boolean): Float32Array {
  const toward = towards(camera)
  const cells = Array.from({ length: size * size }, (_, at) => at).filter(wanted)
  const reply = engine.call({
    op: 'probe',
    view: toward.map((value) => -value),
    points: cells.map((at) => pointOf(camera, size, (at % size) + 0.5, Math.floor(at / size) + 0.5)),
  })
  const out = new Float32Array(size * size).fill(NaN)
  for (const [i, hit] of ((reply.hits ?? []) as Array<{ point?: number[] }>).entries())
    if (hit.point) out[cells[i]!] = hit.point.reduce((sum, value, axis) => sum + (value - camera.target[axis]!) * toward[axis]!, 0)
  return out
}

/** The depth of the picture and of the model, over each other. */
function pairOf(engine: Engine, depth: Depth, { model, camera }: Shape, at: Omit<Fit, 'match'>, size = DEPTH_GRID): Pair {
  const picture = new Float32Array(size * size).fill(NaN)
  const by = model.width / size
  for (let i = 0; i < picture.length; i += 1) {
    const [x, y] = [((i % size) + 0.5) * by, (Math.floor(i / size) + 0.5) * by]
    const [u, v] = [Math.floor((x - at.dx) / at.s), Math.floor((y - at.dy) / at.s)]
    const value = u >= 0 && v >= 0 && u < depth.width && v < depth.height ? depth.data[v * depth.width + u]! : -1
    if (value >= 0) picture[i] = value
  }
  return { size, picture, model: reach(engine, camera, size, (i) => Number.isFinite(picture[i]!)) }
}

type Held = { text: string; match: number; at: Fit }

async function heldAgainst(engine: Engine, reading: Reading, shape: Shape): Promise<Held | null> {
  const said = describeMatch(reading.mask, shape.model, shape.camera)
  if (!said) return null
  const depth = await reading.depth()
  const matched = depth && matchDepth(pairOf(engine, depth, shape, said.at))
  if (!matched) return said
  const world = (column: number, row: number) => pointOf(shape.camera, DEPTH_GRID, column, row).map(short).join(',')
  return { ...said, text: `${said.text}\n${describeDepth(matched, DEPTH_GRID, world, (shape.camera.half * 2) / DEPTH_GRID)}` }
}

export async function compareWith(engine: Engine, given: { picture: Picture; reading: Reading | null }, { overlay, ...from }: From & { overlay?: boolean }): Promise<Compared> {
  const { reading } = given
  if (!reading) return { text: NOT_PLAIN }
  const shape = shapeFrom(engine, from)
  if (!shape) return { text: NO_MODEL }
  const said = await heldAgainst(engine, reading, shape)
  if (!said) return { text: NOT_PLAIN }
  if (!overlay) return { text: said.text, match: said.match }

  /* The picture as it lies over the model, beside the model with the picture's outline on it. */
  const size = 560
  const by = size / OUTLINE_PIXELS
  const sheet = blank(size * 2, size, [237, 237, 237])
  const { s, dx, dy } = said.at
  const to = { x: dx * by, y: dy * by, width: reading.mask.width * s * by, height: reading.mask.height * s * by }
  lay(sheet, given.picture, to, { within: { x: 0, y: 0, width: size, height: size } })
  lay(sheet, shot(engine, { ...side(from), size }).picture, { x: size, y: 0, width: size, height: size })
  lay(sheet, edgeOf(reading.mask), { ...to, x: size + to.x }, { within: { x: size, y: 0, width: size, height: size } })
  return { text: said.text, picture: sheet, match: said.match }
}

/** The outline as a red line. */
function edgeOf({ width, height, data }: Mask): Picture {
  const line = new Uint8ClampedArray(width * height * 4)
  for (let at = 0; at < data.length; at += 1) {
    const x = at % width
    const inside = x > 0 && x < width - 1 && at >= width && at < data.length - width && data[at - 1] && data[at + 1] && data[at - width] && data[at + width]
    if (data[at] && !inside) line.set([230, 30, 30, 255], at * 4)
  }
  return { width, height, data: line }
}

/** Below this the two are not the same thing yet, and pulling one into the other makes a mess of it. */
const LEAST_MATCH = 45

/**
 * Moves the whole model so its outline lies on the picture's, and says how the two compare after. Taken back when it did not help.
 *
 * NOT BY THE DEPTH READ FROM THE PICTURE. Tried on ten models whose shape is known: pushing the front by it made lumps, moving
 * whole parts by it made nothing better. It is off by as much as a fair blockout is.
 */
export async function fitTo(engine: Engine, reading: Reading | null, from: From): Promise<Compared & { changed: boolean }> {
  if (!reading) return { text: NOT_PLAIN, changed: false }
  const first = shapeFrom(engine, from)
  const before = first && (await heldAgainst(engine, reading, first))
  if (!first || !before) return { text: NO_MODEL, changed: false }
  if (before.match < LEAST_MATCH) return { text: `Not fitted: the outline is too different for that. Get the big shapes right first.\n${before.text}`, match: before.match, changed: false }

  engine.call({ op: 'begin' })
  let [shape, now] = [first, before]
  const left = new Set<string>()
  /* Twice: the first goes most of the way, and the second sees what the smoothing held back. */
  for (let pass = 0; pass < 2 && now.match < 98; pass += 1) {
    const { model, camera } = shape
    const field = fieldTo(model, { ...model, data: laidOver(reading.mask, model, sameHeight(reading.mask, model, now.at)) })
    if (!field) break
    const reply = engine.call({ op: 'warp', centre: camera.target, right: camera.right, up: camera.up, ...outlineField(field, model, camera) })
    for (const name of (reply.left ?? []) as string[]) left.add(name)
    const seen = shapeFrom(engine, from)
    const next = seen && (await heldAgainst(engine, reading, seen))
    if (seen && next) [shape, now] = [seen, next]
    if (!reply.ok) break
  }
  const helped = now.match > before.match
  engine.call({ op: 'end', undo: !helped })
  if (!helped) return { text: `Fitting did not bring it closer, so nothing was changed.\n${before.text}`, match: before.match, changed: false }
  return {
    text: [`Fitted: the outline matched ${before.match}% before.`, ...(left.size ? [`Could not be moved with the rest: ${[...left].join(', ')}.`] : []), now.text].join('\n'),
    match: now.match,
    changed: true,
  }
}

/** Laid over so that the model stays as tall as it is: only its height and what is as deep as before belong together. */
function sameHeight(picture: Mask, model: Mask, at: Fit): Fit {
  const [a, b] = [boxOf(picture)!, boxOf(model)!]
  const s = at.s * Math.max(0.88, Math.min(1.14, (b.y1 - b.y0) / ((a.y1 - a.y0) * at.s)))
  const [cx, cy] = [((a.x0 + a.x1) / 2) * at.s + at.dx, ((a.y0 + a.y1) / 2) * at.s + at.dy]
  return { ...at, s, dx: cx - ((a.x0 + a.x1) / 2) * s, dy: (cy + (b.y0 + b.y1) / 2) / 2 - ((a.y0 + a.y1) / 2) * s }
}

/** To four figures: the engine reads them as text. */
const listed = (values: Float32Array, by = 1) => Array.from(values, (value) => (Number.isFinite(value) ? Number((value * by).toPrecision(4)) : 0))

/** Its places are in the middle of their squares; the engine's are on the edges of its rectangle. */
const over = (size: number, { half }: Camera) => ({ cols: size, rows: size, half: [(half * (size - 1)) / size, (half * (size - 1)) / size] })

function outlineField({ size, x, y }: { size: number; x: Float32Array; y: Float32Array }, model: Mask, camera: Camera) {
  const unit = (camera.half * 2) / model.width
  return { ...over(size, camera), x: listed(x, unit), y: listed(y, -unit) }
}
