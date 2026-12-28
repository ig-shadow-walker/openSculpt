const EDGES = [-76.5, -56.8, -38, -19.2, 0, 19.2, 38, 56.8, 76.5]
const HEIGHTS = [LID + 0.002, 0.349, 0.475, 0.632]
const on = (shape, angle, r) => shape.turn(angle, 0, 0).move(0, AXIS + Math.sin(angle * Math.PI / -180 + Math.PI / 2) * r, Math.sin(angle * Math.PI / 180) * r)
const nail = (r = 0.0245) => dome(r, r * 0.62, { sides: 14 })
const hoop = (inner, wide) => stave(-78, 78, inner, R, wide)
const end = join(
  hoop(0.5, 0.11).move(W - 0.055, 0, 0),
  stave(-77, 77, 0.445, 0.505, 0.03).move(W - 0.018, 0, 0),
  box(0.03, 0.061, 0.98, { bevel: 0.006 }).move(W - 0.022, 0.264, 0),
  [-60, -30, 0, 30, 60].map((a) => rivet().turn(0, 90, 0).move(W - 0.004, AXIS + Math.cos(a * Math.PI / 180) * 0.502, Math.sin(a * Math.PI / 180) * 0.502)),
  [-0.2215, 0, 0.2215].map((z) => rivet().turn(0, 90, 0).move(W - 0.008, 0.265, z)),
  [-69, -46, -23, 0, 23, 46, 69].map((a) => on(nail(), a, R - 0.002).move(W - 0.055, 0, 0)))
const band = join(hoop(0.51, 0.12), [-69, -46, -23, 0, 23, 46, 69].map((a) => on(nail(), a, R - 0.002))).move(BAND, 0, 0)
const rim = both(join(box(1.52, 0.061, 0.034, { bevel: 0.006 }).turn(-8, 0, 0).move(0, 0.264, 0.523), [-0.605, -0.2228, 0.2228, 0.605].map((x) => rivet().move(x, 0.265, 0.539))))
const plate = (wide) => join(stave(57, 78, R - 0.03, R + 0.012, wide), [-1, 1].map((s) => on(nail(0.0185), 65.3, R + 0.01).move(s * (wide / 2 - 0.034), 0, 0)))
return {
  Lid: join(range(8).map((i) => stave(EDGES[i] + 0.35, EDGES[i + 1] - 0.35, 0.472, WOOD, 1.62)),
    range(3).map((i) => extrude(slice(0.505, HEIGHTS[i] + 0.0035, HEIGHTS[i + 1] - 0.0035), 0.045).turn(0, 90, 0).move(0.79, 0, 0)).map((one) => one.mirror('x'))).color('#7a4a26'),
  'Lid straps': join(end.mirror('x'), band.mirror('x'), rim, plate(0.171).turn(0, 180, 0).move(BAND, 0, 0).mirror('x')).color('#3b3d40'),
  Hasp: join(plate(0.168), [-0.066, 0.066].map((x) => cylinder(0.0245, 0.058, { sides: 20, bevel: 0.004 }).turn(0, 0, 90).move(x, 0.245, 0.603)), cylinder(0.0225, 0.13, { sides: 20 }).turn(0, 0, 90).move(0, 0.245, 0.603),
    extrude(rect(0.1186, 0.25, 0.008), 0.016, { holes: [rect(0.03, 0.095, 0.014).map(([x, y]) => [x, y - 0.052])] }).move(0, 0.136, 0.6)).color('#8a7034'),
}
