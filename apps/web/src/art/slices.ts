/**
 * Work that can wait, a little each frame: every job on the page shares one budget, so four plates
 * that start together take four times the frames, not four times the frame.
 */

/** The most of a frame the jobs take, ms: a quarter of a 60 Hz one, half of a 120 Hz one. */
export const SLICE_MS = 4

const jobs: Iterator<unknown>[] = []
let frame = 0

function run(): void {
  const end = performance.now() + SLICE_MS
  frame = 0
  while (jobs.length > 0 && performance.now() < end) {
    if (jobs[0]?.next().done === true) jobs.shift()
  }
  if (jobs.length > 0) frame = requestAnimationFrame(run)
}

/**
 * Runs `job` to its end, a step at a time, after the jobs before it. A step is what it does between
 * two `yield`s: keep it well under `SLICE_MS`. Returns what drops the rest of it.
 */
export function inSlices(job: Iterator<unknown>): () => void {
  jobs.push(job)
  if (frame === 0) frame = requestAnimationFrame(run)
  return () => {
    const at = jobs.indexOf(job)
    if (at >= 0) jobs.splice(at, 1)
  }
}
