/**
 * The hex band as a split-flap board (DESIGN_SYSTEM §10): every cell turns over, each starting and
 * landing at its own time, until the board shows a message; it holds that still, then turns to the
 * next. Loaded once the band is on screen. It takes from `HexBand.tsx` types alone: a value would
 * split the art's chunk in two.
 */
import { EGGS } from './eggs'
import type { Message } from './HexBand'

/** One flap: the old byte folds shut, the next one opens. */
const FLAP_MS = 80
/** A cell's turn is this many flaps, at random. */
const FLAPS = [6, 14] as const
/** The board's turn, from its first cell's start to its last one's landing. */
export const TURN_MS = 2500
/** How long the board holds a message still between turns. */
export const HOLD_MS = 15_000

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
 * reader who scrolls away and comes back is not dealt the same ones over.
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

/** A cell's part in a turn: when it starts, ms into it, and its flaps. It lands inside the turn. */
export function cellTurn(random: () => number = Math.random): { start: number; flaps: number } {
  const [least, most] = FLAPS
  const flaps = least + Math.floor(random() * (most - least + 1))
  return { start: random() * (TURN_MS - flaps * FLAP_MS), flaps }
}

interface Cell {
  node: SVGElement
  /** The line it folds on, in the drawing's units. */
  fold: number
  /** When it starts, ms into the board's turn. */
  start: number
  /** The flaps in its turn. */
  flaps: number
  /** The flaps of the turn already shown; one past `flaps` once it has landed. */
  shown: number
}

/**
 * Turns a band's cells over, `nodes` in address order, to the message they hold, then to another
 * after each hold; `compose` makes a message's bytes. The returned stop lands every cell at once.
 */
export function flapBoard(
  nodes: readonly SVGElement[],
  compose: (message: Message) => string[],
): () => void {
  let bytes = nodes.map((node) => node.textContent ?? '00')
  const cells = nodes.map(
    // A digit is 7 of the drawing's units tall, on its baseline.
    (node): Cell => ({
      node,
      fold: Number(node.getAttribute('y')) - 3.5,
      start: 0,
      flaps: 0,
      shown: 0,
    }),
  )
  let frame = 0
  let hold: ReturnType<typeof setTimeout> | undefined

  const turn = () => {
    for (const cell of cells) Object.assign(cell, cellTurn(), { shown: 0 })
    // From the first frame, not from now: a hidden tab draws none until its reader is back.
    let began: number | undefined
    frame = requestAnimationFrame(function step(now) {
      began ??= now
      const into = now - began
      cells.forEach((cell, i) => {
        const at = (into - cell.start) / FLAP_MS
        if (at < 0 || cell.shown === cell.flaps + 1) return
        if (at >= cell.flaps) {
          cell.shown = cell.flaps + 1
          cell.node.textContent = bytes[i] ?? '00'
          cell.node.removeAttribute('transform')
          return
        }
        // Half way through a flap the card is edge on, and the next byte is behind it.
        const shown = Math.floor(at + 0.5)
        if (shown !== cell.shown) {
          cell.shown = shown
          cell.node.textContent = reel(bytes[i] ?? '00', cell.flaps - shown)
        }
        const open = Math.max(0.1, Math.abs(Math.cos(at * Math.PI)))
        cell.node.setAttribute('transform', `matrix(1 0 0 ${open} 0 ${cell.fold * (1 - open)})`)
      })
      if (into < TURN_MS) {
        frame = requestAnimationFrame(step)
        return
      }
      hold = setTimeout(() => {
        bytes = compose(nextEgg())
        turn()
      }, HOLD_MS)
    })
  }
  turn()

  return () => {
    cancelAnimationFrame(frame)
    clearTimeout(hold)
    cells.forEach(({ node }, i) => {
      node.textContent = bytes[i] ?? '00'
      node.removeAttribute('transform')
    })
  }
}
