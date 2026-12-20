/**
 * `bun run scripts/backfill-version-stats.ts --local | --remote` (in `apps/api`): adds the
 * `match_entrants` rows of every finished match stored before migration 0017, `CHUNK` matches a
 * statement (D1 gives a statement, and a migration, 30 s; prod's 65k matches take longer). Its
 * triggers then move `version_stats` and `version_days`. A row there already stays (INSERT OR
 * IGNORE), so running it again changes nothing, and matches stored meanwhile are counted once.
 * At the end it checks every version's kept totals against its rows summed again. Flags after
 * `--local` go to every wrangler command, as for the seed.
 */
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const [where, ...flags] = process.argv.slice(2)
if (where !== '--local' && where !== '--remote') {
  console.error(
    'usage: bun run scripts/backfill-version-stats.ts --local [--persist-to <dir>] | --remote',
  )
  process.exit(2)
}

/** Matches a statement: ~0.2 s locally, a few seconds on D1. */
const CHUNK = 2000

const wrangler = fileURLToPath(new URL('../node_modules/.bin/wrangler', import.meta.url))
const cwd = fileURLToPath(new URL('..', import.meta.url))

/** The rows of `sql`, run by wrangler. */
function query<T>(sql: string): T[] {
  const out = execFileSync(
    wrangler,
    ['d1', 'execute', 'asmbots', '--json', '--command', sql, where as string, ...flags],
    { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
  )
  return (JSON.parse(out) as { results: T[] }[])[0]?.results ?? []
}

const [{ last } = { last: 0 }] = query<{ last: number | null }>(
  'SELECT COALESCE(MAX(rowid), 0) AS last FROM matches',
)
console.log(`backfill: matches up to rowid ${last}, ${CHUNK} a statement`)
for (let after = 0; after < (last ?? 0); after += CHUNK) {
  const started = Date.now()
  query(
    `INSERT OR IGNORE INTO match_entrants SELECT * FROM match_entrant_facts
     WHERE match_rowid > ${after} AND match_rowid <= ${after + CHUNK}`,
  )
  console.log(`  rowid ${after + 1}..${after + CHUNK}: ${Date.now() - started} ms`)
}

const [missing] = query<{ n: number }>(
  `SELECT COUNT(*) AS n FROM matches m WHERE m.result_json IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM match_entrants e WHERE e.match_id = m.id)`,
)
const [drift] = query<{ n: number }>(
  `SELECT COUNT(*) AS n FROM (
     SELECT * FROM (SELECT * FROM version_stats EXCEPT SELECT * FROM version_stats_facts)
     UNION ALL SELECT * FROM (SELECT * FROM version_stats_facts EXCEPT SELECT * FROM version_stats)
     UNION ALL SELECT version_id, day, matches, wins, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0 FROM (
       SELECT version_id, day, COUNT(*) AS matches, SUM(won) AS wins FROM match_entrants
         WHERE day IS NOT NULL GROUP BY version_id, day
       EXCEPT SELECT * FROM version_days))`,
)
console.log(`backfill: ${missing?.n} finished matches without entrants, ${drift?.n} versions off`)
if (missing?.n !== 0 || drift?.n !== 0) process.exit(1)
