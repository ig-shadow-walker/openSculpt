const plank = (i) => box(W / 5 - 0.012, H, 0.07).move((i - 2) * W / 5, H / 2, 0)
const side = join(range(5).map(plank)).color(shade(1))
return {
  Base: join(side.move(0, 0, D / 2 - 0.035), side.move(0, 0, 0.035 - D / 2),
    join(range(3).map((i) => box(0.07, H, D / 3 - 0.012).move(0, H / 2, (i - 1) * D / 3).color(shade(i)))).move(W / 2 - 0.035, 0, 0).mirror('x'),
    box(W - 0.05, 0.06, D - 0.05).move(0, 0.05, 0).color('#4a2c17')),
  Lid: join(range(7).map((i) => {
      const a = 180 / 7 * (i + 0.5)
      return box(W, 0.07, Math.PI * D / 14 - 0.004).move(0, D / 2 - 0.02, 0).turn(90 - a, 0, 0).move(0, H, 0).color(shade(i))
    }), extrude(arc(D / 2 - 0.03, 0, 180, 13), 0.06).turn(0, 90, 0).move(W / 2 - 0.05, H, 0).mirror('x').color('#5d3820')),
  Bands: join([-0.58, 0.58].map((x) => [
      extrude([...arc(D / 2 + 0.05, 0, 180, 17), ...arc(D / 2 - 0.02, 180, 0, 17)], 0.12).turn(0, 90, 0).move(x, H, 0),
      box(0.12, H, 0.03).move(x, H / 2, D / 2 + 0.01), box(0.12, H, 0.03).move(x, H / 2, -D / 2 - 0.01),
      row(dome(0.022, 0.014).turn(90, 0, 0), 4, 0, 0.17, 0).move(x, H / 2, D / 2 + 0.024)]),
    box(W + 0.04, 0.09, 0.03).move(0, 0.045, D / 2 + 0.012), box(W + 0.04, 0.09, 0.03).move(0, 0.045, -D / 2 - 0.012)).color(IRON),
  Lock: join(extrude(rect(0.26, 0.3, 0.05), 0.05, { holes: [circle(0.03, 12)] }).move(0, H - 0.08, D / 2 + 0.03).color('#c79a3c'),
    box(0.1, 0.26, 0.03).move(0, H + 0.02, D / 2 + 0.06).color('#a87f2c')),
}
