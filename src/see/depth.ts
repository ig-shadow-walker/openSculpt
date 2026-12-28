import { existsSync, readFileSync } from 'node:fs'
import { blank, lay, type Picture } from '../picture.ts'
import type { Box, Mask } from './outline.ts'

/**
 * HOW FAR AWAY EVERY PART OF A PICTURE IS, worked out on this computer by a small open model (Depth Anything V2 Small, see
 * `depth/`): nothing is sent anywhere.
 *
 * IT KNOWS WHAT IS NEARER, NOT HOW FAR. There is no scale in it, so the whole thickness of a thing stays a guess; about a tenth of
 * the depth range is error; and it is at its weakest on a flat front view. So it is a hint about form, never a measurement.
 */

const SIDE = 518
/** Room around the thing: cut tight, the model takes it for part of something larger. */
const AROUND = 0.12
/** What the model was taught with. */
const MEAN = [0.485, 0.456, 0.406] as const
const SPREAD = [0.229, 0.224, 0.225] as const
const FILES = new URL('../../depth/', import.meta.url)

/** Over the same pixels as the outline: 1 nearest, 0 farthest, -1 where the thing is not. */
export type Depth = { width: number; height: number; data: Float32Array }

type Tensor = { getData(): Promise<Float32Array> }
type Runtime = {
  env: { logLevel: string; wasm: { numThreads: number; wasmBinary: Uint8Array } }
  Tensor: new (type: string, data: Float32Array, dims: number[]) => Tensor
  InferenceSession: { create(model: Uint8Array, options: object): Promise<Session> }
}
type Session = { inputNames: string[]; run(inputs: Record<string, Tensor>): Promise<Record<string, Tensor>>; release(): Promise<void> }
let opened: Promise<{ runtime: Runtime; session: Session }> | null = null

async function open() {
  const runtime = (await import(new URL('ort.node.min.mjs', FILES).href)) as Runtime
  runtime.env.logLevel = 'error'
  runtime.env.wasm.numThreads = 8
  runtime.env.wasm.wasmBinary = readFileSync(new URL('ort-wasm-simd-threaded.wasm', FILES))
  const session = await runtime.InferenceSession.create(readFileSync(new URL('depth-anything-v2-small.onnx', FILES)), { executionProviders: ['wasm'], graphOptimizationLevel: 'all' })
  return { runtime, session }
}

/** The depth of the thing in a picture, over the outline's own pixels; `null` when it cannot be worked out here. */
export async function depthOf(picture: Picture, mask: Mask, box: Box): Promise<Depth | null> {
  if (process.env.OPENSCULPT_DEPTH === 'off' || !existsSync(new URL('depth-anything-v2-small.onnx', FILES))) return null
  try {
    const { runtime, session } = await (opened ??= open())
    const { pixels, left, top, by } = squared(picture, mask, box)
    const size = SIDE * SIDE
    const input = new Float32Array(size * 3)
    for (let at = 0; at < size; at += 1) for (let c = 0; c < 3; c += 1) input[c * size + at] = (pixels[at * 4 + c]! / 255 - MEAN[c]!) / SPREAD[c]!
    const out = await session.run({ [session.inputNames[0]!]: new runtime.Tensor('float32', input, [1, 3, SIDE, SIDE]) })
    return spread(await Object.values(out)[0]!.getData(), mask, { left, top, by })
  } catch (error) {
    if (process.env.OPENSCULPT_DEBUG) console.error('[depth]', error)
    opened = null
    return null
  }
}

/** The thing in the middle of a square, on its own background's colour. `by`: pixels of the square per pixel of the mask. */
function squared(picture: Picture, mask: Mask, box: Box) {
  const reach = Math.max(box.x1 - box.x0, box.y1 - box.y0) * (1 + AROUND * 2)
  const [left, top] = [(box.x0 + box.x1 - reach) / 2, (box.y0 + box.y1 - reach) / 2]
  const by = SIDE / reach
  /* The colour of a corner, or white behind something cut out. */
  const [r, g, b, solid] = picture.data
  const square = blank(SIDE, SIDE, solid! > 200 ? [r!, g!, b!] : [255, 255, 255])
  lay(square, picture, { x: -left * by, y: -top * by, width: mask.width * by, height: mask.height * by })
  return { pixels: square.data, left, top, by }
}

/** The model's own numbers, brought to 0..1 over the thing alone. Its edge is left out: there the model blends into the background. */
export function spread(raw: Float32Array, mask: Mask, { left, top, by }: { left: number; top: number; by: number }): Depth {
  const { width, height } = mask
  const data = new Float32Array(width * height).fill(-1)
  const inner = shrunk(mask, 2)
  const values: number[] = []
  for (let at = 0; at < data.length; at += 1) {
    if (!inner[at]) continue
    const x = Math.min(SIDE - 1, Math.max(0, Math.round(((at % width) + 0.5 - left) * by - 0.5)))
    const y = Math.min(SIDE - 1, Math.max(0, Math.round((Math.floor(at / width) + 0.5 - top) * by - 0.5)))
    data[at] = raw[y * SIDE + x]!
    values.push(data[at]!)
  }
  values.sort((a, b) => a - b)
  const low = values[Math.floor(values.length * 0.01)] ?? 0
  const high = values[Math.ceil(values.length * 0.99) - 1] ?? 1
  for (let at = 0; at < data.length; at += 1) if (inner[at]) data[at] = Math.min(1, Math.max(0, (data[at]! - low) / Math.max(1e-6, high - low)))
  return { width, height, data }
}

export function shrunk({ width, height, data }: Mask, by: number): Uint8Array {
  let now = data
  for (let i = 0; i < by; i += 1) {
    const next = new Uint8Array(now.length)
    for (let y = 1; y < height - 1; y += 1)
      for (let x = 1; x < width - 1; x += 1) {
        const at = y * width + x
        next[at] = now[at]! & now[at - 1]! & now[at + 1]! & now[at - width]! & now[at + width]!
      }
    now = next
  }
  return now
}
