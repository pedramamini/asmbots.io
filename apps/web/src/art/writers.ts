/**
 * How a new message gets into the hex band: each writer is a Core War warrior's habit, given as
 * when each cell is written, 0 (first) to 1 (last), in address order.
 */
export type Writer = (cols: number, rows: number, random: () => number) => number[]

/** A cell a value, row by row. */
function each(cols: number, rows: number, at: (col: number, row: number) => number): number[] {
  return Array.from({ length: cols * rows }, (_, i) => at(i % cols, Math.floor(i / cols)))
}

/** One process, one address after the other. */
const imp: Writer = (cols, rows) =>
  each(cols, rows, (col, row) => (row * cols + col) / (cols * rows))

/** The dwarf's stride. A prime, so it reaches every cell of a band it does not divide. */
const STRIDE = 97

/** A bomb every `STRIDE` bytes, round and round the core until no cell is missed. */
const dwarf: Writer = (cols, rows) => {
  const size = cols * rows
  const when = new Array<number>(size).fill(0)
  for (let bomb = 0; bomb < size; bomb++) when[(bomb * STRIDE) % size] = bomb / size
  return when
}

/** A sweep from the left, every row at once, the lower rows a little behind. */
const scanner: Writer = (cols, rows) =>
  each(cols, rows, (col, row) => (col + row / 2) / (cols + rows / 2))

/** A ring that opens from one random cell. */
const blast: Writer = (cols, rows, random) => {
  const x = random() * cols
  const y = random() * rows
  // A byte is wider than its row is tall: 18 by 13.
  const far = each(cols, rows, (col, row) => Math.hypot((col - x) * 18, (row - y) * 13))
  const most = Math.max(...far)
  return far.map((distance) => distance / most)
}

const COPIES = 8

/** Eight copies of one body, each filling its own stretch of the core. */
const paper: Writer = (cols, rows) => {
  const stretch = Math.ceil((cols * rows) / COPIES)
  return each(cols, rows, (col, row) => ((row * cols + col) % stretch) / stretch)
}

/** A column a process, each falling from the top on its own start. */
const rain: Writer = (cols, rows, random) => {
  const starts = Array.from({ length: cols }, () => random() * 0.6)
  return each(cols, rows, (col, row) => (starts[col] ?? 0) + (row / rows) * 0.4)
}

export const WRITERS: Readonly<Record<string, Writer>> = { imp, dwarf, scanner, blast, paper, rain }
