/**
 * One of the rocks of the treasure cave (examples/treasure), before it gets its rough skin: a ball with 34 pieces cut off.
 * `blender.py` makes the same cuts: how far each one is from the middle, and its two turns, come from these three numbers.
 */
export const CUTS = Array.from({ length: 34 }, (_, i) => ({ far: (i < 12 ? 0.66 : 0.88) + ((i * 37) % 17) / 100, x: (i * 137.5) % 360, y: (i * 73.3) % 360 }))

export const BOULDER = `
let rock = sphere([1.25, 0.95, 1.05], { sides: 48 })
for (const { far, x, y } of ${JSON.stringify(CUTS)}) rock = cut(rock, box(4, 4, 4, { bevel: 0 }).move(0, 2 + far, 0).turn(x, 0, 0).turn(0, y, 0))
return { Boulder: rock }`
