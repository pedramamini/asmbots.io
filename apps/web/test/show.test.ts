/** `watch a battle` (`src/features/arena/show.ts`): every battle it can start is worth the watch. */
import { describe, expect, it } from 'bun:test'
import { simulate } from '@asmbots/engine'
import { validateArenaSearch } from '../src/features/arena/setup/search'
import { SHOW_SPEED, SHOWS, showFight } from '../src/features/arena/show'

describe('a battle to watch', () => {
  it('each: four bots, deaths well apart, most of the core taken, one bot left in 10 to 27 s', () => {
    SHOWS.forEach((_, at) => {
      const fight = showFight(() => at / SHOWS.length + 1e-9)
      const { cycles, bots, survivors } = simulate(fight.bots, fight.config)
      const label = fight.bots.map((bot) => bot.name).join(', ')
      expect(bots, label).toHaveLength(4)
      expect(survivors, label).toHaveLength(1)
      const seconds = cycles / (SHOW_SPEED as number) / 60
      expect(seconds, label).toBeGreaterThan(10)
      expect(seconds, label).toBeLessThan(27)
      const first = Math.min(...bots.map((bot) => bot.deathCycle ?? cycles))
      expect(first, label).toBeGreaterThan(6_000)
      const owned = bots.reduce((sum, bot) => sum + bot.footprint, 0)
      expect(owned / 65_536, label).toBeGreaterThan(0.75)
    })
  })

  it('never plays the same battle twice running', () => {
    const seeds = Array.from({ length: 5 }, () => showFight(() => 0.5).config.seed)
    for (let i = 1; i < seeds.length; i++) expect(seeds[i]).not.toBe(seeds[i - 1])
  })

  it('starts from the query the button links to', () => {
    expect(validateArenaSearch({ watch: true })).toEqual({ watch: true })
    expect(validateArenaSearch({ watch: 'no' })).toEqual({})
  })
})
