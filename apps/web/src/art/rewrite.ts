/**
 * The hex band's rewrites (DESIGN_SYSTEM §10): every few seconds a writer copies the next message
 * over the last one, in a warrior's pattern. Loaded when the first one is due. It takes from
 * `HexBand.tsx` types alone: a value would split the art's chunk in two.
 */
import { EGGS } from './eggs'
import type { Message } from './HexBand'
import { WRITERS } from './writers'

const WRITE_MS = 2600
const FLASH_MS = 260

/** `items` in a random order. */
export function shuffled<T>(items: readonly T[], random: () => number = Math.random): T[] {
  const out = [...items]
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    ;[out[i], out[j]] = [out[j] as T, out[i] as T]
  }
  return out
}

/** Deals from `items` at random, all of them before any comes again. */
function dealer<T>(items: readonly T[]): () => T {
  let left: T[] = []
  return () => {
    if (left.length === 0) left = shuffled(items)
    return left.pop() as T
  }
}

// The page's, not the band's: a reader who scrolls away or comes back gets the next message.
const nextEgg = dealer(EGGS)
const nextWriter = dealer(Object.values(WRITERS))

/**
 * Writes the next message, as the bytes `compose` makes of it, into a band's cells, in address
 * order; `done` runs once the last has settled. A cell flashes bright as it is written. The returned stop finishes the write at once.
 */
export function rewrite(
  cells: readonly SVGElement[],
  cols: number,
  compose: (message: Message) => string[],
  done: () => void,
): () => void {
  const bytes = compose(nextEgg())
  const when = nextWriter()(cols, cells.length / cols, Math.random)
  const order = cells.map((_, i) => i).sort((a, b) => (when[a] ?? 0) - (when[b] ?? 0))
  let written = 0
  let settled = 0

  /** Writes the cells due by `write`, then calms those written by `settle`, both 0 to 1. */
  const advance = (write: number, settle: number) => {
    for (; written < order.length && (when[order[written] as number] ?? 0) <= write; written++) {
      const i = order[written] as number
      const cell = cells[i] as SVGElement
      cell.textContent = bytes[i] ?? '00'
      cell.style.fill = 'var(--text-bright)'
      cell.style.fillOpacity = '1'
    }
    for (; settled < written && (when[order[settled] as number] ?? 0) <= settle; settled++) {
      cells[order[settled] as number]?.removeAttribute('style')
    }
  }

  const start = performance.now()
  let frame = requestAnimationFrame(function step(now) {
    const spent = now - start
    advance(spent / WRITE_MS, (spent - FLASH_MS) / WRITE_MS)
    if (settled < order.length) frame = requestAnimationFrame(step)
    else done()
  })
  return () => {
    cancelAnimationFrame(frame)
    advance(1, 1)
  }
}
