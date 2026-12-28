import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { describe, it } from 'node:test'
import { Engine } from '../src/engine.ts'
import { catalogFrom, checkStep, describeTools, search } from '../src/steps/catalog.ts'
import { describeScene, stateLine } from '../src/steps/scene-words.ts'
import { TOOLS, checkInput } from '../src/tools.ts'
import { expect } from './expect.ts'

const catalog = catalogFrom(await Engine.open())
const skill = (file: string) => readFileSync(new URL(`../skills/opensculpt/${file}`, import.meta.url), 'utf8')

describe('the engine’s tools', () => {
  it('are there with what the skill says of them: every name, and every setting beside it', () => {
    /* `name` setting! setting(values) setting=value, up to a colon, a comma or the next tool. */
    const said = [...`${skill('references/tools.md')}\n${skill('references/finish.md')}`.matchAll(/`([a-z]+(?:_[a-z]+)*)`((?: [a-z_0-9]+(?:!|=[\w.#]+)?(?:\([^)]*\))?)*)/g)]
    const known = said.filter(([, name]) => catalog.has(name!))
    expect(new Set(known.map(([, name]) => name)).size).toBeGreaterThan(50)
    const wrong: string[] = []
    for (const [, name, rest] of known) {
      const { settings, operations } = catalog.get(name!)!
      const all = new Set([...settings.map((one) => one.name), ...[...(operations?.values() ?? [])].flatMap((one) => one.settings.map((each) => each.name))])
      /* A word that is no setting begins the sentence about it; one with a mark, values or brackets has to be a setting. */
      for (const [, setting, mark] of rest!.matchAll(/ ([a-z_0-9]+)(!|=|\()?(?:[^ (]*(?:\([^)]*\))?|[^)]*\))/g)) {
        if (all.has(setting!)) continue
        if (!mark) break
        wrong.push(`${name} ${setting}`)
      }
    }
    expect(wrong).toEqual([])
    for (const [, name] of said) if (/_/.test(name!) && !catalog.has(name!) && !TOOLS.some((one) => one.name === name)) wrong.push(name!)
    expect(wrong).toEqual([])
  })
  it('are found by what people call them', () => {
    for (const [words, name] of [['hair strands', 'tube_new'], ['make it lighter', 'decimate'], ['cut a hole', 'boolean_parts'], ['mirror', 'mirror_and_weld'], ['low poly', 'retopologize']] as const) {
      expect(search(catalog, words).slice(0, 10), words).toContain(name)
    }
    expect(describeTools(catalog, { names: ['decimate'] })).toContain('- tolerance')
    expect(describeTools(catalog, { names: ['decimat'] })).toContain('decimate')
  })
  it('take only settings they have, so nobody believes they were followed when they were not', () => {
    const why = (step: Parameters<typeof checkStep>[1]) => {
      const check = checkStep(catalog, step)
      return check.ok ? '' : check.why
    }
    expect(why({ do: 'transform', with: { move: '0,1,0' } })).toContain('There is no setting "move"')
    expect(why({ do: 'subdivide', with: { levels: 'two' } })).toContain('levels')
    expect(why({ do: 'tube_new' })).toContain('points')
    expect(why({ do: 'transform', with: { translate: [0, 1, 0] } })).toBe('')
  })
  it('do not speak of the program they come from as if it were this one', () => {
    const all = [...catalog.values()].map((one) => describeTools(catalog, { names: [one.name] })).join('\n')
    expect(all).not.toContain('SculptForge')
  })
})

it('the built engine has no folder of whoever built it inside', () => {
  for (const file of ['sculpt-engine.wasm', 'sculpt-engine.mjs', 'empty.sfproj']) expect(readFileSync(new URL(`../wasm/${file}`, import.meta.url)).includes(homedir()), file).toBe(false)
})

describe('what the tools here take', () => {
  const sculpt = TOOLS.find((one) => one.name === 'sculpt')!.schema
  it('is checked, and what is wrong is said with its place', () => {
    expect(checkInput(sculpt, { steps: [{ do: 'x', with: { any: [1, 2] } }] })).toBeNull()
    expect(checkInput(sculpt, {})).toBe('It needs "steps".')
    expect(checkInput(sculpt, { steps: [] })).toContain('steps takes 1 to 60')
    expect(checkInput(sculpt, { steps: [{ do: 'x', settings: {} }] })).toBe('steps[1] has no "settings". It takes: do, part, with.')
    expect(checkInput(sculpt, { steps: [{ do: 'x' }], look: ['up'] })).toContain('look[1] is one of')
    expect(checkInput(sculpt, { steps: [{ do: 'x' }], compare: { picture: 1.5 } })).toBe('compare.picture must be a whole number.')
    expect(checkInput(sculpt, 'steps')).toBe('The input must be an object.')
  })
})

describe('how heavy it is', () => {
  const overview = (...parts: Array<[name: string, triangles: number]>) =>
    [`${parts.length} Parts:`, ...parts.map(([name, triangles], at) => `${at}. ${name}: ${triangles} triangles, size 1,1,1 (w,h,d), centre 0,0,0${at === 0 ? ', active' : ''}`), 'Scene (visible): size 2,2,2'].join('\n')
  it('is said after a call, the heaviest parts first, and only when it matters', () => {
    expect(stateLine(overview(['Lid', 160_000], ['Body bands', 206_976], ['Knob', 1_280]))).toContain('That is heavy: Body bands 207k, Lid 160k.')
    expect(stateLine(overview(['Lid', 1_400], ['Body', 60_000]))).not.toContain('heavy')
    expect(describeScene(overview(['Scan', 900_000]))).not.toContain('heavy')
  })
})
