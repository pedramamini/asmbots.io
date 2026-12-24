/**
 * `GET /api/users/:handle`: a user as their profile draws them. A module of its own, not in
 * `api.ts`: every page takes that one, and only the profile and the hills read this.
 */
import * as z from 'zod/mini'
import { BotLabel, EarnedBadge } from './api'
import { Bot, HillEntry, User } from './models'
import { Id, Slug, Timestamp, whole } from './schema'

/** A place on a hill, and no word of whose. */
const { botVersionId: _, ...PLACE } = HillEntry.shape

/**
 * A user's best place on a hill: their highest-ranked bot version there, and to anyone but the user
 * their highest that is public or the king. With neither, `entry` and `bot` are both null: they are
 * on the hill, which names no player (PRODUCT_SPEC §5), and a rank or a score would pick them out.
 */
export const HillBest = z.object({
  hill: z.object({ slug: Slug, name: z.string() }),
  entry: z.nullable(z.object(PLACE)),
  bot: z.nullable(BotLabel),
  /** The hill's entries now: the rank is out of these. */
  entrants: whole('entrants', 1, Number.MAX_SAFE_INTEGER),
})
export type HillBest = z.output<typeof HillBest>

/** How a user's bot did in a finished championship, over the matches it played there. */
export const ChampionshipResult = z.object({
  tournament: z.object({ id: Id, slug: Slug, name: z.string(), startsAt: z.nullable(Timestamp) }),
  bot: BotLabel,
  wins: whole('wins', 0, Number.MAX_SAFE_INTEGER),
  ties: whole('ties', 0, Number.MAX_SAFE_INTEGER),
  losses: whole('losses', 0, Number.MAX_SAFE_INTEGER),
  /** Whether it won the championship's last match: the final of a bracket. */
  champion: z.boolean(),
})
export type ChampionshipResult = z.output<typeof ChampionshipResult>

const TALLY = whole('a count', 0, Number.MAX_SAFE_INTEGER)

/** A day of a user's: the bots they made, the versions they saved, and the matches their bots finished. */
export const UserDay = z.object({
  /** `YYYY-MM-DD`, UTC. */
  day: z.string().check(z.regex(/^\d{4}-\d{2}-\d{2}$/)),
  bots: TALLY,
  versions: TALLY,
  matches: TALLY,
  wins: TALLY,
})
export type UserDay = z.output<typeof UserDay>

/**
 * A user in numbers (PRODUCT_SPEC §6), over every living bot they own, private ones too, for every
 * reader: how many, their versions, every finished server match those bots played (hills and tournaments), and the rounds in them. A match
 * counts once for each of the user's bots in it. W/T/L as the tourney scores a match: most points
 * wins, a shared top ties. `survived` counts the rounds a bot was still running at the end; a
 * match stored without its rounds counts in `matches` only. `lastAt` is the latest version saved
 * or match finished, to anyone but the user its day alone (midnight UTC): the exact time would tell
 * which match on an anonymous hill was theirs. `days` has a row for each day with any of them, oldest first.
 */
export const UserStats = z.object({
  bots: TALLY,
  versions: TALLY,
  matches: TALLY,
  wins: TALLY,
  ties: TALLY,
  losses: TALLY,
  rounds: TALLY,
  survived: TALLY,
  /** The engine cycles the user's bots lived through, over every round. */
  cycles: TALLY,
  lastAt: z.nullable(Timestamp),
  days: z.array(UserDay),
})
export type UserStats = z.output<typeof UserStats>

/**
 * `GET /api/users/:handle`: the user, the bots the reader may list, their best place on each hill
 * (in hill order), their championship results (latest first), their numbers, and their badges
 * (the leaderboard's: at most `STATS_TTL_SECONDS` old).
 */
export const UserDetail = z.object({
  user: User,
  bots: z.array(Bot),
  hills: z.array(HillBest),
  championships: z.array(ChampionshipResult),
  stats: UserStats,
  badges: z.array(EarnedBadge),
})
export type UserDetail = z.output<typeof UserDetail>
