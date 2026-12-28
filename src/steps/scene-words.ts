/**
 * WHAT THERE IS, IN WORDS AN AGENT READS. From the program's own overview, shortened: every word
 * here is read again with each request.
 */

/** 9.835e-07 is nought, and 0.60012 is 0.6: to a sculptor, and to a model that pays for each digit. */
export const tidyNumbers = (text: string): string =>
  text.replace(/-?\d+\.\d+(?:e[-+]?\d+)?/g, (number) => {
    const value = Number(number)
    return String(Math.abs(value) < 5e-4 ? 0 : Number(value.toFixed(Math.abs(value) < 0.1 ? 4 : 3)))
  })

/*
 * Between the triangles and the size there can be more ("Level 3/3", "Tube (5 points, …)"), and a part with
 * nothing in it has no size: each piece is looked for by itself, so no part is ever left out.
 */
const PART = /^\d+\. (.+): (\d+) triangles(.*)$/
const PLACE = /, size (\S+) \(w,h,d\), centre ([^,]+,[^,]+,[^,; ]+)/
/** `place`: its size and centre. `more`: what else there is to know, such as being hidden. */
export type PartLine = { name: string; triangles: number; place: string; active: boolean; more: string }

export function readOverview(text: string): { parts: PartLine[]; scene: string } {
  const parts: PartLine[] = []
  let scene = ''
  for (const line of tidyNumbers(text).split('\n')) {
    const found = PART.exec(line.trim())
    if (found) {
      const [, name = '', triangles, rest = ''] = found
      const place = PLACE.exec(rest)
      const more = rest.replace(PLACE, '')
      parts.push({
        name,
        triangles: Number(triangles),
        place: place ? `size ${place[1]}, centre ${place[2]}` : 'empty',
        active: /, active\b/.test(more),
        more: more.replace(/, active\b/, '').replace(/^, /, ''),
      })
    } else if (line.startsWith('Scene')) scene = line.replace(/^Scene \(visible\): /, '')
  }
  return { parts, scene }
}

export const count = (triangles: number) => (triangles >= 1e6 ? `${(triangles / 1e6).toFixed(1)}M` : triangles >= 1000 ? `${Math.round(triangles / 1000)}k` : String(triangles))
const total = (parts: ReadonlyArray<PartLine>) => count(parts.reduce((sum, part) => sum + part.triangles, 0))
const MOST_PARTS = 60

/** Every part, a line each. */
export function describeScene(overview: string): string {
  const { parts, scene } = readOverview(overview)
  if (!parts.length) return 'There is nothing yet.'
  const lines = parts
    .slice(0, MOST_PARTS)
    .map((part) => `${part.name}: ${part.place}, ${count(part.triangles)} triangles${part.more ? `, ${part.more}` : ''}${part.active ? ' (active)' : ''}`)
  if (parts.length > MOST_PARTS) lines.push(`and ${parts.length - MOST_PARTS} more parts`)
  return [`Parts, with size as width,height,depth:`, ...lines, `Together: ${scene}, ${total(parts)} triangles`].join('\n')
}

/**
 * SAID WHEN IT IS HEAVY. The agent reads its counts here, after each call: without this a chest came to a million triangles and
 * nothing had pointed at it.
 */
const HEAVY = 150_000
const WORTH_NAMING = 20_000
function heavyLine(parts: ReadonlyArray<PartLine>): string {
  if (parts.reduce((sum, part) => sum + part.triangles, 0) < HEAVY) return ''
  const most = parts
    .filter((part) => part.triangles >= WORTH_NAMING)
    .sort((a, b) => b.triangles - a.triangles)
    .slice(0, 5)
    .map((part) => `${part.name} ${count(part.triangles)}`)
  return `That is heavy${most.length ? `: ${most.join(', ')}` : ''}. Lighten what you made, before you colour it and before you finish.`
}

/** For the end of a result: one line. */
export function stateLine(overview: string): string {
  const { parts, scene } = readOverview(overview)
  const active = parts.find((part) => part.active)
  const names = parts.map((part) => part.name).join(', ')
  const list = names.length > 240 ? `${names.slice(0, 240)}…` : names
  return [
    !parts.length ? 'Now nothing is there.' : `Now ${parts.length} ${parts.length === 1 ? 'part' : 'parts'}: ${list}.`,
    active ? `Active: ${active.name}, ${active.place}, ${count(active.triangles)} triangles${active.more ? `, ${active.more}` : ''}.` : '',
    parts.length > 1 ? `Together: ${scene}, ${total(parts)} triangles.` : '',
    heavyLine(parts),
  ]
    .filter(Boolean)
    .join(' ')
}
