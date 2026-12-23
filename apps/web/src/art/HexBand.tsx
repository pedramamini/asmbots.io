import { cx, useReducedMotion } from '@asmbots/ui'
import { useEffect, useRef } from 'react'
import { useSeen } from '../features/arena/demo/seen'

/** A 5 × 7 face for the letters the bands spell, a row a string, `#` lit. */
const GLYPHS: Readonly<Record<string, readonly string[]>> = {
  A: ['.###.', '#...#', '#...#', '#####', '#...#', '#...#', '#...#'],
  B: ['####.', '#...#', '#...#', '####.', '#...#', '#...#', '####.'],
  M: ['#...#', '##.##', '#.#.#', '#.#.#', '#...#', '#...#', '#...#'],
  O: ['.###.', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.'],
  S: ['.####', '#....', '#....', '.###.', '....#', '....#', '####.'],
  T: ['#####', '..#..', '..#..', '..#..', '..#..', '..#..', '..#..'],
  ' ': ['.....', '.....', '.....', '.....', '.....', '.....', '.....'],
}

const ROWS = 11
const PAD_ROWS = 2
const BYTE_WIDTH = 18
const ROW_HEIGHT = 13
const ADDRESS_WIDTH = 50

/** Which cells of a `cols`-wide band `word` lights, row by row: the word centered, a cell a pixel. */
export function litCells(word: string, cols: number): boolean[][] {
  const glyphs = [...word.toUpperCase()].map((letter) => GLYPHS[letter] ?? GLYPHS[' '] ?? [])
  const wordCols = glyphs.length * 6 - 1
  const left = Math.max(0, Math.floor((cols - wordCols) / 2))
  return Array.from({ length: ROWS }, (_, row) =>
    Array.from({ length: cols }, (_, col) => {
      const glyphRow = row - PAD_ROWS
      const at = col - left
      if (glyphRow < 0 || glyphRow >= 7 || at < 0 || at % 6 === 5) return false
      return glyphs[Math.floor(at / 6)]?.[glyphRow]?.[at % 6] === '#'
    }),
  )
}

/** What a band holds: the bytes in its letters, over and over, and the text in the bytes around them. */
export interface Message {
  lit: readonly string[]
  text: string
}

/**
 * The message each visit opens on, and the only one under reduced motion: a byline, then Pedram's
 * bio. The widest band (64 bytes a row) ends partway into the second paragraph. Its letters are the
 * imp's bytes, `movsw` then `nop`, as if it had copied itself there. The rest are in `eggs.ts`.
 */
export const BIO: Message = {
  lit: ['A5', '90'],
  text:
    'Built by Pedram with Maestro (RunMaestro.ai). Security researcher, bug bounty pioneer, published ' +
    'author, founder, investor, advisor, local business owner, and hacker of all things. Strong ' +
    "background in reverse engineering and creative problem-solving skills. I've presented a variety " +
    'of research at security conferences such as BlackHat, DefCon, RECon, Ekoparty, Microsoft ' +
    'Bluehat, ShmooCon, ToorCon, Virus Bulletin; and taught numerous sold-out courses on reverse ' +
    'engineering.\n\nSpecialties: reverse engineering, software engineering, management, public ' +
    'speaking, cloud architecture, amazing ping pong and foosball skills.',
}

/** A text as bytes, `00` for each space and line break, so the words read as C strings. */
function textBytes(text: string): string[] {
  return [...text.replace(/[ \n]/g, '\0')].map((char) =>
    char.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0'),
  )
}

/**
 * Each cell's byte and whether it is lit: the message's bytes in the letters, its text once through
 * around them, then the empty core's zeros.
 */
export function bandBytes(
  word: string,
  cols: number,
  { lit, text }: Message = BIO,
): { byte: string; on: boolean }[][] {
  const bytes = textBytes(text)
  let letter = 0
  let dim = 0
  return litCells(word, cols).map((row) =>
    row.map((on) => ({
      byte: (on ? lit[letter++ % lit.length] : bytes[dim++]) ?? '00',
      on,
    })),
  )
}

/** How long a message stays before the next one is written over it. */
const HOLD_MS = 9000

export interface HexBandProps {
  /** What the lit bytes spell: letters of `ASM BOTS`. */
  word: string
  /** Bytes a row. Default 64. */
  cols?: number | undefined
  /** The first row's address. Default 0x0400. */
  base?: number | undefined
  className?: string | undefined
}

/**
 * A core dump whose lit bytes spell a word (DESIGN_SYSTEM §10), the dim bytes around them a message
 * in ASCII. While it is on screen a warrior's pattern writes the next message over it now and then
 * (`rewrite.ts`, on the DOM, past React, whose own cells never change); under reduced motion it
 * holds still. SVG text in the tokens, so it follows the theme; drawing, not content, so hidden
 * from assistive tech.
 */
export function HexBand({ word, cols = 64, base = 0x0400, className }: HexBandProps) {
  const svg = useRef<SVGSVGElement>(null)
  const seen = useSeen(svg)
  const reduced = useReducedMotion()
  const moving = seen && !reduced
  useEffect(() => {
    if (!moving) return
    let live = true
    let finish = () => {}
    let timer = 0
    const hold = () => {
      timer = window.setTimeout(async () => {
        // A chunk that does not load (offline, a new deploy) leaves the band as it is.
        const loaded = await import('./rewrite').catch(() => null)
        if (!live || loaded === null || svg.current === null) return
        // Each row's first span is its address.
        const cells = [...svg.current.querySelectorAll<SVGElement>('tspan + tspan')]
        const compose = (message: Message) =>
          bandBytes(word, cols, message)
            .flat()
            .map((cell) => cell.byte)
        finish = loaded.rewrite(cells, cols, compose, hold)
      }, HOLD_MS)
    }
    hold()
    return () => {
      live = false
      window.clearTimeout(timer)
      finish()
    }
  }, [moving, word, cols])
  const cells = bandBytes(word, cols)
  return (
    <svg
      ref={svg}
      viewBox={`0 0 ${ADDRESS_WIDTH + cols * BYTE_WIDTH} ${ROWS * ROW_HEIGHT + 4}`}
      aria-hidden
      className={cx('block h-auto w-full font-mono', className)}
      fontSize={10}
    >
      {cells.map((row, r) => (
        <text key={r} y={(r + 1) * ROW_HEIGHT} className="fill-dim">
          <tspan x={0}>{(base + r * cols).toString(16).toUpperCase().padStart(4, '0')}</tspan>
          {row.map(({ byte, on }, c) => (
            <tspan
              key={c}
              x={ADDRESS_WIDTH + c * BYTE_WIDTH}
              className={on ? 'fill-accent-fg' : undefined}
              fillOpacity={on ? 1 : 0.55}
            >
              {byte}
            </tspan>
          ))}
        </text>
      ))}
    </svg>
  )
}
