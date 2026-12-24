/**
 * Where R2 keeps what the API stores: content-addressed, so an object never changes. And the KV
 * keys of what the API caches.
 */
import { parseReplay, type Replay, replayKey } from '@asmbots/protocol'

/** The pauses between the tries of an R2 call, ms: five tries, about 1.5 s of waiting at most. */
export const R2_PAUSES_MS: readonly number[] = [100, 200, 400, 800]

/**
 * What the R2 call `run` answers, tried again after a pause when it fails: R2 now and then answers
 * an internal error (10001, prod 2026-12-20) or throttles one object (10058, "Reduce your rate of
 * simultaneous reads on the same object", prod 2026-12-24: three hill challenges and a version save
 * answered 500), and a try with no pause meets the same throttle. `run` must be safe to repeat: a
 * get, or a put at a content-addressed key. The last try's error is thrown.
 */
export async function retryR2<T>(run: () => Promise<T>): Promise<T> {
  for (const pause of R2_PAUSES_MS) {
    try {
      return await run()
    } catch {
      // Half the pause at least, the rest random, so calls that failed together part.
      await new Promise((done) => setTimeout(done, pause * (0.5 + Math.random() / 2)))
    }
  }
  return run()
}

/** A replay, by its `replayKey`. */
export function replayObjectKey(key: string): string {
  return `replays/${key}.json`
}

/** The replay stored under `key`, or null. */
export async function getReplay(bucket: R2Bucket, key: string): Promise<Replay | null> {
  const object = await bucket.get(replayObjectKey(key))
  return object === null ? null : parseReplay(await object.json())
}

/**
 * Stores `replay` of a match the server ran itself, unless the bucket has its key already: the
 * key names the inputs, so what is there is the same match. Returns the key.
 */
export async function putReplay(bucket: R2Bucket, replay: Replay): Promise<string> {
  const key = await replayKey(replay)
  const objectKey = replayObjectKey(key)
  if ((await bucket.head(objectKey)) === null) {
    await bucket.put(objectKey, JSON.stringify(replay), {
      httpMetadata: { contentType: 'application/json; charset=utf-8' },
    })
  }
  return key
}

/** A bot version's machine code, by its SHA-256. */
export function botBytesKey(sha256: string): string {
  return `bots/${sha256}.bin`
}

/** The machine code a list of bots read last, by SHA-256, in KV: `public`, or an owner's id. */
export function botCodeKey(list: string): string {
  return `bots:code:${list}`
}

/** How long KV keeps `botCodeKey`, s: a day after the list last had a new version. */
export const BOT_CODE_TTL_SECONDS = 86_400

/** A replay's share card, as SVG, in KV, by the replay's key. */
export function ogCacheKey(key: string): string {
  return `og:${key}`
}

/** A share card's PNG, in KV, by the SHA-256 of its SVG. */
export function pngCacheKey(svgSha256: string): string {
  return `og:png:${svgSha256}`
}

/** What a response for an object that never changes may be cached as. */
export const IMMUTABLE = 'public, max-age=31536000, immutable'
