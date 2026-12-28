import type { Reading } from '../see/reading.ts'
import { glbOf, meshOf } from './mesh.ts'
import { likeness, solidFrom, type Yaw } from './solid.ts'

/** A MODEL FROM PICTURES OF ITS SIDES, and what has to be there for that. */

/** What a picture of a side shows, told by what can be seen in it: "left" alone means two things. */
export const SIDES = { front: 0, facing_left: 90, back: 180, facing_right: 270 } as const satisfies Record<string, Yaw>
export type Side = keyof typeof SIDES
export const sideOf = (yaw: Yaw): Side => (Object.keys(SIDES) as Side[]).find((side) => SIDES[side] === yaw)!
/** For people, who mean the thing's own left and right. */
export const WORDS: Readonly<Record<Yaw, string>> = { 0: 'front', 90: 'left side', 180: 'back', 270: 'right side' }

export type View = { yaw: Yaw; reading: Reading; /** Made for this from another picture: where the two disagree the real one is right. */ drawn: boolean }
export type Built = { glb: Uint8Array; triangles: number; /** How much of each picture's outline the model has, in percent. */ like: ReadonlyMap<Yaw, number> }

export async function buildFrom(views: ReadonlyArray<View>, symmetric: boolean): Promise<Built> {
  const seen = []
  for (const { yaw, reading, drawn } of views) seen.push({ yaw, drawn, mask: reading.mask, pixels: reading.pixels.data, depth: (await reading.depth())?.data ?? null })
  const solid = solidFrom({ seen, symmetric })
  const mesh = meshOf(solid)
  if (!mesh.indices.length) throw new Error('Nothing is left of it: the pictures have too little in common.')
  return {
    glb: glbOf(mesh),
    triangles: mesh.indices.length / 3,
    like: new Map(solid.sheets.flatMap((sheet) => (sheet.picture?.seen.yaw === sheet.yaw ? [[sheet.yaw, likeness(solid, sheet)] as const] : []))),
  }
}

/** What is still wanted, in the order to draw it in. Two equal halves need one side: the other is its mirror image. */
export function missingSides(have: ReadonlyArray<Yaw>, symmetric: boolean): Yaw[] {
  const sides: Yaw[] = symmetric ? (have.includes(90) || have.includes(270) ? [] : [90]) : [90, 270]
  return ([0, ...sides, 180] as Yaw[]).filter((yaw) => !have.includes(yaw))
}

/** What is needed before anything can be built at all: something from the front or behind, and something from a side. */
export const enough = (have: ReadonlyArray<Yaw>) => (have.includes(0) || have.includes(180)) && (have.includes(90) || have.includes(270))

const CAMERA: Readonly<Record<Yaw, string>> = {
  0: 'straight in front of the object, level with its middle',
  90: 'beside its left flank, level with its middle: a flat profile, with the FRONT of the object at the LEFT edge of the picture and its back at the right',
  180: 'straight behind the object, level with its middle, so that all that faced the camera in the front view is hidden',
  270: 'beside its right flank, level with its middle: a flat profile, with the FRONT of the object at the RIGHT edge of the picture and its back at the left',
}

/**
 * For whatever draws pictures: a side nobody has a picture of, from those there are. One after the other, each from all there is so
 * far: a back drawn after the front AND the side fits both, where three drawn at once each invent their own depth.
 */
export function promptForSide(yaw: Yaw, from: ReadonlyArray<Yaw | null>): string {
  const across = from.indexOf(((yaw + 180) % 360) as Yaw)
  return [
    from.length === 1 ? 'The attached picture shows a single object.' : 'The attached pictures all show the same single object.',
    `Show that same object once more, alone on a plain light background, with the camera ${CAMERA[yaw]}.`,
    'It is one object photographed again, not a new design: keep its shape, proportions, pose, colours, materials and details, and add, move or remove nothing.',
    /* What the sums need: a far camera has no near end that looks larger, and equal heights line up. */
    'Take it from far away with a long lens, exactly level, so that nothing looks larger for being nearer and every part is at the same height as in the other pictures.',
    across >= 0 ? `Its outline is the mirror image of the one in picture ${across + 1}.` : '',
  ]
    .filter(Boolean)
    .join(' ')
}
