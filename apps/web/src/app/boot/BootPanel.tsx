import { Button, type ButtonProps, cx } from '@asmbots/ui'
import { Compass, CornerDownLeft } from 'lucide-react'
import type { ReactNode } from 'react'
import { LogoMark } from '../Logo'
import { DUMP_BOTS, LOAD_MS, RUN_MS, ZERO_MS } from './core-dump'

/** The boot log: each line shows once the dump behind it has done that step. */
export const BOOT_LOG: readonly { label: string; value: string; at: number }[] = [
  { label: 'x16c v1 core', value: '65,536 bytes', at: 150 },
  { label: 'zeroing core', value: 'ok', at: ZERO_MS },
  { label: 'loading bots', value: String(DUMP_BOTS.length), at: LOAD_MS },
  { label: 'arena', value: 'live', at: RUN_MS },
]

/** The box the boot fills: the whole window, in the arena's black. */
export const BOOT_BOX =
  'fixed inset-0 z-modal m-0 grid size-full max-h-none max-w-none place-items-center overflow-hidden border-0 bg-arena-bg p-3 text-body text-text'

/**
 * The boot screen's panel: the logo, what the site is, the first `lines` of the boot log, and the
 * ways in. `BootScreen` runs it; `shell.tsx` writes it into index.html as it first stands, so what
 * it draws depends on its props alone.
 */
export function BootPanel({
  lines,
  enter,
  tour,
  theme,
}: {
  lines: number
  enter: ButtonProps
  tour: ButtonProps
  /** `change theme`. */
  theme: ReactNode
}) {
  return (
    <div className="relative flex w-full max-w-110 flex-col gap-5 rounded-lg border border-border-strong bg-panel p-6">
      <div className="flex items-center gap-4">
        <LogoMark size={64} glow />
        <div className="flex flex-col gap-1.5">
          <span className="font-[700] text-[30px] text-bright leading-none tracking-[0.18em]">
            ASM BOTS
          </span>
          <span className="text-panel-title text-accent-fg">{'core war // 8086'}</span>
        </div>
      </div>
      <p id="boot-line" className="text-body text-muted">
        A modern-day Core War reboot. Write a bot in 8086 assembly. Load it into 64 KB of shared
        memory with other bots. The last one running wins.
      </p>
      <p className="text-body text-muted">
        Agent friendly: AI agents can read the docs, write bots, and submit them too. The goal is to
        find the world's best x86 Core War bot.
      </p>
      <ol aria-label="boot log" className="flex flex-col gap-1 text-data">
        {BOOT_LOG.map((line, index) => (
          <li key={line.label} className={cx('flex items-baseline', index >= lines && 'invisible')}>
            <span className="text-muted">{line.label}</span>
            <span
              aria-hidden="true"
              className="mx-2 flex-1 border-b border-dotted border-border-strong"
            />
            <span className="text-accent-fg">{line.value}</span>
          </li>
        ))}
      </ol>
      {/* Straight in across the width (it has the focus), and under it the tour and the themes. */}
      <div className="flex flex-col gap-2">
        <Button variant="primary" icon={CornerDownLeft} className="justify-center" {...enter}>
          enter site
        </Button>
        <div className="grid grid-cols-2 gap-2">
          <Button
            icon={Compass}
            className="justify-center border-border-strong! text-text!"
            {...tour}
          >
            take tour
          </Button>
          <div className="relative">{theme}</div>
        </div>
      </div>
    </div>
  )
}
