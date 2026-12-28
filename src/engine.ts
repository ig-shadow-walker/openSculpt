import { fileURLToPath } from 'node:url'
import type { Picture } from './picture.ts'

/**
 * THE ENGINE: the C++ sculpting core as one WebAssembly module (`wasm/`, built from `engine/`). A request goes in as JSON and
 * an answer comes out; everything is done when it answers. What there is to ask is in `docs/engine.md`.
 */
export type Reply = { ok: boolean; message: string; [key: string]: unknown }
export type Args = Record<string, string | number | boolean>

type Module = {
  HEAPU8: Uint8Array
  UTF8ToString(at: number): string
  stringToNewUTF8(text: string): number
  _sculpt_call(text: number): number
  _malloc(size: number): number
  _free(at: number): void
}

const WASM = new URL('../wasm/', import.meta.url)

export class Engine {
  private module: Module
  private constructor(module: Module) {
    this.module = module
  }

  /** Each one is a scene of its own. */
  static async open(): Promise<Engine> {
    const { default: make } = (await import(new URL('sculpt-engine.mjs', WASM).href)) as { default: () => Promise<Module> }
    const engine = new Engine(await make())
    engine.call({ op: 'start', assets: fileURLToPath(new URL('assets', WASM)) })
    return engine
  }

  call(request: Record<string, unknown>): Reply {
    const { module } = this
    const asked = module.stringToNewUTF8(JSON.stringify(request))
    const told = module._sculpt_call(asked)
    const text = module.UTF8ToString(told)
    module._free(asked)
    module._free(told)
    return JSON.parse(text) as Reply
  }

  /** One of the program's own commands. */
  command(name: string, args: Record<string, unknown> = {}): Reply {
    return this.call({ op: 'command', name, args })
  }

  /** A picture file, no larger than `size` when that is given. It throws when it cannot be read. */
  read(path: string, size = 0): Picture {
    const reply = this.call({ op: 'picture', path, size })
    if (!reply.ok) throw new Error(reply.message || 'The picture could not be read.')
    return this.pixels(reply)
  }

  /** The pixels an answer of `view` or `picture` points at. */
  pixels(reply: Reply): Picture {
    const [width, height, at] = [Number(reply.width), Number(reply.height), Number(reply.pixels)]
    const out = new Uint8ClampedArray(width * height * 4)
    out.set(this.module.HEAPU8.subarray(at, at + out.length))
    return { width, height, data: out }
  }

  /** To a .png or .jpg file. */
  write(picture: Picture, path: string, quality = 90): void {
    const reply = this.hand(picture, { path, quality })
    if (!reply.ok) throw new Error(`${path} could not be written. ${reply.message}`)
  }

  /** As a JPEG, for an answer that carries it along. */
  jpeg(picture: Picture, quality = 82): Buffer {
    const reply = this.hand(picture, { quality })
    if (!reply.ok) throw new Error(reply.message)
    const at = Number(reply.bytes)
    return Buffer.from(this.module.HEAPU8.slice(at, at + Number(reply.size)).buffer as ArrayBuffer)
  }

  private hand({ width, height, data }: Picture, rest: Record<string, unknown>): Reply {
    const at = this.module._malloc(data.length)
    try {
      this.module.HEAPU8.set(data, at)
      return this.call({ op: 'write', pixels: at, width, height, ...rest })
    } finally {
      this.module._free(at)
    }
  }
}
