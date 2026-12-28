// Measured from the pictures: the chest is 1.7 wide, and 0,0,0 is its middle.
const W = 0.85, D = 0.5555           // half its width and depth, over the iron
const TOP = 0.2285, FLOOR = -0.5873  // the box, from the lid down to the feet
const GAPS = [0.226, 0.0246, -0.1736, -0.37, -0.57]
const AXIS = 0.116, LID = 0.2334     // the lid is part of a circle round AXIS
const R = 0.5664, WOOD = 0.52        // its iron and its wood
const BAND = 0.4217                  // where the inner bands are
const ROWS = [0.113, -0.084, -0.281, -0.477]
const rivet = (r = 0.0245) => dome(r, r * 0.62, { sides: 14 }).turn(90, 0, 0)
/** The same thing on the front and the back, or on both ends. */
const both = (shape) => join(shape, shape.turn(0, 180, 0))
/** A piece of the lid between two angles from its top, `long` along X. */
const stave = (from, to, inner, outer, long, n = 2 + Math.ceil((to - from) / 4)) => extrude([...arc(outer, 90 + from, 90 + to, n), ...arc(inner, 90 + to, 90 + from, n)], long).turn(0, 90, 0).move(0, AXIS, 0)
/** What is left of a half round between two heights. */
const slice = (r, low, high) => {
  const at = (y) => Math.sqrt(Math.max(0, r * r - (y - AXIS) ** 2))
  const side = range(7).map((i) => low + (high - low) * i / 6).map((y) => [at(y), y])
  return [...side, ...side.toReversed().map(([x, y]) => [-x, y])].filter(([x, y], i, all) => i === 0 || Math.hypot(x - all[i - 1][0], y - all[i - 1][1]) > 1e-4)
}
