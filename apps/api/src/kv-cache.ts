/**
 * Reads a crowd repeats and a few minutes' delay does not hurt (the stats, the leaderboard): kept in
 * KV with when they were read, so every colo shares one copy and the database answers once each
 * `ttlSeconds`, however many ask. No request skips the copy.
 *
 * A copy past its TTL is still served while it is younger than `STALE_FACTOR` TTLs when the caller
 * gives `waitUntil`: the read runs once after the response, not in every request that missed. A
 * lock key in KV keeps other isolates from starting the same read for `LOCK_SECONDS`, and one
 * isolate's requests share its read in flight. Only a key KV no longer has is read in the request.
 */

/** A value as KV keeps it, with when it was read (ms since the epoch). */
interface Kept<T> {
  readonly at: number
  readonly value: T
}

/** How many TTLs KV keeps a copy, to be served stale while it is read again. */
export const STALE_FACTOR = 12

/** How long a read again holds the lock (KV's least TTL): one read a key a minute at most. */
export const LOCK_SECONDS = 60

/** The KV key of `key`'s lock. */
export const lockKey = (key: string) => `${key}:reading`

/** The reads in flight in this isolate, by key. */
const reading = new Map<string, Promise<unknown>>()

/** Runs `make` for `key` once in this isolate at a time; a second caller shares the first's read. */
function readOnce<T>(key: string, make: () => Promise<T>): Promise<T> {
  const running = reading.get(key)
  if (running !== undefined) return running as Promise<T>
  const read = make().finally(() => reading.delete(key))
  reading.set(key, read)
  return read
}

/**
 * The value under `key` while it is younger than `ttlSeconds` as of `now` (ms), else `make`'s, kept
 * for the next read. With `waitUntil`, an older copy is served and read again after the response.
 * KV drops the key after `STALE_FACTOR` TTLs, and never under its 60 s least.
 */
export async function kvCached<T>(
  kv: KVNamespace,
  key: string,
  ttlSeconds: number,
  now: number,
  make: () => Promise<T>,
  waitUntil?: (work: Promise<unknown>) => void,
): Promise<T> {
  const kept = await kv.get<Kept<T>>(key, 'json')
  if (kept !== null && now >= kept.at && now - kept.at < ttlSeconds * 1000) return kept.value
  const read = () =>
    readOnce(key, async () => {
      const value = await make()
      await kv.put(key, JSON.stringify({ at: now, value } satisfies Kept<T>), {
        expirationTtl: Math.max(60, ttlSeconds * STALE_FACTOR),
      })
      return value
    })
  if (kept === null || waitUntil === undefined) return read()
  // Stale: serve it, and read again once, after the response, unless another isolate is.
  if (!reading.has(key) && (await kv.get(lockKey(key))) === null) {
    await kv.put(lockKey(key), String(now), { expirationTtl: LOCK_SECONDS })
    waitUntil(read().catch((error) => console.error(`kvCached ${key}: ${String(error)}`)))
  }
  return kept.value
}
