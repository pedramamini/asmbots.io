/**
 * `kvCached`: a fresh copy is served; a stale copy is served while it is read again once, after
 * the response (`waitUntil`), however many ask at once; a missing copy is read once in the request
 * for all of an isolate's callers.
 */
import { env } from 'cloudflare:workers'
import { describe, expect, it } from 'vitest'
import { kvCached, lockKey } from '../src/kv-cache'

const TTL = 300

/** A read that counts its calls and answers `value`. */
function counted<T>(value: T) {
  const read = {
    calls: 0,
    make: async () => {
      read.calls++
      await new Promise((resolve) => setTimeout(resolve, 20))
      return value
    },
  }
  return read
}

describe('kvCached', () => {
  it('reads a missing copy once for callers at the same time', async () => {
    const read = counted('new')
    const now = Date.now()
    const answers = await Promise.all(
      Array.from({ length: 5 }, () => kvCached(env.KV, 'kv-cold', TTL, now, read.make)),
    )
    expect(answers).toEqual(Array(5).fill('new'))
    expect(read.calls).toBe(1)
  })

  it('serves a fresh copy without reading', async () => {
    const now = Date.now()
    await env.KV.put('kv-fresh', JSON.stringify({ at: now - 1000, value: 'kept' }))
    const read = counted('new')
    expect(await kvCached(env.KV, 'kv-fresh', TTL, now, read.make)).toBe('kept')
    expect(read.calls).toBe(0)
  })

  it('serves a stale copy and reads it again once, after the response', async () => {
    const now = Date.now()
    await env.KV.put('kv-stale', JSON.stringify({ at: now - (TTL + 1) * 1000, value: 'old' }))
    const read = counted('new')
    const later: Promise<unknown>[] = []
    const answers = await Promise.all(
      Array.from({ length: 5 }, () =>
        kvCached(env.KV, 'kv-stale', TTL, now, read.make, (work) => later.push(work)),
      ),
    )
    expect(answers).toEqual(Array(5).fill('old'))
    await Promise.all(later)
    expect(read.calls).toBe(1)
    expect(await env.KV.get(lockKey('kv-stale'))).not.toBeNull()
    expect(await kvCached(env.KV, 'kv-stale', TTL, now, read.make)).toBe('new')
    expect(read.calls).toBe(1)
  })

  it('reads a stale copy in the request when no one can wait for it', async () => {
    const now = Date.now()
    await env.KV.put('kv-stale2', JSON.stringify({ at: now - (TTL + 1) * 1000, value: 'old' }))
    const read = counted('new')
    expect(await kvCached(env.KV, 'kv-stale2', TTL, now, read.make)).toBe('new')
    expect(read.calls).toBe(1)
  })
})
