/** PARTS MERGED INTO THE FEW THAT MAKE SENSE: which belong together is said by name, such as the lid with everything on it, or all that is iron. */
export type Group = { name: string; parts: ReadonlyArray<string> }
type Parts = ReadonlyArray<{ id: number; name: string }>

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()
const partOf = (parts: Parts, name: string) => parts.find((part) => part.name === name) ?? parts.find((part) => same(part.name, name))

/** The groups as the engine takes them, or what is wrong with them. */
export function groupsOf(groups: ReadonlyArray<Group>, parts: Parts): Array<{ name: string; parts: number[] }> | string {
  const unknown: string[] = []
  const found = groups.map((group) => ({
    name: group.name,
    parts: group.parts.flatMap((name) => {
      const part = partOf(parts, name)
      if (!part) unknown.push(name)
      return part?.id ?? []
    }),
  }))
  if (!unknown.length) return found
  return `There is no part called ${unknown.map((name) => `"${name}"`).join(', ')}. The parts are: ${parts.map((part) => part.name).join(', ')}.`
}

/** Parts nothing was said about. */
export function leftOver(groups: ReadonlyArray<Group>, parts: Parts): string[] {
  const named = new Set(groups.flatMap((group) => group.parts.map((name) => name.trim().toLowerCase())))
  return parts.filter((part) => !named.has(part.name.trim().toLowerCase())).map((part) => part.name)
}
