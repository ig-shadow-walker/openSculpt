const hoop = ([y, h], i) => {
  const a = y - h / 2, b = y + h / 2, t = 0.02
  const band = lathe([
    [R(a) - 0.015, a], [R(a) + t, a], [R(y) + t, y], [R(b) + t, b], [R(b) - 0.015, b], [R(a) - 0.015, a],
  ]).color(i % 2 ? IRON : "#4b433e")
  // the lapped end, held by two rivets
  const tilt = Math.atan((R(b) - R(a)) / h) / deg
  const turn = [38, -32, 30, -36, 34, -30][i]
  const H = 6 * deg, ks = [-1, -0.5, 0, 0.5, 1]
  const lapAt = y1 => {
    const r = R(y1) + t
    const p = (s, d) => [Math.sin(s * H) * (r + d), Math.cos(s * H) * (r + d)]
    return [...ks.map(s => p(s, 0.011)), ...[...ks].reverse().map(s => p(s, -0.012))]
  }
  const lap = loft([a + 0.004, b - 0.004].map(y1 => [y1, lapAt(y1)])).color(RUST)
  const rivet = s => dome(0.016, 0.013, { sides: 10 }).turn(90 + tilt, 0, 0)
    .move(0, y, R(y) + t + 0.007).turn(0, s * 3.2, 0).color("#6b5142")
  return join(band, join(lap, rivet(-1), rivet(1)).turn(0, turn, 0))
}
return { Hoops: join(...HOOPS.map(hoop)) }
