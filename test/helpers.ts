import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after } from 'node:test'

/** A folder of its own for a test file, gone when it is through. */
export function folder(): string {
  const path = mkdtempSync(join(tmpdir(), 'opensculpt-test-'))
  after(() => rmSync(path, { recursive: true, force: true }))
  return path
}
export const example = (name: string, file: string) => readFileSync(new URL(`../examples/${name}/${file}`, import.meta.url), 'utf8')
export const buildOf = (name: string) => ({ do: 'build', with: { name, code: example(name, 'parts.js'), ...(name === 'chest' ? { shared: example(name, 'sizes.js') } : {}) } })

/** The parts of a GLB, with what is needed to judge them. */
export function glb(path: string) {
  const file = readFileSync(path)
  const json = JSON.parse(file.subarray(20, 20 + file.readUInt32LE(12)).toString()) as {
    nodes: Array<{ name?: string; mesh?: number }>
    meshes: Array<{ primitives: Array<{ attributes: Record<string, number>; indices: number; material?: number }> }>
    accessors: Array<{ count: number }>
    images?: unknown[]
  }
  const triangles = json.meshes.flatMap((mesh) => mesh.primitives).reduce((sum, one) => sum + json.accessors[one.indices]!.count / 3, 0)
  return { names: json.nodes.filter((node) => node.mesh !== undefined).map((node) => node.name), triangles, pictures: json.images?.length ?? 0, attributes: Object.keys(json.meshes[0]!.primitives[0]!.attributes) }
}
