/**
 * The leaderboard and the badges (`GET /api/leaderboard`, PRODUCT_SPEC §12): each user's numbers
 * (`PlayerFacts`), read in one D1 batch and summed here, then ranked, then awarded their badges.
 * Every count (bots, versions, matches, hills, championships) is over each living bot a user owns,
 * whatever its visibility: private is normal (a crowned bot is, migration 0018), and a count names
 * no bot. Sizes (biggest, smallest, the weight classes) are over their public bots alone, since a
 * size says something of the one bot that has it. Deleted bots count
 * nowhere. The house (the `system` user, owner of the roster) has a row and no rank or badges.
 * Match numbers come from `version_stats`, kept as each match is stored (migration 0017), never
 * from the matches' JSON: on 2026-12-19 summing 65k matches took ~7 s and stacked misses 500ed.
 */
import {
  awardBadges,
  type BadgeId,
  DELETED_HANDLE,
  type Leaderboard,
  type LeaderRow,
  type PlayerFacts,
  weightClassOf,
} from '@asmbots/protocol'
import { toUser, type UserRow } from './queries'
import { SYSTEM_USER } from './seed'

interface BotRow {
  owner_id: string
  visibility: string
  size: number | null
  versions: number
}

interface VersionRow {
  id: string
  size: number
  owner_id: string
  visibility: string
}

/** A living version's totals over its matches (`version_stats`, migration 0017). */
interface StatsRow {
  version_id: string
  matches: number
  wins: number
  ties: number
  losses: number
  kills: number
  rounds: number
  survived: number
  cycles: number
  flawless: number
  last_standing: number
  fastest_kill: number | null
}

/**
 * An entrant's match the reader decides on (`match_entrants`): a giant kill (counted only while
 * the giant's bot lives), or a badge's event in a match off the hills. `open`: a tournament's,
 * whose replay anyone may watch; any other has its participants here, and anyone may watch it only
 * while every bot in it is public. A hill's match is neither: its replay is sealed
 * (`hill-privacy.ts`), so it counts and is no badge's link.
 */
interface EventRow {
  version_id: string
  match_rowid: number
  open: number
  giant: number
  won: number
  flawless: number
  last_standing: number
  fastest_kill: number | null
  participants_json: string | null
}

/**
 * The badge events read one by one, each through an index: every giant kill whose giant lives, and
 * every event of a tournament's match, or of one off the hills and tournaments, that has a replay.
 * All are few (prod 2026-12-23: 168 tournament matches, none of the last); the rest is in
 * `version_stats`, whose `first_*` name hill matches and so link nothing. `match_entrants.open`
 * counts a hill's match, from before the hills were sealed: `open` here does not.
 */
export const LEADERBOARD_EVENTS_SQL = `SELECT e.version_id, e.match_rowid,
     e.open = 1 AND m.hill_id IS NULL AS open, e.giant, e.won,
     e.flawless, e.last_standing, e.fastest_kill,
     CASE WHEN e.open = 0 AND m.replay_key IS NOT NULL THEN m.participants_json END
       AS participants_json
   FROM match_entrants e INDEXED BY match_entrants_giant JOIN matches m ON m.id = e.match_id
   WHERE e.giant = 1 AND EXISTS (SELECT 1 FROM bot_versions ov JOIN bots ob ON ob.id = ov.bot_id
       WHERE ov.id = e.other_id AND ob.deleted_at IS NULL)
   UNION ALL
   SELECT e.version_id, e.match_rowid, e.open, 0, e.won, e.flawless, e.last_standing,
     e.fastest_kill, m.participants_json
   FROM match_entrants e INDEXED BY match_entrants_closed JOIN matches m ON m.id = e.match_id
   WHERE e.open = 0 AND m.replay_key IS NOT NULL
     AND (e.won = 1 OR e.last_standing > 0 OR e.fastest_kill IS NOT NULL)
   UNION ALL
   SELECT e.version_id, e.match_rowid, 1, 0, e.won, e.flawless, e.last_standing, e.fastest_kill,
     NULL
   FROM matches m INDEXED BY matches_tournament JOIN match_entrants e ON e.match_id = m.id
   WHERE m.tournament_id IS NOT NULL AND m.hill_id IS NULL AND m.replay_key IS NOT NULL
     AND (e.won = 1 OR e.last_standing > 0 OR e.fastest_kill IS NOT NULL)`

interface EntryRow {
  bot_version_id: string
  rank: number
  reign: number | null
}

interface TournamentEntryRow {
  bot_version_id: string
  tournament_id: string
  championship: number
  champion_id: string | null
}

/** A user's running totals, before they are ranked. */
type Tally = {
  -readonly [K in Exclude<keyof PlayerFacts, 'proof'>]: PlayerFacts[K]
} & {
  ties: number
  losses: number
  bestRank: number | null
  proof: Partial<Record<BadgeId, string>>
}

function emptyTally(joinedAt: string, since: string, at: string): Tally {
  return {
    bots: 0,
    versions: 0,
    biggest: null,
    smallest: null,
    classes: 0,
    mostVersions: 0,
    matches: 0,
    wins: 0,
    ties: 0,
    losses: 0,
    kills: 0,
    fastestKill: null,
    rounds: 0,
    survived: 0,
    cycles: 0,
    flawless: 0,
    giantKills: 0,
    lastStanding: 0,
    challenges: 0,
    entries: 0,
    kings: 0,
    reign: null,
    bestRank: null,
    crowns: 0,
    tournaments: 0,
    championships: 0,
    titles: 0,
    joinedAt,
    since,
    at,
    proof: {},
  }
}

const least = (a: number | null, b: number) => (a === null ? b : Math.min(a, b))
const most = (a: number | null, b: number) => (a === null ? b : Math.max(a, b))

/** The leaderboard as of `now`. */
export async function readLeaderboard(db: D1Database, now: Date): Promise<Leaderboard> {
  const [users, bots, versions, entries, crowns, submissions, tournaments, stats, events] =
    await db.batch<Record<string, unknown>>([
      db.prepare('SELECT * FROM users WHERE handle <> ? ORDER BY created_at').bind(DELETED_HANDLE),
      db.prepare(
        `SELECT b.owner_id, b.visibility,
           (SELECT v.size FROM bot_versions v WHERE v.bot_id = b.id ORDER BY v.version DESC LIMIT 1)
             AS size,
           (SELECT COUNT(*) FROM bot_versions v WHERE v.bot_id = b.id) AS versions
         FROM bots b WHERE b.deleted_at IS NULL`,
      ),
      db.prepare(
        `SELECT v.id, v.size, b.owner_id, b.visibility FROM bot_versions v JOIN bots b ON b.id = v.bot_id
         WHERE b.deleted_at IS NULL`,
      ),
      db.prepare('SELECT bot_version_id, rank, reign FROM hill_entries'),
      db.prepare(
        `SELECT bot_version_id FROM hill_history
         WHERE event = 'entered' AND rank = 1 AND submission_id IS NOT NULL`,
      ),
      db.prepare(
        `SELECT user_id, COUNT(*) AS n FROM hill_submissions WHERE status = 'finished'
         GROUP BY user_id`,
      ),
      db.prepare(
        `SELECT e.bot_version_id, e.tournament_id, t.owner_id IS NULL AS championship,
           t.champion_id
         FROM tournament_entries e JOIN tournaments t ON t.id = e.tournament_id
         WHERE t.status = 'finished'`,
      ),
      db.prepare(
        `SELECT s.* FROM version_stats s JOIN bot_versions v ON v.id = s.version_id
         JOIN bots b ON b.id = v.bot_id WHERE b.deleted_at IS NULL`,
      ),
      db.prepare(LEADERBOARD_EVENTS_SQL),
    ])
  const rows = <T>(result: D1Result<Record<string, unknown>> | undefined) =>
    (result?.results ?? []) as unknown as T[]
  const userRows = rows<UserRow>(users)
  const at = now.toISOString()
  const since = userRows[0]?.created_at ?? at
  const tallies = new Map(userRows.map((u) => [u.id, emptyTally(u.created_at, since, at)]))
  const version = new Map(rows<VersionRow>(versions).map((v) => [v.id, v]))
  /** The tally of version `id`'s owner, if the version is a living bot's. */
  const ownerOf = (id: string | undefined) => {
    const v = id === undefined ? undefined : version.get(id)
    return v === undefined ? undefined : tallies.get(v.owner_id)
  }

  const classes = new Map<string, Set<string>>()
  for (const b of rows<BotRow>(bots)) {
    const t = tallies.get(b.owner_id)
    if (t === undefined) continue
    t.bots++
    t.versions += b.versions
    t.mostVersions = Math.max(t.mostVersions, b.versions)
    // A size is a public bot's to show.
    if (b.size === null || b.visibility !== 'public') continue
    t.biggest = most(t.biggest, b.size)
    t.smallest = least(t.smallest, b.size)
    const weight = weightClassOf(b.size)
    if (weight === null) continue
    const set = classes.get(b.owner_id) ?? new Set()
    set.add(weight.slug)
    classes.set(b.owner_id, set)
    t.classes = set.size
  }

  // Each living version's totals (`version_stats`), kept as its matches are stored.
  for (const v of rows<StatsRow>(stats)) {
    const t = ownerOf(v.version_id)
    if (t === undefined) continue
    t.matches += v.matches
    t.wins += v.wins
    t.ties += v.ties
    t.losses += v.losses
    t.kills += v.kills
    t.rounds += v.rounds
    t.survived += v.survived
    t.cycles += v.cycles
    t.flawless += v.flawless
    t.lastStanding += v.last_standing
    if (v.fastest_kill !== null) t.fastestKill = least(t.fastestKill, v.fastest_kill)
  }

  /**
   * The match each badge's replay is taken from: the first (by matches.rowid) that anyone may
   * watch, a tournament's, or one off the hills whose bots are all living and public. The
   * quickdraw takes the first kill as fast as the owner's fastest.
   */
  const first = new Map<Tally, Partial<Record<BadgeId, number>>>()
  const consider = (t: Tally, badge: BadgeId, at: number) => {
    const firsts = first.get(t) ?? {}
    const was = firsts[badge]
    if (was === undefined || at < was) firsts[badge] = at
    first.set(t, firsts)
  }
  for (const e of rows<EventRow>(events)) {
    const t = ownerOf(e.version_id)
    if (t === undefined) continue
    // Only a match off the hills and tournaments, with a replay, has its participants here.
    const watchable =
      e.open === 1 ||
      (e.participants_json !== null &&
        (JSON.parse(e.participants_json) as string[]).every(
          (id) => version.get(id)?.visibility === 'public',
        ))
    // A giant kill counts while the giant lives (the query's join), watchable or not.
    if (e.giant === 1) {
      t.giantKills++
      if (watchable) consider(t, 'giant-killer', e.match_rowid)
    }
    if (!watchable) continue
    if (e.won === 1) consider(t, 'first-blood', e.match_rowid)
    if (e.flawless === 1) consider(t, 'flawless', e.match_rowid)
    if (e.last_standing > 0) consider(t, 'last-standing', e.match_rowid)
    if (e.fastest_kill !== null && e.fastest_kill === t.fastestKill)
      consider(t, 'quickdraw', e.match_rowid)
  }
  // The replays of those matches, one query.
  const wanted = [...new Set([...first.values()].flatMap((f) => Object.values(f)))]
  const replays = new Map<number, string>()
  if (wanted.length > 0) {
    const { results } = await db
      .prepare(
        `SELECT DISTINCT e.match_rowid, m.replay_key FROM match_entrants e
           JOIN matches m ON m.id = e.match_id
           WHERE e.match_rowid IN (SELECT value FROM json_each(?)) AND m.replay_key IS NOT NULL`,
      )
      .bind(JSON.stringify(wanted))
      .all<{ match_rowid: number; replay_key: string }>()
    for (const r of results) replays.set(r.match_rowid, r.replay_key)
  }
  for (const [t, firsts] of first) {
    for (const [badge, at] of Object.entries(firsts) as [BadgeId, number][]) {
      const key = replays.get(at)
      if (key !== undefined) t.proof[badge] = key
    }
  }

  for (const e of rows<EntryRow>(entries)) {
    const t = ownerOf(e.bot_version_id)
    if (t === undefined) continue
    t.entries++
    // A rank would pick a private bot off its anonymous hill; a king's holder is named there.
    if (e.rank === 1 || version.get(e.bot_version_id)?.visibility === 'public')
      t.bestRank = least(t.bestRank, e.rank)
    if (e.rank === 1) {
      t.kings++
      t.reign = most(t.reign, e.reign ?? 0)
    }
  }
  for (const c of rows<{ bot_version_id: string }>(crowns)) {
    const t = ownerOf(c.bot_version_id)
    if (t !== undefined) t.crowns++
  }
  for (const s of rows<{ user_id: string; n: number }>(submissions)) {
    const t = tallies.get(s.user_id)
    if (t !== undefined) t.challenges = s.n
  }
  const entered = new Map<Tally, Set<string>>()
  for (const e of rows<TournamentEntryRow>(tournaments)) {
    const t = ownerOf(e.bot_version_id)
    if (t === undefined) continue
    const set = entered.get(t) ?? new Set()
    if (set.has(e.tournament_id)) continue
    set.add(e.tournament_id)
    entered.set(t, set)
    t.tournaments++
    if (e.championship === 1) {
      t.championships++
      if (e.champion_id !== null && ownerOf(e.champion_id) === t) t.titles++
    }
  }

  const row = (u: UserRow, rank: number | null, badges: LeaderRow['badges']): LeaderRow => {
    const t = tallies.get(u.id) as Tally
    return {
      user: toUser(u),
      rank,
      bots: t.bots,
      versions: t.versions,
      biggest: t.biggest,
      smallest: t.smallest,
      matches: t.matches,
      wins: t.wins,
      ties: t.ties,
      losses: t.losses,
      kills: t.kills,
      rounds: t.rounds,
      survived: t.survived,
      cycles: t.cycles,
      entries: t.entries,
      kings: t.kings,
      bestRank: t.bestRank,
      challenges: t.challenges,
      championships: t.championships,
      titles: t.titles,
      badges,
    }
  }

  const house = userRows.find((u) => u.id === SYSTEM_USER.id)
  const players = userRows
    .filter((u) => u !== house)
    .sort((a, b) => {
      const x = tallies.get(a.id) as Tally
      const y = tallies.get(b.id) as Tally
      return (
        y.wins - x.wins ||
        y.kings - x.kings ||
        y.matches - x.matches ||
        a.handle.localeCompare(b.handle)
      )
    })
  const badges = awardBadges(players.map((u) => tallies.get(u.id) as Tally))
  return {
    at,
    users: players.map((u, i) => row(u, i + 1, badges[i] ?? [])),
    house: house === undefined ? null : row(house, null, []),
  }
}
