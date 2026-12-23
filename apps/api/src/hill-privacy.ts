/**
 * The anonymous hill and its sealed code (PRODUCT_SPEC §5): a hill read names no player but its
 * king's owner, and a hill match's replay, inputs, and live start go only to a reader who owns
 * every player bot in it. The house's roster bots are open source, so a hill names them and counts
 * them as anyone's. The reader sees their own bots as theirs.
 */
import {
  ANONYMOUS_HANDLE,
  type BotLabel,
  HOUSE_HANDLE,
  type LiveEvent,
  type MatchSummary,
} from '@asmbots/protocol'
import type { Context } from 'hono'
import type { AppEnv } from './env'
import { viewerId } from './viewer'

/** Why a hill match's replay is refused: the 403's message. */
export const SEALED_REPLAY =
  "a hill match's replay holds its bots' machine code: only an owner of every bot in it may have it"

/** A signed-in reader: their handle, and their bots' ids. */
export interface Viewer {
  readonly handle: string
  readonly bots: ReadonlySet<string>
}

/** The request's signed-in reader and their bots, or null when no one is signed in. */
export async function viewerOf(c: Context<AppEnv>): Promise<Viewer | null> {
  const id = viewerId(c)
  if (id === null) return null
  const { results } = await c.env.DB.prepare(
    `SELECT u.handle, b.id AS bot_id FROM users u LEFT JOIN bots b ON b.owner_id = u.id
     WHERE u.id = ?`,
  )
    .bind(id)
    .all<{ handle: string; bot_id: string | null }>()
  const first = results[0]
  if (first === undefined) return null
  const bots = new Set(results.flatMap((r) => (r.bot_id === null ? [] : [r.bot_id])))
  return { handle: first.handle, bots }
}

/** `label` as a hill shows it to `viewer`: the house and the viewer's own named, else no one. */
export function hillLabel(label: BotLabel, viewer: Viewer | null): BotLabel {
  if (label.owner === HOUSE_HANDLE) return label
  if (viewer?.bots.has(label.botId)) return { ...label, owner: viewer.handle }
  return { ...label, owner: ANONYMOUS_HANDLE, author: null }
}

/** Whether `value` is a `BotLabel`: a bot version's ids and an owner. */
function isLabel(value: Record<string, unknown>): boolean {
  return (
    typeof value.botId === 'string' &&
    typeof value.versionId === 'string' &&
    typeof value.owner === 'string' &&
    'author' in value
  )
}

/** Whether `value` is the `HillStanding` of a hill's king: the crown names its owner to everyone. */
function isKing(value: Record<string, unknown>): boolean {
  const entry = value.entry as { rank?: unknown } | null | undefined
  return typeof entry === 'object' && entry?.rank === 1 && 'bot' in value
}

/**
 * `value` (a hill read's JSON) with every bot label in it as `hillLabel` shows it to `viewer`, but
 * a king's standing, which is left as it is.
 * Run with a null viewer for a copy every reader may share, then again with the reader's.
 */
export function anonymize<T>(value: T, viewer: Viewer | null): T {
  if (Array.isArray(value)) return value.map((v) => anonymize(v, viewer)) as T
  if (value === null || typeof value !== 'object') return value
  const record = value as Record<string, unknown>
  if (isKing(record)) return value
  if (isLabel(record)) return hillLabel(record as unknown as BotLabel, viewer) as T
  return Object.fromEntries(Object.entries(record).map(([k, v]) => [k, anonymize(v, viewer)])) as T
}

/** Whether `viewer` may have the code of every bot of `labels`: each is the house's or theirs. */
export function ownsAll(labels: readonly (BotLabel | null)[], viewer: Viewer | null): boolean {
  return labels.every(
    (label) =>
      label !== null && (label.owner === HOUSE_HANDLE || (viewer?.bots.has(label.botId) ?? false)),
  )
}

/** `summaries` with no replay key on a hill match whose bots `viewer` does not all own. */
export function sealMatches(
  summaries: readonly MatchSummary[],
  viewer: Viewer | null,
): MatchSummary[] {
  return summaries.map((s) =>
    s.match.hillId === null || s.match.replayKey === null || ownsAll(s.bots, viewer)
      ? s
      : { ...s, match: { ...s.match, replayKey: null } },
  )
}

/**
 * How many bot versions of match `m` (a row) are not the house's and not owned by `owner` (an SQL
 * expression, `NULL` for no one): a version or bot no longer stored counts, whoever asks.
 */
const foreign = (owner: string) => `(SELECT COUNT(*) FROM json_each(m.participants_json) j
  LEFT JOIN bot_versions v ON v.id = j.value
  LEFT JOIN bots b ON b.id = v.bot_id
  LEFT JOIN users u ON u.id = b.owner_id
  WHERE u.handle IS NOT '${HOUSE_HANDLE}' AND (b.owner_id IS NULL OR b.owner_id IS NOT ${owner}))`
const FOREIGN = foreign('?2')

/**
 * Who may have the replay stored under `key`: `open` when no hill match with a player's bot played
 * it, `owner` when one did and `viewerId` owns every player bot in it, else `sealed`.
 */
export async function replayAccess(
  db: D1Database,
  key: string,
  viewerId: string | null,
): Promise<'open' | 'owner' | 'sealed'> {
  const row = await db
    .prepare(
      `SELECT ${foreign('NULL')} AS players, ${FOREIGN} AS foreign_bots FROM matches m
       WHERE m.replay_key = ?1 AND m.hill_id IS NOT NULL
       ORDER BY players DESC, foreign_bots DESC LIMIT 1`,
    )
    .bind(key, viewerId)
    .first<{ players: number; foreign_bots: number }>()
  if (row === null || row.players === 0) return 'open'
  return row.foreign_bots === 0 ? 'owner' : 'sealed'
}

/** Whether match `id`, a hill match, holds a bot that is neither the house's nor `viewerId`'s. */
export async function matchSealed(
  db: D1Database,
  id: string,
  viewerId: string | null,
): Promise<boolean> {
  const row = await db
    .prepare(`SELECT ${FOREIGN} AS foreign_bots FROM matches m WHERE m.id = ?1`)
    .bind(id, viewerId)
    .first<{ foreign_bots: number }>()
  return (row?.foreign_bots ?? 0) > 0
}

/**
 * `events` as a hill's live room may send them: no `matchStarted` (its inputs carry every bot's
 * machine code), and no replay key on a `matchFinished`.
 */
export function sealHillEvents(events: readonly LiveEvent[]): LiveEvent[] {
  return events.flatMap((e): LiveEvent[] => {
    if (e.type === 'matchStarted') return []
    if (e.type === 'matchFinished') return [{ ...e, match: { ...e.match, replayKey: null } }]
    return [e]
  })
}
