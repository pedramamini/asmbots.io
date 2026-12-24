/**
 * A user in numbers (`GET /api/users/:handle`, PRODUCT_SPEC §6): the bots they made and the
 * versions they saved by day, and every finished server match their bots played, with the rounds
 * in it. Over every living bot they own, whatever its visibility and whoever reads: they are
 * numbers and days, and name no bot. The leaderboard counts the same bots. Read in one D1 batch. Match numbers come from `version_stats` and `version_days`, kept as each match is stored
 * (migration 0017), never from the matches' JSON.
 */
import type { UserDay, UserStats } from '@asmbots/protocol'

interface DayRow {
  day: string
  n: number
}

interface VersionRow {
  id: string
  created_at: string
}

interface TotalsRow {
  matches: number
  wins: number
  ties: number
  losses: number
  rounds: number
  survived: number
  cycles: number
  last_at: string | null
}

interface MatchDayRow {
  day: string
  matches: number
  wins: number
}

/** The bots counted: the owner's living ones. */
const OWNED = 'b.owner_id = ?1 AND b.deleted_at IS NULL'

/**
 * User `userId`'s numbers. With `publicOnly`, for anyone but the user, `lastAt` is its day alone: a
 * hill's match list gives the time each match finished, so the exact one would pick out theirs.
 */
export async function readUserStats(
  db: D1Database,
  userId: string,
  publicOnly = false,
): Promise<UserStats> {
  const [botDays, versionDays, versions, totals, matchDays] = await db.batch<
    Record<string, unknown>
  >([
    db
      .prepare(
        `SELECT substr(b.created_at, 1, 10) AS day, COUNT(*) AS n FROM bots b WHERE ${OWNED}
         GROUP BY day`,
      )
      .bind(userId),
    db
      .prepare(
        `SELECT substr(v.created_at, 1, 10) AS day, COUNT(*) AS n
         FROM bot_versions v JOIN bots b ON b.id = v.bot_id WHERE ${OWNED} GROUP BY day`,
      )
      .bind(userId),
    db
      .prepare(
        `SELECT v.id, v.created_at FROM bot_versions v JOIN bots b ON b.id = v.bot_id
         WHERE ${OWNED}`,
      )
      .bind(userId),
    db
      .prepare(
        `SELECT COALESCE(SUM(s.matches), 0) AS matches, COALESCE(SUM(s.wins), 0) AS wins,
             COALESCE(SUM(s.ties), 0) AS ties, COALESCE(SUM(s.losses), 0) AS losses,
             COALESCE(SUM(s.rounds), 0) AS rounds, COALESCE(SUM(s.survived), 0) AS survived,
             COALESCE(SUM(s.cycles), 0) AS cycles, MAX(s.last_at) AS last_at
           FROM version_stats s JOIN bot_versions v ON v.id = s.version_id
           JOIN bots b ON b.id = v.bot_id WHERE ${OWNED}`,
      )
      .bind(userId),
    db
      .prepare(
        `SELECT d.day, SUM(d.matches) AS matches, SUM(d.wins) AS wins
           FROM version_days d JOIN bot_versions v ON v.id = d.version_id
           JOIN bots b ON b.id = v.bot_id WHERE ${OWNED} GROUP BY d.day`,
      )
      .bind(userId),
  ])
  const rows = <T>(result: D1Result<Record<string, unknown>> | undefined) =>
    (result?.results ?? []) as unknown as T[]

  const days = new Map<string, UserDay>()
  const dayOf = (day: string) => {
    let row = days.get(day)
    if (row === undefined) {
      row = { day, bots: 0, versions: 0, matches: 0, wins: 0 }
      days.set(day, row)
    }
    return row
  }
  let botCount = 0
  for (const r of rows<DayRow>(botDays)) {
    dayOf(r.day).bots = r.n
    botCount += r.n
  }
  let versionCount = 0
  for (const r of rows<DayRow>(versionDays)) {
    dayOf(r.day).versions = r.n
    versionCount += r.n
  }

  for (const r of rows<MatchDayRow>(matchDays)) {
    const day = dayOf(r.day)
    day.matches = r.matches
    day.wins = r.wins
  }
  const { last_at, ...out } = rows<TotalsRow>(totals)[0] ?? {
    matches: 0,
    wins: 0,
    ties: 0,
    losses: 0,
    rounds: 0,
    survived: 0,
    cycles: 0,
    last_at: null,
  }
  let lastAt: string | null = last_at
  for (const v of rows<VersionRow>(versions)) {
    if (lastAt === null || v.created_at > lastAt) lastAt = v.created_at
  }

  return {
    bots: botCount,
    versions: versionCount,
    ...out,
    lastAt: publicOnly && lastAt !== null ? `${lastAt.slice(0, 10)}T00:00:00.000Z` : lastAt,
    days: [...days.values()].sort((a, b) => (a.day < b.day ? -1 : 1)),
  }
}
