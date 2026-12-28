import { scaled, type Picture } from '../picture.ts'
import { depthOf, type Depth } from './depth.ts'
import { boxOf, cutOut, describeColours, describeOutline, type Mask } from './outline.ts'

/** WHAT IS READ FROM A PICTURE: the outline of the thing in it, its colours, and how near each part of it is. */
export type Reading = {
  mask: Mask
  pixels: Picture
  /** Worked out when it is first asked for. `null`: it cannot be, here. */
  depth: () => Promise<Depth | null>
}

const MEASURED_PIXELS = 360
export const NOT_PLAIN = 'The background of this picture is not plain, so the thing in it cannot be cut out and measured. Go by what you see, and check with look.'

/** `null` when the thing cannot be told from its background. */
export function readPicture(picture: Picture): Reading | null {
  const pixels = scaled(picture, MEASURED_PIXELS)
  const mask = cutOut(pixels)
  const box = mask && boxOf(mask)
  let depth: Promise<Depth | null> | undefined
  return mask && box ? { mask, pixels, depth: () => (depth ??= depthOf(picture, mask, box)) } : null
}

export async function describeReading(reading: Reading | null): Promise<string> {
  if (!reading) return NOT_PLAIN
  return `${describeOutline(reading.mask, undefined, await reading.depth())}\n${describeColours(reading.pixels, reading.mask)}`
}
