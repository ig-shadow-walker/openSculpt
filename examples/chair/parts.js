const leg = (x, z, lean) => loft([[0, rect(0.05, 0.05, 0.01)], [0.9, rect(0.08, 0.08, 0.015)]]).turn(lean, 0, 0).move(x, 0, z)
const back = curve([[0, 0.86, -0.36], [0, 1.3, -0.42], [0, 1.85, -0.58]], 6)
return {
  Frame: join(leg(0.38, 0.36, 0).mirror('x'), leg(0.38, -0.36, 0).mirror('x'),
    sweep(back, rect(0.06, 0.07, 0.012)).move(0.38, 0, 0).mirror('x'),
    box(0.74, 0.05, 0.03).move(0, 0.32, 0.36), box(0.03, 0.05, 0.7).move(0.38, 0.4, 0).mirror('x')).color('#8a5a33'),
  Seat: extrude(rect(0.9, 0.86, 0.09), 0.07).turn(90, 0, 0).move(0, 0.9, 0).color('#9c6a3e'),
  Slats: join([1.2, 1.45, 1.7].map((y, i) => sweep([[-0.38, y, -0.41 - i * 0.055], [0, y, -0.46 - i * 0.055], [0.38, y, -0.41 - i * 0.055]], rect(0.025, 0.13, 0.008)))).color('#9c6a3e'),
}
