# @asmbots/api

The one Cloudflare Worker (ARCHITECTURE §7): Hono serves `/api/*`, and everything else comes from the web app's build (`apps/web/dist`) with the single-page fallback. The engine, assembler, and tourney packages run in it unchanged; nothing it imports may use a Node built-in.

## Local dev

From the repo root:

```sh
bun install
cd apps/api && bun run migrate:local && bun run seed:local && cd ../..
bun run dev          # Vite on :5173 (proxies /api to :8787) + wrangler dev on :8787
```

| Script (root) | Does |
| --- | --- |
| `bun run dev` | `vite dev` and `wrangler dev` side by side (`concurrently`); Ctrl-C stops both. Open http://localhost:5173. |
| `bun run dev:worker` | `wrangler dev` alone on http://localhost:8787: the API plus whatever `apps/web/dist` holds. |
| `bun run build` | The web app (`tsc -b`, `vite build` → `apps/web/dist`), then the Worker (`tsc -b`, `wrangler deploy --dry-run` → `apps/api/dist/worker`). The Worker bundle needs the web build, so the order matters. |
| `bun run deploy` | Placeholder: fails until the deploy playbook (EXEC 3.4) wires it. |
| `bun run test:api` | Vitest in workerd (`@cloudflare/vitest-pool-workers`), fresh D1/R2/KV per file. `bun test` skips these. |

To run the built app the way it deploys, with no Vite: `bun run build && bun run dev:worker`, then http://localhost:8787 serves the SPA and `/api/health`.

Local D1, R2, and KV live in `apps/api/.wrangler/state`; delete that folder to start again, then migrate and seed.

### Secrets

Copy `.dev.vars.example` to `.dev.vars` (git-ignored) for `wrangler dev`. Production sets the same names with `wrangler secret put`. The Worker runs without the file; sign-in then answers 500 `sign-in is not configured` and every reader is anonymous.

| Name | For |
| --- | --- |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | GitHub sign-in (OAuth app) |
| `SESSION_SECRET` | Signs the session cookie. Password sign-in needs it alone |

Password sign-in's vars, each optional: `PASSWORD_AUTH` (`login` closes new accounts and keeps sign-in for the ones there, `off` closes both; unset, both are on), `MAIL_FROM` (the address account mail comes from; with the `EMAIL` binding it turns mail on), and `MAIL_TRANSPORT=test` (localhost only: mail goes to KV and the log, not out).

The AI mode's vars, both optional: `AI_DAILY_USD` (the site's spend a UTC day, 1) and `AI_USER_DAILY_USD` (each user's, 0.1).

## Bindings (`wrangler.jsonc`)

| Binding | Kind | Resource | Holds |
| --- | --- | --- | --- |
| `ASSETS` | Static assets | `../web/dist` | The SPA; unknown paths get `index.html`. Everything but `/assets/*`, `/docs-shots/*`, and `/favicon.svg` reaches the Worker first (`run_worker_first`): `/api/*`, and each page, whose head it writes ([Pages and share cards](#pages-and-share-cards)) |
| `DB` | D1 | `asmbots` | Users, bots, versions, hills, tournaments, matches (`src/db/migrations`) |
| `REPLAYS` | R2 | `asmbots-replays` | Replays at `replays/<key>.json`, bot binaries; content-addressed |
| `AI` | Workers AI | | The editor's AI mode (`POST /api/ai/chat`, model `@cf/google/gemma-4-26b-a4b-it`). Always remote: `wrangler dev` reaches Cloudflare with your login and bills the account; `wrangler dev --local` (the e2e Worker) and the tests have none, so the route answers 503 |
| `EMAIL` | Send email | | Account mail through Cloudflare Email Service ([Password sign-in](#password-sign-in-srcauthlocalts)). Not bound yet (commented out in `wrangler.jsonc`): the zone must be set up to send first (RUNBOOK, "Mail"). Without it and `MAIL_FROM`, mail is off |
| `KV` | KV | `asmbots-kv` | Sessions (`sess:<id>`, 30 days, and `usess:<user>:<id>` beside each so a user's sessions list by prefix), rate-limit counters (`rl:<scope>:<client>:<window>`), the test mail transport's last message to an address (`mail:test:<to>`, 1 hour, localhost only), share cards (a replay's SVG at `og:<key>`, every card's PNG at `og:png:<SHA-256 of its SVG>`, 1 day each), the ticker's feed (`ticker`, read again after 30 s), the machine code the bot lists read last (`bots:code:<public or an owner's id>`, by SHA-256, 1 day) |
| `RUNNER` | Durable Object | `Runner` | One per job (`hill:<slug>:<submissionId>`, `tournament:<id>`): plays its matches, one an alarm, into D1 and R2, then settles the hill board or the tournament ([Runner](#runner)) |
| `LIVE_ROOM` | Durable Object | `LiveRoom` | One per hill or tournament (`hill:<id>`, `tournament:<id>`): fans its Runners' events out to spectators' WebSockets and keeps the last 20 ([LiveRoom](#liveroom)) |
| `MATCH_ANALYTICS` | Analytics Engine | `asmbots_matches` | A data point per match a Runner settles: count, duration, bots, kind ([Observability](#observability)) |
| `ISA_VERSION` | var | `x16c-v1` | The ISA the hills run |
| `APP_VERSION` | var | `dev` | Build stamp; deploy passes `--var APP_VERSION:<bun run version>` |
| `CF_VERSION_METADATA` | version metadata | | The running version's id, tag, and upload time: `/api/health`'s uptime counts from it |
| `APP_ORIGIN` | var | `http://localhost:5173` | The one origin CORS lets in (the Vite dev server) |
| `SITE_URL` | var | `https://asmbots.io` | The canonical origin: page heads link to it and share cards sign with its host, whichever host served them. The web build's `SITE_URL` (`apps/web/src/app/pages.ts`) agrees |
| `ADMIN_HANDLES` | var | empty | Who may read `GET /api/admin/stats`: handles, split on commas or spaces, any case. Empty: nobody. Rights go by handle, so a free admin handle is taken by nobody: not at sign-up, not by `PATCH /api/me`, not as a new GitHub account's first handle (`isAdminHandle`). The account that holds one keeps it. To give a free one to an account, set its handle in D1 (RUNBOOK) |
| `RUNNER_ALARM_DELAY_MS` | var, unset | 0 | Ms between a Runner's alarms. The API tests set an hour and step the alarms by hand (`runDurableObjectAlarm`) |

The crons, `0 23 * * FRI` and `0 0 * * SAT`, start and make the weekly championships ([Cron](#cron)). The D1 and KV ids are the production ones; `wrangler dev` and the tests keep to local storage. Never mark a binding `remote`: the tests (`@cloudflare/vitest-pool-workers` honors it; `vitest.config.ts` also sets `remoteBindings: false`) and `wrangler dev` would then read and write production data. `.ttf` imports are `Data` (the share cards' font).

## Migrations and seed

Run from `apps/api`:

| Script | Does |
| --- | --- |
| `bun run migrate:local` / `migrate:remote` | `wrangler d1 migrations apply asmbots` on local or production D1 |
| `bun run seed:local` / `seed:remote` | The launch seed: the roster's bots (less test bots) into D1 and R2; showcase bots enter the melee hill. The duel hills are built one challenge at a time, each rated as a Glicko-2 period, so the seeded entries start with ratings. It also makes the next week's championships, one a class, so there are some to enter before the first cron. Migrate first; running it again adds nothing. Flags after `--local` go to wrangler: `bun run scripts/seed.ts --local --persist-to <dir>` seeds that storage. |
| `bun run scripts/backfill-rounds.ts --local` / `--remote` | Writes each round into the result of a match stored without them, from its replay in R2, so `/api/stats` counts its deaths and cycles. Seeds before 2026-09-27 kept only the points; production was backfilled that day (376 matches). A replay whose result hash is not the match's is skipped; running it again changes nothing. |
| `bun run scripts/backfill-version-stats.ts --local` / `--remote` | Adds the `match_entrants` rows (migration 0017) of every finished match stored before the migration, 2,000 matches a statement (D1 gives a migration 30 s) with a 3 s rest between and retries while D1 answers "overloaded" (7429), from the first match without entrants, so `version_stats` and `version_days` count them; then checks every version's kept totals against its rows summed again and exits 1 if any is off. Rows there already stay; running it again changes nothing. Production was backfilled 2026-12-19 (65k matches). Run it after applying 0017 to any database that has matches. |

A new migration is the next `src/db/migrations/NNNN_name.sql`; never edit one that has shipped. Queries are typed prepared statements in `src/db/queries.ts` (no ORM).

## Routes

Every error is the protocol shape `{ error: { code, message } }` with an `X-Request-Id` header.

Rate limits (`src/rate-limit.ts`, fixed one-minute windows in KV) count a signed-in user by user id and anyone else by address: an IPv4 address, or the /64 of an IPv6 one (`clientNet`), since one subscriber holds a whole /64. Past one, the answer is 429 `rate_limited` with `Retry-After`; every limited answer carries `X-RateLimit-Limit` and `X-RateLimit-Remaining` (the tightest limit's).

| Requests | Per minute |
| --- | --- |
| Every write (`POST`, `PUT`, `PATCH`, `DELETE`) | 60 |
| `POST /api/assemble` | 30 |
| `POST /api/bots` and every `POST` under it (import, versions) | 20 |
| `POST /api/replays` | 10 |
| Every `/api/auth/*` request but `GET /api/auth/methods`, reads too (a GitHub sign-in is two) | 10 |
| `POST /api/hills/:slug/submit`: submissions made (201) only, so a refused one costs nothing | 5 an hour |
| `POST /api/tournaments`: tournaments made (201) only | 5 an hour |
| `POST /api/auth/recover`, by address whoever is signed in | 5 an hour |
| `POST /api/me/email/verify` | 3 an hour |
| `POST /api/ai/chat`: turns that ran (200) only; each turn's cost also counts against the day's caps in dollars (`src/ai/spend.ts`, KV `ai:spend:<day>` and `ai:spend:<day>:u:<user>`) | 30 an hour |

What guards a password or makes an account is counted in D1 instead (`takeBudget`, table `auth_budgets`): one statement adds and reads back, so of a burst of requests at once only the limit get through, which a KV count cannot promise. Each is counted before the work it guards and given back when the work was no abuse (the password was right, the username was taken).

| Budget | Counts | Limit |
| --- | --- | --- |
| `login-ip` | `POST /api/auth/login`: sign-ins tried from one address, the right password not counted | 10 in 10 minutes |
| `login-name` | wrong passwords for one username, from every address; it counts for a username nobody has too, so the answer says nothing. A browser the account has signed in from before is not held by it (see below) | 30 an hour |
| `login-device` | wrong passwords from one such browser | 10 an hour |
| `password` | wrong current passwords on `POST /api/me/password` and `/email`, a user | 5 in 15 minutes |
| `signup`, `signup-day` | `POST /api/auth/signup`: accounts one address makes | 3 an hour, 10 a day |
| `recover-account` | reset links one account is mailed, whoever asks (past them the answer is still 202) | 3 in 30 minutes |
| `email-change` | `POST /api/me/email`: new addresses a user sets, each mailed a link | 5 an hour |
| `mail-to` | verification links one address is mailed, whichever accounts name it | 3 an hour |

The audit log (D1 `audit`: `id, user_id, action, target, at`) gets a row in the same batch as each change: `bot.create` (per imported bot too), `bot.update`, `bot.version` (target `<bot id>/v<n>`; a save of the same bytes makes none), `bot.delete`, `hill.submit` (target the submission id), `tournament.create` and `tournament.enter` (target the tournament id), `token.create` and `token.delete` (target the API token id), `password.change`, `password.reset`, `email.change`, and `email.verify` (target the user's id; `src/db/credentials.ts`) (`auditInsert` in `src/db/queries.ts`).

### Sign-in and sessions (`src/auth`)

GitHub OAuth through `arctic`. The redirect URI is the OAuth app's registered callback, so the dev app's is `http://localhost:5173/api/auth/github/callback` and production's is the site's. A session is a random id in the signed cookie `__Host-session` (HttpOnly, Secure, SameSite=Lax, 30 days) and `{ userId, createdAt, ua }` in KV at `sess:<id>` with the same TTL. A route that needs someone uses the `requireUser` middleware; `viewerId(c)` is the signed-in user or null.

CSRF: no token. SameSite=Lax keeps the cookie off every cross-site request but a top-level GET, and no GET changes state. A write whose `Origin` is neither the site nor `APP_ORIGIN` is 403. A write with no `Origin` (the CLI, scripts) is allowed, but its cookie counts for nothing, since every browser sends `Origin` on a write. The reasoning is in `src/auth/session.ts`.

API tokens (`src/auth/token.ts`): a script or an AI agent (the CLI's `asmbots login`) signs in with `Authorization: Bearer asmb_<64 hex>`, a personal token its user made on the settings page (`POST /api/me/tokens`). D1 `api_tokens` keeps the token's SHA-256 and its first 12 characters, never the token, which the create answer shows once. `loadSession` takes a token when there is no cookie session, on a write with no `Origin` too; the session is `{ id: 'token:<token id>', userId, createdAt, ua, via: 'token' }`, and rate limits count it by user like any. A token that is not one, or was revoked, is 401 `the api token is not valid` at once, not a request from nobody. `last_used_at` moves at most once an hour, after the response (`waitUntil`). A token acts as its user but for what only a person on the site may do (`refuseToken`, 403 `sign in on the site to do this`): `/api/me/tokens`, `DELETE /api/me`, `/api/auth/*`, `/api/admin/*`. No browser sends an `Authorization` header on its own, and CORS lets no other site set one, so the CSRF reasoning holds.

### Password sign-in (`src/auth/local.ts`)

An account may sign in with a username and a password instead of GitHub. The username is the account's handle (3..24 of `[a-z0-9-]`, as `PATCH /api/me` takes one); the account is onboarded from the start. The session is the same one GitHub sign-in starts.

Email is optional. **An account with no email, or with one it has not verified, cannot recover a forgotten password: nobody can reset it, and the account is lost with the password.** The sign-up page and the settings page say so. Only a verified email recovers an account: an address proves nothing until its mailed link is opened.

- **Passwords** (`passwordProblem` in `@asmbots/protocol`, the same rules in the browser and here): 15..128 Unicode code points of the password's NFKC form (`normalizePassword`), the form that is hashed, so a combining mark, a fullwidth letter, or a ligature counts as what it stands for and cannot pass a rule the stored password would fail. 15, not 8: an account here has a password and no second factor, and NIST SP 800-63B-4 asks 15 of a single-factor password. No rule but length and what a guesser tries first: not one piece repeated, not a run of a keyboard or a count, not one of a short list of common ones, not the username or the email, nor either with fewer than 15 of its own beside it (all read lowercase, with spaces and `.`, `_`, `-` taken out). Hashing: see [Password hashing](#password-hashing).
- **A password account and a GitHub account never join.** D1 `password_credentials` has a row for a password account only, whose `github_id` is null; GitHub sign-in finds its user by `github_id` alone. No password route reads `users.email` (GitHub's address). A username someone has, of either kind, is 409 at sign-up; a GitHub login the same as a password account's username gets its own user and a suffixed handle, as before; an email the same as a GitHub account's is just an address, and recovers only the password account that verified it. There is no way to add a password to a GitHub account, or GitHub to a password account.
- **Mailed links** (D1 `auth_tokens`): a token is 32 random bytes, in the link after `#` (so in no log and no `Referer`), kept as its SHA-256. It works once (its row is deleted as it is used, in the statement that reads it), until it expires (a verification a day, a reset half an hour), and only while the account's email is the address it went to. A new email voids them all; a new password voids the reset links. A link opens `SITE_URL`, never a host or an origin the request names.
- **One answer.** Sign-in answers 401 `wrong username or password` for a wrong password, no such username, and a GitHub account's handle, after the same password check. `/recover` answers 202 `{}` whatever its `login` names, and does its work after it has answered. Sign-up does say a username is taken: handles are public at `/u/:handle`.
- **Sessions.** Signing in starts a new session in place of the browser's. A new password ends every session of the account (and gives the browser that changed it a new one; a reset gives none, the user signs in). It does so for sure, at once and everywhere: a password session keeps the `password_set_at` it signed in with (`pw`), and `loadSession` reads the account's from D1 at each request and drops the session when the two differ (or the account has no password any more). So a session the KV list missed, or one a sign-in with the old password wrote beside the change, ends too; nothing waits on KV's lag. It costs a password session one D1 read a request; a GitHub session none. A reset also revokes the account's API tokens: whoever had the account may have made one. A password change keeps them.
- **Lockout.** The count of wrong passwords for a username is one anyone can run out, to stop guessers from many addresses. So that this locks out the guesser and not the owner, a password sign-in leaves a signed cookie (`known_browser`, `<user id>.<random>`, a year, sent to `/api/auth` only) that signs nobody in: a sign-in for that account from that browser is counted on the browser's own budget instead. An owner with no such browser waits out the hour.
- **Reset links.** Up to three in half an hour, and a new one does not void the others (a verification link does): asking for links in someone's name puts working links in their inbox, and cannot void theirs. Using one voids the rest.
- **Mail** (`src/mail`): plain text only. `EMAIL` (Cloudflare Email Service) and `MAIL_FROM` send it in production; with neither, mail is off: `GET /api/auth/methods` says `mail: false`, an account may hold no email (400 at sign-up for one), and `/recover` is 503. `MAIL_TRANSPORT=test`, on localhost only, keeps each message in KV (`mail:test:<to>`) and logs it, so `wrangler dev` shows the link to click and the tests read it; no mail leaves.

### Password hashing

`src/auth/password.ts`: **scrypt** (RFC 7914), the runtime's own (`node:crypto`'s, BoringSSL), with `nodejs_compat` set in `wrangler.jsonc`. N = 2^14, r = 8, p = 5, a 16-byte random salt, a 32-byte key: one of the parameter sets of equal strength in the [OWASP Password Storage Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html#scrypt). Stored as a PHC string, `$scrypt$ln=14,r=8,p=5$<salt>$<key>` (unpadded base64). A stored hash that asks for more than 32 MiB or twice today's work is nobody's, so a row cannot stall the Worker; one at another cost within that is checked and hashed again at today's on its next sign-in (only if the stored hash is still the one checked). The comparison is constant time, and a sign-in for no account runs the same scrypt against a dummy hash.

Why this one, measured 2026-10-13 in workerd 1.20260921 (`wrangler dev --local`, compatibility date 2026-08-15, Apple silicon; a probe Worker and the API itself):

| Option | Result |
| --- | --- |
| Argon2id (OWASP's first choice) | Not in the runtime: `node:crypto` there has no `argon2`, Web Crypto none. A WebAssembly build would be a new dependency to vet, slower than native, and no smaller. scrypt is OWASP's pick when Argon2id is not there |
| scrypt N = 2^17, r = 8, p = 1 | 207 ms, but 128 MiB of memory: a whole isolate's |
| scrypt N = 2^16, r = 8, p = 2 | 185 ms, 64 MiB: half an isolate's, too much beside the app |
| scrypt N = 2^15, r = 8, p = 3 | Fails at the runtime's 32 MiB default `maxmem` |
| **scrypt N = 2^14, r = 8, p = 5** | **118 ms, 16 MiB** |
| scrypt N = 2^13, r = 8, p = 10 | 103 ms, 8 MiB |
| PBKDF2-SHA256 (Web Crypto) | Not memory-hard, so a guess on a GPU costs far less than it does here. Cloudflare's production runtime is reported to refuse more than 100,000 iterations a call, under OWASP's 600,000; local workerd took 600,000 in 43 ms, so the cap cannot be tested here |

It is scrypt itself: RFC 7914's test vectors 2 and 3 check out in the runtime (a test keeps vector 3).

Costs, the API under `wrangler dev --local` with this config: a sign-in 110 to 140 ms (p25 to p75 of 25), the same for a wrong password and for a username nobody has (113 and 119 ms at p50: no timing difference to read); a sign-up 164 ms. scrypt runs on the isolate's one thread: four sign-ins at once took 735 ms, one after another, so an isolate holds one 16 MiB block at a time, and a burst of sign-ins on one isolate queues. Each request that hashes costs about 120 ms of CPU (a sign-in, a sign-up, a reset; a password change, two). **That needs the Workers Paid plan** (Standard: 30 s of CPU a request by default); the Free plan's 10 ms a request would fail every one. The budgets cap what one address spends (10 sign-ins in 10 minutes). At Standard's price, a million sign-in attempts are about 120 million CPU ms, a few dollars. Production CPUs may be slower than this machine: measure a sign-in after the first deploy (`wrangler tail`, the request's CPU time), and lower p (not N) if it is far over 200 ms.

Beside the session the API sets `signed_in=1`, a cookie the page can read that proves nothing: the web app asks `GET /api/me` only when it is there, so a signed-out visit makes no request and logs no 401.

In dev, sign in from a browser that keeps a Secure cookie on `http://localhost` (Chrome, Firefox).

Test sign-in: with the var `DEV_FAKE_AUTH=1` (`wrangler dev --var DEV_FAKE_AUTH:1`), a request to localhost never goes to GitHub. `/api/auth/github` returns straight to the callback, which signs in `e2e-tester`, or the login `?as=` names. Any other host ignores the var, and `wrangler dev` gives each request the production route's host (`asmbots.io`) unless it runs with `--local-upstream localhost:<port>`. The web e2e (`apps/web/e2e/account.spec.ts`, `hills.spec.ts`) runs on it: Playwright starts `wrangler dev` on :8788 with its own storage in `.wrangler/e2e`, emptied, migrated, and seeded each start, and `RUNNER_ALARM_DELAY_MS=300`, so a spec can watch a submission's progress.

| Method and path | Answers |
| --- | --- |
| `GET /api/health` | `{ ok, version, isa, uptime, since }`: `uptime` is whole seconds since `since`, when this version went up (its upload, from `CF_VERSION_METADATA`; `wrangler dev`'s start locally; this isolate's first answer without one). Touches no storage binding |
| `GET /api/auth/github?returnTo=/path` | 302 to GitHub, with the state (and `returnTo`, a local path) in 10-minute cookies |
| `GET /api/auth/github/callback` | Checks the state, trades the code, makes or refreshes the user by `github_id` (first handle: the login, else login plus a suffix), starts a session, 302 to `returnTo` or `/?signed-in=1`; 400 on a bad state or code |
| `POST /api/auth/logout` | Ends the session (KV and cookie); 204 |
| `GET /api/auth/methods` | `{ github, password, signup, mail }`: the ways to sign in that are on. `signup`: new password accounts; `mail`: the server sends mail, so an account may have an email and recover with it |
| `POST /api/auth/signup` | `{ username, password, email? }` → 201 `{ user, onboarded: true }`, signed in. 400 for a username `handleProblem` refuses or `ADMIN_HANDLES` names, a password `passwordProblem` refuses, an address that is not one, or any email when mail is off; 409 `<username> is taken`; 503 when `PASSWORD_AUTH` closes it. With an email, a verification link goes to it |
| `POST /api/auth/login` | `{ username, password }` → `{ user, onboarded }`, signed in. 401 `wrong username or password` whatever is wrong; 429 with `Retry-After` past the wrong-password limits, for the right password too |
| `POST /api/auth/recover` | `{ login }`, a username or an email → 202 `{}` always. The account's verified email, when it has one, is mailed a reset link. 503 when mail is off |
| `POST /api/auth/reset` | `{ token, password }`: a reset link's token and the new password → 204; every session of the account ends, its API tokens are revoked, and its verified email is told. 400 `the link is not valid or has expired: ask for a new one` for a token that is wrong, used, or old; 400 for a password `passwordProblem` refuses, which leaves the link good |
| `POST /api/auth/verify-email` | `{ token }`: a verification link's token → 204, the address verified. 400 as `/reset`; 409 when another account verified the address first |
| `GET /api/me/credentials` | `{ method, email, emailVerified, mail }`: `github` or `password`, and a password account's own email. Cookie sessions only, as every route below |
| `POST /api/me/password` | `{ current, password }` → 204: every session of the account ends, this browser gets a new one, and the verified email is told. 403 `the current password is wrong`; 409 for a GitHub account |
| `POST /api/me/email` | `{ email, password }`, `email` an address or null for none → `{ method, email, emailVerified, mail }`. The address starts unverified and is mailed its link; the one before, when verified, is told; every link the account had is void. 403 for a wrong password; 409 for a GitHub account |
| `POST /api/me/email/verify` | Mails the verification link again → 202 `{}`. 400 with no email, 409 when it is verified |
| `GET /api/me` | `{ user, onboarded }` for the signed-in user; 401 otherwise. `onboarded` is false until the user picks a handle |
| `PATCH /api/me` | `{ handle?, anonymous? }` (at least one, 400 otherwise). `anonymous` hides the GitHub name, login, and avatar from every public `User` (`/api/me` still has them, and says `anonymous`). `handle`: 3..24 of `[a-z0-9-]`, lowercased, no hyphen first, last, or doubled, not reserved (`admin api system roster docs hills arena deleted`), and not one of `ADMIN_HANDLES` unless the user holds it already, 400 otherwise; 409 when someone has it in any case. Marks the user onboarded → `{ user, onboarded }` |
| `GET /api/me/bots` | `{ bots: [{ bot, latest }] }`: the signed-in user's bots, every visibility, the latest change first; `latest` is the newest version without its source. `?class=lightweight\|middleweight\|heavyweight\|super-heavy` keeps the bots whose latest size is in that class (400 for any other) |
| `PATCH /api/me/bots` | `{ ids, visibility }` (1 to `MAX_BOTS_PER_USER` ids): one visibility for many of the user's bots, one batch of two statements whatever their number (`json_each`), an audit row each → `{ bots }`, the ones it changed; an id not theirs, or deleted, is left out. So a change at scale stays under the 60-a-minute write limit |
| `POST /api/me/bots/delete` | `{ ids }`: deletes many as `DELETE /api/bots/:id` does one, the same way → `{ deleted }`, their ids |
| `GET /api/me/bots/arena` | `{ bots: [{ bot, strategy, bytes, updatedAt, best, visibility }] }`: the signed-in user's bots, every visibility, as `GET /api/bots` lists every player's public ones (machine code from R2, best hill place) and in its order, the best first. Not cached (`Cache-Control: private, no-store`). The arena's `my bots` lists them |
| `GET /api/me/audit?limit=` | `{ entries: [{ id, action, target, at }] }`: the signed-in user's audit log, newest first; `limit` 1..100, 50 by default |
| `DELETE /api/me` | Deletes the signed-in account in one D1 batch, then every session it has (KV) → 204. Its bots go with their versions, but a bot with a version on a hill or in a tournament stays so standings keep their shape: owned by the reserved user `deleted`, named and authored `[deleted]`, its sources blanked, 404 to all. What has not started goes: their tournaments not started yet (draft, scheduled), and their entries, and their bots' entries, in anyone's. Their other tournaments, and their entries in them, pass to `deleted`. The audit log, the API tokens, and the editor layouts go, and a password account's credentials and mailed links. The GitHub account can sign up again as a new user, and a password account's username is free |
| `GET /api/me/tokens` | `{ tokens: [{ id, name, prefix, createdAt, lastUsedAt }] }`: the signed-in user's API tokens, newest first; never a token or its hash. Cookie sessions only (403 to a token) |
| `POST /api/me/tokens` | `{ name }` (1..40 characters once trimmed), cookie sessions only → 201 `{ token, secret }`: `secret` is the token (`asmb_` and 64 hex digits), shown this once. 409 past 10 tokens an account. With a `token.create` audit row |
| `DELETE /api/me/tokens/:id` | Revokes one of the signed-in user's tokens at once (cookie sessions only) → 204; 404 when it is not theirs. With a `token.delete` audit row |
| `GET /api/me/layouts` | `{ layouts: [{ id, name, layout, createdAt, updatedAt }] }`: the signed-in user's editor layouts, by name in any case. `layout` is the editor's `{ root, hidden }` as it was sent |
| `POST /api/me/layouts` | `{ name, layout }`: `name` 1..40 characters once trimmed, one line; `layout` an object `{ root, hidden }` of at most 4 KB as JSON (the API checks only its shape: the editor makes a kept layout whole when it reads it). Replaces the one of that name, in any case, which takes the new case → 200 `{ saved, created: false }`; else a new one → 201 `{ saved, created: true }`. 409 for a new one past 24 an account |
| `PATCH /api/me/layouts/:id` | `{ name?, layout? }` (at least one): renames it, keeps a new layout in it, or both → `{ saved, created: false }`. 409 when another of the user's layouts has the name, 404 when it is not theirs |
| `DELETE /api/me/layouts/:id` | 204; 404 when it is not theirs |
| `GET /api/version` | `{ version, isa, live }` (`live`: the `LiveRoom` protocol version) |
| `POST /api/assemble` | `{ source }` → `{ bytes, size, diagnostics, sha256 }`; `bytes: null` when the source has errors |
| `POST /api/ai/chat` | `{ turns: [{ role, text }], source, hill }`, signed in: a turn of the editor's AI mode (PRODUCT_SPEC §3) on Workers AI (`MODEL` in `src/ai/spend.ts`, Gemma 4 26B A4B, thinking off). The model reads a system prompt (the role, the skill's cheat sheet and strategy families from `apps/web/skill/SKILL.md`, then the hill's top 10 with the source of the house's bots in its top 3, 2,500 characters each, `src/ai/competitors.ts`), the conversation (its newest 12,000 characters), and the editor's source (up to 12,000 characters) before the user's last words. It answers with the whole bot in one `asm` code block, not a tool call: a small open model writes one more reliably. The server assembles and lints it; while it has errors or misses the hill's band, it sends them back with the bot for the whole bot again, 3 times at most. Answers `text/event-stream`, one `AiEvent` (`packages/protocol/src/ai.ts`) a `data:` line: `status`, `source` (each version), `text` (the answer's words, plain text), then `done` with the turn's cost or `error`. 401 signed out, 404 for no hill, 429 past the user's day, 503 with no `AI` binding or past the site's day |
| `GET /api/bots` | The public and unlisted bots of every player, not the house's (those are the roster), each at its latest version: `{ bots: [{ bot, strategy, bytes, updatedAt, best, visibility }] }`, `bytes` its machine code in base64 from R2, `best` its best hill place (any version's) or null. A private bot is not listed: its machine code disassembles to its source, so only its owner gets it (`GET /api/me/bots/arena`). The best first (the best hill rank of any version, then the best rating), then the latest changed, at most 500, so a cut keeps the best (PRODUCT_SPEC §0). From KV (`bots:arena:v2`) while younger than 60 s; `Cache-Control: public, max-age=60`. The arena's roster lists them |
| `POST /api/bots` | `{ name, source, visibility? }`, signed in: assembled here (422 with the first error when it does not), made a bot at version 1 (public by default, bytes in R2) → 201 `{ bot, version }`. 409 past 200 bots an account (deleted ones do not count) |
| `PATCH /api/bots/:id` | `{ name?, visibility? }` (at least one), the owner only: 403 to another who can see it, 404 to one who cannot. The slug stays → `{ bot }` |
| `POST /api/bots/:id/versions` | `{ source }`, the owner only: assembled here (422), the next version → 201 `{ bot, version, created: true }`. Bytes the same as the latest version's make none → 200 `{ bot, version: latest, created: false }`. 409 past 100 versions a bot |
| `DELETE /api/bots/:id` | The owner only: soft (`bots.deleted_at`), so hill entries and matches keep their history; the bot is 404 to everyone from then on, its owner too, and frees its place under the 200. 204 |
| `POST /api/bots/import` | `{ bots: [{ name, source, visibility? }] }` (1..50), signed in: each source assembled here and made a bot at version 1 (public by default, bytes in R2) → 201 `{ results }`, one per bot in order: `{ ok: true, bot, version }`, or `{ ok: false, message, diagnostics }` for one that does not assemble. 409 past 200 bots an account |
| `GET /api/bots/:id` | The bot, its owner, its versions (no sources), its hill places, and `fights`: the finished matches of its versions, hills and tournaments, a match once (duels by the indexed `a_version_id`/`b_version_id`, melees by their participants). A private bot is 404 to others, a deleted one to all |
| `GET /api/bots/:id/activity` | What its page's charts read: `{ matches, events, bytes }`. Its finished matches, any version's, hills and tournaments (found as `fights` counts them), newest first, each with its entrants' labels; its hill events, any version's, oldest first, each with its hill's slug, name, and size (index `hill_history_version`); at most 100 of each, the newest. `bytes`: its latest version's machine code from R2, base64, or null. Visible as `GET /api/bots/:id` is |
| `GET /api/bots/:id/versions/:v` | One version, with its source when the bot is public or the reader's |
| `GET /api/bots/:id/og.svg`, `og.png` | Its share card: identicon, name, owner, strategy, size, best place. A public or unlisted bot's; 404 for a private one, to its owner too ([Pages and share cards](#pages-and-share-cards)) |
| `GET /api/hills` | Every hill, its entrant count, and its king |
| `GET /api/hills/overview` | Every hill at a glance, for `/hills` (`src/db/hill-overview.ts`, one D1 batch): each hill's `scores` in rank order (the king's first), its finished `matches` and `challenges`, its `crowns` (submissions that entered at rank 1), `lastAt` (its newest board change or match, null for none), and the 16 newest board changes on any hill, each with its hill and bot. Cached 30 s as the hills are. Registered before `/:slug`, so no hill may take the slug `overview` |
| `GET /api/hills/:slug` | The hill (with its `scoring`, `duel` or `melee`) and its standings, each with its rating's RD (null until a submission or the seed rated it). The king's entry has its `reign`: the submissions it has held rank 1 through, 0 when the latest crowned it (null on every other entry). The Runner writes it with each board: a king that stays reigns one longer, as does a challenger with its bytes that replaced it |
| `GET /api/hills/:slug/matches?bot=&limit=` | Its finished matches, newest first; a match's replay key only for a reader who owns every player bot in it. Every hill read names a player's bot's owner `anonymous` except to that owner and in a king's standing (`hill-privacy.ts`) |
| `GET /api/hills/:slug/og.svg`, `og.png` | Its share card: name, rules, the top 7 of its standings |
| `GET /api/hills/:slug/history?limit=` | `{ events }`, newest first (`limit` 1..100, 20 by default): what each submission did to the board. `entered` (its new rank, and `delta`: its bot's best rank before less the new one, null when the bot had none), `rejected`, `evicted` and `replaced` (the entry's rank before), each with the bot's label |
| `POST /api/hills/:slug/submit` | `{ botVersionId }`, signed in: a version of one of your bots (404 when you may not see it, 403 when it is not yours), its bytes the ones assembled when it was saved. A `melee`-scored hill's job plays one melee of the challenger and every entry, and ranks the board by its points. Refused: a version over the hill's `maxBotBytes` (422), a version on the hill, bytes an entry has (it would take that entry's place and age), a second submission while one is queued or running on that hill (409; a partial unique index backs the check). Makes the `hill_submissions` row and its `hill.submit` audit row in one batch, starts its `Runner` → 201 `{ submissionId, liveRoom }`. A job the Runner refuses is marked `failed` → 409 with the reason |
| `GET /api/hills/:slug/submissions/:id` | `{ submission, bot, progress, matches, events }`: the row (status, score, rank, `needed`: the field score of the lowest entry that stayed, when it did not), its bot version's label, the Runner's `{ done, of, next }` until it has finished (`next`: the bots of the match it is on), its matches in the order played (`<id>-<n>` rows), and its `hill_history` events |
| `GET /api/live/:room` | A spectator's WebSocket to a room: `hill:<hill id>`, or `tournament:<id>` past its draft (404 otherwise). 400 without `Upgrade: websocket`, 403 from another page's `Origin`. Reads no session: anyone may watch |
| `GET /api/tournaments` | `{ tournaments: [{ tournament, entrants, done, of, champion, entryOpen }] }`: running first, then by start time, each with its entrant count, the matches played of the ones its entrants make, its champion's label once it has one (its `bracket` is null: `GET /api/tournaments/:id` has it), and `entryOpen`, whether it takes entries now (open entry, scheduled, its deadline ahead). A tournament has `entry` (`invite` or `open`: how it takes entries, not whether it does now), `entryClosesAt`, `championId`, and `finishedAt`; its `config` may name a bracket's `seeding` (`given`, `rating`) and `thirdPlace` |
| `GET /api/tournaments/:id` | The tournament, its entrants (in the order its matches index once it has started: by seed), and its matches (each with its `key`, the `matchHash`); a draft is 404 to all but its owner |
| `GET /api/tournaments/:id/og.svg`, `og.png` | Its share card: name, kind, state, champion, and a bracket's drawing (`bracketSvg`) or the points so far; 404 for a draft |
| `POST /api/tournaments` | `{ name, kind, entrants, config }`, signed in: `entrants` is `{ entry: 'invite', botVersionIds }` (2..32, a melee 16; your own versions or anyone's public ones, seeded in the list's order) or `{ entry: 'open', closesAt }` (a deadline within 30 days). 422 for more than 10 rounds a match, more than 200,000 cycles a round, a core other than 65,536, or a version over the config's `maxBotBytes`; 404/403 for a version you may not enter; 400 for one named twice. The tournament (`scheduled`), its invited entries, and its `tournament.create` audit row go in one batch → 201 `{ tournament }` |
| `POST /api/tournaments/:id/enter` | `{ botVersionId }`, signed in: a version of one of your bots enters an open tournament until its deadline (409 after it, once it has started, and for an invite or a full one; 422 over its cap). One entry a user: the first is 201, another replaces it → 200 `{ tournamentId, botVersionId, replaced }`. With a `tournament.enter` audit row |
| `POST /api/tournaments/:id/start` | Its owner starts a scheduled tournament once its entries have closed, with 2 bots or more (403 to others and for a championship, 409 otherwise); its `Runner` plays it, and its live room is `tournament:<id>` → 200 `{ tournamentId, liveRoom }`. A job the Runner refuses cancels the tournament: 409 with the reason |
| `GET /api/matches/:id/verify` | A published match to run again (`MatchVerification`): `{ match, inputs }`, the row its standings came from and the inputs its replay stored (each bot's name, bytes, and SHA-256, the config, the seed, the rounds), keyed by the `matchHash` the row stores. Anyone may ask about a tournament's match; a hill match's go only to an owner of every player bot in it, else 403 (`hill-privacy.ts`). 404 for no such match, one not finished, or one whose replay is not stored ([Verification model](#verification-model)) |
| `GET /api/ticker` | The ticker's feed: the latest challenge on any hill (its challenger's `entered` or `rejected`), the last championship to finish and the next (running, else the first scheduled; each with its entrants and champion), and the spectators in the live rooms a page may have open. From KV while it is younger than 30 s; an older one is served while it is read again after the response |
| `GET /api/stats` | The site in numbers (`SiteStats`, PRODUCT_SPEC §12), from `src/db/stats.ts` in one D1 batch: users, bots, versions, matches, rounds, and the deaths, survivals, and cycles of every round a match's result keeps; the bots by size (one that is not public at the next power of two up); a row per day with anything in it; each hill with its counts and king; the records (fastest kill, longest fight, longest reign, most matches, summed from `version_stats`, never from every match's participants). From KV while it is younger than 5 min; an older copy (KV keeps one an hour) is served while it is read again once, after the response (`kv-cache.ts`: a KV lock a minute, one read in flight an isolate); no request skips it. `Cache-Control: public, max-age=60` |
| `GET /api/leaderboard` | Every user ranked (`Leaderboard`, PRODUCT_SPEC §12), from `src/db/leaderboard.ts` in one D1 batch, never from the matches' JSON: each user's living bots of every visibility (count, versions), the biggest and smallest of the public ones, every living bot's server matches (W/T/L, kills, rounds survived, cycles: the sum of its versions' `version_stats` rows, which triggers keep as each match is stored, changed, or deleted; giant kills and the badges' replays, a tournament's match or one off the hills of public bots, from `match_entrants`), hills now (entries, kings, the best rank of a public bot or a king, reign), hill challenges, championships entered and won; ranked by wins, then kings, then matches; the house (`system`) apart with no rank. Each row's badges from `awardBadges` (`@asmbots/protocol` `badges.ts`). From KV while it is younger than 5 min, then served stale while it is read again once (`kv-cache.ts`, as the stats); `public, max-age=60`. `GET /api/users/:handle` carries the user's badges from the same copy |
| `GET /api/admin/stats` | For `ADMIN_HANDLES` only (401 signed out, 403 otherwise): hill submissions and tournaments by status; the job queue, oldest first (50 at most), each job with its Runner's `{ status, done, of, alarms, error }`; and the Durable Objects: Runners (one a submission and a started tournament), the active ones, live rooms (one a hill and a tournament past its draft), those asked for their count, and the rooms with spectators ([Observability](#observability)) |
| `GET /api/championships?limit=` | The championships page's feed: `{ upcoming, schedule, championships }`. `upcoming`: the championships not finished yet, running first, then the soonest, lightest class first. `schedule`: the next eight starts, Fridays 18:00 US Central. `championships`: finished championships as `GET /api/tournaments` has them, the latest to finish first; `limit` 1..100, 20 by default, caps them |
| `GET /api/users/:handle` | 404 for `deleted`. The user (any case) and their public bots (all of them for the user themself; each with `size`, its latest version's bytes; `?class=` filters by weight class as `/api/me/bots` does), their best place on each hill (`bot` null to anyone else when it is not public and not the king), their results in finished championships (W/T/L, and `champion`: the champion the Runner wrote, else the winner of the last match), and `stats` (`db/user-stats.ts`, from `version_stats` and `version_days`): bots, versions, server matches W/T/L, rounds survived, cycles lived, `lastAt`, and a row a day, over every living bot whatever its visibility, for every reader: the leaderboard's numbers. A `User` has `name` and `github` (the login, from each sign-in) unless it is `anonymous` |
| `POST /api/replays` | `{ replay }`: re-simulated (≤ 16 bots, ≤ 10 rounds, ≤ 200k cycles, else 413), result hash checked (422 on a mismatch), stored in R2 → `{ key, url }` |
| `GET /api/replays/:key` | The stored protocol `Replay`. A hill match's goes only to an owner of every player bot in it (`private` cache), else 403; any other is immutable |
| `GET /api/replays/:key/og.svg`, `og.png` | The replay's share card: the core's owner map at the end of its last round beside who won; KV keeps the SVG a day (drawing it runs the round again) |
| `GET /api/pages/og.svg?path=`, `og.png` | The share card of a page the web build describes (`/meta/pages.json`): `/`, `/arena`, a docs page; 404 for any other path |
| any other `/api/*` | 404 `not_found` |
| `GET /sitemap.xml` | The build's sitemap with each hill and each public bot added (`lastmod` its last change), an hour's cache |
| anything else | The SPA from `ASSETS`; a page's HTML with its own head ([Pages and share cards](#pages-and-share-cards)) |

## Pages and share cards

The web app draws in the browser, so a crawler or a link preview that runs no script sees only `index.html`. The Worker writes each page's head into it on the way out (`src/site/`, `HTMLRewriter`): `<title>` (the one the route's `head` writes, so the tab does not change as the app starts), the description, the canonical link, `robots: noindex` for the embeds, a draft, an unlisted bot, and the settings, and the Open Graph and Twitter (`summary_large_image`) tags. The ETag goes, since the body is no longer the file's.

- A page with no data of its own (`/`, `/arena`, `/editor`, `/docs/...`) takes the web build's words from `/meta/pages.json` (`apps/web/src/app/pages.ts`), read once an isolate. An arena link that names bots (`/arena?b=roster:dwarf,roster:imp&seed=7`) says which fight; a bot a browser carries in the fragment reads as `a local bot`.
- A page of data takes its words from D1 or R2: a stored replay (`/arena/<key>`: who won, the bots, the rounds, the seed), a bot (name, owner, strategy, best place), a hill (its king), a tournament (kind, state, champion), a profile. A private bot or a draft says nothing of itself. A lookup that finds nothing, fails, or takes past 1 s gives the route's title and the home page's words.
- Every URL is on `SITE_URL`. The image is the page's card.

Cards (`src/og/`) are SVG strings at 1200 × 630 in the sentinel theme, drawn to PNG at the edge by resvg compiled to WebAssembly (`@resvg/resvg-wasm`, started on the first card an isolate draws) with JetBrains Mono (the kit's Latin subset as TrueType, `src/og/fonts`, OFL) as the only font. KV keeps a PNG a day under the hash of its SVG, so a card whose data changed is drawn again and alike cards share one. A replay's card never changes (a day's HTTP cache); the others change with their data (an hour's). The Worker bundle is about 3.1 MiB, 1.1 MiB gzipped, most of it the renderer; it starts in about 30 ms (`wrangler check startup`).

Who may frame what: an embed (`/embed/*`) answers `Content-Security-Policy: frame-ancestors *`, for other sites' `<iframe>`s; every other page `frame-ancestors 'self'`. The API keeps its own policy.

## Runner

`src/do/runner.ts`, with the job logic in `src/runner/`. One Durable Object per job, named by its id: `hill:<slug>:<submissionId>` for a hill submission, `tournament:<id>` for a tournament. `runnerOf(env, job)` gets its stub. RPC: `start(spec)` (reads what the job needs from D1 and R2, keeps it, sets the first alarm; a Runner that has the job answers its status), `status()`, and `cancel()` (stops before the next match; a hill's board stays as it was).

Storage: `job` (the `JobState`: spec, queue of match specs, matches played, status, alarms, failures), `bots` (each bot version's name and bytes as the job took them), and `result:<spec id>` per match.

Each alarm plays the head of the queue:

1. It tells the job's live room `matchStarted`, with the match's inputs.
2. It plays the match with `@asmbots/tourney` `runMatch`, or reads its result back: from the job's own D1 row (the job was cut off after storing it), or from any row with the same `match_key` (another job played the same inputs). A match longer than `ALARM_BUDGET` (50 M instructions: bots × cycles × rounds, about 5 s of CPU) plays a few rounds an alarm.
3. It stores the replay in R2, then the D1 row (`<submission or tournament id>-<spec id>`), then the state and the result in one Durable Object write, and only then sets the next alarm (`RUNNER_ALARM_DELAY_MS` later; 0 in production).
4. It tells the room `matchFinished` (and a tournament's `standings`) and `progress`.

A tournament job writes its entrants' order as their seeds when it starts (a bracket seeded `rating` orders them by their best hill rating). When the queue is empty the job settles. A hill job writes the new board, its ratings (a Glicko-2 period per submission, `src/runner/rating.ts`), its `hill_history`, and its submission's score and rank in one batch, guarded by `hills.revision` (a board changed meanwhile is read again, and an entry that came onto the hill is fought first). A tournament job writes its champion and `finished_at`, which puts a championship in the championships feed. A `JobError` (bad inputs, a bot the engine refuses) fails the job at once; any other error tries again after 2, 4, 8 … up to 60 s, and fails the job after 5 in a row. A failed hill job marks its submission `failed`; a failed tournament is `cancelled`.

## LiveRoom

`src/do/live-room.ts`. One Durable Object per hill (`hill:<hill id>`) or tournament (`tournament:<id>`), the name `liveRoomName` gives. `GET /api/live/:room` opens a spectator's WebSocket to it. The room uses the hibernation API: it sleeps between events with its sockets open.

- Its Runners call `publish(events)`: `matchStarted` (the match's inputs), `matchFinished` (the stored row), `standings`, `progress`. Each goes to every socket, and the last 20 stay in storage (`recent`) for late joiners.
- A socket opens with `hello` (the room and the protocol version), the `spectators` count, then the backlog. The count goes to all a second after joins and leaves (one alarm, not one message per join).
- `{"type":"ping"}` gets `{"type":"pong"}` from the runtime's auto-response, without waking the room. Any other message closes the socket (1008): spectators only listen.
- 500 sockets a room, 20 from one address (`CF-Connecting-IP`); past either, the socket is accepted and closed at once (1013).
- `spectators()` answers the open sockets: the ticker and the admin stats ask it.

## Cron

`0 23 * * FRI` and `0 0 * * SAT`, the weekly championships (`src/cron.ts`, `src/championship.ts`), one for each weight class and one for open weight (`CHAMPIONSHIP_CLASSES`): they start Fridays at 18:00 US Central (`America/Chicago`), which is 23:00 UTC in daylight time and 00:00 UTC Saturday in standard time, so one of the two runs finds them due. Name the days: Cloudflare counts weekdays from 1, Sunday, so `6` is Friday. Each run starts every championship due (one with fewer than 2 bots is cancelled; a failed start is tried 3 times) and makes next week's five, `weekly-<day>-<class>` (its Central day; the class `lightweight`, `middleweight`, `heavyweight`, `super-heavy`, or `open`), each unless it is there: an open bracket of up to 32, seeded by rating, with a third-place match, under its class hill's rules (`championshipRules`: 10 rounds, 80,000 cycles, the class's sizes and spacing; `main` for lightweight), its matches placed from a fresh CSPRNG seed drawn when it starts (`freshSeed`, written to its config then; the day's seed it is made with, `20261002`, is never played). Each takes entries for six days, until the Thursday 18:00 Central before it, and refuses a bot outside its class's sizes. `GET /api/tournaments` lists a week's five lightest first, open weight last. The tournament list leaves out a championship cancelled with fewer than 2 entries, and any tournament cancelled with none. A championship has no owner; nobody may start one but the cron. Run it on `wrangler dev` with a request to `/cdn-cgi/handler/scheduled?cron=0+23+*+*+FRI` (`/__scheduled` is the SPA's: static assets answer it first).

## Verification model

ARCHITECTURE §7. A client may run anything locally, but standings change only from matches a Runner played itself, from bytes the server assembled when each bot version was saved (in R2 by their SHA-256). No result a client sends counts: `POST /api/replays` runs an uploaded replay again before it stores it, and a stored replay changes no standings.

Every match the server publishes has three records: its D1 row (the result the standings came from: points, survivors, the match's result hash, and each round's), its `match_key` (`matchHash` of the bots' names and bytes, the config, the seed, and the rounds), and its replay in R2 (the inputs, content-addressed by `replayKey`). The engine is deterministic (ISA §5.6), so anyone with the inputs gets the same result, and the web app checks the server in three places:

| Where | Inputs from | Checked against |
| --- | --- | --- |
| A replay page, `/arena/<key>` | `GET /api/replays/:key` | The replay's recorded round hashes |
| A live room (auto-watch) | `matchStarted` | The row `matchFinished` carries |
| `verify` on any published match | `GET /api/matches/:id/verify` | The match's D1 row |

Each check is the same: every bot's bytes against its SHA-256, the key the client computes against the one recorded (another bot, name, setting, or seed is a mismatch even if the result agrees), and each round's result hash; a row the launch seed stored has no rounds, so its one match hash is checked once the last round ends. The chip says `verified` or `mismatch` and why. The server takes no part in the check: it hands over what it ran.

What this does not cover: that a bot is the one a person wrote (names and sources are labels; the hash is of the bytes), and a match of another ISA version (a replay records `x16c-v1`, and the arena refuses others).

## Observability

**Logs.** Every line is one JSON object (`log` in `src/middleware.ts`): `level`, `msg`, and fields. `request` (method, path, status, ms, `requestId`, also the `X-Request-Id` header) for each request; `runner.start`, `runner.match` (kind, job, match, reused, bots, rounds, cycles, ms), `runner.finish`, `runner.cancel`, `runner.step` (a failure: warn while it tries again, error when it gives up), `runner.publish`; `cron`, `championship.start`, `championship.cancel`; `live.socket`, `rooms.count`, `admin.runner`, `analytics.match`; `unhandled` (a 500, with its stack). `observability.enabled` in `wrangler.jsonc` keeps them in Workers Logs.

Follow them live with `wrangler tail`, from `apps/api`:

```sh
./node_modules/.bin/wrangler tail                          # the deployed Worker, every line
./node_modules/.bin/wrangler tail --format pretty          # readable
./node_modules/.bin/wrangler tail --search runner.         # the Runners only
./node_modules/.bin/wrangler tail --status error           # failed requests
```

`wrangler dev` prints the same lines to its terminal. Durable Object logs (`runner.*`, `live.*`) come with the Worker's.

**Analytics Engine.** A Runner writes one data point per match it settles to the dataset `asmbots_matches` (binding `MATCH_ANALYTICS`, `src/analytics.ts`); a write that fails is logged, never the job's failure. Local dev keeps none.

| Column | Holds |
| --- | --- |
| `index1` | The kind: `hill`, `roundrobin`, `bracket`, `melee` (the sampling key) |
| `blob1` | The kind again |
| `blob2` | `played`, or `reused` (its result was stored already) |
| `blob3`, `blob4` | The job id and the match id |
| `double1` | 1: sum it (with `_sample_interval`) for the match count |
| `double2` | Wall time, ms, over all its alarms, storage included |
| `double3`, `double4`, `double5` | Bots, rounds, engine cycles in all |

Query it with the SQL API (`POST https://api.cloudflare.com/client/v4/accounts/<account id>/analytics_engine/sql`, an API token with Account Analytics read):

```sql
SELECT blob1 AS kind, SUM(_sample_interval * double1) AS matches, AVG(double2) AS ms,
  AVG(double3) AS bots
FROM asmbots_matches
WHERE timestamp > NOW() - INTERVAL '1' DAY AND blob2 = 'played'
GROUP BY kind
```

**Admin stats.** `GET /api/admin/stats`, signed in as a handle in `ADMIN_HANDLES`: the jobs by status, the queue with each Runner's report, and the Durable Object counts (see the routes).
