const plank = (i, long) => box(long, GAPS[i] - GAPS[i + 1] - 0.007, 0.05, { bevel: 0.007 }).move(0, (GAPS[i] + GAPS[i + 1]) / 2, 0)
const wall = (long) => join(range(4).map((i) => plank(i, long)))
const foot = box(0.224, 0.112, 0.214, { bevel: 0.012 }).move(0.7, FLOOR - 0.054, 0.404)
return {
  Box: join(both(wall(1.62).move(0, 0, 0.487)), both(wall(0.92).turn(0, 90, 0).move(0.783, 0, 0)), box(1.6, 0.04, 1).move(0, -0.55, 0), foot.mirror('x').mirror('z')).color('#7a4a26'),
}
