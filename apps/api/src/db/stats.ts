/**
 * The site in numbers (`GET /api/stats`, PRODUCT_SPEC §12): counts, a row per day, each hill, and
 * the records, read in one D1 batch. Deaths, cycles and the kill records come from `match_stats`,
 * one row a match summed from the rounds its result keeps (`MatchOutcome.rounds`); a match stored
 * without them counts its matches and rounds only.
 */
import type {
  BotLabel,
  HillScoring,
  ReplayConfig,
  SiteStats,
  StatsDay,
  StatsHill,
  StatsRecord,
} from '@asmbots/protocol'
import { anonymize } from '../hill-privacy'
import { listBotLabels } from './queries'

/**
 * Adds the `match_stats` row of each finished match that has none: its deaths, survivals and
 * cycles, and for a duel its round with one bot alive that ended first and last, with the entrant
 * that won it (`died * 2 + winner` keeps the winner with the minimum). Migration 0016 filled the
 * rows of the matches before it, so a read summarizes only the matches finished since the last.
 */
const SUMMARIZE = `INSERT OR IGNORE INTO match_stats (match_id, day, deaths, survivals, cycles,
    fastest_kill, fastest_winner, longest_kill, longest_winner)
  SELECT match_id, day, COALESCE(SUM(deaths), 0), COALESCE(SUM(survivors), 0),
      COALESCE(SUM(cycles), 0),
      MIN(died * 2 + winner) / 2, MIN(died * 2 + winner) % 2,
      MAX(cycles * 2 + winner) / 2, MAX(cycles * 2 + winner) % 2
    FROM (SELECT *, json_extract(round, '$.survival[' || (1 - winner) || ']') AS died
      FROM (SELECT m.id AS match_id, substr(m.finished_at, 1, 10) AS day, x.value AS round,
          json_array_length(x.value, '$.order') - json_array_length(x.value, '$.survivors')
            AS deaths,
          json_array_length(x.value, '$.survivors') AS survivors,
          json_extract(x.value, '$.durationCycles') AS cycles,
          CASE WHEN json_array_length(m.participants_json) = 2
            AND json_array_length(x.value, '$.survivors') = 1
            THEN json_extract(x.value, '$.survivors[0]') END AS winner
        FROM matches m LEFT JOIN json_each(m.result_json, '$.rounds') x
        WHERE m.result_json IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM match_stats s WHERE s.match_id = m.id)))
    GROUP BY match_id`

/** A duel's record round (`kind` fastest or longest): the match, who won, and the record. */
const kills = (kind: 'fastest' | 'longest') =>
  `SELECT m.id AS match_id, m.replay_key, m.hill_id, m.participants_json,
      s.${kind}_winner AS winner, s.${kind}_kill AS value
    FROM match_stats s JOIN matches m ON m.id = s.match_id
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
  matches: number
  melees: number
  challenges: number
  tournaments: number
  championships: number
}

interface RoundTotalsRow {
  rounds: number
  deaths: number | null
  survivals: number | null
  cycles: number | null
}

interface DayRow {
  day: string
  matches?: number
  rounds?: number
  deaths?: number
  cycles?: number
  n?: number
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
  n: number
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
  const [
    ,
    totals,
    roundTotals,
    sizes,
    matchDays,
    roundDays,
    userDays,
    botDays,
    hills,
    fastest,
    longest,
    most,
  ] = await db.batch<Record<string, unknown>>([
    db.prepare(SUMMARIZE),
    db.prepare(
      `SELECT
           (SELECT MIN(created_at) FROM users) AS since,
           (SELECT COUNT(*) FROM users WHERE id NOT IN ('system', 'deleted')) AS users,
           (SELECT COUNT(DISTINCT b.owner_id) FROM bots b JOIN users u ON u.id = b.owner_id
             WHERE b.deleted_at IS NULL AND u.id NOT IN ('system', 'deleted')) AS builders,
           (SELECT COUNT(*) FROM bots WHERE deleted_at IS NULL) AS bots,
           (SELECT COUNT(*) FROM bots b JOIN users u ON u.id = b.owner_id
             WHERE b.deleted_at IS NULL AND u.id = 'system') AS roster_bots,
           (SELECT COUNT(*) FROM bot_versions) AS versions,
           (SELECT COUNT(*) FROM matches WHERE result_json IS NOT NULL) AS matches,
           (SELECT COUNT(*) FROM matches WHERE result_json IS NOT NULL
             AND json_array_length(participants_json) > 2) AS melees,
           (SELECT COUNT(*) FROM hill_submissions WHERE status = 'finished') AS challenges,
           (SELECT COUNT(*) FROM tournaments WHERE status = 'finished') AS tournaments,
           (SELECT COUNT(*) FROM tournaments WHERE status = 'finished' AND owner_id IS NULL)
             AS championships`,
    ),
    db.prepare(
      `SELECT (SELECT COALESCE(SUM(rounds), 0) FROM matches WHERE result_json IS NOT NULL) AS rounds,
           SUM(deaths) AS deaths, SUM(survivals) AS survivals, SUM(cycles) AS cycles
         FROM match_stats`,
    ),
    db.prepare(
      `SELECT v.size, COUNT(*) AS bots FROM bots b JOIN bot_versions v ON v.bot_id = b.id
         WHERE b.deleted_at IS NULL
           AND v.version = (SELECT MAX(version) FROM bot_versions WHERE bot_id = b.id)
         GROUP BY v.size ORDER BY v.size`,
    ),
    db.prepare(
      `SELECT substr(finished_at, 1, 10) AS day, COUNT(*) AS matches, SUM(rounds) AS rounds
         FROM matches WHERE result_json IS NOT NULL AND finished_at IS NOT NULL GROUP BY day`,
    ),
    db.prepare(
      `SELECT day, SUM(deaths) AS deaths, SUM(cycles) AS cycles FROM match_stats
         WHERE day IS NOT NULL GROUP BY day`,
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
      `SELECT MAX(v.id) AS version_id, SUM(s.matches) AS n
         FROM version_stats s
         JOIN bot_versions v ON v.id = s.version_id JOIN bots b ON b.id = v.bot_id
         WHERE b.deleted_at IS NULL
         GROUP BY v.bot_id ORDER BY n DESC, v.bot_id LIMIT 1`,
    ),
  ])
  const rows = <T>(result: D1Result<Record<string, unknown>> | undefined) =>
    (result?.results ?? []) as unknown as T[]
  const t = rows<TotalsRow>(totals)[0] as TotalsRow
  const r = rows<RoundTotalsRow>(roundTotals)[0] as RoundTotalsRow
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
  for (const d of rows<DayRow>(matchDays)) {
    Object.assign(dayOf(d.day), { matches: d.matches ?? 0, rounds: d.rounds ?? 0 })
  }
  for (const d of rows<DayRow>(roundDays)) {
    Object.assign(dayOf(d.day), { deaths: d.deaths ?? 0, cycles: d.cycles ?? 0 })
  }
  for (const d of rows<DayRow>(userDays)) dayOf(d.day).users = d.n ?? 0
  for (const d of rows<DayRow>(botDays)) dayOf(d.day).bots = d.n ?? 0

  const label = (id: string | null): BotLabel | null =>
    id === null ? null : (labels.get(id) ?? null)

  return {
    at: now.toISOString(),
    since: t.since,
    users: t.users,
    builders: t.builders,
    bots: t.bots,
    rosterBots: t.roster_bots,
    versions: t.versions,
    sizes: rows<{ size: number; bots: number }>(sizes),
    matches: t.matches,
    melees: t.melees,
    rounds: r.rounds,
    deaths: r.deaths ?? 0,
    survivals: r.survivals ?? 0,
    cycles: r.cycles ?? 0,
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
        king: anonymize(label(h.king_id), null),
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
              bot: anonymize(label(reigning.king_id) as BotLabel, null),
              other: null,
              value: reigning.reign ?? 0,
              hill: { slug: reigning.slug, name: reigning.name },
              replayKey: null,
            },
      mostMatches:
        mostRow === undefined || label(mostRow.version_id) === null
          ? null
          : {
              bot: label(mostRow.version_id) as BotLabel,
              other: null,
              value: mostRow.n,
              hill: null,
              replayKey: null,
            },
    },
  }
}
