import { spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

/** THE SKILLS, put where Claude Code, Codex and Cursor look for them, and the MCP server, for those who want it. */
const FROM = fileURLToPath(new URL('../../skills', import.meta.url))
export const AGENTS = ['claude', 'codex', 'cursor'] as const
export type Agent = (typeof AGENTS)[number]
const NAMES: Readonly<Record<Agent, string>> = { claude: 'Claude Code', codex: 'Codex', cursor: 'Cursor' }
const HOME: Readonly<Record<Agent, string>> = { claude: '.claude', codex: '.codex', cursor: '.cursor' }
/** Codex and Cursor share a folder. */
const FOLDER: Readonly<Record<Agent, string>> = { claude: '.claude/skills', codex: '.agents/skills', cursor: '.agents/skills' }

export const skillNames = (): string[] => readdirSync(FROM, { withFileTypes: true }).filter((one) => one.isDirectory()).map((one) => one.name)

/** Everything the skill says, in one piece: for an agent that has the MCP server and not the skill. */
export function guide(): string {
  const folder = join(FROM, 'opensculpt')
  const more = readdirSync(join(folder, 'references')).sort().map((file) => readFileSync(join(folder, 'references', file), 'utf8'))
  return [readFileSync(join(folder, 'SKILL.md'), 'utf8').replace(/^---\n[\s\S]*?\n---\n/, ''), ...more].join('\n\n')
}

/** The agents that have been used on this computer. */
export const found = (home = homedir()): Agent[] => AGENTS.filter((agent) => existsSync(join(home, HOME[agent])))

/** In the user's own folder, or in the project at `project`. What stood there under the same names is replaced. */
export function installSkills(agents: ReadonlyArray<Agent>, { project, home = homedir() }: { project?: string; home?: string } = {}): string[] {
  const folders = new Map<string, string[]>()
  for (const agent of agents) {
    const folder = join(project ?? home, FOLDER[agent])
    folders.set(folder, [...(folders.get(folder) ?? []), NAMES[agent]])
  }
  return [...folders].map(([folder, names]) => {
    for (const skill of skillNames()) {
      rmSync(join(folder, skill), { recursive: true, force: true })
      cpSync(join(FROM, skill), join(folder, skill), { recursive: true })
    }
    return `${names.join(' and ')}: ${skillNames().map((skill) => join(folder, skill)).join(', ')}`
  })
}
export function removeSkills({ project, home = homedir() }: { project?: string; home?: string } = {}): string[] {
  const there = [...new Set(Object.values(FOLDER))].flatMap((folder) => skillNames().map((skill) => join(project ?? home, folder, skill))).filter((path) => existsSync(path))
  for (const path of there) rmSync(path, { recursive: true, force: true })
  return there
}

/** How the server is started. By the path of this very program, so it also works when it is not on the PATH of the agent. */
const COMMAND = { command: process.execPath, args: [fileURLToPath(new URL(import.meta.url.endsWith('.ts') ? 'main.ts' : 'main.js', import.meta.url)), 'mcp'] }

function codexFile(home: string): string {
  const path = join(home, '.codex', 'config.toml')
  const config = existsSync(path) ? readFileSync(path, 'utf8') : ''
  /* Our own table, up to the next one or the end; everything else in the file stays as it is. */
  const others = config.replace(/^\[mcp_servers\.opensculpt\][^\n]*\n(?:(?!\[)[^\n]*(?:\n|$))*/m, '').trimEnd()
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, `${others ? `${others}\n\n` : ''}[mcp_servers.opensculpt]\ncommand = ${JSON.stringify(COMMAND.command)}\nargs = ${JSON.stringify(COMMAND.args)}\n`)
  return `Codex: added to ${path}`
}

export function installMcp(agent: Agent, home = homedir()): string {
  if (agent === 'cursor') {
    const path = join(home, '.cursor', 'mcp.json')
    const config = existsSync(path) ? (JSON.parse(readFileSync(path, 'utf8')) as { mcpServers?: Record<string, unknown> }) : {}
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, `${JSON.stringify({ ...config, mcpServers: { ...config.mcpServers, opensculpt: COMMAND } }, null, 2)}\n`)
    return `Cursor: added to ${path}`
  }
  const own = agent === 'claude' ? ['mcp', 'add', '--scope', 'user', 'opensculpt', '--'] : ['mcp', 'add', 'opensculpt', '--']
  const all = [...own, COMMAND.command, ...COMMAND.args]
  spawnSync(agent, ['mcp', 'remove', ...(agent === 'claude' ? ['--scope', 'user'] : []), 'opensculpt'], { stdio: 'ignore' })
  const { status, error } = spawnSync(agent, all, { stdio: 'ignore' })
  /* Codex as an app has no command, and reads the same file. */
  if (agent === 'codex' && error) return codexFile(home)
  return status === 0 ? `${NAMES[agent]}: added` : `${NAMES[agent]}: could not be added by itself. Run: ${agent} ${all.map((one) => (/\s/.test(one) ? `"${one}"` : one)).join(' ')}`
}
