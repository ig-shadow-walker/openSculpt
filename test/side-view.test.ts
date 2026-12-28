import { describe, it } from 'node:test'
import { VIEWS, matrixFrom, placeOf, type View } from '../src/steps/side-view.ts'
import { expect } from './expect.ts'

const SIZE = [2, 4, 6] as const
const CENTRE = [1, 2, 3] as const
/** Where a point is on the screen, as the engine works it out. */
const seen = (view: View, [x, y, z]: readonly [number, number, number]) => {
  const m = matrixFrom(view, SIZE, CENTRE)
  return [0, 1, 2].map((row) => Math.round((m[row]! * x + m[4 + row]! * y + m[8 + row]! * z + m[12 + row]!) * 1000) / 1000 + 0)
}

describe('drawing on a side of a part', () => {
  it('has the part from edge to edge of the screen, from every side', () => {
    const corner = [2, 4, 6] as const
    const flat = Object.fromEntries(VIEWS.map((view) => [view, seen(view, corner).slice(0, 2)]))
    expect(flat).toEqual({ front: [1, 1], back: [-1, 1], right: [-1, 1], left: [1, 1], top: [1, -1], bottom: [1, 1] })
  })
  it('has what is near in front of what is far', () => {
    expect(seen('front', [1, 2, 6])[2]).toBeLessThan(seen('front', [1, 2, 0])[2]!)
    expect(seen('right', [2, 2, 3])[2]).toBeLessThan(seen('right', [0, 2, 3])[2]!)
    expect(seen('top', [1, 4, 3])[2]).toBeLessThan(seen('top', [1, 0, 3])[2]!)
  })
  it('reads where the part is from the engine’s own words', () => {
    expect(placeOf('Body: size 2,4,6 (w,h,d), centre 1,2,-3; proportions w:h:d = 1')).toEqual({ size: [2, 4, 6], centre: [1, 2, -3] })
    expect(placeOf('Body is empty')).toBeNull()
  })
})
