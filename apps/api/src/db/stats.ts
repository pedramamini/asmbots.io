/**
 * The site in numbers (`GET /api/stats`, PRODUCT_SPEC §12): counts, a row per day, each hill, and
 * the records, read in one D1 batch. Deaths, cycles and the kill records come from `match_stats`,
 * one row a match summed from the rounds its result keeps (`MatchOutcome.rounds`) by triggers as
 * the match is stored (migration 0019); a match stored without them counts its matches and rounds
 * only.
 */
import type {
  BotLabel,
  HillScoring,
  ReplayConfig,
  SiteStats,
  StatsDay,
  StatsHill,
  StatsRecord,
  Visibility,
} from '@asmbots/protocol'
import { anonymize, hillLabel } from '../hill-privacy'
import { listBotLabels } from './queries'

/**
 * A duel's record round (`kind` fastest or longest): the match, who won, and the record. The index
 * is named because D1's planner scans and sorts every row without it (prod 2026-12-23: 212k rows,
 * 190 ms a record; 128 rows, 0.5 ms with it).
 */
const kills = (kind: 'fastest' | 'longest') =>
  `SELECT m.id AS match_id, m.replay_key, m.hill_id, m.participants_json,
      s.${kind}_winner AS winner, s.${kind}_kill AS value
    FROM match_stats s INDEXED BY match_stats_${kind} JOIN matches m ON m.id = s.match_id
    WHERE s.${kind}_kill IS NOT NULL
      AND m.a_version_id IS NOT NULL AND m.b_version_id IS NOT NULL
    ORDER BY s.${kind}_kill ${kind === 'fastest' ? 'ASC' : 'DESC'}, m.finished_at ASC, m.id
    LIMIT 1`

interface TotalsRow {
  since: string | null
  users: number
  builders: number
  bots: number
  roster_bots: number
  versions: number
  challenges: number
  tournaments: number
  championships: number
}

/** A day's finished matches; `day` is null for a result with no finish time. */
interface MatchDayRow {
  day: string | null
  matches: number
  rounds: number
  melees: number
}

/** A day's rounds, from `match_stats`; `day` is null as in `MatchDayRow`. */
interface RoundDayRow {
  day: string | null
  deaths: number
  survivals: number
  cycles: number
}

/** What was made on a day. */
interface MadeDayRow {
  day: string
  n: number
}

interface HillStatsRow {
  id: string
  slug: string
  name: string
  scoring: HillScoring
  config_json: string
  entrants: number
  matches: number
  challenges: number
  crowns: number
  king_id: string | null
  reign: number | null
}

interface KillRow {
  match_id: string
  replay_key: string | null
  hill_id: string | null
  participants_json: string
  winner: number
  value: number
}

interface MostRow {
  version_id: string
  visibility: Visibility
  n: number
}

/** How many bots have a latest version of `size` bytes, the public ones apart. */
interface SizeRow {
  size: number
  open: number
  bots: number
}

/**
 * The bots by size, a bot that is not public counted at the next power of two up, so no one reads
 * its own size. The page's bars and classes split there, so they count the same bots either way.
 */
function shownSizes(rows: readonly SizeRow[]): SiteStats['sizes'] {
  const bots = new Map<number, number>()
  for (const row of rows) {
    const size = row.open === 1 ? row.size : 2 ** Math.ceil(Math.log2(row.size))
    bots.set(size, (bots.get(size) ?? 0) + row.bots)
  }
  return [...bots].map(([size, n]) => ({ size, bots: n })).sort((a, b) => a.size - b.size)
}

/** A day's row with nothing in it yet. */
const emptyDay = (day: string): StatsDay => ({
  day,
  matches: 0,
  rounds: 0,
  deaths: 0,
  cycles: 0,
  users: 0,
  bots: 0,
})

/** The site in numbers as of `now`. */
export async function readSiteStats(db: D1Database, now: Date): Promise<SiteStats> {
  const [totals, sizes, matchDays, roundDays, userDays, botDays, hills, fastest, longest, most] =
    await db.batch<Record<string, unknown>>([
      db.prepare(
        `SELECT
           (SELECT MIN(created_at) FROM users) AS since,
           (SELECT COUNT(*) FROM users WHERE id NOT IN ('system', 'deleted')) AS users,
           (SELECT COUNT(DISTINCT b.owner_id) FROM bots b JOIN users u ON u.id = b.owner_id
             WHERE b.deleted_at IS NULL AND u.id NOT IN ('system', 'deleted')) AS builders,
           (SELECT COUNT(*) FROM bots WHERE deleted_at IS NULL) AS bots,
           (SELECT COUNT(*) FROM bots b JOIN users u ON u.id = b.owner_id
             WHERE b.deleted_at IS NULL AND u.id = 'system') AS roster_bots,
           (SELECT COUNT(*) FROM bot_versions v JOIN bots b ON b.id = v.bot_id
             WHERE b.deleted_at IS NULL) AS versions,
           (SELECT COUNT(*) FROM hill_submissions WHERE status = 'finished') AS challenges,
           (SELECT COUNT(*) FROM tournaments WHERE status = 'finished') AS tournaments,
           (SELECT COUNT(*) FROM tournaments WHERE status = 'finished' AND owner_id IS NULL)
             AS championships`,
      ),
      db.prepare(
        `SELECT v.size, b.visibility = 'public' AS open, COUNT(*) AS bots
         FROM bots b JOIN bot_versions v ON v.bot_id = b.id
         WHERE b.deleted_at IS NULL
           AND v.version = (SELECT MAX(version) FROM bot_versions WHERE bot_id = b.id)
         GROUP BY v.size, open`,
      ),
      // The site's totals are the sums of these days, so each table is scanned once a read.
      db.prepare(
        `SELECT substr(finished_at, 1, 10) AS day, COUNT(*) AS matches, SUM(rounds) AS rounds,
           SUM(json_array_length(participants_json) > 2) AS melees
         FROM matches WHERE result_json IS NOT NULL GROUP BY day`,
      ),
      db.prepare(
        `SELECT day, SUM(deaths) AS deaths, SUM(survivals) AS survivals, SUM(cycles) AS cycles
         FROM match_stats GROUP BY day`,
      ),
      db.prepare(
        `SELECT substr(created_at, 1, 10) AS day, COUNT(*) AS n FROM users
         WHERE id NOT IN ('system', 'deleted') GROUP BY day`,
      ),
      db.prepare(
        `SELECT substr(created_at, 1, 10) AS day, COUNT(*) AS n FROM bots
         WHERE deleted_at IS NULL GROUP BY day`,
      ),
      db.prepare(
        `SELECT h.id, h.slug, h.name, h.scoring, h.config_json,
           (SELECT COUNT(*) FROM hill_entries e WHERE e.hill_id = h.id) AS entrants,
           (SELECT COUNT(*) FROM matches m WHERE m.hill_id = h.id AND m.result_json IS NOT NULL)
             AS matches,
           (SELECT COUNT(*) FROM hill_submissions s WHERE s.hill_id = h.id AND s.status = 'finished')
             AS challenges,
           (SELECT COUNT(*) FROM hill_history x WHERE x.hill_id = h.id AND x.event = 'entered'
             AND x.rank = 1) AS crowns,
           k.bot_version_id AS king_id, k.reign
         FROM hills h LEFT JOIN hill_entries k ON k.hill_id = h.id AND k.rank = 1
         ORDER BY h.created_at, h.slug`,
      ),
      db.prepare(kills('fastest')),
      db.prepare(kills('longest')),
      db.prepare(
        // `version_stats` keeps each version's finished matches (0017), so this reads a row a
        // version, not every match's participants (prod 2026-12-20: 600k rows, 320 ms a read).
        `SELECT v.id AS version_id, b.visibility, top.n FROM (
           SELECT v.bot_id, SUM(s.matches) AS n
           FROM version_stats s
           JOIN bot_versions v ON v.id = s.version_id JOIN bots b ON b.id = v.bot_id
           WHERE b.deleted_at IS NULL
           GROUP BY v.bot_id ORDER BY n DESC, v.bot_id LIMIT 1
         ) top JOIN bots b ON b.id = top.bot_id JOIN bot_versions v ON v.bot_id = top.bot_id
         ORDER BY v.version DESC LIMIT 1`,
      ),
    ])
  const rows = <T>(result: D1Result<Record<string, unknown>> | undefined) =>
    (result?.results ?? []) as unknown as T[]
  const t = rows<TotalsRow>(totals)[0] as TotalsRow
  const played = rows<MatchDayRow>(matchDays)
  const fought = rows<RoundDayRow>(roundDays)
  const sum = <R>(list: readonly R[], of: (row: R) => number) =>
    list.reduce((total, row) => total + of(row), 0)
  const hillRows = rows<HillStatsRow>(hills)
  const fastestKill = rows<KillRow>(fastest)[0]
  const longestFight = rows<KillRow>(longest)[0]
  const mostRow = rows<MostRow>(most)[0]

  const kings = hillRows.filter((h) => h.king_id !== null)
  const reigning = kings.reduce<HillStatsRow | undefined>(
    (best, h) => ((h.reign ?? 0) > (best?.reign ?? -1) ? h : best),
    undefined,
  )
  const duelIds = (kill: KillRow | undefined): string[] =>
    kill === undefined ? [] : (JSON.parse(kill.participants_json) as string[])
  const labels = await listBotLabels(db, [
    ...kings.map((h) => h.king_id as string),
    ...duelIds(fastestKill),
    ...duelIds(longestFight),
    ...(mostRow === undefined ? [] : [mostRow.version_id]),
  ])
  const hillOf = new Map(hillRows.map((h) => [h.id, { slug: h.slug, name: h.name }]))

  const killRecord = (kill: KillRow | undefined) => {
    if (kill === undefined) return null
    const ids = duelIds(kill)
    const bot = labels.get(ids[kill.winner] ?? '')
    if (bot === undefined) return null
    const record = {
      bot,
      other: labels.get(ids[1 - kill.winner] ?? '') ?? null,
      value: kill.value,
      hill: kill.hill_id === null ? null : (hillOf.get(kill.hill_id) ?? null),
      replayKey: kill.replay_key,
    } satisfies StatsRecord
    // A hill record names no player, and its replay is sealed (`hill-privacy.ts`).
    return kill.hill_id === null ? record : { ...anonymize(record, null), replayKey: null }
  }

  const days = new Map<string, StatsDay>()
  const dayOf = (day: string) => {
    let row = days.get(day)
    if (row === undefined) {
      row = emptyDay(day)
      days.set(day, row)
    }
    return row
  }
  for (const d of played) {
    if (d.day !== null) Object.assign(dayOf(d.day), { matches: d.matches, rounds: d.rounds })
  }
  for (const d of fought) {
    if (d.day !== null) Object.assign(dayOf(d.day), { deaths: d.deaths, cycles: d.cycles })
  }
  for (const d of rows<MadeDayRow>(userDays)) dayOf(d.day).users = d.n
  for (const d of rows<MadeDayRow>(botDays)) dayOf(d.day).bots = d.n

  const label = (id: string | null): BotLabel | null =>
    id === null ? null : (labels.get(id) ?? null)
  // A bot that is not public has its owner named nowhere but on a crown (`hill-privacy.ts`).
  const mostLabel = label(mostRow?.version_id ?? null)
  const mostBot =
    mostLabel === null || mostRow?.visibility === 'public' ? mostLabel : hillLabel(mostLabel, null)

  return {
    at: now.toISOString(),
    since: t.since,
    users: t.users,
    builders: t.builders,
    bots: t.bots,
    rosterBots: t.roster_bots,
    versions: t.versions,
    sizes: shownSizes(rows<SizeRow>(sizes)),
    matches: sum(played, (d) => d.matches),
    melees: sum(played, (d) => d.melees),
    rounds: sum(played, (d) => d.rounds),
    deaths: sum(fought, (d) => d.deaths),
    survivals: sum(fought, (d) => d.survivals),
    cycles: sum(fought, (d) => d.cycles),
    challenges: t.challenges,
    tournaments: t.tournaments,
    championships: t.championships,
    days: [...days.values()].sort((a, b) => a.day.localeCompare(b.day)),
    hills: hillRows.map((h): StatsHill => {
      const config = JSON.parse(h.config_json) as ReplayConfig
      return {
        slug: h.slug,
        name: h.name,
        scoring: h.scoring,
        minBotBytes: config.minBotBytes ?? 1,
        maxBotBytes: config.maxBotBytes,
        entrants: h.entrants,
        matches: h.matches,
        challenges: h.challenges,
        crowns: h.crowns,
        king: label(h.king_id),
        reign: h.king_id === null ? null : (h.reign ?? 0),
      }
    }),
    records: {
      fastestKill: killRecord(fastestKill),
      longestFight: killRecord(longestFight),
      longestReign:
        reigning === undefined || label(reigning.king_id) === null
          ? null
          : {
              bot: label(reigning.king_id) as BotLabel,
              other: null,
              value: reigning.reign ?? 0,
              hill: { slug: reigning.slug, name: reigning.name },
              replayKey: null,
            },
      mostMatches:
        mostRow === undefined || mostBot === null
          ? null
          : {
              bot: mostBot,
              other: null,
              value: mostRow.n,
              hill: null,
              replayKey: null,
            },
    },
  }
}
