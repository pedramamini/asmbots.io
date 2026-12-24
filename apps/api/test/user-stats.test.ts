/**
 * `readUserStats`: the matches it counts (duels on either side, melees, each entrant of the user's
 * once, private bots too, whoever reads), read from `version_stats` and `version_days`, never
 * from the matches (dr3's profile scanned 28 M rows on 2026-11-15; the leaderboard took ~7 s on
 * 2026-12-19).
 */
import { env } from 'cloudflare:workers'
import { beforeAll, describe, expect, it } from 'vitest'
import { readUserStats } from '../src/db/user-stats'

const SHA = 'ef'.repeat(32)
const T = '2026-11-15T05:00:00.000Z'

/** A finished match's outcome. */
const outcome = (points: number[]) =>
  JSON.stringify({ points, survivors: points.map(() => 0), resultHash: '0'.repeat(16) })

beforeAll(async () => {
  const insert = (sql: string, ...values: unknown[]) => env.DB.prepare(sql).bind(...values)
  const match = (
    id: string,
    a: string | null,
    b: string | null,
    participants: string[],
    points: number[] | null,
  ) =>
    insert(
      `INSERT INTO matches (id, a_version_id, b_version_id, participants_json, rounds, seed,
         result_json, finished_at) VALUES (?, ?, ?, ?, 1, 1, ?, ?)`,
      id,
      a,
      b,
      JSON.stringify(participants),
      points && outcome(points),
      points && T,
    )
  await env.DB.batch([
    insert("INSERT INTO users (id, handle) VALUES ('us-dre', 'us-dre'), ('us-riv', 'us-riv')"),
    insert(
      `INSERT INTO bots (id, owner_id, slug, name, visibility) VALUES
       ('us-pub', 'us-dre', 'us-pub', 'Pub', 'public'),
       ('us-priv', 'us-dre', 'us-priv', 'Priv', 'private'),
       ('us-rb', 'us-riv', 'us-rb', 'Rival', 'public')`,
    ),
    insert(
      `INSERT INTO bot_versions (id, bot_id, version, source, bytes_sha256, size, isa) VALUES
       ('us-pub-1', 'us-pub', 1, 'hlt', ?1, 1, 'x16c-v1'),
       ('us-priv-1', 'us-priv', 1, 'hlt', ?1, 1, 'x16c-v1'),
       ('us-rb-1', 'us-rb', 1, 'hlt', ?1, 1, 'x16c-v1')`,
      SHA,
    ),
    // A duel won on the A side, a duel lost on the B side, a duel of two of the user's bots.
    match('us-m1', 'us-priv-1', 'us-rb-1', ['us-priv-1', 'us-rb-1'], [3, 0]),
    match('us-m2', 'us-rb-1', 'us-pub-1', ['us-rb-1', 'us-pub-1'], [3, 0]),
    match('us-m3', 'us-priv-1', 'us-pub-1', ['us-priv-1', 'us-pub-1'], [3, 0]),
    // A melee (no version columns), tied.
    match('us-m4', null, null, ['us-rb-1', 'us-priv-1', 'us-rb-1'], [1, 1, 0]),
    // Not counted: unfinished, and no bot of the user's.
    match('us-m5', 'us-priv-1', 'us-rb-1', ['us-priv-1', 'us-rb-1'], null),
    match('us-m6', 'us-rb-1', 'us-rb-1', ['us-rb-1', 'us-rb-1'], [1, 1]),
  ])
})

describe('readUserStats', () => {
  it('counts the owner’s duels on either side, melees, and each of their entrants', async () => {
    const stats = await readUserStats(env.DB, 'us-dre')
    expect(stats).toMatchObject({ bots: 2, versions: 2, matches: 5, wins: 2, ties: 1, losses: 2 })
  })

  it('gives anyone but the owner the day they were last active, not the time', async () => {
    const own = await readUserStats(env.DB, 'us-dre')
    const { lastAt, ...rest } = await readUserStats(env.DB, 'us-dre', true)
    expect(own.lastAt).not.toBeNull()
    expect(lastAt).toBe(`${own.lastAt?.slice(0, 10)}T00:00:00.000Z`)
    expect(own).toMatchObject(rest)
  })

  it('counts no deleted bot', async () => {
    await env.DB.prepare("UPDATE bots SET deleted_at = ? WHERE id = 'us-priv'").bind(T).run()
    try {
      const stats = await readUserStats(env.DB, 'us-dre')
      expect(stats).toMatchObject({ bots: 1, versions: 1, matches: 2, wins: 0, losses: 2 })
    } finally {
      await env.DB.prepare("UPDATE bots SET deleted_at = NULL WHERE id = 'us-priv'").run()
    }
  })

  it('counts the matches by the day they finished', async () => {
    const stats = await readUserStats(env.DB, 'us-dre')
    const day = stats.days.find((d) => d.day === T.slice(0, 10))
    expect(day).toMatchObject({ matches: 5, wins: 2 })
  })

  it('reads no match: every statement it runs reads the kept totals', async () => {
    let sql = ''
    const db = new Proxy(env.DB, {
      get(target, name) {
        if (name === 'prepare')
          return (query: string) => {
            sql += `${query}\n`
            return target.prepare(query)
          }
        const value = Reflect.get(target, name)
        return typeof value === 'function' ? value.bind(target) : value
      },
    })
    await readUserStats(db, 'us-dre')
    expect(sql).toContain('version_stats')
    expect(sql).not.toMatch(/\bmatches\s+m\b|FROM matches\b/)
  })
})
