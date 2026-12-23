/**
 * The anonymous hill and its sealed code (`src/hill-privacy.ts`, migration 0018): a player's bot
 * that takes a crown goes private and gets its owner's choice back when it loses it; hill reads
 * name no player but the king's, and to the owner their own; a hill match's replay and inputs go to no one else.
 */
import { runDurableObjectAlarm } from 'cloudflare:test'
import { env } from 'cloudflare:workers'
import {
  BotDetail,
  HillDetail,
  HillList,
  HillSubmitted,
  MatchList,
  parse,
  parseReplay,
  SavedBot,
} from '@asmbots/protocol'
import { beforeAll, describe, expect, it } from 'vitest'
import { applySeed, buildSeed, type SeedHill } from '../src/db/seed'
import { readSiteStats } from '../src/db/stats'
import { runnerOf } from '../src/do/runner'
import { anonymize } from '../src/hill-privacy'
import { send, signIn } from './fake-auth'
import { Jar } from './jar'

const HALT = '%name "Halt"\n%author "ASM Bots"\nstart: hlt ; lint: allow hlt-in-code\n'
/** Outlives Halt: takes the crown of a hill Halt holds alone. */
const LOOP = '%name "Loop"\n%author "alice"\nstart: nop\n        jmp start\n'

const HILL: SeedHill = {
  slug: 'secret',
  name: 'secret',
  description: '',
  size: 5,
  rounds: 3,
  config: {
    coreSize: 0x10000,
    maxCycles: 20_000,
    maxProcesses: 64,
    minSpacing: 1024,
    maxBotBytes: 512,
  },
  scoring: 'duel',
}

const alice = new Jar()
const bob = new Jar()
let loop: SavedBot

beforeAll(async () => {
  await applySeed(
    env,
    await buildSeed([{ slug: 'halt', source: HALT, melee: false }], { hills: [HILL] }),
  )
  await signIn(alice, 'alice')
  await signIn(bob, 'bob')
  const made = await send(alice, '/api/bots', {
    method: 'POST',
    body: { name: 'Loop', source: LOOP, visibility: 'public' },
  })
  expect(made.status).toBe(201)
  loop = parse(SavedBot, await made.json(), 'the bot')
  const res = await send(alice, '/api/hills/secret/submit', {
    method: 'POST',
    body: { botVersionId: loop.version.id },
  })
  expect(res.status).toBe(201)
  const { submissionId } = parse(HillSubmitted, await res.json(), 'the answer')
  const runner = runnerOf(env, {
    kind: 'hill',
    hill: 'secret',
    submissionId,
    botVersionId: loop.version.id,
  })
  for (let alarms = 0; await runDurableObjectAlarm(runner); alarms++) {
    if (alarms > 50) throw new Error('the job does not end')
  }
})

const FRESH = { headers: { 'Cache-Control': 'no-cache' } }

async function visibility(): Promise<{ visibility: string; crown_visibility: string | null }> {
  const row = await env.DB.prepare('SELECT visibility, crown_visibility FROM bots WHERE id = ?')
    .bind(loop.bot.id)
    .first<{ visibility: string; crown_visibility: string | null }>()
  if (row === null) throw new Error('no bot')
  return row
}

describe('a crowned bot', () => {
  it('goes private while it holds the crown, its owner’s choice kept', async () => {
    const { standings } = parse(
      HillDetail,
      await (await send(new Jar(), '/api/hills/secret', FRESH)).json(),
      'the hill',
    )
    expect(standings[0]?.bot.versionId).toBe(loop.version.id)
    expect(await visibility()).toEqual({ visibility: 'private', crown_visibility: 'public' })
    // Its page and its code are its owner's alone now.
    expect((await send(bob, `/api/bots/${loop.bot.id}`)).status).toBe(404)
    expect((await send(new Jar(), `/api/bots/${loop.bot.id}/activity`)).status).toBe(404)
    const own = await send(alice, `/api/bots/${loop.bot.id}`)
    expect(parse(BotDetail, await own.json(), 'the bot').bot.visibility).toBe('private')
  })

  it('stays private when its owner shows it, and keeps that choice for after', async () => {
    const res = await send(alice, `/api/bots/${loop.bot.id}`, {
      method: 'PATCH',
      body: { visibility: 'unlisted' },
    })
    expect(res.status).toBe(200)
    expect(await visibility()).toEqual({ visibility: 'private', crown_visibility: 'unlisted' })
  })
})

describe('the anonymous hill', () => {
  it('names the king’s owner to a stranger, in the standings and the list, but not in the matches', async () => {
    const detail = parse(
      HillDetail,
      await (await send(new Jar(), '/api/hills/secret', FRESH)).json(),
      'the hill',
    )
    expect(detail.standings.map((s) => [s.bot.name, s.bot.owner, s.bot.author])).toEqual([
      ['Loop', 'alice', loop.version.author],
      ['Halt', 'system', 'ASM Bots'],
    ])
    const list = parse(HillList, await (await send(new Jar(), '/api/hills', FRESH)).json(), 'hills')
    expect(list.hills[0]?.king?.bot.owner).toBe('alice')
    const text = await (await send(bob, '/api/hills/secret/matches')).text()
    expect(text).not.toMatch(/alice/)
  })

  it('names the king’s owner in the stats', async () => {
    const { hills } = await readSiteStats(env.DB, new Date())
    expect(hills.find((h) => h.slug === 'secret')?.king?.owner).toBe('alice')
  })

  it('names no player under the king, and the king again in a shared copy', () => {
    const at = (rank: number, owner: string) => ({
      entry: { rank },
      bot: { botId: `b${rank}`, versionId: `v${rank}`, owner, author: owner },
    })
    const board = { standings: [at(1, 'alice'), at(2, 'bob'), at(3, 'system')] }
    const owners = (b: typeof board) => b.standings.map((s) => [s.bot.owner, s.bot.author])
    const shared = anonymize(board, null)
    const named = [
      ['alice', 'alice'],
      ['anonymous', null],
      ['system', 'system'],
    ]
    expect(owners(shared)).toEqual(named)
    expect(owners(anonymize(shared, { handle: 'carol', bots: new Set() }))).toEqual(named)
  })

  it('names the owner’s own bot to them', async () => {
    const detail = parse(
      HillDetail,
      await (await send(alice, '/api/hills/secret', FRESH)).json(),
      'the hill',
    )
    expect(detail.standings[0]?.bot.owner).toBe('alice')
    const { matches } = parse(
      MatchList,
      await (await send(alice, '/api/hills/secret/matches')).json(),
      'matches',
    )
    expect(matches[0]?.bots.map((b) => b?.owner)).toContain('alice')
  })
})

describe('the sealed hill', () => {
  async function playedKey(): Promise<{ id: string; key: string }> {
    const row = await env.DB.prepare(
      "SELECT id, replay_key FROM matches WHERE hill_id = 'hill-secret' AND replay_key IS NOT NULL AND participants_json LIKE ?",
    )
      .bind(`%${loop.version.id}%`)
      .first<{ id: string; replay_key: string }>()
    if (row === null) throw new Error('no match')
    return { id: row.id, key: row.replay_key }
  }

  it('gives a stranger no replay key, and no replay or inputs by a key they know', async () => {
    const { id, key } = await playedKey()
    for (const jar of [new Jar(), bob]) {
      const { matches } = parse(
        MatchList,
        await (await send(jar, '/api/hills/secret/matches')).json(),
        'matches',
      )
      expect(matches.map((m) => m.match.replayKey)).toEqual(matches.map(() => null))
      const replay = await send(jar, `/api/replays/${key}`)
      expect(replay.status).toBe(403)
      const replayText = await replay.text()
      expect(replayText).not.toMatch(/"bytes"|"source"/)
      const inputs = await send(jar, `/api/matches/${encodeURIComponent(id)}/verify`)
      expect(inputs.status).toBe(403)
      expect(await inputs.text()).not.toMatch(/"bytes"/)
    }
  })

  it('gives the owner of every player bot in it the replay, and it plays', async () => {
    const { key } = await playedKey()
    const { matches } = parse(
      MatchList,
      await (await send(alice, '/api/hills/secret/matches')).json(),
      'matches',
    )
    expect(matches.some((m) => m.match.replayKey === key)).toBe(true)
    const res = await send(alice, `/api/replays/${key}`)
    expect(res.status).toBe(200)
    expect(res.headers.get('Cache-Control')).toMatch(/^private/)
    const replay = parseReplay(await res.json())
    expect(replay.bots.map((b) => b.name).sort()).toEqual(['Halt', 'Loop'])
  })

  it('keeps a match sealed when a player bot in it is gone from the database', async () => {
    const { id, key } = await playedKey()
    // A row whose version no longer exists: the owner of the rest does not own it.
    await env.DB.prepare(
      `INSERT INTO matches (id, hill_id, participants_json, rounds, seed, replay_key, finished_at)
       VALUES ('gone-1', 'hill-secret', '["no-such-version"]', 3, 1, ?, ?)`,
    )
      .bind(key, '2026-12-22T00:00:00.000Z')
      .run()
    try {
      for (const jar of [new Jar(), alice]) {
        expect((await send(jar, `/api/replays/${key}`)).status).toBe(403)
      }
      expect((await send(new Jar(), '/api/matches/gone-1/verify')).status).not.toBe(200)
      expect((await send(new Jar(), `/api/matches/${encodeURIComponent(id)}/verify`)).status).toBe(
        403,
      )
    } finally {
      await env.DB.prepare("DELETE FROM matches WHERE id = 'gone-1'").run()
    }
  })
})

describe('a bot that loses its crown', () => {
  it('gets back the visibility its owner chose', async () => {
    await env.DB.prepare(
      "UPDATE hill_entries SET rank = rank + 1 WHERE hill_id = 'hill-secret' AND bot_version_id = ?",
    )
      .bind(loop.version.id)
      .run()
    expect(await visibility()).toEqual({ visibility: 'unlisted', crown_visibility: null })
    await env.DB.prepare(
      "UPDATE hill_entries SET rank = 1 WHERE hill_id = 'hill-secret' AND bot_version_id = ?",
    )
      .bind(loop.version.id)
      .run()
    expect(await visibility()).toEqual({ visibility: 'private', crown_visibility: 'unlisted' })
    await env.DB.prepare(
      "DELETE FROM hill_entries WHERE hill_id = 'hill-secret' AND bot_version_id = ?",
    )
      .bind(loop.version.id)
      .run()
    expect(await visibility()).toEqual({ visibility: 'unlisted', crown_visibility: null })
  })
})
