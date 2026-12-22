import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { inSlices, SLICE_MS } from '../src/art/slices'

/** The frames asked for, run by hand. */
let frames: FrameRequestCallback[] = []
const real = globalThis.requestAnimationFrame
beforeEach(() => {
  frames = []
  globalThis.requestAnimationFrame = (then) => frames.push(then)
})
afterEach(() => {
  globalThis.requestAnimationFrame = real
})
const nextFrame = () => frames.shift()?.(0)

/** A job of `steps` steps, each `ms` long, and how many it has done. */
function job(steps: number, ms: number) {
  const state = { done: 0, finished: false }
  function* work() {
    for (let i = 0; i < steps; i++) {
      const end = performance.now() + ms
      while (performance.now() < end);
      state.done++
      yield
    }
    state.finished = true
  }
  return { state, work: work() }
}

describe('inSlices', () => {
  it('spreads jobs over frames, in order, on one budget', () => {
    const first = job(3, SLICE_MS)
    const second = job(1, 0)
    inSlices(first.work)
    inSlices(second.work)
    expect(frames).toHaveLength(1)
    expect(first.state.done).toBe(0)
    nextFrame()
    expect(first.state.done).toBe(1)
    expect(second.state.done).toBe(0)
    for (let i = 0; i < 6 && frames.length > 0; i++) nextFrame()
    expect(first.state.finished).toBe(true)
    expect(second.state.finished).toBe(true)
    expect(frames).toHaveLength(0)
  })

  it('drops the rest of a job', () => {
    const { state, work } = job(5, SLICE_MS)
    const drop = inSlices(work)
    nextFrame()
    drop()
    nextFrame()
    expect(state.done).toBe(1)
    expect(frames).toHaveLength(0)
  })
})
