import { TICKER_TTL_MS, type Ticker } from '@asmbots/protocol'
import { Hono } from 'hono'
import { latestHillChallenge, tickerChampionships } from '../db/queries'
import type { AppEnv, Env } from '../env'
import { anonymize } from '../hill-privacy'
import { kvCached } from '../kv-cache'
import { countSpectators, openableRooms } from '../rooms'

/** Where KV keeps the ticker's feed. */
export const TICKER_KEY = 'ticker'

/**
 * The ticker's feed as of `now`: the latest challenge on any hill, the last championship to
 * finish and the next, and the spectators in the rooms a page may have open.
 */
export async function readTicker(env: Env, now: Date): Promise<Ticker> {
  const [hill, championships, rooms] = await Promise.all([
    latestHillChallenge(env.DB),
    tickerChampionships(env.DB),
    openableRooms(env.DB),
  ])
  const counts = await countSpectators(env, rooms)
  return {
    at: now.toISOString(),
    // The ticker is every reader's: the hill names no player (`hill-privacy.ts`).
    hill: anonymize(hill, null),
    lastChampionship: championships.last,
    nextChampionship: championships.next,
    spectators: counts.reduce((sum, room) => sum + room.spectators, 0),
  }
}

/**
 * `GET /api/ticker` (PRODUCT_SPEC §1): the ticker's feed, which every page reads. It comes from KV
 * while it is younger than `TICKER_TTL_MS` (30 s), so a crowd costs the database and the live
 * rooms one read each half minute. An older one is served while it is read again once, after the
 * response (`kvCached`); the page asks again 30 s on.
 */
export const ticker = new Hono<AppEnv>().get('/', async (c) => {
  const now = Date.now()
  return c.json(
    await kvCached(
      c.env.KV,
      TICKER_KEY,
      TICKER_TTL_MS / 1000,
      now,
      () => readTicker(c.env, new Date(now)),
      (work) => c.executionCtx.waitUntil(work),
    ),
  )
})
