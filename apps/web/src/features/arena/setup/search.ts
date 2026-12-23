/**
 * The arena route's query, as the router reads and writes it. This module imports no code: the
 * route's `validateSearch` lives in the app's entry chunk, and the roster, the assembler, and the
 * share codec belong in the arena's own chunk (`url.ts` reads the query into a setup there).
 */
import type { WeightClassSlug } from '@asmbots/protocol'

/** The arena route's query: `?b=roster:dwarf,roster:paper&seed=42&rounds=3&w=lightweight`. */
export interface ArenaSearch {
  /** The bots, as refs joined by commas: `roster:<slug>`, `local:<id>`. */
  readonly b?: string | undefined
  /** A fixed seed; none means a random seed each battle. */
  readonly seed?: number | undefined
  readonly cycles?: number | undefined
  readonly rounds?: number | undefined
  readonly procs?: number | undefined
  readonly spacing?: number | undefined
  /** The one weight class the arena takes; none takes any size. */
  readonly w?: WeightClassSlug | undefined
  /** The guided demo: the header's `intro` link (`?intro=true`). The page drops it once it runs. */
  readonly intro?: true | undefined
  /** A battle to watch: the home page's button (`?watch=true`). Dropped once it runs, as `intro`. */
  readonly watch?: true | undefined
}

const COUNTS = ['seed', 'cycles', 'rounds', 'procs', 'spacing'] as const

/** A weight class's slug, written out: `@asmbots/protocol`'s classes would ride the entry. */
const WEIGHT = /^(?:light|middle|heavy)weight$|^super-heavy$/

/** Whether a flag of the query is set. */
function isOn(value: unknown): boolean {
  return value === true || value === 1 || value === '' || value === '1'
}

/**
 * The route's `validateSearch`: the fields of `raw` that have their type. A count is a whole
 * number, given as one or as digits; the page holds each to its limits (`setupFromSearch`). The
 * class is a weight class's slug. Anything else is left out, so it takes its default.
 */
export function validateArenaSearch(raw: Record<string, unknown>): ArenaSearch {
  const search: { -readonly [K in keyof ArenaSearch]: ArenaSearch[K] } = {}
  if (typeof raw.b === 'string' && raw.b !== '') search.b = raw.b
  if (typeof raw.w === 'string' && WEIGHT.test(raw.w)) search.w = raw.w as WeightClassSlug
  // `?intro=true` from the link; `?intro`, `?intro=1` typed by hand.
  if (isOn(raw.intro)) search.intro = true
  if (isOn(raw.watch)) search.watch = true
  for (const key of COUNTS) {
    const value = raw[key]
    const n = typeof value === 'string' && /^\d{1,16}$/.test(value) ? Number(value) : value
    if (typeof n === 'number' && Number.isSafeInteger(n) && n >= 0) search[key] = n
  }
  return search
}
