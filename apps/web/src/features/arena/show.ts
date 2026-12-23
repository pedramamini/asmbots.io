/**
 * The home page's `watch a battle` (`/arena?watch=true`): a fight that is good to watch, started at
 * once. Four small roster bots of four families, at a seed picked by simulation: they cover most of
 * the core, the lead changes hands or the end is close, the deaths come well apart, and one bot is
 * left. `test/show.test.ts` plays every one of them.
 */
import { type ArenaFight, arenaFight, resolveSelection } from './setup/bots'
import { DEFAULT_ARENA_CONFIG, PRESETS } from './setup/config'
import type { BotRef } from './setup/url'
import type { Speed } from './worker/protocol'

/** Cycles a frame: 10 to 27 s a battle at 60 fps, whatever speed the reader last fought at. */
export const SHOW_SPEED: Speed = 100

/** Each battle's bots, in placing order, and its seed. */
export const SHOWS: readonly (readonly [bots: string, seed: number])[] = [
  ['paper dwarf imp-ring stone', 14287],
  ['gate silk stone imp-ring', 24591],
  ['dwarf-wide stone imp-ring silk', 14741],
  ['hybrid paper gate imp-ring', 85585],
  ['dwarf-wide silk scanner imp-ring', 62955],
  ['dwarf hybrid painter-spiral stone', 82146],
  ['scanner silk imp-ring painter-spiral', 81506],
  ['imp-ring stone decoy silk', 50292],
  ['decoy imp-ring paper painter-spiral', 15084],
  ['stone painter-spiral imp-ring dwarf-wide', 84885],
  ['dwarf imp-ring painter-spiral paper', 32681],
  ['painter-lcg decoy hybrid paper', 64586],
  ['scanner dwarf-wide imp paper', 62989],
  ['dwarf-wide stone hybrid imp', 87515],
  ['gate stone imp hybrid', 46826],
  ['painter-spiral stone imp vampire', 80475],
  ['hybrid imp dwarf stone', 73388],
]

let last = -1

/** A random battle of `SHOWS`, never the one before. Small roster bots only, so nothing loads first. */
export function showFight(random: () => number = Math.random): ArenaFight {
  let at = Math.floor(random() * SHOWS.length)
  if (at === last) at = (at + 1) % SHOWS.length
  last = at
  const [slugs, seed] = SHOWS[at] as (typeof SHOWS)[number]
  const bots = slugs.split(' ').map((slug): BotRef => ({ kind: 'roster', slug }))
  // The melee's 200,000 cycles: time for one bot to be the last.
  const config = { ...DEFAULT_ARENA_CONFIG, ...PRESETS['melee 8'], preset: 'melee 8', seed }
  const sources = { local: new Map(), shared: new Map(), assemble: null }
  return arenaFight(resolveSelection(bots, sources), { bots, config }, seed)
}
