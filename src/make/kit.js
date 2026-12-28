/*
 * WHAT A BUILD SCRIPT IS WRITTEN WITH. This file is read as TEXT and only ever runs in the sandbox (`sandbox.ts`), so it
 * imports nothing and is one function: the code in, a recipe out. It makes no geometry. Every call here only writes down
 * what was asked, as plain data, and `recipe.ts` checks that data before `shapes.ts` makes a mesh of it on our side.
 *
 * The names and what they take are in `skills/opensculpt/references/build.md`: change both together.
 */
(code, shared) => {
  'use strict'
  const list = (value) => (Array.isArray(value) ? value : [value])
  const three = (x, y, z) => (Array.isArray(x) ? x : [x ?? 0, y ?? 0, z ?? 0])

  class Shape {
    constructor(node) {
      this.node = node
    }
    with(...ops) {
      return new Shape({ is: 'group', of: [this.node], ops })
    }
    move(x, y, z) {
      return this.with(['move', ...three(x, y, z)])
    }
    turn(x, y, z) {
      return this.with(['turn', ...three(x, y, z)])
    }
    scale(x, y, z) {
      return this.with(['scale', ...(Array.isArray(x) ? x : [x, y ?? x, z ?? x])])
    }
    /** Itself and its mirror image. */
    mirror(axis = 'x') {
      return this.with(['mirror', axis])
    }
    color(color) {
      return new Shape({ is: 'group', of: [this.node], ops: [], color })
    }
  }
  const nodes = (called, shapes) =>
    shapes.flat(Infinity).map((one) => {
      if (one instanceof Shape) return one.node
      throw new Error(`${called} takes shapes, and one of them is ${one === null ? 'null' : typeof one}`)
    })
  const shape = (is, node) => new Shape({ is, ...node })

  /* Lists of points, for outlines and paths: numbers only, so they are worked out here. */
  const TURN = Math.PI * 2
  const range = (n) => Array.from({ length: Math.max(0, Math.round(n)) }, (_, i) => i)
  const circle = (r, n = 32) => range(n).map((i) => [r * Math.cos((i / n) * TURN), r * Math.sin((i / n) * TURN)])
  const ellipse = (rx, ry, n = 32) => circle(1, n).map(([x, y]) => [x * rx, y * ry])
  /** A corner up. */
  const polygon = (n, r) => range(n).map((i) => [r * Math.cos((i / n + 0.25) * TURN), r * Math.sin((i / n + 0.25) * TURN)])
  const star = (n, R, r) => range(n * 2).map((i) => [(i % 2 ? r : R) * Math.cos((i / n / 2 + 0.25) * TURN), (i % 2 ? r : R) * Math.sin((i / n / 2 + 0.25) * TURN)])
  const gear = (teeth, r, depth = r * 0.2) =>
    range(teeth).flatMap((i) => [[0, r - depth], [0.16, r], [0.44, r], [0.6, r - depth]].map(([part, far]) => [far * Math.cos(((i + part) / teeth) * TURN), far * Math.sin(((i + part) / teeth) * TURN)]))
  /** Degrees, 0 to the right, going round to the left. */
  const arc = (r, from, to, n = Math.max(3, Math.ceil(Math.abs(to - from) / 15) + 1), x = 0, y = 0) =>
    range(n).map((i) => [x + r * Math.cos(((from + ((to - from) * i) / (n - 1)) / 360) * TURN), y + r * Math.sin(((from + ((to - from) * i) / (n - 1)) / 360) * TURN)])
  const rect = (w, h, r = 0) => {
    const [x, y] = [w / 2, h / 2]
    const round = Math.min(r, Math.min(x, y) * 0.98)
    if (!(round > 0)) return [[-x, -y], [x, -y], [x, y], [-x, y]]
    const n = round > 0.1 ? 6 : 4
    return [...arc(round, -90, 0, n, x - round, round - y), ...arc(round, 0, 90, n, x - round, y - round), ...arc(round, 90, 180, n, round - x, y - round), ...arc(round, 180, 270, n, round - x, round - y)]
  }
  /** A smooth line through points, flat or in space (centripetal Catmull-Rom, so it never loops or overshoots). */
  const curve = (points, n = (points.length - 1) * 6 + 1, closed = false) => {
    const many = points.length
    const at = (i) => (closed ? points[((i % many) + many) % many] : i < 0 ? points[0].map((v, k) => 2 * v - points[1][k]) : i >= many ? points[many - 1].map((v, k) => 2 * v - points[many - 2][k]) : points[i])
    const spans = closed ? many : many - 1
    return range(n).map((step) => {
      const t = (step / (closed ? n : n - 1)) * spans
      const span = Math.min(spans - 1, Math.floor(t))
      const four = [at(span - 1), at(span), at(span + 1), at(span + 2)]
      const knots = [0]
      for (let i = 1; i < 4; i += 1) knots.push(knots[i - 1] + Math.max(1e-6, Math.sqrt(Math.hypot(...four[i].map((v, k) => v - four[i - 1][k])))))
      const u = knots[1] + (t - span) * (knots[2] - knots[1])
      const mix = (a, b, from, to) => a.map((v, k) => (v * (to - u) + b[k] * (u - from)) / (to - from))
      const one = [0, 1, 2].map((i) => mix(four[i], four[i + 1], knots[i], knots[i + 1]))
      const two = [0, 1].map((i) => mix(one[i], one[i + 1], knots[i], knots[i + 2]))
      return mix(two[0], two[1], knots[1], knots[2])
    })
  }
  /** Half an outline and its other half: from the points right of the middle line, bottom to top. */
  const mirrored = (points) => [...points, ...[...points].reverse().filter(([x]) => Math.abs(x) > 1e-9).map(([x, y]) => [-x, y])]

  /** The same numbers each time it is built, or a part would change whenever something else about it does. */
  let seed = 7
  const random = (from = 0, to = 1) => {
    seed = (seed * 16807) % 2147483647
    return from + ((seed - 1) / 2147483646) * (to - from)
  }
  Math.random = random

  const kit = {
    box: (w, h, d, o) => shape('box', { size: [w, h, d], ...o }),
    cylinder: (r, h, { top = r, ...o } = {}) => shape('cylinder', { r, h, top, ...o }),
    cone: (r, h, o) => shape('cylinder', { r, h, top: 0, ...o }),
    sphere: (r, o) => shape('sphere', { r: list(r).length === 3 ? r : [r, r, r], ...o }),
    dome: (r, h = r, o) => shape('dome', { r, h, ...o }),
    capsule: (r, h, o) => shape('capsule', { r, h, ...o }),
    ring: (R, r, o) => shape('ring', { R, r, ...o }),
    lathe: (profile, o) => shape('lathe', { profile, ...o }),
    extrude: (outline, depth, o) => shape('extrude', { outline, depth, ...o }),
    loft: (sections, o) => shape('loft', { sections, ...o }),
    tube: (points, radius, o) => shape('tube', { points, radius, ...o }),
    sweep: (points, outline, o) => shape('sweep', { points, outline, ...o }),
    join: (...shapes) => shape('group', { of: nodes('join', shapes), ops: [] }),
    cut: (from, ...tools) => shape('cut', { of: nodes('cut', [from]), by: nodes('cut', tools) }),
    around: (one, n, from = 0, to = 360) =>
      shape('group', { of: nodes('around', [one]), ops: [['copies', range(n).map((i) => [['turn', 0, from + ((to - from) * i) / (Math.abs(to - from) === 360 ? n : Math.max(1, n - 1)), 0]])]] }),
    row: (one, n, x, y, z) => shape('group', { of: nodes('row', [one]), ops: [['copies', range(n).map((i) => [['move', ...three(x, y, z).map((step) => step * (i - (n - 1) / 2))]])]] }),
    range, circle, ellipse, polygon, star, gear, arc, rect, curve, mirrored, random,
  }

  const run = (body) => new Function(...Object.keys(kit), `'use strict'; {\n${shared}\n{\n${body}\n}}`)(...Object.values(kit))
  let made
  try {
    /* A lone expression is what it means. */
    made = /\breturn\b/.test(code) ? run(code) : run(`return (${code.trim().replace(/;$/, '')}\n)`)
  } catch (error) {
    if (error instanceof SyntaxError && !/\breturn\b/.test(code)) throw new Error('The script must end with "return" and a shape, or shapes by name: return { Lid: …, Base: … }')
    /* Where in the script: the wrapper is three lines, then come the shared ones, and "{". */
    const line = Number(/(?:<anonymous>|Function):(\d+)/.exec(String(error?.stack ?? ''))?.[1] ?? 0) - 3
    const before = shared.split('\n').length + 1
    const where = error instanceof SyntaxError || line < 1 ? '' : line < before ? ` (line ${line} of shared)` : ` (line ${line - before})`
    throw new Error(`${error?.message ?? error}${where}`)
  }
  const isShape = (one) => one instanceof Shape || (Array.isArray(one) && one.length > 0 && one.flat(Infinity).every((each) => each instanceof Shape))
  const nodeOf = (one) => (one instanceof Shape ? one.node : { is: 'group', of: nodes('return', one), ops: [] })
  if (isShape(made)) return JSON.stringify({ '': nodeOf(made) })
  if (made && typeof made === 'object' && Object.keys(made).length && Object.values(made).every(isShape))
    return JSON.stringify(Object.fromEntries(Object.entries(made).map(([name, one]) => [name, nodeOf(one)])))
  throw new Error('The code must return a shape, or several by name: return { Lid: …, Base: … }')
}
