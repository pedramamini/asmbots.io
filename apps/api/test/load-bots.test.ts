/** `loadBots`: a job's bytes from R2, when R2 throttles a read (error 10058) and when it is down. */
import { env } from 'cloudflare:workers'
import { beforeAll, describe, expect, it } from 'vitest'
import { loadBots } from '../src/runner/job'
import { botBytesKey, R2_PAUSES_MS } from '../src/storage'

const THROTTLED = 'get: Reduce your rate of simultaneous reads on the same object. (10058)'
const refs = ['load-a', 'load-b'].map((sha256) => ({ versionId: sha256, name: sha256, sha256 }))

/** The test bucket, the first `failures` gets of each key throttled, and how many it was asked. */
function throttled(failures: number): { bucket: R2Bucket; tries: Map<string, number> } {
  const tries = new Map<string, number>()
  const get = (key: string) => {
    const n = (tries.get(key) ?? 0) + 1
    tries.set(key, n)
    return n <= failures ? Promise.reject(new Error(THROTTLED)) : env.REPLAYS.get(key)
  }
  const bucket = new Proxy(env.REPLAYS, {
    get: (target, key) => (key === 'get' ? get : Reflect.get(target, key, target)),
  })
  return { bucket, tries }
}

describe('loadBots', () => {
  beforeAll(async () => {
    await env.REPLAYS.put(botBytesKey('load-a'), new Uint8Array([1, 2]))
    await env.REPLAYS.put(botBytesKey('load-b'), new Uint8Array([3]))
  })

  it('reads each bot again when R2 throttles it', async () => {
    const { bucket, tries } = throttled(2)
    const bots = await loadBots(bucket, refs)
    expect(bots.map((bot) => [bot.name, ...bot.bytes])).toEqual([
      ['load-a', 1, 2],
      ['load-b', 3],
    ])
    expect([...tries.values()]).toEqual([3, 3])
  })

  it("throws R2's error when every try fails", async () => {
    const { bucket, tries } = throttled(Number.POSITIVE_INFINITY)
    await expect(loadBots(bucket, refs.slice(0, 1))).rejects.toThrow('10058')
    expect([...tries.values()]).toEqual([R2_PAUSES_MS.length + 1])
  })

  it('does not ask again for bytes R2 does not have', async () => {
    const { bucket, tries } = throttled(0)
    const gone = { versionId: 'gone', name: 'gone', sha256: 'load-gone' }
    await expect(loadBots(bucket, [gone])).rejects.toThrow('version gone are missing')
    expect([...tries.values()]).toEqual([1])
  })
})
