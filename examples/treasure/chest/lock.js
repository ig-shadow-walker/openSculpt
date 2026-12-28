const shield = (grow) => [[0.19 - grow, 0.222 - grow], ...range(17).map((i) => [Math.cos(i * Math.PI / 16) * (0.19 - grow), -0.073 - Math.sin(i * Math.PI / 16) * (0.19 - grow)]), [grow - 0.19, 0.222 - grow]].toReversed()
const keyhole = [...arc(0.0265, -60, 240, 15), [-0.024, -0.05], [0.024, -0.05]].map(([x, y]) => [x, y - 0.083])
return {
  Lock: join(
    extrude(shield(0), 0.022, { bevel: 0.005 }).move(0, 0, 0.553),
    cut(extrude(shield(0.022), 0.024, { bevel: 0.006 }).move(0, 0, 0.569), extrude(keyhole, 0.03).move(0, 0, 0.58)),
    ring(1, 0.17).turn(90, 0, 0).scale(0.052, 0.066, 0.06).move(0, -0.094, 0.58),
    [-0.1215, 0.1215].map((x) => [0.163, -0.085].map((y) => rivet(0.019).move(x, y, 0.58))),
    tube([[0, 0.118, 0.575], [0, 0.116, 0.628], [0, 0.084, 0.645], [0, 0.052, 0.628], [0, 0.05, 0.575]], 0.0105)).color('#8a7034'),
}
