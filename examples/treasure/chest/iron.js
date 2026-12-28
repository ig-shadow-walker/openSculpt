const face = D - 0.0225
const corner = join(
  box(0.157, TOP - FLOOR, 0.045, { bevel: 0.008 }).move(W - 0.0785, (TOP + FLOOR) / 2, face),
  box(0.045, TOP - FLOOR, 0.15, { bevel: 0.008 }).move(W - 0.0225, (TOP + FLOOR) / 2, D - 0.075),
  ROWS.map((y) => [rivet().move(0.7768, y, D - 0.002), rivet().turn(0, 90, 0).move(W - 0.002, y, D - 0.0737)]))
const rim = (y) => join(
  both(join(box(1.42, 0.061, 0.032, { bevel: 0.006 }).move(0, y, 0.526), [-0.605, -0.2228, 0.2228, 0.605].map((x) => rivet().move(x, y, 0.541)))),
  both(join(box(0.032, 0.061, 0.84, { bevel: 0.006 }).move(0.82, y, 0), [-0.2215, 0, 0.2215].map((z) => rivet().turn(0, 90, 0).move(0.835, y, z)))))
const band = join(
  both(join(box(0.12, 0.823, 0.034, { bevel: 0.007 }).move(0, -0.1885, 0.5325), ROWS.map((y) => rivet().move(-0.002, y, 0.549)))),
  box(0.12, 0.026, 1.06, { bevel: 0.006 }).move(0, -0.588, 0)).move(BAND, 0, 0)
const leaf = join(box(0.173, 0.178, 0.02, { bevel: 0.005 }).move(0, 0.1135, 0.556), [-0.0505, 0.0505].map((x) => [rivet(0.0185).move(x, 0.163, 0.565), rivet(0.0185).move(x, 0.063, 0.565)]))
const knuckle = join(
  [-0.071, 0, 0.071].map((x) => cylinder(0.031, 0.068, { sides: 20, bevel: 0.005 }).turn(0, 0, 90).move(x, 0.2335, 0.594)), cylinder(0.02, 0.21, { sides: 14 }).turn(0, 0, 90).move(0, 0.2335, 0.594),
  cone(0.013, 0.022).turn(0, 0, -90).move(0.115, 0.2335, 0.594).mirror('x'))
return {
  Straps: join(corner.mirror('x').mirror('z'), rim(0.1925), rim(-0.549), band.mirror('x'), join(leaf, knuckle).turn(0, 180, 0).move(BAND, 0, 0).mirror('x')).color('#3b3d40'),
  Handles: both(join(
    cylinder(0.0887, 0.024, { sides: 40, bevel: 0.005 }).turn(0, 0, 90).move(0.82, -0.0546, 0), [-0.064, 0.064].map((z) => rivet(0.012).turn(0, 90, 0).move(0.831, -0.05, z)),
    tube([[0.82, -0.012, 0], [0.866, -0.014, 0], [0.886, -0.05, 0], [0.866, -0.09, 0], [0.82, -0.094, 0]], 0.0145),
    ring(0.1185, 0.0185).turn(0, 0, 90).move(0.868, -0.18, 0))).color('#45474a'),
}
