import type { Engine } from '../engine.ts'
import { blank, label, lay, type Picture } from '../picture.ts'

/** PICTURES OF THE MODEL. One with up to six sides in it costs whoever reads it a quarter of what single ones do. */

const FROM: Readonly<Record<string, { side?: string; yaw?: number; pitch?: number }>> = {
  front: { side: 'front' },
  back: { side: 'back' },
  left: { side: 'left' },
  right: { side: 'right' },
  top: { side: 'top' },
  bottom: { side: 'bottom' },
  three_quarter: { yaw: 35, pitch: -20 },
  three_quarter_back: { yaw: 215, pitch: -20 },
}
export const LOOKS: ReadonlyArray<string> = Object.keys(FROM)
const GREY = [237, 237, 237] as const

export type LookAt = {
  views?: ReadonlyArray<string>
  /** A place to look at closely, and how far around it. */
  focus?: ReadonlyArray<number>
  radius?: number
  /** Shows the mask and the face groups. */
  marks?: boolean
  /** Shows the edges of its polygons. */
  wire?: boolean
  /** Form alone, without its colours. */
  clay?: boolean
  /** Pixels a side of each view. */
  size?: number
}

export type Shot = { picture: Picture; camera: Record<string, unknown>; target: number[]; right: number[]; up: number[]; half: number }

/** One view, as the engine takes them. It throws when there is nothing to see. */
export function shot(engine: Engine, options: Record<string, unknown>): Shot {
  const reply = engine.call({ op: 'view', aspect: 1, ...options })
  if (!reply.ok) throw new Error(reply.message)
  const camera = reply.camera as Record<string, unknown>
  return { picture: engine.pixels(reply), camera, target: camera.target as number[], right: reply.right as number[], up: reply.up as number[], half: Number(reply.half) }
}

export function lookAt(engine: Engine, { views = ['three_quarter'], focus, radius, marks = false, wire = false, clay = false, size }: LookAt): Picture {
  const strange = views.find((view) => !FROM[view])
  if (strange || !views.length) throw new Error(`There is no view "${strange ?? ''}". There are: ${LOOKS.join(', ')}.`)
  if (focus && focus.length !== 3) throw new Error('"focus" is a place as [x, y, z].')
  /* What a shape can still be judged by; more would only cost more. */
  const each = size ?? (views.length === 1 ? 640 : views.length === 2 ? 512 : 400)
  const across = views.length === 1 ? 1 : views.length <= 4 ? 2 : 3
  const sheet = blank(each * across, each * Math.ceil(views.length / across), GREY)
  for (const [i, view] of views.entries()) {
    const { picture } = shot(engine, { ...FROM[view], size: each, marks, wire, clay, ...(focus ? { focus, radius: radius ?? 0.5 } : {}) })
    const [x, y] = [(i % across) * each, Math.floor(i / across) * each]
    lay(sheet, picture, { x, y, width: each, height: each })
    label(sheet, x + 10, y + 10, view.replaceAll('_', ' '))
  }
  return sheet
}

/** What a model was built from, above what came of it, side by side from the same places. */
export function besideItsPictures(engine: Engine, sides: ReadonlyArray<{ picture: Picture; yaw: number; label: string }>): Picture {
  const size = 320
  const sheet = blank(size * sides.length, size * 2, GREY)
  for (const [i, { picture, yaw, label: words }] of sides.entries()) {
    const by = size / Math.max(picture.width, picture.height)
    const [width, height] = [picture.width * by, picture.height * by]
    lay(sheet, picture, { x: i * size + (size - width) / 2, y: (size - height) / 2, width, height })
    lay(sheet, shot(engine, { yaw, pitch: 0, size }).picture, { x: i * size, y: size, width: size, height: size })
    label(sheet, i * size + 8, 8, words)
  }
  return sheet
}
