const step = 360 / N
const stave = i => {
  const top = 1 - random(0, 0.022), dr = random(-0.006, 0.006)
  const half = (step / 2 - 0.42) * deg
  const ys = [-1, -0.8, -0.55, -0.28, 0, 0.28, 0.55, 0.8, top]
  const sec = y => {
    const o = R(y) + dr, n = o - T, a = [-1, -0.8, 0, 0.8, 1]
    const out = a.map((k, j) => {
      const r = o - (j == 0 || j == 4 ? 0.007 : 0)
      return [Math.sin(k * half) * r, Math.cos(k * half) * r]
    })
    return [...out, [Math.sin(half) * n, Math.cos(half) * n], [-Math.sin(half) * n, Math.cos(half) * n]]
  }
  let s = loft(ys.map(y => [y, sec(y)]))
  // age: splits running in from the ends, chipped tops
  if ([1, 4, 8, 13, 17].includes(i)) {
    const L = random(0.3, 0.55), x = random(-0.035, 0.035)
    s = cut(s, extrude([[x - 0.008, 1.05], [x + 0.008, 1.05], [x + 0.012, 1 - L]], 0.5).move(0, 0, 0.62))
  }
  if ([2, 10, 18].includes(i)) {
    const L = random(0.2, 0.3), x = random(-0.03, 0.03)
    s = cut(s, extrude([[x - 0.007, -1.05], [x + 0.007, -1.05], [x - 0.01, -1 + L]], 0.5).move(0, 0, 0.62))
  }
  if ([3, 11, 19].includes(i)) s = cut(s, box(0.09, 0.08, 0.3).turn(0, 0, 28).move(0.08, 1.0, 0.58))
  // hairline splits along the grain: thin dark slivers lying on the stave
  const splits = range(3).map(() => {
    const y = random(-0.75, 0.75), L = random(0.08, 0.2), g0 = random(0.0025, 0.0045)
    const x = random(-0.6, 0.6) * half, lean = random(-0.008, 0.008)
    const at = f => {
      const r = R(y + f * L) + dr, g = g0 * (1 - Math.abs(f)) + 0.0006
      const c = x * r + f * lean, z = Math.sqrt(r * r - c * c)
      return [y + f * L, [[c - g, z + 0.0015], [c + g, z + 0.0015], [c, z - 0.012]]]
    }
    return loft([-1, -0.4, 0.3, 1].map(at), { bevel: 0 }).color("#26180f")
  })
  return join(s.color(WOODS[(i * 5 + (i % 3)) % WOODS.length]), ...splits).turn(0, i * step, 0)
}
// head: boards across, each cut to the round
const HR = R(0.9) - T + 0.015, B = 6, w = 2 * HR / B
const board = i => {
  const x0 = -HR + i * w + 0.004, x1 = x0 + w - 0.008
  const at = (x, s) => [x, s * Math.sqrt(Math.max(0.0004, HR * HR - x * x))]
  const xs = range(6).map(k => x0 + (x1 - x0) * k / 5)
  const pts = [...xs.map(x => at(x, -1)), ...[...xs].reverse().map(x => at(x, 1))]
  return extrude(pts, 0.05).turn(-90, 0, 0).move(0, 0.885 + random(-0.004, 0.004), 0)
    .color(WOODS[(i * 3 + 1) % WOODS.length])
}
const bung = cylinder(0.055, 0.06, { top: 0.062 }).move(0.17, 0.925, 0.2).color("#b08a5c")
// dark lining, seen only through the gaps
const lining = lathe([
  [0, -0.93], [R(0.93) - T + 0.012, -0.93],
  ...[-0.7, -0.35, 0, 0.35, 0.7].map(y => [R(y) - T + 0.012, y]),
  [R(0.86) - T + 0.012, 0.86], [0, 0.87],
]).color("#1d130c")
return { Wood: join(...range(N).map(stave), ...range(B).map(board), bung, lining) }
