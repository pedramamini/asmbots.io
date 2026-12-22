import { cx } from '@asmbots/ui'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useMotionReduced } from '../../store/settings'
import { BOOT_BOX, BOOT_LOG, BootPanel } from './BootPanel'
import { useBoot } from './boot'
import { CoreDump, DumpPainter, type DumpPalette, RUN_MS } from './core-dump'
import { takeShellChoice } from './shell-choice'
import { dropShell } from './shell-mark'
import { ThemePicker } from './ThemePicker'

/** How long the boot screen takes to fade out, ms. */
const LEAVE_MS = 150

/** When the page under the boot may draw: the log is whole, and the bots have run a little, ms. */
const SETTLE_MS = RUN_MS + 300

/**
 * The boot screen: the logo and the boot log on a panel in the middle of a core dump that boots
 * behind it (`core-dump.ts`). A modal dialog, so the page under it is inert until the user goes in.
 * Every load gets `enter site` across the panel (with the focus, so Enter takes it; Escape too),
 * and under it `take tour` beside `change theme`, whose list shows each theme on the page at once.
 */
export function BootScreen() {
  const dialog = useRef<HTMLDialogElement>(null)
  const enterButton = useRef<HTMLButtonElement>(null)
  const reduced = useMotionReduced()
  const openTour = useBoot((state) => state.openTour)
  const skip = useBoot((state) => state.skip)
  const settle = useBoot((state) => state.settle)
  const [leaving, setLeaving] = useState(false)
  const lines = useBootLog(reduced)

  useLayoutEffect(() => {
    const node = dialog.current
    if (node === null) return
    if (typeof node.showModal === 'function') node.showModal()
    else node.setAttribute('open', '')
    enterButton.current?.focus()
    // The same panel stands here now: index.html's goes in the same frame. What was pressed on it
    // while this chunk loaded holds.
    dropShell()
    const choice = takeShellChoice()
    if (choice === 'enter') skip()
    else if (choice === 'tour') openTour()
    return () => {
      if (node.open && typeof node.close === 'function') node.close()
    }
  }, [skip, openTour])

  // The page under the boot waits until the boot has had its moment, so neither makes the other skip.
  useEffect(() => {
    if (reduced) return settle()
    const id = setTimeout(settle, SETTLE_MS)
    return () => clearTimeout(id)
  }, [reduced, settle])

  const leave = (then: () => void) => {
    if (leaving) return
    if (reduced) return then()
    settle()
    setLeaving(true)
    setTimeout(then, LEAVE_MS)
  }

  return (
    <dialog
      ref={dialog}
      aria-modal="true"
      aria-label="asm bots"
      aria-describedby="boot-line"
      data-boot=""
      onCancel={(event) => {
        event.preventDefault()
        leave(skip)
      }}
      className={cx(
        BOOT_BOX,
        'backdrop:bg-arena-bg transition-opacity duration-150 ease-out motion-reduce:transition-none',
        leaving && 'opacity-0',
      )}
    >
      <CoreDumpCanvas reduced={reduced} />
      {/* The edges fall away to black, so the eye goes to the middle. */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_center,transparent_20%,var(--arena-bg)_85%)]"
      />
      <BootPanel
        lines={lines}
        enter={{ ref: enterButton, onClick: () => leave(skip) }}
        tour={{ onClick: () => leave(openTour) }}
        theme={<ThemePicker />}
      />
    </dialog>
  )
}

/** How many lines of the boot log show: each at its time, all at once under reduced motion. */
function useBootLog(reduced: boolean): number {
  const [lines, setLines] = useState(reduced ? BOOT_LOG.length : 0)
  useEffect(() => {
    if (reduced) {
      setLines(BOOT_LOG.length)
      return
    }
    const timers = BOOT_LOG.map((line, index) => setTimeout(() => setLines(index + 1), line.at))
    return () => timers.forEach(clearTimeout)
  }, [reduced])
  return lines
}

/** The theme's colors for the dump, read from its tokens. */
function readPalette(): DumpPalette {
  const style = getComputedStyle(document.documentElement)
  const token = (name: string, fallback: string) => style.getPropertyValue(name).trim() || fallback
  return {
    background: token('--arena-bg', '#000000'),
    ruler: token('--arena-ruler', '#3A5A3A'),
    write: token('--arena-write', '#FFFFFF'),
    ip: token('--arena-ip', '#FFFFFF'),
    bots: Array.from({ length: 12 }, (_, i) => token(`--bot-${i}`, '#00FF88')),
  }
}

/**
 * The dump behind the panel, filling the screen. It boots at once and runs until the screen goes;
 * under reduced motion it draws one still of the bots running, and stops.
 */
function CoreDumpCanvas({ reduced }: { reduced: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const node = canvas.current
    if (node === null) return
    let painter: DumpPainter
    try {
      painter = new DumpPainter(
        node,
        readPalette(),
        getComputedStyle(node).fontFamily || 'monospace',
      )
    } catch {
      return // No 2D canvas (a test's DOM): the black stays.
    }
    const seed = Date.now()
    const build = (was?: CoreDump) => {
      const size = painter.layout(window.innerWidth, window.innerHeight, window.devicePixelRatio)
      const next = new CoreDump(size.cols, size.rows, seed)
      if (reduced) next.settle()
      else if (was !== undefined) next.settle(was.time)
      painter.paintAll(next)
      return next
    }
    let dump = build()
    let stopped = false
    const layout = () => {
      if (!stopped) dump = build(dump)
    }
    window.addEventListener('resize', layout)
    // The first paint may set the dump in a fallback face: again once the mono face is in. It is
    // preloaded, so it mostly is by now, and the whole dump is not drawn twice.
    if (document.fonts?.status !== 'loaded') void document.fonts?.ready.then(layout)
    // A theme chosen or previewed on the panel repaints the dump in its colors.
    const recolor = new MutationObserver(() => {
      if (stopped) return
      painter.setPalette(readPalette())
      painter.paintAll(dump)
    })
    recolor.observe(document.documentElement, { attributeFilter: ['data-theme'] })
    const stop = () => {
      stopped = true
      window.removeEventListener('resize', layout)
      recolor.disconnect()
    }
    if (reduced) return stop
    let frame = 0
    let last = performance.now()
    const draw = (now: number) => {
      dump.advance(now - last)
      last = now
      painter.paint(dump)
      frame = requestAnimationFrame(draw)
    }
    frame = requestAnimationFrame(draw)
    return () => {
      cancelAnimationFrame(frame)
      stop()
    }
  }, [reduced])
  return (
    <canvas ref={canvas} className="pointer-events-none absolute inset-0 size-full font-mono" />
  )
}
