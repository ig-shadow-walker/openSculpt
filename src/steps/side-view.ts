/**
 * WHERE A FLAT SHAPE IS DRAWN FROM. A cut, a rectangle or a lasso of mask and a gradient are drawn on the
 * screen, so the program takes them with the 16 numbers of a camera's matrix, or as seen from the front. The
 * agent says `view: "right"` and this works the numbers out, the way the program does it for the front: -1..1
 * reaches from edge to edge of the part, whatever its size.
 */

export const VIEWS = ['front', 'back', 'left', 'right', 'top', 'bottom'] as const
export type View = (typeof VIEWS)[number]

type Vec = readonly [number, number, number]
/** For each side: what is to the right and what is up on the screen, and where the camera is. */
const AXES: Readonly<Record<View, { right: Vec; up: Vec; eye: Vec }>> = {
  front: { right: [1, 0, 0], up: [0, 1, 0], eye: [0, 0, 1] },
  back: { right: [-1, 0, 0], up: [0, 1, 0], eye: [0, 0, -1] },
  right: { right: [0, 0, -1], up: [0, 1, 0], eye: [1, 0, 0] },
  left: { right: [0, 0, 1], up: [0, 1, 0], eye: [-1, 0, 0] },
  top: { right: [1, 0, 0], up: [0, 0, -1], eye: [0, 1, 0] },
  bottom: { right: [1, 0, 0], up: [0, 0, 1], eye: [0, -1, 0] },
}

const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]

/** The matrix, a column at a time, for a part of this size around this centre. */
export function matrixFrom(view: View, size: Vec, centre: Vec): number[] {
  const { right, up, eye } = AXES[view]
  const across = (axis: Vec) => Math.max(1e-6, Math.abs(dot(axis, size)) / 2)
  const far = 2 * (Math.hypot(...size) + 1)
  const near = 0.01
  /* Each row: how a point becomes x, y and depth on the screen. The camera is half of `far` from the centre. */
  const rows: Array<[Vec, number, number]> = [
    [right, 1 / across(right), 0],
    [up, 1 / across(up), 0],
    [eye, -2 / (far - near), far / (far - near) - (far + near) / (far - near)],
  ]
  const lines = [...rows.map(([axis, by, add]) => [axis[0] * by, axis[1] * by, axis[2] * by, add - dot(axis, centre) * by]), [0, 0, 0, 1]]
  return [0, 1, 2, 3].flatMap((column) => lines.map((line) => line[column]!))
}

/** Where one stands to look at it from that side: far off, so a side wall does not count as facing it. */
export function eyeFrom(view: View, size: Vec, centre: Vec): number[] {
  const far = 1000 * (Math.hypot(...size) + 1)
  return AXES[view].eye.map((along, i) => centre[i]! + along * far)
}

/** Reads "size 1,2,3 (w,h,d), centre 0,0,0", as the program's `measure` writes it. */
export function placeOf(text: string): { size: Vec; centre: Vec } | null {
  const found = /size (\S+) \(w,h,d\), centre ([^,]+,[^,]+,[^,; \n]+)/.exec(text)
  const [size, centre] = [found?.[1], found?.[2]].map((list) => list?.split(',').map(Number))
  if (size?.length !== 3 || centre?.length !== 3 || ![...size, ...centre].every(Number.isFinite)) return null
  return { size: size as unknown as Vec, centre: centre as unknown as Vec }
}
