const z = R(TAPY)
const along = (s, d) => s.turn(90, 0, 0).move(0, TAPY, z + d)
const body = join(
  along(cylinder(0.085, 0.05, { top: 0.075 }), 0.01),
  along(cylinder(0.055, 0.05), 0.055),
  tube([[0, TAPY, z], [0, TAPY, z + 0.2], [0, TAPY - 0.005, z + 0.27], [0, TAPY - 0.05, z + 0.325], [0, TAPY - 0.13, z + 0.335]], [0.036, 0.036, 0.036, 0.036, 0.04]),
  ring(0.038, 0.01).move(0, TAPY - 0.125, z + 0.335),
  cylinder(0.05, 0.13, { top: 0.056 }).move(0, TAPY, z + 0.17),
  cylinder(0.062, 0.02).move(0, TAPY + 0.07, z + 0.17),
  cylinder(0.022, 0.09).move(0, TAPY + 0.115, z + 0.17),
  capsule(0.021, 0.2).turn(0, 0, 90).move(0, TAPY + 0.16, z + 0.17),
  sphere(0.03).move(0.1, TAPY + 0.16, z + 0.17),
  sphere(0.03).move(-0.1, TAPY + 0.16, z + 0.17),
).color(BRASS)
return { Tap: join(body, cylinder(0.03, 0.006).move(0, TAPY - 0.131, z + 0.335).color("#1a1410")) }
