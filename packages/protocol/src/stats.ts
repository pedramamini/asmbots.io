/**
 * `GET /api/stats` and `GET /api/leaderboard`: the site in numbers. A module of its own, not in
 * `api.ts`: every page takes that one, and only the stats pages read this.
 */
import * as z from 'zod/mini'
import { BotLabel, EarnedBadge } from './api'
import { HillScoring, User } from './models'
import { matching, SHA256, Slug, Timestamp, UINT32, whole } from './schema'

const COUNT = whole('a count', 0, Number.MAX_SAFE_INTEGER)

/** A day of the site's life (UTC), what happened on it: its matches and what they came to. */
export const StatsDay = z.object({
  /** `YYYY-MM-DD`, UTC. */
  day: z.string().check(z.regex(/^\d{4}-\d{2}-\d{2}$/)),
  matches: COUNT,
  rounds: COUNT,
  /** The bots that died in its rounds: each round's entrants less its survivors. */
  deaths: COUNT,
  /** The engine cycles its rounds ran. */
  cycles: COUNT,
  /** Users who signed up, and bots saved (not since deleted). */
  users: COUNT,
  bots: COUNT,
})
export type StatsDay = z.output<typeof StatsDay>

/** A hill as the stats page counts it: its band, how busy it is, and its king. */
export const StatsHill = z.object({
  slug: Slug,
  name: z.string(),
  scoring: HillScoring,
  minBotBytes: whole('minBotBytes', 1, UINT32),
  maxBotBytes: whole('maxBotBytes', 1, UINT32),
  entrants: COUNT,
  matches: COUNT,
  /** Finished submissions. */
  challenges: COUNT,
  /** The times a challenger entered at rank 1 and took the hill. */
  crowns: COUNT,
  king: z.nullable(BotLabel),
  /** The challenges the king has held the hill through; null with no king. */
  reign: z.nullable(COUNT),
})
export type StatsHill = z.output<typeof StatsHill>

/** A record: whose it is, what it is (cycles or a count), and where it was set. */
export const StatsRecord = z.object({
  bot: BotLabel,
  /** The other bot, for a kill. */
  other: z.nullable(BotLabel),
  value: COUNT,
  hill: z.nullable(z.object({ slug: Slug, name: z.string() })),
  /** The replay of the match it was set in (`/arena/$replayKey`); null for no one match. */
  replayKey: z.nullable(matching(SHA256)),
})
export type StatsRecord = z.output<typeof StatsRecord>

/**
 * `GET /api/stats`: the site in numbers (PRODUCT_SPEC §12). Counts of users (signed in with
 * GitHub), bots (saved, not deleted; `rosterBots` are the house's), and every server match (hill
 * and tournament) and its rounds; `sizes`, the size of each bot's latest version and how many bots
 * are that size, one that is not public at the next power of two up, which is its bar's edge; `days`, every day with anything in it, oldest first; each hill; and the records.
 * `since` is when the database was made. The server reads it again at most every
 * `STATS_TTL_SECONDS`; `at` is when it last did.
 */
export const SiteStats = z.object({
  at: Timestamp,
  since: z.nullable(Timestamp),
  users: COUNT,
  /** Users with a bot. */
  builders: COUNT,
  bots: COUNT,
  rosterBots: COUNT,
  versions: COUNT,
  sizes: z.array(z.object({ size: whole('size', 1, UINT32), bots: COUNT })),
  matches: COUNT,
  /** Matches of more than two bots. */
  melees: COUNT,
  rounds: COUNT,
  deaths: COUNT,
  /** Bots alive at the end of their rounds. */
  survivals: COUNT,
  cycles: COUNT,
  challenges: COUNT,
  tournaments: COUNT,
  championships: COUNT,
  days: z.array(StatsDay),
  hills: z.array(StatsHill),
  records: z.object({
    /** The fewest cycles a duel's loser lived through; `bot` the killer, `other` the killed. */
    fastestKill: z.nullable(StatsRecord),
    /** The most cycles a duel ran before one bot died. */
    longestFight: z.nullable(StatsRecord),
    /** The longest reign of a king now on a hill, in challenges. */
    longestReign: z.nullable(StatsRecord),
    /** The bot in the most matches, all its versions together. */
    mostMatches: z.nullable(StatsRecord),
  }),
})
export type SiteStats = z.output<typeof SiteStats>

/** How long the server answers the stats from its cache before it reads them again, seconds. */
export const STATS_TTL_SECONDS = 300

/**
 * A user on the leaderboard: their rank (null for the house, whose bots are the roster), their
 * bots of every visibility (how many, versions), the biggest and smallest of their public ones by
 * latest size, every server match
 * of any of their bots (W/T/L, kills, rounds survived, cycles lived), their hills now (entries,
 * kings, the best rank of a public bot or a king), their hill challenges, the championships they entered and won, and their
 * badges.
 */
export const LeaderRow = z.object({
  user: User,
  rank: z.nullable(whole('a rank', 1, Number.MAX_SAFE_INTEGER)),
  bots: COUNT,
  versions: COUNT,
  biggest: z.nullable(COUNT),
  smallest: z.nullable(COUNT),
  matches: COUNT,
  wins: COUNT,
  ties: COUNT,
  losses: COUNT,
  kills: COUNT,
  rounds: COUNT,
  survived: COUNT,
  cycles: COUNT,
  entries: COUNT,
  kings: COUNT,
  bestRank: z.nullable(whole('a rank', 1, Number.MAX_SAFE_INTEGER)),
  challenges: COUNT,
  championships: COUNT,
  titles: COUNT,
  badges: z.array(EarnedBadge),
})
export type LeaderRow = z.output<typeof LeaderRow>

/**
 * `GET /api/leaderboard` (PRODUCT_SPEC §12): every user who signed in, ranked by match wins, then
 * kings, then matches, and the house apart. Read again at most every `STATS_TTL_SECONDS`.
 */
export const Leaderboard = z.object({
  at: Timestamp,
  users: z.array(LeaderRow),
  house: z.nullable(LeaderRow),
})
export type Leaderboard = z.output<typeof Leaderboard>
