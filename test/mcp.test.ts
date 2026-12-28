import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { expect } from './expect.ts'
import { folder } from './helpers.ts'

type Content = { type: string; text?: string; data?: string; mimeType?: string }
type Answer = { result?: Record<string, unknown> & { content?: Content[]; isError?: boolean }; error?: { code: number; message: string } }

describe('the MCP server, as an agent speaks to it', () => {
  it('says what it has, sculpts, shows it and writes it', async () => {
    const out = folder()
    const server = spawn(process.execPath, [fileURLToPath(new URL('../src/cli/main.ts', import.meta.url)), 'mcp'], { cwd: out, stdio: ['pipe', 'pipe', 'inherit'] })
    const waiting = new Map<number, (answer: Answer) => void>()
    const strange: string[] = []
    createInterface({ input: server.stdout }).on('line', (line) => {
      try {
        const answer = JSON.parse(line) as Answer & { id: number }
        waiting.get(answer.id)?.(answer)
      } catch {
        strange.push(line)
      }
    })
    let id = 0
    const ask = (method: string, params: object = {}) =>
      new Promise<Answer>((done) => {
        waiting.set((id += 1), done)
        server.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`)
      })
    const use = async (name: string, input: object = {}) => {
      const { result } = await ask('tools/call', { name, arguments: input })
      return { text: result!.content!.find((one) => one.type === 'text')?.text ?? '', picture: result!.content!.find((one) => one.type === 'image'), failed: Boolean(result!.isError) }
    }

    expect((await ask('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } })).result).toMatchObject({ protocolVersion: '2025-06-18', serverInfo: { name: 'opensculpt' } })
    server.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n')
    const { tools } = (await ask('tools/list')).result as { tools: Array<{ name: string; description: string; inputSchema: { type: string } }> }
    expect(tools.length).toBeGreaterThan(14)
    expect(tools.every((one) => /^[a-z_]+$/.test(one.name) && one.description.length > 20 && one.inputSchema.type === 'object')).toBe(true)
    /* In front of every request of the agent. */
    expect(JSON.stringify(tools).length).toBeLessThan(16_000)

    expect(await use('state')).toMatchObject({ failed: true, text: 'No sculpt is open. Open one first, by its path: it is made when it is not there yet.' })
    expect((await use('open_project', { path: join(out, 'crate') })).text).toContain('There is nothing yet.')
    const made = await use('sculpt', { label: 'A crate', steps: [{ do: 'build', with: { name: 'Crate', code: 'return box(1, 1, 1)' } }], look: ['front'] })
    expect(made.text).toContain('Crate: size 1,1,1')
    expect(made.picture!.mimeType).toBe('image/jpeg')
    expect(Buffer.from(made.picture!.data!, 'base64').subarray(0, 2).toString('hex')).toBe('ffd8')
    const wrong = await use('sculpt', { steps: [{ make: 'box' }] })
    expect(wrong).toMatchObject({ failed: true, text: 'steps[1] needs "do".' })
    expect((await use('sculpt', { steps: [{ do: 'transform', with: { sx: 2 } }] })).text).toContain('There is no setting "sx"')
    expect((await use('find_tool', { search: 'hair strands' })).text).toContain('strands')
    expect((await use('undo')).text).toContain('Took back: A crate.')
    expect((await use('redo')).text).toContain('Crate')
    await use('export_model', { path: join(out, 'crate.glb') })
    expect(existsSync(join(out, 'crate.glb'))).toBe(true)
    /* From one sculpt to another and back, on the same engine. */
    expect((await use('open_project', { path: join(out, 'other') })).text).toContain('There is nothing yet.')
    expect((await use('open_project', { path: join(out, 'crate') })).text).toContain('Crate')

    expect((await ask('resources/read', { uri: 'opensculpt://guide' })).result).toMatchObject({ contents: { length: 1 } })
    expect((await ask('no/such')).error).toMatchObject({ code: -32601 })
    expect(await ask('ping')).toMatchObject({ result: {} })
    expect(strange).toEqual([])
    server.stdin.end()
    expect(await new Promise((done) => server.on('exit', done))).toBe(0)
  })
})
