/**
 * `GET /api/leaderboard`: each user's numbers (every living bot for the counts, public bots for
 * the sizes), the rank by wins, the house apart, the badges; the profile's badges; the cache.
 * The kept totals (`version_stats`, migration 0017) give the board summing every match gave, as
 * matches are stored, changed, and deleted, and bots are hidden or deleted.
 */
import { env } from 'cloudflare:workers'
import { Leaderboard, parse, UserDetail } from '@asmbots/protocol'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { readLeaderboard } from '../src/db/leaderboard'
import { listUserHillBests } from '../src/db/queries'
import { LEADERBOARD_KEY } from '../src/routes/leaderboard'
import { send } from './fake-auth'
import { Jar } from './jar'
import { readLeaderboardScan } from './leaderboard-scan'

const SHA = 'ab'.repeat(32)

function round(n: number, survivors: number[], survival: number[], durationCycles: number) {
  return {
    round: n,
    seed: n,
    order: survival.map((_, i) => i),
    resultHash: '0'.repeat(16),
    durationCycles,
    points: survival.map(() => 0),
    survivors,
    survival,
  }
}

const result = (points: number[], rounds: ReturnType<typeof round>[]) =>
  JSON.stringify({ points, survivors: [0], resultHash: '0'.repeat(16), rounds })

beforeAll(async () => {
  const run = (sql: string, ...values: unknown[]) => env.DB.prepare(sql).bind(...values)
  await env.DB.batch([
    run(
      `INSERT INTO users (id, github_id, handle, created_at) VALUES
         ('system', NULL, 'system', '2026-09-01T00:00:00.000Z'),
         ('u1', 1, 'ada', '2026-09-02T00:00:00.000Z'),
         ('u2', 2, 'bob', '2026-09-03T00:00:00.000Z'),
         ('u3', 3, 'cyd', '2026-09-04T00:00:00.000Z')`,
    ),
    run(
      `INSERT INTO bots (id, owner_id, slug, name, visibility, deleted_at) VALUES
         ('b-imp', 'system', 'imp', 'Imp', 'public', NULL),
         ('b-tiny', 'u1', 'tiny', 'Tiny', 'public', NULL),
         ('b-big', 'u1', 'big', 'Big', 'private', NULL),
         ('b-huge', 'u2', 'huge', 'Huge', 'public', NULL),
         ('b-gone', 'u2', 'gone', 'Gone', 'public', '2026-09-05T00:00:00.000Z')`,
    ),
    run(
      `INSERT INTO bot_versions (id, bot_id, version, source, bytes_sha256, size, isa) VALUES
         ('v-imp', 'b-imp', 1, '', ?1, 4, 'x16c-v1'),
         ('v-tiny', 'b-tiny', 1, '', ?1, 8, 'x16c-v1'),
         ('v-big', 'b-big', 1, '', ?1, 3000, 'x16c-v1'),
         ('v-huge1', 'b-huge', 1, '', ?1, 30, 'x16c-v1'),
         ('v-huge2', 'b-huge', 2, '', ?1, 2500, 'x16c-v1'),
         ('v-gone', 'b-gone', 1, '', ?1, 1, 'x16c-v1')`,
      SHA,
    ),
    run(
      `INSERT INTO hills (id, slug, name, size, rounds, config_json) VALUES
         ('h-main', 'main', 'main', 8, 5, '{"maxBotBytes":512}')`,
    ),
    run(
      `INSERT INTO hill_entries (hill_id, bot_version_id, rank, reign) VALUES
         ('h-main', 'v-tiny', 1, 3), ('h-main', 'v-huge2', 2, NULL)`,
    ),
    run(
      `INSERT INTO hill_submissions (id, hill_id, bot_version_id, user_id, status) VALUES
         ('s1', 'h-main', 'v-tiny', 'u1', 'finished'), ('s2', 'h-main', 'v-huge2', 'u2', 'finished'),
         ('s3', 'h-main', 'v-huge2', 'u2', 'failed')`,
    ),
    run(
      `INSERT INTO hill_history (id, hill_id, submission_id, event, bot_version_id, rank, score)
       VALUES ('e1', 'h-main', 's1', 'entered', 'v-tiny', 1, 10)`,
    ),
    // Tiny (8 B, ada's) beats Huge (2,500 B, bob's) 5 rounds to none, killing it at cycle 33 once.
    run(
      `INSERT INTO matches (id, hill_id, a_version_id, b_version_id, participants_json, rounds, seed,
         result_json, finished_at) VALUES ('m1', 'h-main', 'v-tiny', 'v-huge2', ?1, 5, 1, ?2, '2026-09-05')`,
      JSON.stringify(['v-tiny', 'v-huge2']),
      result([15, 0], [round(0, [0], [34, 33], 34), round(1, [0, 1], [900, 900], 900)]),
    ),
    // A melee: the imp (the house's) is the only one left.
    run(
      `INSERT INTO matches (id, participants_json, rounds, seed, result_json, finished_at)
       VALUES ('m2', ?1, 1, 1, ?2, '2026-09-06')`,
      JSON.stringify(['v-tiny', 'v-huge2', 'v-imp']),
      result([0, 0, 3], [round(0, [2], [5, 6, 7], 7)]),
    ),
    // A match against a deleted bot counts for the living side only (bob's both).
    run(
      `INSERT INTO matches (id, a_version_id, b_version_id, participants_json, rounds, seed,
         result_json, finished_at) VALUES ('m3', 'v-gone', 'v-huge2', ?1, 1, 1, ?2, '2026-09-06')`,
      JSON.stringify(['v-gone', 'v-huge2']),
      result([3, 0], [round(0, [0], [10, 9], 10)]),
    ),
    run(
      `INSERT INTO tournaments (id, slug, name, kind, status, config_json, owner_id, champion_id)
       VALUES ('t1', 'weekly-1', 'weekly', 'roundrobin', 'finished', '{}', NULL, 'v-huge2'),
              ('t2', 'mine', 'mine', 'roundrobin', 'finished', '{}', 'u1', 'v-tiny')`,
    ),
    run(
      `INSERT INTO tournament_entries (tournament_id, bot_version_id) VALUES
         ('t1', 'v-huge2'), ('t1', 'v-tiny'), ('t2', 'v-tiny'), ('t2', 'v-big')`,
    ),
  ])
})

afterEach(async () => {
  await env.KV.delete(LEADERBOARD_KEY)
})

async function board(): Promise<Leaderboard> {
  const res = await send(new Jar(), '/api/leaderboard')
  expect(res.status).toBe(200)
  return parse(Leaderboard, await res.json(), 'the leaderboard')
}

describe('GET /api/leaderboard', () => {
  it('ranks the users by wins, and keeps the house apart', async () => {
    const { users, house } = await board()
    expect(users.map((u) => [u.user.handle, u.rank])).toEqual([
      ['ada', 1],
      ['bob', 2],
      ['cyd', 3],
    ])
    expect(house?.user.handle).toBe('system')
    expect(house?.rank).toBeNull()
    expect(house?.badges).toEqual([])
  })

  it('counts every living bot, and sizes the public ones alone', async () => {
    const [ada, bob] = (await board()).users
    // Ada's two bots are private, one of them by the main hill's crown (migration 0018): counted,
    // and no size told.
    expect(ada).toMatchObject({
      bots: 2,
      versions: 2,
      biggest: null,
      smallest: null,
      matches: 2,
      wins: 1,
      losses: 1,
      kills: 1,
      rounds: 3,
      survived: 2,
      entries: 1,
      kings: 1,
      bestRank: 1,
      challenges: 1,
      championships: 1,
      titles: 0,
    })
    // The deleted bot is in no number; the living bot it fought counts that match.
    expect(bob).toMatchObject({
      bots: 1,
      versions: 2,
      biggest: 2500,
      matches: 3,
      wins: 0,
      losses: 3,
      rounds: 4,
      kills: 0,
      bestRank: 2,
      challenges: 1,
      titles: 1,
    })
  })

  it('awards the badges', async () => {
    const [ada, bob, cyd] = (await board()).users
    const ids = (row: typeof ada) => row?.badges.map((b) => b.id) ?? []
    expect(ids(ada)).toEqual(
      expect.arrayContaining([
        'top-gun',
        'reaper',
        'quickdraw',
        'long-live',
        'warlord',
        'first-blood',
        'flawless',
        'giant-killer',
        'usurper',
        'king',
        'in-the-ring',
        'day-one',
      ]),
    )
    expect(ada?.badges.find((b) => b.id === 'quickdraw')?.value).toBe(33)
    // Her bots are private: no badge that tells a size, and every one that counts bots.
    for (const id of ['atom', 'heavy-metal', 'one-liner', 'big-iron'] as const)
      expect(ids(ada)).not.toContain(id)
    expect(ids(ada)).toContain('hello-world')
    expect(ids(bob)).toEqual(
      expect.arrayContaining([
        'heavy-metal',
        'tinkerer',
        'workhorse',
        'big-iron',
        'champion',
        'on-the-board',
      ]),
    )
    expect(ids(bob)).not.toContain('king')
    // Ada's 2 private bots are the most: the fleet admiral. Cyd has nothing but day one.
    expect(ada?.badges.find((b) => b.id === 'fleet')?.value).toBe(2)
    expect(ids(bob)).not.toContain('fleet')
    expect(ids(cyd)).toEqual(['day-one'])
  })

  it('gives a stranger the numbers of a user whose bots are all private, and none of the bots', async () => {
    const { users, house } = await board()
    const read = async (handle: string) => {
      const res = await send(new Jar(), `/api/users/${handle}`)
      const text = await res.text()
      return { text, detail: parse(UserDetail, JSON.parse(text), 'the user') }
    }
    // A profile and the leaderboard agree, for everyone.
    for (const row of [...users, house]) {
      if (row === null) continue
      const { bots, versions, matches, wins, ties, losses, rounds, survived, cycles } = row
      expect((await read(row.user.handle)).detail.stats, row.user.handle).toMatchObject({
        bots,
        versions,
        matches,
        wins,
        ties,
        losses,
        rounds,
        survived,
        cycles,
      })
    }
    const ada = (await read('ada')).detail
    expect(ada.bots).toEqual([])
    expect(ada.stats).toMatchObject({ bots: 2, versions: 2, matches: 2, wins: 1 })
    expect(ada.stats.lastAt).not.toBeNull()
    expect(ada.stats.days.reduce((n, d) => n + d.matches, 0)).toBe(2)
    for (const day of ada.stats.days)
      expect(Object.keys(day).sort()).toEqual(['bots', 'day', 'matches', 'versions', 'wins'])
    // Her private bot that holds no crown is nowhere in it, nor its size.
    const { text } = await read('ada')
    for (const word of ['v-big', 'b-big', '"Big"', '"size"', '3000'])
      expect(text).not.toContain(word)
  })

  it('names and ranks a private bot under the crown on no profile but its owner’s', async () => {
    const bobs = async () => {
      const res = await send(new Jar(), '/api/users/bob')
      return parse(UserDetail, await res.json(), 'the user').hills
    }
    expect((await bobs())[0]?.bot?.slug).toBe('huge')
    await env.DB.prepare("UPDATE bots SET visibility = 'private' WHERE id = 'b-huge'").run()
    try {
      const [main] = await bobs()
      // On the hill, and nothing to look up in its standings.
      expect(main).toEqual({
        hill: { slug: 'main', name: 'main' },
        entry: null,
        bot: null,
        entrants: 2,
      })
      const [own] = await listUserHillBests(env.DB, 'u2', false)
      expect(own).toMatchObject({ entry: { rank: 2 }, bot: { slug: 'huge' } })
      const row = async (handle: string) =>
        (await board()).users.find((u) => u.user.handle === handle)
      await env.KV.delete(LEADERBOARD_KEY)
      expect(await row('bob')).toMatchObject({ entries: 1, bestRank: null })
      // The crown names its holder.
      const [king] = await listUserHillBests(env.DB, 'u1', true)
      expect(king).toMatchObject({ entry: { rank: 1 }, bot: { slug: 'tiny' } })
      expect(await row('ada')).toMatchObject({ bestRank: 1 })
    } finally {
      await env.DB.prepare("UPDATE bots SET visibility = 'public' WHERE id = 'b-huge'").run()
    }
  })

  it('gives a stranger the best public bot on a hill whose better one is private', async () => {
    await env.DB.batch([
      env.DB.prepare("UPDATE bots SET visibility = 'private' WHERE id = 'b-huge'"),
      env.DB.prepare(
        `INSERT INTO bots (id, owner_id, slug, name, visibility)
         VALUES ('b-open', 'u2', 'open', 'Open', 'public')`,
      ),
      env.DB.prepare(
        `INSERT INTO bot_versions (id, bot_id, version, source, bytes_sha256, size, isa)
         VALUES ('v-open', 'b-open', 1, '', ?1, 20, 'x16c-v1')`,
      ).bind(SHA),
      env.DB.prepare(
        "INSERT INTO hill_entries (hill_id, bot_version_id, rank) VALUES ('h-main', 'v-open', 3)",
      ),
    ])
    try {
      const seen = await listUserHillBests(env.DB, 'u2', true)
      expect(seen).toHaveLength(1)
      expect(seen[0]).toMatchObject({ entry: { rank: 3 }, bot: { slug: 'open' }, entrants: 3 })
      expect((await listUserHillBests(env.DB, 'u2', false))[0]?.entry?.rank).toBe(2)
    } finally {
      await env.DB.batch([
        env.DB.prepare("DELETE FROM hill_entries WHERE bot_version_id = 'v-open'"),
        env.DB.prepare("DELETE FROM bot_versions WHERE id = 'v-open'"),
        env.DB.prepare("DELETE FROM bots WHERE id = 'b-open'"),
        env.DB.prepare("UPDATE bots SET visibility = 'public' WHERE id = 'b-huge'"),
      ])
    }
  })

  it("gives a profile the user's badges", async () => {
    const res = await send(new Jar(), '/api/users/ada')
    const detail = parse(UserDetail, await res.json(), 'the user')
    expect(detail.badges.map((b) => b.id)).toContain('king')
    const house = parse(
      UserDetail,
      await (await send(new Jar(), '/api/users/system')).json(),
      'the house',
    )
    expect(house.badges).toEqual([])
  })

  it('answers from KV until the copy is 5 minutes old', async () => {
    const first = await board()
    await env.DB.prepare("INSERT INTO users (id, github_id, handle) VALUES ('u9', 9, 'late')").run()
    expect((await board()).users).toHaveLength(first.users.length)
    await env.KV.delete(LEADERBOARD_KEY)
    expect((await board()).users).toHaveLength(first.users.length + 1)
    await env.DB.prepare("DELETE FROM users WHERE id = 'u9'").run()
  })
})

describe('the kept totals', () => {
  /** The board from the kept totals, and as summing every match read it, at one time. */
  async function both() {
    const now = new Date()
    return [await readLeaderboard(env.DB, now), await readLeaderboardScan(env.DB, now)]
  }

  /** Every version's kept totals, as summing its entrants again gives them. */
  async function drift() {
    const { results } = await env.DB.prepare(
      `SELECT * FROM (SELECT * FROM version_stats EXCEPT SELECT * FROM version_stats_facts)
       UNION ALL SELECT * FROM (SELECT * FROM version_stats_facts EXCEPT SELECT * FROM version_stats)`,
    ).all()
    return results
  }

  it('give the board summing every match gives', async () => {
    const [kept, scanned] = await both()
    expect(kept).toEqual(scanned)
    expect(await drift()).toEqual([])
  })

  it('follow a match changed or deleted, and a bot hidden or deleted', async () => {
    const steps = [
      `UPDATE matches SET result_json = '${result([0, 3], [round(0, [1], [4, 12], 12)])}'
         WHERE id = 'm3'`,
      "DELETE FROM matches WHERE id = 'm2'",
      "UPDATE bots SET visibility = 'private' WHERE id = 'b-tiny'",
      "UPDATE bots SET deleted_at = '2026-12-19T00:00:00.000Z' WHERE id = 'b-huge'",
    ]
    for (const sql of steps) {
      await env.DB.prepare(sql).run()
      const [kept, scanned] = await both()
      expect(kept, sql).toEqual(scanned)
      expect(await drift(), sql).toEqual([])
    }
  })
})
