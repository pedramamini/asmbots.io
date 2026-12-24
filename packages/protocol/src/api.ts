/**
 * The API's bodies: the read routes' responses (`GET /api/...`), which are the records of
 * `models.ts` and the names a page needs beside them, so it draws a table without one request per
 * row; and the write routes' requests and responses.
 */
import * as z from 'zod/mini'
import { BADGE_IDS } from './badge-ids'
import { JobStatus } from './jobs'
import { LiveMatch } from './live'
import {
  Bot,
  BotVersion,
  Handle,
  Hill,
  HillEntry,
  HillEvent,
  HillPlace,
  HillScoring,
  HillSubmission,
  Match,
  SubmissionStatus,
  Tournament,
  TournamentConfig,
  TournamentKind,
  TournamentStatus,
  User,
  Visibility,
} from './models'
import { BASE64, Id, matching, NAME, SHA256, Slug, Timestamp, UINT32, whole } from './schema'

/** A bot version as a table names it: its bot, its version number, and whose it is. */
export const BotLabel = z.object({
  botId: Id,
  versionId: Id,
  slug: Slug,
  name: z.string(),
  version: whole('version', 1, Number.MAX_SAFE_INTEGER),
  /** The owner's handle. */
  owner: Handle,
  /** The source's `%author`, when it has one. */
  author: z.nullable(z.string()),
})
export type BotLabel = z.output<typeof BotLabel>

/**
 * A line of a hill's standings: the entry, its bot, and the RD of its Glicko-2 rating (the
 * rating's ±), null until a submission has rated it.
 */
export const HillStanding = z.object({
  entry: HillEntry,
  bot: BotLabel,
  rd: z.nullable(z.number()),
})
export type HillStanding = z.output<typeof HillStanding>

/** A hill in the list: its entrant count and its king (rank 1), if it has one. */
export const HillSummary = z.object({
  hill: Hill,
  entrants: whole('entrants', 0, Number.MAX_SAFE_INTEGER),
  king: z.nullable(HillStanding),
})
export type HillSummary = z.output<typeof HillSummary>

/** `GET /api/hills` */
export const HillList = z.object({ hills: z.array(HillSummary) })
export type HillList = z.output<typeof HillList>

/** `GET /api/hills/:slug`: the hill and its standings, king first. */
export const HillDetail = z.object({ hill: Hill, standings: z.array(HillStanding) })
export type HillDetail = z.output<typeof HillDetail>

/** A match and its entrants' labels, in entrant order; null for a version since deleted. */
export const MatchSummary = z.object({ match: Match, bots: z.array(z.nullable(BotLabel)) })
export type MatchSummary = z.output<typeof MatchSummary>

/**
 * `GET /api/matches/:id/verify` (ARCHITECTURE §7, verification model): a published match and what
 * it takes to run it again. `inputs` are its replay's (each bot's name, bytes, and SHA-256, the
 * config, the seed, the rounds), keyed by the `matchHash` its row stores; `match` is the row, the
 * result standings came from. A client runs the inputs itself, then checks the key and each
 * round's result hash (the match's one hash, for a row the launch seed stored without rounds).
 */
export const MatchVerification = z.object({ match: Match, inputs: LiveMatch })
export type MatchVerification = z.output<typeof MatchVerification>

/** `GET /api/hills/:slug/matches`: finished matches, newest first. */
export const MatchList = z.object({ matches: z.array(MatchSummary) })
export type MatchList = z.output<typeof MatchList>

/** A line of a hill's history and its bot's label; null for a version since deleted. */
export const HillEventSummary = z.object({ event: HillEvent, bot: z.nullable(BotLabel) })
export type HillEventSummary = z.output<typeof HillEventSummary>

/** `GET /api/hills/:slug/history`: the hill's events, newest first. */
export const HillHistory = z.object({ events: z.array(HillEventSummary) })
export type HillHistory = z.output<typeof HillHistory>

/** `POST /api/hills/:slug/submit`: a version of one of the signed-in user's bots. */
export const HillSubmitRequest = z.object({ botVersionId: Id })
export type HillSubmitRequest = z.output<typeof HillSubmitRequest>

/**
 * `POST /api/hills/:slug/submit`: the submission, its job started, and the `LiveRoom` of the hill
 * (`liveRoomName`), where its job says how far it is.
 */
export const HillSubmitted = z.object({ submissionId: Id, liveRoom: z.string() })
export type HillSubmitted = z.output<typeof HillSubmitted>

/** How far a submission's job is: `done` of the `of` matches it knows of ("fighting 24 of 32"). */
export const SubmissionProgress = z.object({
  done: whole('done', 0, Number.MAX_SAFE_INTEGER),
  of: whole('of', 0, Number.MAX_SAFE_INTEGER),
  /**
   * The bots of the match it is fighting (the challenger first), labeled; null when none is: the
   * job is settling, or has ended.
   */
  next: z.nullable(z.array(z.nullable(BotLabel))),
})
export type SubmissionProgress = z.output<typeof SubmissionProgress>

/**
 * `GET /api/hills/:slug/submissions/:id`: the submission, its bot, how far its job is (null once
 * it has finished, or when its `Runner` does not answer), its matches in the order played, and
 * what it did to the board (its events, once it has finished).
 */
export const SubmissionDetail = z.object({
  submission: HillSubmission,
  bot: z.nullable(BotLabel),
  progress: z.nullable(SubmissionProgress),
  matches: z.array(MatchSummary),
  events: z.array(HillEventSummary),
})
export type SubmissionDetail = z.output<typeof SubmissionDetail>

/** A bot version's place on a hill. */
export const BotPlacement = z.object({
  hill: z.object({ slug: Slug, name: z.string() }),
  version: whole('version', 1, Number.MAX_SAFE_INTEGER),
  entry: HillEntry,
})
export type BotPlacement = z.output<typeof BotPlacement>

/**
 * `GET /api/bots/:id`: the bot, its owner, its versions (newest first, no sources), its places,
 * and its fights: the finished matches its versions have played on the server (hills and
 * tournaments).
 */
export const BotDetail = z.object({
  bot: Bot,
  owner: User,
  versions: z.array(BotVersion),
  placements: z.array(BotPlacement),
  fights: whole('fights', 0, Number.MAX_SAFE_INTEGER),
})
export type BotDetail = z.output<typeof BotDetail>

/** The most matches and hill events `GET /api/bots/:id/activity` sends, the newest. */
export const MAX_BOT_ACTIVITY = 100

/** One of a bot's hill events (any version's), with its hill and the places the hill has. */
export const BotHillEvent = z.object({
  event: HillEvent,
  hill: z.object({ slug: Slug, name: z.string(), size: whole('size', 2, 1000) }),
})
export type BotHillEvent = z.output<typeof BotHillEvent>

/**
 * `GET /api/bots/:id/activity` (PRODUCT_SPEC §6): what a bot page draws its charts from. Its
 * finished matches on the server (hills and tournaments), newest first, each with its entrants'
 * labels; its hill events, oldest first; at most `MAX_BOT_ACTIVITY` of each, the newest. And its
 * latest version's machine code (base64), null when R2 does not have it.
 */
export const BotActivity = z.object({
  matches: z.array(MatchSummary),
  events: z.array(BotHillEvent),
  bytes: z.nullable(z.string().check(z.regex(BASE64))),
})
export type BotActivity = z.output<typeof BotActivity>

/** `GET /api/bots/:id/versions/:v`: with its source when the bot is public or the reader's. */
export const BotVersionDetail = z.object({ version: BotVersion })
export type BotVersionDetail = z.output<typeof BotVersionDetail>

/** The most bots `GET /api/bots` lists: the best (PRODUCT_SPEC §0), then the latest changed. */
export const MAX_PUBLIC_BOTS = 500

/** How long the API keeps the public bots before it reads them again, s. */
export const PUBLIC_BOTS_TTL_SECONDS = 60

/**
 * A player's bot as the arena lists it: its latest version's label, `%strategy`, and machine code
 * (base64), its best place on a hill (the best rank, any version's), if it has one, and who may see
 * it. Every bot fights in the arena, a private one too: its visibility hides its source and page,
 * not its machine code (PRODUCT_SPEC §0).
 */
export const PublicBot = z.object({
  bot: BotLabel,
  strategy: z.nullable(z.string()),
  bytes: z.string().check(z.minLength(1), z.regex(BASE64)),
  updatedAt: Timestamp,
  best: z.nullable(
    z.object({
      hill: z.object({ slug: Slug, name: z.string() }),
      rank: whole('rank', 1, Number.MAX_SAFE_INTEGER),
      rating: z.number(),
      wins: whole('wins', 0, Number.MAX_SAFE_INTEGER),
      ties: whole('ties', 0, Number.MAX_SAFE_INTEGER),
      losses: whole('losses', 0, Number.MAX_SAFE_INTEGER),
    }),
  ),
  visibility: Visibility,
})
export type PublicBot = z.output<typeof PublicBot>

/**
 * `GET /api/bots`: the bots of every player, every visibility (not the house's, which are the roster), at
 * most `MAX_PUBLIC_BOTS`: the best first (the best hill rank, then the best rating), then the
 * latest changed, so a list too long to send whole keeps its best bots (PRODUCT_SPEC §0).
 */
export const PublicBotList = z.object({ bots: z.array(PublicBot) })
export type PublicBotList = z.output<typeof PublicBotList>

/** One of the reader's own bots as the arena fights it: a `PublicBot`, read by its owner. */
export const OwnBot = PublicBot
export type OwnBot = z.output<typeof OwnBot>

/**
 * `GET /api/me/bots/arena`: the signed-in user's bots, every visibility, each at its latest
 * version with its machine code: in `GET /api/bots`' order (the best first).
 */
export const OwnBotList = z.object({ bots: z.array(OwnBot) })
export type OwnBotList = z.output<typeof OwnBotList>

/**
 * A user's best place on a hill: their highest-ranked bot version there. `bot` is null to anyone
 * but the user when it is not public and not the king: the hill names no player (PRODUCT_SPEC §5).
 */
export const HillBest = z.object({
  hill: z.object({ slug: Slug, name: z.string() }),
  entry: HillPlace,
  bot: z.nullable(BotLabel),
  /** The hill's entries now: the rank is out of these. */
  entrants: whole('entrants', 1, Number.MAX_SAFE_INTEGER),
})
export type HillBest = z.output<typeof HillBest>

/** How a user's bot did in a finished championship, over the matches it played there. */
export const ChampionshipResult = z.object({
  tournament: z.object({ id: Id, slug: Slug, name: z.string(), startsAt: z.nullable(Timestamp) }),
  bot: BotLabel,
  wins: whole('wins', 0, Number.MAX_SAFE_INTEGER),
  ties: whole('ties', 0, Number.MAX_SAFE_INTEGER),
  losses: whole('losses', 0, Number.MAX_SAFE_INTEGER),
  /** Whether it won the championship's last match: the final of a bracket. */
  champion: z.boolean(),
})
export type ChampionshipResult = z.output<typeof ChampionshipResult>

const TALLY = whole('a count', 0, Number.MAX_SAFE_INTEGER)

/** A day of a user's: the bots they made, the versions they saved, and the matches their bots finished. */
export const UserDay = z.object({
  /** `YYYY-MM-DD`, UTC. */
  day: z.string().check(z.regex(/^\d{4}-\d{2}-\d{2}$/)),
  bots: TALLY,
  versions: TALLY,
  matches: TALLY,
  wins: TALLY,
})
export type UserDay = z.output<typeof UserDay>

/**
 * A user in numbers (PRODUCT_SPEC §6), over every living bot they own, private ones too, for every
 * reader: how many, their versions, every finished server match those bots played (hills and tournaments), and the rounds in them. A match
 * counts once for each of the user's bots in it. W/T/L as the tourney scores a match: most points
 * wins, a shared top ties. `survived` counts the rounds a bot was still running at the end; a
 * match stored without its rounds counts in `matches` only. `lastAt` is the latest version saved
 * or match finished, to anyone but the user its day alone (midnight UTC): the exact time would tell
 * which match on an anonymous hill was theirs. `days` has a row for each day with any of them, oldest first.
 */
export const UserStats = z.object({
  bots: TALLY,
  versions: TALLY,
  matches: TALLY,
  wins: TALLY,
  ties: TALLY,
  losses: TALLY,
  rounds: TALLY,
  survived: TALLY,
  /** The engine cycles the user's bots lived through, over every round. */
  cycles: TALLY,
  lastAt: z.nullable(Timestamp),
  days: z.array(UserDay),
})
export type UserStats = z.output<typeof UserStats>

/**
 * A badge a user holds (`badges.ts`): its id, for a title the number that won it, and the replay
 * of a match that earned it (`/arena/$replayKey`), when one match decides it and anyone may watch.
 */
export const EarnedBadge = z.object({
  id: z.enum(BADGE_IDS),
  value: z.nullable(z.number()),
  replayKey: z.optional(matching(SHA256)),
})
export type EarnedBadge = z.output<typeof EarnedBadge>

/**
 * `GET /api/users/:handle`: the user, the bots the reader may list, their best place on each hill
 * (in hill order), their championship results (latest first), their numbers, and their badges
 * (the leaderboard's: at most `STATS_TTL_SECONDS` old).
 */
export const UserDetail = z.object({
  user: User,
  bots: z.array(Bot),
  hills: z.array(HillBest),
  championships: z.array(ChampionshipResult),
  stats: UserStats,
  badges: z.array(EarnedBadge),
})
export type UserDetail = z.output<typeof UserDetail>

/**
 * `GET /api/me` and `PATCH /api/me`: the signed-in user; a 401 when nobody is. `onboarded` is
 * false until they pick a handle, which the first-sign-in dialog asks for (PRODUCT_SPEC §9).
 */
export const Me = z.object({ user: User, onboarded: z.boolean() })
export type Me = z.output<typeof Me>

/**
 * `PATCH /api/me`: a new handle (`handleProblem` says which are allowed), whether to hide the
 * name, the GitHub login, and the avatar (PRODUCT_SPEC §6), or both.
 */
export const UpdateMe = z
  .object({
    handle: z.optional(z.string().check(z.maxLength(64))),
    anonymous: z.optional(z.boolean()),
  })
  .check(z.refine((v) => v.handle !== undefined || v.anonymous !== undefined, 'nothing to change'))
export type UpdateMe = z.output<typeof UpdateMe>

/** The most API tokens a user may have. */
export const MAX_API_TOKENS = 10

/**
 * A personal API token: `asmb_` and 64 lowercase hex digits (32 random bytes). A script or an AI
 * agent sends it as `Authorization: Bearer <token>` to act as its user.
 */
export const API_TOKEN = /^asmb_[0-9a-f]{64}$/

/**
 * One of the signed-in user's API tokens, as `GET /api/me/tokens` lists it: never the token
 * itself. `prefix` is its first 12 characters (`asmb_` and 7 more), so a person can tell tokens
 * apart. `lastUsedAt` is null until it signs a request in, and moves at most once an hour.
 */
export const ApiToken = z.object({
  id: Id,
  name: z.string(),
  prefix: z.string(),
  createdAt: Timestamp,
  lastUsedAt: z.nullable(Timestamp),
})
export type ApiToken = z.output<typeof ApiToken>

/** `GET /api/me/tokens`: the signed-in user's API tokens, the newest first. */
export const ApiTokenList = z.object({ tokens: z.array(ApiToken) })
export type ApiTokenList = z.output<typeof ApiTokenList>

/** `POST /api/me/tokens`: a new token's name, 1..40 characters once trimmed. */
export const NewApiToken = z.object({
  name: z
    .string()
    .check(
      z.refine((name) => /^[^\n\r]{1,40}$/.test(name.trim()), 'a token name is 1..40 characters'),
    ),
})
export type NewApiToken = z.output<typeof NewApiToken>

/**
 * `POST /api/me/tokens`: the token made, and `secret`, the token itself. It is shown only this
 * once: the server keeps its SHA-256, not the token.
 */
export const CreatedApiToken = z.object({ token: ApiToken, secret: matching(API_TOKEN) })
export type CreatedApiToken = z.output<typeof CreatedApiToken>

/**
 * A tournament in a list: its entrant count, the matches it has played (`done`) of the ones its
 * entrants make (`of`: every pair of a round robin, one fewer than the entrants of a bracket and
 * its third-place match, one melee), and its champion's label once it has one.
 */
export const TournamentSummary = z.object({
  tournament: Tournament,
  entrants: whole('entrants', 0, Number.MAX_SAFE_INTEGER),
  done: whole('done', 0, Number.MAX_SAFE_INTEGER),
  of: whole('of', 0, Number.MAX_SAFE_INTEGER),
  champion: z.nullable(BotLabel),
  /**
   * Whether it takes entries as the server answers: open entry, scheduled, its deadline ahead.
   * `tournament.entry` is how it takes them (`open` or `invite`), not whether it does now. The API
   * always sends it; optional for lists made before it.
   */
  entryOpen: z.optional(z.boolean()),
})
export type TournamentSummary = z.output<typeof TournamentSummary>

/** `GET /api/tournaments`: running first, then by start, the latest first. */
export const TournamentList = z.object({ tournaments: z.array(TournamentSummary) })
export type TournamentList = z.output<typeof TournamentList>

/**
 * `GET /api/championships`: the championships page's feed. `upcoming`: the championships not
 * finished yet, running first, then the soonest to start, lightest class first. `schedule`: the
 * next starts, Fridays 18:00 US Central, the soonest first. `championships`: the finished
 * championships with their champions, the latest first.
 */
export const ChampionshipList = z.object({
  upcoming: z.array(TournamentSummary),
  schedule: z.array(Timestamp),
  championships: z.array(TournamentSummary),
})
export type ChampionshipList = z.output<typeof ChampionshipList>

/** A challenge as the ticker names it: its challenger's event, its bot, and its hill. */
export const TickerHillEvent = z.object({
  hill: z.object({ slug: Slug, name: z.string() }),
  event: HillEvent,
  bot: z.nullable(BotLabel),
})
export type TickerHillEvent = z.output<typeof TickerHillEvent>

/** A championship as the ticker names it: when it starts or finished, its entrants, its champion. */
export const TickerChampionship = z.object({
  id: Id,
  name: z.string(),
  status: TournamentStatus,
  startsAt: z.nullable(Timestamp),
  finishedAt: z.nullable(Timestamp),
  entrants: whole('entrants', 0, Number.MAX_SAFE_INTEGER),
  /** Its champion's label, once it has finished; null for a version since deleted. */
  champion: z.nullable(BotLabel),
})
export type TickerChampionship = z.output<typeof TickerChampionship>

/**
 * `GET /api/ticker`: the ticker's feed (PRODUCT_SPEC §1). The latest challenge on any hill (its
 * challenger's event: `entered` or `rejected`), the last championship to finish, the next one
 * (running, else the first scheduled), and the spectators in the live rooms now. The server reads
 * it again at most every `TICKER_TTL_MS`; `at` is when it last did.
 */
export const Ticker = z.object({
  at: Timestamp,
  hill: z.nullable(TickerHillEvent),
  lastChampionship: z.nullable(TickerChampionship),
  nextChampionship: z.nullable(TickerChampionship),
  spectators: whole('spectators', 0, Number.MAX_SAFE_INTEGER),
})
export type Ticker = z.output<typeof Ticker>

/** How long the server answers the ticker from its cache before it reads the feed again, ms. */
export const TICKER_TTL_MS = 30_000

/**
 * `GET /api/tournaments/:id`: the tournament, its entrants, and its matches. The entrants are in
 * the order its `Runner` plays them once it has started (by seed): a bracket's entrant indices and
 * a round robin's schedule index this list.
 */
export const TournamentDetail = z.object({
  tournament: Tournament,
  entrants: z.array(BotLabel),
  matches: z.array(Match),
})
export type TournamentDetail = z.output<typeof TournamentDetail>

/** The most bots a server tournament takes: a bracket's 32 (a melee takes 16). */
export const MAX_TOURNAMENT_ENTRANTS = 32

/**
 * How a new tournament takes its entrants (`TournamentEntry`): the bot versions named here, in
 * seed order, or anyone's until `closesAt`.
 */
export const TournamentEntrants = z.discriminatedUnion('entry', [
  z.object({
    entry: z.literal('invite'),
    botVersionIds: z.array(Id).check(z.minLength(2), z.maxLength(MAX_TOURNAMENT_ENTRANTS)),
  }),
  z.object({ entry: z.literal('open'), closesAt: Timestamp }),
])
export type TournamentEntrants = z.output<typeof TournamentEntrants>

/** `POST /api/tournaments`: a tournament the signed-in user owns, and starts. */
export const CreateTournament = z.object({
  name: matching(NAME),
  kind: TournamentKind,
  entrants: TournamentEntrants,
  config: TournamentConfig,
})
export type CreateTournament = z.output<typeof CreateTournament>

/** `POST /api/tournaments`: the tournament made, `scheduled`. */
export const CreatedTournament = z.object({ tournament: Tournament })
export type CreatedTournament = z.output<typeof CreatedTournament>

/** `POST /api/tournaments/:id/enter`: a version of one of the signed-in user's bots. */
export const EnterTournament = z.object({ botVersionId: Id })
export type EnterTournament = z.output<typeof EnterTournament>

/**
 * `POST /api/tournaments/:id/enter`: the user's entry, and the version it replaced when they had
 * entered another before (one entry a user).
 */
export const TournamentEntered = z.object({
  tournamentId: Id,
  botVersionId: Id,
  replaced: z.nullable(Id),
})
export type TournamentEntered = z.output<typeof TournamentEntered>

/** `POST /api/tournaments/:id/start`: the job started, and the tournament's `LiveRoom`. */
export const TournamentStarted = z.object({ tournamentId: Id, liveRoom: z.string() })
export type TournamentStarted = z.output<typeof TournamentStarted>

/** The most source text `POST /api/assemble` takes, in UTF-16 code units. */
export const MAX_SOURCE_TEXT = 64 * 1024

/** Assembly source text, at most `MAX_SOURCE_TEXT`. */
const SourceText = z
  .string()
  .check(z.refine((text) => text.length <= MAX_SOURCE_TEXT, 'the source is over 64 KB'))

/** `POST /api/assemble` */
export const AssembleRequest = z.object({ source: SourceText })
export type AssembleRequest = z.output<typeof AssembleRequest>

/** An assembler finding, located in the source (ISA §6.5; `@asmbots/asm`'s `Diag`). */
export const Diagnostic = z.object({
  severity: z.enum(['error', 'warning']),
  /** 1-based. */
  line: whole('line', 1, Number.MAX_SAFE_INTEGER),
  /** 1-based, in UTF-16 code units. */
  col: whole('col', 1, Number.MAX_SAFE_INTEGER),
  /** Columns covered. */
  len: whole('len', 0, Number.MAX_SAFE_INTEGER),
  message: z.string(),
  /** A `DiagCode`, or a newer one this client does not know. */
  code: z.string(),
  fix: z.optional(z.string()),
})
export type Diagnostic = z.output<typeof Diagnostic>

/**
 * `POST /api/assemble`: the bot the server assembled. A source with an error has no bytes: its
 * `bytes` and `sha256` are null, and its `diagnostics` say why.
 */
export const AssembleResult = z.object({
  /** The machine code, standard base64. */
  bytes: z.nullable(z.string().check(z.regex(BASE64))),
  /** The machine code's length in bytes; 0 when there is none. */
  size: whole('size', 0, 0x10000),
  /** SHA-256 of the machine code, lowercase hex. */
  sha256: z.nullable(matching(SHA256)),
  diagnostics: z.array(Diagnostic),
})
export type AssembleResult = z.output<typeof AssembleResult>

/**
 * The most cycles a round of an uploaded replay may run: the server runs the match again to check
 * it, and bounds the work of one request (16 bots × 10 rounds × this). More is a 413.
 */
export const MAX_VERIFIED_CYCLES = 200_000

/** `POST /api/replays`: the replay is a protocol `Replay`, which the route reads itself. */
export const ReplayUpload = z.object({ replay: z.unknown() })
export type ReplayUpload = z.output<typeof ReplayUpload>

/** `POST /api/replays`: where the server keeps the replay. */
export const StoredReplay = z.object({
  /** Its `replayKey`. */
  key: matching(SHA256),
  /** Its page: `/arena/<key>`, absolute. */
  url: z.string(),
})
export type StoredReplay = z.output<typeof StoredReplay>

/** The most bots a user may have. */
export const MAX_BOTS_PER_USER = 200
/** The most bots one `POST /api/bots/import` takes. */
export const MAX_IMPORT = 50

/** The most versions a bot may have. */
export const MAX_VERSIONS_PER_BOT = 100

/**
 * `POST /api/bots`, and each bot of an import: a bot to make from its source, public (in the
 * arena's roster for everyone) unless it says otherwise.
 */
export const NewBot = z.object({
  name: matching(NAME),
  source: SourceText,
  visibility: z.optional(Visibility),
})
export type NewBot = z.output<typeof NewBot>

/** `POST /api/bots`: the bot the server made, and its version 1 (with its source). */
export const SavedBot = z.object({ bot: Bot, version: BotVersion })
export type SavedBot = z.output<typeof SavedBot>

/** `PATCH /api/bots/:id`: a new name, a new visibility, or both. */
export const UpdateBot = z
  .object({ name: z.optional(matching(NAME)), visibility: z.optional(Visibility) })
  .check(
    z.refine(
      (update) => update.name !== undefined || update.visibility !== undefined,
      'the update changes nothing: send a name or a visibility',
    ),
  )
export type UpdateBot = z.output<typeof UpdateBot>

/** `PATCH /api/bots/:id` */
export const UpdatedBot = z.object({ bot: Bot })
export type UpdatedBot = z.output<typeof UpdatedBot>

/** Many of my bots at once, by id: as many as an account holds. */
const BotIds = z.array(Id).check(z.minLength(1), z.maxLength(MAX_BOTS_PER_USER))

/** `PATCH /api/me/bots`: one visibility for many of my bots, in one request. */
export const UpdateBots = z.object({ ids: BotIds, visibility: Visibility })
export type UpdateBots = z.output<typeof UpdateBots>

/** `PATCH /api/me/bots`: the bots it changed; an id not mine, or deleted, is left out. */
export const UpdatedBots = z.object({ bots: z.array(Bot) })
export type UpdatedBots = z.output<typeof UpdatedBots>

/** `POST /api/me/bots/delete`: many of my bots to delete, in one request. */
export const DeleteBots = z.object({ ids: BotIds })
export type DeleteBots = z.output<typeof DeleteBots>

/** `POST /api/me/bots/delete`: the ids it deleted; an id not mine, or deleted, is left out. */
export const DeletedBots = z.object({ deleted: z.array(Id) })
export type DeletedBots = z.output<typeof DeletedBots>

/** `POST /api/bots/:id/versions`: a new source for the bot. */
export const NewBotVersion = z.object({ source: SourceText })
export type NewBotVersion = z.output<typeof NewBotVersion>

/**
 * `POST /api/bots/:id/versions`: the version the source made (`created`), or the latest version
 * when the source assembles to the same bytes (not `created`), each with its source.
 */
export const SavedBotVersion = z.object({ bot: Bot, version: BotVersion, created: z.boolean() })
export type SavedBotVersion = z.output<typeof SavedBotVersion>

/** One of the signed-in user's bots: the bot and its latest version, without its source. */
export const MyBot = z.object({ bot: Bot, latest: z.nullable(BotVersion) })
export type MyBot = z.output<typeof MyBot>

/** `GET /api/me/bots`: the signed-in user's bots, every visibility, the latest change first. */
export const MyBotList = z.object({ bots: z.array(MyBot) })
export type MyBotList = z.output<typeof MyBotList>

/** `POST /api/bots/import`: local bots to keep in the account, each made at version 1. */
export const ImportBotsRequest = z.object({
  bots: z.array(NewBot).check(z.minLength(1), z.maxLength(MAX_IMPORT)),
})
export type ImportBotsRequest = z.output<typeof ImportBotsRequest>

/** One bot of an import: made, or refused with the reason (and the assembler's findings). */
export const ImportedBot = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), bot: Bot, version: BotVersion }),
  z.object({ ok: z.literal(false), message: z.string(), diagnostics: z.array(Diagnostic) }),
])
export type ImportedBot = z.output<typeof ImportedBot>

/** `POST /api/bots/import`: one result per bot, in the request's order. */
export const ImportBotsResult = z.object({ results: z.array(ImportedBot) })
export type ImportBotsResult = z.output<typeof ImportBotsResult>

/** What the audit log records, one row per change a user makes. */
export const AUDIT_ACTIONS = [
  'bot.create',
  'bot.update',
  'bot.version',
  'bot.delete',
  'hill.submit',
  'tournament.create',
  'tournament.enter',
  'token.create',
  'token.delete',
  'password.change',
  'password.reset',
  'email.change',
  'email.verify',
] as const
export const AuditAction = z.enum(AUDIT_ACTIONS)
export type AuditAction = z.output<typeof AuditAction>

/**
 * One change the user made: `target` is what it changed, a bot id for `bot.*` (`<bot id>/v<n>`
 * for `bot.version`), a submission id for `hill.submit`, a tournament id for `tournament.*`, an
 * API token id for `token.*`, the user's id for `password.*` and `email.*` (`auth.ts`).
 */
export const AuditEntry = z.object({
  id: Id,
  action: AuditAction,
  target: z.string(),
  at: Timestamp,
})
export type AuditEntry = z.output<typeof AuditEntry>

/** `GET /api/me/audit?limit=`: the signed-in user's changes, newest first. */
export const AuditList = z.object({ entries: z.array(AuditEntry) })
export type AuditList = z.output<typeof AuditList>

const COUNT = whole('a count', 0, Number.MAX_SAFE_INTEGER)

/** What a `Runner` says of its job: where it is, the matches played of those it knows, its alarms. */
export const RunnerReport = z.object({
  status: JobStatus,
  done: COUNT,
  of: COUNT,
  alarms: COUNT,
  /** The last error, when the job failed or is trying again. */
  error: z.nullable(z.string()),
})
export type RunnerReport = z.output<typeof RunnerReport>

/** A job queued or running: its `Runner`, its row, and what the Runner says of it. */
export const AdminJob = z.object({
  /** Its `Runner`'s name (`runnerJobId`). */
  job: z.string(),
  kind: z.enum(['hill', 'tournament']),
  /** Its row's status: a submission's `queued` or `running`, a tournament's `running`. */
  status: z.enum(['queued', 'running']),
  /** A submission's `createdAt`, a tournament's `startsAt`. */
  since: z.nullable(Timestamp),
  /** Its Runner's report; null when the Runner has no job, or did not answer. */
  runner: z.nullable(RunnerReport),
})
export type AdminJob = z.output<typeof AdminJob>

/** A live room (`liveRoomName`) and its open sockets. */
export const AdminRoom = z.object({ room: z.string(), spectators: COUNT })
export type AdminRoom = z.output<typeof AdminRoom>

/**
 * `GET /api/admin/stats`, for the handles in `ADMIN_HANDLES` only: hill submissions and
 * tournaments by status; the job queue, oldest first (at most 50), each job with its `Runner`'s
 * report; and the Durable Objects. A `Runner` is one job: each hill submission, and each
 * tournament that started (`runners`), of which `activeRunners` are queued or running. A
 * `LiveRoom` is one hill or one tournament past its draft (`liveRooms`); `askedRooms` were asked
 * for their spectators (the ones a page may have open), and `rooms` lists those with any.
 */
export const AdminStats = z.object({
  at: Timestamp,
  submissions: z.record(SubmissionStatus, COUNT),
  tournaments: z.record(TournamentStatus, COUNT),
  queue: z.array(AdminJob),
  durableObjects: z.object({
    runners: COUNT,
    activeRunners: COUNT,
    liveRooms: COUNT,
    askedRooms: COUNT,
  }),
  rooms: z.array(AdminRoom),
  spectators: COUNT,
})
export type AdminStats = z.output<typeof AdminStats>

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
 * kings, best rank), their hill challenges, the championships they entered and won, and their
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
