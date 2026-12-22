import { assemble } from '@asmbots/asm'
import {
  type Bot,
  type BotActivity,
  type BotDetail,
  type BotVersionDetail,
  ImportBotsRequest,
  type ImportBotsResult,
  type ImportedBot,
  MAX_BOT_ACTIVITY,
  MAX_BOTS_PER_USER,
  MAX_PUBLIC_BOTS,
  MAX_VERSIONS_PER_BOT,
  NewBot,
  NewBotVersion,
  type OwnBotList,
  PUBLIC_BOTS_TTL_SECONDS,
  type PublicBot,
  type PublicBotList,
  parse,
  type SavedBot,
  type SavedBotVersion,
  sha256Hex,
  toBase64,
  UpdateBot,
  type UpdatedBot,
} from '@asmbots/protocol'
import { type Context, Hono } from 'hono'
import { HTTPException } from 'hono/http-exception'
import { requireUser } from '../auth/session'
import { jsonBody, limitBody } from '../body'
import {
  auditInsert,
  type BotRow,
  type BotVersionRow,
  countBotFights,
  countBots,
  getBot,
  getBotVersionRow,
  getLatestBotVersionRow,
  getUser,
  listBotHillEvents,
  listBotLabels,
  listBotMatches,
  listBotPlacements,
  listBotSlugs,
  listBotVersions,
  listOwnBots,
  listPublicBests,
  listPublicBots,
  type PublicBestRow,
  type PublicBotRow,
  toBot,
  toBotLabel,
  toBotVersion,
} from '../db/queries'
import type { AppEnv, Env } from '../env'
import { kvCached } from '../kv-cache'
import { errorResponse } from '../middleware'
import { botCard } from '../og/bot'
import { type CardFormat, cardHost, LIVE_CARD_AGE, sendCard } from '../og/send'
import { idParam, wholeParam } from '../params'
import { BOT_CODE_TTL_SECONDS, botBytesKey, botCodeKey } from '../storage'
import { viewerId } from '../viewer'

/** The bot `id`, when the reader may see it: a private bot is its owner's, and 404 to others. */
async function visibleBot(c: Context<AppEnv>, id: string): Promise<Bot> {
  const bot = await getBot(c.env.DB, idParam(id, 'the bot id'))
  if (bot === null || (bot.visibility === 'private' && bot.ownerId !== viewerId(c))) {
    throw new HTTPException(404, { message: `no bot ${id}` })
  }
  return bot
}

/** The bot `id`, when it is the signed-in user's: 404 when they may not see it, else 403. */
async function ownBot(c: Context<AppEnv>, id: string): Promise<Bot> {
  const bot = await visibleBot(c, id)
  if (bot.ownerId !== viewerId(c))
    throw new HTTPException(403, { message: `bot ${id} is not yours` })
  return bot
}

/** The signed-in user's id; the routes that read it sit behind `requireUser`. */
function userId(c: Context<AppEnv>): string {
  return c.get('session')?.userId ?? ''
}

/** The 409 of an account with no room for `adding` more bots, or null when it has room. */
async function noRoom(c: Context<AppEnv>, adding: number): Promise<Response | null> {
  const room = MAX_BOTS_PER_USER - (await countBots(c.env.DB, userId(c)))
  if (adding <= room) return null
  return errorResponse(
    c,
    'conflict',
    `an account holds ${MAX_BOTS_PER_USER} bots: there is room for ${Math.max(0, room)} more`,
  )
}

/** `name` as a slug, at most 56 long: `Dwarf v2!` is `dwarf-v2`; empty when it has no a-z or 0-9. */
export function slugStem(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+/, '')
    .slice(0, 56)
    .replace(/-+$/, '')
}

/** A bot's slug from its name: `Dwarf v2!` is `dwarf-v2`, `dwarf-v2-2` when that is taken. */
export function botSlug(name: string, taken: ReadonlySet<string>): string {
  const stem = slugStem(name) || 'bot'
  let slug = stem
  for (let n = 2; taken.has(slug); n++) slug = `${stem}-${n}`
  return slug
}

/**
 * A bot's source, assembled by the server: its bytes, or why it has none. The assembler holds a
 * bot to its size cap (`size-over-cap`); a hill's own caps apply when the bot is submitted there.
 */
async function assembleSource(source: string) {
  const out = assemble(source)
  const diagnostics = out.diagnostics
  if (diagnostics.some((d) => d.severity === 'error')) {
    return { ok: false as const, message: 'it does not assemble', diagnostics }
  }
  if (out.bytes.length === 0) return { ok: false as const, message: 'it has no code', diagnostics }
  return { ok: true as const, out, sha256: await sha256Hex(out.bytes) }
}

type Assembled = Extract<Awaited<ReturnType<typeof assembleSource>>, { ok: true }>
type Refused = Extract<Awaited<ReturnType<typeof assembleSource>>, { ok: false }>

/** The 422 of a source that makes no bot: why, and its first error, so the message stands alone. */
function refused(c: Context<AppEnv>, made: Refused): Response {
  const first = made.diagnostics.find((d) => d.severity === 'error')
  const where = first === undefined ? '' : `: line ${first.line}: ${first.message}`
  return errorResponse(c, 'unprocessable', `${made.message}${where}`)
}

/** Tries an R2 put this many times before the save fails. */
export const BYTES_PUT_ATTEMPTS = 3

/**
 * Puts `bytes` at `key`, again after a failure: R2 now and then answers a put with an internal
 * error that the next try does not hit (prod 2026-12-20 07:02Z: a version save answered 500 on
 * "put: We encountered an internal error. (10001)"). The key is the bytes' hash, so a second put
 * of the same bytes is harmless.
 */
async function putBytes(bucket: R2Bucket, key: string, bytes: Uint8Array): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      await bucket.put(key, bytes)
      return
    } catch (error) {
      if (attempt >= BYTES_PUT_ATTEMPTS) throw error
    }
  }
}

/**
 * Keeps the assembled bytes in R2 (content-addressed, so a put of bytes it has is harmless) and
 * returns the statement that inserts version `version` of bot `botId`.
 */
async function versionInsert(
  c: Context<AppEnv>,
  botId: string,
  version: number,
  source: string,
  made: Assembled,
): Promise<D1PreparedStatement> {
  await putBytes(c.env.REPLAYS, botBytesKey(made.sha256), made.out.bytes)
  return c.env.DB.prepare(
    `INSERT INTO bot_versions (id, bot_id, version, source, bytes_sha256, size, author, strategy, isa)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *`,
  ).bind(
    crypto.randomUUID(),
    botId,
    version,
    source,
    made.sha256,
    made.out.bytes.length,
    made.out.author || null,
    made.out.strategy || null,
    c.env.ISA_VERSION,
  )
}

/** The statement that inserts a new bot of the signed-in user, slugged clear of `slugs`. */
function botInsert(
  c: Context<AppEnv>,
  botId: string,
  bot: NewBot,
  slugs: Set<string>,
): D1PreparedStatement {
  const slug = botSlug(bot.name, slugs)
  slugs.add(slug)
  return c.env.DB.prepare(
    'INSERT INTO bots (id, owner_id, slug, name, visibility) VALUES (?, ?, ?, ?, ?) RETURNING *',
  ).bind(botId, userId(c), slug, bot.name, bot.visibility ?? 'public')
}

/**
 * `POST /api/bots` `{ name, source, visibility? }`: a new bot of the signed-in user at version 1,
 * public unless it says otherwise, so the arena lists it. 422 when the source does not assemble; 409 when the account
 * holds `MAX_BOTS_PER_USER`.
 */
async function createBot(c: Context<AppEnv>): Promise<Response> {
  const bot = parse(NewBot, await jsonBody(c), 'the request')
  const full = await noRoom(c, 1)
  if (full !== null) return full
  const made = await assembleSource(bot.source)
  if (!made.ok) return refused(c, made)
  const botId = crypto.randomUUID()
  const slugs = await listBotSlugs(c.env.DB, userId(c))
  const [botRows, versionRows] = await c.env.DB.batch([
    botInsert(c, botId, bot, slugs),
    await versionInsert(c, botId, 1, bot.source, made),
    auditInsert(c.env.DB, userId(c), 'bot.create', botId),
  ])
  const saved: SavedBot = {
    bot: toBot(botRows?.results[0] as BotRow),
    version: toBotVersion(versionRows?.results[0] as BotVersionRow, true),
  }
  return c.json(saved, 201)
}

/**
 * `PATCH /api/bots/:id` `{ name?, visibility? }`: the owner renames the bot or shows it. A bot that
 * holds a hill's crown stays private (migration 0018): the visibility asked for is kept for when it
 * loses its last crown, and the answer says private.
 */
async function updateBot(c: Context<AppEnv>): Promise<Response> {
  const bot = await ownBot(c, c.req.param('id') ?? '')
  const { name, visibility } = parse(UpdateBot, await jsonBody(c), 'the request')
  const [updated] = await c.env.DB.batch([
    c.env.DB.prepare(
      `UPDATE bots SET name = COALESCE(?1, name),
         visibility = CASE WHEN crown_visibility IS NULL THEN COALESCE(?2, visibility)
           ELSE visibility END,
         crown_visibility = CASE WHEN crown_visibility IS NULL THEN NULL
           ELSE COALESCE(?2, crown_visibility) END,
         updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
       WHERE id = ?3 RETURNING *`,
    ).bind(name ?? null, visibility ?? null, bot.id),
    auditInsert(c.env.DB, userId(c), 'bot.update', bot.id),
  ])
  const row = (updated?.results[0] as BotRow | undefined) ?? null
  if (row === null) throw new HTTPException(404, { message: `no bot ${bot.id}` })
  return c.json({ bot: toBot(row) } satisfies UpdatedBot)
}

/**
 * `POST /api/bots/:id/versions` `{ source }`: the owner's next version of the bot. A source that
 * assembles to the latest version's bytes makes none: 200 with that version, not `created`. 422
 * when it does not assemble; 409 at `MAX_VERSIONS_PER_BOT`, or when another save took the number.
 */
async function addVersion(c: Context<AppEnv>): Promise<Response> {
  const bot = await ownBot(c, c.req.param('id') ?? '')
  const { source } = parse(NewBotVersion, await jsonBody(c), 'the request')
  const made = await assembleSource(source)
  if (!made.ok) return refused(c, made)
  const latest = await getLatestBotVersionRow(c.env.DB, bot.id)
  if (latest !== null && latest.bytes_sha256 === made.sha256) {
    const same: SavedBotVersion = { bot, version: toBotVersion(latest, true), created: false }
    return c.json(same)
  }
  const next = (latest?.version ?? 0) + 1
  if (next > MAX_VERSIONS_PER_BOT) {
    return errorResponse(c, 'conflict', `a bot holds ${MAX_VERSIONS_PER_BOT} versions`)
  }
  let rows: D1Result[]
  try {
    rows = await c.env.DB.batch([
      await versionInsert(c, bot.id, next, source, made),
      c.env.DB.prepare(
        `UPDATE bots SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?
         RETURNING *`,
      ).bind(bot.id),
      auditInsert(c.env.DB, userId(c), 'bot.version', `${bot.id}/v${next}`),
    ])
  } catch (err) {
    if (err instanceof Error && /UNIQUE constraint failed: bot_versions/.test(err.message)) {
      return errorResponse(c, 'conflict', `another save made version ${next} first: save again`)
    }
    throw err
  }
  const saved: SavedBotVersion = {
    bot: toBot(rows[1]?.results[0] as BotRow),
    version: toBotVersion(rows[0]?.results[0] as BotVersionRow, true),
    created: true,
  }
  return c.json(saved, 201)
}

/**
 * `DELETE /api/bots/:id`: the owner deletes the bot. Soft: its versions stay, so the hills and
 * matches they played keep their history, but the bot is no one's to read or change. 204.
 */
async function deleteBot(c: Context<AppEnv>): Promise<Response> {
  const bot = await ownBot(c, c.req.param('id') ?? '')
  await c.env.DB.batch([
    c.env.DB.prepare(
      `UPDATE bots SET deleted_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`,
    ).bind(bot.id),
    auditInsert(c.env.DB, userId(c), 'bot.delete', bot.id),
  ])
  return c.body(null, 204)
}

/**
 * `POST /api/bots/import` `{ bots: [{ name, source, visibility? }] }`: the signed-in user's local
 * bots, kept in their account, each a new bot at version 1 (private unless it says otherwise). The
 * server assembles each source; one that does not assemble is refused on its own, and the rest are
 * made together. 409 when the account would go over
 * `MAX_BOTS_PER_USER`.
 */
async function importBots(c: Context<AppEnv>): Promise<Response> {
  const { bots } = parse(ImportBotsRequest, await jsonBody(c), 'the request')
  const full = await noRoom(c, bots.length)
  if (full !== null) return full
  const slugs = await listBotSlugs(c.env.DB, userId(c))
  const results: (ImportedBot | null)[] = []
  const statements: D1PreparedStatement[] = []
  // After the bots, so each bot's two rows stay a pair in the batch's results.
  const audits: D1PreparedStatement[] = []
  for (const bot of bots) {
    const made = await assembleSource(bot.source)
    if (!made.ok) {
      results.push(made)
      continue
    }
    const botId = crypto.randomUUID()
    statements.push(
      botInsert(c, botId, bot, slugs),
      await versionInsert(c, botId, 1, bot.source, made),
    )
    audits.push(auditInsert(c.env.DB, userId(c), 'bot.create', botId))
    // Filled in from the batch below.
    results.push(null)
  }
  const made = statements.length === 0 ? [] : await c.env.DB.batch([...statements, ...audits])
  let next = 0
  const filled = results.map((result): ImportedBot => {
    if (result !== null) return result
    const botRow = made[next++]?.results[0] as BotRow
    const versionRow = made[next++]?.results[0] as BotVersionRow
    return { ok: true, bot: toBot(botRow), version: toBotVersion(versionRow, true) }
  })
  return c.json({ results: filled } satisfies ImportBotsResult, 201)
}

/** `GET /api/bots/:id`'s body for `bot`: its owner, its versions, its hill places, its fights. */
async function botDetail(c: Context<AppEnv>, bot: Bot): Promise<BotDetail> {
  const [owner, versions, placements, fights] = await Promise.all([
    getUser(c.env.DB, bot.ownerId),
    listBotVersions(c.env.DB, bot.id),
    listBotPlacements(c.env.DB, bot.id),
    countBotFights(c.env.DB, bot.id),
  ])
  if (owner === null) throw new Error(`bot ${bot.id} has no owner ${bot.ownerId}`)
  return { bot, owner, versions, placements, fights }
}

/**
 * A bot's activity, for its page's charts: its newest matches with their entrants' labels, its hill
 * events, and its latest version's machine code. A private bot's owner alone gets here
 * (`visibleBot`), and `GET /api/bots` leaves it out, so its machine code goes to nobody else.
 */
async function botActivity(c: Context<AppEnv>, bot: Bot): Promise<BotActivity> {
  const [matches, events, latest] = await Promise.all([
    listBotMatches(c.env.DB, bot.id, MAX_BOT_ACTIVITY),
    listBotHillEvents(c.env.DB, bot.id, MAX_BOT_ACTIVITY),
    getLatestBotVersionRow(c.env.DB, bot.id),
  ])
  const [labels, object] = await Promise.all([
    listBotLabels(
      c.env.DB,
      matches.flatMap((m) => m.participants),
    ),
    latest === null ? null : c.env.REPLAYS.get(botBytesKey(latest.bytes_sha256)),
  ])
  return {
    matches: matches.map((match) => ({
      match,
      bots: match.participants.map((id) => labels.get(id) ?? null),
    })),
    events,
    bytes: object === null ? null : toBase64(new Uint8Array(await object.arrayBuffer())),
  }
}

/** The path's bot's share card in `format`: a public or unlisted bot's, else a 404. */
const card = (format: CardFormat) => async (c: Context<AppEnv>) => {
  const id = c.req.param('id') ?? ''
  const bot = await visibleBot(c, id)
  if (bot.visibility === 'private') throw new HTTPException(404, { message: `no bot ${id}` })
  return sendCard(c, botCard(await botDetail(c, bot), cardHost(c.env)), format, LIVE_CARD_AGE)
}

/** Where KV keeps the arena's bots: a new key when the list's shape changes, so none is stale. */
export const PUBLIC_BOTS_KEY = 'bots:arena:v2'

/**
 * The players' public and unlisted bots as of `now` (ms), each with its latest version's machine code
 * from R2: from KV while younger than `PUBLIC_BOTS_TTL_SECONDS`. A bot whose bytes R2 does not have
 * is left out.
 */
export function publicBotsOf(env: Env, now: number): Promise<PublicBotList> {
  return kvCached(env.KV, PUBLIC_BOTS_KEY, PUBLIC_BOTS_TTL_SECONDS, now, async () => {
    const [rows, bests] = await Promise.all([
      listPublicBots(env.DB, MAX_PUBLIC_BOTS),
      listPublicBests(env.DB),
    ])
    return { bots: await withBytes(env, rows, bests, 'public') }
  })
}

/**
 * `ownerId`'s bots as the arena fights them, every visibility, the best first: each with its
 * latest version's machine code from R2. Not cached: an owner's change shows at once.
 */
export async function ownBotsOf(env: Env, ownerId: string): Promise<OwnBotList> {
  const [rows, bests] = await Promise.all([
    listOwnBots(env.DB, ownerId),
    listPublicBests(env.DB, ownerId),
  ])
  return { bots: await withBytes(env, rows, bests, ownerId) }
}

/**
 * The machine code of `rows`, base64, by its SHA-256. A hash names its bytes for good, so what the
 * list `list` read last is kept in KV (`botCodeKey`) and only a new version is read from R2: one
 * R2 read a bot, a few at a time, was most of the seconds a list took. The server's alone: who may
 * see a bot is `rows`, read from the database each time.
 */
async function codeOf(
  env: Env,
  rows: readonly PublicBotRow[],
  list: string,
): Promise<ReadonlyMap<string, string>> {
  const key = botCodeKey(list)
  const kept = (await env.KV.get<Record<string, string>>(key, 'json')) ?? {}
  const code = new Map<string, string>()
  let read = false
  await Promise.all(
    [...new Set(rows.map((row) => row.bytes_sha256))].map(async (sha256) => {
      const known = kept[sha256]
      if (known !== undefined) return void code.set(sha256, known)
      const object = await env.REPLAYS.get(botBytesKey(sha256))
      if (object === null) return
      code.set(sha256, toBase64(new Uint8Array(await object.arrayBuffer())))
      read = true
    }),
  )
  if (read) {
    await env.KV.put(key, JSON.stringify(Object.fromEntries(code)), {
      expirationTtl: BOT_CODE_TTL_SECONDS,
    })
  }
  return code
}

/**
 * The listed bots of `rows`, in order: each with its machine code (`codeOf`, which keeps it as
 * `list`), its best hill place, and its visibility. A bot whose bytes R2 does not have is left out.
 */
async function withBytes(
  env: Env,
  rows: readonly PublicBotRow[],
  bests: ReadonlyMap<string, PublicBestRow>,
  list: string,
): Promise<PublicBot[]> {
  const code = await codeOf(env, rows, list)
  const listed = rows.map((row): PublicBot | null => {
    const bytes = code.get(row.bytes_sha256)
    if (bytes === undefined) return null
    const best = bests.get(row.bot_id)
    return {
      bot: toBotLabel(row),
      strategy: row.strategy,
      bytes,
      updatedAt: row.updated_at,
      best:
        best === undefined
          ? null
          : {
              hill: { slug: best.hill_slug, name: best.hill_name },
              rank: best.rank,
              rating: best.rating,
              wins: best.wins,
              ties: best.ties,
              losses: best.losses,
            },
      visibility: row.visibility,
    }
  })
  return listed.filter((bot) => bot !== null)
}

/** The most a request that carries one source may be: `MAX_SOURCE_TEXT` UTF-16 units as UTF-8. */
const ONE_SOURCE_BODY = 256 * 1024

/**
 * The write routes above, and the reads. `GET /api/bots`: every player's public and unlisted bots
 * (a private one goes to its owner alone, `GET /api/me/bots/arena`), with their machine code but no source: the arena's roster of players' bots (`publicBotsOf`); a browser keeps it a minute. `GET /api/bots/:id`: the bot, its owner, its versions (no
 * sources), and its hill places. `GET /api/bots/:id/versions/:v`: one version, with its source
 * when the bot is public or the reader owns it. An unlisted bot shows to anyone with its link, but
 * not its source. A private or deleted bot is a 404, to its owner too once it is deleted.
 * `GET /api/bots/:id/og.svg` and `og.png`: its share card (`og/bot.ts`), for a public or unlisted
 * bot; a private one has none, for its owner too, since a card is for sharing.
 */
export const bots = new Hono<AppEnv>()
  .post('/', requireUser, limitBody(ONE_SOURCE_BODY), createBot)
  .post('/import', requireUser, limitBody(1024 * 1024), importBots)
  .patch('/:id', requireUser, limitBody(1024), updateBot)
  .post('/:id/versions', requireUser, limitBody(ONE_SOURCE_BODY), addVersion)
  .delete('/:id', requireUser, deleteBot)
  .get('/', async (c) => {
    c.header('Cache-Control', `public, max-age=${PUBLIC_BOTS_TTL_SECONDS}`)
    return c.json(await publicBotsOf(c.env, Date.now()))
  })
  .get('/:id', async (c) => c.json(await botDetail(c, await visibleBot(c, c.req.param('id')))))
  .get('/:id/activity', async (c) =>
    c.json(await botActivity(c, await visibleBot(c, c.req.param('id')))),
  )
  .get('/:id/og.svg', card('svg'))
  .get('/:id/og.png', card('png'))
  .get('/:id/versions/:v', async (c) => {
    const bot = await visibleBot(c, c.req.param('id'))
    const v = wholeParam(c.req.param('v'), 'the version', 1, Number.MAX_SAFE_INTEGER, 0)
    const row = await getBotVersionRow(c.env.DB, bot.id, v)
    if (row === null) throw new HTTPException(404, { message: `bot ${bot.id} has no version ${v}` })
    const withSource = bot.visibility === 'public' || bot.ownerId === viewerId(c)
    return c.json({ version: toBotVersion(row, withSource) } satisfies BotVersionDetail)
  })
