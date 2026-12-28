import type { Args, Engine } from '../engine.ts'
import type { BuildArgs, Maker } from '../make/put.ts'
import { BUILD, RETOPO, checkStep, ownName, type Catalog, type Checked, type Step } from './catalog.ts'
import { forTheAgent } from './polygon.ts'
import { stateLine, tidyNumbers } from './scene-words.ts'
import { eyeFrom, matrixFrom, placeOf } from './side-view.ts'

/**
 * STEPS, RUN ON THE MODEL. Every step is checked before the first one runs. When one fails the others are taken back, so whoever
 * asked always knows what they stand on: either all of it happened, or none of it did.
 */
export type StepsResult = {
  failed?: { step: number; do: string; why: string }
  undone?: boolean
  /** Parts whose script did not work. The other steps stand. */
  unbuilt?: string[]
  /** Only what a tool was asked to tell, and what it did not do. */
  said?: Array<{ do: string; text: string }>
  state?: string
}

/** They put something else in place of the whole scene, and nothing inside the engine brings back what was there. */
export const REPLACES: ReadonlySet<string> = new Set('new_sphere new_plane new_head new_starter_mesh new_parametric_head parametric_head_from_landmarks'.split(' '))
/** Asked for what they say, not for what they do; and what is picked, which nobody can see either. */
const TELLS = /_(list|info|check|overview|code)$|^measure$|^poly_|^edge_(select|loop)$/
/** A tool that ran and did less than it was asked: that cannot be seen on the model. */
const WORTH_SAYING = /\b(nothing|unchanged|not|only|already|but|too|could|cannot|skipped|instead|no|0 (points|vertices|faces|triangles|edges))\b|n't\b|[/\\]/i

const clean = (text: string, max: number) => ownName(tidyNumbers(text)).trim().slice(0, max)

export async function runSteps(engine: Engine, maker: Maker, catalog: Catalog, steps: ReadonlyArray<Step>): Promise<StepsResult> {
  const checks: Array<Extract<Checked, { ok: true }>> = []
  for (const [i, step] of steps.entries()) {
    const check = checkStep(catalog, step)
    const why = !check.ok ? check.why : REPLACES.has(step.do) && i > 0 ? `${step.do} can only come first in a call.` : ''
    if (!check.ok || why) return { failed: { step: i + 1, do: step.do, why }, undone: true }
    checks.push(check)
  }

  const said: NonNullable<StepsResult['said']> = []
  let failed: StepsResult['failed']
  let undone: boolean | undefined
  /* A script is long to write, so a slip in one costs that one alone, and what the steps after it wanted with its part. */
  const unbuilt = new Map<string, string>()
  let built = false
  /* The part a step without a name would be about is not there. */
  let lost = false
  let open = false
  maker.mark()
  for (const [i, step] of steps.entries()) {
    if (!open && !REPLACES.has(step.do)) open = engine.call({ op: 'begin' }).ok
    if (step.do !== BUILD.name && (step.part ? unbuilt.has(step.part) : lost)) continue
    const { why, text } = await runOne(engine, maker, step, checks[i]!)
    if (step.do === BUILD.name) {
      const name = String(step.with?.name ?? step.part ?? '') || `step ${i + 1}`
      lost = Boolean(why)
      if (why) unbuilt.set(name, why)
      else {
        unbuilt.delete(name)
        built = true
      }
    } else if (why && unbuilt.size) {
      said.push({ do: step.do, text: `not done: ${why}` })
    } else if (why) {
      failed = { step: i + 1, do: step.do, why }
      break
    } else if (step.part) lost = false
    const last = said.at(-1)
    if (text && !(last?.do === step.do && last.text === text)) said.push({ do: step.do, text })
  }
  if (open) {
    const ended = engine.call({ op: 'end', undo: Boolean(failed) })
    if (failed) undone = ended.ok && !REPLACES.has(steps[0]!.do)
  }
  if (failed) maker.back()
  const overview = overviewOf(engine)
  if (!failed) for (const [name, why] of unbuilt) said.push({ do: BUILD.name, text: `NOT BUILT: ${name}. ${why}${/[.!?]$/.test(why) ? '' : '.'} The other steps stand: send only this one again.` })
  const hanging = built && !failed ? maker.hanging(overview) : ''
  if (hanging) said.push({ do: BUILD.name, text: hanging })
  return {
    ...(failed ? { failed, undone } : {}),
    ...(unbuilt.size && !failed ? { unbuilt: [...unbuilt.keys()] } : {}),
    ...(said.length ? { said } : {}),
    state: stateLine(overview),
  }
}

/** The engine's own words on what there is; `stateLine` and `describeScene` read them. */
export const overviewOf = (engine: Engine): string => {
  const { ok, message } = engine.command('scene_overview')
  return ok ? message : ''
}

async function runOne(engine: Engine, maker: Maker, step: Step, check: Extract<Checked, { ok: true }>): Promise<{ why?: string; text?: string }> {
  let { args } = check
  if (step.do === BUILD.name) {
    try {
      return { text: await maker.build({ ...(step.part ? { name: step.part } : {}), ...args } as BuildArgs) }
    } catch (error) {
      return { why: clean(error instanceof Error ? error.message : String(error), 600) || 'It gave no reason.' }
    }
  }
  if (step.part) {
    const why = choosePart(engine, step.part)
    if (why) return { why }
  }
  if (step.do === RETOPO.name) return retopologize(engine, args)
  if (check.from || check.facing) {
    const place = placeOf(engine.command('measure').message)
    if (!place) return { why: 'The part has nothing in it.' }
    if (check.from) args = { ...args, view_proj: matrixFrom(check.from, place.size, place.centre).join(' ') }
    if (check.facing) args = { ...args, eye: eyeFrom(check.facing, place.size, place.centre).join(' ') }
  }
  const { ok, message } = engine.command(step.do, args)
  if (!ok) return { why: clean(forTheAgent(message), 900) || 'It gave no reason.' }
  if (TELLS.test(step.do)) return { text: clean(message, 4000) }
  return WORTH_SAYING.test(message) ? { text: clean(message, 240) } : {}
}

function retopologize(engine: Engine, { polygons = 8000, quads = true, all = false, keep_original = false }: Args): { why?: string; text?: string } {
  if (Number(polygons) < 100 || Number(polygons) > 200_000) return { why: '"polygons" is from 100 to 200000.' }
  const scene = engine.call({ op: 'scene' }) as unknown as { parts: Array<{ id: number }>; active: number }
  const made = engine.call({ op: 'clean', polygons: Math.round(Number(polygons)), quads: Boolean(quads), bake: true, ...(all ? {} : { part: scene.parts[scene.active]?.id }) })
  if (!made.ok) return { why: clean(made.message, 300) }
  const kept = engine.call({ op: 'keep', which: keep_original ? 'both' : 'copy' })
  if (!kept.ok) return { why: clean(kept.message, 300) }
  const after = made.after as { polygons: number; quads: number }
  return { text: `${after.polygons} polygons${quads ? `, ${Math.round((after.quads / after.polygons) * 100)}% quads` : ''}.${keep_original ? ` "${String(made.copy)}" stands beside the original.` : ''}` }
}

/** By its name, whatever its capitals. */
export function choosePart(engine: Engine, name: string): string | null {
  if (engine.command('part_select', { name }).ok) return null
  const { parts } = engine.call({ op: 'scene' }) as unknown as { parts: Array<{ name: string }> }
  const same = parts.findIndex((part) => part.name.toLowerCase() === name.toLowerCase())
  if (same >= 0 && engine.command('part_select', { index: same }).ok) return null
  return `There is no part "${name}". There are: ${parts.map((part) => part.name).join(', ')}.`
}
