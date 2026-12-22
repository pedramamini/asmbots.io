import { cx } from '@asmbots/ui'
import { useEffect, useRef } from 'react'
import { ditherRow, type Grid, LIT, ON, type Scene } from './dither'
import { inSlices } from './slices'

export interface DitherPlateProps {
  /** The picture. */
  scene: Scene
  /** A cell's side, px. Each cell's dot is a pixel smaller, so the grid shows. Default 3. */
  cell?: number | undefined
  className?: string | undefined
}

/** How far past the edge of what shows a plate draws itself, px: before a scroll brings it in. */
const NEAR_PX = 600

/**
 * A 1-bit scene in the theme's accent (DESIGN_SYSTEM §10), its brightest cells in
 * `--text-bright`, on a clear canvas over whatever surface holds it. It fills its box, draws as it
 * comes near the screen, a few rows a frame (`inSlices`), so a page's plates take no frame from it
 * or from a scroll. It draws again when the box resizes or the theme changes, and draws nothing that
 * moves. Art, so hidden from assistive tech: the text beside it says what it shows.
 */
export function DitherPlate({ scene, cell = 3, className }: DitherPlateProps) {
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const node = canvas.current
    const context = node?.getContext?.('2d')
    if (node == null || context == null) return // No 2D canvas (a test's DOM): the box stays.
    let width = 0
    let height = 0
    let near = typeof IntersectionObserver !== 'function'
    /** What the plate shows: null until its first drawing is done. */
    let drawn: { grid: Grid; cells: Uint8Array } | null = null
    let stop = () => {}

    const paint = () => {
      if (drawn === null) return
      const { grid, cells } = drawn
      const { cols, rows } = grid
      const ratio = window.devicePixelRatio || 1
      node.width = Math.round(width * ratio)
      node.height = Math.round(height * ratio)
      context.setTransform(ratio, 0, 0, ratio, 0, 0)
      const style = getComputedStyle(node)
      // Centered, so the part cell left over splits between the edges.
      const left = Math.floor((width - cols * cell) / 2)
      const top = Math.floor((height - rows * cell) / 2)
      for (const [kind, token] of [
        [ON, '--accent'],
        [LIT, '--text-bright'],
      ] as const) {
        context.fillStyle = style.getPropertyValue(token).trim() || '#00FF88'
        for (let i = 0; i < cells.length; i++) {
          if (cells[i] !== kind) continue
          context.fillRect(
            left + (i % cols) * cell,
            top + Math.floor(i / cols) * cell,
            cell - 1,
            cell - 1,
          )
        }
      }
    }
    function* drawing(grid: Grid) {
      const cells = new Uint8Array(grid.cols * grid.rows)
      for (let row = 0; row < grid.rows; row++) {
        ditherRow(scene, grid, cells, row)
        yield
      }
      drawn = { grid, cells }
      paint()
    }
    const draw = () => {
      const grid = { cols: Math.floor(width / cell), rows: Math.floor(height / cell) }
      if (!near || grid.cols < 1 || grid.rows < 1) return
      stop()
      stop = inSlices(drawing(grid))
    }

    // Each observer reports once as it starts, after the layout, so neither forces one.
    const resize =
      typeof ResizeObserver === 'function'
        ? new ResizeObserver(([entry]) => {
            if (entry === undefined) return
            ;({ width, height } = entry.contentRect)
            draw()
          })
        : null
    if (resize === null) ({ width, height } = node.getBoundingClientRect())
    resize?.observe(node)
    // `scrollMargin` reaches past the frame's own scroll box, which `rootMargin` does not; a browser
    // without it draws the plate as it comes into view.
    const margin = { rootMargin: `${NEAR_PX}px`, scrollMargin: `${NEAR_PX}px` }
    const sight = near
      ? null
      : new IntersectionObserver((entries) => {
          if (!entries.some((entry) => entry.isIntersecting)) return
          near = true
          sight?.disconnect()
          draw()
        }, margin)
    sight?.observe(node)
    if (resize === null) draw()
    const theme = new MutationObserver(paint)
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
    return () => {
      stop()
      resize?.disconnect()
      sight?.disconnect()
      theme.disconnect()
    }
  }, [scene, cell])
  // Out of the flow: the box sets the size, and the canvas's own 150 px default never stretches it.
  return (
    <div className={cx('relative size-full', className)}>
      <canvas ref={canvas} aria-hidden className="absolute inset-0 size-full" />
    </div>
  )
}
