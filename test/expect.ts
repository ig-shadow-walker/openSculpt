import assert from 'node:assert/strict'

/** As much of `expect` as the tests here use, on Node's own assert: nothing to install. */
type Matchers = {
  toBe(value: unknown): void
  toEqual(value: unknown): void
  toMatchObject(value: object): void
  toHaveLength(value: number): void
  toBeNull(): void
  toBeCloseTo(value: number, digits?: number): void
  toBeGreaterThan(value: number): void
  toBeGreaterThanOrEqual(value: number): void
  toBeLessThan(value: number): void
  toBeLessThanOrEqual(value: number): void
  toContain(value: unknown): void
  toMatch(value: RegExp): void
  toThrow(words?: string | RegExp): void
}

export function expect(got: unknown, about = ''): Matchers & { not: Matchers } {
  const matchers = (not: boolean): Matchers => {
    const say = (is: boolean, what: string) => assert.ok(is !== not, `${about ? `${about}: ` : ''}expected ${short(got)} ${not ? 'not ' : ''}${what}`)
    const number = Number(got)
    return {
      toBe: (value) => say(Object.is(got, value), `to be ${short(value)}`),
      toEqual: (value) => (not ? assert.notDeepEqual(got, value) : assert.deepEqual(got, value)),
      toMatchObject: (value) => say(holds(got, value), `to match ${short(value)}`),
      toHaveLength: (value) => say((got as { length: number }).length === value, `to have length ${value}`),
      toBeNull: () => say(got === null, 'to be null'),
      toBeCloseTo: (value, digits = 2) => say(Math.abs(number - value) < 10 ** -digits / 2, `to be close to ${value}`),
      toBeGreaterThan: (value) => say(number > value, `to be more than ${value}`),
      toBeGreaterThanOrEqual: (value) => say(number >= value, `to be at least ${value}`),
      toBeLessThan: (value) => say(number < value, `to be less than ${value}`),
      toBeLessThanOrEqual: (value) => say(number <= value, `to be at most ${value}`),
      toContain: (value) => say((got as string | unknown[]).includes(value as never), `to contain ${short(value)}`),
      toMatch: (value) => say(value.test(String(got)), `to match ${value}`),
      toThrow: (words) => {
        let thrown: string | undefined
        try {
          ;(got as () => unknown)()
        } catch (error) {
          thrown = (error as Error).message
        }
        say(thrown !== undefined && (words === undefined || (typeof words === 'string' ? thrown.includes(words) : words.test(thrown))), `to throw ${words ?? ''}, and it threw ${short(thrown)}`)
      },
    }
  }
  return { ...matchers(false), not: matchers(true) }
}

const short = (value: unknown) => (typeof value === 'function' ? 'the function' : (JSON.stringify(value) ?? 'nothing').slice(0, 600))
const holds = (got: unknown, wanted: unknown): boolean =>
  wanted && typeof wanted === 'object' ? Boolean(got) && Object.entries(wanted).every(([key, value]) => holds((got as Record<string, unknown>)[key], value)) : Object.is(got, wanted)
