import type { Sheet, Solid, Yaw } from './solid.ts'

/** WHAT THE ENGINE OPENS: the solid as a mesh in a GLB, with a colour at every corner that comes from the pictures. */

export type Mesh = { positions: Float32Array; colours: Float32Array; indices: Uint32Array }

const linear = Float32Array.from({ length: 256 }, (_, value) => (value / 255 <= 0.04045 ? value / 255 / 12.92 : ((value / 255 + 0.055) / 1.055) ** 2.4))
/** A picture has its own light and shade in it already. Lit once more, its colours would come out half as bright. */
const brighter = (value: number) => 1 - (1 - value) ** 1.8
/** Clay, where no picture shows anything. */
const PLAIN = [0.42, 0.38, 0.34] as const

const at0 = (i: number, n: number, step: number) => (i - (n - 1) / 2) * step
const signOf = (yaw: Yaw) => (yaw < 180 ? 1 : -1)
const isSide = (yaw: Yaw) => yaw === 90 || yaw === 270

/**
 * Surface nets: a corner in every cell the surface runs through, in the middle of where it does. Even, no
 * slivers, and a quad a face: what sculpting likes.
 */
export function meshOf(solid: Solid): Mesh {
  const { nx, ny, nz, step, field } = solid
  const corner = new Int32Array(field.length).fill(-1)
  const positions: number[] = []
  const [dy, dz] = [nx * nz, nx]
  const corners = [0, 1, dz, dz + 1, dy, dy + 1, dy + dz, dy + dz + 1]
  const edges = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]] as const
  for (let y = 0; y < ny - 1; y += 1)
    for (let z = 0; z < nz - 1; z += 1)
      for (let x = 0; x < nx - 1; x += 1) {
        const at = y * dy + z * dz + x
        let inside = 0
        for (const d of corners) if (field[at + d]! < 0) inside += 1
        if (!inside || inside === 8) continue
        let [px, py, pz, count] = [0, 0, 0, 0]
        for (const [a, b] of edges) {
          const [va, vb] = [field[at + corners[a]!]!, field[at + corners[b]!]!]
          if (va < 0 === vb < 0) continue
          const t = va / (va - vb)
          px += (a & 1) + ((b & 1) - (a & 1)) * t
          pz += ((a >> 1) & 1) + (((b >> 1) & 1) - ((a >> 1) & 1)) * t
          py += (a >> 2) + ((b >> 2) - (a >> 2)) * t
          count += 1
        }
        corner[at] = positions.length / 3
        positions.push(at0(x + px / count, nx, step), at0(y + py / count, ny, step), at0(z + pz / count, nz, step))
      }
  const indices: number[] = []
  /* A face across every edge of the grid the surface cuts, turned to look outwards. */
  const face = (a: number, b: number, c: number, d: number, out: boolean) => {
    const quad = [corner[a]!, corner[b]!, corner[c]!, corner[d]!] as const
    if (quad.some((one) => one < 0)) return
    if (out) indices.push(quad[0], quad[2], quad[1], quad[0], quad[3], quad[2])
    else indices.push(quad[0], quad[1], quad[2], quad[0], quad[2], quad[3])
  }
  for (let y = 1; y < ny - 1; y += 1)
    for (let z = 1; z < nz - 1; z += 1)
      for (let x = 1; x < nx - 1; x += 1) {
        const at = y * dy + z * dz + x
        const inside = field[at]! < 0
        if (inside !== field[at + 1]! < 0) face(at, at - dy, at - dy - dz, at - dz, !inside)
        if (inside !== field[at + dy]! < 0) face(at, at - dz, at - dz - 1, at - 1, !inside)
        if (inside !== field[at + dz]! < 0) face(at, at - 1, at - 1 - dy, at - dy, !inside)
      }
  const places = Float32Array.from(positions)
  return { positions: places, colours: coloursAt(places, normalsOf(places, solid), solid), indices: Uint32Array.from(indices) }
}

function normalsOf(places: Float32Array, { field, nx, ny, nz, step }: Solid): Float32Array {
  const out = new Float32Array(places.length)
  for (let i = 0; i < places.length; i += 3) {
    const [x, y, z] = [nx, ny, nz].map((n, k) => Math.max(1, Math.min(n - 2, Math.round(places[i + k]! / step + (n - 1) / 2)))) as [number, number, number]
    const at = (y * nz + z) * nx + x
    const normal = [field[at + 1]! - field[at - 1]!, field[at + nx * nz]! - field[at - nx * nz]!, field[at + nx]! - field[at - nx]!]
    const long = Math.hypot(...normal) || 1
    normal.forEach((value, k) => (out[i + k] = value / long))
  }
  return out
}

/** The colour of each place, from the sides that look at it and are not blocked. */
function coloursAt(places: Float32Array, normals: Float32Array, { sheets, nx, ny, nz, step }: Solid): Float32Array {
  const out = new Float32Array(places.length)
  const shown = sheets.filter((sheet) => sheet.picture).map((sheet) => ({ sheet, colour: coloursOf(sheet) }))
  for (let i = 0; i < places.length; i += 3) {
    const [x, y, z] = [places[i]!, places[i + 1]!, places[i + 2]!]
    let all = 0
    const sum = [0, 0, 0]
    for (const { sheet, colour: colourAt } of shown) {
      const [side, sign] = [isSide(sheet.yaw), signOf(sheet.yaw)]
      const across = (side ? z : x) / step + ((side ? nz : nx) - 1) / 2
      const up = y / step + (ny - 1) / 2
      const facing = sign * normals[i + (side ? 0 : 2)]!
      const here = sheet.surface[Math.round(up) * sheet.w + Math.round(across)]!
      const hidden = Number.isNaN(here) ? 1 : Math.max(0, here - sign * (side ? x : z))
      /* Squared twice: a side that looks straight at it is asked, not the average of all. The last bit keeps the rest from being nothing. */
      const weight = (Math.max(0, facing) ** 4 + 1e-4) * (0.05 + sheet.trust[Math.round(up) * sheet.w + Math.round(across)]!) * Math.exp(-((hidden / 0.08) ** 2)) + 1e-9
      const colour = colourAt(across, up)
      if (!colour) continue
      all += weight
      for (let k = 0; k < 3; k += 1) sum[k]! += weight * colour[k]!
    }
    for (let k = 0; k < 3; k += 1) out[i + k] = all ? brighter(sum[k]! / all) : PLAIN[k]!
  }
  return out
}

type Colours = (across: number, up: number) => [number, number, number] | null

/**
 * A side's colours by place on the grid. Where its picture has none of the thing (its very outline, a gap too small
 * to have been cut out, through which the background shows) it is the nearest there is.
 */
function coloursOf({ picture }: Sheet): Colours {
  if (!picture) return () => null
  const { mask, pixels } = picture.seen
  const { width, height, data } = mask
  const clean = data.slice()
  const spoil = (x: number, y: number) => {
    for (let v = Math.max(0, y - 2); v <= Math.min(height - 1, y + 2); v += 1) for (let u = Math.max(0, x - 2); u <= Math.min(width - 1, x + 2); u += 1) clean[v * width + u] = 0
  }
  for (let y = 0; y < height; y += 1)
    for (let x = 0; x < width; x += 1) {
      const at = y * width + x
      /* The first pixel is background: `cutOut` left what is just like it in the mask only where it is a speck. */
      if (!data[at] || Math.max(...[0, 1, 2].map((k) => Math.abs(pixels[at * 4 + k]! - pixels[k]!))) < 9) spoil(x, y)
    }
  const around = (from: Uint8Array, x: number, y: number): [number, number, number] | null => {
    for (let ring = 0; ring < 9; ring += 1) {
      let [r, g, b, count] = [0, 0, 0, 0]
      for (let j = -ring; j <= ring; j += 1)
        for (let i = -ring; i <= ring; i += Math.abs(j) === ring ? 1 : Math.max(1, ring * 2)) {
          const [u, v] = [x + i, y + j]
          const at = v * width + u
          if (u < 0 || v < 0 || u >= width || v >= height || !from[at]) continue
          r += linear[pixels[at * 4]!]!
          g += linear[pixels[at * 4 + 1]!]!
          b += linear[pixels[at * 4 + 2]!]!
          count += 1
        }
      if (count) return [r / count, g / count, b / count]
    }
    return null
  }
  return (across, up) => {
    const [x, y] = picture.at(across, up).map(Math.round) as [number, number]
    return around(clean, x, y) ?? around(data, x, y)
  }
}

/** The mesh as a file. */
export function glbOf({ positions, colours, indices }: Mesh): Uint8Array<ArrayBuffer> {
  const [low, high] = [[Infinity, Infinity, Infinity], [-Infinity, -Infinity, -Infinity]]
  positions.forEach((value, at) => {
    low[at % 3] = Math.min(low[at % 3]!, value)
    high[at % 3] = Math.max(high[at % 3]!, value)
  })
  const count = positions.length / 3
  const json = new TextEncoder().encode(
    JSON.stringify({
      asset: { version: '2.0' },
      scene: 0,
      scenes: [{ nodes: [0] }],
      nodes: [{ mesh: 0 }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0, COLOR_0: 1 }, indices: 2 }] }],
      accessors: [
        { bufferView: 0, componentType: 5126, count, type: 'VEC3', min: low, max: high },
        { bufferView: 1, componentType: 5126, count, type: 'VEC3' },
        { bufferView: 2, componentType: 5125, count: indices.length, type: 'SCALAR' },
      ],
      bufferViews: [
        { buffer: 0, byteOffset: 0, byteLength: positions.byteLength, target: 34962 },
        { buffer: 0, byteOffset: positions.byteLength, byteLength: colours.byteLength, target: 34962 },
        { buffer: 0, byteOffset: positions.byteLength + colours.byteLength, byteLength: indices.byteLength, target: 34963 },
      ],
      buffers: [{ byteLength: positions.byteLength + colours.byteLength + indices.byteLength }],
    }),
  )
  const words = Math.ceil(json.length / 4) * 4
  const body = positions.byteLength + colours.byteLength + indices.byteLength
  const file = new Uint8Array(28 + words + body)
  const view = new DataView(file.buffer)
  ;[0x46546c67, 2, file.length, words, 0x4e4f534a].forEach((value, i) => view.setUint32(i * 4, value, true))
  file.fill(0x20, 20, 20 + words)
  file.set(json, 20)
  view.setUint32(20 + words, body, true)
  view.setUint32(24 + words, 0x004e4942, true)
  let at = 28 + words
  for (const part of [positions, colours, indices]) {
    file.set(new Uint8Array(part.buffer, part.byteOffset, part.byteLength), at)
    at += part.byteLength
  }
  return file
}
