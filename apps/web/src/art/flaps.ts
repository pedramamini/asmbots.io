/**
 * The hex band as a split-flap board (DESIGN_SYSTEM §10): its cells turn over all the time, each on
 * its own clock, and land on the byte of the message the board is at. Loaded once the band is on
 * screen. It takes from `HexBand.tsx` types alone: a value would split the art's chunk in two.
 */
import { EGGS } from './eggs'
import type { Message } from './HexBand'

/** One flap: the old byte folds shut, the next one opens. */
const FLAP_MS = 80
/** A turn is this many flaps, at random. */
const FLAPS = [4, 9] as const
/** A cell rests this long between turns, at random. */
const REST_MS = [300, 3200] as const
/** How long the board turns on one message before its cells start to land on the next. */
const MESSAGE_MS = 9000

/** `items` in a random order. */
export function shuffled<T>(items: readonly T[], random: () => number = Math.random): T[] {
  const out = [...items]
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    ;[out[i], out[j]] = [out[j] as T, out[i] as T]
  }
  return out
}

let left: Message[] = []

/**
 * The next message at random, all of them before any comes again. The page's, not the band's: a
 * reader who scrolls away and comes back gets a new one.
 */
function nextEgg(): Message {
  if (left.length === 0) left = shuffled(EGGS)
  return left.pop() as Message
}

/** The byte a cell shows `flaps` before it lands on `byte`: each digit is a reel, 0 to F, in order. */
export function reel(byte: string, flaps: number): string {
  return [...byte]
    .map((digit) => ((Number.parseInt(digit, 16) + 16 - (flaps % 16)) % 16).toString(16))
    .join('')
    .toUpperCase()
}

const between = ([least, most]: readonly [number, number]) => least + Math.random() * (most - least)

interface Cell {
  node: SVGElement
  /** The line it folds on, in the drawing's units. */
  fold: number
  /** The byte its turn lands on. */
  goal: string
  /** When its turn starts. */
  start: number
  /** The flaps in its turn. */
  flaps: number
  /** The flaps of the turn already shown. */
  shown: number
}

/**
 * Keeps a band's cells turning, `nodes` in address order; `compose` makes a message's bytes. The
 * returned stop lands every cell at once.
 */
export function flapBoard(
  nodes: readonly SVGElement[],
  compose: (message: Message) => string[],
): () => void {
  let bytes = nodes.map((node) => node.textContent ?? '00')
  let turnover = performance.now() + MESSAGE_MS

  /** Sets a cell's next turn, after a rest. */
  const rest = (cell: Cell, now: number) => {
    cell.start = now + between(REST_MS)
    cell.flaps = Math.round(between(FLAPS))
    cell.shown = 0
  }
  const cells = nodes.map((node, i) => {
    // A digit is 7 of the drawing's units tall, on its baseline.
    const fold = Number(node.getAttribute('y')) - 3.5
    const cell: Cell = { node, fold, goal: bytes[i] ?? '00', start: 0, flaps: 0, shown: 0 }
    rest(cell, performance.now() - REST_MS[0])
    return cell
  })

  let frame = requestAnimationFrame(function step(now) {
    if (now >= turnover) {
      bytes = compose(nextEgg())
      turnover = now + MESSAGE_MS
    }
    cells.forEach((cell, i) => {
      const at = (now - cell.start) / FLAP_MS
      if (at < 0) return
      if (cell.shown === 0) cell.goal = bytes[i] ?? '00'
      // Half way through a flap the card is edge on, and the next byte is behind it.
      const shown = Math.min(cell.flaps, Math.floor(at + 0.5))
      if (shown !== cell.shown) {
        cell.shown = shown
        cell.node.textContent = reel(cell.goal, cell.flaps - shown)
      }
      if (at >= cell.flaps) {
        cell.node.removeAttribute('transform')
        rest(cell, now)
        return
      }
      const open = Math.max(0.1, Math.abs(Math.cos(at * Math.PI)))
      cell.node.setAttribute('transform', `matrix(1 0 0 ${open} 0 ${cell.fold * (1 - open)})`)
    })
    frame = requestAnimationFrame(step)
  })
  return () => {
    cancelAnimationFrame(frame)
    cells.forEach(({ node }, i) => {
      node.textContent = bytes[i] ?? '00'
      node.removeAttribute('transform')
    })
  }
}
