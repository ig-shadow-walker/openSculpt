import { createInterface } from 'node:readline'
import { TOOLS, runTool, type Session } from '../tools.ts'
import { VERSION } from '../version.ts'

/** The versions of the protocol this speaks; the newest first. */
const SPEAKS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05']
const INSTRUCTIONS = `openSculpt is a sculpting engine without a window: you shape a 3D model with real sculpting tools and see it in pictures.
Start with open_project. \`sculpt\` does the work: many steps in one call, hard-surface parts from a script (\`build\`), soft ones with brushes. \`find_tool\` looks up the engine's tools. Check with \`compare\` (numbers) and \`look\` (a picture).
The opensculpt skill has the whole method. When it is not installed, call the prompt or read the resource "opensculpt://guide" before the first sculpt.`

type Message = { jsonrpc: '2.0'; id?: number | string | null; method?: string; params?: Record<string, unknown> }

/**
 * THE MCP SERVER, over standard input and output: a line of JSON for each message. Hand-written, because it is short, and because
 * a tool people install to run by itself should not bring a hundred packages along.
 */
export function serve(session: Session, guide: () => string, input: NodeJS.ReadableStream = process.stdin, output: NodeJS.WritableStream = process.stdout): Promise<void> {
  const send = (message: object) => output.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`)

  const methods: Record<string, (params: Record<string, unknown>) => unknown> = {
    initialize: ({ protocolVersion }) => ({
      protocolVersion: SPEAKS.includes(protocolVersion as string) ? protocolVersion : SPEAKS[0],
      capabilities: { tools: {}, prompts: {}, resources: {} },
      serverInfo: { name: 'opensculpt', title: 'openSculpt', version: VERSION },
      instructions: INSTRUCTIONS,
    }),
    ping: () => ({}),
    'tools/list': () => ({
      tools: TOOLS.map(({ name, description, schema, reads = false }) => ({ name, description, inputSchema: schema, annotations: { readOnlyHint: reads, destructiveHint: false, openWorldHint: false } })),
    }),
    'tools/call': async ({ name, arguments: input }) => {
      const { text, picture, failed } = await runTool(session, String(name), input)
      const content: object[] = text ? [{ type: 'text', text }] : []
      if (picture) content.push({ type: 'image', mimeType: 'image/jpeg', data: (await session.sculpt()).engine.jpeg(picture).toString('base64') })
      return { content, ...(failed ? { isError: true } : {}) }
    },
    'prompts/list': () => ({ prompts: [{ name: 'sculpt', title: 'Sculpt something', description: 'The method, and what to make.', arguments: [{ name: 'what', description: 'What to sculpt.', required: true }] }] }),
    'prompts/get': ({ arguments: given }) => ({ messages: [{ role: 'user', content: { type: 'text', text: `${guide()}\n\nSculpt this with openSculpt: ${(given as { what?: string } | undefined)?.what ?? ''}` } }] }),
    'resources/list': () => ({ resources: [{ uri: 'opensculpt://guide', name: 'guide', title: 'How to sculpt with openSculpt', mimeType: 'text/markdown' }] }),
    'resources/templates/list': () => ({ resourceTemplates: [] }),
    'resources/read': ({ uri }) => {
      if (uri !== 'opensculpt://guide') throw new Error(`There is no resource ${String(uri)}.`)
      return { contents: [{ uri, mimeType: 'text/markdown', text: guide() }] }
    },
  }

  const answer = async ({ id, method, params = {} }: Message) => {
    /* An answer, or a message that wants none. */
    if (id === undefined || !method) return
    const run = Object.hasOwn(methods, method) ? methods[method] : undefined
    if (!run) return send({ id, error: { code: -32601, message: `There is no method ${method}` } })
    try {
      send({ id, result: await run(params) })
    } catch (error) {
      send({ id, error: { code: -32602, message: error instanceof Error ? error.message : String(error) } })
    }
  }

  return new Promise((done) => {
    const lines = createInterface({ input, crlfDelay: Infinity })
    let last: Promise<unknown> = Promise.resolve()
    lines.on('line', (line) => {
      if (!line.trim()) return
      let message: Message | Message[]
      try {
        message = JSON.parse(line) as Message | Message[]
      } catch {
        send({ id: null, error: { code: -32700, message: 'That is not JSON' } })
        return
      }
      const all = Array.isArray(message) ? message : [message]
      /* A long sculpt must not keep a ping waiting; the tools themselves go one after the other. */
      for (const one of all) if (one.method === 'tools/call') last = last.then(() => answer(one))
      else void answer(one)
    })
    lines.on('close', () => void last.then(() => done()))
  })
}
