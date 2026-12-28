import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { installMcp, installSkills, removeSkills } from '../src/cli/skills.ts'
import { expect } from './expect.ts'
import { folder } from './helpers.ts'

const MAIN = fileURLToPath(new URL('../src/cli/main.ts', import.meta.url))
const EXAMPLE = fileURLToPath(new URL('../examples/chest/', import.meta.url))

describe('the command line', () => {
  const cwd = folder()
  const run = (...args: string[]) =>
    new Promise<{ code: number; out: string; error: string }>((done) => {
      const child = execFile(process.execPath, [MAIN, ...args], { cwd }, (_, out, error) => done({ code: child.exitCode ?? -1, out, error }))
      child.stdin?.end()
    })
  it('makes a chest, one command after the other', async () => {
    expect((await run('state')).error).toContain('No sculpt is open')
    expect((await run('new', 'chest')).code).toBe(0)
    const built = await run('build', 'Chest', join(EXAMPLE, 'parts.js'), '--shared', join(EXAMPLE, 'sizes.js'), '--look', 'front,three_quarter', '-o', 'look.jpg')
    expect(built.out).toMatch(/Now 4 parts: Base, Lid, Bands, Lock/)
    expect(existsSync(join(cwd, 'look.jpg'))).toBe(true)
    expect((await run('do', 'transform', '--part', 'Lid', 'rotate=-30,0,0', 'pivot=0,0.7,-0.5')).code).toBe(0)
    expect((await run('merge', 'Body=Base,Bands,Lock')).out).toContain('Body')
    writeFileSync(join(cwd, 'steps.json'), JSON.stringify([{ do: 'part_rename', part: 'Body', with: { to: 'Box' } }]))
    expect((await run('run', 'steps.json', '--label', 'A better name')).out).toContain('Box')
    expect((await run('undo', '2')).out).toContain('Took back: A better name, Merged into Body')
    const { ok, text } = JSON.parse((await run('state', '--json')).out)
    expect([ok, text.includes('(now)')]).toEqual([true, true])
    expect((await run('export', 'out/chest.glb')).code).toBe(0)
    expect((await run('picture', 'look.jpg')).out).toContain('Picture 1')
    expect((await run('compare', '1', '--yaw', '-90')).code).toBe(0)
  })
  it('says what is wrong, and that it failed', async () => {
    for (const [args, words] of [
      [['bogus'], 'no command "bogus"'],
      [['do'], 'which tool'],
      [['do', 'transform', 'big'], 'write name=value'],
      [['look', 'sideways'], 'is one of: front'],
      [['compare', 'x'], 'must be a number'],
      [['run', '[{]'], 'not JSON'],
      [['export', 'chest.blend'], 'It writes glb'],
      [['state', '--colour'], "Unknown option '--colour'"],
      [['state', '-p'], 'opensculpt --help'],
    ] as const) {
      const { code, error } = await run(...args)
      expect(error, args.join(' ')).toContain(words)
      expect(error.trim().split('\n'), args.join(' ')).toHaveLength(1)
      expect(code).toBe(1)
    }
  })
  it('has help, a guide and a version', async () => {
    expect((await run()).out).toContain('opensculpt new chest')
    expect((await run('guide')).out).toMatch(/How to work[\s\S]*parts from a script[\s\S]*Merge/)
    expect((await run('--version')).out.trim()).toMatch(/^\d+\.\d+\.\d+$/)
  })
})

describe('setting up an agent', () => {
  it('puts the skill where each looks for it, and takes it away again', () => {
    const home = folder()
    expect(installSkills(['claude', 'codex', 'cursor'], { home })).toHaveLength(2)
    for (const path of ['.claude/skills/opensculpt', '.agents/skills/opensculpt']) {
      const text = readFileSync(join(home, path, 'SKILL.md'), 'utf8')
      expect(text).toMatch(/^---\nname: opensculpt\ndescription: .{100,1024}\n/)
      for (const [, file] of text.matchAll(/`(references\/[a-z]+\.md)`/g)) expect(existsSync(join(home, path, file!)), file).toBe(true)
    }
    expect(removeSkills({ home })).toHaveLength(2)
  })
  it('adds the server to Codex beside those that are there, once, also without its command', () => {
    const home = folder()
    const path = join(home, '.codex', 'config.toml')
    mkdirSync(join(home, '.codex'))
    writeFileSync(path, 'model = "x"\n\n[mcp_servers.opensculpt]\ncommand = "old"\nargs = []\n\n[mcp_servers.other]\ncommand = "y"\n')
    const PATH = process.env.PATH
    process.env.PATH = ''
    try {
      installMcp('codex', home)
      installMcp('codex', home)
    } finally {
      process.env.PATH = PATH
    }
    const config = readFileSync(path, 'utf8')
    expect(config.match(/\[mcp_servers\.opensculpt\]/g)).toHaveLength(1)
    expect(config).not.toContain('"old"')
    expect(config).toMatch(/^model = "x"\n\n\[mcp_servers\.other\]\ncommand = "y"\n\n\[mcp_servers\.opensculpt\]\ncommand = "[^"]*node[^"]*"\nargs = \["[^"]+main\.ts","mcp"\]\n$/)
  })
  it('adds the server to Cursor beside those that are there', () => {
    const home = folder()
    mkdirSync(join(home, '.cursor'))
    writeFileSync(join(home, '.cursor', 'mcp.json'), '{"mcpServers":{"other":{"command":"x"}},"more":1}')
    installMcp('cursor', home)
    expect(JSON.parse(readFileSync(join(home, '.cursor', 'mcp.json'), 'utf8'))).toMatchObject({ more: 1, mcpServers: { other: { command: 'x' }, opensculpt: { command: process.execPath } } })
  })
})
