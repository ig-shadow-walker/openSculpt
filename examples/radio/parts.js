const face = extrude(rect(1.5, 0.95, 0.16), 0.5, { bevel: 0.04 }).color('#b5533c')
return {
  Case: cut(face, cylinder(0.33, 0.12).turn(90, 0, 0).move(-0.36, 0, 0.25), box(0.56, 0.2, 0.1).move(0.36, 0.22, 0.25)),
  Grille: join(range(7).map((i) => { const y = (i - 3) * 0.085; return box(2 * Math.sqrt(0.335 ** 2 - y * y), 0.035, 0.03).move(-0.36, y, 0.22) }), cylinder(0.33, 0.02).turn(90, 0, 0).move(-0.36, 0, 0.19)).color('#e8dcc0'),
  Dial: join(box(0.55, 0.19, 0.02).move(0.36, 0.22, 0.205).color('#f2e6c8'), box(0.012, 0.15, 0.02).move(0.42, 0.22, 0.22).color('#c0392b')),
  Knobs: join([0.17, 0.36, 0.55].map((x) => join(cylinder(0.07, 0.09, { bevel: 0.02 }), around(box(0.012, 0.06, 0.02).move(0.07, 0, 0), 12)).turn(90, 0, 0).move(x, -0.15, 0.28))).color('#2d2a28'),
  Handle: tube([[-0.55, 0.42, 0], [-0.5, 0.68, 0], [0.5, 0.68, 0], [0.55, 0.42, 0]], 0.035, { straight: true }).color('#2d2a28'),
  Feet: cylinder(0.06, 0.06).move(0.55, -0.49, 0).mirror('x').color('#2d2a28'),
}
