import { describe, expect, it } from 'bun:test'
import { fillsScreen, hasFooter } from '../src/app/Frame'
import { arenaFloor, bracket, chart, disk, manual, summit, terminal } from '../src/art/banners'
import { BOT_NAMES, BOTS } from '../src/art/bots'
import { BRIGHT, ditherCells, LIT, OFF, ON, type Scene } from '../src/art/dither'
import { EGGS } from '../src/art/eggs'
import { cellTurn, reel, shuffled, TURN_MS } from '../src/art/flaps'
import { BIO, bandBytes, litCells } from '../src/art/HexBand'
import { tracePoints } from '../src/art/ScopeTrace'
import {
  botPortrait,
  chip,
  FOOTER_BOTS,
  FOOTER_HILLS,
  FOOTER_POLE,
  footerRange,
  podium,
  ridgeHeight,
  trophy,
} from '../src/art/scenes'

/** The share of a plate's cells that are not off. */
function coverage(scene: Scene, cols: number, rows: number): number {
  const cells = ditherCells(scene, { cols, rows })
  return cells.filter((cell) => cell !== OFF).length / cells.length
}

describe('ditherCells', () => {
  it('lights a flat tone in the share the tone asks for', () => {
    for (const tone of [0, 0.25, 0.5, 0.75, 1]) {
      expect(coverage(() => tone, 16, 16)).toBeCloseTo(tone, 1)
    }
  })

  it('draws a bright tone as lit, and nothing else as lit', () => {
    const cells = ditherCells((x) => (x < 0.5 ? BRIGHT : 1), { cols: 8, rows: 2 })
    expect([...cells.slice(0, 4)]).toEqual([LIT, LIT, LIT, LIT])
    expect([...cells.slice(4, 8)]).toEqual([ON, ON, ON, ON])
  })

  it('gives the same cells on every call', () => {
    const grid = { cols: 120, rows: 40 }
    const { scene } = footerRange('/')
    expect(ditherCells(scene, grid)).toEqual(ditherCells(scene, grid))
  })
})

describe('the scenes', () => {
  it('draw something and leave room: no plate is empty or solid', () => {
    for (const [scene, cols, rows] of [
      [footerRange('/').scene, 480, 90],
      [podium, 160, 100],
      [trophy, 100, 100],
      [chip, 160, 100],
      // The intro banners, 320 × 80 px in 2 px cells, and the profile's and the docs' plates.
      [summit, 160, 40],
      [bracket, 160, 40],
      [disk, 160, 40],
      [arenaFloor, 160, 40],
      [chart, 160, 40],
      [manual, 112, 72],
      [terminal, 180, 80],
    ] as const) {
      const share = coverage(scene, cols, rows)
      expect(share).toBeGreaterThan(0.08)
      expect(share).toBeLessThan(0.7)
    }
  })

  it('stand each footer flag on its peak, one flag a seeded hill, clear of the top', () => {
    for (const path of ['/', '/hills', '/hills/main', '/docs/start-here', '/tournaments']) {
      const { peaks, scene } = footerRange(path)
      const flags = peaks.filter((peak) => peak.flag)
      expect(flags).toHaveLength(FOOTER_HILLS.length)
      for (const peak of flags) {
        expect(ridgeHeight(peaks, peak.x)).toBeCloseTo(peak.height, 5)
        // The flag's top stays inside the plate.
        expect(peak.height + FOOTER_POLE).toBeLessThan(0.97)
      }
      const cells = ditherCells(scene, { cols: 480, rows: 90 })
      expect(cells.includes(LIT)).toBe(true)
    }
  })

  it('stand three different bots about each footer, off the flags', () => {
    for (const path of ['/', '/hills', '/stats', '/docs/tools/cli', '/u/someone']) {
      const { peaks, bots } = footerRange(path)
      expect(bots).toHaveLength(FOOTER_BOTS)
      expect(new Set(bots.map((placed) => placed.bot)).size).toBe(FOOTER_BOTS)
      for (const placed of bots) {
        for (const peak of peaks.filter((p) => p.flag)) {
          expect(placed.x < peak.x - 0.05 || placed.x > peak.x + 0.09).toBe(true)
        }
      }
    }
  })

  it('seed the footer by page: the same path, the same range; another path, another', () => {
    const grid = { cols: 240, rows: 45 }
    expect(footerRange('/hills').peaks).toEqual(footerRange('/hills').peaks)
    expect(ditherCells(footerRange('/hills').scene, grid)).not.toEqual(
      ditherCells(footerRange('/tournaments').scene, grid),
    )
  })
})

describe('the bots', () => {
  it('are 24, each drawn inside its box: 0.25 either side, its feet at 0, 0.45 up', () => {
    expect(BOT_NAMES).toHaveLength(24)
    for (const name of BOT_NAMES) {
      let on = 0
      for (let y = -0.6; y <= 0.1; y += 0.005) {
        for (let dx = -0.4; dx <= 0.4; dx += 0.005) {
          if (BOTS[name](dx, y, 0.005) < 0) continue
          on++
          expect(Math.abs(dx)).toBeLessThanOrEqual(0.25)
          expect(y).toBeGreaterThanOrEqual(-0.45)
          expect(y).toBeLessThanOrEqual(0.001)
        }
      }
      expect(on).toBeGreaterThan(200)
    }
  })

  it('each make a portrait that is neither empty nor solid', () => {
    for (const name of BOT_NAMES) {
      const share = coverage(botPortrait(name), 90, 90)
      expect(share).toBeGreaterThan(0.03)
      expect(share).toBeLessThan(0.5)
    }
  })
})

describe('the banners', () => {
  it('keep their subject at the right end, clear of the intro text', () => {
    for (const scene of [summit, bracket, disk, arenaFloor, chart]) {
      const cells = ditherCells(scene, { cols: 160, rows: 40 })
      let left = 0
      let right = 0
      cells.forEach((cell, i) => {
        if (cell === OFF) return
        if (i % 160 < 48) left++
        else if (i % 160 >= 112) right++
      })
      expect(right).toBeGreaterThan(left)
    }
  })

  it("light the champion's path to the cup in the bracket", () => {
    const cells = ditherCells(bracket, { cols: 160, rows: 40 })
    expect(cells.filter((cell) => cell === LIT).length).toBeGreaterThan(40)
  })
})

describe('litCells', () => {
  it('spells the word 5 × 7 a letter, centered, a column between letters', () => {
    const rows = litCells('T', 7)
    // T's bar across the top of the glyph (row 2 after the 2 rows of padding), its stem down the middle.
    expect(rows[2]).toEqual([false, true, true, true, true, true, false])
    expect(rows[5]).toEqual([false, false, false, true, false, false, false])
    expect(rows[0]?.some(Boolean)).toBe(false)
  })

  it('lights nothing for a letter it has no glyph for', () => {
    expect(litCells('?', 8).flat().some(Boolean)).toBe(false)
  })
})

describe('bandBytes', () => {
  const cells = bandBytes('ASM BOTS', 64).flat()

  it("fills the letters with the imp's A5 90, in order", () => {
    const lit = cells.filter((cell) => cell.on).map((cell) => cell.byte)
    expect(lit.slice(0, 4)).toEqual(['A5', '90', 'A5', '90'])
  })

  /** The dim bytes of a band as text. */
  const dimText = (word: string, cols: number) =>
    bandBytes(word, cols)
      .flat()
      .filter((cell) => !cell.on)
      .map((cell) => String.fromCharCode(Number.parseInt(cell.byte, 16)))
      .join('')

  it('spells the bio in the dim bytes, a 00 between words', () => {
    const text = dimText('ASM BOTS', 64)
    expect(text.startsWith('Built\0by\0Pedram\0with\0Maestro\0(RunMaestro.ai).\0Security\0')).toBe(
      true,
    )
    expect(text).toContain('engineering.\0\0Specialties:\0')
    expect(text).not.toContain('\0\0\0')
  })

  it('spells it once, then leaves the rest of the core empty', () => {
    const text = dimText('ASM', 200)
    expect(text.match(/Built\0by/g)).toHaveLength(1)
    expect(text).toMatch(/foosball\0skills\.\0+$/)
  })
})

describe("the hex band's other messages", () => {
  it('each fit the wide band, whole', () => {
    const room = litCells('ASM BOTS', 64)
      .flat()
      .filter((on) => !on).length
    for (const { text } of EGGS) {
      expect(text.length).toBeLessThanOrEqual(room)
      // Near full: a short one would leave the core bare.
      expect(text.length).toBeGreaterThan(room * 0.8)
      // One byte a character.
      expect([...text].every((char) => char.charCodeAt(0) < 256)).toBe(true)
    }
  })

  it('each draw the letters in bytes of their own', () => {
    expect(new Set([BIO, ...EGGS].map(({ lit }) => lit.join(' '))).size).toBe(EGGS.length + 1)
    for (const egg of EGGS) {
      const lit = bandBytes('ASM', 24, egg)
        .flat()
        .filter((cell) => cell.on)
      expect(lit[0]?.byte).toBe(egg.lit[0] as string)
      expect(lit.every(({ byte }) => /^[0-9A-F]{2}$/.test(byte) && egg.lit.includes(byte))).toBe(
        true,
      )
    }
  })

  it('turn up a digit a flap, and land on their byte', () => {
    expect([4, 3, 2, 1, 0].map((flaps) => reel('A2', flaps))).toEqual([
      '6E',
      '7F',
      '80',
      '91',
      'A2',
    ])
    expect(reel('00', 9)).toBe('77')
  })

  it('turn every cell inside the board’s turn, so all of them hold still after it', () => {
    for (const random of [() => 0, () => 0.999999, Math.random]) {
      const { start, flaps } = cellTurn(random)
      expect(flaps).toBeGreaterThanOrEqual(6)
      expect(flaps).toBeLessThanOrEqual(14)
      expect(start).toBeGreaterThanOrEqual(0)
      expect(start + flaps * 80).toBeLessThanOrEqual(TURN_MS)
    }
  })

  it('are dealt in a random order that loses none', () => {
    expect(shuffled([1, 2, 3, 4], () => 0)).toEqual([2, 3, 4, 1])
    expect(new Set(shuffled(EGGS))).toEqual(new Set(EGGS))
  })
})

describe('tracePoints', () => {
  it('walks the same way each time, inside the scope', () => {
    const trace = { hue: 1, start: 0.3, death: 0.5, seed: 7 }
    const points = tracePoints(trace)
    expect(points).toBe(tracePoints(trace))
    for (const point of points.split(' ')) {
      const [x, y] = point.split(',').map(Number)
      expect(x).toBeGreaterThanOrEqual(0)
      expect(x).toBeLessThanOrEqual(480)
      expect(y).toBeGreaterThan(0)
      expect(y).toBeLessThan(200)
    }
  })

  it('falls to the floor once the bot dies', () => {
    const last = tracePoints({ hue: 1, start: 0.5, death: 0.2, seed: 3 }).split(' ').at(-1)
    expect(Number(last?.split(',')[1])).toBeGreaterThan(190)
  })
})

describe('hasFooter', () => {
  it('ends a page in the footer, the arena past a full screen, but not the editor or an embed', () => {
    for (const path of ['/', '/hills', '/hills/main', '/docs/start-here', '/arena', '/arena/abc']) {
      expect(hasFooter(path)).toBe(true)
    }
    for (const path of ['/editor', '/editor/bot-1', '/embed/arena/x']) {
      expect(hasFooter(path)).toBe(false)
    }
    expect(['/arena', '/arena/abc', '/arenas', '/'].map(fillsScreen)).toEqual([
      true,
      true,
      false,
      false,
    ])
  })
})
